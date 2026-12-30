// Connect service worker. Generated into dist/sw.js at build time; do not import anything here.
const VERSION = '__VERSION__';
const ASSETS = __ASSETS__;
const CACHE = 'connect-' + VERSION;
const SCOPE = new URL('./', self.location.href).pathname;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS.map((u) => new Request(u, { cache: 'reload' })))),
  );
  // No skipWaiting here: a new version waits until the app asks for it or every window is closed.
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('connect-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // api.github.com is never intercepted or cached
  if (!url.pathname.startsWith(SCOPE)) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      if (req.mode === 'navigate') {
        return (await cache.match('index.html', { ignoreVary: true })) || fetch(req);
      }
      // ignoreVary: a host that answers with "Vary: Origin" must not make a cached file miss for module scripts.
      return (await cache.match(req, { ignoreSearch: true, ignoreVary: true })) || fetch(req);
    })(),
  );
});
