import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import { AutomationStudioService } from '../../src/modules/automations/runtime/automation-studio.service';
import {
  AUTOMATION_CLOCK,
  AutomationExecutorRegistry,
  Clock,
  OutcomeUnknownError,
  StepContext,
  StepExecutor,
  StepFailure,
} from '../../src/modules/automations/runtime/runtime.types';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../src/modules/automations/foundation/capability-registry';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

/**
 * Automation Studio Part 2 on PostgreSQL 16: two workers (separate ids, separate connections, racing on the same
 * rows), a controlled clock and a sandbox paid provider. Own *_test database; the fixture truncates it.
 *
 * TEST_DATABASE_URL=<…/task_management_automation_rt_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-runtime-postgres.e2e-spec.ts
 */
jest.setTimeout(180000);

type Mode = 'ok' | 'fail' | 'fail_incurred' | 'retryable' | 'lost_ack' | 'hang';

/** Sandbox provider: idempotent by operation key, with an outcome lookup. No real recipients. */
class SandboxProvider {
  calls: Array<{ key: string; to: string; mode: string }> = [];
  accepted = new Map<string, { messageId: string; to: string; units: number }>();
  failuresLeft = new Map<string, number>();
  hangs: Array<() => void> = [];

  executor(opts: { lookup: boolean; idempotent: boolean }): StepExecutor {
    const accept = (ctx: StepContext) => {
      const units = Number(ctx.input.units || 1);
      const prior = this.accepted.get(ctx.operationKey);
      const rec = prior || {
        messageId: `msg-${this.accepted.size + 1}`,
        to: String(ctx.input.to),
        units,
      };
      this.accepted.set(ctx.operationKey, rec);
      return {
        output: { messageId: rec.messageId },
        providerOperationId: rec.messageId,
        usageQuantity: Number(ctx.input.usage ?? units),
      };
    };
    return {
      idempotentRetry: opts.idempotent,
      quantity: (ctx) => Number(ctx.input.units || 1),
      execute: async (ctx) => {
        const mode = String(ctx.input.mode || 'ok') as Mode;
        this.calls.push({ key: ctx.operationKey, to: String(ctx.input.to), mode });
        if (opts.idempotent && this.accepted.has(ctx.operationKey)) return accept(ctx);
        if (mode === 'fail')
          throw new StepFailure('SANDBOX_REJECTED', 'Rejected by sandbox', false);
        if (mode === 'fail_incurred')
          throw new StepFailure('SANDBOX_PARTIAL', 'Charged but failed', false, 1);
        if (mode === 'retryable') {
          const left = this.failuresLeft.get(ctx.operationKey) ?? 2;
          this.failuresLeft.set(ctx.operationKey, left - 1);
          if (left > 0) throw new StepFailure('SANDBOX_BUSY', 'Try later', true);
        }
        const r = accept(ctx);
        if (mode === 'lost_ack') throw new OutcomeUnknownError();
        if (mode === 'hang') await new Promise<void>((resolve) => this.hangs.push(resolve));
        return r;
      },
      ...(opts.lookup
        ? {
            lookupOutcome: async (ctx: StepContext) => {
              const rec = this.accepted.get(ctx.operationKey);
              return rec
                ? {
                    state: 'SUCCEEDED' as const,
                    result: {
                      output: { messageId: rec.messageId },
                      providerOperationId: rec.messageId,
                      usageQuantity: rec.units,
                    },
                  }
                : { state: 'FAILED' as const, code: 'SANDBOX_NOT_FOUND' };
            },
          }
        : {}),
    };
  }
}

const paid = (key: string, meterKey: string, policy: string): CapabilityDescriptor => ({
  kind: 'ACTION',
  key,
  version: 1,
  title: `Sandbox ${key}`,
  description: 'Sandbox paid provider for tests.',
  ownerModule: 'test',
  inputs: [
    { name: 'to', type: 'string', label: 'To', required: true, allowVariables: true },
    { name: 'units', type: 'integer', label: 'Units' },
    { name: 'usage', type: 'integer', label: 'Actual usage' },
    {
      name: 'mode',
      type: 'enum',
      label: 'Mode',
      enum: ['ok', 'fail', 'fail_incurred', 'retryable', 'lost_ack', 'hang'],
    },
  ],
  outputs: [{ name: 'messageId', type: 'string', label: 'Message' }],
  ports: ['fallback'],
  requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
  billing: { mode: 'PER_USE', meterKey, chargeabilityPolicyRef: policy },
  implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
});

describe('Automation Studio runtime (PostgreSQL, two workers, controlled clock)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let studio: AutomationStudioService;
  let wallet: CentralWalletService;
  let wallets: WalletsService;
  let clock: Clock;
  let nowMs = Date.now();
  const sandbox = new SandboxProvider();
  let ws: string;
  let owner: string;
  let listId: string;
  let todoId: string;
  let seq = 7000;
  const A = 'worker-A';
  const B = 'worker-B';

  const node = (
    id: string,
    key: string,
    config: Record<string, unknown> = {},
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    kind: key.includes('.trigger.')
      ? 'TRIGGER'
      : key.includes('.condition.')
        ? 'CONDITION'
        : 'ACTION',
    capability: { key, version: 1 },
    config,
    ...extra,
  });
  const edge = (from: string, to: string, port = 'next') => ({
    id: `${from}-${to}-${port}`,
    from,
    to,
    port,
  });
  const def = (nodes: unknown[], edges: unknown[], onActionFailure = 'STOP_ON_FAILURE') => ({
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure, policyRefs: [] },
    nodes,
    edges,
  });

  const publish = async (name: string, definition: Record<string, unknown>) => {
    const created = await studio.createStudioRule(owner, ws, { name, definition });
    return studio.publish(owner, created.ruleId, { expectedRevision: 1 });
  };
  const newTask = (title: string) =>
    fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `RT-${seq}`,
        title,
        priority: 'LOW',
        statusId: todoId,
        createdBy: owner,
        ownerId: owner,
      },
    });
  const manual = async (ruleId: string, taskId?: string, idempotencyKey?: string) =>
    (await studio.startManual(owner, ruleId, { taskId, idempotencyKey })).runId;
  /** Both workers tick together until nothing is left to do now. */
  const drain = async (rounds = 12) => {
    for (let i = 0; i < rounds; i++) {
      const [a, b] = await Promise.all([runtime.tick(A), runtime.tick(B)]);
      if (
        a.executed +
          b.executed +
          a.woken +
          b.woken +
          a.recovered +
          b.recovered +
          a.timedOut +
          b.timedOut +
          a.schedulesFired +
          b.schedulesFired ===
        0
      )
        return;
    }
  };
  const run = (id: string) =>
    fx.prisma.automationRun.findUniqueOrThrow({
      where: { id },
      include: { steps: { include: { attempts: true } } },
    });
  const stepOf = async (runId: string, nodeId: string) =>
    (await run(runId)).steps.find((s) => s.nodeId === nodeId)!;
  const advance = (seconds: number) => (nowMs += seconds * 1000);
  const balance = async () =>
    (await fx.prisma.wallet.findMany({ where: { workspaceId: ws } })).reduce(
      (n, w) => n + w.balanceMinor,
      0,
    );
  /** Sets total spendable funds to exactly `target` through adjustment entries (test funds only). */
  const fundTo = async (target: number) => {
    const have = await wallet.available(ws);
    if (have < target)
      await wallets.credit(ws, {
        kind: 'CASH',
        amountMinor: target - have,
        category: 'ADJUSTMENT',
        reason: 'test funds',
        reference: `fund:${++seq}`,
      });
    if (have > target) {
      let left = have - target;
      for (const w of await fx.prisma.wallet.findMany({ where: { workspaceId: ws } })) {
        const take = Math.min(left, w.balanceMinor);
        if (take > 0)
          await wallets.debit(ws, {
            kind: w.kind as 'CASH',
            amountMinor: take,
            category: 'ADJUSTMENT',
            reason: 'test funds',
            reference: `drain:${++seq}`,
          });
        left -= take;
      }
    }
  };
  const smsDef = (
    config: Record<string, unknown>,
    runtimePolicy?: Record<string, unknown>,
    key = 'test.action.sandbox_sms',
  ) =>
    def(
      [
        node('t', 'automations.trigger.manual'),
        node(
          'sms',
          key,
          { to: '+10000000000', ...config },
          runtimePolicy ? { runtime: runtimePolicy } : {},
        ),
      ],
      [edge('t', 'sms')],
    );

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    runtime = fx.app.get(AutomationRuntimeService);
    studio = fx.app.get(AutomationStudioService);
    wallet = fx.app.get(CentralWalletService);
    wallets = fx.app.get(WalletsService);
    clock = fx.app.get(AUTOMATION_CLOCK) as Clock;
    clock.now = () => new Date(nowMs);
    ws = fx.wsA1Id;
    owner = fx.actors.orgAOwner.id;
    const { prisma } = fx;
    todoId = (
      (await prisma.taskStatus.findFirst({
        where: { workspaceId: ws, category: 'NOT_STARTED' },
      })) ||
      (await prisma.taskStatus.create({
        data: {
          workspaceId: ws,
          name: 'Open',
          category: 'NOT_STARTED',
          color: '#64748b',
          sortOrder: 1,
          isDefault: true,
        },
      }))
    ).id;
    listId = (
      await prisma.taskList.create({ data: { workspaceId: ws, name: 'Runtime', createdBy: owner } })
    ).id;
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects', 'ai'],
          limits: { whatsapp_messages: 2, automations_max: 500, automation_runs: 100000 },
        }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(ws);
    // Billing permissions are gated by the workspace module list (see KNOWN_ISSUES AUTO-RT-006); enable billing here
    const wsRow = await prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
      select: { enabledModules: true },
    });
    const settings = await prisma.workspaceSettings.findUnique({ where: { workspaceId: ws } });
    for (const [raw, save] of [
      [
        wsRow.enabledModules,
        (v: string) => prisma.workspace.update({ where: { id: ws }, data: { enabledModules: v } }),
      ],
      [
        settings?.enabledModules,
        (v: string) =>
          prisma.workspaceSettings.update({
            where: { workspaceId: ws },
            data: { enabledModules: v },
          }),
      ],
    ] as const) {
      const mods = JSON.parse(raw || 'null') as string[] | null;
      if (mods && !mods.includes('billing')) await save(JSON.stringify([...mods, 'billing']));
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);

    const registry = fx.app.get(AutomationCapabilityRegistry);
    const executors = fx.app.get(AutomationExecutorRegistry);
    registry.register(paid('test.action.sandbox_sms', 'sandbox_sms', 'test.sandbox.sms'));
    registry.register(paid('test.action.sandbox_blind', 'sandbox_sms', 'test.sandbox.sms'));
    registry.register(paid('test.action.sandbox_wa', 'whatsapp_messages', 'test.sandbox.wa'));
    for (const [ref, meterKey] of [
      ['test.sandbox.sms', 'sandbox_sms'],
      ['test.sandbox.wa', 'whatsapp_messages'],
    ]) {
      registry.registerChargeabilityPolicy({
        ref,
        meterKey,
        verified: true,
        quoteOwner: 'central-wallet',
        chargeOwner: 'central-wallet',
        receiptMeaning: 'wallet_holds row',
      });
    }
    executors.register(
      'test.action.sandbox_sms',
      1,
      sandbox.executor({ lookup: true, idempotent: true }),
    );
    executors.register(
      'test.action.sandbox_blind',
      1,
      sandbox.executor({ lookup: false, idempotent: false }),
    );
    executors.register(
      'test.action.sandbox_wa',
      1,
      sandbox.executor({ lookup: true, idempotent: true }),
    );

    await wallets.credit(ws, {
      kind: 'PROMO',
      amountMinor: 10,
      category: 'PROMOTION',
      reason: 'test promo',
      reference: 'promo:rt',
    });
    const currency = (await prisma.wallet.findFirstOrThrow({ where: { workspaceId: ws } }))
      .currency;
    await prisma.usageRate.upsert({
      where: { metric: 'sandbox_sms' },
      create: { metric: 'sandbox_sms', amountMinor: 7, unitSize: 3, currency, isActive: true },
      update: { amountMinor: 7, unitSize: 3, currency, isActive: true },
    });
    await prisma.usageRate.upsert({
      where: { metric: 'whatsapp_messages' },
      create: {
        metric: 'whatsapp_messages',
        amountMinor: 50,
        unitSize: 1,
        currency,
        isActive: true,
      },
      update: { amountMinor: 50, unitSize: 1, currency, isActive: true },
    });
    await fundTo(1000);
  });

  afterAll(async () => {
    sandbox.hangs.forEach((r) => r());
    await fx?.teardown();
  });

  it('replays one event (sequential, concurrent and through the outbox) into exactly one run and one effect', async () => {
    const { ruleId } = await publish(
      'Event to priority',
      def(
        [
          node('t', 'tasks.trigger.task_created'),
          node('p', 'tasks.action.update_priority', { priority: 'URGENT' }),
        ],
        [edge('t', 'p')],
      ),
    );
    const task = await newTask('Replay me');
    const evt = {
      eventId: `evt-replay-${task.id}`,
      eventType: 'task.created',
      eventVersion: 1,
      occurredAt: new Date(nowMs).toISOString(),
      workspaceId: ws,
      resourceType: 'task',
      resourceId: task.id,
      resourceVersion: 1,
      data: {},
    };
    await Promise.all([runtime.onDomainEvent(evt), runtime.onDomainEvent(evt)]);
    await runtime.onDomainEvent(evt);
    const runs = await fx.prisma.automationRun.findMany({ where: { ruleId } });
    expect(runs).toHaveLength(1);
    await drain();
    const r = await run(runs[0].id);
    expect(r.status).toBe('SUCCEEDED');
    expect(r.steps.find((s) => s.nodeId === 'p')!.attempts).toHaveLength(1);
    expect((await fx.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).priority).toBe(
      'URGENT',
    );
  });

  it('lets only one of two racing workers claim a step, and charges once', async () => {
    const { ruleId } = await publish('Race', smsDef({ units: 1 }));
    const before = await balance();
    const runId = await manual(ruleId);
    const callsBefore = sandbox.calls.length;
    const [a, b] = await Promise.all([
      runtime.claim(A, new Date(nowMs), 5),
      runtime.claim(B, new Date(nowMs), 5),
    ]);
    const mine = [...a, ...b];
    expect(new Set(mine).size).toBe(mine.length);
    await Promise.all([
      ...a.map((id) => runtime.executeStep(id, A)),
      ...b.map((id) => runtime.executeStep(id, B)),
    ]);
    await drain();
    const sms = await stepOf(runId, 'sms');
    expect(sms.status).toBe('SUCCEEDED');
    expect(sms.attempts).toHaveLength(1);
    expect(sandbox.calls.length - callsBefore).toBe(1);
    expect(sms.billingState).toBe('COMMITTED');
    expect(before - (await balance())).toBe(3); // ceil(1 * 7 / 3)
  });

  it('resumes a waiting run after a restart on its pinned version, re-checking authority on wake', async () => {
    const created = await studio.createStudioRule(owner, ws, {
      name: 'Delayed SMS',
      definition: def(
        [
          node('t', 'automations.trigger.manual'),
          node('wait', 'flow.delay', { seconds: 3600 }),
          node('sms', 'test.action.sandbox_sms', { to: 'v1-recipient', units: 1 }),
        ],
        [edge('t', 'wait'), edge('wait', 'sms')],
      ),
    });
    const v1 = await studio.publish(owner, created.ruleId, { expectedRevision: 1 });
    const runId = await manual(created.ruleId);
    await drain();
    expect((await stepOf(runId, 'wait')).status).toBe('WAITING');
    // A new version is published while the run waits; and the process "restarts" (in-memory caches gone)
    await studio.saveDraft(owner, created.ruleId, {
      expectedRevision: 1,
      definition: def(
        [
          node('t', 'automations.trigger.manual'),
          node('wait', 'flow.delay', { seconds: 3600 }),
          node('sms', 'test.action.sandbox_sms', { to: 'v2-recipient', units: 1 }),
        ],
        [edge('t', 'wait'), edge('wait', 'sms')],
      ),
    });
    await studio.publish(owner, created.ruleId, { expectedRevision: 2 });
    (runtime as unknown as { versions: Map<string, unknown> }).versions.clear();
    advance(3601);
    await drain();
    const r = await run(runId);
    expect(r.versionId).toBe(v1.versionId);
    expect(r.status).toBe('SUCCEEDED');
    expect(sandbox.calls.filter((c) => c.key === `${runId}:sms:`).map((c) => c.to)).toEqual([
      'v1-recipient',
    ]);
  });

  it('recovers a worker that stopped before the provider call: one dispatch, one charge', async () => {
    const { ruleId } = await publish('Crash before call', smsDef({ units: 3 }));
    const before = await balance();
    const runId = await manual(ruleId);
    const claimed = await runtime.claim(A, new Date(nowMs), 5);
    expect(claimed).toHaveLength(1); // worker A takes it… and dies before executing
    advance(61);
    await drain();
    const sms = await stepOf(runId, 'sms');
    expect(sms.status).toBe('SUCCEEDED');
    expect(sandbox.calls.filter((c) => c.key === sms.operationKey)).toHaveLength(1);
    expect(sms.attempts.map((a) => a.outcome).sort()).toEqual(['SUCCEEDED']);
    expect(before - (await balance())).toBe(7); // ceil(3 * 7 / 3)
  });

  it('reconciles after provider acceptance instead of re-sending (lost ack, and a worker that died mid-call)', async () => {
    const lost = await publish('Lost ack', smsDef({ units: 1, mode: 'lost_ack' }));
    const lostRun = await manual(lost.ruleId);
    await drain();
    const s1 = await stepOf(lostRun, 'sms');
    expect(s1.status).toBe('SUCCEEDED');
    expect(sandbox.calls.filter((c) => c.key === s1.operationKey)).toHaveLength(1);
    expect(s1.billingState).toBe('COMMITTED');

    const hang = await publish('Hang', smsDef({ units: 1, mode: 'hang' }));
    const before = await balance();
    const hangRun = await manual(hang.ruleId);
    const zombie = runtime.tick(A); // worker A reaches the provider, which accepts and never answers
    for (let i = 0; i < 50 && !(await stepOf(hangRun, 'sms')).providerDispatchedAt; i++)
      await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 200));
    advance(61);
    await runtime.tick(B); // B recovers the expired lease and asks the provider instead of re-sending
    await drain();
    const s2 = await stepOf(hangRun, 'sms');
    expect(s2.status).toBe('SUCCEEDED');
    expect(sandbox.calls.filter((c) => c.key === s2.operationKey)).toHaveLength(1);
    // The zombie wakes up later: no second debit
    sandbox.hangs.splice(0).forEach((r) => r());
    await zombie;
    expect(before - (await balance())).toBe(3);
    const hold = await wallet.getHold(s2.holdReference!);
    expect(hold?.status).toBe('COMMITTED');
  });

  it('holds an unknown outcome for review when the provider has no lookup and no idempotent retry', async () => {
    const { ruleId } = await publish(
      'Blind',
      smsDef({ units: 1, mode: 'lost_ack' }, undefined, 'test.action.sandbox_blind'),
    );
    const before = await balance();
    const runId = await manual(ruleId);
    await drain();
    const s = await stepOf(runId, 'sms');
    expect(s.status).toBe('HELD');
    expect(s.heldReason).toBe('OUTCOME_UNKNOWN');
    expect(s.billingState).toBe('REVIEW');
    expect((await run(runId)).status).toBe('PAUSED');
    expect((await run(runId)).billingStatus).toBe('REVIEW');
    expect(sandbox.calls.filter((c) => c.key === s.operationKey)).toHaveLength(1);
    // Resume refuses: it needs a confirmed outcome
    await expect(runtime.resumeRun(owner, runId)).rejects.toMatchObject({
      response: { code: 'AUTOMATION_REVIEW_REQUIRED' },
    });
    await runtime.resolveStep(owner, runId, s.id, 'SUCCEEDED');
    await drain();
    expect((await run(runId)).status).toBe('SUCCEEDED');
    expect(before - (await balance())).toBe(3);
    expect(sandbox.calls.filter((c) => c.key === s.operationKey)).toHaveLength(1);
  });

  it('keeps concurrent chargeable runs inside funds and budget sufficient for one', async () => {
    const { ruleId } = await publish('Funds race', smsDef({ units: 3 }));
    await fundTo(7);
    const r1 = await manual(ruleId);
    const r2 = await manual(ruleId);
    await drain();
    const states = await Promise.all([r1, r2].map(async (id) => (await stepOf(id, 'sms')).status));
    expect(states.sort()).toEqual(['HELD', 'SUCCEEDED']);
    expect(await balance()).toBe(0);
    const paused = (await run(r1)).status === 'PAUSED' ? r1 : r2;
    expect((await run(paused)).pausedReason).toBe('INSUFFICIENT_FUNDS');
    // Each eligible admin is told once, whatever number of runs pause on the same reason that day
    const notices = await fx.prisma.notification.findMany({
      where: { workspaceId: ws, deduplicationKey: { contains: `automation-funds:${ws}` } },
    });
    expect(notices.length).toBeGreaterThanOrEqual(1);
    expect(new Set(notices.map((n) => n.recipientUserId)).size).toBe(notices.length);
    await expect(runtime.resumeRun(owner, paused)).rejects.toMatchObject({
      response: { code: 'INSUFFICIENT_FUNDS' },
    });
    await fundTo(7);
    await runtime.resumeRun(owner, paused);
    await drain();
    expect((await run(paused)).status).toBe('SUCCEEDED');

    // Budget: plenty of money, monthly budget for one more
    await fundTo(1000);
    const spent = (
      await fx.prisma.walletHold.aggregate({
        where: { workspaceId: ws, status: 'COMMITTED' },
        _sum: { committedMinor: true, refundedMinor: true },
      })
    )._sum;
    await wallet.setControl(
      ws,
      'AUTOMATION',
      { monthlyBudgetMinor: (spent.committedMinor || 0) - (spent.refundedMinor || 0) + 7 },
      owner,
    );
    const b1 = await manual(ruleId);
    const b2 = await manual(ruleId);
    await drain();
    const reasons = await Promise.all([b1, b2].map(async (id) => (await run(id)).pausedReason));
    expect(reasons.sort()).toEqual(['BUDGET_EXCEEDED', null]);
    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: null }, owner);
  });

  it('covers free, included, quota reset, precision, partial failure, release, refunds and price/role changes while delayed', async () => {
    // Free: no active price
    await fx.prisma.usageRate.update({
      where: { metric: 'sandbox_sms' },
      data: { isActive: false },
    });
    const free = await publish('Free', smsDef({ units: 1 }));
    let before = await balance();
    const freeRun = await manual(free.ruleId);
    await drain();
    expect((await stepOf(freeRun, 'sms')).billingState).toBe('FREE');
    expect(await balance()).toBe(before);
    await fx.prisma.usageRate.update({
      where: { metric: 'sandbox_sms' },
      data: { isActive: true, amountMinor: 7, unitSize: 3 },
    });

    // Included: plan allows 2 WhatsApp messages a month, the third is charged; a new month resets
    const wa = await publish('Included', smsDef({ units: 1 }, undefined, 'test.action.sandbox_wa'));
    before = await balance();
    const inc = [await manual(wa.ruleId), await manual(wa.ruleId), await manual(wa.ruleId)];
    await drain();
    const incStates = await Promise.all(
      inc.map(async (id) => (await stepOf(id, 'sms')).billingState),
    );
    expect(incStates.filter((s) => s === 'INCLUDED')).toHaveLength(2);
    expect(incStates.filter((s) => s === 'COMMITTED')).toHaveLength(1);
    expect(before - (await balance())).toBe(50);
    advance(32 * 86400);
    const nextMonth = await manual(wa.ruleId);
    await drain();
    expect((await stepOf(nextMonth, 'sms')).billingState).toBe('INCLUDED');

    // Precision: hold for 2 units = ceil(14/3) = 5; provider reports 1 unit used -> settle ceil(7/3) = 3
    const prec = await publish('Precision', smsDef({ units: 2, usage: 1 }));
    before = await balance();
    const precRun = await manual(prec.ruleId);
    await drain();
    const ps = await stepOf(precRun, 'sms');
    const ph = await wallet.getHold(ps.holdReference!);
    expect([ph?.amountMinor, ph?.committedMinor]).toEqual([5, 3]);
    expect(before - (await balance())).toBe(3);

    // Partial failure: provider fails but charged 1 unit (incurred) -> settle 3, no retry
    const partial = await publish('Partial', smsDef({ units: 3, mode: 'fail_incurred' }));
    before = await balance();
    const partialRun = await manual(partial.ruleId);
    await drain();
    expect((await run(partialRun)).status).toBe('FAILED');
    expect((await stepOf(partialRun, 'sms')).billingState).toBe('COMMITTED');
    expect(before - (await balance())).toBe(3);

    // Definite failure without cost -> hold released, nothing charged
    const rej = await publish('Rejected', smsDef({ units: 3, mode: 'fail' }));
    before = await balance();
    const rejRun = await manual(rej.ruleId);
    await drain();
    expect((await stepOf(rejRun, 'sms')).billingState).toBe('RELEASED');
    expect(await balance()).toBe(before);

    // Refund policy on a committed hold: idempotent by refund key, never above what was settled
    const committed = await stepOf(precRun, 'sms');
    const r1 = await wallet.refund(
      committed.holdReference!,
      2,
      `refund:${precRun}`,
      'Delivery failed after charge',
    );
    const r2 = await wallet.refund(
      committed.holdReference!,
      2,
      `refund:${precRun}`,
      'Delivery failed after charge',
    );
    const r3 = await wallet.refund(
      committed.holdReference!,
      5,
      `refund:${precRun}:again`,
      'Too much',
    );
    expect([r1.status, r2.status, r3.status]).toEqual([
      'REFUNDED',
      'DUPLICATE',
      'EXCEEDS_COMMITTED',
    ]);

    // Price change while delayed: the charge uses the price at dispatch
    const delayedPaid = await publish(
      'Delayed price',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('wait', 'flow.delay', { seconds: 60 }),
          node('sms', 'test.action.sandbox_sms', { to: 'x', units: 1 }),
        ],
        [edge('t', 'wait'), edge('wait', 'sms')],
      ),
    );
    const priced = await manual(delayedPaid.ruleId);
    await drain();
    await fx.prisma.usageRate.update({
      where: { metric: 'sandbox_sms' },
      data: { amountMinor: 11, unitSize: 1 },
    });
    before = await balance();
    advance(61);
    await drain();
    expect(before - (await balance())).toBe(11);
    await fx.prisma.usageRate.update({
      where: { metric: 'sandbox_sms' },
      data: { amountMinor: 7, unitSize: 3 },
    });
    expect((await run(priced)).status).toBe('SUCCEEDED');

    // Role change while delayed: the publisher loses automation.manage -> nothing dispatched, nothing charged
    const authz = fx.app.get(AuthorizationService);
    const adminRule = await studio.createStudioRule(fx.actors.wsAdmin.id, ws, {
      name: 'Admin delayed',
      definition: def(
        [
          node('t', 'tasks.trigger.task_created'),
          node('wait', 'flow.delay', { seconds: 60 }),
          node('sms', 'test.action.sandbox_sms', { to: 'x', units: 1 }),
        ],
        [edge('t', 'wait'), edge('wait', 'sms')],
      ),
    });
    await studio.publish(fx.actors.wsAdmin.id, adminRule.ruleId, { expectedRevision: 1 });
    const task = await newTask('Role change');
    await runtime.onDomainEvent({
      eventId: `evt-role-${task.id}`,
      eventType: 'task.created',
      eventVersion: 1,
      occurredAt: new Date(nowMs).toISOString(),
      workspaceId: ws,
      resourceType: 'task',
      resourceId: task.id,
      resourceVersion: 1,
      data: {},
    });
    await drain();
    const memberRole = await fx.prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE' },
    });
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: fx.actors.wsAdmin.id } },
      data: { roleId: memberRole.id },
    });
    authz.invalidatePermissionCache(ws, fx.actors.wsAdmin.id, false);
    before = await balance();
    const callsBefore = sandbox.calls.length;
    advance(61);
    await drain();
    const roleRun = (
      await fx.prisma.automationRun.findFirstOrThrow({ where: { ruleId: adminRule.ruleId } })
    ).id;
    expect((await stepOf(roleRun, 'sms')).failureCode).toBe('AUTHORITY_REVOKED');
    expect(sandbox.calls.length).toBe(callsBefore);
    expect(await balance()).toBe(before);
  });

  it('cancels, pauses spending, dead-letters and recovers, with execution and billing state kept apart', async () => {
    // Cancel while waiting: no dispatch, run CANCELLED
    const waiting = await publish(
      'Cancel me',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('wait', 'flow.delay', { seconds: 600 }),
          node('sms', 'test.action.sandbox_sms', { to: 'x' }),
        ],
        [edge('t', 'wait'), edge('wait', 'sms')],
      ),
    );
    const c = await manual(waiting.ruleId);
    await drain();
    await runtime.cancelRun(owner, c);
    advance(601);
    await drain();
    const cr = await run(c);
    expect(cr.status).toBe('CANCELLED');
    expect(cr.steps.find((s) => s.nodeId === 'sms')!.status).toBe('CANCELLED');

    // Cancel after the provider was called (unknown outcome): execution CANCELLED, billing stays in REVIEW
    const blind = await publish(
      'Cancel unknown',
      smsDef({ mode: 'lost_ack' }, undefined, 'test.action.sandbox_blind'),
    );
    const u = await manual(blind.ruleId);
    await drain();
    await runtime.cancelRun(owner, u);
    const ur = await run(u);
    expect(ur.status).toBe('CANCELLED');
    expect(ur.steps.find((s) => s.nodeId === 'sms')!.billingState).toBe('REVIEW');
    expect(
      (await wallet.getHold(ur.steps.find((s) => s.nodeId === 'sms')!.holdReference!))?.status,
    ).toBe('HELD');

    // Spending pause: run pauses, resume refused while paused, allowed after
    const sp = await publish('Spend pause', smsDef({ units: 1 }));
    await wallet.setControl(
      ws,
      'AUTOMATION',
      { paused: true, pausedReason: 'Month end freeze' },
      owner,
    );
    const p = await manual(sp.ruleId);
    await drain();
    expect((await run(p)).pausedReason).toBe('SPEND_PAUSED');
    await expect(runtime.resumeRun(owner, p)).rejects.toMatchObject({
      response: { code: 'SPEND_PAUSED' },
    });
    await wallet.setControl(ws, 'AUTOMATION', { paused: false }, owner);
    await runtime.resumeRun(owner, p);
    await drain();
    expect((await run(p)).status).toBe('SUCCEEDED');

    // BLOCK / FALLBACK / SKIP policies when funds are short
    await fundTo(0);
    const block = await publish('Block', smsDef({ units: 1 }, { onInsufficientFunds: 'BLOCK' }));
    const fallback = await publish(
      'Fallback',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node(
            'sms',
            'test.action.sandbox_sms',
            { to: 'x' },
            { runtime: { onInsufficientFunds: 'FALLBACK' } },
          ),
          node('note', 'flow.delay', { seconds: 1 }),
        ],
        [edge('t', 'sms'), edge('sms', 'note', 'fallback')],
      ),
    );
    const skip = await publish(
      'Skip',
      smsDef({ units: 1 }, { onInsufficientFunds: 'SKIP', optional: true }),
    );
    const [rb, rf, rs] = [
      await manual(block.ruleId),
      await manual(fallback.ruleId),
      await manual(skip.ruleId),
    ];
    await drain();
    advance(2);
    await drain();
    expect((await run(rb)).status).toBe('FAILED');
    expect((await stepOf(rf, 'sms')).takenPort).toBe('fallback');
    expect((await run(rf)).status).toBe('SUCCEEDED');
    expect((await stepOf(rs, 'sms')).status).toBe('SKIPPED');
    expect((await run(rs)).status).toBe('SUCCEEDED');
    await fundTo(1000);

    // Retries with backoff, then dead letter, then manual recovery
    const flaky = await publish(
      'Flaky',
      smsDef({ units: 1, mode: 'retryable' }, { maxAttempts: 2 }),
    );
    const f = await manual(flaky.ruleId);
    await drain();
    advance(400);
    await drain();
    const dead = await stepOf(f, 'sms');
    expect(dead.status).toBe('DEAD_LETTER');
    expect(dead.billingState).toBe('RELEASED');
    expect((await run(f)).status).toBe('FAILED');
    await runtime.retryStep(owner, f, dead.id);
    await drain();
    expect((await run(f)).status).toBe('SUCCEEDED');
  });

  it('expires a run paused for funds after 7 days on the runtime clock, holding nothing', async () => {
    const { ruleId } = await publish('Stale pause', smsDef({ units: 1 }));
    await fundTo(0);
    const p = await manual(ruleId);
    await drain();
    expect((await run(p)).status).toBe('PAUSED');
    advance(6 * 86400);
    await drain();
    expect((await run(p)).status).toBe('PAUSED');
    advance(86400 + 1);
    await drain();
    const r = await run(p);
    expect(r.status).toBe('EXPIRED');
    expect(r.steps.find((s) => s.nodeId === 'sms')!.status).toBe('CANCELLED');
    expect(
      await fx.prisma.walletHold.count({
        where: { workspaceId: ws, status: 'HELD', metadata: { path: ['runId'], equals: p } },
      }),
    ).toBe(0);
    await fundTo(1000);
  });

  it('branches, joins parallel paths once, waits for events and approvals exactly once, and runs pinned sub-workflows', async () => {
    const child = await publish(
      'Child',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('c', 'tasks.action.add_comment', { content: 'from child' }),
        ],
        [edge('t', 'c')],
      ),
    );
    const { ruleId } = await publish(
      'Graph',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('cond', 'core.condition.expression', {
            expression: {
              op: 'AND',
              items: [
                { path: 'task.priority', operator: 'EQUALS', value: 'LOW' },
                { op: 'NOT', item: { path: 'task.title', operator: 'CONTAINS', value: 'skip' } },
              ],
            },
          }),
          node('a', 'tasks.action.update_priority', { priority: 'HIGH' }),
          node('b', 'tasks.action.add_comment', { content: 'Branch b for {{trigger.task.title}}' }),
          node(
            'join',
            'flow.wait_for_event',
            { eventType: 'task.completed' },
            { runtime: { timeoutSeconds: 3600 } },
          ),
          node('sub', 'flow.subworkflow', { ruleId: child.ruleId, version: child.version }),
          node('no', 'tasks.action.add_comment', { content: 'false branch' }),
        ],
        [
          edge('t', 'cond'),
          edge('cond', 'a', 'true'),
          edge('cond', 'b', 'true'),
          edge('a', 'join'),
          edge('b', 'join'),
          edge('join', 'sub'),
          edge('cond', 'no', 'false'),
        ],
      ),
    );
    const task = await newTask('Graph task');
    const runId = await manual(ruleId, task.id);
    // The event arrives before the wait is registered: it is still found, once
    await runtime.onDomainEvent({
      eventId: `evt-done-${task.id}`,
      eventType: 'task.completed',
      eventVersion: 1,
      occurredAt: new Date(nowMs + 1).toISOString(),
      workspaceId: ws,
      resourceType: 'task',
      resourceId: task.id,
      resourceVersion: 2,
      data: {},
    });
    await drain();
    const r = await run(runId);
    const byNode = Object.fromEntries(r.steps.map((s) => [s.nodeId, s]));
    expect(byNode.cond.takenPort).toBe('true');
    expect(byNode.no.status).toBe('SKIPPED');
    expect(byNode.join.status).toBe('SUCCEEDED');
    expect(byNode.join.satisfiedByEventId).toBe(`evt-done-${task.id}`);
    expect(byNode.join.attempts).toHaveLength(1);
    expect(byNode.sub.status).toBe('SUCCEEDED');
    expect(r.status).toBe('SUCCEEDED');
    const comments = await fx.prisma.taskComment.findMany({ where: { taskId: task.id } });
    expect(comments.map((x) => x.content).sort()).toEqual(
      ['🤖 **Automation**: Branch b for Graph task', '🤖 **Automation**: from child'].sort(),
    );
    const childRun = await fx.prisma.automationRun.findFirstOrThrow({
      where: { parentRunId: runId },
    });
    expect(childRun.versionId).toBe(child.versionId);

    // Approval wait: approved -> next, a second identical event changes nothing; no decision -> timeout path
    const appr = await publish(
      'Approval wait',
      def(
        [
          node('t', 'automations.trigger.manual'),
          node('w', 'flow.wait_for_approval', {}, { runtime: { timeoutSeconds: 120 } }),
          node('yes', 'tasks.action.add_comment', { content: 'approved' }),
          node('esc', 'tasks.action.add_comment', { content: 'escalated' }),
        ],
        [edge('t', 'w'), edge('w', 'yes'), edge('w', 'esc', 'timeout')],
      ),
    );
    const t2 = await newTask('Needs approval');
    const t3 = await newTask('Never approved');
    const ok = await manual(appr.ruleId, t2.id);
    const late = await manual(appr.ruleId, t3.id);
    await drain();
    const approved = {
      eventId: `appr-${t2.id}`,
      eventType: 'approval.approved',
      eventVersion: 1,
      occurredAt: new Date(nowMs + 5).toISOString(),
      workspaceId: ws,
      resourceType: 'approval',
      resourceId: `req-${t2.id}`,
      resourceVersion: 1,
      data: { taskId: t2.id, approvalRequestId: `req-${t2.id}` },
    };
    await Promise.all([runtime.onDomainEvent(approved), runtime.onDomainEvent(approved)]);
    advance(121);
    await drain();
    expect((await stepOf(ok, 'w')).takenPort).toBe('next');
    expect((await stepOf(ok, 'yes')).status).toBe('SUCCEEDED');
    expect((await stepOf(late, 'w')).takenPort).toBe('timeout');
    expect((await stepOf(late, 'esc')).status).toBe('SUCCEEDED');
  });

  it('fires schedules once across two workers and coalesces missed fires', async () => {
    const at = new Date(nowMs + 120_000).toISOString();
    const { ruleId } = await publish(
      'Scheduled',
      def(
        [
          node('t', 'automations.trigger.schedule', {
            timezone: 'Asia/Kolkata',
            schedule: { kind: 'RECURRING', every: 'HOUR', interval: 1, startAt: at },
          }),
          node('w', 'flow.delay', { seconds: 1 }),
        ],
        [edge('t', 'w')],
      ),
    );
    advance(121);
    await drain();
    expect(await fx.prisma.automationRun.count({ where: { ruleId } })).toBe(1);
    advance(5 * 3600); // five missed hours
    await drain();
    expect(await fx.prisma.automationRun.count({ where: { ruleId } })).toBe(2);
    const sc = await fx.prisma.automationSchedule.findFirstOrThrow({ where: { ruleId } });
    expect(sc.nextFireAt!.getTime()).toBeGreaterThan(nowMs);
  });

  it('accepts only authentic, fresh, schema-valid webhooks, once per delivery', async () => {
    const { ruleId } = await publish(
      'Hook',
      def(
        [
          node('t', 'automations.trigger.webhook', {
            payloadSchema: [
              { name: 'orderId', type: 'string', required: true },
              { name: 'amount', type: 'number' },
            ],
          }),
          node('w', 'flow.delay', { seconds: 1 }),
        ],
        [edge('t', 'w')],
      ),
    );
    const ep = await studio.issueWebhookEndpoint(owner, ruleId);
    const body = JSON.stringify({ orderId: 'A-1', amount: 12.5, ignored: true });
    const ts = String(Math.floor(nowMs / 1000));
    const headers = (sig: string, delivery = 'd-1', t = ts) => ({
      'x-intellix-signature': sig,
      'x-intellix-timestamp': t,
      'x-intellix-delivery': delivery,
    });
    const good = AutomationStudioService.sign(ep.secret, ts, body);
    const first = await studio.receiveWebhook(ep.endpointId, headers(good), body);
    const again = await studio.receiveWebhook(ep.endpointId, headers(good), body);
    expect(first.duplicate).toBe(false);
    expect(again).toEqual({ accepted: true, duplicate: true, runId: first.runId });
    const r = await run(first.runId);
    expect((r.context as { trigger: Record<string, unknown> }).trigger).toMatchObject({
      'payload.orderId': 'A-1',
      'payload.amount': 12.5,
    });
    expect(JSON.stringify(r.context)).not.toContain('ignored');
    await expect(
      studio.receiveWebhook(ep.endpointId, headers('v1=deadbeef', 'd-2'), body),
    ).rejects.toMatchObject({ status: 401 });
    const old = String(Math.floor(nowMs / 1000) - 600);
    await expect(
      studio.receiveWebhook(
        ep.endpointId,
        headers(AutomationStudioService.sign(ep.secret, old, body), 'd-3', old),
        body,
      ),
    ).rejects.toMatchObject({ status: 401 });
    const bad = JSON.stringify({ amount: 'x' });
    await expect(
      studio.receiveWebhook(
        ep.endpointId,
        headers(AutomationStudioService.sign(ep.secret, ts, bad), 'd-4'),
        bad,
      ),
    ).rejects.toMatchObject({ status: 400 });
    const http = await fx.call(
      fx.actors.orgBOwner.token,
      'post',
      `/automations/webhooks/${ep.endpointId}`,
      { orderId: 'x' },
    );
    expect(http.status).toBe(401);
    const stored = await fx.prisma.automationWebhookEndpoint.findUniqueOrThrow({
      where: { id: ep.endpointId },
    });
    expect(stored.secretSealed).not.toContain(ep.secret);
  });

  it('scopes run commands and projections by permission and workspace', async () => {
    const { ruleId } = await publish('Scoped', smsDef({ units: 1 }));
    const runId = await manual(ruleId);
    await drain();
    const mine = await fx.call(fx.actors.orgAOwner.token, 'get', `/automation-runs/${runId}`);
    expect(mine.status).toBe(200);
    expect(mine.body.data.execution.status).toBe('SUCCEEDED');
    expect(mine.body.data.billing.status).toBe('SETTLED');
    expect(
      mine.body.data.steps.find((s: { nodeId: string }) => s.nodeId === 'sms').billing.state,
    ).toBe('COMMITTED');
    expect(
      (await fx.call(fx.actors.orgBOwner.token, 'get', `/automation-runs/${runId}`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${ws}/automation-runs`)).status,
    ).toBe(403);
    expect(
      (await fx.call(fx.actors.guestEmpty.token, 'post', `/automation-runs/${runId}/cancel`))
        .status,
    ).toBe(403);
    const list = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${ws}/automation-runs?ruleId=${ruleId}&limit=5`,
    );
    expect(list.status).toBe(200);
    expect(list.body.data[0].id).toBe(runId);
    expect(
      (await fx.call(fx.actors.orgAOwner.token, 'post', `/automation-runs/${runId}/cancel`)).status,
    ).toBe(409);
    expect(
      (
        await fx.call(
          fx.actors.level4Employee.token,
          'put',
          `/workspaces/${ws}/billing/automation-spend`,
          { paused: true },
        )
      ).status,
    ).toBe(403);
    // Draft writes are compare-and-set
    const rule = await studio.createStudioRule(owner, ws, { name: 'CAS', definition: smsDef({}) });
    await studio.saveDraft(owner, rule.ruleId, {
      expectedRevision: 1,
      definition: smsDef({ units: 2 }),
    });
    await expect(
      studio.saveDraft(owner, rule.ruleId, {
        expectedRevision: 1,
        definition: smsDef({ units: 3 }),
      }),
    ).rejects.toMatchObject({ response: { code: 'AUTOMATION_DRAFT_CONFLICT' } });
  });

  it('balances central records: ledger totals match settled holds, runs reference their holds, reconciliation is clean', async () => {
    sandbox.hangs.splice(0).forEach((r) => r());
    const holds = await fx.prisma.walletHold.findMany({ where: { workspaceId: ws } });
    const debits = await fx.prisma.walletTransaction.aggregate({
      where: { workspaceId: ws, reference: { startsWith: 'hold:' } },
      _sum: { amountMinor: true },
    });
    const refunds = await fx.prisma.walletTransaction.aggregate({
      where: { workspaceId: ws, category: 'REFUND' },
      _sum: { amountMinor: true },
    });
    expect(debits._sum.amountMinor).toBe(holds.reduce((n, h) => n + h.committedMinor, 0));
    expect(refunds._sum.amountMinor || 0).toBe(holds.reduce((n, h) => n + h.refundedMinor, 0));
    for (const h of holds.filter((x) => x.status === 'COMMITTED')) {
      const meta = h.metadata as { runId: string; stepId: string };
      const step = await fx.prisma.automationStepRun.findUniqueOrThrow({
        where: { id: meta.stepId },
      });
      expect(step.runId).toBe(meta.runId);
      expect(step.holdReference).toBe(h.reference);
    }
    // The hold of the step cancelled with an unknown provider outcome is still there for review, days later
    const review = await fx.prisma.automationStepRun.findMany({
      where: { workspaceId: ws, billingState: 'REVIEW' },
    });
    expect(review.length).toBeGreaterThanOrEqual(1);
    for (const r of review) expect((await wallet.getHold(r.holdReference!))?.status).toBe('HELD');
    expect(await wallet.reconcile(ws, new Date(nowMs))).toEqual([]);
    // A balance changed outside the ledger is reported
    const w = await fx.prisma.wallet.findFirstOrThrow({ where: { workspaceId: ws, kind: 'CASH' } });
    await fx.prisma.wallet.update({
      where: { id: w.id },
      data: { balanceMinor: w.balanceMinor + 1 },
    });
    expect((await wallet.reconcile(ws, new Date(nowMs))).map((i) => i.kind)).toEqual([
      'BALANCE_LEDGER_MISMATCH',
    ]);
    await fx.prisma.wallet.update({ where: { id: w.id }, data: { balanceMinor: w.balanceMinor } });
    expect(fx.serverErrors).toEqual([]);
  });
});
