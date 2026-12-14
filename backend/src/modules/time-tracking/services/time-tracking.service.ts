import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional, Inject, forwardRef } from '@nestjs/common';
import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { AuditService } from '../../audit/audit.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import {
  assertTaskReadable,
  isTaskEligibleForReadScope,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import { resolveVisibleEmployeeUserIds } from '../../hr/services/employee-scope.helper';
import {
  StartTimerDto,
  StopTimerDto,
  CreateManualTimeEntryDto,
  UpdateTimeEntryDto,
  DecideTimeEntryApprovalDto,
} from '../dto/time-tracking.dto';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';

/** WHERE fragment matching every entry except those a reviewer approved (see assertNotApprovedByReviewer). */
const NOT_APPROVED_BY_REVIEWER: Prisma.TimeEntryWhereInput = {
  NOT: { approvalStatus: 'APPROVED', approvedAt: { not: null } },
};

@Injectable()
export class TimeTrackingService {
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;
  @Optional() @Inject(forwardRef(() => ProjectAccessService)) private readonly projectAccess?: ProjectAccessService;

  private readonly logger = new Logger(TimeTrackingService.name);

  /**
   * PHX-009: the people whose time the actor may see under TIME_TRACKING_READ (OWN, TEAM, DEPARTMENT,
   * or ALL). Returns null for an unrestricted scope. The actor always sees their own entries.
   */
  async resolveVisibleTimeUserIds(actorId: string, workspaceId: string): Promise<Set<string> | null> {
    const scope =
      typeof this.authz.getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, PermissionKey.TIME_TRACKING_READ, { workspaceId })
        : PermissionScope.NO_ACCESS;
    const visible = await resolveVisibleEmployeeUserIds(this.prisma, actorId, workspaceId, scope, this.devStore);
    return visible === null ? null : new Set([...visible, actorId]);
  }

  /**
   * PHX-009: only an entry a reviewer approved is locked. Timers and manual entries that need no review are
   * stored as APPROVED with no `approvedAt`; their authors may still correct them.
   */
  private assertNotApprovedByReviewer(
    entry: { approvalStatus: string; approvedAt: Date | null },
    action: 'edited' | 'deleted',
  ): void {
    if (entry.approvalStatus !== 'APPROVED' || !entry.approvedAt) return;
    throw new ConflictException({
      code: 'TIME_ENTRY_LOCKED',
      message: `This time entry was approved by a reviewer and can no longer be ${action}.`,
    });
  }

  /** Throws when the entry's author is outside the actor's time-reporting scope. */
  private async assertTimeEntryAuthorVisible(actorId: string, workspaceId: string, authorUserId: string): Promise<void> {
    if (authorUserId === actorId) return;
    const visible = await this.resolveVisibleTimeUserIds(actorId, workspaceId);
    if (visible !== null && !visible.has(authorUserId)) {
      throw new ForbiddenException({
        code: 'TIME_ENTRY_ACCESS_DENIED',
        message: 'You cannot access time entries outside your authorized scope.',
      });
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    @Optional() private readonly configService?: TaskConfigurationService,
    @Optional() private readonly settingsService?: TaskSettingsService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private async getTimePolicy(workspaceId: string) {
    if (!this.configService) {
      return {
        timeTrackingEnabled: true,
        autoStartTimerOnInProgress: true,
        allowSimultaneousTimers: false,
        autoPauseRunningTimers: true,
        requireEstimateForAutoTrack: false,
        requireApprovalForManualEdits: false,
        timeAlertPercent1: 75,
        timeAlertPercent2: 100,
        timeAlertOnExceeded: true,
      };
    }
    const { effective } = await this.configService.resolveEffectiveConfiguration({ workspaceId });
    return effective;
  }

  /**
   * Checks estimate consumption thresholds and fires deduplicated notifications at e.g. 75%, 100%, Exceeded.
   */
  private async checkAndNotifyEstimateThresholds(taskId: string) {
    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        select: {
          id: true,
          workspaceId: true,
          taskKey: true,
          title: true,
          estimatedMinutes: true,
          ownerId: true,
          assignments: { select: { userId: true } },
        },
      });
      if (!task || !task.estimatedMinutes || task.estimatedMinutes <= 0 || !this.notificationsService) {
        return;
      }

      const policy = await this.getTimePolicy(task.workspaceId);
      const entries = await this.prisma.timeEntry.findMany({
        where: { taskId, deletedAt: null, endedAt: { not: null } },
        select: { durationSeconds: true },
      });
      const totalSeconds = entries.reduce((sum, e) => sum + (e.durationSeconds || 0), 0);
      const totalMinutes = totalSeconds / 60;
      const pct = Math.round((totalMinutes / task.estimatedMinutes) * 100);

      const thresholds = [
        { pct: policy.timeAlertPercent1, label: `${policy.timeAlertPercent1}%` },
        { pct: policy.timeAlertPercent2, label: `${policy.timeAlertPercent2}%` },
        ...(policy.timeAlertOnExceeded ? [{ pct: 101, label: 'Exceeded (100%+)' }] : []),
      ];

      const recipients = Array.from(
        new Set([task.ownerId, ...task.assignments.map((a) => a.userId)].filter(Boolean)),
      );

      for (const th of thresholds) {
        if (pct < th.pct) continue;
        const already = await this.prisma.taskActivity.count({
          where: { taskId, activityType: `time_threshold.${th.pct}` },
        });
        if (already > 0) continue;

        await this.prisma.taskActivity.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            actorId: task.ownerId,
            activityType: `time_threshold.${th.pct}`,
            newValue: `${pct}% of estimated time used (${Math.round(totalMinutes)}/${task.estimatedMinutes}m)`,
          },
        });

        for (const rId of recipients) {
          await this.notificationsService
            .createNotification({
              workspaceId: task.workspaceId,
              recipientUserId: rId,
              type: 'TIME_ESTIMATE_ALERT',
              eventKey: 'task.time_logged',
              sourceModule: 'TASKS',
              category: 'TASK_UPDATES',
              resourceType: 'TASK',
              resourceId: task.id,
              title: `Time budget ${th.label} reached: ${task.taskKey}`,
              body: `"${task.title}" has logged ${Math.round(totalMinutes)}m against ${task.estimatedMinutes}m estimate (${pct}%).`,
              metadata: { deepLinkUrl: `/tasks/${task.id}`, thresholdPercent: th.pct },
            })
            .catch(() => null);
        }
      }
    } catch (err: any) {
      this.logger.warn(`Failed checking estimate threshold for ${taskId}: ${err?.message}`);
    }
  }

  /**
   * Starts a live timer. Prevents duplicate active timers on same (user, task),
   * and enforces allowSimultaneousTimers policy across different tasks.
   */
  async startTimer(userId: string, dto: StartTimerDto) {
    const task = await this.prisma.task.findUnique({
      where: { id: dto.taskId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        taskKey: true,
        title: true,
        isArchived: true,
        deletedAt: true,
        approvalHold: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    if (task.isArchived) {
      throw new BadRequestException({ code: 'TASK_ARCHIVED', message: 'Cannot track time on an archived task.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TIME_TRACKING_CREATE },
    );

    const policy = await this.getTimePolicy(task.workspaceId);
    if (policy.timeTrackingEnabled === false) {
      throw new ForbiddenException({ code: 'TIME_TRACKING_DISABLED', message: 'Time tracking is disabled in this workspace.' });
    }

    if (task.approvalHold === 'CREATION' || (await this.approvalGate?.holdOf(task.id, undefined, task)) === 'CREATION') {
      throw new ConflictException({
        code: 'APPROVAL_PENDING',
        message: 'Time cannot be tracked until task creation is approved.',
        checkpoint: 'CREATION',
      });
    }

    await this.approvalGate?.work(userId, task.id);

    // Single query checks active timers for user while deduplicating same-task starts
    const existingActiveTimer = await this.prisma.timeEntry.findFirst({
      where: {
        userId,
        endedAt: null,
        entryType: { in: ['TIMER', 'AUTO'] },
        deletedAt: null,
      },
      include: {
        task: { select: { id: true, taskKey: true, title: true } },
      },
    });

    if (existingActiveTimer) {
      if (existingActiveTimer.taskId === dto.taskId) {
        return existingActiveTimer;
      }

      if (!policy.allowSimultaneousTimers) {
        if (existingActiveTimer.entryType === 'AUTO' && policy.autoPauseRunningTimers) {
          const now = new Date();
          const durationSeconds = Math.max(
            1,
            Math.round((now.getTime() - existingActiveTimer.startedAt.getTime()) / 1000),
          );
          await this.prisma.timeEntry.update({
            where: { id: existingActiveTimer.id },
            data: { endedAt: now, durationSeconds },
          });
        } else {
          throw new BadRequestException({
            code: 'ACTIVE_TIMER_EXISTS',
            message: `You already have an active timer running on task ${existingActiveTimer.task?.taskKey || existingActiveTimer.taskId} ("${existingActiveTimer.task?.title || 'Task'}"). Stop it before starting a new timer.`,
            activeTimerId: existingActiveTimer.id,
          });
        }
      }
    }

    const timer = await this.prisma.timeEntry.create({
      data: {
        workspaceId: task.workspaceId,
        taskId: dto.taskId,
        userId,
        startedAt: new Date(),
        entryType: 'TIMER',
        description: dto.description,
        isBillable: dto.isBillable || false,
        approvalStatus: 'APPROVED',
      },
      include: {
        task: { select: { id: true, taskKey: true, title: true } },
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: task.workspaceId,
      action: 'time_tracking.timer.started',
      resourceType: 'time_entry',
      resourceId: timer.id,
      metadata: { taskId: dto.taskId },
    });

    return timer;
  }

  /**
   * Automatic Rule-Based Lifecycle Hook invoked whenever a task status category transitions.
   * Starts AUTO timers when entering ACTIVE (In Progress) and stops them cleanly upon exiting.
   */
  async handleTaskStatusTransition(
    taskId: string,
    actorUserId: string,
    previousCategory: string | null | undefined,
    nextCategory: string | null | undefined,
  ) {
    if (previousCategory === nextCategory) return;

    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && !devTask.deletedAt && this.devStore?.isDevModeActive()) {
      const policy = await this.getTimePolicy(devTask.workspaceId).catch(() => null);
      if (!policy || !policy.timeTrackingEnabled || !policy.autoStartTimerOnInProgress) return;

      const entries = this.devStore.timeEntries.get(taskId) || [];
      const now = new Date();
      if (
        (previousCategory === 'ACTIVE' && nextCategory !== 'ACTIVE') ||
        nextCategory === 'DONE' ||
        nextCategory === 'CANCELLED'
      ) {
        for (const entry of entries) {
          if (
            !entry.endedAt &&
            !entry.deletedAt &&
            (entry.entryType === 'AUTO' || nextCategory === 'DONE' || nextCategory === 'CANCELLED')
          ) {
            entry.endedAt = now;
            entry.durationSeconds = Math.max(
              1,
              Math.round((now.getTime() - new Date(entry.startedAt).getTime()) / 1000),
            );
          }
        }
        this.devStore.timeEntries.set(taskId, entries);
        return;
      }

      if (nextCategory === 'ACTIVE') {
        if (policy.requireEstimateForAutoTrack && (!devTask.estimatedMinutes || devTask.estimatedMinutes <= 0)) {
          return;
        }
        const trackerIds =
          (devTask.assignments || []).length > 0
            ? Array.from(new Set((devTask.assignments as any[]).map((a) => a.userId)))
            : [actorUserId];
        for (const uid of trackerIds) {
          const alreadyOpen = entries.some((e) => e.userId === uid && !e.endedAt && !e.deletedAt);
          if (alreadyOpen) continue;
          entries.push({
            id: this.devStore.nextId('te'),
            workspaceId: devTask.workspaceId,
            taskId,
            userId: uid,
            startedAt: now,
            endedAt: null,
            durationSeconds: 0,
            entryType: 'AUTO',
            description: 'Auto-started on In Progress transition',
            isBillable: false,
            approvalStatus: 'APPROVED',
            deletedAt: null,
            createdAt: now,
          });
        }
        this.devStore.timeEntries.set(taskId, entries);
      }
      return;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        assignments: { select: { userId: true } },
        departments: { select: { departmentId: true } },
      },
    });
    if (!task || task.deletedAt) return;

    const policy = await this.getTimePolicy(task.workspaceId);
    if (!policy.timeTrackingEnabled || !policy.autoStartTimerOnInProgress) {
      return;
    }

    // Leaving IN_PROGRESS (ACTIVE) or entering DONE/CANCELLED -> Stop all AUTO running sessions on this task
    if (
      (previousCategory === 'ACTIVE' && nextCategory !== 'ACTIVE') ||
      nextCategory === 'DONE' ||
      nextCategory === 'CANCELLED'
    ) {
      const runningAuto = await this.prisma.timeEntry.findMany({
        where: {
          taskId,
          endedAt: null,
          deletedAt: null,
          ...(nextCategory === 'DONE' || nextCategory === 'CANCELLED' ? {} : { entryType: 'AUTO' }),
        },
      });
      const now = new Date();
      for (const entry of runningAuto) {
        const durationSeconds = Math.max(
          1,
          Math.round((now.getTime() - entry.startedAt.getTime()) / 1000),
        );
        await this.prisma.timeEntry.update({
          where: { id: entry.id },
          data: { endedAt: now, durationSeconds },
        });
      }
      if (runningAuto.length > 0) {
        await this.checkAndNotifyEstimateThresholds(taskId);
      }
      return;
    }

    // Entering IN_PROGRESS (ACTIVE) -> Evaluate matching TimeTrackingRule and start AUTO session(s)
    if (nextCategory === 'ACTIVE') {
      if (policy.requireEstimateForAutoTrack && (!task.estimatedMinutes || task.estimatedMinutes <= 0)) {
        return;
      }

      const matchedRule = this.settingsService
        ? await this.settingsService.matchTimeTrackingRuleForTask(task.workspaceId, task, actorUserId)
        : null;

      if (!matchedRule) {
        return;
      }

      // Track active assignees (or actor if unassigned)
      const trackerUserIds =
        task.assignments.length > 0
          ? Array.from(new Set(task.assignments.map((a) => a.userId)))
          : [actorUserId];

      const now = new Date();
      for (const targetUserId of trackerUserIds) {
        // Never duplicate running timer on the SAME task for same user
        const alreadyOnTask = await this.prisma.timeEntry.findFirst({
          where: {
            taskId,
            userId: targetUserId,
            endedAt: null,
            deletedAt: null,
          },
        });
        if (alreadyOnTask) continue;

        if (!policy.allowSimultaneousTimers && policy.autoPauseRunningTimers) {
          const otherActive = await this.prisma.timeEntry.findMany({
            where: {
              userId: targetUserId,
              endedAt: null,
              deletedAt: null,
            },
          });
          for (const prev of otherActive) {
            const elapsed = Math.max(1, Math.round((now.getTime() - prev.startedAt.getTime()) / 1000));
            await this.prisma.timeEntry.update({
              where: { id: prev.id },
              data: { endedAt: now, durationSeconds: elapsed },
            });
          }
        }

        await this.prisma.timeEntry.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            userId: targetUserId,
            ruleId: matchedRule.id,
            startedAt: now,
            entryType: 'AUTO',
            description: `Auto-tracked (${matchedRule.name})`,
            isBillable: Boolean(matchedRule.isBillableDefault),
            approvalStatus: 'APPROVED',
          },
        });
      }
    }
  }

  /**
   * Stops an active timer (TIMER or AUTO) with server-authoritative duration calculation.
   */
  async stopTimer(userId: string, dto?: StopTimerDto) {
    const timer = await this.prisma.timeEntry.findFirst({
      where: {
        ...(dto?.timeEntryId ? { id: dto.timeEntryId } : {}),
        ...(dto?.taskId ? { taskId: dto.taskId } : {}),
        userId,
        endedAt: null,
        entryType: { in: ['TIMER', 'AUTO'] },
        deletedAt: null,
      },
      include: {
        task: { select: { id: true, taskKey: true, title: true } },
      },
      orderBy: { startedAt: 'desc' },
    });

    if (!timer) {
      throw new NotFoundException({
        code: 'NO_ACTIVE_TIMER',
        message: 'No active timer found to stop.',
      });
    }

    await this.authz.assertPermission(userId, PermissionKey.TIME_TRACKING_CREATE, {
      workspaceId: timer.workspaceId,
    });

    const now = new Date();
    const durationSeconds = Math.max(1, Math.round((now.getTime() - timer.startedAt.getTime()) / 1000));

    const stopped = await this.prisma.timeEntry.update({
      where: { id: timer.id },
      data: {
        endedAt: now,
        durationSeconds,
        description: dto?.description !== undefined ? dto.description : timer.description,
      },
      include: {
        task: { select: { id: true, taskKey: true, title: true } },
      },
    });

    await this.audit.logEvent({
      userId,
      workspaceId: timer.workspaceId,
      action: 'time_tracking.timer.stopped',
      resourceType: 'time_entry',
      resourceId: timer.id,
      metadata: { durationSeconds, taskId: timer.taskId },
    });

    await this.checkAndNotifyEstimateThresholds(timer.taskId);

    return stopped;
  }

  /**
   * Returns current active timers for user if running (primary + full list when simultaneous timers enabled).
   */
  async getActiveTimer(userId: string) {
    try {
      return await this.prisma.timeEntry.findFirst({
        where: {
          userId,
          endedAt: null,
          entryType: { in: ['TIMER', 'AUTO'] },
          deletedAt: null,
        },
        include: {
          task: { select: { id: true, taskKey: true, title: true, workspaceId: true } },
        },
        orderBy: { startedAt: 'desc' },
      });
    } catch {
      return null;
    }
  }

  async getAllActiveTimers(userId: string) {
    try {
      return await this.prisma.timeEntry.findMany({
        where: {
          userId,
          endedAt: null,
          entryType: { in: ['TIMER', 'AUTO'] },
          deletedAt: null,
        },
        include: {
          task: { select: { id: true, taskKey: true, title: true, workspaceId: true } },
        },
        orderBy: { startedAt: 'desc' },
      });
    } catch {
      return [];
    }
  }

  /**
   * Creates a manual time entry (supports optional approval gate when workspace requires approval for manual adjustments).
   */
  async createManualEntry(userId: string, taskId: string, dto: CreateManualTimeEntryDto) {
    if (!dto.durationSeconds || dto.durationSeconds <= 0) {
      throw new BadRequestException({ code: 'INVALID_DURATION', message: 'Duration must be greater than zero seconds.' });
    }
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        id: true,
        workspaceId: true,
        projectId: true,
        parentTaskId: true,
        createdBy: true,
        ownerId: true,
        departmentId: true,
        isArchived: true,
        deletedAt: true,
        approvalHold: true,
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    if (task.isArchived) {
      throw new BadRequestException({ code: 'TASK_ARCHIVED', message: 'Cannot log time on an archived task.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TIME_TRACKING_CREATE },
    );

    const policy = await this.getTimePolicy(task.workspaceId);
    if (policy.timeTrackingEnabled === false) {
      throw new ForbiddenException({ code: 'TIME_TRACKING_DISABLED', message: 'Time tracking is disabled in this workspace.' });
    }
    if (task.approvalHold === 'CREATION' || (await this.approvalGate?.holdOf(task.id, undefined, task)) === 'CREATION') {
      throw new ConflictException({
        code: 'APPROVAL_PENDING',
        message: 'Time cannot be logged until task creation is approved.',
        checkpoint: 'CREATION',
      });
    }
    await this.approvalGate?.work(userId, task.id);

    const requiresApproval = policy.requireApprovalForManualEdits;

    const startedAt = new Date(dto.startedAt);
    const endedAt = dto.endedAt
      ? new Date(dto.endedAt)
      : new Date(startedAt.getTime() + dto.durationSeconds * 1000);
    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime()) || endedAt.getTime() < startedAt.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'End time must be after start time.' });
    }

    const entry = await this.prisma.timeEntry.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        userId,
        startedAt,
        endedAt,
        durationSeconds: dto.durationSeconds,
        entryType: 'MANUAL',
        description: dto.description,
        isBillable: dto.isBillable || false,
        approvalStatus: requiresApproval ? 'PENDING_APPROVAL' : 'APPROVED',
      },
    });

    await this.checkAndNotifyEstimateThresholds(taskId);

    return entry;
  }

  /**
   * Edits a time entry while preserving full revision history & optional manager approval gate.
   */
  async updateTimeEntry(userId: string, entryId: string, dto: UpdateTimeEntryDto) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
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
            isArchived: true,
            deletedAt: true,
          },
        },
      },
    });
    if (!entry || entry.deletedAt || !entry.task || entry.task.deletedAt) {
      throw new NotFoundException({ code: 'TIME_ENTRY_NOT_FOUND', message: 'Time entry not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      entry.task,
      {
        permission:
          entry.userId !== userId ? PermissionKey.TIME_TRACKING_MANAGE : PermissionKey.TIME_TRACKING_CREATE,
      },
    );

    await this.assertTimeEntryAuthorVisible(userId, entry.workspaceId, entry.userId);
    this.assertNotApprovedByReviewer(entry, 'edited');

    const policy = await this.getTimePolicy(entry.workspaceId);
    const canApproveDirectly =
      entry.userId !== userId &&
      Boolean(
        await this.authz
          .can?.(userId, PermissionKey.TIME_TRACKING_APPROVE, { workspaceId: entry.workspaceId })
          .catch(() => false),
      );

    let history: any[] = [];
    if ((entry as any).revisionHistory) {
      try {
        history = JSON.parse((entry as any).revisionHistory);
      } catch {
        history = [];
      }
    }

    history.push({
      editedAt: new Date().toISOString(),
      editedById: userId,
      previousDurationSeconds: entry.durationSeconds,
      newDurationSeconds: dto.durationSeconds ?? entry.durationSeconds,
      reason: dto.editReason || null,
    });

    const needsApproval = policy.requireApprovalForManualEdits && !canApproveDirectly;

    // Conditional write: the approved lock is part of the WHERE clause, so an approval that lands
    // after the read above wins and this edit changes nothing.
    const written = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, workspaceId: entry.workspaceId, deletedAt: null, ...NOT_APPROVED_BY_REVIEWER },
      data: {
        ...(dto.durationSeconds !== undefined ? { durationSeconds: dto.durationSeconds } : {}),
        ...(dto.startedAt !== undefined ? { startedAt: new Date(dto.startedAt) } : {}),
        ...(dto.endedAt !== undefined ? { endedAt: new Date(dto.endedAt) } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.isBillable !== undefined ? { isBillable: dto.isBillable } : {}),
        revisionHistory: JSON.stringify(history),
        approvalStatus: needsApproval ? 'PENDING_APPROVAL' : 'APPROVED',
        // An edit starts a new review: an earlier (rejected) decision no longer describes this entry.
        approvedById: null,
        approvedAt: null,
        rejectionReason: null,
      },
    });
    if (written.count === 0) {
      throw new ConflictException({
        code: 'TIME_ENTRY_LOCKED',
        message: 'This time entry was approved while you were editing it and can no longer be changed.',
      });
    }
    const updated = await this.prisma.timeEntry.findUniqueOrThrow({
      where: { id: entryId },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
      },
    });

    await this.checkAndNotifyEstimateThresholds(entry.taskId);

    return updated;
  }

  /**
   * Approves or rejects a pending manual time adjustment.
   */
  async decideTimeEntryApproval(
    userId: string,
    entryId: string,
    dto: DecideTimeEntryApprovalDto,
  ) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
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
    if (!entry || entry.deletedAt || !entry.task || entry.task.deletedAt) {
      throw new NotFoundException({ code: 'TIME_ENTRY_NOT_FOUND', message: 'Time entry not found.' });
    }

    const [canApprove, canManage] = await Promise.all([
      this.authz.can?.(userId, PermissionKey.TIME_TRACKING_APPROVE, { workspaceId: entry.workspaceId }).catch(() => false),
      this.authz.can?.(userId, PermissionKey.TIME_TRACKING_MANAGE, { workspaceId: entry.workspaceId }).catch(() => false),
    ]);
    if (!canApprove && !canManage) {
      throw new ForbiddenException({
        code: 'TIME_ENTRY_APPROVAL_DENIED',
        message: 'Insufficient permission to approve or reject time logs.',
      });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      entry.task,
      { permission: canApprove ? PermissionKey.TIME_TRACKING_APPROVE : PermissionKey.TIME_TRACKING_MANAGE },
    );
    await this.assertTimeEntryAuthorVisible(userId, entry.workspaceId, entry.userId);

    if (entry.userId === userId) {
      const policy = await this.getTimePolicy(entry.workspaceId);
      const ws = await this.prisma.workspace
        ?.findUnique?.({ where: { id: entry.workspaceId }, select: { ownerId: true } })
        .catch(() => null);
      if (policy.requireApprovalForManualEdits && ws?.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'TIME_ENTRY_SELF_APPROVAL_DISALLOWED',
          message: 'You cannot approve or reject your own time log.',
        });
      }
    }

    // Only a pending entry can be decided; the condition is part of the write so two decisions cannot both land.
    const decided = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, workspaceId: entry.workspaceId, deletedAt: null, approvalStatus: 'PENDING_APPROVAL' },
      data: {
        approvalStatus: dto.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
        approvedById: userId,
        approvedAt: new Date(),
        rejectionReason: dto.decision === 'REJECT' ? dto.rejectionReason || null : null,
      },
    });
    if (decided.count === 0) {
      throw new ConflictException({
        code: 'TIME_ENTRY_NOT_PENDING',
        message: 'This time entry is no longer pending approval.',
      });
    }

    return this.prisma.timeEntry.findUniqueOrThrow({ where: { id: entryId } });
  }

  /**
   * Lists time entries for a task.
   */
  async listTaskTimeEntries(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        devTask,
        { permission: PermissionKey.TIME_TRACKING_READ },
      );
      const devVisible = await this.resolveVisibleTimeUserIds(userId, devTask.workspaceId);
      return (this.devStore.timeEntries.get(taskId) || []).filter(
        (e) => !e.deletedAt && (devVisible === null || devVisible.has(e.userId)),
      );
    }

    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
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
      });

      if (!task || task.deletedAt) {
        throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
      }

      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        task,
        { permission: PermissionKey.TIME_TRACKING_READ },
      );

      const rows = await this.prisma.timeEntry.findMany({
        where: { taskId, deletedAt: null },
        include: {
          user: { select: { id: true, displayName: true, avatarUrl: true } },
        },
        orderBy: { startedAt: 'desc' },
      });
      // PHX-009: task readability is necessary but not sufficient; other people's entries follow the
      // actor's TIME_TRACKING_READ scope (OWN, TEAM, DEPARTMENT or ALL).
      const visibleUserIds = await this.resolveVisibleTimeUserIds(userId, task.workspaceId);
      return visibleUserIds === null ? rows : rows.filter((row) => visibleUserIds.has(row.userId));
    } catch (err: any) {
      if (err instanceof NotFoundException || err instanceof ForbiddenException) throw err;
      if (this.devStore?.isDevModeActive()) return [];
      throw err;
    }
  }

  /**
   * Lists workspace-wide task time entries (kept cleanly separated from HR Attendance logs).
   */
  async listWorkspaceTimeEntries(
    userId: string,
    workspaceId: string,
    query?: { approvalStatus?: string; userId?: string; entryType?: string },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TIME_TRACKING_READ, { workspaceId });
    const ctx = await resolveTaskReadContext(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      workspaceId,
      { permission: PermissionKey.TIME_TRACKING_READ },
    );
    if (ctx.readScope === PermissionScope.NO_ACCESS) return [];

    const rows = await this.prisma.timeEntry.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        ...(query?.approvalStatus ? { approvalStatus: query.approvalStatus } : {}),
        ...(query?.userId ? { userId: query.userId } : {}),
        ...(query?.entryType ? { entryType: query.entryType } : {}),
      },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
        task: {
          select: {
            id: true,
            taskKey: true,
            title: true,
            estimatedMinutes: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            deletedAt: true,
            assignments: { select: { userId: true } },
            watchers: { select: { userId: true } },
            departments: { select: { departmentId: true } },
          },
        },
      },
      orderBy: { startedAt: 'desc' },
      take: 200,
    });

    // PHX-009: entries of people outside the actor's TIME_TRACKING_READ scope are excluded before any total is built.
    const visibleUserIds = await this.resolveVisibleTimeUserIds(userId, workspaceId);
    return rows.filter((entry) => {
      if (visibleUserIds !== null && !visibleUserIds.has(entry.userId)) return false;
      if (!entry.task) return entry.userId === userId;
      return isTaskEligibleForReadScope({
        task: entry.task,
        userId,
        readScope: ctx.readScope,
        myDeptSet: ctx.myDeptSet,
        teamReportUserSet: ctx.teamReportUserSet,
        accessibleProjectSet: ctx.accessibleProjectSet,
      });
    });
  }

  /**
   * Deletes a time entry.
   */
  async deleteTimeEntry(userId: string, entryId: string) {
    const entry = await this.prisma.timeEntry.findUnique({
      where: { id: entryId },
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
            isArchived: true,
            deletedAt: true,
          },
        },
      },
    });

    if (!entry || entry.deletedAt || !entry.task || entry.task.deletedAt) {
      throw new NotFoundException({ code: 'TIME_ENTRY_NOT_FOUND', message: 'Time entry not found.' });
    }

    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      entry.task,
      {
        permission:
          entry.userId !== userId ? PermissionKey.TIME_TRACKING_MANAGE : PermissionKey.TIME_TRACKING_CREATE,
      },
    );

    await this.assertTimeEntryAuthorVisible(userId, entry.workspaceId, entry.userId);
    this.assertNotApprovedByReviewer(entry, 'deleted');

    // Conditional write: approval after the read above blocks the deletion in the same statement.
    const removed = await this.prisma.timeEntry.updateMany({
      where: { id: entryId, workspaceId: entry.workspaceId, deletedAt: null, ...NOT_APPROVED_BY_REVIEWER },
      data: { deletedAt: new Date() },
    });
    if (removed.count === 0) {
      throw new ConflictException({
        code: 'TIME_ENTRY_LOCKED',
        message: 'This time entry was approved while you were deleting it and can no longer be removed.',
      });
    }

    return { success: true, message: 'Time entry deleted.' };
  }
}
