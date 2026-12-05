import { Injectable, Inject, forwardRef } from '@nestjs/common';
import { ApprovalWorkflow, Prisma } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { addMinutes } from '../engine/business-time';
import { conditionProblem, eachCondition, evaluate, FieldInfo, OPERATORS, Trace } from '../engine/conditions';
import { Checkpoint, combine, compile, ConditionGroup, Issue, Level, normalizeDefinition, portOf, RuleDefinition, ScopeFilter, validateDefinition } from '../engine/definition';
import { BUILT_IN, TEMPLATES } from '../engine/templates';
import { ApprovalContextService, Db, TaskContext } from './approval-context.service';
import { TX, Tx, audit, bad, conflict, json, notFound } from './approval-support';
import { ApproverResolverService, TYPE_LABEL } from './approver-resolver.service';

export interface RuleEvaluation {
  workflowId: string;
  name: string;
  priority: number;
  matched: boolean;
  selected: boolean;
  reason: string;
  trace: Trace[];
}
export interface Selection {
  definition: RuleDefinition | null;
  name: string;
  workflowId: string | null;
  versionId: string | null;
  version: number | null;
  outcome: 'MATCHED' | 'DEFAULT' | 'NONE' | 'CONFLICT' | 'AUTO_APPROVED';
  reason: string;
  evaluations: RuleEvaluation[];
}

@Injectable()
export class ApprovalRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Inject(forwardRef(() => ApprovalContextService)) private readonly context: ApprovalContextService,
    @Inject(forwardRef(() => ApproverResolverService)) private readonly resolver: ApproverResolverService,
  ) {}

  private async can(userId: string, key: PermissionKey, workspaceId: string) {
    if (await this.authz.can(userId, key, { workspaceId })) return true;
    // Whoever could configure approvals before keeps doing so
    return (await this.authz.can(userId, PermissionKey.APPROVAL_MANAGE, { workspaceId })) || this.authz.can(userId, PermissionKey.TASK_SETTINGS_APPROVALS_MANAGE, { workspaceId });
  }
  private async need(userId: string, key: PermissionKey, workspaceId: string) {
    if (!(await this.can(userId, key, workspaceId))) await this.authz.assertPermission(userId, key, { workspaceId });
  }
  async needView(userId: string, workspaceId: string) {
    for (const k of [PermissionKey.APPROVAL_RULE_CREATE, PermissionKey.APPROVAL_RULE_EDIT, PermissionKey.APPROVAL_RULE_PUBLISH, PermissionKey.APPROVAL_RULE_ARCHIVE, PermissionKey.APPROVAL_AUDIT_VIEW])
      if (await this.authz.can(userId, k, { workspaceId })) return;
    await this.need(userId, PermissionKey.APPROVAL_RULE_EDIT, workspaceId);
  }

  // ---------------------------------------------------------------- reading

  private shape(w: ApprovalWorkflow & { versions?: any[]; _count?: any }) {
    return {
      id: w.id,
      workspaceId: w.workspaceId,
      name: w.name,
      description: w.description,
      priority: w.priority,
      status: w.archivedAt ? 'ARCHIVED' : w.publishedVersion ? (w.isActive ? 'PUBLISHED' : 'DISABLED') : 'DRAFT',
      isActive: w.isActive,
      builderMode: w.builderMode,
      definition: normalizeDefinition(w.definition),
      publishedVersion: w.publishedVersion,
      publishedAt: w.publishedAt,
      hasDraftChanges: w.hasDraftChanges,
      templateKey: w.templateKey,
      archivedAt: w.archivedAt,
      createdAt: w.createdAt,
      updatedAt: w.updatedAt,
      requestCount: w._count?.requests ?? undefined,
      versions: w.versions?.map((v) => ({ id: v.id, version: v.version, createdAt: v.createdAt, createdBy: v.createdBy, notes: v.notes, isCurrent: v.version === w.publishedVersion })),
    };
  }

  async list(userId: string, workspaceId: string, archived = false) {
    await this.needView(userId, workspaceId);
    const rows = await this.prisma.approvalWorkflow.findMany({
      where: { workspaceId, module: 'TASK', archivedAt: archived ? { not: null } : null, definition: { not: Prisma.DbNull } },
      include: { _count: { select: { requests: true } } },
      orderBy: ORDER,
    });
    return rows.map((r) => this.shape(r));
  }

  private async row(id: string) {
    const w = await this.prisma.approvalWorkflow.findUnique({ where: { id }, include: { versions: { orderBy: { version: 'desc' }, take: 50 }, _count: { select: { requests: true } } } });
    if (!w || !w.definition) throw notFound('RULE_NOT_FOUND', 'Approval rule not found.');
    return w;
  }

  async get(userId: string, id: string) {
    const w = await this.row(id);
    await this.needView(userId, w.workspaceId);
    return this.shape(w);
  }

  async version(userId: string, id: string, version: number) {
    const w = await this.row(id);
    await this.needView(userId, w.workspaceId);
    const v = await this.prisma.approvalWorkflowVersion.findUnique({ where: { workflowId_version: { workflowId: id, version } } });
    if (!v) throw notFound('VERSION_NOT_FOUND', 'Version not found.');
    return { ...v, snapshot: undefined, definition: normalizeDefinition(v.definition) };
  }

  /** Names for everything a builder needs to choose from. */
  async options(userId: string, workspaceId: string) {
    await this.needView(userId, workspaceId);
    const fields = await this.context.fields(workspaceId, true);
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { organizationId: true } });
    const [roles, automations, teams, templates] = await Promise.all([
      this.prisma.role.findMany({ where: { OR: [{ workspaceId }, { workspaceId: null, isSystemRole: true, scope: 'WORKSPACE' }] }, select: { key: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.automationRule.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { id: true, name: true } }),
      ws?.organizationId
        ? this.prisma.team.findMany({
            where: {
              workspaceId,
              organizationId: ws.organizationId,
              status: 'ACTIVE',
              OR: [{ visibility: { not: 'PRIVATE' } }, { createdBy: userId }, { members: { some: { userId } } }],
            },
            select: { id: true, name: true, departmentId: true },
            orderBy: { name: 'asc' },
          })
        : [],
      this.prisma.task.findMany({ where: { workspaceId, deletedAt: null, recurrenceRule: { isNot: null } }, select: { id: true, title: true, taskKey: true }, take: 200 }),
    ]);
    return {
      fields: [...fields.values()],
      operators: OPERATORS,
      approverTypes: TYPE_LABEL,
      roles: [...new Map(roles.map((r) => [r.key, r])).values()],
      automations,
      teams,
      recurring: templates.map((t) => ({ id: t.id, name: `${t.taskKey} ${t.title}` })),
      members: await this.context.members(workspaceId),
    };
  }

  templates() {
    return TEMPLATES;
  }

  async executions(userId: string, workspaceId: string, q: { workflowId?: string; page?: number; limit?: number }) {
    await this.needView(userId, workspaceId);
    const take = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const page = Math.max(1, Number(q.page) || 1);
    const where = { workspaceId, ...(q.workflowId ? { workflowId: q.workflowId } : {}) };
    const [rows, total] = await Promise.all([
      this.prisma.approvalExecutionLog.findMany({ where, orderBy: { createdAt: 'desc' }, take, skip: (page - 1) * take, include: { workflow: { select: { name: true } } } }),
      this.prisma.approvalExecutionLog.count({ where }),
    ]);
    const tasks = new Map((await this.prisma.task.findMany({ where: { id: { in: rows.map((r) => r.taskId).filter(Boolean) as string[] } }, select: { id: true, taskKey: true, title: true } })).map((t) => [t.id, t]));
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.actorId).filter(Boolean) as string[] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
    return { items: rows.map((r) => ({ ...r, ruleName: r.workflow?.name || (r.evaluation as any)?.name || null, task: r.taskId ? tasks.get(r.taskId) || null : null, actorName: r.actorId ? people.get(r.actorId) || null : null })), meta: { page, limit: take, total } };
  }

  // ---------------------------------------------------------------- editing

  async create(userId: string, workspaceId: string, d: { name: string; description?: string; definition?: any; templateKey?: string }) {
    await this.need(userId, PermissionKey.APPROVAL_RULE_CREATE, workspaceId);
    const template = d.templateKey ? TEMPLATES.find((t) => t.key === d.templateKey) : null;
    if (d.templateKey && !template) throw notFound('TEMPLATE_NOT_FOUND', 'Template not found.');
    const definition = normalizeDefinition(d.definition || template?.definition || {});
    this.assertSize(definition);
    return this.prisma.$transaction(async (tx) => {
      const last = await tx.approvalWorkflow.aggregate({ where: { workspaceId, module: 'TASK', archivedAt: null }, _max: { priority: true } });
      const w = await tx.approvalWorkflow.create({
        data: {
          workspaceId,
          name: d.name.trim(),
          description: d.description?.trim() || template?.description || null,
          module: 'TASK',
          status: 'DRAFT',
          isActive: false,
          priority: (last._max.priority ?? 0) + 1,
          triggerEvent: definition.trigger.type,
          stages: '[]',
          definition: json(definition),
          builderMode: definition.builder,
          hasDraftChanges: true,
          templateKey: template?.key || null,
          createdById: userId,
          updatedById: userId,
        },
      });
      await audit(tx, { workspaceId, action: 'RULE_CREATED', actorId: userId, notes: w.name, metadata: { workflowId: w.id, templateKey: template?.key, definition } });
      return this.shape(w);
    });
  }

  private assertSize(def: RuleDefinition) {
    if (JSON.stringify(def).length > 200_000) throw bad('RULE_TOO_LARGE', 'The rule is too large.');
  }

  async update(userId: string, id: string, d: { name?: string; description?: string | null; definition?: any; expectedUpdatedAt?: string }) {
    const w = await this.row(id);
    await this.need(userId, PermissionKey.APPROVAL_RULE_EDIT, w.workspaceId);
    if (w.archivedAt) throw conflict('RULE_ARCHIVED', 'Archived rules cannot be changed.');
    if (d.expectedUpdatedAt && new Date(d.expectedUpdatedAt).getTime() !== w.updatedAt.getTime()) throw conflict('RULE_CHANGED', 'Somebody else changed this rule. Reload it.');
    const definition = d.definition !== undefined ? normalizeDefinition(d.definition) : normalizeDefinition(w.definition);
    this.assertSize(definition);
    const changed = d.definition !== undefined && stable(definition) !== stable(normalizeDefinition(w.definition));
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.approvalWorkflow.update({
        where: { id },
        data: {
          name: d.name?.trim() || w.name,
          description: d.description !== undefined ? d.description?.trim() || null : w.description,
          definition: json(definition),
          builderMode: definition.builder,
          hasDraftChanges: w.hasDraftChanges || changed,
          updatedById: userId,
        },
      });
      await audit(tx, { workspaceId: w.workspaceId, action: 'RULE_UPDATED', actorId: userId, notes: u.name, metadata: { workflowId: id, before: { name: w.name, description: w.description, ...(changed ? { definition: w.definition } : {}) }, after: { name: u.name, description: u.description, ...(changed ? { definition } : {}) } } });
      return this.shape(u);
    });
  }

  async duplicate(userId: string, id: string) {
    const w = await this.row(id);
    return this.create(userId, w.workspaceId, { name: `${w.name} (copy)`, description: w.description || undefined, definition: w.definition });
  }

  async setActive(userId: string, id: string, active: boolean) {
    const w = await this.row(id);
    await this.need(userId, PermissionKey.APPROVAL_RULE_EDIT, w.workspaceId);
    if (active && !w.publishedVersion) throw conflict('RULE_NOT_PUBLISHED', 'Publish the rule first.');
    if (w.archivedAt) throw conflict('RULE_ARCHIVED', 'Restore the rule first.');
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.approvalWorkflow.update({ where: { id }, data: { isActive: active, status: active ? 'ACTIVE' : 'INACTIVE', updatedById: userId } });
      await audit(tx, { workspaceId: w.workspaceId, action: active ? 'RULE_ENABLED' : 'RULE_DISABLED', actorId: userId, notes: w.name, metadata: { workflowId: id } });
      return this.shape(u);
    });
  }

  async archive(userId: string, id: string, restore = false) {
    const w = await this.row(id);
    await this.need(userId, PermissionKey.APPROVAL_RULE_ARCHIVE, w.workspaceId);
    return this.prisma.$transaction(async (tx) => {
      const u = await tx.approvalWorkflow.update({ where: { id }, data: { archivedAt: restore ? null : new Date(), isActive: false, status: restore ? 'INACTIVE' : 'ARCHIVED', updatedById: userId } });
      if (!restore) await tx.approvalSettings.updateMany({ where: { workspaceId: w.workspaceId, defaultWorkflowId: id }, data: { defaultWorkflowId: null } });
      await audit(tx, { workspaceId: w.workspaceId, action: restore ? 'RULE_RESTORED' : 'RULE_ARCHIVED', actorId: userId, notes: w.name, metadata: { workflowId: id } });
      return this.shape(u);
    });
  }

  async reorder(userId: string, workspaceId: string, ids: string[]) {
    await this.need(userId, PermissionKey.APPROVAL_RULE_EDIT, workspaceId);
    const rows = await this.prisma.approvalWorkflow.findMany({ where: { workspaceId, module: 'TASK', archivedAt: null }, select: { id: true }, orderBy: ORDER });
    const known = rows.map((r) => r.id);
    if (ids.some((id) => !known.includes(id))) throw bad('INVALID_ORDER', 'The order contains a rule that does not exist.');
    // Rules that were not named keep their order behind the named ones
    const order = [...new Set([...ids, ...known])];
    await this.prisma.$transaction(async (tx) => {
      for (const [i, id] of order.entries()) await tx.approvalWorkflow.update({ where: { id }, data: { priority: i + 1 } });
      await audit(tx, { workspaceId, action: 'RULES_REORDERED', actorId: userId, metadata: { ids } });
    });
    return this.list(userId, workspaceId);
  }

  /** Structure plus everything the definition refers to. */
  async validate(workspaceId: string, raw: any): Promise<Issue[]> {
    const def = normalizeDefinition(raw);
    const out = validateDefinition(def);
    const fields = await this.context.fields(workspaceId, true);
    const check = (g: ConditionGroup | null | undefined, path: string) => eachCondition(g, (c) => {
      if (!c.field || !c.operator) return;
      const p = conditionProblem(c, fields);
      if (p) out.push({ severity: 'ERROR', path, message: p });
    });
    check(def.conditions, 'conditions');
    const graph = compile(def);
    for (const n of graph.nodes) {
      const path = def.builder === 'BASIC' ? `levels.${n.id}` : `node:${n.id}`;
      check(n.config?.conditions, path);
      check(n.config?.entryConditions, path);
      check(n.config?.autoApprove, path);
      for (const b of n.config?.branches || []) check(b.conditions, path);
    }
    for (const side of ['include', 'exclude'] as const)
      def.scope[side].forEach((f, i) => f.condition?.field && check({ op: 'AND', items: [f.condition] }, `scope.${side}[${i}]`));

    const need = { users: new Set<string>(), departments: new Set<string>(), statuses: new Set<string>(), projects: new Set<string>(), labels: new Set<string>(), fields: new Set<string>(), roles: new Set<string>(), automations: new Set<string>() };
    const refs = (list: any[] | undefined) => (list || []).forEach((r) => {
      (r.userIds || []).forEach((x: string) => need.users.add(x));
      (r.departmentIds || []).forEach((x: string) => need.departments.add(x));
      (r.roleKeys || []).forEach((x: string) => need.roles.add(x));
    });
    const acts = (type: string, c: any) => {
      if (type === 'UPDATE_STATUS' && c?.statusId) need.statuses.add(c.statusId);
      if (['ADD_TAG', 'REMOVE_TAG'].includes(type) && c?.labelId) need.labels.add(c.labelId);
      if (type === 'UPDATE_FIELD' && c?.customFieldId) need.fields.add(c.customFieldId);
      if (type === 'ASSIGN_TASK' && c?.userId) need.users.add(c.userId);
      if (type === 'TRIGGER_AUTOMATION' && c?.ruleId) need.automations.add(c.ruleId);
    };
    for (const n of graph.nodes) {
      refs(n.config?.approvers);
      refs(n.config?.fallback);
      (n.config?.escalations || []).forEach((e: any) => refs(e.approvers));
      acts(n.type, n.config);
    }
    for (const list of Object.values(def.actions)) list.forEach((x) => acts(x.type, x.config));
    (def.trigger.statusIds || []).forEach((x) => need.statuses.add(x));
    [def.rejection.statusId, def.statuses.submitted, def.statuses.changes, def.statuses.approved].forEach((x) => x && need.statuses.add(x));
    (def.requirements.customFieldIds || []).forEach((x) => need.fields.add(x));
    for (const f of [...def.scope.include, ...def.scope.exclude]) {
      const t = { DEPARTMENTS: need.departments, PROJECTS: need.projects, EMPLOYEES: need.users, CREATORS: need.users, ASSIGNEES: need.users, TAGS: need.labels, ROLES: need.roles }[f.type as string];
      if (t) (f.ids || []).forEach((x) => t.add(x));
    }
    const missing = async (set: Set<string>, load: (ids: string[]) => Promise<string[]>, path: string, message: string) => {
      if (!set.size) return;
      const there = new Set(await load([...set]));
      if ([...set].some((x) => !there.has(x))) out.push({ severity: 'ERROR', path, message });
    };
    await Promise.all([
      missing(need.users, async (ids) => (await this.prisma.workspaceMembership.findMany({ where: { workspaceId, userId: { in: ids }, status: 'ACTIVE' }, select: { userId: true } })).map((x) => x.userId), 'approvers', 'A chosen person is no longer an active member.'),
      missing(need.departments, async (ids) => (await this.prisma.department.findMany({ where: { workspaceId, id: { in: ids }, deletedAt: null, status: 'ACTIVE' }, select: { id: true } })).map((x) => x.id), 'departments', 'A chosen department is archived or does not exist.'),
      missing(need.statuses, async (ids) => (await this.prisma.taskStatus.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true } })).map((x) => x.id), 'statuses', 'A chosen status does not exist.'),
      missing(need.projects, async (ids) => (await this.prisma.project.findMany({ where: { workspaceId, id: { in: ids }, deletedAt: null }, select: { id: true } })).map((x) => x.id), 'projects', 'A chosen project does not exist.'),
      missing(need.labels, async (ids) => (await this.prisma.label.findMany({ where: { workspaceId, id: { in: ids } }, select: { id: true } })).map((x) => x.id), 'tags', 'A chosen tag does not exist.'),
      missing(need.fields, async (ids) => (await this.prisma.customField.findMany({ where: { workspaceId, id: { in: ids }, isArchived: false }, select: { id: true } })).map((x) => x.id), 'customFields', 'A chosen custom field is archived or does not exist.'),
      missing(need.roles, async (keys) => (await this.prisma.role.findMany({ where: { key: { in: keys }, OR: [{ workspaceId }, { workspaceId: null, isSystemRole: true }] }, select: { key: true } })).map((x) => x.key), 'roles', 'A chosen role does not exist.'),
      missing(need.automations, async (ids) => (await this.prisma.automationRule.findMany({ where: { workspaceId, id: { in: ids }, archivedAt: null }, select: { id: true } })).map((x) => x.id), 'automations', 'A chosen automation does not exist.'),
    ]);
    // Steps before the final approval must not finish the task by the back door
    const done = new Set((await this.prisma.taskStatus.findMany({ where: { workspaceId, category: 'DONE' }, select: { id: true } })).map((x) => x.id));
    const early = [...graph.nodes.filter((n) => n.type === 'UPDATE_STATUS').map((n) => n.config?.statusId), def.statuses.submitted, def.statuses.changes, def.rejection.statusId, ...def.actions.rejected.concat(def.actions.changes, def.actions.timeout, def.actions.cancelled).filter((x) => x.type === 'UPDATE_STATUS').map((x) => x.config?.statusId)];
    if (early.some((s) => s && done.has(String(s)))) out.push({ severity: 'ERROR', path: 'statuses', message: 'A completed status can only be reached through the final approval.' });
    const people = graph.nodes.flatMap((n) => n.config?.approvers || []);
    if (people.some((r: any) => r.type === 'EXTERNAL_CLIENT') && !(await this.context.settings(workspaceId)).allowExternalClient)
      out.push({ severity: 'ERROR', path: 'approvers', message: 'Turn on client approval in the settings before using a client reviewer.' });
    return out;
  }

  async publish(userId: string, id: string, notes?: string) {
    const w = await this.row(id);
    await this.need(userId, PermissionKey.APPROVAL_RULE_PUBLISH, w.workspaceId);
    if (w.archivedAt) throw conflict('RULE_ARCHIVED', 'Restore the rule first.');
    const issues = await this.validate(w.workspaceId, w.definition);
    if (issues.some((i) => i.severity === 'ERROR')) throw bad('RULE_INVALID', issues.find((i) => i.severity === 'ERROR')!.message, { fieldIssues: issues.map((i) => ({ field: i.path, message: i.message, severity: i.severity })) });
    return this.prisma.$transaction((tx) => this.publishRow(tx, w, userId, notes), TX);
  }

  private async publishRow(tx: Tx, w: ApprovalWorkflow, userId: string | null, notes?: string) {
    await tx.$queryRaw`SELECT id FROM approval_workflows WHERE id = ${w.id} FOR UPDATE`;
    const last = await tx.approvalWorkflowVersion.aggregate({ where: { workflowId: w.id }, _max: { version: true } });
    const version = (last._max.version || 0) + 1;
    const definition = normalizeDefinition(w.definition);
    await tx.approvalWorkflowVersion.create({
      data: { workflowId: w.id, version, snapshot: JSON.stringify({ name: w.name, description: w.description, priority: w.priority }), definition: json(definition), checksum: createHash('sha256').update(stable(definition)).digest('hex'), createdBy: userId, notes: notes?.trim() || null },
    });
    const u = await tx.approvalWorkflow.update({ where: { id: w.id }, data: { publishedVersion: version, version, publishedAt: new Date(), publishedById: userId, hasDraftChanges: false, isActive: true, status: 'ACTIVE', triggerEvent: definition.trigger.type } });
    if (userId) await audit(tx, { workspaceId: w.workspaceId, action: 'RULE_PUBLISHED', actorId: userId, notes: `${w.name} (version ${version})`, metadata: { workflowId: w.id, version, notes } });
    return this.shape(u);
  }

  /** Takes an earlier version back into the draft. Publishing it makes a new version. */
  async restoreVersion(userId: string, id: string, version: number) {
    const v = await this.version(userId, id, version);
    return this.update(userId, id, { definition: v.definition });
  }

  // ---------------------------------------------------------------- evaluation

  private async scopeMatch(f: ScopeFilter, ctx: TaskContext, fields: Map<string, FieldInfo>, db: Db): Promise<boolean> {
    const ids = f.ids || [];
    const any = (xs: Array<string | null>) => xs.some((x) => x && ids.includes(x));
    switch (f.type) {
      case 'DEPARTMENTS': {
        if (any(ctx.departmentIds)) return true;
        if (f.includeChildren === false || !ctx.departmentIds.length) return false;
        // A sub-department is covered through its parents
        let up = ctx.departmentIds;
        for (let i = 0; i < 10 && up.length; i++) {
          const rows = await db.department.findMany({ where: { id: { in: up }, workspaceId: ctx.workspaceId }, select: { parentDepartmentId: true } });
          up = rows.map((r) => r.parentDepartmentId).filter(Boolean) as string[];
          if (any(up)) return true;
        }
        return false;
      }
      case 'PROJECTS':
        return any([ctx.projectId]);
      case 'CREATORS':
        return any([ctx.creatorId]);
      case 'ASSIGNEES':
      case 'EMPLOYEES':
        return any(f.type === 'EMPLOYEES' ? [...ctx.assigneeIds, ctx.creatorId] : ctx.assigneeIds);
      case 'TEAMS':
        return (await db.teamMember.count({ where: { teamId: { in: ids }, userId: { in: ctx.assigneeIds } } })) > 0;
      case 'ROLES':
        return (await db.workspaceMembership.count({ where: { workspaceId: ctx.workspaceId, userId: { in: ctx.assigneeIds }, role: { key: { in: ids } } } })) > 0;
      case 'TAGS':
        return any(ctx.facts.tags as string[]);
      case 'CATEGORIES':
        return any([ctx.facts.category as string]);
      case 'RECURRING':
        return any([ctx.recurrenceSeriesId, ctx.taskId]);
      case 'CUSTOM_FIELD':
        return Boolean(f.condition) && evaluate({ op: 'AND', items: [f.condition!] }, ctx.facts, fields).passed;
    }
    return false;
  }

  private async test(def: RuleDefinition, ctx: TaskContext, checkpoint: Checkpoint, key: string | undefined, fields: Map<string, FieldInfo>, db: Db): Promise<{ matched: boolean; reason: string; trace: Trace[] }> {
    const no = (reason: string, trace: Trace[] = []) => ({ matched: false, reason, trace });
    if (def.trigger.type !== checkpoint) return no('Another checkpoint.');
    if (checkpoint === 'STATUS' && !def.trigger.statusIds?.includes(key || '')) return no('Another status.');
    if (checkpoint === 'MILESTONE' && def.trigger.milestoneIds?.length && !def.trigger.milestoneIds.includes(key || '')) return no('Another milestone.');
    for (const f of def.scope.exclude) if (await this.scopeMatch(f, ctx, fields, db)) return no('Excluded by the scope.');
    if (def.scope.include.length) {
      // Filters of one kind are alternatives; every kind has to fit
      const kinds = new Map<string, ScopeFilter[]>();
      for (const f of def.scope.include) kinds.set(f.type, [...(kinds.get(f.type) || []), f]);
      for (const [kind, list] of kinds) {
        let hit = false;
        for (const f of list) if (await this.scopeMatch(f, ctx, fields, db)) hit = true;
        if (!hit) return no(`Outside the scope (${kind.toLowerCase().replace('_', ' ')}).`);
      }
    }
    const r = evaluate(def.conditions, ctx.facts, fields);
    return r.passed ? { matched: true, reason: def.conditions ? 'All conditions passed.' : 'Applies to every task in its scope.', trace: r.trace } : no('A condition did not pass.', r.trace);
  }

  private async published(workspaceId: string, db: Db) {
    const rows = await db.approvalWorkflow.findMany({ where: { workspaceId, module: 'TASK', isActive: true, archivedAt: null, publishedVersion: { not: null } }, orderBy: ORDER });
    if (!rows.length) return [];
    const versions = await db.approvalWorkflowVersion.findMany({ where: { OR: rows.map((r) => ({ workflowId: r.id, version: r.publishedVersion! })) } });
    return rows.flatMap((r) => {
      const v = versions.find((x) => x.workflowId === r.id);
      return v?.definition ? [{ row: r, version: v, def: normalizeDefinition(v.definition) }] : [];
    });
  }

  private async byId(workspaceId: string, id: string | null | undefined, db: Db) {
    if (!id) return null;
    const r = await db.approvalWorkflow.findFirst({ where: { id, workspaceId, archivedAt: null, isActive: true, publishedVersion: { not: null } } });
    const v = r && (await db.approvalWorkflowVersion.findUnique({ where: { workflowId_version: { workflowId: r.id, version: r.publishedVersion! } } }));
    return r && v?.definition ? { row: r, version: v, def: normalizeDefinition(v.definition) } : null;
  }

  /**
   * Which rule governs a task at a checkpoint. Rules run in ascending priority (then creation, then ID) and the first
   * match wins; in cumulative mode compatible matches are put together. Without a match the milestone, project,
   * department and workspace policies follow in that order.
   */
  async select(ctx: TaskContext, checkpoint: Checkpoint, o: { key?: string; workflowId?: string; explicit?: boolean; db?: Db; draft?: { id: string; name: string; def: RuleDefinition } } = {}): Promise<Selection> {
    const db = o.db || this.prisma;
    const settings = await this.context.settings(ctx.workspaceId, db);
    const fields = await this.context.fields(ctx.workspaceId);
    const rules = (await this.published(ctx.workspaceId, db)).map((r) => ({ ...r, version: r.version as any }));
    if (o.draft) {
      const at = rules.findIndex((r) => r.row.id === o.draft!.id);
      const entry = { row: { id: o.draft.id, name: o.draft.name, priority: at >= 0 ? rules[at].row.priority : 0 } as any, version: { id: null, version: 0 } as any, def: o.draft.def };
      if (at >= 0) rules[at] = entry;
      else rules.unshift(entry);
    }
    const evaluations: RuleEvaluation[] = [];
    const hits: typeof rules = [];
    for (const r of rules) {
      const t = await this.test(r.def, ctx, checkpoint, o.key, fields, db);
      evaluations.push({ workflowId: r.row.id, name: r.row.name, priority: r.row.priority, matched: t.matched, selected: false, reason: t.reason, trace: t.trace });
      if (t.matched) hits.push(r);
    }
    const mark = (id: string, reason: string, selected = true) => {
      const e = evaluations.find((x) => x.workflowId === id);
      if (e) Object.assign(e, { selected, reason });
    };
    const answer = (r: { row: any; version: any; def: RuleDefinition }, outcome: Selection['outcome'], reason: string): Selection => ({
      definition: r.def.method === 'NONE' ? null : r.def,
      name: r.row.name,
      workflowId: r.version?.version ? r.row.id : null,
      versionId: r.version?.id || null,
      version: r.version?.version || null,
      outcome: r.def.method === 'NONE' ? 'NONE' : r.def.method === 'AUTOMATIC' ? 'AUTO_APPROVED' : outcome,
      reason,
      evaluations,
    });

    if (o.workflowId) {
      const r = await this.byId(ctx.workspaceId, o.workflowId, db);
      if (!r) throw notFound('RULE_NOT_FOUND', 'The chosen approval rule is not published.');
      return answer(r, 'DEFAULT', 'Chosen by hand.');
    }
    if (hits.length) {
      const [first, ...rest] = hits;
      if (settings.evaluationMode === 'CUMULATIVE' && rest.length && hits.every((h) => h.def.method === 'APPROVAL')) {
        const c = combine(hits.map((h) => ({ name: h.row.name, def: h.def })));
        if ('def' in c) {
          hits.forEach((h) => mark(h.row.id, 'Combined with the other matching rules.'));
          return { ...answer(first, 'MATCHED', `${hits.length} rules combined.`), definition: c.def, name: hits.map((h) => h.row.name).join(' + ') };
        }
        mark(first.row.id, 'First matching rule.');
        rest.forEach((h) => mark(h.row.id, `Matched, but not combined: ${c.conflict}`, false));
        return answer(first, 'CONFLICT', `The matching rules could not be combined: ${c.conflict}`);
      }
      mark(first.row.id, 'First matching rule.');
      rest.forEach((h) => mark(h.row.id, 'Matched, but a rule with higher priority applies.', false));
      return answer(first, 'MATCHED', 'First matching rule.');
    }

    const none: Selection = { definition: null, name: 'No approval', workflowId: null, versionId: null, version: null, outcome: 'NONE', reason: 'No rule applies.', evaluations };
    const task = ctx.task;
    if (checkpoint === 'MILESTONE') {
      const m = o.key ? await db.milestone.findFirst({ where: { id: o.key, workspaceId: ctx.workspaceId }, select: { requiresApproval: true, approvalWorkflowId: true } }) : null;
      const r = await this.byId(ctx.workspaceId, m?.approvalWorkflowId, db);
      if (r) return answer(r, 'DEFAULT', 'Policy of the milestone.');
      if (m?.requiresApproval) return { ...none, definition: BUILT_IN_MILESTONE, name: 'Milestone approval', outcome: 'DEFAULT', reason: 'The milestone asks for approval.' };
      return none;
    }
    if (checkpoint !== 'COMPLETION' && !(o.explicit && !task)) return none;
    const chosen = o.explicit ? await this.byId(ctx.workspaceId, task?.approvalWorkflowId, db) : null;
    if (chosen) return answer(chosen, 'DEFAULT', 'Chosen on the task.');
    if (ctx.projectId) {
      const p = await db.project.findFirst({ where: { id: ctx.projectId, workspaceId: ctx.workspaceId }, select: { approvalWorkflowId: true } });
      const r = await this.byId(ctx.workspaceId, p?.approvalWorkflowId, db);
      if (r) return answer(r, 'DEFAULT', 'Policy of the project.');
    }
    for (const id of ctx.departmentIds) {
      const d = await db.department.findFirst({ where: { id, workspaceId: ctx.workspaceId, status: 'ACTIVE' }, select: { defaultApprovalWorkflowId: true } });
      const r = await this.byId(ctx.workspaceId, d?.defaultApprovalWorkflowId, db);
      if (r) return answer(r, 'DEFAULT', 'Policy of the department.');
    }
    const policy = await db.workspaceTaskPolicy.findUnique({ where: { workspaceId: ctx.workspaceId }, select: { approvalMasterEnabled: true, defaultApprovalWorkflowId: true } });
    const ws = (await this.byId(ctx.workspaceId, settings.defaultWorkflowId, db)) || (policy?.approvalMasterEnabled ? await this.byId(ctx.workspaceId, policy.defaultApprovalWorkflowId, db) : null);
    if (ws) return answer(ws, 'DEFAULT', 'Default policy of the workspace.');
    if (o.explicit || policy?.approvalMasterEnabled) return { ...none, definition: BUILT_IN, name: 'Manager approval', outcome: 'DEFAULT', reason: o.explicit ? 'The task asks for approval.' : 'Every task needs approval in this workspace.' };
    return none;
  }

  async logExecution(workspaceId: string, s: Selection, e: { taskId?: string | null; actorId: string; checkpoint: string; requestId?: string }, db: Db = this.prisma) {
    await db.approvalExecutionLog.create({
      data: { workspaceId, workflowId: s.workflowId, requestId: e.requestId || null, taskId: e.taskId || null, actorId: e.actorId, checkpoint: e.checkpoint, outcome: s.outcome, evaluation: json({ name: s.name, reason: s.reason, version: s.version, rules: s.evaluations }) },
    });
  }

  // ---------------------------------------------------------------- simulation

  /** What would happen — without creating, changing or sending anything. */
  async simulate(userId: string, workspaceId: string, d: { taskId?: string; values?: any; checkpoint?: Checkpoint; key?: string; workflowId?: string; definition?: any; submitterId?: string }) {
    await this.needView(userId, workspaceId);
    const settings = await this.prisma.approvalSettings.findUnique({ where: { workspaceId } });
    let ctx: TaskContext | null = null;
    if (d.taskId) {
      ctx = await this.context.load(d.taskId);
      if (!ctx || ctx.workspaceId !== workspaceId) throw notFound('TASK_NOT_FOUND', 'Task not found.');
    } else {
      const v = d.values || {};
      const member = async (ids: string[]) => (await this.prisma.workspaceMembership.findMany({ where: { workspaceId, userId: { in: ids } }, select: { userId: true } })).map((m) => m.userId);
      const assigneeIds = Array.isArray(v.assignee) ? await member(v.assignee) : [];
      ctx = this.context.hypothetical(workspaceId, {
        title: v.title || 'Example task',
        creatorId: v.creator ? (await member([v.creator]))[0] || null : userId,
        assigneeIds,
        departmentIds: Array.isArray(v.department) ? v.department : [],
        projectId: v.project || null,
        milestoneId: v.milestone || null,
        facts: v,
      });
    }
    const checkpoint = d.checkpoint || 'COMPLETION';
    const fields = await this.context.fields(workspaceId);
    const draftDef = d.definition ? normalizeDefinition(d.definition) : null;
    const warnings = draftDef ? await this.validate(workspaceId, draftDef) : [];
    const selection = await this.select(ctx, checkpoint, {
      key: d.key,
      explicit: Boolean(ctx.task?.requiresApproval),
      ...(draftDef ? { draft: { id: d.workflowId || 'draft', name: 'This draft', def: draftDef } } : {}),
    });
    const def = selection.definition;
    const steps: any[] = [];
    if (def && !warnings.some((w) => w.path === 'graph' && w.severity === 'ERROR')) {
      const graph = compile(def);
      const calendar = await this.context.calendar(workspaceId);
      const submitter = d.submitterId || ctx.primaryAssigneeId || ctx.creatorId || userId;
      const performers = [...new Set([submitter, ...ctx.assigneeIds])];
      const seen = new Set<string>();
      let earlier: string[] = [];
      const walk = async (id: string, at: Date, path: string) => {
        if (seen.has(id) || steps.length > 200) return;
        seen.add(id);
        const n = graph.nodes.find((x) => x.id === id)!;
        const next = async (port: string, when: Date, p = path) => {
          for (const e of graph.edges.filter((x) => x.from === id && portOf(x, n) === port)) await walk(e.to, when, p);
        };
        if (n.type === 'CONDITION') {
          const r = evaluate(n.config?.conditions, ctx!.facts, fields);
          steps.push({ nodeId: id, type: n.type, name: n.name || 'Condition', passed: r.passed, trace: r.trace });
          return next(r.passed ? 'yes' : 'no', at);
        }
        if (n.type === 'BRANCH') {
          const b = (n.config?.branches || []).find((x: any) => evaluate(x.conditions, ctx!.facts, fields).passed);
          steps.push({ nodeId: id, type: n.type, name: n.name || 'Branch', branch: b?.name || 'else' });
          return next(b ? String(b.id) : 'else', at);
        }
        if (n.type === 'APPROVAL' || n.type === 'PARALLEL_APPROVAL') {
          const l: Level = { ...(n.config || {}), id, name: n.name || n.config?.name };
          const entry = l.entryConditions ? evaluate(l.entryConditions, ctx!.facts, fields) : null;
          if (entry && !entry.passed) {
            steps.push({ nodeId: id, type: 'APPROVAL', name: l.name, skipped: true, trace: entry.trace });
            return next('approved', at);
          }
          const exempt = Boolean(settings?.allowSelfApproval && (def.allowSelf || l.allowSelf) && !l.independent);
          const r = await this.resolver.resolve(l.approvers || [], l.fallback, ctx!, {
            performerIds: performers,
            independent: settings?.independentReview === false && !l.independent ? !settings.allowSelfApproval : !exempt,
            excludeIds: l.independent || settings?.samePersonPolicy === 'EXCLUDE_LATER' ? earlier : [],
            allowDelegation: (settings?.allowDelegation ?? true) && l.allowDelegation !== false,
            allowExternal: settings?.allowExternalClient,
            checkpoint,
          });
          const cal = l.businessHours ? calendar : null;
          const due = l.deadlineMinutes ? addMinutes(at, l.deadlineMinutes, cal) : null;
          const people = l.mode === 'SINGLE' ? r.approvers.slice(0, 1) : r.approvers;
          steps.push({ nodeId: id, type: 'APPROVAL', name: l.name, mode: l.mode, minApprovals: l.minApprovals, approvers: people, excluded: r.excluded, notes: r.steps, fallbackUsed: r.fallbackUsed, fallback: (l.fallback || []).map((f) => TYPE_LABEL[f.type]), blockedReason: r.blockedReason || (l.mode === 'MIN_COUNT' && people.length < (l.minApprovals || 1) ? 'Fewer reviewers than needed.' : null), dueAt: due, escalations: (l.escalations || []).map((e) => ({ action: e.action, at: addMinutes(at, e.afterMinutes, cal) })) });
          earlier = [...earlier, ...people.map((p) => p.userId)];
          return next('approved', due || at);
        }
        if (n.type === 'WAIT') {
          const when = addMinutes(at, n.config?.minutes || 0, n.config?.businessHours ? calendar : null);
          steps.push({ nodeId: id, type: n.type, name: n.name || 'Wait', until: when });
          return next('next', when);
        }
        if (n.type !== 'START' && n.type !== 'TRIGGER') steps.push({ nodeId: id, type: n.type, name: n.name || n.config?.outcome || n.type });
        return next('next', at);
      };
      const start = graph.nodes.find((n) => n.type === 'START');
      if (start) await walk(start.id, new Date(), '');
    }
    return {
      checkpoint,
      enabled: settings?.enabled ?? true,
      selected: { name: selection.name, workflowId: selection.workflowId, version: selection.version, outcome: selection.outcome, reason: selection.reason, requiresApproval: Boolean(def && def.method === 'APPROVAL') },
      rules: selection.evaluations,
      steps,
      requirements: def?.requirements || null,
      actions: def?.actions || null,
      warnings: [...warnings, ...steps.filter((s) => s.blockedReason).map((s) => ({ severity: 'WARNING', path: `node:${s.nodeId}`, message: `"${s.name}": ${s.blockedReason}` }))],
    };
  }

  // ---------------------------------------------------------------- earlier rules

  /** Rules saved through the earlier task settings API run on this engine as well. */
  async syncLegacyRule(id: string): Promise<void> {
    const r = await this.prisma.taskApprovalRule.findUnique({ where: { id } });
    if (!r) return;
    const flow = r.workflowId ? await this.prisma.approvalWorkflow.findUnique({ where: { id: r.workflowId } }) : null;
    const def = legacyRule(r, flow);
    await this.prisma.$transaction(async (tx) => {
      const there = await tx.approvalWorkflow.findUnique({ where: { legacyRuleId: id } });
      const last = await tx.approvalWorkflow.aggregate({ where: { workspaceId: r.workspaceId }, _max: { priority: true } });
      const base = { name: r.name, description: r.description, definition: json(def), archivedAt: r.isArchived ? there?.archivedAt || new Date() : null };
      const w = there
        ? await tx.approvalWorkflow.update({ where: { id: there.id }, data: { ...base, hasDraftChanges: true, ...(r.isActive && !r.isArchived ? {} : { isActive: false, status: r.isArchived ? 'ARCHIVED' : 'INACTIVE' }) } })
        : await tx.approvalWorkflow.create({ data: { ...base, workspaceId: r.workspaceId, module: 'TASK', status: 'DRAFT', isActive: false, priority: (last._max.priority || 0) + 1, stages: '[]', hasDraftChanges: true, legacyRuleId: id, createdById: r.createdById } });
      if (r.isActive && !r.isArchived) await this.publishRow(tx, w, r.createdById, 'Saved through the earlier task settings.');
    }, TX);
  }

  /** Read-only readiness inventory of legacy v1 approval rules/requests & compatibility blockers (HIER-029). */
  async inventoryLegacy(userId: string, workspaceId: string) {
    await this.needView(userId, workspaceId);

    const [
      unconvertedWorkflows,
      activeTaskRules,
      mappedLegacyRules,
      activeLegacyTaskRequests,
      activeLegacyIdeaRequests,
      historicalClosedLegacyRequests,
    ] = await Promise.all([
      this.prisma.approvalWorkflow.count({
        where: { workspaceId, module: 'TASK', definition: { equals: Prisma.DbNull } },
      }),
      this.prisma.taskApprovalRule.count({
        where: { workspaceId, isArchived: false },
      }),
      this.prisma.approvalWorkflow.count({
        where: { workspaceId, legacyRuleId: { not: null } },
      }),
      this.prisma.approvalRequest.count({
        where: { workspaceId, engineVersion: 1, module: { not: 'IDEA' }, status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
      }),
      this.prisma.approvalRequest.count({
        where: { workspaceId, engineVersion: 1, module: 'IDEA', status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
      }),
      this.prisma.approvalRequest.count({
        where: { workspaceId, engineVersion: 1, status: { notIn: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
      }),
    ]);

    const unconvertedTaskRules = Math.max(0, activeTaskRules - mappedLegacyRules);
    const blockers: string[] = [];
    if (unconvertedWorkflows > 0) {
      blockers.push(`${unconvertedWorkflows} ApprovalWorkflow row(s) still lack v2 definition JSON.`);
    }
    if (unconvertedTaskRules > 0) {
      blockers.push(`${unconvertedTaskRules} active TaskApprovalRule row(s) are not yet linked to a v2 ApprovalWorkflow.`);
    }
    if (activeLegacyTaskRequests > 0) {
      blockers.push(`${activeLegacyTaskRequests} open TASK ApprovalRequest row(s) remain at engineVersion=1.`);
    }
    if (activeLegacyIdeaRequests > 0) {
      blockers.push(`${activeLegacyIdeaRequests} open IDEA ApprovalRequest row(s) use v1 outside convertLegacy/adoptLegacy.`);
    }
    if (historicalClosedLegacyRequests > 0) {
      blockers.push(`${historicalClosedLegacyRequests} closed historical engineVersion=1 request(s) still rely on legacy notification/query formatting during the compatibility window.`);
    }

    return {
      workspaceId,
      safeToRetireV1: blockers.length === 0,
      blockers,
      counts: {
        unconvertedWorkflows,
        unconvertedTaskRules,
        activeLegacyTaskRequests,
        activeLegacyIdeaRequests,
        historicalClosedLegacyRequests,
      },
      legacyParserPaths: [
        'ApprovalWorkerService.onApplicationBootstrap (convertLegacy + adoptLegacy)',
        'ApprovalRulesService.convertLegacy / syncLegacyRule / legacyDefinition',
        'ApprovalEngineService.adoptLegacy',
        'NotificationRecipientService (engineVersion < 2 branch parsing approvalWorkflow.stages)',
      ],
    };
  }

  /** Earlier workflows and task approval rules become published rules, and open requests continue on this engine. */
  async convertLegacy() {
    const old = await this.prisma.approvalWorkflow.findMany({ where: { definition: { equals: Prisma.DbNull }, module: 'TASK' }, orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }] });
    for (const [i, w] of old.entries()) {
      const def = legacyDefinition(w);
      await this.prisma.$transaction(async (tx) => {
        const u = await tx.approvalWorkflow.update({ where: { id: w.id }, data: { definition: json(def), builderMode: 'BASIC', hasDraftChanges: true, priority: i + 1 } });
        if (w.isActive && w.status === 'ACTIVE' && def.levels.length) await this.publishRow(tx, u, w.createdById || null, 'Taken over from the earlier workflow.');
        if (w.isDefault) await tx.approvalSettings.upsert({ where: { workspaceId: w.workspaceId }, create: { workspaceId: w.workspaceId, defaultWorkflowId: w.id }, update: { defaultWorkflowId: w.id } });
      }, TX);
    }
    const rules = await this.prisma.taskApprovalRule.findMany({ where: { isArchived: false }, orderBy: [{ priorityOrder: 'asc' }, { createdAt: 'asc' }] });
    for (const r of rules) {
      if (await this.prisma.approvalWorkflow.findUnique({ where: { legacyRuleId: r.id } })) continue;
      await this.syncLegacyRule(r.id);
    }
    // The earlier "comment required" policy keeps applying
    for (const p of await this.prisma.workspaceTaskPolicy.findMany({ where: { requireCommentOnApprove: true }, select: { workspaceId: true } }))
      await this.prisma.approvalSettings.upsert({ where: { workspaceId: p.workspaceId }, create: { workspaceId: p.workspaceId, approveCommentRequired: true }, update: { approveCommentRequired: true } });
    return old.length + rules.length;
  }
}

const ORDER: Prisma.ApprovalWorkflowOrderByWithRelationInput[] = [{ priority: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }];
const BUILT_IN_MILESTONE: RuleDefinition = { ...BUILT_IN, trigger: { type: 'MILESTONE' }, levels: [{ ...BUILT_IN.levels[0], name: 'Project approval', approvers: [{ type: 'PROJECT_MANAGER' }], fallback: [{ type: 'PROJECT_OWNER' }, { type: 'WORKSPACE_OWNER' }, { type: 'WORKSPACE_ADMIN' }] }] };
/** JSON with ordered keys, so equal definitions compare equal. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter((k) => (v as any)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as any)[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
const parse = (raw: any, fallback: any) => {
  try {
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) ?? fallback;
  } catch {
    return fallback;
  }
};
const LEGACY_TYPE: Record<string, any> = { SPECIFIC_USER: 'MEMBER', REPORTING_MANAGER: 'REPORTING_MANAGER', DEPARTMENT_HEAD: 'DEPARTMENT_HEAD', DEPARTMENT_MANAGER: 'DEPARTMENT_MANAGER', PROJECT_OWNER: 'PROJECT_OWNER', PROJECT_MANAGER: 'PROJECT_MANAGER', WORKSPACE_OWNER: 'WORKSPACE_OWNER', ROLE: 'ROLE', WORKSPACE_ADMIN: 'WORKSPACE_ADMIN', TASK_CREATOR: 'TASK_CREATOR', CREATOR: 'TASK_CREATOR' };
function legacyLevel(s: any, i: number, hours: number | null): Level {
  const ids = [...new Set([...(s.approverId ? [s.approverId] : []), ...(s.approverIds || s.approverUserIds || s.specificApproverIds || [])])] as string[];
  const type = ids.length ? 'MEMBER' : LEGACY_TYPE[s.approverType] || 'WORKSPACE_OWNER';
  const policy = s.policy || 'ANY_ONE';
  return {
    id: `level-${i + 1}`,
    name: s.name || `Level ${i + 1}`,
    approvers: [{ type, ...(ids.length ? { userIds: ids } : {}), ...(type === 'ROLE' ? { roleKeys: [s.roleKey || 'ADMIN'] } : {}) }],
    mode: ['ALL', 'ALL_MUST_APPROVE', 'UNANIMOUS'].includes(policy) ? 'EVERYONE' : ['MINIMUM_COUNT', 'QUORUM'].includes(policy) ? 'MIN_COUNT' : 'ANY_ONE',
    minApprovals: s.minApprovals || s.quorumCount || undefined,
    requireComment: s.mandatoryComments || undefined,
    requireProof: s.proofRequired || undefined,
    deadlineMinutes: (s.deadlineHours || hours || 0) * 60 || null,
    fallback: [{ type: 'WORKSPACE_OWNER' }, { type: 'WORKSPACE_ADMIN' }],
  };
}
export function legacyDefinition(w: any): RuleDefinition {
  const ids = (raw: any) => parse(raw, []) as string[];
  const include: ScopeFilter[] = [];
  if (ids(w.scopeDepartmentIds).length) include.push({ type: 'DEPARTMENTS', ids: ids(w.scopeDepartmentIds), includeChildren: false });
  if (ids(w.scopeProjectIds).length) include.push({ type: 'PROJECTS', ids: ids(w.scopeProjectIds) });
  if (ids(w.scopeEmployeeIds).length) include.push({ type: 'ASSIGNEES', ids: ids(w.scopeEmployeeIds) });
  const OP: Record<string, string> = { EQUALS: 'equals', NOT_EQUALS: 'not_equals', CONTAINS: 'contains', NOT_CONTAINS: 'not_contains', GREATER_THAN: 'gt', LESS_THAN: 'lt', IS_EMPTY: 'empty', IS_NOT_EMPTY: 'not_empty', IN: 'any_of', NOT_IN: 'none_of' };
  const conds = (parse(w.conditions, []) as any[]).filter((c) => c?.field).map((c) => ({ field: c.field, operator: OP[c.operator] || 'equals', value: c.value }));
  return normalizeDefinition({
    trigger: { type: 'COMPLETION' },
    scope: { include, exclude: [] },
    conditions: conds.length ? { op: 'AND', items: conds } : null,
    levels: (parse(w.stages, []) as any[]).map((s, i) => legacyLevel(s, i, w.deadlineHours)),
    resubmission: { mode: w.resubmissionMode === 'FIRST_STAGE' ? 'RESTART' : 'FROM_LEVEL' },
    allowSelf: w.allowSelfApproval,
    completeOnApprove: w.autoCompleteAction !== false,
    statuses: w.approvedStatusId ? { approved: w.approvedStatusId } : {},
    rejection: w.rejectedStatusId ? { mode: 'STATUS', statusId: w.rejectedStatusId } : { mode: 'RETURN' },
  });
}
export function legacyRule(r: any, flow: any): RuleDefinition {
  const m = parse(r.matchConditions, {});
  const a = parse(r.approverConfig, {});
  const base = flow ? (flow.definition ? normalizeDefinition(flow.definition) : legacyDefinition(flow)) : normalizeDefinition({ levels: [legacyLevel({ ...a, name: r.name, policy: a.requireAllApprovers ? 'ALL' : a.policy }, 0, 48)] });
  const include: ScopeFilter[] = [];
  const add = (type: ScopeFilter['type'], ids?: string[]) => ids?.length && include.push({ type, ids, ...(type === 'DEPARTMENTS' ? { includeChildren: false } : {}) });
  add('DEPARTMENTS', m.departmentIds);
  add('PROJECTS', m.projectIds);
  add('ASSIGNEES', m.employeeIds);
  add('TAGS', m.labelIds);
  const items: any[] = [];
  if (m.priorities?.length) items.push({ field: 'priority', operator: 'any_of', value: m.priorities });
  if (m.taskTypes?.length) items.push({ field: 'taskType', operator: 'any_of', value: m.taskTypes });
  if (m.recurringOnly) items.push({ field: 'isRecurring', operator: 'is_true' });
  for (const c of m.customFieldFilters || []) if (c.customFieldId) items.push(c.operator === 'NOT_EMPTY' ? { field: `cf:${c.customFieldId}`, operator: 'not_empty' } : { field: `cf:${c.customFieldId}`, operator: 'equals', value: c.value });
  return normalizeDefinition({ ...base, scope: { include, exclude: [] }, conditions: items.length ? { op: 'AND', items } : null, completeOnApprove: r.autoCompleteOnApprove, allowSelf: a.allowSelfApproval === true });
}
