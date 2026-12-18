import { isLocalRuntime } from '../../../config/runtime-mode';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { storageProviderUnavailable } from '../../integrations/storage-errors';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  inspectAndValidateUpload,
  normalizeAndValidateStorageKey,
  resolveContainedStoragePath,
} from '../../integrations/file-security.util';
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, HttpException, forwardRef } from '@nestjs/common';
import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { assertTaskReadable } from '../../tasks/services/task-read-policy.helper';
import { ProjectAccessService, ProjectRoleType } from './project-access.service';
import { ProjectProgressService } from './project-progress.service';
import {
  AddProjectMembersDto,
  UpdateProjectMemberRoleDto,
  AssignProjectDepartmentsDto,
  UpdateMemberCustomPermissionsDto,
  CreateTaskGroupDto,
  UpdateTaskGroupDto,
  ReorderTaskGroupsDto,
  DeleteTaskGroupDto,
  CreateMilestoneDto,
  UpdateMilestoneDto,
  ReorderMilestonesDto,
  AssignMilestoneTasksDto,
  MilestoneDependencyDto,
  CreateProjectFileDto,
  UpdateProjectFileDto,
  ProjectCommentDto,
  UpdateProjectCommentDto,
  ProjectActivityQueryDto,
  SaveProjectTemplateDto,
  RequestProjectMembershipDto,
} from '../dto/project.dto';

const ALLOWED_FILE_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md', '.csv', '.json', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.zip',
]);

@Injectable()
export class ProjectCollaborationService {
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;

  private readonly uploadsRoot = path.resolve(process.cwd(), 'uploads', 'projects');

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly progress: ProjectProgressService,
    private readonly audit: AuditService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly authz?: AuthorizationService,
  ) { }

  async logProjectActivity(params: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    activityType: string;
    entityType?: string;
    entityId?: string | null;
    fieldChanged?: string | null;
    previousValue?: string | null;
    newValue?: string | null;
    visibility?: string;
    visibleClientIds?: string[] | null;
    metadata?: Record<string, any>;
  }) {
    if (typeof this.prisma.projectActivity?.create !== 'function') return;
    await this.prisma.projectActivity.create({
      data: {
        workspaceId: params.workspaceId,
        projectId: params.projectId,
        actorId: params.actorId,
        activityType: params.activityType,
        entityType: params.entityType || 'project',
        entityId: params.entityId || null,
        fieldChanged: params.fieldChanged || null,
        previousValue: params.previousValue || null,
        newValue: params.newValue || null,
        visibility: params.visibility || 'INTERNAL_ONLY',
        visibleClientIds: params.visibleClientIds?.length ? JSON.stringify(params.visibleClientIds) : null,
        metadata: params.metadata ? JSON.stringify(params.metadata) : null,
      },
    });
  }

  // =====================================================
  // MEMBERS & DEPARTMENTS
  // =====================================================

  async listMembers(
    userId: string,
    projectId: string,
    filters?: { search?: string; role?: string; source?: string },
  ) {
    try {
      const { project } = await this.access.assertProjectAction(userId, projectId, 'view');

      if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
        const devMembers = this.devStore.projectMembers.get(projectId) || [
          {
            userId,
            role: 'OWNER',
            user: {
              id: userId,
              displayName: 'System Administrator',
              email: 'admin@dev.local',
              phoneNumber: '+919876543210',
              avatarUrl: null,
              status: 'ACTIVE',
              lastActiveAt: new Date(),
              departmentMemberships: [],
              employees: [],
            },
            isDirect: true,
          },
        ];
        return devMembers.map((m: any) => ({
          ...m,
          membershipSource: 'DIRECT',
          inheritedDepartmentIds: [],
          workload: { totalTasks: 0, activeTasks: 0, completedTasks: 0, estimatedHours: 0 },
        }));
      }

      const members = await this.prisma.projectMember.findMany({
        where: { projectId },
        include: {
          user: {
            select: {
              id: true,
              displayName: true,
              email: true,
              phoneNumber: true,
              avatarUrl: true,
              status: true,
              lastActiveAt: true,
              departmentMemberships: {
                include: {
                  department: { select: { id: true, name: true, code: true, color: true } },
                },
              },
              employees: {
                select: { workspaceId: true, designation: true, employeeCode: true, reportingManagerId: true, status: true },
              },
            },
          },
        },
        orderBy: [{ joinedAt: 'asc' }],
      });

      // Gather active task counts and estimated/actual hours per member in this project
      const tasks = await this.prisma.task.findMany({
        where: { projectId, deletedAt: null, isArchived: false },
        select: {
          id: true,
          estimatedMinutes: true,
          status: { select: { category: true } },
          assignments: { select: { userId: true } },
        },
      });

      const enriched = members.map((m) => {
        const assigned = tasks.filter((t) => t.assignments.some((a) => a.userId === m.userId));
        const activeTasks = assigned.filter(
          (t) => !['DONE', 'CANCELLED'].includes(t.status.category),
        ).length;
        const completedTasks = assigned.filter((t) => t.status.category === 'DONE').length;
        const estimatedHours = Math.round(
          (assigned.reduce((acc, t) => acc + (t.estimatedMinutes || 0), 0) / 60) * 10,
        ) / 10;

        const inheritedDepartmentIds: string[] = m.inheritedFromDepartmentIds
          ? JSON.parse(m.inheritedFromDepartmentIds)
          : [];

        const membershipSource =
          m.isDirect && inheritedDepartmentIds.length > 0
            ? 'BOTH'
            : m.isDirect
              ? 'DIRECT'
              : 'DEPARTMENT';

        return {
          ...m,
          membershipSource,
          inheritedDepartmentIds,
          workload: {
            totalTasks: assigned.length,
            activeTasks,
            completedTasks,
            estimatedHours,
          },
        };
      });

      const visible = await this.access.withoutPrivateDetails(userId, project.workspaceId, enriched);
      return visible.filter((m) => {
        if (filters?.role && m.role !== filters.role) return false;
        if (filters?.source && m.membershipSource !== filters.source) return false;
        if (filters?.search?.trim()) {
          const q = filters.search.trim().toLowerCase();
          const name = (m.user.displayName || '').toLowerCase();
          const phone = (m.user.phoneNumber || '').toLowerCase();
          if (!name.includes(q) && !phone.includes(q)) return false;
        }
        return true;
      });
    } catch (err: any) {
      if (!(err instanceof HttpException) && (err.code === 'P1001' || err.message?.includes('database server') || isLocalRuntime())) {
        return [
          {
            userId,
            role: 'OWNER',
            user: {
              id: userId,
              displayName: 'System Administrator',
              email: 'admin@dev.local',
              phoneNumber: '+919876543210',
              avatarUrl: null,
              status: 'ACTIVE',
              lastActiveAt: new Date(),
              departmentMemberships: [],
              employees: [],
            },
            isDirect: true,
            membershipSource: 'DIRECT',
            inheritedDepartmentIds: [],
            workload: { totalTasks: 0, activeTasks: 0, completedTasks: 0, estimatedHours: 0 },
          },
        ];
      }
      throw err;
    }
  }

  async addMembers(userId: string, projectId: string, dto: AddProjectMembersDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');

    if (!dto.members || dto.members.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_MEMBERS', message: 'Select at least one member.' });
    }

    if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
      const list = this.devStore.projectMembers.get(projectId) || [];
      const wsMembers = this.devStore.getWorkspaceMembers(project.workspaceId);
      const added: any[] = [];
      for (const input of dto.members) {
        const wsM = wsMembers.find((m) => m.userId === input.userId);
        const role = (input.role as ProjectRoleType) || 'MEMBER';
        const existingIdx = list.findIndex((m) => m.userId === input.userId);
        const rec = {
          id: existingIdx >= 0 ? list[existingIdx].id : this.devStore.nextId('pmem'),
          workspaceId: project.workspaceId,
          projectId,
          userId: input.userId,
          role,
          isDirect: true,
          directRole: role,
          user: wsM?.user || { id: input.userId, displayName: 'Workspace Member', avatarUrl: null },
        };
        if (existingIdx >= 0) list[existingIdx] = rec;
        else list.push(rec);
        added.push(rec);
      }
      this.devStore.projectMembers.set(projectId, list);
      return added;
    }

    const userIds = Array.from(new Set(dto.members.map((m) => m.userId)));
    const activeWorkspaceMembers = await this.prisma.workspaceMembership.findMany({
      where: { workspaceId: project.workspaceId, userId: { in: userIds }, status: 'ACTIVE' },
      select: { userId: true },
    });
    const validSet = new Set(activeWorkspaceMembers.map((m) => m.userId));
    for (const uid of userIds) {
      if (!validSet.has(uid) && uid !== project.ownerId) {
        throw new BadRequestException({
          code: 'INVALID_WORKSPACE_MEMBER',
          message: 'All added members must be active members of this workspace.',
        });
      }
    }

    const addedMembers: any[] = [];
    for (const input of dto.members) {
      const targetRole = (input.role as ProjectRoleType) || 'MEMBER';
      const existing = await this.prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId: input.userId } },
      });

      if (existing) {
        const updated = await this.prisma.projectMember.update({
          where: { id: existing.id },
          data: {
            isDirect: true,
            directRole: targetRole,
            role: targetRole,
          },
          include: { user: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true } } },
        });
        addedMembers.push(updated);
      } else {
        const created = await this.prisma.projectMember.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            userId: input.userId,
            role: targetRole,
            isDirect: true,
            directRole: targetRole,
            addedBy: userId,
          },
          include: { user: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true } } },
        });
        addedMembers.push(created);
      }

      await this.authz?.invalidateAndNotify?.(project.workspaceId, input.userId, userId, 'PROJECT_MEMBERSHIP_CHANGED', true);

      await this.prisma.projectMemberHistory.create({
        data: {
          workspaceId: project.workspaceId,
          projectId,
          userId: input.userId,
          actorId: userId,
          action: existing ? 'ROLE_CHANGED' : 'ADDED',
          previousRole: existing?.role || null,
          newRole: targetRole,
          source: 'DIRECT',
        },
      });

      await this.logProjectActivity({
        workspaceId: project.workspaceId,
        projectId,
        actorId: userId,
        activityType: existing ? 'project.member.role_changed' : 'project.member.added',
        entityType: 'member',
        entityId: input.userId,
        previousValue: existing?.role || null,
        newValue: targetRole,
      });

      await this.outboxService?.recordEvent({
        eventType: 'project.member.added',
        workspaceId: project.workspaceId,
        actorId: userId,
        resourceType: 'project',
        resourceId: projectId,
        resourceVersion: 1,
        data: {
          projectId,
          projectName: project.name,
          targetUserId: input.userId,
          role: targetRole,
        },
      });
    }

    return addedMembers;
  }

  /**
   * Allows a regular workspace member with read-only visibility on a PUBLIC project
   * to submit a membership request for project managers / owner to review via Add Members.
   * Never auto-grants project editing permissions.
   */
  async requestMembership(
    userId: string,
    projectId: string,
    dto: RequestProjectMembershipDto,
  ) {
    const evaluated = await this.access.assertProjectAction(userId, projectId, 'view');
    const project = evaluated.project;
    const visibility = this.access.normalizeVisibility(project?.visibility);

    if (visibility !== 'PUBLIC') {
      throw new ForbiddenException({
        code: 'MEMBERSHIP_REQUEST_PUBLIC_ONLY',
        message: 'Membership requests are only available on workspace-public projects.',
      });
    }

    const wsMember = await this.prisma.workspaceMembership.findFirst({
      where: { workspaceId: project.workspaceId, userId, status: 'ACTIVE' },
      select: { memberType: true, role: { select: { key: true } }, user: { select: { displayName: true } } },
    });
    const mType = String(wsMember?.memberType || '').toUpperCase();
    const roleKey = String(wsMember?.role?.key || '').toUpperCase();
    if (
      evaluated.isWorkspaceOwner ||
      project.ownerId === userId ||
      mType === 'GUEST' ||
      roleKey === 'GUEST' ||
      ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)
    ) {
      throw new ForbiddenException({
        code: 'MEMBERSHIP_REQUEST_FORBIDDEN',
        message: 'Guests, external clients, and owners cannot request project contributor membership.',
      });
    }

    const existingMember = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });
    if (existingMember) {
      throw new BadRequestException({
        code: 'ALREADY_PROJECT_MEMBER',
        message: 'You are already a member of this project.',
      });
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentRequest = await this.prisma.projectActivity.findFirst({
      where: {
        projectId,
        actorId: userId,
        activityType: 'project.membership_requested',
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'desc' },
    });
    const recentApproval = await this.prisma.projectMemberHistory.findFirst({
      where: {
        projectId,
        userId,
        action: 'ADDED',
        ...(recentRequest ? { createdAt: { gte: recentRequest.createdAt } } : {}),
      },
    });
    if (recentRequest && !recentApproval) {
      return {
        status: 'PENDING',
        projectId,
        requestedRole: dto.requestedRole || 'MEMBER',
        requestedAt: recentRequest.createdAt.toISOString(),
        alreadyRequested: true,
      };
    }

    const requestedRole = dto.requestedRole || 'MEMBER';
    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.membership_requested',
      entityType: 'member',
      entityId: userId,
      newValue: requestedRole,
      metadata: {
        requestedRole,
        note: dto.note?.trim() || null,
        requesterName: wsMember?.user?.displayName || 'Workspace Member',
      },
    });

    const managerRows = await this.prisma.projectMember.findMany({
      where: { projectId, role: { in: ['OWNER', 'MANAGER'] } },
      select: { userId: true },
    });
    const recipientIds = Array.from(
      new Set([project.ownerId, ...managerRows.map((r) => r.userId)].filter((id) => id && id !== userId)),
    );

    if (typeof this.prisma.notification?.createMany === 'function' && recipientIds.length > 0) {
      const requesterLabel = wsMember?.user?.displayName || 'A teammate';
      await this.prisma.notification
        .createMany({
          data: recipientIds.map((recipientId) => ({
            recipientUserId: recipientId,
            actorId: userId,
            actorName: requesterLabel,
            workspaceId: project.workspaceId,
            type: 'PROJECT_MEMBERSHIP_REQUEST',
            category: 'PROJECT',
            eventKey: 'project.membership_requested',
            resourceType: 'PROJECT',
            resourceId: projectId,
            title: `${requesterLabel} requested access to ${project.name}`,
            body: dto.note?.trim()
              ? `Requested ${requestedRole} role: "${dto.note.trim()}"`
              : `Requested ${requestedRole} contributor membership on this public project.`,
            deepLink: `/projects/${projectId}?tab=people`,
            sourceModule: 'projects',
            priority: 'MEDIUM',
          })),
        })
        .catch(() => undefined);
    }

    return {
      status: 'PENDING',
      projectId,
      requestedRole,
      requestedAt: new Date().toISOString(),
      alreadyRequested: false,
    };
  }

  async updateMemberRole(
    userId: string,
    projectId: string,
    targetUserId: string,
    dto: UpdateProjectMemberRoleDto,
  ) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');

    if (targetUserId === project.ownerId && dto.role !== 'OWNER') {
      throw new BadRequestException({
        code: 'CANNOT_DEMOTE_PROJECT_OWNER',
        message: 'Transfer project ownership before changing the owner role.',
      });
    }

    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });

    if (!member) {
      throw new NotFoundException({ code: 'PROJECT_MEMBER_NOT_FOUND', message: 'Project member not found.' });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.role === 'OWNER') {
        await tx.project.update({
          where: { id: projectId },
          data: { ownerId: targetUserId },
        });
      }

      return tx.projectMember.update({
        where: { id: member.id },
        data: {
          role: dto.role,
          isDirect: true,
          directRole: dto.role,
        },
        include: { user: { select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true } } },
      });
    });

    await this.prisma.projectMemberHistory.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        userId: targetUserId,
        actorId: userId,
        action: 'ROLE_CHANGED',
        previousRole: member.role,
        newRole: dto.role,
        source: member.isDirect ? 'DIRECT' : 'DEPARTMENT',
      },
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.member.role_changed',
      entityType: 'member',
      entityId: targetUserId,
      fieldChanged: 'role',
      previousValue: member.role,
      newValue: dto.role,
    });

    await this.outboxService?.recordEvent({
      eventType: 'project.role.changed',
      workspaceId: project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: projectId,
      resourceVersion: 1,
      data: {
        projectId,
        projectName: project.name,
        targetUserId,
        affectedUserId: targetUserId,
        previousRole: member.role,
        newRole: dto.role,
      },
    });
    await this.authz?.invalidateAndNotify?.(project.workspaceId, targetUserId, userId, 'PROJECT_ACCESS_REVOKED', true);

    return updated;
  }

  async removeMember(
    userId: string,
    projectId: string,
    targetUserId: string,
    transferTasksToUserId?: string,
  ) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');

    if (targetUserId === project.ownerId) {
      throw new BadRequestException({
        code: 'CANNOT_REMOVE_PROJECT_OWNER',
        message: 'Transfer project ownership before removing the project owner.',
      });
    }

    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });

    if (!member) {
      throw new NotFoundException({ code: 'PROJECT_MEMBER_NOT_FOUND', message: 'Project member not found.' });
    }

    if (transferTasksToUserId) {
      // PHX-006: the work goes to somebody of this workspace who may hold tasks of this project
      const active = await this.prisma.workspaceMembership.count({
        where: {
          workspaceId: project.workspaceId,
          userId: transferTasksToUserId,
          status: 'ACTIVE',
        },
      });
      if (!active || transferTasksToUserId === targetUserId) {
        throw new BadRequestException({
          code: 'INVALID_TASK_REFERENCE',
          message: 'Choose an active member of this workspace to take over the tasks.',
          field: 'transferTasksToUserId',
        });
      }
      await this.access.validateAssigneesForProject(projectId, [transferTasksToUserId]);
      const projectTasks = await this.prisma.task.findMany({
        where: { projectId, deletedAt: null, assignments: { some: { userId: targetUserId } } },
        select: { id: true },
      });

      for (const task of projectTasks) {
        await this.prisma.taskAssignment.upsert({
          where: { taskId_userId: { taskId: task.id, userId: transferTasksToUserId } },
          update: {},
          create: {
            workspaceId: project.workspaceId,
            taskId: task.id,
            userId: transferTasksToUserId,
            assignedBy: userId,
          },
        });
      }
      await this.prisma.taskAssignment.deleteMany({
        where: {
          userId: targetUserId,
          task: { projectId },
        },
      });
    }

    const inheritedDepts: string[] = member.inheritedFromDepartmentIds
      ? JSON.parse(member.inheritedFromDepartmentIds)
      : [];

    if (inheritedDepts.length > 0) {
      // Remove direct membership while preserving inherited department access
      await this.prisma.projectMember.update({
        where: { id: member.id },
        data: { isDirect: false, directRole: null },
      });
      await this.access.recalculateProjectDepartmentMembers(projectId, userId);
    } else {
      await this.prisma.projectMember.delete({ where: { id: member.id } });
    }

    await this.prisma.projectMemberHistory.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        userId: targetUserId,
        actorId: userId,
        action: 'REMOVED',
        previousRole: member.role,
        source: 'DIRECT',
      },
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.member.removed',
      entityType: 'member',
      entityId: targetUserId,
      previousValue: member.role,
    });

    await this.outboxService?.recordEvent?.({
      eventType: 'project.member.removed',
      workspaceId: project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: projectId,
      resourceVersion: 1,
      data: { projectId, targetUserId, affectedUserId: targetUserId },
    });
    await this.authz?.invalidateAndNotify?.(project.workspaceId, targetUserId, userId, 'PROJECT_ACCESS_REVOKED', true);

    return { success: true };
  }

  async getMemberHistory(userId: string, projectId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    const history = await this.prisma.projectMemberHistory.findMany({
      where: { projectId },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    const userIds = Array.from(
      new Set(history.flatMap((h) => [h.userId, h.actorId].filter(Boolean) as string[])),
    );
    const users = userIds.length
      ? await this.prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, displayName: true, avatarUrl: true },
      })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));

    return history.map((h) => ({
      ...h,
      user: userMap.get(h.userId) || null,
      actor: h.actorId ? userMap.get(h.actorId) || null : null,
    }));
  }

  async listDepartments(userId: string, projectId: string) {
    try {
      await this.access.assertProjectAction(userId, projectId, 'view');
      if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
        return this.devStore.projectDepartments.get(projectId) || [];
      }
      return await this.prisma.projectDepartment.findMany({
        where: { projectId },
        include: {
          department: {
            include: {
              manager: { select: { id: true, displayName: true, avatarUrl: true } },
              _count: { select: { members: true } },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });
    } catch (err: any) {
      if (!(err instanceof HttpException) && (err.code === 'P1001' || err.message?.includes('database server') || isLocalRuntime())) {
        return this.devStore?.projectDepartments.get(projectId) || [];
      }
      throw err;
    }
  }

  async assignDepartments(userId: string, projectId: string, dto: AssignProjectDepartmentsDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');

    const departments = await this.prisma.department.findMany({
      where: { id: { in: dto.departmentIds }, workspaceId: project.workspaceId, deletedAt: null },
      select: { id: true, name: true },
    });

    if (departments.length !== dto.departmentIds.length) {
      throw new BadRequestException({
        code: 'INVALID_DEPARTMENT',
        message: 'One or more departments were not found in this workspace.',
      });
    }

    const mode = dto.membershipMode || 'DYNAMIC';
    const selectedJson = dto.selectedUserIds?.length ? JSON.stringify(dto.selectedUserIds) : null;

    for (const dept of departments) {
      await this.prisma.projectDepartment.upsert({
        where: { projectId_departmentId: { projectId, departmentId: dept.id } },
        update: {
          defaultRole: dto.defaultRole || 'MEMBER',
          membershipMode: mode,
          selectedUserIds: selectedJson,
          responsibilities: dto.responsibilities || null,
        },
        create: {
          workspaceId: project.workspaceId,
          projectId,
          departmentId: dept.id,
          defaultRole: dto.defaultRole || 'MEMBER',
          membershipMode: mode,
          selectedUserIds: selectedJson,
          responsibilities: dto.responsibilities || null,
          assignedBy: userId,
        },
      });

      await this.logProjectActivity({
        workspaceId: project.workspaceId,
        projectId,
        actorId: userId,
        activityType: 'project.department.assigned',
        entityType: 'department',
        entityId: dept.id,
        newValue: `${dept.name} (${mode === 'SELECTED_ONLY' ? 'Selected members' : 'Dynamic'})`,
      });
    }

    await this.access.recalculateProjectDepartmentMembers(projectId, userId);

    return this.listDepartments(userId, projectId);
  }

  async updateMemberPermissions(
    userId: string,
    projectId: string,
    targetUserId: string,
    dto: UpdateMemberCustomPermissionsDto,
  ) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');
    const member = await this.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: targetUserId } },
    });
    if (!member) {
      throw new NotFoundException({ code: 'PROJECT_MEMBER_NOT_FOUND', message: 'Project member not found.' });
    }
    const sanitized = await this.access.assertCustomPermissionsWithinWorkspaceCeiling(
      project.workspaceId,
      targetUserId,
      dto.permissions || {},
    );
    const updated = await this.prisma.projectMember.update({
      where: { id: member.id },
      data: { customPermissions: JSON.stringify(sanitized) },
    });
    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.member.permissions_updated',
      entityType: 'member',
      entityId: targetUserId,
    });
    await this.authz?.invalidateAndNotify?.(project.workspaceId, targetUserId, userId, 'PROJECT_ACCESS_REVOKED', true);
    return updated;
  }

  async removeDepartment(userId: string, projectId: string, departmentId: string) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_members');

    const link = await this.prisma.projectDepartment.findUnique({
      where: { projectId_departmentId: { projectId, departmentId } },
      include: { department: { select: { name: true } } },
    });

    if (!link) {
      throw new NotFoundException({ code: 'PROJECT_DEPARTMENT_NOT_FOUND', message: 'Department not assigned to project.' });
    }

    await this.prisma.projectDepartment.delete({ where: { id: link.id } });
    await this.access.recalculateProjectDepartmentMembers(projectId, userId);

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.department.removed',
      entityType: 'department',
      entityId: departmentId,
      previousValue: link.department.name,
    });
    await this.authz?.invalidateAndNotify?.(project.workspaceId, undefined, userId, 'PROJECT_ACCESS_REVOKED', true);

    return { success: true };
  }

  // =====================================================
  // TASK GROUPS / SECTIONS
  // =====================================================

  async listTaskGroups(userId: string, projectId: string, includeArchived = false) {
    await this.access.assertProjectAction(userId, projectId, 'view');

    if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
      return this.devStore.taskGroups.get(projectId) || [];
    }

    const groups = await this.prisma.projectTaskGroup.findMany({
      where: {
        projectId,
        deletedAt: null,
        ...(includeArchived ? {} : { isArchived: false }),
      },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const tasks = await this.prisma.task.findMany({
      where: { projectId, deletedAt: null, isArchived: false },
      select: {
        id: true,
        taskGroupId: true,
        status: { select: { category: true } },
      },
    });

    return groups.map((g) => {
      const groupTasks = tasks.filter((t) => t.taskGroupId === g.id && t.status.category !== 'CANCELLED');
      const done = groupTasks.filter((t) => t.status.category === 'DONE').length;
      const completionPercentage = groupTasks.length > 0 ? Math.round((done / groupTasks.length) * 100) : 0;
      return {
        ...g,
        taskCount: groupTasks.length,
        completedTaskCount: done,
        completionPercentage,
      };
    });
  }

  async createTaskGroup(userId: string, projectId: string, dto: CreateTaskGroupDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_groups');

    if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
      const list = this.devStore.taskGroups.get(projectId) || [];
      const created = {
        id: this.devStore.nextId('grp'),
        workspaceId: project.workspaceId,
        projectId,
        name: dto.name.trim(),
        color: dto.color || '#6366f1',
        sortOrder: dto.sortOrder ?? (list.length + 1) * 100,
        isArchived: false,
        createdBy: userId,
        taskCount: 0,
        completedTaskCount: 0,
        completionPercentage: 0,
      };
      list.push(created);
      this.devStore.taskGroups.set(projectId, list);
      return created;
    }

    const maxSort = await this.prisma.projectTaskGroup.aggregate({
      where: { projectId, deletedAt: null },
      _max: { sortOrder: true },
    });

    const group = await this.prisma.projectTaskGroup.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        name: dto.name.trim(),
        color: dto.color || '#6366f1',
        sortOrder: dto.sortOrder ?? (maxSort._max.sortOrder ?? 0) + 100,
        createdBy: userId,
      },
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.group.created',
      entityType: 'task_group',
      entityId: group.id,
      newValue: group.name,
    });

    return { ...group, taskCount: 0, completedTaskCount: 0, completionPercentage: 0 };
  }

  async updateTaskGroup(userId: string, projectId: string, groupId: string, dto: UpdateTaskGroupDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_groups');

    const existing = await this.prisma.projectTaskGroup.findUnique({ where: { id: groupId } });
    if (!existing || existing.deletedAt || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'TASK_GROUP_NOT_FOUND', message: 'Task group not found.' });
    }

    const updated = await this.prisma.projectTaskGroup.update({
      where: { id: groupId },
      data: {
        name: dto.name?.trim(),
        color: dto.color,
        isCollapsed: dto.isCollapsed,
        isArchived: dto.isArchived,
      },
    });

    if (dto.name && dto.name !== existing.name) {
      await this.logProjectActivity({
        workspaceId: project.workspaceId,
        projectId,
        actorId: userId,
        activityType: 'project.group.renamed',
        entityType: 'task_group',
        entityId: groupId,
        previousValue: existing.name,
        newValue: dto.name,
      });
    }

    return updated;
  }

  async reorderTaskGroups(userId: string, projectId: string, dto: ReorderTaskGroupsDto) {
    await this.access.assertProjectAction(userId, projectId, 'manage_groups');

    await this.prisma.$transaction(
      dto.groupIds.map((gid, index) =>
        this.prisma.projectTaskGroup.updateMany({
          where: { id: gid, projectId, deletedAt: null },
          data: { sortOrder: (index + 1) * 100 },
        }),
      ),
    );

    return this.listTaskGroups(userId, projectId);
  }

  async deleteTaskGroup(userId: string, projectId: string, groupId: string, dto?: DeleteTaskGroupDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_groups');

    const existing = await this.prisma.projectTaskGroup.findUnique({ where: { id: groupId } });
    if (!existing || existing.deletedAt || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'TASK_GROUP_NOT_FOUND', message: 'Task group not found.' });
    }

    let targetGroupId: string | null = null;
    if (dto?.moveTasksToGroupId) {
      if (dto.moveTasksToGroupId === groupId) {
        throw new BadRequestException({ code: 'INVALID_TARGET_GROUP', message: 'Cannot move tasks to the group being deleted.' });
      }
      const target = await this.prisma.projectTaskGroup.findUnique({ where: { id: dto.moveTasksToGroupId } });
      if (!target || target.deletedAt || target.projectId !== projectId) {
        throw new BadRequestException({ code: 'INVALID_TARGET_GROUP', message: 'Target group not found in this project.' });
      }
      targetGroupId = target.id;
    }

    await this.prisma.$transaction([
      // Never delete tasks! Move to targetGroupId or Ungrouped (null)
      this.prisma.task.updateMany({
        where: { projectId, taskGroupId: groupId },
        data: { taskGroupId: targetGroupId },
      }),
      this.prisma.projectTaskGroup.update({
        where: { id: groupId },
        data: { deletedAt: new Date() },
      }),
    ]);

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.group.deleted',
      entityType: 'task_group',
      entityId: groupId,
      previousValue: existing.name,
    });

    return { success: true, movedToGroupId: targetGroupId };
  }

  // =====================================================
  // MILESTONES
  // =====================================================

  async listMilestones(userId: string, projectId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');

    if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
      return this.devStore.milestones.get(projectId) || [];
    }

    const milestones = await this.prisma.milestone.findMany({
      where: { projectId },
      include: {
        responsibleUser: { select: { id: true, displayName: true, avatarUrl: true } },
        tasks: {
          where: { deletedAt: null, isArchived: false },
          include: {
            status: true,
            assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
          },
        },
        attachments: {
          where: { deletedAt: null },
          include: { uploader: { select: { id: true, displayName: true } } },
        },
        predecessors: {
          include: { predecessor: { select: { id: true, title: true, status: true, targetDate: true } } },
        },
        successors: {
          include: { successor: { select: { id: true, title: true, status: true, targetDate: true } } },
        },
      },
      orderBy: [{ sortOrder: 'asc' }, { targetDate: 'asc' }],
    });

    const now = new Date();
    return milestones.map((m) => {
      const totalTasks = m.tasks.filter((t) => t.status.category !== 'CANCELLED').length;
      const completedTasks = m.tasks.filter((t) => t.status.category === 'DONE').length;
      const pendingTasks = totalTasks - completedTasks;
      const isOverdue =
        !['COMPLETED', 'ACHIEVED', 'CANCELLED'].includes(m.status) && new Date(m.targetDate) < now;

      return {
        ...m,
        isOverdue,
        taskStats: {
          totalTasks,
          completedTasks,
          pendingTasks,
        },
      };
    });
  }

  async createMilestone(userId: string, projectId: string, dto: CreateMilestoneDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_milestones');

    if (dto.startDate && new Date(dto.startDate) > new Date(dto.targetDate)) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Milestone start date cannot be after target date.',
      });
    }

    const maxSort = await this.prisma.milestone.aggregate({
      where: { projectId },
      _max: { sortOrder: true },
    });

    const milestone = await this.prisma.milestone.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        title: dto.title.trim(),
        description: dto.description,
        deliverables: dto.deliverables || null,
        startDate: dto.startDate ? new Date(dto.startDate) : null,
        targetDate: new Date(dto.targetDate),
        status: dto.status || 'UPCOMING',
        priority: dto.priority || 'MEDIUM',
        responsibleUserId: dto.responsibleUserId || null,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
        requiresClientApproval: dto.requiresClientApproval ?? false,
        sortOrder: (maxSort._max.sortOrder ?? 0) + 100,
        createdBy: userId,
      },
    });

    if (dto.taskIds && dto.taskIds.length > 0) {
      await this.prisma.task.updateMany({
        where: { id: { in: dto.taskIds }, projectId, deletedAt: null },
        data: { milestoneId: milestone.id },
      });
    }

    await this.progress.recalculateProjectProgress(projectId);

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'milestone.created',
      entityType: 'milestone',
      entityId: milestone.id,
      newValue: milestone.title,
    });

    return milestone;
  }

  async updateMilestone(userId: string, projectId: string, milestoneId: string, dto: UpdateMilestoneDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_milestones');

    const existing = await this.prisma.milestone.findUnique({ where: { id: milestoneId } });
    if (!existing || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'MILESTONE_NOT_FOUND', message: 'Milestone not found.' });
    }

    const nextStart = dto.startDate !== undefined ? (dto.startDate ? new Date(dto.startDate) : null) : existing.startDate;
    const nextTarget = dto.targetDate ? new Date(dto.targetDate) : existing.targetDate;
    if (nextStart && nextStart > nextTarget) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Milestone start date cannot be after target date.',
      });
    }

    // Prevent silently completing a milestone with unfinished tasks or pending required client approval
    const isCompleting = dto.status && ['COMPLETED', 'ACHIEVED'].includes(dto.status) && !['COMPLETED', 'ACHIEVED'].includes(existing.status);
    if (isCompleting) {
      if ((existing as any).requiresClientApproval && (existing as any).clientApprovalStatus !== 'APPROVED') {
        throw new BadRequestException({
          code: 'MILESTONE_CLIENT_APPROVAL_REQUIRED',
          message: 'Milestone requires client deliverable approval before marking as completed.',
        });
      }
      const incompleteCount = await this.prisma.task.count({
        where: {
          milestoneId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        },
      });
      if (incompleteCount > 0 && !dto.forceCompleteWithPendingTasks) {
        throw new BadRequestException({
          code: 'MILESTONE_HAS_INCOMPLETE_TASKS',
          message: `This milestone still has ${incompleteCount} incomplete task(s). Complete them first or confirm manual milestone completion.`,
          incompleteTaskCount: incompleteCount,
        });
      }
      await this.approvalGate?.milestone(userId, { id: milestoneId, projectId, workspaceId: existing.workspaceId, title: existing.title }, dto.status!);
    }

    const data = {
      title: dto.title?.trim(),
      description: dto.description !== undefined ? dto.description : undefined,
      deliverables: dto.deliverables !== undefined ? dto.deliverables : undefined,
      startDate: dto.startDate !== undefined ? (dto.startDate ? new Date(dto.startDate) : null) : undefined,
      targetDate: dto.targetDate ? new Date(dto.targetDate) : undefined,
      completionDate: isCompleting
        ? new Date()
        : dto.completionDate !== undefined
          ? (dto.completionDate ? new Date(dto.completionDate) : null)
          : undefined,
      status: dto.status,
      priority: dto.priority,
      responsibleUserId: dto.responsibleUserId !== undefined ? dto.responsibleUserId : undefined,
      visibility: dto.visibility,
      visibleClientIds:
        dto.visibleClientIds !== undefined
          ? dto.visibleClientIds.length > 0
            ? JSON.stringify(dto.visibleClientIds)
            : null
          : undefined,
      requiresClientApproval: dto.requiresClientApproval,
      progress: dto.progress,
    };
    // Phase 04: completing checks again what it was decided on, under locks. The milestone row also serialises client
    // sign-off changes (they write it), and its tasks are held FOR SHARE so that none is reopened in between. Of two
    // completions at once the second changes nothing and announces nothing.
    const written = !isCompleting
      ? {
        milestone: await this.prisma.milestone.update({ where: { id: milestoneId }, data }),
        repeated: false,
      }
      : await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM milestones WHERE id = ${milestoneId} FOR UPDATE`;
        await tx.$queryRaw`SELECT id FROM tasks WHERE milestone_id = ${milestoneId} AND deleted_at IS NULL FOR SHARE`;
        const now = await tx.milestone.findUniqueOrThrow({ where: { id: milestoneId } });
        if (['COMPLETED', 'ACHIEVED'].includes(now.status))
          return { milestone: now, repeated: true };
        if (now.requiresClientApproval && now.clientApprovalStatus !== 'APPROVED') {
          throw new BadRequestException({
            code: 'MILESTONE_CLIENT_APPROVAL_REQUIRED',
            message:
              'Milestone requires client deliverable approval before marking as completed.',
          });
        }
        const open = await tx.task.count({
          where: {
            milestoneId,
            deletedAt: null,
            isArchived: false,
            status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          },
        });
        if (open > 0 && !dto.forceCompleteWithPendingTasks) {
          throw new BadRequestException({
            code: 'MILESTONE_HAS_INCOMPLETE_TASKS',
            message: `This milestone still has ${open} incomplete task(s). Complete them first or confirm manual milestone completion.`,
            incompleteTaskCount: open,
          });
        }
        return {
          milestone: await tx.milestone.update({ where: { id: milestoneId }, data }),
          repeated: false,
        };
      });
    const updated = written.milestone;
    if (written.repeated) return updated;

    await this.progress.recalculateProjectProgress(projectId);

    if (isCompleting) {
      await this.logProjectActivity({
        workspaceId: project.workspaceId,
        projectId,
        actorId: userId,
        activityType: 'milestone.completed',
        entityType: 'milestone',
        entityId: milestoneId,
        newValue: updated.title,
      });

      await this.outboxService?.recordEvent({
        eventType: 'milestone.completed',
        workspaceId: project.workspaceId,
        actorId: userId,
        resourceType: 'milestone',
        resourceId: milestoneId,
        resourceVersion: 1,
        data: {
          projectId,
          projectName: project.name,
          milestoneId,
          milestoneTitle: updated.title,
          responsibleUserId: updated.responsibleUserId,
        },
      });
    }

    return updated;
  }

  async reorderMilestones(userId: string, projectId: string, dto: ReorderMilestonesDto) {
    await this.access.assertProjectAction(userId, projectId, 'manage_milestones');

    await this.prisma.$transaction(
      dto.milestoneIds.map((id, idx) =>
        this.prisma.milestone.updateMany({
          where: { id, projectId },
          data: { sortOrder: (idx + 1) * 100 },
        }),
      ),
    );

    return this.listMilestones(userId, projectId);
  }

  async assignTasksToMilestone(
    userId: string,
    projectId: string,
    milestoneId: string,
    dto: AssignMilestoneTasksDto,
  ) {
    await this.access.assertProjectAction(userId, projectId, 'manage_milestones');

    const ms = await this.prisma.milestone.findUnique({ where: { id: milestoneId } });
    if (!ms || ms.projectId !== projectId) {
      throw new NotFoundException({ code: 'MILESTONE_NOT_FOUND', message: 'Milestone not found.' });
    }

    await this.prisma.task.updateMany({
      where: { id: { in: dto.taskIds }, projectId, deletedAt: null },
      data: { milestoneId },
    });

    await this.progress.recalculateProjectProgress(projectId);
    return { success: true };
  }

  async deleteMilestone(userId: string, projectId: string, milestoneId: string) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_milestones');

    const ms = await this.prisma.milestone.findUnique({ where: { id: milestoneId } });
    if (!ms || ms.projectId !== projectId) {
      throw new NotFoundException({ code: 'MILESTONE_NOT_FOUND', message: 'Milestone not found.' });
    }

    await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { milestoneId }, data: { milestoneId: null } }),
      this.prisma.milestone.delete({ where: { id: milestoneId } }),
    ]);

    await this.progress.recalculateProjectProgress(projectId);

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'milestone.deleted',
      entityType: 'milestone',
      entityId: milestoneId,
      previousValue: ms.title,
    });

    return { success: true };
  }

  // =====================================================
  // FILES & ATTACHMENTS
  // =====================================================

  async listFiles(userId: string, projectId: string, filters?: { search?: string; mimePrefix?: string; uploadedBy?: string }) {
    try {
      await this.access.assertProjectAction(userId, projectId, 'view');
      if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
        return [];
      }

      const [projectFiles, taskFiles] = await Promise.all([
        this.prisma.projectAttachment.findMany({
          where: { projectId, deletedAt: null },
          include: {
            uploader: { select: { id: true, displayName: true, avatarUrl: true } },
            milestone: { select: { id: true, title: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
        this.prisma.taskAttachment.findMany({
          where: { deletedAt: null, task: { projectId, deletedAt: null } },
          include: {
            uploader: { select: { id: true, displayName: true, avatarUrl: true } },
            task: { select: { id: true, taskKey: true, title: true } },
          },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

      const combined = [
        ...projectFiles.map((f) => ({ ...f, source: 'PROJECT' as const })),
        ...taskFiles.map((f) => ({ ...f, source: 'TASK' as const, projectId })),
      ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      return combined.filter((f) => {
        if (filters?.uploadedBy && f.uploadedBy !== filters.uploadedBy) return false;
        if (filters?.mimePrefix && !f.mimeType.startsWith(filters.mimePrefix)) return false;
        if (filters?.search?.trim()) {
          const q = filters.search.trim().toLowerCase();
          if (!f.originalFileName.toLowerCase().includes(q)) return false;
        }
        return true;
      });
    } catch (err: any) {
      if (!(err instanceof HttpException) && (err.code === 'P1001' || err.message?.includes('database server') || isLocalRuntime())) {
        return [];
      }
      throw err;
    }
  }

  private async createProjectAttachmentValidated(params: {
    userId: string;
    workspaceId: string;
    projectId: string;
    dto: CreateProjectFileDto;
    milestoneId: string | null;
    category: string;
    description: string | null;
    visibility: string;
    visibleClientIds: string | null;
    downloadEnabled: boolean;
    versionNumber?: number;
    versionGroupId?: string | null;
  }) {
    const {
      userId,
      workspaceId,
      projectId,
      dto,
      milestoneId,
      category,
      description,
      visibility,
      visibleClientIds,
      downloadEnabled,
      versionNumber,
      versionGroupId,
    } = params;

    if (!dto.contentBase64) {
      throw new BadRequestException({
        code: 'MISSING_UPLOAD_CONTENT',
        message: 'File contentBase64 payload is required.',
      });
    }
    if (!this.platformStorage) {
      throw storageProviderUnavailable();
    }

    const inspected = inspectAndValidateUpload({
      originalFileName: dto.originalFileName,
      mimeType: dto.mimeType,
      contentBase64: dto.contentBase64,
      maxBytes: DEFAULT_MAX_UPLOAD_BYTES,
      allowedExtensions: ALLOWED_FILE_EXTENSIONS,
    });

    const executeCreate = async () => {
      const stored = await this.platformStorage!.uploadFile({
        workspaceId,
        ownerUserId: userId,
        entityType: 'PROJECT_ATTACHMENT',
        entityId: projectId,
        originalFileName: inspected.cleanFileName,
        mimeType: inspected.verifiedMimeType,
        buffer: inspected.buffer,
        visibility,
        isPrivate: true,
        skipQuotaCheck: true,
      });

      try {
        return await this.prisma.projectAttachment.create({
          data: {
            workspaceId,
            projectId,
            milestoneId,
            uploadedBy: userId,
            storageKey: stored.storageKey,
            storageProvider: stored.providerKey,
            storageBucket: stored.bucketName,
            originalFileName: stored.originalFileName,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            checksum: stored.checksumSha256,
            category,
            description,
            ...(versionNumber !== undefined ? { versionNumber } : {}),
            ...(versionGroupId !== undefined ? { versionGroupId } : {}),
            visibility,
            visibleClientIds,
            downloadEnabled,
          },
          include: {
            uploader: { select: { id: true, displayName: true, avatarUrl: true } },
          },
        });
      } catch (err) {
        await this.platformStorage!
          .deleteObject({
            providerKey: stored.providerKey,
            storageKey: stored.storageKey,
            bucketName: stored.bucketName,
            assetId: stored.assetId,
          })
          .catch(() => undefined);
        throw err;
      }
    };

    if (this.entitlements && typeof this.entitlements.withStorageReservation === 'function') {
      return this.entitlements.withStorageReservation(workspaceId, inspected.sizeBytes, executeCreate);
    }
    await this.entitlements?.assertStorage(workspaceId, inspected.sizeBytes);
    return executeCreate();
  }

  async uploadFile(userId: string, projectId: string, dto: CreateProjectFileDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_files');

    const attachment = await this.createProjectAttachmentValidated({
      userId,
      workspaceId: project.workspaceId,
      projectId,
      dto,
      milestoneId: dto.milestoneId || null,
      category: dto.category || 'GENERAL',
      description: dto.description?.trim() || null,
      visibility: dto.visibility || 'INTERNAL_ONLY',
      visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
      downloadEnabled: dto.downloadEnabled ?? true,
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.file.uploaded',
      entityType: 'file',
      entityId: attachment.id,
      newValue: attachment.originalFileName,
      visibility: dto.visibility || 'INTERNAL_ONLY',
      visibleClientIds: dto.visibleClientIds || null,
    });

    return attachment;
  }

  async updateFileMetadata(
    userId: string,
    projectId: string,
    fileId: string,
    dto: UpdateProjectFileDto,
  ) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_files');
    const file = await this.prisma.projectAttachment.findUnique({ where: { id: fileId } });
    if (!file || file.deletedAt || file.projectId !== projectId) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });
    }
    const updated = await this.prisma.projectAttachment.update({
      where: { id: fileId },
      data: {
        category: dto.category,
        description: dto.description !== undefined ? dto.description : undefined,
        visibility: dto.visibility,
        visibleClientIds:
          dto.visibleClientIds !== undefined
            ? dto.visibleClientIds.length > 0
              ? JSON.stringify(dto.visibleClientIds)
              : null
            : undefined,
        downloadEnabled: dto.downloadEnabled,
      },
      include: { uploader: { select: { id: true, displayName: true, avatarUrl: true } } },
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.file.visibility_updated',
      entityType: 'file',
      entityId: fileId,
      newValue: `${file.originalFileName} (${updated.visibility})`,
      visibility: updated.visibility === 'INTERNAL_ONLY' ? 'INTERNAL_ONLY' : 'CLIENT_VISIBLE',
    });

    return updated;
  }

  async uploadFileVersion(
    userId: string,
    projectId: string,
    parentFileId: string,
    dto: CreateProjectFileDto,
  ) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_files');
    const parent = await this.prisma.projectAttachment.findUnique({ where: { id: parentFileId } });
    if (!parent || parent.deletedAt || parent.projectId !== projectId) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'Original file not found.' });
    }

    const versionGroupId = parent.versionGroupId || parent.id;
    const maxVersion = await this.prisma.projectAttachment.aggregate({
      where: { projectId, OR: [{ id: parentFileId }, { versionGroupId }] },
      _max: { versionNumber: true },
    });
    const nextVersion = (maxVersion._max.versionNumber ?? 1) + 1;

    const created = await this.createProjectAttachmentValidated({
      userId,
      workspaceId: project.workspaceId,
      projectId,
      dto,
      milestoneId: dto.milestoneId ?? parent.milestoneId,
      category: dto.category || parent.category,
      description: dto.description || parent.description,
      visibility: dto.visibility || parent.visibility,
      visibleClientIds: parent.visibleClientIds,
      downloadEnabled: dto.downloadEnabled ?? parent.downloadEnabled,
      versionNumber: nextVersion,
      versionGroupId,
    });

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.file.version_uploaded',
      entityType: 'file',
      entityId: created.id,
      newValue: `${created.originalFileName} (v${nextVersion})`,
    });

    return created;
  }

  async downloadFile(userId: string, projectId: string, fileId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');

    const projectFile = await this.prisma.projectAttachment.findUnique({
      where: { id: fileId },
    });
    if (projectFile && !projectFile.deletedAt && projectFile.projectId === projectId) {
      let buffer: Buffer | null = null;
      if (this.platformStorage && projectFile.storageKey) {
        buffer = await this.platformStorage
          .downloadObject({
            providerKey: projectFile.storageProvider || 'LOCAL_STORAGE',
            storageKey: projectFile.storageKey,
            bucketName: projectFile.storageBucket || null,
          })
          .catch(() => null);
      }
      if (!buffer && projectFile.storageKey) {
        try {
          const cleanKey = normalizeAndValidateStorageKey(projectFile.storageKey).replace(/^uploads\//, '');
          const fullPath = resolveContainedStoragePath(this.uploadsRoot, cleanKey);
          buffer = fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null;
        } catch {
          buffer = null;
        }
      }
      return {
        file: projectFile,
        buffer,
      };
    }

    const taskFile = await this.prisma.taskAttachment.findUnique({
      where: { id: fileId },
      include: {
        task: {
          select: {
            id: true,
            workspaceId: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
          },
        },
      },
    });
    if (taskFile && !taskFile.deletedAt && taskFile.task && !taskFile.task.deletedAt && taskFile.task.projectId === projectId) {
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.access, devStore: this.devStore },
        userId,
        taskFile.task,
        { permission: PermissionKey.ATTACHMENT_READ },
      );
      let buffer: Buffer | null = null;
      if (this.platformStorage && taskFile.storageKey) {
        buffer = await this.platformStorage
          .downloadObject({
            providerKey: taskFile.storageProvider || 'LOCAL_STORAGE',
            storageKey: taskFile.storageKey,
            bucketName: taskFile.storageBucket || null,
          })
          .catch(() => null);
      }
      return { file: taskFile, buffer };
    }

    throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found in this project.' });
  }

  async deleteFile(userId: string, projectId: string, fileId: string) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'manage_files');

    const file = await this.prisma.projectAttachment.findUnique({ where: { id: fileId } });
    if (!file || file.deletedAt || file.projectId !== projectId) {
      throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });
    }

    await this.prisma.projectAttachment.update({
      where: { id: fileId },
      data: { deletedAt: new Date() },
    });
    if (file.storageKey && typeof (this.prisma as any).storedFileAsset?.updateMany === 'function') {
      const remainingRefs = await this.prisma.projectAttachment
        .count({ where: { workspaceId: project.workspaceId, storageKey: file.storageKey, deletedAt: null } })
        .catch(() => 1);
      if (remainingRefs === 0) {
        await (this.prisma as any).storedFileAsset
          .updateMany({
            where: {
              workspaceId: project.workspaceId,
              storageKey: file.storageKey,
              entityType: 'PROJECT_ATTACHMENT',
              deletedAt: null,
            },
            data: { deletedAt: new Date() },
          })
          .catch(() => undefined);
      }
    }

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.file.removed',
      entityType: 'file',
      entityId: fileId,
      previousValue: file.originalFileName,
    });

    return { success: true };
  }

  async addMilestoneDependency(userId: string, projectId: string, milestoneId: string, dto: MilestoneDependencyDto) {
    await this.access.assertProjectAction(userId, projectId, 'manage_milestones');
    if (milestoneId === dto.dependsOnMilestoneId) {
      throw new BadRequestException({ code: 'MILESTONE_CYCLE', message: 'A milestone cannot depend on itself.' });
    }
    return (this.prisma as any).milestoneDependency.upsert({
      where: {
        predecessorId_successorId: { predecessorId: dto.dependsOnMilestoneId, successorId: milestoneId },
      },
      create: { projectId, predecessorId: dto.dependsOnMilestoneId, successorId: milestoneId },
      update: {},
    });
  }

  async removeMilestoneDependency(userId: string, projectId: string, milestoneId: string, dependsOnMilestoneId: string) {
    await this.access.assertProjectAction(userId, projectId, 'manage_milestones');
    await (this.prisma as any).milestoneDependency.deleteMany({
      where: { projectId, predecessorId: dependsOnMilestoneId, successorId: milestoneId },
    });
    return { success: true };
  }

  // =====================================================
  // PROJECT COMMENTS & DISCUSSIONS
  // =====================================================

  async listProjectComments(
    userId: string,
    projectId: string,
    filters?: { search?: string; visibility?: string },
  ) {
    try {
      await this.access.assertProjectAction(userId, projectId, 'view');
      if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
        return { comments: [], lastReadAt: null };
      }

      const [comments, readCursor] = await Promise.all([
        (this.prisma as any).projectComment.findMany({
          where: {
            projectId,
            deletedAt: null,
            parentCommentId: null,
            ...(filters?.visibility ? { visibility: filters.visibility } : {}),
          },
          include: {
            author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
            mentions: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
            reactions: { include: { user: { select: { id: true, displayName: true } } } },
            attachments: { where: { deletedAt: null } },
            replies: {
              where: { deletedAt: null },
              include: {
                author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
                reactions: { include: { user: { select: { id: true, displayName: true } } } },
                attachments: { where: { deletedAt: null } },
              },
              orderBy: { createdAt: 'asc' },
            },
          },
          orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
        }),
        (this.prisma as any).projectCommentRead.findUnique({
          where: { projectId_userId: { projectId, userId } },
        }),
      ]);

      const q = filters?.search?.trim().toLowerCase();
      const filtered = q
        ? comments.filter(
          (c: any) =>
            c.content.toLowerCase().includes(q) ||
            c.author?.displayName?.toLowerCase().includes(q) ||
            c.replies?.some((r: any) => r.content.toLowerCase().includes(q)),
        )
        : comments;

      return {
        comments: filtered.map((c: any) => ({
          ...c,
          isUnread: !readCursor || new Date(c.createdAt) > new Date(readCursor.lastReadAt),
        })),
        lastReadAt: readCursor?.lastReadAt || null,
      };
    } catch (err: any) {
      if (!(err instanceof HttpException) && (err.code === 'P1001' || err.message?.includes('database server') || isLocalRuntime())) {
        return { comments: [], lastReadAt: null };
      }
      throw err;
    }
  }

  async createProjectComment(userId: string, projectId: string, dto: ProjectCommentDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'view');

    const comment = await (this.prisma as any).projectComment.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        authorId: userId,
        parentCommentId: dto.parentCommentId || null,
        content: dto.content.trim(),
        visibility: dto.visibility || 'INTERNAL_ONLY',
        visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
      },
      include: {
        author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
      },
    });

    if (dto.attachmentIds?.length) {
      await this.prisma.projectAttachment.updateMany({
        where: { id: { in: dto.attachmentIds }, projectId },
        data: {
          commentId: comment.id,
          visibility: dto.visibility || 'INTERNAL_ONLY',
          visibleClientIds: dto.visibleClientIds?.length ? JSON.stringify(dto.visibleClientIds) : null,
        },
      });
    }

    const mentionMatches = Array.from(dto.content.matchAll(/@([a-f0-9-]{36})/gi));
    const mentionedUserIds = Array.from(new Set(mentionMatches.map((m) => m[1])));
    for (const mentionedUserId of mentionedUserIds) {
      await (this.prisma as any).projectCommentMention
        .create({ data: { commentId: comment.id, mentionedUserId } })
        .catch(() => { });
      await this.outboxService?.recordEvent({
        eventType: 'project.comment.mention',
        workspaceId: project.workspaceId,
        actorId: userId,
        resourceType: 'project',
        resourceId: projectId,
        resourceVersion: 1,
        data: {
          projectId,
          projectName: project.name,
          mentionedUserId,
          commentId: comment.id,
          authorName: comment.author?.displayName,
        },
      });
    }

    await this.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.comment.added',
      entityType: 'comment',
      entityId: comment.id,
      newValue: dto.content.trim().slice(0, 80),
      visibility: dto.visibility || 'INTERNAL_ONLY',
      visibleClientIds: dto.visibleClientIds || null,
    });

    await this.outboxService?.recordEvent({
      eventType: 'project.comment.created',
      workspaceId: project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: projectId,
      resourceVersion: 1,
      data: {
        projectId,
        projectName: project.name,
        commentId: comment.id,
        visibility: dto.visibility || 'INTERNAL_ONLY',
        authorName: comment.author?.displayName,
      },
    });

    return comment;
  }

  async updateProjectComment(
    userId: string,
    projectId: string,
    commentId: string,
    dto: UpdateProjectCommentDto,
  ) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    const existing = await (this.prisma as any).projectComment.findUnique({ where: { id: commentId } });
    if (!existing || existing.deletedAt || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Project comment not found.' });
    }
    if (existing.authorId !== userId) {
      await this.access.assertProjectAction(userId, projectId, 'edit_project');
    }

    return (this.prisma as any).projectComment.update({
      where: { id: commentId },
      data: {
        content: dto.content !== undefined ? dto.content.trim() : undefined,
        visibility: dto.visibility,
        visibleClientIds:
          dto.visibleClientIds !== undefined
            ? dto.visibleClientIds.length > 0
              ? JSON.stringify(dto.visibleClientIds)
              : null
            : undefined,
        isEdited: dto.content !== undefined ? true : existing.isEdited,
        editedAt: dto.content !== undefined ? new Date() : existing.editedAt,
      },
    });
  }

  async deleteProjectComment(userId: string, projectId: string, commentId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    const existing = await (this.prisma as any).projectComment.findUnique({ where: { id: commentId } });
    if (!existing || existing.deletedAt || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Project comment not found.' });
    }
    if (existing.authorId !== userId) {
      await this.access.assertProjectAction(userId, projectId, 'edit_project');
    }
    await (this.prisma as any).projectComment.update({
      where: { id: commentId },
      data: { deletedAt: new Date() },
    });
    return { success: true };
  }

  async toggleProjectCommentReaction(
    userId: string,
    projectId: string,
    commentId: string,
    emoji: string,
  ) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    const existing = await (this.prisma as any).projectCommentReaction.findUnique({
      where: { commentId_userId_emoji: { commentId, userId, emoji } },
    });
    if (existing) {
      await (this.prisma as any).projectCommentReaction.delete({ where: { id: existing.id } });
      return { action: 'REMOVED', emoji };
    }
    const created = await (this.prisma as any).projectCommentReaction.create({
      data: { commentId, userId, emoji },
    });
    return { action: 'ADDED', emoji, reaction: created };
  }

  async togglePinProjectComment(userId: string, projectId: string, commentId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    const existing = await (this.prisma as any).projectComment.findUnique({ where: { id: commentId } });
    if (!existing || existing.deletedAt || existing.projectId !== projectId) {
      throw new NotFoundException({ code: 'COMMENT_NOT_FOUND', message: 'Project comment not found.' });
    }
    return (this.prisma as any).projectComment.update({
      where: { id: commentId },
      data: { isPinned: !existing.isPinned },
    });
  }

  async markProjectCommentsRead(userId: string, projectId: string) {
    await this.access.assertProjectAction(userId, projectId, 'view');
    return (this.prisma as any).projectCommentRead.upsert({
      where: { projectId_userId: { projectId, userId } },
      create: { projectId, userId, lastReadAt: new Date() },
      update: { lastReadAt: new Date() },
    });
  }

  // =====================================================
  // ACTIVITY FEED & TEMPLATES
  // =====================================================

  async listActivity(userId: string, projectId: string, query?: number | ProjectActivityQueryDto) {
    try {
      const { project: p } = await this.access.assertProjectAction(userId, projectId, 'view');
      await this.access.assertSection(userId, p.workspaceId, PermissionKey.ACTIVITY_VIEW);
      if (this.devStore?.projects.has(projectId) && this.devStore.isDevModeActive()) {
        return [];
      }
      const opts: ProjectActivityQueryDto = typeof query === 'number' ? { limit: query } : query || {};

      const where: any = { projectId };
      if (opts.actorId) where.actorId = opts.actorId;
      if (opts.activityType) where.activityType = { contains: opts.activityType, mode: 'insensitive' };
      if (opts.dateFrom || opts.dateTo) {
        where.createdAt = {};
        if (opts.dateFrom) where.createdAt.gte = new Date(opts.dateFrom);
        if (opts.dateTo) where.createdAt.lte = new Date(opts.dateTo);
      }

      return await this.prisma.projectActivity.findMany({
        where,
        include: {
          actor: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: Math.min(opts.limit || 100, 300),
      });
    } catch (err: any) {
      if (!(err instanceof HttpException) && (err.code === 'P1001' || err.message?.includes('database server') || isLocalRuntime())) {
        return [];
      }
      throw err;
    }
  }

  async saveAsTemplate(userId: string, projectId: string, dto: SaveProjectTemplateDto) {
    const { project } = await this.access.assertProjectAction(userId, projectId, 'view');

    const [groups, tasks, milestones, labels] = await Promise.all([
      this.prisma.projectTaskGroup.findMany({
        where: { projectId, deletedAt: null, isArchived: false },
        orderBy: { sortOrder: 'asc' },
      }),
      dto.includeTasks !== false
        ? this.prisma.task.findMany({
          where: { projectId, deletedAt: null, isArchived: false, parentTaskId: null },
          include: { checklists: { include: { items: true } } },
          orderBy: { sortOrder: 'asc' },
        })
        : Promise.resolve([]),
      dto.includeMilestones !== false
        ? this.prisma.milestone.findMany({ where: { projectId }, orderBy: { sortOrder: 'asc' } })
        : Promise.resolve([]),
      this.prisma.projectLabel.findMany({
        where: { projectId },
        include: { label: true },
      }),
    ]);

    const templateData = {
      defaultPriority: project.priority,
      defaultProgressMode: project.progressMode,
      taskGroups: groups.map((g) => ({ name: g.name, color: g.color, sortOrder: g.sortOrder })),
      milestones: milestones.map((m) => ({
        title: m.title,
        description: m.description,
        priority: m.priority,
        sortOrder: m.sortOrder,
      })),
      tasks: tasks.map((t: any) => ({
        title: t.title,
        description: t.description,
        priority: t.priority,
        estimatedMinutes: t.estimatedMinutes,
        groupName: groups.find((g) => g.id === t.taskGroupId)?.name || null,
        checklists: (t.checklists || []).map((cl: any) => ({
          title: cl.title,
          items: (cl.items || []).map((i: any) => ({ title: i.title })),
        })),
      })),
      tags: labels.map((l) => ({ name: l.label.name, color: l.label.color })),
    };

    const template = await this.prisma.projectTemplate.create({
      data: {
        workspaceId: project.workspaceId,
        name: dto.name.trim(),
        description: dto.description || project.description,
        category: dto.category || 'general',
        icon: project.icon || '📁',
        color: project.color || '#4f46e5',
        templateData: JSON.stringify(templateData),
        createdBy: userId,
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: project.workspaceId,
      action: 'project.template.created',
      resourceType: 'project_template',
      resourceId: template.id,
      metadata: { sourceProjectId: projectId, name: template.name },
    });

    return template;
  }

  async listTemplates(workspaceId: string, userId?: string) {
    if (userId) {
      await this.access.getAccessibleProjectIds(userId, workspaceId);
    }
    return this.prisma.projectTemplate.findMany({
      where: { workspaceId },
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'desc' }],
    });
  }
}
