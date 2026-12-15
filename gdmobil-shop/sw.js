/* GDMobil service worker – бързо зареждане и работа при слаба връзка */
const VERSION = "gdm-v105b";
const SHELL = ["./", "index.html", "assets/styles.css", "assets/app.js", "assets/data.js", "assets/catalog.js", "assets/catalog-acc.js", "assets/legal.js", "assets/boot.js", "assets/img/logo-h.webp"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== "gdm-img").map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/") || url.pathname.startsWith("/admin")) return;
  if (url.pathname.includes("/assets/img/")) {
    // снимки: първо от кеша
    e.respondWith(caches.open("gdm-img").then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }))));
    return;
  }
  // всичко друго: първо от мрежата, при липса на връзка – от кеша
  e.respondWith(fetch(req).then((res) => { if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone())); return res; })
    .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("index.html"))));
});

// push известия за статуса на поръчка/ремонт (изпраща ги /api/orders при смяна на статуса)
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "GDMobil", {
    body: d.body || "", tag: d.tag || "gdm", renotify: true, icon: "favicon.png", badge: "favicon.png", data: { url: d.url || "/#/track" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "/", self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => c.url.startsWith(self.location.origin));
    if (w) { w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  }));
});
