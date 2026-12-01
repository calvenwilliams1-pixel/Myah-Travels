// MyCalTravels companion service worker (Phase 0).
// Deliberately minimal: page navigations are network-first with an
// offline fallback page. Everything else (POSTs, RSC payloads,
// assets, API calls) falls through to the network untouched, so
// the worker can never serve stale app data or swallow a write.
const CACHE = "mct-m-v1";
const OFFLINE_URL = "/m/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(OFFLINE_URL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  // No clients.claim(): tabs already open keep their current
  // worker until they reload; the app's reload guard handles the
  // handover after a deploy.
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          // Only ever clean up OUR OWN caches (mct-m-*): the portal
          // service worker shares this origin and keeps its saved
          // trips in mct-portal-* caches — deleting foreign keys
          // here would wipe them on every /m update.
          keys
            .filter((key) => key.startsWith("mct-m-") && key !== CACHE)
            .map((key) => caches.delete(key))
        )
      )
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  // Explicit bypass: /api/m/* responses are never cached or replayed.
  if (new URL(request.url).pathname.startsWith("/api/m/")) return;
  if (request.mode !== "navigate") return;
  event.respondWith(
    fetch(request).catch(async () => {
      const cache = await caches.open(CACHE);
      const offline = await cache.match(OFFLINE_URL);
      return offline || Response.error();
    })
  );
});
