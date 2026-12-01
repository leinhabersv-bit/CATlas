const cacheName = 'catalyst-shell-' + __CATALYST_BUILD__;
const appFiles = new Set(__CATALYST_FILES__);

self.addEventListener('install', event => {
  const requests = [...appFiles].map(file => new Request(file, {cache: 'reload'}));
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('catalyst-shell-') && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const {request} = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || /^\/api(?:\/|$)/.test(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () =>
      await caches.match('/index.html', {cacheName}) || Response.error()));
  } else if (appFiles.has(url.pathname)) {
    event.respondWith(caches.match(url.pathname, {cacheName}).then(saved => saved || fetch(request)));
  }
});
