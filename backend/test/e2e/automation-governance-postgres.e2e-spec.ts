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
  StepContext,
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
import { AutomationGovernanceService } from '../../src/modules/automations/governance/automation-governance.service';
import { AutomationTemplatesService } from '../../src/modules/automations/governance/automation-templates.service';
import { AutomationSimulationService } from '../../src/modules/automations/governance/automation-simulation.service';
import { AutomationAnalyticsService } from '../../src/modules/automations/governance/automation-analytics.service';

/**
 * Automation Studio Part 7 on PostgreSQL 16: Testing Studio side effects, templates across scopes, analytics and
 * reconciliation, controls (pause, budgets, quotas, access) and retention. Paid work uses a sandbox provider and
 * adjustment-funded test wallets in this test database only; no live recipients.
 *
 * TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-governance-postgres.e2e-spec.ts
 */
jest.setTimeout(300000);

const PAID = 'test.action.gov_paid';
const METER = 'gov_sandbox_units';
const POLICY = 'test.gov.paid';

const paidDescriptor: CapabilityDescriptor = {
  kind: 'ACTION',
  key: PAID,
  version: 1,
  title: 'Sandbox paid step',
  description: 'Sandbox provider for Part 7 tests.',
  ownerModule: 'test',
  inputs: [{ name: 'to', type: 'string', label: 'To', required: true, allowVariables: true }],
  outputs: [{ name: 'messageId', type: 'string', label: 'Message' }],
  ports: ['fallback'],
  requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
  billing: { mode: 'PER_USE', meterKey: METER, chargeabilityPolicyRef: POLICY },
  implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
};

describe('Automation Studio Part 7 — governance (PostgreSQL, sandbox provider)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let studio: AutomationStudioService;
  let wallet: CentralWalletService;
  let wallets: WalletsService;
  let governance: AutomationGovernanceService;
  let templates: AutomationTemplatesService;
  let simulation: AutomationSimulationService;
  let analytics: AutomationAnalyticsService;
  let clock: Clock;
  const nowMs = Date.now();
  const day = (offset: number) => new Date(nowMs + offset * 86_400_000).toISOString().slice(0, 10);
  const WIN = { from: day(-2), to: day(2), tz: 'UTC' };
  let ws: string;
  let other: string;
  let owner: string;
  let manager: string;
  let listId: string;
  let todoId: string;
  let seq = 21000;
  const providerCalls: string[] = [];
  const PRICE = 40;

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
  const def = (nodes: unknown[], edges: unknown[]) => ({
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes,
    edges,
  });
  /** manual -> priority condition -> HIGH: paid step + comment / LOW: comment */
  const branching = () =>
    def(
      [
        node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
        node('isHigh', 'core.condition.expression', {
          expression: { path: 'task.priority', operator: 'EQUALS', value: 'HIGH' },
        }),
        node('pay', PAID, { to: 'sandbox:{{trigger.task.key}}' }),
        node('note', 'tasks.action.add_comment', { content: 'paid for {{trigger.task.key}}' }),
        node('low', 'tasks.action.add_comment', { content: 'low priority' }),
      ],
      [
        edge('t', 'isHigh'),
        edge('isHigh', 'pay', 'true'),
        edge('pay', 'note'),
        edge('isHigh', 'low', 'false'),
      ],
    );
  const publish = async (name: string, definition: Record<string, unknown>, actor = owner) => {
    const created = await studio.createStudioRule(actor, ws, { name, definition });
    await studio.publish(actor, created.ruleId, { expectedRevision: 1 });
    return created.ruleId;
  };
  const drain = async (rounds = 12) => {
    for (let i = 0; i < rounds; i++) {
      const r = await runtime.tick('gov-worker');
      if (r.executed + r.woken + r.timedOut + r.recovered === 0) return;
    }
  };
  const newTask = (title: string, priority = 'LOW') =>
    fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `GV-${seq}`,
        title,
        priority,
        statusId: todoId,
        createdBy: owner,
        ownerId: owner,
      },
    });
  const run = (id: string) =>
    fx.prisma.automationRun.findUniqueOrThrow({ where: { id }, include: { steps: true } });
  const controlsRevision = async (key: string) =>
    (await fx.prisma.automationControl.findUnique({ where: { scopeKey: key } }))?.revision ?? 0;
  const setWs = async (body: Record<string, unknown>, actor = owner) =>
    governance.updateWorkspace(actor, ws, {
      expectedRevision: await controlsRevision(ws),
      ...body,
    } as never);
  const admin = { userId: '', label: 'Test platform admin' };
  const setPlatform = async (workspaceId: string | null, body: Record<string, unknown>) =>
    governance.updatePlatform({ ...admin, userId: owner }, workspaceId, {
      expectedRevision: await controlsRevision(workspaceId ?? 'GLOBAL'),
      ...body,
    } as never);
  const fundTo = async (target: number) => {
    const have = await wallet.available(ws);
    if (have < target)
      await wallets.credit(ws, {
        kind: 'CASH',
        amountMinor: target - have,
        category: 'ADJUSTMENT',
        reason: 'test funds',
        reference: `gfund:${++seq}`,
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
            reference: `gdrain:${++seq}`,
          });
        left -= take;
      }
    }
  };
  /** Counts of every table a run, a send or a charge would touch. */
  const snapshot = async () => {
    const p = fx.prisma;
    const [
      tasks,
      comments,
      runs,
      steps,
      outbox,
      notifications,
      deliveries,
      holds,
      txs,
      counters,
      usage,
      inbox,
      wallets_,
    ] = await Promise.all([
      p.task.count({ where: { workspaceId: ws } }),
      p.taskComment.count({ where: { workspaceId: ws } }),
      p.automationRun.count({ where: { workspaceId: ws } }),
      p.automationStepRun.count({ where: { workspaceId: ws } }),
      p.outboxEvent.count({ where: { workspaceId: ws } }),
      p.notification.count({ where: { workspaceId: ws } }),
      p.notificationDelivery.count({ where: { workspaceId: ws } }),
      p.walletHold.findMany({ where: { workspaceId: ws }, orderBy: { reference: 'asc' } }),
      p.walletTransaction.count({ where: { workspaceId: ws } }),
      p.usageCounter.findMany({
        where: { workspaceId: ws },
        orderBy: [{ metric: 'asc' }, { period: 'asc' }],
      }),
      p.usageRecord.count({ where: { workspaceId: ws } }),
      p.automationEventInbox.count({ where: { workspaceId: ws } }),
      p.wallet.findMany({ where: { workspaceId: ws }, orderBy: { kind: 'asc' } }),
    ]);
    return {
      tasks,
      comments,
      runs,
      steps,
      outbox,
      notifications,
      deliveries,
      holds: holds.map((h: { reference: string; status: string; amountMinor: number }) => [
        h.reference,
        h.status,
        h.amountMinor,
      ]),
      txs,
      counters: counters.map((c: { metric: string; period: string; value: number }) => [
        c.metric,
        c.period,
        c.value,
      ]),
      usage,
      inbox,
      balances: wallets_.map((w: { kind: string; balanceMinor: number }) => [
        w.kind,
        w.balanceMinor,
      ]),
      providerCalls: providerCalls.length,
    };
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    const app = fx.app;
    runtime = app.get(AutomationRuntimeService);
    studio = app.get(AutomationStudioService);
    wallet = app.get(CentralWalletService);
    wallets = app.get(WalletsService);
    governance = app.get(AutomationGovernanceService);
    templates = app.get(AutomationTemplatesService);
    simulation = app.get(AutomationSimulationService);
    analytics = app.get(AutomationAnalyticsService);
    clock = app.get(AUTOMATION_CLOCK) as Clock;
    clock.now = () => new Date(nowMs);
    ws = fx.wsA1Id;
    other = fx.wsA2Id;
    owner = fx.actors.orgAOwner.id;
    manager = fx.actors.multiWsUser.id;
    templates.resetBuiltInCache();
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
      await prisma.taskList.create({
        data: { workspaceId: ws, name: 'Governance', createdBy: owner },
      })
    ).id;
    for (const w of [ws, other]) {
      await prisma.workspaceSubscription.updateMany({
        where: { workspaceId: w },
        data: {
          overrides: JSON.stringify({
            grant: ['automation', 'tasks', 'projects', 'departments', 'billing'],
            limits: { automations_max: 500, automation_runs: 100000 },
          }),
        },
      });
      app.get(EntitlementsService).invalidate(w);
      const row = await prisma.workspace.findUniqueOrThrow({
        where: { id: w },
        select: { enabledModules: true },
      });
      const mods = JSON.parse(row.enabledModules || 'null') as string[] | null;
      if (mods && !mods.includes('billing'))
        await prisma.workspace.update({
          where: { id: w },
          data: { enabledModules: JSON.stringify([...mods, 'billing']) },
        });
      const s = await prisma.workspaceSettings.findUnique({ where: { workspaceId: w } });
      const smods = JSON.parse(s?.enabledModules || 'null') as string[] | null;
      if (smods && !smods.includes('billing'))
        await prisma.workspaceSettings.update({
          where: { workspaceId: w },
          data: { enabledModules: JSON.stringify([...smods, 'billing']) },
        });
    }
    app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);
    // A builder who may manage automations but has no billing access
    const role = await fx.call(fx.actors.orgAOwner.token, 'post', `/workspaces/${ws}/roles`, {
      name: 'Automation builder',
      description: 'Part 7 test role',
      permissionConfigs: [
        { key: 'workspace.read', granted: true, scope: 'ALL' },
        { key: 'task.read', granted: true, scope: 'ALL' },
        { key: 'automation.read', granted: true, scope: 'ALL' },
        { key: 'automation.manage', granted: true, scope: 'ALL' },
      ],
    });
    expect(role.status).toBeLessThan(300);
    const roleId = (role.body.data ?? role.body).id as string;
    await prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: manager } },
      data: { roleId },
    });
    app.get(AuthorizationService).invalidatePermissionCache(ws, manager, false);

    const registry = app.get(AutomationCapabilityRegistry);
    registry.register(paidDescriptor);
    registry.registerChargeabilityPolicy({
      ref: POLICY,
      meterKey: METER,
      verified: true,
      quoteOwner: 'central-wallet',
      chargeOwner: 'central-wallet',
      receiptMeaning: 'wallet_holds row',
    });
    app.get(AutomationExecutorRegistry).register(PAID, 1, {
      idempotentRetry: true,
      execute: async (ctx: StepContext) => {
        providerCalls.push(ctx.operationKey);
        return {
          output: { messageId: `gm-${providerCalls.length}` },
          providerOperationId: `gm-${providerCalls.length}`,
        };
      },
      lookupOutcome: async () => ({ state: 'UNKNOWN' as const }),
    });
    const currency =
      (await prisma.wallet.findFirst({ where: { workspaceId: ws } }))?.currency ?? 'INR';
    await prisma.usageRate.upsert({
      where: { metric: METER },
      create: { metric: METER, amountMinor: PRICE, unitSize: 1, currency, isActive: true },
      update: { amountMinor: PRICE, unitSize: 1, currency, isActive: true },
    });
    await fundTo(1000);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  // ------------------------------------------------------------------ Testing Studio

  it('a paid dry run changes nothing, even when repeated, and is labelled simulated', async () => {
    const ruleId = await publish('Dry run', branching());
    const task = await newTask('Dry high', 'HIGH');
    const before = await snapshot();
    const input = { kind: 'RECORD' as const, taskId: task.id };
    const scenarioTime = new Date(nowMs).toISOString();
    const a = await simulation.simulate(owner, ruleId, { source: 'ACTIVE', input, scenarioTime });
    const b = await simulation.simulate(owner, ruleId, { ...a.replay, source: 'ACTIVE' } as never); // retry/replay
    const after = await snapshot();
    expect(after).toEqual(before);
    expect([a.simulated, a.sideEffects, a.outcome]).toEqual([true, 'NONE', 'WOULD_SUCCEED']);
    expect(a.label).toMatch(/Simulated/);
    expect(a.branches).toEqual([{ nodeId: 'isHigh', port: 'true' }]);
    const pay = a.steps.find((s) => s.nodeId === 'pay')!;
    expect(pay.pricing).toMatchObject({
      kind: 'CHARGEABLE',
      amountMinor: PRICE,
      fundsRefusal: null,
    });
    expect(a.cost.chargeable).toEqual([{ currency: expect.any(String), amountMinor: PRICE }]);
    expect(a.steps.find((s) => s.nodeId === 'note')?.input).toEqual({
      content: `paid for ${task.taskKey}`,
    });
    expect(b.fingerprint).toBe(a.fingerprint); // replayable
    // A member who cannot see billing gets the kind of charge, not the amount
    const m = await simulation.simulate(manager, ruleId, {
      source: 'ACTIVE',
      input: { kind: 'SAMPLE', task: { priority: 'HIGH' } },
    });
    expect(m.steps.find((s) => s.nodeId === 'pay')?.pricing).toEqual({
      kind: 'CHARGEABLE',
      fundsRefusal: null,
    });
    expect(m.cost.chargeable).toEqual([]);
    expect(await snapshot()).toEqual(before);
  });

  it('an authorized simulation matches a fixed-input live sandbox run', async () => {
    const ruleId = await publish('Sim vs live', branching());
    for (const priority of ['HIGH', 'LOW']) {
      const task = await newTask(`Fixed ${priority}`, priority);
      const sim = await simulation.simulate(owner, ruleId, {
        source: 'ACTIVE',
        input: { kind: 'RECORD', taskId: task.id },
      });
      const live = (
        await studio.startManual(owner, ruleId, {
          taskId: task.id,
          idempotencyKey: `fixed-${priority}`,
        })
      ).runId;
      await drain();
      const r = await run(live);
      expect(r.status).toBe('SUCCEEDED');
      const ran = r.steps
        .filter((s) => s.status === 'SUCCEEDED')
        .map((s) => s.nodeId)
        .sort();
      const predicted = sim.steps
        .filter((s) => s.status === 'WOULD_RUN')
        .map((s) => s.nodeId)
        .sort();
      expect(ran).toEqual(predicted);
      const port = r.steps.find((s) => s.nodeId === 'isHigh')?.takenPort;
      expect(sim.branches).toEqual([{ nodeId: 'isHigh', port }]);
      const charged = await fx.prisma.walletHold.findMany({
        where: { workspaceId: ws, metadata: { path: ['runId'], equals: live } },
      });
      expect(charged.reduce((n, h) => n + h.committedMinor, 0)).toBe(
        priority === 'HIGH' ? PRICE : 0,
      );
      expect(sim.cost.chargeable.reduce((n, c) => n + c.amountMinor, 0)).toBe(
        priority === 'HIGH' ? PRICE : 0,
      );
    }
  });

  it('simulation of real records needs access; drafts need manage', async () => {
    const ruleId = await publish('Access', branching());
    const priv = await fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        projectId: fx.projPrivateId,
        taskNumber: ++seq,
        taskKey: `GV-${seq}`,
        title: 'Private',
        priority: 'HIGH',
        statusId: todoId,
        createdBy: fx.actors.privateCreator.id,
        ownerId: fx.actors.privateCreator.id,
      },
    });
    const employee = fx.actors.level4Employee.id;
    await expect(
      simulation.simulate(employee, ruleId, {
        source: 'DRAFT',
        input: { kind: 'SAMPLE', task: { priority: 'HIGH' } },
      }),
    ).rejects.toMatchObject({ status: 403 });
    const viaApi = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/automations/${ruleId}/simulate`,
      {
        source: 'ACTIVE',
        input: { kind: 'RECORD', taskId: priv.id },
      },
    );
    expect([403, 404]).toContain(viaApi.status);
  });

  // ------------------------------------------------------------------ templates

  it('built-in templates clone into a private draft; workspace templates stay in their workspace', async () => {
    const list = await templates.list(owner, ws, {});
    const keys = list.templates.map((t) => t.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'builtin.overdue_escalation',
        'builtin.approval_reminder',
        'builtin.low_balance_alert',
      ]),
    );
    const overdue = list.templates.find((t) => t.key === 'builtin.overdue_escalation')!;
    const cloned = await templates.clone(owner, ws, overdue.id, { name: 'My escalation' });
    const rule = await fx.prisma.automationRule.findUniqueOrThrow({ where: { id: cloned.ruleId } });
    expect([rule.status, rule.engine, rule.workspaceId, rule.createdById]).toEqual([
      'DRAFT',
      'STUDIO_V1',
      ws,
      owner,
    ]);
    // Publish revalidates every capability against the destination
    const check = await studio.checkPublish(owner, cloned.ruleId);
    expect(check.valid).toBe(true);

    // Save a workflow naming a member: the id becomes a placeholder and never leaves the workspace
    const named = await publish(
      'Named',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('m', 'notifications.action.send_message', {
            channels: ['IN_APP'],
            memberIds: [manager],
            title: 'Hi',
            message: 'Hello',
          }),
        ],
        [edge('t', 'm')],
      ),
    );
    const saved = await templates.saveFromRule(owner, named, {
      name: 'Ping a person',
      category: 'tasks',
    });
    expect(saved.placeholders.map((p) => p.key)).toEqual(['m.memberIds']);
    const stored = await fx.prisma.automationTemplate.findUniqueOrThrow({
      where: { id: saved.id },
    });
    expect(JSON.stringify(stored.definition)).not.toContain(manager);
    await expect(templates.get(owner, other, saved.id)).rejects.toMatchObject({ status: 404 });
    expect((await templates.list(owner, other, {})).templates.map((t) => t.id)).not.toContain(
      saved.id,
    );
    // Placeholder values are checked against the destination workspace
    const foreign = fx.actors.orgBOwner.id;
    await expect(
      templates.clone(owner, ws, saved.id, { values: { 'm.memberIds': [foreign] } }),
    ).rejects.toMatchObject({ status: 400 });
    const ok = await templates.clone(owner, ws, saved.id, { values: { 'm.memberIds': [manager] } });
    const draft = await fx.prisma.automationRule.findUniqueOrThrow({ where: { id: ok.ruleId } });
    expect(JSON.stringify(draft.draftDefinition)).toContain(manager);
    // The workspace can hide global templates
    await setWs({ settings: { templatesEnabled: false } });
    expect(
      (await templates.list(owner, ws, {})).templates.every((t) => t.scope === 'WORKSPACE'),
    ).toBe(true);
    await setWs({ settings: {} });
  });

  // ------------------------------------------------------------------ analytics, links, RBAC, windows

  it('history answers who ran it, which branch, what failed and what was billed; money only for billing.view', async () => {
    const ruleId = await publish('History', branching());
    const task = await newTask('History high', 'HIGH');
    const runId = (
      await studio.startManual(owner, ruleId, { taskId: task.id, idempotencyKey: 'hist' })
    ).runId;
    await drain();
    const h = await analytics.history(owner, ws, { ruleId, ...WIN });
    const row = h.runs.find((r) => r.id === runId)!;
    expect(row.ranAs).toEqual({ userId: owner, name: expect.any(String) });
    expect(row.status).toBe('SUCCEEDED');
    expect(row.billing.charges).toEqual([
      { currency: expect.any(String), spentMinor: PRICE, pendingMinor: 0, refundedMinor: 0 },
    ]);
    expect(row.billing.transactions?.[0]).toMatchObject({
      direction: 'DEBIT',
      amountMinor: PRICE,
      link: expect.stringMatching(/^\/billing\?transaction=/),
    });
    const detail = await runtime.getRun(owner, runId);
    expect(detail.steps.find((s) => s.nodeId === 'isHigh')?.takenPort).toBe('true');
    expect(detail.steps.find((s) => s.nodeId === 'pay')?.transactions).toHaveLength(1);
    expect(detail.steps.find((s) => s.nodeId === 'pay')?.durationMs).toEqual(expect.any(Number));

    // A manager without billing.view: same history, no charges, no ledger links
    const canBill = await fx.app
      .get(AuthorizationService)
      .can(manager, PermissionKey.BILLING_VIEW, { workspaceId: ws });
    expect(canBill).toBe(false);
    const hm = await analytics.history(manager, ws, { ruleId, ...WIN });
    const mrow = hm.runs.find((r) => r.id === runId)!;
    expect(mrow.billing).toEqual({ status: mrow.billing.status });
    expect(hm.restricted).toEqual(['charges', 'transactions']);
    const mm = await analytics.metrics(manager, ws, WIN);
    expect(mm).not.toHaveProperty('spend');
    expect(mm.restricted).toContain('spend');
    const md = await runtime.getRun(manager, runId);
    expect(md.steps.every((s) => s.transactions.length === 0 && s.billing.receipt === null)).toBe(
      true,
    );
    // Direct API: another workspace's member cannot read this workspace's history or reconciliation
    const res = await fx.call(
      fx.actors.orgBOwner.token,
      'get',
      `/workspaces/${ws}/automations/history`,
    );
    expect(res.status).toBe(403);
    const rec = await fx.call(
      fx.actors.multiWsUser.token,
      'get',
      `/workspaces/${ws}/automations/reconciliation`,
    );
    expect(rec.status).toBe(403);
    // No margin, provider cost or secrets in workspace payloads
    const own = await analytics.metrics(owner, ws, WIN);
    const view = await governance.workspaceView(owner, ws);
    for (const body of [own, view, h])
      expect(JSON.stringify(body)).not.toMatch(/margin|providerCost|secret/i);
  });

  it('dashboard totals reconcile to the ledger, including pending holds and refunds', async () => {
    const ruleId = await publish('Reconcile', branching());
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const t = await newTask(`Rec ${i}`, 'HIGH');
      ids.push(
        (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: `rec-${i}` }))
          .runId,
      );
    }
    await drain();
    const holds = await fx.prisma.walletHold.findMany({
      where: { workspaceId: ws, metadata: { path: ['ruleId'], equals: ruleId } },
    });
    expect(holds.every((h) => h.status === 'COMMITTED')).toBe(true);
    await wallet.refund(holds[0].reference, 15, 'goodwill-1', 'Partial goodwill refund');
    // A pending hold (reserved, not settled)
    await wallet.reserve(
      ws,
      {
        reference: `pending:${ruleId}`,
        quote: {
          kind: 'CHARGEABLE',
          meterKey: METER,
          quantity: 1,
          unitPriceMinor: PRICE,
          unitSize: 1,
          amountMinor: PRICE,
          currency: holds[0].currency,
          priceVersion: null,
        },
        scope: 'AUTOMATION',
        expiresAt: new Date(Date.now() + 86_400_000),
        metadata: { ruleId },
      },
      new Date(),
    );
    const q = { ruleId, from: '2026-12-01', to: '2027-12-31', tz: 'UTC' };
    const m = (await analytics.metrics(owner, ws, q)) as unknown as {
      spend: { totals: Array<{ spent: number; refunded: number; pending: number }> };
    };
    const total = m.spend.totals[0];
    expect([total.spent, total.refunded, total.pending]).toEqual([3 * PRICE - 15, 15, PRICE]);
    const r = await analytics.reconciliation(owner, ws, {
      from: '2026-12-01',
      to: '2027-12-31',
      tz: 'UTC',
    });
    const c = r.currencies.find((x) => x.currency === holds[0].currency)!;
    expect(c.matches).toBe(true);
    expect(c.dashboardSpentMinor).toBe(c.ledgerNetMinor);
    expect(r.matches).toBe(true);
    await wallet.release(`pending:${ruleId}`);
  });

  it('regional date windows bucket by the requested time zone', async () => {
    const ruleId = await publish('Windows', branching());
    const t = await newTask('Window', 'LOW');
    const runId = (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: 'win' }))
      .runId;
    await drain();
    // 18:45 UTC on Jan 1 is 00:15 on Jan 2 in India
    await fx.prisma
      .$executeRaw`UPDATE "automation_runs" SET "created_at" = '2027-01-01T18:45:00'::timestamp WHERE "id" = ${runId}`;
    const ist = await analytics.metrics(owner, ws, {
      ruleId,
      from: '2027-01-02',
      to: '2027-01-02',
      tz: 'Asia/Kolkata',
    });
    const utcDay = await analytics.metrics(owner, ws, {
      ruleId,
      from: '2027-01-02',
      to: '2027-01-02',
      tz: 'UTC',
    });
    expect((ist.performance as { runs: number }).runs).toBe(1);
    expect(ist.daily).toEqual([expect.objectContaining({ day: '2027-01-02', runs: 1 })]);
    expect((utcDay.performance as { runs: number }).runs).toBe(0);
    const prev = await analytics.metrics(owner, ws, {
      ruleId,
      from: '2027-01-01',
      to: '2027-01-01',
      tz: 'UTC',
    });
    expect(prev.daily).toEqual([expect.objectContaining({ day: '2027-01-01', runs: 1 })]);
    await expect(analytics.metrics(owner, ws, { tz: 'Mars/Olympus' })).rejects.toMatchObject({
      status: 400,
    });
  });

  // ------------------------------------------------------------------ controls

  it('an emergency pause stops the worker with work queued; only the pauser can lift it', async () => {
    const ruleId = await publish('Pause', branching());
    const t = await newTask('Queued', 'HIGH');
    const runId = (
      await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: 'pause-1' })
    ).runId;
    // The run was created and its first step queued before the pause
    await setWs({ executionPaused: true, executionPausedReason: 'month end' });
    const calls = providerCalls.length;
    await drain();
    let r = await run(runId);
    expect(r.status).toBe('RUNNING');
    expect(r.steps.filter((s) => s.status === 'READY').length).toBeGreaterThan(0);
    expect(providerCalls.length).toBe(calls);
    await expect(
      studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: 'pause-2' }),
    ).rejects.toMatchObject({ status: 409 });
    await setWs({ executionPaused: false });
    await drain();
    r = await run(runId);
    expect(r.status).toBe('SUCCEEDED');

    // Platform pause: a workspace admin cannot lift it; the worker stops for every workspace
    await setPlatform(ws, { executionPaused: true, executionPausedReason: 'abuse review' });
    await expect(setWs({ executionPaused: false })).rejects.toMatchObject({ status: 403 });
    const view = await governance.workspaceView(owner, ws);
    expect(view.executionPause).toMatchObject({ paused: true, by: 'PLATFORM', canLift: false });
    await setPlatform(ws, { executionPaused: false });
    const audit = await fx.prisma.auditLog.findMany({
      where: {
        workspaceId: ws,
        action: { in: ['automation.controls_updated', 'automation.platform_controls_updated'] },
      },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.length).toBeGreaterThanOrEqual(4);
    const last = audit[audit.length - 1];
    expect(JSON.parse(last.previousValues || '{}')).toMatchObject({
      executionPaused: true,
      executionPausedBy: 'PLATFORM',
    });
    expect(JSON.parse(last.newValues || '{}')).toMatchObject({ executionPaused: false });
    expect(last.userId).toBe(owner);
  });

  it('a spending pause holds paid steps but free work continues; budgets and run limits stop spend', async () => {
    const ruleId = await publish('Budget', branching());
    await fundTo(1000);
    // Platform-wide spending pause: the paid step waits, the wallet is unchanged
    await setPlatform(null, { spendPaused: true, spendPausedReason: 'provider incident' });
    const t1 = await newTask('Spend paused', 'HIGH');
    const before = await wallet.available(ws);
    const r1 = (await studio.startManual(owner, ruleId, { taskId: t1.id, idempotencyKey: 'sp-1' }))
      .runId;
    await drain();
    let r = await run(r1);
    expect(r.status).toBe('PAUSED');
    expect(r.steps.find((s) => s.nodeId === 'pay')).toMatchObject({
      status: 'HELD',
      heldReason: 'SPEND_PAUSED',
    });
    expect(await wallet.available(ws)).toBe(before);
    // Free work in another run is unaffected
    const t2 = await newTask('Free', 'LOW');
    const r2 = (await studio.startManual(owner, ruleId, { taskId: t2.id, idempotencyKey: 'sp-2' }))
      .runId;
    await drain();
    expect((await run(r2)).status).toBe('SUCCEEDED');
    await setPlatform(null, { spendPaused: false });

    // Per-workflow budget: exactly one paid step per month
    await setWs({ spending: { ruleBudgets: { [ruleId]: PRICE }, warnAtPercents: [] } });
    const spent: string[] = [];
    for (const k of ['b-1', 'b-2']) {
      const t = await newTask(k, 'HIGH');
      spent.push(
        (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: k })).runId,
      );
    }
    await drain();
    // Either run may reserve first: exactly one pays, the other waits on the workflow budget
    const both = await Promise.all(spent.map(run));
    expect(both.map((x) => x.status).sort()).toEqual(['PAUSED', 'SUCCEEDED']);
    r = both.find((x) => x.status === 'PAUSED')!;
    expect(r.steps.find((s) => s.nodeId === 'pay')).toMatchObject({
      status: 'HELD',
      heldReason: 'RULE_BUDGET_EXCEEDED',
    });
    // The workspace default low-balance behaviour applies when the node sets none
    await setWs({ settings: { lowBalanceBehavior: 'BLOCK' } });
    const t3 = await newTask('b-3', 'HIGH');
    const r3 = (await studio.startManual(owner, ruleId, { taskId: t3.id, idempotencyKey: 'b-3' }))
      .runId;
    await drain();
    r = await run(r3);
    expect([r.status, r.failureCode]).toEqual(['FAILED', 'RULE_BUDGET_EXCEEDED']);
    await setWs({ settings: {}, spending: { ruleBudgets: {} } });

    // Max per run: a run with two paid steps may spend one price
    const two = await publish(
      'Two paid',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('p1', PAID, { to: 'a' }),
          node('p2', PAID, { to: 'b' }),
        ],
        [edge('t', 'p1'), edge('p1', 'p2')],
      ),
    );
    await setWs({ spending: { maxPerRunMinor: PRICE } });
    const t4 = await newTask('per-run', 'LOW');
    const r4 = (await studio.startManual(owner, two, { taskId: t4.id, idempotencyKey: 'pr' }))
      .runId;
    await drain();
    r = await run(r4);
    expect(r.steps.find((s) => s.nodeId === 'p1')?.status).toBe('SUCCEEDED');
    expect(r.steps.find((s) => s.nodeId === 'p2')).toMatchObject({
      status: 'HELD',
      heldReason: 'RUN_LIMIT_EXCEEDED',
    });
    await setWs({ spending: { maxPerRunMinor: null } });
    const blocked = await analytics.metrics(owner, ws, {
      from: '2026-12-01',
      to: '2027-12-31',
      tz: 'UTC',
    });
    expect((blocked.blocked as { runs: number }).runs).toBeGreaterThanOrEqual(3);
  });

  it('cost alerts fire once per threshold and month', async () => {
    const ruleId = await publish('Alerts', branching());
    const used = (await wallet.getSpendSummary(ws, 'AUTOMATION')).monthlyUsedMinor;
    await setWs({ spending: { monthlyBudgetMinor: used + 4 * PRICE, warnAtPercents: [10] } });
    const count = () =>
      fx.prisma.outboxEvent.count({
        where: {
          workspaceId: ws,
          eventType: 'billing.alert',
          payload: { contains: 'Automation spend reached' },
        },
      });
    const before = await count();
    for (const k of ['al-1', 'al-2', 'al-3']) {
      const t = await newTask(k, 'HIGH');
      await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: k });
    }
    await drain();
    expect((await count()) - before).toBe(1);
    await setWs({ spending: { monthlyBudgetMinor: null, warnAtPercents: [] } });
  });

  it('platform policy and quotas apply at publish and again at run time; access lists gate building', async () => {
    const ruleId = await publish(
      'Comment only',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('c', 'tasks.action.add_comment', { content: 'x' }),
        ],
        [edge('t', 'c')],
      ),
    );
    // Entitlement/policy change after publish: the step fails at run time with the policy code
    await setPlatform(ws, { settings: { blockedCapabilities: ['tasks.action.add_comment'] } });
    const t = await newTask('Policy', 'LOW');
    const runId = (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: 'pol' }))
      .runId;
    await drain();
    expect((await run(runId)).failureCode).toBe('CAPABILITY_BLOCKED_BY_POLICY');
    const draft = await studio.createStudioRule(owner, ws, {
      name: 'Blocked',
      definition: def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('c', 'tasks.action.add_comment', { content: 'x' }),
        ],
        [edge('t', 'c')],
      ),
    });
    await expect(
      studio.publish(owner, draft.ruleId, { expectedRevision: 1 }),
    ).rejects.toMatchObject({ status: 400 });
    await setPlatform(ws, { settings: {} });

    // Messages per day: the quota is counted from steps that already dispatched today
    await setWs({ settings: { messageStepsPerDay: 0 } });
    const msg = await publish(
      'Quota',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('m', 'notifications.action.send_message', {
            channels: ['IN_APP'],
            memberIds: [owner],
            title: 'Q',
            message: 'Q',
          }),
        ],
        [edge('t', 'm')],
      ),
    );
    const tq = await newTask('Quota', 'LOW');
    const rq = (await studio.startManual(owner, msg, { taskId: tq.id, idempotencyKey: 'q' })).runId;
    await drain();
    expect((await run(rq)).failureCode).toBe('MESSAGE_QUOTA_EXCEEDED');
    // Channel policy is checked when publishing
    await setWs({ settings: { allowedChannels: ['IN_APP'] } });
    const wa = await studio.createStudioRule(owner, ws, {
      name: 'Email',
      definition: def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('m', 'notifications.action.send_message', {
            channels: ['EMAIL'],
            memberIds: [owner],
            title: 'E',
            message: 'E',
          }),
        ],
        [edge('t', 'm')],
      ),
    });
    await expect(studio.publish(owner, wa.ruleId, { expectedRevision: 1 })).rejects.toMatchObject({
      response: expect.objectContaining({
        fieldIssues: expect.arrayContaining([
          expect.objectContaining({ code: 'CHANNEL_BLOCKED_BY_POLICY' }),
        ]),
      }),
    });

    // Builder access: only the owner may create; privilege removal applies on the next call
    await setWs({
      settings: { builderAccess: { userIds: [owner] }, publishAccess: { userIds: [owner] } },
    });
    await expect(
      studio.createStudioRule(manager, ws, { name: 'Not allowed' }),
    ).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'AUTOMATION_BUILD_NOT_ALLOWED' }),
    });
    await expect(
      templates.clone(manager, ws, (await templates.list(owner, ws, {})).templates[0].id, {}),
    ).rejects.toMatchObject({ status: 403 });
    await setWs({ settings: {} });
  });

  it('retention deletes old finished runs but never open billing', async () => {
    const ruleId = await publish('Retention', branching());
    const ids: string[] = [];
    for (const k of ['old-done', 'old-open']) {
      const t = await newTask(k, 'LOW');
      ids.push(
        (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: k })).runId,
      );
    }
    await drain();
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await fx.prisma
      .$executeRaw`UPDATE "automation_runs" SET "finished_at" = ${old}::timestamp WHERE "id" = ANY(${ids})`;
    await fx.prisma.automationRun.update({
      where: { id: ids[1] },
      data: { billingStatus: 'REVIEW' },
    });
    await setPlatform(null, { settings: { runRetentionDays: 30 } });
    await expect(setPlatform(ws, { settings: { runRetentionDays: 10 } })).rejects.toMatchObject({
      status: 400,
    });
    const deleted = await governance.applyRetention(new Date());
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(await fx.prisma.automationRun.findUnique({ where: { id: ids[0] } })).toBeNull();
    expect(await fx.prisma.automationRun.findUnique({ where: { id: ids[1] } })).not.toBeNull();
    const h = await analytics.history(owner, ws, { tz: 'UTC' });
    expect(h.retentionCutoff).toBeInstanceOf(Date);
    await setPlatform(null, { settings: {} });
  });

  it('platform queue and finance views report central records; workspace controls conflict on stale revisions', async () => {
    const q = await governance.queue();
    expect(q.runs).toEqual(expect.objectContaining({ SUCCEEDED: expect.any(Number) }));
    const f = await governance.finance(new Date('2026-12-01'), new Date('2027-12-31'));
    expect(f.currencies[0]).toMatchObject({
      providerCostRecorded: false,
      providerCostMinor: null,
      marginMinor: null,
    });
    await expect(
      governance.updateWorkspace(owner, ws, { expectedRevision: 0, settings: {} } as never),
    ).rejects.toMatchObject({ status: 409 });
  });
});
