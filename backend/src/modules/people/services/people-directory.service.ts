import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AccountNoticeService } from '../../auth/services/account-notice.service';
import { RateLimiterService } from '../../auth/services/rate-limiter.service';
import { EmployeesService } from '../../hr/services/employees.service';
import { intersectVisibleUserIds } from '../../hr/services/employee-scope.helper';
import { InvitationsService } from '../../invitations/services/invitations.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { assertSeatAvailableTx, resolveWorkspaceSeatLimit } from '../../workspaces/services/seat-capacity.helper';
import { WorkspacesService } from '../../workspaces/services/workspaces.service';
import {
  SetMemberDepartmentsDto,
  SetMemberProjectsDto,
  UpdateMemberAccessDto,
} from '../dto/people.dto';

export const PEOPLE_TABS = [
  'all',
  'team',
  'employees',
  'managers',
  'administrators',
  'clients',
  'collaborators',
  'guests',
  'invitations',
  'activations',
  'suspended',
  'archived',
] as const;
export type PeopleTab = (typeof PEOPLE_TABS)[number];

export type PersonState =
  | 'DRAFT'
  | 'PENDING_INVITATION'
  | 'PENDING_VERIFICATION'
  | 'ACTIVATION_EXPIRED'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'EXPIRED'
  | 'REMOVED'
  | 'ARCHIVED';

const memberInclude = {
  user: {
    select: {
      id: true,
      displayName: true,
      avatarUrl: true,
      phoneNumber: true,
      phoneVerifiedAt: true,
      email: true,
      emailVerifiedAt: true,
      status: true,
      accountType: true,
    },
  },
  role: { select: { id: true, name: true, key: true, isSystemRole: true } },
  employee: {
    include: { department: { select: { id: true, name: true, color: true } } },
  },
} satisfies Prisma.WorkspaceMembershipInclude;

type MemberRow = Prisma.WorkspaceMembershipGetPayload<{ include: typeof memberInclude }>;

export interface PendingInfo {
  invitationId: string;
  email: string | null;
  phone: string | null;
  expiresAt: Date;
  deliveryStatus: string;
  deliveryError: string | null;
}

@Injectable()
export class PeopleDirectoryService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly employees: EmployeesService,
    private readonly invitations: InvitationsService,
    private readonly projectAccess: ProjectAccessService,
    private readonly workspaces: WorkspacesService,
    private readonly notices: AccountNoticeService,
    private readonly limiter: RateLimiterService,
  ) {}

  // ------------------------------------------------------------- Listing

  private stateOf(m: MemberRow, pending?: PendingInfo): PersonState {
    if (m.status === 'DRAFT') return 'DRAFT';
    if (m.status === 'INVITED') {
      return pending && pending.expiresAt <= new Date()
        ? 'ACTIVATION_EXPIRED'
        : 'PENDING_VERIFICATION';
    }
    if (m.status === 'SUSPENDED') return 'SUSPENDED';
    if (m.status === 'DEACTIVATED') return 'ARCHIVED';
    if (m.status === 'REMOVED') return 'REMOVED';
    if (m.status === 'EXPIRED' || (m.expiresAt && m.expiresAt <= new Date())) return 'EXPIRED';
    return 'ACTIVE';
  }

  private presentMember(m: MemberRow, ownerId: string, pending?: PendingInfo) {
    const u = m.user;
    return {
      kind: 'MEMBER' as const,
      id: m.id,
      userId: m.userId,
      name: m.employee?.fullName || u.displayName || 'Member',
      avatarUrl: m.employee?.avatarUrl || u.avatarUrl,
      // Workspace-level contact for pending people; only verified identity once active
      email: pending ? pending.email : u.emailVerifiedAt ? u.email : m.employee?.email || null,
      phoneNumber: pending
        ? pending.phone
        : u.phoneVerifiedAt
          ? u.phoneNumber
          : m.employee?.phoneNumber || null,
      emailVerified: !pending && Boolean(u.email && u.emailVerifiedAt),
      phoneVerified: !pending && Boolean(u.phoneNumber && u.phoneVerifiedAt),
      isOwner: m.userId === ownerId,
      accountType: m.accountType,
      memberType: m.userId === ownerId ? 'OWNER' : m.memberType,
      role: m.role,
      state: this.stateOf(m, pending),
      designation: m.employee?.designation || m.designation,
      employeeCode: m.employee?.employeeCode || null,
      employeeId: m.employee?.id || null,
      department: m.employee?.department || null,
      departmentId: m.employee?.departmentId || m.departmentId,
      reportingManagerId: m.employee?.reportingManagerId || m.reportingManagerId,
      employmentType: m.employee?.employmentType || m.employmentType,
      taskAssignmentEligible: m.taskAssignmentEligible,
      expiresAt: m.expiresAt,
      joinedAt: m.joinedAt,
      lastActiveAt: m.lastActiveAt,
      pending: pending || null,
    };
  }

  async list(
    actorId: string,
    workspaceId: string,
    q: {
      tab?: string;
      search?: string;
      roleId?: string;
      departmentId?: string;
      page?: string;
      limit?: string;
    },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_READ, {
      workspaceId,
    });
    const tab = (PEOPLE_TABS.includes(q.tab as PeopleTab) ? q.tab : 'all') as PeopleTab;
    const can = async (k: PermissionKey) => this.authz.can(actorId, k, { workspaceId });
    const [canInvites, canClients, memScope, empScope] = await Promise.all([
      can(PermissionKey.INVITATION_READ),
      can(PermissionKey.CLIENT_READ),
      this.authz.getEffectiveScope(actorId, PermissionKey.WORKSPACE_MEMBERS_READ, { workspaceId }),
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? this.authz.getEffectiveScope(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId })
        : Promise.resolve(PermissionScope.NO_ACCESS),
    ]);
    // People outside either authorizing permission scope are never listed
    const [memVisible, empVisible] = await Promise.all([
      this.employees.getVisibleUserIdsForScope(actorId, workspaceId, memScope),
      this.employees.getVisibleUserIdsForScope(actorId, workspaceId, empScope),
    ]);
    const visible = intersectVisibleUserIds(empVisible, memVisible);

    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { ownerId: true },
    });
    const ownerId = ws?.ownerId || '';
    const [rows, activations, invitations, contacts] = await Promise.all([
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId, ...(visible ? { userId: { in: visible } } : {}) },
        include: memberInclude,
        orderBy: { joinedAt: 'asc' },
      }),
      canInvites
        ? this.prisma.invitation.findMany({
            where: {
              workspaceId,
              kind: 'ACTIVATION',
              status: { in: ['PENDING', 'SENT', 'DELIVERED', 'EXPIRED'] },
            },
          })
        : [],
      canInvites
        ? this.prisma.invitation.findMany({
            where: {
              workspaceId,
              kind: 'INVITATION',
              status: { in: ['PENDING', 'SENT', 'DELIVERED'] },
            },
            include: { role: { select: { id: true, name: true, key: true } } },
            orderBy: { createdAt: 'desc' },
          })
        : [],
      canClients
        ? this.prisma.clientContact.findMany({
            where: { workspaceId, status: { not: 'REVOKED' }, client: { deletedAt: null } },
            include: {
              client: { select: { id: true, name: true, companyName: true, status: true } },
              projectAccess: {
                select: { status: true, project: { select: { id: true, name: true } } },
              },
            },
            orderBy: { createdAt: 'desc' },
          })
        : [],
    ]);
    const pendingBy = new Map<string, PendingInfo>(
      activations.map((a) => [
        a.membershipId as string,
        {
          invitationId: a.id,
          email: a.recipientEmail,
          phone: a.recipientPhoneNumber,
          expiresAt: a.expiresAt,
          deliveryStatus: a.deliveryStatus,
          deliveryError: a.deliveryError,
        },
      ]),
    );
    const members = rows
      .map((m) => this.presentMember(m, ownerId, pendingBy.get(m.id)))
      // Pending people are visible only to those who manage invitations
      .filter(
        (m) =>
          canInvites || !['DRAFT', 'PENDING_VERIFICATION', 'ACTIVATION_EXPIRED'].includes(m.state),
      );
    const clients = contacts.map((c) => {
      const links = c.projectAccess.filter((p) => p.status !== 'REVOKED');
      const active = links.some((p) => p.status === 'ACTIVE');
      const allSuspended = links.length > 0 && links.every((p) => p.status === 'SUSPENDED');
      return {
        kind: 'CLIENT' as const,
        id: c.id,
        userId: c.userId,
        name: c.fullName,
        avatarUrl: c.avatarUrl,
        email: c.email,
        phoneNumber: c.phoneNumber,
        memberType: 'EXTERNAL_CLIENT',
        accountType: 'EXTERNAL_CLIENT',
        state: (c.status === 'SUSPENDED' || c.client.status === 'SUSPENDED' || allSuspended
          ? 'SUSPENDED'
          : active || (c.userId && !links.some((p) => p.status === 'INVITED'))
            ? 'ACTIVE'
            : 'PENDING_VERIFICATION') as PersonState,
        designation: c.designation,
        client: c.client,
        projects: links.map((p) => ({ ...p.project, status: p.status })),
      };
    });
    const invites = invitations.map((i) => ({
      kind: 'INVITATION' as const,
      id: i.id,
      name:
        i.fullName ||
        i.recipientEmail ||
        i.recipientPhoneNumber ||
        (i.isReusableLink ? 'Shared link' : 'Invitation'),
      email: i.recipientEmail,
      phoneNumber: i.recipientPhoneNumber,
      memberType: i.invitationType,
      role: i.role,
      state: 'PENDING_INVITATION' as PersonState,
      designation: i.designation,
      expiresAt: i.expiresAt,
      deliveryStatus: i.deliveryStatus,
      deliveryError: i.deliveryError,
      createdAt: i.createdAt,
    }));

    type Person = (typeof members)[number] | (typeof clients)[number] | (typeof invites)[number];
    const gone: PersonState[] = ['REMOVED', 'ARCHIVED'];
    const waiting: PersonState[] = ['DRAFT', 'PENDING_VERIFICATION', 'ACTIVATION_EXPIRED'];
    const current = members.filter((m) => !gone.includes(m.state));
    const live = current.filter((m) => !waiting.includes(m.state) && m.state !== 'SUSPENDED');
    const byTab: Record<PeopleTab, Person[]> = {
      all: [...current, ...clients],
      team: live.filter((m) => !['GUEST', 'PROJECT_COLLABORATOR'].includes(m.memberType)),
      employees: current.filter((m) => m.employeeId),
      managers: live.filter((m) => m.memberType === 'MANAGER'),
      administrators: live.filter((m) => ['OWNER', 'ADMIN'].includes(m.memberType)),
      clients,
      collaborators: current.filter((m) => m.memberType === 'PROJECT_COLLABORATOR'),
      guests: current.filter((m) => m.memberType === 'GUEST'),
      invitations: invites,
      activations: [
        ...current.filter((m) => waiting.includes(m.state)),
        ...clients.filter((c) => waiting.includes(c.state)),
      ],
      suspended: [
        ...current.filter((m) => m.state === 'SUSPENDED'),
        ...clients.filter((c) => c.state === 'SUSPENDED'),
      ],
      archived: members.filter((m) => gone.includes(m.state)),
    };
    const counts = Object.fromEntries(PEOPLE_TABS.map((t) => [t, byTab[t].length])) as Record<
      PeopleTab,
      number
    >;

    let items = byTab[tab];
    if (q.roleId) items = items.filter((i) => 'role' in i && i.role?.id === q.roleId);
    if (q.departmentId)
      items = items.filter((i) => 'departmentId' in i && i.departmentId === q.departmentId);
    const s = q.search?.trim().toLowerCase();
    if (s) {
      items = items.filter((i) =>
        [
          i.name,
          i.email,
          i.phoneNumber,
          i.designation,
          'employeeCode' in i ? i.employeeCode : null,
          'client' in i ? i.client.companyName : null,
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(s)),
      );
    }
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
    const page = Math.max(1, Number(q.page) || 1);
    return {
      items: items.slice((page - 1) * limit, page * limit),
      total: items.length,
      page,
      limit,
      counts,
    };
  }

  // ------------------------------------------------------------- Detail

  private async loadMember(workspaceId: string, memberId: string) {
    const m = await this.prisma.workspaceMembership.findFirst({
      where: { id: memberId, workspaceId },
      include: { ...memberInclude, workspace: { select: { ownerId: true } } },
    });
    if (!m) throw new NotFoundException('Member not found.');
    return m;
  }

  async detail(actorId: string, workspaceId: string, memberId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId });
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_READ, {
      workspaceId,
    });
    const m = await this.loadMember(workspaceId, memberId);
    const [memScope, empScope] = await Promise.all([
      this.authz.getEffectiveScope(actorId, PermissionKey.WORKSPACE_MEMBERS_READ, { workspaceId }),
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? this.authz.getEffectiveScope(actorId, PermissionKey.EMPLOYEES_VIEW, { workspaceId })
        : Promise.resolve(PermissionScope.NO_ACCESS),
    ]);
    const [memVisible, empVisible] = await Promise.all([
      this.employees.getVisibleUserIdsForScope(actorId, workspaceId, memScope),
      this.employees.getVisibleUserIdsForScope(actorId, workspaceId, empScope),
    ]);
    const visible = intersectVisibleUserIds(empVisible, memVisible);
    if (visible && !visible.includes(m.userId)) throw new NotFoundException('Member not found.');
    const [canAttendance, canAudit, canInvites] = await Promise.all([
      this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }),
      this.authz.can(actorId, PermissionKey.AUDIT_READ, { workspaceId }),
      this.authz.can(actorId, PermissionKey.INVITATION_READ, { workspaceId }),
    ]);
    const invitation = canInvites
      ? await this.prisma.invitation.findFirst({
          where: {
            workspaceId,
            membershipId: memberId,
            kind: 'ACTIVATION',
            status: { in: ['PENDING', 'SENT', 'DELIVERED', 'EXPIRED'] },
          },
        })
      : null;
    const pending: PendingInfo | undefined = invitation
      ? {
          invitationId: invitation.id,
          email: invitation.recipientEmail,
          phone: invitation.recipientPhoneNumber,
          expiresAt: invitation.expiresAt,
          deliveryStatus: invitation.deliveryStatus,
          deliveryError: invitation.deliveryError,
        }
      : undefined;
    const userId = m.userId;
    const [departments, projects, openTasks, taskCounts, attendance, activity, manager] =
      await Promise.all([
        this.prisma.departmentMember.findMany({
          where: { userId, department: { workspaceId, deletedAt: null } },
          select: {
            departmentRole: true,
            department: { select: { id: true, name: true, color: true } },
          },
        }),
        this.prisma.projectMember.findMany({
          where: { userId, workspaceId, project: { deletedAt: null } },
          select: {
            role: true,
            isDirect: true,
            project: { select: { id: true, name: true, color: true, status: true } },
          },
        }),
        this.prisma.taskAssignment.findMany({
          where: {
            workspaceId,
            userId,
            task: {
              deletedAt: null,
              isArchived: false,
              status: { category: { notIn: ['DONE', 'CANCELLED'] } },
            },
          },
          select: {
            task: {
              select: {
                id: true,
                taskKey: true,
                title: true,
                dueDate: true,
                priority: true,
                status: { select: { name: true, color: true } },
              },
            },
          },
          orderBy: { assignedAt: 'desc' },
          take: 25,
        }),
        this.prisma.taskAssignment.count({
          where: { workspaceId, userId, task: { deletedAt: null } },
        }),
        canAttendance && m.employee
          ? this.prisma.attendanceRecord.findMany({
              where: { workspaceId, userId },
              orderBy: { createdAt: 'desc' },
              take: 14,
            })
          : null,
        canAudit
          ? this.prisma.auditLog.findMany({
              // Only this workspace's records. Account-level security history stays private to its owner
              where: { workspaceId, OR: [{ userId }, { resourceId: memberId }] },
              select: { id: true, action: true, result: true, createdAt: true, userId: true },
              orderBy: { createdAt: 'desc' },
              take: 50,
            })
          : null,
        m.employee?.reportingManagerId || m.reportingManagerId
          ? this.prisma.user.findUnique({
              where: { id: (m.employee?.reportingManagerId || m.reportingManagerId) as string },
              select: { id: true, displayName: true, avatarUrl: true },
            })
          : null,
      ]);
    const planned = invitation
      ? {
          departmentIds: JSON.parse(invitation.departmentIds || '[]') as string[],
          projectIds: JSON.parse(invitation.projectIds || '[]') as string[],
          config: JSON.parse(invitation.accessConfig || 'null'),
        }
      : null;
    return {
      ...this.presentMember(m, m.workspace.ownerId, pending),
      alternatePhone: m.employee?.alternatePhone || null,
      joiningDate: m.employee?.joiningDate || null,
      reportingManager: manager,
      moduleAccess: m.moduleAccess ? JSON.parse(m.moduleAccess) : {},
      allowedLoginMethods: m.allowedLoginMethods ? JSON.parse(m.allowedLoginMethods) : null,
      scopedProjectIds: m.scopedProjectIds ? JSON.parse(m.scopedProjectIds) : [],
      scopedTaskIds: m.scopedTaskIds ? JSON.parse(m.scopedTaskIds) : [],
      guestPermissions: m.guestPermissions ? JSON.parse(m.guestPermissions) : {},
      departments: departments.map((d) => ({ ...d.department, role: d.departmentRole })),
      projects: projects.map((p) => ({ ...p.project, role: p.role, inherited: !p.isDirect })),
      planned,
      tasks: { total: taskCounts, open: openTasks.map((t) => t.task) },
      attendance,
      activity,
    };
  }

  // ------------------------------------------------------------- Changes

  async setDepartments(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: SetMemberDepartmentsDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
      workspaceId,
    });
    await this.authz.assertPermission(actorId, PermissionKey.DEPARTMENT_MANAGE_MEMBERS, {
      workspaceId,
    });
    const m = await this.loadMember(workspaceId, memberId);
    this.assertInternal(m.memberType);
    const ids = dto.departments.map((d) => d.departmentId);
    await this.invitations.assertWorkspaceReferences(workspaceId, { departmentIds: ids });
    if (dto.departments.some((d) => d.role !== 'MEMBER')) {
      await this.authz.assertPermission(actorId, PermissionKey.DEPARTMENT_MANAGE_MANAGERS, {
        workspaceId,
      });
    }
    const primary =
      dto.primaryDepartmentId === undefined ? m.departmentId : dto.primaryDepartmentId;
    if (primary && !ids.includes(primary)) {
      throw new BadRequestException(
        'The primary department must be one of the selected departments.',
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.workspaceMembership.update({
        where: { id: memberId },
        data: { departmentId: primary },
      });
      await tx.employee.updateMany({
        where: { membershipId: memberId },
        data: { departmentId: primary },
      });
      if (['INVITED', 'DRAFT'].includes(m.status)) {
        // Applied when the person activates; nothing is granted before that
        await tx.invitation.updateMany({
          where: { membershipId: memberId, kind: 'ACTIVATION' },
          data: { departmentIds: JSON.stringify(ids), departmentId: primary },
        });
        return;
      }
      await tx.departmentMember.deleteMany({
        where: { userId: m.userId, department: { workspaceId }, departmentId: { notIn: ids } },
      });
      for (const d of dto.departments) {
        await tx.departmentMember.upsert({
          where: { departmentId_userId: { departmentId: d.departmentId, userId: m.userId } },
          create: {
            departmentId: d.departmentId,
            userId: m.userId,
            departmentRole: d.role,
            addedBy: actorId,
          },
          update: { departmentRole: d.role },
        });
      }
    });
    await this.changed(actorId, workspaceId, m.userId, memberId, 'membership.departments.updated', {
      departments: ids,
    });
    return this.detail(actorId, workspaceId, memberId);
  }

  async setProjects(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: SetMemberProjectsDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
      workspaceId,
    });
    const m = await this.loadMember(workspaceId, memberId);
    const ids = dto.projects.map((p) => p.projectId);
    await this.invitations.assertWorkspaceReferences(workspaceId, { projectIds: ids });
    const scoped = ['GUEST', 'PROJECT_COLLABORATOR'].includes(m.memberType);
    if (scoped && dto.projects.some((p) => p.role === 'MANAGER' || p.role === 'TEAM_LEAD')) {
      throw new BadRequestException({
        code: 'SCOPED_ACCOUNT_LIMIT',
        message: 'Guests and collaborators cannot manage projects.',
      });
    }
    const current = await this.prisma.projectMember.findMany({
      where: { workspaceId, userId: m.userId, project: { deletedAt: null } },
    });
    const currentBy = new Map(current.map((c) => [c.projectId, c]));
    const touched = new Set([
      ...dto.projects
        .filter((p) => currentBy.get(p.projectId)?.role !== p.role)
        .map((p) => p.projectId),
      ...current
        .filter((c) => c.isDirect && c.role !== 'OWNER' && !ids.includes(c.projectId))
        .map((c) => c.projectId),
    ]);
    for (const projectId of touched) {
      await this.projectAccess.assertProjectAction(actorId, projectId, 'manage_members');
    }
    await this.prisma.$transaction(async (tx) => {
      if (['INVITED', 'DRAFT'].includes(m.status)) {
        await tx.invitation.updateMany({
          where: { membershipId: memberId, kind: 'ACTIVATION' },
          data: { projectIds: JSON.stringify(ids) },
        });
      } else {
        await tx.projectMember.deleteMany({
          where: {
            workspaceId,
            userId: m.userId,
            isDirect: true,
            role: { not: 'OWNER' },
            projectId: { in: [...touched].filter((id) => !ids.includes(id)) },
          },
        });
        for (const p of dto.projects.filter((x) => touched.has(x.projectId))) {
          if (currentBy.get(p.projectId)?.role === 'OWNER') continue;
          await tx.projectMember.upsert({
            where: { projectId_userId: { projectId: p.projectId, userId: m.userId } },
            create: {
              workspaceId,
              projectId: p.projectId,
              userId: m.userId,
              role: p.role,
              directRole: p.role,
              addedBy: actorId,
            },
            update: { role: p.role, isDirect: true, directRole: p.role },
          });
        }
      }
      if (scoped) {
        await tx.workspaceMembership.update({
          where: { id: memberId },
          data: { scopedProjectIds: ids.length ? JSON.stringify(ids) : null },
        });
      }
    });
    await this.changed(actorId, workspaceId, m.userId, memberId, 'membership.projects.updated', {
      projects: ids,
    });
    return this.detail(actorId, workspaceId, memberId);
  }

  async updateAccess(
    actorId: string,
    workspaceId: string,
    memberId: string,
    dto: UpdateMemberAccessDto,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
      workspaceId,
    });
    const m = await this.loadMember(workspaceId, memberId);
    await this.workspaces.assertCanManageMember(actorId, workspaceId, m);
    const expires = dto.accessExpiresAt ? new Date(dto.accessExpiresAt) : null;
    if (expires && expires <= new Date())
      throw new BadRequestException('Access must expire in the future.');
    const scoped = ['GUEST', 'PROJECT_COLLABORATOR'].includes(m.memberType);
    if ((dto.taskIds || dto.guestPermissions) && !scoped) {
      throw new BadRequestException('Task scoping applies to guests and collaborators.');
    }
    await this.invitations.assertWorkspaceReferences(workspaceId, { taskIds: dto.taskIds });
    // Extending an expired access reopens it and takes a seat; every other state is left alone
    const reopens = dto.accessExpiresAt !== undefined && m.status === 'EXPIRED';
    const limit = reopens
      ? await resolveWorkspaceSeatLimit(
          { entitlements: this.entitlements, prisma: this.prisma },
          workspaceId,
        )
      : null;
    await this.prisma.$transaction(async (tx) => {
      if (reopens) await assertSeatAvailableTx(tx, { workspaceId, limit });
      const written = await tx.workspaceMembership.updateMany({
      where: { id: memberId, workspaceId, status: m.status },
      data: {
        ...(dto.accessExpiresAt !== undefined ? { expiresAt: expires } : {}),
        ...(reopens ? { status: 'ACTIVE' } : {}),
        ...(dto.allowedLoginMethods !== undefined
          ? {
              allowedLoginMethods: dto.allowedLoginMethods
                ? JSON.stringify(dto.allowedLoginMethods)
                : null,
            }
          : {}),
        ...(dto.taskIds
          ? { scopedTaskIds: dto.taskIds.length ? JSON.stringify(dto.taskIds) : null }
          : {}),
        ...(dto.guestPermissions ? { guestPermissions: JSON.stringify(dto.guestPermissions) } : {}),
      },
      });
      if (written.count === 0) {
        throw new ConflictException({
          code: 'MEMBER_CHANGED',
          message: 'This member changed while you were working. Refresh and try again.',
        });
      }
    });
    await this.changed(actorId, workspaceId, m.userId, memberId, 'membership.access.updated', {
      ...dto,
    });
    return this.detail(actorId, workspaceId, memberId);
  }

  /** Asks the person to reset their own password. No token, link secret, or password is involved. */
  async requestPasswordReset(actorId: string, workspaceId: string, memberId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.WORKSPACE_MEMBERS_EDIT, {
      workspaceId,
    });
    const m = await this.loadMember(workspaceId, memberId);
    if (m.status !== 'ACTIVE' || m.user.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'MEMBER_NOT_ACTIVE',
        message: 'This account is not active. Resend the activation instead.',
      });
    }
    await this.limiter.consume(
      'people:pwreset',
      memberId,
      3,
      3600,
      'A reset request was already sent recently.',
    );
    const delivery = await this.notices.send({
      kind: 'PASSWORD_RESET_REQUEST',
      userId: m.userId,
      workspaceId,
      actorId,
      title: 'Reset your password',
      body: 'Your workspace asked you to choose a new password. Only you can do this, after verifying your own email or mobile number.',
      actionLabel: 'Reset password',
      actionPath: '/forgot-password',
    });
    const sent = delivery.some(
      (d) =>
        d.channel !== 'IN_APP' &&
        d.status !== 'CONFIGURATION_ERROR' &&
        d.status !== 'FAILED' &&
        d.status !== 'REJECTED',
    );
    return {
      sent,
      delivery,
      message: sent
        ? 'Reset request sent to their verified contact.'
        : 'No email or WhatsApp message could be sent. They can use "Forgot password" on the sign-in page.',
    };
  }

  private assertInternal(memberType: string): void {
    if (['GUEST', 'PROJECT_COLLABORATOR'].includes(memberType)) {
      throw new BadRequestException({
        code: 'SCOPED_ACCOUNT_LIMIT',
        message: 'Guests and collaborators cannot belong to departments.',
      });
    }
  }

  private async changed(
    actorId: string,
    workspaceId: string,
    userId: string,
    memberId: string,
    action: string,
    newValues: Record<string, unknown>,
  ): Promise<void> {
    await this.authz.invalidateAndNotify(workspaceId, userId, actorId, 'PERMISSIONS_UPDATED', true);
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action,
      resourceType: 'workspace_membership',
      resourceId: memberId,
      newValues,
    });
  }
}
