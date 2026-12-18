import {
  Injectable,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { approvalSteps, compile, normalizeDefinition } from '../engine/definition';
import { ApprovalContextService } from './approval-context.service';
import { ApprovalEngineService } from './approval-engine.service';
import { ACTIVE_REQUEST, OPEN, denied, notFound } from './approval-support';
import { ApproverResolverService, TYPE_LABEL } from './approver-resolver.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { resolveVisibleTimeUserIds } from '../../time-tracking/helpers/time-visibility.helper';

export interface ListQuery {
  tab?: string;
  module?: string;
  status?: string;
  priority?: string;
  projectId?: string;
  departmentId?: string;
  employeeId?: string;
  level?: string | number;
  from?: string;
  to?: string;
  search?: string;
  sort?: string;
  page?: number | string;
  limit?: number | string;
}
const PERSON = { select: { id: true, displayName: true, avatarUrl: true } };
export const ACTION_TEXT: Record<string, string> = {
  REQUEST_CREATED: 'submitted this for approval',
  REQUEST_ADOPTED: 'Continued after an upgrade',
  LEVEL_ACTIVATED: 'Level activated',
  LEVEL_APPROVED: 'Level approved',
  LEVEL_REJECTED: 'Level rejected',
  LEVEL_AUTO_APPROVED: 'Level approved automatically',
  EARLIER_APPROVAL_COUNTED: 'An earlier approval counted',
  SELF_APPROVAL_EXCEPTION: 'Self-approval exception applied',
  DECISION_APPROVE: 'approved',
  DECISION_REJECT: 'rejected',
  DECISION_REQUEST_CHANGES: 'requested changes',
  DECISION_REQUEST_PROOF: 'asked for more proof',
  FINAL_APPROVAL: 'Finally approved',
  REJECTED: 'Rejected',
  CHANGES_REQUESTED: 'Sent back for changes',
  PROOF_REQUESTED: 'Sent back for proof',
  INVALIDATED: 'Approvals lost: the work changed',
  RESUBMITTED: 'submitted again',
  WITHDRAWN: 'withdrew the submission',
  CANCELLED: 'cancelled the request',
  DELEGATED: 'delegated',
  REASSIGNED: 'Approver changed',
  ESCALATED: 'Escalated',
  OVERDUE: 'Overdue',
  BLOCKED: 'Blocked',
  APPROVERS_RESOLVED: 'New approvers found',
  APPROVER_UNAVAILABLE: 'An approver is no longer available',
  ADMIN_OVERRIDE: 'overrode the reviewers',
  ACTION_FAILED: 'An automatic action failed',
  ACTIONS_RETRIED: 'ran the automatic actions again',
  COMMENTED: 'commented',
  RULE_CREATED: 'created a rule',
  RULE_UPDATED: 'changed a rule',
  RULE_PUBLISHED: 'published a rule',
  RULE_ENABLED: 'enabled a rule',
  RULE_DISABLED: 'disabled a rule',
  RULE_ARCHIVED: 'archived a rule',
  RULE_RESTORED: 'restored a rule',
  RULES_REORDERED: 'changed the order of the rules',
  SETTINGS_UPDATED: 'changed the approval settings',
  DELEGATION_CREATED: 'created a delegation',
  DELEGATION_REVOKED: 'ended a delegation',
};

@Injectable()
export class ApprovalQueryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Inject(forwardRef(() => ApprovalContextService)) private readonly context: ApprovalContextService,
    @Inject(forwardRef(() => ApproverResolverService)) private readonly resolver: ApproverResolverService,
    @Inject(forwardRef(() => ApprovalEngineService)) private readonly engine: ApprovalEngineService,
  ) {}

  @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService;

  /**
   * PHX-002: the approval history of a task is as private as the task. People who asked for an approval on it or were
   * asked to decide keep their view, since approvers are often outside the project.
   */
  async assertTaskOpen(userId: string, taskId: string): Promise<void> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true },
    });
    if (!task || task.deletedAt) throw notFound('TASK_NOT_FOUND', 'Task not found.');
    try {
      await assertTaskReadable({ prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess }, userId, task);
    } catch (err) {
      const involved = await this.prisma.approvalRequest.count({
        where: { taskId, OR: [{ requestedById: userId }, { stages: { some: { approvers: { some: { userId } } } } }] },
      });
      if (!involved) throw err;
    }
  }

  private can(userId: string, key: PermissionKey, workspaceId: string) {
    return this.authz.can(userId, key, { workspaceId });
  }

  async seesAll(userId: string, workspaceId: string) {
    return (await this.can(userId, PermissionKey.APPROVAL_VIEW_ALL, workspaceId)) || this.can(userId, PermissionKey.APPROVAL_MANAGE, workspaceId);
  }

  /** Departments a person leads, with everything below them. */
  async ledDepartments(userId: string, workspaceId: string): Promise<string[]> {
    const [roles, managed] = await Promise.all([
      this.prisma.departmentRoleAssignment.findMany({ where: { workspaceId, userId, role: { in: ['HEAD', 'MANAGER', 'ASSISTANT_MANAGER'] } }, select: { departmentId: true } }),
      this.prisma.department.findMany({ where: { workspaceId, managerId: userId, deletedAt: null }, select: { id: true } }),
    ]);
    const all = new Set([...roles.map((r) => r.departmentId), ...managed.map((d) => d.id)]);
    let level = [...all];
    for (let i = 0; i < 10 && level.length; i++) {
      const below = await this.prisma.department.findMany({ where: { workspaceId, parentDepartmentId: { in: level }, deletedAt: null }, select: { id: true } });
      level = below.map((d) => d.id).filter((id) => !all.has(id));
      level.forEach((id) => all.add(id));
    }
    return [...all];
  }

  /** Requests this person may see: their own, the ones they review or reviewed, and what their position opens. */
  async visible(userId: string, workspaceId: string): Promise<Prisma.ApprovalRequestWhereInput> {
    const base: Prisma.ApprovalRequestWhereInput = { workspaceId, module: { not: 'IDEA' } };
    if (await this.seesAll(userId, workspaceId)) return base;
    const or: Prisma.ApprovalRequestWhereInput[] = [
      { requestedById: userId },
      { performerIds: { has: userId } },
      { stages: { some: { approvers: { some: { OR: [{ userId }, { originalUserId: userId }] } } } } },
      { decisions: { some: { approverId: userId } } },
    ];
    if (await this.can(userId, PermissionKey.APPROVAL_VIEW_DEPARTMENT, workspaceId)) {
      const ids = await this.ledDepartments(userId, workspaceId);
      if (ids.length) or.push({ departmentId: { in: ids } });
    } else {
      // A department can open its approvals to a position without a workspace permission
      const roles = await this.prisma.departmentRoleAssignment.findMany({ where: { workspaceId, userId }, include: { department: { select: { rolePermissions: true } } } });
      const ids = roles.filter((r) => ((r.department.rolePermissions as any)?.[r.role] || []).includes(PermissionKey.APPROVAL_VIEW_DEPARTMENT)).map((r) => r.departmentId);
      if (ids.length) or.push({ departmentId: { in: ids } });
    }
    return { ...base, OR: or };
  }

  private mine(userId: string): Prisma.ApprovalRequestWhereInput {
    return { status: { in: OPEN }, stages: { some: { status: 'ACTIVE', approvers: { some: { userId, status: 'PENDING' } } } } };
  }

  private async tab(userId: string, workspaceId: string, tab: string): Promise<Prisma.ApprovalRequestWhereInput> {
    const open = { status: { in: OPEN } };
    switch (tab) {
      case 'AWAITING_MY_APPROVAL':
      case 'ASSIGNED_TO_ME':
        return this.mine(userId);
      case 'SUBMITTED_BY_ME':
        return { requestedById: userId };
      case 'MY_APPROVED':
        return { decisions: { some: { approverId: userId, decision: 'APPROVE' } } };
      case 'APPROVED':
        return { status: 'APPROVED' };
      case 'CHANGES_REQUESTED':
        return { status: 'CHANGES_REQUESTED' };
      case 'REJECTED':
        return { status: 'REJECTED' };
      case 'OVERDUE':
        return { ...open, OR: [{ isOverdue: true }, { dueAt: { lt: new Date() } }] };
      case 'ESCALATED':
        return { ...open, escalatedAt: { not: null } };
      case 'BLOCKED':
        return { ...open, blockedAt: { not: null } };
      case 'DELEGATED':
        return { stages: { some: { approvers: { some: { OR: [{ userId, originalUserId: { not: null }, status: 'PENDING' }, { originalUserId: userId }, { userId, status: { in: ['DELEGATED', 'REASSIGNED'] } }] } } } } };
      case 'HISTORY':
        return { status: { in: ['APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWN', 'EXPIRED'] } };
      case 'ALL':
        if (!(await this.seesAll(userId, workspaceId)) && !(await this.can(userId, PermissionKey.APPROVAL_VIEW_DEPARTMENT, workspaceId))) throw denied('APPROVALS_VIEW_DENIED', 'You can only see your own approvals.');
        return {};
    }
    return {};
  }

  async list(userId: string, workspaceId: string, q: ListQuery) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 25));
    const and: Prisma.ApprovalRequestWhereInput[] = [await this.visible(userId, workspaceId), await this.tab(userId, workspaceId, q.tab || 'AWAITING_MY_APPROVAL')];
    if (q.module && q.module !== 'IDEA') and.push({ module: q.module });
    if (q.status) and.push({ status: { in: q.status.split(',') } });
    if (q.priority) and.push({ priority: { in: q.priority.split(',') } });
    if (q.projectId) and.push({ projectId: q.projectId });
    if (q.departmentId) and.push({ departmentId: q.departmentId });
    if (q.employeeId) and.push({ OR: [{ requestedById: q.employeeId }, { performerIds: { has: q.employeeId } }] });
    if (q.level) and.push({ currentStage: Number(q.level) });
    if (q.from) and.push({ requestedAt: { gte: new Date(q.from) } });
    if (q.to) and.push({ requestedAt: { lte: new Date(q.to) } });
    if (q.search?.trim()) {
      const contains = { contains: q.search.trim(), mode: 'insensitive' as const };
      and.push({ OR: [{ title: contains }, { notes: contains }, { task: { title: contains } }, { task: { taskKey: contains } }, { requester: { displayName: contains } }] });
    }
    const dir = q.sort?.startsWith('-') ? 'desc' : 'asc';
    const key = q.sort?.replace(/^-/, '');
    const orderBy: Prisma.ApprovalRequestOrderByWithRelationInput[] =
      key === 'dueAt' ? [{ dueAt: { sort: dir, nulls: 'last' } }] : key === 'requestedAt' ? [{ requestedAt: dir }] : key === 'title' ? [{ title: dir }] : [{ isOverdue: 'desc' }, { dueAt: { sort: 'asc', nulls: 'last' } }, { requestedAt: 'desc' }];
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      this.prisma.approvalRequest.findMany({
        where,
        orderBy: [...orderBy, { id: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          task: { select: { id: true, taskKey: true, title: true, priority: true, dueDate: true, isArchived: true, status: { select: { id: true, name: true, color: true } }, project: { select: { id: true, name: true, identifierPrefix: true, color: true } }, department: { select: { id: true, name: true, color: true } } } },
          requester: PERSON,
          workflow: { select: { id: true, name: true, module: true } },
          decisions: { include: { approver: PERSON }, orderBy: { decidedAt: 'desc' }, take: 10 },
          stages: { where: { status: { in: ['ACTIVE', 'BLOCKED'] } }, include: { approvers: { where: { status: 'PENDING' }, include: { user: PERSON } } } },
        },
      }),
      this.prisma.approvalRequest.count({ where }),
    ]);
    const names = await this.names(rows);
    const st = await this.context.settings(workspaceId);
    const all = await this.seesAll(userId, workspaceId);
    const items = rows.map(({ definition, stages, ...r }) => {
      const def = normalizeDefinition(definition);
      const mine = stages.find((s) => s.status === 'ACTIVE' && s.approvers.some((a) => a.userId === userId));
      const level: any = mine?.config || {};
      const showsApprovers = all || st.showApprovers || Boolean(mine);
      return {
        ...r,
        displayStatus: displayStatus(r),
        department: r.departmentId ? names.departments.get(r.departmentId) || null : null,
        project: r.projectId ? names.projects.get(r.projectId) || null : null,
        currentApprovers: showsApprovers ? stages.flatMap((s) => s.approvers.map((a) => a.user)) : [],
        currentLevels: stages.map((s) => ({ id: s.id, name: s.name, levelNumber: s.levelNumber, dueAt: s.dueAt, status: s.status, overdueAt: s.overdueAt })),
        canDecide: Boolean(mine) && OPEN.includes(r.status),
        myStageId: mine?.id || null,
        bulkAllowed: Boolean(mine) && def.allowBulk && st.allowBulkApproval && !(level.reviewChecklist || []).length && !level.requireProof,
      };
    });
    return { items, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }

  private async names(rows: Array<{ departmentId: string | null; projectId: string | null }>) {
    const [d, p] = await Promise.all([
      this.prisma.department.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.departmentId).filter(Boolean) as string[])] } }, select: { id: true, name: true, color: true } }),
      this.prisma.project.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.projectId).filter(Boolean) as string[])] } }, select: { id: true, name: true, color: true } }),
    ]);
    return { departments: new Map(d.map((x) => [x.id, x])), projects: new Map(p.map((x) => [x.id, x])) };
  }

  async summary(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId });
    const scope = await this.visible(userId, workspaceId);
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { timezone: true } });
    const today = startOfDay(ws?.timezone || 'UTC');
    const count = (w: Prisma.ApprovalRequestWhereInput) => this.prisma.approvalRequest.count({ where: { AND: [scope, w] } });
    const now = new Date();
    const open = { status: { in: OPEN } };
    const [totalRequests, pendingRequests, awaitingMyApproval, approvedRequests, rejectedRequests, changesRequested, overdueApprovals, escalated, blocked, approvedToday, submittedByMe] = await Promise.all([
      count({}),
      count(open),
      count(this.mine(userId)),
      count({ status: 'APPROVED' }),
      count({ status: 'REJECTED' }),
      count({ status: 'CHANGES_REQUESTED' }),
      count({ ...open, OR: [{ isOverdue: true }, { dueAt: { lt: now } }] }),
      count({ ...open, escalatedAt: { not: null } }),
      count({ ...open, blockedAt: { not: null } }),
      count({ status: 'APPROVED', resolvedAt: { gte: today } }),
      count({ requestedById: userId, status: { in: ACTIVE_REQUEST } }),
    ]);
    const [recentRequests, upcomingDeadlines, done, perDepartment] = await Promise.all([
      this.prisma.approvalRequest.findMany({ where: scope, select: { id: true, title: true, status: true, requestedAt: true, dueAt: true, priority: true, task: { select: { id: true, taskKey: true, title: true } }, requester: PERSON }, orderBy: { requestedAt: 'desc' }, take: 6 }),
      this.prisma.approvalRequest.findMany({ where: { AND: [scope, open, { dueAt: { gte: now } }] }, select: { id: true, title: true, status: true, dueAt: true, priority: true, task: { select: { id: true, taskKey: true, title: true } }, requester: { select: { id: true, displayName: true } } }, orderBy: { dueAt: 'asc' }, take: 5 }),
      this.prisma.approvalRequest.findMany({ where: { AND: [scope, { status: { in: ['APPROVED', 'REJECTED'] }, resolvedAt: { not: null } }] }, select: { requestedAt: true, resolvedAt: true }, orderBy: { resolvedAt: 'desc' }, take: 200 }),
      this.prisma.approvalRequest.groupBy({ by: ['departmentId'], where: { AND: [scope, open, { departmentId: { not: null } }] }, _count: true }),
    ]);
    const deps = await this.prisma.department.findMany({ where: { id: { in: perDepartment.map((d) => d.departmentId!) } }, select: { id: true, name: true, color: true } });
    const hours = done.map((d) => (d.resolvedAt!.getTime() - d.requestedAt.getTime()) / 3_600_000);
    return {
      metrics: {
        totalRequests,
        pendingRequests,
        awaitingMyApproval,
        approvedRequests,
        rejectedRequests,
        changesRequested,
        overdueApprovals,
        escalated,
        blocked,
        approvedToday,
        submittedByMe,
        averageTurnaroundHours: hours.length ? Math.round((hours.reduce((a, b) => a + b, 0) / hours.length) * 10) / 10 : 0,
      },
      recentRequests,
      upcomingDeadlines,
      departmentWisePending: deps.map((d) => ({ ...d, pendingCount: perDepartment.find((x) => x.departmentId === d.id)?._count || 0 })),
      permissions: await this.permissions(userId, workspaceId),
    };
  }

  async permissions(userId: string, workspaceId: string) {
    const keys = { viewAll: PermissionKey.APPROVAL_VIEW_ALL, viewDepartment: PermissionKey.APPROVAL_VIEW_DEPARTMENT, respond: PermissionKey.APPROVAL_DECIDE, bulk: PermissionKey.APPROVAL_BULK, delegate: PermissionKey.APPROVAL_DELEGATE, reassign: PermissionKey.APPROVAL_REASSIGN, escalate: PermissionKey.APPROVAL_ESCALATE, override: PermissionKey.APPROVAL_OVERRIDE, cancel: PermissionKey.APPROVAL_CANCEL, ruleCreate: PermissionKey.APPROVAL_RULE_CREATE, ruleEdit: PermissionKey.APPROVAL_RULE_EDIT, rulePublish: PermissionKey.APPROVAL_RULE_PUBLISH, ruleArchive: PermissionKey.APPROVAL_RULE_ARCHIVE, reports: PermissionKey.APPROVAL_REPORT_VIEW, reportExport: PermissionKey.APPROVAL_REPORT_EXPORT, audit: PermissionKey.APPROVAL_AUDIT_VIEW, manage: PermissionKey.APPROVAL_MANAGE, hierarchy: PermissionKey.ORG_HIERARCHY_MANAGE };
    return Object.fromEntries(await Promise.all(Object.entries(keys).map(async ([k, v]) => [k, await this.can(userId, v, workspaceId)]))) as Record<keyof typeof keys, boolean>;
  }

  async assertVisible(userId: string, requestId: string) {
    const peek = await this.prisma.approvalRequest.findUnique({ where: { id: requestId }, select: { workspaceId: true, module: true } });
    if (!peek) throw notFound();
    if (peek.module === 'IDEA') throw denied('USE_IDEA_REVIEW', 'Open the idea to review it.');
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_READ, { workspaceId: peek.workspaceId });
    const scope = await this.visible(userId, peek.workspaceId);
    // Same answer for "not there" and "not yours"
    if (!(await this.prisma.approvalRequest.count({ where: { AND: [scope, { id: requestId }] } }))) throw notFound();
    return peek;
  }

  async details(userId: string, requestId: string) {
    await this.assertVisible(userId, requestId);
    const r = await this.prisma.approvalRequest.findUniqueOrThrow({
      where: { id: requestId },
      include: {
        task: {
          include: {
            status: true,
            project: { select: { id: true, name: true, color: true } },
            department: { select: { id: true, name: true, color: true } },
            creator: PERSON,
            assignments: { include: { user: PERSON } },
            attachments: { where: { deletedAt: null } },
            checklists: { include: { items: { where: { isArchived: false }, orderBy: { sortOrder: 'asc' } } } },
            customValues: { include: { customField: { select: { id: true, name: true, fieldType: true } } } },
            proofSubmissions: { orderBy: { version: 'desc' }, include: { submittedBy: PERSON } },
            timeEntries: { where: { deletedAt: null }, orderBy: { startedAt: 'desc' }, take: 50, include: { user: PERSON } },
          },
        },
        requester: { select: { id: true, displayName: true, avatarUrl: true } },
        workflow: { select: { id: true, name: true, publishedVersion: true } },
        decisions: { include: { approver: PERSON }, orderBy: { decidedAt: 'desc' } },
        submissions: { include: { submittedBy: PERSON }, orderBy: { version: 'desc' } },
        comments: { include: { author: PERSON }, orderBy: { createdAt: 'asc' } },
        stages: { include: { approvers: { include: { user: PERSON }, orderBy: { assignedAt: 'asc' } } }, orderBy: { sequence: 'asc' } },
        auditLogs: { include: { actor: PERSON }, orderBy: { createdAt: 'desc' }, take: 300 },
        escalationLogs: { orderBy: { createdAt: 'desc' } },
        actionExecutions: { orderBy: { actionKey: 'asc' } },
      },
    });
    const { definition, ...rest } = r;
    const def = normalizeDefinition(definition);
    const p = await this.permissions(userId, r.workspaceId);
    const visibleTimeUsers = await resolveVisibleTimeUserIds(this.prisma, this.authz, userId, r.workspaceId);
    const all = p.viewAll || p.manage;
    const settings = await this.context.settings(r.workspaceId);
    const live = r.stages.filter((s) => s.submissionVersion === r.submissionVersion);
    const mine = live.find((s) => s.status === 'ACTIVE' && s.approvers.some((a) => a.userId === userId && a.status === 'PENDING' && !a.isExternal));
    const isReviewer = r.stages.some((s) => s.approvers.some((a) => a.userId === userId));
    const performer = r.requestedById === userId || r.performerIds.includes(userId);
    const showApprovers = all || isReviewer || settings.showApprovers;
    const open = OPEN.includes(r.status);
    const nodes = approvalSteps(compile(def));
    const originals = new Map((await this.prisma.user.findMany({ where: { id: { in: r.stages.flatMap((s) => s.approvers.map((a) => a.originalUserId)).filter(Boolean) as string[] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
    const hide = <T extends { approvers: any[] }>(s: T) => (showApprovers ? s.approvers.map((a) => ({ ...a, originalName: a.originalUserId ? originals.get(a.originalUserId) || null : null, sourceLabel: label(a.source) })) : []);
    const levels = nodes.map((n, i) => {
      const s = live.find((x) => x.nodeId === n.id);
      const cfg: any = s?.config || n.config || {};
      return {
        nodeId: n.id,
        stageId: s?.id || null,
        levelNumber: i + 1,
        name: n.name || cfg.name || `Level ${i + 1}`,
        mode: cfg.mode || 'ANY_ONE',
        minApprovals: cfg.minApprovals || null,
        status: s?.status || 'UPCOMING',
        activatedAt: s?.activatedAt || null,
        dueAt: s?.dueAt || null,
        completedAt: s?.completedAt || null,
        overdueAt: s?.overdueAt || null,
        escalatedAt: s?.escalatedAt || null,
        carriedOver: s?.carriedOver || false,
        blockedReason: s?.blockedReason || null,
        resolution: showApprovers ? s?.resolution || null : null,
        approvers: s ? hide(s) : [],
        expected: showApprovers ? (cfg.approvers || []).map((a: any) => TYPE_LABEL[a.type as keyof typeof TYPE_LABEL] || a.type) : [],
        reviewChecklist: cfg.reviewChecklist || [],
        requireComment: cfg.requireComment || settings.approveCommentRequired,
        requireProof: cfg.requireProof || false,
        allowDelegation: cfg.allowDelegation !== false && settings.allowDelegation,
        allowReassign: cfg.allowReassign !== false,
        allowEscalate: cfg.allowEscalate !== false,
      };
    });
    const scopedTask = rest.task
      ? {
          ...rest.task,
          timeEntries: (rest.task.timeEntries || []).filter(
            (te: any) =>
              te.approvalStatus !== 'REJECTED' &&
              (visibleTimeUsers === null || visibleTimeUsers.has(te.userId)),
          ),
        }
      : rest.task;
    const audit = all || isReviewer || p.audit;
    return {
      ...rest,
      task: scopedTask,
      displayStatus: displayStatus(r),
      rule: { name: r.workflow?.name || (r.auditLogs.find((l) => l.action === 'REQUEST_CREATED')?.notes || '').replace(/^Submitted under "|"$/g, '') || 'Manager approval', workflowId: r.workflowId, version: r.workflowVersion },
      requirements: def.requirements,
      levels,
      stages: r.stages.map((s) => ({ ...s, resolution: undefined, config: undefined, approvers: hide(s) })),
      workflowStages: levels,
      currentStageDefinition: levels.find((l) => l.status === 'ACTIVE') || null,
      eligibleApprovers: showApprovers ? live.filter((s) => s.status === 'ACTIVE').flatMap((s) => s.approvers.filter((a) => a.status === 'PENDING').map((a) => ({ ...a.user, role: label(a.source) }))) : [],
      submissions: r.submissions.map((s) => ({ ...s, snapshot: (s.snapshot as any)?.data || null, changed: this.context.changedParts((r.submissions.find((x) => x.version === s.version - 1)?.snapshot as any)?.parts, (s.snapshot as any)?.parts || {}, settings.materialFields) })),
      auditLogs: undefined,
      escalationLogs: audit ? r.escalationLogs : [],
      actionExecutions: audit ? r.actionExecutions : r.actionExecutions.filter((a) => a.status === 'FAILED').map((a) => ({ id: a.id, type: a.type, status: a.status, lastError: a.lastError })),
      timeline: r.auditLogs
        .filter((l) => audit || !['SELF_APPROVAL_EXCEPTION', 'ACTION_FAILED'].includes(l.action))
        .map((l) => ({ id: l.id, at: l.createdAt, action: l.action, text: ACTION_TEXT[l.action] || l.action, actor: showApprovers || l.actorId === userId || l.actorId === r.requestedById || !l.action.startsWith('DECISION') ? l.actor : { id: null, displayName: 'Reviewer' }, notes: showApprovers || !['LEVEL_ACTIVATED', 'REASSIGNED', 'APPROVERS_RESOLVED', 'BLOCKED'].includes(l.action) ? l.notes : null, level: l.stageIndex, toState: l.toState })),
      actions: {
        approve: Boolean(mine) && open,
        requestChanges: Boolean(mine) && open,
        reject: Boolean(mine) && open,
        requestProof: Boolean(mine) && open,
        comment: true,
        delegate: Boolean(mine) && open && p.delegate && settings.allowDelegation && (mine!.config as any)?.allowDelegation !== false,
        reassign: open && p.reassign && live.some((s) => ['ACTIVE', 'BLOCKED'].includes(s.status)),
        escalate: open && p.escalate && live.some((s) => s.status === 'ACTIVE'),
        override: open && p.override && def.overridable && !r.performerIds.includes(userId),
        cancel: ACTIVE_REQUEST.includes(r.status) && p.cancel,
        retryBlocked: open && p.reassign && live.some((s) => s.status === 'BLOCKED'),
        retryActions: p.manage && r.actionExecutions.some((a) => a.status === 'FAILED'),
        withdraw: r.requestedById === userId && settings.allowWithdrawal && ACTIVE_REQUEST.includes(r.status),
        resubmit: performer && r.status === 'CHANGES_REQUESTED',
        stageId: mine?.id || null,
      },
      bulkAllowed: def.allowBulk,
    };
  }

  /** The approval section of a task, for everybody who may open the task. */
  async forTask(userId: string, taskId: string) {
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { id: true, workspaceId: true, deletedAt: true, requiresApproval: true, approvalStatus: true, workCompletedAt: true, approvedAt: true, completedAt: true, approvalHold: true } });
    if (!task || task.deletedAt) throw notFound('TASK_NOT_FOUND', 'Task not found.');
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId: task.workspaceId });
    await this.assertTaskOpen(userId, taskId);
    const settings = await this.context.settings(task.workspaceId);
    const requests = await this.prisma.approvalRequest.findMany({ where: { taskId, module: { not: 'IDEA' } }, orderBy: { requestedAt: 'desc' }, take: 20, include: { workflow: { select: { name: true } }, requester: PERSON } });
    const live = requests.find((r) => ACTIVE_REQUEST.includes(r.status)) || requests[0] || null;
    const ctx = await this.context.load(taskId, this.prisma, settings.materialFields);
    const state = ctx ? await this.engine.completionState(ctx) : null;
    const selected = state?.selection?.definition || (state?.request?.definition ? normalizeDefinition(state.request.definition) : null);
    let preview: any = null;
    const read = await this.can(userId, PermissionKey.APPROVAL_READ, task.workspaceId);
    if (ctx && state?.required && !state.satisfied && selected && (!state.request || state.request.status === 'REJECTED')) {
      const performers = [...new Set([userId, ...ctx.assigneeIds])];
      const levels = [];
      for (const [i, n] of approvalSteps(compile(selected)).entries()) {
        const l: any = n.config || {};
        const res = await this.resolver.resolve(l.approvers || [], l.fallback, ctx, { performerIds: performers, independent: settings.independentReview && !(settings.allowSelfApproval && (selected.allowSelf || l.allowSelf)), allowDelegation: settings.allowDelegation, allowExternal: settings.allowExternalClient });
        levels.push({ nodeId: n.id, levelNumber: i + 1, name: n.name || l.name, mode: l.mode, conditional: Boolean(l.entryConditions), deadlineMinutes: l.deadlineMinutes || null, approvers: settings.showApprovers || read ? res.approvers.map((a) => ({ id: a.userId, displayName: a.name, reason: a.reason })) : [], blockedReason: res.blockedReason ? 'Nobody can approve this level at the moment.' : null });
      }
      preview = {
        ruleName: state.selection?.name || 'Approval',
        reason: state.selection?.reason || null,
        method: selected.method,
        requirements: selected.requirements,
        issues: [...this.engine.requirementIssues(selected, ctx, 'x'), ...(selected.requirements.subtasks && (await this.engine.openSubtasks(taskId)) ? [{ code: 'SUBTASKS_OPEN', message: 'Complete the subtasks.' }] : [])],
        levels,
      };
    }
    const details = live && live.engineVersion >= 2 && read ? await this.details(userId, live.id).catch(() => null) : null;
    return {
      enabled: settings.enabled,
      required: state?.required ?? false,
      satisfied: state?.satisfied ?? true,
      changed: state?.changed || [],
      hold: task.approvalHold,
      approvalStatus: task.approvalStatus,
      workCompletedAt: task.workCompletedAt,
      approvedAt: task.approvedAt,
      completedAt: task.completedAt,
      request: details || (live ? { id: live.id, status: live.status, displayStatus: displayStatus(live), checkpoint: live.checkpoint, submissionVersion: live.submissionVersion, dueAt: live.dueAt, ruleName: live.workflow?.name || null, levels: [], timeline: [], limited: true } : null),
      preview,
      history: requests.map((r) => ({ id: r.id, checkpoint: r.checkpoint, status: r.status, displayStatus: displayStatus(r), requestedAt: r.requestedAt, resolvedAt: r.resolvedAt, attempts: r.submissionVersion, ruleName: r.workflow?.name || null, requester: r.requester })),
    };
  }

  async auditTrail(userId: string, workspaceId: string, q: { requestId?: string; action?: string; actorId?: string; from?: string; to?: string; page?: number; limit?: number }) {
    await this.authz.assertPermission(userId, PermissionKey.APPROVAL_AUDIT_VIEW, { workspaceId });
    const page = Math.max(1, Number(q.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
    const where: Prisma.ApprovalAuditLogWhereInput = {
      workspaceId,
      ...(q.requestId ? { requestId: q.requestId } : {}),
      ...(q.action ? { action: { in: q.action.split(',') } } : {}),
      ...(q.actorId ? { actorId: q.actorId } : {}),
      ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.approvalAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit, skip: (page - 1) * limit, include: { actor: PERSON, request: { select: { id: true, title: true, task: { select: { id: true, taskKey: true, title: true } } } } } }),
      this.prisma.approvalAuditLog.count({ where }),
    ]);
    return { items: rows.map((r) => ({ ...r, text: ACTION_TEXT[r.action] || r.action, metadata: r.metadata ? JSON.parse(r.metadata) : null })), meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } };
  }
}

export function displayStatus(r: { status: string; blockedAt?: Date | null; escalatedAt?: Date | null; isOverdue?: boolean; dueAt?: Date | null; changeKind?: string | null }): string {
  if (OPEN.includes(r.status)) {
    if (r.blockedAt) return 'BLOCKED';
    if (r.isOverdue || (r.dueAt && r.dueAt < new Date())) return r.escalatedAt ? 'ESCALATED' : 'OVERDUE';
    if (r.escalatedAt) return 'ESCALATED';
    return r.status === 'IN_REVIEW' ? 'IN_PROGRESS' : 'PENDING';
  }
  if (r.status === 'CHANGES_REQUESTED' && r.changeKind === 'INVALIDATED') return 'INVALIDATED';
  return r.status;
}
const label = (source: string) => {
  const [a, b] = source.split(':');
  const t = TYPE_LABEL[(b || a) as keyof typeof TYPE_LABEL];
  if (b) return `${t || b} (fallback)`;
  return t || { DELEGATION: 'Delegate', REASSIGNED: 'Reassigned', ESCALATION: 'Escalation' }[a] || a;
};
export function startOfDay(tz: string, at = new Date()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(at);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value || 0);
  return new Date(at.getTime() - (((g('hour') % 24) * 60 + g('minute')) * 60 + g('second')) * 1000 - at.getMilliseconds());
}
