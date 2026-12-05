import { notificationsApi } from '@/lib/api/notifications.api';

/**
 * Browser push (Web Push with VAPID; Chrome delivers it through FCM).
 *
 * - Never asks for permission on its own: `enableWebPush` runs only from a
 *   button the person pressed.
 * - The service worker shows the notification and tells open tabs about it;
 *   an open tab then posts the authenticated delivery receipt. With no tab
 *   open, the server keeps the delivery as "accepted", never "delivered".
 */

export const SERVICE_WORKER_PATH = '/notification-sw.js';
const STORAGE_KEY = 'atmp.webPushDeviceId';

export type WebPushState =
  | { kind: 'unsupported' }
  | { kind: 'server-off' }
  | { kind: 'denied' }
  | { kind: 'off' }
  | { kind: 'on'; deviceId: string | null };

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

function readDeviceId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeDeviceId(id: string | null) {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage may be blocked; the server copy is the source of truth.
  }
}

export async function getWebPushState(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  const status = await notificationsApi.getPushAvailability().catch(() => null);
  if (!status?.webPushEnabled || !status.vapidPublicKey) return { kind: 'server-off' };
  if (Notification.permission === 'denied') return { kind: 'denied' };
  const reg = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH).catch(() => undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  return sub ? { kind: 'on', deviceId: readDeviceId() } : { kind: 'off' };
}

export async function enableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  const status = await notificationsApi.getPushAvailability();
  if (!status.webPushEnabled || !status.vapidPublicKey) return { kind: 'server-off' };

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return { kind: 'denied' };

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
  const device = await notificationsApi.registerDevice({
    platform: 'WEB',
    providerType: 'WEB_PUSH',
    token: json.endpoint,
    endpoint: json.endpoint,
    p256dh: json.keys.p256dh,
    authSecret: json.keys.auth,
    deviceName: describeBrowser(),
  });
  writeDeviceId(device?.id || null);
  return { kind: 'on', deviceId: device?.id || null };
}

export async function disableWebPush(): Promise<WebPushState> {
  if (!isWebPushSupported()) return { kind: 'unsupported' };
  const reg = await navigator.serviceWorker.getRegistration(SERVICE_WORKER_PATH).catch(() => undefined);
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  const deviceId = readDeviceId();
  if (deviceId) await notificationsApi.removeDevice(deviceId).catch(() => undefined);
  else if (sub?.endpoint) await notificationsApi.removeDevice(sub.endpoint).catch(() => undefined);
  await sub?.unsubscribe().catch(() => false);
  writeDeviceId(null);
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

function describeBrowser(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}
