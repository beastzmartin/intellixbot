/**
 * Mobile Parts 3 & 4 backend fixes on real PostgreSQL:
 *  - A6: concurrent generation of the same recurring occurrence (two backend instances, or the scheduler
 *    racing a completion) creates exactly one task, one TaskOccurrence row and advances the rule once.
 *  - B4: workload confirmation is enforceable on POST /tasks/:id/assignees (overrideOverloadWarning) and,
 *    opt-in, on PATCH /tasks/:id; BLOCK is never overridable.
 */
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';

jest.setTimeout(300000);

describe('Mobile P3/P4 — recurrence claim and workload confirmation (PG HTTP E2E)', () => {
  let fx: HierarchyRbacFixture;
  let listId: string;
  let tasks: TasksService;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    tasks = fx.app.get(TasksService);
    const { prisma, wsA1Id, actors } = fx;
    if (!(await prisma.taskStatus.findFirst({ where: { workspaceId: wsA1Id, category: 'NOT_STARTED' } }))) {
      await prisma.taskStatus.create({
        data: { workspaceId: wsA1Id, name: 'Todo', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      });
    }
    listId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: null, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, name: 'P34 List', createdBy: actors.orgAOwner.id } })).id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  const createTask = async (title: string, assigneeIds: string[] = []) => {
    const { wsA1Id, actors, ok } = fx;
    return (
      await ok(actors.orgAOwner.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
        title,
        taskListId: listId,
        dueDate: new Date(Date.now() - 86_400_000).toISOString(),
        ...(assigneeIds.length > 0 ? { assigneeIds } : {}),
      })
    ).primaryTask as { id: string };
  };

  it('A6: two concurrent generations of the same occurrence create one task and advance the rule once', async () => {
    const { prisma, wsA1Id, actors } = fx;
    const source = await createTask('P34 recurring source');
    const rule = await (prisma as any).recurrenceRule.create({
      data: {
        workspaceId: wsA1Id,
        sourceTaskId: source.id,
        recurrenceType: 'DAILY',
        intervalDays: 1,
        startsAt: new Date(Date.now() - 2 * 86_400_000),
        nextOccurrenceAt: new Date(Date.now() - 60_000),
        status: 'ACTIVE',
      },
    });

    const results = await Promise.allSettled([
      tasks.generateNextRecurrenceOccurrence(actors.orgAOwner.id, source.id, { skipPermissionCheck: true }),
      tasks.generateNextRecurrenceOccurrence(actors.orgAOwner.id, source.id, { skipPermissionCheck: true }),
      tasks.generateNextRecurrenceOccurrence(actors.orgAOwner.id, source.id, { skipPermissionCheck: true }),
    ]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);

    const occurrences = await (prisma as any).taskOccurrence.findMany({ where: { recurrenceRuleId: rule.id } });
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].occurrenceIndex).toBe(1);

    const generated = await prisma.task.findMany({
      where: { recurrenceSeriesId: source.id, id: { not: source.id }, deletedAt: null },
      select: { id: true },
    });
    expect(generated).toHaveLength(1);
    expect(generated[0].id).toBe(occurrences[0].taskId);

    const after = await (prisma as any).recurrenceRule.findUnique({ where: { id: rule.id } });
    expect(after.occurrenceCount).toBe(1);
    expect(after.nextOccurrenceAt.getTime()).toBeGreaterThan(rule.nextOccurrenceAt.getTime());

    // Asking again from the same source returns the existing occurrence (same anchor date)...
    await tasks.generateNextRecurrenceOccurrence(actors.orgAOwner.id, source.id, { skipPermissionCheck: true });
    expect(await (prisma as any).taskOccurrence.count({ where: { recurrenceRuleId: rule.id } })).toBe(1);
    // ...and the series continues from the latest occurrence (the claim does not block progress).
    await tasks.generateNextRecurrenceOccurrence(actors.orgAOwner.id, generated[0].id, { skipPermissionCheck: true });
    expect(await (prisma as any).taskOccurrence.count({ where: { recurrenceRuleId: rule.id } })).toBe(2);
    expect((await (prisma as any).recurrenceRule.findUnique({ where: { id: rule.id } })).occurrenceCount).toBe(2);
  });

  describe('B4: workload confirmation', () => {
    const svc = () => tasks as unknown as { workloadService?: { evaluateAssignmentWorkload: (...a: unknown[]) => Promise<unknown> } };
    let original: unknown;
    const policy = (kind: 'CONFIRM' | 'BLOCK') => ({
      evaluateAssignmentWorkload: jest.fn().mockResolvedValue({
        hasOverloadRisk: true,
        blocked: kind === 'BLOCK',
        requiresConfirmation: kind === 'CONFIRM',
        overloadedTargets: [{ displayName: 'Busy Person' }],
      }),
    });

    beforeEach(() => {
      original = svc().workloadService;
    });
    afterEach(() => {
      (svc() as { workloadService?: unknown }).workloadService = original;
    });

    it('POST /tasks/:id/assignees asks for confirmation and accepts an explicit override', async () => {
      const { actors, call } = fx;
      const task = await createTask('P34 assign confirm');
      (svc() as { workloadService?: unknown }).workloadService = policy('CONFIRM');

      const refused = await call(actors.orgAOwner.token, 'post', `/tasks/${task.id}/assignees`, { userIds: [actors.level3Lead.id] });
      expect(refused.status).toBe(400);
      expect(JSON.stringify(refused.body)).toContain('WORKLOAD_CONFIRMATION_REQUIRED');

      const confirmed = await call(actors.orgAOwner.token, 'post', `/tasks/${task.id}/assignees`, {
        userIds: [actors.level3Lead.id],
        overrideOverloadWarning: true,
      });
      expect(confirmed.status).toBe(200);
    });

    it('BLOCK is never overridable on the assignees endpoint', async () => {
      const { actors, call } = fx;
      const task = await createTask('P34 assign block');
      (svc() as { workloadService?: unknown }).workloadService = policy('BLOCK');
      const res = await call(actors.orgAOwner.token, 'post', `/tasks/${task.id}/assignees`, {
        userIds: [actors.level3Lead.id],
        overrideOverloadWarning: true,
      });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain('WORKLOAD_OVERLOAD_BLOCKED');
    });

    it('PATCH /tasks/:id enforces CONFIRM when the client opts in with false, and keeps older clients working', async () => {
      const { actors, call } = fx;
      const task = await createTask('P34 patch confirm');
      (svc() as { workloadService?: unknown }).workloadService = policy('CONFIRM');

      const optIn = await call(actors.orgAOwner.token, 'patch', `/tasks/${task.id}`, {
        assigneeIds: [actors.level3Lead.id],
        overrideOverloadWarning: false,
      });
      expect(optIn.status).toBe(400);
      expect(JSON.stringify(optIn.body)).toContain('WORKLOAD_CONFIRMATION_REQUIRED');

      const legacy = await call(actors.orgAOwner.token, 'patch', `/tasks/${task.id}`, { assigneeIds: [actors.level3Lead.id] });
      expect(legacy.status).toBe(200);
    });
  });
});
