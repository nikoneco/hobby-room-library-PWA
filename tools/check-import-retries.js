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
    ensureFallbackImageColumns_() {}, setFallbackImageSourceValidation_() {},
    buildRakutenKoboKeywordCandidates_: () => ['fixture query']
  });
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

console.log(`Import retry checks passed (${cases} cases).`);
require('./check-synopsis-fetch.js');
