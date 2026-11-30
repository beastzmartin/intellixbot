import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { DomainEvent } from '../../events/interfaces/domain-event.interface';
import {
  NotificationQueryDto,
  SnoozeNotificationDto,
  UpdateNotificationPreferencesDto,
  UpdateQuietHoursDto,
  RegisterPushSubscriptionDto,
} from '../dto/notification.dto';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outboxService: OutboxService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
  ) {}

  private async verifyWorkspaceAccess(userId: string, workspaceId?: string) {
    if (!workspaceId || !this.authz) return;
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
  }

  onModuleInit() {
    // Wire up domain event consumers to generate notifications
    this.outboxService.subscribe('task.assignee.added', async (event) => {
      await this.handleTaskAssigned(event);
    });

    this.outboxService.subscribe('comment.created', async (event) => {
      await this.handleCommentCreated(event);
    });

    this.outboxService.subscribe('comment.mention.created', async (event) => {
      await this.handleMentionCreated(event);
    });

    this.outboxService.subscribe('department.member.added', async (event) => {
      await this.handleDepartmentMemberAdded(event);
    });

    this.outboxService.subscribe('project.member.added', async (event) => {
      await this.handleProjectMemberAdded(event);
    });

    this.outboxService.subscribe('project.role.changed', async (event) => {
      await this.handleProjectRoleChanged(event);
    });

    this.outboxService.subscribe('project.status.changed', async (event) => {
      await this.handleProjectStatusChanged(event);
    });

    this.outboxService.subscribe('project.completed', async (event) => {
      await this.handleProjectCompleted(event);
    });

    this.outboxService.subscribe('project.access.changed', async (event) => {
      await this.handleProjectAccessChanged(event);
    });

    this.outboxService.subscribe('milestone.completed', async (event) => {
      await this.handleMilestoneCompleted(event);
    });

    this.outboxService.subscribe('project.comment.mention', async (event) => {
      await this.handleProjectCommentMention(event);
    });

    this.outboxService.subscribe('project.comment.created', async (event) => {
      await this.handleProjectCommentCreated(event);
    });

    this.outboxService.subscribe('client.invitation.accepted', async (event) => {
      await this.handleClientInvitationAccepted(event);
    });

    this.outboxService.subscribe('client.approval.decided', async (event) => {
      await this.handleClientApprovalDecided(event);
    });

    this.outboxService.subscribe('task.client_request.created', async (event) => {
      await this.handleClientTaskRequest(event);
    });

    this.outboxService.subscribe('approval.decided', async (event) => {
      await this.handleApprovalDecided(event);
    });

    this.outboxService.subscribe('approval.approved', async (event) => {
      await this.handleApprovalDecided({
        ...event,
        data: { ...(event.data || {}), decision: 'APPROVE' },
      });
    });

    this.outboxService.subscribe('approval.rejected', async (event) => {
      await this.handleApprovalDecided({
        ...event,
        data: { ...(event.data || {}), decision: 'REJECT' },
      });
    });

    this.outboxService.subscribe('approval.changes_requested', async (event) => {
      await this.handleApprovalDecided({
        ...event,
        data: { ...(event.data || {}), decision: 'REQUEST_CHANGES' },
      });
    });

    this.outboxService.subscribe('task.completed', async (event) => {
      await this.handleTaskCompleted(event);
    });

    this.outboxService.subscribe('task.dependency.unblocked', async (event) => {
      await this.handleDependencyUnblocked(event);
    });

    this.outboxService.subscribe('task.dependency.reblocked', async (event) => {
      await this.handleDependencyReblocked(event);
    });

    this.outboxService.subscribe('leave.decided', async (event) => {
      await this.handleLeaveDecided(event);
    });
  }

  /**
   * List notifications for the authenticated recipient.
   */
  async getNotifications(userId: string, dto: NotificationQueryDto) {
    if (dto.workspaceId) {
      await this.verifyWorkspaceAccess(userId, dto.workspaceId);
    }

    const limit = dto.limit || 20;
    const offset = dto.offset || 0;
    const now = new Date();

    const where: any = {
      recipientUserId: userId,
      // Snoozed items are suppressed until snoozedUntil has passed
      OR: [
        { snoozedUntil: null },
        { snoozedUntil: { lte: now } },
      ],
    };

    if (dto.category) {
      where.category = dto.category;
    }

    if (dto.workspaceId) {
      where.workspaceId = dto.workspaceId;
    }

    if (dto.isRead !== undefined) {
      where.readAt = dto.isRead ? { not: null } : null;
    }

    if (!dto.includeArchived) {
      where.archivedAt = null;
    }

    try {
      const [items, total] = await Promise.all([
        this.prisma.notification.findMany({
          where,
          include: {
            actor: {
              select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: limit,
          skip: offset,
        }),
        this.prisma.notification.count({ where }),
      ]);

      return {
        data: items,
        meta: {
          total,
          limit,
          offset,
        },
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const list = Array.from(this.devStore.notifications.values())
          .filter(
            (n) =>
              n.recipientUserId === userId &&
              (!dto.workspaceId || n.workspaceId === dto.workspaceId) &&
              (!dto.category || n.category === dto.category) &&
              (dto.includeArchived || !n.archivedAt) &&
              (dto.isRead === undefined || (dto.isRead ? Boolean(n.readAt) : !n.readAt)),
          )
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        return {
          data: list.slice(offset, offset + limit),
          meta: { total: list.length, limit, offset },
        };
      }
      throw err;
    }
  }

  /**
   * Get unread notification count for badge display (workspace-scoped when workspaceId provided).
   */
  async getUnreadCount(
    userId: string,
    workspaceId?: string,
  ): Promise<{ unreadCount: number; workspaceId?: string }> {
    if (workspaceId) {
      await this.verifyWorkspaceAccess(userId, workspaceId);
    }
    try {
      const now = new Date();
      const count = await this.prisma.notification.count({
        where: {
          recipientUserId: userId,
          ...(workspaceId ? { workspaceId } : {}),
          readAt: null,
          archivedAt: null,
          OR: [
            { snoozedUntil: null },
            { snoozedUntil: { lte: now } },
          ],
        },
      });
      return { unreadCount: count, ...(workspaceId ? { workspaceId } : {}) };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const count = Array.from(this.devStore.notifications.values()).filter(
          (n) =>
            n.recipientUserId === userId &&
            !n.readAt &&
            !n.archivedAt &&
            (!workspaceId || n.workspaceId === workspaceId),
        ).length;
        return { unreadCount: count, ...(workspaceId ? { workspaceId } : {}) };
      }
      return { unreadCount: 0, ...(workspaceId ? { workspaceId } : {}) };
    }
  }

  /**
   * Get unread notification counts grouped by workspace ID for WorkspaceSwitcher badges.
   */
  async getUnreadCountsByWorkspace(
    userId: string,
  ): Promise<{ byWorkspace: Record<string, number>; total: number }> {
    try {
      const now = new Date();
      const rows = await this.prisma.notification.groupBy({
        by: ['workspaceId'],
        where: {
          recipientUserId: userId,
          readAt: null,
          archivedAt: null,
          OR: [
            { snoozedUntil: null },
            { snoozedUntil: { lte: now } },
          ],
        },
        _count: { _all: true },
      });
      const byWorkspace: Record<string, number> = {};
      let total = 0;
      for (const row of rows) {
        if (row.workspaceId) {
          byWorkspace[row.workspaceId] = row._count._all;
        }
        total += row._count._all;
      }
      return { byWorkspace, total };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const byWorkspace: Record<string, number> = {};
        let total = 0;
        for (const n of this.devStore.notifications.values()) {
          if (n.recipientUserId === userId && !n.readAt && !n.archivedAt) {
            if (n.workspaceId) byWorkspace[n.workspaceId] = (byWorkspace[n.workspaceId] || 0) + 1;
            total++;
          }
        }
        return { byWorkspace, total };
      }
      return { byWorkspace: {}, total: 0 };
    }
  }

  /**
   * Mark single notification as read.
   */
  async markAsRead(userId: string, notificationId: string) {
    try {
      const notif = await this.prisma.notification.findUnique({
        where: { id: notificationId },
      });
      if (!notif || notif.recipientUserId !== userId) {
        throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
      }

      const updated = await this.prisma.notification.update({
        where: { id: notificationId },
        data: { readAt: new Date() },
      });

      await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
      return updated;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const n = this.devStore.notifications.get(notificationId);
        if (!n || n.recipientUserId !== userId) {
          throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
        }
        n.readAt = new Date().toISOString();
        await this.broadcastUnreadCount(userId, n.workspaceId || undefined);
        return n;
      }
      throw err;
    }
  }

  /**
   * Mark single notification as unread.
   */
  async markAsUnread(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: null },
    });

    await this.broadcastUnreadCount(userId);
    return updated;
  }

  /**
   * Mark all unread notifications as read.
   */
  async markAllAsRead(userId: string, workspaceId?: string) {
    if (workspaceId) {
      await this.verifyWorkspaceAccess(userId, workspaceId);
    }
    const where: any = {
      recipientUserId: userId,
      readAt: null,
      archivedAt: null,
    };
    if (workspaceId) {
      where.workspaceId = workspaceId;
    }

    try {
      const result = await this.prisma.notification.updateMany({
        where,
        data: { readAt: new Date() },
      });

      await this.broadcastUnreadCount(userId, workspaceId);
      return { success: true, count: result.count };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        let count = 0;
        const nowIso = new Date().toISOString();
        for (const n of this.devStore.notifications.values()) {
          if (
            n.recipientUserId === userId &&
            !n.readAt &&
            !n.archivedAt &&
            (!workspaceId || n.workspaceId === workspaceId)
          ) {
            n.readAt = nowIso;
            count++;
          }
        }
        await this.broadcastUnreadCount(userId, workspaceId);
        return { success: true, count };
      }
      throw err;
    }
  }

  /**
   * Archive a notification.
   */
  async archiveNotification(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { archivedAt: new Date() },
    });

    await this.broadcastUnreadCount(userId);
    return updated;
  }

  /**
   * Restore an archived notification.
   */
  async restoreNotification(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { archivedAt: null },
    });

    await this.broadcastUnreadCount(userId);
    return updated;
  }

  /**
   * Snooze notification until a future time.
   */
  async snoozeNotification(userId: string, notificationId: string, dto: SnoozeNotificationDto) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }

    const snoozedDate = new Date(dto.snoozedUntil);
    if (isNaN(snoozedDate.getTime()) || snoozedDate <= new Date()) {
      throw new ForbiddenException({
        code: 'NOTIFICATION_SNOOZE_INVALID',
        message: 'Snooze target time must be in the future.',
      });
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { snoozedUntil: snoozedDate },
    });

    await this.broadcastUnreadCount(userId);
    return updated;
  }

  /**
   * Cancel snooze.
   */
  async cancelSnooze(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({
      where: { id: notificationId },
    });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }

    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { snoozedUntil: null },
    });

    await this.broadcastUnreadCount(userId);
    return updated;
  }

  /**
   * Get User Notification Preferences.
   */
  async getPreferences(userId: string, workspaceId?: string) {
    return this.prisma.notificationPreference.findMany({
      where: {
        userId,
        ...(workspaceId !== undefined ? { workspaceId } : {}),
      },
    });
  }

  /**
   * Update or upsert notification preference.
   */
  async updatePreferences(userId: string, dto: UpdateNotificationPreferencesDto) {
    const channel = dto.channel || 'IN_APP';
    return this.prisma.notificationPreference.upsert({
      where: {
        userId_workspaceId_channel_category: {
          userId,
          workspaceId: dto.workspaceId || null as any,
          channel,
          category: dto.category,
        },
      },
      update: { enabled: dto.enabled },
      create: {
        userId,
        workspaceId: dto.workspaceId || null,
        channel,
        category: dto.category,
        enabled: dto.enabled,
      },
    });
  }

  /**
   * Get Quiet Hours configuration.
   */
  async getQuietHours(userId: string) {
    let quietHours = await this.prisma.notificationQuietHours.findUnique({
      where: { userId },
    });
    if (!quietHours) {
      quietHours = await this.prisma.notificationQuietHours.create({
        data: {
          userId,
          enabled: false,
          startTime: '22:00',
          endTime: '08:00',
          daysOfWeek: '1,2,3,4,5',
          timezone: 'UTC',
        },
      });
    }
    return quietHours;
  }

  /**
   * Update Quiet Hours configuration.
   */
  async updateQuietHours(userId: string, dto: UpdateQuietHoursDto) {
    return this.prisma.notificationQuietHours.upsert({
      where: { userId },
      update: {
        enabled: dto.enabled,
        startTime: dto.startTime,
        endTime: dto.endTime,
        daysOfWeek: dto.daysOfWeek,
        timezone: dto.timezone,
        dndUntil: dto.dndUntil !== undefined ? (dto.dndUntil ? new Date(dto.dndUntil) : null) : undefined,
      },
      create: {
        userId,
        enabled: dto.enabled,
        startTime: dto.startTime || '22:00',
        endTime: dto.endTime || '08:00',
        daysOfWeek: dto.daysOfWeek || '1,2,3,4,5',
        timezone: dto.timezone || 'UTC',
        dndUntil: dto.dndUntil ? new Date(dto.dndUntil) : null,
      },
    });
  }

  /**
   * Push Subscriptions registration
   */
  async registerPushSubscription(userId: string, dto: RegisterPushSubscriptionDto) {
    return this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      update: {
        userId,
        auth: dto.auth,
        p256dh: dto.p256dh,
        platform: dto.platform || 'WEB',
        status: 'ACTIVE',
      },
      create: {
        userId,
        endpoint: dto.endpoint,
        auth: dto.auth,
        p256dh: dto.p256dh,
        platform: dto.platform || 'WEB',
        status: 'ACTIVE',
      },
    });
  }

  async getPushSubscriptions(userId: string) {
    return this.prisma.pushSubscription.findMany({
      where: { userId, status: 'ACTIVE' },
    });
  }

  async deletePushSubscription(userId: string, subscriptionId: string) {
    const sub = await this.prisma.pushSubscription.findUnique({
      where: { id: subscriptionId },
    });
    if (!sub || sub.userId !== userId) {
      throw new NotFoundException({ code: 'PUSH_SUBSCRIPTION_NOT_FOUND', message: 'Subscription not found' });
    }
    await this.prisma.pushSubscription.delete({ where: { id: subscriptionId } });
    return { success: true };
  }

  /**
   * Core engine: Persist notification and notify recipient in real-time.
   */
  async createNotification(payload: {
    recipientUserId: string;
    organizationId?: string | null;
    workspaceId: string;
    actorId?: string | null;
    type: string;
    category: string;
    resourceType: string;
    resourceId: string;
    title: string;
    body: string;
    metadata?: Record<string, any>;
    deduplicationKey?: string;
  }) {
    // 1. Prevent self-notifications for routine actions
    if (payload.actorId && payload.actorId === payload.recipientUserId) {
      return null;
    }

    // 2. Check user notification preferences (workspace override takes precedence over global)
    const prefs = await this.prisma.notificationPreference
      .findMany({
        where: {
          userId: payload.recipientUserId,
          category: payload.category,
          channel: 'IN_APP',
          OR: [{ workspaceId: payload.workspaceId }, { workspaceId: null }],
        },
      })
      .catch(() => []);
    const pref =
      prefs.find((p) => p.workspaceId === payload.workspaceId) ||
      prefs.find((p) => p.workspaceId === null);
    if (pref && !pref.enabled) {
      this.logger.debug(`Notification suppressed by preference for user ${payload.recipientUserId}`);
      return null;
    }

    // 3. Deduplication check (if key specified)
    if (payload.deduplicationKey) {
      const existing = await this.prisma.notification
        .findUnique({ where: { deduplicationKey: payload.deduplicationKey } })
        .catch(() => null);
      if (existing) {
        return existing;
      }
    }

    try {
      const notification = await this.prisma.notification.create({
        data: {
          recipientUserId: payload.recipientUserId,
          organizationId: payload.organizationId || null,
          workspaceId: payload.workspaceId,
          actorId: payload.actorId || null,
          type: payload.type,
          category: payload.category,
          resourceType: payload.resourceType,
          resourceId: payload.resourceId,
          title: payload.title,
          body: payload.body,
          metadata: payload.metadata ? JSON.stringify(payload.metadata) : null,
          deduplicationKey: payload.deduplicationKey || null,
        },
        include: {
          actor: {
            select: { id: true, displayName: true, avatarUrl: true },
          },
        },
      });

      // Record outbox event to dispatch real-time message to user channel
      await this.outboxService.recordEvent({
        eventType: 'notification.created',
        workspaceId: payload.workspaceId,
        actorId: payload.actorId || null,
        resourceType: 'notification',
        resourceId: notification.id,
        resourceVersion: 1,
        data: {
          recipientUserId: payload.recipientUserId,
          workspaceId: payload.workspaceId,
          notification,
        },
      });

      await this.broadcastUnreadCount(payload.recipientUserId, payload.workspaceId);
      return notification;
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const id = this.devStore.nextId('notif');
        const notification = {
          id,
          recipientUserId: payload.recipientUserId,
          organizationId: payload.organizationId || null,
          workspaceId: payload.workspaceId,
          actorId: payload.actorId || null,
          type: payload.type,
          category: payload.category,
          resourceType: payload.resourceType,
          resourceId: payload.resourceId,
          title: payload.title,
          body: payload.body,
          metadata: payload.metadata ? JSON.stringify(payload.metadata) : null,
          deduplicationKey: payload.deduplicationKey || null,
          readAt: null,
          archivedAt: null,
          createdAt: new Date().toISOString(),
        };
        this.devStore.notifications.set(id, notification);
        await this.broadcastUnreadCount(payload.recipientUserId, payload.workspaceId);
        return notification;
      }
      this.logger.error(`Failed to create notification: ${err.message}`, err.stack);
      return null;
    }
  }

  // --- Handlers for Domain Events ---

  private async handleTaskAssigned(event: DomainEvent) {
    const { assignedUserId, taskTitle, taskKey } = event.data || {};
    if (!assignedUserId) return;

    await this.createNotification({
      recipientUserId: assignedUserId,
      workspaceId: event.workspaceId,
      organizationId: event.organizationId,
      actorId: event.actorId,
      type: 'TASK_ASSIGNED',
      category: 'ASSIGNMENT',
      resourceType: 'task',
      resourceId: event.resourceId,
      title: 'Task Assigned to You',
      body: `You were assigned to ${taskKey || 'task'}: ${taskTitle || 'Untitled'}`,
      metadata: { taskKey, taskTitle },
      deduplicationKey: `${assignedUserId}:task_assigned:${event.resourceId}`,
    });
  }

  private async handleCommentCreated(event: DomainEvent) {
    const { taskId, taskTitle, commentContent, authorName } = event.data || {};
    if (!taskId) return;

    // Fetch task assignees to notify them
    try {
      const task = await this.prisma.task.findUnique({
        where: { id: taskId },
        include: { assignments: true },
      });
      if (!task) return;

      const recipients = task.assignments
        .map((a) => a.userId)
        .filter((uid) => uid !== event.actorId);

      for (const recipientId of recipients) {
        await this.createNotification({
          recipientUserId: recipientId,
          workspaceId: event.workspaceId,
          actorId: event.actorId,
          type: 'COMMENT_ADDED',
          category: 'COMMENT',
          resourceType: 'task',
          resourceId: taskId,
          title: `New comment on ${task.taskKey}`,
          body: `${authorName || 'Someone'} commented: ${commentContent?.substring(0, 80) || '...'}`,
          metadata: { taskId, taskKey: task.taskKey },
          deduplicationKey: `${recipientId}:comment:${event.resourceId}`,
        });
      }
    } catch {
      // Soft fail
    }
  }

  private async handleMentionCreated(event: DomainEvent) {
    const { mentionedUserId, taskId, taskKey, authorName } = event.data || {};
    if (!mentionedUserId) return;

    await this.createNotification({
      recipientUserId: mentionedUserId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'USER_MENTIONED',
      category: 'MENTION',
      resourceType: 'task',
      resourceId: taskId,
      title: `${authorName || 'Someone'} mentioned you`,
      body: `You were mentioned in a comment on ${taskKey || 'a task'}`,
      metadata: { taskId, taskKey },
      deduplicationKey: `${mentionedUserId}:mention:${event.resourceId}`,
    });
  }

  private async handleDepartmentMemberAdded(event: DomainEvent) {
    const { userId, departmentName } = event.data || {};
    if (!userId) return;

    await this.createNotification({
      recipientUserId: userId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'DEPARTMENT_MEMBER_ADDED',
      category: 'DEPARTMENT_UPDATE',
      resourceType: 'department',
      resourceId: event.resourceId,
      title: 'Joined Department',
      body: `You were added to the ${departmentName || 'department'} team`,
      metadata: { departmentName },
      deduplicationKey: `${userId}:dept_added:${event.resourceId}`,
    });
  }

  private async getProjectNotificationRecipients(projectId: string, excludeUserId?: string | null): Promise<string[]> {
    try {
      const members = await this.prisma.projectMember.findMany({
        where: { projectId },
        select: { userId: true },
      });
      return members
        .map((m) => m.userId)
        .filter((uid) => uid && uid !== excludeUserId);
    } catch {
      return [];
    }
  }

  private async handleProjectMemberAdded(event: DomainEvent) {
    const { projectId, projectName, targetUserId, role } = event.data || {};
    if (!targetUserId || !projectId) return;

    await this.createNotification({
      recipientUserId: targetUserId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'PROJECT_ASSIGNED',
      category: 'PROJECT_UPDATE',
      resourceType: 'project',
      resourceId: projectId,
      title: 'Added to Project',
      body: `You were added to project "${projectName || 'Project'}" as ${role || 'MEMBER'}`,
      metadata: { projectId, projectName, role },
      deduplicationKey: `${targetUserId}:project_added:${projectId}:${role || 'MEMBER'}`,
    });
  }

  private async handleProjectRoleChanged(event: DomainEvent) {
    const { projectId, projectName, targetUserId, newRole } = event.data || {};
    if (!targetUserId || !projectId) return;

    await this.createNotification({
      recipientUserId: targetUserId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'PROJECT_ROLE_CHANGED',
      category: 'PROJECT_UPDATE',
      resourceType: 'project',
      resourceId: projectId,
      title: 'Project Role Updated',
      body: `Your role in "${projectName || 'Project'}" was updated to ${newRole}`,
      metadata: { projectId, projectName, newRole },
      deduplicationKey: `${targetUserId}:project_role:${projectId}:${event.eventId}`,
    });
  }

  private async handleProjectStatusChanged(event: DomainEvent) {
    const { projectId, projectName, newStatus } = event.data || {};
    if (!projectId) return;
    const recipients = await this.getProjectNotificationRecipients(projectId, event.actorId);
    for (const recipientId of recipients) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'PROJECT_STATUS_CHANGED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: `Project Status: ${newStatus}`,
        body: `"${projectName || 'Project'}" status changed to ${newStatus}`,
        metadata: { projectId, projectName, newStatus },
        deduplicationKey: `${recipientId}:project_status:${projectId}:${event.eventId}`,
      });
    }
  }

  private async handleProjectCompleted(event: DomainEvent) {
    const { projectId, projectName } = event.data || {};
    if (!projectId) return;
    const recipients = await this.getProjectNotificationRecipients(projectId, event.actorId);
    for (const recipientId of recipients) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'PROJECT_COMPLETED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: 'Project Completed',
        body: `"${projectName || 'Project'}" has been marked as completed`,
        metadata: { projectId, projectName },
        deduplicationKey: `${recipientId}:project_completed:${projectId}`,
      });
    }
  }

  private async handleProjectAccessChanged(event: DomainEvent) {
    const { projectId, projectName, visibility } = event.data || {};
    if (!projectId) return;
    const recipients = await this.getProjectNotificationRecipients(projectId, event.actorId);
    for (const recipientId of recipients) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'PROJECT_ACCESS_CHANGED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: 'Project Visibility Updated',
        body: `"${projectName || 'Project'}" visibility is now ${visibility}`,
        metadata: { projectId, projectName, visibility },
        deduplicationKey: `${recipientId}:project_access:${projectId}:${event.eventId}`,
      });
    }
  }

  private async handleMilestoneCompleted(event: DomainEvent) {
    const { projectId, projectName, milestoneId, milestoneTitle } = event.data || {};
    if (!projectId || !milestoneId) return;
    const recipients = await this.getProjectNotificationRecipients(projectId, event.actorId);
    for (const recipientId of recipients) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'MILESTONE_COMPLETED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: 'Milestone Completed',
        body: `Milestone "${milestoneTitle || 'Milestone'}" in "${projectName || 'Project'}" was completed`,
        metadata: { projectId, milestoneId, milestoneTitle },
        deduplicationKey: `${recipientId}:milestone_completed:${milestoneId}`,
      });
    }
  }

  private async handleProjectCommentMention(event: DomainEvent) {
    const { projectId, projectName, mentionedUserId, commentId, authorName } = event.data || {};
    if (!mentionedUserId || !projectId) return;
    await this.createNotification({
      recipientUserId: mentionedUserId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'PROJECT_MENTION',
      category: 'MENTION',
      resourceType: 'project',
      resourceId: projectId,
      title: `${authorName || 'Someone'} mentioned you in ${projectName || 'a project'}`,
      body: `You were mentioned in a discussion on "${projectName || 'Project'}".`,
      metadata: { projectId, projectName, commentId },
      deduplicationKey: `${mentionedUserId}:project_mention:${commentId}`,
    });
  }

  private async handleProjectCommentCreated(event: DomainEvent) {
    const { projectId, projectName, commentId, authorName, fromClient } = event.data || {};
    if (!projectId) return;
    const recipients = await this.getProjectNotificationRecipients(projectId, event.actorId);
    for (const recipientId of recipients) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: fromClient ? 'CLIENT_COMMENT' : 'PROJECT_COMMENT',
        category: 'COMMENT',
        resourceType: 'project',
        resourceId: projectId,
        title: `${fromClient ? 'Client Comment' : 'New Project Comment'}: ${projectName || 'Project'}`,
        body: `${authorName || 'A collaborator'} posted a new comment in "${projectName || 'Project'}".`,
        metadata: { projectId, projectName, commentId },
        deduplicationKey: `${recipientId}:project_comment:${commentId}`,
      });
    }
  }

  private async handleClientInvitationAccepted(event: DomainEvent) {
    const { projectId, projectName, clientName, invitedBy } = event.data || {};
    if (!projectId) return;
    const members = await this.prisma.projectMember
      .findMany({
        where: { projectId, role: { in: ['OWNER', 'MANAGER'] } },
        select: { userId: true },
      })
      .catch(() => []);
    const recipientSet = new Set<string>(members.map((m) => m.userId));
    if (invitedBy) recipientSet.add(invitedBy);
    recipientSet.delete(event.actorId || '');

    for (const recipientId of recipientSet) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'CLIENT_INVITATION_ACCEPTED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: `Client Joined: ${clientName || 'External Client'}`,
        body: `${clientName || 'Client'} accepted the invitation and activated Portal access for "${projectName || 'Project'}".`,
        metadata: { projectId, projectName },
        deduplicationKey: `${recipientId}:client_joined:${projectId}:${event.eventId}`,
      });
    }
  }

  private async handleTaskCompleted(event: DomainEvent) {
    const { taskId, taskKey, title, assigneeIds, creatorId, ownerId } = event.data || {};
    if (!taskId) return;
    const recipientSet = new Set<string>([
      ...(Array.isArray(assigneeIds) ? assigneeIds : []),
      ...(creatorId ? [creatorId] : []),
      ...(ownerId ? [ownerId] : []),
    ]);
    recipientSet.delete(event.actorId || '');
    for (const recipientId of recipientSet) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'TASK_COMPLETED',
        category: 'TASK_UPDATE',
        resourceType: 'task',
        resourceId: taskId,
        title: `Task Completed${taskKey ? ` (${taskKey})` : ''}`,
        body: `"${title || 'Task'}" has been marked complete.`,
        metadata: { taskId, taskKey },
        deduplicationKey: `${recipientId}:task_completed:${taskId}:${event.eventId}`,
      }).catch(() => null);
    }
  }

  private async handleDependencyUnblocked(event: DomainEvent) {
    const { taskId, taskTitle, unblockedByTaskId, unblockedByTitle, assigneeIds, ownerId } =
      event.data || {};
    if (!taskId) return;
    const recipientSet = new Set<string>([
      ...(Array.isArray(assigneeIds) ? assigneeIds : []),
      ...(ownerId ? [ownerId] : []),
    ]);
    for (const recipientId of recipientSet) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'DEPENDENCY_UNBLOCKED',
        category: 'TASK_UPDATE',
        resourceType: 'task',
        resourceId: taskId,
        title: `Task Unblocked: ${taskTitle || 'Ready to Start'}`,
        body: `Prerequisite "${unblockedByTitle || 'Blocking task'}" is complete — "${taskTitle || 'Task'}" is now unblocked.`,
        metadata: { taskId, unblockedByTaskId },
        deduplicationKey: `${recipientId}:dep_unblocked:${taskId}:${unblockedByTaskId}:${event.eventId}`,
      }).catch(() => null);
    }
  }

  private async handleDependencyReblocked(event: DomainEvent) {
    const { taskId, taskTitle, blockedByTaskId, blockedByTitle, assigneeIds, ownerId } =
      event.data || {};
    if (!taskId) return;
    const recipientSet = new Set<string>([
      ...(Array.isArray(assigneeIds) ? assigneeIds : []),
      ...(ownerId ? [ownerId] : []),
    ]);
    for (const recipientId of recipientSet) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'DEPENDENCY_REBLOCKED',
        category: 'TASK_UPDATE',
        resourceType: 'task',
        resourceId: taskId,
        title: `Prerequisite Reopened: ${taskTitle || 'Blocked'}`,
        body: `Blocking task "${blockedByTitle || 'Prerequisite'}" was reopened. Review "${taskTitle || 'Task'}" before continuing.`,
        metadata: { taskId, blockedByTaskId },
        deduplicationKey: `${recipientId}:dep_reblocked:${taskId}:${blockedByTaskId}:${event.eventId}`,
      }).catch(() => null);
    }
  }

  private async handleClientApprovalDecided(event: DomainEvent) {
    const { projectId, projectName, approvalId, title, decision, clientName, requestedById } =
      event.data || {};
    if (!projectId) return;
    const members = await this.prisma.projectMember
      .findMany({
        where: { projectId, role: { in: ['OWNER', 'MANAGER'] } },
        select: { userId: true },
      })
      .catch(() => []);
    const recipientSet = new Set<string>(members.map((m) => m.userId));
    if (requestedById) recipientSet.add(requestedById);
    recipientSet.delete(event.actorId || '');

    for (const recipientId of recipientSet) {
      await this.createNotification({
        recipientUserId: recipientId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'CLIENT_APPROVAL_DECIDED',
        category: 'PROJECT_UPDATE',
        resourceType: 'project',
        resourceId: projectId,
        title: `Client ${decision}: ${title || 'Deliverable'}`,
        body: `${clientName || 'Client'} marked "${title || 'Deliverable'}" on ${projectName || 'Project'} as ${decision}.`,
        metadata: { projectId, approvalId, decision },
        deduplicationKey: `${recipientId}:client_decision:${approvalId}:${event.eventId}`,
      });
    }
  }

  private async handleClientTaskRequest(event: DomainEvent) {
    const { projectId, projectName, taskId, taskKey, taskTitle, clientName } = event.data || {};
    if (!projectId) return;
    const members = await this.prisma.projectMember
      .findMany({
        where: { projectId, role: { in: ['OWNER', 'MANAGER'] } },
        select: { userId: true },
      })
      .catch(() => []);
    for (const m of members) {
      if (m.userId === event.actorId) continue;
      await this.createNotification({
        recipientUserId: m.userId,
        workspaceId: event.workspaceId,
        actorId: event.actorId,
        type: 'CLIENT_TASK_REQUEST',
        category: 'ASSIGNMENT',
        resourceType: 'task',
        resourceId: taskId,
        title: `New Client Task Request (${taskKey || 'TASK'})`,
        body: `${clientName || 'Client'} submitted "${taskTitle || 'Request'}" on "${projectName || 'Project'}".`,
        metadata: { projectId, taskId, taskKey },
        deduplicationKey: `${m.userId}:client_task_req:${taskId}`,
      });
    }
  }

  private async handleApprovalDecided(event: DomainEvent) {
    const { requestedById, taskId, title, decision } = event.data || {};
    if (!requestedById) return;
    await this.createNotification({
      recipientUserId: requestedById,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'APPROVAL_DECIDED',
      category: 'APPROVAL',
      resourceType: taskId ? 'task' : 'approval',
      resourceId: taskId || event.resourceId,
      title: `Approval ${decision || 'Updated'}: ${title || 'Request'}`,
      body: `Your submission was marked as ${decision || 'reviewed'}.`,
      metadata: { approvalId: event.resourceId, taskId, decision },
      deduplicationKey: `${requestedById}:approval_decided:${event.resourceId}:${event.eventId}`,
    });
  }

  private async handleLeaveDecided(event: DomainEvent) {
    const { userId: targetUserId, decision, leaveType } = event.data || {};
    if (!targetUserId) return;
    await this.createNotification({
      recipientUserId: targetUserId,
      workspaceId: event.workspaceId,
      actorId: event.actorId,
      type: 'LEAVE_DECIDED',
      category: 'HR',
      resourceType: 'leave',
      resourceId: event.resourceId,
      title: `Leave Request ${decision || 'Reviewed'}`,
      body: `Your ${leaveType || 'leave'} application was ${String(decision || 'reviewed').toLowerCase()}.`,
      metadata: { leaveId: event.resourceId, decision },
      deduplicationKey: `${targetUserId}:leave_decided:${event.resourceId}:${event.eventId}`,
    });
  }

  private async broadcastUnreadCount(userId: string, workspaceId?: string) {
    const [{ unreadCount }, byWs] = await Promise.all([
      this.getUnreadCount(userId),
      this.getUnreadCountsByWorkspace(userId),
    ]);
    await this.outboxService.recordEvent({
      eventType: 'notification.unread_count.changed',
      workspaceId: workspaceId || 'global',
      resourceType: 'notification',
      resourceId: userId,
      resourceVersion: 1,
      data: {
        recipientUserId: userId,
        workspaceId: workspaceId || null,
        unreadCount,
        workspaceUnreadCount: workspaceId ? byWs.byWorkspace[workspaceId] ?? 0 : unreadCount,
        byWorkspace: byWs.byWorkspace,
      },
    });
  }
}
