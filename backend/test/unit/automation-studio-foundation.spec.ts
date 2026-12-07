import { Injectable, Module, OnModuleInit } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  AutomationEventEnvelope,
  toAutomationEnvelope,
} from '../../src/modules/automations/foundation/automation-event-envelope';
import { AutomationFoundationService } from '../../src/modules/automations/foundation/automation-foundation.service';
import { AutomationRegistryModule } from '../../src/modules/automations/foundation/automation-foundation.module';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import { CoreAutomationCapabilitiesRegistrar } from '../../src/modules/automations/foundation/core-capabilities.registrar';
import { validateAgainstRegistry } from '../../src/modules/automations/foundation/definition-validator';
import {
  fromLegacyConfig,
  LEGACY_SENTINEL_TRIGGER,
  legacyColumnsForStudioVersion,
  legacySemanticsEqual,
  LegacyRuleConfig,
  readLegacyColumns,
  toLegacyConfig,
} from '../../src/modules/automations/foundation/legacy-adapter';
import {
  canonicalJson,
  definitionHash,
  executionKey,
  parseDefinition,
  WorkflowDefinition,
} from '../../src/modules/automations/foundation/workflow-definition';
import {
  AI_AUTOMATION_CAPABILITIES,
  AiAutomationCapabilitiesRegistrar,
} from '../../src/modules/ai/automation/ai-automation-capabilities';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

const STATUS_ID = '11111111-1111-4111-8111-111111111111';
const DEPT_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

function coreRegistry(): AutomationCapabilityRegistry {
  const r = new AutomationCapabilityRegistry();
  r.registerMany(CORE_AUTOMATION_CAPABILITIES);
  r.registerMany(AI_AUTOMATION_CAPABILITIES);
  return r;
}

/** Representative stored rules: the shapes the legacy API and older clients actually wrote. */
const LEGACY_FIXTURES: Array<{
  name: string;
  cfg: LegacyRuleConfig;
  ctx: { scopeType: string; scopeId: string | null; executionPolicy: string };
}> = [
  {
    name: 'no conditions, one action',
    cfg: {
      trigger: { triggerType: 'TASK_CREATED' },
      conditions: null,
      actions: [{ actionType: 'UPDATE_TASK_PRIORITY', config: { priority: 'HIGH' } }],
    },
    ctx: { scopeType: 'WORKSPACE', scopeId: null, executionPolicy: 'STOP_ON_FAILURE' },
  },
  {
    name: 'condition list (implicit AND), several actions, continue policy',
    cfg: {
      trigger: { triggerType: 'TASK_STATUS_CHANGED', options: { toStatus: 'DONE' } },
      conditions: [{ field: 'priority', operator: 'EQUALS', value: 'URGENT' }],
      actions: [
        { actionType: 'UPDATE_TASK_STATUS', config: { statusId: STATUS_ID } },
        { actionType: 'ADD_COMMENT', config: { content: 'Moved by rule' } },
        { actionType: 'ASSIGN_USER', config: { strategy: 'ROUND_ROBIN', departmentId: DEPT_ID } },
      ],
    },
    ctx: { scopeType: 'DEPARTMENT', scopeId: DEPT_ID, executionPolicy: 'CONTINUE_INDEPENDENT' },
  },
  {
    name: 'OR group',
    cfg: {
      trigger: { triggerType: 'COMMENT_CREATED' },
      conditions: {
        logicalOperator: 'OR',
        conditions: [
          { field: 'title', operator: 'CONTAINS', value: 'bug' },
          { field: 'priority', operator: 'IN', value: ['HIGH', 'URGENT'] },
        ],
      },
      actions: [
        {
          actionType: 'SEND_NOTIFICATION',
          config: { message: 'Look', recipientUserIds: [USER_ID], channels: ['IN_APP'] },
        },
      ],
    },
    ctx: { scopeType: 'WORKSPACE', scopeId: null, executionPolicy: 'STOP_ON_FAILURE' },
  },
  {
    name: 'unknown legacy action type is preserved',
    cfg: {
      trigger: { triggerType: 'TASK_COMPLETED' },
      conditions: null,
      actions: [
        { actionType: 'POST_TO_SLACK', config: { channel: '#ops' } },
        { actionType: 'ASSIGN_DEPARTMENT', config: { departmentId: DEPT_ID } },
      ],
    },
    ctx: { scopeType: 'WORKSPACE', scopeId: null, executionPolicy: 'STOP_ON_FAILURE' },
  },
  {
    name: 'unknown legacy trigger type is preserved',
    cfg: {
      trigger: { triggerType: 'TASK_ARCHIVED' },
      conditions: {},
      actions: [{ actionType: 'ADD_COMMENT', config: { content: 'x' } }],
    },
    ctx: { scopeType: 'WORKSPACE', scopeId: null, executionPolicy: 'STOP_ON_FAILURE' },
  },
];

const studioDefinition = (): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes: [
    {
      id: 'trigger',
      kind: 'TRIGGER',
      capability: { key: 'tasks.trigger.task_created', version: 1 },
      config: {},
      x: 0,
      y: 0,
    },
    {
      id: 'cond',
      kind: 'CONDITION',
      capability: { key: 'tasks.condition.task_fields', version: 1 },
      config: {
        logicalOperator: 'AND',
        conditions: [{ field: 'priority', operator: 'EQUALS', value: 'URGENT' }],
      },
    },
    {
      id: 'assign',
      kind: 'ACTION',
      capability: { key: 'tasks.action.assign_user', version: 1 },
      config: { userId: USER_ID },
    },
    {
      id: 'comment',
      kind: 'ACTION',
      capability: { key: 'tasks.action.add_comment', version: 1 },
      config: { content: 'Assigned {{nodes.assign.assignedUserId}} for {{trigger.task.title}}' },
    },
  ],
  edges: [
    { id: 'e1', from: 'trigger', to: 'cond', port: 'next' },
    { id: 'e2', from: 'cond', to: 'assign', port: 'true' },
    { id: 'e3', from: 'assign', to: 'comment', port: 'next' },
  ],
  presentation: { builder: 'WEB', viewport: { x: 0, y: 0, zoom: 1 } },
});

const codes = (issues: Array<{ code: string; severity: string }>) =>
  issues.filter((i) => i.severity === 'ERROR').map((i) => i.code);

describe('Automation Studio foundation — workflow definition schema v1', () => {
  const registry = coreRegistry();

  it.each(LEGACY_FIXTURES)('round-trips legacy rule: $name', ({ cfg, ctx }) => {
    const def = fromLegacyConfig(cfg, ctx, registry);
    const parsed = parseDefinition(JSON.parse(JSON.stringify(def)));
    expect(codes(parsed.issues)).toEqual([]);
    expect(parsed.definition).toEqual(def);
    const back = toLegacyConfig(parsed.definition as WorkflowDefinition, registry);
    expect(back).not.toBeNull();
    expect(legacySemanticsEqual(back as LegacyRuleConfig, cfg)).toBe(true);
    expect(def.policy.onActionFailure).toBe(ctx.executionPolicy);
    expect(def.scope).toEqual({ type: ctx.scopeType, id: ctx.scopeId });
  });

  it('reads stored legacy columns and reports malformed JSON instead of throwing', () => {
    expect(
      readLegacyColumns({
        triggerConfig: '{"triggerType":"TASK_CREATED"}',
        conditionConfig: null,
        actionConfig: '[]',
      }).config,
    ).toEqual({
      trigger: { triggerType: 'TASK_CREATED' },
      conditions: null,
      actions: [],
    });
    expect(
      readLegacyColumns({ triggerConfig: '{oops', conditionConfig: null, actionConfig: '[]' })
        .error,
    ).toBe('LEGACY_JSON_INVALID');
    expect(
      readLegacyColumns({ triggerConfig: '{}', conditionConfig: null, actionConfig: '[]' }).error,
    ).toBe('LEGACY_TRIGGER_MISSING');
    expect(
      readLegacyColumns({
        triggerConfig: '{"triggerType":"X"}',
        conditionConfig: null,
        actionConfig: '{}',
      }).error,
    ).toBe('LEGACY_ACTIONS_NOT_LIST');
  });

  it('hashes semantics only: key order and presentation do not change the hash, config does', () => {
    const a = studioDefinition();
    const b = JSON.parse(canonicalJson(a)) as WorkflowDefinition;
    b.nodes[0].x = 400;
    b.presentation = { builder: 'MOBILE' };
    expect(definitionHash(b)).toBe(definitionHash(a));
    b.nodes[2].config = { userId: '44444444-4444-4444-8444-444444444444' };
    expect(definitionHash(b)).not.toBe(definitionHash(a));
    expect(executionKey('v1', 'evt-1')).toBe(executionKey('v1', 'evt-1'));
    expect(executionKey('v1', 'evt-1')).not.toBe(executionKey('v2', 'evt-1'));
  });

  it('rejects unsupported schema versions and structural mistakes', () => {
    expect(codes(parseDefinition({ ...studioDefinition(), schemaVersion: 2 }).issues)).toEqual([
      'SCHEMA_VERSION_UNSUPPORTED',
    ]);
    expect(codes(parseDefinition('x').issues)).toEqual(['DEFINITION_NOT_OBJECT']);

    const dup = studioDefinition();
    dup.nodes[2].id = 'cond';
    expect(codes(parseDefinition(dup).issues)).toContain('NODE_ID_DUPLICATE');

    const unknownEdge = studioDefinition();
    unknownEdge.edges.push({ id: 'e4', from: 'comment', to: 'ghost', port: 'next' });
    expect(codes(parseDefinition(unknownEdge).issues)).toContain('EDGE_TO_UNKNOWN');

    const cycle = studioDefinition();
    cycle.edges.push({ id: 'e4', from: 'comment', to: 'assign', port: 'next' });
    expect(codes(parseDefinition(cycle).issues)).toContain('GRAPH_CYCLE');

    const orphan = studioDefinition();
    orphan.edges = orphan.edges.filter((e) => e.id !== 'e3');
    expect(codes(parseDefinition(orphan).issues)).toContain('NODE_UNREACHABLE');

    const twoTriggers = studioDefinition();
    twoTriggers.nodes.push({
      id: 't2',
      kind: 'TRIGGER',
      capability: { key: 'tasks.trigger.task_completed', version: 1 },
      config: {},
    });
    expect(codes(parseDefinition(twoTriggers).issues)).toContain('TRIGGER_COUNT');

    const badPort = studioDefinition();
    badPort.edges[1].port = 'next';
    expect(codes(parseDefinition(badPort).issues)).toContain('EDGE_PORT_INVALID');

    const badId = studioDefinition();
    badId.nodes[1].id = '1-bad id';
    expect(codes(parseDefinition(badId).issues)).toContain('NODE_ID_INVALID');

    const scope = { ...studioDefinition(), scope: { type: 'PROJECT', id: null } };
    expect(codes(parseDefinition(scope).issues)).toContain('SCOPE_ID_REQUIRED');
  });

  it('marks branches and Studio-only steps as not expressible in the legacy engine', () => {
    const d = studioDefinition();
    d.nodes.push({
      id: 'else',
      kind: 'ACTION',
      capability: { key: 'tasks.action.add_comment', version: 1 },
      config: { content: 'no' },
    });
    d.edges.push({ id: 'e4', from: 'cond', to: 'else', port: 'false' });
    expect(toLegacyConfig(d, registry)).toBeNull();
    const ai = studioDefinition();
    ai.nodes[3] = {
      id: 'comment',
      kind: 'ACTION',
      capability: { key: 'ai.action.generate_text', version: 1 },
      config: { prompt: 'x' },
    };
    expect(toLegacyConfig(ai, registry)).toBeNull();
    // Studio versions keep legacy columns that pre-Studio code can never match
    expect(JSON.parse(legacyColumnsForStudioVersion().triggerConfig)).toEqual({
      triggerType: LEGACY_SENTINEL_TRIGGER,
    });
  });
});

describe('Automation Studio foundation — capability registry', () => {
  const paid = (ref: string | null): CapabilityDescriptor => ({
    kind: 'ACTION',
    key: 'test.action.paid_sms',
    version: 1,
    title: 'Paid SMS',
    description: 'Sends a chargeable message.',
    ownerModule: 'test',
    inputs: [{ name: 'to', type: 'string', label: 'To', required: true }],
    outputs: [],
    requires: { permissions: [PermissionKey.AUTOMATION_MANAGE] },
    billing: { mode: 'PER_USE', meterKey: 'test_sms', chargeabilityPolicyRef: ref },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  });

  it('rejects duplicate key@version, invalid descriptors and legacy type clashes', () => {
    const r = coreRegistry();
    expect(() => r.register(CORE_AUTOMATION_CAPABILITIES[0])).toThrow(
      /already registered by automations/,
    );
    expect(() => r.register({ ...paid(null), key: 'Bad Key' })).toThrow(/dotted lower-case/);
    expect(() => r.register({ ...paid(null), version: 0 })).toThrow(/version/);
    expect(() =>
      r.register({
        ...CORE_AUTOMATION_CAPABILITIES[0],
        key: 'other.trigger.task_created',
        version: 1,
      }),
    ).toThrow(/Legacy type TASK_CREATED/);
    // A new version of an existing capability is allowed and becomes latest
    r.register({ ...CORE_AUTOMATION_CAPABILITIES[0], version: 2, legacyType: undefined });
    expect(r.versions('tasks.trigger.task_created')).toEqual([1, 2]);
    expect(r.latest('tasks.trigger.task_created')?.version).toBe(2);
  });

  it('collects registrations from a second module through the global registry module', async () => {
    @Injectable()
    class HrmsTestRegistrar implements OnModuleInit {
      constructor(private readonly registry: AutomationCapabilityRegistry) {}
      onModuleInit() {
        this.registry.register({
          ...paid(null),
          key: 'hrms.action.notify_hr',
          billing: { mode: 'NONE' },
        });
      }
    }
    @Module({ providers: [CoreAutomationCapabilitiesRegistrar] })
    class AutomationsTestModule {}
    @Module({ providers: [AiAutomationCapabilitiesRegistrar] })
    class AiTestModule {}
    @Module({ providers: [HrmsTestRegistrar] })
    class HrmsTestModule {}

    const app = await Test.createTestingModule({
      imports: [AutomationRegistryModule, AutomationsTestModule, AiTestModule, HrmsTestModule],
    }).compile();
    await app.init();
    const registry = app.get(AutomationCapabilityRegistry);
    const owners = new Set(registry.list().map((d) => d.ownerModule));
    expect([...owners].sort()).toEqual(['ai', 'automations', 'test']);
    expect(registry.get('ai.action.generate_text', 1)?.ownerModule).toBe('ai');
    expect(registry.get('hrms.action.notify_hr', 1)).toBeDefined();
    const before = registry.revision();
    registry.register({ ...paid(null), key: 'hrms.action.second', billing: { mode: 'NONE' } });
    expect(registry.revision()).not.toBe(before);
    await app.close();
  });

  it('keeps a paid capability unavailable until a verified chargeability policy for its meter exists', () => {
    const r = coreRegistry();
    r.register(paid('billing.sms.v1'));
    const d = r.get('test.action.paid_sms', 1) as CapabilityDescriptor;
    expect(r.staticUnavailability(d)).toEqual(['BILLING_CONTRACT_MISSING']);
    r.registerChargeabilityPolicy({
      ref: 'billing.sms.v1',
      meterKey: 'other_meter',
      verified: true,
      quoteOwner: 'billing',
      chargeOwner: 'billing',
      receiptMeaning: 'test',
    });
    expect(r.staticUnavailability(d)).toEqual(['BILLING_CONTRACT_MISSING']); // wrong meter
    const r2 = coreRegistry();
    r2.register(paid('billing.sms.v1'));
    r2.registerChargeabilityPolicy({
      ref: 'billing.sms.v1',
      meterKey: 'test_sms',
      verified: false,
      quoteOwner: 'billing',
      chargeOwner: 'billing',
      receiptMeaning: 'test',
    });
    expect(
      r2.staticUnavailability(r2.get('test.action.paid_sms', 1) as CapabilityDescriptor),
    ).toEqual(['BILLING_CONTRACT_MISSING']);
    // The real AI step: chargeable through the AI ledger, no contract, no Studio executor yet
    const ai = r.get('ai.action.generate_text', 1) as CapabilityDescriptor;
    expect(r.staticUnavailability(ai)).toEqual(
      expect.arrayContaining(['NOT_IMPLEMENTED', 'BILLING_CONTRACT_MISSING']),
    );
  });

  it('gives every implemented capability an owner and an enforceable permission', () => {
    const permissionValues = new Set<string>(Object.values(PermissionKey));
    for (const d of coreRegistry().list()) {
      expect(d.ownerModule).toBeTruthy();
      expect(d.requires.permissions.length).toBeGreaterThan(0);
      for (const p of d.requires.permissions) expect(permissionValues.has(p)).toBe(true);
      if (d.implementation.state === 'IMPLEMENTED') {
        expect(d.billing.mode === 'PER_USE' ? d.billing.chargeabilityPolicyRef : 'ok').toBeTruthy();
      }
    }
  });
});

describe('Automation Studio foundation — validation against the registry', () => {
  const registry = coreRegistry();

  it('accepts a valid Studio definition with upstream variables', () => {
    const r = validateAgainstRegistry(studioDefinition(), registry, {
      mode: 'CONFIGURE',
      engine: 'STUDIO_V1',
    });
    expect(codes(r.issues)).toEqual([]);
  });

  it('rejects invalid references', () => {
    const d = studioDefinition();
    d.nodes[3].config = {
      content:
        '{{nodes.comment.commentId}} {{nodes.ghost.x}} {{nodes.assign.nope}} {{trigger.task.secret}} {{bad ref}} {{nodes.cond.x}}',
    };
    const c = codes(
      validateAgainstRegistry(d, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
    );
    expect(c).toEqual(
      expect.arrayContaining([
        'VARIABLE_NOT_UPSTREAM',
        'VARIABLE_NODE_UNKNOWN',
        'VARIABLE_OUTPUT_UNKNOWN',
        'VARIABLE_UNKNOWN',
        'VARIABLE_REFERENCE_INVALID',
      ]),
    );
  });

  it('rejects variables where the field or engine cannot resolve them', () => {
    const d = studioDefinition();
    d.nodes[2].config = { userId: '{{trigger.actor.id}}' };
    expect(
      codes(
        validateAgainstRegistry(d, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
      ),
    ).toContain('VARIABLE_NOT_ALLOWED');
    expect(
      codes(
        validateAgainstRegistry(studioDefinition(), registry, {
          mode: 'CONFIGURE',
          engine: 'LEGACY',
        }).issues,
      ),
    ).toContain('VARIABLES_NOT_SUPPORTED');
  });

  it('rejects unknown capabilities, unknown versions, kind mismatches and bad settings', () => {
    const d = studioDefinition();
    d.nodes[2].capability = { key: 'tasks.action.assign_user', version: 9 };
    d.nodes[3] = {
      id: 'comment',
      kind: 'ACTION',
      capability: { key: 'nobody.action.thing', version: 1 },
      config: {},
    };
    d.nodes[1].kind = 'ACTION';
    const c = codes(
      validateAgainstRegistry(d, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
    );
    expect(c).toEqual(
      expect.arrayContaining([
        'CAPABILITY_VERSION_UNKNOWN',
        'CAPABILITY_UNKNOWN',
        'CAPABILITY_KIND_MISMATCH',
      ]),
    );

    const s = studioDefinition();
    s.nodes[2] = {
      id: 'assign',
      kind: 'ACTION',
      capability: { key: 'tasks.action.update_priority', version: 1 },
      config: { priority: 'SOMEDAY', extra: true },
    };
    s.nodes[3].config = {};
    const c2 = codes(
      validateAgainstRegistry(s, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
    );
    expect(c2).toEqual(
      expect.arrayContaining([
        'CONFIG_FIELD_TYPE',
        'CONFIG_FIELD_UNKNOWN',
        'CONFIG_FIELD_REQUIRED',
      ]),
    );

    const cond = studioDefinition();
    cond.nodes[1].config = {
      logicalOperator: 'AND',
      conditions: [{ field: 'salary', operator: 'LIKE', value: 1 }],
    };
    expect(
      codes(
        validateAgainstRegistry(cond, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
      ),
    ).toEqual(expect.arrayContaining(['CONDITION_FIELD_UNKNOWN', 'CONDITION_OPERATOR_UNKNOWN']));
  });

  it('refuses WhatsApp delivery and Studio-only steps where no billing contract or legacy executor exists', () => {
    const legacy = fromLegacyConfig(
      {
        trigger: { triggerType: 'TASK_CREATED' },
        conditions: null,
        actions: [{ actionType: 'SEND_NOTIFICATION', config: { channels: ['WHATSAPP'] } }],
      },
      {},
      registry,
    );
    expect(
      codes(
        validateAgainstRegistry(legacy, registry, { mode: 'CONFIGURE', engine: 'LEGACY' }).issues,
      ),
    ).toContain('BILLING_CONTRACT_MISSING');
    const unmapped = fromLegacyConfig(
      {
        trigger: { triggerType: 'TASK_CREATED' },
        conditions: null,
        actions: [{ actionType: 'POST_TO_SLACK', config: {} }],
      },
      {},
      registry,
    );
    expect(
      codes(
        validateAgainstRegistry(unmapped, registry, { mode: 'CONFIGURE', engine: 'LEGACY' }).issues,
      ),
    ).toContain('CAPABILITY_NOT_IN_LEGACY_ENGINE');
    const ai = studioDefinition();
    ai.nodes[3] = {
      id: 'comment',
      kind: 'ACTION',
      capability: { key: 'ai.action.generate_text', version: 1 },
      config: { prompt: 'Hi {{trigger.task.title}}' },
    };
    expect(
      codes(
        validateAgainstRegistry(ai, registry, { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
      ),
    ).toEqual([]);
    expect(
      codes(validateAgainstRegistry(ai, registry, { mode: 'PUBLISH', engine: 'STUDIO_V1' }).issues),
    ).toContain('CAPABILITY_UNAVAILABLE');
  });
});

describe('Automation Studio foundation — filtered capability contract', () => {
  const WS = 'ws-1';
  const roles: Record<string, Set<string>> = {
    owner: new Set(Object.values(PermissionKey)),
    viewer: new Set([PermissionKey.AUTOMATION_READ, PermissionKey.TASK_READ]),
    manager: new Set([
      PermissionKey.AUTOMATION_READ,
      PermissionKey.AUTOMATION_MANAGE,
      PermissionKey.TASK_READ,
      PermissionKey.TASK_UPDATE,
    ]),
  };
  const walletTouched: string[] = [];
  const failOnWallet = new Proxy(
    {},
    {
      get: (_t, prop) => () => {
        walletTouched.push(String(prop));
        throw new Error('wallet must not be touched');
      },
    },
  );
  const prisma = {
    wallet: failOnWallet,
    walletTransaction: failOnWallet,
    usageRecord: failOnWallet,
    usageCounter: failOnWallet,
  };
  const authz = {
    can: jest.fn(async (user: string, perm: string) => roles[user]?.has(perm) ?? false),
    assertPermission: jest.fn(async (user: string, perm: string) => {
      if (!roles[user]?.has(perm))
        throw Object.assign(new Error('PERMISSION_DENIED'), { status: 403 });
    }),
  };
  const entitlement = (modules: string[], access: 'FULL' | 'READ_ONLY' = 'FULL') => ({
    forWorkspace: jest.fn(async () => ({ modules: new Set(modules), access })),
  });
  const service = (ent: ReturnType<typeof entitlement>) =>
    new AutomationFoundationService(prisma as never, authz as never, coreRegistry(), ent as never);

  it('shows each role only what it may configure', async () => {
    const full = service(entitlement(['automation', 'ai', 'tasks']));
    const owner = await full.describeCapabilities('owner', WS);
    const viewer = await full.describeCapabilities('viewer', WS);
    const manager = await full.describeCapabilities('manager', WS);
    const keys = (c: { capabilities: Array<{ key: string }> }) => c.capabilities.map((x) => x.key);
    expect(keys(owner)).toEqual(
      expect.arrayContaining(['tasks.action.assign_user', 'ai.action.generate_text']),
    );
    expect(keys(viewer)).toEqual([]); // no automation.manage: nothing to configure
    expect(keys(manager)).toEqual(
      expect.arrayContaining(['tasks.trigger.task_created', 'tasks.action.update_status']),
    );
    expect(keys(manager)).not.toContain('tasks.action.assign_user'); // needs task.assign
    expect(keys(manager)).not.toContain('ai.action.generate_text'); // needs ai.use
    await expect(full.describeCapabilities('stranger', WS)).rejects.toThrow('PERMISSION_DENIED');
    const status = owner.capabilities.find((c) => c.key === 'tasks.action.update_status');
    expect(status?.availability).toEqual({ state: 'AVAILABLE', reasons: [] });
    expect(owner.capabilities.some((c) => 'validateConfig' in c)).toBe(false);
    const ai = owner.capabilities.find((c) => c.key === 'ai.action.generate_text');
    expect(ai?.availability.state).toBe('UNAVAILABLE');
    expect(ai?.availability.reasons).toContain('BILLING_CONTRACT_MISSING');
  });

  it('marks capabilities unavailable per workspace plan and access state', async () => {
    const noModule = await service(entitlement(['tasks'])).describeCapabilities('owner', WS);
    expect(
      noModule.capabilities.find((c) => c.key === 'tasks.action.update_status')?.availability
        .reasons,
    ).toEqual(['MODULE_NOT_ENTITLED']);
    const readOnly = await service(entitlement(['automation'], 'READ_ONLY')).describeCapabilities(
      'owner',
      WS,
    );
    expect(readOnly.capabilities.every((c) => c.availability.state === 'UNAVAILABLE')).toBe(true);
    expect(
      readOnly.capabilities.find((c) => c.key === 'tasks.action.update_status')?.availability
        .reasons,
    ).toEqual(['WORKSPACE_READ_ONLY']);
  });

  it('never reads or writes the wallet while describing or validating', async () => {
    const s = service(entitlement(['automation']));
    await s.describeCapabilities('owner', WS);
    const lookup = await s.availabilityLookup('owner', WS);
    validateAgainstRegistry(studioDefinition(), coreRegistry(), {
      mode: 'PUBLISH',
      engine: 'STUDIO_V1',
      availability: lookup,
    });
    expect(walletTouched).toEqual([]);
  });
});

describe('Automation Studio foundation — event envelope', () => {
  const base = {
    eventId: 'evt-1',
    eventType: 'task.created',
    eventVersion: 1,
    occurredAt: '2026-12-05T10:00:00.000Z',
    workspaceId: 'ws-1',
    organizationId: 'org-1',
    actorId: 'user-1',
    resourceType: 'TASK',
    resourceId: 'task-1',
    resourceVersion: 3,
    correlationId: 'corr-1',
    data: { _chainDepth: 2, _causationEventId: 'evt-0', title: 'not copied' },
  };

  it('builds a typed envelope with identity and references only', () => {
    const { envelope } = toAutomationEnvelope(base);
    expect(envelope).toEqual<AutomationEventEnvelope>({
      schemaVersion: 1,
      workspaceId: 'ws-1',
      organizationId: 'org-1',
      sourceEventId: 'evt-1',
      sourceEventType: 'task.created',
      sourceEventVersion: 1,
      occurredAt: '2026-12-05T10:00:00.000Z',
      actorId: 'user-1',
      resource: { type: 'task', id: 'task-1', version: 3 },
      correlationId: 'corr-1',
      causationId: 'evt-0',
      chainDepth: 2,
      // Part 5 (DEC-246): the rule and run whose step caused the event; null for events no automation caused
      originRuleId: null,
      originRunId: null,
    });
    expect(JSON.stringify(envelope)).not.toContain('not copied');
  });

  it('refuses events that cannot drive an automation', () => {
    expect(toAutomationEnvelope({ ...base, workspaceId: 'global' }).problem).toBe('GLOBAL_EVENT');
    expect(toAutomationEnvelope({ ...base, workspaceId: '' }).problem).toBe('WORKSPACE_MISSING');
    expect(toAutomationEnvelope({ ...base, eventId: '' }).problem).toBe('EVENT_ID_MISSING');
    expect(toAutomationEnvelope({ ...base, resourceId: '' }).problem).toBe('RESOURCE_MISSING');
    expect(toAutomationEnvelope({ ...base, occurredAt: 'yesterday' }).problem).toBe(
      'OCCURRED_AT_INVALID',
    );
    const noCorr = toAutomationEnvelope({ ...base, correlationId: null, data: {} }).envelope;
    expect(noCorr?.correlationId).toBe('evt-1');
    expect(noCorr?.chainDepth).toBe(0);
  });
});
