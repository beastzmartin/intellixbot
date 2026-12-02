import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../projects/services/project-access.service';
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
   */
  async getPersonalAnalytics(userId: string, query: AnalyticsQueryDto) {
    const dateFilter = this.resolveDateFilter(query.range, query.startDate, query.endDate);

    const taskWhere: Prisma.TaskWhereInput = {
      deletedAt: null,
      isArchived: false,
      OR: [
        { assignments: { some: { userId } } },
        { ownerId: userId },
      ],
      ...(query.workspaceId ? { workspaceId: query.workspaceId } : {}),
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

    const tasks = await this.prisma.task.findMany({
      where: { departmentId, deletedAt: null, isArchived: false },
      include: {
        status: true,
        assignments: true,
      },
    });

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const activeTasks = tasks.filter((t) => t.status?.category === 'ACTIVE').length;
    const unassignedTasks = tasks.filter((t) => t.assignments.length === 0).length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) => t.status?.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < now
    ).length;

    const completionRate = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const pendingApprovals = await this.prisma.approvalRequest.count({
      where: {
        workspaceId: dept.workspaceId,
        status: 'PENDING',
        task: { departmentId },
      },
    });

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
        workspaces: { select: { id: true, name: true } },
      },
    });
    if (!org) throw new NotFoundException({ code: 'ORGANIZATION_NOT_FOUND', message: 'Organization not found.' });

    const workspaceIds = org.workspaces.map((w) => w.id);

    const [departments, projects, tasks, openApprovals] = await Promise.all([
      this.prisma.department.findMany({
        where: { workspaceId: { in: workspaceIds }, deletedAt: null },
        include: { members: true },
      }),
      this.prisma.project.count({
        where: { workspaceId: { in: workspaceIds }, status: 'ACTIVE' },
      }),
      this.prisma.task.findMany({
        where: { workspaceId: { in: workspaceIds }, deletedAt: null, isArchived: false },
        select: { id: true, status: { select: { category: true } }, dueDate: true, departmentId: true },
      }),
      this.prisma.approvalRequest.count({
        where: { workspaceId: { in: workspaceIds }, status: { in: ['PENDING', 'IN_REVIEW'] } },
      }),
    ]);

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((t) => t.status?.category === 'DONE').length;
    const now = new Date();
    const overdueTasks = tasks.filter(
      (t) => t.status?.category !== 'DONE' && t.dueDate && new Date(t.dueDate) < now
    ).length;

    return {
      organizationId,
      organizationName: org.name,
      totalWorkspaces: org.workspaces.length,
      totalDepartments: departments.length,
      activeProjects: projects,
      totalTasks,
      completedTasks,
      overdueTasks,
      openApprovals,
      completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
      departments: departments.map((d) => ({
        id: d.id,
        name: d.name,
        memberCount: d.members.length,
        taskCount: tasks.filter((t) => t.departmentId === d.id).length,
      })),
    };
  }

  /**
   * Rule-based explainable operational insights.
   */
  async getOperationalInsights(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.ANALYTICS_READ, { workspaceId });

    const scope = await this.authz.getEffectiveScope?.(userId, PermissionKey.ANALYTICS_READ, { workspaceId });
    const projectIds =
      scope && scope !== PermissionScope.ALL
        ? await this.projectAccess?.getAccessibleProjectIds(userId, workspaceId)
        : undefined;
    const inScope = projectIds ? { projectId: { in: projectIds } } : {};

    const now = new Date();
    const in48h = new Date(now.getTime() + 48 * 60 * 60 * 1000);

    const [approachingDeadlines, overdueUrgent, unassignedHighPrio, staleApprovals] =
      await Promise.all([
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            status: { category: { not: 'DONE' } },
            ...inScope,
            dueDate: { gte: now, lte: in48h },
          },
          select: { id: true, taskKey: true, title: true, dueDate: true, priority: true },
          take: 5,
        }),
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            status: { category: { not: 'DONE' } },
            ...inScope,
            priority: { in: ['HIGH', 'URGENT'] },
            dueDate: { lt: now },
          },
          select: { id: true, taskKey: true, title: true, dueDate: true, priority: true },
          take: 5,
        }),
        this.prisma.task.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            status: { category: { not: 'DONE' } },
            ...inScope,
            priority: { in: ['HIGH', 'URGENT'] },
            assignments: { none: {} },
          },
          select: { id: true, taskKey: true, title: true, priority: true },
          take: 5,
        }),
        this.prisma.approvalRequest.findMany({
          where: {
            workspaceId,
            status: 'PENDING',
            ...(projectIds ? { task: { projectId: { in: projectIds } } } : {}),
            requestedAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
          },
          include: { task: { select: { id: true, taskKey: true, title: true } } },
          take: 5,
        }),
      ]);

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
