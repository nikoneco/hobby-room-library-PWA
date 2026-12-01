function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function hasDisplayValue_(value) {
  const text = String(value == null ? '' : value).trim();
  return Boolean(text && text !== '-');
}

let summaryAccordionIdSeed_ = 0;

function formatShelfLabel_(book) {
  const shelf = hasDisplayValue_(book && book.shelf) ? String(book.shelf).trim() : '';
  const location = hasDisplayValue_(book && book.location) ? String(book.location).trim() : '';
  if (shelf && location) return `${shelf}-${location}`;
  return shelf || location || '';
}

function buildBookAuthorLineHtml_(book) {
  const author = hasDisplayValue_(book && book.author) ? String(book.author).trim() : '';
  const publisher = hasDisplayValue_(book && book.publisher) ? String(book.publisher).trim() : '';
  if (!author && !publisher) return '';

  return `
    <div class="book-author-line">
      ${author ? `<span class="book-author-name">${escapeHtml(author)}</span>` : ''}
      ${publisher ? `<span class="book-publisher-name">${escapeHtml(publisher)}</span>` : ''}
    </div>
  `;
}

function buildListBookMetaHtml_(book) {
  const publisher = hasDisplayValue_(book && book.publisher) ? String(book.publisher).trim() : '';
  const shelfLabel = formatShelfLabel_(book);
  const parts = [];
  if (publisher) parts.push(publisher);
  parts.push(shelfLabel || '棚未定');
  return `<div class="list-book-meta">${parts.map(part => escapeHtml(part)).join(' / ')}</div>`;
}

function buildBookMetaPillClass_(kind) {
  return kind ? ` ${kind}` : '';
}

function buildBookMetaPillsHtml_(book, options) {
  const opt = options || {};
  const cardMode = opt.mode === 'card';
  const items = [];
  const shelfLabel = formatShelfLabel_(book);

  if (shelfLabel) items.push({ label: '棚', value: shelfLabel, kind: 'location' });
  if (hasDisplayValue_(book && book.released)) items.push({ label: '発売', value: book.released, kind: 'released' });
  if (!cardMode && hasDisplayValue_(book && book.price)) items.push({ label: '値', value: book.price, kind: 'price' });
  if (hasDisplayValue_(book && book.brand)) items.push({ label: 'レーベル', value: book.brand, kind: 'brand' });
  if (!cardMode && opt.includeIsbn && hasDisplayValue_(book && book.isbn)) items.push({ label: 'ISBN', value: book.isbn, kind: 'isbn' });

  if (!items.length) return '';

  return `
    <div class="book-meta-pills${opt.compact ? ' compact' : ''}${cardMode ? ' card-meta' : ''}">
      ${items.map(item => `
        <span class="book-meta-pill${buildBookMetaPillClass_(item.kind)}">
          <span class="book-meta-pill-label">${escapeHtml(item.label)}</span>
          <span class="book-meta-pill-value">${escapeHtml(item.value)}</span>
        </span>
      `).join('')}
    </div>
  `;
}

function buildBookMemoHtml_(book) {
  if (!hasDisplayValue_(book && book.memo)) return '';
  return `<div class="book-note">備考: ${escapeHtml(book.memo)}</div>`;
}

function buildPopupBookLeadHtml_(book) {
  const parts = [];
  const contributors = parseBookContributors_(Array.isArray(book && book.contributors)
    ? book.contributors.join('|')
    : book && book.author);
  contributors.forEach(author => {
    parts.push(`
      <button
        type="button"
        class="popup-book-lead-search"
        data-detail-search-field="detailAuthor"
        data-detail-search-value="${escapeHtml(author)}"
        aria-label="著者・関係者「${escapeHtml(author)}」で検索"
      >${escapeHtml(author)}</button>
    `);
  });
  if (hasDisplayValue_(book && book.publisher)) {
    const publisher = String(book.publisher).trim();
    parts.push(`
      <button
        type="button"
        class="popup-book-lead-search"
        data-detail-search-field="detailPublisher"
        data-detail-search-value="${escapeHtml(publisher)}"
        aria-label="出版社「${escapeHtml(publisher)}」で検索"
      >${escapeHtml(publisher)}</button>
    `);
  }
  if (!parts.length) return '';

  return `<div class="popup-book-lead">${parts.join('<span aria-hidden="true"></span>')}</div>`;
}

function buildBookDetailsHtml_(book) {
  const rows = [
    ['著者・関係者', book && book.author],
    ['出版社', book && book.publisher],
    ['ISBN', book && book.isbn],
    ['棚', formatShelfLabel_(book)],
    ['発売日', book && book.released],
    ['価格', book && book.price],
    ['レーベル', book && book.brand],
    ['備考', book && book.memo]
  ].filter(([, value]) => hasDisplayValue_(value));

  if (!rows.length) {
    return '<div class="book-details-empty">詳細情報はまだ入っていません</div>';
  }

  return rows.map(([label, value]) => `
    <div><span>${escapeHtml(label)}</span>${escapeHtml(value)}</div>
  `).join('');
}

function renderEmptyResult_(result) {
  if (!result) return;

  const empty = document.createElement('div');
  empty.className = 'empty-result';

  const title = document.createElement('div');
  title.className = 'empty-result-title';
  title.textContent = getPwaLibrarianText_(
    'empty.title',
    '該当する本が見つかりませんでした'
  );

  const text = document.createElement('div');
  text.className = 'empty-result-text';
  text.textContent = getPwaLibrarianText_(
    'empty.text',
    'キーワードを短くするか、条件チップを外してもう一度探してみてください。'
  );

  const actions = document.createElement('div');
  actions.className = 'empty-result-actions';

  const focusButton = document.createElement('button');
  focusButton.type = 'button';
  focusButton.className = 'quiet-action empty-result-action';
  focusButton.innerHTML = `${uiIcon_('search', 'ui-icon-inline')}<span>検索語を見直す</span>`;
  focusButton.onclick = function() {
    const keyword = document.getElementById('keyword');
    if (keyword && typeof keyword.focus === 'function') {
      keyword.focus();
      keyword.select();
    }
  };

  const clearButton = document.createElement('button');
  clearButton.type = 'button';
  clearButton.className = 'quiet-action empty-result-action';
  clearButton.innerHTML = `${uiIcon_('trash', 'ui-icon-inline')}<span>条件をクリア</span>`;
  clearButton.onclick = function() {
    resetSearch();
  };

  const randomButton = document.createElement('button');
  randomButton.type = 'button';
  randomButton.className = 'quiet-action empty-result-action empty-result-random';
  randomButton.innerHTML = `${uiIcon_('shuffle', 'ui-icon-inline')}<span>おまかせ10冊</span>`;
  randomButton.onclick = function() {
    showRandomBooks();
  };

  actions.appendChild(focusButton);
  actions.appendChild(clearButton);
  actions.appendChild(randomButton);

  empty.appendChild(title);
  empty.appendChild(text);
  empty.appendChild(actions);
  result.appendChild(empty);
}

function getLimitedGenreMeta_(meta, limit) {
  const safeLimit = Number(limit) || 0;
  if (!safeLimit || meta.length <= safeLimit) return meta;

  const statusItems = meta.filter(item => item && item.category === 'status');
  const mediaItems = meta.filter(item => item && item.category === 'media');
  const regularItems = meta.filter(item => item && item.category !== 'status' && item.category !== 'media');
  const reservedStatus = statusItems.length ? [statusItems[0]] : [];
  const reservedMedia = mediaItems.length ? [mediaItems[0]] : [];
  const regularLimit = Math.max(0, safeLimit - reservedStatus.length - reservedMedia.length);
  return regularItems.slice(0, regularLimit).concat(reservedMedia, reservedStatus);
}

function buildGenreChips(book, options) {
  const opt = options || {};
  const meta = Array.isArray(book.genreMeta) ? book.genreMeta : [];
  if (!meta.length) return '';

  return getLimitedGenreMeta_(meta, opt.limit).map(item => {
    const cls = item.category === 'status'
      ? 'genre-chip status'
      : item.category === 'media'
        ? 'genre-chip media'
        : 'genre-chip';
    const field = getGenreSearchField_(item.category);
    const label = getGenreCategoryLabel_(item.category);
    if (!field || !hasDisplayValue_(item.name)) return '';

    if (opt.interactive === false) {
      return `<span class="${cls}" aria-label="${escapeHtml(label + ': ' + item.name)}">${escapeHtml(item.name)}</span>`;
    }

    return `
      <button
        type="button"
        class="${cls}"
        data-genre-field="${escapeHtml(field)}"
        data-genre-value="${escapeHtml(item.name)}"
        aria-label="${escapeHtml(label + ': ' + item.name + 'で探す')}"
      >${escapeHtml(item.name)}</button>
    `;
  }).join('');
}

function appendSummaryAccordion_(chipWrap, book) {
  if (!chipWrap || !book || !book.summary) return;

  const summaryId = `summaryText-${++summaryAccordionIdSeed_}`;
  const summaryBtn = document.createElement('button');
  summaryBtn.type = 'button';
  summaryBtn.className = 'summary-chip-toggle';
  summaryBtn.textContent = 'あらすじを見る';
  summaryBtn.setAttribute('aria-expanded', 'false');
  summaryBtn.setAttribute('aria-controls', summaryId);

  const summaryText = document.createElement('div');
  summaryText.id = summaryId;
  summaryText.className = 'summary-text';
  summaryText.textContent = book.summary || '';
  summaryText.style.display = 'none';

  summaryBtn.onclick = function(e) {
    e.stopPropagation();
    const visible = summaryText.style.display === 'block';
    const nextOpen = !visible;
    summaryText.style.display = nextOpen ? 'block' : 'none';
    summaryText.classList.toggle('is-open', nextOpen);
    summaryBtn.classList.toggle('is-expanded', nextOpen);
    summaryBtn.textContent = nextOpen ? 'あらすじを閉じる' : 'あらすじを見る';
    summaryBtn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
  };

  chipWrap.appendChild(summaryBtn);
  chipWrap.insertAdjacentElement('afterend', summaryText);
}

function createSearchCardTurnButton_(label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'search-card-action search-card-turn-button';
  button.innerHTML = `${label} <span aria-hidden="true">↻</span>`;
  return button;
}

function enableSearchResultCardBack_(card, book, options) {
  const opt = options || {};
  const sourceRevision = String(opt.series?.seriesCountRevision ?? book.seriesCountRevision ?? currentDatasetRevision ?? '');
  const title = opt.series ? getSearchResultSeriesTitle_(opt.series) : book.title || '(タイトルなし)';
  const turn = document.createElement('div');
  turn.className = 'search-card-turn';
  const front = document.createElement('div');
  front.className = 'search-card-front';
  front.append(...card.childNodes);
  turn.appendChild(front);
  card.appendChild(turn);
  card.classList.add('search-card-flip');

  const cue = front.querySelector('.book-open-cue');
  const actions = document.createElement('div');
  actions.className = 'search-card-front-actions';
  const openBack = createSearchCardTurnButton_('裏面');
  openBack.setAttribute('aria-label', `${title}の裏面を表示`);
  cue.before(actions);
  actions.append(cue, openBack);

  let back;
  function returnToFront() {
    front.inert = false;
    card.classList.remove('is-flipped');
    openBack.focus({ preventScroll: true });
    back.face.inert = true;
  }

  openBack.onclick = function(event) {
    event.stopPropagation();
    if (!back) {
      back = createSearchResultCardBack_(book, title, opt, returnToFront, sourceRevision);
      turn.appendChild(back.face);
      card.classList.add('has-card-back');
      back.load();
    }
    back.checkRevision();
    back.face.inert = false;
    card.classList.add('is-flipped');
    back.returnButton.focus({ preventScroll: true });
    front.inert = true;
  };
  return front;
}

function createSearchResultCardBack_(book, title, options, returnToFront, sourceRevision) {
  const face = document.createElement('div');
  face.className = 'search-card-back';
  face.inert = true;
  face.innerHTML = `
    <div class="search-card-back-nav"></div>
    <div class="search-card-back-identity">
      <div class="search-card-back-title"></div>
      <div class="search-card-back-author"></div>
      <div class="search-card-back-shelf"></div>
    </div>
    <div class="search-card-back-volume"></div>
    <div class="search-card-back-content" role="region" aria-label="あらすじ" tabindex="0">
      <div class="search-card-back-summary" aria-live="polite"></div>
    </div>
  `;

  const nav = face.querySelector('.search-card-back-nav');
  const content = face.querySelector('.search-card-back-content');
  const heading = face.querySelector('.search-card-back-title');
  const author = face.querySelector('.search-card-back-author');
  const shelf = face.querySelector('.search-card-back-shelf');
  const volumeControl = face.querySelector('.search-card-back-volume');
  const summary = face.querySelector('.search-card-back-summary');
  const returnButton = createSearchCardTurnButton_('表面');
  returnButton.setAttribute('aria-label', `${title}の表面に戻る`);
  returnButton.onclick = function(event) {
    event.stopPropagation();
    returnToFront();
  };
  const mapButton = document.createElement('button');
  mapButton.type = 'button';
  mapButton.className = 'search-card-action';
  mapButton.textContent = '棚マップ';
  mapButton.setAttribute('aria-haspopup', 'dialog');
  nav.append(returnButton, mapButton);

  let detailRequest = 0;
  function showBookIdentity(selectedBook, selectedTitle) {
    heading.title = heading.textContent = selectedTitle;
    author.title = author.textContent = hasDisplayValue_(selectedBook.author) ? String(selectedBook.author).trim() : '';
  }

  function showLocation(selectedBook) {
    mapButton.hidden = !selectedBook || !canShowBookLocationShelfMap_(selectedBook);
    mapButton.onclick = mapButton.hidden ? null : () => {
      if (checkRevision()) openBookLocationShelfMap_(selectedBook, mapButton);
    };
    shelf.textContent = selectedBook && mapButton.hidden ? `所在棚 ${formatShelfLabel_(selectedBook) || '未登録'}` : '';
    shelf.title = shelf.textContent;
  }

  function showSummary(text, retryLoad) {
    const hadRetryFocus = summary.contains(document.activeElement);
    if (hadRetryFocus) content.focus({ preventScroll: true });
    summary.textContent = text;
    if (!retryLoad) return;
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'search-card-action search-card-retry';
    retry.textContent = '再読み込み';
    retry.onclick = retryLoad;
    summary.appendChild(retry);
  }

  function checkRevision() {
    if (sourceRevision === String(currentDatasetRevision || '')) return true;
    detailRequest += 1;
    if (bookLocationShelfMapOpener_ === mapButton) closeBookLocationShelfMap_();
    const hadFocus = face.contains(document.activeElement);
    showLocation(null);
    volumeControl.replaceChildren();
    showSummary('蔵書情報が更新されました。もう一度検索してください。');
    if (hadFocus) returnButton.focus({ preventScroll: true });
    return false;
  }
  face.addEventListener('search-card-revision-check', checkRevision);

  function loadVolume(selectedBook, index, books) {
    if (!checkRevision()) return;
    const request = ++detailRequest;
    content.scrollTop = 0;
    showBookIdentity(selectedBook, selectedBook.title || title);
    showLocation(selectedBook);
    if (hasDisplayValue_(selectedBook.summary) || !shouldFetchDeferredBookDetails_(selectedBook, { force: true })) {
      showSummary(hasDisplayValue_(selectedBook.summary) ? selectedBook.summary : 'あらすじは未登録です。');
      return;
    }

    showSummary('あらすじを読み込んでいます。');
    fetchDeferredBookDetails_(selectedBook, index, books, null, {
      onDone(detail) {
        if (request !== detailRequest || !face.isConnected || !checkRevision()) return;
        if (detail) {
          showBookIdentity(detail, detail.title || title);
          showLocation(detail);
          showSummary(hasDisplayValue_(detail.summary) ? detail.summary : 'あらすじは未登録です。');
        } else {
          showSummary(selectedBook.detailError || 'あらすじを取得できませんでした。', () => loadVolume(selectedBook, index, books));
        }
      }
    });
  }

  function loadSeries() {
    if (!checkRevision()) return;
    const group = options.series;
    showBookIdentity(book, title);
    showLocation(null);
    showSummary('所蔵巻を読み込んでいます。');
    fetchSeriesBooks_(group.key || book.seriesKeyAuto, getExpectedSeriesBooksCount_(book, group), function(books) {
      if (!face.isConnected || !checkRevision()) return;
      const items = sortSeriesBooksForDisplay_(books);
      const label = document.createElement('label');
      label.textContent = '巻を選ぶ';
      const select = document.createElement('select');
      items.forEach((item, index) => {
        const option = document.createElement('option');
        option.value = index;
        const volume = getSeriesVolumeLabel_(item);
        option.textContent = volume === item.title ? volume : `${volume} ${item.title}`;
        select.appendChild(option);
      });
      select.selectedIndex = Math.max(0, items.findIndex(item => isCurrentSeriesBook_(book, item)));
      select.onchange = function() {
        const index = select.selectedIndex;
        if (items[index]) loadVolume(items[index], index, items);
      };
      label.appendChild(select);
      volumeControl.replaceChildren(label);
      select.onchange();
    }, function() {
      if (!face.isConnected || !checkRevision()) return;
      showSummary('所蔵巻を取得できませんでした。', loadSeries);
    });
  }

  return {
    face,
    returnButton,
    checkRevision,
    load: options.series ? loadSeries : () => loadVolume(book, options.index, options.books)
  };
}

document.addEventListener('shumi-library-local-index-ready', function() {
  document.querySelectorAll('.search-card-back').forEach(face => {
    face.dispatchEvent(new Event('search-card-revision-check'));
  });
});

function appendPopupSummaryAccordion_(container, book) {
  if (!container || !book) return;
  if (!hasDisplayValue_(book.summary)) {
    if (book.detailLoaded !== false) container.innerHTML = '<p class="popup-summary-empty">あらすじは未登録です。</p>';
    return;
  }
  const summary = document.createElement('details');
  summary.className = 'popup-summary';
  summary.open = true;
  const heading = document.createElement('summary');
  heading.textContent = 'あらすじ';
  const text = document.createElement('div');
  text.className = 'summary-text popup-summary-text is-open';
  text.textContent = book.summary;
  text.style.display = 'block';
  summary.appendChild(heading);
  summary.appendChild(text);
  container.appendChild(summary);
}

function buildPopupBibliographyHtml_(book) {
  const rows = [['発売日', book.released], ['価格', book.price], ['レーベル', book.brand], ['ISBN', book.isbn]]
    .filter(row => hasDisplayValue_(row[1]));
  if (!rows.length) return '<p class="popup-summary-empty">書誌情報は未登録です。</p>';
  return '<dl>' + rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('') + '</dl>';
}

function isPopupSummaryScrollTarget_(target) {
  return !!(
    target &&
    typeof target.closest === 'function' &&
    target.closest('.popup-summary-text')
  );
}


function getCurrentViewMode_() {
  if (RESULT_VIEW_MODES.includes(currentViewMode)) {
    return currentViewMode;
  }
  return isCardView ? 'card' : 'list';
}

function applyResultViewMode_(mode) {
  const nextMode = normalizeResultViewMode_(mode);
  currentViewMode = nextMode;
  isCardView = nextMode === 'card';
  isShelfImmersiveMode = false;
  currentShelfRoomMapGroups = [];
  closeShelfRoomMapOverlay_();
  updateViewToggleButtons_();
  syncShelfViewUiState_(nextMode);
}

function resetViewModeToCardForNewSearch_() {
  applyResultViewMode_('card');
}

function resetViewModeForNewResults_() {
  const preferredMode = loadPreferredResultViewMode_();
  const currentMode = getCurrentViewMode_();
  const nextMode = currentMode === 'shelf' || preferredMode === 'shelf'
    ? 'card'
    : preferredMode;
  applyResultViewMode_(nextMode);
}

function setViewMode_(mode) {
  const nextMode = savePreferredResultViewMode_(mode);
  applyResultViewMode_(nextMode);

  if (lastResult) {
    showResult(lastResult);
  }
}

function updateViewToggleButtons_() {
  const mode = getCurrentViewMode_();
  const viewToggle = document.getElementById('viewToggle');
  const labelMap = {
    card: 'タイル',
    list: 'リスト',
    shelf: '棚'
  };
  const currentLabel = labelMap[mode] || labelMap.card;
  const buttonMap = {
    card: document.getElementById('tileViewBtn'),
    list: document.getElementById('listViewBtn'),
    shelf: document.getElementById('shelfViewBtn')
  };

  if (viewToggle) {
    viewToggle.dataset.currentMode = mode;
    viewToggle.setAttribute('aria-label', `表示モード。現在は${currentLabel}表示`);
  }

  Object.keys(buttonMap).forEach(key => {
    const btn = buttonMap[key];
    if (!btn) return;
    const active = key === mode;
    const label = labelMap[key] || key;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('data-state', active ? 'active' : 'idle');
    btn.setAttribute('aria-label', active
      ? `${label}表示を選択中`
      : `${label}表示に切り替え`);
    btn.title = active
      ? `${label}表示を選択中`
      : `${label}表示に切り替え`;
  });

  document.querySelectorAll('[data-view-mode]').forEach(btn => {
    const active = (btn.dataset.viewMode || '') === mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('data-state', active ? 'active' : 'idle');
  });

  if (typeof syncMobileAppDockState_ === 'function') {
    syncMobileAppDockState_();
  }
}

function syncShelfViewUiState_(mode) {
  const isShelf = mode === 'shelf';
  const isImmersive = isShelf && Boolean(isShelfImmersiveMode);
  const body = document.body;
  const searchContainer = document.getElementById('searchContainer');
  const viewToggle = document.getElementById('viewToggle');

  if (body) {
    body.classList.toggle('shelf-view-active', isShelf);
    body.classList.toggle('shelf-immersive-active', isImmersive);
  }
  if (searchContainer) {
    searchContainer.classList.toggle('shelf-view-active', isShelf && !isImmersive);
    searchContainer.classList.toggle('shelf-immersive-active', isImmersive);
  }
  if (viewToggle) {
    viewToggle.classList.toggle('shelf-view-active', isShelf && !isImmersive);
    viewToggle.classList.toggle('shelf-immersive-active', isImmersive);
  }

  if (!isImmersive) {
    unmountShelfRoomMapPortal_();
  }

  if (!isShelf) {
    disconnectShelfScrollSpy_();
  }
}