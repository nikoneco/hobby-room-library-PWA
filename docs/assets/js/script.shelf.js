function getShelfGroupBookCount_(group) {
  return (group && group.sections ? group.sections : []).reduce((groupTotal, section) => {
    return groupTotal + (section.levels || []).reduce((sectionTotal, level) => {
      return sectionTotal + ((level.books || []).length);
    }, 0);
  }, 0);
}

function getShelfNavTargetId_(index) {
  return `bookshelf-group-${index + 1}`;
}

function getShelfViewStats_(groups, totalCount) {
  const stats = {
    total: Number(totalCount) || 0,
    groups: Array.isArray(groups) ? groups.length : 0,
    sections: 0,
    levels: 0,
    unresolved: 0
  };

  (groups || []).forEach(group => {
    if (group && group.key === '__unknown__') {
      stats.unresolved += Number(group.count || getShelfGroupBookCount_(group) || 0);
    }

    (group.sections || []).forEach(section => {
      stats.sections += 1;
      stats.levels += (section.levels || []).length;
    });
  });

  return stats;
}

function renderShelfViewOverview_(groups, totalCount, immersive) {
  const stats = getShelfViewStats_(groups, totalCount);
  const overview = document.createElement('details');
  overview.className = immersive ? 'shelf-view-overview immersive' : 'shelf-view-overview result';
  overview.setAttribute('aria-label', '本棚表示の概要');
  overview.innerHTML = `
    <summary>${immersive ? '蔵書全体' : '検索結果'} ${stats.total}冊 <span>本棚の内訳</span></summary>
    <div class="shelf-overview-details">${stats.groups}か所 / ${stats.levels}段 / 配置未定 ${stats.unresolved}冊</div>
  `;

  return overview;
}

function syncActiveShelfNavigation_(targetId) {
  if (!targetId) return;

  document.querySelectorAll('.shelf-jump-chip[data-shelf-target]').forEach(chip => {
    const active = chip.dataset.shelfTarget === targetId;
    chip.classList.toggle('is-active', active);
    chip.setAttribute('aria-current', active ? 'true' : 'false');
  });

  syncRoomMapCurrent_(document, document.getElementById(targetId));

  document.querySelectorAll('.bookshelf-group').forEach(group => {
    group.classList.toggle('is-active', group.id === targetId);
  });
}

let shelfRoomMapSelection_ = null;

function disconnectShelfScrollSpy_() {
  if (shelfScrollSpyObserver && typeof shelfScrollSpyObserver.disconnect === 'function') {
    shelfScrollSpyObserver.disconnect();
  }
  shelfScrollSpyObserver = null;
  shelfRoomMapSelection_ = null;
}

function bindShelfScrollSpy_(container) {
  disconnectShelfScrollSpy_();

  if (!container) return;
  const sections = Array.from(container.querySelectorAll('.bookshelf-group[id]'));
  if (!sections.length) return;

  syncActiveShelfNavigation_(sections[0].id);

  if (!('IntersectionObserver' in window)) return;

  shelfScrollSpyObserver = new IntersectionObserver(entries => {
    if (shelfRoomMapSelection_) {
      // Layout can shift as shelves render. Keep the explicit map selection
      // while its heading is still visible, then resume scroll tracking.
      const heading = shelfRoomMapSelection_.querySelector('.bookshelf-group-title');
      const rect = heading?.getBoundingClientRect();
      if (shelfRoomMapSelection_.isConnected && rect && rect.bottom > 0 && rect.top < window.innerHeight) return;
      shelfRoomMapSelection_ = null;
    }
    const visible = entries
      .filter(entry => entry.isIntersecting)
      .sort((a, b) => b.intersectionRatio - a.intersectionRatio);

    if (!visible.length) return;
    syncActiveShelfNavigation_(visible[0].target.id);
  }, {
    root: null,
    rootMargin: '-22% 0px -58% 0px',
    threshold: [0.02, 0.12, 0.28, 0.5]
  });

  sections.forEach(section => shelfScrollSpyObserver.observe(section));
}

function renderShelfJumpNav_(groups, totalCount, immersive) {
  const isImmersive = Boolean(immersive);
  const nav = document.createElement('nav');
  nav.className = isImmersive ? 'shelf-jump-nav immersive' : 'shelf-jump-nav';
  nav.setAttribute('aria-label', '本棚ジャンプ');

  const header = document.createElement('div');
  header.className = 'shelf-jump-nav-header';
  const label = document.createElement('div');
  label.className = 'shelf-jump-nav-label';
  const labelText = groups.length > 1 ? '棚ジャンプ' : '本棚';
  label.textContent = Number.isFinite(totalCount) ? `${labelText} / ${totalCount}冊` : labelText;
  header.appendChild(label);
  nav.appendChild(header);
  renderShelfFindPanel_(nav);

  if (isImmersive) {
    const topButton = document.createElement('button');
    topButton.type = 'button';
    topButton.className = 'shelf-jump-top-btn';
    topButton.textContent = 'トップに戻る';
    topButton.onclick = function() {
      resetSearch();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    header.appendChild(topButton);
  }

  const chips = document.createElement('div');
  chips.className = 'shelf-jump-chip-row';

  if (isImmersive) {
    const mapButton = document.createElement('button');
    mapButton.type = 'button';
    mapButton.className = 'shelf-jump-chip shelf-jump-map-chip';
    mapButton.innerHTML = `${uiIcon_('map', 'ui-icon-inline')}<span>マップ</span>`;
    mapButton.onclick = function() {
      openShelfRoomMapOverlay_(mapButton);
    };
    chips.appendChild(mapButton);
  }

  const jumpGroups = groups.length > 1 ? groups : [];
  jumpGroups.forEach((group, index) => {
    const groupCount = group.count || getShelfGroupBookCount_(group);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shelf-jump-chip';
    button.dataset.shelfTarget = getShelfNavTargetId_(index);
    button.setAttribute('aria-label', `${group.label} ${groupCount}冊へ移動`);
    button.innerHTML = `
      <span class="shelf-jump-chip-label">${escapeHtml(group.label)}</span>
      <span class="shelf-jump-chip-count">${escapeHtml(String(groupCount))}冊</span>
    `;
    button.onclick = function() {
      const target = document.getElementById(button.dataset.shelfTarget);
      if (!target) return;
      syncActiveShelfNavigation_(button.dataset.shelfTarget);
      scrollToShelfGroup_(target);
    };
    chips.appendChild(button);
  });

  if (chips.children.length) nav.appendChild(chips);
  return nav;
}

let shelfFind_ = null;

function createShelfFindButton_(name, label, icon, extraClass) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shelf-find-' + name + (extraClass ? ' ' + extraClass : '');
  button.setAttribute('aria-label', label);
  button.title = label;
  button.innerHTML = uiIcon_(icon);
  return button;
}

function renderShelfFloatingActions_(immersive) {
  const actions = document.createElement('div');
  actions.id = 'shelfFloatingActions';
  actions.className = 'shelf-floating-actions';
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', '本棚の操作');
  const toggle = createShelfFindButton_('toggle', '本棚内を検索', 'search');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', 'shelfFindPanel');
  actions.appendChild(toggle);
  if (immersive) actions.appendChild(renderShelfRoomMapFloatingLauncher_());
  return actions;
}

function renderShelfFindPanel_(nav) {
  const panel = document.createElement('form');
  panel.id = 'shelfFindPanel';
  panel.className = 'shelf-find-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'search');
  panel.setAttribute('aria-label', '本棚内検索');

  const field = document.createElement('div');
  field.className = 'shelf-find-field';
  const input = document.createElement('input');
  input.id = 'shelfFindInput';
  input.className = 'shelf-find-input';
  input.type = 'search';
  input.placeholder = '棚の本を探す';
  input.setAttribute('aria-label', '書名・読み・著者・出版社で棚の本を探す');
  input.autocomplete = 'off';
  input.enterKeyHint = 'search';
  field.appendChild(input);
  field.appendChild(createShelfFindButton_('clear', '検索語を消去', 'close'));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'shelf-find-close';
  close.textContent = '閉じる';
  close.setAttribute('aria-label', '本棚内検索を閉じる');
  field.appendChild(close);
  panel.appendChild(field);

  const paging = document.createElement('div');
  paging.className = 'shelf-find-paging';
  paging.appendChild(createShelfFindButton_('prev', '前の一致へ', 'chevronDown'));
  const progress = document.createElement('span');
  progress.className = 'shelf-find-progress';
  const status = document.createElement('span');
  status.className = 'shelf-find-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-atomic', 'true');
  progress.appendChild(status);
  const place = document.createElement('span');
  place.className = 'shelf-find-location';
  place.setAttribute('aria-hidden', 'true');
  progress.appendChild(place);
  paging.appendChild(progress);
  paging.appendChild(createShelfFindButton_('next', '次の一致へ', 'chevronDown'));
  panel.appendChild(paging);
  const notice = document.createElement('small');
  notice.className = 'shelf-find-notice';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  notice.textContent = '一部の本は読み・出版社を検索できません';
  panel.appendChild(notice);
  nav.appendChild(panel);
}

function getShelfFindFields_(book, manager, scope) {
  let localBook;
  if (book.yomi == null || book.publisher == null) {
    const candidate = book.bookId
      ? manager?.getBookById?.(book.bookId)
      : book.rowIndex == null ? null : manager?.getBookByRowIndex?.(book.rowIndex);
    // Old shelf caches may only have a row number. Confirm its identity before
    // using any metadata from a newer index.
    if (candidate && (book.bookId
      ? candidate.bookId === book.bookId
      : candidate.title === book.title && candidate.isbn === book.isbn)) localBook = candidate;
  }
  const reading = book.yomi ?? localBook?.yomi;
  const publisher = book.publisher ?? localBook?.publisher;
  if (reading == null || publisher == null) scope.limited = true;
  return [
    book.title, reading, book.author || localBook?.author,
    ...(book.contributors || []), publisher
  ].map(normalizeKana).filter(Boolean);
}

function mountShelfFind_(container, rows, books, findIndexById, revealBook) {
  const nav = container.querySelector('.shelf-jump-nav');
  // The immersive result creates a containing block for fixed descendants.
  // Keep these controls ahead of the books in the tab order, outside that block.
  const actions = renderShelfFloatingActions_(isShelfImmersiveMode);
  document.body.insertBefore(actions, document.getElementById('result'));
  const toggle = actions.querySelector('.shelf-find-toggle');
  const panel = nav.querySelector('.shelf-find-panel');
  const input = panel.querySelector('.shelf-find-input');
  const prev = panel.querySelector('.shelf-find-prev');
  const next = panel.querySelector('.shelf-find-next');
  const clear = panel.querySelector('.shelf-find-clear');
  const close = panel.querySelector('.shelf-find-close');
  const status = panel.querySelector('.shelf-find-status');
  const place = panel.querySelector('.shelf-find-location');
  const notice = panel.querySelector('.shelf-find-notice');
  const scope = { limited: false };

  let textIndex = null;
  let appliedQuery = '';
  let counts = null;
  let matches = [];
  let matchedIndexes = new Set();
  let current = 0;
  let located = -1;
  let locateTimer = 0;
  let composing = false;
  let position = null;
  let queryFrame = 0;
  let viewportFrame = 0;
  let queryJump = 0;

  function decorate_(button, index) {
    const active = counts !== null && index === matches[current];
    const match = matchedIndexes.has(index);
    const highlighted = index === located;
    button.classList.toggle('is-shelf-find-match', match);
    button.classList.toggle('is-shelf-find-current', active);
    button.classList.toggle('is-shelf-find-located', highlighted);
    button.classList.toggle('is-shelf-find-dim', counts !== null && !match && !highlighted);
    if (active) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }

  function updateBooks_() {
    rows.forEach(row => row.nodes.forEach((node, index) => decorate_(node, row.offset + index)));
    prev.disabled = next.disabled = matches.length < 2;
    clear.disabled = !input.value;
    const activeBook = books[matches[current]];
    const position = activeBook && parseBookshelfPosition_(activeBook);
    const location = position ? position.sectionLabel +
      (position.levelKey === '__unknown__' ? '' : '-' + position.levelKey) : '';
    if (place.textContent !== location) place.textContent = location;
    notice.hidden = !counts || !scope.limited;
    const label = activeBook ? `${current + 1} / ${matches.length}` : counts ? '一致なし' : '';
    const description = activeBook ? `${label}冊　${location}　${activeBook.title || 'タイトルなし'}` : label;
    if (status.getAttribute('aria-label') !== description) {
      status.textContent = label;
      status.setAttribute('aria-label', description);
    }
  }

  function rememberStrip_(strip) {
    if (position && !position.strips.has(strip)) position.strips.set(strip, strip.scrollLeft);
  }

  function restorePosition_() {
    if (!position) return;
    const original = position;
    position = null;
    original.strips.forEach((left, strip) => { strip.scrollLeft = left; });
    window.scrollTo({ top: original.top, behavior: 'instant' });
  }

  function cancelLocation_() {
    if (locateTimer) window.clearTimeout(locateTimer);
    locateTimer = 0;
    located = -1;
  }

  function revealCurrent_() {
    const index = matches[current];
    if (index === undefined) return;
    revealBook(index, rememberStrip_);
  }

  function applyQuery_(keepSelection = false) {
    if (panel.hidden || composing || !container.isConnected) return;
    const terms = input.value.normalize('NFKC').split(/\s+/).map(normalizeKana).filter(Boolean);
    const query = terms.join(' ');
    if (!keepSelection && query === appliedQuery) {
      clear.disabled = !input.value;
      return;
    }
    const refreshing = keepSelection && query === appliedQuery;
    const previous = refreshing ? matches[current] : undefined;
    appliedQuery = query;
    if (!refreshing) {
      queryJump = shelfJumpGeneration;
      cancelLocation_();
    }
    counts = null;
    matches = [];
    matchedIndexes.clear();
    current = 0;
    if (terms.length) {
      if (!position) position = { top: window.scrollY, strips: new Map() };
      if (!textIndex) {
        scope.limited = false;
        textIndex = books.map(book => getShelfFindFields_(book, window.ShumiLibraryLocalIndex, scope));
      }
      counts = new Map();
      rows.forEach(row => {
        for (let index = row.offset; index < row.offset + row.length; index++) {
          if (!terms.every(term => textIndex[index].some(field => field.includes(term)))) continue;
          matches.push(index);
          matchedIndexes.add(index);
          counts.set(row.groupKey, (counts.get(row.groupKey) || 0) + 1);
        }
      });
      if (previous !== undefined) current = Math.max(0, matches.indexOf(previous));
    } else {
      restorePosition_();
    }
    updateBooks_();
    const map = document.querySelector('.shelf-room-map-overlay.open .shelf-room-map-content');
    if (map) syncRoomMapMatches_(map);
    // A background index confirmation must not undo a manual scroll or map jump.
    if (!refreshing || (previous === undefined && located < 0 && queryJump === shelfJumpGeneration &&
        document.activeElement === input)) revealCurrent_();
  }

  function queueQuery_() {
    if (queryFrame) window.cancelAnimationFrame(queryFrame);
    const generation = resultRequestGeneration;
    queryFrame = window.requestAnimationFrame(() => {
      queryFrame = 0;
      if (generation === resultRequestGeneration) applyQuery_();
    });
  }

  function navigate_(delta) {
    if (composing) return;
    applyQuery_();
    if (matches.length < 2) return;
    cancelLocation_();
    current = (current + delta + matches.length) % matches.length;
    updateBooks_();
    revealCurrent_();
  }

  function clearQuery_(closing) {
    if (queryFrame) window.cancelAnimationFrame(queryFrame);
    if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
    queryFrame = viewportFrame = 0;
    composing = false;
    input.value = '';
    appliedQuery = '';
    textIndex = null;
    cancelLocation_();
    counts = null;
    matches = [];
    matchedIndexes.clear();
    current = 0;
    if (closing) {
      panel.hidden = true;
      nav.classList.remove('is-shelf-find-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus({ preventScroll: true });
    } else {
      input.focus({ preventScroll: true });
    }
    restorePosition_();
    updateBooks_();
  }

  function syncStickyTop_() {
    const header = document.getElementById('searchContainer');
    const style = header && window.getComputedStyle(header);
    const pinned = style?.position === 'sticky' || style?.position === 'fixed';
    const top = pinned ? header.getBoundingClientRect().height + (parseFloat(style.top) || 0) : 0;
    nav.style.setProperty('--shelf-find-top', Math.ceil(top) + 'px');
  }

  function onViewportChange_() {
    if (panel.hidden || viewportFrame) return;
    const generation = resultRequestGeneration;
    viewportFrame = window.requestAnimationFrame(() => {
      viewportFrame = 0;
      if (!container.isConnected || generation !== resultRequestGeneration || panel.hidden) return;
      syncStickyTop_();
      // Mobile keyboards change the visible height asynchronously. Keep the
      // current result below the search bar without moving input focus.
      if (!composing && document.activeElement === input && located < 0 &&
          !document.body.classList.contains('modal-open') &&
          !document.body.classList.contains('shelf-room-map-modal-open')) revealCurrent_();
    });
  }

  function refreshFields_() {
    if (textIndex && !scope.limited) return;
    textIndex = null;
    if (!appliedQuery || composing || !container.isConnected) return;
    applyQuery_(true);
  }

  toggle.onclick = () => {
    if (!panel.hidden) return clearQuery_(true);
    ++shelfJumpGeneration;
    position = { top: window.scrollY, strips: new Map() };
    syncStickyTop_();
    panel.hidden = false;
    nav.classList.add('is-shelf-find-open');
    toggle.setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
  };
  clear.onclick = () => clearQuery_(false);
  close.onclick = () => clearQuery_(true);
  prev.onclick = () => navigate_(-1);
  next.onclick = () => navigate_(1);
  panel.onsubmit = event => {
    event.preventDefault();
    if (!composing) {
      applyQuery_();
      input.blur();
    }
  };
  panel.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || composing) return;
    event.preventDefault();
    event.stopPropagation();
    clearQuery_(true);
  };
  input.addEventListener('input', event => {
    if (!composing && !event.isComposing) queueQuery_();
  });
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => {
    composing = false;
    queueQuery_();
  });
  window.addEventListener('resize', onViewportChange_);
  window.visualViewport?.addEventListener('resize', onViewportChange_);
  document.addEventListener('shumi-library-local-index-ready', refreshFields_);
  updateBooks_();

  return {
    decorate: decorate_,
    rememberStrip: rememberStrip_,
    getCounts: () => counts,
    selectGroup(groupKey) {
      if (!counts?.has(groupKey)) return false;
      const firstRow = rows.find(row => row.groupKey === groupKey);
      if (!firstRow) return false;
      const hit = matches.findIndex(index => index >= firstRow.offset);
      if (hit < 0) return false;
      ++shelfJumpGeneration;
      cancelLocation_();
      current = hit;
      updateBooks_();
      revealBook(matches[hit], rememberStrip_)?.focus({ preventScroll: true });
      return true;
    },
    locate(bookId) {
      const index = findIndexById(bookId);
      if (index === undefined) return false;
      ++shelfJumpGeneration;
      cancelLocation_();
      const hit = matches.indexOf(index);
      if (hit !== -1) current = hit;
      located = index;
      updateBooks_();
      revealBook(index, rememberStrip_)?.focus({ preventScroll: true });
      locateTimer = window.setTimeout(() => {
        cancelLocation_();
        if (container.isConnected) updateBooks_();
      }, 3000);
      return true;
    },
    disconnect() {
      actions.remove();
      if (queryFrame) window.cancelAnimationFrame(queryFrame);
      if (viewportFrame) window.cancelAnimationFrame(viewportFrame);
      cancelLocation_();
      window.removeEventListener('resize', onViewportChange_);
      window.visualViewport?.removeEventListener('resize', onViewportChange_);
      document.removeEventListener('shumi-library-local-index-ready', refreshFields_);
    }
  };
}

function getShelfFindCounts_() {
  return shelfFind_?.getCounts() || null;
}

function locateShelfBook_(bookId) {
  return shelfFind_?.locate(bookId) ?? false;
}

// Map coordinates are the centers of the guide on room-map.webp (1464 x 1075).
const ROOM_MAP_ENTRANCE_ = [161, 915];

function getRoomMapWaypoints_(to, from = ROOM_MAP_ENTRANCE_) {
  // The east aisle meets the main passage in the gap between ④ and the chair.
  const corner = [908, 684];
  const east = ([x, y]) => x >= corner[0] && y < corner[1];
  if (east(from) && !east(to)) return getRoomMapWaypoints_(from, to).reverse();

  const points = [from];
  function add(point) {
    const [x, y] = points[points.length - 1];
    if (point[0] !== x || point[1] !== y) points.push(point);
  }
  if (from[0] !== to[0]) {
    if (east(to)) {
      if (!east(from)) {
        add([from[0], corner[1]]);
        add(corner);
      }
      const [x, y] = points[points.length - 1];
      // Cross above the PC for ① and above the chair for the other east shelves.
      if (x !== to[0]) {
        const across = Math.max(x, to[0]) > 1024 ? 271 : Math.min(505, Math.max(y, to[1]));
        add([x, across]);
        add([to[0], across]);
      }
    } else {
      // Stay in the west aisle for nearby shelves, clear of ⑦ when turning to ⑥.
      const across = Math.max(from[0], to[0]) <= 495
        ? Math.min(corner[1], Math.max(from[1], to[1])) : corner[1];
      add([from[0], across]);
      add([to[0], across]);
    }
  }
  add(to);
  return points;
}

function describeRoomMapPosition_(config, position) {
  const unit = position.type === 'pcside'
    ? config.label
    : `${config.label}の${position.sectionSort === 1 ? '上' : '下'}側ユニット`;
  if (position.levelKey === '__unknown__') return unit;
  const level = position.levelKey.normalize('NFKC');
  return /^[1-9]\d*$/.test(level) ? `${unit}、上から${level}段目` : `${unit}、${position.levelKey}`;
}

const activeRoomMapGuides_ = new WeakMap();

function clearRoomMapGuide_(content) {
  activeRoomMapGuides_.get(content)?.clear();
  activeRoomMapGuides_.delete(content);
}

function showRoomMapLibrarian_(content, targetId, position) {
  if (!targetId) return clearRoomMapGuide_(content);
  let guide = activeRoomMapGuides_.get(content);
  if (!guide) {
    guide = createRoomMapGuide_(content);
    activeRoomMapGuides_.set(content, guide);
  }
  guide.move(position);
}

function createRoomMapGuide_(content) {
  const canvas = content.querySelector('.shelf-room-map-canvas');
  const caption = content.querySelector('.room-map-guide-caption');
  const destination = caption?.textContent;
  const presence = () => document.body.classList.contains('pwa-shell') &&
    document.body.classList.contains('pwa-librarian-presence');
  const reduced = () => document.body.classList.contains('pwa-quiet-motion') ||
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let current = ROOM_MAP_ENTRANCE_;
  let position;
  let frame = 0;
  let timeout = 0;
  let sprite;
  let walker;
  let crop;
  let portrait;
  let strideStart;

  function stopWalk_() {
    if (frame) window.cancelAnimationFrame(frame);
    if (timeout) window.clearTimeout(timeout);
    if (sprite) sprite.onload = sprite.onerror = null;
    walker?.remove();
    frame = timeout = 0;
  }

  function clear() {
    stopWalk_();
    portrait?.remove();
    canvas.classList.remove('guide-arrived', 'guide-walking');
    if (caption) caption.textContent = destination;
  }

  function arrive_() {
    stopWalk_();
    if (position) current = position;
    canvas.classList.remove('guide-walking');
    canvas.classList.add('guide-arrived');
    if (!presence()) return;
    if (caption) caption.textContent = `「${destination}です。」`;
    if (!portrait) return;
    if (!position) {
      content.querySelector('.room-map-action-details').prepend(portrait);
      return;
    }
    portrait.style.left = `${position[0] / 1464 * 100}%`;
    portrait.style.top = `${position[1] / 1075 * 100}%`;
    canvas.appendChild(portrait);
  }

  function walk_() {
    if (!content.isConnected) return clearRoomMapGuide_(content);
    if (reduced() || !presence()) return arrive_();
    const points = getRoomMapWaypoints_(position, current);
    if (points.length === 1) return arrive_();
    let length = 0;
    const legs = points.slice(1).map(([x, y], i) => {
      const [left, top] = points[i];
      const dx = x - left;
      const dy = y - top;
      const distance = Math.hypot(dx, dy);
      const begin = length;
      length += distance;
      return { left, top, dx, dy, distance, begin, end: length };
    });
    const duration = Math.min(2200, Math.max(180, length * 1.6));
    const start = performance.now();
    if (!walker.isConnected) {
      strideStart = start;
      canvas.classList.add('guide-walking');
      canvas.appendChild(walker);
    }
    function step_(now) {
      if (!content.isConnected) return clearRoomMapGuide_(content);
      const elapsed = Math.max(0, now - start);
      if (elapsed >= duration || reduced() || !presence()) return arrive_();
      const traveled = length * elapsed / duration;
      const leg = legs.find(part => traveled < part.end);
      const ratio = (traveled - leg.begin) / leg.distance;
      const x = leg.left + leg.dx * ratio;
      const y = leg.top + leg.dy * ratio;
      current = [x, y];
      walker.style.transform = `translate3d(${x / 1464 * 100}%, ${y / 1075 * 100}%, 0)`;
      const row = Math.abs(leg.dx) > Math.abs(leg.dy) ? 0 : leg.dy < 0 ? 1 : 2;
      const column = Math.floor(Math.max(0, now - strideStart) / 90) % 4;
      crop.style.backgroundPosition = `${column * 100 / 3}% ${row * 50}%`;
      crop.style.scale = row === 0 && leg.dx < 0 ? '-1 1' : '1 1';
      frame = window.requestAnimationFrame(step_);
    }
    step_(start);
  }

  function move(next) {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    position = next;
    canvas.classList.remove('guide-arrived');
    portrait?.remove();
    if (!presence()) return arrive_();
    if (!portrait) {
      portrait = document.createElement('img');
      portrait.className = 'room-map-librarian';
      portrait.width = 168;
      portrait.height = 240;
      portrait.alt = '';
      portrait.setAttribute('aria-hidden', 'true');
      portrait.draggable = false;
      portrait.onerror = () => {
        portrait.remove();
        portrait = null; // Retry on the next selection without interrupting the route.
      };
      portrait.src = './assets/room-map-librarian.webp';
    }
    if (!position || reduced()) return arrive_();
    if (walker) return walk_();
    if (timeout) return; // A pending atlas load will start toward the latest shelf.

    sprite = document.createElement('img');
    sprite.alt = '';
    sprite.onload = () => {
      window.clearTimeout(timeout);
      timeout = 0;
      sprite.onload = sprite.onerror = null;
      walker = document.createElement('div');
      walker.className = 'room-map-walk';
      walker.setAttribute('aria-hidden', 'true');
      crop = document.createElement('div');
      crop.style.backgroundImage = `url("${sprite.src}")`;
      walker.appendChild(crop);
      walk_();
    };
    sprite.onerror = arrive_;
    timeout = window.setTimeout(arrive_, 850);
    sprite.src = './assets/room-map-walk.webp';
  }
  return { move, clear };
}

function getRoomMapShelfConfigs_() {
  // Pixel bounds and mascot centers on room-map.webp (1464 × 1075).
  return [
    { key: '1', label: '①', x: 1160, y: 63, w: 258, h: 117, librarian: [1176, 271] },
    { key: '2', label: '②', x: 737, y: 62, w: 116, h: 187, edge: 'right', librarian: [965, 155] },
    { key: '3', label: '③', x: 737, y: 257, w: 116, h: 194, edge: 'right', librarian: [965, 354] },
    { key: '4', label: '④', x: 608, y: 460, w: 245, h: 103, edge: 'bottom', librarian: [730, 700] },
    { key: '5', label: '⑤', x: 608, y: 257, w: 118, h: 194, edge: 'left', librarian: [495, 354] },
    { key: '6', label: '⑥', x: 608, y: 62, w: 118, h: 187, edge: 'left', librarian: [495, 155] },
    { key: '7', label: '⑦', x: 243, y: 64, w: 189, h: 116, edge: 'wall-right', librarian: [338, 315] },
    { key: '8', label: '⑧', x: 43, y: 64, w: 192, h: 116, edge: 'wall-left', librarian: [140, 315] },
    { key: 'PC横', label: 'PC横', groupKey: '__pcside__', x: 1150, y: 456, w: 269, h: 100, edge: 'pc', librarian: [1024, 505] }
  ];
}

function getRoomMapGroupIndex_(groups, config) {
  const groupKey = config.groupKey || `normal:${config.label}`;
  return (groups || []).findIndex(group => group && (group.key === groupKey ||
    (!config.groupKey && group.key?.startsWith('normal:') &&
      getBookshelfNumber_(group.key.slice(7)) === Number(config.key))));
}

function getRoomMapGroupCount_(group) {
  return Number(group?.count || getShelfGroupBookCount_(group));
}

function getShelfRoomMapStats_(groups) {
  const configs = getRoomMapShelfConfigs_();
  const stats = {
    shelves: configs.length,
    activeShelves: 0,
    mappedBooks: 0
  };

  configs.forEach(config => {
    const index = getRoomMapGroupIndex_(groups, config);
    const count = getRoomMapGroupCount_(groups?.[index]);
    if (count > 0) {
      stats.activeShelves += 1;
      stats.mappedBooks += count;
    }
  });

  return stats;
}

function formatShelfRoomMapMeta_(stats) {
  const safeStats = stats || { activeShelves: 0, shelves: 0, mappedBooks: 0 };
  return `${safeStats.activeShelves}/${safeStats.shelves}棚 ${safeStats.mappedBooks}冊`;
}

function scrollToRoomMapShelf_(target) {
  shelfRoomMapSelection_ = target;
  syncActiveShelfNavigation_(target.id);
  scrollToShelfGroup_(target);
  const heading = target.querySelector('.bookshelf-group-title');
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

function scrollToShelfGroup_(target) {
  const jumpGeneration = ++shelfJumpGeneration;
  if (shelfRoomMapSelection_ !== target) shelfRoomMapSelection_ = null;
  bookshelfPendingRestoreScroll = false;
  const requestGeneration = resultRequestGeneration;
  const renderRunId = shelfRenderRunId;
  const header = document.getElementById('searchContainer');
  if (header?.classList.contains('shelf-view-active') && window.matchMedia?.('(max-width: 600px)').matches) {
    target.style.scrollMarginTop = Math.ceil(header.getBoundingClientRect().height + 8) + 'px';
  }
  target.scrollIntoView({ behavior: 'instant', block: 'start' });
  function alignAfterLayout_(remaining) {
    window.requestAnimationFrame(function() {
      if (jumpGeneration !== shelfJumpGeneration || !isCurrentResultRequest_(requestGeneration) || renderRunId !== shelfRenderRunId || !target.isConnected) return;
      target.scrollIntoView({ behavior: 'instant', block: 'start' });
      if (remaining > 0) alignAfterLayout_(remaining - 1);
    });
  }
  alignAfterLayout_(2);
}

function cancelShelfJump_() {
  shelfJumpGeneration += 1;
}

window.addEventListener('wheel', cancelShelfJump_, { passive: true });
window.addEventListener('touchstart', cancelShelfJump_, { passive: true });

function setRoomMapBoxStyle_(el, config) {
  el.style.left = `${config.x / 1464 * 100}%`;
  el.style.top = `${config.y / 1075 * 100}%`;
  el.style.width = `${config.w / 1464 * 100}%`;
  el.style.height = `${config.h / 1075 * 100}%`;
}

function syncRoomMapCurrent_(root, target) {
  root.querySelectorAll('.room-map-shelf[data-shelf-target], .room-map-index-button[data-shelf-target]').forEach(button => {
    button.setAttribute('aria-current', button.dataset.shelfTarget === target?.id ? 'location' : 'false');
  });
  const label = target?.querySelector('.bookshelf-group-label')?.textContent.trim();
  root.querySelectorAll('.room-map-current').forEach(status => {
    const text = label ? `現在：${label}` : '';
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !label;
  });
}

function syncRoomMapMatches_(content) {
  const counts = getShelfFindCounts_();
  const title = content.querySelector('.room-map-directory-title');
  if (title) title.textContent = !counts ? '棚を選ぶ' : counts.size ? '一致した本の冊数' : '一致する本はありません';
  content.querySelectorAll('button[data-map-group]').forEach(button => {
    const total = Number(button.dataset.mapTotal);
    const count = counts?.get(button.dataset.mapGroup) || 0;
    button.classList.toggle('has-find-matches', count > 0);
    const label = button.dataset.mapLabel;
    button.setAttribute('aria-label', counts && total ? `${label}、${count}冊一致` : label);
    const quantity = button.querySelector('.room-map-quantity');
    if (quantity) quantity.textContent = String(counts ? count : total);
  });
}

function setRoomMapDestination_(content, targetId, description, librarianPosition) {
  content.querySelectorAll('button[aria-pressed]').forEach(button => {
    button.setAttribute('aria-pressed', String(Boolean(targetId && button.dataset.shelfTarget === targetId)));
  });
  const move = content.querySelector('.room-map-move');
  if (!window.LibraryRoom?.select(content, targetId) &&
      (move.dataset.shelfTarget || '') !== (targetId || '')) {
    showRoomMapLibrarian_(content, targetId, librarianPosition);
  }
  move.dataset.shelfTarget = targetId || '';
  move.disabled = !targetId;
  const status = content.querySelector('.room-map-destination');
  const text = description ? `移動先：${description}` : '移動先の棚を選んでください';
  if (status.textContent !== text) status.textContent = text;
}

function createShelfRoomMapCanvas_() {
  const canvas = document.createElement('div');
  canvas.className = 'shelf-room-map-canvas';
  canvas.setAttribute('role', 'group');
  canvas.setAttribute('aria-label', '趣味部屋の本棚配置マップ');

  const doujin = document.createElement('div');
  doujin.className = 'room-map-doujin';
  doujin.setAttribute('aria-hidden', 'true');
  doujin.innerHTML = '<span>同人</span>';
  setRoomMapBoxStyle_(doujin, { x: 583, y: 884, w: 289, h: 133 });
  canvas.appendChild(doujin);

  const entrance = document.createElement('span');
  entrance.className = 'room-map-entrance';
  entrance.textContent = '入口';
  canvas.appendChild(entrance);
  return canvas;
}

function decorateRoomMapMarker_(marker, config) {
  if (config.edge) marker.dataset.mapEdge = config.edge;
  marker.innerHTML = `<span class="room-map-pin">${config.key === 'PC横' ? 'PC' : escapeHtml(config.key)}</span>`;
  setRoomMapBoxStyle_(marker, config);
}

const roomMapGroups_ = new WeakMap();

function createShelfRoomMapContent_(groups, options) {
  const opt = options || {};
  const content = document.createElement('div');
  roomMapGroups_.set(content, groups);
  content.className = 'shelf-room-map-content';
  const viewport = document.createElement('div');
  viewport.className = opt.modal ? 'shelf-room-map-viewport modal' : 'shelf-room-map-viewport';
  const canvas = createShelfRoomMapCanvas_();

  const directory = document.createElement('div');
  directory.className = 'room-map-directory';
  directory.setAttribute('role', 'group');
  directory.setAttribute('aria-label', '移動先の棚');
  directory.innerHTML = `
    <p class="room-map-directory-title">棚を選ぶ</p>
    <div class="room-map-directory-grid"></div>
    <div class="room-map-directory-grid room-map-directory-extra"></div>
    <p class="room-map-directory-note">同人本棚は地図上の目印</p>
  `;
  const grid = directory.querySelector('.room-map-directory-grid');
  const extraGrid = directory.querySelector('.room-map-directory-extra');
  const extraShelves = [
    { key: '未登録', label: '未登録', groupKey: '__unknown__' },
    { key: '茨城', label: '茨城', groupKey: '__ibaraki__' }
  ];

  [...getRoomMapShelfConfigs_(), ...extraShelves].forEach(config => {
    const onMap = Boolean(config.w);
    const targetIndex = getRoomMapGroupIndex_(groups, config);
    const count = getRoomMapGroupCount_(groups?.[targetIndex]);
    const name = onMap && config.key !== 'PC横' ? `${config.label} 本棚` : config.label;
    const description = `${name}（${count}冊）`;
    const targetId = targetIndex >= 0 ? getShelfNavTargetId_(targetIndex) : '';
    function createButton(className) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = className;
      button.disabled = !targetId;
      button.setAttribute('aria-pressed', 'false');
      if (targetId) {
        button.dataset.shelfTarget = targetId;
        button.onclick = () => setRoomMapDestination_(content, targetId, description, config.librarian);
      }
      const label = count ? description : `${name}は登録なし`;
      button.dataset.mapGroup = groups?.[targetIndex]?.key || '';
      button.dataset.mapTotal = String(count);
      button.dataset.mapLabel = label;
      button.setAttribute('aria-label', label);
      return button;
    }

    const entry = createButton('room-map-index-button');
    entry.innerHTML = `
      <span class="room-map-index-label${config.key.length > 1 ? ' is-word' : ''}">${escapeHtml(config.key)}</span>
      <span class="room-map-shelf-count"><span class="room-map-quantity">${count}</span><small>冊</small></span>
    `;
    (onMap ? grid : extraGrid).appendChild(entry);
    if (!onMap) return;

    const marker = createButton('room-map-shelf');
    marker.dataset.roomKey = config.key;
    // Keep one sequential tab stop per shelf, in the directory.
    marker.tabIndex = -1;
    decorateRoomMapMarker_(marker, config);

    // Highlight the corresponding map position when navigating the directory.
    const showMarker = () => marker.classList.add('is-linked');
    const clearMarker = () => marker.classList.remove('is-linked');
    entry.addEventListener('focus', showMarker);
    entry.addEventListener('blur', clearMarker);
    entry.addEventListener('pointerenter', showMarker);
    entry.addEventListener('pointerleave', clearMarker);
    canvas.appendChild(marker);
  });

  viewport.append(canvas, directory);
  const actions = document.createElement('div');
  actions.className = 'room-map-actions';
  actions.innerHTML = `
    <div class="room-map-action-details">
      <div>
        <p class="room-map-destination" role="status" aria-atomic="true">移動先の棚を選んでください</p>
        <p class="room-map-current" hidden></p>
      </div>
    </div>
    <button class="room-map-move" type="button" disabled>移動する</button>
  `;
  const move = actions.querySelector('.room-map-move');
  move.onclick = function() {
    const targetId = move.dataset.shelfTarget;
    if (move.disabled || !targetId) return;
    if (opt.openShelf) {
      closeShelfRoomMapOverlay_();
      opt.openShelf(targetId);
      return;
    }
    const target = document.getElementById(targetId);
    if (!target) return;
    if (opt.modal) closeShelfRoomMapOverlay_();
    else setRoomMapDestination_(content);
    const group = groups.find((_, index) => getShelfNavTargetId_(index) === target.id);
    if (shelfFind_?.selectGroup(group?.key)) return;
    scrollToRoomMapShelf_(target);
  };
  content.append(viewport, actions);
  syncRoomMapCurrent_(content, document.querySelector('.bookshelf-group.is-active'));
  return content;
}

function renderShelfRoomMap_(groups) {
  const stats = getShelfRoomMapStats_(groups);
  const details = document.createElement('details');
  details.className = 'shelf-room-map';

  const summary = document.createElement('summary');
  summary.className = 'shelf-room-map-summary';

  const summaryLabel = document.createElement('span');
  summaryLabel.className = 'shelf-room-map-summary-label';
  summaryLabel.textContent = '趣味部屋マップを開く';
  summary.appendChild(summaryLabel);

  const summaryMeta = document.createElement('span');
  summaryMeta.className = 'shelf-room-map-summary-meta';
  summaryMeta.textContent = formatShelfRoomMapMeta_(stats);
  summary.appendChild(summaryMeta);

  details.appendChild(summary);

  const content = createShelfRoomMapContent_(groups);
  details.addEventListener('toggle', function() {
    summaryLabel.textContent = details.open
      ? '趣味部屋マップを閉じる'
      : '趣味部屋マップを開く';
    if (details.open) {
      syncRoomMapMatches_(content);
      window.LibraryRoom?.directory(content, groups);
    } else {
      window.LibraryRoom?.close(content);
      setRoomMapDestination_(content);
    }
  });

  details.appendChild(content);
  return details;
}

function renderShelfRoomMapFloatingLauncher_() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shelf-room-map-fab';
  button.setAttribute('aria-label', '趣味部屋マップを開く');
  button.innerHTML = `${uiIcon_('map', 'shelf-room-map-fab-icon')}<span class="shelf-room-map-fab-label">マップ</span>`;
  button.onclick = function() {
      openShelfRoomMapOverlay_(button);
  };
  return button;
}

let shelfRoomMapOpener_ = null;

function unmountShelfRoomMapPortal_() {
  shelfRoomMapOpener_ = null;
  window.LibraryRoom?.closeDirectory();
  document.querySelectorAll('.shelf-room-map-overlay:not(.shelf-room-map-book-location)').forEach(el => {
    if (el && el.parentNode) {
      const content = el.querySelector('.shelf-room-map-content');
      if (content) clearRoomMapGuide_(content);
      el.parentNode.removeChild(el);
    }
  });
  document.body.classList.remove('shelf-room-map-modal-open');
}

function mountShelfRoomMapPortal_(groups) {
  unmountShelfRoomMapPortal_();

  if (!isShelfImmersiveMode || !Array.isArray(groups) || !groups.length) {
    return;
  }

  document.body.appendChild(renderShelfRoomMapOverlay_(groups));
}

function openHomeRoomMap_(opener, groups, openShelf) {
  unmountShelfRoomMapPortal_();
  const overlay = renderShelfRoomMapOverlay_(groups, null, openShelf);
  overlay.classList.add('room-map-from-home');
  document.body.appendChild(overlay);
  openShelfRoomMapOverlay_(opener);
}

function renderShelfRoomMapOverlay_(groups, location, openShelf) {
  const overlay = document.createElement(location ? 'dialog' : 'div');
  overlay.className = 'shelf-room-map-overlay';
  if (location) overlay.classList.add('shelf-room-map-book-location');
  else overlay.hidden = true;
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  const titleText = location ? 'この本の置き場所' : '趣味部屋マップ';
  overlay.setAttribute('aria-label', titleText);
  if (!location) overlay.tabIndex = -1;

  const panel = document.createElement('div');
  panel.className = 'shelf-room-map-modal-panel';
  panel.onclick = function(e) {
    e.stopPropagation();
  };

  const header = document.createElement('div');
  header.className = 'shelf-room-map-modal-header';

  const titleBlock = document.createElement('div');
  titleBlock.className = 'shelf-room-map-modal-title-block';

  const title = document.createElement('div');
  title.className = 'shelf-room-map-modal-title';
  title.textContent = titleText;
  titleBlock.appendChild(title);

  const meta = document.createElement('div');
  meta.className = 'shelf-room-map-modal-meta';
  if (location) {
    meta.id = 'book-location-shelf-map-description';
    meta.textContent = location.description;
    overlay.setAttribute('aria-describedby', meta.id);
  } else {
    const stats = getShelfRoomMapStats_(groups);
    meta.textContent = `${stats.mappedBooks.toLocaleString('ja-JP')}冊・${stats.activeShelves}棚`;
  }
  titleBlock.appendChild(meta);

  header.appendChild(titleBlock);

  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'shelf-room-map-modal-close';
  closeButton.setAttribute('aria-label', '趣味部屋マップを閉じる');
  closeButton.innerHTML = uiIcon_('close');
  const close = location ? closeBookLocationShelfMap_ : closeShelfRoomMapOverlay_;
  closeButton.onclick = close;
  header.appendChild(closeButton);
  panel.appendChild(header);

  if (location) {
    const viewport = document.createElement('div');
    viewport.className = 'shelf-room-map-viewport modal';
    const canvas = createShelfRoomMapCanvas_();
    if (!location.bookId) canvas.setAttribute('aria-hidden', 'true');
    const marker = document.createElement(location.bookId ? 'button' : 'span');
    marker.className = 'room-map-shelf room-map-location-marker';
    decorateRoomMapMarker_(marker, location.config);
    canvas.appendChild(marker);
    viewport.appendChild(canvas);
    panel.appendChild(viewport);
    if (location.bookId) {
      const jump = () => {
        if (bookLocationShelfMap_ !== overlay) return;
        closeBookLocationShelfMap_();
        closeBookPopupForNavigation_();
        if (document.body.classList.contains('shelf-room-map-modal-open')) closeShelfRoomMapOverlay_();
        if (getCurrentViewMode_() === 'shelf' && locateShelfBook_(location.bookId)) return;
        showAllBookshelf(location.bookId);
      };
      marker.type = 'button';
      marker.setAttribute('aria-label', `${location.destination}の本を本棚で見る`);
      marker.onclick = jump;
      const actions = document.createElement('div');
      actions.className = 'room-map-actions';
      const caption = document.createElement('p');
      caption.className = 'room-map-destination room-map-guide-caption';
      caption.textContent = location.destination;
      const move = document.createElement('button');
      move.type = 'button';
      move.className = 'room-map-move';
      move.textContent = '本棚で見る';
      move.onclick = jump;
      actions.append(caption, move);
      panel.appendChild(actions);
    }
  } else {
    panel.appendChild(createShelfRoomMapContent_(groups, { modal: true, openShelf }));
  }

  overlay.onclick = close;
  overlay.onkeydown = function(e) {
    if (location) e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      const buttons = panel.querySelectorAll('button:not(:disabled):not([tabindex="-1"])');
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (e.shiftKey ? document.activeElement === first : document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
  };

  overlay.appendChild(panel);
  return overlay;
}

let bookLocationShelfMap_ = null;
let bookLocationShelfMapOpener_ = null;

function getBookLocationShelfMapConfig_(position) {
  return getRoomMapShelfConfigs_().find(config =>
    (position.type === 'pcside' && config.key === 'PC横') ||
    (position.type === 'normal' && Number(config.key) === position.groupSort));
}

function canShowBookLocationShelfMap_(book) {
  return Boolean(getBookLocationShelfMapConfig_(parseBookshelfPosition_(book)));
}

function isBookLocationShelfMapOpen_() {
  return Boolean(bookLocationShelfMap_?.open);
}

function openBookLocationShelfMap_(book, opener) {
  if (isBookLocationShelfMapOpen_()) return true;
  const position = parseBookshelfPosition_(book);
  const config = getBookLocationShelfMapConfig_(position);
  if (!config) return false;

  const level = /^[0-9０-９]+$/.test(position.levelKey) ? position.levelLabel : position.levelKey;
  const description = position.levelKey === '__unknown__'
    ? position.sectionLabel
    : `${position.sectionLabel}・${level}`;
  const bookId = String(book?.bookId || '').trim();
  const destination = describeRoomMapPosition_(config, position);
  const dialog = renderShelfRoomMapOverlay_(null, { config, description, destination, bookId });
  if (typeof dialog.showModal !== 'function') return false;
  bookLocationShelfMap_ = dialog;
  bookLocationShelfMapOpener_ = opener;
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeBookLocationShelfMap_();
  });
  dialog.querySelector('.shelf-room-map-modal-close').autofocus = true;
  document.body.appendChild(dialog);
  dialog.showModal();
  if (window.LibraryRoom?.book(dialog, book, config, position)) return true;
  showRoomMapLibrarian_(dialog, config.key, config.librarian);
  return true;
}

function closeBookLocationShelfMap_() {
  if (!bookLocationShelfMap_) return;
  const dialog = bookLocationShelfMap_;
  const opener = bookLocationShelfMapOpener_;
  bookLocationShelfMap_ = null;
  bookLocationShelfMapOpener_ = null;
  window.LibraryRoom?.close(dialog);
  clearRoomMapGuide_(dialog);
  dialog.close();
  dialog.remove();
  const focus = opener?.isConnected ? opener : document.querySelector('#image-popup-info [data-book-location-map]');
  (focus || document.getElementById('image-popup-close'))?.focus({ preventScroll: true });
}

function openShelfRoomMapOverlay_(opener) {
  const overlay = document.querySelector('.shelf-room-map-overlay:not(.shelf-room-map-book-location)');
  if (!overlay || !overlay.hidden) return;
  shelfRoomMapOpener_ = opener || document.activeElement;
  syncRoomMapMatches_(overlay);
  overlay.hidden = false;
  overlay.querySelector('.shelf-room-map-viewport').scrollTop = 0;
  overlay.classList.add('open');
  document.body.classList.add('shelf-room-map-modal-open');
  const content = overlay.querySelector('.shelf-room-map-content');
  window.LibraryRoom?.directory(content, roomMapGroups_.get(content));

  const closeButton = overlay.querySelector('.shelf-room-map-modal-close');
  if (closeButton && typeof closeButton.focus === 'function') {
    closeButton.focus({ preventScroll: true });
  } else if (typeof overlay.focus === 'function') {
    overlay.focus({ preventScroll: true });
  }
}

function closeShelfRoomMapOverlay_() {
  const overlay = document.querySelector('.shelf-room-map-overlay:not(.shelf-room-map-book-location)');
  if (!overlay || overlay.hidden) return;
  overlay.classList.remove('open');
  overlay.hidden = true;
  window.LibraryRoom?.close(overlay.querySelector('.shelf-room-map-content'));
  setRoomMapDestination_(overlay.querySelector('.shelf-room-map-content'));
  if (overlay.classList.contains('room-map-from-home')) overlay.remove();
  document.body.classList.remove('shelf-room-map-modal-open');
  if (shelfRoomMapOpener_ && shelfRoomMapOpener_.isConnected) {
    shelfRoomMapOpener_.focus({ preventScroll: true });
  }
  shelfRoomMapOpener_ = null;
}

function normalizeBookshelfText_(value) {
  // ①〜⑳は本棚ラベルとして表示に残したいため、ここではNFKC正規化しない。
  return String(value || '')
    .replace(/\u00A0/g, ' ')
    .replace(/\u200B/g, '')
    .replace(/\uFEFF/g, '')
    .trim();
}

function getBookshelfNumber_(label) {
  const value = normalizeBookshelfText_(label);
  const circled = {
    '①': 1, '②': 2, '③': 3, '④': 4, '⑤': 5,
    '⑥': 6, '⑦': 7, '⑧': 8, '⑨': 9, '⑩': 10,
    '⑪': 11, '⑫': 12, '⑬': 13, '⑭': 14, '⑮': 15,
    '⑯': 16, '⑰': 17, '⑱': 18, '⑲': 19, '⑳': 20
  };

  if (Object.prototype.hasOwnProperty.call(circled, value)) {
    return circled[value];
  }

  const numeric = value.match(/[0-9０-９]+/);
  return numeric ? Number(numeric[0].normalize('NFKC')) : 999;
}

function getBookshelfLevelNumber_(value) {
  const normalized = normalizeBookshelfText_(value);
  if (!normalized || normalized === '-') return 999;

  const numeric = normalized.match(/[0-9０-９]+/);
  return numeric ? Number(numeric[0].normalize('NFKC')) : 999;
}

function parseBookshelfPosition_(book) {
  const shelf = normalizeBookshelfText_(book && book.shelf);
  const location = normalizeBookshelfText_(book && book.location);
  const unresolvedValues = ['', '-', '未定', '不明', '未分類'];

  if (unresolvedValues.includes(shelf)) {
    return {
      type: 'unknown',
      groupKey: '__unknown__',
      groupLabel: '未分類・未定',
      sectionKey: '__unknown__',
      sectionLabel: '配置未定',
      levelKey: '__unknown__',
      levelLabel: '段未定',
      groupSort: 9999,
      sectionSort: 0,
      levelSort: 999
    };
  }

  if (shelf === 'PC横') {
    return {
      type: 'pcside',
      groupKey: '__pcside__',
      groupLabel: 'PC横',
      sectionKey: '__pcside__',
      sectionLabel: 'PC横',
      levelKey: location && location !== '-' ? location : '__unknown__',
      levelLabel: location && location !== '-' ? `${location}段` : '段未定',
      groupSort: 8500,
      sectionSort: 0,
      levelSort: getBookshelfLevelNumber_(location)
    };
  }

  if (shelf === '茨城') {
    return {
      type: 'ibaraki',
      groupKey: '__ibaraki__',
      groupLabel: '茨城 本棚',
      sectionKey: '__ibaraki__',
      sectionLabel: '茨城',
      levelKey: location && location !== '-' ? location : '__unknown__',
      levelLabel: location && location !== '-' ? `${location}段` : '段未定',
      groupSort: 9000,
      sectionSort: 0,
      levelSort: getBookshelfLevelNumber_(location)
    };
  }

  const match = shelf.match(/^([①-⑳0-9０-９]+)\s*[-－ー―]\s*(上|下)$/);
  if (match) {
    const bookcaseNumber = getBookshelfNumber_(match[1]);
    // The room map uses a single physical shelf for e.g. ⑦, ７ and 7.
    const bookcaseLabel = '①②③④⑤⑥⑦⑧'[bookcaseNumber - 1] || match[1];
    const sectionLabel = match[2];
    const sectionSort = sectionLabel === '上' ? 1 : 2;
    const levelKnown = Boolean(location && location !== '-');

    return {
      type: 'normal',
      groupKey: `normal:${bookcaseLabel}`,
      groupLabel: `${bookcaseLabel} 本棚`,
      sectionKey: `normal:${bookcaseLabel}:${sectionLabel}`,
      sectionLabel: `${bookcaseLabel}-${sectionLabel}`,
      levelKey: levelKnown ? location : '__unknown__',
      levelLabel: levelKnown ? `${location}段` : '段未定',
      groupSort: bookcaseNumber,
      sectionSort,
      levelSort: getBookshelfLevelNumber_(location)
    };
  }

  return {
    type: 'unknown',
    groupKey: '__unknown__',
    groupLabel: '未分類・未定',
    sectionKey: `unknown:${shelf || '-'}`,
    sectionLabel: shelf ? `その他の置き場所：${shelf}` : '配置未定',
    levelKey: location && location !== '-' ? location : '__unknown__',
    levelLabel: location && location !== '-' ? `${location}段` : '段未定',
    groupSort: 9999,
    sectionSort: 0,
    levelSort: getBookshelfLevelNumber_(location)
  };
}

function groupBooksByShelf_(data) {
  const groupMap = new Map();

  (data || []).forEach((book, originalIndex) => {
    const pos = parseBookshelfPosition_(book);

    if (!groupMap.has(pos.groupKey)) {
      groupMap.set(pos.groupKey, {
        key: pos.groupKey,
        label: pos.groupLabel,
        sort: pos.groupSort,
        count: 0,
        sections: new Map()
      });
    }

    const group = groupMap.get(pos.groupKey);
    if (!group.sections.has(pos.sectionKey)) {
      group.sections.set(pos.sectionKey, {
        key: pos.sectionKey,
        label: pos.sectionLabel,
        sort: pos.sectionSort,
        count: 0,
        levels: new Map()
      });
    }

    const section = group.sections.get(pos.sectionKey);
    if (!section.levels.has(pos.levelKey)) {
      section.levels.set(pos.levelKey, {
        key: pos.levelKey,
        label: pos.levelLabel,
        sort: pos.levelSort,
        books: []
      });
    }

    group.count++;
    section.count++;
    section.levels.get(pos.levelKey).books.push({
      book,
      originalIndex
    });
  });

  return Array.from(groupMap.values())
    .sort((a, b) => a.sort - b.sort || String(a.label).localeCompare(String(b.label), 'ja'))
    .map(group => ({
      key: group.key,
      label: group.label,
      sort: group.sort,
      count: group.count || 0,
      sections: Array.from(group.sections.values())
        .sort((a, b) => a.sort - b.sort || String(a.label).localeCompare(String(b.label), 'ja'))
        .map(section => ({
          key: section.key,
          label: section.label,
          sort: section.sort,
          count: section.count || 0,
          levels: Array.from(section.levels.values())
            .sort((a, b) => a.sort - b.sort || String(a.label).localeCompare(String(b.label), 'ja'))
        }))
    }));
}

function flattenShelfBooksForPopup_(groups) {
  const orderedItems = [];
  (groups || []).forEach(group => {
    (group.sections || []).forEach(section => {
      (section.levels || []).forEach(level => {
        (level.books || []).forEach(item => {
          orderedItems.push(item);
        });
      });
    });
  });
  return orderedItems;
}

function setBookRevealIndex_(element, index) {
  if (!element) return;
  const safeIndex = Math.min(Math.max(Number(index) || 0, 0), 14);
  element.style.setProperty('--book-reveal-index', String(safeIndex));
}

function getShelfBookVolumeLabel_(book) {
  if (!book) return '';
  const title = String(book.title || '').normalize('NFKC').trim();
  const partBook = { title: title
    .replace(/[(〈【]\s*([上中下]巻?|[前後]編)\s*[)〉】]$/, ' $1')
    .replace(/([上中下]巻|[前後]編)$/, ' $1') };
  if (getSeriesPartLabel_(partBook)) return getSeriesVolumeLabel_(partBook);

  // The index can also extract a year in parentheses or a number in the
  // work's name. Never use shelf position, series order or a title as a fallback.
  const volume = Number(book.volume);
  if (!Number.isSafeInteger(volume) || volume < 1 || volume > 999) return '';
  const series = String(book.seriesSearchTitle || '').normalize('NFKC');
  const matchesVolume = number => Number(number) === volume;
  const numbers = Array.from(title.matchAll(/\d+/g)).filter(match => matchesVolume(match[0]));
  if (numbers.length === 1) {
    const number = numbers[0];
    const before = title.slice(0, number.index).trimEnd();
    const after = title.slice(number.index + number[0].length).trimStart();
    const explicit = /^巻/.test(after) || /(?:vol(?:ume)?\.?|その|[#×])$/i.test(before) ||
      (/[(〈<]$/.test(before) && /^[)〉>]/.test(after));
    if (!explicit) {
      if (!before || (series.match(/\d+/g) || []).some(matchesVolume)) return '';
      // Lightweight shelf responses and older snapshots lack series metadata.
      // A bare number followed by more words may be part of the title.
      const count = Number(book.seriesCount);
      if (Number.isFinite(count) ? count < 2 : Boolean(after)) return '';
    }
  }
  return getSeriesVolumeLabel_(book);
}

function createShelfBookElement_(book, originalIndex, data, revealIndex) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shelf-book';
  const volumeLabel = getShelfBookVolumeLabel_(book);
  const bookTitle = String(book && book.title || 'タイトルなし');
  const accessibleTitle = volumeLabel && !bookTitle.includes(volumeLabel) ? `${bookTitle}（${volumeLabel}）` : bookTitle;
  button.setAttribute('aria-label', `${accessibleTitle} の詳細を開く`);
  setBookRevealIndex_(button, revealIndex);
  let tapStart = null;
  let suppressNextClick = false;
  const TAP_MOVE_LIMIT = 18;

  function openShelfBook_(event) {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const currentBook = data[originalIndex] || book;
    queueBookDetailPrefetch_(currentBook, true);
    showPopup(currentBook, originalIndex, data, null, { liftSource: button });
  }

  function startShelfTap_(x, y) {
    suppressNextClick = false;
    tapStart = { x, y };
  }

  function clearShelfTap_() {
    tapStart = null;
  }

  function finishShelfTap_(event, x, y) {
    if (!tapStart) return false;
    const diffX = Math.abs(x - tapStart.x);
    const diffY = Math.abs(y - tapStart.y);
    tapStart = null;

    if (diffX > TAP_MOVE_LIMIT || diffY > TAP_MOVE_LIMIT) return false;

    suppressNextClick = true;
    window.setTimeout(function() {
      suppressNextClick = false;
    }, 420);
    openShelfBook_(event);
    return true;
  }

  const imgWrap = document.createElement('span');
  imgWrap.className = 'shelf-book-cover-wrap';

  const img = document.createElement('img');
  img.className = 'shelf-book-cover';
  img.alt = book && book.title ? book.title : '表紙';
  setupBookImageElement_(img, book, { track: false });

  imgWrap.appendChild(img);
  if (volumeLabel) {
    const label = document.createElement('span');
    label.className = 'shelf-book-volume';
    label.textContent = volumeLabel;
    label.setAttribute('aria-hidden', 'true');
    imgWrap.appendChild(label);
  }
  button.appendChild(imgWrap);

  const title = document.createElement('span');
  title.className = 'shelf-book-title';
  title.textContent = book && book.title ? book.title : '(タイトルなし)';
  button.appendChild(title);

  button.onclick = function(e) {
    if (suppressNextClick) {
      suppressNextClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    openShelfBook_(e);
  };

  button.addEventListener('pointerdown', function(e) {
    if (e.pointerType === 'mouse') return;
    startShelfTap_(e.clientX, e.clientY);
  }, { passive: true });

  button.addEventListener('pointerup', function(e) {
    if (e.pointerType === 'mouse' || !tapStart) return;
    finishShelfTap_(e, e.clientX, e.clientY);
  });

  button.addEventListener('pointercancel', function() {
    clearShelfTap_();
  });

  if (window.PointerEvent) {
    // A cache hit can put an author link under the finger before Chrome
    // dispatches its compatibility click. Cancel only the touch that opened
    // the popup, on the original target, so the next tap is still usable.
    button.addEventListener('touchend', function(e) {
      if (suppressNextClick && e.cancelable) e.preventDefault();
    }, { passive: false });
  } else {
    button.addEventListener('touchstart', function(e) {
      const touch = e.changedTouches && e.changedTouches[0];
      if (!touch) return;
      startShelfTap_(touch.clientX, touch.clientY);
    }, { passive: true });

    button.addEventListener('touchend', function(e) {
      const touch = e.changedTouches && e.changedTouches[0];
      if (!touch) return;
      finishShelfTap_(e, touch.clientX, touch.clientY);
    });

    button.addEventListener('touchcancel', clearShelfTap_);
  }

  button.onkeydown = function(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    openShelfBook_(e);
  };

  observeBookDetailPrefetch_(button, book);
  return button;
}

let disconnectShelfWindow_ = null;
let refreshShelfWindow_ = null;
let shelfWindowView_ = null;

function revealShelfBookForReturn_(book, popupData, callback) {
  const view = shelfWindowView_;
  if (!view || view.popupData !== popupData || !view.container.isConnected) return false;
  const index = view.findIndexById(book?.bookId) ?? popupData.indexOf(book);
  if (index < 0) return false;
  callback(view.revealBook(index, shelfFind_?.rememberStrip));
  return true;
}

function getShelfWindowRange_(length, scrollLeft, viewportWidth, step) {
  const overscan = 4;
  const start = Math.max(0, Math.min(length, Math.floor(scrollLeft / step) - overscan));
  const end = Math.min(length, Math.ceil((scrollLeft + viewportWidth) / step) + overscan);
  return { start, end };
}

function mountShelfWindow_(container, rows, popupData) {
  const probe = document.createElement('button');
  probe.type = 'button';
  probe.className = 'shelf-book shelf-window-probe';
  probe.tabIndex = -1;
  probe.setAttribute('aria-hidden', 'true');
  probe.innerHTML = '<span class="shelf-book-cover-wrap"></span><span class="shelf-book-title">本棚<br>タイトル</span>';
  rows[0].track.appendChild(probe);

  const rowByStrip = new Map(rows.map(row => [row.strip, row]));
  const indexesById = new Map();
  popupData.forEach((book, index) => {
    if (book.bookId && !indexesById.has(book.bookId)) indexesById.set(book.bookId, index);
  });
  const findIndexById = bookId => indexesById.get(bookId);
  const nav = container.querySelector('.shelf-jump-nav');
  let bookWidth = 0;
  let step = 0;
  let pendingFrame = 0;

  function measure_() {
    const rect = probe.getBoundingClientRect();
    const gap = Number.parseFloat(window.getComputedStyle(rows[0].strip).columnGap) || 0;
    bookWidth = Math.max(1, rect.width);
    step = bookWidth + gap;
    rows.forEach(row => {
      row.track.style.width = `${(row.length - 1) * step + bookWidth}px`;
      row.track.style.height = `${rect.height}px`;
      row.nodes.forEach((node, index) => { node.style.left = `${index * step}px`; });
    });
  }

  function ensureBook_(row, index) {
    const existing = row.nodes.get(index);
    if (existing) return existing;
    const popupIndex = row.offset + index;
    const node = createShelfBookElement_(popupData[popupIndex], popupIndex, popupData, index);
    node.dataset.shelfBookIndex = String(index);
    node.style.left = `${index * step}px`;
    const next = Array.from(row.track.children).find(child => Number(child.dataset.shelfBookIndex) > index);
    row.track.insertBefore(node, next || null);
    row.nodes.set(index, node);
    shelfFind_?.decorate(node, popupIndex);
    return node;
  }

  function revealBook_(popupIndex, beforeHorizontalMove) {
    if (!container.isConnected || document.body.classList.contains('modal-open') ||
        document.body.classList.contains('shelf-room-map-modal-open')) return null;
    const row = rows.find(item => item.offset <= popupIndex && popupIndex < item.offset + item.length);
    if (!row) return null;
    const index = popupIndex - row.offset;
    const strip = row.strip;
    const left = index * step;
    if (left < strip.scrollLeft - 1 || left + bookWidth > strip.scrollLeft + strip.clientWidth + 1) {
      beforeHorizontalMove?.(strip);
      const centered = left - (strip.clientWidth - bookWidth) / 2;
      const maxLeft = (row.length - 1) * step + bookWidth - strip.clientWidth;
      strip.scrollLeft = Math.max(0, Math.min(maxLeft, centered));
    }

    const viewport = window.visualViewport;
    const viewTop = viewport?.offsetTop || 0;
    let visibleTop = viewTop + 8;
    let visibleBottom = viewTop + (viewport?.height || window.innerHeight) - 8;
    const header = document.getElementById('searchContainer');
    [header, nav].forEach(bar => {
      if (!bar) return;
      const style = window.getComputedStyle(bar);
      if (style.position !== 'sticky' && style.position !== 'fixed') return;
      const rect = bar.getBoundingClientRect();
      if (rect.height) {
        // A sticky bar above the target will still take space after the jump.
        visibleTop = Math.max(visibleTop, (parseFloat(style.top) || 0) + rect.height + 8, rect.top <= viewTop ? rect.bottom + 8 : 0);
      }
    });
    for (const id of ['shelfFloatingActions', 'mobileAppDock']) {
      const controls = document.getElementById(id)?.getBoundingClientRect();
      if (controls?.height && controls.top > visibleTop) visibleBottom = Math.min(visibleBottom, controls.top - 8);
    }
    const rect = strip.getBoundingClientRect();
    const availableHeight = visibleBottom - visibleTop;
    // On short visual viewports, bring the upper part of the cover below the controls.
    const targetBottom = rect.top + Math.min(rect.bottom - rect.top, Math.max(48, availableHeight));
    if (rect.top < visibleTop - 1 || targetBottom > visibleBottom + 1) {
      const centeredTop = visibleTop + Math.max(0, (availableHeight - (rect.bottom - rect.top)) / 2);
      window.scrollTo({ top: window.scrollY + rect.top - centeredTop, behavior: 'instant' });
    }
    const groupId = strip.closest('.bookshelf-group')?.id;
    if (groupId) syncActiveShelfNavigation_(groupId);
    const book = ensureBook_(row, index);
    // A newly materialized hit must be visible immediately, even deep in a long row.
    book.style.animation = 'none';
    schedule_();
    return book;
  }

  function sync_() {
    pendingFrame = 0;
    if (!container.isConnected || document.body.classList.contains('modal-open')) return;

    const margin = 240;
    const ranges = rows.map(row => {
      const rect = row.strip.getBoundingClientRect();
      const near = rect.bottom > -margin && rect.top < window.innerHeight + margin;
      return near ? getShelfWindowRange_(row.length, row.strip.scrollLeft, row.strip.clientWidth, step) : { start: 0, end: 0 };
    });
    rows.forEach((row, rowIndex) => {
      const { start, end } = ranges[rowIndex];
      row.nodes.forEach((node, index) => {
        if ((index >= start && index < end) || node === document.activeElement || node === popupFocusReturn_) return;
        bookDetailPrefetchObserver?.unobserve(node);
        node.remove();
        row.nodes.delete(index);
      });
      for (let index = start; index < end; index += 1) ensureBook_(row, index);
    });
  }

  function schedule_() {
    if (!pendingFrame) pendingFrame = window.requestAnimationFrame(sync_);
  }

  function resize_() {
    measure_();
    schedule_();
  }

  function onKey_(event) {
    const strip = event.target.closest('.bookshelf-strip');
    const row = rowByStrip.get(strip);
    if (!row || event.altKey || event.ctrlKey || event.metaKey) return;
    const index = Number(event.target.dataset.shelfBookIndex);
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = row.length - 1;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || (event.key === 'Tab' && Number.isInteger(index))) {
      const direction = event.key === 'ArrowLeft' || event.shiftKey ? -1 : 1;
      next = Number.isInteger(index) ? index + direction : Math.floor(strip.scrollLeft / step);
    }
    if (!Number.isInteger(next) || next < 0 || next >= row.length) return;
    event.preventDefault();
    const left = next * step;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    if (left + bookWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = left + bookWidth - strip.clientWidth;
    ensureBook_(row, next).focus({ preventScroll: true });
    schedule_();
  }

  // The track keeps each row's dimensions and scroll extent even when its books are detached.
  measure_();
  shelfWindowView_ = { container, popupData, findIndexById, revealBook: revealBook_ };
  shelfFind_ = mountShelfFind_(container, rows, popupData, findIndexById, revealBook_);
  window.addEventListener('scroll', schedule_, { passive: true });
  window.addEventListener('resize', resize_);
  container.addEventListener('scroll', schedule_, { capture: true, passive: true });
  container.addEventListener('focusin', schedule_);
  container.addEventListener('keydown', onKey_);
  refreshShelfWindow_ = () => {
    if (pendingFrame) window.cancelAnimationFrame(pendingFrame);
    sync_();
  };
  restoreBookshelfScrollAfterRender_();
  schedule_();

  disconnectShelfWindow_ = () => {
    if (pendingFrame) window.cancelAnimationFrame(pendingFrame);
    window.removeEventListener('scroll', schedule_);
    window.removeEventListener('resize', resize_);
    container.removeEventListener('scroll', schedule_, true);
    container.removeEventListener('focusin', schedule_);
    container.removeEventListener('keydown', onKey_);
    shelfFind_.disconnect();
    shelfFind_ = null;
    shelfWindowView_ = null;
    refreshShelfWindow_ = null;
    disconnectShelfWindow_ = null;
  };
}

function restoreBookshelfScrollAfterRender_() {
  if (!bookshelfPendingRestoreScroll) return;
  bookshelfPendingRestoreScroll = false;
  if (typeof restoreBookshelfScroll_ === 'function') {
    restoreBookshelfScroll_();
  }
}

function renderShelfView_(data, result) {
  const initialPerfToken = pwaPerfStart_('render:shelf-initial', {
    count: Array.isArray(data) ? data.length : 0
  });
  resetBookDetailPrefetchObserver_();
  shelfRenderRunId += 1;

  const groups = groupBooksByShelf_(data);
  const shelfPopupData = flattenShelfBooksForPopup_(groups).map(item => item.book);

  const container = document.createElement('div');
  container.className = 'shelf-view shelf-window';

  if (groups.length) {
    container.appendChild(renderShelfJumpNav_(groups, data.length, isShelfImmersiveMode));
  }

  if (isShelfImmersiveMode) {
    currentShelfRoomMapGroups = groups;
  }

  const rows = [];
  let popupOffset = 0;

  container.appendChild(renderShelfViewOverview_(groups, data.length, isShelfImmersiveMode));

  groups.forEach((group, groupIndex) => {
    const groupSection = document.createElement('section');
    groupSection.className = 'bookshelf-group';
    if (group.key === '__unknown__') {
      groupSection.classList.add('is-unresolved');
    }
    groupSection.id = getShelfNavTargetId_(groupIndex);

    const groupTitle = document.createElement('h2');
    groupTitle.className = 'bookshelf-group-title';
    groupTitle.innerHTML = `
      <span class="bookshelf-group-label">${escapeHtml(group.label)}</span>
      <span class="bookshelf-group-count">${escapeHtml(String(group.count || getShelfGroupBookCount_(group)))}冊</span>
    `;
    groupSection.appendChild(groupTitle);

    group.sections.forEach(section => {
      const sectionWrap = document.createElement('div');
      sectionWrap.className = 'bookshelf-section';

      const sectionTitle = document.createElement('h3');
      sectionTitle.className = 'bookshelf-section-title';
      sectionTitle.textContent = section.label;
      sectionWrap.appendChild(sectionTitle);

      section.levels.forEach(level => {
        const levelWrap = document.createElement('div');
        levelWrap.className = 'bookshelf-level';

        const levelTitle = document.createElement('div');
        levelTitle.className = 'bookshelf-level-title';
        levelTitle.innerHTML = `
          <span class="bookshelf-level-label">${escapeHtml(level.label)}</span>
          <span class="bookshelf-level-count">${escapeHtml(String(level.books.length))}冊</span>
        `;
        levelWrap.appendChild(levelTitle);

        const strip = document.createElement('div');
        strip.className = 'bookshelf-strip';
        strip.tabIndex = 0;
        strip.setAttribute('role', 'group');
        strip.setAttribute('aria-label', `${group.label} ${section.label} ${level.label} ${level.books.length}冊`);
        const track = document.createElement('div');
        track.className = 'shelf-window-track';
        strip.appendChild(track);
        rows.push({ strip, track, groupKey: group.key, offset: popupOffset, length: level.books.length, nodes: new Map() });
        popupOffset += level.books.length;

        levelWrap.appendChild(strip);
        sectionWrap.appendChild(levelWrap);
      });

      groupSection.appendChild(sectionWrap);
    });

    container.appendChild(groupSection);
  });

  result.appendChild(container);
  if (rows.length) mountShelfWindow_(container, rows, shelfPopupData);
  pwaPerfEnd_(initialPerfToken, { count: data.length });

  return container;
}

// One small, public image per missing slot. Never feed a thumbnail to the
// full-cover resolver or let its fallback chain turn a miss into a full JPEG.
function seriesSpineThumbnailUrl_(book) {
  if (!window.ShumiLibraryPwa?.isPwaShell || !book || savedCoverSource_(book) ||
      isSensitiveBook_(book) || String(book.fallbackImageSource || '').trim() === 'Manual') return '';
  const isbn = normalizeBookImageIsbn_(book.isbn);
  if (!isBookImageRouteHintIsbn_(isbn)) return '';
  const candidates = buildBookImageCandidates_(book);
  const direct = candidates.find(c => c.detail === 'HanmotoDirect');
  if (!direct) return '';
  const alternate = candidates.find(c => c.label === 'Fallback' && c.detail === 'RakutenBooks');
  const match = alternate?.url.match(/^(https:\/\/thumbnail\.image\.rakuten\.co\.jp\/@0_mall\/book\/cabinet\/\d+\/([\dX]+)(?:_\d+)*\.jpg)(?:\?_ex=\d+x\d+)?$/);
  // Some older Japanese jackets use the eight digits between 9784 and the
  // check digit. Resize only the book's registered URL, never guess a path.
  if (match && (match[2] === isbn || (isbn.startsWith('9784') && match[2] === isbn.slice(4, 12)))) {
    return match[1] + '?_ex=120x120';
  }
  return 'https://img.hanmoto.com/bd/img/' + isbn + '_200.jpg';
}

const spineThumbnailQueue_ = new Map();
const activeSpineThumbnails_ = new Set();
let spineThumbnailObserver_ = null;

function canLoadSpineThumbnails_() {
  return !document.hidden &&
    !document.body.matches('.modal-open, .cover-fullscreen-open, .pwa-settings-open, .shelf-room-map-modal-open') &&
    window.navigator.onLine !== false && !window.navigator.connection?.saveData;
}

function cancelSpineThumbnails_(stage) {
  const work = spineThumbnailQueue_.get(stage);
  if (work) {
    window.clearTimeout(work.timer);
    spineThumbnailObserver_.unobserve(stage);
    spineThumbnailQueue_.delete(stage);
  }
  for (const request of activeSpineThumbnails_) {
    if (request.stage === stage) request.cancel();
  }
}

function resetSpineThumbnails_() {
  for (const stage of spineThumbnailQueue_.keys()) cancelSpineThumbnails_(stage);
  for (const request of activeSpineThumbnails_) request.cancel();
}

function loadSpineThumbnail_(stage, job) {
  const image = new window.Image();
  image.decoding = 'async';
  image.fetchPriority = 'low';
  image.referrerPolicy = 'no-referrer';
  const request = { stage, cancel: () => finish(false) };
  const timeout = window.setTimeout(request.cancel, 7000);
  activeSpineThumbnails_.add(request);
  function finish(ok) {
    if (!activeSpineThumbnails_.delete(request)) return;
    window.clearTimeout(timeout);
    image.onload = image.onerror = null;
    if (!ok) image.removeAttribute('src');
    try {
      if (ok && stage.isConnected && image.naturalWidth > 1 && image.naturalHeight > 1 &&
          !(image.naturalWidth === 50 && image.naturalHeight === 71)) job.paint(image);
    } finally {
      // Never start another request partway through discarding a result view.
      Promise.resolve().then(pumpSpineThumbnails_);
    }
  }
  image.onload = () => finish(true);
  image.onerror = request.cancel;
  image.src = job.url;
}

function pumpSpineThumbnails_() {
  if (!spineThumbnailQueue_.size || !canLoadSpineThumbnails_()) return;
  // Move a box to the back after each slot so neighbouring boxes make progress.
  while (activeSpineThumbnails_.size < 2) {
    const work = Array.from(spineThumbnailQueue_.values()).find(item => item.ready);
    if (!work) break;
    const { stage, jobs } = work;
    if (!stage.isConnected) {
      cancelSpineThumbnails_(stage);
      continue;
    }
    const job = jobs.shift();
    spineThumbnailQueue_.delete(stage);
    if (jobs.length) spineThumbnailQueue_.set(stage, work);
    else spineThumbnailObserver_.unobserve(stage);
    if (job.current()) loadSpineThumbnail_(stage, job);
  }
}

function queueSpineThumbnails_(stage, jobs) {
  if (!jobs.length || !window.Image || !window.IntersectionObserver) return;
  if (!spineThumbnailObserver_) {
    spineThumbnailObserver_ = new window.IntersectionObserver(entries => {
      for (const entry of entries) {
        const work = spineThumbnailQueue_.get(entry.target);
        if (!work) continue;
        window.clearTimeout(work.timer);
        work.ready = false;
        if (!entry.isIntersecting || entry.intersectionRatio < 0.35) continue;
        work.timer = window.setTimeout(() => {
          work.ready = true;
          pumpSpineThumbnails_();
        }, 400);
      }
    }, { threshold: 0.35 });
    document.addEventListener('visibilitychange', pumpSpineThumbnails_);
    window.addEventListener('online', pumpSpineThumbnails_);
    window.navigator.connection?.addEventListener?.('change', pumpSpineThumbnails_);
    // The normal volume picker wins whenever it opens over the results.
    new window.MutationObserver(pumpSpineThumbnails_).observe(document.body, {
      attributes: true, attributeFilter: ['class']
    });
  }
  spineThumbnailQueue_.set(stage, { stage, jobs, ready: false });
  spineThumbnailObserver_.observe(stage);
}

const queuedSeriesBoxSpines_ = new Set();
let seriesBoxSpineFramePending_ = false;

function scheduleSeriesBoxSpines_() {
  if (seriesBoxSpineFramePending_ || !queuedSeriesBoxSpines_.size) return;
  seriesBoxSpineFramePending_ = true;
  window.requestAnimationFrame(function() {
    seriesBoxSpineFramePending_ = false;
    // Cap canvas work even when many cached covers settle together.
    let budget = Math.min(2, queuedSeriesBoxSpines_.size);
    for (const paint of queuedSeriesBoxSpines_) {
      queuedSeriesBoxSpines_.delete(paint);
      if (paint()) queuedSeriesBoxSpines_.add(paint);
      if (--budget === 0) break;
    }
    scheduleSeriesBoxSpines_();
  });
}

// The search result may contain just one matching volume. Only a complete,
// current local set can tell us which book belongs in each slot. Never RPC here.
function seriesBoxMembers_(group, count) {
  if (!group || group.seriesCountRevision !== currentDatasetRevision ||
      savedCoverSource_(group.representativeBook)) return [];
  const books = group.seriesBooksRevision === currentDatasetRevision ? group.seriesBooks :
    group.books.length === count ? group.books :
      window.ShumiLibraryLocalIndex?.getCompleteSeriesBooks?.(group.key, currentDatasetRevision);
  if (books?.length !== count || !isCompleteSeriesBooks_(group.key, books, count)) return [];
  return sortSeriesBooksForDisplay_(books);
}

// Read the full-size cache directly. A miss may use only a separate thumbnail.
const seriesSpineReaders_ = new Map();
let seriesSpineObserver_ = null;
let activeSpineReads_ = 0;

function resetSeriesSpineReaders_() {
  seriesSpineObserver_?.disconnect();
  seriesSpineReaders_.clear();
  resetSpineThumbnails_();
}

function drainSeriesSpineReaders_() {
  for (const [stage, read] of seriesSpineReaders_) {
    if (activeSpineReads_ >= 2) break;
    if (!read.visible) continue;
    seriesSpineReaders_.delete(stage);
    seriesSpineObserver_?.unobserve(stage);
    if (!stage.isConnected) continue;
    activeSpineReads_++;
    read.run().catch(() => {}).finally(() => {
      activeSpineReads_--;
      drainSeriesSpineReaders_();
    });
  }
}

function queueSeriesSpineRead_(stage, run) {
  if (!window.IntersectionObserver) return;
  if (!seriesSpineObserver_) {
    seriesSpineObserver_ = new window.IntersectionObserver(entries => {
      for (const entry of entries) {
        const read = seriesSpineReaders_.get(entry.target);
        if (read) read.visible = entry.isIntersecting;
      }
      drainSeriesSpineReaders_();
    });
  }
  seriesSpineReaders_.set(stage, { run, visible: false });
  seriesSpineObserver_.observe(stage);
}

function cachedSpineUrl_(book) {
  if (!book || isSensitiveBook_(book) || savedCoverSource_(book)) return '';
  const first = getBookImageLoadPlan_(book).candidates[0];
  return first?.detail === 'HanmotoDirect' && first.url.endsWith('?shumi-cover=1') ? first.url : '';
}

async function readCachedSpine_(url, paint) {
  if (!window.createImageBitmap) return;
  const hit = await window.caches?.match(url, { cacheName: 'shumi-library-covers-v1' });
  const expires = Number(hit?.headers.get('X-Cover-Expires'));
  if (!(expires > Date.now()) || hit.headers.get('Content-Type') !== 'image/jpeg') return;
  const blob = await hit.blob();
  if (!blob.size || blob.size > 256 * 1024) return;
  const bitmap = await window.createImageBitmap(blob);
  try {
    if (expires > Date.now() && !(bitmap.width === 50 && bitmap.height === 71)) paint(bitmap);
  } finally {
    bitmap.close();
  }
}

// Keep at most 100 narrow, already displayed crops in this tab (about 0.8 MiB).
// A single detached canvas also works for cross-origin covers: no pixel reads,
// serialization, full-sized image references or extra persistent storage.
const SERIES_SPINE_WIDTH = 11;
const SERIES_SPINE_HEIGHT = 182;
const SERIES_SPINE_LIMIT = 100;
let recentSeriesSpines_ = null;

function seriesSpineIdentity_(book) {
  if (!book || savedCoverSource_(book) || isSensitiveBook_(book)) return '';
  const id = book.bookId || (Number.isInteger(book.rowIndex) ? 'row:' + book.rowIndex : '');
  return id ? JSON.stringify([book.seriesKeyAuto, id]) : '';
}

function rememberSeriesSpine_(book, url, source, x) {
  const id = seriesSpineIdentity_(book);
  if (!id) return;
  if (recentSeriesSpines_?.revision !== currentDatasetRevision) {
    const canvas = document.createElement('canvas');
    canvas.width = SERIES_SPINE_LIMIT * SERIES_SPINE_WIDTH;
    canvas.height = SERIES_SPINE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    recentSeriesSpines_ = { revision: currentDatasetRevision, canvas, ctx, slots: [], next: 0 };
  }
  const memory = recentSeriesSpines_;
  let index = memory.slots.findIndex(s => s.id === id);
  if (index < 0) index = memory.next++ % SERIES_SPINE_LIMIT;
  const offset = index * SERIES_SPINE_WIDTH;
  memory.ctx.clearRect(offset, 0, SERIES_SPINE_WIDTH, SERIES_SPINE_HEIGHT);
  memory.ctx.drawImage(source, x, 0, SERIES_SPINE_WIDTH, SERIES_SPINE_HEIGHT,
    offset, 0, SERIES_SPINE_WIDTH, SERIES_SPINE_HEIGHT);
  memory.slots[index] = { id, url, offset, expires: Date.now() + 10 * 60 * 1000 };
}

function restoreSeriesSpine_(book, ctx, x) {
  const memory = recentSeriesSpines_;
  if (!memory || memory.revision !== currentDatasetRevision) return false;
  const id = seriesSpineIdentity_(book);
  const entry = id && memory.slots.find(s => s.id === id);
  if (!entry || entry.expires <= Date.now() ||
      (getBookImageLoadPlan_(book).candidates[0]?.url !== entry.url &&
       seriesSpineThumbnailUrl_(book) !== entry.url)) return false;
  ctx.drawImage(memory.canvas, entry.offset, 0, SERIES_SPINE_WIDTH, SERIES_SPINE_HEIGHT,
    x, 0, SERIES_SPINE_WIDTH, SERIES_SPINE_HEIGHT);
  return true;
}

// Measure the actual typeface and available width. The complete title in the
// card remains the source of truth across rotation, filtering and re-layout.
function setSeriesFoilTitle_(foil, title) {
  foil.textContent = title;
  foil.className = title.length > 11 ? 'series-box-foil compact' : 'series-box-foil';
}

function fitSeriesBoxTitles_(stages) {
  const rows = [];
  for (const stage of stages) {
    if (!stage.isConnected) continue;
    const name = stage.nextElementSibling?.querySelector('.book-title');
    if (!name) continue;
    const foil = stage.querySelector('.series-box-foil');
    const title = name.textContent;
    // A colon inside a word or a time is part of the name. Only treat a
    // space-delimited separator as a subtitle break on the decorative foil.
    const parts = /^(.+?)\s+[:：]\s+(.+)$/u.exec(title);
    rows.push({ foil, name, title, parts });
    name.classList.remove('series-title-extended');
  }

  // Batch the layout reads for all boxes between formatting passes.
  const clipped = node => node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth;
  const wide = ({ foil }) => foil.scrollWidth > foil.clientWidth;
  function fit(items) {
    for (const { foil, title } of items) {
      foil.parentElement.classList.remove('two-lines');
      setSeriesFoilTitle_(foil, title);
    }
    const tight = items.filter(wide);
    for (const { foil } of tight) foil.classList.add('compact', 'tight');
    const stacked = tight.filter(wide);
    for (const { foil, parts } of stacked) {
      foil.parentElement.classList.add('two-lines');
      foil.classList.add('stacked');
      if (parts) foil.textContent = parts[1] + '\n' + parts[2];
    }
    return stacked;
  }

  const stacked = fit(rows);
  // If a dedicated subtitle line is too short, allow a natural break first.
  const reflow = stacked.filter(({ foil, parts }) => parts && clipped(foil));
  for (const { foil, title } of reflow) foil.textContent = title;
  const mainOnly = reflow.filter(({ foil }) => clipped(foil));
  if (mainOnly.length) fit(mainOnly.map(({ foil, parts }) => ({ foil, title: parts[1] })));

  const extended = rows.filter(({ name }) => clipped(name));
  for (const { name } of extended) name.classList.add('series-title-extended');
}

let seriesBoxTitleObserver_ = null;
function observeSeriesBoxTitle_(stage) {
  if (!window.ResizeObserver) {
    window.requestAnimationFrame(() => fitSeriesBoxTitles_([stage]));
    return;
  }
  if (!seriesBoxTitleObserver_) {
    seriesBoxTitleObserver_ = new window.ResizeObserver(entries => {
      fitSeriesBoxTitles_(entries.map(entry => entry.target));
    });
  }
  // The stage has a fixed height independent of the title underneath it.
  seriesBoxTitleObserver_.observe(stage);
}

// A cloth slipcase has a fixed front and a deeper opening for longer series.
// All three planes share the same edges, including on affine-only renderers.
function createSeriesBox_(img, title, ownedCount, group) {
  const colors = ['#263458', '#593854', '#55303a', '#144639', '#51412a', '#144663', '#833c27'];
  let hash = 0;
  for (const letter of title) hash = (Math.imul(hash, 31) + letter.codePointAt(0)) >>> 0;
  // Each volume adds the same projected width. Long sets show a sample of
  // spines while the card and the volume picker keep the full inventory.
  const maxSpines = 10;
  const spineWidth = SERIES_SPINE_WIDTH;
  const spines = Math.max(2, Math.min(maxSpines, Math.floor(ownedCount) || 2));
  const maxDepth = maxSpines * spineWidth;
  const depth = spines * spineWidth;
  const width = 202 + depth;
  const stage = document.createElement('span');
  stage.className = 'series-box-stage';
  stage.style.setProperty('--case-cloth', colors[hash % colors.length]);
  stage.style.setProperty('--case-ratio', String(width / 340));
  stage.style.setProperty('--case-fit', String(width / (202 + maxDepth)));
  stage.style.setProperty('--case-face', (202 / width * 100) + '%');
  // The lid spans 48 units vertically: 20 for the front tilt and up to 28 for depth.
  stage.style.setProperty('--case-rise', (28 / 48 * depth / maxDepth * 100) + '%');
  stage.style.setProperty('--case-skew', -Math.atan(28 / maxDepth) + 'rad');
  stage.style.setProperty('--case-stripe', (100 / spines) + '%');
  stage.innerHTML = `
    <span class="series-box">
      <span class="series-box-top" aria-hidden="true"></span>
      <span class="series-box-front">
        <span class="series-box-frame"></span>
        <span class="series-box-foil" aria-hidden="true"></span>
      </span>
      <span class="series-box-side" aria-hidden="true"><span class="series-box-spines"></span></span>
    </span>`;
  const frame = stage.querySelector('.series-box-frame');
  frame.appendChild(img);
  setSeriesFoilTitle_(stage.querySelector('.series-box-foil'), title);
  const side = stage.querySelector('.series-box-spines');
  let pendingPaint = null;
  let coverObserver = null;

  // Keep the foil and cloth for unavailable volumes. A missing jacket should
  // never be filled by repeating a neighbour's illustration.
  function drawBinding(ctx, slot) {
    const x = slot * spineWidth;
    const seed = (hash + slot * 37) % 101;
    const y = 40 + seed;
    const light = seed % 3 === 0;
    ctx.fillStyle = colors[hash % colors.length];
    ctx.fillRect(x, 0, spineWidth, SERIES_SPINE_HEIGHT);
    ctx.fillStyle = light ? '#ffe8bef2' : seed % 2 ? '#0003' : '#f6c79540';
    ctx.fillRect(x, 0, spineWidth, SERIES_SPINE_HEIGHT);
    ctx.fillStyle = light ? '#523723' : '#ffe4aa';
    for (const line of [9, 13, y - 15, y + 15, 166, 171]) ctx.fillRect(x + 1, line, 9, 1.5);
    ctx.fillRect(x + 5, y - 9, 1, 18);
    ctx.fillRect(x + 3, y - 2, 5, 4);
    ctx.fillRect(x + 2, y - 1, 7, 2);
  }

  function drawJacket(ctx, slot, jacket) {
    const w = jacket.naturalWidth || jacket.width;
    const h = jacket.naturalHeight || jacket.height;
    const slice = Math.min(w, h * spineWidth / SERIES_SPINE_HEIGHT);
    const x = (w - slice) * (0.32 + (slot * 0.137 + 0.18) % 0.36);
    ctx.drawImage(jacket, x, 0, slice, h, slot * spineWidth, 0, spineWidth, SERIES_SPINE_HEIGHT);
  }

  const fromPanel = new Map();
  let applyPanelCovers = null;
  if (group) {
    // The panel has already sorted the complete collection, including custom
    // order and 上/下. Do not request, eagerly load or retain whole jackets.
    group.onSpineCover = function(slot, book, image, candidate) {
      if (slot >= spines || !stage.isConnected || group.seriesCountRevision !== currentDatasetRevision ||
          (!applyPanelCovers && !pendingPaint && img.complete) ||
          !candidate || candidate.label === 'NO_IMAGE' || candidate.generated ||
          savedCoverSource_(book) || (isSensitiveBook_(book) && !isSensitiveCoverVisible_())) return;
      fromPanel.set(slot, { book, image, candidate });
      if (applyPanelCovers) {
        queuedSeriesBoxSpines_.add(applyPanelCovers);
        scheduleSeriesBoxSpines_();
      }
    };
  }

  function drawSpines(cover, isCurrent) {
    const canvas = document.createElement('canvas');
    canvas.width = depth;
    canvas.height = SERIES_SPINE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    const members = seriesBoxMembers_(group, ownedCount).slice(0, spines);
    const filled = new Set();
    for (let i = 0; i < spines; i++) {
      if (members[i] && isCurrentSeriesBook_(group.representativeBook, members[i])) {
        // A missing or masked front must not suppress eligible sibling volumes,
        // nor should a disk cache override the front's own visibility decision.
        if (cover) drawJacket(ctx, i, cover);
        else drawBinding(ctx, i);
        filled.add(i);
      } else if (restoreSeriesSpine_(members[i], ctx, i * spineWidth)) {
        filled.add(i);
      } else {
        drawBinding(ctx, i);
      }
    }
    side.appendChild(canvas);
    if (!group) return true;
    const valid = () => isCurrent() && side.firstElementChild === canvas &&
      group.seriesCountRevision === currentDatasetRevision && !savedCoverSource_(group.representativeBook);

    applyPanelCovers = function() {
      if (valid()) {
        for (const [slot, { book, image, candidate }] of fromPanel) {
          if (!image.complete || !image.naturalWidth || !image.naturalHeight ||
              (image.naturalWidth === 50 && image.naturalHeight === 71) ||
              image.getAttribute('src') !== candidate.url || savedCoverSource_(book) ||
              !buildBookImageCandidates_(book).some(c => c.label !== 'NO_IMAGE' && c.url === candidate.url)) continue;
          drawJacket(ctx, slot, image);
          filled.add(slot);
          rememberSeriesSpine_(book, candidate.url, canvas, slot * spineWidth);
        }
      }
      fromPanel.clear();
    };
    applyPanelCovers();
    if (members.length > filled.size) queueSeriesSpineRead_(stage, async function() {
      const jobs = [];
      for (const [slot, book] of members.entries()) {
        if (!valid()) return;
        if (filled.has(slot)) continue;
        const url = cachedSpineUrl_(book);
        if (url) await readCachedSpine_(url, bitmap => {
          if (!valid() || filled.has(slot) || cachedSpineUrl_(book) !== url) return;
          drawJacket(ctx, slot, bitmap);
          filled.add(slot);
        }).catch(() => {}); // A broken local entry may still have a thumbnail.
        if (!valid() || filled.has(slot)) continue;
        const thumbnail = seriesSpineThumbnailUrl_(book);
        if (!thumbnail) continue;
        const current = () => valid() && !filled.has(slot) && !fromPanel.has(slot) &&
          seriesSpineThumbnailUrl_(book) === thumbnail;
        jobs.push({
          url: thumbnail, current,
          paint(image) {
            if (!current()) return;
            drawJacket(ctx, slot, image);
            filled.add(slot);
            rememberSeriesSpine_(book, thumbnail, canvas, slot * spineWidth);
          }
        });
      }
      if (valid()) queueSpineThumbnails_(stage, jobs);
    });
    return true;
  }

  function discardSide() {
    queuedSeriesBoxSpines_.delete(pendingPaint);
    pendingPaint = null;
    queuedSeriesBoxSpines_.delete(applyPanelCovers);
    applyPanelCovers = null;
    seriesSpineReaders_.delete(stage);
    seriesSpineObserver_?.unobserve(stage);
    cancelSpineThumbnails_(stage);
    coverObserver?.disconnect();
    coverObserver = null;
    side.replaceChildren();
  }

  // Sample the existing cover after it has been eligible to paint on its own.
  function finishCover(cover, candidate) {
    discardSide();
    if (cover !== img || !candidate) {
      fromPanel.clear();
      return;
    }

    const hasJacket = candidate.label !== 'NO_IMAGE' && !candidate.generated &&
      cover.naturalWidth > 0 && cover.naturalHeight > 0 &&
      !(cover.naturalWidth === 50 && cover.naturalHeight === 71);
    const { src, srcset, currentSrc, onload } = cover;
    const isCurrent = () => stage.isConnected && frame.firstElementChild === cover &&
      cover.complete && (!hasJacket || (cover.naturalWidth > 0 && cover.naturalHeight > 0)) &&
      cover.src === src && cover.srcset === srcset && cover.currentSrc === currentSrc && cover.onload === onload;
    let decoded = !hasJacket || typeof cover.decode !== 'function';
    let coverHadFrame = false;
    let hiddenFrames = 0;

    function paint() {
      if (!isCurrent()) {
        fromPanel.clear();
        pendingPaint = null;
        return false;
      }
      if (!decoded) {
        cover.decode().then(function() {
          if (pendingPaint !== paint) return;
          decoded = true;
          queuedSeriesBoxSpines_.add(paint);
          scheduleSeriesBoxSpines_();
        }, function() {
          if (pendingPaint === paint) {
            fromPanel.clear();
            pendingPaint = null;
          }
        });
        return false;
      }

      // Cached images can load while the search entrance still hides the card.
      const card = stage.closest('.search-series-card');
      const result = stage.closest('#result');
      const concealed = (card && Number(window.getComputedStyle(card).opacity) === 0) ||
        (result && Number(window.getComputedStyle(result).opacity) === 0);
      // A view left mounted but hidden must not keep an animation loop alive.
      if (concealed && ++hiddenFrames > 90) {
        fromPanel.clear();
        pendingPaint = null;
        return false;
      }
      if (concealed || !coverHadFrame) {
        coverHadFrame = !concealed;
        return true;
      }

      pendingPaint = null;
      if (!drawSpines(hasJacket ? cover : null, isCurrent)) {
        fromPanel.clear();
        return false;
      }
      coverObserver = new window.MutationObserver(function() {
        if (isCurrent()) return;
        fromPanel.clear();
        discardSide();
      });
      coverObserver.observe(cover, { attributes: true, attributeFilter: ['src', 'srcset', 'class'] });
      coverObserver.observe(frame, { childList: true });
      return false;
    }

    pendingPaint = paint;
    queuedSeriesBoxSpines_.add(paint);
    scheduleSeriesBoxSpines_();
  }

  return { stage, finishCover };
}

let revealResultBookForReturn_ = null;

function resetResultRenderQueue_() {
  seriesBoxTitleObserver_?.disconnect();
  resetSeriesSpineReaders_();
  if (disconnectShelfWindow_) disconnectShelfWindow_();
  revealResultBookForReturn_ = null;
  resultRenderRunId += 1;
  if (resultRenderObserver && typeof resultRenderObserver.disconnect === 'function') {
    resultRenderObserver.disconnect();
  }
  resultRenderObserver = null;
}

function scheduleIncrementalResultRender_(result, data, viewMode, appendItems, renderPerfToken, restoration) {
  const runId = ++resultRenderRunId;
  const initialLimit = RESULT_RENDER_INITIAL_BOOK_LIMIT;
  const chunkSize = viewMode === 'list'
    ? RESULT_RENDER_LIST_CHUNK_SIZE
    : RESULT_RENDER_CARD_CHUNK_SIZE;
  let minimumRendered = restoration ? Math.min(data.length, restoration.minimumRendered) : 0;
  let onMinimumRendered = restoration && restoration.onMinimumRendered;
  let nextIndex = Math.min(initialLimit, data.length);
  let sentinel = null;
  let appendPending = false;

  appendItems(0, nextIndex);
  pwaPerfEnd_(renderPerfToken, {
    count: nextIndex,
    deferred: Math.max(0, data.length - nextIndex)
  });

  if (nextIndex < data.length) {
    sentinel = document.createElement('div');
    sentinel.className = 'result-render-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
    result.appendChild(sentinel);
  }

  function appendNextChunk_() {
    appendPending = false;
    if (runId !== resultRenderRunId) return;
    if (onMinimumRendered && !restoration.isCurrent()) {
      onMinimumRendered = null;
      observeNextChunk_();
      return;
    }

    const start = nextIndex;
    const limit = onMinimumRendered ? minimumRendered : data.length;
    const end = Math.min(start + chunkSize, limit);
    const chunkToken = pwaPerfStart_('render:' + viewMode + ':chunk', {
      count: end - start,
      searchId: renderPerfToken && renderPerfToken.meta && renderPerfToken.meta.searchId
    });
    appendItems(start, end);
    nextIndex = end;
    pwaPerfEnd_(chunkToken, { count: end - start });

    continueRendering_();
  }

  function continueRendering_() {
    if (onMinimumRendered) {
      if (restoration.isCurrent()) {
        if (nextIndex < minimumRendered) {
          scheduleAppend_();
          return;
        }
        onMinimumRendered();
      }
      onMinimumRendered = null;
    }

    if (nextIndex >= data.length) {
      if (resultRenderObserver && typeof resultRenderObserver.disconnect === 'function') {
        resultRenderObserver.disconnect();
      }
      resultRenderObserver = null;
      if (sentinel?.parentNode) sentinel.parentNode.removeChild(sentinel);
      return;
    }

    observeNextChunk_();
  }

  function scheduleAppend_() {
    if (appendPending) return;
    appendPending = true;
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(appendNextChunk_);
    } else {
      window.setTimeout(appendNextChunk_, 16);
    }
  }

  function observeNextChunk_() {
    if (runId !== resultRenderRunId) return;
    if (typeof window.IntersectionObserver !== 'function') {
      scheduleAppend_();
      return;
    }

    if (resultRenderObserver && typeof resultRenderObserver.disconnect === 'function') {
      resultRenderObserver.disconnect();
    }
    const observer = new window.IntersectionObserver(function(entries) {
      if (resultRenderObserver !== observer || runId !== resultRenderRunId || !entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      resultRenderObserver = null;
      scheduleAppend_();
    }, {
      rootMargin: '0px 0px 480px 0px'
    });
    resultRenderObserver = observer;
    observer.observe(sentinel);
  }

  continueRendering_();
  return function revealResultIndex_(index, onReady, isCurrent) {
    if (runId !== resultRenderRunId) return false;
    if (index < nextIndex) {
      onReady();
      return true;
    }
    restoration = { isCurrent };
    minimumRendered = index + 1;
    onMinimumRendered = onReady;
    scheduleAppend_();
    return true;
  };
}

function createResultBookReturn_(container, renderItems, data, presentation, revealIndex) {
  return function revealResultBook_(book, sourceData, callback, isCurrent) {
    if (sourceData !== data || !container.isConnected) return false;
    const identity = similarBookIdentity_(book);
    const match = candidate => similarBookIdentity_(candidate) === identity;
    const index = renderItems.findIndex(entry => !presentation ? match(entry)
      : entry.kind === 'series' ? entry.books.some(match) : match(entry.book));
    if (index < 0) return false;
    const entry = renderItems[index];
    const matchesCover = !presentation || entry.kind !== 'series' || match(entry.representativeBook);
    return revealIndex(index, function() {
      if (!isCurrent()) return;
      const item = container.querySelector(`[data-book-lift-index="${index}"]`);
      const cover = item?.querySelector('img');
      const rect = cover?.getBoundingClientRect();
      if (rect && (rect.top < 8 || rect.bottom > window.innerHeight - 12)) {
        item.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
      }
      callback(item, matchesCover);
    }, isCurrent);
  };
}

function isGroupableSearchResultBook_(book) {
  if (!book || typeof book !== 'object') return false;
  const key = String(book.seriesKeyAuto || '').trim();
  if (!key) return false;
  if (book.isExtraSeries) return false;
  return !/^__extra__/i.test(key);
}

function getSearchResultSeriesTitle_(group) {
  if (!group || !Array.isArray(group.books) || !group.books.length) return 'シリーズ';
  const representativeBook = group.representativeBook || group.books[0] || {};
  return String(representativeBook.seriesSearchTitle || representativeBook.title || 'シリーズ').trim();
}

function getSearchResultSeriesGenreMeta_(group) {
  const books = group && Array.isArray(group.books) ? group.books : [];
  const seen = new Set();
  const genreMeta = [];

  books.forEach(book => {
    const items = book && Array.isArray(book.genreMeta) ? book.genreMeta : [];
    items.forEach(item => {
      const category = String(item && item.category || '').trim();
      const name = String(item && item.name || '').trim();
      const key = `${category}\u0000${name}`;
      if (!category || !name || seen.has(key)) return;
      seen.add(key);
      genreMeta.push({ category, name });
    });
  });

  return genreMeta;
}

function buildSearchResultPresentation_(books) {
  const sourceBooks = Array.isArray(books) ? books : [];
  const entries = [];
  const groupByKey = new Map();

  sourceBooks.forEach((book, originalIndex) => {
    if (!isGroupableSearchResultBook_(book)) {
      entries.push({
        kind: 'book',
        book,
        originalIndex
      });
      return;
    }

    const key = String(book.seriesKeyAuto || '').trim();
    let group = groupByKey.get(key);
    if (!group) {
      group = {
        kind: 'series-candidate',
        key,
        seriesCountRevision: book.seriesCountRevision === undefined ? String(currentDatasetRevision || '') : book.seriesCountRevision,
        books: [],
        originalIndexes: [],
        representativeBook: book,
        originalIndex
      };
      groupByKey.set(key, group);
      entries.push(group);
    }

    group.books.push(book);
    group.originalIndexes.push(originalIndex);
  });

  let seriesGroupCount = 0;
  const presentationEntries = entries.map(entry => {
    if (entry.kind !== 'series-candidate') return entry;
    const ownedCount = entry.books.reduce((count, book) => Math.max(count, Number(book.seriesCount) || 0), entry.books.length);
    if (ownedCount < 2) {
      return {
        kind: 'book',
        book: entry.books[0],
        originalIndex: entry.originalIndexes[0]
      };
    }

    seriesGroupCount += 1;
    entry.kind = 'series';
    if (entry.books.some(book => typeof book.seriesOrder === 'number' && Number.isFinite(book.seriesOrder))) {
      entry.representativeBook = sortSeriesBooksForDisplay_(entry.books)[0] || entry.representativeBook;
    }
    entry.title = getSearchResultSeriesTitle_(entry);
    entry.matchCount = entry.books.length;
    entry.ownedCount = ownedCount;
    entry.genreMeta = getSearchResultSeriesGenreMeta_(entry);
    return entry;
  });

  return {
    entries: presentationEntries,
    seriesGroupCount,
    rawBookCount: sourceBooks.length,
    displayItemCount: presentationEntries.length
  };
}

function createSearchResultSeriesCard_(group, viewMode, displayIndex) {
  const representativeBook = group && group.representativeBook ? group.representativeBook : {};
  const title = getSearchResultSeriesTitle_(group);
  const matchCount = Array.isArray(group && group.books) ? group.books.length : 0;
  const ownedCount = group.ownedCount || matchCount;
  const isList = viewMode === 'list';
  const genreMeta = Array.isArray(group && group.genreMeta)
    ? group.genreMeta
    : getSearchResultSeriesGenreMeta_(group);
  const card = document.createElement('button');
  card.type = 'button';
  card.className = isList
    ? 'book-card list search-series-card'
    : 'book-card search-series-card';
  card.dataset.bookLiftIndex = displayIndex;
  card.setAttribute('aria-label', `${title}。シリーズの所蔵${ownedCount}冊${isList ? 'を見る' : 'の箱を開く'}。検索一致${matchCount}冊`);
  setBookRevealIndex_(card, displayIndex);
  card.onclick = function() {
    showSearchResultSeriesPanel_(group);
  };

  const img = document.createElement('img');
  img.className = isList ? 'list-thumb search-series-cover' : 'book-cover search-series-cover';
  img.alt = representativeBook.title || `${title}の代表表紙`;
  const box = isList ? null : createSeriesBox_(img, title, ownedCount, group);
  setupBookImageElement_(img, representativeBook, {
    onSettled: box?.finishCover,
    track: true,
    trackKey: getBookImageTrackKey_(representativeBook, group.originalIndex),
    loading: displayIndex < (isList ? 8 : 4) ? 'eager' : 'lazy',
    fetchPriority: displayIndex < (isList ? 8 : 4) ? 'high' : 'low'
  });

  const content = document.createElement('div');
  content.className = viewMode === 'list' ? 'search-series-list-content' : 'card-info search-series-info';
  content.innerHTML = `
    <div class="search-series-kicker">${uiIcon_('collection', 'ui-icon-inline')}<span>シリーズ</span></div>
    <div class="book-title">${escapeHtml(title)}</div>
    <div class="genre-chip-wrap search-series-genres">${buildGenreChips({ genreMeta }, { limit: 3, interactive: false })}</div>
    <div class="search-series-match-count">所蔵 ${ownedCount}冊・検索一致 ${matchCount}冊</div>
    <div class="book-open-cue${isList ? ' list-open-cue' : ''}" aria-hidden="true"><span>${isList ? 'シリーズ全体を見る' : '箱を開く'}</span>${uiIcon_('chevronDown', 'book-open-cue-icon')}</div>
  `;

  if (isList) {
    const row = document.createElement('div');
    row.className = 'list-row search-series-list-row';
    row.appendChild(img);
    row.appendChild(content);
    card.appendChild(row);
  } else {
    card.appendChild(box.stage);
    card.appendChild(content);
    observeSeriesBoxTitle_(box.stage);
  }

  return card;
}

function syncSearchResultPresentationStats_(stats) {
  currentSearchResultPresentationStats = stats || null;
  if (!searchStatusState || searchStatusState.mode !== 'result') return;
  searchStatusState.seriesGroupCount = stats ? Number(stats.seriesGroupCount || 0) : 0;
  renderSearchStatus_();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();
}

function showResult(data, searchPerf, restoration) {
  if (!searchPerf) pwaSearchPerf_('cancelSearch', 'view-change');
  (Array.isArray(data) ? data : []).forEach(book => {
    if (book && book.seriesCountRevision === undefined) book.seriesCountRevision = String(currentDatasetRevision || '');
  });
  hideSpinner();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();

  const result = document.getElementById('result');
  cancelBookLift_();
  result.innerHTML = '';
  resetResultRenderQueue_();
  syncSearchResultBookDetailPrefetch_(data, lastResultKind);

  if (lastResultKind !== 'search') {
    currentSearchResultPresentationStats = null;
  }

  if (!data || !Array.isArray(data) || data.length === 0) {
    syncSearchResultPresentationStats_(lastResultKind === 'search' ? {
      seriesGroupCount: 0,
      rawBookCount: 0,
      displayItemCount: 0
    } : null);
    shelfRenderRunId += 1;
    resetBookDetailPrefetchObserver_();
    renderEmptyResult_(result);
    resetImageLoadStats_([]);
    disconnectShelfScrollSpy_();
    unmountShelfRoomMapPortal_();
    // A previous search can leave the container transparent. Empty results also reveal.
    result.classList.remove('result-fade');
    result.classList.add('show');
    pwaSearchPerf_('renderSearch', searchPerf, result, 0);
    return;
  }

  updateViewToggleButtons_();

  const viewMode = getCurrentViewMode_();
  const shouldGroupSearchResults = lastResultKind === 'search' && viewMode !== 'shelf';
  const presentation = shouldGroupSearchResults
    ? buildSearchResultPresentation_(data)
    : null;
  const renderItems = presentation ? presentation.entries : data;
  syncSearchResultPresentationStats_(presentation);
  const renderPerfToken = pwaPerfStart_('render:' + viewMode, {
    searchId: searchPerf && searchPerf.id,
    count: renderItems.length,
    rawCount: data.length,
    seriesGroups: presentation ? presentation.seriesGroupCount : 0
  });
  syncShelfViewUiState_(viewMode);
  if (viewMode !== 'shelf') {
    shelfRenderRunId += 1;
    resetBookDetailPrefetchObserver_();
  }

  // 本棚ビューは小型表紙を大量に並べるため、画像取得率デバッグ集計には含めない。
  // カード/リストの既存集計だけを維持する。
  const trackedImageBooks = presentation
    ? renderItems.map(entry => entry.kind === 'series' ? entry.representativeBook : entry.book)
    : data;
  resetImageLoadStats_(viewMode === 'shelf' ? [] : trackedImageBooks);

  if (viewMode === 'shelf') {
    const shelfView = renderShelfView_(data, result);
    window.requestAnimationFrame(function() {
      bindShelfScrollSpy_(shelfView);
    });
    if (isShelfImmersiveMode) {
      // The regular search status is hidden in the full bookshelf. Reuse
      // the existing label so confirmation never inserts or removes a row.
      const source = savedSearchSources_.get(data);
      if (source) {
        const label = shelfView.querySelector('.shelf-jump-nav-label, .shelf-view-overview summary span');
        if (label) {
          const original = label.textContent;
          label.setAttribute('role', 'status');
          label.textContent = savedSearchCount_(data);
          source.checked.then(() => {
            if (!label.classList.contains('shelf-destination-missing')) label.textContent = savedSearchCount_(data) || original;
          });
        }
      }
      mountShelfRoomMapPortal_(currentShelfRoomMapGroups);
    } else {
      unmountShelfRoomMapPortal_();
    }
  } else if (viewMode === 'card') {
    unmountShelfRoomMapPortal_();
    const container = document.createElement('div');
    container.className = 'card-view';
    result.appendChild(container);

    const revealIndex = scheduleIncrementalResultRender_(result, renderItems, viewMode, function(start, end) {
      const fragment = document.createDocumentFragment();
      for (let idx = start; idx < end; idx += 1) {
      const entry = renderItems[idx];
      if (entry && entry.kind === 'series') {
        fragment.appendChild(createSearchResultSeriesCard_(entry, viewMode, idx));
        continue;
      }
      const book = presentation ? entry.book : entry;
      const originalIndex = presentation ? entry.originalIndex : idx;
      const card = document.createElement('div');
      card.className = 'book-card';
      card.dataset.bookLiftIndex = idx;
      setBookRevealIndex_(card, idx);
      setupBookOpenSurface_(card, book, originalIndex, data);

      const img = document.createElement('img');
      img.className = 'book-cover';
      img.alt = book.title || '表紙';
      img.style.cursor = 'zoom-in';
      img.onclick = function(e) {
        e.stopPropagation();
        showPopup(book, originalIndex, data, null, { liftSource: img });
      };

      setupBookImageElement_(img, book, {
        track: true,
        trackKey: getBookImageTrackKey_(book, originalIndex),
        loading: idx < 4 ? 'eager' : 'lazy',
        fetchPriority: idx < 4 ? 'high' : 'low'
      });

      card.appendChild(img);

      const info = document.createElement('div');
      info.className = 'card-info';
      info.innerHTML = `
        <div class="book-title">${escapeHtml(book.title || '(タイトルなし)')}</div>
        ${buildBookAuthorLineHtml_(book)}
        <div class="genre-chip-wrap card-chip-wrap">${buildGenreChips(book, { limit: 4, interactive: false })}</div>
        ${buildBookMetaPillsHtml_(book, { mode: 'card' })}
        ${buildBookMemoHtml_(book)}
        <div class="book-open-cue" aria-hidden="true"><span>詳細</span>${uiIcon_('chevronDown', 'book-open-cue-icon')}</div>
      `;

      appendSummaryAccordion_(info.querySelector('.genre-chip-wrap'), book);
      setupBookKeyboardOpenSurface_(info.querySelector('.book-title'), book, originalIndex, data);

      card.appendChild(info);
      fragment.appendChild(card);
      }
      container.appendChild(fragment);
    }, renderPerfToken, restoration);
    revealResultBookForReturn_ = createResultBookReturn_(container, renderItems, data, presentation, revealIndex);
  } else {
    unmountShelfRoomMapPortal_();
    const container = document.createElement('div');
    container.className = 'list-view';
    result.appendChild(container);

    const revealIndex = scheduleIncrementalResultRender_(result, renderItems, viewMode, function(start, end) {
      const fragment = document.createDocumentFragment();
      for (let idx = start; idx < end; idx += 1) {
      const entry = renderItems[idx];
      if (entry && entry.kind === 'series') {
        fragment.appendChild(createSearchResultSeriesCard_(entry, viewMode, idx));
        continue;
      }
      const book = presentation ? entry.book : entry;
      const originalIndex = presentation ? entry.originalIndex : idx;
      const card = document.createElement('div');
      card.className = 'book-card list';
      card.dataset.bookLiftIndex = idx;
      setBookRevealIndex_(card, idx);

      const thumb = document.createElement('img');
      thumb.alt = '表紙';
      thumb.className = 'list-thumb';
      thumb.style.cursor = 'zoom-in';
      thumb.onclick = function(e) {
        e.stopPropagation();
        showPopup(book, originalIndex, data, null, { liftSource: thumb });
      };

      setupBookImageElement_(thumb, book, {
        track: true,
        trackKey: getBookImageTrackKey_(book, originalIndex),
        loading: idx < 8 ? 'eager' : 'lazy',
        fetchPriority: idx < 8 ? 'high' : 'low'
      });

      const row = document.createElement('div');
      row.className = 'list-row';
      setupBookOpenSurface_(row, book, originalIndex, data);

      const titleRow = document.createElement('div');
      titleRow.className = 'list-title-row';

      const titleBlock = document.createElement('div');
      titleBlock.className = 'list-title-block';
      titleBlock.innerHTML = `
        <div class="book-title">${escapeHtml(book.title || '(タイトルなし)')}</div>
        ${buildListBookMetaHtml_(book)}
        <div class="genre-chip-wrap compact">${buildGenreChips(book, { interactive: false })}</div>
        ${buildBookMetaPillsHtml_(book, { compact: true })}
        <div class="book-open-cue list-open-cue" aria-hidden="true"><span>詳細</span>${uiIcon_('chevronDown', 'book-open-cue-icon')}</div>
      `;

      appendSummaryAccordion_(titleBlock.querySelector('.genre-chip-wrap'), book);
      setupBookKeyboardOpenSurface_(titleBlock.querySelector('.book-title'), book, originalIndex, data);

      titleRow.appendChild(titleBlock);
      if (hasDisplayValue_(book && book.author)) {
        const authorDiv = document.createElement('div');
        authorDiv.className = 'list-title-author';
        authorDiv.textContent = String(book.author).trim();
        titleRow.appendChild(authorDiv);
      }

      row.appendChild(thumb);
      row.appendChild(titleRow);

      const detailId = `book-details-${shelfRenderRunId}-${idx}`;
      const btn = document.createElement('button');
      btn.className = 'accordion-toggle';
      btn.setAttribute('aria-expanded', 'false');
      btn.setAttribute('aria-controls', detailId);
      btn.setAttribute('aria-label', '補足情報を開く');
      btn.title = '補足情報を開く';
      btn.innerHTML = `<span class="accordion-label">補足</span>${uiIcon_('chevronDown', 'arrow')}`;
      row.appendChild(btn);

      card.appendChild(row);

      const details = document.createElement('div');
      details.id = detailId;
      details.className = 'book-details';
      details.style.display = 'none';
      details.innerHTML = `
        ${buildBookDetailsHtml_(book)}
      `;

      card.appendChild(details);

      btn.onclick = function(e) {
        e.stopPropagation();

        const expanded = card.classList.toggle('open');
        btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        btn.setAttribute('aria-label', expanded ? '補足情報を閉じる' : '補足情報を開く');
        btn.title = expanded ? '補足情報を閉じる' : '補足情報を開く';
        details.style.display = expanded ? 'block' : 'none';
      };

      fragment.appendChild(card);
      }
      container.appendChild(fragment);
    }, renderPerfToken, restoration);
    revealResultBookForReturn_ = createResultBookReturn_(container, renderItems, data, presentation, revealIndex);
  }

  if (viewMode === 'shelf') {
    pwaPerfEnd_(renderPerfToken, { count: data.length });
  }
  if (lastResultKind === 'search') {
    result.classList.remove('result-fade');
    result.classList.add('show');
  } else {
    result.classList.remove('show');
    result.classList.add('result-fade');
    const revealRunId = resultRenderRunId;
    setTimeout(() => {
      if (revealRunId !== resultRenderRunId) return;
      result.classList.add('show');
    }, 40);
  }
  pwaSearchPerf_('renderSearch', searchPerf, result, data.length);
}

function formatSeriesStatusVolumeList_(volumes) {
  return (Array.isArray(volumes) ? volumes : [])
    .map(volume => `${Number(volume)}巻`)
    .join('・');
}

function formatSeriesStatusDuplicateList_(duplicates) {
  return (Array.isArray(duplicates) ? duplicates : [])
    .map(item => `${Number(item.volume)}巻（${Number(item.count || 0)}冊）`)
    .join('・');
}

function getNextSeriesStatusFilter_(currentFilter, selectedFilter) {
  const current = String(currentFilter || '');
  const selected = String(selectedFilter || '');
  if (selected !== 'missing' && selected !== 'duplicate') return '';
  return current === selected ? '' : selected;
}

function filterSeriesStatusIssues_(issues, filter) {
  const source = Array.isArray(issues) ? issues : [];
  if (filter === 'missing') {
    return source.filter(issue => Array.isArray(issue && issue.missingVolumes) && issue.missingVolumes.length > 0);
  }
  if (filter === 'duplicate') {
    return source.filter(issue => Array.isArray(issue && issue.duplicateVolumes) && issue.duplicateVolumes.length > 0);
  }
  return source.slice();
}

function createSeriesStatusIssueCard_(issue) {
  const missingVolumes = Array.isArray(issue && issue.missingVolumes) ? issue.missingVolumes : [];
  const duplicateVolumes = Array.isArray(issue && issue.duplicateVolumes) ? issue.duplicateVolumes : [];
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'series-status-card';
  card.setAttribute('aria-label', `${issue.title || 'シリーズ'}の所蔵巻を確認`);
  card.onclick = function() {
    if (issue && issue.sourceBook) openSeriesPanel(issue.sourceBook);
  };

  const flags = [];
  if (missingVolumes.length) {
    flags.push(`
      <div class="series-status-issue-row is-missing">
        <span class="series-status-issue-label">途中で抜けている巻</span>
        <strong>${escapeHtml(formatSeriesStatusVolumeList_(missingVolumes))}</strong>
      </div>
    `);
  }
  if (duplicateVolumes.length) {
    flags.push(`
      <div class="series-status-issue-row is-duplicate">
        <span class="series-status-issue-label">重複の可能性</span>
        <strong>${escapeHtml(formatSeriesStatusDuplicateList_(duplicateVolumes))}</strong>
      </div>
    `);
  }

  card.innerHTML = `
    <span class="series-status-card-main">
      <span class="series-status-card-title">${escapeHtml(issue.title || 'シリーズ')}</span>
      <span class="series-status-card-meta">所蔵 ${Number(issue.ownedBookCount || 0)}冊・最大 ${Number(issue.ownedMaxVolume || 0)}巻</span>
      <span class="series-status-card-issues">${flags.join('')}</span>
    </span>
    <span class="series-status-card-action">
      <span>シリーズを見る</span>
      ${uiIcon_('chevronDown', 'series-status-card-chevron')}
    </span>
  `;
  return card;
}

function renderSeriesStatusIssueList_(list, issues, filter) {
  if (!list) return 0;

  const filteredIssues = filterSeriesStatusIssues_(issues, filter);
  list.innerHTML = '';
  list.setAttribute(
    'aria-label',
    filter === 'missing'
      ? '途中で抜けのあるシリーズ'
      : filter === 'duplicate'
        ? '重複候補のあるシリーズ'
        : '確認が必要なシリーズ'
  );

  if (!filteredIssues.length) {
    const empty = document.createElement('div');
    empty.className = 'series-status-empty';
    empty.innerHTML = filter
      ? `
        ${uiIcon_('collection', 'series-status-empty-icon')}
        <strong>この条件に当てはまるシリーズはありません</strong>
        <span>もう一度同じ項目を押すと、すべての確認候補に戻ります。</span>
      `
      : `
        ${uiIcon_('collection', 'series-status-empty-icon')}
        <strong>途中の抜けや重複候補は見つかりませんでした</strong>
        <span>現在の所蔵データでは、確認が必要なシリーズはありません。</span>
      `;
    list.appendChild(empty);
    return 0;
  }

  filteredIssues.forEach(issue => {
    list.appendChild(createSeriesStatusIssueCard_(issue));
  });
  return filteredIssues.length;
}

function renderSeriesInventoryStatus_(payload) {
  hideSpinner();
  const data = payload && typeof payload === 'object' ? payload : {};
  const issues = Array.isArray(data.issues) ? data.issues : [];
  const result = document.getElementById('result');
  if (!result) return;

  resetResultRenderQueue_();
  resetBookDetailPrefetchObserver_();
  syncSearchResultBookDetailPrefetch_([], 'none');
  syncShelfViewUiState_('card');
  unmountShelfRoomMapPortal_();
  hideSearchStatus_();

  result.innerHTML = '';
  result.classList.remove('show');
  result.classList.add('result-fade');

  const section = document.createElement('section');
  section.className = 'series-status-view';
  section.setAttribute('aria-labelledby', 'seriesStatusTitle');
  section.innerHTML = `
    <header class="series-status-header">
      <div>
        <p class="series-status-kicker">シリーズ確認</p>
        <h2 id="seriesStatusTitle">シリーズ所蔵状況</h2>
        <p class="series-status-lead">所蔵巻の抜けや重複の可能性を確認します</p>
      </div>
      <button type="button" class="series-status-back-btn" data-action="top">
        ${uiIcon_('back', 'series-status-back-icon')}
        <span>トップに戻る</span>
      </button>
    </header>
    <div class="series-status-summary" aria-label="確認結果">
      <div class="series-status-stat">
        <span>確認したシリーズ</span>
        <strong>${Number(data.checkedSeriesCount || 0)}</strong>
      </div>
      <button type="button" class="series-status-stat series-status-filter is-missing" data-series-filter="missing" aria-pressed="false">
        <span>途中で抜け <small class="series-status-filter-hint">絞り込み</small></span>
        <strong>${Number(data.missingSeriesCount || 0)}</strong>
      </button>
      <button type="button" class="series-status-stat series-status-filter is-duplicate" data-series-filter="duplicate" aria-pressed="false">
        <span>重複候補 <small class="series-status-filter-hint">絞り込み</small></span>
        <strong>${Number(data.duplicateSeriesCount || 0)}</strong>
      </button>
    </div>
    <p class="series-status-filter-state" aria-live="polite">すべての確認候補 ${issues.length}シリーズを表示中</p>
    <p class="series-status-rule-note">
      1巻から所蔵最大巻までの途中だけを確認しています。未購入の続刊や未発売巻は判定しません。
    </p>
  `;
  showSavedBrowseNote_(section.querySelector('.series-status-header > div'), payload);
  const backButton = section.querySelector('.series-status-back-btn');
  if (backButton) {
    backButton.onclick = function() {
      returnToTopPage_();
    };
  }

  const list = document.createElement('div');
  list.className = 'series-status-list';
  renderSeriesStatusIssueList_(list, issues, '');
  section.appendChild(list);

  let activeFilter = '';
  const filterState = section.querySelector('.series-status-filter-state');
  const filterButtons = Array.from(section.querySelectorAll('[data-series-filter]'));
  filterButtons.forEach(button => {
    button.onclick = function() {
      const selectedFilter = String(button.getAttribute('data-series-filter') || '');
      activeFilter = getNextSeriesStatusFilter_(activeFilter, selectedFilter);
      const visibleCount = renderSeriesStatusIssueList_(list, issues, activeFilter);

      filterButtons.forEach(item => {
        const isActive = String(item.getAttribute('data-series-filter') || '') === activeFilter;
        item.classList.toggle('is-active', isActive);
        item.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        const hint = item.querySelector('.series-status-filter-hint');
        if (hint) hint.textContent = isActive ? '表示中' : '絞り込み';
      });

      if (filterState) {
        const label = activeFilter === 'missing'
          ? '途中で抜け'
          : activeFilter === 'duplicate'
            ? '重複候補'
            : 'すべての確認候補';
        filterState.textContent = `${label} ${visibleCount}シリーズを表示中`;
      }
    };
  });

  result.appendChild(section);
  const requestGeneration = resultRequestGeneration;
  window.requestAnimationFrame(function() {
    if (!isCurrentResultRequest_(requestGeneration)) return;
    result.classList.add('show');
    window.scrollTo({ top: 0, behavior: 'auto' });
  });
}

function showSeriesInventoryStatus() {
  const requestGeneration = beginResultRequest_();
  hideAllSuggest();
  clearSearchFormValuesForBrowse_();
  closeAdvancedSearchPanel_();

  const container = document.getElementById('searchContainer');
  if (container) {
    container.classList.remove('centered');
    container.classList.add('shrink');
  }

  const viewToggle = document.getElementById('viewToggle');
  if (viewToggle) viewToggle.style.display = 'none';

  isShelfImmersiveMode = false;
  lastResult = null;
  lastResultKind = 'series-status';
  currentSearchResultPresentationStats = null;
  syncShelfViewUiState_('card');
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();

  showSpinner('シリーズの巻数を確かめています', { kind: 'refine' });
  afterBrowseIndexLoad_(requestGeneration, function() {
    const local = readBrowseSnapshot_('inventory');
    if (local) return renderSeriesInventoryStatus_(local);
    google.script.run
      .withSuccessHandler(function(payload) {
        if (!isCurrentResultRequest_(requestGeneration)) return;
        renderSeriesInventoryStatus_(payload);
      })
      .withFailureHandler(function(err) {
        if (!isCurrentResultRequest_(requestGeneration)) return;
        console.error('getSeriesInventoryStatus failed:', err);
        hideSpinner();
        alert('シリーズ所蔵状況を確認できませんでした。時間をおいて再度お試しください。');
      })
      .getSeriesInventoryStatus();
  });
}