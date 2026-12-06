import type { Calendar } from '../../src/modules/approvals/engine/business-time';
import { priceFor } from '../../src/modules/saas/core/central-wallet.service';
import {
  evaluateExpression,
  EvaluationScope,
  validateExpression,
} from '../../src/modules/automations/runtime/condition-evaluator';
import { redact } from '../../src/modules/automations/runtime/redact';
import { backoffMs } from '../../src/modules/automations/runtime/retry';
import { nextFireAt, validateSchedule } from '../../src/modules/automations/runtime/schedule';
import {
  JsonValue,
  parseDefinition,
} from '../../src/modules/automations/foundation/workflow-definition';

const cal: Calendar = {
  timezone: 'America/New_York',
  workingDays: [1, 2, 3, 4, 5],
  holidays: ['2026-12-25'],
  start: '09:00',
  end: '18:00',
};

function scope(
  values: Record<string, JsonValue>,
  previous: Record<string, JsonValue> = {},
  now = new Date('2026-12-07T15:00:00Z'),
): EvaluationScope {
  return { get: (p) => values[p], previous: (p) => previous[p], now, calendar: cal };
}

describe('Automation runtime — declarative conditions', () => {
  it('evaluates nested AND / OR / NOT', () => {
    const expr: JsonValue = {
      op: 'AND',
      items: [
        { path: 'task.priority', operator: 'IN', value: ['HIGH', 'URGENT'] },
        { op: 'NOT', item: { path: 'task.title', operator: 'CONTAINS', value: 'draft' } },
        {
          op: 'OR',
          items: [
            { path: 'task.customFields.cf1', operator: 'GTE', value: 10 },
            { path: 'nodes.a.ok', operator: 'EQUALS', value: true },
          ],
        },
      ],
    };
    expect(validateExpression(expr)).toEqual([]);
    expect(
      evaluateExpression(
        expr,
        scope({ 'task.priority': 'HIGH', 'task.title': 'Ship', 'task.customFields.cf1': 12 }),
      ),
    ).toBe(true);
    expect(
      evaluateExpression(
        expr,
        scope({ 'task.priority': 'HIGH', 'task.title': 'Draft plan', 'task.customFields.cf1': 12 }),
      ),
    ).toBe(false);
    expect(
      evaluateExpression(
        expr,
        scope({ 'task.priority': 'HIGH', 'task.title': 'Ship', 'nodes.a.ok': true }),
      ),
    ).toBe(true);
  });

  it('defines missing values: equal only to null; ordering false; negative operators true', () => {
    const s = scope({});
    const leaf = (operator: string, value?: JsonValue) =>
      evaluateExpression(
        { path: 'task.dueDate', operator, ...(value !== undefined ? { value } : {}) },
        s,
      );
    expect(leaf('EQUALS', null)).toBe(true);
    expect(leaf('EQUALS', '2026-01-01')).toBe(false);
    expect(leaf('NOT_EQUALS', '2026-01-01')).toBe(true);
    expect(leaf('GT', '2026-01-01')).toBe(false);
    expect(leaf('LT', '2026-01-01')).toBe(false);
    expect(leaf('IN', ['a'])).toBe(false);
    expect(leaf('NOT_IN', ['a'])).toBe(true);
    expect(leaf('IS_EMPTY')).toBe(true);
    expect(leaf('IS_WITHIN_BUSINESS_HOURS')).toBe(false);
    expect(
      evaluateExpression(
        { op: 'NOT', item: { path: 'task.dueDate', operator: 'GT', value: '2026-01-01' } },
        s,
      ),
    ).toBe(true);
  });

  it('compares previous and current values', () => {
    const s = scope({ 'task.statusId': 'done' }, { 'task.statusId': 'todo' });
    expect(evaluateExpression({ path: 'task.statusId', operator: 'CHANGED' }, s)).toBe(true);
    expect(
      evaluateExpression({ path: 'task.statusId', operator: 'CHANGED_FROM', value: 'todo' }, s),
    ).toBe(true);
    expect(
      evaluateExpression({ path: 'task.statusId', operator: 'CHANGED_TO', value: 'done' }, s),
    ).toBe(true);
    expect(
      evaluateExpression({ path: 'task.statusId', operator: 'CHANGED_TO', value: 'todo' }, s),
    ).toBe(false);
    // No previous value carried by the event: never "changed"
    expect(
      evaluateExpression(
        { path: 'task.priority', operator: 'CHANGED' },
        scope({ 'task.priority': 'HIGH' }),
      ),
    ).toBe(false);
  });

  it('reads business hours, working days and holidays in local wall time across DST', () => {
    const at = (iso: string) => scope({}, {}, new Date(iso));
    const bh: JsonValue = { path: 'now', operator: 'IS_WITHIN_BUSINESS_HOURS' };
    // EDT (UTC-4) on 2026-10-30 (Fri): 09:30 local = 13:30Z
    expect(evaluateExpression(bh, at('2026-10-30T13:30:00Z'))).toBe(true);
    // EST (UTC-5) on 2026-11-02 (Mon): 09:30 local = 14:30Z; 13:30Z is 08:30 local
    expect(evaluateExpression(bh, at('2026-11-02T14:30:00Z'))).toBe(true);
    expect(evaluateExpression(bh, at('2026-11-02T13:30:00Z'))).toBe(false);
    expect(
      evaluateExpression({ path: 'now', operator: 'IS_HOLIDAY' }, at('2026-12-25T15:00:00Z')),
    ).toBe(true);
    expect(
      evaluateExpression({ path: 'now', operator: 'IS_WORKING_DAY' }, at('2026-12-25T15:00:00Z')),
    ).toBe(false);
    expect(
      evaluateExpression({ path: 'now', operator: 'IS_WORKING_DAY' }, at('2026-12-26T15:00:00Z')),
    ).toBe(false); // Saturday
  });

  it('rejects anything outside the declarative language', () => {
    expect(
      validateExpression({ path: 'process.env.SECRET', operator: 'EQUALS', value: 1 }).map(
        (x) => x.code,
      ),
    ).toContain('EXPRESSION_PATH_INVALID');
    expect(
      validateExpression({ path: 'task.title', operator: 'EVAL', value: '1+1' }).map((x) => x.code),
    ).toContain('EXPRESSION_OPERATOR_INVALID');
    let deep: JsonValue = { path: 'task.title', operator: 'IS_EMPTY' };
    for (let i = 0; i < 8; i++) deep = { op: 'NOT', item: deep };
    expect(validateExpression(deep).map((x) => x.code)).toContain('EXPRESSION_TOO_DEEP');
  });
});

describe('Automation runtime — schedules', () => {
  const tz = 'America/New_York';

  it('fires daily at local 09:00 across both DST changes', () => {
    const spec = {
      kind: 'RECURRING' as const,
      every: 'DAY' as const,
      interval: 1,
      at: '09:00',
      startAt: '2026-10-01T00:00:00Z',
    };
    expect(nextFireAt(spec, tz, new Date('2026-10-31T14:00:00Z'))?.toISOString()).toBe(
      '2026-11-01T14:00:00.000Z',
    ); // EST after fall back
    expect(nextFireAt(spec, tz, new Date('2026-10-30T12:00:00Z'))?.toISOString()).toBe(
      '2026-10-30T13:00:00.000Z',
    ); // EDT
  });

  it('moves a time skipped by spring-forward to after the gap, and fires an ambiguous time once', () => {
    const skipped = {
      kind: 'RECURRING' as const,
      every: 'DAY' as const,
      interval: 1,
      at: '02:30',
      startAt: '2027-03-01T00:00:00Z',
    };
    // 2027-03-14 02:30 does not exist in New York; fires at 03:30 EDT = 07:30Z
    expect(nextFireAt(skipped, tz, new Date('2027-03-14T05:00:00Z'))?.toISOString()).toBe(
      '2027-03-14T07:30:00.000Z',
    );
    const twice = {
      kind: 'RECURRING' as const,
      every: 'DAY' as const,
      interval: 1,
      at: '01:30',
      startAt: '2026-10-01T00:00:00Z',
    };
    const first = nextFireAt(twice, tz, new Date('2026-11-01T04:00:00Z')) as Date;
    expect(first.toISOString()).toBe('2026-11-01T05:30:00.000Z'); // first 01:30 (EDT)
    expect(nextFireAt(twice, tz, first)?.toISOString()).toBe('2026-11-02T06:30:00.000Z'); // not again at 06:30Z on Nov 1
  });

  it('handles intervals, weekdays, month ends, working days, end dates and one-offs', () => {
    expect(
      nextFireAt(
        { kind: 'RECURRING', every: 'MINUTE', interval: 15, startAt: '2026-12-01T00:00:00Z' },
        tz,
        new Date('2026-12-01T00:20:00Z'),
      )?.toISOString(),
    ).toBe('2026-12-01T00:30:00.000Z');
    expect(
      nextFireAt(
        {
          kind: 'RECURRING',
          every: 'WEEK',
          interval: 1,
          daysOfWeek: [1, 3],
          at: '10:00',
          startAt: '2026-12-01T00:00:00Z',
        },
        tz,
        new Date('2026-12-08T16:00:00Z'),
      )?.toISOString(),
    ).toBe('2026-12-09T15:00:00.000Z'); // Wed 10:00 EST
    expect(
      nextFireAt(
        {
          kind: 'RECURRING',
          every: 'MONTH',
          interval: 1,
          dayOfMonth: 31,
          at: '08:00',
          startAt: '2026-01-31T13:00:00Z',
        },
        tz,
        new Date('2027-02-01T00:00:00Z'),
      )?.toISOString(),
    ).toBe('2027-02-28T13:00:00.000Z');
    expect(
      nextFireAt(
        {
          kind: 'RECURRING',
          every: 'DAY',
          interval: 1,
          at: '09:00',
          workingDaysOnly: true,
          startAt: '2026-12-01T00:00:00Z',
        },
        tz,
        new Date('2026-12-24T15:00:00Z'),
        cal,
      )?.toISOString(),
    ).toBe('2026-12-28T14:00:00.000Z'); // skips Christmas and the weekend
    expect(
      nextFireAt(
        {
          kind: 'RECURRING',
          every: 'DAY',
          interval: 1,
          endAt: '2026-12-02T00:00:00Z',
          startAt: '2026-12-01T00:00:00Z',
        },
        tz,
        new Date('2026-12-03T00:00:00Z'),
      ),
    ).toBeNull();
    expect(
      nextFireAt(
        { kind: 'ONCE', at: '2026-12-10T10:00:00Z' },
        tz,
        new Date('2026-12-09T00:00:00Z'),
      )?.toISOString(),
    ).toBe('2026-12-10T10:00:00.000Z');
    expect(
      nextFireAt(
        { kind: 'ONCE', at: '2026-12-10T10:00:00Z' },
        tz,
        new Date('2026-12-11T00:00:00Z'),
      ),
    ).toBeNull();
    expect(
      validateSchedule({
        timezone: 'Mars/Base',
        schedule: { kind: 'RECURRING', every: 'MINUTE', interval: 1 },
      }).map((x) => x.path),
    ).toEqual(['timezone', 'schedule.interval']);
  });
});

describe('Automation runtime — retries, redaction, rounding, step policy', () => {
  it('backs off exponentially with jitter inside bounds', () => {
    expect(backoffMs(1, () => 0)).toBe(1000);
    expect(backoffMs(1, () => 0.999)).toBeLessThanOrEqual(2000);
    expect(backoffMs(3, () => 0)).toBe(4000);
    expect(backoffMs(30, () => 0.999)).toBeLessThanOrEqual(300_000);
    expect(backoffMs(30, () => 0)).toBe(150_000);
  });

  it('redacts secrets by key and by value', () => {
    const out = redact({
      token: 'abc',
      nested: { apiKey: 'k', note: 'Bearer abcdefghijklmnop', ok: 'fine' },
      list: ['sk_live_1234567890ab'],
    });
    expect(out).toEqual({
      token: '[REDACTED]',
      nested: { apiKey: '[REDACTED]', note: '[REDACTED]', ok: 'fine' },
      list: ['[REDACTED]'],
    });
  });

  it('rounds prices up in integer minor units', () => {
    expect(priceFor(1, 7, 3)).toBe(3);
    expect(priceFor(2, 7, 3)).toBe(5);
    expect(priceFor(3, 7, 3)).toBe(7);
    expect(priceFor(0, 7, 3)).toBe(0);
    expect(priceFor(1, 0, 1)).toBe(0);
  });

  it('parses node runtime policy and rejects unsafe combinations', () => {
    const base = {
      schemaVersion: 1,
      scope: { type: 'WORKSPACE', id: null },
      policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
      edges: [{ id: 'e', from: 't', to: 'a', port: 'next' }],
    };
    const node = (runtime: unknown) => ({
      ...base,
      nodes: [
        {
          id: 't',
          kind: 'TRIGGER',
          capability: { key: 'automations.trigger.manual', version: 1 },
          config: {},
        },
        {
          id: 'a',
          kind: 'ACTION',
          capability: { key: 'test.action.x', version: 1 },
          config: {},
          runtime,
        },
      ],
    });
    expect(
      parseDefinition(node({ maxAttempts: 4, onInsufficientFunds: 'PAUSE', timeoutSeconds: 60 }))
        .definition?.nodes[1].runtime,
    ).toEqual({
      maxAttempts: 4,
      onInsufficientFunds: 'PAUSE',
      timeoutSeconds: 60,
    });
    expect(
      parseDefinition(node({ onInsufficientFunds: 'SKIP' })).issues.map((i) => i.code),
    ).toContain('RUNTIME_POLICY_INVALID');
    expect(parseDefinition(node({ maxAttempts: 50 })).issues.map((i) => i.code)).toContain(
      'RUNTIME_POLICY_INVALID',
    );
    expect(parseDefinition(node({ retryForever: true })).issues.map((i) => i.code)).toContain(
      'RUNTIME_POLICY_INVALID',
    );
  });
});
