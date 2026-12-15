const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const shim = read('docs/assets/js/gas-run-shim.js');

// Synthetic orders exercise the three named series without copying private catalog data.
const seriesFixtures = [
  ['fixture-zaregoto', '戯言シリーズ', ['クビキリサイクル', 'サイコロジカル 下', 'サイコロジカル 上', 'ヒトクイマジカル']],
  ['fixture-harry', 'ハリー・ポッター', ['賢者の石', '秘密の部屋', 'アズカバンの囚人', '炎のゴブレット']],
  ['fixture-shoshimin', '小市民シリーズ', ['春期限定いちごタルト事件', '夏期限定トロピカルパフェ事件', '秋期限定栗きんとん事件 上', '秋期限定栗きんとん事件 下']]
];
function payload() {
  return {
    version: 7, revision: 'revision-one', columns: [], metadata: {},
    records: seriesFixtures.flatMap(([key, seriesTitle, titles], group) => titles.map((title, index) => {
      const row = group * 4 + index;
      return [row, '00000000-0000-4000-8000-' + String(row).padStart(12, '0'), title,
        index === 2 ? '原作者 | 訳者A' : '原作者 | 訳者B', '', '', '', '', '', '', '', '', key, 4,
        seriesTitle, false, index + 1, 4, '', '', false, title, '', '原作者', title + ' 原作者', '', 0,
        [], [], [], [], ['小説'], [null, 1.5, 0, -2][index]].map((value, column) =>
          column === 23 ? (index === 2 ? '原作者|訳者a' : '原作者|訳者b')
            : column === 24 ? title + ' 原作者 ' + (index === 2 ? '訳者a' : '訳者b') : value);
    }))
  };
}

function harness() {
  let now = 0, nextTimer = 1;
  const timers = new Map(), requests = [], activeScripts = new Set(), nodes = new Map();
  const perf = [], notifications = [];
  const classes = () => {
    const names = new Set();
    return { add: (...items) => items.forEach(item => names.add(item)), remove: (...items) => items.forEach(item => names.delete(item)),
      contains: item => names.has(item), toggle: item => names.has(item) ? names.delete(item) : names.add(item) };
  };
  const node = () => ({ style: { setProperty() {}, removeProperty() {} }, classList: classes(), children: [],
    setAttribute() {}, removeAttribute() {}, focus() {}, contains: () => false, querySelector: () => null, querySelectorAll: () => [],
    appendChild(child) { this.children.push(child); } });
  const window = {
    location: { search: '' }, scrollY: 0, addEventListener() {}, scrollTo() {},
    localStorage: { getItem: () => null, setItem() {} },
    setTimeout(fn, ms) { const id = nextTimer++; timers.set(id, { fn, due: now + ms, ms }); return id; },
    clearTimeout(id) { timers.delete(id); }, requestAnimationFrame(fn) { return this.setTimeout(fn, 16); },
    performance: { now: () => now },
    ShumiLibraryPwa: {
      perfStart(name, meta) { const item = { name, meta, ended: false }; perf.push(item); return item; },
      perfEnd(token, meta) { if (token) { assert(!token.ended, 'performance request settles once'); token.ended = true; token.result = meta; } },
      recordPerf() {}, handleApiFailure(error) { notifications.push({ code: error.code }); },
      clearApiFailure() { notifications.push({ success: true }); }
    }
  };
  const document = {
    body: node(), documentElement: node(), addEventListener() {}, removeEventListener() {}, dispatchEvent() {},
    querySelector: () => null, querySelectorAll: () => [],
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    createElement: node,
    head: { appendChild(script) {
      activeScripts.add(script);
      script.parentNode = { removeChild() { activeScripts.delete(script); script.parentNode = null; } };
      requests.push({ script, params: new URL(script.src).searchParams });
    } }
  };
  const frameFixture = require('./frame-test-fixture').installFrameFixture(window, document);
  const c = vm.createContext({ window, document, navigator: { onLine: true }, console: { log() {}, warn() {} },
    URLSearchParams, CustomEvent: function(type, detail) { this.type = type; this.detail = detail; },
    btoa: text => Buffer.from(text, 'binary').toString('base64'), setTimeout: window.setTimeout, clearTimeout: window.clearTimeout });
  // Expose state setup only in the test VM; requests use the complete generated shim.
  vm.runInContext(shim.replace(/\}\)\(\);\s*$/, `
    window.seriesFixture = {
      activate: activateLocalIndex_, setFreshness: value => { localIndexFreshnessState = value; },
      search: searchLocalSimple_
    };
  })();`), c);
  c.google = window.google;
  ['state', 'images', 'search', 'render', 'shelf', 'modal'].forEach(name => vm.runInContext(require('./client-sources').readClientScript('script.' + name + '.js.html')
    .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, ''), c));
  ['prioritizeBookDetailPrefetch_', 'clearPopupTouchHandlers_', 'focusPopupIfNeeded_',
    'setShelfPopupPerformanceMode_', 'resumeBookDetailPrefetchQueue_'].forEach(name => { c[name] = () => {}; });
  c.escapeHtml = value => String(value || '').replace(/</g, '&lt;');
  const eval_ = expression => vm.runInContext(expression, c);
  c.syncBookDetailCacheRevision_('revision-one');
  function advance(ms) {
    const target = now + ms;
    for (;;) {
      const next = Array.from(timers.entries()).filter(([, timer]) => timer.due <= target)
        .sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
      if (!next) break;
      now = next[1].due; timers.delete(next[0]); next[1].fn();
    }
    now = target;
  }
  function reply(request, data, error) {
    const callback = request.params.get('callback').split('.').reduce((value, key) => value[key], window);
    callback(error ? { ok: false, error: { code: 'TEST_FAILURE', message: error } } : { ok: true, data });
  }
  function call(key = seriesFixtures[0][0], count = 4) {
    const outcomes = [];
    c.fetchSeriesBooks_(key, count, books => outcomes.push({ books: plain(books) }), error => outcomes.push({ code: error.code }));
    return outcomes;
  }
  return { c, window, document, nodes, timers, requests, activeScripts, eval_, advance, reply, call, perf, notifications, frameFixture,
    activate(data = payload(), fresh = true) { window.seriesFixture.activate(data, fresh); } };
}
const booksFor = (h, key = seriesFixtures[0][0]) => plain(h.window.ShumiLibraryLocalIndex.getCompleteSeriesBooks(key, 'revision-one'));

// Exercise the real local-index shim and the per-book cache with the same
// synthetic series. The first revision predates tags (existing installations).
function checkBookDetailReuse() {
  const { createHash } = require('node:crypto');
  const h = harness();
  const { c } = h;
  const v1 = payload();
  const id = v1.records[0][1];
  const book = { bookId: id, rowIndex: 0 };
  const detail = {
    ...book, title: '旧題', seriesCount: 4, shelf: 'old', location: 'old',
    price: '¥100', memo: '確認済み', summary: 'あらすじ 📚\n前編 ',
    links: { googleUrl: 'obsolete' }, detailLoaded: true
  };
  const tags = (data, patch = {}) => data.records.map(row => {
    const d = { ...detail, ...patch };
    return createHash('sha256').update(JSON.stringify([1, row[1], d.price, d.memo, d.summary]))
      .digest('base64url').slice(0, 16);
  }).join('');
  const activate = (client, next) => {
    client.activate(next);
    client.c.syncBookDetailCacheRevision_(next.revision);
  };
  const next = payload();
  next.revision = 'revision-two';
  next.records.reverse();
  next.records.forEach((r, i) => { r[0] = i; });
  const target = next.records.at(-1);
  target[2] = '改題'; target[5] = 'new'; target[6] = ''; target[13] = 5;
  target[14] = '改題シリーズ'; target[17] = 5; target[20] = true;
  next.detailTagsV1 = tags(next);
  h.activate(v1);
  c.rememberBookDetail_(book, detail);
  const oldEntry = Object.values(c.readPersistentBookDetailCache_().items)[0];
  const savedAt = oldEntry.savedAt;
  h.eval_('Date.now = () => ' + (savedAt + 86400000));
  activate(h, next); // a queued disk write must not roll this back
  h.advance(300);
  const hit = c.getCachedBookDetail_(book);
  assert.equal(hit.summary, detail.summary);
  assert.equal(hit.price, detail.price);
  assert.equal(hit.memo, detail.memo);
  assert.equal(hit.title, target[2]);
  assert.equal(hit.location, '');
  assert.equal(hit.shelf, target[5]);
  assert.equal(hit.rowIndex, target[0]);
  assert.equal(hit.seriesCount, 5);
  assert.equal(hit.ownedMaxVolume, 5);
  assert.equal(hit.isSensitive, true);
  assert.equal(hit.links, null);
  assert.match(c.getBookSearchLinks_(hit).googleUrl, new RegExp(encodeURIComponent(target[14])));
  const oldResult = { ...detail, seriesCountRevision: v1.revision, img: 'stale' };
  c.hydratePopupBookFromLocalIndex_(oldResult);
  assert.equal(oldResult.detailLoaded, false);
  assert.equal(oldResult.summary, '');
  assert.equal(oldResult.img, '');
  c.fetchPopupContextBookDetails_(oldResult, 0, [oldResult], null, { mode: 'currentOnly' });
  assert.equal(oldResult.summary, detail.summary);
  assert.equal(oldResult.title, target[2]);
  assert.equal(oldResult.detailSavedAt, savedAt);
  assert.equal(h.requests.length, 0);
  c.rememberBookDetail_(book, { ...detail, summary: '異なる応答' });
  assert.equal(c.getCachedBookDetail_(book).summary, detail.summary, 'mismatched reply cannot poison the cache');
  activate(h, { ...next, revision: 'revision-three' });
  assert.equal(Object.values(c.readPersistentBookDetailCache_().items)[0].savedAt, savedAt);
  assert.ok(c.getCachedBookDetail_(book));
  c.hydratePopupBookFromLocalIndex_(oldResult);
  c.fetchPopupContextBookDetails_(oldResult, 0, [oldResult], null, { mode: 'currentOnly' });
  assert.equal(oldResult.seriesCountRevision, 'revision-three');
  assert.equal(oldResult.detailSavedAt, savedAt);
  assert.equal(oldResult.detailLoaded, true);
  assert.equal(oldResult.summary, detail.summary);
  h.eval_('Date.now = () => ' + (savedAt + 7 * 86400000 + 1));
  assert.equal(c.getCachedBookDetail_(book), null, 'no TTL extension from reads, promotion, or memory');
  c.hydratePopupBookFromLocalIndex_(oldResult);
  assert.equal(oldResult.summary, '');
  assert.equal(oldResult.detailLoaded, false, 'a long-lived list must not bypass expiry on reopen');
  c.fetchPopupContextBookDetails_(oldResult, 0, [oldResult], null, { mode: 'currentOnly' });
  assert.equal(h.requests.length, 1);
  const removed = { ...next, records: next.records.slice(0, -1), revision: 'removed' };
  removed.detailTagsV1 = tags(removed);
  activate(h, removed);
  c.hydratePopupBookFromLocalIndex_(oldResult);
  assert.equal(oldResult.summary, '');
  assert.notEqual(oldResult.seriesCountRevision, removed.revision);

  for (const test of ['price', 'memo', 'summary', 'missing', 'length', 'malformed', 'duplicate', 'deleted',
    'legacy-row', 'future', 'bad-revision', 'wrong-key', 'invalid-id']) {
    const client = harness();
    client.activate(v1);
    const source = test === 'invalid-id' ? { ...detail, bookId: 'invalid' } : detail;
    const key = test === 'legacy-row' ? { rowIndex: 0 } : source;
    client.c.rememberBookDetail_(key, source);
    const old = client.c.readPersistentBookDetailCache_();
    if (test === 'future') Object.values(old.items)[0].savedAt += 86400000;
    if (test === 'bad-revision') old.datasetRevision = '\ud800';
    if (test === 'wrong-key') old.items = { unrelated: Object.values(old.items)[0] };
    const edited = structuredClone(test === 'deleted' ? removed : next);
    if (['price', 'memo', 'summary'].includes(test)) edited.detailTagsV1 = tags(edited, { [test]: '' });
    if (test === 'missing') delete edited.detailTagsV1;
    if (test === 'length') edited.detailTagsV1 = edited.detailTagsV1.slice(1);
    if (test === 'malformed') edited.detailTagsV1 = edited.detailTagsV1.slice(0, -1) + '+';
    if (test === 'duplicate') { edited.records[0][1] = id; edited.detailTagsV1 = tags(edited); }
    if (test === 'invalid-id') { edited.records.at(-1)[1] = source.bookId; edited.detailTagsV1 = tags(edited); }
    activate(client, edited);
    assert.equal(client.c.getCachedBookDetail_(book), null, test);
    assert.equal(Object.keys(client.c.readPersistentBookDetailCache_().items).length, 0, test);
    assert.equal(client.window.ShumiLibraryLocalIndex.getRecordCount(), edited.records.length);
    if (test === 'duplicate') {
      const selected = { ...detail, seriesCountRevision: v1.revision };
      assert.equal(client.window.ShumiLibraryLocalIndex.getBookById(id), null);
      client.c.hydratePopupBookFromLocalIndex_(selected);
      assert.equal(selected.title, detail.title);
      assert.equal(selected.summary, '');
      assert.equal(selected.seriesCountRevision, v1.revision);
      assert.equal(client.window.ShumiLibraryLocalIndex.matchBookDetail(edited.revision, detail), false);
    }
  }

  const early = harness();
  early.c.rememberBookDetail_(book, detail);
  early.c.flushPersistentBookDetailSave_();
  early.eval_('currentDatasetRevision = ""');
  const other = { bookId: next.records[0][1] };
  early.c.rememberBookDetail_(other, { ...detail, ...other });
  early.advance(300);
  assert.equal(early.c.readPersistentBookDetailCache_().datasetRevision, v1.revision);
  assert.equal(Object.keys(early.c.readPersistentBookDetailCache_().items).length, 1);
  activate(early, next);
  assert.equal(early.c.getCachedBookDetail_(book).summary, detail.summary);
  assert.equal(early.c.getCachedBookDetail_(other), null);
  const openedBeforeIndex = { ...detail, seriesCountRevision: '', isSensitive: false };
  early.c.hydratePopupBookFromLocalIndex_(openedBeforeIndex);
  assert.equal(openedBeforeIndex.isSensitive, true);
  assert.equal(openedBeforeIndex.detailLoaded, false);
  assert.equal(openedBeforeIndex.summary, '');

  // A slow cold start can deliver the lightweight initial response before
  // the index. Its revision must neither expose nor erase the old disk copy.
  const late = harness();
  const { c: client } = late;
  ['populateAdvancedOptions', 'renderQuickBrowseRail_', 'syncSearchStatusPreviewFromForm_']
    .forEach(name => { client[name] = () => {}; });
  client.rememberBookDetail_(book, detail);
  client.flushPersistentBookDetailSave_();
  late.eval_('currentDatasetRevision = ""');
  client.applyInitialSearchData_({ datasetRevision: next.revision, suggest: {} });
  assert.equal(late.eval_('currentDatasetRevision'), next.revision);
  assert.equal(client.getCachedBookDetail_(book), null);
  assert.equal(client.readPersistentBookDetailCache_().datasetRevision, v1.revision);
  const pendingGeneration = late.eval_('bookDetailRequestGeneration');
  client.rememberBookDetail_(other, { ...detail, ...other });
  const mismatch = { bookId: next.records[1][1] };
  client.rememberBookDetail_(mismatch, { ...detail, ...mismatch, price: '未確認' });
  late.advance(300);
  assert.equal(client.readPersistentBookDetailCache_().datasetRevision, v1.revision);
  assert.equal(Object.keys(client.readPersistentBookDetailCache_().items).length, 1);
  late.activate(next);
  assert.equal(client.syncSearchDataFromLocalIndex_(), true);
  assert.equal(late.eval_('bookDetailRequestGeneration'), pendingGeneration);
  assert.equal(client.readPersistentBookDetailCache_().datasetRevision, next.revision);
  assert.equal(Object.keys(client.readPersistentBookDetailCache_().items).length, 2);
  late.eval_('bookDetailCache.clear()');
  assert.equal(client.getCachedBookDetail_(book).summary, detail.summary);
  assert.equal(client.getCachedBookDetail_(other).summary, detail.summary);
  assert.equal(client.getCachedBookDetail_(mismatch), null);

  const race = harness();
  activate(race, next);
  const visible = race.window.ShumiLibraryLocalIndex.getBookById(id);
  let checks = 0;
  race.window.ShumiLibraryLocalIndex.checkForUpdates = () => { checks++; return Promise.resolve(false); };
  const wrong = { ...detail, memo: '未確認', isSensitive: false };
  for (const prefetch of [true, false]) {
    race.c.rememberBookDetail_(visible, wrong);
    race.c.handleDeferredBookDetailResult_(visible, 0, [visible], null, { prefetch }, wrong);
    assert.equal(race.c.getCachedBookDetail_(visible), null);
    assert.equal(visible.detailLoaded, false);
    assert.equal(visible.isSensitive, true);
    assert.equal(visible.shelf, 'new');
    assert.ok(!visible.memo);
  }
  assert.equal(checks, 1, 'only a foreground mismatch needs an index check');
  race.c.rememberBookDetail_(visible, detail);
  race.c.handleDeferredBookDetailResult_(visible, 0, [visible], null, {}, detail);
  assert.equal(visible.summary, detail.summary);
  assert.equal(visible.isSensitive, true);
  assert.equal(visible.shelf, 'new');
  assert.equal(visible.title, '改題');

  const limited = harness();
  limited.activate(v1);
  const many = { ...next, records: [] };
  for (let i = 0; i < 241; i++) {
    const uuid = '10000000-0000-4000-8000-' + String(i).padStart(12, '0');
    many.records.push([i, uuid, ...target.slice(2)]);
    limited.eval_('Date.now = () => ' + (savedAt + i));
    limited.c.rememberBookDetail_({ bookId: uuid }, { ...detail, bookId: uuid });
  }
  assert.equal(limited.eval_('bookDetailCache.size'), 96);
  many.detailTagsV1 = tags(many);
  activate(limited, many); // limit pending entries before a scheduled flush, too
  assert.equal(Object.keys(limited.c.readPersistentBookDetailCache_().items).length, 240);
  assert.equal(limited.c.getCachedBookDetail_({ bookId: many.records[0][1] }), null);
  assert.equal(limited.c.getCachedBookDetail_({ bookId: many.records[1][1] }).summary, detail.summary);
  const sameRevision = { ...many, detailTagsV1: tags(many, { price: '訂正' }) };
  activate(limited, sameRevision);
  assert.equal(limited.c.getCachedBookDetail_({ bookId: many.records[1][1] }), null);
}
checkBookDetailReuse();

// Local title/contributor-filtered matches still open all owned books in catalog order.
for (const [key, , titles] of seriesFixtures) {
  const h = harness(); h.activate();
  const titleMatches = h.window.seriesFixture.search(titles[2]);
  const authorMatches = h.window.seriesFixture.search('訳者A').filter(book => book.seriesKeyAuto === key);
  assert.equal(titleMatches.length, 1); assert.equal(authorMatches.length, 1);
  for (const matched of [titleMatches, authorMatches]) {
    const group = h.c.buildSearchResultPresentation_(matched).entries[0];
    assert.equal(group.matchCount, 1); assert.equal(group.ownedCount, 4);
    const result = h.call(group.key, group.ownedCount); h.advance(0);
    assert.equal(result.length, 1); assert.equal(result[0].books.length, 4);
    assert.equal(h.requests.length, 0, 'complete latest local series skips network');
    const sorted = plain(h.c.sortSeriesBooksForDisplay_(result[0].books));
    assert.deepEqual(sorted.map(book => book.title), [titles[3], titles[2], titles[1], titles[0]], 'UUID metadata preserves negative, zero, fractional and missing manual orders');
    assert(result[0].books.every(book => book.detailLoaded === false && !('summary' in book) && !('price' in book) && !('memo' in book)), 'local list continues the existing lazy detail path');
    assert(result[0].books.some(book => book.contributors.includes('訳者A')), 'pipe contributor metadata remains split');
    result[0].books[0].title = 'Caller edit';
  }
  assert.equal(booksFor(h, key)[0].title, titles[0], 'caller mutations never corrupt the index/cache');
}

// Both lists should return to the last detail, even if it changed by swipe
// and the books have since been sorted, cloned or loaded again after an error.
for (const entry of ['search', 'detail']) {
  const h = harness(); h.activate();
  const items = booksFor(h), sourceBook = items[0], lastBook = { ...items[2] };
  const group = { key: sourceBook.seriesKeyAuto, books: [sourceBook], ownedCount: items.length };
  const series = { sourceBook, items, returnContext: { index: 7, data: [sourceBook] } };
  if (entry === 'search') Object.assign(series, { kind: 'search-result', group });
  const direct = h.c.buildPopupActionsHtml(lastBook, null);
  const fromSeries = h.c.buildPopupActionsHtml(lastBook, series);
  assert.match(direct, /このシリーズを見る（4冊）/);
  assert.doesNotMatch(direct, /シリーズ一覧へ戻る/);
  assert.match(fromSeries, /シリーズ一覧へ戻る/);
  assert.doesNotMatch(fromSeries, /このシリーズを見る/);
  assert.match(fromSeries, /Googleで新刊検索/);

  const info = h.document.getElementById('image-popup-info');
  const create = h.document.createElement;
  let focused, centered, buttons, opened;
  const button = () => Object.assign(create(), {
    isConnected: true,
    setAttribute(name, value) { this[name] = value; },
    focus(options) { assert(options.preventScroll); focused = this; },
    scrollIntoView(options) { assert.equal(options.inline, 'center'); assert.equal(options.block, 'center'); centered = this; }
  });
  h.document.createElement = tag => tag === 'button' ? button() : create(tag);
  h.document.createDocumentFragment = create;
  info.querySelector = selector => selector === '.search-result-series-list' ? {
    appendChild(fragment) { this.children = buttons = fragment.children; }
  } : null;
  info.querySelectorAll = selector => selector === '.series-list-item'
    ? (buttons = items.map((_, idx) => Object.assign(button(), {
      getAttribute(name) { return name === 'data-series-index' ? String(idx) : null; }
    }))) : [];
  h.c.setupBookImageElement_ = () => {};
  h.c.showPopup = (...args) => { opened = args; };
  h.window.seriesFixture.setFreshness('failed');
  h.c.setPopupModalOpen_(true);
  h.c.attachPopupActionHandlers(lastBook, series);
  h.nodes.get('popup-series-back-btn').onclick({ stopPropagation() {} });
  if (entry === 'search') {
    h.reply(h.requests[0], null, 'retry');
    h.nodes.get('series-panel-retry').onclick();
    h.reply(h.requests[1], items);
    assert.equal(buttons.filter(b => b['aria-current'] === 'true' && b.classList.contains('is-current')).length, 1);
    assert.equal(buttons[1]['aria-current'], 'true');
    assert.equal(buttons[1].title, lastBook.title);
  } else {
    assert.match(info.innerHTML, /series-list-item is-current" aria-current="true" data-series-index="1"/);
  }
  h.advance(16);
  assert.equal(focused, buttons[1]);
  assert.equal(centered, buttons[1]);
  buttons[1].onclick({ stopPropagation() {} });
  assert.equal(opened[0].title, lastBook.title);
  assert.equal(opened[4].liftSource, buttons[1], entry + ' lifts from the selected volume');
  if (entry === 'detail') {
    h.nodes.get('series-panel-back-detail').onclick({ stopPropagation() {} });
    assert.equal(opened[0], sourceBook, 'the original entry point is preserved separately');
    assert.equal(opened[1], series.returnContext.index);
    assert.equal(opened[4], undefined, 'returning to the parent detail does not trigger a second lift');
  }
  focused = centered = null;
  h.c.returnToPopupSeriesPanel_(lastBook, series);
  h.c.setPopupModalOpen_(false);
  h.advance(16);
  assert.equal(focused, null, 'closing before the animation frame cancels focus');
  assert.equal(centered, null, 'closing before the animation frame cancels scrolling');
}

const fallbackCases = [
  ['unready', h => {}],
  ['loaded but unchecked', h => h.activate(payload(), false)],
  ['checking', h => { h.activate(); h.window.seriesFixture.setFreshness('checking'); }],
  ['failed freshness', h => { h.activate(); h.window.seriesFixture.setFreshness('failed'); }],
  ['stale revision', h => { const p = payload(); p.revision = 'old'; h.activate(p); }],
  ['truncated series', h => { const p = payload(); p.records.splice(0, 1); h.activate(p); }],
  ['conflicting counts', h => { const p = payload(); p.records[0][13] = 3; h.activate(p); }],
  ['duplicate UUID', h => { const p = payload(); p.records[1][1] = p.records[0][1]; h.activate(p); }],
  ['duplicate row', h => { const p = payload(); p.records[1][0] = p.records[0][0]; h.activate(p); }],
  ['missing title', h => { const p = payload(); p.records[0][2] = ''; h.activate(p); }]
];
for (const [name, setup] of fallbackCases) {
  const h = harness(); setup(h); h.call();
  assert.equal(h.requests.length, 1, name + ' uses remote rather than partial/stale local results');
  assert.equal(h.requests[0].params.get('api'), 'series');
}
{
  const h = harness(); h.activate(); h.call(seriesFixtures[0][0], 5);
  assert.equal(h.requests.length, 1, 'search count inconsistent with local metadata falls back');
  const old = payload(); old.version = 6;
  assert.throws(() => h.activate(old), /形式が未対応/);
}

// A locally cached list cannot bypass a later failed/checking freshness state.
for (const state of ['checking', 'failed', 'offline']) {
  const h = harness(); h.activate(); h.call(); h.advance(0);
  h.window.seriesFixture.setFreshness(state); h.call();
  assert.equal(h.requests.length, 1, 'local cache rechecks ' + state + ' freshness');
}

// Shared remote requests survive rebuilt groups, while failures/incomplete data retry.
{
  const h = harness(); h.activate(); const books = booksFor(h); h.window.seriesFixture.setFreshness('failed');
  const first = h.call(), second = h.call();
  assert.equal(h.requests.length, 1, 'same revision/key joins in-flight request');
  h.reply(h.requests[0], null, '通信の検証エラー');
  assert.deepEqual(first, [{ code: 'API_ERROR' }]); assert.deepEqual(second, first);
  const partial = h.call(); h.reply(h.requests[1], books.slice(0, 1));
  assert.deepEqual(partial, [{ code: 'SERIES_BOOKS_INCOMPLETE' }]);
  const retry = h.call(); h.reply(h.requests[2], books);
  assert.equal(retry[0].books.length, 4);
  const rebuilt = h.call(); assert.equal(rebuilt[0].books.length, 4);
  assert.equal(h.requests.length, 3, 'failed calls are retryable and successful remote cache is shared');
  assert.equal(h.notifications.length, 0, 'transport/cache cannot change banners without an active panel');
  assert.equal(h.activeScripts.size, 0); assert.equal(Object.keys(h.window.__shumiLibraryJsonpCallbacks_).length, 0);
}

// Revision changes cancel every waiter/transport; late old replies cannot fill a new cache.
{
  const h = harness(); h.activate(); const books = booksFor(h); h.window.seriesFixture.setFreshness('failed');
  const first = h.call(), second = h.call(); const oldRequest = h.requests[0];
  h.c.syncBookDetailCacheRevision_('revision-two');
  assert.deepEqual(first, [{ code: 'SERIES_BOOKS_STALE' }]); assert.deepEqual(second, first);
  assert.equal(h.activeScripts.size, 0); assert.equal(h.timers.size, 0);
  const next = h.call(); h.reply(oldRequest, books); h.reply(oldRequest, null, 'late error');
  assert.equal(next.length, 0);
  h.reply(h.requests[1], books.map(book => ({ ...book, seriesOrder: 99 })));
  assert(next[0].books.every(book => book.seriesOrder === 99));
  const cached = h.call(); assert(cached[0].books.every(book => book.seriesOrder === 99));
  assert.equal(h.requests.length, 2); assert(h.perf.every(token => token.ended), 'cancelled timing tokens finish');
}

// One 25-second series deadline settles exactly once and frees scripts, timers, registry.
{
  const h = harness(); const result = h.call(); const request = h.requests[0], lateError = request.script.onerror;
  assert.deepEqual(Array.from(h.timers.values()).map(timer => timer.ms), [25000]);
  h.advance(24999); assert.equal(result.length, 0);
  h.advance(1); assert.deepEqual(result, [{ code: 'TIMEOUT' }]);
  assert.equal(h.activeScripts.size, 0); assert.equal(h.timers.size, 0);
  assert.equal(Object.keys(h.window.__shumiLibraryJsonpCallbacks_).length, 0);
  h.reply(request, []); lateError(); h.advance(60000);
  assert.equal(result.length, 1, 'late JSONP success/error is harmless and never re-settles');
  assert.equal(h.notifications.length, 0, 'background timeout/late response cannot change a banner');
  h.call(); assert.equal(h.requests.length, 2, 'timeout permits a real retry');
}

// Counts from an old open panel cannot reject a complete smaller new revision.
for (const entry of ['search', 'detail']) {
  const h = harness(); h.activate(); const books = booksFor(h); h.window.seriesFixture.setFreshness('failed');
  const rendered = [];
  h.c.renderSearchResultSeriesPanel_ = (_, result) => rendered.push(plain(result));
  h.c.showSeriesPanel = (_, result) => rendered.push(plain(result));
  const source = books[0];
  const group = { key: source.seriesKeyAuto, books: [source], ownedCount: 4, seriesCountRevision: 'revision-one' };
  if (entry === 'search') h.c.showSearchResultSeriesPanel_(group); else h.c.openSeriesPanel(source);
  const newer = payload(); newer.revision = 'revision-two'; newer.records.splice(0, 1);
  newer.records.forEach(record => { if (record[12] === source.seriesKeyAuto) record[13] = 3; });
  h.activate(newer); h.c.syncBookDetailCacheRevision_('revision-two'); h.advance(0);
  assert.equal(rendered.length, 1); assert.equal(rendered[0].length, 3, entry + ' accepts authoritative smaller series after deletion');
  assert.equal(h.requests.length, 1, 'new complete revision remains local');
  h.reply(h.requests[0], books); assert.equal(rendered.length, 1, 'late larger old revision remains ignored');
}

// Freshness can change between local scheduling and execution; its fallback is cancellable.
{
  const h = harness(); h.activate(); const result = h.call();
  h.window.seriesFixture.setFreshness('failed'); h.advance(0);
  assert.equal(h.requests.length, 1, 'queued local query rechecks freshness and falls back');
  h.c.syncBookDetailCacheRevision_('revision-two');
  assert.deepEqual(result, [{ code: 'SERIES_BOOKS_STALE' }]);
  assert.equal(h.activeScripts.size, 0); assert.equal(h.timers.size, 0);
  assert(h.perf.every(token => token.ended), 'local/fallback cancellation ends every performance token');
}

// A result created before the edit carries its old count revision even on its first open.
for (const entry of ['search', 'detail']) {
  const h = harness(); h.activate(); const books = booksFor(h);
  const oldGroup = h.c.buildSearchResultPresentation_([books[0]]).entries[0];
  const newer = payload(); newer.revision = 'revision-two'; newer.records.splice(0, 1);
  newer.records.forEach(record => { if (record[12] === books[0].seriesKeyAuto) record[13] = 3; });
  h.activate(newer); h.c.syncBookDetailCacheRevision_('revision-two');
  const rendered = [];
  h.c.renderSearchResultSeriesPanel_ = (_, result) => rendered.push(plain(result));
  h.c.showSeriesPanel = (_, result) => rendered.push(plain(result));
  if (entry === 'search') h.c.showSearchResultSeriesPanel_(oldGroup); else h.c.openSeriesPanel(books[0]);
  h.advance(0);
  assert.equal(rendered.length, 1); assert.equal(rendered[0].length, 3, entry + ' first-open-after-edit accepts complete new count');
  assert.equal(h.requests.length, 0);
}

// Close, reopen and switch use the modal generation even though request/cache are shared.
for (const entry of ['search', 'detail']) {
  const h = harness(); h.activate(); const a = booksFor(h), b = booksFor(h, seriesFixtures[1][0]);
  h.window.seriesFixture.setFreshness('failed');
  const rendered = [];
  h.c.renderSearchResultSeriesPanel_ = (_, books) => rendered.push(plain(books));
  h.c.showSeriesPanel = (_, books) => rendered.push(plain(books));
  const group = books => ({ key: books[0].seriesKeyAuto, title: books[0].seriesSearchTitle, books: [books[0]], ownedCount: 4 });
  const open = books => entry === 'search' ? h.c.showSearchResultSeriesPanel_(group(books)) : h.c.openSeriesPanel(books[0]);
  open(a); h.c.setPopupModalOpen_(false); h.reply(h.requests[0], a);
  assert.equal(rendered.length, 0, entry + ' response cannot reopen closed modal');
  assert.equal(h.notifications.length, 0, 'closed-panel response cannot update banners');
  open(a); assert.equal(rendered.length, 1); assert.equal(h.requests.length, 1, 'reopen uses completed cache');
  h.c.invalidateSeriesBooksRequests_(); open(a); open(b);
  h.reply(h.requests[1], a); assert.equal(rendered.length, 1, 'previous series never replaces switched modal');
  h.reply(h.requests[2], b); assert.equal(rendered.length, 2); assert.equal(rendered[1][0].seriesKeyAuto, b[0].seriesKeyAuto);
  h.c.invalidateSeriesBooksRequests_(); open(a); open(a);
  assert.equal(h.requests.length, 4, 'rapid opens share one request');
  h.reply(h.requests[3], a); assert.equal(rendered.length, 3, 'only latest generation renders shared result');
  h.c.invalidateSeriesBooksRequests_(); open(a); h.advance(25000);
  const html = h.nodes.get('image-popup-info').innerHTML;
  assert(html.includes('タイムアウト') && html.includes('series-panel-retry'), entry + ' shows concrete timeout with retry');
  const bannerCount = h.notifications.filter(item => item.code === 'TIMEOUT').length;
  assert.equal(bannerCount, 1, entry + ' timeout banner fires exactly once');
  h.reply(h.requests.at(-1), a);
  assert.equal(h.notifications.filter(item => item.code === 'TIMEOUT').length, bannerCount, 'late timeout response cannot repeat/clear the error');
}

// A previous series success/failure never changes the active different series banner.
for (const previousFails of [true, false]) {
  const h = harness(); h.activate(); const a = booksFor(h), b = booksFor(h, seriesFixtures[1][0]);
  h.window.seriesFixture.setFreshness('failed');
  h.c.renderSearchResultSeriesPanel_ = () => {};
  const group = books => ({ key: books[0].seriesKeyAuto, books: [books[0]], ownedCount: 4 });
  h.c.showSearchResultSeriesPanel_(group(a)); h.c.showSearchResultSeriesPanel_(group(b));
  h.reply(h.requests[1], null, 'current failure');
  assert.deepEqual(h.notifications, [{ code: 'API_ERROR' }]);
  h.reply(h.requests[0], a, previousFails ? 'previous failure' : null);
  assert.deepEqual(h.notifications, [{ code: 'API_ERROR' }], 'previous response preserves current failure banner');
  h.nodes.get('series-panel-retry').onclick(); h.reply(h.requests[2], b);
  assert.deepEqual(h.notifications, [{ code: 'API_ERROR' }, { success: true }], 'active retry clears banner exactly once');
}

// Native GAS has the same deadline/error and late-response guard, without the shim.
{
  const h = harness(); h.window.ShumiLibrarySeriesApi = null;
  let success;
  const runner = { withSuccessHandler(fn) { success = fn; return runner; }, withFailureHandler() { return runner; }, getBooksBySeriesKey() {} };
  h.c.google = { script: { run: runner } };
  const result = h.call(); h.advance(25000);
  assert.deepEqual(result, [{ code: 'TIMEOUT' }]); success([]); assert.equal(result.length, 1);
  assert.equal(h.timers.size, 0);
}

console.log('series loading checks ok: local completeness/freshness, filtered full series, synthetic 戯言/ハリー/小市民 orders, shared retry/cache, revisions, modal generations, JSONP cleanup and native timeout');
