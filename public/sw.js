// Bộ nhớ đệm cho model và WASM: lần mở thứ hai gần như tức thì, chạy được khi mất mạng.
const VERSION = new URL(self.location.href).searchParams.get('v') || '0';
const CACHE = `faceaffect-${VERSION}`;
const HEAVY = /\.(onnx|wasm|task|js|css|mjs)$/;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('faceaffect-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const googleModel = url.hostname === 'storage.googleapis.com' && url.pathname.includes('mediapipe-models');
  if (googleModel || (sameOrigin && HEAVY.test(url.pathname))) {
    // cache-first
    e.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
  } else if (sameOrigin && req.mode === 'navigate') {
    // network-first cho trang, dự phòng bản đệm khi offline
    e.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
          return res;
        })
        .catch(() => caches.match(req)),
    );
  }
});
