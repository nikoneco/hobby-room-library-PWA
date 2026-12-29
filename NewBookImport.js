/** @OnlyCurrentDoc */

const NEW_BOOK_IMPORT_CONFIG = {
  DEFAULT_LIMIT: 20,
  YOMIGANA_LIMIT: 30,
  TEST_LIMIT: 5,
  LOCK_WAIT_MS: 10000,
  MANUAL_SLICE_MS: 60000,
  INITIAL_SLICE_MS: 120000,
  SMALL_INPUT_LIMIT: 5,
  YOMIGANA_MISS_SECONDS: 6 * 60 * 60,
  AUTO_SLICE_MS: 120000,
  RETRY_SLICE_MS: 45000,
  WATCHDOG_MARGIN_MS: 5000,
  PENDING_PROPERTY: 'newBookImport.pending.v1',
  MAX_QUEUED_ATTEMPTS: 3,
  YOMIGANA_CURSOR_PREFIX: 'newBookImport.yomiganaNextRow.'
};

// Spreadsheet drawings can invoke only a top-level function without a trailing
// underscore. Keep the actual write operation private and require the Sheets UI
// confirmation before delegating to it. Calls from the web app have no Sheets UI
// context and therefore stop before any data is changed.
function enrichNewBooksAfterImport() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.alert(
    '新刊登録後処理',
    '書誌情報の取得と手直しは済みましたか？\nISBN入力モードのまま「OK」を押し、後処理の完了通知が出てから「入力モード終了」を選んでください。\n\n' +
    '目録全体のシリーズとUUIDを整え、読み・あらすじ・Kobo再検索・書影を順に補完します。新規の処理では1回の実行で読みは最大' +
    NEW_BOOK_IMPORT_CONFIG.YOMIGANA_LIMIT + '件、あらすじ・Kobo・書影は最大' + NEW_BOOK_IMPORT_CONFIG.DEFAULT_LIMIT +
    '件まで処理し、残りは自動で続けます。保留中なら予約済みの上限で同じ処理を再開します。',
    ui.ButtonSet.OK_CANCEL
  );

  if (response !== ui.Button.OK) {
    SpreadsheetApp.getActive().toast('新刊登録後処理をキャンセルしました。');
    return { cancelled: true };
  }

  // Re-read after the confirmation dialog. Do not create a request, spend a
  // retry or hold a lock while the warning is displayed.
  const { incompleteRows, runs } = readLibraryInputFinishPlan_(getSheet(CONFIG.SHEETS.MAIN));
  if (incompleteRows.length) {
    ui.alert(
      '書誌情報の取得が未完了です（' + incompleteRows.length + '冊）',
      '目録の該当行　' + formatIncompleteBookRows_(incompleteRows) + '\n\n' +
      '今回は後処理を開始していません。読み込み中なら完了を待ち、空欄やエラーが残る場合はISBNと書名を確認してください。\n' +
      '書誌情報がそろったら、もう一度「新刊登録後処理」を押してください。',
      ui.ButtonSet.OK
    );
    return { started: false, incompleteRows };
  }
  SpreadsheetApp.getActive().toast('新刊登録後処理を開始します。');
  // The input scan already knows how many rows still have import formulas.
  // Hand edits can remove them all. This hint only affects the first deadline,
  // never which books we consider, the per-stage cap or a paused request.
  const inputRows = runs.reduce((n, run) => n + run.count, 0);
  return enrichNewBooksAfterImport_(inputRows);
}

// The input scan returns row numbers in ascending order. Keep even a large
// barcode batch readable, e.g. 2527～2576行 instead of fifty separate numbers.
function formatIncompleteBookRows_(rows) {
  const ranges = [];
  for (let i = 0; i < rows.length;) {
    if (ranges.length === 20) {
      ranges.push('ほか' + (rows.length - i) + '冊');
      break;
    }
    const first = rows[i++];
    while (i < rows.length && rows[i] === rows[i - 1] + 1) i++;
    const last = rows[i - 1];
    ranges.push((first === last ? first : first + '～' + last) + '行');
  }
  return ranges.join('、');
}

const IMPORT_STAGES_ = ['series', 'bookUuids', 'yomigana', 'synopsis', 'synopsisKobo', 'fallbackImage'];
const IMPORT_LABELS_ = ['シリーズ', 'UUID', '読み', 'あらすじ', 'Kobo', '書影'];

function enrichNewBooksAfterImport_(inputRows) {
  const spreadsheet = getLibrarySpreadsheet_();
  rememberLibraryEditSource_(spreadsheet);
  // Publish one durable request even when an edit already owns ScriptLock.
  // DocumentLock serializes only the short create-if-absent section.
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(10000)) throw new Error('新刊の予約が混み合っています。もう一度選択してください。');
  let request;
  try {
    request = readPendingNewBookImport_();
    if (!request) {
      request = {
        id: Utilities.getUuid(), source: spreadsheet.getId(), limit: NEW_BOOK_IMPORT_CONFIG.DEFAULT_LIMIT,
        attempts: 0, stage: 0, after: '', totals: {}, slices: 0,
        yomiganaLimit: NEW_BOOK_IMPORT_CONFIG.YOMIGANA_LIMIT,
        initialSliceMs: NEW_BOOK_IMPORT_CONFIG.INITIAL_SLICE_MS,
        smallInput: Number.isInteger(inputRows) && inputRows >= 0 && inputRows <= NEW_BOOK_IMPORT_CONFIG.SMALL_INPUT_LIMIT
      };
      saveNewBookRequest_(request);
    }
    if (request.source !== spreadsheet.getId()) throw new Error('New-book import retry does not match the saved bound spreadsheet.');
  } finally { lock.releaseLock(); }

  // Install the watchdog before running the first slice, including a direct
  // button click. Never reset an active worker's checkpoint outside ScriptLock.
  ensureLibraryEditRetry_();
  return processPendingNewBookImport_(spreadsheet, request.id);
}

function saveNewBookRequest_(request) {
  PropertiesService.getScriptProperties().setProperty(NEW_BOOK_IMPORT_CONFIG.PENDING_PROPERTY, JSON.stringify(request));
}

function describeImportProgress_(request) {
  if (!request || request.stage === undefined) return '';
  return '次の工程　' + IMPORT_LABELS_[request.stage] + '（' + request.slices + ' 回処理済み）';
}

function enrichNewBooksAfterImportTest5_() {
  return enrichNewBooksAfterImportByLimit_(NEW_BOOK_IMPORT_CONFIG.TEST_LIMIT);
}

function readPendingNewBookImport_() {
  const json = PropertiesService.getScriptProperties().getProperty(NEW_BOOK_IMPORT_CONFIG.PENDING_PROPERTY);
  if (!json) return null;
  const request = JSON.parse(json);
  if (!request || !request.id || !request.source || !Number.isInteger(request.limit) ||
      request.limit < 1 || request.limit > NEW_BOOK_IMPORT_CONFIG.DEFAULT_LIMIT ||
      (request.yomiganaLimit !== undefined && (!Number.isInteger(request.yomiganaLimit) ||
       request.yomiganaLimit < 1 || request.yomiganaLimit > NEW_BOOK_IMPORT_CONFIG.YOMIGANA_LIMIT || request.stage === undefined)) ||
      (request.initialSliceMs !== undefined && (!Number.isInteger(request.initialSliceMs) ||
       request.initialSliceMs < 1 || request.initialSliceMs > NEW_BOOK_IMPORT_CONFIG.INITIAL_SLICE_MS || request.stage === undefined)) ||
      !Number.isInteger(request.attempts) || request.attempts < 0 ||
      (request.stage !== undefined && (!Number.isInteger(request.stage) || !IMPORT_STAGES_[request.stage] ||
       !(request.after === '' || isValidBookUuid_(request.after)) || !request.totals ||
       !Number.isInteger(request.slices) || request.slices < 0))) {
    throw new Error('Invalid pending new-book import request.');
  }
  return request;
}

function hasPendingNewBookImport_(request = readPendingNewBookImport_()) {
  return Boolean(request && request.attempts < NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS);
}

function newBookImportStageLimit_(request, stage) {
  // Old pending requests have no separate reading cap. Keep the cap they
  // were originally confirmed with, including during manual recovery.
  return stage === 'yomigana' && request.yomiganaLimit !== undefined ? request.yomiganaLimit : request.limit;
}

// The timer is armed before starting work. Estimate how many lookups fit in
// the next slice so a fast batch or a single very slow book need not wait
// two full minutes. Missing estimates and retry attempts use the normal delay.
function newBookImportWatchdogMs_(request) {
  const ms = request.meanCandidateMs;
  if (request.attempts || !Number.isFinite(ms) || ms <= 0) return 0;
  const budget = NEW_BOOK_IMPORT_CONFIG.AUTO_SLICE_MS;
  const limit = newBookImportStageLimit_(request, IMPORT_STAGES_[request.stage]);
  const count = Math.max(1, Math.min(limit, Math.floor(budget / ms)));
  // Don't add delay when the longer budget buys no additional candidates.
  if (count <= Math.ceil(NEW_BOOK_IMPORT_CONFIG.MANUAL_SLICE_MS / ms)) return 0;
  return Math.min(budget, Math.ceil(ms * count) + NEW_BOOK_IMPORT_CONFIG.WATCHDOG_MARGIN_MS);
}

function notifyQueuedNewBookImport_(spreadsheet) {
  const count = libraryRetryTriggerCount_();
  const request = readPendingNewBookImport_();
  if (!request) {
    spreadsheet.toast('新刊の保留はありません。「自動同期の状態を確認」で最新の状態を確認できます。', '図書館', 15);
    return { queued: false, pending: false };
  }
  if (request.source !== spreadsheet.getId()) throw new Error('New-book import retry does not match the saved bound spreadsheet.');
  const limit = NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS;
  const stopped = request.attempts >= limit;
  const queued = !stopped && count > 0;
  const status = stopped ? '新刊処理の試行が上限に達しました。'
    : queued ? '新刊登録後処理を予約しました。'
    : '新刊の依頼は保存しましたが、自動実行の予約を確認できません。';
  spreadsheet.toast(status + `（試行 ${request.attempts}/${limit} 回）` +
    (queued ? '' : ' 処理が進まない場合は「新刊登録後処理」をもう一度選んでください。'), '図書館', 20);
  return { queued, pending: true, busy: true };
}

function processPendingNewBookImport_(spreadsheet, confirmedId) {
  const request = readPendingNewBookImport_();
  if (!request || (confirmedId && request.id !== confirmedId)) {
    if (confirmedId) spreadsheet.toast('指定した新刊処理は終了しています。', '図書館', 8);
    return { pending: false, queued: false };
  }
  if (request.source !== spreadsheet.getId()) {
    throw new Error('New-book import retry does not match the saved bound spreadsheet.');
  }
  if (!confirmedId && request.attempts >= NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS) {
    return { failed: true, attempts: request.attempts };
  }
  // No usable alternative was found during the provider's cooldown. Leave
  // the UUID and retry count alone until an actual retry is possible.
  if (request.attempts && IMPORT_STAGES_[request.stage] === 'synopsis' && request.hanmotoResumeAt > Date.now()) {
    const stopped = request.attempts >= NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS;
    if (!stopped) ensureLibraryEditRetry_();
    const queued = !stopped && libraryRetryTriggerCount_() > 0;
    const seconds = Math.max(1, Math.ceil((request.hanmotoResumeAt - Date.now()) / 1000));
    const reason = stopped ? '試行上限に達しています。' : '自動実行の予約を確認できません。';
    spreadsheet.toast(queued ? '版元ドットコムの待機時間が過ぎたら、あらすじ取得を自動再開します。'
      : reason + '約' + seconds + '秒後に「新刊登録後処理」をもう一度選んでください。', '図書館', 15);
    return { more: true, pending: true, queued, stopped };
  }
  const properties = PropertiesService.getScriptProperties();
  let result;
  try {
    result = enrichNewBooksAfterImportByLimit_(request.limit, () => {
      // Checkpoint only after acquiring ScriptLock. Busy workers must not spend
      // attempts, while forced GAS termination must still have a durable bound.
      const current = readPendingNewBookImport_();
      if (!current || current.id !== request.id || current.source !== spreadsheet.getId() ||
          current.slices !== request.slices) return false;
      const retrying = current.attempts > 0;
      if (current.attempts >= NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS) {
        if (!confirmedId) return false;
        current.attempts = 0;
        saveNewBookRequest_(current);
        ensureLibraryEditRetry_();
      }
      current.attempts += 1;
      saveNewBookRequest_(current);
      return { request: current, retrying };
    }, () => {
      // Consume before releasing ScriptLock so a waiting worker cannot start
      // the same request in the gap between the final write and queue cleanup.
      const current = readPendingNewBookImport_();
      if (current && current.id === request.id) properties.deleteProperty(NEW_BOOK_IMPORT_CONFIG.PENDING_PROPERTY);
    }, !confirmedId);
  } catch (error) {
    const current = readPendingNewBookImport_();
    if (current && current.id === request.id) {
      const limit = NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS;
      const next = current.attempts >= limit ? '上限に達しました。実行ログを確認し、「新刊登録後処理」をもう一度選んでください。'
        : libraryRetryTriggerCount_() > 0 ? '次の自動実行を予約しています。'
        : '自動実行の予約を確認できません。「新刊登録後処理」をもう一度選んでください。';
      spreadsheet.toast(`新刊処理でエラーが発生しました（試行 ${current.attempts}/${limit} 回）。` + next, '図書館', 20);
    }
    throw error;
  }
  if (result.busy) return notifyQueuedNewBookImport_(spreadsheet);
  if (result.stopped) {
    spreadsheet.toast('新刊の取得が3回続けて失敗したため中断しました。実行ログを確認し、「新刊登録後処理」から再開してください。', '図書館', 20);
  } else if (result.more) {
    ensureLibraryEditRetry_();
    const active = readPendingNewBookImport_();
    if (active && active.id === request.id) {
      const queued = libraryRetryTriggerCount_() > 0;
      spreadsheet.toast(describeImportProgress_(active) + (queued ? '\n残りは自動で続けます。'
        : '\n予約を確認できません。「新刊登録後処理」から再開できます。'), '新刊登録後処理', 12);
      result.queued = queued;
    }
  }
  return result;
}

function enrichNewBooksAfterImportByLimit_(limit, beforeRun, onComplete, automatic) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(NEW_BOOK_IMPORT_CONFIG.LOCK_WAIT_MS)) {
    console.log(JSON.stringify({ operation: 'newBookImport', busy: true }));
    return { busy: true };
  }

  let retryBudgetStarted = false;
  let mayHaveWrites = false;
  try {
    const run = beforeRun && beforeRun();
    if (run === false) return { stale: true };
    beginRakutenBooks429RetryBudget_();
    retryBudgetStarted = true;
    const batchLimit = Math.max(1, Number(limit || NEW_BOOK_IMPORT_CONFIG.DEFAULT_LIMIT));
    const sheet = getSheet(CONFIG.SHEETS.MAIN);

    // A hard runtime timeout bypasses finally. Retire the previous revision
    // before any sheet writes, then advance it again once writes have settled.
    // On a properties outage this also invalidates the commit and requests
    // repair. A cache failure must not cancel the user's confirmed import.
    bumpLibraryDatasetRevision_();
    mayHaveWrites = true;
    ensureSynopsisColumns_(sheet);
    ensureFallbackImageColumns_(sheet);

    // Requests confirmed before the upgrade keep their original one-batch
    // scope, as does the editor-only test function.
    if (run && run.request.stage !== undefined) {
      const { request, retrying } = run;
      const slice = runNewBookImportSlice_(sheet, request, automatic, retrying);
      SpreadsheetApp.flush();
      clearLibrarySearchCache_();
      mayHaveWrites = false;
      if (slice.more) saveNewBookRequest_(request);
      else {
        onComplete();
        notifyNewBookCompletion_(request);
      }
      return slice;
    }

    const yomigana = fillMissingYomiganaForImport_(sheet, batchLimit);
    const series = refreshSeriesKeyAutoForImport_(sheet);
    const bookUuids = repairBookUuidsAll_(sheet);
    const synopsis = batchFetchSynopsisRawByLimit_(batchLimit);
    const synopsisKobo = retryNotFoundSynopsisFromRakutenKobo_();
    const fallbackImage = batchFillFallbackImageUrlsByLimit_(batchLimit, {
      retryFailed: false
    });

    SpreadsheetApp.flush();
    clearLibrarySearchCache_();
    mayHaveWrites = false;

    const result = {
      limit: batchLimit,
      yomigana,
      series,
      bookUuids,
      synopsis,
      synopsisKobo,
      fallbackImage
    };

    const fetchErrors = yomigana.error + synopsisKobo.error;
    const skippedChanged = [yomigana, synopsis, synopsisKobo, fallbackImage]
      .reduce((total, stage) => total + (stage.skippedChanged || 0), 0);
    SpreadsheetApp.getActive().toast(
      `読み ${yomigana.changed} / シリーズ ${series.changed} / UUID ${bookUuids.changed} / あらすじ ${synopsis.processed} / Kobo ${synopsisKobo.processed} / 書影 ${fallbackImage.processed}`
      + (skippedChanged > 0 ? `\n編集・移動を検知して見送り ${skippedChanged} 件` : '')
      + (fetchErrors > 0 ? `\n読み・Koboの取得エラー ${fetchErrors} 件。再取得するには「新刊登録後処理」をもう一度選んでください。` : ''),
      '新刊登録後処理', fetchErrors || skippedChanged ? 20 : 5
    );

    // The UUID repair plan contains the entire catalog. Logging that array
    // truncates the entry before the synopsis/image results can be inspected.
    const loggedBookUuids = Object.assign({}, bookUuids);
    delete loggedBookUuids.values;
    console.log(JSON.stringify(Object.assign({}, result, { bookUuids: loggedBookUuids })));
    if (onComplete) onComplete();
    return result;
  } finally {
    try {
      // A later stage may fail after earlier columns were already written.
      // Do not leave a persistent pre-import revision valid in that case.
      if (mayHaveWrites) {
        try { SpreadsheetApp.flush(); } catch (error) { console.error('Import flush failed:', error); }
        try { clearLibrarySearchCache_(); } catch (error) { console.error('Import cache invalidation failed:', error); }
      }
      if (retryBudgetStarted) endRakutenBooks429RetryBudget_();
    } finally {
      lock.releaseLock();
    }
  }
}

// A slice owns ScriptLock. Persist only counters, a phase and a stable UUID.
// A sort can change every row number between triggers. Never use a saved row
// number to decide which books to skip, or where to write a fetched value.
function newBookImportRows_(rows, slice, startIndex) {
  if (!slice) return rows.map((_, i) => (i + (startIndex || 0)) % rows.length);
  const ids = rows.map(row => normalizeBookUuid_(row[CONFIG.COL.BOOK_UUID - 1]));
  const seen = new Set();
  const order = [];
  ids.forEach((uuid, i) => {
    // Rows still being entered have no stable identity. Leave them for the
    // next confirmed import. Never apply an ambiguous result to either copy.
    if (!isValidBookUuid_(uuid)) return;
    if (seen.has(uuid)) throw new Error('蔵書UUIDが重複しています。目録を確認してください。');
    seen.add(uuid);
    if (uuid > slice.after) order.push(i);
  });
  return order.sort((a, b) => ids[a] < ids[b] ? -1 : 1);
}

function acceptImportCandidate_(slice, row, prepared) {
  if (!slice) return true;
  // Leave time to finish a slow lookup before the next watchdog wakes up.
  // This is a soft deadline: never interrupt an in-flight lookup or its write.
  const now = Date.now();
  const started = slice.lastStart !== null;
  const startedStage = slice.remaining < slice.limit;
  const expected = slice.automatic && startedStage && prepared !== true ? now - slice.lastStart : 0;
  const left = slice.deadline - now;
  if (slice.remaining <= 0 || (started && (left <= 0 || expected > left))) {
    slice.more = true;
    return false;
  }
  slice.lastStart = now;
  slice.remaining--;
  slice.previous = slice.after;
  slice.after = normalizeBookUuid_(row[CONFIG.COL.BOOK_UUID - 1]);
  return true;
}

// Fetch failures during automatic runs leave the target blank/retryable.
// Resume before the failed book; a transient outage must not skip the rest.
function checkImportProviderStatus_(code, automatic) {
  if (automatic && code !== 404 && (code < 200 || code >= 300)) {
    throw new Error('Book provider HTTP ' + code);
  }
}

function deferFailedImportFetch_(slice) {
  if (!slice) return;
  slice.more = slice.failed = true;
  slice.after = slice.previous;
}

function runNewBookImportSlice_(sheet, request, automatic, retrying) {
  const started = Date.now();
  // A failed or interrupted execution gets the shorter window on retry,
  // including when the button restarts a stopped request.
  // Pending jobs confirmed before the upgrade keep their original first
  // budget (smallInput carried the earlier small-batch exception).
  const initialBudget = request.initialSliceMs || (request.smallInput === true
    ? NEW_BOOK_IMPORT_CONFIG.AUTO_SLICE_MS : NEW_BOOK_IMPORT_CONFIG.MANUAL_SLICE_MS);
  const budget = retrying ? NEW_BOOK_IMPORT_CONFIG.RETRY_SLICE_MS
    : automatic ? NEW_BOOK_IMPORT_CONFIG.AUTO_SLICE_MS
    : request.slices === 0 ? initialBudget : NEW_BOOK_IMPORT_CONFIG.MANUAL_SLICE_MS;
  const extendedFirstRun = !retrying && !automatic && request.slices === 0 &&
    request.initialSliceMs !== undefined && request.smallInput !== true;
  const shortDeadline = started + NEW_BOOK_IMPORT_CONFIG.MANUAL_SLICE_MS;
  const slice = { deadline: started + budget, automatic: automatic && !retrying, importId: request.id,
    lastStart: null, hanmotoResumeAt: request.hanmotoResumeAt || 0,
    synopsisSampled: request.synopsisSampled === true, hanmotoSerial: request.hanmotoSerial === true };
  const result = { limit: request.limit };
  let totalCandidates = 0;
  const stages = {
    series: () => refreshSeriesKeyAutoForImport_(sheet),
    bookUuids: () => repairBookUuidsAll_(sheet),
    yomigana: () => fillMissingYomiganaForImport_(sheet, slice.limit, slice),
    synopsis: () => batchFetchSynopsisRawByLimit_(slice.limit, slice),
    synopsisKobo: () => retryNotFoundSynopsisFromRakutenKoboByLimit_(slice.limit, slice),
    fallbackImage: () => batchFillFallbackImageUrlsByLimit_(slice.limit, { retryFailed: false, slice })
  };
  while (request.stage < IMPORT_STAGES_.length) {
    const name = IMPORT_STAGES_[request.stage];
    // Every phase has its own cap and lookup timing. The deadline applies
    // across all phases run in this execution.
    const limit = newBookImportStageLimit_(request, name);
    Object.assign(slice, { limit, remaining: limit, after: request.after, more: false });
    const at = Date.now();
    const stats = stages[name]();
    if (slice.synopsisSampled) request.synopsisSampled = true;
    if (slice.hanmotoSerial) request.hanmotoSerial = true;
    if (slice.hanmotoResumeAt > Date.now()) request.hanmotoResumeAt = slice.hanmotoResumeAt;
    else delete request.hanmotoResumeAt;
    // Exclude the full UUID repair plan, registry internals and book data.
    const counts = {};
    if (stats.cachedMisses) counts.cachedMisses = stats.cachedMisses;
    if (stats.registry) counts.verifiedSeries = stats.registry.verified === true;
    const totals = request.totals[name] || (request.totals[name] = {});
    for (const key of ['processed', 'changed', 'success', 'skippedChanged', 'error', 'notFound']) {
      if (!Number.isFinite(stats[key])) continue;
      counts[key] = stats[key];
      // Keep attempted requests in the log, only count finished work in the toast.
      const failed = slice.failed && (key === 'error' || key === 'processed') ? 1 : 0;
      totals[key] = (totals[key] || 0) + Math.max(0, stats[key] - failed);
    }
    result[name] = counts;
    const ms = Date.now() - at;
    const candidates = slice.limit - slice.remaining;
    totalCandidates += candidates;
    console.log(JSON.stringify({ operation: 'newBookImportStage', stage: name, ms, counts, candidates }));
    // Only carry the estimate across a continuation of the same phase.
    request.meanCandidateMs = slice.more && !slice.failed && candidates ? ms / candidates : 0;
    if (slice.more) {
      // Only consecutive failures at the same position spend the retry limit.
      if (slice.failed && request.after !== slice.after) request.attempts = 1;
      request.after = slice.after;
      break;
    }
    request.stage++;
    request.after = '';
    // Give slow catalog repair and reading the full initial window. When all
    // three finish within the old 60s window, keep the earlier return and
    // watchdog schedule for the slower network stages. Small batches still
    // get the full 120s as before.
    if (extendedFirstRun && name === 'yomigana' && Date.now() < shortDeadline) slice.deadline = shortDeadline;
    if (Date.now() >= slice.deadline) break;
    if (request.stage < IMPORT_STAGES_.length) {
      // Preserve completed phases if Apps Script terminates in the next one.
      SpreadsheetApp.flush();
      request.attempts = 1;
      saveNewBookRequest_(request);
    }
  }
  if (!slice.failed) request.attempts = 0;
  request.slices++;
  result.more = request.stage < IMPORT_STAGES_.length;
  result.stopped = request.attempts >= NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS;
  console.log(JSON.stringify({ operation: 'newBookImportSlice', ms: Date.now() - started, slices: request.slices,
    next: IMPORT_STAGES_[request.stage] || 'done', candidates: totalCandidates, budgetMs: slice.deadline - started }));
  return result;
}

function notifyNewBookCompletion_(request) {
  const totals = request.totals;
  const sum = key => IMPORT_STAGES_.reduce((n, name) => n + (totals[name][key] || 0), 0);
  const errors = sum('error');
  const skipped = sum('skippedChanged');
  const summary = IMPORT_STAGES_.map((name, i) =>
    IMPORT_LABELS_[i] + ' ' + (totals[name][i < 3 ? 'changed' : 'processed'] || 0)).join(' / ');
  getLibrarySpreadsheet_().toast(summary +
    (skipped ? '\n編集・移動を検知して見送り ' + skipped + ' 件' : '') +
    (errors ? '\n取得エラー ' + errors + ' 件。実行ログを確認し、必要に応じて「新刊登録後処理」を再実行してください。' : ''),
    '新刊登録後処理（' + request.slices + ' 回で終了）', 20);
}

function fillMissingYomiganaForImport_(sheet, limit, slice) {
  const sh = sheet || getSheet(CONFIG.SHEETS.MAIN);
  const lastRow = getLastDataRow(sh, CONFIG.COL.TITLE);

  if (lastRow < 2) {
    return buildYomiganaImportResult_(0, 0, 0, 0, 0, 0, 0);
  }

  const batchLimit = Math.max(1, Number(limit || NEW_BOOK_IMPORT_CONFIG.DEFAULT_LIMIT));
  const rowCount = lastRow - 1;
  const readWidth = Math.max(CONFIG.COL.TITLE, CONFIG.COL.ISBN, CONFIG.COL.YOMIGANA, CONFIG.COL.BOOK_UUID);
  const rows = sh.getRange(2, 1, rowCount, readWidth).getDisplayValues();
  const formulas = sh.getRange(2, CONFIG.COL.YOMIGANA, rowCount, 1).getFormulas();
  const properties = PropertiesService.getScriptProperties();
  const cursorKey = NEW_BOOK_IMPORT_CONFIG.YOMIGANA_CURSOR_PREFIX + sh.getParent().getId() + '.' + sh.getSheetId();
  const savedNextRow = Number(properties.getProperty(cursorKey));
  const startIndex = Number.isInteger(savedNextRow) && savedNextRow >= 2 && savedNextRow <= lastRow
    ? savedNextRow - 2
    : 0;

  let processed = 0;
  let changed = 0;
  let skippedDone = 0;
  let skippedNoTitle = 0;
  let skippedNoIsbn = 0;
  let skippedChanged = 0;
  let notFound = 0;
  let error = 0;
  let cachedMisses = 0;

  // Scan at most one full cycle; unresolved rows cannot monopolize every run.
  for (const i of newBookImportRows_(rows, slice, startIndex)) {
    if (!slice && processed >= batchLimit) break;
    const row = rows[i];
    const rowNumber = i + 2;
    const title = String(row[CONFIG.COL.TITLE - 1] || '').trim();
    const currentYomi = row[CONFIG.COL.YOMIGANA - 1];
    const isbn = normalizeIsbn_(row[CONFIG.COL.ISBN - 1]);

    if (!title) {
      skippedNoTitle++;
      continue;
    }

    if (currentYomi || formulas[i][0]) {
      skippedDone++;
      continue;
    }

    if (!isbn) {
      skippedNoIsbn++;
      continue;
    }

    // Check before spending a slot. A skipped miss must not advance the UUID
    // checkpoint past an attempted lookup that still needs to be retried.
    if (slice && hasRecentYomiganaMiss_(isbn)) {
      cachedMisses++;
      continue;
    }
    if (!acceptImportCandidate_(slice, row)) break;
    processed++;
    // Checkpoint before external I/O so even an interrupted execution advances.
    if (!slice) properties.setProperty(cursorKey, String(rowNumber + 1));
    try {
      const yomi = fetchYomiganaFromRakutenBooksByIsbn_(isbn, slice && slice.importId);

      if (!canWriteImportRow_(sh, rowNumber, row, CONFIG.COL.YOMIGANA, 1)) {
        skippedChanged++;
      } else if (yomi) {
        sh.getRange(rowNumber, CONFIG.COL.YOMIGANA).setValue(escapeSheetFormulaText_(yomi));
        SpreadsheetApp.flush();
        changed++;
      } else {
        notFound++;
      }
    } catch (e) {
      console.error(`fillMissingYomiganaForImport row=${rowNumber} isbn=${isbn}:`, e);
      error++;
      deferFailedImportFetch_(slice);
      break;
    }

    Utilities.sleep(120);
  }

  const result = buildYomiganaImportResult_(
    processed,
    changed,
    skippedDone,
    skippedNoTitle,
    skippedNoIsbn,
    notFound,
    error,
    skippedChanged
  );
  if (cachedMisses) result.cachedMisses = cachedMisses;
  return result;
}

// ScriptLock does not prevent edits in Sheets. Check just the candidate row
// again after I/O, including empty UUIDs on new books and empty-looking formulas.
// Never chase a moved row or stamp its replacement with a result/status.
function canWriteImportRow_(sheet, rowNumber, expected, target, width) {
  const col = CONFIG.COL;
  const keys = [col.TITLE, col.ISBN, col.BOOK_UUID, col.AUTHOR, col.PUBLISHER];
  if (target === col.SUMMARY) keys.push(col.SERIES_KEY_AUTO);
  for (let i = 0; i < width; i++) keys.push(target + i);

  SpreadsheetApp.flush();
  try {
    const formulas = sheet.getRange(rowNumber, target, 1, width).getFormulas()[0];
    if (!formulas || formulas.some(Boolean)) return false;
    const live = sheet.getRange(rowNumber, 1, 1, Math.max(...keys)).getDisplayValues()[0];
    return !!live && keys.every(key => live[key - 1] === expected[key - 1]);
  } catch (error) {
    if (rowNumber > sheet.getMaxRows()) return false;
    throw error;
  }
}

function hasRecentYomiganaMiss_(isbn) {
  try {
    return CacheService.getScriptCache().get('import-kana-miss:v1:' + isbn) === '1';
  } catch (_) { return false; }
}

function fetchYomiganaFromRakutenBooksByIsbn_(isbn, importId) {
  const safeIsbn = normalizeIsbn_(isbn);
  if (!safeIsbn) return '';

  const credentials = getRakutenBooksApiCredentials_();
  if (!credentials) throw new Error('楽天Booksの認証設定が不足しています。');

  const url = buildRakutenBooksSearchUrl_(safeIsbn, credentials);
  const cached = importId && readImportRakuten_(importId, safeIsbn);
  const json = cached || (importId
    ? rememberImportRakuten_(importId, safeIsbn, fetchRakutenBooksJson_(url))
    : fetchRakutenBooksJson_(url));
  const items = json && Array.isArray(json.Items) ? json.Items : [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i] && items[i].Item ? items[i].Item : null;
    if (!item) continue;

    if (normalizeIsbn_(item.isbn) && normalizeIsbn_(item.isbn) !== safeIsbn) {
      continue;
    }

    const yomi = normalizeYomiganaForImport_(item.titleKana);
    if (yomi) return yomi;
  }

  // Only a successful provider response can suppress the next lookup. Never
  // persist a failure, malformed payload or an unrelated book as a miss.
  if (importId && !cached && importRakutenCacheKey_(importId, safeIsbn) && json && !json.error &&
      !json.error_description && Array.isArray(json.Items) &&
      (items.length || json.count === undefined || json.count === 0 || json.count === '0') &&
      items.every(entry => entry && entry.Item && normalizeIsbn_(entry.Item.isbn) === safeIsbn &&
        (entry.Item.titleKana == null || typeof entry.Item.titleKana === 'string'))) {
    try {
      CacheService.getScriptCache().put('import-kana-miss:v1:' + safeIsbn, '1',
        NEW_BOOK_IMPORT_CONFIG.YOMIGANA_MISS_SECONDS);
    } catch (_) { /* Optional cache. The next registration can try again. */ }
  }
  return '';
}

function normalizeYomiganaForImport_(value) {
  const raw = String(value || '').normalize('NFKC').trim();
  if (!raw) return '';

  return raw
    .replace(/[\u30a1-\u30f6]/g, char =>
      String.fromCharCode(char.charCodeAt(0) - 0x60)
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function buildYomiganaImportResult_(
  processed,
  changed,
  skippedDone,
  skippedNoTitle,
  skippedNoIsbn,
  notFound,
  error,
  skippedChanged = 0
) {
  return {
    processed,
    changed,
    skippedDone,
    skippedNoTitle,
    skippedNoIsbn,
    skippedChanged,
    notFound,
    error
  };
}

// A zero-X-change plan alone cannot rule out a new series or a missing
// alias. Only reuse a complete, exact match, and recheck live ownership and
// X in the normal counter update before accepting this shortcut.
function verifyImportSeriesCounts_(sheet, plan, registry) {
  if (!registry || !plan.checked || plan.changed || !registry.catalogUsage.complete ||
      registry.catalogUsage.unresolved.length) return null;
  for (const key of registry.catalogUsage.keyCounts.keys()) {
    const owner = resolveSeriesRegistryKey_(key, registry);
    if (!owner || owner.matchedBy !== 'EXACT_ALIAS') return null;
  }
  return refreshSeriesRegistryUsageCountsFromCatalog_(sheet, {
    deferredEdit: true, verifiedImport: registry, importPlan: plan
  });
}

function refreshSeriesKeyAutoForImport_(sheet) {
  const targetSheet = sheet || getSheet(CONFIG.SHEETS.MAIN);
  if (!isSeriesRegistryV2Active_()) {
    return summarizeSeriesKeyAutoPlan_(refreshSeriesKeyAutoAfterDerivedChange_(targetSheet));
  }

  const initial = {};
  const plan = preflightSeriesKeyAutoClassification_(targetSheet, initial);
  const stats = {
    passes: 0,
    mastersAdded: 0,
    aliasesAdded: 0,
    extraAliasesAdded: 0,
    masterCountsChanged: 0,
    aliasCountsChanged: 0,
    changedCatalogRows: new Set()
  };
  // ensureSeriesRegistryExtraAliases_ invalidates the snapshot before any
  // additions or conflict handling. Such cases always take the full path.
  const initialExtraAliases = ensureSeriesRegistryExtraAliases_(initial);
  stats.extraAliasesAdded += Number(initialExtraAliases.added || 0);
  stats.orphanMastersDeleted = Number(
    initialExtraAliases.reconciledOrphans && initialExtraAliases.reconciledOrphans.deletedMasters || 0
  );
  stats.orphanAliasesDeleted = Number(
    initialExtraAliases.reconciledOrphans && initialExtraAliases.reconciledOrphans.deletedAliases || 0
  );
  stats.orphanAliasesRehomed = Number(
    initialExtraAliases.reconciledOrphans && initialExtraAliases.reconciledOrphans.rehomedAliases || 0
  );
  const verified = verifyImportSeriesCounts_(targetSheet, plan, initial.registry);
  let stable = Boolean(verified);
  let converged = verified ? plan : null;
  if (verified) {
    stats.verified = true;
    stats.passes = 1;
    stats.masterCountsChanged = verified.masterCountsChanged;
    stats.aliasCountsChanged = verified.aliasCountsChanged;
  }
  for (let pass = 0; !stable && pass < 3; pass++) {
    stats.passes = pass + 1;
    converged = refreshSeriesKeyAutoAfterDerivedChange_(targetSheet);
    const changedIndices = Array.isArray(converged && converged.changedIndices)
      ? converged.changedIndices
      : [];
    const changedStartRow = Number(converged && converged.startRow || 2);
    changedIndices.forEach(index => stats.changedCatalogRows.add(changedStartRow + index));
    const registrySync = syncSeriesRegistryFromCatalog_();
    const extraAliases = ensureSeriesRegistryExtraAliases_();
    stats.mastersAdded += Number(registrySync.added || 0);
    stats.aliasesAdded += Number(registrySync.aliasesAdded || 0);
    stats.extraAliasesAdded += Number(extraAliases.added || 0);
    stats.masterCountsChanged += Number(registrySync.masterCountsChanged || 0);
    stats.aliasCountsChanged += Number(registrySync.aliasCountsChanged || 0);
    const rehomedOrphans = extraAliases.reconciledOrphans || {};
    stats.orphanMastersDeleted += Number(rehomedOrphans.deletedMasters || 0);
    stats.orphanAliasesDeleted += Number(rehomedOrphans.deletedAliases || 0);
    stats.orphanAliasesRehomed += Number(rehomedOrphans.rehomedAliases || 0);
    if (
      converged.changed === 0 &&
      Number(registrySync.added || 0) === 0 &&
      Number(registrySync.aliasesAdded || 0) === 0 &&
      Number(extraAliases.added || 0) === 0
    ) {
      stable = true;
      break;
    }
  }

  if (!stable) {
    throw new Error('Series registry classification did not converge after three passes.');
  }

  // Without the review sheet lifecycle changes are always blocked. Do not
  // scan every external sheet or re-read the whole catalog just to report it.
  const noReview = !getLibrarySpreadsheet_().getSheetByName(SERIES_REGISTRY_CONFIG_.REVIEW_SHEET);
  const cleanup = noReview
    ? Object.assign({ active: true, changed: false },
        summarizeSeriesRegistryLifecyclePlan_({ blockers: ['review reference scan incomplete'] }))
    : cleanupSeriesRegistryLifecycleCore_();
  const usage = cleanup.changed
    ? refreshSeriesRegistryUsageCountsFromCatalog_(targetSheet)
    : { masterCountsChanged: 0, aliasCountsChanged: 0 };
  const registry = noReview && verified ? initial.registry : loadSeriesRegistryLookup_();
  const integrity = registry
    ? {
        masters: registry.allMasterById.size,
        aliases: registry.allAliasRows.length,
        checkedBooks: registry.catalogUsage.checkedBooks,
        unresolvedCatalogKeys: registry.catalogUsage.unresolved.length,
        danglingAliases: registry.danglingAliasRows.length,
        duplicateMasterIds: registry.duplicateMasterIds.size,
        ambiguousAliasKeys: registry.ambiguousAliasKeys.size
      }
    : { masters: 0, aliases: 0, unresolvedCatalogKeys: 0 };

  stats.masterCountsChanged += Number(usage.masterCountsChanged || 0);
  stats.aliasCountsChanged += Number(usage.aliasCountsChanged || 0);
  const summary = summarizeSeriesKeyAutoPlan_(converged);
  const changedRows = [...stats.changedCatalogRows].sort((left, right) => left - right);
  summary.changed = changedRows.length;
  summary.changedRows = changedRows.slice(0, 100);
  summary.truncated = changedRows.length > summary.changedRows.length;
  delete stats.changedCatalogRows;
  return Object.assign({}, summary, {
    catalogXKeysChanged: summary.changed,
    catalogBookIdsChanged: 0,
    stable: true,
    registry: stats,
    cleanup,
    integrity
  });
}
