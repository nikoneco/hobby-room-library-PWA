const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const zlib = require('node:zlib');

// Run the production worker and API with a synthetic workbook and deterministic time.
// Hooks at build and write boundaries model another GAS execution changing shared state.
const root = path.resolve(__dirname, '..');
const source = [
  'config.js', 'Webアプリ.js', 'コード.js', 'あらすじ取得_Main.js', 'SeriesRegistry.js',
  'LibraryEdits.js', 'NewBookImport.js', 'SheetModes.js', 'SearchSnapshot.js'
]
  .map(file => new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file }));
const quietMs = 5 * 60 * 1000;
const snapshotName = '検索データ保存';
const sheetMarker = 'shumi-library-search-v1';
const sheetId = 'fixture-library';
const bindingKey = 'library.search.binding.v1';
const commitKey = 'library.search.commit.v1';
const summary = '本文専用のあらすじ';
const memo = '公開索引へ入れてはいけないメモ';
const externalLink = 'https://example.test/detail-only';

function makeSheet(state, name, spreadsheet) {
  const cells = new Map();
  let maxRows = 1000;
  const key = (row, col) => `${row}:${col}`;
  const sheet = {
    cells,
    hidden: false,
    getName: () => name,
    getParent: () => spreadsheet,
    getSheetId: () => name === snapshotName ? 200 : 100,
    hideSheet() { this.hidden = true; return this; },
    isSheetHidden() { return this.hidden; },
    getMaxRows: () => maxRows,
    insertRowsAfter(_row, count) { maxRows += count; return this; },
    getLastRow: () => Math.max(0, ...Array.from(cells.keys(), cell => Number(cell.split(':')[0]))),
    getRange(row, col, height = 1, width = 1) {
      if (typeof row === 'string') {
        const match = /^A(\d+)(?::A(\d+))?$/.exec(row);
        assert.ok(match, `unsupported fixture range ${row}`);
        row = Number(match[1]);
        col = 1;
        height = match[2] ? Number(match[2]) - row + 1 : 1;
      }
      assert.ok(row + height - 1 <= maxRows);
      const getValues = () => {
        if (name === snapshotName) state.snapshotReads++;
        return Array.from({ length: height }, (_, y) =>
          Array.from({ length: width }, (_, x) => cells.get(key(row + y, col + x)) ?? ''));
      };
      return {
        getSheet: () => sheet,
        getA1Notation: () => String.fromCharCode(64 + col) + row,
        getRow: () => row,
        getColumn: () => col,
        getNumRows: () => height,
        getNumColumns: () => width,
        getValues,
        getDisplayValues: getValues,
        getFormulas: () => Array.from({ length: height }, () => Array(width).fill('')),
        getValue: () => getValues()[0][0],
        getDisplayValue: () => String(getValues()[0][0]),
        setValue(value) { return this.setValues([[value]]); },
        setValues(values) {
          assert.equal(values.length, height);
          assert.ok(values.every(valuesRow => valuesRow.length === width));
          state.writes.push({ name, row, height });
          if (name === snapshotName && values.some(([value]) => String(value).startsWith('z:'))) {
            state.onSnapshotWrite?.();
          }
          values.forEach((valuesRow, y) => valuesRow.forEach((value, x) => {
            if (value === '') cells.delete(key(row + y, col + x));
            else cells.set(key(row + y, col + x), value);
          }));
          return this;
        },
        clearContent() { return this.setValues(Array.from({ length: height }, () => Array(width).fill(''))); }
      };
    }
  };
  return sheet;
}

function makeLock(state, scope) {
  let held = false;
  return {
    tryLock(timeout) {
      state.lockAttempts.push({ scope, timeout });
      if (state.locks[scope]) return false;
      held = true;
      state.locks[scope] = true;
      return true;
    },
    hasLock: () => held,
    releaseLock() {
      if (held) state.locks[scope] = false;
      held = false;
    }
  };
}

function makeBlob(value) {
  const bytes = Buffer.from(value);
  return {
    getBytes: () => Array.from(bytes, byte => byte > 127 ? byte - 256 : byte),
    getDataAsString: () => bytes.toString('utf8')
  };
}

function fixture() {
  const state = {
    now: Date.UTC(2026, 11, 14), title: '検索対象の本', sequence: 0, hasUi: true, buildCount: 0,
    snapshotReads: 0, triggerAccesses: 0, triggerLists: 0, failedTriggerCreations: 0,
    writes: [], lockAttempts: [], locks: {}, errors: [],
    sheets: new Map(), properties: new Map(), triggers: [], cache: new Map()
  };
  const ss = {
    getId: () => sheetId,
    getSheetByName: name => state.sheets.get(name) || null,
    insertSheet(name) {
      assert.ok(!state.sheets.has(name));
      const sheet = makeSheet(state, name, ss);
      state.sheets.set(name, sheet);
      state.writes.push({ name, insert: true });
      return sheet;
    },
    toast() {}
  };
  const catalog = makeSheet(state, '目録', ss);
  catalog.cells.set('1:1', '機能選択');
  state.sheets.set('目録', catalog);
  const props = {
    getProperty: key => state.properties.get(key) ?? null,
    getProperties: () => Object.fromEntries(state.properties),
    setProperty(key, value) { state.properties.set(key, String(value)); return this; },
    setProperties(values) { Object.entries(values).forEach(([key, value]) => this.setProperty(key, value)); return this; },
    deleteProperty(key) { state.properties.delete(key); return this; }
  };
  const getCache = () => ({
    get: key => state.cache.get(key) ?? null,
    getAll: keys => Object.fromEntries(keys.filter(key => state.cache.has(key)).map(key => [key, state.cache.get(key)])),
    put: (key, value) => state.cache.set(key, value),
    putAll: entries => Object.entries(entries).forEach(([key, value]) => state.cache.set(key, value)),
    remove: key => state.cache.delete(key),
    removeAll: keys => keys.forEach(key => state.cache.delete(key))
  });
  function accessScriptApp() {
    state.triggerAccesses++;
    if (state.scriptAppBlocked) throw Error('Simple trigger cannot use ScriptApp');
  }
  const api = vm.createContext({
    Date: class extends Date { static now() { return state.now; } },
    console: { log() {}, warn() {}, error: (...error) => state.errors.push(error) },
    SpreadsheetApp: {
      getActive: () => ss,
      getActiveSpreadsheet: () => ss,
      getUi: () => { if (!state.hasUi) throw new Error('No spreadsheet UI'); return {}; },
      openById: id => { assert.equal(id, sheetId); return ss; },
      flush() {}
    },
    PropertiesService: {
      getScriptProperties: () => props,
      getDocumentProperties: () => documentProps
    },
    CacheService: { getScriptCache: getCache },
    LockService: {
      getScriptLock: () => makeLock(state, 'script'),
      getDocumentLock: () => makeLock(state, 'document')
    },
    ScriptApp: {
      EventType: { CLOCK: 'CLOCK', ON_CHANGE: 'ON_CHANGE', ON_EDIT: 'ON_EDIT' },
      getProjectTriggers() { accessScriptApp(); state.triggerLists++; return state.triggers.slice(); },
      deleteTrigger(trigger) {
        accessScriptApp();
        state.triggers = state.triggers.filter(candidate => candidate !== trigger);
      },
      newTrigger(handler) {
        accessScriptApp();
        let after, everyMinutes, everyHours, sourceId, eventType;
        return {
          timeBased() { eventType = 'CLOCK'; return this; },
          forSpreadsheet(spreadsheet) { sourceId = spreadsheet.getId(); return this; },
          onChange() { eventType = 'ON_CHANGE'; return this; },
          onEdit() { eventType = 'ON_EDIT'; return this; },
          after(ms) { after = ms; return this; },
          everyMinutes(minutes) { everyMinutes = minutes; return this; },
          everyHours(hours) { everyHours = hours; return this; },
          create() {
            if (state.failTriggerCreation === handler) {
              state.failedTriggerCreations++;
              throw Error('Trigger creation unavailable');
            }
            const uid = `trigger-${++state.sequence}`;
            const trigger = {
              after,
              everyMinutes,
              everyHours,
              scheduledFor: after === undefined ? null : state.now + after,
              getUniqueId: () => uid,
              getHandlerFunction: () => handler,
              getEventType: () => eventType,
              getTriggerSourceId: () => sourceId ?? null
            };
            state.triggers.push(trigger);
            return trigger;
          }
        };
      }
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      getUuid: () => `fixture-${++state.sequence}`,
      newBlob: makeBlob,
      gzip: blob => makeBlob(zlib.gzipSync(Buffer.from(blob.getBytes()))),
      ungzip: blob => makeBlob(zlib.gunzipSync(Buffer.from(blob.getBytes()))),
      base64Encode: value => Buffer.from(value).toString('base64'),
      base64Decode: value => [...Buffer.from(value, 'base64')],
      base64EncodeWebSafe: value => Buffer.from(value).toString('base64url'),
      base64DecodeWebSafe: value => [...Buffer.from(value, 'base64url')],
      computeDigest: (algorithm, value) => makeBlob(crypto.createHash(algorithm).update(Buffer.from(value)).digest()).getBytes()
    },
    ContentService: {
      MimeType: { JAVASCRIPT: 'javascript' },
      createTextOutput: text => ({ setMimeType: () => text })
    }
  });
  const documentStore = new Map();
  const documentProps = {
    getProperty: key => documentStore.get(key) || null,
    setProperty: (key, value) => documentStore.set(key, value),
    deleteProperty: key => documentStore.delete(key)
  };
  source.forEach(script => script.runInContext(api));
  const config = vm.runInContext('CONFIG', api);
  api.getSheet = name => api.getLibrarySpreadsheet_().getSheetByName(name);
  // ISBN mode completion still uses the real command and cache invalidation.
  api.resetAndSortFilter_ = () => {};
  api.setDropdownNML_ = () => {};
  api.buildLibraryDataset_ = () => {
    state.buildCount++;
    const row = Array(20).fill('');
    const fields = {
      TITLE: state.title, AUTHOR: '著者', PUBLISHER: '出版社', SUMMARY: summary,
      BOOK_UUID: '3c81f4a9-200c-4c35-a783-ae353094e1d1', GENRE: '冒険', MEMO: memo
    };
    Object.entries(fields).forEach(([name, value]) => { row[config.IDX[name]] = value; });
    const index = {
      title: state.title, yomi: '', author: fields.AUTHOR, publisher: fields.PUBLISHER,
      searchKey: [state.title, '', fields.AUTHOR].join(' '),
      seriesDisplayTitle: '', seriesSearchTitle: '', seriesCount: 1, seriesOrder: null,
      genres: { story: ['冒険'] }, links: { retail: externalLink }
    };
    state.onBuild?.();
    return { rows: [row], index: [index], suggest: { titles: [state.title] }, advancedOptions: { storyGenres: ['冒険'] } };
  };
  function withoutUi(action) {
    const previous = state.hasUi;
    state.hasUi = false;
    try { return action(); } finally { state.hasUi = previous; }
  }
  return {
    state, api, ss, catalog, props,
    setup: () => api.setupSearchSnapshot_(),
    cycle: () => withoutUi(api.checkSearchSnapshot_),
    resume: trigger => withoutUi(() => api.resumeSearchSnapshot_({ triggerUid: trigger.getUniqueId() })),
    timers: handler => state.triggers.filter(trigger =>
      trigger.getEventType() === 'CLOCK' && trigger.getHandlerFunction() === handler),
    editEvent(simpleOnly, value = '修正した著者') {
      catalog.cells.set(`2:${config.COL.AUTHOR}`, value);
      const event = { source: ss, range: catalog.getRange(2, config.COL.AUTHOR), value };
      return withoutUi(() => simpleOnly ? api.onEdit(event) :
        api.handleLibraryModeEdit_({ ...event, triggerUid: 'installed-edit' }));
    },
    now: () => state.now,
    advance: ms => { state.now += ms; },
    edit(title = state.title) { state.title = title; return api.clearLibrarySearchCache_(); },
    snapshot: () => ss.getSheetByName(snapshotName),
    query(params = {}) {
      const body = withoutUi(() => api.doGet({ parameter: { api: 'localIndex', callback: 'accept', ...params } }));
      assert.match(body, /^accept\([\s\S]*\);$/);
      const result = JSON.parse(body.slice(7, -2));
      assert.equal(result.ok, true, JSON.stringify({ result, errors: state.errors }));
      return result.data;
    }
  };
}

function withSnapshotTab() {
  const f = fixture();
  const sheet = f.ss.insertSheet(snapshotName);
  sheet.cells.set('1:1', sheetMarker);
  return f;
}

function prepared() {
  const f = withSnapshotTab();
  f.setup();
  f.edit();
  f.cycle();
  return f;
}

function saved() {
  const f = prepared();
  f.advance(quietMs);
  f.resume(f.timers('resumeSearchSnapshot_')[0]);
  assert.equal(f.state.buildCount, 1, JSON.stringify(f.state.errors));
  assert.equal(f.snapshot().cells.get('1:1'), sheetMarker);
  assert.match(f.snapshot().cells.get('3:1'), /^z:/);
  return f;
}

function currentTitle(payload) {
  return payload.records[0][payload.columns.indexOf('title')];
}

function importQueue(f) {
  f.props.setProperty('newBookImport.pending.v1', JSON.stringify({ id: 'import', source: sheetId, limit: 20, attempts: 0 }));
}

test('setup migrates the legacy clock once, leaves unrelated triggers and primes a save', () => {
  const f = withSnapshotTab();
  const app = f.api.ScriptApp;
  const previousBinding = JSON.stringify({ source: sheetId, tabId: f.snapshot().getSheetId(), since: f.now() - quietMs });
  f.props.setProperty(bindingKey, previousBinding);
  f.props.setProperty('library_dataset_revision_v1', `${f.now() - quietMs}-legacy`);
  const legacy = app.newTrigger('checkSearchSnapshot_').timeBased().everyMinutes(5).create();
  const retained = [
    app.newTrigger('checkSearchSnapshot_').forSpreadsheet(f.ss).onEdit().create(),
    app.newTrigger('searchStructureChanged_').forSpreadsheet(f.ss).onChange().create(),
    app.newTrigger('handleLibraryModeEdit_').forSpreadsheet(f.ss).onEdit().create(),
    app.newTrigger('retryLibraryEdits_').timeBased().after(60_000).create()
  ];
  f.setup();
  const [hourly] = f.timers('checkSearchSnapshot_');
  const [first] = f.timers('resumeSearchSnapshot_');
  assert.equal(hourly?.everyHours, 1);
  assert.equal(first?.after, quietMs);
  assert.equal(f.state.triggers.includes(legacy), false);
  assert.equal(f.props.getProperty(bindingKey), previousBinding);
  f.setup();
  assert.deepEqual(new Set(f.state.triggers), new Set([...retained, hourly, first]));
  f.advance(quietMs);
  f.resume(first);
  assert.equal(f.state.buildCount, 1);
  f.setup();
  assert.deepEqual(new Set(f.state.triggers), new Set([...retained, hourly]));
  assert.equal(f.state.buildCount, 1);
});

test('failed hourly trigger creation leaves the legacy clock available for a later retry', () => {
  const f = withSnapshotTab();
  const legacy = f.api.ScriptApp.newTrigger('checkSearchSnapshot_').timeBased().everyMinutes(5).create();
  f.state.failTriggerCreation = 'checkSearchSnapshot_';
  try { f.setup(); } catch (error) { assert.match(String(error), /Trigger creation unavailable/); }
  assert.equal(f.state.failedTriggerCreations, 1);
  assert.deepEqual(f.timers('checkSearchSnapshot_'), [legacy]);
  delete f.state.failTriggerCreation;
  f.setup();
  assert.deepEqual(f.timers('checkSearchSnapshot_').map(trigger => trigger.everyHours), [1]);
});

test('failed initial one-shot leaves just the hourly clock and allows setup to retry', () => {
  const f = withSnapshotTab();
  f.api.ScriptApp.newTrigger('checkSearchSnapshot_').timeBased().everyMinutes(5).create();
  f.state.failTriggerCreation = 'resumeSearchSnapshot_';
  assert.throws(() => f.setup(), /Trigger creation unavailable/);
  assert.deepEqual(f.timers('checkSearchSnapshot_').map(t => t.everyHours), [1]);
  delete f.state.failTriggerCreation;
  f.setup();
  assert.deepEqual(f.timers('checkSearchSnapshot_').map(t => t.everyHours), [1]);
  assert.deepEqual(f.timers('resumeSearchSnapshot_').map(t => t.after), [quietMs]);
});

test('50 invalidations reserve a single one-shot without repeatedly listing project triggers', () => {
  const f = saved();
  const lists = f.state.triggerLists;
  f.edit('連続編集した本');
  const [first] = f.timers('resumeSearchSnapshot_');
  assert.equal(first?.scheduledFor, f.now() + quietMs);
  for (let i = 1; i < 50; i++) f.editEvent(false, `著者${i}`);
  assert.deepEqual(f.timers('resumeSearchSnapshot_'), [first]);
  assert.ok(f.state.triggerLists - lists < 5, 'pending edits avoid repeated ScriptApp listing');
  f.advance(quietMs);
  f.resume(first);
  assert.equal(f.state.buildCount, 2);
  assert.equal(currentTitle(f.query()), '連続編集した本');
});

test('simple edits only invalidate and the installed edit reserves a refresh', () => {
  const f = saved();
  const initialRevision = f.api.getLibraryDatasetRevision_();
  const accesses = f.state.triggerAccesses;
  f.state.scriptAppBlocked = true;
  f.editEvent(true);
  assert.notEqual(f.api.getLibraryDatasetRevision_(), initialRevision);
  assert.equal(f.state.triggerAccesses, accesses);
  assert.deepEqual(f.timers('resumeSearchSnapshot_'), []);

  f.state.scriptAppBlocked = false;
  f.editEvent(false);
  assert.deepEqual(f.timers('resumeSearchSnapshot_').map(trigger => trigger.after), [quietMs]);
});

test('failed edit-time trigger creation still invalidates and the hourly worker saves', () => {
  const f = saved();
  const revision = f.api.getLibraryDatasetRevision_();
  f.state.failTriggerCreation = 'resumeSearchSnapshot_';
  f.editEvent(false);
  assert.equal(f.state.failedTriggerCreations, 1);
  assert.notEqual(f.api.getLibraryDatasetRevision_(), revision);
  assert.deepEqual(f.timers('resumeSearchSnapshot_'), []);
  f.advance(60 * 60 * 1000);
  f.cycle();
  assert.equal(f.state.buildCount, 2);
  assert.equal(f.query().revision, f.api.getLibraryDatasetRevision_());
});

test('a missing timer is replaced by the hourly check if still inside the quiet period', () => {
  const f = saved();
  f.edit();
  const [missing] = f.timers('resumeSearchSnapshot_');
  f.api.ScriptApp.deleteTrigger(missing);
  f.advance(120000);
  f.cycle();
  const [replacement] = f.timers('resumeSearchSnapshot_');
  assert.equal(replacement.after, quietMs - 120000);
  f.advance(replacement.after);
  f.resume(replacement);
  assert.equal(f.state.buildCount, 2);
  assert.equal(f.timers('resumeSearchSnapshot_').length, 0);
});

test('ISBN mode pauses one-shot refreshes until the completion command invalidates', () => {
  const f = saved();
  f.edit('入力モードで変更した本');
  const [pending] = f.timers('resumeSearchSnapshot_');
  assert.ok(pending);
  f.catalog.cells.set('1:1', 'ISBN入力モード');
  f.advance(quietMs / 2);
  f.editEvent(false);
  f.advance(quietMs / 2);
  f.resume(pending);
  assert.deepEqual(f.timers('resumeSearchSnapshot_'), []);
  f.advance(quietMs);
  f.cycle();
  assert.deepEqual(f.timers('resumeSearchSnapshot_'), []);
  assert.equal(f.state.buildCount, 1);

  assert.equal(f.api.finishLibraryInputFromMenu_().completed, true);
  assert.equal(f.catalog.cells.get('1:1'), '機能選択');
  const [resumed] = f.timers('resumeSearchSnapshot_');
  assert.equal(resumed?.scheduledFor, f.now() + quietMs);
  f.advance(quietMs);
  f.resume(resumed);
  assert.equal(f.state.buildCount, 2);
  assert.equal(currentTitle(f.query()), '入力モードで変更した本');
});

test('a timer firing between invalidation and the A1 reset retains the final save', () => {
  for (const command of ['finishLibraryInputFromMenu_', 'resetLibraryFilterFromMenu_']) {
    const f = saved();
    f.catalog.cells.set('1:1', 'ISBN入力モード');
    f.edit('終了直前に修正した本');
    const [old] = f.timers('resumeSearchSnapshot_');
    f.advance(quietMs - 1);
    f.api.setDropdownNML_ = () => {
      f.advance(1);
      f.resume(old);
      assert.equal(f.state.buildCount, 1);
    };
    assert.equal(f.api[command]().completed, true);
    assert.equal(f.catalog.cells.get('1:1'), '機能選択');
    const timers = f.timers('resumeSearchSnapshot_');
    assert.deepEqual(timers.map(t => t.after), [quietMs - 1]);
    f.advance(quietMs - 1);
    f.resume(timers[0]);
    assert.equal(f.state.buildCount, 2);
    assert.equal(currentTitle(f.query()), '終了直前に修正した本');
  }
});

test('repeated edits reset the five-minute quiet period and a current snapshot skips builds', () => {
  const f = prepared();
  f.setup();
  assert.equal(f.state.triggers.filter(trigger => trigger.getHandlerFunction() === 'checkSearchSnapshot_').length, 1);
  f.advance(quietMs - 1);
  f.edit('更新した本');
  f.cycle();
  f.advance(quietMs - 1);
  f.cycle();
  assert.equal(f.state.buildCount, 0);
  f.advance(1);
  f.cycle();
  assert.equal(f.state.buildCount, 1, JSON.stringify(f.state.errors));
  const writes = f.state.writes.length;
  f.cycle();
  assert.equal(f.state.buildCount, 1);
  assert.equal(f.state.writes.length, writes);
  assert.equal(currentTitle(f.query()), '更新した本');
});

test('the one-shot worker waits out a structural edit without duplicating refreshes', () => {
  const f = saved();
  const resumes = () => f.timers('resumeSearchSnapshot_');
  f.edit();
  assert.equal(resumes().length, 1);
  const first = resumes()[0];
  const originalRevision = f.api.getLibraryDatasetRevision_();
  const elapsed = 2 * 60 * 1000;
  f.advance(elapsed);
  const event = { source: f.ss, triggerUid: 'structure-trigger' };
  f.api.searchStructureChanged_({ ...event, changeType: 'EDIT' });
  assert.equal(f.api.getLibraryDatasetRevision_(), originalRevision);
  f.api.searchStructureChanged_({ ...event, changeType: 'INSERT_ROW' });
  const revision = f.api.getLibraryDatasetRevision_();
  assert.notEqual(revision, originalRevision);
  assert.deepEqual(resumes(), [first]);
  f.advance(quietMs - elapsed);
  f.resume(first);
  assert.equal(f.state.buildCount, 1);
  assert.equal(resumes().length, 1);
  const remaining = resumes()[0];
  assert.notEqual(remaining, first);
  assert.equal(remaining.scheduledFor - f.now(), elapsed);
  f.resume(first);
  assert.deepEqual(resumes(), [remaining]);
  assert.equal(f.state.buildCount, 1);
  f.advance(elapsed);
  f.resume(remaining);
  f.resume(remaining);
  assert.equal(resumes().length, 0);
  assert.equal(f.state.buildCount, 2);
  assert.equal(f.query().revision, revision);
});

test('saved data is search-only and serves the same JSONP response with fresh user preferences', () => {
  const f = saved();
  assert.equal(f.snapshot().isSheetHidden(), false, 'first save leaves the tab visible');
  const sheetBefore = [...f.snapshot().cells];
  const propertiesBefore = [...f.state.properties];
  const triggerCount = f.state.triggers.length;
  const writes = f.state.writes.length;
  const attempts = f.state.lockAttempts.length;
  const initial = f.query();
  assert.deepEqual(Object.keys(initial).sort(), ['columns', 'detailTagsV1', 'metadata', 'records', 'revision', 'version']);
  assert.equal(initial.detailTagsV1.length, initial.records.length * 16);
  assert.match(initial.detailTagsV1, /^[A-Za-z0-9_-]+$/);
  const tag = crypto.createHash('sha256')
    .update(JSON.stringify([1, initial.records[0][1], '', memo, summary]))
    .digest('base64url').slice(0, 16);
  assert.equal(initial.detailTagsV1, tag);
  assert.deepEqual(initial.metadata.userPreferences, { resultViewMode: 'card' });
  assert.equal(currentTitle(initial), '検索対象の本');
  assert.deepEqual(initial.metadata.quickBrowseCounts.story, { '冒険': 1 });
  assert.equal(f.state.buildCount, 1);
  assert.equal(f.state.lockAttempts.length, attempts, 'reading a persisted index does not take a lock');
  assert.deepEqual([...f.state.properties], propertiesBefore);
  f.snapshot().hideSheet();
  f.props.setProperty('webapp.pref.resultViewMode', 'list');
  const expected = { ...initial, metadata: { ...initial.metadata, userPreferences: { resultViewMode: 'list' } } };
  assert.deepEqual(f.query(), expected);
  assert.equal(f.state.buildCount, 1);
  assert.equal(f.state.writes.length, writes);
  assert.equal(f.state.triggers.length, triggerCount);
  assert.deepEqual([...f.snapshot().cells], sheetBefore);
  const chunks = sheetBefore.filter(([key]) => Number(key.split(':')[0]) >= 3).map(([, value]) => value.slice(2));
  const persisted = zlib.gunzipSync(Buffer.from(chunks.join(''), 'base64')).toString('utf8');
  for (const excluded of [summary, memo, externalLink, 'userPreferences']) assert.equal(persisted.includes(excluded), false, excluded);
  const fresh = fixture();
  fresh.props.setProperty('library_dataset_revision_v1', initial.revision);
  fresh.props.setProperty('webapp.pref.resultViewMode', 'list');
  assert.deepEqual(fresh.query(), expected);
  assert.equal(fresh.state.writes.length, 0);
  assert.equal(fresh.state.triggers.length, 0);
});

test('detail tags match SHA-256 for UTF-8, block boundaries and reused scratch buffers', () => {
  const f = saved();
  const tag = f.api.createBookDetailTagger_();
  for (const n of [46000, 0, ...Array.from({ length: 144 }, (_, i) => i)]) {
    const input = ['00000000-0000-4000-8000-000000000001', '¥1,234', '備考\r\n𠮷📚', 'あ'.repeat(n) + ' '];
    const expected = crypto.createHash('sha256').update(JSON.stringify([1, ...input])).digest('base64url');
    assert.equal(tag(...input), expected.slice(0, 16), 'length ' + n);
  }
});

test('conditional and warm requests bypass the persisted snapshot', () => {
  const f = saved();
  const original = f.query();
  let reads = f.state.snapshotReads;
  assert.deepEqual(f.query({ ifVersion: String(original.version), ifRevision: original.revision }), {
    unchanged: true, version: original.version, revision: original.revision
  });
  assert.equal(f.state.snapshotReads, reads);
  const config = vm.runInContext('CACHE_CONFIG', f.api);
  const dataset = f.api.buildLibraryDataset_();
  dataset.datasetRevision = original.revision;
  assert.ok(f.api.putCachedJson_(config.LIBRARY_DATASET_KEY, dataset));
  reads = f.state.snapshotReads;
  assert.deepEqual(f.query(), original);
  assert.equal(f.state.snapshotReads, reads);
  assert.equal(f.state.buildCount, 2);
});

test('stale and corrupt data fall back read-only; the worker repairs a corrupt copy', () => {
  const stale = saved();
  const revision = stale.edit('現在の蔵書');
  const writes = stale.state.writes.length;
  const result = stale.query();
  assert.equal(result.revision, revision);
  assert.equal(currentTitle(result), '現在の蔵書');
  assert.equal(stale.state.buildCount, 2);
  assert.equal(stale.state.writes.length, writes);

  const corrupt = saved();
  // Keep the header, shape and revision valid. The private digest must reject the changed payload.
  const changed = corrupt.query();
  delete changed.metadata.userPreferences;
  changed.records[0][changed.columns.indexOf('title')] = '改変したタイトル';
  const encoded = zlib.gzipSync(JSON.stringify(changed)).toString('base64');
  corrupt.snapshot().cells.set('3:1', `z:${encoded}`);
  const before = corrupt.state.writes.length;
  const commit = corrupt.props.getProperty(commitKey);
  assert.equal(currentTitle(corrupt.query()), '検索対象の本');
  assert.equal(corrupt.state.buildCount, 2);
  assert.equal(corrupt.state.writes.length, before);
  assert.equal(corrupt.props.getProperty(commitKey), commit);
  corrupt.cycle();
  assert.equal(corrupt.state.buildCount, 3);
  corrupt.state.cache.clear();
  assert.equal(currentTitle(corrupt.query()), '検索対象の本');
  assert.equal(corrupt.state.buildCount, 3, 'the worker restored the persisted read path');
});

test('a revision write failure cannot leave the pre-edit snapshot current', () => {
  for (const failure of ['once', 'until-recovery', 'deletes-also-fail']) {
    const f = saved();
    const oldRevision = f.api.getLibraryDatasetRevision_();
    const { setProperty, deleteProperty } = f.props;
    let calls = 0;
    f.props.setProperty = function(key, value) {
      if (key === 'library_dataset_revision_v1' && (++calls === 1 || failure !== 'once')) throw Error('unavailable');
      return setProperty.call(this, key, value);
    };
    if (failure === 'deletes-also-fail') f.props.deleteProperty = () => { throw Error('unavailable'); };
    const result = f.edit('復旧後の本');
    f.props.setProperty = setProperty;
    f.props.deleteProperty = deleteProperty;
    if (failure === 'once') {
      assert.equal(calls, 2);
      assert.notEqual(result, oldRevision);
    } else {
      assert.equal(result, 'unavailable');
      assert.equal(f.api.getLibraryDatasetRevisionForPwa_().revision, 'unavailable');
      assert.equal(currentTitle(f.query({ ifVersion: '7', ifRevision: oldRevision })), '復旧後の本');
      assert.equal(f.api.readSearchSnapshot_(oldRevision), null);
      f.state.cache.clear();
    }
    const buildsBeforeRetry = f.state.buildCount;
    f.cycle();
    assert.equal(f.state.buildCount, buildsBeforeRetry);
    f.advance(quietMs);
    f.cycle();
    assert.notEqual(f.api.getLibraryDatasetRevision_(), oldRevision);
    assert.equal(currentTitle(f.query()), '復旧後の本');
    assert.equal(f.state.buildCount, buildsBeforeRetry + 1);
  }
});

test('queued import, queued edits, ISBN mode and locks prevent a refresh build', () => {
  const busyCases = {
    'queued import': importQueue,
    'queued edit': f => f.props.setProperty('library.edit.pending.v1.test', JSON.stringify({ source: sheetId, kind: 'manual', rows: [{}] })),
    'ISBN mode': f => f.catalog.cells.set('1:1', 'ISBN入力モード'),
    'busy import lock': f => { f.state.locks.script = true; },
    'overlapping snapshot': f => { f.state.locks.document = true; }
  };
  for (const [name, block] of Object.entries(busyCases)) {
    const f = prepared();
    f.advance(quietMs);
    block(f);
    const writes = f.state.writes.length;
    f.cycle();
    assert.equal(f.state.buildCount, 0, name);
    assert.equal(f.state.writes.length, writes, name);
  }
});

test('revision changes during a build or write are discarded, then a quiet revision can save', () => {
  for (const hook of ['onBuild', 'onSnapshotWrite']) {
    const f = prepared();
    f.advance(quietMs);
    f.state[hook] = () => {
      assert.equal(Boolean(f.state.locks.script), false, 'refresh must not hold ScriptLock while building or writing');
      assert.equal(Boolean(f.state.locks.document), true, 'refresh must serialize other refresh workers');
      delete f.state[hook];
      f.edit('処理中に変更した本');
    };
    f.resume(f.timers('resumeSearchSnapshot_')[0]);
    assert.ok(!f.state[hook], JSON.stringify(f.state.errors));
    assert.equal(f.state.buildCount, 1);
    assert.equal(Boolean(f.state.locks.document), false);
    assert.equal(currentTitle(f.query()), '処理中に変更した本');
    assert.equal(f.state.buildCount, 2, 'discarded snapshot must not be served by the API');
    const timers = f.timers('resumeSearchSnapshot_');
    assert.equal(timers.length, 1, 'the invalidated build re-armed after releasing its lock');
    f.advance(quietMs);
    f.resume(timers[0]);
    f.state.cache.clear();
    const builds = f.state.buildCount;
    assert.equal(currentTitle(f.query()), '処理中に変更した本');
    assert.equal(f.state.buildCount, builds, 'latest quiet revision is read from the workbook');
  }
});

test('an import starting during a build or write prevents the commit before its revision changes', () => {
  for (const hook of ['onBuild', 'onSnapshotWrite']) {
    const f = prepared();
    f.advance(quietMs);
    f.state[hook] = () => {
      assert.equal(Boolean(f.state.locks.script), false, 'the import can acquire ScriptLock');
      delete f.state[hook];
      f.state.locks.script = true;
    };
    const revision = f.api.getLibraryDatasetRevision_();
    f.cycle();
    assert.equal(f.state.buildCount, 1);
    assert.equal(f.api.getLibraryDatasetRevision_(), revision);
    assert.equal(f.props.getProperty(commitKey), null);
    assert.equal(Boolean(f.state.locks.document), false);
  }
});
