const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = ['config.js', 'LibraryEdits.js', 'SheetModes.js', 'NewBookImport.js']
  .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
const pendingKey = 'newBookImport.pending.v1';
const editKey = 'library.edit.pending.v1.fixture';

// Real lock/queue orchestration with isolated Apps Script services. No live I/O.
function fixture() {
  const properties = new Map();
  const triggers = [];
  const state = { busy: true, stages: [], toasts: [], acquired: 0, released: 0, id: 0 };
  const spreadsheet = { getId: () => 'fixture-spreadsheet', toast: text => state.toasts.push(text) };
  const context = vm.createContext({
    console: { log() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => properties.get(key) ?? null,
      getProperties: () => Object.fromEntries(properties),
      setProperty: (key, value) => properties.set(key, value),
      deleteProperty: key => properties.delete(key)
    }) },
    SpreadsheetApp: { getUi: () => ({}), getActive: () => spreadsheet, getActiveSpreadsheet: () => spreadsheet,
      flush: () => state.stages.push('flush') },
    Utilities: { getUuid: () => 'request-' + ++state.id },
    LockService: {
      getDocumentLock: () => ({ tryLock: () => true, releaseLock() {} }),
      getScriptLock: () => ({
        tryLock: () => { if (state.busy) return false; state.busy = true; state.acquired++; return true; },
        releaseLock: () => { state.busy = false; state.released++; }
      }),
      getUserLock: () => ({ tryLock: () => true, releaseLock() {} })
    },
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: trigger => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: handler => {
        const id = 'trigger-' + ++state.id;
        const builder = { timeBased: () => builder, after: () => builder, create: () => {
          const trigger = { getHandlerFunction: () => handler, getUniqueId: () => id };
          triggers.push(trigger);
          return trigger;
        } };
        return builder;
      }
    }
  });
  vm.runInContext(source, context);
  const stage = (name, result = {}) => () => { state.stages.push(name); return result; };
  Object.assign(context, {
    getSheet: () => { assert.equal(context.getLibrarySpreadsheet_(), spreadsheet); return {}; },
    readLibraryEditCatalog_: () => [],
    beginRakutenBooks429RetryBudget_: stage('begin'), endRakutenBooks429RetryBudget_: stage('end'),
    ensureSynopsisColumns_: stage('synopsisColumns'), ensureFallbackImageColumns_: stage('imageColumns'),
    fillMissingYomiganaForImport_: stage('yomi', { changed: 0, error: 0 }),
    refreshSeriesKeyAutoForImport_: stage('series', { changed: 0 }),
    repairBookUuidsAll_: stage('uuid', { changed: 0 }),
    batchFetchSynopsisRawByLimit_: stage('synopsis', { processed: 0 }),
    retryNotFoundSynopsisFromRakutenKobo_: stage('kobo', { processed: 0, error: 0 }),
    retryNotFoundSynopsisFromRakutenKoboByLimit_: stage('kobo', { processed: 0, error: 0 }),
    batchFillFallbackImageUrlsByLimit_: stage('image', { processed: 0 }),
    bumpLibraryDatasetRevision_: stage('revision', 'import-start'),
    clearLibrarySearchCache_: stage('cache')
  });
  const retry = () => {
    assert.equal(triggers.length, 1, 'exactly one one-shot worker exists');
    return context.retryLibraryEdits_({ triggerUid: triggers[0].getUniqueId() });
  };
  const addEdit = () => properties.set(editKey, JSON.stringify({
    source: spreadsheet.getId(), created: 1, kind: 'title', rows: [{ uuid: 'retained-identity' }], attempts: 0
  }));
  return { context, properties, triggers, state, spreadsheet, retry, addEdit };
}

let cases = 0;
function test(name, run) {
  try { run(); cases++; }
  catch (error) { error.message = `${name}: ${error.message}`; throw error; }
}

test('a busy lock queues one confirmed import without sheet writes or a thrown error', () => {
  const f = fixture();
  assert.equal(f.context.enrichNewBooksAfterImport_().queued, true);
  const first = f.properties.get(pendingKey);
  assert.equal(JSON.parse(first).limit, 20);
  assert.equal(JSON.parse(first).yomiganaLimit, 30);
  assert.equal(JSON.parse(first).initialSliceMs, 120000);
  assert.equal(JSON.parse(first).attempts, 0);
  assert.equal(f.context.enrichNewBooksAfterImport_().queued, true);
  assert.equal(f.properties.get(pendingKey), first, 'duplicate clicks share the pending batch');
  assert.equal(f.triggers.length, 1);
  assert.deepEqual(f.state.stages, []);
  assert.equal(f.state.released, 0, 'never release another execution\'s lock');
  assert.match(f.state.toasts.at(-1), /予約/);
});

test('inspection shows import and edit queues separately, including stopped edits, without changing them', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  let status = f.context.inspectLibraryEditQueue_();
  assert.equal(status.pending, 0);
  assert.equal(status.importPending, true);
  assert.equal(status.importAttempts, 0);
  assert.equal(status.retryTriggers, 1);
  assert.match(f.state.toasts.at(-1), /新刊.*試行 0\/3 回[\s\S]*次回実行予約.*あり/);
  f.addEdit();
  for (let i = 0; i < 8; i++) f.properties.set(editKey + '.r' + i, '1');
  const before = Array.from(f.properties);
  status = f.context.inspectLibraryEditQueue_();
  assert.equal(status.pending, 1);
  assert.equal(status.stopped, 1);
  assert.equal(status.retryable, 0);
  assert.match(f.state.toasts.at(-1), /上限到達 1 件[\s\S]*自動同期を復旧/);
  assert.deepEqual(Array.from(f.properties), before);
  assert.equal(f.triggers.length, 1);
});

test('a saved import without a confirmed trigger never promises an automatic retry', () => {
  for (const cause of ['lock', 'creation', 'inspection']) {
    const f = fixture();
    const createTrigger = f.context.ScriptApp.newTrigger;
    if (cause === 'lock') f.context.LockService.getUserLock = () => ({ tryLock: () => false });
    if (cause === 'creation') f.context.ScriptApp.newTrigger = () => { throw Error('trigger quota'); };
    if (cause === 'inspection') f.context.ScriptApp.getProjectTriggers = () => { throw Error('temporarily unavailable'); };
    const result = f.context.enrichNewBooksAfterImport_();
    assert.equal(result.queued, false, cause);
    assert.equal(result.pending, true);
    assert.equal(f.triggers.length, 0);
    assert.doesNotMatch(f.state.toasts.at(-1), /予約しました|自動で実行します/);
    assert.match(f.state.toasts.at(-1), /確認できません[\s\S]*新刊登録後処理/);
    const status = f.context.inspectLibraryEditQueue_();
    assert.equal(status.retryTriggers, cause === 'inspection' ? null : 0);
    assert.equal(status.importPending, true);
    assert.match(f.state.toasts.at(-1), /次回実行予約.*(?:なし|確認できません)[\s\S]*新刊登録後処理/);
    assert.equal(f.triggers.length, 0, 'inspection is read only');
    const saved = f.properties.get(pendingKey);
    f.context.LockService.getUserLock = () => ({ tryLock: () => true, releaseLock() {} });
    f.context.ScriptApp.newTrigger = createTrigger;
    f.context.ScriptApp.getProjectTriggers = () => f.triggers.slice();
    assert.equal(f.context.enrichNewBooksAfterImport_().queued, true);
    assert.equal(f.triggers.length, 1);
    assert.equal(f.properties.get(pendingKey), saved);
  }
});

test('a trigger already registered by a concurrent handler counts even if the user lock is busy', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.context.LockService.getUserLock = () => ({ tryLock: () => false });
  assert.equal(f.context.enrichNewBooksAfterImport_().queued, true);
  assert.equal(f.triggers.length, 1);
});

test('a pending request consumed during scheduling does not produce a false reservation', () => {
  const f = fixture();
  f.context.ScriptApp.getProjectTriggers = () => { f.properties.delete(pendingKey); return f.triggers.slice(); };
  const result = f.context.enrichNewBooksAfterImport_();
  assert.equal(result.pending, false);
  assert.equal(result.queued, false);
  assert.doesNotMatch(f.state.toasts.at(-1), /予約しました/);
});

test('a busy successor without a new timer reports the remaining import and allows a manual retry', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.context.LockService.getUserLock = () => ({ tryLock: () => false });
  assert.equal(f.retry().queued, false);
  assert.equal(f.triggers.length, 0);
  assert.match(f.state.toasts.at(-1), /予約を確認できません/);
  f.state.busy = false;
  f.context.fillMissingYomiganaForImport_ = () => ({ changed: 0, error: 0, skippedChanged: 2 });
  f.context.batchFillFallbackImageUrlsByLimit_ = () => ({ processed: 1, skippedChanged: 1 });
  assert.equal(f.context.enrichNewBooksAfterImport_().limit, 20);
  assert.match(f.state.toasts.at(-1), /見送り 3 件/);
  assert.equal(f.properties.has(pendingKey), false);
});

for (const queued of [false, true]) {
  test(`partial fetch failures call for manual retry after ${queued ? 'queued' : 'direct'} completion`, () => {
    const f = fixture();
    if (queued) f.context.enrichNewBooksAfterImport_();
    f.state.busy = false;
    f.context.fillMissingYomiganaForImport_ = () => ({ changed: 0, error: 1 });
    const result = queued ? f.retry() : f.context.enrichNewBooksAfterImport_();
    assert.equal(result.yomigana.error, 1);
    assert.match(f.state.toasts.at(-1), /取得エラー 1 件.*新刊登録後処理/);
    assert.doesNotMatch(f.state.toasts.at(-1), /再試行待ち|予約/);
    assert.equal(f.context.inspectLibraryEditQueue_().importPending, false);
    f.retry();
    assert.equal(f.triggers.length, 0);
  });
}

test('busy workers preserve all retry attempts until the active edit finishes', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  for (let i = 0; i < 10; i++) assert.equal(f.retry().queued, true);
  assert.equal(JSON.parse(f.properties.get(pendingKey)).attempts, 0);
  assert.deepEqual(f.state.stages, []);
  f.state.busy = false;
  const result = f.retry();
  assert.equal(result.limit, 20);
  assert.equal(f.properties.has(pendingKey), false);
  assert.ok(f.state.stages.indexOf('flush') < f.state.stages.indexOf('cache'));
  assert.equal(f.state.acquired, 1);
  assert.equal(f.state.released, 1);
  f.retry();
  assert.equal(f.triggers.length, 0, 'empty successor removes itself');
});

test('the queued import runs before the edit backlog without consuming edit identities', () => {
  const f = fixture();
  f.addEdit();
  const before = f.properties.get(editKey);
  f.context.enrichNewBooksAfterImport_();
  f.state.busy = false;
  assert.equal(f.context.processLibraryEditQueue_(f.spreadsheet, true).importPending, true);
  assert.equal(f.state.acquired, 0);
  f.context.processLibraryEditQueue_ = () => { throw Error('edit backlog ran before import'); };
  assert.equal(f.retry().limit, 20);
  assert.equal(f.properties.get(editKey), before);
  assert.equal(f.context.hasPendingNewBookImport_(), false);
});

test('direct imports retire old data before the first possible write, even if finally cannot run', () => {
  const f = fixture();
  f.state.busy = false;
  f.context.ensureSynopsisColumns_ = () => assert.deepEqual(f.state.stages, ['begin', 'revision']);
  f.context.enrichNewBooksAfterImport_();
  assert.deepEqual(f.state.stages.slice(-3), ['flush', 'cache', 'end']);
  f.state.stages.length = 0;
  f.context.bumpLibraryDatasetRevision_ = () => { f.state.stages.push('revision'); return 'unavailable'; };
  assert.equal(f.context.enrichNewBooksAfterImport_().limit, 20);
  assert.deepEqual(f.state.stages.slice(-3), ['flush', 'cache', 'end']);
  assert.equal(f.state.busy, false);
});

test('three real failures stop automatically and a confirmed manual retry can recover', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.state.busy = false;
  f.context.ensureSynopsisColumns_ = () => {
    const request = JSON.parse(f.properties.get(pendingKey));
    assert.ok(request.attempts > 0, 'attempt is checkpointed before expensive sheet work');
    throw Error('simulated Sheets failure');
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    assert.match(f.retry().error, /simulated Sheets failure/);
    assert.deepEqual(f.state.stages.slice(-3), ['flush', 'cache', 'end'], 'a partially failed import must invalidate saved search data');
    assert.equal(JSON.parse(f.properties.get(pendingKey)).attempts, attempt);
    assert.equal(f.state.busy, false);
  }
  f.retry();
  assert.equal(f.triggers.length, 0);
  assert.equal(f.properties.has(pendingKey), true, 'failed request is retained for inspection');
  const status = f.context.inspectLibraryEditQueue_();
  assert.equal(status.importStopped, true);
  assert.equal(status.importAttempts, 3);
  assert.match(f.state.toasts.at(-1), /新刊.*上限到達.*3\/3 回[\s\S]*新刊登録後処理/);
  f.context.ensureSynopsisColumns_ = () => {};
  assert.equal(f.context.enrichNewBooksAfterImport_().limit, 20);
  assert.equal(f.properties.has(pendingKey), false);
  assert.equal(f.state.acquired, f.state.released);
  assert.equal(f.context.inspectLibraryEditQueue_().importPending, false);
  assert.match(f.state.toasts.at(-1), /新刊.*保留なし/);
});

test('a queued request cannot run against a different spreadsheet', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.state.busy = false;
  assert.throws(() => f.context.processPendingNewBookImport_({ getId: () => 'wrong-spreadsheet' }), /does not match/);
  f.context.SpreadsheetApp.getActiveSpreadsheet = () => ({ getId: () => 'wrong-spreadsheet' });
  assert.throws(() => f.retry(), /does not match/);
  assert.deepEqual(f.state.stages, []);
  assert.equal(f.properties.has(pendingKey), true);
});

test('a request already consumed while waiting for the lock cannot run twice', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.state.busy = false;
  const original = f.context.LockService.getScriptLock;
  f.context.LockService.getScriptLock = () => {
    f.properties.delete(pendingKey); // Another execution completed while this one waited.
    return original();
  };
  assert.equal(f.context.processPendingNewBookImport_(f.spreadsheet).stale, true);
  assert.deepEqual(f.state.stages, []);
  assert.equal(f.state.released, 1);
});

test('an uncontended button call arms a watchdog before the first write, then its empty successor stops', () => {
  const f = fixture();
  f.state.busy = false;
  f.context.ensureSynopsisColumns_ = () => {
    assert.equal(f.triggers.length, 1);
    assert.equal(JSON.parse(f.properties.get(pendingKey)).attempts, 1);
  };
  assert.equal(f.context.enrichNewBooksAfterImport_().limit, 20);
  f.retry();
  assert.equal(f.triggers.length, 0);
  assert.equal(f.properties.has(pendingKey), false);
});

test('successful queue cleanup happens before another worker can acquire the lock', () => {
  const f = fixture();
  f.context.enrichNewBooksAfterImport_();
  f.state.busy = false;
  const original = f.context.LockService.getScriptLock;
  f.context.LockService.getScriptLock = () => {
    const lock = original();
    return { ...lock, releaseLock: () => {
      assert.equal(f.properties.has(pendingKey), false, 'completed request is consumed while still locked');
      lock.releaseLock();
    } };
  };
  assert.equal(f.retry().limit, 20);
});

test('the public button still requires Sheets confirmation before queueing any work', () => {
  const f = fixture();
  f.context.SpreadsheetApp.getUi = () => ({
    alert: () => 'cancel', ButtonSet: { OK_CANCEL: 'confirm' }, Button: { OK: 'ok' }
  });
  assert.equal(f.context.enrichNewBooksAfterImport().cancelled, true);
  assert.equal(f.properties.size, 0);
  assert.equal(f.triggers.length, 0);
  assert.deepEqual(f.state.stages, []);
});

function inputDialog(f, size) {
  const alerts = [];
  const values = Array.from({ length: size }, (_, i) => {
    const row = Array(18).fill('');
    row[7] = '書名' + i;
    row[17] = String(9784000000000 + i);
    return row;
  });
  const formulas = values.map(() => ['=HONNO_BOOK_XML(S2)']);
  f.context.getSheet = () => ({
    getMaxRows: () => size + 1,
    getRange: (...args) => {
      assert.deepEqual(args, [2, 2, size, 18]);
      return { getDisplayValues: () => values, getFormulas: () => formulas };
    }
  });
  f.context.SpreadsheetApp.getUi = () => ({
    ButtonSet: { OK_CANCEL: 'confirm', OK: 'notice' }, Button: { OK: 'ok' },
    alert(title, body, buttons) { alerts.push({ title, body, buttons }); return 'ok'; }
  });
  return { alerts, values, formulas };
}

test('incomplete ISBN rows block a confirmed button click without any side effects, then allow a fresh click', () => {
  const f = fixture();
  f.state.busy = false;
  const { alerts, values, formulas } = inputDialog(f, 6);
  values[0][7] = '';                     // I: missing title
  values[1][0] = '読み込んでいます…';     // B: lookup still running despite the title
  values[2][10] = '#REF!';               // L: derived publisher failed
  values[3][7] = values[3][17] = '';     // unused template
  values[4][0] = '#ERROR!';
  values[5][8] = '#N/A';                 // J: cover is not mandatory
  formulas[5] = [];
  const blocked = f.context.enrichNewBooksAfterImport();
  assert.equal(blocked.started, false);
  assert.deepEqual([...blocked.incompleteRows], [2, 3, 4, 6]);
  assert.equal(alerts[0].buttons, 'confirm');
  assert.match(alerts[0].body, /ISBN入力モードのまま.*完了通知.*入力モード終了/);
  assert.match(alerts[0].body, /読みは最大30件、あらすじ・Kobo・書影は最大20件/);
  assert.match(alerts[0].body, /保留中.*予約済みの上限/);
  assert.equal(alerts[1].buttons, 'notice');
  assert.match(alerts[1].title, /未完了.*4冊/);
  assert.match(alerts[1].body, /2～4行、6行[\s\S]*もう一度「新刊登録後処理」/);
  assert.equal(f.properties.size, 0);
  assert.equal(f.triggers.length, 0);
  assert.equal(f.state.acquired, 0);
  assert.deepEqual(f.state.stages, []);
  assert.deepEqual(f.state.toasts, []);
  values[0][7] = '確定した書名';
  values[1][0] = values[2][10] = values[4][0] = '出版社';
  assert.equal(f.context.enrichNewBooksAfterImport().more, false);
  assert.equal(alerts.length, 3);
  assert.ok(f.state.stages.includes('uuid'));
});

test('a manual magazine can start alongside a ready book without hiding a failed ISBN lookup', () => {
  const f = fixture();
  f.state.busy = false;
  const { alerts, values } = inputDialog(f, 2);
  values[0][0] = values[1][0] = '#ERROR!';
  values[0][17] = '無し';
  assert.deepEqual([...f.context.enrichNewBooksAfterImport().incompleteRows], [3]);
  assert.equal(f.properties.size, 0);
  assert.equal(f.triggers.length, 0);
  values[1][0] = '出版社';
  assert.equal(f.context.enrichNewBooksAfterImport().more, false);
  assert.equal(alerts.length, 3);
  assert.ok(f.state.stages.includes('uuid'));
});

test('50 pending titles give one compact warning and preserve existing work', () => {
  const f = fixture();
  f.addEdit();
  f.context.enrichNewBooksAfterImport_();
  const before = [...f.properties];
  const timers = f.triggers.slice();
  const { alerts, values } = inputDialog(f, 50);
  values.forEach(row => { row[7] = ''; });
  assert.equal(f.context.enrichNewBooksAfterImport().started, false);
  assert.match(alerts[1].title, /50冊/);
  assert.match(alerts[1].body, /2～51行/);
  assert.deepEqual([...f.properties], before);
  assert.deepEqual(f.triggers, timers);
  assert.equal(f.context.formatIncompleteBookRows_(Array.from({ length: 23 }, (_, i) => i * 2 + 2)).split('、').at(-1), 'ほか3冊');
});

test('a failed preflight read cannot reserve an import', () => {
  const f = fixture();
  inputDialog(f, 1);
  f.context.getSheet = () => { throw Error('unavailable'); };
  assert.throws(() => f.context.enrichNewBooksAfterImport(), /unavailable/);
  assert.equal(f.triggers.length, 0);
  assert.equal(f.properties.size, 0);
});

test('a failed later phase resumes without repeating completed catalog work', () => {
  const f = fixture();
  f.state.busy = false;
  const real = f.context.batchFetchSynopsisRawByLimit_;
  f.context.batchFetchSynopsisRawByLimit_ = () => { throw Error('interrupted'); };
  assert.throws(() => f.context.enrichNewBooksAfterImport_(), /interrupted/);
  assert.equal(f.context.readPendingNewBookImport_().stage, 3);
  f.context.batchFetchSynopsisRawByLimit_ = real;
  assert.equal(f.retry().more, false);
  for (const stage of ['series', 'uuid', 'yomi', 'synopsis', 'kobo', 'image']) {
    assert.equal(f.state.stages.filter(s => s === stage).length, 1);
  }
});

test('legacy one-shot requests retain the confirmed scope and a different user click cannot overwrite a pending job', () => {
  const f = fixture();
  f.properties.set(pendingKey, JSON.stringify({ id: 'old', source: f.spreadsheet.getId(), limit: 5, attempts: 0 }));
  f.state.busy = false;
  let limit;
  f.context.batchFetchSynopsisRawByLimit_ = n => { limit = n; return { processed: n }; };
  assert.equal(f.context.enrichNewBooksAfterImport_().limit, 5);
  assert.equal(limit, 5);
  assert.equal(f.properties.has(pendingKey), false);
  f.context.LockService.getDocumentLock = () => ({ tryLock: () => false });
  assert.throws(() => f.context.enrichNewBooksAfterImport_(), /予約/);
  assert.equal(f.properties.has(pendingKey), false);
});

test('new requests use the 30-reading cap without changing the other stages or the standalone five-book test', () => {
  const f = fixture();
  f.state.busy = false;
  const limits = {};
  f.context.fillMissingYomiganaForImport_ = (_, n) => { limits.yomi = n; return { changed: 0 }; };
  f.context.batchFetchSynopsisRawByLimit_ = n => { limits.synopsis = n; return { processed: 0 }; };
  f.context.retryNotFoundSynopsisFromRakutenKoboByLimit_ = n => { limits.kobo = n; return { processed: 0 }; };
  f.context.retryNotFoundSynopsisFromRakutenKobo_ = () => { limits.kobo = 'standalone'; return { processed: 0 }; };
  f.context.batchFillFallbackImageUrlsByLimit_ = n => { limits.image = n; return { processed: 0 }; };
  assert.equal(f.context.enrichNewBooksAfterImport_().more, false);
  assert.deepEqual(limits, { yomi: 30, synopsis: 20, kobo: 20, image: 20 });
  f.context.enrichNewBooksAfterImportTest5_();
  assert.deepEqual(limits, { yomi: 5, synopsis: 5, kobo: 'standalone', image: 5 });
  assert.equal(f.properties.has(pendingKey), false);
});

test('older staged requests keep their confirmed cap and small-input deadline', () => {
  for (const smallInput of [false, true]) {
    const f = fixture();
    f.state.busy = false;
    f.properties.set(pendingKey, JSON.stringify({ id: 'old-staged', source: f.spreadsheet.getId(), limit: 20,
      attempts: 0, stage: 0, after: '', totals: {}, slices: 0, smallInput }));
    f.context.fillMissingYomiganaForImport_ = (_, n) => { assert.equal(n, 20); return { changed: 0 }; };
    const run = f.context.runNewBookImportSlice_;
    f.context.runNewBookImportSlice_ = (_sheet, request, automatic, retrying) => {
      assert.equal(request.initialSliceMs, undefined);
      assert.equal(request.yomiganaLimit, undefined);
      assert.equal(request.smallInput, smallInput);
      return run(_sheet, request, automatic, retrying);
    };
    assert.equal(f.context.enrichNewBooksAfterImport_().more, false);
    assert.equal(f.properties.has(pendingKey), false);
  }
});

console.log(`Import queue checks passed (${cases} cases).`);
require('./check-import-continuation.js');
