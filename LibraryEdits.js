/** @OnlyCurrentDoc */

const LIBRARY_EDIT_CONFIG_ = Object.freeze({
  PREFIX: 'library.edit.pending.v1.',
  BACKUP_PREFIX: 'library.edit.backup.v1.',
  SOURCE_PROPERTY: 'library.edit.source.v1',
  RETRY_HANDLER: 'retryLibraryEdits_',
  CAPTURE_ROWS: 4,
  BATCH_ROWS: 4,
  PROPERTY_BYTES: 7500,
  LOCK_WAIT_MS: 250,
  RETRY_MS: 60000,
  RUN_BUDGET_MS: 45000,
  MAX_RETRIES: 8
});

// Execution-local context. Time triggers must verify the saved bound source;
// registry helpers must not infer a spreadsheet from an active browser tab.
let libraryEditSpreadsheet_ = null;
function getLibrarySpreadsheet_() {
  return libraryEditSpreadsheet_ || SpreadsheetApp.getActive();
}

function withLibraryEditSpreadsheet_(spreadsheet, action) {
  const previous = libraryEditSpreadsheet_;
  libraryEditSpreadsheet_ = spreadsheet;
  try { return action(); } finally { libraryEditSpreadsheet_ = previous; }
}

function rememberLibraryEditSource_(spreadsheet) {
  const properties = PropertiesService.getScriptProperties();
  const id = spreadsheet.getId();
  const existing = properties.getProperty(LIBRARY_EDIT_CONFIG_.SOURCE_PROPERTY);
  if (existing && existing !== id) throw new Error('Library edit source does not match the bound spreadsheet.');
  if (!existing) properties.setProperty(LIBRARY_EDIT_CONFIG_.SOURCE_PROPERTY, id);
}

// getProjectTriggers is scoped to the current user. A saved request on its
// own is not evidence that this user has a worker scheduled to run it.
function libraryRetryTriggerCount_() {
  try {
    return ScriptApp.getProjectTriggers().filter(trigger =>
      trigger.getHandlerFunction() === LIBRARY_EDIT_CONFIG_.RETRY_HANDLER).length;
  } catch (error) {
    console.error('library edit trigger inspection failed:', String(error));
    return null;
  }
}

function inspectLibraryEditQueue_() {
  SpreadsheetApp.getUi();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  return withLibraryEditSpreadsheet_(spreadsheet, () => {
    const records = readLibraryEditQueue_().filter(record => record.data.source === spreadsheet.getId());
    const catalog = records.length ? readLibraryEditCatalog_(getSheet(CONFIG.SHEETS.MAIN)) : [];
    const entries = records.map(record => ({
      key: record.key, kind: record.data.kind, attempts: record.data.attempts,
      rows: record.data.rows.map((anchor, index) => {
        const uuid = record.bindings[index] || record.allocations[index] || anchor.uuid;
        const matches = uuid ? catalog.filter(row => row.uuid === uuid) : [];
        const contentMatches = anchor.title ? catalog.filter(row =>
          row.title === anchor.title && row.isbn === anchor.isbn) : [];
        return { anchor, binding: record.bindings[index], allocation: record.allocations[index], uuidMatches: matches.map(row => row.row),
          contentMatches: contentMatches.map(row => ({ row: row.row, uuid: row.uuid, key: row.key })) };
      })
    }));
    const request = readPendingNewBookImport_();
    if (request && request.source !== spreadsheet.getId()) {
      throw new Error('New-book import retry does not match the saved bound spreadsheet.');
    }
    const limit = NEW_BOOK_IMPORT_CONFIG.MAX_QUEUED_ATTEMPTS;
    const retryable = entries.filter(entry => entry.attempts < LIBRARY_EDIT_CONFIG_.MAX_RETRIES).length;
    const stopped = entries.length - retryable;
    const retryTriggers = libraryRetryTriggerCount_();
    const importStopped = Boolean(request && request.attempts >= limit);
    const result = { pending: entries.length, retryable, stopped, retryTriggers, entries,
      importPending: Boolean(request), importAttempts: request ? request.attempts : 0, importStopped };
    entries.forEach(entry => console.log(JSON.stringify({ operation: 'libraryEditQueueEntry', entry })));
    console.log(JSON.stringify({ operation: 'libraryEditQueueInspection', result: {
      pending: result.pending, retryable, stopped, retryTriggers, importPending: result.importPending,
      importAttempts: result.importAttempts, importStopped
    } }));
    const lines = [
      `通常編集　保留 ${entries.length} 件（再試行対象 ${retryable} 件、上限到達 ${stopped} 件）`,
      request ? `新刊　${importStopped ? '上限到達' : '処理待ち・実行中'}（試行 ${request.attempts}/${limit} 回）` : '新刊　保留なし',
      '自分の次回実行予約　' + (retryTriggers === null ? '確認できません' : retryTriggers ? 'あり' : 'なし')
    ];
    if (request && request.stage !== undefined) lines.push(describeImportProgress_(request));
    if (request && (importStopped || !retryTriggers)) lines.push('新刊が処理されない場合は「新刊登録後処理」をもう一度選んでください。');
    if (stopped || (retryable && !retryTriggers)) lines.push('通常編集の保留が続く場合は実行ログを確認し、「自動同期を復旧」を選んでください。');
    spreadsheet.toast(lines.join('\n'), '図書館の自動同期', 20);
    return result;
  });
}

function backupLibraryEditQueue_(records) {
  const properties = PropertiesService.getScriptProperties();
  const snapshot = properties.getProperties();
  const values = {};
  records.forEach(record => record.keys.forEach(key => {
    if (!(key in snapshot)) throw new Error('Library edit queue changed before backup.');
    values[key] = snapshot[key];
  }));
  const backup = { created: Date.now(), records: records.length, properties: values };
  const key = LIBRARY_EDIT_CONFIG_.BACKUP_PREFIX + Utilities.getUuid();
  writeLibraryEditRecord_(key, backup);
  let json = properties.getProperty(key);
  const manifest = JSON.parse(json);
  if (manifest.parts) {
    json = '';
    for (let index = 0; index < manifest.parts; index++) json += properties.getProperty(key + '.p' + index) || '';
  }
  if (json !== JSON.stringify(backup)) throw new Error('Library edit backup verification failed; queue retained.');
  return key;
}

// Explicit Sheets maintenance: reconcile today's catalog, then retire exactly
// the backed-up event snapshot. Never replay obsolete copied/formula titles.
function recoverLibraryEditQueue_() {
  SpreadsheetApp.getUi();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  rememberLibraryEditSource_(spreadsheet);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    spreadsheet.toast('自動更新の実行中です。完了後にもう一度復旧を選んでください。', '図書館', 15);
    return { busy: true };
  }
  try {
    return withLibraryEditSpreadsheet_(spreadsheet, () => {
      const records = readLibraryEditQueue_().filter(record => record.data.source === spreadsheet.getId());
      const backup = backupLibraryEditQueue_(records);
      const sheet = getSheet(CONFIG.SHEETS.MAIN);
      const before = readLibraryEditCatalog_(sheet);
      const notes = before.length ? sheet.getRange(2, CONFIG.COL.SERIES_KEY_AUTO, before.length, 1).getNotes() : [];
      const seenUuids = new Set();
      before.forEach(row => {
        if (!isValidBookUuid_(row.uuid)) return;
        if (seenUuids.has(row.uuid)) throw new Error('Duplicate book UUID requires explicit resolution; queue retained.');
        seenUuids.add(row.uuid);
      });
      // A V write may have landed just before execution stopped. Recovery
      // must follow that UUID even when the book has since been renamed.
      records.forEach(record => record.allocations.forEach((uuid, index) => {
        const anchor = record.data.rows[index];
        if (!uuid || record.bindings[index] || isValidBookUuid_(anchor.uuid)) return;
        if (seenUuids.has(uuid)) record.bindings[index] = uuid;
        else if (before.some(row => row.title === anchor.title && row.isbn === anchor.isbn && row.uuid !== anchor.uuid)) {
          throw new Error('Library edit UUID changed during allocation; queue retained for review.');
        }
      }));
      assertLibraryEditRecoveryAnchors_(sheet, before, records);
      const uuids = repairBookUuidsAll_(sheet, records);
      const retained = reconcileLibraryEditTitleIntents_(sheet, records);
      const plan = preflightSeriesKeyAutoClassification_(sheet);
      if (plan.changed) {
        const owners = loadSeriesRegistryLookup_();
        plan.changedIndices.forEach(index => {
          const oldKey = normalizeSeriesAliasKey_(plan.currentKeys[index][0]);
          const nextKey = normalizeSeriesAliasKey_(plan.values[index][0]);
          const oldOwner = resolveSeriesRegistryKey_(oldKey, owners);
          const nextOwner = resolveSeriesRegistryKey_(nextKey, owners);
          const unresolvedOwner = Boolean(oldKey && !oldOwner);
          if ((oldOwner && (!nextOwner || oldOwner.seriesId !== nextOwner.seriesId)) ||
              (!oldOwner && unresolvedOwner)) {
            throw new Error('Catalog classification would change an existing series owner; queue retained for review.');
          }
        });
        writeSeriesKeyAutoRepairPlan_(sheet, plan.startRow, plan);
      }
      const registrySync = syncSeriesRegistryFromCatalog_();
      SpreadsheetApp.flush();
      const registry = loadSeriesRegistryLookup_();
      const blockers = registry ? getSeriesRegistryIntegrityBlockers_(registry) : ['registry unavailable'];
      if (!registry || blockers.length || registry.catalogUsage.unresolved.length) {
        throw new Error('Library edit recovery left unresolved series keys; queue retained.');
      }
      const after = readLibraryEditCatalog_(sheet);
      if (after.length !== before.length || before.some((row, index) => {
        const current = after[index];
        return row.title !== current.title || row.isbn !== current.isbn ||
          (isValidBookUuid_(row.uuid) && row.uuid !== current.uuid) ||
          (hasSeriesKeyManualNote_(notes[index][0]) && row.key !== current.key);
      })) throw new Error('Catalog input changed during recovery; queue retained.');
      clearLibrarySearchCache_();
      // New events captured independently during recovery are left untouched.
      const properties = PropertiesService.getScriptProperties();
      const retired = records.filter(record => !retained.has(record.key));
      retired.forEach(record => record.keys.forEach(key => properties.deleteProperty(key)));
      const pending = readLibraryEditQueue_().length;
      // Leave the one-shot successor alone: an edit captured after this pending
      // read may already be relying on it. An idle successor removes itself.
      ensureLibraryEditRetry_();
      const result = { retired: retired.length, pending, retained: retained.size, backup, uuidsChanged: uuids.changed,
        seriesKeysChanged: Number(plan.changed || 0), registrySync };
      console.log(JSON.stringify({ operation: 'libraryEditRecovery', result }));
      spreadsheet.toast('自動同期を復旧しました。古い記録 ' + retired.length + ' 件を退避 / 保留 ' + pending + ' 件。', '図書館', 20);
      return result;
    });
  } catch (error) {
    clearLibrarySearchCache_();
    throw error;
  } finally { lock.releaseLock(); }
}

function assertLibraryEditRecoveryAnchors_(sheet, catalog, records) {
  const plan = preflightSeriesKeyAutoClassification_(sheet);
  const registry = loadSeriesRegistryLookup_();
  const registryReconciled = Boolean(registry && registry.catalogUsage && registry.catalogUsage.complete &&
    registry.catalogUsage.unresolved.length === 0 && getSeriesRegistryIntegrityBlockers_(registry).length === 0);
  records.forEach(record => {
    if (record.data.kind !== 'title') return;
    record.data.rows.forEach((anchor, index) => {
      if (!anchor.oldKey || !resolveSeriesRegistryKey_(anchor.oldKey, registry)) return;
      const establishedUuid = record.bindings[index] || (isValidBookUuid_(anchor.uuid) ? anchor.uuid : '');
      const matches = establishedUuid ? catalog.filter(row => row.uuid === establishedUuid) :
        catalog.filter(row => row.title === anchor.title && row.isbn === anchor.isbn);
      // A stale unbound draft can be retired when today's X is already fully
      // reconciled. It cannot authorize changing a curated old owner's rows.
      if (matches.length > 1 || (!matches.length && (plan.changed || !registryReconciled))) {
        throw new Error('Title edit identity is unresolved; queue retained for review.');
      }
    });
  });
}

function reconcileLibraryEditTitleIntents_(sheet, records) {
  const catalog = readLibraryEditCatalog_(sheet);
  const retained = new Set();
  const intents = new Map();
  records.forEach(record => record.data.rows.forEach((anchor, index) => {
    const establishedUuid = record.bindings[index] || (isValidBookUuid_(anchor.uuid) ? anchor.uuid : '');
    const matches = establishedUuid ? catalog.filter(row => row.uuid === establishedUuid) :
      catalog.filter(row => row.title === anchor.title && row.isbn === anchor.isbn);
    if (establishedUuid && matches.length !== 1) retained.add(record.key);
    if (record.data.kind !== 'title' || matches.length !== 1 || !isValidBookUuid_(matches[0].uuid)) return;
    const current = matches[0];
    if (catalog.filter(row => row.uuid === current.uuid).length !== 1) {
      retained.add(record.key);
      return;
    }
    // Retain the earliest title event's old owner, just like ordinary retries.
    if (!intents.has(current.uuid)) intents.set(current.uuid, { row: current.row, oldKey: anchor.oldKey || '', keys: new Set() });
    intents.get(current.uuid).keys.add(record.key);
  }));
  if (!intents.size || !isSeriesRegistryV2Active_()) return retained;
  const plan = preflightSeriesKeyAutoClassification_(sheet);
  intents.forEach(intent => {
    const note = sheet.getRange(intent.row, CONFIG.COL.SERIES_KEY_AUTO).getNote();
    if (hasSeriesKeyManualNote_(note) || hasSeriesKeyAutoResetNote_(note)) return;
    const oldKey = normalizeSeriesAliasKey_(intent.oldKey);
    const plannedKey = plan.values[intent.row - plan.startRow];
    const nextKey = normalizeSeriesAliasKey_(plannedKey ? plannedKey[0] : '');
    if (!oldKey || oldKey === nextKey) return;
    const oldOwner = resolveSeriesRegistryKey_(oldKey);
    if (!oldOwner) {
      intent.keys.forEach(key => retained.add(key));
      return;
    }
    const nextOwner = nextKey ? resolveSeriesRegistryKey_(nextKey) : null;
    if (nextOwner && nextOwner.seriesId !== oldOwner.seriesId) {
      throw new Error('Title edit conflicts with another series; queue retained for review.');
    }
    // Catalog-wide recomputation cannot preserve oldKey -> newKey ownership.
    // Run the existing guarded title-link path before retiring this intent.
    onEditBody_({ range: sheet.getRange(intent.row, CONFIG.COL.TITLE), libraryDeferred: true,
      libraryOldSeriesKeys: [[intent.oldKey]] });
    const linkedKey = normalizeSeriesAliasKey_(sheet.getRange(intent.row, CONFIG.COL.SERIES_KEY_AUTO).getDisplayValue());
    const linkedOwner = linkedKey ? resolveSeriesRegistryKey_(linkedKey) : null;
    if (linkedKey !== nextKey || (nextKey && (!linkedOwner || linkedOwner.seriesId !== oldOwner.seriesId))) {
      throw new Error('Title edit linkage did not preserve its series; queue retained for review.');
    }
  });
  return retained;
}

function getLibraryEditKind_(range) {
  const name = range.getSheet().getName();
  const endRow = range.getRow() + range.getNumRows() - 1;
  const col = range.getColumn();
  const endCol = col + range.getNumColumns() - 1;
  if (endRow < 2) return '';
  const touches = target => col <= target && endCol >= target;
  if (name === CONFIG.SHEETS.MAIN) {
    if (touches(CONFIG.COL.SERIES_KEY_AUTO)) return 'manual';
    if (touches(CONFIG.COL.TITLE)) return 'title';
    if (touches(CONFIG.COL.BOOK_UUID)) return 'uuid';
  }
  if (name === SERIES_REGISTRY_CONFIG_.MASTER_SHEET && col <= SERIES_REGISTRY_CONFIG_.MASTER_HEADERS.length) return 'master';
  if (name === SERIES_REGISTRY_CONFIG_.ALIAS_SHEET && col <= 4) return 'alias';
  return '';
}

function libraryEditByteLength_(text) {
  return encodeURIComponent(text).replace(/%[0-9A-F]{2}/gi, 'x').length;
}

// Each event owns its own property keys. No shared read/modify/write queue
// index can overwrite an edit captured while an import holds ScriptLock.
function writeLibraryEditRecord_(key, record) {
  const properties = PropertiesService.getScriptProperties();
  const json = JSON.stringify(record);
  if (libraryEditByteLength_(json) <= LIBRARY_EDIT_CONFIG_.PROPERTY_BYTES) {
    properties.setProperty(key, json);
    return;
  }
  const parts = [];
  let start = 0;
  while (start < json.length) {
    let end = Math.min(json.length, start + 1800);
    // Do not split a UTF-16 surrogate pair.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    parts.push(json.slice(start, end));
    start = end;
  }
  parts.forEach((part, index) => properties.setProperty(key + '.p' + index, part));
  // The manifest is published last: readers consume only complete records.
  properties.setProperty(key, JSON.stringify({ parts: parts.length }));
}

function captureLibraryEdit_(e, simpleOnly) {
  const range = e.range;
  const sheet = range.getSheet();
  const name = sheet.getName();
  if (name === CONFIG.SHEETS.MAIN && range.getA1Notation() === 'A1') return;
  const single = range.getNumRows() === 1 && range.getNumColumns() === 1;
  const manualEventCurrent = !(single && range.getColumn() === CONFIG.COL.SERIES_KEY_AUTO &&
    ('value' in e || 'oldValue' in e)) ||
    String(range.getValue() || '') === String(e.value || '');
  // Installed processing may finish before the simple trigger arrives. An
  // old clear event must not mark the newly derived X as a fresh manual value.
  // Multi-cell events have no e.value; only the installed capture marks them.
  if ((!simpleOnly || single) && manualEventCurrent) markSeriesKeyManualOnEdit_(e);
  handleFallbackImageManualEdit_(e);
  if (name === CONFIG.SHEETS.MAIN) markSynopsisManualOnEdit_(e);
  // Only the installed edit handler can create a clock trigger.
  if (shouldClearLibrarySearchCacheOnEdit_(name, range)) clearLibrarySearchCache_(simpleOnly);
  if (simpleOnly) return { captured: 0 };
  if (!manualEventCurrent) return { stale: true, captured: 0 };
  const kind = getLibraryEditKind_(range);
  if (!kind) return { captured: 0 };
  const created = Date.now();
  const source = sheet.getParent().getId();
  if (kind === 'master' || kind === 'alias') {
    writeLibraryEditRecord_(LIBRARY_EDIT_CONFIG_.PREFIX + Utilities.getUuid(), {
      source, created, kind, rows: [], attempts: 0
    });
    return { captured: 1 };
  }
  const first = Math.max(2, range.getRow());
  const last = range.getRow() + range.getNumRows() - 1;
  let captured = 0;
  for (let row = first; row <= last; row += LIBRARY_EDIT_CONFIG_.CAPTURE_ROWS) {
    const count = Math.min(LIBRARY_EDIT_CONFIG_.CAPTURE_ROWS, last - row + 1);
    // Capture only the edited rows, never full registry/catalog scans.
    const values = sheet.getRange(row, CONFIG.COL.TITLE, count,
      CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE + 1).getDisplayValues();
    const rows = values.map(values => {
      const uuid = normalizeBookUuid_(values[CONFIG.COL.BOOK_UUID - CONFIG.COL.TITLE]);
      const anchor = { uuid, oldKey: String(values[CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE] || '') };
      // UUID-bearing books need no stale title/ISBN payload. Keep the queue
      // small enough for bulk edits within Script Properties' total quota.
      if (!isValidBookUuid_(uuid)) {
        anchor.title = String(values[0] || '');
        anchor.isbn = String(values[CONFIG.COL.ISBN - CONFIG.COL.TITLE] || '');
      }
      return anchor;
    });
    writeLibraryEditRecord_(LIBRARY_EDIT_CONFIG_.PREFIX + Utilities.getUuid(), {
      source, created, kind, rows, attempts: 0
    });
    captured += count;
  }
  return { captured };
}

function readLibraryEditQueue_() {
  const snapshot = PropertiesService.getScriptProperties().getProperties();
  const records = [];
  Object.keys(snapshot).filter(key => key.startsWith(LIBRARY_EDIT_CONFIG_.PREFIX) &&
    !/\.(?:[pba]\d+|r[\w-]+)$/.test(key)).forEach(key => {
    try {
      let data = JSON.parse(snapshot[key]);
      const keys = [key];
      if (data.parts) {
        let json = '';
        for (let index = 0; index < data.parts; index++) {
          const partKey = key + '.p' + index;
          if (!(partKey in snapshot)) throw new Error('Incomplete library edit record.');
          json += snapshot[partKey];
          keys.push(partKey);
        }
        data = JSON.parse(json);
      }
      if (!Array.isArray(data.rows) || !data.source || !data.kind) throw new Error('Invalid library edit record.');
      const readRowKeys = suffix => data.rows.map((_, index) => {
        const rowKey = key + suffix + index;
        if (snapshot[rowKey]) keys.push(rowKey);
        return snapshot[rowKey] || '';
      });
      const bindings = readRowKeys('.b');
      const allocations = readRowKeys('.a');
      const attempts = Object.keys(snapshot).filter(candidate => candidate.startsWith(key + '.r'));
      keys.push(...attempts);
      data.attempts = attempts.length;
      records.push({ key, keys, data, bindings, allocations });
    } catch (error) { console.error('library edit queue read failed:', key, String(error)); }
  });
  records.sort((a, b) => a.data.created - b.data.created || a.key.localeCompare(b.key));
  return records;
}

function handleInstalledLibraryEdit_(e) {
  const spreadsheet = e.range.getSheet().getParent();
  rememberLibraryEditSource_(spreadsheet);
  const change = captureLibraryEdit_(e);
  // ISBN scans still invalidate the search revision above. Only skip the
  // worker when there is no new record AND nothing older to wake up.
  if (change && !change.captured && !hasPendingNewBookImport_() && !readLibraryEditQueue_().length) {
    return { processed: 0, pending: 0 };
  }
  // Schedule before attempting work so an execution timeout cannot strand the
  // durable queue. Successful work leaves at most this single empty follow-up.
  ensureLibraryEditRetry_();
  return processLibraryEditQueue_(spreadsheet);
}

function ensureLibraryEditRetry_(importDelayMs) {
  const importPending = hasPendingNewBookImport_();
  if (!importPending &&
      !readLibraryEditQueue_().some(record => Number(record.data.attempts || 0) < LIBRARY_EDIT_CONFIG_.MAX_RETRIES)) return false;
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return false;
  try {
    const existing = ScriptApp.getProjectTriggers().some(trigger =>
      trigger.getHandlerFunction() === LIBRARY_EDIT_CONFIG_.RETRY_HANDLER);
    if (existing) return false;
    const delay = importPending && importDelayMs > LIBRARY_EDIT_CONFIG_.RETRY_MS
      ? importDelayMs : LIBRARY_EDIT_CONFIG_.RETRY_MS;
    ScriptApp.newTrigger(LIBRARY_EDIT_CONFIG_.RETRY_HANDLER)
      .timeBased().after(delay).create();
    return true;
  } catch (error) {
    if (!importPending) throw error;
    // A confirmed import can still run now if ScriptLock becomes available.
    // Otherwise its notification checks the actual trigger list before claiming success.
    console.error('new-book import could not schedule a worker:', String(error));
    return false;
  } finally { lock.releaseLock(); }
}

function retryLibraryEdits_(e) {
  // Delete this one-shot trigger before ensuring its successor. Never maintain
  // a permanent every-minute trigger when there is no work to do.
  if (e && e.triggerUid) ScriptApp.getProjectTriggers().filter(trigger =>
    trigger.getHandlerFunction() === LIBRARY_EDIT_CONFIG_.RETRY_HANDLER &&
    String(trigger.getUniqueId()) === String(e.triggerUid)).forEach(trigger => ScriptApp.deleteTrigger(trigger));
  const records = readLibraryEditQueue_();
  const request = readPendingNewBookImport_();
  const importPending = hasPendingNewBookImport_(request);
  if (!importPending && !records.some(record => Number(record.data.attempts || 0) < LIBRARY_EDIT_CONFIG_.MAX_RETRIES)) return { pending: records.length };
  const source = PropertiesService.getScriptProperties().getProperty(LIBRARY_EDIT_CONFIG_.SOURCE_PROPERTY);
  if (!source) throw new Error('Library edit source has not been configured.');
  // Bound triggers can use their parent with the current-document scope.
  // openById would require access to all spreadsheets, even for this parent.
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet || spreadsheet.getId() !== source) {
    throw new Error('Library edit retry does not match the saved bound spreadsheet.');
  }
  // Arm the watchdog before work, including a hard timeout. Only a slow
  // import continuation needs more than the normal one-minute head start.
  ensureLibraryEditRetry_(importPending && newBookImportWatchdogMs_(request));
  try {
    if (importPending) return withLibraryEditSpreadsheet_(spreadsheet, () => processPendingNewBookImport_(spreadsheet));
    return processLibraryEditQueue_(spreadsheet, true);
  }
  catch (error) { console.error('library edit retry deferred:', String(error)); return { pending: readLibraryEditQueue_().length, error: String(error) }; }
}

function libraryEditAnchorKey_(anchor) {
  return isValidBookUuid_(anchor.uuid) ? anchor.uuid : JSON.stringify([anchor.uuid, anchor.title, anchor.isbn, anchor.oldKey]);
}

function readLibraryEditCatalog_(sheet) {
  // Include UUID-bearing rows whose title was just cleared, including the last
  // catalog row. They still need their derived key cleared safely.
  const last = Math.max(getLastDataRow(sheet, CONFIG.COL.TITLE), sheet.getLastRow());
  const values = last >= 2 ? sheet.getRange(2, CONFIG.COL.TITLE, last - 1,
    CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE + 1).getDisplayValues() : [];
  const rows = values.map((values, index) => ({
    row: index + 2, title: values[0], isbn: values[CONFIG.COL.ISBN - CONFIG.COL.TITLE],
    uuid: normalizeBookUuid_(values[CONFIG.COL.BOOK_UUID - CONFIG.COL.TITLE]),
    key: values[CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE]
  }));
  return rows;
}

function readLibraryEditUnitCatalog_(sheet, records, profile) {
  const anchors = records.reduce((n, r) => n + r.data.rows.length, 0);
  if (!anchors) {
    profile.catalog = 'none';
    return [];
  }
  // A proposed allocation is not a binding. Keep title, ISBN and X available
  // for every unresolved capture, even when the same unit has resolved ones.
  if (!records.every(r => r.data.rows.every((anchor, i) =>
    isValidBookUuid_(r.bindings[i]) || isValidBookUuid_(anchor.uuid)))) {
    profile.catalog = 'full';
    return readLibraryEditCatalog_(sheet);
  }
  profile.catalog = 'uuid';
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, CONFIG.COL.BOOK_UUID, last - 1, 1).getDisplayValues()
    .map((row, i) => ({ row: i + 2, uuid: normalizeBookUuid_(row[0]) }));
}

// Only an unconfirmed, absent proposal may follow a new assignment to the
// same uniquely identified book. Never follow a replacement already in V.
function forEachUnwrittenLibraryAllocation_(records, catalog, visit) {
  const present = new Set(catalog.map(row => row.uuid));
  records.forEach(record => record.allocations.forEach((uuid, index) => {
    const anchor = record.data.rows[index];
    if (!uuid || record.bindings[index] || isValidBookUuid_(anchor.uuid) || !anchor.title || present.has(uuid)) return;
    const matches = catalog.filter(row => row.title === anchor.title && row.isbn === anchor.isbn);
    if (matches.length !== 1 || matches[0].uuid !== anchor.uuid) return;
    visit(record, index, matches[0]);
  }));
}

// Imports and maintenance can fill V before a failed edit is retried. Record
// the planned fresh UUID before writing V, never adopt a different UUID that
// was already on the sheet. A crash on either side of setValues is retryable.
function journalLibraryEditUuidRepairs_(sheet, plan, currentUuids, recoveryRecords) {
  if (!plan.created && !plan.repairedInvalid && !plan.repairedDuplicates) return;
  const source = sheet.getParent().getId();
  const records = (recoveryRecords || readLibraryEditQueue_()).filter(record => record.data.source === source);
  if (plan.repairedDuplicates && records.length) {
    // The first row is not necessarily the original after a paste and sort.
    const replaced = new Set();
    plan.changedIndices.forEach(i => {
      const previous = normalizeBookUuid_(currentUuids[i][0]);
      if (isValidBookUuid_(previous) && previous !== plan.values[i][0]) replaced.add(previous);
    });
    if (records.some(record => record.data.rows.some((anchor, i) =>
      [anchor.uuid, record.bindings[i], record.allocations[i]].some(uuid => replaced.has(uuid))))) {
      throw new Error('保留中の本のUUIDが重複しています。V列の重複を確認し、元の本のUUIDを残してから再実行してください。');
    }
  }
  if (!records.some(record => record.allocations.some(Boolean))) return;
  const catalog = readLibraryEditCatalog_(sheet);
  const changed = new Set(plan.changedIndices);
  const properties = PropertiesService.getScriptProperties();
  let journaled = false;
  forEachUnwrittenLibraryAllocation_(records, catalog, (record, index, row) => {
    const offset = row.row - 2;
    if (!changed.has(offset)) return;
    const next = plan.values[offset][0];
    properties.setProperty(record.key + '.a' + index, next);
    // During manual recovery keep the in-memory reconciliation on this
    // identity too. Only a verified edit retry may persist a .b binding.
    if (recoveryRecords) record.bindings[index] = next;
    journaled = true;
  });
  return journaled ? catalog : null;
}

// A title can change several times before V exists. ISBN only identifies a
// candidate to check for completed work. Never bind or write on that basis.
function canRetireLibraryTitleDraft_(sheet, catalog, record, index) {
  const anchor = record.data.rows[index];
  if (record.data.kind !== 'title' || anchor.uuid !== '' || anchor.oldKey !== '' ||
      record.bindings[index] || record.allocations[index] || !String(anchor.title || '').trim()) return false;
  const isbn = anchor.isbn;
  if (typeof isbn !== 'string' || !/^97[89]\d{10}$/.test(isbn) ||
      [...isbn].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10) return false;

  // Count equivalent formatted/ISBN-10 copies as conflicts, but accept only
  // an exact match of the original scanner digits as a candidate.
  const matches = catalog.filter(row => normalizeIsbn13ForImage_(row.isbn) === isbn);
  if (matches.length !== 1) return false;
  const book = matches[0];
  if (book.isbn !== isbn || !book.title.trim() || book.title === anchor.title || !book.key.trim() ||
      !isValidBookUuid_(book.uuid) || catalog.filter(row => row.uuid === book.uuid).length !== 1) return false;
  const col = CONFIG.COL;
  const keyCell = sheet.getRange(book.row, col.SERIES_KEY_AUTO);
  const note = keyCell.getNote();
  if (hasSeriesKeyManualNote_(note) || hasSeriesKeyAutoResetNote_(note)) return false;
  const registry = loadSeriesRegistryLookup_();
  if (!registry || !registry.catalogUsage.complete || registry.catalogUsage.unresolved.length ||
      getSeriesRegistryIntegrityBlockers_(registry).length) return false;
  const owner = resolveSeriesRegistryKey_(book.key, registry);
  if (!owner || owner.matchedBy !== 'EXACT_ALIAS') return false;
  const plan = preflightSeriesKeyAutoRange_(sheet, book.row, 1, { registry });
  if (plan.changed || plan.values[0][0] !== book.key) return false;

  // Recheck the row after registry reads. An unfinished fetch, moved row,
  // manual key or pending reset must retain its queued intent.
  const last = sheet.getLastRow();
  if (last < book.row) return false;
  const identities = sheet.getRange(2, col.ISBN, last - 1, col.BOOK_UUID - col.ISBN + 1).getDisplayValues();
  if (identities.some((row, i) => i + 2 !== book.row &&
      (normalizeIsbn13ForImage_(row[0]) === isbn || normalizeBookUuid_(row[col.BOOK_UUID - col.ISBN]) === book.uuid))) return false;
  const range = sheet.getRange(book.row, 2, 1, col.SERIES_KEY_AUTO - 1);
  const values = range.getDisplayValues();
  const formulas = range.getFormulas();
  return values[0][col.TITLE - 2] === book.title && values[0][col.ISBN - 2] === isbn &&
    normalizeBookUuid_(values[0][col.BOOK_UUID - 2]) === book.uuid &&
    values[0][col.SERIES_KEY_AUTO - 2] === book.key && keyCell.getNote() === note &&
    !formulas[0][col.BOOK_UUID - 2] && !formulas[0][col.SERIES_KEY_AUTO - 2] &&
    !buildLibraryInputFinishPlan_(values, formulas).incompleteRows.length;
}

function resolveLibraryEditAnchor_(sheet, catalog, record, index, resolved) {
  const anchor = record.data.rows[index];
  if (!anchor.uuid && !anchor.title && !anchor.isbn && !anchor.oldKey) return null;
  const identity = libraryEditAnchorKey_(anchor);
  // .a is a proposed UUID, .b (including every legacy .b) is definitive.
  // Check for a persisted proposal first, even if the row moved or changed.
  const established = record.bindings[index] || (isValidBookUuid_(anchor.uuid) ? anchor.uuid : '');
  // An earlier unit in this batch may have filled V for the same book.
  const allocationKey = record.key + '.a' + index;
  const allocation = record.allocations[index] &&
    (PropertiesService.getScriptProperties().getProperty(allocationKey) || record.allocations[index]);
  let uuid = established || allocation;
  if (!uuid && resolved.has(identity)) uuid = resolved.get(identity).uuid;
  let matches = uuid ? catalog.filter(row => row.uuid === uuid) : [];
  if (!matches.length && !established) {
    // An import may assign a UUID or derive X after capture. Adopt that UUID
    // only when the captured title and ISBN still identify exactly one book.
    // Established UUIDs/bindings never fall back to text or obsolete row numbers.
    matches = catalog.filter(row => row.title === anchor.title && row.isbn === anchor.isbn);
    if (!matches.length && !uuid && canRetireLibraryTitleDraft_(sheet, catalog, record, index)) return null;
    if (matches.length === 1 && anchor.title) {
      const target = matches[0];
      const previousUuid = target.uuid;
      if (allocation && previousUuid !== anchor.uuid) throw new Error('Library edit UUID is missing or ambiguous; edit retained.');
      uuid = previousUuid;
      if (!isValidBookUuid_(previousUuid)) {
        // Never transplant a missing proposal onto a text match. Start a
        // fresh allocation, journal it first, then confirm only after flush.
        const used = new Set(catalog.map(row => row.uuid));
        if (allocation) used.add(allocation);
        uuid = createUniqueBookUuid_(used);
        const properties = PropertiesService.getScriptProperties();
        // A previous X edit with a different old key can belong to a separate
        // retry unit. Journal its unfinished proposal before this V write too.
        const siblings = readLibraryEditQueue_().filter(other =>
          other.data.source === record.data.source && other.key !== record.key);
        forEachUnwrittenLibraryAllocation_(siblings, catalog, (other, i, row) => {
          if (row.row === target.row) properties.setProperty(other.key + '.a' + i, uuid);
        });
        properties.setProperty(allocationKey, uuid);
        if (!record.keys.includes(allocationKey)) record.keys.push(allocationKey);
        SpreadsheetApp.flush();
      }
      const latest = sheet.getRange(target.row, CONFIG.COL.TITLE, 1,
        CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE + 1).getDisplayValues()[0];
      if (String(latest[0] || '') !== anchor.title ||
          String(latest[CONFIG.COL.ISBN - CONFIG.COL.TITLE] || '') !== anchor.isbn ||
          normalizeBookUuid_(latest[CONFIG.COL.BOOK_UUID - CONFIG.COL.TITLE]) !== previousUuid ||
          String(latest[CONFIG.COL.SERIES_KEY_AUTO - CONFIG.COL.TITLE] || '') !== target.key) {
        throw new Error('Library edit identity changed before UUID allocation.');
      }
      if (previousUuid !== uuid) {
        const cell = sheet.getRange(target.row, CONFIG.COL.BOOK_UUID);
        cell.setValue(uuid);
        SpreadsheetApp.flush();
        if (normalizeBookUuid_(cell.getValue()) !== uuid) throw new Error('Library edit UUID write was not confirmed.');
      }
      target.uuid = uuid;
    }
  }
  if (matches.length !== 1) throw new Error('Library edit UUID is missing or ambiguous; edit retained.');
  const target = matches[0];
  if (!isValidBookUuid_(target.uuid)) throw new Error('Library edit has no stable book identity; edit retained.');
  if (catalog.filter(row => row.uuid === target.uuid).length !== 1) {
    throw new Error('Library edit UUID is missing or ambiguous; edit retained.');
  }
  if (!isValidBookUuid_(anchor.uuid)) {
    const bindingKey = record.key + '.b' + index;
    PropertiesService.getScriptProperties().setProperty(bindingKey, target.uuid);
    if (!record.keys.includes(bindingKey)) record.keys.push(bindingKey);
  }
  resolved.set(identity, target);
  return target;
}

function bumpLibraryEditAttempts_(records) {
  // Unique attempt keys keep captured records immutable, including multipart
  // manifests. A busy retry cannot race a shared retry counter or lose intent.
  records.forEach(record => {
    const key = record.key + '.r' + Utilities.getUuid();
    PropertiesService.getScriptProperties().setProperty(key, '1');
    record.keys.push(key);
  });
}

function groupLibraryEditRecords_(records) {
  const groups = [];
  records.forEach(record => {
    const identities = new Set(record.data.rows.map((anchor, index) =>
      record.bindings[index] || libraryEditAnchorKey_(anchor)));
    if (!identities.size) identities.add('registry');
    const overlaps = groups.filter(group => [...identities].some(key => group.identities.has(key)));
    const group = { records: [record], identities };
    overlaps.forEach(previous => {
      group.records.push(...previous.records);
      previous.identities.forEach(key => identities.add(key));
      groups.splice(groups.indexOf(previous), 1);
    });
    group.records.sort((a, b) => a.data.created - b.data.created || a.key.localeCompare(b.key));
    groups.push(group);
  });
  return groups.map(group => group.records);
}

function expandLibraryEditRecords_(records) {
  const properties = PropertiesService.getScriptProperties();
  const selectedKeys = new Set();
  records.forEach(record => {
    if (record.data.rows.length <= 1) { selectedKeys.add(record.key); return; }
    // Keep bulk captures compact, but publish independent row intents before
    // consuming their parent. A crash can leave duplicates, never lost rows.
    record.data.rows.forEach((anchor, index) => {
      const key = record.key + '.s' + index;
      if (!properties.getProperty(key)) {
        if (record.bindings[index]) properties.setProperty(key + '.b0', record.bindings[index]);
        if (record.allocations[index]) properties.setProperty(key + '.a0', record.allocations[index]);
        for (let attempt = 0; attempt < record.data.attempts; attempt++) {
          properties.setProperty(key + '.rprevious' + attempt, '1');
        }
        writeLibraryEditRecord_(key, Object.assign({}, record.data, { rows: [anchor] }));
      }
      selectedKeys.add(key);
    });
    record.keys.forEach(key => properties.deleteProperty(key));
  });
  return readLibraryEditQueue_().filter(record => selectedKeys.has(record.key));
}

function processLibraryEditQueue_(spreadsheet, retryOnly) {
  const started = Date.now();
  // A confirmed new-book request gets the next free lock instead of starving
  // behind the edit backlog. Capture/scheduling still preserve every edit.
  if (hasPendingNewBookImport_()) {
    return { busy: true, pending: readLibraryEditQueue_().length, importPending: true };
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LIBRARY_EDIT_CONFIG_.LOCK_WAIT_MS)) {
    const pending = readLibraryEditQueue_().filter(record => record.data.source === spreadsheet.getId());
    console.log(JSON.stringify({ operation: 'libraryEdit', busy: true, processed: 0, pending: pending.length, ms: Date.now() - started }));
    return { busy: true, pending: pending.length };
  }
  let selected = [];
  let processed = 0;
  try {
    return withLibraryEditSpreadsheet_(spreadsheet, () => {
      const source = spreadsheet.getId();
      const captured = readLibraryEditQueue_().filter(record => record.data.source === source);
      const activeIdentities = new Set(captured.filter(record =>
        Number(record.data.attempts || 0) < LIBRARY_EDIT_CONFIG_.MAX_RETRIES)
        .flatMap(record => record.data.rows.map((anchor, index) =>
          record.bindings[index] || libraryEditAnchorKey_(anchor))));
      const queue = captured.filter(record => Number(record.data.attempts || 0) < LIBRARY_EDIT_CONFIG_.MAX_RETRIES ||
        (!retryOnly && record.data.rows.some((anchor, index) =>
          activeIdentities.has(record.bindings[index] || libraryEditAnchorKey_(anchor)))));
      let count = 0;
      for (const record of queue) {
        const rows = Math.max(1, record.data.rows.length);
        if (selected.length && count + rows > LIBRARY_EDIT_CONFIG_.BATCH_ROWS) break;
        selected.push(record);
        count += rows;
      }
      if (!selected.length) return { processed: 0, pending: queue.length };
      const units = groupLibraryEditRecords_(expandLibraryEditRecords_(selected));
      let firstError = null;
      let unitsRun = 0;
      for (const unit of units) {
        // Finish the current unit, then yield the lock before another expensive
        // full-registry scan can consume GAS's execution limit.
        if (unitsRun && Date.now() - started >= LIBRARY_EDIT_CONFIG_.RUN_BUDGET_MS) break;
        unitsRun++;
        selected = unit;
        const unitStart = Date.now();
        const profile = { operation: 'libraryEditUnit', kinds: selected.map(r => r.data.kind),
          retry: !!retryOnly, ok: false, editStages: {} };
        let checkpoint = unitStart;
        function mark(name) {
          const now = Date.now();
          profile[name] = now - checkpoint;
          checkpoint = now;
        }
        try {
          // Checkpoint a scheduled attempt before heavy work. GAS termination at
          // its execution limit does not run catch/finally, so retries must still
          // have a durable bound when a service call never returns.
          if (retryOnly) bumpLibraryEditAttempts_(selected);
          const sheet = getSheet(CONFIG.SHEETS.MAIN);
          mark('prepareMs');
          const catalog = readLibraryEditUnitCatalog_(sheet, selected, profile);
          mark('catalogMs');
          const resolved = new Map();
          const work = new Map();
          // Resolve every identity before derived writes. Coalesce repeated edits
          // by UUID, retaining the earliest title event's pre-edit X identity.
          selected.forEach(record => record.data.rows.forEach((anchor, index) => {
            const current = resolveLibraryEditAnchor_(sheet, catalog, record, index, resolved);
            if (!current) return;
            let item = work.get(current.uuid);
            if (!item) { item = { uuid: current.uuid, row: current.row, kind: 'uuid', oldKey: null }; work.set(current.uuid, item); }
            if (record.data.kind === 'manual') item.kind = 'manual';
            if (record.data.kind === 'title') {
              if (item.kind !== 'manual') item.kind = 'title';
              if (item.oldKey === null) item.oldKey = anchor.oldKey;
            }
          }));
          // Current notes outrank queued event intent, including a manual edit that
          // arrived after this snapshot. Never replay an old cell value or note.
          const items = [...work.values()].sort((a, b) => a.row - b.row);
          items.forEach(item => {
            const note = sheet.getRange(item.row, CONFIG.COL.SERIES_KEY_AUTO).getNote();
            if (hasSeriesKeyManualNote_(note) || hasSeriesKeyAutoResetNote_(note)) item.kind = 'manual';
          });
          const groups = [];
          items.forEach(item => {
            const group = groups[groups.length - 1];
            if (group && group.kind === item.kind && group.items[group.items.length - 1].row + 1 === item.row) group.items.push(item);
            else groups.push({ kind: item.kind, items: [item] });
          });
          mark('resolveMs');
          const exactKeys = new Set();
          groups.forEach(group => {
            group.items.forEach(item => {
              if (normalizeBookUuid_(sheet.getRange(item.row, CONFIG.COL.BOOK_UUID).getValue()) !== item.uuid) {
                throw new Error('Library edit row moved during synchronization; edit retained.');
              }
            });
            const column = group.kind === 'manual' ? CONFIG.COL.SERIES_KEY_AUTO :
              group.kind === 'title' ? CONFIG.COL.TITLE : CONFIG.COL.BOOK_UUID;
            onEditBody_({ range: sheet.getRange(group.items[0].row, column, group.items.length, 1),
              libraryDeferred: true, libraryStageTimes: profile.editStages, libraryExactKeys: exactKeys,
              libraryExpectedUuids: group.items.map(item => [item.uuid]),
              libraryOldSeriesKeys: group.items.map(item => [item.oldKey || '']) });
          });
          const master = selected.some(record => record.data.kind === 'master');
          const alias = selected.some(record => record.data.kind === 'alias');
          if (master || alias) {
            const edited = getSheet(master ? SERIES_REGISTRY_CONFIG_.MASTER_SHEET : SERIES_REGISTRY_CONFIG_.ALIAS_SHEET);
            onEditBody_({ range: edited.getRange(2, 1), libraryDeferred: true,
              libraryStageTimes: profile.editStages, libraryExactKeys: exactKeys });
          }
          mark('editMs');
          if (items.length && (exactKeys.size || isSeriesRegistryV2Active_())) {
            refreshSeriesRegistryUsageCountsFromCatalog_(sheet, { deferredEdit: true, exactKeys });
          }
          mark('usageMs');
          SpreadsheetApp.flush();
          mark('flushMs');
          clearLibrarySearchCache_();
          mark('cacheMs');
          // Delete exactly the successful snapshot, preserving independently added
          // event keys even when they concern the same UUID.
          const properties = PropertiesService.getScriptProperties();
          selected.forEach(record => record.keys.forEach(key => properties.deleteProperty(key)));
          processed += selected.length;
          mark('ackMs');
          profile.ok = true;
        } catch (error) {
          if (!retryOnly) bumpLibraryEditAttempts_(selected);
          firstError = firstError || error;
          console.error('library edit retained:', selected.map(record => record.key).join(','), String(error));
        } finally {
          profile.ms = Date.now() - unitStart;
          console.log(JSON.stringify(profile));
        }
      }
      if (firstError && !processed) throw firstError;
      return { processed, pending: readLibraryEditQueue_().length };
    });
  } catch (error) {
    clearLibrarySearchCache_();
    throw error;
  } finally {
    lock.releaseLock();
    console.log(JSON.stringify({ operation: 'libraryEdit', processed, pending: readLibraryEditQueue_().length, ms: Date.now() - started }));
  }
}
