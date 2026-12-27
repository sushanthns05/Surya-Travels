/*
 * Surya Travels service worker: serves the version the customer has installed, and nothing newer.
 *
 * It decides nothing about updates. A browser starts a changed sw.js by itself once every tab is closed, so the choice
 * is kept as data instead: src/app/installed.ts saves a whole version (cache "surya-v-<version>") and, when the customer
 * presses "Install update", writes its name in the cache "surya-installed". This file only reads that name.
 *
 *  - Pages, icons and the manifest come from the installed version. With none saved (a first visit, or a cleared
 *    cache) they come from the website, which is always the latest version.
 *  - /assets/* have their content in their name, so any saved copy is right. Tabs still on the previous version find
 *    their files too, because that version is kept until the next install.
 *  - APIs, Firebase, Razorpay, map tiles, /version.json, /files.json, /precache.json and downloads of a new version ("?get=") go
 *    straight to the network and are never saved here.
 *
 * This file itself reaches everybody at once, whatever version they have installed. Keep it working with all of them.
 */
const RECORD_CACHE = "surya-installed";
const RECORD_KEY = "/__installed";
/** Caches of the service worker used before versions were installed by choice. */
const OLD = /^surya-(shell|assets|static)-/;
const NETWORK_ONLY = new Set(["/sw.js", "/index.html", "/version.json", "/files.json", "/precache.json", "/robots.txt", "/sitemap.xml", "/og-image.png"]);

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => OLD.test(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** A file of the installed version, or undefined. */
async function installed(path) {
  try {
    const record = await caches.match(RECORD_KEY, { cacheName: RECORD_CACHE });
    if (!record) return undefined;
    const { version } = await record.json();
    return await caches.match(path, { cacheName: `surya-v-${version}`, ignoreVary: true });
  } catch {
    return undefined; // Storage is broken or full: the website itself still works.
  }
}

async function servePage(request) {
  const saved = await installed("/index.html");
  if (saved) return saved;
  try {
    return await fetch(request, { cache: "no-cache" });
  } catch {
    return new Response(
      "<!doctype html><meta name=viewport content='width=device-width'><title>Offline</title><body style='font-family:sans-serif;padding:2rem;color:#142B4A'><h1>You are offline</h1><p>Connect to the internet to search and book with Surya Travels.</p></body>",
      { status: 503, headers: { "Content-Type": "text/html; charset=utf-8" } },
    );
  }
}

/** Sound players ask for a file in parts. */
async function part(response, range) {
  const m = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!m) return response;
  const body = await response.arrayBuffer();
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), body.byteLength - 1) : body.byteLength - 1;
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${body.byteLength}` } });
  const headers = new Headers(response.headers);
  headers.set("Content-Range", `bytes ${start}-${end}/${body.byteLength}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(body.slice(start, end + 1), { status: 206, headers });
}

async function serveFile(request, saved) {
  const found = await saved.catch(() => undefined);
  if (!found) return fetch(request);
  const range = request.headers.get("range");
  return range ? part(found, range) : found;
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
  if (url.origin !== self.location.origin) return; // APIs, Firebase, Razorpay, tiles
  const path = url.pathname;
  if (path.startsWith("/__/") || path.startsWith("/api/")) return; // Firebase reserved / API paths
  if (NETWORK_ONLY.has(path) || url.searchParams.has("get")) return;

  if (request.mode === "navigate") event.respondWith(servePage(request));
  else if (path.startsWith("/assets/")) event.respondWith(serveFile(request, caches.match(path, { ignoreVary: true })));
  else if (/^\/(icons|logo)\//.test(path) || path === "/favicon.svg" || path === "/manifest.webmanifest") event.respondWith(serveFile(request, installed(path)));
});
