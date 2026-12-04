/// <reference types="node" />
/**
 * Live checks for repo unit 14 against an isolated backend. Skipped unless
 * set (never commit them):
 *   MOBILE_API_URL         isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_PHONE        fresh fictitious number (registers; owns two workspaces)
 *   MOBILE_QA_OTP          the QA environment's test OTP
 *
 * Journey: rapid searches across a workspace switch (the runner shows only
 * the last query of the current workspace) → My Work spans both workspaces
 * and asks before switching → saved views create / reorder / reopen; a
 * deleted view and a deleted task give safe states → dashboard: unknown
 * widget refused, placeholder for widgets the app can't draw, revision
 * conflict, reset → action center restore → activity, counts, CSV export →
 * workspace pin and reorder.
 */

import {randomUUID} from 'crypto';

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {groupMyWork, isRenderableWidget, moveItem, SearchRunner, searchRows} from '../../src/features/daily/logic';
import {ActivityCountsSchema, ActivityPageSchema, LayoutSchema, MyWorkSchema, ResolveSchema, SavedViewSchema, SavedViewsSchema, SearchResultsSchema, ViewTasksSchema, type SearchResults} from '../../src/features/daily/schemas';
import {decideTap} from '../../src/features/notifications/logic';

const API = process.env.MOBILE_API_URL;
const PHONE = process.env.MOBILE_QA_PHONE;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const d = API != null && PHONE != null && OTP != null && localOnly ? describe : describe.skip;

let t = '';
let ws1 = '';
let ws2 = '';
let task1 = '';
let task2 = '';
const TERM = `zq${Date.now().toString(36)}`;

async function call(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<{status: number; data: unknown; code: string | undefined; type: string | null}> {
  const res = await fetch(`${API}/api/v1${path}`, {method, ...(signal != null ? {signal} : {}), headers: {'Content-Type': 'application/json', Authorization: `Bearer ${t}`}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  let raw: {error?: {code?: string}} = {};
  try {
    raw = text ? (JSON.parse(text) as {error?: {code?: string}}) : {};
  } catch {
    raw = {};
  }
  return {status: res.status, data: unwrapSuccessEnvelope(raw), code: raw.error?.code, type: res.headers.get('content-type')};
}

async function taskIn(ws: string, title: string): Promise<string> {
  await call('POST', '/me/context/switch-workspace', {workspaceId: ws});
  const me = ((await call('GET', '/auth/me')).data as {id: string}).id;
  const p = ((await call('POST', `/workspaces/${ws}/projects`, {name: `QA ${title}`, identifierPrefix: `Q${Math.floor(Math.random() * 900 + 100)}`})).data as {id: string}).id;
  return ((await call('POST', `/projects/${p}/tasks`, {title, assigneeIds: [me], idempotencyKey: randomUUID()})).data as {id: string}).id;
}

d('live repo unit 14', () => {
  jest.setTimeout(240_000);

  beforeAll(async () => {
    const c = (await fetch(`${API}/api/v1/auth/register`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({identifier: PHONE, displayName: 'QA Daily 14', acceptTerms: true})}).then(r => r.json())) as {data?: {challengeId: string}; challengeId?: string};
    const challengeId = c.data?.challengeId ?? c.challengeId;
    const v = await fetch(`${API}/api/v1/auth/register/verify`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({challengeId, otp: OTP, clientPlatform: 'IOS'})}).then(r => r.json());
    const o = parseAuthOutcome(unwrapSuccessEnvelope(v));
    t = o?.outcome === 'SESSION' ? o.accessToken : '';
    await call('POST', '/me/onboarding/welcome', {displayName: 'QA Daily 14', timezone: 'UTC', startOwn: true});
    ws1 = ((await call('POST', '/me/onboarding/workspace', {name: 'Mobile QA Part 14 A'})).data as {workspace: {id: string}}).workspace.id;
    await call('POST', '/me/onboarding/business', {businessName: 'QA Biz', timezone: 'UTC'});
    await call('POST', '/me/onboarding/skip', {step: 'TEAM'});
    await call('POST', '/me/onboarding/skip', {step: 'FIRST_ACTION'});
    ws2 = ((await call('POST', '/workspaces', {name: 'Mobile QA Part 14 B', type: 'ORGANIZATION'})).data as {id: string}).id;
    task1 = await taskIn(ws1, `${TERM} alpha`);
    task2 = await taskIn(ws2, `${TERM} beta`);
    await call('POST', '/me/context/switch-workspace', {workspaceId: ws1});
  });

  afterAll(async () => {
    if (t) {
      await call('POST', '/auth/logout');
    }
  });

  it('rapid searches across a workspace switch show only the last query of the current workspace', async () => {
    const shown: Array<{ws: string; titles: string[]}> = [];
    const runnerFor = (ws: string): SearchRunner<SearchResults> =>
      new SearchRunner<SearchResults>(
        async (q, signal) => {
          const r = await call('GET', `/search?workspaceId=${ws}&q=${encodeURIComponent(q)}`, undefined, signal).catch(() => null);
          return r == null ? null : r.status === 200 ? {ok: true, data: SearchResultsSchema.parse(r.data)} : {ok: false, message: String(r.status)};
        },
        res => res.status === 'ready' && shown.push({ws, titles: searchRows(res.data as SearchResults, ws).map(x => x.title)}),
        50,
      );
    const a = runnerFor(ws1);
    a.update(TERM.slice(0, 3));
    a.update(TERM.slice(0, 5));
    a.update(TERM); // only this one is sent
    await new Promise(r => setTimeout(r, 30));
    a.dispose(); // the person switches workspace before the answer arrives
    const b = runnerFor(ws2);
    b.update(TERM);
    await new Promise(r => setTimeout(r, 1500));
    // One answer, from the second workspace only (its task and the project named after it), nothing from the first.
    expect(shown).toHaveLength(1);
    expect(shown[0]?.ws).toBe(ws2);
    expect(shown[0]?.titles).toContain(`${TERM} beta`);
    expect(shown[0]?.titles.some(x => x.includes('alpha'))).toBe(false);
    // Each workspace answers for itself only.
    const inA = SearchResultsSchema.parse((await call('GET', `/search?workspaceId=${ws1}&q=${TERM}`)).data);
    expect(inA.tasks.map(x => x.id)).toEqual([task1]);
  });

  it('My Work spans both workspaces and asks before switching', async () => {
    const work = MyWorkSchema.parse((await call('GET', '/me/my-work')).data);
    const groups = groupMyWork(work, ws1);
    expect(groups[0]?.workspaceId).toBe(ws1);
    const other = work.items.find(i => i.id === task2);
    expect(other?.workspace?.id).toBe(ws2);
    expect(decideTap({kind: 'task', workspaceId: ws2, taskId: task2}, ws1, new Set([ws1, ws2]))).toEqual({kind: 'switch', target: {kind: 'task', workspaceId: ws2, taskId: task2}, workspaceId: ws2});
    expect(MyWorkSchema.parse((await call('GET', `/me/my-work?workspaceIds=${ws2}`)).data).items.every(i => i.workspace?.id === ws2)).toBe(true);
  });

  it('saved views: create, reorder, reopen; a deleted view and a deleted task end safely', async () => {
    const v1 = SavedViewSchema.parse((await call('POST', `/workspaces/${ws1}/views`, {name: 'QA first', viewType: 'LIST'})).data);
    const v2 = SavedViewSchema.parse((await call('POST', `/workspaces/${ws1}/views`, {name: 'QA second', viewType: 'BOARD'})).data);
    const list = SavedViewsSchema.parse((await call('GET', `/workspaces/${ws1}/views`)).data).filter(v => v.id === v1.id || v.id === v2.id);
    const reordered = moveItem(list, list.findIndex(v => v.id === v2.id), -1);
    await call('PATCH', `/workspaces/${ws1}/views/reorder`, {orderedViewIds: reordered.map(v => v.id)});
    const after = SavedViewsSchema.parse((await call('GET', `/workspaces/${ws1}/views`)).data).filter(v => v.id === v1.id || v.id === v2.id);
    expect(after.map(v => v.id)).toEqual([v2.id, v1.id]);
    const reopened = ViewTasksSchema.parse((await call('GET', `/views/${v1.id}/tasks?limit=30&offset=0`)).data);
    expect(reopened.view.id).toBe(v1.id);
    expect(reopened.data.some(x => x.id === task1)).toBe(true);
    await call('DELETE', `/views/${v1.id}`);
    expect((await call('GET', `/views/${v1.id}/tasks?limit=30&offset=0`)).status).toBe(404);
    // A search result whose task was deleted lands on not-found.
    await call('DELETE', `/tasks/${task1}`);
    expect([403, 404]).toContain((await call('GET', `/tasks/${task1}`)).status);
  });

  it('dashboard: placeholder for widgets the app can’t draw, unknown widget refused, conflict, reset', async () => {
    const resolve = ResolveSchema.parse((await call('GET', `/workspaces/${ws1}/dashboards/resolve`)).data);
    const layout = LayoutSchema.parse((await call('GET', `/workspaces/${ws1}/dashboards/layout?perspective=${resolve.activeDashboard}`)).data);
    expect(layout.widgets.length).toBeGreaterThan(0);
    expect(layout.widgets.some(w => !isRenderableWidget(w.widgetId))).toBe(true); // e.g. operations_health → placeholder
    const unknown = await call('PUT', `/workspaces/${ws1}/dashboards/layout`, {perspective: layout.perspective, expectedRevision: layout.revision, widgets: [{instanceId: 'x', widgetId: 'not_a_widget_2030', colSpan: 12, rowOrder: 0}]});
    expect(unknown.code).toBe('UNKNOWN_WIDGET_ID');
    const two = layout.widgets.slice(0, 2).map((w, i) => ({instanceId: w.instanceId, widgetId: w.widgetId, colSpan: w.colSpan, rowOrder: i}));
    const saved = LayoutSchema.parse((await call('PUT', `/workspaces/${ws1}/dashboards/layout`, {perspective: layout.perspective, expectedRevision: layout.revision, widgets: two})).data);
    expect(saved.isCustomized).toBe(true);
    expect((await call('PUT', `/workspaces/${ws1}/dashboards/layout`, {perspective: layout.perspective, expectedRevision: layout.revision, widgets: two})).status).toBe(409);
    const reset = LayoutSchema.parse((await call('POST', `/workspaces/${ws1}/dashboards/layout/reset`, {perspective: layout.perspective})).data);
    expect(reset.isCustomized).toBe(false);
    expect(reset.widgets.length).toBe(layout.defaultWidgets.length);
    expect((await call('POST', `/workspaces/${ws1}/dashboards/action-center/restore`)).status).toBeLessThan(300);
  });

  it('activity feed, counts and CSV export', async () => {
    const page = ActivityPageSchema.parse((await call('GET', `/workspaces/${ws1}/activity?limit=30&offset=0&datePreset=last7days`)).data);
    expect(page.total).toBeGreaterThanOrEqual(page.items.length);
    expect(ActivityCountsSchema.safeParse((await call('GET', `/workspaces/${ws1}/activity/counts`)).data).success).toBe(true);
    expect((await call('GET', `/workspaces/${ws1}/activity?unknown=1`)).status).toBe(400);
    const csv = await call('GET', `/workspaces/${ws1}/activity/export?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.type).toMatch(/text\/csv/);
  });

  it('workspace pin and reorder are saved on the server', async () => {
    expect((await call('PUT', `/me/workspaces/${ws2}/preference`, {isPinned: true})).status).toBe(200);
    expect((await call('PUT', '/me/workspaces/reorder', {orderedWorkspaceIds: [ws2, ws1]})).status).toBe(200);
    const ctx = (await call('GET', '/me/context')).data as {workspaces: Array<{id: string; isPinned?: boolean}>};
    expect(ctx.workspaces.find(w => w.id === ws2)?.isPinned).toBe(true);
  });
});
