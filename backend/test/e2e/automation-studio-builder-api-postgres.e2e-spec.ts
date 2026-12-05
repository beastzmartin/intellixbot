import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AutomationRuntimeService } from '../../src/modules/automations/runtime/automation-runtime.service';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';

/**
 * Automation Studio Part 3 API on PostgreSQL: catalog, dashboard, lifecycle, publishing rechecks and estimates as
 * the web builder uses them. Own *_test database (truncated by the fixture).
 */
jest.setTimeout(180000);

describe('Automation Studio builder API (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let ws: string;
  let ownerTok: string;
  let statusDoneId: string;
  let listId: string;
  let seq = 8100;

  const ok = async (
    token: string,
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    route: string,
    body?: object,
  ) => {
    const r = await fx.call(token, method, route, body);
    if (r.status >= 400)
      throw new Error(`${method} ${route} -> ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.data;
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
  /** The journey's rule: overdue task (due date before now) changes status, optional priority condition, two actions. */
  const overdueDef = (statusId: string) => ({
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes: [
      node('trigger', 'tasks.trigger.task_status_changed', {}, { x: 0, y: 0 }),
      node(
        'when',
        'core.condition.expression',
        {
          expression: {
            op: 'AND',
            items: [
              { path: 'task.dueDate', operator: 'LT', value: { relative: 'now' } },
              { path: 'task.statusCategory', operator: 'NOT_EQUALS', value: 'DONE' },
              { path: 'task.priority', operator: 'IN', value: ['HIGH', 'URGENT', 'MEDIUM'] },
            ],
          },
        },
        { x: 0, y: 120 },
      ),
      node(
        'comment',
        'tasks.action.add_comment',
        { content: 'Overdue: {{trigger.task.title}} needs attention' },
        { x: 0, y: 240 },
      ),
      node('raise', 'tasks.action.update_priority', { priority: 'URGENT' }, { x: 0, y: 360 }),
    ],
    edges: [edge('trigger', 'when'), edge('when', 'comment', 'true'), edge('comment', 'raise')],
    presentation: { builder: 'WEB', viewport: { x: 0, y: 0, zoom: 1 } },
    _statusRef: statusId,
  });
  const clean = (d: Record<string, unknown>) => {
    const { _statusRef: _s, ...rest } = d;
    void _s;
    return rest;
  };

  const walletSnapshot = async () =>
    JSON.stringify(
      await Promise.all([
        fx.prisma.wallet.findMany({
          where: { workspaceId: ws },
          orderBy: { id: 'asc' },
          select: { balanceMinor: true },
        }),
        fx.prisma.walletTransaction.count(),
        fx.prisma.walletHold.count(),
        fx.prisma.usageRecord.count(),
        fx.prisma.automationRun.count(),
      ]),
    );

  /** First fixture actor whose live permissions in the workspace match. */
  const actorWith = async (want: Record<string, boolean>) => {
    const authz = fx.app.get(AuthorizationService);
    for (const a of Object.values(fx.actors)) {
      let match = true;
      for (const [perm, has] of Object.entries(want))
        match = match && (await authz.can(a.id, perm, { workspaceId: ws })) === has;
      if (match) return a;
    }
    throw new Error(`No fixture actor with ${JSON.stringify(want)}`);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    ws = fx.wsA1Id;
    ownerTok = fx.actors.orgAOwner.token;
    const { prisma } = fx;
    statusDoneId = (
      (await prisma.taskStatus.findFirst({ where: { workspaceId: ws, category: 'DONE' } })) ||
      (await prisma.taskStatus.create({
        data: { workspaceId: ws, name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 9 },
      }))
    ).id;
    if (
      !(await prisma.taskStatus.findFirst({ where: { workspaceId: ws, category: 'NOT_STARTED' } }))
    ) {
      await prisma.taskStatus.create({
        data: {
          workspaceId: ws,
          name: 'Open',
          category: 'NOT_STARTED',
          color: '#64748b',
          sortOrder: 1,
          isDefault: true,
        },
      });
    }
    listId = (
      await prisma.taskList.create({
        data: { workspaceId: ws, name: 'Builder', createdBy: fx.actors.orgAOwner.id },
      })
    ).id;
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects'],
          limits: { automations_max: 50 },
        }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(ws);
    await fx.app.get(WalletsService).credit(ws, {
      kind: 'CASH',
      amountMinor: 500,
      category: 'ADJUSTMENT',
      reason: 'test funds',
      reference: `p3:${ws}`,
    });
    // No built-in role can read automations without managing them; a viewer is a custom role
    const reader = await prisma.role.create({
      data: {
        workspaceId: ws,
        name: 'Automation reader',
        key: 'automation_reader',
        scope: 'WORKSPACE',
        createdBy: fx.actors.orgAOwner.id,
      },
    });
    for (const key of ['automation.read', 'task.read']) {
      const perm = await prisma.permission.findFirstOrThrow({ where: { key } });
      await prisma.rolePermission.create({ data: { roleId: reader.id, permissionId: perm.id } });
    }
    await prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: fx.actors.level4Employee.id } },
      data: { roleId: reader.id },
    });
    fx.app
      .get(AuthorizationService)
      .invalidatePermissionCache(ws, fx.actors.level4Employee.id, false);
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('runs the simple journey through the API with zero billable side effects until it executes', async () => {
    const before = await walletSnapshot();
    const created = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/studio`, {
      name: 'Overdue escalation',
      definition: clean(overdueDef(statusDoneId)),
    });
    // Reopen, reorder the two actions (raise priority first, then comment), save with the revision seen
    const reopened = await ok(ownerTok, 'get', `/automations/${created.ruleId}/definition`);
    expect(reopened.draft.revision).toBe(1);
    const reordered = {
      ...reopened.draft.definition,
      edges: [edge('trigger', 'when'), edge('when', 'raise', 'true'), edge('raise', 'comment')],
    };
    const saved = await ok(ownerTok, 'put', `/automations/${created.ruleId}/draft`, {
      definition: reordered,
      expectedRevision: 1,
    });
    expect(saved.draft.revision).toBe(2);
    const est = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: reordered,
    });
    expect(est.authorizesSpend).toBe(false);
    expect(est.steps.map((s: { classification: string }) => s.classification)).toEqual([
      'NONE',
      'RUN_METER',
      'RUN_METER',
    ]);
    const dup = await ok(ownerTok, 'post', `/automations/${created.ruleId}/duplicate`);
    expect(dup.status).toBe('DRAFT');
    expect(await walletSnapshot()).toBe(before); // draft, reopen, save, estimate and duplicate spend nothing

    const pub = await ok(ownerTok, 'post', `/automations/${created.ruleId}/publish`, {
      expectedRevision: 2,
    });
    expect(pub.version).toBe(1);
    expect(pub.warnings).toEqual([]);
    expect(await walletSnapshot()).toBe(before); // publishing spends nothing either

    // Observe: an overdue task changes status -> one run, comment + priority
    const task = await fx.prisma.task.create({
      data: {
        workspaceId: ws,
        taskListId: listId,
        taskNumber: ++seq,
        taskKey: `OV-${seq}`,
        title: 'Late invoice',
        priority: 'MEDIUM',
        dueDate: new Date(Date.now() - 86400000),
        statusId: (
          await fx.prisma.taskStatus.findFirstOrThrow({
            where: { workspaceId: ws, category: 'NOT_STARTED' },
          })
        ).id,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
      },
    });
    const runtime = fx.app.get(AutomationRuntimeService);
    await runtime.onDomainEvent({
      eventId: `ov-${task.id}`,
      eventType: 'task.status.changed',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      workspaceId: ws,
      resourceType: 'task',
      resourceId: task.id,
      resourceVersion: 2,
      data: { previousStatusId: 'x', newStatusId: task.statusId },
    });
    for (let i = 0; i < 6; i++) await runtime.tick('w-p3');
    const runs = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automation-runs?ruleId=${created.ruleId}`,
    );
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('SUCCEEDED');
    const after = await fx.prisma.task.findUniqueOrThrow({ where: { id: task.id } });
    expect(after.priority).toBe('URGENT');
    const comment = await fx.prisma.taskComment.findFirstOrThrow({ where: { taskId: task.id } });
    expect(comment.content).toContain('Overdue: Late invoice needs attention');

    // Both builders read the persisted version unchanged (layout included)
    const persisted = await ok(ownerTok, 'get', `/automations/${created.ruleId}/definition`);
    expect(persisted.published.source).toBe('STORED');
    expect(persisted.published.definition).toEqual(reordered);
  });

  it('keeps viewers, other tenants and downgraded editors from changing rules through the API', async () => {
    const created = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/studio`, {
      name: 'Guarded',
      definition: clean(overdueDef(statusDoneId)),
    });
    const viewer = fx.actors.guestEmpty.token;
    const employee = fx.actors.level4Employee.token;
    for (const [tok, label] of [
      [viewer, 'guest'],
      [employee, 'employee'],
      [fx.actors.orgBOwner.token, 'other tenant'],
    ] as const) {
      const results = await Promise.all([
        fx.call(tok, 'post', `/workspaces/${ws}/automations/studio`, { name: 'x' }),
        fx.call(tok, 'put', `/automations/${created.ruleId}/draft`, {
          definition: clean(overdueDef(statusDoneId)),
          expectedRevision: 1,
        }),
        fx.call(tok, 'post', `/automations/${created.ruleId}/publish`, { expectedRevision: 1 }),
        fx.call(tok, 'post', `/automations/${created.ruleId}/status`, { status: 'ACTIVE' }),
        fx.call(tok, 'post', `/automations/${created.ruleId}/duplicate`),
        fx.call(tok, 'delete', `/automations/${created.ruleId}`),
        fx.call(tok, 'post', `/automations/${created.ruleId}/activate`),
      ]);
      expect([label, results.map((r) => r.status)]).toEqual([label, Array(7).fill(403)]);
    }
    // Role downgrade between opening and publishing takes effect immediately
    const admin = fx.actors.wsAdmin;
    const mine = await ok(admin.token, 'post', `/workspaces/${ws}/automations/studio`, {
      name: 'Admin draft',
      definition: clean(overdueDef(statusDoneId)),
    });
    const memberRole = await fx.prisma.role.findFirstOrThrow({
      where: { key: 'MEMBER', scope: 'WORKSPACE' },
    });
    const prevRole = (
      await fx.prisma.workspaceMembership.findUniqueOrThrow({
        where: { workspaceId_userId: { workspaceId: ws, userId: admin.id } },
      })
    ).roleId;
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: admin.id } },
      data: { roleId: memberRole.id },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, admin.id, false);
    expect(
      (
        await fx.call(admin.token, 'post', `/automations/${mine.ruleId}/publish`, {
          expectedRevision: 1,
        })
      ).status,
    ).toBe(403);
    await fx.prisma.workspaceMembership.update({
      where: { workspaceId_userId: { workspaceId: ws, userId: admin.id } },
      data: { roleId: prevRole },
    });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, admin.id, false);
    expect(
      (
        await fx.call(admin.token, 'post', `/automations/${mine.ruleId}/publish`, {
          expectedRevision: 1,
        })
      ).status,
    ).toBe(200);
  });

  it('rejects conflicting edits and keeps the draft when publishing fails', async () => {
    const created = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/studio`, {
      name: 'Conflicts',
      definition: clean(overdueDef(statusDoneId)),
    });
    await ok(ownerTok, 'put', `/automations/${created.ruleId}/draft`, {
      definition: clean(overdueDef(statusDoneId)),
      expectedRevision: 1,
    });
    const stale = await fx.call(
      fx.actors.wsAdmin.token,
      'put',
      `/automations/${created.ruleId}/draft`,
      { definition: clean(overdueDef(statusDoneId)), expectedRevision: 1 },
    );
    expect([stale.status, stale.body.error.code]).toEqual([409, 'AUTOMATION_DRAFT_CONFLICT']);
    // A draft that references a status of another workspace saves (CONFIGURE) but cannot publish; draft is kept
    const foreign = await fx.prisma.taskStatus.create({
      data: {
        workspaceId: fx.wsB1Id,
        name: 'Foreign',
        category: 'DONE',
        color: '#000000',
        sortOrder: 1,
      },
    });
    const bad = {
      ...clean(overdueDef(statusDoneId)),
      nodes: [
        ...(clean(overdueDef(statusDoneId)).nodes as object[]),
        node('status', 'tasks.action.update_status', { statusId: foreign.id }),
      ],
      edges: [...(clean(overdueDef(statusDoneId)).edges as object[]), edge('raise', 'status')],
    };
    const savedBad = await fx.call(ownerTok, 'put', `/automations/${created.ruleId}/draft`, {
      definition: bad,
      expectedRevision: 2,
    });
    expect(savedBad.status).toBe(200);
    const fail = await fx.call(ownerTok, 'post', `/automations/${created.ruleId}/publish`, {
      expectedRevision: 3,
    });
    expect(fail.status).toBe(400);
    expect(fail.body.error.code).toBe('AUTOMATION_DEFINITION_INVALID');
    expect(fail.body.error.fieldIssues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'REFERENCE_NOT_IN_WORKSPACE',
          field: 'nodes[4].config.statusId',
        }),
      ]),
    );
    const still = await ok(ownerTok, 'get', `/automations/${created.ruleId}/definition`);
    expect(still.draft.revision).toBe(3);
    expect(still.draft.definition.nodes).toHaveLength(5);
    expect(still.published).toBeNull();
    // Status changes apply only if the status is still the one seen
    const conflict = await fx.call(ownerTok, 'post', `/automations/${created.ruleId}/status`, {
      status: 'PAUSED',
      expectedStatus: 'ACTIVE',
    });
    expect([conflict.status, conflict.body.error.code]).toEqual([
      409,
      'AUTOMATION_STATUS_CONFLICT',
    ]);
    // Never published: activation explains why; delete works because there is no history
    const act = await fx.call(ownerTok, 'post', `/automations/${created.ruleId}/status`, {
      status: 'ACTIVE',
    });
    expect(act.body.error.code).toBe('AUTOMATION_NOT_PUBLISHED');
    expect((await fx.call(ownerTok, 'delete', `/automations/${created.ruleId}`)).status).toBe(200);
  });

  it('enforces the active-rule limit on publish and activation, read fresh', async () => {
    const active = await fx.prisma.automationRule.count({
      where: { workspaceId: ws, status: 'ACTIVE' },
    });
    await fx.prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects'],
          limits: { automations_max: Math.max(active, 0) },
        }),
      },
    });
    // No cache invalidation here on purpose: publishing must read the plan itself
    const created = await fx.prisma.automationRule.create({
      data: {
        workspaceId: ws,
        name: 'Over limit',
        status: 'DRAFT',
        engine: 'STUDIO_V1',
        activeVersion: 0,
        createdById: fx.actors.orgAOwner.id,
        draftDefinition: clean(overdueDef(statusDoneId)) as object,
        draftRevision: 1,
      },
    });
    const r = await fx.call(ownerTok, 'post', `/automations/${created.id}/publish`, {
      expectedRevision: 1,
    });
    expect([r.status, r.body.error.code, r.body.error.limit]).toEqual([
      403,
      'AUTOMATION_ACTIVE_LIMIT_REACHED',
      active,
    ]);
    expect(await fx.prisma.automationRuleVersion.count({ where: { ruleId: created.id } })).toBe(0);
    await fx.prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects'],
          limits: { automations_max: 50 },
        }),
      },
    });
    expect(
      (
        await fx.call(ownerTok, 'post', `/automations/${created.id}/publish`, {
          expectedRevision: 1,
        })
      ).status,
    ).toBe(200);
    // Pause, shrink the plan, try to reactivate through the classic endpoint (same check)
    await ok(ownerTok, 'post', `/automations/${created.id}/status`, {
      status: 'PAUSED',
      expectedStatus: 'ACTIVE',
    });
    const now = await fx.prisma.automationRule.count({
      where: { workspaceId: ws, status: 'ACTIVE' },
    });
    await fx.prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects'],
          limits: { automations_max: now },
        }),
      },
    });
    const re = await fx.call(ownerTok, 'post', `/automations/${created.id}/activate`);
    expect([re.status, re.body.error.code]).toEqual([403, 'AUTOMATION_ACTIVE_LIMIT_REACHED']);
    await fx.prisma.workspaceSubscription.updateMany({
      where: { workspaceId: ws },
      data: {
        overrides: JSON.stringify({
          grant: ['automation', 'tasks', 'projects'],
          limits: { automations_max: 50 },
        }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(ws);
  });

  it('hides financial fields without billing.view and marks missing prices and unknown costs', async () => {
    const registry = fx.app.get(AutomationCapabilityRegistry);
    registry.register({
      kind: 'ACTION',
      key: 'test.action.priced',
      version: 1,
      title: 'Priced sandbox',
      description: 'Sandbox paid step',
      ownerModule: 'test',
      inputs: [],
      outputs: [],
      requires: { permissions: [PermissionKey.AUTOMATION_MANAGE], module: 'automation' },
      billing: { mode: 'PER_USE', meterKey: 'test_priced', chargeabilityPolicyRef: 'test.p3' },
      implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
    });
    registry.registerChargeabilityPolicy({
      ref: 'test.p3',
      meterKey: 'test_priced',
      verified: true,
      quoteOwner: 'central-wallet',
      chargeOwner: 'central-wallet',
      receiptMeaning: 'hold',
    });
    const def = {
      ...clean(overdueDef(statusDoneId)),
      nodes: [
        node('trigger', 'tasks.trigger.task_created'),
        node('paid', 'test.action.priced', {}, { runtime: { onInsufficientFunds: 'BLOCK' } }),
        node('ai', 'ai.action.generate_text', { prompt: 'x' }),
      ],
      edges: [edge('trigger', 'paid'), edge('paid', 'ai')],
    };
    // Owner may see money (billing module enabled for this check)
    const wsRow = await fx.prisma.workspace.findUniqueOrThrow({
      where: { id: ws },
      select: { enabledModules: true },
    });
    const mods = JSON.parse(wsRow.enabledModules || 'null') as string[] | null;
    if (mods && !mods.includes('billing'))
      await fx.prisma.workspace.update({
        where: { id: ws },
        data: { enabledModules: JSON.stringify([...mods, 'billing']) },
      });
    const settings = await fx.prisma.workspaceSettings.findUnique({ where: { workspaceId: ws } });
    const smods = JSON.parse(settings?.enabledModules || 'null') as string[] | null;
    if (settings && smods && !smods.includes('billing'))
      await fx.prisma.workspaceSettings.update({
        where: { workspaceId: ws },
        data: { enabledModules: JSON.stringify([...smods, 'billing']) },
      });
    fx.app.get(AuthorizationService).invalidatePermissionCache(ws, fx.actors.orgAOwner.id, false);

    const missing = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: def,
    });
    expect(missing.billingVisible).toBe(true);
    expect(missing.steps[0]).toMatchObject({
      classification: 'PER_USE',
      onInsufficientFunds: 'BLOCK',
      estimate: { kind: 'UNKNOWN', reason: 'PRICE_MISSING' },
    });
    expect(missing.steps[1].estimate).toEqual({
      kind: 'UNKNOWN',
      reason: 'BILLING_CONTRACT_MISSING',
    });
    const currency = (await fx.prisma.wallet.findFirstOrThrow({ where: { workspaceId: ws } }))
      .currency;
    await fx.prisma.usageRate.create({
      data: { metric: 'test_priced', amountMinor: 25, unitSize: 1, currency, isActive: true },
    });
    const priced = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: def,
    });
    expect(priced.steps[0].estimate).toMatchObject({
      kind: 'CHARGEABLE',
      amountMinor: 25,
      currency,
    });
    expect(Date.parse(priced.estimatedAt)).not.toBeNaN();
    expect(priced.authorizesSpend).toBe(false);
    // A person who can read automations but not billing sees the classification only
    const reader = await actorWith({ 'automation.read': true, 'billing.view': false });
    const hidden = await ok(reader.token, 'post', `/workspaces/${ws}/automations/estimate`, {
      definition: def,
    });
    expect(hidden.billingVisible).toBe(false);
    expect(hidden.spend).toBeNull();
    expect(hidden.steps[0].estimate).toEqual({ kind: 'HIDDEN', reason: 'BILLING_VIEW_REQUIRED' });
    expect(JSON.stringify(hidden)).not.toContain('amountMinor');
  });

  it('lists, filters and pages rules, and dashboard totals reconcile with visible executions', async () => {
    const page1 = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?pageSize=2&page=1`,
    );
    const page2 = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?pageSize=2&page=2`,
    );
    expect(page1.items).toHaveLength(2);
    expect(page1.total).toBeGreaterThanOrEqual(4);
    expect(page1.items.map((x: { id: string }) => x.id)).not.toEqual(
      page2.items.map((x: { id: string }) => x.id),
    );
    const search = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?search=overdue`,
    );
    expect(search.items.every((x: { name: string }) => /overdue/i.test(x.name))).toBe(true);
    const active = await ok(ownerTok, 'get', `/workspaces/${ws}/automations/catalog?status=ACTIVE`);
    expect(active.items.every((x: { status: string }) => x.status === 'ACTIVE')).toBe(true);
    const byOwner = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?ownerId=${fx.actors.wsAdmin.id}`,
    );
    expect(
      byOwner.items.every((x: { owner: { id: string } }) => x.owner.id === fx.actors.wsAdmin.id),
    ).toBe(true);
    const tasksModule = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?module=automations`,
    );
    expect(
      tasksModule.items.every((x: { modules: string[] }) => x.modules.includes('automations')),
    ).toBe(true);

    // A project-scoped rule is invisible (rows and counts) to a reader who cannot open that project
    await fx.prisma.automationRule.create({
      data: {
        workspaceId: ws,
        name: 'Private project rule',
        status: 'ACTIVE',
        engine: 'STUDIO_V1',
        activeVersion: 0,
        scopeType: 'PROJECT',
        scopeId: fx.projPrivateId,
        createdById: fx.actors.orgAOwner.id,
      },
    });
    const reader = await actorWith({ 'automation.read': true, 'automation.manage': false });
    const project = await fx.app.get(ProjectAccessService).getAccessibleProjectIds(reader.id, ws);
    expect(project).not.toContain(fx.projPrivateId);
    const rows = await ok(
      reader.token,
      'get',
      `/workspaces/${ws}/automations/catalog?pageSize=100`,
    );
    expect(rows.items.some((x: { name: string }) => x.name === 'Private project rule')).toBe(false);
    const ownerRows = await ok(
      ownerTok,
      'get',
      `/workspaces/${ws}/automations/catalog?pageSize=100`,
    );
    expect(ownerRows.items.some((x: { name: string }) => x.name === 'Private project rule')).toBe(
      true,
    );
    const dash = await ok(reader.token, 'get', `/workspaces/${ws}/automations/dashboard?days=7`);
    expect(dash.rules.total).toBe(rows.total);

    for (const days of [1, 7, 30]) {
      const dash = await ok(
        ownerTok,
        'get',
        `/workspaces/${ws}/automations/dashboard?days=${days}`,
      );
      const all = await ok(
        ownerTok,
        'get',
        `/workspaces/${ws}/automations/executions?days=${days}&pageSize=100`,
      );
      expect(dash.executions.executions).toBe(all.total);
      const count = (o: string) =>
        all.items.filter((x: { outcome: string }) => x.outcome === o).length;
      expect([dash.executions.succeeded, dash.executions.failed]).toEqual([
        count('SUCCEEDED'),
        count('FAILED'),
      ]);
      expect(dash.successRateDenominator).toBe(count('SUCCEEDED') + count('FAILED'));
      expect(dash.series).toHaveLength(days);
    }
    expect(
      (await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${ws}/automations/dashboard`))
        .status,
    ).toBe(403);
    // A rule with history cannot be deleted
    const withRuns = (await fx.prisma.automationRun.findFirstOrThrow({})).ruleId;
    const del = await fx.call(ownerTok, 'delete', `/automations/${withRuns}`);
    expect([del.status, del.body.error.code]).toEqual([409, 'AUTOMATION_HAS_HISTORY']);
  });

  it('round-trips an advanced graph unchanged, including layout', async () => {
    const advanced = {
      schemaVersion: 1,
      scope: { type: 'WORKSPACE', id: null },
      policy: { onActionFailure: 'CONTINUE_INDEPENDENT', policyRefs: [] },
      nodes: [
        node(
          't',
          'automations.trigger.manual',
          { resourceType: 'TASK' },
          { x: 10, y: 20, name: 'Start' },
        ),
        node(
          'c',
          'core.condition.expression',
          {
            expression: {
              op: 'OR',
              items: [
                { path: 'task.priority', operator: 'EQUALS', value: 'HIGH' },
                { op: 'NOT', item: { path: 'task.title', operator: 'IS_EMPTY' } },
              ],
            },
          },
          { x: 200, y: 20 },
        ),
        node('a', 'tasks.action.add_comment', { content: 'yes' }, { x: 400, y: 0 }),
        node('b', 'tasks.action.add_comment', { content: 'no' }, { x: 400, y: 120 }),
        node('w', 'flow.delay', { seconds: 60 }, { x: 600, y: 60, runtime: { maxAttempts: 2 } }),
      ],
      edges: [
        edge('t', 'c'),
        edge('c', 'a', 'true'),
        edge('c', 'b', 'false'),
        edge('a', 'w'),
        edge('b', 'w'),
      ],
      presentation: {
        builder: 'WEB',
        viewport: { x: -40, y: 12, zoom: 0.8 },
        notes: 'Advanced: two branches joined by a wait',
      },
    };
    const created = await ok(ownerTok, 'post', `/workspaces/${ws}/automations/studio`, {
      name: 'Advanced graph',
      definition: advanced,
    });
    const read = await ok(ownerTok, 'get', `/automations/${created.ruleId}/definition`);
    expect(read.draft.definition).toEqual(advanced);
    await ok(ownerTok, 'post', `/automations/${created.ruleId}/publish`, { expectedRevision: 1 });
    const pub = await ok(ownerTok, 'get', `/automations/${created.ruleId}/definition`);
    expect(pub.published.definition).toEqual(advanced);
    expect(pub.legacyCompatible).toBe(false);
  });
});
