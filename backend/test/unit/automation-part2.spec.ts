import { DEFAULT_SETTINGS, RuleDefinition, validateDefinition, summarize } from '../../src/modules/automations/domain/definition';
import { ACTIONS, TRIGGERS, actionByKey, triggerByKey } from '../../src/modules/automations/domain/catalog';
import { integrationExecutor, registerIntegration } from '../../src/modules/automations/domain/registry';
import { receiptAdvances, receiptBlockedFrom } from '../../src/modules/integrations-hub/messaging/whatsapp-cloud.service';
import {
  AutomationActionsService,
  PermanentActionError,
  circuitOpen,
  pickPath,
  recordCircuit,
  renderJsonBody,
  resetCircuits,
} from '../../src/modules/automations/services/automation-actions.service';
import { AutomationWebhooksService, readWebhookPayload, signWebhook } from '../../src/modules/automations/services/automation-webhooks.service';
import { AutomationRuntimeService } from '../../src/modules/automations/services/automation-runtime.service';
import { DEFAULT_POLICY, normalizePolicy } from '../../src/modules/automations/services/automation-policy.service';
import { whatsappPreview } from '../../src/modules/automations/services/automation-rules.service';
import { EXAMPLES } from '../../src/modules/automations/domain/examples';
import { fakeStore } from './automation-quick-rules.spec';

const base = (over: Partial<RuleDefinition> = {}): RuleDefinition => ({
  trigger: { key: 'task.created' },
  conditions: { match: 'ALL', items: [] },
  actions: [],
  settings: { ...DEFAULT_SETTINGS },
  ...over,
});
const errorsAt = (d: RuleDefinition, prefix: string) => validateDefinition(d).filter((i) => i.severity === 'ERROR' && i.path.startsWith(prefix)).map((i) => i.message);

describe('WhatsApp receipts never move backwards', () => {
  it('accepts forward moves only and ignores duplicates', () => {
    expect(receiptAdvances('SENT', 'DELIVERED')).toBe(true);
    expect(receiptAdvances('DELIVERED', 'SENT')).toBe(false); // late "sent" after "delivered"
    expect(receiptAdvances('READ', 'DELIVERED')).toBe(false); // out of order
    expect(receiptAdvances('DELIVERED', 'DELIVERED')).toBe(false); // duplicate callback
    expect(receiptAdvances('SENT', 'FAILED')).toBe(true);
    expect(receiptAdvances('DELIVERED', 'FAILED')).toBe(false);
    expect(receiptAdvances('FAILED', 'READ')).toBe(false);
    expect(receiptBlockedFrom('SENT')).toEqual(['SENT', 'DELIVERED', 'READ', 'FAILED']);
    expect(receiptBlockedFrom('READ')).toEqual(['READ', 'FAILED']);
  });
});

describe('new actions: validation', () => {
  it('webhook: https only, method, reserved headers, JSON body with values', () => {
    const d = base({ actions: [{ id: 'a1', key: 'webhook.send', config: { url: 'http://x.test', method: 'DELETE', headers: { Authorization: 'x', 'X-Ok': '1' }, body: '{"t": {{task.title}}, "bad": }' } }] });
    expect(errorsAt(d, 'actions.0')).toEqual(expect.arrayContaining([
      'Use a full https:// address.',
      'Choose POST, PUT, PATCH or GET.',
      'Header "Authorization" cannot be set here; use a credential.',
      'The body is not valid JSON (put each {{value}} where a JSON value goes, without quotes).',
    ]));
    const ok = base({ actions: [{ id: 'a1', key: 'webhook.send', config: { url: 'https://hooks.example.com/x', method: 'POST', body: '{"title": {{task.title}}, "n": 1}' } }] });
    expect(errorsAt(ok, 'actions.0')).toEqual([]);
  });
  it('WhatsApp: template required, every value from an available variable or non-empty text', () => {
    const d = base({ actions: [{ id: 'a1', key: 'notify.whatsapp', config: { connectionId: 'c', recipient: 'TASK_ASSIGNEES', params: [{ source: 'var', value: 'contact.name' }, { source: 'fixed', value: ' ' }] } }] });
    expect(errorsAt(d, 'actions.0')).toEqual(expect.arrayContaining(['Choose an approved template.', 'Template value 1: {{contact.name}} is not available here.', 'Template value 2 is empty.']));
  });
  it('recipients must fit the trigger; a team needs the team chosen', () => {
    const d = base({ trigger: { key: 'idea.created' }, actions: [{ id: 'a1', key: 'notify.email', config: { recipient: 'APPROVERS', subject: 's', message: 'm' } }, { id: 'a2', key: 'notify.in_app', config: { recipient: 'TEAM', title: 't', message: 'm' } }] });
    expect(errorsAt(d, 'actions.0')).toContain('These recipients do not exist for this trigger.');
    expect(errorsAt(d, 'actions.1')).toContain('Choose the team.');
  });
  it('incoming webhook fields become variables and conditions', () => {
    const d = base({
      trigger: { key: 'webhook.received', config: { webhookFields: [{ name: 'amount', label: 'Amount', type: 'number', required: true }, { name: 'bad name', label: 'x', type: 'text', required: false }] } },
      conditions: { match: 'ALL', items: [{ id: 'c1', field: 'webhook.amount', operator: 'GREATER_THAN', value: 100 }] },
      actions: [{ id: 'a1', key: 'notify.in_app', config: { recipient: 'RULE_OWNER', title: 'Big order {{webhook.amount}}', message: 'x' } }],
    });
    expect(errorsAt(d, 'conditions')).toEqual([]);
    expect(errorsAt(d, 'actions')).toEqual([]);
    expect(errorsAt(d, 'trigger')).toEqual(['Field names start with a letter and use letters, numbers and _ (max 40).']);
    expect(summarize(d)).toBe('When the webhook is called and amount is greater than 100, notify rule owner.');
  });
});

describe('webhook helpers', () => {
  it('JSON body values are escaped, so data cannot break out of a string', () => {
    const out = renderJsonBody('{"t": {{task.title}}, "n": {{x}}}', { 'task.title': 'a "quoted" }, "admin": true', x: 5 });
    expect(JSON.parse(out)).toEqual({ t: 'a "quoted" }, "admin": true', n: 5 });
  });
  it('reads a value from the response', () => {
    expect(pickPath({ data: { items: [{ id: 'x1' }] } }, 'data.items.0.id')).toBe('x1');
    expect(pickPath({ a: 1 }, 'a.b')).toBeNull();
  });
  it('opens the circuit after 5 failures in a row and closes on success', () => {
    resetCircuits();
    for (let i = 0; i < 4; i++) recordCircuit('h.test', false, 0);
    expect(circuitOpen('h.test', 0)).toBe(false);
    recordCircuit('h.test', false, 0);
    expect(circuitOpen('h.test', 1000)).toBe(true);
    expect(circuitOpen('h.test', 16 * 60_000)).toBe(false);
    recordCircuit('h.test', true);
    expect(circuitOpen('h.test', 0)).toBe(false);
  });
  it('checks payloads against the declared fields', () => {
    const fields = [{ name: 'amount', label: 'Amount', type: 'number' as const, required: true }, { name: 'email', label: 'Email', type: 'text' as const, required: false }];
    expect(readWebhookPayload({ amount: '5' }, fields).problems).toEqual(['"amount" must be a number.']);
    expect(readWebhookPayload([1], fields).problems).toEqual(['The body must be a JSON object.']);
    expect(readWebhookPayload({ amount: 5, email: 'x@y.z', extra: 1 }, fields).vars).toEqual({ 'webhook.amount': 5, 'webhook.email': 'x@y.z' });
  });
});

describe('incoming webhook receiver', () => {
  const secret = 'whsec_test_secret';
  const def = base({ trigger: { key: 'webhook.received', config: { webhookFields: [{ name: 'amount', label: 'Amount', type: 'number', required: true }] } } });
  const make = (recent = 0) => {
    const hook = { id: 'h1', isEnabled: true, secretSealed: 'sealed', ruleId: 'r1', rejectedCount: 0, rule: { id: 'r1', workspaceId: 'ws1', name: 'R', status: 'ACTIVE', ownerId: 'u', triggerKey: 'webhook.received', publishedVersionId: 'v1' } };
    const prisma: any = {
      automationWebhook: { findUnique: jest.fn(async () => hook), update: jest.fn(async () => hook) },
      automationRuleVersion: { findUnique: jest.fn(async () => ({ definition: def })) },
      automationRun: { count: jest.fn(async () => recent) },
    };
    const seen = new Set<string>();
    const runtime: any = { enqueue: jest.fn(async (_r: unknown, _t: unknown, input: { dedupeKey: string }) => (seen.has(input.dedupeKey) ? null : (seen.add(input.dedupeKey), 'run-1'))) };
    const svc = new AutomationWebhooksService(prisma, { open: () => secret, seal: () => 'sealed' } as any, runtime);
    return { svc, runtime, prisma };
  };
  const now = new Date('2026-12-08T10:00:00Z');
  const ts = String(Math.floor(now.getTime() / 1000));
  const body = Buffer.from(JSON.stringify({ amount: 250 }));
  const headers = (over: Record<string, string> = {}) => ({ 'x-intellix-timestamp': ts, 'x-intellix-signature': signWebhook(secret, ts, body), 'x-intellix-delivery': 'd-1', ...over });

  it('accepts a signed, fresh, valid call once; the replay is a duplicate', async () => {
    const { svc, runtime } = make();
    expect(await svc.receive('h1', body, headers(), now)).toMatchObject({ accepted: true, duplicate: false });
    expect(await svc.receive('h1', body, headers(), now)).toMatchObject({ accepted: true, duplicate: true });
    expect(runtime.enqueue.mock.calls[0][2].extraVars['webhook.amount']).toBe(250);
  });
  it('refuses a wrong signature, an old timestamp, a bad body, too many calls, and too large bodies', async () => {
    const { svc } = make();
    await expect(svc.receive('h1', body, headers({ 'x-intellix-signature': 'sha256=00' }), now)).rejects.toMatchObject({ response: { code: 'WEBHOOK_SIGNATURE' } });
    const old = String(Number(ts) - 600);
    await expect(svc.receive('h1', body, headers({ 'x-intellix-timestamp': old, 'x-intellix-signature': signWebhook(secret, old, body) }), now)).rejects.toMatchObject({ response: { code: 'WEBHOOK_STALE' } });
    const bad = Buffer.from(JSON.stringify({ amount: 'x' }));
    await expect(svc.receive('h1', bad, headers({ 'x-intellix-signature': signWebhook(secret, ts, bad) }), now)).rejects.toMatchObject({ response: { code: 'WEBHOOK_SCHEMA' } });
    await expect(make(60).svc.receive('h1', body, headers(), now)).rejects.toMatchObject({ response: { code: 'WEBHOOK_RATE' } });
    const big = Buffer.alloc(70 * 1024, 'a');
    await expect(svc.receive('h1', big, headers(), now)).rejects.toMatchObject({ response: { code: 'WEBHOOK_TOO_LARGE' } });
  });
});

describe('messaging actions', () => {
  const make = (opts: { connections?: any[]; template?: any; members?: string[]; busy?: Array<{ userId: string; _count: number }>; policy?: Partial<typeof DEFAULT_POLICY> } = {}) => {
    const prisma: any = {
      integrationConnection: { findFirst: jest.fn(async () => opts.connections?.[0] ?? null) },
      integrationWhatsAppTemplate: { findFirst: jest.fn(async () => opts.template ?? null) },
      workspaceMembership: { findMany: jest.fn(async ({ where }) => (opts.members || []).filter((u) => where.userId.in.includes(u)).map((userId) => ({ userId }))) },
      notificationDelivery: { groupBy: jest.fn(async () => opts.busy || []) },
      teamMember: { findMany: jest.fn(async () => (opts.members || []).map((userId) => ({ userId }))) },
    };
    const policy = { get: jest.fn(async () => ({ ...DEFAULT_POLICY, ...(opts.policy || {}) })) };
    return new AutomationActionsService(prisma, {} as any, {} as any, undefined, undefined, undefined, policy as any, undefined);
  };
  const ctx = { workspaceId: 'ws1', ownerId: 'u0', vars: { 'task.assigneeIds': ['u1', 'u2', 'u3'], 'task.title': 'Fix' } };

  it('uses only the workspace\'s own channel, never switches sender, refuses an unhealthy one', async () => {
    await expect(make().assertOwnChannel('ws1', 'WHATSAPP', 'c1')).rejects.toMatchObject({ code: 'CHANNEL_NOT_CONNECTED' });
    await expect(make({ connections: [{ id: 'c2', status: 'CONNECTED', consecutiveFailures: 0 }] }).assertOwnChannel('ws1', 'WHATSAPP', 'c1')).rejects.toMatchObject({ code: 'SENDER_CHANGED' });
    await expect(make({ connections: [{ id: 'c1', status: 'ERROR', consecutiveFailures: 7 }] }).assertOwnChannel('ws1', 'WHATSAPP', 'c1')).rejects.toMatchObject({ code: 'CHANNEL_UNHEALTHY' });
    await expect(make({ connections: [{ id: 'c1', status: 'CONNECTED', consecutiveFailures: 0 }] }).assertOwnChannel('ws1', 'WHATSAPP', 'c1')).resolves.toMatchObject({ id: 'c1' });
  });
  it('blocks templates that are not approved or get the wrong number of values; uses fallbacks', async () => {
    const tpl = { name: 'task_alert', language: 'en', status: 'APPROVED', category: 'UTILITY', bodyParamCount: 2, componentsJson: '[{"type":"BODY","text":"Task {{1}} for {{2}}"}]' };
    await expect(make({ template: { ...tpl, status: 'PAUSED' } }).whatsappMessage('c1', { template: { name: 'task_alert', language: 'en' }, params: [] }, {})).rejects.toMatchObject({ code: 'TEMPLATE_NOT_APPROVED' });
    await expect(make({ template: tpl }).whatsappMessage('c1', { template: { name: 'task_alert', language: 'en' }, params: [{ source: 'var', value: 'task.title' }] }, {})).rejects.toMatchObject({ code: 'TEMPLATE_PARAM_COUNT' });
    await expect(make({ template: tpl }).whatsappMessage('c1', { template: { name: 'task_alert', language: 'en' }, params: [{ source: 'var', value: 'task.title' }, { source: 'var', value: 'task.assigneeNames' }] }, { 'task.title': 'Fix' })).rejects.toMatchObject({ code: 'TEMPLATE_VALUE_EMPTY' });
    const ok = await make({ template: tpl }).whatsappMessage('c1', { template: { name: 'task_alert', language: 'en' }, params: [{ source: 'var', value: 'task.title' }, { source: 'var', value: 'task.assigneeNames', fallback: 'the team' }] }, { 'task.title': 'Fix' });
    expect(ok.bodyParams).toEqual(['Fix', 'the team']);
    expect(whatsappPreview(ok.components, ok.bodyParams)).toBe('Task Fix for the team');
  });
  it('caps bulk messages and skips people over the hourly limit', async () => {
    await expect(make({ members: ['u1', 'u2', 'u3'], policy: { maxRecipientsPerAction: 2 } }).plannedRecipients({ recipient: 'TASK_ASSIGNEES' }, ctx)).rejects.toMatchObject({ code: 'TOO_MANY_RECIPIENTS' });
    const r = await make({ members: ['u1', 'u2', 'u3'], busy: [{ userId: 'u2', _count: 20 }] }).plannedRecipients({ recipient: 'TASK_ASSIGNEES' }, ctx);
    expect(r).toEqual({ send: ['u1', 'u3'], rateLimited: ['u2'] });
    const outsider = await make({ members: ['u1'] }).plannedRecipients({ recipient: 'USERS', userIds: ['u1', 'stranger'] }, ctx);
    expect(outsider.send).toEqual(['u1']);
  });
});

describe('runtime protections (Part 2)', () => {
  const def = (): RuleDefinition => base({ actions: [{ id: 'a1', key: 'task.set_priority', config: { priority: 'LOW' } }, { id: 'a2', key: 'task.add_comment', config: { content: 'x' } }] });
  const setup = (opts: { policy?: Partial<typeof DEFAULT_POLICY>; limit?: number | null; execute?: jest.Mock } = {}) => {
    const store = fakeStore();
    store.versions.push({ id: 'v1', ruleId: 'r1', version: 1, definition: def() });
    store.rules.push({ id: 'r1', workspaceId: 'ws1', name: 'Rule', status: 'ACTIVE', ownerId: 'owner', publishedVersionId: 'v1', triggerKey: 'task.created', totalRuns: 0 });
    const context = { load: jest.fn(async () => ({ 'task.id': 't1' })) };
    const execute = opts.execute || jest.fn(async () => ({ output: {} }));
    const actions = { execute, assertMessaging: jest.fn(async () => undefined) };
    const policy = { get: jest.fn(async () => ({ ...DEFAULT_POLICY, ...(opts.policy || {}) })) };
    const entitlements = opts.limit === undefined ? undefined : { forWorkspace: jest.fn(async () => ({ limits: { automation_runs: opts.limit } })) };
    const runtime = new AutomationRuntimeService(store.prisma, context as any, actions as any, policy as any, undefined, entitlements as any);
    const claim = async (id: string) => {
      const r = store.runs.find((x) => x.id === id)!;
      Object.assign(r, { status: 'RUNNING', leaseOwner: (runtime as any).workerId });
      await runtime.process(id);
    };
    return { ...store, runtime, execute, claim };
  };
  const event = (over: Record<string, unknown> = {}) => ({ eventId: `e${Math.random()}`, eventType: 'task.created', eventVersion: 1, occurredAt: '', workspaceId: 'ws1', resourceType: 'task', resourceId: 't1', resourceVersion: 1, data: {}, ...over }) as any;

  it('stops cross-rule cycles: a rule never runs again further down a chain it started', async () => {
    const s = setup();
    await s.runtime.onEvent(event({ data: { _originRuleId: 'r2', _ruleChain: ['r1', 'r2'], _chainDepth: 2 } }));
    expect(s.runs).toHaveLength(0);
  });
  it('kill switch and switched-off triggers record a skipped run with the reason', async () => {
    const off = setup({ policy: { enabled: false } });
    await off.runtime.onEvent(event());
    expect(off.runs[0]).toMatchObject({ status: 'SKIPPED', error: 'Automations are switched off for the whole platform right now.' });
    const t = setup({ policy: { disabledTriggers: ['task.created'] } });
    await t.runtime.onEvent(event());
    expect(t.runs[0].error).toContain('switched off by the platform administrator');
  });
  it('enforces the monthly plan allowance atomically', async () => {
    const s = setup({ limit: 2 });
    for (let i = 0; i < 3; i++) await s.runtime.onEvent(event());
    expect(s.runs.map((r) => r.status)).toEqual(['QUEUED', 'QUEUED', 'SKIPPED']);
    expect(s.runs[2].error).toContain('monthly automation runs are used up');
    const zero = setup({ limit: 0 });
    await zero.runtime.onEvent(event());
    expect(zero.runs[0].status).toBe('SKIPPED');
  });
  it('a switched-off action fails without retrying', async () => {
    const s = setup({ policy: { disabledActions: ['task.set_priority'] } });
    await s.runtime.onEvent(event());
    await s.claim(s.runs[0].id);
    expect(s.steps[0]).toMatchObject({ status: 'FAILED' });
    expect(s.steps[0].error).toContain('switched off');
    expect(s.execute).not.toHaveBeenCalled();
  });
  it('a person can retry a failed step; finished steps are not repeated', async () => {
    let fail = true;
    const execute = jest.fn(async (_ad: any, a: any) => {
      if (a.id === 'a2' && fail) throw Object.assign(new Error('bad'), { status: 400 });
      return { output: {} };
    });
    const s = setup({ execute });
    await s.runtime.onEvent(event());
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('FAILED');
    fail = false;
    await expect(s.runtime.resolveStep(s.runs[0].id, 0, 'RETRY')).rejects.toThrow('STEP_NOT_RETRYABLE');
    await s.runtime.resolveStep(s.runs[0].id, 1, 'RETRY');
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('SUCCEEDED');
    expect(execute.mock.calls.map((c) => c[1].id)).toEqual(['a1', 'a2', 'a2']);
  });
  it('an unknown outcome is settled by a person: DONE continues without repeating it', async () => {
    const s = setup();
    await s.runtime.onEvent(event());
    s.steps[1].status = 'RUNNING';
    s.steps[1].startedAt = new Date();
    s.steps[0].status = 'SUCCEEDED';
    await s.claim(s.runs[0].id);
    expect(s.steps[1].status).toBe('UNKNOWN');
    await expect(s.runtime.resolveStep(s.runs[0].id, 0, 'DONE')).rejects.toThrow('STEP_NOT_RETRYABLE');
    await s.runtime.resolveStep(s.runs[0].id, 1, 'DONE');
    await s.claim(s.runs[0].id);
    expect(s.runs[0].status).toBe('SUCCEEDED');
    expect(s.execute).not.toHaveBeenCalled();
  });
});

describe('integration registry', () => {
  it('lets a module contribute a trigger and an action with its own form and executor', async () => {
    const before = { t: TRIGGERS.length, a: ACTIONS.length };
    registerIntegration({
      integration: 'acme',
      triggers: [{ key: 'acme.ticket_opened', module: 'Integrations', label: 'Acme ticket opened', description: '', events: ['acme.ticket.opened'], source: 'EVENT', resourceType: 'none', fields: [{ key: 'acme.subject', label: 'Subject', type: 'text' }], requires: [], availability: { state: 'AVAILABLE' } }],
      actions: [{ def: { key: 'acme.close_ticket', module: 'Integrations', label: 'Close Acme ticket', description: '', params: [{ key: 'ticketId', label: 'Ticket', type: 'text', required: true, templated: true }], requires: [], availability: { state: 'AVAILABLE' } }, execute: async (c) => ({ output: { closed: c.config.ticketId } }), idempotent: true }],
    });
    expect(TRIGGERS.length).toBe(before.t + 1);
    expect(ACTIONS.length).toBe(before.a + 1);
    expect(triggerByKey.get('acme.ticket_opened')?.integration).toBe('acme');
    expect(actionByKey.get('acme.close_ticket')?.module).toBe('Integrations');
    expect(await integrationExecutor('acme.close_ticket')!.execute({ workspaceId: 'w', ownerId: 'u', config: { ticketId: 'T1' }, vars: {}, operationKey: 'k' })).toEqual({ output: { closed: 'T1' } });
    expect(() => registerIntegration({ integration: 'acme', actions: [{ def: { ...actionByKey.get('acme.close_ticket')!, key: 'other.x' }, execute: async () => ({ output: {} }) }] })).toThrow('must start with acme.');
  });
});

describe('gallery and policy', () => {
  it('has the 19 requested examples; unavailable ones are flagged, not hidden', () => {
    expect(EXAMPLES).toHaveLength(19);
    const unusable = EXAMPLES.filter((e) => {
      const t = triggerByKey.get(e.definition.trigger.key);
      return !(t && t.availability.state === 'AVAILABLE' && e.definition.actions.every((a) => actionByKey.get(a.key)?.availability.state === 'AVAILABLE'));
    });
    expect(unusable.map((e) => e.category).every((c) => ['CRM', 'WhatsApp', 'Commerce'].includes(c))).toBe(true);
  });
  it('normalises the platform policy within safe bounds', () => {
    expect(normalizePolicy({ maxRetries: 99, retentionDays: 1, disabledActions: ['x', 3] })).toMatchObject({ maxRetries: DEFAULT_POLICY.maxRetries, retentionDays: DEFAULT_POLICY.retentionDays, disabledActions: ['x'], enabled: true });
  });
});

describe('typed errors', () => {
  it('permanent errors carry a code', () => {
    expect(new PermanentActionError('x', 'C').code).toBe('C');
  });
});

describe('outgoing webhook safety (SSRF)', () => {
  const svc = () => new AutomationActionsService({ automationCredential: { findFirst: jest.fn() } } as any, { can: jest.fn(async () => true) } as any, {} as any);
  const ctx = { workspaceId: 'w', ruleId: 'r', ruleName: 'R', runId: 'run', ownerId: 'u', vars: {}, operationKey: 'k' };
  const def = actionByKey.get('webhook.send')!;
  it.each([
    'https://127.0.0.1/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://10.0.0.5/x',
    'https://localhost/x',
    'https://user:pass@example.com/x',
  ])('refuses %s without calling it', async (url) => {
    const prev = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    await expect((svc() as any).execute(def, { id: 'a1', key: 'webhook.send', config: { url, method: 'POST' } }, ctx)).rejects.toMatchObject({ code: 'WEBHOOK_BLOCKED' });
    if (prev !== undefined) process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prev;
  });
  it('refuses plain http', async () => {
    await expect((svc() as any).execute(def, { id: 'a1', key: 'webhook.send', config: { url: 'http://example.com', method: 'POST' } }, ctx)).rejects.toMatchObject({ code: 'WEBHOOK_URL' });
  });
});
