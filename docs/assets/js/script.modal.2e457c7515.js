// Themes divide their budget by the larger tag count; story/mood use Jaccard. Missing tags earn zero.
const SIMILAR_BOOK_WEIGHTS_ = { story: 35, theme: 40, mood: 25 };
let popupSimilarSession_ = null;

function similarBookIdentity_(book) {
  if (!book) return '';
  if (book.bookId) return 'book:' + book.bookId;
  if (book.rowIndex !== undefined && book.rowIndex !== null) return 'row:' + book.rowIndex;
  return 'title:' + String(book.title || '') + '|' + String(book.isbn || '');
}

function similarBookGroup_(book) {
  if (book.seriesKeyAuto && !book.isExtraSeries) return 'series:' + book.seriesKeyAuto;
  return similarBookIdentity_(book);
}

function similarBookGenres_(book, category) {
  return Array.from(new Set((Array.isArray(book && book.genreMeta) ? book.genreMeta : [])
    .filter(item => item && item.category === category && item.name && item.name !== '18禁')
    .map(item => String(item.name).trim()).filter(Boolean)));
}

function rankSimilarBooks_(source, books, limit) {
  const sourceGenres = {};
  Object.keys(SIMILAR_BOOK_WEIGHTS_).forEach(category => {
    sourceGenres[category] = similarBookGenres_(source, category);
  });
  const media = similarBookGenres_(source, 'media');
  const groups = new Map();
  (Array.isArray(books) ? books : []).forEach(book => {
    if (!book || similarBookIdentity_(book) === similarBookIdentity_(source) ||
        similarBookGroup_(book) === similarBookGroup_(source)) return;
    // Genre browsing does not introduce sensitive titles from an ordinary book.
    if (isSensitiveBook_(book) && !isSensitiveBook_(source)) return;
    if (media.length && !similarBookGenres_(book, 'media').some(value => media.includes(value))) return;
    let score = 0;
    const shared = [];
    Object.keys(SIMILAR_BOOK_WEIGHTS_).forEach(category => {
      const left = sourceGenres[category];
      const right = similarBookGenres_(book, category);
      const common = left.filter(value => right.includes(value));
      const denominator = category === 'theme' ? Math.max(left.length, right.length) : new Set([...left, ...right]).size;
      if (denominator) score += SIMILAR_BOOK_WEIGHTS_[category] * common.length / denominator;
      common.forEach(name => shared.push({ name, category }));
    });
    if (score < 20) return;
    const match = { book, score: Math.round(score), shared };
    const key = similarBookGroup_(book);
    const previous = groups.get(key);
    const volume = value => Number(value.volume) > 0 ? Number(value.volume) : Number.MAX_SAFE_INTEGER;
    if (!previous || match.score > previous.score ||
        (match.score === previous.score && volume(book) < volume(previous.book))) groups.set(key, match);
  });
  return Array.from(groups.values()).sort((a, b) => b.score - a.score ||
    String(a.book.title || '').localeCompare(String(b.book.title || ''), 'ja') ||
    similarBookIdentity_(a.book).localeCompare(similarBookIdentity_(b.book)))
    .slice(0, limit || 6);
}

function getSimilarBooksSession_() {
  if (!popupSimilarSession_) popupSimilarSession_ = { states: new Map(), trail: [], booksPromise: null };
  return popupSimilarSession_;
}

function getSimilarBooksState_(book) {
  const session = getSimilarBooksSession_();
  const key = similarBookIdentity_(book);
  if (!session.states.has(key)) session.states.set(key, { open: false, status: 'idle', matches: [] });
  return session.states.get(key);
}

function loadSimilarBookCandidates_(session) {
  if (!session.booksPromise) {
    session.booksPromise = new Promise((resolve, reject) => {
      const manager = window.ShumiLibraryLocalIndex;
      const useLocal = manager && manager.isReady() &&
        (manager.getFreshnessState() === 'fresh' || navigator.onLine === false);
      const runner = google.script.run.withSuccessHandler(books => {
        if (!Array.isArray(books) || !books.length) { reject(new Error('候補データを取得できませんでした')); return; }
        resolve(books);
      }).withFailureHandler(reject);
      // The remote shelf API omits genres; the existing empty search returns compact metadata.
      if (useLocal) runner.getBookshelfBooks();
      else runner.searchBooksSimple('');
    }).catch(error => { session.booksPromise = null; throw error; });
  }
  return session.booksPromise;
}

function buildSimilarBooksHtml_(book) {
  const state = getSimilarBooksState_(book);
  return `<details class="popup-discovery" ${state.open ? 'open' : ''}>
    <summary class="popup-discovery-toggle" aria-controls="popup-discovery-shelf">似てる本</summary>
    <div id="popup-discovery-shelf"></div>
  </details>`;
}

function similarPopupScroll_() {
  return ['image-popup-content', 'image-popup-info', 'popup-card-front-body'].map(id => {
    const element = document.getElementById(id);
    return { id, top: element ? element.scrollTop : 0 };
  });
}

function restoreSimilarPopupScroll_(positions) {
  (positions || []).forEach(position => {
    const element = document.getElementById(position.id);
    if (element) element.scrollTop = position.top;
  });
  updatePopupNavPlacement_();
}

function buildSimilarBackHtml_() {
  const trail = getSimilarBooksSession_().trail;
  if (!trail.length) return '';
  const previous = trail[trail.length - 1];
  return `<button type="button" class="popup-discovery-back" title="${escapeHtml(previous.title)}">
    ${uiIcon_('back', 'ui-icon-inline')}<span>元の本に戻る<span class="popup-discovery-origin">${escapeHtml(previous.title)}</span></span>
  </button>`;
}

function bindSimilarBooks_(book) {
  const session = getSimilarBooksSession_();
  const state = getSimilarBooksState_(book);
  const info = document.getElementById('image-popup-info');
  const disclosure = info.querySelector('.popup-discovery');
  const back = info.querySelector('.popup-discovery-back');
  if (back) back.onclick = () => {
    const previous = session.trail.pop();
    if (!previous) return;
    showPopup(previous.data[previous.index], previous.index, previous.data, previous.seriesContext);
    restoreSimilarPopupScroll_(previous.scroll);
    const target = document.querySelector('[data-similar-book="' + previous.matchIndex + '"]');
    if (target) target.focus({ preventScroll: true });
  };
  if (!disclosure) return;
  disclosure.ontoggle = () => {
    // Ignore queued events from replaced detail DOM and restored open state.
    if (!info.contains(disclosure) || popupSimilarSession_ !== session || disclosure.open === state.open) return;
    state.open = disclosure.open;
    renderSimilarBooks_(book, session, state);
    if (state.open && state.status === 'idle') requestSimilarBooks_(book, session, state);
  };
  renderSimilarBooks_(book, session, state);
}

function requestSimilarBooks_(book, session, state) {
  state.status = 'loading';
  renderSimilarBooks_(book, session, state);
  loadSimilarBookCandidates_(session).then(books => {
    const source = books.find(candidate => similarBookIdentity_(candidate) === similarBookIdentity_(book)) || book;
    state.hasGenres = Object.keys(SIMILAR_BOOK_WEIGHTS_).some(category => similarBookGenres_(source, category).length);
    state.media = similarBookGenres_(source, 'media');
    state.matches = rankSimilarBooks_(source, books, 6);
    state.status = 'ready';
  }).catch(() => { state.status = 'error'; }).then(() => renderSimilarBooks_(book, session, state));
}

function renderSimilarBooks_(book, session, state) {
  if (popupSimilarSession_ !== session || !isBookPopupOpen_() ||
      similarBookIdentity_(popupData[popupIndex]) !== similarBookIdentity_(book)) return;
  const container = document.getElementById('popup-discovery-shelf');
  const disclosure = document.querySelector('.popup-discovery');
  if (!container || !disclosure) return;
  if (!state.open) return;
  if (state.status === 'loading' || state.status === 'idle') {
    container.innerHTML = '<p class="popup-discovery-message" role="status">蔵書から、共通点のある本を探しています…</p>';
    return;
  }
  if (state.status === 'error') {
    container.innerHTML = '<p class="popup-discovery-message" role="status">似てる本を読み込めませんでした。</p><button type="button" class="popup-discovery-retry">もう一度探す</button>';
    container.querySelector('button').onclick = () => requestSimilarBooks_(book, session, state);
    return;
  }
  if (!state.matches.length) {
    container.innerHTML = `<p class="popup-discovery-message" role="status">${state.hasGenres
      ? '今の蔵書では、十分な共通点のある別作品が見つかりませんでした。'
      : 'この本のジャンルが登録されると、似てる本を探せます。'}</p>`;
    return;
  }
  container.innerHTML = `<p class="popup-discovery-caption" role="status">${state.media.length ? escapeHtml(state.media.join('・')) + 'の蔵書から' : '蔵書から'} · ${state.matches.length}作品</p>
    <div class="popup-discovery-books">${state.matches.map((match, index) => `
      <button type="button" class="popup-discovery-book" data-similar-book="${index}">
        <span class="popup-discovery-cover"><img alt="" width="120" height="174"></span>
        <span class="popup-discovery-title">${escapeHtml(match.book.seriesSearchTitle || match.book.title)}</span>
        <span class="popup-discovery-score">ジャンル一致度 <strong>${match.score}</strong><span>/100</span></span>
        <span class="popup-discovery-reason">${escapeHtml(match.shared.slice(0, 3).map(item => item.name).join('・'))} が共通</span>
      </button>`).join('')}</div>
    <details class="popup-discovery-method"><summary>一致度について</summary><p>ストーリー35点・題材40点・雰囲気25点で採点しています。</p><p>内容そのものの評価ではありません。</p></details>`;
  const candidates = state.matches.map(match => match.book);
  container.querySelectorAll('[data-similar-book]').forEach((button, index) => {
    setupBookImageElement_(button.querySelector('img'), candidates[index], { loading: 'lazy', track: false });
    button.onclick = () => {
      session.trail.push({ data: popupData, index: popupIndex, seriesContext: popupSeriesContext,
        title: book.title || '', scroll: similarPopupScroll_(), matchIndex: index, childData: candidates });
      showPopup(candidates[index], index, candidates);
      restoreSimilarPopupScroll_([{ id: 'image-popup-content', top: 0 }, { id: 'image-popup-info', top: 0 }]);
      const heading = document.querySelector('.popup-book-title');
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    };
  });
}

function shouldIgnoreBookOpenSurfaceClick_(target) {
  return !!(
    target &&
    typeof target.closest === 'function' &&
    target.closest('button, a, input, select, textarea, label, .summary-text, .genre-chip')
  );
}

document.addEventListener('click', function(event) {
  if (document.body.classList.contains('modal-open')) return;
  const target = event.target;
  if (!target?.closest || shouldIgnoreBookOpenSurfaceClick_(target)) return;
  const card = target.closest('#result .book-card');
  if (!card || !target.closest('.book-open-surface, .book-open-keyboard-surface, .book-cover, .list-thumb')) return;
  card.querySelector('.book-open-keyboard-surface')?.focus({ preventScroll: true });
}, true);

function shouldHandlePopupArrowKey_(event) {
  if (event.defaultPrevented || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return false;
  const target = event.target;
  if (target && typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable="true"]')) return false;
  const selection = typeof window.getSelection === 'function' ? window.getSelection() : null;
  return !selection || selection.isCollapsed !== false;
}

let popupPageScrollLockY_ = null;
let popupFocusReturn_ = null;
let coverFocusReturn_ = null;
const popupInertElements_ = new Map();
let popupSeriesRequestGeneration_ = 0;
const SERIES_BOOKS_REQUEST_TIMEOUT_MS = 25000;
const SERIES_BOOKS_CACHE_LIMIT = 32;
const seriesBooksCache_ = new Map();
const seriesBooksInFlight_ = new Map();

function focusPopupIfNeeded_() {
  if (isBookLocationShelfMapOpen_()) return;
  const cover = document.getElementById('cover-fullscreen-overlay');
  const popup = document.getElementById('image-popup-content');
  const active = cover && cover.style.display === 'flex' ? cover : popup;
  if (!active || !document.body.classList.contains('modal-open')) return;
  if (active.contains(document.activeElement) && document.activeElement !== active) return;
  if (active === popup && document.activeElement === active && popupCardFlip_ && popupCardFlip_.turning) return;
  const close = active.querySelector('button');
  (close || active).focus({ preventScroll: true });
}

document.addEventListener('keydown', function(event) {
  if (event.key !== 'Tab' || !document.body.classList.contains('modal-open') || isBookLocationShelfMapOpen_()) return;
  const cover = document.getElementById('cover-fullscreen-overlay');
  const active = cover && cover.style.display === 'flex' ? cover : document.getElementById('image-popup-content');
  if (!active) return;
  const items = Array.from(active.querySelectorAll('button, [href], input, select, textarea, summary, [tabindex]'))
    .filter(el => !el.disabled && el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length);
  const first = items[0] || active;
  const last = items[items.length - 1] || active;
  if (document.activeElement === active || !active.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
  }
}, true);

function setPopupModalOpen_(enabled, options) {
  const body = document.body;
  const root = document.documentElement;
  if (!body || !body.classList) return;
  if (!enabled) {
    cancelBookLift_();
    bookLiftOrigin_ = null;
    cancelBookImageLoad_(document.getElementById('image-popup-img'));
    resetPopupCardFlip_();
  }
  if (!enabled && isBookLocationShelfMapOpen_()) closeBookLocationShelfMap_();

  if (enabled) {
    if (!body.classList.contains('modal-open')) {
      popupFocusReturn_ = document.activeElement;
      Array.from(body.children || []).forEach(element => {
        if (element.id === 'image-popup-overlay' || element.id === 'cover-fullscreen-overlay' || /^(SCRIPT|STYLE)$/.test(element.tagName)) return;
        popupInertElements_.set(element, element.inert);
        element.inert = true;
      });
      popupPageScrollLockY_ = Math.max(0, Number(window.scrollY) || 0);
      if (body.style && typeof body.style.setProperty === 'function') {
        body.style.setProperty('--modal-scroll-lock-y', `-${popupPageScrollLockY_}px`);
      }
    }
    body.classList.add('modal-open');
    if (root && root.classList) root.classList.add('modal-open');
    window.requestAnimationFrame(focusPopupIfNeeded_);
    return;
  }

  const restoreY = popupPageScrollLockY_;
  popupSimilarSession_ = null;
  popupSeriesRequestGeneration_ += 1;
  body.classList.remove('modal-open');
  if (root && root.classList) root.classList.remove('modal-open');
  if (body.style && typeof body.style.removeProperty === 'function') {
    body.style.removeProperty('--modal-scroll-lock-y');
  }
  popupPageScrollLockY_ = null;
  popupInertElements_.forEach((inert, element) => { element.inert = inert; });
  popupInertElements_.clear();
  setShelfPopupPerformanceMode_(false);
  if (options?.restoreFocus !== false && popupFocusReturn_?.isConnected && typeof popupFocusReturn_.focus === 'function') {
    popupFocusReturn_.focus({ preventScroll: true });
  }
  popupFocusReturn_ = null;
  if (options?.restoreScroll !== false && restoreY !== null && Number.isFinite(restoreY) && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: restoreY, behavior: 'auto' });
  }
}

function setupBookOpenSurface_(element, book, idx, data) {
  if (!element) return;
  element.classList.add('book-open-surface');
  element.onclick = function(e) {
    if (shouldIgnoreBookOpenSurfaceClick_(e.target)) return;
    showPopup(book, idx, data, null, { liftSource: element });
  };
}

function setupBookKeyboardOpenSurface_(element, book, idx, data) {
  if (!element) return;
  element.classList.add('book-open-keyboard-surface');
  element.tabIndex = 0;
  element.setAttribute('role', 'button');
  element.setAttribute('aria-label', `${book && book.title ? book.title : 'この本'} の詳細を開く`);
  element.onkeydown = function(e) {
    if (shouldIgnoreBookOpenSurfaceClick_(e.target)) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;

    e.preventDefault();
    showPopup(book, idx, data, null, { liftSource: element.closest('.book-card') });
  };
}


function shouldShowSeriesButton(book) {
  return !!(
    book &&
    book.seriesKeyAuto &&
    Number(book.seriesCount || 0) >= 2
  );
}

function buildImmediateBookSearchLinks_(book) {
  if (!book || typeof book !== 'object') return null;

  const useSeriesTitle = Number(book.seriesCount || 0) >= 2 &&
    !book.isExtraSeries &&
    hasDisplayValue_(book.seriesSearchTitle);
  const searchTitle = String(
    useSeriesTitle ? book.seriesSearchTitle : (book.title || '')
  ).trim();
  if (!searchTitle) return null;

  const q = encodeURIComponent(searchTitle);
  return {
    googleUrl: 'https://www.google.com/search?q=' + q + '%20新刊%20発売日',
    bellUrl: 'https://alert.shop-bell.com/search/?Books=1&BrowseNode=&Title=' + q,
    amazonUrl: 'https://www.amazon.co.jp/s?k=' + q + '&i=stripbooks'
  };
}

function getBookSearchLinks_(book) {
  if (book && book.links && typeof book.links === 'object') return book.links;
  return buildImmediateBookSearchLinks_(book);
}

function buildExternalLinksHtml(book) {
  const bookLinks = getBookSearchLinks_(book);
  if (!bookLinks) return '';

  const links = [
    { url: bookLinks.googleUrl, icon: 'search', label: 'Googleで新刊検索' },
    { url: bookLinks.bellUrl, icon: 'bell', label: 'BellAlert' },
    { url: bookLinks.amazonUrl, icon: 'store', label: 'Amazon' }
  ].filter(item => hasDisplayValue_(item.url));

  if (!links.length) return '';

  return `
    <div class="popup-link-row">
      ${links.map(item => `
        <a href="${escapeHtml(String(item.url).trim())}" target="_blank" rel="noopener noreferrer" class="popup-link-btn">${uiIcon_(item.icon, 'ui-icon-inline')}<span>${escapeHtml(item.label)}</span></a>
      `).join('')}
    </div>
  `;
}

function buildPopupActionsHtml(book, seriesContext) {
  const parts = [];

  if (seriesContext && Array.isArray(seriesContext.items)) {
    parts.push(`
      <button type="button" id="popup-series-back-btn" class="popup-action-btn">
        ${uiIcon_('back', 'ui-icon-inline')}<span>シリーズ一覧へ戻る</span>
      </button>
    `);
  } else if (shouldShowSeriesButton(book)) {
    parts.push(`
      <button type="button" id="popup-series-btn" class="popup-action-btn primary">
        ${uiIcon_('collection', 'ui-icon-inline')}<span>このシリーズを見る（${Number(book.seriesCount || 0)}冊）</span>
      </button>
    `);
  }

  const linksHtml = buildExternalLinksHtml(book);
  if (linksHtml) parts.push(linksHtml);

  if (!parts.length) return '';

  return `
    <div class="popup-action-area">
      ${parts.join('')}
    </div>
  `;
}

function attachPopupActionHandlers(book, seriesContext) {
  const seriesBtn = document.getElementById('popup-series-btn');
  if (seriesBtn) {
    seriesBtn.onclick = function(e) {
      e.stopPropagation();
      cancelBookLift_();
      openSeriesPanel(book);
    };
  }

  const backBtn = document.getElementById('popup-series-back-btn');
  if (backBtn && seriesContext && Array.isArray(seriesContext.items)) {
    backBtn.onclick = function(e) {
      e.stopPropagation();
      returnToPopupSeriesPanel_(book, seriesContext);
    };
  }
}

function returnToPopupSeriesPanel_(book, seriesContext) {
  if (!seriesContext || !Array.isArray(seriesContext.items)) return false;
  cancelBookLift_();
  closeCoverFullscreen_();
  clearPopupNeighborDetailTimer_();
  clearPopupImagePrefetchTimer_();
  if (seriesContext.kind === 'search-result' && seriesContext.group) {
    showSearchResultSeriesPanel_(seriesContext.group, book);
  } else {
    showSeriesPanel(seriesContext.sourceBook || book, seriesContext.items, seriesContext.returnContext || null, book);
  }
  return true;
}

function getPopupNavBookLabel_(targetIndex) {
  if (!Array.isArray(popupData) || targetIndex < 0 || targetIndex >= popupData.length) return '';
  const targetBook = popupData[targetIndex];
  return targetBook && targetBook.title ? String(targetBook.title) : '';
}

function isShelfPopupContext_(dataArr) {
  if (typeof getCurrentViewMode_ === 'function' && getCurrentViewMode_() === 'shelf') return true;
  if (isShelfImmersiveMode) return true;
  return Array.isArray(dataArr) && dataArr.length >= 700;
}

function setShelfPopupPerformanceMode_(enabled) {
  if (!document.body || !document.body.classList) return;
  document.body.classList.toggle('shelf-popup-open', Boolean(enabled));
}

function setupPopupNavButton_(button, targetIndex, directionLabel) {
  if (!button) return;

  const targetTitle = getPopupNavBookLabel_(targetIndex);
  const accessibleLabel = targetTitle ? `${directionLabel}: ${targetTitle}` : directionLabel;
  button.setAttribute('aria-label', accessibleLabel);
  button.removeAttribute('title');

  if (targetTitle) {
    button.classList.add('has-nav-label');
    button.setAttribute('data-nav-label', targetTitle);
  } else {
    button.classList.remove('has-nav-label');
    button.removeAttribute('data-nav-label');
  }
}

function updatePopupNavPlacement_() {
  const popupContent = document.getElementById('image-popup-content');
  const img = document.getElementById('image-popup-img');
  if (!popupContent || !img || img.style.display === 'none' || popupCardFlip_) return;

  window.requestAnimationFrame(function() {
    if (popupCardFlip_) return;
    const contentRect = popupContent.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    if (!contentRect.height || !imgRect.height) return;

    const centerY = imgRect.bottom - contentRect.top + popupContent.scrollTop + 32;
    popupContent.style.setProperty('--popup-nav-y', `${Math.round(centerY)}px`);
    popupContent.style.setProperty('--popup-nav-next-x', `${Math.round(imgRect.right - contentRect.left - 96)}px`);
    popupContent.style.setProperty('--popup-nav-prev-x', `${Math.max(8, Math.round(imgRect.left - contentRect.left))}px`);
  });
}

window.addEventListener('resize', updatePopupNavPlacement_);

function clearPopupTouchHandlers_() {
  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  if (overlay) {
    overlay.ontouchstart = null;
    overlay.ontouchmove = null;
    overlay.ontouchend = null;
    overlay.onpointerdown = null;
    overlay.onpointermove = null;
    overlay.onpointerup = null;
    overlay.onpointercancel = null;
    overlay.onmousedown = null;
    overlay.onmousemove = null;
    overlay.onmouseup = null;
    overlay.onmouseleave = null;
  }
  if (popupContent) {
    clearPopupMotionState_(popupContent);
  }
}

function clearPopupMotionState_(popupContent) {
  if (!popupContent) return;
  popupContent.classList.remove(
    'is-dragging',
    'popup-commit-next',
    'popup-commit-prev',
    'popup-no-rise',
    'popup-slide-next',
    'popup-slide-prev'
  );
  popupContent.style.removeProperty('--popup-drag-x');
  popupContent.style.removeProperty('--popup-drag-y');
  popupContent.style.removeProperty('--popup-drag-opacity');
}

function createPopupTransitionClone_(popupContent, diff) {
  const overlay = document.getElementById('image-popup-overlay');
  if (!overlay || !popupContent || typeof popupContent.cloneNode !== 'function') return null;

  const rect = popupContent.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;

  const computed = window.getComputedStyle ? window.getComputedStyle(popupContent) : null;
  const clone = popupContent.cloneNode(true);
  clone.id = '';
  clone.classList.add('popup-transition-clone');
  clone.classList.remove('is-dragging', 'popup-slide-next', 'popup-slide-prev');
  clone.style.position = 'fixed';
  clone.style.left = `${Math.round(rect.left)}px`;
  clone.style.top = `${Math.round(rect.top)}px`;
  clone.style.width = `${Math.round(rect.width)}px`;
  clone.style.height = `${Math.round(rect.height)}px`;
  clone.style.margin = '0';
  clone.style.pointerEvents = 'none';
  clone.style.zIndex = '10040';
  clone.style.animation = 'none';
  clone.style.transition = 'none';

  if (computed) {
    const dragX = popupContent.style.getPropertyValue('--popup-drag-x') || '0px';
    const dragY = popupContent.style.getPropertyValue('--popup-drag-y') || '0px';
    clone.style.opacity = computed.opacity || '1';
    clone.style.transform = computed.transform && computed.transform !== 'none'
      ? computed.transform
      : `translate(${dragX}, ${dragY})`;
    clone.style.transformOrigin = computed.transformOrigin || 'center center';
  }

  overlay.appendChild(clone);
  popupContent.style.visibility = 'hidden';
  clearPopupMotionState_(popupContent);

  window.requestAnimationFrame(function() {
    clone.style.animation = '';
    clone.style.transition = '';
    clone.classList.add(diff > 0 ? 'popup-commit-next' : 'popup-commit-prev');
  });

  window.setTimeout(function() {
    if (clone && clone.parentNode) clone.parentNode.removeChild(clone);
  }, 220);

  return clone;
}

function isBookPopupOpen_() {
  const overlay = document.getElementById('image-popup-overlay');
  return !!(
    overlay &&
    overlay.style &&
    overlay.style.display !== 'none' &&
    document.body &&
    document.body.classList &&
    document.body.classList.contains('modal-open')
  );
}

function isSeriesPopupOpen_() {
  const content = document.getElementById('image-popup-content');
  return Boolean(content && content.classList && content.classList.contains('series-mode'));
}

function shouldFetchDeferredBookDetails_(book, options) {
  const opt = options || {};
  return !!(
    book &&
    book.detailLoaded === false &&
    (
      hasDisplayValue_(book.bookId) ||
      (book.rowIndex !== undefined && book.rowIndex !== null)
    ) &&
    (opt.force || !book.detailLoading)
  );
}

function hydratePopupBookFromLocalIndex_(book) {
  if (!book || typeof book !== 'object') return book;

  // An open results list can outlive the cache entry it was rendered from.
  if (book.detailLoaded && book.detailSavedAt !== undefined &&
      (!isBookDetailEntryFresh_({ savedAt: book.detailSavedAt }, Date.now()) ||
       detailContentMatchesIndex_(book) === false)) {
    Object.assign(book, { price: '', memo: '', summary: '', links: null, detailLoaded: false });
    delete book.detailSavedAt;
  }
  const manager = window.ShumiLibraryLocalIndex;
  if (!manager) return book;

  // A saved results list may stay on screen while its replacement downloads.
  // Reopening a book must not bypass the new cache just because it was once
  // marked loaded. Refresh in place to preserve saved-cover protection.
  const previous = book.seriesCountRevision;
  if (previous !== undefined && previous !== currentDatasetRevision && currentDatasetRevision &&
      manager.getRevision?.() === currentDatasetRevision && typeof manager.getBookById === 'function') {
    const current = book.bookId && manager.getBookById(book.bookId);
    Object.assign(book, { price: '', memo: '', summary: '', links: null, img: '', img400: '' });
    delete book.detailSavedAt;
    // A removed UUID or an obsolete row number cannot identify a different book.
    // Keep the original revision so the card asks the reader to search again.
    if (!current) {
      book.detailLoaded = true;
      return book;
    }
    return Object.assign(book, current, { detailError: '' });
  }

  let localBook = null;
  if (hasDisplayValue_(book.bookId) && typeof manager.getBookById === 'function') {
    localBook = manager.getBookById(book.bookId);
  }
  if (!hasDisplayValue_(book.bookId) && typeof manager.getBookByRowIndex === 'function') {
    localBook = manager.getBookByRowIndex(book.rowIndex);
  }
  if (!localBook || typeof localBook !== 'object') return book;
  if (hasDisplayValue_(book.bookId) && String(localBook.bookId || '').trim() !== String(book.bookId).trim()) return book;

  [
    'author', 'publisher', 'released', 'brand', 'genre', 'yomi',
    'seriesKeyAuto', 'seriesCount', 'seriesSearchTitle', 'volume', 'ownedMaxVolume'
  ].forEach(key => {
    if (!hasDisplayValue_(book[key]) && hasDisplayValue_(localBook[key])) {
      book[key] = localBook[key];
    }
  });

  if (book.seriesOrder === undefined && localBook.seriesKeyAuto === book.seriesKeyAuto) {
    book.seriesOrder = typeof localBook.seriesOrder === 'number' && Number.isFinite(localBook.seriesOrder) ? localBook.seriesOrder : null;
  }

  if ((!Array.isArray(book.genreMeta) || !book.genreMeta.length) && Array.isArray(localBook.genreMeta)) {
    book.genreMeta = localBook.genreMeta.map(item => Object.assign({}, item));
  }

  if (!Array.isArray(book.contributors) && Array.isArray(localBook.contributors)) {
    book.contributors = localBook.contributors.slice();
  }

  if (book.isExtraSeries === undefined && localBook.isExtraSeries !== undefined) {
    book.isExtraSeries = Boolean(localBook.isExtraSeries);
  }

  return book;
}

function createPopupDeferredRenderBook_(book) {
  if (!book || typeof book !== 'object') return book;

  return {
    title: book.title || '',
    author: book.author || '',
    contributors: parseBookContributors_(Array.isArray(book.contributors)
      ? book.contributors.join('|')
      : book.author),
    volume: typeof book.volume === 'number' && Number.isFinite(book.volume) ? book.volume : 0,
    ownedMaxVolume: book.ownedMaxVolume || 0,
    publisher: book.publisher || '',
    released: book.released || '',
    brand: book.brand || '',
    price: book.price || '',
    yomi: book.yomi || '',
    bookId: book.bookId || '',
    rowIndex: book.rowIndex,
    isbn: book.isbn || '',
    shelf: book.shelf || '',
    location: book.location || '',
    img: book.img || '',
    img400: book.img400 || '',
    fallbackImg: book.fallbackImg || '',
    fallbackImageSource: book.fallbackImageSource || '',
    genre: book.genre || '',
    genreMeta: Array.isArray(book.genreMeta)
      ? book.genreMeta.map(item => Object.assign({}, item))
      : [],
    seriesKeyAuto: book.seriesKeyAuto || '',
    seriesOrder: typeof book.seriesOrder === 'number' && Number.isFinite(book.seriesOrder) ? book.seriesOrder : null,
    seriesCount: Number(book.seriesCount || 0),
    seriesSearchTitle: book.seriesSearchTitle || '',
    isExtraSeries: Boolean(book.isExtraSeries),
    links: book.links || null,
    isSensitive: book.isSensitive,
    detailLoaded: false,
    detailLoading: true,
    detailError: ''
  };
}

function schedulePopupCurrentDetailRender_(book, index, dataArr, seriesContext, delayMs) {
  const targetIndex = Math.floor(Number(index));
  if (!book || !Array.isArray(dataArr) || !Number.isFinite(targetIndex)) return;

  window.setTimeout(function() {
    if (!isBookPopupOpen_() || isSeriesPopupOpen_()) return;
    if (popupIndex !== targetIndex || popupData !== dataArr) return;
    showPopup(book, targetIndex, dataArr, seriesContext, {
      deferNeighborDetails: true,
      skipCurrentDetailRenderDefer: true
    });
  }, Math.max(0, Number(delayMs || POPUP_CURRENT_DETAIL_RENDER_DELAY_MS)));
}

function getBookDetailCacheKey_(book, datasetRevision = currentDatasetRevision) {
  if (!book) return '';
  const revision = String(datasetRevision || '').trim();
  const bookId = String(book.bookId || '').trim();
  if (bookId) {
    return [
      `revision:${encodeURIComponent(revision)}`,
      `book:${encodeURIComponent(bookId)}`
    ].join('|');
  }
  if (book.rowIndex === undefined || book.rowIndex === null) return '';
  const isbn = String(book.isbn || '').trim();
  const title = String(book.title || '').trim();
  return [
    `revision:${encodeURIComponent(revision)}`,
    `isbn:${encodeURIComponent(isbn)}`,
    `title:${encodeURIComponent(title)}`,
    `row:${book.rowIndex}`
  ].join('|');
}

function detailContentMatchesIndex_(detail) {
  const manager = window.ShumiLibraryLocalIndex;
  return manager && typeof manager.matchBookDetail === 'function'
    ? manager.matchBookDetail(currentDatasetRevision, detail) : null;
}

function rememberBookDetail_(book, detail) {
  const key = getBookDetailCacheKey_(book);
  if (!key || !detail || typeof detail !== 'object' || !isPersistentBookDetailMatch_(book, detail) ||
      detailContentMatchesIndex_(detail) === false) return;

  const entry = { savedAt: Date.now(), detail };
  touchMemoryBookDetail_(key, entry);
  rememberPersistentBookDetail_(key, entry);
}

function touchMemoryBookDetail_(key, entry) {
  bookDetailCache.delete(key);
  bookDetailCache.set(key, entry);
  while (bookDetailCache.size > BOOK_DETAIL_CACHE_LIMIT) {
    const oldestKey = bookDetailCache.keys().next().value;
    bookDetailCache.delete(oldestKey);
  }
}

function getCachedBookDetail_(book) {
  const key = getBookDetailCacheKey_(book);
  if (!key) return null;

  const memoryEntry = bookDetailCache.get(key);
  if (memoryEntry && isBookDetailEntryFresh_(memoryEntry, Date.now()) &&
      detailContentMatchesIndex_(memoryEntry.detail) !== false) {
    touchMemoryBookDetail_(key, memoryEntry);
    return memoryEntry.detail;
  }
  if (memoryEntry) bookDetailCache.delete(key);

  const entry = getPersistentBookDetail_(book, key);
  if (!entry) return null;
  touchMemoryBookDetail_(key, entry);
  return entry.detail;
}

function addBookDetailInFlightCallback_(key, callback) {
  if (!key || typeof callback !== 'function') return;
  const callbacks = bookDetailInFlightCallbacks.get(key) || [];
  callbacks.push(callback);
  bookDetailInFlightCallbacks.set(key, callbacks);
}

function settleBookDetailInFlight_(key, detail, error) {
  const callbacks = key ? bookDetailInFlightCallbacks.get(key) : null;
  if (key) bookDetailInFlightCallbacks.delete(key);
  if (!callbacks || !callbacks.length) return;
  callbacks.forEach(callback => {
    callback(detail, error);
  });
}

function canPrefetchBookDetails_() {
  if (typeof navigator !== 'undefined' && navigator && navigator.onLine === false) return false;

  const connection = typeof navigator !== 'undefined'
    ? (navigator.connection || navigator.mozConnection || navigator.webkitConnection)
    : null;
  if (!connection) return true;
  if (connection.saveData) return false;

  const effectiveType = String(connection.effectiveType || '').toLowerCase();
  return effectiveType !== 'slow-2g' && effectiveType !== '2g';
}

function canRunBackgroundBookDetailPrefetch_() {
  if (typeof savedSearchSources_ !== 'undefined' && savedSearchSources_.has(lastResult)) return false;
  clearStaleBookDetailPrefetch_();
  return canPrefetchBookDetails_() && (!isBookPopupOpen_() || isSeriesPopupOpen_());
}

function getBookDetailPrefetchConcurrency_() {
  return canPrefetchBookDetails_() ? BOOK_DETAIL_PREFETCH_CONCURRENCY : 1;
}

function readPersistentBookDetailCache_() {
  if (bookDetailPersistentCachePayload !== undefined) {
    return bookDetailPersistentCachePayload;
  }

  try {
    if (!window.localStorage) {
      bookDetailPersistentCachePayload = null;
      return bookDetailPersistentCachePayload;
    }
    const raw = window.localStorage.getItem(BOOK_DETAIL_PERSISTENT_CACHE_KEY);
    if (!raw) {
      bookDetailPersistentCachePayload = { version: 2, datasetRevision: '', items: {} };
      return bookDetailPersistentCachePayload;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.items ||
        typeof parsed.items !== 'object' || Array.isArray(parsed.items)) {
      bookDetailPersistentCachePayload = { version: 2, datasetRevision: '', items: {} };
      return bookDetailPersistentCachePayload;
    }
    bookDetailPersistentCachePayload = parsed;
    return bookDetailPersistentCachePayload;
  } catch (e) {
    bookDetailPersistentCachePayload = null;
    return bookDetailPersistentCachePayload;
  }
}

function writePersistentBookDetailCache_(payload) {
  if (bookDetailPersistentSaveTimer) {
    window.clearTimeout(bookDetailPersistentSaveTimer);
    bookDetailPersistentSaveTimer = 0;
  }
  try {
    if (!window.localStorage || !payload) return;
    bookDetailPersistentCachePayload = payload;
    window.localStorage.setItem(BOOK_DETAIL_PERSISTENT_CACHE_KEY, JSON.stringify(payload));
  } catch (e) {
    // 端末容量やプライベートモードでは失敗しても通常通信へフォールバックする。
  }
}

function isBookDetailEntryFresh_(entry, now) {
  return entry && Number.isFinite(entry.savedAt) && entry.savedAt > 0 &&
    entry.savedAt <= now && now - entry.savedAt <= BOOK_DETAIL_PERSISTENT_CACHE_TTL_MS;
}

function recentBookDetailEntries_(payload) {
  const now = Date.now();
  return Object.entries(payload.items)
    .filter(([, entry]) => isBookDetailEntryFresh_(entry, now))
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, BOOK_DETAIL_PERSISTENT_CACHE_LIMIT);
}

function rebuildVerifiedBookDetail_(detail) {
  const current = window.ShumiLibraryLocalIndex.getBookById(detail.bookId);
  if (!current || current.bookId !== detail.bookId) return null;
  // Only three fields are absent from the index. The rest, including privacy
  // flags, must come from the same revision as the currently displayed book.
  return Object.assign(current, {
    price: detail.price, memo: detail.memo, summary: detail.summary,
    detailLoaded: true, links: null
  });
}

function carryBookDetailEntries_(payload) {
  const items = {};
  const manager = window.ShumiLibraryLocalIndex;
  if (!payload || payload.version !== 2 || typeof payload.datasetRevision !== 'string' ||
      !/^[A-Za-z0-9_-]+$/.test(payload.datasetRevision) || payload.datasetRevision === 'unavailable' ||
      !manager || typeof manager.matchBookDetail !== 'function' ||
      typeof manager.getBookById !== 'function') return items;

  for (const [key, entry] of recentBookDetailEntries_(payload)) {
    const detail = entry.detail;
    if (!detail || !detail.bookId || detailContentMatchesIndex_(detail) !== true ||
        key !== getBookDetailCacheKey_(detail, payload.datasetRevision)) continue;
    const current = rebuildVerifiedBookDetail_(detail);
    if (current) items[getBookDetailCacheKey_(current)] = { savedAt: entry.savedAt, detail: current };
  }
  return items;
}

function syncPersistentBookDetailRevision_(revision) {
  const payload = readPersistentBookDetailCache_();
  if (payload && payload.version === 2 && payload.datasetRevision === revision) return;

  // The startup fallback can announce a revision before its index arrives.
  // Old keys stay inaccessible. Leave them on disk until we can check them.
  const manager = window.ShumiLibraryLocalIndex;
  if (payload && payload.version === 2 && payload.datasetRevision &&
      manager && typeof manager.matchBookDetail === 'function' &&
      manager.getRevision() !== revision) return;

  const items = carryBookDetailEntries_(payload);
  // Only a second notification for the same revision can leave entries here.
  // Include foreground replies received while the index was still downloading.
  for (const [key, entry] of bookDetailCache) {
    if (detailContentMatchesIndex_(entry.detail) !== false) items[key] = entry;
  }
  writePersistentBookDetailCache_({
    version: 2, datasetRevision: revision,
    items: Object.fromEntries(recentBookDetailEntries_({ items }))
  });
}

function syncBookDetailCacheRevision_(datasetRevision) {
  const revision = String(datasetRevision || '').trim();
  if (!revision) return;
  if (revision === currentDatasetRevision) {
    syncPersistentBookDetailRevision_(revision);
    return;
  }

  currentDatasetRevision = revision;
  bookDetailRequestGeneration += 1;
  bookDetailCache.clear();
  const cancelledCallbacks = Array.from(bookDetailInFlightCallbacks.values()).flat();
  bookDetailInFlightCallbacks.clear();

  syncPersistentBookDetailRevision_(revision);
  // Release waiters before a response from the previous dataset can arrive.
  cancelledCallbacks.forEach(callback => callback(null, createStaleBookDetailError_()));
  invalidateSeriesBooksRequests_();
}

function createStaleBookDetailError_() {
  const error = new Error('Book dataset changed during detail loading');
  error.code = 'BOOK_DETAIL_STALE';
  return error;
}

if (pendingBookDetailCacheRevision) {
  const queuedRevision = pendingBookDetailCacheRevision;
  pendingBookDetailCacheRevision = '';
  syncBookDetailCacheRevision_(queuedRevision);
}

function rememberPersistentBookDetail_(key, entry) {
  // A shelf can be opened before IndexedDB has supplied the saved revision.
  // Keep that reply in memory without relabelling the previous disk cache.
  if (!currentDatasetRevision || currentDatasetRevision === 'unavailable') return;
  const payload = readPersistentBookDetailCache_();
  if (!payload || payload.datasetRevision !== currentDatasetRevision) return;

  payload.items[key] = entry;

  schedulePersistentBookDetailSave_();
}

function schedulePersistentBookDetailSave_() {
  if (bookDetailPersistentSaveTimer) return;
  bookDetailPersistentSaveTimer = window.setTimeout(flushPersistentBookDetailSave_, BOOK_DETAIL_PERSISTENT_SAVE_DELAY_MS);
}

function flushPersistentBookDetailSave_() {
  if (!bookDetailPersistentSaveTimer) return;
  const payload = bookDetailPersistentCachePayload;
  if (!payload || !payload.items) {
    window.clearTimeout(bookDetailPersistentSaveTimer);
    bookDetailPersistentSaveTimer = 0;
    return;
  }
  payload.items = Object.fromEntries(recentBookDetailEntries_(payload));
  writePersistentBookDetailCache_(payload);
}

window.addEventListener('pagehide', flushPersistentBookDetailSave_);
document.addEventListener('visibilitychange', function() {
  if (document.visibilityState === 'hidden') flushPersistentBookDetailSave_();
});

function isPersistentBookDetailMatch_(book, detail) {
  if (!book || !detail) return false;

  const bookId = String(book.bookId || '').trim();
  const detailBookId = String(detail.bookId || '').trim();
  if (bookId && detailBookId) return bookId === detailBookId;

  const identityFields = ['title', 'isbn', 'shelf', 'location'];
  for (let i = 0; i < identityFields.length; i++) {
    const field = identityFields[i];
    const bookValue = String(book[field] || '').trim();
    const detailValue = String(detail[field] || '').trim();
    if (bookValue && detailValue && bookValue !== detailValue) return false;
  }

  return true;
}

function getPersistentBookDetail_(book, key) {
  const payload = readPersistentBookDetailCache_();
  if (!payload || !key || !payload.items) return null;
  if (!currentDatasetRevision || payload.version !== 2 || payload.datasetRevision !== currentDatasetRevision) {
    return null;
  }

  const entry = payload.items[key];
  if (!entry || !entry.detail || typeof entry.detail !== 'object') return null;

  if (!isBookDetailEntryFresh_(entry, Date.now()) || detailContentMatchesIndex_(entry.detail) === false) {
    delete payload.items[key];
    schedulePersistentBookDetailSave_();
    return null;
  }

  if (!isPersistentBookDetailMatch_(book, entry.detail)) return null;
  return entry;
}

function mergeDeferredBookDetails_(book, detail) {
  if (!book || !detail || typeof detail !== 'object') return book;

  const entry = bookDetailCache.get(getBookDetailCacheKey_(book));
  const savedAt = entry && entry.detail === detail ? entry.savedAt : Date.now();
  if (detailContentMatchesIndex_(detail) === true) {
    detail = rebuildVerifiedBookDetail_(detail);
    if (!detail) return book;
  }
  if (book.isbn !== detail.isbn && detail.isbn !== undefined) {
    book.img = '';
    book.img400 = '';
  }
  Object.keys(detail).forEach(key => {
    book[key] = detail[key];
  });
  book.detailLoaded = true;
  book.detailSavedAt = savedAt;
  book.seriesCountRevision = String(currentDatasetRevision || '');
  book.detailLoading = false;
  book.detailError = '';
  return book;
}

function replaceDeferredBookReference_(book, merged, index, dataArr, seriesContext) {
  if (Array.isArray(dataArr) && dataArr[index] === book) {
    dataArr[index] = merged;
  }

  if (isBookPopupOpen_() && Array.isArray(popupData) && !isSeriesPopupOpen_() && popupData[popupIndex] === book) {
    popupData[popupIndex] = merged;
    showPopup(merged, popupIndex, popupData, popupSeriesContext || seriesContext);
  }
}

function handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, options, detail, error) {
  const opt = options || {};
  if (opt.detailGeneration !== undefined && opt.detailGeneration !== bookDetailRequestGeneration) {
    // A deferred render must not clear the flags belonging to a newer request.
    if (book.detailRequestGeneration !== undefined && book.detailRequestGeneration !== opt.detailGeneration) {
      if (typeof opt.onDone === 'function') opt.onDone(null);
      return;
    }
    detail = null;
    error = createStaleBookDetailError_();
  }
  book.detailLoading = false;
  book.detailPrefetching = false;
  book.detailRequestGeneration = undefined;

  if (error && error.code === 'BOOK_DETAIL_STALE') {
    book.detailError = '';
    if (typeof opt.onDone === 'function') opt.onDone(null);
    if (isBookPopupOpen_() && Array.isArray(popupData) && !isSeriesPopupOpen_() && popupData[popupIndex] === book) {
      schedulePopupCurrentDetailRender_(book, popupIndex, popupData, popupSeriesContext, 1);
    }
    return;
  }

  if (detail && (!isPersistentBookDetailMatch_(book, detail) || detailContentMatchesIndex_(detail) === false)) {
    detail = null;
    error = new Error('Book detail identity or content mismatch');
    const revision = currentDatasetRevision;
    const localIndexManager = window.ShumiLibraryLocalIndex;
    if (!opt.prefetch && localIndexManager && typeof localIndexManager.checkForUpdates === 'function') {
      // A newer GAS reply can beat the index download. Retry only for the
      // visible book, and only if the index actually moved to another revision.
      Promise.resolve(localIndexManager.checkForUpdates()).then(function() {
        if (revision !== currentDatasetRevision && !book.detailLoading && !book.detailLoaded &&
            isBookPopupOpen_() && !isSeriesPopupOpen_() && popupData?.[popupIndex] === book) {
          schedulePopupCurrentDetailRender_(book, popupIndex, popupData, popupSeriesContext, 1);
        }
      }).catch(function() {});
    }
  }

  if (detail) {
    const merged = mergeDeferredBookDetails_(book, detail);
    replaceDeferredBookReference_(book, merged, index, dataArr, seriesContext);
    if (typeof opt.onDone === 'function') opt.onDone(merged);
    return;
  }

  if (!opt.prefetch) {
    if (error) console.warn('getBookDetailByRowIndex failed:', error);
    book.detailError = error && error.code === 'BOOK_DETAIL_TIMEOUT'
      ? 'あらすじの取得に時間がかかっています。もう一度読み込めます。'
      : '詳細データを取得できませんでした。もう一度読み込めます。';
    updatePopupDetailState_(book);
  }
  if (typeof opt.onDone === 'function') opt.onDone(null);
}

function runBookDetailRequest_(request, onSuccess, onFailure) {
  let settled = false;
  const transportCancels = [];
  const timer = window.setTimeout(function() {
    const error = new Error('Book detail request timed out');
    error.code = 'BOOK_DETAIL_TIMEOUT';
    finish_(onFailure, [error]);
  }, BOOK_DETAIL_REQUEST_TIMEOUT_MS);
  function finish_(callback, args) {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    transportCancels.splice(0).forEach(cancel => cancel());
    if (typeof callback === 'function') callback(...args);
  }
  try {
    request(
      (...args) => finish_(onSuccess, args),
      (...args) => finish_(onFailure, args),
      () => !settled,
      cancel => {
        if (typeof cancel !== 'function') return;
        if (settled) cancel();
        else transportCancels.push(cancel);
      }
    );
  } catch (error) {
    finish_(onFailure, [error]);
  }
}

function requestBookDetailTransport_(methodName, args, onSuccess, onFailure, registerCancel) {
  const transport = window.ShumiLibraryBookDetailApi;
  if (transport && typeof transport.request === 'function') {
    registerCancel(transport.request(methodName, args, onSuccess, onFailure));
    return;
  }
  // Native GAS has no cancellation API; the common deadline still rejects late replies.
  const runner = google.script.run.withSuccessHandler(onSuccess).withFailureHandler(onFailure);
  runner[methodName](...args);
}

function requestBookDetailByStableIdentity_(book, onSuccess, onFailure) {
  runBookDetailRequest_(function(onSuccess, onFailure, isActive, registerCancel) {
  const canUseRowIndex = book && book.rowIndex !== undefined && book.rowIndex !== null;
  const requestByRowIndex_ = function(previousError) {
    if (!isActive()) return;
    if (!canUseRowIndex) {
      if (typeof onFailure === 'function') onFailure(previousError || new Error('Book identity is unavailable'));
      return;
    }
    requestBookDetailTransport_('getBookDetailByRowIndex', [book.rowIndex], onSuccess, onFailure, registerCancel);
  };

  if (book && hasDisplayValue_(book.bookId)) {
    requestBookDetailTransport_('getBookDetailById', [book.bookId], onSuccess, function(error) {
        // GAS旧版とPages新版が一時的に混在しても、旧APIで表示を継続する。
        requestByRowIndex_(error);
      }, registerCancel);
    return;
  }

  requestByRowIndex_();
  }, onSuccess, onFailure);
}

function requestBookDetailsByStableIdentities_(books, onSuccess, onFailure) {
  runBookDetailRequest_(function(onSuccess, onFailure, isActive, registerCancel) {
  const targets = Array.isArray(books) ? books.filter(Boolean) : [];
  const canUseBookIds = targets.length > 0 && targets.every(book => hasDisplayValue_(book.bookId));
  const canUseRowIndexes = targets.length > 0 && targets.every(book =>
    book.rowIndex !== undefined && book.rowIndex !== null
  );

  const requestByRowIndexes_ = function(previousError) {
    if (!isActive()) return;
    if (!canUseRowIndexes) {
      if (typeof onFailure === 'function') onFailure(previousError || new Error('Book identities are unavailable'));
      return;
    }
    const rowIndexes = targets.map(book => book.rowIndex).join(',');
    requestBookDetailTransport_('getBookDetailsByRowIndexes', [rowIndexes],
      function(details) { onSuccess(details, false); }, onFailure, registerCancel);
  };

  if (canUseBookIds) {
    const bookIds = targets.map(book => book.bookId).join(',');
    requestBookDetailTransport_('getBookDetailsByIds', [bookIds],
      function(details) { onSuccess(details, true); }, function(error) {
        // 新UUID APIが未反映の短い配備差も、rowIndex互換APIで吸収する。
        requestByRowIndexes_(error);
      }, registerCancel);
    return;
  }

  requestByRowIndexes_();
  }, onSuccess, onFailure);
}

function getBookDetailPrefetchIdentity_(book) {
  if (!book) return '';
  const cacheKey = getBookDetailCacheKey_(book);
  if (cacheKey) return `key:${cacheKey}`;
  if (book.rowIndex !== undefined && book.rowIndex !== null && book.rowIndex !== '') {
    return `row:${book.rowIndex}`;
  }

  return '';
}

function clearStaleBookDetailPrefetch_() {
  if (!searchResultDetailPrefetchSource) return;
  if (
    lastResult !== searchResultDetailPrefetchSource ||
    lastResultKind !== searchResultDetailPrefetchKind
  ) {
    clearSearchResultBookDetailPrefetch_();
  }
}

function fetchDeferredBookDetails_(book, index, dataArr, seriesContext, options) {
  const requestGeneration = bookDetailRequestGeneration;
  const opt = Object.assign({}, options, { detailGeneration: requestGeneration });
  const cached = getCachedBookDetail_(book);
  if (cached) {
    const mergedFromCache = mergeDeferredBookDetails_(book, cached);
    replaceDeferredBookReference_(book, mergedFromCache, index, dataArr, seriesContext);
    if (typeof opt.onDone === 'function') opt.onDone(mergedFromCache);
    return;
  }

  const key = getBookDetailCacheKey_(book);
  if (key && bookDetailInFlightCallbacks.has(key)) {
    book.detailRequestGeneration = requestGeneration;
    book.detailLoading = true;
    book.detailPrefetching = Boolean(opt.prefetch);
    addBookDetailInFlightCallback_(key, function(detail, error) {
      handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, opt, detail, error);
    });
    return;
  }

  if (!shouldFetchDeferredBookDetails_(book)) {
    if (typeof opt.onDone === 'function') opt.onDone(null);
    return;
  }

  book.detailLoading = true;
  book.detailRequestGeneration = requestGeneration;
  book.detailPrefetching = Boolean(opt.prefetch);
  if (key) {
    addBookDetailInFlightCallback_(key, function(detail, error) {
      handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, opt, detail, error);
    });
  }

  requestBookDetailByStableIdentity_(
    book,
    function(detail) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      if (!detail) {
        if (key) {
          settleBookDetailInFlight_(key, null, null);
        } else {
          handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, opt, null, null);
        }
        return;
      }

      rememberBookDetail_(book, detail);
      if (key) {
        settleBookDetailInFlight_(key, detail, null);
      } else {
        handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, opt, detail, null);
      }
    },
    function(err) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      if (key) {
        settleBookDetailInFlight_(key, null, err);
      } else {
        handleDeferredBookDetailResult_(book, index, dataArr, seriesContext, opt, null, err);
      }
    }
  );
}

function removeBookDetailPrefetchItems_(books) {
  if (!Array.isArray(books) || !books.length || !bookDetailPrefetchQueue.length) return;
  const targets = new Set(books.map(getBookDetailPrefetchIdentity_).filter(Boolean));
  const targetObjects = new Set(books.filter(Boolean));
  if (!targets.size && !targetObjects.size) return;

  bookDetailPrefetchQueue = bookDetailPrefetchQueue.filter(item => {
    const identity = getBookDetailPrefetchIdentity_(item);
    if (!targetObjects.has(item) && (!identity || !targets.has(identity))) return true;
    item.detailQueued = false;
    return false;
  });
}

function collectPopupContextDetailTargets_(book, index, dataArr, options) {
  const opt = options || {};
  const mode = opt.mode || 'all';
  const targets = [];
  const seen = new Set();
  const baseIndex = Math.floor(Number(index));

  function addTarget_(targetBook, targetIndex, isCurrent) {
    if (!targetBook) return;
    const key = getBookDetailCacheKey_(targetBook);
    const id = key || `idx:${targetIndex}`;
    if (seen.has(id)) return;
    seen.add(id);
    targets.push({
      book: targetBook,
      index: targetIndex,
      options: {
        detailGeneration: bookDetailRequestGeneration,
        current: Boolean(isCurrent),
        prefetch: !isCurrent,
        force: Boolean(isCurrent && opt.forceCurrent),
        deferApplyMs: isCurrent ? Math.max(0, Number(opt.deferCurrentApplyMs || 0)) : 0
      }
    });
  }

  if (mode !== 'neighborsOnly') {
    addTarget_(book, Number.isFinite(baseIndex) ? baseIndex : index, true);
  }
  if (!Array.isArray(dataArr) || !Number.isFinite(baseIndex)) return targets;
  if (mode === 'currentOnly') return targets;

  for (let step = 1; step <= POPUP_DETAIL_PREFETCH_RADIUS; step += 1) {
    addTarget_(dataArr[baseIndex + step], baseIndex + step, false);
    addTarget_(dataArr[baseIndex - step], baseIndex - step, false);
  }

  return targets;
}

function handlePopupContextBookDetailResult_(target, dataArr, seriesContext, detail, error) {
  if (!target || !target.book) return;

  const delayMs = Math.max(0, Number(target.options && target.options.deferApplyMs || 0));
  const applyResult_ = function() {
    // Still settle the book after a swipe; replaceDeferredBookReference_ only
    // redraws it when it is the currently visible book.
    handleDeferredBookDetailResult_(
      target.book,
      target.index,
      dataArr,
      seriesContext,
      target.options || {},
      detail,
      error
    );
  };

  if (delayMs && !(error && error.code === 'BOOK_DETAIL_STALE')) {
    window.setTimeout(applyResult_, delayMs);
  } else {
    applyResult_();
  }
}

function fetchPopupContextBookDetails_(book, index, dataArr, seriesContext, options) {
  const requestGeneration = bookDetailRequestGeneration;
  const targets = collectPopupContextDetailTargets_(book, index, dataArr, options);
  if (!targets.length) return;

  const requestTargets = [];

  targets.forEach(target => {
    const targetBook = target.book;
    // A cached detail may still exist after the full book has already been
    // merged. Reapplying it would reopen the popup recursively.
    if (targetBook.detailLoaded !== false) return;
    const cached = getCachedBookDetail_(targetBook);
    if (cached) {
      handlePopupContextBookDetailResult_(target, dataArr, seriesContext, cached, null);
      return;
    }

    const key = getBookDetailCacheKey_(targetBook);
    if (key && bookDetailInFlightCallbacks.has(key)) {
      targetBook.detailRequestGeneration = requestGeneration;
      targetBook.detailLoading = true;
      targetBook.detailPrefetching = Boolean(target.options.prefetch);
      addBookDetailInFlightCallback_(key, function(detail, error) {
        handlePopupContextBookDetailResult_(target, dataArr, seriesContext, detail, error);
      });
      return;
    }

    if (!shouldFetchDeferredBookDetails_(targetBook, target.options)) return;
    requestTargets.push(target);
  });

  if (!requestTargets.length) return;
  removeBookDetailPrefetchItems_(requestTargets.map(target => target.book));

  requestTargets.forEach(target => {
    target.book.detailRequestGeneration = requestGeneration;
    target.book.detailLoading = true;
    target.book.detailPrefetching = Boolean(target.options.prefetch);
    const key = getBookDetailCacheKey_(target.book);
    if (key) {
      addBookDetailInFlightCallback_(key, function(detail, error) {
        handlePopupContextBookDetailResult_(target, dataArr, seriesContext, detail, error);
      });
    }
  });

  requestBookDetailsByStableIdentities_(
    requestTargets.map(target => target.book),
    function(details, usedBookIds) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      const detailByIdentity = new Map();
      (Array.isArray(details) ? details : []).forEach(detail => {
        const identity = usedBookIds ? detail && detail.bookId : detail && detail.rowIndex;
        if (identity !== undefined && identity !== null && identity !== '') {
          detailByIdentity.set(String(identity), detail);
        }
      });

      requestTargets.forEach(target => {
        const identity = usedBookIds ? target.book.bookId : target.book.rowIndex;
        const detail = detailByIdentity.get(String(identity));
        const key = getBookDetailCacheKey_(target.book);
        if (detail) rememberBookDetail_(target.book, detail);
        if (key) {
          settleBookDetailInFlight_(key, detail || null, null);
        } else {
          handlePopupContextBookDetailResult_(target, dataArr, seriesContext, detail || null, null);
        }
      });
    },
    function(err) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      requestTargets.forEach(target => {
        const key = getBookDetailCacheKey_(target.book);
        if (key) {
          settleBookDetailInFlight_(key, null, err);
        } else {
          handlePopupContextBookDetailResult_(target, dataArr, seriesContext, null, err);
        }
      });
    }
  );
}

function clearPopupNeighborDetailTimer_() {
  if (popupNeighborDetailTimer) {
    window.clearTimeout(popupNeighborDetailTimer);
    popupNeighborDetailTimer = 0;
  }
}

function clearPopupImagePrefetchTimer_() {
  if (popupImagePrefetchTimer) {
    window.clearTimeout(popupImagePrefetchTimer);
    popupImagePrefetchTimer = 0;
  }
}

function schedulePopupNeighborCoverPrefetch_(index, dataArr, delayMs) {
  clearPopupImagePrefetchTimer_();
  if (!Array.isArray(dataArr) || !dataArr.length) return;

  const targetIndex = Math.floor(Number(index));
  if (!Number.isFinite(targetIndex)) return;

  popupImagePrefetchTimer = window.setTimeout(function() {
    popupImagePrefetchTimer = 0;
    if (popupIndex !== targetIndex || popupData !== dataArr) return;
    if (typeof prefetchPopupNeighborCoverImages_ === 'function') {
      prefetchPopupNeighborCoverImages_(targetIndex, dataArr, POPUP_DETAIL_PREFETCH_RADIUS);
    }
  }, Math.max(0, Number(delayMs || POPUP_NEIGHBOR_IMAGE_DELAY_MS)));
}

function schedulePopupNeighborBookDetails_(index, dataArr, seriesContext, delayMs) {
  clearPopupNeighborDetailTimer_();
  if (!Array.isArray(dataArr) || !dataArr.length) return;

  const targetIndex = Math.floor(Number(index));
  if (!Number.isFinite(targetIndex)) return;
  const targetBook = dataArr[targetIndex];
  if (!targetBook) return;

  popupNeighborDetailTimer = window.setTimeout(function() {
    popupNeighborDetailTimer = 0;
    if (popupIndex !== targetIndex || popupData !== dataArr) return;
    fetchPopupContextBookDetails_(targetBook, targetIndex, dataArr, seriesContext, {
      mode: 'neighborsOnly'
    });
  }, Math.max(0, Number(delayMs || POPUP_NEIGHBOR_DETAIL_DELAY_MS)));
}

function processBookDetailPrefetchQueue_() {
  if (!canRunBackgroundBookDetailPrefetch_()) return;
  if (bookDetailPrefetchActive >= getBookDetailPrefetchConcurrency_()) return;

  const requestGeneration = bookDetailRequestGeneration;
  const prefetchOptions = { prefetch: true, detailGeneration: requestGeneration };
  const batch = [];
  while (bookDetailPrefetchQueue.length && batch.length < BOOK_DETAIL_PREFETCH_BATCH_SIZE) {
    const item = bookDetailPrefetchQueue.shift();
    if (!item) continue;
    item.detailQueued = false;
    if (!shouldFetchDeferredBookDetails_(item) || getCachedBookDetail_(item)) continue;
    const inFlightKey = getBookDetailCacheKey_(item);
    if (inFlightKey && bookDetailInFlightCallbacks.has(inFlightKey)) {
      item.detailRequestGeneration = requestGeneration;
      item.detailLoading = true;
      item.detailPrefetching = true;
      addBookDetailInFlightCallback_(inFlightKey, function(detail, error) {
        handleDeferredBookDetailResult_(item, -1, null, null, prefetchOptions, detail, error);
      });
      continue;
    }
    batch.push(item);
  }

  if (!batch.length) {
    if (bookDetailPrefetchQueue.length) scheduleBookDetailPrefetchQueue_(false);
    return;
  }

  bookDetailPrefetchActive += 1;
  batch.forEach(book => {
    book.detailRequestGeneration = requestGeneration;
    book.detailLoading = true;
    book.detailPrefetching = true;
    const key = getBookDetailCacheKey_(book);
    if (key) {
      addBookDetailInFlightCallback_(key, function(detail, error) {
        handleDeferredBookDetailResult_(book, -1, null, null, prefetchOptions, detail, error);
      });
    }
  });

  requestBookDetailsByStableIdentities_(
    batch,
    function(details, usedBookIds) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      const detailByIdentity = new Map();
      (Array.isArray(details) ? details : []).forEach(detail => {
        const identity = usedBookIds ? detail && detail.bookId : detail && detail.rowIndex;
        if (identity !== undefined && identity !== null && identity !== '') {
          detailByIdentity.set(String(identity), detail);
        }
      });

      batch.forEach(book => {
        const identity = usedBookIds ? book.bookId : book.rowIndex;
        const detail = detailByIdentity.get(String(identity));
        const key = getBookDetailCacheKey_(book);
        if (detail) rememberBookDetail_(book, detail);
        if (key) {
          settleBookDetailInFlight_(key, detail || null, null);
        } else {
          handleDeferredBookDetailResult_(book, -1, null, null, prefetchOptions, detail || null, null);
        }
      });
    },
    function(err) {
      if (requestGeneration !== bookDetailRequestGeneration) return;
      batch.forEach(book => {
        const key = getBookDetailCacheKey_(book);
        if (key) {
          settleBookDetailInFlight_(key, null, err);
        } else {
          handleDeferredBookDetailResult_(book, -1, null, null, prefetchOptions, null, err);
        }
      });
    }
  );

  window.setTimeout(function waitForPrefetchBatch_() {
    const stillLoading = batch.some(book => book && book.detailLoading && book.detailRequestGeneration === requestGeneration);
    if (stillLoading) {
      window.setTimeout(waitForPrefetchBatch_, 120);
      return;
    }

    bookDetailPrefetchActive = Math.max(0, bookDetailPrefetchActive - 1);
    if (bookDetailPrefetchQueue.length) {
      scheduleBookDetailPrefetchQueue_(false);
    }
  }, 120);

  if (bookDetailPrefetchQueue.length && bookDetailPrefetchActive < getBookDetailPrefetchConcurrency_()) {
    scheduleBookDetailPrefetchQueue_(false);
  }
}

function clearBookDetailPrefetchSchedule_() {
  if (bookDetailPrefetchTimer) {
    window.clearTimeout(bookDetailPrefetchTimer);
    bookDetailPrefetchTimer = 0;
  }
  if (
    bookDetailPrefetchIdleTimer &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(bookDetailPrefetchIdleTimer);
    bookDetailPrefetchIdleTimer = 0;
  }
}

function resumeBookDetailPrefetchQueue_() {
  if (!bookDetailPrefetchQueue.length || !canPrefetchBookDetails_()) return;
  scheduleBookDetailPrefetchQueue_(false);
}

function scheduleBookDetailPrefetchQueue_(priority) {
  clearBookDetailPrefetchSchedule_();
  const delay = priority ? BOOK_DETAIL_PREFETCH_PRIORITY_DELAY_MS : BOOK_DETAIL_PREFETCH_IDLE_DELAY_MS;

  bookDetailPrefetchTimer = window.setTimeout(function() {
    bookDetailPrefetchTimer = 0;
    const run = function() {
      bookDetailPrefetchIdleTimer = 0;
      processBookDetailPrefetchQueue_();
    };

    if (!priority && typeof window.requestIdleCallback === 'function') {
      bookDetailPrefetchIdleTimer = window.requestIdleCallback(run, { timeout: 900 });
    } else {
      run();
    }
  }, delay);
}

function trimBookDetailPrefetchQueue_() {
  if (bookDetailPrefetchQueue.length <= BOOK_DETAIL_PREFETCH_QUEUE_LIMIT) return;
  const overflow = bookDetailPrefetchQueue.splice(BOOK_DETAIL_PREFETCH_QUEUE_LIMIT);
  overflow.forEach(item => {
    if (item) item.detailQueued = false;
  });
}

function enqueueBookDetailPrefetch_(book, priority) {
  if (!book) return false;
  const identity = getBookDetailPrefetchIdentity_(book);
  let existingIndex = -1;
  for (let i = 0; i < bookDetailPrefetchQueue.length; i += 1) {
    const item = bookDetailPrefetchQueue[i];
    if (item === book || (identity && getBookDetailPrefetchIdentity_(item) === identity)) {
      existingIndex = i;
      break;
    }
  }

  if (existingIndex >= 0) {
    const existing = bookDetailPrefetchQueue[existingIndex];
    if (existing !== book) {
      existing.detailQueued = false;
      bookDetailPrefetchQueue[existingIndex] = book;
    }
    if (priority && existingIndex > 0) {
      bookDetailPrefetchQueue.splice(existingIndex, 1);
      bookDetailPrefetchQueue.unshift(book);
    }
    book.detailQueued = true;
    return true;
  }

  book.detailQueued = true;
  if (priority) {
    bookDetailPrefetchQueue.unshift(book);
  } else {
    bookDetailPrefetchQueue.push(book);
  }
  trimBookDetailPrefetchQueue_();
  return bookDetailPrefetchQueue.includes(book);
}

function prioritizeBookDetailPrefetch_(books, options) {
  if (!Array.isArray(books) || !books.length || !canPrefetchBookDetails_()) return;

  const opt = options || {};
  const oldQueue = bookDetailPrefetchQueue.slice();
  const priorityBooks = [];
  const seen = new Set();
  const addCandidate_ = function(book) {
    if (!book || !shouldFetchDeferredBookDetails_(book) || getCachedBookDetail_(book)) return;
    const identity = getBookDetailPrefetchIdentity_(book);
    const key = identity || book;
    if (seen.has(key)) return;
    seen.add(key);
    priorityBooks.push(book);
  };

  books.forEach(addCandidate_);
  oldQueue.forEach(addCandidate_);

  oldQueue.forEach(book => {
    if (book) book.detailQueued = false;
  });
  bookDetailPrefetchQueue = priorityBooks.slice(0, BOOK_DETAIL_PREFETCH_QUEUE_LIMIT);
  bookDetailPrefetchQueue.forEach(book => { book.detailQueued = true; });

  if (
    bookDetailPrefetchQueue.length &&
    (!isBookPopupOpen_() || isSeriesPopupOpen_() || opt.allowModal)
  ) {
    scheduleBookDetailPrefetchQueue_(Boolean(opt.priority));
  }
}

function queueBookDetailPrefetch_(book, priority) {
  if (!canRunBackgroundBookDetailPrefetch_()) return;
  if (!shouldFetchDeferredBookDetails_(book) || getCachedBookDetail_(book)) return;

  enqueueBookDetailPrefetch_(book, Boolean(priority));

  scheduleBookDetailPrefetchQueue_(Boolean(priority));
}

function clearSearchResultBookDetailPrefetch_() {
  searchResultDetailPrefetchGeneration += 1;
  searchResultDetailPrefetchSource = null;
  searchResultDetailPrefetchKind = 'none';

  if (searchResultDetailPrefetchTimer) {
    window.clearTimeout(searchResultDetailPrefetchTimer);
    searchResultDetailPrefetchTimer = 0;
  }
  if (
    searchResultDetailPrefetchIdleTimer &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(searchResultDetailPrefetchIdleTimer);
    searchResultDetailPrefetchIdleTimer = 0;
  }

  bookDetailPrefetchQueue.forEach(book => {
    if (book) book.detailQueued = false;
  });
  bookDetailPrefetchQueue = [];
  clearBookDetailPrefetchSchedule_();
}

function syncSearchResultBookDetailPrefetch_(books, resultKind) {
  const kind = String(resultKind || 'none');
  const isSearchResult = (kind === 'search' || kind === 'random') &&
    !(typeof savedSearchSources_ !== 'undefined' && savedSearchSources_.has(books));
  if (!isSearchResult || !Array.isArray(books) || !books.length) {
    if (searchResultDetailPrefetchSource || searchResultDetailPrefetchKind !== 'none') {
      clearSearchResultBookDetailPrefetch_();
    }
    return;
  }

  if (
    searchResultDetailPrefetchSource === books &&
    searchResultDetailPrefetchKind === kind
  ) {
    return;
  }

  clearSearchResultBookDetailPrefetch_();
  searchResultDetailPrefetchSource = books;
  searchResultDetailPrefetchKind = kind;
  const generation = searchResultDetailPrefetchGeneration;

  if (!canPrefetchBookDetails_()) return;

  const run = function() {
    searchResultDetailPrefetchIdleTimer = 0;
    if (
      generation !== searchResultDetailPrefetchGeneration ||
      searchResultDetailPrefetchSource !== books ||
      searchResultDetailPrefetchKind !== kind ||
      lastResult !== books ||
      lastResultKind !== kind
    ) {
      return;
    }

    const seen = new Set();
    books.some(book => {
      if (!shouldFetchDeferredBookDetails_(book) || getCachedBookDetail_(book)) return;
      const key = getBookDetailCacheKey_(book);
      const id = key || `row:${book.rowIndex}`;
      if (seen.has(id)) return;
      seen.add(id);
      enqueueBookDetailPrefetch_(book, false);
      return bookDetailPrefetchQueue.length >= BOOK_DETAIL_PREFETCH_QUEUE_LIMIT;
    });

    resumeBookDetailPrefetchQueue_();
  };

  searchResultDetailPrefetchTimer = window.setTimeout(function() {
    searchResultDetailPrefetchTimer = 0;
    if (typeof window.requestIdleCallback === 'function') {
      searchResultDetailPrefetchIdleTimer = window.requestIdleCallback(run, {
        timeout: SEARCH_RESULT_DETAIL_PREFETCH_TIMEOUT_MS
      });
    } else {
      run();
    }
  }, SEARCH_RESULT_DETAIL_PREFETCH_DELAY_MS);
}

function warmPopupNeighborDetails_(index, dataArr) {
  if (!Array.isArray(dataArr) || !dataArr.length || !canPrefetchBookDetails_()) return;

  const baseIndex = Math.floor(Number(index));
  if (!Number.isFinite(baseIndex)) return;

  for (let step = 1; step <= POPUP_DETAIL_PREFETCH_RADIUS; step += 1) {
    const nextBook = dataArr[baseIndex + step];
    const prevBook = dataArr[baseIndex - step];
    if (nextBook) queueBookDetailPrefetch_(nextBook, step === 1);
    if (prevBook) queueBookDetailPrefetch_(prevBook, step === 1);
  }
}

function resetBookDetailPrefetchObserver_() {
  if (bookDetailPrefetchObserver && typeof bookDetailPrefetchObserver.disconnect === 'function') {
    bookDetailPrefetchObserver.disconnect();
  }
  bookDetailPrefetchObserver = null;
}

function getBookDetailPrefetchObserver_() {
  if (!('IntersectionObserver' in window)) return null;
  if (bookDetailPrefetchObserver) return bookDetailPrefetchObserver;

  bookDetailPrefetchObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      const book = entry.target && entry.target.__bookDetailPrefetchBook;
      if (book) queueBookDetailPrefetch_(book, false);
      if (bookDetailPrefetchObserver) bookDetailPrefetchObserver.unobserve(entry.target);
    });
  }, {
    root: null,
    rootMargin: '360px 80px',
    threshold: 0.01
  });

  return bookDetailPrefetchObserver;
}

function observeBookDetailPrefetch_(element, book) {
  if (!element || !shouldFetchDeferredBookDetails_(book)) return;

  element.__bookDetailPrefetchBook = book;
  const observer = getBookDetailPrefetchObserver_();
  if (observer) observer.observe(element);

  element.addEventListener('pointerenter', function() {
    queueBookDetailPrefetch_(book, true);
  }, { passive: true });
  element.addEventListener('touchstart', function() {
    queueBookDetailPrefetch_(book, true);
  }, { passive: true });
  element.addEventListener('focus', function() {
    queueBookDetailPrefetch_(book, true);
  }, { passive: true });
}

function buildPopupDetailLoadingHtml_(book) {
  if (!book || book.detailLoaded !== false) return '';
  if (book.detailError) {
    return `<div class="popup-detail-loading" aria-live="polite">
      <div class="popup-detail-state error">${escapeHtml(book.detailError)}</div>
      <button type="button" class="popup-action-btn popup-detail-retry">もう一度読み込む</button>
    </div>`;
  }
  return `
    <div class="popup-detail-loading" aria-live="polite">
      <div class="popup-detail-state loading">${escapeHtml(getPwaLibrarianText_('popup.detailLoading', 'あらすじを読み込んでいます'))}</div>
      <div class="popup-detail-skeleton" aria-hidden="true">
        <span class="popup-detail-skeleton-line wide"></span>
        <span class="popup-detail-skeleton-line"></span>
      </div>
    </div>
  `;
}

function bindPopupDetailRetry_(info, book) {
  const retry = info && info.querySelector('.popup-detail-retry');
  if (!retry) return;
  retry.onclick = function(event) {
    event.preventDefault();
    event.stopPropagation();
    if (!isBookPopupOpen_() || !Array.isArray(popupData) || popupData[popupIndex] !== book) return;
    book.detailError = '';
    updatePopupDetailState_(book);
    fetchPopupContextBookDetails_(book, popupIndex, popupData, popupSeriesContext, { mode: 'currentOnly', forceCurrent: true });
  };
}

function updatePopupDetailState_(book) {
  if (!isBookPopupOpen_() || !Array.isArray(popupData) || popupData[popupIndex] !== book) return;
  updatePopupCardBack_(book);
  const info = document.getElementById('image-popup-info');
  const state = info && info.querySelector('.popup-detail-loading');
  if (!state) return;
  state.outerHTML = buildPopupDetailLoadingHtml_(book);
  bindPopupDetailRetry_(info, book);
}

function closeCoverFullscreen_() {
  const overlay = document.getElementById('cover-fullscreen-overlay');
  const img = document.getElementById('cover-fullscreen-img');
  const caption = document.getElementById('cover-fullscreen-caption');
  if (!overlay || overlay.style.display === 'none') return;

  overlay.style.display = 'none';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.onclick = null;
  overlay.ontouchstart = null;
  overlay.ontouchmove = null;
  overlay.ontouchend = null;
  overlay.onpointerdown = null;
  overlay.onpointermove = null;
  overlay.onpointerup = null;
  overlay.onpointercancel = null;
  overlay.onmousedown = null;
  overlay.onmousemove = null;
  overlay.onmouseup = null;
  overlay.onmouseleave = null;
  overlay.style.removeProperty('--cover-drag-y');
  overlay.style.removeProperty('--cover-drag-opacity');
  document.body.classList.remove('cover-fullscreen-open');
  if (img) {
    cancelBookImageLoad_(img);
    img.removeAttribute('src');
    img.removeAttribute('role');
    img.removeAttribute('tabindex');
    img.removeAttribute('aria-label');
    img.removeAttribute('draggable');
    img.onclick = null;
    img.onkeydown = null;
    img.classList.remove('book-image-loading', 'book-image-loaded');
  }
  if (caption) caption.textContent = '';
  document.onkeydown = coverFullscreenPreviousKeydown || null;
  coverFullscreenPreviousKeydown = null;
  const bookOverlay = document.getElementById('image-popup-overlay');
  if (bookOverlay) bookOverlay.inert = false;
  if (coverFocusReturn_ && coverFocusReturn_.isConnected) coverFocusReturn_.focus({ preventScroll: true });
  coverFocusReturn_ = null;
}

function openCoverFullscreen_(book) {
  const overlay = document.getElementById('cover-fullscreen-overlay');
  const img = document.getElementById('cover-fullscreen-img');
  const caption = document.getElementById('cover-fullscreen-caption');
  const closeBtn = document.getElementById('cover-fullscreen-close');
  if (!overlay || !img || !closeBtn || !book) return;
  cancelBookLift_();

  img.alt = `${book.title || '表紙'} の拡大画像`;
  img.setAttribute('role', 'button');
  img.setAttribute('tabindex', '0');
  img.setAttribute('aria-label', '拡大表示を閉じる');
  img.setAttribute('draggable', 'false');
  setupBookImageElement_(img, book, {
    track: false,
    loading: 'eager',
    fetchPriority: 'high'
  });
  if (caption) caption.textContent = book.title || '';

  overlay.style.display = 'flex';
  overlay.setAttribute('aria-hidden', 'false');
  coverFocusReturn_ = document.activeElement;
  const bookOverlay = document.getElementById('image-popup-overlay');
  if (bookOverlay) bookOverlay.inert = true;
  closeBtn.focus({ preventScroll: true });
  document.body.classList.add('cover-fullscreen-open');

  coverFullscreenPreviousKeydown = document.onkeydown;
  document.onkeydown = function(e) {
    if (e.key === 'Escape') {
      closeCoverFullscreen_();
    }
  };

  overlay.onclick = function(e) {
    if (e.target === overlay) closeCoverFullscreen_();
  };

  img.onclick = function(e) {
    e.stopPropagation();
    closeCoverFullscreen_();
  };
  img.onkeydown = function(e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      closeCoverFullscreen_();
    }
  };
  closeBtn.onclick = function(e) {
    e.stopPropagation();
    closeCoverFullscreen_();
  };
}

function cloneSeriesBook_(book) {
  return Object.assign({}, book, {
    seriesCountRevision: String(currentDatasetRevision || ''),
    contributors: Array.isArray(book.contributors) ? book.contributors.slice() : [],
    genreMeta: Array.isArray(book.genreMeta) ? book.genreMeta.map(item => Object.assign({}, item)) : []
  });
}

function isCompleteSeriesBooks_(key, books, expectedCount) {
  if (!Array.isArray(books) || !books.length || books.length < expectedCount) return false;
  const identities = new Set();
  return books.every(book => {
    if (!book || String(book.seriesKeyAuto || '').trim() !== key || !String(book.title || '').trim() ||
        Number(book.seriesCount || 0) > books.length) return false;
    const identity = book.bookId ? 'id:' + book.bookId
      : Number.isInteger(book.rowIndex) && book.rowIndex >= 0 ? 'row:' + book.rowIndex : '';
    if (!identity || identities.has(identity)) return false;
    identities.add(identity);
    return true;
  });
}

function getExpectedSeriesBooksCount_(sourceBook, group) {
  const source = group || sourceBook;
  if (source.seriesCountRevision === undefined) {
    source.seriesCountRevision = sourceBook.seriesCountRevision === undefined
      ? String(currentDatasetRevision || '') : sourceBook.seriesCountRevision;
  }
  // A previously rendered search/detail may retain a count from before deletion.
  // New-revision members' own counts prove completeness instead of that old count.
  if (source.seriesCountRevision !== String(currentDatasetRevision || '')) return 1;
  return Math.max(1, group && group.books.length || 0, Number(group && group.ownedCount) || 0, Number(sourceBook.seriesCount) || 0);
}

function createStaleSeriesBooksError_() {
  const error = new Error('Series dataset changed during loading');
  error.code = 'SERIES_BOOKS_STALE';
  return error;
}

function invalidateSeriesBooksRequests_() {
  seriesBooksCache_.clear();
  const pending = Array.from(seriesBooksInFlight_.values());
  seriesBooksInFlight_.clear();
  pending.forEach(entry => {
    entry.settled = true;
    if (typeof entry.cancel === 'function') entry.cancel();
    pwaPerfEnd_(entry.perf, { ok: false, code: 'SERIES_BOOKS_STALE' });
    entry.waiters.forEach(waiter => waiter.failure(createStaleSeriesBooksError_()));
  });
}

function requestSeriesBooksTransport_(key, revision, success, failure, expectedCount) {
  const transport = window.ShumiLibrarySeriesApi;
  if (transport && typeof transport.request === 'function') return transport.request(key, revision, success, failure, expectedCount);
  // Native google.script.run has no transport timer; provide the same single deadline.
  let settled = false;
  const timer = window.setTimeout(() => {
    const error = new Error('通信がタイムアウトしました。時間を置いて再度お試しください。');
    error.code = 'TIMEOUT';
    finish_(failure, error);
  }, SERIES_BOOKS_REQUEST_TIMEOUT_MS);
  function finish_(callback, value) {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    callback(value);
  }
  try {
    google.script.run.withSuccessHandler(books => finish_(success, books))
      .withFailureHandler(error => finish_(failure, error)).getBooksBySeriesKey(key);
  } catch (error) { finish_(failure, error); }
  return () => { settled = true; window.clearTimeout(timer); };
}

function fetchSeriesBooks_(seriesKey, expectedCount, success, failure, allowSaved) {
  const key = String(seriesKey || '').trim();
  const revision = String(currentDatasetRevision || '');
  const cacheKey = JSON.stringify([revision, key]);
  const expected = Math.max(1, Number(expectedCount) || 0);
  if (allowSaved) {
    const books = readBrowseSnapshot_('series', { key, revision, expectedCount: expected });
    if (books && isCompleteSeriesBooks_(key, books, expected)) {
      pwaPerfRecord_('series:load', 0, { source: 'saved', revision, count: books.length });
      success(books);
      return;
    }
  }
  const cached = seriesBooksCache_.get(cacheKey);
  const manager = window.ShumiLibraryLocalIndex;
  const localCacheReady = !cached || cached.source !== 'local' || Boolean(manager &&
    typeof manager.getCompleteSeriesBooks === 'function' && manager.getCompleteSeriesBooks(key, revision));
  if (cached && localCacheReady && isCompleteSeriesBooks_(key, cached.books, expected)) {
    pwaPerfRecord_('series:load', 0, { source: 'cache', revision, count: cached.books.length });
    success(cached.books.map(cloneSeriesBook_));
    return;
  }
  const existing = seriesBooksInFlight_.get(cacheKey);
  if (existing) {
    existing.expectedCount = Math.max(existing.expectedCount, expected);
    existing.waiters.push({ success, failure });
    return;
  }
  const entry = { settled: false, expectedCount: expected, waiters: [{ success, failure }], cancel: null };
  seriesBooksInFlight_.set(cacheKey, entry);
  const perf = pwaPerfStart_('series:load', { revision, shared: true });
  entry.perf = perf;
  function finish_(books, error, meta) {
    if (entry.settled || seriesBooksInFlight_.get(cacheKey) !== entry) return;
    entry.settled = true;
    seriesBooksInFlight_.delete(cacheKey);
    if (revision !== String(currentDatasetRevision || '')) error = createStaleSeriesBooksError_();
    if (!error && !isCompleteSeriesBooks_(key, books, entry.expectedCount)) {
      error = new Error('シリーズ全巻の情報を確認できませんでした。');
      error.code = 'SERIES_BOOKS_INCOMPLETE';
    }
    pwaPerfEnd_(perf, { ok: !error, source: meta && meta.source || 'remote', count: Array.isArray(books) ? books.length : 0, code: error && error.code });
    if (!error) {
      seriesBooksCache_.set(cacheKey, { source: meta && meta.source || 'remote', books: books.map(cloneSeriesBook_) });
      while (seriesBooksCache_.size > SERIES_BOOKS_CACHE_LIMIT) seriesBooksCache_.delete(seriesBooksCache_.keys().next().value);
    }
    entry.waiters.forEach(waiter => {
      if (error) waiter.failure(error);
      else waiter.success(books.map(cloneSeriesBook_));
    });
  }
  try {
    entry.cancel = requestSeriesBooksTransport_(key, revision, (books, meta) => finish_(books, null, meta), error => finish_(null, error), expected);
  } catch (error) { finish_(null, error); }
}

function notifySeriesPanelRequestResult_(error) {
  const pwa = window.ShumiLibraryPwa;
  if (!pwa) return;
  if (error && typeof pwa.handleApiFailure === 'function') pwa.handleApiFailure(error);
  else if (!error && typeof pwa.clearApiFailure === 'function') pwa.clearApiFailure();
}

function openSeriesPanel(sourceBook) {
  if (!sourceBook || !sourceBook.seriesKeyAuto) return;
  resetPopupCardFlip_();
  const requestGeneration = ++popupSeriesRequestGeneration_;
  const requestRevision = currentDatasetRevision;

  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  const img = document.getElementById('image-popup-img');
  const info = document.getElementById('image-popup-info');
  const prevBtn = document.getElementById('popup-prev');
  const nextBtn = document.getElementById('popup-next');
  const returnContext = {
    index: popupIndex,
    data: popupData,
    seriesContext: popupSeriesContext
  };

  overlay.style.display = 'flex';
  setPopupModalOpen_(true);
  if (popupContent) {
    popupContent.classList.add('series-mode');
    popupContent.classList.remove('search-result-series-mode');
    popupContent.setAttribute('aria-label', `${sourceBook.seriesSearchTitle || sourceBook.title || 'シリーズ'}のシリーズ一覧`);
  }
  if (!savedSearchSources_.has(sourceBook)) prioritizeBookDetailPrefetch_([sourceBook], { priority: true, allowModal: true });
  img.style.display = 'none';
  prevBtn.style.display = 'none';
  nextBtn.style.display = 'none';
  clearPopupTouchHandlers_();

  info.innerHTML = `
    <div class="series-panel">
      <div class="series-panel-title">${escapeHtml(getPwaLibrarianText_('series.loading', 'シリーズ一覧を読み込み中...'))}</div>
      <div class="series-panel-subtitle">${escapeHtml(sourceBook.seriesSearchTitle || sourceBook.title || '')}</div>
    </div>
  `;

  fetchSeriesBooks_(sourceBook.seriesKeyAuto, getExpectedSeriesBooksCount_(sourceBook), function(seriesBooks) {
      if (requestGeneration !== popupSeriesRequestGeneration_) return;
      if (requestRevision !== currentDatasetRevision) { openSeriesPanel(sourceBook); return; }
      if (!savedSearchSources_.has(seriesBooks)) notifySeriesPanelRequestResult_();
      showSeriesPanel(sourceBook, Array.isArray(seriesBooks) ? seriesBooks : [], returnContext);
    }, function(error) {
      if (requestGeneration !== popupSeriesRequestGeneration_) return;
      if (requestRevision !== currentDatasetRevision) { openSeriesPanel(sourceBook); return; }
      notifySeriesPanelRequestResult_(error);
      info.innerHTML = `
          <div class="series-panel">
            <div class="series-panel-title">シリーズ一覧を取得できませんでした</div>
            <div class="series-panel-subtitle">${escapeHtml(error && error.message || '通信状態を確認して、もう一度お試しください。')}</div>
          <button type="button" id="series-panel-retry" class="popup-action-btn">もう一度読み込む</button>
          <button type="button" id="series-panel-back-detail" class="popup-action-btn primary">${uiIcon_('back', 'ui-icon-inline')}<span>詳細へ戻る</span></button>
        </div>
      `;
      document.getElementById('series-panel-retry').onclick = function(e) { e.stopPropagation(); openSeriesPanel(sourceBook); };
      const backBtn = document.getElementById('series-panel-back-detail');
      if (backBtn) backBtn.onclick = function(e) {
        e.stopPropagation();
        showPopup(sourceBook, returnContext.index, returnContext.data, returnContext.seriesContext || null);
      };
      focusPopupIfNeeded_();
    }, true);
}

function isCompleteSearchResultSeries_(group, books) {
  const source = group.representativeBook || group.books[0];
  const key = String(group.key || source.seriesKeyAuto || '').trim();
  const expected = getExpectedSeriesBooksCount_(source, group);
  return isCompleteSeriesBooks_(key, books, expected);
}

function restoreSeriesBookFocus_(button) {
  if (!button) return;
  const generation = popupSeriesRequestGeneration_;
  window.requestAnimationFrame(function() {
    if (generation !== popupSeriesRequestGeneration_ || !button.isConnected || !isSeriesPopupOpen_()) return;
    button.focus({ preventScroll: true });
    button.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  });
}

function showSearchResultSeriesPanel_(group, returnBook) {
  if (!group || !Array.isArray(group.books) || !group.books.length) return;
  resetPopupCardFlip_();
  const sourceBook = group.representativeBook || group.books[0];
  const requestGeneration = ++popupSeriesRequestGeneration_;
  const requestRevision = currentDatasetRevision;
  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  const info = document.getElementById('image-popup-info');
  if (!document.body.classList.contains('modal-open')) popupReturnScrollY = window.scrollY || 0;
  overlay.style.display = 'flex';
  setPopupModalOpen_(true);
  popupContent.classList.add('series-mode', 'search-result-series-mode');
  popupContent.setAttribute('aria-label', `${group.title || sourceBook.seriesSearchTitle || 'シリーズ'}のシリーズ一覧`);
  ['image-popup-img', 'popup-prev', 'popup-next'].forEach(id => { document.getElementById(id).style.display = 'none'; });
  clearPopupTouchHandlers_();
  info.innerHTML = '<div class="series-panel"><div class="series-panel-title">シリーズ一覧を読み込み中...</div></div>';
  const closePanel = function() {
    overlay.style.display = 'none';
    setPopupModalOpen_(false);
    popupContent.classList.remove('series-mode', 'search-result-series-mode');
    document.onkeydown = null;
    resumeBookDetailPrefetchQueue_();
    window.requestAnimationFrame(() => window.scrollTo({ top: popupReturnScrollY || 0, behavior: 'auto' }));
  };
  document.getElementById('image-popup-close').onclick = closePanel;
  overlay.onclick = e => { if (e.target === overlay) closePanel(); };
  document.onkeydown = e => { if (e.key === 'Escape') closePanel(); };
  focusPopupIfNeeded_();
  const showFailure = function(error) {
    if (requestGeneration !== popupSeriesRequestGeneration_) return;
    if (requestRevision !== currentDatasetRevision) { showSearchResultSeriesPanel_(group, returnBook); return; }
    notifySeriesPanelRequestResult_(error);
    info.innerHTML = '<div class="series-panel"><div class="series-panel-title">シリーズ一覧を取得できませんでした</div><div class="series-panel-subtitle">' + escapeHtml(error && error.message || '通信状態を確認して、もう一度お試しください。') + '</div><button type="button" id="series-panel-retry" class="popup-action-btn">もう一度読み込む</button></div>';
    document.getElementById('series-panel-retry').onclick = () => showSearchResultSeriesPanel_(group, returnBook);
    focusPopupIfNeeded_();
  };
  fetchSeriesBooks_(group.key || sourceBook.seriesKeyAuto,
    getExpectedSeriesBooksCount_(sourceBook, group), function(books) {
    if (requestGeneration !== popupSeriesRequestGeneration_) return;
    if (requestRevision !== currentDatasetRevision) { showSearchResultSeriesPanel_(group, returnBook); return; }
    if (!isCompleteSearchResultSeries_(group, books)) { showFailure(); return; }
    if (!savedSearchSources_.has(books)) notifySeriesPanelRequestResult_();
    renderSearchResultSeriesPanel_(group, books, returnBook);
  }, showFailure, true);
}

function renderSearchResultSeriesPanel_(group, seriesBooks, returnBook) {
  if (!group || !Array.isArray(group.books) || !group.books.length) return;
  resetPopupCardFlip_();
  popupSeriesRequestGeneration_ += 1;

  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  const img = document.getElementById('image-popup-img');
  const info = document.getElementById('image-popup-info');
  const closeBtn = document.getElementById('image-popup-close');
  const prevBtn = document.getElementById('popup-prev');
  const nextBtn = document.getElementById('popup-next');
  const items = sortSeriesBooksForDisplay_(Array.isArray(seriesBooks) ? seriesBooks : []);
  const useFullTitles = items.some(book => typeof book.seriesOrder === 'number' && Number.isFinite(book.seriesOrder));
  group.seriesBooks = Array.isArray(seriesBooks) ? seriesBooks.slice() : [];
  group.seriesBooksRevision = currentDatasetRevision;
  const sourceBook = group.representativeBook || group.books[0];
  const sourceTitle = group.title || sourceBook.seriesSearchTitle || sourceBook.title || 'シリーズ';

  if (!document.body.classList.contains('modal-open')) {
    popupReturnScrollY = window.scrollY || 0;
  }
  overlay.style.display = 'flex';
  setPopupModalOpen_(true);
  if (popupContent) {
    popupContent.classList.add('series-mode', 'search-result-series-mode');
    popupContent.setAttribute('aria-label', `${sourceTitle}のシリーズ一覧`);
  }
  if (!savedSearchSources_.has(items[0])) prioritizeBookDetailPrefetch_(items, { priority: true, allowModal: true });
  img.style.display = 'none';
  prevBtn.style.display = 'none';
  nextBtn.style.display = 'none';
  clearPopupTouchHandlers_();

  info.innerHTML = `
    <div class="series-panel search-result-series-panel">
      <div class="series-panel-title">${escapeHtml(sourceTitle)}</div>
      <div class="series-panel-subtitle">所蔵 ${items.length}冊・検索一致 ${group.books.length}冊</div>
      <div class="search-result-series-list" role="group" aria-label="${escapeHtml(sourceTitle)}のシリーズ全巻"></div>
    </div>
  `;

  showSavedBrowseNote_(info.querySelector('.series-panel-subtitle'), items[0]);
  const list = info.querySelector('.search-result-series-list');
  if (list) {
    const fragment = document.createDocumentFragment();
    const currentIndex = returnBook ? items.findIndex(item => isCurrentSeriesBook_(returnBook, item)) : -1;
    items.forEach((book, idx) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'search-result-series-book';
      if (idx === currentIndex) {
        button.classList.add('is-current');
        button.setAttribute('aria-current', 'true');
      }
      button.setAttribute('aria-label', `${book && book.title ? book.title : '検索一致巻'}の詳細を開く`);

      const cover = document.createElement('img');
      cover.className = 'search-result-series-book-cover';
      cover.alt = book && book.title ? book.title : '表紙';
      setupBookImageElement_(cover, book, {
        onSettled: group.onSpineCover && ((image, candidate) => group.onSpineCover(idx, book, image, candidate)),
        track: false,
        loading: idx < 4 ? 'eager' : 'lazy',
        fetchPriority: idx < 4 ? 'high' : 'low'
      });

      const title = document.createElement('span');
      title.className = 'search-result-series-book-title';
      title.textContent = useFullTitles ? book.title : getSeriesVolumeLabel_(book);
      button.title = book && book.title ? book.title : '(タイトルなし)';

      button.appendChild(cover);
      button.appendChild(title);
      button.onclick = function(e) {
        e.stopPropagation();
        showPopup(book, idx, items, {
          kind: 'search-result',
          sourceBook,
          items,
          group
        }, { liftSource: button });
      };
      fragment.appendChild(button);
    });
    list.appendChild(fragment);
    if (currentIndex >= 0) restoreSeriesBookFocus_(list.children[currentIndex]);
  }

  function closeSearchResultSeriesPanel_() {
    overlay.style.display = 'none';
    setPopupModalOpen_(false);
    if (popupContent) popupContent.classList.remove('series-mode', 'search-result-series-mode');
    document.onkeydown = null;
    resumeBookDetailPrefetchQueue_();
    window.requestAnimationFrame(function() {
      window.scrollTo({ top: popupReturnScrollY || 0, behavior: 'auto' });
    });
  }

  overlay.onclick = function(e) {
    if (e.target === overlay) closeSearchResultSeriesPanel_();
  };
  closeBtn.onclick = closeSearchResultSeriesPanel_;
  document.onkeydown = function(e) {
    if (e.key === 'Escape') closeSearchResultSeriesPanel_();
  };
}

function showSeriesPanel(sourceBook, seriesBooks, returnContext, returnBook) {
  resetPopupCardFlip_();
  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  const img = document.getElementById('image-popup-img');
  const info = document.getElementById('image-popup-info');
  const closeBtn = document.getElementById('image-popup-close');
  const prevBtn = document.getElementById('popup-prev');
  const nextBtn = document.getElementById('popup-next');

  const items = sortSeriesBooksForDisplay_(Array.isArray(seriesBooks) ? seriesBooks : []);
  const sourceTitle = sourceBook && (sourceBook.seriesSearchTitle || sourceBook.title) || 'シリーズ';
  const linksHtml = buildExternalLinksHtml(sourceBook);

  img.style.display = 'none';
  if (popupContent) {
    popupContent.classList.add('series-mode');
    popupContent.classList.remove('search-result-series-mode');
    popupContent.setAttribute('aria-label', `${sourceTitle}のシリーズ一覧`);
  }
  if (!savedSearchSources_.has(items[0])) prioritizeBookDetailPrefetch_(items, { priority: true, allowModal: true });
  prevBtn.style.display = 'none';
  nextBtn.style.display = 'none';
  clearPopupTouchHandlers_();

  const currentIndex = items.findIndex(item => isCurrentSeriesBook_(returnBook || sourceBook, item));
  const listHtml = items.length
    ? items.map((item, idx) => {
      const isCurrent = idx === currentIndex;
      const badgeLabel = getSeriesListBadgeLabel_(item, idx);
      return `
        <button type="button" class="series-list-item${isCurrent ? ' is-current' : ''}"${isCurrent ? ' aria-current="true"' : ''} data-series-index="${idx}" aria-label="${escapeHtml(item.title || 'シリーズ内の本')} の詳細を開く">
          <span class="series-volume-label">${escapeHtml(getSeriesVolumeLabel_(item))}</span>
          <span class="series-list-title" data-series-label="${escapeHtml(badgeLabel)}">${escapeHtml(item.title || '(タイトルなし)')}</span>
        </button>
      `;
    }).join('')
    : '<div class="series-empty">同じシリーズの本が見つかりませんでした。</div>';

  info.innerHTML = `
    <div class="series-panel">
      <div class="series-panel-title">${escapeHtml(sourceTitle)} シリーズ一覧（${items.length}冊）</div>
      ${linksHtml ? `<div class="series-panel-actions">${linksHtml}</div>` : ''}
      <div class="series-list">${listHtml}</div>
      <button type="button" id="series-panel-back-detail" class="popup-action-btn">${uiIcon_('back', 'ui-icon-inline')}<span>詳細へ戻る</span></button>
    </div>
  `;

  showSavedBrowseNote_(info.querySelector('.series-panel-title'), items[0]);
  const backBtn = document.getElementById('series-panel-back-detail');
  if (backBtn) {
    backBtn.onclick = function(e) {
      e.stopPropagation();
      const targetIndex = returnContext && typeof returnContext.index === 'number' ? returnContext.index : popupIndex;
      const targetData = returnContext && Array.isArray(returnContext.data) ? returnContext.data : popupData;
      showPopup(
        sourceBook,
        targetIndex,
        targetData,
        returnContext && returnContext.seriesContext ? returnContext.seriesContext : null
      );
    };
  }

  const buttons = info.querySelectorAll('.series-list-item');
  if (returnBook && currentIndex >= 0) restoreSeriesBookFocus_(buttons[currentIndex]);
  buttons.forEach(btn => {
    btn.onclick = function(e) {
      e.stopPropagation();
      const idx = Number(btn.getAttribute('data-series-index'));
      const book = items[idx];
      if (!book) return;
      showPopup(book, idx, items, { sourceBook, items, returnContext }, { liftSource: btn });
    };
  });

  overlay.onclick = function(e) {
    if (e.target === overlay) {
      overlay.style.display = 'none';
      setPopupModalOpen_(false);
      document.onkeydown = null;
      resumeBookDetailPrefetchQueue_();
    }
  };

  closeBtn.onclick = function() {
    overlay.style.display = 'none';
    setPopupModalOpen_(false);
    document.onkeydown = null;
    resumeBookDetailPrefetchQueue_();
  };

  document.onkeydown = function(e) {
    if (e.key === 'Escape') {
      overlay.style.display = 'none';
      setPopupModalOpen_(false);
      document.onkeydown = null;
      resumeBookDetailPrefetchQueue_();
    }
  };
}

function isCurrentSeriesBook_(sourceBook, item) {
  if (!sourceBook || !item) return false;
  if (hasDisplayValue_(sourceBook.bookId) && hasDisplayValue_(item.bookId)) {
    return String(sourceBook.bookId) === String(item.bookId);
  }
  if (hasDisplayValue_(sourceBook.rowIndex) && hasDisplayValue_(item.rowIndex)) {
    return String(sourceBook.rowIndex) === String(item.rowIndex);
  }
  if (hasDisplayValue_(sourceBook.isbn) && hasDisplayValue_(item.isbn)) {
    return String(sourceBook.isbn).trim() === String(item.isbn).trim();
  }
  return (
    hasDisplayValue_(sourceBook.title) &&
    hasDisplayValue_(item.title) &&
    String(sourceBook.title).trim() === String(item.title).trim() &&
    String(sourceBook.released || '').trim() === String(item.released || '').trim()
  );
}

function getSeriesPartLabel_(item) {
  const title = String(item && item.title || '').trim();
  const match = title.match(/(?:^|[\s._・:：\-－—])((?:上|中|下)(?:巻)?|(?:前|後)編)\s*$/);
  return match ? match[1].replace(/[巻編]$/, '') : '';
}

function getSeriesListBadgeLabel_(item, index) {
  const partLabel = getSeriesPartLabel_(item);
  if (partLabel) return partLabel;

  const volume = Number(item && item.volume);
  if (Number.isFinite(volume) && volume > 0) {
    return String(Math.floor(volume)).padStart(2, '0');
  }

  return String(Math.max(0, Number(index) || 0) + 1).padStart(2, '0');
}

function getSeriesVolumeLabel_(book) {
  const part = getSeriesPartLabel_(book);
  if (part) return /前|後/.test(part) ? `${part}編` : `${part}巻`;
  const volume = Number(book && book.volume);
  if (Number.isFinite(volume) && volume > 0) return `${volume}巻`;
  return String(book && book.title || '巻情報なし');
}

function sortSeriesBooksForDisplay_(books) {
  const rank = { '前': 1, '上': 2, '中': 3, '下': 4, '後': 5 };
  const baseline = books
    .map((book, index) => ({ book, index, part: getSeriesPartLabel_(book) }))
    .sort((a, b) => {
      if (a.part && b.part && rank[a.part] !== rank[b.part]) {
        return rank[a.part] - rank[b.part];
      }
      return a.index - b.index;
    })
    .map(entry => entry.book);
  const groups = new Map();
  baseline.forEach((book, position) => {
    const key = String(book && book.seriesKeyAuto || '').trim();
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ book, position });
  });
  groups.forEach(entries => {
    const orderOf = entry => typeof entry.book.seriesOrder === 'number' && Number.isFinite(entry.book.seriesOrder)
      ? entry.book.seriesOrder : null;
    const sorted = entries.slice().sort((a, b) => {
      const aOrder = orderOf(a);
      const bOrder = orderOf(b);
      if (aOrder !== null && bOrder !== null && aOrder !== bOrder) return aOrder - bOrder;
      if ((aOrder !== null) !== (bOrder !== null)) return aOrder !== null ? -1 : 1;
      return a.position - b.position;
    });
    entries.forEach((entry, index) => { baseline[entry.position] = sorted[index].book; });
  });
  return baseline;
}

let popupCardFlip_ = null;
let popupCardMotionBound_ = false;

function shouldReducePopupCardMotion_() {
  return document.body.classList.contains('pwa-quiet-motion') ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function savePopupCardScroll_(state) {
  if (state.showingBack) {
    if (!state.back.hidden) state.backScroll = state.back.querySelector('.popup-card-summary').scrollTop;
  } else if (!state.front.hidden) {
    state.frontScroll = similarPopupScroll_();
  }
}

function focusPopupCardFace_(state) {
  const panel = document.getElementById('image-popup-content');
  if (document.activeElement !== panel) return;
  const face = state.showingBack ? state.back : state.front;
  face.querySelector(state.showingBack ? '[data-popup-card-front]' : '[data-popup-card-back]')?.focus({ preventScroll: true });
}

function showPopupCardFace_(state, showBack, interactive) {
  const incoming = showBack ? state.back : state.front;
  const outgoing = showBack ? state.front : state.back;
  const wasHidden = incoming.hidden;
  outgoing.inert = true;
  outgoing.setAttribute('aria-hidden', 'true');
  outgoing.hidden = true;
  incoming.hidden = false;
  incoming.inert = !interactive;
  incoming.setAttribute('aria-hidden', interactive ? 'false' : 'true');
  state.showingBack = showBack;
  state.turn.classList.toggle('is-back', showBack);
  document.getElementById('image-popup-content').classList.toggle('popup-card-is-back', showBack);
  if (wasHidden) {
    if (showBack) state.back.querySelector('.popup-card-summary').scrollTop = state.backScroll || 0;
    else if (state.frontScroll) restoreSimilarPopupScroll_(state.frontScroll);
  }
  if (interactive) focusPopupCardFace_(state);
}

function cancelPopupCardTurn_(state) {
  state.generation += 1;
  if (state.animation) state.animation.cancel();
  state.animation = null;
  state.turning = false;
}

function finishPopupCardTurn_(state, showBack) {
  savePopupCardScroll_(state);
  cancelPopupCardTurn_(state);
  state.targetBack = showBack;
  state.turn.style.transform = 'rotateY(0deg)';
  showPopupCardFace_(state, showBack, true);
}

function bindPopupCardMotion_() {
  if (popupCardMotionBound_) return;
  popupCardMotionBound_ = true;
  const settle = function() {
    const state = popupCardFlip_;
    if (state && state.turning && shouldReducePopupCardMotion_()) finishPopupCardTurn_(state, state.targetBack);
  };
  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (typeof media.addEventListener === 'function') media.addEventListener('change', settle);
    else if (typeof media.addListener === 'function') media.addListener(settle);
  }
  if (typeof MutationObserver === 'function') {
    new MutationObserver(settle).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
}

async function animatePopupCardHalf_(state, from, to, duration, generation, easing) {
  state.turn.style.transform = `rotateY(${from}deg)`;
  if (duration < 1) {
    state.turn.style.transform = `rotateY(${to}deg)`;
    return true;
  }
  const animation = state.turn.animate(
    [{ transform: `rotateY(${from}deg)` }, { transform: `rotateY(${to}deg)` }],
    { duration, easing, fill: 'both' }
  );
  state.animation = animation;
  try { await animation.finished; } catch (error) { return false; }
  if (popupCardFlip_ !== state || state.generation !== generation) return false;
  state.turn.style.transform = `rotateY(${to}deg)`;
  state.animation = null;
  animation.cancel();
  return true;
}

function resetPopupCardFlip_() {
  if (!popupCardFlip_) return;
  const state = popupCardFlip_;
  popupCardFlip_ = null;
  cancelPopupCardTurn_(state);
  if (isBookLocationShelfMapOpen_()) closeBookLocationShelfMap_();
  state.front.hidden = false;
  state.front.inert = false;
  const body = state.front.querySelector('.popup-card-front-body');
  body.replaceWith(...body.childNodes);
  state.turn.replaceWith(...state.front.childNodes);
  document.getElementById('image-popup-content').classList.remove('popup-card-enabled', 'popup-card-is-back');
}

async function turnPopupCard_(showBack) {
  const state = popupCardFlip_;
  if (!state || (state.turning && state.targetBack === showBack)) return;
  const panel = document.getElementById('image-popup-content');
  let angle = 0;
  try {
    const matrix = new DOMMatrix(window.getComputedStyle(state.turn).transform);
    angle = Math.max(-90, Math.min(90, Math.atan2(matrix.m31, matrix.m11) * 180 / Math.PI));
  } catch (error) { /* An untransformed card starts at zero. */ }
  savePopupCardScroll_(state);
  cancelPopupCardTurn_(state);
  const generation = state.generation;
  const isCurrent = () => popupCardFlip_ === state && state.generation === generation;
  state.targetBack = showBack;
  if (state.turn.contains(document.activeElement)) panel.focus({ preventScroll: true });
  if (showBack) updatePopupCardBack_(state.book);
  if (shouldReducePopupCardMotion_() || typeof state.turn.animate !== 'function') {
    finishPopupCardTurn_(state, showBack);
    return;
  }
  state.turning = true;
  const current = state.showingBack ? state.back : state.front;
  current.inert = true;
  current.setAttribute('aria-hidden', 'true');
  if (state.showingBack !== showBack) {
    const edge = showBack ? 90 : -90;
    if (!await animatePopupCardHalf_(state, angle, edge, Math.abs(edge - angle) * 2, generation, 'ease-in') || !isCurrent()) return;
    showPopupCardFace_(state, showBack, true);
    if (!await animatePopupCardHalf_(state, -edge, 0, 180, generation, 'ease-out') || !isCurrent()) return;
  } else {
    if (!await animatePopupCardHalf_(state, angle, 0, Math.abs(angle) * 2, generation, 'ease-out') || !isCurrent()) return;
  }
  state.turning = false;
  showPopupCardFace_(state, showBack, true);
}

function updatePopupCardBack_(book) {
  const state = popupCardFlip_;
  if (!state || similarBookIdentity_(book) !== state.identity) return;
  state.book = book;
  const title = state.back.querySelector('.popup-card-back-title');
  title.title = title.textContent = book.title || '(タイトルなし)';
  const author = state.back.querySelector('.popup-card-back-author');
  author.title = author.textContent = hasDisplayValue_(book.author) ? book.author : '著者未登録';
  const summary = state.back.querySelector('.popup-card-summary');
  const summaryScroll = state.back.hidden ? state.backScroll || 0 : summary.scrollTop;
  const retryHadFocus = summary.contains(document.activeElement);
  const stale = state.revision !== String(currentDatasetRevision || '');
  state.back.querySelector('[data-popup-card-prev]').hidden = popupIndex <= 0;
  state.back.querySelector('[data-popup-card-next]').hidden = popupIndex >= popupData.length - 1;
  if (retryHadFocus) summary.focus({ preventScroll: true });
  summary.textContent = stale
    ? '蔵書情報が更新されました。もう一度検索してください。'
    : hasDisplayValue_(book.summary) ? book.summary
      : book.detailLoaded === false ? book.detailError || 'あらすじを読み込んでいます。'
        : 'あらすじは未登録です。';
  state.backScroll = summaryScroll;
  if (!state.back.hidden) summary.scrollTop = summaryScroll;
  if (!stale && book.detailLoaded === false && book.detailError) {
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'popup-card-action';
    retry.textContent = '再読み込み';
    retry.onclick = function() {
      book.detailError = '';
      updatePopupCardBack_(book);
      fetchPopupContextBookDetails_(book, popupIndex, popupData, popupSeriesContext, { mode: 'currentOnly', forceCurrent: true });
    };
    summary.appendChild(retry);
  }
}

function mountPopupCardFlip_(book) {
  const panel = document.getElementById('image-popup-content');
  const info = document.getElementById('image-popup-info');
  const identity = similarBookIdentity_(book);
  if (popupCardFlip_ && popupCardFlip_.identity !== identity) resetPopupCardFlip_();
  if (!popupCardFlip_) {
    const turn = document.createElement('div');
    turn.className = 'popup-card-turn';
    const front = document.createElement('div');
    front.className = 'popup-card-front';
    const close = document.getElementById('image-popup-close');
    front.append(...Array.from(panel.childNodes).filter(child => child !== close));
    const body = document.createElement('div');
    body.id = 'popup-card-front-body';
    body.className = 'popup-card-front-body';
    body.append(front.querySelector('#image-popup-img'), info);
    front.appendChild(body);
    const back = document.createElement('div');
    back.className = 'popup-card-back';
    back.hidden = true;
    back.inert = true;
    back.setAttribute('aria-hidden', 'true');
    back.innerHTML = `
      <div class="popup-card-back-nav">
        <button type="button" class="popup-card-action" data-popup-card-front>本の情報に戻る</button>
      </div>
      <div class="popup-card-back-identity">
        <div class="popup-card-back-title"></div>
        <div class="popup-card-back-author"></div>
      </div>
      <div class="popup-card-summary popup-summary-text" role="region" aria-label="あらすじ" tabindex="0" aria-live="polite"></div>
      <div class="popup-card-back-footer">
        <button type="button" class="popup-card-action" data-popup-card-prev>前の本</button>
        <button type="button" class="popup-card-action" data-popup-card-next>次の本</button>
      </div>
    `;
    turn.append(front, back);
    panel.appendChild(turn);
    panel.classList.add('popup-card-enabled');
    popupCardFlip_ = { identity, revision: String(book.seriesCountRevision ?? currentDatasetRevision ?? ''), book, turn, front, back,
      generation: 0, animation: null, turning: false, showingBack: false, targetBack: false };
    bindPopupCardMotion_();
    back.querySelector('[data-popup-card-front]').onclick = () => turnPopupCard_(false);
    back.querySelector('[data-popup-card-prev]').onclick = () => popupMove(-1);
    back.querySelector('[data-popup-card-next]').onclick = () => popupMove(1);
  }
  if (book.seriesCountRevision === currentDatasetRevision) {
    popupCardFlip_.revision = currentDatasetRevision;
  }
  const flip = document.createElement('button');
  flip.type = 'button';
  flip.className = 'popup-card-action';
  flip.setAttribute('data-popup-card-back', '');
  flip.textContent = 'あらすじ';
  flip.setAttribute('aria-label', 'あらすじ');
  flip.onclick = () => turnPopupCard_(true);
  info.querySelector('.popup-book-head').after(flip);
  updatePopupCardBack_(book);
}

document.addEventListener('shumi-library-local-index-ready', function() {
  if (popupCardFlip_) updatePopupCardBack_(popupCardFlip_.book);
});

let bookLiftOrigin_ = null;
let bookLiftMotion_ = null;
let bookLiftReturn_ = null;

function bookLiftSourceImage_(element) {
  if (!element || !element.isConnected) return null;
  return element.tagName === 'IMG' ? element : element.querySelector('img');
}

function bookLiftFocusTarget_(element) {
  if (!element || !element.isConnected) return null;
  return element.closest('button') || element.closest('.book-card')?.querySelector('.book-open-keyboard-surface');
}

function bookLiftRect_(element, ratio) {
  const rect = element.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2 || rect.bottom <= 0 || rect.right <= 0 ||
      rect.top >= window.innerHeight || rect.left >= window.innerWidth) return null;
  const height = Math.min(rect.width / ratio, rect.height);
  const width = height * ratio;
  return { x: rect.left + (rect.width - width) / 2, y: rect.top + (rect.height - height) / 2, width, height };
}

function bookLiftCoverAllowed_(book, url) {
  return getBookImageLoadPlan_(book).candidates.some(candidate => candidate.url === url);
}

function captureBookLiftCover_(element, book) {
  if (!element?.isConnected || shouldReducePopupCardMotion_() || typeof element.animate !== 'function') return null;
  const candidates = getBookImageLoadPlan_(book).candidates;
  const current = element.getAttribute('src');
  const loaded = element.complete && element.naturalWidth > 0 && element.naturalHeight > 0 && element.currentSrc === element.src &&
    candidates.some(candidate => candidate.url === current);
  // The same generated or privacy-masked cover used by the image pipeline also works while loading.
  const url = loaded ? current : candidates.find(candidate => candidate.generated)?.url || NO_IMAGE_URL;
  const ratio = loaded ? element.naturalWidth / element.naturalHeight : 300 / 430;
  const from = bookLiftRect_(element, ratio);
  return from && { from, url, ratio, identity: similarBookIdentity_(book) };
}

function settleBookLiftMotion_() {
  const motion = bookLiftMotion_;
  if (!motion) return;
  bookLiftMotion_ = null;
  motion.resizeObserver?.disconnect();
  motion.travel?.cancel();
  motion.effects.forEach(effect => effect.cancel());
  motion.source?.classList.remove('book-lift-cover-hidden');
  motion.destination?.classList.remove('book-lift-cover-hidden');
  motion.layer.remove();
}

function cancelBookLift_() {
  settleBookLiftMotion_();
  if (!bookLiftReturn_) return;
  window.clearTimeout(bookLiftReturn_.waitTimer);
  bookLiftReturn_ = null;
}

function createBookLiftMotion_(cover, source, destination) {
  const layer = document.createElement('div');
  layer.className = 'book-lift-flight';
  layer.inert = true;
  layer.setAttribute('aria-hidden', 'true');
  const img = document.createElement('img');
  img.decoding = 'sync';
  img.src = cover.url;
  img.alt = '';
  img.draggable = false;
  layer.appendChild(img);
  layer.style.width = `${420 * cover.ratio}px`;
  layer.style.height = '420px';
  layer.style.transform = bookLiftTransform_(cover.from);
  document.body.appendChild(layer);
  const motion = { ...cover, layer, source, destination, effects: [] };
  source?.classList.add('book-lift-cover-hidden');
  destination?.classList.add('book-lift-cover-hidden');
  bookLiftMotion_ = motion;
  return motion;
}

function bookLiftTransform_(rect, grow = 1, rise = 0) {
  return `translate3d(${rect.x - rect.width * (grow - 1) / 2}px, ${rect.y - rect.height * (grow - 1) / 2 - rise}px, 0) scale(${rect.height / 420 * grow})`;
}

function travelBookLift_(motion, frames, duration, easing) {
  motion.travel?.cancel();
  const travel = motion.layer.animate(frames, { duration, easing, fill: 'both' });
  motion.travel = travel;
  travel.finished.then(function() {
    if (bookLiftMotion_ !== motion || motion.travel !== travel) return;
    const target = motion.destination;
    if (!target) return settleBookLiftMotion_();

    // WebKit can advance the compositor before a JS timer fires. Keep the
    // snapshot opaque until the destination has been revealed and painted.
    motion.resizeObserver?.disconnect();
    prepareBookImageHandoff_(target);
    target.classList.remove('book-lift-cover-hidden');
    const fade = motion.layer.animate([{ opacity: 1 }, { opacity: 0 }],
      { delay: 34, duration: 46, fill: 'both' });
    motion.effects.push(fade);
    fade.finished.then(function() {
      if (bookLiftMotion_ === motion) settleBookLiftMotion_();
    }, function() {});
  }, function() {});
}

function beginBookLift_(element, book, data) {
  const source = bookLiftSourceImage_(element);
  const view = element?.closest('.shelf-book') ? 'shelf' : element?.closest('.list-view') ? 'list' : 'card';
  bookLiftOrigin_ = element && { source: element, view, data, identity: similarBookIdentity_(book) };
  const cover = captureBookLiftCover_(source, book);
  return cover && { ...cover, source, view };
}

function captureSeriesBookLift_(button, book) {
  // The series list is replaced by the detail. Keep the outer shelf/result return origin.
  const image = bookLiftSourceImage_(button);
  const cover = captureBookLiftCover_(image || button.querySelector('.series-volume-label'), book);
  return cover && { ...cover, view: image ? 'card' : 'list' };
}

function openBookLift_(cover, reveal, panel, destination) {
  if (!cover) return;
  panel.classList.add('popup-no-rise');
  const end = bookLiftRect_(destination, cover.ratio);
  if (!end) return;
  const motion = createBookLiftMotion_(cover, cover.source, destination);
  const list = cover.view === 'list';
  const duration = list ? 250 : 300;
  const lift = list ? 4 : 11;
  const grow = list ? 1.04 : 1.10;
  motion.end = end;
  motion.duration = duration;
  travelBookLift_(motion, [
    { transform: bookLiftTransform_(cover.from), easing: 'cubic-bezier(.2,.7,.3,1)' },
    { transform: bookLiftTransform_(cover.from, grow, lift), offset: list ? .18 : .24, easing: 'cubic-bezier(.25,.75,.25,1)' },
    { transform: bookLiftTransform_(end) }
  ], duration, 'linear');
  motion.effects.push(reveal.animate([
    { opacity: 0, offset: 0 }, { opacity: 0, offset: list ? .1 : .16 }, { opacity: 1, offset: .88 }, { opacity: 1 }
  ], { duration, easing: 'ease-out', fill: 'both' }));

  // Covers can settle to a new aspect ratio while the immediate detail render is visible.
  if (typeof ResizeObserver === 'function') {
    motion.resizeObserver = new ResizeObserver(function() {
      if (bookLiftMotion_ !== motion) return;
      const next = bookLiftRect_(destination, motion.ratio);
      if (!next || Math.abs(next.x - motion.end.x) + Math.abs(next.y - motion.end.y) +
          Math.abs(next.height - motion.end.height) < 2) return;
      const elapsed = Number(motion.travel.currentTime) || 0;
      if (motion.duration - elapsed < 48) return;
      const current = bookLiftRect_(motion.layer, motion.ratio);
      if (!current) return;
      motion.duration -= elapsed;
      motion.end = next;
      travelBookLift_(motion, [{ transform: bookLiftTransform_(current) }, { transform: bookLiftTransform_(next) }],
        motion.duration, 'cubic-bezier(.25,.75,.25,1)');
    });
    motion.resizeObserver.observe(destination);
  }
}

function syncBookLiftRender_(book) {
  if (bookLiftReturn_ || (bookLiftMotion_ && (bookLiftMotion_.identity !== similarBookIdentity_(book) ||
      !bookLiftCoverAllowed_(book, bookLiftMotion_.url)))) cancelBookLift_();
}

function captureBookLiftReturn_(book, img) {
  if (!book || popupCardFlip_?.showingBack || popupCardFlip_?.turning) return null;
  const motion = bookLiftMotion_;
  if (motion && motion.identity === similarBookIdentity_(book) && bookLiftCoverAllowed_(book, motion.url)) {
    const from = bookLiftRect_(motion.layer, motion.ratio);
    if (from) return { from, url: motion.url, ratio: motion.ratio, identity: motion.identity };
  }
  return captureBookLiftCover_(img, book);
}

function returnBookLift_(origin, book, cover, fallbackFocus) {
  const pending = {};
  const motion = cover && createBookLiftMotion_(cover, null, null);
  const isCurrent = () => bookLiftReturn_ === pending && !isBookPopupOpen_();
  bookLiftReturn_ = pending;
  function endReturn_(element, match = true) {
    if (!isCurrent()) return;
    bookLiftReturn_ = null;
    window.clearTimeout(pending.waitTimer);
    const focus = bookLiftFocusTarget_(element) || fallbackFocus;
    if (focus?.isConnected) focus.focus({ preventScroll: true });
    if (!motion || bookLiftMotion_ !== motion || motion.travel) return;
    if (shouldReducePopupCardMotion_() || !bookLiftCoverAllowed_(book, motion.url)) {
      settleBookLiftMotion_();
      return;
    }
    const destination = match && bookLiftSourceImage_(element);
    const end = destination && bookLiftRect_(destination, motion.ratio);
    if (!end) {
      fadeUnplacedBookLift_(motion);
      return;
    }
    motion.destination = destination;
    destination.classList.add('book-lift-cover-hidden');
    travelBookLift_(motion, [{ transform: bookLiftTransform_(motion.from) }, { transform: bookLiftTransform_(end) }],
      235, 'cubic-bezier(.36,.08,.24,1)');
  }

  // Leave the visual at its last location briefly while the virtual row is materialized.
  if (motion) pending.waitTimer = window.setTimeout(() => fadeUnplacedBookLift_(motion), 105);
  if (origin.view === 'shelf') {
    if (typeof revealShelfBookForReturn_ === 'function' && revealShelfBookForReturn_(book, origin.data, endReturn_)) return;
  } else if (typeof revealResultBookForReturn_ === 'function' &&
      revealResultBookForReturn_(book, origin.data, endReturn_, isCurrent)) return;
  if (origin.identity === similarBookIdentity_(book) && origin.source.isConnected) endReturn_(origin.source);
  else endReturn_(null);
}

function fadeUnplacedBookLift_(motion) {
  if (bookLiftMotion_ !== motion || motion.travel) return;
  travelBookLift_(motion, [{ opacity: 1 }, { opacity: 0 }], 85, 'ease-out');
}

function settleReducedBookLift_() {
  if (bookLiftMotion_ && shouldReducePopupCardMotion_()) settleBookLiftMotion_();
}

const bookLiftMotionPreference_ = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)');
if (bookLiftMotionPreference_?.addEventListener) bookLiftMotionPreference_.addEventListener('change', settleReducedBookLift_);
else if (bookLiftMotionPreference_?.addListener) bookLiftMotionPreference_.addListener(settleReducedBookLift_);
if (typeof MutationObserver === 'function') {
  new MutationObserver(settleReducedBookLift_).observe(document.body, { attributes: true, attributeFilter: ['class'] });
}
window.addEventListener('resize', cancelBookLift_);
document.addEventListener('pointerdown', function(event) {
  if (bookLiftReturn_ || (bookLiftMotion_ && !isBookPopupOpen_()) ||
      event.target.closest?.('[data-popup-card-back], [data-popup-card-front]')) cancelBookLift_();
}, true);
document.addEventListener('click', function(event) {
  if (event.target.closest?.('[data-popup-card-back], [data-popup-card-front]')) cancelBookLift_();
}, true);

function showPopup(book, index, dataArr, seriesContext, options) {
  const sameCard = popupCardFlip_ && popupCardFlip_.identity === similarBookIdentity_(book);
  const similarScroll = isBookPopupOpen_() && sameCard
    ? popupCardFlip_.front.hidden ? popupCardFlip_.frontScroll : similarPopupScroll_() : null;
  const popupDisclosures = similarScroll ? captureDiscoveryPopupDisclosures_() : null;
  const similarFocus = similarScroll && document.activeElement;
  const similarFocusSelector = similarFocus && similarFocus.matches('.popup-discovery-book')
    ? '[data-similar-book="' + similarFocus.dataset.similarBook + '"]'
    : similarFocus && similarFocus.matches('.popup-discovery-toggle, .popup-discovery-back, .popup-discovery-retry')
      ? '.' + similarFocus.className.split(' ')[0]
      : similarFocus && similarFocus.matches('[data-popup-card-back]') ? '[data-popup-card-back]' : '';
  const similarSession = getSimilarBooksSession_();
  const similarTrail = similarSession.trail;
  if (similarTrail.length && similarTrail[similarTrail.length - 1].childData !== dataArr) similarTrail.length = 0;
  popupSeriesRequestGeneration_ += 1;
  const popupRenderPerfToken = pwaPerfStart_('popup:render', {
    index,
    count: Array.isArray(dataArr) ? dataArr.length : 0,
    shelf: isShelfPopupContext_(dataArr)
  });
  const popupOptions = options || {};
  book = hydratePopupBookFromLocalIndex_(book);
  const sourceBook = book;
  const deferCurrentDetailRender = Boolean(
    popupOptions.deferCurrentDetailRender &&
    !popupOptions.skipCurrentDetailRenderDefer &&
    book &&
    book.detailLoaded !== false
  );
  if (bookDetailPrefetchTimer) {
    window.clearTimeout(bookDetailPrefetchTimer);
    bookDetailPrefetchTimer = 0;
  }
  const wasPopupOpen = document.body.classList.contains('modal-open');
  if (!wasPopupOpen) {
    popupReturnScrollY = window.scrollY || 0;
  }

  const cachedDetail = deferCurrentDetailRender ? null : getCachedBookDetail_(book);
  if (cachedDetail && book && book.detailLoaded === false) {
    const originalBook = book;
    book = mergeDeferredBookDetails_(book, cachedDetail);
    if (Array.isArray(dataArr) && dataArr[index] === originalBook) {
      dataArr[index] = book;
    }
  }
  const renderBook = deferCurrentDetailRender ? createPopupDeferredRenderBook_(book) : book;
  let lift = null;
  if (!wasPopupOpen) {
    cancelBookLift_();
    lift = beginBookLift_(popupOptions.liftSource, sourceBook, dataArr);
  } else if (popupOptions.liftSource && isSeriesPopupOpen_()) {
    cancelBookLift_();
    lift = captureSeriesBookLift_(popupOptions.liftSource, sourceBook);
  } else {
    syncBookLiftRender_(sourceBook);
  }

  popupIndex = index;
  popupData = dataArr;
  popupSeriesContext = seriesContext || null;
  setShelfPopupPerformanceMode_(isShelfPopupContext_(dataArr));

  const overlay = document.getElementById('image-popup-overlay');
  const popupContent = document.getElementById('image-popup-content');
  const img = document.getElementById('image-popup-img');
  const info = document.getElementById('image-popup-info');
  const closeBtn = document.getElementById('image-popup-close');
  const prevBtn = document.getElementById('popup-prev');
  const nextBtn = document.getElementById('popup-next');

  if (popupContent) {
    popupContent.style.visibility = '';
    clearPopupMotionState_(popupContent);
  }
  img.style.display = '';
  if (popupContent) {
    popupContent.classList.remove('series-mode', 'search-result-series-mode');
    popupContent.setAttribute('aria-label', renderBook.title || '本の詳細');
  }
  img.alt = renderBook.title || '表紙';
  img.setAttribute('role', 'button');
  img.setAttribute('tabindex', '0');
  img.setAttribute('aria-label', '表紙を全画面で表示');
  setupBookImageElement_(img, renderBook, {
    track: false,
    reuseLoaded: Boolean(wasPopupOpen && sameCard),
    loading: 'eager',
    fetchPriority: 'high',
    onSettled: updatePopupNavPlacement_
  });
  updatePopupNavPlacement_();
  img.onclick = function(e) {
    e.stopPropagation();
    openCoverFullscreen_(sourceBook || renderBook);
  };
  img.onkeydown = function(e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openCoverFullscreen_(sourceBook || renderBook);
    }
  };

  const actionsHtml = buildPopupActionsHtml(renderBook, popupSeriesContext);
  const genreChips = buildGenreChips(renderBook);
  info.innerHTML = `
    <div class="popup-book-detail">
        ${buildSimilarBackHtml_()}
        <div class="popup-book-head">
          <div class="popup-book-title">${escapeHtml(renderBook.title || '(タイトルなし)')}</div>
          ${buildPopupBookLeadHtml_(renderBook)}
          <div class="popup-book-owned">${Number(renderBook.volume) > 0 ? `${escapeHtml(getSeriesVolumeLabel_(renderBook))} ` : ''}${Number(renderBook.seriesCount) > 0 ? `所蔵 ${Number(renderBook.seriesCount)}冊` : ''}</div>
          <div class="popup-book-location">
            <span>置き場所</span><strong>${escapeHtml(formatShelfLabel_(renderBook) || '配置未定')}</strong>
            ${canShowBookLocationShelfMap_(renderBook) ? '<button type="button" class="popup-location-map-btn" data-book-location-map aria-haspopup="dialog">地図で見る</button>' : ''}
          </div>
        </div>
      ${genreChips ? `<section class="popup-book-classification" aria-label="この分類の本を探す">
        <div class="popup-classification-label">この分類の本を探す</div>
        <div class="genre-chip-wrap popup">${genreChips}</div>
      </section>` : ''}
      ${buildBookMemoHtml_(renderBook)}
      <section class="popup-book-bibliography" aria-label="書誌情報">
        <h3>書誌情報</h3>
        ${buildPopupBibliographyHtml_(renderBook)}
      </section>
      ${buildSimilarBooksHtml_(renderBook)}
      ${actionsHtml}
      <div class="popup-position">${popupIndex + 1} / ${popupData.length}</div>
    </div>
  `;

  const locationMap = info.querySelector('.popup-location-map-btn');
  if (locationMap) locationMap.onclick = () => {
    cancelBookLift_();
    openBookLocationShelfMap_(renderBook, locationMap);
  };
  bindPopupDetailRetry_(info, sourceBook);
  attachPopupActionHandlers(renderBook, popupSeriesContext);
  mountPopupCardFlip_(renderBook);
  if (deferCurrentDetailRender) {
    schedulePopupCurrentDetailRender_(
      sourceBook,
      index,
      dataArr,
      popupSeriesContext,
      POPUP_CURRENT_DETAIL_RENDER_DELAY_MS
    );
  }
  if (!deferCurrentDetailRender || (sourceBook && sourceBook.detailLoaded === false)) {
    fetchPopupContextBookDetails_(sourceBook, index, dataArr, popupSeriesContext, {
      mode: 'currentOnly',
      forceCurrent: Boolean(popupOptions.forceCurrentDetailFetch),
      deferCurrentApplyMs: deferCurrentDetailRender ? POPUP_CURRENT_DETAIL_RENDER_DELAY_MS : 0
    });
  }
  schedulePopupNeighborCoverPrefetch_(index, dataArr, POPUP_NEIGHBOR_IMAGE_DELAY_MS);
  schedulePopupNeighborBookDetails_(
    index,
    dataArr,
    popupSeriesContext,
    popupOptions.deferNeighborDetails ? POPUP_NEIGHBOR_DETAIL_DELAY_MS : 0
  );

  overlay.style.display = 'flex';
  setPopupModalOpen_(true);
  if (!wasPopupOpen && bookLiftOrigin_) {
    popupFocusReturn_ = bookLiftFocusTarget_(bookLiftOrigin_.source) || popupFocusReturn_;
  }

  bindSimilarBooks_(renderBook);
  if (similarScroll) {
    restoreDiscoveryPopupDisclosures_(popupDisclosures);
    if (popupCardFlip_ && popupCardFlip_.front.hidden) popupCardFlip_.frontScroll = similarScroll;
    else restoreSimilarPopupScroll_(similarScroll);
  }
  if (similarFocusSelector) {
    const focusTarget = info.querySelector(similarFocusSelector);
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  clearPopupMotionState_(popupContent);
  // Inside the dialog, fade only the details so the search results never show through the card.
  openBookLift_(lift, wasPopupOpen ? info : overlay, popupContent, img);

  overlay.onclick = function(e) {
    if (e.target === overlay) closeBookPopup_();
  };
  closeBtn.onclick = function() {
    if (!returnToPopupSeriesPanel_(sourceBook, popupSeriesContext)) closeBookPopup_();
  };

  document.onkeydown = function(e) {
    if (isBookLocationShelfMapOpen_()) return;
    if (e.key === 'Escape') closeBookPopup_();
    if (!shouldHandlePopupArrowKey_(e)) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); popupMove(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); popupMove(1); }
  };

  pwaPerfEnd_(popupRenderPerfToken, {
    index: popupIndex,
    detailLoaded: Boolean(renderBook && renderBook.detailLoaded),
    deferred: Boolean(deferCurrentDetailRender)
  });

  prevBtn.style.display = (popupIndex > 0) ? 'flex' : 'none';
  nextBtn.style.display = (popupIndex < popupData.length - 1) ? 'flex' : 'none';
  setupPopupNavButton_(prevBtn, popupIndex - 1, '前の本');
  setupPopupNavButton_(nextBtn, popupIndex + 1, '次の本');
  prevBtn.onclick = function(e) { e.stopPropagation(); popupMove(-1); };
  nextBtn.onclick = function(e) { e.stopPropagation(); popupMove(1); };


}

function closeBookPopupForNavigation_() {
  closeBookPopup_(true);
}

function closeBookPopup_(navigating = false) {
  if (!isBookPopupOpen_()) {
    cancelBookLift_();
    return;
  }
  const origin = navigating ? null : bookLiftOrigin_;
  const book = popupData?.[popupIndex];
  const cover = origin && captureBookLiftReturn_(book, document.getElementById('image-popup-img'));
  const focus = popupFocusReturn_;
  closeCoverFullscreen_();
  clearPopupTouchHandlers_();
  clearPopupNeighborDetailTimer_();
  clearPopupImagePrefetchTimer_();
  document.getElementById('image-popup-overlay').style.display = 'none';
  setPopupModalOpen_(false, { restoreFocus: !navigating && !origin, restoreScroll: !navigating });
  document.onkeydown = null;
  resumeBookDetailPrefetchQueue_();
  if (origin && book) returnBookLift_(origin, book, cover, focus);
}

function popupMove(diff, options) {
  const newIndex = popupIndex + diff;
  if (newIndex < 0 || newIndex >= popupData.length) return;
  cancelBookLift_();

  const movePerfToken = pwaPerfStart_('popup:move', {
    from: popupIndex,
    to: newIndex,
    diff,
    shelf: isShelfPopupContext_(popupData)
  });
  const popupOptions = options || {};
  const currentContent = document.getElementById('image-popup-content');
  const useTransitionClone = Boolean(
    currentContent &&
    !popupCardFlip_ &&
    document.body.classList.contains('modal-open') &&
    (popupOptions.useTransitionClone || isShelfPopupContext_(popupData))
  );
  const transitionClone = useTransitionClone
    ? createPopupTransitionClone_(currentContent, diff)
    : null;

  popupIndex = newIndex;
  clearPopupNeighborDetailTimer_();
  clearPopupImagePrefetchTimer_();

  const slideClass = diff > 0 ? 'popup-slide-next' : 'popup-slide-prev';
  const renderNextPopup_ = function() {
    showPopup(popupData[popupIndex], popupIndex, popupData, popupSeriesContext, {
      deferNeighborDetails: true,
      deferCurrentDetailRender: Boolean(transitionClone),
      forceCurrentDetailFetch: true
    });

    const popupContent = document.getElementById('image-popup-content');
    if (!popupContent) return;
    clearPopupMotionState_(popupContent);
    popupContent.classList.add('popup-no-rise');
    popupContent.classList.add(slideClass);

    window.setTimeout(function() {
      popupContent.classList.remove('popup-slide-next', 'popup-slide-prev');
    }, 240);
  };

  renderNextPopup_();
  pwaPerfEnd_(movePerfToken, {
    index: popupIndex,
    count: Array.isArray(popupData) ? popupData.length : 0
  });
}