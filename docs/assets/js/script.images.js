const IMAGE_LOAD_STATS_QUERY_KEY = 'debugImageStats';
const IMAGE_LOAD_STATS_STORAGE_KEY = 'shumiLibrary.debugImageStats';
const BOOK_IMAGE_RESOLVED_CACHE_LIMIT = 256;
const BOOK_IMAGE_ROUTE_HINT_STORAGE_KEY = 'shumiLibrary.coverRouteHints.v1';
const BOOK_IMAGE_ROUTE_HINT_LIMIT = 120;
const BOOK_IMAGE_ROUTE_HINT_TTL_MS = 48 * 60 * 60 * 1000;
const bookImageResolvedUrls_ = new Map();
const bookGeneratedCoverUrls_ = new Map();
let bookImageRouteHints_;

let IMAGE_LOAD_STATS = null;
let IMAGE_LOAD_STATS_RUN_ID = 0;


function normalizeImageCandidateUrl_(url) {
  const value = String(url || '').trim();
  if (!value) return '';

  if (/^http:\/\//i.test(value)) {
    return value.replace(/^http:/i, 'https:');
  }

  return /^https:\/\//i.test(value) ? value : '';
}

function normalizeBookImageIsbn_(value) {
  const digits = String(value || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (digits.length === 10 || digits.length === 13) return digits;
  return '';
}

function isBookImageRouteHintIsbn_(isbn) {
  if (/^97[89]\d{10}$/.test(isbn)) {
    const sum = Array.from(isbn).reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  if (/^\d{9}[\dX]$/.test(isbn)) {
    const sum = Array.from(isbn).reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0);
    return sum % 11 === 0;
  }
  return false;
}

function isBookImageRouteHintUrl_(url) {
  return typeof url === 'string' && url.length <= 2048 && url.startsWith('https://thumbnail.image.rakuten.co.jp/');
}

function isBookImageRouteHintFresh_(confirmedAt, now) {
  return Number.isSafeInteger(confirmedAt) && confirmedAt >= 0 && confirmedAt <= now &&
    now - confirmedAt < BOOK_IMAGE_ROUTE_HINT_TTL_MS;
}

function getBookImageRouteHints_() {
  if (bookImageRouteHints_) return bookImageRouteHints_;
  bookImageRouteHints_ = new Map();
  try {
    const entries = JSON.parse(localStorage.getItem(BOOK_IMAGE_ROUTE_HINT_STORAGE_KEY));
    if (!Array.isArray(entries)) return bookImageRouteHints_;
    const now = Date.now();
    for (const entry of entries.slice(-BOOK_IMAGE_ROUTE_HINT_LIMIT)) {
      if (!Array.isArray(entry) || entry.length !== 3) continue;
      const [isbn, url, confirmedAt] = entry;
      if (typeof isbn === 'string' && isBookImageRouteHintIsbn_(isbn) && isBookImageRouteHintUrl_(url) &&
          isBookImageRouteHintFresh_(confirmedAt, now)) {
        bookImageRouteHints_.set(isbn, { url, confirmedAt });
      }
    }
  } catch (error) {
    // Storage is optional. Keep the same fallback path when it is unavailable.
  }
  return bookImageRouteHints_;
}

function saveBookImageRouteHints_() {
  const now = Date.now();
  const entries = [];
  for (const [isbn, hint] of bookImageRouteHints_) {
    if (isBookImageRouteHintFresh_(hint.confirmedAt, now)) entries.push([isbn, hint.url, hint.confirmedAt]);
  }
  try {
    localStorage.setItem(BOOK_IMAGE_ROUTE_HINT_STORAGE_KEY, JSON.stringify(entries));
  } catch (error) {
    // The in-memory hint still works when storage is full or disabled.
  }
}

function rememberBookImageRouteHint_(route, hint, now) {
  const { isbn, candidate } = route;
  if (hint?.url === candidate.url && isBookImageRouteHintFresh_(hint.confirmedAt, now)) return;
  const hints = getBookImageRouteHints_();
  hints.delete(isbn);
  hints.set(isbn, { url: candidate.url, confirmedAt: now });
  if (hints.size > BOOK_IMAGE_ROUTE_HINT_LIMIT) hints.delete(hints.keys().next().value);
  saveBookImageRouteHints_();
}

function buildHanmotoImageUrlFromBook_(book, size) {
  const isbn = normalizeBookImageIsbn_(book && book.isbn);
  if (!isbn) return '';

  const imageSize = Number(size) === 400 ? 400 : 600;
  return 'https://hanmoto.com/bd/img/' + isbn + '_' + imageSize + '.jpg';
}

function isSensitiveCoverVisible_() {
  try {
    return localStorage.getItem(SENSITIVE_COVER_STORAGE_KEY) === '1';
  } catch (e) {
    return false;
  }
}

function setSensitiveCoverVisible_(visible) {
  try {
    localStorage.setItem(SENSITIVE_COVER_STORAGE_KEY, visible ? '1' : '0');
  } catch (e) {
    // localStorageが使えない環境では、その場の表示だけ切り替える。
  }
}

function normalizeResultViewMode_(mode) {
  return RESULT_VIEW_MODES.includes(mode) ? mode : 'card';
}

function loadPreferredResultViewMode_() {
  if (RESULT_VIEW_MODES.includes(preferredResultViewMode)) {
    return preferredResultViewMode;
  }

  try {
    return normalizeResultViewMode_(localStorage.getItem(RESULT_VIEW_MODE_STORAGE_KEY));
  } catch (e) {
    return 'card';
  }
}

function getPreferredResultViewMode_(userPreferences) {
  if (RESULT_VIEW_MODES.includes(preferredResultViewMode)) {
    return preferredResultViewMode;
  }

  try {
    const storedMode = localStorage.getItem(RESULT_VIEW_MODE_STORAGE_KEY);
    if (RESULT_VIEW_MODES.includes(storedMode)) {
      return storedMode;
    }
  } catch (e) {
    // localStorageが使えない環境ではサーバー設定へフォールバックする。
  }

  return normalizeResultViewMode_(userPreferences && userPreferences.resultViewMode);
}

function hydratePreferredResultViewMode_(mode) {
  const normalized = normalizeResultViewMode_(mode);
  preferredResultViewMode = normalized;
  try {
    localStorage.setItem(RESULT_VIEW_MODE_STORAGE_KEY, normalized);
  } catch (e) {
    // localStorageが使えない環境では、その場の表示だけ切り替える。
  }
  return normalized;
}

function savePreferredResultViewMode_(mode) {
  const normalized = hydratePreferredResultViewMode_(mode);
  resultViewModeChangedLocally = true;
  return normalized;
}

function isSensitiveBook_(book) {
  if (!book) return false;
  if (book.isSensitive === true) return true;

  const themes = book.genres && Array.isArray(book.genres.theme)
    ? book.genres.theme
    : [];
  if (themes.includes(SENSITIVE_THEME_NAME)) return true;

  const meta = Array.isArray(book.genreMeta) ? book.genreMeta : [];
  return meta.some(item => item && item.category === 'theme' && item.name === SENSITIVE_THEME_NAME);
}

function syncSensitiveToggleUi_() {
  const toggle = document.getElementById('sensitiveToggle');
  if (!toggle) return;
  toggle.checked = isSensitiveCoverVisible_();
}

function refreshSensitiveCoverVisibility_() {
  const restoreY = window.scrollY || 0;
  if (Array.isArray(lastResult) && lastResult.length) {
    showResult(lastResult);
    window.requestAnimationFrame(function() {
      window.scrollTo({ top: restoreY, behavior: 'auto' });
    });
  }

  const overlay = document.getElementById('image-popup-overlay');
  const popupOpen = overlay && overlay.style.display !== 'none';
  if (popupOpen && Array.isArray(popupData) && popupData[popupIndex]) {
    showPopup(popupData[popupIndex], popupIndex, popupData, popupSeriesContext);
  }
}

function bindSensitiveToggle_() {
  const toggle = document.getElementById('sensitiveToggle');
  if (!toggle) return;
  const wrapper = toggle.closest('.sensitive-toggle');

  syncSensitiveToggleUi_();

  function applySensitiveToggleState_(visible) {
    toggle.checked = Boolean(visible);
    setSensitiveCoverVisible_(toggle.checked);
    refreshSensitiveCoverVisibility_();
  }

  if (wrapper) {
    wrapper.addEventListener('click', function(event) {
      if (event.target === toggle) {
        setSensitiveCoverVisible_(toggle.checked);
        refreshSensitiveCoverVisibility_();
        return;
      }

      event.preventDefault();
      applySensitiveToggleState_(!toggle.checked);
    });
  }

  toggle.addEventListener('change', function() {
    setSensitiveCoverVisible_(toggle.checked);
    refreshSensitiveCoverVisibility_();
  });

  toggle.addEventListener('keydown', function(event) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    applySensitiveToggleState_(!toggle.checked);
  });
}

function bindStaticActionHandlers_() {
  document.querySelectorAll('[data-action]').forEach(element => {
    const action = element.dataset.action || '';
    const handler = STATIC_ACTION_HANDLERS[action];
    if (typeof handler !== 'function') return;
    // Search submit buttons are owned by the form's single submit handler.
    if (action === 'search' && element.type === 'submit' && element.form && element.form.id === 'librarySearchForm') return;

    element.addEventListener('click', function(event) {
      event.preventDefault();
      hideAllSuggest();
      handler();
    });

    if (element.tagName !== 'BUTTON') {
      element.addEventListener('keydown', function(event) {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        handler();
      });
    }
  });
}

function isImageLoadStatsEnabled_() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    if (params.get(IMAGE_LOAD_STATS_QUERY_KEY) === '1') return true;
    if (params.get(IMAGE_LOAD_STATS_QUERY_KEY) === 'true') return true;
  } catch (e) {
    // URLSearchParamsが使えない環境ではlocalStorage判定だけに落とす。
  }

  try {
    return localStorage.getItem(IMAGE_LOAD_STATS_STORAGE_KEY) === '1';
  } catch (e) {
    return false;
  }
}

function resetImageLoadStats_(books) {
  IMAGE_LOAD_STATS_RUN_ID++;

  if (!isImageLoadStatsEnabled_()) {
    IMAGE_LOAD_STATS = null;
    return;
  }

  IMAGE_LOAD_STATS = {
    runId: IMAGE_LOAD_STATS_RUN_ID,
    total: Array.isArray(books) ? books.length : 0,
    settledKeys: new Set(),
    loaded: 0,
    noImage: 0,
    bySource: {
      Manual: 0,
      Hanmoto600: 0,
      Hanmoto400: 0,
      Fallback: 0,
      NO_IMAGE: 0
    },
    fallbackBySource: {},
    startedAt: Date.now(),
    lastUpdatedAt: null
  };
}

function getBookImageTrackKey_(book, index) {
  return [
    String(book && book.isbn || ''),
    String(book && book.title || ''),
    String(index || '')
  ].join('|');
}

function recordImageLoadResult_(key, candidate, runId) {
  if (!IMAGE_LOAD_STATS || !key) return;
  if (runId !== IMAGE_LOAD_STATS.runId) return;
  if (IMAGE_LOAD_STATS.settledKeys.has(key)) return;

  IMAGE_LOAD_STATS.settledKeys.add(key);

  const sourceLabel = candidate && candidate.label ? candidate.label : 'NO_IMAGE';
  const sourceDetail = candidate && candidate.detail ? candidate.detail : '';

  if (sourceLabel === 'NO_IMAGE') {
    IMAGE_LOAD_STATS.noImage++;
  } else {
    IMAGE_LOAD_STATS.loaded++;
  }

  if (!Object.prototype.hasOwnProperty.call(IMAGE_LOAD_STATS.bySource, sourceLabel)) {
    IMAGE_LOAD_STATS.bySource[sourceLabel] = 0;
  }
  IMAGE_LOAD_STATS.bySource[sourceLabel]++;

  if (sourceLabel === 'Fallback') {
    const detailKey = sourceDetail || 'Unknown';
    if (!Object.prototype.hasOwnProperty.call(IMAGE_LOAD_STATS.fallbackBySource, detailKey)) {
      IMAGE_LOAD_STATS.fallbackBySource[detailKey] = 0;
    }
    IMAGE_LOAD_STATS.fallbackBySource[detailKey]++;
  }

  IMAGE_LOAD_STATS.lastUpdatedAt = Date.now();

  if (IMAGE_LOAD_STATS.settledKeys.size >= IMAGE_LOAD_STATS.total) {
    logImageLoadStats_();
  }
}

function logImageLoadStats_() {
  if (!IMAGE_LOAD_STATS) return;

  const total = IMAGE_LOAD_STATS.total || 0;
  const loaded = IMAGE_LOAD_STATS.loaded || 0;
  const noImage = IMAGE_LOAD_STATS.noImage || 0;
  const settled = IMAGE_LOAD_STATS.settledKeys ? IMAGE_LOAD_STATS.settledKeys.size : 0;
  const elapsedMs = (IMAGE_LOAD_STATS.lastUpdatedAt || Date.now()) - IMAGE_LOAD_STATS.startedAt;

  const output = {
    total,
    settled,
    pending: Math.max(total - settled, 0),
    loaded,
    noImage,
    rate: total ? ((loaded / total) * 100).toFixed(1) + '%' : '0.0%',
    elapsedMs,
    bySource: IMAGE_LOAD_STATS.bySource,
    fallbackBySource: IMAGE_LOAD_STATS.fallbackBySource
  };

  console.log('[IMAGE_LOAD_STATS]', JSON.stringify(output, null, 2));
  return output;
}

function normalizeGeneratedCoverText_(value) {
  // Keep XML-valid characters, including Japanese and emoji; lone surrogates
  // must not make encodeURIComponent throw for imported catalogue text.
  return Array.from(String(value == null ? '' : value).slice(0, 1200))
    .map(character => {
      const point = character.codePointAt(0);
      return (point < 32 || (point >= 0xd800 && point <= 0xdfff) ||
        point === 0xfffe || point === 0xffff) ? ' ' : character;
    }).join('').replace(/\s+/g, ' ').trim();
}

function escapeGeneratedCoverText_(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
  })[character]);
}

function wrapGeneratedCoverText_(text, unitsPerLine, maxLines) {
  // Conservative em-width budget avoids dependence on canvas or downloaded fonts.
  const characters = Array.from(text);
  const width = character => /[\u0020-\u007e]/.test(character)
    ? (/[MW@%]/.test(character) ? 0.9 : 0.65) : 1.08;
  const lines = [];
  let line = '';
  let used = 0;
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index];
    const size = width(character);
    if (used + size > unitsPerLine && line) {
      if (lines.length === maxLines - 1) {
        // Reserve space for ellipsis instead of overflowing the final line.
        while (line && used > unitsPerLine - 1.1) {
          const last = Array.from(line).pop();
          line = line.slice(0, -last.length);
          used -= width(last);
        }
        lines.push(line.trimEnd() + '…');
        return lines;
      }
      lines.push(line.trim());
      line = '';
      used = 0;
    }
    line += character;
    used += size;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

function getGeneratedCoverVolumeLabel_(book, title) {
  const volume = Number(book && book.volume);
  if (!Number.isSafeInteger(volume) || volume <= 0) return '';
  const normalized = title.normalize('NFKC');
  // Preserve the full original title. Only suppress a duplicate known volume;
  // never infer volume from a title or the book's position in a series.
  // Typography varies (#1, Volume01, 〈1〉, ×01, 1(...)). A known number
  // already present in the title is enough to omit the optional extra label.
  const numbers = normalized.match(/\d+/g) || [];
  if (numbers.some(number => Number(number) === volume)) return '';
  return String(volume) + '巻';
}

function buildGeneratedBookCoverUrl_(book) {
  try {
    const title = normalizeGeneratedCoverText_(book && book.title) || '書名未登録';
    // Raw author text remains authoritative (spaces are not name separators).
    const author = normalizeGeneratedCoverText_(book && book.author) ||
      (Array.isArray(book && book.contributors)
        ? book.contributors.map(normalizeGeneratedCoverText_).filter(Boolean).join(' / ') : '');
    const volume = getGeneratedCoverVolumeLabel_(book, title);
    const key = JSON.stringify([title, author, volume]);
    if (bookGeneratedCoverUrls_.has(key)) return bookGeneratedCoverUrls_.get(key);
    const palettes = [
      ['#4b5750', '#cbbd9b'], ['#5a4c40', '#d2b58b'],
      ['#45545c', '#c6bea9'], ['#a395b5', '#d1c2dd', '#302d26']
    ];
    let hash = 0;
    for (const character of title) hash = (Math.imul(hash, 31) + character.codePointAt(0)) | 0;
    const palette = palettes[(hash >>> 0) % palettes.length];
    const titleLines = wrapGeneratedCoverText_(title, 10, 7);
    const authorLines = wrapGeneratedCoverText_(author, 14, 4);
    const textLines = (lines, y, step) => lines.map((line, index) =>
      '<tspan x="49" y="' + (y + index * step) + '">' + escapeGeneratedCoverText_(line) + '</tspan>').join('');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="430" viewBox="0 0 300 430">' +
      '<defs><pattern id="cloth" width="5" height="5" patternUnits="userSpaceOnUse">' +
      '<path d="M0 0H5M0 0V5" stroke="#fff" stroke-opacity=".04" stroke-width=".7"/></pattern></defs>' +
      '<rect width="300" height="430" rx="3" fill="' + palette[0] + '"/>' +
      '<rect width="300" height="430" fill="url(#cloth)"/>' +
      '<path d="M14 0V430" stroke="#000" stroke-opacity=".22" stroke-width="5"/>' +
      '<rect x="34" y="32" width="244" height="365" rx="1" fill="#eee6d5"/>' +
      '<path d="M49 90H263M49 302H263" stroke="' + palette[1] + '"/>' +
      '<g fill="#625949" font-family="sans-serif" font-size="12" letter-spacing="2">' +
      '<text x="49" y="66">LIBRARY</text></g>' +
      (volume ? '<text x="263" y="66" text-anchor="end" fill="#625949" font-family="sans-serif" font-size="16">' + escapeGeneratedCoverText_(volume) + '</text>' : '') +
      '<text fill="#302d26" font-family="serif" font-size="21" font-weight="600">' + textLines(titleLines, 123, 27) + '</text>' +
      '<text fill="#575246" font-family="sans-serif" font-size="15">' + textLines(authorLines, 326, 18) + '</text>' +
      '<text x="156" y="416" text-anchor="middle" fill="' + (palette[2] || '#eee6d5') + '" fill-opacity=".68" font-family="sans-serif" font-size="10">趣味部屋図書館</text></svg>';
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    bookGeneratedCoverUrls_.set(key, url);
    if (bookGeneratedCoverUrls_.size > BOOK_IMAGE_RESOLVED_CACHE_LIMIT) {
      bookGeneratedCoverUrls_.delete(bookGeneratedCoverUrls_.keys().next().value);
    }
    return url;
  } catch (error) {
    // A malformed record or unavailable API must still reach a finite fallback.
    return NO_IMAGE_URL;
  }
}

function savedCoverSource_(book) {
  return typeof savedSearchSources_ !== 'undefined' && savedSearchSources_.get(book);
}

function buildBookImageCandidates_(book) {
  if (isSensitiveBook_(book) && !isSensitiveCoverVisible_()) {
    return [{
      url: NO_IMAGE_URL,
      label: 'NO_IMAGE',
      detail: 'SensitiveHidden'
    }];
  }

  if (savedCoverSource_(book) && !isSensitiveCoverVisible_()) {
    const url = buildGeneratedBookCoverUrl_(book);
    return [{ url, label: 'NO_IMAGE', detail: 'SavedCover', generated: url !== NO_IMAGE_URL }];
  }

  const candidates = [];
  const fallback = normalizeImageCandidateUrl_(book && book.fallbackImg);
  const source = String(book && book.fallbackImageSource || '').trim();

  // Manualだけはユーザー指定画像として最優先。
  if (source === 'Manual' && fallback) {
    candidates.push({
      url: fallback,
      label: 'Manual',
      detail: 'Manual'
    });
  }

  const hanmoto600 = normalizeImageCandidateUrl_(book && book.img) ||
    buildHanmotoImageUrlFromBook_(book, 600);

  // Only the PWA's standard public ISBN cover opts in. Keep the original
  // provider URL as the next candidate even if the direct host is unreachable.
  if (window.ShumiLibraryPwa?.isPwaShell && hanmoto600 &&
      hanmoto600 === buildHanmotoImageUrlFromBook_(book, 600) &&
      !isSensitiveBook_(book) && !savedCoverSource_(book)) {
    const direct = hanmoto600.replace('https://hanmoto.com/', 'https://img.hanmoto.com/');
    const managed = window.navigator?.serviceWorker?.controller;
    candidates.push({
      url: managed ? direct + '?shumi-cover=1' : direct,
      label: 'Hanmoto600',
      detail: 'HanmotoDirect'
    });
  }

  candidates.push({
    url: hanmoto600, // Hanmoto 600
    label: 'Hanmoto600',
    detail: 'Hanmoto'
  });

//  candidates.push({
//    url: normalizeImageCandidateUrl_(book && book.img400), // Hanmoto 400
//    label: 'Hanmoto400',
//    detail: 'Hanmoto'
//  });

  // 自動取得fallbackはHanmoto失敗時だけ使う。
  if (source !== 'Manual' && fallback) {
    candidates.push({
      url: fallback,
      label: 'Fallback',
      detail: source || 'Unknown'
    });
  }

  const generatedCoverUrl = buildGeneratedBookCoverUrl_(book);
  candidates.push({
    url: generatedCoverUrl,
    label: 'NO_IMAGE',
    detail: generatedCoverUrl === NO_IMAGE_URL ? 'NO_IMAGE' : 'GeneratedCover',
    generated: generatedCoverUrl !== NO_IMAGE_URL
  });
  candidates.push({
    url: NO_IMAGE_URL,
    label: 'NO_IMAGE',
    detail: 'GeneratedCoverUnavailable'
  });

  const seen = {};
  return candidates.filter(item => {
    if (!item || !item.url) return false;
    if (item.label !== 'NO_IMAGE' && item.url === NO_IMAGE_URL) return false;
    if (seen[item.url]) return false;
    seen[item.url] = true;
    return true;
  });
}

function getBookImageLoadPlan_(book) {
  const candidates = buildBookImageCandidates_(book);
  // Key by the complete current policy, so edited/manual/hidden covers cannot
  // inherit a URL from an older book record or visibility setting.
  const key = JSON.stringify(candidates.map(item => item.url));
  const rakuten = candidates.find(item => item.label === 'Fallback' && item.detail === 'RakutenBooks' &&
    isBookImageRouteHintUrl_(item.url));
  const isbn = rakuten && candidates.some(item => item.detail === 'HanmotoDirect')
    ? String(book.isbn).replace(/[\s-]/g, '').toUpperCase() : '';
  const route = isBookImageRouteHintIsbn_(isbn) ? { isbn, candidate: rakuten } : null;
  const hint = route && getBookImageRouteHints_().get(isbn);
  // A stored hint can promote a current candidate only. Its URL is never requested directly.
  const hintedUrl = hint && hint.url === rakuten.url && isBookImageRouteHintFresh_(hint.confirmedAt, Date.now())
    ? rakuten.url : '';
  const preferredUrl = bookImageResolvedUrls_.get(key) || hintedUrl;
  const preferredIndex = candidates.findIndex(item => item.url === preferredUrl);
  if (preferredIndex > 0) {
    candidates.unshift(candidates.splice(preferredIndex, 1)[0]);
  }
  return { key, candidates, route, hintedUrl };
}

const COVER_PREVIEW_DELAY_MS = 150;
const COVER_SCROLL_IDLE_MS = 100;
const bookImageLoads_ = new WeakMap();
const queuedCoverPreviews_ = new Set();
let coverPreviewObserver_ = null;
let coverPreviewFrame_ = 0;
let coverScrollUntil_ = 0;

// The real image keeps its src, lazy loading, priority and load/error handlers.
// Only visible, still-pending requests get a temporary background.
function showCoverPreview_(img, load) {
  img.style.setProperty('--book-cover-preview', 'url("' + load.preview + '")');
  img.classList.add('book-image-preview');
  load.showing = true;
}

// A moving cover is already visible. Hand it to a steady image, even if the
// network response arrives during the transition from the generated preview.
function prepareBookImageHandoff_(img) {
  const load = bookImageLoads_.get(img);
  if (!load) return;
  load.handoff = true;
  img.classList.add('book-image-preview-kept');
  if (!load.showing && load.preview && !load.checking && img.classList.contains('book-image-loading')) {
    showCoverPreview_(img, load);
  }
}

function hideCoverPreview_(img, load) {
  if (load.timer) window.clearTimeout(load.timer);
  load.timer = 0;
  queuedCoverPreviews_.delete(img);
  if (!load.showing) return;
  load.showing = false;
  img.classList.remove('book-image-preview');
  img.style.removeProperty('--book-cover-preview');
}

function stopCoverPreview_(img, load) {
  if (load.observed) coverPreviewObserver_.unobserve(img);
  load.observed = false;
  hideCoverPreview_(img, load);
}

function cancelBookImageLoad_(img) {
  const load = bookImageLoads_.get(img);
  if (!load) return;
  stopCoverPreview_(img, load);
  bookImageLoads_.delete(img);
  img.onload = img.onerror = null;
}

function scheduleCoverPreviews_() {
  if (coverPreviewFrame_ || !queuedCoverPreviews_.size) return;
  coverPreviewFrame_ = window.requestAnimationFrame(function drawPreviews() {
    coverPreviewFrame_ = 0;
    if (!queuedCoverPreviews_.size) return;
    const delay = coverScrollUntil_ - Date.now();
    if (delay > 0) {
      coverPreviewFrame_ = window.setTimeout(function() {
        coverPreviewFrame_ = 0;
        scheduleCoverPreviews_();
      }, delay);
      return;
    }
    // Bound SVG decoding work when several rows enter the viewport together.
    let budget = 2;
    for (const img of queuedCoverPreviews_) {
      queuedCoverPreviews_.delete(img);
      const load = bookImageLoads_.get(img);
      if (!load?.observed || !img.isConnected || img.complete) continue;
      showCoverPreview_(img, load);
      if (--budget === 0) break;
    }
    scheduleCoverPreviews_();
  });
}

function observeCoverPreview_(img, load) {
  if (!load.preview || typeof window.IntersectionObserver !== 'function') return;
  if (!coverPreviewObserver_) {
    window.addEventListener('scroll', function() {
      coverScrollUntil_ = Date.now() + COVER_SCROLL_IDLE_MS;
    }, { capture: true, passive: true });
    coverPreviewObserver_ = new window.IntersectionObserver(function(entries) {
      entries.forEach(entry => {
        const target = entry.target;
        const current = bookImageLoads_.get(target);
        if (!current?.observed) return;
        if (!target.isConnected) {
          stopCoverPreview_(target, current);
          return;
        }
        current.visible = entry.isIntersecting && entry.intersectionRatio >= 0.001;
        if (!current.visible) {
          hideCoverPreview_(target, current);
          return;
        }
        // Saved covers only need visibility tracking until the index is verified.
        if (current.checking || current.showing || current.timer) return;
        current.timer = window.setTimeout(function() {
          current.timer = 0;
          if (!current.observed || !target.isConnected) return;
          queuedCoverPreviews_.add(target);
          scheduleCoverPreviews_();
        }, Math.max(0, current.due - Date.now()));
      });
    }, { threshold: 0.001 });
  }
  load.observed = true;
  coverPreviewObserver_.observe(img);
}

function setupBookImageElement_(img, book, options) {
  const opt = options || {};
  const plan = getBookImageLoadPlan_(book);
  const candidates = plan.candidates;
  const generated = candidates.find(item => item.generated);
  const source = savedCoverSource_(book);
  const checking = source?.status === 'checking' && candidates[0]?.detail === 'SavedCover';
  const preview = (checking || candidates[0]?.label !== 'NO_IMAGE') && generated?.url;
  const previous = bookImageLoads_.get(img);
  // Late details for the same open book must not restart its reveal. Check
  // the current visibility policy and first choice before keeping the image.
  if (opt.reuseLoaded && previous && !previous.checking && !checking &&
      img.complete && img.naturalWidth > 0 && img.classList.contains('book-image-loaded') &&
      img.currentSrc === img.src && img.getAttribute('src') === candidates[0]?.url) {
    opt.onSettled?.(img, candidates[0]);
    return;
  }
  // A detail refresh may reuse the same image while the cover is in flight.
  // Do not restart the grace period or blank a visible saved-index cover.
  const same = preview && previous?.preview === preview && previous.observed;
  const keep = same && (previous.showing || previous.checking && previous.visible &&
    img.classList.contains('book-image-loaded') && img.getAttribute('src') === preview);
  const due = same ? previous.due : Date.now() + COVER_PREVIEW_DELAY_MS;
  cancelBookImageLoad_(img);
  const load = { preview, due, checking };
  bookImageLoads_.set(img, load);
  // The sensitive flag itself may have changed since this index was saved.
  // Release covers in place only if the same book and image are still shown.
  if (checking) {
    source.checked.then(function() {
      if (bookImageLoads_.get(img) !== load) return;
      if (source.status === 'same' && img.isConnected) {
        setupBookImageElement_(img, book, options);
      } else {
        stopCoverPreview_(img, load);
      }
    });
  }
  const track = Boolean(opt.track);
  const trackKey = opt.trackKey || '';
  const trackRunId = IMAGE_LOAD_STATS_RUN_ID;
  const loading = opt.loading || 'lazy';
  const fetchPriority = opt.fetchPriority || (loading === 'eager' ? 'high' : 'low');
  const onSettled = typeof opt.onSettled === 'function' ? opt.onSettled : null;

  let currentIndex = -1;
  let settled = false;
  let directMissing = false;

  img.classList.remove('book-image-loaded', 'book-image-preview-kept');
  img.classList.remove('book-image-generated-cover');
  img.classList.add('book-image-loading');
  img.loading = loading;
  img.decoding = 'async';
  img.setAttribute('fetchpriority', fetchPriority);

  function setCandidate(index) {
    if (index < 0 || index >= candidates.length) return;
    currentIndex = index;
    img.classList.remove('book-image-generated-cover');
    if (candidates[currentIndex].generated) img.classList.add('book-image-generated-cover');
    img.src = candidates[currentIndex].url;
  }

  function settleCurrentCandidate() {
    if (settled) return;
    settled = true;
    const current = candidates[currentIndex];
    if (load.showing && current?.generated) img.classList.add('book-image-preview-kept');
    if (!checking) stopCoverPreview_(img, load);
    img.classList.remove('book-image-loading');
    img.classList.add('book-image-loaded');

    if (current && current.label !== 'NO_IMAGE' && img.naturalWidth > 0 &&
        !(img.naturalWidth === 50 && img.naturalHeight === 71)) {
      bookImageResolvedUrls_.delete(plan.key);
      const route = current === plan.route?.candidate ? plan.route : null;
      const hint = route && getBookImageRouteHints_().get(route.isbn);
      const now = route && Date.now();
      const hinted = route && (directMissing || plan.hintedUrl ||
        (hint?.url === current.url && isBookImageRouteHintFresh_(hint.confirmedAt, now)));
      if (directMissing && route && !isSensitiveBook_(book) && !savedCoverSource_(book)) {
        rememberBookImageRouteHint_(route, hint, now);
      }
      // A hinted success must also expire in an open tab.
      if (!hinted) {
        bookImageResolvedUrls_.set(plan.key, current.url);
        if (bookImageResolvedUrls_.size > BOOK_IMAGE_RESOLVED_CACHE_LIMIT) {
          bookImageResolvedUrls_.delete(bookImageResolvedUrls_.keys().next().value);
        }
      }
    }

    if (track && current?.detail === 'SavedCover' && source?.status === 'checking') {
      // A confirmed cover will settle the same tracking key after validation.
      source.checked.then(function() {
        if (source.status !== 'same' && bookImageLoads_.get(img) === load) {
          recordImageLoadResult_(trackKey, current, trackRunId);
        }
      });
    } else if (track) {
      recordImageLoadResult_(trackKey, current, trackRunId);
    }

    if (onSettled) {
      onSettled(img, candidates[currentIndex]);
    }
  }

  function moveNextCandidate() {
    const current = candidates[currentIndex];
    if (current && bookImageResolvedUrls_.get(plan.key) === current.url) {
      bookImageResolvedUrls_.delete(plan.key);
    }
    if (current && current === plan.route?.candidate) {
      const hints = getBookImageRouteHints_();
      if (hints.get(plan.route.isbn)?.url === current.url) {
        hints.delete(plan.route.isbn);
        saveBookImageRouteHints_();
      }
    }
    const nextIndex = currentIndex + 1;
    if (nextIndex < candidates.length) {
      setCandidate(nextIndex);
      return;
    }

    settleCurrentCandidate();
  }

  img.onerror = function() {
    if (settled || bookImageLoads_.get(img) !== load) return;
    moveNextCandidate();
  };

  img.onload = function() {
    if (settled || bookImageLoads_.get(img) !== load) return;
    const current = candidates[currentIndex];

    if (!current) {
      settleCurrentCandidate();
      return;
    }

    // Hanmoto等が返す小さいダミー画像対策。NO_IMAGE自身ではループさせない。
    if (
      img.naturalWidth === 50 &&
      img.naturalHeight === 71 &&
      current.label !== 'NO_IMAGE'
    ) {
      if (current.detail === 'HanmotoDirect') {
        directMissing = true;
        const nextIndex = currentIndex + 1;
        // Confirmed absence can skip the slow legacy host. Keep it once if the
        // alternate fails. Network errors take the original order via onerror.
        const fallbackIndex = candidates.findIndex((item, index) => index >= nextIndex && item.label === 'Fallback');
        if (fallbackIndex > nextIndex) candidates.splice(nextIndex, 0, candidates.splice(fallbackIndex, 1)[0]);
      }
      moveNextCandidate();
      return;
    }

    settleCurrentCandidate();
  };

  setCandidate(0);
  if (keep) showCoverPreview_(img, load);
  if (opt.reuseLoaded && previous?.handoff) prepareBookImageHandoff_(img);
  observeCoverPreview_(img, load);
}

function prefetchBookCoverImage_(book) {
  if (!book) return;

  const candidates = getBookImageLoadPlan_(book).candidates;
  const first = candidates.find(item => item && item.url && item.label !== 'NO_IMAGE');
  if (!first || !first.url) return;
  if (popupImagePrefetchUrls.has(first.url)) return;

  popupImagePrefetchUrls.add(first.url);
  while (popupImagePrefetchUrls.size > POPUP_IMAGE_PREFETCH_LIMIT) {
    const oldest = popupImagePrefetchUrls.values().next().value;
    popupImagePrefetchUrls.delete(oldest);
    popupImagePrefetchObjects.delete(oldest);
  }

  const img = new Image();
  img.decoding = 'async';
  img.loading = 'lazy';
  img.fetchPriority = 'low';
  img.setAttribute('fetchpriority', 'low');
  popupImagePrefetchObjects.set(first.url, img);
  img.src = first.url;
  if (typeof img.decode === 'function') {
    img.decode().catch(function() {});
  }
}

function prefetchPopupNeighborCoverImages_(index, dataArr, radius) {
  if (!Array.isArray(dataArr) || !dataArr.length) return;
  const baseIndex = Math.floor(Number(index));
  if (!Number.isFinite(baseIndex)) return;
  const safeRadius = Math.max(1, Math.min(Number(radius || POPUP_DETAIL_PREFETCH_RADIUS), POPUP_DETAIL_PREFETCH_RADIUS));

  for (let step = 1; step <= safeRadius; step += 1) {
    prefetchBookCoverImage_(dataArr[baseIndex + step]);
    prefetchBookCoverImage_(dataArr[baseIndex - step]);
  }
}