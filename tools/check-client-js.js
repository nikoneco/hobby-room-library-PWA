const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const clientScriptFiles = [
  'script.state.js.html',
  'script.images.js.html',
  'script.search.js.html',
  'script.render.js.html',
  'script.shelf.js.html',
  'script.modal.js.html',
  'script.boot.js.html'
];
const indexPath = path.join(root, 'index.html');
const serverPath = path.join(root, 'Webアプリ.js');
const indexSource = fs.readFileSync(indexPath, 'utf8');
const serverSource = fs.readFileSync(serverPath, 'utf8');
const modernModalStyleSource = fs.readFileSync(path.join(root, 'style.modern-modal.css.html'), 'utf8');
const modernShelfStyleSource = fs.readFileSync(path.join(root, 'style.modern-shelf.css.html'), 'utf8');
const buildPagesSource = fs.readFileSync(path.join(root, 'tools', 'build-pages.js'), 'utf8');
const clientScriptSources = clientScriptFiles
  .map(fileName => require('./client-sources').readClientScript(fileName)
    .replace(/^\s*<script>\s*/, '')
    .replace(/\s*<\/script>\s*$/, ''));
const matcherServer = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, 'config.js'), 'utf8') + '\n' + serverSource, matcherServer);
const searchMatcherScript = matcherServer.getLibrarySearchMatcherScript_().slice(8, -9);
const searchScriptSource = clientScriptSources[clientScriptFiles.indexOf('script.search.js.html')];

clientScriptFiles.forEach((fileName, index) => {
  assert(
    !/`https?:\/\//.test(clientScriptSources[index]),
    `${fileName} avoids URL literals inside template strings because GAS HtmlService truncates them`
  );
});

function createStorage() {
  const values = new Map();
  return {
    getItem(key) {
      return values.has(key) ? values.get(key) : null;
    },
    setItem(key, value) {
      values.set(key, String(value));
    },
    removeItem(key) {
      values.delete(key);
    }
  };
}

function createMutableClassList() {
  const values = new Set();
  return {
    add(...names) {
      names.forEach(name => values.add(name));
    },
    remove(...names) {
      names.forEach(name => values.delete(name));
    },
    toggle(name, force) {
      if (force === true) values.add(name);
      else if (force === false) values.delete(name);
      else if (values.has(name)) values.delete(name);
      else values.add(name);
      return values.has(name);
    },
    contains(name) {
      return values.has(name);
    }
  };
}

function createStyle() {
  const values = new Map();
  return {
    setProperty(name, value) {
      values.set(name, String(value));
    },
    removeProperty(name) {
      values.delete(name);
    },
    getPropertyValue(name) {
      return values.get(name) || '';
    }
  };
}

const sandboxBodyClassList = createMutableClassList();
const sandboxRootClassList = createMutableClassList();
const sandboxBodyStyle = createStyle();

const sandbox = {
  console,
  Math,
  Number,
  String,
  Boolean,
  Array,
  Object,
  JSON,
  RegExp,
  Date,
  URLSearchParams,
  setTimeout,
  clearTimeout,
  localStorage: createStorage(),
  document: {
    body: {
      classList: sandboxBodyClassList,
      style: sandboxBodyStyle,
      appendChild() {}
    },
    documentElement: {
      classList: sandboxRootClassList
    },
    getElementById() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {}
  },
  window: {
    scrollY: 0,
    requestAnimationFrame() {},
    location: { search: '' },
    localStorage: null,
    addEventListener() {},
    setTimeout,
    clearTimeout,
    scrollTo(options) {
      this.lastScrollTo = options;
    }
  },
  google: {
    script: {
      run: {}
    }
  }
};

sandbox.globalThis = sandbox;
sandbox.window.localStorage = sandbox.localStorage;
vm.createContext(sandbox);
vm.runInContext(searchMatcherScript, sandbox);
clientScriptSources.forEach((source, index) => {
  vm.runInContext(source, sandbox, { filename: clientScriptFiles[index] });
});

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${expected}, got ${actual}`);
  }
}

async function checkInitialSearchDataFlow() {
  const start = searchScriptSource.indexOf('function syncSearchDataFromLocalIndex_()');
  const end = searchScriptSource.indexOf('function fetchSuggestData()', start);
  assert(start >= 0 && end > start, 'search startup data functions are available to the client fixture');
  const source = searchScriptSource.slice(searchScriptSource.indexOf('function normalizeKana('), searchScriptSource.indexOf('const SEARCH_CONDITION_KEYS')) + searchScriptSource.slice(start, end);

  async function runFixture(mode, options = {}) {
    let ready = false;
    let resolveRefresh;
    let refreshCalls = 0;
    let quickBrowseRenders = 0;
    const initialCalls = [];
    const eventHandlers = new Map();
    const timeoutCallbacks = new Map();
    let nextTimerId = 1;
    const metadata = {
      suggest: { titles: ['fixture title'], yomis: [], authors: [], genres: [] },
      advancedOptions: { publishers: [], storyGenres: [], themeGenres: [], moodGenres: [], statusGenres: [], mediaGenres: [], releaseYears: [] },
      quickBrowseCounts: {},
      userPreferences: { resultViewMode: 'list' }
    };
    if (options.oldBackend) delete metadata.userPreferences;
    const manager = {
      isSupported: () => true,
      isReady: () => ready,
      isInitialDownloadPending: () => Boolean(options.downloading) && !ready,
      whenLoaded: () => Promise.resolve(false),
      checkForUpdates() {
        refreshCalls += 1;
        if (mode === 'success' || mode === 'slow') return new Promise(resolve => { resolveRefresh = resolve; });
        return Promise.resolve(false);
      },
      getMetadata: () => ready ? metadata : null,
      getPreviewIndex: () => ready ? [{ title: 'fixture title' }] : [],
      getRevision: () => ready ? 'fixture-revision' : ''
    };
    const callbacks = {};
    const runner = {
      withSuccessHandler(handler) { callbacks.success = handler; return this; },
      withFailureHandler(handler) { callbacks.failure = handler; return this; },
      getInitialSearchData() { initialCalls.push('initial'); return this; }
    };
    const document = {
      readyState: 'interactive',
      addEventListener(type, handler) {
        if (!eventHandlers.has(type)) eventHandlers.set(type, []);
        eventHandlers.get(type).push(handler);
      },
      removeEventListener(type, handler) {
        eventHandlers.set(type, (eventHandlers.get(type) || []).filter(item => item !== handler));
      },
      dispatchEvent(event) {
        (eventHandlers.get(event.type) || []).slice().forEach(handler => handler(event));
      }
    };
    const context = {
      window: {
        ShumiLibraryLocalIndex: manager,
        setTimeout(callback, delay) {
          const id = nextTimerId++;
          timeoutCallbacks.set(id, { callback, delay });
          return id;
        },
        clearTimeout(id) { timeoutCallbacks.delete(id); }
      },
      document,
      google: { script: { run: runner } },
      Promise,
      String,
      Array,
      Object,
      Number,
      console,
      SUGGEST_DATA: null,
      ADVANCED_OPTIONS: null,
      PREVIEW_INDEX: [],
      QUICK_BROWSE_COUNTS: null,
      appliedLocalSearchMetadata: null,
      localBookshelfSnapshot: null,
      PREVIEW_INDEX_READY: false,
      searchStatusState: { mode: 'none' },
      isPwaShell_: () => true,
      lastResult: null,
      currentViewMode: 'card',
      isCardView: true,
      resultViewModeChangedLocally: false,
      pendingBookDetailCacheRevision: '',
      getEmptySuggestData_: () => ({ titles: [], yomis: [], authors: [], genres: [] }),
      getEmptyAdvancedOptions_: () => metadata.advancedOptions,
      requestBookDetailCacheRevisionSync_() {},
      getPreferredResultViewMode_: prefs => options.localPreference || prefs.resultViewMode || 'card',
      updateViewToggleButtons_() {},
      populateAdvancedOptions() {},
      renderQuickBrowseRail_() { quickBrowseRenders += 1; },
      syncSearchStatusPreviewFromForm_() {}
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    if (mode === 'warm') {
      ready = true;
      document.readyState = 'loading';
      document.dispatchEvent({ type: 'shumi-library-local-index-ready' });
      assertEqual(quickBrowseRenders, 0, 'stored index does not render before the remaining scripts load');
      document.readyState = 'interactive';
    }
    context.fetchInitialSearchData();
    for (let i = 0; i < 6; i += 1) await Promise.resolve();

    if (mode === 'warm') {
      assertEqual(quickBrowseRenders, 1, 'startup renders using the index that was already ready');
      assertEqual(context.SUGGEST_DATA.titles[0], 'fixture title', 'startup uses the saved index metadata');
      assert(refreshCalls === 0 && initialCalls.length === 0 && timeoutCallbacks.size === 0,
        'startup with a ready index avoids a refresh, API fallback and pending timer');
    } else if (mode === 'success') {
      if (options.userChangesWhileWaiting) {
        context.currentViewMode = 'shelf';
        context.resultViewModeChangedLocally = true;
      }
      ready = true;
      if (!options.promiseOnly) document.dispatchEvent({ type: 'shumi-library-local-index-ready' });
      resolveRefresh(false);
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      assert(initialCalls.length === (options.oldBackend ? 1 : 0),
        'successful cold local-index load only needs initial for older GAS preference compatibility');
      if (!options.oldBackend) {
        assert(context.currentViewMode === (options.userChangesWhileWaiting ? 'shelf' : options.localPreference || 'list'),
          'cold bootstrap preserves server preference, device override, and a choice made while waiting');
        context.currentViewMode = 'card';
        document.dispatchEvent({ type: 'shumi-library-local-index-ready' });
        assert(context.currentViewMode === 'card', 'later index events do not reapply stored server preferences');
      }
      assert(refreshCalls === 1, 'initial metadata shares one local-index refresh');
      assert(context.PREVIEW_INDEX_READY && context.SUGGEST_DATA.titles[0] === 'fixture title',
        'local-index metadata initializes search suggestions before persistence completion');
      assert(timeoutCallbacks.size === 0, 'successful local metadata clears its bounded fallback timer');
    } else if (mode === 'failure') {
      assert(initialCalls.length === 1, 'failed cold local-index load falls back to getInitialSearchData once');
      assert(refreshCalls === 1, 'failed initial-data fallback does not start duplicate index refreshes');
      assert(timeoutCallbacks.size === 0, 'failed local metadata clears its bounded fallback timer');
    } else {
      assert(refreshCalls === 1 && initialCalls.length === 0, 'slow index keeps one refresh during the metadata grace period');
      const [timerId, timer] = Array.from(timeoutCallbacks.entries()).find(([, item]) => item.delay === 1500);
      assert(timer && timerId, 'cold metadata fallback is bounded at 1500ms');
      timeoutCallbacks.delete(timerId);
      timer.callback();
      if (options.downloading) {
        assert(initialCalls.length === 0 && timeoutCallbacks.size === 1,
          'slow cold index does not compete with initial for the same dataset');
        if (options.finishDownload) {
          ready = true;
          document.dispatchEvent({ type: 'shumi-library-local-index-ready' });
          resolveRefresh(true);
          await Promise.resolve();
          assert(initialCalls.length === 0 && timeoutCallbacks.size === 0 && context.PREVIEW_INDEX_READY,
            'successful cold download supplies metadata and cancels the backup');
          return;
        }
        const [[id, deadline]] = timeoutCallbacks;
        assert(deadline.delay + timer.delay === 12000, 'cold download has a finite recovery deadline');
        timeoutCallbacks.delete(id);
        deadline.callback();
      }
      assert(initialCalls.length === 1, 'slow index starts initial metadata after the bounded grace period');

      ready = true;
      document.dispatchEvent({ type: 'shumi-library-local-index-ready' });
      callbacks.success({
        suggest: { titles: ['late initial title'], yomis: [], authors: [], genres: [] },
        advancedOptions: metadata.advancedOptions,
        quickBrowseCounts: {},
        previewIndex: [{ title: 'late initial title' }],
        userPreferences: { resultViewMode: 'card' }
      });
      assert(context.SUGGEST_DATA.titles[0] === 'fixture title',
        'late initial response cannot overwrite fresh local-index metadata');
      assert(context.currentViewMode === 'card', 'initial fallback still applies the saved result-view preference');
    }
  }

  await runFixture('warm');
  await runFixture('success');
  await runFixture('success', { localPreference: 'shelf' });
  await runFixture('success', { userChangesWhileWaiting: true });
  await runFixture('success', { oldBackend: true });
  await runFixture('success', { oldBackend: true, promiseOnly: true });
  await runFixture('failure');
  await runFixture('slow');
  await runFixture('slow', { downloading: true, finishDownload: true });
  await runFixture('slow', { downloading: true });
}

checkInitialSearchDataFlow().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

assert(!/\son(?:click|change|input|submit|keydown)=/i.test(indexSource), 'index.html has no inline event handlers');
['search', 'focus-search', 'random', 'top', 'toggle-advanced', 'clear-conditions', 'reset-search'].forEach(action => {
  assert(indexSource.includes(`data-action="${action}"`), `index.html exposes data-action="${action}"`);
});
assert(
  indexSource.includes('data-action="top"') &&
    indexSource.includes('>ホーム<') &&
    clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes('function returnToTopPage_()') &&
    clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes('resetSearch();') &&
    !indexSource.includes('data-action="bookshelf" aria-label="本棚を開く"'),
  'mobile dock replaces the shelf shortcut with a same-weight return-to-top-page action'
);
['card', 'list', 'shelf'].forEach(mode => {
  assert(indexSource.includes(`data-view-mode="${mode}"`), `mobile dock exposes data-view-mode="${mode}"`);
});
clientScriptFiles.forEach(fileName => {
  assert(indexSource.includes(`'${fileName}'`), `index.html includes ${fileName}`);
});
assert(serverSource.includes('WEB_APP_API_REGISTRY_'), 'Webアプリ.js has API registry');
assert(serverSource.includes('currentWebApp'), 'Webアプリ.js registry classifies current Web App API');
assert(serverSource.includes('compatibility'), 'Webアプリ.js registry classifies compatibility API');

const actionKeys = vm.runInContext('Object.keys(STATIC_ACTION_HANDLERS).sort().join(",")', sandbox);
assertEqual(
  actionKeys,
  'bookshelf,clear-conditions,focus-search,random,reset-search,search,series-status,toggle-advanced,top',
  'STATIC_ACTION_HANDLERS maps static data-actions'
);
assert(
  indexSource.includes('PWA_REMOVE_START:series-status-home') &&
    indexSource.includes('data-action="series-status"') &&
    buildPagesSource.includes('PWA_REMOVE_START:series-status-home') &&
    buildPagesSource.includes('id="pwaSeriesStatusEntry"') &&
    buildPagesSource.includes('data-action="series-status"') &&
    require('./page-sources').readPage('pwa-client.js').includes("setSettingsOpen_(false);") &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('function showSeriesInventoryStatus()') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('シリーズ所蔵状況') &&
    modernShelfStyleSource.includes('.series-status-view'),
  'series status entry moves from the home CTA to the PWA menu'
);
assertEqual(
  sandbox.formatSeriesStatusVolumeList_([3, 5]),
  '3巻・5巻',
  'series status formats missing volumes compactly'
);
assertEqual(
  sandbox.getNextSeriesStatusFilter_('', 'missing'),
  'missing',
  'series status activates the selected missing filter'
);
assertEqual(
  sandbox.getNextSeriesStatusFilter_('missing', 'missing'),
  '',
  'series status clears a filter when the active summary is pressed again'
);
assertEqual(
  sandbox.getNextSeriesStatusFilter_('missing', 'duplicate'),
  'duplicate',
  'series status switches directly between summary filters'
);
{
  const issues = [
    { missingVolumes: [3], duplicateVolumes: [] },
    { missingVolumes: [], duplicateVolumes: [{ volume: 2, count: 2 }] },
    { missingVolumes: [4], duplicateVolumes: [{ volume: 1, count: 2 }] }
  ];
  assertEqual(
    sandbox.filterSeriesStatusIssues_(issues, 'missing').length,
    2,
    'series status missing filter keeps only series with internal gaps'
  );
  assertEqual(
    sandbox.filterSeriesStatusIssues_(issues, 'duplicate').length,
    2,
    'series status duplicate filter keeps only duplicate candidates'
  );
  assertEqual(
    sandbox.filterSeriesStatusIssues_(issues, '').length,
    3,
    'series status empty filter restores every issue'
  );
}

assertEqual(sandbox.normalizeKana('ＡＢＣ カタカナ'), 'abcかたかな', 'normalizeKana normalizes width and kana');
assertEqual(
  sandbox.normalizeKana('【推しの子】（第1巻）'),
  '推しの子第1巻',
  'normalizeKana applies the same punctuation contract as the server'
);

{
  const revisionBook = {
    bookId: '11111111-1111-4111-8111-111111111111',
    rowIndex: 12,
    isbn: '9780000000000',
    title: 'キャッシュ確認本'
  };
  const revisionDetail = {
    bookId: revisionBook.bookId,
    isbn: '9780000000000',
    title: 'キャッシュ確認本',
    summary: '新版'
  };
  sandbox.syncBookDetailCacheRevision_('revision-a');
  const revisionKey = sandbox.getBookDetailCacheKey_(revisionBook);
  assert(revisionKey.includes('revision:revision-a'), 'detail cache key includes the dataset revision');
  assert(revisionKey.includes(`book:${revisionBook.bookId}`), 'detail cache key prefers the stable book ID');
  sandbox.rememberBookDetail_(revisionBook, revisionDetail);
  assert(sandbox.getCachedBookDetail_(revisionBook), 'detail cache returns an entry for the current dataset revision');
  const mismatchedDetail = {
    bookId: '22222222-2222-4222-8222-222222222222',
    isbn: revisionBook.isbn,
    title: revisionBook.title,
    summary: '混ぜない'
  };
  sandbox.rememberBookDetail_(revisionBook, mismatchedDetail);
  assertEqual(
    sandbox.getCachedBookDetail_(revisionBook).title,
    'キャッシュ確認本',
    'detail cache rejects a response for a different book'
  );
  const wrongCopyDetail = {
    isbn: revisionBook.isbn,
    title: revisionBook.title,
    shelf: '別棚',
    location: '別位置',
    summary: '同一ISBNの別コピー'
  };
  const locatedBook = Object.assign({}, revisionBook, {
    bookId: '33333333-3333-4333-8333-333333333333',
    rowIndex: 13,
    shelf: '棚A',
    location: '上-1'
  });
  sandbox.rememberBookDetail_(locatedBook, wrongCopyDetail);
  assertEqual(
    sandbox.getCachedBookDetail_(locatedBook),
    null,
    'detail cache rejects a same-ISBN copy from another shelf location'
  );
  sandbox.syncBookDetailCacheRevision_('revision-b');
  assertEqual(sandbox.getCachedBookDetail_(revisionBook), null, 'dataset revision change clears stale detail cache entries');
}

{
  const originalLocalIndexManager = sandbox.window.ShumiLibraryLocalIndex;
  sandbox.window.ShumiLibraryLocalIndex = {
    getBookById(bookId) {
      assertEqual(bookId, '44444444-4444-4444-8444-444444444444', 'popup local-index hydration prefers stable book ID');
      return {
        bookId,
        rowIndex: 4,
        title: '【推しの子】 04',
        author: '赤坂アカ×横槍メンゴ',
        contributors: ['赤坂アカ×横槍メンゴ'],
        volume: 4,
        publisher: '集英社',
        genre: 'ミステリー／サスペンス,芸能界,完結(全巻保有)',
        genreMeta: [
          { category: 'story', name: 'ミステリー／サスペンス' },
          { category: 'theme', name: '芸能界' },
          { category: 'status', name: '完結(全巻保有)' }
        ]
      };
    },
    getBookByRowIndex(rowIndex) {
      throw new Error(`row-index fallback should not be used for stable ID ${rowIndex}`);
    }
  };

  const lightweightBook = {
    bookId: '44444444-4444-4444-8444-444444444444',
    rowIndex: 4,
    detailLoaded: false,
    title: '【推しの子】 04',
    isbn: '9784088918723',
    shelf: '④',
    location: '下-2'
  };
  const hydratedBook = sandbox.hydratePopupBookFromLocalIndex_(lightweightBook);
  assert(hydratedBook === lightweightBook, 'popup hydration enriches the existing lightweight book reference');
  assertEqual(hydratedBook.author, '赤坂アカ×横槍メンゴ', 'popup immediately restores local author metadata');
  assertEqual(hydratedBook.genreMeta.length, 3, 'popup immediately restores local genre metadata');

  const deferredRenderBook = sandbox.createPopupDeferredRenderBook_(hydratedBook);
  assertEqual(deferredRenderBook.bookId, lightweightBook.bookId, 'deferred popup preserves stable book ID');
  assertEqual(deferredRenderBook.genreMeta.length, 3, 'deferred popup rendering preserves immediate genres');
  assertEqual(deferredRenderBook.detailLoaded, false, 'deferred popup still waits for synopsis details');
  assertEqual(deferredRenderBook.author, hydratedBook.author, 'deferred popup keeps known author for fallback cover');
  assertEqual(deferredRenderBook.contributors[0], hydratedBook.contributors[0], 'deferred popup keeps known people');
  assertEqual(deferredRenderBook.volume, 4, 'deferred popup keeps known volume');

  if (originalLocalIndexManager === undefined) {
    delete sandbox.window.ShumiLibraryLocalIndex;
  } else {
    sandbox.window.ShumiLibraryLocalIndex = originalLocalIndexManager;
  }
}

{
  const originalRun = sandbox.google.script.run;
  const calls = [];
  let successHandler = null;
  let failureHandler = null;
  const runner = {
    withSuccessHandler(handler) { successHandler = handler; return this; },
    withFailureHandler(handler) { failureHandler = handler; return this; },
    getBookDetailById(bookId) {
      calls.push(`id:${bookId}`);
      failureHandler(new Error('old GAS without UUID endpoint'));
    },
    getBookDetailByRowIndex(rowIndex) {
      calls.push(`row:${rowIndex}`);
      successHandler({ rowIndex, title: '互換詳細' });
    },
    getBookDetailsByIds(bookIds) {
      calls.push(`ids:${bookIds}`);
      failureHandler(new Error('old GAS without UUID batch endpoint'));
    },
    getBookDetailsByRowIndexes(rowIndexes) {
      calls.push(`rows:${rowIndexes}`);
      successHandler([{ rowIndex: 7 }, { rowIndex: 8 }]);
    }
  };
  sandbox.google.script.run = runner;

  let singleFallbackDetail = null;
  sandbox.requestBookDetailByStableIdentity_(
    { bookId: '55555555-5555-4555-8555-555555555555', rowIndex: 7 },
    detail => { singleFallbackDetail = detail; },
    error => { throw error; }
  );
  assertEqual(
    calls.slice(0, 2).join(','),
    'id:55555555-5555-4555-8555-555555555555,row:7',
    'single detail retries the legacy row API during mixed deployment'
  );
  assertEqual(singleFallbackDetail.title, '互換詳細', 'single detail row fallback returns data');

  let batchFallbackUsedIds = true;
  sandbox.requestBookDetailsByStableIdentities_(
    [
      { bookId: '66666666-6666-4666-8666-666666666666', rowIndex: 7 },
      { bookId: '77777777-7777-4777-8777-777777777777', rowIndex: 8 }
    ],
    (details, usedBookIds) => {
      batchFallbackUsedIds = usedBookIds;
      assertEqual(details.length, 2, 'batch row fallback returns every detail');
    },
    error => { throw error; }
  );
  assert(calls.includes('rows:7,8'), 'batch detail retries the legacy row API during mixed deployment');
  assertEqual(batchFallbackUsedIds, false, 'batch fallback maps responses by row index');
  sandbox.google.script.run = originalRun;
}

{
  const originalPopulateAdvancedOptions = sandbox.populateAdvancedOptions;
  const originalRenderQuickBrowseRail = sandbox.renderQuickBrowseRail_;
  const originalSyncSearchStatus = sandbox.syncSearchStatusPreviewFromForm_;
  const originalUpdateViewToggleButtons = sandbox.updateViewToggleButtons_;
  let populateCount = 0;
  let quickBrowseCount = 0;
  let searchStatusCount = 0;
  let viewToggleCount = 0;

  sandbox.populateAdvancedOptions = () => { populateCount++; };
  sandbox.renderQuickBrowseRail_ = () => { quickBrowseCount++; };
  sandbox.syncSearchStatusPreviewFromForm_ = () => { searchStatusCount++; };
  sandbox.updateViewToggleButtons_ = () => { viewToggleCount++; };

  sandbox.localStorage.removeItem('shumiLibrary.resultViewMode');
  vm.runInContext(`
    preferredResultViewMode = '';
    resultViewModeChangedLocally = false;
    currentViewMode = 'card';
    isCardView = true;
    lastResult = null;
  `, sandbox);
  sandbox.applyInitialSearchData_({
    suggest: { titles: ['初期化テスト'] },
    advancedOptions: { publishers: ['テスト出版社'] },
    previewIndex: [],
    userPreferences: { resultViewMode: 'list' }
  });

  assertEqual(vm.runInContext('currentViewMode', sandbox), 'list', 'initial data uses server view mode when storage is unset');
  assertEqual(vm.runInContext('isCardView', sandbox), false, 'initial data synchronizes card view state');
  assertEqual(populateCount, 1, 'initial data completes advanced-option initialization');
  assertEqual(quickBrowseCount, 1, 'initial data completes quick-browse initialization');
  assertEqual(searchStatusCount, 1, 'initial data completes search-status initialization');
  assertEqual(viewToggleCount, 1, 'initial data completes view-toggle initialization');

  sandbox.localStorage.setItem('shumiLibrary.resultViewMode', 'card');
  vm.runInContext(`
    preferredResultViewMode = '';
    resultViewModeChangedLocally = false;
  `, sandbox);
  sandbox.applyInitialSearchData_({ userPreferences: { resultViewMode: 'shelf' } });
  assertEqual(vm.runInContext('currentViewMode', sandbox), 'card', 'explicitly stored card mode takes priority over server preferences');

  sandbox.populateAdvancedOptions = originalPopulateAdvancedOptions;
  sandbox.renderQuickBrowseRail_ = originalRenderQuickBrowseRail;
  sandbox.syncSearchStatusPreviewFromForm_ = originalSyncSearchStatus;
  sandbox.updateViewToggleButtons_ = originalUpdateViewToggleButtons;
}

{
  const hostileSuggest = '<img src=x onerror="alert(1)">&"日本語';
  const expectedPlainText = '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&quot;日本語';
  const highlighted = sandbox.highlightMatch(hostileSuggest, 'img');

  assertEqual(sandbox.highlightMatch(hostileSuggest, ''), expectedPlainText, 'suggestion text escapes HTML without a query');
  assertEqual(sandbox.highlightMatch(hostileSuggest, '一致しない'), expectedPlainText, 'suggestion text escapes HTML without a match');
  assert(!highlighted.includes('<img'), 'suggestion text never emits an HTML image element');
  assert(!highlighted.includes('onerror="alert(1)"'), 'suggestion text never emits an event attribute');
  assert(highlighted.includes('&lt;'), 'suggestion text escapes angle brackets around a highlighted match');
  assert(highlighted.includes('<span class="highlight-match">img</span>'), 'suggestion text preserves safe match highlighting');
}

const mixedIndex = {
  title: sandbox.normalizeKana('葬送のフリーレン'),
  yomi: sandbox.normalizeKana('そうそうのふりーれん'),
  author: sandbox.normalizeKana('山田鐘人'),
  searchKey: sandbox.normalizeKana('葬送のフリーレン そうそうのふりーれん 山田鐘人'),
  publisher: '小学館',
  releasedYm: 202405,
  genres: {
    story: ['冒険'],
    theme: ['魔法'],
    mood: ['静か'],
    status: ['完結'],
    media: ['漫画', '小説']
  }
};

assert(sandbox.window.ShumiLibrarySearchMatcher.prepareKeyword('葬送')(mixedIndex), 'keywordMixedMatch_ matches title text');
assert(sandbox.window.ShumiLibrarySearchMatcher.prepareKeyword('そうそう')(mixedIndex), 'keywordMixedMatch_ matches yomi text');

const criteria = sandbox.buildClientSearchCriteria_({
  keyword: 'フリーレン',
  detailPublisher: '小学館',
  detailStory: '冒険',
  detailTheme: '魔法',
  detailMedia: '漫画',
  detailReleasedFromYear: '2024',
  detailReleasedFromMonth: '01',
  detailReleasedToYear: '2024',
  detailReleasedToMonth: '12'
});
assert(sandbox.matchesSearchCriteria_(mixedIndex, criteria), 'matchesSearchCriteria_ accepts matching criteria');
assert(
  sandbox.matchesSearchCriteria_(mixedIndex, sandbox.buildClientSearchCriteria_({ detailMedia: '小説' })),
  'client media search matches either series-level media slot'
);
assert(
  !sandbox.matchesSearchCriteria_(mixedIndex, sandbox.buildClientSearchCriteria_({ detailMedia: '絵本' })),
  'client media search rejects a nonmatching medium'
);

const missCriteria = sandbox.buildClientSearchCriteria_({
  keyword: 'フリーレン',
  detailPublisher: '講談社'
});
assert(!sandbox.matchesSearchCriteria_(mixedIndex, missCriteria), 'matchesSearchCriteria_ rejects nonmatching publisher');

const sensitiveIndex = {
  title: sandbox.normalizeKana('センシティブ本'),
  yomi: sandbox.normalizeKana('せんしてぃぶほん'),
  author: sandbox.normalizeKana('テスト作者'),
  searchKey: sandbox.normalizeKana('センシティブ本 せんしてぃぶほん テスト作者'),
  publisher: 'テスト出版社',
  releasedYm: 202401,
  isSensitive: true,
  genres: {
    story: [],
    theme: ['18禁', '恋愛'],
    mood: [],
    status: ['単巻'],
    media: ['漫画']
  }
};
assert(
  !sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailTheme: '恋愛' })
  ),
  'client genre search excludes 18禁 books when 18禁 is not explicitly selected'
);
assert(
  !sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailStatus: '単巻' })
  ),
  'client genre search with another category excludes 18禁 books when 題材=18禁 is not selected'
);
assert(
  !sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailMedia: '漫画' })
  ),
  'client media-only search excludes 18禁 books unless 題材=18禁 is selected'
);
assert(
  sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailMedia: '漫画', detailTheme: '18禁' })
  ),
  'client media search can include 18禁 books when 題材=18禁 is explicit'
);
assert(
  !sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailStory: '18禁' })
  ),
  'client story field cannot opt into 18禁 books because 18禁 belongs to the theme field'
);
assert(
  sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ detailTheme: '18禁' })
  ),
  'client genre search includes 18禁 books when 18禁 is explicitly selected'
);
assert(
  sandbox.matchesSearchCriteria_(
    sensitiveIndex,
    sandbox.buildClientSearchCriteria_({ keyword: 'センシティブ本' })
  ),
  'client keyword search keeps 18禁 books eligible because genres are not keyword-search fields'
);

vm.runInContext(`
PREVIEW_INDEX = [
  ${JSON.stringify(mixedIndex)},
  {
    title: normalizeKana('違う本'),
    yomi: normalizeKana('ちがうほん'),
    author: normalizeKana('別作者'),
    searchKey: normalizeKana('違う本 ちがうほん 別作者'),
    publisher: '講談社',
    releasedYm: 202301,
    genres: { story: ['日常'], theme: ['学園'], mood: ['明るい'], status: ['連載中'], media: ['小説'] }
  }
];
PREVIEW_INDEX_READY = true;
ADVANCED_OPTIONS = {
  publishers: ['小学館', '講談社'],
  storyGenres: ['冒険', '日常'],
  themeGenres: ['18禁', '魔法', '学園'],
  moodGenres: ['静か', '明るい'],
  statusGenres: ['完結', '連載中'],
  mediaGenres: ['漫画', '小説'],
  releaseYears: ['2023', '2024']
};
`, sandbox);

assertEqual(
  sandbox.countPreviewMatches_({ detailPublisher: '小学館', detailTheme: '魔法' }),
  1,
  'countPreviewMatches_ uses shared criteria'
);
assertEqual(
  sandbox.countPreviewMatches_({ detailMedia: '小説' }),
  2,
  'countPreviewMatches_ includes both slots in series-level media search'
);

const quickBrowseVariants = new Set();
for (let i = 0; i < 12; i++) {
  const items = sandbox.buildQuickBrowseItems_();
  assert(items.every(item => item.value !== '18禁'), 'quick browse excludes sensitive theme');
  quickBrowseVariants.add(items.map(item => `${item.config.field}:${item.value}`).join('|'));
}
assert(quickBrowseVariants.size >= 1, 'quick browse renders at least one valid variant');

const limitedGenreMeta = sandbox.getLimitedGenreMeta_([
  { category: 'story', name: '冒険' },
  { category: 'theme', name: '魔法' },
  { category: 'mood', name: '静か' },
  { category: 'media', name: '漫画' },
  { category: 'status', name: '完結' }
], 3);
assert(
  limitedGenreMeta.some(item => item.category === 'media') &&
    limitedGenreMeta.some(item => item.category === 'status'),
  'limited genre chips reserve one media and one status chip'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes("'detailMedia'"),
  'media changes trigger preview synchronization'
);
const mediaConditionChip = sandbox.buildSearchStatusChips_('advanced', { detailMedia: '漫画' })[0];
assert(
  mediaConditionChip && mediaConditionChip.key === 'detailMedia' && mediaConditionChip.removable,
  'media search renders a removable condition chip'
);

assert(
  sandbox.buildPopupBookLeadHtml_({ author: '<著者>', publisher: '出版社' }).includes('&lt;著者&gt;'),
  'popup lead escapes author text'
);
const popupLeadSearchHtml = sandbox.buildPopupBookLeadHtml_({ author: '著者名', publisher: '出版社名' });
assert(
  popupLeadSearchHtml.includes('data-detail-search-field="detailAuthor"') &&
    popupLeadSearchHtml.includes('data-detail-search-value="著者名"') &&
    popupLeadSearchHtml.includes('data-detail-search-field="detailPublisher"') &&
    popupLeadSearchHtml.includes('data-detail-search-value="出版社名"'),
  'popup lead exposes author and publisher as detail-search controls'
);
assert(
  searchScriptSource.includes('function applyBookMetadataSearch_') &&
    searchScriptSource.includes("detailPublisher: '出版社'") &&
    searchScriptSource.includes('rerunSearchWithParams_(') &&
    clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes('.popup-book-lead-search'),
  'author and publisher controls use the advanced search rerun route'
);
assert(
  modernModalStyleSource.includes('.popup-book-lead-search') &&
    modernModalStyleSource.includes('text-decoration: underline') &&
    modernModalStyleSource.includes('min-height: 0'),
  'popup metadata search controls remain compact and visibly actionable'
);
assertEqual(
  sandbox.normalizeBookMetadataSearchValue_('detailAuthor', '真白しらこ／著'),
  '真白しらこ',
  'author metadata search removes a display-only role suffix'
);
assertEqual(
  sandbox.normalizeBookMetadataSearchValue_('detailAuthor', '空知 英秋 大崎 知仁 1976-'),
  '空知 英秋 大崎 知仁',
  'author metadata search removes a display-only birth year suffix'
);
{
  const originalDocument = sandbox.document;
  const originalFunctions = {
    closeActiveBookPopup_: sandbox.closeActiveBookPopup_,
    clearSearchFormValuesForBrowse_: sandbox.clearSearchFormValuesForBrowse_,
    closeAdvancedSearchPanel_: sandbox.closeAdvancedSearchPanel_,
    syncSearchStatusPreviewFromForm_: sandbox.syncSearchStatusPreviewFromForm_,
    getAdvancedSearchParams_: sandbox.getAdvancedSearchParams_,
    rerunSearchWithParams_: sandbox.rerunSearchWithParams_
  };
  const detailPublisher = { value: '', options: [{ value: '出版社名' }] };
  const calls = [];
  sandbox.document = { getElementById(id) { return id === 'detailPublisher' ? detailPublisher : null; } };
  sandbox.closeActiveBookPopup_ = () => calls.push('closePopup');
  sandbox.clearSearchFormValuesForBrowse_ = () => calls.push('clear');
  sandbox.closeAdvancedSearchPanel_ = () => calls.push('closeAdvanced');
  sandbox.syncSearchStatusPreviewFromForm_ = () => calls.push('sync');
  sandbox.getAdvancedSearchParams_ = () => ({ detailPublisher: detailPublisher.value });
  sandbox.rerunSearchWithParams_ = (params, message) => calls.push({ params, message });
  sandbox.applyBookMetadataSearch_('detailPublisher', '出版社名');
  const rerunCall = calls.find(call => call && call.params);
  assert(
    detailPublisher.value === '出版社名' &&
      rerunCall &&
      rerunCall.params.detailPublisher === '出版社名' &&
      calls.includes('closePopup') &&
      calls.includes('clear'),
    'publisher click populates detailPublisher before rerunning search'
  );
  Object.assign(sandbox, originalFunctions);
  sandbox.document = originalDocument;
}
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function isBookPopupOpen_()') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('if (isBookPopupOpen_() && Array.isArray(popupData)'),
  'deferred detail refresh only rerenders an open popup'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('bookDetailInFlightCallbacks') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('settleBookDetailInFlight_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('bookDetailInFlightCallbacks.has(key)'),
  'deferred detail requests share in-flight identity fetches'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('bookDetailPersistentCachePayload') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('if (bookDetailPersistentCachePayload !== undefined)') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('bookDetailPersistentCachePayload = payload'),
  'persistent detail cache is memoized for the current app session'
);
assert(
  !clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('shumi-library:book-opened'),
  'book popup omits removed recent-book event'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes("document.querySelectorAll('[data-view-mode]')") &&
    clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes('setViewMode_(btn.dataset.viewMode') &&
    clientScriptSources[clientScriptFiles.indexOf('script.boot.js.html')].includes('mobile-dock-has-results') &&
    clientScriptSources[clientScriptFiles.indexOf('script.render.js.html')].includes("document.querySelectorAll('[data-view-mode]") &&
    clientScriptSources[clientScriptFiles.indexOf('script.render.js.html')].includes("btn.setAttribute('aria-pressed'"),
  'mobile dock view-mode controls are wired and synced'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function fetchPopupContextBookDetails_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function collectPopupContextDetailTargets_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function createPopupDeferredRenderBook_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function schedulePopupCurrentDetailRender_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function handlePopupContextBookDetailResult_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('POPUP_CURRENT_DETAIL_RENDER_DELAY_MS') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function requestBookDetailByStableIdentity_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("requestBookDetailTransport_('getBookDetailById', [book.bookId]") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function requestBookDetailsByStableIdentities_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("requestBookDetailTransport_('getBookDetailsByIds', [bookIds]") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("requestBookDetailTransport_('getBookDetailsByRowIndexes', [rowIndexes]") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("mode: 'currentOnly'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('forceCurrent: Boolean(popupOptions.forceCurrentDetailFetch)') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('deferCurrentApplyMs: deferCurrentDetailRender ? POPUP_CURRENT_DETAIL_RENDER_DELAY_MS : 0') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('bookDetailInFlightCallbacks.delete(key)') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function schedulePopupNeighborBookDetails_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("mode: 'neighborsOnly'"),
  'book popup fetches current details by stable ID with row-index fallback, can defer heavy rendering, and delays nearby prefetch'
);
const popupPriorityBooks = Array.from({ length: 9 }, (_, index) => ({
  title: `優先順位 ${index}`,
  rowIndex: index + 1,
  detailLoaded: false
}));
assertEqual(
  sandbox.collectPopupContextDetailTargets_(popupPriorityBooks[4], 4, popupPriorityBooks, { mode: 'all' })
    .map(target => target.index)
    .join(','),
  '4,5,3,6,2',
  'popup detail priority is current, then one book on each side, then two books on each side'
);
vm.runInContext(`
  var __previousPrefetchSetTimeout = window.setTimeout;
  var __prefetchTimerCallbacks = [];
  window.setTimeout = function(callback) {
    __prefetchTimerCallbacks.push(callback);
    return __prefetchTimerCallbacks.length;
  };
  var __allSearchBooks = Array.from({ length: 55 }, function(_, index) {
    return { title: '検索本 ' + index, rowIndex: index + 100, detailLoaded: false };
  });
  lastResult = __allSearchBooks;
  lastResultKind = 'search';
  syncSearchResultBookDetailPrefetch_(__allSearchBooks, lastResultKind);
  __prefetchTimerCallbacks.shift()();
  var __allSearchQueuedCount = bookDetailPrefetchQueue.length;
  var __allSearchQueuedFirst = bookDetailPrefetchQueue[0].title;
  var __allSearchQueuedLast = bookDetailPrefetchQueue[bookDetailPrefetchQueue.length - 1].title;
  clearSearchResultBookDetailPrefetch_();
  window.setTimeout = __previousPrefetchSetTimeout;
`, sandbox);
assertEqual(
  vm.runInContext('__allSearchQueuedCount', sandbox),
  40,
  'search synopsis prefetch respects the 40-book queue limit'
);
assertEqual(
  vm.runInContext('__allSearchQueuedFirst + "," + __allSearchQueuedLast', sandbox),
  '検索本 0,検索本 39',
  'bounded search synopsis prefetch preserves result order'
);
assert(
    clientScriptSources[clientScriptFiles.indexOf('script.images.js.html')].includes('function prefetchPopupNeighborCoverImages_') &&
      clientScriptSources[clientScriptFiles.indexOf('script.images.js.html')].includes('function prefetchBookCoverImage_') &&
      clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function schedulePopupNeighborCoverPrefetch_') &&
      clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('POPUP_NEIGHBOR_IMAGE_DELAY_MS') &&
      clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('popupImagePrefetchObjects'),
    'book popup preloads nearby cover images separately from detail prefetch'
  );
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function setShelfPopupPerformanceMode_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('shelf-popup-open') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function canRunBackgroundBookDetailPrefetch_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.search.js.html')].includes('setShelfPopupPerformanceMode_(false)'),
  'bookshelf popup hides heavy background painting and pauses generic prefetch work'
);
{
  const modalSource = clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')];
  const popupMoveStart = modalSource.indexOf('function popupMove(diff, options)');
  const popupMoveSource = popupMoveStart >= 0 ? modalSource.slice(popupMoveStart) : '';
  const renderNextIndex = popupMoveSource.indexOf('const renderNextPopup_ = function()');
  const showPopupIndex = popupMoveSource.indexOf('showPopup(popupData[popupIndex], popupIndex, popupData, popupSeriesContext');
  assert(
    popupMoveStart >= 0 &&
      modalSource.includes('function createPopupTransitionClone_') &&
      modalSource.includes('popup-transition-clone') &&
      modalSource.includes("popupContent.style.visibility = 'hidden';") &&
      modalSource.includes("popupContent.style.visibility = '';") &&
      popupMoveSource.includes('useTransitionClone') &&
      popupMoveSource.includes('renderNextPopup_();') &&
      !popupMoveSource.includes('window.requestAnimationFrame(renderNextPopup_)') &&
      renderNextIndex >= 0 &&
      showPopupIndex >= 0 &&
      renderNextIndex < showPopupIndex &&
      !popupMoveSource.includes('void popupContent.offsetWidth'),
    'popup navigation uses a transition clone and avoids forced reflow during swipe transition'
  );
  assert(
    popupMoveSource.includes('clearPopupNeighborDetailTimer_();') &&
      !popupMoveSource.includes('warmPopupNeighborDetails_(popupIndex, popupData);'),
    'popup navigation does not run nearby detail prefetch during swipe transition'
  );
}
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes("button.addEventListener('pointerup'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('function openShelfBook_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('showPopup(currentBook, originalIndex, data, null, { liftSource: button })'),
  'bookshelf book tiles have resilient tap-to-open detail handling'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('RESULT_RENDER_INITIAL_BOOK_LIMIT') &&
    clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('const RESULT_RENDER_INITIAL_BOOK_LIMIT = 12') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('function scheduleIncrementalResultRender_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('new window.IntersectionObserver') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('resetResultRenderQueue_();') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('deferred: Math.max(0, data.length - nextIndex)') &&
    !clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('data.forEach((book, idx) => {'),
  'card and list search results render incrementally without a result-count limit'
);
vm.runInContext(`
  var __previousCreateRenderElement = document.createElement;
  var __previousRenderRaf = window.requestAnimationFrame;
  var __previousRenderObserver = window.IntersectionObserver;
  var __renderRanges = [];
  var __renderObservers = [];
  function __createRenderNode() {
    return {
      children: [],
      parentNode: null,
      className: '',
      setAttribute() {},
      appendChild(child) {
        this.children.push(child);
        child.parentNode = this;
        return child;
      },
      removeChild(child) {
        this.children = this.children.filter(item => item !== child);
        child.parentNode = null;
      }
    };
  }
  document.createElement = function() { return __createRenderNode(); };
  window.requestAnimationFrame = function(callback) { callback(); };
  window.IntersectionObserver = function(callback) {
    this.callback = callback;
    __renderObservers.push(this);
  };
  window.IntersectionObserver.prototype.observe = function() {};
  window.IntersectionObserver.prototype.disconnect = function() {};

  var __incrementalResult = __createRenderNode();
  scheduleIncrementalResultRender_(
    __incrementalResult,
    Array.from({ length: 40 }, (_, index) => index),
    'card',
    function(start, end) { __renderRanges.push([start, end]); },
    null
  );
  __renderObservers[0].callback([{ isIntersecting: true }]);
  __renderObservers[1].callback([{ isIntersecting: true }]);
  __renderObservers[2].callback([{ isIntersecting: true }]);

  document.createElement = __previousCreateRenderElement;
  window.requestAnimationFrame = __previousRenderRaf;
  window.IntersectionObserver = __previousRenderObserver;
`, sandbox);
assertEqual(
  vm.runInContext('JSON.stringify(__renderRanges)', sandbox),
  JSON.stringify([[0, 12], [12, 24], [24, 36], [36, 40]]),
  'incremental result renderer keeps every result available in bounded chunks'
);

const groupedSearchPresentation = sandbox.buildSearchResultPresentation_([
  {
    title: 'フラジャイル 1',
    seriesKeyAuto: 'fragile',
    seriesSearchTitle: 'フラジャイル',
    genreMeta: [{ category: 'story', name: '医療' }, { category: 'status', name: '連載中' }]
  },
  { title: '単巻作品', seriesKeyAuto: '' },
  {
    title: 'フラジャイル 10',
    seriesKeyAuto: 'fragile',
    seriesSearchTitle: 'フラジャイル',
    genreMeta: [{ category: 'story', name: '医療' }, { category: 'theme', name: '仕事' }]
  },
  { title: '暫定本 A', seriesKeyAuto: '__extra__temporary', isExtraSeries: true },
  { title: 'フラジャイル 11', seriesKeyAuto: 'fragile', seriesSearchTitle: 'フラジャイル' },
  { title: '一冊だけ一致', seriesKeyAuto: 'single-match', seriesSearchTitle: '別シリーズ' },
  { title: '暫定本 B', seriesKeyAuto: '__extra__temporary', isExtraSeries: true }
]);
assertEqual(groupedSearchPresentation.seriesGroupCount, 1, 'search presentation counts grouped series');
assertEqual(groupedSearchPresentation.rawBookCount, 7, 'search presentation preserves raw matching book count');
assertEqual(groupedSearchPresentation.displayItemCount, 5, 'search presentation reduces only repeated valid series');
assertEqual(groupedSearchPresentation.entries[0].kind, 'series', 'first repeated series becomes one series result');
assertEqual(groupedSearchPresentation.entries[0].title, 'フラジャイル', 'series result uses canonical series title');
assertEqual(groupedSearchPresentation.entries[0].representativeBook.title, 'フラジャイル 1', 'series result uses first matching cover representative');
{
  const originalCreateElement = sandbox.document.createElement;
  const originalFrame = sandbox.window.requestAnimationFrame;
  const originalObserver = sandbox.window.MutationObserver;
  const frames = [];
  sandbox.window.requestAnimationFrame = callback => frames.push(callback);
  sandbox.window.MutationObserver = class { observe() {} disconnect() {} };
  function advanceFrame() {
    frames.splice(0).forEach(callback => callback());
  }
  const cover = { complete: true, naturalWidth: 300, naturalHeight: 430 };
  const frame = sandbox.__createRenderNode();
  Object.defineProperty(frame, 'firstElementChild', { get: () => frame.children[0] });
  const foil = { classList: createMutableClassList() };
  const side = sandbox.__createRenderNode();
  Object.defineProperty(side, 'firstElementChild', { get: () => side.children[0] });
  side.replaceChildren = () => { side.children = []; };
  const parts = { '.series-box-frame': frame, '.series-box-foil': foil, '.series-box-spines': side };
  const draws = [];
  sandbox.document.createElement = tag => {
    if (tag === 'canvas') return { getContext: () => ({ fillRect() {}, drawImage: image => draws.push(image) }) };
    assertEqual(tag, 'span', 'a box never creates additional cover images');
    return { isConnected: true, style: createStyle(), querySelector: selector => parts[selector], closest: () => null };
  };
  try {
    const title = '長い題名 <特別版> & 続編';
    function sampleBox(count) {
      const books = Array.from({ length: count }, (_, i) => ({
        bookId: 'v' + i, title: title + i, seriesKeyAuto: title, seriesCount: count
      }));
      const group = { key: title, books, representativeBook: books[0],
        seriesCountRevision: vm.runInContext('currentDatasetRevision', sandbox) };
      return sandbox.createSeriesBox_(cover, title, count, group);
    }
    const box = sampleBox(123);
    assertEqual(frame.children[0], cover, 'the box keeps the existing representative image');
    assertEqual(foil.textContent, title, 'foil lettering uses unparsed text');
    box.finishCover(cover, { label: 'Hanmoto600' });
    advanceFrame();
    assertEqual(draws.length, 0, 'a settled cover gets a frame before the spine canvas');
    advanceFrame();
    assertEqual(draws.length, 1, 'long series never repeat the one available cover');
    assertEqual(draws[0], cover, 'the matching spine samples the displayed jacket');
    assertEqual(side.children.length, 1, 'the spine strip uses one canvas');
    box.finishCover(cover, { label: 'NO_IMAGE', detail: 'SensitiveHidden' });
    assertEqual(side.children.length, 0, 'hidden covers leave no spine artwork');
    box.finishCover(cover, { generated: true });
    assertEqual(draws.length, 1, 'hidden and generated covers are never sampled');

    // Test both the height-limited and narrow, width-limited tile layouts.
    function spineSize(stage) {
      const value = name => parseFloat(stage.style.getPropertyValue(name));
      const fraction = (1 - value('--case-face') / 100) * value('--case-stripe') / 100;
      return ['--case-ratio', '--case-fit'].map(name => (value(name) * fraction).toFixed(6));
    }
    for (const count of [2, 3, 5, 8, 9, 10, 11, 100]) {
      const sample = sampleBox(count);
      const previous = draws.length;
      sample.finishCover(cover, { label: 'Manual' });
      advanceFrame();
      advanceFrame();
      assertEqual(draws.length - previous, 1, 'one distinct jacket is available');
      assertEqual(side.children.at(-1).width, Math.min(count, 10) * 11, 'side depth is capped at ten slots');
      assertEqual(spineSize(sample.stage).join(','), spineSize(box.stage).join(','), 'constant spine thickness for ' + count + ' books');
    }
  } finally {
    sandbox.document.createElement = originalCreateElement;
    sandbox.window.requestAnimationFrame = originalFrame;
    sandbox.window.MutationObserver = originalObserver;
  }
}
{
  // Simulate measured layout with two units of height per gold line.
  function sample(title, width) {
    const name = { textContent: title, classList: createMutableClassList(),
      clientWidth: 10, scrollWidth: 10, clientHeight: 2, scrollHeight: Math.ceil(title.length / 10) };
    const face = { classList: createMutableClassList() };
    const foil = {
      parentElement: face, clientWidth: width, clientHeight: 4,
      set className(value) {
        this.classList = createMutableClassList();
        this.classList.add(...value.split(' '));
      },
      get scrollWidth() {
        if (this.classList.contains('stacked')) return this.clientWidth;
        return this.textContent.length + (this.classList.contains('tight') ? 0 : 2);
      },
      get scrollHeight() {
        return this.textContent.split('\n').reduce((height, line) =>
          height + 2 * Math.ceil(line.length / this.clientWidth), 0);
      }
    };
    const stage = { isConnected: true, querySelector: () => foil, nextElementSibling: { querySelector: () => name } };
    return { stage, foil, name, face };
  }
  const short = sample('星空', 8);
  const tight = sample('春夏秋冬の物語', 8);
  const long = sample('遠い夜空をめぐる旅の記録', 8);
  const paired = sample('星座図鑑 : 夜の星を探す', 8);
  const subtitle = sample('星座図鑑 : これは一行にも二行にもおさまらないとても長い副題のついた本です', 8);
  const word = sample('Time:Keeperと夜の本棚', 6);
  const samples = [short, tight, long, paired, subtitle, word];
  sandbox.fitSeriesBoxTitles_(samples.map(item => item.stage));
  assert(!short.foil.classList.contains('compact'), 'short titles retain the stars');
  assert(tight.foil.classList.contains('tight') && !tight.face.classList.contains('two-lines'), 'tighten first');
  assert(long.face.classList.contains('two-lines'), 'a long title uses the two-line jacket position');
  assertEqual(paired.foil.textContent, '星座図鑑\n夜の星を探す', 'keep a subtitle that fits on its own line');
  assertEqual(subtitle.foil.textContent, '星座図鑑', 'use the main title when the subtitle cannot fit');
  assert(!subtitle.face.classList.contains('two-lines'), 'a short main title restores the single-line jacket position');
  assert(subtitle.name.classList.contains('series-title-extended'), 'the full name gets a third line only if clipped');
  assertEqual(word.foil.textContent, word.name.textContent, 'a colon in a name is not a subtitle separator');
  subtitle.foil.clientWidth = 60;
  subtitle.name.scrollHeight = 2;
  sandbox.fitSeriesBoxTitles_([subtitle.stage]);
  assertEqual(subtitle.foil.textContent, subtitle.name.textContent, 'fit from the complete name again on resize');
  assert(!subtitle.name.classList.contains('series-title-extended'), 'remove unneeded title expansion on resize');
}
{
  const originalPwa = sandbox.window.ShumiLibraryPwa;
  const url = sandbox.seriesSpineThumbnailUrl_;
  const prefix = 'https://thumbnail.image.rakuten.co.jp/@0_mall/book/cabinet/';
  const book = { isbn: '9784088736235', fallbackImageSource: 'RakutenBooks',
    fallbackImg: prefix + '6235/9784088736235_1_2.jpg?_ex=600x600' };
  try {
    sandbox.window.ShumiLibraryPwa = { isPwaShell: false };
    assertEqual(url(book), '', 'no automatic series requests outside the PWA');
    sandbox.window.ShumiLibraryPwa.isPwaShell = true;
    assertEqual(url(book), prefix + '6235/9784088736235_1_2.jpg?_ex=120x120', 'resize the current registered cover');
    assertEqual(url({ ...book, fallbackImg: prefix + '0887/08873623.jpg?_ex=600x600' }),
      prefix + '0887/08873623.jpg?_ex=120x120', 'legacy eight-digit Japanese cover');
    for (const fallbackImg of ['', prefix + '0887/08873632.jpg', 'https://example.test/9784088736235.jpg']) {
      assertEqual(url({ ...book, fallbackImg }), 'https://img.hanmoto.com/bd/img/9784088736235_200.jpg',
        'do not guess a provider URL or use a different book');
    }
    for (const props of [{ isSensitive: true }, { fallbackImageSource: 'Manual' },
      { img: 'https://example.test/custom.jpg' }, { isbn: '9784088736236' }]) {
      assertEqual(url({ ...book, ...props }), '', 'automatic spine requests require an eligible public ISBN cover');
    }
  } finally {
    sandbox.window.ShumiLibraryPwa = originalPwa;
  }
}
assertEqual(
  groupedSearchPresentation.entries[0].genreMeta.map(item => `${item.category}:${item.name}`).join(','),
  'story:医療,status:連載中,theme:仕事',
  'series result merges unique genres from matching volumes'
);
{
  const coverBooks = [
    { bookId: 'book-azkaban', title: 'ハリー・ポッターとアズカバンの囚人', seriesKeyAuto: 'harry', seriesSearchTitle: 'ハリー・ポッターシリーズ', seriesCount: 7, seriesOrder: 30, img: 'azkaban.jpg' },
    { title: '対象外 1', seriesKeyAuto: 'other', seriesCount: 2 },
    { bookId: 'book-stone', title: 'ハリー・ポッターと賢者の石', seriesKeyAuto: 'harry', seriesSearchTitle: 'ハリー・ポッターシリーズ', seriesCount: 7, seriesOrder: 10, img: 'stone.jpg', fallbackImg: 'stone-fallback.jpg' },
    { title: '対象外 2', seriesKeyAuto: 'other', seriesCount: 2 },
    { bookId: 'book-new', title: '未登録の新刊', seriesKeyAuto: 'harry', seriesCount: 7, seriesOrder: null }
  ];
  const before = JSON.stringify(coverBooks);
  const presentation = sandbox.buildSearchResultPresentation_(coverBooks);
  const group = presentation.entries[0];
  assertEqual(group.representativeBook.bookId, 'book-stone', 'series cover selects the book with the smallest configured order');
  assertEqual(group.representativeBook.img, 'stone.jpg', 'series cover uses the selected book image');
  assertEqual(group.representativeBook.fallbackImg, 'stone-fallback.jpg', 'series cover retains the selected book fallback image');
  assertEqual(group.originalIndex, 0, 'changing representative does not move the series group');
  assertEqual(group.matchCount, 3, 'representative selection preserves matching count');
  assertEqual(group.ownedCount, 7, 'representative selection preserves owned count');
  assertEqual(group.books.map(book => book.bookId).join(','), 'book-azkaban,book-stone,book-new', 'representative selection preserves matching book order');
  assertEqual(presentation.entries[1].representativeBook.title, '対象外 1', 'unconfigured series retains its representative');
  assertEqual(JSON.stringify(coverBooks), before, 'representative selection does not mutate search books');
  const basic = order => ({ title: 'First match', seriesKeyAuto: 'ordered', seriesCount: 2, seriesOrder: order });
  for (const missing of [undefined, null, '', '0', NaN, Infinity]) {
    const entry = sandbox.buildSearchResultPresentation_([basic(missing), { ...basic(null), title: 'Second match' }]).entries[0];
    assertEqual(entry.representativeBook.title, 'First match', 'invalid or absent order keeps the previous representative');
  }
  for (const number of [0, -1, 0.5]) {
    const entry = sandbox.buildSearchResultPresentation_([basic(null), { ...basic(number), title: 'Ordered match' }]).entries[0];
    assertEqual(entry.representativeBook.title, 'Ordered match', 'finite order outranks an unregistered cover candidate');
  }
  const tied = sandbox.buildSearchResultPresentation_([basic(10), { ...basic(10), title: 'Second match' }]).entries[0];
  assertEqual(tied.representativeBook.title, 'First match', 'tied cover orders preserve the existing baseline');
}
const staticSeriesChips = sandbox.buildGenreChips(
  { genreMeta: groupedSearchPresentation.entries[0].genreMeta },
  { limit: 3, interactive: false }
);
assert(staticSeriesChips.includes('<span class="genre-chip"'), 'series genres render as non-interactive chips inside the series button');
assert(!staticSeriesChips.includes('<button'), 'series genres avoid nested buttons');
assertEqual(
  groupedSearchPresentation.entries[0].books.map(book => book.title).join(','),
  'フラジャイル 1,フラジャイル 10,フラジャイル 11',
  'series result keeps only matching books in original search order'
);
assertEqual(groupedSearchPresentation.entries[3].kind, 'book', 'single matching series remains a direct book result');
assertEqual(
  groupedSearchPresentation.entries.filter(entry => entry.book && entry.book.isExtraSeries).length,
  2,
  'temporary series keys remain separate book results'
);

vm.runInContext(`
  searchStatusState.mode = 'result';
  searchStatusState.resultCount = 7;
  searchStatusState.seriesGroupCount = 1;
`, sandbox);
assertEqual(sandbox.getSearchStatusCountText_(), '1シリーズ・7冊', 'search status shows series and raw book counts');

{
  const modalSource = clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')];
  const searchSeriesStart = modalSource.indexOf('function showSearchResultSeriesPanel_(group, returnBook)');
  const nextSeriesFunction = modalSource.indexOf('function showSeriesPanel(', searchSeriesStart);
  const searchSeriesSource = searchSeriesStart >= 0 && nextSeriesFunction > searchSeriesStart
    ? modalSource.slice(searchSeriesStart, nextSeriesFunction)
    : '';
  assert(
    searchSeriesSource.includes('sortSeriesBooksForDisplay_(Array.isArray(seriesBooks)') &&
      searchSeriesSource.includes("kind: 'search-result'") &&
      searchSeriesSource.includes('showPopup(book, idx, items') &&
      searchSeriesSource.includes('setupBookImageElement_') &&
      searchSeriesSource.includes('fetchSeriesBooks_(group.key || sourceBook.seriesKeyAuto,'),
    'search-result series popup expands by stable series key and preserves the return context'
  );
  assert(
    modalSource.includes("seriesContext.kind === 'search-result'") &&
      modalSource.includes('showSearchResultSeriesPanel_(seriesContext.group, book);'),
    'book detail returns to the full series popup opened from search'
  );
}
assert(
  searchScriptSource.includes("lastResultKind = 'search';") &&
    searchScriptSource.includes("lastResultKind = 'random';") &&
    searchScriptSource.includes("lastResultKind = 'shelf';"),
  'result kind keeps search grouping out of random and bookshelf views'
);
{
  const modalSource = clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')];
  const popupStart = modalSource.indexOf('function showPopup(');
  const popupEnd = modalSource.indexOf('const locationMap =', popupStart);
  const popupMarkupSource = popupStart >= 0 && popupEnd > popupStart
    ? modalSource.slice(popupStart, popupEnd)
    : '';
  assert(
    popupMarkupSource.includes('buildGenreChips(renderBook)') &&
      popupMarkupSource.includes('popup-book-location') &&
      popupMarkupSource.includes('<section class="popup-book-bibliography"') &&
      !popupMarkupSource.includes('popup-summary-section') &&
      !popupMarkupSource.includes('<details class="popup-book-bibliography"'),
    'book front keeps local genres and location, shows bibliography permanently, and reserves synopsis for the back'
  );
  assert(
    modalSource.includes('if (targetBook.detailLoaded !== false) return;'),
    'popup does not recursively reapply cached details to an already-loaded book'
  );
  assert(!modalSource.includes('popup-detail-skeleton-chip-row'), 'popup loading skeleton no longer impersonates unavailable genres');
  assert(modalSource.includes('あらすじを読み込んでいます'), 'popup loading copy describes the deferred synopsis precisely');
  assert(
    searchScriptSource.includes("typeof syncBookDetailCacheRevision_ === 'function'") &&
      searchScriptSource.includes('pendingBookDetailCacheRevision = revision;') &&
      modalSource.includes('if (pendingBookDetailCacheRevision)') &&
      modalSource.includes('syncBookDetailCacheRevision_(queuedRevision);'),
    'fast local-index readiness queues detail-cache revision sync until the modal script is loaded'
  );
}
{
  const immediateSeriesLinks = sandbox.buildImmediateBookSearchLinks_({
    title: 'ヤニねこ 2',
    seriesSearchTitle: 'ヤニねこ',
    seriesCount: 4,
    isExtraSeries: false,
    detailLoaded: false
  });
  assert(
    immediateSeriesLinks.googleUrl.includes(encodeURIComponent('ヤニねこ')) &&
      !immediateSeriesLinks.googleUrl.includes(encodeURIComponent('ヤニねこ 2')),
    'deferred book details build new-release links immediately from the canonical series title'
  );
  assert(
    sandbox.buildExternalLinksHtml({
      title: 'ヤニねこ 2',
      seriesSearchTitle: 'ヤニねこ',
      seriesCount: 4,
      isExtraSeries: false,
      detailLoaded: false
    }).includes('Googleで新刊検索'),
    'popup renders new-release actions before synopsis details finish loading'
  );
  const immediateExtraLinks = sandbox.buildImmediateBookSearchLinks_({
    title: '画集 完全版',
    seriesSearchTitle: '通常シリーズ',
    seriesCount: 3,
    isExtraSeries: true
  });
  assert(
    immediateExtraLinks.amazonUrl.includes(encodeURIComponent('画集 完全版')) &&
      !immediateExtraLinks.amazonUrl.includes(encodeURIComponent('通常シリーズ')),
    'extra-series books keep their individual title in immediate external searches'
  );
}
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('observeBookDetailPrefetch_(button, book)') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function scheduleBookDetailPrefetchQueue_'),
  'visible shelf books can prefetch details through the background queue'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('const BOOK_DETAIL_PREFETCH_BATCH_SIZE = 12') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('function syncSearchResultBookDetailPrefetch_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("kind === 'search' || kind === 'random'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('bookDetailPrefetchQueue.length >= BOOK_DETAIL_PREFETCH_QUEUE_LIMIT') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('syncSearchResultBookDetailPrefetch_(data, lastResultKind);'),
  'normal and random searches retain batched synopsis prefetch with a bounded queue'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('if (!canRunBackgroundBookDetailPrefetch_()) return;') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('removeBookDetailPrefetchItems_(requestTargets.map(target => target.book));') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("mode: 'currentOnly'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("mode: 'neighborsOnly'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('const POPUP_DETAIL_PREFETCH_RADIUS = 2') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('resumeBookDetailPrefetchQueue_();'),
  'open popup prioritizes the current book and two neighbors on each side before resuming the background queue'
);
assert(
  !clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('buildSeriesListMetaHtml_') &&
    !clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('series-list-meta'),
  'series panel rows show only the volume number and title'
);
assertEqual(
  sandbox.getSeriesListBadgeLabel_({ title: "アメデオ旅行記 = Amedeo's Travels. 下", volume: 0 }, 0),
  '下',
  'series panel uses the actual lower-volume label instead of its list position'
);
assertEqual(
  sandbox.getSeriesListBadgeLabel_({ title: '通常シリーズ 3', volume: 3 }, 2),
  '03',
  'series panel keeps zero-padded numeric volume labels'
);
assertEqual(
  sandbox.sortSeriesBooksForDisplay_([
    { title: "アメデオ旅行記 = Amedeo's Travels. 下" },
    { title: "アメデオ旅行記 = Amedeo's Travels. 上" }
  ]).map(book => sandbox.getSeriesPartLabel_(book)).join(','),
  '上,下',
  'series panel orders upper and lower volumes naturally'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('data-series-label=') &&
    modernModalStyleSource.includes('content: attr(data-series-label)') &&
    !modernModalStyleSource.includes('counter(series-item'),
  'series panel renders data-derived badge labels instead of ordinal counters'
);
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.state.js.html')].includes('bookshelfPendingRestoreScroll') &&
    clientScriptSources[clientScriptFiles.indexOf('script.shelf.js.html')].includes('restoreBookshelfScrollAfterRender_') &&
    clientScriptSources[clientScriptFiles.indexOf('script.search.js.html')].includes('bookshelfPendingRestoreScroll = !destinationId && Boolean(opt.restoreScroll)'),
  'bookshelf scroll restore waits for rendering and never overrides a book selected on the map'
);
{
  const modalSource = clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')];
  assert(!/overlay\.on(?:touchstart|touchmove|touchend|pointerdown|pointermove|pointerup|mousedown|mousemove|mouseup)\s*=\s*function/.test(modalSource), 'details and enlarged covers do not register navigation or close gestures');
  assert(!modalSource.includes('getPopupManualScrollTop_'), 'detail scrolling is native');
  sandbox.window.getSelection = () => ({ isCollapsed: true });
  assert(sandbox.shouldHandlePopupArrowKey_({}), 'unmodified arrow keys navigate');
  for (const key of ['shiftKey', 'ctrlKey', 'altKey', 'metaKey', 'isComposing', 'defaultPrevented']) {
    assert(!sandbox.shouldHandlePopupArrowKey_({ [key]: true }), `${key} preserves text and browser operations`);
  }
  sandbox.window.getSelection = () => ({ isCollapsed: false });
  assert(!sandbox.shouldHandlePopupArrowKey_({}), 'selected text prevents arrow navigation');
  sandbox.window.getSelection = () => ({ isCollapsed: true });
  assert(!sandbox.shouldHandlePopupArrowKey_({ target: { closest: () => ({}) } }), 'editable controls retain arrow keys');
}
{
  sandbox.window.scrollY = 384;
  sandbox.window.lastScrollTo = null;
  let focusedVisibleShelfBook = false;
  sandbox.document.activeElement = {
    isConnected: true,
    focus() { focusedVisibleShelfBook = !sandboxBodyClassList.contains('shelf-popup-open'); }
  };
  sandbox.setShelfPopupPerformanceMode_(true);
  sandbox.setPopupModalOpen_(true);
  assert(sandboxBodyClassList.contains('modal-open'), 'popup scroll lock fixes the page body while details are open');
  assert(sandboxRootClassList.contains('modal-open'), 'popup scroll lock also blocks root-page overscroll');
  assertEqual(sandboxBodyStyle.getPropertyValue('--modal-scroll-lock-y'), '-384px', 'popup scroll lock preserves the page offset');
  sandbox.setPopupModalOpen_(false);
  assert(focusedVisibleShelfBook, 'the shelf is visible when focus returns to the original book');
  delete sandbox.document.activeElement;
  assert(!sandboxBodyClassList.contains('modal-open'), 'popup scroll lock releases the page body when details close');
  assert(!sandboxRootClassList.contains('modal-open'), 'popup scroll lock releases the root page when details close');
  assertEqual(sandbox.window.lastScrollTo.top, 384, 'popup scroll lock restores the original page offset');
}
assert(
  clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("'popup-commit-next'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes("'popup-no-rise'") &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('renderNextPopup_();') &&
    !clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('window.requestAnimationFrame(renderNextPopup_)') &&
    clientScriptSources[clientScriptFiles.indexOf('script.modal.js.html')].includes('deferCurrentDetailRender: Boolean(transitionClone)') &&
    modernModalStyleSource.includes('#image-popup-content.is-dragging') &&
    fs.readFileSync(path.join(root, 'style.legacy-modal.css.html'), 'utf8').includes('@keyframes popup-commit-next'),
  'book popup commits swipe direction before changing books without restarting the entry animation'
);

const cachedShelfBook = sandbox.sanitizeBookshelfCacheBook_({
  rowIndex: 12,
  detailLoaded: true,
  title: '棚の本',
  isbn: '9780000000000',
  shelf: '①-上',
  location: '1',
  isSensitive: true,
  summary: '保存しない',
  yomi: 'たなのほん',
  publisher: '棚の出版社',
  author: '保存する著者 | 関係者',
  contributors: ['保存する著者', '関係者'],
  volume: 4
});
assertEqual(cachedShelfBook.detailLoaded, false, 'bookshelf cache keeps details deferred');
assertEqual(cachedShelfBook.title, '棚の本', 'bookshelf cache keeps title');
assertEqual(cachedShelfBook.yomi, 'たなのほん', 'bookshelf cache keeps available reading');
assertEqual(cachedShelfBook.publisher, '棚の出版社', 'bookshelf cache keeps available publisher');
assert(!('summary' in cachedShelfBook), 'bookshelf cache excludes summaries');
assertEqual(cachedShelfBook.author, '保存する著者 | 関係者', 'bookshelf cache preserves raw author needed by fallback cover');
assertEqual(cachedShelfBook.contributors.length, 2, 'bookshelf cache preserves contributor names');
assertEqual(cachedShelfBook.volume, 4, 'bookshelf cache preserves known volume');

sandbox.writeBookshelfCache_([cachedShelfBook]);
const shelfCache = sandbox.readBookshelfCache_();
assert(shelfCache && Array.isArray(shelfCache.books), 'bookshelf cache can be read back');
assertEqual(shelfCache.books.length, 1, 'bookshelf cache preserves book count');
assertEqual(shelfCache.books[0].detailLoaded, false, 'bookshelf cache read keeps detail deferred');

const shelfCacheChips = sandbox.buildSearchStatusChips_('shelf', { source: 'cache', refreshing: true });
assert(
  shelfCacheChips.some(chip => chip.key === 'bookshelfCache' && chip.className === 'cache'),
  'shelf status shows cache source'
);
assert(
  shelfCacheChips.some(chip => chip.key === 'bookshelfRefreshing' && chip.className === 'sync'),
  'shelf status shows background refresh'
);
const shelfNetworkChips = sandbox.buildSearchStatusChips_('shelf', { source: 'network' });
assert(
  shelfNetworkChips.some(chip => chip.key === 'bookshelfNetwork' && chip.label === '更新済み'),
  'shelf status shows network refresh complete'
);

vm.runInContext(`
currentViewMode = 'shelf';
isShelfImmersiveMode = true;
lastResult = [{ title: '棚の本' }];
window.scrollY = 480;
saveCurrentBookshelfScroll_();
`, sandbox);
const shelfScrollState = sandbox.readBookshelfScrollState_();
assert(shelfScrollState && shelfScrollState.scrollY === 480, 'bookshelf scroll state can be restored');

vm.runInContext(`
hydratePreferredResultViewMode_('shelf');
currentViewMode = 'shelf';
resetViewModeForNewResults_();
`, sandbox);
assertEqual(
  vm.runInContext('currentViewMode', sandbox),
  'card',
  'new results fall back to card when previous/preferred mode is shelf'
);

vm.runInContext(`
hydratePreferredResultViewMode_('list');
currentViewMode = 'list';
resetViewModeForNewResults_();
`, sandbox);
assertEqual(
  vm.runInContext('currentViewMode', sandbox),
  'list',
  'new results preserve non-shelf preferred mode'
);

function createClassList() {
  const values = new Set();
  return {
    add(value) {
      values.add(value);
    },
    remove(value) {
      values.delete(value);
    },
    contains(value) {
      return values.has(value);
    }
  };
}

function createElement() {
  const attributes = {};
  return {
    style: {},
    classList: createClassList(),
    hidden: false,
    textContent: '',
    setAttribute(name, value) {
      attributes[name] = String(value);
    },
    getAttribute(name) {
      return attributes[name];
    }
  };
}

const spinnerElements = {
  'spinner-overlay': createElement(),
  'spinner-label': createElement(),
  'spinner-detail': createElement()
};

sandbox.document.getElementById = function getElementById(id) {
  return spinnerElements[id] || null;
};
sandbox.document.querySelector = function querySelector(selector) {
  return selector === '.spinner-label' ? spinnerElements['spinner-label'] : null;
};

vm.runInContext("showSpinner('本棚を探しています', { kind: 'search' });", sandbox);
assertEqual(spinnerElements['spinner-overlay'].style.display, 'flex', 'showSpinner displays overlay');
assertEqual(spinnerElements['spinner-label'].textContent, '本棚を探しています', 'showSpinner sets label');
assertEqual(
  spinnerElements['spinner-detail'].textContent,
  'タイトル・著者・関係者・読みから候補を集めています',
  'showSpinner sets default detail for kind'
);
assert(spinnerElements['spinner-overlay'].classList.contains('spinner-kind-search'), 'showSpinner sets kind class');
assertEqual(spinnerElements['spinner-overlay'].getAttribute('aria-busy'), 'true', 'showSpinner marks overlay busy');

vm.runInContext('hideSpinner();', sandbox);
assertEqual(spinnerElements['spinner-overlay'].style.display, 'none', 'hideSpinner hides overlay');
assertEqual(spinnerElements['spinner-detail'].textContent, '', 'hideSpinner clears detail');
assert(spinnerElements['spinner-detail'].hidden, 'hideSpinner hides detail');
assert(
  !spinnerElements['spinner-overlay'].classList.contains('spinner-kind-search'),
  'hideSpinner clears kind class'
);
assertEqual(spinnerElements['spinner-overlay'].getAttribute('aria-busy'), 'false', 'hideSpinner clears busy state');

vm.runInContext("showSpinner('この入口の棚を開いています', getSearchSpinnerOptions_({ detailStory: 'ファンタジー' }, 'この入口の棚を開いています'));", sandbox);
assertEqual(
  spinnerElements['spinner-detail'].textContent,
  '選んだ入口に合う本を集めています',
  'quick browse uses browse spinner detail'
);


// Suggestions preserve an explicit volume query and do not spend all six slots on volumes.
vm.runInContext(`SUGGEST_DATA = { titles: ['フラジャイル 1','フラジャイル 10','フラジャイル 11'], seriesTitles: ['フラジャイル'], yomis: ['ふらじゃいる 1','ふらじゃいる 10'], authors: [] };`, sandbox);
assertEqual(sandbox.suggest('フラジャ', 'keyword').join('|'), 'フラジャイル', 'series and reading variants collapse into one suggestion');
assertEqual(sandbox.suggest('フラジャイル 1', 'detailTitle').length, 3, 'explicit volume input keeps matching volumes');
vm.runInContext(`SUGGEST_DATA = {titles: Array.from({length:20}, (_,i) => '候補' + i), yomis:[], authors:[]};`, sandbox);
assertEqual(sandbox.suggest('候補', 'keyword').length, 6, 'suggestions stay bounded');
assert(sandbox.isSearchCompositionEvent_({isComposing:true}), 'composition Enter is ignored');
assert(sandbox.isSearchCompositionEvent_({keyCode:229}), 'IME compatibility key code is ignored');
assert(sandbox.isSearchCompositionEvent_({target:{dataset:{composing:'true'}}}), 'composition lifecycle also protects selection keys');
assert(!sandbox.isSearchCompositionEvent_({key:'Enter'}), 'ordinary Enter can search');
assertEqual(sandbox.getSeriesVolumeLabel_({volume:10,title:'シリーズ 10'}), '10巻', 'volume label uses actual number');
assertEqual(sandbox.getSeriesVolumeLabel_({volume:0,title:'旅行記 下'}), '下巻', 'part label takes precedence');
assertEqual(sandbox.getSeriesVolumeLabel_({volume:0,title:'番外編'}), '番外編', 'unknown volume does not invent a number');
assert(sandbox.buildPopupBibliographyHtml_({isbn:'<unsafe>',price:'660円'}).includes('&lt;unsafe&gt;'), 'bibliography escapes source values');
require('./check-popup-card-flip')()
  .then(require('./check-deferred-spines'))
  .then(() => console.log('client js checks ok'))
  .catch(error => { console.error(error); process.exitCode = 1; });
