/*
 * Student app service worker. Its scope is /app/ only; the staff portal keeps its
 * own worker and its no-cache policy.
 * - The app itself (pages, scripts, fonts, animations) is stored at install time.
 * - Pictures linked from other sites are stored after they are first shown.
 * - /api/* is never touched here: the app keeps its own data in IndexedDB.
 */
const APP_CACHE = "forge-student-app-__VERSION__";
const PICTURE_CACHE = "forge-student-pictures-v1";
const MAX_PICTURES = 60;
const FILES = [/* files */];
const FILE_URLS = new Set(FILES.map((file) => new URL(file, self.registration.scope).href));

/** A redirected response cannot answer a page load, so keep only its body. */
async function store(cache, url) {
  const response = await fetch(url, { cache: "reload" });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  await cache.put(url, response.redirected
    ? new Response(await response.blob(), { status: 200, headers: { "Content-Type": response.headers.get("Content-Type") || "text/html" } })
    : response);
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(APP_CACHE).then((cache) => Promise.all([...FILE_URLS].map((url) => store(cache, url)))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith("forge-student-app-") && name !== APP_CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") void self.skipWaiting();
});

self.addEventListener("push", (event) => {
  let note = {};
  try {
    note = event.data ? event.data.json() : {};
  } catch {
    // An alert without readable text still has to be shown.
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(note.title || "Your academy", {
        body: note.body || undefined,
        tag: note.tag || undefined,
        icon: "/app/icons/icon-192.png",
        data: { href: note.href || "/app/" },
      }),
      self.clients.matchAll({ type: "window", includeUncontrolled: true })
        .then((windows) => windows.forEach((client) => client.postMessage({ type: "FORGE_NOTIFICATION" }))),
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever open a page of this site.
  const wanted = new URL(event.notification.data?.href || "/app/", self.location.origin);
  const url = wanted.origin === self.location.origin ? wanted.href : new URL("/app/", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then((windows) => {
      const open = windows.find((client) => "navigate" in client);
      return open ? open.focus().then((client) => client.navigate(url)) : self.clients.openWindow(url);
    })
  );
});

async function picture(request) {
  const cache = await caches.open(PICTURE_CACHE);
  const saved = await cache.match(request.url);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok || response.type === "opaque") {
    await cache.put(request.url, response.clone());
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_PICTURES)).map((key) => cache.delete(key)));
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (request.destination === "image") event.respondWith(picture(request));
    return;
  }
  if (request.mode === "navigate") {
    // The live preview on the staff page must always be the newest version.
    if (url.searchParams.has("preview")) return;
    event.respondWith(caches.match(self.registration.scope, { cacheName: APP_CACHE }).then((page) => page ?? fetch(request)));
    return;
  }
  if (FILE_URLS.has(url.origin + url.pathname)) {
    event.respondWith(caches.match(url.origin + url.pathname, { cacheName: APP_CACHE }).then((file) => file ?? fetch(request)));
  }
});
