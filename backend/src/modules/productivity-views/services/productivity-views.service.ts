import {
  Injectable,
  NotFoundException,
  Optional,
  Inject,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import {
  CreateSavedViewDto,
  UpdateSavedViewDto,
  UpsertTaskTablePreferenceDto,
} from '../dto/view.dto';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  resolveVisibleEmployeeIds,
  resolveVisibleEmployeeUserIds,
} from '../../hr/services/employee-scope.helper';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { getTimezoneDayBoundsUtc } from '../../task-settings/task-settings.constants';
import { TasksService } from '../../tasks/services/tasks.service';
import { Prisma } from '@prisma/client';
import { ideaVisibilityWhere, loadIdeaViewerSafe } from '../../ideas/idea-visibility';

@Injectable()
export class ProductivityViewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional()
    private readonly configService?: TaskConfigurationService,
    @Optional()
    private readonly devStore?: DevFallbackStore,
    @Optional()
    @Inject(forwardRef(() => TasksService))
    private readonly tasksService?: TasksService,
  ) {}

  /**
   * Retrieves personal tasks across workspaces for the calling user, respecting project visibility.
   */
  async getMyTasks(
    userId: string,
    filter?: 'today' | 'upcoming' | 'overdue' | 'completed' | 'following' | 'all',
    workspaceId?: string,
  ) {
    let workspaceIds: string[] = [];
    if (workspaceId) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
      workspaceIds = [workspaceId];
    } else {
      try {
        const memberships = await this.prisma.workspaceMembership.findMany({
          where: { userId, status: 'ACTIVE', workspace: { status: 'ACTIVE', deletedAt: null } },
          select: { workspaceId: true },
        });
        workspaceIds = memberships.map((m) => m.workspaceId);
      } catch (err: any) {
        if (this.devStore?.isDatabaseConnectionError(err)) {
          workspaceIds = Array.from(this.devStore.memberships.values())
            .filter((m) => m.userId === userId && m.status === 'ACTIVE')
            .map((m) => m.workspaceId);
        } else {
          throw err;
        }
      }
    }

    if (workspaceIds.length === 0) {
      return [];
    }

    const now = new Date();
    let tz = 'UTC';
    if (workspaceId) {
      const devWs = this.devStore?.workspaces.get(workspaceId);
      if (devWs?.timezone) {
        tz = devWs.timezone;
      } else {
        const ws = await this.prisma.workspace
          .findUnique({ where: { id: workspaceId }, select: { timezone: true } })
          .catch(() => null);
        if (ws?.timezone) tz = ws.timezone;
      }
    }
    const { startUtc: startOfToday, endUtc: endOfToday } = getTimezoneDayBoundsUtc(now, tz);
    const in7Days = new Date(endOfToday.getTime() + 7 * 24 * 60 * 60 * 1000);

    try {
      const accessibleProjectIds = new Set<string>();
      if (this.projectAccess) {
        for (const wsId of workspaceIds) {
          const ids = await this.projectAccess.getAccessibleProjectIds(userId, wsId, {
            includeArchived: true,
          });
          ids.forEach((id) => accessibleProjectIds.add(id));
        }
      }

      const where: Prisma.TaskWhereInput = {
        workspaceId: { in: workspaceIds },
        deletedAt: null,
        isArchived: false,
      };

      if (filter === 'following') {
        where.watchers = { some: { userId } };
      } else {
        where.OR = [
          { assignments: { some: { userId } } },
          { ownerId: userId },
        ];
      }

      if (filter === 'today') {
        where.AND = [
          { status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
          {
            OR: [
              { dueDate: { gte: startOfToday, lte: endOfToday } },
              { dueDate: null, createdAt: { gte: startOfToday } },
              { untilDone: true, dueDate: { lt: startOfToday } },
            ],
          },
        ];
      } else if (filter === 'upcoming') {
        where.dueDate = { gte: endOfToday, lte: in7Days };
        where.status = { category: { notIn: ['DONE', 'CANCELLED'] } };
      } else if (filter === 'overdue') {
        where.dueDate = { lt: startOfToday };
        where.status = { category: { notIn: ['DONE', 'CANCELLED'] } };
      } else if (filter === 'completed') {
        where.status = { category: 'DONE' };
      }

      const tasks = await this.prisma.task.findMany({
        where,
        include: {
          status: true,
          project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
          taskList: { select: { id: true, name: true } },
          assignments: {
            include: { user: { select: { id: true, displayName: true, avatarUrl: true } } },
          },
        },
        orderBy: [{ dueDate: 'asc' }, { priority: 'asc' }, { createdAt: 'desc' }],
        take: 150,
      });

      if (!this.projectAccess) return tasks;
      return tasks.filter((t) => !t.projectId || accessibleProjectIds.has(t.projectId));
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        this.devStore.warnFallback('getMyTasks');
        return Array.from(this.devStore.tasks.values()).filter((t) => {
          if (t.deletedAt || t.isArchived || !workspaceIds.includes(t.workspaceId)) return false;
          const isMine =
            filter === 'following'
              ? (t.watchers || []).some((w: any) => w.userId === userId)
              : t.ownerId === userId || (t.assignments || []).some((a: any) => a.userId === userId);
          if (!isMine) return false;
          const cat = t.status?.category || 'NOT_STARTED';
          if (filter === 'completed') return cat === 'DONE';
          if (cat === 'DONE' || cat === 'CANCELLED') return false;
          if (filter === 'today') {
            if (t.dueDate) {
              const due = new Date(t.dueDate);
              return due >= startOfToday && due <= endOfToday;
            }
            // Tasks created today without a due date are considered today's tasks
            const created = new Date(t.createdAt);
            return created >= startOfToday && created <= endOfToday;
          }
          if (!t.dueDate) return !['today', 'upcoming', 'overdue'].includes(filter || '');
          const due = new Date(t.dueDate);
          if (filter === 'upcoming') return due >= endOfToday && due <= in7Days;
          if (filter === 'overdue') return due < startOfToday;
          return true;
        });
      }
      throw err;
    }
  }

  /**
   * Retrieves dashboard summary metrics and project management widgets for a workspace,
   * strictly enforcing project visibility and workspace permissions.
   */
  async getDashboardSummary(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const in14Days = new Date(now.getTime() + 14 * 86400000);

    const accessibleProjectIds = this.projectAccess
      ? await this.projectAccess.getAccessibleProjectIds(userId, workspaceId)
      : null;

    const [taskScope, canReadTasks, canReadProjects, showActivity, showDepartments, showPeople, showWorkload] = await Promise.all([
      this.authz.getEffectiveScope?.(userId, PermissionKey.TASK_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.TASK_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.PROJECT_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.ACTIVITY_VIEW, { workspaceId }),
      this.authz.can(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId }),
      this.authz.can(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId }),
      this.authz.can(userId, PermissionKey.WORKLOAD_READ, { workspaceId }),
    ]);
    const ownWork = ['OWN', 'ASSIGNED'].includes(String(taskScope || ''));

    const projectScopeFilter: Prisma.TaskWhereInput = accessibleProjectIds
      ? {
          OR: [
            { projectId: null },
            { projectId: { in: accessibleProjectIds } },
          ],
        }
      : {};

    const taskWhereBase: Prisma.TaskWhereInput = {
      workspaceId,
      deletedAt: null,
      isArchived: false,
      ...projectScopeFilter,
      ...(ownWork
        ? {
            AND: [
              {
                OR: [
                  { assignments: { some: { userId } } },
                  { ownerId: userId },
                  { createdBy: userId },
                ],
              },
            ],
          }
        : {}),
    };

    const projectWhereBase: Prisma.ProjectWhereInput = {
      workspaceId,
      deletedAt: null,
      status: { not: 'ARCHIVED' },
      ...(accessibleProjectIds ? { id: { in: accessibleProjectIds } } : {}),
    };

    const [
      totalTasks,
      completedTasks,
      overdueTasks,
      urgentTasks,
      highTasks,
      mediumTasks,
      lowTasks,
      projects,
      totalMembers,
      recentTasks,
      upcomingMilestones,
      recentProjectActivity,
      departments,
      workspaceMembers,
    ] = await Promise.all([
      canReadTasks ? this.prisma.task.count({ where: taskWhereBase }) : Promise.resolve(0),
      canReadTasks ? this.prisma.task.count({ where: { ...taskWhereBase, status: { category: 'DONE' } } }) : Promise.resolve(0),
      canReadTasks
        ? this.prisma.task.count({
            where: {
              ...taskWhereBase,
              dueDate: { lt: startOfToday },
              status: { category: { notIn: ['DONE', 'CANCELLED'] } },
            },
          })
        : Promise.resolve(0),
      canReadTasks ? this.prisma.task.count({ where: { ...taskWhereBase, priority: 'URGENT' } }) : Promise.resolve(0),
      canReadTasks ? this.prisma.task.count({ where: { ...taskWhereBase, priority: 'HIGH' } }) : Promise.resolve(0),
      canReadTasks ? this.prisma.task.count({ where: { ...taskWhereBase, priority: 'MEDIUM' } }) : Promise.resolve(0),
      canReadTasks ? this.prisma.task.count({ where: { ...taskWhereBase, priority: 'LOW' } }) : Promise.resolve(0),
      canReadProjects
        ? this.prisma.project.findMany({
            where: projectWhereBase,
            include: {
              owner: { select: { id: true, displayName: true, avatarUrl: true } },
              members: {
                select: { userId: true, role: true },
              },
              departments: {
                include: { department: { select: { id: true, name: true, color: true } } },
              },
              _count: { select: { tasks: true, milestones: true } },
            },
            orderBy: { updatedAt: 'desc' },
          })
        : Promise.resolve([]),
      showPeople ? this.prisma.workspaceMembership.count({ where: { workspaceId, status: 'ACTIVE' } }) : Promise.resolve(0),
      canReadTasks
        ? this.prisma.task.findMany({
            where: taskWhereBase,
            include: {
              status: true,
              project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
            },
            orderBy: { updatedAt: 'desc' },
            take: 8,
          })
        : Promise.resolve([]),
      !canReadProjects || (accessibleProjectIds && accessibleProjectIds.length === 0)
        ? Promise.resolve([])
        : this.prisma.milestone.findMany({
            where: {
              workspaceId,
              ...(accessibleProjectIds ? { projectId: { in: accessibleProjectIds } } : {}),
              status: { notIn: ['COMPLETED', 'ACHIEVED', 'CANCELLED'] },
            },
            include: {
              project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
              responsibleUser: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { targetDate: 'asc' },
            take: 8,
          }),
      !showActivity || (accessibleProjectIds && accessibleProjectIds.length === 0)
        ? Promise.resolve([])
        : this.prisma.projectActivity.findMany({
            where: {
              workspaceId,
              ...(accessibleProjectIds ? { projectId: { in: accessibleProjectIds } } : {}),
            },
            include: {
              actor: { select: { id: true, displayName: true, avatarUrl: true } },
              project: { select: { id: true, name: true, identifierPrefix: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          }),
      showDepartments
        ? this.prisma.department.findMany({
            where: { workspaceId, deletedAt: null },
            include: {
              _count: { select: { projectDepartments: true, members: true } },
            },
            take: 8,
          })
        : Promise.resolve([]),
      showWorkload
        ? this.prisma.workspaceMembership.findMany({
            where: { workspaceId, status: 'ACTIVE' },
            include: {
              user: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            take: 10,
          })
        : Promise.resolve([]),
    ]);

    const myProjects = projects.filter(
      (p) => p.ownerId === userId || p.members.some((m) => m.userId === userId),
    );
    const activeProjectsList = projects.filter((p) =>
      ['ACTIVE', 'IN_PROGRESS', 'UNDER_REVIEW', 'PLANNING', 'NOT_STARTED'].includes(p.status),
    );
    const projectsDueSoon = projects.filter(
      (p) =>
        p.dueDate &&
        new Date(p.dueDate) >= startOfToday &&
        new Date(p.dueDate) <= in14Days &&
        !['COMPLETED', 'CANCELLED'].includes(p.status),
    );
    const overdueProjectsList = projects.filter(
      (p) =>
        p.dueDate &&
        new Date(p.dueDate) < startOfToday &&
        !['COMPLETED', 'CANCELLED'].includes(p.status),
    );

    // Employee workload summary across accessible tasks
    const activeAssignedTasks = await this.prisma.task.findMany({
      where: {
        ...taskWhereBase,
        status: { category: { notIn: ['DONE', 'CANCELLED'] } },
      },
      select: {
        id: true,
        dueDate: true,
        estimatedMinutes: true,
        assignments: { select: { userId: true } },
      },
    });

    const employeeWorkload = workspaceMembers.map((wm) => {
      const assigned = activeAssignedTasks.filter((t) =>
        t.assignments.some((a) => a.userId === wm.userId),
      );
      const overdueCount = assigned.filter(
        (t) => t.dueDate && new Date(t.dueDate) < startOfToday,
      ).length;
      return {
        userId: wm.userId,
        displayName: wm.user.displayName || 'Unnamed',
        avatarUrl: wm.user.avatarUrl,
        activeTasks: assigned.length,
        overdueTasks: overdueCount,
        estimatedHours:
          Math.round((assigned.reduce((acc, t) => acc + (t.estimatedMinutes || 60), 0) / 60) * 10) / 10,
      };
    });

    return {
      metrics: {
        totalTasks,
        activeTasks: totalTasks - completedTasks,
        completedTasks,
        overdueTasks,
        completionRate: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
        activeProjects: activeProjectsList.length,
        totalProjects: projects.length,
        totalMembers: showPeople ? totalMembers : 0,
        priorityBreakdown: {
          urgent: urgentTasks,
          high: highTasks,
          medium: mediumTasks,
          low: lowTasks,
        },
      },
      recentTasks,
      projectWidgets: {
        myProjects: myProjects.slice(0, 6),
        activeProjects: activeProjectsList.slice(0, 6),
        projectsDueSoon: projectsDueSoon.slice(0, 6),
        overdueProjects: overdueProjectsList.slice(0, 6),
        recentlyUpdatedProjects: projects.slice(0, 6),
        projectProgressOverview: projects.slice(0, 8).map((p) => ({
          id: p.id,
          name: p.name,
          identifierPrefix: p.identifierPrefix,
          color: p.color,
          status: p.status,
          progress: p.progress,
          dueDate: p.dueDate,
        })),
        departmentProjects: (showDepartments ? departments : []).map((d) => ({
          id: d.id,
          name: d.name,
          color: d.color,
          projectCount: d._count.projectDepartments,
          memberCount: d._count.members,
        })),
        upcomingMilestones,
        employeeWorkload: showWorkload ? employeeWorkload : [],
        recentProjectActivity: showActivity ? recentProjectActivity : [],
      },
    };
  }

  /**
   * Universal search across workspace entities (tasks, projects, lists), strictly enforcing project visibility.
   */
  async searchWorkspace(userId: string, workspaceId: string, query: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });

    if (!query || query.trim().length === 0) {
      return {
        tasks: [],
        projects: [],
        taskLists: [],
        ideas: [],
        employees: [],
        departments: [],
        clients: [],
        files: [],
      };
    }

    const q = query.trim();
    const ql = q.toLowerCase();

    const [
      canReadTasks,
      canReadProjects,
      canReadIdeas,
      canReadEmployees,
      canReadDepartments,
      canReadClients,
      taskScope,
      empScope,
    ] = await Promise.all([
      this.authz.can(userId, PermissionKey.TASK_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.PROJECT_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.IDEA_READ, { workspaceId }),
      this.authz.can(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId }),
      this.authz.can(userId, PermissionKey.DEPARTMENT_VIEW, { workspaceId }),
      this.authz.can(userId, PermissionKey.CLIENT_READ, { workspaceId }),
      this.authz.getEffectiveScope?.(userId, PermissionKey.TASK_READ, { workspaceId }) ?? Promise.resolve(PermissionScope.ALL),
      this.authz.getEffectiveScope?.(userId, PermissionKey.EMPLOYEES_VIEW, { workspaceId }) ?? Promise.resolve(PermissionScope.ALL),
    ]);

    try {
      const [accessibleProjectIds, taskVisibleUserIds, visibleEmployeeIds] = await Promise.all([
        this.projectAccess ? this.projectAccess.getAccessibleProjectIds(userId, workspaceId) : Promise.resolve(null),
        canReadTasks && (taskScope === PermissionScope.TEAM || taskScope === PermissionScope.DEPARTMENT)
          ? resolveVisibleEmployeeUserIds(this.prisma, userId, workspaceId, taskScope as PermissionScope, this.devStore)
          : Promise.resolve(null),
        canReadEmployees
          ? resolveVisibleEmployeeIds(this.prisma, userId, workspaceId, (empScope || PermissionScope.NO_ACCESS) as PermissionScope, this.devStore)
          : Promise.resolve([] as string[]),
      ]);

      const projectFilter = accessibleProjectIds
        ? { OR: [{ projectId: null }, { projectId: { in: accessibleProjectIds } }] }
        : {};

      const taskScopeWhere: Prisma.TaskWhereInput =
        taskScope === PermissionScope.OWN
          ? { OR: [{ ownerId: userId }, { createdBy: userId }] }
          : taskScope === PermissionScope.ASSIGNED
            ? { OR: [{ assignments: { some: { userId } } }, { ownerId: userId }, { createdBy: userId }] }
            : (taskScope === PermissionScope.TEAM || taskScope === PermissionScope.DEPARTMENT) && taskVisibleUserIds !== null
              ? {
                  OR: [
                    { ownerId: { in: taskVisibleUserIds } },
                    { createdBy: { in: taskVisibleUserIds } },
                    { assignments: { some: { userId: { in: taskVisibleUserIds } } } },
                  ],
                }
              : taskScope === PermissionScope.NO_ACCESS
                ? { id: '__no_access__' }
                : {};

      // Projects shared with the actor as a client (same rule as the file access controller)
      const clientLinks: Array<{ projectId: string; clientId: string }> =
        typeof this.prisma.projectClient?.findMany === 'function'
          ? await this.prisma.projectClient.findMany({
              where: {
                workspaceId,
                userId,
                status: 'ACTIVE',
                client: { status: 'ACTIVE', deletedAt: null },
                project: { deletedAt: null, status: { not: 'ARCHIVED' }, clientPortalEnabled: true },
              },
              select: { projectId: true, clientId: true },
            })
          : [];

      const [tasks, projects, taskLists, ideas, employees, departments, clients, taskFiles, projectFiles] =
        await Promise.all([
          canReadTasks
            ? this.prisma.task.findMany({
                where: {
                  workspaceId,
                  deletedAt: null,
                  // Preserve project and task-scope filters alongside text match
                  AND: [
                    projectFilter,
                    taskScopeWhere,
                    {
                      OR: [
                        { title: { contains: q, mode: 'insensitive' } },
                        { taskKey: { contains: q, mode: 'insensitive' } },
                      ],
                    },
                  ],
                },
                include: { status: true, project: { select: { id: true, name: true } } },
                take: 20,
              })
            : Promise.resolve([]),
          canReadProjects
            ? this.prisma.project.findMany({
                where: {
                  workspaceId,
                  deletedAt: null,
                  ...(accessibleProjectIds ? { id: { in: accessibleProjectIds } } : {}),
                  name: { contains: q, mode: 'insensitive' },
                },
                take: 10,
              })
            : Promise.resolve([]),
          canReadTasks && taskScope !== PermissionScope.OWN && taskScope !== PermissionScope.NO_ACCESS
            ? this.prisma.taskList.findMany({
                where: {
                  workspaceId,
                  deletedAt: null,
                  name: { contains: q, mode: 'insensitive' },
                  // PHX-007: project lists follow project access. Projectless (workspace-level) lists are
                  // visible to their creator, and to whoever holds the workspace-wide task scope.
                  OR: [
                    { projectId: { in: accessibleProjectIds ?? [] } },
                    {
                      projectId: null,
                      ...(taskScope === PermissionScope.ALL ? {} : { createdBy: userId }),
                    },
                  ],
                },
                take: 10,
              })
            : Promise.resolve([]),
          canReadIdeas
            ? (this.prisma as any).workspaceIdea
                ?.findMany?.({
                  where: {
                    AND: [
                      ideaVisibilityWhere(await loadIdeaViewerSafe(this.prisma, userId, workspaceId)),
                      { archivedAt: null },
                      {
                        OR: [
                          { title: { contains: q, mode: 'insensitive' } },
                          { description: { contains: q, mode: 'insensitive' } },
                        ],
                      },
                    ],
                  },
                  take: 10,
                })
                .catch(() => []) ?? Promise.resolve([])
            : Promise.resolve([]),
          canReadEmployees && (visibleEmployeeIds === null || visibleEmployeeIds.length > 0)
            ? this.prisma.employee
                .findMany({
                  where: {
                    workspaceId,
                    deletedAt: null,
                    ...(visibleEmployeeIds !== null ? { id: { in: visibleEmployeeIds } } : {}),
                    OR: [
                      { fullName: { contains: q, mode: 'insensitive' } },
                      { designation: { contains: q, mode: 'insensitive' } },
                    ],
                  },
                  select: {
                    id: true,
                    userId: true,
                    employeeCode: true,
                    fullName: true,
                    avatarUrl: true,
                    designation: true,
                    departmentId: true,
                    workMode: true,
                    status: true,
                  },
                  take: 10,
                })
                .catch(() => [])
            : Promise.resolve([]),
          canReadDepartments
            ? this.prisma.department
                .findMany({
                  where: {
                    workspaceId,
                    deletedAt: null,
                    name: { contains: q, mode: 'insensitive' },
                  },
                  select: { id: true, name: true, color: true, description: true },
                  take: 10,
                })
                .catch(() => [])
            : Promise.resolve([]),
          canReadClients
            ? (this.prisma as any).client
                ?.findMany?.({
                  where: {
                    workspaceId,
                    deletedAt: null,
                    OR: [
                      { name: { contains: q, mode: 'insensitive' } },
                      { companyName: { contains: q, mode: 'insensitive' } },
                    ],
                  },
                  select: { id: true, name: true, companyName: true, status: true },
                  take: 10,
                })
                .catch(() => []) ?? Promise.resolve([])
            : Promise.resolve([]),
          canReadTasks
            ? this.prisma.taskAttachment
                .findMany({
                  where: {
                    workspaceId,
                    deletedAt: null,
                    originalFileName: { contains: q, mode: 'insensitive' },
                    task: {
                      AND: [projectFilter, taskScopeWhere],
                    },
                  },
                  select: { id: true, originalFileName: true, taskId: true, mimeType: true, sizeBytes: true },
                  take: 10,
                })
                .catch(() => [])
            : Promise.resolve([]),
          canReadProjects
            ? (this.prisma as any).projectAttachment
                ?.findMany?.({
                  where: {
                    workspaceId,
                    deletedAt: null,
                    originalFileName: { contains: q, mode: 'insensitive' },
                    // PHX-007: every file of the projects the actor works in, plus the files shared with them as a client
                    OR: [
                      { projectId: { in: accessibleProjectIds ?? [] } },
                      ...clientLinks.map((link) => ({
                        projectId: link.projectId,
                        downloadEnabled: true,
                        OR: [
                          { visibility: 'CLIENT_VISIBLE' },
                          {
                            visibility: 'SELECTED_CLIENTS',
                            visibleClientIds: { contains: `"${link.clientId}"` },
                          },
                        ],
                      })),
                    ],
                  },
                  select: { id: true, originalFileName: true, projectId: true, mimeType: true, sizeBytes: true },
                  take: 10,
                })
                .catch(() => []) ?? Promise.resolve([])
            : Promise.resolve([]),
        ]);

      const files = [
        ...(taskFiles as any[]).map((f) => ({ ...f, entityType: 'task_attachment' })),
        ...(projectFiles as any[]).map((f) => ({ ...f, entityType: 'project_attachment' })),
      ];

      return { tasks, projects, taskLists, ideas, employees, departments, clients, files };
    } catch (err: any) {
      if (!this.devStore?.isDatabaseConnectionError(err)) throw err;
      const tasks = canReadTasks
        ? Array.from(this.devStore.tasks.values())
            .filter(
              (t) =>
                t.workspaceId === workspaceId &&
                !t.deletedAt &&
                (t.title?.toLowerCase().includes(ql) || t.taskKey?.toLowerCase().includes(ql)),
            )
            .slice(0, 20)
        : [];
      const projects = canReadProjects
        ? Array.from(this.devStore.projects.values())
            .filter(
              (p) =>
                p.workspaceId === workspaceId &&
                !p.deletedAt &&
                p.name?.toLowerCase().includes(ql),
            )
            .slice(0, 10)
        : [];
      const taskLists = canReadTasks
        ? Array.from(this.devStore.taskLists.values())
            .filter(
              (l) =>
                l.workspaceId === workspaceId &&
                !l.deletedAt &&
                l.name?.toLowerCase().includes(ql),
            )
            .slice(0, 10)
        : [];
      const ideas = canReadIdeas
        ? Array.from(this.devStore.ideas.values())
            .filter(
              (i) =>
                i.workspaceId === workspaceId &&
                (i.visibility !== 'PRIVATE' || i.authorId === userId) &&
                !i.deletedAt &&
                (i.title?.toLowerCase().includes(ql) || i.description?.toLowerCase().includes(ql)),
            )
            .slice(0, 10)
        : [];
      const departments = canReadDepartments
        ? Array.from(this.devStore.departments.values())
            .filter(
              (d) =>
                d.workspaceId === workspaceId &&
                !d.deletedAt &&
                d.name?.toLowerCase().includes(ql),
            )
            .slice(0, 10)
        : [];
      const clients = canReadClients
        ? (this.devStore.clients.get(workspaceId) || [])
            .filter((c) => !c.deletedAt && (c.name?.toLowerCase().includes(ql) || c.companyName?.toLowerCase().includes(ql)))
            .slice(0, 10)
        : [];

      return { tasks, projects, taskLists, ideas, employees: [], departments, clients, files: [] };
    }
  }

  private serializeJsonField(val: any): string | undefined {
    if (val === undefined) return undefined;
    if (val === null) return undefined;
    return typeof val === 'string' ? val : JSON.stringify(val);
  }

  private safeJsonParse<T>(val: string | null | undefined, fallback: T): T {
    if (!val) return fallback;
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }

  private formatSavedView(view: any) {
    return {
      ...view,
      sharedUserIds: this.safeJsonParse<string[]>(view.sharedUserIds, []),
      sharedDepartmentIds: this.safeJsonParse<string[]>(view.sharedDepartmentIds, []),
      parsedFilters: this.safeJsonParse<any>(view.filters, {}),
      parsedSorting: this.safeJsonParse<any>(view.sorting, {}),
      parsedGrouping: this.safeJsonParse<any>(view.grouping, {}),
      parsedVisibleColumns: this.safeJsonParse<string[]>(view.visibleColumns, []),
      parsedConfiguration: this.safeJsonParse<any>(view.configuration, {}),
    };
  }

  async createSavedView(userId: string, workspaceId: string, dto: CreateSavedViewDto) {
    const shareScope =
      dto.shareScope ||
      (dto.isShared === false ? 'PERSONAL' : dto.visibility === 'PRIVATE' ? 'PERSONAL' : 'PERSONAL');
    if (shareScope !== 'PERSONAL') {
      await this.authz.assertPermission(userId, PermissionKey.VIEW_MANAGE, { workspaceId });
    } else {
      await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    }

    const visibility = shareScope === 'PERSONAL' ? 'PRIVATE' : 'WORKSPACE';

    const payload = {
      workspaceId,
      projectId: dto.projectId || null,
      taskListId: dto.taskListId || null,
      ownerId: userId,
      name: dto.name.trim(),
      viewType: dto.viewType || 'TABLE',
      filters: this.serializeJsonField(dto.filters) || null,
      sorting: this.serializeJsonField(dto.sorting) || null,
      grouping: this.serializeJsonField(dto.grouping) || null,
      visibleColumns: this.serializeJsonField(dto.visibleColumns) || null,
      configuration: this.serializeJsonField(dto.configuration) || null,
      visibility,
      shareScope,
      sharedUserIds: dto.sharedUserIds ? JSON.stringify(dto.sharedUserIds) : null,
      sharedDepartmentIds: dto.sharedDepartmentIds ? JSON.stringify(dto.sharedDepartmentIds) : null,
      icon: dto.icon || null,
      color: dto.color || null,
      isPinned: dto.isPinned ?? false,
      sortOrder: dto.sortOrder ?? 0,
      presetKey: dto.presetKey || null,
      isDefault: dto.isDefault || false,
    };

    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      if (payload.isDefault) {
        for (const existing of this.devStore.savedViews.values()) {
          if (existing.workspaceId === workspaceId && existing.ownerId === userId) {
            existing.isDefault = false;
          }
        }
      }
      const created = {
        id: this.devStore.nextId('view'),
        ...payload,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      this.devStore.savedViews.set(created.id, created);
      return this.formatSavedView(created);
    }

    try {
      if (payload.isDefault) {
        await this.prisma.savedView.updateMany({
          where: { workspaceId, ownerId: userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      const created = await this.prisma.savedView.create({ data: payload });
      return this.formatSavedView(created);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const created = {
          id: this.devStore.nextId('view'),
          ...payload,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        this.devStore.savedViews.set(created.id, created);
        return this.formatSavedView(created);
      }
      throw err;
    }
  }

  async listSavedViews(userId: string, workspaceId: string, projectId?: string) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });

    let views: any[] = [];
    let userDeptIds: string[] = [];

    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      views = Array.from(this.devStore.savedViews.values()).filter(
        (v) => v.workspaceId === workspaceId && (!projectId || v.projectId === projectId),
      );
      for (const [deptId, members] of this.devStore.departmentMembers.entries()) {
        if (members.some((m) => m.userId === userId)) userDeptIds.push(deptId);
      }
    } else {
      try {
        const [dbViews, userDepts] = await Promise.all([
          this.prisma.savedView.findMany({
            where: {
              workspaceId,
              ...(projectId ? { projectId } : {}),
            },
            orderBy: [{ isPinned: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
          }),
          this.prisma.departmentMember.findMany({
            where: { userId, department: { workspaceId } },
            select: { departmentId: true },
          }),
        ]);
        views = dbViews;
        userDeptIds = userDepts.map((d) => d.departmentId);
      } catch (err: any) {
        if (this.devStore?.isDatabaseConnectionError(err)) {
          views = Array.from(this.devStore.savedViews.values()).filter(
            (v) => v.workspaceId === workspaceId && (!projectId || v.projectId === projectId),
          );
        } else {
          throw err;
        }
      }
    }

    const myDeptSet = new Set(userDeptIds);

    return views
      .sort((a, b) => Number(b.isPinned || 0) - Number(a.isPinned || 0) || (a.sortOrder || 0) - (b.sortOrder || 0))
      .filter((v: any) => {
        if (v.ownerId === userId) return true;
        if (v.shareScope === 'SPECIFIC') {
          const uIds = this.safeJsonParse<string[]>(v.sharedUserIds, []);
          const dIds = this.safeJsonParse<string[]>(v.sharedDepartmentIds, []);
          return uIds.includes(userId) || dIds.some((id) => myDeptSet.has(id));
        }
        return v.shareScope === 'WORKSPACE' || v.visibility === 'WORKSPACE';
      })
      .map((v: any) => this.formatSavedView(v));
  }

  async getSavedView(userId: string, viewId: string) {
    let view: any = null;
    if (this.devStore?.isDevModeActive() && this.devStore.savedViews.has(viewId)) {
      view = this.devStore.savedViews.get(viewId);
    } else {
      try {
        view = await this.prisma.savedView.findUnique({ where: { id: viewId } });
      } catch (err: any) {
        if (this.devStore?.isDatabaseConnectionError(err)) {
          view = this.devStore.savedViews.get(viewId) || null;
        } else {
          throw err;
        }
      }
    }

    if (!view) {
      throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved view not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, {
      workspaceId: view.workspaceId,
    });
    if (view.ownerId !== userId) {
      if (view.visibility === 'PRIVATE' && view.shareScope !== 'SPECIFIC') {
        throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved view not found.' });
      }
      if (view.shareScope === 'SPECIFIC') {
        const sharedUsers = this.safeJsonParse<string[]>(view.sharedUserIds, []);
        const sharedDepts = this.safeJsonParse<string[]>(view.sharedDepartmentIds, []);
        let matchesDept = false;
        if (sharedDepts.length > 0) {
          if (this.devStore?.isDevModeActive()) {
            matchesDept = sharedDepts.some((dId) =>
              (this.devStore!.departmentMembers.get(dId) || []).some((m) => m.userId === userId),
            );
          } else {
            const count = await this.prisma.departmentMember
              .count({ where: { userId, departmentId: { in: sharedDepts } } })
              .catch(() => 0);
            matchesDept = count > 0;
          }
        }
        if (!sharedUsers.includes(userId) && !matchesDept) {
          throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved view not found.' });
        }
      }
    }
    return this.formatSavedView(view);
  }

  async updateSavedView(userId: string, viewId: string, dto: UpdateSavedViewDto) {
    const devView = this.devStore?.savedViews.get(viewId);
    if (devView && this.devStore?.isDevModeActive()) {
      if (devView.ownerId !== userId) {
        await this.authz.assertPermission(userId, PermissionKey.VIEW_MANAGE, {
          workspaceId: devView.workspaceId,
        });
      }
      const shareScope =
        dto.shareScope ??
        (dto.isShared === true ? 'WORKSPACE' : dto.isShared === false ? 'PERSONAL' : devView.shareScope);
      const visibility = dto.visibility ?? (shareScope === 'PERSONAL' ? 'PRIVATE' : 'WORKSPACE');
      if (dto.isDefault) {
        for (const existing of this.devStore.savedViews.values()) {
          if (existing.workspaceId === devView.workspaceId && existing.ownerId === userId) {
            existing.isDefault = false;
          }
        }
      }
      Object.assign(devView, {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.viewType !== undefined ? { viewType: dto.viewType } : {}),
        ...(dto.filters !== undefined ? { filters: this.serializeJsonField(dto.filters) || null } : {}),
        ...(dto.sorting !== undefined ? { sorting: this.serializeJsonField(dto.sorting) || null } : {}),
        ...(dto.grouping !== undefined ? { grouping: this.serializeJsonField(dto.grouping) || null } : {}),
        ...(dto.visibleColumns !== undefined
          ? { visibleColumns: this.serializeJsonField(dto.visibleColumns) || null }
          : {}),
        ...(dto.configuration !== undefined
          ? { configuration: this.serializeJsonField(dto.configuration) || null }
          : {}),
        visibility,
        shareScope,
        ...(dto.sharedUserIds !== undefined ? { sharedUserIds: JSON.stringify(dto.sharedUserIds) } : {}),
        ...(dto.sharedDepartmentIds !== undefined
          ? { sharedDepartmentIds: JSON.stringify(dto.sharedDepartmentIds) }
          : {}),
        ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.isPinned !== undefined ? { isPinned: dto.isPinned } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
        updatedAt: new Date(),
      });
      return this.formatSavedView(devView);
    }

    const view = await this.prisma.savedView.findUnique({ where: { id: viewId } });
    if (!view) {
      throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved view not found.' });
    }
    if (view.ownerId !== userId) {
      await this.authz.assertPermission(userId, PermissionKey.VIEW_MANAGE, {
        workspaceId: view.workspaceId,
      });
    }
    const shareScope =
      dto.shareScope ??
      (dto.isShared === true ? 'WORKSPACE' : dto.isShared === false ? 'PERSONAL' : (view as any).shareScope);
    const visibility = dto.visibility ?? (shareScope === 'PERSONAL' ? 'PRIVATE' : 'WORKSPACE');

    if (dto.isDefault) {
      await this.prisma.savedView.updateMany({
        where: { workspaceId: view.workspaceId, ownerId: userId, isDefault: true, id: { not: viewId } },
        data: { isDefault: false },
      });
    }

    const updated = await this.prisma.savedView.update({
      where: { id: viewId },
      data: {
        name: dto.name?.trim(),
        viewType: dto.viewType,
        filters: dto.filters !== undefined ? this.serializeJsonField(dto.filters) : undefined,
        sorting: dto.sorting !== undefined ? this.serializeJsonField(dto.sorting) : undefined,
        grouping: dto.grouping !== undefined ? this.serializeJsonField(dto.grouping) : undefined,
        visibleColumns: dto.visibleColumns !== undefined ? this.serializeJsonField(dto.visibleColumns) : undefined,
        configuration: dto.configuration !== undefined ? this.serializeJsonField(dto.configuration) : undefined,
        visibility,
        shareScope,
        sharedUserIds: dto.sharedUserIds !== undefined ? JSON.stringify(dto.sharedUserIds) : undefined,
        sharedDepartmentIds: dto.sharedDepartmentIds !== undefined ? JSON.stringify(dto.sharedDepartmentIds) : undefined,
        icon: dto.icon,
        color: dto.color,
        isPinned: dto.isPinned,
        sortOrder: dto.sortOrder,
        isDefault: dto.isDefault,
      },
    });
    return this.formatSavedView(updated);
  }

  async deleteSavedView(userId: string, viewId: string) {
    const devView = this.devStore?.savedViews.get(viewId);
    if (devView && this.devStore?.isDevModeActive()) {
      if (devView.ownerId !== userId) {
        await this.authz.assertPermission(userId, PermissionKey.VIEW_MANAGE, {
          workspaceId: devView.workspaceId,
        });
      }
      this.devStore.savedViews.delete(viewId);
      return { success: true, message: 'Saved view deleted.' };
    }

    const view = await this.prisma.savedView.findUnique({ where: { id: viewId } });
    if (!view) {
      throw new NotFoundException({ code: 'VIEW_NOT_FOUND', message: 'Saved view not found.' });
    }
    if (view.ownerId !== userId) {
      await this.authz.assertPermission(userId, PermissionKey.VIEW_MANAGE, {
        workspaceId: view.workspaceId,
      });
    }
    await this.prisma.savedView.delete({ where: { id: viewId } });
    return { success: true, message: 'Saved view deleted.' };
  }

  async duplicateSavedView(userId: string, viewId: string) {
    const original = await this.getSavedView(userId, viewId);
    if (this.devStore?.isDevModeActive() && this.devStore.savedViews.has(viewId)) {
      const created = {
        ...original,
        id: this.devStore.nextId('view'),
        ownerId: userId,
        name: `${original.name} (Copy)`,
        visibility: 'PRIVATE',
        shareScope: 'PERSONAL',
        isPinned: false,
        isDefault: false,
        sortOrder: (original.sortOrder || 0) + 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      this.devStore.savedViews.set(created.id, created);
      return this.formatSavedView(created);
    }

    const created = await this.prisma.savedView.create({
      data: {
        workspaceId: original.workspaceId,
        projectId: original.projectId,
        taskListId: original.taskListId,
        ownerId: userId,
        name: `${original.name} (Copy)`,
        viewType: original.viewType,
        filters: original.filters,
        sorting: original.sorting,
        grouping: original.grouping,
        visibleColumns: original.visibleColumns,
        configuration: original.configuration,
        visibility: 'PRIVATE',
        shareScope: 'PERSONAL',
        icon: original.icon,
        color: original.color,
        isPinned: false,
        sortOrder: (original.sortOrder || 0) + 1,
        presetKey: original.presetKey,
        isDefault: false,
      },
    });
    return this.formatSavedView(created);
  }

  async reorderSavedViews(userId: string, workspaceId: string, orderedViewIds: string[]) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      orderedViewIds.forEach((id, index) => {
        const view = this.devStore!.savedViews.get(id);
        if (view && view.workspaceId === workspaceId && view.ownerId === userId) {
          view.sortOrder = index;
        }
      });
      return this.listSavedViews(userId, workspaceId);
    }

    await Promise.all(
      orderedViewIds.map((id, index) =>
        this.prisma.savedView.updateMany({
          where: { id, workspaceId, ownerId: userId },
          data: { sortOrder: index },
        }),
      ),
    );
    return this.listSavedViews(userId, workspaceId);
  }

  async executeSavedView(userId: string, viewId: string, pagination?: { limit?: number; offset?: number }) {
    const view = await this.getSavedView(userId, viewId);
    const parsedFilters = view.parsedFilters || {};
    const parsedSorting = view.parsedSorting || {};
    const parsedGrouping = view.parsedGrouping || {};

    if (!this.tasksService) {
      return { view, data: [], meta: { total: 0, limit: pagination?.limit || 50, offset: pagination?.offset || 0 } };
    }

    const result = await this.tasksService.queryTasks(userId, {
      workspaceId: view.workspaceId,
      projectId: view.projectId || parsedFilters.projectId || undefined,
      taskListId: view.taskListId || parsedFilters.taskListId || undefined,
      presetKey: view.presetKey || parsedFilters.presetKey || undefined,
      ...parsedFilters,
      sortBy: parsedSorting.sortBy || parsedFilters.sortBy || 'NEWEST',
      sortDirection: parsedSorting.sortDirection || parsedFilters.sortDirection,
      groupBy: parsedGrouping.groupBy || parsedFilters.groupBy,
      limit: pagination?.limit || 100,
      offset: pagination?.offset || 0,
    });

    return { view, ...result };
  }

  private formatTablePreferenceResponse(pref: any) {
    if (!pref) return pref;
    const parsedVisibleColumns = Array.isArray(pref.visibleColumns)
      ? pref.visibleColumns
      : this.safeJsonParse<string[] | null>(pref.visibleColumns, null);
    const parsedColumnOrder = Array.isArray(pref.columnOrder)
      ? pref.columnOrder
      : this.safeJsonParse<string[] | null>(pref.columnOrder, null);
    const parsedColumnWidths =
      pref.columnWidths && typeof pref.columnWidths === 'object'
        ? pref.columnWidths
        : this.safeJsonParse<Record<string, number> | null>(pref.columnWidths, null);
    return {
      ...pref,
      visibleColumns: parsedVisibleColumns,
      columnOrder: parsedColumnOrder,
      columnWidths: parsedColumnWidths,
      parsedVisibleColumns,
      parsedColumnOrder,
      parsedColumnWidths,
    };
  }

  async getTaskTablePreference(userId: string, workspaceId: string, contextKey = 'TASKS_HUB') {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const cacheKey = `${userId}:${workspaceId}:${contextKey}`;
    if (this.devStore?.isDevModeActive() && this.devStore.userTaskTablePreferences.has(cacheKey)) {
      return this.formatTablePreferenceResponse(this.devStore.userTaskTablePreferences.get(cacheKey));
    }
    try {
      const pref = await (this.prisma as any).userTaskTablePreference?.findUnique?.({
        where: { userId_workspaceId_contextKey: { userId, workspaceId, contextKey } },
      });
      if (!pref) {
        return {
          userId,
          workspaceId,
          contextKey,
          viewMode: 'TABLE',
          visibleColumns: null,
          columnOrder: null,
          columnWidths: null,
          sortBy: 'NEWEST',
          sortDirection: 'desc',
          groupBy: 'NONE',
          defaultSavedViewId: null,
        };
      }
      return this.formatTablePreferenceResponse(pref);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const cached = this.devStore.userTaskTablePreferences.get(cacheKey);
        return cached
          ? this.formatTablePreferenceResponse(cached)
          : {
              userId,
              workspaceId,
              contextKey,
              viewMode: 'TABLE',
              visibleColumns: null,
              columnOrder: null,
              columnWidths: null,
              sortBy: 'NEWEST',
              sortDirection: 'desc',
              groupBy: 'NONE',
              defaultSavedViewId: null,
            };
      }
      throw err;
    }
  }

  async upsertTaskTablePreference(userId: string, workspaceId: string, dto: UpsertTaskTablePreferenceDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
    const contextKey = dto.contextKey || 'TASKS_HUB';
    const cacheKey = `${userId}:${workspaceId}:${contextKey}`;

    const serialized = {
      viewMode: dto.viewMode,
      visibleColumns:
        dto.visibleColumns !== undefined ? this.serializeJsonField(dto.visibleColumns) || null : undefined,
      columnOrder: dto.columnOrder !== undefined ? this.serializeJsonField(dto.columnOrder) || null : undefined,
      columnWidths: dto.columnWidths !== undefined ? this.serializeJsonField(dto.columnWidths) || null : undefined,
      sortBy: dto.sortBy !== undefined ? dto.sortBy : undefined,
      sortDirection: dto.sortDirection !== undefined ? dto.sortDirection : undefined,
      groupBy: dto.groupBy !== undefined ? dto.groupBy : undefined,
      defaultSavedViewId: dto.defaultSavedViewId !== undefined ? dto.defaultSavedViewId : undefined,
    };

    if (this.devStore?.isDevModeActive() && this.devStore.workspaces.has(workspaceId)) {
      const existing = this.devStore.userTaskTablePreferences.get(cacheKey) || {
        id: this.devStore.nextId('tpref'),
        userId,
        workspaceId,
        contextKey,
        viewMode: 'TABLE',
        sortBy: 'NEWEST',
        sortDirection: 'desc',
        groupBy: 'NONE',
      };
      const merged = {
        ...existing,
        ...(serialized.viewMode !== undefined ? { viewMode: serialized.viewMode } : {}),
        ...(serialized.visibleColumns !== undefined ? { visibleColumns: serialized.visibleColumns } : {}),
        ...(serialized.columnOrder !== undefined ? { columnOrder: serialized.columnOrder } : {}),
        ...(serialized.columnWidths !== undefined ? { columnWidths: serialized.columnWidths } : {}),
        ...(serialized.sortBy !== undefined ? { sortBy: serialized.sortBy } : {}),
        ...(serialized.sortDirection !== undefined ? { sortDirection: serialized.sortDirection } : {}),
        ...(serialized.groupBy !== undefined ? { groupBy: serialized.groupBy } : {}),
        ...(serialized.defaultSavedViewId !== undefined ? { defaultSavedViewId: serialized.defaultSavedViewId } : {}),
        updatedAt: new Date(),
      };
      const formatted = this.formatTablePreferenceResponse(merged);
      this.devStore.userTaskTablePreferences.set(cacheKey, formatted);
      return formatted;
    }

    try {
      const saved = await (this.prisma as any).userTaskTablePreference.upsert({
        where: { userId_workspaceId_contextKey: { userId, workspaceId, contextKey } },
        create: {
          userId,
          workspaceId,
          contextKey,
          viewMode: serialized.viewMode || 'TABLE',
          visibleColumns: serialized.visibleColumns ?? null,
          columnOrder: serialized.columnOrder ?? null,
          columnWidths: serialized.columnWidths ?? null,
          sortBy: serialized.sortBy ?? 'NEWEST',
          sortDirection: serialized.sortDirection ?? 'desc',
          groupBy: serialized.groupBy ?? 'NONE',
          defaultSavedViewId: serialized.defaultSavedViewId ?? null,
        },
        update: {
          ...(serialized.viewMode !== undefined ? { viewMode: serialized.viewMode } : {}),
          ...(serialized.visibleColumns !== undefined ? { visibleColumns: serialized.visibleColumns } : {}),
          ...(serialized.columnOrder !== undefined ? { columnOrder: serialized.columnOrder } : {}),
          ...(serialized.columnWidths !== undefined ? { columnWidths: serialized.columnWidths } : {}),
          ...(serialized.sortBy !== undefined ? { sortBy: serialized.sortBy } : {}),
          ...(serialized.sortDirection !== undefined ? { sortDirection: serialized.sortDirection } : {}),
          ...(serialized.groupBy !== undefined ? { groupBy: serialized.groupBy } : {}),
          ...(serialized.defaultSavedViewId !== undefined
            ? { defaultSavedViewId: serialized.defaultSavedViewId }
            : {}),
        },
      });
      return this.formatTablePreferenceResponse(saved);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const fallback = this.formatTablePreferenceResponse({
          id: this.devStore.nextId('tpref'),
          userId,
          workspaceId,
          contextKey,
          viewMode: serialized.viewMode || 'TABLE',
          visibleColumns: serialized.visibleColumns ?? null,
          columnOrder: serialized.columnOrder ?? null,
          columnWidths: serialized.columnWidths ?? null,
          sortBy: serialized.sortBy ?? 'NEWEST',
          sortDirection: serialized.sortDirection ?? 'desc',
          groupBy: serialized.groupBy ?? 'NONE',
          defaultSavedViewId: serialized.defaultSavedViewId ?? null,
        });
        this.devStore.userTaskTablePreferences.set(cacheKey, fallback);
        return fallback;
      }
      throw err;
    }
  }

  /**
   * Computes dynamic predefined filter query in exact workspace timezone without OR clause overwrite,
   * supporting DevFallbackStore parity and REPEATING alias.
   */
  async getPredefinedFilterTasks(userId: string, workspaceId: string, presetKey: string) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const normalizedKey = presetKey.toUpperCase() === 'REPEATING' ? 'RECURRING_TASKS' : presetKey.toUpperCase();

    const devWs = this.devStore?.workspaces.get(workspaceId);
    let tz = devWs?.timezone || 'UTC';
    if (!devWs) {
      const ws = await this.prisma.workspace
        .findUnique({ where: { id: workspaceId }, select: { timezone: true } })
        .catch(() => null);
      if (ws?.timezone) tz = ws.timezone;
    }

    const now = new Date();
    const { startUtc, endUtc } = getTimezoneDayBoundsUtc(now, tz);
    const in7DaysUtc = new Date(endUtc.getTime() + 7 * 86400_000);

    if (this.tasksService && (normalizedKey !== 'UPCOMING_TASKS' && normalizedKey !== 'RECURRING_TASKS' && normalizedKey !== 'DEPARTMENT_TASKS')) {
      const queried = await this.tasksService.queryTasks(userId, {
        workspaceId,
        presetKey: normalizedKey,
        limit: 150,
      });
      return {
        presetKey: normalizedKey,
        timezone: tz,
        dayStartUtc: startUtc.toISOString(),
        dayEndUtc: endUtc.toISOString(),
        count: queried.data.length,
        tasks: queried.data,
      };
    }

    if (this.tasksService && normalizedKey === 'RECURRING_TASKS') {
      const queried = await this.tasksService.queryTasks(userId, {
        workspaceId,
        isRecurring: true,
        limit: 150,
      });
      return {
        presetKey: normalizedKey,
        timezone: tz,
        dayStartUtc: startUtc.toISOString(),
        dayEndUtc: endUtc.toISOString(),
        count: queried.data.length,
        tasks: queried.data,
      };
    }

    if (this.tasksService && normalizedKey === 'DEPARTMENT_TASKS') {
      const queried = await this.tasksService.queryTasks(userId, {
        workspaceId,
        scope: 'DEPT',
        limit: 150,
      });
      return {
        presetKey: normalizedKey,
        timezone: tz,
        dayStartUtc: startUtc.toISOString(),
        dayEndUtc: endUtc.toISOString(),
        count: queried.data.length,
        tasks: queried.data,
      };
    }

    if (this.tasksService && normalizedKey === 'UPCOMING_TASKS') {
      const queried = await this.tasksService.queryTasks(userId, {
        workspaceId,
        dueAfter: startUtc.toISOString(),
        dueBefore: in7DaysUtc.toISOString(),
        includeUntilDoneCarryForward: true,
        limit: 150,
      });
      const openTasks = queried.data.filter((t: any) => t.status?.category !== 'DONE' && t.status?.category !== 'CANCELLED');
      return {
        presetKey: normalizedKey,
        timezone: tz,
        dayStartUtc: startUtc.toISOString(),
        dayEndUtc: endUtc.toISOString(),
        count: openTasks.length,
        tasks: openTasks,
      };
    }

    const andClauses: Prisma.TaskWhereInput[] = [];
    const baseWhere: Prisma.TaskWhereInput = {
      workspaceId,
      deletedAt: null,
      isArchived: false,
    };

    const accessibleProjectIds = this.projectAccess
      ? await this.projectAccess.getAccessibleProjectIds(userId, workspaceId, { includeArchived: true })
      : null;
    if (accessibleProjectIds) {
      andClauses.push({ OR: [{ projectId: null }, { projectId: { in: accessibleProjectIds } }] });
    }

    switch (normalizedKey) {
      case 'DUE_TODAY':
        andClauses.push({ dueDate: { gte: startUtc, lte: endUtc }, status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'OVERDUE':
        andClauses.push({ dueDate: { lt: now }, status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'MY_OPEN':
        andClauses.push({ OR: [{ assignments: { some: { userId } } }, { ownerId: userId }] });
        andClauses.push({ status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'URGENT_OPEN':
        andClauses.push({ priority: { in: ['URGENT', 'HIGH'] }, status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'UPCOMING_TASKS':
        andClauses.push({ dueDate: { gte: startUtc, lte: in7DaysUtc }, status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'UNASSIGNED_TASKS':
        andClauses.push({ assignments: { none: {} }, departmentId: null, status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'AWAITING_APPROVAL':
        andClauses.push({
          OR: [{ approvalStatus: { in: ['SUBMITTED', 'IN_REVIEW', 'PENDING'] } }, { clientApprovalStatus: 'AWAITING_CLIENT_APPROVAL' }],
        });
        break;
      case 'CHANGES_REQUESTED':
        andClauses.push({
          OR: [
            { approvalStatus: 'CHANGES_REQUESTED' },
            { clientApprovalStatus: 'CHANGES_REQUESTED' },
            { checklists: { some: { items: { some: { approvalStatus: 'CHANGES_REQUESTED' } } } } },
          ],
        });
        break;
      case 'COMPLETED_TODAY':
        andClauses.push({ completedAt: { gte: startUtc, lte: endUtc }, status: { category: 'DONE' } });
        break;
      case 'RECURRING_TASKS':
        andClauses.push({
          OR: [{ isRecurrenceOccurrence: true }, { recurrenceSeriesId: { not: null } }, { recurrenceRule: { isNot: null } }],
        });
        break;
      case 'DEPARTMENT_TASKS':
        andClauses.push({ OR: [{ departmentId: { not: null } }, { departments: { some: {} } }] });
        andClauses.push({ status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
      case 'PENDING_WORK':
      default:
        andClauses.push({ status: { category: { notIn: ['DONE', 'CANCELLED'] } } });
        break;
    }

    const tasks = await this.prisma.task.findMany({
      where: { ...baseWhere, ...(andClauses.length ? { AND: andClauses } : {}) },
      include: {
        status: true,
        project: { select: { id: true, name: true, identifierPrefix: true, color: true } },
        department: { select: { id: true, name: true, color: true } },
        assignments: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } },
        checklists: { include: { items: true } },
      },
      orderBy: [{ dueDate: 'asc' }, { priority: 'asc' }, { updatedAt: 'desc' }],
      take: 150,
    });

    return {
      presetKey: normalizedKey,
      timezone: tz,
      dayStartUtc: startUtc.toISOString(),
      dayEndUtc: endUtc.toISOString(),
      count: tasks.length,
      tasks,
    };
  }
}
