import { notificationsApi } from '@/lib/api/notifications.api';

/**
 * Browser push (Web Push with VAPID).
 *
 * - Never asks for permission on its own: `enableWebPush` runs only from an
 *   explicit user action and never re-prompts once `Notification.permission === 'denied'`.
 * - Registers and cleans up subscriptions through `/push/subscriptions`, which
 *   validates public push origins on the server and stays synced with delivery tokens.
 */

export const SERVICE_WORKER_PATH = '/notification-sw.js';
const STORAGE_KEY = 'atmp.webPushDeviceId';
const SUBSCRIPTION_STORAGE_KEY = 'atmp.webPushSubscriptionId';

export type WebPushState =
  | { kind: 'unsupported' }
  | { kind: 'server-off' }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'on'; deviceId: string | null; subscriptionId: string | null };

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    window.isSecureContext
  );
}

/** Converts a base64url VAPID public key into the bytes `pushManager.subscribe` expects. */
export function urlBase64ToUint8Array(base64Url: string): Uint8Array {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('binary');
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, id: string | null) {
  try {
    if (id) window.localStorage.setItem(key, id);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage may be blocked; the server copy is the source of truth.
  }
}

function readDeviceId(): string | null {
  return readStorage(STORAGE_KEY);
}

function writeDeviceId(id: string | null) {
  writeStorage(STORAGE_KEY, id);
}

function readSubscriptionId(): string | null {
  return readStorage(SUBSCRIPTION_STORAGE_KEY);
}

function writeSubscriptionId(id: string | null) {
  writeStorage(SUBSCRIPTION_STORAGE_KEY, id);
}

async function cleanupStoredRegistration(endpoint?: string | null) {
  const subId = readSubscriptionId();
  const deviceId = readDeviceId();

  if (subId) {
    await notificationsApi.deletePushSubscription(subId).catch(() => undefined);
  } else if (endpoint) {
    const subs = await notificationsApi.listPushSubscriptions().catch(() => []);
    const matched = subs.find((s) => s.endpoint === endpoint);
    if (matched) {
      await notificationsApi.deletePushSubscription(matched.id).catch(() => undefined);
    }
  }

  if (deviceId) {
    await notificationsApi.removeDevice(deviceId).catch(() => undefined);
  } else if (endpoint && !subId) {
    await notificationsApi.removeDevice(endpoint).catch(() => undefined);
  }

  writeSubscriptionId(null);
  writeDeviceId(null);
}

export async function getWebPushState(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  const status = await notificationsApi.getPushAvailability().catch(() => null);
  if (!status?.webPushEnabled || !status.vapidPublicKey) return { kind: 'server-off' };

  const reg = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH).catch(() => undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);

  if (Notification.permission === 'denied') {
    if (readSubscriptionId() || readDeviceId() || sub?.endpoint) {
      await cleanupStoredRegistration(sub?.endpoint);
      await sub?.unsubscribe().catch(() => false);
    }
    return { kind: 'denied' };
  }

  if (!sub) {
    // Browser subscription expired or cleared externally; prune stale server registration.
    if (readSubscriptionId() || readDeviceId()) {
      await cleanupStoredRegistration();
    }
    return { kind: 'off' };
  }

  const serverSubs = await notificationsApi.listPushSubscriptions().catch(() => null);
  if (Array.isArray(serverSubs)) {
    const matched = serverSubs.find((s) => s.endpoint === sub.endpoint);
    if (!matched) {
      // Subscription was revoked or expired on the server; unsubscribe local worker cleanly.
      await sub.unsubscribe().catch(() => false);
      writeSubscriptionId(null);
      writeDeviceId(null);
      return { kind: 'off' };
    }
    writeSubscriptionId(matched.id);
    return { kind: 'on', deviceId: readDeviceId(), subscriptionId: matched.id };
  }

  return { kind: 'on', deviceId: readDeviceId(), subscriptionId: readSubscriptionId() };
}

export async function enableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  if (Notification.permission === 'denied') {
    await cleanupStoredRegistration();
    return { kind: 'denied' };
  }

  const status = await notificationsApi.getPushAvailability();
  if (!status.webPushEnabled || !status.vapidPublicKey) return { kind: 'server-off' };

  const permission =
    Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') {
    await cleanupStoredRegistration();
    return { kind: 'denied' };
  }

  const reg = await navigator.serviceWorker.register(SERVICE_WORKER_PATH, { scope: '/' });
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(status.vapidPublicKey) as BufferSource,
    });
  }
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    throw new Error('The browser returned an incomplete push subscription.');
  }

  const created = await notificationsApi.registerPushSubscription({
    endpoint: json.endpoint,
    auth: json.keys.auth,
    p256dh: json.keys.p256dh,
    platform: 'WEB',
  });
  writeSubscriptionId(created?.id || null);
  writeDeviceId(null);
  return { kind: 'on', deviceId: null, subscriptionId: created?.id || null };
}

export async function disableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  const reg = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH).catch(() => undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  await cleanupStoredRegistration(sub?.endpoint);
  await sub?.unsubscribe().catch(() => false);
  return { kind: 'off' };
}

/**
 * Listens for "push received" messages from the service worker and posts the
 * receipt with the signed-in session. Returns an unsubscribe function.
 */
export function listenForPushReceipts(): () => void {
  if (!isWebPushSupported()) return () => undefined;
  const seen = new Set<string>();
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; deliveryId?: unknown } | null;
    if (!data || data.type !== 'atmp:push-received' || typeof data.deliveryId !== 'string') return;
    if (!/^[A-Za-z0-9-]{1,64}$/.test(data.deliveryId) || seen.has(data.deliveryId)) return;
    seen.add(data.deliveryId);
    void notificationsApi.confirmPushReceipt(data.deliveryId).catch(() => undefined);
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  return () => navigator.serviceWorker.removeEventListener('message', onMessage);
}
