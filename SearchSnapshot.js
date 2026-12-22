/** @OnlyCurrentDoc */

// A compressed copy of the PWA index only. The commit record (including the
// digest) is private to the script. A cell edit cannot publish a new payload.
const SEARCH_SNAPSHOT_ = Object.freeze({
  TAB: '検索データ保存',
  TAG: 'shumi-library-search-v1',
  BINDING: 'library.search.binding.v1',
  COMMIT: 'library.search.commit.v1',
  REPAIR: 'library.search.repair.v1',
  RETRY_REVISION: 'library.search.retryRevision.v1',
  HOURLY: 'library.search.hourly.v1',
  PENDING: 'library.search.pending.v1',
  QUIET_MS: 5 * 60 * 1000,
  CHUNK: 40000,
  LIMIT: 128
});

function invalidateSearchRevision_() {
  const cfg = SEARCH_SNAPSHOT_;
  // A temporary service outage may prevent even a deletion. Also leave a
  // retry signal in the independent cache, outside the two dataset keys.
  try { getLibraryCache_().put(cfg.RETRY_REVISION, '1', CACHE_CONFIG.TTL_SECONDS); }
  catch (error) { console.error('Revision retry signal failed', error); }
  // A second, document-scoped store survives cache eviction even when the
  // script property store cannot accept writes or deletions.
  try { PropertiesService.getDocumentProperties().setProperty(cfg.RETRY_REVISION, Utilities.getUuid()); }
  catch (error) { console.error('Document revision checkpoint failed', error); }
  for (const key of [CACHE_CONFIG.DATASET_REVISION_PROPERTY, cfg.COMMIT]) {
    try { PropertiesService.getScriptProperties().deleteProperty(key); }
    catch (error) { console.error('Revision invalidation failed', error); }
  }
}

function searchSnapshotDigest_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}

function currentSearchCommit_(props, revision) {
  if (!revision || revision === '0' || revision === 'unavailable') return null;
  const raw = props.getProperty(SEARCH_SNAPSHOT_.COMMIT);
  if (!raw) return null;
  let meta;
  try { meta = JSON.parse(raw); } catch (_) { return null; }
  return meta && meta.tag === SEARCH_SNAPSHOT_.TAG && meta.revision === revision &&
    meta.version === LOCAL_LIBRARY_INDEX_VERSION_ && meta.dataset === CACHE_CONFIG.LIBRARY_DATASET_KEY &&
    Number.isInteger(meta.parts) && meta.parts > 0 && meta.parts <= SEARCH_SNAPSHOT_.LIMIT &&
    Number.isInteger(meta.count) && meta.count > 0 && meta.sha ? meta : null;
}

function searchSnapshotTab_(ss, binding) {
  const tab = ss && ss.getId() === binding.source && ss.getSheetByName(SEARCH_SNAPSHOT_.TAB);
  if (!tab || tab.getSheetId() !== binding.tabId) throw new Error('検索データの保存先が一致しません。');
  return tab;
}

function searchSnapshotHeader_(meta) {
  // Spreadsheet identifiers stay with the private commit record.
  const { source, tabId, ...header } = meta;
  return JSON.stringify(header);
}

function decodeSearchSnapshot_(tab, meta, expectedJson) {
  const rows = tab.getRange(1, 1, meta.parts + 2, 1).getValues();
  if (rows[0][0] !== SEARCH_SNAPSHOT_.TAG || rows[1][0] !== searchSnapshotHeader_(meta)) {
    throw new Error('Search snapshot header mismatch');
  }
  const encoded = rows.slice(2).map(([cell]) => {
    if (typeof cell !== 'string' || !cell.startsWith('z:')) throw new Error('Missing snapshot part');
    return cell.slice(2);
  }).join('');
  if (searchSnapshotDigest_(encoded) !== meta.sha) throw new Error('Search snapshot checksum mismatch');
  const blob = Utilities.newBlob(Utilities.base64Decode(encoded), 'application/gzip', 'index.json.gz');
  const json = Utilities.ungzip(blob).getDataAsString('UTF-8');
  if (expectedJson && json !== expectedJson) throw new Error('Search snapshot readback mismatch');
  const data = JSON.parse(json);
  if (data.version !== meta.version || data.revision !== meta.revision ||
      !Array.isArray(data.records) || data.records.length !== meta.count ||
      !Array.isArray(data.columns) || !data.columns.length ||
      !data.records.every(row => Array.isArray(row) && row.length === data.columns.length) ||
      !data.metadata || !data.metadata.suggest || !data.metadata.advancedOptions ||
      !data.metadata.quickBrowseCounts || 'userPreferences' in data.metadata) {
    throw new Error('Invalid search snapshot');
  }
  return data;
}

// Public requests never write the sheet, change the commit or create triggers.
// An unreadable, previously committed copy can ask the clock worker to repair it.
function readSearchSnapshot_(revision, perf) {
  const start = Date.now();
  let meta;
  try {
    meta = currentSearchCommit_(PropertiesService.getScriptProperties(), revision);
    if (!meta) return null;
    const tab = searchSnapshotTab_(SpreadsheetApp.getActiveSpreadsheet(), meta);
    const data = decodeSearchSnapshot_(tab, meta);
    if (getLibraryDatasetRevision_() !== revision) return null;
    if (perf) perf.cacheStatus = 'hit-snapshot';
    return data;
  } catch (_) {
    if (meta) {
      try { getLibraryCache_().put(SEARCH_SNAPSHOT_.REPAIR, meta.sha, CACHE_CONFIG.TTL_SECONDS); }
      catch (_) { /* The existing dataset path is still available. */ }
    }
    if (perf) perf.snapshotReadFailed = true;
    return null;
  } finally {
    addWebAppPerfDuration_(perf, 'snapshotReadMs', start);
  }
}

function setupSearchSnapshot_() {
  SpreadsheetApp.getUi();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(500)) throw new Error('検索データを保存中です。');
  try {
    const cfg = SEARCH_SNAPSHOT_;
    const props = PropertiesService.getScriptProperties();
    const previous = JSON.parse(props.getProperty(cfg.BINDING) || 'null');
    const tab = ss.getSheetByName(cfg.TAB);
    if (!tab || tab.getRange('A1').getValue() !== cfg.TAG ||
        tab.getMaxRows() < cfg.LIMIT + 2) throw new Error('検索データの専用シートを確認してください。');
    const binding = { source: ss.getId(), tabId: tab.getSheetId(), since: Date.now() };
    if (previous) searchSnapshotTab_(ss, previous);
    rememberLibraryEditSource_(ss);
    if (!previous) props.setProperty(cfg.BINDING, JSON.stringify(binding));
    const triggers = ScriptApp.getProjectTriggers();
    if (!triggers.some(t => t.getHandlerFunction() === 'searchStructureChanged_' &&
        t.getTriggerSourceId() === ss.getId())) {
      ScriptApp.newTrigger('searchStructureChanged_').forSpreadsheet(ss).onChange().create();
    }
    // Trigger objects do not expose the interval. Record the ID we installed
    // with everyHours(1), replacing only this worker's older clock triggers.
    const checks = triggers.filter(t => isSnapshotClock_(t, 'checkSearchSnapshot_'));
    const hourlyId = props.getProperty(cfg.HOURLY);
    const hourly = checks.find(t => String(t.getUniqueId()) === hourlyId);
    if (!hourly) {
      const created = ScriptApp.newTrigger('checkSearchSnapshot_').timeBased().everyHours(1).create();
      props.setProperty(cfg.HOURLY, String(created.getUniqueId()));
    }
    // Release the old slot before creating the one-shot. Even if that fails,
    // the hourly worker is already active and setup can retry a missing save.
    checks.filter(t => t !== hourly).forEach(t => ScriptApp.deleteTrigger(t));
    if (!previous || !hourly || !currentSearchCommit_(props, getLibraryDatasetRevision_())) {
      scheduleSearchRemainder_(cfg.QUIET_MS);
    }
    console.log(JSON.stringify({ operation: 'setupSearchSnapshot', everyHours: 1, replaced: checks.length - (hourly ? 1 : 0) }));
    ss.toast('自動保存を設定しました。最終更新から5分後に保存を試み、1時間ごとに保存漏れを確認します。', '図書館', 10);
  } finally { lock.releaseLock(); }
}

// Inserting/deleting rows and manual sorts need not fire onEdit. Do not
// invalidate twice for ordinary cell edits or respond to script writes.
function searchStructureChanged_(e) {
  if (!e || !e.triggerUid || !e.source || !e.changeType || e.changeType === 'EDIT') return;
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(LIBRARY_EDIT_CONFIG_.SOURCE_PROPERTY) === e.source.getId()) clearLibrarySearchCache_();
}

function isSnapshotClock_(trigger, handler) {
  return trigger.getHandlerFunction() === handler && trigger.getEventType() === ScriptApp.EventType.CLOCK;
}

function pendingSearchSnapshot_(props) {
  const raw = props.getProperty(SEARCH_SNAPSHOT_.PENDING);
  if (!raw) return null;
  let pending;
  try { pending = JSON.parse(raw); }
  catch (_) { return null; }
  return pending && pending.id && Number.isFinite(pending.due) &&
    pending.due <= Date.now() + SEARCH_SNAPSHOT_.QUIET_MS ? pending : null;
}

// Fast path for bursts of ISBN scans. The revision already tracks the last
// change. Only the first edit needs to inspect or create a timer.
function requestSearchSnapshot_() {
  const cfg = SEARCH_SNAPSHOT_;
  const props = PropertiesService.getScriptProperties();
  const pending = pendingSearchSnapshot_(props);
  if (pending && pending.due > Date.now()) return;
  if (!props.getProperty(cfg.BINDING)) return;
  // Keep UserLock available for the edit/import watchdog. A concurrent
  // snapshot rechecks the revision after releasing its document lock.
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(250)) return;
  try { scheduleSearchRemainder_(cfg.QUIET_MS); }
  finally { lock.releaseLock(); }
}

// All callers hold DocumentLock. Never take ScriptLock for clock maintenance.
// The hourly check can recover even if a timer or its receipt disappears.
function scheduleSearchRemainder_(ms) {
  const cfg = SEARCH_SNAPSHOT_;
  const props = PropertiesService.getScriptProperties();
  const pending = pendingSearchSnapshot_(props);
  const timers = ScriptApp.getProjectTriggers().filter(t => isSnapshotClock_(t, 'resumeSearchSnapshot_'));
  // Allow a delayed clock to fire, but never trust an abandoned receipt forever.
  if (pending && pending.due + cfg.QUIET_MS > Date.now() &&
      timers.some(t => String(t.getUniqueId()) === pending.id)) return;
  const timer = ScriptApp.newTrigger('resumeSearchSnapshot_').timeBased().after(ms).create();
  props.setProperty(cfg.PENDING, JSON.stringify({ id: String(timer.getUniqueId()), due: Date.now() + ms }));
  timers.forEach(t => ScriptApp.deleteTrigger(t));
}

function resumeSearchSnapshot_(e) {
  if (!e || !e.triggerUid) return;
  const id = String(e.triggerUid);
  const lock = LockService.getDocumentLock();
  if (lock && lock.tryLock(1500)) {
    try {
      const props = PropertiesService.getScriptProperties();
      const pending = pendingSearchSnapshot_(props);
      if (pending && pending.id === id) props.deleteProperty(SEARCH_SNAPSHOT_.PENDING);
      ScriptApp.getProjectTriggers().filter(t => isSnapshotClock_(t, 'resumeSearchSnapshot_') &&
        String(t.getUniqueId()) === id).forEach(t => ScriptApp.deleteTrigger(t));
    } catch (error) {
      console.error('Search snapshot timer cleanup failed', String(error));
    } finally { lock.releaseLock(); }
  }
  return checkSearchSnapshot_();
}

function searchSnapshotMode_(ss) {
  return ss.getSheetByName(CONFIG.SHEETS.MAIN).getRange('A1').getDisplayValue();
}

// Probe without waiting. Only DocumentLock is held across sheet reads,
// compression, writes and verification.
function searchSnapshotIdle_(ss, revision) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1)) return false;
  lock.releaseLock();
  return !readPendingNewBookImport_() && !readLibraryEditQueue_().length &&
    searchSnapshotMode_(ss) === '機能選択' &&
    getLibraryDatasetRevision_() === revision;
}

function checkSearchSnapshot_() {
  const cfg = SEARCH_SNAPSHOT_;
  const props = PropertiesService.getScriptProperties();
  const doc = PropertiesService.getDocumentProperties();
  const checkpoint = doc && doc.getProperty(cfg.RETRY_REVISION);
  let revision = getLibraryDatasetRevision_();
  const retryRevision = checkpoint || revision === '0' || getLibraryCache_().get(cfg.RETRY_REVISION);
  if (!retryRevision && (!revision || revision === 'unavailable')) return;
  const current = currentSearchCommit_(props, revision);
  if (!retryRevision && current && getLibraryCache_().get(cfg.REPAIR) !== current.sha) return;
  const lock = LockService.getDocumentLock();
  if (!lock || !lock.tryLock(1)) return;
  let watching = false;
  try {
    const binding = JSON.parse(props.getProperty(cfg.BINDING) || 'null');
    if (!binding || binding.source !== props.getProperty(LIBRARY_EDIT_CONFIG_.SOURCE_PROPERTY)) return;
    if (retryRevision) {
      revision = bumpLibraryDatasetRevision_();
      if (revision === 'unavailable') return;
      if (checkpoint && doc.getProperty(cfg.RETRY_REVISION) === checkpoint) doc.deleteProperty(cfg.RETRY_REVISION);
      getLibraryCache_().remove(cfg.RETRY_REVISION);
    }
    // Revision is already a timestamp-UUID pair changed by every invalidation,
    // including edits that do not create a sync queue entry. Never clear it here.
    const editedAt = Number(revision.split('-')[0]) || 0;
    const wait = Math.max(binding.since, editedAt) + cfg.QUIET_MS - Date.now();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (!ss || ss.getId() !== binding.source) return;
    watching = true;
    if (wait > 0) {
      // The exit and filter commands invalidate before restoring A1. Keep
      // their final save even if the old timer fires during that transition.
      if (searchSnapshotMode_(ss) !== 'ISBN入力モード') scheduleSearchRemainder_(wait);
      return;
    }
    const tab = searchSnapshotTab_(ss, binding);
    if (!searchSnapshotIdle_(ss, revision)) return;
    return withLibraryEditSpreadsheet_(ss, () => saveSearchSnapshot_(ss, tab, revision, props));
  } finally {
    lock.releaseLock();
    // An edit can invalidate the build while this worker owns DocumentLock.
    if (watching && getLibraryDatasetRevision_() !== revision) requestSearchSnapshot_();
  }
}

function saveSearchSnapshot_(ss, tab, revision, props) {
  const cfg = SEARCH_SNAPSHOT_;
  const started = Date.now();
  const dataset = stampDatasetRevision_(buildLibraryDataset_(), revision);
  if (!isLibraryDatasetValid_(dataset)) throw new Error('Invalid snapshot source');
  const json = JSON.stringify(buildLocalLibraryIndexPayload_(dataset));
  const archive = Utilities.gzip(Utilities.newBlob(json, 'application/json', 'index.json')).getBytes();
  const encoded = Utilities.base64Encode(archive);
  const parts = Math.ceil(encoded.length / cfg.CHUNK);
  if (!parts || parts > cfg.LIMIT) throw new Error('Search snapshot capacity exceeded');
  const meta = {
    tag: cfg.TAG, source: ss.getId(), tabId: tab.getSheetId(), version: LOCAL_LIBRARY_INDEX_VERSION_,
    dataset: CACHE_CONFIG.LIBRARY_DATASET_KEY, revision, count: dataset.rows.length,
    started, parts, bytes: archive.length, sha: searchSnapshotDigest_(encoded)
  };
  const rows = [[searchSnapshotHeader_(meta)]];
  for (let i = 0; i < cfg.LIMIT; i++) {
    rows.push([i < parts ? 'z:' + encoded.slice(i * cfg.CHUNK, (i + 1) * cfg.CHUNK) : '']);
  }
  if (!searchSnapshotIdle_(ss, revision)) return;
  if (tab.getRange('A1').getValue() !== cfg.TAG) {
    throw new Error('検索データの専用シートを確認してください。');
  }
  // Only this reserved range may be overwritten. An interrupted save is
  // invisible to readers until its exact content has passed readback.
  tab.getRange(2, 1, rows.length, 1).setValues(rows);
  SpreadsheetApp.flush();
  decodeSearchSnapshot_(tab, meta, json);
  if (!searchSnapshotIdle_(ss, revision)) return;
  // Do not publish across the start of an import. Yield if busy, otherwise
  // protect only the revision check and pointer swap, never Spreadsheet I/O.
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1)) return;
  try {
    if (getLibraryDatasetRevision_() !== revision) return;
    props.setProperty(cfg.COMMIT, JSON.stringify(meta));
  } finally { lock.releaseLock(); }
  if (getLibraryDatasetRevision_() !== revision) {
    props.deleteProperty(cfg.COMMIT);
    return;
  }
  getLibraryCache_().remove(cfg.REPAIR);
  console.log(JSON.stringify({ operation: 'searchSnapshot', count: meta.count, parts, ms: Date.now() - started }));
  return { count: meta.count, parts };
}
