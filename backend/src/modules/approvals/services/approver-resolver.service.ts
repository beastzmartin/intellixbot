import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { ApproverRef, ApproverType, DEPARTMENT_APPROVERS } from '../engine/definition';
import { Db, TaskContext } from './approval-context.service';
import { resolvePrimaryDepartmentId } from '../../hr/hierarchy-graph.helper';

export interface ResolvedApprover {
  userId: string;
  name: string;
  source: string;
  reason: string;
  originalUserId?: string;
  delegationId?: string;
  isExternal?: boolean;
  clientId?: string;
}
export interface Excluded {
  userId: string | null;
  name: string;
  source: string;
  why: string;
}
export interface Resolution {
  approvers: ResolvedApprover[];
  excluded: Excluded[];
  fallbackUsed: string | null;
  blockedReason: string | null;
  steps: string[];
}
export interface ResolveOptions {
  performerIds: string[];
  /** Nobody who did the work may decide about it */
  independent: boolean;
  /** People who already approved an earlier level and must not decide this one */
  excludeIds?: string[];
  allowDelegation?: boolean;
  checkpoint?: string;
  allowExternal?: boolean;
  db?: Db;
}
interface Candidate {
  userId: string;
  source: string;
  reason: string;
  isExternal?: boolean;
  clientId?: string;
}

export const TYPE_LABEL: Record<ApproverType, string> = {
  TASK_CREATOR: 'Task creator',
  REPORTING_MANAGER: 'Reporting manager',
  MANAGERS_MANAGER: "Reporting manager's manager",
  SECONDARY_MANAGER: 'Secondary reporting manager',
  DEPARTMENT_HEAD: 'Department head',
  DEPARTMENT_MANAGER: 'Department manager',
  ASSISTANT_MANAGER: 'Assistant manager',
  TEAM_LEAD: 'Team lead',
  QUALITY_REVIEWER: 'Quality reviewer',
  BACKUP_APPROVER: 'Backup approver',
  DEPARTMENT_MEMBERS: 'Department member',
  PROJECT_OWNER: 'Project owner',
  PROJECT_MANAGER: 'Project manager',
  PROJECT_LEAD: 'Project lead',
  PROJECT_REVIEWER: 'Project reviewer',
  PROJECT_APPROVER: 'Project approver',
  WORKSPACE_OWNER: 'Workspace owner',
  WORKSPACE_ADMIN: 'Workspace admin',
  MEMBER: 'Named member',
  ROLE: 'Role',
  EXTERNAL_CLIENT: 'Client reviewer',
};
const DEPT_ROLE: Partial<Record<ApproverType, string>> = {
  DEPARTMENT_HEAD: 'HEAD',
  DEPARTMENT_MANAGER: 'MANAGER',
  ASSISTANT_MANAGER: 'ASSISTANT_MANAGER',
  TEAM_LEAD: 'TEAM_LEAD',
  QUALITY_REVIEWER: 'QUALITY_REVIEWER',
  BACKUP_APPROVER: 'BACKUP_APPROVER',
};
const PROJECT_ROLE: Partial<Record<ApproverType, string[]>> = {
  PROJECT_MANAGER: ['MANAGER'],
  PROJECT_LEAD: ['LEAD'],
  PROJECT_REVIEWER: ['REVIEWER'],
  PROJECT_APPROVER: ['DEFAULT_APPROVER'],
};

/** Turns "department head" and the like into real, eligible members — always on the server, always explained. */
@Injectable()
export class ApproverResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
  ) {}

  /** The reporting line of a person. The employee record wins over the membership, as in the people directory. */
  async managerOf(workspaceId: string, userId: string, db: Db = this.prisma): Promise<string | null> {
    const [e, m] = await Promise.all([
      db.employee.findUnique({
        where: { workspaceId_userId: { workspaceId, userId } },
        select: {
          reportingManagerId: true,
          deletedAt: true,
          primaryManagerEmployee: { select: { userId: true, deletedAt: true } },
        },
      }),
      db.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } }, select: { reportingManagerId: true } }),
    ]);
    const hrmsPrimaryUserId = !e?.primaryManagerEmployee?.deletedAt ? e?.primaryManagerEmployee?.userId : null;
    return (!e?.deletedAt && (e?.reportingManagerId || hrmsPrimaryUserId)) || m?.reportingManagerId || null;
  }

  private async departmentsFor(ref: ApproverRef, ctx: TaskContext, db: Db): Promise<string[]> {
    const primaryOf = async (userId: string | null) => {
      if (!userId) return [];
      const deptId = await resolvePrimaryDepartmentId(db, ctx.workspaceId, userId);
      return deptId ? [deptId] : [];
    };
    const all = ref.spread === 'ALL';
    let ids: string[];
    switch (ref.departmentSource) {
      case 'SELECTED':
        return ref.departmentIds || [];
      case 'ASSIGNEE': {
        const people = all ? ctx.assigneeIds : ctx.assigneeIds.filter((id) => id === ctx.primaryAssigneeId);
        ids = (await Promise.all(people.map(primaryOf))).flat();
        break;
      }
      case 'CREATOR':
        ids = await primaryOf(ctx.creatorId);
        break;
      case 'PROJECT':
        ids = ctx.projectId ? (await db.projectDepartment.findMany({ where: { projectId: ctx.projectId }, select: { departmentId: true } })).map((d) => d.departmentId) : [];
        break;
      default:
        ids = ctx.departmentIds;
    }
    ids = [...new Set(ids)];
    return all ? ids : ids.slice(0, 1);
  }

  private async candidates(ref: ApproverRef, ctx: TaskContext, db: Db): Promise<{ found: Candidate[]; note?: string }> {
    const { workspaceId } = ctx;
    const label = TYPE_LABEL[ref.type] || ref.type;
    const one = (userId: string | null | undefined, reason = label): { found: Candidate[]; note?: string } =>
      userId ? { found: [{ userId, source: ref.type, reason }] } : { found: [], note: `${label}: nobody is set.` };
    const people = ref.spread === 'ALL' ? ctx.assigneeIds : [ctx.primaryAssigneeId || ctx.creatorId].filter(Boolean) as string[];

    if (DEPARTMENT_APPROVERS.includes(ref.type)) {
      const ids = await this.departmentsFor(ref, ctx, db);
      // A team lead may also be set on the person
      const lead =
        ref.type === 'TEAM_LEAD' && people.length
          ? (await db.employeeReportingRelationship.findMany({ where: { workspaceId, userId: { in: people }, type: 'TEAM_LEAD' } })).map((r) => ({ userId: r.managerUserId, source: ref.type, reason: 'Team lead of the assignee' }))
          : [];
      if (!ids.length) return lead.length ? { found: lead } : { found: [], note: `${label}: no department applies.` };
      const rows = await db.department.findMany({
        where: { id: { in: ids }, workspaceId, deletedAt: null, status: 'ACTIVE' },
        include: { roleAssignments: { orderBy: { sortOrder: 'asc' } }, members: { select: { userId: true, departmentRole: true } } },
      });
      const found: Candidate[] = [];
      for (const d of rows) {
        const push = (userId: string) => found.push({ userId, source: ref.type, reason: `${label} of ${d.name}` });
        if (ref.type === 'DEPARTMENT_MEMBERS') {
          d.members.forEach((m) => push(m.userId));
          continue;
        }
        const role = DEPT_ROLE[ref.type]!;
        const set = d.roleAssignments.filter((r) => r.role === role).map((r) => r.userId);
        if (!set.length && (role === 'HEAD' || role === 'MANAGER')) {
          // Set by an earlier release or an import
          if (d.managerId && !d.roleAssignments.some((r) => ['HEAD', 'MANAGER'].includes(r.role))) set.push(d.managerId);
        }
        set.forEach(push);
      }
      found.push(...lead);
      const missing = ids.length - rows.length;
      return found.length ? { found } : { found: [], note: missing ? `${label}: the department is archived or inactive.` : `${label}: nobody holds this position.` };
    }

    switch (ref.type) {
      case 'TASK_CREATOR':
        return one(ctx.creatorId);
      case 'REPORTING_MANAGER':
      case 'MANAGERS_MANAGER':
      case 'SECONDARY_MANAGER': {
        const found: Candidate[] = [];
        for (const p of people) {
          let id: string | null = null;
          if (ref.type === 'SECONDARY_MANAGER') {
            id = (await db.employeeReportingRelationship.findUnique({ where: { workspaceId_userId_type: { workspaceId, userId: p, type: 'SECONDARY_MANAGER' } } }))?.managerUserId || null;
            if (!id) {
              const emp = await db.employee.findUnique({
                where: { workspaceId_userId: { workspaceId, userId: p } },
                select: { deletedAt: true, secondaryManagerEmployee: { select: { userId: true, deletedAt: true } } },
              });
              if (!emp?.deletedAt && !emp?.secondaryManagerEmployee?.deletedAt) {
                id = emp?.secondaryManagerEmployee?.userId || null;
              }
            }
          } else {
            id = await this.managerOf(workspaceId, p, db);
            if (id && ref.type === 'MANAGERS_MANAGER') id = await this.managerOf(workspaceId, id, db);
          }
          if (id) found.push({ userId: id, source: ref.type, reason: `${label} of the assignee` });
        }
        return found.length ? { found } : { found: [], note: `${label}: none is assigned.` };
      }
      case 'PROJECT_OWNER': {
        const p = ctx.projectId ? await db.project.findFirst({ where: { id: ctx.projectId, workspaceId }, select: { ownerId: true, name: true } }) : null;
        return one(p?.ownerId, p ? `Owner of ${p.name}` : label);
      }
      case 'PROJECT_MANAGER':
      case 'PROJECT_LEAD':
      case 'PROJECT_REVIEWER':
      case 'PROJECT_APPROVER': {
        if (!ctx.projectId) return { found: [], note: `${label}: the task has no project.` };
        const p = await db.project.findFirst({ where: { id: ctx.projectId, workspaceId, deletedAt: null }, include: { roleAssignments: { orderBy: { sortOrder: 'asc' } }, members: { select: { userId: true, role: true } } } });
        if (!p) return { found: [], note: `${label}: the project is not available.` };
        let ids = p.roleAssignments.filter((r) => PROJECT_ROLE[ref.type]!.includes(r.role)).map((r) => r.userId);
        if (!ids.length && ref.type === 'PROJECT_MANAGER') ids = p.members.filter((m) => m.role === 'MANAGER').map((m) => m.userId);
        if (!ids.length && ref.type === 'PROJECT_LEAD') ids = p.members.filter((m) => m.role === 'TEAM_LEAD').map((m) => m.userId);
        return ids.length ? { found: ids.map((userId) => ({ userId, source: ref.type, reason: `${label} of ${p.name}` })) } : { found: [], note: `${label}: nobody is set on the project.` };
      }
      case 'WORKSPACE_OWNER': {
        const ws = await db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } });
        return one(ws?.ownerId);
      }
      case 'WORKSPACE_ADMIN': {
        const rows = await db.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE', role: { key: 'ADMIN' } }, select: { userId: true } });
        return rows.length ? { found: rows.map((r) => ({ userId: r.userId, source: ref.type, reason: label })) } : { found: [], note: `${label}: the workspace has none.` };
      }
      case 'ROLE': {
        const rows = await db.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE', role: { key: { in: ref.roleKeys || [] } } }, include: { role: { select: { name: true } } }, take: 50 });
        return rows.length ? { found: rows.map((r) => ({ userId: r.userId, source: ref.type, reason: `Holds the role ${r.role.name}` })) } : { found: [], note: `${label}: nobody holds it.` };
      }
      case 'MEMBER':
        return { found: (ref.userIds || []).map((userId) => ({ userId, source: ref.type, reason: label })) };
      case 'EXTERNAL_CLIENT': {
        if (!ctx.projectId) return { found: [], note: `${label}: the task has no project.` };
        const rows = await db.projectClient.findMany({
          where: {
            workspaceId,
            projectId: ctx.projectId,
            status: 'ACTIVE',
            userId: { not: null },
            project: { clientPortalEnabled: true },
            ...(ref.clientIds?.length ? { clientId: { in: ref.clientIds } } : { projectRole: 'CLIENT_APPROVER' }),
          },
        });
        return rows.length
          ? { found: rows.map((r) => ({ userId: r.userId!, source: ref.type, reason: 'Client approver of the project', isExternal: true, clientId: r.clientId })) }
          : { found: [], note: `${label}: the project has no active client approver.` };
      }
    }
    return { found: [], note: `${label}: cannot be resolved.` };
  }

  /** Follows temporary delegation. A delegate who may not decide is ignored, so the approval stays where it was. */
  private async delegate(c: Candidate, ctx: TaskContext, o: ResolveOptions, db: Db): Promise<Candidate & { originalUserId?: string; delegationId?: string }> {
    if (c.isExternal || o.allowDelegation === false) return c;
    let current = c.userId;
    let delegationId: string | undefined;
    const seen = new Set([current]);
    const now = new Date();
    for (let i = 0; i < 5; i++) {
      const rows = await db.approvalDelegation.findMany({
        where: { workspaceId: ctx.workspaceId, primaryUserId: current, isActive: true, startDate: { lte: now }, endDate: { gt: now } },
        orderBy: { createdAt: 'desc' },
      });
      const d = rows.find(
        (r) =>
          (!r.departmentIds.length || r.departmentIds.some((x) => ctx.departmentIds.includes(x))) &&
          (!r.projectIds.length || (ctx.projectId && r.projectIds.includes(ctx.projectId))) &&
          (!r.approvalTypes.length || r.approvalTypes.includes(o.checkpoint || 'COMPLETION')),
      );
      if (!d || seen.has(d.backupUserId)) break;
      if (await this.problem(d.backupUserId, ctx, o, db)) break;
      seen.add(d.backupUserId);
      current = d.backupUserId;
      delegationId = d.id;
    }
    if (current === c.userId) return c;
    return { ...c, userId: current, originalUserId: c.userId, delegationId, reason: `${c.reason}, delegated` };
  }

  /** Why this person may not decide, or null. */
  async problem(userId: string, ctx: Pick<TaskContext, 'workspaceId' | 'projectId'>, o: ResolveOptions, db: Db = this.prisma, external = false): Promise<string | null> {
    if (o.independent && o.performerIds.includes(userId)) return 'did the work that is being reviewed';
    if (o.excludeIds?.includes(userId)) return 'already approved an earlier level and this level needs somebody else';
    const user = await db.user.findUnique({ where: { id: userId }, select: { status: true, deletedAt: true } });
    if (!user || user.deletedAt || user.status !== 'ACTIVE') return 'the account is not active';
    if (external) {
      if (!o.allowExternal) return 'client approval is turned off for this workspace';
      const pc = await db.projectClient.findFirst({ where: { workspaceId: ctx.workspaceId, projectId: ctx.projectId || '', userId, status: 'ACTIVE' } });
      return pc ? null : 'has no client access to this project';
    }
    const m = await db.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: ctx.workspaceId, userId } },
      select: { status: true, expiresAt: true, memberType: true, employee: { select: { status: true, deletedAt: true } } },
    });
    if (!m || m.status !== 'ACTIVE' || (m.expiresAt && m.expiresAt < new Date())) return 'is not an active member of the workspace';
    if (['GUEST', 'EXTERNAL_CLIENT'].includes(m.memberType)) return 'is a guest';
    if (m.employee && !m.employee.deletedAt && ['SUSPENDED', 'DEACTIVATED', 'TERMINATED'].includes(m.employee.status)) return 'is not employed at the moment';
    if (!(await this.authz.can(userId, PermissionKey.APPROVAL_DECIDE, { workspaceId: ctx.workspaceId }))) return 'has no permission to decide approvals';
    return null;
  }

  private async resolveRefs(refs: ApproverRef[], ctx: TaskContext, o: ResolveOptions, db: Db, prefix = '') {
    const approvers: ResolvedApprover[] = [];
    const excluded: Excluded[] = [];
    const steps: string[] = [];
    for (const ref of refs) {
      const { found, note } = await this.candidates(ref, ctx, db);
      if (note) steps.push(note);
      for (const c of found) {
        const why = await this.problem(c.userId, ctx, o, db, c.isExternal);
        if (why && !why.startsWith('did the work')) {
          // Somebody who cannot act may still have handed the approval over
          const d = await this.delegate(c, ctx, o, db);
          if (d.userId === c.userId) {
            excluded.push({ userId: c.userId, name: '', source: prefix + c.source, why });
            continue;
          }
          approvers.push({ ...d, name: '', source: prefix + c.source });
          continue;
        }
        if (why) {
          excluded.push({ userId: c.userId, name: '', source: prefix + c.source, why });
          continue;
        }
        const d = await this.delegate(c, ctx, o, db);
        approvers.push({ ...d, name: '', source: prefix + c.source });
      }
    }
    const unique = new Map<string, ResolvedApprover>();
    for (const a of approvers) if (!unique.has(a.userId)) unique.set(a.userId, a);
    return { approvers: [...unique.values()], excluded, steps };
  }

  /** Approvers of a level, with its ordered fallbacks. Every fallback is checked like everybody else. */
  async resolve(refs: ApproverRef[], fallback: ApproverRef[] | undefined, ctx: TaskContext, o: ResolveOptions): Promise<Resolution> {
    const db = o.db || this.prisma;
    const first = await this.resolveRefs(refs, ctx, o, db);
    let { approvers } = first;
    const excluded = first.excluded;
    const steps = first.steps;
    let fallbackUsed: string | null = null;
    if (!approvers.length) {
      for (const f of (fallback || []).slice(0, 8)) {
        const r = await this.resolveRefs([f], ctx, o, db, 'FALLBACK:');
        excluded.push(...r.excluded);
        steps.push(...r.steps);
        if (r.approvers.length) {
          approvers = r.approvers;
          fallbackUsed = f.type;
          steps.push(`Fallback used: ${TYPE_LABEL[f.type]}.`);
          break;
        }
      }
    }
    const ids = [...new Set([...approvers.map((a) => a.userId), ...approvers.map((a) => a.originalUserId), ...excluded.map((e) => e.userId)].filter(Boolean))] as string[];
    const names = new Map((ids.length ? await db.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } }) : []).map((u) => [u.id, u.displayName || 'Member']));
    for (const a of approvers) a.name = names.get(a.userId) || 'Member';
    for (const e of excluded) e.name = names.get(e.userId || '') || 'Somebody';
    return {
      approvers,
      excluded,
      steps,
      fallbackUsed,
      blockedReason: approvers.length
        ? null
        : excluded.length
          ? `Nobody can approve this level: ${excluded.map((e) => `${e.name} ${e.why}`).join('; ')}.`
          : `Nobody can approve this level. ${steps.join(' ')}`.trim(),
    };
  }

  /** Administrators who can unblock a request. */
  async administrators(workspaceId: string, db: Db = this.prisma): Promise<string[]> {
    const [ws, admins] = await Promise.all([
      db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
      db.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE', role: { key: { in: ['OWNER', 'ADMIN'] } } }, select: { userId: true } }),
    ]);
    return [...new Set([ws?.ownerId, ...admins.map((a) => a.userId)].filter(Boolean) as string[])];
  }
}
