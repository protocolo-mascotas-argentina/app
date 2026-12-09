/* Misión Mascota Móvil service worker. Generated at build: version and file list are injected. */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = 'mm-' + VERSION;

self.addEventListener('install', (event) => {
  // cache: 'reload' skips the browser's HTTP cache: a stale index.html from there would pin the old version
  // (the host may not send no-cache headers, and browsers then cache HTML by heuristics).
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))));
  // No skipWaiting here: the page asks for it when the user taps "Actualizar".
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mm-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data === 'VERSION') event.source?.postMessage({ version: VERSION });
});

// Files shared to the installed app (manifest share_target). Kept in their own cache, which updates never clear,
// until the page reads them; then the page opens on the import screen. A shared link (a post on Facebook, Instagram,
// TikTok…) with no file opens the page that attaches it to one of my cases (pages/ShareLink.svelte), which cleans it.
const INBOX = 'share-inbox';

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    event.respondWith(
      (async () => {
        let n = 0;
        let shared = '';
        try {
          const form = await req.formData();
          // Apps put the address in url, in text (often with words around it) or even in title.
          shared = ['url', 'text', 'title'].map((k) => form.get(k)).filter((x) => typeof x === 'string' && x.trim()).join(' ').slice(0, 2000);
          const cache = await caches.open(INBOX);
          for (const f of form.getAll('file')) {
            if (typeof f === 'string') continue;
            await cache.put(new URL(`shared/${Date.now()}-${n++}`, self.registration.scope).href, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name) } }));
          }
        } catch {
          /* nothing usable was shared */
        }
        if (!n && shared) return Response.redirect(new URL(`./#/link?u=${encodeURIComponent(shared)}`, self.registration.scope).href, 303);
        return Response.redirect(new URL(`./#/sync?compartido=${n}`, self.registration.scope).href, 303);
      })(),
    );
    return;
  }
  if (req.method !== 'GET') return;
  if (url.hostname === TILE_HOST || url.hostname.endsWith('.' + TILE_HOST)) {
    event.respondWith(tile(req));
    return;
  }
  // Only the app's own files are served from cache. API calls and photos go to the network.
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith(caches.match('./', { cacheName: CACHE }).then((r) => r || fetch(req)));
    return;
  }
  event.respondWith(
    caches.match(req, { cacheName: CACHE }).then(
      (r) =>
        r ||
        fetch(req).then((res) => {
          // Hashed build files never change: keep any fetched later (lazy chunks, the QR reader).
          if (res.ok && url.pathname.includes('/assets/')) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// Map tiles: network first (the browser's HTTP cache still honours OSM's cache headers), and every tile that arrives
// is kept so a map seen before draws offline. Nothing is fetched ahead: the OSM tile policy forbids it. Updates never
// clear this cache; it is capped instead, oldest tiles out first.
const TILE_HOST = '__TILE_HOST__';
const TILES = 'map-tiles';
const TILE_MAX = 2000; // ~40 MB at ~20 KB a tile
let tilePuts = 0;

async function tile(req) {
  const cache = await caches.open(TILES);
  try {
    const res = await fetch(req);
    if (res.ok) {
      await cache.put(req, res.clone());
      if (++tilePuts % 100 === 0) {
        const keys = await cache.keys();
        await Promise.all(keys.slice(0, Math.max(0, keys.length - TILE_MAX)).map((k) => cache.delete(k)));
      }
    }
    return res;
  } catch {
    return (await cache.match(req)) || Response.error();
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  // A button on the notification (the weekly question has two) may open its own screen.
  const target = (event.action && data.actions?.[event.action]) || data.url || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((list) => {
      for (const c of list) {
        if ('focus' in c) { c.navigate(target); return c.focus(); }
      }
      return self.clients.openWindow(target);
    }),
  );
});

// Weekly question (src/lib/heartbeat.ts): the browser wakes this worker about once a day (Periodic Background Sync,
// installed app on Chrome for Android). It reads the cases straight from IndexedDB and asks about my open lost and found
// cases with a week since their last signed change, at most once a week per case. The same rule as heartbeat.ts dueCases.
const DAY = 86400000;
const HB_EVERY = 7 * DAY;

self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'mm-latido') event.waitUntil(askDue().catch(() => {}));
});

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('mm-mobile');
    // No database yet (or it was wiped): do not create one here, the page owns the schema.
    req.onupgradeneeded = () => req.transaction.abort();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const done = (req) => new Promise((resolve, reject) => ((req.onsuccess = () => resolve(req.result)), (req.onerror = () => reject(req.error))));

async function askDue() {
  const d = await idb();
  try {
    const now = Date.now();
    const tx = d.transaction(['cases', 'kv'], 'readonly');
    const mine = await done(tx.objectStore('cases').index('mine').getAll(1));
    const asked = (await done(tx.objectStore('kv').get('hbAsked'))) || {};
    const due = mine
      .filter((c) => c.src === 'me' && c.st === 'A' && (c.kind === 'L' || c.kind === 'F'))
      .filter((c) => now - c.t >= HB_EVERY && now - (asked[c.id] || 0) >= HB_EVERY)
      .sort((a, b) => a.t - b.t)
      .slice(0, 3);
    if (!due.length) return;
    for (const c of due) {
      const lost = c.kind === 'L';
      const name = (c.name || '').trim();
      const title = lost
        ? `¿Seguís buscando a ${name || (c.sp === 'C' ? 'tu gato' : 'tu perro')}?`
        : `¿Seguís cuidando ${name ? 'a ' + name : (c.sp === 'C' ? 'al gato' : 'al perro') + ' que encontraste'}?`;
      const at = `./#/caso/${encodeURIComponent(c.id)}`;
      await self.registration.showNotification(title, {
        body: lost
          ? 'Confirmalo para que tu caso siga viajando entre teléfonos y activo en misionmascota.org.'
          : 'Confirmalo para que el caso siga viajando y su familia lo pueda encontrar.',
        icon: './icons/icon-192.png',
        tag: `latido:${c.id}`,
        data: { url: `${at}?latido=1`, actions: { sigo: `${at}?latido=sigo`, no: `${at}?latido=no` } },
        actions: [
          { action: 'sigo', title: lost ? 'Sigo buscando' : 'Sigue conmigo' },
          { action: 'no', title: lost ? '¡Apareció!' : 'Ya no está conmigo' },
        ],
      });
      asked[c.id] = now;
    }
    const w = d.transaction('kv', 'readwrite');
    w.objectStore('kv').put(asked, 'hbAsked');
    await new Promise((resolve, reject) => ((w.oncomplete = resolve), (w.onerror = () => reject(w.error))));
  } finally {
    d.close();
  }
}
