/**
 * Repo unit 13 — inbox rules, duplicate events, tap decisions (incl. revoked
 * workspace), quiet hours, preference matrix, push registration (unavailable,
 * denied permission, rotation, sign-out cleanup that tolerates network
 * failure), push payload filtering, offline replay and the pending target.
 */

const signOutTasks: Array<() => Promise<void>> = [];
jest.mock('../../../src/session', () => ({
  sessionManager: {
    registerSignOutTask: (t: () => Promise<void>) => {
      signOutTasks.push(t);
      return () => undefined;
    },
    subscribeToSessionChanges: () => () => undefined,
    performProtectedRequest: jest.fn(),
  },
}));
jest.mock('../../../src/features/notifications/api', () => ({
  loadPushStatus: jest.fn(),
  registerDevice: jest.fn(),
  unregisterDevice: jest.fn(),
  loadUnreadByWorkspace: jest.fn(),
  actOnNotification: jest.fn(),
  confirmPushReceipt: jest.fn(),
}));
jest.mock('../../../src/infrastructure/realtime/realtimeClient', () => ({realtimeClient: {subscribeEvents: () => () => undefined}}));

import * as api from '../../../src/features/notifications/api';
import {
  applyLocal,
  belongsInTab,
  canMute,
  decideTap,
  isIanaTimeZone,
  mergeNotifications,
  notificationTarget,
  preferenceMatrix,
  SeenEvents,
  snoozeOptions,
  tabQuery,
  validateQuietHours,
} from '../../../src/features/notifications/logic';
import {notificationCenter} from '../../../src/features/notifications/notificationCenter';
import {replayNotificationAction} from '../../../src/features/notifications/notificationOfflineService';
import {pushRegistration} from '../../../src/features/notifications/pushRegistration';
import type {AppNotification} from '../../../src/features/notifications/schemas';
import {NotificationPageSchema, NotificationSchema} from '../../../src/features/notifications/schemas';
import type {ConfirmedScope} from '../../../src/features/workspaces/types';
import {asOpenedPush, setPushAdapter, type PushAdapter, type PushToken} from '../../../src/infrastructure/push/pushAdapter';
import {consumePendingTarget, setPendingTarget} from '../../../src/navigation/openTarget';

const m = api as jest.Mocked<typeof api>;
const ok = <T,>(data: T) => ({ok: true as const, status: 200, data});
const netFail = {ok: false as const, status: 0, problem: {type: 'about:blank', title: 'Network', status: 0}, isNetworkError: true, isCancelled: false};
const n = (over: Partial<AppNotification>): AppNotification => ({id: 'n1', type: 'TASK_ASSIGNED', category: 'ASSIGNMENT', title: 'T', createdAt: '2026-12-04T10:00:00.000Z', readAt: null, archivedAt: null, ...over});

describe('inbox tabs and merging', () => {
  it('maps every tab to a server filter', () => {
    expect(tabQuery('all', {workspaceId: 'w'})).toEqual({workspaceId: 'w'});
    expect(tabQuery('unread', {category: 'MENTION'})).toEqual({category: 'MENTION', unreadOnly: true});
    // Engine V2: mentions are a server view (category MENTION or *.mentioned events).
    expect(tabQuery('mentions', {category: 'ASSIGNMENT'})).toEqual({view: 'mentions'});
    expect(tabQuery('important', {workspaceId: 'w'})).toEqual({workspaceId: 'w', view: 'important'});
    expect(tabQuery('needs_ack', {})).toEqual({view: 'needs_ack'});
    expect(tabQuery('archived', {})).toEqual({isArchived: true});
  });
  it('merges by id (duplicates never show twice), newest first', () => {
    const merged = mergeNotifications([n({id: 'a', createdAt: '2026-12-01T00:00:00Z'}), n({id: 'b', createdAt: '2026-12-03T00:00:00Z'})], [n({id: 'a', createdAt: '2026-12-01T00:00:00Z', readAt: 'x'}), n({id: 'c', createdAt: '2026-12-02T00:00:00Z'})]);
    expect(merged.map(x => x.id)).toEqual(['b', 'c', 'a']);
    expect(merged.find(x => x.id === 'a')?.readAt).toBe('x');
  });
  it('local actions move rows out of tabs they no longer match', () => {
    const read = applyLocal(n({}), 'read', 'now');
    expect(belongsInTab(read, 'unread')).toBe(false);
    expect(belongsInTab(applyLocal(n({}), 'archive', 'now'), 'all')).toBe(false);
    expect(belongsInTab(applyLocal(n({archivedAt: 'x'}), 'restore', 'now'), 'all')).toBe(true);
    expect(belongsInTab(n({category: 'COMMENT'}), 'mentions')).toBe(false);
    expect(belongsInTab(n({category: 'COMMENT', eventKey: 'idea.user.mentioned'}), 'mentions')).toBe(true);
    expect(belongsInTab(n({priority: 'URGENT'}), 'important')).toBe(true);
    expect(belongsInTab(n({priority: 'LOW'}), 'important')).toBe(false);
    expect(belongsInTab(n({requiresAck: true, acknowledgedAt: null}), 'needs_ack')).toBe(true);
    expect(belongsInTab(n({requiresAck: true, acknowledgedAt: 'x'}), 'needs_ack')).toBe(false);
  });
  it('only tasks, projects, approvals, ideas and departments can be muted', () => {
    expect(canMute(n({resourceType: 'TASK', resourceId: 't', workspaceId: 'w'}))).toBe(true);
    expect(canMute(n({resourceType: 'SYSTEM', resourceId: 's', workspaceId: 'w'}))).toBe(false);
    expect(canMute(n({resourceType: 'TASK', resourceId: null, workspaceId: 'w'}))).toBe(false);
  });
  it('schema drops the actor phone number', () => {
    const parsed = NotificationSchema.parse({...n({}), actor: {id: 'u', displayName: 'A', avatarUrl: null, phoneNumber: '+10000000000'}, recipientUserId: 'r'});
    expect(JSON.stringify(parsed)).not.toContain('+1000');
    expect(JSON.stringify(parsed)).not.toContain('recipientUserId');
    expect(NotificationPageSchema.safeParse({data: [], meta: {total: 0, limit: 30, offset: 0}}).success).toBe(true);
  });
});

describe('realtime events', () => {
  it('a repeated event id triggers one refresh; unrelated events none', () => {
    const seen = new SeenEvents(2);
    expect(seen.first('e1')).toBe(true);
    expect(seen.first('e1')).toBe(false);
    expect(seen.first(undefined)).toBe(true);
    seen.first('e2');
    seen.first('e3');
    expect(seen.first('e1')).toBe(true); // evicted (bounded)
    expect(notificationCenter.accepts({eventType: 'notification.created', eventId: 'x1'})).toBe(true);
    expect(notificationCenter.accepts({eventType: 'notification.created', eventId: 'x1'})).toBe(false);
    expect(notificationCenter.accepts({eventType: 'task.updated', eventId: 'x2'})).toBe(false);
  });
  it('counts always come from the server answer', async () => {
    m.loadUnreadByWorkspace.mockResolvedValue(ok({total: 3, byWorkspace: {w1: 2, w2: 1}}));
    await notificationCenter.refresh();
    expect(notificationCenter.getState()).toMatchObject({total: 3, byWorkspace: {w1: 2, w2: 1}});
  });
});

describe('tap targets and decisions', () => {
  it('maps resources to existing destinations', () => {
    expect(notificationTarget({resourceType: 'task', resourceId: 't', workspaceId: 'w'})).toEqual({kind: 'task', workspaceId: 'w', taskId: 't'});
    expect(notificationTarget({resourceType: 'project', resourceId: 'p', workspaceId: 'w'})).toEqual({kind: 'project', workspaceId: 'w', projectId: 'p'});
    expect(notificationTarget({resourceType: 'approval', resourceId: 'a', workspaceId: 'w'})).toEqual({kind: 'approval', workspaceId: 'w', approvalId: 'a'});
    expect(notificationTarget({resourceType: 'idea', resourceId: 'i', workspaceId: 'w'})).toEqual({kind: 'idea', workspaceId: 'w', ideaId: 'i'});
    expect(notificationTarget({resourceType: 'leave_request', resourceId: 'l', workspaceId: 'w'})).toEqual({kind: 'leave_home', workspaceId: 'w'});
    expect(notificationTarget({resourceType: 'report', resourceId: 'r', workspaceId: 'w'})).toEqual({kind: 'report', workspaceId: 'w', reportId: 'r'});
    expect(notificationTarget({resourceType: 'session', resourceId: 's', workspaceId: null})).toBeNull();
    // The server stores upper-case resource types (live: 'TASK').
    expect(notificationTarget({resourceType: 'TASK', resourceId: 't', workspaceId: 'w'})).toEqual({kind: 'task', workspaceId: 'w', taskId: 't'});
  });
  it('same workspace opens; another asks to switch; a revoked one is refused safely', () => {
    const t = {kind: 'task' as const, workspaceId: 'w2', taskId: 't'};
    expect(decideTap({...t, workspaceId: 'w1'}, 'w1', new Set(['w1']))).toMatchObject({kind: 'open'});
    expect(decideTap(t, 'w1', new Set(['w1', 'w2']))).toEqual({kind: 'switch', target: t, workspaceId: 'w2'});
    expect(decideTap(t, 'w1', new Set(['w1']))).toEqual({kind: 'not-member'});
    expect(decideTap(null, 'w1', new Set(['w1']))).toEqual({kind: 'no-target'});
  });
  it('a pending target opens only in the workspace it was meant for, once', () => {
    setPendingTarget({kind: 'task', workspaceId: 'w2', taskId: 't'}, 'w2');
    expect(consumePendingTarget('w3')).toBeNull();
    setPendingTarget({kind: 'task', workspaceId: 'w2', taskId: 't'}, 'w2');
    expect(consumePendingTarget('w2')).toEqual({kind: 'task', workspaceId: 'w2', taskId: 't'});
    expect(consumePendingTarget('w2')).toBeNull();
  });
  it('push payloads keep only well-formed routing ids', () => {
    expect(asOpenedPush({resourceType: 'task', resourceId: 'abc-123', workspaceId: 'w-1', body: 'secret text'})).toEqual({resourceType: 'task', resourceId: 'abc-123', workspaceId: 'w-1'});
    expect(asOpenedPush({resourceType: 'Task;DROP', resourceId: '../x', workspaceId: 'w'})).toEqual({resourceType: null, resourceId: null, workspaceId: 'w'});
    expect(asOpenedPush('nope')).toBeNull();
    expect(asOpenedPush({resourceType: 'TASK', resourceId: 't-1', workspaceId: 'w'})?.resourceType).toBe('TASK');
  });
});

describe('preferences and quiet hours', () => {
  it('quiet hours need real times and an IANA time zone', () => {
    expect(isIanaTimeZone('Asia/Kolkata')).toBe(true);
    expect(isIanaTimeZone('Nowhere/Land')).toBe(false);
    expect(isIanaTimeZone('UTC')).toBe(true);
    expect(validateQuietHours({enabled: true, startTime: '22:00', endTime: '07:00', timezone: 'Nowhere/Land'})).toMatch(/time zone/);
    expect(validateQuietHours({enabled: true, startTime: '25:00', endTime: '07:00', timezone: 'UTC'})).toMatch(/24-hour/);
    expect(validateQuietHours({enabled: true, startTime: '07:00', endTime: '07:00', timezone: 'UTC'})).toMatch(/differ/);
    expect(validateQuietHours({enabled: false, startTime: 'x', endTime: 'y', timezone: 'z'})).toBeNull();
  });
  it('matrix shows overrides, defaults and the locked security channel; workspace overrides win', () => {
    const rows = [
      {eventKey: '*', category: 'ASSIGNMENT', channel: 'EMAIL', enabled: false, workspaceId: null},
      {eventKey: '*', category: 'ASSIGNMENT', channel: 'EMAIL', enabled: true, workspaceId: 'w1'},
    ];
    expect(preferenceMatrix(rows, null).ASSIGNMENT?.EMAIL).toEqual({enabled: false, overridden: true, locked: false});
    expect(preferenceMatrix(rows, 'w1').ASSIGNMENT?.EMAIL).toEqual({enabled: true, overridden: true, locked: false});
    expect(preferenceMatrix([], null).MENTION?.IN_APP).toEqual({enabled: true, overridden: false, locked: false});
    expect(preferenceMatrix([], null).SECURITY?.IN_APP.locked).toBe(true);
  });
  it('snooze options are in the future', () => {
    const now = new Date('2026-12-04T10:00:00');
    expect(snoozeOptions(now).every(o => o.until.getTime() > now.getTime())).toBe(true);
  });
});

describe('push registration', () => {
  const fake = (over: Partial<PushAdapter>): PushAdapter => ({
    isAvailable: () => true,
    permissionStatus: async () => 'granted',
    requestPermission: async () => 'granted',
    getToken: async () => ({token: 'tok-aaaaaaaaaaaaaaaaaaaa', provider: 'APNS'}),
    onTokenRefresh: () => () => undefined,
    onNotificationOpened: () => () => undefined,
    getInitialNotification: async () => null,
    ...over,
  });
  beforeEach(() => {
    jest.clearAllMocks();
    m.loadPushStatus.mockResolvedValue(ok({webPushEnabled: false, mobilePushEnabled: true}));
  });
  afterAll(() => setPushAdapter(null));

  it('without the native module: "unavailable" and no network calls for tokens', async () => {
    setPushAdapter(fake({isAvailable: () => false}));
    await pushRegistration.reconcile();
    expect(pushRegistration.getState()).toEqual({kind: 'unavailable'});
    expect(m.registerDevice).not.toHaveBeenCalled();
  });

  it('denied permission is reported, nothing registered, no prompt on reconcile', async () => {
    const request = jest.fn(async () => 'denied' as const);
    setPushAdapter(fake({permissionStatus: async () => 'blocked', requestPermission: request}));
    await pushRegistration.reconcile();
    expect(pushRegistration.getState()).toEqual({kind: 'denied', blocked: true});
    expect(request).not.toHaveBeenCalled();
    expect(m.registerDevice).not.toHaveBeenCalled();
  });

  it('server switched off mobile push', async () => {
    setPushAdapter(fake({}));
    m.loadPushStatus.mockResolvedValue(ok({webPushEnabled: false, mobilePushEnabled: false}));
    await pushRegistration.reconcile();
    expect(pushRegistration.getState()).toEqual({kind: 'server-off'});
  });

  it('granted: registers the native token; rotation registers the new one then removes the old', async () => {
    let refresh: (t: PushToken) => void = () => undefined;
    setPushAdapter(fake({onTokenRefresh: l => {refresh = l; return () => undefined;}}));
    m.registerDevice.mockResolvedValueOnce(ok({id: 'd1', platform: 'IOS', status: 'ACTIVE', createdAt: 'x'}));
    await pushRegistration.reconcile();
    expect(m.registerDevice).toHaveBeenCalledWith(expect.objectContaining({providerType: 'APNS', token: 'tok-aaaaaaaaaaaaaaaaaaaa'}));
    expect(pushRegistration.getState()).toEqual({kind: 'registered', deviceId: 'd1'});
    expect(JSON.stringify(pushRegistration.getState())).not.toContain('tok-');
    m.registerDevice.mockResolvedValueOnce(ok({id: 'd2', platform: 'IOS', status: 'ACTIVE', createdAt: 'x'}));
    m.unregisterDevice.mockResolvedValue(ok({removed: true}));
    refresh({token: 'tok-bbbbbbbbbbbbbbbbbbbb', provider: 'APNS'});
    await new Promise(r => setTimeout(r, 0));
    expect(m.unregisterDevice).toHaveBeenCalledWith('d1');
  });

  it('sign-out unregisters first and still completes when the network fails', async () => {
    m.unregisterDevice.mockResolvedValue(netFail as never);
    expect(signOutTasks.length).toBeGreaterThan(0);
    await expect(Promise.all(signOutTasks.map(t => t()))).resolves.toBeDefined();
    expect(m.unregisterDevice).toHaveBeenCalled();
    expect(pushRegistration.getState().kind).not.toBe('registered');
  });
});

describe('offline inbox writes', () => {
  const scope = {workspaceId: 'w'} as ConfirmedScope;
  const queued = (action: 'read' | 'archive') => ({kind: 'notification.action', payload: {notificationId: 'n1', action}}) as never;
  it('replays idempotently; a vanished notification counts as done; offline retries later', async () => {
    m.actOnNotification.mockResolvedValueOnce(ok({}));
    await expect(replayNotificationAction(scope, queued('read'))).resolves.toEqual({outcome: 'succeeded'});
    m.actOnNotification.mockResolvedValueOnce({ok: false, status: 404, problem: {type: 'x', title: 'x', status: 404}, isNetworkError: false, isCancelled: false} as never);
    await expect(replayNotificationAction(scope, queued('archive'))).resolves.toEqual({outcome: 'succeeded'});
    m.actOnNotification.mockResolvedValueOnce(netFail as never);
    await expect(replayNotificationAction(scope, queued('read'))).resolves.toMatchObject({outcome: 'retry_later'});
  });
});
