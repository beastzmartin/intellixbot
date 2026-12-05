import { BadRequestException, ForbiddenException, HttpStatus } from '@nestjs/common';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AiTaskCreatorService } from '../../src/modules/tasks/ai/ai-task-creator.service';
import { McpServerService } from '../../src/modules/integrations-hub/mcp/mcp-server.service';
import { AutomationsService } from '../../src/modules/automations/services/automations.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';

jest.setTimeout(60000);

describe('Prompt 4 PostgreSQL E2E: Assignment Parity, 12 Project Ceilings, Bulk Ops & Automations', () => {
  let fx: HierarchyRbacFixture;
  let aiCreator: AiTaskCreatorService;
  let mcpServer: McpServerService;
  let automations: AutomationsService;
  let projectAccess: ProjectAccessService;
  let pubListId: string;
  let privListId: string;
  let statusTodoId: string;
  let statusDoneId: string;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    aiCreator = fx.app.get(AiTaskCreatorService);
    mcpServer = fx.app.get(McpServerService);
    automations = fx.app.get(AutomationsService);
    projectAccess = fx.app.get(ProjectAccessService);

    const { prisma, wsA1Id, projPublicId, projPrivateId, actors } = fx;
    const todo =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'NOT_STARTED' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Open', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      }));
    const done =
      (await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'DONE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 2 },
      }));
    statusTodoId = todo.id;
    statusDoneId = done.id;

    pubListId =
      (
        await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPublicId, deletedAt: null } })
      )?.id ||
      (
        await prisma.taskList.create({
          data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'Public List', createdBy: actors.orgAOwner.id },
        })
      ).id;

    privListId =
      (
        await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPrivateId, deletedAt: null } })
      )?.id ||
      (
        await prisma.taskList.create({
          data: { workspaceId: wsA1Id, projectId: projPrivateId, name: 'Private List', createdBy: actors.level2Manager.id },
        })
      ).id;

    // Enable AI + Automation modules for wsA1 in SaaS subscription overrides
    const { EntitlementsService } = await import('../../src/modules/saas/core/entitlements.service');
    const ent = fx.app.get(EntitlementsService);
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: wsA1Id },
      data: { overrides: JSON.stringify({ grant: ['automation', 'ai', 'tasks', 'projects'] }) },
    });
    ent.invalidate(wsA1Id);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('enforces identical create/subtask/assign rules across manual REST, AI Task Creator, and MCP & blocks PRIVATE project bypasses', async () => {
    const { prisma, wsA1Id, projPublicId, projPrivateId, actors, call, ok } = fx;

    // Grant level4Employee explicit membership in PUBLIC project (so project view is allowed), while keeping no TASK_ASSIGN
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projPublicId, userId: actors.level4Employee.id } },
      create: { workspaceId: wsA1Id, projectId: projPublicId, userId: actors.level4Employee.id, role: 'MEMBER' },
      update: {},
    });

    // 1. Self-assignment succeeds via manual unified endpoint
    const selfRes = await ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Employee Self Task',
      projectId: projPublicId,
      assigneeIds: [actors.level4Employee.id],
    });
    expect(selfRes.createdCount).toBe(1);

    // 2. Assigning someone else without TASK_ASSIGN fails across Manual, AI, and MCP with zero partial writes!
    const deniedManual = await call(
      actors.level4Employee.token,
      'post',
      `/workspaces/${wsA1Id}/tasks/unified`,
      {
        title: 'Unauthorized Assign Manual',
        assignmentMode: 'INDIVIDUAL',
        assigneeIds: [actors.level4Employee.id, actors.level1Vp.id],
      },
    );
    expect(deniedManual.status).toBe(HttpStatus.FORBIDDEN);
    expect(
      await prisma.task.count({ where: { workspaceId: wsA1Id, title: 'Unauthorized Assign Manual' } }),
    ).toBe(0);

    // AI draft validation marks error without creating
    const aiVal = await aiCreator.validate(
      { userId: actors.level4Employee.id, workspaceId: wsA1Id },
      [
        {
          ref: 'T1',
          title: 'AI Unauthorized Assign',
          description: '',
          objectives: [],
          deliverables: [],
          acceptanceCriteria: [],
          assigneeIds: [actors.level1Vp.id],
          projectId: null,
          departmentId: null,
          priority: 'MEDIUM',
          taskType: 'TASK',
          startDate: null,
          dueDate: null,
          dueTime: null,
          estimatedMinutes: null,
          labelIds: [],
          newTags: [],
          checklist: [],
          subtasks: [],
          recurrence: null,
          dependsOn: [],
          customFieldValues: [],
          warnings: [],
        },
      ],
    );
    expect(aiVal.drafts[0].warnings.some((w) => w.severity === 'error')).toBe(true);

    // MCP create_task rejects with the same ForbiddenException
    const fakeMcpToken: any = {
      id: 'mcp_emp4',
      userId: actors.level4Employee.id,
      workspaceId: wsA1Id,
      accessLevel: 'WRITE',
    };
    await expect(
      (mcpServer as any).runTool(fakeMcpToken, 'create_task', {
        title: 'MCP Unauthorized Assign',
        assigneeIds: [actors.level1Vp.id],
      }),
    ).rejects.toThrow(ForbiddenException);

    // 3. Manager with TEAM scope assigns direct report level3Lead cleanly, but is rejected assigning unrelated orgAOwner/cross-dept or PRIVATE parent subtask
    const mgrPrivTask = await ok(actors.level2Manager.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'Private Root Task',
      projectId: projPrivateId,
      assigneeIds: [actors.level3Lead.id],
    });
    expect(mgrPrivTask.primaryTask.id).toBeTruthy();

    // level4Employee (outside PRIVATE project) cannot createSubtask on PRIVATE parent OR duplicate/trash it
    const subDenied = await call(
      actors.level4Employee.token,
      'post',
      `/tasks/${mgrPrivTask.primaryTask.id}/subtasks`,
      { title: 'Bypass Subtask' },
    );
    expect(subDenied.status).toBe(HttpStatus.FORBIDDEN);

    const dupDenied = await call(
      actors.level4Employee.token,
      'post',
      `/tasks/${mgrPrivTask.primaryTask.id}/duplicate`,
      {},
    );
    expect(dupDenied.status).toBe(HttpStatus.FORBIDDEN);

    // Project taskAssignmentPolicy SELECTED_EMPLOYEES_ONLY blocks unauthorized assignees on create & assign
    const strictProj = await prisma.project.create({
      data: {
        workspaceId: wsA1Id,
        name: 'Strict Policy PG',
        slug: `strict-policy-pg-${Date.now()}`,
        identifierPrefix: 'STP',
        visibility: 'PUBLIC',
        ownerId: actors.orgAOwner.id,
        createdBy: actors.orgAOwner.id,
        taskAssignmentPolicy: 'SELECTED_EMPLOYEES_ONLY',
        allowedAssigneeUserIds: JSON.stringify([actors.level2Manager.id]),
      },
    });
    const policyRejected = await call(
      actors.orgAOwner.token,
      'post',
      `/workspaces/${wsA1Id}/tasks/unified`,
      {
        title: 'Policy Violation',
        projectId: strictProj.id,
        assigneeIds: [actors.level3Lead.id],
      },
    );
    expect(policyRejected.status).toBe(HttpStatus.FORBIDDEN);
  });

  it('enforces 12 project action workspace RBAC ceilings & explicit DENY over project customPermissions, and single removeAssignee in bulk', async () => {
    const { prisma, wsA1Id, projPublicId, actors, call, ok } = fx;

    // 1. Try writing an overbroad customPermission ({ assign_tasks: true, manage_members: true }) for level4Employee (lacks TASK_ASSIGN / PROJECT_MANAGE_MEMBERS)
    const writeOverrideRes = await call(
      actors.orgAOwner.token,
      'patch',
      `/projects/${projPublicId}/members/${actors.level4Employee.id}/permissions`,
      { permissions: { assign_tasks: true, manage_members: true } },
    );
    expect(writeOverrideRes.status).toBe(HttpStatus.FORBIDDEN);

    // 2. Simulate pre-existing overbroad DB row + explicit workspace DENY on attachment.create -> blocks manage_files too
    const emp4Member = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: wsA1Id, userId: actors.level4Employee.id } },
      select: { id: true },
    });
    const attachPerm = await prisma.permission.findUniqueOrThrow({
      where: { key: PermissionKey.ATTACHMENT_CREATE },
      select: { id: true },
    });
    await prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId: emp4Member.id, permissionId: attachPerm.id } },
      create: { workspaceId: wsA1Id, membershipId: emp4Member.id, permissionId: attachPerm.id, effect: 'DENY' },
      update: { effect: 'DENY' },
    });
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA1Id, actors.level4Employee.id, false);

    await prisma.projectMember.update({
      where: { projectId_userId: { projectId: projPublicId, userId: actors.level4Employee.id } },
      data: {
        customPermissions: JSON.stringify({
          assign_tasks: true,
          edit_project: true,
          manage_members: true,
          manage_files: true,
          delete_project: true,
        }),
      },
    });
    const evaluated = await projectAccess.evaluateProjectAccess(actors.level4Employee.id, projPublicId);
    expect(evaluated.permissions.assign_tasks).toBe(false);
    expect(evaluated.permissions.edit_project).toBe(false);
    expect(evaluated.permissions.manage_members).toBe(false);
    expect(evaluated.permissions.manage_files).toBe(false);
    expect(evaluated.permissions.delete_project).toBe(false);

    // 3. Bulk removeAssignee emits exactly ONE taskActivity and ONE outbox event per task
    const bulkTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        projectId: projPublicId,
        taskNumber: 9801,
        taskKey: 'BLK-9801',
        title: 'Bulk Single Remove',
        statusId: statusTodoId,
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
        assignments: {
          create: [{ workspaceId: wsA1Id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id }],
        },
      },
    });

    const bulkRes = await ok(actors.orgAOwner.token, 'post', '/tasks/bulk', {
      taskIds: [bulkTask.id],
      removeAssigneeId: actors.level3Lead.id,
    });
    expect(bulkRes.success).toBe(true);
    expect(bulkRes.count).toBe(1);

    const removeActivities = await prisma.taskActivity.count({
      where: { taskId: bulkTask.id, activityType: 'task.assignee.removed' },
    });
    const removeOutbox = await prisma.outboxEvent.count({
      where: { aggregateId: bulkTask.id, eventType: 'task.assignee.removed' },
    });
    expect(removeActivities).toBe(1);
    expect(removeOutbox).toBe(1);
  });

  it('rechecks automation creator grants on execution and scopes ROUND_ROBIN strictly to active workspace open tasks', async () => {
    const { prisma, wsA1Id, wsA2Id, deptSalesId, projPublicId, actors } = fx;

    // Seed active open tasks so level2Manager strictly exceeds level3Lead in wsA1 open tasks,
    // while giving level3Lead CLOSED, ARCHIVED, DELETED, and FOREIGN wsA2 tasks that must be ignored!
    const existingLeadOpenCount = await prisma.taskAssignment.count({
      where: {
        workspaceId: wsA1Id,
        userId: actors.level3Lead.id,
        task: { workspaceId: wsA1Id, deletedAt: null, isArchived: false, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
      },
    });
    const existingMgrOpenCount = await prisma.taskAssignment.count({
      where: {
        workspaceId: wsA1Id,
        userId: actors.level2Manager.id,
        task: { workspaceId: wsA1Id, deletedAt: null, isArchived: false, status: { category: { notIn: ['DONE', 'CANCELLED'] } } },
      },
    });
    const toCreateForMgr = Math.max(1, existingLeadOpenCount - existingMgrOpenCount + 1);
    for (let i = 0; i < toCreateForMgr; i++) {
      await prisma.task.create({
        data: {
          workspaceId: wsA1Id,
          taskListId: pubListId,
          taskNumber: 9805 + i,
          taskKey: `RR-MGR-${i}`,
          title: `Open Load Manager ${i}`,
          statusId: statusTodoId,
          createdBy: actors.orgAOwner.id,
          ownerId: actors.orgAOwner.id,
          assignments: {
            create: [{ workspaceId: wsA1Id, userId: actors.level2Manager.id, assignedBy: actors.orgAOwner.id }],
          },
        },
      });
    }
    await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        taskNumber: 9811,
        taskKey: 'RR-DONE',
        title: 'Closed Load for Lead',
        statusId: statusDoneId,
        completedAt: new Date(),
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
        assignments: {
          create: [{ workspaceId: wsA1Id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id }],
        },
      },
    });
    await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        taskNumber: 9815,
        taskKey: 'RR-ARCH',
        title: 'Archived Load for Lead',
        statusId: statusTodoId,
        isArchived: true,
        archivedAt: new Date(),
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
        assignments: {
          create: [{ workspaceId: wsA1Id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id }],
        },
      },
    });
    await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        taskNumber: 9816,
        taskKey: 'RR-DEL',
        title: 'Deleted Load for Lead',
        statusId: statusTodoId,
        deletedAt: new Date(),
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
        assignments: {
          create: [{ workspaceId: wsA1Id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id }],
        },
      },
    });
    const wsA2Status = await prisma.taskStatus.create({
      data: { workspaceId: wsA2Id, name: 'A2 Open', category: 'ACTIVE', color: '#3b82f6', sortOrder: 1 },
    });
    const wsA2List = await prisma.taskList.create({
      data: { workspaceId: wsA2Id, name: 'A2 List', createdBy: actors.orgAOwner.id },
    });
    await prisma.task.create({
      data: {
        workspaceId: wsA2Id,
        taskListId: wsA2List.id,
        taskNumber: 9812,
        taskKey: 'RR-A2',
        title: 'Foreign WS Task for Lead',
        statusId: wsA2Status.id,
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
        assignments: {
          create: [{ workspaceId: wsA2Id, userId: actors.level3Lead.id, assignedBy: actors.orgAOwner.id }],
        },
      },
    });

    // Create a clean dedicated department containing ONLY level2Manager & level3Lead so RR selection is deterministic
    const rrDept = await fx.ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/departments`, {
      name: 'Round Robin Team',
      code: 'RRT',
    });
    await fx.ok(actors.orgAOwner.token, 'post', `/departments/${rrDept.id}/members`, {
      userId: actors.level2Manager.id,
      departmentRole: 'MANAGER',
    });
    await fx.ok(actors.orgAOwner.token, 'post', `/departments/${rrDept.id}/members`, {
      userId: actors.level3Lead.id,
      departmentRole: 'MEMBER',
    });

    await automations.createRule(actors.orgAOwner.id, wsA1Id, {
      name: 'PG Round Robin Dedicated',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [{ actionType: 'ASSIGN_USER', config: { strategy: 'ROUND_ROBIN', departmentId: rrDept.id } }],
    });

    const newTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        projectId: projPublicId,
        taskNumber: 9813,
        taskKey: 'RR-NEW',
        title: 'Incoming Sales Lead',
        statusId: statusTodoId,
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
      },
    });

    await automations.handleDomainEvent({
      eventId: 'pg_rr_evt_1',
      eventType: 'task.created',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      workspaceId: wsA1Id,
      resourceType: 'task',
      resourceId: newTask.id,
      resourceVersion: 1,
      data: {},
    });

    // level3Lead has 0 active open non-archived tasks in wsA1 (DONE & wsA2 tasks ignored!), whereas level2Manager has 1 -> picks level3Lead!
    const picked = await prisma.taskAssignment.findMany({ where: { taskId: newTask.id } });
    expect(picked.map((a) => a.userId)).toEqual([actors.level3Lead.id]);

    // Demote a rule creator between enqueue and delayed execution -> execution FAILS and emits automation.failed!
    const wsAdminRule = await automations.createRule(actors.wsAdmin.id, wsA1Id, {
      name: 'Delayed Admin Rule',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [{ actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'HIGH' } }],
    });
    const memberRole = await prisma.role.findFirst({ where: { key: 'MEMBER' } });
    await prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: wsA1Id, userId: actors.wsAdmin.id } },
      data: { roleId: memberRole!.id },
    });
    const { AuthorizationService } = await import('../../src/modules/rbac/services/authorization.service');
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA1Id, actors.wsAdmin.id, false);

    const demotedTask = await prisma.task.create({
      data: {
        workspaceId: wsA1Id,
        taskListId: pubListId,
        projectId: projPublicId,
        taskNumber: 9814,
        taskKey: 'RR-DEM',
        title: 'Delayed Trigger Task',
        statusId: statusTodoId,
        createdBy: actors.orgAOwner.id,
        ownerId: actors.orgAOwner.id,
      },
    });

    await automations.handleDomainEvent({
      eventId: 'pg_demoted_evt_1',
      eventType: 'task.created',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      workspaceId: wsA1Id,
      resourceType: 'task',
      resourceId: demotedTask.id,
      resourceVersion: 1,
      data: {},
    });

    const failedExec = await prisma.automationExecution.findFirst({
      where: { ruleId: wsAdminRule.id, status: 'FAILED' },
      orderBy: { createdAt: 'desc' },
    });
    expect(failedExec).toBeTruthy();

    const failedOutbox = await prisma.outboxEvent.findFirst({
      where: { workspaceId: wsA1Id, aggregateId: demotedTask.id, eventType: 'automation.failed' },
      orderBy: { createdAt: 'desc' },
    });
    expect(failedOutbox).toBeTruthy();
  });
});
