/**
 * Persistent browser tile & open-data cache for God's Eye.
 *
 * Caches open, cacheable assets locally in the visitor's browser Cache Storage
 * so revisited areas load instantly without re-downloading:
 *  - Japan Project PLATEAU 3D Tiles (`api.plateauview.mlit.go.jp`, `assets.cms.plateau.reearth.io`)
 *  - Bundled 3D models, fonts, textures and static Cesium assets
 *  - City road geometry (`/api/earth/roads`)
 *
 * Respects Google's terms strictly: never caches `tile.googleapis.com` or
 * Google Maps API responses offline.
 */
const CACHE = 'gev-earth-v1';
const MAX_ENTRIES = 600;

const CACHEABLE_HOSTS = new Set([
  'api.plateauview.mlit.go.jp',
  'assets.cms.plateau.reearth.io',
]);

function shouldCache(url) {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  if (CACHEABLE_HOSTS.has(url.hostname)) return true;
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/earth/roads')) return true;
    if (url.pathname.startsWith('/gods-eye/models/')) return true;
    if (url.pathname.startsWith('/gods-eye/textures/')) return true;
    if (url.pathname.startsWith('/gods-eye/data/')) return true;
    if (url.pathname.startsWith('/gods-eye/cesium/')) return true;
  }
  return false;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter((n) => n.startsWith('gev-earth-') && n !== CACHE)
            .map((n) => caches.delete(n)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_ENTRIES) return;
  const drop = keys.slice(0, keys.length - MAX_ENTRIES);
  await Promise.all(drop.map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!shouldCache(url)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone()).then(() => trimCache(cache));
      }
      return response;
    }),
  );
});
