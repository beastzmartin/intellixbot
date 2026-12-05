/* Notification service worker (Web Push, VAPID).
 *
 * The server encrypts a small JSON payload: { title, body, deepLink, data }.
 * `data` holds routing ids only (deliveryId, notificationId, workspaceId,
 * resourceType, resourceId). This worker never calls the API itself; it tells
 * open tabs a push arrived so they can post the authenticated receipt.
 */

const ID = /^[A-Za-z0-9-]{1,64}$/;

function safePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) {
    return '/notifications';
  }
  return path;
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (e) {
    payload = {};
  }
  const data = payload && typeof payload.data === 'object' && payload.data ? payload.data : {};
  const title = typeof payload.title === 'string' && payload.title ? payload.title.slice(0, 120) : 'New notification';
  const body = typeof payload.body === 'string' ? payload.body.slice(0, 240) : '';
  const tag =
    typeof data.resourceType === 'string' && ID.test(String(data.resourceId || ''))
      ? `${data.resourceType}:${data.resourceId}`
      : typeof data.notificationId === 'string'
        ? data.notificationId
        : undefined;

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, {
        body,
        tag,
        renotify: Boolean(tag),
        data: {
          url: safePath(payload.deepLink),
          deliveryId: ID.test(String(data.deliveryId || '')) ? data.deliveryId : null,
          notificationId: ID.test(String(data.notificationId || '')) ? data.notificationId : null,
        },
      });
      if (ID.test(String(data.deliveryId || ''))) {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const w of windows) {
          w.postMessage({ type: 'atmp:push-received', deliveryId: data.deliveryId });
        }
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const w of windows) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          await w.focus();
          if ('navigate' in w) await w.navigate(url).catch(() => undefined);
          return;
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
