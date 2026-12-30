/* NIGHTFALL service worker: offline shell + runtime cache for the game payload */
const CACHE = 'nightfall-v3';
const SHELL = [
  './', './index.html', './manifest.json', './css/style.css',
  './js/main.js', './js/world.js', './js/player.js', './js/weapons.js', './js/enemies.js',
  './js/ui.js', './js/textures.js', './js/utils.js', './js/audio.js',
  './vendor/three.module.min.js',
  './assets/icons/icon-192.png', './assets/icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => c.add(u).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const net = await fetch(req);
        const c = await caches.open(CACHE);
        c.put('./index.html', net.clone());
        return net;
      } catch (err) {
        const c = await caches.open(CACHE);
        return (await c.match('./index.html')) || (await c.match('./')) || Response.error();
      }
    })());
    return;
  }

  // code and styles: network first so a deploy is picked up on the next load,
  // falling back to the cache when offline
  if (/\.(?:js|css)$/.test(url.pathname)) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      try {
        const net = await fetch(req);
        if (net && net.status === 200) c.put(req, net.clone());
        return net;
      } catch (err) {
        return (await c.match(req)) || Response.error();
      }
    })());
    return;
  }

  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) return hit;
    try {
      const net = await fetch(req);
      if (net && net.status === 200) c.put(req, net.clone());
      return net;
    } catch (err) {
      return (await c.match(req)) || Response.error();
    }
  })());
});
