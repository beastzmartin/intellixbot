import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import { RUNTIME_CAPABILITIES } from '../../src/modules/automations/runtime/runtime-capabilities';
import {
  domainActionDescriptors,
  domainTriggerDescriptors,
} from '../../src/modules/automations/domain/domain-pack';
import { channelDescriptors } from '../../src/modules/automations/channels/channel-pack';
import { validateAgainstRegistry } from '../../src/modules/automations/foundation/definition-validator';
import {
  WorkflowDefinition,
  WorkflowNode,
} from '../../src/modules/automations/foundation/workflow-definition';
import {
  capabilityRefusal,
  effectiveControls,
  onAccessList,
  parseControlSettings,
  scheduleIntervalMinutes,
} from '../../src/modules/automations/governance/controls';
import {
  BUILT_IN_TEMPLATES,
  instantiateTemplate,
  templateFromDefinition,
} from '../../src/modules/automations/governance/templates';
import { simulateWorkflow, SimHooks } from '../../src/modules/automations/governance/simulator';
import {
  assertNotSimulated,
  runSimulated,
  SimulationSideEffectError,
} from '../../src/common/simulation/simulation-guard';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const D1 = '33333333-3333-4333-8333-333333333333';
const P1 = '44444444-4444-4444-8444-444444444444';

const registry = () => {
  const r = new AutomationCapabilityRegistry();
  r.registerMany(CORE_AUTOMATION_CAPABILITIES);
  r.registerMany(RUNTIME_CAPABILITIES);
  r.registerMany(domainTriggerDescriptors());
  r.registerMany(domainActionDescriptors({ tasks: true, notifications: true, reports: true }));
  r.registerMany(channelDescriptors({ notifications: true, calendar: true }));
  return r;
};
const node = (
  id: string,
  kind: WorkflowNode['kind'],
  key: string,
  config = {},
  extra = {},
): WorkflowNode => ({
  id,
  kind,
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
const def = (
  nodes: WorkflowNode[],
  edges: ReturnType<typeof edge>[],
  scope: { type: string; id: string | null } = { type: 'WORKSPACE', id: null },
) =>
  ({
    schemaVersion: 1,
    scope,
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes,
    edges,
  }) as WorkflowDefinition;

describe('Automation Studio Part 7 — governance controls (pure)', () => {
  it('refuses unknown keys, out-of-range limits and controls of another layer', () => {
    const r = parseControlSettings(
      {
        maxActiveRules: -1,
        typo: 1,
        runRetentionDays: 30,
        builderAccess: { roleKeys: ['ADMIN'] },
        allowedChannels: ['FAX'],
      },
      'WORKSPACE',
    );
    expect(r.issues.map((i) => `${i.path}:${i.code}`).sort()).toEqual([
      'allowedChannels:CONTROL_INVALID',
      'maxActiveRules:CONTROL_INVALID',
      'runRetentionDays:CONTROL_SCOPE',
      'typo:CONTROL_UNKNOWN',
    ]);
    expect(r.settings.builderAccess).toEqual({
      roleKeys: ['ADMIN'],
      userIds: [],
      departmentIds: [],
    });
    expect(parseControlSettings({ lowBalanceBehavior: 'PAUSE' }, 'GLOBAL').issues[0].code).toBe(
      'CONTROL_SCOPE',
    );
  });

  it('merges platform, per-workspace platform and workspace layers: most restrictive wins', () => {
    const e = effectiveControls({
      global: {
        settings: {
          maxActiveRules: 50,
          allowedModules: ['tasks', 'notifications', 'ai'],
          minScheduleIntervalMinutes: 15,
          runRetentionDays: 90,
        },
        executionPaused: false,
        executionPausedReason: null,
        spendPaused: true,
        spendPausedReason: 'provider incident',
      },
      workspace: {
        platformSettings: { maxActiveRules: 10, blockedCapabilities: ['ai.action.classify'] },
        settings: {
          maxActiveRules: 20,
          allowedModules: ['tasks', 'ai'],
          minScheduleIntervalMinutes: 60,
          allowedChannels: ['IN_APP'],
        },
        executionPaused: true,
        executionPausedBy: 'WORKSPACE',
        executionPausedReason: 'month end',
      },
    });
    expect(e.maxActiveRules).toBe(10);
    expect(e.limitedBy.maxActiveRules).toBe('WORKSPACE_PLATFORM');
    expect(e.allowedModules).toEqual(['tasks', 'ai']);
    expect(e.minScheduleIntervalMinutes).toBe(60);
    expect(e.blockedCapabilities).toEqual(['ai.action.classify']);
    expect(e.executionPaused).toBe(true);
    expect(e.executionPausedBy).toBe('WORKSPACE');
    expect(e.spendPaused).toBe(true);
    expect(e.runRetentionDays).toBe(90);
    expect(capabilityRefusal(e, { key: 'ai.action.classify' })).toBe(
      'CAPABILITY_BLOCKED_BY_POLICY',
    );
    expect(capabilityRefusal(e, { key: 'notifications.action.send_message' })).toBe(
      'MODULE_BLOCKED_BY_POLICY',
    );
    expect(capabilityRefusal(e, { key: 'flow.delay' })).toBeNull();
    expect(capabilityRefusal(e, { key: 'tasks.action.add_comment' })).toBeNull();
    expect(capabilityRefusal({ ...e, enabled: false }, { key: 'flow.delay' })).toBe(
      'AUTOMATIONS_DISABLED',
    );
    // A platform pause outranks a workspace pause (only the platform can lift it)
    const p = effectiveControls({
      global: {
        settings: {},
        executionPaused: true,
        executionPausedReason: 'incident',
        spendPaused: false,
        spendPausedReason: null,
      },
      workspace: null,
    });
    expect([p.executionPaused, p.executionPausedBy, p.executionPausedReason]).toEqual([
      true,
      'PLATFORM',
      'incident',
    ]);
  });

  it('access lists admit by user, role or department; an empty list admits nobody', () => {
    const list = { roleKeys: ['MANAGER'], userIds: [U1], departmentIds: [D1] };
    expect(onAccessList(list, { userId: U1, roleKeys: [], departmentIds: [] })).toBe(true);
    expect(onAccessList(list, { userId: U2, roleKeys: ['MANAGER'], departmentIds: [] })).toBe(true);
    expect(onAccessList(list, { userId: U2, roleKeys: ['MEMBER'], departmentIds: [D1] })).toBe(
      true,
    );
    expect(onAccessList(list, { userId: U2, roleKeys: ['MEMBER'], departmentIds: [] })).toBe(false);
    expect(
      onAccessList(
        { roleKeys: [], userIds: [], departmentIds: [] },
        { userId: U1, roleKeys: ['OWNER'], departmentIds: [] },
      ),
    ).toBe(false);
  });

  it('measures schedule intervals', () => {
    expect(scheduleIntervalMinutes({ kind: 'RECURRING', every: 'MINUTE', interval: 5 })).toBe(5);
    expect(scheduleIntervalMinutes({ kind: 'RECURRING', every: 'HOUR', interval: 2 })).toBe(120);
    expect(scheduleIntervalMinutes({ kind: 'ONCE', at: '2027-01-01T00:00:00Z' })).toBeNull();
  });
});

describe('Automation Studio Part 7 — templates (pure)', () => {
  const r = registry();
  const descriptorOf = (n: WorkflowNode) => r.get(n.capability.key, n.capability.version);

  it('built-in templates are valid workflows of registered capabilities', () => {
    expect(BUILT_IN_TEMPLATES.map((t) => t.key)).toEqual([
      'builtin.overdue_escalation',
      'builtin.approval_reminder',
      'builtin.low_balance_alert',
    ]);
    for (const t of BUILT_IN_TEMPLATES) {
      const v = validateAgainstRegistry(t.definition, r, {
        mode: 'CONFIGURE',
        engine: 'STUDIO_V1',
      });
      expect({ key: t.key, errors: v.issues.filter((i) => i.severity === 'ERROR') }).toEqual({
        key: t.key,
        errors: [],
      });
      // Nothing workspace-specific travels in a template
      expect(templateFromDefinition(t.definition, descriptorOf).placeholders).toEqual([]);
    }
  });

  it('turns workspace ids into placeholders, keeps variables and drops privileged values', () => {
    const d = def(
      [
        node('t', 'TRIGGER', 'tasks.trigger.task_overdue'),
        node('m', 'ACTION', 'notifications.action.send_message', {
          channels: ['IN_APP'],
          memberIds: [U1, U2],
          memberFromTrigger: '{{trigger.actor.id}}',
          title: 'x',
          message: 'y',
          connectionId: 'conn-123',
        }),
      ],
      [edge('t', 'm')],
      { type: 'PROJECT', id: P1 },
    );
    const shape = templateFromDefinition(d, descriptorOf);
    const m = shape.definition.nodes[1].config;
    expect(m.memberIds).toBeUndefined();
    expect(m.connectionId).toBeUndefined();
    expect(m.memberFromTrigger).toBe('{{trigger.actor.id}}');
    expect(shape.stripped).toEqual(['m.connectionId']);
    expect(shape.placeholders.map((p) => [p.key, p.entity])).toEqual([
      ['m.memberIds', 'user'],
      ['scope.id', 'project'],
    ]);
    expect(shape.definition.scope).toEqual({ type: 'PROJECT', id: null });
    expect(JSON.stringify(shape.definition)).not.toContain(U1);

    const filled = instantiateTemplate(shape, { 'm.memberIds': [U2], 'scope.id': P1 });
    expect(filled.unresolved).toEqual([]);
    expect(filled.definition.nodes[1].config.memberIds).toEqual([U2]);
    expect(filled.definition.scope).toEqual({ type: 'PROJECT', id: P1 });
    const bad = instantiateTemplate(shape, { 'm.memberIds': ['not-a-uuid'], 'other.key': U1 });
    expect(bad.invalid.sort()).toEqual(['m.memberIds', 'other.key']);
    // A missing scope falls back to workspace scope so the draft is still usable
    const noScope = instantiateTemplate(shape, {});
    expect(noScope.unresolved).toEqual(['scope.id']);
    expect(noScope.definition.scope).toEqual({ type: 'WORKSPACE', id: null });
  });
});

describe('Automation Studio Part 7 — Testing Studio simulator (pure)', () => {
  const r = registry();
  const calls: string[] = [];
  const hooks = (over: Partial<SimHooks> = {}): SimHooks => ({
    descriptorOf: (n) => r.get(n.capability.key, n.capability.version),
    policyRefusal: async () => null,
    price: async (n, d) => {
      calls.push(`price:${n.id}`);
      return d.billing.mode === 'SERVICE_METERED'
        ? { kind: 'SERVICE_METERED', meterKey: d.billing.meterKey, owner: d.billing.owner }
        : { kind: 'NONE' };
    },
    lowBalanceBehavior: null,
    ...over,
  });
  const flow = def(
    [
      node('t', 'TRIGGER', 'automations.trigger.manual', { resourceType: 'TASK' }),
      node('isHigh', 'CONDITION', 'core.condition.expression', {
        expression: { path: 'task.priority', operator: 'EQUALS', value: 'HIGH' },
      }),
      node('hi', 'ACTION', 'tasks.action.add_comment', { content: 'High {{trigger.task.title}}' }),
      node('lo', 'ACTION', 'tasks.action.add_comment', { content: 'Low' }),
      node('end', 'ACTION', 'tasks.action.add_comment', { content: 'done' }),
    ],
    [
      edge('t', 'isHigh'),
      edge('isHigh', 'hi', 'true'),
      edge('isHigh', 'lo', 'false'),
      edge('hi', 'end'),
      edge('lo', 'end'),
    ],
  );
  const req = (priority: string) => ({
    def: flow,
    definitionHash: 'h',
    context: { trigger: { 'task.title': 'Ship' } },
    task: { priority, assignments: [], customValues: [] },
    now: new Date('2027-01-04T10:00:00Z'),
    calendar: null,
  });

  it('takes the branch a live run would take, joins like the worker and labels everything simulated', async () => {
    const hi = await simulateWorkflow(req('HIGH'), hooks());
    expect(hi.branches).toEqual([{ nodeId: 'isHigh', port: 'true' }]);
    expect(hi.steps.find((s) => s.nodeId === 'lo')?.status).toBe('NOT_REACHED');
    expect(hi.steps.find((s) => s.nodeId === 'end')?.status).toBe('WOULD_RUN');
    expect(hi.steps.find((s) => s.nodeId === 'hi')?.input).toEqual({ content: 'High Ship' });
    expect(hi.steps.every((s) => s.simulated)).toBe(true);
    expect([hi.simulated, hi.sideEffects, hi.outcome]).toEqual([true, 'NONE', 'WOULD_SUCCEED']);
    const lo = await simulateWorkflow(req('LOW'), hooks());
    expect(lo.branches).toEqual([{ nodeId: 'isHigh', port: 'false' }]);
    expect(lo.skipped).toEqual(['hi']);
  });

  it('is replayable: same input and scenario time give the same fingerprint', async () => {
    const a = await simulateWorkflow(req('HIGH'), hooks());
    const b = await simulateWorkflow(req('HIGH'), hooks());
    const c = await simulateWorkflow(req('LOW'), hooks());
    expect(a.fingerprint).toBe(b.fingerprint);
    expect(a.fingerprint).not.toBe(c.fingerprint);
  });

  it('applies the funds policy and governance refusals the worker would', async () => {
    const paid = def(
      [
        node('t', 'TRIGGER', 'automations.trigger.manual', { resourceType: 'TASK' }),
        node(
          'send',
          'ACTION',
          'tasks.action.add_comment',
          { content: 'x' },
          { runtime: { onInsufficientFunds: 'FALLBACK' } },
        ),
        node('fb', 'ACTION', 'tasks.action.add_comment', { content: 'fallback' }),
        node('after', 'ACTION', 'tasks.action.add_comment', { content: 'after' }),
      ],
      [edge('t', 'send'), edge('send', 'fb', 'fallback'), edge('send', 'after')],
    );
    const broke = hooks({
      price: async (n) => ({
        kind: 'CHARGEABLE',
        amountMinor: 50,
        currency: 'INR',
        fundsRefusal: n.id === 'send' ? 'INSUFFICIENT_FUNDS' : null,
      }),
    });
    const fb = await simulateWorkflow({ ...req('HIGH'), def: paid }, broke);
    expect(fb.steps.find((s) => s.nodeId === 'send')).toMatchObject({
      status: 'WOULD_RUN',
      port: 'fallback',
      reason: 'INSUFFICIENT_FUNDS',
    });
    expect(fb.steps.find((s) => s.nodeId === 'fb')?.status).toBe('WOULD_RUN');
    expect(fb.steps.find((s) => s.nodeId === 'after')?.status).toBe('NOT_REACHED');

    const pausedDef = {
      ...paid,
      nodes: paid.nodes.map((n) => (n.id === 'send' ? { ...n, runtime: {} } : n)),
    };
    const paused = await simulateWorkflow({ ...req('HIGH'), def: pausedDef }, broke);
    expect(paused.outcome).toBe('WOULD_PAUSE');
    expect(paused.steps.find((s) => s.nodeId === 'after')?.status).toBe('WOULD_NOT_RUN');

    const ok = await simulateWorkflow(
      { ...req('HIGH'), def: pausedDef },
      hooks({
        price: async () => ({
          kind: 'CHARGEABLE',
          amountMinor: 50,
          currency: 'INR',
          fundsRefusal: null,
        }),
      }),
    );
    expect(ok.cost.chargeable).toEqual([{ currency: 'INR', amountMinor: 100 }]);

    const blocked = await simulateWorkflow(
      req('HIGH'),
      hooks({ policyRefusal: async (n) => (n.id === 'hi' ? 'MESSAGE_QUOTA_EXCEEDED' : null) }),
    );
    expect(blocked.outcome).toBe('WOULD_FAIL');
    expect(blocked.steps.find((s) => s.nodeId === 'hi')).toMatchObject({
      status: 'WOULD_FAIL',
      reason: 'MESSAGE_QUOTA_EXCEEDED',
    });
    expect(blocked.steps.find((s) => s.nodeId === 'end')?.status).toBe('WOULD_NOT_RUN');
  });

  it('the simulation boundary throws on any side effect and is invisible outside', async () => {
    await expect(
      runSimulated(async () => assertNotSimulated('wallet.reserve')),
    ).rejects.toBeInstanceOf(SimulationSideEffectError);
    expect(() => assertNotSimulated('wallet.reserve')).not.toThrow();
  });
});
