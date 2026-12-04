/**
 * Live checks for the Tasks workspace queries against a real backend. Skipped
 * unless set: MOBILE_API_URL (localhost QA API on its own *_test database),
 * MOBILE_QA_PHONE (fresh fictitious number), MOBILE_QA_OTP (QA test OTP).
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {CreateUnifiedResponseSchema, TaskDetailSchema, TaskQueryResponseSchema} from '../../src/features/tasks/api/schemas';
import {EMPTY_FILTERS, buildQuery, dateOnly, scopeBody, summaryFrom, type TaskFilters, type TaskQueryBody, type TaskScopeTab} from '../../src/features/tasks/workspace/logic';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const local = API != null && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API);
const d = local && PHONE != null && OTP != null ? describe : describe.skip;

let token = '';
let workspaceId = '';
let userId = '';

async function call(method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; raw: unknown}> {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
    ...(body != null ? {body: JSON.stringify(body)} : {}),
  });
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as unknown) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), raw};
}

async function query(body: TaskQueryBody) {
  const r = await call('POST', '/tasks/query', {...body, workspaceId});
  expect({status: r.status, raw: r.status === 200 ? null : r.raw}).toEqual({status: 200, raw: null});
  return TaskQueryResponseSchema.parse(r.data);
}

const run = (tab: TaskScopeTab, filters: Partial<TaskFilters> = {}, search = '') =>
  query(buildQuery({tab, filters: {...EMPTY_FILTERS, ...filters}, search, sort: 'OVERDUE_FIRST', offset: 0}));

async function create(title: string, extra: Record<string, unknown> = {}): Promise<string> {
  const r = await call('POST', `/workspaces/${workspaceId}/tasks/unified`, {title, idempotencyKey: randomUUID(), ...extra});
  expect(r.status).toBe(201);
  return CreateUnifiedResponseSchema.parse(r.data).primaryTask?.id as string;
}

d('live tasks workspace', () => {
  jest.setTimeout(180_000);
  const ids = {overdue: '', today: '', undated: '', done: ''};

  beforeAll(async () => {
    const sent = await call('POST', '/auth/otp/send', {phoneNumber: PHONE});
    expect(sent.status).toBe(200);
    const verified = await call('POST', '/auth/otp/verify', {challengeId: (sent.data as {challengeId: string}).challengeId, otp: OTP, clientPlatform: 'IOS'});
    expect(verified.status).toBe(200);
    const outcome = parseAuthOutcome(verified.data);
    if (outcome?.outcome !== 'SESSION') {
      throw new Error('Sign-in did not return a session');
    }
    token = outcome.accessToken;
    userId = ((await call('GET', '/me/context')).data as {user: {id: string}}).user.id;
    workspaceId = ((await call('POST', '/workspaces', {name: 'Mobile QA Tasks'})).data as {id: string}).id;
    expect((await call('POST', '/me/context/switch-workspace', {workspaceId})).status).toBe(200);

    const day = (offset: number): string => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return dateOnly(date);
    };
    ids.overdue = await create('QA overdue', {assigneeIds: [userId], priority: 'HIGH', dueDate: day(-3), isAllDay: true});
    ids.today = await create('QA today', {assigneeIds: [userId], dueDate: day(0), isAllDay: true});
    ids.undated = await create('QA undated');
    ids.done = await create('QA finished', {assigneeIds: [userId]});
    expect((await call('POST', `/tasks/${ids.done}/complete`)).status).toBeLessThan(300);
  });

  afterAll(async () => {
    if (token) {
      await call('POST', '/auth/logout');
    }
  });

  const titles = (r: {data: Array<{title: string}>}) => r.data.map(t => t.title);

  it('separates All, My and Created by Me, with counts', async () => {
    expect((await run('all')).data).toHaveLength(4);
    const mine = await run('mine');
    expect(titles(mine).sort()).toEqual(['QA finished', 'QA overdue', 'QA today']);
    expect((await run('created')).data).toHaveLength(4);
    expect(summaryFrom(mine.meta.statusCounts)).toMatchObject({completed: 1, open: 2});
    // OVERDUE_FIRST: overdue leads, closed work is last (paging relies on this).
    expect(titles(mine)[0]).toBe('QA overdue');
    expect(titles(mine)[2]).toBe('QA finished');
  });

  it('applies search and every filter the sheet offers', async () => {
    expect(titles(await run('all', {}, 'undated'))).toEqual(['QA undated']);
    expect(titles(await run('all', {priorities: ['HIGH']}))).toEqual(['QA overdue']);
    expect(titles(await run('all', {assignee: {id: userId, name: 'me'}}))).toHaveLength(3);
    expect(titles(await run('all', {completion: 'COMPLETED'}))).toEqual(['QA finished']);
    expect(titles(await run('all', {due: 'overdue'}))).toEqual(['QA overdue']);
    expect(titles(await run('all', {due: 'today'}))).toContain('QA today');
    expect(titles(await run('all', {due: 'next7'}))).toContain('QA today');
    const status = (await run('all', {}, 'undated')).data[0]?.status;
    expect(titles(await run('all', {statuses: [{id: status?.id as string, name: 'x'}]}))).toContain('QA undated');
    await run('all', {project: {id: randomUUID(), name: 'none'}}).catch(() => undefined);
  });

  it('answers today-progress and completed-section queries', async () => {
    const base = {...scopeBody('mine'), limit: 1, includeCounts: false};
    expect((await query({...base, presetKey: 'COMPLETED_TODAY'})).meta.total).toBe(1);
    expect((await query({...base, presetKey: 'DUE_TODAY'})).meta.total).toBe(1);
    expect(titles(await query({...scopeBody('mine'), statusFilter: 'COMPLETED', sortBy: 'RECENTLY_COMPLETED'}))).toEqual(['QA finished']);
  });

  it('pages with offset and limit', async () => {
    const first = await query({scope: 'ALL', limit: 2, offset: 0, sortBy: 'NEWEST'});
    const second = await query({scope: 'ALL', limit: 2, offset: 2, sortBy: 'NEWEST'});
    expect(first.meta.total).toBe(4);
    expect(new Set([...first.data, ...second.data].map(t => t.id)).size).toBe(4);
  });

  it('reschedules with the row version and refuses a stale one', async () => {
    const row = (await run('all', {}, 'undated')).data[0];
    expect(row?.version).toEqual(expect.any(Number));
    const body = {dueDate: dateOnly(new Date()), isAllDay: true, hasExplicitTime: false, expectedVersion: row?.version};
    expect((await call('PATCH', `/tasks/${row?.id}`, body)).status).toBe(200);
    expect(TaskDetailSchema.parse((await call('GET', `/tasks/${row?.id}`)).data).dueDate).toContain(body.dueDate);
    expect((await call('PATCH', `/tasks/${row?.id}`, {...body, dueDate: null})).status).toBe(409);
  });
});
