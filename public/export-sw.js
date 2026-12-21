/*
 * Cadence export notifications worker.
 * Only shows "video ready" notifications and opens the export queue when one is tapped.
 * It has NO fetch handler on purpose: it never caches or intercepts the app's requests.
 */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || self.registration.scope;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if (client.url.startsWith(self.registration.scope)) {
          client.postMessage({ type: 'cadence-open-export-queue' });
          if ('focus' in client) return client.focus();
          return undefined;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return undefined;
    })()
  );
});
