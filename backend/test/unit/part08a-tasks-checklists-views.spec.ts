import { ConflictException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  DevFallbackStore,
  DEV_ADMIN_USER_ID,
  DEV_WORKSPACE_ID,
} from '../../src/core/database/dev-fallback.store';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { TaskStatusesService } from '../../src/modules/task-statuses/services/task-statuses.service';
import { TaskListsService } from '../../src/modules/task-lists/services/task-lists.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';
import { CustomFieldsService } from '../../src/modules/custom-fields/services/custom-fields.service';
import { ProductivityViewsService } from '../../src/modules/productivity-views/services/productivity-views.service';
import { TaskRemindersService } from '../../src/modules/task-settings/services/task-reminders.service';
import { ApprovalsService } from '../../src/modules/approvals/services/approvals.service';
import {
  SubmitTaskCompletionProofDto,
  TaskQueryDto,
  UpdateTaskDto,
  UpsertTaskRecurrenceDto,
} from '../../src/modules/tasks/dto/task.dto';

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

describe('Part 08A: Task Editing, Non-Destructive Checklists, Query Engine & Views Suite', () => {
  let devStore: DevFallbackStore;
  let prismaMock: any;
  let authzMock: any;
  let auditMock: any;
  let outboxMock: any;
  let taskStatusesService: TaskStatusesService;
  let taskListsService: TaskListsService;
  let projectAccess: ProjectAccessService;
  let taskRemindersService: TaskRemindersService;
  let checklistsService: ChecklistsService;
  let customFieldsService: CustomFieldsService;
  let tasksService: TasksService;
  let productivityViewsService: ProductivityViewsService;

  const user2Id = 'dev_user_alice';
  const user3Id = 'dev_user_bob';

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    devStore = new DevFallbackStore();
    prismaMock = makeP1001PrismaMock();

    authzMock = {
      assertPermission: jest.fn().mockResolvedValue(undefined),
      can: jest.fn().mockResolvedValue(true),
      getEffectiveScope: jest.fn().mockResolvedValue('ALL'),
      resolveUserSecurityContext: jest.fn().mockResolvedValue({
        isOwner: true,
        effectivePermissions: [
          'checklist.configure',
          'checklist.complete',
          'checklist.submit_proof',
          'checklist.review',
        ],
      }),
      resolveEffectivePermissionMatrix: jest.fn().mockResolvedValue({
        isOwner: true,
        permissions: {},
      }),
    };
    auditMock = { logEvent: jest.fn().mockResolvedValue(undefined) };
    outboxMock = { recordEvent: jest.fn().mockResolvedValue({ id: 'evt_1' }) };

    devStore.memberships.set('mem_ws_alice', {
      id: 'mem_ws_alice',
      workspaceId: DEV_WORKSPACE_ID,
      userId: user2Id,
      roleId: 'role_member',
      status: 'ACTIVE',
      user: { id: user2Id, displayName: 'Alice Engineer', status: 'ACTIVE', accountType: 'INTERNAL', deletedAt: null },
    });
    devStore.memberships.set('mem_ws_bob', {
      id: 'mem_ws_bob',
      workspaceId: DEV_WORKSPACE_ID,
      userId: user3Id,
      roleId: 'role_member',
      status: 'ACTIVE',
      user: { id: user3Id, displayName: 'Bob Reviewer', status: 'ACTIVE', accountType: 'INTERNAL', deletedAt: null },
    });

    taskStatusesService = new TaskStatusesService(prismaMock, authzMock, auditMock, devStore);
    taskListsService = new TaskListsService(prismaMock, authzMock, auditMock, devStore);
    projectAccess = new ProjectAccessService(prismaMock, authzMock, devStore);
    taskRemindersService = new TaskRemindersService(prismaMock, {} as any, {} as any, {} as any, devStore);
    checklistsService = new ChecklistsService(
      prismaMock,
      authzMock,
      undefined,
      taskRemindersService,
      undefined,
      devStore,
      outboxMock,
      projectAccess,
      undefined,
    );
    customFieldsService = new CustomFieldsService(prismaMock, authzMock, devStore, outboxMock, projectAccess);
    tasksService = new TasksService(
      prismaMock,
      authzMock,
      auditMock,
      taskStatusesService,
      outboxMock,
      projectAccess,
      undefined,
      undefined,
      undefined,
      undefined,
      taskRemindersService,
      checklistsService,
      customFieldsService,
      undefined,
      undefined,
      undefined,
      devStore,
    );
    productivityViewsService = new ProductivityViewsService(
      prismaMock,
      authzMock,
      auditMock,
      projectAccess,
      undefined,
      devStore,
      tasksService,
    );
  });

  afterEach(() => {
    taskRemindersService?.onModuleDestroy();
  });

  describe('Part 08A DTO Validation', () => {
    it('accepts full UpdateTaskDto, TaskQueryDto facets, UpsertTaskRecurrenceDto, and VOICE_NOTE/FILE proof types', async () => {
      const updateDto = plainToInstance(UpdateTaskDto, {
        title: 'Edited Task Title',
        dueDate: null,
        assigneeIds: [DEV_ADMIN_USER_ID, user2Id],
        departmentIds: [],
        watcherIds: [user3Id],
        expectedVersion: 2,
        editScope: 'THIS_ONLY',
      });
      const queryDto = plainToInstance(TaskQueryDto, {
        workspaceId: DEV_WORKSPACE_ID,
        scope: 'MINE',
        mineMode: 'ASSIGNED_TO_ME',
        statusFilter: 'AWAITING_APPROVAL',
        sortBy: 'OVERDUE_FIRST',
        groupBy: 'PRIORITY',
      });
      const recDto = plainToInstance(UpsertTaskRecurrenceDto, {
        recurrenceType: 'WEEKLY',
        frequency: 1,
        behavior: 'SCHEDULE_BASED',
        endMode: 'NEVER',
      });
      const proofVoice = plainToInstance(SubmitTaskCompletionProofDto, {
        proofType: 'VOICE_NOTE',
        attachmentUrl: 'https://cdn.example.com/voice.webm',
      });

      expect(await validate(updateDto)).toHaveLength(0);
      expect(await validate(queryDto)).toHaveLength(0);
      expect(await validate(recDto)).toHaveLength(0);
      expect(await validate(proofVoice)).toHaveLength(0);
    });
  });

  describe('Non-Destructive Task Editing, Checklist Sync & Optimistic Concurrency', () => {
    it('edits task properties, clears dueDate, syncs checklists non-destructively preserving completed/proof states, and enforces expectedVersion 409', async () => {
      const lists = Array.from(devStore.taskLists.values()).filter((l) => l.workspaceId === DEV_WORKSPACE_ID);
      const listId = lists[0].id;

      const created = await tasksService.createTask(DEV_ADMIN_USER_ID, listId, {
        title: 'Inspect Substation Transformers',
        priority: 'MEDIUM',
        dueDate: '2026-12-10T10:00:00.000Z',
        assigneeIds: [DEV_ADMIN_USER_ID],
        instructions: 'Original step',
        links: [{ label: 'Wiring Diagram', url: 'https://example.com/wiring' }],
        requiresLocationVerification: true,
        locationVerificationConfig: { radiusMeters: 100 },
        checklists: [
          {
            title: 'Safety Pre-Checks',
            items: [
              { title: 'Isolate main breaker', isRequired: true, proofRequired: true, proofTypes: ['PHOTO'] },
              { title: 'Check oil gauge', isRequired: true },
            ],
          },
        ],
      } as any);

      const cl = created.checklists[0];
      const item1 = cl.items[0];
      const item2 = cl.items[1];

      // Submit proof on item1 via ChecklistsService (which records proof submission & completes item1)
      await checklistsService.submitItemProof(DEV_ADMIN_USER_ID, item1.id, {
        proofType: 'PHOTO',
        textNote: 'Verified breaker label',
        attachments: [
          {
            originalFileName: 'breaker.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 2048,
            storageKey: 'uploads/breaker.jpg',
          },
        ],
      } as any);

      const beforeEdit = await tasksService.getTask(DEV_ADMIN_USER_ID, created.id);

      const updated = await tasksService.updateTask(DEV_ADMIN_USER_ID, created.id, {
        title: 'Inspect Substation Transformers v2',
        priority: 'URGENT',
        dueDate: null,
        assigneeIds: [DEV_ADMIN_USER_ID, user2Id],
        watcherIds: [user3Id],
        expectedVersion: beforeEdit.version,
        checklists: [
          {
            id: cl.id,
            title: 'Safety Pre-Checks Updated',
            items: [
              {
                id: item1.id,
                title: 'Isolate main breaker',
                isRequired: true,
                proofRequired: true,
                proofTypes: ['PHOTO', 'TEXT'],
              },
              {
                id: item2.id,
                title: 'Check oil gauge & pressure',
                isRequired: false,
              },
              {
                title: 'Log thermal scan',
                isRequired: true,
              },
            ],
          },
        ],
      } as any);

      expect(updated.title).toBe('Inspect Substation Transformers v2');
      expect(updated.priority).toBe('URGENT');
      expect(updated.dueDate).toBeNull();
      expect(updated.version).toBeGreaterThan(beforeEdit.version || 1);
      expect(updated.assignments.map((a: any) => a.userId)).toEqual(expect.arrayContaining([DEV_ADMIN_USER_ID, user2Id]));

      const syncedCl = updated.checklists[0];
      expect(syncedCl.id).toBe(cl.id);
      expect(syncedCl.items).toHaveLength(3);
      const preserved1 = syncedCl.items.find((i: any) => i.id === item1.id);
      expect(preserved1.isCompleted).toBe(true);
      expect(preserved1.submissions).toHaveLength(1);
      expect(syncedCl.items.find((i: any) => i.id === item2.id)?.title).toBe('Check oil gauge & pressure');

      // Stale version throws ConflictException
      await expect(
        tasksService.updateTask(DEV_ADMIN_USER_ID, created.id, {
          title: 'Stale Write',
          expectedVersion: 1,
        } as any),
      ).rejects.toThrow(ConflictException);

      // Detailed activity trail logged
      const activity = await tasksService.getTaskActivity(DEV_ADMIN_USER_ID, created.id);
      expect(activity.length).toBeGreaterThan(0);
    });
  });

  describe('Checklists Service Governance, Reorder, Duplicate & Permission Separation', () => {
    it('re-triggers approval invalidation on material edits, duplicates/archives cleanly, and separates CHECKLIST_CONFIGURE vs CHECKLIST_COMPLETE', async () => {
      const lists = Array.from(devStore.taskLists.values()).filter((l) => l.workspaceId === DEV_WORKSPACE_ID);
      const task = await tasksService.createTask(DEV_ADMIN_USER_ID, lists[0].id, {
        title: 'Checklist Lifecycle Task',
      } as any);

      const cl = await checklistsService.createChecklist(DEV_ADMIN_USER_ID, task.id, {
        title: 'QA Checklist',
      });
      const itemA = await checklistsService.addItem(DEV_ADMIN_USER_ID, cl.id, {
        title: 'Verify voltage',
        approvalRequired: true,
      });
      const itemB = await checklistsService.addItem(DEV_ADMIN_USER_ID, cl.id, {
        title: 'Record serial',
      });

      const rawTask = devStore.tasks.get(task.id);
      const targetIt = rawTask?.checklists?.[0]?.items?.find((i: any) => i.id === itemA.id);
      if (targetIt) {
        targetIt.approvalStatus = 'APPROVED';
        targetIt.reviewedById = user3Id;
        targetIt.isCompleted = true;
      }

      // Material change (title) resets APPROVED -> PENDING and clears reviewer metadata
      const editedA = await checklistsService.updateItem(DEV_ADMIN_USER_ID, itemA.id, {
        title: 'Verify voltage under load',
      });
      expect(editedA.approvalStatus).toBe('PENDING');
      expect(editedA.reviewedById).toBeNull();

      // Reorder items
      const reordered = await checklistsService.reorderItems(DEV_ADMIN_USER_ID, cl.id, [itemB.id, itemA.id]);
      expect(reordered[0].id).toBe(itemB.id);
      expect(reordered[1].id).toBe(itemA.id);

      // Duplicate checklist resets completion/approval state cleanly
      const clonedCl = await checklistsService.duplicateChecklist(DEV_ADMIN_USER_ID, cl.id);
      expect(clonedCl.id).not.toBe(cl.id);
      expect(clonedCl.title).toContain('Copy');
      expect(clonedCl.items).toHaveLength(2);
      expect(clonedCl.items.every((i: any) => !i.isCompleted)).toBe(true);

      // Archive & restore checklist item
      await checklistsService.archiveOrRestoreItem(DEV_ADMIN_USER_ID, itemB.id, true);
      const activeListOnly = await checklistsService.getTaskChecklists(DEV_ADMIN_USER_ID, task.id, false);
      expect(activeListOnly.find((c: any) => c.id === cl.id).items.some((i: any) => i.id === itemB.id)).toBe(false);

      await checklistsService.archiveOrRestoreItem(DEV_ADMIN_USER_ID, itemB.id, false);
      const restoredList = await checklistsService.getTaskChecklists(DEV_ADMIN_USER_ID, task.id, false);
      expect(restoredList.find((c: any) => c.id === cl.id).items.some((i: any) => i.id === itemB.id)).toBe(true);

      // Permission separation: user holding ONLY CHECKLIST_COMPLETE cannot edit structure or governance rules
      authzMock.resolveUserSecurityContext.mockResolvedValue({
        isOwner: false,
        effectivePermissions: ['checklist.complete'],
      });
      authzMock.can.mockImplementation(async (_uid: string, perm: string) => perm === 'checklist.complete');
      await expect(
        checklistsService.updateItem(user2Id, itemA.id, { title: 'Unauthorized structure edit' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        checklistsService.updateItem(user2Id, itemA.id, { proofRequired: true }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Unified Query Engine, Scopes, 12 Status Chips, Facets, Bulk Partial Errors & Personal Isolation', () => {
    it('computes live 12 statusCounts & scopeCounts, filters by customFields/overdue/approval/blocked, groups, sorts, and reports partial bulkErrors', async () => {
      const lists = Array.from(devStore.taskLists.values()).filter((l) => l.workspaceId === DEV_WORKSPACE_ID);
      const listId = lists[0].id;
      const pastDue = new Date(Date.now() - 86_400_000).toISOString();

      // Seed custom field
      const existingCf = devStore.customFields.get(DEV_WORKSPACE_ID) || [];
      devStore.customFields.set(DEV_WORKSPACE_ID, [
        ...existingCf,
        {
          id: 'cf_env',
          workspaceId: DEV_WORKSPACE_ID,
          name: 'Environment',
          fieldType: 'TEXT',
        },
      ]);

      const t1 = await tasksService.createTask(DEV_ADMIN_USER_ID, listId, {
        title: 'Alpha Overdue Proof Task',
        priority: 'URGENT',
        dueDate: pastDue,
        assigneeIds: [DEV_ADMIN_USER_ID],
        requiresCompletionProof: true,
        completionProofType: 'PHOTO',
        customFieldValues: [{ customFieldId: 'cf_env', value: 'PRODUCTION' }],
      } as any);

      const t2 = await tasksService.createTask(DEV_ADMIN_USER_ID, listId, {
        title: 'Beta Repeating Task',
        priority: 'LOW',
        assigneeIds: [user2Id],
        recurrenceRule: { recurrenceType: 'DAILY', frequency: 1 },
      } as any);

      const t3 = await tasksService.createTask(DEV_ADMIN_USER_ID, listId, {
        title: 'Gamma Awaiting Approval Task',
        priority: 'HIGH',
        assigneeIds: [DEV_ADMIN_USER_ID],
        requiresApproval: true,
        approvalStatus: 'PENDING',
      } as any);
      // Mark approvalStatus PENDING in devStore to match submitted approval
      const rawT3 = devStore.tasks.get(t3.id);
      rawT3.approvalStatus = 'PENDING';
      devStore.tasks.set(t3.id, rawT3);

      const allRes = await tasksService.queryTasks(DEV_ADMIN_USER_ID, {
        workspaceId: DEV_WORKSPACE_ID,
        scope: 'ALL',
        statusFilter: 'ALL',
        includeCounts: true,
        groupBy: 'PRIORITY',
        sortBy: 'PRIORITY',
      });

      expect(allRes.meta.scopeCounts?.ALL).toBeGreaterThanOrEqual(3);
      expect(allRes.meta.statusCounts?.OVERDUE).toBeGreaterThanOrEqual(1);
      expect(allRes.meta.statusCounts?.REPEATING).toBeGreaterThanOrEqual(1);
      expect(allRes.meta.statusCounts?.AWAITING_APPROVAL).toBeGreaterThanOrEqual(1);
      expect(allRes.groups && allRes.groups.length).toBeGreaterThan(0);

      // Custom field filter match
      const cfRes = await tasksService.queryTasks(DEV_ADMIN_USER_ID, {
        workspaceId: DEV_WORKSPACE_ID,
        customFieldFilters: [{ customFieldId: 'cf_env', operator: 'EQUALS', value: 'PRODUCTION' }],
      });
      expect(cfRes.data.map((t: any) => t.id)).toEqual([t1.id]);

      // MINE -> ASSIGNED_BY_ME should include tasks created/assigned to Alice
      const assignedByMe = await tasksService.queryTasks(DEV_ADMIN_USER_ID, {
        workspaceId: DEV_WORKSPACE_ID,
        scope: 'MINE',
        mineMode: 'ASSIGNED_BY_ME',
      });
      expect(assignedByMe.data.some((t: any) => t.id === t2.id)).toBe(true);

      // Bulk complete: t2 succeeds, t1 fails due to missing completion proof -> returns count + errors array
      const bulkRes = await tasksService.bulkOperations(DEV_ADMIN_USER_ID, {
        taskIds: [t1.id, t2.id],
        complete: true,
      });
      expect(bulkRes.count).toBe(1);
      expect(bulkRes.errors?.some((e) => e.taskId === t1.id)).toBe(true);

      // Personal workspace forces MINE / hides workspace DEPT
      const personalWs = Array.from(devStore.workspaces.values()).find((w) => w.type === 'PERSONAL');
      if (personalWs) {
        const personalRes = await tasksService.queryTasks(DEV_ADMIN_USER_ID, {
          workspaceId: personalWs.id,
          scope: 'DEPT',
        });
        expect(personalRes.meta.workspaceType).toBe('PERSONAL');
      }
    });
  });

  describe('TaskRemindersService SPECIFIC_TIME & ProductivityViews & Approvals Gate', () => {
    it('preserves explicit SPECIFIC_TIME scheduledAt even when task has no dueDate', async () => {
      const targetTime = new Date(Date.now() + 3_600_000).toISOString();
      const lists = Array.from(devStore.taskLists.values()).filter((l) => l.workspaceId === DEV_WORKSPACE_ID);
      const task = await tasksService.createTask(DEV_ADMIN_USER_ID, lists[0].id, {
        title: 'Undated Task with Specific Reminder',
        dueDate: null,
      } as any);

      const syncRes = await taskRemindersService.syncRemindersForTask(
        task.id,
        [
          {
            reminderType: 'SPECIFIC_TIME',
            scheduledAt: targetTime,
            channels: ['IN_APP', 'WHATSAPP'],
          },
        ],
        DEV_ADMIN_USER_ID,
      );

      expect(syncRes.scheduledCount).toBe(1);
      const saved = devStore.taskReminders.get(task.id) || [];
      expect(saved).toHaveLength(1);
      expect(saved[0].reminderType).toBe('SPECIFIC_TIME');
      expect(saved[0].isRelative).toBe(false);
      expect(new Date(saved[0].scheduledAt).toISOString()).toBe(targetTime);
    });

    it('creates, duplicates, executes SavedView and persists UserTaskTablePreference', async () => {
      const view = await productivityViewsService.createSavedView(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        name: 'Urgent Hub View',
        viewType: 'BOARD',
        shareScope: 'WORKSPACE',
        isPinned: true,
        filters: { priorities: ['URGENT'], statusFilter: 'ALL' },
      });

      const executed = await productivityViewsService.executeSavedView(DEV_ADMIN_USER_ID, view.id, {
        limit: 25,
      });
      expect(executed.view.id).toBe(view.id);
      expect(Array.isArray(executed.data)).toBe(true);

      const dup = await productivityViewsService.duplicateSavedView(DEV_ADMIN_USER_ID, view.id);
      expect(dup.id).not.toBe(view.id);
      expect(dup.name).toContain('Copy');

      await productivityViewsService.upsertTaskTablePreference(DEV_ADMIN_USER_ID, DEV_WORKSPACE_ID, {
        contextKey: 'TASKS_HUB',
        viewMode: 'TABLE',
        visibleColumns: ['title', 'status', 'priority', 'dueDate'],
        columnWidths: { title: 400 },
        sortBy: 'DUE_DATE',
        sortDirection: 'asc',
        groupBy: 'STATUS',
        defaultSavedViewId: view.id,
      });

      const pref = await productivityViewsService.getTaskTablePreference(
        DEV_ADMIN_USER_ID,
        DEV_WORKSPACE_ID,
        'TASKS_HUB',
      );
      expect(pref.viewMode).toBe('TABLE');
      expect(pref.visibleColumns).toEqual(['title', 'status', 'priority', 'dueDate']);
      expect(pref.defaultSavedViewId).toBe(view.id);
    });

    it('ApprovalsService blocks auto-completing a task on final approval if required checklist items remain incomplete', async () => {
      const mockPrisma: any = {
        approvalRequest: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'req_1',
            workspaceId: DEV_WORKSPACE_ID,
            taskId: 'task_gated_1',
            status: 'IN_REVIEW',
            currentStage: 1,
            totalStages: 1,
            requestedById: user2Id,
            submissionVersion: 1,
            workflow: {
              autoCompleteAction: true,
              stages: JSON.stringify([{ stageIndex: 1, name: 'Lead Signoff', approverType: 'SPECIFIC_USER', approverId: DEV_ADMIN_USER_ID }]),
            },
            decisions: [],
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({ id: 'req_1', ...data })),
        },
        approvalSettings: {
          findUnique: jest.fn().mockResolvedValue({
            enabled: true,
            allowSelfApproval: false,
            requireCommentOnApprove: false,
            requireCommentOnReject: true,
          }),
        },
        workspace: {
          findUnique: jest.fn().mockResolvedValue({ id: DEV_WORKSPACE_ID, ownerId: DEV_ADMIN_USER_ID }),
        },
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({ userId: DEV_ADMIN_USER_ID, status: 'ACTIVE' }),
        },
        approvalDecision: {
          upsert: jest.fn().mockResolvedValue({ id: 'dec_1', decision: 'APPROVE' }),
          findMany: jest.fn().mockResolvedValue([{ stageIndex: 1, approverId: DEV_ADMIN_USER_ID, decision: 'APPROVE' }]),
        },
        approvalAuditLog: { create: jest.fn().mockResolvedValue({}) },
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'task_gated_1',
            workspaceId: DEV_WORKSPACE_ID,
            projectId: 'proj_dev_1',
            version: 2,
            requiresCompletionProof: false,
            completionProofSubmittedAt: null,
            requiresClientApproval: false,
            clientApprovalStatus: 'NONE',
            status: { id: 'st_prog', category: 'ACTIVE' },
            checklists: [
              {
                id: 'cl_1',
                isArchived: false,
                items: [{ id: 'it_1', isRequired: true, isCompleted: false, isArchived: false }],
              },
            ],
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({ id: 'task_gated_1', ...data })),
        },
        taskStatus: {
          findFirst: jest.fn().mockResolvedValue({ id: 'st_done', category: 'DONE' }),
        },
        taskActivity: { create: jest.fn().mockResolvedValue({}) },
      };

      const approvalsSvc = new ApprovalsService(mockPrisma, authzMock, outboxMock);
      await approvalsSvc.submitDecision(DEV_ADMIN_USER_ID, 'req_1', {
        decision: 'APPROVE',
        comment: 'Signoff approved',
      } as any);

      expect(mockPrisma.task.update).toHaveBeenCalledTimes(1);
      const updatePayload = mockPrisma.task.update.mock.calls[0][0].data;
      expect(updatePayload.approvalStatus).toBe('APPROVED');
      // Required checklist item is incomplete -> MUST NOT auto-mark statusId to st_done!
      expect(updatePayload.statusId).toBeUndefined();
    });
  });
});
