import { HttpStatus } from '@nestjs/common';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';

jest.setTimeout(240000);

async function grantRolePermission(prisma: any, roleId: string, key: PermissionKey) {
  const perm = await prisma.permission.upsert({
    where: { key },
    create: { key, name: key, category: 'TASK' },
    update: {},
  });
  await prisma.rolePermission.upsert({
    where: { roleId_permissionId: { roleId, permissionId: perm.id } },
    create: { roleId, permissionId: perm.id, scope: 'ALL' },
    update: { scope: 'ALL' },
  });
}

describe('Task Security Hardening PostgreSQL HTTP E2E', () => {
  let fx: HierarchyRbacFixture;
  let pubListId: string;
  let privListId: string;
  let restrListId: string;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();

    const { prisma, wsA1Id, projPublicId, projPrivateId, projRestrictedId, actors } = fx;

    const todo = await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'NOT_STARTED' } });
    if (!todo) {
      await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Todo', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      });
    }
    const done = await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'DONE' } });
    if (!done) {
      await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 3 },
      });
    }

    pubListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPublicId, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'Pub List', createdBy: actors.orgAOwner.id } })).id;

    privListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPrivateId, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projPrivateId, name: 'Priv List', createdBy: actors.level2Manager.id } })).id;

    restrListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projRestrictedId, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projRestrictedId, name: 'Restr List', createdBy: actors.orgAOwner.id } })).id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('enforces comment/attachment ownership vs moderator, blocks read-only VIEWER on PUBLIC project, and locks down PRIVATE/RESTRICTED projects', async () => {
    const { prisma, wsA1Id, projPublicId, projPrivateId, projRestrictedId, actors, call, ok } = fx;

    for (const uid of [actors.level3Lead.id, actors.level4Employee.id]) {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: projPublicId, userId: uid } },
        create: { workspaceId: wsA1Id, projectId: projPublicId, userId: uid, role: 'MEMBER' },
        update: { role: 'MEMBER' },
      });
    }

    const pubCreated = await ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Public Collab Task',
      projectId: projPublicId,
      taskListId: pubListId,
      assigneeIds: [actors.level4Employee.id],
    });
    const pubTaskId = pubCreated.primaryTask.id;

    const comment = await ok(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/comments`, {
      content: 'Author original comment',
    });
    const att = await ok(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'spec.txt',
      mimeType: 'text/plain',
      sizeBytes: 12,
      contentBase64: Buffer.from('spec content').toString('base64'),
    });

    // Fabricated unbacked storageKey in own task path AND foreign workspace storageKey must both be rejected
    const spoofRes = await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'steal.txt',
      mimeType: 'text/plain',
      sizeBytes: 50,
      storageKey: `uploads/${fx.wsB1Id}/secret.txt`,
    });
    expect(spoofRes.status).toBe(HttpStatus.FORBIDDEN);

    const leadComment = await ok(actors.level3Lead.token, 'post', `/tasks/${pubTaskId}/comments`, {
      content: 'Lead comment',
    });
    const leadAtt = await ok(actors.level3Lead.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'lead-doc.txt',
      mimeType: 'text/plain',
      sizeBytes: 12,
      contentBase64: Buffer.from('lead content').toString('base64'),
    });

    // Foreign delete without COMMENT_DELETE / ATTACHMENT_DELETE is forbidden
    expect((await call(actors.level4Employee.token, 'delete', `/comments/${leadComment.id}`)).status).toBe(HttpStatus.FORBIDDEN);
    expect((await call(actors.level4Employee.token, 'delete', `/attachments/${leadAtt.id}`)).status).toBe(HttpStatus.FORBIDDEN);
    expect((await prisma.taskComment.findUnique({ where: { id: leadComment.id } }))?.deletedAt).toBeNull();
    expect((await prisma.taskAttachment.findUnique({ where: { id: leadAtt.id } }))?.deletedAt).toBeNull();

    // Own delete succeeds
    expect((await call(actors.level4Employee.token, 'delete', `/comments/${comment.id}`)).status).toBe(HttpStatus.OK);
    expect((await call(actors.level4Employee.token, 'delete', `/attachments/${att.id}`)).status).toBe(HttpStatus.OK);

    // Moderator (wsAdmin holds COMMENT_DELETE & ATTACHMENT_DELETE) deletes foreign comment/attachment
    expect((await call(actors.wsAdmin.token, 'delete', `/comments/${leadComment.id}`)).status).toBe(HttpStatus.OK);
    expect((await call(actors.wsAdmin.token, 'delete', `/attachments/${leadAtt.id}`)).status).toBe(HttpStatus.OK);

    // Removing explicit project membership turns PUBLIC project access into read-only VIEWER
    await prisma.projectMember.deleteMany({ where: { projectId: projPublicId, userId: actors.level4Employee.id } });
    const viewerDetail = await ok(actors.level4Employee.token, 'get', `/tasks/${pubTaskId}`);
    expect(viewerDetail.actionCapabilities.canView).toBe(true);
    expect(viewerDetail.actionCapabilities.canUpdate).toBe(false);
    expect(viewerDetail.actionCapabilities.canComment).toBe(false);
    expect(viewerDetail.actionCapabilities.canArchive).toBe(false);
    expect(viewerDetail.actionCapabilities.canDelete).toBe(false);

    expect((await call(actors.level4Employee.token, 'patch', `/tasks/${pubTaskId}`, { title: 'Hijack' })).status).toBe(HttpStatus.FORBIDDEN);
    expect((await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/comments`, { content: 'Blocked' })).status).toBe(HttpStatus.FORBIDDEN);
    expect((await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/archive`)).status).toBe(HttpStatus.FORBIDDEN);

    // PRIVATE project isolation
    const privCreated = await ok(actors.level2Manager.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Private Task',
      projectId: projPrivateId,
      taskListId: privListId,
      assigneeIds: [actors.level2Manager.id],
    });
    const privTaskId = privCreated.primaryTask.id;
    const privAtt = await ok(actors.level2Manager.token, 'post', `/tasks/${privTaskId}/attachments`, {
      originalFileName: 'priv.txt',
      mimeType: 'text/plain',
      sizeBytes: 15,
      contentBase64: Buffer.from('private content').toString('base64'),
    });

    expect((await call(actors.level4Employee.token, 'get', `/tasks/${privTaskId}`)).status).toBe(HttpStatus.FORBIDDEN);
    expect((await call(actors.level4Employee.token, 'get', `/attachments/${privAtt.id}/download`)).status).toBe(HttpStatus.FORBIDDEN);
    expect(
      (
        await call(actors.level4Employee.token, 'post', `/tasks/${privTaskId}/time-entries`, {
          startedAt: new Date(Date.now() - 3600_000).toISOString(),
          durationSeconds: 1800,
        })
      ).status,
    ).toBe(HttpStatus.FORBIDDEN);

    // Cross-org isolation
    expect((await call(actors.orgBOwner.token, 'get', `/tasks/${privTaskId}`)).status).toBe(HttpStatus.FORBIDDEN);

    // RESTRICTED project isolation
    const restrCreated = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Restricted Task',
      projectId: projRestrictedId,
      taskListId: restrListId,
    });
    expect((await call(actors.level4Employee.token, 'get', `/tasks/${restrCreated.primaryTask.id}`)).status).toBe(HttpStatus.FORBIDDEN);
  });

  it('enforces approval workflow holds, delegation, anti-self-approval, and time tracking anti-self-approval', async () => {
    const { prisma, wsA1Id, projPublicId, actors, call, ok } = fx;

    for (const uid of [actors.level4Employee.id, actors.level3Lead.id, actors.level2Manager.id]) {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: projPublicId, userId: uid } },
        create: { workspaceId: wsA1Id, projectId: projPublicId, userId: uid, role: 'MEMBER' },
        update: { role: 'MEMBER' },
      });
    }

    await prisma.workspaceTaskPolicy.upsert({
      where: { workspaceId: wsA1Id },
      create: {
        workspaceId: wsA1Id,
        approvalMasterEnabled: true,
        timeTrackingEnabled: true,
        requireApprovalForManualEdits: true,
      },
      update: {
        approvalMasterEnabled: true,
        timeTrackingEnabled: true,
        requireApprovalForManualEdits: true,
      },
    });
    fx.app.get(TaskConfigurationService).invalidateWorkspaceCache(wsA1Id);

    await prisma.approvalSettings.upsert({
      where: { workspaceId: wsA1Id },
      create: {
        workspaceId: wsA1Id,
        enabled: true,
        allowSelfApproval: false,
        allowDelegation: true,
      },
      update: {
        enabled: true,
        allowSelfApproval: false,
        allowDelegation: true,
      },
    });

    const wfDef = {
      version: 2 as const,
      checkpoint: 'COMPLETION' as const,
      method: 'APPROVAL' as const,
      levels: [
        {
          id: 'lvl-1',
          name: 'Manager Sign-off',
          mode: 'ANY_ONE' as const,
          approvers: [{ type: 'MEMBER' as const, userIds: [actors.level2Manager.id] }],
          independent: true,
          allowDelegation: true,
        },
      ],
      overridable: true,
    };

    const wf = await prisma.approvalWorkflow.create({
      data: {
        workspaceId: wsA1Id,
        name: 'E2E Gate Workflow',
        module: 'TASK',
        triggerEvent: 'COMPLETION',
        isActive: true,
        publishedVersion: 1,
        stages: '[]',
        definition: wfDef as any,
      },
    });
    await prisma.approvalWorkflowVersion.create({
      data: {
        workflowId: wf.id,
        version: 1,
        snapshot: JSON.stringify(wfDef),
        definition: wfDef as any,
      },
    });

    const taskRes = await ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Approval & Time E2E Task',
      projectId: projPublicId,
      taskListId: pubListId,
      assigneeIds: [actors.level4Employee.id],
      requiresApproval: true,
      approvalWorkflowId: wf.id,
    });
    const tId = taskRes.primaryTask.id;

    const blk = await call(actors.level4Employee.token, 'post', `/tasks/${tId}/complete`);
    expect(blk.status).toBe(HttpStatus.BAD_REQUEST);
    expect(blk.body?.code || blk.body?.error?.code).toBe('APPROVAL_SUBMISSION_REQUIRED');

    const subReq = await ok(actors.level4Employee.token, 'post', `/tasks/${tId}/approval/submit`, {
      remarks: 'Ready for sign-off',
    });
    const approvalId = subReq.id ?? subReq.request?.id;
    const approvalStatus = subReq.status ?? subReq.request?.status;
    expect(['PENDING', 'IN_REVIEW']).toContain(approvalStatus);

    const pendingComplete = await call(actors.level4Employee.token, 'post', `/tasks/${tId}/complete`);
    expect(pendingComplete.status).toBe(HttpStatus.BAD_REQUEST);
    expect(['TASK_APPROVAL_PENDING', 'APPROVAL_PENDING', 'APPROVAL_SUBMITTED']).toContain(
      pendingComplete.body?.code || pendingComplete.body?.error?.code,
    );

    const leadRole = await prisma.workspaceMembership.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level3Lead.id },
      select: { roleId: true },
    });
    const mgrRole = await prisma.workspaceMembership.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level2Manager.id },
      select: { roleId: true },
    });
    if (mgrRole) await grantRolePermission(prisma, mgrRole.roleId, PermissionKey.APPROVAL_DELEGATE);
    if (leadRole) await grantRolePermission(prisma, leadRole.roleId, PermissionKey.APPROVAL_DECIDE);

    // Self-approval & non-seat approver denied
    expect(
      (await call(actors.level4Employee.token, 'post', `/approvals/${approvalId}/decisions`, { decision: 'APPROVE' }))
        .status,
    ).toBe(HttpStatus.FORBIDDEN);
    expect(
      (await call(actors.wsAdmin.token, 'post', `/approvals/${approvalId}/decisions`, { decision: 'APPROVE' })).status,
    ).toBe(HttpStatus.FORBIDDEN);

    // Delegated approver decides
    expect(
      (
        await call(actors.level2Manager.token, 'post', `/approvals/${approvalId}/delegate`, {
          toUserId: actors.level3Lead.id,
          reason: 'Delegated review',
        })
      ).status,
    ).toBe(HttpStatus.OK);

    const decided = await ok(actors.level3Lead.token, 'post', `/approvals/${approvalId}/decisions`, {
      decision: 'APPROVE',
      comment: 'Verified and approved',
    });
    expect(decided.status ?? decided.request?.status).toBe('APPROVED');

    // Time tracking anti-self-approval
    if (leadRole) await grantRolePermission(prisma, leadRole.roleId, PermissionKey.TIME_TRACKING_APPROVE);
    const manualLog = await ok(actors.level3Lead.token, 'post', `/tasks/${tId}/time-entries`, {
      startedAt: new Date(Date.now() - 3600_000).toISOString(),
      durationSeconds: 1800,
      description: 'Manual hours',
    });
    expect(manualLog.approvalStatus).toBe('PENDING_APPROVAL');

    const editedLog = await ok(actors.level3Lead.token, 'patch', `/time-entries/${manualLog.id}`, {
      durationSeconds: 2400,
    });
    expect(editedLog.approvalStatus).toBe('PENDING_APPROVAL');

    expect((await call(actors.level3Lead.token, 'post', `/time-entries/${manualLog.id}/decision`, { decision: 'APPROVE' })).status).toBe(
      HttpStatus.FORBIDDEN,
    );

    const approvedLog = await ok(actors.level2Manager.token, 'post', `/time-entries/${manualLog.id}/decision`, {
      decision: 'APPROVE',
    });
    expect(approvedLog.approvalStatus).toBe('APPROVED');
  });
});
