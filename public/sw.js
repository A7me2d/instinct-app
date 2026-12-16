// The app's service worker: Angular's (offline caching and updates) plus Instinct's notifications.
importScripts('./ngsw-worker.js');

const TAG = 'instinct';
const CALL_TAG = 'instinct-call';

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  // Angular's worker shows payloads in its own { notification } format itself.
  if (data.notification) {
    return;
  }
  if (data.call) {
    // Instinct reached out on its own: show it as a call that opens the incoming-call screen.
    event.waitUntil(
      (async () => {
        await self.registration.showNotification('📞 Instinct بيتصل بيك', {
          body: data.body || 'اضغط علشان ترد',
          icon: 'icons/icon-192x192.png',
          badge: 'icons/icon-96x96.png',
          tag: CALL_TAG,
          renotify: true,
          requireInteraction: true,
          lang: 'ar',
          dir: 'rtl',
          data: { count: 0, url: './?call=incoming' },
        });
        if (self.navigator.setAppBadge) {
          await self.navigator.setAppBadge().catch(() => undefined);
        }
      })(),
    );
    return;
  }
  event.waitUntil(
    (async () => {
      // One notification for the chat that counts up, like Telegram's.
      const shown = await self.registration.getNotifications({ tag: TAG });
      const before = shown.reduce((sum, n) => sum + ((n.data && n.data.count) || 0), 0);
      const count = before + (Number(data.count) || 1);
      await self.registration.showNotification(count > 1 ? `Instinct (${count})` : 'Instinct', {
        body: data.body || 'رسالة جديدة',
        icon: 'icons/icon-192x192.png',
        badge: 'icons/icon-96x96.png',
        tag: TAG,
        renotify: true,
        lang: 'ar',
        dir: 'rtl',
        data: { count, url: './' },
      });
      if (self.navigator.setAppBadge) {
        await self.navigator.setAppBadge(count).catch(() => undefined);
      }
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) {
        if ('focus' in client) {
          // An open app is told to ring; a closed one reads ?call=incoming when it starts.
          if (url.includes('call=incoming')) {
            client.postMessage({ type: 'instinct-incoming-call' });
          }
          return client.focus();
        }
      }
      return self.clients.openWindow(url);
    })(),
  );
});
