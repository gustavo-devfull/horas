/* Service worker do Banco de horas: funciona offline e mostra os alarmes enviados por push. */
const CACHE = 'bh-v1';
const SHELL = [
  '/', '/index.html', '/style.css', '/app.js', '/config.js', '/vendor/supabase.js', '/manifest.webmanifest',
  '/fonts/blinker-400.woff2', '/fonts/blinker-600.woff2', '/fonts/blinker-700.woff2', '/fonts/blinker-800.woff2',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png', '/icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

// Rede primeiro (para receber atualizações na hora); sem conexão, usa o cache.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req.mode === 'navigate' ? '/index.html' : req, copy));
      }
      return res;
    } catch (err) {
      const cached = await caches.match(req.mode === 'navigate' ? '/index.html' : req, { ignoreSearch: req.mode === 'navigate' });
      if (cached) return cached;
      throw err;
    }
  })());
});

self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = { title: 'Banco de horas', body: event.data?.text() }; }
  const isAlarm = data.slot != null;
  event.waitUntil(self.registration.showNotification(data.title || 'Banco de horas', {
    body: data.body || '',
    tag: data.tag || 'bh',
    renotify: true,
    requireInteraction: isAlarm,
    icon: '/icons/icon-192.png',
    badge: '/icons/favicon-32.png',
    vibrate: isAlarm ? [400, 200, 400, 200, 400] : undefined,
    data,
    actions: isAlarm ? [{ action: 'now', title: 'Registrar agora' }, { action: 'open', title: 'Abrir' }] : [],
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  let target = data.url || '/';
  if (event.action === 'now') target += `${target.includes('?') ? '&' : '?'}act=now&ts=${Date.now()}`;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      win.postMessage({ type: 'alarm-open', url: target });
      return;
    }
    await self.clients.openWindow(target);
  })());
});
