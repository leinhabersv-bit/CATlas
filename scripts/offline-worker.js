const cacheName = 'catalyst-shell-' + __CATALYST_BUILD__;
const appFiles = new Set(__CATALYST_FILES__);

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (typeof message?.title !== 'string' || typeof message.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(message.title,{
    body:message.body, tag:message.tag, icon:'/icons/catlas-atlas-192.png',
    data:{url:message.url === '/settings' ? '/settings' : '/calendar'},
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data?.url === '/settings' ? '/settings' : '/calendar',self.location.origin).href;
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async windows=>{
    const open = windows.find(client=>client.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});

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
  if (request.method !== 'GET' || url.origin !== self.location.origin || /^\/api(?:\/|$)/.test(url.pathname) || url.pathname === '/catlas-version.json' || url.pathname === '/microsoft-callback.html') return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () =>
      (url.pathname === '/catlas-intro.html' ? await caches.match('/catlas-intro.html', {cacheName}) : await caches.match('/index.html', {cacheName})) || Response.error()));
  } else if(url.pathname === '/manifest.webmanifest') {
    event.respondWith(fetch(request,{cache:'no-store'}).catch(()=>caches.match(url.pathname,{cacheName}).then(saved=>saved||Response.error())));
  } else if (appFiles.has(url.pathname)) {
    event.respondWith(caches.match(url.pathname, {cacheName}).then(saved => saved || fetch(request)));
  }
});
