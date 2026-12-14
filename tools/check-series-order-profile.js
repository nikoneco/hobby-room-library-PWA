const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const logs = [], alerts = [], callbacks = [];
const menu = {
  addItem(label, callback) { callbacks.push(callback); return this; },
  addSeparator() { return this; }, addSubMenu() { return this; }, addToUi() {}
};
const ui = {
  createMenu: () => menu, ButtonSet: { OK: 'ok' },
  alert: (...args) => alerts.push(args.join(' '))
};
const server = vm.createContext({
  console: { log: message => logs.push(message) },
  SpreadsheetApp: { getUi: () => ui }
});
for (const file of ['config.js', 'Webアプリ.js', 'SheetModes.js', 'debug専用.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), server);
}
server.onOpen();
for (const name of ['profileSeriesOrderFullFirst_', 'profileSeriesOrderCheckedFirst_', 'profileUncachedLibraryBuild_']) {
  assert(callbacks.includes(name));
  assert.equal(typeof server[name], 'function');
}

const height = 9095, width = 37;
const cells = new Map();
const uuid = '00000000-0000-4000-8000-000000000123';
const put = (row, col, value) => cells.set((row - 1) * width + col - 1, value);
put(2, 3, 'sensitive-series-id');
put(3, 3, uuid);
put(3, 4, 0);
const reads = [];
const sheet = {
  getLastRow: () => height, getLastColumn: () => width,
  getRange(r, c, h, w) {
    assert(r > 0 && c > 0 && r + h <= height + 1 && c + w <= width + 1);
    return {
      getValues() {
        reads.push([r, c, h, w]);
        return Array.from({length:h}, (_,i) => Array.from({length:w},
          (_,j) => cells.get((r+i-1)*width+c+j-1) ?? ''));
      },
      createTextFinder(pattern) {
        return {
          useRegularExpression(flag) { assert(flag); return this; },
          matchFormulaText() { return this; },
          findNext() {
            return [...cells].some(([k,v]) => Math.floor(k/width) >= r-1 && Math.floor(k/width) < r+h-1 &&
              k%width >= c-1 && k%width < c+w-1 && new RegExp(pattern).test(String(v))) ? {} : null;
          }
        };
      }
    };
  }
};
server.getLibrarySpreadsheet_ = () => ({ getSheetByName: n => n === 'series_order' ? sheet : null });
server.getLibraryDatasetRevision_ = () => 'r';
const read = () => server.readCheckedSeriesOrders_(sheet, height, width, {});
assert.equal(read().length, 128);
const perf = {};
assert.equal(server.loadSeriesOrderValues_(perf).length, 128);
assert.equal(perf.orderCellsRead, 4736);
assert.equal(perf.orderCellsAvailable, 336515);
assert(Number.isFinite(perf.orderTailMs) && Number.isFinite(perf.orderFetchMs));
function withProbe(findNext) {
  return {getRange(r, c, h, w) {
    if (r === 1) return sheet.getRange(r, c, h, w);
    assert.deepEqual([r, c, h, w], [129, 1, height-128, width]);
    return {createTextFinder: () => ({useRegularExpression() {return this;},
      matchFormulaText: formula => ({findNext: () => findNext(formula)})})};
  }};
}
for (const probe of [flag => flag ? {} : null, flag => flag ? null : {}, () => undefined]) {
  assert.equal(server.readCheckedSeriesOrders_(withProbe(probe), height, width).length, height);
}
const failed = {};
assert.equal(server.readCheckedSeriesOrders_(withProbe(() => {throw Error('service');}),
  height, width, failed).length, height);
assert.equal(failed.orderProbeFailures, 1);
assert.throws(() => server.readCheckedSeriesOrders_({getRange: () => {throw Error('values');}},
  height, width, {}), /values/);
assert.equal(server.readCheckedSeriesOrders_(withProbe(() => null), 128, width).length, 128);
put(9095, 2, '');
assert.equal(read().length, 128);
for (const reverse of [false, true]) {
  reads.length = 0;
  const result = server.profileSeriesOrderReads_(reverse);
  assert(result.equal && result.stable);
  assert.equal(result.entries, 1);
  assert.deepEqual(reads.map(r => r[2]), reverse ? [128,height] : [height,128]);
}
put(2, 36, 'last-block');
put(9095, 36, uuid);
put(9095, 37, -1.5);
assert.equal(read()[9094][36], -1.5);
assert.equal(server.profileSeriesOrderCheckedFirst_().entries, 2);
put(129, 3, uuid);
put(129, 4, '4');
assert.equal(read()[128][2], uuid);
const original = server.readCheckedSeriesOrders_;
server.readCheckedSeriesOrders_ = () => [[],[]];
assert.equal(server.profileSeriesOrderFullFirst_().equal, false);
server.readCheckedSeriesOrders_ = original;
let seq = 0;
server.getLibraryDatasetRevision_ = () => String(seq++);
assert.equal(server.profileSeriesOrderFullFirst_().stable, false);
server.getLibraryDatasetRevision_ = () => 'r';
server.buildLibraryDataset_ = perf => {
  Object.assign(perf, { seriesOrderReadMs: 45, seriesOrderSetupMs: 15, seriesOrderValuesMs: 30 });
  return { rows: [[uuid]], index: [{ searchKey: uuid, seriesDisplayTitle: '', seriesSearchTitle: '',
    seriesCount: 1, seriesOrder: 0, links: {} }], suggest: {}, advancedOptions: {} };
};
assert.equal(server.profileUncachedLibraryBuild_().ordered, 1);
assert.equal(alerts.length, 6);
for (const message of [...alerts, ...logs]) {
  assert(!message.includes(uuid) && !message.includes('sensitive-series-id'));
}
console.log('Series order menu, read bounds, trailing records, comparisons and diagnostic privacy OK');
