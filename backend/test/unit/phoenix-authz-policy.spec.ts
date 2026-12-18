/**
 * Phoenix audit remediation: policy and repository-contract tests (synthetic fixtures, doubles only).
 * Covers PHX-001 (duplicate destination), PHX-002 (inherited subtask privacy), PHX-003/004 (department
 * and workload predicates), PHX-005 (HR document scope), PHX-008 (activity CSV), PHX-009 (time-entry
 * lock/scope), PHX-010 (personal template delete), PHX-039 (shared-report token policy).
 */
import { ForbiddenException, BadRequestException, ConflictException } from '@nestjs/common';
import {
  assertTaskReadable,
  resolveParentTaskForReadPolicy,
} from '../../src/modules/tasks/services/task-read-policy.helper';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import {
  changedCompletionRules,
  mayChangeCompletionRules,
} from '../../src/modules/tasks/services/task-completion-rules-policy.helper';
import { TaskUnifiedService } from '../../src/modules/tasks/services/task-unified.service';
import { EmployeesService } from '../../src/modules/hr/services/employees.service';
import { ActivityFeedService } from '../../src/modules/activity/services/activity-feed.service';
import { ReportsService } from '../../src/modules/reports/services/reports.service';
import { usageWeek, workspaceAllowance } from '../../src/modules/location-intelligence/services/location-quota.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import {
  PermissionKey,
  PermissionScope,
} from '../../src/modules/rbac/constants/permissions.constant';

jest.mock('../../src/modules/tasks/services/task-read-policy.helper', () => {
  const actual = jest.requireActual('../../src/modules/tasks/services/task-read-policy.helper');
  return {
    ...actual,
    resolveTaskReadContext: jest.fn(async () => ({
      readScope: 'ALL',
      myDeptIds: [],
      myDeptSet: new Set<string>(),
      teamReportUserIds: [],
      teamReportUserSet: new Set<string>(),
      accessibleProjectIds: ['proj-public'],
      accessibleProjectSet: new Set(['proj-public']),
      inheritedHiddenTaskIds: [],
      inheritedHiddenTaskSet: new Set<string>(),
    })),
  };
});

const WS = 'ws-a';
const OTHER_WS = 'ws-b';
const ACTOR = 'user-employee';

function denyPrivate() {
  return jest.fn(async (_u: string, projectId: string) => {
    if (projectId === 'proj-private')
      throw new ForbiddenException({ code: 'PROJECT_ACCESS_DENIED' });
    return {};
  });
}

describe('PHX-002 inherited subtask privacy', () => {
  const authz: any = {
    assertPermission: jest.fn(async () => ({})),
    getEffectiveScope: jest.fn(async () => PermissionScope.ALL),
  };

  it('denies a bare subtask whose parent lives in a private project, using storage when the parent is not loaded', async () => {
    const prisma: any = {
      task: {
        findFirst: jest.fn(async ({ where, select }: any) => {
          if (select?.parentTaskId) return { parentTaskId: 'parent-1' };
          if (where.id === 'parent-1' && where.workspaceId === WS)
            return {
              id: 'parent-1',
              workspaceId: WS,
              projectId: 'proj-private',
              assignments: [],
              watchers: [],
              departments: [],
            };
          return null;
        }),
      },
    };
    const projectAccess: any = { assertProjectAction: denyPrivate() };
    const subtask = { id: 'sub-1', workspaceId: WS, projectId: null, parentTaskId: 'parent-1' };
    await expect(
      assertTaskReadable({ prisma, authz, projectAccess }, ACTOR, subtask),
    ).rejects.toThrow(ForbiddenException);
  });

  it('follows the chain above the parent and refuses one that runs in a circle', async () => {
    const rows: Record<string, any> = {
      child: { id: 'child', workspaceId: WS, projectId: null, parentTaskId: 'middle' },
      middle: { id: 'middle', workspaceId: WS, projectId: null, parentTaskId: 'root' },
      root: { id: 'root', workspaceId: WS, projectId: 'proj-private', parentTaskId: null },
    };
    const prisma: any = { task: { findFirst: jest.fn(async ({ where }: any) => rows[where.id] ?? null) } };
    const read = () =>
      assertTaskReadable(
        { prisma, authz, projectAccess: { assertProjectAction: denyPrivate() } },
        ACTOR,
        rows.child,
      );
    await expect(read()).rejects.toThrow(ForbiddenException);
    rows.root.projectId = 'proj-public';
    await expect(read()).resolves.toBeUndefined();
    rows.root.parentTaskId = 'child';
    await expect(read()).rejects.toThrow(ForbiddenException);
    rows.root.parentTaskId = 'gone';
    await expect(read()).rejects.toThrow(ForbiddenException);
  });

  it('gives the same decision for minimal and fully loaded projections', async () => {
    const parent = {
      id: 'parent-1',
      workspaceId: WS,
      projectId: 'proj-private',
      assignments: [],
      watchers: [],
      departments: [],
    };
    const prisma: any = { task: { findFirst: jest.fn(async () => parent) } };
    const projectAccess: any = { assertProjectAction: denyPrivate() };
    const minimal = { id: 'sub-1', workspaceId: WS, projectId: null, parentTaskId: 'parent-1' };
    const loaded = { ...minimal, parentTask: { ...parent, workspaceId: WS } };
    await expect(
      assertTaskReadable({ prisma, authz, projectAccess }, ACTOR, minimal),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      assertTaskReadable({ prisma, authz, projectAccess }, ACTOR, loaded),
    ).rejects.toThrow(ForbiddenException);
  });

  it('fails closed when a parent link exists but the parent is outside the workspace', async () => {
    const prisma: any = { task: { findFirst: jest.fn(async () => null) } };
    const subtask = { id: 'sub-1', workspaceId: WS, projectId: null, parentTaskId: 'parent-in-b' };
    await expect(resolveParentTaskForReadPolicy({ prisma }, subtask)).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.task.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'parent-in-b', workspaceId: WS } }),
    );
  });

  it('allows a workspace-only task with no parent and no project', async () => {
    const prisma: any = { task: { findFirst: jest.fn() } };
    const task = { id: 't-1', workspaceId: WS, projectId: null, parentTaskId: null };
    await expect(
      assertTaskReadable(
        { prisma, authz, projectAccess: { assertProjectAction: denyPrivate() } },
        ACTOR,
        task,
      ),
    ).resolves.toBeUndefined();
    expect(prisma.task.findFirst).not.toHaveBeenCalled();
  });
});

describe('PHX-001 / PHX-020 duplicateTask destination and approval gate', () => {
  function build(lists: Record<string, any>, extra: { gate?: any } = {}) {
    const tx = {
      // Shared-lock re-read of the destination (Prisma.sql values: [listId, workspaceId]).
      $queryRaw: jest.fn(async (sql: any) => {
        const list = lists[sql.values[0]];
        return list && list.status === 'ACTIVE'
          ? [{ id: list.id, project_id: list.projectId }]
          : [];
      }),
      task: {
        create: jest.fn(async ({ data }: any) => ({
          id: 'copy-1',
          taskKey: 'T-9',
          title: data.title,
          ...data,
        })),
      },
      taskAssignment: { createMany: jest.fn(), findMany: jest.fn(async () => []) },
      taskActivity: { create: jest.fn(async () => ({})) },
    };
    const prisma: any = {
      taskList: {
        findFirst: jest.fn(async ({ where }: any) => {
          const list = lists[where.id];
          if (!list || list.workspaceId !== where.workspaceId || where.deletedAt !== null)
            return null;
          return list;
        }),
      },
      $transaction: jest.fn(async (fn: any) => fn(tx)),
      task: { update: jest.fn(async () => ({})) },
    };
    const svc: any = Object.create(TasksService.prototype);
    svc.prisma = prisma;
    svc.authz = { assertPermission: jest.fn(async () => ({})), can: jest.fn(async () => true) };
    svc.projectAccess = { assertProjectAction: jest.fn(async () => ({})) };
    svc.devStore = undefined;
    svc.approvalGate = extra.gate;
    svc.customFieldsService = undefined;
    svc.getTask = jest.fn(async () => ({
      id: 'orig-1',
      workspaceId: WS,
      projectId: 'proj-a',
      taskListId: 'list-a',
      statusId: 'st-1',
      title: 'Source',
      priority: 'MEDIUM',
      taskType: 'TASK',
      category: 'WORK',
      assignments: [],
      labels: [],
      checklists: [],
      departments: [],
      visibility: 'INTERNAL_ONLY',
      visibleClientIds: null,
      taskGroupId: 'grp-a',
      milestoneId: 'ms-a',
    }));
    svc.generateTaskKey = jest.fn(async () => ({ taskNumber: 9, taskKey: 'T-9' }));
    svc.openStatusFor = jest.fn(async () => 'st-1');
    svc.emitTaskEvent = jest.fn(async () => undefined);
    return { svc, prisma, tx };
  }

  const lists = {
    'list-a': {
      id: 'list-a',
      workspaceId: WS,
      projectId: 'proj-a',
      status: 'ACTIVE',
      archivedAt: null,
    },
    'list-ws': {
      id: 'list-ws',
      workspaceId: WS,
      projectId: null,
      status: 'ACTIVE',
      archivedAt: null,
    },
    'list-arch': {
      id: 'list-arch',
      workspaceId: WS,
      projectId: 'proj-a',
      status: 'ARCHIVED',
      archivedAt: new Date(),
    },
    'list-b': {
      id: 'list-b',
      workspaceId: OTHER_WS,
      projectId: 'proj-b',
      status: 'ACTIVE',
      archivedAt: null,
    },
  };

  it('copies into an authorized same-workspace project list with matching project and list keys', async () => {
    const { svc, tx } = build(lists);
    await svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-a' });
    expect(tx.task.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: WS,
          projectId: 'proj-a',
          taskListId: 'list-a',
          taskGroupId: 'grp-a',
        }),
      }),
    );
  });

  it('moves a copy to a workspace-level list as projectless and clears project-bound fields', async () => {
    const { svc, tx } = build(lists);
    await svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-ws' });
    const data = tx.task.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      projectId: null,
      taskListId: 'list-ws',
      taskGroupId: null,
      milestoneId: null,
      visibility: 'INTERNAL_ONLY',
      visibleClientIds: null,
    });
  });

  it('rejects a foreign-workspace list without any write', async () => {
    const { svc, prisma, tx } = build(lists);
    await expect(
      svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-b' }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.task.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an archived destination and an archived omitted destination with a conflict and no write', async () => {
    const { svc, tx } = build(lists);
    await expect(
      svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-arch' }),
    ).rejects.toThrow(ConflictException);
    expect(tx.task.create).not.toHaveBeenCalled();
    const archivedOrigin = build({
      ...lists,
      'list-a': { ...lists['list-a'], status: 'ARCHIVED' },
    });
    await expect(archivedOrigin.svc.duplicateTask(ACTOR, 'orig-1', {})).rejects.toThrow(
      ConflictException,
    );
    expect(archivedOrigin.tx.task.create).not.toHaveBeenCalled();
  });

  /** The gate runs the write and the hold in one transaction, as ApprovalGateService.write does. */
  const gateOf = (created: jest.Mock) => ({
    created,
    write: jest.fn(async (_ws: string, work: any) => work(currentTx)),
    holdOf: jest.fn(async () => null),
  });
  let currentTx: any;

  it('creates the copy and its hold in one transaction, and announces nothing when the hold fails', async () => {
    const gate = gateOf(
      jest.fn(async () => {
        throw new Error('gate down');
      }),
    );
    const { svc, prisma, tx } = build(lists, { gate });
    currentTx = tx;
    await expect(
      svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-a' }),
    ).rejects.toThrow('gate down');
    expect(gate.created).toHaveBeenCalledWith(ACTOR, 'copy-1', tx);
    // Rolled back by the transaction, not repaired afterwards
    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(svc.emitTaskEvent).not.toHaveBeenCalled();
  });

  it('applies the creation gate before publishing the copy and leaves the notice to the release', async () => {
    const gate = gateOf(
      jest.fn(async () => ({
        held: { id: 'req-1', checkpoint: 'CREATION' },
        announced: true,
        requestIds: ['req-1'],
      })),
    );
    const { svc, tx } = build(lists, { gate });
    currentTx = tx;
    await svc.duplicateTask(ACTOR, 'orig-1', { targetTaskListId: 'list-a' });
    expect(gate.created).toHaveBeenCalledWith(ACTOR, 'copy-1', tx);
    expect(gate.created.mock.invocationCallOrder[0]).toBeLessThan(
      svc.emitTaskEvent.mock.invocationCallOrder[0],
    );
    expect(svc.emitTaskEvent.mock.calls.map((c: any[]) => c[0])).toEqual(['task.created']);
    expect(svc.emitTaskEvent.mock.calls[0][5]).toMatchObject({ approvalRequestId: 'req-1' });
  });
});

describe('PHX-021 stored completion rules', () => {
  const task = {
    requiresCompletionProof: true,
    completionProofType: 'PHOTO',
    completionProofTypes: '["PHOTO","COMMENT"]',
    completionProofMode: 'ALL_SELECTED',
    completionProofMinAttachments: 2,
    requiresClientApproval: true,
  };
  it('lists only what an update takes away or changes', () => {
    expect(changedCompletionRules(task, {})).toEqual([]);
    expect(
      changedCompletionRules(task, {
        requiresCompletionProof: true,
        completionProofTypes: ['COMMENT', 'PHOTO'],
        requiresClientApproval: true,
      }),
    ).toEqual([]);
    expect(changedCompletionRules(task, { completionProofMode: 'ANY_ONE' })).toEqual(['completionProof']);
    expect(changedCompletionRules(task, { requiresCompletionProof: false, requiresClientApproval: false })).toEqual([
      'requiresCompletionProof',
      'requiresClientApproval',
    ]);
    expect(changedCompletionRules({}, { requiresCompletionProof: true })).toEqual([]);
  });
  it('keeps the people who do the work from changing them, leads included', async () => {
    const lead = async (p: string) => p === PermissionKey.TASK_APPROVE;
    const nobody = async () => false;
    const work = { createdBy: 'maker', assignments: [{ userId: 'worker' }, { userId: 'maker' }] };
    expect(await mayChangeCompletionRules(nobody, 'worker', work)).toBe(false);
    expect(await mayChangeCompletionRules(lead, 'worker', work)).toBe(false);
    expect(await mayChangeCompletionRules(lead, 'maker', work)).toBe(false);
    expect(await mayChangeCompletionRules(lead, 'other', work)).toBe(true);
    expect(await mayChangeCompletionRules(nobody, 'other', work)).toBe(false);
    expect(await mayChangeCompletionRules(nobody, 'maker', { createdBy: 'maker', assignments: [] })).toBe(true);
    expect(await mayChangeCompletionRules(async (p) => p === PermissionKey.APPROVAL_MANAGE, 'worker', work)).toBe(true);
  });
});

describe('PHX-003 / PHX-004 aggregate predicates', () => {
  const rows = [
    {
      id: 't-public',
      workspaceId: WS,
      departmentId: 'dept-1',
      projectId: 'proj-public',
      priority: 'HIGH',
      dueDate: null,
      status: { category: 'ACTIVE' },
      assignments: [{ userId: 'u1' }],
      departments: [],
      watchers: [],
      parentTask: null,
      createdBy: 'u1',
      ownerId: 'u1',
      estimatedMinutes: 60,
      deletedAt: null,
    },
    {
      id: 't-private',
      workspaceId: WS,
      departmentId: 'dept-1',
      projectId: 'proj-private',
      priority: 'URGENT',
      dueDate: null,
      status: { category: 'DONE' },
      assignments: [{ userId: 'u1' }],
      departments: [],
      watchers: [],
      parentTask: null,
      createdBy: 'u1',
      ownerId: 'u1',
      estimatedMinutes: 480,
      deletedAt: null,
    },
    {
      id: 't-projectless',
      workspaceId: WS,
      departmentId: 'dept-1',
      projectId: null,
      priority: 'LOW',
      dueDate: null,
      status: { category: 'DONE' },
      assignments: [{ userId: 'u1' }],
      departments: [],
      watchers: [],
      parentTask: null,
      createdBy: 'u1',
      ownerId: 'u1',
      estimatedMinutes: 30,
      deletedAt: null,
    },
  ];

  it('department task list and report counters both exclude restricted-project work', async () => {
    const { DepartmentsService } = jest.requireActual(
      '../../src/modules/departments/services/departments.service',
    );
    const prisma: any = {
      department: {
        findUnique: jest.fn(async () => ({ id: 'dept-1', workspaceId: WS, deletedAt: null })),
      },
      task: { findMany: jest.fn(async () => rows) },
      departmentMember: {
        findMany: jest.fn(async () => [
          { userId: 'u1', departmentRole: 'MEMBER', user: { id: 'u1' } },
        ]),
      },
    };
    const authz: any = { assertPermission: jest.fn(async () => ({})) };
    const projectAccess: any = { getAccessibleProjectIds: jest.fn(async () => ['proj-public']) };
    const svc = new DepartmentsService(
      prisma,
      authz,
      { log: jest.fn() },
      projectAccess,
      undefined,
      undefined,
    );
    const list = await svc.getDepartmentTasks(ACTOR, 'dept-1');
    expect(list.map((t: any) => t.id)).toEqual(['t-public', 't-projectless']);
    expect(list.every((t: any) => !('parentTask' in t) && !('watchers' in t))).toBe(true);
    const report = await svc.getDepartmentReports(ACTOR, 'dept-1');
    expect(report.summary).toMatchObject({ totalTasks: 2, completedTasks: 1, pendingTasks: 1 });
    expect(report.priorityBreakdown).toMatchObject({ urgent: 0, high: 1, low: 1 });
    expect(report.memberWorkload[0]).toMatchObject({ totalAssigned: 2, completed: 1 });
  });

  it('workload allocation sums only tasks the actor may read', async () => {
    const { WorkloadService } = jest.requireActual(
      '../../src/modules/workload/services/workload.service',
    );
    const prisma: any = {
      workspaceMembership: {
        findMany: jest.fn(async () => [
          { userId: 'u1', user: { id: 'u1', displayName: 'U1', departmentMemberships: [] } },
        ]),
      },
      task: { findMany: jest.fn(async () => rows) },
      workingCalendar: { findMany: jest.fn(async () => []) },
    };
    const authz: any = { assertPermission: jest.fn(async () => ({})) };
    const projectAccess: any = { getAccessibleProjectIds: jest.fn(async () => ['proj-public']) };
    const svc = new WorkloadService(prisma, authz, undefined, projectAccess);
    const res = await svc.getWorkspaceWorkload(ACTOR, WS, {} as any);
    // visible: t-public (60) + t-projectless (30); the private 480-minute task is excluded
    expect(res.members[0].allocatedMinutes).toBe(90);
  });
});

describe('PHX-005 HR document write scope', () => {
  function build(visibleIds: string[] | null) {
    const svc: any = Object.create(EmployeesService.prototype);
    svc.authz = {
      assertPermission: jest.fn(async () => ({})),
      getEffectiveScope: jest.fn(async () => PermissionScope.TEAM),
    };
    svc.audit = { logEvent: jest.fn(async () => ({})) };
    svc.platformStorage = {
      uploadFile: jest.fn(async () => ({
        assetId: 'asset-1',
        mimeType: 'application/pdf',
        sizeBytes: 3,
      })),
      getAssetById: jest.fn(async () => ({
        id: 'asset-1',
        workspaceId: WS,
        entityType: 'EMPLOYEE_DOCUMENT',
        entityId: 'emp-b',
        deletedAt: null,
      })),
      assertWorkspaceIsolation: jest.fn(),
      deleteObject: jest.fn(async () => undefined),
    };
    svc.prisma = {
      employee: {
        findUnique: jest.fn(async ({ where }: any) => ({
          id: where.id,
          workspaceId: WS,
          userId: null,
        })),
      },
    };
    svc.getVisibleEmployeeIdsForScope = jest.fn(async () => visibleIds);
    return svc;
  }
  const file = {
    originalname: 'contract.pdf',
    mimetype: 'application/pdf',
    size: 3,
    buffer: Buffer.from('abc'),
  };

  it('blocks an out-of-scope upload before any storage write', async () => {
    const svc = build(['emp-a']);
    await expect(svc.uploadEmployeeDocument(ACTOR, WS, 'emp-b', file)).rejects.toThrow(
      ForbiddenException,
    );
    expect(svc.platformStorage.uploadFile).not.toHaveBeenCalled();
    expect(svc.audit.logEvent).not.toHaveBeenCalled();
  });

  it('uploads for an in-scope employee and audits only after success', async () => {
    const svc = build(['emp-b']);
    const res = await svc.uploadEmployeeDocument(ACTOR, WS, 'emp-b', file);
    expect(res.id).toBe('asset-1');
    expect(svc.platformStorage.uploadFile).toHaveBeenCalledTimes(1);
    expect(svc.audit.logEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'employee.document.uploaded', resourceId: 'emp-b' }),
    );
    expect(JSON.stringify(svc.audit.logEvent.mock.calls[0][0])).not.toContain('contract.pdf');
  });

  it('blocks an out-of-scope delete before any storage mutation', async () => {
    const svc = build(['emp-a']);
    await expect(svc.deleteEmployeeDocument(ACTOR, WS, 'emp-b', 'asset-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(svc.platformStorage.deleteObject).not.toHaveBeenCalled();
  });
});

describe('PHX-008 activity CSV', () => {
  it('neutralises formula cells, blanks contact details and keeps the approved header set', async () => {
    const svc: any = Object.create(ActivityFeedService.prototype);
    svc.authz = { assertPermission: jest.fn(async () => ({})) };
    svc.getWorkspaceActivity = jest.fn(async () => ({
      items: [
        {
          id: 'a1',
          createdAt: '2026-12-14T10:00:00.000Z',
          actor: {
            id: 'u1',
            displayName: '=HYPERLINK("http://x")',
            email: 'leak@example.com',
            phoneNumber: '+10000000000',
          },
          category: 'TASK',
          activityType: 'task.created',
          title: '  +1 injected',
          description: 'line, with "quotes"\nnext',
          entityType: 'task',
          entityId: 't1',
          projectName: 'Ünïcode ✓',
          taskTitle: '-cmd',
          fieldChanged: null,
          previousValue: null,
          newValue: '@SUM(A1)',
          activitySource: 'WEB',
        },
      ],
    }));
    const out = await svc.exportActivity(ACTOR, WS, { format: 'csv' });
    expect(out.contentType).toContain('text/csv');
    const header = out.data.split('\r\n')[0];
    expect(header.startsWith('Timestamp,Actor Name,Actor Phone/Email,Category')).toBe(true);
    expect(out.data).not.toContain('leak@example.com');
    expect(out.data).not.toContain('+10000000000');
    expect(out.data).toContain("'=HYPERLINK");
    expect(out.data).toContain("'  +1 injected");
    expect(out.data).toContain("'-cmd");
    expect(out.data).toContain("'@SUM(A1)");
    expect(out.data).toContain('"line, with ""quotes""\nnext"');
  });

  it('refuses people who may read the feed but not export the audit trail, before any row is read', async () => {
    const svc: any = Object.create(ActivityFeedService.prototype);
    svc.authz = {
      assertPermission: jest.fn(async (_u: string, key: string) => {
        if (key === PermissionKey.AUDIT_EXPORT) throw new ForbiddenException();
      }),
    };
    svc.getWorkspaceActivity = jest.fn();
    await expect(svc.exportActivity(ACTOR, WS, { format: 'csv' })).rejects.toThrow(ForbiddenException);
    expect(svc.getWorkspaceActivity).not.toHaveBeenCalled();
  });

  it('never emits contact details in JSON exports either', async () => {
    const svc: any = Object.create(ActivityFeedService.prototype);
    svc.authz = { assertPermission: jest.fn(async () => ({})) };
    svc.getWorkspaceActivity = jest.fn(async () => ({
      items: [
        {
          id: 'a1',
          actor: { id: 'u1', displayName: 'Ana', email: 'ana@example.com', phoneNumber: '+1' },
        },
      ],
    }));
    const out = await svc.exportActivity(ACTOR, WS, { format: 'json' });
    expect(out.data).not.toContain('ana@example.com');
  });
});

describe('PHX-010 personal template deletion', () => {
  function build(template: any) {
    const svc: any = Object.create(TaskUnifiedService.prototype);
    svc.authz = { assertPermission: jest.fn(async () => ({})) };
    svc.prisma = {
      taskTemplate: {
        findUnique: jest.fn(async () => template),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };
    svc.devStore = undefined;
    return svc;
  }

  it('lets the owner remove their own personal template through the conditional write', async () => {
    const svc = build({
      id: 'tpl-1',
      workspaceId: WS,
      scopeType: 'PERSONAL',
      createdBy: 'owner-1',
    });
    await expect(svc.deleteTaskTemplate('owner-1', 'tpl-1')).resolves.toEqual({ success: true });
    expect(svc.prisma.taskTemplate.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'tpl-1',
          workspaceId: WS,
          scopeType: 'PERSONAL',
          createdBy: 'owner-1',
        }),
      }),
    );
  });

  it('denies another personal owner without touching the row', async () => {
    const svc = build({
      id: 'tpl-1',
      workspaceId: WS,
      scopeType: 'PERSONAL',
      createdBy: 'owner-1',
    });
    await expect(svc.deleteTaskTemplate('owner-2', 'tpl-1')).rejects.toThrow(ForbiddenException);
    expect(svc.prisma.taskTemplate.updateMany).not.toHaveBeenCalled();
  });

  it('keeps shared templates on the workspace delete permission', async () => {
    const svc = build({
      id: 'tpl-2',
      workspaceId: WS,
      scopeType: 'WORKSPACE',
      createdBy: 'owner-1',
    });
    await expect(svc.deleteTaskTemplate('manager-1', 'tpl-2')).resolves.toEqual({ success: true });
    expect(svc.authz.assertPermission).toHaveBeenCalledWith(
      'manager-1',
      PermissionKey.TASK_DELETE,
      { workspaceId: WS },
    );
  });
});

describe('PHX-039 shared report token policy', () => {
  function build(report: any) {
    const svc: any = Object.create(ReportsService.prototype);
    svc.engine = { resolveUserReportScope: jest.fn(async () => ({})) };
    svc.db = {
      reportDefinition: {
        findFirst: jest.fn(async ({ where }: any) =>
          where.visibility !== undefined && where.visibility !== report.visibility ? null : report,
        ),
        update: jest.fn(async ({ data }: any) => ({ ...report, ...data })),
      },
    };
    svc.formatSavedReport = (r: any) => ({
      ...r,
      sharedWithUserIds: JSON.parse(r.sharedWithUserIds || '[]'),
    });
    svc.runReport = jest.fn(async () => ({ rows: [] }));
    return svc;
  }
  const shared = {
    id: 'r-1',
    workspaceId: WS,
    ownerId: 'owner-1',
    shareToken: 'tok',
    visibility: 'SHARED',
    sharedWithUserIds: '[]',
  };

  it('returns the report while the share is active and SHARED', async () => {
    const svc = build(shared);
    await expect(svc.getSharedReportByToken(WS, 'tok', ACTOR)).resolves.toBeDefined();
    expect(svc.db.reportDefinition.findFirst).toHaveBeenCalledWith({
      where: { workspaceId: WS, shareToken: 'tok', visibility: 'SHARED' },
    });
  });

  it('answers a private report with the neutral not-found response and never runs it', async () => {
    const svc = build({ ...shared, visibility: 'PRIVATE' });
    await expect(svc.getSharedReportByToken(WS, 'tok', ACTOR)).rejects.toMatchObject({
      response: { code: 'SHARED_REPORT_NOT_FOUND' },
    });
    expect(svc.runReport).not.toHaveBeenCalled();
  });

  it('gives a recipient outside the share list the same neutral response', async () => {
    const svc = build({ ...shared, sharedWithUserIds: JSON.stringify(['someone-else']) });
    await expect(svc.getSharedReportByToken(WS, 'tok', ACTOR)).rejects.toMatchObject({
      response: { code: 'SHARED_REPORT_NOT_FOUND' },
    });
  });

  it('revokes the link when sharing is switched off, and enabling forces SHARED visibility', async () => {
    const svc = build(shared);
    await svc.shareReport(WS, 'r-1', 'owner-1', { generateShareLink: false });
    expect(svc.db.reportDefinition.update.mock.calls[0][0].data).toMatchObject({
      shareToken: null,
    });
    await expect(
      svc.shareReport(WS, 'r-1', 'owner-1', { generateShareLink: true, visibility: 'PRIVATE' }),
    ).rejects.toThrow(BadRequestException);
  });
});

describe('PHX-009 time-entry lock and scope', () => {
  function build(entry: Record<string, unknown>) {
    const svc: any = Object.create(TimeTrackingService.prototype);
    svc.prisma = {
      timeEntry: {
        findUnique: jest.fn(async () => ({
          id: 'te-1',
          workspaceId: WS,
          taskId: 't-1',
          userId: ACTOR,
          deletedAt: null,
          ...entry,
          task: {
            id: 't-1',
            workspaceId: WS,
            projectId: null,
            parentTaskId: null,
            createdBy: ACTOR,
            ownerId: ACTOR,
            deletedAt: null,
          },
        })),
        updateMany: jest.fn(async () => ({ count: 1 })),
        findUniqueOrThrow: jest.fn(async () => ({ id: 'te-1' })),
      },
    };
    svc.authz = {
      assertPermission: jest.fn(async () => ({})),
      can: jest.fn(async () => false),
      getEffectiveScope: jest.fn(async () => PermissionScope.OWN),
    };
    svc.getTimePolicy = jest.fn(async () => ({ requireApprovalForManualEdits: false }));
    svc.checkAndNotifyEstimateThresholds = jest.fn();
    return svc;
  }

  it('refuses to edit or delete an entry a reviewer approved, without writing', async () => {
    const svc = build({ approvalStatus: 'APPROVED', approvedAt: new Date() });
    await expect(svc.deleteTimeEntry(ACTOR, 'te-1')).rejects.toThrow(ConflictException);
    await expect(svc.updateTimeEntry(ACTOR, 'te-1', { durationSeconds: 60 })).rejects.toThrow(
      ConflictException,
    );
    expect(svc.prisma.timeEntry.updateMany).not.toHaveBeenCalled();
  });

  it('still lets the author correct an entry that never needed review', async () => {
    const svc = build({ approvalStatus: 'APPROVED', approvedAt: null });
    await expect(svc.updateTimeEntry(ACTOR, 'te-1', { durationSeconds: 60 })).resolves.toEqual({
      id: 'te-1',
    });
    await expect(svc.deleteTimeEntry(ACTOR, 'te-1')).resolves.toMatchObject({ success: true });
    expect(svc.prisma.timeEntry.updateMany).toHaveBeenCalledTimes(2);
  });
});

describe('PHX-011 workspace allowance', () => {
  it('is the configured weekly number within a week of the platform, or a quarter of that week', () => {
    expect(workspaceAllowance(1000, null)).toBe(1750);
    expect(workspaceAllowance(1000, 40)).toBe(40);
    expect(workspaceAllowance(1000, 9000)).toBe(7000);
    expect(workspaceAllowance(1000, 0)).toBe(0);
    expect(workspaceAllowance(1)).toBe(2);
    expect(workspaceAllowance(0, 10)).toBe(0);
  });

  it('counts weeks from Monday 00:00 UTC', () => {
    expect(usageWeek(new Date('2026-12-14T00:00:00Z'))).toBe('2026-12-14');
    expect(usageWeek(new Date('2026-12-20T23:59:59Z'))).toBe('2026-12-14');
    expect(usageWeek(new Date('2026-12-21T00:00:00Z'))).toBe('2026-12-21');
    expect(usageWeek(new Date('2027-01-01T12:00:00Z'))).toBe('2026-12-28');
  });
});
