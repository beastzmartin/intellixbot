import { requestAuthContext } from '../../auth/request-auth-context';
import { IntellixSendResult } from '../../auth/providers/intellix/intellix.types';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import {
  createWorkerInstanceId,
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { NotificationChannelType } from '../../notifications/constants/notification.types';
import { TaskConfigurationService } from './task-configuration.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuditService } from '../../audit/audit.service';
import {
  PLATFORM_DEFAULT_TASK_POLICY,
  formatReminderOffsetLabel,
  normalizeAndCapReminderIntervals,
  suggestSmartReminderIntervals,
} from '../task-settings.constants';

export interface RequestedTaskReminderInput {
  reminderType?: string;
  offsetMinutes?: number;
  scheduledAt?: string;
  timezone?: string;
  channels?: string[];
}

const REMINDER_LEASE_MS = 120_000;

@Injectable()
export class TaskRemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskRemindersService.name);
  private readonly instanceId = createWorkerInstanceId('reminders');
  private pollInterval: NodeJS.Timeout | null = null;
  private isProcessing = false;
  private tickInFlight = false;
  private devModeLogged = false;

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: TaskConfigurationService,
    private readonly intellixService: IntellixService,
    private readonly notificationsService: NotificationsService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly notificationEngine?: NotificationEngineService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
    @Optional() private readonly audit?: AuditService,
  ) { }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }
    this.pollInterval = setInterval(() => {
      if (this.tickInFlight) return;
      this.tickInFlight = true;
      this.processDueReminders()
        .catch((err) => {
          if (!this.devModeLogged && (err?.code === 'P1001' || err?.message?.includes('database server'))) {
            this.devModeLogged = true;
            this.logger.warn(`Task reminder background polling paused: database server offline in dev mode.`);
            return;
          }
          if (!this.devModeLogged) {
            this.logger.warn(`Task reminder background poll error: ${sanitizeWorkerError(err)}`);
          }
        })
        .finally(() => {
          this.tickInFlight = false;
        });
    }, 30_000);
    if (typeof this.pollInterval.unref === 'function') {
      this.pollInterval.unref();
    }
  }

  onModuleDestroy() {
    if (this.pollInterval) {
      clearInterval(this.pollInterval);
      this.pollInterval = null;
    }
  }

  private async resolveReminderConfigSafe(params: {
    workspaceId: string;
    departmentId?: string | null;
    projectId?: string | null;
    templateId?: string | null;
    userId?: string | null;
  }) {
    if (typeof this.configService?.resolveEffectiveConfiguration === 'function') {
      return this.configService.resolveEffectiveConfiguration(params);
    }
    return {
      effective: { ...PLATFORM_DEFAULT_TASK_POLICY },
      workspaceTimezone: 'UTC',
    };
  }

  /**
   * Resolves deduplicated responsible recipients for task deadline reminders:
   * - Directly assigned users (`TaskAssignment`)
   * - Active members of assigned departments (`task.departmentId` & `task.departments`)
   * Strictly EXCLUDES creators and watchers unless they are also responsible assignees/department members,
   * and EXCLUDES inactive/suspended/removed members or client-only external accounts.
   */
  async resolveResponsibleRecipients(
    taskId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    const task = await db.task.findUnique({
      where: { id: taskId },
      include: {
        assignments: { select: { userId: true } },
        departments: { select: { departmentId: true } },
      },
    });
    if (!task) return [];

    const departmentIds = new Set<string>();
    if (task.departmentId) departmentIds.add(task.departmentId);
    for (const d of task.departments || []) {
      if (d.departmentId) departmentIds.add(d.departmentId);
    }

    const candidateUserIds = new Set<string>(
      (task.assignments || []).map((a) => a.userId).filter(Boolean),
    );

    if (departmentIds.size > 0) {
      const deptMembers = await db.departmentMember.findMany({
        where: { departmentId: { in: Array.from(departmentIds) } },
        select: { userId: true },
      });
      for (const dm of deptMembers) {
        if (dm.userId) candidateUserIds.add(dm.userId);
      }
    }

    if (candidateUserIds.size === 0) return [];

    // Filter strictly to active workspace memberships (non-external users)
    const activeMembers = await db.workspaceMembership.findMany({
      where: {
        workspaceId: task.workspaceId,
        userId: { in: Array.from(candidateUserIds) },
        status: 'ACTIVE',
      },
      include: {
        user: {
          select: {
            id: true,
            displayName: true,
            phoneNumber: true,
            status: true,
            deletedAt: true,
            accountType: true,
          },
        },
      },
    });

    const deduped = new Map<string, { userId: string; displayName: string; phoneNumber: string | null }>();
    for (const m of activeMembers) {
      const u = m.user;
      if (!u || u.deletedAt || u.status !== 'ACTIVE' || u.accountType === 'CLIENT_EXTERNAL') {
        continue;
      }
      if (!deduped.has(u.id)) {
        deduped.set(u.id, {
          userId: u.id,
          displayName: u.displayName || 'Team Member',
          phoneNumber: u.phoneNumber || null,
        });
      }
    }

    return Array.from(deduped.values());
  }

  /**
   * Cancels all pending reminders for a task (when completed, cancelled, archived, deleted, or reminders disabled).
   */
  async cancelTaskReminders(taskId: string, reason: string, db?: Prisma.TransactionClient) {
    if (this.devStore?.isDevModeActive()) {
      if (this.devStore.taskReminders.has(taskId)) {
        const updated = (this.devStore.taskReminders.get(taskId) || []).map((r) =>
          r.status === 'PENDING' ? { ...r, status: 'CANCELLED', cancelledAt: new Date(), lastError: reason } : r,
        );
        this.devStore.taskReminders.set(taskId, updated);
      }
      return;
    }

    const cancel = (db ?? this.prisma).taskReminder.updateMany({
      where: { taskId, status: { in: ['PENDING', 'PROCESSING'] } },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        nextRetryAt: null,
        lastError: reason,
      },
    });
    // Inside a caller's transaction a failure is that transaction's failure
    if (db) {
      await cancel;
      return;
    }
    await cancel.catch((err) => {
        this.logger.warn(`Failed cancelling reminders for task ${taskId}: ${err?.message}`);
      });
  }

  /**
   * Computes and synchronizes pending TaskReminder rows for a task according to workspace/project/template policies,
   * creator overrides, deduplicated responsible recipients, and the dueDate/timezone.
   */
  async syncRemindersForTask(
    taskId: string,
    requestedReminders?: RequestedTaskReminderInput[] | null,
    actorUserId?: string,
    options?: {
      templateId?: string | null;
      remindersDisabled?: boolean;
      useSmartDefaults?: boolean;
      /**
       * Writes inside the caller's transaction (a new task and its reminders commit together). Every failure is then
       * thrown, so the caller's transaction rolls back instead of keeping the task without the reminders asked for.
       */
      db?: Prisma.TransactionClient;
    },
  ) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      const ws = this.devStore.workspaces.get(devTask.workspaceId);
      if (
        devTask.deletedAt ||
        devTask.isArchived ||
        devTask.status?.category === 'DONE' ||
        devTask.status?.category === 'CANCELLED' ||
        devTask.remindersDisabled ||
        options?.remindersDisabled
      ) {
        await this.cancelTaskReminders(taskId, 'Task closed, archived, or reminders disabled');
        devTask.reminders = this.devStore.taskReminders.get(taskId) || [];
        return { scheduledCount: 0, warnings: [] as string[] };
      }

      // Cancel only currently PENDING reminders; retain historical SENT/FAILED/SKIPPED logs intact
      const existingList = (this.devStore.taskReminders.get(taskId) || []).map((r) =>
        r.status === 'PENDING' ? { ...r, status: 'CANCELLED', cancelledAt: new Date(), lastError: 'Superseded by schedule sync' } : r,
      );

      const specificReminders = (requestedReminders || []).filter(
        (r) => r.reminderType === 'SPECIFIC_TIME' && r.scheduledAt,
      );
      if (!devTask.dueDate && specificReminders.length === 0) {
        this.devStore.taskReminders.set(taskId, existingList);
        devTask.reminders = existingList;
        return { scheduledCount: 0, warnings: [] as string[] };
      }

      const { effective, workspaceTimezone } = await this.resolveReminderConfigSafe({
        workspaceId: devTask.workspaceId,
        departmentId: devTask.departmentId,
        projectId: devTask.projectId,
        templateId: options?.templateId,
        userId: actorUserId || devTask.createdBy,
      });

      const warnings: string[] = [];
      if (effective.maxRemindersPerTask === 0) {
        this.devStore.taskReminders.set(taskId, existingList);
        devTask.reminders = existingList;
        return { scheduledCount: 0, warnings: ['Workspace reminders limit is 0; no reminders scheduled.'] };
      }

      let rawOffsets: number[] = [];
      const customRequested = Array.isArray(requestedReminders) && requestedReminders.length > 0;
      if (customRequested) {
        if (!effective.allowCreatorReminderOverride) {
          warnings.push('Creator reminder customization is disabled; applying workspace default reminders.');
          rawOffsets = effective.defaultReminderMode === 'REMINDERS' ? effective.defaultReminderIntervals : [];
        } else {
          for (const req of requestedReminders!) {
            if (req.reminderType === 'AT_DUE_DATE') rawOffsets.push(0);
            else if (req.reminderType === 'BEFORE_DUE_DATE' && typeof req.offsetMinutes === 'number') {
              rawOffsets.push(req.offsetMinutes);
            }
          }
        }
      } else if (devTask.dueDate && effective.defaultReminderMode === 'REMINDERS') {
        if (options?.useSmartDefaults && effective.reminderSmartSuggestEnabled) {
          const minsLeft = Math.max(15, Math.round((new Date(devTask.dueDate).getTime() - Date.now()) / 60_000));
          rawOffsets = suggestSmartReminderIntervals(minsLeft, effective.maxRemindersPerTask);
        } else {
          rawOffsets = effective.defaultReminderIntervals;
        }
      }

      const capped = devTask.dueDate
        ? normalizeAndCapReminderIntervals(rawOffsets, effective.maxRemindersPerTask)
        : { intervals: [] as number[], truncated: false, removedDuplicates: false };
      if (capped.truncated) {
        warnings.push(
          `Selected reminders exceeded workspace maximum (${effective.maxRemindersPerTask}); kept closest to deadline.`,
        );
      }

      // Resolve responsible recipients strictly: direct assignees + assigned department members
      const deptIds = new Set<string>([
        ...(devTask.departmentId ? [devTask.departmentId] : []),
        ...((devTask.departments || []).map((d: any) => d.departmentId).filter(Boolean)),
      ]);
      const candidateIds = new Set<string>(
        (devTask.assignments || []).map((a: any) => a.userId).filter(Boolean),
      );
      for (const did of deptIds) {
        for (const dm of this.devStore.departmentMembers.get(did) || []) {
          if (dm.userId) candidateIds.add(dm.userId);
        }
        for (const emp of this.devStore.employees.values()) {
          if (emp.workspaceId === devTask.workspaceId && !emp.deletedAt && emp.status === 'ACTIVE' && emp.departmentId === did && emp.userId) {
            candidateIds.add(emp.userId);
          }
        }
      }
      const wsMembers = this.devStore.getWorkspaceMembers(devTask.workspaceId);
      const recipientIds = new Set<string>(
        Array.from(candidateIds).filter((uid) => {
          const m = wsMembers.find((wm) => wm.userId === uid);
          return m && m.status === 'ACTIVE' && m.user?.accountType !== 'CLIENT_EXTERNAL';
        }),
      );
      // Allow creator/owner solo fallback only for Personal Workspace or explicit SPECIFIC_TIME schedule when unassigned
      if (
        recipientIds.size === 0 &&
        (ws?.workspaceType === 'PERSONAL' || specificReminders.length > 0) &&
        (devTask.ownerId || actorUserId)
      ) {
        recipientIds.add(devTask.ownerId || actorUserId!);
      }

      const tz = devTask.dueTimezone || workspaceTimezone || 'Asia/Kolkata';
      const defaultChannels = effective.reminderChannels.length > 0 ? effective.reminderChannels.join(',') : 'WHATSAPP,IN_APP';
      const nowMs = Date.now();
      const processedDedupKeys = new Set(
        existingList.filter((r) => r.status === 'PROCESSED' && r.deduplicationKey).map((r) => r.deduplicationKey),
      );
      const newlyScheduled: any[] = [];

      for (const req of specificReminders) {
        const sched = new Date(req.scheduledAt!);
        if (!Number.isNaN(sched.getTime()) && sched.getTime() > nowMs - 60_000) {
          for (const uid of recipientIds) {
            const dedupKey = `trem:${taskId}:${uid}:SPEC:${sched.getTime()}`;
            if (processedDedupKeys.has(dedupKey)) continue;
            newlyScheduled.push({
              id: this.devStore.nextId('trem'),
              workspaceId: devTask.workspaceId,
              taskId,
              userId: uid,
              reminderType: 'SPECIFIC_TIME',
              scheduledAt: sched,
              offsetMinutes: 0,
              intervalLabel: sched.toISOString(),
              isRelative: false,
              channels: req.channels?.length ? req.channels.join(',') : defaultChannels,
              timezone: req.timezone || tz,
              status: 'PENDING',
              retryCount: 0,
              maxRetries: 3,
              deduplicationKey: dedupKey,
              createdAt: new Date(),
            });
          }
        }
      }

      for (const offset of capped.intervals) {
        if (!devTask.dueDate) continue;
        const due = new Date(devTask.dueDate);
        const sched = new Date(due.getTime() - offset * 60_000);
        if (sched.getTime() <= nowMs - 60_000) continue;
        for (const uid of recipientIds) {
          const dedupKey = `trem:${taskId}:${uid}:${offset}:${sched.getTime()}`;
          if (processedDedupKeys.has(dedupKey)) continue;
          newlyScheduled.push({
            id: this.devStore.nextId('trem'),
            workspaceId: devTask.workspaceId,
            taskId,
            userId: uid,
            reminderType: offset === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE',
            scheduledAt: sched,
            offsetMinutes: offset,
            intervalLabel: formatReminderOffsetLabel(offset),
            isRelative: true,
            channels: defaultChannels,
            timezone: tz,
            status: 'PENDING',
            retryCount: 0,
            maxRetries: 3,
            deduplicationKey: dedupKey,
            createdAt: new Date(),
          });
        }
      }

      const combined = [...newlyScheduled, ...existingList.filter((r) => r.status !== 'CANCELLED')];
      this.devStore.taskReminders.set(taskId, combined);
      devTask.reminders = combined;
      return { scheduledCount: newlyScheduled.length, warnings };
    }

    const db = options?.db ?? this.prisma;
    const strict = Boolean(options?.db);
    const task = await db.task.findUnique({
      where: { id: taskId },
      include: {
        status: true,
        project: { select: { id: true, name: true } },
      },
    });

    if (
      !task ||
      task.deletedAt ||
      task.isArchived ||
      task.status?.category === 'DONE' ||
      task.status?.category === 'CANCELLED'
    ) {
      await this.cancelTaskReminders(taskId, 'Task closed or archived', options?.db);
      return { scheduledCount: 0, warnings: [] as string[] };
    }

    // Cancel stale pending reminders before recomputing clean schedule
    await this.cancelTaskReminders(taskId, 'Superseded by schedule sync', options?.db);

    const specificReminders = (requestedReminders || []).filter(
      (r) => r.reminderType === 'SPECIFIC_TIME' && r.scheduledAt,
    );

    if ((!task.dueDate && specificReminders.length === 0) || task.remindersDisabled || options?.remindersDisabled) {
      return { scheduledCount: 0, warnings: [] as string[] };
    }

    const { effective, workspaceTimezone } = await this.resolveReminderConfigSafe({
      workspaceId: task.workspaceId,
      departmentId: task.departmentId,
      projectId: task.projectId,
      templateId: options?.templateId,
      userId: actorUserId || task.createdBy,
    });

    const warnings: string[] = [];

    if (effective.maxRemindersPerTask === 0) {
      return {
        scheduledCount: 0,
        warnings: ['Workspace reminders limit is 0; no reminders scheduled.'],
      };
    }

    let rawOffsets: number[] = [];
    const customRequested = Array.isArray(requestedReminders) && requestedReminders.length > 0;

    if (customRequested) {
      if (!effective.allowCreatorReminderOverride) {
        warnings.push('Creator reminder customization is disabled; applying workspace default reminders.');
        rawOffsets =
          effective.defaultReminderMode === 'REMINDERS' ? effective.defaultReminderIntervals : [];
      } else {
        for (const req of requestedReminders!) {
          if (req.reminderType === 'AT_DUE_DATE') {
            rawOffsets.push(0);
          } else if (req.reminderType === 'BEFORE_DUE_DATE' && typeof req.offsetMinutes === 'number') {
            rawOffsets.push(req.offsetMinutes);
          }
        }
      }
    } else if (task.dueDate && effective.defaultReminderMode === 'REMINDERS') {
      if (options?.useSmartDefaults && effective.reminderSmartSuggestEnabled) {
        const minsLeft = Math.max(15, Math.round((task.dueDate.getTime() - Date.now()) / 60_000));
        rawOffsets = suggestSmartReminderIntervals(minsLeft, effective.maxRemindersPerTask);
      } else {
        rawOffsets = effective.defaultReminderIntervals;
      }
    }

    const capped = task.dueDate
      ? normalizeAndCapReminderIntervals(rawOffsets, effective.maxRemindersPerTask)
      : { intervals: [] as number[], truncated: false, removedDuplicates: false };
    if (capped.truncated) {
      warnings.push(
        `Selected reminders exceeded workspace maximum (${effective.maxRemindersPerTask}); kept closest to deadline.`,
      );
    }
    if (capped.removedDuplicates) {
      warnings.push('Removed duplicate reminder intervals.');
    }

    if (capped.intervals.length === 0 && specificReminders.length === 0) {
      return { scheduledCount: 0, warnings };
    }

    const recipients = await this.resolveResponsibleRecipients(taskId, db);
    if (recipients.length === 0) {
      return { scheduledCount: 0, warnings };
    }

    const tz = task.dueTimezone || workspaceTimezone || 'UTC';
    const defaultChannels = effective.reminderChannels.length > 0 ? effective.reminderChannels.join(',') : 'WHATSAPP,IN_APP';
    const nowMs = Date.now();
    let createdCount = 0;

    const processed = db.taskReminder.findMany({
      where: { taskId, status: 'PROCESSED' },
      select: { deduplicationKey: true },
    });
    const processedRows = strict ? await processed : await processed.catch(() => []);
    const processedKeySet = new Set(processedRows.map((p) => p.deduplicationKey).filter(Boolean));

    for (const req of specificReminders) {
      const scheduledAt = new Date(req.scheduledAt!);
      if (Number.isNaN(scheduledAt.getTime()) || scheduledAt.getTime() <= nowMs - 60_000) {
        continue;
      }
      const channels = req.channels?.length ? req.channels.join(',') : defaultChannels;
      const reqTz = req.timezone || tz;
      for (const r of recipients) {
        const dedupKey = `trem:${taskId}:${r.userId}:SPEC:${scheduledAt.getTime()}`;
        if (processedKeySet.has(dedupKey)) continue;
        try {
          await db.taskReminder.upsert({
            where: { deduplicationKey: dedupKey },
            create: {
              workspaceId: task.workspaceId,
              taskId,
              userId: r.userId,
              reminderType: 'SPECIFIC_TIME',
              scheduledAt,
              offsetMinutes: 0,
              intervalLabel: `Specific time`,
              recipientMode: 'RESPONSIBLE',
              isRelative: false,
              channels,
              timezone: reqTz,
              status: 'PENDING',
              deduplicationKey: dedupKey,
            },
            update: {
              status: 'PENDING',
              cancelledAt: null,
              lastError: null,
              channels,
              timezone: reqTz,
            },
          });
          createdCount++;
        } catch (err: any) {
          if (strict) throw err;
          this.logger.warn(`Could not upsert specific reminder ${dedupKey}: ${err?.message}`);
        }
      }
    }

    for (const offsetMinutes of capped.intervals) {
      if (!task.dueDate) continue;
      const scheduledAt = new Date(task.dueDate.getTime() - offsetMinutes * 60_000);
      if (scheduledAt.getTime() <= nowMs - 60_000) {
        // Past reminder window, skip scheduling expired past alerts unless due within 60s
        continue;
      }
      const intervalLabel = formatReminderOffsetLabel(offsetMinutes);

      for (const r of recipients) {
        const dedupKey = `trem:${taskId}:${r.userId}:${offsetMinutes}:${scheduledAt.getTime()}`;
        if (processedKeySet.has(dedupKey)) continue;
        try {
          await db.taskReminder.upsert({
            where: { deduplicationKey: dedupKey },
            create: {
              workspaceId: task.workspaceId,
              taskId,
              userId: r.userId,
              reminderType: offsetMinutes === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE',
              scheduledAt,
              offsetMinutes,
              intervalLabel,
              recipientMode: 'RESPONSIBLE',
              isRelative: true,
              channels: defaultChannels,
              timezone: tz,
              status: 'PENDING',
              deduplicationKey: dedupKey,
            },
            update: {
              status: 'PENDING',
              cancelledAt: null,
              lastError: null,
              channels: defaultChannels,
              timezone: tz,
              intervalLabel,
            },
          });
          createdCount++;
        } catch (err: any) {
          if (strict) throw err;
          this.logger.warn(`Could not upsert reminder ${dedupKey}: ${err?.message}`);
        }
      }
    }

    return { scheduledCount: createdCount, warnings };
  }

  /**
   * Reschedules task reminders cleanly when dueDate or assignees change.
   */
  async rescheduleForTask(taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      let saved: RequestedTaskReminderInput[] | null = null;
      if (devTask.customReminderConfig) {
        try {
          const parsed = JSON.parse(devTask.customReminderConfig);
          if (Array.isArray(parsed)) {
            saved = parsed.map((entry: any) =>
              typeof entry === 'number'
                ? { reminderType: entry === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE', offsetMinutes: entry }
                : entry,
            );
          }
        } catch {
          saved = null;
        }
      }
      return this.syncRemindersForTask(taskId, saved, devTask.createdBy, {
        remindersDisabled: devTask.remindersDisabled,
      });
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, customReminderConfig: true, createdBy: true, remindersDisabled: true },
    });
    if (!task) return;

    let savedIntervals: RequestedTaskReminderInput[] | null = null;
    if (task.customReminderConfig) {
      try {
        const parsed = JSON.parse(task.customReminderConfig);
        if (Array.isArray(parsed)) {
          savedIntervals = parsed.map((entry: any) =>
            typeof entry === 'number'
              ? {
                reminderType: entry === 0 ? 'AT_DUE_DATE' : 'BEFORE_DUE_DATE',
                offsetMinutes: entry,
              }
              : entry,
          );
        }
      } catch {
        savedIntervals = null;
      }
    }

    return this.syncRemindersForTask(taskId, savedIntervals, task.createdBy, {
      remindersDisabled: task.remindersDisabled,
    });
  }

  /**
   * Workspace-scoped manual reminder dispatch restricted to workspace reminder administrators.
   * Never dispatches reminders belonging to any other workspace.
   */
  async dispatchWorkspaceDueReminders(
    actorId: string,
    workspaceId: string,
    limit = 50,
  ): Promise<{ workspaceId: string; processed: number; sent: number; failed: number; skipped: number }> {
    const allowedPerms = [
      PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE,
      PermissionKey.SETTINGS_UPDATE,
    ];
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertAdministrativeAction(actorId, workspaceId, allowedPerms, {
        action: 'task_settings.reminders.manual_dispatch',
        resourceType: 'task_reminder_queue',
        resourceId: workspaceId,
      });
    } else if (this.authz) {
      const [canRem, canSet] = await Promise.all([
        this.authz.can(actorId, PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE, { workspaceId }).catch(() => false),
        this.authz.can(actorId, PermissionKey.SETTINGS_UPDATE, { workspaceId }).catch(() => false),
      ]);
      if (!canRem && !canSet) {
        await this.authz.assertPermission(actorId, PermissionKey.TASK_SETTINGS_REMINDERS_MANAGE, { workspaceId });
      }
    } else {
      throw new Error('Authorization service unavailable for manual reminder dispatch.');
    }

    const result = await this.processDueReminders(limit, workspaceId);
    return { workspaceId, ...result };
  }

  /**
   * Processes due TaskReminders with WhatsApp dispatch via IntellixService + In-App notification + DeliveryLog audit.
   * Global execution (`workspaceId` omitted) is reserved for the internal background poller / trusted worker only.
   */
  async processDueReminders(
    limit = 50,
    workspaceId?: string,
  ): Promise<{ processed: number; sent: number; failed: number; skipped: number }> {
    const hasSqlSupport =
      !this.devStore?.isDevModeActive() &&
      typeof this.prisma.$queryRaw === 'function' &&
      typeof this.prisma.taskReminder?.updateMany === 'function';

    if (!hasSqlSupport && this.isProcessing) return { processed: 0, sent: 0, failed: 0, skipped: 0 };
    if (!hasSqlSupport) this.isProcessing = true;

    const startedMs = Date.now();
    const executionId = randomUUID();
    const safeLimit = Math.max(1, Math.min(500, Number(limit || 50)));
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    let processed = 0;
    let recoveredStale = 0;
    let lastErr: string | null = null;

    try {
      const now = new Date();
      if (this.devStore?.isDevModeActive()) {
        for (const [taskId, remList] of this.devStore.taskReminders.entries()) {
          const task = this.devStore.tasks.get(taskId);
          if (workspaceId && task?.workspaceId !== workspaceId) continue;
          for (const rem of remList) {
            if (processed >= safeLimit) break;
            if (rem.status !== 'PENDING') continue;
            const dueMs = rem.nextRetryAt
              ? new Date(rem.nextRetryAt).getTime()
              : new Date(rem.scheduledAt).getTime();
            if (dueMs > now.getTime()) continue;

            processed++;
            if (
              !task ||
              task.deletedAt ||
              task.isArchived ||
              task.remindersDisabled ||
              task.status?.category === 'DONE' ||
              task.status?.category === 'CANCELLED'
            ) {
              rem.status = 'CANCELLED';
              rem.cancelledAt = now;
              rem.lastError = 'Task no longer open';
              skipped++;
              continue;
            }

            const member = this.devStore
              .getWorkspaceMembers(task.workspaceId)
              .find((m) => m.userId === rem.userId);
            const ws = this.devStore.workspaces.get(task.workspaceId);
            const proj = task.projectId ? this.devStore.projects.get(task.projectId) : null;
            const channels = String(rem.channels || 'WHATSAPP,IN_APP')
              .split(',')
              .map((c) => c.trim());
            const label = rem.intervalLabel || formatReminderOffsetLabel(rem.offsetMinutes);

            if (channels.includes('IN_APP')) {
              await this.notificationsService
                .createNotification({
                  workspaceId: task.workspaceId,
                  recipientUserId: rem.userId,
                  type: 'TASK_REMINDER',
                  category: 'REMINDERS',
                  resourceType: 'TASK',
                  resourceId: task.id,
                  title: `Reminder: ${task.title}`,
                  body: `${task.taskKey} is due (${label}).`,
                  metadata: { deepLinkUrl: `/tasks/${task.id}`, offsetMinutes: rem.offsetMinutes },
                  deduplicationKey: `trem_inapp:${rem.id}`,
                })
                .catch(() => null);
            }

            const logs = this.devStore.reminderDeliveryLogs.get(taskId) || [];
            let terminalFailed = false;
            if (channels.includes('WHATSAPP')) {
              const phone = member?.user?.phoneNumber || member?.employee?.phoneNumber || null;
              if (!phone) {
                logs.unshift({
                  id: this.devStore.nextId('rlog'),
                  workspaceId: task.workspaceId,
                  reminderId: rem.id,
                  taskId,
                  userId: rem.userId,
                  channel: 'WHATSAPP',
                  status: 'SKIPPED',
                  attempt: (rem.retryCount || 0) + 1,
                  errorMessage: 'Recipient has no mobile phone number configured',
                  createdAt: now,
                });
              } else {
                const formattedDue = task.dueDate
                  ? new Intl.DateTimeFormat('en-US', {
                    timeZone: rem.timezone || ws?.timezone || 'UTC',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(new Date(task.dueDate))
                  : 'Scheduled';
                const appUrl = process.env.APP_WEB_URL || 'http://localhost:3000';
                const waRes = await this.intellixService.sendTaskReminderTemplate(
                  {
                    recipientPhoneNumber: phone,
                    recipientName: member?.user?.displayName || 'Team Member',
                    taskKey: task.taskKey,
                    taskTitle: task.title,
                    dueDateFormatted: formattedDue,
                    intervalLabel: label,
                    projectOrWorkspaceName: proj?.name || ws?.name || 'Workspace',
                    taskUrl: `${appUrl.replace(/\/$/, '')}/tasks/${task.id}`,
                  },
                  `reminder-${rem.id}`,
                );
                logs.unshift({
                  id: this.devStore.nextId('rlog'),
                  workspaceId: task.workspaceId,
                  reminderId: rem.id,
                  taskId,
                  userId: rem.userId,
                  channel: 'WHATSAPP',
                  status: waRes.success
                    ? 'SENT'
                    : waRes.status === 'CONFIGURATION_ERROR'
                      ? 'BLOCKED'
                      : 'FAILED',
                  attempt: (rem.retryCount || 0) + 1,
                  errorMessage: waRes.errorMessage || null,
                  deliveredAt: waRes.success ? now : null,
                  createdAt: now,
                });

                if (!waRes.success) {
                  const nextRetry = (rem.retryCount || 0) + 1;
                  const maxR = rem.maxRetries ?? 3;
                  if (waRes.status !== 'CONFIGURATION_ERROR' && nextRetry < maxR) {
                    rem.retryCount = nextRetry;
                    rem.nextRetryAt = new Date(Date.now() + nextRetry * 60_000);
                    rem.lastError = waRes.errorMessage || waRes.errorCode || 'DELIVERY_FAILED';
                    this.devStore.reminderDeliveryLogs.set(taskId, logs);
                    failed++;
                    continue;
                  }
                  rem.status = 'FAILED';
                  rem.processedAt = now;
                  rem.lastError = waRes.errorMessage || waRes.errorCode || 'WHATSAPP_DELIVERY_FAILED';
                  terminalFailed = true;
                }
              }
            }

            this.devStore.reminderDeliveryLogs.set(taskId, logs);
            if (terminalFailed) {
              failed++;
            } else {
              rem.status = 'PROCESSED';
              rem.processedAt = now;
              rem.lastError = null;
              sent++;
            }
          }
        }
        return { processed, sent, failed, skipped };
      }

      if (hasSqlSupport) {
        const nowIso = now.toISOString();
        const recoverRows = await this.prisma.$queryRaw<Array<{ recovered: number }>>`
          WITH expired AS (
            SELECT "id", "retry_count", "max_retries"
            FROM "task_reminders"
            WHERE "status" = 'PROCESSING'
              AND ("next_retry_at" IS NULL OR "next_retry_at" <= (${nowIso})::timestamp)
              AND (${workspaceId ? Prisma.sql`"workspace_id" = ${workspaceId}` : Prisma.sql`TRUE`})
            FOR UPDATE SKIP LOCKED
          ),
          upd AS (
            UPDATE "task_reminders" r
            SET "status" = CASE WHEN e."retry_count" + 1 >= e."max_retries" THEN 'FAILED' ELSE 'PENDING' END,
                "retry_count" = e."retry_count" + 1,
                "next_retry_at" = CASE WHEN e."retry_count" + 1 >= e."max_retries" THEN NULL ELSE (${nowIso})::timestamp END,
                "processed_at" = CASE WHEN e."retry_count" + 1 >= e."max_retries" THEN (${nowIso})::timestamp ELSE NULL END,
                "last_error" = 'STALE_WORKER_LOCK'
            FROM expired e
            WHERE r."id" = e."id"
            RETURNING r."id"
          )
          SELECT count(*)::int AS "recovered" FROM upd
        `;
        recoveredStale = Number(recoverRows?.[0]?.recovered || 0);
      }

      const maxPasses = 4;
      for (let pass = 0; pass < maxPasses && sent + failed < safeLimit; pass++) {
        const batchRemaining = safeLimit - (sent + failed);
        const batchNow = new Date();
        const claimTag = `CLAIM:${this.instanceId}:${executionId}:${pass}`;
        const leaseUntil = new Date(batchNow.getTime() + REMINDER_LEASE_MS);
        const batchNowIso = batchNow.toISOString();
        const leaseUntilIso = leaseUntil.toISOString();
        let dueReminders: any[] = [];

        if (hasSqlSupport) {
          const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
            UPDATE "task_reminders" r
            SET "status" = 'PROCESSING',
                "next_retry_at" = (${leaseUntilIso})::timestamp,
                "last_error" = ${claimTag}
            FROM (
              SELECT "id"
              FROM "task_reminders"
              WHERE "status" = 'PENDING'
                AND (${workspaceId ? Prisma.sql`"workspace_id" = ${workspaceId}` : Prisma.sql`TRUE`})
                AND (
                  ("next_retry_at" IS NULL AND "scheduled_at" <= (${batchNowIso})::timestamp)
                  OR ("next_retry_at" <= (${batchNowIso})::timestamp)
                )
              ORDER BY COALESCE("next_retry_at", "scheduled_at") ASC, "scheduled_at" ASC, "id" ASC
              LIMIT ${batchRemaining}
              FOR UPDATE SKIP LOCKED
            ) c
            WHERE r."id" = c."id"
            RETURNING r."id"
          `;
          if (!claimed || claimed.length === 0) break;
          const claimedIds = claimed.map((c) => c.id);
          dueReminders = await this.prisma.taskReminder.findMany({
            where: { id: { in: claimedIds }, status: 'PROCESSING', lastError: claimTag },
            include: {
              task: {
                include: {
                  status: true,
                  workspace: { select: { id: true, name: true, timezone: true } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
            orderBy: { scheduledAt: 'asc' },
          });
        } else {
          dueReminders = await this.prisma.taskReminder.findMany({
            where: {
              status: 'PENDING',
              ...(workspaceId ? { task: { workspaceId } } : {}),
              OR: [
                { nextRetryAt: null, scheduledAt: { lte: batchNow } },
                { nextRetryAt: { lte: batchNow } },
              ],
            },
            include: {
              task: {
                include: {
                  status: true,
                  workspace: { select: { id: true, name: true, timezone: true } },
                  project: { select: { id: true, name: true } },
                },
              },
            },
            orderBy: { scheduledAt: 'asc' },
            take: batchRemaining,
          });
          if (dueReminders.length === 0) break;
        }

        const commitClaimedUpdate = async (remId: string, data: Prisma.TaskReminderUpdateManyMutationInput): Promise<boolean> => {
          if (hasSqlSupport) {
            const res = await this.prisma.taskReminder.updateMany({
              where: { id: remId, status: 'PROCESSING', lastError: claimTag, nextRetryAt: leaseUntil },
              data,
            });
            return Boolean(res && res.count > 0);
          }
          await this.prisma.taskReminder.update({ where: { id: remId }, data: data as any });
          return true;
        };

        for (const rem of dueReminders) {
          processed++;
          const task = rem.task;
          if (
            !task ||
            task.deletedAt ||
            task.isArchived ||
            task.remindersDisabled ||
            task.status?.category === 'DONE' ||
            task.status?.category === 'CANCELLED'
          ) {
            await commitClaimedUpdate(rem.id, {
              status: 'CANCELLED',
              cancelledAt: new Date(),
              nextRetryAt: null,
              lastError: 'Task no longer open',
            });
            skipped++;
            continue;
          }

          const [{ effective }, wsSettings, membership] = await Promise.all([
            this.resolveReminderConfigSafe({
              workspaceId: task.workspaceId,
              departmentId: task.departmentId,
              projectId: task.projectId,
            }),
            this.prisma.workspaceSettings.findUnique({ where: { workspaceId: task.workspaceId } }).catch(() => null),
            this.prisma.workspaceMembership.findUnique({
              where: { workspaceId_userId: { workspaceId: task.workspaceId, userId: rem.userId } },
              include: {
                user: { select: { id: true, displayName: true, phoneNumber: true, status: true, deletedAt: true } },
              },
            }),
          ]);

          if (
            effective.maxRemindersPerTask === 0 ||
            wsSettings?.taskReminders === false ||
            !membership ||
            membership.status !== 'ACTIVE' ||
            !membership.user ||
            membership.user.deletedAt ||
            membership.user.status !== 'ACTIVE'
          ) {
            const cancelled = await commitClaimedUpdate(rem.id, {
              status: 'CANCELLED',
              cancelledAt: new Date(),
              nextRetryAt: null,
              lastError: 'Recipient or policy inactive',
            });
            if (cancelled) {
              await this.prisma.reminderDeliveryLog.create({
                data: {
                  workspaceId: task.workspaceId,
                  reminderId: rem.id,
                  taskId: task.id,
                  userId: rem.userId,
                  channel: 'WHATSAPP',
                  status: 'SKIPPED',
                  attempt: rem.retryCount + 1,
                  errorMessage: 'Workspace reminder setting disabled or recipient inactive',
                },
              });
              skipped++;
            }
            continue;
          }

          const channels = String(rem.channels || 'WHATSAPP,IN_APP').split(',').map((c: string) => c.trim());
          const appUrl = process.env.APP_WEB_URL || 'http://localhost:3000';
          const taskUrl = `${appUrl.replace(/\/$/, '')}/tasks/${task.id}`;
          const label = rem.intervalLabel || formatReminderOffsetLabel(rem.offsetMinutes);

          let terminalFailed = false;
          let retryScheduled = false;
          let lastFailureMessage: string | null = null;

          if (this.notificationEngine) {
            const formattedDue = task.dueDate
              ? new Intl.DateTimeFormat('en-US', {
                timeZone: rem.timezone || task.workspace?.timezone || 'UTC',
                dateStyle: 'medium',
                timeStyle: 'short',
              }).format(task.dueDate)
              : 'Scheduled';
            const engineChannels = channels.filter((c: string): c is NotificationChannelType =>
              ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'].includes(c),
            );
            if (engineChannels.includes('IN_APP') && !engineChannels.includes('EMAIL')) {
              engineChannels.push('EMAIL');
            }
            const evKey =
              rem.offsetMinutes < 0
                ? 'task.overdue'
                : rem.offsetMinutes === 0
                  ? 'task.due_today'
                  : 'task.reminder_triggered';

            try {
              const dispatchRes = await this.notificationEngine.dispatch({
                eventKey: evKey,
                workspaceId: task.workspaceId,
                targetUserId: rem.userId,
                recipientUserIds: [rem.userId],
                resourceType: 'TASK',
                resourceId: task.id,
                projectId: task.projectId || null,
                departmentId: task.departmentId || null,
                occurrenceKey: `trem:${rem.id}`,
                suppressSelf: false,
                variables: {
                  task_key: task.taskKey,
                  task_title: task.title,
                  due_at: formattedDue,
                  reminder_label: label,
                  project_name: task.project?.name || task.workspace?.name || 'Workspace',
                  task_url: taskUrl,
                },
                metadata: {
                  overrideRecipientTypes: ['TARGET_USER'],
                  overrideChannels: engineChannels,
                },
              });

              await this.prisma.reminderDeliveryLog.create({
                data: {
                  workspaceId: task.workspaceId,
                  reminderId: rem.id,
                  taskId: task.id,
                  userId: rem.userId,
                  channel: channels.includes('WHATSAPP') ? 'WHATSAPP' : 'IN_APP',
                  status: dispatchRes.dispatched > 0 || dispatchRes.deferred > 0 ? 'SENT' : 'SKIPPED',
                  attempt: rem.retryCount + 1,
                  metadata: JSON.stringify({ deliveryIds: dispatchRes.deliveryIds, engineRouted: true }),
                  deliveredAt: dispatchRes.dispatched > 0 ? new Date() : null,
                },
              });
            } catch (dispatchErr: any) {
              const errMsg = sanitizeWorkerError(dispatchErr) || 'NOTIFICATION_ENGINE_DISPATCH_FAILED';
              const nextRetryCount = rem.retryCount + 1;
              await this.prisma.reminderDeliveryLog
                .create({
                  data: {
                    workspaceId: task.workspaceId,
                    reminderId: rem.id,
                    taskId: task.id,
                    userId: rem.userId,
                    channel: channels.includes('WHATSAPP') ? 'WHATSAPP' : 'IN_APP',
                    status: 'FAILED',
                    attempt: rem.retryCount + 1,
                    errorMessage: errMsg,
                    metadata: JSON.stringify({ engineRouted: true }),
                  },
                })
                .catch(() => null);

              if (nextRetryCount < rem.maxRetries) {
                await commitClaimedUpdate(rem.id, {
                  status: 'PENDING',
                  retryCount: nextRetryCount,
                  nextRetryAt: new Date(Date.now() + nextRetryCount * 60_000),
                  lastError: errMsg,
                });
                failed++;
                retryScheduled = true;
              } else {
                terminalFailed = true;
                lastFailureMessage = errMsg;
              }
            }
          } else {
            // Legacy fallback path when notificationEngine is omitted (isolated unit tests)
            if (channels.includes('IN_APP') && wsSettings?.inAppNotifications !== false) {
              await this.notificationsService
                .createNotification({
                  workspaceId: task.workspaceId,
                  recipientUserId: rem.userId,
                  type: 'TASK_REMINDER',
                  category: 'REMINDERS',
                  resourceType: 'TASK',
                  resourceId: task.id,
                  title: `Reminder: ${task.title}`,
                  body: `${task.taskKey} is due (${label}).`,
                  metadata: { deepLinkUrl: `/tasks/${task.id}`, offsetMinutes: rem.offsetMinutes },
                  deduplicationKey: `trem_inapp:${rem.id}`,
                })
                .catch(() => null);
            }

            if (channels.includes('WHATSAPP')) {
              if (wsSettings?.whatsappNotifications === false || !membership.user.phoneNumber) {
                await this.prisma.reminderDeliveryLog.create({
                  data: {
                    workspaceId: task.workspaceId,
                    reminderId: rem.id,
                    taskId: task.id,
                    userId: rem.userId,
                    channel: 'WHATSAPP',
                    status: 'SKIPPED',
                    attempt: rem.retryCount + 1,
                    errorMessage:
                      wsSettings?.whatsappNotifications === false
                        ? 'WhatsApp reminders disabled in workspace settings'
                        : 'Recipient mobile phone number not configured',
                  },
                });
              } else {
                const formattedDue = task.dueDate
                  ? new Intl.DateTimeFormat('en-US', {
                    timeZone: rem.timezone || task.workspace?.timezone || 'UTC',
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }).format(task.dueDate)
                  : 'Scheduled';

                const allowed = (await this.entitlements?.hasFeature(rem.workspaceId, 'whatsapp_reminders')) ?? true;
                const waRes: IntellixSendResult = !allowed
                  ? {
                    success: false,
                    status: 'REJECTED',
                    errorCode: 'FEATURE_NOT_AVAILABLE',
                    errorMessage: 'WhatsApp reminders are not available on this plan.',
                  }
                  : await requestAuthContext.run({ workspaceId: rem.workspaceId }, () =>
                    this.intellixService.sendTaskReminderTemplate(
                      {
                        recipientPhoneNumber: membership.user.phoneNumber as string,
                        recipientName: membership.user.displayName || 'Team Member',
                        taskKey: task.taskKey,
                        taskTitle: task.title,
                        dueDateFormatted: formattedDue,
                        intervalLabel: label,
                        projectOrWorkspaceName: task.project?.name || task.workspace?.name || 'Workspace',
                        taskUrl,
                      },
                      `reminder-${rem.id}`,
                    ),
                  );

                await this.prisma.reminderDeliveryLog.create({
                  data: {
                    workspaceId: task.workspaceId,
                    reminderId: rem.id,
                    taskId: task.id,
                    userId: rem.userId,
                    channel: 'WHATSAPP',
                    status: waRes.success ? 'SENT' : waRes.status === 'CONFIGURATION_ERROR' ? 'BLOCKED' : 'FAILED',
                    attempt: rem.retryCount + 1,
                    errorMessage: waRes.errorMessage || null,
                    metadata: JSON.stringify({
                      providerMessageId: waRes.providerMessageId,
                      errorCode: waRes.errorCode,
                      status: waRes.status,
                    }),
                    deliveredAt: waRes.success ? new Date() : null,
                  },
                });

                if (!waRes.success) {
                  const nextRetryCount = rem.retryCount + 1;
                  if (waRes.status !== 'CONFIGURATION_ERROR' && nextRetryCount < rem.maxRetries) {
                    await commitClaimedUpdate(rem.id, {
                      status: 'PENDING',
                      retryCount: nextRetryCount,
                      nextRetryAt: new Date(Date.now() + nextRetryCount * 60_000),
                      lastError: sanitizeWorkerError(waRes.errorMessage || waRes.errorCode || 'DELIVERY_FAILED'),
                    });
                    failed++;
                    retryScheduled = true;
                  } else {
                    terminalFailed = true;
                    lastFailureMessage =
                      sanitizeWorkerError(waRes.errorMessage || waRes.errorCode || 'WHATSAPP_DELIVERY_FAILED');
                  }
                }
              }
            }
          }

          if (retryScheduled) continue;

          if (terminalFailed) {
            const committed = await commitClaimedUpdate(rem.id, {
              status: 'FAILED',
              processedAt: new Date(),
              nextRetryAt: null,
              lastError: lastFailureMessage,
            });
            if (committed) failed++;
          } else {
            const committed = await commitClaimedUpdate(rem.id, {
              status: 'PROCESSED',
              processedAt: new Date(),
              nextRetryAt: null,
              lastError: null,
            });
            if (committed) sent++;
          }
        }

        if (!hasSqlSupport || dueReminders.length < batchRemaining) break;
      }

      return { processed, sent, failed, skipped };
    } catch (err: any) {
      lastErr = sanitizeWorkerError(err);
      throw err;
    } finally {
      if (!hasSqlSupport) this.isProcessing = false;
      if (processed > 0 || recoveredStale > 0 || lastErr) {
        await recordWorkerTelemetry(this.prisma, {
          workerKey: 'task_reminders',
          instanceId: this.instanceId,
          executionId,
          lastRunAt: new Date().toISOString(),
          lastDurationMs: Date.now() - startedMs,
          lastSuccessAt: lastErr ? undefined : new Date().toISOString(),
          lastError: lastErr,
          claimedCount: processed,
          processedCount: sent,
          failedCount: failed,
          skippedCount: skipped,
          recoveredStaleCount: recoveredStale,
        });
      }
    }
  }

  /**
   * Returns scheduled/historical TaskReminder entries & ReminderDeliveryLogs for a task.
   */
  async listRemindersWithLogsForTask(taskId: string) {
    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(taskId)) {
      const devRems = (this.devStore.taskReminders.get(taskId) || []).map((r) => ({
        ...r,
        user: this.devStore!.findUserSummary(r.userId),
      }));
      return {
        reminders: devRems,
        deliveryLogs: this.devStore.reminderDeliveryLogs.get(taskId) || [],
      };
    }
    const [rawReminders, deliveryLogs] = await Promise.all([
      this.prisma.taskReminder
        .findMany({
          where: { taskId },
          orderBy: { scheduledAt: 'asc' },
        })
        .catch(() => []),
      this.prisma.reminderDeliveryLog
        .findMany({
          where: { taskId },
          orderBy: { createdAt: 'desc' },
          take: 50,
        })
        .catch(() => []),
    ]);
    const userIds = Array.from(
      new Set(rawReminders.map((r: any) => r.userId).filter(Boolean)),
    );
    const users =
      userIds.length > 0 && typeof this.prisma.user?.findMany === 'function'
        ? await this.prisma.user
          .findMany({
            where: { id: { in: userIds } },
            select: { id: true, displayName: true, phoneNumber: true, avatarUrl: true },
          })
          .catch(() => [])
        : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    return {
      reminders: rawReminders.map((r: any) => ({ ...r, user: userMap.get(r.userId) || null })),
      deliveryLogs,
    };
  }
}
