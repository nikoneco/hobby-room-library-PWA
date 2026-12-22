// ＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝
// Webアプリ（APIサイド）メインロジック
// ※定数・ユーティリティはすべて config.gs で一元管理
// ＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝＝

const WEB_APP_API_REGISTRY_ = Object.freeze({
  webEntry: [
    { name: 'doGet', role: 'WebアプリHTML入口' }
  ],
  currentWebApp: [
    { name: 'getInitialSearchData', calledBy: 'script.js.html: fetchInitialSearchData', role: '初期表示データ一括取得' },
    { name: 'searchBooksSimple', calledBy: 'script.js.html: search/rerunSearchWithParams_', role: '通常検索・本棚全件表示' },
    { name: 'searchBooksAdvanced', calledBy: 'script.js.html: search/rerunSearchWithParams_', role: '詳細検索' },
    { name: 'countPreviewMatchesAuthoritative', calledBy: 'script.js.html: syncSearchStatusPreviewFromForm_', role: '詳細検索プレビュー件数のサーバー補正' },
    { name: 'getRandomBooks', calledBy: 'script.js.html: showRandomBooks', role: 'ランダム表示' },
    { name: 'getLibraryDatasetRevisionForPwa_', calledBy: 'JSONP API: libraryRevision', role: 'PWAローカル索引の更新判定' },
    { name: 'getLocalLibraryIndexForPwa_', calledBy: 'JSONP API: localIndex', role: 'PWAローカル検索用の軽量索引取得' },
    { name: 'getBookshelfBooks', calledBy: 'script.js.html: showAllBookshelf', role: 'PWA本棚一覧用の軽量全件取得' },
    { name: 'getBookshelfBooksChunk', calledBy: 'JSONP API: shelfChunk', role: 'PWA本棚一覧用の軽量分割取得' },
    { name: 'getBookDetailByRowIndex', calledBy: 'script.js.html: showPopup', role: 'PWA本棚一覧から開いた本の詳細取得' },
    { name: 'getBookDetailsByRowIndexes', calledBy: 'script.js.html: detail prefetch', role: 'PWA本棚詳細の少量先読み' },
    { name: 'getBookDetailById', calledBy: 'script.modal.js.html: showPopup', role: '不変UUIDによるPWA本詳細取得' },
    { name: 'getBookDetailsByIds', calledBy: 'script.modal.js.html: detail prefetch', role: '不変UUIDによるPWA本詳細の少量先読み' },
    { name: 'getSeriesInventoryStatus', calledBy: 'script.shelf.js.html: showSeriesInventoryStatus', role: 'シリーズ所蔵巻の途中抜け・重複候補確認' },
    { name: 'getBooksBySeriesKey', calledBy: 'script.js.html: loadSeriesPanel', role: 'シリーズ一覧表示' },
  ],
  compatibility: [
    { name: 'searchBooks', role: '旧来互換のタイトル/作者検索' },
    { name: 'getSuggestData', role: '旧分割取得互換。現行はgetInitialSearchDataへ統合' },
    { name: 'getAdvancedSearchOptions', role: '旧分割取得互換。現行はgetInitialSearchDataへ統合' },
    { name: 'getPreviewIndex', role: '旧分割取得互換。現行はgetInitialSearchDataへ統合' },
    { name: 'getAllBooks', role: '旧全件取得互換。現行の本棚全件表示はsearchBooksSimple空検索' }
  ],
  manualDebug: [
    { name: 'debugWebAppApiRegistry_', role: 'この台帳をApps Scriptログへ出す' },
    { name: 'debugSeriesMap_', role: 'シリーズ巻数マップ診断' },
    { name: 'debugOwnedMaxVolume_', role: '所持最大巻数診断' },
    { name: 'debugSeriesCandidateList_', role: 'シリーズ候補診断' },
    { name: 'debugSeriesCandidateLinks_', role: 'シリーズ検索リンク診断' },
    { name: 'debugFirstBookLinks_', role: '先頭本のリンク診断' }
  ]
});

const WEBAPP_API_LIMITS_ = Object.freeze({
  RANDOM_MAX_COUNT: 50,
  SHELF_CHUNK_DEFAULT_LIMIT: 300,
  SHELF_CHUNK_MAX_LIMIT: 500,
  BOOK_DETAIL_BATCH_MAX: 12
});

function normalizeWebAppApiInteger_(value, options) {
  const opt = options || {};
  const fallback = Number.isFinite(Number(opt.fallback)) ? Math.floor(Number(opt.fallback)) : 0;
  const min = Number.isFinite(Number(opt.min)) ? Math.floor(Number(opt.min)) : 0;
  const max = Number.isFinite(Number(opt.max)) ? Math.floor(Number(opt.max)) : null;
  let parsed = Math.floor(Number(value));

  if (!Number.isFinite(parsed)) parsed = fallback;
  parsed = Math.max(min, parsed);
  if (max !== null) parsed = Math.min(parsed, max);
  return parsed;
}

/**
 * 目録シートから I列(タイトル)〜AB列(WEB_IMAGE_SOURCE) をまとめて取得する共通関数
 * タイトル空行は除外する
 * @param {Object=} perf
 * @returns {string[][]} 2次元配列（ヘッダ除くデータ部）
 */
function loadMainBookData_(perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (mark) mark('catalogOpenMs');
  const sheet = ss.getSheetByName(CONFIG.SHEETS.MAIN);
  if (mark) mark('catalogSheetMs');
  if (!sheet) {
    console.error(`シート「${CONFIG.SHEETS.MAIN}」が見つかりません。`);
    return [];
  }

  const lastRow = getMainLastDataRowForWebApp_(sheet, perf);
  if (mark) mark('catalogLastRowMs');
  if (lastRow <= 1) return [];

  // Webアプリ検索データはAB列のWeb画像管理列まで読む。
  const webappEndCol = CONFIG.COL.WEBAPP_MAX || CONFIG.COL.SERIES_KEY_AUTO;
  const colCount = webappEndCol - CONFIG.COL.TITLE + 1;
  const range = sheet.getRange(2, CONFIG.COL.TITLE, lastRow - 1, colCount);
  if (mark) mark('catalogRangeMs');
  const values = range.getDisplayValues();
  if (mark) mark('catalogDisplayValuesMs');

  const rows = values.filter(row => {
    const title = String(row[CONFIG.IDX.TITLE] || '')
      .replace(/\u00A0/g, ' ')
      .replace(/\u200B/g, '')
      .replace(/\uFEFF/g, '')
      .trim();
    return title !== '';
  });
  if (mark) mark('catalogFilterMs');
  return rows;
}

/**
 * Webアプリ用の目録最終データ行を取得する。
 * 通常は データ!L2 の数式結果を使用し、値が不正な場合だけ従来の列スキャンへフォールバックする。
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet 目録シート
 * @param {Object=} perf
 * @returns {number}
 */
function getMainLastDataRowForWebApp_(sheet, perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  const hintedRow = getMainLastDataRowHintForWebApp_(sheet, perf);
  if (mark) mark('catalogHintMs');
  if (hintedRow !== null) {
    return hintedRow;
  }

  console.warn('データ!L2 の最終行ヒントが不正なため、従来の getLastDataRow() にフォールバックします。');
  const lastRow = getLastDataRow(sheet, CONFIG.COL.TITLE);
  if (mark) mark('catalogFallbackScanMs');
  return lastRow;
}

/**
 * データ!L2 から目録I列タイトル基準の最終データ行ヒントを読む。
 * - L2が空/非数値/範囲外なら null
 * - ヒント行のタイトルが空なら null
 * - ヒント行の次行にもタイトルがあるなら、ヒントが古い可能性があるため null
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet 目録シート
 * @param {Object=} perf
 * @returns {number|null}
 */
function getMainLastDataRowHintForWebApp_(sheet, perf) {
  try {
    const mark = perf && createLibraryStageTimer_(perf);
    const ss = sheet.getParent();
    const dataSheet = ss.getSheetByName(CONFIG.SHEETS.DATA);
    const a1 = (CONFIG.WEBAPP && CONFIG.WEBAPP.MAIN_LAST_ROW_A1) || 'L2';
    if (!dataSheet) return null;

    const rawValue = dataSheet.getRange(a1).getDisplayValue();
    if (mark) mark('catalogHintCellMs');
    const hintText = String(rawValue || '').replace(/,/g, '').trim();
    if (!hintText) return null;
    const hintedRow = Number(hintText);
    const maxRows = sheet.getMaxRows();

    if (!Number.isFinite(hintedRow)) return null;

    const row = Math.floor(hintedRow);
    if (row < 1) return null;
    if (row === 1) return sheet.getLastRow() <= 1 ? 1 : null;
    if (row > maxRows) return null;

    const titleAtHint = String(sheet.getRange(row, CONFIG.COL.TITLE).getDisplayValue() || '')
      .replace(/\u00A0/g, ' ')
      .replace(/\u200B/g, '')
      .replace(/\uFEFF/g, '')
      .trim();
    if (mark) mark('catalogHintTitleMs');

    if (!titleAtHint) return null;

    if (row < maxRows) {
      const titleAtNextRow = String(sheet.getRange(row + 1, CONFIG.COL.TITLE).getDisplayValue() || '')
        .replace(/\u00A0/g, ' ')
        .replace(/\u200B/g, '')
        .replace(/\uFEFF/g, '')
        .trim();
      if (mark) mark('catalogHintNextMs');

      if (titleAtNextRow) return null;
    }

    return row;
  } catch (e) {
    console.warn('getMainLastDataRowHintForWebApp_ error:', e);
    return null;
  }
}

/**
 * CacheService取得
 * @returns {GoogleAppsScript.Cache.Cache}
 */
function getLibraryCache_() {
  return CacheService.getScriptCache();
}

/**
 * キャッシュ用メタキー
 * @param {string} key
 * @returns {string}
 */
function getCacheMetaKey_(key) {
  // Only the physical cache changes. The persistent search sheet uses the
  // logical dataset key too, and remains compatible across this rollout.
  if (key === CACHE_CONFIG.LIBRARY_DATASET_KEY) return key + ':g1:meta';
  return `${key}:meta`;
}

function libraryChunkKeys_(key, meta) {
  const count = meta.chunkCount;
  if (!Number.isInteger(count) || count < 1 || count >= 1000) return null;
  let prefix = key;
  if (key === CACHE_CONFIG.LIBRARY_DATASET_KEY) {
    if (typeof meta.generation !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(meta.generation) ||
        typeof meta.revision !== 'string' || !meta.revision || meta.revision === 'unavailable' ||
        !Number.isSafeInteger(meta.charLength) || meta.charLength < 1) return null;
    prefix += ':g1:' + meta.generation;
  }
  return Array.from({length: count}, (_, i) => prefix + ':chunk:' + i);
}

function getUtf8ByteLength_(value) {
  const text = String(value == null ? '' : value);
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xD800 && code <= 0xDBFF && i + 1 < text.length &&
      text.charCodeAt(i + 1) >= 0xDC00 && text.charCodeAt(i + 1) <= 0xDFFF) {
      bytes += 4;
      i += 1;
    } else if (code >= 0xD800 && code <= 0xDFFF) {
      // Preserve GAS's exact malformed UTF-16 encoding rather than assuming a replacement.
      return Utilities.newBlob(text).getBytes().length;
    } else bytes += 3;
  }
  return bytes;
}

function splitUtf8ByByteLimit_(value, byteLimit, stats) {
  const text = String(value == null ? '' : value);
  const limit = Math.max(1, Number(byteLimit || CACHE_CONFIG.CHUNK_BYTE_LIMIT));
  if (stats) stats.byteLength = 0;
  if (!text) return [''];
  if (Number.isNaN(limit)) throw new Error('Invalid cache chunk byte limit');

  const chunks = [];
  let start = 0;
  let chunkBytes = 0;
  let offset = 0;

  // Scan each code point once. Binary search with a surrogate-adjusted midpoint
  // can fail to advance, and repeatedly converting prefixes into Blobs is costly.
  while (offset < text.length) {
    const code = text.charCodeAt(offset);
    let width = 1;
    let bytes;
    if (code < 0x80) {
      bytes = 1;
    } else if (code < 0x800) {
      bytes = 2;
    } else if (code >= 0xD800 && code <= 0xDBFF &&
      offset + 1 < text.length &&
      text.charCodeAt(offset + 1) >= 0xDC00 && text.charCodeAt(offset + 1) <= 0xDFFF) {
      width = 2;
      bytes = 4;
    } else if (code >= 0xD800 && code <= 0xDFFF) {
      // Preserve the GAS encoder's handling of malformed UTF-16 input.
      bytes = getUtf8ByteLength_(text.charAt(offset));
    } else {
      bytes = 3;
    }
    if (bytes > limit) {
      throw new Error(`Cannot split cache payload within ${limit} UTF-8 bytes`);
    }
    if (chunkBytes + bytes > limit) {
      chunks.push(text.slice(start, offset));
      if (stats) stats.byteLength += chunkBytes;
      start = offset;
      chunkBytes = 0;
    }
    chunkBytes += bytes;
    offset += width;
  }
  chunks.push(text.slice(start));
  if (stats) stats.byteLength += chunkBytes;
  return chunks;
}

function getLibraryDatasetRevision_() {
  try {
    // A failed edit checkpoint must not acknowledge an old client snapshot.
    if (getLibraryCache_().get(SEARCH_SNAPSHOT_.RETRY_REVISION)) return 'unavailable';
    const props = PropertiesService.getScriptProperties();
    const revision = String(props.getProperty(CACHE_CONFIG.DATASET_REVISION_PROPERTY) || '').trim();
    return revision || '0';
  } catch (e) {
    console.error('getLibraryDatasetRevision_ error:', e);
    return 'unavailable';
  }
}

function bumpLibraryDatasetRevision_() {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const nextRevision = `${Date.now()}-${Utilities.getUuid()}`;
      PropertiesService.getScriptProperties()
        .setProperty(CACHE_CONFIG.DATASET_REVISION_PROPERTY, nextRevision);
      return nextRevision;
    } catch (e) {
      console.error('bumpLibraryDatasetRevision_ error:', e);
    }
  }
  // Never keep serving a permanent snapshot under the pre-edit revision.
  invalidateSearchRevision_();
  return 'unavailable';
}

/**
 * JSONデータを分割キャッシュから取得
 * @param {string} key
 * @param {Object=} perf
 * @param {Object=} previous ロック取得後に確認した旧世代の断片キー
 * @returns {*|null}
 */
function getCachedJson_(key, perf, previous) {
  try {
    let stepStartedAt = Date.now();
    const cache = getLibraryCache_();
    const metaText = cache.get(getCacheMetaKey_(key));
    addWebAppPerfDuration_(perf, 'cacheMetaMs', stepStartedAt);
    if (!metaText) return null;

    stepStartedAt = Date.now();
    const meta = JSON.parse(metaText);
    addWebAppPerfDuration_(perf, 'cacheMetaParseMs', stepStartedAt);
    const keys = libraryChunkKeys_(key, meta);
    if (!keys) return null;
    const chunkCount = keys.length;
    if (previous) previous.keys = keys;
    if (perf) perf.cacheChunkCount = chunkCount;

    stepStartedAt = Date.now();
    const chunkMap = cache.getAll(keys);
    addWebAppPerfDuration_(perf, 'cacheChunksMs', stepStartedAt);
    if (Object.keys(chunkMap).length !== chunkCount) return null;

    stepStartedAt = Date.now();
    let json = '';
    for (let i = 0; i < chunkCount; i++) {
      const chunk = chunkMap[keys[i]];
      if (typeof chunk !== 'string') return null;
      json += chunk;
    }
    addWebAppPerfDuration_(perf, 'cacheAssembleMs', stepStartedAt);

    stepStartedAt = Date.now();
    if (meta.charLength && json.length !== Number(meta.charLength)) {
      console.error(`getCachedJson_ character length mismatch: key=${key}`);
      return null;
    }
    addWebAppPerfDuration_(perf, 'cacheIntegrityMs', stepStartedAt);

    stepStartedAt = Date.now();
    const parsed = JSON.parse(json);
    addWebAppPerfDuration_(perf, 'cacheParseMs', stepStartedAt);
    if (key === CACHE_CONFIG.LIBRARY_DATASET_KEY) {
      stepStartedAt = Date.now();
      if (!restoreLibraryCacheFields_(parsed, meta.revision)) return null;
      addWebAppPerfDuration_(perf, 'cacheRestoreMs', stepStartedAt);
    }
    return parsed;
  } catch (e) {
    console.error('getCachedJson_ error:', e);
    return null;
  }
}

// Recreate only the deterministic fields left out of the cache. API callers
// and the persistent search snapshot still receive the complete dataset.
function restoreLibraryCacheFields_(data, revision) {
  if (!data || data.datasetRevision !== revision || !Array.isArray(data.rows) ||
      !Array.isArray(data.index) || data.index.length !== data.rows.length) return false;
  return data.index.every((item, i) => {
    const row = data.rows[i];
    if (!Array.isArray(row) || !item || typeof item.title !== 'string' ||
        typeof item.yomi !== 'string' || typeof item.author !== 'string') return false;
    item.searchKey = [item.title, item.yomi, item.author].join(' ');
    item.links = buildBookSearchLinks_(row[CONFIG.IDX.TITLE] || '',
      item.seriesSearchTitle, item.seriesCount, item.isExtraSeries);
    return true;
  });
}

function removeLibraryChunks_(cache, keys) {
  if (!keys || !keys.length) return;
  try { cache.removeAll(keys); }
  catch (_) { console.warn('Library cache cleanup deferred to expiration'); }
}

// The script lock serializes writers. Readers follow just one generation,
// even if a rebuild or an edit occurs between their two cache calls.
function putLibraryGeneration_(cache, key, value, ttl, perf, mark, previous) {
  const revision = value.datasetRevision;
  if (!revision || revision === 'unavailable') return false;
  const compact = { ...value, index: value.index.map(({ links, searchKey, ...fields }) => fields) };
  const json = JSON.stringify(compact);
  if (mark) mark('writeStringifyMs');
  const meta = { generation: Utilities.getUuid(), revision, charLength: json.length };
  const chunks = splitUtf8ByByteLimit_(json, CACHE_CONFIG.CHUNK_BYTE_LIMIT, meta);
  if (mark) mark('writeSplitMs');
  meta.chunkCount = chunks.length;
  const keys = libraryChunkKeys_(key, meta);
  if (!keys) return false;
  const metaKey = getCacheMetaKey_(key);
  const metaText = JSON.stringify(meta);
  const payload = {};
  keys.forEach((k, i) => { payload[k] = chunks[i]; });
  if (mark) mark('writePrepareChunksMs');

  let committed = false;
  let publishing = false;
  try {
    cache.putAll(payload, ttl);
    if (mark) mark('writePutAllMs');
    const readBack = cache.getAll(keys);
    if (mark) mark('writeReadBackMs');
    const matches = keys.every((k, i) => readBack[k] === chunks[i]);
    if (mark) mark('writeCompareMs');
    if (!matches || getLibraryDatasetRevision_() !== revision) return false;

    publishing = true;
    cache.put(metaKey, metaText, ttl);
    const startedAt = perf ? Date.now() : 0;
    committed = cache.get(metaKey) === metaText;
    if (perf) {
      addWebAppPerfDuration_(perf, 'verifyMetaMs', startedAt);
      perf.verifyChunksMs = perf.writeReadBackMs;
      perf.writeChunkCount = keys.length;
      perf.writeBytes = meta.byteLength;
    }
    if (mark) mark('writePublishMs');
    if (committed) removeLibraryChunks_(cache, previous && previous.keys);
    if (mark) mark('writeClearMs');
    return committed;
  } finally {
    if (!committed) {
      removeLibraryChunks_(cache, keys);
      if (publishing && cache.get(metaKey) === metaText) cache.remove(metaKey);
    }
  }
}

/**
 * JSONデータを分割キャッシュへ保存
 * @param {string} key
 * @param {*} value
 * @param {number=} ttlSeconds
 * @param {Object=} perf
 * @param {Object=} previous
 * @returns {boolean}
 */
function putCachedJson_(key, value, ttlSeconds, perf, previous) {
  try {
    const mark = perf && createLibraryStageTimer_(perf);
    const cache = getLibraryCache_();
    const ttl = ttlSeconds || CACHE_CONFIG.TTL_SECONDS;
    if (mark) mark('writeSetupMs');
    if (key === CACHE_CONFIG.LIBRARY_DATASET_KEY) {
      return putLibraryGeneration_(cache, key, value, ttl, perf, mark, previous);
    }
    const json = JSON.stringify(value);
    if (mark) mark('writeStringifyMs');
    const chunks = splitUtf8ByByteLimit_(json, CACHE_CONFIG.CHUNK_BYTE_LIMIT);
    if (mark) mark('writeSplitMs');
    const chunkCount = chunks.length;
    const totalByteLength = getUtf8ByteLength_(json);
    const payload = {};
    payload[getCacheMetaKey_(key)] = JSON.stringify({
      chunkCount,
      byteLength: totalByteLength,
      charLength: json.length
    });

    for (let i = 0; i < chunkCount; i++) {
      const chunk = chunks[i];
      if (getUtf8ByteLength_(chunk) > CACHE_CONFIG.CHUNK_BYTE_LIMIT) {
        throw new Error(`Cache chunk exceeds byte limit: key=${key} chunk=${i}`);
      }
      payload[`${key}:chunk:${i}`] = chunk;
    }

    if (mark) mark('writePrepareChunksMs');
    clearCachedJson_(key);
    if (mark) mark('writeClearMs');
    cache.putAll(payload, ttl);
    if (mark) mark('writePutAllMs');

    // Verification is part of cacheWriteMs, never part of the initial cacheReadMs.
    const readBackPerf = perf && {};
    const restored = getCachedJson_(key, readBackPerf);
    if (mark) mark('writeReadBackMs');
    const matches = JSON.stringify(restored) === json;
    if (mark) mark('writeCompareMs');
    if (readBackPerf) {
      for (const field of ['cacheMetaMs', 'cacheChunksMs', 'cacheParseMs']) {
        if (field in readBackPerf) {
          const target = 'verify' + field.slice('cache'.length);
          perf[target] = (perf[target] || 0) + readBackPerf[field];
        }
      }
    }
    if (!matches) {
      clearCachedJson_(key);
      throw new Error(`Cache round-trip verification failed: key=${key}`);
    }
    return true;
  } catch (e) {
    console.error(`putCachedJson_ error: key=${key}`, e);
    return false;
  }
}

/**
 * 分割キャッシュ削除
 * @param {string} key
 */
function clearCachedJson_(key) {
  try {
    const cache = getLibraryCache_();
    const metaKey = getCacheMetaKey_(key);
    const metaText = cache.get(metaKey);

    if (!metaText) {
      cache.remove(metaKey);
      return;
    }

    const keys = libraryChunkKeys_(key, JSON.parse(metaText));
    cache.removeAll([metaKey].concat(keys || []));
  } catch (e) {
    console.error('clearCachedJson_ error:', e);
  }
}

/**
 * 図書館検索用キャッシュを破棄
 */
function clearLibrarySearchCache_(simpleOnly) {
  // 先にrevisionを進める。構築中の旧revisionキャッシュが後から書かれても、
  // 読取時のrevision照合と構築後の再確認で無効化できる順序にする。
  const nextRevision = bumpLibraryDatasetRevision_();
  clearCachedJson_(CACHE_CONFIG.LIBRARY_DATASET_KEY);
  clearCachedJson_(CACHE_CONFIG.SHELF_DATASET_KEY);
  // Also covers scripted writes (sync, import, exit from ISBN mode and menus).
  // Scheduling failures must never interrupt those operations.
  if (!simpleOnly) {
    try { requestSearchSnapshot_(); }
    catch (error) { console.error('Search snapshot scheduling failed', String(error)); }
  }
  return nextRevision;
}

function addWebAppPerfDuration_(perf, key, startedAt) {
  if (!perf || !key) return;
  const duration = Math.max(0, Date.now() - Number(startedAt || Date.now()));
  perf[key] = Math.max(0, Number(perf[key] || 0)) + duration;
}

/**
 * Opt-in wall time between consecutive boundaries. Repeated rows and retries
 * accumulate into fixed numeric fields. Each timer partitions one parent span,
 * so never add children to their parent when reporting totals.
 */
function createLibraryStageTimer_(perf) {
  let previous = Date.now();
  return key => {
    const now = Date.now();
    perf[key] = (perf[key] || 0) + Math.max(0, now - previous);
    previous = now;
  };
}

function stampDatasetRevision_(dataset, revision) {
  if (!dataset || typeof dataset !== 'object') return dataset;
  dataset.datasetRevision = String(revision || '0');
  return dataset;
}

function getDatasetSnapshotRevision_(dataset) {
  const revision = String(dataset && dataset.datasetRevision || '').trim();
  return revision || getLibraryDatasetRevision_();
}

function isDatasetSnapshotValidForRevision_(dataset, revision, isValid) {
  return Boolean(
    revision !== 'unavailable' &&
    typeof isValid === 'function' &&
    isValid(dataset) &&
    String(dataset && dataset.datasetRevision || '') === String(revision || '')
  );
}

function buildRevisionStampedDataset_(buildDataset, perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  if (perf) perf.buildAttempts = (perf.buildAttempts || 0) + 1;
  const revisionBefore = getLibraryDatasetRevision_();
  if (mark) mark('buildRevisionBeforeMs');
  const built = buildDataset();
  if (mark) mark('buildDataMs');
  const dataset = stampDatasetRevision_(built, revisionBefore);
  const revisionAfter = getLibraryDatasetRevision_();
  if (mark) mark('buildRevisionAfterMs');
  return {
    dataset,
    revisionBefore,
    revisionAfter,
    stable: revisionBefore === revisionAfter
  };
}

function getOrBuildCachedDataset_(cacheKey, isValid, buildDataset, perf, onMiss) {
  const datasetStartedAt = Date.now();

  try {
    let stepStartedAt = Date.now();
    let expectedRevision = getLibraryDatasetRevision_();
    addWebAppPerfDuration_(perf, 'cacheInitialRevisionMs', stepStartedAt);
    const cached = getCachedJson_(cacheKey, perf);
    addWebAppPerfDuration_(perf, 'cacheReadMs', stepStartedAt);
    if (isDatasetSnapshotValidForRevision_(cached, expectedRevision, isValid)) {
      if (perf) perf.cacheStatus = 'hit';
      return cached;
    }

    if (perf) perf.cacheStatus = 'miss';
    // Only the localIndex caller can use a saved search payload. Try it before
    // competing with imports for the full-dataset rebuild lock.
    if (onMiss) {
      const saved = onMiss(expectedRevision);
      if (saved) return saved;
    }
    if (perf) stepStartedAt = Date.now();
    const lock = LockService.getScriptLock();
    addWebAppPerfDuration_(perf, 'lockOpenMs', stepStartedAt);
    let locked = false;

    try {
      stepStartedAt = Date.now();
      locked = lock.tryLock(CACHE_CONFIG.BUILD_LOCK_WAIT_MS);
      addWebAppPerfDuration_(perf, 'lockWaitMs', stepStartedAt);
      if (!locked) {
        console.warn(`Dataset cache build lock timed out: key=${cacheKey}; returning an uncached fallback`);
        if (perf) perf.cacheStatus = 'miss-lock-timeout';
        let fallbackSnapshot = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          stepStartedAt = Date.now();
          fallbackSnapshot = buildRevisionStampedDataset_(buildDataset, perf);
          addWebAppPerfDuration_(perf, 'buildMs', stepStartedAt);
          if (fallbackSnapshot.stable) return fallbackSnapshot.dataset;
        }
        console.warn(`Dataset changed repeatedly during uncached build: key=${cacheKey}`);
        return fallbackSnapshot ? fallbackSnapshot.dataset : null;
      }

      if (perf) stepStartedAt = Date.now();
      expectedRevision = getLibraryDatasetRevision_();
      addWebAppPerfDuration_(perf, 'revisionAfterLockMs', stepStartedAt);
      stepStartedAt = Date.now();
      const previous = {};
      const cachedAfterLock = getCachedJson_(cacheKey, perf, previous);
      addWebAppPerfDuration_(perf, 'cacheReadMs', stepStartedAt);
      if (isDatasetSnapshotValidForRevision_(cachedAfterLock, expectedRevision, isValid)) {
        if (perf) perf.cacheStatus = 'hit-after-lock';
        return cachedAfterLock;
      }

      let lastSnapshot = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        stepStartedAt = Date.now();
        lastSnapshot = buildRevisionStampedDataset_(buildDataset, perf);
        addWebAppPerfDuration_(perf, 'buildMs', stepStartedAt);

        const dataset = lastSnapshot.dataset;
        if (!lastSnapshot.stable) {
          if (perf) perf.cacheStatus = 'miss-retry-revision';
          continue;
        }

        if (lastSnapshot.revisionBefore === 'unavailable' || !isValid(dataset)) {
          if (perf) perf.cacheStatus = 'miss-built-invalid';
          return dataset;
        }

        stepStartedAt = Date.now();
        const stored = putCachedJson_(cacheKey, dataset, CACHE_CONFIG.TTL_SECONDS, perf, previous);
        addWebAppPerfDuration_(perf, 'cacheWriteMs', stepStartedAt);

        if (perf) stepStartedAt = Date.now();
        const revisionAfterWrite = getLibraryDatasetRevision_();
        addWebAppPerfDuration_(perf, 'revisionAfterWriteMs', stepStartedAt);
        if (revisionAfterWrite !== lastSnapshot.revisionBefore) {
          // putCachedJson_の途中で編集された場合、後勝ちした旧データを残さない。
          clearCachedJson_(cacheKey);
          if (perf) perf.cacheStatus = 'miss-retry-after-write';
          continue;
        }

        if (perf) perf.cacheStatus = stored ? 'miss-built' : 'miss-built-uncached';
        return dataset;
      }

      console.warn(`Dataset changed repeatedly during cache build: key=${cacheKey}; returning uncached snapshot`);
      if (perf) perf.cacheStatus = 'miss-unstable-uncached';
      return lastSnapshot ? lastSnapshot.dataset : null;
    } finally {
      if (locked) {
        if (perf) stepStartedAt = Date.now();
        lock.releaseLock();
        addWebAppPerfDuration_(perf, 'lockReleaseMs', stepStartedAt);
      }
    }
  } finally {
    addWebAppPerfDuration_(perf, 'datasetMs', datasetStartedAt);
  }
}

// Read through gaps and formula results without a separate getLastRow().
// A grid reduced to just its header may not accept a range starting at row 2.
function readSearchColumns_(sheet, a1) {
  try {
    return sheet.getRange(a1).getDisplayValues();
  } catch (error) {
    if (sheet.getMaxRows() === 1) return [];
    throw error;
  }
}

/**
 * genre_master からジャンル分類マスタを構築
 * A列: 小ジャンル
 * B列: 大ジャンル
 * C列: 使用可否
 *
 * @param {Object=} perf
 * @returns {{
 *   genreToCategory: Object<string, string>,
 *   options: {
 *     story: string[],
 *     theme: string[],
 *     mood: string[],
 *     status: string[],
 *     media: string[]
 *   }
 * }}
 */
function getGenreMasterData_(perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEETS.GENRE_MASTER);
  if (!sheet) {
    console.error(`シート「${CONFIG.SHEETS.GENRE_MASTER}」が見つかりません。`);
    return {
      genreToCategory: {},
      options: { story: [], theme: [], mood: [], status: [], media: [] }
    };
  }

  const values = readSearchColumns_(sheet, 'A2:C');
  if (mark) mark('genreReadMs');
  if (perf) perf.genreRowsRead = values.length;

  const genreToCategory = {};
  const options = {
    story: [],
    theme: [],
    mood: [],
    status: [],
    media: []
  };

  values.forEach(row => {
    const genre = String(row[0] || '').trim();
    const category = String(row[1] || '').trim();
    const enabledRaw = String(row[2] || '').trim().toLowerCase();

    if (!genre || !category) return;
    if (!['true', '1', 'yes', 'on', '有効', 'enable', 'enabled'].includes(enabledRaw)) return;

    genreToCategory[genre] = category;

    switch (category) {
      case 'ストーリー':
        options.story.push(genre);
        break;
      case '題材':
        options.theme.push(genre);
        break;
      case '雰囲気':
        options.mood.push(genre);
        break;
      case '状況':
        options.status.push(genre);
        break;
      case '媒体':
        options.media.push(genre);
        break;
    }
  });

  return { genreToCategory, options };
}

/**
 * 出版社候補を取得（データ!B2:B）
 * @param {Object=} perf
 * @returns {string[]}
 */
function getPublisherOptions_(perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(CONFIG.SHEETS.DATA);
  if (!sheet) {
    console.error(`シート「${CONFIG.SHEETS.DATA}」が見つかりません。`);
    return [];
  }

  const values = readSearchColumns_(sheet, 'B2:B');
  if (mark) mark('publisherReadMs');
  if (perf) perf.publisherRowsRead = values.length;
  return values
    .map(r => String(r[0] || '').trim())
    .filter(v => v !== '');
}

/**
 * サジェストAPIの空レスポンスを返す
 * @returns {{titles: string[], yomis: string[], authors: string[], genres: string[]}}
 */
function buildEmptySuggestData_() {
  return {
    titles: [],
    yomis: [],
    authors: [],
    genres: []
  };
}

/**
 * 詳細検索オプションAPIの空レスポンスを返す
 * @returns {{
 *   publishers: string[],
 *   storyGenres: string[],
 *   themeGenres: string[],
 *   moodGenres: string[],
 *   statusGenres: string[],
 *   mediaGenres: string[],
 *   releaseYears: string[]
 * }}
 */
function buildEmptyAdvancedSearchOptions_() {
  return {
    publishers: [],
    storyGenres: [],
    themeGenres: [],
    moodGenres: [],
    statusGenres: [],
    mediaGenres: [],
    releaseYears: []
  };
}

/**
 * dataset.suggest をWebアプリ返却用に安全整形する
 * @param {Object} dataset
 * @returns {{titles: string[], yomis: string[], authors: string[], genres: string[]}}
 */
function buildSuggestDataPayload_(dataset) {
  const suggest = dataset && dataset.suggest ? dataset.suggest : {};
  return {
    titles : Array.isArray(suggest.titles) ? suggest.titles : [],
    seriesTitles: Array.from(new Set((dataset && Array.isArray(dataset.index) ? dataset.index : [])
      .filter(item => item.seriesSearchTitle && Number(item.seriesCount) > 1)
      .map(item => String(item.seriesSearchTitle)))),
    yomis  : Array.isArray(suggest.yomis) ? suggest.yomis : [],
    authors: Array.isArray(suggest.authors) ? suggest.authors : [],
    genres : Array.isArray(suggest.genres) ? suggest.genres : []
  };
}

/**
 * dataset.advancedOptions をWebアプリ返却用に安全整形する
 * @param {Object} dataset
 * @returns {{
 *   publishers: string[],
 *   storyGenres: string[],
 *   themeGenres: string[],
 *   moodGenres: string[],
 *   statusGenres: string[],
 *   mediaGenres: string[],
 *   releaseYears: string[]
 * }}
 */
function buildAdvancedSearchOptionsPayload_(dataset) {
  const advanced = dataset && dataset.advancedOptions ? dataset.advancedOptions : {};
  return {
    publishers : Array.isArray(advanced.publishers) ? advanced.publishers : [],
    storyGenres: Array.isArray(advanced.storyGenres) ? advanced.storyGenres : [],
    themeGenres: Array.isArray(advanced.themeGenres) ? advanced.themeGenres : [],
    moodGenres : Array.isArray(advanced.moodGenres) ? advanced.moodGenres : [],
    statusGenres: Array.isArray(advanced.statusGenres) ? advanced.statusGenres : [],
    mediaGenres: Array.isArray(advanced.mediaGenres) ? advanced.mediaGenres : [],
    releaseYears: Array.isArray(advanced.releaseYears) ? advanced.releaseYears : []
  };
}

/**
 * dataset.index から件数プレビュー用の軽量インデックスだけを返す
 * @param {Object} dataset
 * @returns {Object[]}
 */
function buildPreviewIndexPayload_(dataset) {
  const index = dataset && Array.isArray(dataset.index) ? dataset.index : [];

  return index.map(item => ({
    title: String(item && item.title || ''),
    yomi: String(item && item.yomi || ''),
    author: String(item && item.author || ''),
    contributors: Array.isArray(item && item.contributors) ? item.contributors : [],
    searchKey: String(item && item.searchKey || ''),
    seriesSearchTitle: String(item && item.seriesSearchTitle || ''),
    publisher: String(item && item.publisher || ''),
    releasedYm: Number(item && item.releasedYm || 0),
    isSensitive: isSensitiveIndexItem_(item),
    genres: {
      story: Array.isArray(item && item.genres && item.genres.story) ? item.genres.story : [],
      theme: Array.isArray(item && item.genres && item.genres.theme) ? item.genres.theme : [],
      mood: Array.isArray(item && item.genres && item.genres.mood) ? item.genres.mood : [],
      status: Array.isArray(item && item.genres && item.genres.status) ? item.genres.status : [],
      media: Array.isArray(item && item.genres && item.genres.media) ? item.genres.media : []
    }
  }));
}

const LOCAL_LIBRARY_INDEX_VERSION_ = 7;

/**
 * PWAのローカル索引と一緒に保存する検索UI用メタデータを返す。
 * 端末に索引がある場合、初期表示の候補取得をGASへ依存させない。
 * @param {Object} dataset
 * @returns {{suggest:Object,advancedOptions:Object,quickBrowseCounts:Object}}
 */
function buildLocalSearchMetadataPayload_(dataset) {
  return {
    suggest: buildSuggestDataPayload_(dataset),
    advancedOptions: buildAdvancedSearchOptionsPayload_(dataset),
    quickBrowseCounts: buildQuickBrowseCountsPayload_(dataset)
  };
}

/**
 * PWAの端末内検索へ保存する軽量索引を列指向の配列で返す。
 * 詳細本文・外部リンク・生成画像URLは含めず、モーダル表示時に既存APIから取得する。
 * @param {Object} dataset
 * @param {Object=} perf
 * @returns {{version:number,revision:string,metadata:Object,columns:string[],records:Array<Array<*>>,detailTagsV1:string}}
 */
function buildLocalLibraryIndexPayload_(dataset, perf) {
  const rows = dataset && Array.isArray(dataset.rows) ? dataset.rows : [];
  const index = dataset && Array.isArray(dataset.index) ? dataset.index : [];

  const records = rows.map((row, rowIndex) => {
    const item = index[rowIndex] || {};
    const genres = item.genres || {};
    const isSensitive = isSensitiveIndexItem_(item) || isSensitiveGenreText_(row[CONFIG.IDX.GENRE]);

    return [
      rowIndex,
      normalizeBookUuid_(row[CONFIG.IDX.BOOK_UUID]),
      row[CONFIG.IDX.TITLE] || '',
      row[CONFIG.IDX.AUTHOR] || '',
      row[CONFIG.IDX.PUBLISHER] || '',
      row[CONFIG.IDX.SHELF] || '',
      row[CONFIG.IDX.LOCATION] || '',
      row[CONFIG.IDX.RELEASED] || '',
      row[CONFIG.IDX.BRAND] || '',
      normalizeIsbn_(row[CONFIG.IDX.ISBN]),
      row[CONFIG.IDX.YOMIGANA] || '',
      row[CONFIG.IDX.GENRE] || '',
      item.seriesKeyAuto || '',
      Number(item.seriesCount || 0),
      item.seriesSearchTitle || '',
      Boolean(item.isExtraSeries),
      item.volume || 0,
      item.ownedMaxVolume || 0,
      normalizeBookFallbackImageUrl_(row[CONFIG.IDX.FALLBACK_IMAGE_URL]),
      row[CONFIG.IDX.FALLBACK_IMAGE_SOURCE] || '',
      Boolean(isSensitive),
      String(item.title || ''),
      String(item.yomi || ''),
      String(item.author || ''),
      String(item.searchKey || ''),
      String(item.publisher || ''),
      Number(item.releasedYm || 0),
      Array.isArray(genres.story) ? genres.story : [],
      Array.isArray(genres.theme) ? genres.theme : [],
      Array.isArray(genres.mood) ? genres.mood : [],
      Array.isArray(genres.status) ? genres.status : [],
      Array.isArray(genres.media) ? genres.media : [],
      typeof item.seriesOrder === 'number' && Number.isFinite(item.seriesOrder) ? item.seriesOrder : null
    ];
  });

  // Keep the optional tags outside the schema-7 rows. Only complete index
  // builds pay for them, never a revision check or a detail-only cache miss.
  const started = perf && Date.now();
  const tag = createBookDetailTagger_();
  const detailTagsV1 = rows.map((row, i) => tag(records[i][1],
    row[CONFIG.IDX.PRICE] || '', row[CONFIG.IDX.MEMO] || '', row[CONFIG.IDX.SUMMARY] || ''
  )).join('');
  if (perf) addWebAppPerfDuration_(perf, 'detailTagsMs', started);
  return {
    version: LOCAL_LIBRARY_INDEX_VERSION_,
    revision: getDatasetSnapshotRevision_(dataset),
    metadata: buildLocalSearchMetadataPayload_(dataset),
    columns: [
      'rowIndex', 'bookId', 'title', 'author', 'publisher', 'shelf', 'location', 'released', 'brand',
      'isbn', 'yomi', 'genre', 'seriesKeyAuto', 'seriesCount', 'seriesSearchTitle',
      'isExtraSeries', 'volume', 'ownedMaxVolume', 'fallbackImg', 'fallbackImageSource',
      'isSensitive', 'indexTitle', 'indexYomi', 'indexAuthor', 'searchKey', 'indexPublisher',
      'releasedYm', 'story', 'theme', 'mood', 'status', 'media', 'seriesOrder'
    ],
    records,
    detailTagsV1
  };
}

// The PWA and Apps Script use the same synchronous change detector. Only the
// three fields absent from local search records participate. This is not an
// authentication token. Use SHA-256's first 96 bits (16 base64url characters).
function createBookDetailTagger_() {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const k = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const words = new Int32Array(64);
  let bytes = new Uint8Array(2048);
  const rotate = (x, n) => (x >>> n) | (x << (32 - n));
  return function tag(id, price, memo, summary) {
    const text = JSON.stringify([1, id, price, memo, summary]);
    // UTF-8, then one padding bit and the 64-bit big-endian bit length.
    // Inputs are limited to four spreadsheet cells, well under 2^32 bits.
    if (bytes.length < text.length * 3 + 72) bytes = new Uint8Array(text.length * 3 + 72);
    let n = 0;
    for (let i = 0; i < text.length; i++) {
      const c = text.codePointAt(i);
      if (c < 128) { bytes[n++] = c; continue; }
      if (c < 2048) bytes[n++] = 192 | (c >> 6);
      else {
        if (c < 65536) bytes[n++] = 224 | (c >> 12);
        else {
          i++;
          bytes[n++] = 240 | (c >> 18);
          bytes[n++] = 128 | ((c >> 12) & 63);
        }
        bytes[n++] = 128 | ((c >> 6) & 63);
      }
      bytes[n++] = 128 | (c & 63);
    }
    const length = (n + 72) & ~63;
    bytes[n] = 128;
    bytes.fill(0, n + 1, length - 4);
    for (let i = 0; i < 4; i++) bytes[length - 1 - i] = (n * 8) >>> (8 * i);
    const state = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    for (let block = 0; block < length; block += 64) {
      let [a,b,c,d,e,f,g,h] = state;
      for (let i = 0; i < 64; i++) {
        if (i < 16) {
          const p = block + 4 * i;
          words[i] = (bytes[p] << 24) | (bytes[p+1] << 16) | (bytes[p+2] << 8) | bytes[p+3];
        } else {
          const x = words[i-15], y = words[i-2];
          words[i] = words[i-16] + (rotate(x,7) ^ rotate(x,18) ^ (x >>> 3)) +
            words[i-7] + (rotate(y,17) ^ rotate(y,19) ^ (y >>> 10));
        }
        const t1 = h + (rotate(e,6) ^ rotate(e,11) ^ rotate(e,25)) +
          ((e & f) ^ (~e & g)) + k[i] + words[i];
        const t2 = (rotate(a,2) ^ rotate(a,13) ^ rotate(a,22)) + ((a & b) ^ (a & c) ^ (b & c));
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      const next = [a,b,c,d,e,f,g,h];
      for (let i = 0; i < 8; i++) state[i] = (state[i] + next[i]) | 0;
    }
    let result = '';
    for (let i = 0; i < 16; i++) {
      const word = (i * 6) >>> 5;
      const shift = 26 - ((i * 6) & 31);
      const part = shift >= 0 ? state[word] >>> shift :
        (state[word] << -shift) | (state[word + 1] >>> (32 + shift));
      result += alphabet[part & 63];
    }
    return result;
  };
}

function getLibraryDatasetRevisionForPwa_() {
  return {
    version: LOCAL_LIBRARY_INDEX_VERSION_,
    revision: getLibraryDatasetRevision_()
  };
}

function getLocalLibraryIndexForPwa_(perf, params) {
  // Older clients and explicit refreshes omit both conditions. Never build the
  // dataset merely to confirm a saved snapshot, or echo a client-supplied ID.
  if (params && params.ifRevision && params.ifVersion === String(LOCAL_LIBRARY_INDEX_VERSION_)) {
    const current = getLibraryDatasetRevisionForPwa_();
    if (current.revision !== 'unavailable' && current.revision === params.ifRevision) {
      if (perf) perf.unchanged = true;
      return { unchanged: true, version: current.version, revision: current.revision };
    }
  }
  const dataset = getLibraryDataset_(perf, revision => {
    const saved = readSearchSnapshot_(revision, perf);
    return saved && { searchSnapshot: saved };
  });
  const startedAt = Date.now();
  const payload = dataset.searchSnapshot || buildLocalLibraryIndexPayload_(dataset, perf);
  payload.metadata.userPreferences = getWebAppUserPreferences_();
  addWebAppPerfDuration_(perf, 'indexPayloadMs', startedAt);
  if (perf) perf.sourceCount = payload.records.length;
  return payload;
}

/**
 * PWAの「気分で開く」用に、ジャンルカテゴリ別の件数だけを返す。
 * 全件プレビューインデックスより小さく、初期表示のチップ生成に必要な情報に絞る。
 *
 * @param {{index:Object[]}=} dataset
 * @returns {{story:Object<string, number>, theme:Object<string, number>, mood:Object<string, number>, status:Object<string, number>, media:Object<string, number>}}
 */
function buildQuickBrowseCountsPayload_(dataset) {
  const counts = {
    story: {},
    theme: {},
    mood: {},
    status: {},
    media: {}
  };
  const index = dataset && Array.isArray(dataset.index) ? dataset.index : [];

  index.forEach(item => {
    if (isSensitiveIndexItem_(item)) return;
    const genres = item && item.genres ? item.genres : {};
    Object.keys(counts).forEach(category => {
      const values = Array.isArray(genres[category]) ? genres[category] : [];
      values.forEach(value => {
        const key = String(value || '').trim();
        if (!key) return;
        counts[category][key] = (counts[category][key] || 0) + 1;
      });
    });
  });

  return counts;
}

/**
 * Webアプリの個人用表示設定を保存するScript Propertiesキー。
 * このWebアプリは個人利用かつ executeAs USER_DEPLOYING のため、アプリ単位設定として扱う。
 */
const WEBAPP_PREF_RESULT_VIEW_MODE_KEY = 'webapp.pref.resultViewMode';
const WEBAPP_RESULT_VIEW_MODES = ['card', 'list', 'shelf'];

function normalizeWebAppResultViewMode_(mode) {
  return WEBAPP_RESULT_VIEW_MODES.includes(mode) ? mode : 'card';
}

function getWebAppUserPreferences_() {
  try {
    const props = PropertiesService.getScriptProperties();
    return {
      resultViewMode: normalizeWebAppResultViewMode_(props.getProperty(WEBAPP_PREF_RESULT_VIEW_MODE_KEY))
    };
  } catch (e) {
    console.warn('getWebAppUserPreferences_ error:', e);
    return {
      resultViewMode: 'card'
    };
  }
}

/**
 * Webアプリ初期表示用データをまとめて返す
 * - サジェスト
 * - 詳細検索ドロップダウン候補
 * - 件数プレビュー用軽量インデックス
 * - 表示設定
 *
 * 目的:
 * 初期表示時の google.script.run を3本から1本に統合し、
 * RPC回数と getLibraryDataset_() 呼び出し回数を削減する。
 *
 * @returns {{
 *   suggest: {titles: string[], yomis: string[], authors: string[], genres: string[]},
 *   advancedOptions: {
 *     publishers: string[],
 *     storyGenres: string[],
 *     themeGenres: string[],
 *     moodGenres: string[],
 *     statusGenres: string[],
 *     releaseYears: string[]
 *   },
 *   previewIndex: Object[],
 *   datasetRevision: string,
 *   userPreferences: {resultViewMode: string}
 * }}
 */
function getInitialSearchData() {
  try {
    const dataset = getLibraryDataset_();

    return {
      suggest: buildSuggestDataPayload_(dataset),
      advancedOptions: buildAdvancedSearchOptionsPayload_(dataset),
      previewIndex: buildPreviewIndexPayload_(dataset),
      previewIndexReady: true,
      datasetRevision: getDatasetSnapshotRevision_(dataset),
      userPreferences: getWebAppUserPreferences_()
    };
  } catch (e) {
    console.error('getInitialSearchData error:', e);
    return {
      suggest: buildEmptySuggestData_(),
      advancedOptions: buildEmptyAdvancedSearchOptions_(),
      previewIndex: [],
      previewIndexReady: false,
      datasetRevision: getLibraryDatasetRevision_(),
      userPreferences: getWebAppUserPreferences_()
    };
  }
}

// Pair existing suggestion positions, without duplicating title/reading text.
function buildTitleYomiPairsForPwa_(index, suggest) {
  suggest = suggest || {};
  const titlePositions = new Map((suggest.titles || []).map((value, position) => [normalizeKana(value), position]));
  const yomiPositions = new Map((suggest.yomis || []).map((value, position) => [normalizeKana(value), position]));
  const seen = new Set();
  const pairs = [];
  for (const item of index || []) {
    const title = titlePositions.get(item.title), yomi = yomiPositions.get(item.yomi);
    if (title === undefined || yomi === undefined) continue;
    const key = title + ':' + yomi;
    if (!seen.has(key)) { seen.add(key); pairs.push([title, yomi]); }
  }
  return pairs;
}

/**
 * PWA(JSONP)向け初期表示用データを返す。
 * 件数プレビュー用インデックスは全件分の転送が重いため、PWAでは初期ロードから外す。
 * 入力中の件数確認は端末内索引を使い、未取得時だけ countPreview API を使う。
 *
 * @returns {{
 *   suggest: {titles: string[], yomis: string[], authors: string[], genres: string[]},
 *   advancedOptions: {
 *     publishers: string[],
 *     storyGenres: string[],
 *     themeGenres: string[],
 *     moodGenres: string[],
 *     statusGenres: string[],
 *     releaseYears: string[]
 *   },
 *   previewIndex: Object[],
 *   userPreferences: {resultViewMode: string}
 * }}
 */
function getInitialSearchDataForPwa_(perf) {
  try {
    const dataset = getLibraryDataset_(perf);
    const metadata = buildLocalSearchMetadataPayload_(dataset);

    return {
      suggest: Object.assign({}, metadata.suggest, { titleYomiPairs: buildTitleYomiPairsForPwa_(dataset.index, metadata.suggest) }),
      advancedOptions: metadata.advancedOptions,
      previewIndex: [],
      quickBrowseCounts: metadata.quickBrowseCounts,
      datasetRevision: getDatasetSnapshotRevision_(dataset),
      userPreferences: getWebAppUserPreferences_()
    };
  } catch (e) {
    console.error('getInitialSearchDataForPwa_ error:', e);
    return {
      suggest: buildEmptySuggestData_(),
      advancedOptions: buildEmptyAdvancedSearchOptions_(),
      previewIndex: [],
      quickBrowseCounts: buildQuickBrowseCountsPayload_(null),
      datasetRevision: getLibraryDatasetRevision_(),
      userPreferences: getWebAppUserPreferences_()
    };
  }
}

/**
 * 詳細検索のドロップダウン候補を返す
 * @returns {{
 *   publishers: string[],
 *   storyGenres: string[],
 *   themeGenres: string[],
 *   moodGenres: string[],
 *   statusGenres: string[],
 *   releaseYears: string[]
 * }}
 */
function getAdvancedSearchOptions() {
  try {
    const dataset = getLibraryDataset_();
    return buildAdvancedSearchOptionsPayload_(dataset);
  } catch (e) {
    console.error('getAdvancedSearchOptions error:', e);
    return buildEmptyAdvancedSearchOptions_();
  }
}

/**
 * 件数プレビュー用の軽量インデックスを返す
 * 実検索と同じ条件判定に使う最小限の項目だけを返す
 * @returns {Object[]}
 */
function getPreviewIndex() {
  try {
    const dataset = getLibraryDataset_();
    return buildPreviewIndexPayload_(dataset);
  } catch (e) {
    console.error('getPreviewIndex error:', e);
    throw e;
  }
}


/**
 * 件数プレビュー用の正確な件数を返す
 * 実検索と同じ条件判定を使い、件数だけ返す
 * @returns {number}
 */
function countPreviewMatchesAuthoritative(
  keyword, title, yomi, author, publisher, story, theme, mood, status,
  releasedFromYear, releasedFromMonth, releasedToYear, releasedToMonth, media
) {
  try {
    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    if (!rows.length) return 0;

    const criteria = buildServerSearchCriteria_(
      keyword, title, yomi, author, publisher, story, theme, mood, status,
      releasedFromYear, releasedFromMonth, releasedToYear, releasedToMonth, media
    );
    let count = 0;

    for (let i = 0; i < rows.length; i++) {
      if (matchesSearchCriteria_(index[i], criteria)) {
        count++;
      }
    }

    return count;
  } catch (e) {
    console.error('countPreviewMatchesAuthoritative error:', e);
    throw e;
  }
}

/**
 * Hanmoto画像URLをISBNから組み立てる。
 * 存在確認はしない。実表示可否はブラウザ側の img.onerror に任せる。
 *
 * @param {*} isbn
 * @param {number=} size
 * @returns {string}
 */
function buildHanmotoImageUrlFromIsbn_(isbn, size) {
  const safeIsbn = normalizeIsbn13ForImage_(isbn);
  if (!safeIsbn) return '';

  const imageSize = Number(size) === 600 ? 600 : 400;
  return `https://hanmoto.com/bd/img/${safeIsbn}_${imageSize}.jpg`;
}

/**
 * ISBNから従来互換のHanmoto 400画像URLを組み立てる。
 * @param {string} isbn
 * @returns {string}
 */
function buildImageUrlFromIsbn_(isbn) {
  return buildHanmotoImageUrlFromIsbn_(isbn, 400) || NO_IMAGE_URL;
}

/**
 * FALLBACK_IMAGE_URLとして使えるURL文字列に正規化する。
 * NO_IMAGE_URLはfallbackとして保存されていても無視する。
 *
 * @param {*} value
 * @returns {string}
 */
function normalizeBookFallbackImageUrl_(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';

  const imageFormulaMatch = raw.match(/^=IMAGE\(\s*"([^"]+)"/i);
  let url = imageFormulaMatch ? imageFormulaMatch[1].trim() : raw;

  if (/^http:\/\//i.test(url)) {
    url = url.replace(/^http:/i, 'https:');
  }

  if (!/^https:\/\//i.test(url)) return '';

  const noImage = String(NO_IMAGE_URL || '').trim().replace(/^http:/i, 'https:');
  if (url === noImage) return '';

  return url;
}

function normalizeReleasedYm_(value) {
  const s = String(value || '').trim().normalize('NFKC');
  if (!s) return 0;

  let m = s.match(/^(\d{4})年\s*(\d{1,2})月$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo < 1 || mo > 12) return 0;
    return y * 100 + mo;
  }

  m = s.match(/^(\d{4})-(\d{2})$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (mo < 1 || mo > 12) return 0;
    return y * 100 + mo;
  }

  return 0;
}
/**
 * 行データをWebアプリ返却用オブジェクトへ変換
 * @param {string[][]} rows
 * @param {Object[]=} indexData
 * @param {{compact?: boolean, includeImages?: boolean, rowOffset?: number, rowIndexes?: number[]}=} options
 * @returns {Object[]}
 */
function mapRowsToBooks_(rows, indexData, options) {
  const compact = Boolean(options && options.compact);
  const includeImages = !(options && options.includeImages === false);
  const hasRowOffset = options && Number.isFinite(Number(options.rowOffset));
  const rowOffset = hasRowOffset ? Number(options.rowOffset) : 0;
  const rowIndexes = options && Array.isArray(options.rowIndexes)
    ? options.rowIndexes
    : null;

  return rows.map((row, i) => {
    const isbn = normalizeIsbn_(row[CONFIG.IDX.ISBN]);
    const idx = Array.isArray(indexData) ? indexData[i] : null;
    const summary = row[CONFIG.IDX.SUMMARY] || '';
    const isSensitive = isSensitiveIndexItem_(idx) || isSensitiveGenreText_(row[CONFIG.IDX.GENRE]);

    const book = {
      bookId   : normalizeBookUuid_(row[CONFIG.IDX.BOOK_UUID]),
      title    : row[CONFIG.IDX.TITLE]     || '',
      author   : row[CONFIG.IDX.AUTHOR]    || '',
      contributors: parseBookContributors_(row[CONFIG.IDX.AUTHOR]),
      publisher: row[CONFIG.IDX.PUBLISHER] || '',
      shelf    : row[CONFIG.IDX.SHELF]     || '',
      location : row[CONFIG.IDX.LOCATION]  || '',
      released : row[CONFIG.IDX.RELEASED]  || '',
      price    : row[CONFIG.IDX.PRICE]     || '',
      brand    : row[CONFIG.IDX.BRAND]     || '',
      isbn     : isbn,
      memo     : row[CONFIG.IDX.MEMO]      || '',
      yomi     : row[CONFIG.IDX.YOMIGANA]  || '',
      genre         : row[CONFIG.IDX.GENRE]     || '',
      genreMeta     : idx ? (idx.genreMeta || []) : [],
      isSensitive,
      seriesKeyAuto   : idx ? (idx.seriesKeyAuto || '') : '',
      seriesOrder     : idx && typeof idx.seriesOrder === 'number' && Number.isFinite(idx.seriesOrder) ? idx.seriesOrder : null,
      seriesCount     : idx ? Number(idx.seriesCount || 0) : 0,
      seriesSearchTitle: idx ? (idx.seriesSearchTitle || '') : '',
      isExtraSeries   : idx ? Boolean(idx.isExtraSeries) : false,
      volume          : idx ? (idx.volume || 0) : 0,
      ownedMaxVolume  : idx ? (idx.ownedMaxVolume || 0) : 0,
      detailLoaded    : !compact
    };

    const explicitRowIndex = rowIndexes ? Number(rowIndexes[i]) : NaN;
    if (Number.isFinite(explicitRowIndex)) {
      book.rowIndex = Math.floor(explicitRowIndex);
    } else if (hasRowOffset) {
      book.rowIndex = rowOffset + i;
    }

    if (includeImages) {
      book.img = buildHanmotoImageUrlFromIsbn_(isbn, 600);
      book.img400 = buildHanmotoImageUrlFromIsbn_(isbn, 400);
      book.fallbackImg = normalizeBookFallbackImageUrl_(row[CONFIG.IDX.FALLBACK_IMAGE_URL]);
      book.fallbackImageSource = row[CONFIG.IDX.FALLBACK_IMAGE_SOURCE] || '';
    }

    if (!compact) {
      book.summary = summary;
      book.links = idx ? (idx.links || null) : null;
    }

    return book;
  });
}

function isSensitiveIndexItem_(idx) {
  if (idx && idx.isSensitive === true) return true;
  if (idx && isSensitiveGenreText_(idx.genresRaw)) return true;

  const meta = Array.isArray(idx && idx.genreMeta) ? idx.genreMeta : [];
  return meta.some(item => item && item.category === 'theme' && item.name === '18禁');
}

function isSensitiveGenreText_(genreText) {
  return String(genreText || '')
    .split(',')
    .map(value => value.trim())
    .some(value => value === '18禁');
}

function hasGenreSearchCriteria_(criteria) {
  const c = criteria || {};
  return Boolean(
    String(c.selectedStory || '').trim() ||
    String(c.selectedTheme || '').trim() ||
    String(c.selectedMood || '').trim() ||
    String(c.selectedStatus || '').trim() ||
    String(c.selectedMedia || '').trim()
  );
}

function hasExplicitSensitiveGenreSearch_(criteria) {
  const c = criteria || {};
  return String(c.selectedTheme || '').trim() === '18禁';
}

function matchesSensitiveGenrePolicy_(idx, criteria) {
  if (!isSensitiveIndexItem_(idx)) return true;
  if (!hasGenreSearchCriteria_(criteria)) return true;
  return hasExplicitSensitiveGenreSearch_(criteria);
}

/**
 * PWA本棚表示専用の軽量データへ変換する。
 * 詳細情報はモーダルを開いた時に1冊ずつ取得する。
 * ISBN由来の画像が取得できない場合に備え、スプレッドシートのフォールバック画像も含める。
 *
 * @param {string[][]} rows
 * @param {Object[]=} indexData
 * @returns {Object[]}
 */
function mapRowsToShelfBooks_(rows, indexData, rowOffset) {
  const offset = Math.max(0, Number(rowOffset || 0));

  return rows.map((row, i) => {
    const isbn = normalizeIsbn_(row[CONFIG.IDX.ISBN]);
    const idx = Array.isArray(indexData) ? indexData[i] : null;
    const isSensitive = isSensitiveIndexItem_(idx) || isSensitiveGenreText_(row[CONFIG.IDX.GENRE]);
    const book = {
      rowIndex: offset + i,
      bookId: normalizeBookUuid_(row[CONFIG.IDX.BOOK_UUID]),
      detailLoaded: false,
      title: row[CONFIG.IDX.TITLE] || '',
      author: row[CONFIG.IDX.AUTHOR] || '',
      contributors: parseBookContributors_(row[CONFIG.IDX.AUTHOR]),
      volume: idx && typeof idx.volume === 'number' && Number.isFinite(idx.volume)
        ? idx.volume
        : extractVolumeNumber(row[CONFIG.IDX.TITLE]),
      isbn,
      shelf: row[CONFIG.IDX.SHELF] || '',
      location: row[CONFIG.IDX.LOCATION] || '',
      isSensitive,
      fallbackImg: normalizeBookFallbackImageUrl_(row[CONFIG.IDX.FALLBACK_IMAGE_URL]),
      fallbackImageSource: row[CONFIG.IDX.FALLBACK_IMAGE_SOURCE] || ''
    };

    return book;
  });
}

function buildBookshelfLiteDataset_() {
  const rows = loadMainBookData_();
  const books = mapRowsToShelfBooks_(rows || [], null, 0);
  return {
    books,
    total: books.length
  };
}

function getBookshelfLiteDataset_() {
  const cacheKey = CACHE_CONFIG.SHELF_DATASET_KEY;
  return getOrBuildCachedDataset_(
    cacheKey,
    isBookshelfLiteDatasetValid_,
    buildBookshelfLiteDataset_
  );
}

function isBookshelfLiteDatasetValid_(dataset) {
  return Boolean(
    dataset &&
    Array.isArray(dataset.books) &&
    Number(dataset.total || 0) === dataset.books.length &&
    dataset.books.every(book =>
      book &&
      typeof book.title === 'string' &&
      typeof book.author === 'string' &&
      Array.isArray(book.contributors) && book.contributors.every(name => typeof name === 'string') &&
      typeof book.volume === 'number' && Number.isFinite(book.volume) &&
      typeof book.shelf === 'string' &&
      typeof book.location === 'string' &&
      typeof book.fallbackImg === 'string' &&
      typeof book.fallbackImageSource === 'string' &&
      typeof book.bookId === 'string' &&
      Object.prototype.hasOwnProperty.call(book, 'rowIndex')
    )
  );
}

/**
 * 通常検索用の横断検索キーを作る
 * title / yomi / author を連結した正規化済み文字列
 *
 * @param {string} title
 * @param {string} yomi
 * @param {string} author
 * @returns {string}
 */
function buildSearchKey_(title, yomi, author) {
  return [
    normalizeKana(title || ''),
    normalizeKana(yomi || ''),
    normalizeKana(author || '')
  ].join(' ');
}

// Shared by GAS search, the GAS page's preview, and the Pages local index.
function createLibrarySearchMatcher_(normalize) {
  function splitMixedSearchQuery_(q) {

    const chunks = [];
    let currentType = '';
    let currentText = '';

    for (let i = 0; i < q.length; i++) {
      const char = q[i];
      const type = isKanaChar_(char) ? 'kana' : 'title';

      if (currentText && type !== currentType) {
        chunks.push({ type: currentType, text: currentText });
        currentText = '';
      }

      currentType = type;
      currentText += char;
    }

    if (currentText) {
      chunks.push({ type: currentType, text: currentText });
    }

    return chunks;
  }

  function isKanaChar_(char) {
    return /^[\u3041-\u3096\u30fc]$/.test(char || '');
  }

  function findChunkMixedMatch_(chunk, text, minProgress) {
    if (!chunk || !text) return null;

    const step = 1 / Math.max(text.length, 1);

    for (let index = text.indexOf(chunk); index >= 0; index = text.indexOf(chunk, index + 1)) {
      const progress = index * step;
      if (progress + 0.000001 < minProgress) continue;

      return progress;
    }

    return null;
  }

  // Bound the anchored supplement and try the original matches first.
  const alignedTitleReadingCache_ = new WeakMap();
  function isAlignedMixedQuery_(query) {
    return query.length <= 128 && /[㐀-鿿]/.test(query) && /[ぁ-ゖー]/.test(query);
  }
  function compileAlignedTitleReading_(title, yomi) {
    if (!title || !yomi || title.length > 512 || yomi.length > 512) return null;
    const anchors = title.match(/[ぁ-ゖー]+|[〈〉《》]+/g) || [];
    if (!anchors.length) return null;
    const parts = [];
    let t = 0, y = 0, alternatives = 0;
    function gap_(titlePart, readingPart) {
      const choices = [titlePart];
      if (titlePart !== readingPart && /[㐀-鿿]/.test(titlePart) &&
          readingPart && !/[㐀-鿿]/.test(readingPart)) {
        choices.push(readingPart);
        alternatives += 1;
      }
      parts.push(choices);
    }
    for (const anchor of anchors) {
      const ti = title.indexOf(anchor, t);
      const yi = yomi.indexOf(anchor, y);
      // Repeated or missing anchors cannot establish a reliable correspondence.
      if (yi < 0 || yomi.indexOf(anchor) !== yomi.lastIndexOf(anchor)) return null;
      gap_(title.slice(t, ti), yomi.slice(y, yi));
      parts.push([anchor]);
      t = ti + anchor.length;
      y = yi + anchor.length;
    }
    gap_(title.slice(t), yomi.slice(y));
    return alternatives ? parts : null;
  }
  function prepareAlignment(query) {
    if (!isAlignedMixedQuery_(query)) return null;
    const prefix = [0];
    for (let i = 1, j = 0; i < query.length; i += 1) {
      while (j && query[i] !== query[j]) j = prefix[j - 1];
      if (query[i] === query[j]) j += 1;
      prefix[i] = j;
    }
    return {
      query, prefix,
      chunks: query.match(/[㐀-鿿]+/g),
      readings: query.match(/[ぁ-ゖー]+/g)
    };
  }

  function matchesAlignment(alignment, item) {
    if (!alignment || !item) return false;
    const { query, prefix, chunks, readings } = alignment;
    const title = String(item.title || ''), yomi = String(item.yomi || '');
    let at = 0;
    for (const chunk of chunks) {
      at = title.indexOf(chunk, at);
      if (at < 0) return false;
      at += chunk.length;
    }
    for (const chunk of readings) if (!yomi.includes(chunk)) return false;
    let cached = alignedTitleReadingCache_.get(item);
    if (!cached || cached.title !== title || cached.yomi !== yomi) {
      cached = { title: title, yomi: yomi, parts: compileAlignedTitleReading_(title, yomi) };
      alignedTitleReadingCache_.set(item, cached);
    }
    if (!cached.parts) return false;
    let states = new Set([0]);
    for (const choices of cached.parts) {
      const next = new Set();
      for (const choice of choices) for (const state of states) {
        let j = state;
        for (const char of choice) {
          while (j && char !== query[j]) j = prefix[j - 1];
          if (char === query[j]) j += 1;
          if (j === query.length) return true;
        }
        next.add(j);
      }
      states = next;
    }
    return false;
  }

  function prepareNormalizedTitle_(query) {
    if (!query) return null;
    const text = normalize(query);
    if (!text) return () => true;
    const chunks = splitMixedSearchQuery_(normalize(text));
    const alignment = prepareAlignment(query);
    return item => {
      const title = normalize(item && item.title);
      const yomi = normalize(item && item.yomi);
      if (title.includes(text) || yomi.includes(text)) return true;
      if (title && yomi && chunks.length > 1) {
        let progress = 0;
        for (const chunk of chunks) {
          const target = chunk.type === 'kana' ? yomi : title;
          progress = findChunkMixedMatch_(chunk.text, target, progress);
          if (progress === null) break;
        }
        if (progress !== null) return true;
      }
      return matchesAlignment(alignment, item);
    };
  }

  function prepareTitle(query) {
    return prepareNormalizedTitle_(normalize(query));
  }

  function prepareKeyword(query) {
    const normalized = normalize(query);
    if (!normalized) return null;
    const text = normalize(normalized);
    if (!text) return () => true;
    const matchesTitle = prepareNormalizedTitle_(text);
    return item => Boolean(item && (
      (item.searchKey && item.searchKey.includes(text)) ||
      (item.seriesSearchTitle && normalize(item.seriesSearchTitle).includes(text))
    )) || matchesTitle(item);
  }

  return { prepareKeyword, prepareTitle, prepareAlignment, matchesAlignment };
}

const librarySearchMatcher_ = createLibrarySearchMatcher_(value => normalizeKana(value));

function getLibrarySearchMatcherScript_() {
  return '<script>window.ShumiLibrarySearchMatcher = (' +
    createLibrarySearchMatcher_.toString() + ')(' + normalizeKana.toString() + ');</script>';
}

function buildServerSearchCriteria_(
  keyword, title, yomi, author, publisher, story, theme, mood, status,
  releasedFromYear, releasedFromMonth, releasedToYear, releasedToMonth, media
) {
  return {
    matchKeyword: librarySearchMatcher_.prepareKeyword(keyword),
    matchTitle: librarySearchMatcher_.prepareTitle(title),
    matchYomi: librarySearchMatcher_.prepareTitle(yomi),
    nAuthor: normalizeKana(author || ''),
    selectedPublisher: String(publisher || '').trim(),
    selectedStory: String(story || '').trim(),
    selectedTheme: String(theme || '').trim(),
    selectedMood: String(mood || '').trim(),
    selectedStatus: String(status || '').trim(),
    selectedMedia: String(media || '').trim(),
    fromYm: releasedFromYear
      ? normalizeReleasedYm_(`${releasedFromYear}-${releasedFromMonth || '01'}`)
      : 0,
    toYm: releasedToYear
      ? normalizeReleasedYm_(`${releasedToYear}-${releasedToMonth || '12'}`)
      : 0
  };
}

function getDefaultSearchIndexItem_() {
  return {
    title: '',
    yomi: '',
    author: '',
    searchKey: '',
    publisher: '',
    releasedYm: 0,
    genres: { story: [], theme: [], mood: [], status: [], media: [] }
  };
}

function matchesSearchCriteria_(idx, criteria) {
  const item = idx || getDefaultSearchIndexItem_();
  const c = criteria || buildServerSearchCriteria_();

  if ((c.matchKeyword && !c.matchKeyword(item)) ||
      (c.matchTitle && !c.matchTitle(item)) ||
      (c.matchYomi && !c.matchYomi(item))) return false;
  const authorMatch = !c.nAuthor || (item.author && item.author.includes(c.nAuthor)) ||
    (Array.isArray(item.contributors) && item.contributors.some(name => name.includes(c.nAuthor)));
  const publisherMatch = !c.selectedPublisher || item.publisher === c.selectedPublisher;
  const storyMatch = !c.selectedStory || (item.genres.story || []).includes(c.selectedStory);
  const themeMatch = !c.selectedTheme || (item.genres.theme || []).includes(c.selectedTheme);
  const moodMatch = !c.selectedMood || (item.genres.mood || []).includes(c.selectedMood);
  const statusMatch = !c.selectedStatus || (item.genres.status || []).includes(c.selectedStatus);
  const mediaMatch = !c.selectedMedia || (item.genres.media || []).includes(c.selectedMedia);
  const sensitiveGenreMatch = matchesSensitiveGenrePolicy_(item, c);

  const releasedYm = Number(item.releasedYm || 0);
  const releasedFromMatch = !c.fromYm || (releasedYm && releasedYm >= c.fromYm);
  const releasedToMatch = !c.toYm || (releasedYm && releasedYm <= c.toYm);

  return Boolean(
    authorMatch &&
    publisherMatch &&
    storyMatch &&
    themeMatch &&
    moodMatch &&
    statusMatch &&
    mediaMatch &&
    sensitiveGenreMatch &&
    releasedFromMatch &&
    releasedToMatch
  );
}


/** series_order is optional; read failures must propagate so incomplete orders are never cached. */
function loadSeriesOrderValues_(perf) {
  const mark = perf && createLibraryStageTimer_(perf);
  const sheet = getLibrarySpreadsheet_().getSheetByName(CONFIG.SHEETS.SERIES_ORDER);
  if (!sheet) return [];
  const lastRow = sheet.getLastRow();
  const lastColumn = sheet.getLastColumn();
  if (mark) mark('seriesOrderSetupMs');
  if (lastRow < 2 || lastColumn < 4) return [];
  const values = readCheckedSeriesOrders_(sheet, lastRow, lastColumn, perf);
  if (mark) mark('seriesOrderValuesMs');
  return values;
}

// MAP outputs extend the used range far below the actual orders. Inspect the
// entire tail (including gaps and later blocks) before transferring any rows.
// A match, an inconclusive result or a failed probe always keeps the full read.
function readCheckedSeriesOrders_(sheet, lastRow, width, perf) {
  const prefix = 128;
  const mark = perf && createLibraryStageTimer_(perf);
  let height = lastRow;
  // Avoid an extra service call when the whole table is already small.
  if ((lastRow - prefix) * width >= 10000) {
    try {
      const tail = sheet.getRange(prefix + 1, 1, lastRow - prefix, width);
      const find = formulas => tail.createTextFinder('.').useRegularExpression(true)
        .matchFormulaText(formulas).findNext();
      // Include literal formulas as well as values spilled from above the boundary.
      if (find(true) === null && find(false) === null) height = prefix;
    } catch (error) {
      if (perf) perf.orderProbeFailures = (perf.orderProbeFailures || 0) + 1;
    }
    if (mark) mark('orderTailMs');
  }
  // Never suppress an actual read error or cache truncated orders.
  const values = sheet.getRange(1, 1, height, width).getValues();
  if (mark) {
    mark('orderFetchMs');
    perf.orderCellsRead = (perf.orderCellsRead || 0) + height * width;
    perf.orderCellsAvailable = (perf.orderCellsAvailable || 0) + lastRow * width;
  }
  return values;
}

function normalizeSeriesOrderNumber_(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

/** Join only immutable series IDs and unique catalog UUIDs. Titles and row positions are display data. */
function applySeriesOrdersToIndex_(rows, index, values, registry) {
  const booksByUuid = new Map();
  rows.forEach((row, rowIndex) => {
    const uuid = normalizeBookUuid_(row[CONFIG.IDX.BOOK_UUID]);
    index[rowIndex].seriesOrder = null;
    if (!isValidBookUuid_(uuid)) return;
    booksByUuid.set(uuid, booksByUuid.has(uuid) ? null : index[rowIndex]);
  });
  if (!registry || !registry.masterById || !Array.isArray(values)) return;
  const headers = values[1] || [];
  const width = values.reduce((max, row) => Math.max(max, row.length), 0);
  const ordersByUuid = new Map();
  // B:D, E:G, H:J ...; empty blocks and rows never end the scan.
  for (let column = 1; column + 2 < width; column += 3) {
    const seriesId = String(headers[column + 1] || '').trim();
    if (!registry.masterById.has(seriesId)) continue;
    for (let rowIndex = 2; rowIndex < values.length; rowIndex += 1) {
      const row = values[rowIndex] || [];
      const uuid = normalizeBookUuid_(row[column + 1]);
      const order = normalizeSeriesOrderNumber_(row[column + 2]);
      const book = booksByUuid.get(uuid);
      if (order === null || !book || book.seriesKeyAuto !== seriesId) continue;
      // A repeated UUID is ambiguous even if both entries specify the same number.
      ordersByUuid.set(uuid, ordersByUuid.has(uuid) ? null : order);
    }
  }
  ordersByUuid.forEach((order, uuid) => {
    if (order !== null) booksByUuid.get(uuid).seriesOrder = order;
  });
}

/**
 * 検索・サジェスト用データセットを構築
 *
 * @returns {{
 *   rows: string[][],
 *   index: Object[],
 *   suggest: {
 *     titles: string[],
 *     yomis: string[],
 *     authors: string[],
 *     genres: string[]
 *   },
 *   advancedOptions: {
 *     publishers: string[],
 *     storyGenres: string[],
 *     themeGenres: string[],
 *     moodGenres: string[],
 *     statusGenres: string[]
 *     mediaGenres: string[]
 *   }
 * }}
 */
function buildLibraryDataset_(perf) {
  // These consecutive stages partition buildDataMs. Nested timers distinguish
  // sheet calls from local work without extra reads or copies of the catalogue.
  const mark = perf && createLibraryStageTimer_(perf);
  const rows = loadMainBookData_(perf);
  if (mark) mark('buildCatalogMs');
  const genreMaster = getGenreMasterData_(perf);
  if (mark) mark('buildGenresMs');
  const publisherOptions = getPublisherOptions_(perf);
  if (mark) mark('buildPublishersMs');
  let seriesRegistry;
  try {
    seriesRegistry = loadSeriesRegistryLookup_(perf, false);
  } finally {
    if (mark) mark('seriesRegistryLookupMs');
  }
  const seriesRegistryDisplayNames = new Map();

  const index = [];
  const titleSet = new Set();
  const yomiSet = new Set();
  const authorSet = new Set();
  const genreSet = new Set();
  const releaseYearSet = new Set();

  const rowMark = perf && createLibraryStageTimer_(perf);
  rows.forEach(row => {
    const title = row[CONFIG.IDX.TITLE] || '';
    const yomi = row[CONFIG.IDX.YOMIGANA] || '';
    const author = row[CONFIG.IDX.AUTHOR] || '';
    const contributors = parseBookContributors_(author);
    if (rowMark) rowMark('rowContributorsMs');
    const rawSeriesKeyAuto = row[CONFIG.IDX.SERIES_KEY_AUTO] || '';
    const resolvedSeries = resolveSeriesRegistryKey_(rawSeriesKeyAuto, seriesRegistry);
    const seriesKeyAuto = resolvedSeries
      ? resolvedSeries.seriesId
      : rawSeriesKeyAuto;
    if (resolvedSeries && String(resolvedSeries.displayName || '').trim()) {
      seriesRegistryDisplayNames.set(seriesKeyAuto, String(resolvedSeries.displayName).trim());
    }
    if (rowMark) rowMark('rowSeriesResolveMs');
    const volume = extractVolumeNumber(title);
    if (rowMark) rowMark('rowVolumeMs');
    const publisher = row[CONFIG.IDX.PUBLISHER] || '';
    const released = row[CONFIG.IDX.RELEASED] || '';
    const genreText = row[CONFIG.IDX.GENRE] || '';

    const rawGenres = String(genreText)
      .split(',')
      .map(v => v.trim())
      .filter(v => v !== '');

    (resolvedSeries && Array.isArray(resolvedSeries.media) ? resolvedSeries.media : [])
      .map(value => String(value || '').trim())
      .filter(Boolean)
      .forEach(value => {
        if (!rawGenres.includes(value)) rawGenres.push(value);
      });

    const genreMeta = [];
    const genres = {
      story: [],
      theme: [],
      mood: [],
      status: [],
      media: []
    };

    rawGenres.forEach(genre => {
      genreSet.add(genre);
      const category = genreMaster.genreToCategory[genre];
      if (!category) return;

      switch (category) {
        case 'ストーリー':
          genres.story.push(genre);
          genreMeta.push({ name: genre, category: 'story' });
          break;
        case '題材':
          genres.theme.push(genre);
          genreMeta.push({ name: genre, category: 'theme' });
          break;
        case '雰囲気':
          genres.mood.push(genre);
          genreMeta.push({ name: genre, category: 'mood' });
          break;
        case '状況':
          genres.status.push(genre);
          genreMeta.push({ name: genre, category: 'status' });
          break;
        case '媒体':
          genres.media.push(genre);
          genreMeta.push({ name: genre, category: 'media' });
          break;
      }
    });

    if (rowMark) rowMark('rowGenresMs');
    const normalizedTitle = normalizeKana(title);
    const normalizedYomi = normalizeKana(yomi);
    const normalizedAuthor = normalizeKana(author);
    if (rowMark) rowMark('rowNormalizeMs');
    const releasedYm = normalizeReleasedYm_(released);

    if (releasedYm) {
      releaseYearSet.add(Math.floor(releasedYm / 100));
    }

    const normalizedContributors = contributors.map(normalizeKana);
    if (rowMark) rowMark('rowReleaseAndContributorsMs');
    const searchKey = buildSearchKey_(title, yomi, author);
    if (rowMark) rowMark('rowSearchKeyMs');
    index.push({
      title: normalizedTitle,
      yomi: normalizedYomi,
      author: normalizedAuthor,
      contributors: normalizedContributors,
      searchKey,
      publisher: String(publisher).trim(),
      genresRaw: rawGenres,
      genres,
      genreMeta,
      seriesKeyAuto,
      seriesSourceKey: rawSeriesKeyAuto,
      isExtraSeries: resolvedSeries
        ? Boolean(resolvedSeries.isExtra)
        : /^__extra__/.test(String(rawSeriesKeyAuto || '')),
      seriesDisplayTitle: buildSeriesDisplayTitle_(title),
      volume,
      isMainVolume: Number(volume) > 0,
      isSensitive: isSensitiveGenreText_(genreText),
      ownedMaxVolume: 0,
      releasedYm: releasedYm
    });

    if (title) titleSet.add(title);
    if (yomi) yomiSet.add(yomi);
    contributors.forEach(name => authorSet.add(name));
    if (rowMark) rowMark('rowRecordMs');
  });
  if (mark) mark('buildIndexMs');

  const orderValues = loadSeriesOrderValues_(perf);
  if (mark) mark('seriesOrderReadMs');
  applySeriesOrdersToIndex_(rows, index, orderValues, seriesRegistry);
  if (mark) mark('seriesOrderJoinMs');

  const seriesMaxMap = buildSeriesMaxVolumeMap_({ index });
  const seriesGroupMap = new Map();

  index.forEach((item, i) => {
    if (!item || !item.seriesKeyAuto) return;

    if (!seriesGroupMap.has(item.seriesKeyAuto)) {
      seriesGroupMap.set(item.seriesKeyAuto, { indices: [], titles: [] });
    }

    const group = seriesGroupMap.get(item.seriesKeyAuto);
    group.indices.push(i);
    group.titles.push(rows[i] ? (rows[i][CONFIG.IDX.TITLE] || '') : '');
  });
  if (mark) mark('seriesGroupMs');

  const seriesMetaMap = new Map();
  seriesGroupMap.forEach((group, key) => {
    seriesMetaMap.set(key, {
      count: group.indices.length,
      searchTitle: seriesRegistryDisplayNames.get(key) || chooseSeriesSearchTitle_(group.titles)
    });
  });
  if (mark) mark('seriesTitlesMs');

  const linkMark = perf && createLibraryStageTimer_(perf);
  index.forEach((item, i) => {
    if (!item) return;

    const meta = item.seriesKeyAuto ? seriesMetaMap.get(item.seriesKeyAuto) : null;
    const seriesCount = meta ? Number(meta.count || 0) : 0;
    const seriesSearchTitle = meta ? (meta.searchTitle || '') : '';
    const isExtraSeries = Boolean(item.isExtraSeries);

    if (item.seriesKeyAuto) {
      item.ownedMaxVolume = seriesMaxMap.get(item.seriesKeyAuto) || 0;
    } else {
      item.ownedMaxVolume = 0;
    }

    item.seriesCount = seriesCount;
    item.seriesSearchTitle = seriesSearchTitle;
    item.isExtraSeries = isExtraSeries;
    if (linkMark) linkMark('seriesAttachMs');
    item.links = buildBookSearchLinks_(
      rows[i] ? (rows[i][CONFIG.IDX.TITLE] || '') : '',
      seriesSearchTitle,
      seriesCount,
      isExtraSeries
    );
    if (linkMark) linkMark('seriesLinksMs');
  });
  if (mark) mark('buildSeriesDetailsMs');

  const sortedReleaseYears = Array.from(releaseYearSet).sort((a, b) => a - b);
  let releaseYears = [];

  if (sortedReleaseYears.length) {
    const minYear = sortedReleaseYears[0] - 1;
    const maxYear = sortedReleaseYears[sortedReleaseYears.length - 1] + 2;
    for (let y = minYear; y <= maxYear; y++) {
      releaseYears.push(String(y));
    }
  }

  const dataset = {
    rows,
    index,
    suggest: {
      titles : Array.from(titleSet),
      yomis  : Array.from(yomiSet),
      authors: Array.from(authorSet),
      genres : Array.from(genreSet)
    },
    advancedOptions: {
      publishers : publisherOptions,
      storyGenres: genreMaster.options.story,
      themeGenres: genreMaster.options.theme,
      moodGenres : genreMaster.options.mood,
      statusGenres: genreMaster.options.status,
      mediaGenres: genreMaster.options.media,
      releaseYears: releaseYears
    }
  };
  if (mark) mark('buildOptionsMs');
  return dataset;
}




function extractVolumeNumber(title) {
  if (!title) return 0;
  const t = String(title)
    .normalize('NFKC')
    .replace(/\u00A0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let m;

  // 「1～10巻BOX」のような複数巻セットは、単一巻として扱わない。
  if (/\d+\s*(?:[-~〜～–—]|から)\s*\d+\s*巻/i.test(t)) return 0;

  m = t.match(/第\s*(\d+)\s*巻/i);
  if (m) return Number(m[1]);
  m = t.match(/(\d+)\s*巻/i);
  if (m) return Number(m[1]);
  m = t.match(/(?:^|\s)vol(?:ume)?\.?\s*0*(\d{1,3})(?![\d.])/i);
  if (m) return Number(m[1]);
  m = t.match(/(?:^|\s)その\s*0*(\d{1,3})(?![\d.])/i);
  if (m) return Number(m[1]);
  m = t.match(/(?:^|\s)[×#]\s*0*(\d{1,3})(?![\d.])/i);
  if (m) return Number(m[1]);
  m = t.match(/[\(\（]\s*(\d+)\s*[\)\）]/);
  if (m) return Number(m[1]);
  m = t.match(/[〈<]\s*0*(\d{1,3})\s*[〉>]/);
  if (m) return Number(m[1]);

  // 副題、版種、上下分冊が後ろに続く巻も、先頭の独立した数字を巻数として扱う。
  // 小数（08.5など）はガイドブック等の可能性が高いため除外する。
  m = t.match(/(?:^|\s)0*(\d{1,3})(?![\d.])(?=\s|[-‐‑‒–—―ー:：・/(\（]|$)/);
  if (m) return Number(m[1]);

  return 0;
}

function buildSeriesInventoryStatus_(dataset) {
  const rows = dataset && Array.isArray(dataset.rows) ? dataset.rows : [];
  const index = dataset && Array.isArray(dataset.index) ? dataset.index : [];
  const groups = new Map();

  index.forEach((item, rowIndex) => {
    const key = String(item && item.seriesKeyAuto || '').trim();
    if (!key || Boolean(item && item.isExtraSeries)) return;

    const volume = Number(item && item.volume || 0);
    if (!Number.isInteger(volume) || volume <= 0) return;

    const row = rows[rowIndex] || [];
    const title = String(row[CONFIG.IDX.TITLE] || '').trim();
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        books: [],
        seriesCount: Number(item.seriesCount || 0),
        seriesSearchTitle: String(item.seriesSearchTitle || item.seriesDisplayTitle || title).trim()
      });
    }

    groups.get(key).books.push({
      rowIndex,
      title,
      isbn: normalizeIsbn_(row[CONFIG.IDX.ISBN]),
      fallbackImg: normalizeBookFallbackImageUrl_(row[CONFIG.IDX.FALLBACK_IMAGE_URL]),
      isSensitive: isSensitiveIndexItem_(item),
      volume
    });
  });

  const issues = [];
  let checkedSeriesCount = 0;
  let missingVolumeCount = 0;
  let duplicateVolumeCount = 0;

  groups.forEach(group => {
    if (!group || !Array.isArray(group.books) || group.books.length < 2) return;

    const byVolume = new Map();
    group.books.forEach(book => {
      if (!byVolume.has(book.volume)) byVolume.set(book.volume, []);
      byVolume.get(book.volume).push(book);
    });

    const ownedVolumes = [...byVolume.keys()].sort((a, b) => a - b);
    if (ownedVolumes.length < 2 || ownedVolumes[0] !== 1) return;
    checkedSeriesCount += 1;

    const ownedMaxVolume = ownedVolumes[ownedVolumes.length - 1];
    const missingVolumes = [];
    for (let volume = 1; volume < ownedMaxVolume; volume++) {
      if (!byVolume.has(volume)) missingVolumes.push(volume);
    }

    const duplicateVolumes = [];
    byVolume.forEach((books, volume) => {
      if (!Array.isArray(books) || books.length < 2) return;

      const titleCounts = new Map();
      books.forEach(book => {
        const normalizedTitle = String(book.title || '')
          .normalize('NFKC')
          .replace(/\u00A0/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        if (normalizedTitle) {
          titleCounts.set(normalizedTitle, (titleCounts.get(normalizedTitle) || 0) + 1);
        }
        book.duplicateTitleKey = normalizedTitle;
      });

      // 同じ巻数でも、上下分冊・特装版・派生シリーズは別物になり得る。
      // 完全同名のものだけを、重複候補として控えめに拾う。
      // ISBNだけの一致は、本と同梱特典が別行になっている場合があるため使わない。
      const duplicateBooks = books.filter(book => {
        const titleKey = String(book.duplicateTitleKey || '');
        return titleKey && titleCounts.get(titleKey) > 1;
      });
      books.forEach(book => {
        delete book.duplicateTitleKey;
      });
      if (duplicateBooks.length < 2) return;

      duplicateVolumes.push({
        volume,
        count: duplicateBooks.length,
        titles: duplicateBooks.map(book => book.title)
      });
    });

    if (!missingVolumes.length && !duplicateVolumes.length) return;

    const sourceBook = group.books.find(book => book.volume === 1) || group.books[0];
    missingVolumeCount += missingVolumes.length;
    duplicateVolumeCount += duplicateVolumes.length;

    issues.push({
      seriesKeyAuto: group.key,
      title: group.seriesSearchTitle || sourceBook.title || 'シリーズ',
      seriesCount: Number(group.seriesCount || group.books.length),
      ownedBookCount: group.books.length,
      ownedMaxVolume,
      ownedVolumes,
      missingVolumes,
      duplicateVolumes,
      sourceBook: {
        rowIndex: sourceBook.rowIndex,
        title: sourceBook.title,
        isbn: sourceBook.isbn,
        fallbackImg: sourceBook.fallbackImg,
        isSensitive: Boolean(sourceBook.isSensitive),
        seriesKeyAuto: group.key,
        seriesCount: Number(group.seriesCount || group.books.length),
        seriesSearchTitle: group.seriesSearchTitle || sourceBook.title || '',
        isExtraSeries: false,
        volume: sourceBook.volume,
        detailLoaded: false
      }
    });
  });

  issues.sort((a, b) => {
    const aMissing = a.missingVolumes.length ? 0 : 1;
    const bMissing = b.missingVolumes.length ? 0 : 1;
    if (aMissing !== bMissing) return aMissing - bMissing;
    return String(a.title || '').localeCompare(String(b.title || ''), 'ja');
  });

  return {
    checkedSeriesCount,
    issueSeriesCount: issues.length,
    missingSeriesCount: issues.filter(issue => issue.missingVolumes.length > 0).length,
    missingVolumeCount,
    duplicateSeriesCount: issues.filter(issue => issue.duplicateVolumes.length > 0).length,
    duplicateVolumeCount,
    issues
  };
}

function getSeriesInventoryStatus() {
  try {
    return buildSeriesInventoryStatus_(getLibraryDataset_());
  } catch (e) {
    console.error('getSeriesInventoryStatus error:', e);
    return {
      checkedSeriesCount: 0,
      issueSeriesCount: 0,
      missingSeriesCount: 0,
      missingVolumeCount: 0,
      duplicateSeriesCount: 0,
      duplicateVolumeCount: 0,
      issues: []
    };
  }
}

function buildSeriesDisplayTitle_(title) {
  if (!title) return '';

  let t = extractPrimarySeriesTitle_(title);

  t = String(t).normalize('NFKC').trim();

  // 末尾の版種・特典語を除去
  t = t.replace(/\s*(特装版|限定版|通常版|小冊子付き|ドラマCD付き|CD付き|Blu-ray付き|DVD付き|フィギュア付き|特典付き)\s*$/i, '');

  // 末尾の巻数表現を除去
  t = t.replace(/\s*第\s*\d+\s*巻\s*$/i, '');
  t = t.replace(/\s*\d+\s*巻\s*$/i, '');
  t = t.replace(/\s*[\(\（]\s*\d+\s*[\)\）]\s*$/i, '');
  t = t.replace(/\s+\d+\s*$/i, '');

  // 語尾ドット除去
  t = t.replace(/[\.．。]+$/g, '');

  // 空白整理
  t = t.replace(/\s+/g, ' ').trim();

  return t;
}





/**
 * 外部検索に使うシリーズ名をタイトルから生成する。
 * generateSeriesKeyAuto と同系統の巻数除去を行うが、カタカナ→ひらがな変換はしない。
 *
 * @param {string} title
 * @returns {string}
 */
function buildSeriesSearchTitle_(title) {
  if (!title) return '';

  let t = extractPrimarySeriesTitle_(title);

  t = String(t).normalize('NFKC');
  t = t.replace(/　/g, ' ');
  t = t.trim();

  // 版種・付属品系の語を除去
  t = t.replace(
    /(特装版|限定版|通常版|小冊子付き|ドラマCD付き|CD付き|Blu-ray付き|DVD付き|フィギュア付き|特典付き)/gi,
    ''
  );

  // 巻数・号数・集数などの末尾除去
  t = t.replace(/\s*第\s*\d+\s*巻\s*.*$/i, '');
  t = t.replace(/\s*第\s*\d+\s*集\s*.*$/i, '');

  t = t.replace(/\s*[〈<]\s*\d+\s*[〉>]\s*.*$/i, '');
  t = t.replace(/\s*[〈<]\s*第?\s*[一二三四五六七八九十百千〇零\d]+\s*集\s*[〉>]\s*.*$/i, '');

  t = t.replace(/\s*\d+\s*巻\s*.*$/i, '');
  t = t.replace(/\s*[\(\（]\s*\d+\s*[\)\）]\s*.*$/i, '');

  t = t.replace(/\s+v(?:ol(?:ume)?\.?|\.?)\s*\d+\s*.*$/i, '');
  t = t.replace(/\s*#\s*\d+\s*.*$/i, '');
  t = t.replace(/\s*×\s*\d+\s*.*$/i, '');

  t = t.replace(/\s*[上中下]\s*巻\s*.*$/i, '');
  t = t.replace(/\s+[上中下]\s*$/i, '');

  t = t.replace(/\s+\d+\s*.*$/i, '');

  // 語尾のドットと区切り記号を整理。ただし No.6 / D.Gray-man などの中間ドットは残す。
  t = t.replace(/[\.．。]+$/g, '');
  t = t.replace(/\s*[:：]\s*$/g, '');
  t = t.replace(/\s+/g, ' ').trim();

  return t;
}

/**
 * 同一シリーズ内のタイトル群から外部検索向けシリーズ名を選ぶ。
 * @param {string[]} titles
 * @returns {string}
 */
function chooseSeriesSearchTitle_(titles) {
  const candidates = (Array.isArray(titles) ? titles : [])
    .map(title => buildSeriesSearchTitle_(title))
    .map(title => String(title || '').trim())
    .filter(title => title !== '');

  if (!candidates.length) return '';

  const unique = Array.from(new Set(candidates));
  unique.sort((a, b) => {
    const aLen = a.replace(/\s/g, '').length;
    const bLen = b.replace(/\s/g, '').length;
    if (aLen !== bLen) return aLen - bLen;
    return a.length - b.length;
  });

  return unique[0] || '';
}

/**
 * 本ごとの外部検索リンクを構築する。
 * 複数巻シリーズかつ __extra__ でなければシリーズ検索名を優先する。
 *
 * @param {string} title
 * @param {string} seriesSearchTitle
 * @param {number} seriesCount
 * @param {boolean} isExtraSeries
 * @returns {{googleUrl:string,bellUrl:string,amazonUrl:string}}
 */
function buildBookSearchLinks_(title, seriesSearchTitle, seriesCount, isExtraSeries) {
  const useSeriesTitle = Number(seriesCount || 0) >= 2 && !isExtraSeries && String(seriesSearchTitle || '').trim();
  const searchTitle = useSeriesTitle ? String(seriesSearchTitle).trim() : String(title || '').trim();
  return buildSeriesSearchLinks_(searchTitle);
}

function buildSeriesMaxVolumeMap_(dataset) {
  const map = new Map();
  const list = (dataset && Array.isArray(dataset.index)) ? dataset.index : [];

  list.forEach(item => {
    const key = item && item.seriesKeyAuto;
    const vol = item && item.volume;

    if (!key || !vol) return;

    const current = map.get(key) || 0;
    if (vol > current) {
      map.set(key, vol);
    }
  });

  return map;
}


function getSeriesCandidateList_(dataset) {
  const list = (dataset && Array.isArray(dataset.index)) ? dataset.index : [];
  const map = new Map();

  list.forEach(item => {
    if (!item || !item.seriesKeyAuto || !item.isMainVolume) return;

    const current = map.get(item.seriesKeyAuto);
    const volume = Number(item.volume || 0);

    if (!current || volume > current.latestOwnedVolume) {
      const seriesDisplayTitle = item.seriesDisplayTitle || '';

      map.set(item.seriesKeyAuto, {
        seriesKeyAuto: item.seriesKeyAuto,
        seriesDisplayTitle,
        latestOwnedVolume: volume,
        ownedMaxVolume: Number(item.ownedMaxVolume || 0),
        publisher: item.publisher || '',
        links: buildSeriesSearchLinks_(seriesDisplayTitle)
      });
    }
  });

  return [...map.values()];
}

function buildSeriesSearchLinks_(title) {
  const q = encodeURIComponent(String(title || '').trim());
  return {
    googleUrl : `https://www.google.com/search?q=${q}%20新刊%20発売日`,
    bellUrl   : `https://alert.shop-bell.com/search/?Books=1&BrowseNode=&Title=${q}`,
    amazonUrl : `https://www.amazon.co.jp/s?k=${q}&i=stripbooks`
  };
}

/**
 * キャッシュ付きで検索用データセットを取得
 * @returns {{
 *   rows: string[][],
 *   index: Object[],
 *   suggest: Object,
 *   advancedOptions: Object
 * }}
 */
function getLibraryDataset_(perf, onMiss) {
  const cacheKey = CACHE_CONFIG.LIBRARY_DATASET_KEY;
  return getOrBuildCachedDataset_(
    cacheKey,
    isLibraryDatasetValid_,
    perf ? () => buildLibraryDataset_(perf) : buildLibraryDataset_,
    perf,
    onMiss
  );
}

function isLibraryDatasetValid_(dataset) {
  return Boolean(
    dataset &&
    Array.isArray(dataset.rows) &&
    Array.isArray(dataset.index) &&
    dataset.suggest &&
    dataset.advancedOptions &&
    dataset.rows.length > 0 &&
    dataset.index.length === dataset.rows.length &&
    dataset.index.every(idx =>
      idx &&
      typeof idx.searchKey === 'string' &&
      typeof idx.seriesDisplayTitle === 'string' &&
      typeof idx.seriesSearchTitle === 'string' &&
      typeof idx.seriesCount === 'number' &&
      (idx.seriesOrder === null || (typeof idx.seriesOrder === 'number' && Number.isFinite(idx.seriesOrder))) &&
      typeof idx.links === 'object'
    )
  );
}

/**
 * 互換API: 旧来のタイトル/作者検索。
 * 現行Web画面は searchBooksSimple / searchBooksAdvanced を使う。
 *
 * 第1引数: タイトル/読み仮名
 * 第2引数: 作者
 */
function searchBooks(title, author) {
  try {
    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    if (!rows.length) return [];

    const nTitle = normalizeKana(title || '');
    const nAuthor = normalizeKana(author || '');

    const matchedRows = [];
    const matchedIndex = [];

    for (let i = 0; i < rows.length; i++) {
      const idx = index[i] || { title: '', yomi: '', author: '' };

      let titleMatch = false;
      if (nTitle) {
        titleMatch =
          (idx.title && idx.title.includes(nTitle)) ||
          (idx.yomi && idx.yomi.includes(nTitle));
      } else {
        titleMatch = true;
      }

      let authorMatch = false;
      if (nAuthor) {
        authorMatch = !!(idx.author && idx.author.includes(nAuthor));
      } else {
        authorMatch = true;
      }

      if (titleMatch && authorMatch) {
        matchedRows.push(rows[i]);
        matchedIndex.push(idx);
      }
    }

    return mapRowsToBooks_(matchedRows, matchedIndex);
  } catch (e) {
    console.error('searchBooks error:', e);
    return [];
  }
}

/**
 * 現行WebアプリAPI: 通常検索。
 * キーワードをタイトル・読み仮名・作者に対して部分一致
 * @param {string} keyword
 * @returns {Object[]}
 */
function searchBooksSimple(keyword, perf) {
  try {
    const dataset = getLibraryDataset_(perf);
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    if (perf) perf.sourceCount = rows.length;

    if (!rows.length) {
      if (perf) perf.resultCount = 0;
      return [];
    }

    const filterStartedAt = Date.now();
    const matchesKeyword = librarySearchMatcher_.prepareKeyword(keyword);
    if (!matchesKeyword) {
      addWebAppPerfDuration_(perf, 'filterMs', filterStartedAt);
      const mapStartedAt = Date.now();
      const allBooks = mapRowsToBooks_(rows, index, { compact: true, rowOffset: 0 });
      addWebAppPerfDuration_(perf, 'mapMs', mapStartedAt);
      if (perf) perf.resultCount = allBooks.length;
      return allBooks;
    }

    const matchedRows = [];
    const matchedIndex = [];
    const matchedRowIndexes = [];

    for (let i = 0; i < rows.length; i++) {
      const idx = index[i] || { title: '', yomi: '', searchKey: '' };

      if (matchesKeyword(idx)) {
        matchedRows.push(rows[i]);
        matchedIndex.push(idx);
        matchedRowIndexes.push(i);
      }
    }

    addWebAppPerfDuration_(perf, 'filterMs', filterStartedAt);
    const mapStartedAt = Date.now();
    const books = mapRowsToBooks_(matchedRows, matchedIndex, {
      compact: matchedRows.length > 80,
      rowIndexes: matchedRowIndexes
    });
    addWebAppPerfDuration_(perf, 'mapMs', mapStartedAt);
    if (perf) perf.resultCount = books.length;
    return books;
  } catch (e) {
    console.error('searchBooksSimple error:', e);
    throw e;
  }
}

/**
 * 現行WebアプリAPI: ランダム表示。
 * 全件返却せず、サーバー側で重複なしランダム抽出した件数だけ返す
 * @param {number} count
 * @returns {Object[]}
 */
function getRandomBooks(count, perf) {
  try {
    const dataset = getLibraryDataset_(perf);
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    if (perf) perf.sourceCount = rows.length;

    if (!rows.length) {
      if (perf) perf.resultCount = 0;
      return [];
    }

    const n = normalizeWebAppApiInteger_(count, {
      fallback: 10,
      min: 0,
      max: Math.min(WEBAPP_API_LIMITS_.RANDOM_MAX_COUNT, rows.length)
    });

    if (n <= 0) {
      if (perf) perf.resultCount = 0;
      return [];
    }

    const pickStartedAt = Date.now();
    const used = new Set();
    const pickedRows = [];
    const pickedIndex = [];

    while (pickedRows.length < n) {
      const i = Math.floor(Math.random() * rows.length);
      if (used.has(i)) continue;

      used.add(i);
      pickedRows.push(rows[i]);
      pickedIndex.push(index[i] || {});
    }

    addWebAppPerfDuration_(perf, 'pickMs', pickStartedAt);
    const mapStartedAt = Date.now();
    const books = mapRowsToBooks_(pickedRows, pickedIndex);
    addWebAppPerfDuration_(perf, 'mapMs', mapStartedAt);
    if (perf) perf.resultCount = books.length;
    return books;
  } catch (e) {
    console.error('getRandomBooks error:', e);
    throw e;
  }
}

/**
 * 現行WebアプリAPI: 詳細検索。
 * 文字入力欄は部分一致
 * ドロップダウンは完全一致
 * すべてAND
 */
function searchBooksAdvanced(
  keyword, title, yomi, author, publisher, story, theme, mood, status,
  releasedFromYear, releasedFromMonth, releasedToYear, releasedToMonth, media
) {
  try {
    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    if (!rows.length) return [];

    const criteria = buildServerSearchCriteria_(
      keyword, title, yomi, author, publisher, story, theme, mood, status,
      releasedFromYear, releasedFromMonth, releasedToYear, releasedToMonth, media
    );
    const matchedRows = [];
    const matchedIndex = [];
    const matchedRowIndexes = [];

    for (let i = 0; i < rows.length; i++) {
      const idx = index[i] || getDefaultSearchIndexItem_();
      if (matchesSearchCriteria_(idx, criteria)) {
        matchedRows.push(rows[i]);
        matchedIndex.push(idx);
        matchedRowIndexes.push(i);
      }
    }

    return mapRowsToBooks_(matchedRows, matchedIndex, {
      compact: matchedRows.length > 80,
      rowIndexes: matchedRowIndexes
    });
  } catch (e) {
    console.error('searchBooksAdvanced error:', e);
    throw e;
  }
}

/**
 * 互換API: サジェスト単体取得。
 * 現行Web画面は getInitialSearchData で初期データとしてまとめて取得する。
 */
function getSuggestData() {
  try {
    const dataset = getLibraryDataset_();
    return buildSuggestDataPayload_(dataset);
  } catch (e) {
    console.error('getSuggestData error:', e);
    return buildEmptySuggestData_();
  }
}

/**
 * 互換API: 全件取得。
 * 現行Web画面の本棚全件表示は searchBooksSimple('') を使う。
 */
function getAllBooks() {
  try {
    const dataset = getLibraryDataset_();
    return mapRowsToBooks_(dataset.rows || [], dataset.index || [], {
      compact: true,
      rowOffset: 0
    });
  } catch (e) {
    console.error('getAllBooks error:', e);
    return [];
  }
}

/**
 * PWA本棚表示向けの軽量全件取得。
 * 全件JSONPで落ちないよう、棚表示に必要な最小項目だけ返す。
 */
function getBookshelfBooks() {
  try {
    const dataset = getBookshelfLiteDataset_();
    return dataset.books || [];
  } catch (e) {
    console.error('getBookshelfBooks error:', e);
    throw e;
  }
}

function getBookshelfBooksChunk(offset, limit) {
  try {
    const dataset = getBookshelfLiteDataset_();
    const books = dataset.books || [];
    const total = books.length;
    const start = normalizeWebAppApiInteger_(offset, {
      fallback: 0,
      min: 0,
      max: total
    });
    const size = normalizeWebAppApiInteger_(limit, {
      fallback: WEBAPP_API_LIMITS_.SHELF_CHUNK_DEFAULT_LIMIT,
      min: 1,
      max: WEBAPP_API_LIMITS_.SHELF_CHUNK_MAX_LIMIT
    });
    const end = Math.min(start + size, total);

    return {
      books: books.slice(start, end),
      total,
      offset: start,
      nextOffset: end,
      done: end >= total
    };
  } catch (e) {
    console.error('getBookshelfBooksChunk error:', e);
    return {
      books: [],
      total: 0,
      offset: normalizeWebAppApiInteger_(offset, { fallback: 0, min: 0 }),
      nextOffset: normalizeWebAppApiInteger_(offset, { fallback: 0, min: 0 }),
      done: true,
      error: e && e.message ? e.message : String(e)
    };
  }
}

function getBookDetailByRowIndex(rowIndex) {
  try {
    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];
    const targetIndex = Math.floor(Number(rowIndex));

    if (!Number.isFinite(targetIndex) || targetIndex < 0 || targetIndex >= rows.length) {
      throw new Error(`Invalid book row index: ${rowIndex}`);
    }

    const books = mapRowsToBooks_(
      [rows[targetIndex]],
      [index[targetIndex] || {}],
      { includeImages: false, rowOffset: targetIndex }
    );

    return books[0] || null;
  } catch (e) {
    console.error('getBookDetailByRowIndex error:', e);
    return null;
  }
}

function findBookRowIndexById_(rows, bookId) {
  const normalizedId = normalizeBookUuid_(bookId);
  if (!isValidBookUuid_(normalizedId)) return -1;

  for (let i = 0; i < rows.length; i++) {
    if (normalizeBookUuid_(rows[i] && rows[i][CONFIG.IDX.BOOK_UUID]) === normalizedId) {
      return i;
    }
  }
  return -1;
}

function getBookDetailById(bookId) {
  try {
    const normalizedId = normalizeBookUuid_(bookId);
    if (!isValidBookUuid_(normalizedId)) {
      throw new Error(`Invalid book ID: ${bookId}`);
    }

    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];
    const targetIndex = findBookRowIndexById_(rows, normalizedId);
    if (targetIndex < 0) return null;

    return mapRowsToBooks_(
      [rows[targetIndex]],
      [index[targetIndex] || {}],
      { includeImages: false, rowOffset: targetIndex }
    )[0] || null;
  } catch (e) {
    console.error('getBookDetailById error:', e);
    return null;
  }
}

function parseBookDetailRowIndexes_(rowIndexes) {
  const seen = {};
  return String(rowIndexes || '')
    .split(/[,\s]+/)
    .map(value => Math.floor(Number(value)))
    .filter(value => Number.isFinite(value) && value >= 0)
    .filter(value => {
      if (seen[value]) return false;
      seen[value] = true;
      return true;
    })
    .slice(0, WEBAPP_API_LIMITS_.BOOK_DETAIL_BATCH_MAX);
}

function getBookDetailsByRowIndexes(rowIndexes) {
  try {
    const targets = parseBookDetailRowIndexes_(rowIndexes);
    if (!targets.length) return [];

    const dataset = getLibraryDataset_();
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    return targets
      .filter(targetIndex => targetIndex < rows.length)
      .map(targetIndex => {
        return mapRowsToBooks_(
          [rows[targetIndex]],
          [index[targetIndex] || {}],
          { includeImages: false, rowOffset: targetIndex }
        )[0] || null;
      })
      .filter(Boolean);
  } catch (e) {
    console.error('getBookDetailsByRowIndexes error:', e);
    return [];
  }
}

function parseBookDetailIds_(bookIds) {
  const seen = {};
  return String(bookIds || '')
    .split(/[,\s]+/)
    .map(normalizeBookUuid_)
    .filter(isValidBookUuid_)
    .filter(value => {
      if (seen[value]) return false;
      seen[value] = true;
      return true;
    })
    .slice(0, WEBAPP_API_LIMITS_.BOOK_DETAIL_BATCH_MAX);
}

function getBookDetailsByIds(bookIds, perf) {
  try {
    const targets = parseBookDetailIds_(bookIds);
    if (!targets.length) return [];

    const dataset = getLibraryDataset_(perf);
    const rows = dataset.rows || [];
    const index = dataset.index || [];
    const rowIndexById = {};
    if (perf) {
      perf.sourceCount = rows.length;
      perf.targetCount = targets.length;
    }
    const idMapStartedAt = perf ? Date.now() : 0;

    rows.forEach((row, rowIndex) => {
      const bookId = normalizeBookUuid_(row && row[CONFIG.IDX.BOOK_UUID]);
      if (isValidBookUuid_(bookId) && rowIndexById[bookId] === undefined) {
        rowIndexById[bookId] = rowIndex;
      }
    });

    if (perf) addWebAppPerfDuration_(perf, 'detailIdMapMs', idMapStartedAt);
    const detailMapStartedAt = perf ? Date.now() : 0;
    const books = targets
      .map(bookId => rowIndexById[bookId])
      .filter(rowIndex => rowIndex !== undefined)
      .map(rowIndex => mapRowsToBooks_(
        [rows[rowIndex]],
        [index[rowIndex] || {}],
        { includeImages: false, rowOffset: rowIndex }
      )[0] || null)
      .filter(Boolean);
    if (perf) addWebAppPerfDuration_(perf, 'detailMapMs', detailMapStartedAt);
    if (perf) perf.resultCount = books.length;
    return books;
  } catch (e) {
    console.error('getBookDetailsByIds error:', e);
    return [];
  }
}

/**
 * 現行WebアプリAPI: 同一 series_key_auto の本を目録順で返す。
 * @param {string} seriesKeyAuto
 * @returns {Object[]}
 */
function getBooksBySeriesKey(seriesKeyAuto, perf) {
  try {
    const key = String(seriesKeyAuto || '').trim();
    if (!key) return [];

    const dataset = getLibraryDataset_(perf);
    const rows = dataset.rows || [];
    const index = dataset.index || [];

    const matchedRows = [];
    const matchedIndex = [];
    const matchedRowIndexes = [];
    const filterStartedAt = Date.now();
    if (perf) perf.sourceCount = rows.length;

    for (let i = 0; i < index.length; i++) {
      const idx = index[i] || {};
      if (String(idx.seriesKeyAuto || '') !== key) continue;

      matchedRows.push(rows[i]);
      matchedIndex.push(idx);
      matchedRowIndexes.push(i);
    }

    addWebAppPerfDuration_(perf, 'filterMs', filterStartedAt);
    const mapStartedAt = Date.now();
    const books = mapRowsToBooks_(matchedRows, matchedIndex, { rowIndexes: matchedRowIndexes });
    addWebAppPerfDuration_(perf, 'mapMs', mapStartedAt);
    if (perf) perf.resultCount = books.length;
    return books;
  } catch (e) {
    console.error('getBooksBySeriesKey error:', e);
    throw e;
  }
}

const WEBAPP_JSONP_CALLBACK_PATTERN_ = /^[A-Za-z_$][0-9A-Za-z_$]*(?:\.[A-Za-z_$][0-9A-Za-z_$]*)*$/;
const WEBAPP_JSONP_DEFAULT_CALLBACK_ = '__shumiLibraryJsonpCallback';
const PUBLIC_WEBAPP_JSONP_API_HANDLERS_ = Object.freeze({
  initial: (params, perf) => getInitialSearchDataForPwa_(perf),
  libraryRevision: () => getLibraryDatasetRevisionForPwa_(),
  localIndex: (params, perf) => getLocalLibraryIndexForPwa_(perf, params),
  suggest: () => getSuggestData(),
  advancedOptions: () => getAdvancedSearchOptions(),
  previewIndex: () => [],
  countPreview: params => countPreviewMatchesAuthoritative(
    params.keyword,
    params.detailTitle,
    params.detailYomi,
    params.detailAuthor,
    params.detailPublisher,
    params.detailStory,
    params.detailTheme,
    params.detailMood,
    params.detailStatus,
    params.detailReleasedFromYear,
    params.detailReleasedFromMonth,
    params.detailReleasedToYear,
    params.detailReleasedToMonth,
    params.detailMedia
  ),
  searchSimple: (params, perf) => searchBooksSimple(params.keyword || '', perf),
  searchAdvanced: params => searchBooksAdvanced(
    params.keyword,
    params.detailTitle,
    params.detailYomi,
    params.detailAuthor,
    params.detailPublisher,
    params.detailStory,
    params.detailTheme,
    params.detailMood,
    params.detailStatus,
    params.detailReleasedFromYear,
    params.detailReleasedFromMonth,
    params.detailReleasedToYear,
    params.detailReleasedToMonth,
    params.detailMedia
  ),
  random: (params, perf) => getRandomBooks(params.count || 10, perf),
  shelf: () => getBookshelfBooks(),
  shelfChunk: params => getBookshelfBooksChunk(params.offset, params.limit),
  bookDetailById: params => getBookDetailById(params.bookId || params.id || ''),
  bookDetailsByIds: (params, perf) => getBookDetailsByIds(params.bookIds || params.ids || '', perf),
  bookDetail: params => getBookDetailByRowIndex(params.rowIndex),
  bookDetails: params => getBookDetailsByRowIndexes(params.rowIndexes || params.rowIndexesCsv || ''),
  seriesStatus: () => getSeriesInventoryStatus(),
  series: (params, perf) => getBooksBySeriesKey(params.seriesKeyAuto || params.seriesKey || '', perf)
});

/**
 * JSONP APIまたはWebアプリHTML入口。
 *
 * `api` パラメータがある場合はGitHub Pages版PWA向けの読み取りAPIとして動作する。
 * `api` がない従来アクセスでは、これまでどおりGAS版HTMLを返す。
 */
function doGet(e) {
  const params = e && e.parameter ? e.parameter : {};
  const apiName = String(params.api || '').trim();

  if (params.transport === 'apiFrame') {
    return handlePublicApiFrameRequest_(apiName, params);
  }

  if (apiName === 'libraryRevision' && params.transport === 'revisionFrame') {
    return handleLibraryRevisionFrameRequest_(params);
  }

  if (apiName) {
    return handleWebAppJsonpRequest_(apiName, params);
  }

  return HtmlService.createTemplateFromFile('index').evaluate();
}

/** Read-only revision backup without ContentService's single-use redirect. */
function handleLibraryRevisionFrameRequest_(params) {
  const nonce = String(params.nonce || '');
  if (!/^[0-9a-f]{32}$/i.test(nonce)) {
    return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><title>Invalid request</title>');
  }
  const startedAt = Date.now();
  const perf = String(params.perf || '') === '1' ? {
    version: 2,
    serverStartedAtEpochMs: startedAt,
    serverStartedAt: new Date(startedAt).toISOString()
  } : null;
  let envelope;
  try {
    envelope = { ok: true, data: getLibraryDatasetRevisionForPwa_(), error: null };
  } catch (error) {
    envelope = { ok: false, data: null, error: { api: 'libraryRevision', message: 'Revision request failed' } };
  }
  if (perf) {
    const readyAt = Date.now();
    perf.serverResponseReadyAtEpochMs = readyAt;
    perf.serverResponseReadyAt = new Date(readyAt).toISOString();
    perf.serverMs = Math.max(0, readyAt - startedAt);
    envelope.perf = perf;
  }
  return createPublicApiFrameHtmlOutput_({
    kind: 'SHUMI_LIBRARY_REVISION_FRAME_V1', nonce, envelope
  });
}

/** Use the same existing public read-only whitelist; private RPCs are never dispatched. */
function handlePublicApiFrameRequest_(apiName, params) {
  const nonce = String(params.nonce || '');
  if (!/^[0-9a-f]{32}$/i.test(nonce) ||
      !Object.prototype.hasOwnProperty.call(PUBLIC_WEBAPP_JSONP_API_HANDLERS_, apiName)) {
    return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><title>Invalid request</title>');
  }
  const startedAt = Date.now();
  const perf = String(params.perf || '') === '1' ? {
    version: 2,
    serverStartedAtEpochMs: startedAt,
    serverStartedAt: new Date(startedAt).toISOString()
  } : null;
  let envelope;
  try {
    envelope = { ok: true, data: dispatchWebAppJsonpApi_(apiName, decodeWebAppJsonpParams_(params), perf), error: null };
  } catch (error) {
    envelope = { ok: false, data: null, error: { api: apiName, message: 'API request failed' } };
  }
  if (perf) {
    const readyAt = Date.now();
    perf.serverResponseReadyAtEpochMs = readyAt;
    perf.serverResponseReadyAt = new Date(readyAt).toISOString();
    perf.serverMs = Math.max(0, readyAt - startedAt);
    envelope.perf = perf;
  }
  return createPublicApiFrameHtmlOutput_({ kind: 'SHUMI_LIBRARY_API_FRAME_V1', api: apiName, nonce, envelope });
}

function createPublicApiFrameHtmlOutput_(message) {
  const escapedMessage = JSON.stringify(message).replace(/[<>&\u2028\u2029]/g, character => ({
    '<': '\\u003c', '>': '\\u003e', '&': '\\u0026',
    '\u2028': '\\u2028', '\u2029': '\\u2029'
  })[character]);
  // Only this anonymous, read-only response is embeddable. No origin is taken from the URL.
  return HtmlService.createHtmlOutput('<!doctype html><html><head><meta charset="utf-8"></head><body><script>window.top.postMessage(' +
    escapedMessage + ',"https://nikoneco.github.io");</script></body></html>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/**
 * GitHub Pages版PWA向けJSONP APIを返す。
 * @param {string} apiName
 * @param {Object<string, string>} params
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function handleWebAppJsonpRequest_(apiName, params) {
  const serverStartedAt = Date.now();
  const callback = normalizeWebAppJsonpCallback_(params.callback);
  const decodedParams = decodeWebAppJsonpParams_(params || {});
  const perf = String(decodedParams.perf || '') === '1'
    ? {
        version: 2,
        serverStartedAtEpochMs: serverStartedAt,
        serverStartedAt: new Date(serverStartedAt).toISOString()
      }
    : null;
  const envelope = buildWebAppJsonpEnvelope_(apiName, decodedParams, perf);
  if (perf) {
    const serverResponseReadyAt = Date.now();
    perf.serverResponseReadyAtEpochMs = serverResponseReadyAt;
    perf.serverResponseReadyAt = new Date(serverResponseReadyAt).toISOString();
    perf.serverMs = Math.max(0, serverResponseReadyAt - serverStartedAt);
    envelope.perf = perf;
  }
  const initialSerializeStartedAt = perf ? Date.now() : 0;
  let body = `${callback}(${stringifyForJsonp_(envelope)});`;
  if (perf) {
    // First serialization only; excludes the diagnostic/character-count rewrites below.
    addWebAppPerfDuration_(perf, 'jsonpInitialSerializeMs', initialSerializeStartedAt);
    // 文字数自体をレスポンスへ含めるため、桁数が安定するまで再生成する。
    for (let i = 0; i < 4; i += 1) {
      const responseChars = body.length;
      if (perf.jsonpResponseChars === responseChars) break;
      perf.jsonpResponseChars = responseChars;
      body = `${callback}(${stringifyForJsonp_(envelope)});`;
    }
  }

  return ContentService
    .createTextOutput(body)
    .setMimeType(ContentService.MimeType.JAVASCRIPT);
}

/**
 * JSONPのURLパラメータを復元する。
 * PWA側は日本語検索語をURLへ直接載せず、`keywordB64` のようなBase64URL値で送る。
 * ここで `B64` 接尾辞を外した通常パラメータ名へ戻す。
 *
 * @param {Object<string, string>} params
 * @returns {Object<string, string>}
 */
function decodeWebAppJsonpParams_(params) {
  const decoded = {};
  const source = params || {};

  Object.keys(source).forEach(key => {
    decoded[key] = source[key];
  });

  Object.keys(source).forEach(key => {
    if (!/B64$/.test(key)) return;

    const targetKey = key.slice(0, -3);
    if (!targetKey) return;

    decoded[targetKey] = decodeWebAppJsonpBase64Url_(source[key]);
  });

  return decoded;
}

/**
 * @param {string} value
 * @returns {string}
 */
function decodeWebAppJsonpBase64Url_(value) {
  try {
    const bytes = Utilities.base64DecodeWebSafe(String(value || ''));
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  } catch (e) {
    console.error('decodeWebAppJsonpBase64Url_ error:', e);
    return '';
  }
}

/**
 * JSONP内で安全に埋め込めるJSON文字列を返す。
 * @param {*} value
 * @returns {string}
 */
function stringifyForJsonp_(value) {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * @param {*} callback
 * @returns {string}
 */
function normalizeWebAppJsonpCallback_(callback) {
  const name = String(callback || '').trim();
  return WEBAPP_JSONP_CALLBACK_PATTERN_.test(name)
    ? name
    : WEBAPP_JSONP_DEFAULT_CALLBACK_;
}

/**
 * @param {string} apiName
 * @param {Object<string, string>} params
 * @returns {{ok:boolean,data:*,error:Object|null}}
 */
function buildWebAppJsonpEnvelope_(apiName, params, perf) {
  try {
    return {
      ok: true,
      data: dispatchWebAppJsonpApi_(apiName, params, perf),
      error: null
    };
  } catch (e) {
    console.error('buildWebAppJsonpEnvelope_ error:', e);
    return {
      ok: false,
      data: null,
      error: {
        message: e && e.message ? e.message : 'API request failed',
        api: String(apiName || '')
      }
    };
  }
}

/**
 * @param {string} apiName
 * @param {Object<string, string>} params
 * @returns {*}
 */
function dispatchWebAppJsonpApi_(apiName, params, perf) {
  const normalizedApiName = String(apiName || '').trim();
  const handler = PUBLIC_WEBAPP_JSONP_API_HANDLERS_[normalizedApiName];
  if (typeof handler !== 'function') {
    throw new Error(`Unknown API: ${apiName}`);
  }
  return handler(params || {}, perf || null);
}





/** Apps Scriptエディタ手動実行専用 / debug */

function debugWebAppApiRegistry_() {
  Logger.log(JSON.stringify(WEB_APP_API_REGISTRY_, null, 2));
}

function debugSeriesMap_(){
  const ds = getLibraryDataset_();
  const map = buildSeriesMaxVolumeMap_(ds);
  Logger.log([...map.entries()].slice(0,30));
}
function debugOwnedMaxVolume_() {
  const ds = getLibraryDataset_();
  Logger.log(ds.index.slice(0, 20).map(v => ({
    seriesKeyAuto: v.seriesKeyAuto,
    volume: v.volume,
    ownedMaxVolume: v.ownedMaxVolume
  })));
}
function debugSeriesCandidateList_() {
  const ds = getLibraryDataset_();
  const list = getSeriesCandidateList_(ds);
  Logger.log(list.slice(0, 30));
}
function debugSeriesCandidateLinks_() {
  const ds = getLibraryDataset_();
  const list = getSeriesCandidateList_(ds);
  Logger.log(list.slice(0, 10));
}
function debugFirstBookLinks_() {
  const ds = getLibraryDataset_();
  Logger.log(ds.index[0]);
}
