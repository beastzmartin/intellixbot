import {
  AUDIENCE_LIMITS,
  exclusionReason,
  expandDepartmentSubtree,
  isClientFacingEvent,
  managersAbove,
  normalizeAudienceSpec,
  reportsBelow,
} from '../../src/modules/notifications/constants/notification-audience';
import { buildFcmMessage, classifyFcmError } from '../../src/modules/notifications/services/push-transport.service';
import { buildMobilePushMessage } from '../../src/modules/notifications/services/notification-delivery.service';
import { parseFirebaseServiceAccount } from '../../src/modules/notifications/services/notification-provider.service';
import { NotificationRecipientService } from '../../src/modules/notifications/services/notification-recipient.service';
import { NotificationDeviceService } from '../../src/modules/notifications/services/notification-device.service';

describe('Notification Engine V2', () => {
  describe('audience spec normalization', () => {
    it('keeps only well-formed ids, drops unknown keys and caps lists', () => {
      const spec = normalizeAudienceSpec({
        teamIds: ['team-1', 'team-1', ' team-2 ', 'bad id!', 42],
        departmentIds: Array.from({ length: 500 }, (_, i) => `d${i}`),
        includeSubDepartments: 'yes',
        permissionKeys: ['tasks.update', 'x'.repeat(200)],
        evil: { $where: '1' },
        exclude: { userIds: ['u1'], externalUsers: true, recipientTypes: ['TASK_WATCHERS', 'lower'] },
      });
      expect(spec.teamIds).toEqual(['team-1', 'team-2']);
      expect(spec.departmentIds).toHaveLength(AUDIENCE_LIMITS.maxSelectorIds);
      expect(spec.includeSubDepartments).toBeUndefined();
      expect(spec.permissionKeys).toEqual(['tasks.update']);
      expect((spec as any).evil).toBeUndefined();
      expect(spec.exclude).toEqual({ userIds: ['u1'], externalUsers: true, recipientTypes: ['TASK_WATCHERS'] });
    });

    it('accepts stored JSON strings and survives malformed JSON', () => {
      expect(normalizeAudienceSpec('{"teamIds":["t1"]}')).toEqual({ teamIds: ['t1'] });
      expect(normalizeAudienceSpec('{not json')).toEqual({});
      expect(normalizeAudienceSpec(null)).toEqual({});
      expect(normalizeAudienceSpec(['a'])).toEqual({});
    });
  });

  describe('hierarchy helpers', () => {
    it('expands a department subtree and tolerates cycles', () => {
      const edges = [
        { id: 'root', parentDepartmentId: null },
        { id: 'a', parentDepartmentId: 'root' },
        { id: 'b', parentDepartmentId: 'a' },
        { id: 'c', parentDepartmentId: 'b' },
        { id: 'other', parentDepartmentId: null },
        // cycle
        { id: 'x', parentDepartmentId: 'y' },
        { id: 'y', parentDepartmentId: 'x' },
      ];
      expect(expandDepartmentSubtree(['a'], edges).sort()).toEqual(['a', 'b', 'c']);
      expect(expandDepartmentSubtree(['x'], edges).sort()).toEqual(['x', 'y']);
    });

    it('finds the manager and skip-level manager, stopping on cycles', () => {
      const managerOf = new Map<string, string | null>([
        ['emp', 'mgr'],
        ['mgr', 'director'],
        ['director', 'emp'],
      ]);
      expect(managersAbove('emp', managerOf, 2)).toEqual(['mgr', 'director']);
      expect(managersAbove('emp', managerOf, 5)).toEqual(['mgr', 'director']);
      expect(managersAbove('nobody', managerOf, 2)).toEqual([]);
    });

    it('separates direct and indirect reports', () => {
      const managerOf = new Map<string, string | null>([
        ['a', 'boss'],
        ['b', 'boss'],
        ['a1', 'a'],
        ['a2', 'a'],
        ['a1x', 'a1'],
        ['boss', null],
        ['self', 'self'],
      ]);
      const r = reportsBelow('boss', managerOf, true);
      expect(r.direct.sort()).toEqual(['a', 'b']);
      expect(r.indirect.sort()).toEqual(['a1', 'a1x', 'a2']);
      expect(reportsBelow('boss', managerOf, false).indirect).toEqual([]);
      expect(reportsBelow('self', managerOf, true).direct).toEqual([]);
    });
  });

  describe('exclusions', () => {
    const base = { userId: 'u1', sourceTypes: ['TASK_ASSIGNEE'], roleKey: 'MEMBER', memberType: 'EMPLOYEE', departmentIds: ['d1'], teamIds: ['t1'], isExternal: false };
    it('applies each exclusion kind', () => {
      expect(exclusionReason(base, undefined)).toBeNull();
      expect(exclusionReason(base, { userIds: ['u1'] })).toBe('EXCLUDED_USER');
      expect(exclusionReason(base, { roleKeys: ['MEMBER'] })).toBe('EXCLUDED_ROLE');
      expect(exclusionReason(base, { departmentIds: ['d1'] })).toBe('EXCLUDED_DEPARTMENT');
      expect(exclusionReason(base, { teamIds: ['t1'] })).toBe('EXCLUDED_TEAM');
      expect(exclusionReason({ ...base, isExternal: true }, { externalUsers: true })).toBe('EXCLUDED_EXTERNAL_USER');
    });
    it('excludes by recipient type only when every source is excluded', () => {
      expect(exclusionReason(base, { recipientTypes: ['TASK_ASSIGNEE'] })).toBe('EXCLUDED_RECIPIENT_TYPE');
      expect(exclusionReason({ ...base, sourceTypes: ['TASK_ASSIGNEE', 'MENTIONED_USERS'] }, { recipientTypes: ['TASK_ASSIGNEE'] })).toBeNull();
    });
    it('marks only explicit client events as client-facing', () => {
      expect(isClientFacingEvent('milestone.completed')).toBe(true);
      expect(isClientFacingEvent('task.comment.added')).toBe(false);
      expect(isClientFacingEvent('task.user.mentioned')).toBe(false);
      expect(isClientFacingEvent(undefined)).toBe(false);
    });
  });

  describe('FCM HTTP v1 message', () => {
    it('builds android and apns blocks with collapse, TTL and priority', () => {
      const m = buildFcmMessage('tok', {
        title: 'T',
        body: 'B',
        priority: 'HIGH',
        ttlSeconds: 600,
        collapseKey: 'k'.repeat(100),
        data: { a: 1, b: true, c: null, d: undefined },
        androidChannelId: 'important',
        threadId: 'ws1',
        badge: 3,
      });
      expect(m.token).toBe('tok');
      expect(m.notification).toEqual({ title: 'T', body: 'B' });
      expect(m.data).toEqual({ a: '1', b: 'true' });
      expect(m.android.priority).toBe('HIGH');
      expect(m.android.ttl).toBe('600s');
      expect(m.android.collapse_key).toHaveLength(64);
      expect(m.android.notification.channel_id).toBe('important');
      expect(m.android.notification.notification_count).toBe(3);
      expect(m.apns.headers['apns-priority']).toBe('10');
      expect(m.apns.headers['apns-push-type']).toBe('alert');
      expect(m.apns.headers['apns-collapse-id']).toHaveLength(64);
      expect(m.apns.payload.aps['thread-id']).toBe('ws1');
      expect(m.apns.payload.aps.badge).toBe(3);
    });

    it('sends data-only messages as background pushes with no visible text', () => {
      const m = buildFcmMessage('tok', { title: 'Secret', body: 'Secret body', dataOnly: true, priority: 'HIGH' });
      expect(m.notification).toBeUndefined();
      expect(JSON.stringify(m)).not.toContain('Secret');
      expect(m.apns.headers['apns-priority']).toBe('5');
      expect(m.apns.headers['apns-push-type']).toBe('background');
      expect(m.apns.payload.aps['content-available']).toBe(1);
    });

    it('classifies FCM errors into invalid-token, config and retryable outcomes', () => {
      const unregistered = classifyFcmError(404, {
        error: { status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] },
      });
      expect(unregistered).toMatchObject({ status: 'EXPIRED', errorCode: 'UNREGISTERED', retryable: false });

      const badToken = classifyFcmError(400, { error: { status: 'INVALID_ARGUMENT', message: 'The registration token is not a valid FCM registration token' } });
      expect(badToken).toMatchObject({ status: 'EXPIRED', errorCode: 'INVALID_REGISTRATION' });

      const badPayload = classifyFcmError(400, { error: { status: 'INVALID_ARGUMENT', message: 'Invalid value at message.android.ttl' } });
      expect(badPayload).toMatchObject({ status: 'FAILED', errorCategory: 'PROVIDER_REJECTED', retryable: false });

      expect(classifyFcmError(403, { error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } })).toMatchObject({ status: 'EXPIRED' });
      expect(classifyFcmError(401, { error: { details: [{ errorCode: 'THIRD_PARTY_AUTH_ERROR' }] } })).toMatchObject({ status: 'CONFIGURATION_ERROR', errorCategory: 'CONFIG' });
      expect(classifyFcmError(403, { error: { status: 'PERMISSION_DENIED' } })).toMatchObject({ errorCategory: 'AUTH', retryable: false });
      expect(classifyFcmError(429, { error: { details: [{ errorCode: 'QUOTA_EXCEEDED' }] } }, '30')).toMatchObject({
        errorCategory: 'RATE_LIMIT',
        retryable: true,
        retryAfterSeconds: 30,
      });
      expect(classifyFcmError(503, { error: { status: 'UNAVAILABLE' } })).toMatchObject({ retryable: true });
    });
  });

  describe('privacy-safe push for a delivery', () => {
    const row = { id: 'del-1', notificationId: 'n-1', workspaceId: 'ws-1', resourceType: 'TASK', resourceId: 't-1', eventKey: 'task.assigned', priority: 'URGENT', subject: 'S' };
    it('hides content of private items and carries only routing ids', () => {
      const msg = buildMobilePushMessage(row, { title: 'Salary review for Asha', body: 'Confidential', minimalTitle: 'New update in Acme', minimalBody: 'Open the app' }, true, {});
      expect(msg.title).toBe('New update in Acme');
      expect(msg.body).toBe('Open the app');
      expect(JSON.stringify(msg.data)).not.toMatch(/Salary|Confidential/);
      expect(msg.data).toMatchObject({ deliveryId: 'del-1', notificationId: 'n-1', resourceId: 't-1', workspaceId: 'ws-1' });
      expect(msg.priority).toBe('HIGH');
      expect(msg.androidChannelId).toBe('important');
    });
    it('collapses per resource and limits TTL to the notification expiry', () => {
      const a = buildMobilePushMessage({ ...row, priority: 'LOW' }, { title: 'x', expiresAt: new Date(Date.now() + 120_000).toISOString() }, false, { defaultTtlSeconds: 86400 });
      const b = buildMobilePushMessage({ ...row, id: 'del-2', priority: 'LOW' }, { title: 'y' }, false, {});
      expect(a.collapseKey).toBe(b.collapseKey);
      expect(a.ttlSeconds).toBeLessThanOrEqual(120);
      expect(a.priority).toBe('NORMAL');
    });
  });

  describe('Firebase service account import', () => {
    const key = '-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----\n';
    it('extracts project, email and key', () => {
      const parsed = parseFirebaseServiceAccount(
        JSON.stringify({ type: 'service_account', project_id: 'demo-project', client_email: 'fcm@demo-project.iam.gserviceaccount.com', private_key: key }),
      );
      expect(parsed).toEqual({ projectId: 'demo-project', clientEmail: 'fcm@demo-project.iam.gserviceaccount.com', privateKeyPem: key.trim() });
    });
    it('rejects non service-account files and bad emails', () => {
      expect(() => parseFirebaseServiceAccount('nope')).toThrow();
      expect(() => parseFirebaseServiceAccount(JSON.stringify({ type: 'authorized_user' }))).toThrow();
      expect(() =>
        parseFirebaseServiceAccount(JSON.stringify({ type: 'service_account', project_id: 'p', client_email: 'a@gmail.com', private_key: key })),
      ).toThrow();
    });
  });

  describe('recipient resolution with V2 audiences', () => {
    function makePrisma() {
      const users = ['owner', 'actor', 'r1', 'r2', 'r3', 'lead', 'guest', 'gone'].map((id) => ({
        id,
        email: `${id}@example.test`,
        phoneNumber: null,
        displayName: id,
        timezone: 'UTC',
        locale: 'en',
        accountType: 'INTERNAL',
        status: 'ACTIVE',
        deletedAt: null,
      }));
      const memberships = users
        .filter((u) => u.id !== 'gone')
        .map((u) => ({
          userId: u.id,
          memberType: u.id === 'guest' ? 'GUEST' : 'EMPLOYEE',
          roleId: 'role',
          scopedProjectIds: null,
          scopedTaskIds: null,
          expiresAt: null,
          reportingManagerId: ({ r1: 'actor', r2: 'actor', r3: 'r1', actor: 'owner' } as Record<string, string>)[u.id] || null,
          role: { key: u.id === 'owner' ? 'OWNER' : 'MEMBER' },
          status: 'ACTIVE',
        }));
      return {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws',
            ownerId: 'owner',
            status: 'ACTIVE',
            deletedAt: null,
            organizationId: 'org',
            organization: { id: 'org', status: 'ACTIVE', deletedAt: null },
          }),
        },
        employee: { findMany: jest.fn().mockResolvedValue([]) },
        workspaceMembership: {
          findMany: jest.fn().mockImplementation(({ where }: any) => {
            let rows = memberships;
            if (where?.userId?.in) rows = rows.filter((m) => where.userId.in.includes(m.userId));
            if (where?.memberType?.notIn) rows = rows.filter((m) => !where.memberType.notIn.includes(m.memberType));
            return Promise.resolve(rows);
          }),
          findFirst: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(memberships.find((m) => m.userId === where.userId) || null)),
        },
        teamMember: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'lead', role: 'LEADER', teamId: 't1' },
            { userId: 'r2', role: 'MEMBER', teamId: 't1' },
          ]),
        },
        user: {
          findMany: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(users.filter((u) => where.id.in.includes(u.id) && u.id !== 'gone'))),
          findUnique: jest.fn().mockImplementation(({ where }: any) => Promise.resolve(users.find((u) => u.id === where.id) || null)),
        },
      } as any;
    }

    it('resolves reports, skip-level manager and team members, records exclusions and self-suppression', async () => {
      const prisma = makePrisma();
      const svc = new NotificationRecipientService(prisma);
      const res = await svc.resolveRecipientsDetailed({
        workspaceId: 'ws',
        actorId: 'actor',
        targetUserId: 'r1',
        recipientTypes: ['DIRECT_REPORTS', 'INDIRECT_REPORTS', 'SKIP_LEVEL_MANAGER', 'SELECTED_TEAMS', 'TARGET_USER'],
        explicitUserIds: ['gone'],
        audience: { teamIds: ['t1'], exclude: { userIds: ['lead'] } },
        resourceType: 'WORKSPACE',
        resourceId: 'ws',
        eventKey: 'system.critical_announcement',
      });
      const included = res.recipients.map((r) => r.userId).sort();
      // r1's direct report is r3; r1's skip-level manager (manager of actor) is owner; team t1 = lead (excluded) + r2.
      expect(included).toEqual(['owner', 'r1', 'r2', 'r3']);
      const reasons = Object.fromEntries(res.excluded.map((e) => [e.userId, e.reason]));
      expect(reasons.lead).toBe('EXCLUDED_USER');
      expect(reasons.gone).toBe('USER_INACTIVE');
      expect(res.truncated).toBe(false);
    });

    it('suppresses the actor and reports it', async () => {
      const prisma = makePrisma();
      const svc = new NotificationRecipientService(prisma);
      const res = await svc.resolveRecipientsDetailed({
        workspaceId: 'ws',
        actorId: 'owner',
        recipientTypes: ['DIRECT_REPORTS'],
        resourceType: 'WORKSPACE',
        resourceId: 'ws',
        eventKey: 'system.critical_announcement',
        specificUserIds: ['owner'],
      });
      expect(res.recipients.map((r) => r.userId)).toEqual(['actor']);
      expect(res.excluded).toEqual([expect.objectContaining({ userId: 'owner', reason: 'SELF_SUPPRESSED' })]);
    });

    it('never resolves client contacts for internal events', async () => {
      const prisma = makePrisma();
      prisma.projectClient = { findMany: jest.fn().mockResolvedValue([{ userId: 'guest' }]) };
      prisma.project = { findUnique: jest.fn().mockResolvedValue(null) };
      const svc = new NotificationRecipientService(prisma);
      const res = await svc.resolveRecipientsDetailed({
        workspaceId: 'ws',
        recipientTypes: ['CLIENT_CONTACTS'],
        resourceType: 'WORKSPACE',
        resourceId: 'ws',
        projectId: 'p1',
        eventKey: 'task.comment.added',
      });
      expect(prisma.projectClient.findMany).not.toHaveBeenCalled();
      expect(res.recipients).toEqual([]);
    });

    it('looks up only active, user-linked client access rows of the project for client-facing events', async () => {
      const prisma = makePrisma();
      prisma.projectClient = { findMany: jest.fn().mockResolvedValue([]) };
      prisma.project = { findUnique: jest.fn().mockResolvedValue(null) };
      const svc = new NotificationRecipientService(prisma);
      await svc.resolveRecipientsDetailed({
        workspaceId: 'ws',
        recipientTypes: ['CLIENT_CONTACTS'],
        audience: { clientIds: ['c1'] },
        resourceType: 'WORKSPACE',
        resourceId: 'ws',
        projectId: 'p1',
        eventKey: 'milestone.completed',
      });
      expect(prisma.projectClient.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { workspaceId: 'ws', projectId: 'p1', status: 'ACTIVE', userId: { not: null }, clientId: { in: ['c1'] } },
        }),
      );
    });

    it('excludes guests from all-members', async () => {
      const prisma = makePrisma();
      const svc = new NotificationRecipientService(prisma);
      const res = await svc.resolveRecipientsDetailed({
        workspaceId: 'ws',
        recipientTypes: ['ALL_WORKSPACE_MEMBERS'],
        resourceType: 'WORKSPACE',
        resourceId: 'ws',
        eventKey: 'system.critical_announcement',
      });
      expect(res.recipients.map((r) => r.userId)).not.toContain('guest');
      expect(res.recipients.length).toBe(6);
    });
  });

  describe('push receipts', () => {
    it('marks only the recipient\'s own accepted push as delivered', async () => {
      const prisma: any = {
        notificationDelivery: {
          findFirst: jest.fn().mockResolvedValue({ id: 'd1', status: 'ACCEPTED', workspaceId: 'ws', channel: 'MOBILE_PUSH' }),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const usage: any = { recordOutcomeCounter: jest.fn().mockResolvedValue(undefined) };
      const svc = new NotificationDeviceService(prisma, usage);
      await expect(svc.confirmPushReceipt('u1', 'd1')).resolves.toEqual({ confirmed: true, status: 'DELIVERED' });
      expect(prisma.notificationDelivery.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'd1', userId: 'u1' }) }),
      );
      expect(usage.recordOutcomeCounter).toHaveBeenCalledWith('ws', 'MOBILE_PUSH', 'DELIVERED');

      prisma.notificationDelivery.findFirst.mockResolvedValue(null);
      await expect(svc.confirmPushReceipt('intruder', 'd1')).rejects.toThrow();
    });
  });
});

describe('Notification inbox query parsing', () => {
  it('treats "false" in the query string as false (implicit conversion made it true)', async () => {
    const { plainToInstance } = await import('class-transformer');
    const { NotificationQueryDto } = await import('../../src/modules/notifications/dto/notification.dto');
    const dto = plainToInstance(NotificationQueryDto, { isArchived: 'false', isRead: 'false', unreadOnly: 'true', includeArchived: '0' }, { enableImplicitConversion: true });
    expect(dto.isArchived).toBe(false);
    expect(dto.isRead).toBe(false);
    expect(dto.unreadOnly).toBe(true);
    expect(dto.includeArchived).toBe(false);
  });
});

describe('muted item names', () => {
  it('names muted items the person can open and hides names they no longer can', async () => {
    const { NotificationsService } = await import('../../src/modules/notifications/services/notifications.service');
    const prisma: any = {
      notificationMute: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'm1', workspaceId: 'ws', resourceType: 'TASK', resourceId: 't1', mutedUntil: null },
          { id: 'm2', workspaceId: 'ws', resourceType: 'PROJECT', resourceId: 'p1', mutedUntil: null },
        ]),
      },
      task: { findFirst: jest.fn().mockResolvedValue({ title: 'Vendor review', taskKey: 'QA-1' }) },
      project: { findFirst: jest.fn().mockResolvedValue({ name: 'Secret project' }) },
    };
    const recipients: any = {
      canUserAccessNotificationTarget: jest.fn(async ({ resourceType }: any) => ({ allowed: resourceType === 'TASK' })),
    };
    const svc = Object.create(NotificationsService.prototype);
    Object.assign(svc, { prisma, recipients });
    const rows = await svc.listMutes('u1', 'ws');
    expect(rows.map((r: any) => r.label)).toEqual(['QA-1 Vendor review', null]);
    expect(prisma.project.findFirst).not.toHaveBeenCalled();
  });
});
