const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const docs = path.resolve(__dirname, '..', 'docs');
const scope = 'https://nikoneco.github.io/hobby-room-library-PWA/';
const oldCache = 'shumi-library-pwa-0123456789ab';
const waitingCache = 'shumi-library-pwa-aabbccddeeff';
const nextCache = 'shumi-library-pwa-feedface0000';
const foreignCache = 'another-app-pwa-v1';

function appUrl(relative) {
  return new URL(relative, scope).href;
}

function assetResponse(relative, body) {
  const contentTypes = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html' };
  const type = contentTypes[path.extname(relative)] || 'application/octet-stream';
  return new Response(body, { headers: { 'content-type': type } });
}

function fingerprint(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

function createClient(id, url = scope) {
  return {
    id,
    url,
    type: 'window',
    messages: [],
    postMessage(message) {
      this.messages.push(message);
    }
  };
}

function createWorker(source, hooks = {}) {
  const handlers = new Map();
  const stores = new Map();
  const network = new Map();
  const requests = [];
  const warnings = [];
  const activeClients = [];
  let claimed = false;
  let skippedWaiting = false;
  let quotaExhausted = false;

  function keyOf(request) {
    return typeof request === 'string' ? appUrl(request) : request.url || request.href;
  }

  function serve(relative, responseOrError) {
    network.set(appUrl(relative), responseOrError);
  }

  async function fetch(request, options) {
    const url = keyOf(request);
    requests.push({ url, cache: request.cache });
    if (hooks.fetchCover && url.startsWith('https://img.hanmoto.com/')) return hooks.fetchCover(url, options);
    const override = network.get(url);
    if (override instanceof Error) throw override;
    if (override) return override.clone();

    const parsed = new URL(url);
    if (!url.startsWith(scope)) return new Response('Missing outside the app', { status: 404 });
    const relative = parsed.pathname.slice(new URL(scope).pathname.length) || 'index.html';
    const file = path.join(docs, relative);
    if (!fs.existsSync(file)) return new Response('Missing asset', { status: 404 });
    return assetResponse(relative, fs.readFileSync(file));
  }

  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        async addAll(requests) {
          const responses = await Promise.all(requests.map(fetch));
          if (responses.some(response => !response.ok)) throw new Error('Unable to precache app shell');
          requests.forEach((request, index) => store.set(keyOf(request), responses[index]));
        },
        async match(request) {
          return store.get(keyOf(request))?.clone();
        },
        async put(request, response) {
          await new Promise(resolve => setImmediate(resolve));
          if (quotaExhausted) throw new DOMException('Cache storage exceeded its quota', 'QuotaExceededError');
          store.set(keyOf(request), response.clone());
        },
        async delete(request) {
          return store.delete(keyOf(request));
        },
        async keys() {
          return [...store.keys()].map(url => new Request(url));
        }
      };
    },
    async match(request, options = {}) {
      if (options.cacheName) return stores.get(options.cacheName)?.get(keyOf(request))?.clone();
      for (const store of stores.values()) {
        const response = store.get(keyOf(request));
        if (response) return response.clone();
      }
    },
    async has(name) {
      return stores.has(name);
    },
    async keys() {
      await hooks.beforeListCaches?.();
      return [...stores.keys()];
    },
    async delete(name) {
      await hooks.beforeDeleteCache?.(name);
      return stores.delete(name);
    }
  };
  const self = {
    location: new URL(appUrl('sw.js')),
    registration: { scope },
    crypto: webcrypto,
    clients: {
      async claim() {
        claimed = true;
      },
      async matchAll() {
        await hooks.beforeListClients?.();
        return activeClients.slice();
      },
      async get(id) {
        return activeClients.find(client => client.id === id);
      }
    },
    async skipWaiting() {
      skippedWaiting = true;
    },
    addEventListener(type, listener) {
      handlers.set(type, listener);
    }
  };
  const sandbox = vm.createContext({
    self, caches, fetch, URL, Request, Response, TextEncoder, crypto: webcrypto,
    AbortController, setTimeout, clearTimeout, ...hooks.globals,
    console: { ...console, warn: (...args) => warnings.push(args) }
  });
  vm.runInContext(source, sandbox, { filename: 'docs/sw.js' });

  async function dispatch(type, properties) {
    assert.ok(handlers.has(type), `the service worker handles ${type}`);
    const extend = [];
    let response;
    handlers.get(type)({
      ...properties,
      waitUntil(work) { extend.push(work); },
      respondWith(work) { response = work; }
    });
    const [result] = await Promise.all([response, Promise.all(extend)]);
    await Promise.all(extend);
    return result;
  }

  return {
    caches,
    requests,
    warnings,
    activeClients,
    registration: self.registration,
    serve,
    exhaustQuota: () => { quotaExhausted = true; },
    cacheName: vm.runInContext('CACHE_NAME', sandbox),
    revision: vm.runInContext('SHELL_REVISION', sandbox),
    install: () => dispatch('install'),
    activate: () => dispatch('activate'),
    hasClaimed: () => claimed,
    hasSkippedWaiting: () => skippedWaiting,
    message: (source, data) => dispatch('message', { source, data }),
    request(relative, { mode = 'same-origin', destination = '' } = {}) {
      const request = new Request(appUrl(relative));
      // Node cannot construct navigation requests directly. A browser supplies one to the fetch event.
      Object.defineProperties(request, { mode: { value: mode }, destination: { value: destination } });
      return dispatch('fetch', { request });
    }
  };
}

async function checkCoverCache(source) {
  const cacheName = 'shumi-library-covers-v1';
  const base = 'https://img.hanmoto.com/bd/img/';
  const url = n => base + (9780000000000 + n) + '_600.jpg?shumi-cover=1';
  const image = { mode: 'no-cors', destination: 'image' };
  let now = Date.now();
  const methods = [];
  let etag = '"first"';
  let version = '0';
  let headStatus = 200;
  let responsePolicy = 'public, max-age=86400';
  let age = 0;
  const worker = createWorker(source, {
    globals: {
      Date: { now: () => now },
      setTimeout(fn, ms) { assert.equal(ms, 3500); return setTimeout(fn, 40); },
      async createImageBitmap(blob) {
        const text = await blob.text();
        if (text === 'broken') throw Error('decode failed');
        return text === 'dummy' ? { width: 50, height: 71, close() {} } : { width: 600, height: 800, close() {} };
      }
    },
    async fetchCover(request, options) {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.mode, 'cors');
      assert.equal(options.redirect, 'error');
      assert.equal(new URL(request).search, '');
      const id = Number(request.slice(base.length, base.length + 13)) - 9780000000000;
      if (id === 0) {
        const head = options.method === 'HEAD';
        methods.push(options.method || 'GET');
        if (head) assert.equal(options.cache, 'no-store');
        return new Response(head ? null : version, {
          status: head ? headStatus : 200,
          headers: { 'Content-Type': 'image/jpeg', ETag: etag, 'Cache-Control': responsePolicy, Age: String(age) }
        });
      }
      if (id === 1) return new Response(null, { status: 404 });
      if (id === 201) return new Response(null, { status: 410 });
      if (id === 202) return new Response(null, { status: 503 });
      if (id === 2) throw Error('DNS failure');
      if (id === 3) return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(Error('timeout'))));
      const body = ({ 4: 'dummy', 5: 'broken', 6: 'x'.repeat(256 * 1024 + 1) })[id] || String(id);
      return new Response(body, { headers: {
        'Content-Type': id === 7 ? 'text/html' : 'image/jpeg',
        'Cache-Control': id === 8 ? 'private, max-age=60' : id === 9 ? 'no-store' : 'public, max-age=86400'
      } });
    }
  });
  const request = id => worker.request(url(id), image);
  assert.equal(await worker.request(url(0).split('?')[0], image), undefined);
  assert.equal(await worker.request(url(0).replace('img.hanmoto.com', 'other.test'), image), undefined);
  assert.equal(await worker.request(url(0), { ...image, destination: 'script' }), undefined);
  const cache = await worker.caches.open(cacheName);
  await cache.put(url(1), new Response('prior version', {
    headers: { 'Content-Type': 'image/jpeg', 'X-Cover-Expires': String(now + 1000) }
  }));
  assert.equal(await (await request(1)).text(), 'prior version', 'keep a still-fresh cover saved before validators');
  assert.equal(worker.requests.length, 0);
  assert.equal(await (await request(0)).text(), '0');
  assert.equal(await (await request(0)).text(), '0');
  assert.equal(worker.requests.length, 1, 'reopening the image uses its own cache');
  now += 6 * 3600 * 1000;
  const parallel = await Promise.all([request(0), request(0), request(0)]);
  for (const item of parallel) assert.equal(await item.text(), '0');
  assert.deepEqual(methods.splice(0), ['GET', 'HEAD'], 'one validation is shared, without a second image download');
  await request(0);
  assert.equal(methods.length, 0, 'a matching tag renews the fresh window');
  now += 24 * 3600 * 1000;
  etag = '"second"';
  version = '1';
  assert.equal(await (await request(0)).text(), '1', 'changed bytes must replace the old JPEG');
  assert.deepEqual(methods.splice(0), ['HEAD', 'GET']);
  now += 24 * 3600 * 1000;
  headStatus = 405;
  assert.equal(await (await request(0)).text(), '1');
  assert.deepEqual(methods.splice(0), ['HEAD', 'GET'], 'a rejected HEAD cannot break GET');
  headStatus = 200;
  now += 7 * 24 * 3600 * 1000;
  etag = 'W/"weak"';
  await request(0);
  assert.deepEqual(methods.splice(0), ['GET'], 'a week-old copy requires a regular download');
  now += 24 * 3600 * 1000;
  etag = '"third"';
  age = 21598;
  await request(0);
  assert.deepEqual(methods.splice(0), ['GET'], 'weak validators do not prove identical bytes');
  now += 2500;
  responsePolicy = 'private, max-age=86400';
  age = 0;
  await request(0);
  assert.deepEqual(methods.splice(0), ['HEAD', 'GET'], 'respect Age and a changed storage policy');
  assert.equal(await worker.caches.match(url(0)), undefined);
  responsePolicy = 'public, max-age=21600';
  await request(0);
  for (const id of [1, 201]) {
    const missing = await request(id);
    assert.equal(missing.headers.get('Cache-Control'), 'no-store');
    assert.match(await missing.text(), /width="50" height="71"/, 'only confirmed absence takes the fast fallback');
  }
  for (const id of [2, 3, 7, 202]) assert.equal((await request(id)).ok, false);
  for (const id of [4, 5, 6, 8, 9]) assert.equal((await request(id)).ok, true);
  assert.deepEqual((await cache.keys()).map(key => key.url), [url(0)], 'only decodable public covers are saved');
  await Promise.all(Array.from({ length: 121 }, (_, n) => request(10 + n)));
  assert.equal((await cache.keys()).length, 120);
  assert.equal(await cache.match(url(0)), undefined, 'oldest cover evicted');
  worker.exhaustQuota();
  assert.equal(await (await request(200)).text(), '200', 'quota errors never block display');
  assert.equal(await cache.match(url(200)), undefined);
}

async function readCached(worker, cacheName, relative) {
  return (await (await worker.caches.open(cacheName)).match(appUrl(relative)))?.text();
}

async function putCached(worker, cacheName, relative, text) {
  const cache = await worker.caches.open(cacheName);
  await cache.put(appUrl(relative), assetResponse(relative, text));
}

async function checkShellSnapshot(worker, index, currentCss) {
  const cleanCss = fs.readFileSync(path.join(docs, currentCss), 'utf8');
  await putCached(worker, oldCache, 'index.html', 'Older index');
  await putCached(worker, oldCache, currentCss, 'Wrong bytes in an older app cache');
  await putCached(worker, waitingCache, 'index.html', 'Waiting worker index');
  await putCached(worker, foreignCache, 'index.html', 'Foreign index');
  await worker.install();

  assert.ok(worker.requests.length > 20, 'installation fetches the complete app shell');
  assert.ok(worker.requests.every(request => request.cache === 'reload'), 'installation bypasses older HTTP cache entries');
  assert.equal(await readCached(worker, worker.cacheName, 'index.html'), index);
  assert.equal(await readCached(worker, worker.cacheName, currentCss), cleanCss);

  worker.serve('', new Response('Next release home'));
  worker.serve('index.html', new Response('Next release index'));
  worker.serve(currentCss, new Response('Next release or CDN error'));
  const requestsAtInstall = worker.requests.length;
  const navigation = await worker.request('?pwa=1', { mode: 'navigate' });
  const stylesheet = await worker.request(currentCss, { destination: 'style' });
  assert.equal(await navigation.text(), index, 'navigation uses the active worker snapshot');
  assert.equal(await stylesheet.text(), cleanCss, 'styles come from the same worker snapshot');
  assert.equal(worker.requests.length, requestsAtInstall, 'a shell hit does not make a background refresh');
  assert.equal(await readCached(worker, worker.cacheName, 'index.html'), index, 'a release cannot overwrite the active index');
  assert.equal(await readCached(worker, worker.cacheName, currentCss), cleanCss, 'a release cannot overwrite active styles');

  worker.serve('', new Error('Network offline'));
  worker.serve(currentCss, new Error('Network offline'));
  assert.equal(await (await worker.request('', { mode: 'navigate' })).text(), index, 'the current shell opens offline');
  assert.equal(await (await worker.request(currentCss, { destination: 'style' })).text(), cleanCss);
}

async function checkHistoricalAssets(worker) {
  const oldCssBody = 'body { color: red; }';
  const foreignJsBody = 'let foreignScript;';
  const oldCss = `assets/css/style.night-library.${fingerprint(oldCssBody)}.css`;
  const foreignJs = `assets/js/script.boot.${fingerprint(foreignJsBody)}.js`;
  await putCached(worker, oldCache, oldCss, oldCssBody);
  await putCached(worker, waitingCache, oldCss, 'Wrong bytes at the same URL in a newer cache');
  await putCached(worker, foreignCache, oldCss, 'Unrelated stylesheet');
  await putCached(worker, foreignCache, foreignJs, foreignJsBody);
  worker.serve(oldCss, new Response('Removed from Pages', { status: 404 }));
  const removed = await worker.request(oldCss, { destination: 'style' });
  assert.equal(await removed.text(), oldCssBody, 'a retired fingerprinted URL survives an online 404 and ignores corrupt cache entries');
  worker.serve(oldCss, new Error('Network offline'));
  const offline = await worker.request(oldCss, { destination: 'style' });
  assert.equal(await offline.text(), oldCssBody, 'a retired fingerprinted URL works offline');

  const foreign = await worker.request(foreignJs, { destination: 'script' });
  assert.equal(foreign.ok, false, 'an app cache miss cannot read an unrelated cache');
}

async function checkRuntimeAsset(worker) {
  const asset = 'assets/runtime-fixture.webp';
  worker.serve(asset, assetResponse(asset, 'Runtime asset'));
  const fresh = await worker.request(asset, { destination: 'image' });
  assert.equal(await fresh.text(), 'Runtime asset');
  assert.equal(await readCached(worker, worker.cacheName, asset), 'Runtime asset', 'the fetch event keeps its cache write alive');
  worker.serve(asset, new Response('Removed from Pages', { status: 404 }));
  const removed = await worker.request(asset, { destination: 'image' });
  assert.equal(await removed.text(), 'Runtime asset', 'a runtime asset can fall back to this worker’s cache');
  const sibling = await worker.request('../different-pwa/assets/runtime-fixture.webp', { destination: 'image' });
  assert.equal(sibling, undefined, 'requests outside the app scope bypass the worker');
}

async function checkEvictedIndex(worker, index, currentCss) {
  const activeCache = await worker.caches.open(worker.cacheName);
  await activeCache.delete(appUrl('index.html'));
  await activeCache.delete(appUrl(''));

  const nextIndex = index.replace(worker.revision, 'fresh-network-revision');
  worker.serve('', assetResponse('index.html', nextIndex));
  const requestsBeforeFallback = worker.requests.length;
  const response = await worker.request('', { mode: 'navigate' });
  assert.equal(await response.text(), nextIndex, 'a missing shell index can recover from the network');
  assert.deepEqual(worker.requests.slice(requestsBeforeFallback), [{ url: scope, cache: 'reload' }], 'network recovery bypasses stale HTTP-cached HTML');
  assert.equal(await readCached(worker, worker.cacheName, 'index.html'), undefined, 'network recovery cannot add another release to this worker snapshot');
  assert.equal(await readCached(worker, worker.cacheName, ''), undefined, 'network recovery must also leave the cached root unchanged');

  worker.serve('index.html', assetResponse('index.html', nextIndex));
  assert.equal(await (await worker.request('index.html')).text(), nextIndex);
  assert.equal(await readCached(worker, worker.cacheName, 'index.html'), undefined, 'an ordinary GET cannot replace the active snapshot’s index');
  assert.equal(await (await worker.request('')).text(), nextIndex);
  assert.equal(await readCached(worker, worker.cacheName, ''), undefined, 'an ordinary GET cannot replace the active snapshot’s root');

  const manifest = 'manifest.webmanifest';
  await activeCache.delete(appUrl(manifest));
  worker.serve(manifest, assetResponse(manifest, 'Manifest from the next release'));
  assert.equal(await (await worker.request(manifest)).text(), 'Manifest from the next release');
  assert.equal(await readCached(worker, worker.cacheName, manifest), undefined, 'the same rule protects other stable shell URLs');

  await activeCache.delete(appUrl(currentCss));
  const css = fs.readFileSync(path.join(docs, currentCss), 'utf8');
  worker.serve(currentCss, assetResponse(currentCss, css));
  assert.equal(await (await worker.request(currentCss, { destination: 'style' })).text(), css);
  assert.equal(await readCached(worker, worker.cacheName, currentCss), css, 'verified immutable bytes can refill a missing cache entry');

  worker.serve('', new Error('Network offline'));
  const offline = await worker.request('', { mode: 'navigate' });
  assert.equal(await offline.text(), fs.readFileSync(path.join(docs, 'offline.html'), 'utf8'), 'an evicted index still has this release’s offline fallback');
}

async function checkInvalidNetworkAsset(worker) {
  for (const extension of ['css', 'js']) {
    const relative = `assets/${extension}/fixture.${fingerprint('Expected bytes')}.${extension}`;
    worker.serve(relative, assetResponse(relative, 'Wrong bytes at a fingerprinted URL'));
    const response = await worker.request(relative, { destination: extension === 'css' ? 'style' : 'script' });
    assert.equal(response.type, 'error', `a mismatched ${extension} response cannot execute or apply styling`);
    assert.equal(await readCached(worker, worker.cacheName, relative), undefined, 'an invalid immutable response is not cached');
  }
}

async function checkRoomAssets(worker) {
  const client = fs.readFileSync(path.join(docs, 'assets/js/pwa-client.js'), 'utf8');
  for (const basename of ['room-guide', 'shelves', 'librarian']) {
    const js = basename === 'room-guide';
    const file = new RegExp('assets/' + (js ? 'js' : 'room') + '/' + basename +
      '\\.[0-9a-f]{10}\\.' + (js ? 'js' : 'bin')).exec(client)?.[0];
    assert.ok(file, 'missing room resource ' + basename);
    assert.ok(!worker.requests.some(r => r.url === appUrl(file)), 'map downloads must not block installation');
    const bytes = fs.readFileSync(path.join(docs, file));
    if (!js) {
      const unpacked = require('node:zlib').gunzipSync(bytes);
      if (basename === 'librarian') {
        const model = JSON.parse(unpacked);
        assert.equal(model.version, 12);
        assert.ok(model.blocks.some(b => b.name === 'Gaze' && b.delta && b.uv && b.normal));
        assert.ok(model.portrait.startsWith('data:image/webp;base64,'));
        assert.ok(model.shade.startsWith('data:image/png;base64,'));
        assert.ok(model.cels.length === 2 && model.cels.every(c => c.startsWith('data:image/jpeg;base64,')));
        assert.match(model.pigment, /vec3 pigment3\(/);
      } else {
        assert.equal(unpacked.toString('ascii', 0, 4), 'glTF');
        assert.equal(unpacked.readUInt32LE(8), unpacked.length);
      }
      worker.serve(file, assetResponse(file, bytes.subarray(0, 200)));
      assert.equal((await worker.request(file)).type, 'error', 'reject a truncated 3D model');
      assert.equal(await readCached(worker, worker.cacheName, file), undefined);
      worker.serve(file, assetResponse(file, bytes));
    }
    const load = async () => Buffer.from(await (await worker.request(file)).arrayBuffer());
    assert.deepEqual(await load(), bytes);
    const count = worker.requests.length;
    worker.serve(file, Error('Offline'));
    assert.deepEqual(await load(), bytes);
    assert.equal(worker.requests.length, count, 'reuse a verified map without another network request');
  }
}

async function checkCacheQuotaFailure(worker) {
  const relative = 'assets/over-quota-fixture.webp';
  worker.exhaustQuota();
  worker.serve(relative, assetResponse(relative, 'Valid network bytes'));
  const response = await worker.request(relative, { destination: 'image' });
  assert.equal(await response.text(), 'Valid network bytes', 'runtime cache quota failure still returns the valid network response');
  assert.equal(await readCached(worker, worker.cacheName, relative), undefined);
  assert.equal(worker.warnings.at(-1)?.[1]?.name, 'QuotaExceededError', 'cache quota failure is recorded');
}

async function checkActivationAndCleanup(worker) {
  const legacy = createClient('legacy');
  const current = createClient('current');
  const sibling = createClient('sibling', appUrl('../different-pwa/'));
  worker.activeClients.push(legacy, current, sibling);
  await worker.message(legacy, { type: 'SKIP_WAITING' });
  assert.equal(worker.hasSkippedWaiting(), true, 'the existing update action still activates a waiting worker');
  await worker.activate();
  assert.equal(worker.hasClaimed(), true, 'activation claims existing clients');
  assert.ok(current.messages.some(message => message.type === 'CHECK_SHELL'), 'activation asks existing app windows for their shell revision');
  assert.ok(await worker.caches.has(oldCache), 'activation keeps caches required by open older windows');
  assert.ok(await worker.caches.has(waitingCache), 'activation keeps a previous waiting snapshot while an old client is open');

  const ready = { type: 'SHELL_READY', revision: worker.revision };
  await worker.message(current, ready);
  assert.ok(await worker.caches.has(oldCache), 'one healthy current window cannot retire a legacy window’s assets');
  await worker.message(legacy, { type: 'SHELL_READY', revision: 'old-revision' });
  assert.ok(await worker.caches.has(oldCache), 'reporting an older revision still retains its cache');
  worker.activeClients.splice(worker.activeClients.indexOf(legacy), 1);
  await putCached(worker, nextCache, 'index.html', 'The next release is already staged');
  await worker.message(current, ready);
  assert.equal(await worker.caches.has(oldCache), false, 'a closed legacy window no longer needs its snapshot');
  assert.equal(await worker.caches.has(waitingCache), false, 'obsolete waiting snapshots are retired after all app windows update');
  assert.ok(await worker.caches.has(worker.cacheName), 'cleanup keeps the active snapshot');
  assert.ok(await worker.caches.has(nextCache), 'cleanup keeps the newer worker’s staged snapshot');
  assert.ok(await worker.caches.has(foreignCache), 'cleanup preserves caches from other apps on the origin');
}

async function checkPendingRollback(source) {
  const hooks = {};
  const worker = createWorker(source, hooks);
  await putCached(worker, oldCache, 'index.html', 'Obsolete shell');
  await putCached(worker, waitingCache, 'index.html', 'Shell reused by a rollback');
  await worker.install();
  const current = createClient('current');
  worker.activeClients.push(current);
  const ready = { type: 'SHELL_READY', revision: worker.revision };

  for (const [slot, state] of [['installing', 'installing'], ['waiting', 'installed']]) {
    worker.registration[slot] = { state };
    await worker.message(current, ready);
    assert.ok(await worker.caches.has(waitingCache), `cleanup retains the rollback cache while a worker is ${slot}`);
    worker.registration[slot] = null;
  }

  for (const hook of ['beforeListClients', 'beforeListCaches']) {
    hooks[hook] = () => { worker.registration.installing = { state: 'installing' }; };
    await worker.message(current, ready);
    hooks[hook] = null;
    assert.ok(await worker.caches.has(waitingCache), 'cleanup stops if a rollback begins while enumerating clients or caches');
    worker.registration.installing = null;
  }

  hooks.beforeDeleteCache = name => {
    assert.equal(name, oldCache);
    worker.registration.waiting = { state: 'installed' };
  };
  await worker.message(current, ready);
  assert.equal(await worker.caches.has(oldCache), false, 'a deletion already in progress can finish');
  assert.ok(await worker.caches.has(waitingCache), 'each subsequent deletion rechecks for a staged rollback');
  hooks.beforeDeleteCache = null;
  worker.registration.waiting = null;
  await worker.message(current, ready);
  assert.equal(await worker.caches.has(waitingCache), false, 'ordinary cleanup resumes when no rollback is staged');
}

module.exports = async function checkPwaShellCache() {
  const source = fs.readFileSync(path.join(docs, 'sw.js'), 'utf8');
  const index = fs.readFileSync(path.join(docs, 'index.html'), 'utf8');
  const currentCss = index.match(/href="\.\/(assets\/css\/style\.night-library\.[a-f0-9]{10}\.css)"/)?.[1];
  const currentJs = index.match(/src="\.\/(assets\/js\/script\.boot\.[a-f0-9]{10}\.js)"/)?.[1];
  assert.ok(currentCss && currentJs, 'the generated index references fingerprinted CSS and JS');
  const worker = createWorker(source);
  assert.ok(worker.revision && index.includes(worker.revision), 'worker and index share a shell revision');
  await checkShellSnapshot(worker, index, currentCss);
  await checkHistoricalAssets(worker);
  await checkRuntimeAsset(worker);
  await checkRoomAssets(worker);
  await checkActivationAndCleanup(worker);
  await checkEvictedIndex(worker, index, currentCss);
  await checkInvalidNetworkAsset(worker);
  await checkCacheQuotaFailure(worker);
  await checkPendingRollback(source);
  await checkCoverCache(source);

  const wrongIndex = createWorker(source);
  const otherRevision = worker.revision.replace(/./, character => character === '0' ? '1' : '0');
  const staleIndex = index.replace(worker.revision, otherRevision);
  wrongIndex.serve('', new Response(staleIndex));
  wrongIndex.serve('index.html', new Response(staleIndex));
  await assert.rejects(wrongIndex.install(), 'a successful HTTP response with an older index must reject installation');
  for (const asset of [currentCss, currentJs]) {
    const wrongAsset = createWorker(source);
    wrongAsset.serve(asset, assetResponse(asset, 'Old bytes at a current fingerprinted URL'));
    await assert.rejects(wrongAsset.install(), `a successful HTTP response with mismatched ${asset} must reject installation`);
  }
};

if (require.main === module) {
  module.exports().then(() => {
    console.log('PWA shell cache checks ok');
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
