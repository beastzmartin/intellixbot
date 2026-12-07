import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import {
  approvalJoinFixture,
  badReferenceFixture,
  branchOutputMisuseFixture,
  callerFixture,
  cycleFixture,
  FixtureDefinition,
  gDef,
  gEdge,
  gNode,
  linearFixture,
  paidParallelFixture,
  unsatisfiableJoinFixture,
} from '../fixtures/automation-graph.fixtures';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../src/modules/automations/foundation/capability-registry';
import {
  AutomationExecutorRegistry,
  StepFailure,
} from '../../src/modules/automations/runtime/runtime.types';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { CentralWalletService } from '../../src/modules/saas/core/central-wallet.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

/**
 * Automation Studio Part 4 on PostgreSQL: advanced graphs through the API the web builder uses — publish, history,
 * compare, rollback while an older version waits, duplicate wait release, validation contract (invalid references,
 * cycles, joins, recursion, depth, inputs), permission loss, stale drafts, parallel cost bounds and budgets.
 * Own *_test database (truncated by the fixture); sandbox paid capability only, test funds only.
 *
 * TEST_DATABASE_URL=<…/task_management_automation_rt_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-advanced-builder-postgres.e2e-spec.ts
 */
jest.setTimeout(240000);

const PAID = 'test.action.sandbox_adv';
const paidCapability: CapabilityDescriptor = {
  kind: 'ACTION',
  key: PAID,
  version: 1,
  title: 'Sandbox paid message',
  description: 'Sandbox paid provider for tests.',
  ownerModule: 'test',
  inputs: [{ name: 'to', type: 'string', label: 'To', required: true }],
  outputs: [{ name: 'messageId', type: 'string', label: 'Message' }],
  ports: ['fallback'],
  requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
  billing: { mode: 'PER_USE', meterKey: 'sandbox_adv', chargeabilityPolicyRef: 'test.sandbox.adv' },
  implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
};

describe('Automation Studio advanced builder (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let runtime: AutomationRuntimeService;
  let ws: string;
  let ownerTok: string;
  let owner: string;
  let listId: string;
  let todoId: string;
  let seq = 9100;
  const sent: string[] = [];

  const call = (
    token: string,
    method: 'get' | 'post' | 'put' | 'delete',
    route: string,
    body?: object,
  ) => fx.call(token, method, route, body);
  const ok = async (
    token: string,
    method: 'get' | 'post' | 'put' | 'delete',
    route: string,
    body?: object,
  ) => {
    const r = await call(token, method, route, body);
    if (r.status >= 400)
      throw new Error(`${method} ${route} -> ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
  };
  const codesOf = (r: {
    body: { error?: { code?: string; fieldIssues?: Array<{ code: string }> } };
  }) => (r.body.error?.fieldIssues || []).map((i) => i.code);
  const create = async (name: string, definition: FixtureDefinition, token = ownerTok) =>
    ok(token, 'post', `/workspaces/${ws}/automations/studio`, { name, definition });
  const publish = async (ruleId: string, token = ownerTok) => {
    const d = await ok(token, 'get', `/automations/${ruleId}/definition`);
    return ok(token, 'post', `/automations/${ruleId}/publish`, {
      expectedRevision: d.draft.revision,
    });
  };
  const saveDraft = async (ruleId: string, definition: FixtureDefinition, token = ownerTok) => {
    const d = await ok(token, 'get', `/automations/${ruleId}/definition`);
    return ok(token, 'put', `/automations/${ruleId}/draft`, {
      definition,
      expectedRevision: d.draft.revision,
    });
  };
  const createPublished = async (name: string, definition: FixtureDefinition) => {
    const c = await create(name, definition);
    return { ruleId: c.ruleId as string, ...(await publish(c.ruleId)) };
  };
  const newTask = (title: string, priority = 'LOW') =>
    fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `ADV-${seq}`,
        title,
        priority,
        statusId: todoId,
        createdBy: owner,
        ownerId: owner,
      },
    });
  const drain = async (rounds = 15) => {
    for (let i = 0; i < rounds; i++) {
      const [a, b] = await Promise.all([runtime.tick('adv-A'), runtime.tick('adv-B')]);
      if (a.executed + b.executed + a.woken + b.woken + a.timedOut + b.timedOut === 0) return;
    }
  };
  const run = (id: string) =>
    fx.prisma.automationRun.findUniqueOrThrow({
      where: { id },
      include: { steps: { include: { attempts: true } } },
    });
  const approvalEvent = (taskId: string, eventId: string) => ({
    eventId,
    eventType: 'approval.approved',
    eventVersion: 1,
    occurredAt: new Date(Date.now() + 5).toISOString(),
    workspaceId: ws,
    resourceType: 'approval',
    resourceId: `req-${taskId}`,
    resourceVersion: 1,
    data: { taskId, approvalRequestId: `req-${taskId}` },
  });
  const setRole = async (userId: string, roleId: string) => {
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId } },
      data: { roleId },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, userId, false);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    runtime = fx.app.get(AutomationRuntimeService);
    ws = fx.wsA1Id;
    ownerTok = fx.actors.orgAOwner.token;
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
      await prisma.taskList.create({
        data: { workspaceId: ws, name: 'Advanced', createdBy: owner },
      })
    ).id;
    for (const w of [ws, fx.wsA2Id]) {
      await prisma.workspaceSubscription.updateMany({
        where: { workspaceId: w },
        data: {
          overrides: JSON.stringify({
            grant: ['automation', 'tasks', 'projects'],
            limits: { automations_max: 200, automation_runs: 100000 },
          }),
        },
      });
      fx.app.get(EntitlementsService).invalidate(w);
    }
    // Billing permissions follow the workspace module list (AUTO-RT-006): enable billing for the owner's views
    const row = await prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
      select: { enabledModules: true },
    });
    const mods = JSON.parse(row.enabledModules || 'null') as string[] | null;
    if (mods && !mods.includes('billing'))
      await prisma.workspace.update({
        where: { id: ws },
        data: { enabledModules: JSON.stringify([...mods, 'billing']) },
      });
    const settings = await prisma.workspaceSettings.findUnique({ where: { workspaceId: ws } });
    const smods = JSON.parse(settings?.enabledModules || 'null') as string[] | null;
    if (smods && !smods.includes('billing'))
      await prisma.workspaceSettings.update({
        where: { workspaceId: ws },
        data: { enabledModules: JSON.stringify([...smods, 'billing']) },
      });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, owner, false);

    // Sandbox paid capability: sends nowhere, records the operation key
    const registry = fx.app.get(AutomationCapabilityRegistry);
    registry.register(paidCapability);
    registry.registerChargeabilityPolicy({
      ref: 'test.sandbox.adv',
      meterKey: 'sandbox_adv',
      verified: true,
      quoteOwner: 'central-wallet',
      chargeOwner: 'central-wallet',
      receiptMeaning: 'wallet_holds row',
    });
    fx.app.get(AutomationExecutorRegistry).register(PAID, 1, {
      idempotentRetry: true,
      execute: async (ctx) => {
        sent.push(ctx.operationKey);
        return {
          output: { messageId: `m-${sent.length}` },
          providerOperationId: `m-${sent.length}`,
        };
      },
    });
    await fx.app.get(WalletsService).credit(ws, {
      kind: 'CASH',
      amountMinor: 1000,
      category: 'ADJUSTMENT',
      reason: 'test funds',
      reference: `p4:${ws}`,
    });
    // A step that always fails definitively (no provider, no money)
    registry.register({
      ...paidCapability,
      key: 'test.action.always_fails',
      title: 'Always fails',
      inputs: [],
      ports: [],
      billing: { mode: 'NONE' },
    });
    fx.app.get(AutomationExecutorRegistry).register('test.action.always_fails', 1, {
      idempotentRetry: true,
      execute: async () => {
        throw new StepFailure('TEST_FAILURE', 'Fails on purpose', false);
      },
    });
    const currency = (await prisma.wallet.findFirstOrThrow({ where: { workspaceId: ws } }))
      .currency;
    await prisma.usageRate.upsert({
      where: { metric: 'sandbox_adv' },
      create: { metric: 'sandbox_adv', amountMinor: 10, unitSize: 1, currency, isActive: true },
      update: { amountMinor: 10, unitSize: 1, currency, isActive: true },
    });
    // A read-only custom role (no built-in role reads without managing)
    const reader = await prisma.role.create({
      data: {
        workspaceId: ws,
        name: 'Automation reader',
        key: 'automation_reader_p4',
        scope: 'WORKSPACE',
        createdBy: owner,
      },
    });
    for (const key of ['automation.read', 'task.read']) {
      const perm = await prisma.permission.findFirstOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: reader.id, permissionId: perm.id } });
    }
    await setRole(fx.actors.level4Employee.id, reader.id);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('publishes v1, runs it to an approval wait, publishes v2, rolls back while v1 waits, and continues once on v1', async () => {
    const v1 = await createPublished('Approval graph', approvalJoinFixture('v1'));
    expect(v1.version).toBe(1);
    const task = await newTask('Approval journey');
    const started = await ok(ownerTok, 'post', `/automations/${v1.ruleId}/runs`, {
      taskId: task.id,
    });
    await drain();
    let r = await run(started.runId);
    const step = (id: string) => r.steps.find((s) => s.nodeId === id)!;
    expect(r.versionId).toBe(v1.versionId);
    expect(r.status).toBe('WAITING');
    expect([step('raise').status, step('note').status, step('other').status]).toEqual([
      'SUCCEEDED',
      'SUCCEEDED',
      'SKIPPED',
    ]);
    expect(step('approval').status).toBe('WAITING');

    // v2 while v1 waits
    await saveDraft(v1.ruleId, approvalJoinFixture('v2'));
    const v2 = await publish(v1.ruleId);
    expect(v2.version).toBe(2);
    const cmp = await ok(ownerTok, 'get', `/automations/${v1.ruleId}/versions/compare?from=1&to=2`);
    expect(cmp.semanticChange).toBe(true);
    expect(cmp.nodes.changed.map((c: { id: string }) => c.id).sort()).toEqual([
      'done',
      'escalate',
      'note',
      'other',
    ]);
    expect(
      (await ok(ownerTok, 'get', `/automations/${v1.ruleId}/versions/compare?from=2&to=draft`))
        .semanticChange,
    ).toBe(false);

    // Roll back to v1: a new version 3 with v1's semantics; history is kept
    const rb = await ok(ownerTok, 'post', `/automations/${v1.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
      note: 'v2 posts the wrong text',
    });
    expect([rb.version, rb.restoredFromVersion]).toEqual([3, 1]);
    const stale = await call(ownerTok, 'post', `/automations/${v1.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
    });
    expect([stale.status, stale.body.error.code]).toEqual([409, 'AUTOMATION_VERSION_CONFLICT']);
    const history = await ok(ownerTok, 'get', `/automations/${v1.ruleId}/versions`);
    expect(
      history.items.map(
        (i: { version: number; isActive: boolean; restoredFromVersion: number | null }) => [
          i.version,
          i.isActive,
          i.restoredFromVersion,
        ],
      ),
    ).toEqual([
      [3, true, 1],
      [2, false, null],
      [1, false, null],
    ]);
    expect(history.items[0].semanticHash).toBe(history.items[2].semanticHash);
    expect(history.items[0].changeNote).toBe('v2 posts the wrong text');
    expect(history.items[2].runs).toEqual({ total: 1, open: 1 });
    expect(history.draft.differsFromActive).toBe(false);
    const audit = await fx.prisma.auditLog.findFirst({
      where: { resourceId: v1.ruleId, action: 'automation.rolled_back' },
    });
    expect(audit).toBeTruthy();

    // Release the wait twice (same delivery replayed concurrently, then a second distinct approval event)
    await Promise.all([
      runtime.onDomainEvent(approvalEvent(task.id, `appr-1-${task.id}`)),
      runtime.onDomainEvent(approvalEvent(task.id, `appr-1-${task.id}`)),
    ]);
    await runtime.onDomainEvent(approvalEvent(task.id, `appr-2-${task.id}`));
    await drain();
    r = await run(started.runId);
    expect(r.versionId).toBe(v1.versionId);
    expect(r.status).toBe('SUCCEEDED');
    expect(step('approval').satisfiedByEventId).toBe(`appr-1-${task.id}`);
    expect(step('done').status).toBe('SUCCEEDED');
    expect(step('done').attempts).toHaveLength(1);
    expect(step('escalate').status).toBe('SKIPPED');
    const comments = (await fx.prisma.taskComment.findMany({ where: { taskId: task.id } })).map(
      (c) => c.content,
    );
    expect(comments.filter((c) => c.includes('approved'))).toEqual([
      '🤖 **Automation**: v1: approved',
    ]);
    expect(comments.some((c) => c.includes('v2:'))).toBe(false);

    // New runs use the rolled-back version 3
    const t2 = await newTask('After rollback');
    const second = await ok(ownerTok, 'post', `/automations/${v1.ruleId}/runs`, { taskId: t2.id });
    expect((await run(second.runId)).versionId).toBe(rb.versionId);
  });

  it('returns the validation contract for invalid graphs, keeping the draft', async () => {
    const holder = await create('Contract', linearFixture());
    const check = async (def: FixtureDefinition) =>
      ok(ownerTok, 'post', `/automations/${holder.ruleId}/publish-check`, { definition: def });
    const errs = (c: { issues: Array<{ code: string; severity: string; path: string }> }) =>
      c.issues.filter((i) => i.severity === 'ERROR');
    expect((await check(linearFixture())).valid).toBe(true);
    const bad = await check(badReferenceFixture());
    expect(errs(bad).map((i) => [i.code, i.path])).toEqual(
      expect.arrayContaining([
        ['EDGE_TO_UNKNOWN', 'edges[3].to'],
        ['EDGE_PORT_INVALID', 'edges[4].port'],
      ]),
    );
    expect(errs(await check(cycleFixture())).map((i) => i.code)).toContain('GRAPH_CYCLE');
    expect(
      errs(await check(unsatisfiableJoinFixture())).map((i) => [i.code, i.path]),
    ).toContainEqual(['JOIN_ALL_UNSATISFIABLE', 'nodes[8].runtime.join']);
    expect(errs(await check(branchOutputMisuseFixture())).map((i) => [i.code, i.path])).toEqual([
      ['VARIABLE_NOT_ON_ALL_PATHS', 'nodes[8].config.content'],
    ]);
    // A cyclic draft saves (drafts may be unfinished) but cannot publish; the draft is kept with mapped issues
    await saveDraft(holder.ruleId, cycleFixture());
    const d = await ok(ownerTok, 'get', `/automations/${holder.ruleId}/definition`);
    const pub = await call(ownerTok, 'post', `/automations/${holder.ruleId}/publish`, {
      expectedRevision: d.draft.revision,
    });
    expect(pub.status).toBe(400);
    expect(codesOf(pub)).toContain('GRAPH_CYCLE');
    const after = await ok(ownerTok, 'get', `/automations/${holder.ruleId}/definition`);
    expect(after.draft.definition.edges).toHaveLength(cycleFixture().edges.length);
    expect(after.activeVersion).toBe(0);
  });

  it('pins sub-workflow versions and rejects recursion, excessive depth, missing inputs and foreign rules', async () => {
    const leaf = await createPublished(
      'Leaf',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode('c', 'tasks.action.add_comment', { content: 'leaf' }),
        ],
        [gEdge('trigger', 'c')],
      ),
    );
    const l1 = await createPublished('Level 1', callerFixture(leaf.ruleId, 1));
    const l2 = await createPublished('Level 2', callerFixture(l1.ruleId, 1));
    const l3 = await createPublished('Level 3', callerFixture(l2.ruleId, 1));
    const tooDeep = await create('Level 4', callerFixture(l3.ruleId, 1));
    const r4 = await call(ownerTok, 'post', `/automations/${tooDeep.ruleId}/publish`, {
      expectedRevision: 1,
    });
    expect([r4.status, codesOf(r4)]).toEqual([400, ['SUBWORKFLOW_TOO_DEEP']]);

    // Leaf v2 calls Level 1 v1, which calls Leaf: a loop through pinned versions
    await saveDraft(leaf.ruleId, callerFixture(l1.ruleId, 1));
    const loop = await call(ownerTok, 'post', `/automations/${leaf.ruleId}/publish`, {
      expectedRevision: 2,
    });
    expect([loop.status, codesOf(loop)]).toEqual([400, ['SUBWORKFLOW_RECURSION']]);

    // A webhook-started workflow has no task to hand to a child that runs for a task
    const hook = gDef(
      [
        gNode('trigger', 'automations.trigger.webhook', {}),
        gNode(
          'call',
          'flow.subworkflow',
          { ruleId: leaf.ruleId, version: 1 },
          { runtime: { timeoutSeconds: 60 } },
        ),
      ],
      [gEdge('trigger', 'call')],
    );
    const h = await create('Hook caller', hook);
    const hr = await call(ownerTok, 'post', `/automations/${h.ruleId}/publish`, {
      expectedRevision: 1,
    });
    expect(codesOf(hr)).toContain('SUBWORKFLOW_INPUT_MISMATCH');

    // A rule of another workspace cannot be pinned
    const foreign = await ok(ownerTok, 'post', `/workspaces/${fx.wsA2Id}/automations/studio`, {
      name: 'Other workspace',
      definition: gDef(
        [
          gNode('trigger', 'automations.trigger.manual', {}),
          gNode('c', 'tasks.action.add_comment', { content: 'x' }),
        ],
        [gEdge('trigger', 'c')],
      ),
    });
    await ok(ownerTok, 'post', `/automations/${foreign.ruleId}/publish`, { expectedRevision: 1 });
    const pinned = await create('Pins foreign', callerFixture(foreign.ruleId, 1));
    const pr = await call(ownerTok, 'post', `/automations/${pinned.ruleId}/publish`, {
      expectedRevision: 1,
    });
    expect(codesOf(pr)).toContain('SUBWORKFLOW_VERSION_MISSING');
  });

  it('limits history, compare, checks and rollback by permission and workspace, read fresh', async () => {
    const v = await createPublished('Guarded history', linearFixture());
    await saveDraft(v.ruleId, approvalJoinFixture());
    await publish(v.ruleId);
    const reader = fx.actors.level4Employee.token;
    expect((await call(reader, 'get', `/automations/${v.ruleId}/versions`)).status).toBe(200);
    expect(
      (await call(reader, 'get', `/automations/${v.ruleId}/versions/compare?from=1&to=2`)).status,
    ).toBe(200);
    expect((await call(reader, 'get', `/automations/${v.ruleId}/versions/1`)).status).toBe(200);
    for (const [tok, label] of [
      [reader, 'reader'],
      [fx.actors.guestEmpty.token, 'guest'],
      [fx.actors.orgBOwner.token, 'other tenant'],
    ] as const) {
      const res = await Promise.all([
        call(tok, 'post', `/automations/${v.ruleId}/rollback`, {
          version: 1,
          expectedActiveVersion: 2,
        }),
        call(tok, 'post', `/automations/${v.ruleId}/publish-check`, {}),
      ]);
      expect([label, res.map((x) => x.status)]).toEqual([label, [403, 403]]);
    }
    expect(
      (await call(fx.actors.orgBOwner.token, 'get', `/automations/${v.ruleId}/versions`)).status,
    ).toBe(403);

    // Permission loss between opening the history and rolling back applies immediately
    const admin = fx.actors.wsAdmin;
    const prev = (
      await fx.prisma.workspaceMembership.findUniqueOrThrow({
        where: { workspaceId_userId: { workspaceId: ws, userId: admin.id } },
      })
    ).roleId;
    const member = await fx.prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE' },
    });
    await setRole(admin.id, member.id);
    expect(
      (
        await call(admin.token, 'post', `/automations/${v.ruleId}/rollback`, {
          version: 1,
          expectedActiveVersion: 2,
        })
      ).status,
    ).toBe(403);
    await setRole(admin.id, prev);
    const back = await call(admin.token, 'post', `/automations/${v.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
    });
    expect([back.status, back.body.data?.version]).toEqual([200, 3]);
  });

  it('protects unpublished drafts and concurrent editors around rollback', async () => {
    const v = await createPublished('Draft guard', linearFixture());
    await saveDraft(v.ruleId, approvalJoinFixture());
    await publish(v.ruleId);
    const opened = await ok(ownerTok, 'get', `/automations/${v.ruleId}/definition`);
    // Unpublished edit on top of v2
    const edited = approvalJoinFixture('edited');
    await ok(ownerTok, 'put', `/automations/${v.ruleId}/draft`, {
      definition: edited,
      expectedRevision: opened.draft.revision,
    });
    const refused = await call(ownerTok, 'post', `/automations/${v.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
    });
    expect([refused.status, refused.body.error.code]).toEqual([
      409,
      'AUTOMATION_DRAFT_UNPUBLISHED',
    ]);
    const done = await ok(ownerTok, 'post', `/automations/${v.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
      discardDraft: true,
    });
    expect(done.version).toBe(3);
    // A second editor still on the old revision cannot overwrite the restored draft silently
    const late = await call(ownerTok, 'put', `/automations/${v.ruleId}/draft`, {
      definition: edited,
      expectedRevision: opened.draft.revision + 1,
    });
    expect([late.status, late.body.error.code]).toEqual([409, 'AUTOMATION_DRAFT_CONFLICT']);
    const now = await ok(ownerTok, 'get', `/automations/${v.ruleId}/definition`);
    expect(now.draft.definition.nodes.map((n: { id: string }) => n.id)).toEqual(
      linearFixture().nodes.map((n) => n.id),
    );
    // Layout-only edits keep the semantic hash
    const moved = linearFixture();
    moved.nodes.forEach((n, i) =>
      Object.assign(n, { x: 500 - i * 40, y: i * 90, name: `Step ${i}` }),
    );
    const saved = await ok(ownerTok, 'put', `/automations/${v.ruleId}/draft`, {
      definition: moved,
      expectedRevision: now.draft.revision,
    });
    const cmp = await ok(
      ownerTok,
      'get',
      `/automations/${v.ruleId}/versions/compare?from=3&to=draft`,
    );
    expect([cmp.semanticChange, cmp.layoutOnly]).toEqual([false, true]);
    expect(saved.draft.definition.nodes[0]).toMatchObject({ x: 500, y: 0, name: 'Step 0' });
  });

  it('bounds parallel and conditional paid steps, and neither publish nor rollback bypasses a lower budget', async () => {
    const wallet = fx.app.get(CentralWalletService);
    const est = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: paidParallelFixture(PAID),
    });
    expect(est.range).toMatchObject({ minMinor: 10, maxMinor: 40, exact: false, unknownSteps: [] });
    expect(est.range.conditionalPaidSteps.sort()).toEqual(['alt', 'p1', 'p2']);
    const reach = Object.fromEntries(
      est.steps.map((s: { nodeId: string; reach: string }) => [s.nodeId, s.reach]),
    );
    expect(reach).toMatchObject({
      first: 'ALWAYS',
      branch: 'ALWAYS',
      p1: 'CONDITIONAL',
      p2: 'CONDITIONAL',
      alt: 'CONDITIONAL',
    });
    // Readers without billing.view get no amounts
    const hidden = await ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${ws}/automations/estimate`,
      { definition: paidParallelFixture(PAID) },
    );
    expect(hidden.range).toBeNull();

    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: 100 }, owner);
    const v = await createPublished('Paid parallel', paidParallelFixture(PAID));
    expect(v.version).toBe(1);
    // v2: only the always-reached paid step
    const single = paidParallelFixture(PAID);
    single.nodes = single.nodes.filter((n) => ['trigger', 'first'].includes(n.id));
    single.edges = single.edges.filter((e) => e.from === 'trigger');
    await saveDraft(v.ruleId, single);
    expect((await publish(v.ruleId)).version).toBe(2);

    // Budget lowered below the worst case of v1 (4 × 10): rolling back to v1 is refused, v2 stays live
    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: 30 }, owner);
    const rb = await call(ownerTok, 'post', `/automations/${v.ruleId}/rollback`, {
      version: 1,
      expectedActiveVersion: 2,
    });
    expect([rb.status, codesOf(rb)]).toEqual([400, ['ESTIMATE_EXCEEDS_BUDGET']]);
    expect(
      (await fx.prisma.automationRule.findUniqueOrThrow({ where: { id: v.ruleId } })).activeVersion,
    ).toBe(2);
    expect(
      await fx.prisma.auditLog.count({
        where: { resourceId: v.ruleId, action: 'automation.rollback_rejected' },
      }),
    ).toBe(1);
    const check = await ok(ownerTok, 'post', `/automations/${v.ruleId}/publish-check`, {
      definition: paidParallelFixture(PAID),
    });
    expect(check.valid).toBe(false);
    expect(check.cost).toMatchObject({ minMinor: 10, maxMinor: 40 });
    // Publishing a fresh draft with the same parallel graph is refused the same way
    await saveDraft(v.ruleId, paidParallelFixture(PAID));
    const pub = await call(ownerTok, 'post', `/automations/${v.ruleId}/publish`, {
      expectedRevision: (await ok(ownerTok, 'get', `/automations/${v.ruleId}/definition`)).draft
        .revision,
    });
    expect(codesOf(pub)).toEqual(['ESTIMATE_EXCEEDS_BUDGET']);

    // The live limit is rechecked when a step runs: v2 (worst case 10) runs; spending paused holds it, nothing charged
    const t = await newTask('Paid run');
    await wallet.setControl(ws, 'AUTOMATION', { paused: true, pausedReason: 'test' }, owner);
    const before = sent.length;
    const started = await ok(ownerTok, 'post', `/automations/${v.ruleId}/runs`, { taskId: t.id });
    await drain();
    const r = await run(started.runId);
    expect([r.status, r.pausedReason, sent.length - before]).toEqual(['PAUSED', 'SPEND_PAUSED', 0]);
    await wallet.setControl(ws, 'AUTOMATION', { paused: false, pausedReason: null }, owner);
    await ok(ownerTok, 'post', `/automation-runs/${started.runId}/resume`, {});
    await drain();
    const done = await run(started.runId);
    expect([done.status, sent.length - before]).toEqual(['SUCCEEDED', 1]);
    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: null }, owner);
  });
  it('makes join behaviour explicit when a parallel branch fails', async () => {
    const graph = (policy: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT') =>
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode('ok', 'tasks.action.update_priority', { priority: 'HIGH' }),
          gNode('bad', 'test.action.always_fails', {}, { runtime: { maxAttempts: 1 } }),
          gNode('any', 'tasks.action.add_comment', { content: 'any join' }),
          gNode(
            'all',
            'tasks.action.add_comment',
            { content: 'all join' },
            { runtime: { join: 'ALL' } },
          ),
        ],
        [
          gEdge('trigger', 'ok'),
          gEdge('trigger', 'bad'),
          gEdge('ok', 'any'),
          gEdge('bad', 'any'),
          gEdge('ok', 'all'),
          gEdge('bad', 'all'),
        ],
        policy,
      );
    const states = async (policy: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT') => {
      const v = await createPublished(`Join ${policy}`, graph(policy));
      const t = await newTask(`Join ${policy}`);
      const started = await ok(ownerTok, 'post', `/automations/${v.ruleId}/runs`, { taskId: t.id });
      await drain();
      const r = await run(started.runId);
      return [r.status, Object.fromEntries(r.steps.map((s) => [s.nodeId, s.status]))];
    };
    // Independent branches: ANY runs on the surviving input, ALL is skipped, the run reports the failure
    expect(await states('CONTINUE_INDEPENDENT')).toEqual([
      'FAILED',
      { trigger: 'SUCCEEDED', ok: 'SUCCEEDED', bad: 'FAILED', any: 'SUCCEEDED', all: 'SKIPPED' },
    ]);
    // Stop on failure: nothing after the failure runs; open joins are cancelled
    const [status, steps] = await states('STOP_ON_FAILURE');
    expect(status).toBe('FAILED');
    expect((steps as Record<string, string>).bad).toBe('FAILED');
    expect(['CANCELLED', 'SKIPPED']).toContain((steps as Record<string, string>).all);
    expect((steps as Record<string, string>).any).not.toBe('SUCCEEDED');
  });

  it('handles skipped branches at ANY/ALL joins and cascades cancellation across waiting joins and sub-workflows', async () => {
    // Parallel paths where path A runs (LOW priority) and path B is skipped by a false condition:
    // ANY join runs once; ALL join (over non-exclusive parallel conditions) is SKIPPED.
    const skipGraph = gDef(
      [
        gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
        gNode('cYes', 'core.condition.expression', {
          expression: {
            op: 'AND',
            items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }],
          },
        }),
        gNode('cNo', 'core.condition.expression', {
          expression: {
            op: 'AND',
            items: [{ path: 'task.priority', operator: 'EQUALS', value: 'URGENT' }],
          },
        }),
        gNode('left', 'tasks.action.add_comment', { content: 'left ran' }),
        gNode('right', 'tasks.action.add_comment', { content: 'right ran' }),
        gNode('anyJoin', 'tasks.action.add_comment', { content: 'any after skip' }),
        gNode(
          'allJoin',
          'tasks.action.add_comment',
          { content: 'all after skip' },
          { runtime: { join: 'ALL' } },
        ),
      ],
      [
        gEdge('trigger', 'cYes'),
        gEdge('trigger', 'cNo'),
        gEdge('cYes', 'left', 'true'),
        gEdge('cNo', 'right', 'true'),
        gEdge('left', 'anyJoin'),
        gEdge('right', 'anyJoin'),
        gEdge('left', 'allJoin'),
        gEdge('right', 'allJoin'),
      ],
    );
    const publishedSkip = await createPublished('Skipped join semantics', skipGraph);
    const skipTask = await newTask('Skip join task', 'LOW');
    const skipStarted = await ok(ownerTok, 'post', `/automations/${publishedSkip.ruleId}/runs`, {
      taskId: skipTask.id,
    });
    await drain();
    const skipRun = await run(skipStarted.runId);
    const skipMap = Object.fromEntries(skipRun.steps.map((s) => [s.nodeId, s.status]));
    expect(skipRun.status).toBe('SUCCEEDED');
    expect(skipMap).toMatchObject({
      left: 'SUCCEEDED',
      right: 'SKIPPED',
      anyJoin: 'SUCCEEDED',
      allJoin: 'SKIPPED',
    });

    // Sub-workflow waiting on approval: cancelling parent run cancels parent join + cascades to child run
    const waitingChild = await createPublished(
      'Waiting child',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode('wait', 'flow.wait_for_approval', {}, { runtime: { timeoutSeconds: 3600 } }),
          gNode('after', 'tasks.action.add_comment', { content: 'child approved' }),
        ],
        [gEdge('trigger', 'wait'), gEdge('wait', 'after')],
      ),
    );
    const parentCaller = await createPublished(
      'Parent cancel cascade',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode(
            'sub',
            'flow.subworkflow',
            { ruleId: waitingChild.ruleId, version: 1 },
            { runtime: { timeoutSeconds: 3600 } },
          ),
          gNode('side', 'tasks.action.add_comment', { content: 'parallel note' }),
          gNode(
            'joinAfter',
            'tasks.action.add_comment',
            { content: 'joined' },
            { runtime: { join: 'ALL' } },
          ),
        ],
        [
          gEdge('trigger', 'sub'),
          gEdge('trigger', 'side'),
          gEdge('sub', 'joinAfter'),
          gEdge('side', 'joinAfter'),
        ],
      ),
    );
    const cancelTask = await newTask('Cancel cascade task', 'LOW');
    const parentStarted = await ok(ownerTok, 'post', `/automations/${parentCaller.ruleId}/runs`, {
      taskId: cancelTask.id,
    });
    await drain();
    const waitingParent = await run(parentStarted.runId);
    expect(waitingParent.status).toBe('WAITING');
    const subStep = waitingParent.steps.find((s) => s.nodeId === 'sub')!;
    const childRun = await fx.prisma.automationRun.findFirstOrThrow({
      where: { parentStepId: subStep.id },
    });

    await ok(ownerTok, 'post', `/automation-runs/${parentStarted.runId}/cancel`, {});
    const cancelledParent = await run(parentStarted.runId);
    const cancelledChild = await run(childRun.id);
    expect(cancelledParent.status).toBe('CANCELLED');
    expect(cancelledChild.status).toBe('CANCELLED');
    expect(
      ['CANCELLED', 'SKIPPED'].includes(
        cancelledParent.steps.find((s) => s.nodeId === 'joinAfter')?.status ?? 'SKIPPED',
      ),
    ).toBe(true);
  });

  it('propagates sub-workflow failures (or routes failed port), rolls up pinned sub-workflow costs and reconciles wallet', async () => {
    const wallet = fx.app.get(CentralWalletService);
    const failingChild = await createPublished(
      'Failing child',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode('boom', 'test.action.always_fails', {}, { runtime: { maxAttempts: 1 } }),
        ],
        [gEdge('trigger', 'boom')],
      ),
    );

    // Without a `failed` port on flow.subworkflow, parent step fails with SUBWORKFLOW_FAILED
    const unguardedParent = await createPublished(
      'Unguarded sub caller',
      callerFixture(failingChild.ruleId, 1),
    );
    const tFail = await newTask('Subworkflow fails');
    const sFail = await ok(ownerTok, 'post', `/automations/${unguardedParent.ruleId}/runs`, {
      taskId: tFail.id,
    });
    await drain();
    const rFail = await run(sFail.runId);
    expect(rFail.status).toBe('FAILED');
    expect(rFail.steps.find((s) => s.nodeId === 'call')?.failureCode).toBe('SUBWORKFLOW_FAILED');

    // With a `failed` port on flow.subworkflow, parent routes through `failed` to recovery
    const guardedParent = await createPublished(
      'Guarded sub caller',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode(
            'call',
            'flow.subworkflow',
            { ruleId: failingChild.ruleId, version: 1 },
            { runtime: { timeoutSeconds: 600 } },
          ),
          gNode('recover', 'tasks.action.add_comment', { content: 'subworkflow recovered' }),
        ],
        [gEdge('trigger', 'call'), gEdge('call', 'recover', 'failed')],
      ),
    );
    const tRec = await newTask('Subworkflow recovers');
    const sRec = await ok(ownerTok, 'post', `/automations/${guardedParent.ruleId}/runs`, {
      taskId: tRec.id,
    });
    await drain();
    const rRec = await run(sRec.runId);
    expect(rRec.status).toBe('SUCCEEDED');
    expect(rRec.steps.find((s) => s.nodeId === 'recover')?.status).toBe('SUCCEEDED');

    // Paid sub-workflow cost rolls up into parent estimate & budget enforcement, and spend summary reports live wallet
    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: 100 }, owner);
    const paidChild = await createPublished(
      'Paid child',
      gDef(
        [
          gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
          gNode('p1', PAID, { to: '+10000000011' }),
          gNode('p2', PAID, { to: '+10000000012' }),
        ],
        [gEdge('trigger', 'p1'), gEdge('trigger', 'p2')],
      ),
    );
    const parentDef = callerFixture(paidChild.ruleId, 1);
    const est = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: parentDef,
    });
    expect(est.range).toMatchObject({ minMinor: 20, maxMinor: 20, exact: true });
    expect(est.spend).toMatchObject({
      paused: false,
      monthlyBudgetMinor: 100,
      walletHeldMinor: 0,
    });
    expect(typeof est.spend.walletAvailableMinor).toBe('number');
    expect(est.spend.runAllowance?.limit).toBe(100000);

    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: 15 }, owner);
    const blockedSub = await create('Blocked paid sub caller', parentDef);
    const blockedPub = await call(ownerTok, 'post', `/automations/${blockedSub.ruleId}/publish`, {
      expectedRevision: 1,
    });
    expect([blockedPub.status, codesOf(blockedPub)]).toEqual([400, ['ESTIMATE_EXCEEDS_BUDGET']]);
    await wallet.setControl(ws, 'AUTOMATION', { monthlyBudgetMinor: null }, owner);

    // Reconcile isolated wallet funds — zero drift across holds and transactions
    expect(await wallet.reconcile(ws)).toEqual([]);
  });
});
