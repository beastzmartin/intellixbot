import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { AutomationsService } from '../../src/modules/automations/services/automations.service';
import { AutomationFoundationService } from '../../src/modules/automations/foundation/automation-foundation.service';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { WalletsService } from '../../src/modules/saas/core/wallets.service';

/**
 * Automation Studio Part 1 on PostgreSQL 16 (own *_test database; the fixture truncates it).
 * TEST_DATABASE_URL=<.../task_management_automation_test> npx jest --config ./test/jest-e2e.json \
 *   test/e2e/automation-studio-foundation-postgres.e2e-spec.ts
 */
jest.setTimeout(120000);

describe('Automation Studio foundation (PostgreSQL)', () => {
  let fx: HierarchyRbacFixture;
  let automations: AutomationsService;
  let foundation: AutomationFoundationService;
  let registry: AutomationCapabilityRegistry;
  let authz: AuthorizationService;
  let statusTodoId: string;
  let statusDoneId: string;
  let foreignStatusId: string;
  let listId: string;
  let taskSeq = 9900;

  const walletSnapshot = async () => {
    const { prisma } = fx;
    const [wallets, txs, usage, counters] = await Promise.all([
      prisma.wallet.findMany({
        orderBy: { id: 'asc' },
        select: { id: true, balanceMinor: true, updatedAt: true },
      }),
      prisma.walletTransaction.count(),
      prisma.usageRecord.count(),
      prisma.usageCounter.findMany({ orderBy: { id: 'asc' }, select: { id: true, value: true } }),
    ]);
    return JSON.stringify({ wallets, txs, usage, counters });
  };

  const newTask = async (title: string) =>
    fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskListId: listId,
        taskNumber: ++taskSeq,
        taskKey: `AS-${taskSeq}`,
        title,
        priority: 'URGENT',
        statusId: statusTodoId,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.orgAOwner.id,
      },
    });

  const taskCreatedEvent = (eventId: string, taskId: string) => ({
    eventId,
    eventType: 'task.created',
    eventVersion: 1,
    occurredAt: new Date().toISOString(),
    workspaceId: fx.wsA1Id,
    resourceType: 'task',
    resourceId: taskId,
    resourceVersion: 1,
    data: {},
  });

  /** Inserts a rule exactly as pre-Studio code stored it: legacy JSON strings, no definition, engine default. */
  const insertLegacyRule = async (
    name: string,
    trigger: object,
    actions: object[],
    conditions: object | null = null,
  ) => {
    const rule = await fx.prisma.automationRule.create({
      data: {
        workspaceId: fx.wsA1Id,
        name,
        status: 'ACTIVE',
        createdById: fx.actors.orgAOwner.id,
        versions: {
          create: {
            version: 1,
            triggerConfig: JSON.stringify(trigger),
            conditionConfig: conditions ? JSON.stringify(conditions) : null,
            actionConfig: JSON.stringify(actions),
            createdById: fx.actors.orgAOwner.id,
          },
        },
      },
      include: { versions: true },
    });
    return rule;
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    automations = fx.app.get(AutomationsService);
    foundation = fx.app.get(AutomationFoundationService);
    registry = fx.app.get(AutomationCapabilityRegistry);
    authz = fx.app.get(AuthorizationService);
    const { prisma, wsA1Id, wsA2Id, wsB1Id, actors } = fx;

    const status = async (ws: string, name: string, category: string, isDefault = false) =>
      (await prisma.taskStatus.findFirst({ where: { workspaceId: ws, category } })) ||
      prisma.taskStatus.create({
        data: { workspaceId: ws, name, category, color: '#64748b', sortOrder: 1, isDefault },
      });
    statusTodoId = (await status(wsA1Id, 'Open', 'NOT_STARTED', true)).id;
    statusDoneId = (await status(wsA1Id, 'Done', 'DONE')).id;
    foreignStatusId = (await status(wsB1Id, 'Foreign Open', 'NOT_STARTED', true)).id;
    listId = (
      await prisma.taskList.create({
        data: { workspaceId: wsA1Id, name: 'Automation Studio', createdBy: actors.orgAOwner.id },
      })
    ).id;

    const ent = fx.app.get(EntitlementsService);
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: wsA1Id },
      data: { overrides: JSON.stringify({ grant: ['automation', 'ai', 'tasks', 'projects'] }) },
    });
    await prisma.workspaceSubscription.updateMany({
      where: { workspaceId: wsA2Id },
      data: { overrides: JSON.stringify({ revoke: ['automation'] }) },
    });
    ent.invalidate(wsA1Id);
    ent.invalidate(wsA2Id);

    // Isolated test funds in the test database only
    await fx.app.get(WalletsService).credit(wsA1Id, {
      kind: 'PROMO',
      amountMinor: 5000,
      category: 'ADJUSTMENT',
      reason: 'automation studio e2e',
      reference: `e2e-automation-studio:${wsA1Id}`,
    });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('applied the additive migration (columns, constraints, unique execution key)', async () => {
    const cols = await fx.prisma.$queryRawUnsafe<
      Array<{ table_name: string; column_name: string }>
    >(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_name IN ('automation_rules','automation_rule_versions','automation_executions')
         AND column_name IN ('engine','draft_definition','draft_revision','definition','schema_version','definition_hash','execution_key')`,
    );
    expect(cols.map((c) => `${c.table_name}.${c.column_name}`).sort()).toEqual([
      'automation_executions.engine',
      'automation_executions.execution_key',
      'automation_rule_versions.definition',
      'automation_rule_versions.definition_hash',
      'automation_rule_versions.schema_version',
      'automation_rules.draft_definition',
      'automation_rules.draft_revision',
      'automation_rules.engine',
    ]);
    await expect(
      fx.prisma.$executeRawUnsafe(
        `UPDATE automation_rules SET engine = 'BOTH' WHERE workspace_id = '${fx.wsA1Id}'`,
      ),
    ).resolves.toBe(0); // no rows yet: constraint exercised below
    const rule = await insertLegacyRule('constraint probe', { triggerType: 'TASK_CREATED' }, []);
    await expect(
      fx.prisma.$executeRawUnsafe(
        `UPDATE automation_rules SET engine = 'BOTH' WHERE id = '${rule.id}'`,
      ),
    ).rejects.toThrow(/chk_automation_rules_engine/);
    await expect(
      fx.prisma.$executeRawUnsafe(
        `UPDATE automation_rule_versions SET definition = '{}'::jsonb WHERE id = '${rule.versions[0].id}'`,
      ),
    ).rejects.toThrow(/chk_automation_rule_versions_definition_schema/);
    await fx.prisma.automationRule.delete({ where: { id: rule.id } });
  });

  describe('read-only foundation calls', () => {
    let before: string;
    beforeAll(async () => {
      before = await walletSnapshot();
    });
    afterAll(async () => {
      // Capability, validation and definition reads leave the wallet, ledger and usage untouched
      expect(await walletSnapshot()).toBe(before);
    });

    it('filters capabilities per role: every returned entry is usable by that person, every omitted one is not', async () => {
      const { actors, wsA1Id } = fx;
      const all = registry.list();
      for (const [name, actor] of Object.entries(actors)) {
        const res = await fx.call(
          actor.token,
          'get',
          `/workspaces/${wsA1Id}/automations/capabilities`,
        );
        const canRead = await authz.can(actor.id, 'automation.read', { workspaceId: wsA1Id });
        if (!canRead) {
          expect([403, 401]).toContain(res.status);
          continue;
        }
        expect(res.status).toBe(200);
        const body = res.body.data;
        expect(body.schemaVersion).toBe(1);
        expect(body.contractVersion).toBe(1);
        const returned = new Set<string>(body.capabilities.map((c: { id: string }) => c.id));
        for (const d of all) {
          let permitted = true;
          for (const p of d.requires.permissions)
            permitted = permitted && (await authz.can(actor.id, p, { workspaceId: wsA1Id }));
          expect([name, `${d.key}@${d.version}`, returned.has(`${d.key}@${d.version}`)]).toEqual([
            name,
            `${d.key}@${d.version}`,
            permitted,
          ]);
        }
      }
    });

    it('keeps other tenants out and reports plan gaps per workspace', async () => {
      const { actors, wsA1Id, wsA2Id } = fx;
      const foreign = await fx.call(
        actors.orgBOwner.token,
        'get',
        `/workspaces/${wsA1Id}/automations/capabilities`,
      );
      expect(foreign.status).toBe(403);

      const owner = (
        await fx.call(
          actors.orgAOwner.token,
          'get',
          `/workspaces/${wsA1Id}/automations/capabilities`,
        )
      ).body.data;
      const status = owner.capabilities.find(
        (c: { key: string }) => c.key === 'tasks.action.update_status',
      );
      expect(status.availability).toEqual({ state: 'AVAILABLE', reasons: [] });
      expect(status.ownerModule).toBe('automations');
      expect(status.validateConfig).toBeUndefined();
      const ai = owner.capabilities.find(
        (c: { key: string }) => c.key === 'ai.action.generate_text',
      );
      expect(ai.availability.state).toBe('UNAVAILABLE');
      expect(ai.availability.reasons).toEqual(
        expect.arrayContaining(['BILLING_CONTRACT_MISSING', 'NOT_IMPLEMENTED']),
      );

      // wsA2 has the automation module revoked: either the plan blocks reading, or every entry says why it cannot run
      const noModule = await fx.call(
        actors.orgAOwner.token,
        'get',
        `/workspaces/${wsA2Id}/automations/capabilities`,
      );
      if (noModule.status === 200) {
        const list = noModule.body.data.capabilities as Array<{
          availability: { state: string; reasons: string[] };
        }>;
        expect(list.length).toBeGreaterThan(0);
        expect(
          list.every(
            (c) =>
              c.availability.state === 'UNAVAILABLE' &&
              c.availability.reasons.includes('MODULE_NOT_ENTITLED'),
          ),
        ).toBe(true);
      } else {
        expect(noModule.status).toBe(403);
      }
    });

    it('validates definitions against the registry, the workspace and the caller', async () => {
      const { actors, wsA1Id } = fx;
      const def = (statusId: string, extra: object[] = []) => ({
        schemaVersion: 1,
        scope: { type: 'WORKSPACE', id: null },
        policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
        nodes: [
          {
            id: 'trigger',
            kind: 'TRIGGER',
            capability: { key: 'tasks.trigger.task_created', version: 1 },
            config: {},
          },
          {
            id: 'status',
            kind: 'ACTION',
            capability: { key: 'tasks.action.update_status', version: 1 },
            config: { statusId },
          },
          {
            id: 'note',
            kind: 'ACTION',
            capability: { key: 'tasks.action.add_comment', version: 1 },
            config: { content: 'Moved to {{nodes.status.updatedStatus}}' },
          },
          ...extra,
        ],
        edges: [
          { id: 'e1', from: 'trigger', to: 'status', port: 'next' },
          { id: 'e2', from: 'status', to: 'note', port: 'next' },
        ],
      });
      const url = `/workspaces/${wsA1Id}/automations/definitions/validate`;

      const good = await fx.call(actors.orgAOwner.token, 'post', url, {
        definition: def(statusTodoId),
        mode: 'PUBLISH',
      });
      expect(good.status).toBe(200);
      expect(good.body.data.valid).toBe(true);
      expect(good.body.data.definitionHash).toMatch(/^[0-9a-f]{64}$/);

      const foreign = await fx.call(actors.orgAOwner.token, 'post', url, {
        definition: def(foreignStatusId),
      });
      expect(foreign.body.data.valid).toBe(false);
      expect(foreign.body.data.issues.map((i: { code: string }) => i.code)).toContain(
        'REFERENCE_NOT_IN_WORKSPACE',
      );

      const broken = def(statusTodoId);
      broken.edges.push({ id: 'e3', from: 'note', to: 'ghost', port: 'next' });
      const brokenRes = await fx.call(actors.orgAOwner.token, 'post', url, { definition: broken });
      expect(brokenRes.body.data.issues.map((i: { code: string }) => i.code)).toContain(
        'EDGE_TO_UNKNOWN',
      );

      const paid = def(statusTodoId, [
        {
          id: 'ai',
          kind: 'ACTION',
          capability: { key: 'ai.action.generate_text', version: 1 },
          config: { prompt: 'Summarize' },
        },
      ]);
      paid.edges.push({ id: 'e3', from: 'note', to: 'ai', port: 'next' });
      const paidRes = await fx.call(actors.orgAOwner.token, 'post', url, {
        definition: paid,
        mode: 'PUBLISH',
      });
      expect(paidRes.body.data.valid).toBe(false);
      expect(paidRes.body.data.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE', path: 'nodes[3]' }),
        ]),
      );

      const badBody = await fx.call(actors.orgAOwner.token, 'post', url, {
        definition: 'x',
        mode: 'NOW',
      });
      expect(badBody.status).toBe(400);

      const viewer = await fx.call(actors.guestEmpty.token, 'post', url, {
        definition: def(statusTodoId),
      });
      expect(viewer.status).toBe(403);
      const otherTenant = await fx.call(actors.orgBOwner.token, 'post', url, {
        definition: def(statusTodoId),
      });
      expect(otherTenant.status).toBe(403);
    });
  });

  it('dual-writes the definition for classic rules and rejects what the legacy engine cannot run', async () => {
    const { actors, wsA1Id, deptSalesId, prisma } = fx;
    const url = `/workspaces/${wsA1Id}/automations`;
    const created = await fx.call(actors.orgAOwner.token, 'post', url, {
      name: 'Urgent to done',
      trigger: { triggerType: 'TASK_CREATED' },
      conditions: {
        logicalOperator: 'AND',
        conditions: [{ field: 'priority', operator: 'EQUALS', value: 'URGENT' }],
      },
      actions: [{ actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'HIGH' } }],
    });
    expect(created.status).toBe(201);
    const version = await prisma.automationRuleVersion.findFirstOrThrow({
      where: { ruleId: created.body.data.id },
    });
    expect(version.schemaVersion).toBe(1);
    expect(version.definitionHash).toMatch(/^[0-9a-f]{64}$/);
    expect((version.definition as { nodes: unknown[] }).nodes).toHaveLength(3);
    expect(JSON.parse(version.triggerConfig)).toEqual({ triggerType: 'TASK_CREATED' }); // legacy columns unchanged

    const def = await fx.call(
      actors.orgAOwner.token,
      'get',
      `/automations/${created.body.data.id}/definition`,
    );
    expect(def.status).toBe(200);
    expect(def.body.data.published.source).toBe('STORED');
    expect(def.body.data.legacyCompatible).toBe(true);
    expect(def.body.data.engine).toBe('LEGACY');
    expect(
      (
        await fx.call(
          actors.orgBOwner.token,
          'get',
          `/automations/${created.body.data.id}/definition`,
        )
      ).status,
    ).toBe(403);

    const unknown = await fx.call(actors.orgAOwner.token, 'post', url, {
      name: 'Unknown action',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [{ actionType: 'POST_TO_SLACK', config: {} }],
    });
    expect(unknown.status).toBe(400);
    expect(JSON.stringify(unknown.body)).toContain('AUTOMATION_DEFINITION_INVALID');

    const foreignDept = await prisma.department.create({
      data: { workspaceId: fx.wsB1Id, name: 'Foreign Dept', createdBy: actors.orgBOwner.id },
    });
    const crossTenant = await fx.call(actors.orgAOwner.token, 'post', url, {
      name: 'Cross tenant',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [{ actionType: 'ASSIGN_DEPARTMENT', config: { departmentId: foreignDept.id } }],
    });
    expect(crossTenant.status).toBe(400);
    expect(JSON.stringify(crossTenant.body)).toContain('REFERENCE_NOT_IN_WORKSPACE');

    const whatsapp = await fx.call(actors.orgAOwner.token, 'post', url, {
      name: 'WhatsApp',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [
        { actionType: 'SEND_NOTIFICATION', config: { message: 'x', channels: ['WHATSAPP'] } },
      ],
    });
    expect(whatsapp.status).toBe(400);
    expect(JSON.stringify(whatsapp.body)).toContain('BILLING_CONTRACT_MISSING');

    const okDept = await fx.call(actors.orgAOwner.token, 'post', url, {
      name: 'Own department',
      trigger: { triggerType: 'TASK_CREATED' },
      actions: [{ actionType: 'ASSIGN_DEPARTMENT', config: { departmentId: deptSalesId } }],
    });
    expect(okDept.status).toBe(201);
    await fx.call(actors.orgAOwner.token, 'post', `/automations/${okDept.body.data.id}/archive`);
    await fx.call(actors.orgAOwner.token, 'post', `/automations/${created.body.data.id}/archive`);
  });

  it('reads pre-Studio rules unchanged and backfills their definition without touching legacy state', async () => {
    const { prisma, actors } = fx;
    const legacy = await insertLegacyRule(
      'Pre-Studio rule',
      { triggerType: 'TASK_STATUS_CHANGED', options: { toStatus: 'DONE' } },
      [
        { actionType: 'ADD_COMMENT', config: { content: 'Done!' } },
        { actionType: 'SOMETHING_OLD', config: { a: 1 } },
      ],
      [{ field: 'priority', operator: 'IN', value: ['HIGH', 'URGENT'] }],
    );
    const beforeRow = await prisma.automationRule.findUniqueOrThrow({
      where: { id: legacy.id },
      include: { versions: true },
    });

    const converted = (
      await fx.call(actors.orgAOwner.token, 'get', `/automations/${legacy.id}/definition`)
    ).body.data;
    expect(converted.published.source).toBe('CONVERTED_FROM_LEGACY');
    expect(converted.legacyCompatible).toBe(true);
    expect(
      converted.published.definition.nodes.map(
        (n: { capability: { key: string } }) => n.capability.key,
      ),
    ).toEqual([
      'tasks.trigger.task_status_changed',
      'tasks.condition.task_fields',
      'tasks.action.add_comment',
      'automations.legacy.unmapped_action',
    ]);

    const dry = await foundation.backfillDefinitions({ workspaceId: fx.wsA1Id, dryRun: true });
    expect(dry.converted).toBeGreaterThanOrEqual(1);
    expect(
      (
        await prisma.automationRuleVersion.findUniqueOrThrow({
          where: { id: legacy.versions[0].id },
        })
      ).definition,
    ).toBeNull();

    const report = await foundation.backfillDefinitions({ workspaceId: fx.wsA1Id });
    expect(report.withIssues.find((w) => w.ruleId === legacy.id)?.codes).toContain(
      'CAPABILITY_NOT_IN_LEGACY_ENGINE',
    );
    const again = await foundation.backfillDefinitions({ workspaceId: fx.wsA1Id });
    expect(again.converted).toBe(0); // idempotent

    const afterRow = await prisma.automationRule.findUniqueOrThrow({
      where: { id: legacy.id },
      include: { versions: true },
    });
    const legacyView = (r: typeof beforeRow) => ({
      status: r.status,
      engine: r.engine,
      activeVersion: r.activeVersion,
      executionPolicy: r.executionPolicy,
      versions: r.versions.map((v) => [
        v.version,
        v.triggerConfig,
        v.conditionConfig,
        v.actionConfig,
        v.publishedAt.toISOString(),
      ]),
    });
    expect(legacyView(afterRow)).toEqual(legacyView(beforeRow));
    expect(afterRow.versions[0].schemaVersion).toBe(1);
    const stored = (
      await fx.call(actors.orgAOwner.token, 'get', `/automations/${legacy.id}/definition`)
    ).body.data;
    expect(stored.published.source).toBe('STORED');
    expect(stored.published.definitionHash).toBe(converted.published.definitionHash);
    await prisma.automationRule.update({ where: { id: legacy.id }, data: { status: 'ARCHIVED' } });
  });

  it('runs each rule on exactly one engine and each event once, and fails unknown actions visibly', async () => {
    const { prisma } = fx;
    const legacyRule = await insertLegacyRule(
      'Legacy engine rule',
      { triggerType: 'TASK_CREATED' },
      [{ actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'LOW' } }],
    );
    const studioRule = await insertLegacyRule('Moved to Studio', { triggerType: 'TASK_CREATED' }, [
      { actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'NONE' } },
    ]);
    await prisma.automationRule.update({
      where: { id: studioRule.id },
      data: { engine: 'STUDIO_V1' },
    });
    const unknownRule = await insertLegacyRule(
      'Stored unknown action',
      { triggerType: 'TASK_CREATED' },
      [{ actionType: 'POST_TO_SLACK', config: {} }],
    );

    const task = await newTask('Engine split');
    const evt = taskCreatedEvent(`as-evt-${task.id}`, task.id);
    // Duplicate and concurrent delivery of the same event
    await Promise.all([automations.handleDomainEvent(evt), automations.handleDomainEvent(evt)]);
    await automations.handleDomainEvent(evt);

    const runs = await prisma.automationExecution.findMany({
      where: { resourceId: task.id },
      include: { actions: true },
    });
    expect(runs.filter((r) => r.ruleId === legacyRule.id)).toHaveLength(1);
    expect(runs.filter((r) => r.ruleId === studioRule.id)).toHaveLength(0);
    const unknownRun = runs.find((r) => r.ruleId === unknownRule.id);
    expect(unknownRun?.status).toBe('FAILED');
    expect(unknownRun?.actions[0]).toMatchObject({
      status: 'FAILED',
      failureCode: 'AUTOMATION_ACTION_UNSUPPORTED',
    });
    expect((await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).priority).toBe('LOW');

    // Approval workflows can only start legacy-engine rules
    const viaApproval = await automations.runForTask(
      studioRule.id,
      fx.wsA1Id,
      task.id,
      `approval:${task.id}`,
    );
    expect(viaApproval).toEqual({ skipped: 'The automation is not active.' });

    // Editing a Studio rule through the classic API is refused
    const edit = await fx.call(
      fx.actors.orgAOwner.token,
      'patch',
      `/automations/${studioRule.id}`,
      { name: 'x' },
    );
    expect(edit.status).toBe(400);
    expect(JSON.stringify(edit.body)).toContain('AUTOMATION_ENGINE_MISMATCH');

    for (const r of [legacyRule, studioRule, unknownRule]) {
      await prisma.automationRule.update({ where: { id: r.id }, data: { status: 'ARCHIVED' } });
    }
    expect(statusDoneId).toBeTruthy();
  });

  it('left no failed queries or server errors behind', () => {
    expect(fx.badQueries).toEqual([]);
    expect(fx.serverErrors).toEqual([]);
  });
});
