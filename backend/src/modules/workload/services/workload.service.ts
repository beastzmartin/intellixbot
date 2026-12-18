import {
  Inject,
  Injectable,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import {
  PLATFORM_DEFAULT_TASK_POLICY,
  classifyWorkloadTier,
} from '../../task-settings/task-settings.constants';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { resolveVisibleTimeUserIds } from '../../time-tracking/helpers/time-visibility.helper';
import {
  TASK_READ_PARENT_SELECT,
  isTaskEligibleForReadScope,
  readableTaskWhere,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import {
  EvaluateAssignmentWorkloadDto,
  UpdateCapacityDto,
  WorkloadQueryDto,
} from '../dto/workload.dto';

@Injectable()
export class WorkloadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly configService?: TaskConfigurationService,
    @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService,
  ) {}

  /** Whose workload the reader's role covers; null means the whole workspace. */
  private async workloadLimit(
    userId: string,
    workspaceId: string,
  ): Promise<{ userIds: string[]; projectIds?: string[] } | null> {
    const ctx = await this.authz.resolveUserSecurityContext?.(userId, workspaceId);
    if (!ctx || ctx.isOwner) return null;
    const scope = ctx.permissionScopes[PermissionKey.WORKLOAD_READ];
    if (scope === PermissionScope.ALL) return null;
    if (scope === PermissionScope.SELECTED_PROJECTS) {
      const projectIds = ctx.projectAccess
        .filter((p) => ['OWNER', 'MANAGER', 'PROJECT_MANAGER', 'TEAM_LEAD'].includes(p.role.toUpperCase()))
        .map((p) => p.projectId);
      const rows = await this.prisma.projectMember.findMany({
        where: { projectId: { in: projectIds } },
        select: { userId: true },
      });
      return { userIds: [...new Set([userId, ...rows.map((r) => r.userId)])], projectIds };
    }
    const userIds = new Set([userId]);
    if (scope === PermissionScope.TEAM || scope === PermissionScope.DEPARTMENT) {
      ctx.managedTeamScope.forEach((id) => userIds.add(id));
      const rows = await this.prisma.departmentMember.findMany({
        where: { departmentId: { in: ctx.managedDepartmentIds } },
        select: { userId: true },
      });
      rows.forEach((r) => userIds.add(r.userId));
    }
    return { userIds: [...userIds] };
  }

  async getCapacity(userId: string, workspaceId: string, targetUserId?: string) {
    const own = !targetUserId || targetUserId === userId;
    await this.authz.assertPermission(
      userId,
      own ? PermissionKey.WORKSPACE_READ : PermissionKey.WORKLOAD_READ,
      { workspaceId },
    );

    const cal = await this.prisma.workingCalendar.findFirst({
      where: {
        workspaceId,
        userId: targetUserId || null,
      },
    });

    if (cal) {
      return {
        ...cal,
        workingDays: JSON.parse(cal.workingDays || '[1,2,3,4,5]'),
        holidays: JSON.parse(cal.holidays || '[]'),
      };
    }

    return {
      workspaceId,
      userId: targetUserId || null,
      dailyCapacityMinutes: 480,
      workingDays: [1, 2, 3, 4, 5],
      timezone: 'UTC',
      holidays: [],
    };
  }

  async updateCapacity(userId: string, workspaceId: string, dto: UpdateCapacityDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_UPDATE, { workspaceId });

    const existing = await this.prisma.workingCalendar.findFirst({
      where: { workspaceId, userId: dto.userId || null },
    });

    const updated = existing
      ? await this.prisma.workingCalendar.update({
          where: { id: existing.id },
          data: {
            dailyCapacityMinutes: dto.dailyCapacityMinutes,
            workingDays: JSON.stringify(dto.workingDays || [1, 2, 3, 4, 5]),
            timezone: dto.timezone || 'UTC',
            holidays: JSON.stringify(dto.holidays || []),
          },
        })
      : await this.prisma.workingCalendar.create({
          data: {
            workspaceId,
            userId: dto.userId || null,
            dailyCapacityMinutes: dto.dailyCapacityMinutes,
            workingDays: JSON.stringify(dto.workingDays || [1, 2, 3, 4, 5]),
            timezone: dto.timezone || 'UTC',
            holidays: JSON.stringify(dto.holidays || []),
          },
        });

    return {
      ...updated,
      workingDays: JSON.parse(updated.workingDays || '[1,2,3,4,5]'),
      holidays: JSON.parse(updated.holidays || '[]'),
    };
  }

  /**
   * Computes comprehensive workload matrix across workspace members using configurable
   * WorkspaceTaskPolicy thresholds (`FREE`, `BALANCED`, `BUSY`, `OVERLOADED`),
   * calculation modes (`TASK_COUNT`, `ESTIMATED_HOURS`, `REMAINING_HOURS`, `PRIORITY_WEIGHTED`, `CAPACITY_BASED`),
   * configured active status filters, subtask toggle, and unique deduplicated task attribution.
   */
  async getWorkspaceWorkload(userId: string, workspaceId: string, query: WorkloadQueryDto) {
    await this.authz.assertPermission(userId, PermissionKey.WORKLOAD_READ, { workspaceId });
    const limit = await this.workloadLimit(userId, workspaceId);

    // PHX-004: the same read predicate as the task list (TASK_READ scope + project boundary,
    // projectless tasks by their own scope policy) is applied to every row before estimates,
    // logged time, counts or per-person totals are summed. Missing read context fails closed.
    const readContext = this.projectAccess
      ? await resolveTaskReadContext(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess },
          userId,
          workspaceId,
          { permission: PermissionKey.TASK_READ },
        )
      : null;
    const readScope = readContext?.readScope ?? PermissionScope.NO_ACCESS;
    const accessibleProjectIds = readContext?.accessibleProjectIds ?? [];

    const resolvedPolicy = this.configService
      ? (
          await this.configService.resolveEffectiveConfiguration({
            workspaceId,
            // The thresholds of a project the reader cannot open are not theirs to see either
            projectId: query.projectId && accessibleProjectIds.includes(query.projectId) ? query.projectId : undefined,
            departmentId: query.departmentId,
          })
        ).effective
      : PLATFORM_DEFAULT_TASK_POLICY;

    const members = await this.prisma.workspaceMembership.findMany({
      // A fixed order, so that equal rows neither swap places nor repeat across pages
      orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
      where: {
        workspaceId,
        status: 'ACTIVE',
        ...(limit ? { userId: { in: limit.userIds } } : {}),
        ...(query.departmentId
          ? { user: { departmentMemberships: { some: { departmentId: query.departmentId } } } }
          : {}),
      },
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            email: true,
            avatarUrl: true,
            departmentMemberships: {
              select: {
                departmentId: true,
                department: { select: { id: true, name: true } },
              },
            },
          },
        },
      },
    });

    const includedCategories =
      resolvedPolicy.workloadIncludedCategories?.length > 0
        ? resolvedPolicy.workloadIncludedCategories
        : ['NOT_STARTED', 'ACTIVE'];

    const statusFilter: any =
      resolvedPolicy.workloadIncludedStatusIds && resolvedPolicy.workloadIncludedStatusIds.length > 0
        ? { id: { in: resolvedPolicy.workloadIncludedStatusIds } }
        : { status: { category: { in: includedCategories } } };

    const visibleTimeUsers = await resolveVisibleTimeUserIds(this.prisma, this.authz, userId, workspaceId);

    const candidateTasks =
      readScope === PermissionScope.NO_ACCESS
        ? []
        : await this.prisma.task.findMany({
            where: {
              workspaceId,
              deletedAt: null,
              isArchived: false,
              ...(resolvedPolicy.workloadIncludeSubtasks ? {} : { parentTaskId: null }),
              ...(resolvedPolicy.workloadIncludedStatusIds?.length
                ? { statusId: { in: resolvedPolicy.workloadIncludedStatusIds } }
                : statusFilter),
              // An empty project filter (or no accessible project) must not broaden scope: the
              // explicit filter is intersected with accessible projects, projectless tasks excepted.
              ...(query.projectId ? { projectId: query.projectId } : {}),
              AND: [
                readableTaskWhere(readContext!, userId),
                ...(limit
                  ? [
                      limit.projectIds
                        ? { projectId: { in: limit.projectIds } }
                        : { assignments: { some: { userId: { in: limit.userIds } } } },
                    ]
                  : []),
                ...(query.departmentId
                  ? [
                      {
                        OR: [
                          { departmentId: query.departmentId },
                          { departments: { some: { departmentId: query.departmentId } } },
                        ],
                      },
                    ]
                  : []),
              ],
            },
            include: {
              assignments: { select: { userId: true } },
              departments: { select: { departmentId: true } },
              watchers: { select: { userId: true } },
              parentTask: { select: TASK_READ_PARENT_SELECT },
              timeEntries: {
                where: {
                  deletedAt: null,
                  approvalStatus: { not: 'REJECTED' },
                  ...(visibleTimeUsers === null ? {} : { userId: { in: [...visibleTimeUsers] } }),
                },
                select: { durationSeconds: true },
              },
              status: { select: { id: true, name: true, color: true, category: true } },
            },
          });

    const tasks = readContext
      ? candidateTasks.filter((task) =>
          isTaskEligibleForReadScope({
            task,
            userId,
            readScope: readContext.readScope,
            myDeptSet: readContext.myDeptSet,
            teamReportUserSet: readContext.teamReportUserSet,
            accessibleProjectSet: readContext.accessibleProjectSet,
            inheritedHiddenTaskSet: readContext.inheritedHiddenTaskSet,
          }),
        )
      : [];

    const calendars = await this.prisma.workingCalendar.findMany({ where: { workspaceId } });
    const defaultCal = calendars.find((c) => !c.userId) || { dailyCapacityMinutes: 480 };

    const now = new Date();
    const startDate = query.startDate ? new Date(query.startDate) : now;
    const endDate = query.endDate ? new Date(query.endDate) : new Date(now.getTime() + 7 * 86400_000);

    const memberWorkloads = members.map((m) => {
      const userCal = calendars.find((c) => c.userId === m.userId) || defaultCal;
      const dailyCapMinutes = userCal.dailyCapacityMinutes || 480;
      const dailyCapHours = dailyCapMinutes / 60;
      const weeklyCapHours = dailyCapHours * 5;

      const userDeptIds = new Set(
        (m.user.departmentMemberships || []).map((dm: any) => dm.departmentId),
      );

      // Deduplicate tasks uniquely per employee even if assigned directly AND via department
      const uniqueTaskMap = new Map<string, any>();
      for (const t of tasks) {
        const directMatch = t.assignments.some((a) => a.userId === m.userId);
        const deptMatch =
          Boolean(t.departmentId && userDeptIds.has(t.departmentId)) ||
          (t.departments || []).some((td) => userDeptIds.has(td.departmentId));
        if (directMatch || deptMatch) {
          uniqueTaskMap.set(t.id, t);
        }
      }
      const userTasks = Array.from(uniqueTaskMap.values());

      const totalEstimatedMinutes = userTasks.reduce((sum, t) => sum + (t.estimatedMinutes || 60), 0);
      const totalLoggedMinutes = userTasks.reduce(
        (sum, t) =>
          sum +
          (t.timeEntries || []).reduce((s: number, e: any) => s + (e.durationSeconds || 0) / 60, 0),
        0,
      );
      const remainingMinutes = Math.max(0, totalEstimatedMinutes - totalLoggedMinutes);
      const priorityWeightedUnits = userTasks.reduce((sum, t) => {
        const w = resolvedPolicy.workloadPriorityWeights?.[t.priority] ?? 1;
        return sum + w;
      }, 0);

      const allocatedHours = Math.round((totalEstimatedMinutes / 60) * 10) / 10;
      const utilizationRate = weeklyCapHours > 0 ? Math.round((allocatedHours / weeklyCapHours) * 100) : 0;

      // Primary metric used to classify against Free / Balanced / Busy / Overloaded criteria
      let loadScore = userTasks.length;
      if (resolvedPolicy.workloadCalculationMode === 'ESTIMATED_HOURS') {
        loadScore = Math.round(allocatedHours * 10) / 10;
      } else if (resolvedPolicy.workloadCalculationMode === 'REMAINING_HOURS') {
        loadScore = Math.round((remainingMinutes / 60) * 10) / 10;
      } else if (resolvedPolicy.workloadCalculationMode === 'PRIORITY_WEIGHTED') {
        loadScore = Math.round(priorityWeightedUnits * 10) / 10;
      } else if (resolvedPolicy.workloadCalculationMode === 'CAPACITY_BASED') {
        loadScore = Math.round((utilizationRate / 10) * 10) / 10;
      }

      const tier = classifyWorkloadTier(loadScore, resolvedPolicy);
      const legacyStatus =
        tier === 'OVERLOADED' ? 'OVER_CAPACITY' : tier === 'FREE' ? 'UNDER_CAPACITY' : 'BALANCED';

      return {
        userId: m.userId,
        displayName: m.user.displayName || 'Team Member',
        email: m.user.email,
        avatarUrl: m.user.avatarUrl,
        departmentName: m.user.departmentMemberships?.[0]?.department?.name || null,
        user: m.user,
        dailyCapacityMinutes: dailyCapMinutes,
        weeklyCapacityMinutes: dailyCapMinutes * 5,
        dailyCapacityHours: dailyCapHours,
        weeklyCapacityHours: weeklyCapHours,
        allocatedMinutes: Math.round(totalEstimatedMinutes),
        allocatedHours,
        remainingHours: Math.max(0, Math.round((weeklyCapHours - allocatedHours) * 10) / 10),
        utilizationRate,
        taskCount: userTasks.length,
        loadScore,
        calculationMode: resolvedPolicy.workloadCalculationMode,
        workloadTier: tier,
        status: legacyStatus,
        tasks: userTasks.map((t) => ({
          id: t.id,
          taskKey: t.taskKey,
          taskNumber: t.taskNumber,
          title: t.title,
          priority: t.priority,
          dueDate: t.dueDate,
          estimatedMinutes: t.estimatedMinutes || 60,
          estimatedHours: (t.estimatedMinutes || 60) / 60,
        })),
      };
    });

    const overloadedMembers = memberWorkloads.filter((m) => m.workloadTier === 'OVERLOADED');
    const freeOrBalanced = memberWorkloads
      .filter((m) => m.workloadTier === 'FREE' || m.workloadTier === 'BALANCED')
      .sort((a, b) => a.loadScore - b.loadScore);

    const recommendations: any[] = [];
    if (overloadedMembers.length > 0 && freeOrBalanced.length > 0) {
      const donor = overloadedMembers[0];
      const receiver = freeOrBalanced[0];
      const transferTask = donor.tasks[0];
      if (transferTask) {
        recommendations.push({
          id: `REC-${donor.userId}-${receiver.userId}`,
          type: 'HIGH_LOAD_TRANSFER',
          title: 'Workload Rebalance Suggested',
          fromUserId: donor.userId,
          fromUserName: donor.displayName,
          fromUtilization: donor.utilizationRate,
          toUserId: receiver.userId,
          toUserName: receiver.displayName,
          toUtilization: receiver.utilizationRate,
          taskId: transferTask.id,
          taskTitle: transferTask.title,
          taskKey: transferTask.taskKey,
          estimatedMinutes: transferTask.estimatedMinutes,
          explanation: `${donor.displayName} is ${donor.workloadTier} (${donor.loadScore}) while ${receiver.displayName} is ${receiver.workloadTier} (${receiver.loadScore}).`,
        });
      }
    }

    return {
      workspaceId,
      startDate: startDate.toISOString(),
      endDate: endDate.toISOString(),
      timeframe: {
        startDate: startDate.toISOString(),
        endDate: endDate.toISOString(),
      },
      criteria: {
        freeMax: resolvedPolicy.workloadFreeMax,
        balancedMin: resolvedPolicy.workloadBalancedMin,
        balancedMax: resolvedPolicy.workloadBalancedMax,
        busyMin: resolvedPolicy.workloadBusyMin,
        busyMax: resolvedPolicy.workloadBusyMax,
        overloadedMin: resolvedPolicy.workloadOverloadedMin,
        calculationMode: resolvedPolicy.workloadCalculationMode,
        overloadAction: resolvedPolicy.workloadOverloadAction,
        includeSubtasks: resolvedPolicy.workloadIncludeSubtasks,
      },
      summary: {
        totalMembers: members.length,
        freeCount: memberWorkloads.filter((m) => m.workloadTier === 'FREE').length,
        balancedCount: memberWorkloads.filter((m) => m.workloadTier === 'BALANCED').length,
        busyCount: memberWorkloads.filter((m) => m.workloadTier === 'BUSY').length,
        overloadedCount: overloadedMembers.length,
        overCapacityCount: overloadedMembers.length,
        underCapacityCount: memberWorkloads.filter((m) => m.workloadTier === 'FREE').length,
      },
      members: memberWorkloads,
      recommendations,
    };
  }

  /**
   * Pre-assignment workload evaluator used during task creation & reassignment to surface
   * overload warnings/blocks and suggest alternative Free/Balanced teammates.
   */
  async evaluateAssignmentWorkload(
    userId: string,
    workspaceId: string,
    dto: EvaluateAssignmentWorkloadDto,
  ) {
    const workload = await this.getWorkspaceWorkload(userId, workspaceId, {
      projectId: dto.projectId,
      departmentId: dto.departmentId,
    });

    const additionalUnits =
      workload.criteria.calculationMode === 'TASK_COUNT'
        ? 1
        : workload.criteria.calculationMode === 'PRIORITY_WEIGHTED'
          ? 1
          : Math.round(((dto.additionalEstimatedMinutes || 60) / 60) * 10) / 10;

    const evaluated = dto.assigneeIds.map((id) => {
      const m = workload.members.find((item) => item.userId === id);
      if (!m) {
        return {
          userId: id,
          currentTier: 'FREE',
          projectedTier: 'FREE',
          wouldOverload: false,
          currentLoad: 0,
          projectedLoad: additionalUnits,
        };
      }
      const projectedLoad = Math.round((m.loadScore + additionalUnits) * 10) / 10;
      const projectedTier = classifyWorkloadTier(projectedLoad, {
        workloadFreeMax: workload.criteria.freeMax,
        workloadBalancedMin: workload.criteria.balancedMin,
        workloadBalancedMax: workload.criteria.balancedMax,
        workloadBusyMin: workload.criteria.busyMin,
        workloadBusyMax: workload.criteria.busyMax,
        workloadOverloadedMin: workload.criteria.overloadedMin,
      });
      return {
        userId: id,
        displayName: m.displayName,
        currentTier: m.workloadTier,
        projectedTier,
        wouldOverload: projectedTier === 'OVERLOADED',
        currentLoad: m.loadScore,
        projectedLoad,
      };
    });

    const overloadedTargets = evaluated.filter((e) => e.wouldOverload);
    const suggestedAlternatives = workload.members
      .filter((m) => !dto.assigneeIds.includes(m.userId) && (m.workloadTier === 'FREE' || m.workloadTier === 'BALANCED'))
      .sort((a, b) => a.loadScore - b.loadScore)
      .slice(0, 5)
      .map((m) => ({
        userId: m.userId,
        displayName: m.displayName,
        workloadTier: m.workloadTier,
        loadScore: m.loadScore,
        taskCount: m.taskCount,
      }));

    return {
      actionPolicy: workload.criteria.overloadAction,
      hasOverloadRisk: overloadedTargets.length > 0,
      blocked: workload.criteria.overloadAction === 'BLOCK' && overloadedTargets.length > 0,
      requiresConfirmation:
        workload.criteria.overloadAction === 'CONFIRM' && overloadedTargets.length > 0,
      evaluated,
      overloadedTargets,
      suggestedAlternatives,
    };
  }
}
