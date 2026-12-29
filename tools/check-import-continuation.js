const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const files = [
  'config.js', 'コード.js', 'LibraryEdits.js', 'NewBookImport.js',
  'あらすじ取得_Main.js', 'あらすじ取得_kobo.js', 'Web画像取得.js'
];
const source = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
const retryHandler = 'retryLibraryEdits_';
const stoppedEditKey = 'library.edit.pending.v1.stopped-fixture';
const activeEditKey = 'library.edit.pending.v1.active-fixture';
const uuid = id => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;
const coverUrl = isbn => `https://covers.example.invalid/${isbn}.jpg`;
const manualCoverUrl = 'https://manual.example.invalid/cover.jpg';

// Keep the real import stages, stale-row guards and edit worker. Replace only
// Apps Script services, external lookups, cache and derived registry work.
function fixture({ bookCount = 50, triggerLag = 0, synopsisOnly = false, manualFirst = false } = {}) {
  const properties = new Map();
  const unrelatedTrigger = { getHandlerFunction: () => 'unrelatedWorker', getUniqueId: () => 'unrelated' };
  const triggers = [unrelatedTrigger];
  const errors = [];
  const logs = [];
  let now = Date.UTC(2026, 0, 1);
  let nextId = 100;
  const lock = () => {
    let held = false;
    return {
      tryLock() {
        if (held) return false;
        held = true;
        return true;
      },
      hasLock: () => held,
      releaseLock() {
        assert.equal(held, true, 'cannot release an unheld fixture lock');
        held = false;
      }
    };
  };
  const scriptLock = lock();
  const documentLock = lock();
  const userLock = lock();
  const propertyStore = {
    getProperty: key => properties.get(key) ?? null,
    getProperties: () => Object.fromEntries(properties),
    setProperty: (key, value) => properties.set(key, String(value)),
    setProperties(values) {
      for (const [key, value] of Object.entries(values)) this.setProperty(key, value);
      return this;
    },
    deleteProperty: key => properties.delete(key)
  };
  const messages = [];
  const spreadsheet = { getId: () => 'import-fixture-spreadsheet', toast(message) { messages.push(message); } };
  const validation = {
    requireValueInList: () => validation,
    setAllowInvalid: () => validation,
    build: () => ({})
  };
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    console: { log: message => logs.push(String(message)), warn() {}, error: (...args) => errors.push(args.map(String).join(' ')) },
    PropertiesService: { getScriptProperties: () => propertyStore },
    LockService: {
      getScriptLock: () => scriptLock,
      getDocumentLock: () => documentLock,
      getUserLock: () => userLock
    },
    SpreadsheetApp: {
      getActive: () => spreadsheet,
      getActiveSpreadsheet: () => spreadsheet,
      newDataValidation: () => validation,
      flush() {}
    },
    Utilities: { getUuid: () => uuid(++nextId), sleep: ms => { now += ms; } },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger(trigger) {
        assert.notEqual(trigger, unrelatedTrigger, 'another worker must retain its trigger');
        assert.ok(triggers.includes(trigger));
        triggers.splice(triggers.indexOf(trigger), 1);
      },
      newTrigger(handler) {
        assert.equal(handler, retryHandler);
        let delay;
        const builder = {
          timeBased: () => builder,
          after(ms) { delay = ms; return builder; },
          create() {
            assert.ok(delay > 0, 'retry must be a delayed one-shot trigger');
            const id = String(++nextId);
            const trigger = { getHandlerFunction: () => handler, getUniqueId: () => id, delay, due: now + delay + triggerLag };
            triggers.push(trigger);
            return trigger;
          }
        };
        return builder;
      }
    }
  });
  vm.runInContext(source, context);
  const config = vm.runInContext('CONFIG', context);
  const col = config.COL;
  const makeRow = () => ({ values: Array(col.MAX).fill(''), notes: Array(col.MAX).fill('') });
  const header = makeRow();
  const books = Array.from({ length: bookCount }, (_, index) => {
    const id = index + 1;
    const base = `9784000000${String(id).padStart(2, '0')}`;
    const check = (10 - [...base].reduce((sum, digit, position) =>
      sum + Number(digit) * (position % 2 ? 3 : 1), 0) % 10) % 10;
    return { id, uuid: uuid(id), isbn: base + check, title: `検証用書籍・記号${id}` };
  });
  const rows = [header, ...books.map(book => {
    const row = makeRow();
    row.values[col.TITLE - 1] = book.title;
    row.values[col.AUTHOR - 1] = '検証著者';
    row.values[col.PUBLISHER - 1] = '検証出版社';
    row.values[col.ISBN - 1] = book.isbn;
    row.values[col.BOOK_UUID - 1] = book.uuid;
    if (synopsisOnly) {
      if (manualFirst && book.id <= 20) row.values[col.SUMMARY - 1] = '手入力';
      row.values[col.YOMIGANA - 1] = 'よみ';
      row.values[col.FALLBACK_IMAGE_SOURCE - 1] = 'Manual';
    }
    return row;
  })];
  const sheet = {
    getName: () => config.SHEETS.MAIN,
    getParent: () => spreadsheet,
    getSheetId: () => 123,
    getLastRow: () => rows.length,
    getMaxRows: () => rows.length,
    getMaxColumns: () => col.MAX,
    getRange(rowNumber, column, height = 1, width = 1) {
      assert.ok(rowNumber >= 1 && rowNumber + height - 1 <= rows.length, `row outside sheet: ${rowNumber} (+${height})`);
      assert.ok(column >= 1 && column + width - 1 <= col.MAX, `column outside sheet: ${column} (+${width})`);
      const read = field => rows.slice(rowNumber - 1, rowNumber - 1 + height)
        .map(row => row[field].slice(column - 1, column - 1 + width));
      return {
        getSheet: () => sheet,
        getRow: () => rowNumber,
        getColumn: () => column,
        getNumRows: () => height,
        getNumColumns: () => width,
        getValue: () => read('values')[0][0],
        getValues: () => read('values'),
        getDisplayValues: () => read('values').map(row => row.map(String)),
        getFormulas: () => Array.from({ length: height }, () => Array(width).fill('')),
        getNote: () => read('notes')[0][0],
        setNote(value) { rows[rowNumber - 1].notes[column - 1] = value; return this; },
        clearNote() { return this.setNote(''); },
        setValue(value) { return this.setValues([[value]]); },
        setValues(values) {
          assert.equal(values.length, height);
          values.forEach((cells, i) => {
            assert.equal(cells.length, width);
            cells.forEach((cell, j) => { rows[rowNumber + i - 1].values[column + j - 1] = cell; });
          });
          return this;
        },
        setDataValidation() { return this; }
      };
    }
  };
  spreadsheet.getSheetByName = name => name === sheet.getName() ? sheet : null;
  const findRow = book => rows.find(row => row.values[col.BOOK_UUID - 1] === book.uuid);
  const lookup = { yomi: [], synopsis: [], kobo: [], cover: [] };
  const lookupBook = (stage, book) => {
    assert.ok(book, `unknown book in ${stage}`);
    lookup[stage].push(book.uuid);
    return book;
  };
  const writeEdit = (key, book) => context.writeLibraryEditRecord_(key, {
    source: spreadsheet.getId(), created: now, kind: 'uuid', rows: [{ uuid: book.uuid, oldKey: '' }]
  });
  const appliedEdits = [];
  const unavailableYomiBook = books[0];
  const providers = {
    fetchSynopsisFromSources_: context.fetchSynopsisFromSources_,
    resolveBestFallbackImageUrlByIsbn_: context.resolveBestFallbackImageUrlByIsbn_
  };
  let manualCoverBook;
  Object.assign(context, {
    repairBookUuidsAll_: () => ({ changed: 0 }),
    refreshSeriesKeyAutoForImport_: () => ({ changed: 0 }),
    isSeriesRegistryV2Active_: () => false,
    bumpLibraryDatasetRevision_: () => 'fixture-revision',
    clearLibrarySearchCache_() {},
    onEditBody_({ range, libraryDeferred }) {
      assert.equal(libraryDeferred, true);
      assert.equal(range.getColumn(), col.BOOK_UUID);
      appliedEdits.push(range.getValue());
    },
    fetchYomiganaFromRakutenBooksByIsbn_(isbn) {
      const book = lookupBook('yomi', books.find(book => book.isbn === isbn));
      return book === unavailableYomiBook ? '' : `よみ ${book.id}`;
    },
    fetchSynopsisFromSources_(isbn) {
      lookupBook('synopsis', books.find(book => book.isbn === isbn));
      return null;
    },
    fetchBestRakutenKoboSynopsisForContext_(search) {
      const book = lookupBook('kobo', books.find(book => book.title === search.title));
      return book.id % 2 ? { raw: `あらすじ ${book.id}` } : null;
    },
    resolveBestFallbackImageUrlByIsbn_(isbn) {
      const book = lookupBook('cover', books.find(book => book.isbn === isbn));
      if (!manualCoverBook) {
        manualCoverBook = book;
        const row = findRow(book);
        row.values[col.FALLBACK_IMAGE_URL - 1] = manualCoverUrl;
        row.values[col.FALLBACK_IMAGE_SOURCE - 1] = 'Manual';
        // Capture unrelated edit work while import processing is in flight.
        writeEdit(activeEditKey, books[4]);
      }
      return { url: coverUrl(isbn), source: 'OpenBD' };
    }
  });
  writeEdit(stoppedEditKey, books.at(-1));
  for (let attempt = 0; attempt < 8; attempt++) propertyStore.setProperty(`${stoppedEditKey}.r${attempt}`, 1);
  function runSlice(action) {
    const pending = context.readPendingNewBookImport_();
    const readingLimit = pending ? (pending.yomiganaLimit ?? pending.limit) : 30;
    const before = Object.fromEntries(Object.entries(lookup).map(([stage, calls]) => [stage, calls.length]));
    const result = action();
    assert.ok(!result?.error, errors.join('\n') || String(result?.error));
    for (const [stage, calls] of Object.entries(lookup)) {
      const limit = stage === 'yomi' ? readingLimit : 20;
      assert.ok(calls.length - before[stage] <= limit, `${stage} must stay within ${limit} candidates per execution`);
    }
    for (const serviceLock of [scriptLock, documentLock, userLock]) assert.equal(serviceLock.hasLock(), false);
    return result;
  }
  return {
    context, books, properties, lookup, appliedEdits, unavailableYomiBook, runSlice, messages, providers, logs,
    manualCoverBook: () => manualCoverBook,
    cell: (book, column) => findRow(book).values[col[column] - 1],
    sortCatalog: () => rows.splice(1, books.length, ...rows.slice(1).reverse()),
    workers: () => triggers.filter(trigger => trigger.getHandlerFunction() === retryHandler),
    retry(trigger) {
      now = Math.max(now, trigger.due);
      return context.retryLibraryEdits_({ triggerUid: trigger.getUniqueId() });
    }
  };
}

// Simulate timers from their creation time, including a successor waking
// while a slow provider still owns ScriptLock. No wall-clock waits or I/O.
function simulateOverlappingRetries(t) {
  const c = t.context;
  const advance = c.Utilities.sleep;
  let busy = 0;
  c.Utilities.sleep = ms => {
    const end = c.Date.now() + ms;
    while (t.workers()[0]?.due < end) {
      const saved = c.readPendingNewBookImport_();
      assert.equal(t.retry(t.workers()[0]).busy, true);
      assert.deepEqual(c.readPendingNewBookImport_(), saved, 'a busy worker must not spend a retry or move the cursor');
      assert.equal(t.workers().length, 1);
      busy++;
    }
    advance(end - c.Date.now());
  };
  return () => busy;
}

function importSliceLogs(t) {
  return t.logs.filter(line => line.startsWith('{"operation":"newBookImportSlice"')).map(JSON.parse);
}

function timedImport(bookCount, costMs, triggerLag = 0, legacy = false) {
  const t = fixture({ bookCount, triggerLag, synopsisOnly: true });
  const c = t.context;
  if (legacy) c.saveNewBookRequest_({ id: 'legacy-request', source: c.getLibrarySpreadsheet_().getId(),
    limit: 20, attempts: 0, stage: 0, after: '', totals: {}, slices: 0, smallInput: false });
  const busyRetries = simulateOverlappingRetries(t);
  const lookup = c.fetchSynopsisFromSources_;
  const throttle = vm.runInContext('SYNOPSIS_FETCH_CONFIG.SLEEP_MS', c);
  const start = c.Date.now();
  const batches = [];
  let longest = 0;
  c.fetchSynopsisFromSources_ = isbn => {
    lookup(isbn);
    c.Utilities.sleep(costMs(t.lookup.synopsis.length) - throttle);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  do {
    const worker = t.workers()[0];
    const before = t.lookup.synopsis.length;
    const at = worker ? Math.max(c.Date.now(), worker.due) : start;
    t.runSlice(() => worker ? t.retry(worker) : c.enrichNewBooksAfterImport_());
    longest = Math.max(longest, c.Date.now() - at);
    batches.push(t.lookup.synopsis.length - before);
    assert.equal(t.workers().length, 1);
    assert.ok(batches.length <= bookCount + 2);
    t.sortCatalog();
  } while (c.readPendingNewBookImport_());
  const elapsed = c.Date.now() - start;
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(t.workers().length, 0);
  assert.deepEqual(t.lookup.synopsis, t.books.map(b => b.uuid));
  return { elapsed, longest, batches, busy: busyRetries() };
}

function timedMultiStage(bookCount) {
  const t = fixture({ bookCount, triggerLag: 30000 });
  const c = t.context;
  simulateOverlappingRetries(t);
  const start = c.Date.now();
  const reading = c.fetchYomiganaFromRakutenBooksByIsbn_;
  const synopsis = c.fetchSynopsisFromSources_;
  const cover = c.resolveBestFallbackImageUrlByIsbn_;
  const synopsisSleep = vm.runInContext('SYNOPSIS_FETCH_CONFIG.SLEEP_MS', c);
  const coverSleep = vm.runInContext('FALLBACK_IMAGE_FETCH_CONFIG.SLEEP_MS', c);
  c.refreshSeriesKeyAutoForImport_ = () => { c.Utilities.sleep(20000); return { changed: 0 }; };
  c.fetchYomiganaFromRakutenBooksByIsbn_ = (...args) => {
    c.Utilities.sleep(1500 - 120);
    return reading(...args);
  };
  c.fetchSynopsisFromSources_ = (...args) => {
    c.Utilities.sleep(5000 - synopsisSleep);
    synopsis(...args);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  c.resolveBestFallbackImageUrlByIsbn_ = (...args) => {
    c.Utilities.sleep(1500 - coverSleep);
    return cover(...args);
  };
  const slices = [];
  do {
    const worker = t.workers()[0];
    const at = worker ? Math.max(c.Date.now(), worker.due) : start;
    const before = Object.fromEntries(Object.entries(t.lookup).map(([stage, calls]) => [stage, calls.length]));
    t.runSlice(() => worker ? t.retry(worker) : c.enrichNewBooksAfterImport_());
    slices.push({ ms: c.Date.now() - at, ...Object.fromEntries(
      Object.entries(t.lookup).map(([stage, calls]) => [stage, calls.length - before[stage]])
    ) });
    assert.ok(slices.length <= bookCount);
  } while (c.readPendingNewBookImport_());
  const elapsed = c.Date.now() - start;
  const stageNames = { yomigana: 'yomi', synopsis: 'synopsis', synopsisKobo: 'kobo', fallbackImage: 'cover' };
  const timing = t.logs.filter(line => line.startsWith('{"operation":"newBookImport')).map(JSON.parse);
  let index = 0;
  for (const entry of timing) {
    const { ms, ...calls } = slices[index];
    if (entry.operation === 'newBookImportStage') assert.equal(entry.candidates, calls[stageNames[entry.stage]] || 0);
    if (entry.operation === 'newBookImportSlice') {
      assert.equal(entry.candidates, Object.values(calls).reduce((a, b) => a + b, 0));
      assert.equal(entry.ms, ms);
      index++;
    }
  }
  assert.equal(index, slices.length);
  for (const stage of ['yomi', 'synopsis', 'cover']) assert.deepEqual(t.lookup[stage], t.books.map(b => b.uuid));
  assert.deepEqual(t.lookup.kobo, []);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.deepEqual(t.appliedEdits, [t.books[4].uuid]);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(t.workers().length, 0);
  return { elapsed, slices, budgets: importSliceLogs(t).map(entry => entry.budgetMs) };
}

{
  const twenty = timedMultiStage(20);
  assert.deepEqual(twenty.slices, [
    { ms: 60000, yomi: 20, synopsis: 2, kobo: 0, cover: 0 },
    { ms: 120000, yomi: 0, synopsis: 18, kobo: 0, cover: 20 }
  ]);
  assert.equal(twenty.elapsed, 210000, '20 books with an additional 30s of trigger lag');
  assert.deepEqual(twenty.budgets, [60000, 120000]);
  const fifty = timedMultiStage(50);
  assert.ok(fifty.slices[0].ms <= 120000);
  assert.equal(fifty.slices[0].yomi, 30);
  assert.ok(fifty.slices.slice(1).every(slice => slice.ms <= 120000));
  assert.ok(fifty.budgets.every(budget => budget === 120000));
  console.log(`Simulated multi-stage import: 20 books ${twenty.elapsed / 1000}s (${twenty.slices.length} slices), 50 books ${fifty.elapsed / 1000}s (${fifty.slices.length} slices).`);
}

// Replay the measured catalog work and reading times for a 21-book import
// with 30 outstanding readings across the catalog. The longer first window
// should finish both catalog stages and all 30 readings even with watchdogs.
{
  const t = fixture({ bookCount: 30 });
  const c = t.context;
  const busyRetries = simulateOverlappingRetries(t);
  const reading = c.fetchYomiganaFromRakutenBooksByIsbn_;
  const synopsis = c.fetchSynopsisFromSources_;
  const synopsisSleep = vm.runInContext('SYNOPSIS_FETCH_CONFIG.SLEEP_MS', c);
  c.refreshSeriesKeyAutoForImport_ = () => { c.Utilities.sleep(61784); return { changed: 0 }; };
  c.fetchYomiganaFromRakutenBooksByIsbn_ = (...args) => {
    const id = t.lookup.yomi.length + 1;
    const ms = id <= 20 ? 1347 + (id === 20 ? 5 : 0) : 2737 + (id === 30 ? 4 : 0);
    c.Utilities.sleep(ms - 120);
    return reading(...args);
  };
  c.fetchSynopsisFromSources_ = (...args) => {
    c.Utilities.sleep(3585 - synopsisSleep);
    synopsis(...args);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  t.runSlice(() => c.enrichNewBooksAfterImport_(21));
  const firstStages = t.logs.filter(line => line.startsWith('{"operation":"newBookImportStage"')).map(JSON.parse);
  assert.equal(firstStages[0].ms + firstStages[1].ms, 61784);
  assert.equal(firstStages[2].stage, 'yomigana');
  assert.equal(firstStages[2].ms, 26945 + 27374);
  assert.equal(firstStages[2].candidates, 30);
  assert.equal(importSliceLogs(t)[0].budgetMs, 120000);
  assert.deepEqual(t.lookup.yomi, t.books.map(book => book.uuid));
  assert.ok(busyRetries() > 0, 'the original first watchdog still wakes while a long button execution owns ScriptLock');
  assert.equal(c.readPendingNewBookImport_().stage, 3);
  t.sortCatalog();
  while (c.readPendingNewBookImport_()) t.runSlice(() => t.retry(t.workers()[0]));
  for (const stage of ['yomi', 'synopsis', 'cover']) assert.deepEqual(t.lookup[stage], t.books.map(book => book.uuid));
}

// The fast-path budget is decided at completion of the reading phase, so the
// 60-second threshold does not shorten an in-flight request. Small import
// batches retain their previously longer first window even with fast prep.
for (const [prep, inputRows, budget, expected, legacy] of [
  [59999, 6, 60000, 1], [60000, 6, 120000, 3], [60001, 6, 120000, 3],
  [10000, 5, 120000, 4], [10000, 6, 60000, 3],
  [10000, 5, 120000, 4, true], [10000, 6, 60000, 3, true]
]) {
  const t = fixture({ bookCount: 4, synopsisOnly: true });
  const c = t.context;
  const lookup = c.fetchSynopsisFromSources_;
  const throttle = vm.runInContext('SYNOPSIS_FETCH_CONFIG.SLEEP_MS', c);
  if (legacy) c.saveNewBookRequest_({ id: 'legacy-request', source: c.getLibrarySpreadsheet_().getId(),
    limit: 20, attempts: 0, stage: 0, after: '', totals: {}, slices: 0, smallInput: inputRows <= 5 });
  c.refreshSeriesKeyAutoForImport_ = () => { c.Utilities.sleep(prep); return { changed: 0 }; };
  c.fetchSynopsisFromSources_ = isbn => {
    lookup(isbn);
    c.Utilities.sleep(20000 - throttle);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  t.runSlice(() => c.enrichNewBooksAfterImport_(inputRows));
  assert.equal(importSliceLogs(t)[0].budgetMs, budget, `${prep}ms prep, ${inputRows} input rows`);
  assert.equal(t.lookup.synopsis.length, expected);
  while (c.readPendingNewBookImport_()) t.runSlice(() => t.retry(t.workers()[0]));
  assert.deepEqual(t.lookup.synopsis, t.books.map(book => book.uuid));
}

// A normal manual continuation still uses the 60s manual budget; an
// automatic continuation uses 120s. The estimate uses the current stage cap.
{
  const t = fixture();
  const c = t.context;
  t.runSlice(() => c.enrichNewBooksAfterImport_(50));
  const first = c.readPendingNewBookImport_();
  assert.equal(t.lookup.yomi.length, 30);
  const reading = c.fetchYomiganaFromRakutenBooksByIsbn_;
  c.fetchYomiganaFromRakutenBooksByIsbn_ = (...args) => { c.Utilities.sleep(15000); return reading(...args); };
  t.runSlice(() => c.enrichNewBooksAfterImport_(1));
  assert.equal(c.readPendingNewBookImport_().id, first.id);
  assert.equal(importSliceLogs(t).at(-1).budgetMs, 60000);
  assert.equal(t.lookup.yomi.length, 34);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(importSliceLogs(t).at(-1).budgetMs, 120000);
  assert.equal(t.lookup.yomi.length, 41);

  const estimate = { limit: 20, yomiganaLimit: 30, attempts: 0, meanCandidateMs: 4000, stage: 2 };
  assert.equal(c.newBookImportWatchdogMs_(estimate), 120000);
  assert.equal(c.newBookImportWatchdogMs_({ ...estimate, yomiganaLimit: undefined }), 85000);
  assert.equal(c.newBookImportWatchdogMs_({ ...estimate, stage: 3 }), 85000);
  assert.equal(c.newBookImportWatchdogMs_({ ...estimate, attempts: 1 }), 0);
  assert.equal(c.newBookImportWatchdogMs_({ ...estimate, meanCandidateMs: 1000 }), 0);
}

{
  const t = fixture({ bookCount: 5 });
  const c = t.context;
  const synopsis = c.batchFetchSynopsisRawByLimit_;
  c.refreshSeriesKeyAutoForImport_ = () => { c.Utilities.sleep(119000); return { changed: 0 }; };
  c.batchFetchSynopsisRawByLimit_ = (...args) => {
    c.Utilities.sleep(1000);
    return synopsis(...args);
  };
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(t.lookup.yomi.length, 5);
  assert.equal(t.lookup.synopsis.length, 0, 'the shared deadline applies after reading the next stage sheet data');
  assert.equal(c.readPendingNewBookImport_().stage, 3);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(t.lookup.synopsis.length, 5);
}

{
  const normal = timedImport(34, () => 28000, 30000);
  assert.deepEqual(normal.batches, [3, 4, 4, 4, 4, 4, 4, 4, 3], 'fast catalog preparation retains the short synopsis button slice');
  assert.equal(normal.busy, 0);
  assert.equal(normal.longest, 112000);
  assert.ok(normal.elapsed < 21 * 60000, '34 simulated lookups including 30s late starts');
  const mixed = timedImport(50, i => i % 7 ? 28000 : 52000, 30000);
  const legacyMixed = timedImport(50, i => i % 7 ? 28000 : 52000, 30000, true);
  assert.deepEqual(mixed, legacyMixed, 'fast preparation keeps the previously confirmed timer behavior');
  assert.equal(mixed.busy, 0);
  assert.ok(mixed.longest <= 144000, 'finish an in-flight 52s request after a 28s estimate');
  assert.ok(mixed.elapsed < 35 * 60000);
  const fast = timedImport(50, () => 2000);
  assert.deepEqual(fast.batches, [20, 20, 10]);
  assert.equal(fast.elapsed, 140000, 'fast batches still start 60s apart');
  const single = timedImport(5, () => 67000, 30000);
  assert.equal(single.elapsed, 4 * 90000 + 67000, 'do not stretch the timer when only one lookup fits');
  const spike = timedImport(34, i => i === 9 ? 220000 : 28000, 30000);
  assert.ok(spike.busy > 0, 'a long request must exercise the armed watchdog');
  assert.equal(spike.longest, 248000, 'keep headroom below six minutes even for this slow provider');
}

// Interrupt the automatic slice between successful writes and the next row.
// The watchdog must resume from the saved UUID without rewriting live cells.
{
  const t = fixture({ bookCount: 8, synopsisOnly: true });
  const c = t.context;
  const lookup = c.fetchSynopsisFromSources_;
  c.fetchSynopsisFromSources_ = isbn => {
    lookup(isbn);
    c.Utilities.sleep(28000);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(t.workers()[0].delay, 60000);
  const guard = c.canWriteImportRow_;
  c.canWriteImportRow_ = (...args) => {
    if (t.lookup.synopsis.length === 5) {
      const saved = c.readPendingNewBookImport_();
      assert.equal(c.enrichNewBooksAfterImport_().busy, true, 'a competing button cannot replace the running job');
      assert.deepEqual(c.readPendingNewBookImport_(), saved);
      assert.equal(t.workers().length, 1);
      throw Error('simulated interruption');
    }
    return guard(...args);
  };
  assert.match(t.retry(t.workers()[0]).error, /simulated interruption/);
  assert.equal(c.readPendingNewBookImport_().after, t.books[2].uuid);
  assert.equal(c.readPendingNewBookImport_().attempts, 1);
  assert.equal(t.cell(t.books[4], 'SUMMARY'), '');
  c.canWriteImportRow_ = guard;
  t.sortCatalog();
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(t.workers()[0].delay, 60000, 'recovery keeps the usual watchdog');
  assert.equal(c.readPendingNewBookImport_().after, t.books[5].uuid);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(c.readPendingNewBookImport_(), null);
  assert.deepEqual(t.lookup.synopsis, [1, 2, 3, 4, 5, 5, 6, 7, 8].map(uuid));
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(t.workers().length, 0);
}

{
  const t = fixture({ bookCount: 42, synopsisOnly: true, manualFirst: true });
  const c = t.context;
  const samples = [];
  c.fetchSynopsisFromSources_ = (_, importing, sample) => {
    assert.equal(importing, true);
    samples.push(sample);
    return { raw: 'あらすじ', source: 'OpenBD' };
  };
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(samples.length, 0);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(c.readPendingNewBookImport_().synopsisSampled, true);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.deepEqual(samples, [true, ...Array(21).fill(false)]);
  assert.equal(t.cell(t.books[0], 'SUMMARY'), '手入力');
}

// Even if a prolonged final lookup interrupts a full slice, the retry
// must not repeat that same long stretch of empty readings until it stops.
{
  const t = fixture({ bookCount: 24 });
  const c = t.context;
  let start;
  c.fetchYomiganaFromRakutenBooksByIsbn_ = isbn => {
    c.Utilities.sleep(isbn === t.books[23].isbn ? 250000 : 9880);
    return '';
  };
  const advance = c.Utilities.sleep;
  c.Utilities.sleep = ms => {
    advance(ms);
    if (ms === 120 && c.Date.now() - start >= 360000) throw Error('simulated timeout');
  };
  start = c.Date.now();
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(c.readPendingNewBookImport_().after, t.books[11].uuid);
  start = Math.max(c.Date.now(), t.workers()[0].due);
  assert.match(t.retry(t.workers()[0]).error, /simulated timeout/);
  assert.equal(c.readPendingNewBookImport_().after, t.books[11].uuid);
  assert.equal(c.readPendingNewBookImport_().attempts, 1);
  for (let n = 0; n < 3 && c.readPendingNewBookImport_()?.stage === 2; n++) {
    start = Math.max(c.Date.now(), t.workers()[0].due);
    t.runSlice(() => t.retry(t.workers()[0]));
  }
  assert.ok(c.readPendingNewBookImport_().stage > 2);
}

const f = fixture();
const stoppedEntries = [...f.properties].filter(([key]) => key.startsWith(stoppedEditKey));
f.runSlice(() => f.context.enrichNewBooksAfterImport_());
let sorted = false;
let retries = 0;
while (f.workers().length) {
  const workers = f.workers();
  assert.equal(workers.length, 1, 'only one continuation may be scheduled');
  assert.ok(++retries <= 32, 'the automatic continuation did not finish');
  if (!sorted && Object.values(f.lookup).some(calls => calls.length > 0)) {
    f.sortCatalog();
    sorted = true;
  }
  f.runSlice(() => f.retry(workers[0]));
}

assert.ok(retries > 0, 'one confirmed button call must schedule remaining import work');
assert.ok(sorted, 'the catalog must sort while work remains');
for (const [stage, calls] of Object.entries(f.lookup)) {
  assert.deepEqual(calls.slice().sort(), f.books.map(book => book.uuid).sort(), `${stage} must visit each book once in this import`);
}
const manualCoverBook = f.manualCoverBook();
assert.ok(manualCoverBook, 'the fixture must edit a cover in flight');
for (const book of f.books) {
  const actual = column => f.cell(book, column);
  assert.equal(actual('YOMIGANA'), book === f.unavailableYomiBook ? '' : `よみ ${book.id}`, book.title);
  assert.equal(actual('SUMMARY'), book.id % 2 ? `あらすじ ${book.id}` : '', book.title);
  assert.equal(actual('SUMMARY_SOURCE'), book.id % 2 ? 'RakutenKobo' : 'NOT_FOUND.', book.title);
  assert.equal(actual('FALLBACK_IMAGE_URL'), book === manualCoverBook ? manualCoverUrl : coverUrl(book.isbn), book.title);
  assert.equal(actual('FALLBACK_IMAGE_SOURCE'), book === manualCoverBook ? 'Manual' : 'OpenBD', book.title);
}
assert.deepEqual(f.appliedEdits, [f.books[4].uuid], 'only the edit worker may consume the newly captured edit');
assert.equal(f.properties.has(activeEditKey), false);
assert.deepEqual([...f.properties].filter(([key]) => key.startsWith(stoppedEditKey)), stoppedEntries);
assert.equal(f.context.readPendingNewBookImport_(), null, 'a completed import must clear its saved request');
assert.equal(f.context.libraryRetryTriggerCount_(), 0, 'a stopped edit and an unresolved reading must not keep the timer alive');

// An unanswered reading never loops. A transport failure is different:
// continue immediately before that book, without losing the following ones.
for (const [stage, method] of [
  ['yomi', 'fetchYomiganaFromRakutenBooksByIsbn_'],
  ['synopsis', 'fetchSynopsisFromSources_'],
  ['kobo', 'fetchBestRakutenKoboSynopsisForContext_'],
  ['cover', 'resolveBestFallbackImageUrlByIsbn_']
]) {
  const t = fixture();
  const normal = t.context[method];
  let fail = true;
  t.context[method] = key => {
    if (t.lookup[stage].length === 3 && fail) { fail = false; throw Error('transient'); }
    return normal(key);
  };
  t.runSlice(() => t.context.enrichNewBooksAfterImport_());
  let calls = 0;
  while (t.workers().length) {
    assert.ok(++calls < 20);
    t.runSlice(() => t.retry(t.workers()[0]));
  }
  assert.equal(fail, false);
  assert.equal(t.context.readPendingNewBookImport_(), null);
  assert.deepEqual(t.lookup[stage], t.books.map(book => book.uuid));
  const completion = t.messages.find(message => message.startsWith('シリーズ '));
  assert.match(completion, /あらすじ 50 .*Kobo 50 .*書影 50/);
  assert.doesNotMatch(completion, /取得エラー/);
}

{
  const t = fixture();
  const normal = t.context.fetchYomiganaFromRakutenBooksByIsbn_;
  let attempts = 0;
  t.context.fetchYomiganaFromRakutenBooksByIsbn_ = () => { attempts++; throw Error('offline'); };
  t.runSlice(() => t.context.enrichNewBooksAfterImport_());
  while (t.workers().length) {
    assert.ok(attempts <= 3);
    t.runSlice(() => t.retry(t.workers()[0]));
  }
  assert.equal(attempts, 3);
  const stopped = t.context.readPendingNewBookImport_();
  assert.equal(stopped.attempts, 3);
  t.context.fetchYomiganaFromRakutenBooksByIsbn_ = (isbn, importId) => {
    assert.equal(importId, stopped.id);
    t.context.Utilities.sleep(16000 - 120);
    return normal(isbn);
  };
  t.runSlice(() => t.context.enrichNewBooksAfterImport_());
  const resumed = t.context.readPendingNewBookImport_();
  assert.equal(resumed.id, stopped.id);
  assert.equal(resumed.attempts, 0);
  assert.equal(resumed.after, t.books[2].uuid);
  assert.equal(t.lookup.yomi.length, 3, 'a stopped request restarted by the button uses the 45s retry budget');
  assert.equal(importSliceLogs(t).at(-1).budgetMs, 45000);
}

{
  const t = fixture();
  const normal = t.context.fetchYomiganaFromRakutenBooksByIsbn_;
  t.context.fetchYomiganaFromRakutenBooksByIsbn_ = isbn => {
    t.context.Utilities.sleep(15000);
    return normal(isbn);
  };
  t.runSlice(() => t.context.enrichNewBooksAfterImport_());
  assert.equal(t.lookup.yomi.length, 8, 'yield once the longer initial deadline has passed');
  t.sortCatalog();
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.deepEqual(t.lookup.yomi, t.books.slice(0, 15).map(b => b.uuid));
}

// Replay the slow single-book stage timings with no savings assumed from
// registry verification, negative caching or the empty Kobo check.
for (const inputRows of [0, 1, 5, 6, 50]) {
  const t = fixture({ bookCount: 1 });
  const c = t.context;
  c.SpreadsheetApp.getUi = () => ({ Button: { OK: 1 }, ButtonSet: {}, alert: () => 1 });
  c.readLibraryInputFinishPlan_ = () => ({
    incompleteRows: [], runs: inputRows ? [{ row: 2, count: inputRows }] : []
  });
  for (const [name, ms] of Object.entries({
    refreshSeriesKeyAutoForImport_: 61755, repairBookUuidsAll_: 3205,
    fillMissingYomiganaForImport_: 14716, batchFetchSynopsisRawByLimit_: 18421,
    retryNotFoundSynopsisFromRakutenKoboByLimit_: 6504, batchFillFallbackImageUrlsByLimit_: 6374
  })) c[name] = () => { c.Utilities.sleep(ms); return { changed: 0 }; };
  const result = t.runSlice(() => c.enrichNewBooksAfterImport());
  const pending = c.readPendingNewBookImport_();
  assert.equal(result.more, false);
  assert.equal(pending, null);
  assert.equal(c.Date.now() - Date.UTC(2026, 0, 1), 110975);
  assert.equal(c.readPendingNewBookImport_(), null);
  assert.equal(t.messages.filter(text => text.startsWith('シリーズ ')).length, 1);
}

// A manual click before Retry-After expires cannot promise a new trigger
// when the import has already hit the attempt limit.
{
  const t = fixture({ bookCount: 1, synopsisOnly: true });
  const c = t.context;
  c.fetchSynopsisFromSources_ = () => { throw Error('offline'); };
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  for (let i = 0; i < 3; i++) t.runSlice(() => t.retry(t.workers()[0]));
  const saved = c.readPendingNewBookImport_();
  assert.equal(saved.attempts, 3);
  saved.hanmotoResumeAt = c.Date.now() + 240000;
  c.saveNewBookRequest_(saved);
  const result = c.enrichNewBooksAfterImport_();
  assert.equal(result.queued, false);
  assert.equal(result.stopped, true);
  assert.equal(t.workers().length, 0);
  assert.match(t.messages.at(-1), /試行上限.*240秒後.*もう一度/);
  assert.deepEqual(c.readPendingNewBookImport_(), saved);
  c.Utilities.sleep(240000);
  c.fetchSynopsisFromSources_ = () => ({ raw: '本文', source: 'Hanmoto' });
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(c.readPendingNewBookImport_(), null);
  assert.equal(t.cell(t.books[0], 'SUMMARY'), '本文');
}

// Use the actual aggregators and HTTP handlers. A transport outage must not
// turn into a permanent NOT_FOUND when providers are exhausted.
for (const code of [429, 503]) {
  const t = fixture();
  const c = t.context;
  Object.assign(c, t.providers);
  let offline = true;
  let networkCalls = 0;
  const failed = { getResponseCode: () => code, getContentText: () => '',
    getHeaders: () => code === 429 ? { 'Retry-After': '130' } : {} };
  c.UrlFetchApp = { fetch(url) {
    networkCalls++;
    if (offline || !url.includes('openbd.jp')) return failed;
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify([{
      summary: { cover: coverUrl(t.books[0].isbn), content: '冒険の旅に出た少年と仲間たちの物語。'.repeat(10) }
    }]) };
  } };
  const isbn = t.books[0].isbn;
  assert.throws(() => c.fetchSynopsisFromSources_(isbn, true), /No synopsis provider/);
  assert.throws(() => c.resolveBestFallbackImageUrlByIsbn_(isbn, true), /No cover provider/);
  t.runSlice(() => c.enrichNewBooksAfterImport_());
  assert.equal(c.readPendingNewBookImport_().stage, 2);
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(c.readPendingNewBookImport_().stage, 3);
  assert.equal(c.readPendingNewBookImport_().attempts, 1);
  assert.equal(t.cell(t.books[0], 'SUMMARY_SOURCE'), '');
  offline = false;
  assert.ok(c.fetchSynopsisFromSources_(isbn, true)?.raw);
  assert.equal(c.resolveBestFallbackImageUrlByIsbn_(isbn, true)?.url, coverUrl(isbn));
  if (code === 429) {
    const waiting = c.readPendingNewBookImport_();
    const calls = networkCalls;
    assert.equal(waiting.hanmotoSerial, true);
    assert.ok(waiting.hanmotoResumeAt > c.Date.now());
    for (let i = 0; i < 2; i++) {
      t.runSlice(() => t.retry(t.workers()[0]));
      assert.deepEqual(c.readPendingNewBookImport_(), waiting);
      assert.equal(networkCalls, calls, 'an early trigger cannot retry during Retry-After');
    }
  }
  t.runSlice(() => t.retry(t.workers()[0]));
  assert.equal(c.readPendingNewBookImport_().attempts, 0);
  assert.ok(t.cell(t.books[0], 'SUMMARY'));
}

console.log(`Import continuation checks passed (50 books, ${retries} trigger executions, timeout budget and recovery).`);
