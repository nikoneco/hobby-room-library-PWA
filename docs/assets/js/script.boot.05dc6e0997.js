const STATIC_ACTION_HANDLERS = {
  'search': search,
  'focus-search': focusSearchEntry_,
  'random': showRandomBooks,
  'bookshelf': showAllBookshelf,
  'series-status': showSeriesInventoryStatus,
  'top': returnToTopPage_,
  'toggle-advanced': function() {
    if (mobileSearchHeaderMedia_?.matches) {
      document.getElementById('searchContainer')?.classList.remove('compact');
      compactLocked = false;
    }
    toggleAdvancedSearch();
  },
  'clear-conditions': clearSearchConditions,
  'reset-search': resetSearch
};

window.addEventListener('DOMContentLoaded', function() {
  fetchInitialSearchData();
  bindSensitiveToggle_();
  bindStaticActionHandlers_();
  bindMobileAppDockInputState_();
  bindMobileResultHeader_();
  bindBookshelfScrollMemory_();

  bindSearchInputControls_();

  const keywordInput = document.getElementById('keyword');
  keywordInput.addEventListener('input', function() {
    showSuggestList('keyword', 'keyword-suggest', 'keyword');
  });
  keywordInput.addEventListener('blur', function() {
    hideSuggestBox('keyword-suggest');
  });
  addSuggestKeyHandler('keyword', 'keyword-suggest', 'keyword');

    const detailTitleInput = document.getElementById('detailTitle');
  if (detailTitleInput) {
    detailTitleInput.addEventListener('input', function() {
      showSuggestList('detailTitle', 'detailTitle-suggest', 'detailTitle');
    });
    detailTitleInput.addEventListener('blur', function() {
      hideSuggestBox('detailTitle-suggest');
    });
    addSuggestKeyHandler('detailTitle', 'detailTitle-suggest', 'detailTitle');
  }

  const previewSyncTargets = [
    'keyword',
    'detailTitle',
    'detailYomi',
    'detailAuthor',
    'detailPublisher',
    'detailMedia',
    'detailStory',
    'detailTheme',
    'detailMood',
    'detailStatus',
    'detailReleasedFromYear',
    'detailReleasedFromMonth',
    'detailReleasedToYear',
    'detailReleasedToMonth'
  ];

  previewSyncTargets.forEach(id => {
    const input = document.getElementById(id);
    if (!input) return;

    const eventName = input.tagName === 'SELECT' ? 'change' : 'input';
    input.addEventListener(eventName, function() {
      syncSearchStatusPreviewFromForm_();
    });

    if (eventName !== 'change') {
      input.addEventListener('change', function() {
        syncSearchStatusPreviewFromForm_();
      });
    }
  });

  const detailReleasedFromYear = document.getElementById('detailReleasedFromYear');
  const detailReleasedFromMonth = document.getElementById('detailReleasedFromMonth');
  const detailReleasedToYear = document.getElementById('detailReleasedToYear');

  if (detailReleasedFromYear) {
    detailReleasedFromYear.addEventListener('change', function() {
      syncReleasedRangeOptions_();
      syncSearchStatusPreviewFromForm_();
    });
  }

  if (detailReleasedFromMonth) {
    detailReleasedFromMonth.addEventListener('change', function() {
      syncReleasedRangeOptions_();
      syncSearchStatusPreviewFromForm_();
    });
  }

  if (detailReleasedToYear) {
    detailReleasedToYear.addEventListener('change', function() {
      syncReleasedRangeOptions_();
      syncSearchStatusPreviewFromForm_();
    });
  }

  syncSearchStatusPreviewFromForm_();

  bindSearchSubmitHandlers_();

  const tileBtn = document.getElementById('tileViewBtn');
  const listBtn = document.getElementById('listViewBtn');
  const shelfBtn = document.getElementById('shelfViewBtn');

  if (tileBtn) {
    tileBtn.addEventListener('click', function() {
      setViewMode_('card');
    });
  }
  if (listBtn) {
    listBtn.addEventListener('click', function() {
      setViewMode_('list');
    });
  }
  if (shelfBtn) {
    shelfBtn.addEventListener('click', function() {
      setViewMode_('shelf');
    });
  }
  document.querySelectorAll('[data-view-mode]').forEach(btn => {
    btn.addEventListener('click', function(event) {
      event.preventDefault();
      event.stopPropagation();
      setViewMode_(btn.dataset.viewMode || 'card');
    });
  });
  currentViewMode = loadPreferredResultViewMode_();
  isCardView = currentViewMode === 'card';
  updateViewToggleButtons_();
  syncMobileAppDockState_();
  runLaunchActionFromUrl_();

  document.querySelector('.top-room-btn')?.addEventListener('click', function() {
    showAllBookshelf('', this);
  });

  document.addEventListener('click', function(event) {
    const topShelfBtn = event.target && event.target.closest
      ? event.target.closest('.top-shelf-btn')
      : null;
    if (!topShelfBtn) return;

    event.preventDefault();
    event.stopPropagation();
    showAllBookshelf();
  });

  const searchStatusChips = document.getElementById('searchStatusChips');
  if (searchStatusChips) {
    searchStatusChips.addEventListener('click', function(event) {
      const rerollBtn = event.target.closest('.search-status-reroll');
      if (rerollBtn) {
        event.preventDefault();
        event.stopPropagation();
        showRandomBooks();
        return;
      }

      const removeBtn = event.target.closest('.search-status-chip-remove');
      if (!removeBtn) return;

      event.preventDefault();
      event.stopPropagation();

      const key = removeBtn.dataset.key || '';
      if (!key || key === 'random') return;

      removeSearchCondition_(key);
    });
  }

  const quickBrowseChips = document.getElementById('quickBrowseChips');
  if (quickBrowseChips) {
    quickBrowseChips.addEventListener('click', function(event) {
      const chip = event.target.closest('.quick-browse-chip');
      if (!chip) return;

      event.preventDefault();
      event.stopPropagation();
      applyQuickBrowseCondition_(chip.dataset.field || '', chip.dataset.value || '');
    });
  }

  const quickBrowseRefresh = document.getElementById('quickBrowseRefresh');
  if (quickBrowseRefresh) {
    quickBrowseRefresh.addEventListener('click', function(event) {
      event.preventDefault();
      event.stopPropagation();
      if (typeof shuffleQuickBrowseRail_ === 'function') {
        shuffleQuickBrowseRail_();
      }
    });
  }

  document.addEventListener('click', function(event) {
    const metadataSearch = event.target.closest('.popup-book-lead-search[data-detail-search-field]');
    if (metadataSearch) {
      event.preventDefault();
      event.stopPropagation();
      applyBookMetadataSearch_(
        metadataSearch.dataset.detailSearchField || '',
        metadataSearch.dataset.detailSearchValue || ''
      );
      return;
    }

    const chip = event.target.closest('.genre-chip[data-genre-field]');
    if (!chip) return;

    event.preventDefault();
    event.stopPropagation();
    applyGenreChipSearch_(chip.dataset.genreField || '', chip.dataset.genreValue || '');
  });



});


function focusSearchEntry_() {
  if (isShelfImmersiveMode) resetSearch();
  hideAllSuggest();

  const container = document.getElementById('searchContainer');
  const keywordInput = document.getElementById('keyword');

  if (container) {
    container.classList.remove('compact');
    compactLocked = false;
  }

  window.scrollTo({ top: 0, behavior: 'smooth' });

  window.setTimeout(function() {
    if (!keywordInput) return;
    try {
      keywordInput.focus({ preventScroll: true });
    } catch (e) {
      keywordInput.focus();
    }
  }, 180);

  syncMobileAppDockState_();
}

function returnToTopPage_() {
  hideAllSuggest();
  resetSearch();
}

function getMobileAppDockActiveAction_() {
  if (lastResultKind === 'none' && !Array.isArray(lastResult)) return 'top';
  if (searchStatusState && searchStatusState.mode === 'random') return 'random';
  if (currentViewMode === 'shelf') return '';
  return 'focus-search';
}

function getMobileDockViewLabel_(mode) {
  switch (mode) {
    case 'list':
      return 'リスト表示';
    case 'shelf':
      return '棚表示';
    case 'card':
    default:
      return 'タイル表示';
  }
}

function getMobileDockStatusText_(hasResults) {
  if (!hasResults) return '検索前';

  const count = Array.isArray(lastResult) ? lastResult.length : 0;
  if (searchStatusState && searchStatusState.mode === 'random') {
    return `${count}冊をおまかせ表示`;
  }
  if (searchStatusState && searchStatusState.mode === 'shelf') {
    return `全${count}冊 / 棚表示`;
  }
  const seriesCount = searchStatusState && searchStatusState.mode === 'result'
    ? Number(searchStatusState.seriesGroupCount || 0)
    : 0;
  const countLabel = seriesCount > 0 ? `${seriesCount}シリーズ・${count}冊` : `${count}冊`;
  return `${countLabel} / ${getMobileDockViewLabel_(getCurrentViewMode_())}`;
}

function getMobileDockStatusParts_(hasResults) {
  if (!hasResults) {
    return { count: '検索前', mode: '' };
  }

  const count = Array.isArray(lastResult) ? lastResult.length : 0;
  if (searchStatusState && searchStatusState.mode === 'random') {
    return { count: `${count}冊`, mode: 'おまかせ' };
  }
  if (searchStatusState && searchStatusState.mode === 'shelf') {
    return { count: `全${count}冊`, mode: '棚表示' };
  }
  const seriesCount = searchStatusState && searchStatusState.mode === 'result'
    ? Number(searchStatusState.seriesGroupCount || 0)
    : 0;
  return {
    count: seriesCount > 0 ? `${seriesCount}シリーズ・${count}冊` : `${count}冊`,
    mode: getMobileDockViewLabel_(getCurrentViewMode_())
  };
}

function renderMobileDockStatus_(status, hasResults) {
  if (!status) return;
  const parts = getMobileDockStatusParts_(hasResults);

  status.textContent = '';
  if (!hasResults) {
    status.textContent = parts.count;
    return;
  }

  const countSpan = document.createElement('span');
  countSpan.className = 'mobile-app-dock-status-count';
  countSpan.textContent = parts.count;

  const modeSpan = document.createElement('span');
  modeSpan.className = 'mobile-app-dock-status-mode';
  modeSpan.textContent = parts.mode;

  status.appendChild(countSpan);
  status.appendChild(modeSpan);
}

function syncMobileAppDockState_() {
  const dock = document.getElementById('mobileAppDock');
  if (!dock) return;

  const hasResults = Array.isArray(lastResult) && lastResult.length > 0;
  dock.classList.toggle('has-results', hasResults);
  dock.setAttribute('aria-label', hasResults ? `主要操作と表示切替。${getMobileDockStatusText_(hasResults)}` : '主要操作');
  const status = document.getElementById('mobileDockStatus');
  renderMobileDockStatus_(status, hasResults);
  if (document.body) {
    document.body.classList.toggle('mobile-dock-has-results', hasResults);
  }

  const active = getMobileAppDockActiveAction_();
  dock.querySelectorAll('.mobile-app-dock-btn').forEach(btn => {
    const isActive = (btn.dataset.action || '') === active;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-current', isActive ? 'true' : 'false');
  });
}

function setMobileAppDockInputActive_(active) {
  if (!document.body) return;
  document.body.classList.toggle('mobile-input-active', Boolean(active));
}

function isMobileAppDockInputTarget_(element) {
  if (!element || !element.matches) return false;
  return element.matches('.search-form input, .search-form select, .search-form textarea');
}

function bindMobileAppDockInputState_() {
  const fields = document.querySelectorAll('.search-form input, .search-form select, .search-form textarea');
  if (!fields.length) return;

  fields.forEach(field => {
    field.addEventListener('pointerdown', function() {
      setMobileAppDockInputActive_(true);
    }, { passive: true });
    field.addEventListener('focus', function() {
      setMobileAppDockInputActive_(true);
    });
    field.addEventListener('input', function() {
      setMobileAppDockInputActive_(true);
    });
  });

  document.addEventListener('pointerdown', function(event) {
    if (isMobileAppDockInputTarget_(event.target)) return;
    setMobileAppDockInputActive_(false);
  }, { passive: true });

  document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') setMobileAppDockInputActive_(false);
  });
}

function getLaunchActionFromUrl_() {
  try {
    const params = new URLSearchParams(window.location.search || '');
    const launch = String(params.get('launch') || '').trim().toLowerCase();
    return ['bookshelf', 'random', 'search'].includes(launch) ? launch : '';
  } catch (e) {
    return '';
  }
}

function clearLaunchActionFromUrl_() {
  if (!window.history || typeof window.history.replaceState !== 'function') return;

  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('launch')) return;

    url.searchParams.delete('launch');
    const nextUrl =
      url.pathname +
      (url.searchParams.toString() ? '?' + url.searchParams.toString() : '') +
      url.hash;

    window.history.replaceState(window.history.state, document.title, nextUrl);
  } catch (e) {
    // URL整理に失敗しても、起動アクション自体は続ける。
  }
}

function runLaunchActionFromUrl_() {
  const launch = getLaunchActionFromUrl_();
  if (!launch) return;

  clearLaunchActionFromUrl_();

  window.setTimeout(function() {
    if (launch === 'bookshelf') {
      showAllBookshelf();
      return;
    }
    if (launch === 'random') {
      showRandomBooks();
      return;
    }
    focusSearchEntry_();
  }, 180);
}

let compactLocked = false;
let compactRafId = 0;
let compactLastToggleAt = 0;

const mobileSearchHeaderMedia_ = typeof window.matchMedia === 'function'
  ? window.matchMedia('(max-width: 600px)') : null;
const COMPACT_ON_Y = 260;
const COMPACT_OFF_Y = 32;
const COMPACT_TOGGLE_COOLDOWN_MS = 220;

function syncSearchContainerCompact_() {
  if (mobileSearchHeaderMedia_?.matches) return;
  const container = document.getElementById('searchContainer');
  if (!container) return;

  const currentY = window.scrollY || 0;
  const now = Date.now();

  // 初期表示・リセット後・検索前はcompactを使わない
  if (!container.classList.contains('shrink')) {
    container.classList.remove('compact');
    compactLocked = false;
    return;
  }

  // 切替直後は、stickyや高さ変化によるscroll揺れを無視する
  if (now - compactLastToggleAt < COMPACT_TOGGLE_COOLDOWN_MS) return;

  // 上端付近まで戻った時だけcompact解除
  if (compactLocked && currentY <= COMPACT_OFF_Y) {
    container.classList.remove('compact');
    compactLocked = false;
    compactLastToggleAt = now;
    return;
  }

  // 十分下までスクロールした時だけcompact化
  if (!compactLocked && currentY >= COMPACT_ON_Y) {
    container.classList.add('compact');
    compactLocked = true;
    compactLastToggleAt = now;
  }
}

window.addEventListener('scroll', function() {
  if (mobileSearchHeaderMedia_?.matches || compactRafId) return;

  compactRafId = requestAnimationFrame(function() {
    compactRafId = 0;
    syncSearchContainerCompact_();
  });
}, { passive: true });

function bindMobileResultHeader_() {
  const media = mobileSearchHeaderMedia_;
  const header = document.getElementById('searchContainer');
  if (!media || !header) return;

  const spacer = document.createElement('div');
  spacer.className = 'mobile-search-header-space';
  spacer.setAttribute('aria-hidden', 'true');
  header.after(spacer);

  let intent = null;
  let touch = null;
  let frame = 0;
  let viewportWidth = window.innerWidth;

  const isEligible = () => media.matches && header.matches('.shrink:not(.shelf-immersive-active)') &&
    (lastResultKind === 'search' || lastResultKind === 'random') && Array.isArray(lastResult) && lastResult.length > 0;
  function isBusy() {
    const active = document.activeElement;
    return document.body.matches('.modal-open, .cover-fullscreen-open, .pwa-settings-open, .shelf-room-map-modal-open') ||
      isAdvancedSearchPanelVisible_() || (header.contains(active) &&
        active.matches('input, select, textarea, .preview-brand:focus-visible, .sensitive-toggle :focus-visible, .search-status-chips :focus-visible, .view-toggle :focus-visible'));
  }
  const scrollLimit = () => {
    const root = document.scrollingElement || document.documentElement;
    return Math.max(0, root.scrollHeight - root.clientHeight);
  };
  const scrollPosition = (limit = scrollLimit()) => Math.max(0, Math.min(window.scrollY, limit));
  // Passive wheel/touch events can arrive after the compositor has moved the
  // document. Measure from the previous frame, including one-step gestures.
  let previousY = scrollPosition();

  function setCompact(compact) {
    if (header.classList.contains('compact') === compact) return;
    if (compact) {
      const expandedHeight = header.getBoundingClientRect().height;
      // 先に空きを作り、高さの計測中もページ末尾のスクロール位置を維持する。
      spacer.style.blockSize = `${expandedHeight}px`;
      header.classList.add('compact');
      spacer.style.blockSize = `${Math.max(0, expandedHeight - header.getBoundingClientRect().height)}px`;
    } else {
      header.classList.remove('compact');
      spacer.style.blockSize = '';
    }
    intent = null;
  }

  function recordIntent(direction) {
    if (!isEligible() || isBusy()) {
      intent = null;
      return;
    }
    const now = Date.now();
    if (!intent || intent.direction !== direction || now > intent.until || intent.request !== resultRequestGeneration) {
      intent = { direction, start: previousY, request: resultRequestGeneration };
    }
    intent.until = now + 650;
  }

  function updateFromScroll() {
    frame = 0;
    const limit = scrollLimit();
    const y = scrollPosition(limit);
    previousY = y;
    if (!isEligible() || isBusy()) {
      intent = null;
      return;
    }
    const compact = header.classList.contains('compact');
    if (compact && y <= 6) {
      setCompact(false);
      return;
    }
    if (!intent || Date.now() > intent.until || intent.request !== resultRequestGeneration) return;

    const moved = y - intent.start;
    const collapseAt = Math.min(112, limit);
    const collapseTravel = Math.min(72, Math.max(20, limit - intent.start));
    if (compact && intent.direction === -1 && moved <= -36) {
      setCompact(false);
    } else if (!compact && intent.direction === 1 && limit >= 56 && y >= collapseAt && moved >= collapseTravel) {
      setCompact(true);
    }
  }

  window.addEventListener('scroll', function() {
    if (media.matches && !frame) frame = requestAnimationFrame(updateFromScroll);
  }, { passive: true });

  window.addEventListener('wheel', function(event) {
    if (!event.ctrlKey && Math.abs(event.deltaY) > Math.abs(event.deltaX)) recordIntent(Math.sign(event.deltaY));
  }, { passive: true });

  document.addEventListener('pointerdown', function() { intent = null; }, { passive: true });
  document.addEventListener('touchstart', function(event) {
    touch = event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  document.addEventListener('touchmove', function(event) {
    const next = event.touches[0];
    if (touch && event.touches.length === 1) {
      const deltaY = touch.clientY - next.clientY;
      if (Math.abs(deltaY) > Math.abs(touch.clientX - next.clientX)) recordIntent(Math.sign(deltaY));
    }
    touch = event.touches.length === 1 ? next : null;
  }, { passive: true });

  document.addEventListener('keydown', function(event) {
    if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    const key = event.key;
    if (key === ' ' && event.target.closest?.('button, a, summary, [role="button"]')) return;
    if (key === 'ArrowUp' || key === 'PageUp' || key === 'Home' || key === ' ' && event.shiftKey) {
      recordIntent(-1);
    } else if (key === 'ArrowDown' || key === 'PageDown' || key === 'End' || key === ' ') {
      recordIntent(1);
    } else {
      intent = null;
    }
  });

  function resetOnWidthChange() {
    viewportWidth = window.innerWidth;
    intent = null;
    setCompact(false);
    previousY = scrollPosition();
    compactLocked = false;
  }
  if (media.addEventListener) media.addEventListener('change', resetOnWidthChange);
  else if (media.addListener) media.addListener(resetOnWidthChange);
  window.addEventListener('resize', function() {
    if (media.matches && window.innerWidth !== viewportWidth) resetOnWidthChange();
  });

  // A shelf jump, home reset or modal lock can move the document without a browsing gesture.
  if (typeof MutationObserver === 'function') {
    const observer = new MutationObserver(function() {
      if (!media.matches) return;
      if (!isEligible()) setCompact(false);
      if (!isEligible() || isBusy()) intent = null;
    });
    const options = { attributes: true, attributeFilter: ['class'] };
    observer.observe(header, options);
    observer.observe(document.body, options);
  }
}