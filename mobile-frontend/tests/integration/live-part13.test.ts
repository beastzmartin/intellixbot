/// <reference types="node" />
/**
 * Live checks for repo unit 13 (notifications) against an isolated backend.
 * Skipped unless set (never commit them):
 *   MOBILE_API_URL        isolated QA API (localhost only unless MOBILE_QA_ALLOW_REMOTE=1)
 *   MOBILE_QA_PHONE       fresh fictitious number: workspace OWNER (registers)
 *   MOBILE_QA_PHONE_2     fresh fictitious number: second identity who receives work
 *   MOBILE_QA_OTP         the QA environment's test OTP
 *
 * Journey: the owner assigns a task to the second identity → the app's own
 * realtime client (Node's WebSocket) receives notification.created on the
 * person's room; a redelivered event is accepted once → the inbox lists it →
 * it opens its task → mark read lowers the authoritative per-workspace count →
 * archive / restore / snooze / read-all → quiet hours and preferences → a
 * device token registers and unregisters; unregister after sign-out fails
 * without throwing → deleting the task and removing the member give safe
 * destinations.
 */

import {randomUUID} from 'crypto';

jest.mock('../../src/config/environment', () => ({getEnvironment: () => ({apiOrigin: process.env.MOBILE_API_URL ?? 'http://127.0.0.1:9'})}));

import {unwrapSuccessEnvelope} from '../../src/api/client';
import {parseAuthOutcome} from '../../src/features/auth/outcome';
import {decideTap, isIanaTimeZone, notificationTarget, SeenEvents, tabQuery} from '../../src/features/notifications/logic';
import {DevicesSchema, NotificationPageSchema, PreferencesSchema, QuietHoursSchema, UnreadByWorkspaceSchema} from '../../src/features/notifications/schemas';
import {RealtimeClient, type RealtimeDomainEvent, type WebSocketLike} from '../../src/infrastructure/realtime/realtimeClient';

const API = process.env.MOBILE_API_URL;
const OWNER = process.env.MOBILE_QA_PHONE;
const MEMBER = process.env.MOBILE_QA_PHONE_2;
const OTP = process.env.MOBILE_QA_OTP;
const localOnly = API == null || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(API) || process.env.MOBILE_QA_ALLOW_REMOTE === '1';
const NodeWebSocket = (globalThis as {WebSocket?: new (url: string) => WebSocketLike}).WebSocket;
const d = API != null && OWNER != null && MEMBER != null && OTP != null && localOnly && NodeWebSocket != null ? describe : describe.skip;

let owner = '';
let member = '';
let memberId = '';
let workspaceId = '';
let projectId = '';
let taskId = '';
let notificationId = '';

async function call(t: string | null, method: string, path: string, body?: unknown): Promise<{status: number; data: unknown; code: string | undefined}> {
  const res = await fetch(`${API}/api/v1${path}`, {method, headers: {'Content-Type': 'application/json', ...(t ? {Authorization: `Bearer ${t}`} : {})}, ...(body != null ? {body: JSON.stringify(body)} : {})});
  const text = await res.text();
  const raw = text ? (JSON.parse(text) as {error?: {code?: string}}) : {};
  return {status: res.status, data: unwrapSuccessEnvelope(raw), code: raw.error?.code};
}

async function register(phone: string, name: string): Promise<string> {
  const c = (await call(null, 'POST', '/auth/register', {identifier: phone, displayName: name, acceptTerms: true})).data as {challengeId: string};
  const o = parseAuthOutcome((await call(null, 'POST', '/auth/register/verify', {challengeId: c.challengeId, otp: OTP, clientPlatform: 'IOS'})).data);
  if (o?.outcome !== 'SESSION') {
    throw new Error('registration failed');
  }
  return o.accessToken;
}

const unreadHere = async (): Promise<number> => UnreadByWorkspaceSchema.parse((await call(member, 'GET', '/notifications/unread-by-workspace')).data).byWorkspace[workspaceId] ?? 0;

d('live repo unit 13', () => {
  jest.setTimeout(240_000);
  const events: RealtimeDomainEvent[] = [];
  let socket: RealtimeClient | null = null;

  beforeAll(async () => {
    owner = await register(OWNER as string, 'QA Owner 13');
    await call(owner, 'POST', '/me/onboarding/welcome', {displayName: 'QA Owner 13', timezone: 'UTC', startOwn: true});
    workspaceId = ((await call(owner, 'POST', '/me/onboarding/workspace', {name: 'Mobile QA Part 13'})).data as {workspace: {id: string}}).workspace.id;
    await call(owner, 'POST', '/me/onboarding/business', {businessName: 'QA', timezone: 'UTC'});
    await call(owner, 'POST', '/me/onboarding/skip', {step: 'TEAM'});
    await call(owner, 'POST', '/me/onboarding/skip', {step: 'FIRST_ACTION'});
    await call(owner, 'POST', '/me/context/switch-workspace', {workspaceId});
    member = await register(MEMBER as string, 'QA Receiver 13');
    await call(owner, 'POST', `/workspaces/${workspaceId}/invitations`, {recipientPhoneNumber: MEMBER, invitationType: 'EMPLOYEE', sendViaWhatsapp: false, assignDirectlyIfExisting: false});
    const inv = ((await call(member, 'GET', '/me/invitations')).data as Array<{id: string}>)[0];
    expect((await call(member, 'POST', `/invitations/${inv?.id}/accept`, {})).status).toBe(200);
    await call(member, 'POST', '/me/context/switch-workspace', {workspaceId});
    projectId = ((await call(owner, 'POST', `/workspaces/${workspaceId}/projects`, {name: 'QA Notify', identifierPrefix: 'QN'})).data as {id: string}).id;

    // The receiver's app is connected before work is assigned.
    socket = new RealtimeClient(url => new (NodeWebSocket as new (u: string) => WebSocketLike)(url));
    socket.subscribeEvents(e => events.push(e));
    socket.connect(() => member);
    for (let i = 0; i < 40 && socket.getStatus() !== 'connected'; i++) {
      await new Promise(r => setTimeout(r, 100));
    }
  });

  afterAll(async () => {
    socket?.disconnect();
    for (const t of [owner, member]) {
      if (t) {
        await call(t, 'POST', '/auth/logout');
      }
    }
  });

  it('assigning work reaches the second identity live and in the inbox; a repeated event counts once', async () => {
    const memberUserId = ((await call(member, 'GET', '/auth/me')).data as {id: string}).id;
    const before = await unreadHere();
    const created = await call(owner, 'POST', `/projects/${projectId}/tasks`, {title: 'QA assigned task', assigneeIds: [memberUserId], idempotencyKey: randomUUID()});
    expect(created.status).toBe(201);
    taskId = (created.data as {id: string}).id;
    for (let i = 0; i < 50 && !events.some(e => e.eventType === 'notification.created'); i++) {
      await new Promise(r => setTimeout(r, 100));
    }
    const live = events.find(e => e.eventType === 'notification.created');
    expect(live).toBeDefined();
    const seen = new SeenEvents();
    expect(seen.first(live?.eventId)).toBe(true);
    expect(seen.first(live?.eventId)).toBe(false); // redelivery → no second refresh

    const page = NotificationPageSchema.parse((await call(member, 'GET', `/notifications?${new URLSearchParams(Object.entries({...tabQuery('unread', {workspaceId}), limit: 30, offset: 0}).map(([k, v]) => [k, String(v)])).toString()}`)).data);
    const item = page.data.find(n => n.resourceType?.toLowerCase() === 'task' && n.resourceId === taskId);
    expect(item).toBeDefined();
    notificationId = item?.id ?? '';
    expect(await unreadHere()).toBe(before + page.data.filter(n => n.id === notificationId).length);

    const target = notificationTarget(item ?? {resourceType: null, resourceId: null, workspaceId: null});
    expect(target).toEqual({kind: 'task', workspaceId, taskId});
    expect(decideTap(target, workspaceId, new Set([workspaceId]))).toMatchObject({kind: 'open'});
    expect((await call(member, 'GET', `/tasks/${taskId}`)).status).toBe(200); // the entity opens
  });

  it('mark read lowers the authoritative per-workspace count; archive, restore, snooze, read-all', async () => {
    const before = await unreadHere();
    expect((await call(member, 'POST', `/notifications/${notificationId}/read`)).status).toBeLessThan(300);
    expect(await unreadHere()).toBe(before - 1);
    expect((await call(member, 'POST', `/notifications/${notificationId}/read`)).status).toBeLessThan(300); // idempotent replay
    expect(await unreadHere()).toBe(before - 1);
    await call(member, 'POST', `/notifications/${notificationId}/archive`);
    const archived = NotificationPageSchema.parse((await call(member, 'GET', '/notifications?isArchived=true&limit=30&offset=0')).data);
    expect(archived.data.some(n => n.id === notificationId)).toBe(true);
    await call(member, 'POST', `/notifications/${notificationId}/restore`);
    expect((await call(member, 'POST', `/notifications/${notificationId}/snooze`, {snoozedUntil: new Date(Date.now() + 3_600_000).toISOString()})).status).toBeLessThan(300);
    expect((await call(member, 'DELETE', `/notifications/${notificationId}/snooze`)).status).toBe(200);
    expect((await call(owner, 'POST', `/notifications/${notificationId}/read`)).status).toBe(404); // someone else's
    expect((await call(member, 'POST', `/notifications/read-all?workspaceId=${workspaceId}`)).status).toBeLessThan(300);
    expect(await unreadHere()).toBe(0);
  });

  it('quiet hours and preferences round-trip; the app refuses unknown time zones the server would store', async () => {
    const q = QuietHoursSchema.parse((await call(member, 'PATCH', '/notifications/quiet-hours', {enabled: true, startTime: '22:00', endTime: '07:00', timezone: 'Asia/Kolkata'})).data);
    expect(q).toMatchObject({enabled: true, timezone: 'Asia/Kolkata'});
    expect(isIanaTimeZone('Nowhere/Land')).toBe(false); // MOB13-002: the server accepts it, so the app checks first
    const p = PreferencesSchema.parse((await call(member, 'PATCH', '/notifications/preferences', {category: 'ASSIGNMENT', channel: 'EMAIL', enabled: false, eventKey: '*'})).data);
    expect(p.rawPreferences.some(r => r.category === 'ASSIGNMENT' && r.channel === 'EMAIL' && !r.enabled)).toBe(true);
  });

  it('device registration through the native path; unregister after sign-out fails without throwing', async () => {
    const dev = (await call(member, 'POST', '/notifications/devices', {platform: 'IOS', providerType: 'APNS', token: `qa-${randomUUID()}-${randomUUID()}`, deviceName: 'QA device'})).data as {id: string};
    expect(DevicesSchema.parse((await call(member, 'GET', '/notifications/devices')).data).some(x => x.id === dev.id)).toBe(true);
    expect((await call(member, 'DELETE', `/notifications/devices/${dev.id}`)).status).toBe(200);
    expect(DevicesSchema.parse((await call(member, 'GET', '/notifications/devices')).data).some(x => x.id === dev.id && x.status === 'ACTIVE')).toBe(false);
    // A stale session: the cleanup call is refused, and sign-out continues regardless (SessionManager sign-out task).
    expect((await call('not-a-valid-token', 'DELETE', `/notifications/devices/${dev.id}`)).status).toBe(401);
  });

  it('a deleted task and a removed member both end on safe destinations', async () => {
    expect((await call(owner, 'DELETE', `/tasks/${taskId}`)).status).toBeLessThan(300);
    expect([403, 404]).toContain((await call(member, 'GET', `/tasks/${taskId}`)).status);
    memberId = (((await call(owner, 'GET', `/workspaces/${workspaceId}/people?tab=all`)).data as {items: Array<{id: string; name: string}>}).items.find(p => p.name === 'QA Receiver 13')?.id) ?? '';
    expect((await call(owner, 'DELETE', `/workspaces/${workspaceId}/members/${memberId}`, {})).status).toBe(200);
    const ctx = (await call(member, 'GET', '/me/context')).data as {workspaces: Array<{id: string}>};
    const stillMember = new Set(ctx.workspaces.map(w => w.id));
    expect(decideTap({kind: 'task', workspaceId, taskId}, 'some-other-workspace', stillMember)).toEqual({kind: 'not-member'});
  });
});
