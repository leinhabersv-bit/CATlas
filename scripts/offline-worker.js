const cacheName = 'catalyst-shell-' + __CATALYST_BUILD__;
const appFiles = new Set(__CATALYST_FILES__);
const release = __CATALYST_RELEASE__;
const shellPrefix = 'catalyst-shell-';
const pushDestinations = new Set(['/settings','/calendar','/assignments','/quizzes','/sources','/updates']);
const safePushDestination = value => typeof value === 'string' && pushDestinations.has(value) ? value : '/calendar';

self.addEventListener('push', event => {
  let message;
  try { message = event.data?.json(); } catch { return; }
  if (typeof message?.title !== 'string' || typeof message.body !== 'string') return;
  event.waitUntil(self.registration.showNotification(message.title,{
    body:message.body, tag:message.tag, icon:'/icons/catlas-atlas-192.png',
    data:{url:safePushDestination(message.url)},
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(safePushDestination(event.notification.data?.url),self.location.origin).href;
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(async windows=>{
    const open = windows.find(client=>client.url === url);
    return open ? open.focus() : self.clients.openWindow(url);
  }));
});

self.addEventListener('install', event => {
  const requests = [...appFiles].map(file => new Request(file, {cache: 'reload'}));
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    try {
      await cache.addAll(requests);
      const html = await (await cache.match('/index.html'))?.text();
      if (!html?.includes(`name="catlas-release" content="${release}"`)) throw new Error('Release changed during installation');
    } catch (error) {
      await caches.delete(cacheName);
      throw error;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(shellPrefix) && key !== cacheName)
    .slice(0,-1).map(key => caches.delete(key)))).then(() => self.clients.claim()));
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
  } else if (url.pathname.startsWith('/assets/')) {
    // A tab can still be running the last release while its replacement activates.
    event.respondWith((async () => {
      for (const key of (await caches.keys()).reverse()) {
        if (!key.startsWith(shellPrefix)) continue;
        const saved = await caches.match(url.pathname, {cacheName:key});
        if (saved) return saved;
      }
      return fetch(request);
    })());
  }
});
