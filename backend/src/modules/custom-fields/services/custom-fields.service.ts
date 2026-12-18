import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { CustomFieldOption, CustomFieldScope, CustomField, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import {
  CreateCustomFieldDto,
  CustomFieldOptionDto,
  SetCustomFieldValueDto,
  UpdateCustomFieldDto,
} from '../dto/custom-field.dto';
import {
  DisplayLookups,
  FieldConfig,
  FieldShape,
  FieldValueError,
  TypedValue,
  ValueContext,
  dayIn,
  displayValue,
  hasOptions,
  isEmptyValue,
  isSafeTypeChange,
  kindOf,
  normalizeConfig,
  normalizeValue,
  parseKeys,
  satisfiesRequired,
} from '../custom-field-types';
import { FieldViewer, fieldViewer, mayEdit, mayView } from '../custom-field-visibility';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';

type FieldOptionRow = CustomFieldOption;
type FieldRow = CustomField & { options: CustomFieldOption[]; scopes: CustomFieldScope[] };
type Tx = Prisma.TransactionClient;
type ManageAction = 'create' | 'update' | 'archive' | 'restore';

/** Where a task stands: decides which fields apply to it. */
export interface TaskFieldContext {
  projectId?: string | null;
  departmentIds?: string[];
  taskType?: string | null;
}

export interface FieldValueInput {
  customFieldId: string;
  value: string;
}

/** One checked change, ready to be written inside the task's own transaction. */
export interface FieldChange {
  field: FieldRow;
  next: TypedValue | null;
  previous: string | null;
  previousText: string;
  nextText: string;
}

export interface FieldIssue {
  customFieldId: string;
  name: string;
  code: string;
  message: string;
}

const ACTIONS: Record<ManageAction, PermissionKey> = {
  create: PermissionKey.CUSTOM_FIELD_CREATE,
  update: PermissionKey.CUSTOM_FIELD_UPDATE,
  archive: PermissionKey.CUSTOM_FIELD_ARCHIVE,
  restore: PermissionKey.CUSTOM_FIELD_RESTORE,
};
const INCLUDE = {
  options: { orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] },
  scopes: true,
};
const DEFAULT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777', '#64748b'];
const MAX_OPTIONS = 200;
const parse = <T>(raw: string | null | undefined, fallback: T): T => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
};

@Injectable()
export class CustomFieldsService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(TaskConfigurationService) private readonly config?: TaskConfigurationService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
  ) {}

  // ------------------------------------------------------------------ Who may manage fields

  /** `ALL`, or the departments a lead may define fields for, or nothing. */
  private async manageScope(userId: string, workspaceId: string, action: ManageAction): Promise<'ALL' | string[] | null> {
    const keys = [ACTIONS[action], PermissionKey.CUSTOM_FIELD_MANAGE, PermissionKey.TASK_SETTINGS_FIELDS_MANAGE];
    let limited = false;
    for (const key of keys) {
      if (!(await this.authz.can(userId, key, { workspaceId }).catch(() => false))) continue;
      const scope = await this.authz.getEffectiveScope(userId, key, { workspaceId });
      if (scope === PermissionScope.ALL) return 'ALL';
      if (scope !== PermissionScope.NO_ACCESS) limited = true;
    }
    if (!limited) return null;
    const rows = await this.prisma.department.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        OR: [{ managerId: userId }, { members: { some: { userId, departmentRole: { in: ['HEAD', 'MANAGER'] } } } }],
      },
      select: { id: true },
    });
    return rows.map((d) => d.id);
  }

  private async assertManage(
    userId: string,
    workspaceId: string,
    action: ManageAction,
    targets: Array<{ scopeType: string; departmentIds: string[] }> = [],
  ) {
    const scope = await this.manageScope(userId, workspaceId, action);
    if (scope === 'ALL') return;
    const within =
      scope &&
      scope.length > 0 &&
      targets.length > 0 &&
      targets.every(
        (t) => t.scopeType === 'DEPARTMENT' && t.departmentIds.length > 0 && t.departmentIds.every((d) => scope.includes(d)),
      );
    if (within) return;
    // Says so when only the plan stands in the way
    await this.authz.assertPermission(userId, ACTIONS[action], { workspaceId });
    throw new ForbiddenException({
      code: 'CUSTOM_FIELD_MANAGE_DENIED',
      message: 'You may only manage custom fields of departments you lead.',
    });
  }

  private targetOf(f: FieldRow) {
    return { scopeType: f.scopeType, departmentIds: f.scopes.flatMap((s) => s.departmentId || []) };
  }

  /** The field, or the same 404 whether it does not exist or belongs to a workspace this person is not in. */
  private async load(userId: string, fieldId: string): Promise<FieldRow> {
    const field = await this.prisma.customField.findUnique({ where: { id: fieldId }, include: INCLUDE });
    const visible =
      field && (await this.authz.can(userId, PermissionKey.TASK_READ, { workspaceId: field.workspaceId }).catch(() => false));
    if (!field || !visible)
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    return field;
  }

  private async record(userId: string, workspaceId: string, action: string, field: { id: string; name: string }, before?: unknown, after?: unknown) {
    await this.config?.logSettingsAudit({
      workspaceId,
      actorId: userId,
      section: 'FIELDS',
      scopeType: 'CUSTOM_FIELD',
      scopeId: field.id,
      action: `custom_field.${action}`,
      previousValues: before,
      newValues: after ?? { name: field.name },
    });
  }

  // ------------------------------------------------------------------ Reading definitions

  shape(f: CustomField & { options?: CustomFieldOption[] }): FieldShape {
    return {
      id: f.id,
      name: f.name,
      fieldType: f.fieldType,
      isRequired: f.isRequired,
      config: parse<FieldConfig>(f.configuration, {}),
      options: (f.options || []).map((o) => ({ key: o.key, label: o.label, color: o.color, isActive: o.isActive })),
    };
  }

  private format(f: FieldRow, extra: Record<string, unknown> = {}) {
    const config = parse<Record<string, unknown>>(f.configuration, {});
    const { scopes, options, ...rest } = f;
    return {
      ...rest,
      kind: kindOf(f.fieldType),
      config,
      options: options.map((o) => ({ key: o.key, label: o.label, color: o.color, isActive: o.isActive })),
      parsedConfiguration: {
        ...config,
        ...(hasOptions(f.fieldType)
          ? { options: options.filter((o) => o.isActive).map((o) => ({ value: o.key, label: o.label, color: o.color })) }
          : {}),
      },
      scopeIds:
        f.scopeType === 'TASK_TYPE'
          ? parse<string[]>(f.scopeIds, [])
          : scopes.flatMap((s) => s.departmentId || s.projectId || []),
      viewRoleKeys: parse<string[]>(f.viewRoleKeys, []),
      editRoleKeys: parse<string[]>(f.editRoleKeys, []),
      ...extra,
    };
  }

  /** The only place that decides whether a field applies to a task. */
  appliesTo(f: Pick<FieldRow, 'scopeType' | 'scopeIds' | 'scopes'>, ctx: TaskFieldContext): boolean {
    switch (f.scopeType) {
      case 'WORKSPACE':
        return true;
      case 'DEPARTMENT':
        return f.scopes.some((s) => s.departmentId && (ctx.departmentIds || []).includes(s.departmentId));
      case 'PROJECT':
        return Boolean(ctx.projectId) && f.scopes.some((s) => s.projectId === ctx.projectId);
      case 'TASK_TYPE':
        return parse<string[]>(f.scopeIds, []).includes(ctx.taskType || 'TASK');
      default:
        return false;
    }
  }

  /**
   * A task belongs to its own departments (the main one and any additional). A subtask without one follows its parent.
   */
  async contextOfTask(task: {
    id: string;
    projectId: string | null;
    departmentId: string | null;
    taskType: string;
    parentTaskId?: string | null;
  }, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<Required<TaskFieldContext>> {
    const own = async (id: string, main: string | null) => {
      const rows = await db.taskDepartment.findMany({ where: { taskId: id }, select: { departmentId: true } });
      return [...new Set([...(main ? [main] : []), ...rows.map((r) => r.departmentId)])];
    };
    let departmentIds = await own(task.id, task.departmentId);
    let parent = task.parentTaskId || null;
    for (let depth = 0; departmentIds.length === 0 && parent && depth < 5; depth++) {
      const up = await db.task.findUnique({ where: { id: parent }, select: { id: true, departmentId: true, parentTaskId: true } });
      if (!up) break;
      departmentIds = await own(up.id, up.departmentId);
      parent = up.parentTaskId;
    }
    return { projectId: task.projectId, departmentIds, taskType: task.taskType };
  }

  private fieldsOf(workspaceId: string, includeArchived = false): Promise<FieldRow[]> {
    return this.prisma.customField.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { isArchived: false }) },
      include: INCLUDE,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async viewer(userId: string, workspaceId: string): Promise<FieldViewer> {
    return fieldViewer(this.prisma, userId, workspaceId);
  }

  /** Fields whose values this person may see anywhere in the workspace. */
  async visibleFields(userId: string, workspaceId: string, includeArchived = false): Promise<FieldRow[]> {
    const [viewer, fields] = await Promise.all([this.viewer(userId, workspaceId), this.fieldsOf(workspaceId, includeArchived)]);
    return fields.filter((f) => mayView(viewer, f));
  }

  async listCustomFields(
    userId: string,
    workspaceId: string,
    filters?: {
      projectId?: string;
      departmentId?: string;
      departmentIds?: string[];
      taskType?: string;
      includeArchived?: boolean;
      clientView?: boolean;
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const departmentIds = [...new Set([...(filters?.departmentIds || []), ...(filters?.departmentId ? [filters.departmentId] : [])])];
    const narrowed = Boolean(filters?.projectId || departmentIds.length || filters?.taskType);

    if (this.devStore?.isDevModeActive() && this.devStore.customFields.has(workspaceId) && this.devStore.isDevEntityId(workspaceId)) {
      return (this.devStore.customFields.get(workspaceId) || []).filter((f: any) => filters?.includeArchived || !f.isArchived);
    }
    let all: FieldRow[];
    try {
      all = await this.fieldsOf(workspaceId, filters?.includeArchived);
    } catch (err) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        return (this.devStore.customFields.get(workspaceId) || []).filter((f: any) => filters?.includeArchived || !f.isArchived);
      }
      throw err;
    }
    const viewer = await this.viewer(userId, workspaceId);
    const [scope, reachable] = await Promise.all([
      this.manageScope(userId, workspaceId, 'update'),
      this.projectAccess && !viewer.isOwner
        ? this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true })
        : Promise.resolve(null),
    ]);
    const fields = all.filter((f) => {
      if (!mayView(viewer, f)) return false;
      if (filters?.clientView && f.visibility !== 'CLIENT_SHARED') return false;
      if (scope !== 'ALL' && reachable && f.scopeType === 'PROJECT' && !f.scopes.some((s) => s.projectId && reachable.includes(s.projectId)))
        return false;
      return narrowed ? this.appliesTo(f, { projectId: filters?.projectId, departmentIds, taskType: filters?.taskType || 'TASK' }) : true;
    });
    return fields.map((f) => {
      const manageable =
        scope === 'ALL' ||
        (Array.isArray(scope) && f.scopeType === 'DEPARTMENT' && f.scopes.length > 0 && f.scopes.every((s) => scope.includes(s.departmentId || '')));
      const row = this.format(f, { canManage: manageable, canEdit: mayEdit(viewer, f) });
      // Names of projects somebody cannot open stay out of reach
      if (scope !== 'ALL' && reachable && f.scopeType === 'PROJECT') row.scopeIds = row.scopeIds.filter((id) => reachable.includes(id));
      return row;
    });
  }

  /** What the settings page needs besides the list. */
  async managementContext(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const [create, update, archive, restore] = await Promise.all(
      (['create', 'update', 'archive', 'restore'] as ManageAction[]).map((a) => this.manageScope(userId, workspaceId, a)),
    );
    const list = (s: 'ALL' | string[] | null) => s === 'ALL' || Boolean(s?.length);
    const only = [create, update].find((s) => Array.isArray(s)) as string[] | undefined;
    const [ws, counts] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } }),
      this.prisma.taskCustomFieldValue.groupBy({ by: ['customFieldId'], where: { workspaceId }, _count: { _all: true } }),
    ]);
    const any = [create, update, archive, restore].some(list);
    return {
      canCreate: list(create),
      canUpdate: list(update),
      canArchive: list(archive),
      canRestore: list(restore),
      canReorder: update === 'ALL',
      onlyDepartmentIds: create === 'ALL' || update === 'ALL' ? null : only || [],
      timezone: ws?.timezone || 'UTC',
      valueCounts: any ? Object.fromEntries(counts.map((c) => [c.customFieldId, c._count._all])) : {},
    };
  }

  /** The fields of the task form for a project and departments, before the task exists. */
  async applicable(userId: string, workspaceId: string, ctx: TaskFieldContext) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    if (ctx.projectId && this.projectAccess) await this.projectAccess.assertProjectAction(userId, ctx.projectId, 'view');
    const [viewer, all, tz] = await Promise.all([
      this.viewer(userId, workspaceId),
      this.fieldsOf(workspaceId),
      this.timezone(workspaceId),
    ]);
    const fields = all.filter((f) => mayView(viewer, f) && this.appliesTo(f, ctx));
    return {
      fields: fields.map((f) => {
        const row = this.format(f, { canEdit: mayEdit(viewer, f), initialValue: this.initialValue(f, tz) });
        return { ...row, scopeIds: [] };
      }),
      members: fields.some((f) => f.fieldType === 'USER') ? await this.members(workspaceId) : [],
      timezone: tz,
    };
  }

  private async timezone(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } });
    return ws?.timezone || 'UTC';
  }

  private async members(workspaceId: string) {
    const rows = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        user: { deletedAt: null, status: 'ACTIVE', accountType: { notIn: ['CLIENT_EXTERNAL', 'EXTERNAL_CLIENT'] } },
      },
      select: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((r) => r.user);
  }

  private async valueContext(workspaceId: string, fields: FieldRow[]): Promise<{ base: ValueContext; refs: Map<string, Set<string>> }> {
    const types = new Set(fields.map((f) => f.fieldType));
    const refs = new Map<string, Set<string>>();
    const put = async (type: string, rows: Promise<Array<{ id: string }>>) => refs.set(type, new Set((await rows).map((r) => r.id)));
    await Promise.all([
      types.has('DEPARTMENT') &&
        put('DEPARTMENT', this.prisma.department.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } })),
      types.has('PROJECT') &&
        put('PROJECT', this.prisma.project.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true } })),
      types.has('CLIENT') && put('CLIENT', this.prisma.client.findMany({ where: { workspaceId }, select: { id: true } })),
    ]);
    return {
      base: {
        timezone: await this.timezone(workspaceId),
        memberIds: types.has('USER') ? new Set((await this.members(workspaceId)).map((m) => m.id)) : undefined,
      },
      refs,
    };
  }

  /** Names behind member and reference values, including people who have since left. */
  private async lookups(workspaceId: string, pairs: Array<{ field: FieldRow; value: string | null | undefined }>, timezone: string): Promise<DisplayLookups> {
    const ids = (type: string) => [
      ...new Set(pairs.filter((p) => p.field.fieldType === type && p.value).map((p) => String(p.value))),
    ];
    const [users, depts, projects, clients] = await Promise.all([
      ids('USER').length
        ? this.prisma.user.findMany({
            where: { id: { in: ids('USER') }, workspaceMemberships: { some: { workspaceId } } },
            select: { id: true, displayName: true },
          })
        : [],
      ids('DEPARTMENT').length
        ? this.prisma.department.findMany({ where: { workspaceId, id: { in: ids('DEPARTMENT') } }, select: { id: true, name: true } })
        : [],
      ids('PROJECT').length
        ? this.prisma.project.findMany({ where: { workspaceId, id: { in: ids('PROJECT') } }, select: { id: true, name: true } })
        : [],
      ids('CLIENT').length
        ? this.prisma.client.findMany({ where: { workspaceId, id: { in: ids('CLIENT') } }, select: { id: true, name: true } })
        : [],
    ]);
    return {
      timezone,
      members: new Map(users.map((u) => [u.id, u.displayName || 'Member'])),
      references: new Map([...depts, ...projects, ...clients].map((r) => [r.id, r.name])),
    };
  }

  /** The default a new task starts with. A default that is no longer valid is left out rather than failing the task. */
  private initialValue(f: FieldRow, timezone: string): string {
    if (isEmptyValue(f.fieldType, f.defaultValue)) return '';
    if (f.fieldType === 'DATE' && f.defaultValue === 'TODAY') return dayIn(new Date(), timezone);
    if (hasOptions(f.fieldType)) {
      const live = new Set(f.options.filter((o) => o.isActive).map((o) => o.key));
      const keys = (f.fieldType === 'MULTI_SELECT' ? parseKeys(f.defaultValue) : [String(f.defaultValue)]).filter((k) => live.has(k));
      if (keys.length === 0) return '';
      return f.fieldType === 'MULTI_SELECT' ? JSON.stringify(keys) : keys[0];
    }
    return String(f.defaultValue);
  }

  /**
   * Safe deterministic arithmetic expression evaluator for FORMULA fields (no eval()).
   * Supports `{fieldKey}` numeric substitution and + - * / () operators.
   */
  evaluateFormulaExpression(
    expression: string | null | undefined,
    variables: Record<string, number>,
  ): number | null {
    if (!expression || !expression.trim()) return null;
    const substituted = expression.replace(/\{([a-zA-Z0-9_\-. ]+)\}/g, (_, key) => {
      const val = variables[key.trim()];
      return Number.isFinite(val) ? String(val) : '0';
    });

    // Strict allowlist check before recursive-descent parse
    if (!/^[0-9+\-*/().\s]+$/.test(substituted)) {
      return null;
    }

    const tokens = substituted.match(/(\d+(?:\.\d+)?|[+\-*/()])/g) || [];
    let pos = 0;

    const parseExpr = (): number => {
      let left = parseTerm();
      while (tokens[pos] === '+' || tokens[pos] === '-') {
        const op = tokens[pos++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const parseTerm = (): number => {
      let left = parseFactor();
      while (tokens[pos] === '*' || tokens[pos] === '/') {
        const op = tokens[pos++];
        const right = parseFactor();
        if (op === '/') {
          left = right === 0 ? 0 : left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    };

    const parseFactor = (): number => {
      const tok = tokens[pos];
      if (tok === '(') {
        pos++;
        const inner = parseExpr();
        if (tokens[pos] === ')') pos++;
        return inner;
      }
      if (tok === '-') {
        pos++;
        return -parseFactor();
      }
      pos++;
      return parseFloat(tok || '0') || 0;
    };

    try {
      const res = parseExpr();
      return Number.isFinite(res) ? Math.round(res * 100) / 100 : null;
    } catch {
      return null;
    }
  }


  // ------------------------------------------------------------------ Changing definitions

  private refuse(code: string, message: string): never {
    throw new BadRequestException({ code, message });
  }

  private configOf(fieldType: string, dto: { configuration?: string; config?: Record<string, unknown> }): FieldConfig {
    let raw: Record<string, unknown> = dto.config || {};
    if (!dto.config && dto.configuration) {
      try {
        raw = JSON.parse(dto.configuration);
      } catch {
        this.refuse('INVALID_JSON', 'Configuration must be valid JSON.');
      }
    }
    try {
      return normalizeConfig(fieldType, raw);
    } catch (e) {
      if (e instanceof FieldValueError) this.refuse(e.code, e.message);
      throw e;
    }
  }

  /** Options as sent by the builder, or the older list inside `configuration`. */
  private incomingOptions(dto: { options?: CustomFieldOptionDto[]; configuration?: string }): CustomFieldOptionDto[] | undefined {
    if (dto.options) return dto.options;
    const legacy = parse<{ options?: Array<string | { value: string; label?: string; color?: string }> }>(dto.configuration, {}).options;
    if (!Array.isArray(legacy)) return undefined;
    return legacy.map((o) => (typeof o === 'string' ? { key: o, label: o } : { key: o.value, label: o.label || o.value, color: o.color }));
  }

  private checkOptions(fieldType: string, options: CustomFieldOptionDto[]): Array<Required<Pick<FieldOptionRow, 'key' | 'label' | 'color' | 'isActive'>>> {
    if (!hasOptions(fieldType)) return [];
    if (options.length > MAX_OPTIONS) this.refuse('TOO_MANY_OPTIONS', `A dropdown can have at most ${MAX_OPTIONS} options.`);
    const labels = new Set<string>();
    const keys = new Set<string>();
    const rows = options.map((o, i) => {
      const label = String(o.label || '').trim();
      if (!label || label.length > 80) this.refuse('INVALID_OPTION', 'Every option needs a name of at most 80 characters.');
      const isActive = o.isActive !== false;
      const same = label.toLocaleLowerCase();
      if (isActive && labels.has(same)) this.refuse('DUPLICATE_OPTION', `"${label}" is listed twice.`);
      if (isActive) labels.add(same);
      const key = String(o.key || randomUUID()).trim().slice(0, 100);
      if (keys.has(key) || key.startsWith('[') || key.includes(',')) this.refuse('INVALID_OPTION', `"${label}" has an invalid key.`);
      keys.add(key);
      const color = o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color.toLowerCase() : DEFAULT_COLORS[i % DEFAULT_COLORS.length];
      return { key, label, color, isActive };
    });
    if (!rows.some((r) => r.isActive)) this.refuse('OPTIONS_REQUIRED', 'Add at least one option.');
    return rows;
  }

  private async checkScope(workspaceId: string, scopeType: string, ids: string[] | undefined) {
    const unique = [...new Set((ids || []).filter(Boolean))];
    if (scopeType === 'WORKSPACE') return { departmentIds: [] as string[], projectIds: [] as string[], taskTypes: [] as string[] };
    if (unique.length === 0)
      this.refuse('SCOPE_REQUIRED', scopeType === 'PROJECT' ? 'Choose at least one project.' : scopeType === 'DEPARTMENT' ? 'Choose at least one department.' : 'Choose at least one task type.');
    if (scopeType === 'TASK_TYPE') return { departmentIds: [], projectIds: [], taskTypes: unique };
    const found =
      scopeType === 'DEPARTMENT'
        ? await this.prisma.department.findMany({ where: { workspaceId, id: { in: unique }, deletedAt: null }, select: { id: true } })
        : await this.prisma.project.findMany({ where: { workspaceId, id: { in: unique }, deletedAt: null }, select: { id: true } });
    if (found.length !== unique.length)
      this.refuse('INVALID_SCOPE', `One of the chosen ${scopeType === 'DEPARTMENT' ? 'departments' : 'projects'} is not in this workspace.`);
    return scopeType === 'DEPARTMENT'
      ? { departmentIds: unique, projectIds: [], taskTypes: [] }
      : { departmentIds: [], projectIds: unique, taskTypes: [] };
  }

  private async checkDefault(
    workspaceId: string,
    field: { name: string; fieldType: string },
    config: FieldConfig,
    options: FieldShape['options'],
    raw: string | null | undefined,
  ): Promise<string | null> {
    if (isEmptyValue(field.fieldType, raw)) return null;
    if (field.fieldType === 'DATE' && raw === 'TODAY') return 'TODAY';
    const shape: FieldShape = { ...field, config, options };
    const { base, refs } = await this.valueContext(workspaceId, [{ fieldType: field.fieldType } as FieldRow]);
    try {
      return normalizeValue(shape, raw, { ...base, referenceIds: refs.get(field.fieldType) })?.value ?? null;
    } catch (e) {
      if (e instanceof FieldValueError) this.refuse('INVALID_DEFAULT_VALUE', `Default value: ${e.message}`);
      throw e;
    }
  }

  /** One writer per workspace while names and order are checked. */
  private async lock(tx: Tx, workspaceId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`custom_fields:${workspaceId}`}))`;
  }

  private async assertNameFree(tx: Tx, workspaceId: string, name: string, exceptId?: string) {
    const taken = await tx.customField.findFirst({
      where: {
        workspaceId,
        isArchived: false,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (taken) throw new ConflictException({ code: 'FIELD_NAME_EXISTS', message: `A custom field named "${name}" already exists.` });
  }

  async createCustomField(userId: string, workspaceId: string, dto: CreateCustomFieldDto) {
    const scopeType = dto.scopeType || (dto.projectId ? 'PROJECT' : 'WORKSPACE');
    const scopeIds = dto.scopeIds?.length ? dto.scopeIds : dto.projectId ? [dto.projectId] : [];
    await this.assertManage(userId, workspaceId, 'create', [
      { scopeType, departmentIds: scopeType === 'DEPARTMENT' ? scopeIds : [] },
    ]);
    const name = dto.name.trim();
    if (!name) this.refuse('FIELD_LABEL_REQUIRED', 'Enter a field label.');
    const scope = await this.checkScope(workspaceId, scopeType, scopeIds);
    const config = this.configOf(dto.fieldType, dto);
    const options = this.checkOptions(dto.fieldType, this.incomingOptions(dto) || []);
    const defaultValue = await this.checkDefault(workspaceId, { name, fieldType: dto.fieldType }, config, options, dto.defaultValue);
    await this.entitlements?.assertFeature(workspaceId, 'custom_fields');
    await this.entitlements?.assertCapacity(workspaceId, 'custom_fields_max');

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await this.assertNameFree(tx, workspaceId, name);
      const last = await tx.customField.aggregate({ where: { workspaceId }, _max: { sortOrder: true } });
      return tx.customField.create({
        data: {
          workspaceId,
          name,
          description: dto.description?.trim() || null,
          placeholder: dto.placeholder?.trim() || null,
          fieldType: dto.fieldType,
          configuration: Object.keys(config).length ? JSON.stringify(config) : null,
          defaultValue,
          isRequired: dto.isRequired || false,
          requiredSince: dto.isRequired ? new Date() : null,
          sortOrder: dto.sortOrder ?? (last._max.sortOrder ?? 0) + 10,
          scopeType,
          scopeIds: scope.taskTypes.length ? JSON.stringify(scope.taskTypes) : null,
          visibility: dto.visibility || 'INTERNAL',
          viewRoleKeys: dto.viewRoleKeys?.length ? JSON.stringify(dto.viewRoleKeys) : null,
          editRoleKeys: dto.editRoleKeys?.length ? JSON.stringify(dto.editRoleKeys) : null,
          includeInExports: dto.includeInExports ?? true,
          showInTaskCard: dto.showInTaskCard ?? false,
          // A required field is always on the form, or nobody could fill it in
          showInQuickCreate: dto.isRequired ? true : dto.showInQuickCreate ?? true,
          formulaExpression: dto.formulaExpression || null,
          createdBy: userId,
          updatedBy: userId,
          options: { create: options.map((o, i) => ({ ...o, workspaceId, sortOrder: i })) },
          scopes: {
            create: [
              ...scope.departmentIds.map((departmentId) => ({ workspaceId, departmentId })),
              ...scope.projectIds.map((projectId) => ({ workspaceId, projectId })),
            ],
          },
        },
        include: INCLUDE,
      });
    });
    await this.record(userId, workspaceId, 'created', created, undefined, this.snapshot(created));
    return this.format(created);
  }

  private snapshot(f: FieldRow) {
    return {
      name: f.name,
      fieldType: f.fieldType,
      isRequired: f.isRequired,
      scopeType: f.scopeType,
      scopes: f.scopes.map((s) => s.departmentId || s.projectId),
      options: f.options.map((o) => `${o.label}${o.isActive ? '' : ' (archived)'}`),
      configuration: f.configuration,
      defaultValue: f.defaultValue,
    };
  }

  async updateCustomField(userId: string, fieldId: string, dto: UpdateCustomFieldDto) {
    const field = await this.load(userId, fieldId);
    const { workspaceId } = field;
    const scopeType = dto.scopeType ?? field.scopeType;
    const currentIds = field.scopeType === 'TASK_TYPE' ? parse<string[]>(field.scopeIds, []) : field.scopes.flatMap((s) => s.departmentId || s.projectId || []);
    const scopeChanged = dto.scopeType !== undefined || dto.scopeIds !== undefined;
    const scopeIds = dto.scopeIds ?? (scopeType === field.scopeType ? currentIds : []);
    await this.assertManage(userId, workspaceId, 'update', [
      this.targetOf(field),
      { scopeType, departmentIds: scopeType === 'DEPARTMENT' ? scopeIds : [] },
    ]);
    if (field.isArchived)
      throw new ConflictException({ code: 'CUSTOM_FIELD_ARCHIVED', message: 'Restore this field before changing it.' });

    const name = dto.name !== undefined ? dto.name.trim() : field.name;
    if (!name) this.refuse('FIELD_LABEL_REQUIRED', 'Enter a field label.');
    const fieldType = dto.fieldType ?? field.fieldType;
    const typeChanged = fieldType !== field.fieldType;
    const scope = scopeChanged ? await this.checkScope(workspaceId, scopeType, scopeIds) : null;
    const config =
      dto.config !== undefined || dto.configuration !== undefined || typeChanged
        ? this.configOf(fieldType, dto.config !== undefined || dto.configuration !== undefined ? dto : { configuration: field.configuration || undefined })
        : parse<FieldConfig>(field.configuration, {});
    const sent = this.incomingOptions(dto);
    const options =
      hasOptions(fieldType) && (sent || typeChanged)
        ? this.checkOptions(fieldType, sent || field.options)
        : hasOptions(fieldType)
          ? field.options
          : [];
    // An unchanged default is left as it is, so an unrelated edit never fails over it
    const defaultChanged = dto.defaultValue !== undefined || typeChanged;
    const defaultValue =
      dto.defaultValue !== undefined
        ? await this.checkDefault(workspaceId, { name, fieldType }, config, options, dto.defaultValue)
        : typeChanged
          ? null
          : field.defaultValue;
    const isRequired = dto.isRequired ?? field.isRequired;

    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await tx.$queryRaw`SELECT id FROM custom_fields WHERE id = ${fieldId} FOR UPDATE`;
      if (name !== field.name) await this.assertNameFree(tx, workspaceId, name, fieldId);
      if (typeChanged) {
        const stored = await tx.taskCustomFieldValue.count({ where: { customFieldId: fieldId } });
        if (stored > 0 && !isSafeTypeChange(field.fieldType, fieldType))
          throw new ConflictException({
            code: 'UNSAFE_FIELD_TYPE_CONVERSION',
            message: `"${field.name}" already has answers on ${stored} task${stored === 1 ? '' : 's'}, so its type cannot be changed this way. Archive it and create a new field instead.`,
          });
      }
      if (scope) {
        await tx.customFieldScope.deleteMany({ where: { customFieldId: fieldId } });
        await tx.customFieldScope.createMany({
          data: [
            ...scope.departmentIds.map((departmentId) => ({ workspaceId, customFieldId: fieldId, departmentId })),
            ...scope.projectIds.map((projectId) => ({ workspaceId, customFieldId: fieldId, projectId })),
          ],
        });
      }
      if (sent && hasOptions(fieldType)) await this.syncOptions(tx, field, options as Array<{ key: string; label: string; color: string; isActive: boolean }>);
      if (!hasOptions(fieldType) && field.options.length) await tx.customFieldOption.deleteMany({ where: { customFieldId: fieldId } });
      return tx.customField.update({
        where: { id: fieldId },
        data: {
          name,
          description: dto.description !== undefined ? dto.description?.trim() || null : undefined,
          placeholder: dto.placeholder !== undefined ? dto.placeholder?.trim() || null : undefined,
          fieldType,
          configuration: Object.keys(config).length ? JSON.stringify(config) : null,
          ...(defaultChanged ? { defaultValue } : {}),
          isRequired,
          // Becoming required starts now; tasks that already exist are left alone
          requiredSince: isRequired ? (field.isRequired ? field.requiredSince : new Date()) : null,
          sortOrder: dto.sortOrder,
          ...(scope
            ? { scopeType, scopeIds: scope.taskTypes.length ? JSON.stringify(scope.taskTypes) : null, projectId: null }
            : {}),
          visibility: dto.visibility,
          ...(dto.viewRoleKeys !== undefined ? { viewRoleKeys: dto.viewRoleKeys.length ? JSON.stringify(dto.viewRoleKeys) : null } : {}),
          ...(dto.editRoleKeys !== undefined ? { editRoleKeys: dto.editRoleKeys.length ? JSON.stringify(dto.editRoleKeys) : null } : {}),
          includeInExports: dto.includeInExports,
          showInTaskCard: dto.showInTaskCard,
          showInQuickCreate: isRequired ? true : dto.showInQuickCreate,
          formulaExpression: dto.formulaExpression,
          updatedBy: userId,
        },
        include: INCLUDE,
      });
    });
    await this.record(userId, workspaceId, 'updated', updated, this.snapshot(field), this.snapshot(updated));
    return this.format(updated);
  }

  /** Options used by a task are archived, never removed; unused ones may go. */
  private async syncOptions(tx: Tx, field: FieldRow, options: Array<{ key: string; label: string; color: string; isActive: boolean }>) {
    const known = new Map(field.options.map((o) => [o.key, o]));
    const now = new Date();
    for (const [i, o] of options.entries()) {
      const before = known.get(o.key);
      const data = { label: o.label, color: o.color, sortOrder: i, isActive: o.isActive, archivedAt: o.isActive ? null : before?.archivedAt || now };
      if (before) await tx.customFieldOption.update({ where: { id: before.id }, data });
      else await tx.customFieldOption.create({ data: { ...data, key: o.key, workspaceId: field.workspaceId, customFieldId: field.id } });
    }
    const kept = new Set(options.map((o) => o.key));
    for (const o of field.options.filter((x) => !kept.has(x.key))) {
      const used = await tx.taskCustomFieldValue.count({ where: { customFieldId: field.id, optionKeys: { has: o.key } } });
      if (used > 0)
        await tx.customFieldOption.update({ where: { id: o.id }, data: { isActive: false, archivedAt: o.archivedAt || now, sortOrder: options.length } });
      else await tx.customFieldOption.delete({ where: { id: o.id } });
    }
  }

  async duplicateCustomField(userId: string, fieldId: string) {
    const field = await this.load(userId, fieldId);
    const taken = new Set(
      (await this.prisma.customField.findMany({ where: { workspaceId: field.workspaceId, isArchived: false }, select: { name: true } })).map((f) =>
        f.name.toLocaleLowerCase(),
      ),
    );
    const base = field.name.slice(0, 48);
    let name = `${base} (copy)`;
    for (let i = 2; taken.has(name.toLocaleLowerCase()); i++) name = `${base} (copy ${i})`;
    // Copied options get their own keys; the default follows them
    const keys = new Map(field.options.map((o) => [o.key, randomUUID()]));
    const mapped = hasOptions(field.fieldType) && field.defaultValue
      ? field.fieldType === 'MULTI_SELECT'
        ? JSON.stringify(parseKeys(field.defaultValue).flatMap((k) => keys.get(k) || []))
        : keys.get(field.defaultValue) || ''
      : field.defaultValue || '';
    return this.createCustomField(userId, field.workspaceId, {
      name,
      description: field.description || undefined,
      placeholder: field.placeholder || undefined,
      fieldType: field.fieldType as CreateCustomFieldDto['fieldType'],
      config: parse<Record<string, unknown>>(field.configuration, {}),
      options: field.options.filter((o) => o.isActive).map((o) => ({ key: keys.get(o.key), label: o.label, color: o.color })),
      defaultValue: this.initialValue(field, 'UTC') ? mapped : '',
      isRequired: field.isRequired,
      scopeType: field.scopeType,
      scopeIds: field.scopeType === 'TASK_TYPE' ? parse<string[]>(field.scopeIds, []) : field.scopes.flatMap((s) => s.departmentId || s.projectId || []),
      visibility: field.visibility,
      viewRoleKeys: parse<string[]>(field.viewRoleKeys, []),
      editRoleKeys: parse<string[]>(field.editRoleKeys, []),
      includeInExports: field.includeInExports,
      showInTaskCard: field.showInTaskCard,
      showInQuickCreate: field.showInQuickCreate,
      formulaExpression: field.formulaExpression || undefined,
    });
  }

  async reorderCustomFields(userId: string, workspaceId: string, ids: string[]) {
    await this.assertManage(userId, workspaceId, 'update');
    const unique = [...new Set(ids)];
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      const rows = await tx.customField.findMany({ where: { workspaceId }, select: { id: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
      const known = new Set(rows.map((r) => r.id));
      if (unique.some((id) => !known.has(id))) this.refuse('INVALID_FIELD_ORDER', 'One of the fields is not in this workspace. Refresh and try again.');
      // Fields left out of the list keep their place after the ones that were sent
      const order = [...unique, ...rows.map((r) => r.id).filter((id) => !unique.includes(id))];
      for (const [i, id] of order.entries()) await tx.customField.update({ where: { id }, data: { sortOrder: (i + 1) * 10 } });
    });
    await this.record(userId, workspaceId, 'reordered', { id: workspaceId, name: 'order' }, undefined, { order: unique });
    return this.listCustomFields(userId, workspaceId, { includeArchived: true });
  }

  async archiveCustomField(userId: string, fieldId: string) {
    const field = await this.load(userId, fieldId);
    await this.assertManage(userId, field.workspaceId, 'archive', [this.targetOf(field)]);
    if (field.isArchived) return this.format(field);
    const updated = await this.prisma.customField.update({
      where: { id: fieldId },
      data: { isArchived: true, archivedAt: new Date(), updatedBy: userId },
      include: INCLUDE,
    });
    await this.record(userId, field.workspaceId, 'archived', updated);
    return this.format(updated);
  }

  async restoreCustomField(userId: string, fieldId: string) {
    const field = await this.load(userId, fieldId);
    await this.assertManage(userId, field.workspaceId, 'restore', [this.targetOf(field)]);
    if (!field.isArchived) return this.format(field);
    await this.entitlements?.assertFeature(field.workspaceId, 'custom_fields');
    await this.entitlements?.assertCapacity(field.workspaceId, 'custom_fields_max');
    const updated = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, field.workspaceId);
      await this.assertNameFree(tx, field.workspaceId, field.name, fieldId);
      return tx.customField.update({
        where: { id: fieldId },
        data: {
          isArchived: false,
          archivedAt: null,
          updatedBy: userId,
          // Tasks made while the field was archived could not fill it in
          ...(field.isRequired ? { requiredSince: new Date() } : {}),
        },
        include: INCLUDE,
      });
    });
    await this.record(userId, field.workspaceId, 'restored', updated);
    return this.format(updated);
  }

  /** Only a field nobody has answered can be deleted; otherwise it is archived. */
  async deleteCustomField(userId: string, fieldId: string) {
    const field = await this.load(userId, fieldId);
    await this.assertManage(userId, field.workspaceId, 'archive', [this.targetOf(field)]);
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM custom_fields WHERE id = ${fieldId} FOR UPDATE`;
      const used = await tx.taskCustomFieldValue.count({ where: { customFieldId: fieldId } });
      if (used > 0)
        throw new ConflictException({
          code: 'CUSTOM_FIELD_HAS_VALUES',
          message: `"${field.name}" has answers on ${used} task${used === 1 ? '' : 's'}. Archive it to keep them.`,
        });
      await tx.customField.delete({ where: { id: fieldId } });
    });
    await this.record(userId, field.workspaceId, 'deleted', field, this.snapshot(field));
    return { success: true, message: 'Custom field deleted.' };
  }

  // ------------------------------------------------------------------ Values

  /** Kept for callers that check one value outside a task. */
  validateValueForField(
    field: { name: string; fieldType: string; isRequired?: boolean; configuration?: string | null; options?: FieldShape['options'] },
    rawValue: string,
  ) {
    const raw = parse<FieldConfig & { options?: Array<string | { value: string; label?: string }> }>(field.configuration, {});
    const options =
      field.options ||
      (raw.options || []).map((o) => (typeof o === 'string' ? { key: o, label: o } : { key: o.value, label: o.label || o.value }));
    const shape: FieldShape = { name: field.name, fieldType: field.fieldType, isRequired: field.isRequired, config: raw, options };
    try {
      const out = normalizeValue(shape, rawValue, { timezone: 'UTC', keep: [rawValue.trim()] });
      if (field.isRequired && !satisfiesRequired(shape, out?.value))
        throw new FieldValueError('CUSTOM_FIELD_REQUIRED', `"${field.name}" is required.`);
    } catch (e) {
      if (e instanceof FieldValueError) this.refuse(e.code, e.message);
      throw e;
    }
  }

  private throwIssues(issues: FieldIssue[]) {
    if (issues.length === 0) return;
    throw new BadRequestException({
      code: issues.length === 1 ? issues[0].code : 'CUSTOM_FIELDS_INVALID',
      message: issues.length === 1 ? issues[0].message : issues.map((i) => i.message).join(' '),
      fieldIssues: issues,
    });
  }

  private readonly unknown = (id: string): FieldIssue => ({
    customFieldId: id,
    name: '',
    code: 'INVALID_CUSTOM_FIELD',
    message: 'This custom field does not exist.',
  });

  /** Last answer wins when a field is sent twice. */
  private inputs(list: FieldValueInput[] | undefined): Map<string, string> {
    return new Map((list || []).map((i) => [i.customFieldId, i.value ?? '']));
  }

  /**
   * Answers of a new task: what was sent, then defaults for fields left out. Runs before anything is saved.
   * `enforceRequired` is off where nobody could have filled in the form (recurrences, copies, client requests);
   * those tasks are asked when they are completed.
   */
  async prepareForCreate(
    userId: string | null,
    workspaceId: string,
    ctx: TaskFieldContext,
    values: FieldValueInput[] | undefined,
    opts: { enforceRequired: boolean },
  ): Promise<FieldChange[]> {
    const all = await this.fieldsOf(workspaceId, true);
    const sent = this.inputs(values);
    if (all.length === 0 && sent.size === 0) return [];
    const viewer = userId ? await this.viewer(userId, workspaceId) : null;
    const issues: FieldIssue[] = [];
    const byId = new Map(all.map((f) => [f.id, f]));
    for (const [id, value] of sent) {
      const f = byId.get(id);
      if (!f || (viewer && !mayView(viewer, f))) issues.push(this.unknown(id));
      else if (!isEmptyValue(f.fieldType, value) && f.isArchived)
        issues.push({ customFieldId: id, name: f.name, code: 'CUSTOM_FIELD_ARCHIVED', message: `"${f.name}" is archived.` });
      else if (!isEmptyValue(f.fieldType, value) && !this.appliesTo(f, ctx))
        issues.push({ customFieldId: id, name: f.name, code: 'CUSTOM_FIELD_NOT_APPLICABLE', message: `"${f.name}" does not apply to this task's department or project.` });
    }
    this.throwIssues(issues);

    const fields = all.filter((f) => !f.isArchived && this.appliesTo(f, ctx));
    const { base, refs } = await this.valueContext(workspaceId, fields);
    const changes: FieldChange[] = [];
    for (const f of fields) {
      const shape = this.shape(f);
      const editable = !viewer || mayEdit(viewer, f);
      const given = sent.get(f.id);
      const raw = given !== undefined && editable ? given : this.initialValue(f, base.timezone);
      if (given !== undefined && !editable && !isEmptyValue(f.fieldType, given) && given !== this.initialValue(f, base.timezone)) {
        issues.push({ customFieldId: f.id, name: f.name, code: 'CUSTOM_FIELD_EDIT_RESTRICTED', message: `You may not fill in "${f.name}".` });
        continue;
      }
      let next: TypedValue | null = null;
      try {
        next = kindOf(f.fieldType) === 'computed' ? null : normalizeValue(shape, raw, { ...base, referenceIds: refs.get(f.fieldType) });
      } catch (e) {
        if (!(e instanceof FieldValueError)) throw e;
        // A default that stopped being valid is dropped; a typed answer is reported
        if (given !== undefined) issues.push({ customFieldId: f.id, name: f.name, code: e.code, message: e.message });
        else next = null;
        if (given !== undefined) continue;
      }
      if (f.isRequired && opts.enforceRequired && editable && !satisfiesRequired(shape, next?.value)) {
        issues.push(this.requiredIssue(f));
        continue;
      }
      if (next) changes.push({ field: f, next, previous: null, previousText: '', nextText: '' });
    }
    this.throwIssues(issues);
    return changes;
  }

  private requiredIssue(f: FieldRow): FieldIssue {
    const mustTick = kindOf(f.fieldType) === 'boolean' && parse<FieldConfig>(f.configuration, {}).requiredRule === 'CHECKED';
    return {
      customFieldId: f.id,
      name: f.name,
      code: 'CUSTOM_FIELD_REQUIRED',
      message: mustTick ? `"${f.name}" must be ticked.` : `"${f.name}" is required.`,
    };
  }

  /**
   * Answers changed on an existing task. Required rules:
   * a required answer cannot be cleared; a field that starts to apply because of this edit must be answered;
   * other edits of older tasks are never blocked.
   */
  async prepareForUpdate(
    userId: string,
    task: { id: string; workspaceId: string; parentTaskId?: string | null },
    before: TaskFieldContext,
    after: TaskFieldContext,
    values: FieldValueInput[],
  ): Promise<FieldChange[]> {
    const sent = this.inputs(values);
    const [viewer, all, stored] = await Promise.all([
      this.viewer(userId, task.workspaceId),
      this.fieldsOf(task.workspaceId, true),
      this.prisma.taskCustomFieldValue.findMany({ where: { taskId: task.id, workspaceId: task.workspaceId } }),
    ]);
    const current = new Map(stored.map((v) => [v.customFieldId, v.value]));
    const byId = new Map(all.map((f) => [f.id, f]));
    const touched = [...sent.keys()].flatMap((id) => byId.get(id) || []);
    const { base, refs } = await this.valueContext(task.workspaceId, touched);
    const issues: FieldIssue[] = [];
    const changes: FieldChange[] = [];

    for (const [id, raw] of sent) {
      const f = byId.get(id);
      if (!f || !mayView(viewer, f)) {
        issues.push(this.unknown(id));
        continue;
      }
      const shape = this.shape(f);
      const old = current.get(id) ?? null;
      // Forms send everything back: what did not change is not judged again
      if (String(raw).trim() === (old ?? '').trim() || (isEmptyValue(f.fieldType, raw) && isEmptyValue(f.fieldType, old))) continue;
      const add = (code: string, message: string) => issues.push({ customFieldId: id, name: f.name, code, message });
      if (f.isArchived) {
        add('CUSTOM_FIELD_ARCHIVED', `"${f.name}" is archived and cannot be changed.`);
        continue;
      }
      if (!this.appliesTo(f, after)) {
        add('CUSTOM_FIELD_NOT_APPLICABLE', `"${f.name}" does not apply to this task's department or project.`);
        continue;
      }
      if (!mayEdit(viewer, f)) {
        add('CUSTOM_FIELD_EDIT_RESTRICTED', `You may not change "${f.name}".`);
        continue;
      }
      try {
        const keep = old === null ? [] : f.fieldType === 'MULTI_SELECT' ? parseKeys(old) : [old];
        const next = normalizeValue(shape, raw, { ...base, referenceIds: refs.get(f.fieldType), keep });
        if (f.isRequired && satisfiesRequired(shape, old) && !satisfiesRequired(shape, next?.value)) {
          issues.push(this.requiredIssue(f));
          continue;
        }
        if ((next?.value ?? null) === old) continue;
        changes.push({ field: f, next, previous: old, previousText: '', nextText: '' });
      } catch (e) {
        if (!(e instanceof FieldValueError)) throw e;
        add(e.code, e.message);
      }
    }

    if (!task.parentTaskId) {
      for (const f of all) {
        if (f.isArchived || !f.isRequired || this.appliesTo(f, before) || !this.appliesTo(f, after) || !mayEdit(viewer, f)) continue;
        if (issues.some((i) => i.customFieldId === f.id)) continue;
        const change = changes.find((c) => c.field.id === f.id);
        const value = change ? change.next?.value : current.get(f.id);
        if (!satisfiesRequired(this.shape(f), value)) issues.push(this.requiredIssue(f));
      }
    }
    this.throwIssues(issues);
    await this.describe(task.workspaceId, changes, base.timezone);
    return changes;
  }

  /** Readable before and after texts for the history. */
  private async describe(workspaceId: string, changes: FieldChange[], timezone: string) {
    const look = await this.lookups(
      workspaceId,
      changes.flatMap((c) => [
        { field: c.field, value: c.previous },
        { field: c.field, value: c.next?.value },
      ]),
      timezone,
    );
    for (const c of changes) {
      const shape = this.shape(c.field);
      c.previousText = displayValue(shape, c.previous, look);
      c.nextText = displayValue(shape, c.next?.value, look);
    }
  }

  /** Writes checked changes inside the task's transaction. */
  async writeChanges(
    tx: Tx,
    target: { workspaceId: string; taskId: string; userId: string | null; history: boolean },
    changes: FieldChange[],
  ) {
    if (changes.length === 0) return;
    const ids = changes.map((c) => c.field.id);
    // The definition may not change type or disappear between the check and the write
    const live = await tx.$queryRaw<Array<{ id: string; field_type: string; is_archived: boolean }>>`
      SELECT id, field_type, is_archived FROM custom_fields
      WHERE workspace_id = ${target.workspaceId} AND id IN (${Prisma.join(ids)}) FOR SHARE`;
    const state = new Map(live.map((r) => [r.id, r]));
    for (const c of changes) {
      const now = state.get(c.field.id);
      if (!now || now.is_archived || now.field_type !== c.field.fieldType)
        throw new ConflictException({
          code: 'CUSTOM_FIELD_CHANGED',
          message: `"${c.field.name}" was changed by somebody else. Refresh and try again.`,
        });
    }
    for (const { field, next, previous, previousText, nextText } of changes) {
      const where = { taskId_customFieldId: { taskId: target.taskId, customFieldId: field.id } };
      if (next) {
        const data = {
          value: next.value,
          numberValue: next.numberValue,
          dateValue: next.dateValue,
          booleanValue: next.booleanValue,
          optionKeys: next.optionKeys,
          memberId: next.memberId,
          updatedBy: target.userId,
        };
        await tx.taskCustomFieldValue.upsert({
          where,
          update: data,
          create: { ...data, workspaceId: target.workspaceId, taskId: target.taskId, customFieldId: field.id },
        });
      } else {
        await tx.taskCustomFieldValue.deleteMany({ where: { taskId: target.taskId, customFieldId: field.id } });
      }
      if (target.history && target.userId && (next?.value ?? null) !== previous) {
        // Values of fields limited to some roles are never copied into the history
        const open = !parse<string[]>(field.viewRoleKeys, []).length;
        await tx.taskActivity.create({
          data: {
            workspaceId: target.workspaceId,
            taskId: target.taskId,
            actorId: target.userId,
            activityType: 'task.custom_field.updated',
            changedField: `customField:${field.name}`,
            previousValue: open ? previousText.slice(0, 200) || null : null,
            newValue: open ? nextText.slice(0, 200) || null : null,
            metadata: JSON.stringify({ customFieldId: field.id, fieldName: field.name }),
          },
        });
      }
    }
  }

  /** Answers copied to another task: live fields only, without choices or people that are gone. */
  async copyValues(tx: Tx, workspaceId: string, fromTaskId: string, toTaskId: string, ctx: TaskFieldContext, userId: string | null) {
    const stored = await tx.taskCustomFieldValue.findMany({
      where: { taskId: fromTaskId, workspaceId, customField: { workspaceId, isArchived: false } },
      include: { customField: { include: INCLUDE } },
    });
    const fields = stored.map((s) => s.customField as FieldRow);
    if (fields.length === 0) return;
    const { base, refs } = await this.valueContext(workspaceId, fields);
    const changes: FieldChange[] = [];
    for (const s of stored) {
      const f = s.customField as FieldRow;
      if (!this.appliesTo(f, ctx)) continue;
      const live = new Set(f.options.filter((o) => o.isActive).map((o) => o.key));
      const raw =
        f.fieldType === 'MULTI_SELECT' ? JSON.stringify(parseKeys(s.value).filter((k) => live.has(k))) : s.value;
      try {
        const next = normalizeValue(this.shape(f), raw, { ...base, referenceIds: refs.get(f.fieldType) });
        if (next) changes.push({ field: f, next, previous: null, previousText: '', nextText: '' });
      } catch (e) {
        if (!(e instanceof FieldValueError)) throw e;
      }
    }
    await this.writeChanges(tx, { workspaceId, taskId: toTaskId, userId, history: false }, changes);
  }

  /** Required answers still missing on a task. Tasks older than the rule, and subtasks, are left alone. */
  async missingRequired(task: {
    id: string;
    workspaceId: string;
    projectId: string | null;
    departmentId: string | null;
    taskType: string;
    parentTaskId?: string | null;
    createdAt: Date;
  }, db: Prisma.TransactionClient | PrismaService = this.prisma): Promise<Array<{ id: string; name: string; fieldType: string }>> {
    if (task.parentTaskId) return [];
    const fields = (await this.fieldsOf(task.workspaceId)).filter(
      (f) => f.isRequired && (!f.requiredSince || task.createdAt >= f.requiredSince),
    );
    if (fields.length === 0) return [];
    const [ctx, stored] = await Promise.all([
      this.contextOfTask(task, db),
      db.taskCustomFieldValue.findMany({ where: { taskId: task.id, workspaceId: task.workspaceId } }),
    ]);
    const current = new Map(stored.map((v) => [v.customFieldId, v.value]));
    return fields
      .filter((f) => this.appliesTo(f, ctx) && !satisfiesRequired(this.shape(f), current.get(f.id)))
      .map((f) => ({ id: f.id, name: f.name, fieldType: f.fieldType }));
  }

  /** Typed answers for automations, approvals and other engines. No permission check: callers act for the system. */
  async typedValues(workspaceId: string, taskId: string) {
    const rows = await this.prisma.taskCustomFieldValue.findMany({
      where: { workspaceId, taskId, customField: { isArchived: false } },
      include: { customField: { include: INCLUDE } },
    });
    return rows.map((r) => ({
      customFieldId: r.customFieldId,
      name: r.customField.name,
      fieldType: r.customField.fieldType,
      kind: kindOf(r.customField.fieldType),
      value: r.value,
      number: r.numberValue === null ? null : Number(r.numberValue),
      date: r.dateValue,
      boolean: r.booleanValue,
      optionKeys: r.optionKeys,
      memberId: r.memberId,
    }));
  }

  // ------------------------------------------------------------------ One task

  private async task(userId: string, taskId: string, permission: PermissionKey) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        departmentId: true,
        taskType: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        deletedAt: true,
        version: true,
      },
    });
    const visible =
      task &&
      !task.deletedAt &&
      (await this.authz.can(userId, PermissionKey.TASK_READ, { workspaceId: task.workspaceId }).catch(() => false));
    if (!task || !visible) throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    if (permission !== PermissionKey.TASK_READ) await this.authz.assertPermission(userId, permission, { workspaceId: task.workspaceId });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, permission === PermissionKey.TASK_READ ? 'view' : 'create_edit_tasks');
    }
    await assertTaskReadable({ prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess }, userId, task);
    return task;
  }

  /** Stored answers of fields this person may see. */
  async getTaskFieldValues(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId: devTask.workspaceId });
      if (devTask.projectId && this.projectAccess) await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'view');
      return devTask.customValues || [];
    }
    const task = await this.task(userId, taskId, PermissionKey.TASK_READ);
    return this.present(userId, task.workspaceId, await this.storedWithFields(taskId));
  }

  private storedWithFields(taskId: string) {
    return this.prisma.taskCustomFieldValue.findMany({ where: { taskId }, include: { customField: { include: INCLUDE } } });
  }

  private async present(userId: string, workspaceId: string, rows: Awaited<ReturnType<CustomFieldsService['storedWithFields']>>) {
    const [viewer, tz] = await Promise.all([this.viewer(userId, workspaceId), this.timezone(workspaceId)]);
    const seen = rows.filter((r) => r.workspaceId === workspaceId && mayView(viewer, r.customField));
    const look = await this.lookups(workspaceId, seen.map((r) => ({ field: r.customField as FieldRow, value: r.value })), tz);
    return seen.map((r) => ({
      id: r.id,
      workspaceId: r.workspaceId,
      taskId: r.taskId,
      customFieldId: r.customFieldId,
      value: r.value,
      display: displayValue(this.shape(r.customField), r.value, look),
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      customField: { ...this.format(r.customField as FieldRow), scopeIds: [] },
    }));
  }

  /** The custom fields section of a task: fields that apply now, and earlier answers of fields that no longer do. */
  async getTaskFieldForm(userId: string, taskId: string) {
    const task = await this.task(userId, taskId, PermissionKey.TASK_READ);
    const canUpdate =
      (await this.authz.can(userId, PermissionKey.TASK_UPDATE, { workspaceId: task.workspaceId }).catch(() => false)) &&
      (!task.projectId ||
        !this.projectAccess ||
        (await this.projectAccess
          .assertProjectAction(userId, task.projectId, 'create_edit_tasks')
          .then(() => true)
          .catch(() => false)));
    const [viewer, all, rows, ctx, tz] = await Promise.all([
      this.viewer(userId, task.workspaceId),
      this.fieldsOf(task.workspaceId, true),
      this.storedWithFields(taskId),
      this.contextOfTask(task),
      this.timezone(task.workspaceId),
    ]);
    const visible = all.filter((f) => mayView(viewer, f));
    const values = new Map(rows.map((r) => [r.customFieldId, r]));
    const look = await this.lookups(
      task.workspaceId,
      visible.map((f) => ({ field: f, value: values.get(f.id)?.value })),
      tz,
    );
    const current = visible.filter((f) => !f.isArchived && this.appliesTo(f, ctx));
    const ids = new Set(current.map((f) => f.id));
    return {
      taskId,
      taskVersion: task.version,
      timezone: tz,
      canEdit: canUpdate,
      fields: current.map((f) => ({
        ...this.format(f, { canEdit: canUpdate && mayEdit(viewer, f) && kindOf(f.fieldType) !== 'computed' }),
        scopeIds: [],
        value: values.get(f.id)?.value ?? '',
        display: displayValue(this.shape(f), values.get(f.id)?.value, look),
      })),
      history: visible
        .filter((f) => !ids.has(f.id) && values.has(f.id))
        .map((f) => ({
          id: f.id,
          name: f.name,
          fieldType: f.fieldType,
          display: displayValue(this.shape(f), values.get(f.id)?.value, look),
          reason: f.isArchived ? 'ARCHIVED' : 'OUT_OF_SCOPE',
        })),
      members: current.some((f) => f.fieldType === 'USER') ? await this.members(task.workspaceId) : [],
    };
  }

  /** Saves several answers of one task together, or none of them. */
  async setTaskFieldValues(userId: string, taskId: string, values: FieldValueInput[]) {
    const task = await this.task(userId, taskId, PermissionKey.TASK_UPDATE);
    const ctx = await this.contextOfTask(task);
    const changes = await this.prepareForUpdate(userId, task, ctx, ctx, values);
    if (changes.length > 0) {
      const version = await this.prisma.$transaction(async (tx) => {
        await this.writeChanges(tx, { workspaceId: task.workspaceId, taskId, userId, history: true }, changes);
        return (await tx.task.update({ where: { id: taskId }, data: { version: { increment: 1 } }, select: { version: true } })).version;
      });
      await this.outboxService
        ?.recordEvent({
          eventType: 'task.updated',
          workspaceId: task.workspaceId,
          actorId: userId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: version,
          data: { taskId, changedFields: ['customValues'], customFieldIds: changes.map((c) => c.field.id) },
        })
        .catch(() => null);
    }
    return this.getTaskFieldForm(userId, taskId);
  }

  async setTaskFieldValue(userId: string, taskId: string, fieldId: string, dto: SetCustomFieldValueDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) return this.setDevValue(userId, devTask, fieldId, dto.value);
    const form = await this.setTaskFieldValues(userId, taskId, [{ customFieldId: fieldId, value: dto.value }]);
    const row = (await this.getTaskFieldValues(userId, taskId)).find((v: { customFieldId: string }) => v.customFieldId === fieldId);
    return row || { taskId, customFieldId: fieldId, value: '', taskVersion: form.taskVersion };
  }

  async deleteTaskFieldValue(userId: string, taskId: string, fieldId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devTask.workspaceId });
      if (devTask.projectId && this.projectAccess) await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      devTask.customValues = (devTask.customValues || []).filter((v: any) => v.customFieldId !== fieldId);
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      return { success: true, message: 'Custom field value removed from task.' };
    }
    await this.setTaskFieldValues(userId, taskId, [{ customFieldId: fieldId, value: '' }]);
    return { success: true, message: 'Custom field value removed from task.' };
  }

  /** Offline development store. */
  private async setDevValue(userId: string, devTask: any, fieldId: string, value: string) {
    const store = this.devStore!;
    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, { workspaceId: devTask.workspaceId });
    if (devTask.projectId && this.projectAccess) await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
    const field = (store.customFields.get(devTask.workspaceId) || []).find((f: any) => f.id === fieldId);
    if (!field || field.isArchived)
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found or archived.' });
    this.validateValueForField(field, value);
    const existing = (devTask.customValues || []).find((v: any) => v.customFieldId === fieldId);
    const previous = existing?.value ?? null;
    const row = existing || {
      id: store.nextId('cfv'),
      workspaceId: devTask.workspaceId,
      taskId: devTask.id,
      customFieldId: fieldId,
      customField: field,
      createdAt: new Date(),
    };
    row.value = value;
    row.updatedAt = new Date();
    devTask.customValues = [...(devTask.customValues || []).filter((v: any) => v.customFieldId !== fieldId), row];
    devTask.version = (devTask.version || 1) + 1;
    devTask.updatedAt = new Date();
    if (previous !== value) {
      const list = store.taskActivities.get(devTask.id) || [];
      list.unshift({
        id: store.nextId('tact'),
        workspaceId: devTask.workspaceId,
        taskId: devTask.id,
        actorId: userId,
        activityType: 'task.custom_field.updated',
        changedField: `customField:${field.name}`,
        previousValue: previous,
        newValue: value,
        createdAt: new Date(),
      });
      store.taskActivities.set(devTask.id, list);
    }
    await this.outboxService
      ?.recordEvent({
        eventType: 'task.updated',
        workspaceId: devTask.workspaceId,
        resourceType: 'task',
        resourceId: devTask.id,
        resourceVersion: devTask.version,
        data: { taskId: devTask.id, customFieldId: fieldId },
      })
      .catch(() => null);
    return row;
  }
}
