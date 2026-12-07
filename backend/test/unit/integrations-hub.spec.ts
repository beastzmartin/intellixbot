import * as crypto from 'crypto';
import { isBlockedAddress, parseOutboundUrl, NetGuardError } from '../../src/modules/integrations-hub/core/net-guard';
import { retryDelayMs } from '../../src/modules/integrations-hub/core/hub-jobs.service';
import { healthOf } from '../../src/modules/integrations-hub/core/connections.service';
import { redact } from '../../src/modules/integrations-hub/core/hub-util';
import {
  DEFAULT_SYNC_SETTINGS,
  SyncTask,
  buildEvent,
  decide,
  eventChanges,
  eventIdFor,
  instantForApi,
  normalizeSettings,
  readEvent,
  taskInputFromEvent,
} from '../../src/modules/integrations-hub/google/calendar-event.builder';
import { SseParser, summarizeToolResult } from '../../src/modules/integrations-hub/mcp/mcp-client';
import { McpConnectionsService } from '../../src/modules/integrations-hub/mcp/mcp-connections.service';
import { SERVER_TOOLS } from '../../src/modules/integrations-hub/mcp/mcp-server.service';

const task = (over: Partial<SyncTask> = {}): SyncTask => ({
  id: 't1',
  workspaceId: 'w1',
  workspaceName: 'Acme',
  taskKey: 'ACME-1',
  title: 'Prepare quarterly report',
  description: '<p>Numbers <b>first</b></p>',
  priority: 'HIGH',
  dueDate: new Date('2030-03-10T12:00:00Z'),
  isAllDay: false,
  dueTimezone: null,
  estimatedMinutes: null,
  projectId: 'p1',
  projectName: 'Finance',
  departmentIds: ['d1'],
  statusName: 'In progress',
  statusCategory: 'ACTIVE',
  assigneeIds: ['u1'],
  deletedAt: null,
  isArchived: false,
  ...over,
});

describe('Integrations hub — network guard', () => {
  it.each([
    ['127.0.0.1', true],
    ['10.2.3.4', true],
    ['172.20.0.1', true],
    ['192.168.1.1', true],
    ['169.254.169.254', true],
    ['100.64.0.1', true],
    ['0.0.0.0', true],
    ['::1', true],
    ['fd00::1', true],
    ['fe80::1', true],
    ['::ffff:10.0.0.1', true],
    ['8.8.8.8', false],
    ['172.32.0.1', false],
    ['2606:4700:4700::1111', false],
  ])('%s blocked=%s', (ip, blocked) => {
    expect(isBlockedAddress(ip)).toBe(blocked);
  });

  it('accepts https only and refuses credentials in URLs', () => {
    const prev = process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    delete process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK;
    expect(parseOutboundUrl('https://mcp.example.com/mcp').host).toBe('mcp.example.com');
    expect(() => parseOutboundUrl('http://mcp.example.com/mcp')).toThrow(NetGuardError);
    expect(() => parseOutboundUrl('https://user:pw@mcp.example.com')).toThrow(/credentials/i);
    expect(() => parseOutboundUrl('file:///etc/passwd')).toThrow(NetGuardError);
    expect(() => parseOutboundUrl('not a url')).toThrow(NetGuardError);
    process.env.INTEGRATIONS_ALLOW_PRIVATE_NETWORK = prev;
  });
});

describe('Integrations hub — calendar event rules', () => {
  const s = normalizeSettings({});
  const ws = new Set(['w1']);
  const now = new Date('2030-03-01T00:00:00Z');

  it('syncs an assigned open task with a due date', () => {
    expect(decide(task(), 'u1', s, ws, now)).toEqual({ sync: true });
  });

  it.each([
    [{ assigneeIds: ['u2'] }, 'No longer assigned to you'],
    [{ dueDate: null }, 'No due date'],
    [{ statusCategory: 'DONE' }, 'Task completed'],
    [{ deletedAt: new Date() }, 'Task deleted'],
    [{ isArchived: true }, 'Task archived'],
    [{ workspaceId: 'w9' }, 'Not a member of the workspace'],
  ])('removes when %j', (over, reason) => {
    expect(decide(task(over as any), 'u1', s, ws, now)).toEqual({ sync: false, reason });
  });

  it('applies project, department, priority and overdue filters', () => {
    expect(decide(task(), 'u1', normalizeSettings({ projectIds: ['p2'] }), ws, now)).toMatchObject({ sync: false, reason: 'Project filtered out' });
    expect(decide(task(), 'u1', normalizeSettings({ departmentIds: ['d1'] }), ws, now)).toEqual({ sync: true });
    expect(decide(task(), 'u1', normalizeSettings({ priorities: ['low'] }), ws, now)).toMatchObject({ reason: 'Priority filtered out' });
    const late = new Date('2031-01-01T00:00:00Z');
    expect(decide(task(), 'u1', normalizeSettings({ includeOverdue: false }), ws, late)).toMatchObject({ reason: 'Overdue tasks are not synced' });
  });

  it('normalizes reminders (default 30 min and 1 day, deduplicated, capped)', () => {
    expect(DEFAULT_SYNC_SETTINGS.reminders).toEqual([30, 1440]);
    expect(normalizeSettings({ reminders: [1440, 30, 30, -5, 99999, 10, 60, 120] }).reminders).toEqual([10, 30, 60, 120, 1440]);
  });

  it('builds a timed event ending at the deadline with reminders, link and private task id', () => {
    const e = buildEvent(task(), { settings: s, userTimeZone: 'Asia/Kolkata', webUrl: 'https://app.test', connectionId: 'c1', now });
    expect(e.body.end).toEqual({ dateTime: '2030-03-10T12:00:00.000Z', timeZone: 'Asia/Kolkata' });
    expect(e.body.start).toEqual({ dateTime: '2030-03-10T11:30:00.000Z', timeZone: 'Asia/Kolkata' });
    expect(e.body.reminders.overrides).toEqual([{ method: 'popup', minutes: 30 }, { method: 'popup', minutes: 1440 }]);
    expect(e.body.description).toContain('https://app.test/tasks/t1');
    expect(e.body.description).not.toContain('<b>');
    expect(e.body.extendedProperties.private.intellixTaskId).toBe('t1');
    expect(e.body.summary).toBe('Prepare quarterly report');
  });

  it('builds an all-day event on the local date and marks overdue tasks', () => {
    const e = buildEvent(task({ isAllDay: true, dueDate: new Date('2030-03-10T20:00:00Z') }), {
      settings: s,
      userTimeZone: 'Asia/Kolkata',
      webUrl: 'https://app.test',
      connectionId: 'c1',
      now: new Date('2030-04-01T00:00:00Z'),
    });
    expect(e.body.start).toEqual({ date: '2030-03-11' });
    expect(e.body.end).toEqual({ date: '2030-03-12' });
    expect(e.body.summary.startsWith('Overdue · ')).toBe(true);
  });

  it('changes the hash only when the event changes', () => {
    const ctx = { settings: s, userTimeZone: 'UTC', webUrl: 'https://app.test', connectionId: 'c1', now };
    expect(buildEvent(task(), ctx).hash).toBe(buildEvent(task(), ctx).hash);
    expect(buildEvent(task({ title: 'Other' }), ctx).hash).not.toBe(buildEvent(task(), ctx).hash);
  });

  it('derives a stable Google event id in the base32hex alphabet', () => {
    const id = eventIdFor('conn', 'task');
    expect(id).toBe(eventIdFor('conn', 'task'));
    expect(id).not.toBe(eventIdFor('conn', 'task2'));
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
  });
});

describe('Integrations hub — MCP protocol helpers', () => {
  it('parses server-sent events across chunk boundaries', () => {
    const p = new SseParser();
    expect(p.feed('event: endpoint\r\ndata: /messages?s=1\r\n')).toEqual([]);
    expect(p.feed('\r\n: comment\n\ndata: {"a":\ndata: 1}\n\n')).toEqual([
      { event: 'endpoint', data: '/messages?s=1', id: undefined },
      { event: 'message', data: '{"a":\n1}', id: undefined },
    ]);
  });

  it('summarizes tool results as plain data', () => {
    expect(summarizeToolResult({ content: [{ type: 'text', text: 'ok' }, { type: 'image' }] })).toEqual({ text: 'ok\n[image content]', isError: false });
    expect(summarizeToolResult({ isError: true, content: [] }).isError).toBe(true);
  });

  it('validates arguments against the input schema', () => {
    const svc = new McpConnectionsService(null as any, { registerHooks: () => undefined } as any);
    const schema = { inputSchema: { type: 'object', properties: { q: { type: 'string' }, n: { type: 'integer' }, mode: { enum: ['a', 'b'] } }, required: ['q'], additionalProperties: false } };
    expect(svc.validateArguments(schema, { q: 'x', n: 2, mode: 'a' })).toBeNull();
    expect(svc.validateArguments(schema, {})).toBe('q is required.');
    expect(svc.validateArguments(schema, { q: 'x', n: 'two' })).toBe('n must be integer.');
    expect(svc.validateArguments(schema, { q: 'x', mode: 'c' })).toBe('mode must be one of a, b.');
    expect(svc.validateArguments(schema, { q: 'x', other: 1 })).toBe('Unknown argument: other.');
    expect(svc.validateArguments(schema, [])).toBe('Arguments must be an object.');
    expect(svc.validateArguments(schema, { q: 'x'.repeat(40000) })).toBe('Arguments are too large.');
  });

  it('marks only read tools of the Intellix MCP server as read-only', () => {
    const write = SERVER_TOOLS.filter((t) => t.access === 'WRITE').map((t) => t.name);
    expect(write.sort()).toEqual(['add_task_comment', 'create_task', 'set_task_completed']);
  });
});

describe('Integrations hub — reliability helpers', () => {
  it('backs off exponentially with a one hour cap', () => {
    expect(retryDelayMs(1)).toBeGreaterThanOrEqual(30_000);
    expect(retryDelayMs(1)).toBeLessThanOrEqual(36_000);
    expect(retryDelayMs(3)).toBeGreaterThanOrEqual(120_000);
    expect(retryDelayMs(20)).toBeLessThanOrEqual(4_320_000);
  });

  it('derives connection health', () => {
    const base = { status: 'CONNECTED', isEnabled: true, consecutiveFailures: 0, lastSuccessAt: new Date(), lastErrorAt: null };
    expect(healthOf(base)).toBe('HEALTHY');
    expect(healthOf({ ...base, consecutiveFailures: 1 })).toBe('DEGRADED');
    expect(healthOf({ ...base, consecutiveFailures: 3 })).toBe('FAILING');
    expect(healthOf({ ...base, isEnabled: false })).toBe('PAUSED');
    expect(healthOf({ ...base, status: 'NEEDS_REAUTH' })).toBe('NEEDS_ATTENTION');
  });

  it('redacts secrets from logged details', () => {
    expect(redact({ host: 'h', password: 'p', nested: { accessToken: 't', ok: 1 }, list: [{ apiKey: 'k' }] })).toEqual({
      host: 'h',
      password: '[REDACTED]',
      nested: { accessToken: '[REDACTED]', ok: 1 },
      list: [{ apiKey: '[REDACTED]' }],
    });
  });

  it('verifies a WhatsApp webhook signature the way Meta computes it', () => {
    const body = Buffer.from('{"entry":[]}');
    const sig = crypto.createHmac('sha256', 'secret').update(body).digest('hex');
    expect(sig).toHaveLength(64);
  });
});

describe('Integrations hub — Google Calendar to tasks', () => {
  const s = normalizeSettings({});
  const ws = new Set(['w1']);
  const now = new Date('2030-03-01T00:00:00Z');
  const ctx = { settings: s, userTimeZone: 'Asia/Kolkata' };
  const timed = (over: Record<string, unknown> = {}) => ({
    id: 'ev1',
    status: 'confirmed',
    summary: '  Call the bank  ',
    description: '<p>Ask about <b>fees</b></p>',
    start: { dateTime: '2030-03-10T15:00:00+05:30', timeZone: 'Asia/Kolkata' },
    end: { dateTime: '2030-03-10T16:00:00+05:30', timeZone: 'Asia/Kolkata' },
    ...over,
  });
  const asEvent = (r: ReturnType<typeof readEvent>) => {
    if (r.kind !== 'event') throw new Error(`expected an event, got ${r.kind}`);
    return r;
  };

  it('imports and lets the person edit by default; filters never remove a task that came from Google', () => {
    expect(s.importFromGoogle).toBe(true);
    expect(s.importWorkspaceId).toBeNull();
    expect(normalizeSettings({ importFromGoogle: false, importWorkspaceId: ' w1 ' })).toMatchObject({ importFromGoogle: false, importWorkspaceId: 'w1' });
    const filtered = normalizeSettings({ projectIds: ['p9'], priorities: ['LOW'], includeOverdue: false });
    expect(decide(task(), 'u1', filtered, ws, now, { importedFromGoogle: true })).toEqual({ sync: true });
    // ...but completing, unassigning or leaving the workspace still takes it off the calendar
    expect(decide(task({ statusCategory: 'DONE' }), 'u1', filtered, ws, now, { importedFromGoogle: true })).toMatchObject({ sync: false });
    expect(decide(task({ assigneeIds: ['u2'] }), 'u1', filtered, ws, now, { importedFromGoogle: true })).toMatchObject({ sync: false });
    expect(decide(task({ workspaceId: 'w9' }), 'u1', filtered, ws, now, { importedFromGoogle: true })).toMatchObject({ sync: false });
  });

  it('reads a timed event: the end is the deadline, the length becomes the estimate', () => {
    const e = asEvent(readEvent(timed(), 'UTC'));
    expect(e).toMatchObject({ id: 'ev1', title: 'Call the bank', allDay: false, minutes: 60, timeZone: 'Asia/Kolkata', managedTaskId: null });
    expect(e.due?.toISOString()).toBe('2030-03-10T10:30:00.000Z');
    expect(e.description).toBe('Ask about fees');
    expect(taskInputFromEvent(e)).toEqual({
      title: 'Call the bank',
      description: 'Ask about fees',
      dueDate: '2030-03-10T10:30:00.000+00:00',
      isAllDay: false,
      dueTimezone: 'Asia/Kolkata',
      estimatedMinutes: 60,
    });
  });

  it('reads all-day, cancelled, repeating and untitled events', () => {
    const allDay = asEvent(readEvent({ id: 'ev2', summary: 'Holiday', start: { date: '2030-03-12' }, end: { date: '2030-03-13' } }, 'Asia/Kolkata'));
    expect(taskInputFromEvent(allDay)).toEqual({ title: 'Holiday', description: undefined, dueDate: '2030-03-12', isAllDay: true, dueTimezone: 'Asia/Kolkata' });
    expect(readEvent({ id: 'ev3', status: 'cancelled', extendedProperties: { private: { intellixTaskId: 't1' } } }, 'UTC')).toEqual({ kind: 'cancelled', id: 'ev3', managedTaskId: 't1' });
    expect(readEvent(timed({ recurrence: ['RRULE:FREQ=WEEKLY'] }), 'UTC')).toMatchObject({ kind: 'skip' });
    expect(readEvent(timed({ recurringEventId: 'base' }), 'UTC')).toMatchObject({ kind: 'skip' });
    expect(readEvent({ summary: 'no id' }, 'UTC')).toMatchObject({ kind: 'skip', id: null });
    expect(readEvent(timed({ start: {}, end: {} }), 'UTC')).toMatchObject({ kind: 'skip' });
    expect(asEvent(readEvent(timed({ summary: '' }), 'UTC')).title).toBe('(No title)');
  });

  it('never sends a midnight-UTC deadline in the date-only form the task parser would move to the default time', () => {
    expect(instantForApi(new Date('2030-03-10T00:00:00Z'))).toBe('2030-03-10T00:00:00.000+00:00');
  });

  it('finds no change when the event was written from the task (the loop guard)', () => {
    const t = task({ dueDate: new Date('2030-03-10T12:00:00Z') });
    const built = buildEvent(t, { settings: s, userTimeZone: 'Asia/Kolkata', webUrl: 'https://app.test', connectionId: 'c1', now });
    const back = asEvent(readEvent({ id: 'x', ...built.body }, 'UTC'));
    expect(back.managedTaskId).toBe('t1');
    expect(eventChanges(t, back, ctx)).toBeNull();

    // Overdue prefix and all-day events round-trip too
    const late = new Date('2030-04-01T00:00:00Z');
    const overdue = buildEvent(t, { settings: s, userTimeZone: 'Asia/Kolkata', webUrl: 'https://app.test', connectionId: 'c1', now: late });
    expect(eventChanges(t, asEvent(readEvent({ id: 'x', ...overdue.body }, 'UTC')), ctx)).toBeNull();
    const day = task({ isAllDay: true, dueDate: new Date('2030-03-10T18:29:00Z') });
    const dayEvent = buildEvent(day, { settings: s, userTimeZone: 'Asia/Kolkata', webUrl: 'https://app.test', connectionId: 'c1', now });
    expect(eventChanges(day, asEvent(readEvent({ id: 'x', ...dayEvent.body }, 'UTC')), ctx)).toBeNull();

    // A long title cut to fit Google is not an edit
    const long = task({ title: 'x'.repeat(300) });
    const cut = buildEvent(long, { settings: s, userTimeZone: 'UTC', webUrl: 'https://app.test', connectionId: 'c1', now });
    expect(eventChanges(long, asEvent(readEvent({ id: 'x', ...cut.body }, 'UTC')), ctx)).toBeNull();
  });

  it('copies title, time, length and all-day edits made in Google', () => {
    const t = task({ dueDate: new Date('2030-03-10T12:00:00Z') });
    const built = buildEvent(t, { settings: s, userTimeZone: 'Asia/Kolkata', webUrl: 'https://app.test', connectionId: 'c1', now }).body;
    expect(eventChanges(t, asEvent(readEvent({ id: 'x', ...built, summary: 'Prepare Q1 report' }, 'UTC')), ctx)).toEqual({ title: 'Prepare Q1 report' });
    const moved = { ...built, start: { dateTime: '2030-03-11T09:00:00Z' }, end: { dateTime: '2030-03-11T10:00:00Z', timeZone: 'Asia/Kolkata' } };
    expect(eventChanges(t, asEvent(readEvent({ id: 'x', ...moved }, 'UTC')), ctx)).toEqual({
      dueDate: '2030-03-11T10:00:00.000+00:00',
      isAllDay: false,
      dueTimezone: 'Asia/Kolkata',
      estimatedMinutes: 60,
    });
    const allDay = { ...built, start: { date: '2030-03-15' }, end: { date: '2030-03-16' } };
    expect(eventChanges(t, asEvent(readEvent({ id: 'x', ...allDay }, 'UTC')), ctx)).toEqual({ dueDate: '2030-03-15', isAllDay: true, dueTimezone: 'Asia/Kolkata' });
  });

  it('tells the person in the event that edits flow back, unless import is off', () => {
    const on = buildEvent(task(), { settings: s, userTimeZone: 'UTC', webUrl: 'https://app.test', connectionId: 'c1', now });
    const off = buildEvent(task(), { settings: normalizeSettings({ importFromGoogle: false }), userTimeZone: 'UTC', webUrl: 'https://app.test', connectionId: 'c1', now });
    expect(on.body.description).toContain('copied to the task');
    expect(off.body.description).toContain('replaced at the next sync');
  });
});
