(function() {
  'use strict';

  const searchMatcher = window.ShumiLibrarySearchMatcher = (function createLibrarySearchMatcher_(normalize) {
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
})(function normalizeKana(str) {
  if (!str) return '';
  return str
    .toString()
    .normalize("NFKC")
    .replace(/[\u30a1-\u30f6]/g, s =>
      String.fromCharCode(s.charCodeAt(0) - 0x60)
    )
    .replace(/[\s【】「」『』（）()・:：\-–—~～・,，.。！？!?[\]{}]/g, '')
    .toLowerCase();
});
  const GAS_JSONP_ENDPOINT = "https://script.google.com/macros/s/AKfycbzAfn1SJqfKCRExekRlBMsbo9w4ZwcLNH_W6OJ-1ekS9LUJudAISNhtaGt6kPzAwEWYeQ/exec";
  const JSONP_TIMEOUT_MS = 60000;
  const SERIES_REQUEST_TIMEOUT_MS = 25000;
  const LOCAL_INDEX_DB_NAME = 'shumiLibrary.localIndex.v1';
  const LOCAL_INDEX_STORE_NAME = 'snapshots';
  const LOCAL_INDEX_ACTIVE_KEY = 'active';
  const LOCAL_INDEX_SCHEMA_VERSION = 7;
  const LOCAL_INDEX_CHECK_INTERVAL_MS = 15 * 60 * 1000;
  const LOCAL_INDEX_CHECK_THROTTLE_MS = 5 * 60 * 1000;
  const LOCAL_SEARCH_REFRESH_GRACE_MS = 250;
  const INITIAL_INDEX_SEARCH_BACKUP_MS = 3500;
  const LIBRARY_REVISION_HEDGE_DELAY_MS = 3000;

  const METHOD_CONFIG = {
    getInitialSearchData: { api: 'initial', argNames: [] },
    getLibraryDatasetRevisionForPwa_: { api: 'libraryRevision', argNames: [] },
    getLocalLibraryIndexForPwa_: { api: 'localIndex', argNames: ['ifRevision', 'ifVersion'] },
    getSuggestData: { api: 'suggest', argNames: [] },
    getAdvancedSearchOptions: { api: 'advancedOptions', argNames: [] },
    getPreviewIndex: { api: 'previewIndex', argNames: [] },
    countPreviewMatchesAuthoritative: {
      api: 'countPreview',
      argNames: [
        'keyword',
        'detailTitle',
        'detailYomi',
        'detailAuthor',
        'detailPublisher',
        'detailStory',
        'detailTheme',
        'detailMood',
        'detailStatus',
        'detailReleasedFromYear',
        'detailReleasedFromMonth',
        'detailReleasedToYear',
        'detailReleasedToMonth',
        'detailMedia'
      ]
    },
    searchBooksSimple: { api: 'searchSimple', argNames: ['keyword'] },
    searchBooksAdvanced: {
      api: 'searchAdvanced',
      argNames: [
        'keyword',
        'detailTitle',
        'detailYomi',
        'detailAuthor',
        'detailPublisher',
        'detailStory',
        'detailTheme',
        'detailMood',
        'detailStatus',
        'detailReleasedFromYear',
        'detailReleasedFromMonth',
        'detailReleasedToYear',
        'detailReleasedToMonth',
        'detailMedia'
      ]
    },
    getRandomBooks: { api: 'random', argNames: ['count'] },
    getAllBooks: { api: 'shelf', argNames: [] },
    getBookshelfBooks: { api: 'shelf', argNames: [] },
    getBookshelfBooksChunk: { api: 'shelfChunk', argNames: ['offset', 'limit'] },
    getBookDetailById: { api: 'bookDetailById', argNames: ['bookId'] },
    getBookDetailsByIds: { api: 'bookDetailsByIds', argNames: ['bookIds'] },
    getBookDetailByRowIndex: { api: 'bookDetail', argNames: ['rowIndex'] },
    getBookDetailsByRowIndexes: { api: 'bookDetails', argNames: ['rowIndexes'] },
    getSeriesInventoryStatus: { api: 'seriesStatus', argNames: [] },
    getBooksBySeriesKey: { api: 'series', argNames: ['seriesKeyAuto'], timeoutMs: SERIES_REQUEST_TIMEOUT_MS }
  };

  let requestSeq = 0;
  // A late downloaded script still resolves a callable after its request is removed.
  // Only live callbacks occupy the registry; abandoned requests leave no tombstones.
  const jsonpCallbacks = Object.create(null);
  const ignoreLateJsonp_ = function() {};
  window.__shumiLibraryJsonpCallbacks_ = new Proxy(jsonpCallbacks, {
    get: function(target, key) { return target[key] || ignoreLateJsonp_; }
  });
  const runnerState = {
    successHandler: null,
    failureHandler: null
  };

  function resetRunnerState_() {
    runnerState.successHandler = null;
    runnerState.failureHandler = null;
  }

  function createError_(message, code, details) {
    const error = new Error(message || '通信に失敗しました');
    error.code = code || 'JSONP_ERROR';
    if (details) error.details = details;
    return error;
  }

  function notifyFailure_(error) {
    if (error && error.code === 'TEST_SEARCH_FAILURE') return;
    if (window.ShumiLibraryPwa && typeof window.ShumiLibraryPwa.handleApiFailure === 'function') {
      window.ShumiLibraryPwa.handleApiFailure(error);
    }
  }

  function notifySuccess_() {
    if (window.ShumiLibraryPwa && typeof window.ShumiLibraryPwa.clearApiFailure === 'function') {
      window.ShumiLibraryPwa.clearApiFailure();
    }
  }

  function startPerf_(name, meta) {
    if (window.ShumiLibraryPwa && typeof window.ShumiLibraryPwa.perfStart === 'function') {
      return window.ShumiLibraryPwa.perfStart(name, meta);
    }
    return null;
  }

  function endPerf_(token, meta) {
    if (window.ShumiLibraryPwa && typeof window.ShumiLibraryPwa.perfEnd === 'function') {
      return window.ShumiLibraryPwa.perfEnd(token, meta);
    }
  }

  function invokeFailure_(handler, error) {
    notifyFailure_(error);
    if (typeof handler === 'function') {
      handler(error);
    }
  }

  function encodeParamValue_(value) {
    const utf8Binary = encodeURIComponent(String(value)).replace(/%([0-9A-F]{2})/g, function(match, hex) {
      return String.fromCharCode(parseInt(hex, 16));
    });

    return btoa(utf8Binary)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  function appendArgs_(params, argNames, args) {
    (argNames || []).forEach(function(name, index) {
      const value = args[index];
      if (value === undefined || value === null) return;
      params.set(name + 'B64', encodeParamValue_(value));
    });
  }

  function invokeRemoteJsonp_(methodName, args, successHandler, failureHandler, options) {
    const opt = options || {};
    let config = METHOD_CONFIG[methodName];
    if (methodName === 'searchBooksSimple' && !String(args[0] || '').trim()) {
      config = METHOD_CONFIG.getAllBooks;
      args = [];
    }
    if (!config) {
      invokeFailure_(
        failureHandler,
        createError_('未対応のAPIです: ' + methodName, 'UNSUPPORTED_API')
      );
      return;
    }

    if (config.api !== 'libraryRevision') {
      return invokeRemoteFrame_(methodName, config, args, successHandler, failureHandler, opt, false);
    }

    const perfToken = startPerf_(opt.perfName || ('api:' + config.api), {
      method: methodName,
      api: config.api,
      background: Boolean(opt.quiet)
    });

    if (navigator && navigator.onLine === false) {
      endPerf_(perfToken, { ok: false, code: 'OFFLINE' });
      const offlineError = createError_('端末がオフラインです。通信が戻ってから再試行してください。', 'OFFLINE');
      if (opt.quiet) {
        if (typeof failureHandler === 'function') failureHandler(offlineError);
      } else {
        invokeFailure_(failureHandler, offlineError);
      }
      return;
    }

    const callbackId = 'r' + Date.now() + '_' + (++requestSeq);
    const callbackName = '__shumiLibraryJsonpCallbacks_.' + callbackId;
    const params = new URLSearchParams();
    const script = document.createElement('script');
    const requestSentAtEpochMs = Date.now();
    let finished = false;
    let timeoutId = 0;

    params.set('api', config.api);
    params.set('callback', callbackName);
    params.set('rq', String(requestSentAtEpochMs));
    if (perfToken) params.set('perf', '1');
    appendArgs_(params, config.argNames, args);

    function cleanup_() {
      if (timeoutId) window.clearTimeout(timeoutId);
      timeoutId = 0;
      delete jsonpCallbacks[callbackId];
      script.onerror = null;
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
    }

    jsonpCallbacks[callbackId] = function(envelope) {
      if (finished) return;
      const callbackReceivedAtEpochMs = Date.now();
      finished = true;
      cleanup_();

      const serverPerf = envelope && envelope.perf && typeof envelope.perf === 'object'
        ? envelope.perf
        : undefined;
      const transportPerf = perfToken ? {
        requestSentAtEpochMs: requestSentAtEpochMs,
        requestSentAt: new Date(requestSentAtEpochMs).toISOString(),
        callbackReceivedAtEpochMs: callbackReceivedAtEpochMs,
        callbackReceivedAt: new Date(callbackReceivedAtEpochMs).toISOString(),
        callbackWaitMs: Math.max(0, callbackReceivedAtEpochMs - requestSentAtEpochMs),
        jsonpResponseChars: serverPerf && serverPerf.jsonpResponseChars !== undefined
          ? Number(serverPerf.jsonpResponseChars)
          : undefined
      } : undefined;

      if (transportPerf && serverPerf) {
        const serverStartedAtEpochMs = Number(serverPerf.serverStartedAtEpochMs);
        const serverResponseReadyAtEpochMs = Number(serverPerf.serverResponseReadyAtEpochMs);
        if (Number.isFinite(serverStartedAtEpochMs)) {
          transportPerf.beforeServerApproxMs = serverStartedAtEpochMs - requestSentAtEpochMs;
        }
        if (Number.isFinite(serverResponseReadyAtEpochMs)) {
          transportPerf.afterServerApproxMs = callbackReceivedAtEpochMs - serverResponseReadyAtEpochMs;
        }
      }

      if (!envelope || envelope.ok === false) {
        const errorInfo = envelope && envelope.error ? envelope.error : {};
        endPerf_(perfToken, {
          ok: false,
          code: errorInfo.code || 'API_ERROR',
          server: serverPerf,
          transport: transportPerf
        });
        const apiError = createError_(errorInfo.message || 'APIからエラーが返りました。', 'API_ERROR', errorInfo);
        if (opt.quiet) {
          if (typeof failureHandler === 'function') failureHandler(apiError);
        } else {
          invokeFailure_(failureHandler, apiError);
        }
        return;
      }

      endPerf_(perfToken, {
        ok: true,
        count: Array.isArray(envelope.data) ? envelope.data.length : undefined,
        server: serverPerf,
        transport: transportPerf
      });
      if (!opt.quiet) notifySuccess_();
      if (typeof successHandler === 'function') {
        successHandler(envelope.data, { source: 'remote' });
      }
    };

    timeoutId = window.setTimeout(function() {
      if (finished) return;
      finished = true;
      cleanup_();
      endPerf_(perfToken, { ok: false, code: 'TIMEOUT' });
      const timeoutError = createError_('通信がタイムアウトしました。時間を置いて再度お試しください。', 'TIMEOUT');
      if (opt.quiet) {
        if (typeof failureHandler === 'function') failureHandler(timeoutError);
      } else {
        invokeFailure_(failureHandler, timeoutError);
      }
    }, config.timeoutMs || JSONP_TIMEOUT_MS);

    script.async = true;
    script.src = GAS_JSONP_ENDPOINT + '?' + params.toString();
    script.onerror = function() {
      if (finished) return;
      finished = true;
      cleanup_();
      endPerf_(perfToken, { ok: false, code: 'SCRIPT_ERROR' });
      const scriptError = createError_('APIを読み込めませんでした。通信状態を確認してください。', 'SCRIPT_ERROR');
      if (opt.quiet) {
        if (typeof failureHandler === 'function') failureHandler(scriptError);
      } else {
        invokeFailure_(failureHandler, scriptError);
      }
    };

    document.head.appendChild(script);
    return function() {
      if (finished) return;
      finished = true;
      cleanup_();
      endPerf_(perfToken, { ok: false, code: 'CANCELLED' });
    };
  }

  let localIndexPayload = null;
  let localIndexRecords = [];
  let localIndexByBookId = new Map();
  let localIndexByRowIndex = new Map();
  const tagBookDetail = (function createBookDetailTagger_() {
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
})();

  // The content itself must agree with the active index. A server reply can
  // already belong to the next revision while a saved index is being checked.
  // null means use the old revision-only policy, never cross a revision.
  function matchBookDetail_(revision, detail) {
    if (!localIndexPayload || revision !== localIndexPayload.revision || !detail) return null;
    const record = localIndexByBookId.get(detail.bookId);
    if (record === null) return false; // The UUID appears in multiple rows.
    if (!record || !record.detailTag) return null;
    const { bookId, price, memo, summary } = detail;
    return typeof price === 'string' && typeof memo === 'string' && typeof summary === 'string' &&
      tagBookDetail(bookId, price, memo, summary) === record.detailTag;
  }
  let localIndexLoadPromise = null;
  let localIndexRefreshPromise = null;
  let localIndexRevisionRead = null;
  let localIndexLastCheckedAt = 0;
  let localIndexFreshnessState = 'unchecked';
  let localIndexKnownOutdated = false;
  let localIndexRefreshPhase = 'idle';
  let initialIndexDownloadStartedAt = 0;
  let localIndexForceDownloadRequested = false;
  let localIndexLastSuccessfulUpdateAt = '';
  let localIndexPersistenceState = 'unknown';
  let localIndexLastAcquisitionId = 0;
  let localIndexCurrentDownloadAcquisitionId = 0;
  let startupSync = { phase: 'loading', saved: false, done: false };

  function hasSearchSnapshot_() {
    return Boolean(localIndexPayload && String(localIndexPayload.revision || '').trim());
  }

  // Keep only the first refresh for the startup notice. The client can attach
  // after storage has opened, or before the load event starts the refresh.
  function reportStartupSync_(phase, done = false) {
    if (startupSync.done) return;
    startupSync = { phase, saved: hasSearchSnapshot_(), done };
    if (typeof document.dispatchEvent === 'function' && typeof window.CustomEvent === 'function') {
      document.dispatchEvent(new window.CustomEvent('shumi-library-startup-sync', { detail: startupSync }));
    }
  }

  function normalizeKanaLocal_(value) {
    return String(value || '').normalize('NFKC').toLowerCase()
      .replace(/[ァ-ヶ]/g, function(match) {
        return String.fromCharCode(match.charCodeAt(0) - 0x60);
      })
      .replace(/[\s【】「」『』（）()・:：\-–—~～・,，.。！？!?[\]{}]/g, '');
  }

  function parseBookContributorsLocal_(value) {
    const seen = new Set();
    return String(value == null ? '' : value).split('|').map(function(name) { return name.trim(); }).filter(function(name) {
      if (!name) return false;
      const key = normalizeKanaLocal_(name) || name;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function normalizeReleasedYmLocal_(year, month, isFrom) {
    if (!year) return 0;
    const value = (year + '-' + (month || (isFrom ? '01' : '12'))).trim().normalize('NFKC');
    const match = value.match(/^(\d{4})-(\d{2})$/);
    if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return 0;
    return Number(match[1]) * 100 + Number(match[2]);
  }

  function buildAdvancedCriteriaLocal_(args) {
    function valueAt_(index) {
      return String(args[index] || '').trim();
    }
    return {
      matchKeyword: searchMatcher.prepareKeyword(valueAt_(0)),
      matchTitle: searchMatcher.prepareTitle(valueAt_(1)),
      matchYomi: searchMatcher.prepareTitle(valueAt_(2)),
      author: normalizeKanaLocal_(valueAt_(3)),
      publisher: valueAt_(4),
      story: valueAt_(5),
      theme: valueAt_(6),
      mood: valueAt_(7),
      status: valueAt_(8),
      fromYm: normalizeReleasedYmLocal_(valueAt_(9), valueAt_(10), true),
      toYm: normalizeReleasedYmLocal_(valueAt_(11), valueAt_(12), false),
      media: valueAt_(13)
    };
  }

  function hasGenreSearchCriteriaLocal_(criteria) {
    return Boolean(
      String(criteria.story || '').trim() ||
      String(criteria.theme || '').trim() ||
      String(criteria.mood || '').trim() ||
      String(criteria.status || '').trim() ||
      String(criteria.media || '').trim()
    );
  }

  function hasExplicitSensitiveGenreSearchLocal_(criteria) {
    return String(criteria.theme || '').trim() === '18禁';
  }

  function isSensitiveSearchIndexItemLocal_(item) {
    if (item && item.isSensitive === true) return true;

    const genres = item && item.genres ? item.genres : {};
    return ['story', 'theme', 'mood', 'status', 'media'].some(function(category) {
      const values = Array.isArray(genres[category]) ? genres[category] : [];
      return values.some(function(value) { return String(value || '').trim() === '18禁'; });
    });
  }

  function matchesSensitiveGenrePolicyLocal_(item, criteria) {
    if (!isSensitiveSearchIndexItemLocal_(item)) return true;
    if (!hasGenreSearchCriteriaLocal_(criteria)) return true;
    return hasExplicitSensitiveGenreSearchLocal_(criteria);
  }

  function matchesAdvancedCriteriaLocal_(item, criteria) {
    const genres = item.genres || { story: [], theme: [], mood: [], status: [], media: [] };
    const releasedYm = Number(item.releasedYm || 0);
    return Boolean(
      (!criteria.matchKeyword || criteria.matchKeyword(item)) &&
      (!criteria.matchTitle || criteria.matchTitle(item)) &&
      (!criteria.matchYomi || criteria.matchYomi(item)) &&
      (!criteria.author || (item.author && item.author.includes(criteria.author)) ||
        (Array.isArray(item.contributors) && item.contributors.some(function(name) { return name.includes(criteria.author); }))) &&
      (!criteria.publisher || item.publisher === criteria.publisher) &&
      (!criteria.story || genres.story.includes(criteria.story)) &&
      (!criteria.theme || genres.theme.includes(criteria.theme)) &&
      (!criteria.mood || genres.mood.includes(criteria.mood)) &&
      (!criteria.status || genres.status.includes(criteria.status)) &&
      (!criteria.media || genres.media.includes(criteria.media)) &&
      matchesSensitiveGenrePolicyLocal_(item, criteria) &&
      (!criteria.fromYm || (releasedYm && releasedYm >= criteria.fromYm)) &&
      (!criteria.toYm || (releasedYm && releasedYm <= criteria.toYm))
    );
  }

  function buildGenreMetaLocal_(story, theme, mood, status, media) {
    const meta = [];
    [
      ['story', story],
      ['theme', theme],
      ['mood', mood],
      ['status', status],
      ['media', media]
    ].forEach(function(group) {
      (Array.isArray(group[1]) ? group[1] : []).forEach(function(name) {
        meta.push({ name: name, category: group[0] });
      });
    });
    return meta;
  }

  function convertLocalIndexPayload_(payload) {
    if (!payload || Number(payload.version) !== LOCAL_INDEX_SCHEMA_VERSION) {
      throw createError_('ローカル索引の形式が未対応です。', 'LOCAL_INDEX_VERSION');
    }
    if (!Array.isArray(payload.records) || typeof payload.revision !== 'string' ||
        !payload.revision.trim() || payload.revision === 'unavailable') {
      throw createError_('ローカル索引が壊れています。', 'LOCAL_INDEX_INVALID');
    }
    if (!payload.metadata || typeof payload.metadata !== 'object') {
      throw createError_('ローカル索引の検索候補が壊れています。', 'LOCAL_INDEX_METADATA_INVALID');
    }

    return payload.records.map(function(record) {
      if (!Array.isArray(record) || record.length < 33 ||
          !(record[32] === null || (typeof record[32] === 'number' && Number.isFinite(record[32])))) {
        throw createError_('ローカル索引のレコードが壊れています。', 'LOCAL_INDEX_RECORD_INVALID');
      }
      const story = Array.isArray(record[27]) ? record[27] : [];
      const theme = Array.isArray(record[28]) ? record[28] : [];
      const mood = Array.isArray(record[29]) ? record[29] : [];
      const status = Array.isArray(record[30]) ? record[30] : [];
      const media = Array.isArray(record[31]) ? record[31] : [];
      return {
        book: {
          rowIndex: Number(record[0]),
          bookId: String(record[1] || ''),
          detailLoaded: false,
          title: String(record[2] || ''),
          author: String(record[3] || ''),
          contributors: parseBookContributorsLocal_(record[3]),
          publisher: String(record[4] || ''),
          shelf: String(record[5] || ''),
          location: String(record[6] || ''),
          released: String(record[7] || ''),
          brand: String(record[8] || ''),
          isbn: String(record[9] || ''),
          yomi: String(record[10] || ''),
          genre: String(record[11] || ''),
          genreMeta: buildGenreMetaLocal_(story, theme, mood, status, media),
          seriesKeyAuto: String(record[12] || ''),
          seriesOrder: record[32],
          seriesCount: Number(record[13] || 0),
          seriesSearchTitle: String(record[14] || ''),
          isExtraSeries: Boolean(record[15]),
          volume: record[16] || 0,
          ownedMaxVolume: record[17] || 0,
          fallbackImg: String(record[18] || ''),
          fallbackImageSource: String(record[19] || ''),
          isSensitive: Boolean(record[20])
        },
        index: {
          title: String(record[21] || ''),
          yomi: String(record[22] || ''),
          author: String(record[23] || ''),
          contributors: parseBookContributorsLocal_(record[3]).map(normalizeKanaLocal_),
          searchKey: String(record[24] || ''),
          seriesSearchTitle: String(record[14] || ''),
          publisher: String(record[25] || ''),
          releasedYm: Number(record[26] || 0),
          isSensitive: Boolean(record[20]),
          genres: { story: story, theme: theme, mood: mood, status: status, media: media }
        }
      };
    });
  }

  function cloneLocalBook_(record) {
    const book = record.book;
    return Object.assign({}, book, {
      seriesCountRevision: localIndexPayload ? String(localIndexPayload.revision || '') : '',
      contributors: Array.isArray(book.contributors) ? book.contributors.slice() : [],
      genreMeta: Array.isArray(book.genreMeta)
        ? book.genreMeta.map(function(item) { return Object.assign({}, item); })
        : []
    });
  }

  function searchLocalSimple_(keyword) {
    const matchesKeyword = searchMatcher.prepareKeyword(keyword);
    const matches = matchesKeyword
      ? localIndexRecords.filter(function(record) { return matchesKeyword(record.index); })
      : localIndexRecords;
    return matches.map(cloneLocalBook_);
  }

  function searchLocalAdvanced_(args) {
    const criteria = buildAdvancedCriteriaLocal_(args);
    return localIndexRecords
      .filter(function(record) { return matchesAdvancedCriteriaLocal_(record.index, criteria); })
      .map(cloneLocalBook_);
  }

  function pickLocalRandom_(count) {
    const maxCount = Math.min(50, localIndexRecords.length);
    const requested = Math.max(0, Math.min(maxCount, Math.floor(Number(count || 10))));
    const candidates = localIndexRecords.slice();
    for (let i = candidates.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = candidates[i];
      candidates[i] = candidates[j];
      candidates[j] = tmp;
    }
    return candidates.slice(0, requested).map(cloneLocalBook_);
  }

  function getCompleteLocalSeries_(seriesKey, expectedRevision) {
    if (localIndexFreshnessState !== 'fresh') return null;
    return readSeriesMembers_(seriesKey, expectedRevision);
  }

  function readSeriesMembers_(seriesKey, expectedRevision) {
    const key = String(seriesKey || '').trim();
    if (!key || !localIndexPayload || Number(localIndexPayload.version) !== LOCAL_INDEX_SCHEMA_VERSION ||
        !String(localIndexPayload.revision || '').trim() ||
        (expectedRevision && String(localIndexPayload.revision) !== String(expectedRevision))) return null;
    // Work from the complete index, never the title/author-filtered result group.
    const records = localIndexRecords.filter(function(record) { return record.book.seriesKeyAuto === key; });
    if (!records.length) return null;
    const ids = new Set();
    const rows = new Set();
    if (!records.every(function(record) {
      const book = record.book;
      const row = book.rowIndex;
      const id = String(book.bookId || '').trim();
      if (!book.title.trim() || book.seriesCount !== records.length ||
          !Number.isInteger(row) || row < 0 || rows.has(row) || (id && ids.has(id))) return false;
      rows.add(row);
      if (id) ids.add(id);
      return true;
    })) return null;
    return records.map(cloneLocalBook_);
  }

  function localSeriesInventory_() {
    // Bind the shared GAS calculation to the schema-7 columns. ISBN and
    // fallback URLs are already normalized when the server builds the index.
    const CONFIG = { IDX: { TITLE: 2, ISBN: 9, FALLBACK_IMAGE_URL: 18 } };
    const normalizeIsbn_ = value => value;
    const normalizeBookFallbackImageUrl_ = value => value;
    const isSensitiveIndexItem_ = book => book.isSensitive;
    const calculate = function buildSeriesInventoryStatus_(dataset) {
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
};
    const rows = localIndexPayload.records;
    const index = localIndexRecords.map(record => record.book);
    const counts = new Map();
    for (const book of index) {
      const key = book.seriesKeyAuto;
      if (key) counts.set(key, (counts.get(key) || 0) + 1);
    }
    // A partial group must never look like a missing volume.
    if (!rows.every((row, i) => typeof row[12] === 'string' &&
        typeof row[15] === 'boolean' && Number.isSafeInteger(row[16]) && row[16] >= 0 &&
        row[16] <= 10000 &&
        (!row[12] || (row[13] === counts.get(row[12]) && index[i].seriesSearchTitle.trim())))) return null;
    const result = calculate({ rows, index });
    // Preserve stable identity if a later edit reorders the catalog.
    for (const issue of result.issues) {
      const book = index[issue.sourceBook.rowIndex];
      issue.sourceBook.bookId = book.bookId;
      issue.sourceBook.seriesCountRevision = localIndexPayload.revision;
    }
    return result;
  }

  // Only views that explicitly label saved results may use this path. The
  // regular RPCs, count previews and complete-series API stay freshness-gated.
  function getBrowseSnapshot_(kind, options) {
    if (!hasSearchSnapshot_() || !localIndexRecords.length) return null;
    const offline = navigator.onLine === false;
    const confirmed = !offline && localIndexFreshnessState === 'fresh';
    if (confirmed && kind !== 'inventory') return null;
    if (!offline && !localIndexRefreshPromise && localIndexFreshnessState === 'failed') return null;
    if (!localIndexRecords.every((record, i) => {
      const row = localIndexPayload.records[i];
      const id = record.book.bookId;
      return row[0] === i && record.book.title.trim() && typeof row[20] === 'boolean' &&
        (!id || localIndexByBookId.get(id) === record);
    })) return null;
    const opt = options || {};
    const revision = localIndexPayload.revision;
    let data;
    if (kind === 'series') {
      data = readSeriesMembers_(opt.key, opt.revision);
      if (!data || data.length < opt.expectedCount) return null;
    } else {
      if (kind === 'inventory') data = localSeriesInventory_();
      else if (kind === 'shelf') data = localIndexRecords.map(cloneLocalBook_);
      else if (kind === 'random') data = pickLocalRandom_(opt.count);
      else return null;
    }
    if (!data) return null;
    if (confirmed) return { data, revision };
    const checked = offline ? Promise.resolve() : refreshLocalIndex_(false, '');
    return { data, revision, checked, offline, state() {
      if (localIndexPayload.revision !== revision) return 'updated';
      return localIndexFreshnessState === 'fresh' && navigator.onLine !== false ? 'same' : 'unconfirmed';
    }};
  }

  function activeClientRevision_() {
    return typeof currentDatasetRevision === 'undefined' ? '' : String(currentDatasetRevision || '');
  }

  function canHandleLocally_(methodName, args, options) {
    if (methodName === 'getBooksBySeriesKey') {
      const opt = options || {};
      const books = getCompleteLocalSeries_(args[0], opt.expectedRevision || activeClientRevision_());
      return Boolean(books && books.length >= (Number(opt.expectedCount) || 0));
    }
    if (!localIndexPayload) return false;
    if (!(navigator && navigator.onLine === false) && localIndexFreshnessState !== 'fresh') {
      return false;
    }
    if (methodName === 'searchBooksSimple') return Boolean(String(args[0] || '').trim());
    return methodName === 'searchBooksAdvanced' || methodName === 'getRandomBooks' || methodName === 'getBookshelfBooks';
  }

  function invokeLocal_(methodName, args, successHandler, failureHandler, localErrorHandler, options) {
    const opt = options || {};
    const config = METHOD_CONFIG[methodName];
    const perfToken = startPerf_('api:' + config.api, {
      method: methodName,
      api: config.api,
      local: true,
      searchId: opt.searchId
    });
    let localFinished = false;
    let cancelRemote = null;
    const localTimer = window.setTimeout(function() {
      let result = [];
      try {
        if (methodName === 'searchBooksSimple') result = searchLocalSimple_(args[0]);
        if (methodName === 'getBookshelfBooks') result = localIndexRecords.map(cloneLocalBook_);
        if (methodName === 'searchBooksAdvanced') result = searchLocalAdvanced_(args);
        if (methodName === 'getRandomBooks') result = pickLocalRandom_(args[0]);
        if (methodName === 'getBooksBySeriesKey') {
          const opt = options || {};
          result = getCompleteLocalSeries_(args[0], opt.expectedRevision || activeClientRevision_());
          if (!result || result.length < (Number(opt.expectedCount) || 0)) {
            throw createError_('シリーズのローカル索引を再確認します。', 'LOCAL_SERIES_UNAVAILABLE');
          }
        }
      } catch (error) {
        localFinished = true;
        endPerf_(perfToken, { ok: false, local: true, code: 'LOCAL_INDEX_ERROR' });
        console.warn('local index query failed; falling back to GAS', error);
        if (typeof localErrorHandler === 'function') {
          localErrorHandler(error);
        } else {
          cancelRemote = invokeRemoteJsonp_(methodName, args, successHandler, failureHandler, options);
        }
        return;
      }
      localFinished = true;
      const perf = endPerf_(perfToken, {
        ok: true,
        count: result.length,
        local: true,
        sourceCount: localIndexRecords.length,
        revision: localIndexPayload.revision
      });
      const info = { source: 'local', perf: perf, token: perfToken };
      // Decide at delivery, including the direct offline path. Losing the
      // connection mid-download cannot turn known-old records into fresh ones.
      if (opt.acceptsSavedSearch && hasSearchSnapshot_() && localIndexFreshnessState !== 'fresh' &&
          (localIndexKnownOutdated || localIndexRefreshPromise)) {
        const acquisition = localIndexLastAcquisitionId;
        info.savedSearch = {
          checked: localIndexRefreshPromise || Promise.resolve(),
          state: function() {
            if (localIndexFreshnessState !== 'fresh') return 'unconfirmed';
            return acquisition === localIndexLastAcquisitionId ? 'same' : 'updated';
          },
          searchAgain: function() {
            return methodName === 'searchBooksSimple' ? searchLocalSimple_(args[0]) : searchLocalAdvanced_(args);
          }
        };
      }
      if (typeof successHandler === 'function') successHandler(result, info);
    }, 0);
    return function() {
      window.clearTimeout(localTimer);
      if (!localFinished) {
        localFinished = true;
        endPerf_(perfToken, { ok: false, local: true, code: 'CANCELLED' });
      }
      if (typeof cancelRemote === 'function') cancelRemote();
    };
  }

  function invokeSearchWithFreshIndex_(methodName, args, successHandler, failureHandler, options) {
    let settled = false;
    let remoteStarted = false;
    let localQueued = false;
    let localFailed = false;
    let graceTimer = null;
    let cancelRemote = null;

    function cleanupWait_() {
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (document && typeof document.removeEventListener === 'function') {
        document.removeEventListener('shumi-library-local-index-ready', onLocalIndexReady_);
      }
      if (typeof cancelRemote === 'function') cancelRemote();
      cancelRemote = null;
    }

    function finishSuccess_(result, remote, info) {
      if (settled) return;
      settled = true;
      cleanupWait_();
      if (remote) notifySuccess_();
      if (typeof successHandler === 'function') successHandler(result, info);
    }

    function finishFailure_(error) {
      if (settled) return;
      settled = true;
      cleanupWait_();
      notifyFailure_(error);
      if (typeof failureHandler === 'function') failureHandler(error);
    }

    // Only the results screen can display a labelled snapshot. Counts, series,
    // shelves and ordinary API callers still require a confirmed index online.
    function canShowSaved_() {
      if (!options || !options.acceptsSavedSearch || !options.acceptsSavedSearch() || remoteStarted ||
          !hasSearchSnapshot_() || !localIndexRefreshPromise) return false;
      // Even a known-old snapshot can serve an explicitly labelled, provisional
      // search while its replacement is in flight. Never validate it on failure.
      if (localIndexRefreshPhase === 'downloading') return true;
      return !localIndexKnownOutdated && !localIndexForceDownloadRequested &&
        (localIndexFreshnessState === 'unchecked' || localIndexFreshnessState === 'checking');
    }

    function tryLocalSearch_() {
      if (settled || localQueued || localFailed ||
          (!canHandleLocally_(methodName, args) && !canShowSaved_())) return false;
      localQueued = true;
      invokeLocal_(methodName, args, function(result, info) {
        // The timer may have crossed a revision change, a manual download or
        // a failed check. Never report an unconfirmed result as current.
        if (!canHandleLocally_(methodName, args) && !canShowSaved_()) {
          localQueued = false;
          if (!localIndexRefreshPromise) startRemoteSearch_();
          return;
        }
        finishSuccess_(result, false, info);
      }, failureHandler, function() {
        localQueued = false;
        localFailed = true;
        startRemoteSearch_();
      }, options);
      return true;
    }

    function startRemoteSearch_() {
      if (settled || remoteStarted) return;
      if (options && options.acceptsSavedSearch && !options.acceptsSavedSearch()) {
        settled = true;
        cleanupWait_();
        return;
      }
      if (!localFailed && tryLocalSearch_()) return;
      remoteStarted = true;
      const cancel = invokeRemoteJsonp_(methodName, args, function(result, info) {
        finishSuccess_(result, true, info);
      }, function(error) {
        finishFailure_(error);
      }, Object.assign({}, options, { quiet: true }));
      if (settled && typeof cancel === 'function') cancel();
      else cancelRemote = cancel;
    }

    function onLocalIndexReady_() {
      tryLocalSearch_();
    }

    if (document && typeof document.addEventListener === 'function') {
      document.addEventListener('shumi-library-local-index-ready', onLocalIndexReady_);
    }
    graceTimer = window.setTimeout(function() {
      graceTimer = null;
      // The first download also answers the query. Give it a head start
      // measured from dispatch, never another full wait per keystroke/search.
      // A slow IDB read, revision check or failure keeps the fast fallback.
      if (options && options.acceptsSavedSearch && isInitialDownloadPending_()) {
        const elapsed = Math.max(0, Date.now() - initialIndexDownloadStartedAt);
        if (elapsed < INITIAL_INDEX_SEARCH_BACKUP_MS) {
          graceTimer = window.setTimeout(startRemoteSearch_, INITIAL_INDEX_SEARCH_BACKUP_MS - elapsed);
          return;
        }
      }
      startRemoteSearch_();
    }, LOCAL_SEARCH_REFRESH_GRACE_MS);

    // Begin or join the shared refresh only after the foreground grace timer is armed.
    Promise.resolve(refreshLocalIndex_(true, '')).then(function() {
      if (settled) return;
      if (!tryLocalSearch_() && !canHandleLocally_(methodName, args)) startRemoteSearch_();
    }).catch(function() {
      startRemoteSearch_();
    });

    tryLocalSearch_();
  }

  function invokeJsonp_(methodName, args, successHandler, failureHandler, options) {
    if (successHandler && typeof successHandler.acceptsSavedSearch === 'function') {
      options = Object.assign({}, options, { acceptsSavedSearch: successHandler.acceptsSavedSearch });
    }
    const pwa = window.ShumiLibraryPwa;
    const trace = /^searchBooks(Simple|Advanced)$/.test(methodName) && pwa &&
      typeof pwa.getSearch === 'function' ? pwa.getSearch() : null;
    if (trace) {
      options = Object.assign({}, options, { searchId: trace.id });
      const success = successHandler;
      const failure = failureHandler;
      pwa.dispatchSearch(trace);
      successHandler = function(data, info) {
        pwa.receiveSearch(trace, info || {});
        if (typeof success === 'function') success(data, info);
      };
      failureHandler = function(error) {
        pwa.failSearch(trace, error && error.code || 'API_ERROR');
        if (typeof failure === 'function') failure(error);
      };
    }
    const testMode = window.ShumiLibraryTestMode;
    if (testMode && testMode.enabled && /^searchBooks(Simple|Advanced)$/.test(methodName)) {
      testMode.calls += 1;
      testMode.render();
      if (testMode.searchFailure) {
        window.setTimeout(function() { invokeFailure_(failureHandler, createError_('検証用の検索エラーです。', 'TEST_SEARCH_FAILURE')); }, 0);
        return;
      }
    }
    if (canHandleLocally_(methodName, args, options)) {
      return invokeLocal_(methodName, args, successHandler, failureHandler, null, options);
    }
    if (
      navigator && navigator.onLine !== false &&
      (methodName === 'searchBooksAdvanced' ||
        (methodName === 'searchBooksSimple' && String(args[0] || '').trim())) &&
      window.ShumiLibraryLocalIndex &&
      typeof window.ShumiLibraryLocalIndex.isSupported === 'function' &&
      window.ShumiLibraryLocalIndex.isSupported() &&
      typeof window.ShumiLibraryLocalIndex.whenLoaded === 'function' &&
      typeof window.ShumiLibraryLocalIndex.checkForUpdates === 'function'
    ) {
      invokeSearchWithFreshIndex_(methodName, args, successHandler, failureHandler, options);
      return;
    }
    return invokeRemoteJsonp_(methodName, args, successHandler, failureHandler, options);
  }

  function openLocalIndexDb_() {
    return new Promise(function(resolve, reject) {
      if (!window.indexedDB) {
        reject(createError_('IndexedDBを利用できません。', 'INDEXED_DB_UNAVAILABLE'));
        return;
      }
      const request = window.indexedDB.open(LOCAL_INDEX_DB_NAME, 1);
      request.onupgradeneeded = function() {
        const db = request.result;
        if (!db.objectStoreNames.contains(LOCAL_INDEX_STORE_NAME)) {
          db.createObjectStore(LOCAL_INDEX_STORE_NAME, { keyPath: 'key' });
        }
      };
      request.onsuccess = function() { resolve(request.result); };
      request.onerror = function() { reject(request.error || createError_('IndexedDBを開けません。', 'INDEXED_DB_OPEN')); };
    });
  }

  async function readStoredLocalIndex_() {
    const db = await openLocalIndexDb_();
    try {
      return await new Promise(function(resolve, reject) {
        const request = db.transaction(LOCAL_INDEX_STORE_NAME, 'readonly')
          .objectStore(LOCAL_INDEX_STORE_NAME)
          .get(LOCAL_INDEX_ACTIVE_KEY);
        request.onsuccess = function() { resolve(request.result || null); };
        request.onerror = function() { reject(request.error || createError_('ローカル索引を読めません。', 'INDEXED_DB_READ')); };
      });
    } finally {
      db.close();
    }
  }

  async function writeStoredLocalIndex_(payload, savedAt, acquisitionId) {
    const db = await openLocalIndexDb_();
    try {
      if (acquisitionId && acquisitionId !== localIndexLastAcquisitionId) return false;
      await new Promise(function(resolve, reject) {
        const transaction = db.transaction(LOCAL_INDEX_STORE_NAME, 'readwrite');
        transaction.objectStore(LOCAL_INDEX_STORE_NAME).put({
          key: LOCAL_INDEX_ACTIVE_KEY,
          schemaVersion: LOCAL_INDEX_SCHEMA_VERSION,
          revision: payload.revision,
          savedAt: savedAt || new Date().toISOString(),
          payload: payload
        });
        transaction.oncomplete = function() { resolve(); };
        transaction.onerror = function() { reject(transaction.error || createError_('ローカル索引を保存できません。', 'INDEXED_DB_WRITE')); };
        transaction.onabort = function() { reject(transaction.error || createError_('ローカル索引の保存が中断されました。', 'INDEXED_DB_ABORT')); };
      });
      return true;
    } finally {
      db.close();
    }
  }

  function dispatchLocalIndexReady_(updated) {
    if (!document || typeof document.dispatchEvent !== 'function' || typeof window.CustomEvent !== 'function') return;
    document.dispatchEvent(new window.CustomEvent('shumi-library-local-index-ready', {
      detail: {
        revision: localIndexPayload ? localIndexPayload.revision : '',
        count: localIndexRecords.length,
        updated: Boolean(updated),
        updatedAt: localIndexLastSuccessfulUpdateAt
      }
    }));
  }

  function dispatchLocalIndexPersistence_(status, acquisitionId) {
    if (!document || typeof document.dispatchEvent !== 'function' || typeof window.CustomEvent !== 'function') return;
    document.dispatchEvent(new window.CustomEvent('shumi-library-local-index-persistence', {
      detail: {
        status: status,
        updatedAt: localIndexLastSuccessfulUpdateAt,
        acquisitionId: acquisitionId
      }
    }));
  }

  function activateLocalIndex_(payload, updated, updatedAt) {
    const converted = convertLocalIndexPayload_(payload);
    localIndexPayload = payload;
    localIndexRecords = converted;
    // Saved schema7 indexes already contain raw K-column text. Rebuild person suggestions
    // from it, so an older joined metadata.authors cache cannot hide individual names.
    localIndexPayload = Object.assign({}, payload, {
      metadata: Object.assign({}, payload.metadata, {
        suggest: Object.assign({}, payload.metadata.suggest, {
          authors: Array.from(new Set(converted.flatMap(function(record) { return record.book.contributors; })))
        })
      })
    });
    localIndexByBookId = new Map();
    localIndexByRowIndex = new Map();
    const tags = payload.detailTagsV1;
    const tagged = typeof tags === 'string' && tags.length === converted.length * 16 &&
      !/[^A-Za-z0-9_-]/.test(tags);
    converted.forEach(function(record, i) {
      const id = record.book.bookId;
      // An ambiguous UUID cannot identify the book in an old results list.
      // Keep the row lookup, but never substitute the first or last match.
      const duplicate = localIndexByBookId.has(id);
      if (tagged && !duplicate &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
        record.detailTag = tags.slice(16 * i, 16 * (i + 1));
      }
      if (id) localIndexByBookId.set(id, duplicate ? null : record);
      localIndexByRowIndex.set(Number(record.book.rowIndex), record);
    });
    if (updated) {
      localIndexKnownOutdated = false;
      localIndexFreshnessState = 'fresh';
      localIndexLastSuccessfulUpdateAt = updatedAt || new Date().toISOString();
      localIndexLastAcquisitionId += 1;
      localIndexCurrentDownloadAcquisitionId = localIndexLastAcquisitionId;
      localIndexPersistenceState = 'saving';
    }
    dispatchLocalIndexReady_(updated);
  }

  // HtmlService avoids ContentService's script-download redirect path. Accept
  // only a nonce-bound message sent by this frame (including its nested sandbox).
  function invokeRemoteFrame_(methodName, config, args, success, failure, options, revisionBackup) {
    const opt = options || {};
    const transportName = revisionBackup ? 'revisionFrame' : 'apiFrame';
    const messageKind = revisionBackup ? 'SHUMI_LIBRARY_REVISION_FRAME_V1' : 'SHUMI_LIBRARY_API_FRAME_V1';
    const perfToken = startPerf_(opt.perfName || ('api:' + config.api), {
      method: methodName, api: config.api,
      searchId: opt.searchId,
      background: Boolean(opt.quiet), transport: transportName
    });
    let finished = false;
    let frame = null;
    let listening = false;
    let timeoutId = null;
    const requestSentAtEpochMs = Date.now();

    function cleanup_() {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      timeoutId = null;
      if (listening) window.removeEventListener('message', receive_);
      listening = false;
      if (frame) {
        frame.onerror = null;
        if (frame.parentNode) frame.parentNode.removeChild(frame);
      }
    }
    function finish_(error, envelope) {
      if (finished) return;
      finished = true;
      cleanup_();
      const callbackReceivedAtEpochMs = Date.now();
      const serverPerf = envelope && envelope.perf && typeof envelope.perf === 'object'
        ? envelope.perf : undefined;
      const transportPerf = {
        name: transportName, requestSentAtEpochMs: requestSentAtEpochMs,
        requestSentAt: new Date(requestSentAtEpochMs).toISOString(),
        callbackReceivedAtEpochMs: callbackReceivedAtEpochMs,
        callbackReceivedAt: new Date(callbackReceivedAtEpochMs).toISOString(),
        callbackWaitMs: Math.max(0, callbackReceivedAtEpochMs - requestSentAtEpochMs)
      };
      if (serverPerf) {
        const serverStartedAtEpochMs = Number(serverPerf.serverStartedAtEpochMs);
        const serverResponseReadyAtEpochMs = Number(serverPerf.serverResponseReadyAtEpochMs);
        if (Number.isFinite(serverStartedAtEpochMs)) {
          transportPerf.beforeServerApproxMs = serverStartedAtEpochMs - requestSentAtEpochMs;
        }
        if (Number.isFinite(serverResponseReadyAtEpochMs)) {
          transportPerf.afterServerApproxMs = callbackReceivedAtEpochMs - serverResponseReadyAtEpochMs;
        }
      }
      const perf = endPerf_(perfToken, {
        ok: !error, code: error ? error.code : undefined,
        count: envelope && Array.isArray(envelope.data) ? envelope.data.length : undefined,
        server: serverPerf, transport: transportPerf
      });
      if (error) {
        if (opt.quiet) {
          if (typeof failure === 'function') failure(error);
        } else invokeFailure_(failure, error);
      } else {
        if (!opt.quiet) notifySuccess_();
        if (typeof success === 'function') success(envelope.data, { source: 'remote', perf: perf, token: perfToken });
      }
    }
    function belongsToFrame_(source) {
      if (!frame || !frame.contentWindow || !source) return false;
      try {
        // WindowProxy.parent is readable across origins. Never trust an
        // unrelated Google frame merely because its origin is allowed.
        for (let depth = 0; depth <= 4; depth += 1) {
          if (source === frame.contentWindow) return true;
          if (depth === 4) return false;
          const parent = source.parent;
          if (!parent || parent === source) return false;
          source = parent;
        }
      } catch (error) { return false; }
      return false;
    }
    let nonce;
    function receive_(event) {
      if (finished || typeof event.origin !== 'string' ||
          !/^https:\/\/(?:[a-z0-9-]+-)?script\.googleusercontent\.com$/.test(event.origin) ||
          !belongsToFrame_(event.source)) return;
      const message = event.data;
      if (!message || typeof message !== 'object' ||
          message.kind !== messageKind || message.nonce !== nonce ||
          (!revisionBackup && message.api !== config.api)) return;
      const envelope = message.envelope;
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope) ||
          typeof envelope.ok !== 'boolean' || !Object.prototype.hasOwnProperty.call(envelope, 'data') ||
          (revisionBackup && (envelope.ok !== true || !envelope.data ||
            typeof envelope.data.revision !== 'string' || !envelope.data.revision.trim()))) {
        finish_(createError_('Invalid API frame response', revisionBackup ? 'INVALID_LIBRARY_REVISION_FRAME' : 'INVALID_API_FRAME'));
        return;
      }
      if (!envelope.ok) {
        finish_(createError_('APIからエラーが返りました。', 'API_ERROR'), envelope);
        return;
      }
      finish_(null, envelope);
    }
    if (navigator && navigator.onLine === false) {
      finish_(createError_('端末がオフラインです。通信が戻ってから再試行してください。', 'OFFLINE'));
      return;
    }
    try {
      if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
        throw createError_('Secure revision frame nonce unavailable', 'REVISION_FRAME_UNAVAILABLE');
      }
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      nonce = Array.from(bytes, function(value) { return value.toString(16).padStart(2, '0'); }).join('');
      const params = new URLSearchParams();
      params.set('api', config.api);
      params.set('transport', transportName);
      params.set('nonce', nonce);
      if (perfToken) params.set('perf', '1');
      appendArgs_(params, config.argNames, args);
      frame = document.createElement('iframe');
      frame.hidden = true;
      frame.tabIndex = -1;
      frame.setAttribute('aria-hidden', 'true');
      frame.style.display = 'none';
      frame.onerror = function() {
        finish_(createError_('APIを読み込めませんでした。通信状態を確認してください。', revisionBackup ? 'REVISION_FRAME_ERROR' : 'SCRIPT_ERROR'));
      };
      window.addEventListener('message', receive_);
      listening = true;
      if (!revisionBackup) {
        timeoutId = window.setTimeout(function() {
          finish_(createError_('通信がタイムアウトしました。時間を置いて再度お試しください。', 'TIMEOUT'));
        }, config.timeoutMs || JSONP_TIMEOUT_MS);
      }
      frame.src = GAS_JSONP_ENDPOINT + '?' + params.toString();
      (document.body || document.head).appendChild(frame);
    } catch (error) {
      finish_(createError_('API frame unavailable', revisionBackup ? 'REVISION_FRAME_UNAVAILABLE' : 'API_FRAME_UNAVAILABLE'));
    }
    return function() {
      if (finished) return;
      finished = true;
      cleanup_();
      endPerf_(perfToken, { ok: false, code: 'CANCELLED', transport: { name: transportName } });
    };
  }

  function invokeLibraryRevisionFrame_(success, failure, options) {
    return invokeRemoteFrame_('getLibraryDatasetRevisionForPwa_', METHOD_CONFIG.getLibraryDatasetRevisionForPwa_,
      [], success, failure, options, true);
  }

  // One conditional index request. A delayed backup can only validate the
  // saved revision, never launch a second full download alongside the first.
  function invokeConditionalIndexRead_(savedRevision, success, failure) {
    const attempts = [];
    let changedRevision = '';
    let settled = false;
    let hedgeTimer = null;
    let deadlineTimer = null;

    function finish_(callback, value) {
      if (settled) return;
      settled = true;
      if (hedgeTimer !== null) window.clearTimeout(hedgeTimer);
      if (deadlineTimer !== null) window.clearTimeout(deadlineTimer);
      hedgeTimer = deadlineTimer = null;
      attempts.forEach(function(attempt) {
        if (typeof attempt.cancel === 'function') attempt.cancel();
      });
      if (typeof callback === 'function') callback(value);
    }

    function startBackup_() {
      if (settled || attempts.length >= 2) return;
      if (hedgeTimer !== null) window.clearTimeout(hedgeTimer);
      hedgeTimer = null;
      startAttempt_(true);
    }

    function startAttempt_(backup) {
      const attempt = { failed: false, cancel: null };
      attempts.push(attempt);
      function failed_(error) {
        if (settled || attempt.failed) return;
        attempt.failed = true;
        // A joined manual refresh requires the full index, not another revision
        // attempt. Preserve refreshLocalIndex_'s existing acquisition fallback.
        if (localIndexForceDownloadRequested) {
          finish_(failure, error);
          return;
        }
        if (!backup && error && error.code === 'OFFLINE') return finish_(failure, error);
        if (!backup) startBackup_();
        if (attempts.length === 2 && attempts.every(function(item) { return item.failed; })) finish_(failure, error);
      }
      const requestOptions = {
        quiet: true,
        perfName: backup ? 'sync:libraryRevision:hedge' : 'sync:localIndex'
      };
      function accepted_(payload) {
        if (!payload || payload.version !== LOCAL_INDEX_SCHEMA_VERSION ||
            typeof payload.revision !== 'string' || !payload.revision.trim() || payload.revision === 'unavailable') {
          failed_(createError_('Invalid library revision response', 'INVALID_LIBRARY_REVISION'));
          return;
        }
        if (backup) {
          if (payload.revision === savedRevision) {
            finish_(success, { unchanged: true, version: payload.version, revision: savedRevision });
            return;
          }
          changedRevision = payload.revision;
          if (!attempts[0].failed) reportStartupSync_('downloading');
          // A different revision cannot validate local data. Keep waiting for
          // the in-flight index and reject a conflicting, late "unchanged".
          failed_(createError_('Index update required', 'INDEX_UPDATE_REQUIRED'));
          return;
        }
        const valid = payload.unchanged === true
          ? payload.revision === savedRevision && !('records' in payload)
          : !('unchanged' in payload) && Array.isArray(payload.records);
        if (!valid || (changedRevision && payload.revision !== changedRevision)) {
          failed_(createError_('Invalid conditional index response', 'LOCAL_INDEX_INVALID'));
          return;
        }
        finish_(success, payload);
      }
      const cancel = backup
        ? invokeLibraryRevisionFrame_(accepted_, failed_, requestOptions)
        : invokeRemoteJsonp_('getLocalLibraryIndexForPwa_', [savedRevision, LOCAL_INDEX_SCHEMA_VERSION],
          accepted_, failed_, requestOptions);
      if (settled && typeof cancel === 'function') cancel();
      else attempt.cancel = cancel;
    }

    deadlineTimer = window.setTimeout(function() {
      finish_(failure, createError_('通信がタイムアウトしました。時間を置いて再度お試しください。', 'TIMEOUT'));
    }, JSONP_TIMEOUT_MS);
    hedgeTimer = window.setTimeout(startBackup_, LIBRARY_REVISION_HEDGE_DELAY_MS);
    startAttempt_(false);
    return function(error) {
      finish_(failure, error || createError_('Revision read cancelled', 'CANCELLED'));
    };
  }

  function readIndexPromise_(savedRevision) {
    return new Promise(function(resolve, reject) {
      if (!savedRevision) {
        invokeRemoteJsonp_('getLocalLibraryIndexForPwa_', [], resolve, reject,
          { quiet: true, perfName: 'sync:localIndex' });
        return;
      }
      const operation = { cancel: null };
      localIndexRevisionRead = operation;
      function complete_(callback, value) {
        if (localIndexRevisionRead === operation) localIndexRevisionRead = null;
        callback(value);
      }
      operation.cancel = invokeConditionalIndexRead_(savedRevision, function(payload) {
        complete_(resolve, payload);
      }, function(error) {
        complete_(reject, error);
      });
      // A synchronous transport hook can request a force refresh before the
      // cancel handle has been assigned. Honor that request after registration.
      if (localIndexRevisionRead === operation && localIndexForceDownloadRequested &&
          localIndexRefreshPhase === 'checking') {
        operation.cancel(createError_('Full index refresh requested', 'FORCED_REFRESH'));
      }
    });
  }

  async function downloadAndActivateLocalIndex_(received) {
    const payload = received || await readIndexPromise_();
    const updatedAt = new Date().toISOString();
    activateLocalIndex_(payload, true, updatedAt);
    const acquisitionId = localIndexLastAcquisitionId;
    // Activation and the manual-update result do not wait for IndexedDB to finish.
    Promise.resolve(writeStoredLocalIndex_(payload, updatedAt, acquisitionId))
      .then(function() {
        if (localIndexLastAcquisitionId !== acquisitionId) return;
        localIndexPersistenceState = 'saved';
        dispatchLocalIndexPersistence_('saved', acquisitionId);
      })
      .catch(function(error) {
        if (localIndexLastAcquisitionId !== acquisitionId) return;
        localIndexPersistenceState = 'failed';
        console.warn('local index persistence failed; fresh in-memory index remains active', error);
        dispatchLocalIndexPersistence_('failed', acquisitionId);
      })
      .finally(function() {
        if (localIndexCurrentDownloadAcquisitionId === acquisitionId) {
          localIndexCurrentDownloadAcquisitionId = 0;
        }
      });
    return true;
  }

  function ensureLocalIndexLoaded_() {
    if (localIndexLoadPromise) return localIndexLoadPromise;
    localIndexLoadPromise = readStoredLocalIndex_()
      .then(function(stored) {
        if (
          stored &&
          Number(stored.schemaVersion) === LOCAL_INDEX_SCHEMA_VERSION &&
          stored.payload
        ) {
          activateLocalIndex_(stored.payload, false);
          localIndexLastSuccessfulUpdateAt = String(stored.savedAt || '');
          localIndexPersistenceState = 'saved';
        }
        return Boolean(localIndexPayload);
      })
      .catch(function(error) {
        console.warn('stored local index unavailable; GAS fallback remains active', error);
        return false;
      });
    return localIndexLoadPromise;
  }

  function isInitialDownloadPending_() {
    return !localIndexPayload && localIndexRefreshPhase === 'downloading';
  }

  function startLocalIndexDownload_(received) {
    if (!localIndexPayload) initialIndexDownloadStartedAt = Date.now();
    localIndexForceDownloadRequested = false;
    localIndexRefreshPhase = 'downloading';
    reportStartupSync_('downloading');
    localIndexCurrentDownloadAcquisitionId = 0;
    return downloadAndActivateLocalIndex_(received);
  }

  function refreshLocalIndex_(force, knownRevision, forceDownload) {
    if (localIndexRefreshPromise) {
      if (forceDownload && localIndexRefreshPhase !== 'downloading') {
        localIndexForceDownloadRequested = true;
        // A manual full refresh supersedes the revision check even if its first
        // attempt already failed. Reject the shared wait so its existing catch
        // starts one full acquisition, rather than leaving the Promise pending.
        if (localIndexRefreshPhase === 'checking' && localIndexRevisionRead &&
            typeof localIndexRevisionRead.cancel === 'function') {
          localIndexRevisionRead.cancel(createError_('Full index refresh requested', 'FORCED_REFRESH'));
        }
      }
      return localIndexRefreshPromise;
    }
    if (forceDownload) localIndexForceDownloadRequested = true;
    localIndexRefreshPhase = 'loading';
    localIndexRefreshPromise = ensureLocalIndexLoaded_()
      .then(async function() {
        if (navigator && navigator.onLine === false) {
          localIndexFreshnessState = 'offline';
          return false;
        }
        const now = Date.now();
        if (
          !force &&
          !localIndexForceDownloadRequested &&
          localIndexPayload &&
          localIndexFreshnessState === 'fresh' &&
          now - localIndexLastCheckedAt < LOCAL_INDEX_CHECK_THROTTLE_MS
        ) {
          return false;
        }
        localIndexFreshnessState = 'checking';
        localIndexRefreshPhase = 'checking';
        localIndexLastCheckedAt = now;
        if (!hasSearchSnapshot_() || localIndexForceDownloadRequested) {
          return startLocalIndexDownload_();
        }

        reportStartupSync_('checking');
        let revision = String(knownRevision || '').trim();
        if (!revision) {
          const response = await readIndexPromise_(localIndexPayload.revision);
          // Keep the old snapshot labelled if a superseding manual fetch fails.
          if (!response.unchanged) localIndexKnownOutdated = true;
          // A manual request can join after the transport settles but before
          // this continuation. It still requires its own unconditional fetch.
          if (localIndexForceDownloadRequested) return startLocalIndexDownload_();
          if (!response.unchanged) return startLocalIndexDownload_(response);
          revision = response.revision;
        }

        if (localIndexPayload && revision && revision === String(localIndexPayload.revision || '')) {
          localIndexKnownOutdated = false;
          localIndexFreshnessState = 'fresh';
          dispatchLocalIndexReady_(false);
          if (localIndexForceDownloadRequested) return startLocalIndexDownload_();
          return false;
        }
        localIndexKnownOutdated = true;
        return startLocalIndexDownload_();
      })
      .catch(function(error) {
        // A conditional request may have been transferring a newer snapshot
        // when it failed. Keep the saved-search label even after going offline.
        if (localIndexRefreshPhase === 'checking' && hasSearchSnapshot_()) localIndexKnownOutdated = true;
        if (localIndexForceDownloadRequested && !(navigator && navigator.onLine === false)) {
          console.warn('local index revision check failed; honoring manual refresh request', error);
          return startLocalIndexDownload_().catch(function(downloadError) {
            localIndexFreshnessState = navigator && navigator.onLine === false ? 'offline' : 'failed';
            console.warn('local index refresh failed; previous index remains active', downloadError);
            return false;
          });
        }
        localIndexFreshnessState = navigator && navigator.onLine === false ? 'offline' : 'failed';
        console.warn('local index refresh failed; previous index remains active', error);
        return false;
      })
      .finally(function() {
        localIndexRefreshPromise = null;
        localIndexRefreshPhase = 'idle';
        localIndexForceDownloadRequested = false;
        reportStartupSync_(localIndexFreshnessState === 'fresh'
          ? (localIndexLastAcquisitionId ? 'updated' : 'unchanged')
          : localIndexFreshnessState, true);
      });
    return localIndexRefreshPromise;
  }

  function forceRefreshLocalIndex_() {
    const previousAcquisitionId = localIndexLastAcquisitionId;
    const inFlightAcquisitionId = localIndexRefreshPromise && localIndexRefreshPhase === 'downloading'
      ? localIndexCurrentDownloadAcquisitionId
      : 0;
    return refreshLocalIndex_(true, '', true).then(function() {
      const acquired = inFlightAcquisitionId
        ? localIndexLastAcquisitionId === inFlightAcquisitionId
        : localIndexLastAcquisitionId > previousAcquisitionId;
      return {
        success: acquired,
        reason: acquired ? '' : (localIndexFreshnessState === 'offline' ? 'offline' : 'failed'),
        updatedAt: localIndexLastSuccessfulUpdateAt,
        persistence: acquired ? localIndexPersistenceState : ''
      };
    });
  }

  window.ShumiLibraryLocalIndex = {
    getStartupSync: function() { return startupSync; },
    isSupported: function() { return Boolean(window.indexedDB); },
    isReady: function() { return Boolean(localIndexPayload); },
    isInitialDownloadPending: isInitialDownloadPending_,
    whenLoaded: function() { return ensureLocalIndexLoaded_(); },
    whenReadyForSearch: function() { return refreshLocalIndex_(false, ''); },
    countMatches: function(args) {
      if (!canHandleLocally_('searchBooksAdvanced', args || [])) return null;
      const criteria = buildAdvancedCriteriaLocal_(args || []);
      return localIndexRecords.reduce(function(count, record) {
        return count + (matchesAdvancedCriteriaLocal_(record.index, criteria) ? 1 : 0);
      }, 0);
    },
    getRevision: function() { return localIndexPayload ? String(localIndexPayload.revision || '') : ''; },
    getRecordCount: function() { return localIndexRecords.length; },
    getCompleteSeriesBooks: getCompleteLocalSeries_,
    getBrowseSnapshot: getBrowseSnapshot_,
    getSuggestionTitles: function() {
      return Array.from(new Set(localIndexRecords.filter(function(record) {
        return record.book.seriesCount > 1 && record.book.seriesSearchTitle;
      }).map(function(record) { return record.book.seriesSearchTitle; })));
    },
    getPreviewIndex: function() { return localIndexRecords.map(function(record) { return record.index; }); },
    matchBookDetail: matchBookDetail_,
    getBookById: function(bookId) {
      const record = localIndexByBookId.get(String(bookId || ''));
      return record ? cloneLocalBook_(record) : null;
    },
    getBookByRowIndex: function(rowIndex) {
      const record = localIndexByRowIndex.get(Number(rowIndex));
      return record ? cloneLocalBook_(record) : null;
    },
    getMetadata: function() {
      return localIndexPayload && localIndexPayload.metadata && typeof localIndexPayload.metadata === 'object'
        ? localIndexPayload.metadata
        : null;
    },
    getFreshnessState: function() { return localIndexFreshnessState; },
    getLastSuccessfulUpdateAt: function() { return localIndexLastSuccessfulUpdateAt; },
    getPersistenceState: function() { return localIndexPersistenceState; },
    noteServerRevision: function(revision) { return refreshLocalIndex_(true, revision); },
    checkForUpdates: function() { return refreshLocalIndex_(true, ''); },
    forceRefresh: forceRefreshLocalIndex_
  };

  // Series loading has one deadline owned by the transport, including cleanup.
  window.ShumiLibrarySeriesApi = {
    request: function(key, revision, success, failure, expectedCount) {
      return invokeJsonp_('getBooksBySeriesKey', [key], success, failure, { quiet: true, expectedRevision: revision, expectedCount: expectedCount });
    }
  };

  // The modal owns one deadline across UUID requests and legacy row fallbacks.
  // Return cancellation so its deadline also removes pending JSONP transports.
  window.ShumiLibraryBookDetailApi = {
    request: function(methodName, args, success, failure) {
      if (!['getBookDetailById', 'getBookDetailsByIds', 'getBookDetailByRowIndex', 'getBookDetailsByRowIndexes'].includes(methodName)) {
        if (typeof failure === 'function') failure(createError_('Unsupported book detail API', 'UNSUPPORTED_API'));
        return function() {};
      }
      return invokeRemoteJsonp_(methodName, args, success, failure, { quiet: true });
    }
  };

  if (window.indexedDB) ensureLocalIndexLoaded_();

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('load', function() {
      refreshLocalIndex_(false, '');
    });
    window.addEventListener('focus', function() { refreshLocalIndex_(false, ''); });
    window.addEventListener('online', function() { refreshLocalIndex_(true, ''); });
  }
  if (document && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') refreshLocalIndex_(false, '');
    });
  }
  if (typeof window.setInterval === 'function') {
    window.setInterval(function() { refreshLocalIndex_(false, ''); }, LOCAL_INDEX_CHECK_INTERVAL_MS);
  }

  const runnerProxy = new Proxy({}, {
    get: function(target, property) {
      if (property === 'withSuccessHandler') {
        return function(handler) {
          runnerState.successHandler = handler;
          return runnerProxy;
        };
      }

      if (property === 'withFailureHandler') {
        return function(handler) {
          runnerState.failureHandler = handler;
          return runnerProxy;
        };
      }

      return function() {
        const args = Array.prototype.slice.call(arguments);
        const successHandler = runnerState.successHandler;
        const failureHandler = runnerState.failureHandler;
        resetRunnerState_();
        invokeJsonp_(String(property), args, successHandler, failureHandler);
        return runnerProxy;
      };
    }
  });

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = runnerProxy;
})();
