// Opens without the net as well: the window itself is kept, the newest one is taken whenever there is a net.
const BOX = 'otherside-1', OWN = ['./', 'app.js', 'engine.js', 'style.css', 'bg.jpg', 'serif.woff2', 'sans.woff2', 'favicon.ico', 'icon-192.png', 'app.webmanifest'];
self.addEventListener('install', e => e.waitUntil(caches.open(BOX).then(c => c.addAll(OWN)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(l => Promise.all(l.filter(k => k !== BOX).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || /\/(p\/|manifest\.json)/.test(u.pathname)) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const c = r.clone(); caches.open(BOX).then(b => b.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
