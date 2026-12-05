import { Injectable, Optional, Inject, forwardRef } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { bad, notFound, Tx } from '../services/approval-support';
import {
  MAX_HIERARCHY_DEPTH,
  HIERARCHY_FIELD_INVENTORY,
  acquireHierarchyLock,
  assertValidReportingMutations,
  generateHierarchyConsistencyReport,
  resolveAncestorChainUserIds,
  resolvePrimaryDepartmentId,
} from '../../hr/hierarchy-graph.helper';
import {
  assertUserInVisibleScope,
  resolveVisibleEmployeeUserIds,
} from '../../hr/services/employee-scope.helper';

export const DEPARTMENT_ROLES = ['HEAD', 'MANAGER', 'ASSISTANT_MANAGER', 'TEAM_LEAD', 'QUALITY_REVIEWER', 'BACKUP_APPROVER'] as const;
export const PROJECT_ROLES = ['MANAGER', 'LEAD', 'REVIEWER', 'DEFAULT_APPROVER', 'CLIENT_APPROVER'] as const;
/** What a department may open to its positions. Never workspace administration. */
export const DEPARTMENT_PERMISSIONS: string[] = [PermissionKey.APPROVAL_VIEW_DEPARTMENT];
const PERSON = { select: { id: true, displayName: true, avatarUrl: true } };
type Roles = Record<string, string[]>;

/** Positions and reporting lines. They describe the organization; they never change anybody's workspace role. */
@Injectable()
export class HierarchyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projects?: ProjectAccessService,
  ) {}

  private lock(tx: Tx, workspaceId: string) {
    return acquireHierarchyLock(tx, workspaceId);
  }

  /** Nobody reports to themselves, directly or through others (across primary, secondary, and team-lead edges). */
  async assertNoReportingCycle(
    workspaceId: string,
    userId: string,
    managerId: string | null | undefined,
    db: Tx | PrismaService = this.prisma,
    extraProposals?: Array<{ secondaryManagerId?: string | null; teamLeadId?: string | null; employeeId?: string | null; primaryManagerEmployeeId?: string | null; secondaryManagerEmployeeId?: string | null }>,
  ) {
    const firstExtra = extraProposals?.[0];
    if (
      managerId === undefined &&
      firstExtra?.secondaryManagerId === undefined &&
      firstExtra?.teamLeadId === undefined &&
      firstExtra?.primaryManagerEmployeeId === undefined &&
      firstExtra?.secondaryManagerEmployeeId === undefined
    ) {
      return;
    }
    await assertValidReportingMutations(db, workspaceId, [
      {
        userId,
        reportingManagerId: managerId,
        ...(firstExtra || {}),
      },
    ]);
  }

  /** Invalidates permission & security-context caches across the member and all upstream reporting ancestors. */
  async invalidateHierarchyCaches(workspaceId: string, seedUserIds: string[], actorId?: string): Promise<void> {
    const affected = await resolveAncestorChainUserIds(this.prisma, workspaceId, seedUserIds);
    for (const uid of affected) {
      await this.authz.invalidateAndNotify?.(workspaceId, uid, actorId, 'HIERARCHY_UPDATED', true);
    }
  }

  /** Read-only consistency check highlighting contradictions, self/cycle links, inactive refs, and ambiguous depts. */
  async getConsistencyReport(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId });
    const report = await generateHierarchyConsistencyReport(this.prisma, workspaceId);
    return {
      inventory: HIERARCHY_FIELD_INVENTORY,
      report,
    };
  }

  private async activeMembers(db: Tx | PrismaService, workspaceId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return;
    const n = await db.workspaceMembership.count({ where: { workspaceId, userId: { in: unique }, status: 'ACTIVE', memberType: { notIn: ['GUEST', 'EXTERNAL_CLIENT'] } } });
    if (n !== unique.length) throw bad('MEMBER_NOT_ACTIVE', 'Only active members of this workspace can hold a position.');
  }

  private async publishedRule(db: Tx | PrismaService, workspaceId: string, id: string | null | undefined) {
    if (id && !(await db.approvalWorkflow.count({ where: { id, workspaceId, archivedAt: null, publishedVersion: { not: null } } }))) throw bad('RULE_NOT_PUBLISHED', 'Choose a published approval rule.');
  }

  private rolesOf(rows: Array<{ role: string; user: any }>, keys: readonly string[]) {
    return Object.fromEntries(keys.map((k) => [k, rows.filter((r) => r.role === k).map((r) => r.user)]));
  }

  // ---------------------------------------------------------------- departments

  private async department(id: string) {
    const d = await this.prisma.department.findUnique({ where: { id }, include: { roleAssignments: { include: { user: PERSON }, orderBy: { sortOrder: 'asc' } }, parentDepartment: { select: { id: true, name: true } }, childDepartments: { where: { deletedAt: null }, select: { id: true, name: true, status: true } }, members: { include: { user: PERSON } } } });
    if (!d || d.deletedAt) throw notFound('DEPARTMENT_NOT_FOUND', 'Department not found.');
    return d;
  }

  async getDepartment(userId: string, id: string) {
    const d = await this.department(id);
    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId: d.workspaceId });
    const rule = d.defaultApprovalWorkflowId ? await this.prisma.approvalWorkflow.findUnique({ where: { id: d.defaultApprovalWorkflowId }, select: { id: true, name: true } }) : null;
    return {
      id: d.id,
      name: d.name,
      status: d.status,
      parent: d.parentDepartment,
      children: d.childDepartments,
      roles: this.rolesOf(d.roleAssignments, DEPARTMENT_ROLES),
      members: d.members.map((m) => m.user),
      defaultApprovalWorkflowId: d.defaultApprovalWorkflowId,
      defaultApprovalRule: rule,
      rolePermissions: d.rolePermissions || {},
      availablePermissions: DEPARTMENT_PERMISSIONS,
      canManage: await this.authz.can(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId: d.workspaceId }),
    };
  }

  async saveDepartment(userId: string, id: string, dto: { roles?: Roles; defaultApprovalWorkflowId?: string | null; rolePermissions?: Roles }) {
    const d = await this.department(id);
    const { workspaceId } = d;
    await this.authz.assertPermission(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId });
    for (const [role, keys] of Object.entries(dto.rolePermissions || {}))
      if (!DEPARTMENT_ROLES.includes(role as any) || !Array.isArray(keys) || keys.some((k) => !DEPARTMENT_PERMISSIONS.includes(k))) throw bad('INVALID_PERMISSION', 'A department cannot give this permission.');
    for (const role of Object.keys(dto.roles || {})) if (!DEPARTMENT_ROLES.includes(role as any)) throw bad('INVALID_ROLE', 'Unknown position.');
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await this.publishedRule(tx, workspaceId, dto.defaultApprovalWorkflowId);
      if (dto.roles) {
        await this.activeMembers(tx, workspaceId, Object.values(dto.roles).flat());
        for (const [role, ids] of Object.entries(dto.roles)) {
          const unique = [...new Set(ids)];
          await tx.departmentRoleAssignment.deleteMany({ where: { departmentId: id, role, userId: { notIn: unique } } });
          for (const [i, u] of unique.entries())
            await tx.departmentRoleAssignment.upsert({ where: { departmentId_userId_role: { departmentId: id, userId: u, role } }, create: { workspaceId, departmentId: id, userId: u, role, sortOrder: i, assignedById: userId }, update: { sortOrder: i } });
          // Whoever holds a position belongs to the department
          for (const u of unique)
            await tx.departmentMember.upsert({ where: { departmentId_userId: { departmentId: id, userId: u } }, create: { departmentId: id, userId: u, addedBy: userId, departmentRole: role === 'HEAD' || role === 'MANAGER' ? role : 'MEMBER' }, update: {} });
        }
        // The earlier manager field and member roles show the same people
        if (dto.roles.HEAD || dto.roles.MANAGER) {
          const now = await tx.departmentRoleAssignment.findMany({ where: { departmentId: id, role: { in: ['HEAD', 'MANAGER'] } }, orderBy: [{ role: 'asc' }, { sortOrder: 'asc' }] });
          await tx.department.update({ where: { id }, data: { managerId: now[0]?.userId || null } });
          await tx.departmentMember.updateMany({ where: { departmentId: id, departmentRole: { in: ['HEAD', 'MANAGER'] }, userId: { notIn: now.map((n) => n.userId) } }, data: { departmentRole: 'MEMBER' } });
          for (const role of ['MANAGER', 'HEAD']) await tx.departmentMember.updateMany({ where: { departmentId: id, userId: { in: now.filter((n) => n.role === role).map((n) => n.userId) } }, data: { departmentRole: role } });
        }
      }
      await tx.department.update({
        where: { id },
        data: {
          ...(dto.defaultApprovalWorkflowId !== undefined ? { defaultApprovalWorkflowId: dto.defaultApprovalWorkflowId || null } : {}),
          ...(dto.rolePermissions ? { rolePermissions: dto.rolePermissions as Prisma.InputJsonValue } : {}),
        },
      });
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'department.structure.updated', resourceType: 'department', resourceId: id, metadata: { roles: dto.roles, defaultApprovalWorkflowId: dto.defaultApprovalWorkflowId } });
    await this.authz.invalidateAndNotify?.(workspaceId, undefined, userId, 'DEPARTMENT_UPDATED', true);
    return this.getDepartment(userId, id);
  }

  // ---------------------------------------------------------------- people

  async getPerson(userId: string, workspaceId: string, memberId: string) {
    if (userId !== memberId) {
      await this.authz.assertPermission(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
      const scope =
        typeof (this.authz as any).getEffectiveScope === 'function'
          ? await this.authz.getEffectiveScope(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId })
          : PermissionScope.NO_ACCESS;
      const visibleUserIds = await resolveVisibleEmployeeUserIds(
        this.prisma,
        userId,
        workspaceId,
        scope,
      );
      assertUserInVisibleScope(
        visibleUserIds,
        memberId,
        'You cannot view hierarchy profiles outside your authorized reporting or department scope.',
      );
    } else {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    }
    const m = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: memberId } }, include: { employee: true, role: { select: { name: true } }, user: PERSON } });
    if (!m) throw notFound('MEMBER_NOT_FOUND', 'Member not found.');
    const managerId = (!m.employee?.deletedAt && m.employee?.reportingManagerId) || m.reportingManagerId;
    const [links, depts, positions, projectRoles, delegations, reports, pending] = await Promise.all([
      this.prisma.employeeReportingRelationship.findMany({ where: { workspaceId, userId: memberId }, include: { manager: PERSON } }),
      this.prisma.departmentMember.findMany({ where: { userId: memberId, department: { workspaceId, deletedAt: null } }, include: { department: { select: { id: true, name: true, color: true } } } }),
      this.prisma.departmentRoleAssignment.findMany({ where: { workspaceId, userId: memberId }, include: { department: { select: { id: true, name: true } } } }),
      this.prisma.projectRoleAssignment.findMany({ where: { workspaceId, userId: memberId }, include: { project: { select: { id: true, name: true } } } }),
      this.prisma.approvalDelegation.findMany({ where: { workspaceId, primaryUserId: memberId, isActive: true, endDate: { gt: new Date() } }, include: { backupUser: PERSON } }),
      this.prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE', OR: [{ reportingManagerId: memberId }, { employee: { reportingManagerId: memberId, deletedAt: null } }] }, include: { user: PERSON }, take: 100 }),
      this.prisma.approvalStageApprover.count({ where: { workspaceId, userId: memberId, status: 'PENDING', stage: { status: 'ACTIVE' } } }),
    ]);
    const chain: any[] = [];
    const seen = new Set([memberId]);
    let chainTruncated = false;
    let truncationReason: string | null = null;
    for (let at: string | null | undefined = managerId; at; ) {
      if (seen.has(at)) {
        chainTruncated = true;
        truncationReason = 'CIRCULAR_REPORTING_DETECTED';
        break;
      }
      if (chain.length >= MAX_HIERARCHY_DEPTH) {
        chainTruncated = true;
        truncationReason = 'MAX_HIERARCHY_DEPTH_REACHED';
        break;
      }
      seen.add(at);
      const x: any = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: at } }, include: { user: PERSON, employee: { select: { reportingManagerId: true, deletedAt: true } } } });
      if (!x) break;
      chain.push({ ...x.user, designation: x.designation });
      at = (!x.employee?.deletedAt && x.employee?.reportingManagerId) || x.reportingManagerId;
    }
    const primaryDeptId = await resolvePrimaryDepartmentId(this.prisma, workspaceId, memberId);
    const of = (t: string) => links.find((l) => l.type === t)?.manager || null;
    return {
      user: m.user,
      workspaceRole: m.role.name,
      designation: m.designation || m.employee?.designation || null,
      employmentStatus: m.employee?.status || m.status,
      primaryDepartment: primaryDeptId ? depts.find((d) => d.departmentId === primaryDeptId)?.department || null : null,
      additionalDepartments: depts.filter((d) => d.departmentId !== primaryDeptId).map((d) => d.department),
      reportingManager: chain[0] || null,
      secondaryManager: of('SECONDARY_MANAGER'),
      teamLead: of('TEAM_LEAD'),
      chain,
      chainTruncated,
      truncationReason,
      directReports: reports.map((r) => ({ ...r.user, designation: r.designation })),
      positions: positions.map((p) => ({ role: p.role, department: p.department })),
      projectRoles: projectRoles.map((p) => ({ role: p.role, project: p.project })),
      delegations: delegations.map((d) => ({ id: d.id, to: d.backupUser, startDate: d.startDate, endDate: d.endDate, reason: d.reason })),
      pendingApprovals: pending,
      canManage: await this.authz.can(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId }),
    };
  }

  async savePerson(userId: string, workspaceId: string, memberId: string, dto: { reportingManagerId?: string | null; secondaryManagerId?: string | null; teamLeadId?: string | null; designation?: string | null; primaryDepartmentId?: string | null; additionalDepartmentIds?: string[] }) {
    await this.authz.assertPermission(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId });
    let preAffectedSeeds: string[] = [];
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      const m = await tx.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId: memberId } } });
      if (!m) throw notFound('MEMBER_NOT_FOUND', 'Member not found.');
      const existingRels = await tx.employeeReportingRelationship.findMany({ where: { workspaceId, userId: memberId }, select: { managerUserId: true } });
      preAffectedSeeds = await resolveAncestorChainUserIds(tx, workspaceId, [
        memberId,
        m.reportingManagerId || '',
        ...existingRels.map((r) => r.managerUserId),
      ].filter(Boolean));
      await assertValidReportingMutations(tx, workspaceId, [
        {
          userId: memberId,
          reportingManagerId: dto.reportingManagerId,
          secondaryManagerId: dto.secondaryManagerId,
          teamLeadId: dto.teamLeadId,
        },
      ]);
      const depts = [...new Set([dto.primaryDepartmentId, ...(dto.additionalDepartmentIds || [])].filter(Boolean) as string[])];
      if (depts.length && (await tx.department.count({ where: { workspaceId, id: { in: depts }, deletedAt: null, status: 'ACTIVE' } })) !== depts.length) throw bad('DEPARTMENT_NOT_ACTIVE', 'Choose active departments of this workspace.');
      let primaryMgrEmpId: string | null | undefined = undefined;
      if (dto.reportingManagerId !== undefined) {
        if (!dto.reportingManagerId) {
          primaryMgrEmpId = null;
        } else {
          const mgrEmp = await tx.employee.findFirst({ where: { workspaceId, userId: dto.reportingManagerId, deletedAt: null }, select: { id: true } });
          primaryMgrEmpId = mgrEmp?.id ?? null;
        }
      }
      let secondaryMgrEmpId: string | null | undefined = undefined;
      if (dto.secondaryManagerId !== undefined) {
        if (!dto.secondaryManagerId) {
          secondaryMgrEmpId = null;
        } else {
          const secEmp = await tx.employee.findFirst({ where: { workspaceId, userId: dto.secondaryManagerId, deletedAt: null }, select: { id: true } });
          secondaryMgrEmpId = secEmp?.id ?? null;
        }
      }
      const data = {
        ...(dto.reportingManagerId !== undefined ? { reportingManagerId: dto.reportingManagerId || null } : {}),
        ...(dto.designation !== undefined ? { designation: dto.designation?.trim() || null } : {}),
        ...(dto.primaryDepartmentId !== undefined ? { departmentId: dto.primaryDepartmentId || null } : {}),
      };
      await tx.workspaceMembership.update({ where: { id: m.id }, data });
      await tx.employee.updateMany({
        where: { workspaceId, userId: memberId },
        data: {
          ...data,
          ...(primaryMgrEmpId !== undefined ? { primaryManagerEmployeeId: primaryMgrEmpId } : {}),
          ...(secondaryMgrEmpId !== undefined ? { secondaryManagerEmployeeId: secondaryMgrEmpId } : {}),
        },
      });
      for (const [type, value] of [['SECONDARY_MANAGER', dto.secondaryManagerId], ['TEAM_LEAD', dto.teamLeadId]] as const) {
        if (value === undefined) continue;
        if (!value) await tx.employeeReportingRelationship.deleteMany({ where: { workspaceId, userId: memberId, type } });
        else await tx.employeeReportingRelationship.upsert({ where: { workspaceId_userId_type: { workspaceId, userId: memberId, type } }, create: { workspaceId, userId: memberId, type, managerUserId: value, createdById: userId }, update: { managerUserId: value } });
      }
      if (dto.primaryDepartmentId || dto.additionalDepartmentIds) {
        for (const id of depts) await tx.departmentMember.upsert({ where: { departmentId_userId: { departmentId: id, userId: memberId } }, create: { departmentId: id, userId: memberId, addedBy: userId }, update: {} });
        if (dto.additionalDepartmentIds) {
          const keep = [...depts, m.departmentId && dto.primaryDepartmentId === undefined ? m.departmentId : ''].filter(Boolean) as string[];
          const held = (await tx.departmentRoleAssignment.findMany({ where: { workspaceId, userId: memberId }, select: { departmentId: true } })).map((h) => h.departmentId);
          await tx.departmentMember.deleteMany({ where: { userId: memberId, department: { workspaceId }, departmentId: { notIn: [...keep, ...held] } } });
        }
      }
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'member.reporting.updated', resourceType: 'member', resourceId: memberId, metadata: dto as any });
    await this.invalidateHierarchyCaches(
      workspaceId,
      [memberId, ...preAffectedSeeds, dto.reportingManagerId || '', dto.secondaryManagerId || '', dto.teamLeadId || ''].filter(Boolean),
      userId,
    );
    return this.getPerson(userId, workspaceId, memberId);
  }

  async chart(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId });
    const [departments, members] = await Promise.all([
      this.prisma.department.findMany({ where: { workspaceId, deletedAt: null }, include: { roleAssignments: { include: { user: PERSON }, orderBy: { sortOrder: 'asc' } }, _count: { select: { members: true } } }, orderBy: { name: 'asc' } }),
      this.prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE', memberType: { notIn: ['GUEST', 'EXTERNAL_CLIENT'] } }, include: { user: PERSON, employee: { select: { reportingManagerId: true, deletedAt: true } } } }),
    ]);
    return {
      departments: departments.map((d) => ({ id: d.id, name: d.name, color: d.color, status: d.status, parentId: d.parentDepartmentId, members: d._count.members, roles: this.rolesOf(d.roleAssignments, DEPARTMENT_ROLES) })),
      people: members.map((m) => ({ ...m.user, designation: m.designation, departmentId: m.departmentId, managerId: (!m.employee?.deletedAt && m.employee?.reportingManagerId) || m.reportingManagerId || null })),
      canManage: await this.authz.can(userId, PermissionKey.ORG_HIERARCHY_MANAGE, { workspaceId }),
    };
  }

  // ---------------------------------------------------------------- projects

  async getProject(userId: string, id: string) {
    const p = await this.prisma.project.findUnique({ where: { id }, include: { owner: PERSON, roleAssignments: { include: { user: PERSON }, orderBy: { sortOrder: 'asc' } }, milestones: { orderBy: { sortOrder: 'asc' }, select: { id: true, title: true, status: true, requiresApproval: true, approvalWorkflowId: true, approvalStatus: true } }, projectClients: { where: { status: 'ACTIVE', userId: { not: null } }, include: { client: { select: { id: true, name: true } }, user: PERSON } } } });
    if (!p || p.deletedAt) throw notFound('PROJECT_NOT_FOUND', 'Project not found.');
    await this.projects!.assertProjectAction(userId, id, 'view');
    const settings = await this.prisma.approvalSettings.findUnique({ where: { workspaceId: p.workspaceId }, select: { allowExternalClient: true } });
    const canManage = await this.projects!.assertProjectAction(userId, id, 'manage_settings').then(() => true, () => false);
    return {
      id: p.id,
      name: p.name,
      owner: p.owner,
      roles: this.rolesOf(p.roleAssignments.filter((r) => r.role !== 'CLIENT_APPROVER'), PROJECT_ROLES.filter((r) => r !== 'CLIENT_APPROVER')),
      approvalWorkflowId: p.approvalWorkflowId,
      milestones: p.milestones,
      clients: p.projectClients.map((c) => ({ id: c.id, client: c.client, user: c.user, isApprover: c.projectRole === 'CLIENT_APPROVER' })),
      externalAllowed: Boolean(settings?.allowExternalClient && p.clientPortalEnabled),
      rules: await this.prisma.approvalWorkflow.findMany({ where: { workspaceId: p.workspaceId, module: 'TASK', archivedAt: null, isActive: true, publishedVersion: { not: null } }, select: { id: true, name: true }, orderBy: { priority: 'asc' } }),
      canManage,
    };
  }

  async saveProject(userId: string, id: string, dto: { roles?: Roles; approvalWorkflowId?: string | null; milestones?: Array<{ id: string; requiresApproval?: boolean; approvalWorkflowId?: string | null }>; clientApproverIds?: string[] }) {
    await this.projects!.assertProjectAction(userId, id, 'manage_settings');
    const p = await this.prisma.project.findUnique({ where: { id }, select: { workspaceId: true } });
    if (!p) throw notFound('PROJECT_NOT_FOUND', 'Project not found.');
    const { workspaceId } = p;
    for (const role of Object.keys(dto.roles || {})) if (!PROJECT_ROLES.includes(role as any) || role === 'CLIENT_APPROVER') throw bad('INVALID_ROLE', 'Unknown position.');
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      for (const r of [dto.approvalWorkflowId, ...(dto.milestones || []).map((m) => m.approvalWorkflowId)]) await this.publishedRule(tx, workspaceId, r);
      if (dto.roles) {
        await this.activeMembers(tx, workspaceId, Object.values(dto.roles).flat());
        for (const [role, ids] of Object.entries(dto.roles)) {
          const unique = [...new Set(ids)];
          await tx.projectRoleAssignment.deleteMany({ where: { projectId: id, role, userId: { notIn: unique } } });
          for (const [i, u] of unique.entries())
            await tx.projectRoleAssignment.upsert({ where: { projectId_userId_role: { projectId: id, userId: u, role } }, create: { workspaceId, projectId: id, userId: u, role, sortOrder: i, assignedById: userId }, update: { sortOrder: i } });
        }
      }
      if (dto.approvalWorkflowId !== undefined) await tx.project.update({ where: { id }, data: { approvalWorkflowId: dto.approvalWorkflowId || null } });
      for (const m of dto.milestones || [])
        await tx.milestone.updateMany({ where: { id: m.id, projectId: id }, data: { ...(m.requiresApproval !== undefined ? { requiresApproval: m.requiresApproval } : {}), ...(m.approvalWorkflowId !== undefined ? { approvalWorkflowId: m.approvalWorkflowId || null } : {}) } });
      if (dto.clientApproverIds) {
        // Only clients who already have restricted portal access to this project
        await tx.projectClient.updateMany({ where: { projectId: id, status: 'ACTIVE', userId: { not: null }, id: { in: dto.clientApproverIds } }, data: { projectRole: 'CLIENT_APPROVER' } });
        await tx.projectClient.updateMany({ where: { projectId: id, projectRole: 'CLIENT_APPROVER', id: { notIn: dto.clientApproverIds } }, data: { projectRole: 'EXTERNAL_CLIENT' } });
      }
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'project.approval_structure.updated', resourceType: 'project', resourceId: id, metadata: { roles: dto.roles, approvalWorkflowId: dto.approvalWorkflowId } });
    await this.authz.invalidateAndNotify?.(workspaceId, undefined, userId, 'HIERARCHY_UPDATED', true);
    return this.getProject(userId, id);
  }
}
