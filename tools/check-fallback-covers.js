const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '..', 'script.images.js.html'), 'utf8')
  .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, '');

function harness() {
  const context = vm.createContext({
    console: { log() {} }, URLSearchParams,
    NO_IMAGE_URL: 'https://example.test/no-image.jpg',
    SENSITIVE_THEME_NAME: '18禁', SENSITIVE_COVER_STORAGE_KEY: 'sensitive',
    localStorage: { getItem() { return null; } },
    window: { location: { search: '?debugImageStats=1' } }
  });
  vm.runInContext(source, context);
  const read = expression => vm.runInContext(expression, context);
  function image() {
    const classes = new Set();
    const assignments = [];
    return {
      classes, assignments, naturalWidth: 0, naturalHeight: 0, isConnected: true,
      classList: { add: name => classes.add(name), remove: (...names) => names.forEach(name => classes.delete(name)), contains: name => classes.has(name) },
      style: { setProperty(key, value) { this[key] = value; }, removeProperty(key) { delete this[key]; } },
      getAttribute(name) { return this[name]; },
      setAttribute() {},
      set src(value) { this.currentSrc = value; assignments.push(value); },
      get src() { return this.currentSrc; },
      load(width = 300, height = 430) { this.naturalWidth = width; this.naturalHeight = height; this.onload(); }
    };
  }
  return { context, read, image };
}
const svg = url => decodeURIComponent(url.split(',').slice(1).join(','));

const rakutenBook = {
  title: '楽天の書影', isbn: '9784757564510', fallbackImageSource: 'RakutenBooks',
  fallbackImg: 'https://thumbnail.image.rakuten.co.jp/example.jpg?_ex=200x200'
};
const hanmotoDirect = 'https://img.hanmoto.com/bd/img/9784757564510_600.jpg?shumi-cover=1';
const hanmotoLegacy = 'https://hanmoto.com/bd/img/9784757564510_600.jpg';
const routeStorageKey = 'shumiLibrary.coverRouteHints.v1';
const routeTtl = 48 * 60 * 60 * 1000;

function routeHarness(storage = new Map(), time = 1000) {
  const { context, image } = harness();
  let reads = 0, writes = 0;
  Object.assign(context.window, {
    ShumiLibraryPwa: { isPwaShell: true },
    navigator: { serviceWorker: { controller: {} } }
  });
  context.Date = { now: () => time };
  context.localStorage = {
    getItem(key) { if (key === routeStorageKey) reads++; return storage.get(key) ?? null; },
    setItem(key, value) { if (key === routeStorageKey) writes++; storage.set(key, value); }
  };
  return {
    context, storage, setTime(value) { time = value; },
    counts() { return { reads, writes }; },
    open(book = rakutenBook) {
      const img = image();
      context.setupBookImageElement_(img, book);
      return img;
    }
  };
}

{
  const { context: c, image } = harness();
  c.window.ShumiLibraryPwa = { isPwaShell: true };
  const b = { title: '表紙の経路', isbn: '9784757564510', fallbackImg: 'https://example.test/other.jpg' };
  const direct = 'https://img.hanmoto.com/bd/img/9784757564510_600.jpg';
  const legacy = direct.replace('img.hanmoto', 'hanmoto');
  assert.equal(c.buildBookImageCandidates_(b)[0].url, direct, 'direct path before the first SW takes control');
  c.window.navigator = { serviceWorker: { controller: {} } };
  const managed = direct + '?shumi-cover=1';
  const img = image();
  c.setupBookImageElement_(img, { ...b, img: legacy });
  assert.equal(img.src, managed);
  img.onerror();
  assert.equal(img.src, legacy, 'a failed direct request retries the original host');
  img.load(50, 71);
  assert.equal(img.src, b.fallbackImg);
  img.onerror();
  assert.match(img.src, /^data:image\/svg/);
  const first = overrides => c.buildBookImageCandidates_({ ...b, ...overrides })[0];
  assert.equal(first({ fallbackImageSource: 'Manual' }).url, b.fallbackImg);
  assert.equal(first({ img: 'https://other.test/custom.jpeg' }).url, 'https://other.test/custom.jpeg');
  assert.equal(first({ isSensitive: true }).detail, 'SensitiveHidden');
  c.localStorage.getItem = () => '1';
  assert.equal(first({ isSensitive: true }).url, legacy, 'explicitly visible sensitive covers do not opt in');
  c.savedSearchSources_ = new WeakMap([[b, { status: 'checking' }]]);
  assert.equal(c.buildBookImageCandidates_(b)[0].url, legacy);
  c.localStorage.getItem = () => null;
  assert.equal(c.buildBookImageCandidates_(b)[0].detail, 'SavedCover');
}

{
  const h = routeHarness();
  const img = h.open();
  assert.equal(img.src, hanmotoDirect);
  img.load(50, 71);
  assert.equal(img.src, rakutenBook.fallbackImg, 'confirmed direct absence bypasses legacy');
  img.onerror();
  assert.equal(img.src, hanmotoLegacy, 'the original host is still available once');
  img.load(50, 71);
  assert.match(img.src, /^data:image\/svg/);
  assert.deepEqual(img.assignments.slice(0, -1), [hanmotoDirect, rakutenBook.fallbackImg, hanmotoLegacy]);
  assert.deepEqual(h.counts(), { reads: 1, writes: 0 }, 'failed fallback does not create a hint');

  for (const fallbackImg of ['', hanmotoLegacy, hanmotoDirect]) {
    const withoutAlternate = h.open({ ...rakutenBook, fallbackImg });
    withoutAlternate.load(50, 71);
    assert.equal(withoutAlternate.src, hanmotoLegacy, 'no distinct alternate keeps legacy next');
  }
  delete h.context.window.navigator.serviceWorker.controller;
  const unmanaged = h.open({ ...rakutenBook, fallbackImageSource: 'OpenBD', fallbackImg: 'https://example.test/alternate.jpg' });
  assert.equal(unmanaged.src, hanmotoDirect.split('?')[0]);
  unmanaged.load(50, 71);
  assert.equal(unmanaged.src, 'https://example.test/alternate.jpg', 'an existing CDN dummy also advances to the alternate');
}

{
  const h = routeHarness();
  const img = h.open();
  img.load(50, 71);
  img.load();
  assert.deepEqual(img.assignments, [hanmotoDirect, rakutenBook.fallbackImg]);
  assert.equal(h.open().src, rakutenBook.fallbackImg, 'the useful route is reused immediately');
  assert.deepEqual(JSON.parse(h.storage.get(routeStorageKey)), [[rakutenBook.isbn, rakutenBook.fallbackImg, 1000]]);
  assert.deepEqual(h.counts(), { reads: 1, writes: 1 });

  const reloaded = routeHarness(h.storage, 1000 + routeTtl - 1);
  const reused = reloaded.open();
  assert.equal(reused.src, rakutenBook.fallbackImg, 'a fresh page uses the matching, live candidate');
  reused.load();
  assert.deepEqual(reused.assignments, [rakutenBook.fallbackImg]);
  assert.deepEqual(reloaded.counts(), { reads: 1, writes: 0 }, 'reuse never extends the timestamp');
  for (const changes of [
    { fallbackImg: 'https://thumbnail.image.rakuten.co.jp/new.jpg' },
    { fallbackImageSource: 'OpenBD' },
    { isbn: '9784098501809' },
    { img: 'https://example.test/custom.jpg' }
  ]) {
    assert.notEqual(reloaded.open({ ...rakutenBook, ...changes }).src, rakutenBook.fallbackImg);
  }
  assert.deepEqual(reloaded.counts(), { reads: 1, writes: 0 }, 'candidate plans share a single storage read');
  reloaded.setTime(1000 + routeTtl);
  assert.equal(reloaded.open().src, hanmotoDirect, 'reuse expires in the same open page');
  assert.equal(routeHarness(h.storage, 1000 + routeTtl).open().src, hanmotoDirect, 'reuse expires on reload');
  h.setTime(1000 + routeTtl);
  assert.equal(h.open().src, hanmotoDirect, 'learning the hint does not leave an unbounded in-memory route');
}

for (const fail of [img => img.onerror(), img => img.load(50, 71)]) {
  const h = routeHarness(new Map([[routeStorageKey, JSON.stringify([[rakutenBook.isbn, rakutenBook.fallbackImg, 1000]])]]));
  const img = h.open();
  assert.equal(img.src, rakutenBook.fallbackImg);
  fail(img);
  assert.equal(img.src, hanmotoDirect, 'a failed hint falls through to direct');
  img.load(50, 71);
  assert.equal(img.src, hanmotoLegacy, 'known missing direct never retries the same failing Rakuten candidate');
  img.onerror();
  assert.match(img.src, /^data:image\/svg/);
  assert.deepEqual(img.assignments.slice(0, -1), [rakutenBook.fallbackImg, hanmotoDirect, hanmotoLegacy]);
  assert.deepEqual(JSON.parse(h.storage.get(routeStorageKey)), []);
  assert.equal(routeHarness(h.storage).open().src, hanmotoDirect, 'hint invalidation survives reload');
}

{
  const h = routeHarness();
  const transient = h.open();
  transient.onerror();
  assert.equal(transient.src, hanmotoLegacy, 'a network error keeps the original provider first');
  transient.onerror();
  transient.load();
  assert.deepEqual(transient.assignments, [hanmotoDirect, hanmotoLegacy, rakutenBook.fallbackImg]);
  assert.equal(h.counts().writes, 0, 'a success after transient failure cannot create a hint');

  const resolved = h.open();
  assert.equal(resolved.src, rakutenBook.fallbackImg, 'existing same-page resolution still applies');
  resolved.onerror();
  resolved.load(50, 71);
  assert.equal(resolved.src, hanmotoLegacy, 'direct absence cannot requeue a failed resolved URL');
  resolved.load();
  const legacyResolved = h.open();
  assert.equal(legacyResolved.src, hanmotoLegacy);
  legacyResolved.onerror();
  legacyResolved.load(50, 71);
  legacyResolved.onerror();
  assert.match(legacyResolved.src, /^data:image\/svg/);
  assert.deepEqual(legacyResolved.assignments.slice(0, -1), [hanmotoLegacy, hanmotoDirect, rakutenBook.fallbackImg]);
}

{
  const h = routeHarness(new Map([[routeStorageKey, JSON.stringify([[rakutenBook.isbn, rakutenBook.fallbackImg, 1000]])]]));
  const manualUrl = 'https://example.test/manual.jpg';
  assert.equal(h.open({ ...rakutenBook, fallbackImageSource: 'Manual', fallbackImg: manualUrl }).src, manualUrl);
  const sensitive = { ...rakutenBook, isSensitive: true };
  assert.equal(h.open(sensitive).src, h.context.NO_IMAGE_URL);
  h.storage.set('sensitive', '1');
  const revealed = h.open(sensitive);
  assert.equal(revealed.src, hanmotoLegacy);
  revealed.load(50, 71);
  revealed.load();
  h.storage.delete('sensitive');
  h.context.savedSearchSources_ = new WeakMap([[rakutenBook, { status: 'checking', checked: { then() {} } }]]);
  assert.match(h.open().src, /^data:image\/svg/, 'a valid hint cannot bypass saved-index verification');
  assert.deepEqual(h.counts(), { reads: 0, writes: 0 });
  const gas = routeHarness(h.storage);
  gas.context.window.ShumiLibraryPwa.isPwaShell = false;
  assert.equal(gas.open().src, hanmotoLegacy, 'GAS never reads or uses a hint');
  assert.deepEqual(gas.counts(), { reads: 0, writes: 0 });
}

for (const changes of [
  { fallbackImageSource: 'OpenBD' },
  { fallbackImg: 'https://thumbnail.image.rakuten.co.jp.example.test/example.jpg' },
  { isbn: '9784757564511' }
]) {
  const h = routeHarness();
  const book = { ...rakutenBook, ...changes };
  const img = h.open(book);
  img.load(50, 71);
  assert.equal(img.src, book.fallbackImg);
  img.load();
  assert.deepEqual(h.counts(), { reads: 0, writes: 0 }, 'only a validated Rakuten route is stored');
}

{
  const h = routeHarness();
  for (let index = 0; index <= 120; index++) {
    const digits = '978400000' + String(index).padStart(3, '0');
    const sum = [...digits].reduce((total, digit, position) => total + Number(digit) * (position % 2 ? 3 : 1), 0);
    const isbn = digits + (10 - sum % 10) % 10;
    const img = h.open({ ...rakutenBook, isbn });
    img.load(50, 71);
    img.load();
  }
  const entries = JSON.parse(h.storage.get(routeStorageKey));
  assert.equal(entries.length, 120);
  assert(entries[0][0].startsWith('978400000001'), 'the oldest route is evicted');
  assert.equal(h.counts().reads, 1);
}

{
  const h = routeHarness(new Map([[routeStorageKey, '{bad JSON']]));
  assert.equal(h.open().src, hanmotoDirect);
  const blocked = routeHarness();
  const failStorage = () => { throw new Error('Storage disabled'); };
  blocked.context.localStorage = { getItem: failStorage, setItem: failStorage };
  const img = blocked.open();
  assert.equal(img.src, hanmotoDirect);
  img.load(50, 71);
  img.load();
  assert.equal(img.src, rakutenBook.fallbackImg);
  assert.equal(blocked.open().src, rakutenBook.fallbackImg, 'the in-memory hint works with storage disabled');
}

{
  const { context: c, image } = harness();
  const book = { title: '詳細が遅い本', fallbackImg: 'https://example.test/My Book.jpg', fallbackImageSource: 'Manual' };
  const cover = image();
  c.setupBookImageElement_(cover, book);
  c.prepareBookImageHandoff_(cover);
  assert(cover.classes.has('book-image-preview'), 'a pending destination has a cover before the snapshot fades');
  cover.load();
  assert(cover.classes.has('book-image-preview-kept'), 'late cover arrival must not restart the opacity animation');
  const raw = cover.src;
  cover.complete = true;
  cover.getAttribute = name => name === 'src' ? raw : cover[name];
  cover.src = new URL(raw).href;
  const requests = cover.assignments.length;
  c.setupBookImageElement_(cover, { ...book, memo: '新しいデータ' }, { reuseLoaded: true });
  assert.equal(cover.assignments.length, requests, 'same raw URL survives browser URL normalization');
  const changed = { ...book, fallbackImg: 'https://example.test/new.jpg' };
  c.setupBookImageElement_(cover, changed, { reuseLoaded: true });
  assert.equal(cover.src, changed.fallbackImg, 'a changed manual cover is requested');
  assert(cover.classes.has('book-image-preview'));
  cover.load();
  c.setupBookImageElement_(cover, { ...changed, isSensitive: true }, { reuseLoaded: true });
  assert.equal(cover.src, c.NO_IMAGE_URL, 'the sensitive setting still supersedes the displayed cover');
  assert(!cover.classes.has('book-image-preview'));
}

function previewHarness() {
  const h = harness();
  const timers = new Map(), frames = [], observed = new Set();
  let now = 0, id = 0, notify, scroll;
  h.context.Date = { now: () => now };
  Object.assign(h.context.window, {
    addEventListener(name, cb, options) {
      assert.equal(name, 'scroll');
      assert(options.capture && options.passive, 'also observe horizontal shelf scrolling');
      scroll = cb;
    },
    IntersectionObserver: class {
      constructor(cb) { notify = cb; }
      observe(img) { observed.add(img); }
      unobserve(img) { observed.delete(img); }
    },
    requestAnimationFrame(cb) { frames.push(cb); return ++id; },
    setTimeout(cb, delay) { timers.set(++id, { cb, due: now + delay }); return id; },
    clearTimeout(key) { timers.delete(key); }
  });
  return Object.assign(h, {
    observed, scroll: () => scroll(),
    visible(target, shown = true) {
      notify([{ target, isIntersecting: shown, intersectionRatio: Number(shown) }]);
    },
    tick(ms) {
      now += ms;
      for (const [key, timer] of timers) {
        if (timer.due <= now) { timers.delete(key); timer.cb(); }
      }
      frames.splice(0).forEach(cb => cb());
    }
  });
}

const pending = img => img.classes.has('book-image-preview');
const sample = { title: '星の本', isbn: '9784757564510', fallbackImg: 'https://example.test/extra' };
{
  const { context: c, read, image, visible, tick, observed } = previewHarness();
  const img = image();
  let settled = 0;
  c.resetImageLoadStats_([sample]);
  c.setupBookImageElement_(img, sample, { track: true, trackKey: 'slow', onSettled() { settled++; } });
  assert.match(img.src, /^https:\/\/hanmoto/, 'request starts without waiting for visibility');
  visible(img);
  tick(149);
  assert(!pending(img));
  tick(1);
  assert(pending(img) && img.classes.has('book-image-loading'));
  assert.equal(img.assignments.length, 1, 'preview must not replace or restart the real request');
  assert.equal(settled, 0);
  assert.equal(read('IMAGE_LOAD_STATS.settledKeys.size'), 0);
  img.load(50, 71);
  assert(pending(img) && img.src === sample.fallbackImg, 'keep the preview while trying another source');
  img.load();
  assert.equal(settled, 1);
  assert.equal(read('IMAGE_LOAD_STATS.loaded'), 1);
  assert(!pending(img) && !observed.size && !img.style['--book-cover-preview']);
}
{
  const { context: c, image, visible, tick, scroll, observed } = previewHarness();
  const imgs = Array.from({ length: 5 }, () => image());
  for (const img of imgs) c.setupBookImageElement_(img, sample);
  tick(500);
  assert(!imgs.some(pending), 'offscreen images do not draw temporary covers');
  imgs.forEach(img => visible(img));
  scroll(); tick(60); scroll(); tick(95);
  assert(!imgs.some(pending), 'do not decode previews while scrolling');
  visible(imgs[4], false);
  imgs[3].isConnected = false;
  tick(5);
  assert.equal(imgs.filter(pending).length, 2, 'spread visible decodes over frames');
  tick(16);
  assert.equal(imgs.filter(pending).length, 3);
  visible(imgs[0], false);
  assert(!pending(imgs[0]));
  visible(imgs[0]); tick(1);
  assert(pending(imgs[0]), 'an already slow request can resume on reentry');
  const hidden = image();
  c.setupBookImageElement_(hidden, { ...sample, isSensitive: true });
  assert(!observed.has(hidden));
  assert.equal(hidden.src, c.NO_IMAGE_URL);
}
{
  const { context: c, image, visible, tick, observed } = previewHarness();
  const img = image();
  c.setupBookImageElement_(img, sample);
  visible(img); tick(100); img.load(); tick(100);
  assert(!pending(img) && !observed.size, 'fast responses skip the preview');
  c.setupBookImageElement_(img, sample);
  visible(img); tick(151);
  const lateLoad = img.onload, lateError = img.onerror;
  c.setupBookImageElement_(img, { ...sample, title: '月の本', isbn: '9784098501809' });
  visible(img); tick(100);
  lateLoad(); lateError();
  assert(!pending(img) && img.classes.has('book-image-loading'));
  tick(50);
  assert(decodeURIComponent(img.style['--book-cover-preview']).includes('月の本'));
  img.onerror(); img.onerror(); img.load();
  assert(!pending(img) && img.classes.has('book-image-generated-cover'));
  assert(img.classes.has('book-image-preview-kept'), 'permanent fallback should not flash again');
  c.setupBookImageElement_(img, sample);
  visible(img); tick(100); c.cancelBookImageLoad_(img); tick(200);
  assert(!pending(img) && !observed.size, 'closing a reused modal invalidates its timer');
}

{
  const { context: c, image, visible, tick, observed } = previewHarness();
  const callbacks = [];
  const source = { status: 'checking', checked: { then(fn) { callbacks.push(fn); } } };
  c.savedSearchSources_ = new WeakMap([[sample, source]]);
  const inside = image(), outside = image();
  for (const img of [inside, outside]) {
    c.setupBookImageElement_(img, sample);
    img.load();
    visible(img, img === inside);
  }
  tick(400);
  assert(!pending(inside) && !pending(outside));
  source.status = 'same';
  c.savedSearchSources_.delete(sample);
  callbacks.forEach(fn => fn());
  assert.match(inside.src, /^https:\/\/hanmoto/);
  assert(pending(inside), 'keep the already visible saved cover during verification handoff');
  tick(200);
  assert(!pending(outside), 'do not paint saved covers again offscreen');
  visible(outside); tick(16);
  assert(pending(outside));
  inside.load(); outside.load();
  assert.equal(observed.size, 0);
}

for (const outcome of ['same', 'unconfirmed']) {
  const { context: c, read, image } = harness();
  const book = { title: '確認中の本', isbn: '9784757564510' };
  const callbacks = [];
  const source = { status: 'checking', checked: { then(fn) { callbacks.push(fn); } } };
  c.savedSearchSources_ = new WeakMap([[book, source]]);
  c.resetImageLoadStats_([book]);
  const img = image();
  img.isConnected = true;
  c.setupBookImageElement_(img, book, { track: true, trackKey: 'preview' });
  assert.match(img.src, /^data:image\/svg/);
  img.load();
  assert.equal(read('IMAGE_LOAD_STATS.settledKeys.size'), 0, 'temporary cover is not final');
  source.status = outcome;
  if (outcome === 'same') c.savedSearchSources_.delete(book);
  callbacks.forEach(fn => fn());
  if (outcome === 'same') {
    assert.match(img.src, /^https:\/\/hanmoto/);
    img.load();
    assert.equal(read('IMAGE_LOAD_STATS.loaded'), 1);
  } else {
    assert.equal(img.assignments.length, 1);
    assert.equal(read('IMAGE_LOAD_STATS.noImage'), 1);
  }
  assert.equal(read('IMAGE_LOAD_STATS.settledKeys.size'), 1);
}

{
  const { context: c } = harness();
  const book = { title: '日本語の本', author: '木皿 泉', volume: 3, isbn: '9784757564510',
    fallbackImg: 'https://example.test/fallback.jpg', fallbackImageSource: 'Manual' };
  const manual = c.buildBookImageCandidates_(book);
  assert.equal(manual[0].label, 'Manual');
  assert.equal(manual[1].label, 'Hanmoto600');
  assert.equal(manual[2].detail, 'GeneratedCover');
  const automatic = c.buildBookImageCandidates_({ ...book, fallbackImageSource: 'RakutenBooks' });
  assert.equal(automatic[0].label, 'Hanmoto600');
  assert.equal(automatic[1].label, 'Fallback');
  assert.equal(automatic[2].label, 'NO_IMAGE');
  const noIsbn = c.buildBookImageCandidates_({ title: '書誌のみ', img: c.NO_IMAGE_URL });
  assert.equal(noIsbn[0].detail, 'GeneratedCover', 'legacy placeholder is not a real candidate');
  const hidden = c.buildBookImageCandidates_({ ...book, isSensitive: true });
  assert.equal(hidden.length, 1);
  assert.equal(hidden[0].detail, 'SensitiveHidden');
}

{
  const { context: c } = harness();
  const unsafe = '</text><script>alert("x")</script>&\' <image href="https://evil.test"/>';
  const markup = svg(c.buildGeneratedBookCoverUrl_({ title: unsafe, author: unsafe + '\ud800\u0000' }));
  assert(!markup.includes('<script>'));
  assert(!markup.includes('<image '));
  assert(markup.includes('&lt;'));
  assert(markup.includes('&amp;'));
  assert(markup.includes('&quot;'));
  assert(!/[\ud800\u0000]/.test(markup));
  const long = svg(c.buildGeneratedBookCoverUrl_({ title: '長い書名の日本語と ABCDE '.repeat(50), author: '多数の人名 '.repeat(40) }));
  assert(long.includes('…'));
  assert.equal((long.match(/<tspan /g) || []).length, 11, 'title and author have finite separate line budgets');
  const people = svg(c.buildGeneratedBookCoverUrl_({ title: '複数の人', author: '木皿 泉 / 山田 あかね', contributors: ['改変されない名前'] }));
  assert(people.includes('木皿 泉'));
  assert(people.includes('山田 あかね'));
  assert(!people.includes('改変されない名前'), 'original author remains authoritative');
  const onlyPeople = svg(c.buildGeneratedBookCoverUrl_({ title: '著者配列', contributors: ['木皿 泉', '山田 あかね'] }));
  assert(onlyPeople.includes('木皿 泉'));
  assert(onlyPeople.includes('山田 あかね'));
  assert(svg(c.buildGeneratedBookCoverUrl_({})).includes('書名未登録'));
  for (const volume of [undefined, null, 0, -1, '不明', 1.5]) {
    assert.equal(c.getGeneratedCoverVolumeLabel_({ volume }, '作品'), '');
  }
  assert.equal(c.getGeneratedCoverVolumeLabel_({ volume: 3 }, '作品'), '3巻');
  for (const title of ['作品 第3巻', '第３巻: 続きの話', '作品 3', '作品 (3)', '作品 Vol.3: 続き', '作品 (3) 続きの話', '作品 03 特装版']) {
    assert.equal(c.getGeneratedCoverVolumeLabel_({ volume: 3 }, title), '', title);
  }
  assert.equal(c.getGeneratedCoverVolumeLabel_({ volume: 1 }, '1984'), '1巻');
  for (const title of ['No.6 #1', '作品 Volume01', '作品〈1〉', '作品×01', '作品 1(旅立ちの聖職者)', '作品 ＃１']) {
    assert.equal(c.getGeneratedCoverVolumeLabel_({ volume: 1 }, title), '', title);
    assert(!svg(c.buildGeneratedBookCoverUrl_({ title, volume: 1 })).includes('>1巻<'), title);
  }
}

{
  const { context: c, read, image } = harness();
  const book = { title: '候補のある本', author: '著者', isbn: '9784757564510',
    fallbackImg: 'https://example.test/real.jpg', fallbackImageSource: 'RakutenBooks' };
  c.resetImageLoadStats_([book]);
  const img = image();
  let settled = 0;
  c.setupBookImageElement_(img, book, { track: true, trackKey: 'real', onSettled() { settled += 1; } });
  const primary = img.src;
  assert.equal(img.assignments.length, 1, 'the real candidate owns the image request');
  assert(!img.classes.has('book-image-generated-cover'));
  img.load(50, 71);
  assert.equal(img.src, book.fallbackImg, 'small server dummy continues to fallback');
  img.load(400, 600);
  assert.equal(settled, 1);
  assert.equal(read('IMAGE_LOAD_STATS.loaded'), 1);
  const detail = image();
  c.setupBookImageElement_(detail, book);
  assert.equal(detail.src, book.fallbackImg, 'known good image is reused across surfaces');
  detail.onerror();
  assert.equal(detail.src, primary, 'failure evicts the known good cache');
  const retry = image();
  c.setupBookImageElement_(retry, book);
  assert.equal(retry.src, primary);
  retry.onerror();
  retry.onerror();
  assert(retry.src.startsWith('data:image/svg+xml'));
  retry.load();
  const reopen = image();
  c.setupBookImageElement_(reopen, book);
  assert.equal(reopen.src, primary, 'generated cover never suppresses later real-image recovery');
}

{
  const { context: c, read, image } = harness();
  const book = { title: '画像なし', author: '著者' };
  c.resetImageLoadStats_([book]);
  const img = image();
  let settled = 0;
  c.setupBookImageElement_(img, book, { track: true, trackKey: 'missing', onSettled() { settled += 1; } });
  assert(img.src.startsWith('data:image/svg+xml'));
  assert(img.classes.has('book-image-generated-cover'));
  img.load();
  assert.equal(read('IMAGE_LOAD_STATS.noImage'), 1, 'generated covers still mean no real cover in diagnostics');
  assert.equal(read('IMAGE_LOAD_STATS.loaded'), 0);
  assert.equal(settled, 1);
  const failed = image();
  let failuresSettled = 0;
  c.setupBookImageElement_(failed, book, { onSettled() { failuresSettled += 1; } });
  failed.onerror();
  assert.equal(failed.src, c.NO_IMAGE_URL);
  assert(!failed.classes.has('book-image-generated-cover'));
  failed.onerror(); failed.onerror(); failed.onload();
  assert.equal(failed.assignments.length, 2, 'generated and legacy failures cannot loop');
  assert.equal(failuresSettled, 1);
  c.buildGeneratedBookCoverUrl_ = () => c.NO_IMAGE_URL;
  const generatorFailure = image();
  c.setupBookImageElement_(generatorFailure, book);
  assert.equal(generatorFailure.src, c.NO_IMAGE_URL);
  assert.equal(c.buildBookImageCandidates_(book).length, 1);
}

console.log('Fallback cover checks passed.');
