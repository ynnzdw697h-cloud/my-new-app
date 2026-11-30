/* Push notifications only. No caching: the app always loads fresh from the network. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (_) { /* show the default text */ }
  // The server sends the "declarative" format (iPhone shows it without this file) or a plain one
  const message = data.web_push === 8030 ? data.notification : data;
  let view = message.view || null;
  if (message.navigate) view = new URL(message.navigate).searchParams.get('view');
  // Every push must show a notification, otherwise iPhone cancels the registration
  event.waitUntil(self.registration.showNotification(message.title || 'וילה אכדיה', {
    body: message.body || '',
    icon: '/logo192.png',
    dir: 'rtl',
    lang: 'he',
    tag: message.tag,
    data: { view },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const view = event.notification.data && event.notification.data.view;
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (open) {
      // Message first: a failing focus() must not stop the screen from changing
      if (view) open.postMessage({ type: 'open-view', view });
      await open.focus().catch(() => {});
      return;
    }
    await self.clients.openWindow(view ? `/?view=${view}` : '/');
  })());
});
