/*
 * Surya Travels service worker — makes the website installable and gives it an offline shell.
 *
 * Cache rules (kept deliberately conservative for a booking site):
 *  - Only same-origin GET requests are handled. API calls (Render backend), Firebase/Firestore, Razorpay, map
 *    tiles and every other cross-origin request go straight to the network and are never cached.
 *  - Page navigations are network-first: a fresh /index.html is always used when online, so a new deploy is
 *    picked up immediately. The cached copy is only a fallback when the device is offline.
 *  - /assets/* (Vite output, content-hashed, immutable) are cache-first.
 *  - Icons, logo and manifest are stale-while-revalidate.
 * Bump VERSION to drop all old caches.
 */
const VERSION = "v1";
const SHELL_CACHE = `surya-shell-${VERSION}`;
const ASSET_CACHE = `surya-assets-${VERSION}`;
const STATIC_CACHE = `surya-static-${VERSION}`;
const KEEP = new Set([SHELL_CACHE, ASSET_CACHE, STATIC_CACHE]);
const MAX_ASSET_ENTRIES = 120;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.add(new Request("/index.html", { cache: "no-cache" })))
      .catch(() => undefined)
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("surya-") && !KEEP.has(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function networkFirstPage(request) {
  try {
    const res = await fetch(request, { cache: "no-cache" });
    if (res.ok && res.type === "basic") {
      const copy = res.clone();
      void caches.open(SHELL_CACHE).then((c) => c.put("/index.html", copy));
    }
    return res;
  } catch {
    const cached = await caches.match("/index.html", { cacheName: SHELL_CACHE });
    if (cached) return cached;
    return new Response(
      "<!doctype html><meta name=viewport content='width=device-width'><title>Offline</title><body style='font-family:sans-serif;padding:2rem;color:#142B4A'><h1>You are offline</h1><p>Connect to the internet to search and book with Surya Travels.</p></body>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request, { cacheName: ASSET_CACHE });
  if (cached) return cached;
  const res = await fetch(request);
  if (res.ok && res.type === "basic") {
    const copy = res.clone();
    void caches
      .open(ASSET_CACHE)
      .then((c) => c.put(request, copy))
      .then(() => trim(ASSET_CACHE, MAX_ASSET_ENTRIES));
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((res) => {
      if (res.ok && res.type === "basic") void cache.put(request, res.clone());
      return res;
    })
    .catch(() => cached);
  return cached || network;
}

/* Alerts: shown here for open and closed tabs alike. A tap opens the ticket, in the open tab if there is one. */
self.addEventListener("push", (event) => {
  let d = {};
  try {
    d = event.data.json().data || {};
  } catch {
    // Not one of ours.
  }
  if (!d.title) return;
  event.waitUntil(self.registration.showNotification(d.title, { body: d.body, tag: d.tag, renotify: !!d.tag, icon: "/icons/icon-192.png", badge: "/icons/icon-192.png", data: { url: d.url } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = (event.notification.data || {}).url || "/";
  const target = new URL(path, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (tabs) => {
      const tab = tabs.find((t) => new URL(t.url).origin === self.location.origin);
      if (!tab) return self.clients.openWindow(target.href);
      await tab.focus();
      return tab.navigate(target.href).catch(() => self.clients.openWindow(target.href));
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // APIs, Firebase, Razorpay, tiles: network only
  if (url.pathname.startsWith("/__/") || url.pathname.startsWith("/api/")) return; // Firebase reserved / API paths

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (url.pathname === "/index.html" || url.pathname === "/sw.js") return; // never serve these from cache
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  if (/^\/(icons|logo)\//.test(url.pathname) || url.pathname === "/favicon.svg" || url.pathname === "/manifest.webmanifest") {
    event.respondWith(staleWhileRevalidate(request));
  }
});
