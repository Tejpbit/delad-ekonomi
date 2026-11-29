self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

async function config() {
  const res = await (await caches.open('config')).match('/config');
  return res ? res.json() : null;
}

// iOS revokes the subscription if a push does not show a notification,
// so a notification is shown even when fetching the message fails.
async function onPush() {
  let msg;
  try {
    const cfg = await config();
    const res = await fetch(cfg.api, { method: 'POST', body: JSON.stringify({ action: 'inbox', token: cfg.token }) });
    msg = (await res.json()).message;
  } catch (err) {
    msg = { title: 'Delad ekonomi', body: 'Något nytt finns i appen.' };
  }
  await self.registration.showNotification(msg.title, { body: msg.body, icon: 'icon-192.png', badge: 'icon-192.png', tag: 'ekonomi-' + Date.now() });
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ type: 'push' });
}

self.addEventListener('push', (e) => e.waitUntil(onPush()));

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = all.find((c) => !new URL(c.url).pathname.includes('/dev/'));
    if (app) return app.focus();
    return self.clients.openWindow(self.registration.scope);
  })());
});
