import { Inject, Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import {
  DeliveryRoutingMode,
  NotificationChannelType,
  NotificationDispatchContext,
  NotificationPriority,
  NotificationRecipientType,
} from '../constants/notification.types';
import { NotificationRegistryService } from './notification-registry.service';
import { NotificationPolicyService } from './notification-policy.service';
import { NotificationRecipientService } from './notification-recipient.service';
import { NotificationRuleService } from './notification-rule.service';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationDeliveryService } from './notification-delivery.service';
import { NotificationEscalationService } from './notification-escalation.service';
import { getZonedParts, normalizeTimeZone, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';

@Injectable()
export class NotificationEngineService implements OnModuleInit {
  private readonly logger = new Logger(NotificationEngineService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outbox: OutboxService,
    private readonly registry: NotificationRegistryService,
    private readonly policy: NotificationPolicyService,
    private readonly recipients: NotificationRecipientService,
    private readonly rules: NotificationRuleService,
    private readonly templates: NotificationTemplateService,
    private readonly delivery: NotificationDeliveryService,
    private readonly escalation: NotificationEscalationService,
    @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService,
  ) {}

  private lastDeadlineSweepAt = 0;

  onModuleInit(): void {
    // Allow NotificationDeliveryService to re-dispatch deferred/digest/escalation notifications cleanly
    this.delivery.registerDeferredDispatcher(async (ctx, scheduleMeta) => {
      if (scheduleMeta?.scheduleType === 'DEADLINE_SWEEP') {
        await this.sweepDeadlineEvents().catch(() => null);
        return { swept: true };
      }
      return this.dispatch({
        ...ctx,
        occurrenceKey: ctx.occurrenceKey || `${scheduleMeta?.scheduleType || 'deferred'}:${scheduleMeta?.scheduleId || Date.now()}`,
        metadata: { ...ctx.metadata, isDeferredReplay: true, skipQuietHoursCheck: true },
      });
    });

    // Subscribe to domain events emitted via OutboxService
    this.registerOutboxSubscriptions();
  }

  /**
   * Periodic sweep (rate-limited once per 60s) detecting overdue tasks, approaching project/milestone deadlines,
   * and overdue approval requests so centralized notifications + escalation policies fire automatically.
   */
  async sweepDeadlineEvents(): Promise<void> {
    const nowMs = Date.now();
    if (nowMs - this.lastDeadlineSweepAt < 60_000) return;
    this.lastDeadlineSweepAt = nowMs;

    const now = new Date();
    const dayTag = now.toISOString().slice(0, 10);
    const soonWindow = new Date(nowMs + 24 * 3_600_000);

    try {
      const [overdueTasks, dueSoonProjects, overdueMilestones, overdueApprovals] = await Promise.all([
        this.prisma.task.findMany({
          where: {
            deletedAt: null,
            isArchived: false,
            completedAt: null,
            dueDate: { lt: now },
            status: { category: { notIn: ['DONE', 'CANCELLED'] } },
          },
          select: { id: true, workspaceId: true, taskKey: true, title: true, dueDate: true, priority: true, projectId: true, departmentId: true },
          take: 50,
        }),
        this.prisma.project.findMany({
          where: {
            deletedAt: null,
            archivedAt: null,
            status: 'ACTIVE',
            dueDate: { gte: now, lte: soonWindow },
          },
          select: { id: true, workspaceId: true, name: true, dueDate: true },
          take: 25,
        }),
        this.prisma.milestone.findMany({
          where: {
            status: { notIn: ['COMPLETED', 'ACHIEVED', 'CANCELLED'] },
            targetDate: { lt: now },
          },
          include: { project: { select: { workspaceId: true, name: true } } },
          take: 25,
        }),
        this.prisma.approvalRequest.findMany({
          where: {
            status: { in: ['PENDING', 'IN_REVIEW'] },
            dueAt: { lt: now },
            // The approval engine announces its own deadlines
            engineVersion: 1,
          },
          select: { id: true, workspaceId: true, taskId: true, title: true, departmentId: true, projectId: true },
          take: 25,
        }),
      ]);

      for (const t of overdueTasks) {
        await this.dispatch({
          eventKey: 'task.overdue',
          workspaceId: t.workspaceId,
          resourceType: 'TASK',
          resourceId: t.id,
          projectId: t.projectId || null,
          departmentId: t.departmentId || null,
          priority: 'HIGH',
          occurrenceKey: `overdue:${t.id}:${dayTag}`,
          variables: {
            task_key: t.taskKey,
            task_title: t.title,
            due_at: t.dueDate?.toISOString().slice(0, 16).replace('T', ' ') || '',
          },
        }).catch(() => null);
      }

      for (const p of dueSoonProjects) {
        await this.dispatch({
          eventKey: 'project.deadline_approaching',
          workspaceId: p.workspaceId,
          resourceType: 'PROJECT',
          resourceId: p.id,
          projectId: p.id,
          occurrenceKey: `proj_soon:${p.id}:${dayTag}`,
          variables: {
            project_name: p.name,
            due_at: p.dueDate?.toISOString().slice(0, 10) || '',
          },
        }).catch(() => null);
      }

      for (const m of overdueMilestones as any[]) {
        if (!m.project?.workspaceId) continue;
        await this.dispatch({
          eventKey: 'project.milestone_overdue',
          workspaceId: m.project.workspaceId,
          resourceType: 'PROJECT',
          resourceId: m.projectId,
          projectId: m.projectId,
          occurrenceKey: `mile_overdue:${m.id}:${dayTag}`,
          variables: {
            milestone_title: m.title,
            project_name: m.project.name,
            due_at: m.targetDate ? new Date(m.targetDate).toISOString().slice(0, 10) : '',
          },
        }).catch(() => null);
      }

      for (const a of overdueApprovals) {
        await this.dispatch({
          eventKey: 'approval.overdue',
          workspaceId: a.workspaceId,
          resourceType: 'APPROVAL',
          resourceId: a.id,
          projectId: a.projectId || null,
          departmentId: a.departmentId || null,
          priority: 'URGENT',
          occurrenceKey: `app_overdue:${a.id}:${dayTag}`,
          variables: {
            approval_title: a.title || 'Approval Request',
          },
        }).catch(() => null);
      }
    } catch (err: any) {
      this.logger.debug(`Deadline sweep skipped: ${err?.message}`);
    }
  }

  private registerOutboxSubscriptions(): void {
    // 1. Direct exact eventType -> registry eventKey mappings matching real domain outbox emitters
    const directMap: Record<string, string> = {
      'task.assignee.added': 'task.assigned',
      'task.completed': 'task.completed',
      'task.dependency.unblocked': 'task.unblocked',
      'task.dependency.reblocked': 'task.dependency_reblocked',
      'comment.created': 'task.comment_added',
      'comment.mention.created': 'task.user_mentioned',
      'department.member.added': 'department.member_added',
      'project.created': 'project.created',
      'project.member.added': 'project.member_added',
      'project.role.changed': 'project.role_changed',
      'project.status.changed': 'project.status_changed',
      'project.completed': 'project.completed',
      'project.access.changed': 'project.member_updated',
      'milestone.completed': 'project.milestone_completed',
      'project.comment.mention': 'project.comment_added',
      'project.comment.created': 'project.comment_added',
      'client.invitation.accepted': 'client.invitation_accepted',
      'client.approval.decided': 'approval.decision',
      'task.client_request.created': 'task.client_request',
      'approval.requested': 'approval.requested',
      'approval.pending': 'approval.pending',
      'approval.level_activated': 'approval.level_activated',
      'approval.deadline_approaching': 'approval.deadline_approaching',
      'approval.reminder': 'approval.reminder',
      'approval.overdue': 'approval.overdue',
      'approval.escalated': 'approval.escalated',
      'approval.reassigned': 'approval.reassigned',
      'approval.delegated': 'approval.delegated',
      'approval.blocked': 'approval.blocked',
      'approval.withdrawn': 'approval.withdrawn',
      'approval.workflow.completed': 'approval.workflow.completed',
      'approval.resubmitted': 'approval.resubmitted',
      'approval.approved': 'approval.approved',
      'approval.rejected': 'approval.rejected',
      'approval.changes_requested': 'approval.changes_requested',
      'approval.decided': 'approval.decision',
      'leave.requested': 'leave.requested',
      'leave.decided': 'leave.decided',
    };

    for (const [outboxType, defaultRegistryKey] of Object.entries(directMap)) {
      this.outbox.subscribe(outboxType, async (event) => {
        if (!event.workspaceId) return;
        const p: any = event.data || {};
        if (p.__engineDispatched) return;

        // Automatically stop active escalation ladders & pending reminders/schedules on completion/resolution
        if (outboxType === 'task.completed' && event.resourceId) {
          await Promise.all([
            this.delivery.cancelSchedulesForResource(event.workspaceId, 'TASK', event.resourceId),
            this.escalation.resolveEscalationsForResource(event.workspaceId, 'TASK', event.resourceId, 'TASK_COMPLETED'),
          ]);
        }
        if (
          ['approval.approved', 'approval.rejected', 'approval.changes_requested', 'approval.decided', 'approval.withdrawn'].includes(outboxType) &&
          event.resourceId
        ) {
          await Promise.all([
            this.delivery.cancelSchedulesForResource(event.workspaceId, 'APPROVAL', event.resourceId),
            this.escalation.resolveEscalationsForResource(
              event.workspaceId,
              'APPROVAL',
              event.resourceId,
              outboxType.toUpperCase(),
            ),
          ]);
        }

        const explicitRecipients: string[] = [];
        if (Array.isArray(p.recipientUserIds)) explicitRecipients.push(...p.recipientUserIds);
        if (p.assignedUserId) explicitRecipients.push(p.assignedUserId);
        if (p.recipientUserId) explicitRecipients.push(p.recipientUserId);
        if (p.targetUserId) explicitRecipients.push(p.targetUserId);
        if (p.invitedBy) explicitRecipients.push(p.invitedBy);
        if (Array.isArray(p.assigneeIds)) explicitRecipients.push(...p.assigneeIds);
        if (outboxType === 'leave.decided' && p.userId) explicitRecipients.push(p.userId);
        if (outboxType === 'department.member.added' && p.userId) explicitRecipients.push(p.userId);

        const mentionedUserIds: string[] = [];
        if (Array.isArray(p.mentionedUserIds)) mentionedUserIds.push(...p.mentionedUserIds);
        if (p.mentionedUserId) mentionedUserIds.push(p.mentionedUserId);

        const isMentionOnly = outboxType === 'comment.mention.created' || outboxType === 'project.comment.mention';

        const variables: Record<string, any> = {
          ...p,
          task_id: p.taskId || (event.resourceType === 'task' ? event.resourceId : undefined),
          task_key: p.taskKey || '',
          task_title: p.taskTitle || p.title || '',
          project_name: p.projectName || p.name || '',
          department_name: p.departmentName || '',
          milestone_title: p.milestoneTitle || p.title || '',
          comment_preview: String(p.commentContent || p.content || '').slice(0, 120),
          old_status: p.oldStatus || p.previousStatus || '',
          new_status: p.newStatus || p.status || '',
          new_role: p.role || p.newRole || '',
          decision: p.decision || '',
          leave_type: p.leaveType || 'leave',
          client_name: p.clientName || '',
        };

        await this.dispatch({
          eventKey: p.eventKey || defaultRegistryKey,
          eventId: event.eventId,
          correlationId: event.correlationId || undefined,
          workspaceId: event.workspaceId,
          organizationId: event.organizationId,
          actorId: event.actorId || p.actorId || null,
          actorName: p.actorName || null,
          resourceType: (event.resourceType || 'TASK').toUpperCase(),
          // An approval is opened and its reviewers are found by its own ID
          resourceId: event.resourceType === 'approval' ? event.resourceId : p.taskId || p.projectId || event.resourceId || event.eventId,
          priority: p.priority,
          recipientUserIds: explicitRecipients.length ? Array.from(new Set(explicitRecipients)) : undefined,
          mentionedUserIds: mentionedUserIds.length ? Array.from(new Set(mentionedUserIds)) : undefined,
          targetUserId: p.requestedById || p.targetUserId || p.userId || null,
          departmentId: p.departmentId || null,
          projectId: p.projectId || (event.resourceType === 'project' ? event.resourceId : null),
          variables,
          metadata: isMentionOnly
            ? { ...p, overrideRecipientTypes: ['MENTIONED_USERS'] }
            : p,
        }).catch((err) => {
          this.logger.warn(`Outbox event ${outboxType} dispatch failed: ${err?.message}`);
        });
      });
    }

    // 2. Contextual handlers for status/updated/checklist events that resolve sub-events cleanly
    this.outbox.subscribe('task.status.changed', async (event) => {
      if (!event.workspaceId) return;
      const p: any = event.data || {};
      if (p.__engineDispatched) return;
      if (p.isCancelled) {
        await Promise.all([
          this.delivery.cancelSchedulesForResource(event.workspaceId, 'TASK', event.resourceId),
          this.escalation.resolveEscalationsForResource(event.workspaceId, 'TASK', event.resourceId, 'TASK_CANCELLED'),
        ]);
      }
      const key = p.isReopened
        ? 'task.reopened'
        : p.isCancelled
        ? 'task.cancelled'
        : 'task.status_changed';
      await this.dispatch({
        eventKey: key,
        eventId: event.eventId,
        correlationId: event.correlationId || undefined,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'TASK',
        resourceId: event.resourceId,
        projectId: p.projectId || null,
        departmentId: p.departmentId || null,
        variables: {
          ...p,
          task_id: event.resourceId,
          task_key: p.taskKey || '',
          task_title: p.taskTitle || p.title || '',
          old_status: p.oldStatus || p.previousStatusName || '',
          new_status: p.newStatus || p.statusName || '',
        },
        metadata: p,
      }).catch((err) => this.logger.warn(`task.status.changed dispatch error: ${err?.message}`));
    });

    this.outbox.subscribe('task.checklist.updated', async (event) => {
      if (!event.workspaceId) return;
      const p: any = event.data || {};
      if (p.__engineDispatched || !p.allCompleted) return;
      await this.dispatch({
        eventKey: 'task.checklist_completed',
        eventId: event.eventId,
        correlationId: event.correlationId || undefined,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'TASK',
        resourceId: p.taskId || event.resourceId,
        variables: { ...p, checklist_title: p.title || 'Checklist', task_key: p.taskKey || '', task_title: p.taskTitle || '' },
        metadata: p,
      }).catch(() => null);
    });

    this.outbox.subscribe('task.updated', async (event) => {
      if (!event.workspaceId) return;
      const p: any = event.data || {};
      if (p.__engineDispatched || p.suppressNotification) return;
      if (p.isArchived) {
        await Promise.all([
          this.delivery.cancelSchedulesForResource(event.workspaceId, 'TASK', event.resourceId),
          this.escalation.resolveEscalationsForResource(event.workspaceId, 'TASK', event.resourceId, 'TASK_ARCHIVED'),
        ]);
      }
      const key = p.isArchived
        ? 'task.archived'
        : p.dueDateChanged
        ? 'task.due_date_changed'
        : p.priorityChanged
        ? 'task.priority_changed'
        : p.proofSubmitted
        ? 'task.proof_submitted'
        : 'task.updated';
      await this.dispatch({
        eventKey: key,
        eventId: event.eventId,
        correlationId: event.correlationId || undefined,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'TASK',
        resourceId: event.resourceId,
        projectId: p.projectId || null,
        departmentId: p.departmentId || null,
        variables: {
          ...p,
          task_key: p.taskKey || '',
          task_title: p.taskTitle || p.title || '',
        },
        metadata: p,
      }).catch(() => null);
    });
  }

  /**
   * Central single entry point for all modules to dispatch multi-channel notifications.
   */
  async dispatch(ctx: NotificationDispatchContext): Promise<{
    dispatched: number;
    deferred: number;
    suppressed: number;
    deliveryIds: string[];
  }> {
    const desc = this.registry.getDescriptor(ctx.eventKey);
    const meta = ctx.metadata || {};
    const workspaceId = ctx.workspaceId || null;

    // Auto-check resource relevance if this is a deferred replay
    if (meta.isDeferredReplay && ctx.resourceType === 'TASK' && ctx.resourceId) {
      const task = await this.prisma.task.findUnique({ where: { id: ctx.resourceId }, select: { deletedAt: true, isArchived: true } });
      if (!task || task.deletedAt || task.isArchived) {
        return { dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] };
      }
    }
    if (meta.isDeferredReplay && ctx.eventKey === 'subscription.expiring' && workspaceId) {
      const sub = await this.prisma.workspaceSubscription.findUnique({
        where: { workspaceId },
        select: { status: true, cancelAtPeriodEnd: true, trialEndsAt: true, currentPeriodEnd: true },
      });
      const activeEndsAt = sub?.status === 'TRIAL' ? sub.trialEndsAt : sub?.currentPeriodEnd;
      if (
        !sub ||
        (sub.status !== 'TRIAL' && sub.status !== 'ACTIVE') ||
        sub.cancelAtPeriodEnd ||
        !activeEndsAt ||
        activeEndsAt <= new Date() ||
        (meta.expectedEndsAt && activeEndsAt.toISOString() !== String(meta.expectedEndsAt))
      ) {
        return { dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] };
      }
    }

    const wsMeta = workspaceId
      ? await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, timezone: true } })
      : null;

    const actorUser =
      !ctx.actorName && ctx.actorId
        ? await this.prisma.user.findUnique({ where: { id: ctx.actorId }, select: { displayName: true, email: true } })
        : null;
    const actorName = ctx.actorName || actorUser?.displayName || actorUser?.email || 'Someone';

    // Load any matching active visual rules in workspace
    const ruleResult =
      workspaceId && !meta.overrideChannels
        ? await this.rules.evaluateRulesForEvent({
            workspaceId,
            eventKey: ctx.eventKey,
            departmentId: ctx.departmentId,
            projectId: ctx.projectId,
            facts: {
              ...(ctx.variables || {}),
              ...(meta || {}),
              departmentId: ctx.departmentId,
              projectId: ctx.projectId,
              priority: ctx.priority || desc?.defaultPriority,
            },
            workspaceTimezone: wsMeta?.timezone || 'UTC',
          })
        : { matchedRules: [] };

    const executionPlans: Array<{
      ruleId?: string;
      recipientTypes: NotificationRecipientType[];
      specificUserIds?: string[];
      specificRoleKeys?: string[];
      channels?: NotificationChannelType[];
      deliveryTiming?: string;
      delayMinutes?: number;
      targetLocalTime?: string | null;
      templateId?: string | null;
      priorityOverride?: NotificationPriority | null;
      routingMode?: DeliveryRoutingMode;
      fallbackChannel?: NotificationChannelType | null;
      suppressSelf?: boolean;
    }> = [];

    if (meta.overrideChannels || meta.overrideRecipientTypes) {
      executionPlans.push({
        recipientTypes: (meta.overrideRecipientTypes || desc?.defaultRecipients || ['TARGET_USER']) as NotificationRecipientType[],
        specificUserIds: meta.overrideSpecificUserIds,
        specificRoleKeys: meta.overrideSpecificRoleKeys,
        channels: meta.overrideChannels,
        templateId: meta.overrideTemplateId || null,
        suppressSelf: ctx.suppressSelf,
      });
    } else if (ruleResult.matchedRules.length > 0) {
      for (const mr of ruleResult.matchedRules) {
        for (const act of mr.actions) {
          executionPlans.push({
            ruleId: mr.rule.id,
            recipientTypes: act.recipientTypes || [],
            specificUserIds: act.specificUserIds,
            specificRoleKeys: act.specificRoleKeys,
            channels: act.channels,
            deliveryTiming: act.deliveryTiming,
            delayMinutes: act.delayMinutes,
            targetLocalTime: act.targetLocalTime,
            templateId: act.templateId,
            priorityOverride: act.priorityOverride,
            routingMode: act.routingMode,
            fallbackChannel: act.fallbackChannel,
            suppressSelf: mr.rule.suppressSelf,
          });
        }
      }
    } else {
      // Standard workspace event matrix + descriptor defaults
      const wsEv = workspaceId
        ? await this.prisma.notificationWorkspaceEventConfig.findUnique({
            where: { workspaceId_eventKey: { workspaceId, eventKey: ctx.eventKey } },
          })
        : null;
      const recipientTypes = wsEv
        ? (JSON.parse(wsEv.recipientTypesJson || '[]') as NotificationRecipientType[])
        : desc?.defaultRecipients || ['TARGET_USER'];
      const specificUserIds = wsEv ? (JSON.parse(wsEv.specificUserIdsJson || '[]') as string[]) : [];
      const specificRoleKeys = wsEv ? (JSON.parse(wsEv.specificRoleKeysJson || '[]') as string[]) : [];

      executionPlans.push({
        recipientTypes,
        specificUserIds,
        specificRoleKeys,
        deliveryTiming: wsEv?.deliveryTiming || 'IMMEDIATE',
        delayMinutes: wsEv?.delayMinutes || 0,
        priorityOverride: (wsEv?.priority as NotificationPriority) || undefined,
        suppressSelf: ctx.suppressSelf,
      });
    }

    // Trigger escalation enrollment if applicable
    if (workspaceId && ['task.overdue', 'approval.pending', 'approval.requested', 'approval.overdue'].includes(ctx.eventKey)) {
      await this.escalation
        .triggerForResource({
          workspaceId,
          eventKey: ctx.eventKey,
          resourceType: ctx.resourceType,
          resourceId: ctx.resourceId,
          facts: {
            priority: ctx.priority || desc?.defaultPriority,
            departmentId: ctx.departmentId,
            projectId: ctx.projectId,
          },
        })
        .catch(() => null);
    }

    const rawSiteName = await this.platformSettings?.get('branding.appName').catch(() => null);
    const siteName = typeof rawSiteName === 'string' && rawSiteName.trim() ? rawSiteName.trim() : 'IntellixBot';

    let dispatched = 0;
    let deferred = 0;
    let suppressed = 0;
    const deliveryIds: string[] = [];
    const immediateInAppAndQueue: string[] = [];
    const correlationId = ctx.correlationId || crypto.randomUUID();
    const occurrenceBase = ctx.occurrenceKey || ctx.eventId || `${Date.now()}`;

    for (let planIdx = 0; planIdx < executionPlans.length; planIdx++) {
      const plan = executionPlans[planIdx];
      const resolvedRecipients = await this.recipients.resolveRecipients({
        workspaceId,
        actorId: ctx.actorId,
        recipientTypes: plan.recipientTypes,
        specificUserIds: plan.specificUserIds,
        specificRoleKeys: plan.specificRoleKeys,
        explicitUserIds: ctx.recipientUserIds,
        mentionedUserIds: ctx.mentionedUserIds,
        targetUserId: ctx.targetUserId,
        resourceType: ctx.resourceType,
        resourceId: ctx.resourceId,
        departmentId: ctx.departmentId,
        projectId: ctx.projectId,
        suppressSelf: plan.suppressSelf ?? ctx.suppressSelf ?? true,
        allowExternalBypass: ctx.allowExternalBypass,
      });

      for (const recipient of resolvedRecipients) {
        const evalPolicy = await this.policy.evaluateDeliveryPolicy({
          workspaceId,
          userId: recipient.userId,
          eventKey: ctx.eventKey,
          priority: plan.priorityOverride || ctx.priority || desc?.defaultPriority || 'MEDIUM',
          ruleChannels: plan.channels,
          ruleRoutingMode: plan.routingMode,
          ruleFallbackChannel: plan.fallbackChannel,
          ruleSuppressSelf: plan.suppressSelf,
          ruleBypassQuietHours: ctx.bypassQuietHours || Boolean(meta.skipQuietHoursCheck),
        });

        if (!evalPolicy.eventEnabled || evalPolicy.allowedChannels.length === 0) {
          suppressed++;
          continue;
        }

        const safeVariables: Record<string, unknown> = {
          ...(ctx.variables || {}),
          actor_name: actorName,
          user_name: recipient.displayName,
          workspace_name: wsMeta?.name || siteName,
          site_name: siteName,
          resource_type: ctx.resourceType,
          resource_id: ctx.resourceId,
        };

        // 1. Delayed Rule timing?
        let scheduledFor: Date | null = null;
        if (!meta.skipRuleDelay && plan.deliveryTiming && plan.deliveryTiming !== 'IMMEDIATE') {
          if (plan.deliveryTiming === 'DELAY_MINUTES' && (plan.delayMinutes || 0) > 0) {
            scheduledFor = new Date(Date.now() + Number(plan.delayMinutes) * 60_000);
          } else if (plan.deliveryTiming === 'AT_LOCAL_TIME' && plan.targetLocalTime) {
            const [hh, mm] = plan.targetLocalTime.split(':').map(Number);
            const tz = normalizeTimeZone(recipient.timezone, wsMeta?.timezone || 'UTC');
            const p = getZonedParts(new Date(), tz);
            let run = zonedWallClockToUtc(p.year, p.month, p.day, hh || 9, mm || 0, 0, tz);
            if (run <= new Date()) {
              run = zonedWallClockToUtc(p.year, p.month, p.day + 1, hh || 9, mm || 0, 0, tz);
            }
            scheduledFor = run;
          }
        }

        // 2. Quiet hours deferral check
        if (!meta.skipQuietHoursCheck && evalPolicy.quietHoursDecision.deferred && evalPolicy.quietHoursDecision.deliverAt) {
          await this.delivery.createSchedule({
            workspaceId,
            userId: recipient.userId,
            scheduleType: 'QUIET_HOURS_DEFERRED',
            eventKey: ctx.eventKey,
            resourceType: ctx.resourceType,
            resourceId: ctx.resourceId,
            payload: {
              context: {
                ...ctx,
                recipientUserIds: [recipient.userId],
                occurrenceKey: `${occurrenceBase}:qh`,
              },
            },
            runAt: evalPolicy.quietHoursDecision.deliverAt,
            idempotencyKey: `qh:${ctx.eventKey}:${recipient.userId}:${ctx.resourceId}:${occurrenceBase}`,
          });
          deferred++;
          continue;
        }

        // Determine selected channels via routingMode
        let selectedChannels = [...evalPolicy.allowedChannels];
        if (evalPolicy.routingMode === 'PRIMARY_ONLY') {
          const chosen = selectedChannels.includes(evalPolicy.primaryChannel)
            ? evalPolicy.primaryChannel
            : selectedChannels[0];
          selectedChannels = chosen ? [chosen] : [];
        } else if (evalPolicy.routingMode === 'PRIMARY_WITH_FAILOVER') {
          const chosen = selectedChannels.includes(evalPolicy.primaryChannel)
            ? evalPolicy.primaryChannel
            : selectedChannels[0];
          selectedChannels = chosen ? [chosen] : [];
        }

        for (const channel of selectedChannels) {
          // Email digest batching?
          if (channel === 'EMAIL' && evalPolicy.deliveryFrequency !== 'INSTANT') {
            const renderedDigestItem = await this.templates.renderForDelivery({
              workspaceId,
              eventKey: ctx.eventKey,
              channel: 'IN_APP',
              language: recipient.locale,
              templateId: plan.templateId,
              variables: safeVariables,
            });
            const tz = normalizeTimeZone(recipient.timezone, wsMeta?.timezone || 'UTC');
            const nowParts = getZonedParts(new Date(), tz);
            const runAt = zonedWallClockToUtc(
              nowParts.year,
              nowParts.month,
              nowParts.day + (evalPolicy.deliveryFrequency === 'WEEKLY_DIGEST' ? 7 : 1),
              9,
              0,
              0,
              tz,
            );
            const periodTag = `${nowParts.year}-${String(nowParts.month).padStart(2, '0')}-${String(nowParts.day).padStart(2, '0')}`;
            const digestKey = `digest:${evalPolicy.deliveryFrequency}:${workspaceId || 'GLOBAL'}:${recipient.userId}:${periodTag}`;
            const existingDigest = await this.prisma.notificationSchedule.findUnique({ where: { idempotencyKey: digestKey } });
            if (existingDigest) {
              const oldPayload = JSON.parse(existingDigest.payloadJson || '{}');
              const items = Array.isArray(oldPayload.items) ? oldPayload.items : [];
              items.push({ title: renderedDigestItem.title, body: renderedDigestItem.body, deepLink: renderedDigestItem.deepLink });
              await this.prisma.notificationSchedule.update({
                where: { id: existingDigest.id },
                data: { payloadJson: JSON.stringify({ ...oldPayload, items }) },
              });
            } else {
              await this.delivery.createSchedule({
                workspaceId,
                userId: recipient.userId,
                scheduleType: evalPolicy.deliveryFrequency === 'WEEKLY_DIGEST' ? 'DIGEST_WEEKLY' : 'DIGEST_DAILY',
                eventKey: 'system.digest_summary',
                payload: {
                  items: [{ title: renderedDigestItem.title, body: renderedDigestItem.body, deepLink: renderedDigestItem.deepLink }],
                },
                runAt,
                idempotencyKey: digestKey,
              });
            }
            deferred++;
            continue;
          }

          const rendered = await this.templates.renderForDelivery({
            workspaceId,
            eventKey: ctx.eventKey,
            channel,
            language: recipient.locale,
            templateId: plan.templateId,
            variables: safeVariables,
            workspaceBranding: evalPolicy.workspaceBranding,
          });

          const destAddress =
            channel === 'EMAIL'
              ? ctx.recipientEmail || recipient.email
              : channel === 'WHATSAPP'
              ? ctx.recipientPhone || recipient.phoneNumber
              : null;

          const idempotencyKey = `deliv:${ctx.eventKey}:${channel}:${recipient.userId}:${ctx.resourceType}:${ctx.resourceId}:${occurrenceBase}:p${planIdx}`;
          const row = await this.delivery.enqueueDelivery({
            workspaceId,
            userId: recipient.userId,
            eventKey: ctx.eventKey,
            eventId: ctx.eventId || null,
            correlationId,
            idempotencyKey,
            ruleId: plan.ruleId || null,
            escalationId: meta.escalationId || null,
            channel,
            templateId: rendered.templateId || null,
            templateVersion: rendered.templateVersion ?? null,
            resourceType: ctx.resourceType,
            resourceId: ctx.resourceId,
            recipientAddress: destAddress,
            subject: rendered.subject || rendered.title,
            payload: {
              ...rendered,
              actorId: ctx.actorId || null,
              actorName,
              category: desc?.category || 'TASK_UPDATE',
              legacyType: typeof meta.legacyType === 'string' ? meta.legacyType : undefined,
              module: desc?.module || 'SYSTEM',
              isMandatory: evalPolicy.isMandatory,
              bypassQuota: ctx.eventKey.startsWith('account.') && evalPolicy.isMandatory,
              safeVariables,
              fallbackChannel:
                evalPolicy.routingMode === 'PRIMARY_WITH_FAILOVER'
                  ? evalPolicy.fallbackChannel || (evalPolicy.allowedChannels.find((c) => c !== channel) ?? null)
                  : null,
              fallbackEmail: recipient.email,
              fallbackPhone: recipient.phoneNumber,
            },
            priority: plan.priorityOverride || ctx.priority || desc?.defaultPriority || 'MEDIUM',
            scheduledFor,
          });

          if (row) {
            deliveryIds.push(row.id);
            dispatched++;
            if (!scheduledFor || scheduledFor <= new Date()) {
              if (channel === 'IN_APP') {
                // Execute in-app synchronously for immediate UI & WebSocket responsiveness
                await this.delivery.executeSingleDelivery(row.id).catch((err) => {
                  this.logger.warn(`Immediate IN_APP delivery failed: ${err?.message}`);
                });
              } else {
                immediateInAppAndQueue.push(row.id);
              }
            }
          }
        }
      }
    }

    // Kick immediate background dispatch for external channels
    if (immediateInAppAndQueue.length > 0) {
      setImmediate(() => {
        Promise.all(
          immediateInAppAndQueue.map((id) =>
            this.delivery.executeSingleDelivery(id).catch((err) => {
              this.logger.warn(`Async channel delivery error for ${id}: ${err?.message}`);
            }),
          ),
        ).catch(() => null);
      });
    }

    return { dispatched, deferred, suppressed, deliveryIds };
  }
}
