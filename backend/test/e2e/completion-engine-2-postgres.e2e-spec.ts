import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';

/**
 * Completion & Approval Engine 2.0 on real PostgreSQL over HTTP: concurrent completions, proof submissions,
 * reviews and reopens on separate connections, tenant isolation of readiness, cycles and atomic edits.
 * Run with TEST_DATABASE_URL pointing at an own *_test database (the suite truncates it).
 */
jest.setTimeout(240000);

describe('Completion Engine 2.0 PostgreSQL E2E', () => {
  let fx: HierarchyRbacFixture;
  const unwrap = (r: any) => r?.task || r?.tasks?.[0] || r;
  const body = (r: any) => r.body?.error || r.body;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
  });
  afterAll(async () => {
    await fx?.teardown();
  });

  const createTask = async (extra: Record<string, unknown> = {}) =>
    unwrap(
      await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
        title: `Completion 2.0 ${Math.random().toString(36).slice(2, 8)}`,
        projectId: fx.projPublicId,
        assigneeIds: [fx.actors.orgAOwner.id],
        ...extra,
      }),
    );

  it('Evidence V2 sent over HTTP is stored and satisfies the GPS rule', async () => {
    const t = await createTask({
      completionEvidenceRules: { location: { required: true, maxAccuracyMeters: 50 } },
    });
    const missing = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/tasks/${t.id}/completion-proof`,
      { notes: 'done' },
    );
    expect(missing.status).toBe(400);
    expect(body(missing).code).toBe('COMPLETION_EVIDENCE_INCOMPLETE');

    const capturedAt = new Date().toISOString();
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/completion-proof`, {
      notes: 'done',
      evidence: {
        location: { latitude: 19.076, longitude: 72.8777, accuracyMeters: 12, capturedAt },
      },
    });
    const row = await fx.prisma.taskCompletionProof.findFirstOrThrow({
      where: { taskId: t.id },
      orderBy: { version: 'desc' },
    });
    expect(JSON.parse(row.evidenceJson || '{}').location).toMatchObject({
      latitude: 19.076,
      longitude: 72.8777,
      accuracyMeters: 12,
    });

    const ready = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/tasks/${t.id}/completion-readiness`,
    );
    expect(ready.blockers.filter((b: any) => b.category === 'COMPLETION_PROOF')).toEqual([]);
    // Readiness never carries the coordinates
    expect(JSON.stringify(ready)).not.toContain('72.8777');
  });

  it('readiness is refused across tenants and to people who cannot read the task, and changes nothing', async () => {
    const t = await createTask({
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
    });
    const before = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    const other = await fx.call(
      fx.actors.orgBOwner.token,
      'get',
      `/tasks/${t.id}/completion-readiness`,
    );
    expect([403, 404]).toContain(other.status);
    const outsider = await fx.call(
      fx.actors.level4Employee.token,
      'get',
      `/tasks/${t.id}/completion-readiness`,
    );
    expect([403, 404]).toContain(outsider.status);
    for (let i = 0; i < 3; i++)
      await fx.ok(fx.actors.orgAOwner.token, 'get', `/tasks/${t.id}/completion-readiness`);
    const after = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.version).toBe(before.version);
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
  });

  it('concurrent proof submissions get unique versions and leave one open proof', async () => {
    const t = await createTask({
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        fx.call(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/completion-proof`, {
          notes: `attempt ${i}`,
        }),
      ),
    );
    expect(results.every((r) => r.status === 201 || r.status === 200)).toBe(true);
    const rows = await fx.prisma.taskCompletionProof.findMany({ where: { taskId: t.id } });
    expect(new Set(rows.map((r) => r.version)).size).toBe(6);
    expect(rows.filter((r) => r.status === 'SUBMITTED')).toHaveLength(1);
  });

  it('two conflicting review decisions at once: exactly one is recorded', async () => {
    const t = await createTask({
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/completion-proof`, {
      notes: 'evidence',
    });
    const [a, b] = await Promise.all([
      fx.call(fx.actors.wsAdmin.token, 'post', `/tasks/${t.id}/completion-proofs/review`, {
        decision: 'APPROVE',
      }),
      fx.call(fx.actors.wsAdmin.token, 'post', `/tasks/${t.id}/completion-proofs/review`, {
        decision: 'REJECT',
        rejectionReason: 'Blurry',
      }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBeLessThan(300);
    expect(statuses[1]).toBe(409);
    const decided = await fx.prisma.taskCompletionProof.findMany({
      where: { taskId: t.id, status: { in: ['APPROVED', 'REJECTED'] } },
    });
    expect(decided).toHaveLength(1);
  });

  it('concurrent completions: one transition, one event, no false success', async () => {
    const t = await createTask();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        fx.call(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/complete`, {}),
      ),
    );
    for (const r of results) {
      if (r.status < 300) expect(unwrap(r.body?.data ?? r.body).status?.category).toBe('DONE');
      else expect(body(r).code).toBe('COMPLETION_IN_PROGRESS');
    }
    const completedActs = await fx.prisma.taskActivity.count({
      where: { taskId: t.id, activityType: 'task.completed' },
    });
    expect(completedActs).toBe(1);
    const events = await fx.prisma.outboxEvent.count({
      where: { aggregateId: t.id, eventType: 'task.completed' },
    });
    expect(events).toBe(1);
  });

  it('proof on a completed task is refused; a reopen starts a new cycle that needs fresh proof', async () => {
    const t = await createTask({
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/completion-proof`, {
      notes: 'cycle 1 proof',
    });
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/complete`, {});
    const late = await fx.call(
      fx.actors.orgAOwner.token,
      'post',
      `/tasks/${t.id}/completion-proof`,
      { notes: 'late' },
    );
    expect(late.status).toBe(409);
    expect(body(late).code).toBe('TASK_ALREADY_COMPLETED');

    const reopens = await Promise.all(
      Array.from({ length: 3 }, () =>
        fx.call(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/reopen`, {}),
      ),
    );
    expect(reopens.filter((r) => r.status < 300)).toHaveLength(1);
    const row = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.completionCycle).toBe(2);

    const ready = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/tasks/${t.id}/completion-readiness`,
    );
    expect(ready.completionCycle).toBe(2);
    expect(ready.blockers.map((b: any) => b.code)).toContain('COMPLETION_PROOF_REQUIRED');
    const blocked = await fx.call(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/complete`, {});
    expect(blocked.status).toBe(400);
    // Cycle 1 proof is still in the history
    const history = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/tasks/${t.id}/completion-proofs`,
    );
    expect(history.some((p: any) => p.notes === 'cycle 1 proof' && p.completionCycle === 1)).toBe(
      true,
    );

    const again = await fx.call(fx.actors.orgAOwner.token, 'post', `/tasks/${t.id}/reopen`, {});
    expect(again.status).toBe(409);
    expect(body(again).code).toBe('TASK_NOT_COMPLETED');
  });

  it('an edit that also completes is refused whole when completion is blocked', async () => {
    const t = await createTask({
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
    });
    const done = await fx.prisma.taskStatus.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, category: 'DONE' },
    });
    const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/tasks/${t.id}`, {
      title: 'Renamed while completing',
      statusId: done.id,
    });
    expect(res.status).toBe(400);
    const row = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.title).toBe(t.title);
    expect(row.statusId).not.toBe(done.id);
  });

  it('an edit that turns on a rule blocking completion rolls back entirely', async () => {
    const t = await createTask();
    const done = await fx.prisma.taskStatus.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, category: 'DONE' } });
    const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/tasks/${t.id}`, {
      title: 'Renamed with proof rule',
      requiresCompletionProof: true,
      completionProofTypes: ['COMMENT'],
      statusId: done.id,
    });
    expect(res.status).toBe(400);
    expect(body(res).code).toBe('COMPLETION_PROOF_REQUIRED');
    const row = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.title).toBe(t.title);
    expect(row.requiresCompletionProof).toBe(false);
    expect(row.completedAt).toBeNull();
    expect(await fx.prisma.taskActivity.count({ where: { taskId: t.id, activityType: 'task.title.updated' } })).toBe(0);
  });

  it('an edit that also completes is saved and completed in one commit', async () => {
    const t = await createTask();
    const done = await fx.prisma.taskStatus.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, category: 'DONE' } });
    const out = await fx.ok(fx.actors.orgAOwner.token, 'patch', `/tasks/${t.id}`, { title: 'Final title', statusId: done.id });
    expect(unwrap(out).status?.category).toBe('DONE');
    const row = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.title).toBe('Final title');
    expect(row.statusId).toBe(done.id);
    expect(row.completedAt).not.toBeNull();
    expect(await fx.prisma.taskActivity.count({ where: { taskId: t.id, activityType: 'task.completed' } })).toBe(1);
    expect(await fx.prisma.outboxEvent.count({ where: { aggregateId: t.id, eventType: 'task.completed' } })).toBe(1);
  });

  it('a move combined with completion is refused before anything is saved', async () => {
    const t = await createTask();
    const done = await fx.prisma.taskStatus.findFirstOrThrow({ where: { workspaceId: fx.wsA1Id, category: 'DONE' } });
    const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/tasks/${t.id}`, { projectId: null, statusId: done.id });
    expect(res.status).toBe(400);
    expect(body(res).code).toBe('COMPLETE_SEPARATELY');
    const row = await fx.prisma.task.findUniqueOrThrow({ where: { id: t.id } });
    expect(row.projectId).toBe(fx.projPublicId);
    expect(row.completedAt).toBeNull();
  });

  it('a DONE status of another workspace cannot be used to complete', async () => {
    const t = await createTask();
    const foreign = await fx.prisma.taskStatus.findFirst({
      where: { workspaceId: fx.wsA2Id, category: 'DONE' },
    });
    if (!foreign) return;
    const res = await fx.call(fx.actors.orgAOwner.token, 'patch', `/tasks/${t.id}`, {
      statusId: foreign.id,
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const row = await fx.prisma.task.findUniqueOrThrow({
      where: { id: t.id },
      include: { status: true },
    });
    expect(row.status.category).not.toBe('DONE');
    expect(row.completedAt).toBeNull();
  });
});
