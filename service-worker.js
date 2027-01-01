// Minimal service worker: phone notifications only.
// No caching and no fetch handler, so all requests go to the network unchanged.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Circle notifications (supabase/functions/circle-push).
self.addEventListener('push', (event) => {
  let n = {};
  try { n = event.data.json(); } catch {}
  event.waitUntil(Promise.all([
    self.registration.showNotification(n.title || 'OBEY.TOOLS', {
      body: n.body || '', tag: n.tag, data: {url: n.url || '/'},
      icon: '/assets/images/favicons/android-chrome-192x192.png',
    }),
    // Pages already open update right away instead of at their next check.
    self.clients.matchAll({type: 'window'}).then((all) => all.forEach((c) => c.postMessage('circle-notification'))),
  ]));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only ever open this site.
  const url = new URL(event.notification.data?.url || '/', self.location.origin);
  event.waitUntil(self.clients.openWindow(url.origin === self.location.origin ? url.href : '/'));
});
