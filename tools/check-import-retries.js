const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Exercise the real import, HTTP parsing, retry and sheet-write functions.
// Only Apps Script services and unrelated sheet setup are replaced; no live I/O.
const root = path.resolve(__dirname, '..');
const files = ['config.js', 'あらすじ取得_Main.js', 'あらすじ取得_kobo.js', 'Web画像取得.js', 'NewBookImport.js'];
const source = files.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
const isbn = '9784098501809';
const ok = body => ({ status: 200, body: JSON.stringify(body) });
const empty = ok({ Items: [] });
const kana = ok({ Items: [{ Item: { isbn, titleKana: 'テスト ノ ホン' } }] });

function fixture(books, options = {}) {
  const state = {
    requests: [], writes: [], notes: [], reads: [], sleeps: [], toasts: [], logs: [], response: empty,
    now: options.now ?? Date.UTC(2026, 8, 21, 0, 0, 0, 250)
  };
  const properties = options.properties || new Map();
  const FixtureDate = class extends Date {
    static now() { return state.now; }
  };
  const context = vm.createContext({
    Date: FixtureDate,
    console: Object.fromEntries(['log', 'warn', 'error'].map(key => [key, (...args) => state.logs.push(args)])),
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) ?? null,
      setProperty: (key, value) => properties.set(key, value)
    }) },
    Utilities: { sleep: ms => state.sleeps.push(ms) },
    SpreadsheetApp: { flush() {}, getActive: () => ({ toast: text => state.toasts.push(text) }) },
    UrlFetchApp: { fetch(url) {
      state.requests.push(url);
      const response = typeof state.response === 'function' ? state.response(url) : state.response;
      if (response instanceof Error) throw response;
      return {
        getResponseCode: () => response.status,
        getContentText: () => response.body,
        getHeaders: () => response.headers || {}
      };
    } }
  });
  vm.runInContext(source, context);
  const col = vm.runInContext('CONFIG.COL', context);
  const rows = books.map(book => {
    const row = Array(col.MAX).fill('');
    for (const [key, value] of Object.entries(book)) row[col[key] - 1] = value;
    return row;
  });
  const formulas = books.map(() => Array(col.MAX).fill(''));
  const sheet = {
    getLastRow: () => rows.length + 1,
    getMaxRows: () => rows.length + 1,
    getParent: () => ({ getId: () => options.spreadsheetId || 'fixture-spreadsheet' }),
    getSheetId: () => options.sheetId || 123,
    getRange(row, column, height = 1, width = 1) {
      if (row + height - 1 > this.getMaxRows()) throw new Error('Row outside sheet');
      const read = matrix => {
        state.reads.push({ row, column, height, width });
        return matrix.slice(row - 2, row - 2 + height).map(values => values.slice(column - 1, column - 1 + width));
      };
      return {
        getDisplayValues: () => read(rows),
        getFormulas: () => read(formulas),
        setValue(value) { return this.setValues([[value]]); },
        setValues(values) {
          values.forEach((valuesRow, y) => valuesRow.forEach((value, x) => {
            rows[row - 2 + y][column - 1 + x] = value;
            state.writes.push({ row: row + y, column: column + x, value });
          }));
          return this;
        },
        clearNote() { state.notes.push({ row, column, value: '' }); },
        setNote(value) { state.notes.push({ row, column, value }); }
      };
    }
  };
  Object.assign(context, {
    getSheet: () => sheet,
    getLastDataRow: () => rows.length + 1,
    ensureSynopsisColumns_() {}, setSynopsisSourceValidation_() {}, clearLibrarySearchCache_() {},
    bumpLibraryDatasetRevision_: () => 'import-start',
    ensureFallbackImageColumns_() {}, setFallbackImageSourceValidation_() {}
  });
  if (!options.realKeywords) context.buildRakutenKoboKeywordCandidates_ = () => ['fixture query'];
  if (options.credentials !== false) {
    const config = vm.runInContext('SYNOPSIS_FETCH_CONFIG', context);
    properties.set(config.RAKUTEN_APP_ID_PROPERTY, 'fixture-app');
    properties.set(config.RAKUTEN_APKEY_PROPERTY, 'fixture-access');
  }
  return {
    context, state, rows, formulas, col, properties,
    yomi: limit => context.fillMissingYomiganaForImport_(sheet, limit),
    kobo: limit => context.retryNotFoundSynopsisFromRakutenKoboByLimit_(limit),
    synopsis: limit => context.batchFetchSynopsisRawByLimit_(limit),
    image: (limit, retryFailed = false) => context.batchFillFallbackImageUrlsByLimit_(limit, { retryFailed }),
    value: (index, column) => rows[index][col[column] - 1]
  };
}

let cases = 0;
function test(name, run) {
  try { run(); cases++; }
  catch (error) { error.message = `${name}: ${error.message}`; throw error; }
}

const pending = () => ({ TITLE: '検証用の本', ISBN: isbn, SUMMARY_SOURCE: 'NOT_FOUND' });
const failureCases = [
  ['HTTP 429', { status: 429, body: '{}' }, 4],
  ['HTTP 500', { status: 500, body: '{}' }, 1],
  ['HTTP 401', { status: 401, body: '{}' }, 1],
  ['network exception', new Error('simulated network interruption'), 3],
  ['invalid JSON', { status: 200, body: '<html>maintenance</html>' }, 1],
  ['empty body', { status: 200, body: '' }, 1],
  ['API error object', ok({ error: 'unavailable' }), 1],
  ['invalid Items', ok({ Items: {} }), 1]
];

for (const [name, response, calls] of failureCases) {
  test(`Kobo ${name} remains retryable and stops the batch`, () => {
    const f = fixture([pending(), pending()]);
    f.state.response = response;
    const result = f.kobo(50);
    assert.equal(result.processed, 1);
    assert.equal(result.error, 1);
    assert.equal(result.notFoundDone, 0);
    assert.equal(f.state.requests.length, calls);
    assert.equal(f.state.writes.length, 0);
    assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'NOT_FOUND');
    assert.equal(f.value(0, 'SUMMARY'), '');
    // The same row must be eligible again after the service recovers.
    f.state.response = empty;
    const retry = f.kobo(1);
    assert.equal(retry.notFoundDone, 1);
    assert.equal(retry.error, 0);
    assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'NOT_FOUND.');
    assert.equal(f.value(1, 'SUMMARY_SOURCE'), 'NOT_FOUND');
  });

  test(`yomi ${name} is an error, advances, and preserves existing values`, () => {
    const f = fixture([{ TITLE: '取得済み', ISBN: isbn, YOMIGANA: 'てにゅうりょく' }, pending(), pending()]);
    f.state.response = response;
    const result = f.yomi(20);
    assert.equal(result.error, 1);
    assert.equal(result.notFound, 0);
    assert.equal(result.processed, 1);
    assert.equal(f.state.writes.length, 0);
    f.state.response = kana;
    assert.equal(f.yomi(1).changed, 1);
    assert.equal(f.value(2, 'YOMIGANA'), 'てすと の ほん');
    assert.equal(f.value(1, 'YOMIGANA'), '');
    assert.equal(f.value(0, 'YOMIGANA'), 'てにゅうりょく');
    assert.equal(f.yomi(1).changed, 1); // Wrap and retry the previously failed row.
    assert.equal(f.value(1, 'YOMIGANA'), 'てすと の ほん');
  });
}

test('missing credentials never finalize Kobo or count yomi as no result', () => {
  const f = fixture([pending()], { credentials: false });
  assert.equal(f.kobo(20).error, 1);
  const result = f.yomi(20);
  assert.equal(result.error, 1);
  assert.equal(result.notFound, 0);
  assert.equal(f.state.requests.length, 0);
  assert.equal(f.state.writes.length, 0);
});

test('Kobo partial keyword search cannot finalize absence', () => {
  const f = fixture([pending()]);
  f.context.buildRakutenKoboKeywordCandidates_ = () => ['first', 'second'];
  f.state.response = () => f.state.requests.length === 1 ? empty : { status: 500, body: '{}' };
  assert.equal(f.kobo(1).error, 1);
  assert.equal(f.state.writes.length, 0);
});

test('Kobo recovers within the rate limit retries', () => {
  const f = fixture([pending()]);
  f.state.response = () => f.state.requests.length < 3 ? { status: 429, body: '{}' } : empty;
  const result = f.kobo(1);
  assert.equal(result.error, 0);
  assert.equal(result.notFoundDone, 1);
  assert.equal(f.state.requests.length, 3);
});

// Real ranking, reads, writes and retry loops. Advance the clock rather than
// contacting Kobo. A new slice must never inherit results from an earlier one.
function koboBatch(n = 2) {
  const f = fixture(Array.from({ length: n }, (_, i) => ({
    TITLE: '月夜の図書館 ' + (i + 1), AUTHOR: '試験 著者', PUBLISHER: '夜空出版',
    SERIES_KEY_AUTO: '月夜の図書館', SUMMARY_SOURCE: 'NOT_FOUND',
    BOOK_UUID: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0')
  })), { realKeywords: true });
  const { context: c, state } = f;
  c.Utilities.sleep = ms => { state.sleeps.push(ms); state.now += ms; };
  const start = state.now;
  f.run = (after = '', limit = 20) => {
    f.slice = { after, limit, remaining: limit, deadline: state.now + 120000, lastStart: null };
    return c.retryNotFoundSynopsisFromRakutenKoboByLimit_(limit, f.slice);
  };
  f.timing = () => {
    const raw = state.logs.filter(([s]) => s.includes('"koboImportTiming"')).at(-1)?.[0];
    assert.ok(raw, 'expected a single aggregate Kobo timing report per slice');
    assert.doesNotMatch(raw, /月夜|試験|fixture-|accessKey|https?:|00000000-/);
    const info = JSON.parse(raw);
    assert.ok(Object.entries(info).every(([k, v]) => k === 'operation' || Number.isFinite(v)));
    return info;
  };
  f.elapsed = () => state.now - start;
  return f;
}

const volume = n => ({ Item: {
  title: '月夜の図書館 ' + n, author: '試験 著者', publisherName: '夜空出版', language: 'JA',
  itemNumber: 'vol' + n, itemCaption: '第' + n + '巻。月の光に浮かぶ図書館で司書が古い地図を見つけ、仲間たちと秘密を探しに旅立ちます。'
} });

test('Kobo shares identical search responses, never the selected volume', () => {
  const f = koboBatch(3);
  f.state.response = url => new URL(url).searchParams.get('keyword') === '月夜の図書館'
    ? ok({ Items: [volume(2), volume(1)] }) : empty;
  const result = f.run();
  assert.equal(result.success, 2);
  assert.equal(result.notFoundDone, 1);
  assert.equal(f.value(0, 'SUMMARY'), volume(1).Item.itemCaption);
  assert.equal(f.value(1, 'SUMMARY'), volume(2).Item.itemCaption);
  assert.equal(f.value(2, 'SUMMARY_SOURCE'), 'NOT_FOUND.');
  assert.equal(f.state.requests.length, 4, 'three volume searches and one common series search');
  const t = f.timing();
  assert.equal(t.keywords, 6);
  assert.equal(t.cacheHits, 2);
  assert.equal(t.requests, 4);
  assert.equal(t.ms, f.elapsed());
});

test('Kobo caches empty responses only within one run, with exact query spelling', () => {
  const f = koboBatch(4);
  f.context.buildRakutenKoboKeywordCandidates_ = ctx => [ctx.volume <= 2 ? 'ネコ' : 'ねこ'];
  assert.equal(f.run('', 3).notFoundDone, 3);
  assert.equal(f.state.requests.length, 2);
  assert.equal(f.timing().cacheHits, 1);
  assert.equal(f.slice.more, true);
  assert.equal(f.run(f.slice.after).notFoundDone, 1);
  assert.equal(f.state.requests.length, 3);
  assert.equal(f.timing().cacheHits, 0);
});

test('Kobo counts row checks and writes toward the delay between actual responses and requests', () => {
  const f = koboBatch(3);
  const c = f.context, at = [];
  c.buildRakutenKoboKeywordCandidates_ = ctx => ['keyword ' + ctx.volume];
  const verify = c.canWriteImportRow_, write = c.writeSynopsisResult_;
  c.canWriteImportRow_ = (...args) => { f.state.now += 250; return verify(...args); };
  c.writeSynopsisResult_ = (...args) => { f.state.now += at.length === 2 ? 1200 : 300; return write(...args); };
  f.state.response = () => { at.push(f.elapsed()); f.state.now += 100; return empty; };
  f.run();
  assert.deepEqual(at, [0, 1300, 2850]);
  assert.deepEqual(f.state.sleeps, [650, 650]); // includes handoff to the next Rakuten stage
  const t = f.timing();
  assert.equal(t.fetchMs, 300);
  assert.equal(t.paceMs, 1300);
  assert.equal(t.checkMs, 750);
  assert.equal(t.writeMs, 1800);
  assert.equal(t.ms, 4150);
});

test('Kobo keeps rate-limit and network backoff separate from normal pacing', () => {
  const f = koboBatch(1);
  f.state.response = () => {
    f.state.now += 80;
    return [new Error('network'), { status: 429, body: '{}' }, ok({ Items: [volume(1)] })][f.state.requests.length - 1];
  };
  assert.equal(f.run().success, 1);
  assert.deepEqual(f.state.sleeps, [500, 1200, 1200]);
  const t = f.timing();
  assert.equal(t.requests, 3);
  assert.equal(t.networkRetries, 1);
  assert.equal(t.http429, 1);
  assert.equal(t.retrySleepMs, 1700);
  assert.equal(t.fetchMs, 240);
  assert.equal(t.earlyStops, 1);
});

test('Kobo never writes a cached selection over a new user edit', () => {
  const f = koboBatch();
  f.context.buildRakutenKoboKeywordCandidates_ = () => ['shared'];
  f.state.response = ok({ Items: [volume(1), volume(2)] });
  const write = f.context.writeSynopsisResult_;
  f.context.writeSynopsisResult_ = (...args) => {
    write(...args);
    f.rows[1][f.col.SUMMARY - 1] = '手入力';
  };
  const result = f.run();
  assert.equal(result.skippedChanged, 1);
  assert.equal(result.success, 1);
  assert.equal(f.value(1, 'SUMMARY'), '手入力');
  assert.equal(f.timing().cacheHits, 1);
});

test('Kobo failure after a good keyword leaves this book eligible for a fresh request', () => {
  const f = koboBatch(1);
  f.state.response = () => f.state.requests.length === 1 ? empty : ok({ Items: {} });
  assert.equal(f.run().error, 1);
  assert.equal(f.slice.failed, true);
  assert.equal(f.slice.after, '');
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.timing().error, 1);
  f.state.response = ok({ Items: [volume(1)] });
  assert.equal(f.run().success, 1);
  assert.equal(f.timing().cacheHits, 0);
});

test('Kobo aborts a throttled or malformed search without advancing the cursor', () => {
  for (const response of [{ status: 429, body: '{}' }, { status: 503, body: '' },
    ok({ error: 'transient', Items: [] }), ok({ Items: [null] }), ok({ Items: [{ Item: [] }] })]) {
    const f = koboBatch();
    f.state.response = response;
    assert.equal(f.run().error, 1);
    assert.equal(f.slice.after, '');
    assert.equal(f.state.writes.length, 0);
    assert.equal(f.timing().cacheHits, 0);
    assert.equal(f.timing().lastHttpError, response.status > 299 ? response.status : 0);
    if (response.status === 429) {
      assert.equal(f.timing().http429, 4);
      assert.equal(f.timing().retrySleepMs, 7200);
      assert.equal(f.state.requests.length, 4);
    }
  }
});

test('oversized Kobo results are ranked normally and never retained', () => {
  const f = koboBatch();
  f.context.buildRakutenKoboKeywordCandidates_ = () => ['shared'];
  f.state.response = ok({ Items: [volume(1), volume(2)], padding: 'x'.repeat(1000000) });
  assert.equal(f.run().success, 2);
  assert.equal(f.timing().cacheHits, 0);
  assert.equal(f.state.requests.length, 2);
});

test('malformed Kobo items cannot finalize or contaminate other volumes sharing the query', () => {
  for (const bad of [{}, { title: 3 }, { title: '  ' }, { title: ['月夜の図書館 1'] },
    { ...volume(1).Item, itemCaption: [volume(1).Item.itemCaption] },
    { ...volume(2).Item, author: {} }]) {
    const f = koboBatch();
    f.context.buildRakutenKoboKeywordCandidates_ = () => ['shared'];
    f.state.response = ok({ Items: [{ Item: bad }, volume(2)] });
    assert.equal(f.run().error, 1);
    assert.equal(f.state.writes.length, 0);
    assert.equal(f.slice.after, '');
    assert.equal(f.slice.failed, true);
    assert.equal(f.timing().cacheHits, 0);
    f.state.response = ok({ Items: [volume(1), volume(2)] });
    assert.equal(f.run().success, 2, 'recover using a valid response on the next slice');
    assert.equal(f.timing().cacheHits, 1);
  }
});

test('Kobo items may have no description', () => {
  const f = koboBatch(1);
  f.state.response = ok({ Items: [{ Item: { title: '別の作品' } },
    { Item: { title: '別の作品', itemCaption: null } }, volume(1)] });
  assert.equal(f.run().success, 1);
});

test('a Kobo cache hit neither resets the cooldown nor skips it before the next request', () => {
  const f = koboBatch(3);
  const at = [];
  f.context.buildRakutenKoboKeywordCandidates_ = ctx => [ctx.volume <= 2 ? 'same' : 'other'];
  f.state.response = () => { at.push(f.elapsed()); return empty; };
  const verify = f.context.canWriteImportRow_;
  f.context.canWriteImportRow_ = (...args) => { f.state.now += 300; return verify(...args); };
  f.run();
  assert.deepEqual(at, [0, 1200]);
  assert.deepEqual(f.state.sleeps, [600, 900]);
  assert.equal(f.timing().cacheHits, 1);
});

test('RakutenBooks honors Retry-After seconds for HTTP 429', () => {
  const f = fixture([]);
  f.state.response = () => f.state.requests.length === 1
    ? { status: 429, body: '{}', headers: { 'Retry-After': '2' } }
    : empty;

  const result = f.context.fetchRakutenBooksJson_('fixture-url');
  assert.equal(result.Items.length, 0);
  assert.equal(f.state.requests.length, 2);
  assert.deepEqual(f.state.sleeps, [2000]);
});

test('RakutenBooks honors an HTTP-date Retry-After header', () => {
  const now = Date.UTC(2026, 8, 21, 0, 0, 0, 250);
  const retryAfter = new Date(now + 6250).toUTCString();
  const expectedWait = Math.ceil(Date.parse(retryAfter) - now);
  const f = fixture([], { now });
  f.state.response = () => f.state.requests.length === 1
    ? { status: 429, body: '{}', headers: { 'rEtRy-AfTeR': retryAfter } }
    : empty;

  const result = f.context.fetchRakutenBooksJson_('fixture-url');
  assert.equal(result.Items.length, 0);
  assert.equal(f.state.requests.length, 2);
  assert.deepEqual(f.state.sleeps, [expectedWait]);
});

test('RakutenBooks uses bounded exponential backoff and stops after three HTTP 429 attempts', () => {
  const f = fixture([]);
  f.state.response = { status: 429, body: '{}' };

  assert.throws(() => f.context.fetchRakutenBooksJson_('fixture-url'), /RakutenBooks HTTP 429/);
  assert.equal(f.state.requests.length, 3);
  assert.deepEqual(f.state.sleeps, [500, 1000]);
});

test('an over-budget Retry-After leaves the row unchanged and later import stages continue', () => {
  const f = fixture([{ ...pending(), SUMMARY: '既存の説明' }]);
  const laterStages = [];
  let released = false;
  f.state.response = { status: 429, body: '{}', headers: { 'Retry-After': '3600' } };
  Object.assign(f.context, {
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { released = true; } }) },
    ensureFallbackImageColumns_() { laterStages.push('ensureFallback'); },
    refreshSeriesKeyAutoForImport_: () => { laterStages.push('series'); return { changed: 0 }; },
    repairBookUuidsAll_: () => { laterStages.push('uuids'); return { changed: 0 }; },
    batchFetchSynopsisRawByLimit_: () => { laterStages.push('synopsis'); return { processed: 0 }; },
    retryNotFoundSynopsisFromRakutenKobo_: () => { laterStages.push('kobo'); return { processed: 0, error: 0 }; },
    batchFillFallbackImageUrlsByLimit_: () => { laterStages.push('image'); return { processed: 0 }; },
    clearLibrarySearchCache_: () => { laterStages.push('cache'); }
  });
  f.context.SpreadsheetApp.flush = () => { laterStages.push('flush'); };

  const result = f.context.enrichNewBooksAfterImportByLimit_(20);

  assert.equal(result.yomigana.error, 1);
  assert.equal(result.yomigana.notFound, 0);
  assert.deepEqual(laterStages, ['ensureFallback', 'series', 'uuids', 'synopsis', 'kobo', 'image', 'flush', 'cache']);
  assert.equal(f.state.requests.length, 1);
  assert.deepEqual(f.state.sleeps, []);
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.value(0, 'YOMIGANA'), '');
  assert.equal(f.value(0, 'SUMMARY'), '既存の説明');
  assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'NOT_FOUND');
  assert.equal(released, true);
});

test('one 20-book import shares its 10 second 429 wait budget and restores standalone retries', () => {
  const books = Array.from({ length: 20 }, () => ({ ...pending(), SUMMARY: '既存の説明' }));
  const f = fixture(books);
  let released = false;
  let yomiResponses = 0;
  let standaloneResponses = 0;
  const rateLimited = { status: 429, body: '{}', headers: { 'Retry-After': '5' } };
  f.state.response = () => yomiResponses++ % 3 < 2 ? rateLimited : kana;
  Object.assign(f.context, {
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { released = true; } }) },
    ensureFallbackImageColumns_() {},
    refreshSeriesKeyAutoForImport_: () => ({ changed: 0 }),
    repairBookUuidsAll_: () => ({ changed: 0 }),
    batchFetchSynopsisRawByLimit_: () => {
      let errors = 0;
      for (let i = 0; i < 20; i++) {
        let synopsisResponses = 0;
        f.state.response = () => synopsisResponses++ < 2 ? rateLimited : empty;
        try { f.context.fetchRakutenBooksJson_('synopsis-' + i); }
        catch (error) { errors++; }
      }
      return { processed: 20, error: errors };
    },
    retryNotFoundSynopsisFromRakutenKobo_: () => ({ processed: 0, error: 0 }),
    batchFillFallbackImageUrlsByLimit_: () => ({ processed: 0 })
  });

  const result = f.context.enrichNewBooksAfterImportByLimit_(20);
  const rateLimitWaits = f.state.sleeps.filter(ms => ms === 5000);
  assert.equal(rateLimitWaits.reduce((total, ms) => total + ms, 0), 10000);
  assert.equal(result.yomigana.processed, 2);
  assert.equal(result.yomigana.changed, 1);
  assert.equal(result.yomigana.error, 1);
  assert.equal(result.synopsis.processed, 20);
  assert.equal(result.synopsis.error, 20);
  assert.equal(f.state.requests.length, 24);
  assert.equal(f.value(0, 'YOMIGANA'), 'てすと の ほん');
  assert.equal(f.value(1, 'YOMIGANA'), '');
  assert.equal(f.value(0, 'SUMMARY'), '既存の説明');
  assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'NOT_FOUND');
  assert.equal(released, true);

  // After import cleanup, a standalone call again gets its own bounded budget.
  f.state.response = () => standaloneResponses++ < 2 ? rateLimited : empty;
  const standaloneResult = f.context.fetchRakutenBooksJson_('standalone-url');
  assert.equal(standaloneResult.Items.length, 0);
  assert.equal(f.state.requests.length, 27);
  assert.deepEqual(f.state.sleeps.slice(-2), [5000, 5000]);
});

test('Kobo skips untitled and finalized books without spending the request quota', () => {
  const f = fixture([
    { ...pending(), TITLE: '' },
    { ...pending(), SUMMARY_SOURCE: 'NOT_FOUND.' },
    { ...pending(), SUMMARY_SOURCE: 'Manual', SUMMARY: '既存の説明' },
    pending()
  ]);
  const result = f.kobo(1);
  assert.equal(result.skipped, 1);
  assert.equal(result.notFoundDone, 1);
  assert.deepEqual(f.state.writes.map(write => write.row), [5]);
  assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'NOT_FOUND');
  assert.equal(f.value(2, 'SUMMARY'), '既存の説明');
});

test('Kobo successful candidate still uses the normal write path', () => {
  const f = fixture([pending()]);
  f.state.response = ok({ Items: [{ Item: { itemNumber: 'fixture-item' } }] });
  // Candidate ranking is covered elsewhere; retain the real transport/selection/write pipeline.
  f.context.buildRakutenKoboCandidateRecord_ = () => ({ raw: '新しい説明', score: 100 });
  const result = f.kobo(1);
  assert.equal(result.success, 1);
  assert.equal(result.error, 0);
  assert.equal(f.value(0, 'SUMMARY'), '新しい説明');
  assert.equal(f.value(0, 'SUMMARY_SOURCE'), 'RakutenKobo');
});

test('twenty ISBN-less books cannot block the next book', () => {
  const f = fixture([...Array.from({ length: 20 }, () => ({ TITLE: 'ISBNなし' })), pending()]);
  f.state.response = kana;
  const result = f.yomi(20);
  assert.equal(result.skippedNoIsbn, 20);
  assert.equal(result.processed, 1);
  assert.equal(result.changed, 1);
  assert.equal(f.state.requests.length, 1);
  assert.equal(f.state.writes[0].row, 22);
});

test('twenty unresolved books yield to the next book on a fresh execution', () => {
  const books = Array.from({ length: 21 }, pending);
  const first = fixture(books);
  assert.equal(first.yomi(20).notFound, 20);
  // A fresh VM ensures the progress really persisted in Script Properties.
  const second = fixture(books, { properties: first.properties });
  second.state.response = kana;
  assert.equal(second.yomi(1).changed, 1);
  assert.equal(second.state.writes[0].row, 22);
  assert.equal(second.state.requests.length, 1);
});

test('cursor is isolated per spreadsheet and sheet', () => {
  const books = [pending(), pending()];
  const first = fixture(books);
  first.yomi(1);
  for (const identity of [{ sheetId: 456 }, { spreadsheetId: 'another-fixture' }]) {
    const second = fixture(books, { ...identity, properties: first.properties });
    second.state.response = kana;
    second.yomi(1);
    assert.equal(second.state.writes[0].row, 2);
  }
});

test('invalid cursor resets safely after deleted rows or invalid state', () => {
  for (const value of ['999', 'NaN', '-1', '2.5']) {
    const properties = new Map([['newBookImport.yomiganaNextRow.fixture-spreadsheet.123', value]]);
    const f = fixture([pending()], { properties });
    f.state.response = kana;
    assert.equal(f.yomi(1).changed, 1);
    assert.equal(f.state.writes[0].row, 2);
  }
});

test('empty and already completed sheets do not call APIs', () => {
  for (const books of [[], [{ TITLE: '登録済み', ISBN: isbn, YOMIGANA: 'とうろくずみ' }]]) {
    const f = fixture(books);
    assert.equal(f.yomi(20).processed, 0);
    assert.equal(f.state.requests.length, 0);
    assert.equal(f.state.writes.length, 0);
  }
});

test('Rakuten failure does not discard candidates from other synopsis providers', () => {
  const f = fixture([]);
  const records = [];
  f.state.response = { status: 500, body: '{}' };
  f.context.appendSynopsisCandidateRecords_(records, 'RakutenBooks', () => f.context.fetchSynopsisCandidateListFromRakutenBooks_(isbn));
  assert.equal(records.length, 0);
  f.context.appendSynopsisCandidateRecords_(records, 'OpenBD', () => ['ほかの取得元からの説明']);
  assert.equal(records.length, 1);
  assert.equal(records[0].source, 'OpenBD');
});

test('the final import toast retains failure counts after subsequent stages', () => {
  const f = fixture([pending()]);
  let released = false;
  Object.assign(f.context, {
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => { released = true; } }) },
    ensureFallbackImageColumns_() {},
    refreshSeriesKeyAutoForImport_: () => ({ changed: 0 }),
    repairBookUuidsAll_: () => ({ changed: 0 }),
    batchFetchSynopsisRawByLimit_: () => ({ processed: 0 }),
    batchFillFallbackImageUrlsByLimit_: () => ({ processed: 0 })
  });
  f.state.response = { status: 500, body: '{}' };
  const result = f.context.enrichNewBooksAfterImportByLimit_(20);
  assert.equal(result.yomigana.error, 1);
  assert.equal(result.synopsisKobo.error, 1);
  assert.match(f.state.toasts.at(-1), /取得エラー 2 件.*新刊登録後処理/);
  assert.ok(f.state.toasts.some(text => /Kobo救済.*取得エラー1.*新刊登録後処理/.test(text)));
  assert.ok(f.state.toasts.every(text => !text.includes('再試行待ち')));
  assert.equal(released, true);
});

const stages = [
  ['yomi', 'fetchYomiganaFromRakutenBooksByIsbn_', 'YOMIGANA', null, 'よみ'],
  ['synopsis', 'fetchSynopsisFromSources_', 'SUMMARY', 'SUMMARY_SOURCE', { raw: '本文', source: 'OpenBD' }],
  ['kobo', 'fetchBestRakutenKoboSynopsisForContext_', 'SUMMARY', 'SUMMARY_SOURCE', { raw: '本文' }],
  ['image', 'resolveBestFallbackImageUrlByIsbn_', 'FALLBACK_IMAGE_URL', 'FALLBACK_IMAGE_SOURCE',
    { url: 'https://example.test/cover', source: 'OpenBD' }]
];
for (const [stage, fetch, target, status, success] of stages) {
  const book = { TITLE: '本', ISBN: isbn, BOOK_UUID: 'first', SUMMARY_SOURCE: stage === 'kobo' ? 'NOT_FOUND' : '' };
  const inputs = ['TITLE', 'ISBN', 'BOOK_UUID', target];
  if (status) inputs.push(status);
  if (stage === 'kobo') inputs.push('AUTHOR', 'PUBLISHER', 'SERIES_KEY_AUTO');
  for (const key of inputs) {
    test(`${stage} ignores a stale result after ${key} changes`, () => {
      const f = fixture([book]);
      f.context[fetch] = () => {
        f.rows[0][f.col[key] - 1] = key === status ? 'Manual' : '手入力';
        return success;
      };
      const result = f[stage](1);
      assert.equal(result.skippedChanged, 1);
      assert.equal(result.success || result.changed || 0, 0);
      assert.equal(f.state.writes.length + f.state.notes.length, 0);
    });
  }

  test(`${stage} handles a sort across identical titles and ISBNs, then retries from fresh rows`, () => {
    const f = fixture([book, { ...book, BOOK_UUID: 'second' }]);
    f.context[fetch] = () => { f.rows.reverse(); return null; };
    const result = f[stage](1);
    assert.equal(result.skippedChanged, 1);
    assert.equal(result.notFound || result.notFoundDone || 0, 0);
    assert.equal(f.state.writes.length + f.state.notes.length, 0);
    assert.equal(f.state.reads.filter(read => read.height > 1).length, 2); // one scan each for values and formulas
    f.context[fetch] = () => success;
    const retry = f[stage](2);
    assert.equal(retry.success ?? retry.changed, 2);
    assert.equal(retry.skippedChanged, 0);
    assert.equal(f.state.writes[0].row, stage === 'yomi' ? 3 : 2);
    assert.equal(f.value(0, target), success.raw || success.url || success);
  });

  test(`${stage} skips a deleted row`, () => {
    const f = fixture([book]);
    f.context[fetch] = () => { f.rows.pop(); return success; };
    assert.equal(f[stage](1).skippedChanged, 1);
    assert.equal(f.state.writes.length + f.state.notes.length, 0);
  });

  for (const col of [target, status].filter(Boolean)) {
    test(`${stage} protects formulas in ${col} even with unchanged display text`, () => {
      const f = fixture([book, { ...book, BOOK_UUID: 'second' }]);
      f.formulas[0][f.col[col] - 1] = '=""';
      f.context[fetch] = () => { f.formulas[1][f.col[col] - 1] = '=""'; return success; };
      const result = f[stage](1);
      assert.equal(result.processed, 1);
      assert.equal(result.skippedChanged, 1);
      assert.equal(f.state.writes.length + f.state.notes.length, 0);
    });
  }

  if (stage !== 'synopsis' && stage !== 'image') continue;
  test(`${stage} protects later rows on Manual, SKIPPED and ERROR paths`, () => {
    const manual = stage === 'image' ? 'http://example.test/original' : ' 手入力 ';
    const f = fixture([book, { ...book, ISBN: '' }, { ...book, [target]: manual }]);
    f.context[fetch] = () => {
      f.rows[0][f.col[status] - 1] = 'Manual';
      f.rows[1][f.col.ISBN - 1] = isbn;
      f.rows[2][f.col[target] - 1] = '';
      throw new Error('fixture failure');
    };
    const result = f[stage](3);
    assert.equal(result.skippedChanged, 3);
    assert.equal(result.error, 0);
    assert.equal(result.changed || 0, 0);
    assert.equal(f.state.writes.length + f.state.notes.length, 0);
    assert.equal(f.value(2, target), '');
  });
  test(`${stage} only writes the source when there is no new content`, () => {
    const manual = stage === 'image' ? 'http://example.test/original' : ' 手入力 ';
    const f = fixture([book, { ...book, ISBN: '' }, { ...book, [target]: manual }, book]);
    let calls = 0;
    f.context[fetch] = () => {
      if (++calls === 1) throw new Error('fixture failure');
      return null;
    };
    const result = f[stage](4);
    assert.equal(result.skippedChanged, 0);
    assert.equal(result.error, 1);
    assert.equal(result.notFound, 1);
    assert.equal(f.value(2, target), manual);
    assert.deepEqual(f.state.writes.map(w => w.value), ['ERROR', 'SKIPPED', 'Manual', 'NOT_FOUND']);
    assert.match(f.state.notes[0].value, /fixture failure/);
  });
}

test('failure statuses never authorize overwriting existing user content, including on the next pass', () => {
  const f = fixture([{ ...pending(), SUMMARY: '既存の説明', FALLBACK_IMAGE_URL: 'https://example.test/manual',
    FALLBACK_IMAGE_SOURCE: 'ERROR' }]);
  assert.equal(f.kobo(1).processed, 0);
  assert.equal(f.image(1, true).processed, 0);
  assert.equal(f.state.requests.length + f.state.writes.length + f.state.notes.length, 0);
});

test('image retry leaves a cleared failure status intact', () => {
  const f = fixture([{ ...pending(), FALLBACK_IMAGE_SOURCE: 'ERROR' }]);
  f.context.resolveBestFallbackImageUrlByIsbn_ = () => {
    f.rows[0][f.col.FALLBACK_IMAGE_SOURCE - 1] = '';
    return null;
  };
  assert.equal(f.image(1, true).skippedChanged, 1);
  assert.equal(f.state.writes.length + f.state.notes.length, 0);
});

test('image retry still fills an unchanged empty URL after an error', () => {
  const f = fixture([{ ...pending(), FALLBACK_IMAGE_SOURCE: 'ERROR' }]);
  const url = 'https://example.test/recovered';
  f.state.response = ok([{ summary: { cover: url } }]);
  assert.equal(f.image(1).processed, 0);
  assert.equal(f.image(1, true).success, 1);
  assert.equal(f.value(0, 'FALLBACK_IMAGE_URL'), url);
  assert.equal(f.value(0, 'FALLBACK_IMAGE_SOURCE'), 'OpenBD');
});

test('Kobo and yomi transport failures preserve edits made in flight and stop retry work', () => {
  for (const stage of ['kobo', 'yomi']) {
    const f = fixture([pending(), pending()]);
    f.state.response = () => {
      f.rows[0][f.col.SUMMARY - 1] = '入力済み';
      f.rows[0][f.col.YOMIGANA - 1] = 'にゅうりょくずみ';
      return { status: 500, body: '{}' };
    };
    const result = f[stage](2);
    assert.equal(result.error, 1);
    assert.equal(result.processed, 1);
    assert.equal(f.state.writes.length + f.state.notes.length, 0);
  }
});

test('fetched synopsis text keeps formula escaping', () => {
  const f = fixture([{ TITLE: '本', ISBN: isbn }]);
  f.context.fetchSynopsisFromSources_ = () => ({ raw: '=1+1', source: 'OpenBD' });
  assert.equal(f.synopsis(1).success, 1);
  assert.equal(f.value(0, 'SUMMARY'), "'=1+1");
});

test('provider transport errors cannot expose credentials to import diagnostics', () => {
  for (const stage of ['yomi', 'kobo']) {
    const f = fixture([pending()]);
    f.state.response = url => new Error('Unavailable ' + url);
    assert.equal(f[stage](1).error, 1);
    assert.doesNotMatch(JSON.stringify(f.state.logs.map(parts => parts.map(String))), /fixture-app|fixture-access/);
  }
});

test('reading misses skip only their ISBN, use no slots and expire even when read again', () => {
  const ids = ['a', 'b'];
  const second = '9784098501816';
  const f = fixture(ids.map((BOOK_UUID, i) => ({ TITLE: '本', ISBN: i ? second : isbn, BOOK_UUID })));
  const { context: c, state } = f;
  const cache = new Map();
  c.CacheService = { getScriptCache: () => ({
    get(key) { const entry = cache.get(key); return entry && state.now < entry.until ? entry.value : null; },
    put(key, value, seconds) { cache.set(key, { value, until: state.now + seconds * 1000 }); }
  }) };
  c.normalizeBookUuid_ = id => id;
  c.isValidBookUuid_ = id => ids.includes(id);
  const run = importId => c.fillMissingYomiganaForImport_(c.getSheet(), 1, {
    limit: 1, remaining: 1, after: '', deadline: state.now + 60000, lastStart: null, importId
  });
  assert.equal(run('first').notFound, 1);
  assert.equal(state.requests.length, 1);
  state.now += 5 * 3600000;
  state.response = ok({ Items: [{ Item: { isbn: second, titleKana: 'ホン' } }] });
  const result = run('second');
  assert.equal(result.cachedMisses, 1);
  assert.equal(result.changed, 1);
  assert.equal(f.value(1, 'YOMIGANA'), 'ほん');
  assert.equal(state.requests.length, 2);
  state.now += 3600000;
  state.response = kana;
  assert.equal(run('third').changed, 1);
  assert.equal(state.requests.length, 3);
});

test('reading errors, malformed replies and mismatches never suppress a later lookup', () => {
  for (const response of [ok({ Items: [], error_description: 'provider' }),
    ...[1, 'bad', {}, [], false, null].map(count => ok({ Items: [], count })),
    ok({ Items: [{}] }), ok({ Items: [{ Item: { isbn: '9784098501816' } }] }),
    { status: 503, body: '{}' }, { status: 200, body: 'not json' }]) {
    const f = fixture([pending()]);
    const c = f.context;
    const entries = new Map();
    c.CacheService = { getScriptCache: () => entries };
    entries.put = (key, value) => entries.set(key, value);
    f.state.response = response;
    try { c.fetchYomiganaFromRakutenBooksByIsbn_(isbn, 'attempt'); }
    catch (error) { assert.match(String(error), /HTTP|応答/); }
    assert.equal(c.hasRecentYomiganaMiss_(isbn), false);
    c.CacheService.getScriptCache = () => { throw Error('cache unavailable'); };
    assert.equal(c.hasRecentYomiganaMiss_(isbn), false);
    f.state.response = kana;
    assert.equal(c.fetchYomiganaFromRakutenBooksByIsbn_(isbn, 'again'), 'てすと の ほん');
  }
});

test('one timing sample per synopsis pass and no stale writes across a resume', () => {
  const ids = [1, 2, 3].map(n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'));
  const f = fixture(ids.map(BOOK_UUID => ({ TITLE: '計測用の本', ISBN: isbn, BOOK_UUID })));
  const { context: c, state } = f;
  c.normalizeBookUuid_ = id => id;
  c.isValidBookUuid_ = id => ids.includes(id);
  const response = url => url.includes('openbd.jp') ? ok([{ summary: {
    content: '書庫で見つけた古い本の謎を二人の少年が解いていく、夏休みの冒険の物語。'
  } }]) : { status: 503, body: '' };
  state.response = url => { state.now += 50; return response(url); };
  c.Utilities.sleep = ms => { state.now += ms; };
  let batches = 0;
  c.UrlFetchApp.fetchAll = requests => {
    if (++batches === 1) f.rows[1][f.col.SUMMARY - 1] = '編集中';
    state.now += 100;
    return requests.map(({ url }) => ({
      getResponseCode: () => response(url).status,
      getContentText: () => response(url).body
    }));
  };
  const first = { after: '', remaining: 2, deadline: state.now + 60000, started: false };
  const result = c.batchFetchSynopsisRawByLimit_(2, first);
  assert.equal(result.success, 1);
  assert.equal(result.skippedChanged, 1);
  assert.equal(f.value(1, 'SUMMARY'), '編集中');
  assert.equal(f.value(1, 'SUMMARY_SOURCE'), '');
  assert.equal(first.after, ids[1]);
  assert.equal(first.synopsisSampled, true);
  const resumed = { after: first.after, synopsisSampled: first.synopsisSampled, remaining: 2, deadline: state.now + 60000, started: false };
  assert.equal(c.batchFetchSynopsisRawByLimit_(2, resumed).success, 1);
  assert.equal(state.requests.length, 4);
  assert.equal(batches, 2);
  const logs = state.logs.filter(([s]) => s.startsWith('{')).map(([s]) => JSON.parse(s));
  const calls = logs.filter(r => r.operation === 'synopsisSources');
  assert.deepEqual(calls.map(r => r.mode), ['serial', 'parallel', 'parallel']);
  assert.equal(calls[0].sources.Hanmoto.fetchMs, 50);
  assert.equal(calls[1].sources.Hanmoto.fetchMs, null);
  assert.equal(calls[1].batchMs, 100);
  assert.equal(calls[2].selected, 'OpenBD');
  assert.deepEqual(logs.filter(r => r.operation === 'synopsisSheetTiming').map(r => r.sleepMs), [700, 350]);
  assert.doesNotMatch(JSON.stringify(state.logs), /9784098501809|計測用の本|fixture-access|編集中/);
});

// Integration coverage for the real sheet loop, scoring and live-row guards.
const pairedIds = ['9780000000002', '9780000000019', '9780000000026', '9780000000033'];
const pairText = id => '港町の小さな図書館で、静かな夜に不思議な冒険が始まる。第' + (pairedIds.indexOf(id) + 1) + '巻の物語。';
function pairedFixture(n = 4) {
  const books = pairedIds.slice(0, n).map((ISBN, i) => ({
    TITLE: '航海記 ' + i, ISBN, BOOK_UUID: '00000000-0000-4000-8000-' + String(i + 1).padStart(12, '0')
  }));
  const f = fixture(books);
  const { context: c, state } = f;
  const store = new Map();
  c.CacheService = { getScriptCache: () => ({ get: k => store.get(k), put: (k, v) => store.set(k, v) }) };
  c.normalizeBookUuid_ = id => id;
  c.isValidBookUuid_ = id => books.some(b => b.BOOK_UUID === id);
  c.Utilities.sleep = ms => { state.now += ms; };
  const slice = { importId: 'batch-1', automatic: true, limit: 20, remaining: 20, after: '',
    lastStart: null, deadline: state.now + 120000, synopsisSampled: true };
  const groups = [], singleH = [], rakutenIds = [];
  const respond = (url, batch) => {
    const id = pairedIds.find(code => url.includes(code));
    if (url.includes('www.hanmoto.com')) {
      if (!batch) singleH.push(id);
      return (f.hanmoto && f.hanmoto(id, batch)) ||
        { status: 200, body: '<meta name="description" content="' + pairText(id) + '">' };
    }
    if (url.includes('openapi.rakuten.co.jp')) {
      rakutenIds.push(id);
      return f.rakuten ? f.rakuten(id) : empty;
    }
    return url.includes('openbd.jp') ? ok([null]) : ok({ items: [] });
  };
  state.response = url => respond(url, false);
  c.UrlFetchApp.fetchAll = requests => {
    const ids = Array.from(requests).filter(r => r.url.includes('www.hanmoto.com')).map(r => r.url.split('/').pop());
    groups.push(ids);
    assert.ok(ids.length <= 2);
    if (f.beforeBatch) f.beforeBatch(groups.length, ids);
    return requests.map(({ url }) => {
      const res = respond(url, true);
      return { getResponseCode: () => res.status, getHeaders: () => res.headers || {}, getContentText: () => res.body };
    });
  };
  return Object.assign(f, { slice, groups, singleH, rakutenIds, store, books,
    run: () => c.batchFetchSynopsisRawByLimit_(20, slice) });
}

test('adjacent Hanmoto lookups share a batch without sharing another provider or swapping books', () => {
  const f = pairedFixture();
  assert.equal(f.run().success, 4);
  assert.deepEqual(f.groups, [pairedIds.slice(0, 2), [], pairedIds.slice(2), []]);
  assert.deepEqual(f.rakutenIds, pairedIds);
  pairedIds.forEach((id, i) => assert.equal(f.value(i, 'SUMMARY'), pairText(id)));
  assert.doesNotMatch(JSON.stringify(f.state.logs), /9780000|batch-1|fixture-app|fixture-access|航海記/);
});

for (const failed of [0, 1]) {
  test('pair gateway timeout at index ' + failed + ' retries only that book and stops pairing', () => {
    const f = pairedFixture();
    f.hanmoto = (id, batch) => id === pairedIds[failed] && batch && { status: 504, body: '' };
    assert.equal(f.run().success, 4);
    assert.deepEqual(f.singleH, [pairedIds[failed]]);
    assert.deepEqual(f.groups, [pairedIds.slice(0, 2), [], [pairedIds[2]], [pairedIds[3]]]);
    assert.equal(f.slice.hanmotoSerial, true);
    pairedIds.forEach((id, i) => assert.equal(f.value(i, 'SUMMARY'), pairText(id)));
  });
}

test('a rate limit or explicit retry delay never triggers a second request for that book', () => {
  for (const status of [429, 503]) {
    const f = pairedFixture();
    f.hanmoto = id => id === pairedIds[1] && { status, body: '', headers: { 'Retry-After': '45' } };
    assert.equal(f.run().success, 1);
    assert.equal(f.slice.hanmotoSerial, true);
    assert.deepEqual(f.singleH, []);
    assert.equal(f.value(1, 'SUMMARY'), '');
    assert.equal(f.value(1, 'SUMMARY_SOURCE'), '');
    assert.equal(f.slice.after, f.books[0].BOOK_UUID);
    assert.equal(f.slice.failed, true);
  }
});

test('Hanmoto Retry-After survives a slice boundary and suppresses a paired gateway retry', () => {
  for (const limited of [0, 1]) {
    const f = pairedFixture();
    f.hanmoto = id => id === pairedIds[limited]
      ? { status: 429, body: '', headers: { 'Retry-After': '300' } } : { status: 504, body: '' };
    f.rakuten = id => ok({ Items: [{ Item: { isbn: id, itemCaption: pairText(id) } }] });
    f.beforeBatch = n => { if (n === 1) f.state.now += 50000; };
    f.slice.deadline = f.state.now + 50000;
    assert.equal(f.run().success, 1);
    assert.equal(f.slice.hanmotoResumeAt, f.state.now - 350 + 300000);
    f.state.now += 10000;
    Object.assign(f.slice, { remaining: 20, more: false, lastStart: null, deadline: f.state.now + 120000 });
    assert.equal(f.run().success, 3);
    assert.deepEqual(f.singleH, []);
    assert.deepEqual(f.groups, [pairedIds.slice(0, 2), [], [], []]);
  }
});

test('a fresh Retry-After on the standalone retry of the second book stops new requests', () => {
  const f = pairedFixture();
  f.hanmoto = (id, batch) => id === pairedIds[1] &&
    (batch ? { status: 504, body: '' } : { status: 429, body: '', headers: { 'Retry-After': '300' } });
  assert.equal(f.run().success, 1);
  assert.deepEqual(f.singleH, [pairedIds[1]]);
  assert.equal(f.value(1, 'SUMMARY_SOURCE'), '');
  assert.equal(f.slice.after, f.books[0].BOOK_UUID);
  assert.equal(f.slice.hanmotoResumeAt, f.state.now + 300000);
  assert.deepEqual(f.groups, [pairedIds.slice(0, 2), []]);
});

test('cooldown ending during another provider call does not turn an unqueried book into NOT_FOUND', () => {
  const f = pairedFixture(2);
  f.slice.hanmotoSerial = true;
  f.slice.hanmotoResumeAt = f.state.now + 1000;
  f.beforeBatch = () => { f.state.now += 2000; };
  assert.equal(f.run().error, 1);
  assert.deepEqual(f.groups, [[]]);
  assert.equal(f.slice.after, '');
  assert.equal(f.value(0, 'SUMMARY_SOURCE'), '');
});

test('a failed pair transport falls back once, then returns to one book at a time', () => {
  const f = pairedFixture();
  f.beforeBatch = n => { if (n === 1) throw Error('timeout with fixture-access'); };
  assert.equal(f.run().success, 4);
  assert.equal(f.slice.hanmotoSerial, true);
  assert.deepEqual(f.singleH, [pairedIds[0]]);
  assert.deepEqual(f.groups.slice(1), pairedIds.slice(1).map(id => [id]));
  assert.doesNotMatch(JSON.stringify(f.state.logs), /fixture-access/);
});

test('an edit in flight protects the second row, and interruption never checkpoints a prefetched row', () => {
  const f = pairedFixture(2);
  f.beforeBatch = n => { if (n === 1) f.rows[1][f.col.ISBN - 1] = pairedIds[3]; };
  assert.equal(f.run().skippedChanged, 1);
  assert.equal(f.value(1, 'SUMMARY'), '');
  assert.equal(f.value(1, 'SUMMARY_SOURCE'), '');
  const expired = pairedFixture(2);
  expired.beforeBatch = () => { expired.state.now = expired.slice.deadline; };
  assert.equal(expired.run().processed, 1);
  assert.equal(expired.slice.after, expired.books[0].BOOK_UUID);
  assert.equal(expired.slice.more, true);
  assert.equal(expired.value(1, 'SUMMARY'), '');
});

test('lookahead respects the stage cap, clock, manual text, source, formulas, sample and duplicate ISBN', () => {
  for (const mode of ['cap', 'clock', 'manual', 'source', 'formula', 'duplicate', 'sample', 'serial']) {
    const f = pairedFixture(2);
    if (mode === 'cap') f.slice.remaining = 1;
    if (mode === 'clock') f.slice.deadline = f.state.now + 30000;
    if (mode === 'manual') f.rows[1][f.col.SUMMARY - 1] = '手入力';
    if (mode === 'source') f.rows[1][f.col.SUMMARY_SOURCE - 1] = 'Manual';
    if (mode === 'formula') f.formulas[1][f.col.SUMMARY - 1] = '=A1';
    if (mode === 'duplicate') f.rows[1][f.col.ISBN - 1] = pairedIds[0];
    if (mode === 'sample') f.slice.synopsisSampled = false;
    if (mode === 'serial') f.slice.hanmotoSerial = true;
    f.run();
    assert.ok(f.groups.every(ids => ids.length <= 1), mode);
    if (mode === 'manual') assert.equal(f.value(1, 'SUMMARY'), '手入力');
  }
});

test('one Rakuten Books call supplies reading, synopsis and cover even across separate slices', () => {
  const f = pairedFixture(2);
  f.rakuten = id => ok({ Items: [{ Item: { isbn: id, titleKana: 'トショカン',
    contents: pairText(id).repeat(5), largeImageUrl: 'https://covers.example.org/' + id + '.jpg' } }] });
  const c = f.context;
  const fresh = () => ({ ...f.slice, after: '', remaining: 20, lastStart: null });
  assert.equal(c.fillMissingYomiganaForImport_(c.getSheet(), 20, fresh()).changed, 2);
  assert.equal(f.store.size, 2);
  assert.equal(f.run().success, 2);
  assert.equal(c.batchFillFallbackImageUrlsByLimit_(20, { retryFailed: false, slice: fresh() }).success, 2);
  assert.deepEqual(f.rakutenIds, pairedIds.slice(0, 2));
  for (let i = 0; i < 2; i++) {
    assert.equal(f.value(i, 'YOMIGANA'), 'としょかん');
    assert.equal(f.value(i, 'SUMMARY'), pairText(pairedIds[i]).repeat(5));
    assert.equal(f.value(i, 'FALLBACK_IMAGE_URL'), 'https://covers.example.org/' + pairedIds[i] + '.jpg');
  }
});

console.log(`Import retry checks passed (${cases} cases).`);
require('./check-rakuten-import-cache.js');
require('./check-import-kobo-fast.js');
require('./check-synopsis-fetch.js');
