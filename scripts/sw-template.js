/* Planhane service worker — vite.config.ts derleme sırasında üretir; elle düzenlemeyin. */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;
const CACHE = `planhane-${VERSION}`;
const SHELL = new URL("./", self.registration.scope).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // Tek dosya başarısız olsa da kurulum sürsün (ör. ağ anlık koptu)
      await Promise.all(PRECACHE.map((u) => cache.add(new Request(u, { cache: "reload" })).catch(() => undefined)));
      await self.skipWaiting();
    }),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("planhane-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Yalnız uygulamanın kendi dosyaları; API, yönetim paneli ve dış adresler hiç önbelleğe alınmaz
  if (url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;

  if (req.mode === "navigate") {
    // Sayfa: önce ağ (her zaman en güncel sürüm), bağlantı yoksa önbellekteki uygulama
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !url.search) caches.open(CACHE).then((c) => c.put(SHELL, res.clone()));
          return res;
        })
        .catch(async () => (await caches.match(SHELL)) || offlinePage()),
    );
    return;
  }

  // Derlenmiş dosyalar (adları içeriğe göre değişir): önce önbellek
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.type === "basic") { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});

function offlinePage() {
  return new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Planhane</title><body style="font-family:system-ui;background:#f5f4f1;color:#222;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center">' +
    '<div><h2 style="color:#b5532e">İnternet bağlantısı yok</h2><p>Planhane\'yi açmak için bir kez bağlantı gerekiyor.<br>Bağlanınca sayfayı yenileyin.</p>' +
    '<button onclick="location.reload()" style="padding:10px 18px;border:0;border-radius:8px;background:#b5532e;color:#fff;font-size:16px">Yenile</button></div>',
    { headers: { "Content-Type": "text/html; charset=utf-8" } },
  );
}
