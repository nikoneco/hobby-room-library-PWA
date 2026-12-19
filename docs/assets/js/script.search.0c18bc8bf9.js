let popupIndex = 0;
let popupData = [];
let popupSeriesContext = null;

let SUGGEST_DATA = { titles: [], yomis: [], authors: [] };
let normalizedSuggestionCache_ = null;
let ADVANCED_OPTIONS = {
  publishers: [],
  storyGenres: [],
  themeGenres: [],
  moodGenres: [],
  statusGenres: [],
  mediaGenres: [],
  releaseYears: []
};

let currentSuggestList = {
  keyword: [],
  detailTitle: []
};
let currentSuggestIndex = {
  keyword: -1,
  detailTitle: -1
};
let searchStatusState = {
  visible: false,
  mode: 'none',
  resultCount: 0,
  chips: [],
  removingChipKey: '',
  message: '',
  seriesGroupCount: 0,
  params: null
};
let searchPreviewState_ = null;
let submittedSearchParams_ = null;
let advancedSearchSession_ = null;

let PREVIEW_INDEX = [];
let PREVIEW_INDEX_READY = false;
let PREVIEW_COUNT_REQUEST_SEQ = 0;
let PREVIEW_COUNT_DEBOUNCE_TIMER = null;
let QUICK_BROWSE_COUNTS = null;
let quickBrowseCandidateCache = null;
let quickBrowseLastSignature = '';
let appliedLocalSearchMetadata = null;
let discoverySource = null;
let localBookshelfSnapshot = null;
const BOOKSHELF_INDEX_WAIT_MS_ = 1500;

const QUICK_BROWSE_CONFIG = [
  {
    field: 'detailMedia',
    source: 'mediaGenres',
    genreKey: 'media',
    label: '媒体'
  },
  {
    field: 'detailMood',
    source: 'moodGenres',
    genreKey: 'mood',
    label: '雰囲気'
  },
  {
    field: 'detailTheme',
    source: 'themeGenres',
    genreKey: 'theme',
    label: '題材'
  },
  {
    field: 'detailStory',
    source: 'storyGenres',
    genreKey: 'story',
    label: 'ストーリー'
  },
  {
    field: 'detailStatus',
    source: 'statusGenres',
    genreKey: 'status',
    label: '状況'
  }
];

function hiraToKana(str) {
  return (str || '').replace(/[\u3041-\u3096]/g, function(match) {
    return String.fromCharCode(match.charCodeAt(0) + 0x60);
  });
}

function normalizeKana(str) {
  return String(str || '').normalize("NFKC").toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, function(match) {
      return String.fromCharCode(match.charCodeAt(0) - 0x60);
    })
    .replace(/[\s【】「」『』（）()・:：\-–—~～・,，.。！？!?[\]{}]/g, '');
}

// K列はパイプで明示された人物だけを分ける。旧データの句読点などは名前の一部。
function parseBookContributors_(value) {
  const seen = new Set();
  return String(value == null ? '' : value).split('|').map(name => name.trim()).filter(name => {
    if (!name) return false;
    const key = normalizeKana(name) || name;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizeContributorSuggestions_(data) {
  const source = data || getEmptySuggestData_();
  return Object.assign({}, source, {
    authors: Array.from(new Set((Array.isArray(source.authors) ? source.authors : [])
      .flatMap(parseBookContributors_)))
  });
}

const SEARCH_CONDITION_KEYS = [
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

const ADVANCED_SEARCH_CONDITION_KEYS = SEARCH_CONDITION_KEYS.filter(key => key !== 'keyword');

function createEmptySearchParams_() {
  return SEARCH_CONDITION_KEYS.reduce((params, key) => {
    params[key] = '';
    return params;
  }, {});
}

function normalizeSearchParams_(params) {
  const source = params || {};
  return SEARCH_CONDITION_KEYS.reduce((normalized, key) => {
    normalized[key] = String(source[key] || '').trim();
    return normalized;
  }, {});
}

function buildClientSearchCriteria_(params) {
  const normalized = normalizeSearchParams_(params);
  const matcher = window.ShumiLibrarySearchMatcher;
  return {
    params: normalized,
    matchKeyword: matcher.prepareKeyword(normalized.keyword),
    matchTitle: matcher.prepareTitle(normalized.detailTitle),
    matchYomi: matcher.prepareTitle(normalized.detailYomi),
    nAuthor: normalizeKana(normalized.detailAuthor),
    selectedPublisher: normalized.detailPublisher,
    selectedMedia: normalized.detailMedia,
    selectedStory: normalized.detailStory,
    selectedTheme: normalized.detailTheme,
    selectedMood: normalized.detailMood,
    selectedStatus: normalized.detailStatus,
    fromYm: normalizeReleasedYmClient_(
      normalized.detailReleasedFromYear,
      normalized.detailReleasedFromMonth,
      true
    ),
    toYm: normalizeReleasedYmClient_(
      normalized.detailReleasedToYear,
      normalized.detailReleasedToMonth,
      false
    )
  };
}

function getDefaultPreviewIndexItem_() {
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
  return String(c.selectedTheme || '').trim() === SENSITIVE_THEME_NAME;
}

function isSensitiveSearchIndexItem_(idx) {
  if (idx && idx.isSensitive === true) return true;

  const genres = idx && idx.genres ? idx.genres : {};
  return ['story', 'theme', 'mood', 'status', 'media'].some(category => {
    const values = Array.isArray(genres[category]) ? genres[category] : [];
    return values.some(value => String(value || '').trim() === SENSITIVE_THEME_NAME);
  });
}

function matchesSensitiveGenrePolicy_(idx, criteria) {
  if (!isSensitiveSearchIndexItem_(idx)) return true;
  if (!hasGenreSearchCriteria_(criteria)) return true;
  return hasExplicitSensitiveGenreSearch_(criteria);
}

function matchesSearchCriteria_(idx, criteria) {
  const item = idx || getDefaultPreviewIndexItem_();
  const c = criteria || buildClientSearchCriteria_({});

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

function getEmptySuggestData_() {
  return {
    titles: [],
    yomis: [],
    authors: [],
    genres: []
  };
}

function getEmptyAdvancedOptions_() {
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

function requestBookDetailCacheRevisionSync_(datasetRevision) {
  const revision = String(datasetRevision || '').trim();
  if (!revision) return;

  if (typeof syncBookDetailCacheRevision_ === 'function') {
    syncBookDetailCacheRevision_(revision);
    return;
  }

  pendingBookDetailCacheRevision = revision;
}

function syncSearchDataFromLocalIndex_() {
  const manager = window.ShumiLibraryLocalIndex;
  if (!manager || typeof manager.isReady !== 'function' || !manager.isReady()) return false;

  const metadata = typeof manager.getMetadata === 'function'
    ? manager.getMetadata()
    : null;
  if (!metadata || typeof metadata !== 'object') return false;

  const revision = typeof manager.getRevision === 'function' ? manager.getRevision() : '';
  if (appliedLocalSearchMetadata && appliedLocalSearchMetadata.metadata === metadata &&
      appliedLocalSearchMetadata.revision === revision) return true;

  const localPreview = typeof manager.getPreviewIndex === 'function'
    ? manager.getPreviewIndex()
    : [];
  SUGGEST_DATA = normalizeContributorSuggestions_(metadata.suggest);
  ADVANCED_OPTIONS = metadata.advancedOptions || getEmptyAdvancedOptions_();
  QUICK_BROWSE_COUNTS = metadata.quickBrowseCounts && typeof metadata.quickBrowseCounts === 'object'
    ? metadata.quickBrowseCounts
    : null;
  PREVIEW_INDEX = Array.isArray(localPreview) ? localPreview : [];
  PREVIEW_INDEX_READY = true;
  appliedLocalSearchMetadata = { metadata, revision };
  if (localBookshelfSnapshot && localBookshelfSnapshot.revision !== revision) localBookshelfSnapshot = null;
  requestBookDetailCacheRevisionSync_(revision);
  populateAdvancedOptions();
  renderQuickBrowseRail_();
  syncSearchStatusPreviewFromForm_(true);
  return true;
}

function syncPreviewIndexFromLocal_() {
  return syncSearchDataFromLocalIndex_();
}

function applyInitialSearchData_(data) {
  const payload = data || {};

  if (!resultViewModeChangedLocally && payload.userPreferences) {
    const initialViewMode = getPreferredResultViewMode_(payload.userPreferences);
    currentViewMode = initialViewMode;
    isCardView = initialViewMode === 'card';
    updateViewToggleButtons_();
  }

  // A late bootstrap must not roll back the active detail/series revision.
  if (syncPreviewIndexFromLocal_()) return;
  requestBookDetailCacheRevisionSync_(payload.datasetRevision);
  const localIndexManager = window.ShumiLibraryLocalIndex;
  if (localIndexManager && typeof localIndexManager.noteServerRevision === 'function') {
    localIndexManager.noteServerRevision(payload.datasetRevision);
  }
  appliedLocalSearchMetadata = null;
  SUGGEST_DATA = normalizeContributorSuggestions_(payload.suggest);
  ADVANCED_OPTIONS = payload.advancedOptions || getEmptyAdvancedOptions_();
  PREVIEW_INDEX = Array.isArray(payload.previewIndex) ? payload.previewIndex : [];
  QUICK_BROWSE_COUNTS = payload.quickBrowseCounts && typeof payload.quickBrowseCounts === 'object'
    ? payload.quickBrowseCounts
    : null;
  PREVIEW_INDEX_READY = !isPwaShell_() && Array.isArray(payload.previewIndex) && payload.previewIndexReady !== false;
  populateAdvancedOptions();
  renderQuickBrowseRail_();
  if (!lastResult) {
    syncSearchStatusPreviewFromForm_(true);
  }
}

document.addEventListener('shumi-library-local-index-ready', function() {
  // On reload IndexedDB can finish before the remaining scripts load.
  // The DOMContentLoaded bootstrap also reads an index that is already ready.
  if (document.readyState === 'loading') return;
  syncSearchDataFromLocalIndex_();
});

function fetchInitialSearchDataRemote_() {
  google.script.run
    .withSuccessHandler(function(data) {
      applyInitialSearchData_(data);
    })
    .withFailureHandler(function(err) {
      console.error('getInitialSearchData failed:', err);

      // 統合API側で失敗した場合だけ、旧3APIにフォールバックする。
      // 既存関数を残す理由はここにもある。
      fetchSuggestData();
      fetchAdvancedOptions();
      fetchPreviewIndex();
    })
    .getInitialSearchData();
}

function fetchInitialSearchData() {
  const manager = window.ShumiLibraryLocalIndex;
  if (
    manager &&
    typeof manager.isSupported === 'function' &&
    manager.isSupported() &&
    typeof manager.whenLoaded === 'function'
  ) {
    const localIndexWaitMs = 1500;
    const initialDownloadWaitMs = 12000;
    let settled = false;
    let fallbackTimer = null;
    let waitingForDownload = false;
    function removeReadyListener_() {
      if (document && typeof document.removeEventListener === 'function') {
        document.removeEventListener('shumi-library-local-index-ready', onLocalIndexReady_);
      }
    }
    function cleanup_() {
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      removeReadyListener_();
    }
    function useLocalIndex_() {
      if (settled || !syncSearchDataFromLocalIndex_()) return false;
      finishLocalBootstrap_();
      return true;
    }
    function finishLocalBootstrap_() {
      settled = true;
      cleanup_();
      if (!waitingForDownload) return;
      const metadata = manager.getMetadata();
      if (!metadata || !metadata.userPreferences) {
        // Older GAS deployments do not include preferences in localIndex yet.
        fetchInitialSearchDataRemote_();
        return;
      }
      if (!resultViewModeChangedLocally) {
        currentViewMode = getPreferredResultViewMode_(metadata.userPreferences);
        isCardView = currentViewMode === 'card';
        updateViewToggleButtons_();
      }
    }
    function fallbackToInitialData_() {
      if (settled || useLocalIndex_()) return;
      settled = true;
      cleanup_();
      fetchInitialSearchDataRemote_();
    }
    function onLocalIndexReady_() {
      if (settled || !manager.isReady()) return;
      finishLocalBootstrap_();
    }

    // initial and localIndex build the same GAS dataset. Only give the actual
    // first download extra time. An IDB stall or a failed download still falls
    // back promptly, and foreground searches keep their own shorter deadline.
    fallbackTimer = window.setTimeout(function() {
      if (settled || useLocalIndex_()) return;
      if (waitingForDownload && manager.isInitialDownloadPending?.()) {
        fallbackTimer = window.setTimeout(fallbackToInitialData_, initialDownloadWaitMs - localIndexWaitMs);
        return;
      }
      fallbackToInitialData_();
    }, localIndexWaitMs);
    manager.whenLoaded()
      .then(function() {
        if (settled || useLocalIndex_()) return;
        waitingForDownload = true;

        if (typeof manager.checkForUpdates !== 'function') {
          fallbackToInitialData_();
          return;
        }

        if (document && typeof document.addEventListener === 'function') {
          document.addEventListener('shumi-library-local-index-ready', onLocalIndexReady_);
        }
        if (useLocalIndex_()) return;

        let refresh;
        try {
          refresh = manager.checkForUpdates();
        } catch (error) {
          fallbackToInitialData_();
          return;
        }
        Promise.resolve(refresh).then(fallbackToInitialData_, fallbackToInitialData_);
      })
      .catch(function() {
        fallbackToInitialData_();
      });
    return;
  }

  fetchInitialSearchDataRemote_();
}

function fetchSuggestData() {
  google.script.run
    .withSuccessHandler(function(data) {
      if (appliedLocalSearchMetadata) return;
      SUGGEST_DATA = normalizeContributorSuggestions_(data);
    })
    .withFailureHandler(function(err) {
      if (appliedLocalSearchMetadata) return;
      console.error('getSuggestData failed:', err);
      SUGGEST_DATA = getEmptySuggestData_();
    })
    .getSuggestData();
}

function fetchAdvancedOptions() {
  google.script.run
    .withSuccessHandler(function(data) {
      if (appliedLocalSearchMetadata) return;
      QUICK_BROWSE_COUNTS = null;
      ADVANCED_OPTIONS = data || getEmptyAdvancedOptions_();
      populateAdvancedOptions();
      renderQuickBrowseRail_();
    })
    .withFailureHandler(function(err) {
      if (appliedLocalSearchMetadata) return;
      QUICK_BROWSE_COUNTS = null;
      console.error('getAdvancedSearchOptions failed:', err);
      ADVANCED_OPTIONS = getEmptyAdvancedOptions_();
      populateAdvancedOptions();
      renderQuickBrowseRail_();
    })
    .getAdvancedSearchOptions();
}

function fetchPreviewIndex() {
  google.script.run
    .withSuccessHandler(function(data) {
      if (appliedLocalSearchMetadata) return;
      QUICK_BROWSE_COUNTS = null;
      PREVIEW_INDEX = Array.isArray(data) ? data : [];
      PREVIEW_INDEX_READY = true;
      renderQuickBrowseRail_();
      syncSearchStatusPreviewFromForm_(true);
    })
    .withFailureHandler(function(err) {
      if (appliedLocalSearchMetadata) return;
      QUICK_BROWSE_COUNTS = null;
      console.error('getPreviewIndex failed:', err);
      PREVIEW_INDEX = [];
      PREVIEW_INDEX_READY = false;
      renderQuickBrowseRail_();
      syncSearchStatusPreviewFromForm_(true);
    })
    .getPreviewIndex();
}

// A catalogue update can remove the last book from a publisher, genre or
// year. Keep a submitted or edited value without offering it as a new choice.
function restoreSearchField_(input, value) {
  if (!input) return;
  input.value = value;
  if (!value || input.value === value || input.tagName !== 'SELECT') return;
  if (input.id.endsWith('Month')) return;
  if (input.id === 'detailReleasedToYear' &&
      Number(value) < Number(document.getElementById('detailReleasedFromYear')?.value)) return;
  const retained = document.createElement('option');
  retained.hidden = true;
  retained.value = value;
  retained.textContent = value;
  input.appendChild(retained);
  input.value = value;
}

function populateSelect(selectId, values) {
  const select = document.getElementById(selectId);
  if (!select) return;

  const current = select.value;
  select.innerHTML = '<option value="">すべて</option>';

  (values || []).forEach(value => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  });

  restoreSearchField_(select, current || '');
}

function populateReleaseSelect_(selectId, values, placeholder, formatter) {
  const select = document.getElementById(selectId);
  if (!select) return;

  const current = String(select.value || '');
  select.innerHTML = `<option value="">${placeholder}</option>`;

  (values || []).forEach(value => {
    const normalized = String(value);
    const option = document.createElement('option');
    option.value = normalized;
    option.textContent = typeof formatter === 'function'
      ? formatter(normalized)
      : normalized;
    select.appendChild(option);
  });

  restoreSearchField_(select, current);
  if (select.value !== current) select.value = '';
}

function getReleaseMonthValues_() {
  return ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
}

function syncReleasedRangeOptions_() {
  const fromYearEl = document.getElementById('detailReleasedFromYear');
  const fromMonthEl = document.getElementById('detailReleasedFromMonth');
  const toYearEl = document.getElementById('detailReleasedToYear');
  const toMonthEl = document.getElementById('detailReleasedToMonth');

  if (!fromYearEl || !fromMonthEl || !toYearEl || !toMonthEl) return;

  const allYears = Array.isArray(ADVANCED_OPTIONS.releaseYears)
    ? ADVANCED_OPTIONS.releaseYears.map(String)
    : [];
  const allMonths = getReleaseMonthValues_();

  toggleMonthEnabled_('detailReleasedFromYear', 'detailReleasedFromMonth');

  const fromYear = String(fromYearEl.value || '');
  const fromMonth = String(fromMonthEl.value || '');

  const filteredToYears = allYears.filter(year => {
    return !fromYear || Number(year) >= Number(fromYear);
  });

  populateReleaseSelect_('detailReleasedToYear', filteredToYears, '年');

  const currentToYear = String(toYearEl.value || '');
  const filteredToMonths = allMonths.filter(month => {
    if (!currentToYear) return true;
    if (!fromYear) return true;
    if (Number(currentToYear) !== Number(fromYear)) return true;
    if (!fromMonth) return true;
    return Number(month) >= Number(fromMonth);
  });

  populateReleaseSelect_(
    'detailReleasedToMonth',
    filteredToMonths,
    '月',
    value => `${Number(value)}月`
  );

  toggleMonthEnabled_('detailReleasedToYear', 'detailReleasedToMonth');

  if (!toYearEl.value) {
    toMonthEl.value = '';
  }
}

function populateAdvancedOptions() {
  populateSelect('detailPublisher', ADVANCED_OPTIONS.publishers);
  populateSelect('detailMedia', ADVANCED_OPTIONS.mediaGenres);
  populateSelect('detailStory', ADVANCED_OPTIONS.storyGenres);
  populateSelect('detailTheme', ADVANCED_OPTIONS.themeGenres);
  populateSelect('detailMood', ADVANCED_OPTIONS.moodGenres);
  populateSelect('detailStatus', ADVANCED_OPTIONS.statusGenres);

  populateReleaseSelect_('detailReleasedFromYear', ADVANCED_OPTIONS.releaseYears, '年');
  populateReleaseSelect_('detailReleasedToYear', ADVANCED_OPTIONS.releaseYears, '年');

  populateReleaseSelect_(
    'detailReleasedFromMonth',
    getReleaseMonthValues_(),
    '月',
    value => `${Number(value)}月`
  );
  populateReleaseSelect_(
    'detailReleasedToMonth',
    getReleaseMonthValues_(),
    '月',
    value => `${Number(value)}月`
  );

  syncReleasedRangeOptions_();
}

function sameSuggestionValues_(values, entries) {
  return values.length === entries.length && values.every((value, index) => value === entries[index].value);
}

function sameSuggestionPairs_(pairs, cachedPairs) {
  return pairs.length === cachedPairs.length && pairs.every((pair, index) => {
    const cached = cachedPairs[index];
    return pair === cached || (Array.isArray(pair) && Array.isArray(cached) &&
      pair.length === cached.length && pair.every((value, part) => value === cached[part]));
  });
}

function getNormalizedSuggestionData_(input) {
  const manager = window.ShumiLibraryLocalIndex;
  const groupedTitles = manager && typeof manager.getSuggestionTitles === 'function'
    ? manager.getSuggestionTitles(input)
    : (SUGGEST_DATA.seriesTitles || []);
  const revision = manager && typeof manager.getRevision === 'function' ? String(manager.getRevision() || '') : '';
  const titles = SUGGEST_DATA.titles || [];
  const authors = SUGGEST_DATA.authors || [];
  const yomis = SUGGEST_DATA.yomis || [];
  const pairs = Array.isArray(SUGGEST_DATA.titleYomiPairs) ? SUGGEST_DATA.titleYomiPairs : [];
  const cached = normalizedSuggestionCache_;
  // Compare values as well as revision: legacy metadata can be replaced or edited
  // without a revision, and a manager may return a new series array on each call.
  if (cached && cached.manager === manager && cached.revision === revision && cached.previewSource === PREVIEW_INDEX &&
      sameSuggestionPairs_(pairs, cached.pairs) &&
      sameSuggestionValues_(groupedTitles, cached.series) &&
      sameSuggestionValues_(titles, cached.titles) &&
      sameSuggestionValues_(authors, cached.authors) &&
      sameSuggestionValues_(yomis, cached.yomis)) return cached;

  const entries = values => values.map(value => ({ value, normalized: normalizeKana(value) }));
  // Lazy and bounded to one pool. Construct completely before replacing the old
  // pool, so a failed metadata read/build cannot leave a partially cached result.
  const next = {
    manager, revision, previewSource: PREVIEW_INDEX, pairs: pairs.map(pair => Array.isArray(pair) ? pair.slice() : pair),
    series: entries(groupedTitles), titles: entries(titles), authors: entries(authors),
    yomis: entries(yomis).map(entry => {
      const shortValue = String(entry.value).replace(/[\s.・]+(?:第)?[0-9０-９]+(?:巻)?\s*$/, '');
      return Object.assign(entry, { shortValue, shortNormalized: normalizeKana(shortValue) });
    })
  };
  next.preview = PREVIEW_INDEX.length ? PREVIEW_INDEX : pairs.filter(pair =>
    Array.isArray(pair) && pair.length === 2 && Number.isInteger(pair[0]) && Number.isInteger(pair[1]) &&
    pair[0] >= 0 && pair[0] < titles.length && pair[1] >= 0 && pair[1] < yomis.length).map(pair => ({
    title: next.titles[pair[0]].normalized, yomi: next.yomis[pair[1]].normalized
  }));
  normalizedSuggestionCache_ = next;
  return next;
}

function suggest(input, type) {
  if (!input || input.length < 1 || !['keyword', 'detailTitle'].includes(type)) return [];
  const nInput = normalizeKana(input);
  const pool = getNormalizedSuggestionData_(input);
  const seriesMatches = pool.series.filter(entry => entry.normalized.includes(nInput));
  const hiddenBySeries = entry => seriesMatches.some(series => entry.normalized.startsWith(series.normalized));
  const result = [];
  const seen = new Set();
  function add_(value, normalized) {
    if (seen.has(value)) return false;
    seen.add(value);
    if (normalized.includes(nInput)) result.push(value);
    return result.length === 6;
  }

  // Preserve the legacy Set/concatenation order, stopping only after the same
  // first six distinct matches. Suppression uses the original, unstripped yomi.
  for (const entry of seriesMatches) if (add_(entry.value, entry.normalized)) return result;
  for (const entry of pool.titles) {
    if (!hiddenBySeries(entry) && add_(entry.value, entry.normalized)) return result;
  }
  if (type === 'keyword') {
    for (const entry of pool.authors) if (add_(entry.value, entry.normalized)) return result;
    const keepVolume = /[0-9０-９]/.test(input);
    for (const entry of pool.yomis) {
      if (hiddenBySeries(entry)) continue;
      if (add_(keepVolume ? entry.value : entry.shortValue,
        keepVolume ? entry.normalized : entry.shortNormalized)) return result;
    }
  }
  // Keep all established suggestions and their ranking. Only fill a previously
  // empty mixed-script query using actual paired title/reading index records.
  if (!result.length) return suggestAlignedTitles_(nInput, pool, type);
  return result;
}

function suggestAlignedTitles_(query, pool, type) {
  const matcher = window.ShumiLibrarySearchMatcher;
  if (!matcher) return [];
  const alignment = matcher.prepareAlignment(query);
  const readingOnly = type === 'detailTitle' && /^[\u3041-\u3096\u30fc]+$/.test(query);
  if (!alignment && !readingOnly) return [];
  const matchedTitles = new Set();
  for (const item of pool.preview) {
    if ((readingOnly && String(item.yomi || '').includes(query)) ||
        matcher.matchesAlignment(alignment, item)) matchedTitles.add(String(item.title || ''));
  }
  if (!matchedTitles.size) return [];
  const matched = Array.from(matchedTitles);
  const series = pool.series.filter(entry => matched.some(title => title.startsWith(entry.normalized)));
  const values = series.map(entry => entry.value);
  for (const entry of pool.titles) {
    if (matchedTitles.has(entry.normalized) && !series.some(group => entry.normalized.startsWith(group.normalized))) values.push(entry.value);
  }
  return Array.from(new Set(values)).slice(0, 6);
}

const SEARCH_TEXT_INPUT_IDS_ = ['keyword', 'detailTitle', 'detailYomi', 'detailAuthor'];
const SEARCH_IME_COMMIT_WINDOW_MS_ = 50;
const searchInputStates_ = new WeakMap();
let lastSearchInput_ = null;
let searchSubmitHandled_ = false;
let searchKeyboardIntent_ = false;
let searchButtonIntent_ = false;

function isSearchCompositionEvent_(event) {
  if (!event) return false;
  const input = event.target;
  const state = input && searchInputStates_.get(input);
  return Boolean(event.isComposing || event.keyCode === 229 || (input && input.dataset && input.dataset.composing === 'true') ||
    (event.key === 'Enter' && state && (state.imeEnterDown || (!state.released && Date.now() - state.endedAt < SEARCH_IME_COMMIT_WINDOW_MS_))));
}

function syncSearchInputClearButtons_() {
  SEARCH_TEXT_INPUT_IDS_.forEach(id => {
    const input = document.getElementById(id);
    const button = document.getElementById(id + '-clear');
    if (input && button) button.hidden = !input.value;
  });
}

function markSearchSubmitHandled_() {
  searchSubmitHandled_ = true;
  setTimeout(() => { searchSubmitHandled_ = false; }, 0);
}

function bindSearchInputControls_() {
  SEARCH_TEXT_INPUT_IDS_.forEach(id => {
    const input = document.getElementById(id);
    if (!input) return;
    const state = { endedAt: -Infinity, released: true, enterDown: false, imeEnterDown: false, consumed: false };
    searchInputStates_.set(input, state);
    input.addEventListener('focus', () => { lastSearchInput_ = input; syncSearchInputClearButtons_(); });
    input.addEventListener('compositionstart', () => { input.dataset.composing = 'true'; });
    input.addEventListener('compositionend', () => {
      input.dataset.composing = 'false';
      state.endedAt = Date.now();
      state.released = false;
      syncSearchInputClearButtons_();
    });
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      if (isSearchCompositionEvent_(event)) {
        state.imeEnterDown = true;
        state.endedAt = Date.now();
        // Do not cancel an active IME's default conversion/confirmation action.
        if (!event.isComposing && event.keyCode !== 229 && input.dataset.composing !== 'true') event.preventDefault();
      } else if (!event.repeat && !state.enterDown) {
        searchSubmitHandled_ = false;
        state.consumed = false;
      }
      state.enterDown = true;
    }, true);
    input.addEventListener('keyup', event => {
      if (event.key !== 'Enter') return;
      state.enterDown = false;
      state.imeEnterDown = false;
      state.consumed = false;
      state.released = true;
    });
    input.addEventListener('blur', () => {
      // Keyup can land elsewhere after focus moves; do not retain a held key.
      state.enterDown = false;
      state.imeEnterDown = false;
      state.consumed = false;
      state.released = true;
    });
    const button = document.getElementById(id + '-clear');
    if (!button) return;
    button.addEventListener('pointerdown', event => { event.preventDefault(); });
    button.addEventListener('click', () => {
      input.focus({ preventScroll: true });
      input.value = '';
      if (Object.prototype.hasOwnProperty.call(currentSuggestList, id)) {
        currentSuggestList[id] = [];
        currentSuggestIndex[id] = -1;
        closeSuggest_(id + '-suggest');
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  });
  syncSearchInputClearButtons_();
}

function bindSearchSubmitHandlers_() {
  const form = document.getElementById('librarySearchForm');
  if (!form) return;
  form.querySelectorAll('[data-action="search"]').forEach(button => {
    button.addEventListener('click', event => {
      // Keyboard implicit clicks have detail=0 and keep focus on the input.
      searchButtonIntent_ = event.detail > 0 || document.activeElement === button;
      setTimeout(() => { searchButtonIntent_ = false; }, 0);
    });
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const intentional = searchKeyboardIntent_ || searchButtonIntent_;
    searchKeyboardIntent_ = false;
    searchButtonIntent_ = false;
    const input = SEARCH_TEXT_INPUT_IDS_.includes(document.activeElement && document.activeElement.id) ? document.activeElement : lastSearchInput_;
    const state = input && searchInputStates_.get(input);
    if (searchSubmitHandled_ || (!intentional && state &&
        (input.dataset.composing === 'true' || state.imeEnterDown || state.consumed || Date.now() - state.endedAt < SEARCH_IME_COMMIT_WINDOW_MS_))) return;
    markSearchSubmitHandled_();
    if (state && state.enterDown) state.consumed = true;
    hideAllSuggest();
    search();
  });
  SEARCH_TEXT_INPUT_IDS_.forEach(id => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.defaultPrevented || isSearchCompositionEvent_(event)) return;
      event.preventDefault();
      if (event.repeat) return;
      searchKeyboardIntent_ = true;
      form.requestSubmit();
      searchKeyboardIntent_ = false;
    });
  });
}

function closeSuggest_(suggestId) {
  const box = document.getElementById(suggestId);
  const input = document.getElementById(suggestId.replace(/-suggest$/, ''));
  if (box) box.style.display = 'none';
  if (input) {
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
}

function chooseSuggestion_(input, suggestId, value) {
  markSearchSubmitHandled_();
  const state = searchInputStates_.get(input);
  if (state && state.enterDown) state.consumed = true;
  input.value = value;
  closeSuggest_(suggestId);
  input.focus();
  syncSearchStatusPreviewFromForm_();
}

function showSuggestList(inputId, suggestId, type) {
  const input = document.getElementById(inputId);
  const suggestBox = document.getElementById(suggestId);
  const value = input.value;
  const list = suggest(value, type);

  currentSuggestList[type] = list;
  currentSuggestIndex[type] = -1;
  suggestBox.innerHTML = '';

  if (list.length === 0 || !value) {
    closeSuggest_(suggestId);
    return;
  }

  suggestBox.style.display = 'block';
  input.setAttribute('aria-expanded', 'true');
  input.removeAttribute('aria-activedescendant');
  list.forEach((item, index) => {
    const div = document.createElement('div');
    div.className = 'suggest-item';
    div.id = `${suggestId}-${index}`;
    div.setAttribute('role', 'option');
    div.setAttribute('aria-selected', 'false');
    div.innerHTML = highlightMatch(item, value);
    div.onmousedown = event => event.preventDefault();
    div.onclick = function() {
      chooseSuggestion_(input, suggestId, item);
    };
    suggestBox.appendChild(div);
  });
}

function updateSuggestActive(suggestId, type) {
  const suggestBox = document.getElementById(suggestId);
  const items = suggestBox.querySelectorAll('.suggest-item');
  const input = document.getElementById(suggestId.replace(/-suggest$/, ''));
  items.forEach((el, idx) => {
    el.setAttribute('aria-selected', idx === currentSuggestIndex[type] ? 'true' : 'false');
    if (idx === currentSuggestIndex[type]) {
      el.classList.add('active');
      input.setAttribute('aria-activedescendant', el.id);
      el.scrollIntoView({ block: 'nearest' });
    } else {
      el.classList.remove('active');
    }
  });
}

function hideSuggestBox(suggestId) {
  setTimeout(() => {
    const input = document.getElementById(suggestId.replace(/-suggest$/, ''));
    // Keep the pressed action in place until its click handler runs.
    const active = document.activeElement;
    if (active && typeof active.closest === 'function' && active.closest('#searchContainer [data-action]')) return;
    if (document.activeElement !== input) closeSuggest_(suggestId);
  }, 150);
}

function hideAllSuggest() {
  ['keyword-suggest', 'detailTitle-suggest'].forEach(id => {
    closeSuggest_(id);
  });
}

function addSuggestKeyHandler(inputId, suggestId, type) {
  const input = document.getElementById(inputId);
  input.addEventListener('keydown', function(event) {
    if (isSearchCompositionEvent_(event)) return;
    const suggestBox = document.getElementById(suggestId);
    if (suggestBox.style.display === 'block') {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (currentSuggestIndex[type] < currentSuggestList[type].length - 1) {
          currentSuggestIndex[type]++;
        } else {
          currentSuggestIndex[type] = 0;
        }
        updateSuggestActive(suggestId, type);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (currentSuggestIndex[type] > 0) {
          currentSuggestIndex[type]--;
        } else {
          currentSuggestIndex[type] = currentSuggestList[type].length - 1;
        }
        updateSuggestActive(suggestId, type);
      } else if (event.key === 'Enter') {
        if (currentSuggestIndex[type] >= 0 && currentSuggestList[type][currentSuggestIndex[type]]) {
          event.preventDefault();
          event.stopImmediatePropagation();
          chooseSuggestion_(input, suggestId, currentSuggestList[type][currentSuggestIndex[type]]);
        }
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeSuggest_(suggestId);
      } else if (event.key === 'Tab') {
        closeSuggest_(suggestId);
      }
    }
  });
}

function highlightMatch(text, input) {
  const sourceText = String(text || '');
  if (!input) return escapeHtml(sourceText);

  const nText = normalizeKana(sourceText);
  const nInput = normalizeKana(input);
  const index = nText.indexOf(nInput);
  if (index === -1) return escapeHtml(sourceText);

  let origStart = 0;
  let origLen = 0;
  let normCount = 0;

  for (let i = 0; i < sourceText.length; i++) {
    const cNorm = normalizeKana(sourceText[i]);
    if (normCount === index) origStart = i;
    normCount += cNorm.length;
    if (normCount >= index + nInput.length) {
      origLen = i - origStart + 1;
      break;
    }
  }

  if (origLen <= 0) return escapeHtml(sourceText);

  const before = sourceText.slice(0, origStart);
  const match = sourceText.slice(origStart, origStart + origLen);
  const after = sourceText.slice(origStart + origLen);
  return `${escapeHtml(before)}<span class="highlight-match">${escapeHtml(match)}</span>${escapeHtml(after)}`;
}

function isAdvancedOpen() {
  const area = document.getElementById('advancedSearchArea');
  return Boolean(area && area.style.display !== 'none' && area.getAttribute('aria-hidden') !== 'true');
}

function isAdvancedSearchPanelVisible_() {
  return isAdvancedOpen() || Boolean(document.getElementById('advancedSearchArea')?.classList.contains('is-closing'));
}

let advancedSearchMotion_ = null;
let advancedSearchMotionBound_ = false;

function reduceAdvancedSearchMotion_() {
  return document.body.classList.contains('pwa-quiet-motion') ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function sizeAdvancedSearchPanel_() {
  const area = document.getElementById('advancedSearchArea');
  const container = document.getElementById('searchContainer');
  if (!area || !container) return;
  area.style.removeProperty('--advanced-search-max-height');
  if (!container.classList.contains('shrink') || area.style.display === 'none') return;
  const viewport = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  const toggle = document.getElementById('viewToggle');
  const available = viewport - Math.max(0, area.getBoundingClientRect().top) - (toggle?.getBoundingClientRect().height || 0) - 24;
  area.style.setProperty('--advanced-search-max-height', `${Math.max(80, available)}px`);
}

function bindAdvancedSearchMotion_() {
  if (advancedSearchMotionBound_) return;
  advancedSearchMotionBound_ = true;
  const settle = () => {
    if (advancedSearchMotion_ && reduceAdvancedSearchMotion_()) setAdvancedSearchPanelOpen_(isAdvancedOpen());
  };
  const media = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)');
  if (media?.addEventListener) media.addEventListener('change', settle);
  else if (media?.addListener) media.addListener(settle);
  if (typeof MutationObserver === 'function') new MutationObserver(settle).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', sizeAdvancedSearchPanel_);
  window.visualViewport?.addEventListener('resize', sizeAdvancedSearchPanel_);
}

function setAdvancedSearchPanelOpen_(open, animate) {
  const area = document.getElementById('advancedSearchArea');
  if (!area) return;
  bindAdvancedSearchMotion_();
  const box = () => {
    const style = window.getComputedStyle(area);
    return Object.fromEntries(['height', 'paddingTop', 'paddingBottom', 'borderTopWidth'].map(key => [key, style[key]]));
  };
  const collapsed = { height: '0px', paddingTop: '0px', paddingBottom: '0px', borderTopWidth: '0px' };
  const shouldAnimate = Boolean(animate && !reduceAdvancedSearchMotion_() && typeof area.animate === 'function');
  const container = document.getElementById('searchContainer');
  const keepClosingLayout = shouldAnimate && area.classList.contains('is-layout-held');
  const from = area.style.display === 'none' ? collapsed : box();
  const closingHeight = !open && shouldAnimate && container?.classList.contains('centered')
    ? container.getBoundingClientRect().height : null;
  if (advancedSearchMotion_) advancedSearchMotion_.cancel();
  advancedSearchMotion_ = null;
  if (closingHeight !== null) {
    container.style.setProperty('--advanced-search-closing-height', `${closingHeight}px`);
  } else if (!keepClosingLayout) {
    container?.style.removeProperty('--advanced-search-closing-height');
  }
  area.classList.toggle('is-layout-held', closingHeight !== null || keepClosingLayout);
  area.classList.toggle('is-closing', !open && shouldAnimate);
  if (!open && area.contains(document.activeElement)) document.getElementById('advancedToggleBtn')?.focus({ preventScroll: true });
  area.style.display = 'block';
  area.setAttribute('aria-hidden', open ? 'false' : 'true');
  area.inert = !open;
  setAdvancedToggleButtonState_(open);
  syncBookshelfCtaVisibility_();
  sizeAdvancedSearchPanel_();
  const finish = () => {
    area.style.display = open ? 'block' : 'none';
    area.classList.remove('is-revealing', 'is-closing', 'is-layout-held');
    container?.style.removeProperty('--advanced-search-closing-height');
    area.inert = !open;
    syncBookshelfCtaVisibility_();
  };
  if (!shouldAnimate) {
    finish();
    return;
  }
  const expanded = box();
  area.classList.add('is-revealing');
  area.inert = true;
  const animation = area.animate([from, open ? expanded : collapsed], { duration: 180, easing: 'ease-in-out', fill: 'both' });
  advancedSearchMotion_ = animation;
  animation.finished.then(() => {
    if (advancedSearchMotion_ !== animation) return;
    advancedSearchMotion_ = null;
    animation.cancel();
    finish();
  }).catch(() => {});
}

function setAdvancedToggleButtonState_(open) {
  const btn = document.getElementById('advancedToggleBtn');
  if (!btn) return;

  const label = btn.querySelector('.advanced-toggle-label') || btn.querySelector('span:last-child');
  btn.classList.toggle('active', Boolean(open));
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.setAttribute('title', open ? '絞り込みを閉じる' : '絞り込みを開く');
  if (label) {
    label.textContent = open ? '閉じる' : '絞り込み';
  }
}

function toggleAdvancedSearch() {
  const area = document.getElementById('advancedSearchArea');
  if (!area) return;

  const opening = !isAdvancedOpen();
  const more = document.getElementById('filterMore');
  let restoredPreview = false;
  if (opening) {
    advancedSearchSession_ = {
      form: getAdvancedSearchParams_(),
      preview: searchPreviewState_,
      filterMoreOpen: Boolean(more?.open)
    };
    if (more && getExtraFilterCount_()) more.open = true;
  } else {
    const session = advancedSearchSession_;
    advancedSearchSession_ = null;
    if (session) {
      hideAllSuggest();
      restoreSearchFormValues_(session.form);
      if (more) more.open = session.filterMoreOpen;
      if (searchPreviewState_ !== session.preview) {
        cancelPreviewCountRequest_();
        searchPreviewState_ = session.preview;
        restoredPreview = true;
      }
    }
  }
  setAdvancedSearchPanelOpen_(opening, true);
  syncSearchStatusPreviewFromForm_(restoredPreview && searchPreviewState_?.previewPending);
  if (restoredPreview) renderSearchStatus_();
}

function getExtraFilterCount_() {
  return ['detailTitle', 'detailYomi', 'detailAuthor', 'detailPublisher', 'detailReleasedFromYear', 'detailReleasedToYear']
    .filter(id => { const element = document.getElementById(id); return element && String(element.value || '').trim(); }).length;
}

function syncExtraFilterLabel_() {
  const more = document.getElementById('filterMore');
  const summary = more && more.querySelector('summary');
  if (!summary) return;
  const count = getExtraFilterCount_();
  summary.textContent = 'タイトル・著者・関係者・出版社・発売日' + (count ? `（${count}条件）` : '');
}

function closeAdvancedSearchPanel_() {
  advancedSearchSession_ = null;
  setAdvancedSearchPanelOpen_(false);
}

function restoreSearchFormValues_(values) {
  const endYear = document.getElementById('detailReleasedToYear');
  const endMonth = document.getElementById('detailReleasedToMonth');
  Object.entries(values).forEach(([key, value]) => {
    if (key === 'detailReleasedToYear' || key === 'detailReleasedToMonth') return;
    restoreSearchField_(document.getElementById(key), value);
  });
  syncReleasedRangeOptions_();
  if ('detailReleasedToYear' in values) restoreSearchField_(endYear, values.detailReleasedToYear);
  syncReleasedRangeOptions_();
  if (endMonth && 'detailReleasedToMonth' in values) endMonth.value = values.detailReleasedToMonth;
}

function syncBookshelfCtaVisibility_() {
  const bookshelfCta = document.querySelector('.bookshelf-cta-wrap');
  if (bookshelfCta) {
    bookshelfCta.style.display = isAdvancedSearchPanelVisible_() ? 'none' : '';
  }
  syncQuickBrowseRailVisibility_();
}

function isSensitiveQuickBrowseValue_(value) {
  return /18|成人|成年|アダルト|r-?18/i.test(String(value || ''));
}

function shouldExcludeQuickBrowseValue_(config, value) {
  if (config && config.genreKey === 'theme' && String(value || '').trim() === SENSITIVE_THEME_NAME) {
    return true;
  }
  return isSensitiveQuickBrowseValue_(value);
}

function shuffledCopy_(items) {
  const result = Array.isArray(items) ? items.slice() : [];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function getQuickBrowseCandidates_() {
  if (quickBrowseCandidateCache &&
      quickBrowseCandidateCache.options === ADVANCED_OPTIONS &&
      quickBrowseCandidateCache.counts === QUICK_BROWSE_COUNTS &&
      quickBrowseCandidateCache.index === PREVIEW_INDEX) {
    return quickBrowseCandidateCache.candidates;
  }

  const countsByCategory = new Map();
  const missingCategories = new Map();
  QUICK_BROWSE_CONFIG.forEach(({ genreKey }) => {
    const counts = QUICK_BROWSE_COUNTS && QUICK_BROWSE_COUNTS[genreKey];
    if (counts && typeof counts === 'object' && !Array.isArray(counts)) {
      countsByCategory.set(genreKey, new Map(Object.entries(counts)));
    } else {
      const emptyCounts = new Map();
      countsByCategory.set(genreKey, emptyCounts);
      missingCategories.set(genreKey, emptyCounts);
    }
  });

  if (missingCategories.size) {
    PREVIEW_INDEX.forEach(item => {
      if (isSensitiveSearchIndexItem_(item) || !item || !item.genres) return;
      missingCategories.forEach((counts, genreKey) => {
        const values = item.genres[genreKey];
        if (!Array.isArray(values)) return;
        for (const value of new Set(values)) {
          counts.set(value, (counts.get(value) || 0) + 1);
        }
      });
    });
  }

  const candidates = QUICK_BROWSE_CONFIG.map(config => {
    const values = Array.isArray(ADVANCED_OPTIONS[config.source])
      ? ADVANCED_OPTIONS[config.source].filter(value => hasDisplayValue_(value) && !shouldExcludeQuickBrowseValue_(config, value))
      : [];
    const counts = countsByCategory.get(config.genreKey);
    const hasMetadata = !missingCategories.has(config.genreKey);
    return values.map(value => ({
      config,
      value,
      count: Number(counts.get(hasMetadata ? String(value).trim() : value)) || 0
    })).filter(item => item.count > 0);
  }).filter(group => group.length);

  quickBrowseCandidateCache = {
    options: ADVANCED_OPTIONS,
    counts: QUICK_BROWSE_COUNTS,
    index: PREVIEW_INDEX,
    candidates
  };
  return candidates;
}

function buildQuickBrowseItems_() {
  const items = getQuickBrowseCandidates_().map(group => group[Math.floor(Math.random() * group.length)]);
  return shuffledCopy_(items);
}

function getQuickBrowseSignature_(items) {
  return Array.isArray(items)
    ? items.map(item => `${item.config && item.config.field ? item.config.field : ''}:${item.value}`).join('|')
    : '';
}

function syncQuickBrowseRailVisibility_() {
  const rail = document.getElementById('quickBrowseRail');
  if (!rail) return;

  const ready = rail.dataset.ready === 'true';
  rail.hidden = !ready || isAdvancedSearchPanelVisible_();
}

function renderQuickBrowseRail_(options) {
  const rail = document.getElementById('quickBrowseRail');
  const chips = document.getElementById('quickBrowseChips');
  if (!rail || !chips) return;

  const shouldAvoidSame = Boolean(options && options.avoidSame);
  let items = buildQuickBrowseItems_();
  let signature = getQuickBrowseSignature_(items);

  if (shouldAvoidSame && quickBrowseLastSignature && signature === quickBrowseLastSignature && items.length > 1) {
    for (let i = 0; i < 4 && signature === quickBrowseLastSignature; i++) {
      items = buildQuickBrowseItems_();
      signature = getQuickBrowseSignature_(items);
    }
  }

  chips.innerHTML = items.map(item => `
    <button
      type="button"
      class="quick-browse-chip"
      data-field="${escapeHtml(item.config.field)}"
      data-value="${escapeHtml(item.value)}"
      aria-label="${escapeHtml(item.config.label + ': ' + item.value + 'で開く')}"
    >
      <span class="quick-browse-chip-type">${escapeHtml(item.config.label)}</span>
      <span class="quick-browse-chip-value">${escapeHtml(item.value)}</span>
      <span class="quick-browse-chip-count">${escapeHtml(item.count)}冊</span>
    </button>
  `).join('');

  quickBrowseLastSignature = signature;
  rail.dataset.ready = items.length ? 'true' : 'false';
  syncQuickBrowseRailVisibility_();
}

function shuffleQuickBrowseRail_() {
  const rail = document.getElementById('quickBrowseRail');
  const button = document.getElementById('quickBrowseRefresh');

  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  }
  if (rail) rail.classList.add('is-refreshing');

  renderQuickBrowseRail_({ avoidSame: true });

  window.setTimeout(() => {
    if (rail) rail.classList.remove('is-refreshing');
    if (button) {
      button.disabled = false;
      button.setAttribute('aria-busy', 'false');
    }
  }, 180);
}

function applyQuickBrowseCondition_(field, value) {
  const select = document.getElementById(field);
  if (!select || !value) return;

  const hasOption = Array.from(select.options || []).some(option => option.value === value);
  if (!hasOption) return;

  clearSearchFormValuesForBrowse_();
  select.value = value;
  closeAdvancedSearchPanel_();
  syncSearchStatusPreviewFromForm_();
  rerunSearchWithParams_(getAdvancedSearchParams_(), 'この入口の棚を開いています');
}

function getGenreSearchField_(category) {
  switch (category) {
    case 'media':
      return 'detailMedia';
    case 'story':
      return 'detailStory';
    case 'theme':
      return 'detailTheme';
    case 'mood':
      return 'detailMood';
    case 'status':
      return 'detailStatus';
    default:
      return '';
  }
}

function getGenreCategoryLabel_(category) {
  switch (category) {
    case 'media':
      return '媒体';
    case 'story':
      return 'ストーリー';
    case 'theme':
      return '題材';
    case 'mood':
      return '雰囲気';
    case 'status':
      return '状況';
    default:
      return '条件';
  }
}

function closeActiveBookPopup_() {
  const overlay = document.getElementById('image-popup-overlay');
  if (!overlay || overlay.style.display === 'none') return;

  closeCoverFullscreen_();
  clearPopupTouchHandlers_();
  clearPopupNeighborDetailTimer_();
  clearPopupImagePrefetchTimer_();
  overlay.style.display = 'none';
  if (typeof setPopupModalOpen_ === 'function') {
    setPopupModalOpen_(false);
  } else {
    document.body.classList.remove('modal-open');
    if (typeof setShelfPopupPerformanceMode_ === 'function') setShelfPopupPerformanceMode_(false);
  }
  document.onkeydown = null;
  resumeBookDetailPrefetchQueue_();
}

function setDiscoverySource_(source) {
  discoverySource = source;
  const button = document.getElementById('backToDiscoverySourceBtn');
  if (!button) return;

  button.hidden = !source;
  if (source) {
    const label = button.querySelector('[data-discovery-back-label]') || button;
    label.textContent = source.viewMode === 'shelf' ? '元の棚に戻る' : '元の本に戻る';
  }
}

document.addEventListener('DOMContentLoaded', function() {
  const button = document.getElementById('backToDiscoverySourceBtn');
  if (button) button.addEventListener('click', returnToDiscoverySource_);
});

const DISCOVERY_POPUP_DISCLOSURES_ = [
  '.popup-summary',
  '.popup-book-bibliography',
  '.popup-discovery',
  '.popup-discovery-method'
];

function captureDiscoveryPopupDisclosures_() {
  const info = document.getElementById('image-popup-info');
  return DISCOVERY_POPUP_DISCLOSURES_.flatMap(selector => {
    const details = info?.querySelector(selector);
    return details ? [{ selector, open: details.open }] : [];
  });
}

function restoreDiscoveryPopupDisclosures_(disclosures) {
  const info = document.getElementById('image-popup-info');
  disclosures.forEach(({ selector, open }) => {
    const details = info?.querySelector(selector);
    if (details) details.open = open;
  });
}

function captureDiscoverySource_() {
  if (!Array.isArray(lastResult) || !isBookPopupOpen_() || isSeriesPopupOpen_() || !popupData[popupIndex]) return false;

  const viewMode = getCurrentViewMode_();
  const activeShelf = viewMode === 'shelf' && document.querySelector('.bookshelf-group.is-active');
  const strips = viewMode === 'shelf' ? Array.from(document.querySelectorAll('#result .bookshelf-strip')) : [];
  const opener = popupFocusReturn_;
  const openerStrip = opener && typeof opener.closest === 'function' ? opener.closest('.bookshelf-strip') : null;
  const resultOpeners = viewMode !== 'shelf'
    ? Array.from(document.querySelectorAll('#result .book-open-keyboard-surface, #result .search-series-card'))
    : [];
  const renderedCount = document.querySelector('#result > .card-view, #result > .list-view')?.childElementCount || 0;
  const filterMore = document.getElementById('filterMore');
  const viewToggle = document.getElementById('viewToggle');
  const form = {};
  SEARCH_CONDITION_KEYS.forEach(key => {
    const input = document.getElementById(key);
    if (input) form[key] = input.value;
  });
  setDiscoverySource_({
    result: lastResult,
    resultKind: lastResultKind,
    status: { ...searchStatusState, removingChipKey: '' },
    preview: searchPreviewState_,
    advancedSession: advancedSearchSession_,
    viewMode,
    immersive: isShelfImmersiveMode,
    activeShelfId: activeShelf ? activeShelf.id : '',
    shelfScroll: strips.map(strip => strip.scrollLeft),
    openerStripIndex: strips.indexOf(openerStrip),
    openerBookIndex: opener?.dataset?.shelfBookIndex,
    resultOpenerIndex: resultOpeners.indexOf(opener),
    renderedCount,
    showViewToggle: viewToggle ? viewToggle.style.display : '',
    scrollY: popupReturnScrollY,
    form,
    advancedOpen: isAdvancedOpen(),
    filterMoreOpen: Boolean(filterMore && filterMore.open),
    popup: {
      data: popupData,
      index: popupIndex,
      context: popupSeriesContext,
      similarSession: popupSimilarSession_,
      disclosures: captureDiscoveryPopupDisclosures_(),
      scroll: similarPopupScroll_()
    }
  });
  return true;
}

function restoreDiscoveryPosition_(source, isRestoreCurrent) {
  const renderRunId = resultRenderRunId;
  const isRenderedViewCurrent = () => isRestoreCurrent() && resultRenderRunId === renderRunId;

  const targetY = Math.max(0, Number(source.scrollY) || 0);
  function reopenBook_() {
    if (!isRenderedViewCurrent()) return;
    if (source.activeShelfId && document.getElementById(source.activeShelfId)) {
      syncActiveShelfNavigation_(source.activeShelfId);
    }

    let opener;
    if (source.openerStripIndex >= 0) {
      const strip = document.querySelectorAll('#result .bookshelf-strip')[source.openerStripIndex];
      opener = strip && Array.from(strip.querySelectorAll('[data-shelf-book-index]')).find(
        book => book.dataset.shelfBookIndex === source.openerBookIndex
      ) || strip;
    } else if (source.resultOpenerIndex >= 0) {
      opener = document.querySelectorAll('#result .book-open-keyboard-surface, #result .search-series-card')[source.resultOpenerIndex];
    }
    const original = source.popup;
    popupSimilarSession_ = original.similarSession;
    showPopup(original.data[original.index], original.index, original.data, original.context);
    if (opener) popupFocusReturn_ = opener;
    restoreDiscoveryPopupDisclosures_(original.disclosures);
    restoreSimilarPopupScroll_(original.scroll);
    document.getElementById('image-popup-close')?.focus({ preventScroll: true });
  }
  window.requestAnimationFrame(function() {
    if (!isRenderedViewCurrent()) return;
    if (source.viewMode === 'shelf') {
      document.querySelectorAll('#result .bookshelf-strip').forEach((strip, index) => {
        strip.scrollLeft = source.shelfScroll[index] || 0;
      });
    }
    window.scrollTo({ top: targetY, behavior: 'instant' });
    // Reattach the originating book before the detail modal pauses shelf rendering.
    if (source.viewMode === 'shelf' && refreshShelfWindow_) refreshShelfWindow_();
    window.requestAnimationFrame(reopenBook_);
  });
}

function returnToDiscoverySource_() {
  const source = discoverySource;
  if (!source) return;

  const generation = beginResultRequest_();
  closeActiveBookPopup_();
  const popupGeneration = popupSeriesRequestGeneration_;
  const isRestoreCurrent = () => isCurrentResultRequest_(generation) &&
    popupSeriesRequestGeneration_ === popupGeneration && !isBookPopupOpen_();
  const restorePosition = () => restoreDiscoveryPosition_(source, isRestoreCurrent);
  hideAllSuggest();
  restoreSearchFormValues_(source.form);
  syncSearchInputClearButtons_();
  setAdvancedSearchPanelOpen_(source.advancedOpen);
  advancedSearchSession_ = source.advancedSession;
  const filterMore = document.getElementById('filterMore');
  if (filterMore) filterMore.open = source.filterMoreOpen;
  syncExtraFilterLabel_();
  syncBookshelfCtaVisibility_();

  applyResultViewMode_(source.viewMode);
  isShelfImmersiveMode = source.immersive;
  const viewToggle = document.getElementById('viewToggle');
  if (viewToggle) viewToggle.style.display = source.showViewToggle;
  lastResult = source.result;
  lastResultKind = source.resultKind;
  searchStatusState = source.status;
  searchPreviewState_ = source.preview;
  if (source.viewMode === 'shelf' || !source.result.length) {
    showResult(lastResult);
    restorePosition();
  } else {
    showResult(lastResult, null, {
      minimumRendered: source.renderedCount,
      isCurrent: isRestoreCurrent,
      onMinimumRendered: restorePosition
    });
  }
  renderSearchStatus_();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();
  if (searchPreviewState_?.previewPending) syncSearchStatusPreviewFromForm_(true);
}

function applyGenreChipSearch_(field, value) {
  const select = document.getElementById(field);
  if (!select || !value) return;

  const hasOption = Array.from(select.options || []).some(option => option.value === value);
  if (!hasOption) return;

  const keepDiscoverySource = captureDiscoverySource_();
  closeActiveBookPopup_();
  clearSearchFormValuesForBrowse_();
  select.value = value;
  closeAdvancedSearchPanel_();
  syncSearchStatusPreviewFromForm_();
  rerunSearchWithParams_(getAdvancedSearchParams_(), `${value} の棚をたどっています`, keepDiscoverySource);
}

function normalizeBookMetadataSearchValue_(field, value) {
  const rawValue = String(value || '').trim();
  if (String(field || '') !== 'detailAuthor' || !rawValue) return rawValue;

  const normalized = rawValue
    .replace(/\s*[\/／]\s*(?:著|原作|作画|漫画|脚本|監修|編|編集|著者).*$/, '')
    .replace(/\s+\d{4}年?\s*[-‐‑‒–—−]\s*$/, '')
    .trim();
  return normalized || rawValue;
}

function applyBookMetadataSearch_(field, value) {
  const config = {
    detailAuthor: '著者・関係者',
    detailPublisher: '出版社'
  }[String(field || '')];
  const normalizedValue = normalizeBookMetadataSearchValue_(field, value);
  const input = document.getElementById(field);
  if (!config || !input || !normalizedValue) return;

  if (field === 'detailPublisher') {
    const hasOption = Array.from(input.options || [])
      .some(option => option.value === normalizedValue);
    if (!hasOption) return;
  }

  const keepDiscoverySource = captureDiscoverySource_();
  closeActiveBookPopup_();
  clearSearchFormValuesForBrowse_();
  input.value = normalizedValue;
  closeAdvancedSearchPanel_();
  syncSearchStatusPreviewFromForm_();
  rerunSearchWithParams_(
    getAdvancedSearchParams_(),
    `${config}「${normalizedValue}」の棚をたどっています`,
    keepDiscoverySource
  );
}

function clearAdvancedFields() {
  const ids = [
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

  ids.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.value = '';
  });

  syncReleasedRangeOptions_();
  syncSearchInputClearButtons_();
}

function clearSearchConditions() {
  document.getElementById('keyword').value = '';
  clearAdvancedFields();
  hideAllSuggest();
  syncSearchStatusPreviewFromForm_();
}

function clearSearchFormValuesForBrowse_() {
  if (typeof hideAllSuggest === 'function') hideAllSuggest();

  const keywordEl = document.getElementById('keyword');
  if (keywordEl) keywordEl.value = '';

  [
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
  ].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });

  if (typeof syncReleasedRangeOptions_ === 'function') {
    syncReleasedRangeOptions_();
  }
  syncSearchInputClearButtons_();
}

function getSearchStatusElements_() {
  return {
    area: document.getElementById('searchStatusArea'),
    count: document.getElementById('searchStatusCount'),
    chips: document.getElementById('searchStatusChips'),
    note: document.getElementById('searchStatusLibrarianNote')
  };
}

function getSearchStatusModeClass_(mode) {
  if (mode === 'random') return 'is-random';
  if (mode === 'shelf') return 'is-shelf';
  if (mode === 'result') return 'is-result';
  if (mode === 'notice') return 'is-notice';
  return 'is-preview';
}

function getAdvancedSearchParams_() {
  return {
    keyword: document.getElementById('keyword').value || '',
    detailTitle: document.getElementById('detailTitle').value || '',
    detailYomi: document.getElementById('detailYomi').value || '',
    detailAuthor: document.getElementById('detailAuthor').value || '',
    detailPublisher: document.getElementById('detailPublisher').value || '',
    detailMedia: document.getElementById('detailMedia').value || '',
    detailStory: document.getElementById('detailStory').value || '',
    detailTheme: document.getElementById('detailTheme').value || '',
    detailMood: document.getElementById('detailMood').value || '',
    detailStatus: document.getElementById('detailStatus').value || '',
    detailReleasedFromYear: document.getElementById('detailReleasedFromYear').value || '',
    detailReleasedFromMonth: document.getElementById('detailReleasedFromMonth').value || '',
    detailReleasedToYear: document.getElementById('detailReleasedToYear').value || '',
    detailReleasedToMonth: document.getElementById('detailReleasedToMonth').value || ''
  };
}


function getEffectiveSearchParams_() {
  const params = getAdvancedSearchParams_();
  if (isAdvancedOpen() || hasAnyAdvancedCondition_(params)) return params;

  return {
    keyword: params.keyword,
    detailTitle: '',
    detailYomi: '',
    detailAuthor: '',
    detailPublisher: '',
    detailMedia: '',
    detailStory: '',
    detailTheme: '',
    detailMood: '',
    detailStatus: '',
    detailReleasedFromYear: '',
    detailReleasedFromMonth: '',
    detailReleasedToYear: '',
    detailReleasedToMonth: ''
  };
}


function formatReleasedChipPart_(year, month) {
  if (!year) return '';
  return month ? `${year}年${Number(month)}月` : `${year}年`;
}

function buildReleasedChipLabel_(params) {
  const fromYear = params.detailReleasedFromYear || '';
  const fromMonth = params.detailReleasedFromMonth || '';
  const toYear = params.detailReleasedToYear || '';
  const toMonth = params.detailReleasedToMonth || '';

  if (!fromYear && !toYear) return '';

  const fromLabel = formatReleasedChipPart_(fromYear, fromMonth);
  const toLabel = formatReleasedChipPart_(toYear, toMonth);

  if (fromYear && toYear) {
    return `${fromLabel}〜${toLabel}`;
  }
  if (fromYear) {
    return `${fromLabel}以降`;
  }
  return `${toLabel}以前`;
}

function normalizeReleasedYmClient_(year, month, isFrom) {
  if (!year) return 0;
  const value = `${year}-${month || (isFrom ? '01' : '12')}`.trim().normalize('NFKC');
  const match = value.match(/^(\d{4})-(\d{2})$/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return 0;
  return Number(match[1]) * 100 + Number(match[2]);
}

function toggleMonthEnabled_(yearId, monthId) {
  const year = document.getElementById(yearId);
  const month = document.getElementById(monthId);
  if (!year || !month) return;

  const hasYear = Boolean(year.value);
  month.disabled = !hasYear;

  if (!hasYear) {
    month.value = '';
  }
}

function buildSearchStatusChips_(mode, params) {
  const chips = [];

  if (mode === 'normal') {
    if (params.keyword) {
      chips.push({
        key: 'keyword',
        value: params.keyword,
        labelPrefix: '検索',
        label: params.keyword,
        className: '',
        removable: true
      });
    }
    return chips;
  }

  if (mode === 'random') {
    chips.push({
      key: 'random',
      value: 'random',
      label: 'おまかせ10冊',
      className: 'random',
      removable: false
    });
    return chips;
  }

  if (mode === 'shelf') {
    chips.push({
      key: 'shelf',
      value: 'all',
      label: '本棚全体',
      className: 'shelf',
      removable: false
    });

    if (params && params.source === 'cache') {
      chips.push({
        key: 'bookshelfCache',
        value: 'cache',
        label: '端末保存から表示',
        className: 'cache',
        removable: false
      });
      if (params.refreshing) {
        chips.push({
          key: 'bookshelfRefreshing',
          value: 'refreshing',
          label: '更新中',
          className: 'sync',
          removable: false
        });
      }
      if (params.refreshFailed) {
        chips.push({
          key: 'bookshelfRefreshFailed',
          value: 'refreshFailed',
          label: '通信復帰後に更新',
          className: 'warning',
          removable: false
        });
      }
    } else if (params && params.source === 'network') {
      chips.push({
        key: 'bookshelfNetwork',
        value: 'network',
        label: '更新済み',
        className: 'sync',
        removable: false
      });
    }
    return chips;
  }

  if (mode !== 'advanced') return chips;

  if (params.keyword) {
    chips.push({
      key: 'keyword',
      value: params.keyword,
      labelPrefix: '検索',
      label: params.keyword,
      className: '',
      removable: true
    });
  }
  if (params.detailTitle) {
    chips.push({
      key: 'detailTitle',
      value: params.detailTitle,
      labelPrefix: 'タイトル',
      label: params.detailTitle,
      className: '',
      removable: true
    });
  }
  if (params.detailYomi) {
    chips.push({
      key: 'detailYomi',
      value: params.detailYomi,
      labelPrefix: '読み',
      label: params.detailYomi,
      className: '',
      removable: true
    });
  }
  if (params.detailAuthor) {
    chips.push({
      key: 'detailAuthor',
      value: params.detailAuthor,
      labelPrefix: '著者・関係者',
      label: params.detailAuthor,
      className: '',
      removable: true
    });
  }
  if (params.detailPublisher) {
    chips.push({
      key: 'detailPublisher',
      value: params.detailPublisher,
      labelPrefix: '出版社',
      label: params.detailPublisher,
      className: '',
      removable: true
    });
  }
  if (params.detailMedia) {
    chips.push({
      key: 'detailMedia',
      value: params.detailMedia,
      labelPrefix: '媒体',
      label: params.detailMedia,
      className: 'media',
      removable: true
    });
  }
  if (params.detailStory) {
    chips.push({
      key: 'detailStory',
      value: params.detailStory,
      labelPrefix: 'ストーリー',
      label: params.detailStory,
      className: '',
      removable: true
    });
  }
  if (params.detailTheme) {
    chips.push({
      key: 'detailTheme',
      value: params.detailTheme,
      labelPrefix: '題材',
      label: params.detailTheme,
      className: '',
      removable: true
    });
  }
  if (params.detailMood) {
    chips.push({
      key: 'detailMood',
      value: params.detailMood,
      labelPrefix: '雰囲気',
      label: params.detailMood,
      className: '',
      removable: true
    });
  }
  if (params.detailStatus) {
    chips.push({
      key: 'detailStatus',
      value: params.detailStatus,
      labelPrefix: '状況',
      label: params.detailStatus,
      className: '',
      removable: true
    });
  }

  const releasedLabel = buildReleasedChipLabel_(params);
  if (releasedLabel) {
    chips.push({
      key: 'detailReleased',
      value: releasedLabel,
      labelPrefix: '発売',
      label: releasedLabel,
      className: '',
      removable: true
    });
  }

  return chips;
}

function isPwaShell_() {
  return Boolean(window.ShumiLibraryPwa && window.ShumiLibraryPwa.isPwaShell);
}

function getSearchStatusCountText_(status = searchPreviewState_ || searchStatusState) {
  if (status.removingChipKey) return '';
  const hasConditions = status.chips.length > 0;

  if (status.message) {
    return status.message;
  }

  if (status.mode === 'random') return savedSearchCount_(lastResult) || status.resultCount + '冊を選びました';
  if (status.mode === 'shelf') return savedSearchCount_(lastResult) || '全' + status.resultCount + '冊を表示中';
  if (status.mode === 'result') {
    const savedCount = savedSearchCount_(lastResult);
    if (savedCount) return savedCount;
    if (!status.resultCount) return '該当する本はありません';
    if (status.seriesGroupCount > 0) {
      return `${status.seriesGroupCount}シリーズ・${status.resultCount}冊`;
    }
    return status.resultCount + '冊見つかりました';
  }

  if (!hasConditions) return '検索前';

  const hasAppliedResult = ['result', 'random', 'shelf'].includes(searchStatusState.mode);
  if (status.previewPending) {
    if (hasAppliedResult) return '変更後の該当冊数を確認中';
    return '件数を確認中';
  }

  if (status.previewReady) {
    if (hasAppliedResult) return `変更後の該当冊数は${status.previewCount}冊`;
    return status.previewCount === 0 ? 'この条件に合う本はありません' : '該当する本は' + status.previewCount + '冊です';
  }

  if (status.previewUnavailable) {
    if (hasAppliedResult) return '変更後の該当冊数を確認できませんでした';
    return '件数を確認できませんでした';
  }

  return '検索前';
}

function getSearchStatusLibrarianNote_(status = searchPreviewState_ || searchStatusState) {
  if (status.removingChipKey) {
    return getPwaLibrarianText_('spinner.label.refine', '条件を外して並べ直しています');
  }
  if (!status.resultCount) return '';
  const scene = status.mode === 'result' ? status.discovery : status.mode;
  if (!['random', 'shelf', 'browse'].includes(scene)) return '';
  return getPwaLibrarianText_('status.note.' + scene, '', { view: status.librarianView });
}

function renderSearchStatus_() {
  const els = getSearchStatusElements_();
  if (!els.area || !els.count || !els.chips) return;
  const status = searchPreviewState_ || searchStatusState;

  if (!status.visible) {
    els.area.hidden = true;
    els.area.classList.remove('is-preview', 'is-result', 'is-random', 'is-shelf', 'is-notice');
    els.count.textContent = '';
    els.count.classList.remove('loading-dots');
    els.chips.innerHTML = '';
    if (els.note) els.note.textContent = '';
    els.area.classList.remove('has-librarian-note');
    return;
  }

  els.area.hidden = false;
  els.area.classList.remove('is-preview', 'is-result', 'is-random', 'is-shelf', 'is-notice');
  els.area.classList.add(getSearchStatusModeClass_(status.mode));
  els.count.textContent = getSearchStatusCountText_(status);
  els.count.classList.toggle('loading-dots', Boolean(status.previewPending));

  const librarianNote = getSearchStatusLibrarianNote_(status);
  if (els.note && els.note.textContent !== librarianNote) {
    els.note.textContent = librarianNote;
  }
  els.area.classList.toggle('has-librarian-note', Boolean(librarianNote));

  const chipCount = status.chips.length;
  const removableChipCount = status.chips.filter(chip =>
    chip.removable && chip.key !== status.removingChipKey
  ).length;
  els.area.classList.toggle('has-condition-stack', chipCount > 1 || Boolean(librarianNote));
  els.chips.setAttribute(
    'aria-label',
    chipCount > 0 ? (searchPreviewState_ ? '検索前の絞り込み条件' : '現在の絞り込み条件') : '検索状態'
  );

  els.chips.innerHTML = status.chips.map(chip => {
    const isRemoving = Boolean(chip.key && chip.key === status.removingChipKey);
    const canRemoveChip = chip.removable && (isRemoving || removableChipCount > 1);
    const classNames = ['search-status-chip'];
    if (chip.className) classNames.push(chip.className);
    if (canRemoveChip) classNames.push('removable');
    if (isRemoving) classNames.push('is-removing');

    const visibleLabel = chip.labelPrefix
      ? `${chip.labelPrefix}: ${chip.label || ''}`
      : (chip.label || '');
    const chipLabelHtml = chip.labelPrefix ? `
        <span class="search-status-chip-key">${escapeHtml(chip.labelPrefix)}</span>
        <span class="search-status-chip-value">${escapeHtml(chip.label || '')}</span>
      ` : `<span class="search-status-chip-value">${escapeHtml(chip.label || '')}</span>`;

    const removeButton = canRemoveChip ? `
      <button
        type="button"
        class="search-status-chip-remove"
        data-action="remove-chip"
        data-key="${escapeHtml(chip.key || '')}"
        aria-label="${escapeHtml(visibleLabel + ' を削除')}"
        title="${escapeHtml(visibleLabel + ' を外す')}"
        ${isRemoving ? 'disabled' : ''}
      >${uiIcon_('close', 'ui-icon-inline')}</button>
    ` : '';

    return `
      <span
        class="${classNames.join(' ')}"
        data-key="${escapeHtml(chip.key || '')}"
        data-value="${escapeHtml(chip.value || '')}"
      >
        <span class="search-status-chip-label">${chipLabelHtml}</span>
        ${removeButton}
      </span>
    `;
  }).join('');

  if (status.mode === 'random') {
    const rerollBusyAttrs = isRandomBooksLoading ? 'disabled aria-busy="true"' : 'aria-busy="false"';
    els.chips.insertAdjacentHTML('beforeend', `
      <button
        type="button"
        class="search-status-reroll"
        data-action="random-reroll"
        aria-label="おまかせで別の10冊を表示"
        title="おまかせ10冊をもう一度"
        ${rerollBusyAttrs}
      >${uiIcon_('shuffle', 'ui-icon-inline')}<span>もう一度ひく</span></button>
    `);
  }
}

function setRandomRerollLoading_(loading) {
  const rerollBtn = document.querySelector('.search-status-reroll');
  if (!rerollBtn) return;

  rerollBtn.disabled = Boolean(loading);
  rerollBtn.setAttribute('aria-busy', loading ? 'true' : 'false');
}

function showSearchStatusResult_(mode, resultCount, params, discovery) {
  const hasNewDraft = Boolean(searchPreviewState_) || (submittedSearchParams_ &&
    getSearchParamsKey_(getEffectiveSearchParams_()) !== getSearchParamsKey_(submittedSearchParams_));
  cancelPreviewCountRequest_();
  searchPreviewState_ = null;
  submittedSearchParams_ = null;
  if (searchStatusState.librarianView?.request !== resultRequestGeneration) {
    searchStatusState.librarianView = { request: resultRequestGeneration };
  }
  searchStatusState.discovery = discovery;
  searchStatusState.visible = true;
  searchStatusState.mode = mode === 'random' || mode === 'shelf' ? mode : 'result';
  searchStatusState.resultCount = Array.isArray(resultCount) ? resultCount.length : Number(resultCount) || 0;
  searchStatusState.chips = buildSearchStatusChips_(mode, params || {});
  searchStatusState.params = searchStatusState.mode === 'result' ? normalizeSearchParams_(params) : null;
  searchStatusState.removingChipKey = '';
  searchStatusState.message = '';
  searchStatusState.seriesGroupCount = searchStatusState.mode === 'result' && currentSearchResultPresentationStats
    ? Number(currentSearchResultPresentationStats.seriesGroupCount || 0)
    : 0;
  renderSearchStatus_();
  if (hasNewDraft) syncSearchStatusPreviewFromForm_();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();
}

function showSearchStatusNotice_(message) {
  hideSearchStatus_();
  searchStatusState.visible = true;
  searchStatusState.mode = 'notice';
  searchStatusState.message = message || '';
  renderSearchStatus_();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_('focus-search');
}

function getLibrarianNoticeText_(message) {
  if (message === '検索語を入力してください') {
    return getPwaLibrarianText_('notice.keywordRequired', message);
  }
  if (message === '検索条件を入力してください') {
    return getPwaLibrarianText_('notice.conditionsRequired', message);
  }
  return message;
}

function hideSearchStatus_() {
  cancelPreviewCountRequest_();
  searchPreviewState_ = null;
  submittedSearchParams_ = null;
  searchStatusState.visible = false;
  searchStatusState.mode = 'none';
  searchStatusState.resultCount = 0;
  searchStatusState.chips = [];
  searchStatusState.removingChipKey = '';
  searchStatusState.message = '';
  searchStatusState.seriesGroupCount = 0;
  searchStatusState.params = null;
  renderSearchStatus_();
}

function countPreviewMatches_(params) {
  if (isPwaShell_()) {
    const manager = window.ShumiLibraryLocalIndex;
    return manager && typeof manager.countMatches === 'function'
      ? manager.countMatches(buildPreviewCountArgs_(params))
      : null;
  }
  if (!PREVIEW_INDEX_READY || !Array.isArray(PREVIEW_INDEX)) return null;

  const criteria = buildClientSearchCriteria_(params);
  let count = 0;

  for (let i = 0; i < PREVIEW_INDEX.length; i++) {
    if (matchesSearchCriteria_(PREVIEW_INDEX[i], criteria)) {
      count++;
    }
  }

  return count;
}


function getSearchParamsKey_(params) {
  return JSON.stringify(normalizeSearchParams_(params));
}

function buildPreviewCountArgs_(params) {
  const p = normalizeSearchParams_(params);
  return [p.keyword, p.detailTitle, p.detailYomi, p.detailAuthor, p.detailPublisher,
    p.detailStory, p.detailTheme, p.detailMood, p.detailStatus, p.detailReleasedFromYear,
    p.detailReleasedFromMonth, p.detailReleasedToYear, p.detailReleasedToMonth, p.detailMedia];
}

function cancelPreviewCountRequest_() {
  PREVIEW_COUNT_REQUEST_SEQ++;
  if (PREVIEW_COUNT_DEBOUNCE_TIMER !== null) clearTimeout(PREVIEW_COUNT_DEBOUNCE_TIMER);
  PREVIEW_COUNT_DEBOUNCE_TIMER = null;
}

function requestAuthoritativePreviewCount_(preview, params) {
  cancelPreviewCountRequest_();
  const requestSeq = PREVIEW_COUNT_REQUEST_SEQ;

  function isCurrent_() {
    return requestSeq === PREVIEW_COUNT_REQUEST_SEQ && searchPreviewState_ === preview &&
      getSearchParamsKey_(getEffectiveSearchParams_()) === preview.paramsKey;
  }
  function finish_(count) {
    if (!isCurrent_()) return;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      fail_(new Error('Invalid preview count'));
      return;
    }
    preview.previewCount = count;
    preview.previewReady = true;
    preview.previewPending = false;
    renderSearchStatus_();
  }
  function fail_(err) {
    if (!isCurrent_()) return;
    console.warn('countPreviewMatchesAuthoritative failed:', err);
    preview.previewPending = false;
    preview.previewUnavailable = true;
    renderSearchStatus_();
  }
  function requestRemote_() {
    if (!isCurrent_()) return;
    google.script.run.withSuccessHandler(finish_).withFailureHandler(fail_)
      .countPreviewMatchesAuthoritative(...buildPreviewCountArgs_(params));
  }
  function useLocal_() {
    if (!isCurrent_()) return true;
    const count = countPreviewMatches_(params);
    if (count === null) return false;
    finish_(count);
    return true;
  }

  PREVIEW_COUNT_DEBOUNCE_TIMER = setTimeout(function() {
    PREVIEW_COUNT_DEBOUNCE_TIMER = null;
    try {
      if (useLocal_()) return;
      const manager = window.ShumiLibraryLocalIndex;
      if (isPwaShell_() && manager && typeof manager.whenReadyForSearch === 'function') {
        Promise.resolve(manager.whenReadyForSearch()).then(function() {
          try { if (!useLocal_()) requestRemote_(); } catch (err) { fail_(err); }
        }, requestRemote_);
      } else {
        requestRemote_();
      }
    } catch (err) { fail_(err); }
  }, 250);
}

function syncSearchStatusPreviewFromForm_(refresh) {
  syncSearchInputClearButtons_();
  syncExtraFilterLabel_();
  if (refresh && advancedSearchSession_) advancedSearchSession_.preview = null;

  const params = normalizeSearchParams_(getEffectiveSearchParams_());
  const paramsKey = getSearchParamsKey_(params);
  const hasConditions = hasAnySearchCondition_(params);
  const appliedParams = searchStatusState.params;
  if ((appliedParams ? paramsKey === getSearchParamsKey_(appliedParams) : !hasConditions) ||
      (submittedSearchParams_ && paramsKey === getSearchParamsKey_(submittedSearchParams_))) {
    if (!searchPreviewState_) return;
    cancelPreviewCountRequest_();
    searchPreviewState_ = null;
    renderSearchStatus_();
    return;
  }

  if (!refresh && searchPreviewState_?.paramsKey === paramsKey) return;
  const mode = hasAnyAdvancedCondition_(params) ? 'advanced' : 'normal';
  const preview = {
    mode,
    paramsKey,
    visible: true,
    chips: buildSearchStatusChips_(mode, params),
    message: hasConditions ? '' : '条件の変更は未反映',
    previewCount: null,
    previewReady: false,
    previewPending: hasConditions,
    previewUnavailable: false
  };
  searchPreviewState_ = preview;
  renderSearchStatus_();
  if (hasConditions) requestAuthoritativePreviewCount_(preview, params);
  else cancelPreviewCountRequest_();
}

function hasAnySearchCondition_(params) {
  if (!params) return false;
  const normalized = normalizeSearchParams_(params);
  return SEARCH_CONDITION_KEYS.some(key => {
    if (key === 'detailReleasedFromMonth' || key === 'detailReleasedToMonth') return false;
    return Boolean(normalized[key]);
  });
}

function hasAnyAdvancedCondition_(params) {
  if (!params) return false;
  const normalized = normalizeSearchParams_(params);
  return ADVANCED_SEARCH_CONDITION_KEYS.some(key => {
    if (key === 'detailReleasedFromMonth' || key === 'detailReleasedToMonth') return false;
    return Boolean(normalized[key]);
  });
}

function clearPendingSearchChip_() {
  const key = searchStatusState.removingChipKey;
  if (!key) return;
  searchStatusState.chips = searchStatusState.chips.filter(chip => chip.key !== key);
  searchStatusState.removingChipKey = '';
}

function beginResultRequest_(kind, keepDiscoverySource) {
  pwaSearchPerf_('cancelSearch', 'superseded');
  // Opening a room over Home leaves the search draft and its count active.
  if (kind !== 'room') {
    cancelPreviewCountRequest_();
    submittedSearchParams_ = null;
    if (searchPreviewState_) {
      searchPreviewState_ = null;
      renderSearchStatus_();
    }
  }
  resultRequestGeneration += 1;
  if (!keepDiscoverySource && discoverySource) setDiscoverySource_(null);
  if (kind === 'search') pwaSearchPerf_('startSearch', resultRequestGeneration);
  cancelShelfJump_();
  clearPendingSearchChip_();
  isRandomBooksLoading = false;
  setRandomRerollLoading_(false);
  return resultRequestGeneration;
}

function isCurrentResultRequest_(generation) {
  return generation === resultRequestGeneration;
}

// A discovery return may restore the original array after a different query.
// Keep the label with that array, never with the last network request.
const savedSearchSources_ = new WeakMap();

// Only wait for a pending IndexedDB read. Never wait on the network to
// display a saved view, and never let a late read replace another request.
function afterBrowseIndexLoad_(generation, action) {
  const manager = window.ShumiLibraryLocalIndex;
  if (!manager?.getBrowseSnapshot || manager.isReady() || !manager.isSupported()) {
    action();
    return;
  }
  let pending = true;
  function finish() {
    if (!pending) return;
    pending = false;
    window.clearTimeout(timer);
    if (isCurrentResultRequest_(generation)) action();
  }
  const timer = window.setTimeout(finish, 250);
  Promise.resolve().then(() => manager.whenLoaded()).then(finish, finish);
}

function readBrowseSnapshot_(kind, options) {
  let snapshot;
  try {
    snapshot = window.ShumiLibraryLocalIndex?.getBrowseSnapshot?.(kind, options);
  } catch (error) {
    console.warn('Saved view unavailable; using the usual API', error);
  }
  if (!snapshot) return null;
  const data = snapshot.data;
  if (!snapshot.checked) return data;
  const source = { kind, status: snapshot.offline ? 'offline' : 'checking', checked: snapshot.checked };
  const books = kind === 'inventory' ? data.issues.map(issue => issue.sourceBook) : data;
  savedSearchSources_.set(data, source);
  books.forEach(book => savedSearchSources_.set(book, source));
  snapshot.checked.then(function() {
    if (!snapshot.offline) source.status = snapshot.state();
    if (source.status === 'same') {
      savedSearchSources_.delete(data);
      books.forEach(book => savedSearchSources_.delete(book));
    }
    // Preserve the user's selection, filter, scroll and open dialogs. Only
    // the label and confirmed cover policy change in an already open view.
    if (lastResult !== data || !['shelf', 'random'].includes(kind) || lastResultKind !== kind) return;
    if (!searchPreviewState_ && searchStatusState.mode === kind) {
      const count = document.getElementById('searchStatusCount');
      if (count) count.textContent = getSearchStatusCountText_();
    }
    if (kind === 'random' && source.status === 'same') syncSearchResultBookDetailPrefetch_(books, kind);
  });
  return data;
}

function savedBrowseNote_(source) {
  if (source.status === 'checking') return '更新確認中';
  if (source.status === 'offline') return 'オフライン';
  if (source.status === 'updated') return '更新あり・開き直すと反映';
  return '更新を確認できません';
}

function showSavedBrowseNote_(element, data) {
  const source = savedSearchSources_.get(data);
  if (!element || !source) return;
  const note = document.createElement('div');
  note.className = 'saved-browse-note';
  note.setAttribute('role', 'status');
  note.textContent = '端末の保存分・' + savedBrowseNote_(source);
  element.appendChild(note);
  source.checked.then(function() {
    if (source.status === 'same') note.remove();
    else note.textContent = '端末の保存分・' + savedBrowseNote_(source);
  });
}

function savedSearchCount_(books) {
  const saved = savedSearchSources_.get(books);
  if (!saved) return '';
  if (saved.kind) return '保存分 ' + books.length + '冊・' + savedBrowseNote_(saved);
  const suffix = saved.status === 'checking' ? '更新確認中'
    : saved.status === 'updated' ? '再検索で最新に' : '更新を確認できません';
  return '保存分 ' + books.length + '冊・' + suffix;
}

function watchSavedSearch_(saved, books, generation, params) {
  const key = getSearchParamsKey_(params);
  const viewMode = getCurrentViewMode_();
  const jump = shelfJumpGeneration;
  const source = { status: 'checking', checked: saved.checked };
  savedSearchSources_.set(books, source);
  books.forEach(book => savedSearchSources_.set(book, source));

  saved.checked.then(function() {
    source.status = saved.state();
    if (source.status === 'same') {
      savedSearchSources_.delete(books);
      books.forEach(book => savedSearchSources_.delete(book));
    }
    if (lastResult !== books || lastResultKind !== 'search' || searchStatusState.mode !== 'result') return;

    // Keep the user's place if they have already interacted with this screen.
    // A changed index is then available to the next explicit search.
    const ownsScreen = isCurrentResultRequest_(generation) &&
      getSearchParamsKey_(searchStatusState.params) === key;
    if (source.status === 'updated' && ownsScreen && !searchPreviewState_ &&
        !advancedSearchSession_ && getSearchParamsKey_(getEffectiveSearchParams_()) === key &&
        viewMode === getCurrentViewMode_() && jump === shelfJumpGeneration &&
        !window.scrollY && !document.getElementById('result')?.contains?.(document.activeElement) &&
        !['modal-open', 'shelf-room-map-modal-open', 'cover-fullscreen-open', 'pwa-settings-open']
          .some(name => document.body.classList.contains(name))) {
      const updated = saved.searchAgain();
      lastResult = updated;
      searchStatusState.resultCount = updated.length;
      showResult(updated);
      return;
    }
    // Do not rebuild the chips, move focus or reset an edited draft.
    if (!searchPreviewState_ && !searchStatusState.removingChipKey) {
      const count = document.getElementById('searchStatusCount');
      if (count) count.textContent = getSearchStatusCountText_();
    }
    if (source.status === 'same' && ownsScreen) syncSearchResultBookDetailPrefetch_(books, 'search');
  });
}

function searchResultHandler_(generation, mode, params, discovery, beforeShow) {
  function receive(data, info) {
    if (!isCurrentResultRequest_(generation)) return;
    if (beforeShow) beforeShow();
    lastResultKind = 'search';
    lastResult = data;
    if (info?.savedSearch) watchSavedSearch_(info.savedSearch, data, generation, params);
    showResult(data, pwaSearchPerf_('getSearch', generation));
    showSearchStatusResult_(mode, data.length, params, discovery);
  }
  receive.acceptsSavedSearch = () => isCurrentResultRequest_(generation);
  return receive;
}

function rerunSearchWithParams_(params, loadingMessage, keepDiscoverySource, removingChipKey) {
  syncSearchInputClearButtons_();
  const requestGeneration = beginResultRequest_('search', keepDiscoverySource);
  if (!hasAnySearchCondition_(params)) {
    pwaSearchPerf_('cancelSearch', 'empty-input');
    hideSpinner();
    syncSearchStatusPreviewFromForm_();
    return;
  }
  submittedSearchParams_ = params;

  resetViewModeForNewResults_();

  const container = document.getElementById('searchContainer');
  container.classList.remove('centered');
  container.classList.add('shrink');
  document.getElementById('viewToggle').style.display = 'flex';
  const hasAdvancedCondition = hasAnyAdvancedCondition_(params);
  const spinnerOptions = getSearchSpinnerOptions_(params, loadingMessage);
  if (removingChipKey) {
    hideSpinner();
    searchStatusState.removingChipKey = removingChipKey;
    renderSearchStatus_();
  } else {
    showSpinner(loadingMessage || (hasAdvancedCondition
      ? '条件に合う棚を探しています'
      : '本棚を探しています'), spinnerOptions);
  }
  if (keepDiscoverySource) {
    const back = document.getElementById('backToDiscoverySourceBtn');
    back?.focus?.({ preventScroll: true });
    back?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  }

  if (hasAdvancedCondition) {
    google.script.run
      .withSuccessHandler(searchResultHandler_(requestGeneration, 'advanced', params, spinnerOptions.kind))
      .withFailureHandler(function(err) {
        if (!isCurrentResultRequest_(requestGeneration)) return;
        console.error('rerun advanced search failed:', err);
        hideSpinner();
        showSearchFailure_(function() { rerunSearchWithParams_(params, loadingMessage, keepDiscoverySource); });
      })
      .searchBooksAdvanced(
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
      );
    return;
  }

  google.script.run
    .withSuccessHandler(searchResultHandler_(requestGeneration, 'normal', { keyword: params.keyword }, spinnerOptions.kind))
    .withFailureHandler(function(err) {
      if (!isCurrentResultRequest_(requestGeneration)) return;
      console.error('rerun simple search failed:', err);
      hideSpinner();
      showSearchFailure_(function() { rerunSearchWithParams_(params, loadingMessage, keepDiscoverySource); });
    })
    .searchBooksSimple(params.keyword);
}

function rerunSearchFromCurrentConditions_() {
  const params = getEffectiveSearchParams_();
  rerunSearchWithParams_(params);
}

function removeSearchCondition_(key) {
  if (key === searchStatusState.removingChipKey) {
    return;
  }

  const status = searchPreviewState_ || searchStatusState;
  const targetChip = status.chips.find(chip => chip.key === key && chip.removable);
  if (!targetChip) {
    return;
  }

  hideAllSuggest();
  if (!searchPreviewState_) {
    const params = submittedSearchParams_ || searchStatusState.params;
    if (params) restoreSearchFormValues_(params);
  }

  if (key === 'detailReleased') {
    document.getElementById('detailReleasedFromYear').value = '';
    document.getElementById('detailReleasedFromMonth').value = '';
    document.getElementById('detailReleasedToYear').value = '';
    document.getElementById('detailReleasedToMonth').value = '';
    syncReleasedRangeOptions_();
  } else if (SEARCH_CONDITION_KEYS.includes(key)) {
    document.getElementById(key).value = '';
  } else {
    return;
  }

  if (searchPreviewState_) {
    syncSearchStatusPreviewFromForm_();
  } else {
    rerunSearchWithParams_(getEffectiveSearchParams_(), '条件を外して並べ直しています', false, key);
    if (advancedSearchSession_) {
      advancedSearchSession_.form = getAdvancedSearchParams_();
      advancedSearchSession_.preview = null;
    }
  }
}

function showEmptySearchNotice_(message) {
  hideSpinner();
  hideAllSuggest();
  resetViewModeToCardForNewSearch_();
  resetResultRenderQueue_();
  disconnectShelfScrollSpy_();
  unmountShelfRoomMapPortal_();

  const result = document.getElementById('result');
  if (result) result.innerHTML = '';

  const viewToggle = document.getElementById('viewToggle');
  if (viewToggle) viewToggle.style.display = 'none';

  if (!isAdvancedOpen()) {
    const container = document.getElementById('searchContainer');
    if (container) {
      container.classList.remove('shrink');
      container.classList.add('centered');
    }
  }

  lastResult = null;
  lastResultKind = 'none';
  currentSearchResultPresentationStats = null;
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();
  showSearchStatusNotice_(getLibrarianNoticeText_(message));
}

function showSearchFailure_(retry) {
  hideSpinner();
  resetResultRenderQueue_();
  disconnectShelfScrollSpy_();
  unmountShelfRoomMapPortal_();
  lastResult = null;
  currentSearchResultPresentationStats = null;
  const result = document.getElementById('result');
  result.innerHTML = '<div class="empty-result search-error" role="alert"><div class="empty-result-title">検索結果を取得できませんでした</div><p class="empty-result-text">通信状態を確認して、もう一度お試しください。検索条件はそのまま残っています。</p><button type="button" class="quiet-action search-retry">もう一度検索する</button></div>';
  result.querySelector('.search-retry').onclick = retry;
  document.getElementById('viewToggle').style.display = 'none';
  const params = submittedSearchParams_;
  showSearchStatusNotice_('検索結果を取得できませんでした');
  searchStatusState.params = params;
  renderSearchStatus_();
}

function resetNewResultViewport_() {
  const container = document.getElementById('searchContainer');
  if (container) {
    container.classList.remove('centered', 'compact');
    container.classList.add('shrink');
  }
  compactLocked = false;
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function search() {
  hideAllSuggest();

  const keywordEl = document.getElementById('keyword');
  const keyword = keywordEl ? (keywordEl.value || '') : '';

  const params = getAdvancedSearchParams_();
  const advanced = isAdvancedOpen() || hasAnyAdvancedCondition_(params);
  const hasConditions = hasAnySearchCondition_(params);
  // An invalid draft must not discard the results that Close will restore.
  if (!hasConditions && advancedSearchSession_ && ['result', 'random', 'shelf'].includes(searchStatusState.mode)) {
    cancelPreviewCountRequest_();
    searchPreviewState_ = {
      visible: true, mode: 'advanced', paramsKey: getSearchParamsKey_(params), chips: [],
      message: getLibrarianNoticeText_('検索条件を入力してください')
    };
    renderSearchStatus_();
    return;
  }

  const requestGeneration = beginResultRequest_('search');
  if (!hasConditions) {
    pwaSearchPerf_('cancelSearch', 'empty-input');
    showEmptySearchNotice_(advanced ? '検索条件を入力してください' : '検索語を入力してください');
    if (!advanced && keywordEl) keywordEl.focus();
    return;
  }

  // Release the mobile keyboard after a valid submit so the results can scroll.
  if (window.matchMedia?.('(max-width: 600px)').matches && keywordEl && document.activeElement === keywordEl) {
    keywordEl.blur();
    if (typeof setMobileAppDockInputActive_ === 'function') setMobileAppDockInputActive_(false);
  }
  submittedSearchParams_ = params;
  const submittedSession = advancedSearchSession_;
  if (submittedSession) {
    submittedSession.form = params;
    submittedSession.preview = null;
  }

  if (advanced) {
    resetViewModeForNewResults_();

    resetNewResultViewport_();
    document.getElementById('viewToggle').style.display = 'flex';
    showSpinner('条件に合う棚を探しています', { kind: 'advanced' });

    google.script.run
      .withSuccessHandler(searchResultHandler_(requestGeneration, 'advanced', params, undefined, function() {
        if (advancedSearchSession_ === submittedSession &&
            getSearchParamsKey_(getEffectiveSearchParams_()) === getSearchParamsKey_(params)) {
          closeAdvancedSearchPanel_();
        }
      }))
      .withFailureHandler(function(err) {
        if (!isCurrentResultRequest_(requestGeneration)) return;
        console.error('searchBooksAdvanced failed:', err);
        hideSpinner();
        showSearchFailure_(search);
      })
      .searchBooksAdvanced(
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
      );
    return;
  }

  resetViewModeForNewResults_();

  resetNewResultViewport_();
  document.getElementById('viewToggle').style.display = 'flex';
  showSpinner('本棚を探しています', { kind: 'search' });

  google.script.run
    .withSuccessHandler(searchResultHandler_(requestGeneration, 'normal', { keyword: keyword }))
    .withFailureHandler(function(err) {
      if (!isCurrentResultRequest_(requestGeneration)) return;
      console.error('searchBooksSimple failed:', err);
      hideSpinner();
      showSearchFailure_(search);
    })
    .searchBooksSimple(keyword);
}

function showRandomBooks() {
  if (isRandomBooksLoading) return;
  const requestGeneration = beginResultRequest_();
  isRandomBooksLoading = true;
  setRandomRerollLoading_(true);
  resetViewModeForNewResults_();
  clearSearchFormValuesForBrowse_();
  closeAdvancedSearchPanel_();

  resetNewResultViewport_();

  showSpinner('棚から10冊抜き出しています', { kind: 'random' });
  function showBooks(data) {
    if (!isCurrentResultRequest_(requestGeneration)) return;
    isRandomBooksLoading = false;
    lastResultKind = 'random';
    lastResult = data;
    showResult(data);
    showSearchStatusResult_('random', data.length, {});
    document.getElementById('viewToggle').style.display = 'flex';
  }
  afterBrowseIndexLoad_(requestGeneration, function() {
    const saved = readBrowseSnapshot_('random', { count: 10 });
    if (saved) return showBooks(saved);
    google.script.run
      .withSuccessHandler(showBooks)
      .withFailureHandler(function(err) {
        if (!isCurrentResultRequest_(requestGeneration)) return;
        isRandomBooksLoading = false;
        setRandomRerollLoading_(false);
        console.error('showRandomBooks failed:', err);
        hideSpinner();
        showSearchFailure_(showRandomBooks);
      })
      .getRandomBooks(10);
  });
}

function sanitizeBookshelfCacheBook_(book) {
  if (!book || typeof book !== 'object') return null;

  return {
    rowIndex: book.rowIndex,
    bookId: book.bookId || '',
    detailLoaded: false,
    title: book.title || '',
    // Missing fields distinguish a lightweight shelf from a known empty value.
    yomi: typeof book.yomi === 'string' ? book.yomi : undefined,
    publisher: typeof book.publisher === 'string' ? book.publisher : undefined,
    author: book.author || '',
    contributors: parseBookContributors_(Array.isArray(book.contributors)
      ? book.contributors.join('|')
      : book.author),
    volume: typeof book.volume === 'number' && Number.isFinite(book.volume) ? book.volume : 0,
    isbn: book.isbn || '',
    shelf: book.shelf || '',
    location: book.location || '',
    isSensitive: Boolean(book.isSensitive),
    fallbackImg: book.fallbackImg || '',
    fallbackImageSource: book.fallbackImageSource || ''
  };
}

function readBookshelfCache_() {
  try {
    if (!window.localStorage) return null;
    const raw = window.localStorage.getItem(BOOKSHELF_CACHE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.books)) return null;

    const savedAt = Number(parsed.savedAt || 0);
    if (!savedAt || Date.now() - savedAt > BOOKSHELF_CACHE_TTL_MS) {
      window.localStorage.removeItem(BOOKSHELF_CACHE_KEY);
      return null;
    }

    const books = parsed.books
      .map(sanitizeBookshelfCacheBook_)
      .filter(Boolean);
    if (!books.length) return null;

    return {
      savedAt,
      books
    };
  } catch (e) {
    return null;
  }
}

function writeBookshelfCache_(books) {
  try {
    if (!window.localStorage || !Array.isArray(books) || !books.length) return;
    const payload = {
      savedAt: Date.now(),
      books: books
        .map(sanitizeBookshelfCacheBook_)
        .filter(Boolean)
    };
    window.localStorage.setItem(BOOKSHELF_CACHE_KEY, JSON.stringify(payload));
  } catch (e) {
    // 容量不足やプライベートモードでは通常通信だけで動かす。
  }
}

function readBookshelfScrollState_() {
  try {
    if (!window.localStorage) return null;
    const raw = window.localStorage.getItem(BOOKSHELF_SCROLL_STATE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;

    const savedAt = Number(parsed.savedAt || 0);
    const scrollY = Math.max(0, Number(parsed.scrollY || 0));
    if (!savedAt || Date.now() - savedAt > BOOKSHELF_SCROLL_STATE_TTL_MS) {
      window.localStorage.removeItem(BOOKSHELF_SCROLL_STATE_KEY);
      return null;
    }
    if (scrollY < 120) return null;

    return { savedAt, scrollY };
  } catch (e) {
    return null;
  }
}

function saveCurrentBookshelfScroll_() {
  try {
    if (!window.localStorage) return;
    if (currentViewMode !== 'shelf' || !isShelfImmersiveMode) return;
    if (!Array.isArray(lastResult) || !lastResult.length) return;

    window.localStorage.setItem(BOOKSHELF_SCROLL_STATE_KEY, JSON.stringify({
      savedAt: Date.now(),
      scrollY: Math.max(0, Math.round(window.scrollY || 0))
    }));
  } catch (e) {
    // 保存できない環境では毎回先頭から表示するだけにする。
  }
}

function scheduleBookshelfScrollSave_() {
  if (bookshelfScrollSaveTimer) return;
  bookshelfScrollSaveTimer = window.setTimeout(function() {
    bookshelfScrollSaveTimer = 0;
    saveCurrentBookshelfScroll_();
  }, 450);
}

function bindBookshelfScrollMemory_() {
  window.addEventListener('scroll', scheduleBookshelfScrollSave_, { passive: true });
  window.addEventListener('pagehide', saveCurrentBookshelfScroll_);
  window.addEventListener('beforeunload', saveCurrentBookshelfScroll_);
}

function restoreBookshelfScroll_() {
  const requestGeneration = resultRequestGeneration;
  const jumpGeneration = shelfJumpGeneration;
  const state = readBookshelfScrollState_();
  if (!state) {
    scrollToBookshelfTop_();
    return;
  }

  window.requestAnimationFrame(function() {
    if (!isCurrentResultRequest_(requestGeneration) || jumpGeneration !== shelfJumpGeneration) return;
    const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const targetY = Math.min(state.scrollY, maxY);
    window.scrollTo({ top: targetY, behavior: 'auto' });
  });
}

function areBookshelfSnapshotsEqual_(previous, next) {
  if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) return false;
  const fields = ['rowIndex', 'bookId', 'title', 'author', 'volume', 'isbn', 'shelf', 'location', 'isSensitive', 'fallbackImg', 'fallbackImageSource'];
  const contributorsKey = book => JSON.stringify(Array.isArray(book.contributors)
    ? book.contributors
    : parseBookContributors_(book.author));
  return previous.every((book, index) => {
    const other = next[index];
    return book && other && fields.every(field => String(book[field] ?? '') === String(other[field] ?? '')) &&
      contributorsKey(book) === contributorsKey(other) &&
      ['publisher', 'yomi'].every(key => other[key] == null || book[key] === other[key]);
  });
}

function getUsableLocalBookshelfRevision_() {
  const manager = window.ShumiLibraryLocalIndex;
  if (!manager || !manager.isReady() ||
      (manager.getFreshnessState() !== 'fresh' && navigator.onLine !== false)) return '';
  return String(manager.getRevision() || '');
}

function prepareBookshelfView_() {
  clearSearchFormValuesForBrowse_();
  closeAdvancedSearchPanel_();

  const container = document.getElementById('searchContainer');
  if (container) {
    container.classList.remove('centered');
    container.classList.add('shrink');
  }

  const viewToggle = document.getElementById('viewToggle');
  if (viewToggle) viewToggle.style.display = 'flex';

  currentViewMode = 'shelf';
  isShelfImmersiveMode = true;
  isCardView = false;
  resultViewModeChangedLocally = true;
  updateViewToggleButtons_();
}

function showAllBookshelf(targetBookId, roomOpener) {
  const destinationId = typeof targetBookId === 'string' ? targetBookId.trim() : '';
  const requestGeneration = beginResultRequest_(roomOpener ? 'room' : 'shelf');
  const initialJumpGeneration = shelfJumpGeneration;
  const alreadyViewingShelf = !roomOpener && lastResultKind === 'shelf' && isShelfImmersiveMode;
  try {
    // The home map shares the shelf loader, but keeps the home form and its
    // scroll position intact until the reader explicitly goes to a shelf.
    if (!roomOpener) prepareBookshelfView_();
    const loadingText = roomOpener ? '部屋を開いています' : '本棚を広げています';

    const localRevision = getUsableLocalBookshelfRevision_();
    let cachedBookshelf = null;
    let renderedFromCache = false;
    let canRetry = true;

    const hasDestination = books => !destinationId || books.some(book => book.bookId === destinationId);

    function revealDestination_() {
      if (locateShelfBook_(destinationId)) return;
      const message = navigator.onLine === false ? '保存分にこの本がありません' : 'この本が見つかりません';
      const label = document.querySelector('.shelf-jump-nav-label');
      if (label) {
        label.setAttribute('role', 'status');
        label.textContent = message;
        label.classList.add('shelf-destination-missing');
      } else {
        showSearchStatusNotice_(message);
      }
      scrollToBookshelfTop_();
    }

    function finishBookshelfLoad_(loadedBooks, options) {
      if (!isCurrentResultRequest_(requestGeneration)) return;
      const opt = options || {};
      const resultBooks = Array.isArray(loadedBooks) ? loadedBooks : [];
      if (!resultBooks.length && renderedFromCache) return;

      if (roomOpener) {
        hideSpinner();
        openHomeRoomMap_(roomOpener, groupBooksByShelf_(resultBooks), targetId => {
          if (!isCurrentResultRequest_(requestGeneration)) return;
          prepareBookshelfView_();
          renderLoadedShelf_(resultBooks, { keepScroll: true, statusParams: opt.statusParams });
          // The first shelf layout initializes the scroll spy. Jump after
          // it has been bound, unless the user has already moved elsewhere.
          const generation = shelfJumpGeneration;
          const target = document.getElementById(targetId);
          window.requestAnimationFrame(() => {
            if (target?.isConnected && generation === shelfJumpGeneration &&
                isCurrentResultRequest_(requestGeneration)) scrollToRoomMapShelf_(target);
          });
        });
        return;
      }
      renderLoadedShelf_(resultBooks, opt);
    }

    function renderLoadedShelf_(resultBooks, opt) {
      bookshelfPendingRestoreScroll = !destinationId && Boolean(opt.restoreScroll);
      lastResultKind = 'shelf';
      lastResult = resultBooks;
      showResult(resultBooks);
      showSearchStatusResult_('shelf', resultBooks.length, opt.statusParams || {});
      if (destinationId) return revealDestination_();
      if (opt.restoreScroll) {
        return;
      }
      if (!opt.keepScroll) scrollToBookshelfTop_();
    }

    function failBookshelfLoad_(err) {
      if (!isCurrentResultRequest_(requestGeneration)) return;
      console.error('showAllBookshelf failed:', err);
      if (localRevision && !renderedFromCache) {
        cachedBookshelf = readBookshelfCache_();
        if (cachedBookshelf) {
          renderedFromCache = true;
          finishBookshelfLoad_(cachedBookshelf.books, {
            restoreScroll: true,
            statusParams: { source: 'cache', refreshFailed: true }
          });
          return;
        }
      }
      if (renderedFromCache && roomOpener) return;
      if (renderedFromCache && Array.isArray(lastResult)) {
        showSearchStatusResult_('shelf', lastResult.length, { source: 'cache', refreshFailed: true });
        return;
      }
      hideSpinner();
      alert('本棚表示の読み込み中にエラーが発生しました。時間をおいて再度お試しください。');
    }

    function renderLocalBookshelfSnapshot_(revision) {
      if (!revision || !localBookshelfSnapshot || localBookshelfSnapshot.revision !== revision) return false;
      if (alreadyViewingShelf && lastResult === localBookshelfSnapshot.books) {
        hideSpinner();
        showSearchStatusResult_('shelf', lastResult.length, {});
        if (destinationId) revealDestination_();
      } else {
        finishBookshelfLoad_(localBookshelfSnapshot.books, { restoreScroll: true });
      }
      return true;
    }

    function renderSavedIndex_() {
      const books = readBrowseSnapshot_('shelf');
      if (!books) return false;
      const source = savedSearchSources_.get(books);
      if (source?.status === 'checking' && !hasDestination(books)) {
        // Only an absent destination needs to wait for the in-flight check.
        // A late confirmation must never reopen a shelf the reader has left.
        showSpinner('この本の置き場所を確認しています', { kind: 'shelf' });
        source.checked.then(() => {
          if (!isCurrentResultRequest_(requestGeneration)) return;
          if (source.status === 'same' || navigator.onLine === false) {
            finishBookshelfLoad_(books, { restoreScroll: false });
            return;
          }
          const revision = getUsableLocalBookshelfRevision_();
          if (!renderLocalBookshelfSnapshot_(revision)) requestBookshelf_(revision);
        });
        return true;
      }
      finishBookshelfLoad_(books, { restoreScroll: true });
      return true;
    }

    if (renderSavedIndex_() || renderLocalBookshelfSnapshot_(localRevision)) return;
    if (!localRevision) cachedBookshelf = readBookshelfCache_();
    if (cachedBookshelf && !hasDestination(cachedBookshelf.books)) cachedBookshelf = null;

    function showFallbackCache_() {
      renderedFromCache = true;
      finishBookshelfLoad_(cachedBookshelf.books, {
        restoreScroll: true,
        statusParams: { source: 'cache', refreshing: !roomOpener }
      });
    }

    function retryBookshelf_(revision) {
      if (!canRetry) return false;
      canRetry = false;
      if (!renderLocalBookshelfSnapshot_(revision)) requestBookshelf_(revision);
      return true;
    }

    function handleBookshelfLoad_(payload, meta, requestedRevision) {
      if (!isCurrentResultRequest_(requestGeneration)) return;
      if (!Array.isArray(payload)) {
        failBookshelfLoad_(new Error('Bookshelf API returned an unexpected payload.'));
        return;
      }

      // A late cache refresh must never reopen a dismissed map or replace
      // a row the user is browsing. Use the new snapshot on the next visit.
      if (roomOpener && renderedFromCache) {
        writeBookshelfCache_(payload);
        return;
      }

      if (requestedRevision && meta && meta.source === 'local') {
        const usableRevision = getUsableLocalBookshelfRevision_();
        if (usableRevision !== requestedRevision) {
          if (!retryBookshelf_(usableRevision)) failBookshelfLoad_(new Error('Bookshelf revision changed while loading.'));
          return;
        }
        localBookshelfSnapshot = { revision: requestedRevision, books: payload };
        const manager = window.ShumiLibraryLocalIndex;
        if (typeof manager.getPersistenceState !== 'function' || manager.getPersistenceState() !== 'saved') {
          writeBookshelfCache_(payload);
        }
        finishBookshelfLoad_(payload, { restoreScroll: true });
        return;
      }

      if (renderedFromCache && areBookshelfSnapshotsEqual_(cachedBookshelf.books, payload)) {
        showSearchStatusResult_('shelf', lastResult.length, { source: 'cache' });
        return;
      }
      writeBookshelfCache_(payload);
      // Keep an opened book/map or a user-selected shelf in place. The fresh
      // cache will be used on the next visit instead of interrupting this one.
      if (renderedFromCache && (
        document.body.classList.contains('modal-open') ||
        document.body.classList.contains('shelf-room-map-modal-open') ||
        initialJumpGeneration !== shelfJumpGeneration
      )) {
        showSearchStatusResult_('shelf', lastResult.length, { source: 'cache' });
        return;
      }
      finishBookshelfLoad_(payload, {
        restoreScroll: Boolean(localRevision && !renderedFromCache),
        keepScroll: renderedFromCache,
        statusParams: { source: 'network' }
      });
    }

    function requestBookshelf_(revision) {
      google.script.run
        .withSuccessHandler(function(payload, meta) {
          handleBookshelfLoad_(payload, meta, revision);
        })
        .withFailureHandler(function(error) {
          if (!isCurrentResultRequest_(requestGeneration)) return;
          const usableRevision = getUsableLocalBookshelfRevision_();
          if (usableRevision && usableRevision !== revision && retryBookshelf_(usableRevision)) return;
          failBookshelfLoad_(error);
        })
        .getBookshelfBooks();
    }

    const manager = window.ShumiLibraryLocalIndex;
    if (!localRevision && (!cachedBookshelf || manager?.getBrowseSnapshot) && manager && !manager.isReady() &&
        typeof manager.whenLoaded === 'function') {
      // A pending index usually wins within a frame. Avoid drawing two
      // different shelves and starting cover requests for the old one.
      showSpinner(loadingText, { kind: 'shelf' });
      let waitingForIndex = true;
      const timer = window.setTimeout(continueAfterLocalLoad_, cachedBookshelf ? 250 : BOOKSHELF_INDEX_WAIT_MS_);

      function continueAfterLocalLoad_() {
        if (!waitingForIndex) return;
        waitingForIndex = false;
        window.clearTimeout(timer);
        if (!isCurrentResultRequest_(requestGeneration)) return;
        if (renderSavedIndex_()) return;
        const usableRevision = getUsableLocalBookshelfRevision_();
        if (renderLocalBookshelfSnapshot_(usableRevision)) return;
        if (!usableRevision && cachedBookshelf) showFallbackCache_();
        requestBookshelf_(usableRevision);
      }

      Promise.resolve().then(() => manager.whenLoaded()).then(continueAfterLocalLoad_, continueAfterLocalLoad_);
      return;
    }

    if (cachedBookshelf) showFallbackCache_();
    else showSpinner(loadingText, { kind: 'shelf' });
    requestBookshelf_(localRevision);
  } catch (e) {
    console.error('showAllBookshelf client error:', e);
    hideSpinner();
    alert('本棚表示の準備中にエラーが発生しました。Consoleを確認してください。');
  }
}

// HtmlService内の inline onclick から確実に呼べるよう、明示的に window へ公開する。
window.showAllBookshelf = showAllBookshelf;

function scrollToBookshelfTop_() {
  const requestGeneration = resultRequestGeneration;
  window.requestAnimationFrame(function() {
    if (!isCurrentResultRequest_(requestGeneration)) return;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

function resetSearch() {
  beginResultRequest_();
  hideSpinner();
  document.getElementById('keyword').value = '';
  clearAdvancedFields();

  closeAdvancedSearchPanel_();

  resetResultRenderQueue_();
  disconnectShelfScrollSpy_();
  unmountShelfRoomMapPortal_();
  document.getElementById('result').innerHTML = '';
  document.getElementById('viewToggle').style.display = 'none';

  const container = document.getElementById('searchContainer');
  container.classList.remove('shrink');
  container.classList.add('centered');
  resetViewModeToCardForNewSearch_();

  lastResult = null;
  lastResultKind = 'none';
  currentSearchResultPresentationStats = null;
  hideSearchStatus_();
  if (typeof syncMobileAppDockState_ === 'function') syncMobileAppDockState_();
  hideAllSuggest();
  syncSearchStatusPreviewFromForm_();
  syncQuickBrowseRailVisibility_();
}

const SPINNER_DEFAULT_LABEL_ = '検索中...';
const SPINNER_KIND_CLASSES_ = ['search', 'advanced', 'random', 'shelf', 'browse', 'refine'];
const SPINNER_DETAIL_BY_KIND_ = {
  search: 'タイトル・著者・関係者・読みから候補を集めています',
  advanced: 'ジャンルや発売日の条件を照らし合わせています',
  random: '今の気分に合う寄り道を作っています',
  shelf: '蔵書全体と棚マップを並べています',
  browse: '選んだ入口に合う本を集めています',
  refine: '外した条件を反映して、棚を並べ直しています'
};

function getSearchSpinnerOptions_(params, loadingMessage) {
  if (loadingMessage === '条件を外して並べ直しています') return { kind: 'refine' };
  if (loadingMessage) return { kind: 'browse' };
  return { kind: hasAnyAdvancedCondition_(params) ? 'advanced' : 'search' };
}

function normalizeSpinnerOptions_(options) {
  return options && typeof options === 'object' ? options : {};
}

function setSpinnerKind_(overlay, kind) {
  if (!overlay || !overlay.classList) return;
  SPINNER_KIND_CLASSES_.forEach(function(name) {
    overlay.classList.remove('spinner-kind-' + name);
  });
  if (kind && SPINNER_KIND_CLASSES_.indexOf(kind) !== -1) {
    overlay.classList.add('spinner-kind-' + kind);
  }
}

function setSpinnerLabel_(message, options) {
  const spinnerOptions = normalizeSpinnerOptions_(options);
  const label = document.getElementById('spinner-label') || document.querySelector('.spinner-label');
  if (label) {
    label.textContent = getPwaLibrarianText_(
      'spinner.label.' + (spinnerOptions.kind || 'default'),
      message || SPINNER_DEFAULT_LABEL_
    );
  }

  const detail = document.getElementById('spinner-detail');
  if (!detail) return;

  const fallbackDetail = SPINNER_DETAIL_BY_KIND_[spinnerOptions.kind] || '';
  const detailText = spinnerOptions.detail !== undefined ? spinnerOptions.detail : fallbackDetail;
  const finalDetailText = getPwaLibrarianText_(
    'spinner.detail.' + (spinnerOptions.kind || 'default'),
    detailText || '',
    { view: spinnerOptions }
  );
  detail.textContent = finalDetailText;
  detail.hidden = !finalDetailText;
}

function showSpinner(message, options) {
  const overlay = document.getElementById('spinner-overlay');
  if (!overlay) return;

  const spinnerOptions = normalizeSpinnerOptions_(options);
  setSpinnerLabel_(message, spinnerOptions);
  setSpinnerKind_(overlay, spinnerOptions.kind);
  if (overlay.classList) overlay.classList.add('is-visible');
  overlay.setAttribute('aria-busy', 'true');
  overlay.style.display = 'flex';
}

function hideSpinner() {
  const overlay = document.getElementById('spinner-overlay');
  if (!overlay) return;

  overlay.style.display = 'none';
  overlay.setAttribute('aria-busy', 'false');
  if (overlay.classList) overlay.classList.remove('is-visible');
  setSpinnerKind_(overlay, '');
  setSpinnerLabel_(SPINNER_DEFAULT_LABEL_, { detail: '' });
}