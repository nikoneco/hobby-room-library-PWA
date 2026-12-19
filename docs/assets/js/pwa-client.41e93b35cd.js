(function() {
  'use strict';

  const OFFLINE_MESSAGE = '端末がオフラインです。通信が戻ったら、もう一度検索してください。';
  const API_ERROR_MESSAGE = '蔵書データを取得できませんでした。通信状態を確認して再試行してください。';
  const UPDATE_MESSAGE = '新しい版があります。';
  const INSTALL_PROMPT_MESSAGE = 'ホーム画面に追加できます。';
  const INSTALL_PROMPT_STORAGE_KEY = 'shumiLibrary.pwaInstallPromptDismissed.v1';
  const IOS_INSTALL_MESSAGE = '共有からホーム画面に追加できます。';
  const IOS_INSTALL_STORAGE_KEY = 'shumiLibrary.pwaIosInstallHintDismissed.v1';
  const INSTALL_HINT_AUTO_HIDE_MS = 12000;
  const THEME_STORAGE_KEY = 'shumiLibrary.pwaTheme.v1';
  const LIBRARIAN_PRESENCE_STORAGE_KEY = 'shumiLibrary.librarianPresence.v1';
  const QUIET_MOTION_STORAGE_KEY = 'shumiLibrary.quietMotion.v1';
  const PERF_HUD_STORAGE_KEY = 'shumiLibrary.perfHudEnabled.v1';
  const PERF_LOG_STORAGE_KEY = 'shumiLibrary.perfLog.v1';
  const SEARCH_PERF_STORAGE_KEY = 'shumiLibrary.searchPerf.v1';
  const PERF_LOG_LIMIT = 20;
  const PERF_SLOW_THRESHOLD_MS = 250;
  const PERF_LONG_TASK_THRESHOLD_MS = 50;
  const LIBRARIAN_LOGO_SRC = './assets/librarian-presence.jpg';
  const THEME_DEFAULT = 'shikon';
  const THEME_OPTIONS = ['shinhaku', 'kohi', 'shikon', 'kohaku'];
  const LEGACY_THEME_ALIASES = {
    default: 'shinhaku',
    calm: 'shinhaku',
    warm: 'kohaku'
  };
  const THEME_COLORS = {
    shinhaku: '#0a1217',
    kohi: '#120c0f',
    shikon: '#0f0e13',
    kohaku: '#120f0b'
  };
  const LIBRARIAN_TEXTS = {
    'empty.title': [
      '少し条件をゆるめて探してみませんか？',
      '今度は、別の手がかりで探しましょうか。',
      'もう少し広く、棚を見てみましょうか。'
    ],
    'status.note.random': [
      '最初に目が合ったのは、どの一冊ですか？',
      'ふふ、今日はこの顔ぶれです。',
      '気になる表紙があったら、裏のあらすじもどうぞ。',
      'いつもなら選ばない一冊、今夜はいかがですか？',
      'この中に、久しぶりの一冊はありますか？',
      '迷ったら、題名の響きで選んでみませんか？'
    ],
    'status.note.browse': [
      '今の気分に、どの一冊が似合いそうですか？',
      '気になる題名があったら、少し寄り道を。',
      'ふと手が止まったところから、どうぞ。',
      '今夜のお供、ここで見つかるといいですね。'
    ],
    'status.note.shelf': [
      '探していた本の、お隣もぜひ。',
      '背の順ならぬ、棚の順です。',
      '今日はどの棚から眺めましょうか。'
    ],
    'notice.keywordRequired': 'キーワードを入力してください',
    'notice.conditionsRequired': '検索条件をひとつ選んでください',
    'spinner.label.search': '本を探しています',
    'spinner.label.advanced': '条件に合う本を探しています',
    'spinner.label.random': '本棚から選んでいます',
    'spinner.label.shelf': '本棚を開いています',
    'spinner.label.browse': '本を探しています',
    'spinner.label.refine': '条件を外して並べ直しています',
    'spinner.detail.random': [
      'どの棚から連れてきましょうか。',
      '少しだけ、お待ちくださいね。',
      'さて、どの本と目が合うでしょう。'
    ],
    'spinner.detail.shelf': [
      '棚の灯りをともしています。',
      'どうぞ、奥の棚までごゆっくり。',
      'お待たせしました。今夜も開館です。'
    ],
    'spinner.detail.browse': [
      '気分に合う一冊を探してきますね。',
      'この棚、少し覗いていきましょう。',
      'では、私がご案内しますね。'
    ],
    'popup.detailLoading': 'あらすじを読み込んでいます',
    'series.loading': 'シリーズ一覧を読み込んでいます'
  };

  // A view owns its line across layout changes and returns from a detail panel.
  // Persist only a phrase number per scene, never a title or a search term.
  const librarianLines = new WeakMap();
  const lastLibrarianIndex = new Map();

  function chooseLibrarianLine_(key, lines, view) {
    if (!view || typeof view !== 'object') return lines[0];
    if (!librarianLines.has(view)) librarianLines.set(view, new Map());
    const selected = librarianLines.get(view);
    if (selected.has(key)) return selected.get(key);

    const storageKey = 'shumiLibrary.librarianLine.v1.' + key;
    let previous = lastLibrarianIndex.get(key);
    if (previous === undefined) {
      try {
        const saved = window.localStorage.getItem(storageKey);
        if (saved !== null) previous = Number(saved);
      } catch (_) { /* In-memory rotation also works without storage. */ }
    }
    const index = Number.isInteger(previous) && previous >= 0 && previous < lines.length
      ? (previous + 1) % lines.length
      : Math.floor(Math.random() * lines.length);
    selected.set(key, lines[index]);
    lastLibrarianIndex.set(key, index);
    try { window.localStorage.setItem(storageKey, String(index)); } catch (_) { /* Optional. */ }
    return lines[index];
  }

  const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

  let updateWaitingWorker = null;
  let installPromptEvent = null;
  let reloadForUpdate = false;
  let currentBannerKind = '';
  let activeRegistration = null;
  let lastUpdateCheckAt = 0;
  let installHintTimer = 0;
  let shellNeedsRecovery = false;
  let shellAssetFailed = false;
  let perfHudEnabled = false;
  let perfHudElement = null;
  let perfLog = null;
  let searchPerfHistory = null;
  let activeSearchPerf = null;
  let searchPerfSequence = 0;
  const searchPerfSession = Date.now().toString(36);
  let perfLongTaskObserver = null;

  function isStandalone_() {
    return Boolean(
      window.matchMedia &&
      window.matchMedia('(display-mode: standalone)').matches
    ) || window.navigator.standalone === true;
  }

  function isShellHealthy_() {
    if (shellAssetFailed || !document.body || !window.getComputedStyle(document.body).getPropertyValue('--night-max').trim() ||
      typeof window.google?.script?.run?.withSuccessHandler !== 'function' ||
      typeof window.showRandomBooks !== 'function' || typeof window.toggleAdvancedSearch !== 'function') return false;
    return Array.from(document.querySelectorAll('link[rel="stylesheet"]')).filter(link => new URL(link.href).origin === window.location.origin).every(link => {
      try { return Boolean(link.sheet && link.sheet.cssRules.length); } catch (error) { return false; }
    });
  }

  function notifyShellReady_() {
    const revision = document.querySelector('meta[name="pwa-shell-revision"]')?.content;
    const controller = navigator.serviceWorker?.controller;
    if (!controller) return;
    if (revision && isShellHealthy_()) {
      try {
        if (sessionStorage.getItem('shumiLibrary.shellRecovery.v1') === revision) sessionStorage.removeItem('shumiLibrary.shellRecovery.v1');
      } catch (error) { /* Storage access must not block a healthy-view notification. */ }
      controller.postMessage({ type: 'SHELL_READY', revision });
    }
    else if (shellNeedsRecovery) controller.postMessage({ type: 'SHELL_STATUS' });
  }

  function isIosLike_() {
    const ua = navigator && navigator.userAgent ? navigator.userAgent : '';
    const platform = navigator && navigator.platform ? navigator.platform : '';
    const touchPoints = navigator && navigator.maxTouchPoints ? navigator.maxTouchPoints : 0;

    return /iPad|iPhone|iPod/.test(ua) ||
      (platform === 'MacIntel' && touchPoints > 1);
  }

  function getBanner_() {
    return document.getElementById('pwaNetworkBanner');
  }

  function syncBodyState_() {
    if (!document.body) return;
    document.body.classList.add('pwa-shell');
    document.body.classList.toggle('pwa-standalone', isStandalone_());
    document.body.classList.toggle('pwa-network-visible', Boolean(currentBannerKind && currentBannerKind !== 'update'));
    document.body.classList.toggle('pwa-update-visible', currentBannerKind === 'update');
  }

  function setBanner_(message, kind) {
    const banner = getBanner_();
    if (!banner) return;

    const text = String(message || '').trim();
    banner.textContent = text;
    banner.hidden = !text;
    currentBannerKind = text ? (kind || '') : '';
    banner.classList.toggle('is-error', kind === 'error');
    banner.classList.toggle('is-update', kind === 'update');
    banner.classList.toggle('is-notice', kind === 'notice');
    syncBodyState_();
  }

  function clearBanner_() {
    setBanner_('', '');
  }

  function clearInstallHintTimer_() {
    if (!installHintTimer) return;
    window.clearTimeout(installHintTimer);
    installHintTimer = 0;
  }

  function autoHideInstallHint_(kind) {
    clearInstallHintTimer_();
    installHintTimer = window.setTimeout(function() {
      installHintTimer = 0;
      if (currentBannerKind === kind) {
        clearBanner_();
      }
    }, INSTALL_HINT_AUTO_HIDE_MS);
  }

  function isInstallPromptDismissed_() {
    try {
      return window.localStorage &&
        window.localStorage.getItem(INSTALL_PROMPT_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function dismissInstallPrompt_() {
    installPromptEvent = null;
    clearInstallHintTimer_();
    try {
      if (window.localStorage) {
        window.localStorage.setItem(INSTALL_PROMPT_STORAGE_KEY, '1');
      }
    } catch (e) {
      // localStorageが使えない環境では、その場の表示だけ閉じる。
    }

    if (currentBannerKind === 'install') {
      clearBanner_();
    }
  }

  function isIosInstallHintDismissed_() {
    try {
      return window.localStorage &&
        window.localStorage.getItem(IOS_INSTALL_STORAGE_KEY) === '1';
    } catch (e) {
      return false;
    }
  }

  function dismissIosInstallHint_() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(IOS_INSTALL_STORAGE_KEY, '1');
      }
    } catch (e) {
      // localStorageが使えない環境では、その場の表示だけ閉じる。
    }

    if (currentBannerKind === 'ios-install') {
      clearInstallHintTimer_();
      clearBanner_();
    }
  }

  function showIosInstallHint_() {
    if (!isIosLike_() || isStandalone_() || isIosInstallHintDismissed_()) return;
    if (currentBannerKind) return;

    const banner = getBanner_();
    if (!banner) return;

    banner.innerHTML = '';
    banner.hidden = false;
    currentBannerKind = 'ios-install';
    banner.classList.remove('is-error');
    banner.classList.remove('is-update');
    banner.classList.add('is-notice');
    syncBodyState_();

    const text = document.createElement('span');
    text.textContent = IOS_INSTALL_MESSAGE;
    banner.appendChild(text);

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'pwa-network-banner-action pwa-network-banner-action-muted';
    closeButton.textContent = '閉じる';
    closeButton.addEventListener('click', dismissIosInstallHint_);
    banner.appendChild(closeButton);
    autoHideInstallHint_('ios-install');
  }

  function showInstallBanner_() {
    if (!installPromptEvent || isStandalone_() || isInstallPromptDismissed_()) return;
    if (currentBannerKind === 'update' || currentBannerKind === 'error') return;

    const banner = getBanner_();
    if (!banner) return;

    banner.innerHTML = '';
    banner.hidden = false;
    currentBannerKind = 'install';
    banner.classList.remove('is-error');
    banner.classList.remove('is-update');
    banner.classList.add('is-notice');
    syncBodyState_();

    const text = document.createElement('span');
    text.textContent = INSTALL_PROMPT_MESSAGE;
    banner.appendChild(text);

    const installButton = document.createElement('button');
    installButton.type = 'button';
    installButton.className = 'pwa-network-banner-action';
    installButton.textContent = '追加';
    installButton.addEventListener('click', function() {
      if (!installPromptEvent) {
        dismissInstallPrompt_();
        return;
      }

      const promptEvent = installPromptEvent;
      installPromptEvent = null;
      promptEvent.prompt();
      Promise.resolve(promptEvent.userChoice)
        .then(dismissInstallPrompt_)
        .catch(dismissInstallPrompt_);
    });
    banner.appendChild(installButton);

    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'pwa-network-banner-action pwa-network-banner-action-muted';
    closeButton.textContent = '閉じる';
    closeButton.addEventListener('click', dismissInstallPrompt_);
    banner.appendChild(closeButton);
    autoHideInstallHint_('install');
  }

  function showUpdateBanner_(worker) {
    if (!worker) return;
    if (shellNeedsRecovery) {
      applyServiceWorkerUpdate_(worker);
      return;
    }
    clearInstallHintTimer_();
    updateWaitingWorker = worker;

    const banner = getBanner_();
    if (!banner) return;

    banner.innerHTML = '';
    banner.hidden = false;
    currentBannerKind = 'update';
    banner.classList.remove('is-error');
    banner.classList.remove('is-notice');
    banner.classList.add('is-update');
    syncBodyState_();

    const text = document.createElement('span');
    text.textContent = UPDATE_MESSAGE;
    banner.appendChild(text);

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pwa-network-banner-action';
    button.textContent = '更新';
    button.addEventListener('click', function() {
      applyServiceWorkerUpdate_(updateWaitingWorker);
    });
    banner.appendChild(button);

    // Apply only after the reader chooses 更新; reading and search state stay in place.
  }

  function applyServiceWorkerUpdate_(worker) {
    const waiting = activeRegistration?.waiting || worker;
    if (reloadForUpdate) return;
    if (!waiting || waiting.state === 'redundant') {
      requestServiceWorkerUpdate_(true);
      return;
    }
    reloadForUpdate = true;
    if (waiting.state === 'activated') window.location.reload();
    else waiting.postMessage({ type: 'SKIP_WAITING' });
  }

  function syncOnlineState_() {
    if (navigator && navigator.onLine === false) {
      setBanner_(OFFLINE_MESSAGE, 'error');
      return;
    }

    if (currentBannerKind !== 'update') {
      clearBanner_();
    }
  }

  function watchServiceWorkerUpdate_(registration) {
    if (!registration) return;
    activeRegistration = registration;

    if (registration.waiting && navigator.serviceWorker.controller) {
      showUpdateBanner_(registration.waiting);
    }

    registration.addEventListener('updatefound', function() {
      const worker = registration.installing;
      if (!worker) return;

      worker.addEventListener('statechange', function() {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner_(worker);
        }
      });
    });
  }

  function requestServiceWorkerUpdate_(force) {
    if (!activeRegistration || typeof activeRegistration.update !== 'function') return;
    if (navigator && navigator.onLine === false) return;

    const now = Date.now();
    if (!force && now - lastUpdateCheckAt < UPDATE_CHECK_INTERVAL_MS) return;
    lastUpdateCheckAt = now;

    activeRegistration.update().catch(function(error) {
      console.warn('service worker update check failed:', error);
    });
  }

  function normalizeTheme_(theme) {
    const value = String(theme || '').trim();
    const migrated = LEGACY_THEME_ALIASES[value] || value;
    return THEME_OPTIONS.includes(migrated) ? migrated : THEME_DEFAULT;
  }

  function getStoredTheme_() {
    try {
      const value = window.localStorage ? window.localStorage.getItem(THEME_STORAGE_KEY) : '';
      const nextTheme = normalizeTheme_(value);
      if (window.localStorage && value && value !== nextTheme) {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      }
      return nextTheme;
    } catch (e) {
      return THEME_DEFAULT;
    }
  }

  function applyTheme_(theme) {
    const nextTheme = normalizeTheme_(theme);
    if (document.body) {
      THEME_OPTIONS.forEach(option => {
        document.body.classList.toggle('pwa-theme-' + option, nextTheme === option);
      });
    }

    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) {
      themeColor.setAttribute('content', THEME_COLORS[nextTheme] || THEME_COLORS.default);
    }

    document.querySelectorAll('input[name="pwaTheme"]').forEach(input => {
      input.checked = input.value === nextTheme;
    });
  }

  function setTheme_(theme) {
    const nextTheme = normalizeTheme_(theme);
    try {
      if (window.localStorage) {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
      }
    } catch (e) {
      // localStorageが使えない環境でも、その場のテーマ切替は反映する。
    }
    applyTheme_(nextTheme);
  }

  function getStoredBoolean_(key, defaultValue) {
    try {
      if (!window.localStorage) return Boolean(defaultValue);
      const value = window.localStorage.getItem(key);
      if (value === null || value === '') return Boolean(defaultValue);
      return value === '1';
    } catch (e) {
      return Boolean(defaultValue);
    }
  }

  function setStoredBoolean_(key, value) {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(key, value ? '1' : '0');
      }
    } catch (e) {
      // localStorageが使えない環境でも、その場の設定は反映する。
    }
  }

  function isLibrarianPresenceEnabled_() {
    return getStoredBoolean_(LIBRARIAN_PRESENCE_STORAGE_KEY, false);
  }

  function isQuietMotionEnabled_() {
    return getStoredBoolean_(QUIET_MOTION_STORAGE_KEY, false);
  }

  function syncLogoForLibrarianPresence_(enabled) {
    const brandButton = document.getElementById('appBrandResetBtn');
    const brandImage = document.getElementById('appBrandLibrarianImage');
    if (brandButton) {
      brandButton.setAttribute(
        'aria-label',
        enabled ? '司書のいる趣味部屋図書館。検索をリセットして最初に戻る' : '検索をリセットして最初に戻る'
      );
    }
    if (brandImage && enabled && brandImage.getAttribute('src') !== LIBRARIAN_LOGO_SRC) {
      brandImage.setAttribute('src', LIBRARIAN_LOGO_SRC);
    }
  }

  function applyPlaySettings_() {
    const librarianPresence = isLibrarianPresenceEnabled_();
    const quietMotion = isQuietMotionEnabled_();
    if (document.body) {
      document.body.classList.toggle('pwa-librarian-presence', librarianPresence);
      document.body.classList.toggle('pwa-quiet-motion', quietMotion);
    }
    syncLogoForLibrarianPresence_(librarianPresence);

    const librarianInput = document.getElementById('pwaLibrarianPresence');
    if (librarianInput) librarianInput.checked = librarianPresence;
    const quietMotionInput = document.getElementById('pwaQuietMotion');
    if (quietMotionInput) quietMotionInput.checked = quietMotion;
  }

  function setLibrarianPresence_(enabled) {
    setStoredBoolean_(LIBRARIAN_PRESENCE_STORAGE_KEY, Boolean(enabled));
    applyPlaySettings_();
    if (typeof renderSearchStatus_ === 'function') renderSearchStatus_();
    if (typeof refreshEmptyResultCopy_ === 'function') refreshEmptyResultCopy_();
  }

  function setQuietMotion_(enabled) {
    setStoredBoolean_(QUIET_MOTION_STORAGE_KEY, Boolean(enabled));
    applyPlaySettings_();
  }

  function now_() {
    return window.performance && typeof window.performance.now === 'function'
      ? window.performance.now()
      : Date.now();
  }

  function isPerfHudRequested_() {
    try {
      const params = new URLSearchParams(window.location.search || '');
      return params.has('debugPerf');
    } catch (e) {
      return false;
    }
  }

  function isPerfHudEnabled_() {
    return Boolean(perfHudEnabled || isPerfHudRequested_() || getStoredBoolean_(PERF_HUD_STORAGE_KEY, false));
  }

  function getPerfLog_() {
    if (Array.isArray(perfLog)) return perfLog;
    try {
      const raw = window.localStorage ? window.localStorage.getItem(PERF_LOG_STORAGE_KEY) : '';
      const parsed = raw ? JSON.parse(raw) : [];
      perfLog = Array.isArray(parsed) ? parsed.slice(-PERF_LOG_LIMIT) : [];
    } catch (e) {
      perfLog = [];
    }
    return perfLog;
  }

  function savePerfLog_() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(PERF_LOG_STORAGE_KEY, JSON.stringify(getPerfLog_().slice(-PERF_LOG_LIMIT)));
      }
    } catch (e) {
      // 計測ログが保存できなくてもHUD表示だけ継続する。
    }
  }

  function formatDuration_(durationMs) {
    const value = Math.max(0, Number(durationMs || 0));
    if (value >= 1000) return (value / 1000).toFixed(2) + 's';
    return Math.round(value) + 'ms';
  }

  function getSearchHistory_() {
    if (searchPerfHistory) return searchPerfHistory;
    try {
      const parsed = JSON.parse(window.localStorage.getItem(SEARCH_PERF_STORAGE_KEY) || '[]');
      searchPerfHistory = Array.isArray(parsed) ? parsed.filter(item => item && typeof item === 'object' && item.id).slice(-5) : [];
      searchPerfHistory.forEach(function(item) {
        if (item.status === 'pending') {
          item.status = 'cancelled';
          item.code = 'previous-session';
        }
        if (item.covers && item.covers.status === 'pending') item.covers.status = 'interrupted';
      });
    } catch (e) { searchPerfHistory = []; }
    return searchPerfHistory;
  }

  function saveSearchPerf_() {
    try { window.localStorage.setItem(SEARCH_PERF_STORAGE_KEY, JSON.stringify(getSearchHistory_())); }
    catch (e) { /* Diagnostics remain usable without storage. */ }
    renderPerfHud_();
  }

  function getSearchPerf_(generation) {
    return isPerfHudEnabled_() && activeSearchPerf && activeSearchPerf.status === 'pending' &&
      (generation === undefined || activeSearchPerf.generation === generation) ? activeSearchPerf : null;
  }

  function cancelSearchPerf_(reason) {
    const trace = activeSearchPerf;
    if (!trace) return;
    activeSearchPerf = null;
    if (trace.cleanup) trace.cleanup();
    if (trace.status === 'pending') {
      trace.status = 'cancelled';
      trace.code = reason || 'cancelled';
      trace.elapsedMs = Math.max(0, now_() - trace.startedAt);
    }
    if (trace.covers && trace.covers.status === 'pending') trace.covers.status = 'interrupted';
    saveSearchPerf_();
  }

  function startSearchPerf_(generation) {
    if (!isPerfHudEnabled_()) return null;
    cancelSearchPerf_('superseded');
    const trace = {
      id: searchPerfSession + '-' + (++searchPerfSequence), generation: generation,
      session: searchPerfSession, at: new Date().toISOString(),
      startedAt: now_(), status: 'pending'
    };
    activeSearchPerf = trace;
    const history = getSearchHistory_();
    history.push(trace);
    // Keep the last successful search even through repeated cancellations.
    while (history.length > 5) {
      const success = history.slice().reverse().find(item => item.status === 'success');
      history.splice(history.findIndex(item => item !== success), 1);
    }
    saveSearchPerf_();
    return trace;
  }

  function dispatchSearchPerf_(trace) {
    if (trace === getSearchPerf_()) trace.dispatchedAt = now_();
  }

  function receiveSearchPerf_(trace, info) {
    if (trace !== getSearchPerf_()) return;
    const token = info.token;
    const receivedAt = token && Number.isFinite(token.finishedAt) ? token.finishedAt : now_();
    const queryAt = token && Number.isFinite(token.startedAt) ? token.startedAt : trace.dispatchedAt;
    trace.receivedAt = receivedAt;
    trace.source = info.source === 'local' ? 'local' : 'GAS';
    trace.api = info.perf || null;
    trace.inputMs = Math.max(0, trace.dispatchedAt - trace.startedAt);
    // These are the winning path's intervals. Parallel losing attempts stay in the log.
    trace.prepareMs = Math.max(0, queryAt - trace.dispatchedAt);
    trace.queryMs = Math.max(0, receivedAt - queryAt);
    saveSearchPerf_();
  }

  function failSearchPerf_(trace, code) {
    if (trace !== getSearchPerf_()) return;
    if (trace.cleanup) trace.cleanup();
    trace.status = 'failed';
    trace.code = code;
    trace.elapsedMs = Math.max(0, now_() - trace.startedAt);
    saveSearchPerf_();
  }

  function renderSearchPerf_(trace, result, count) {
    if (!trace || trace !== getSearchPerf_()) return;
    if (trace.cleanup) trace.cleanup();
    trace.domAt = now_();
    trace.assembleMs = Math.max(0, trace.domAt - trace.receivedAt);
    trace.count = count;
    let frameId = null;
    let deadlineId = null;
    let coverDeadlineId = null;
    let observer = null;
    let images = null;
    let observedVisible = false;
    function cleanup_() {
      if (frameId !== null) window.cancelAnimationFrame(frameId);
      if (deadlineId !== null) window.clearTimeout(deadlineId);
      if (coverDeadlineId !== null) window.clearTimeout(coverDeadlineId);
      if (observer) observer.disconnect();
      frameId = deadlineId = coverDeadlineId = null;
      trace.cleanup = null;
    }
    trace.cleanup = cleanup_;
    function isFallbackCover_(img) {
      return img.classList.contains('book-image-generated-cover') ||
        (typeof NO_IMAGE_URL === 'string' && (img.currentSrc || img.src) === NO_IMAGE_URL);
    }
    function updateCovers_(timedOut) {
      if (activeSearchPerf !== trace || !isPerfHudEnabled_()) return;
      const covers = trace.covers;
      covers.loaded = images.filter(img => img.classList.contains('book-image-loaded') && img.naturalWidth > 0 && !isFallbackCover_(img)).length;
      covers.fallback = images.filter(img => img.classList.contains('book-image-loaded') && img.naturalWidth > 0 && isFallbackCover_(img)).length;
      covers.failed = images.filter(img => img.classList.contains('book-image-loaded') && !img.naturalWidth).length;
      covers.pending = covers.total - covers.loaded - covers.fallback - covers.failed;
      if (!covers.pending || timedOut) {
        covers.status = covers.pending ? 'timeout' : 'settled';
        // Image load/fallback settled, not a guarantee that pixels have painted.
        if (covers.total) covers.elapsedMs = Math.max(0, now_() - trace.startedAt);
        cleanup_();
      }
      saveSearchPerf_();
    }
    function startCovers_() {
      // Include unloaded images with no dimensions yet by using their visible result card.
      // Observe only the initial viewport's results; never force lazy image requests.
      images = Array.from(result.querySelectorAll('img')).filter(function(img) {
        let rect = img.getBoundingClientRect();
        if (!rect.width || !rect.height) {
          const card = img.closest('.book-card, .shelf-book');
          if (card) rect = card.getBoundingClientRect();
        }
        return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
          rect.right > 0 && rect.left < window.innerWidth;
      }).slice(0, 12);
      trace.covers = { scope: 'initial-visible-results-max12', total: images.length, status: 'pending' };
      if (images.length && window.MutationObserver) {
        observer = new window.MutationObserver(function() { updateCovers_(false); });
        images.forEach(img => observer.observe(img, { attributes: true, attributeFilter: ['class'] }));
      }
      coverDeadlineId = window.setTimeout(function() { updateCovers_(true); }, 15000);
      updateCovers_(false);
    }
    function checkFrame_() {
      frameId = null;
      if (trace !== getSearchPerf_()) return;
      if (document.visibilityState === 'hidden' || !result.isConnected) {
        cancelSearchPerf_('hidden-or-detached');
        return;
      }
      const first = result.querySelector(count ? '.book-card, .shelf-book' : '.empty-result');
      let visible = Boolean(first);
      if (first) {
        const rect = first.getBoundingClientRect();
        visible = rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
          rect.right > 0 && rect.left < window.innerWidth;
        for (let node = first; visible && node; node = node.parentElement) {
          const style = window.getComputedStyle(node);
          visible = style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0;
        }
      }
      if (visible && observedVisible) {
        window.clearTimeout(deadlineId);
        deadlineId = null;
        trace.status = 'success';
        const visibleAt = now_();
        trace.totalMs = Math.max(0, visibleAt - trace.startedAt);
        trace.displayWaitMs = Math.max(0, visibleAt - trace.domAt);
        startCovers_();
        recordPerf_('search:visible-opportunity', trace.totalMs, { searchId: trace.id, count: count, local: trace.source === 'local', ok: true });
        return;
      }
      observedVisible = visible;
      frameId = window.requestAnimationFrame(checkFrame_);
    }
    deadlineId = window.setTimeout(function() {
      cleanup_();
      failSearchPerf_(trace, 'DISPLAY_NOT_CONFIRMED');
    }, 5000);
    frameId = window.requestAnimationFrame(checkFrame_);
    saveSearchPerf_();
  }

  function formatClockTime_(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isFinite(date.getTime())) return '-';
    return date.toLocaleTimeString('ja-JP', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: 3,
      hour12: false
    });
  }

  function formatSignedDuration_(durationMs) {
    const value = Number(durationMs);
    if (!Number.isFinite(value)) return '-';
    return (value < 0 ? '-' : '') + formatDuration_(Math.abs(value));
  }

  function summarizePerfMeta_(entry) {
    const meta = entry && entry.meta && typeof entry.meta === 'object' ? entry.meta : {};
    const server = meta.server && typeof meta.server === 'object' ? meta.server : null;
    const parts = [];
    if (meta.searchId) parts.push('#' + meta.searchId);
    if (meta.local === true || meta.api) parts.push(meta.local === true ? 'ローカル' : 'GAS');
    if (meta.ok === true) parts.push('成功');
    if (meta.api) parts.push('api=' + meta.api);
    if (meta.method) parts.push('method=' + meta.method);
    if (meta.count !== undefined) parts.push('count=' + meta.count);
    if (server && server.serverMs !== undefined) parts.push('GAS=' + formatDuration_(server.serverMs));
    if (server && server.cacheStatus) parts.push('cache=' + formatCacheStatus_(server.cacheStatus));
    if (meta.ok === false) parts.push(meta.code === 'CANCELLED' ? '取消' : '失敗');
    if (meta.code) parts.push('code=' + meta.code);
    return parts.join(' / ');
  }

  function formatCacheStatus_(status) {
    const labels = {
      hit: 'HIT',
      'hit-after-lock': 'HIT(待機後)',
      miss: 'MISS',
      'miss-built': 'MISS→再構築',
      'miss-lock-timeout': 'MISS(待機切れ)'
    };
    return labels[String(status || '')] || String(status || '-');
  }

  function ensurePerfHud_() {
    if (perfHudElement) return perfHudElement;

    const hud = document.createElement('section');
    hud.id = 'pwaPerfHud';
    hud.className = 'pwa-perf-hud';
    hud.setAttribute('aria-label', '性能HUD');
    hud.hidden = true;

    const header = document.createElement('div');
    header.className = 'pwa-perf-hud-header';

    const title = document.createElement('p');
    title.className = 'pwa-perf-hud-title';
    title.textContent = 'Perf HUD';
    header.appendChild(title);

    const actions = document.createElement('div');
    actions.className = 'pwa-perf-hud-actions';

    const copyButton = document.createElement('button');
    copyButton.id = 'pwaPerfHudCopy';
    copyButton.type = 'button';
    copyButton.textContent = 'コピー';
    actions.appendChild(copyButton);

    const clearButton = document.createElement('button');
    clearButton.id = 'pwaPerfHudClear';
    clearButton.type = 'button';
    clearButton.textContent = '消す';
    actions.appendChild(clearButton);

    header.appendChild(actions);
    hud.appendChild(header);

    const summary = document.createElement('div');
    summary.id = 'pwaPerfHudSummary';
    summary.className = 'pwa-perf-hud-summary';
    hud.appendChild(summary);

    const rows = document.createElement('div');
    rows.id = 'pwaPerfHudRows';
    rows.className = 'pwa-perf-hud-rows';
    hud.appendChild(rows);

    const note = document.createElement('p');
    note.id = 'pwaPerfHudNote';
    note.className = 'pwa-perf-hud-note';
    note.textContent = '先頭表示は可視状態と次の描画機会の確認（遮蔽・実描画の保証ではありません）。表紙は初期画面内の結果にある最大12枚の読込確定の確認。総時間と表紙は検索確定から、内訳は採用経路の区間時間。下段8件、コピー20件。概算値は端末とGoogleの時計差を含みます';
    hud.appendChild(note);

    copyButton.addEventListener('click', copyPerfLog_);
    clearButton.addEventListener('click', function() {
      cancelSearchPerf_('cleared');
      searchPerfHistory = [];
      saveSearchPerf_();
      perfLog = [];
      savePerfLog_();
      renderPerfHud_();
    });

    document.body.appendChild(hud);
    perfHudElement = hud;
    return hud;
  }

  function renderPerfHud_() {
    const enabled = isPerfHudEnabled_();
    if (document.body) {
      document.body.classList.toggle('pwa-perf-hud-visible', enabled);
    }

    const input = document.getElementById('pwaPerfHudEnabled');
    if (input) input.checked = enabled;

    if (!enabled) {
      if (perfHudElement) perfHudElement.hidden = true;
      return;
    }

    const hud = ensurePerfHud_();
    const rowsEl = document.getElementById('pwaPerfHudRows');
    const summaryEl = document.getElementById('pwaPerfHudSummary');
    const entries = getPerfLog_();
    hud.hidden = false;

    if (summaryEl) {
      const history = getSearchHistory_();
      const latest = history[history.length - 1];
      const search = history.slice().reverse().find(item => item.status === 'success');
      const latestApi = search && search.api;
      const longTasks = entries.filter(entry => String(entry.name || '') === 'longtask').length;
      const latestServer = latestApi && latestApi.meta && latestApi.meta.server && typeof latestApi.meta.server === 'object'
        ? latestApi.meta.server
        : null;
      const latestTransport = latestApi && latestApi.meta && latestApi.meta.transport && typeof latestApi.meta.transport === 'object'
        ? latestApi.meta.transport
        : null;
      const stats = [
        { label: latest && latest.session !== searchPerfSession ? '過去の検索' : '今回の検索', value: latest ? '#' + latest.id + ' ' + ({ pending: '計測中', success: '成功', cancelled: '取消 / ' + (latest.code || ''), failed: '未完了 / ' + (latest.code || '') }[latest.status] || latest.status) : '検索待ち' },
        { label: '保持した成功検索', value: search ? '#' + search.id + (search.session === searchPerfSession ? ' / 今回起動中' : ' / 過去の起動') + ' / ' + (search.source === 'local' ? 'ローカル' : 'GAS') + ' / ' + search.count + '件' : '-' },
        { label: '先頭表示（描画機会後）', value: search ? formatDuration_(search.totalMs) : '-' },
        { label: '入力・UI準備', value: search ? formatDuration_(search.inputMs) : '-' },
        { label: '索引・鮮度等の準備待ち', value: search ? formatDuration_(search.prepareMs) : '-' },
        { label: '検索（採用された経路）', value: search ? formatDuration_(search.queryMs) : '-' },
        { label: '結果組立・DOM追加', value: search ? formatDuration_(search.assembleMs) : '-' },
        { label: '表示待ち', value: search ? formatDuration_(search.displayWaitMs) : '-' },
        { label: '表紙読込確認（初期画面内）', value: search && search.covers ? search.covers.total ? search.covers.total + '枚 / ' + ({ pending: '待機中', settled: '確定', interrupted: '中断', timeout: '未完了' }[search.covers.status]) + (search.covers.elapsedMs !== undefined ? ' ' + formatDuration_(search.covers.elapsedMs) : '') + ' / 成功' + search.covers.loaded + ' 代替' + search.covers.fallback + ' 失敗' + search.covers.failed + ' 待機' + search.covers.pending : '対象なし' : '-' },
        { label: '採用API', value: latestApi ? formatDuration_(latestApi.durationMs) : '-' },
        { label: 'GAS内部', value: latestServer ? formatDuration_(latestServer.serverMs) : '-' },
        { label: '通信・起動等', value: latestServer && latestServer.outsideServerMs !== undefined ? formatDuration_(latestServer.outsideServerMs) : '-' },
        { label: 'リクエスト送信', value: latestTransport ? formatClockTime_(latestTransport.requestSentAtEpochMs) : '-' },
        { label: 'GAS処理開始', value: latestServer ? formatClockTime_(latestServer.serverStartedAtEpochMs) : '-' },
        { label: 'GAS応答準備', value: latestServer ? formatClockTime_(latestServer.serverResponseReadyAtEpochMs) : '-' },
        { label: 'コールバック受信', value: latestTransport ? formatClockTime_(latestTransport.callbackReceivedAtEpochMs) : '-' },
        { label: 'GAS開始前（概算）', value: latestTransport ? formatSignedDuration_(latestTransport.beforeServerApproxMs) : '-' },
        { label: '応答準備後（概算）', value: latestTransport ? formatSignedDuration_(latestTransport.afterServerApproxMs) : '-' },
        { label: 'JSONP文字数', value: latestTransport && latestTransport.jsonpResponseChars !== undefined ? Number(latestTransport.jsonpResponseChars).toLocaleString('ja-JP') : '-' },
        { label: 'キャッシュ', value: latestServer && latestServer.cacheStatus ? formatCacheStatus_(latestServer.cacheStatus) : '-' },
        { label: 'Long task', value: String(longTasks) }
      ];
      summaryEl.innerHTML = '';
      stats.forEach(function(stat) {
        const item = document.createElement('div');
        item.className = 'pwa-perf-hud-stat';
        if (/検索$|^表紙/.test(stat.label)) item.classList.add('is-wide');
        item.title = stat.label + ': ' + stat.value;
        item.innerHTML = '<span class="pwa-perf-hud-stat-label"></span><span class="pwa-perf-hud-stat-value"></span>';
        item.querySelector('.pwa-perf-hud-stat-label').textContent = stat.label;
        item.querySelector('.pwa-perf-hud-stat-value').textContent = stat.value;
        summaryEl.appendChild(item);
      });
    }

    if (!rowsEl) return;
    rowsEl.innerHTML = '';
    entries.slice(-8).reverse().forEach(function(entry) {
      const row = document.createElement('div');
      row.className = 'pwa-perf-hud-row';
      if (Number(entry.durationMs || 0) >= PERF_SLOW_THRESHOLD_MS || entry.name === 'longtask') {
        row.classList.add('is-slow');
      }
      const name = document.createElement('div');
      name.className = 'pwa-perf-hud-name';
      const metaText = summarizePerfMeta_(entry);
      const searchId = entry.meta && entry.meta.searchId;
      const scope = !searchId ? '別処理' : (searchId === (getSearchHistory_().at(-1) || {}).id ? '今回' : '過去');
      const kind = /^sync:/.test(entry.name) ? '同期' : /^api:bookDetail/.test(entry.name) ? '詳細取得・先読み' : /^api:search/.test(entry.name) ? '検索経路' : /^(render:|shelf:)/.test(entry.name) ? '描画処理' : '計測';
      name.textContent = '[' + scope + ' / ' + kind + '] ' + (metaText ? entry.name + ' / ' + metaText : entry.name);
      const time = document.createElement('div');
      time.className = 'pwa-perf-hud-time';
      time.textContent = formatDuration_(entry.durationMs);
      row.appendChild(name);
      row.appendChild(time);
      rowsEl.appendChild(row);
    });
  }

  function copyPerfLog_() {
    const payload = {
      generatedAt: new Date().toISOString(),
      url: window.location.href,
      userAgent: navigator.userAgent,
      searches: getSearchHistory_(),
      entries: getPerfLog_()
    };
    const text = JSON.stringify(payload, null, 2);
    const done = function(ok) {
      const note = document.getElementById('pwaPerfHudNote');
      if (note) note.textContent = ok ? 'コピーしました' : 'コピーできませんでした';
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function() {
        done(true);
      }).catch(function() {
        done(false);
      });
      return;
    }

    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', 'readonly');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      done(ok);
    } catch (e) {
      done(false);
    }
  }

  function recordPerf_(name, durationMs, meta) {
    if (!isPerfHudEnabled_()) return null;
    const entry = {
      name: String(name || 'measure'),
      durationMs: Math.max(0, Math.round(Number(durationMs || 0))),
      at: new Date().toISOString(),
      meta: meta && typeof meta === 'object' ? meta : {}
    };
    const log = getPerfLog_();
    log.push(entry);
    while (log.length > PERF_LOG_LIMIT) log.shift();
    savePerfLog_();
    renderPerfHud_();
    if (window.console && typeof window.console.debug === 'function') {
      window.console.debug('[perf]', entry);
    }
    return entry;
  }

  function startPerf_(name, meta) {
    if (!isPerfHudEnabled_()) return null;
    return {
      name: String(name || 'measure'),
      startedAt: now_(),
      meta: meta && typeof meta === 'object' ? meta : {}
    };
  }

  function endPerf_(token, meta) {
    if (!token) return null;
    token.finishedAt = now_();
    const mergedMeta = Object.assign({}, token.meta || {}, meta || {});
    const durationMs = token.finishedAt - Number(token.startedAt);
    if (mergedMeta.server && typeof mergedMeta.server === 'object') {
      mergedMeta.server = Object.assign({}, mergedMeta.server, {
        outsideServerMs: Math.max(0, Math.round(durationMs - Number(mergedMeta.server.serverMs || 0)))
      });
    }
    return recordPerf_(token.name, durationMs, mergedMeta);
  }

  function observeLongTasks_() {
    if (perfLongTaskObserver || !isPerfHudEnabled_()) return;
    if (!('PerformanceObserver' in window)) return;
    try {
      perfLongTaskObserver = new PerformanceObserver(function(list) {
        list.getEntries().forEach(function(entry) {
          if (Number(entry.duration || 0) >= PERF_LONG_TASK_THRESHOLD_MS) {
            recordPerf_('longtask', entry.duration, {});
          }
        });
      });
      perfLongTaskObserver.observe({ entryTypes: ['longtask'] });
    } catch (e) {
      perfLongTaskObserver = null;
    }
  }

  function setPerfHudEnabled_(enabled) {
    if (!enabled) cancelSearchPerf_('hud-disabled');
    perfHudEnabled = Boolean(enabled);
    setStoredBoolean_(PERF_HUD_STORAGE_KEY, perfHudEnabled);
    if (perfHudEnabled) observeLongTasks_();
    else if (perfLongTaskObserver) {
      perfLongTaskObserver.disconnect();
      perfLongTaskObserver = null;
    }
    renderPerfHud_();
  }

  function getLibrarianText_(key, fallback, data) {
    if (!isLibrarianPresenceEnabled_()) return fallback;
    const entry = LIBRARIAN_TEXTS[key];
    if (Array.isArray(entry)) return chooseLibrarianLine_(key, entry, data && data.view);
    return entry || fallback;
  }

  function moveSensitiveToggleToSettings_() {
    const target = document.getElementById('pwaSensitiveSetting');
    const toggle = document.querySelector('.sensitive-toggle');
    const input = toggle && toggle.querySelector('#sensitiveToggle');
    if (!target || !input) return;

    const row = document.createElement('label');
    row.className = 'pwa-settings-row pwa-settings-toggle-row';
    row.htmlFor = input.id;

    const text = document.createElement('span');
    const title = document.createElement('span');
    const note = document.createElement('span');
    title.id = 'pwaSensitiveTitle';
    note.id = 'pwaSensitiveNote';
    title.className = 'pwa-settings-row-title';
    note.className = 'pwa-settings-row-note';
    title.textContent = 'センシティブ';
    note.textContent = '18禁本の表紙画像の表示を切り替えます';
    text.appendChild(title);
    text.appendChild(note);

    input.setAttribute('aria-labelledby', title.id);
    input.setAttribute('aria-describedby', note.id);
    const control = document.createElement('span');
    control.className = 'pwa-mini-switch';
    control.setAttribute('aria-hidden', 'true');
    row.append(text, input, control);
    toggle.remove();
    target.appendChild(row);
  }

  function setSettingsOpen_(open) {
    const panel = document.getElementById('pwaSettingsPanel');
    const backdrop = document.getElementById('pwaSettingsBackdrop');
    const button = document.getElementById('pwaSettingsButton');
    if (!panel || !backdrop || !button || !document.body) return;

    const isOpen = Boolean(open);
    panel.hidden = !isOpen;
    backdrop.hidden = !isOpen;
    document.body.classList.toggle('pwa-settings-open', isOpen);
    button.setAttribute('aria-expanded', isOpen ? 'true' : 'false');

    if (isOpen) {
      const checkedTheme = panel.querySelector('input[name="pwaTheme"]:checked');
      (checkedTheme || panel).focus({ preventScroll: true });
    } else {
      button.focus({ preventScroll: true });
    }
  }

  function bindFailureTests_() {
    const toggle = document.getElementById('pwaFailureTestsEnabled');
    if (!toggle) return;
    const state = { enabled: false, searchFailure: false, calls: 0 };
    const panel = document.createElement('aside');
    panel.id = 'pwaFailureTestPanel';
    panel.setAttribute('aria-label', '失敗再現の検証パネル');
    panel.hidden = true;
    panel.innerHTML = '<button type="button" id="pwaTestFail">検索通信を失敗させる</button><button type="button" id="pwaTestResume">検索通信を復旧</button><button type="button" id="pwaTestIme">変換中のEnterを検証</button><output aria-live="polite"></output>';
    document.body.appendChild(panel);
    const output = panel.querySelector('output');
    state.render = function() {
      panel.hidden = !state.enabled;
      output.textContent = '検索要求 ' + state.calls + (state.searchFailure ? ' / 失敗モード' : ' / 通常');
      panel.querySelector('#pwaTestFail').setAttribute('aria-pressed', String(state.searchFailure));
    };
    window.ShumiLibraryTestMode = state;
    toggle.checked = false;
    toggle.addEventListener('change', function() {
      state.enabled = toggle.checked;
      state.searchFailure = false;
      state.calls = 0;
      state.render();
    });
    panel.querySelector('#pwaTestFail').addEventListener('click', function() { state.searchFailure = true; state.render(); });
    panel.querySelector('#pwaTestResume').addEventListener('click', function() { state.searchFailure = false; state.render(); });
    panel.querySelector('#pwaTestIme').addEventListener('click', function() {
      const input = document.getElementById('keyword');
      if (!input) return;
      const before = state.calls;
      input.focus();
      input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true }));
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
      output.textContent = '変換中Enterの検索要求 ' + (state.calls - before) + (state.searchFailure ? ' / 失敗モード' : ' / 通常');
    });
    state.render();
  }

  function bindStartupIndexNotice_() {
    const manager = window.ShumiLibraryLocalIndex;
    const notice = document.getElementById('pwaIndexNotice');
    if (!notice || !manager || !manager.getStartupSync) return;
    const title = document.getElementById('pwaIndexTitle');
    const hint = document.getElementById('pwaIndexHint');
    const eventName = 'shumi-library-startup-sync';
    let elapsed = false;
    let showTimer;

    function dismiss() {
      notice.classList.add('is-leaving');
      window.setTimeout(function() { notice.hidden = true; }, 180);
    }

    function render() {
      const { phase, saved, done } = manager.getStartupSync();
      const failed = phase === 'failed';
      if (done) {
        document.removeEventListener(eventName, render);
        window.clearTimeout(showTimer);
        if (phase === 'unchanged' || phase === 'offline' || (notice.hidden && !failed)) {
          if (!notice.hidden) dismiss();
          return;
        }
      } else if (!elapsed) {
        return;
      }

      const labels = {
        loading: '蔵書を準備中',
        checking: '蔵書の更新を確認中',
        downloading: saved ? '最新の蔵書を取得中' : '蔵書データを取得中',
        updated: '蔵書を更新しました',
        failed: saved ? '更新できませんでした' : '取得できませんでした'
      };
      title.textContent = labels[phase];
      hint.textContent = failed
        ? (saved ? '保存分は残っています' : '通信をご確認ください')
        : (!done && saved ? '保存分で検索できます' : '');
      notice.dataset.phase = phase;
      notice.hidden = false;
      if (done) window.setTimeout(dismiss, failed ? 3500 : 1500);
    }

    document.addEventListener(eventName, render);
    showTimer = window.setTimeout(function() {
      elapsed = true;
      render();
    }, Math.max(0, 500 - window.performance.now()));
    if (manager.getStartupSync().done) render();
  }

  function bindLocalIndexRefresh_() {
    const button = document.getElementById('pwaUpdateLocalIndex');
    const status = document.getElementById('pwaLocalIndexUpdateStatus');
    const lastUpdated = document.getElementById('pwaLocalIndexLastUpdated');
    if (!button || !status || !lastUpdated) return;

    let mode = 'idle';
    let failureReason = '';
    function manager_() {
      return window.ShumiLibraryLocalIndex || null;
    }
    function render_() {
      const manager = manager_();
      const updatedAt = manager && typeof manager.getLastSuccessfulUpdateAt === 'function'
        ? manager.getLastSuccessfulUpdateAt()
        : '';
      if (updatedAt) {
        const date = new Date(updatedAt);
        lastUpdated.textContent = Number.isNaN(date.getTime())
          ? '最終更新: 時刻を確認できません'
          : '最終更新: ' + date.toLocaleString('ja-JP', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit'
          });
      } else {
        lastUpdated.textContent = '最終更新: 記録なし';
      }

      if (mode === 'updating') {
        status.textContent = '蔵書データを取得しています…';
      } else if (mode === 'failed') {
        status.textContent = failureReason === 'offline'
          ? 'オフラインです。前のデータを保持しています。'
          : '更新できませんでした。前のデータを保持しています。';
      } else if (mode === 'success') {
        const persistence = manager && typeof manager.getPersistenceState === 'function'
          ? manager.getPersistenceState()
          : 'unknown';
        status.textContent = persistence === 'saving'
          ? '更新しました。端末への保存を確認中です。'
          : persistence === 'failed'
            ? '更新しましたが、端末への保存に失敗しました。'
            : '蔵書データを更新しました。';
      } else {
        status.textContent = '表示が古いときにデータを再取得します';
      }
    }

    document.addEventListener('shumi-library-local-index-ready', function(event) {
      if (event && event.detail && event.detail.updated && mode !== 'updating') mode = 'success';
      render_();
    });
    document.addEventListener('shumi-library-local-index-persistence', function() {
      render_();
    });
    const manager = manager_();
    if (manager && typeof manager.whenLoaded === 'function') {
      Promise.resolve(manager.whenLoaded()).then(render_).catch(render_);
    } else {
      render_();
    }

    button.addEventListener('click', function() {
      if (button.disabled) return;
      const indexManager = manager_();
      if (!indexManager || typeof indexManager.forceRefresh !== 'function') {
        mode = 'failed';
        failureReason = 'failed';
        render_();
        return;
      }

      mode = 'updating';
      failureReason = '';
      button.disabled = true;
      button.setAttribute('aria-busy', 'true');
      render_();
      Promise.resolve(indexManager.forceRefresh()).then(function(result) {
        if (result && result.success) {
          mode = 'success';
          failureReason = '';
        } else {
          mode = 'failed';
          failureReason = result && result.reason || 'failed';
        }
        render_();
      }).catch(function() {
        mode = 'failed';
        failureReason = 'failed';
        render_();
      }).finally(function() {
        button.disabled = false;
        button.setAttribute('aria-busy', 'false');
      });
    });
  }

  function bindSettingsPanel_() {
    const panel = document.getElementById('pwaSettingsPanel');
    const backdrop = document.getElementById('pwaSettingsBackdrop');
    const button = document.getElementById('pwaSettingsButton');
    const closeButton = document.getElementById('pwaSettingsClose');
    if (!panel || !backdrop || !button || !closeButton) return;

    moveSensitiveToggleToSettings_();
    bindFailureTests_();
    bindLocalIndexRefresh_();
    applyTheme_(getStoredTheme_());
    applyPlaySettings_();

    button.addEventListener('click', function() {
      setSettingsOpen_(button.getAttribute('aria-expanded') !== 'true');
    });
    closeButton.addEventListener('click', function() {
      setSettingsOpen_(false);
    });
    backdrop.addEventListener('click', function() {
      setSettingsOpen_(false);
    });
    const seriesStatusEntry = document.getElementById('pwaSeriesStatusEntry');
    if (seriesStatusEntry) {
      seriesStatusEntry.addEventListener('click', function() {
        setSettingsOpen_(false);
      });
    }
    panel.querySelectorAll('input[name="pwaTheme"]').forEach(input => {
      input.addEventListener('change', function() {
        if (input.checked) setTheme_(input.value);
      });
    });
    const librarianInput = document.getElementById('pwaLibrarianPresence');
    if (librarianInput) {
      librarianInput.addEventListener('change', function() {
        setLibrarianPresence_(librarianInput.checked);
      });
    }
    const quietMotionInput = document.getElementById('pwaQuietMotion');
    if (quietMotionInput) {
      quietMotionInput.addEventListener('change', function() {
        setQuietMotion_(quietMotionInput.checked);
      });
    }
    const perfInput = document.getElementById('pwaPerfHudEnabled');
    if (perfInput) {
      perfInput.addEventListener('change', function() {
        setPerfHudEnabled_(perfInput.checked);
      });
    }
    perfHudEnabled = isPerfHudEnabled_();
    if (perfHudEnabled) observeLongTasks_();
    renderPerfHud_();
    document.addEventListener('keydown', function(event) {
      if (event.key === 'Escape' && button.getAttribute('aria-expanded') === 'true') {
        setSettingsOpen_(false);
      }
    });
  }

  window.ShumiLibraryPwa = {
    isPwaShell: true,
    isLibrarianPresenceEnabled: isLibrarianPresenceEnabled_,
    isQuietMotionEnabled: isQuietMotionEnabled_,
    getLibrarianText: getLibrarianText_,
    perfStart: startPerf_,
    perfEnd: endPerf_,
    recordPerf: recordPerf_,
    startSearch: startSearchPerf_,
    getSearch: getSearchPerf_,
    cancelSearch: cancelSearchPerf_,
    dispatchSearch: dispatchSearchPerf_,
    receiveSearch: receiveSearchPerf_,
    failSearch: failSearchPerf_,
    renderSearch: renderSearchPerf_,
    handleApiFailure: function(error) {
      if (error && error.code === 'OFFLINE') {
        setBanner_(OFFLINE_MESSAGE, 'error');
        return;
      }
      setBanner_(API_ERROR_MESSAGE, 'error');
    },
    clearApiFailure: function() {
      if (currentBannerKind !== 'update' && (!navigator || navigator.onLine !== false)) {
        clearBanner_();
      }
    }
  };

  window.addEventListener('online', syncOnlineState_);
  window.addEventListener('error', function(event) {
    const script = event.target;
    if (script?.tagName === 'SCRIPT' && script.src && new URL(script.src).origin === window.location.origin) shellAssetFailed = true;
  }, true);
  window.addEventListener('pagehide', function() { cancelSearchPerf_('pagehide'); });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'hidden') cancelSearchPerf_('hidden');
  });
  window.addEventListener('offline', syncOnlineState_);
  window.addEventListener('beforeinstallprompt', function(event) {
    event.preventDefault();
    installPromptEvent = event;
    window.setTimeout(showInstallBanner_, 1800);
  });
  window.addEventListener('appinstalled', dismissInstallPrompt_);
  window.addEventListener('focus', function() {
    notifyShellReady_();
    requestServiceWorkerUpdate_(false);
  });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') {
      notifyShellReady_();
      requestServiceWorkerUpdate_(false);
    }
  });
  if (window.matchMedia) {
    const standaloneMedia = window.matchMedia('(display-mode: standalone)');
    if (standaloneMedia && typeof standaloneMedia.addEventListener === 'function') {
      standaloneMedia.addEventListener('change', syncBodyState_);
    }
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function(event) {
      if (event.data?.type !== 'CHECK_SHELL') return;
      if (shellNeedsRecovery && event.data.revision) {
        if (!reloadForUpdate) {
          try {
            const key = 'shumiLibrary.shellRecovery.v1';
            if (sessionStorage.getItem(key) === event.data.revision) return;
            sessionStorage.setItem(key, event.data.revision);
          } catch (error) { return; }
          reloadForUpdate = true;
          window.location.reload();
        }
      } else {
        notifyShellReady_();
      }
    });
    navigator.serviceWorker.addEventListener('controllerchange', function() {
      if (reloadForUpdate) {
        window.location.reload();
      } else {
        notifyShellReady_();
      }
    });
  }

  window.addEventListener('DOMContentLoaded', function() {
    syncBodyState_();
    shellNeedsRecovery = !isShellHealthy_();
    notifyShellReady_();
    bindSettingsPanel_();
    bindStartupIndexNotice_();
    syncOnlineState_();
    window.setTimeout(showIosInstallHint_, 3500);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js')
        .then(function(registration) {
          watchServiceWorkerUpdate_(registration);
          requestServiceWorkerUpdate_(true);
        })
        .catch(function(error) {
          console.warn('service worker registration failed:', error);
        });
    }
  });
})();

;// Small Pages entry point. The GAS UI can keep using the original flat map.
(() => {
  const files = {"shelves":"./assets/room/shelves.e129822e08.bin","librarian":"./assets/room/librarian.964e580013.bin","code":"./assets/js/room-guide.4aed4db8a8.js"};
  const sessions = new Map();
  const asset = {
    room: () => room,
    mini: () => librarian,
    hasReader: () => !!librarian,
    portrait: () => librarian?.portrait
  };
  let directory, room, librarian, release;
  // A failed import can remain in the document's module map after reconnecting.
  // Retry only on a subsequent open. The worker still keys by fingerprint.
  let moduleLoad, attempt = 0;
  function loadModule(url) {
    return moduleLoad ||= import(attempt ? url + '?retry=' + attempt : url).catch(error => {
      moduleLoad = null;
      attempt++;
      throw error;
    });
  }

  async function unpack(url, signal, asJSON) {
    const response = await fetch(url, {signal});
    if (!response.ok || !response.body) throw Error('Map resource unavailable');
    const data = new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
    return asJSON ? data.json() : new Uint8Array(await data.arrayBuffer());
  }

  function close(host) {
    const current = sessions.get(host);
    if (!current) return;
    sessions.delete(host);
    if (directory === host) directory = null;
    current.cancel();
    if (!sessions.size) release = setTimeout(() => {room = librarian = null}, 45000);
  }

  function start(host, book, groups) {
    if (!host || !window.DecompressionStream || !(window.WebGLRenderingContext || window.WebGL2RenderingContext)) return false;
    if (sessions.has(host)) return true;
    clearTimeout(release);
    const controller = new AbortController();
    const {signal} = controller;
    let view;
    const waiting = document.createElement('button');
    waiting.type = 'button';
    waiting.className = 'room-load';
    waiting.textContent = '平面図で見る';
    waiting.title = '立体図の読み込みを中止して平面図を使う';
    const parent = book ? host : host.closest('.shelf-room-map-overlay');
    const anchor = parent?.querySelector('.shelf-room-map-modal-close') || host.querySelector('.room-map-directory-title');
    const show = setTimeout(() => {
      if (anchor && host.isConnected) anchor.before(waiting);
    }, 160);
    const timeout = setTimeout(fallback, 15000);
    function clean() {
      clearTimeout(show);
      clearTimeout(timeout);
      if (document.activeElement === waiting) anchor?.focus({preventScroll:true});
      waiting.remove();
    }
    function fallback() {
      if (signal.aborted) return;
      close(host);
      if (book && host.open && host.isConnected) {
        const meta = host.querySelector('.shelf-room-map-modal-meta');
        if (!meta.textContent.endsWith('平面図で表示中')) meta.textContent += '　平面図で表示中';
        showRoomMapLibrarian_(host, book.config.key, book.config.librarian);
      }
    }
    const session = {
      cancel() {
        controller.abort();
        clean();
        view?.close(host);
      },
      select: id => view?.select?.(id)
    };
    sessions.set(host,session);
    waiting.onclick = fallback;
    const presence = document.body.classList.contains('pwa-librarian-presence');
    const resource = name => new URL(files[name], document.baseURI).href;
    const code = loadModule(resource('code'));
    const shelves = room || unpack(resource('shelves'), signal, false);
    const reader = !presence ? null : librarian || unpack(resource('librarian'), signal, true).catch(() => null);
    Promise.all([code,shelves,reader]).then(([module,geometry,model]) => {
      if (signal.aborted) return;
      if (!host.isConnected || (book && !host.open)) return close(host);
      clean();
      room = geometry;
      if (model) librarian = model;
      asset.map = module.map;
      if (book) {
        view = module.guide;
        if (!view.open(host,book.book,book.config,book.position,asset)) fallback();
      } else {
        view = module.directory(host,asset,fallback,groups);
      }
    }).catch(fallback);
    return true;
  }

  window.LibraryRoom = {
    book: (host,book,config,position) => start(host,{book,config,position}),
    directory(host, groups) {
      if (directory && directory !== host) close(directory);
      if (start(host, null, groups)) directory = host;
    },
    select: (host,id) => sessions.get(host)?.select(id),
    closeDirectory: () => close(directory),
    close
  };
})();
