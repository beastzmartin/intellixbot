import * as crypto from 'crypto';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';

jest.setTimeout(120000);

/**
 * Notification Engine V2 against PostgreSQL 16 (TEST_DATABASE_URL, a *_test database):
 * audience resolution over a real reporting chain, teams and departments,
 * cross-organization team isolation, client isolation, exclusions with
 * reasons, mutes, acknowledgement, push receipts and device registration.
 */
describe('Notification Engine V2 (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let engine: NotificationEngineService;
  let delivery: NotificationDeliveryService;
  let task: any;

  const preview = (token: string, wsId: string, body: object) =>
    fx.call(token, 'post', `/workspaces/${wsId}/notifications/audience/preview`, body);
  const ids = (rows: Array<{ userId: string }>) => rows.map((r) => r.userId).sort();

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    engine = fx.app.get(NotificationEngineService);
    delivery = fx.app.get(NotificationDeliveryService);
    const { prisma, wsA1Id, projPublicId, actors } = fx;
    const status =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id } })) ||
      (await prisma.taskStatus.create({ data: { workspaceId: wsA1Id, name: 'To Do', category: 'TODO', color: '#64748b', sortOrder: 1, isDefault: true } }));
    const list =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPublicId } })) ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'Backlog', sortOrder: 1, createdBy: actors.orgAOwner.id } }));
    const n = Number(Date.now().toString().slice(-5));
    task = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projPublicId,
        taskListId: list.id,
        statusId: status.id,
        taskNumber: n,
        taskKey: `V2-${n}`,
        title: 'Engine V2 task',
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
      },
    });
    await prisma.taskAssignment.create({
      data: { workspaceId: wsA1Id, taskId: task.id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id },
    });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('resolves direct, indirect reports and the skip-level manager from the live reporting chain', async () => {
    const { wsA1Id, actors } = fx;
    const reports = await preview(actors.orgAOwner.token, wsA1Id, {
      recipientTypes: ['DIRECT_REPORTS', 'INDIRECT_REPORTS'],
      targetUserId: actors.level2Manager.id,
    });
    expect(reports.status).toBe(201);
    const r = reports.body.data;
    expect(ids(r.recipients)).toEqual(expect.arrayContaining([actors.level3Lead.id, actors.level4Employee.id]));
    expect(ids(r.recipients)).not.toContain(actors.level1Vp.id);
    // The previewed person anchors the reporting line but is not a recipient.
    expect(ids(r.recipients)).not.toContain(actors.level2Manager.id);
    const bySource = Object.fromEntries(r.recipients.map((x: any) => [x.userId, x.sourceTypes]));
    expect(bySource[actors.level3Lead.id]).toEqual(['DIRECT_REPORTS']);
    expect(bySource[actors.level4Employee.id]).toEqual(['INDIRECT_REPORTS']);

    const skip = (
      await preview(actors.orgAOwner.token, wsA1Id, { recipientTypes: ['SKIP_LEVEL_MANAGER'], targetUserId: actors.level4Employee.id })
    ).body.data;
    expect(ids(skip.recipients)).toEqual([actors.level2Manager.id]);
  });

  it('resolves selected teams and team leaders, and applies exclusions with reasons', async () => {
    const { wsA1Id, actors, teamSalesBId } = fx;
    const res = (
      await preview(actors.orgAOwner.token, wsA1Id, {
        recipientTypes: ['SELECTED_TEAMS'],
        audience: { teamIds: [teamSalesBId], exclude: { userIds: [actors.level3Lead.id] } },
        channels: ['IN_APP', 'EMAIL', 'MOBILE_PUSH'],
      })
    ).body.data;
    expect(ids(res.recipients)).toEqual([actors.level4Employee.id]);
    expect(res.excluded).toEqual(expect.arrayContaining([expect.objectContaining({ userId: actors.level3Lead.id, reason: 'EXCLUDED_USER' })]));
    expect(res.recipients[0].channels.IN_APP).toBe(true);
    // No registered device -> not reachable by mobile push.
    expect(res.recipients[0].channels.MOBILE_PUSH).toBe(false);
    expect(Object.keys(res.channelCounts).sort()).toEqual(['EMAIL', 'IN_APP', 'MOBILE_PUSH']);
  });

  it('never resolves another organization\'s team', async () => {
    const { wsB1Id, actors, teamSalesAId } = fx;
    const res = await preview(actors.orgBOwner.token, wsB1Id, {
      recipientTypes: ['SELECTED_TEAMS', 'TEAM_LEADERS'],
      audience: { teamIds: [teamSalesAId] },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.estimatedRecipients).toBe(0);
  });

  it('expands department sub-trees and keeps guests and clients out of "all members"', async () => {
    const { wsA1Id, actors, deptSalesId, prisma } = fx;
    const child = await prisma.department.create({
      data: { workspaceId: wsA1Id, name: `Sales East ${Date.now()}`, parentDepartmentId: deptSalesId, createdBy: actors.orgAOwner.id },
    });
    await prisma.departmentMember.create({ data: { departmentId: child.id, userId: actors.wsAdmin.id, addedBy: actors.orgAOwner.id } });

    const flat = (await preview(actors.orgAOwner.token, wsA1Id, { recipientTypes: ['SELECTED_DEPARTMENTS'], audience: { departmentIds: [deptSalesId] } })).body.data;
    const deep = (
      await preview(actors.orgAOwner.token, wsA1Id, {
        recipientTypes: ['SELECTED_DEPARTMENTS'],
        audience: { departmentIds: [deptSalesId], includeSubDepartments: true },
      })
    ).body.data;
    expect(ids(flat.recipients)).not.toContain(actors.wsAdmin.id);
    expect(ids(deep.recipients)).toContain(actors.wsAdmin.id);

    const all = (await preview(actors.orgAOwner.token, wsA1Id, { recipientTypes: ['ALL_WORKSPACE_MEMBERS'] })).body.data;
    expect(ids(all.recipients)).not.toContain(actors.guestEmpty.id);
    expect(ids(all.recipients)).not.toContain(actors.externalClient.id);
    expect(ids(all.recipients)).not.toContain(actors.orgAOwner.id); // the caller is self-suppressed
    expect(all.excluded).toEqual(expect.arrayContaining([expect.objectContaining({ userId: actors.orgAOwner.id, reason: 'SELF_SUPPRESSED' })]));
  });

  it('never sends internal events to client contacts', async () => {
    const { wsA1Id, actors, projPublicId } = fx;
    const internal = (
      await preview(actors.orgAOwner.token, wsA1Id, { eventKey: 'task.comment.added', recipientTypes: ['CLIENT_CONTACTS'], projectId: projPublicId })
    ).body.data;
    expect(internal.estimatedRecipients).toBe(0);
    expect(ids(internal.excluded)).not.toContain(actors.externalClient.id);
  });

  it('requires notification management permission to preview', async () => {
    const { wsA1Id, actors } = fx;
    const res = await preview(actors.level4Employee.token, wsA1Id, { recipientTypes: ['ALL_WORKSPACE_MEMBERS'] });
    expect(res.status).toBe(403);
  });

  it('muting a task suppresses optional deliveries but not mandatory ones', async () => {
    const { wsA1Id, actors, prisma } = fx;
    const mute = await fx.ok(actors.level3Lead.token, 'post', '/notifications/mutes', { workspaceId: wsA1Id, resourceType: 'TASK', resourceId: task.id });
    expect(mute.resourceType).toBe('TASK');
    const mutes = await fx.ok(actors.level3Lead.token, 'get', `/notifications/mutes?workspaceId=${wsA1Id}`);
    expect(mutes.map((m: any) => m.id)).toContain(mute.id);

    // Muting an item in another tenant's workspace is refused.
    const foreign = await fx.call(actors.level3Lead.token, 'post', '/notifications/mutes', { workspaceId: fx.wsB1Id, resourceType: 'TASK', resourceId: task.id });
    expect(foreign.status).toBeGreaterThanOrEqual(400);

    const enqueue = async (isMandatory: boolean) => {
      const row = await delivery.enqueueDelivery({
        workspaceId: wsA1Id,
        userId: actors.level3Lead.id,
        eventKey: 'task.updated',
        eventId: crypto.randomUUID(),
        idempotencyKey: `v2-mute:${task.id}:${isMandatory}:${crypto.randomUUID()}`,
        channel: 'IN_APP',
        resourceType: 'TASK',
        resourceId: task.id,
        subject: 'Update',
        payload: { title: 'Task updated', body: 'Something changed', isMandatory },
      });
      await delivery.executeSingleDelivery(row!.id);
      return prisma.notificationDelivery.findUnique({ where: { id: row!.id } });
    };
    const optional = await enqueue(false);
    expect(optional?.status).toBe('SUPPRESSED');
    expect(optional?.errorCode).toBe('RESOURCE_MUTED');
    const mandatory = await enqueue(true);
    expect(mandatory?.status).not.toBe('SUPPRESSED');

    await fx.ok(actors.level3Lead.token, 'delete', `/notifications/mutes/${mute.id}`);
    // Another person cannot remove someone else's mute.
    const again = await fx.ok(actors.level3Lead.token, 'post', '/notifications/mutes', { workspaceId: wsA1Id, resourceType: 'TASK', resourceId: task.id });
    expect((await fx.call(actors.level4Employee.token, 'delete', `/notifications/mutes/${again.id}`)).status).toBe(404);
    await fx.ok(actors.level3Lead.token, 'delete', `/notifications/mutes/${again.id}`);
  });

  it('acknowledgement: listed under needs_ack, only the recipient can acknowledge, then it leaves the view', async () => {
    const { wsA1Id, actors, projPublicId } = fx;
    await engine.dispatch({
      eventKey: 'task.updated',
      eventId: crypto.randomUUID(),
      workspaceId: wsA1Id,
      actorId: actors.orgAOwner.id,
      resourceType: 'TASK',
      resourceId: task.id,
      projectId: projPublicId,
      recipientUserIds: [actors.level3Lead.id],
      requiresAck: true,
      variables: { task_key: task.taskKey, task_title: task.title },
      metadata: { overrideRecipientTypes: ['TARGET_USER'], overrideChannels: ['IN_APP'] },
    });
    const needs = await fx.ok(actors.level3Lead.token, 'get', `/notifications?workspaceId=${wsA1Id}&view=needs_ack`);
    expect(needs.data.length).toBeGreaterThanOrEqual(1);
    const target = needs.data[0];
    expect(target.requiresAck).toBe(true);
    expect(target.acknowledgedAt).toBeNull();

    expect((await fx.call(actors.level4Employee.token, 'post', `/notifications/${target.id}/acknowledge`)).status).toBe(404);
    const acked = await fx.ok(actors.level3Lead.token, 'post', `/notifications/${target.id}/acknowledge`);
    expect(acked.acknowledgedAt).toBeTruthy();
    expect(acked.readAt).toBeTruthy();
    const after = await fx.ok(actors.level3Lead.token, 'get', `/notifications?workspaceId=${wsA1Id}&view=needs_ack`);
    expect(after.data.map((n: any) => n.id)).not.toContain(target.id);

    const important = await fx.call(actors.level3Lead.token, 'get', `/notifications?workspaceId=${wsA1Id}&view=bogus`);
    expect(important.status).toBe(400);
  });

  it('push receipts: only the recipient can confirm, and only acceptance moves to DELIVERED', async () => {
    const { wsA1Id, actors, prisma } = fx;
    const row = await prisma.notificationDelivery.create({
      data: {
        workspaceId: wsA1Id,
        userId: actors.level3Lead.id,
        eventKey: 'task.updated',
        idempotencyKey: `v2-receipt:${crypto.randomUUID()}`,
        channel: 'MOBILE_PUSH',
        recipientMasked: 'device',
        status: 'ACCEPTED',
      },
    });
    expect((await fx.call(actors.level4Employee.token, 'post', '/notifications/push/receipts', { deliveryId: row.id })).status).toBe(404);
    const ok = await fx.ok(actors.level3Lead.token, 'post', '/notifications/push/receipts', { deliveryId: row.id });
    expect(ok).toEqual({ confirmed: true, status: 'DELIVERED' });
    const stored = await prisma.notificationDelivery.findUnique({ where: { id: row.id } });
    expect(stored?.status).toBe('DELIVERED');
    expect(stored?.deliveredAt).toBeTruthy();
  });

  it('device registration: iOS defaults to FCM, one active token per installation, browser needs keys', async () => {
    const { actors, prisma } = fx;
    const fid = `fid_${crypto.randomUUID().replace(/-/g, '')}`;
    const first = await fx.ok(actors.level3Lead.token, 'post', '/notifications/devices', {
      platform: 'IOS',
      token: `fcm-token-${crypto.randomUUID()}`,
      installationId: fid,
      environment: 'staging',
    });
    expect(first.providerType).toBe('FCM');
    const second = await fx.ok(actors.level3Lead.token, 'post', '/notifications/devices', {
      platform: 'IOS',
      token: `fcm-token-${crypto.randomUUID()}`,
      installationId: fid,
    });
    const rows = await prisma.notificationDeviceToken.findMany({ where: { installationId: fid } });
    expect(rows.find((r) => r.id === first.id)?.status).toBe('REVOKED');
    expect(rows.find((r) => r.id === second.id)?.status).toBe('ACTIVE');
    expect(rows.find((r) => r.id === first.id)?.environment).toBe('staging');

    // The same app instance signing in as someone else deactivates the previous account's token.
    const switched = await fx.ok(actors.level4Employee.token, 'post', '/notifications/devices', {
      platform: 'IOS',
      token: `fcm-token-${crypto.randomUUID()}`,
      installationId: fid,
    });
    const afterSwitch = await prisma.notificationDeviceToken.findMany({ where: { installationId: fid, status: 'ACTIVE' } });
    expect(afterSwitch.map((r) => r.id)).toEqual([switched.id]);

    const badWeb = await fx.call(actors.level3Lead.token, 'post', '/notifications/devices', { platform: 'WEB', token: 'https://push.example.test/x' });
    expect(badWeb.status).toBe(400);
    const listed = await fx.ok(actors.level3Lead.token, 'get', '/notifications/devices');
    expect(JSON.stringify(listed)).not.toContain('fcm-token-');
  });

  it('push-status never exposes a VAPID key while web push is off', async () => {
    const status = await fx.ok(fx.actors.level3Lead.token, 'get', '/notifications/push-status');
    expect(status.webPushEnabled).toBe(false);
    expect(status.vapidPublicKey).toBeNull();
  });

  it('no server errors or invalid queries were recorded', () => {
    expect(fx.serverErrors).toEqual([]);
    expect(fx.badQueries).toEqual([]);
  });
});
