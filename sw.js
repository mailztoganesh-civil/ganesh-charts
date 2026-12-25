/* Ganesh Charts service worker
 * App files: network first (so updates always arrive), cache as offline fallback.
 * Libraries from cdnjs: cache first. Stock data: never cached here.
 */
const CACHE = "ganesh-charts-v92";
const APP = ["./app.html", "./app.js", "./symbols.js", "./manifest.json", "./icon-180.png", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.hostname === "cdnjs.cloudflare.com") {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(e.request, copy));
      return res;
    })));
    return;
  }
  if (url.origin !== location.origin) return;
  // the public website (/, /market/ …, market.js, names.json) is never served from this cache — only the member app is
  if (e.request.mode === "navigate" && !/\/app\.html$/.test(url.pathname)) return;
  if (/\/(market\.js|names\.json|og\.png|sitemap\.xml)$/.test(url.pathname) || /^\/(market|sectors|stocks|setups|methodology)\//.test(url.pathname)) return;
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then(res => {
    const copy = res.clone();
    caches.open(CACHE).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
