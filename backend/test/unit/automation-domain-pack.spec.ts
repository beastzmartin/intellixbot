import {
  currentAutomationOrigin,
  originData,
  runWithAutomationOrigin,
} from '../../src/modules/events/automation-origin.context';
import { deterministicUuid } from '../../src/modules/events/deterministic-id';
import { toAutomationEnvelope } from '../../src/modules/automations/foundation/automation-event-envelope';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import { RUNTIME_CAPABILITIES } from '../../src/modules/automations/runtime/runtime-capabilities';
import {
  CONTRACT_BY_EVENT,
  checkContract,
  DOMAIN_EVENT_CONTRACTS,
  DOMAIN_TRIGGERS,
  domainActionDescriptors,
  domainTriggerDescriptors,
  MODULE_MATRIX,
  NOTIFY_MANAGERS_ACTION,
  TASK_CREATE_ACTION,
} from '../../src/modules/automations/domain/domain-pack';

const WS = '11111111-1111-4111-8111-111111111111';
const PLACE = '22222222-2222-4222-8222-222222222222';
const USER = '33333333-3333-4333-8333-333333333333';
const VISIT = '44444444-4444-4444-8444-444444444444';

describe('Automation Studio Part 5 — domain pack (pure)', () => {
  it('registers next to the core and runtime capabilities without clashes', () => {
    const r = new AutomationCapabilityRegistry();
    r.registerMany(CORE_AUTOMATION_CAPABILITIES);
    r.registerMany(RUNTIME_CAPABILITIES);
    r.registerMany(domainTriggerDescriptors());
    r.registerMany(domainActionDescriptors({ tasks: true, notifications: true, reports: true }));
    expect(r.get('tasks.trigger.task_overdue', 1)?.sourceEvents).toEqual(['task.overdue']);
    expect(r.staticUnavailability(r.get(TASK_CREATE_ACTION, 1)!)).toEqual([]);
    // The location trigger needs its integration resolver: without it the state is truthful, not "available"
    expect(r.staticUnavailability(r.get('location.trigger.geofence_event', 1)!)).toEqual([
      'INTEGRATION_RESOLVER_MISSING',
    ]);
  });

  it('marks actions whose owning service is absent NOT_IMPLEMENTED (never publishable)', () => {
    const r = new AutomationCapabilityRegistry();
    r.registerMany(domainActionDescriptors({ tasks: false, notifications: true, reports: false }));
    expect(r.staticUnavailability(r.get(TASK_CREATE_ACTION, 1)!)).toContain('NOT_IMPLEMENTED');
    expect(r.staticUnavailability(r.get('reports.action.deliver_report', 1)!)).toContain(
      'NOT_IMPLEMENTED',
    );
    expect(r.staticUnavailability(r.get(NOTIFY_MANAGERS_ACTION, 1)!)).toEqual([]);
  });

  it('gives every trigger event a contract, and every contract an owning trigger', () => {
    const triggerEvents = new Set(DOMAIN_TRIGGERS.flatMap((t) => t.events));
    for (const e of triggerEvents) expect(CONTRACT_BY_EVENT.has(e)).toBe(true);
    for (const c of DOMAIN_EVENT_CONTRACTS) expect(triggerEvents.has(c.eventType)).toBe(true);
  });

  it('keeps deferred matrix rows out of the registry and names their dependency', () => {
    const keys = new Set([
      ...domainTriggerDescriptors().map((d) => d.key),
      ...domainActionDescriptors({ tasks: true, notifications: true, reports: true }).map(
        (d) => d.key,
      ),
      ...CORE_AUTOMATION_CAPABILITIES.map((d) => d.key),
      ...RUNTIME_CAPABILITIES.map((d) => d.key),
    ]);
    for (const row of MODULE_MATRIX) {
      if (row.deferred) {
        expect(row.capabilityKey).toBeUndefined();
        expect(row.deferred.length).toBeGreaterThan(20);
      } else if (
        !['attendance', 'hrms'].includes(row.module) ||
        row.capabilityKey?.startsWith('hrms.trigger.')
      ) {
        // Attendance and HRMS lifecycle rows are registered by their own modules (checked in the E2E)
        expect(keys.has(row.capabilityKey!)).toBe(true);
      }
    }
  });

  it('refuses events that break their contract', () => {
    const geo = CONTRACT_BY_EVENT.get('location.geofence_entry')!;
    const base = { eventType: geo.eventType, resourceType: 'location_place', resourceId: PLACE };
    expect(
      checkContract(geo, {
        ...base,
        resourceType: 'task',
        data: { placeId: PLACE, userId: USER, visitId: VISIT },
      }),
    ).toMatchObject({ ok: false, problem: 'RESOURCE_TYPE_MISMATCH' });
    expect(checkContract(geo, { ...base, data: { placeId: PLACE, userId: USER } })).toMatchObject({
      ok: false,
      problem: 'REQUIRED_DATA_MISSING',
    });
    expect(
      checkContract(geo, {
        ...base,
        data: { placeId: 'not-a-uuid', userId: USER, visitId: VISIT },
      }),
    ).toMatchObject({ ok: false, problem: 'FIELD_TYPE_INVALID' });
  });

  it('copies only declared fields (no coordinates, no accuracy, no private notes)', () => {
    const geo = CONTRACT_BY_EVENT.get('location.geofence_exit')!;
    const r = checkContract(geo, {
      eventType: geo.eventType,
      resourceType: 'location_place',
      resourceId: PLACE,
      data: {
        placeId: PLACE,
        userId: USER,
        visitId: VISIT,
        kind: 'EXIT',
        placeName: 'Depot',
        latitude: 12.97,
        longitude: 77.59,
        accuracyMeters: 8,
      },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.variables).toEqual({
      'geofence.placeId': PLACE,
      'geofence.placeName': 'Depot',
      'geofence.userId': USER,
      'geofence.kind': 'EXIT',
    });
    expect(Object.keys(r.data).sort()).toEqual(['kind', 'placeId', 'placeName', 'userId']);
  });

  it('accepts billing alerts only from their authoritative producer, never from an automation', () => {
    const c = CONTRACT_BY_EVENT.get('billing.alert')!;
    const ev = { eventType: 'billing.alert', resourceType: 'workspace', resourceId: WS };
    expect(checkContract(c, { ...ev, data: { alertType: 'LOW_BALANCE' } })).toMatchObject({
      ok: false,
      problem: 'PRODUCER_NOT_AUTHORITATIVE',
    });
    expect(
      checkContract(c, {
        ...ev,
        data: { alertType: 'LOW_BALANCE', _producer: 'saas.metering' },
        originRuleId: USER,
      }),
    ).toMatchObject({ ok: false, problem: 'PRODUCER_NOT_AUTHORITATIVE' });
    const ok = checkContract(c, {
      ...ev,
      data: { alertType: 'LOW_BALANCE', _producer: 'saas.metering', balanceMinor: 99 },
    });
    expect(ok).toMatchObject({ ok: true, variables: { 'billing.alertType': 'LOW_BALANCE' } });
    expect(ok.ok && 'balanceMinor' in ok.data).toBe(false);
    expect(
      checkContract(c, { ...ev, data: { alertType: 'REFUND_ME', _producer: 'saas.metering' } }),
    ).toMatchObject({ ok: false, problem: 'FIELD_TYPE_INVALID' });
  });

  it('approval decisions expose the event so a rule can branch on approved vs rejected', () => {
    const c = CONTRACT_BY_EVENT.get('approval.rejected')!;
    const r = checkContract(c, {
      eventType: 'approval.rejected',
      resourceType: 'approval',
      resourceId: PLACE,
      data: { approvalRequestId: PLACE, approval_status: 'REJECTED', recipientUserIds: [USER] },
    });
    expect(r).toMatchObject({
      ok: true,
      variables: { 'approval.event': 'approval.rejected', 'approval.status': 'REJECTED' },
    });
    expect(r.ok && 'recipientUserIds' in r.data).toBe(false);
  });

  it('task create and notify actions validate their configuration', () => {
    const [create, notify, report] = domainActionDescriptors({
      tasks: true,
      notifications: true,
      reports: true,
    });
    expect(create.validateConfig!({ taskListId: WS, title: 'x', dueInHours: 0 })).toEqual([
      expect.objectContaining({ code: 'DUE_INVALID' }),
    ]);
    expect(
      create.validateConfig!({
        taskListId: WS,
        title: 'x',
        assigneeId: '{{trigger.member.userId}}',
      }),
    ).toEqual([]);
    expect(create.validateConfig!({ taskListId: WS, title: 'x', assigneeId: 'bob' })).toEqual([
      expect.objectContaining({ code: 'ASSIGNEE_INVALID' }),
    ]);
    expect(notify.validateConfig!({ roles: ['REPORTING_MANAGER'], title: 't' })).toEqual([
      expect.objectContaining({ code: 'SUBJECT_REQUIRED' }),
    ]);
    expect(notify.validateConfig!({ roles: ['HEAD'], title: 't' })).toEqual([
      expect.objectContaining({ code: 'DEPARTMENT_REQUIRED' }),
    ]);
    expect(report.validateConfig!({ reportId: WS })).toEqual([
      expect.objectContaining({ code: 'RECIPIENTS_REQUIRED' }),
    ]);
  });
});

describe('Automation Studio Part 5 — origin propagation', () => {
  it('stamps events recorded inside a step with the rule, run and next chain depth', async () => {
    expect(currentAutomationOrigin()).toBeUndefined();
    const seen = await runWithAutomationOrigin(
      { ruleId: 'r1', runId: 'run1', chainDepth: 2, causationEventId: 'e0' },
      async () => {
        await new Promise((r) => setTimeout(r, 1));
        return originData(currentAutomationOrigin(), { taskId: 't', _chainDepth: 1 });
      },
    );
    expect(seen).toEqual({
      taskId: 't',
      _chainDepth: 2,
      _originRuleId: 'r1',
      _originRunId: 'run1',
      _causationEventId: 'e0',
    });
    expect(originData(undefined, { a: 1 })).toBeNull();
  });

  it('carries the origin into the automation envelope', () => {
    const { envelope } = toAutomationEnvelope({
      eventId: 'e1',
      eventType: 'task.updated',
      eventVersion: 1,
      occurredAt: new Date().toISOString(),
      workspaceId: WS,
      resourceType: 'task',
      resourceId: PLACE,
      resourceVersion: 1,
      data: { _chainDepth: 3, _originRuleId: 'rule-a', _originRunId: 'run-a' },
    });
    expect(envelope).toMatchObject({ chainDepth: 3, originRuleId: 'rule-a', originRunId: 'run-a' });
  });

  it('derives stable UUID-shaped ids for repeatable facts', () => {
    const a = deterministicUuid('task.overdue:t1:2026-12-06T00:00:00.000Z');
    expect(a).toBe(deterministicUuid('task.overdue:t1:2026-12-06T00:00:00.000Z'));
    expect(a).not.toBe(deterministicUuid('task.overdue:t1:2026-12-07T00:00:00.000Z'));
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
