import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { SubscriptionService } from '../../src/modules/realtime/services/subscription.service';
import { NotificationsService } from '../../src/modules/notifications/services/notifications.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { UnauthorizedException, ForbiddenException, NotFoundException } from '@nestjs/common';

describe('Realtime & Notifications Unit Tests', () => {
  describe('OutboxService', () => {
    let outboxService: OutboxService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        outboxEvent: {
          create: jest.fn().mockImplementation(({ data }) => Promise.resolve(data)),
          findMany: jest.fn().mockResolvedValue([]),
          update: jest.fn().mockResolvedValue({}),
        },
      };
      outboxService = new OutboxService(prisma as unknown as PrismaService);
    });

    afterEach(() => {
      outboxService.onModuleDestroy();
    });

    it('should record an event into the outbox table', async () => {
      const event = await outboxService.recordEvent({
        eventType: 'task.created',
        workspaceId: 'ws-123',
        resourceType: 'task',
        resourceId: 'task-456',
        resourceVersion: 1,
        data: { title: 'New Task' },
      });

      expect(event).toBeDefined();
      expect(event.eventType).toBe('task.created');
      expect(event.workspaceId).toBe('ws-123');
      expect(event.resourceType).toBe('task');
      expect(prisma.outboxEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          id: event.eventId,
          eventType: 'task.created',
          workspaceId: 'ws-123',
          aggregateType: 'TASK',
          aggregateId: 'task-456',
          status: 'PENDING',
        }),
      });
      expect(prisma.outboxEvent.update).toHaveBeenCalledWith({
        where: { id: event.eventId },
        data: expect.objectContaining({ status: 'PUBLISHED' }),
      });

      const txCreate = jest.fn().mockImplementation(({ data }) => Promise.resolve(data));
      await outboxService.recordEvent(
        {
          eventType: 'task.updated',
          workspaceId: 'ws-123',
          resourceType: 'task',
          resourceId: 'task-456',
          resourceVersion: 2,
          data: { title: 'Updated Task' },
        },
        { outboxEvent: { create: txCreate } } as any,
      );
      expect(txCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          eventType: 'task.updated',
          status: 'PENDING',
        }),
      });
    });

    it('should allow in-memory subscribers to receive dispatched events', async () => {
      const handler = jest.fn();
      outboxService.subscribe('task.created', handler);

      const mockEvent = {
        eventId: 'evt-1',
        eventType: 'task.created',
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        workspaceId: 'ws-123',
        resourceType: 'task',
        resourceId: 'task-456',
        resourceVersion: 1,
        data: { title: 'Test Task' },
      };

      await (outboxService as any).dispatchToHandlers(mockEvent);
      expect(handler).toHaveBeenCalledWith(mockEvent);
    });

    it('serializes concurrent processPendingEvents callers so later callers wait for in-flight dispatch', async () => {
      let releaseHandler!: () => void;
      const gate = new Promise<void>((r) => { releaseHandler = r; });
      let handled = false;

      prisma.outboxEvent.findMany
        .mockResolvedValueOnce([
          {
            id: 'evt-race-1',
            attempts: 0,
            payload: JSON.stringify({
              eventId: 'evt-race-1',
              eventType: 'approval.requested',
              eventVersion: 1,
              occurredAt: new Date().toISOString(),
              workspaceId: 'ws-1',
              resourceType: 'approval_request',
              resourceId: 'req-1',
              resourceVersion: 1,
              data: {},
            }),
          },
        ])
        .mockResolvedValue([]);

      outboxService.subscribe('approval.requested', async () => {
        await gate;
        handled = true;
      });

      const first = outboxService.processPendingEvents();
      await new Promise((r) => setTimeout(r, 15));
      const second = outboxService.processPendingEvents();

      let secondSettled = false;
      void second.then(() => { secondSettled = true; });
      await new Promise((r) => setTimeout(r, 15));
      expect(secondSettled).toBe(false);

      releaseHandler();
      await expect(first).resolves.toBe(1);
      await expect(second).resolves.toBe(0);
      expect(handled).toBe(true);
    });
  });

  describe('SubscriptionService', () => {
    let subscriptionService: SubscriptionService;
    let prisma: any;

    beforeEach(() => {
      prisma = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-100',
            ownerId: 'owner-1',
            type: 'ORGANIZATION',
            status: 'ACTIVE',
            deletedAt: null,
          }),
        },
        workspaceMembership: {
          findUnique: jest.fn(),
        },
        project: {
          findUnique: jest.fn(),
        },
        task: {
          findUnique: jest.fn(),
        },
        departmentMember: {
          findFirst: jest.fn(),
        },
      };
      subscriptionService = new SubscriptionService(prisma as unknown as PrismaService);
    });

    it('should authorize user to subscribe to their personal channel', async () => {
      await expect(
        subscriptionService.authorizeSubscription('user-1', 'user:user-1')
      ).resolves.toBe(true);
    });

    it('should reject subscription to another user channel', async () => {
      await expect(
        subscriptionService.authorizeSubscription('user-1', 'user:user-2')
      ).rejects.toThrow(ForbiddenException);
    });

    it('should authorize workspace subscription if user is a member', async () => {
      prisma.workspaceMembership.findUnique.mockResolvedValue({
        id: 'mem-1',
        status: 'ACTIVE',
      });

      await expect(
        subscriptionService.authorizeSubscription('user-1', 'workspace:ws-100')
      ).resolves.toBe(true);
    });

    it('should deny workspace subscription if user is not a member', async () => {
      prisma.workspaceMembership.findUnique.mockResolvedValue(null);

      await expect(
        subscriptionService.authorizeSubscription('user-1', 'workspace:ws-100')
      ).rejects.toThrow(ForbiddenException);
    });

    it('should reject invalid channel formatting', async () => {
      await expect(
        subscriptionService.authorizeSubscription('user-1', 'invalid-channel-format')
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('NotificationsService', () => {
    let notificationsService: NotificationsService;
    let prisma: any;
    let outboxService: any;

    beforeEach(() => {
      prisma = {
        notification: {
          findMany: jest.fn(),
          count: jest.fn(),
          findFirst: jest.fn(),
          findUnique: jest.fn(),
          create: jest.fn(),
          update: jest.fn(),
          updateMany: jest.fn(),
        },
        notificationPreference: {
          findMany: jest.fn().mockResolvedValue([]),
          upsert: jest.fn(),
        },
        notificationQuietHours: {
          findUnique: jest.fn().mockResolvedValue(null),
          upsert: jest.fn(),
        },
      };
      outboxService = {
        recordEvent: jest.fn().mockResolvedValue({}),
        subscribe: jest.fn(),
      };

      notificationsService = new NotificationsService(
        prisma as unknown as PrismaService,
        outboxService as unknown as OutboxService,
      );
    });

    it('should return unread count correctly', async () => {
      prisma.notification.count.mockResolvedValue(4);

      const result = await notificationsService.getUnreadCount('user-1');
      expect(result).toEqual({ unreadCount: 4 });
      expect(prisma.notification.count).toHaveBeenCalledWith({
        where: {
          recipientUserId: 'user-1',
          readAt: null,
          archivedAt: null,
          OR: [
            { snoozedUntil: null },
            { snoozedUntil: { lte: expect.any(Date) } },
          ],
        },
      });
    });

    it('should mark a notification as read and broadcast updated count', async () => {
      prisma.notification.findUnique.mockResolvedValue({
        id: 'notif-1',
        recipientUserId: 'user-1',
        readAt: null,
      });
      prisma.notification.update.mockResolvedValue({
        id: 'notif-1',
        recipientUserId: 'user-1',
        readAt: new Date(),
      });
      prisma.notification.count.mockResolvedValue(2);

      const result = await notificationsService.markAsRead('user-1', 'notif-1');
      expect(result).toBeDefined();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-1' },
        data: { readAt: expect.any(Date) },
      });
      expect(outboxService.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'notification.unread_count.changed',
          data: expect.objectContaining({ recipientUserId: 'user-1', unreadCount: 2 }),
        })
      );
    });

    it('should throw NotFoundException if notification does not belong to user', async () => {
      prisma.notification.findUnique.mockResolvedValue(null);

      await expect(
        notificationsService.markAsRead('user-1', 'notif-999')
      ).rejects.toThrow(NotFoundException);
    });

    it('should allow snoozing a notification until future date', async () => {
      prisma.notification.findUnique.mockResolvedValue({
        id: 'notif-1',
        recipientUserId: 'user-1',
      });
      prisma.notification.update.mockResolvedValue({
        id: 'notif-1',
        snoozedUntil: new Date(),
      });
      prisma.notification.count.mockResolvedValue(1);

      const futureDate = new Date(Date.now() + 3600000).toISOString();
      const res = await notificationsService.snoozeNotification('user-1', 'notif-1', {
        snoozedUntil: futureDate,
      });

      expect(res).toBeDefined();
      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-1' },
        data: { snoozedUntil: new Date(futureDate) },
      });
    });
  });
});
