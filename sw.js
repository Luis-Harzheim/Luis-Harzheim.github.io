const BUILD_ID = 'dev';
const SHELL_CACHE = `wakebattle-shell-${BUILD_ID}`;
const RUNTIME_CACHE = 'wakebattle-runtime-v1';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/styles.css?v=dev',
  '/manifest.webmanifest',
  '/icon.svg',
  '/public/icons/icon-192.png',
  '/public/icons/icon-512.png',
  '/public/icons/apple-touch-icon.png',
  '/public/arena-collage.svg',
  '/public/editorial/money-drift.png',
  '/public/editorial/money-float.png',
  '/public/editorial/quote-risk.png',
  '/public/editorial/quote-remember.png',
  '/public/editorial/quote-past.png',
  '/public/editorial/quote-lifting.png',
  '/public/editorial/dumbbells-dark.png',
  '/public/editorial/gym-dumbbells.png',
  '/public/app.bundle.js?v=dev',
  '/src/core.js',
  '/src/motion.js',
  '/src/camera.js',
  '/src/camera-session.js',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys
        .filter(key => key.startsWith('wakebattle-shell-') && key !== SHELL_CACHE)
        .map(key => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  const url = new URL(request.url);
  const runtimeAsset = url.pathname.includes('/node_modules/') || url.pathname.startsWith('/public/models/');
  const cacheName = runtimeAsset ? RUNTIME_CACHE : SHELL_CACHE;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (request.mode === 'navigate') {
      try {
        const fresh = await fetch(request, { cache: 'no-store' });
        if (fresh.ok) {
          await cache.put(request, fresh.clone());
          return fresh;
        }
      } catch { /* use the installed shell when offline */ }
      return await cache.match(request) || await cache.match('/index.html') || new Response('WakeBattle is not available offline yet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }

    const cached = await cache.match(request);
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh.ok && fresh.type === 'basic') await cache.put(request, fresh.clone());
      return fresh;
    } catch {
      return new Response('This WakeBattle file is not available offline yet.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
});
