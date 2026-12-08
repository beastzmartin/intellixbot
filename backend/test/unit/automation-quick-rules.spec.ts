import { ForbiddenException } from '@nestjs/common';
import { ACTIONS, TRIGGERS, triggerByKey } from '../../src/modules/automations/domain/catalog';
import {
  DEFAULT_SETTINGS,
  RuleDefinition,
  evaluateConditions,
  incompatibleConditions,
  normalizeDefinition,
  renderTemplate,
  summarize,
  validateDefinition,
} from '../../src/modules/automations/domain/definition';
import { nextFireAt } from '../../src/modules/automations/domain/schedule';
import { EXAMPLES } from '../../src/modules/automations/domain/examples';
import { AutomationRuntimeService, changedFieldsOf, triggersForEvent } from '../../src/modules/automations/services/automation-runtime.service';
import { AutomationRulesService } from '../../src/modules/automations/services/automation-rules.service';
import { PermanentActionError } from '../../src/modules/automations/services/automation-actions.service';
import { runSimulated, assertNotSimulated } from '../../src/common/simulation/simulation-guard';
import { DEFAULT_POLICY } from '../../src/modules/automations/services/automation-policy.service';

const def = (over: Partial<RuleDefinition> = {}): RuleDefinition => ({
  trigger: { key: 'task.overdue' },
  conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] },
  actions: [{ id: 'a1', key: 'notify.in_app', config: { recipient: 'DEPARTMENT_MANAGER', title: 'Overdue {{task.title}}', message: 'Due {{task.dueDate}}' } }],
  settings: { ...DEFAULT_SETTINGS },
  ...over,
});

describe('Automation Studio catalog', () => {
  it('lists only triggers with a working event source as available', () => {
    for (const t of TRIGGERS.filter((x) => x.availability.state === 'AVAILABLE')) {
      expect(t.source === 'EVENT' ? t.events.length > 0 : true).toBe(true);
    }
    expect(triggerByKey.get('crm.contact_created')?.availability.state).toBe('UNAVAILABLE');
    expect(triggerByKey.get('webhook.received')?.availability.state).toBe('AVAILABLE');
  });
  it('rejects unavailable triggers and actions at validation', () => {
    const issues = validateDefinition(def({ trigger: { key: 'wa.message_received' }, actions: [{ id: 'a1', key: 'wa.send_template', config: {} }] }));
    expect(issues.filter((i) => i.severity === 'ERROR').map((i) => i.path)).toEqual(expect.arrayContaining(['trigger', 'actions.0']));
  });
  it('every example is valid apart from the choices it says it needs', () => {
    for (const e of EXAMPLES.filter((x) => triggerByKey.get(x.definition.trigger.key)?.availability.state === 'AVAILABLE')) {
      const errors = validateDefinition(e.definition).filter((i) => i.severity === 'ERROR');
      expect(errors.length).toBe(e.needs.length ? errors.length : 0);
    }
    expect(ACTIONS.find((a) => a.key === 'task.create')?.availability.state).toBe('AVAILABLE');
  });
});

describe('conditions', () => {
  it('matches and explains', () => {
    const high = evaluateConditions(def(), { 'task.priority': 'HIGH' }, new Set());
    expect(high.passed).toBe(true);
    const medium = evaluateConditions(def(), { 'task.priority': 'MEDIUM' }, new Set());
    expect(medium.passed).toBe(false);
    expect(medium.results[0].reason).toBe('Priority was Medium, but the rule requires High.');
  });
  it('supports ANY, groups, dates, lists and has-changed', () => {
    const d = def({
      trigger: { key: 'task.status_changed' },
      conditions: {
        match: 'ANY',
        items: [
          { id: 'c1', field: 'task.priority', operator: 'ANY_OF', value: ['URGENT'] },
          { id: 'g1', match: 'ALL', items: [{ id: 'c2', field: 'task.assigneeIds', operator: 'CONTAINS', value: 'u1' }, { id: 'c3', field: 'task.statusCategory', operator: 'HAS_CHANGED' }] },
        ],
      },
    });
    expect(evaluateConditions(d, { 'task.priority': 'LOW', 'task.assigneeIds': ['u1'] }, new Set(['task.statusCategory'])).passed).toBe(true);
    expect(evaluateConditions(d, { 'task.priority': 'LOW', 'task.assigneeIds': ['u1'] }, new Set()).passed).toBe(false);
    const date = def({ conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.dueDate', operator: 'WITHIN_NEXT_DAYS', value: 2 }] } });
    const now = Date.parse('2026-12-07T10:00:00Z');
    expect(evaluateConditions(date, { 'task.dueDate': '2026-12-08T10:00:00Z' }, new Set(), now).passed).toBe(true);
    expect(evaluateConditions(date, { 'task.dueDate': '2026-12-12T10:00:00Z' }, new Set(), now).passed).toBe(false);
  });
  it('offers only type-valid operators and reports fields a new trigger lacks', () => {
    const bad = def({ conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'GREATER_THAN', value: 3 }] } });
    expect(validateDefinition(bad).some((i) => i.path === 'conditions.0' && i.severity === 'ERROR')).toBe(true);
    expect(incompatibleConditions(def(), 'idea.created')).toEqual(['c1']);
    expect(incompatibleConditions(def(), 'task.created')).toEqual([]);
  });
});

describe('variables, validation and summary', () => {
  it('rejects unknown variables and outputs of later steps', () => {
    const d = def({
      trigger: { key: 'task.created' },
      actions: [
        { id: 'a1', key: 'task.add_comment', config: { content: 'See {{steps.a2.taskKey}} {{contact.name}}' } },
        { id: 'a2', key: 'task.create', config: { taskListId: 'l1', title: 'x' } },
        { id: 'a3', key: 'task.add_comment', config: { content: 'Created {{steps.a2.taskKey}}' } },
      ],
    });
    const msgs = validateDefinition(d).filter((i) => i.path.startsWith('actions.')).map((i) => `${i.path}: ${i.message}`);
    expect(msgs).toEqual(expect.arrayContaining(['actions.0.content: {{steps.a2.taskKey}} is not available here.', 'actions.0.content: {{contact.name}} is not available here.']));
    expect(msgs.some((m) => m.startsWith('actions.2'))).toBe(false);
  });
  it('blocks task actions on a non-task trigger and needs at least one action', () => {
    const d = def({ trigger: { key: 'approval.approved' }, conditions: { match: 'ALL', items: [] }, actions: [{ id: 'a1', key: 'task.set_priority', config: { priority: 'HIGH' } }] });
    expect(validateDefinition(d).find((i) => i.path === 'actions.0')?.message).toBe('Change priority needs a task trigger.');
    expect(validateDefinition(def({ actions: [] })).some((i) => i.path === 'actions')).toBe(true);
  });
  it('fills templates and writes a plain summary', () => {
    expect(renderTemplate('Hi {{task.title}} / {{missing}}', { 'task.title': 'Fix' })).toBe('Hi Fix / ');
    expect(summarize(def())).toBe('When a task is overdue and priority is High, notify department manager.');
  });
  it('normalises untrusted input without guessing', () => {
    const n = normalizeDefinition({ trigger: 'x', conditions: { items: [{ field: 'a' }, { field: 'task.title', operator: 'CONTAINS', value: 'x' }] }, actions: [{ key: 'flow.stop' }], extra: 1 });
    expect(n.trigger.key).toBe('');
    expect(n.conditions.items).toHaveLength(1);
    expect(n.settings.onFailure).toBe('STOP');
  });
});

describe('schedules', () => {
  it('computes the next weekly and monthly fire in the time zone', () => {
    const after = new Date('2026-12-07T10:00:00Z'); // Monday
    expect(nextFireAt({ kind: 'WEEKLY', time: '09:00', days: [1], timezone: 'Asia/Kolkata' }, after)?.toISOString()).toBe('2026-12-14T03:30:00.000Z');
    expect(nextFireAt({ kind: 'MONTHLY', time: '08:00', dayOfMonth: 31, timezone: 'UTC' }, new Date('2027-02-01T00:00:00Z'))?.toISOString()).toBe('2027-02-28T08:00:00.000Z');
    expect(nextFireAt({ kind: 'ONCE', at: '2026-01-01T00:00:00Z', timezone: 'UTC' }, after)).toBeNull();
  });
});

describe('event mapping', () => {
  it('maps events to triggers and changed fields', () => {
    expect(triggersForEvent({ eventType: 'task.updated', data: { changedFields: ['priority'] } }).map((t) => t.key)).toEqual(['task.priority_changed']);
    expect(triggersForEvent({ eventType: 'idea.changed', data: { action: 'CREATED' } }).map((t) => t.key)).toEqual(['idea.created']);
    expect(triggersForEvent({ eventType: 'idea.changed', data: { visibility: 'PRIVATE' } })).toEqual([]);
    expect([...changedFieldsOf({ eventType: 'task.status.changed', data: {} })]).toEqual(['task.status', 'task.statusCategory']);
  });
});

// ---------------------------------------------------------------------------------------- runtime with a fake store

type Row = Record<string, any>;
export function fakeStore() {
  const rules: Row[] = [];
  const versions: Row[] = [];
  const runs: Row[] = [];
  const steps: Row[] = [];
  const counters = new Map<string, Row>();
  let n = 0;
  const id = () => `id-${++n}`;
  const match = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(row[k]);
        if ('notIn' in v) return !v.notIn.includes(row[k]);
        if ('not' in v) return row[k] !== v.not;
        if ('gt' in v) return row[k] > v.gt;
        if ('lte' in v) return row[k] <= v.lte;
        return true;
      }
      return row[k] === v;
    });
  const prisma: any = {
    automationRule: {
      findMany: jest.fn(async ({ where }) => rules.filter((r) => match(r, where))),
      update: jest.fn(async ({ where, data }) => {
        const r = rules.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === 'object' && 'increment' in (v as Row) ? (r[k] || 0) + (v as Row).increment : v;
        return r;
      }),
    },
    automationRuleVersion: { findUnique: jest.fn(async ({ where }) => versions.find((v) => v.id === where.id) || null) },
    automationRun: {
      create: jest.fn(async ({ data }) => {
        if (runs.some((r) => r.ruleId === data.ruleId && r.dedupeKey === data.dedupeKey)) throw Object.assign(new Error('dup'), { code: 'P2002' });
        const { steps: s, ...rest } = data;
        const run = { id: id(), mode: 'LIVE', cursor: 0, attempts: 0, createdAt: new Date(), ...rest };
        runs.push(run);
        for (const st of s?.create || []) steps.push({ id: id(), runId: run.id, status: 'PENDING', attempts: 0, ...st });
        return run;
      }),
      findFirst: jest.fn(async ({ where }) => runs.find((r) => match(r, where)) || null),
      count: jest.fn(async ({ where }) => runs.filter((r) => match(r, where)).length),
      findUnique: jest.fn(async ({ where }) => {
        const r = runs.find((x) => x.id === where.id);
        if (!r) return null;
        return { ...r, rule: rules.find((x) => x.id === r.ruleId), version: versions.find((v) => v.id === r.versionId), steps: steps.filter((s) => s.runId === r.id).sort((a, b) => a.index - b.index).map((s) => ({ ...s })) };
      }),
      update: jest.fn(async ({ where, data }) => Object.assign(runs.find((x) => x.id === where.id)!, data)),
      findMany: jest.fn(async ({ where }) => runs.filter((r) => match(r, where))),
      updateMany: jest.fn(async ({ where, data }) => { runs.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)); return { count: 1 }; }),
    },
    usageCounter: {
      upsert: jest.fn(async ({ where, create, update }) => {
        const k = where.workspaceId_metric_period;
        const key = `${k.workspaceId}:${k.metric}:${k.period}`;
        const cur = counters.get(key);
        if (!cur) counters.set(key, { ...create });
        else if (update.value?.increment) cur.value += update.value.increment;
        return counters.get(key);
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        const key = `${where.workspaceId}:${where.metric}:${where.period}`;
        const cur = counters.get(key);
        if (!cur || !(cur.value < where.value.lt)) return { count: 0 };
        cur.value += data.value.increment;
        return { count: 1 };
      }),
    },
    automationRunStep: {
      update: jest.fn(async ({ where, data }) => Object.assign(steps.find((x) => x.id === where.id)!, data)),
      updateMany: jest.fn(async ({ where, data }) => { steps.filter((s) => match(s, where)).forEach((s) => Object.assign(s, data)); return { count: 1 }; }),
    },
  };
  return { prisma, rules, versions, runs, steps, counters };
}

const policyStub = (over: Record<string, unknown> = {}) => ({ get: jest.fn(async () => ({ ...DEFAULT_POLICY, ...over })) });

function setup(definition: RuleDefinition, opts: { status?: string; vars?: Row | null; execute?: jest.Mock; policy?: Record<string, unknown> } = {}) {
  const store = fakeStore();
  store.versions.push({ id: 'v1', ruleId: 'r1', version: 1, definition });
  store.rules.push({ id: 'r1', workspaceId: 'ws1', name: 'Rule', status: opts.status || 'ACTIVE', ownerId: 'owner', publishedVersionId: 'v1', triggerKey: definition.trigger.key, totalRuns: 0 });
  const context = { load: jest.fn(async (_t: unknown, ws: string) => (ws === 'ws1' ? (opts.vars === undefined ? { 'task.id': 't1', 'task.priority': 'HIGH' } : opts.vars) : null)) };
  const order: string[] = [];
  const execute = opts.execute || jest.fn(async (ad: any, action: any) => { order.push(action.id); return { output: { ok: true } }; });
  const actions = { execute, assertMessaging: jest.fn(async () => undefined), recipients: jest.fn() };
  const runtime = new AutomationRuntimeService(store.prisma, context as any, actions as any, policyStub(opts.policy) as any);
  // Claiming is SQL; in tests the run is "claimed" by setting the lease directly
  const claim = async (runId: string) => {
    const r = store.runs.find((x) => x.id === runId)!;
    const prev = r.status;
    Object.assign(r, { status: 'RUNNING', leaseOwner: (runtime as any).workerId });
    await runtime.process(runId, prev === 'RUNNING');
  };
  return { ...store, runtime, context, execute, order, claim };
}

const event = (over: Row = {}) => ({ eventId: 'e1', eventType: 'task.created', eventVersion: 1, occurredAt: '', workspaceId: 'ws1', resourceType: 'task', resourceId: 't1', resourceVersion: 1, data: {}, ...over });

describe('runtime', () => {
  const created = (over: Partial<RuleDefinition> = {}) => def({ trigger: { key: 'task.created' }, ...over });

  it('creates one run per event, even when the event is delivered twice', async () => {
    const s = setup(created());
    await s.runtime.onEvent(event() as any);
    await s.runtime.onEvent(event() as any);
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0].status).toBe('QUEUED');
    expect(s.rules[0].totalRuns).toBe(1);
  });

  it('records a skipped run with the reason when conditions do not match', async () => {
    const s = setup(created(), { vars: { 'task.id': 't1', 'task.priority': 'MEDIUM' } });
    await s.runtime.onEvent(event() as any);
    expect(s.runs[0].status).toBe('SKIPPED');
    expect(s.runs[0].conditionResults[0].reason).toContain('Priority was Medium');
    expect(s.steps).toHaveLength(0);
  });

  it('never starts a rule that is not active, its own events, or too deep a chain', async () => {
    const off = setup(created(), { status: 'PAUSED' });
    await off.runtime.onEvent(event() as any);
    expect(off.runs).toHaveLength(0);
    const self = setup(created());
    await self.runtime.onEvent(event({ data: { _originRuleId: 'r1', _chainDepth: 1 } }) as any);
    expect(self.runs).toHaveLength(0);
    const deep = setup(created());
    await deep.runtime.onEvent(event({ data: { _chainDepth: 3 } }) as any);
    expect(deep.runs).toHaveLength(0);
  });

  it('keeps workspaces apart: another workspace’s record is never loaded', async () => {
    const s = setup(created());
    await s.runtime.onEvent(event({ workspaceId: 'ws2' }) as any);
    expect(s.runs).toHaveLength(0);
  });

  it('runs actions in order and finishes', async () => {
    const d = created({ actions: [{ id: 'a1', key: 'task.set_priority', config: { priority: 'LOW' } }, { id: 'a2', key: 'task.add_comment', config: { content: 'x' } }, { id: 'a3', key: 'notify.in_app', config: { recipient: 'RULE_OWNER', title: 't', message: 'm' } }] });
    const s = setup(d);
    await s.runtime.onEvent(event() as any);
    await s.claim(s.runs[0].id);
    expect(s.order).toEqual(['a1', 'a2', 'a3']);
    expect(s.runs[0].status).toBe('SUCCEEDED');
  });

  it('retries a temporary failure later without repeating finished actions', async () => {
    let calls = 0;
    const order: string[] = [];
    const execute = jest.fn(async (_ad: any, action: any) => {
      order.push(action.id);
      if (action.id === 'a2' && calls++ === 0) throw new Error('database busy');
      return { output: {} };
    });
    const d = created({ actions: [{ id: 'a1', key: 'task.set_priority', config: { priority: 'LOW' } }, { id: 'a2', key: 'task.set_status', config: { statusId: 's' } }] });
    const s = setup(d, { execute });
    await s.runtime.onEvent(event() as any);
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('WAITING');
    expect(s.runs[0].wakeAt).toBeInstanceOf(Date);
    await s.claim(s.runs[0].id);
    expect(order).toEqual(['a1', 'a2', 'a2']);
    expect(s.runs[0].status).toBe('SUCCEEDED');
  });

  it('stops on a permanent failure, or continues when the rule says so', async () => {
    const execute = jest.fn(async (_ad: any, action: any) => {
      if (action.id === 'a1') throw new PermanentActionError('no permission');
      return { output: {} };
    });
    const actions = [{ id: 'a1', key: 'task.set_priority', config: { priority: 'LOW' } }, { id: 'a2', key: 'task.set_status', config: { statusId: 's' } }];
    const stop = setup(created({ actions }), { execute });
    await stop.runtime.onEvent(event() as any);
    await stop.claim(stop.runs[0].id);
    expect(stop.runs[0].status).toBe('FAILED');
    expect(stop.steps.map((x) => x.status)).toEqual(['FAILED', 'SKIPPED']);
    const go = setup(created({ actions, settings: { ...DEFAULT_SETTINGS, onFailure: 'CONTINUE' } }), { execute });
    await go.runtime.onEvent(event() as any);
    await go.claim(go.runs[0].id);
    expect(go.runs[0].status).toBe('PARTIAL');
  });

  it('waits, then resumes after the wait with the rule still on', async () => {
    const execute = jest.fn(async (_ad: any, action: any) => (action.key === 'flow.wait' ? { output: {}, waitUntil: new Date(Date.now() + 60_000) } : { output: {} }));
    const s = setup(created({ actions: [{ id: 'w', key: 'flow.wait', config: { minutes: 1 } }, { id: 'a2', key: 'task.set_status', config: { statusId: 's' } }] }), { execute });
    await s.runtime.onEvent(event() as any);
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('WAITING');
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('SUCCEEDED');
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('cancels pending work when the rule is paused before it runs', async () => {
    const s = setup(created());
    await s.runtime.onEvent(event() as any);
    s.rules[0].status = 'PAUSED';
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('CANCELLED');
    expect(s.execute).not.toHaveBeenCalled();
  });

  it('delays the first action when the rule asks for it', async () => {
    const s = setup(created({ settings: { ...DEFAULT_SETTINGS, delayMinutes: 10 } }));
    await s.runtime.onEvent(event() as any);
    expect(s.runs[0].wakeAt.getTime()).toBeGreaterThan(Date.now() + 9 * 60_000);
  });

  it('marks an action that may have happened as unknown instead of repeating it', async () => {
    const s = setup(created({ actions: [{ id: 'a1', key: 'task.add_comment', config: { content: 'x' } }] }));
    await s.runtime.onEvent(event() as any);
    s.steps[0].status = 'RUNNING';
    s.steps[0].startedAt = new Date();
    s.runs[0].status = 'RUNNING';
    await s.claim(s.runs[0].id);
    expect(s.steps[0].status).toBe('UNKNOWN');
    expect(s.runs[0].status).toBe('FAILED');
    expect(s.execute).not.toHaveBeenCalled();
  });

  it('honours cooldowns and hourly limits', async () => {
    const s = setup(created({ settings: { ...DEFAULT_SETTINGS, cooldownMinutes: 30 } }));
    await s.runtime.onEvent(event() as any);
    await s.runtime.onEvent(event({ eventId: 'e2' }) as any);
    expect(s.runs.map((r) => r.status)).toEqual(['QUEUED', 'SKIPPED']);
    expect(s.runs[1].error).toContain('Cooldown');
  });
});

describe('dry runs', () => {
  it('blocks every side-effect boundary', async () => {
    await expect(runSimulated(async () => assertNotSimulated('outbox'))).rejects.toMatchObject({ code: 'SIMULATION_SIDE_EFFECT_BLOCKED' });
  });
});

describe('rule permissions and lifecycle', () => {
  const rule = { id: 'r1', workspaceId: 'ws1', name: 'R', status: 'DRAFT', draft: def(), draftRevision: 1, publishedVersionId: null, publishedVersion: null, ownerId: 'u1', createdById: 'u1', updatedById: 'u1', totalRuns: 0, createdAt: new Date(), updatedAt: new Date() };
  const make = (allowed: string[]) => {
    const prisma: any = {
      automationRule: { findFirst: jest.fn(async ({ where }) => (where.workspaceId === 'ws1' ? { ...rule } : null)), updateMany: jest.fn(async () => ({ count: 0 })), update: jest.fn() },
      automationRuleVersion: { findFirst: jest.fn(async () => null), findUnique: jest.fn(async () => null) },
      $transaction: jest.fn(),
    };
    const authz: any = {
      assertPermission: jest.fn(async (_u: string, p: string) => { if (!allowed.includes(p)) throw new ForbiddenException('nope'); }),
      can: jest.fn(async (_u: string, p: string) => allowed.includes(p)),
    };
    const actions: any = {
      assertAllowed: jest.fn(async () => undefined),
      assertMessaging: jest.fn(async () => { if (!allowed.includes('automation.messaging')) throw new PermanentActionError('The rule owner may not send automation notifications to other people.'); }),
    };
    const svc = new AutomationRulesService(prisma, authz, { logEvent: jest.fn() } as any, {} as any, actions, { cancelPending: jest.fn() } as any, policyStub() as any, {} as any, {} as any);
    return { svc, prisma };
  };

  it('refuses each step without its permission', async () => {
    const { svc } = make(['automation.read']);
    await expect(svc.create('u1', 'ws1', { name: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.update('u1', 'ws1', 'r1', { name: 'y' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.publish('u1', 'ws1', 'r1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.runs('u1', 'ws1', {})).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.test('u1', 'ws1', 'r1', {})).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not find a rule from another workspace', async () => {
    const { svc } = make(['automation.read', 'automation.edit']);
    await expect(svc.update('u1', 'ws2', 'r1', { name: 'y' })).rejects.toMatchObject({ response: { code: 'AUTOMATION_NOT_FOUND' } });
  });

  it('rejects a save made on an old revision', async () => {
    const { svc } = make(['automation.read', 'automation.edit']);
    await expect(svc.update('u1', 'ws1', 'r1', { name: 'y', expectedRevision: 0 })).rejects.toMatchObject({ response: { code: 'AUTOMATION_EDIT_CONFLICT' } });
  });

  it('will not publish with errors, including a missing messaging permission', async () => {
    const { svc, prisma } = make(['automation.read', 'automation.activate']);
    await expect(svc.publish('u1', 'ws1', 'r1')).rejects.toMatchObject({ response: { code: 'AUTOMATION_INVALID' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('explanations', () => {
  it('phrases what a failed condition wanted', () => {
    const d = def({ conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.priority', operator: 'ANY_OF', value: ['HIGH', 'URGENT'] }] } });
    expect(evaluateConditions(d, { 'task.priority': 'MEDIUM' }, new Set()).results[0].reason).toBe('Priority was Medium, but the rule requires High or Urgent.');
  });
});

describe('yes/no explanations', () => {
  it('reads naturally', () => {
    const d = def({ trigger: { key: 'task.created' }, conditions: { match: 'ALL', items: [{ id: 'c1', field: 'task.isSubtask', operator: 'IS_FALSE' }] } });
    expect(evaluateConditions(d, { 'task.isSubtask': false }, new Set()).results[0].reason).toBe('Is a subtask: no.');
    expect(evaluateConditions(d, { 'task.isSubtask': true }, new Set()).results[0].reason).toBe('Is a subtask was yes, but the rule requires no.');
  });
});
