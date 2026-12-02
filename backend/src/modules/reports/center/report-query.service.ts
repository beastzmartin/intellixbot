import { DisplayLookups, FieldConfig } from '../../custom-fields/custom-field-types';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { Relation, ReportConfig, NumberRange, Tri } from './report-config';
import {
  Cell,
  ColumnDefinition,
  COLUMN_BY_KEY,
  customFieldColumn,
  Need,
  RecordContext,
  REPORT_COLUMNS,
  ReportRecord,
  TimeTotals,
} from './report-columns.registry';
import {
  dayEdges,
  DayEdges,
  overdueBucket,
  RECURRING,
  taskFlags,
  UNASSIGNED,
} from './report-metrics';
import { limits } from './report-limits';
import { ResolvedPeriod } from './report-period';
import { sumTime } from './report-time';
import { Db } from './report-facts.service';
import {
  and,
  like,
  or,
  ReportActor,
  ReportScopeService,
  textArray,
  utc,
} from './report-scope.service';
import { reportMode, reportType, RowSource } from './report-types.registry';

const sql = Prisma.sql;

export interface PlannedColumn {
  key: string;
  label: string;
  type: ColumnDefinition['type'];
  group: string;
}

export interface ReportPlan {
  source: RowSource;
  columns: ColumnDefinition[];
  /** What is stored with the report and shown in the viewer */
  planned: PlannedColumn[];
  requiredPermissions: string[];
  from: Prisma.Sql;
  where: Prisma.Sql;
  orderBy: Prisma.Sql;
  idColumn: Prisma.Sql;
  scopeLevel: PermissionScope;
}

export interface ReportRow {
  taskId: string | null;
  projectId: string | null;
  subjectUserId: string | null;
  cells: Cell[];
}

/* eslint-disable @typescript-eslint/no-explicit-any -- Prisma selections are assembled from the selected columns */
@Injectable()
export class ReportQueryService {
  constructor(
    private readonly db: PrismaService,
    private readonly scope: ReportScopeService,
  ) {}

  /** Columns this person may use for a row source. The browser shows them; the server decides with the same list. */
  async availableColumns(a: ReportActor, source: RowSource): Promise<ColumnDefinition[]> {
    const fields = await this.db.customField.findMany({
      where: { workspaceId: a.workspaceId, isArchived: false, includeInExports: true },
      include: { options: true, scopes: true },
      orderBy: { sortOrder: 'asc' },
      take: 100,
    });
    const projects = new Set(a.projectIds);
    const usable = fields
      .filter((f) => f.scopeType !== 'PROJECT' || f.scopes.some((s) => s.projectId && projects.has(s.projectId)))
      .filter((f) => this.roleMayView(a, f.viewRoleKeys))
      .filter((f) => !['GUEST', 'PROJECT_COLLABORATOR'].includes(a.roleKey || '') || f.visibility === 'CLIENT_SHARED');
    const has = (type: string) => usable.some((f) => f.fieldType === type);
    const w = a.workspaceId;
    const [people, departments, named, clients] = await Promise.all([
      has('USER')
        ? this.db.user.findMany({
            where: { workspaceMemberships: { some: { workspaceId: w } } },
            select: { id: true, displayName: true },
          })
        : [],
      has('DEPARTMENT') ? this.db.department.findMany({ where: { workspaceId: w }, select: { id: true, name: true } }) : [],
      has('PROJECT')
        ? this.db.project.findMany({ where: { workspaceId: w, id: { in: a.projectIds } }, select: { id: true, name: true } })
        : [],
      has('CLIENT') && a.permissions.has(PermissionKey.CLIENT_READ)
        ? this.db.client.findMany({ where: { workspaceId: w }, select: { id: true, name: true } })
        : [],
    ]);
    const look: DisplayLookups = {
      timezone: a.timezone,
      members: new Map(people.map((p) => [p.id, p.displayName || 'Member'])),
      references: new Map([...departments, ...named, ...clients].map((r) => [r.id, r.name])),
    };
    const custom = usable.map((f) =>
      customFieldColumn({
        id: f.id,
        visibility: f.visibility,
        shape: {
          id: f.id,
          name: f.name,
          fieldType: f.fieldType,
          config: this.fieldConfig(f.configuration),
          options: f.options.map((o) => ({ key: o.key, label: o.label })),
        },
        look,
      }),
    );
    return [...REPORT_COLUMNS, ...custom].filter(
      (c) => c.sources.includes(source) && this.mayUse(a, c),
    );
  }

  private fieldConfig(raw: string | null): FieldConfig {
    try {
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  private roleMayView(a: ReportActor, viewRoleKeys: string | null): boolean {
    if (!viewRoleKeys) return true;
    try {
      const keys = JSON.parse(viewRoleKeys);
      return (
        !Array.isArray(keys) || !keys.length || keys.includes(a.roleKey) || a.roleKey === 'OWNER'
      );
    } catch {
      return false;
    }
  }

  private mayUse(a: ReportActor, c: ColumnDefinition): boolean {
    if (a.audience === 'CLIENT') return c.clientVisible === true;
    return !c.permission || a.permissions.has(c.permission);
  }

  /** Validates everything in a configuration against the person, and turns it into one query. */
  async plan(
    a: ReportActor,
    config: ReportConfig,
    period: ResolvedPeriod,
    now: Date,
  ): Promise<ReportPlan> {
    const type = reportType(config.reportType);
    const mode = reportMode(config.reportType, config.mode);
    if (!mode) {
      throw new BadRequestException({
        code: 'REPORT_CONFIG_INVALID',
        message: `${type.label} does not support this mode.`,
      });
    }
    if (a.audience === 'CLIENT' && !type.clientAllowed) {
      throw new ForbiddenException({
        code: 'REPORT_TYPE_DENIED',
        message: 'This report type is not available to clients.',
      });
    }
    if (type.permission && a.audience === 'INTERNAL' && !a.permissions.has(type.permission)) {
      throw new ForbiddenException({
        code: 'REPORT_TYPE_DENIED',
        message: `You do not have access to the ${type.label}.`,
      });
    }
    if (config.period.preset !== 'ALL_TIME' && !type.bases.includes(config.period.basis)) {
      throw new BadRequestException({
        code: 'REPORT_CONFIG_INVALID',
        message: 'This date cannot be used with the selected report type.',
        field: 'period.basis',
      });
    }
    await this.assertScope(a, config);

    const available = await this.availableColumns(a, mode.source);
    const byKey = new Map(available.map((c) => [c.key, c]));
    if (!config.columns.length) {
      throw new BadRequestException({
        code: 'REPORT_COLUMNS_REQUIRED',
        message: 'Select at least one column.',
        field: 'columns',
      });
    }
    const columns = config.columns.map(({ key }) => {
      const c = byKey.get(key);
      if (c) return c;
      const known = COLUMN_BY_KEY.get(key);
      if (known && known.sources.includes(mode.source)) {
        throw new ForbiddenException({
          code: 'REPORT_COLUMN_DENIED',
          message: `You do not have access to the column "${known.label}".`,
        });
      }
      throw new BadRequestException({
        code: 'REPORT_COLUMN_UNKNOWN',
        message: 'A selected column is not available for this report.',
        field: 'columns',
      });
    });

    const scopeLevel =
      type.personal && a.createScope !== PermissionScope.NO_ACCESS
        ? PermissionScope.OWN
        : a.createScope;
    const permissions = new Set<string>(
      columns.flatMap((c) => (c.permission ? [c.permission] : [])),
    );
    if (type.permission) permissions.add(type.permission);
    return {
      source: mode.source,
      columns,
      planned: columns.map((c, i) => ({
        key: c.key,
        label: config.columns[i].label || c.label,
        type: c.type,
        group: c.group,
      })),
      requiredPermissions: a.audience === 'CLIENT' ? [] : Array.from(permissions),
      scopeLevel,
      ...this.sourceSql(
        a,
        config,
        period,
        now,
        mode.source,
        // Personal reports may list work the person follows; the relation filter decides
        type.personal ? PermissionScope.ASSIGNED : scopeLevel,
        Boolean(type.personal),
      ),
    };
  }

  /** Ids in a request are claims. Each must exist in this workspace and be within reach. */
  private async assertScope(a: ReportActor, config: ReportConfig): Promise<void> {
    const deny = (what: string): never => {
      throw new ForbiddenException({
        code: 'REPORT_SCOPE_DENIED',
        message: `A selected ${what} is not available to you.`,
      });
    };
    const { scope: s, filters: f } = config;
    const projects = new Set(s.includeArchivedProjects ? a.projectIds : a.activeProjectIds);
    if (s.projectIds.some((id) => !projects.has(id))) deny('project');
    if (a.audience === 'CLIENT') {
      if (
        s.departmentIds.length ||
        s.teamIds.length ||
        s.memberIds.length ||
        s.withoutProject ||
        s.unassigned ||
        s.includePrivateTasks ||
        f.clientIds.length ||
        f.customFields.length ||
        f.creationSources.length ||
        f.labelIds.length ||
        f.approvalStatuses.length ||
        f.billable !== 'ANY' ||
        f.hasProof !== 'ANY' ||
        f.actualMinutes.min !== null ||
        f.actualMinutes.max !== null ||
        f.kinds.length
      ) {
        deny('filter');
      }
      return;
    }
    const type = reportType(config.reportType);
    if (
      type.requires === 'DEPARTMENT' &&
      !a.permissions.has(PermissionKey.DEPARTMENT_VIEW) &&
      a.createScope !== PermissionScope.ALL
    ) {
      deny('department');
    }
    if (s.departmentIds.length) {
      const wide = a.createScope === PermissionScope.ALL;
      const found = await this.db.department.count({
        where: {
          workspaceId: a.workspaceId,
          deletedAt: null,
          id: {
            in: wide ? s.departmentIds : s.departmentIds.filter((d) => a.departmentIds.includes(d)),
          },
        },
      });
      if (found !== s.departmentIds.length) deny('department');
    }
    if (s.teamIds.length) {
      const allowed = new Set((await this.teams(a)).map((t) => t.id));
      if (s.teamIds.some((id) => !allowed.has(id))) deny('team');
    }
    const people = [...s.memberIds, ...f.assignedByIds, ...f.createdByIds];
    if (people.length) {
      const allowed = new Set((await this.scope.selectableMembers(a, true)).map((m) => m.id));
      if (people.some((id) => !allowed.has(id))) deny('person');
    }
    const inWorkspace = async (
      ids: string[],
      what: string,
      count: (ids: string[]) => Promise<number>,
    ): Promise<void> => {
      if (ids.length && (await count(ids)) !== ids.length) deny(what);
    };
    const w = a.workspaceId;
    await Promise.all([
      inWorkspace(f.labelIds, 'tag', (id) =>
        this.db.label.count({ where: { workspaceId: w, id: { in: id } } }),
      ),
      inWorkspace(f.statusIds, 'status', (id) =>
        this.db.taskStatus.count({ where: { workspaceId: w, id: { in: id } } }),
      ),
      inWorkspace(f.milestoneIds, 'milestone', (id) =>
        this.db.milestone.count({
          where: { workspaceId: w, id: { in: id }, projectId: { in: a.projectIds } },
        }),
      ),
      inWorkspace(f.taskGroupIds, 'task group', (id) =>
        this.db.projectTaskGroup.count({
          where: { id: { in: id }, project: { workspaceId: w }, projectId: { in: a.projectIds } },
        }),
      ),
      inWorkspace(f.clientIds, 'client', (id) =>
        this.db.client.count({ where: { workspaceId: w, id: { in: id } } }),
      ),
      inWorkspace(
        f.customFields.map((c) => c.fieldId),
        'custom field',
        async () => {
          const allowed = await this.availableColumns(a, 'TASK');
          const keys = new Set(allowed.map((c) => c.key));
          return f.customFields.filter((c) => keys.has(`cf_${c.fieldId}`)).length;
        },
      ),
    ]);
    if (f.clientIds.length && !a.permissions.has(PermissionKey.CLIENT_READ)) deny('client');
    if (
      (f.actualMinutes.min !== null || f.actualMinutes.max !== null || f.billable !== 'ANY') &&
      !a.permissions.has(PermissionKey.TIME_TRACKING_READ)
    ) {
      deny('time filter');
    }
  }

  async teams(a: ReportActor): Promise<Array<{ id: string; name: string }>> {
    if (a.audience === 'CLIENT') return [];
    return this.db.team.findMany({
      where: {
        status: 'ACTIVE',
        organization: { workspaces: { some: { id: a.workspaceId } } },
        ...(a.createScope === PermissionScope.ALL
          ? {}
          : { members: { some: { userId: a.userId } } }),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  // ------------------------------------------------------------------ SQL

  private sourceSql(
    a: ReportActor,
    config: ReportConfig,
    period: ResolvedPeriod,
    now: Date,
    source: RowSource,
    scopeLevel: PermissionScope,
    personal: boolean,
  ): Pick<ReportPlan, 'from' | 'where' | 'orderBy' | 'idColumn'> {
    const task = and([
      this.scope.taskPredicate(a, {
        scope: scopeLevel,
        includePrivate: config.scope.includePrivateTasks,
      }),
      ...this.filterSql(
        a,
        config,
        now,
        source,
        personal,
        dayEdges(now, period.timezone, period.weekStartsOn ?? 1),
      ),
    ]);
    switch (source) {
      case 'TIME_ENTRY':
        return {
          from: sql`time_entries e JOIN tasks t ON t.id = e.task_id`,
          where: and([
            sql`e.workspace_id = ${a.workspaceId}`,
            sql`e.deleted_at IS NULL`,
            task,
            ...(this.scope.ownTimeOnly(a) ||
            scopeLevel === PermissionScope.OWN ||
            scopeLevel === PermissionScope.ASSIGNED
              ? [sql`e.user_id = ${a.userId}`]
              : []),
            ...(config.scope.memberIds.length
              ? [sql`e.user_id = ANY(${textArray(config.scope.memberIds)})`]
              : []),
            ...(config.scope.teamIds.length
              ? [
                  sql`e.user_id IN (SELECT tm.user_id FROM team_members tm WHERE tm.team_id = ANY(${textArray(config.scope.teamIds)}))`,
                ]
              : []),
            ...(config.filters.billable === 'ANY'
              ? []
              : [sql`e.is_billable = ${config.filters.billable === 'YES'}`]),
            ...this.periodSql(period, config.period.basis, { SESSION: sql`e.started_at` }),
          ]),
          orderBy: sql`e.started_at DESC, e.id`,
          idColumn: sql`e.id`,
        };
      case 'APPROVAL_REQUEST':
      case 'APPROVAL_ATTEMPT': {
        const attempt = source === 'APPROVAL_ATTEMPT';
        const decided = sql`(SELECT max(dd.decided_at) FROM approval_decisions dd WHERE dd.request_id = q.id)`;
        return {
          // A request without stored submissions still has its one original attempt
          from: attempt
            ? sql`approval_requests q JOIN tasks t ON t.id = q.task_id
                LEFT JOIN approval_submissions s ON s.request_id = q.id`
            : sql`approval_requests q JOIN tasks t ON t.id = q.task_id`,
          where: and([
            sql`q.workspace_id = ${a.workspaceId}`,
            sql`q.module <> 'IDEA'`,
            task,
            ...(scopeLevel === PermissionScope.OWN || scopeLevel === PermissionScope.ASSIGNED
              ? [
                  sql`(q.requested_by_id = ${a.userId} OR EXISTS (SELECT 1 FROM approval_decisions od WHERE od.request_id = q.id AND od.approver_id = ${a.userId})
                    OR EXISTS (SELECT 1 FROM task_assignments oa WHERE oa.task_id = t.id AND oa.user_id = ${a.userId}) OR t.created_by = ${a.userId} OR t.owner_id = ${a.userId})`,
                ]
              : []),
            ...(config.filters.approvalStatuses.length
              ? [sql`q.status = ANY(${textArray(config.filters.approvalStatuses)})`]
              : []),
            ...this.periodSql(period, config.period.basis, {
              APPROVAL_SUBMITTED: attempt
                ? sql`COALESCE(s.submitted_at, q.requested_at)`
                : sql`q.requested_at`,
              APPROVAL_DECIDED: decided,
            }),
          ]),
          orderBy: attempt
            ? sql`COALESCE(s.submitted_at, q.requested_at) DESC, q.id, s.version`
            : sql`q.requested_at DESC, q.id`,
          idColumn: attempt ? sql`(q.id || ':' || COALESCE(s.id, ''))` : sql`q.id`,
        };
      }
      case 'OCCURRENCE':
        return {
          from: sql`task_occurrences o JOIN recurrence_rules rr ON rr.id = o.recurrence_rule_id JOIN tasks t ON t.id = o.task_id`,
          where: and([
            sql`o.workspace_id = ${a.workspaceId}`,
            task,
            ...(config.filters.recurrenceTypes.length
              ? [sql`rr.recurrence_type = ANY(${textArray(config.filters.recurrenceTypes)})`]
              : []),
            ...this.periodSql(period, config.period.basis, { OCCURRENCE: sql`o.scheduled_for` }),
          ]),
          orderBy: sql`o.scheduled_for DESC, o.id`,
          idColumn: sql`o.id`,
        };
      case 'RECURRENCE_RULE':
        return {
          from: sql`recurrence_rules rr JOIN tasks t ON t.id = rr.source_task_id`,
          where: and([
            sql`rr.workspace_id = ${a.workspaceId}`,
            task,
            ...(config.filters.recurrenceTypes.length
              ? [sql`rr.recurrence_type = ANY(${textArray(config.filters.recurrenceTypes)})`]
              : []),
            ...this.periodSql(period, config.period.basis, {
              OCCURRENCE: sql`rr.next_occurrence_at`,
            }),
          ]),
          orderBy: sql`rr.created_at DESC, rr.id`,
          idColumn: sql`rr.id`,
        };
      default:
        return {
          from: sql`tasks t`,
          where: and([task, ...this.periodSql(period, config.period.basis, {})]),
          orderBy: sql`t.created_at DESC, t.id`,
          idColumn: sql`t.id`,
        };
    }
  }

  private periodSql(
    p: ResolvedPeriod,
    basis: ReportConfig['period']['basis'],
    own: Partial<Record<ReportConfig['period']['basis'], Prisma.Sql>>,
  ): Prisma.Sql[] {
    if (!p.start && !p.end) return [];
    const within = (column: Prisma.Sql): Prisma.Sql =>
      and([
        sql`${column} IS NOT NULL`,
        ...(p.start ? [sql`${column} >= ${utc(p.start)}`] : []),
        ...(p.end ? [sql`${column} < ${utc(p.end)}`] : []),
      ]);
    const override = own[basis];
    if (override) return [within(override)];
    switch (basis) {
      case 'ASSIGNED':
        return [within(sql`t.assigned_at`)];
      case 'START':
        return [within(sql`t.start_date`)];
      case 'DUE':
        return [within(sql`t.due_date`)];
      case 'COMPLETED':
        return [within(sql`t.completed_at`)];
      case 'UPDATED':
        return [within(sql`t.updated_at`)];
      case 'ARCHIVED':
        return [within(sql`t.archived_at`)];
      case 'APPROVAL_SUBMITTED':
        return [
          sql`EXISTS (SELECT 1 FROM approval_requests pq WHERE pq.task_id = t.id AND ${within(sql`pq.requested_at`)})`,
        ];
      case 'APPROVAL_DECIDED':
        return [
          sql`EXISTS (SELECT 1 FROM approval_requests pq JOIN approval_decisions pd ON pd.request_id = pq.id WHERE pq.task_id = t.id AND ${within(sql`pd.decided_at`)})`,
        ];
      case 'SESSION':
        return [
          sql`EXISTS (SELECT 1 FROM time_entries pe WHERE pe.task_id = t.id AND pe.deleted_at IS NULL AND ${within(sql`pe.started_at`)})`,
        ];
      case 'OCCURRENCE':
        return [
          sql`EXISTS (SELECT 1 FROM task_occurrences po WHERE po.task_id = t.id AND ${within(sql`po.scheduled_for`)})`,
        ];
      default:
        return [within(sql`t.created_at`)];
    }
  }

  private relationSql(relation: Relation, userIds: string[]): Prisma.Sql {
    const u = textArray(userIds);
    const assignedTo = sql`(t.primary_assignee_id = ANY(${u}) OR EXISTS (SELECT 1 FROM task_assignments ra WHERE ra.task_id = t.id AND ra.user_id = ANY(${u})))`;
    const assignedBy = sql`(t.assigned_by_id = ANY(${u}) OR EXISTS (SELECT 1 FROM task_assignments ra WHERE ra.task_id = t.id AND ra.assigned_by = ANY(${u})))`;
    switch (relation) {
      case 'ASSIGNED_BY':
        return assignedBy;
      case 'EITHER':
        return or([assignedTo, assignedBy]);
      case 'CREATED_BY':
        return sql`t.created_by = ANY(${u})`;
      case 'REVIEWED_BY':
        return sql`(t.completion_proof_reviewed_by_id = ANY(${u}) OR EXISTS (
          SELECT 1 FROM approval_requests rq JOIN approval_decisions rd ON rd.request_id = rq.id
          WHERE rq.task_id = t.id AND rd.approver_id = ANY(${u})))`;
      case 'COLLABORATED_ON':
        return sql`(EXISTS (SELECT 1 FROM task_watchers rw WHERE rw.task_id = t.id AND rw.user_id = ANY(${u}))
          OR EXISTS (SELECT 1 FROM checklists rc JOIN checklist_items ri ON ri.checklist_id = rc.id
            WHERE rc.task_id = t.id AND (ri.assigned_user_id = ANY(${u}) OR ri.completed_by = ANY(${u}))))`;
      case 'ANY':
        return or([
          assignedTo,
          assignedBy,
          sql`t.created_by = ANY(${u})`,
          sql`t.owner_id = ANY(${u})`,
        ]);
      case 'MANAGED_BY':
        return sql`(EXISTS (SELECT 1 FROM projects rp WHERE rp.id = t.project_id AND rp.owner_id = ANY(${u}))
          OR EXISTS (SELECT 1 FROM project_members rm WHERE rm.project_id = t.project_id AND rm.user_id = ANY(${u}) AND rm.role IN ('OWNER','MANAGER'))
          OR EXISTS (SELECT 1 FROM departments rd WHERE rd.manager_id = ANY(${u}) AND (rd.id = t.department_id
            OR EXISTS (SELECT 1 FROM task_departments rt WHERE rt.task_id = t.id AND rt.department_id = rd.id))))`;
      default:
        return assignedTo;
    }
  }

  /** On approvals, "created by" and "reviewed by" are about the request, not the task. */
  private peopleSql(source: RowSource, relation: Relation, userIds: string[]): Prisma.Sql {
    if (source === 'APPROVAL_REQUEST' || source === 'APPROVAL_ATTEMPT') {
      if (relation === 'CREATED_BY') return sql`q.requested_by_id = ANY(${textArray(userIds)})`;
      if (relation === 'REVIEWED_BY') {
        return sql`EXISTS (SELECT 1 FROM approval_decisions rd WHERE rd.request_id = q.id AND rd.approver_id = ANY(${textArray(userIds)}))`;
      }
    }
    return this.relationSql(relation, userIds);
  }

  private filterSql(
    a: ReportActor,
    config: ReportConfig,
    now: Date,
    source: RowSource,
    personal: boolean,
    edges: DayEdges,
  ): Prisma.Sql[] {
    const { scope: s, filters: f } = config;
    const type = reportType(config.reportType);
    const out: Prisma.Sql[] = [];
    const at = utc(now);
    const flags = taskFlags(now, edges);
    const overdue = flags.OVERDUE;
    const inDepartments = (ids: string[]): Prisma.Sql =>
      sql`(t.department_id = ANY(${textArray(ids)}) OR EXISTS (SELECT 1 FROM task_departments fd WHERE fd.task_id = t.id AND fd.department_id = ANY(${textArray(ids)})))`;

    // Projects. Archived projects are left out unless asked for
    if (s.projectIds.length) {
      out.push(
        or([
          sql`t.project_id = ANY(${textArray(s.projectIds)})`,
          ...(s.withoutProject ? [sql`t.project_id IS NULL`] : []),
        ]),
      );
    } else if (s.withoutProject) {
      out.push(sql`t.project_id IS NULL`);
    } else if (!s.includeArchivedProjects && a.audience === 'INTERNAL') {
      out.push(sql`(t.project_id IS NULL OR t.project_id = ANY(${textArray(a.activeProjectIds)}))`);
    }
    if (type.requires === 'PROJECT') out.push(sql`t.project_id IS NOT NULL`);

    // Departments and teams
    if (s.departmentIds.length) {
      out.push(
        s.includeChildDepartments
          ? sql`(t.department_id IN (${this.childDepartments(a, s.departmentIds)})
              OR EXISTS (SELECT 1 FROM task_departments fd WHERE fd.task_id = t.id AND fd.department_id IN (${this.childDepartments(a, s.departmentIds)})))`
          : inDepartments(s.departmentIds),
      );
    } else if (type.requires === 'DEPARTMENT' && !s.teamIds.length) {
      out.push(
        sql`(t.department_id IS NOT NULL OR EXISTS (SELECT 1 FROM task_departments fd WHERE fd.task_id = t.id))`,
      );
    }
    if (s.teamIds.length && source !== 'TIME_ENTRY') {
      out.push(sql`EXISTS (SELECT 1 FROM task_assignments fa JOIN team_members fm ON fm.user_id = fa.user_id
        WHERE fa.task_id = t.id AND fm.team_id = ANY(${textArray(s.teamIds)}))`);
    }

    // People
    if (personal) {
      out.push(this.relationSql(s.relation, [a.userId]));
    } else if (source !== 'TIME_ENTRY' && (s.memberIds.length || s.unassigned)) {
      out.push(
        or([
          ...(s.memberIds.length ? [this.peopleSql(source, s.relation, s.memberIds)] : []),
          ...(s.unassigned ? [UNASSIGNED] : []),
        ]),
      );
    }

    // Status: any of the chosen ones
    const wantsArchived = f.statusKeys.includes('ARCHIVED');
    const statuses = [
      ...f.statusKeys.map((k) => flags[k]),
      ...(f.statusIds.length ? [sql`t.status_id = ANY(${textArray(f.statusIds)})`] : []),
    ];
    if (statuses.length) out.push(or(statuses));
    // A deadline report means overdue and late tasks unless other deadline states were chosen
    if (type.requires === 'OVERDUE' && !f.statusKeys.length && f.hasDueDate !== 'NO') {
      out.push(or([overdue, flags.DELAYED]));
    }
    if (type.requires === 'UNTIL_DONE') out.push(sql`t.until_done`);
    if (f.cancelled === 'EXCLUDE' && !f.statusKeys.includes('CANCELLED'))
      out.push(sql`NOT ${flags.CANCELLED}`);
    if (f.overdueBuckets.length) {
      out.push(overdue, or(f.overdueBuckets.map((b) => overdueBucket(b, now))));
    }
    if (f.assignedByIds.length) out.push(this.relationSql('ASSIGNED_BY', f.assignedByIds));
    if (f.createdByIds.length) out.push(this.relationSql('CREATED_BY', f.createdByIds));
    if (f.archived === 'ONLY') out.push(sql`t.is_archived`);
    else if (f.archived === 'EXCLUDE' && !wantsArchived) out.push(sql`NOT t.is_archived`);

    if (f.priorities.length) out.push(sql`t.priority = ANY(${textArray(f.priorities)})`);
    const kinds: Record<string, Prisma.Sql> = {
      REGULAR: sql`NOT (${RECURRING} OR t.until_done)`,
      RECURRING,
      UNTIL_DONE: sql`t.until_done`,
      APPROVAL_REQUIRED: sql`t.requires_approval`,
      SELF_ASSIGNED: sql`(EXISTS (SELECT 1 FROM task_assignments fa WHERE fa.task_id = t.id AND fa.user_id = t.created_by AND fa.assigned_by = t.created_by) OR t.primary_assignee_id = t.created_by)`,
      PROJECT: sql`t.project_id IS NOT NULL`,
      DEPARTMENT: sql`(t.department_id IS NOT NULL OR EXISTS (SELECT 1 FROM task_departments fd WHERE fd.task_id = t.id))`,
      PARENT: sql`EXISTS (SELECT 1 FROM tasks fc WHERE fc.parent_task_id = t.id AND fc.deleted_at IS NULL)`,
      SUBTASK: sql`t.parent_task_id IS NOT NULL`,
      UNASSIGNED: UNASSIGNED,
    };
    if (f.kinds.length) out.push(or(f.kinds.map((k) => kinds[k])));
    if (f.labelIds.length) {
      out.push(
        sql`EXISTS (SELECT 1 FROM task_labels fl WHERE fl.task_id = t.id AND fl.label_id = ANY(${textArray(f.labelIds)}))`,
      );
    }
    if (f.milestoneIds.length) out.push(sql`t.milestone_id = ANY(${textArray(f.milestoneIds)})`);
    if (f.taskGroupIds.length) out.push(sql`t.task_group_id = ANY(${textArray(f.taskGroupIds)})`);
    if (f.clientIds.length) {
      out.push(
        sql`EXISTS (SELECT 1 FROM project_clients fp WHERE fp.project_id = t.project_id AND fp.client_id = ANY(${textArray(f.clientIds)}) AND fp.status <> 'REVOKED')`,
      );
    }
    if (
      f.approvalStatuses.length &&
      source !== 'APPROVAL_REQUEST' &&
      source !== 'APPROVAL_ATTEMPT'
    ) {
      out.push(sql`t.approval_status = ANY(${textArray(f.approvalStatuses)})`);
    }
    if (f.recurrenceTypes.length && source !== 'OCCURRENCE' && source !== 'RECURRENCE_RULE') {
      out.push(
        sql`EXISTS (SELECT 1 FROM recurrence_rules fr WHERE (fr.source_task_id = t.id OR fr.id = t.recurrence_series_id OR fr.source_task_id = t.recurrence_series_id) AND fr.recurrence_type = ANY(${textArray(f.recurrenceTypes)}))`,
      );
    }
    if (f.creationSources.length)
      out.push(sql`t.source_module = ANY(${textArray(f.creationSources)})`);
    if (f.titleSearch) out.push(sql`t.title ILIKE ${like(f.titleSearch)}`);
    if (f.taskKey) out.push(sql`t.task_key ILIKE ${like(f.taskKey)}`);

    const range = (r: NumberRange, value: Prisma.Sql): void => {
      if (r.min !== null) out.push(sql`${value} >= ${r.min}::float8`);
      if (r.max !== null) out.push(sql`${value} <= ${r.max}::float8`);
    };
    range(f.completion, sql`t.progress`);
    range(
      f.checklist,
      sql`(SELECT 100.0 * count(*) FILTER (WHERE ci.is_completed) / NULLIF(count(*), 0) FROM checklists cl JOIN checklist_items ci ON ci.checklist_id = cl.id WHERE cl.task_id = t.id AND NOT ci.is_archived)`,
    );
    if (f.overdueDays.min !== null || f.overdueDays.max !== null) {
      out.push(overdue);
      range(f.overdueDays, sql`(EXTRACT(EPOCH FROM (${at} - t.due_date)) / 86400.0)`);
    }
    range(f.estimatedMinutes, sql`t.estimated_minutes`);
    if (f.actualMinutes.min !== null || f.actualMinutes.max !== null) {
      const mine = this.scope.ownTimeOnly(a) ? sql`AND ae.user_id = ${a.userId}` : Prisma.empty;
      range(
        f.actualMinutes,
        sql`(SELECT COALESCE(sum(ae.duration_seconds), 0) / 60.0 FROM time_entries ae WHERE ae.task_id = t.id AND ae.deleted_at IS NULL AND ae.ended_at IS NOT NULL AND ae.approval_status <> 'REJECTED' ${mine})`,
      );
    }
    const tri = (v: Tri, cond: Prisma.Sql): void => {
      if (v !== 'ANY') out.push(v === 'YES' ? cond : sql`NOT ${cond}`);
    };
    tri(
      f.hasAttachment,
      sql`EXISTS (SELECT 1 FROM task_attachments fh WHERE fh.task_id = t.id AND fh.deleted_at IS NULL)`,
    );
    tri(
      f.hasProof,
      sql`(t.completion_proof_submitted_at IS NOT NULL OR EXISTS (SELECT 1 FROM task_completion_proofs fp WHERE fp.task_id = t.id))`,
    );
    tri(f.hasDueDate, sql`(t.due_date IS NOT NULL)`);
    if (source !== 'TIME_ENTRY') {
      tri(
        f.billable,
        sql`EXISTS (SELECT 1 FROM time_entries fb WHERE fb.task_id = t.id AND fb.deleted_at IS NULL AND fb.is_billable)`,
      );
    }
    for (const c of f.customFields) {
      // People type what they see: a choice or a member is matched by name, yes/no by word
      const named = (how: Prisma.Sql) => sql`(
        EXISTS (SELECT 1 FROM custom_field_options o WHERE o.custom_field_id = cv.custom_field_id AND o.key = ANY(cv.option_keys) AND o.label ${how})
        OR EXISTS (SELECT 1 FROM users cu WHERE cu.id = cv.member_id AND cu.display_name ${how}))`;
      const plain = sql`(cv.member_id IS NULL AND COALESCE(cardinality(cv.option_keys), 0) = 0)`;
      const word = c.value.trim().toLowerCase();
      const yes = ['yes', 'true'].includes(word) ? sql`TRUE` : ['no', 'false'].includes(word) ? sql`FALSE` : sql`NULL::boolean`;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(c.value.trim()) && !Number.isNaN(Date.parse(c.value.trim())) ? c.value.trim() : null;
      const dated = (op: Prisma.Sql) =>
        day ? sql`(cv.date_value IS NOT NULL AND cv.date_value ${op} ${day}::timestamp)` : sql`FALSE`;
      const test: Record<string, Prisma.Sql> = {
        EQUALS: sql`((${plain} AND cv.value = ${c.value}) OR (cv.boolean_value IS NOT NULL AND cv.boolean_value = ${yes}) OR ${named(sql`ILIKE ${c.value.trim().replace(/[\\%_]/g, '\\$&')}`)})`,
        CONTAINS: sql`((${plain} AND cv.value ILIKE ${like(c.value)}) OR ${named(sql`ILIKE ${like(c.value)}`)})`,
        NOT_EMPTY: sql`cv.value NOT IN ('', '[]')`,
        GT: sql`((CASE WHEN cv.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN cv.value::numeric > ${this.number(c.value)}::numeric ELSE FALSE END) OR ${dated(sql`>`)})`,
        LT: sql`((CASE WHEN cv.value ~ '^-?[0-9]+([.][0-9]+)?$' THEN cv.value::numeric < ${this.number(c.value)}::numeric ELSE FALSE END) OR ${dated(sql`<`)})`,
      };
      out.push(
        sql`EXISTS (SELECT 1 FROM task_custom_field_values cv WHERE cv.task_id = t.id AND cv.custom_field_id = ${c.fieldId} AND ${test[c.operator]})`,
      );
    }
    return out;
  }

  private number(value: string): string {
    return /^-?\d{1,30}(\.\d{1,10})?$/.test(value) ? value : '0';
  }

  private childDepartments(a: ReportActor, ids: string[]): Prisma.Sql {
    return sql`WITH RECURSIVE tree AS (
        SELECT d.id FROM departments d WHERE d.id = ANY(${textArray(ids)}) AND d.workspace_id = ${a.workspaceId}
        UNION SELECT c.id FROM departments c JOIN tree ON c.parent_department_id = tree.id WHERE c.workspace_id = ${a.workspaceId} AND c.deleted_at IS NULL
      ) SELECT id FROM tree`;
  }

  // ------------------------------------------------------------------ Reading

  /** One id per row, in report order. `limit + 1` shows whether the limit was exceeded. */
  async ids(plan: ReportPlan, limit: number, db: Db = this.db, offset = 0): Promise<string[]> {
    const rows = await this.bounded<{ id: string }>(
      sql`SELECT ${plan.idColumn} AS id FROM ${plan.from} WHERE ${plan.where} ORDER BY ${plan.orderBy} LIMIT ${limit} OFFSET ${offset}`,
      db,
    );
    return rows.map((r) => r.id);
  }

  async count(plan: ReportPlan, cap: number, db: Db = this.db): Promise<number> {
    const rows = await this.bounded<{ n: bigint }>(
      sql`SELECT count(*) AS n FROM (SELECT 1 FROM ${plan.from} WHERE ${plan.where} LIMIT ${cap}) x`,
      db,
    );
    return Number(rows[0]?.n ?? 0);
  }

  /** The database stops a query that runs too long, so one report cannot hold it up. */
  private async bounded<T>(query: Prisma.Sql, db: Db): Promise<T[]> {
    const ms = String(limits.queryTimeoutMs());
    if (db !== this.db) {
      await db.$executeRaw`SELECT set_config('statement_timeout', ${ms}, true)`;
      return db.$queryRaw<T[]>(query);
    }
    const [, rows] = await this.db.$transaction([
      this.db.$executeRaw`SELECT set_config('statement_timeout', ${ms}, true)`,
      this.db.$queryRaw<T[]>(query),
    ]);
    return rows;
  }

  /** Loads a batch of rows with a fixed number of queries, whatever the batch size. */
  async rows(
    a: ReportActor,
    plan: ReportPlan,
    ids: string[],
    now: Date,
    webBaseUrl: string,
    db: Db = this.db,
  ): Promise<ReportRow[]> {
    if (!ids.length) return [];
    const needs = new Set<Need>(plan.columns.flatMap((c) => c.needs));
    const records = await this.records(a, plan, ids, needs, db);
    const taskIds = Array.from(
      new Set(records.map((r) => r.t?.id).filter((x): x is string => Boolean(x))),
    );
    const context = await this.context(a, records, taskIds, needs, now, webBaseUrl, db);
    return records.map((r) => ({
      taskId: r.t?.id ?? null,
      projectId: r.t?.projectId ?? null,
      subjectUserId: r.entry?.userId ?? null,
      cells: plan.columns.map((c) => c.value(r, context)),
    }));
  }

  private taskSelect(a: ReportActor, needs: Set<Need>): any {
    const name = { select: { name: true } };
    return {
      id: true,
      taskKey: true,
      title: true,
      description: true,
      taskType: true,
      priority: true,
      progress: true,
      projectId: true,
      createdBy: true,
      ownerId: true,
      assignedById: true,
      assignmentMode: true,
      createdAt: true,
      assignedAt: true,
      startDate: true,
      dueDate: true,
      completedAt: true,
      updatedAt: true,
      archivedAt: true,
      isArchived: true,
      estimatedMinutes: true,
      requiresApproval: true,
      approvalStatus: true,
      untilDone: true,
      visibility: true,
      sourceModule: true,
      completionProofSubmittedAt: true,
      completionProofNotes: true,
      completionProofReviewedById: true,
      recurrenceSeriesId: true,
      recurrenceOccurrenceIndex: true,
      isRecurrenceOccurrence: true,
      carriedForwardCount: true,
      status: { select: { name: true, category: true } },
      parentTask: { select: { taskKey: true } },
      milestone: { select: { title: true } },
      taskGroup: name,
      department: name,
      project: {
        select: {
          name: true,
          identifierPrefix: true,
          ...(needs.has('clients')
            ? {
                projectClients: {
                  where: { status: { not: 'REVOKED' } },
                  select: { client: { select: { name: true, companyName: true } } },
                },
              }
            : {}),
        },
      },
      ...(needs.has('labels') ? { labels: { select: { label: name } } } : {}),
      ...(needs.has('departments') ? { departments: { select: { department: name } } } : {}),
      ...(needs.has('assignees')
        ? {
            assignments: {
              select: {
                userId: true,
                ...(needs.has('teams')
                  ? {
                      user: {
                        select: {
                          teamMemberships: {
                            where: {
                              team: {
                                organization: { workspaces: { some: { id: a.workspaceId } } },
                              },
                            },
                            select: { team: name },
                          },
                        },
                      },
                    }
                  : {}),
              },
              orderBy: { assignedAt: 'asc' },
            },
          }
        : {}),
      ...(needs.has('watchers') ? { watchers: { select: { userId: true } } } : {}),
      ...(needs.has('checklists')
        ? {
            checklists: {
              select: { items: { where: { isArchived: false }, select: { isCompleted: true } } },
            },
          }
        : {}),
      ...(needs.has('subtasks')
        ? {
            subtasks: {
              where: { deletedAt: null },
              select: { status: { select: { category: true } } },
            },
          }
        : {}),
      ...(needs.has('proofs')
        ? {
            proofSubmissions: {
              select: { proofType: true, submittedAt: true, notes: true },
              orderBy: { version: 'desc' },
            },
          }
        : {}),
      ...(needs.has('approvals')
        ? {
            approvalRequests: {
              select: {
                status: true,
                requestedAt: true,
                resolvedAt: true,
                rejectionReason: true,
                submissionVersion: true,
                decisions: {
                  select: {
                    approverId: true,
                    decision: true,
                    decidedAt: true,
                    rejectionReason: true,
                  },
                },
              },
              orderBy: { requestedAt: 'desc' },
            },
          }
        : {}),
      ...(needs.has('recurrence')
        ? {
            recurrenceRule: {
              select: {
                recurrenceType: true,
                frequency: true,
                nextOccurrenceAt: true,
                status: true,
              },
            },
          }
        : {}),
      ...(needs.has('customFields')
        ? { customValues: { select: { customFieldId: true, value: true } } }
        : {}),
      ...(needs.has('attachments') || needs.has('comments') || needs.has('reminders')
        ? {
            _count: {
              select: {
                attachments: { where: { deletedAt: null } },
                comments: { where: { deletedAt: null } },
                reminders: { where: { status: 'PROCESSED' } },
              },
            },
          }
        : {}),
    };
  }

  private async records(
    a: ReportActor,
    plan: ReportPlan,
    ids: string[],
    needs: Set<Need>,
    client: Db,
  ): Promise<ReportRecord[]> {
    const task = { select: this.taskSelect(a, needs) };
    const inOrder = <T extends { id: string }>(rows: T[]): T[] => {
      const by = new Map(rows.map((r) => [r.id, r]));
      // A record deleted between selection and loading is skipped, not invented
      return ids.map((id) => by.get(id)).filter((x): x is T => Boolean(x));
    };
    const db = client as any;
    const w = { workspaceId: a.workspaceId };
    const ruleSelect = {
      id: true,
      recurrenceType: true,
      frequency: true,
      status: true,
      nextOccurrenceAt: true,
      occurrenceCount: true,
    };
    switch (plan.source) {
      case 'TIME_ENTRY': {
        const rows: any[] = await db.timeEntry.findMany({
          where: { id: { in: ids }, ...w },
          include: { task },
        });
        return inOrder(rows).map((e: any) => ({ t: e.task, entry: e }));
      }
      case 'APPROVAL_REQUEST':
      case 'APPROVAL_ATTEMPT': {
        const requestIds = Array.from(new Set(ids.map((id) => id.split(':')[0])));
        const rows: any[] = await db.approvalRequest.findMany({
          where: { id: { in: requestIds }, ...w },
          include: {
            task,
            decisions: { orderBy: { decidedAt: 'asc' } },
            submissions: { orderBy: { version: 'asc' } },
          },
        });
        const by = new Map(rows.map((r) => [r.id, r]));
        return ids.flatMap((id) => {
          const [requestId, submissionId] = id.split(':');
          const q = by.get(requestId);
          if (!q) return [];
          const submission = submissionId
            ? q.submissions.find((s: any) => s.id === submissionId)
            : plan.source === 'APPROVAL_ATTEMPT'
              ? { version: 1, submittedById: q.requestedById, submittedAt: q.requestedAt }
              : undefined;
          return [{ t: q.task, request: q, submission }];
        });
      }
      case 'OCCURRENCE': {
        const rows: any[] = await db.taskOccurrence.findMany({
          where: { id: { in: ids }, ...w },
          include: {
            task,
            recurrenceRule: {
              select: { ...ruleSelect, sourceTask: { select: { taskKey: true } } },
            },
          },
        });
        return inOrder(rows).map((o: any) => ({ t: o.task, occurrence: o }));
      }
      case 'RECURRENCE_RULE': {
        const rows: any[] = await db.recurrenceRule.findMany({
          where: { id: { in: ids }, ...w },
          select: { ...ruleSelect, sourceTask: task },
        });
        return inOrder(rows).map((r: any) => ({ t: r.sourceTask, rule: r }));
      }
      default: {
        const rows: any[] = await db.task.findMany({ where: { id: { in: ids }, ...w }, ...task });
        return inOrder(rows).map((t: any) => ({ t }));
      }
    }
  }

  private async context(
    a: ReportActor,
    records: ReportRecord[],
    taskIds: string[],
    needs: Set<Need>,
    now: Date,
    webBaseUrl: string,
    db: Db,
  ): Promise<RecordContext> {
    const people = new Set<string>();
    const assigneeIds = new Set<string>();
    const add = (id?: string | null): void => void (id && people.add(id));
    for (const { t, entry, request, submission } of records) {
      if (t) {
        [t.createdBy, t.assignedById, t.completionProofReviewedById].forEach(add);
        (t.assignments || []).forEach((x: any) => {
          add(x.userId);
          assigneeIds.add(x.userId);
        });
        (t.watchers || []).forEach((x: any) => add(x.userId));
        (t.approvalRequests || []).forEach((q: any) =>
          q.decisions.forEach((d: any) => add(d.approverId)),
        );
      }
      if (entry) {
        add(entry.userId);
        assigneeIds.add(entry.userId);
      }
      add(request?.requestedById);
      add(submission?.submittedById);
      (request?.decisions || []).forEach((d: any) => add(d.approverId));
    }

    const [employees, time, activity] = await Promise.all([
      needs.has('employees')
        ? db.employee.findMany({
            where: {
              workspaceId: a.workspaceId,
              userId: { in: Array.from(assigneeIds) },
              deletedAt: null,
            },
            select: { userId: true, employeeCode: true, reportingManagerId: true },
          })
        : [],
      needs.has('time') ? this.timeTotals(a, taskIds, db) : new Map<string, TimeTotals>(),
      needs.has('activity')
        ? this.activity(a, taskIds, db)
        : new Map<string, { lastActorId: string | null; reopened: number }>(),
    ]);
    const employee = new Map(employees.map((e) => [e.userId, e]));
    employees.forEach((e) => add(e.reportingManagerId));
    activity.forEach((x) => add(x.lastActorId));
    const users = needs.has('people')
      ? await db.user.findMany({
          where: { id: { in: Array.from(people) } },
          select: { id: true, displayName: true },
        })
      : [];
    const names = new Map(users.map((u) => [u.id, u.displayName || 'Member']));
    return {
      now,
      workspaceName: a.workspaceLabel,
      webBaseUrl,
      person: (id) => (id ? (names.get(id) ?? null) : null),
      employeeCode: (id) => employee.get(id)?.employeeCode ?? null,
      managerName: (id) => {
        const m = employee.get(id)?.reportingManagerId;
        return m ? (names.get(m) ?? null) : null;
      },
      time: (id) => time.get(id) ?? null,
      activity: (id) => activity.get(id) ?? null,
    };
  }

  private async timeTotals(
    a: ReportActor,
    taskIds: string[],
    db: Db,
  ): Promise<Map<string, TimeTotals>> {
    const entries = await db.timeEntry.findMany({
      where: {
        workspaceId: a.workspaceId,
        taskId: { in: taskIds },
        deletedAt: null,
        ...(this.scope.ownTimeOnly(a) ? { userId: a.userId } : {}),
      },
      select: {
        taskId: true,
        userId: true,
        startedAt: true,
        endedAt: true,
        durationSeconds: true,
        entryType: true,
        isBillable: true,
        approvalStatus: true,
      },
      orderBy: { startedAt: 'asc' },
    });
    const byTask = new Map<string, typeof entries>();
    for (const e of entries) byTask.set(e.taskId, [...(byTask.get(e.taskId) || []), e]);
    return new Map(Array.from(byTask, ([id, list]) => [id, sumTime(list)]));
  }

  private async activity(a: ReportActor, taskIds: string[], db: Db) {
    const rows = await db.$queryRaw<Array<{ id: string; last: string | null; reopened: bigint }>>`
      SELECT x.task_id AS id, (array_agg(x.actor_id ORDER BY x.created_at DESC))[1] AS last,
        count(*) FILTER (WHERE x.activity_type = 'task.reopened') AS reopened
      FROM task_activities x WHERE x.workspace_id = ${a.workspaceId} AND x.task_id = ANY(${textArray(taskIds)}) GROUP BY x.task_id`;
    return new Map(rows.map((r) => [r.id, { lastActorId: r.last, reopened: Number(r.reopened) }]));
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
