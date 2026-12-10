import { BadRequestException, ConflictException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DevFallbackStore, DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID } from '../../src/core/database/dev-fallback.store';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { TaskUnifiedService } from '../../src/modules/tasks/services/task-unified.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { DepartmentsService } from '../../src/modules/departments/services/departments.service';
import { TaskListsService } from '../../src/modules/task-lists/services/task-lists.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { CreateTaskDto, CreateUnifiedTaskDto } from '../../src/modules/tasks/dto/task.dto';
import { ProjectListQueryDto } from '../../src/modules/projects/dto/project.dto';

function makeP1001PrismaMock() {
  const rejectDb = () =>
    jest.fn().mockImplementation(async () => {
      throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
        code: 'P1001',
      });
    });

  const makeModelDelegate = () =>
    new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === 'then') return undefined;
          return rejectDb();
        },
      },
    );

  return new Proxy(
    {
      $transaction: jest.fn().mockImplementation(async () => {
        throw Object.assign(new Error("Can't reach database server at localhost:5432"), {
          code: 'P1001',
        });
      }),
    },
    {
      get(target: any, prop) {
        if (prop in target) return target[prop];
        if (prop === 'then') return undefined;
        target[prop] = makeModelDelegate();
        return target[prop];
      },
    },
  ) as any;
}

describe('Unified Add Task System & DevFallback Integration Tests', () => {
  let devStore: DevFallbackStore;
  let prismaMock: any;
  let authzMock: any;
  let auditMock: any;
  let taskStatusesService: TaskStatusesService;
  let taskListsService: TaskListsService;
  let projectAccess: ProjectAccessService;
  let departmentsService: DepartmentsService;
  let tasksService: TasksService;
  let taskUnifiedService: TaskUnifiedService;
  let projectsServiceMock: any;

  const user2Id = 'dev_user_alice';
  const user3Id = 'dev_user_bob';
  const externalClientUserId = 'dev_client_ext';
  const suspendedUserId = 'dev_user_suspended';

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    devStore = new DevFallbackStore();
    prismaMock = makeP1001PrismaMock();
    authzMock = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
        isOwner: true,
        permissions: {},
      }),
    };
    auditMock = { logEvent: jest.fn().mockResolvedValue(undefined) };

    // Add real additional internal teammates + suspended & external client negative fixtures in devStore
    devStore.memberships.set('mem_ws_alice', {
      id: 'mem_ws_alice',
      workspaceId: DEV_WORKSPACE_ID,
      userId: user2Id,
      roleId: 'role_member',
      status: 'ACTIVE',
      designation: 'Senior Engineer',
      employeeCode: 'EMP-0002',
      user: {
        id: user2Id,
        displayName: 'Alice Developer',
        phoneNumber: '+919800000002',
        status: 'ACTIVE',
        accountType: 'INTERNAL',
        deletedAt: null,
      },
      employee: { employeeCode: 'EMP-0002', designation: 'Senior Engineer', status: 'ACTIVE' },
    });

    devStore.memberships.set('mem_ws_bob', {
      id: 'mem_ws_bob',
      workspaceId: DEV_WORKSPACE_ID,
      userId: user3Id,
      roleId: 'role_member',
      status: 'ACTIVE',
      designation: 'QA Engineer',
      employeeCode: 'EMP-0003',
      user: {
        id: user3Id,
        displayName: 'Bob Tester',
        phoneNumber: '+919800000003',
        status: 'ACTIVE',
        accountType: 'INTERNAL',
        deletedAt: null,
      },
      employee: { employeeCode: 'EMP-0003', designation: 'QA Engineer', status: 'ACTIVE' },
    });

    devStore.memberships.set('mem_ws_ext', {
      id: 'mem_ws_ext',
      workspaceId: DEV_WORKSPACE_ID,
      userId: externalClientUserId,
      roleId: 'role_client',
      status: 'ACTIVE',
      user: {
        id: externalClientUserId,
        displayName: 'External Client User',
        status: 'ACTIVE',
        accountType: 'CLIENT_EXTERNAL',
        deletedAt: null,
      },
    });

    devStore.memberships.set('mem_ws_susp', {
      id: 'mem_ws_susp',
      workspaceId: DEV_WORKSPACE_ID,
      userId: suspendedUserId,
      roleId: 'role_member',
      status: 'SUSPENDED',
      user: {
        id: suspendedUserId,
        displayName: 'Suspended Teammate',
        status: 'SUSPENDED',
        accountType: 'INTERNAL',
        deletedAt: null,
      },
    });

    taskStatusesService = new TaskStatusesService(prismaMock, authzMock, auditMock, devStore);
    taskListsService = new TaskListsService(prismaMock, authzMock, auditMock, devStore);
    projectAccess = new ProjectAccessService(prismaMock, authzMock, devStore);
    departmentsService = new DepartmentsService(prismaMock, authzMock, auditMock, projectAccess, devStore);
    tasksService = new TasksService(
      prismaMock,
      authzMock,
      auditMock,
      taskStatusesService,
      undefined,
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
      devStore,
    );

    projectsServiceMock = {
      listProjects: jest.fn(async () => Array.from(devStore.projects.values())),
    };

    taskUnifiedService = new TaskUnifiedService(
      prismaMock,
      authzMock,
      tasksService,
      projectsServiceMock,
      projectAccess,
      undefined,
      {
        getMembers: jest.fn(async (_u: string, wsId: string) =>
          devStore
            .getWorkspaceMembers(wsId)
            .filter((m) => m.status === 'ACTIVE' && m.user?.accountType !== 'CLIENT_EXTERNAL'),
        ),
      } as any,
      departmentsService,
      taskListsService,
      taskStatusesService,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      devStore,
    );
  });

  describe('DTO Validation & Sanitization', () => {
    it('accepts non-UUID dev entity IDs and strips empty optional IDs without throwing 400', async () => {
      const dto = plainToInstance(CreateTaskDto, {
        title: 'Build Unified Add Task',
        projectId: '',
        departmentId: 'dev_dept_1',
        milestoneId: '',
        assigneeIds: ['admin_dev_id_001', '', 'admin_dev_id_001'],
        statusId: undefined,
      });

      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
      expect(dto.projectId).toBeUndefined();
      expect(dto.milestoneId).toBeUndefined();
      expect(dto.assigneeIds).toEqual(['admin_dev_id_001']);
    });

    it('transforms query string forTaskCreation cleanly into boolean on ProjectListQueryDto', async () => {
      const qTrue = plainToInstance(ProjectListQueryDto, { forTaskCreation: 'true' });
      const qFalse = plainToInstance(ProjectListQueryDto, { forTaskCreation: 'false' });
      expect(qTrue.forTaskCreation).toBe(true);
      expect(qFalse.forTaskCreation).toBe(false);
    });
  });

  describe('DevFallback Unified Task Creation, Deduplication & Validation', () => {
    it('creates a standalone inbox task and deduplicates repeated clicks via idempotencyKey', async () => {
      const first = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Review Q4 Budget',
        priority: 'HIGH',
        assigneeIds: [DEV_ADMIN_USER_ID, user2Id],
        assignmentMode: 'COLLABORATIVE',
        primaryAssigneeId: user2Id,
        idempotencyKey: 'idem_budget_1',
      } as CreateUnifiedTaskDto);

      expect(first.mode).toBe('COLLABORATIVE');
      expect(first.createdCount).toBe(1);
      expect(first.primaryTask.projectId).toBeNull();
      expect(first.primaryTask.assignments).toHaveLength(2);

      // Re-submit with same idempotencyKey -> returns existing deduplicated task cleanly
      const duplicate = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Review Q4 Budget',
        priority: 'HIGH',
        assigneeIds: [DEV_ADMIN_USER_ID, user2Id],
        idempotencyKey: 'idem_budget_1',
      } as CreateUnifiedTaskDto);

      expect(duplicate.createdCount).toBe(1);
      expect(duplicate.primaryTask.id).toBe(first.primaryTask.id);
      expect((duplicate.primaryTask as any).deduplicated).toBe(true);
    });

    it('creates N separate individual tasks across department + explicit assignees without duplicates', async () => {
      const dept = await departmentsService.createDepartment(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        name: 'Engineering',
        code: 'ENG',
      });
      devStore.departmentMembers.set(dept.id, [
        { departmentId: dept.id, userId: user2Id, departmentRole: 'HEAD' },
        { departmentId: dept.id, userId: user3Id, departmentRole: 'MEMBER' },
      ]);

      const res = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Individual Onboarding Checklist',
        departmentId: dept.id,
        assignToDepartmentMembers: true,
        assigneeIds: [user2Id], // overlaps with dept member -> deduplicated!
        assignmentMode: 'INDIVIDUAL',
      } as CreateUnifiedTaskDto);

      expect(res.mode).toBe('INDIVIDUAL');
      expect(res.createdCount).toBe(2);
      expect(res.tasks.map((t: any) => t.assignments[0].userId).sort()).toEqual(
        [user2Id, user3Id].sort(),
      );
    });

    it('rejects startDate > dueDate and rejects external client / suspended assignees', async () => {
      await expect(
        taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
          title: 'Invalid Date Task',
          startDate: '2026-12-15T10:00:00Z',
          dueDate: '2026-12-01T10:00:00Z',
        } as CreateUnifiedTaskDto),
      ).rejects.toThrow(BadRequestException);

      await expect(
        taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
          title: 'Assign External Client',
          assigneeIds: [externalClientUserId],
        } as CreateUnifiedTaskDto),
      ).rejects.toThrow(BadRequestException);

      await expect(
        taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
          title: 'Assign Suspended User',
          assigneeIds: [suspendedUserId],
        } as CreateUnifiedTaskDto),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('Project Assignment Policies, Task Completion Proof & Project Move Conflicts', () => {
    it('enforces PROJECT_MEMBERS_ONLY policy & resolves MOVE_ASSIGNEE_CONFLICT strategies accurately', async () => {
      const sourceProj = {
        id: 'dev_proj_open',
        workspaceId: DEV_WORKSPACE_ID,
        name: 'Open Project',
        identifierPrefix: 'OPN',
        status: 'ACTIVE',
        visibility: 'PUBLIC',
        ownerId: DEV_ADMIN_USER_ID,
        taskAssignmentPolicy: 'ANY_WORKSPACE_MEMBER',
        taskCounter: 0,
        deletedAt: null,
      };
      const restrictedProj = {
        id: 'dev_proj_restricted',
        workspaceId: DEV_WORKSPACE_ID,
        name: 'Strict Project',
        identifierPrefix: 'STR',
        status: 'ACTIVE',
        visibility: 'PUBLIC',
        ownerId: DEV_ADMIN_USER_ID,
        taskAssignmentPolicy: 'PROJECT_MEMBERS_ONLY',
        taskCounter: 0,
        deletedAt: null,
      };
      devStore.projects.set(sourceProj.id, sourceProj);
      devStore.projects.set(restrictedProj.id, restrictedProj);
      devStore.projectMembers.set(restrictedProj.id, [
        { projectId: restrictedProj.id, userId: DEV_ADMIN_USER_ID, role: 'OWNER', user: { id: DEV_ADMIN_USER_ID, displayName: 'Muzammil Khan', status: 'ACTIVE', accountType: 'INTERNAL' } },
      ]);

      // Eligible assignees excludes suspended & external client
      const eligibleOpen = await projectAccess.getEligibleAssignees(sourceProj.id);
      const openIds = eligibleOpen.members.map((m: any) => m.userId);
      expect(openIds).toContain(user2Id);
      expect(openIds).not.toContain(externalClientUserId);
      expect(openIds).not.toContain(suspendedUserId);

      // Create task assigned to Alice inside Open Project
      const created = await taskUnifiedService.createUnifiedTasks(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        title: 'Cross-Project Architecture Review',
        projectId: sourceProj.id,
        assigneeIds: [user2Id],
        requiresCompletionProof: true,
        completionProofType: 'COMMENT',
        completionProofPrompt: 'Provide PR link before completion',
      } as CreateUnifiedTaskDto);

      const taskId = created.primaryTask.id;

      // Attempting completion without proof must block
      await expect(tasksService.completeTask(DEV_ADMIN_USER_ID, taskId)).rejects.toThrow(
        BadRequestException,
      );

      // Submitting proof allows completion
      await tasksService.submitCompletionProof(DEV_ADMIN_USER_ID, taskId, {
        proofType: 'COMMENT',
        notes: 'https://github.com/org/repo/pull/42',
      });
      const completed = await tasksService.completeTask(DEV_ADMIN_USER_ID, taskId);
      expect(completed.status.category).toBe('DONE');
      expect(completed.progress).toBe(100);

      // Moving to Strict Project where Alice is NOT a member triggers 409 conflict on ABORT
      await expect(
        tasksService.moveTask(DEV_ADMIN_USER_ID, taskId, {
          targetProjectId: restrictedProj.id,
          assigneeConflictResolution: 'ABORT',
        }),
      ).rejects.toThrow(ConflictException);

      // Moving with UNASSIGN_INELIGIBLE resolves conflict and moves task cleanly
      const moved = await tasksService.moveTask(DEV_ADMIN_USER_ID, taskId, {
        targetProjectId: restrictedProj.id,
        assigneeConflictResolution: 'UNASSIGN_INELIGIBLE',
      });
      expect(moved.projectId).toBe(restrictedProj.id);
      expect(moved.assignments).toHaveLength(0);

      // Detaching to Inbox clears projectId & resets client visibility
      const detached = await tasksService.moveTask(DEV_ADMIN_USER_ID, taskId, {
        detachFromProject: true,
      });
      expect(detached.projectId).toBeNull();
      expect(detached.visibility).toBe('INTERNAL_ONLY');
    });

    it('persists drafts and resolves templates safely excluding unavailable projects or external users', async () => {
      const savedDraft = await taskUnifiedService.saveTaskDraft(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        contextKey: 'global',
        title: 'Draft Title',
        draftData: { title: 'Draft Title', priority: 'HIGH' },
      });
      expect((savedDraft.parsedDraft as any).priority).toBe('HIGH');

      const fetchedDraft = await taskUnifiedService.getTaskDraft(
        DEV_ADMIN_USER_ID,
        DEV_WORKSPACE_ID,
        'global',
      );
      expect(fetchedDraft?.title).toBe('Draft Title');

      const tmpl = await taskUnifiedService.createTaskTemplate(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        name: 'Security Audit Template',
        scopeType: 'WORKSPACE',
        templateData: {
          title: 'Security Checklist Run',
          priority: 'URGENT',
          assigneeIds: [user2Id, externalClientUserId],
          projectId: 'missing_proj',
          requiresCompletionProof: true,
        },
      });

      const resolved = await taskUnifiedService.resolveTemplateForAddTask(
        DEV_ADMIN_USER_ID,
        DEV_WORKSPACE_ID,
        tmpl.id,
      );
      expect(resolved.resolvedFields.projectId).toBeNull();
      expect(resolved.resolvedFields.assigneeIds).toEqual([user2Id]);
      expect(resolved.warnings.length).toBeGreaterThanOrEqual(2);
    });

    it('validates evidence rules saved in a template and hands them back when applied', async () => {
      await expect(
        taskUnifiedService.createTaskTemplate(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
          name: 'Broken evidence',
          scopeType: 'WORKSPACE',
          templateData: { title: 'x', completionEvidenceRules: { formFields: [{ key: 'Bad Key!', type: 'text' }] } },
        }),
      ).rejects.toThrow(BadRequestException);

      const tmpl = await taskUnifiedService.createTaskTemplate(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        name: 'Field visit',
        scopeType: 'PERSONAL',
        templateData: {
          title: 'Site visit',
          requiresCompletionProof: true,
          completionProofMode: 'ALL_SELECTED',
          completionProofTypes: ['PHOTO', 'COMMENT'],
          completionProofMinAttachments: 2,
          completionEvidenceRules: { signature: { required: true, label: 'Client sign-off' }, requireApproval: true },
        },
      });
      const resolved = await taskUnifiedService.resolveTemplateForAddTask(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, tmpl.id);
      expect(resolved.resolvedFields).toMatchObject({
        completionProofMode: 'ALL_SELECTED',
        completionProofTypes: ['PHOTO', 'COMMENT'],
        completionProofMinAttachments: 2,
      });
      expect(resolved.resolvedFields.completionEvidenceRules).toMatchObject({
        signature: { required: true, label: 'Client sign-off' },
        requireApproval: true,
      });
    });
  });
});
