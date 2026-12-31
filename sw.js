// Offline play from the Home Screen: the newest page when there is a network,
// else the last one seen.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  // no-cache: ask the site whether each file has changed, rather than reuse one for ten minutes.
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {
    if (r.ok) {
      const copy = r.clone();
      e.waitUntil(caches.open("speedball2").then((c) => c.put(e.request, copy)));
    }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
