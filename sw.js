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
    const hit = await cache.match(e.request, { ignoreSearch: true });
    if (hit) {
      // Cập nhật nền cho tệp giao diện
      if (!url.pathname.includes('/vendor/')) fetch(e.request).then((r) => r.ok && cache.put(e.request, r)).catch(() => {});
      return hit;
    }
    try {
      const r = await fetch(e.request);
      if (r.ok) cache.put(e.request, r.clone()); // thư viện OCR/PDF được lưu lại khi dùng lần đầu
      return r;
    } catch {
      return (await cache.match('index.html')) || Response.error();
    }
  })());
});
