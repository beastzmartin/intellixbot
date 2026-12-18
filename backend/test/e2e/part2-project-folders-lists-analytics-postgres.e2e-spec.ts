/**
 * Part 2 Regression & Security E2E Suite (Real PostgreSQL + HTTP):
 * Validates SEC-01 (FoldersService), SEC-02 (TaskListsService), SEC-03 & SEC-04 (AnalyticsService),
 * centralized ProjectAccessService / readableTaskWhere policies, custom roles, inherited org access,
 * removed/expired/suspended memberships, restricted external roles, M2M TaskDepartment, projectless tasks,
 * date filters, and atomic transaction rollbacks.
 */
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';

jest.setTimeout(240000);

describe('Part 2 Security: Folders, Task Lists, Project Visibility & Analytics (PostgreSQL, HTTP)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let todoStatusId: string;
  let doneStatusId: string;
  let foreignStatusId: string;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);

    const existingTodo = await fx.prisma.taskStatus.findFirst({
      where: { workspaceId: fx.wsA1Id, projectId: null, category: 'NOT_STARTED' },
    });
    todoStatusId = existingTodo
      ? existingTodo.id
      : (
          await fx.prisma.taskStatus.create({
            data: {
              workspaceId: fx.wsA1Id,
              name: 'Todo',
              category: 'NOT_STARTED',
              color: '#64748b',
              sortOrder: 1,
              isDefault: true,
            },
          })
        ).id;

    const existingDone = await fx.prisma.taskStatus.findFirst({
      where: { workspaceId: fx.wsA1Id, projectId: null, category: 'DONE' },
    });
    doneStatusId = existingDone
      ? existingDone.id
      : (
          await fx.prisma.taskStatus.create({
            data: {
              workspaceId: fx.wsA1Id,
              name: 'Done',
              category: 'DONE',
              color: '#16a34a',
              sortOrder: 2,
            },
          })
        ).id;

    foreignStatusId = (
      await fx.prisma.taskStatus.create({
        data: {
          workspaceId: fx.wsB1Id,
          name: 'Beta Custom',
          category: 'NOT_STARTED',
          color: '#3b82f6',
          sortOrder: 1,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  afterEach(() => {
    expect([...new Set(fx.badQueries.splice(0))]).toEqual([]);
    expect([...new Set(fx.serverErrors.splice(0))]).toEqual([]);
  });

  it('SEC-01 & SEC-02: blocks cross-workspace, unauthorized PRIVATE/RESTRICTED, VIEWER, GUEST, and CLIENT access across Folders & TaskLists', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const privOwnerToken = fx.actors.privateCreator.token;

    // Seed folder + list in PRIVATE and PUBLIC projects
    const privFolder = await fx.ok(
      privOwnerToken,
      'post',
      `/projects/${fx.projPrivateId}/folders`,
      {
        name: 'Secret M&A Folder',
      },
    );
    const privList = await fx.ok(
      privOwnerToken,
      'post',
      `/projects/${fx.projPrivateId}/task-lists`,
      {
        name: 'Secret Deal List',
        folderId: privFolder.id,
      },
    );
    const restrictedFolder = await fx.ok(
      ownerToken,
      'post',
      `/projects/${fx.projRestrictedId}/folders`,
      { name: 'Restricted Folder' },
    );
    const restrictedList = await fx.ok(
      ownerToken,
      'post',
      `/projects/${fx.projRestrictedId}/task-lists`,
      { name: 'Restricted List', folderId: restrictedFolder.id },
    );
    const pubFolder = await fx.ok(ownerToken, 'post', `/projects/${fx.projPublicId}/folders`, {
      name: 'Public Folder',
    });
    const pubList = await fx.ok(ownerToken, 'post', `/projects/${fx.projPublicId}/task-lists`, {
      name: 'Public List',
      folderId: pubFolder.id,
    });

    // External collaborator scoped strictly to projPublicId
    const collab = await (async () => {
      const phone = '+12025559901';
      await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/people/accounts`, {
        accountType: 'PROJECT_COLLABORATOR',
        fullName: 'Scoped Collab',
        phoneNumber: phone,
        activationMethod: 'DIRECT',
        projectIds: [fx.projPublicId],
      });
      // Login via test OTP
      fx.limiter.memoryStore.clear();
      const ch = await fx.call('', 'post', '/auth/send-otp', { phoneNumber: phone });
      fx.limiter.memoryStore.clear();
      const ver = await fx.call('', 'post', '/auth/verify-otp', {
        challengeId: ch.body.data.challengeId,
        otp: '246810',
      });
      return {
        id: ver.body.data.user.id as string,
        token: ver.body.data.tokens.accessToken as string,
      };
    })();

    // PermissionScope.ALL wsAdmin (non-member of projPrivateId), orgBOwner, guestEmpty, externalClient must NOT touch private/restricted resources
    for (const deniedToken of [
      fx.actors.orgBOwner.token,
      fx.actors.wsAdmin.token,
      fx.actors.guestEmpty.token,
      fx.actors.externalClient.token,
      collab.token,
    ]) {
      expect(
        (await fx.call(deniedToken, 'get', `/projects/${fx.projPrivateId}/folders`)).status,
      ).toBe(403);
      expect((await fx.call(deniedToken, 'get', `/folders/${privFolder.id}`)).status).toBe(403);
      expect(
        (await fx.call(deniedToken, 'patch', `/folders/${privFolder.id}`, { name: 'Hacked' }))
          .status,
      ).toBe(403);
      expect(
        (
          await fx.call(deniedToken, 'post', `/folders/${privFolder.id}/move`, {
            targetProjectId: fx.projPublicId,
          })
        ).status,
      ).toBe(403);
      expect((await fx.call(deniedToken, 'delete', `/folders/${privFolder.id}`)).status).toBe(403);

      expect(
        (await fx.call(deniedToken, 'get', `/projects/${fx.projPrivateId}/task-lists`)).status,
      ).toBe(403);
      expect((await fx.call(deniedToken, 'get', `/task-lists/${privList.id}`)).status).toBe(403);
      expect(
        (await fx.call(deniedToken, 'patch', `/task-lists/${privList.id}`, { name: 'Hacked' }))
          .status,
      ).toBe(403);
      expect(
        (
          await fx.call(deniedToken, 'post', `/task-lists/${privList.id}/move`, {
            targetProjectId: fx.projPublicId,
          })
        ).status,
      ).toBe(403);
      expect((await fx.call(deniedToken, 'delete', `/task-lists/${privList.id}`)).status).toBe(403);
    }

    // Collaborator and employee VIEWER on RESTRICTED/PUBLIC cannot read RESTRICTED when excluded or mutate PUBLIC folders/lists
    expect(
      (await fx.call(collab.token, 'get', `/projects/${fx.projPublicId}/folders`)).status,
    ).toBe(200);
    expect(
      (
        await fx.call(collab.token, 'post', `/projects/${fx.projPublicId}/folders`, {
          name: 'No Write',
        })
      ).status,
    ).toBe(403);
    expect((await fx.call(collab.token, 'get', `/folders/${restrictedFolder.id}`)).status).toBe(
      403,
    );
    expect((await fx.call(collab.token, 'get', `/task-lists/${restrictedList.id}`)).status).toBe(
      403,
    );
    expect(
      (await fx.call(fx.actors.externalClient.token, 'get', `/workspaces/${fx.wsA1Id}/inbox`))
        .status,
    ).toBe(403);

    // Personal Inbox isolation: wsAdmin/orgAOwner cannot read/edit employee's personal Inbox
    const empInbox = await fx.ok(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/inbox`,
    );
    expect(
      (await fx.call(fx.actors.wsAdmin.token, 'get', `/task-lists/${empInbox.id}`)).status,
    ).toBe(403);
    expect(
      (
        await fx.call(fx.actors.wsAdmin.token, 'patch', `/task-lists/${empInbox.id}`, {
          name: 'Hijacked',
        })
      ).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.wsAdmin.token, 'delete', `/task-lists/${empInbox.id}`)).status,
    ).toBe(400);

    // Even wsAdmin who holds PermissionScope.ALL cannot move a list OUT of public into PRIVATE where they aren't a member
    expect(
      (
        await fx.call(fx.actors.wsAdmin.token, 'post', `/task-lists/${pubList.id}/move`, {
          targetProjectId: fx.projPrivateId,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fx.call(fx.actors.wsAdmin.token, 'post', `/folders/${pubFolder.id}/move`, {
          targetProjectId: fx.projPrivateId,
        })
      ).status,
    ).toBe(403);

    // Custom role with FOLDER_* permissions (without TASK_CREATE) can create/update/delete folders in PUBLIC project
    const customFolderRole = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'Folder Organizer Custom',
      permissionConfigs: [
        { key: 'workspace.read', granted: true, scope: 'ALL' },
        { key: 'project.read', granted: true, scope: 'ALL' },
        { key: 'folder.read', granted: true, scope: 'ALL' },
        { key: 'folder.create', granted: true, scope: 'ALL' },
        { key: 'folder.update', granted: true, scope: 'ALL' },
        { key: 'folder.delete', granted: true, scope: 'ALL' },
      ],
    });
    const prevRole = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: {
        workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      },
      select: { roleId: true },
    });
    await fx.prisma.workspaceMembership.update({
      where: {
        workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
      },
      data: { roleId: customFolderRole.id },
    });
    // Grant PUBLIC project MEMBER access explicitly so teamAccess ASSIGNED still opens projPublicId cleanly
    const pubMem = await fx.prisma.projectMember.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        userId: fx.actors.level4Employee.id,
        role: 'MEMBER',
        isDirect: true,
        directRole: 'MEMBER',
        addedBy: fx.actors.orgAOwner.id,
      },
    });
    authz.invalidatePermissionCache(fx.wsA1Id, fx.actors.level4Employee.id);

    try {
      const customCreated = await fx.ok(
        fx.actors.level4Employee.token,
        'post',
        `/projects/${fx.projPublicId}/folders`,
        { name: 'Custom Role Folder' },
      );
      expect(customCreated.name).toBe('Custom Role Folder');
      await fx.ok(fx.actors.level4Employee.token, 'delete', `/folders/${customCreated.id}`);
      // Still strictly blocked on projPrivateId
      expect(
        (
          await fx.call(
            fx.actors.level4Employee.token,
            'get',
            `/projects/${fx.projPrivateId}/folders`,
          )
        ).status,
      ).toBe(403);
    } finally {
      await fx.prisma.projectMember.delete({ where: { id: pubMem.id } });
      await fx.prisma.workspaceMembership.update({
        where: {
          workspaceId_userId: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
        },
        data: { roleId: prevRole.roleId },
      });
      authz.invalidatePermissionCache(fx.wsA1Id, fx.actors.level4Employee.id);
    }
  });

  it('SEC-01 & SEC-02: validates depth, cycles, defaultStatusId, atomic rollback on invalid move, and recursive folder cascade', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const srcProj = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Source Ops Project',
      identifierPrefix: 'SOP',
      visibility: 'PUBLIC',
    });
    const destProj = await fx.ok(ownerToken, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Strict Dest Project',
      identifierPrefix: 'SDP',
      visibility: 'PRIVATE',
      taskAssignmentPolicy: 'PROJECT_MEMBERS_ONLY',
    });

    const srcSpecificStatus = await fx.prisma.taskStatus.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: srcProj.id,
        name: 'Source Custom Active',
        category: 'ACTIVE',
        color: '#8b5cf6',
        sortOrder: 50,
      },
    });
    await fx.prisma.taskStatus.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: destProj.id,
        name: 'Dest In Progress',
        category: 'ACTIVE',
        color: '#2563eb',
        sortOrder: 10,
      },
    });

    // Build 4-level folder chain F1 -> F2 -> F3 -> F4 + List inside F3 + Task + Subtask
    const f1 = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/folders`, { name: 'F1' });
    const f2 = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/folders`, {
      name: 'F2',
      parentFolderId: f1.id,
    });
    const f3 = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/folders`, {
      name: 'F3',
      parentFolderId: f2.id,
    });
    const f4 = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/folders`, {
      name: 'F4',
      parentFolderId: f3.id,
    });
    const f5 = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/folders`, {
      name: 'F5',
      parentFolderId: f4.id,
    });

    // Depth 6 rejected
    const depth6 = await fx.call(ownerToken, 'post', `/projects/${srcProj.id}/folders`, {
      name: 'F6 Too Deep',
      parentFolderId: f5.id,
    });
    expect(depth6.status).toBe(400);
    expect(JSON.stringify(depth6.body)).toContain('FOLDER_MAX_DEPTH_EXCEEDED');

    // Circular reparent F1 under F3 rejected
    const cycleRes = await fx.call(ownerToken, 'post', `/folders/${f1.id}/move`, {
      targetParentFolderId: f3.id,
    });
    expect(cycleRes.status).toBe(400);
    expect(JSON.stringify(cycleRes.body)).toContain('FOLDER_CYCLE_DETECTED');

    // Cross-project parent rejected
    const crossParent = await fx.call(ownerToken, 'post', `/projects/${destProj.id}/folders`, {
      name: 'Bad Parent',
      parentFolderId: f1.id,
    });
    expect(crossParent.status).toBe(400);

    // Invalid defaultStatusId rejected on create & update (cross-workspace and cross-project)
    const badStatusCreate = await fx.call(
      ownerToken,
      'post',
      `/projects/${destProj.id}/task-lists`,
      {
        name: 'Invalid Status List',
        defaultStatusId: foreignStatusId,
      },
    );
    expect(badStatusCreate.status).toBe(400);
    expect(JSON.stringify(badStatusCreate.body)).toContain('INVALID_DEFAULT_STATUS');

    const badStatusCrossProj = await fx.call(
      ownerToken,
      'post',
      `/projects/${destProj.id}/task-lists`,
      {
        name: 'Other Project Status',
        defaultStatusId: srcSpecificStatus.id,
      },
    );
    expect(badStatusCrossProj.status).toBe(400);

    const nestedList = await fx.ok(ownerToken, 'post', `/projects/${srcProj.id}/task-lists`, {
      name: 'Deep Nested List',
      folderId: f3.id,
      defaultStatusId: srcSpecificStatus.id,
    });
    expect(
      (
        await fx.call(ownerToken, 'patch', `/task-lists/${nestedList.id}`, {
          defaultStatusId: foreignStatusId,
        })
      ).status,
    ).toBe(400);

    // Create task assigned to non-member of destProj + subtask
    const parentTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: srcProj.id,
        taskListId: nestedList.id,
        taskNumber: 7001,
        taskKey: 'SOP-7001',
        title: 'Assigned Ineligible Task',
        statusId: srcSpecificStatus.id,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
        visibility: 'CLIENT_VISIBLE',
        assignments: {
          create: {
            workspaceId: fx.wsA1Id,
            userId: fx.actors.level4Employee.id,
            assignedBy: fx.actors.orgAOwner.id,
          },
        },
      },
    });
    const childTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: srcProj.id,
        taskListId: nestedList.id,
        parentTaskId: parentTask.id,
        taskNumber: 7002,
        taskKey: 'SOP-7002',
        title: 'Child Task',
        statusId: srcSpecificStatus.id,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
      },
    });

    // Attempt moving folder F1 -> destProj: must FAIL atomically because level4Employee is not a member of destProj
    const failedMove = await fx.call(ownerToken, 'post', `/folders/${f1.id}/move`, {
      targetProjectId: destProj.id,
    });
    expect(failedMove.status).toBeGreaterThanOrEqual(400);
    // Verify ZERO partial mutations across folder, descendants, task list, and tasks
    expect((await fx.prisma.folder.findUniqueOrThrow({ where: { id: f1.id } })).projectId).toBe(
      srcProj.id,
    );
    expect((await fx.prisma.folder.findUniqueOrThrow({ where: { id: f3.id } })).projectId).toBe(
      srcProj.id,
    );
    expect(
      (await fx.prisma.taskList.findUniqueOrThrow({ where: { id: nestedList.id } })).projectId,
    ).toBe(srcProj.id);
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: parentTask.id } })).projectId,
    ).toBe(srcProj.id);
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: childTask.id } })).projectId,
    ).toBe(srcProj.id);

    // Same atomic protection on TaskList move directly
    const failedListMove = await fx.call(ownerToken, 'post', `/task-lists/${nestedList.id}/move`, {
      targetProjectId: destProj.id,
    });
    expect(failedListMove.status).toBe(409);
    expect(
      (await fx.prisma.taskList.findUniqueOrThrow({ where: { id: nestedList.id } })).projectId,
    ).toBe(srcProj.id);
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: parentTask.id } })).projectId,
    ).toBe(srcProj.id);

    // Add level4Employee as member of destProj, then move F2 -> destProj recursively!
    await fx.prisma.projectMember.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: destProj.id,
        userId: fx.actors.level4Employee.id,
        role: 'MEMBER',
        isDirect: true,
        directRole: 'MEMBER',
        addedBy: fx.actors.orgAOwner.id,
      },
    });

    const movedF2 = await fx.ok(ownerToken, 'post', `/folders/${f2.id}/move`, {
      targetProjectId: destProj.id,
    });
    expect(movedF2.projectId).toBe(destProj.id);
    // Omitting targetParentFolderId on cross-project move clears stale old-project parentFolderId!
    expect(movedF2.parentFolderId).toBeNull();

    // Every descendant folder, task list, and task/subtask moved atomically with workflow & visibility sanitized
    const f3Row = await fx.prisma.folder.findUniqueOrThrow({ where: { id: f3.id } });
    const f5Row = await fx.prisma.folder.findUniqueOrThrow({ where: { id: f5.id } });
    const listRow = await fx.prisma.taskList.findUniqueOrThrow({ where: { id: nestedList.id } });
    const pTaskRow = await fx.prisma.task.findUniqueOrThrow({ where: { id: parentTask.id } });
    const cTaskRow = await fx.prisma.task.findUniqueOrThrow({ where: { id: childTask.id } });
    expect([
      f3Row.projectId,
      f5Row.projectId,
      listRow.projectId,
      pTaskRow.projectId,
      cTaskRow.projectId,
    ]).toEqual(Array(5).fill(destProj.id));
    expect(pTaskRow.visibility).toBe('INTERNAL_ONLY');
    expect(pTaskRow.statusId).not.toBe(srcSpecificStatus.id);

    // Recursive soft-delete on F2 removes F2..F5, nestedList, and parent/child tasks together
    await fx.ok(ownerToken, 'delete', `/folders/${f2.id}`);
    expect(
      (await fx.prisma.folder.findUniqueOrThrow({ where: { id: f5.id } })).deletedAt,
    ).not.toBeNull();
    expect(
      (await fx.prisma.taskList.findUniqueOrThrow({ where: { id: nestedList.id } })).deletedAt,
    ).not.toBeNull();
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: parentTask.id } })).deletedAt,
    ).not.toBeNull();
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: childTask.id } })).deletedAt,
    ).not.toBeNull();
  });

  it('SEC-03 & SEC-04: enforces Analytics scopes, M2M TaskDepartment, projectless tasks, date ranges & removed/expired/suspended workspaces', async () => {
    const ownerToken = fx.actors.orgAOwner.token;
    const emp = fx.actors.level4Employee;

    // Seed M2M TaskDepartment task in projPublicId (departmentId = null, joined via TaskDepartment)
    const pubList = await fx.prisma.taskList.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        name: 'Analytics Probe Pub',
        createdBy: fx.actors.orgAOwner.id,
      },
    });
    const privList = await fx.prisma.taskList.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPrivateId,
        name: 'Analytics Probe Priv',
        createdBy: fx.actors.privateCreator.id,
      },
    });

    const oldDate = new Date(Date.now() - 75 * 24 * 60 * 60 * 1000);
    const recentDate = new Date();
    const pastDue = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);

    // M2M TaskDepartment public overdue urgent task (unassigned -> visible to wsAdmin/owner, invisible to OWN-only if not owner)
    const m2mPubTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskListId: pubList.id,
        departmentId: null,
        taskNumber: 8001,
        taskKey: 'ANL-8001',
        title: 'M2M Public Urgent Overdue',
        statusId: todoStatusId,
        priority: 'URGENT',
        dueDate: pastDue,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
        departments: {
          create: {
            workspaceId: fx.wsA1Id,
            departmentId: fx.deptSalesId,
            assignedBy: fx.actors.orgAOwner.id,
          },
        },
      },
    });

    // M2M TaskDepartment PRIVATE overdue task -> must NEVER leak to wsAdmin analytics or insights
    const m2mPrivTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPrivateId,
        taskListId: privList.id,
        departmentId: null,
        taskNumber: 8002,
        taskKey: 'ANL-8002',
        title: 'M2M Private Secret Overdue',
        statusId: todoStatusId,
        priority: 'URGENT',
        dueDate: pastDue,
        createdBy: fx.actors.privateCreator.id,
        ownerId: fx.actors.privateCreator.id,
        departments: {
          create: {
            workspaceId: fx.wsA1Id,
            departmentId: fx.deptSalesId,
            assignedBy: fx.actors.privateCreator.id,
          },
        },
      },
    });

    // Pending approval on hidden PRIVATE task must not leak in dept pendingApprovals
    await fx.prisma.approvalRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId: m2mPrivTask.id,
        requestedById: fx.actors.privateCreator.id,
        title: 'Private Task Pending Approval',
        status: 'PENDING',
        requestedAt: oldDate,
      },
    });

    // Owner sees both public + private M2M tasks in deptSalesId analytics
    const ownerDeptStats = await fx.ok(
      ownerToken,
      'get',
      `/departments/${fx.deptSalesId}/analytics`,
    );
    expect(ownerDeptStats.totalTasks).toBeGreaterThanOrEqual(2);
    expect(ownerDeptStats.pendingApprovals).toBeGreaterThanOrEqual(1);

    // wsAdmin has PermissionScope.ALL but is NOT in projPrivateId: M2M public task counts, M2M private task & its approval stay completely excluded!
    const adminDeptStats = await fx.ok(
      fx.actors.wsAdmin.token,
      'get',
      `/departments/${fx.deptSalesId}/analytics`,
    );
    expect(adminDeptStats.totalTasks).toBe(ownerDeptStats.totalTasks - 1);
    expect(adminDeptStats.pendingApprovals).toBe(0);

    const adminInsights = await fx.ok(
      fx.actors.wsAdmin.token,
      'get',
      `/workspaces/${fx.wsA1Id}/analytics/insights`,
    );
    expect(JSON.stringify(adminInsights)).toContain('M2M Public Urgent Overdue');
    expect(JSON.stringify(adminInsights)).not.toContain('M2M Private Secret Overdue');
    expect(JSON.stringify(adminInsights)).not.toContain(m2mPrivTask.taskKey);

    // Non-member cannot read private project analytics; can read public project analytics
    expect(
      (await fx.call(fx.actors.wsAdmin.token, 'get', `/projects/${fx.projPrivateId}/analytics`))
        .status,
    ).toBe(403);
    const adminPubProjAnalytics = await fx.ok(
      fx.actors.wsAdmin.token,
      'get',
      `/projects/${fx.projPublicId}/analytics`,
    );
    expect(adminPubProjAnalytics.totalTasks).toBeGreaterThanOrEqual(1);

    // Projectless task assigned to emp vs historical 75-day-old completed task assigned to emp
    const empRecentTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: null,
        taskNumber: 8003,
        taskKey: 'ANL-8003',
        title: 'Personal Recent Projectless Task',
        statusId: todoStatusId,
        createdBy: emp.id,
        ownerId: emp.id,
        createdAt: recentDate,
        assignments: {
          create: { workspaceId: fx.wsA1Id, userId: emp.id, assignedBy: emp.id },
        },
      },
    });
    await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: null,
        taskNumber: 8004,
        taskKey: 'ANL-8004',
        title: 'Personal Historical Old Task',
        statusId: doneStatusId,
        createdBy: emp.id,
        ownerId: emp.id,
        createdAt: oldDate,
        completedAt: oldDate,
        assignments: {
          create: { workspaceId: fx.wsA1Id, userId: emp.id, assignedBy: emp.id },
        },
      },
    });

    // Private project task assigned to emp initially -> removed from projPrivateId -> excluded from /me/analytics!
    const revokedPrivTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPrivateId,
        taskListId: privList.id,
        taskNumber: 8005,
        taskKey: 'ANL-8005',
        title: 'Emp Task Inside Private Project',
        statusId: todoStatusId,
        createdBy: fx.actors.privateCreator.id,
        ownerId: emp.id,
        createdAt: recentDate,
        assignments: {
          create: {
            workspaceId: fx.wsA1Id,
            userId: emp.id,
            assignedBy: fx.actors.privateCreator.id,
          },
        },
      },
    });
    await fx.prisma.timeEntry.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId: revokedPrivTask.id,
        userId: emp.id,
        startedAt: new Date(recentDate.getTime() - 3600_000),
        endedAt: recentDate,
        durationSeconds: 3600,
      },
    });

    // Verify date filter consistency in /me/analytics (THIS_MONTH excludes 75-day-old task, ALL includes it; hidden private task & hours always excluded when not member!)
    const empMonth = await fx.ok(
      emp.token,
      'get',
      `/me/analytics?workspaceId=${fx.wsA1Id}&range=THIS_MONTH`,
    );
    const empAll = await fx.ok(
      emp.token,
      'get',
      `/me/analytics?workspaceId=${fx.wsA1Id}&range=ALL`,
    );
    expect(empMonth.totalTasks).toBe(1); // Only empRecentTask (excludes 75d old task AND non-member projPrivateId task)
    expect(empAll.totalTasks).toBe(2); // Includes 75d old task, STILL excludes hidden projPrivateId task
    expect(empMonth.totalTrackedHours).toBe(0); // Hours logged on hidden projPrivateId task excluded!

    // Suspended/archived workspace data & expired/removed membership isolation on /me/analytics and /departments/:id/analytics
    const multiWs = fx.actors.multiWsUser;
    const multiTaskA2 = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA2Id,
        projectId: null,
        taskNumber: 8006,
        taskKey: 'ANL-8006',
        title: 'WS A2 Task',
        statusId: todoStatusId,
        createdBy: multiWs.id,
        ownerId: multiWs.id,
        assignments: {
          create: { workspaceId: fx.wsA2Id, userId: multiWs.id, assignedBy: multiWs.id },
        },
      },
    });

    const beforeSuspendAll = await fx.ok(multiWs.token, 'get', '/me/analytics?range=ALL');
    expect(beforeSuspendAll.totalTasks).toBeGreaterThanOrEqual(1);

    // Expire multiWs membership in wsA2 -> immediately excluded from /me/analytics (scoped and unscoped)
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: multiWs.id } },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });
    authz.invalidatePermissionCache(fx.wsA2Id, multiWs.id);

    expect(
      (await fx.call(multiWs.token, 'get', `/me/analytics?workspaceId=${fx.wsA2Id}`)).status,
    ).toBe(403);
    const afterExpireAll = await fx.ok(multiWs.token, 'get', '/me/analytics?range=ALL');
    expect(afterExpireAll.totalTasks).toBe(beforeSuspendAll.totalTasks - 1);

    // Restore expiry, mark wsA2 SUSPENDED -> still excluded everywhere (and organization overview excludes suspended wsA2!)
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: fx.wsA2Id, userId: multiWs.id } },
      data: { expiresAt: null },
    });
    const orgBeforeSuspend = await fx.ok(
      ownerToken,
      'get',
      `/organizations/${fx.orgAId}/analytics`,
    );
    await fx.prisma.workspace.update({
      where: { id: fx.wsA2Id },
      data: { status: 'SUSPENDED' },
    });
    authz.invalidatePermissionCache(fx.wsA2Id);

    try {
      expect(
        (await fx.call(multiWs.token, 'get', `/me/analytics?workspaceId=${fx.wsA2Id}`)).status,
      ).toBe(403);
      const afterSuspendPersonal = await fx.ok(multiWs.token, 'get', '/me/analytics?range=ALL');
      expect(afterSuspendPersonal.totalTasks).toBe(beforeSuspendAll.totalTasks - 1);

      const orgAfterSuspend = await fx.ok(
        ownerToken,
        'get',
        `/organizations/${fx.orgAId}/analytics`,
      );
      expect(orgAfterSuspend.totalWorkspaces).toBe(orgBeforeSuspend.totalWorkspaces - 1);
    } finally {
      await fx.prisma.workspace.update({
        where: { id: fx.wsA2Id },
        data: { status: 'ACTIVE' },
      });
      authz.invalidatePermissionCache(fx.wsA2Id);
      // Silence unused variable warning cleanly
      expect(m2mPubTask.id).toBeDefined();
      expect(empRecentTask.id).toBeDefined();
      expect(multiTaskA2.id).toBeDefined();
    }
  });

  it('SEC-02, SEC-03 & SEC-04: tests OWN/TEAM/DEPARTMENT/SELECTED_PROJECTS scopes, REMOVED memberships, list _count scoping, and parent-subtask split guard', async () => {
    const owner = fx.actors.orgAOwner;
    const lead = fx.actors.level3Lead;
    const emp = fx.actors.level4Employee;
    const admin = fx.actors.wsAdmin;

    const listPub = await fx.prisma.taskList.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        name: 'Scoped Count List',
        createdBy: owner.id,
      },
    });
    const listOther = await fx.prisma.taskList.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        name: 'Destination Split Test List',
        createdBy: owner.id,
      },
    });

    // Task in projPublicId owned/created by emp
    const empTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskListId: listPub.id,
        departmentId: fx.deptSalesId,
        taskNumber: 9001,
        taskKey: 'SCP-9001',
        title: 'Emp Owned Public Task',
        statusId: todoStatusId,
        priority: 'URGENT',
        dueDate: new Date(Date.now() - 86400_000),
        createdBy: emp.id,
        ownerId: emp.id,
      },
    });

    // Task in projPublicId owned by another user in deptOps (outside emp OWN scope & outside emp dept)
    const opsOtherTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskListId: listPub.id,
        departmentId: fx.deptOpsId,
        taskNumber: 9002,
        taskKey: 'SCP-9002',
        title: 'Ops Teammate Urgent Overdue',
        statusId: todoStatusId,
        priority: 'URGENT',
        dueDate: new Date(Date.now() - 86400_000),
        createdBy: owner.id,
        ownerId: owner.id,
      },
    });

    // Projectless task in deptOps assigned to lead (direct report / deptOps)
    const projectlessOpsTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: null,
        departmentId: fx.deptOpsId,
        taskNumber: 9003,
        taskKey: 'SCP-9003',
        title: 'Projectless Ops Task',
        statusId: todoStatusId,
        priority: 'HIGH',
        dueDate: new Date(Date.now() - 86400_000),
        createdBy: admin.id,
        ownerId: admin.id,
      },
    });

    // Hidden parent in projPrivateId with child linked into public listPub (PHX-002 subtask inheritance + split guard)
    const hiddenParent = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPrivateId,
        taskNumber: 9004,
        taskKey: 'SCP-9004',
        title: 'Private Root Parent',
        statusId: todoStatusId,
        createdBy: fx.actors.privateCreator.id,
        ownerId: fx.actors.privateCreator.id,
      },
    });
    const listChildOfPriv = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        projectId: fx.projPublicId,
        taskListId: listOther.id,
        parentTaskId: hiddenParent.id,
        taskNumber: 9005,
        taskKey: 'SCP-9005',
        title: 'Child Linked Outside List',
        statusId: todoStatusId,
        createdBy: fx.actors.privateCreator.id,
        ownerId: fx.actors.privateCreator.id,
      },
    });

    // Moving listOther across projects fails because listChildOfPriv has parent outside listOther
    const destProj2 = await fx.ok(owner.token, 'post', `/workspaces/${fx.wsA1Id}/projects`, {
      name: 'Other Pub Dest',
      identifierPrefix: 'OPD',
      visibility: 'PUBLIC',
    });
    const splitRes = await fx.call(owner.token, 'post', `/task-lists/${listOther.id}/move`, {
      targetProjectId: destProj2.id,
    });
    expect(splitRes.status).toBe(400);
    expect(JSON.stringify(splitRes.body)).toContain('CANNOT_SPLIT_PARENT_SUBTASK_PROJECT');
    expect(
      (await fx.prisma.task.findUniqueOrThrow({ where: { id: listChildOfPriv.id } })).projectId,
    ).toBe(fx.projPublicId);

    // Check task list _count.tasks scoping: non-member wsAdmin on projPublicId sees 0 in listOther (child inherits hiddenParent!) vs owner sees 1
    const adminOtherList = await fx.ok(admin.token, 'get', `/task-lists/${listOther.id}`);
    const ownerOtherList = await fx.ok(owner.token, 'get', `/task-lists/${listOther.id}`);
    expect(adminOtherList._count.tasks).toBe(0);
    expect(ownerOtherList._count.tasks).toBe(1);

    // Test analytics scopes (OWN, DEPARTMENT, TEAM, SELECTED_PROJECTS) on emp / lead
    const [taskReadPerm, analyticsPerm, deptViewPerm] = await Promise.all([
      fx.prisma.permission.findUniqueOrThrow({ where: { key: 'task.read' } }),
      fx.prisma.permission.findUniqueOrThrow({ where: { key: 'analytics.read' } }),
      fx.prisma.permission.findUniqueOrThrow({ where: { key: 'departments.view' } }),
    ]);

    const scopedRole = await fx.ok(owner.token, 'post', `/workspaces/${fx.wsA1Id}/roles`, {
      name: 'Scoped Analytics Tester',
      permissionConfigs: [
        { key: 'workspace.read', granted: true, scope: 'ALL' },
        { key: 'project.read', granted: true, scope: 'ALL' },
        { key: 'task.read', granted: true, scope: 'OWN' },
        { key: 'analytics.read', granted: true, scope: 'ALL' },
        { key: 'departments.view', granted: true, scope: 'DEPARTMENT' },
        { key: 'folder.read', granted: true, scope: 'ALL' },
        { key: 'task_list.read', granted: true, scope: 'ALL' },
      ],
    });
    const prevEmpMem = await fx.prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: fx.wsA1Id, userId: emp.id } },
    });
    await fx.prisma.workspaceMembership.update({
      where: { id: prevEmpMem.id },
      data: { roleId: scopedRole.id },
    });
    authz.invalidatePermissionCache(fx.wsA1Id, emp.id);

    try {
      // 1. OWN scope: listPub _count shows only emp's own task, insights only sees empTask, deptOps (emp not a member) returns 403
      const empListView = await fx.ok(emp.token, 'get', `/task-lists/${listPub.id}`);
      expect(empListView._count.tasks).toBe(1);
      expect(
        (await fx.call(emp.token, 'get', `/departments/${fx.deptOpsId}/analytics`)).status,
      ).toBe(403);
      const empOwnInsights = await fx.ok(
        emp.token,
        'get',
        `/workspaces/${fx.wsA1Id}/analytics/insights`,
      );
      expect(JSON.stringify(empOwnInsights)).toContain('Emp Owned Public Task');
      expect(JSON.stringify(empOwnInsights)).not.toContain('Ops Teammate Urgent Overdue');
      expect(JSON.stringify(empOwnInsights)).not.toContain('Projectless Ops Task');

      // 2. DEPARTMENT scope on task.read: sees own dept (deptSales), STILL blocked on deptOps, excludes deptOps tasks
      const ovDept = await fx.prisma.memberPermissionOverride.create({
        data: {
          workspaceId: fx.wsA1Id,
          membershipId: prevEmpMem.id,
          permissionId: taskReadPerm.id,
          effect: 'ALLOW',
          scope: 'DEPARTMENT',
          grantedBy: owner.id,
        },
      });
      authz.invalidatePermissionCache(fx.wsA1Id, emp.id);
      const empDeptSales = await fx.ok(
        emp.token,
        'get',
        `/departments/${fx.deptSalesId}/analytics`,
      );
      expect(empDeptSales.totalTasks).toBeGreaterThanOrEqual(1);
      const empDeptInsights = await fx.ok(
        emp.token,
        'get',
        `/workspaces/${fx.wsA1Id}/analytics/insights`,
      );
      expect(JSON.stringify(empDeptInsights)).not.toContain('Ops Teammate Urgent Overdue');
      await fx.prisma.memberPermissionOverride.delete({ where: { id: ovDept.id } });

      // 3. SELECTED_PROJECTS scope: sees project tasks (SCP-9001, SCP-9002), EXCLUDES unassigned projectless task (SCP-9003)!
      const ovSel = await fx.prisma.memberPermissionOverride.create({
        data: {
          workspaceId: fx.wsA1Id,
          membershipId: prevEmpMem.id,
          permissionId: taskReadPerm.id,
          effect: 'ALLOW',
          scope: 'SELECTED_PROJECTS',
          grantedBy: owner.id,
        },
      });
      authz.invalidatePermissionCache(fx.wsA1Id, emp.id);
      const empSelInsights = await fx.ok(
        emp.token,
        'get',
        `/workspaces/${fx.wsA1Id}/analytics/insights`,
      );
      expect(JSON.stringify(empSelInsights)).toContain('Ops Teammate Urgent Overdue');
      expect(JSON.stringify(empSelInsights)).not.toContain('Projectless Ops Task');
      await fx.prisma.memberPermissionOverride.delete({ where: { id: ovSel.id } });

      // 4. TEAM scope on lead (level3Lead has level4Employee as primary report):
      // Under MANAGER default teamAccess.projects.leads='ASSIGNED', unconnected projPublic stays hidden,
      // while emp's projectless task in another department IS visible via teamReportUserSet (and NOT admin's projectlessOpsTask).
      // Adding lead as a member of projPublic then surfaces Emp Owned Public Task too.
      const empReportTask = await fx.prisma.task.create({
        data: {
          workspaceId: fx.wsA1Id,
          projectId: null,
          departmentId: fx.deptOpsId,
          taskNumber: 9006,
          taskKey: 'SCP-9006',
          title: 'Emp Report Projectless Task',
          statusId: todoStatusId,
          priority: 'URGENT',
          dueDate: new Date(Date.now() - 86400_000),
          createdBy: emp.id,
          ownerId: emp.id,
        },
      });
      const ovLeadTeam = await fx.prisma.memberPermissionOverride.createMany({
        data: [
          {
            workspaceId: fx.wsA1Id,
            membershipId: lead.memberId!,
            permissionId: taskReadPerm.id,
            effect: 'ALLOW',
            scope: 'TEAM',
            grantedBy: owner.id,
          },
          {
            workspaceId: fx.wsA1Id,
            membershipId: lead.memberId!,
            permissionId: analyticsPerm.id,
            effect: 'ALLOW',
            scope: 'TEAM',
            grantedBy: owner.id,
          },
          {
            workspaceId: fx.wsA1Id,
            membershipId: lead.memberId!,
            permissionId: deptViewPerm.id,
            effect: 'ALLOW',
            scope: 'ALL',
            grantedBy: owner.id,
          },
        ],
      });
      expect(ovLeadTeam.count).toBe(3);
      authz.invalidatePermissionCache(fx.wsA1Id, lead.id);
      const leadTeamProjectlessOnly = await fx.ok(
        lead.token,
        'get',
        `/workspaces/${fx.wsA1Id}/analytics/insights`,
      );
      expect(JSON.stringify(leadTeamProjectlessOnly)).toContain('Emp Report Projectless Task');
      expect(JSON.stringify(leadTeamProjectlessOnly)).not.toContain('Emp Owned Public Task');
      expect(JSON.stringify(leadTeamProjectlessOnly)).not.toContain('Projectless Ops Task');

      const leadProjMem = await fx.prisma.projectMember.create({
        data: {
          workspaceId: fx.wsA1Id,
          projectId: fx.projPublicId,
          userId: lead.id,
          role: 'VIEWER',
          addedBy: owner.id,
        },
      });
      const leadTeamInsights = await fx.ok(
        lead.token,
        'get',
        `/workspaces/${fx.wsA1Id}/analytics/insights`,
      );
      expect(JSON.stringify(leadTeamInsights)).toContain('Emp Owned Public Task');
      expect(JSON.stringify(leadTeamInsights)).toContain('Emp Report Projectless Task');

      // Clean up temporary TEAM probe records safely even if step 5 fails
      await fx.prisma.projectMember.delete({ where: { id: leadProjMem.id } });
      await fx.prisma.task.delete({ where: { id: empReportTask.id } });

      // 5. REMOVED membership loses ALL access across folders, task-lists, personal analytics, and workspace insights
      await fx.prisma.workspaceMembership.update({
        where: { id: prevEmpMem.id },
        data: { status: 'REMOVED' },
      });
      authz.invalidatePermissionCache(fx.wsA1Id, emp.id);
      expect((await fx.call(emp.token, 'get', `/projects/${fx.projPublicId}/folders`)).status).toBe(
        403,
      );
      expect(
        (await fx.call(emp.token, 'get', `/projects/${fx.projPublicId}/task-lists`)).status,
      ).toBe(403);
      expect(
        (await fx.call(emp.token, 'get', `/me/analytics?workspaceId=${fx.wsA1Id}`)).status,
      ).toBe(403);
      expect(
        (await fx.call(emp.token, 'get', `/workspaces/${fx.wsA1Id}/analytics/insights`)).status,
      ).toBe(403);
    } finally {
      await fx.prisma.memberPermissionOverride.deleteMany({
        where: { workspaceId: fx.wsA1Id, membershipId: { in: [prevEmpMem.id, lead.memberId!] } },
      });
      await fx.prisma.workspaceMembership.update({
        where: { id: prevEmpMem.id },
        data: { status: 'ACTIVE', roleId: prevEmpMem.roleId },
      });
      authz.invalidatePermissionCache(fx.wsA1Id);
      expect(empTask.id).toBeDefined();
      expect(opsOtherTask.id).toBeDefined();
      expect(projectlessOpsTask.id).toBeDefined();
      expect(entitlements).toBeDefined();
    }
  });
});
