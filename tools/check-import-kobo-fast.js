const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const files = ['config.js', 'NewBookImport.js', 'あらすじ取得_kobo.js'];
const source = files.map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n');
const uuid = id => `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`;

function fixture(books) {
  const calls = [];
  const context = vm.createContext({
    SpreadsheetApp: {
      flush: () => calls.push(['flush']),
      getActive: () => ({ toast: message => calls.push(['toast', message]) })
    },
    Utilities: { sleep: ms => calls.push(['sleep', ms]) },
    SYNOPSIS_FETCH_CONFIG: { KOBO_RETRY_BATCH_SIZE: 50, MAX_EXECUTION_MS: 120000, SLEEP_MS: 100, KOBO_API_SLEEP_MS: 100 },
    SYNOPSIS_SOURCE: { NOT_FOUND: 'NOT_FOUND', NOT_FOUND_DONE: 'NOT_FOUND.', RAKUTEN_KOBO: 'RakutenKobo' }
  });
  vm.runInContext(source, context);
  const col = vm.runInContext('CONFIG.COL', context);
  const rows = books.map((book, index) => ({
    TITLE: `検証用書籍 ${index + 1}`, BOOK_UUID: uuid(index + 1), ...book
  }));
  const columnKeys = Object.fromEntries(['TITLE', 'BOOK_UUID', 'SUMMARY', 'SUMMARY_SOURCE', 'ISBN', 'AUTHOR',
    'PUBLISHER', 'SERIES_KEY_AUTO'].map(key => [col[key], key]));
  const sheet = {
    getLastRow: () => rows.length + 1,
    getMaxRows: () => rows.length + 1,
    getRange(rowNumber, column, height = 1, width = 1) {
      const read = (kind, value) => {
        assert.ok(rowNumber >= 2 && rowNumber + height - 1 <= rows.length + 1);
        calls.push([kind, rowNumber, column, height, width]);
        return rows.slice(rowNumber - 2, rowNumber - 2 + height).map(row =>
          Array.from({ length: width }, (_, offset) => value(row, columnKeys[column + offset])));
      };
      return {
        getDisplayValues: () => read('display', (row, key) => String(row[key] ?? '')),
        getFormulas: () => read('formulas', (row, key) => row.formulas?.[key] ?? '')
      };
    }
  };
  Object.assign(context, {
    getSheet: () => sheet,
    getLastDataRow: () => { calls.push(['title extent']); return sheet.getLastRow(); },
    ensureSynopsisColumns_: () => calls.push(['header']),
    setSynopsisSourceValidation_: () => calls.push(['validation']),
    clearLibrarySearchCache_: () => calls.push(['cache']),
    fetchBestRakutenKoboSynopsisForContext_: search => { calls.push(['fetch', search.title]); return null; },
    writeSynopsisResult_: (_sheet, rowNumber, raw, status) => {
      rows[rowNumber - 2].SUMMARY_SOURCE = status;
      calls.push(['write', rowNumber, raw, status]);
    }
  });
  return { context, rows, col, calls, run: slice => ({ ...context.retryNotFoundSynopsisFromRakutenKoboByLimit_(50, slice) }) };
}

const slice = (after = '', limit = 20) => ({
  after, remaining: limit, limit, deadline: Date.now() + 60000, lastStart: null, more: false
});
const emptyResult = { processed: 0, success: 0, notFoundDone: 0, skipped: 0, skippedChanged: 0, error: 0 };
const ofKind = (f, kind) => f.calls.filter(call => call[0] === kind);

{
  const books = Array.from({ length: 2000 }, (_, i) => ({
    SUMMARY_SOURCE: ['NOT_FOUND.', 'Manual', 'RakutenKobo', 'Hanmoto', 'ERROR', '', ' NOT_FOUND'][i % 7]
  }));
  const f = fixture(books);
  const state = slice(uuid(10));
  const before = { ...state };
  assert.deepEqual(f.run(state), emptyResult);
  assert.deepEqual(f.calls, [['display', 2, f.col.SUMMARY_SOURCE, books.length, 1]]);
  assert.deepEqual(state, before);
}

{
  const f = fixture([]);
  assert.deepEqual(f.run(slice()), emptyResult);
  assert.deepEqual(f.calls, []);
}

{
  const f = fixture([
    { SUMMARY_SOURCE: 'NOT_FOUND', BOOK_UUID: uuid(50) },
    { SUMMARY_SOURCE: 'NOT_FOUND', SUMMARY: '手入力' },
    { SUMMARY_SOURCE: 'NOT_FOUND', formulas: { SUMMARY: '=IF(TRUE,"","")' } },
    { SUMMARY_SOURCE: 'NOT_FOUND', formulas: { SUMMARY_SOURCE: '="NOT_FOUND"' } },
    {}
  ]);
  // The preceding synopsis stage can create a target and physical order can
  // differ from UUID order. Both old and new NOT_FOUND values are eligible.
  f.rows[4].SUMMARY_SOURCE = 'NOT_FOUND';
  const state = slice('', 1);
  assert.deepEqual(f.run(state), { ...emptyResult, processed: 1, notFoundDone: 1, skipped: 3 });
  assert.equal(state.after, uuid(5));
  assert.equal(state.more, true);
  assert.deepEqual(ofKind(f, 'fetch'), [['fetch', '検証用書籍 5']]);
  assert.deepEqual(ofKind(f, 'write'), [['write', 6, '', 'NOT_FOUND.']]);
  assert.deepEqual(f.run(slice(state.after)), { ...emptyResult, processed: 1, notFoundDone: 1 });
  assert.deepEqual(ofKind(f, 'write'), [['write', 6, '', 'NOT_FOUND.'], ['write', 2, '', 'NOT_FOUND.']]);
  assert.equal(f.rows[1].SUMMARY, '手入力');
  assert.equal(f.rows[2].SUMMARY_SOURCE, 'NOT_FOUND');
  assert.equal(f.rows[3].SUMMARY_SOURCE, 'NOT_FOUND');
}

for (const change of [
  f => f.rows.reverse(),
  f => { f.rows[0].AUTHOR = '手直し済み'; },
  f => { f.rows[0].formulas = { SUMMARY: '=""' }; }
]) {
  const f = fixture([{ SUMMARY_SOURCE: 'NOT_FOUND' }, {}]);
  f.context.fetchBestRakutenKoboSynopsisForContext_ = () => {
    change(f);
    return { raw: '検索結果' };
  };
  assert.deepEqual(f.run(slice()), { ...emptyResult, processed: 1, skippedChanged: 1 });
  assert.deepEqual(ofKind(f, 'write'), []);
}

{
  const f = fixture([{ SUMMARY_SOURCE: 'NOT_FOUND.' }]);
  assert.deepEqual(f.run(), emptyResult);
  assert.deepEqual(ofKind(f, 'validation'), [['validation']]);
  assert.equal(ofKind(f, 'toast').length, 1);
  assert.deepEqual(ofKind(f, 'display'), [['display', 2, 1, 1, f.col.MAX]]);
}

console.log('Kobo import preflight, continuation, stale-row protection and standalone checks passed');
