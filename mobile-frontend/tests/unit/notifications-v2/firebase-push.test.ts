/**
 * Notification Engine V2 — Firebase-backed push adapter and delivery receipts.
 * The Firebase module is a fake with the React Native Firebase API shape.
 */

jest.mock('../../../src/session', () => ({
  sessionManager: {
    registerSignOutTask: () => () => undefined,
    subscribeToSessionChanges: () => () => undefined,
    performProtectedRequest: jest.fn(),
  },
}));
jest.mock('../../../src/features/notifications/api', () => ({
  loadPushStatus: jest.fn(),
  registerDevice: jest.fn(),
  unregisterDevice: jest.fn(),
  loadUnreadByWorkspace: jest.fn(),
  confirmPushReceipt: jest.fn(),
}));
jest.mock('../../../src/infrastructure/realtime/realtimeClient', () => ({realtimeClient: {subscribeEvents: () => () => undefined}}));

import * as api from '../../../src/features/notifications/api';
import {pushRegistration} from '../../../src/features/notifications/pushRegistration';
import {createFirebasePushAdapter, mapAuthorizationStatus, type FirebaseMessagingLike, type RemoteMessageLike} from '../../../src/infrastructure/push/firebaseAdapter';
import {asOpenedPush, setPushAdapter} from '../../../src/infrastructure/push/pushAdapter';

const m = api as unknown as {loadPushStatus: jest.Mock; registerDevice: jest.Mock; confirmPushReceipt: jest.Mock; loadUnreadByWorkspace: jest.Mock};
const ok = <T,>(data: T) => ({ok: true as const, status: 200, data});
const TOKEN = 'fcm-token-0123456789abcdef';

function fakeMessaging(over: Partial<FirebaseMessagingLike> = {}) {
  const listeners: {opened?: (msg: RemoteMessageLike) => void; message?: (msg: RemoteMessageLike) => void} = {};
  const messaging: FirebaseMessagingLike = {
    hasPermission: jest.fn(async () => 1),
    requestPermission: jest.fn(async () => 1),
    getToken: jest.fn(async () => TOKEN),
    onTokenRefresh: jest.fn(() => () => undefined),
    onNotificationOpenedApp: jest.fn(l => {
      listeners.opened = l;
      return () => undefined;
    }),
    getInitialNotification: jest.fn(async () => null),
    onMessage: jest.fn(l => {
      listeners.message = l as (msg: RemoteMessageLike) => void;
      return () => undefined;
    }),
    ...over,
  };
  return {messaging, listeners};
}

describe('Firebase push adapter', () => {
  it('maps Firebase authorization statuses', () => {
    expect(mapAuthorizationStatus(1)).toBe('granted');
    expect(mapAuthorizationStatus(2)).toBe('granted');
    expect(mapAuthorizationStatus(0)).toBe('blocked');
    expect(mapAuthorizationStatus(-1)).toBe('not-determined');
  });

  it('iOS: asks Firebase for permission and returns an FCM token with the installation id', async () => {
    const {messaging} = fakeMessaging({hasPermission: jest.fn(async () => -1)});
    const a = createFirebasePushAdapter({messaging, platform: {OS: 'ios', Version: '17.0'}, getInstallationId: async () => 'fid_ABCDEFGH123'});
    expect(await a.permissionStatus()).toBe('not-determined');
    expect(await a.requestPermission()).toBe('granted');
    expect(messaging.requestPermission).toHaveBeenCalledWith({alert: true, badge: true, sound: true});
    expect(await a.getToken()).toEqual({token: TOKEN, provider: 'FCM', installationId: 'fid_ABCDEFGH123'});
  });

  it('Android 13+: uses the POST_NOTIFICATIONS runtime permission; never_ask_again is blocked', async () => {
    const {messaging} = fakeMessaging();
    const perms = {check: jest.fn(async () => false), request: jest.fn(async () => 'never_ask_again')};
    const a = createFirebasePushAdapter({messaging, platform: {OS: 'android', Version: 34}, androidPermissions: perms});
    expect(await a.permissionStatus()).toBe('not-determined');
    expect(await a.requestPermission()).toBe('blocked');
    expect(perms.request).toHaveBeenCalledWith('android.permission.POST_NOTIFICATIONS');
    expect(messaging.requestPermission).not.toHaveBeenCalled();
  });

  it('older Android needs no runtime permission', async () => {
    const {messaging} = fakeMessaging();
    const a = createFirebasePushAdapter({messaging, platform: {OS: 'android', Version: 30}});
    expect(await a.permissionStatus()).toBe('granted');
    expect(await a.requestPermission()).toBe('granted');
  });

  it('rejects a missing or malformed token and a malformed installation id', async () => {
    const {messaging} = fakeMessaging({getToken: jest.fn(async () => 'short')});
    const a = createFirebasePushAdapter({messaging, platform: {OS: 'android', Version: 30}, getInstallationId: async () => 'bad id!'});
    expect(await a.getToken()).toBeNull();
    const b = createFirebasePushAdapter({messaging: fakeMessaging().messaging, platform: {OS: 'android', Version: 30}, getInstallationId: async () => 'bad id!'});
    expect(await b.getToken()).toEqual({token: TOKEN, provider: 'FCM'});
  });

  it('reads only routing ids from a message, never text', () => {
    const p = asOpenedPush({resourceType: 'TASK', resourceId: 't-1', workspaceId: 'w-1', deliveryId: 'd-1', notificationId: 'n-1', title: 'Secret', body: 'Secret', deepLink: 'javascript:x'});
    expect(p).toEqual({resourceType: 'TASK', resourceId: 't-1', workspaceId: 'w-1', deliveryId: 'd-1', notificationId: 'n-1'});
    expect(asOpenedPush({resourceId: '../../etc', deliveryId: 'x y'})).toEqual({resourceType: null, resourceId: null, workspaceId: null});
  });
});

describe('push delivery receipts', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    m.loadPushStatus.mockResolvedValue(ok({webPushEnabled: false, mobilePushEnabled: true}));
    m.registerDevice.mockResolvedValue(ok({id: 'dev-1', platform: 'ANDROID', status: 'ACTIVE', createdAt: 'x'}));
    m.confirmPushReceipt.mockResolvedValue(ok({confirmed: true, status: 'DELIVERED'}));
    m.loadUnreadByWorkspace.mockResolvedValue(ok({total: 0, byWorkspace: {}}));
  });
  afterAll(() => setPushAdapter(null));

  it('registers with the installation id and posts one receipt per delivery for foreground and opened pushes', async () => {
    const {messaging, listeners} = fakeMessaging();
    setPushAdapter(createFirebasePushAdapter({messaging, platform: {OS: 'android', Version: 30}, getInstallationId: async () => 'fid_ABCDEFGH123'}));
    await pushRegistration.reconcile();
    expect(m.registerDevice).toHaveBeenCalledWith(expect.objectContaining({providerType: 'FCM', installationId: 'fid_ABCDEFGH123', token: TOKEN}));

    listeners.message?.({data: {deliveryId: 'del-1', resourceType: 'TASK', resourceId: 't1'}});
    listeners.opened?.({data: {deliveryId: 'del-1'}});
    listeners.message?.({data: {deliveryId: 'del-2'}});
    listeners.message?.({data: {title: 'no ids'}});
    await new Promise(r => setTimeout(r, 0));
    expect(m.confirmPushReceipt.mock.calls).toEqual([['del-1'], ['del-2']]);
  });
});
