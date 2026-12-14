const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const callbacks = [], output = [];
const menu = {
  addItem(label, fn) { if (label.startsWith('目録比較')) callbacks.push(fn); return this; },
  addSeparator() { return this; }, addSubMenu() { return this; }, addToUi() {}
};
const ui = {
  createMenu: () => menu, ButtonSet: { OK: 'ok' },
  alert: (...args) => output.push(args.join(' '))
};
const reads = [], lookups = [];
let clock = 0, titles, hint, alter, fail, missing;
const main = {
  getParent: () => ss, getMaxRows: () => titles.length + 1,
  getLastRow: () => titles.findLastIndex(Boolean) + 2,
  getRange(r, c, h, w) {
    assert.equal(c, 9);
    assert(r >= 2 && r + (h || 1) - 1 <= main.getMaxRows());
    if (!h) return { getDisplayValue() { clock += 2; return titles[r-2]; } };
    assert.equal(r, 2);
    assert.equal(w, 20);
    return { getDisplayValues() {
      if (fail) throw new Error('bulk failure');
      reads.push(h);
      clock += h * 10;
      return titles.slice(0, h).map((v, i) => {
        const row = Array(w).fill('');
        row[0] = v;
        row[16] = 'private-summary';
        row[19] = alter && reads.length === 2 ? 'changed' : String(i);
        return row;
      });
    }};
  }
};
const data = { getRange(a1) {
  assert.equal(a1, 'L2');
  return { getDisplayValue() {
    if (hint instanceof Error) throw hint;
    clock += 3;
    return hint;
  }};
}};
const ss = { getSheetByName(name) {
  lookups.push(name);
  clock += 7;
  return name === '目録' ? main : name === 'データ' && !missing ? data : null;
}};
const record = s => output.push(s);
const server = vm.createContext({
  Date: { now: () => clock },
  console: { log: record, warn: record, error: record },
  SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ss }
});
for (const file of ['config.js', 'Webアプリ.js', 'SheetModes.js', 'debug専用.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), server);
}
server.getLastDataRow = (sheet, col) => {
  assert.equal(sheet, main);
  assert.equal(col, 9);
  clock += 40;
  return main.getLastRow();
};
server.getLibraryDatasetRevision_ = () => 'r';
server.onOpen();
assert.equal(callbacks.length, 4);
const modes = ['current', 'batch', 'full', 'data'];
const orders = [];
titles = ['private-title', ' \u00A0\u200B\uFEFF', 'B', 'C', '', ''];
hint = '5';
function run(i) {
  reads.length = lookups.length = 0;
  assert(callbacks[i].endsWith('_'));
  const result = server[callbacks[i]]();
  record(JSON.stringify(result));
  return result;
}
for (const [i, first] of modes.entries()) {
  const {timings, books, cols, stable, equal} = run(i);
  assert(stable && equal);
  assert.equal(books, 3);
  assert.equal(cols, 20);
  const order = Array.from(timings, t => t.mode);
  assert.deepEqual(order.slice().sort(), modes.slice().sort());
  assert.equal(order[0], first);
  assert.equal(lookups[0], first === 'data' ? 'データ' : '目録');
  assert.deepEqual(reads, order.map(m => ({current:4, data:4, batch:5, full:6})[m]));
  for (const {mode, ms, perf} of timings) {
    assert.equal(ms, ({current:61, batch:67, full:67, data:68})[mode]);
    assert.equal(ms, (perf.dataFirstMs || 0) + perf.catalogSheetMs + perf.catalogLastRowMs +
      perf.catalogRangeMs + perf.catalogDisplayValuesMs + perf.catalogFilterMs);
  }
  orders.push(order);
}
for (let i = 0; i < 4; i++) assert.equal(new Set(orders.map(o => o[i])).size, 4);
assert.equal(new Set(orders.flatMap(o => o.slice(1).map((m,i) => o[i] + m))).size, 12);
for (hint of ['1', '3', '4', '6', '8', '', '#N/A', new Error('no hint')]) {
  const result = run(1);
  assert(result.equal);
  assert.equal(result.timings[0].perf.catalogFallbackScanMs, 40);
}
missing = true;
assert.equal(server.readCatalogForProfile_(true, 20, {}).length, 3);
assert.throws(() => run(3), /データシート/);
missing = false;
titles = ['private-title', 'B'];
hint = '3';
assert(run(1).equal);
assert.deepEqual(reads, [2,2,2,2]);
fail = true;
assert.throws(() => run(1), /bulk failure/);
fail = false;
alter = true;
assert.equal(run(0).equal, false);
alter = false;
titles = ['A', '', 'C'];
hint = '2';
assert.equal(run(1).equal, false); // 古いヒントの次が空行でも、全行との照合で検出
titles = ['', '', ''];
hint = '1';
assert.equal(run(3).books, 0);
assert.deepEqual(reads, [3]);
let rev = 0;
server.getLibraryDatasetRevision_ = () => String(rev++);
assert.equal(run(1).stable, false);
server.getLibraryDatasetRevision_ = () => 'unavailable';
assert.equal(run(2).stable, false);
assert(!output.join('\n').includes('private-'));
console.log('Catalog menu, balanced reads, cost attribution, validation and privacy OK');
