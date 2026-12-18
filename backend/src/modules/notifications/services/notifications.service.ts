import {
  Injectable,
  Logger,
  BadRequestException,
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
import {
  NotificationQueryDto,
  SnoozeNotificationDto,
  UpdateNotificationPreferencesDto,
  UpdateQuietHoursDto,
  RegisterPushSubscriptionDto,
  UpdateConsentDto,
} from '../dto/notification.dto';
import { NotificationPolicyService } from './notification-policy.service';
import { NotificationDeviceService } from './notification-device.service';
import { NotificationRecipientService } from './notification-recipient.service';
import { normalizeNotificationEventKey } from '../constants/notification-event-registry';
import { v4 as uuidv4 } from 'uuid';
import { assertPublicDestination, NetGuardError } from '../../integrations-hub/core/net-guard';

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly outboxService: OutboxService,
    @Optional() private readonly authz?: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly policy?: NotificationPolicyService,
    @Optional() private readonly deviceService?: NotificationDeviceService,
    @Optional() private readonly recipients?: NotificationRecipientService,
  ) { }

  private async verifyWorkspaceAccess(userId: string, workspaceId?: string) {
    if (!workspaceId || !this.authz) return;
    await this.authz.assertPermission(userId, PermissionKey.WORKSPACE_READ, { workspaceId });
  }

  onModuleInit() {
    // Domain outbox -> centralized multi-channel notification dispatch is handled by NotificationEngineService.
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
    const includeArchived =
      dto.isArchived === true ? true : dto.includeArchived === true;

    const where: any = {
      recipientUserId: userId,
      AND: [
        {
          OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
        },
      ],
    };

    if (dto.category) where.category = dto.category;
    if (dto.priority) where.priority = dto.priority;
    if (dto.workspaceId) where.workspaceId = dto.workspaceId;
    if (dto.module === 'HRMS') {
      // HRMS notices are registered under People & departments; this view picks them by event key.
      where.AND.push({ OR: [{ eventKey: { startsWith: 'hrms.' } }, { eventKey: { startsWith: 'leave.' } }] });
    } else if (dto.module) {
      where.sourceModule = dto.module;
    }
    if (dto.resourceType) where.resourceType = dto.resourceType.toUpperCase();
    switch (dto.view) {
      case 'unread':
        where.readAt = null;
        break;
      case 'mentions':
        where.AND.push({ OR: [{ category: 'MENTION' }, { eventKey: { endsWith: '.mentioned' } }] });
        break;
      case 'important':
        where.AND.push({ OR: [{ priority: { in: ['HIGH', 'URGENT'] } }, { isMandatory: true }] });
        break;
      case 'needs_ack':
        where.requiresAck = true;
        where.acknowledgedAt = null;
        break;
      default:
        break;
    }

    if (dto.unreadOnly) {
      where.readAt = null;
    } else if (dto.isRead !== undefined) {
      where.readAt = dto.isRead ? { not: null } : null;
    }

    if (dto.isArchived === true) {
      where.archivedAt = { not: null };
    } else if (!includeArchived) {
      where.archivedAt = null;
    }

    if (dto.search?.trim()) {
      const q = dto.search.trim();
      where.AND.push({
        OR: [
          { title: { contains: q, mode: 'insensitive' } },
          { body: { contains: q, mode: 'insensitive' } },
        ],
      });
    }

    try {
      if (this.recipients) {
        // Stream across cursor batches so authorization filtering computes exact totals and arbitrary deep pages without capping at 500.
        const batchSize = 500;
        let cursorId: string | null = null;
        let totalAuthorized = 0;
        const pageItems: any[] = [];
        const seenIds = new Set<string>();

        while (true) {
          const batch: any[] = await this.prisma.notification.findMany({
            where,
            include: {
              actor: {
                select: { id: true, displayName: true, avatarUrl: true, phoneNumber: true },
              },
            },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: batchSize,
            ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
          });
          if (!batch.length) break;

          const fresh = batch.filter((n) => {
            if (seenIds.has(n.id)) return false;
            seenIds.add(n.id);
            return true;
          });
          if (!fresh.length) break;

          const authorizedBatch = await this.recipients.filterAuthorizedNotifications(userId, fresh);
          for (const item of authorizedBatch) {
            if (totalAuthorized >= offset && pageItems.length < limit) {
              pageItems.push(item);
            }
            totalAuthorized++;
          }

          if (batch.length < batchSize) break;
          cursorId = batch[batch.length - 1].id;
        }

        return {
          data: pageItems,
          meta: { total: totalAuthorized, limit, offset },
        };
      }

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
        meta: { total, limit, offset },
      };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const list = Array.from(this.devStore.notifications.values())
          .filter(
            (n) =>
              n.recipientUserId === userId &&
              (!dto.workspaceId || n.workspaceId === dto.workspaceId) &&
              (!dto.category || n.category === dto.category) &&
              (includeArchived || !n.archivedAt) &&
              (!dto.unreadOnly || !n.readAt) &&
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
  ): Promise<{ unreadCount: number }> {
    if (workspaceId) {
      await this.verifyWorkspaceAccess(userId, workspaceId);
    }
    try {
      const now = new Date();
      const baseWhere = {
        recipientUserId: userId,
        ...(workspaceId ? { workspaceId } : {}),
        readAt: null,
        archivedAt: null,
        OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
      };
      if (this.recipients) {
        const authorized = await this.collectAuthorizedUnreadRows(userId, baseWhere);
        return { unreadCount: authorized.length };
      }
      const count = await this.prisma.notification.count({
        where: baseWhere,
      });
      return { unreadCount: count };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const count = Array.from(this.devStore.notifications.values()).filter(
          (n) =>
            n.recipientUserId === userId &&
            (!workspaceId || n.workspaceId === workspaceId) &&
            !n.readAt &&
            !n.archivedAt,
        ).length;
        return { unreadCount: count };
      }
      throw err;
    }
  }

  /** Scans all unread notifications in batches so authorization filtering never silently truncates counts at 500. */
  private async collectAuthorizedUnreadRows(userId: string, baseWhere: any): Promise<any[]> {
    const batchSize = 500;
    let cursorId: string | null = null;
    const seenIds = new Set<string>();
    const authorizedAll: any[] = [];

    while (true) {
      const batch: any[] = await this.prisma.notification.findMany({
        where: baseWhere,
        select: {
          id: true,
          workspaceId: true,
          resourceType: true,
          resourceId: true,
          eventKey: true,
          type: true,
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: batchSize,
        ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      });
      if (!batch.length) break;

      const fresh = batch.filter((r) => {
        if (seenIds.has(r.id)) return false;
        seenIds.add(r.id);
        return true;
      });
      if (!fresh.length) break;

      const authBatch = await this.recipients!.filterAuthorizedNotifications(userId, fresh);
      authorizedAll.push(...authBatch);

      if (batch.length < batchSize) break;
      cursorId = batch[batch.length - 1].id;
    }

    return authorizedAll;
  }

  /**
   * Returns unread notification count broken down per active workspace.
   */
  async getUnreadCountsByWorkspace(userId: string): Promise<{
    total: number;
    byWorkspace: Record<string, number>;
  }> {
    try {
      if (this.recipients) {
        const now = new Date();
        const authorized = await this.collectAuthorizedUnreadRows(userId, {
          recipientUserId: userId,
          readAt: null,
          archivedAt: null,
          OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
        });
        const byWorkspace: Record<string, number> = {};
        for (const row of authorized) {
          byWorkspace[row.workspaceId] = (byWorkspace[row.workspaceId] || 0) + 1;
        }
        return { total: authorized.length, byWorkspace };
      }

      if (typeof (this.prisma.notification as any)?.groupBy !== 'function') {
        const { unreadCount } = await this.getUnreadCount(userId);
        return { total: unreadCount, byWorkspace: {} };
      }
      const now = new Date();
      const groups = await this.prisma.notification.groupBy({
        by: ['workspaceId'],
        where: {
          recipientUserId: userId,
          readAt: null,
          archivedAt: null,
          OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
        },
        _count: { _all: true },
      });
      const byWorkspace: Record<string, number> = {};
      let total = 0;
      for (const row of groups) {
        const c = row._count._all;
        byWorkspace[row.workspaceId] = c;
        total += c;
      }
      return { total, byWorkspace };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        const byWorkspace: Record<string, number> = {};
        let total = 0;
        for (const n of this.devStore.notifications.values()) {
          if (n.recipientUserId === userId && !n.readAt && !n.archivedAt) {
            byWorkspace[n.workspaceId] = (byWorkspace[n.workspaceId] || 0) + 1;
            total++;
          }
        }
        return { total, byWorkspace };
      }
      throw err;
    }
  }

  async openNotification(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    if (this.recipients) {
      const access = await this.recipients.canUserAccessNotificationTarget({
        userId,
        workspaceId: notif.workspaceId,
        resourceType: notif.resourceType,
        resourceId: notif.resourceId,
        eventKey: notif.eventKey || notif.type,
        forInboxRead: true,
      });
      if (!access.allowed) {
        throw new ForbiddenException({
          code: 'NOTIFICATION_TARGET_ACCESS_DENIED',
          message: 'You no longer have access to the referenced resource.',
        });
      }
    } else if (notif.workspaceId) {
      await this.verifyWorkspaceAccess(userId, notif.workspaceId);
    }

    return {
      ...notif,
      deepLink: notif.deepLink || '/notifications',
    };
  }

  async markAsRead(userId: string, notificationId: string) {
    try {
      const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
      if (!notif || notif.recipientUserId !== userId) {
        throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
      }
      const now = new Date();
      const updated = await this.prisma.notification.update({
        where: { id: notificationId },
        data: { readAt: now },
      });
      await (this.prisma as any).notificationDelivery
        ?.updateMany?.({
          where: { notificationId, status: { in: ['SENT', 'DELIVERED'] } },
          data: { status: 'READ', readAt: now },
        })
        ?.catch?.(() => null);
      await this.broadcastNotificationSync(userId, updated.workspaceId || undefined, 'notification.read', {
        notificationId: updated.id,
        readAt: now.toISOString(),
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
   * Engine V2 acknowledgement: the recipient confirms they have seen and
   * understood a notification that asked for it. Also marks it read and
   * syncs every signed-in device.
   */
  async acknowledge(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    if (notif.acknowledgedAt) return notif;
    const now = new Date();
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { acknowledgedAt: now, readAt: notif.readAt ?? now },
    });
    await (this.prisma as any).notificationDelivery
      ?.updateMany?.({
        where: { notificationId, status: { in: ['SENT', 'DELIVERED', 'ACCEPTED'] } },
        data: { status: 'READ', readAt: now },
      })
      ?.catch?.(() => null);
    await this.broadcastNotificationSync(userId, updated.workspaceId || undefined, 'notification.updated', {
      notificationId: updated.id,
      acknowledgedAt: now.toISOString(),
      readAt: (updated.readAt || now).toISOString(),
    });
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async listMutes(userId: string, workspaceId?: string) {
    const now = new Date();
    const mutes = await this.prisma.notificationMute.findMany({
      where: {
        userId,
        ...(workspaceId ? { workspaceId } : {}),
        OR: [{ mutedUntil: null }, { mutedUntil: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    // Name each item, but only while the person can still open it.
    return Promise.all(mutes.map(async (m) => ({ ...m, label: await this.muteLabel(userId, m) })));
  }

  private async muteLabel(
    userId: string,
    m: { workspaceId: string; resourceType: string; resourceId: string },
  ): Promise<string | null> {
    if (this.recipients) {
      const access = await this.recipients
        .canUserAccessNotificationTarget({
          userId,
          workspaceId: m.workspaceId,
          resourceType: m.resourceType,
          resourceId: m.resourceId,
          forInboxRead: true,
        })
        .catch(() => ({ allowed: false }));
      if (!access.allowed) return null;
    }
    const where = { id: m.resourceId, workspaceId: m.workspaceId };
    const row: { name?: string | null; title?: string | null; taskKey?: string | null } | null =
      m.resourceType === 'TASK'
        ? await this.prisma.task.findFirst({ where, select: { title: true, taskKey: true } })
        : m.resourceType === 'PROJECT'
          ? await this.prisma.project.findFirst({ where, select: { name: true } })
          : m.resourceType === 'DEPARTMENT'
            ? await this.prisma.department.findFirst({ where, select: { name: true } })
            : m.resourceType === 'IDEA'
              ? await this.prisma.workspaceIdea.findFirst({ where, select: { title: true } })
              : m.resourceType === 'APPROVAL'
                ? await this.prisma.approvalRequest.findFirst({ where, select: { title: true } }).catch(() => null)
                : null;
    if (!row) return null;
    const name = row.title || row.name || null;
    return name && row.taskKey ? `${row.taskKey} ${name}` : name;
  }

  /** Mutes optional notifications about one item the person can see. Mandatory ones still arrive. */
  async muteResource(userId: string, dto: { workspaceId: string; resourceType: string; resourceId: string; mutedUntil?: string }) {
    await this.verifyWorkspaceAccess(userId, dto.workspaceId);
    const resourceType = dto.resourceType.toUpperCase();
    if (this.recipients) {
      const access = await this.recipients.canUserAccessNotificationTarget({
        userId,
        workspaceId: dto.workspaceId,
        resourceType,
        resourceId: dto.resourceId,
        forInboxRead: true,
      });
      if (!access.allowed) {
        throw new NotFoundException({ code: 'RESOURCE_NOT_FOUND', message: 'That item was not found.' });
      }
    }
    let mutedUntil: Date | null = null;
    if (dto.mutedUntil) {
      mutedUntil = new Date(dto.mutedUntil);
      if (Number.isNaN(mutedUntil.getTime()) || mutedUntil.getTime() <= Date.now()) {
        throw new BadRequestException({ code: 'INVALID_MUTE_END', message: 'The mute must end in the future.' });
      }
    }
    return this.prisma.notificationMute.upsert({
      where: {
        userId_workspaceId_resourceType_resourceId: {
          userId,
          workspaceId: dto.workspaceId,
          resourceType,
          resourceId: dto.resourceId,
        },
      },
      update: { mutedUntil },
      create: { userId, workspaceId: dto.workspaceId, resourceType, resourceId: dto.resourceId, mutedUntil },
    });
  }

  async unmuteResource(userId: string, muteId: string) {
    const res = await this.prisma.notificationMute.deleteMany({ where: { id: muteId, userId } });
    if (res.count === 0) {
      throw new NotFoundException({ code: 'MUTE_NOT_FOUND', message: 'Mute not found.' });
    }
    return { removed: true };
  }

  async markAsUnread(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { readAt: null },
    });
    await this.broadcastNotificationSync(userId, updated.workspaceId || undefined, 'notification.updated', {
      notificationId: updated.id,
      readAt: null,
    });
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async markAllAsRead(userId: string, workspaceId?: string) {
    if (workspaceId) {
      await this.verifyWorkspaceAccess(userId, workspaceId);
    }
    const where: any = { recipientUserId: userId, readAt: null, archivedAt: null };
    if (workspaceId) where.workspaceId = workspaceId;

    try {
      const result = await this.prisma.notification.updateMany({
        where,
        data: { readAt: new Date() },
      });
      await this.broadcastNotificationSync(userId, workspaceId, 'notification.read', {
        all: true,
        workspaceId: workspaceId || null,
      });
      await this.broadcastUnreadCount(userId, workspaceId);
      return { success: true, count: result.count };
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        let count = 0;
        const nowIso = new Date().toISOString();
        for (const n of this.devStore.notifications.values()) {
          if (n.recipientUserId === userId && !n.readAt && !n.archivedAt && (!workspaceId || n.workspaceId === workspaceId)) {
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

  async archiveNotification(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { archivedAt: new Date() },
    });
    await this.broadcastNotificationSync(userId, updated.workspaceId || undefined, 'notification.updated', {
      notificationId: updated.id,
      archivedAt: updated.archivedAt,
    });
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async restoreNotification(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { archivedAt: null },
    });
    await this.broadcastNotificationSync(userId, updated.workspaceId || undefined, 'notification.updated', {
      notificationId: updated.id,
      archivedAt: null,
    });
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async snoozeNotification(userId: string, notificationId: string, dto: SnoozeNotificationDto) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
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
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async cancelSnooze(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findUnique({ where: { id: notificationId } });
    if (!notif || notif.recipientUserId !== userId) {
      throw new NotFoundException({ code: 'NOTIFICATION_NOT_FOUND', message: 'Notification not found.' });
    }
    const updated = await this.prisma.notification.update({
      where: { id: notificationId },
      data: { snoozedUntil: null },
    });
    await this.broadcastUnreadCount(userId, updated.workspaceId || undefined);
    return updated;
  }

  async getPreferences(userId: string, workspaceId?: string) {
    if (this.policy) {
      return this.policy.getUserPreferenceMatrix(userId, workspaceId);
    }
    const items = await this.prisma.notificationPreference.findMany({
      where: { userId, ...(workspaceId !== undefined ? { workspaceId } : {}) },
    });
    return { preferences: items };
  }

  async updatePreferences(userId: string, dto: UpdateNotificationPreferencesDto) {
    if (this.policy) {
      const updates =
        dto.preferences && dto.preferences.length > 0
          ? dto.preferences.map((p) => ({
            workspaceId: p.workspaceId ?? dto.workspaceId ?? null,
            channel: (p.channel || 'IN_APP') as any,
            category: p.category,
            eventKey: p.eventKey || '*',
            enabled: p.enabled,
            deliveryFrequency: p.deliveryFrequency,
            soundEnabled: p.soundEnabled,
          }))
          : dto.category && dto.enabled !== undefined
            ? [
              {
                workspaceId: dto.workspaceId ?? null,
                channel: (dto.channel || 'IN_APP') as any,
                category: dto.category,
                eventKey: dto.eventKey || '*',
                enabled: dto.enabled,
                deliveryFrequency: dto.deliveryFrequency,
                soundEnabled: dto.soundEnabled,
              },
            ]
            : [];

      return this.policy.updateUserPreferences(userId, updates);
    }

    const channel = dto.channel || 'IN_APP';
    return this.prisma.notificationPreference.upsert({
      where: {
        userId_workspaceId_channel_category: {
          userId,
          workspaceId: (dto.workspaceId || null) as any,
          channel,
          category: dto.category || 'TASK_UPDATE',
        },
      },
      update: { enabled: dto.enabled ?? true },
      create: {
        userId,
        workspaceId: dto.workspaceId || null,
        channel,
        category: dto.category || 'TASK_UPDATE',
        enabled: dto.enabled ?? true,
      },
    });
  }

  async getQuietHours(userId: string) {
    if (this.policy) return this.policy.getQuietHours(userId);
    let quietHours = await this.prisma.notificationQuietHours.findUnique({ where: { userId } });
    if (!quietHours) {
      quietHours = await this.prisma.notificationQuietHours.create({
        data: { userId, enabled: false, startTime: '22:00', endTime: '08:00', daysOfWeek: '1,2,3,4,5', timezone: 'UTC' },
      });
    }
    return quietHours;
  }

  async updateQuietHours(userId: string, dto: UpdateQuietHoursDto) {
    if (this.policy) return this.policy.updateQuietHours(userId, dto);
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

  async listConsents(userId: string, workspaceId?: string) {
    if (this.policy) return this.policy.listConsents(userId, workspaceId);
    return [];
  }

  async updateConsent(userId: string, dto: UpdateConsentDto, ipAddress?: string) {
    if (this.policy) {
      return this.policy.updateConsent(userId, dto, { userId, ipAddress });
    }
    return null;
  }

  async registerPushSubscription(userId: string, dto: RegisterPushSubscriptionDto) {
    if (!dto.platform || dto.platform === 'WEB') {
      try {
        await assertPublicDestination(dto.endpoint);
      } catch (err) {
        throw new BadRequestException({
          code: err instanceof NetGuardError ? err.code : 'INVALID_PUSH_ENDPOINT',
          message:
            err instanceof Error
              ? err.message
              : 'Push subscription endpoint must be a valid public HTTPS URL.',
        });
      }
    }
    if (this.deviceService) {
      await this.deviceService.registerDevice(userId, {
        platform: (dto.platform as any) || 'WEB',
        providerType: dto.platform === 'ANDROID' ? 'FCM' : dto.platform === 'IOS' ? 'APNS' : 'WEB_PUSH',
        token: dto.endpoint,
        endpoint: dto.endpoint,
        p256dh: dto.p256dh,
        authSecret: dto.auth,
      });
    }
    return this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      update: { userId, auth: dto.auth, p256dh: dto.p256dh, platform: dto.platform || 'WEB', status: 'ACTIVE' },
      create: { userId, endpoint: dto.endpoint, auth: dto.auth, p256dh: dto.p256dh, platform: dto.platform || 'WEB', status: 'ACTIVE' },
    });
  }

  async getPushSubscriptions(userId: string) {
    return this.prisma.pushSubscription.findMany({ where: { userId, status: 'ACTIVE' } });
  }

  async deletePushSubscription(userId: string, subscriptionId: string) {
    const sub = await this.prisma.pushSubscription.findUnique({ where: { id: subscriptionId } });
    if (!sub || sub.userId !== userId) {
      throw new NotFoundException({ code: 'PUSH_SUBSCRIPTION_NOT_FOUND', message: 'Subscription not found' });
    }
    await this.prisma.pushSubscription.delete({ where: { id: subscriptionId } });
    await this.prisma.notificationDeviceToken
      .updateMany({ where: { userId, endpoint: sub.endpoint }, data: { status: 'REVOKED' } })
      .catch(() => null);
    return { success: true };
  }

  /**
   * Direct compatibility entry point for internal callers creating an In-App notification.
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
    priority?: string;
    deepLink?: string;
    eventKey?: string;
    sourceModule?: string;
  }) {
    if (payload.actorId && payload.actorId === payload.recipientUserId) {
      return null;
    }

    const canonicalEventKey = payload.eventKey ? normalizeNotificationEventKey(payload.eventKey) : undefined;
    if (this.recipients) {
      const access = await this.recipients
        .canUserAccessNotificationTarget({
          userId: payload.recipientUserId,
          workspaceId: payload.workspaceId,
          resourceType: payload.resourceType,
          resourceId: payload.resourceId,
          eventKey: canonicalEventKey || payload.type,
        })
        .catch(() => ({ allowed: true, isPrivateResource: false }));
      if (!access.allowed) {
        return null;
      }
    }

    if (this.policy && canonicalEventKey) {
      const check = await this.policy
        .evaluateDeliveryPolicy({
          workspaceId: payload.workspaceId,
          userId: payload.recipientUserId,
          eventKey: canonicalEventKey,
        })
        .catch(() => null);
      if (check && (!check.eventEnabled || !check.allowedChannels.includes('IN_APP'))) {
        return null;
      }
    } else {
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
      const pref = prefs.find((p) => p.workspaceId === payload.workspaceId) || prefs.find((p) => p.workspaceId === null);
      if (pref && !pref.enabled) return null;
    }

    if (payload.deduplicationKey) {
      const existing = await this.prisma.notification
        .findUnique({ where: { deduplicationKey: payload.deduplicationKey } })
        .catch(() => null);
      if (existing) return existing;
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
          eventKey: canonicalEventKey || null,
          sourceModule: payload.sourceModule || null,
          deepLink: payload.deepLink || payload.metadata?.deepLink || null,
          priority: payload.priority || 'MEDIUM',
          resourceType: payload.resourceType,
          resourceId: payload.resourceId,
          title: payload.title,
          body: payload.body,
          metadata: payload.metadata ? JSON.stringify(payload.metadata) : null,
          deduplicationKey: payload.deduplicationKey || null,
        },
        include: {
          actor: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });

      const idempKey = `direct:${notification.id}`;
      await (this.prisma as any).notificationDelivery
        ?.create?.({
          data: {
            notificationId: notification.id,
            workspaceId: payload.workspaceId,
            userId: payload.recipientUserId,
            eventKey: payload.eventKey || payload.type.toLowerCase(),
            idempotencyKey: idempKey,
            channel: 'IN_APP',
            providerKey: 'PLATFORM_IN_APP',
            resourceType: payload.resourceType,
            resourceId: payload.resourceId,
            recipientMasked: 'in-app-inbox',
            subject: payload.title,
            payloadJson: JSON.stringify({ title: payload.title, body: payload.body }),
            priority: payload.priority || 'MEDIUM',
            status: 'DELIVERED',
            sentAt: new Date(),
            deliveredAt: new Date(),
          },
        })
        ?.catch?.(() => null);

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

  private async broadcastNotificationSync(
    userId: string,
    workspaceId: string | undefined,
    eventType: 'notification.read' | 'notification.updated',
    extra: Record<string, any>,
  ) {
    await this.outboxService
      .recordEvent({
        eventType,
        workspaceId: workspaceId || 'global',
        resourceType: 'notification',
        resourceId: extra.notificationId || userId,
        resourceVersion: 1,
        data: {
          recipientUserId: userId,
          workspaceId: workspaceId || null,
          ...extra,
        },
      })
      .catch(() => null);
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
