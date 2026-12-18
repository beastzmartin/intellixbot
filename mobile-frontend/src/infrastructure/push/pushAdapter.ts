/**
 * Repo unit 13 — native push adapter (fail-closed).
 *
 * Push needs a native messaging module (`@react-native-firebase/messaging`,
 * still PROPOSED and not installed, or an equivalent native module exposed as
 * `NativeModules.AtmpPush`). This repository has no native projects yet
 * (MOB3-001), so `isAvailable()` is false and the app reports
 * "Push not available in this build" while the inbox, counts and live updates
 * keep working over REST and the socket.
 *
 * Expected native shape (documented for the native work):
 *   requestPermission(): Promise<'granted' | 'denied' | 'blocked'>
 *   permissionStatus(): Promise<'granted' | 'denied' | 'blocked' | 'not-determined'>
 *   getToken(): Promise<{token: string; provider: 'FCM' | 'APNS'}>
 *   addListener('tokenRefresh') via NativeEventEmitter → {token, provider}
 *   addListener('notificationOpened') → {resourceType?, resourceId?, workspaceId?}
 *   getInitialNotification(): Promise<same shape | null>   (cold start from a tap)
 * Only those three routing fields are read from a push payload; titles and
 * bodies are never logged.
 */

import {NativeEventEmitter, NativeModules} from 'react-native';

export type PushPermission = 'granted' | 'denied' | 'blocked' | 'not-determined';
export interface PushToken {
  token: string;
  provider: 'FCM' | 'APNS';
  /** Firebase Installation ID of this app instance, when the native side reports it. */
  installationId?: string;
}

export interface OpenedPush {
  resourceType: string | null;
  resourceId: string | null;
  workspaceId: string | null;
  /** Server delivery id, used only to post the delivery receipt. */
  deliveryId?: string | null;
  notificationId?: string | null;
}

export interface PushAdapter {
  isAvailable(): boolean;
  permissionStatus(): Promise<PushPermission>;
  requestPermission(): Promise<PushPermission>;
  getToken(): Promise<PushToken | null>;
  onTokenRefresh(listener: (t: PushToken) => void): () => void;
  onNotificationOpened(listener: (p: OpenedPush) => void): () => void;
  getInitialNotification(): Promise<OpenedPush | null>;
  /**
   * A push that arrived while the app was in the foreground. The OS does not
   * show it; the inbox and live updates already have it, so the app only
   * confirms receipt and refreshes counts (no duplicate banner).
   */
  onForegroundMessage?(listener: (p: OpenedPush) => void): () => void;
}

interface NativePush {
  getInitialNotification?: () => Promise<unknown>;
  requestPermission?: () => Promise<string>;
  permissionStatus?: () => Promise<string>;
  getToken?: () => Promise<unknown>;
}

function native(): NativePush | null {
  const m = (NativeModules as Record<string, unknown>).AtmpPush;
  return typeof m === 'object' && m !== null ? (m as NativePush) : null;
}

const asPermission = (v: unknown): PushPermission => (v === 'granted' || v === 'denied' || v === 'blocked' ? v : 'not-determined');

function asToken(v: unknown): PushToken | null {
  if (typeof v !== 'object' || v === null) {
    return null;
  }
  const o = v as {token?: unknown; provider?: unknown};
  if (typeof o.token !== 'string' || o.token.length < 16 || o.token.length > 4096) {
    return null;
  }
  // The backend delivers through FCM only (APNs is reached via Firebase), so a
  // raw APNs device token is never registered: the server would reject it.
  if (o.provider !== undefined && o.provider !== 'FCM') {
    return null;
  }
  const provider = 'FCM' as const;
  const fid = (o as {installationId?: unknown}).installationId;
  return {token: o.token, provider, ...(typeof fid === 'string' && /^[A-Za-z0-9_-]{8,200}$/.test(fid) ? {installationId: fid} : {})};
}

const ID = /^[A-Za-z0-9-]{1,64}$/;
/** Keeps only the routing fields, and only when they look like ids. */
export function asOpenedPush(v: unknown): OpenedPush | null {
  if (typeof v !== 'object' || v === null) {
    return null;
  }
  const o = v as Record<string, unknown>;
  const pick = (k: string): string | null => (typeof o[k] === 'string' && ID.test(o[k] as string) ? (o[k] as string) : null);
  const resourceType = typeof o.resourceType === 'string' && /^[A-Za-z_]{1,40}$/.test(o.resourceType) ? o.resourceType : null;
  const deliveryId = pick('deliveryId');
  const notificationId = pick('notificationId');
  return {
    resourceType,
    resourceId: pick('resourceId'),
    workspaceId: pick('workspaceId'),
    ...(deliveryId != null ? {deliveryId} : {}),
    ...(notificationId != null ? {notificationId} : {}),
  };
}

const nativeAdapter: PushAdapter = {
  isAvailable: () => {
    const m = native();
    return m != null && typeof m.getToken === 'function' && typeof m.requestPermission === 'function';
  },
  permissionStatus: async () => asPermission(await native()?.permissionStatus?.().catch(() => 'not-determined')),
  requestPermission: async () => asPermission(await native()?.requestPermission?.().catch(() => 'denied')),
  getToken: async () => asToken(await native()?.getToken?.().catch(() => null)),
  onTokenRefresh: listener => {
    const m = (NativeModules as Record<string, unknown>).AtmpPush;
    if (m == null) {
      return () => undefined;
    }
    const emitter = new NativeEventEmitter(m as never);
    const sub = emitter.addListener('tokenRefresh', (e: unknown) => {
      const t = asToken(e);
      if (t != null) {
        listener(t);
      }
    });
    return () => sub.remove();
  },
  onNotificationOpened: listener => {
    const m = (NativeModules as Record<string, unknown>).AtmpPush;
    if (m == null) {
      return () => undefined;
    }
    const sub = new NativeEventEmitter(m as never).addListener('notificationOpened', (e: unknown) => {
      const p = asOpenedPush(e);
      if (p != null) {
        listener(p);
      }
    });
    return () => sub.remove();
  },
  getInitialNotification: async () => asOpenedPush(await native()?.getInitialNotification?.().catch(() => null)),
};

let active: PushAdapter = nativeAdapter;

export function getPushAdapter(): PushAdapter {
  return active;
}

/** Test seam (and the hook for the approved native module once it exists). */
export function setPushAdapter(adapter: PushAdapter | null): void {
  active = adapter ?? nativeAdapter;
}
