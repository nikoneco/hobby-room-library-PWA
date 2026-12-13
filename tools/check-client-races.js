const vm = require('node:vm');
const assert = require('node:assert/strict');
const files = ['state', 'images', 'search', 'render', 'shelf', 'modal', 'boot'];

function client() {
  const timers = [];
  const requests = [];
  const rendered = [];
  const alerts = [];
  const nodes = new Map();
  const storage = new Map();
  const classes = () => ({ add() {}, remove() {}, contains() { return false; }, toggle() {} });
  const c = vm.createContext({
    console, URLSearchParams, setTimeout() {}, clearTimeout() {},
    document: {
      body: { classList: classes(), style: {} },
      documentElement: { classList: classes() },
      addEventListener() {}, querySelector() { return null; }, querySelectorAll() { return []; },
      getElementById(id) {
        if (!nodes.has(id)) nodes.set(id, { value: '', style: {}, attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, classList: classes(), focus() {} });
        return nodes.get(id);
      }
    },
    window: {
      location: { search: '' }, addEventListener() {}, scrollTo() {},
      setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; }, clearTimeout() {},
      requestAnimationFrame(fn) { timers.push({ fn, ms: 16 }); },
      localStorage: { getItem: k => storage.get(k) || null, setItem: (k, v) => storage.set(k, v) }
    },
    google: { script: { run: {} } }, alert: text => alerts.push(text)
  });
  files.forEach(name => vm.runInContext(require('./client-sources').readClientScript(`script.${name}.js.html`)
    .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, ''), c));
  ['hideAllSuggest', 'resetViewModeForNewResults_', 'resetViewModeToCardForNewSearch_',
    'showSpinner', 'hideSpinner', 'showSearchStatusResult_', 'setRandomRerollLoading_',
    'closeAdvancedSearchPanel_', 'clearSearchFormValuesForBrowse_', 'updateViewToggleButtons_',
    'scrollToBookshelfTop_', 'writeBookshelfCache_', 'clearAdvancedFields',
    'syncSearchStatusPreviewFromForm_', 'syncQuickBrowseRailVisibility_', 'syncMobileAppDockState_',
    'syncShelfViewUiState_'].forEach(name => { c[name] = () => {}; });
  c.isAdvancedOpen = () => false;
  c.isBookPopupOpen_ = () => false;
  c.showResult = books => rendered.push(books.map(b => b.title));
  c.renderSeriesInventoryStatus_ = data => rendered.push([data.title]);
  c.readBookshelfCache_ = () => ({ books: [{ title: 'Cached shelf' }] });
  c.google.script.run = new Proxy({}, {
    get(target, key) {
      if (key === 'withSuccessHandler') return fn => { target.ok = fn; return c.google.script.run; };
      if (key === 'withFailureHandler') return fn => { target.fail = fn; return c.google.script.run; };
      return (...args) => requests.push({ method: key, args, ok: target.ok, fail: target.fail });
    }
  });
  const read = expression => vm.runInContext(expression, c);
  return { c, read, timers, requests, rendered, alerts, nodes, storage };
}

// Stable IDs must never fall back to a row occupied by another book.
{
  const { c } = client();
  c.window.ShumiLibraryLocalIndex = {
    getBookById: () => null,
    getBookByRowIndex() { throw new Error('A missing UUID must not use row identity'); }
  };
  const book = { bookId: 'deleted', rowIndex: 5, title: 'Deleted book' };
  c.hydratePopupBookFromLocalIndex_(book);
  assert.equal(book.author, undefined);
  c.window.ShumiLibraryLocalIndex.getBookById = () => ({ bookId: 'different', author: 'Wrong' });
  c.hydratePopupBookFromLocalIndex_(book);
  assert.equal(book.author, undefined);
  c.window.ShumiLibraryLocalIndex.getBookByRowIndex = () => ({ author: 'Legacy author' });
  const legacy = { rowIndex: 5 };
  c.hydratePopupBookFromLocalIndex_(legacy);
  assert.equal(legacy.author, 'Legacy author');
}

// Removing a condition animates while the current filters are already being queried.
{
  const { c, read, timers, requests, rendered } = client();
  const field = id => c.document.getElementById(id);
  field('keyword').value = '魔法';
  field('detailMedia').value = '漫画';
  field('detailReleasedFromYear').value = '2020';
  field('detailReleasedFromMonth').value = '04';
  let releaseOptionsUpdated = false;
  c.syncReleasedRangeOptions_ = () => { releaseOptionsUpdated = true; };
  c.showSpinner = () => assert.fail('refining keeps the result screen available');
  read(`
    searchStatusState.visible = true;
    searchStatusState.mode = 'result';
    searchStatusState.chips = buildSearchStatusChips_('advanced', getAdvancedSearchParams_());
  `);

  c.removeSearchCondition_('detailMedia');
  assert.equal(field('detailMedia').value, '');
  assert.equal(requests[0].method, 'searchBooksAdvanced');
  assert.equal(requests[0].args[9], '2020');
  assert.equal(requests[0].args[13], '');
  assert.equal(read('searchStatusState.removingChipKey'), 'detailMedia');
  assert.match(field('searchStatusChips').innerHTML, /is-removing/);
  assert.equal(field('searchStatusLibrarianNote').textContent, '条件を外して並べ直しています');
  assert(!timers.some(timer => timer.ms === 180), 'the old animation gate is absent');

  c.removeSearchCondition_('detailMedia');
  assert.equal(requests.length, 1, 'the same pending chip cannot start a second search');
  c.removeSearchCondition_('detailReleased');
  assert.equal(requests.length, 2);
  assert.equal(releaseOptionsUpdated, true);
  assert.equal(field('detailReleasedFromMonth').value, '');
  assert.equal(requests[1].method, 'searchBooksSimple');
  assert.deepEqual(requests[1].args, ['魔法']);
  assert(!field('searchStatusChips').innerHTML.includes('data-key="detailMedia"'));
  assert(!field('searchStatusChips').innerHTML.includes('検索: 魔法 を削除'), 'the last active condition has no remove button');

  requests[1].ok([{ title: 'New result' }]);
  requests[0].ok([{ title: 'Old result' }]);
  assert.deepEqual(rendered.map(titles => Array.from(titles)), [['New result']]);
}

// Cancel every waiter, then reject late success/failure without touching a new request.
{
  const { c, requests } = client();
  const book = { bookId: 'one', title: 'Book', detailLoaded: false };
  let settled = 0;
  c.syncBookDetailCacheRevision_('old');
  c.fetchDeferredBookDetails_(book, 0, [book], null, { onDone() { settled++; } });
  c.fetchDeferredBookDetails_(book, 0, [book], null, { onDone() { settled++; } });
  assert.equal(requests.length, 1);
  c.syncBookDetailCacheRevision_('new');
  assert.equal(settled, 2);
  assert.equal(book.detailLoading, false);
  c.fetchDeferredBookDetails_(book, 0, [book], null, {});
  requests[0].ok({ bookId: 'one', summary: 'OLD' });
  requests[0].fail(new Error('Late failure'));
  assert.equal(book.detailLoading, true);
  assert.equal(c.getCachedBookDetail_(book), null);
  requests.at(-1).ok({ bookId: 'one', summary: 'NEW' });
  assert.equal(book.summary, 'NEW');
  assert.equal(book.detailLoading, false);
  assert.equal(c.getCachedBookDetail_(book).summary, 'NEW');
}

// Popup batches deduplicate forced requests and do not apply a previous revision.
{
  const { c, requests } = client();
  const books = [{ bookId: 'one', detailLoaded: false }, { bookId: 'two', detailLoaded: false }];
  c.syncBookDetailCacheRevision_('old');
  c.fetchPopupContextBookDetails_(books[0], 0, books, null, {});
  c.fetchPopupContextBookDetails_(books[0], 0, books, null, { forceCurrent: true });
  assert.equal(requests.length, 1);
  c.syncBookDetailCacheRevision_('new');
  assert(books.every(book => !book.detailLoading));
  requests[0].ok(books.map(book => ({ bookId: book.bookId, summary: 'OLD' })));
  assert(books.every(book => c.getCachedBookDetail_(book) === null));
  c.fetchPopupContextBookDetails_(books[0], 0, books, null, {});
  requests[1].ok(books.map(book => ({ bookId: book.bookId, summary: 'NEW' })));
  assert(books.every(book => book.summary === 'NEW' && !book.detailLoading));
}

// A response already queued for deferred rendering cannot clear a newer loading state.
{
  const { c, requests, timers } = client();
  const book = { bookId: 'one', detailLoaded: false };
  c.syncBookDetailCacheRevision_('old');
  c.fetchPopupContextBookDetails_(book, 0, [book], null, { mode: 'currentOnly', deferCurrentApplyMs: 300 });
  requests[0].ok([{ bookId: 'one', summary: 'OLD' }]);
  c.syncBookDetailCacheRevision_('new');
  c.fetchPopupContextBookDetails_(book, 0, [book], null, { mode: 'currentOnly', forceCurrent: true });
  timers.find(timer => timer.ms === 300).fn();
  assert.equal(book.detailLoading, true);
  assert.equal(book.summary, undefined);
  requests[1].ok([{ bookId: 'one', summary: 'NEW' }]);
  assert.equal(book.summary, 'NEW');
}

// Revision cancellation releases the background prefetch lane, even before network completion.
{
  const { c, read, requests, timers } = client();
  c.canRunBackgroundBookDetailPrefetch_ = () => true;
  const book = { bookId: 'one', detailLoaded: false };
  c.syncBookDetailCacheRevision_('old');
  c.fixtureBook = book;
  read('bookDetailPrefetchQueue = [fixtureBook]');
  c.processBookDetailPrefetchQueue_();
  assert.equal(read('bookDetailPrefetchActive'), 1);
  c.syncBookDetailCacheRevision_('new');
  timers.find(timer => timer.ms === 120).fn();
  assert.equal(read('bookDetailPrefetchActive'), 0);
  requests[0].ok([{ bookId: 'one', summary: 'OLD' }]);
  assert.equal(c.getCachedBookDetail_(book), null);
}

// Search prefetch keeps the pending queue bounded even when the result is larger than the cap.
{
  const { c, read, timers } = client();
  const books = Array.from({ length: 60 }, (_, index) => ({
    bookId: `search-${index}`,
    detailLoaded: false
  }));
  c.fixtureBooks = books;
  read('lastResult = fixtureBooks; lastResultKind = "search"');
  c.syncSearchResultBookDetailPrefetch_(books, 'search');
  timers.find(timer => timer.ms === read('SEARCH_RESULT_DETAIL_PREFETCH_DELAY_MS')).fn();
  assert.equal(read('bookDetailPrefetchQueue.length'), read('BOOK_DETAIL_PREFETCH_QUEUE_LIMIT'));
  assert.deepEqual(Array.from(read('bookDetailPrefetchQueue.map(book => book.bookId)')), books.slice(0, 40).map(book => book.bookId));
}

// Opening a series moves its books ahead of the search queue, including books outside the initial 40.
{
  const { c, read, timers } = client();
  const books = Array.from({ length: 60 }, (_, index) => ({
    bookId: `search-${index}`,
    detailLoaded: false
  }));
  c.fixtureBooks = books;
  read('lastResult = fixtureBooks; lastResultKind = "search"');
  c.syncSearchResultBookDetailPrefetch_(books, 'search');
  timers.find(timer => timer.ms === read('SEARCH_RESULT_DETAIL_PREFETCH_DELAY_MS')).fn();

  c.isBookPopupOpen_ = () => true;
  c.isSeriesPopupOpen_ = () => true;
  const seriesBooks = books.slice(45, 60);
  c.prioritizeBookDetailPrefetch_(seriesBooks, { priority: true, allowModal: true });
  assert.deepEqual(
    Array.from(read('bookDetailPrefetchQueue.slice(0, 15).map(book => book.bookId)')),
    seriesBooks.map(book => book.bookId)
  );
  assert.equal(read('bookDetailPrefetchQueue.length'), read('BOOK_DETAIL_PREFETCH_QUEUE_LIMIT'));
}

// A series panel may continue the background lane, while a normal detail modal keeps it paused.
{
  const { c, read, requests } = client();
  const books = Array.from({ length: 3 }, (_, index) => ({
    bookId: `series-${index}`,
    detailLoaded: false
  }));
  c.isBookPopupOpen_ = () => true;
  c.isSeriesPopupOpen_ = () => true;
  c.fixtureBooks = books;
  read('bookDetailPrefetchQueue = fixtureBooks');
  c.processBookDetailPrefetchQueue_();
  assert.equal(requests.length, 1);

  const paused = client();
  paused.c.isBookPopupOpen_ = () => true;
  paused.c.isSeriesPopupOpen_ = () => false;
  paused.c.fixtureBooks = books.map(book => ({ ...book, detailLoaded: false }));
  paused.read('bookDetailPrefetchQueue = fixtureBooks');
  paused.c.processBookDetailPrefetchQueue_();
  assert.equal(paused.requests.length, 0);
}

// Current and radius-two neighbors are removed from pending work by stable identity; an in-flight current request is reused.
{
  const { c, read, requests } = client();
  const queueBooks = Array.from({ length: 9 }, (_, index) => ({
    bookId: `volume-${index}`,
    detailLoaded: false
  }));
  c.fixtureBooks = queueBooks;
  read('bookDetailPrefetchQueue = fixtureBooks.slice(4, 5)');
  c.processBookDetailPrefetchQueue_();
  assert.equal(requests.length, 1);

  const data = queueBooks.map(book => ({ ...book }));
  data[4] = { bookId: 'volume-4', detailLoaded: false };
  read('bookDetailPrefetchQueue = fixtureBooks.slice(2, 4).concat(fixtureBooks.slice(5, 7))');
  c.fetchPopupContextBookDetails_(data[4], 4, data, null, { mode: 'all', forceCurrent: true });
  assert.equal(requests.length, 2, 'the current volume reuses in-flight work and neighbors use one on-demand batch');
  assert.equal(requests[0].args[0], 'volume-4');
  assert.deepEqual(requests[1].args[0].split(','), ['volume-5', 'volume-3', 'volume-6', 'volume-2']);
  assert.equal(
    read('bookDetailPrefetchQueue.map(book => book.bookId).some(id => ["volume-2", "volume-3", "volume-4", "volume-5", "volume-6"].includes(id))'),
    false
  );
}

// A search switch invalidates the delayed old fill and leaves only the new result's bounded queue.
{
  const { c, read, timers } = client();
  const oldBooks = Array.from({ length: 45 }, (_, index) => ({ bookId: `old-${index}`, detailLoaded: false }));
  const newBooks = Array.from({ length: 45 }, (_, index) => ({ bookId: `new-${index}`, detailLoaded: false }));
  c.oldBooks = oldBooks;
  c.newBooks = newBooks;
  read('lastResult = oldBooks; lastResultKind = "search"');
  c.syncSearchResultBookDetailPrefetch_(oldBooks, 'search');
  const oldDelay = timers.find(timer => timer.ms === read('SEARCH_RESULT_DETAIL_PREFETCH_DELAY_MS'));
  read('lastResult = newBooks; lastResultKind = "search"');
  c.syncSearchResultBookDetailPrefetch_(newBooks, 'search');
  oldDelay.fn();
  assert.equal(read('bookDetailPrefetchQueue.length'), 0);
  timers.filter(timer => timer.ms === read('SEARCH_RESULT_DETAIL_PREFETCH_DELAY_MS')).at(-1).fn();
  assert(read('bookDetailPrefetchQueue.every(book => book.bookId.startsWith("new-"))'));
  assert.equal(read('bookDetailPrefetchQueue.length'), read('BOOK_DETAIL_PREFETCH_QUEUE_LIMIT'));
}

// Shelf cache can be shown immediately, but its refresh cannot replace a newer search.
{
  const { c, read, requests, rendered, alerts } = client();
  c.showAllBookshelf();
  c.document.getElementById('keyword').value = 'New search';
  c.search();
  requests[1].ok([{ title: 'New search' }]);
  requests[0].ok([{ title: 'Late shelf' }]);
  requests[0].fail(new Error('Late shelf failure'));
  assert.deepEqual(rendered, [['Cached shelf'], ['New search']]);
  assert.equal(read('lastResultKind'), 'search');
  assert.equal(alerts.length, 0);
}

// Background refresh saves new data without interrupting an open book or map.
for (const modalClass of ['modal-open', 'shelf-room-map-modal-open']) {
  const { c, requests, rendered } = client();
  let cached = null;
  c.writeBookshelfCache_ = payload => { cached = payload; };
  c.showAllBookshelf();
  c.document.body.classList.contains = name => name === modalClass;
  requests[0].ok([{ title: 'Refreshed shelf' }]);
  assert.deepEqual(rendered, [['Cached shelf']], 'background refresh must not close an open map/book');
  assert.equal(cached[0].title, 'Refreshed shelf');
}

// Simple/advanced/rerun/status requests all share the same result-screen lifecycle.
for (const start of ['simple', 'advanced', 'rerun', 'status']) {
  const { c, requests, rendered, alerts } = client();
  c.document.getElementById('keyword').value = 'First';
  if (start === 'advanced') {
    c.isAdvancedOpen = () => true;
    c.getAdvancedSearchParams_ = () => ({ detailAuthor: 'First' });
    c.search();
  } else if (start === 'rerun') c.rerunSearchWithParams_({ keyword: 'First' });
  else if (start === 'status') c.showSeriesInventoryStatus();
  else c.search();
  c.resetSearch();
  requests[0].ok([{ title: 'Late first' }]);
  requests[0].fail(new Error('Late first failure'));
  assert.deepEqual(rendered, [], start);
  assert.equal(alerts.length, 0, start);
  c.isAdvancedOpen = () => false;
  c.document.getElementById('keyword').value = 'Second';
  c.search();
  requests[1].ok([{ title: 'Second' }]);
  assert.deepEqual(rendered, [['Second']], start);
}

// A real select clears its value if the new options omit the active choice.
// A catalogue update must not turn a submitted query into a different draft.
{
  const { c, read } = client();
  const field = id => c.document.getElementById(id);
  c.document.createElement = () => ({});
  for (const id of ['detailPublisher', 'detailTheme', 'detailReleasedFromYear', 'detailReleasedToYear',
    'detailReleasedFromMonth', 'detailReleasedToMonth']) {
    const el = field(id);
    let selected = '', options = [];
    Object.assign(el, { id, tagName: 'SELECT', appendChild(option) { options.push(option); } });
    Object.defineProperties(el, {
      innerHTML: { set() { selected = ''; options = []; } },
      options: { get: () => options },
      value: { get: () => selected, set(value) { selected = options.some(o => o.value === value) ? value : ''; } }
    });
  }
  read("ADVANCED_OPTIONS = {publishers:['Old'], themeGenres:['Old theme'], releaseYears:['2020','2021']}");
  c.populateAdvancedOptions();
  const previous = { detailPublisher: 'Old', detailTheme: 'Old theme', detailReleasedFromYear: '2020',
    detailReleasedFromMonth: '08', detailReleasedToYear: '2020', detailReleasedToMonth: '09' };
  c.restoreSearchFormValues_(previous);
  read("ADVANCED_OPTIONS = {publishers:['New'], themeGenres:['New theme'], releaseYears:['2021']}");
  c.populateAdvancedOptions();
  for (const [id, value] of Object.entries(previous)) assert.equal(field(id).value, value);
  assert(field('detailPublisher').options.some(option => option.value === 'Old' && option.hidden));
  field('detailPublisher').value = 'New';
  field('detailReleasedFromYear').value = '2021';
  c.syncReleasedRangeOptions_();
  assert.equal(field('detailReleasedToYear').value, '', 'range validation still clears an earlier end year');
  c.populateAdvancedOptions();
  c.restoreSearchFormValues_(previous);
  for (const [id, value] of Object.entries(previous)) assert.equal(field(id).value, value, 'cancel restores ' + id);
  field('detailReleasedFromMonth').value = '10';
  c.syncReleasedRangeOptions_();
  assert.equal(field('detailReleasedToMonth').value, '', 'invalid end months stay excluded');
}

// Only the untouched results screen may be replaced after validation. Simulate
// settling the shared check after each user action, including a zero-hit preview.
for (const scenario of ['same', 'updated', 'zero', 'unconfirmed', 'draft', 'next', 'reset',
  'modal-open', 'shelf-room-map-modal-open', 'scroll', 'view', 'jump', 'focused', 'advanced']) {
  const { c, read, requests, rendered } = client();
  const keyword = c.document.getElementById('keyword');
  keyword.value = 'First';
  const callbacks = [];
  let reruns = 0;
  const savedSearch = {
    checked: { then(fn) { callbacks.push(fn); } },
    state: () => ['same', 'unconfirmed'].includes(scenario) ? scenario : 'updated',
    searchAgain() { reruns++; return [{ title: 'New arrival' }]; }
  };
  c.showSearchStatusResult_ = (mode, count, params) => {
    c.params = params;
    read("searchStatusState.mode = 'result'; searchStatusState.params = params; submittedSearchParams_ = null");
  };
  c.search();
  const first = scenario === 'zero' ? [] : [{ title: 'Saved', isbn: '9784088916507' }];
  assert.equal(requests[0].ok.acceptsSavedSearch(), true);
  requests[0].ok(first, { savedSearch });
  assert.match(c.getSearchStatusCountText_(), /保存分.*更新確認中/);
  if (first.length) assert.match(c.buildBookImageCandidates_(first[0])[0].url, /^data:image\/svg/);
  if (scenario === 'next') {
    keyword.value = 'Second';
    c.search();
    requests[1].ok([{ title: 'Second' }]);
  }
  if (scenario === 'reset') c.resetSearch();
  if (scenario === 'draft') keyword.value = 'Editing';
  if (scenario === 'scroll') c.window.scrollY = 250;
  if (scenario === 'view') read("currentViewMode = 'list'");
  if (scenario === 'jump') c.cancelShelfJump_();
  if (scenario === 'advanced') read('advancedSearchSession_ = {}');
  if (scenario === 'focused') c.document.getElementById('result').contains = () => true;
  c.document.body.classList.contains = name => name === scenario;
  callbacks.forEach(fn => fn());
  const update = scenario === 'updated' || scenario === 'zero';
  assert.equal(reruns, Number(update), scenario);
  assert.equal(rendered.length, update || scenario === 'next' ? 2 : 1, scenario);
  if (update) assert.deepEqual(rendered[1], ['New arrival']);
  else if (scenario === 'same') {
    assert.doesNotMatch(c.getSearchStatusCountText_(), /保存分/);
    assert.match(c.buildBookImageCandidates_(first[0])[0].url, /^https:\/\/hanmoto/);
  } else if (scenario === 'unconfirmed') assert.match(c.getSearchStatusCountText_(), /確認できません/);
  else if (scenario === 'next') assert.deepEqual(rendered[1], ['Second']);
  else if (scenario !== 'reset') assert.match(c.getSearchStatusCountText_(), /再検索/);
}

// Cancelling a random request permits a new draw; the old draw cannot unlock it.
{
  const { c, read, requests, rendered } = client();
  c.showRandomBooks();
  c.resetSearch();
  c.showRandomBooks();
  requests[0].ok([{ title: 'Old random' }]);
  assert.equal(read('isRandomBooksLoading'), true);
  requests[1].ok([{ title: 'New random' }]);
  assert.equal(read('isRandomBooksLoading'), false);
  assert.deepEqual(rendered, [['New random']]);
}
// A new shelf jump, navigation, or user scroll cancels old position corrections.
{
  const { c, timers, read } = client();
  const calls = { first: 0, second: 0 };
  const first = { isConnected: true, scrollIntoView() { calls.first++; } };
  const second = { isConnected: true, scrollIntoView() { calls.second++; } };
  const flushFrames = () => { while (timers.length) timers.shift().fn(); };
  c.scrollToShelfGroup_(first);
  c.scrollToShelfGroup_(second);
  flushFrames();
  assert.equal(calls.first, 1);
  assert(calls.second > 1);
  const beforeCancel = calls.second;
  c.scrollToShelfGroup_(second);
  c.cancelShelfJump_();
  flushFrames();
  assert.equal(calls.second, beforeCancel + 1);

  read('bookshelfPendingRestoreScroll = true;');
  c.scrollToShelfGroup_(first);
  assert.equal(read('bookshelfPendingRestoreScroll'), false, 'explicit shelf jumps supersede scroll restoration');
  flushFrames();

  c.scrollToShelfGroup_(first);
  const beforeNavigation = calls.first;
  c.resetSearch();
  flushFrames();
  assert.equal(calls.first, beforeNavigation);
}
// Details remain available immediately while a burst produces only one disk write.
{
  const { c, read, storage } = client();
  c.syncBookDetailCacheRevision_('cache-burst');
  let writes = 0;
  c.window.localStorage.setItem = (key, value) => { writes++; storage.set(key, value); };
  for (let i = 0; i < 12; i++) {
    const book = { bookId: `burst-${i}` };
    c.rememberBookDetail_(book, { bookId: book.bookId, summary: `Summary ${i}` });
    assert.equal(c.getCachedBookDetail_(book).summary, `Summary ${i}`);
  }
  assert.equal(writes, 0, 'display and memory cache do not wait for persistent storage');
  c.flushPersistentBookDetailSave_();
  assert.equal(writes, 1, 'twelve details produce one serialization/write');
  assert.equal(Object.keys(JSON.parse(storage.get(read('BOOK_DETAIL_PERSISTENT_CACHE_KEY'))).items).length, 12);
  c.rememberBookDetail_({ bookId: 'obsolete' }, { bookId: 'obsolete', summary: 'Old revision' });
  c.syncBookDetailCacheRevision_('new-revision');
  c.flushPersistentBookDetailSave_();
  assert.equal(c.getCachedBookDetail_({ bookId: 'obsolete' }), null);
  assert.equal(Object.keys(JSON.parse(storage.get(read('BOOK_DETAIL_PERSISTENT_CACHE_KEY'))).items).length, 0);
  c.window.localStorage.setItem = () => { throw new Error('Quota exceeded'); };
  c.rememberBookDetail_({ bookId: 'memory-only' }, { bookId: 'memory-only', summary: 'Still readable' });
  c.flushPersistentBookDetailSave_();
  assert.equal(c.getCachedBookDetail_({ bookId: 'memory-only' }).summary, 'Still readable');
}

// A silent transport must release foreground and prefetch waiters, and reject late replies.
for (const batch of [false, true]) {
  const { c, read, requests, timers } = client();
  const book = { bookId: 'timeout', rowIndex: 2, detailLoaded: false };
  const load = () => batch
    ? c.fetchPopupContextBookDetails_(book, 0, [book], null, { mode: 'currentOnly' })
    : c.fetchDeferredBookDetails_(book, 0, [book], null, {});
  c.syncBookDetailCacheRevision_('timeouts');
  load();
  const firstRequest = requests[0];
  timers.find(t => t.ms === read('BOOK_DETAIL_REQUEST_TIMEOUT_MS')).fn();
  assert.equal(book.detailLoading, false);
  assert.match(book.detailError, /時間がかかっています/);
  assert.equal(read('bookDetailInFlightCallbacks.size'), 0);
  load();
  const detail = { bookId: 'timeout', rowIndex: 2, summary: 'Recovered' };
  firstRequest.ok(batch ? [detail] : detail);
  firstRequest.fail(new Error('Late failure'));
  assert.equal(requests.length, 2, 'expired request cannot start a legacy fallback');
  assert.equal(book.detailLoading, true, 'late reply cannot settle the retry');
  requests[1].ok(batch ? [detail] : detail);
  assert.equal(book.summary, 'Recovered');
  assert.equal(book.detailLoading, false);
  assert.equal(book.detailError, '');
}

// The currently open popup replaces its spinner and offers a working retry.
{
  const { c, read, requests, nodes } = client();
  const book = { bookId: 'visible', detailLoaded: false };
  c.visibleFixtureBook = book;
  read('popupData = [visibleFixtureBook]; popupIndex = 0;');
  c.isBookPopupOpen_ = () => true;
  const state = { outerHTML: '' };
  const retry = {};
  nodes.set('image-popup-info', { querySelector: selector => selector === '.popup-detail-loading' ? state : retry });
  c.handleDeferredBookDetailResult_(book, 0, [book], null, {}, null, new Error('Offline'));
  assert.match(state.outerHTML, /もう一度読み込む/);
  assert(!state.outerHTML.includes('skeleton'));
  retry.onclick({ preventDefault() {}, stopPropagation() {} });
  assert.match(state.outerHTML, /skeleton/);
  assert.equal(requests.length, 1);
  assert.equal(book.detailLoading, true);
  c.replaceDeferredBookReference_ = () => {};
  requests[0].ok([{ bookId: 'visible', summary: 'Back online' }]);
  assert.equal(book.summary, 'Back online');
  assert.equal(book.detailError, '');
}

// Identical shelf refreshes preserve the rendered shelf and do not write it again.
{
  const { c, requests, rendered } = client();
  const book = { bookId: 'shelf', title: 'Same shelf book', shelf: '7', location: '2' };
  let writes = 0;
  c.readBookshelfCache_ = () => ({ books: [book] });
  c.writeBookshelfCache_ = () => { writes++; };
  c.showAllBookshelf();
  requests[0].ok([{ ...book }]);
  assert.equal(rendered.length, 1);
  assert.equal(writes, 0);
  assert(!c.areBookshelfSnapshotsEqual_([book], [{ ...book, location: '3' }]));
  assert(!c.areBookshelfSnapshotsEqual_([book], [{ ...book, bookId: 'replacement' }]));
}

// Closing or replacing a series view invalidates its outstanding response.
{
  const { c, requests, rendered } = client();
  c.showSeriesPanel = (book, books) => rendered.push(books.map(b => b.title));
  c.clearPopupTouchHandlers_ = () => {};
  const book = { title: 'Series', seriesKeyAuto: 'series' };
  c.openSeriesPanel(book);
  c.setPopupModalOpen_(false);
  requests[0].ok([{ title: 'Closed response' }]);
  assert.equal(rendered.length, 0);
  c.openSeriesPanel(book);
  c.openSeriesPanel(book);
  assert.equal(requests.length, 2, 'rapid opens of the same series share the request');
  requests[1].ok([{ title: 'Current response', seriesKeyAuto: 'series', bookId: 'current' }]);
  assert.equal(rendered.length, 1);
  assert.equal(rendered[0][0], 'Current response');
}

// A single matched book in a nine-book series must expand just like three matches.
{
  const { c, requests, rendered } = client();
  c.clearPopupTouchHandlers_ = () => {};
  c.focusPopupIfNeeded_ = () => {};
  c.renderSearchResultSeriesPanel_ = (group, books) => { group.seriesBooks = books; group.seriesBooksRevision = vm.runInContext("currentDatasetRevision", c); rendered.push(books.map(book => book.title)); };
  const titles = ['クビキリサイクル : 青色サヴァンと戯言遣い', 'クビシメロマンチスト : 人間失格・零崎人識',
    'クビツリハイスクール : 戯言遣いの弟子', 'サイコロジカル. 下 (曳かれ者の小唄)', 'サイコロジカル. 上 (兎吊木垓輔の戯言殺し)',
    'ネコソギラジカル. 下 (青色サヴァンと戯言遣い)', 'ネコソギラジカル. 上 (十三階段)',
    'ネコソギラジカル. 中 (赤き征裁vs.橙なる種)', 'ヒトクイマジカル : 殺戮奇術の匂宮兄妹'];
  const books = titles.map((title, i) => ({ title, bookId: 'zaregoto-book-' + i, seriesKeyAuto: 'zaregoto-fixture', seriesSearchTitle: '戯言シリーズ', seriesCount: 9 }));
  for (const query of titles.concat(['ネコソギ', 'ヒトクイ'])) {
    const matched = books.filter(book => book.title.includes(query));
    const presentation = c.buildSearchResultPresentation_(matched);
    assert.equal(presentation.entries.length, 1);
    assert.equal(presentation.entries[0].kind, 'series');
    assert.equal(presentation.entries[0].ownedCount, 9);
    assert.equal(presentation.entries[0].matchCount, matched.length);
    c.showSearchResultSeriesPanel_(presentation.entries[0]);
    const request = requests.at(-1);
    assert.equal(request.method, 'getBooksBySeriesKey');
    assert.equal(request.args[0], 'zaregoto-fixture');
    request.ok(books);
    assert.equal(rendered.at(-1).length, 9);
    assert.deepEqual(rendered.at(-1).slice().sort(), titles.slice().sort());
    const requestCount = requests.length;
    c.showSearchResultSeriesPanel_(presentation.entries[0]);
    assert.equal(requests.length, requestCount, 'returning to a loaded series uses the same complete list');
  }
  const group = c.buildSearchResultPresentation_([books[8]]).entries[0];
  c.showSearchResultSeriesPanel_(group);
  c.setPopupModalOpen_(false);
  const renderCount = rendered.length;
  requests.at(-1).ok(books);
  assert.equal(rendered.length, renderCount, 'closed series ignores late responses');
  c.invalidateSeriesBooksRequests_();
  c.showSearchResultSeriesPanel_(group);
  c.showSearchResultSeriesPanel_(group);
  requests.at(-2).ok([{ title: 'Stale response' }]);
  requests.at(-1).ok(books);
  assert.equal(rendered.length, renderCount + 1, 'replacement series ignores stale responses');
  assert.equal(rendered.at(-1).length, 9);
  for (const invalid of [null, [], books.slice(0, 1), books.map(() => books[0]), books.map(book => ({ ...book, seriesKeyAuto: 'wrong-series' }))]) {
    c.invalidateSeriesBooksRequests_();
    const retryGroup = c.buildSearchResultPresentation_([books[8]]).entries[0];
    const beforeRender = rendered.length;
    c.showSearchResultSeriesPanel_(retryGroup);
    requests.at(-1).ok(invalid);
    assert.equal(rendered.length, beforeRender, 'partial or invalid series response is never rendered as complete');
    assert.equal(retryGroup.seriesBooks, undefined, 'partial or invalid series response is not cached');
    assert(c.document.getElementById('image-popup-info').innerHTML.includes('シリーズ一覧を取得できませんでした'));
    c.document.getElementById('series-panel-retry').onclick();
    requests.at(-1).ok(books);
    assert.equal(rendered.at(-1).length, 9, 'retry recovers the complete series');
  }
}

// A failed search is visibly distinct from an empty result and preserves the query for retry.
{
  const { c, requests } = client();
  c.document.getElementById('detailAuthor').value = 'Selected author';
  c.document.getElementById('detailMedia').value = '漫画';
  c.document.getElementById('keyword').value = 'New keyword';
  assert.equal(c.getEffectiveSearchParams_().detailAuthor, 'Selected author');
  c.search();
  assert.equal(requests[0].method, 'searchBooksAdvanced');
  assert.equal(requests[0].args[0], 'New keyword');
  assert.equal(requests[0].args[3], 'Selected author');
}

// A failed search is visibly distinct from an empty result and preserves the query for retry.
{
  const { c, requests, nodes } = client();
  const retryButton = {};
  c.renderSearchStatus_ = () => {};
  c.resetResultRenderQueue_ = () => {};
  const input = c.document.getElementById('keyword');
  input.value = 'Saved query';
  const result = c.document.getElementById('result');
  result.querySelector = () => retryButton;
  c.search();
  requests[0].fail(new Error('Simulated offline'));
  assert(result.innerHTML.includes('検索結果を取得できませんでした'));
  assert.equal(input.value, 'Saved query');
  retryButton.onclick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].args[0], 'Saved query');
}

// Late detail hydration must not replace a series panel opened in the meantime.
{
  const { c, read, timers } = client();
  c.pendingBook = { bookId: 'pending', title: 'Pending book' };
  c.pendingList = [c.pendingBook];
  read('popupData = pendingList; popupIndex = 0;');
  c.isBookPopupOpen_ = () => true;
  const content = c.document.getElementById('image-popup-content');
  content.classList.contains = name => name === 'series-mode';
  let renders = 0;
  c.showPopup = () => { renders += 1; };
  c.replaceDeferredBookReference_(c.pendingBook, c.pendingBook, 0, c.pendingList, null);
  assert.equal(renders, 0);
  c.schedulePopupCurrentDetailRender_(c.pendingBook, 0, c.pendingList, null, 1);
  timers[timers.length - 1].fn();
  assert.equal(renders, 0);
  content.classList.contains = () => false;
  c.replaceDeferredBookReference_(c.pendingBook, c.pendingBook, 0, c.pendingList, null);
  assert.equal(renders, 1);
}

// A successful list fallback must be reused when a fresh detail image is opened.
// Otherwise a stalled primary host hides a cover that was already on screen.
{
  const { c, read } = client();
  const image = () => ({
    classList: { add() {}, remove() {} }, setAttribute() {},
    naturalWidth: 0, naturalHeight: 0
  });
  const book = { isbn: '9784757564510', fallbackImg: 'https://example.test/cover.jpg', fallbackImageSource: 'RakutenBooks' };
  const list = image();
  c.setupBookImageElement_(list, book);
  const primary = list.src;
  list.naturalWidth = 50; list.naturalHeight = 71; list.onload();
  assert.equal(list.src, book.fallbackImg);
  list.naturalWidth = 422; list.naturalHeight = 600; list.onload();
  const detail = image();
  c.setupBookImageElement_(detail, { ...book, img: primary, summary: 'Hydrated detail' });
  assert.equal(detail.src, book.fallbackImg, 'Detail must start at the known good cover');
  assert.equal(c.getBookImageLoadPlan_(book).candidates[0].url, book.fallbackImg);

  // Changes in source data and sensitive visibility must still take precedence.
  const manual = image();
  c.setupBookImageElement_(manual, { ...book, fallbackImageSource: 'Manual', fallbackImg: 'https://example.test/manual.jpg' });
  assert.equal(manual.src, 'https://example.test/manual.jpg');
  const changed = image();
  c.setupBookImageElement_(changed, { ...book, fallbackImg: 'https://example.test/new.jpg' });
  assert.equal(changed.src, primary);
  c.isSensitiveBook_ = b => Boolean(b.isSensitive);
  c.isSensitiveCoverVisible_ = () => false;
  const hidden = image();
  c.setupBookImageElement_(hidden, { ...book, isSensitive: true });
  assert.equal(hidden.src, read('NO_IMAGE_URL'));

  // A formerly good URL can fail later; continue through the other candidates.
  detail.onerror();
  assert.equal(detail.src, primary);
  const retry = image();
  c.setupBookImageElement_(retry, book);
  assert.equal(retry.src, primary, 'Do not retain a failed resolved URL');
  retry.onerror(); retry.onerror();
  retry.naturalWidth = 1024; retry.naturalHeight = 1024; retry.onload();
  const afterPlaceholder = image();
  c.setupBookImageElement_(afterPlaceholder, book);
  assert.equal(afterPlaceholder.src, primary, 'NO IMAGE must not suppress future recovery');
}



// Series requests crossing a dataset revision retry and finish; cached lists stay revision-bound.
for (const mode of ['search', 'detail']) {
  for (const response of ['success', 'failure']) {
    const { c, requests, rendered } = client();
    c.clearPopupTouchHandlers_ = () => {};
    c.focusPopupIfNeeded_ = () => {};
    c.renderSearchResultSeriesPanel_ = (group, books) => {
      group.seriesBooks = books; group.seriesBooksRevision = vm.runInContext('currentDatasetRevision', c);
      rendered.push(books.map(book => book.title));
    };
    c.showSeriesPanel = (_, books) => rendered.push(books.map(book => book.title));
    const source = { bookId: 'series-revision-book', title: 'Series book', seriesKeyAuto: 'series-revision', seriesCount: 1 };
    const group = { key: source.seriesKeyAuto, books: [source], representativeBook: source, ownedCount: 1 };
    c.syncBookDetailCacheRevision_('before');
    const open = () => mode === 'search' ? c.showSearchResultSeriesPanel_(group) : c.openSeriesPanel(source);
    open();
    const pending = requests.at(-1);
    c.syncBookDetailCacheRevision_('after');
    if (response === 'success') pending.ok([source]); else pending.fail(new Error('old-revision failure'));
    assert.equal(requests.length, 2, 'revision-crossing ' + mode + ' ' + response + ' reissues request');
    assert.equal(rendered.length, 0, 'stale series response cannot render or cache');
    const fresh = { ...source, seriesOrder: 0 };
    requests.at(-1).ok([fresh]);
    assert.equal(rendered.length, 1, 'new-revision response completes the loading state');
    if (mode === 'search') {
      open(); assert.equal(requests.length, 2, 'same revision reuses complete series');
      c.syncBookDetailCacheRevision_('third'); open();
      assert.equal(requests.length, 3, 'revision edit rejects stale group memory');
      requests.at(-1).ok([{ ...fresh, seriesOrder: 10 }]);
      assert.equal(group.seriesBooks[0].seriesOrder, 10);
    }
  }
}
// Server null is authoritative even when an old local record has an order.
{
  const { c } = client();
  c.window.ShumiLibraryLocalIndex = { getBookById: () => ({ bookId: 'book', seriesKeyAuto: 'series', seriesOrder: 4 }) };
  const cleared = { bookId: 'book', seriesKeyAuto: 'series', seriesOrder: null };
  c.hydratePopupBookFromLocalIndex_(cleared);
  assert.equal(cleared.seriesOrder, null);
  const missing = { bookId: 'book', seriesKeyAuto: 'series' };
  c.hydratePopupBookFromLocalIndex_(missing);
  assert.equal(missing.seriesOrder, 4);
}

console.log('client race, cache, cover reuse and detail recovery checks ok');
