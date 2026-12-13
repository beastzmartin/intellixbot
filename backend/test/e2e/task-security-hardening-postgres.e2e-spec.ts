import { HttpStatus } from '@nestjs/common';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { ApprovalsService } from '../../src/modules/approvals/services/approvals.service';

jest.setTimeout(90000);

describe('Task Security Hardening PostgreSQL HTTP E2E', () => {
  let fx: HierarchyRbacFixture;
  let pubListId: string;
  let privListId: string;
  let restrListId: string;
  let statusTodoId: string;
  let statusActiveId: string;
  let statusDoneId: string;
  let approvals: ApprovalsService;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    approvals = fx.app.get(ApprovalsService);

    const { prisma, wsA1Id, projPublicId, projPrivateId, projRestrictedId, actors } = fx;

    const todo =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'NOT_STARTED' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Todo', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      }));
    const active =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'ACTIVE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'In Progress', category: 'ACTIVE', color: '#3b82f6', sortOrder: 2 },
      }));
    const done =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'DONE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 3 },
      }));
    statusTodoId = todo.id;
    statusActiveId = active.id;
    statusDoneId = done.id;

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

    // Make level3Lead & level4Employee explicit MEMBERs of projPublicId so they can collaborate on this project
    for (const uid of [actors.level3Lead.id, actors.level4Employee.id]) {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: projPublicId, userId: uid } },
        create: { workspaceId: wsA1Id, projectId: projPublicId, userId: uid, role: 'MEMBER' },
        update: { role: 'MEMBER' },
      });
    }

    // Create task in PUBLIC project as level4Employee
    const pubCreated = await ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Public Collab Task',
      projectId: projPublicId,
      taskListId: pubListId,
      assigneeIds: [actors.level4Employee.id],
    });
    const pubTaskId = pubCreated.primaryTask.id;

    // level4Employee posts a comment & creates an attachment
    const comment = await ok(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/comments`, {
      content: 'Author original comment',
    });
    const att = await ok(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'spec.txt',
      mimeType: 'text/plain',
      sizeBytes: 128,
      storageKey: `tasks/${pubTaskId}/spec.txt`,
    });

    // Cross-tenant storageKey spoofing must be rejected
    await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'steal.txt',
      mimeType: 'text/plain',
      sizeBytes: 50,
      storageKey: `uploads/${fx.wsB1Id}/secret.txt`,
    }).expect(HttpStatus.FORBIDDEN);

    // Give level3Lead TASK_UPDATE + COMMENT_CREATE + ATTACHMENT_CREATE (standard member edit, NO COMMENT_DELETE / ATTACHMENT_DELETE)
    // Remember level3Lead is TEAM_LEAD/MANAGER; verify level3Lead cannot delete foreign attachment if they lack ATTACHMENT_DELETE!
    // Check permissions: level2Manager/level3Lead might hold COMMENT_DELETE, so test foreign member with custom role without COMMENT_DELETE/ATTACHMENT_DELETE
    // level4Employee already lacks COMMENT_DELETE/ATTACHMENT_DELETE; create a second comment/attachment by level3Lead and let level4Employee try to delete it!
    const leadComment = await ok(actors.level3Lead.token, 'post', `/tasks/${pubTaskId}/comments`, {
      content: 'Lead comment',
    });
    const leadAtt = await ok(actors.level3Lead.token, 'post', `/tasks/${pubTaskId}/attachments`, {
      originalFileName: 'lead-doc.txt',
      mimeType: 'text/plain',
      sizeBytes: 64,
      storageKey: `tasks/${pubTaskId}/lead-doc.txt`,
    });

    // level4Employee has TASK_UPDATE + COMMENT_CREATE + ATTACHMENT_CREATE, NOT COMMENT_DELETE / ATTACHMENT_DELETE -> 403 on foreign delete
    await call(actors.level4Employee.token, 'delete', `/comments/${leadComment.id}`).expect(HttpStatus.FORBIDDEN);
    await call(actors.level4Employee.token, 'delete', `/attachments/${leadAtt.id}`).expect(HttpStatus.FORBIDDEN);
    const dbLeadComment = await prisma.taskComment.findUnique({ where: { id: leadComment.id } });
    const dbLeadAtt = await prisma.taskAttachment.findUnique({ where: { id: leadAtt.id } });
    expect(dbLeadComment?.deletedAt).toBeNull();
    expect(dbLeadAtt?.deletedAt).toBeNull();

    // level4Employee CAN delete their OWN comment & attachment
    await call(actors.level4Employee.token, 'delete', `/comments/${comment.id}`).expect(HttpStatus.OK);
    await call(actors.level4Employee.token, 'delete', `/attachments/${att.id}`).expect(HttpStatus.OK);

    // Moderator (wsAdmin holds COMMENT_DELETE & ATTACHMENT_DELETE) CAN delete lead's comment & attachment
    await call(actors.wsAdmin.token, 'delete', `/comments/${leadComment.id}`).expect(HttpStatus.OK);
    await call(actors.wsAdmin.token, 'delete', `/attachments/${leadAtt.id}`).expect(HttpStatus.OK);

    // Make level4Employee a non-member of projPublicId -> falls back to VIEWER on PUBLIC project
    await prisma.projectMember.deleteMany({ where: { projectId: projPublicId, userId: actors.level4Employee.id } });
    // Grant READ ONLY task view for testing via task watchlist or read scope? level4Employee retains TASK_READ (TEAM/OWN/etc.) and is creator/assignee of pubTaskId
    const viewerDetail = await ok(actors.level4Employee.token, 'get', `/tasks/${pubTaskId}`);
    expect(viewerDetail.actionCapabilities.canView).toBe(true);
    expect(viewerDetail.actionCapabilities.canUpdate).toBe(false);
    expect(viewerDetail.actionCapabilities.canComment).toBe(false);
    expect(viewerDetail.actionCapabilities.canArchive).toBe(false);
    expect(viewerDetail.actionCapabilities.canDelete).toBe(false);

    // Trying to edit, comment, upload, archive, or restore on PUBLIC project as VIEWER -> 403
    await call(actors.level4Employee.token, 'patch', `/tasks/${pubTaskId}`, { title: 'Hijack' }).expect(HttpStatus.FORBIDDEN);
    await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/comments`, { content: 'Blocked' }).expect(HttpStatus.FORBIDDEN);
    await call(actors.level4Employee.token, 'post', `/tasks/${pubTaskId}/archive`).expect(HttpStatus.FORBIDDEN);

    // Create task in PRIVATE project as level2Manager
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
      sizeBytes: 32,
      storageKey: `tasks/${privTaskId}/priv.txt`,
    });

    // Restore membership for level4Employee elsewhere; level4Employee is NOT in projPrivateId or projRestrictedId
    await call(actors.level4Employee.token, 'get', `/tasks/${privTaskId}`).expect(HttpStatus.FORBIDDEN);
    await call(actors.level4Employee.token, 'get', `/attachments/${privAtt.id}/download`).expect(HttpStatus.FORBIDDEN);
    await call(actors.level4Employee.token, 'post', `/tasks/${privTaskId}/time-entries`, {
      startedAt: new Date(Date.now() - 3600_000).toISOString(),
      durationSeconds: 1800,
    }).expect(HttpStatus.FORBIDDEN);

    // Cross-org orgBOwner cannot access anything
    await call(actors.orgBOwner.token, 'get', `/tasks/${privTaskId}`).expect(HttpStatus.FORBIDDEN);

    // Restricted project also blocks non-members
    const restrCreated = await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Restricted Task',
      projectId: projRestrictedId,
      taskListId: restrListId,
    });
    await call(actors.level4Employee.token, 'get', `/tasks/${restrCreated.primaryTask.id}`).expect(HttpStatus.FORBIDDEN);
  });

  it('enforces approval workflow holds, delegation, anti-self-approval, and time tracking anti-self-approval', async () => {
    const { prisma, wsA1Id, projPublicId, actors, call, ok } = fx;

    // Ensure level4Employee & level3Lead & level2Manager are members of pubProjId
    for (const uid of [actors.level4Employee.id, actors.level3Lead.id, actors.level2Manager.id]) {
      await prisma.projectMember.upsert({
        where: { projectId_userId: { projectId: projPublicId, userId: uid } },
        create: { workspaceId: wsA1Id, projectId: projPublicId, userId: uid, role: 'MEMBER' },
        update: { role: 'MEMBER' },
      });
    }

    // Enable approvals in wsA1 and create a COMPLETION workflow assigning level2Manager as approver
    await prisma.workspaceTaskSettings.upsert({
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
    const wf = await prisma.approvalWorkflow.create({
      data: {
        workspaceId: wsA1Id,
        name: 'E2E Gate Workflow',
        module: 'TASK',
        triggerEvent: 'COMPLETION',
        isActive: true,
        publishedVersion: 1,
        requireAllApprovers: true,
        definition: JSON.stringify({
          version: 2,
          method: 'MANUAL',
          levels: [
            {
              nodeId: 'lvl-1',
              name: 'Manager Sign-off',
              mode: 'ANY',
              approvers: [{ type: 'MEMBER', userIds: [actors.level2Manager.id] }],
              independent: true,
              allowDelegation: true,
            },
          ],
          overridable: true,
        }),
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

    // 1. Direct complete returns 400 with APPROVAL_SUBMISSION_REQUIRED
    const blk = await call(actors.level4Employee.token, 'post', `/tasks/${tId}/complete`).expect(HttpStatus.BAD_REQUEST);
    expect(blk.body?.code || blk.body?.error?.code).toBe('APPROVAL_SUBMISSION_REQUIRED');

    // 2. Submit for approval
    const subReq = await ok(actors.level4Employee.token, 'post', `/tasks/${tId}/approvals`, {
      remarks: 'Ready for sign-off',
      workflowId: wf.id,
    });
    expect(['PENDING', 'IN_REVIEW']).toContain(subReq.status);

    // Grant APPROVAL_DELEGATE to level2Manager & APPROVAL_DECIDE to level3Lead and verify delegation + decision
    const leadRole = await prisma.workspaceMembership.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level3Lead.id },
      select: { roleId: true },
    });
    const mgrRole = await prisma.workspaceMembership.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level2Manager.id },
      select: { roleId: true },
    });
    if (mgrRole) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionKey: { roleId: mgrRole.roleId, permissionKey: PermissionKey.APPROVAL_DELEGATE } },
        create: { roleId: mgrRole.roleId, permissionKey: PermissionKey.APPROVAL_DELEGATE, scope: 'ALL' },
        update: { scope: 'ALL' },
      });
    }
    if (leadRole) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionKey: { roleId: leadRole.roleId, permissionKey: PermissionKey.APPROVAL_DECIDE } },
        create: { roleId: leadRole.roleId, permissionKey: PermissionKey.APPROVAL_DECIDE, scope: 'ALL' },
        update: { scope: 'ALL' },
      });
    }

    // level4Employee (performer/requester) cannot self-approve
    await call(actors.level4Employee.token, 'post', `/approvals/${subReq.id}/decision`, {
      decision: 'APPROVE',
    }).expect(HttpStatus.FORBIDDEN);

    // Non-assigned outsider (orgAOwner wasn't on the level seat!) cannot decide unless overriding
    await call(actors.wsAdmin.token, 'post', `/approvals/${subReq.id}/decision`, {
      decision: 'APPROVE',
    }).expect(HttpStatus.FORBIDDEN);

    // level2Manager delegates to level3Lead
    await call(actors.level2Manager.token, 'post', `/approvals/${subReq.id}/delegate`, {
      toUserId: actors.level3Lead.id,
      reason: 'Delegated review',
    }).expect(HttpStatus.OK);

    // Delegated approver level3Lead CAN approve!
    const decided = await ok(actors.level3Lead.token, 'post', `/approvals/${subReq.id}/decision`, {
      decision: 'APPROVE',
      comment: 'Verified and approved',
    });
    expect(decided.status).toBe('APPROVED');

    // 3. Time tracking anti-self-approval: employee with TIME_TRACKING_APPROVE cannot approve own manual log
    const leadRoleId = leadRole?.roleId;
    if (leadRoleId) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionKey: { roleId: leadRoleId, permissionKey: PermissionKey.TIME_TRACKING_APPROVE } },
        create: { roleId: leadRoleId, permissionKey: PermissionKey.TIME_TRACKING_APPROVE, scope: 'ALL' },
        update: { scope: 'ALL' },
      });
    }
    const manualLog = await ok(actors.level3Lead.token, 'post', `/tasks/${tId}/time-entries`, {
      startedAt: new Date(Date.now() - 3600_000).toISOString(),
      durationSeconds: 1800,
      description: 'Manual hours',
    });
    expect(manualLog.approvalStatus).toBe('PENDING_APPROVAL');

    // Editing own time entry stays PENDING_APPROVAL
    const editedLog = await ok(actors.level3Lead.token, 'patch', `/time-entries/${manualLog.id}`, {
      durationSeconds: 2400,
    });
    expect(editedLog.approvalStatus).toBe('PENDING_APPROVAL');

    // Self-approval rejected
    await call(actors.level3Lead.token, 'post', `/time-entries/${manualLog.id}/decision`, {
      decision: 'APPROVE',
    }).expect(HttpStatus.FORBIDDEN);

    // Authorized level2Manager approves lead's entry
    const approvedLog = await ok(actors.level2Manager.token, 'post', `/time-entries/${manualLog.id}/decision`, {
      decision: 'APPROVE',
    });
    expect(approvedLog.approvalStatus).toBe('APPROVED');
  });
});
