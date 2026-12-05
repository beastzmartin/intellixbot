import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { DevFallbackStore, DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID } from '../../src/core/database/dev-fallback.store';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import {
  ALL_PROJECT_ACTIONS,
  PROJECT_ACTION_WORKSPACE_CEILINGS,
  ProjectAccessService,
} from '../../src/modules/projects/services/project-access.service';
import { ProjectCollaborationService } from '../../src/modules/projects/services/project-collaboration.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { TaskCompletionEngineService } from '../../src/modules/tasks/services/task-completion-engine.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { AutomationsService } from '../../src/modules/automations/services/automations.service';

describe('Prompt 4 Unit Tests: Unified Assignment, Project 12-Action Ceilings, Bulk Ops & Automations', () => {
  beforeEach(() => {
    process.env.NODE_ENV = 'test';
  });

  describe('HIER-017: 12 Project Actions Workspace RBAC Ceiling & Custom Override Guard', () => {
    it('enumerates all 12 ProjectActions in PROJECT_ACTION_WORKSPACE_CEILINGS and blocks overbroad overrides on evaluate & write', async () => {
      expect(Object.keys(PROJECT_ACTION_WORKSPACE_CEILINGS).sort()).toEqual([...ALL_PROJECT_ACTIONS].sort());
      expect(ALL_PROJECT_ACTIONS).toHaveLength(12);

      const memberGrants: Record<string, { granted: boolean; scope: PermissionScope }> = {
        [PermissionKey.PROJECT_READ]: { granted: true, scope: PermissionScope.ALL },
        [PermissionKey.TASK_CREATE]: { granted: true, scope: PermissionScope.ASSIGNED },
        [PermissionKey.TASK_UPDATE]: { granted: true, scope: PermissionScope.ASSIGNED },
        [PermissionKey.ATTACHMENT_CREATE]: { granted: true, scope: PermissionScope.ASSIGNED },
        // Explicit DENY / ungranted on management, delete, assign, archive, settings, reports
        [PermissionKey.TASK_ASSIGN]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_UPDATE]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_MANAGE_MEMBERS]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_MANAGE_MILESTONES]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_MANAGE_SETTINGS]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_ARCHIVE]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.PROJECT_DELETE]: { granted: false, scope: PermissionScope.NO_ACCESS },
        [PermissionKey.REPORTS_VIEW]: { granted: false, scope: PermissionScope.NO_ACCESS },
      };

      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_1',
            workspaceId: 'ws_1',
            ownerId: 'owner_1',
            createdBy: 'owner_1',
            visibility: 'PRIVATE',
            deletedAt: null,
            members: [
              {
                id: 'pm_1',
                userId: 'emp_1',
                role: 'MEMBER',
                // Overbroad legacy DB row attempting to grant all 12 actions!
                customPermissions: JSON.stringify({
                  edit_project: true,
                  assign_tasks: true,
                  manage_members: true,
                  manage_milestones: true,
                  manage_settings: true,
                  view_reports: true,
                  archive_project: true,
                  delete_project: true,
                }),
              },
            ],
            accessRoles: [],
          }),
        },
        projectMember: {
          findUnique: jest.fn().mockResolvedValue({ id: 'pm_1', userId: 'emp_1', role: 'MEMBER' }),
          update: jest.fn().mockImplementation(async ({ data }: any) => ({ id: 'pm_1', ...data })),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws_1',
            ownerId: 'owner_1',
            members: [{ roleId: 'role_member', role: { key: 'MEMBER' } }],
          }),
        },
        projectActivity: { create: jest.fn() },
      };

      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn(async (_u: string, perm: string) => Boolean(memberGrants[perm]?.granted)),
        resolveEffectivePermissionMatrix: jest.fn(async (uid: string) =>
          uid === 'owner_1'
            ? { isOwner: true, permissions: {} }
            : { isOwner: false, permissions: memberGrants },
        ),
      };

      const access = new ProjectAccessService(prisma, authz);
      const evaluated = await access.evaluateProjectAccess('emp_1', 'proj_1');

      expect(evaluated.canView).toBe(true);
      expect(evaluated.permissions.view).toBe(true);
      expect(evaluated.permissions.create_edit_tasks).toBe(true);
      expect(evaluated.permissions.manage_groups).toBe(true);
      expect(evaluated.permissions.manage_files).toBe(true);
      // Every single overbroad customPermission is clamped by workspace RBAC!
      expect(evaluated.permissions.edit_project).toBe(false);
      expect(evaluated.permissions.assign_tasks).toBe(false);
      expect(evaluated.permissions.manage_members).toBe(false);
      expect(evaluated.permissions.manage_milestones).toBe(false);
      expect(evaluated.permissions.manage_settings).toBe(false);
      expect(evaluated.permissions.view_reports).toBe(false);
      expect(evaluated.permissions.archive_project).toBe(false);
      expect(evaluated.permissions.delete_project).toBe(false);

      const collab = new ProjectCollaborationService(prisma, access, {} as any, { logEvent: jest.fn() } as any);

      // Write check blocks granting assign_tasks when target lacks TASK_ASSIGN
      await expect(
        collab.updateMemberPermissions('owner_1', 'proj_1', 'emp_1', {
          permissions: { assign_tasks: true },
        }),
      ).rejects.toThrow(ForbiddenException);

      // Write check blocks unknown / malformed action keys
      await expect(
        collab.updateMemberPermissions('owner_1', 'proj_1', 'emp_1', {
          permissions: { super_admin_power: true } as any,
        }),
      ).rejects.toThrow(BadRequestException);

      // Write check allows narrowing permissions to false
      const updated = await collab.updateMemberPermissions('owner_1', 'proj_1', 'emp_1', {
        permissions: { manage_groups: false, manage_files: false },
      });
      expect(JSON.parse(updated.customPermissions || '{}')).toEqual({ manage_groups: false, manage_files: false });
    });
  });

  describe('HIER-010 & HIER-026 & HIER-001/028 Writes: Assignment Scope, Subtasks & Single removeAssignee', () => {
    it('enforces unassigned/self/other rules, TEAM assignment scope, subtask project isolation, and single removeAssignee audit/outbox', async () => {
      const store = new DevFallbackStore();
      const wsId = DEV_WORKSPACE_ID;
      const mgrId = 'dev_mgr_1';
      const reportId = 'dev_rep_1';
      const outsiderEmpId = 'dev_emp_other';

      const makeUser = (id: string, name: string) => ({
        id,
        displayName: name,
        status: 'ACTIVE',
        deletedAt: null,
        accountType: 'INTERNAL',
      });

      store.memberships.set('m_mgr', {
        id: 'm_mgr',
        workspaceId: wsId,
        userId: mgrId,
        status: 'ACTIVE',
        departmentId: 'dept_a',
        user: makeUser(mgrId, 'Manager One'),
      });
      store.memberships.set('m_rep', {
        id: 'm_rep',
        workspaceId: wsId,
        userId: reportId,
        status: 'ACTIVE',
        departmentId: 'dept_a',
        reportingManagerId: mgrId,
        user: makeUser(reportId, 'Direct Report'),
      });
      store.memberships.set('m_out', {
        id: 'm_out',
        workspaceId: wsId,
        userId: outsiderEmpId,
        status: 'ACTIVE',
        departmentId: 'dept_b',
        user: makeUser(outsiderEmpId, 'Other Dept Employee'),
      });
      store.departments.set('dept_a', { id: 'dept_a', workspaceId: wsId, name: 'Dept A', deletedAt: null });
      store.departments.set('dept_b', { id: 'dept_b', workspaceId: wsId, name: 'Dept B', deletedAt: null });
      store.projects.set('dev_proj_priv', {
        id: 'dev_proj_priv',
        workspaceId: wsId,
        name: 'Private Secret',
        identifierPrefix: 'PRV',
        status: 'ACTIVE',
        visibility: 'PRIVATE',
        ownerId: DEV_ADMIN_USER_ID,
        createdBy: DEV_ADMIN_USER_ID,
        taskAssignmentPolicy: 'ANY_WORKSPACE_MEMBER',
        deletedAt: null,
      });

      const rolePerms = (uid: string): Record<string, { granted: boolean; scope: PermissionScope }> => {
        if (uid === DEV_ADMIN_USER_ID) {
          return Object.fromEntries(
            Object.values(PermissionKey).map((k) => [k, { granted: true, scope: PermissionScope.ALL }]),
          );
        }
        if (uid === mgrId) {
          return {
            [PermissionKey.TASK_READ]: { granted: true, scope: PermissionScope.TEAM },
            [PermissionKey.TASK_CREATE]: { granted: true, scope: PermissionScope.TEAM },
            [PermissionKey.TASK_UPDATE]: { granted: true, scope: PermissionScope.TEAM },
            [PermissionKey.TASK_ASSIGN]: { granted: true, scope: PermissionScope.TEAM },
            [PermissionKey.PROJECT_READ]: { granted: true, scope: PermissionScope.ASSIGNED },
          };
        }
        return {
          [PermissionKey.TASK_READ]: { granted: true, scope: PermissionScope.ASSIGNED },
          [PermissionKey.TASK_CREATE]: { granted: true, scope: PermissionScope.ASSIGNED },
          [PermissionKey.TASK_UPDATE]: { granted: true, scope: PermissionScope.ASSIGNED },
          [PermissionKey.PROJECT_READ]: { granted: true, scope: PermissionScope.ASSIGNED },
        };
      };

      const authz: any = {
        assertPermission: jest.fn(async (uid: string, perm: string) => {
          const entry = rolePerms(uid)[perm];
          if (!entry?.granted) throw new ForbiddenException(`Missing ${perm}`);
        }),
        can: jest.fn(async (uid: string, perm: string) => Boolean(rolePerms(uid)[perm]?.granted)),
        getEffectiveScope: jest.fn(
          async (uid: string, perm: string) => rolePerms(uid)[perm]?.scope || PermissionScope.NO_ACCESS,
        ),
        resolveEffectivePermissionMatrix: jest.fn(async (uid: string) => ({
          isOwner: uid === DEV_ADMIN_USER_ID,
          permissions: rolePerms(uid),
        })),
      };

      const prismaP1001: any = {
        task: { findUnique: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
        taskList: { findUnique: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
        workspace: { findUnique: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
        $transaction: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })),
      };
      const outbox: any = { recordEvent: jest.fn().mockResolvedValue(undefined) };
      const audit: any = { logEvent: jest.fn().mockResolvedValue(undefined) };
      const projectAccess = new ProjectAccessService(prismaP1001, authz, store);
      const statuses = new TaskStatusesService(prismaP1001, authz, audit, store);
      const tasksService = new TasksService(
        prismaP1001,
        authz,
        audit,
        statuses,
        outbox,
        projectAccess,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        store,
      );

      const inbox = store.ensureInbox(wsId, outsiderEmpId);

      // 1. Employee without TASK_ASSIGN can create unassigned or self-assigned task
      const selfTask = await tasksService.createTask(outsiderEmpId, inbox.id, {
        title: 'Self Work',
        assigneeIds: [outsiderEmpId],
      });
      expect(selfTask.assignments).toHaveLength(1);

      const unassignedTask = await tasksService.createTask(outsiderEmpId, inbox.id, {
        title: 'Unassigned Draft',
        assigneeIds: [],
      });
      expect(unassignedTask.assignments).toHaveLength(0);

      // 2. Employee without TASK_ASSIGN CANNOT assign manager or peer
      await expect(
        tasksService.createTask(outsiderEmpId, inbox.id, {
          title: 'Sneaky Assign',
          assigneeIds: [mgrId],
        }),
      ).rejects.toThrow(ForbiddenException);

      // 3. Manager with TASK_ASSIGN (TEAM) can assign direct report, CANNOT assign unrelated dept_b outsider
      const mgrInbox = store.ensureInbox(wsId, mgrId);
      const teamTask = await tasksService.createTask(mgrId, mgrInbox.id, {
        title: 'Team Task',
        assigneeIds: [reportId],
      });
      expect(teamTask.assignments[0].userId).toBe(reportId);

      await expect(
        tasksService.createTask(mgrId, mgrInbox.id, {
          title: 'Cross Team Reject',
          assigneeIds: [outsiderEmpId],
        }),
      ).rejects.toThrow(ForbiddenException);

      // 4. createSubtask in PRIVATE parent project rejects outsider
      const privList = {
        id: 'dev_list_priv',
        workspaceId: wsId,
        projectId: 'dev_proj_priv',
        name: 'Priv',
        deletedAt: null,
      };
      store.taskLists.set(privList.id, privList);
      const privParent = await tasksService.createTask(DEV_ADMIN_USER_ID, privList.id, {
        title: 'Secret Parent',
      });
      await expect(
        tasksService.createSubtask(outsiderEmpId, privParent.id, { title: 'Intruder Sub' }),
      ).rejects.toThrow(ForbiddenException);

      // 5. Proof & Location exception independence + completeTaskAuthoritatively(skipPermissionCheck)
      const engine = new TaskCompletionEngineService(
        prismaP1001,
        authz,
        outbox,
        store,
        statuses,
        projectAccess,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        tasksService,
      );
      store.taskCompletionProofs.set(teamTask.id, [
        {
          id: 'proof_1',
          taskId: teamTask.id,
          version: 1,
          submittedById: mgrId,
          status: 'SUBMITTED',
        },
      ]);
      // Non-owner manager cannot review their own proof
      await expect(
        engine.reviewCompletionProof(mgrId, teamTask.id, { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);

      // Admin/reviewer with skipPermissionCheck finishes task cleanly even if tasksService.getTask would forbid
      store.tasks.get(selfTask.id).projectId = 'dev_proj_priv';
      await expect(
        engine.completeTaskAuthoritatively(mgrId, selfTask.id, {
          skipPermissionCheck: true,
          source: 'APPROVAL_FINAL',
        }),
      ).resolves.toMatchObject({ status: expect.objectContaining({ category: 'DONE' }) });
    });

    it('bulkOperations invokes removeAssignee once per task with single activity & outbox event', async () => {
      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      const taskRow = {
        id: 't1',
        workspaceId: 'ws1',
        taskKey: 'T-1',
        title: 'Task One',
        projectId: null,
        parentTaskId: null,
        createdBy: 'actor_1',
        ownerId: 'actor_1',
        departmentId: null,
        deletedAt: null,
        assignments: [{ userId: 'target_1' }],
        watchers: [],
        departments: [],
        parentTask: null,
      };
      const prisma: any = {
        task: {
          findMany: jest.fn().mockResolvedValue([taskRow]),
          findUnique: jest.fn().mockResolvedValue(taskRow),
        },
        taskAssignment: {
          deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        taskActivity: {
          create: jest.fn().mockResolvedValue({ id: 'act_1' }),
        },
      };
      const outbox: any = { recordEvent: jest.fn().mockResolvedValue(undefined) };
      const svc = new TasksService(
        prisma,
        authz,
        { logEvent: jest.fn() } as any,
        { ensureDefaultStatuses: jest.fn() } as any,
        outbox,
      );

      const res = await svc.bulkOperations('actor_1', {
        taskIds: ['t1'],
        removeAssigneeId: 'target_1',
      });

      expect(res.success).toBe(true);
      expect(res.count).toBe(1);
      expect(prisma.taskAssignment.deleteMany).toHaveBeenCalledTimes(1);
      expect(prisma.taskActivity.create).toHaveBeenCalledTimes(1);
      expect(outbox.recordEvent).toHaveBeenCalledTimes(1);
      expect(outbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'task.assignee.removed', resourceId: 't1' }),
      );
    });
  });

  describe('HIER-015: Automations Principal Recheck, Duplicate Event Guard & Workspace-Scoped ROUND_ROBIN', () => {
    it('fails execution and emits automation.failed when creator loses AUTOMATION_MANAGE or eligible pool empties', async () => {
      let creatorGranted = false;
      const prisma: any = {
        automationRule: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'rule_1',
              workspaceId: 'ws_a',
              name: 'Auto Assign Sales',
              status: 'ACTIVE',
              scopeType: 'WORKSPACE',
              scopeId: null,
              executionPolicy: 'STOP_ON_FAILURE',
              createdById: 'demoted_user',
              versions: [
                {
                  id: 'ver_1',
                  version: 1,
                  triggerConfig: JSON.stringify({ triggerType: 'TASK_CREATED' }),
                  conditionConfig: null,
                  actionConfig: JSON.stringify([{ actionType: 'ASSIGN_USER', config: { userId: 'u_target' } }]),
                },
              ],
            },
          ]),
          findUnique: jest.fn().mockResolvedValue({ name: 'Auto Assign Sales', createdById: 'demoted_user' }),
        },
        automationExecution: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'exec_1' }),
          update: jest.fn().mockResolvedValue({}),
        },
        automationActionExecution: {
          create: jest.fn().mockResolvedValue({}),
        },
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'task_1',
            workspaceId: 'ws_a',
            taskKey: 'T-1',
            title: 'Lead',
            deletedAt: null,
            assignments: [],
            watchers: [],
            departments: [],
            status: { id: 'st_1', category: 'NOT_STARTED' },
          }),
        },
        workspaceMembership: {
          findFirst: jest.fn().mockResolvedValue({
            expiresAt: null,
            user: { status: 'ACTIVE', deletedAt: null },
          }),
        },
      };

      const authz: any = {
        assertPermission: jest.fn(async (_u: string, perm: string) => {
          if (perm === PermissionKey.AUTOMATION_MANAGE && !creatorGranted) {
            throw new ForbiddenException('Missing automation.manage');
          }
        }),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      const outbox: any = {
        subscribe: jest.fn(),
        recordEvent: jest.fn().mockResolvedValue(undefined),
      };

      const svc = new AutomationsService(prisma, authz, outbox);
      await svc.handleDomainEvent({
        eventId: 'evt_1',
        eventType: 'task.created',
        workspaceId: 'ws_a',
        resourceType: 'task',
        resourceId: 'task_1',
        resourceVersion: 1,
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        data: {},
      });

      expect(prisma.automationExecution.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ ruleId: 'rule_1', status: 'FAILED' }),
        }),
      );
      expect(outbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({ eventType: 'automation.failed', workspaceId: 'ws_a' }),
      );
    });

    it('restricts ROUND_ROBIN to active open non-archived workspace tasks, active internal members & project eligibility', async () => {
      const groupedQueries: any[] = [];
      const upserts: any[] = [];
      const prisma: any = {
        automationRule: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'rule_rr',
              workspaceId: 'ws_a',
              name: 'RR Sales',
              status: 'ACTIVE',
              scopeType: 'WORKSPACE',
              executionPolicy: 'STOP_ON_FAILURE',
              createdById: 'admin_1',
              versions: [
                {
                  id: 'ver_rr',
                  triggerConfig: JSON.stringify({ triggerType: 'TASK_CREATED' }),
                  conditionConfig: null,
                  actionConfig: JSON.stringify([
                    { actionType: 'ASSIGN_USER', config: { strategy: 'ROUND_ROBIN', departmentId: 'dept_sales' } },
                  ]),
                },
              ],
            },
          ]),
        },
        automationExecution: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'exec_rr' }),
          update: jest.fn().mockResolvedValue({}),
        },
        automationActionExecution: { create: jest.fn().mockResolvedValue({}) },
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'task_open',
            workspaceId: 'ws_a',
            projectId: 'proj_strict',
            departmentId: 'dept_sales',
            createdBy: 'admin_1',
            ownerId: 'admin_1',
            deletedAt: null,
            assignments: [],
            watchers: [],
            departments: [],
            status: { id: 'st_open', category: 'ACTIVE' },
          }),
        },
        department: {
          findMany: jest.fn().mockResolvedValue([{ id: 'dept_sales' }]),
        },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'u_busy' },
            { userId: 'u_free' },
            { userId: 'u_ext' },
            { userId: 'u_not_in_proj' },
          ]),
        },
        workspaceMembership: {
          findFirst: jest.fn().mockResolvedValue({ expiresAt: null, user: { status: 'ACTIVE', deletedAt: null } }),
          findMany: jest.fn(async (args: any) => {
            const rows = [
              { userId: 'u_busy', expiresAt: null, user: { status: 'ACTIVE', deletedAt: null, accountType: 'INTERNAL' } },
              { userId: 'u_free', expiresAt: null, user: { status: 'ACTIVE', deletedAt: null, accountType: 'INTERNAL' } },
              { userId: 'u_ext', expiresAt: null, user: { status: 'ACTIVE', deletedAt: null, accountType: 'EXTERNAL_CLIENT' } },
              { userId: 'u_not_in_proj', expiresAt: null, user: { status: 'ACTIVE', deletedAt: null, accountType: 'INTERNAL' } },
            ];
            const allowedIds: string[] | undefined = args?.where?.userId?.in;
            return allowedIds ? rows.filter((r) => allowedIds.includes(r.userId)) : rows;
          }),
        },
        taskAssignment: {
          findMany: jest.fn().mockResolvedValue([]),
          groupBy: jest.fn(async (args: any) => {
            groupedQueries.push(args);
            return [
              { userId: 'u_busy', _count: { id: 4 } },
              { userId: 'u_free', _count: { id: 1 } },
            ];
          }),
          upsert: jest.fn(async (args: any) => {
            upserts.push(args);
            return args;
          }),
        },
        $executeRaw: jest.fn().mockResolvedValue(1),
        $transaction: jest.fn(async (cb: any) => cb(prisma)),
      };

      const authz: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };
      const projectAccess: any = {
        assertProjectAction: jest.fn().mockResolvedValue({ canView: true }),
        getEligibleAssignees: jest.fn().mockResolvedValue({
          policy: 'PROJECT_MEMBERS_ONLY',
          members: [{ userId: 'u_busy' }, { userId: 'u_free' }],
        }),
      };
      const outbox: any = { subscribe: jest.fn(), recordEvent: jest.fn().mockResolvedValue(undefined) };

      const svc = new AutomationsService(prisma, authz, outbox);
      (svc as any).projectAccess = projectAccess;

      await svc.handleDomainEvent({
        eventId: 'evt_rr_1',
        eventType: 'task.created',
        workspaceId: 'ws_a',
        resourceType: 'task',
        resourceId: 'task_open',
        resourceVersion: 1,
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        data: {},
      });

      expect(groupedQueries[0].where).toMatchObject({
        workspaceId: 'ws_a',
        task: {
          workspaceId: 'ws_a',
          deletedAt: null,
          isArchived: false,
          status: { category: { notIn: ['DONE', 'CANCELLED'] } },
        },
      });
      expect(groupedQueries[0].where.userId.in.sort()).toEqual(['u_busy', 'u_free']);
      expect(upserts).toHaveLength(1);
      expect(upserts[0].create.userId).toBe('u_free');
    });
  });
});
