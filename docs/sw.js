const CACHE_NAME = "shumi-library-pwa-ebb17b6b6a7a";
const CACHE_PREFIX = 'shumi-library-pwa-';
const SHELL_REVISION = "1cdaa93c49";
const APP_SHELL = [
  "./",
  "./index.html",
  "./offline.html",
  "./manifest.webmanifest",
  "./assets/css/style.legacy-core.169ac30bc3.css",
  "./assets/css/style.legacy-modal.fa9316721b.css",
  "./assets/css/style.shelf.efac3fcd21.css",
  "./assets/css/style.modern-core.095f289d93.css",
  "./assets/css/style.modern-modal.95822e07a7.css",
  "./assets/css/style.modern-shelf.a0e164a3c7.css",
  "./assets/css/style.responsive.2e04482fbc.css",
  "./assets/css/style.night-library.0dfece537e.css",
  "./assets/css/tokens.3be63e18df.css",
  "./assets/css/pwa.2b3ae6d490.css",
  "./assets/librarian-presence.jpg",
  "./assets/room-map.webp",
  "./assets/room-map-librarian.webp",
  "./assets/room-map-walk.webp",
  "./assets/js/gas-run-shim.7807e54257.js",
  "./assets/js/pwa-client.js",
  "./assets/js/pwa-client.456c3705ef.js",
  "./assets/js/script.state.be1f377967.js",
  "./assets/js/script.images.4629c3075c.js",
  "./assets/js/script.search.0c18bc8bf9.js",
  "./assets/js/script.render.0642c34961.js",
  "./assets/js/script.shelf.879a50b6cb.js",
  "./assets/js/script.modal.aee59c39b3.js",
  "./assets/js/script.boot.05dc6e0997.js",
  "./assets/icons/icon-lantern-192.png",
  "./assets/icons/icon-lantern-512.png",
  "./assets/icons/apple-touch-icon-lantern-180.png"
];
const NAVIGATION_FALLBACK = './index.html';
const OFFLINE_FALLBACK = './offline.html';
const APP_SHELL_URLS = new Set(APP_SHELL.map(path => new URL(path, self.location.href).href));
const APP_BASE = new URL('./', self.location.href);
const clientRevisions = new Map();

function getCacheKey_(url) {
  const copy = new URL(url.href);
  copy.search = '';
  copy.hash = '';
  return copy.href;
}

function isAppShellUrl_(url) {
  return APP_SHELL_URLS.has(getCacheKey_(url));
}

function isImmutableAssetUrl_(url) {
  if (url.pathname.startsWith(APP_BASE.pathname + 'assets/room/')) {
    return /\/(shelves|librarian)\.[0-9a-f]{10}\.bin$/.test(url.pathname);
  }
  return (url.pathname.startsWith(APP_BASE.pathname + 'assets/css/') ||
    url.pathname.startsWith(APP_BASE.pathname + 'assets/js/')) &&
    /\.[0-9a-f]{10}\.(css|js)$/.test(url.pathname);
}

async function validImmutableResponse_(url, response) {
  if (!response || !response.ok) return false;
  const match = url.pathname.match(/\.([0-9a-f]{10})\.(css|js|bin)$/);
  const mime = response.headers.get('content-type') || '';
  if (!match || (match[2] === 'css' && !mime.includes('text/css')) ||
      (match[2] === 'js' && !/javascript|ecmascript/.test(mime))) return false;
  const digest = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer());
  const hash = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  return hash.startsWith(match[1]);
}

async function validateShell_(cache) {
  const index = await cache.match(new URL(NAVIGATION_FALLBACK, self.location.href).href);
  if (!index || !(await index.text()).includes('name="pwa-shell-revision" content="' + SHELL_REVISION + '"')) {
    throw new Error('App shell revision does not match this worker');
  }
  await Promise.all(APP_SHELL.filter(path => isImmutableAssetUrl_(new URL(path, self.location.href))).map(async path => {
    const url = new URL(path, self.location.href);
    if (!await validImmutableResponse_(url, await cache.match(url.href))) throw new Error('App shell asset integrity mismatch: ' + path);
  }));
}

async function appClients_() {
  return (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
    .filter(client => client.url && new URL(client.url).origin === APP_BASE.origin && new URL(client.url).pathname.startsWith(APP_BASE.pathname));
}

async function cleanupOldShells_() {
  if (self.registration?.installing || self.registration?.waiting) return;
  const clients = await appClients_();
  if (clients.some(client => clientRevisions.get(client.id) !== SHELL_REVISION)) return;
  const index = await matchCurrent_(new URL(NAVIGATION_FALLBACK, self.location.href).href);
  if (!index || !(await index.text()).includes('content="' + SHELL_REVISION + '"')) return;
  const names = await caches.keys();
  const current = names.indexOf(CACHE_NAME);
  for (const name of names.filter((key, i) => i < current && key.startsWith(CACHE_PREFIX))) {
    if (self.registration?.installing || self.registration?.waiting) return;
    await caches.delete(name);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL.map(path => new Request(new URL(path, self.location.href), { cache: 'reload' })));
    await validateShell_(cache);
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data?.type === 'SHELL_READY' && event.source?.id) {
    clientRevisions.set(event.source.id, event.data.revision);
    event.waitUntil(cleanupOldShells_());
  } else if (event.data?.type === 'SHELL_STATUS') {
    event.source?.postMessage({ type: 'CHECK_SHELL', revision: SHELL_REVISION });
  }
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim();
    for (const client of await appClients_()) client.postMessage({ type: 'CHECK_SHELL', revision: SHELL_REVISION });
    await cleanupOldShells_();
  })());
});

async function matchCurrent_(cacheKey) {
  return (await caches.open(CACHE_NAME)).match(cacheKey);
}

async function historicalAsset_(url) {
  for (const name of (await caches.keys()).reverse()) {
    if (!name.startsWith(CACHE_PREFIX) || name === CACHE_NAME) continue;
    const cached = await (await caches.open(name)).match(getCacheKey_(url));
    if (await validImmutableResponse_(url, cached)) return cached;
  }
}

async function loadAsset_(request, url, immutable) {
  const key = getCacheKey_(url);
  const cached = await matchCurrent_(key) || (immutable && await historicalAsset_(url));
  if (cached && (immutable || isAppShellUrl_(url))) return cached;
  try {
    const response = await fetch(request);
    if (!response.ok) return cached || response;
    if (immutable && !await validImmutableResponse_(url, response)) return cached || Response.error();
    if (immutable || !isAppShellUrl_(url)) {
      await (await caches.open(CACHE_NAME)).put(key, response.clone())
        .catch(error => console.warn('Service Worker cache write failed:', error));
    }
    return response;
  } catch (error) {
    return cached || Response.error();
  }
}

async function loadNavigation_(request) {
  const cached = await matchCurrent_(new URL(NAVIGATION_FALLBACK, self.location.href).href);
  if (cached) return cached;
  try {
    const response = await fetch(new Request(request, { cache: 'reload' }));
    if (response.ok && (response.headers.get('content-type') || '').includes('text/html')) return response;
  } catch (error) { /* The offline page remains available if the index was evicted. */ }
  return await matchCurrent_(new URL(OFFLINE_FALLBACK, self.location.href).href) || Response.error();
}

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);

  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(APP_BASE.pathname)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(loadNavigation_(request));
    return;
  }

  event.respondWith(loadAsset_(request, url, isImmutableAssetUrl_(url)));
});
