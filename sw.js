// Bộ nhớ đệm ngoại tuyến cho giao diện và thư viện (mô hình AI do WebLLM tự lưu riêng).
const VERSION = 'vb-__BUILD__';
const SHELL = ['./', 'index.html', 'css/app.css', 'js/app.js', 'js/logic.js', 'js/engine.js', 'js/llm-worker.js',
  'js/processor.js', 'js/store.js', 'js/io.js', 'manifest.webmanifest', 'data/test_set.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'vendor/web-llm/index.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('vb-') && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // tệp mô hình: để WebLLM tự quản lý
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const isLib = url.pathname.includes('/vendor/');
    if (!isLib) {
      // Giao diện: ưu tiên bản mới nhất khi có mạng, mất mạng thì dùng bản đã lưu
      try {
        const r = await Promise.race([fetch(e.request, { cache: 'no-cache' }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
        if (r.ok) cache.put(e.request, r.clone());
        return r;
      } catch {
        return (await cache.match(e.request, { ignoreSearch: true })) || (await cache.match('index.html')) || Response.error();
      }
    }
    // Thư viện lớn: dùng bản đã lưu, chưa có thì tải và lưu lại
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) cache.put(e.request, r.clone());
    return r;
  })());
});
