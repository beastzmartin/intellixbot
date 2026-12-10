import { ForbiddenException } from '@nestjs/common';
import {
  CORE_NOTIFICATION_EVENTS,
  getEquivalentNotificationEventKeys,
  normalizeNotificationEventKey,
  resolveApprovalOutcomeEventKey,
} from '../../src/modules/notifications/constants/notification-event-registry';
import { NotificationRegistryService } from '../../src/modules/notifications/services/notification-registry.service';
import { NotificationRecipientService, parseScopedAllowlist } from '../../src/modules/notifications/services/notification-recipient.service';
import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { NotificationsService } from '../../src/modules/notifications/services/notifications.service';
import { NotificationRuleService } from '../../src/modules/notifications/services/notification-rule.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { PrismaService } from '../../src/core/database/prisma.service';

describe('Prompt 3: Notification Event Aliases, Privacy Intersections, & Outbox Durability', () => {
  describe('Canonical Event Key Aliases & Registry', () => {
    it('normalizes all 13 Audit-05 mismatches cleanly and preserves legitimate underscored canonical keys', () => {
      expect(normalizeNotificationEventKey('task.status_changed')).toBe('task.status.changed');
      expect(normalizeNotificationEventKey('task.comment_added')).toBe('task.comment.added');
      expect(normalizeNotificationEventKey('task.user_mentioned')).toBe('task.user.mentioned');
      expect(normalizeNotificationEventKey('task.priority_changed')).toBe('task.priority.changed');
      expect(normalizeNotificationEventKey('task.due_date_changed')).toBe('task.due_date.changed');
      expect(normalizeNotificationEventKey('task.checklist_completed')).toBe('task.checklist.completed');
      expect(normalizeNotificationEventKey('department.member_added')).toBe('department.member.added');
      expect(normalizeNotificationEventKey('project.member_added')).toBe('project.member.added');
      expect(normalizeNotificationEventKey('project.status_changed')).toBe('project.status.changed');
      expect(normalizeNotificationEventKey('project.deadline_approaching')).toBe('project.deadline.approaching');
      expect(normalizeNotificationEventKey('project.milestone_completed')).toBe('milestone.completed');
      expect(normalizeNotificationEventKey('project.milestone_overdue')).toBe('milestone.overdue');
      expect(normalizeNotificationEventKey('workspace.ownership_transferred')).toBe('workspace.ownership.transferred');

      // Crucial: preserve canonical keys that contain underscores
      expect(normalizeNotificationEventKey('task.due_date.changed')).toBe('task.due_date.changed');
      expect(normalizeNotificationEventKey('task.due_soon')).toBe('task.due_soon');
      expect(normalizeNotificationEventKey('approval.level_activated')).toBe('approval.level_activated');
      expect(normalizeNotificationEventKey('approval.changes_requested')).toBe('approval.changes_requested');
      expect(normalizeNotificationEventKey('employee.joined_workspace')).toBe('employee.joined_workspace');
      expect(normalizeNotificationEventKey('billing.invoice_issued')).toBe('billing.invoice_issued');
      expect(normalizeNotificationEventKey('idea.converted_to_task')).toBe('idea.converted_to_task');
      expect(normalizeNotificationEventKey('ai.usage_warning')).toBe('ai.usage_warning');
      expect(normalizeNotificationEventKey('task.client_request.created')).toBe('task.client_request.created');

      // Reconciled workflow keys
      expect(normalizeNotificationEventKey('client.invitation_accepted')).toBe('client.invitation.accepted');
      expect(normalizeNotificationEventKey('task.client_request')).toBe('task.client_request.created');
      expect(normalizeNotificationEventKey('automation.failed')).toBe('automation.failed');
    });

    it('maps approval.decided and client.approval.decided to canonical outcome keys', () => {
      expect(resolveApprovalOutcomeEventKey({ decision: 'APPROVE' })).toBe('approval.approved');
      expect(resolveApprovalOutcomeEventKey({ decision: 'REJECT' })).toBe('approval.rejected');
      expect(resolveApprovalOutcomeEventKey({ decision: 'REQUEST_CHANGES' })).toBe('approval.changes_requested');
      expect(normalizeNotificationEventKey('approval.decided', { decision: 'APPROVE' })).toBe('approval.approved');
      expect(normalizeNotificationEventKey('client.approval.decided', { status: 'REJECTED' })).toBe('approval.rejected');
    });

    it('activates workload-threshold and permission-change descriptors now that they have producers, and keeps real-feature AI & workflow keys active', () => {
      const workload = CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'department.workload.exceeded');
      const permChanged = CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'workspace.permission.changed');
      const clientAccepted = CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'client.invitation.accepted');
      const clientTaskReq = CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'task.client_request.created');
      const aiWarn = CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'ai.usage_warning');

      // Producers: the engine's workload sweep and the roles/workspaces member services (DEC-329).
      expect(workload?.isImplemented).toBe(true);
      expect(permChanged?.isImplemented).toBe(true);
      expect(CORE_NOTIFICATION_EVENTS.find((e) => e.eventKey === 'automation.message')?.isImplemented).toBe(true);
      expect(clientAccepted?.isImplemented).toBe(true);
      expect(clientTaskReq?.isImplemented).toBe(true);
      expect(aiWarn?.isImplemented).not.toBe(false);
    });

    it('matches equivalent legacy rule eventKeys when evaluating canonical events', async () => {
      expect(getEquivalentNotificationEventKeys('task.status.changed')).toEqual(
        expect.arrayContaining(['task.status.changed', 'task.status_changed']),
      );
      const findMany = jest.fn().mockResolvedValue([]);
      const ruleSvc = new NotificationRuleService(
        { notificationRule: { findMany } } as any,
        {} as any,
        {} as any,
      );
      await ruleSvc.evaluateRulesForEvent({
        workspaceId: 'ws-1',
        eventKey: 'task.status.changed',
        facts: {},
      });
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            eventKey: { in: expect.arrayContaining(['task.status.changed', 'task.status_changed', '*']) },
          }),
        }),
      );
    });
  });

  describe('Recipient Authorization & Resource Privacy Intersections', () => {
    it('treats explicit empty "[]" scoped lists as zero access while preserving legacy null for internal members', () => {
      expect(parseScopedAllowlist('[]', false)).toEqual([]);
      expect(parseScopedAllowlist('not-json', false)).toEqual([]);
      expect(parseScopedAllowlist('["proj-1"]', false)).toEqual(['proj-1']);
      expect(parseScopedAllowlist(null, false)).toBeNull();
      expect(parseScopedAllowlist(null, true)).toEqual([]);
    });

    it('excludes non-member ADMINs from PRIVATE project notifications and excludes collaborators with empty scopedProjectIds', async () => {
      const prisma: any = {
        user: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'admin-nonmember', email: 'a@x.test', displayName: 'Admin NonMember', status: 'ACTIVE', deletedAt: null },
            { id: 'proj-member', email: 'm@x.test', displayName: 'Member', status: 'ACTIVE', deletedAt: null },
            { id: 'guest-empty', email: 'g@x.test', displayName: 'Guest Empty', status: 'ACTIVE', deletedAt: null },
          ]),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            deletedAt: null,
            organizationId: null,
          }),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'admin-nonmember', memberType: 'ADMIN', role: { key: 'ADMIN' }, scopedProjectIds: null, scopedTaskIds: null, expiresAt: null },
            { userId: 'proj-member', memberType: 'MEMBER', role: { key: 'MEMBER' }, scopedProjectIds: null, scopedTaskIds: null, expiresAt: null },
            { userId: 'guest-empty', memberType: 'GUEST', role: { key: 'GUEST' }, scopedProjectIds: '[]', scopedTaskIds: null, expiresAt: null },
          ]),
        },
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'task-1',
            workspaceId: 'ws-1',
            projectId: 'proj-priv',
            createdBy: 'owner-1',
            ownerId: 'owner-1',
            deletedAt: null,
            assignments: [{ userId: 'proj-member' }, { userId: 'guest-empty' }],
            watchers: [],
            departments: [],
            parentTask: null,
          }),
        },
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj-priv',
            workspaceId: 'ws-1',
            ownerId: 'owner-1',
            createdBy: 'owner-1',
            visibility: 'PRIVATE',
            deletedAt: null,
            members: [{ userId: 'proj-member', role: 'MEMBER' }],
            accessRoles: [],
          }),
        },
      };

      const projectAccess: any = {
        evaluateProjectAccess: jest.fn().mockImplementation(async (uid: string) => ({
          canView: uid === 'proj-member',
        })),
        assertProjectAction: jest.fn().mockImplementation(async (uid: string) => {
          if (uid !== 'proj-member') throw new ForbiddenException('Denied');
        }),
      };

      const authz: any = {
        assertSignInPolicy: jest.fn().mockResolvedValue(undefined),
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue('ALL'),
      };

      const recipientSvc = new NotificationRecipientService(prisma, authz, projectAccess);
      const out = await recipientSvc.resolveRecipients({
        workspaceId: 'ws-1',
        actorId: 'owner-1',
        recipientTypes: ['TASK_ASSIGNEE', 'WORKSPACE_ADMINS'],
        resourceType: 'TASK',
        resourceId: 'task-1',
        projectId: 'proj-priv',
        eventKey: 'task.status.changed',
      });

      expect(out.map((r) => r.userId)).toEqual(['proj-member']);
      expect(out[0].isPrivateResource).toBe(true);
    });

    it('enforces author-only visibility for PRIVATE ideas, excluding followers, reviewers, and workspace admins', async () => {
      const prisma: any = {
        user: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'author-1', displayName: 'Author', status: 'ACTIVE', deletedAt: null },
            { id: 'follower-1', displayName: 'Follower', status: 'ACTIVE', deletedAt: null },
            { id: 'admin-1', displayName: 'Admin', status: 'ACTIVE', deletedAt: null },
          ]),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            ownerId: 'owner-1',
            status: 'ACTIVE',
            deletedAt: null,
            organizationId: null,
          }),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'author-1', memberType: 'MEMBER', role: { key: 'MEMBER' }, scopedProjectIds: null, scopedTaskIds: null, expiresAt: null },
            { userId: 'follower-1', memberType: 'MEMBER', role: { key: 'MEMBER' }, scopedProjectIds: null, scopedTaskIds: null, expiresAt: null },
            { userId: 'admin-1', memberType: 'ADMIN', role: { key: 'ADMIN' }, scopedProjectIds: null, scopedTaskIds: null, expiresAt: null },
          ]),
        },
        workspaceIdea: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'idea-priv',
            workspaceId: 'ws-1',
            authorId: 'author-1',
            assigneeId: 'follower-1',
            reviewerId: 'admin-1',
            visibility: 'PRIVATE',
            deletedAt: null,
            followers: [{ userId: 'follower-1' }],
            sharedDepartments: [],
          }),
        },
        departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
        department: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const authz: any = {
        assertSignInPolicy: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(true),
      };

      const recipientSvc = new NotificationRecipientService(prisma, authz);
      const out = await recipientSvc.resolveRecipients({
        workspaceId: 'ws-1',
        actorId: 'other-user',
        recipientTypes: ['TASK_CREATOR', 'TASK_WATCHERS', 'ASSIGNED_APPROVER', 'WORKSPACE_ADMINS'],
        explicitUserIds: ['follower-1', 'admin-1'],
        resourceType: 'IDEA',
        resourceId: 'idea-priv',
        eventKey: 'idea.comment.added',
      });

      expect(out.map((r) => r.userId)).toEqual(['author-1']);
    });
  });

  describe('Unknown Event Observability & Deferred/Digest/DeepLink Re-Authorization', () => {
    it('suppresses unknown eventKeys observably without routing to any fallback audience', async () => {
      const audit = { record: jest.fn().mockResolvedValue({}) } as any;
      const recipients = { resolveRecipients: jest.fn() } as any;
      const engine = new NotificationEngineService(
        {} as any,
        { subscribe: jest.fn() } as any,
        new NotificationRegistryService({} as any),
        {} as any,
        recipients,
        {} as any,
        {} as any,
        { registerDeferredDispatcher: jest.fn() } as any,
        {} as any,
        undefined,
        audit,
      );

      const res = await engine.dispatch({
        eventKey: 'unknown.totally.bogus',
        workspaceId: 'ws-1',
        resourceType: 'TASK',
        resourceId: 't-1',
        targetUserId: 'u-1',
        recipientUserIds: ['u-1'],
      });

      expect(res).toEqual({ dispatched: 0, deferred: 0, suppressed: 1, deliveryIds: [] });
      expect(recipients.resolveRecipients).not.toHaveBeenCalled();
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ action: 'UNKNOWN_EVENT_SUPPRESSED', targetId: 'unknown.totally.bogus' }),
      );
    });

    it('drops revoked private items from digest schedules and denies opening revoked notification deep links', async () => {
      const updateDelivery = jest.fn().mockResolvedValue({});
      const updateSchedule = jest.fn().mockResolvedValue({});
      const enqueueDelivery = jest.fn();
      const recipients: any = {
        canUserAccessNotificationTarget: jest
          .fn()
          .mockResolvedValueOnce({ allowed: true, isPrivateResource: false }) // workspace check
          .mockResolvedValueOnce({ allowed: false, isPrivateResource: true, reason: 'PROJECT_ACCESS_DENIED' }) // item 1 revoked
          .mockResolvedValueOnce({ allowed: true, isPrivateResource: false }), // item 2 allowed
      };

      const prisma: any = {
        user: { findUnique: jest.fn().mockResolvedValue({ email: 'u1@x.test', displayName: 'User 1', status: 'ACTIVE', deletedAt: null }) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'WS 1' }) },
        notificationSchedule: { update: updateSchedule },
        notificationDelivery: { update: updateDelivery, findUnique: jest.fn() },
      };

      const deliverySvc = new NotificationDeliveryService(
        prisma,
        {} as any,
        {} as any,
        { sendEmailViaConfiguredProviders: jest.fn().mockResolvedValue({ success: true }) } as any,
        {} as any,
        { checkAndConsumeRateLimit: jest.fn().mockResolvedValue(true), checkAndReserveQuota: jest.fn().mockResolvedValue({ allowed: true }), recordOutcomeCounter: jest.fn() } as any,
        { getSystemSettings: jest.fn().mockResolvedValue({ retryBaseBackoffSeconds: 60 }) } as any,
        {} as any,
        {} as any,
        undefined,
        recipients,
      );
      const enqueueSpy = jest.spyOn(deliverySvc, 'enqueueDelivery').mockImplementation(enqueueDelivery as any);

      await (deliverySvc as any).processDigestSchedule({
        id: 'sched-1',
        userId: 'u-1',
        workspaceId: 'ws-1',
        scheduleType: 'DIGEST_DAILY',
        payloadJson: JSON.stringify({
          items: [
            { title: 'Secret Task Update', body: 'Private secret body', deepLink: '/tasks/t-secret', resourceType: 'TASK', resourceId: 't-secret', projectId: 'proj-priv', eventKey: 'task.status.changed' },
            { title: 'Public Task Update', body: 'Public body', deepLink: '/tasks/t-pub', resourceType: 'TASK', resourceId: 't-pub', projectId: 'proj-pub', eventKey: 'task.status.changed' },
          ],
        }),
      });

      expect(enqueueSpy).toHaveBeenCalledTimes(1);
      expect(enqueueSpy.mock.calls[0][0].payload.text).not.toContain('Secret Task Update');
      expect(enqueueSpy.mock.calls[0][0].payload.text).toContain('Public Task Update');

      // Deep link open check
      const notifSvc = new NotificationsService(
        {
          notification: {
            findUnique: jest.fn().mockResolvedValue({
              id: 'n-1',
              recipientUserId: 'u-1',
              workspaceId: 'ws-1',
              resourceType: 'TASK',
              resourceId: 't-secret',
              eventKey: 'task.status.changed',
              deepLink: '/tasks/t-secret',
            }),
          },
        } as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        {
          canUserAccessNotificationTarget: jest.fn().mockResolvedValue({ allowed: false, isPrivateResource: true }),
        } as any,
      );

      await expect(notifSvc.openNotification('u-1', 'n-1')).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Outbox Durability, Partial Handler Failure, & Multi-Worker Claim', () => {
    it('tracks completed handlers across partial failure retries so already-succeeded handlers do not re-run', async () => {
      const store = new Map<string, any>();
      const prisma: any = {
        outboxEvent: {
          create: jest.fn().mockImplementation(async ({ data }) => {
            store.set(data.id, { ...data, attempts: 0 });
            return data;
          }),
          updateMany: jest.fn().mockImplementation(async ({ where, data }) => {
            const row = store.get(where.id);
            if (!row) return { count: 0 };
            if (where.status?.in && !where.status.in.includes(row.status)) return { count: 0 };
            if (typeof where.status === 'string' && row.status !== where.status) return { count: 0 };
            row.status = data.status;
            if (data.attempts?.increment) row.attempts += data.attempts.increment;
            return { count: 1 };
          }),
          update: jest.fn().mockImplementation(async ({ where, data }) => {
            const row = store.get(where.id);
            Object.assign(row, data);
            return row;
          }),
          findMany: jest.fn().mockImplementation(async () =>
            Array.from(store.values()).filter((r) => ['PENDING', 'FAILED'].includes(r.status)),
          ),
        },
      };

      const outbox = new OutboxService(prisma as unknown as PrismaService);
      const handlerA = jest.fn().mockResolvedValue(undefined);
      let failB = true;
      const handlerB = jest.fn().mockImplementation(async () => {
        if (failB) throw new Error('Transient handler B failure');
      });
      outbox.subscribe('task.status.changed', handlerA);
      outbox.subscribe('task.status.changed', handlerB);

      const ev = await outbox.recordEvent({
        eventType: 'task.status.changed',
        workspaceId: 'ws-1',
        resourceType: 'task',
        resourceId: 't-1',
        resourceVersion: 1,
        data: {},
      });

      // Standalone failure marked FAILED for retry (not silently PUBLISHED!)
      expect(store.get(ev.eventId).status).toBe('FAILED');
      expect(handlerA).toHaveBeenCalledTimes(1);
      expect(handlerB).toHaveBeenCalledTimes(1);

      // Retry after handler B recovers -> handler A is NOT re-executed; status transitions PUBLISHED
      failB = false;
      store.get(ev.eventId).availableAt = new Date(0);
      await outbox.processPendingEvents();

      expect(handlerA).toHaveBeenCalledTimes(1);
      expect(handlerB).toHaveBeenCalledTimes(2);
      expect(store.get(ev.eventId).status).toBe('PUBLISHED');
      outbox.onModuleDestroy();
    });
  });
});
