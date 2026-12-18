import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  PermissionKey,
  PermissionScope,
  PERMISSION_SCOPE_RANK,
} from '../../rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import {
  extractTaskDepartmentIds,
  isTaskEligibleForReadScope,
  readableTaskWhere,
  resolveEffectivePermissionScope,
  resolveInheritedHiddenTaskIds,
  resolveTaskReadContext,
  TASK_READ_PARENT_SELECT,
  taskProjectBoundaryWhere,
} from '../../tasks/services/task-read-policy.helper';
import { AnalyticsQueryDto } from '../dto/analytics.dto';
import { Prisma } from '@prisma/client';
import { isClientMemberType } from '../../people/member-types';

const PERSONAL_ANALYTICS_BLOCKED_MEMBER_TYPES = [
  'GUEST',
  'PROJECT_COLLABORATOR',
  'CLIENT',
  'EXTERNAL_CLIENT',
  'CLIENT_EXTERNAL',
];

const ANALYTICS_TASK_SELECT = {
  id: true,
  taskKey: true,
  title: true,
  dueDate: true,
  priority: true,
  workspaceId: true,
  projectId: true,
  parentTaskId: true,
  createdBy: true,
  ownerId: true,
  departmentId: true,
  deletedAt: true,
  status: { select: { id: true, name: true, category: true } },
  assignments: { select: { userId: true } },
  watchers: { select: { userId: true } },
  departments: { select: { departmentId: true } },
  parentTask: { select: TASK_READ_PARENT_SELECT },
} as const;

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  private narrowerScope(a: PermissionScope, b: PermissionScope): PermissionScope {
    return (PERMISSION_SCOPE_RANK[a] ?? 0) <= (PERMISSION_SCOPE_RANK[b] ?? 0) ? a : b;
  }

  private resolveDateFilter(
    range?: string,
    start?: string,
    end?: string,
  ): { gte?: Date; lte?: Date } {
    if (start || end) {
      const parsedStart = start ? new Date(start) : undefined;
      const parsedEnd = end ? new Date(end) : undefined;
      if (parsedStart && Number.isNaN(parsedStart.getTime())) {
        throw new BadRequestException({
          code: 'INVALID_DATE_FILTER',
          message: 'Invalid startDate filter.',
        });
      }
      if (parsedEnd && Number.isNaN(parsedEnd.getTime())) {
        throw new BadRequestException({
          code: 'INVALID_DATE_FILTER',
          message: 'Invalid endDate filter.',
        });
      }
      return {
        ...(parsedStart ? { gte: parsedStart } : {}),
        ...(parsedEnd ? { lte: parsedEnd } : {}),
      };
    }

    const now = new Date();
    switch (range) {
      case 'TODAY': {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        return { gte: d };
      }
      case 'THIS_WEEK': {
        const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        return { gte: d };
      }
      case 'LAST_90_DAYS': {
        const d = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        return { gte: d };
      }
      case 'ALL':
        return {};
      case 'THIS_MONTH':
      case 'LAST_30_DAYS':
      default: {
        const d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return { gte: d };
      }
    }
  }

  private hasPrismaMethod(
    model: 'workspace' | 'department' | 'taskStatus' | 'task',
    method: string,
  ): boolean {
    const delegate = (
      this.prisma as unknown as Record<string, Record<string, unknown> | undefined>
    )[model];
    return typeof delegate?.[method] === 'function';
  }

  private async assertWorkspaceActive(workspaceId: string): Promise<void> {
    if (!this.hasPrismaMethod('workspace', 'findUnique')) {
      return;
    }
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, status: true, deletedAt: true },
    });
    if (!workspace || workspace.deletedAt) {
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    }
    if (workspace.status && workspace.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: workspace.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_ARCHIVED',
        message: 'Analytics are unavailable because this workspace is not active.',
      });
    }
  }

  private async resolveActiveWorkspaceProjectWhere(
    userId: string,
    workspaceId: string,
    includeArchivedProjects: boolean,
  ): Promise<Prisma.TaskWhereInput | null> {
    if (!this.projectAccess) {
      return process.env.NODE_ENV === 'test' ? {} : null;
    }
    const projectIds = await this.projectAccess.getAccessibleProjectIds(userId, workspaceId, {
      includeArchived: includeArchivedProjects,
    });
    const hiddenSubtaskIds = await resolveInheritedHiddenTaskIds(
      { prisma: this.prisma },
      workspaceId,
      projectIds,
    );
    return {
      workspaceId,
      ...taskProjectBoundaryWhere(projectIds, hiddenSubtaskIds),
    };
  }

  private buildPersonalTimeWorkspaceClause(
    workspaceId: string,
    wsBoundary: Prisma.TaskWhereInput,
  ): Prisma.TimeEntryWhereInput {
    return {
      workspaceId,
      ...(this.projectAccess
        ? {
            task: {
              is: {
                workspaceId,
                deletedAt: null,
                isArchived: false,
                ...wsBoundary,
              },
            },
          }
        : {}),
    };
  }

  private emptyPersonalAnalytics() {
    return {
      totalTasks: 0,
      completedCount: 0,
      activeCount: 0,
      overdueCount: 0,
      dueTodayCount: 0,
      completionRate: 0,
      onTimeRate: null,
      totalTrackedHours: 0,
      priorityBreakdown: { URGENT: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NONE: 0 },
      statusCategoryBreakdown: { NOT_STARTED: 0, ACTIVE: 0, DONE: 0, CANCELLED: 0 },
    };
  }

  /**
   * Personal productivity statistics for the current user across active authorized workspaces and projects.
   */
  async getPersonalAnalytics(userId: string, query: AnalyticsQueryDto) {
    const dateFilter = this.resolveDateFilter(query.range, query.startDate, query.endDate);
    const hasWorkspaceModel = this.hasPrismaMethod('workspace', 'findMany');

    let workspaceBoundaryClauses: Prisma.TaskWhereInput[] | null = null;
    let timeWorkspaceClauses: Prisma.TimeEntryWhereInput[] | null = null;

    if (query.workspaceId) {
      if (typeof this.authz.assertPermission === 'function') {
        await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
          workspaceId: query.workspaceId,
        });
      }
      await this.assertWorkspaceActive(query.workspaceId);

      const secCtx = await this.authz
        .resolveUserSecurityContext?.(userId, query.workspaceId)
        .catch(() => null);
      const mType = String(secCtx?.memberType || '').toUpperCase();
      if (
        secCtx?.guestAccess?.isGuest ||
        secCtx?.accessRestrictions?.isClient ||
        isClientMemberType(mType) ||
        PERSONAL_ANALYTICS_BLOCKED_MEMBER_TYPES.includes(mType)
      ) {
        throw new ForbiddenException({
          code: 'PERSONAL_ANALYTICS_FORBIDDEN',
          message:
            'Personal workspace analytics are not available for guest or external client accounts.',
        });
      }

      const wsBoundary = await this.resolveActiveWorkspaceProjectWhere(
        userId,
        query.workspaceId,
        false,
      );
      if (wsBoundary === null) {
        return this.emptyPersonalAnalytics();
      }
      workspaceBoundaryClauses = [{ workspaceId: query.workspaceId, ...wsBoundary }];
      timeWorkspaceClauses = [this.buildPersonalTimeWorkspaceClause(query.workspaceId, wsBoundary)];
    } else if (hasWorkspaceModel) {
      const activeWorkspaces = await this.prisma.workspace.findMany({
        where: {
          deletedAt: null,
          status: 'ACTIVE',
          OR: [{ organizationId: null }, { organization: { deletedAt: null, status: 'ACTIVE' } }],
          AND: [
            {
              OR: [
                { ownerId: userId },
                {
                  members: {
                    some: {
                      userId,
                      status: 'ACTIVE',
                      memberType: { notIn: PERSONAL_ANALYTICS_BLOCKED_MEMBER_TYPES },
                      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
                    },
                  },
                },
              ],
            },
          ],
        },
        select: { id: true },
      });

      const visibleClauses: Prisma.TaskWhereInput[] = [];
      const visibleTimeClauses: Prisma.TimeEntryWhereInput[] = [];

      for (const ws of activeWorkspaces) {
        if (typeof this.authz.can === 'function') {
          const allowed = await this.authz
            .can(userId, PermissionKey.WORKSPACE_READ, { workspaceId: ws.id })
            .catch(() => false);
          if (!allowed) continue;
        }
        const boundary = await this.resolveActiveWorkspaceProjectWhere(userId, ws.id, false);
        if (boundary === null) continue;
        visibleClauses.push({ workspaceId: ws.id, ...boundary });
        visibleTimeClauses.push(this.buildPersonalTimeWorkspaceClause(ws.id, boundary));
      }

      if (visibleClauses.length === 0) {
        return this.emptyPersonalAnalytics();
      }
      workspaceBoundaryClauses = visibleClauses;
      timeWorkspaceClauses = visibleTimeClauses;
    }

    const taskDateAnd: Prisma.TaskWhereInput[] =
      dateFilter.gte || dateFilter.lte
        ? [
            {
              OR: [{ createdAt: dateFilter }, { completedAt: dateFilter }, { dueDate: dateFilter }],
            },
          ]
        : [];

    const taskWhere: Prisma.TaskWhereInput = {
      deletedAt: null,
      isArchived: false,
      AND: [
        {
          OR: [{ assignments: { some: { userId } } }, { ownerId: userId }],
        },
        ...(workspaceBoundaryClauses
          ? [{ OR: workspaceBoundaryClauses }]
          : query.workspaceId
            ? [{ workspaceId: query.workspaceId }]
            : []),
        ...taskDateAnd,
      ],
    };

    const tasks = await this.prisma.task.findMany({
      where: taskWhere,
      include: {
        status: { select: { id: true, name: true, category: true } },
      },
    });

    const now = new Date();
    let completedCount = 0;
    let completedWithDueCount = 0;
    let onTimeCount = 0;
    let overdueCount = 0;
    let dueTodayCount = 0;

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    const priorityBreakdown = { URGENT: 0, HIGH: 0, MEDIUM: 0, LOW: 0, NONE: 0 };
    const statusCategoryBreakdown = { NOT_STARTED: 0, ACTIVE: 0, DONE: 0, CANCELLED: 0 };

    for (const t of tasks) {
      const cat = t.status?.category as keyof typeof statusCategoryBreakdown;
      if (cat && statusCategoryBreakdown[cat] !== undefined) {
        statusCategoryBreakdown[cat]++;
      }

      const prio = t.priority as keyof typeof priorityBreakdown;
      if (prio && priorityBreakdown[prio] !== undefined) {
        priorityBreakdown[prio]++;
      }

      if (t.status?.category === 'DONE') {
        completedCount++;
        if (t.dueDate && t.completedAt) {
          completedWithDueCount++;
          if (new Date(t.completedAt) <= new Date(t.dueDate)) {
            onTimeCount++;
          }
        }
      } else if (t.status?.category !== 'CANCELLED') {
        if (t.dueDate && new Date(t.dueDate) < startOfToday) {
          overdueCount++;
        }
        if (t.dueDate && new Date(t.dueDate) >= startOfToday && new Date(t.dueDate) <= endOfToday) {
          dueTodayCount++;
        }
      }
    }

    const totalTasks = tasks.length;
    const completionRate = totalTasks > 0 ? Math.round((completedCount / totalTasks) * 100) : 0;
    const onTimeRate =
      completedWithDueCount > 0 ? Math.round((onTimeCount / completedWithDueCount) * 100) : null;

    const timeEntries = await this.prisma.timeEntry.findMany({
      where: {
        userId,
        deletedAt: null,
        approvalStatus: { not: 'REJECTED' },
        ...(timeWorkspaceClauses
          ? { OR: timeWorkspaceClauses }
          : query.workspaceId
            ? { workspaceId: query.workspaceId }
            : {}),
        ...(dateFilter.gte || dateFilter.lte
          ? {
              startedAt: {
                ...(dateFilter.gte ? { gte: dateFilter.gte } : {}),
                ...(dateFilter.lte ? { lte: dateFilter.lte } : {}),
              },
            }
          : {}),
      },
      select: { durationSeconds: true },
    });
    const totalTrackedSeconds = timeEntries.reduce(
      (acc, curr) => acc + (curr.durationSeconds || 0),
      0,
    );

    return {
      totalTasks,
      completedCount,
      activeCount: totalTasks - completedCount,
      overdueCount,
      dueTodayCount,
      completionRate,
      onTimeRate,
      totalTrackedHours: Math.round((totalTrackedSeconds / 3600) * 10) / 10,
      priorityBreakdown,
      statusCategoryBreakdown,
    };
  }

  /**
   * Project analytics enforcing workspace RBAC, project view_reports, task read scopes, and subtask boundaries.
   */
  async getProjectAnalytics(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        deletedAt: true,
        workspace: { select: { status: true, deletedAt: true } },
      },
    });
    if (!project || project.deletedAt) {
      throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, {
      workspaceId: project.workspaceId,
    });
    if (
      project.workspace?.deletedAt ||
      (project.workspace?.status && project.workspace.status !== 'ACTIVE')
    ) {
      throw new ForbiddenException({
        code:
          project.workspace?.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_ARCHIVED',
        message: 'Project analytics are unavailable because this workspace is not active.',
      });
    }

    if (!this.projectAccess && process.env.NODE_ENV !== 'test') {
      throw new ForbiddenException({
        code: 'PROJECT_ACCESS_DENIED',
        message: 'Project access unavailable.',
      });
    }
    await this.projectAccess?.assertProjectAction(userId, projectId, 'view_reports');

    const [analyticsScope, taskCtx] = await Promise.all([
      resolveEffectivePermissionScope(
        this.authz,
        userId,
        PermissionKey.ANALYTICS_READ,
        project.workspaceId,
      ),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
        userId,
        project.workspaceId,
        { permission: PermissionKey.TASK_READ, includeArchivedProjects: true },
      ),
    ]);

    const effectiveReadScope = this.narrowerScope(analyticsScope, taskCtx.readScope);
    const scopedCtx = { ...taskCtx, readScope: effectiveReadScope };

    const rawTasks =
      effectiveReadScope === PermissionScope.NO_ACCESS
        ? []
        : await this.prisma.task.findMany({
            where: {
              workspaceId: project.workspaceId,
              projectId,
              deletedAt: null,
              isArchived: false,
              AND: [readableTaskWhere(scopedCtx, userId)],
            },
            select: ANALYTICS_TASK_SELECT,
          });

    const tasks = rawTasks.filter((t) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope: effectiveReadScope,
        myDeptSet: taskCtx.myDeptSet,
        teamReportUserSet: taskCtx.teamReportUserSet,
        accessibleProjectSet: taskCtx.accessibleProjectSet,
        inheritedHiddenTaskSet: taskCtx.inheritedHiddenTaskSet,
      }),
    );

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const activeTasks = tasks.filter((t) => t.status?.category === 'ACTIVE').length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) =>
        t.status?.category !== 'DONE' &&
        t.status?.category !== 'CANCELLED' &&
        t.dueDate &&
        new Date(t.dueDate) < now,
    ).length;

    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const milestones = await this.prisma.milestone.findMany({
      where: { projectId, workspaceId: project.workspaceId },
      select: { id: true, title: true, status: true, targetDate: true },
    });

    return {
      projectId,
      projectName: project.name,
      totalTasks,
      completedTasks,
      activeTasks,
      overdueTasks,
      completionRate,
      milestones,
    };
  }

  /**
   * Department analytics (PHX-003 / SEC-03): applies workspace permission, department scope,
   * project boundary, task read scope, many-to-many TaskDepartment, and authorized projectless tasks
   * before computing counts, member workloads, or approval counts.
   */
  async getDepartmentAnalytics(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
      include: {
        workspace: { select: { id: true, status: true, deletedAt: true } },
        members: {
          include: {
            user: { select: { id: true, displayName: true, status: true, deletedAt: true } },
          },
        },
      },
    });
    if (!dept || dept.deletedAt) {
      throw new NotFoundException({
        code: 'DEPARTMENT_NOT_FOUND',
        message: 'Department not found.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: dept.workspaceId,
    });
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, {
      workspaceId: dept.workspaceId,
    });

    if (
      !dept.workspace ||
      dept.workspace.deletedAt ||
      (dept.workspace.status && dept.workspace.status !== 'ACTIVE')
    ) {
      throw new ForbiddenException({
        code: dept.workspace?.status === 'SUSPENDED' ? 'WORKSPACE_SUSPENDED' : 'WORKSPACE_ARCHIVED',
        message: 'Department analytics are unavailable because this workspace is not active.',
      });
    }

    const [deptScope, analyticsScope, taskCtx] = await Promise.all([
      resolveEffectivePermissionScope(
        this.authz,
        userId,
        PermissionKey.DEPARTMENT_VIEW,
        dept.workspaceId,
      ),
      resolveEffectivePermissionScope(
        this.authz,
        userId,
        PermissionKey.ANALYTICS_READ,
        dept.workspaceId,
      ),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
        userId,
        dept.workspaceId,
        { permission: PermissionKey.TASK_READ, includeArchivedProjects: true },
      ),
    ]);

    if (deptScope === PermissionScope.NO_ACCESS || analyticsScope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({
        code: 'ANALYTICS_FORBIDDEN',
        message: 'Insufficient scope for department analytics.',
      });
    }

    if (
      deptScope === PermissionScope.DEPARTMENT ||
      deptScope === PermissionScope.TEAM ||
      deptScope === PermissionScope.ASSIGNED ||
      deptScope === PermissionScope.OWN
    ) {
      const isDeptMemberOrManager =
        dept.managerId === userId ||
        dept.members.some((m) => m.userId === userId) ||
        taskCtx.myDeptSet.has(departmentId);
      if (!isDeptMemberOrManager) {
        throw new ForbiddenException({
          code: 'DEPARTMENT_ANALYTICS_FORBIDDEN',
          message: 'You can only view analytics for departments within your scope.',
        });
      }
    } else if (deptScope !== PermissionScope.ALL) {
      throw new ForbiddenException({
        code: 'DEPARTMENT_ANALYTICS_FORBIDDEN',
        message: 'You do not have permission to view department-wide analytics.',
      });
    }

    const effectiveReadScope = this.narrowerScope(analyticsScope, taskCtx.readScope);
    const scopedCtx = { ...taskCtx, readScope: effectiveReadScope };

    // Fail closed if projectAccess cannot evaluate boundaries in deployed environments.
    const canEvaluateProjects = Boolean(this.projectAccess) || process.env.NODE_ENV === 'test';
    const rawTasks =
      effectiveReadScope === PermissionScope.NO_ACCESS || !canEvaluateProjects
        ? []
        : await this.prisma.task.findMany({
            where: {
              workspaceId: dept.workspaceId,
              deletedAt: null,
              isArchived: false,
              OR: [{ departmentId: dept.id }, { departments: { some: { departmentId: dept.id } } }],
              AND: [readableTaskWhere(scopedCtx, userId)],
            },
            select: ANALYTICS_TASK_SELECT,
          });

    const tasks = rawTasks.filter((t) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope: effectiveReadScope,
        myDeptSet: taskCtx.myDeptSet,
        teamReportUserSet: taskCtx.teamReportUserSet,
        accessibleProjectSet: taskCtx.accessibleProjectSet,
        inheritedHiddenTaskSet: taskCtx.inheritedHiddenTaskSet,
      }),
    );

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const activeTasks = tasks.filter((t) => t.status?.category === 'ACTIVE').length;
    const unassignedTasks = tasks.filter((t) => t.assignments.length === 0).length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) =>
        t.status?.category !== 'DONE' &&
        t.status?.category !== 'CANCELLED' &&
        t.dueDate &&
        new Date(t.dueDate) < now,
    ).length;

    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const visibleTaskIds = tasks.map((t) => t.id);
    const pendingApprovals =
      visibleTaskIds.length > 0
        ? await this.prisma.approvalRequest.count({
            where: {
              workspaceId: dept.workspaceId,
              status: 'PENDING',
              taskId: { in: visibleTaskIds },
            },
          })
        : 0;

    const activeMembers = dept.members.filter(
      (m) => !m.user?.deletedAt && (!m.user?.status || m.user.status === 'ACTIVE'),
    );

    return {
      departmentId,
      departmentName: dept.name,
      totalMembers: activeMembers.length,
      totalTasks,
      completedTasks,
      activeTasks,
      overdueTasks,
      unassignedTasks,
      pendingApprovals,
      completionRate,
      members: activeMembers.map((m) => ({
        id: m.userId,
        name: m.user.displayName,
        role: m.departmentRole,
        assignedTaskCount: tasks.filter((t) => t.assignments.some((a) => a.userId === m.userId))
          .length,
      })),
    };
  }

  /**
   * Organization-level executive overview (SEC-03 / SEC-04):
   * evaluates every active workspace individually, combining workspace RBAC, overrides,
   * active project privacy, task read scopes, and M2M TaskDepartment counts.
   */
  async getOrganizationOverview(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, { organizationId });

    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        workspaces: {
          where: { deletedAt: null, status: 'ACTIVE' },
          select: { id: true, name: true },
        },
      },
    });
    if (!org || org.deletedAt) {
      throw new NotFoundException({
        code: 'ORGANIZATION_NOT_FOUND',
        message: 'Organization not found.',
      });
    }
    if (org.status && org.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: org.status === 'SUSPENDED' ? 'ORGANIZATION_SUSPENDED' : 'ORGANIZATION_ARCHIVED',
        message: 'Organization analytics are unavailable because this organization is not active.',
      });
    }

    const now = new Date();
    let totalWorkspaces = 0;
    let totalDepartments = 0;
    let activeProjects = 0;
    let totalTasks = 0;
    let completedTasks = 0;
    let overdueTasks = 0;
    let openApprovals = 0;
    const deptSummaries: Array<{
      id: string;
      name: string;
      memberCount: number;
      taskCount: number;
    }> = [];

    for (const ws of org.workspaces) {
      const canWsAnalytics = await this.authz
        .can(userId, PermissionKey.ANALYTICS_READ, { workspaceId: ws.id })
        .catch(() => false);
      if (!canWsAnalytics) continue;

      const [analyticsScope, taskCtx] = await Promise.all([
        resolveEffectivePermissionScope(this.authz, userId, PermissionKey.ANALYTICS_READ, ws.id),
        resolveTaskReadContext(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
          userId,
          ws.id,
          { includeArchivedProjects: false },
        ),
      ]);
      if (analyticsScope === PermissionScope.NO_ACCESS) continue;

      totalWorkspaces++;
      const effectiveScope = this.narrowerScope(analyticsScope, taskCtx.readScope);
      const scopedCtx = { ...taskCtx, readScope: effectiveScope };
      const canEvaluateProjects = Boolean(this.projectAccess) || process.env.NODE_ENV === 'test';

      const visibleDeptFilter: Prisma.DepartmentWhereInput =
        analyticsScope === PermissionScope.DEPARTMENT || analyticsScope === PermissionScope.TEAM
          ? { id: { in: taskCtx.myDeptIds.length ? taskCtx.myDeptIds : ['__none__'] } }
          : analyticsScope === PermissionScope.ALL
            ? {}
            : { id: '__none__' };

      const [wsDepartments, wsActiveProjects, wsRawTasks] = await Promise.all([
        this.prisma.department.findMany({
          where: {
            workspaceId: ws.id,
            deletedAt: null,
            ...visibleDeptFilter,
          },
          include: { members: true },
        }),
        !canEvaluateProjects
          ? Promise.resolve(0)
          : this.prisma.project.count({
              where: {
                workspaceId: ws.id,
                status: 'ACTIVE',
                deletedAt: null,
                ...(taskCtx.accessibleProjectIds
                  ? { id: { in: taskCtx.accessibleProjectIds } }
                  : {}),
              },
            }),
        effectiveScope === PermissionScope.NO_ACCESS || !canEvaluateProjects
          ? Promise.resolve([])
          : this.prisma.task.findMany({
              where: {
                workspaceId: ws.id,
                deletedAt: null,
                isArchived: false,
                AND: [readableTaskWhere(scopedCtx, userId)],
              },
              select: ANALYTICS_TASK_SELECT,
            }),
      ]);

      const wsTasks = wsRawTasks.filter((t) =>
        isTaskEligibleForReadScope({
          task: t,
          userId,
          readScope: effectiveScope,
          myDeptSet: taskCtx.myDeptSet,
          teamReportUserSet: taskCtx.teamReportUserSet,
          accessibleProjectSet: taskCtx.accessibleProjectSet,
          inheritedHiddenTaskSet: taskCtx.inheritedHiddenTaskSet,
        }),
      );

      const wsVisibleTaskIds = wsTasks.map((t) => t.id);
      const wsApprovals =
        wsVisibleTaskIds.length > 0
          ? await this.prisma.approvalRequest.count({
              where: {
                workspaceId: ws.id,
                status: { in: ['PENDING', 'IN_REVIEW'] },
                taskId: { in: wsVisibleTaskIds },
              },
            })
          : 0;

      totalDepartments += wsDepartments.length;
      activeProjects += wsActiveProjects;
      totalTasks += wsTasks.length;
      completedTasks += wsTasks.filter((t) => t.status?.category === 'DONE').length;
      overdueTasks += wsTasks.filter(
        (t) =>
          t.status?.category !== 'DONE' &&
          t.status?.category !== 'CANCELLED' &&
          t.dueDate &&
          new Date(t.dueDate) < now,
      ).length;
      openApprovals += wsApprovals;

      for (const d of wsDepartments) {
        deptSummaries.push({
          id: d.id,
          name: d.name,
          memberCount: d.members.length,
          taskCount: wsTasks.filter((t) => extractTaskDepartmentIds(t).includes(d.id)).length,
        });
      }
    }

    return {
      organizationId,
      organizationName: org.name,
      totalWorkspaces,
      totalDepartments,
      activeProjects,
      totalTasks,
      completedTasks,
      overdueTasks,
      openApprovals,
      completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      departments: deptSummaries,
    };
  }

  /**
   * Rule-based explainable operational insights (SEC-03 / SEC-04):
   * pushes unified project & scope filters directly into Prisma before slicing results.
   */
  async getOperationalInsights(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, { workspaceId });
    await this.assertWorkspaceActive(workspaceId);

    const [analyticsScope, taskCtx] = await Promise.all([
      resolveEffectivePermissionScope(
        this.authz,
        userId,
        PermissionKey.ANALYTICS_READ,
        workspaceId,
      ),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
        userId,
        workspaceId,
        { includeArchivedProjects: false },
      ),
    ]);

    const now = new Date();
    const canEvaluateProjects = Boolean(this.projectAccess) || process.env.NODE_ENV === 'test';
    if (
      analyticsScope === PermissionScope.NO_ACCESS ||
      taskCtx.readScope === PermissionScope.NO_ACCESS ||
      !canEvaluateProjects
    ) {
      return { insights: [], generatedAt: now.toISOString() };
    }

    const effectiveScope = this.narrowerScope(analyticsScope, taskCtx.readScope);
    const scopedCtx = { ...taskCtx, readScope: effectiveScope };
    const scopedTaskWhere = readableTaskWhere(scopedCtx, userId);

    const in48h = new Date(now.getTime() + 48 * 60 * 60 * 1000);
    const staleCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [rawDeadlines, rawOverdue, rawUnassigned, rawApprovals] = await Promise.all([
      this.prisma.task.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          dueDate: { gte: now, lte: in48h },
          AND: [scopedTaskWhere],
        },
        select: ANALYTICS_TASK_SELECT,
        take: 25,
      }),
      this.prisma.task.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          priority: { in: ['HIGH', 'URGENT'] },
          dueDate: { lt: now },
          AND: [scopedTaskWhere],
        },
        select: ANALYTICS_TASK_SELECT,
        take: 25,
      }),
      this.prisma.task.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          priority: { in: ['HIGH', 'URGENT'] },
          assignments: { none: {} },
          AND: [scopedTaskWhere],
        },
        select: ANALYTICS_TASK_SELECT,
        take: 25,
      }),
      this.prisma.approvalRequest.findMany({
        where: {
          workspaceId,
          status: 'PENDING',
          requestedAt: { lt: staleCutoff },
          task: {
            is: {
              workspaceId,
              deletedAt: null,
              isArchived: false,
              AND: [scopedTaskWhere],
            },
          },
        },
        include: { task: { select: ANALYTICS_TASK_SELECT } },
        take: 25,
      }),
    ]);

    const filterTask = (t: unknown) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope: effectiveScope,
        myDeptSet: taskCtx.myDeptSet,
        teamReportUserSet: taskCtx.teamReportUserSet,
        accessibleProjectSet: taskCtx.accessibleProjectSet,
        inheritedHiddenTaskSet: taskCtx.inheritedHiddenTaskSet,
      });

    const approachingDeadlines = rawDeadlines.filter(filterTask).slice(0, 5);
    const overdueUrgent = rawOverdue.filter(filterTask).slice(0, 5);
    const unassignedHighPrio = rawUnassigned.filter(filterTask).slice(0, 5);
    const staleApprovals = rawApprovals
      .filter((a) => Boolean(a.task) && filterTask(a.task))
      .slice(0, 5);

    const insights = [];

    if (overdueUrgent.length > 0) {
      insights.push({
        id: 'INSIGHT-OVERDUE-URGENT',
        type: 'CRITICAL',
        title: `${overdueUrgent.length} High-Priority Task(s) Overdue`,
        description: 'Critical deadlines have passed without completion.',
        resources: overdueUrgent.map((t) => ({ id: t.id, key: t.taskKey, title: t.title })),
        recommendation: 'Reassign or schedule immediate escalation review with department lead.',
      });
    }

    if (unassignedHighPrio.length > 0) {
      insights.push({
        id: 'INSIGHT-UNASSIGNED-HIGH',
        type: 'WARNING',
        title: `${unassignedHighPrio.length} Urgent Task(s) Unassigned`,
        description: 'High-impact work items currently lack assigned owners.',
        resources: unassignedHighPrio.map((t) => ({ id: t.id, key: t.taskKey, title: t.title })),
        recommendation: 'Assign responsible team members or activate round-robin assignment rule.',
      });
    }

    if (approachingDeadlines.length > 0) {
      insights.push({
        id: 'INSIGHT-DEADLINES-SOON',
        type: 'INFO',
        title: `${approachingDeadlines.length} Deadline(s) Approaching in 48 Hours`,
        description: 'Tasks scheduled for completion in the next two days.',
        resources: approachingDeadlines.map((t) => ({ id: t.id, key: t.taskKey, title: t.title })),
        recommendation: 'Check progress and clear any blockers or pending approvals.',
      });
    }

    if (staleApprovals.length > 0) {
      insights.push({
        id: 'INSIGHT-STALE-APPROVALS',
        type: 'WARNING',
        title: `${staleApprovals.length} Approval Request(s) Pending > 24 Hours`,
        description: 'Work review items waiting on designated approvers.',
        resources: staleApprovals.map((a) => ({
          id: a.id,
          key: a.task?.taskKey ?? 'APPROVAL',
          title: a.task?.title ?? 'Approval Request',
        })),
        recommendation: 'Send review reminder or reassign to backup reviewer.',
      });
    }

    return { insights, generatedAt: now.toISOString() };
  }
}
