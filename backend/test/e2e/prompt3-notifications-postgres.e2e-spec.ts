import { HttpStatus } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { NotificationEngineService } from '../../src/modules/notifications/services/notification-engine.service';
import { NotificationDeliveryService } from '../../src/modules/notifications/services/notification-delivery.service';
import { NotificationTemplateService } from '../../src/modules/notifications/services/notification-template.service';
import { NotificationPolicyService } from '../../src/modules/notifications/services/notification-policy.service';

jest.setTimeout(60000);

describe('Prompt 3 PostgreSQL E2E: Notifications Privacy, Aliases, Outbox & Revocation', () => {
  let fx: HierarchyRbacFixture;
  let outbox: OutboxService;
  let engine: NotificationEngineService;
  let delivery: NotificationDeliveryService;
  let templates: NotificationTemplateService;
  let policy: NotificationPolicyService;
  let statusTodo: any;
  let statusActive: any;
  let privList: any;
  let pubList: any;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    outbox = fx.app.get(OutboxService);
    engine = fx.app.get(NotificationEngineService);
    delivery = fx.app.get(NotificationDeliveryService);
    templates = fx.app.get(NotificationTemplateService);
    policy = fx.app.get(NotificationPolicyService);

    const { prisma, wsA1Id, projPrivateId, projPublicId, actors } = fx;
    statusTodo =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'TODO' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'To Do', category: 'TODO', color: '#64748b', sortOrder: 1, isDefault: true },
      }));
    statusActive =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'ACTIVE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'In Progress', category: 'ACTIVE', color: '#3b82f6', sortOrder: 2 },
      }));
    privList =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPrivateId } })) ||
      (await prisma.taskList.create({
        data: { workspaceId: wsA1Id, projectId: projPrivateId, name: 'Private Backlog', sortOrder: 1, createdBy: actors.level2Manager.id },
      }));
    pubList =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPublicId } })) ||
      (await prisma.taskList.create({
        data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'Public Backlog', sortOrder: 1, createdBy: actors.level2Manager.id },
      }));
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('routes canonical & legacy status-change events with template/prefs, suppresses actor, and excludes non-member ADMIN & empty-scope guest', async () => {
    const { prisma, wsA1Id, projPrivateId, actors } = fx;

    // 1. Add level3Lead as explicit member of PRIVATE project; keep wsAdmin & guestEmpty OUT
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projPrivateId, userId: actors.level3Lead.id } },
      create: { workspaceId: wsA1Id, projectId: projPrivateId, userId: actors.level3Lead.id, role: 'MEMBER' },
      update: {},
    });

    // Ensure workspace has IN_APP enabled & includes WORKSPACE_ADMINS in event config to prove recipient intersection still blocks non-member wsAdmin!
    await prisma.notificationWorkspaceEventConfig.upsert({
      where: { workspaceId_eventKey: { workspaceId: wsA1Id, eventKey: 'task.status.changed' } },
      create: {
        workspaceId: wsA1Id,
        eventKey: 'task.status.changed',
        enabled: true,
        inAppEnabled: true,
        emailEnabled: false,
        whatsappEnabled: false,
        pushEnabled: false,
        recipientTypesJson: JSON.stringify(['TASK_ASSIGNEE', 'TASK_CREATOR', 'TASK_WATCHERS', 'WORKSPACE_ADMINS']),
      },
      update: {
        enabled: true,
        inAppEnabled: true,
        recipientTypesJson: JSON.stringify(['TASK_ASSIGNEE', 'TASK_CREATOR', 'TASK_WATCHERS', 'WORKSPACE_ADMINS']),
      },
    });

    // Save a custom IN_APP template for task.status.changed
    await templates.upsertTemplate(
      { userId: actors.level2Manager.id, isPlatformAdmin: true },
      {
        workspaceId: wsA1Id,
        eventKey: 'task.status.changed',
        channel: 'IN_APP',
        language: 'en',
        name: 'Custom PG Status Template',
        titleTemplate: 'PG Custom [{{task_status}}]: {{task_title}}',
        bodyTemplate: 'Status moved to {{task_status}} by {{assigned_by}}',
      },
    );

    // Create a task inside the PRIVATE project
    const numSuffix = Number(Date.now().toString().slice(-5));
    const privTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projPrivateId,
        taskListId: privList.id,
        statusId: statusTodo.id,
        taskNumber: numSuffix,
        taskKey: `PRIV-${numSuffix}`,
        title: 'Confidential Private Project Task',
        createdBy: actors.level2Manager.id,
        ownerId: actors.level2Manager.id,
      },
    });
    await prisma.taskAssignment.create({
      data: { workspaceId: wsA1Id, taskId: privTask.id, userId: actors.privateCreator.id, assignedBy: actors.level2Manager.id },
    });
    await prisma.taskWatcher.create({
      data: { workspaceId: wsA1Id, taskId: privTask.id, userId: actors.level3Lead.id },
    });

    // 2. Dispatch legacy alias 'task.status_changed' with shared eventId (simulating queued/legacy producer)
    // AND assert actor (level2Manager) is suppressed, privateCreator + level3Lead receive the templated notification,
    // and non-member wsAdmin + guestEmpty receive ZERO!
    const sharedEventId = crypto.randomUUID();
    await engine.dispatch({
      eventKey: 'task.status_changed',
      eventId: sharedEventId,
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'TASK',
      resourceId: privTask.id,
      projectId: projPrivateId,
      variables: {
        task_key: privTask.taskKey,
        task_title: privTask.title,
        task_status: statusActive!.name,
      },
    });

    // Simulate duplicate/canonical delivery after restart for the exact same logical eventId
    await engine.dispatch({
      eventKey: 'task.status.changed',
      eventId: sharedEventId,
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'TASK',
      resourceId: privTask.id,
      projectId: projPrivateId,
      variables: {
        task_key: privTask.taskKey,
        task_title: privTask.title,
        task_status: statusActive!.name,
      },
    });

    const deliveredRows = await prisma.notification.findMany({
      where: { resourceId: privTask.id },
      orderBy: { createdAt: 'asc' },
    });

    const recipientIds = deliveredRows.map((r) => r.recipientUserId).sort();
    // Permitted assignee (privateCreator) + watcher (level3Lead) + workspace owner (orgAOwner who has Workspace Owner project access)
    expect(recipientIds).toEqual(
      [actors.level3Lead.id, actors.privateCreator.id, actors.orgAOwner.id].sort(),
    );
    expect(recipientIds).not.toContain(actors.level2Manager.id); // actor suppressed
    expect(recipientIds).not.toContain(actors.wsAdmin.id); // non-member ADMIN excluded from PRIVATE project
    expect(recipientIds).not.toContain(actors.guestEmpty.id); // scopedProjectIds: '[]' excluded

    // Chosen custom template & canonical key recorded cleanly (exactly 1 per allowed recipient!)
    for (const n of deliveredRows) {
      expect(n.eventKey).toBe('task.status.changed');
      expect(n.title).toContain(`PG Custom [${statusActive!.name}]`);
    }

    // Preference suppression check: turn OFF IN_APP for task.status.changed for privateCreator and re-dispatch with new eventId
    await policy.updateUserPreferences(actors.privateCreator.id, [
      {
        workspaceId: wsA1Id,
        channel: 'IN_APP',
        category: 'STATUS_CHANGE',
        eventKey: 'task.status.changed',
        enabled: false,
      },
    ]);
    await engine.dispatch({
      eventKey: 'task.status.changed',
      eventId: crypto.randomUUID(),
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'TASK',
      resourceId: privTask.id,
      projectId: projPrivateId,
      variables: {
        task_key: privTask.taskKey,
        task_title: privTask.title,
        task_status: statusActive!.name,
      },
    });

    const afterPrefRows = await prisma.notification.findMany({
      where: { resourceId: privTask.id, recipientUserId: actors.privateCreator.id },
    });
    expect(afterPrefRows).toHaveLength(1); // No second notification after opting out!
  });

  it('restricts PRIVATE idea notifications strictly to the author, excluding followers, reviewers, and admins', async () => {
    const { prisma, wsA1Id, actors } = fx;

    const idea = await prisma.workspaceIdea.create({
      data: {
        workspaceId: wsA1Id,
        title: 'Private Author-Only Secret Idea',
        description: 'Only author should ever get notified',
        visibility: 'PRIVATE',
        authorId: actors.level3Lead.id,
        assigneeId: actors.privateCreator.id,
        reviewerId: actors.wsAdmin.id,
      },
    });
    await prisma.ideaFollower.create({
      data: { ideaId: idea.id, userId: actors.privateCreator.id },
    });

    await engine.dispatch({
      eventKey: 'idea.comment.added',
      eventId: crypto.randomUUID(),
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'IDEA',
      resourceId: idea.id,
      recipientUserIds: [actors.level3Lead.id, actors.privateCreator.id, actors.wsAdmin.id],
      variables: {
        idea_title: idea.title,
        comment_preview: 'Secret comment',
      },
    });

    const ideaNotifs = await prisma.notification.findMany({ where: { resourceId: idea.id } });
    expect(ideaNotifs.map((n) => n.recipientUserId)).toEqual([actors.level3Lead.id]);
  });

  it('prevents outbox duplicate processing after worker restart and hides/suppresses private notifications upon member removal', async () => {
    const { prisma, wsA1Id, projPrivateId, projPublicId, actors } = fx;

    // 1. Outbox transactional persistence -> single delivery across back-to-back / restarting poller invocations
    const txEvent = await prisma.$transaction(async (tx) => {
      return outbox.recordEvent(
        {
          eventType: 'task.status.changed',
          workspaceId: wsA1Id,
          actorId: actors.level2Manager.id,
          resourceType: 'project',
          resourceId: projPublicId,
          resourceVersion: 1,
          data: { __engineDispatched: true },
        },
        tx,
      );
    });

    const beforeRow = await prisma.outboxEvent.findUnique({ where: { id: txEvent.eventId } });
    expect(beforeRow?.status).toBe('PENDING');

    const firstProcessed = await outbox.processPendingEvents();
    const secondProcessed = await outbox.processPendingEvents();
    expect(firstProcessed).toBeGreaterThanOrEqual(1);
    expect(secondProcessed).toBe(0);

    const afterRow = await prisma.outboxEvent.findUnique({ where: { id: txEvent.eventId } });
    expect(afterRow?.status).toBe('PUBLISHED');
    expect(afterRow?.attempts).toBe(1);

    // 2. Post-removal revocation check for inbox, unread count, scheduled deferred delivery, and deep link
    const baseNum = Number(Date.now().toString().slice(-5)) + 10000;
    const privTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projPrivateId,
        taskListId: privList.id,
        statusId: statusTodo.id,
        taskNumber: baseNum + 1,
        taskKey: `REV-${baseNum + 1}`,
        title: 'Revocation Target Private Task',
        createdBy: actors.level2Manager.id,
        ownerId: actors.level2Manager.id,
      },
    });
    const pubTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        projectId: projPublicId,
        taskListId: pubList.id,
        statusId: statusTodo.id,
        taskNumber: baseNum + 2,
        taskKey: `PUB-${baseNum + 2}`,
        title: 'Remaining Visible Public Task',
        createdBy: actors.level2Manager.id,
        ownerId: actors.level2Manager.id,
      },
    });

    // Ensure level3Lead has active membership in projPrivateId + assignments on both tasks initially
    await prisma.notification.deleteMany({ where: { recipientUserId: actors.level3Lead.id, workspaceId: wsA1Id } });
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projPrivateId, userId: actors.level3Lead.id } },
      create: { workspaceId: wsA1Id, projectId: projPrivateId, userId: actors.level3Lead.id, role: 'MEMBER' },
      update: {},
    });
    await prisma.taskAssignment.createMany({
      data: [
        { workspaceId: wsA1Id, taskId: privTask.id, userId: actors.level3Lead.id, assignedBy: actors.level2Manager.id },
        { workspaceId: wsA1Id, taskId: pubTask.id, userId: actors.level3Lead.id, assignedBy: actors.level2Manager.id },
      ],
      skipDuplicates: true,
    });

    // Dispatch one private IN_APP + one public IN_APP notification to level3Lead
    await engine.dispatch({
      eventKey: 'task.updated',
      eventId: crypto.randomUUID(),
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'TASK',
      resourceId: privTask.id,
      projectId: projPrivateId,
      recipientUserIds: [actors.level3Lead.id],
      variables: { task_key: privTask.taskKey, task_title: privTask.title },
      metadata: { overrideRecipientTypes: ['TARGET_USER'], overrideChannels: ['IN_APP'] },
    });
    await engine.dispatch({
      eventKey: 'task.updated',
      eventId: crypto.randomUUID(),
      workspaceId: wsA1Id,
      actorId: actors.level2Manager.id,
      resourceType: 'TASK',
      resourceId: pubTask.id,
      projectId: projPublicId,
      recipientUserIds: [actors.level3Lead.id],
      variables: { task_key: pubTask.taskKey, task_title: pubTask.title },
      metadata: { overrideRecipientTypes: ['TARGET_USER'], overrideChannels: ['IN_APP'] },
    });

    // Also enqueue a due SCHEDULED delivery on privTask BEFORE removal
    const queuedPrivDelivery = await delivery.enqueueDelivery({
      workspaceId: wsA1Id,
      userId: actors.level3Lead.id,
      eventKey: 'task.updated',
      eventId: crypto.randomUUID(),
      idempotencyKey: `sched-revoke:${privTask.id}:${Date.now()}`,
      channel: 'IN_APP',
      resourceType: 'TASK',
      resourceId: privTask.id,
      subject: 'Should Be Suppressed On Revocation',
      payload: {
        title: 'Secret Deferred Update',
        body: 'Should never be inserted into notifications after removal',
        projectId: projPrivateId,
      },
      scheduledFor: new Date(Date.now() - 1000),
    });
    await prisma.notificationDelivery.update({
      where: { id: queuedPrivDelivery!.id },
      data: { status: 'SCHEDULED', scheduledFor: new Date(Date.now() - 1000) },
    });

    // Check pre-removal inbox & badge count = 2
    const inboxBefore = await fx.ok(actors.level3Lead.token, 'get', `/notifications?workspaceId=${wsA1Id}`);
    expect(inboxBefore.meta.total).toBe(2);
    const badgeBefore = await fx.ok(actors.level3Lead.token, 'get', `/notifications/unread-count?workspaceId=${wsA1Id}`);
    expect(badgeBefore.unreadCount).toBe(2);

    const privNotifRow = inboxBefore.data.find((n: any) => n.resourceId === privTask.id);
    expect(privNotifRow).toBeDefined();

    // NOW remove level3Lead from the PRIVATE project!
    await prisma.projectMember.deleteMany({
      where: { projectId: projPrivateId, userId: actors.level3Lead.id },
    });

    // Execute queued delivery after removal -> MUST be SUPPRESSED without creating IN_APP notification!
    await delivery.executeSingleDelivery(queuedPrivDelivery!.id);
    const afterExecDeliv = await prisma.notificationDelivery.findUnique({ where: { id: queuedPrivDelivery!.id } });
    expect(afterExecDeliv?.status).toBe('SUPPRESSED');
    expect(afterExecDeliv?.errorCategory).toBe('AUTHZ');

    // Inbox list now hides the private notification and recomputes unread count to 1 (public task remains!)
    const inboxAfter = await fx.ok(actors.level3Lead.token, 'get', `/notifications?workspaceId=${wsA1Id}`);
    expect(inboxAfter.meta.total).toBe(1);
    expect(inboxAfter.data[0].resourceId).toBe(pubTask.id);

    const badgeAfter = await fx.ok(actors.level3Lead.token, 'get', `/notifications/unread-count?workspaceId=${wsA1Id}`);
    expect(badgeAfter.unreadCount).toBe(1);

    // Opening revoked notification preview/deep-link is denied with 403
    const openRevoked = await fx.call(actors.level3Lead.token, 'get', `/notifications/${privNotifRow.id}`);
    expect(openRevoked.status).toBe(HttpStatus.FORBIDDEN);
  });
});
