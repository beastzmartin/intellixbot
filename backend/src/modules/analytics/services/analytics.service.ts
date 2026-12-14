import {
  Injectable,
  NotFoundException,
  ForbiddenException,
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
  isTaskEligibleForReadScope,
  resolveActorDepartmentIds,
  resolveEffectivePermissionScope,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import { AnalyticsQueryDto } from '../dto/analytics.dto';
import { Prisma } from '@prisma/client';

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly projectAccess?: ProjectAccessService,
  ) {}

  private resolveDateFilter(range?: string, start?: string, end?: string): { gte?: Date; lte?: Date } {
    if (start || end) {
      return {
        ...(start ? { gte: new Date(start) } : {}),
        ...(end ? { lte: new Date(end) } : {}),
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

  /**
   * Personal productivity statistics for the current user.
   * Requires an authenticated session (and active non-guest/non-client workspace membership when workspaceId is given),
   * never requiring organization-wide `analytics.read`.
   */
  async getPersonalAnalytics(userId: string, query: AnalyticsQueryDto) {
    if (query.workspaceId) {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
        workspaceId: query.workspaceId,
      });
      const secCtx = await this.authz.resolveUserSecurityContext?.(userId, query.workspaceId).catch(() => null);
      const mType = String(secCtx?.memberType || '').toUpperCase();
      if (
        secCtx?.guestAccess?.isGuest ||
        secCtx?.accessRestrictions?.isClient ||
        mType === 'GUEST' ||
        ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)
      ) {
        throw new ForbiddenException({
          code: 'PERSONAL_ANALYTICS_FORBIDDEN',
          message: 'Personal workspace analytics are not available for guest or external client accounts.',
        });
      }
    }

    const dateFilter = this.resolveDateFilter(query.range, query.startDate, query.endDate);

    let scopedWorkspaceIds: string[] | undefined;
    if (!query.workspaceId && typeof (this.prisma as any).workspace?.findMany === 'function') {
      const activeWorkspaces = await this.prisma.workspace.findMany({
        where: {
          deletedAt: null,
          status: 'ACTIVE',
          OR: [
            { ownerId: userId },
            {
              members: {
                some: {
                  userId,
                  status: 'ACTIVE',
                  memberType: { notIn: ['GUEST', 'CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'] },
                  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
                },
              },
            },
          ],
        },
        select: { id: true },
      });
      scopedWorkspaceIds = activeWorkspaces.map((w) => w.id);
    }

    const taskWhere: Prisma.TaskWhereInput = {
      deletedAt: null,
      isArchived: false,
      OR: [
        { assignments: { some: { userId } } },
        { ownerId: userId },
      ],
      ...(query.workspaceId
        ? { workspaceId: query.workspaceId }
        : scopedWorkspaceIds
          ? { workspaceId: { in: scopedWorkspaceIds } }
          : {}),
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
      // Category breakdown
      const cat = t.status?.category as keyof typeof statusCategoryBreakdown;
      if (cat && statusCategoryBreakdown[cat] !== undefined) {
        statusCategoryBreakdown[cat]++;
      }

      // Priority breakdown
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
    const onTimeRate = completedWithDueCount > 0 ? Math.round((onTimeCount / completedWithDueCount) * 100) : null;

    // Time tracking minutes scoped cleanly to active workspace when selected
    const timeEntries = await this.prisma.timeEntry.findMany({
      where: {
        userId,
        ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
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
    const totalTrackedSeconds = timeEntries.reduce((acc, curr) => acc + (curr.durationSeconds || 0), 0);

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
   * Project analytics.
   */
  async getProjectAnalytics(userId: string, projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, workspaceId: true, name: true },
    });
    if (!project) throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });

    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, {
      workspaceId: project.workspaceId,
    });
    await this.projectAccess?.assertProjectAction(userId, projectId, 'view_reports');

    const tasks = await this.prisma.task.findMany({
      where: { projectId, deletedAt: null, isArchived: false },
      include: {
        status: true,
        assignments: { include: { user: { select: { id: true, displayName: true } } } },
      },
    });

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const activeTasks = tasks.filter((t) => t.status?.category === 'ACTIVE').length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) => t.status?.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < now
    ).length;

    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const milestones = await this.prisma.milestone.findMany({
      where: { projectId },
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

  private narrowerScope(a: PermissionScope, b: PermissionScope): PermissionScope {
    return (PERMISSION_SCOPE_RANK[a] ?? 0) <= (PERMISSION_SCOPE_RANK[b] ?? 0) ? a : b;
  }

  /**
   * Department analytics.
   */
  async getDepartmentAnalytics(userId: string, departmentId: string) {
    const dept = await this.prisma.department.findUnique({
      where: { id: departmentId },
      include: {
        members: { include: { user: { select: { id: true, displayName: true } } } },
      },
    });
    if (!dept || dept.deletedAt) {
      throw new NotFoundException({ code: 'DEPARTMENT_NOT_FOUND', message: 'Department not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.DEPARTMENT_VIEW, {
      workspaceId: dept.workspaceId,
    });
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, {
      workspaceId: dept.workspaceId,
    });

    const [deptScope, analyticsScope, taskCtx] = await Promise.all([
      resolveEffectivePermissionScope(this.authz, userId, PermissionKey.DEPARTMENT_VIEW, dept.workspaceId),
      resolveEffectivePermissionScope(this.authz, userId, PermissionKey.ANALYTICS_READ, dept.workspaceId),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
        userId,
        dept.workspaceId,
      ),
    ]);

    if (deptScope === PermissionScope.NO_ACCESS || analyticsScope === PermissionScope.NO_ACCESS) {
      throw new ForbiddenException({ code: 'ANALYTICS_FORBIDDEN', message: 'Insufficient scope for department analytics.' });
    }

    if (
      deptScope === PermissionScope.DEPARTMENT ||
      deptScope === PermissionScope.TEAM ||
      deptScope === PermissionScope.ASSIGNED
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
    const rawTasks = await this.prisma.task.findMany({
      where: {
        departmentId,
        deletedAt: null,
        isArchived: false,
        ...(taskCtx.accessibleProjectSet
          ? {
              OR: [
                { projectId: null },
                { projectId: { in: Array.from(taskCtx.accessibleProjectSet) } },
              ],
            }
          : {}),
      },
      include: {
        status: true,
        assignments: { select: { userId: true } },
        watchers: { select: { userId: true } },
        departments: { select: { departmentId: true } },
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
      },
    });

    const tasks = rawTasks.filter((t) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope: effectiveReadScope,
        myDeptSet: taskCtx.myDeptSet,
        accessibleProjectSet: taskCtx.accessibleProjectSet,
      }),
    );

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const activeTasks = tasks.filter((t) => t.status?.category === 'ACTIVE').length;
    const unassignedTasks = tasks.filter((t) => t.assignments.length === 0).length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) => t.status?.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < now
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

    return {
      departmentId,
      departmentName: dept.name,
      totalMembers: dept.members.length,
      totalTasks,
      completedTasks,
      activeTasks,
      overdueTasks,
      unassignedTasks,
      pendingApprovals,
      completionRate,
      members: dept.members.map((m) => ({
        id: m.userId,
        name: m.user.displayName,
        role: m.departmentRole,
        assignedTaskCount: tasks.filter((t) => t.assignments.some((a) => a.userId === m.userId)).length,
      })),
    };
  }

  /**
   * Organization-level executive overview.
   */
  async getOrganizationOverview(userId: string, organizationId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, { organizationId });
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        workspaces: {
          where: { deletedAt: null, status: { not: 'DELETED' } },
          select: { id: true, name: true },
        },
      },
    });
    if (!org) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' });

    const now = new Date();
    let totalWorkspaces = 0;
    let totalDepartments = 0;
    let activeProjects = 0;
    let totalTasks = 0;
    let completedTasks = 0;
    let overdueTasks = 0;
    let openApprovals = 0;
    const deptSummaries: Array<{ id: string; name: string; memberCount: number; taskCount: number }> = [];

    // Scope each workspace independently so hidden workspaces/projects contribute nothing.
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
      const accessibleProjArr = taskCtx.accessibleProjectIds;

      const [wsDepartments, wsActiveProjects, wsRawTasks] = await Promise.all([
        this.prisma.department.findMany({
          where: {
            workspaceId: ws.id,
            deletedAt: null,
            ...(analyticsScope === PermissionScope.DEPARTMENT || analyticsScope === PermissionScope.TEAM
              ? { id: { in: taskCtx.myDeptIds.length ? taskCtx.myDeptIds : ['__none__'] } }
              : analyticsScope === PermissionScope.ALL
                ? {}
                : { id: '__none__' }),
          },
          include: { members: true },
        }),
        accessibleProjArr
          ? Promise.resolve(
              // Count ACTIVE projects within the caller's accessible project set for this workspace
              undefined,
            ).then(() =>
              this.prisma.project.count({
                where: {
                  workspaceId: ws.id,
                  status: 'ACTIVE',
                  deletedAt: null,
                  id: { in: accessibleProjArr },
                },
              }),
            )
          : this.prisma.project.count({
              where: { workspaceId: ws.id, status: 'ACTIVE', deletedAt: null },
            }),
        this.prisma.task.findMany({
          where: {
            workspaceId: ws.id,
            deletedAt: null,
            isArchived: false,
            ...(taskCtx.accessibleProjectSet
              ? {
                  OR: [
                    { projectId: null },
                    { projectId: { in: Array.from(taskCtx.accessibleProjectSet) } },
                  ],
                }
              : {}),
          },
          select: {
            id: true,
            projectId: true,
            parentTaskId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
            dueDate: true,
            status: { select: { category: true } },
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
            parentTask: {
              select: {
                id: true,
                projectId: true,
                createdBy: true,
                ownerId: true,
                departmentId: true,
                assignments: { select: { userId: true } },
                watchers: { select: { userId: true } },
                departments: { select: { departmentId: true } },
              },
            },
          },
        }),
      ]);

      const wsTasks = wsRawTasks.filter((t) =>
        isTaskEligibleForReadScope({
          task: t,
          userId,
          readScope: effectiveScope,
          myDeptSet: taskCtx.myDeptSet,
          accessibleProjectSet: taskCtx.accessibleProjectSet,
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
        (t) => t.status?.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < now,
      ).length;
      openApprovals += wsApprovals;

      for (const d of wsDepartments) {
        deptSummaries.push({
          id: d.id,
          name: d.name,
          memberCount: d.members.length,
          taskCount: wsTasks.filter((t) => t.departmentId === d.id).length,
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
   * Rule-based explainable operational insights.
   */
  async getOperationalInsights(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, { workspaceId });

    const [analyticsScope, taskCtx] = await Promise.all([
      resolveEffectivePermissionScope(this.authz, userId, PermissionKey.ANALYTICS_READ, workspaceId),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
        userId,
        workspaceId,
        { includeArchivedProjects: false },
      ),
    ]);
    if (analyticsScope === PermissionScope.NO_ACCESS || taskCtx.readScope === PermissionScope.NO_ACCESS) {
      return { insights: [], generatedAt: new Date().toISOString() };
    }

    const effectiveScope = this.narrowerScope(analyticsScope, taskCtx.readScope);
    // Always enforce project privacy (PermissionScope.ALL still excludes hidden PRIVATE/RESTRICTED projects).
    const inScope = taskCtx.accessibleProjectSet
      ? effectiveScope === PermissionScope.SELECTED_PROJECTS
        ? { projectId: { in: Array.from(taskCtx.accessibleProjectSet) } }
        : {
            OR: [
              { projectId: null },
              { projectId: { in: Array.from(taskCtx.accessibleProjectSet) } },
            ],
          }
      : {};

    const taskSelect = {
      id: true,
      taskKey: true,
      title: true,
      dueDate: true,
      priority: true,
      projectId: true,
      parentTaskId: true,
      createdBy: true,
      ownerId: true,
      departmentId: true,
      deletedAt: true,
      assignments: { select: { userId: true } },
      watchers: { select: { userId: true } },
      departments: { select: { departmentId: true } },
      parentTask: {
        select: {
          id: true,
          projectId: true,
          createdBy: true,
          ownerId: true,
          departmentId: true,
          assignments: { select: { userId: true } },
          watchers: { select: { userId: true } },
          departments: { select: { departmentId: true } },
        },
      },
    };

    const now = new Date();
    const in48h = new Date(now.getTime() + 48 * 60 * 60 * 1000);

    const [rawDeadlines, rawOverdue, rawUnassigned, rawApprovals] =
      await Promise.all([
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            isArchived: false,
            status: { category: { not: 'DONE' } },
            ...inScope,
            dueDate: { gte: now, lte: in48h },
          },
          select: taskSelect,
          take: 50,
        }),
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            isArchived: false,
            status: { category: { not: 'DONE' } },
            ...inScope,
            priority: { in: ['HIGH', 'URGENT'] },
            dueDate: { lt: now },
          },
          select: taskSelect,
          take: 50,
        }),
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            isArchived: false,
            status: { category: { not: 'DONE' } },
            ...inScope,
            priority: { in: ['HIGH', 'URGENT'] },
            assignments: { none: {} },
          },
          select: taskSelect,
          take: 50,
        }),
        this.prisma.approvalRequest.findMany({
          where: {
            workspaceId,
            status: 'PENDING',
            requestedAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
            ...(taskCtx.accessibleProjectSet
              ? {
                  task: {
                    OR: [
                      { projectId: null },
                      { projectId: { in: Array.from(taskCtx.accessibleProjectSet) } },
                    ],
                  },
                }
              : {}),
          },
          include: { task: { select: taskSelect } },
          take: 50,
        }),
      ]);

    const filterTask = (t: any) =>
      isTaskEligibleForReadScope({
        task: t,
        userId,
        readScope: effectiveScope,
        myDeptSet: taskCtx.myDeptSet,
        accessibleProjectSet: taskCtx.accessibleProjectSet,
      });

    const approachingDeadlines = rawDeadlines.filter(filterTask).slice(0, 5);
    const overdueUrgent = rawOverdue.filter(filterTask).slice(0, 5);
    const unassignedHighPrio = rawUnassigned.filter(filterTask).slice(0, 5);
    const staleApprovals = rawApprovals.filter((a) => !a.task || filterTask(a.task)).slice(0, 5);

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
        resources: staleApprovals.map((a) => ({ id: a.id, key: a.task?.taskKey ?? 'APPROVAL', title: a.task?.title ?? 'Approval Request' })),
        recommendation: 'Send review reminder or reassign to backup reviewer.',
      });
    }

    return { insights, generatedAt: now.toISOString() };
  }
}
