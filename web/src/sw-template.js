/* Melodify service worker: the app shell can open offline; transcription needs the server.
 * Built by vite.config.ts (precacheSw), which fills in the file list and version. */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const APP = `melodify-app-${VERSION}`;
const FONTS = "melodify-fonts";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("melodify-app-") && k !== APP).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin === location.origin && (url.pathname.startsWith("/api/") || url.pathname === "/config.json")) return; // server API & runtime config: never cached

  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    // stale-while-revalidate so the Thai font still shows offline
    e.respondWith(
      caches.open(FONTS).then(async (c) => {
        const hit = await c.match(req);
        const net = fetch(req).then((r) => (r.ok || r.type === "opaque" ? c.put(req, r.clone()).then(() => r) : r)).catch(() => hit);
        return hit ?? net;
      }),
    );
    return;
  }
  if (url.origin !== location.origin) return;

  if (req.mode === "navigate") {
    // network first so a new version shows up; the cached page when offline
    e.respondWith(fetch(req).catch(() => caches.match("/index.html", { ignoreSearch: true })));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit ?? fetch(req)));
});
