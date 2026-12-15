// Súgó: telepíthetőség és net nélküli indulás.
// Az app saját fájljai: előbb a hálózat (hogy a frissítés azonnal megjöjjön), ha nincs net, a mentett példány.
// A nagy, ritkán változó OCR-fájlok (vendor/): előbb a mentett példány.
const CACHE = 'sugo-v9';
const SHELL = ['./', 'index.html', 'js/app.js', 'js/core.js', 'packs/demo.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // az online fordító és minden külső kérés érintetlen
  const put = r => { if (r && r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; };
  if (u.pathname.includes('/vendor/')) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(put)));
  } else {
    e.respondWith(fetch(e.request).then(put).catch(() => caches.match(e.request, { ignoreSearch: true })));
  }
});
