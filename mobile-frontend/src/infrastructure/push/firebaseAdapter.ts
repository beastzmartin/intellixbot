/**
 * Notification Engine V2 — PushAdapter backed by React Native Firebase
 * (`@react-native-firebase/messaging`, optionally `@react-native-firebase/installations`).
 *
 * The Firebase modules are passed in rather than imported, so this file
 * compiles and is unit tested without the native SDK. `firebaseBootstrap.ts`
 * is the one place that imports the real modules; it is wired in only by a
 * native build that has the packages and the google-services files
 * (see docs/NOTIFICATIONS_PUSH_SETUP.md).
 *
 * Behaviour:
 *  - Permission: iOS uses Firebase `requestPermission`; Android 13+ needs the
 *    POST_NOTIFICATIONS runtime permission, older Android is always granted.
 *  - Token: FCM registration token on both platforms (iOS APNs is handled by
 *    Firebase), plus the Firebase Installation ID when available.
 *  - Only routing ids are read from a message (`asOpenedPush`); titles and
 *    bodies are never read or logged.
 */

import {asOpenedPush, type OpenedPush, type PushAdapter, type PushPermission, type PushToken} from './pushAdapter';

/** The subset of the RN Firebase messaging instance this adapter uses. */
export interface FirebaseMessagingLike {
  hasPermission(): Promise<number>;
  requestPermission(options?: Record<string, boolean>): Promise<number>;
  getToken(): Promise<string>;
  onTokenRefresh(listener: (token: string) => void): () => void;
  onNotificationOpenedApp(listener: (message: RemoteMessageLike) => void): () => void;
  getInitialNotification(): Promise<RemoteMessageLike | null>;
  onMessage(listener: (message: RemoteMessageLike) => void | Promise<void>): () => void;
  registerDeviceForRemoteMessages?(): Promise<void>;
  isDeviceRegisteredForRemoteMessages?: boolean;
}

export interface RemoteMessageLike {
  data?: Record<string, unknown>;
  messageId?: string;
}

export interface AndroidPermissionsLike {
  check(permission: string): Promise<boolean>;
  request(permission: string): Promise<string>;
}

export interface FirebaseAdapterDeps {
  messaging: FirebaseMessagingLike;
  platform: {OS: 'ios' | 'android' | string; Version: number | string};
  /** PermissionsAndroid from react-native (Android only). */
  androidPermissions?: AndroidPermissionsLike;
  /** `installations().getId()` when @react-native-firebase/installations is installed. */
  getInstallationId?: () => Promise<string>;
}

/** RN Firebase `messaging.AuthorizationStatus`. */
const AUTH = {NOT_DETERMINED: -1, DENIED: 0, AUTHORIZED: 1, PROVISIONAL: 2, EPHEMERAL: 3} as const;
const POST_NOTIFICATIONS = 'android.permission.POST_NOTIFICATIONS';

export function mapAuthorizationStatus(status: number): PushPermission {
  if (status === AUTH.AUTHORIZED || status === AUTH.PROVISIONAL || status === AUTH.EPHEMERAL) {
    return 'granted';
  }
  if (status === AUTH.DENIED) {
    return 'blocked';
  }
  return 'not-determined';
}

export function createFirebasePushAdapter(deps: FirebaseAdapterDeps): PushAdapter {
  const {messaging, platform} = deps;
  const needsAndroidRuntimePermission = platform.OS === 'android' && Number(platform.Version) >= 33;

  const installationId = async (): Promise<string | undefined> => {
    if (deps.getInstallationId == null) {
      return undefined;
    }
    const id = await deps.getInstallationId().catch(() => '');
    return /^[A-Za-z0-9_-]{8,200}$/.test(id) ? id : undefined;
  };

  const toToken = async (raw: string): Promise<PushToken | null> => {
    if (typeof raw !== 'string' || raw.length < 16 || raw.length > 4096) {
      return null;
    }
    const fid = await installationId();
    return {token: raw, provider: 'FCM', ...(fid != null ? {installationId: fid} : {})};
  };

  const opened = (m: RemoteMessageLike | null | undefined): OpenedPush | null => (m?.data != null ? asOpenedPush(m.data) : null);

  return {
    isAvailable: () => true,

    permissionStatus: async () => {
      if (needsAndroidRuntimePermission) {
        const ok = await deps.androidPermissions?.check(POST_NOTIFICATIONS).catch(() => false);
        return ok === true ? 'granted' : 'not-determined';
      }
      if (platform.OS === 'android') {
        return 'granted';
      }
      return mapAuthorizationStatus(await messaging.hasPermission().catch(() => AUTH.NOT_DETERMINED));
    },

    requestPermission: async () => {
      if (needsAndroidRuntimePermission) {
        const r = await deps.androidPermissions?.request(POST_NOTIFICATIONS).catch(() => 'denied');
        return r === 'granted' ? 'granted' : r === 'never_ask_again' ? 'blocked' : 'denied';
      }
      if (platform.OS === 'android') {
        return 'granted';
      }
      const status = await messaging.requestPermission({alert: true, badge: true, sound: true}).catch(() => AUTH.DENIED);
      const mapped = mapAuthorizationStatus(status);
      return mapped === 'not-determined' ? 'denied' : mapped;
    },

    getToken: async () => {
      if (platform.OS === 'ios' && messaging.registerDeviceForRemoteMessages != null && messaging.isDeviceRegisteredForRemoteMessages === false) {
        await messaging.registerDeviceForRemoteMessages().catch(() => undefined);
      }
      const raw = await messaging.getToken().catch(() => '');
      return toToken(raw);
    },

    onTokenRefresh: listener =>
      messaging.onTokenRefresh(raw => {
        void toToken(raw).then(t => t != null && listener(t));
      }),

    onNotificationOpened: listener =>
      messaging.onNotificationOpenedApp(m => {
        const p = opened(m);
        if (p != null) {
          listener(p);
        }
      }),

    getInitialNotification: async () => opened(await messaging.getInitialNotification().catch(() => null)),

    onForegroundMessage: listener =>
      messaging.onMessage(m => {
        const p = opened(m);
        if (p != null) {
          listener(p);
        }
      }),
  };
}
