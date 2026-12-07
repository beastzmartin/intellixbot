import { cpus, totalmem, platform, release } from 'os';
import { writeFileSync } from 'fs';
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
import { AutomationGovernanceService } from '../../src/modules/automations/governance/automation-governance.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';

/**
 * Automation Studio Part 8 release suite on PostgreSQL 16: cross-client journeys over HTTP, workspace isolation of
 * every Part 5–8 surface, activation policy (P8-001), a delayed message after project removal, a closing-balance
 * statement, and measured resilience (duplicate burst, backlog drain with parallel workers, provider outage).
 * Paid work uses an in-process sandbox provider and adjustment-funded test wallets in this test DB only.
 *
 * RELEASE_EVIDENCE=<file.json> TEST_DATABASE_URL=<…/task_management_domainpack_test> \
 *   npx jest --config ./test/jest-e2e.json test/e2e/automation-release-postgres.e2e-spec.ts
 */
jest.setTimeout(600000);

const PAID = 'test.action.release_paid';
const FLAKY = 'test.action.release_flaky';
const METER = 'release_sandbox_units';
const POLICY = 'test.release.paid';
const PRICE = 25;

const descriptor = (
  key: string,
  billing: CapabilityDescriptor['billing'],
): CapabilityDescriptor => ({
  kind: 'ACTION',
  key,
  version: 1,
  title: `Sandbox ${key}`,
  description: 'Sandbox provider for the Part 8 release suite.',
  ownerModule: 'test',
  inputs: [{ name: 'to', type: 'string', label: 'To', required: true, allowVariables: true }],
  outputs: [{ name: 'messageId', type: 'string', label: 'Message' }],
  ports: ['fallback'],
  requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
  billing,
  implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
});

describe('Automation Studio Part 8 — release journeys, finance statement and resilience (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let studio: AutomationStudioService;
  let wallet: CentralWalletService;
  let wallets: WalletsService;
  let governance: AutomationGovernanceService;
  let clock: Clock;
  let nowMs = Date.now();
  let ws: string;
  let owner: string;
  let ownerToken: string;
  let listId: string;
  let todoId: string;
  let seq = 31000;
  const sent = new Map<string, number>();
  let outage = false;
  const evidence: Record<string, unknown> = {
    hardware: {
      platform: platform(),
      release: release(),
      cpus: cpus().length,
      cpuModel: cpus()[0]?.model,
      memoryGb: Math.round(totalmem() / 1e9),
    },
  };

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
  const api = (method: 'get' | 'post' | 'put', route: string, body?: object, token = ownerToken) =>
    fx.call(token, method, route, body);
  const drain = async (rounds = 20, workers = ['w-A', 'w-B']) => {
    for (let i = 0; i < rounds; i++) {
      const r = await Promise.all(workers.map((w) => runtime.tick(w)));
      if (r.every((x) => x.executed + x.woken + x.timedOut + x.recovered === 0)) return;
    }
  };
  const newTask = (title: string, priority = 'LOW', extra: Record<string, unknown> = {}) =>
    fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `RL-${seq}`,
        title,
        priority,
        statusId: todoId,
        createdBy: owner,
        ownerId: owner,
        ...extra,
      },
    });
  const publish = async (name: string, definition: Record<string, unknown>) => {
    const c = await studio.createStudioRule(owner, ws, { name, definition });
    await studio.publish(owner, c.ruleId, { expectedRevision: 1 });
    return c.ruleId;
  };
  const fundTo = async (target: number) => {
    const have = await wallet.available(ws);
    if (have < target)
      await wallets.credit(ws, {
        kind: 'CASH',
        amountMinor: target - have,
        category: 'ADJUSTMENT',
        reason: 'release test funds',
        reference: `rfund:${++seq}`,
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
            reason: 'release test funds',
            reference: `rdrain:${++seq}`,
          });
        left -= take;
      }
    }
  };
  const posted = async () =>
    (await fx.prisma.wallet.findMany({ where: { workspaceId: ws } })).reduce(
      (n, w) => n + w.balanceMinor,
      0,
    );
  const pct = (xs: number[], p: number) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] : null;
  };

  // The mobile editor's output for "task created, priority HIGH → comment" (mobileEditor.definitionFromForm)
  const mobileDefinition = () => ({
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes: [
      {
        id: 'trigger',
        kind: 'TRIGGER',
        capability: { key: 'automations.trigger.manual', version: 1 },
        config: { resourceType: 'TASK' },
      },
      {
        id: 'when',
        kind: 'CONDITION',
        capability: { key: 'core.condition.expression', version: 1 },
        config: {
          expression: {
            op: 'AND',
            items: [{ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' }],
          },
        },
      },
      {
        id: 'step1',
        kind: 'ACTION',
        capability: { key: 'tasks.action.add_comment', version: 1 },
        config: { content: 'From mobile' },
      },
    ],
    edges: [
      { id: 'trigger-when-next', from: 'trigger', to: 'when', port: 'next' },
      { id: 'when-step1-true', from: 'when', to: 'step1', port: 'true' },
    ],
    presentation: { builder: 'MOBILE' },
  });

  beforeAll(async () => {
    try {
      await setup();
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('RELEASE SETUP FAILED', e);
      throw e;
    }
  });

  const setup = async () => {
    fx = await createHierarchyRbacFixture();
    const app = fx.app;
    runtime = app.get(AutomationRuntimeService);
    studio = app.get(AutomationStudioService);
    wallet = app.get(CentralWalletService);
    wallets = app.get(WalletsService);
    governance = app.get(AutomationGovernanceService);
    clock = app.get(AUTOMATION_CLOCK) as Clock;
    clock.now = () => new Date(nowMs);
    ws = fx.wsA1Id;
    owner = fx.actors.orgAOwner.id;
    ownerToken = fx.actors.orgAOwner.token;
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
      await prisma.taskList.create({ data: { workspaceId: ws, name: 'Release', createdBy: owner } })
    ).id;
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects', 'billing'],
          limits: { automations_max: 1000, automation_runs: 1000000 },
        }),
      },
    });
    app.get(EntitlementsService).invalidate(ws);
    for (const m of ['workspace', 'workspaceSettings'] as const) {
      const row = await (
        prisma[m] as unknown as {
          findUnique: (a: object) => Promise<{ enabledModules: string | null } | null>;
        }
      ).findUnique({
        where: m === 'workspace' ? { id: ws } : { workspaceId: ws },
      });
      const mods = JSON.parse(row?.enabledModules || 'null') as string[] | null;
      if (mods && !mods.includes('billing'))
        await (prisma[m] as unknown as { update: (a: object) => Promise<unknown> }).update({
          where: m === 'workspace' ? { id: ws } : { workspaceId: ws },
          data: { enabledModules: JSON.stringify([...mods, 'billing']) },
        });
    }
    app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);
    const registry = app.get(AutomationCapabilityRegistry);
    registry.register(
      descriptor(PAID, { mode: 'PER_USE', meterKey: METER, chargeabilityPolicyRef: POLICY }),
    );
    registry.register(descriptor(FLAKY, { mode: 'NONE' }));
    registry.registerChargeabilityPolicy({
      ref: POLICY,
      meterKey: METER,
      verified: true,
      quoteOwner: 'central-wallet',
      chargeOwner: 'central-wallet',
      receiptMeaning: 'wallet_holds row',
    });
    const executors = app.get(AutomationExecutorRegistry);
    const accept = (ctx: StepContext) => {
      sent.set(ctx.operationKey, (sent.get(ctx.operationKey) ?? 0) + 1);
      return {
        output: { messageId: `rm-${sent.size}` },
        providerOperationId: `rm-${ctx.operationKey}`,
      };
    };
    executors.register(PAID, 1, { idempotentRetry: true, execute: async (ctx) => accept(ctx) });
    executors.register(FLAKY, 1, {
      idempotentRetry: true,
      execute: async (ctx) => {
        if (outage) throw new StepFailure('PROVIDER_UNAVAILABLE', 'sandbox outage', true);
        return accept(ctx);
      },
    });
    const currency =
      (await prisma.wallet.findFirst({ where: { workspaceId: ws } }))?.currency ?? 'INR';
    await prisma.usageRate.upsert({
      where: { metric: METER },
      create: { metric: METER, amountMinor: PRICE, unitSize: 1, currency, isActive: true },
      update: { amountMinor: PRICE, unitSize: 1, currency, isActive: true },
    });
  };

  afterAll(async () => {
    if (process.env.RELEASE_EVIDENCE)
      writeFileSync(process.env.RELEASE_EVIDENCE, JSON.stringify(evidence, null, 2));
    await fx?.teardown();
  });

  // ------------------------------------------------------------------ A. journeys

  it('A1 web journey: create, preview, publish over HTTP; a real task event runs once; the timeline is readable', async () => {
    const definition = def(
      [
        node('t', 'tasks.trigger.task_created'),
        node('c', 'tasks.action.add_comment', { content: 'Welcome {{trigger.task.title}}' }),
      ],
      [edge('t', 'c')],
    );
    const created = await api('post', `/workspaces/${ws}/automations/studio`, {
      name: 'Web journey',
      definition,
    });
    expect(created.status).toBeLessThan(300);
    const ruleId = created.body.data.ruleId as string;
    const preview = await api('post', `/automations/${ruleId}/publish-check`, {});
    expect([preview.status < 300, preview.body.data.valid]).toEqual([true, true]);
    const sim = await api('post', `/automations/${ruleId}/simulate`, {
      input: { kind: 'SAMPLE', trigger: { 'task.title': 'Sample' } },
    });
    expect(sim.body.data.steps.find((s: { nodeId: string }) => s.nodeId === 'c').input).toEqual({
      content: 'Welcome Sample',
    });
    expect(
      (await api('post', `/automations/${ruleId}/publish`, { expectedRevision: 1 })).status,
    ).toBeLessThan(300);

    const res = await api('post', `/projects/${fx.projPublicId}/tasks`, {
      title: 'Real event task',
    });
    expect(res.status).toBeLessThan(300);
    const taskId = res.body.data.id as string;
    await drain();
    const runs = await fx.prisma.automationRun.findMany({ where: { ruleId } });
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    const comments = await fx.prisma.taskComment.findMany({
      where: { taskId, content: { contains: 'Welcome Real event task' } },
    });
    expect(comments).toHaveLength(1);
    // What the mobile run timeline reads
    const timeline = await api('get', `/automation-runs/${runs[0].id}`);
    expect(timeline.status).toBe(200);
    expect(timeline.body.data.ranAs.userId).toBe(owner);
    expect(
      timeline.body.data.steps
        .map((s: { nodeId: string; status: string }) => `${s.nodeId}:${s.status}`)
        .sort(),
    ).toEqual(['c:SUCCEEDED', 't:SUCCEEDED']);
  });

  it('A2 mobile journey: a mobile draft reopens on web, a stale save is refused, publish, one run despite a double tap', async () => {
    const created = await api('post', `/workspaces/${ws}/automations/studio`, {
      name: 'Mobile journey',
      definition: mobileDefinition(),
    });
    expect({ status: created.status, body: created.status < 300 ? 'ok' : created.body }).toEqual({
      status: 201,
      body: 'ok',
    });
    const ruleId = created.body.data.ruleId as string;
    // Web reopens the draft exactly as mobile wrote it
    const view = await api('get', `/automations/${ruleId}/definition`);
    expect(view.body.data.draft.definition).toEqual(mobileDefinition());
    // Web saves revision 1 -> 2; mobile then saves its stale revision 1 and is refused
    expect(
      (
        await api('put', `/automations/${ruleId}/draft`, {
          definition: mobileDefinition(),
          expectedRevision: 1,
          name: 'Mobile journey (web)',
        })
      ).status,
    ).toBe(200);
    const stale = await api('put', `/automations/${ruleId}/draft`, {
      definition: mobileDefinition(),
      expectedRevision: 1,
    });
    expect([stale.status, stale.body.code ?? stale.body.error?.code]).toEqual([
      409,
      'AUTOMATION_DRAFT_CONFLICT',
    ]);
    expect(
      (await api('post', `/automations/${ruleId}/publish`, { expectedRevision: 2 })).status,
    ).toBeLessThan(300);

    const task = await newTask('Double tap', 'HIGH');
    const body = { taskId: task.id, idempotencyKey: 'tap-1' };
    // Two taps in flight at once, then a retry after "reconnect"
    const [a, b] = await Promise.all([
      api('post', `/automations/${ruleId}/runs`, body),
      api('post', `/automations/${ruleId}/runs`, body),
    ]);
    const c = await api('post', `/automations/${ruleId}/runs`, body);
    const ids = new Set([a, b, c].map((r) => r.body.data.runId));
    expect(ids.size).toBe(1);
    await drain();
    expect(await fx.prisma.automationRun.count({ where: { ruleId } })).toBe(1);
    expect(
      await fx.prisma.taskComment.count({
        where: { taskId: task.id, content: { contains: 'From mobile' } },
      }),
    ).toBe(1);
  });

  it('A3 workspace B sees none of workspace A: rules, counts, timeline, recipients, financial references', async () => {
    const ruleId = await publish(
      'Private to A',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('p', PAID, { to: 'x' }),
        ],
        [edge('t', 'p')],
      ),
    );
    await fundTo(500);
    const task = await newTask('A only');
    const runId = (
      await studio.startManual(owner, ruleId, { taskId: task.id, idempotencyKey: 'iso' })
    ).runId;
    await drain();
    const step = (await fx.prisma.automationStepRun.findMany({ where: { runId } })).find(
      (s) => s.nodeId === 'p',
    )!;
    const b = fx.actors.orgBOwner.token;
    const forbidden = [
      `/automation-runs/${runId}`,
      `/automation-runs/${runId}/steps/${step.id}/deliveries`,
      `/automations/${ruleId}/definition`,
      `/automations/${ruleId}/versions`,
      `/workspaces/${ws}/automations/catalog`,
      `/workspaces/${ws}/automations/dashboard`,
      `/workspaces/${ws}/automations/history`,
      `/workspaces/${ws}/automations/analytics`,
      `/workspaces/${ws}/automations/reconciliation`,
      `/workspaces/${ws}/automations/controls`,
      `/workspaces/${ws}/automations/templates`,
      `/workspaces/${ws}/automation-runs`,
      `/workspaces/${ws}/billing/automation-spend`,
    ];
    for (const route of forbidden) {
      const r = await api('get', route, undefined, b);
      expect({ route, status: [403, 404].includes(r.status) }).toEqual({ route, status: true });
      expect(JSON.stringify(r.body)).not.toContain(step.holdReference ?? 'no-hold');
    }
    for (const [route, body] of [
      [`/automations/${ruleId}/simulate`, {}],
      [`/automations/${ruleId}/runs`, { idempotencyKey: 'b' }],
      [`/automations/${ruleId}/status`, { status: 'PAUSED' }],
      [`/automations/${ruleId}/owner`, { userId: fx.actors.orgBOwner.id }],
    ] as const) {
      const r = await api('post', route, body, b);
      expect({ route, status: [403, 404].includes(r.status) }).toEqual({ route, status: true });
    }
    // B's own lists never contain A's rule or run
    const own = await api('get', `/workspaces/${fx.wsB1Id}/automations/history`, undefined, b);
    expect(JSON.stringify(own.body)).not.toContain(runId);
  });

  it('A4 P8-001: re-activation applies the automation policy on both the Studio and the classic endpoint', async () => {
    const ruleId = await publish(
      'Reactivate',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('c', 'tasks.action.add_comment', { content: 'x' }),
        ],
        [edge('t', 'c')],
      ),
    );
    expect(
      (await api('post', `/automations/${ruleId}/status`, { status: 'PAUSED' })).status,
    ).toBeLessThan(300);
    const rev =
      (await fx.prisma.automationControl.findUnique({ where: { scopeKey: ws } }))?.revision ?? 0;
    await governance.updateWorkspace(owner, ws, {
      expectedRevision: rev,
      settings: { maxActiveRules: 0 },
    } as never);
    const studioActivate = await api('post', `/automations/${ruleId}/status`, { status: 'ACTIVE' });
    expect(studioActivate.status).toBe(400);
    const classicActivate = await api('post', `/automations/${ruleId}/activate`, {});
    expect(classicActivate.status).toBe(400);
    expect(
      (await fx.prisma.automationRule.findUniqueOrThrow({ where: { id: ruleId } })).status,
    ).toBe('PAUSED');
    await governance.updateWorkspace(owner, ws, {
      expectedRevision: rev + 1,
      settings: {},
    } as never);
    expect((await api('post', `/automations/${ruleId}/activate`, {})).status).toBe(200);
    const audit = await fx.prisma.auditLog.count({
      where: { resourceId: ruleId, action: 'automation.active' },
    });
    expect(audit).toBe(1); // the classic endpoint now records the Studio audit entry
  });

  it('A5 a person removed from a private project before a delayed message gets nothing', async () => {
    const manager = fx.actors.level2Manager.id;
    const task = await newTask('Private delayed', 'LOW', { projectId: fx.projPrivateId });
    const ruleId = await publish(
      'Delayed private',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('d', 'flow.delay', { seconds: 600 }),
          node('m', 'notifications.action.send_message', {
            channels: ['IN_APP'],
            memberIds: [manager],
            title: 'Heads up',
            message: 'Private task',
          }),
        ],
        [edge('t', 'd'), edge('d', 'm')],
      ),
    );
    const runId = (
      await studio.startManual(owner, ruleId, { taskId: task.id, idempotencyKey: 'delay' })
    ).runId;
    await drain();
    // During the delay the manager leaves the private project
    await fx.prisma.projectMember.deleteMany({
      where: { projectId: fx.projPrivateId, userId: manager },
    });
    await fx.prisma.project.updateMany({
      where: { id: fx.projPrivateId, ownerId: manager },
      data: { ownerId: owner },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, manager, false);
    nowMs += 700_000;
    await drain();
    const run = await fx.prisma.automationRun.findUniqueOrThrow({
      where: { id: runId },
      include: { steps: true },
    });
    expect(run.status).toBe('SUCCEEDED');
    const out = run.steps.find((s) => s.nodeId === 'm')!.output as { dispatched?: number };
    expect(out.dispatched ?? 0).toBe(0);
    expect(
      await fx.prisma.notification.count({
        where: { recipientUserId: manager, resourceId: task.id },
      }),
    ).toBe(0);
  });

  // ------------------------------------------------------------------ B. finance statement

  it('B1 two simultaneous equal-price runs with funds for one: exactly one charge; the other is held', async () => {
    const ruleId = await publish(
      'One of two',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('p', PAID, { to: 'x' }),
        ],
        [edge('t', 'p')],
      ),
    );
    await fundTo(PRICE);
    const ids: string[] = [];
    for (const k of ['race-1', 'race-2']) {
      const t = await newTask(k);
      ids.push(
        (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: k })).runId,
      );
    }
    await drain(10, ['r1', 'r2', 'r3', 'r4']);
    const runs = await fx.prisma.automationRun.findMany({
      where: { id: { in: ids } },
      include: { steps: true },
    });
    expect(runs.map((r) => r.status).sort()).toEqual(['PAUSED', 'SUCCEEDED']);
    const held = runs.find((r) => r.status === 'PAUSED')!.steps.find((s) => s.nodeId === 'p')!;
    expect(held.heldReason).toBe('INSUFFICIENT_FUNDS');
    const holds = await fx.prisma.walletHold.findMany({
      where: { workspaceId: ws, metadata: { path: ['ruleId'], equals: ruleId } },
    });
    expect(holds.map((h) => [h.status, h.committedMinor])).toEqual([['COMMITTED', PRICE]]);
    expect(await wallet.available(ws)).toBe(0);
    // Balance recovery and repeated resume: one more charge, not two
    await fundTo(PRICE * 3);
    const pausedId = runs.find((r) => r.status === 'PAUSED')!.id;
    await runtime.resumeRun(owner, pausedId);
    await expect(runtime.resumeRun(owner, pausedId)).rejects.toMatchObject({ status: 409 });
    await drain();
    expect(
      (await fx.prisma.automationRun.findUniqueOrThrow({ where: { id: pausedId } })).status,
    ).toBe('SUCCEEDED');
    expect(
      await fx.prisma.walletHold.count({
        where: {
          workspaceId: ws,
          status: 'COMMITTED',
          metadata: { path: ['ruleId'], equals: ruleId },
        },
      }),
    ).toBe(2);
  });

  it('B2 opening/closing posted balance equals signed ledger movements; every charge matches a hold, a receipt and a run', async () => {
    await fundTo(1000);
    const opening = await posted();
    const since = new Date();
    const ruleId = await publish(
      'Statement',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('p', PAID, { to: 'x' }),
          node('f', FLAKY, { to: 'y' }),
        ],
        [edge('t', 'p'), edge('p', 'f')],
      ),
    );
    const runIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const t = await newTask(`stmt-${i}`);
      runIds.push(
        (await studio.startManual(owner, ruleId, { taskId: t.id, idempotencyKey: `stmt-${i}` }))
          .runId,
      );
    }
    await drain();
    const holds = await fx.prisma.walletHold.findMany({
      where: { workspaceId: ws, metadata: { path: ['ruleId'], equals: ruleId } },
    });
    // An eligible refund and an ineligible one (more than was committed)
    expect((await wallet.refund(holds[0].reference, 10, 'stmt-refund', 'Goodwill')).status).toBe(
      'REFUNDED',
    );
    expect(
      (await wallet.refund(holds[1].reference, PRICE + 1, 'stmt-over', 'Too much')).status,
    ).toBe('EXCEEDS_COMMITTED');
    // Duplicate settlement callbacks and a restart after settlement change nothing
    expect((await wallet.commit(holds[2].reference, 1)).status).toBe('DUPLICATE');
    await drain();
    const closing = await posted();
    const txs = await fx.prisma.walletTransaction.findMany({
      where: { workspaceId: ws, createdAt: { gte: since } },
    });
    const signed = txs.reduce(
      (n, t) => n + (t.direction === 'CREDIT' ? t.amountMinor : -t.amountMinor),
      0,
    );
    expect(closing - opening).toBe(signed);
    expect(signed).toBe(-(4 * PRICE) + 10);
    // Each committed hold <-> its ledger debit <-> the step receipt <-> the run
    const steps = await fx.prisma.automationStepRun.findMany({
      where: { runId: { in: runIds }, nodeId: 'p' },
    });
    for (const h of holds) {
      const debit = txs
        .filter((t) => t.reference.startsWith(`hold:${h.reference}:`) && t.direction === 'DEBIT')
        .reduce((n, t) => n + t.amountMinor, 0);
      expect(debit).toBe(h.committedMinor);
      const step = steps.find((s) => s.holdReference === h.reference)!;
      expect((step.receipt as { holdReference?: string }).holdReference).toBe(h.reference);
      expect(runIds).toContain(step.runId);
      expect((h.metadata as { runId?: string }).runId).toBe(step.runId);
    }
    const outstanding = await fx.prisma.walletHold.count({
      where: { workspaceId: ws, status: 'HELD' },
    });
    const issues = (await wallet.reconcile(ws)).filter((i) => i.kind !== 'STALE_HOLD');
    evidence.financeStatement = {
      opening,
      closing,
      signedMovements: signed,
      holds: holds.length,
      refunds: 10,
      outstandingHolds: outstanding,
      unexplained: issues.length,
    };
    expect(issues).toEqual([]);
  });

  // ------------------------------------------------------------------ C. resilience and performance

  it('C1 a burst of 50 deliveries of one event starts one run with one effect', async () => {
    const ruleId = await publish(
      'Burst',
      def(
        [node('t', 'tasks.trigger.task_created'), node('f', FLAKY, { to: 'burst' })],
        [edge('t', 'f')],
      ),
    );
    const task = await newTask('Burst task');
    const outbox = fx.app.get(OutboxService);
    const event = await outbox.recordEvent({
      eventType: 'task.created',
      workspaceId: ws,
      actorId: owner,
      resourceType: 'task',
      resourceId: task.id,
      data: { taskId: task.id },
    } as never);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 50 }, () => runtime.onDomainEvent(event)));
    await drain();
    const runs = await fx.prisma.automationRun.findMany({ where: { ruleId } });
    expect(runs).toHaveLength(1);
    const step = await fx.prisma.automationStepRun.findFirstOrThrow({
      where: { runId: runs[0].id, nodeId: 'f' },
    });
    expect(sent.get(step.operationKey)).toBe(1);
    evidence.burst = {
      deliveries: 50,
      runs: runs.length,
      effects: sent.get(step.operationKey),
      ms: Date.now() - t0,
    };
  });

  it('C2 backlog of 120 runs drains with 4 parallel workers; throughput, queue age and p95 recorded; no duplicate effects', async () => {
    const ruleId = await publish(
      'Backlog',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('f', FLAKY, { to: 'q' }),
          node('c', 'tasks.action.add_comment', { content: 'done' }),
        ],
        [edge('t', 'f'), edge('f', 'c')],
      ),
    );
    const task = await newTask('Backlog task');
    const N = 120;
    const queuedAt = Date.now();
    const ids: string[] = [];
    for (let i = 0; i < N; i++)
      ids.push(
        (await studio.startManual(owner, ruleId, { taskId: task.id, idempotencyKey: `bk-${i}` }))
          .runId,
      );
    const enqueueMs = Date.now() - queuedAt;
    const t0 = Date.now();
    let maxQueueAgeMs = 0;
    for (let round = 0; round < 200; round++) {
      const oldest = await fx.prisma.automationStepRun.findFirst({
        where: { runId: { in: ids }, status: 'READY' },
        orderBy: { dueAt: 'asc' },
      });
      if (oldest?.dueAt)
        maxQueueAgeMs = Math.max(maxQueueAgeMs, nowMs - oldest.dueAt.getTime() + (Date.now() - t0));
      const r = await Promise.all(
        ['p1', 'p2', 'p3', 'p4'].map((w) => runtime.tick(w, { maxSteps: 10 })),
      );
      if (r.every((x) => x.executed === 0)) break;
    }
    const drainMs = Date.now() - t0;
    const runs = await fx.prisma.automationRun.findMany({
      where: { id: { in: ids } },
      select: { status: true, createdAt: true, updatedAt: true },
    });
    expect(runs.every((r) => r.status === 'SUCCEEDED')).toBe(true);
    const latencies = runs.map((r) => r.updatedAt.getTime() - r.createdAt.getTime());
    const steps = await fx.prisma.automationStepRun.findMany({
      where: { runId: { in: ids }, nodeId: 'f' },
    });
    expect(steps.every((s) => sent.get(s.operationKey) === 1)).toBe(true);
    expect(
      await fx.prisma.taskComment.count({
        where: { taskId: task.id, content: { contains: 'done' } },
      }),
    ).toBe(N);
    evidence.backlog = {
      runs: N,
      workers: 4,
      stepsPerRun: 3,
      enqueueMs,
      drainMs,
      throughputRunsPerSec: Math.round((N / (drainMs / 1000)) * 10) / 10,
      maxQueueAgeMs,
      completionLatencyMs: {
        p50: pct(latencies, 50),
        p95: pct(latencies, 95),
        max: Math.max(...latencies),
      },
      duplicateEffects: steps.filter((s) => (sent.get(s.operationKey) ?? 0) > 1).length,
    };
  });

  it('C3 provider outage: retries back off, nothing is lost or doubled once it recovers; dead letters replay once; cancel and expired waits close cleanly', async () => {
    const ruleId = await publish(
      'Outage',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node('f', FLAKY, { to: 'o' }, { runtime: { maxAttempts: 2 } }),
        ],
        [edge('t', 'f')],
      ),
    );
    const task = await newTask('Outage task');
    outage = true;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(
        (await studio.startManual(owner, ruleId, { taskId: task.id, idempotencyKey: `out-${i}` }))
          .runId,
      );
    for (let i = 0; i < 6; i++) {
      await drain(3);
      nowMs += 400_000; // past every backoff
    }
    let runs = await fx.prisma.automationRun.findMany({
      where: { id: { in: ids } },
      include: { steps: true },
    });
    // Attempts exhausted during the outage: dead-lettered, not lost
    expect(runs.every((r) => r.status === 'FAILED')).toBe(true);
    outage = false;
    for (const r of runs) {
      const s = r.steps.find((x) => x.nodeId === 'f')!;
      await runtime.retryStep(owner, r.id, s.id);
      await expect(runtime.retryStep(owner, r.id, s.id)).rejects.toBeTruthy(); // second replay refused
    }
    await drain();
    runs = await fx.prisma.automationRun.findMany({
      where: { id: { in: ids } },
      include: { steps: true },
    });
    expect(runs.every((r) => r.status === 'SUCCEEDED')).toBe(true);
    expect(
      runs.every((r) => sent.get(r.steps.find((x) => x.nodeId === 'f')!.operationKey) === 1),
    ).toBe(true);

    // Cancellation of a waiting run and an expired wait
    const waitRule = await publish(
      'Wait',
      def(
        [
          node('t', 'automations.trigger.manual', { resourceType: 'TASK' }),
          node(
            'w',
            'flow.wait_for_event',
            { eventType: 'task.completed' },
            { runtime: { timeoutSeconds: 60 } },
          ),
          node('c', 'tasks.action.add_comment', { content: 'timed out' }),
        ],
        [edge('t', 'w'), edge('w', 'c', 'timeout')],
      ),
    );
    const w1 = (
      await studio.startManual(owner, waitRule, { taskId: task.id, idempotencyKey: 'w1' })
    ).runId;
    const w2 = (
      await studio.startManual(owner, waitRule, { taskId: task.id, idempotencyKey: 'w2' })
    ).runId;
    await drain();
    await runtime.cancelRun(owner, w1);
    nowMs += 120_000;
    await drain();
    expect((await fx.prisma.automationRun.findUniqueOrThrow({ where: { id: w1 } })).status).toBe(
      'CANCELLED',
    );
    expect((await fx.prisma.automationRun.findUniqueOrThrow({ where: { id: w2 } })).status).toBe(
      'SUCCEEDED',
    );
    expect(
      await fx.prisma.taskComment.count({
        where: { taskId: task.id, content: { contains: 'timed out' } },
      }),
    ).toBe(1);
  });

  it('C4 the server stayed healthy', () => {
    expect(fx.serverErrors).toEqual([]);
  });
});
