import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { TaskCompletionEngineService } from '../../src/modules/tasks/services/task-completion-engine.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { ApprovalGateService } from '../../src/modules/approvals/services/approval-gate.service';
import { applying } from '../../src/modules/approvals/services/approval-support';
import {
  buildReadinessContract,
  nextCompletionCycleData,
  resolveProofVerificationMode,
} from '../../src/modules/tasks/domain/completion-lifecycle';

/**
 * Completion & Approval Engine 2.0 regressions (FIX-01 … FIX-10) against the PostgreSQL code paths, with a
 * mocked Prisma client. Concurrency across real connections is covered by the PostgreSQL E2E suite.
 */

const WS = 'ws-1';
const USER = 'user-1';
const REVIEWER = 'reviewer-1';

function baseTask(over: Record<string, any> = {}) {
  return {
    id: 'task-1',
    workspaceId: WS,
    taskKey: 'T-1',
    title: 'Fix the pump',
    projectId: null,
    parentTaskId: null,
    createdBy: USER,
    ownerId: USER,
    departmentId: null,
    deletedAt: null,
    isArchived: false,
    version: 3,
    statusId: 'st-open',
    status: { id: 'st-open', name: 'In progress', category: 'ACTIVE' },
    completionCycle: 1,
    requiresCompletionProof: false,
    completionEvidenceRules: null,
    requiresApproval: false,
    approvalStatus: 'NONE',
    requiresClientApproval: false,
    clientApprovalStatus: 'NOT_REQUESTED',
    assignments: [{ userId: USER }],
    watchers: [],
    departments: [],
    labels: [],
    checklists: [],
    predecessors: [],
    customValues: [],
    approvalRequests: [],
    ...over,
  };
}

function makeAuthz(scope: PermissionScope = PermissionScope.ALL, denied: string[] = []) {
  return {
    assertPermission: jest.fn(async (_u: string, perm: string) => {
      if (denied.includes(perm))
        throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: `Missing ${perm}` });
    }),
    getEffectiveScope: jest.fn(async () => scope),
    can: jest.fn(async () => true),
  };
}

function makePrisma(task: any, extra: Record<string, any> = {}) {
  const proofs: any[] = extra.proofs || [];
  const prisma: any = {
    task: {
      findUnique: jest.fn(async () => task),
      findUniqueOrThrow: jest.fn(async () => task),
      update: jest.fn(async ({ data }: any) => ({ ...task, ...data, version: task.version + 1 })),
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    taskStatus: {
      findUnique: jest.fn(
        async ({ where }: any) =>
          (extra.statuses || []).find((s: any) => s.id === where.id) || null,
      ),
      findFirst: jest.fn(
        async () => (extra.statuses || []).find((s: any) => s.category === 'DONE') || null,
      ),
    },
    taskCompletionProof: {
      findMany: jest.fn(async () => proofs),
      findFirst: jest.fn(async () => proofs[0] || null),
      findUnique: jest.fn(async ({ where }: any) => proofs.find((p) => p.id === where.id) || null),
      updateMany: jest.fn(async () => ({ count: 1 })),
      aggregate: jest.fn(async () => ({
        _max: { version: proofs.reduce((m, p) => Math.max(m, p.version), 0) || null },
      })),
      create: jest.fn(async ({ data }: any) => ({ id: 'proof-new', ...data })),
      update: jest.fn(),
    },
    taskLocationVerification: { findMany: jest.fn(async () => []) },
    taskActivity: { create: jest.fn(async () => ({})) },
    taskAttachment: { findMany: jest.fn(async () => extra.attachments || []) },
    workspace: { findUnique: jest.fn(async () => ({ ownerId: 'owner-1' })) },
    $queryRaw: jest.fn(async () => [{ id: task.id }]),
  };
  prisma.$transaction = jest.fn(async (fn: any) => fn(prisma));
  return prisma;
}

function makeEngine(
  prisma: any,
  authz: any,
  opts: { tasksService?: any; approvalGate?: any } = {},
) {
  const outbox = { recordEvent: jest.fn(async () => ({})) };
  const engine = new TaskCompletionEngineService(
    prisma,
    authz as any,
    outbox as any,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    opts.tasksService,
  );
  if (opts.approvalGate) (engine as any).approvalGate = opts.approvalGate;
  return { engine, outbox };
}

async function errorOf(p: Promise<unknown>): Promise<any> {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('Expected the call to fail');
}

describe('FIX-01 Evidence V2 reaches the engine', () => {
  it('TasksService forwards evidence and the new proof fields unchanged', async () => {
    const svc: any = Object.create(TasksService.prototype);
    svc.completionEngine = { submitCompletionProof: jest.fn(async () => ({ id: 'p1' })) };
    const evidence = {
      location: {
        latitude: 19.07,
        longitude: 72.87,
        accuracyMeters: 8,
        capturedAt: '2026-12-11T09:00:00Z',
      },
      signature: {
        attachmentId: 'att-sig',
        signedName: 'R. Rao',
        capturedAt: '2026-12-11T09:00:00Z',
      },
      formValues: { meterReading: 4812 },
    };
    await svc.submitCompletionProof(USER, 'task-1', {
      notes: 'Replaced seal',
      evidence,
      expectedProofVersion: 2,
      completionCycle: 1,
      idempotencyKey: 'k-1',
    });
    expect(svc.completionEngine.submitCompletionProof).toHaveBeenCalledWith(
      USER,
      'task-1',
      expect.objectContaining({
        evidence,
        expectedProofVersion: 2,
        completionCycle: 1,
        idempotencyKey: 'k-1',
      }),
    );
  });

  it('persists the evidence and satisfies a GPS + signature + form rule', async () => {
    const rules = JSON.stringify({
      location: { required: true, maxAccuracyMeters: 50 },
      signature: { required: true },
      formFields: [
        { key: 'meter_reading', label: 'Meter reading', type: 'number', required: true },
      ],
    });
    const task = baseTask({ completionEvidenceRules: rules });
    const prisma = makePrisma(task, { attachments: [{ id: 'att-sig', storageKey: 'k/sig.png' }] });
    const { engine } = makeEngine(prisma, makeAuthz());
    const capturedAt = new Date().toISOString();
    const evidence = {
      location: { latitude: 19.07, longitude: 72.87, accuracyMeters: 8, capturedAt },
      signature: { attachmentId: 'att-sig', signedName: 'R. Rao', capturedAt },
      formValues: { meter_reading: 4812 },
    };
    const created: any = await engine.submitCompletionProof(USER, task.id, { evidence });
    const stored = prisma.taskCompletionProof.create.mock.calls[0][0].data;
    expect(JSON.parse(stored.evidenceJson)).toMatchObject({
      location: { latitude: 19.07, longitude: 72.87, accuracyMeters: 8 },
      signature: { attachmentId: 'att-sig', signedName: 'R. Rao' },
      formValues: { meter_reading: 4812 },
    });
    expect(stored.completionCycle).toBe(1);
    expect(created.evidence.location.latitude).toBe(19.07);

    // The stored proof then satisfies the rules in readiness
    prisma.taskCompletionProof.findMany.mockResolvedValue([
      { ...stored, id: 'proof-new', version: 1 },
    ]);
    const r = await engine.evaluateCompletionReadiness(USER, task.id);
    expect(r.blockers.filter((b) => b.category === 'COMPLETION_PROOF')).toEqual([]);
  });

  it('refuses evidence it cannot read instead of storing nothing', async () => {
    const prisma = makePrisma(baseTask());
    const { engine } = makeEngine(prisma, makeAuthz());
    const notObject = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', { notes: 'x', evidence: 'gps' as any }),
    );
    expect(notObject).toBeInstanceOf(BadRequestException);
    expect(notObject.getResponse().code).toBe('EVIDENCE_INVALID');
    const badLat = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', {
        notes: 'x',
        evidence: { location: { latitude: 123, longitude: 10 } },
      }),
    );
    expect(badLat.getResponse().code).toBe('EVIDENCE_LOCATION_INVALID');
    expect(prisma.taskCompletionProof.create).not.toHaveBeenCalled();
  });

  it('refuses a signature file from another task', async () => {
    const prisma = makePrisma(baseTask(), { attachments: [] });
    const { engine } = makeEngine(prisma, makeAuthz());
    const e = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', {
        notes: 'x',
        evidence: { signature: { attachmentId: 'foreign-att' } },
      }),
    );
    expect(e.getResponse().code).toBe('PROOF_ATTACHMENT_NOT_ON_TASK');
  });
});

describe('FIX-02 Readiness is authorized and read-only', () => {
  it('refuses a caller who cannot read the task before evaluating anything', async () => {
    const task = baseTask({
      assignments: [{ userId: 'someone-else' }],
      createdBy: 'someone-else',
      ownerId: 'someone-else',
    });
    const prisma = makePrisma(task);
    const gate = { completion: jest.fn() };
    const { engine } = makeEngine(prisma, makeAuthz(PermissionScope.ASSIGNED), {
      approvalGate: gate,
    });
    await expect(engine.getCompletionReadinessForUser('outsider', task.id)).rejects.toThrow(
      ForbiddenException,
    );
    expect(gate.completion).not.toHaveBeenCalled();
  });

  it('refuses a caller from another workspace', async () => {
    const prisma = makePrisma(baseTask());
    const authz = makeAuthz(PermissionScope.ALL, ['task.read']);
    const { engine } = makeEngine(prisma, authz);
    await expect(
      engine.getCompletionReadinessForUser('other-tenant-user', 'task-1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('never asks the approval gate to persist, and returns only a proof summary', async () => {
    const task = baseTask({ requiresCompletionProof: true });
    const proof = {
      id: 'p1',
      version: 1,
      status: 'REJECTED',
      submittedAt: new Date(),
      completionCycle: 1,
      notes: 'secret notes',
      evidenceJson: JSON.stringify({ location: { latitude: 1, longitude: 2 } }),
      attachmentsJson: '[{"storageKey":"private/key.jpg"}]',
      rejectionReason: 'Blurry',
    };
    const prisma = makePrisma(task, { proofs: [proof] });
    const gate = {
      completion: jest.fn(async () => ({
        required: false,
        satisfied: true,
        status: 'NONE',
        request: null,
        ruleName: null,
        hold: null,
        method: null,
      })),
    };
    const { engine } = makeEngine(prisma, makeAuthz(), { approvalGate: gate });
    const r = await engine.getCompletionReadinessForUser(USER, task.id);
    await engine.getCompletionReadinessForUser(USER, task.id);
    expect(gate.completion).toHaveBeenCalledTimes(2);
    for (const call of gate.completion.mock.calls as any[])
      expect((call as any[])[1]).toEqual({ persist: false });
    const text = JSON.stringify(r);
    expect(text).not.toContain('secret notes');
    expect(text).not.toContain('private/key.jpg');
    expect(text).not.toContain('latitude');
    expect(r.proof).toMatchObject({
      required: true,
      verificationMode: 'AUTO_VALIDATE',
      status: 'REJECTED',
      version: 1,
    });
    expect(r.readiness?.state).toBe('PROOF_REJECTED');
    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(prisma.task.updateMany).not.toHaveBeenCalled();
  });

  it('names a prerequisite only to people who may read it', async () => {
    const secret = {
      id: 'pred-1',
      workspaceId: WS,
      taskKey: 'HR-9',
      title: 'Confidential layoffs',
      deletedAt: null,
      projectId: null,
      createdBy: 'hr',
      ownerId: 'hr',
      departmentId: null,
      assignments: [{ userId: 'hr' }],
      watchers: [],
      departments: [],
      status: { id: 's', name: 'Open', category: 'ACTIVE' },
    };
    const task = baseTask({
      predecessors: [{ id: 'dep-1', dependencyType: 'FINISH_TO_START', predecessor: secret }],
    });
    const prisma = makePrisma(task);
    const { engine } = makeEngine(prisma, makeAuthz(PermissionScope.ASSIGNED));
    const r = await engine.getCompletionReadinessForUser(USER, task.id);
    const dep = r.blockers.find((b) => b.category === 'DEPENDENCIES')!;
    expect(dep.metadata).toEqual({
      dependencyId: 'dep-1',
      dependencyType: 'FINISH_TO_START',
      restricted: true,
    });
    expect(JSON.stringify(r)).not.toContain('Confidential layoffs');
  });

  it('the gate only invalidates a drifted approval when asked to persist', async () => {
    const prisma: any = { task: { findUnique: jest.fn(async () => ({ workspaceId: WS })) } };
    const context = {
      settings: jest.fn(async () => ({ materialFields: [] })),
      load: jest.fn(async () => ({ task: {} })),
    };
    const request = { id: 'req-1', status: 'APPROVED' };
    const approvalEngine = {
      completionState: jest.fn(async () => ({
        required: true,
        satisfied: false,
        request,
        selection: null,
        changed: ['title'],
      })),
      invalidate: jest.fn(async () => null),
    };
    const gate = new ApprovalGateService(prisma, context as any, {} as any, approvalEngine as any);
    const read = await gate.completion('task-1');
    expect(read.status).toBe('CHANGES_REQUESTED');
    expect(approvalEngine.invalidate).not.toHaveBeenCalled();
    await gate.completion('task-1', { persist: true });
    expect(approvalEngine.invalidate).toHaveBeenCalledWith('req-1', ['title'], null);
  });
});

describe('FIX-03 Proof review state machine', () => {
  const submitted = {
    id: 'p2',
    version: 2,
    status: 'SUBMITTED',
    submittedById: USER,
    completionCycle: 1,
  };

  it('records one decision on the current submitted proof', async () => {
    const prisma = makePrisma(baseTask(), { proofs: [submitted] });
    prisma.taskCompletionProof.findUnique.mockResolvedValue({
      ...submitted,
      status: 'APPROVED',
      reviewedById: REVIEWER,
    });
    const { engine } = makeEngine(prisma, makeAuthz());
    const out: any = await engine.reviewCompletionProof(REVIEWER, 'task-1', {
      decision: 'APPROVE',
    });
    expect(out.status).toBe('APPROVED');
    expect(prisma.taskCompletionProof.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'p2', status: { in: ['SUBMITTED', 'PENDING_REVIEW'] } },
      }),
    );
    expect(prisma.taskCompletionProof.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { taskId: 'task-1', completionCycle: 1 } }),
    );
  });

  it('refuses to flip a decided proof and replays an identical decision', async () => {
    const approved = { ...submitted, status: 'APPROVED', reviewedById: REVIEWER };
    const prisma = makePrisma(baseTask(), { proofs: [approved] });
    const { engine } = makeEngine(prisma, makeAuthz());
    const flip = await errorOf(
      engine.reviewCompletionProof(REVIEWER, 'task-1', {
        decision: 'REJECT',
        rejectionReason: 'Changed my mind',
      }),
    );
    expect(flip).toBeInstanceOf(ConflictException);
    expect(flip.getResponse().code).toBe('PROOF_ALREADY_REVIEWED');
    const replay: any = await engine.reviewCompletionProof(REVIEWER, 'task-1', {
      decision: 'APPROVE',
    });
    expect(replay.replayed).toBe(true);
    expect(prisma.taskCompletionProof.updateMany).not.toHaveBeenCalled();
  });

  it('two reviewers at once: the second one gets a conflict, not a silent overwrite', async () => {
    const prisma = makePrisma(baseTask(), { proofs: [submitted] });
    prisma.taskCompletionProof.updateMany.mockResolvedValue({ count: 0 });
    prisma.taskCompletionProof.findUnique.mockResolvedValue({
      ...submitted,
      status: 'APPROVED',
      reviewedById: 'reviewer-2',
    });
    const { engine } = makeEngine(prisma, makeAuthz());
    const e = await errorOf(
      engine.reviewCompletionProof(REVIEWER, 'task-1', {
        decision: 'REJECT',
        rejectionReason: 'Blurry',
      }),
    );
    expect(e.getResponse().code).toBe('PROOF_ALREADY_REVIEWED');
  });

  it('refuses a stale proof id, a superseded proof and a completed task', async () => {
    const prisma = makePrisma(baseTask(), { proofs: [submitted] });
    const { engine } = makeEngine(prisma, makeAuthz());
    const stale = await errorOf(
      engine.reviewCompletionProof(REVIEWER, 'task-1', { decision: 'APPROVE', proofId: 'p1' }),
    );
    expect(stale.getResponse().code).toBe('PROOF_VERSION_CONFLICT');

    const prisma2 = makePrisma(baseTask(), { proofs: [{ ...submitted, status: 'SUPERSEDED' }] });
    const superseded = await errorOf(
      makeEngine(prisma2, makeAuthz()).engine.reviewCompletionProof(REVIEWER, 'task-1', {
        decision: 'APPROVE',
      }),
    );
    expect(superseded.getResponse().code).toBe('PROOF_VERSION_CONFLICT');

    const done = baseTask({ status: { id: 'st-done', name: 'Done', category: 'DONE' } });
    const prisma3 = makePrisma(done, { proofs: [submitted] });
    const closed = await errorOf(
      makeEngine(prisma3, makeAuthz()).engine.reviewCompletionProof(REVIEWER, 'task-1', {
        decision: 'REJECT',
        rejectionReason: 'x',
      }),
    );
    expect(closed.getResponse().code).toBe('TASK_ALREADY_COMPLETED');
  });
});

describe('FIX-04 / FIX-09 Proof submission', () => {
  it('refuses proof on a completed task and from someone who cannot edit the task', async () => {
    const done = makePrisma(
      baseTask({ status: { id: 'st-done', name: 'Done', category: 'DONE' } }),
    );
    const e = await errorOf(
      makeEngine(done, makeAuthz()).engine.submitCompletionProof(USER, 'task-1', { notes: 'late' }),
    );
    expect(e.getResponse().code).toBe('TASK_ALREADY_COMPLETED');

    const other = baseTask({ assignments: [{ userId: 'a' }], createdBy: 'a', ownerId: 'a' });
    const prisma = makePrisma(other);
    await expect(
      makeEngine(prisma, makeAuthz(PermissionScope.ASSIGNED)).engine.submitCompletionProof(
        'outsider',
        'task-1',
        { notes: 'x' },
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(prisma.taskCompletionProof.create).not.toHaveBeenCalled();
  });

  it('allocates the version under a task row lock and supersedes the open proof in the same transaction', async () => {
    const prisma = makePrisma(baseTask(), {
      proofs: [{ id: 'p4', version: 4, status: 'SUBMITTED', completionCycle: 1 }],
    });
    await makeEngine(prisma, makeAuthz()).engine.submitCompletionProof(USER, 'task-1', {
      notes: 'v5',
      expectedProofVersion: 4,
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRaw).toHaveBeenCalled();
    expect(prisma.taskCompletionProof.updateMany).toHaveBeenCalledWith({
      where: { taskId: 'task-1', status: { in: ['SUBMITTED', 'PENDING_REVIEW'] } },
      data: { status: 'SUPERSEDED' },
    });
    expect(prisma.taskCompletionProof.create.mock.calls[0][0].data).toMatchObject({
      version: 5,
      completionCycle: 1,
    });
  });

  it('answers stale proof state and a reused key with a conflict', async () => {
    const prisma = makePrisma(baseTask(), {
      proofs: [{ id: 'p4', version: 4, status: 'SUBMITTED', completionCycle: 1 }],
    });
    const { engine } = makeEngine(prisma, makeAuthz());
    const stale = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', { notes: 'x', expectedProofVersion: 3 }),
    );
    expect(stale.getResponse().code).toBe('PROOF_VERSION_CONFLICT');
    const cycle = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', { notes: 'x', completionCycle: 2 }),
    );
    expect(cycle.getResponse().code).toBe('COMPLETION_CYCLE_CHANGED');

    prisma.taskCompletionProof.findFirst.mockResolvedValueOnce({
      id: 'p4',
      notes: 'other',
      externalUrl: null,
      attachmentsJson: '[]',
      evidenceJson: null,
    });
    const reused = await errorOf(
      engine.submitCompletionProof(USER, 'task-1', { notes: 'x', idempotencyKey: 'k' }),
    );
    expect(reused.getResponse().code).toBe('IDEMPOTENCY_KEY_REUSED');

    prisma.taskCompletionProof.findFirst.mockResolvedValueOnce({
      id: 'p4',
      notes: 'x',
      externalUrl: null,
      attachmentsJson: '[]',
      evidenceJson: null,
    });
    const replay: any = await engine.submitCompletionProof(USER, 'task-1', {
      notes: 'x',
      idempotencyKey: 'k',
    });
    expect(replay.replayed).toBe(true);
  });

  it('turns a unique-version race into a retryable conflict', async () => {
    const prisma = makePrisma(baseTask());
    prisma.taskCompletionProof.create.mockRejectedValue(
      Object.assign(new Error('Unique'), { code: 'P2002' }),
    );
    const e = await errorOf(
      makeEngine(prisma, makeAuthz()).engine.submitCompletionProof(USER, 'task-1', { notes: 'x' }),
    );
    expect(e.getResponse()).toMatchObject({ code: 'PROOF_VERSION_CONFLICT', retryable: true });
  });
});

describe('FIX-05 Proof verification policy', () => {
  it('maps existing settings without turning on manual review', () => {
    expect(resolveProofVerificationMode({ requiresCompletionProof: false }, null)).toBe('NONE');
    expect(resolveProofVerificationMode({ requiresCompletionProof: true }, null)).toBe(
      'AUTO_VALIDATE',
    );
    expect(
      resolveProofVerificationMode({ requiresCompletionProof: false }, {
        requireApproval: true,
      } as any),
    ).toBe('MANUAL_REVIEW');
  });

  it('a submitted proof does not satisfy manual review', async () => {
    const rules = JSON.stringify({
      formFields: [{ key: 'note', label: 'Note', type: 'text', required: true }],
      requireApproval: true,
    });
    const task = baseTask({ completionEvidenceRules: rules });
    const prisma = makePrisma(task, {
      proofs: [
        {
          id: 'p1',
          version: 1,
          status: 'SUBMITTED',
          completionCycle: 1,
          attachmentsJson: '[]',
          evidenceJson: JSON.stringify({ formValues: { note: 'ok' } }),
          submittedAt: new Date(),
        },
      ],
    });
    const r = await makeEngine(prisma, makeAuthz()).engine.evaluateCompletionReadiness(
      USER,
      task.id,
    );
    expect(r.canComplete).toBe(false);
    expect(r.blockers.map((b) => b.code)).toContain('COMPLETION_PROOF_AWAITING_REVIEW');
    expect(r.readiness?.state).toBe('PROOF_REVIEW_PENDING');
    expect(r.proof?.verificationMode).toBe('MANUAL_REVIEW');
  });
});

describe('FIX-06 Completion cycles', () => {
  it('reads proof of the current cycle only', async () => {
    const task = baseTask({ completionCycle: 2, requiresCompletionProof: true });
    const prisma = makePrisma(task);
    const r = await makeEngine(prisma, makeAuthz()).engine.evaluateCompletionReadiness(
      USER,
      task.id,
    );
    expect(prisma.taskCompletionProof.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { taskId: task.id, completionCycle: 2 } }),
    );
    expect(r.blockers.map((b) => b.code)).toContain('COMPLETION_PROOF_REQUIRED');
    expect(r.completionCycle).toBe(2);
  });

  it('a reopen starts the next cycle and forgets the earlier proof and client approval', () => {
    expect(
      nextCompletionCycleData({ requiresClientApproval: true, clientApprovalStatus: 'APPROVED' }),
    ).toMatchObject({
      completionCycle: { increment: 1 },
      completionProofStatus: 'NONE',
      completionProofSubmittedAt: null,
      clientApprovalStatus: 'NOT_REQUESTED',
    });
    expect(
      nextCompletionCycleData({ requiresClientApproval: false, clientApprovalStatus: 'APPROVED' }),
    ).not.toHaveProperty('clientApprovalStatus');
  });

  function reopenService(task: any, updateCount = 1) {
    const svc: any = Object.create(TasksService.prototype);
    svc.prisma = {
      task: {
        findUnique: jest.fn(async () => task),
        updateMany: jest.fn(async () => ({ count: updateCount })),
        findUniqueOrThrow: jest.fn(async () => ({
          ...task,
          status: { id: 'st-open', name: 'Open', category: 'ACTIVE' },
          version: 9,
        })),
      },
      taskStatus: {
        findFirst: jest.fn(async () => ({ id: 'st-open', name: 'Open', category: 'ACTIVE' })),
      },
      taskActivity: { create: jest.fn(async () => ({})) },
    };
    // The reopen's conditional write runs in a transaction (it also recomputes any client sign-off)
    svc.prisma.$transaction = jest.fn(async (fn: any) => fn(svc.prisma));
    svc.authz = makeAuthz();
    svc.taskStatusesService = { ensureDefaultStatuses: jest.fn(async () => undefined) };
    svc.approvalGate = {
      reopen: jest.fn(async () => undefined),
      reopened: jest.fn(async () => undefined),
    };
    svc.emitTaskEvent = jest.fn(async () => undefined);
    svc.hydrateMutationResult = jest.fn(async (_u: string, _t: string, row: any) => row);
    return svc;
  }

  it('reopening an open task is refused and changes nothing', async () => {
    const svc = reopenService(baseTask());
    const e = await errorOf(svc.reopenTask(USER, 'task-1'));
    expect(e.getResponse().code).toBe('TASK_NOT_COMPLETED');
    expect(svc.prisma.task.updateMany).not.toHaveBeenCalled();
    expect(svc.approvalGate.reopen).not.toHaveBeenCalled();
  });

  it('reopening a completed task advances the cycle with one conditional write', async () => {
    const task = baseTask({
      status: { category: 'DONE' },
      completionCycle: 3,
      requiresClientApproval: true,
      clientApprovalStatus: 'APPROVED',
    });
    const svc = reopenService(task);
    await svc.reopenTask(USER, 'task-1');
    const call = svc.prisma.task.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'task-1', completionCycle: 3, status: { category: 'DONE' } });
    expect(call.data).toMatchObject({
      completionCycle: { increment: 1 },
      completionProofStatus: 'NONE',
      clientApprovalStatus: 'NOT_REQUESTED',
      completedAt: null,
    });
    expect(svc.approvalGate.reopened).toHaveBeenCalledWith('task-1');
  });

  it('of two reopens at once only one wins', async () => {
    const svc = reopenService(baseTask({ status: { category: 'DONE' } }), 0);
    const e = await errorOf(svc.reopenTask(USER, 'task-1'));
    expect(e.getResponse().code).toBe('TASK_NOT_COMPLETED');
    expect(svc.approvalGate.reopened).not.toHaveBeenCalled();
  });
});

describe('FIX-07 A blocked combined edit saves nothing', () => {
  it('assertCompletionAllowed refuses before the edit is written', async () => {
    const task = baseTask({ requiresCompletionProof: true });
    const prisma = makePrisma(task, {
      statuses: [{ id: 'st-done', workspaceId: WS, category: 'DONE', name: 'Done' }],
    });
    const { engine } = makeEngine(prisma, makeAuthz());
    const e = await errorOf(engine.assertCompletionAllowed(USER, task.id, 'st-done'));
    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.getResponse().code).toBe('COMPLETION_PROOF_REQUIRED');
    expect(prisma.task.update).not.toHaveBeenCalled();
    expect(prisma.task.updateMany).not.toHaveBeenCalled();
  });

  it('an automatic approval does not count as missing in the preflight', async () => {
    const task = baseTask();
    const prisma = makePrisma(task, {
      statuses: [{ id: 'st-done', workspaceId: WS, category: 'DONE', name: 'Done' }],
    });
    const gate = {
      completion: jest.fn(async () => ({
        required: true,
        satisfied: false,
        status: 'NONE',
        request: null,
        ruleName: 'Auto',
        hold: null,
        method: 'AUTOMATIC',
      })),
    };
    const { engine } = makeEngine(prisma, makeAuthz(), { approvalGate: gate });
    await expect(engine.assertCompletionAllowed(USER, task.id, 'st-done')).resolves.toBeUndefined();
  });
});

describe('FIX-08 Concurrency and truthful answers', () => {
  const statuses = [{ id: 'st-done', workspaceId: WS, category: 'DONE', name: 'Done' }];

  it('a second completion while the first runs gets COMPLETION_IN_PROGRESS, not the open task', async () => {
    const task = baseTask();
    const prisma = makePrisma(task, { statuses });
    let release: () => void = () => undefined;
    prisma.task.updateMany.mockImplementation(
      () => new Promise((ok) => (release = () => ok({ count: 1 }))),
    );
    const tasksService = {
      getTask: jest.fn(async () => ({ ...task, status: { category: 'DONE' } })),
    };
    const { engine } = makeEngine(prisma, makeAuthz(), { tasksService });
    const first = engine.completeTaskAuthoritatively(USER, task.id);
    await new Promise((r) => setTimeout(r, 10));
    const second = await errorOf(engine.completeTaskAuthoritatively(USER, task.id));
    expect(second.getResponse()).toMatchObject({ code: 'COMPLETION_IN_PROGRESS', retryable: true });
    release();
    await first;
  });

  it('losing the conditional write returns the real completed task, or a conflict when the cycle moved', async () => {
    const task = baseTask();
    const prisma = makePrisma(task, { statuses });
    prisma.task.updateMany.mockResolvedValue({ count: 0 });
    const tasksService = {
      getTask: jest.fn(async () => ({ id: task.id, status: { category: 'DONE' } })),
    };
    const { engine, outbox } = makeEngine(prisma, makeAuthz(), { tasksService });
    prisma.task.findUnique.mockImplementation(async (args: any) =>
      args?.select?.completionCycle ? { completionCycle: 1, status: { category: 'DONE' } } : task,
    );
    await expect(engine.completeTaskAuthoritatively(USER, task.id)).resolves.toMatchObject({
      status: { category: 'DONE' },
    });
    // The winner published the events; the loser publishes none
    expect(outbox.recordEvent).not.toHaveBeenCalled();

    prisma.task.findUnique.mockImplementation(async (args: any) =>
      args?.select?.completionCycle ? { completionCycle: 2, status: { category: 'ACTIVE' } } : task,
    );
    const e = await errorOf(engine.completeTaskAuthoritatively(USER, task.id));
    expect(e.getResponse().code).toBe('COMPLETION_CYCLE_CHANGED');
  });

  it('the completion write is conditional on the open status and the checked cycle', async () => {
    const task = baseTask({ completionCycle: 4 });
    const prisma = makePrisma(task, { statuses });
    const tasksService = { getTask: jest.fn(async () => ({ id: task.id })) };
    await makeEngine(prisma, makeAuthz(), { tasksService }).engine.completeTaskAuthoritatively(
      USER,
      task.id,
    );
    expect(prisma.task.updateMany.mock.calls[0][0].where).toEqual({
      id: task.id,
      deletedAt: null,
      isArchived: false,
      completionCycle: 4,
      status: { category: { not: 'DONE' } },
      // Phase 04: and the completion rules and client sign-off readiness was decided under
      requiresCompletionProof: false,
      completionEvidenceRules: null,
      requiresClientApproval: false,
      clientApprovalStatus: 'NOT_REQUESTED',
    });
  });

  it('skipPermissionCheck is only honoured inside the approved request for this task', async () => {
    const task = baseTask();
    const prisma = makePrisma(task, { statuses });
    const authz = makeAuthz(PermissionScope.ALL, ['task.complete']);
    const tasksService = { getTask: jest.fn(async () => ({ id: task.id })) };
    const { engine } = makeEngine(prisma, authz, { tasksService });
    await expect(
      engine.completeTaskAuthoritatively(USER, task.id, {
        skipPermissionCheck: true,
        source: 'AUTOMATION',
      }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      applying.run({ taskId: 'another-task', checkpoint: 'COMPLETION', requestId: 'r1' }, () =>
        engine.completeTaskAuthoritatively(USER, task.id, {
          skipPermissionCheck: true,
          source: 'APPROVAL_FINAL',
        }),
      ),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      applying.run({ taskId: task.id, checkpoint: 'COMPLETION', requestId: 'r1' }, () =>
        engine.completeTaskAuthoritatively(USER, task.id, {
          skipPermissionCheck: true,
          source: 'APPROVAL_FINAL',
        }),
      ),
    ).resolves.toBeDefined();
  });
});

describe('FIX-10 DONE status integrity', () => {
  it.each([
    ['another workspace', { id: 'st-x', workspaceId: 'ws-2', category: 'DONE', name: 'Done' }],
    [
      'a status that is no longer DONE',
      { id: 'st-x', workspaceId: WS, category: 'ACTIVE', name: 'Was done' },
    ],
    ['a deleted status', null],
  ])('refuses %s and writes nothing', async (_label, status) => {
    const task = baseTask();
    const prisma = makePrisma(task, { statuses: status ? [status] : [] });
    const e = await errorOf(
      makeEngine(prisma, makeAuthz()).engine.completeTaskAuthoritatively(USER, task.id, {
        targetDoneStatusId: 'st-x',
      }),
    );
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse().code).toBe('INVALID_COMPLETION_STATUS');
    expect(prisma.task.updateMany).not.toHaveBeenCalled();
    expect(prisma.task.update).not.toHaveBeenCalled();
  });
});

describe('Readiness contract', () => {
  it('counts only applicable requirements and names the next action', () => {
    const c = buildReadinessContract({
      applicable: {
        PERMISSION: true,
        CHECKLIST: true,
        PROOF: true,
        PROOF_REVIEW: true,
        INTERNAL_APPROVAL: true,
      },
      blockers: [
        {
          code: 'COMPLETION_PROOF_AWAITING_REVIEW',
          category: 'COMPLETION_PROOF',
          nextAction: 'AWAIT_PROOF_REVIEW',
        },
      ],
      canComplete: false,
      canSubmitForApproval: false,
      proof: {
        required: true,
        mode: 'MANUAL_REVIEW',
        latest: { id: 'p', version: 3, status: 'SUBMITTED', notes: 'hidden' } as never,
      },
      approval: { required: true, status: 'NONE' },
      clientApprovalStatus: 'NOT_REQUESTED',
    });
    expect(c.readiness).toEqual({
      state: 'PROOF_REVIEW_PENDING',
      totalRequirements: 5,
      satisfiedRequirements: 4,
    });
    expect(c.requirements.find((r) => r.key === 'PROOF_REVIEW')).toEqual({
      key: 'PROOF_REVIEW',
      status: 'PENDING',
    });
    expect(c.requirements.find((r) => r.key === 'LOCATION')).toEqual({
      key: 'LOCATION',
      status: 'NOT_APPLICABLE',
    });
    expect(c.nextAction).toEqual({ type: 'AWAIT_PROOF_REVIEW', allowed: false });
    expect(JSON.stringify(c)).not.toContain('hidden');
  });
});
