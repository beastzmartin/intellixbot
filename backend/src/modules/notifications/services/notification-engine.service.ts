import { assertNotSimulated } from '../../../common/simulation/simulation-guard';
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
import { NotificationAuditService } from './notification-audit.service';
import {
  getEquivalentNotificationEventKeys,
  normalizeNotificationEventKey,
  resolveApprovalOutcomeEventKey,
} from '../constants/notification-event-registry';
import { getZonedParts, normalizeTimeZone, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';
import { AudienceSpec, normalizeAudienceSpec } from '../constants/notification-audience';
import { acquireSystemLease, createWorkerInstanceId } from '../../../core/database/worker-lease.util';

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
    @Optional() private readonly audit?: NotificationAuditService,
  ) {}

  private readonly instanceId = createWorkerInstanceId('notif-engine');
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
    this.registerLifecycleSubscriptions();
  }

  /**
   * Periodic sweep (rate-limited once per 60s) detecting overdue tasks, approaching project/milestone deadlines,
   * and overdue approval requests so centralized notifications + escalation policies fire automatically.
   */
  async sweepDeadlineEvents(): Promise<void> {
    const nowMs = Date.now();
    if (nowMs - this.lastDeadlineSweepAt < 55_000) return;

    if (typeof (this.prisma as any)?.systemSetting?.findUnique === 'function') {
      const lease = await acquireSystemLease(this.prisma, {
        key: 'ops.notifDeadlineSweepLease',
        ownerId: this.instanceId,
        ttlMs: 55_000,
        description: 'Notification deadline sweep cross-replica cooldown lease',
      }).catch(() => null);
      if (!lease) {
        this.lastDeadlineSweepAt = nowMs;
        return;
      }
      // Deliberately hold the 55s cooldown lease until expiry so another replica does not immediately re-sweep.
    }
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
          eventKey: 'project.deadline.approaching',
          workspaceId: p.workspaceId,
          resourceType: 'PROJECT',
          resourceId: p.id,
          projectId: p.id,
          occurrenceKey: `proj_soon:${p.id}:${dayTag}`,
          variables: {
            project_name: p.name,
            due_date: p.dueDate?.toISOString().slice(0, 10) || '',
            due_at: p.dueDate?.toISOString().slice(0, 10) || '',
          },
        }).catch(() => null);
      }

      for (const m of overdueMilestones as any[]) {
        if (!m.project?.workspaceId) continue;
        await this.dispatch({
          eventKey: 'milestone.overdue',
          workspaceId: m.project.workspaceId,
          // MILESTONE lets the dispatch guard drop the alert once the milestone is closed while queued.
          resourceType: 'MILESTONE',
          resourceId: m.id,
          projectId: m.projectId,
          occurrenceKey: `mile_overdue:${m.id}:${dayTag}`,
          variables: {
            project_id: m.projectId,
            milestone_id: m.id,
            milestone_title: m.title,
            project_name: m.project.name,
            due_date: m.targetDate ? new Date(m.targetDate).toISOString().slice(0, 10) : '',
            due_at: m.targetDate ? new Date(m.targetDate).toISOString().slice(0, 10) : '',
          },
        }).catch(() => null);
      }

      await this.sweepWorkloadThresholds(dayTag).catch((err) =>
        this.logger.debug(`Workload sweep skipped: ${err?.message}`),
      );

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

  /**
   * department.workload.exceeded: members whose open assigned tasks pass the threshold
   * (`NOTIFICATION_WORKLOAD_THRESHOLD`, default 25). One alert per member per day.
   */
  private async sweepWorkloadThresholds(dayTag: string): Promise<void> {
    const raw = process.env.NOTIFICATION_WORKLOAD_THRESHOLD;
    const threshold = Number(raw) > 0 ? Math.floor(Number(raw)) : 25;
    const rows = await this.prisma.taskAssignment.groupBy({
      by: ['workspaceId', 'userId'],
      where: {
        task: {
          deletedAt: null,
          isArchived: false,
          completedAt: null,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        },
      },
      _count: { _all: true },
      having: { userId: { _count: { gt: threshold } } },
      orderBy: { userId: 'asc' },
      take: 50,
    });
    for (const r of rows) {
      const count = (r._count as any)?._all ?? 0;
      const [membership, user] = await Promise.all([
        this.prisma.workspaceMembership.findFirst({
          where: { workspaceId: r.workspaceId, userId: r.userId, status: 'ACTIVE' },
          select: { departmentId: true },
        }),
        this.prisma.user.findUnique({ where: { id: r.userId }, select: { displayName: true, email: true } }),
      ]);
      if (!membership) continue;
      const dept = membership.departmentId
        ? await this.prisma.department.findUnique({ where: { id: membership.departmentId }, select: { name: true } })
        : null;
      await this.dispatch({
        eventKey: 'department.workload.exceeded',
        workspaceId: r.workspaceId,
        resourceType: membership.departmentId ? 'DEPARTMENT' : 'WORKSPACE',
        resourceId: membership.departmentId || r.workspaceId,
        departmentId: membership.departmentId || null,
        occurrenceKey: `workload:${r.workspaceId}:${r.userId}:${dayTag}`,
        variables: {
          assignee_name: user?.displayName || user?.email || 'A member',
          department_name: dept?.name || 'the workspace',
          workload_count: `${count} open tasks`,
          threshold_value: threshold,
        },
      }).catch(() => null);
    }
  }

  private registerOutboxSubscriptions(): void {
    // 1. Canonical outbox eventType -> canonical registry eventKey mappings (all 13 Audit-05 mismatches reconciled)
    const directMap: Record<string, string> = {
      'task.assignee.added': 'task.assigned',
      'task.assigned': 'task.assigned',
      'task.reassigned': 'task.reassigned',
      'task.completed': 'task.completed',
      'task.priority.changed': 'task.priority.changed',
      'task.due_date.changed': 'task.due_date.changed',
      'task.dependency.unblocked': 'task.unblocked',
      'task.dependency.reblocked': 'task.updated',
      'comment.created': 'task.comment.added',
      'comment.mention.created': 'task.user.mentioned',
      'department.member.added': 'department.member.added',
      'department.manager.changed': 'department.manager.changed',
      'employee.department.changed': 'employee.department.changed',
      'employee.role.changed': 'employee.role.changed',
      'employee.invited': 'employee.invited',
      'employee.invitation.accepted': 'employee.invitation.accepted',
      'employee.joined_workspace': 'employee.joined_workspace',
      'member.invitation.accepted': 'employee.invitation.accepted',
      'project.created': 'project.created',
      'project.member.added': 'project.member.added',
      'project.role.changed': 'project.assigned',
      'project.status.changed': 'project.status.changed',
      'project.completed': 'project.completed',
      'project.access.changed': 'project.assigned',
      'milestone.completed': 'milestone.completed',
      'project.comment.mention': 'project.comment.added',
      'project.comment.created': 'project.comment.added',
      'client.invitation.accepted': 'client.invitation.accepted',
      'task.client_request.created': 'task.client_request.created',
      'workspace.ownership_transferred': 'workspace.ownership.transferred',
      'workspace.ownership.transferred': 'workspace.ownership.transferred',
      'client.approval.decided': 'approval.decided',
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
      'approval.decided': 'approval.decided',
      'leave.requested': 'leave.requested',
      'leave.decided': 'leave.decided',
      'attendance.checked_in': 'attendance.checked_in',
      'attendance.checked_out': 'attendance.checked_out',
      'attendance.late_arrival': 'attendance.late_arrival',
      'attendance.early_departure': 'attendance.early_departure',
      'attendance.missing_checkout': 'attendance.missing_checkout',
      'attendance.absent': 'attendance.absent',
      'attendance.geofence_violation': 'attendance.geofence_violation',
      'attendance.overtime_threshold_reached': 'attendance.overtime_threshold_reached',
      'attendance.regularization.requested': 'attendance.regularization.requested',
      'attendance.regularization.approved': 'attendance.regularization.approved',
      'attendance.regularization.rejected': 'attendance.regularization.rejected',
      'attendance.shift_starting_soon': 'attendance.shift_starting_soon',
      'attendance.period.closing': 'attendance.period.closing',
      'attendance.period.locked': 'attendance.period.locked',
      'attendance.period.reopened': 'attendance.period.reopened',
      'attendance.repeated_exceptions': 'attendance.repeated_exceptions',
      // Member-facing lifecycle notices (producers: workspaces, roles and HR services)
      'workspace.membership.changed': 'workspace.membership.changed',
      'workspace.permission.changed': 'workspace.permission.changed',
      'employee.responsibilities.assigned': 'employee.responsibilities.assigned',
      'department.workload.exceeded': 'department.workload.exceeded',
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
        if (outboxType === 'department.manager.changed' && p.managerId) explicitRecipients.push(p.managerId);

        const mentionedUserIds: string[] = [];
        if (Array.isArray(p.mentionedUserIds)) mentionedUserIds.push(...p.mentionedUserIds);
        if (p.mentionedUserId) mentionedUserIds.push(p.mentionedUserId);

        const isMentionOnly = outboxType === 'comment.mention.created' || outboxType === 'project.comment.mention';

        // Reconcile approval decision outcomes directly into canonical outcome keys (`approval.approved` / `rejected` / `changes_requested`)
        const resolvedEventKey =
          outboxType === 'member.invitation.accepted' && p.activationMethod === 'DIRECT'
            ? 'employee.joined_workspace'
            : outboxType === 'approval.decided' || outboxType === 'client.approval.decided' || p.eventKey === 'approval.decided'
            ? resolveApprovalOutcomeEventKey({ decision: p.decision, status: p.status, outcome: p.outcome })
            : normalizeNotificationEventKey(p.eventKey || defaultRegistryKey, {
                decision: p.decision,
                status: p.status || p.approval_status,
              });

        const resolvedResourceType =
          outboxType === 'task.client_request.created' && p.taskId
            ? 'TASK'
            : (event.resourceType || 'TASK').toUpperCase();
        const resolvedResourceId =
          event.resourceType === 'approval'
            ? event.resourceId
            : p.taskId || p.projectId || event.resourceId || event.eventId;

        const variables: Record<string, any> = {
          ...p,
          user_name: p.employeeName || p.user_name || '',
          employee_code: p.employeeCode || '',
          date_key: p.dateKey || p.targetDate || '',
          period_key: p.periodKey || '',
          work_mode: p.workMode || '',
          method: p.method || '',
          late_minutes: p.lateMinutes ?? '',
          overtime_minutes: p.overtimeMinutes ?? '',
          early_leave_minutes: p.earlyLeaveMinutes ?? '',
          geofence_status: p.geofenceStatus || '',
          exception_count: p.exceptionCount ?? '',
          shift_name: p.shiftName || '',
          shift_start: p.shiftStart || '',
          reason: p.reason || p.comment || '',
          task_id: p.taskId || (resolvedResourceType === 'TASK' ? resolvedResourceId : undefined),
          task_key: p.taskKey || '',
          task_title: p.taskTitle || p.title || '',
          task_priority: p.priority || p.task_priority || '',
          project_name: p.projectName || p.name || '',
          project_status: p.newStatus || p.projectStatus || p.status || '',
          department_name: p.departmentName || '',
          previous_department: p.previousDepartmentName || p.previous_department || '',
          milestone_title: p.milestoneTitle || p.title || '',
          comment_preview:
            outboxType === 'comment.created'
              ? await this.commentPreview(p)
              : String(p.commentContent || p.content || '').slice(0, 120),
          member_name: p.memberName || p.member_name || p.employeeName || '',
          old_status: p.oldStatus || p.previousStatus || '',
          new_status: p.newStatus || p.status || '',
          task_status: p.newStatus || p.statusName || p.status || '',
          new_role: p.role || p.newRole || '',
          role_name: p.role_name || p.role || p.newRole || '',
          previous_role: p.previous_role || p.previousRole || '',
          decision: p.decision || '',
          leave_type: p.leaveType || 'leave',
          client_name: p.clientName || '',
          automation_name: p.automation_name || p.automationName || '',
          failure_code: p.failure_code || p.failureCode || '',
          previous_owner: p.previous_owner || p.previousOwnerName || p.previousOwnerId || '',
          new_owner: p.new_owner || p.newOwnerName || p.targetUserId || '',
        };

        await this.dispatch({
          eventKey: resolvedEventKey,
          eventId: event.eventId,
          correlationId: event.correlationId || undefined,
          workspaceId: event.workspaceId,
          organizationId: event.organizationId,
          actorId: event.actorId || p.actorId || null,
          actorName: p.actorName || null,
          resourceType: resolvedResourceType,
          resourceId: resolvedResourceId,
          priority: p.priority,
          recipientUserIds: explicitRecipients.length ? Array.from(new Set(explicitRecipients)) : undefined,
          mentionedUserIds: mentionedUserIds.length ? Array.from(new Set(mentionedUserIds)) : undefined,
          targetUserId: p.requestedById || p.targetUserId || p.userId || p.managerId || null,
          departmentId: p.departmentId || null,
          projectId: p.projectId || (event.resourceType === 'project' ? event.resourceId : null),
          variables,
          metadata: isMentionOnly
            ? { ...p, overrideRecipientTypes: ['MENTIONED_USERS'] }
            : outboxType === 'approval.workflow.completed' && p.approval_status === 'Approved'
            ? { ...p, deduplicateApprovedOutcome: true }
            : p,
        });
      });
    }

    // 2. Contextual handlers for status/updated/checklist events that resolve canonical sub-events cleanly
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
        : 'task.status.changed';
      const taskRow =
        !p.taskKey || !p.taskTitle || (!p.newStatus && !p.statusName)
          ? await this.prisma.task
              .findUnique({
                where: { id: event.resourceId },
                select: { taskKey: true, title: true, projectId: true, departmentId: true, status: { select: { name: true } } },
              })
              .catch(() => null)
          : null;
      const resolvedStatus = p.newStatus || p.statusName || taskRow?.status?.name || p.newStatusCategory || '';
      await this.dispatch({
        eventKey: key,
        eventId: event.eventId,
        correlationId: event.correlationId || undefined,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'TASK',
        resourceId: event.resourceId,
        projectId: p.projectId || taskRow?.projectId || null,
        departmentId: p.departmentId || taskRow?.departmentId || null,
        variables: {
          ...p,
          task_id: event.resourceId,
          task_key: p.taskKey || taskRow?.taskKey || '',
          task_title: p.taskTitle || p.title || taskRow?.title || '',
          old_status: p.oldStatus || p.previousStatusName || '',
          new_status: resolvedStatus,
          task_status: resolvedStatus,
        },
        metadata: p,
      });
    });

    this.outbox.subscribe('task.checklist.updated', async (event) => {
      if (!event.workspaceId) return;
      const p: any = event.data || {};
      if (p.__engineDispatched || !p.allCompleted) return;
      await this.dispatch({
        eventKey: 'task.checklist.completed',
        eventId: event.eventId,
        correlationId: event.correlationId || undefined,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'TASK',
        resourceId: p.taskId || event.resourceId,
        variables: { ...p, checklist_title: p.title || 'Checklist', task_key: p.taskKey || '', task_title: p.taskTitle || '' },
        metadata: p,
      });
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
      const changedFields: string[] = Array.isArray(p.changedFields) ? p.changedFields : [];
      const key = p.isArchived
        ? 'task.archived'
        : p.dueDateChanged || changedFields.includes('dueDate')
        ? 'task.due_date.changed'
        : p.priorityChanged || changedFields.includes('priority')
        ? 'task.priority.changed'
        : p.proofSubmitted || p.action === 'proof.submitted'
        ? 'task.proof.submitted'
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
          task_id: event.resourceId,
          task_key: p.taskKey || '',
          task_title: p.taskTitle || p.title || '',
          task_priority: p.priority || p.task_priority || '',
          task_due_date: p.task_due_date || (p.dueDate ? String(p.dueDate).slice(0, 10) : ''),
        },
        metadata: p,
      });
    });
  }

  /**
   * Comment preview for notifications. Voice-only comments have no text when posted, so this uses the
   * transcript when it is ready by the time the outbox event is processed, else a neutral label.
   */
  private async commentPreview(p: any): Promise<string> {
    const text = String(p.commentContent || p.content || '').trim();
    if (text) return text.slice(0, 120);
    if (!p.commentId && !p.isVoiceComment) return '';
    const row = p.commentId
      ? await this.prisma.taskComment
          .findUnique({ where: { id: p.commentId }, select: { transcript: true, voiceAttachmentId: true } })
          .catch(() => null)
      : null;
    const transcript = String(row?.transcript || '').trim();
    if (transcript) return `[Voice] ${transcript}`.slice(0, 120);
    return row?.voiceAttachmentId || p.isVoiceComment ? '[Voice comment]' : '';
  }

  /** Employee row -> user and display name, scoped to the workspace. */
  private async employeeUser(
    workspaceId: string,
    employeeId: string | null | undefined,
  ): Promise<{ userId: string | null; name: string; managerId: string | null; departmentId: string | null }> {
    if (!employeeId) return { userId: null, name: '', managerId: null, departmentId: null };
    const e = await this.prisma.employee
      .findFirst({
        where: { id: employeeId, workspaceId },
        select: { userId: true, fullName: true, reportingManagerId: true, departmentId: true },
      })
      .catch(() => null);
    return {
      userId: e?.userId || null,
      name: e?.fullName || '',
      managerId: e?.reportingManagerId || null,
      departmentId: e?.departmentId || null,
    };
  }

  /**
   * Producers that record domain events with their own payload shapes (reactions, proof review,
   * field work and HRMS). Each handler turns the payload into a registered notification event.
   */
  private registerLifecycleSubscriptions(): void {
    const on = (type: string, handler: (event: any, p: any) => Promise<void>) =>
      this.outbox.subscribe(type, async (event) => {
        if (!event.workspaceId) return;
        const p: any = event.data || {};
        if (p.__engineDispatched) return;
        await handler(event, p);
      });

    on('comment.reaction.added', async (event, p) => {
      if (!p.commentId || !p.taskId) return;
      const [comment, task] = await Promise.all([
        this.prisma.taskComment.findUnique({ where: { id: p.commentId }, select: { authorId: true, taskId: true } }).catch(() => null),
        this.prisma.task.findUnique({ where: { id: p.taskId }, select: { taskKey: true, title: true, projectId: true } }).catch(() => null),
      ]);
      if (!comment || comment.taskId !== p.taskId || comment.authorId === event.actorId) return;
      await this.dispatch({
        eventKey: 'task.comment.reaction.added',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        actorName: p.userName || null,
        resourceType: 'TASK',
        resourceId: p.taskId,
        projectId: task?.projectId || null,
        targetUserId: comment.authorId,
        occurrenceKey: `reaction:${p.commentId}:${event.actorId}:${p.emoji}`,
        variables: { emoji: p.emoji || '', task_key: task?.taskKey || '', task_title: task?.title || '' },
        metadata: { overrideRecipientTypes: ['TARGET_USER'] },
      });
    });

    for (const type of ['task.proof.approved', 'task.proof.rejected']) {
      on(type, async (event, p) => {
        await this.dispatch({
          eventKey: type,
          eventId: event.eventId,
          workspaceId: event.workspaceId,
          actorId: event.actorId,
          resourceType: 'TASK',
          resourceId: p.taskId || event.resourceId,
          projectId: p.projectId || null,
          departmentId: p.departmentId || null,
          targetUserId: p.submittedById || null,
          variables: {
            task_key: p.taskKey || '',
            task_title: p.taskTitle || '',
            review_note: p.reviewNote || '',
            decision: p.decision === 'REQUEST_CHANGES' ? 'changes requested' : String(p.decision || '').toLowerCase(),
          },
        });
      });
    }

    on('attendance.temporary_location.requested', async (event, p) => {
      const emp = await this.employeeUser(event.workspaceId, p.employeeId);
      await this.dispatch({
        eventKey: 'attendance.temporary_location.requested',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'FIELD_LOCATION_AUTHORIZATION',
        resourceId: p.authorizationId || event.resourceId,
        departmentId: emp.departmentId,
        // Anchors REPORTING_MANAGER; the requester is the actor and is self-suppressed.
        targetUserId: emp.userId,
        variables: { employee_name: emp.name || 'An employee', location_label: p.label || 'a temporary location' },
      });
    });

    on('attendance.field_visit.completed', async (event, p) => {
      const emp = await this.employeeUser(event.workspaceId, p.employeeId);
      await this.dispatch({
        eventKey: 'attendance.field_visit.completed',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'FIELD_CLIENT_VISIT',
        resourceId: p.visitId || event.resourceId,
        departmentId: emp.departmentId,
        targetUserId: emp.userId,
        variables: {
          employee_name: emp.name || 'An employee',
          visit_outcome: p.outcome || 'not recorded',
          duration_minutes: p.durationMinutes ?? '',
        },
      });
    });

    on('hrms.compoff.credited', async (event, p) => {
      const emp = await this.employeeUser(event.workspaceId, p.employeeId);
      if (!emp.userId) return;
      await this.dispatch({
        eventKey: 'hrms.compoff.credited',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_LEAVE',
        resourceId: event.resourceId,
        targetUserId: emp.userId,
        metadata: { overrideRecipientTypes: ['TARGET_USER'] },
        suppressSelf: false,
        variables: { days: p.days ?? '', expires_on: p.expiresAt ? String(p.expiresAt).slice(0, 10) : '' },
      });
    });

    on('hrms.compoff.expiring', async (event, p) => {
      if (p.dryRun || !p.lotCount) return;
      await this.dispatch({
        eventKey: 'hrms.compoff.expiring',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_LEAVE',
        resourceId: event.resourceId,
        variables: { lot_count: p.lotCount, total_days: p.totalExpiredDays ?? '' },
      });
    });

    on('hrms.leave.conflict_detected', async (event, p) => {
      const emp = await this.employeeUser(event.workspaceId, p.employeeId);
      await this.dispatch({
        eventKey: 'hrms.leave.conflict_detected',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_LEAVE',
        resourceId: event.resourceId,
        departmentId: emp.departmentId,
        targetUserId: emp.userId,
        variables: {
          employee_name: emp.name || 'An employee',
          leave_type: p.leaveType || 'leave',
          conflict_count: Array.isArray(p.attendanceConflicts) ? p.attendanceConflicts.length : p.attendanceConflicts ?? '',
        },
      });
    });

    on('hrms.payroll.retro_decided', async (event, p) => {
      const adj = await (this.prisma as any).hrmsPayrollRetroAdjustment
        ?.findUnique({ where: { id: event.resourceId }, select: { createdById: true, workspaceId: true } })
        .catch(() => null);
      if (!adj?.createdById || adj.workspaceId !== event.workspaceId) return;
      await this.dispatch({
        eventKey: 'hrms.payroll.retro_decided',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_PAYROLL',
        resourceId: event.resourceId,
        targetUserId: adj.createdById,
        metadata: { overrideRecipientTypes: ['TARGET_USER'] },
        variables: { decision: String(p.status || p.decision || 'decided').toLowerCase(), period_key: p.targetPeriodKey || '' },
      });
    });

    on('hrms.employee.offboarded', async (event, p) => {
      const emp = await this.employeeUser(event.workspaceId, p.employeeId || event.resourceId);
      await this.dispatch({
        eventKey: 'hrms.employee.offboarded',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_EMPLOYEE',
        resourceId: event.resourceId,
        departmentId: emp.departmentId,
        // The manager is told directly; the departing employee is not a recipient.
        recipientUserIds: emp.managerId ? [emp.managerId] : undefined,
        variables: { employee_name: emp.name || 'An employee', exit_date: p.exitDate ? String(p.exitDate).slice(0, 10) : '' },
      });
    });

    on('hrms.workforce.synced', async (event, p) => {
      if (!event.actorId) return;
      await this.dispatch({
        eventKey: 'hrms.workforce.synced',
        eventId: event.eventId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        resourceType: 'HRMS_EMPLOYEE',
        resourceId: event.workspaceId,
        suppressSelf: false,
        variables: {
          created_count: p.createdCount ?? 0,
          linked_count: p.linkedCount ?? 0,
          skipped_count: p.skippedCount ?? 0,
        },
      });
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
    assertNotSimulated('notifications');
    const meta = ctx.metadata || {};
    const canonicalEventKey = normalizeNotificationEventKey(ctx.eventKey, {
      decision: ctx.variables?.decision ?? meta.decision,
      status: ctx.variables?.status ?? meta.status ?? ctx.variables?.approval_status,
      outcome: meta.outcome,
    });
    const desc = canonicalEventKey ? this.registry.getDescriptor(canonicalEventKey) : undefined;
    const workspaceId = ctx.workspaceId || null;

    // Fail safely & observably on unknown or explicitly dormant events (never route to a fallback audience)
    if (!desc && !canonicalEventKey.startsWith('system.')) {
      this.logger.warn(
        `Unknown notification event "${ctx.eventKey}" (normalized "${canonicalEventKey}") for ${ctx.resourceType}:${ctx.resourceId} in workspace ${workspaceId || 'GLOBAL'}; suppressing without fallback audience.`,
      );
      await this.audit
        ?.record({
          scope: workspaceId ? 'WORKSPACE' : 'PLATFORM',
          workspaceId,
          actorUserId: ctx.actorId || null,
          action: 'UNKNOWN_EVENT_SUPPRESSED',
          targetType: 'notification_event',
          targetId: canonicalEventKey || ctx.eventKey || 'EMPTY',
          after: {
            rawEventKey: ctx.eventKey,
            canonicalEventKey,
            resourceType: ctx.resourceType,
            resourceId: ctx.resourceId,
          },
          reason: 'Unknown notification event key suppressed without fallback fan-out',
        })
        ?.catch?.(() => null);
      return { dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] };
    }

    if (desc?.isImplemented === false && !meta.allowDormant) {
      this.logger.debug(
        `Dormant notification descriptor "${canonicalEventKey}" skipped (no active feature requirement).`,
      );
      return { dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] };
    }

    const equivalentKeys = getEquivalentNotificationEventKeys(canonicalEventKey);
    const normalizedCtx: NotificationDispatchContext = {
      ...ctx,
      eventKey: canonicalEventKey,
    };

    // Auto-check resource relevance if this is a deferred replay
    if (meta.isDeferredReplay && ctx.resourceType === 'TASK' && ctx.resourceId) {
      const task = await this.prisma.task.findUnique({ where: { id: ctx.resourceId }, select: { deletedAt: true, isArchived: true } });
      if (!task || task.deletedAt || task.isArchived) {
        return { dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] };
      }
    }
    if (meta.isDeferredReplay && canonicalEventKey === 'subscription.expiring' && workspaceId) {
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
            eventKey: canonicalEventKey,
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
      audience?: AudienceSpec;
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
        audience: meta.overrideAudience ? normalizeAudienceSpec(meta.overrideAudience) : undefined,
        channels: meta.overrideChannels,
        templateId: meta.overrideTemplateId || null,
        fallbackChannel: meta.overrideFallbackChannel || null,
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
            audience: normalizeAudienceSpec((act as any).audience),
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
      // Standard workspace event matrix + descriptor defaults (supporting canonical & saved alias keys)
      const wsEvRows = workspaceId
        ? await this.prisma.notificationWorkspaceEventConfig.findMany({
            where: { workspaceId, eventKey: { in: equivalentKeys } },
          })
        : [];
      const wsEv =
        wsEvRows.find((r) => r.eventKey === canonicalEventKey) || wsEvRows[0] || null;
      const recipientTypes = wsEv
        ? (JSON.parse(wsEv.recipientTypesJson || '[]') as NotificationRecipientType[])
        : desc?.defaultRecipients || [];
      const specificUserIds = wsEv ? (JSON.parse(wsEv.specificUserIdsJson || '[]') as string[]) : [];
      const specificRoleKeys = wsEv ? (JSON.parse(wsEv.specificRoleKeysJson || '[]') as string[]) : [];

      executionPlans.push({
        recipientTypes,
        specificUserIds,
        specificRoleKeys,
        audience: wsEv ? normalizeAudienceSpec((wsEv as any).audienceJson) : {},
        deliveryTiming: wsEv?.deliveryTiming || 'IMMEDIATE',
        delayMinutes: wsEv?.delayMinutes || 0,
        priorityOverride: (wsEv?.priority as NotificationPriority) || undefined,
        suppressSelf: ctx.suppressSelf,
      });
    }

    // Trigger escalation enrollment if applicable
    if (workspaceId && ['task.overdue', 'approval.pending', 'approval.requested', 'approval.overdue'].includes(canonicalEventKey)) {
      await this.escalation
        .triggerForResource({
          workspaceId,
          eventKey: canonicalEventKey,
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
    const logicalEventId = ctx.eventId || ctx.occurrenceKey || null;
    const occurrenceBase = ctx.occurrenceKey || ctx.eventId || `${canonicalEventKey}:${ctx.resourceType}:${ctx.resourceId}:${correlationId}`;

    for (let planIdx = 0; planIdx < executionPlans.length; planIdx++) {
      const plan = executionPlans[planIdx];
      const resolvedRecipients = await this.recipients.resolveRecipients({
        workspaceId,
        actorId: ctx.actorId,
        recipientTypes: plan.recipientTypes,
        specificUserIds: plan.specificUserIds,
        specificRoleKeys: plan.specificRoleKeys,
        audience: plan.audience,
        explicitUserIds: ctx.recipientUserIds,
        mentionedUserIds: ctx.mentionedUserIds,
        targetUserId: ctx.targetUserId,
        resourceType: ctx.resourceType,
        resourceId: ctx.resourceId,
        departmentId: ctx.departmentId,
        projectId: ctx.projectId,
        eventKey: canonicalEventKey,
        suppressSelf: plan.suppressSelf ?? ctx.suppressSelf ?? true,
        allowExternalBypass: ctx.allowExternalBypass,
      });

      for (const recipient of resolvedRecipients) {
        // Avoid duplicate requester notification when approval.approved + approval.workflow.completed both fire for the same approval outcome
        if (meta.deduplicateApprovedOutcome && workspaceId && ctx.resourceId) {
          const existingOutcome = await this.prisma.notificationDelivery
            .findFirst({
              where: {
                workspaceId,
                userId: recipient.userId,
                resourceType: ctx.resourceType,
                resourceId: ctx.resourceId,
                eventKey: 'approval.approved',
                status: { notIn: ['CANCELLED', 'SUPPRESSED'] },
              },
              select: { id: true },
            })
            .catch(() => null);
          if (existingOutcome) {
            suppressed++;
            continue;
          }
        }

        const evalPolicy = await this.policy.evaluateDeliveryPolicy({
          workspaceId,
          userId: recipient.userId,
          eventKey: canonicalEventKey,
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
          assigned_by: (ctx.variables as any)?.assigned_by || actorName,
          user_name: recipient.displayName,
          workspace_name: wsMeta?.name || siteName,
          site_name: siteName,
          resource_type: ctx.resourceType,
          resource_id: ctx.resourceId,
          action_url:
            (ctx.variables as any)?.action_url ||
            this.templates.interpolate(desc?.defaultDeepLink || '/notifications', {
              ...(ctx.variables || {}),
              resource_id: ctx.resourceId,
            }),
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
            eventKey: canonicalEventKey,
            resourceType: ctx.resourceType,
            resourceId: ctx.resourceId,
            payload: {
              context: {
                ...normalizedCtx,
                recipientUserIds: [recipient.userId],
                occurrenceKey: `${occurrenceBase}:qh`,
              },
            },
            runAt: evalPolicy.quietHoursDecision.deliverAt,
            idempotencyKey: `qh:${canonicalEventKey}:${recipient.userId}:${ctx.resourceId}:${occurrenceBase}`,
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
              eventKey: canonicalEventKey,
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
            const digestItem = {
              title: renderedDigestItem.title,
              body: renderedDigestItem.body,
              deepLink: renderedDigestItem.deepLink,
              resourceType: ctx.resourceType,
              resourceId: ctx.resourceId,
              projectId: ctx.projectId || null,
              eventKey: canonicalEventKey,
            };
            await this.appendDigestScheduleItem({
              workspaceId,
              userId: recipient.userId,
              scheduleType: evalPolicy.deliveryFrequency === 'WEEKLY_DIGEST' ? 'DIGEST_WEEKLY' : 'DIGEST_DAILY',
              digestKey,
              digestItem,
              runAt,
            });
            deferred++;
            continue;
          }

          const externalSensitiveVars =
            recipient.isPrivateResource && channel !== 'IN_APP'
              ? {
                  ...safeVariables,
                  comment_preview: 'Sign in to view this comment.',
                  idea_summary: 'Sign in to view details.',
                  task_description: '',
                }
              : safeVariables;

          const rendered = await this.templates.renderForDelivery({
            workspaceId,
            eventKey: canonicalEventKey,
            channel,
            language: recipient.locale,
            templateId: plan.templateId,
            variables: externalSensitiveVars,
            workspaceBranding: evalPolicy.workspaceBranding,
          });

          const destAddress =
            channel === 'EMAIL'
              ? ctx.recipientEmail || recipient.email
              : channel === 'WHATSAPP'
              ? ctx.recipientPhone || recipient.phoneNumber
              : null;

          const idempotencyKey = `deliv:${canonicalEventKey}:${channel}:${recipient.userId}:${ctx.resourceType}:${ctx.resourceId}:${occurrenceBase}:p${planIdx}`;
          const row = await this.delivery.enqueueDelivery({
            workspaceId,
            userId: recipient.userId,
            eventKey: canonicalEventKey,
            eventId: logicalEventId,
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
              projectId: ctx.projectId || null,
              isPrivateResource: Boolean(recipient.isPrivateResource),
              allowExternalBypass: Boolean(ctx.allowExternalBypass),
              workspaceName: wsMeta?.name || siteName,
              minimalTitle: `New update in ${wsMeta?.name || siteName}`,
              minimalBody: `Open ${siteName} to view this private update.`,
              requiresAck: Boolean(ctx.requiresAck),
              category: desc?.category || 'TASK_UPDATE',
              legacyType: typeof meta.legacyType === 'string' ? meta.legacyType : undefined,
              module: desc?.module || 'SYSTEM',
              isMandatory: evalPolicy.isMandatory,
              bypassQuota: canonicalEventKey.startsWith('account.') && evalPolicy.isMandatory,
              // Quota alerts never raise further quota alerts (loop guard)
              ...(meta.quotaAlert === true ? { quotaAlert: true } : {}),
              safeVariables,
              // Automation deliveries never pay for anything implicitly: only their explicit fallback, and no
              // platform charge at all (owner decision DEC-215)
              ...(meta.platformChargeAllowed === false
                ? {
                    platformChargeAllowed: false,
                    fallbackToInAppOnBillingBlock: false,
                    // Automation Studio Part 2: the rule chose an approved template and its values
                    providerTemplateName: meta.whatsappTemplate?.name || meta.providerTemplateName || undefined,
                    ...(meta.whatsappTemplate?.language ? { languageCode: String(meta.whatsappTemplate.language) } : {}),
                    bodyParams: Array.isArray(meta.whatsappTemplate?.bodyParams)
                      ? (meta.whatsappTemplate.bodyParams as unknown[]).map((t) => ({ type: 'text', text: String(t) }))
                      : [{ type: 'text', text: String(ctx.variables?.message ?? '') }],
                  }
                : {}),
              fallbackChannel:
                meta.platformChargeAllowed === false
                  ? meta.overrideFallbackChannel || null
                  : evalPolicy.routingMode === 'PRIMARY_WITH_FAILOVER'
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

  /**
   * Appends an item into a pending digest schedule atomically under a per-digest PostgreSQL transaction advisory lock
   * so concurrent events for the same recipient never overwrite each other's items.
   */
  private async appendDigestScheduleItem(params: {
    workspaceId?: string | null;
    userId: string;
    scheduleType: string;
    digestKey: string;
    digestItem: Record<string, any>;
    runAt: Date;
  }): Promise<void> {
    const mergeInto = async (db: any, existing: any) => {
      if (existing.status !== 'PENDING') {
        const rolloverKey = `${params.digestKey}:ext:${crypto.randomUUID().slice(0, 8)}`;
        await this.delivery.createSchedule({
          workspaceId: params.workspaceId,
          userId: params.userId,
          scheduleType: params.scheduleType,
          eventKey: 'system.digest_summary',
          payload: { items: [params.digestItem] },
          runAt: params.runAt,
          idempotencyKey: rolloverKey,
        });
        return;
      }
      const oldPayload = JSON.parse(existing.payloadJson || '{}');
      const items = Array.isArray(oldPayload.items) ? oldPayload.items : [];
      items.push(params.digestItem);
      await db.notificationSchedule.update({
        where: { id: existing.id },
        data: { payloadJson: JSON.stringify({ ...oldPayload, items }) },
      });
    };

    if (typeof (this.prisma as any).$transaction === 'function') {
      await this.prisma.$transaction(async (tx: any) => {
        if (typeof tx.$executeRaw === 'function') {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`notif-digest:${params.digestKey}`}, 0))`;
        }
        const existing = await tx.notificationSchedule.findUnique({ where: { idempotencyKey: params.digestKey } });
        if (existing) {
          await mergeInto(tx, existing);
          return;
        }
        await tx.notificationSchedule.create({
          data: {
            workspaceId: params.workspaceId || null,
            userId: params.userId,
            scheduleType: params.scheduleType,
            eventKey: 'system.digest_summary',
            payloadJson: JSON.stringify({ items: [params.digestItem] }),
            runAt: params.runAt,
            status: 'PENDING',
            idempotencyKey: params.digestKey,
          },
        });
      });
      return;
    }

    const existing = await this.prisma.notificationSchedule.findUnique({ where: { idempotencyKey: params.digestKey } });
    if (existing) {
      await mergeInto(this.prisma, existing);
    } else {
      await this.delivery.createSchedule({
        workspaceId: params.workspaceId,
        userId: params.userId,
        scheduleType: params.scheduleType,
        eventKey: 'system.digest_summary',
        payload: { items: [params.digestItem] },
        runAt: params.runAt,
        idempotencyKey: params.digestKey,
      });
    }
  }
}
