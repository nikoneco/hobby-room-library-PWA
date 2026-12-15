const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const docs = path.join(root, 'docs');

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

const index = read(path.join(docs, 'index.html'));
const manifest = JSON.parse(read(path.join(docs, 'manifest.webmanifest')));
const sw = read(path.join(docs, 'sw.js'));
const pagesWorkflowPath = path.join(root, '.github', 'workflows', 'deploy-pages.yml');
const pagesWorkflow = read(pagesWorkflowPath);
const pwaCssForMenu = read(path.join(docs, 'assets', 'css', 'pwa.css'));
const pwaClientForMenu = read(path.join(docs, 'assets', 'js', 'pwa-client.js'));
const shelfClientForMenu = read(path.join(docs, 'assets', 'js', 'script.shelf.js'));
const serverSource = read(path.join(root, 'Webアプリ.js'));
const shimTemplate = require('./page-sources').readPage('gas-run-shim.js');
const gasRunShimAssetMatch = index.match(/\.\/assets\/js\/(gas-run-shim\.[0-9a-f]{10}\.js)/);

[
  'manifest.webmanifest',
  'offline.html',
  'sw.js',
  'assets/css/pwa.css',
  'assets/js/gas-run-shim.js',
  'assets/js/pwa-client.js',
  'assets/logo.png',
  'assets/librarian-presence.jpg',
  'assets/splash-lantern.png',
  'assets/splash-lantern.jpg',
  'assets/icons/icon-lantern-192.png',
  'assets/icons/icon-lantern-512.png',
  'assets/icons/apple-touch-icon-lantern-180.png'
].forEach(relativePath => {
  assert(fs.existsSync(path.join(docs, relativePath)), `${relativePath} exists`);
});

[
  path.join('assets', 'logo.png'),
  path.join('assets', 'splash-lantern.png'),
  path.join('assets', 'icons', 'icon-lantern-192.png'),
  path.join('assets', 'icons', 'icon-lantern-512.png'),
  path.join('assets', 'icons', 'apple-touch-icon-lantern-180.png')
].forEach(relativePath => {
  const signature = fs.readFileSync(path.join(docs, relativePath)).subarray(0, 8);
  assert(signature.equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), `${relativePath} is a PNG`);
});

{
  const signature = fs.readFileSync(path.join(docs, 'assets', 'librarian-presence.jpg')).subarray(0, 3);
  assert(signature.equals(Buffer.from([0xff, 0xd8, 0xff])), 'assets/librarian-presence.jpg is a JPEG');
}

{
  const signature = fs.readFileSync(path.join(docs, 'assets', 'splash-lantern.jpg')).subarray(0, 3);
  assert(signature.equals(Buffer.from([0xff, 0xd8, 0xff])), 'assets/splash-lantern.jpg is a JPEG');
}

assert(!index.includes('HtmlService.createHtmlOutputFromFile'), 'static index has no GAS template includes');
assert(index.includes('rel="manifest" href="./manifest.webmanifest"'), 'static index references manifest');
assert(index.includes('rel="apple-touch-icon" href="./assets/icons/apple-touch-icon-lantern-180.png"'), 'static index references renamed lantern apple touch icon');
assert(index.includes('interactive-widget=resizes-content'), 'static index requests keyboard viewport resizing');
assert(index.includes('name="theme-color" content="#0f0e13"'), 'static index uses shikon PWA theme color');
assert(index.includes('rel="preconnect" href="https://script.google.com"'), 'static index preconnects to GAS endpoint host');
assert(index.includes('rel="preconnect" href="https://script.googleusercontent.com"'), 'static index preconnects to GAS response host');
assert(index.includes('id="pwa-critical-style"'), 'static index includes critical shell paint style');
assert(index.includes('html{background:#0f0e13'), 'critical style paints shikon shell before CSS loads');
assert(index.includes('<body class="sandbox-redesign pwa-theme-shikon">'), 'static shell defaults to shikon before the client applies stored preferences');
assert(index.includes('apple-mobile-web-app-status-bar-style" content="black-translucent"'), 'static index uses translucent iOS standalone status bar');
assert(!index.includes('pwaLaunchSplash') && !index.includes('splash-lantern.jpg'), 'hidden splash is not loaded on startup');
assert(index.includes('id="pwaNetworkBanner"'), 'static index includes offline/network banner');
assert(gasRunShimAssetMatch, 'static index loads a fingerprinted GAS JSONP shim');
assert(fs.existsSync(path.join(docs, 'assets', 'js', gasRunShimAssetMatch[1])), 'fingerprinted GAS JSONP shim exists');
assert(sw.includes(`./assets/js/${gasRunShimAssetMatch[1]}`), 'service worker precaches the fingerprinted GAS JSONP shim');
assert(/\.\/assets\/js\/pwa-client\.[0-9a-f]{10}\.js/.test(index), 'static index versions the PWA client with its shell');
assert(/\.\/assets\/css\/pwa\.[0-9a-f]{10}\.css/.test(index), 'static index versions PWA CSS with its shell');
assert(/\.\/assets\/css\/tokens\.[0-9a-f]{10}\.css/.test(index), 'static index versions its color tokens');
assert(index.includes('name="pwa-shell-revision"'), 'static index identifies the release snapshot');
assert(index.includes('width="33" height="33" fill="none" stroke="currentColor"'), 'door icon stays bounded while CSS is unavailable');
assert(!index.includes('assets/logo.png'), 'hidden legacy logo is not loaded on startup');
assert(index.includes('id="pwaSettingsButton"'), 'static index includes PWA settings button');
assert(index.includes('id="pwaSettingsPanel"'), 'static index includes PWA settings panel');
assert(index.includes('id="pwaIndexNotice" role="status" aria-live="polite" aria-atomic="true" hidden') &&
  index.includes('id="pwaIndexTitle"') && index.includes('id="pwaIndexHint"') &&
  pwaClientForMenu.includes('bindStartupIndexNotice_();'), 'accessible sync notice is wired into the PWA header');
assert(pwaCssForMenu.includes('index-notice-travel') && pwaCssForMenu.includes('body.pwa-quiet-motion #pwaIndexNotice'),
  'startup activity indicator honors the app motion preference');
assert(index.includes('id="detailMedia"'), 'static index includes the series media filter');
assert(index.includes('aria-label="メニューを開く"'), 'static index labels the top-right control as a menu');
assert(index.includes('id="pwaSeriesStatusEntry"'), 'static menu includes the series status entry');
assert(index.includes('id="pwaUpdateLocalIndex"') && index.includes('キャッシュを強制更新') && index.includes('通常は自動更新されます'),
  'static menu includes the manual local-library index refresh action');
assert(index.indexOf('id="pwaUpdateLocalIndex"') < index.indexOf('id="pwaPerfHudEnabled"'),
  'manual refresh action appears in the Development section before its existing controls');
assert(index.includes('id="pwaLocalIndexUpdateStatus"') && index.includes('id="pwaLocalIndexLastUpdated"'),
  'manual refresh action exposes separate status and last-update text');
assert(index.includes('data-action="series-status"'), 'static menu routes to the series status screen');
assert(!index.includes('series-status-cta-card'), 'static home no longer promotes the occasional series status action');
assert(pwaCssForMenu.includes('.pwa-settings-action-row'), 'static PWA styles the series status menu action');
assert(pwaClientForMenu.includes("document.getElementById('pwaSeriesStatusEntry')"), 'static PWA closes the menu after selecting series status');
assert(pwaClientForMenu.includes("document.getElementById('pwaUpdateLocalIndex')") &&
  pwaClientForMenu.includes('indexManager.forceRefresh()'),
  'static PWA connects the manual refresh action to the local index manager');
assert(pwaClientForMenu.includes("shumi-library-local-index-persistence"),
  'static PWA reports IndexedDB persistence separately from acquisition success');
assert(shelfClientForMenu.includes('getNextSeriesStatusFilter_'), 'static series status screen includes summary filter toggling');
assert(shelfClientForMenu.includes('aria-pressed="false"'), 'static series status filters expose pressed state');
assert(index.includes('id="pwaLibrarianPresence"'), 'static index includes librarian presence setting');
assert(/<body class="[^"]*\bsandbox-redesign\b/.test(index), 'static index enables the night library redesign');
assert(index.includes('id="appBrandResetBtn"'), 'static index includes the redesigned brand reset button');
assert(index.includes('id="appBrandLibrarianImage"'), 'static index includes the librarian brand image');
assert(index.includes('class="preview-brand-wordmark"'), 'static index includes the outlined English wordmark');
assert(index.includes('aria-label="Hobby Room Library"'), 'English wordmark has a text alternative');
assert(index.includes('本と、出会いなおす。'), 'static index includes the updated library tagline');
assert(!index.includes('個人の蔵書を探す、眺める。'), 'static index removes the previous library tagline');
assert(index.includes('id="pwaQuietMotion"'), 'static index includes quiet motion setting');
assert(index.includes('id="pwaPerfHudEnabled"'), 'static index includes performance HUD setting');
['shinhaku', 'kohi', 'shikon', 'kohaku'].forEach(value => {
  assert(index.includes(`name="pwaTheme" value="${value}"`), `static index includes ${value} theme option`);
});
['深碧', '紅緋', '紫紺', '琥珀'].forEach(label => {
  assert(index.includes(`<span>${label}</span>`), `static index labels ${label} theme`);
});
assert(pagesWorkflow.includes('actions/setup-node@v5'), 'Pages workflow sets up Node.js');
assert(pagesWorkflow.includes('node tools/build-pages.js'), 'Pages workflow builds docs artifact before checks');
assert(pagesWorkflow.includes('node tools/check-project-identity.js'), 'Pages workflow checks PWA project identity before deploy');
assert(pagesWorkflow.includes('node tools/check-client-js.js'), 'Pages workflow checks client JavaScript before deploy');
assert(pagesWorkflow.includes('node tools/check-client-css.js'), 'Pages workflow checks client CSS before deploy');
assert(pagesWorkflow.includes('node tools/check-pages.js'), 'Pages workflow checks static Pages artifact before deploy');
assert(pagesWorkflow.includes('node tools/check-server-api.js'), 'Pages workflow checks GAS API surface before deploy');
assert(pagesWorkflow.includes('node tools/check-gas-public-surface.js'), 'Pages workflow checks public GAS JSONP allowlist before deploy');
assert(pagesWorkflow.includes('node tools/check-local-index.js'), 'Pages workflow checks local search index before deploy');
assert(pagesWorkflow.includes("- '*.js'"), 'Pages workflow verifies root GAS JavaScript changes');
assert(pagesWorkflow.includes('- appsscript.json'), 'Pages workflow verifies Apps Script manifest changes');
assert(pagesWorkflow.includes('- .claspignore'), 'Pages workflow verifies clasp scope changes');
assert(pagesWorkflow.includes('actions/upload-pages-artifact@v4'), 'Pages workflow uploads docs artifact');
assert(pagesWorkflow.includes('path: docs'), 'Pages workflow deploys docs directory');
assert(pagesWorkflow.includes('pages: write'), 'Pages workflow has pages write permission');
assert(pagesWorkflow.includes('id-token: write'), 'Pages workflow has OIDC permission');
assert(pagesWorkflow.includes('actions/deploy-pages@v5'), 'Pages workflow deploys to GitHub Pages');

[
  'style.legacy-core.css',
  'style.legacy-modal.css',
  'style.shelf.css',
  'style.modern-core.css',
  'style.modern-modal.css',
  'style.modern-shelf.css',
  'style.responsive.css',
  'style.night-library.css'
].forEach(fileName => {
  const source = read(path.join(docs, 'assets', 'css', fileName));
  const versioned = true;
  const digest = crypto.createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex').slice(0, 10);
  const linked = versioned ? fileName.replace(/\.css$/, `.${digest}.css`) : fileName;
  assert(index.includes(`href="./assets/css/${linked}"`), `static index references ${linked}`);
  assert(sw.includes(`"./assets/css/${linked}"`), `service worker caches matching ${linked}`);
  if (versioned) {
    assert(read(path.join(docs, 'assets', 'css', linked)) === source, `versioned stylesheet matches ${fileName}`);
  }
  assert(!/^\s*<style>/i.test(source), `${fileName} has no <style> wrapper`);
});

[
  'script.state.js',
  'script.images.js',
  'script.search.js',
  'script.render.js',
  'script.shelf.js',
  'script.modal.js',
  'script.boot.js'
].forEach(fileName => {
  const hashedPattern = new RegExp(`\\./assets/js/${fileName.replace('.js', '')}\\.[a-f0-9]{10}\\.js`);
  assert(hashedPattern.test(index), `static index references hashed ${fileName}`);
  const source = read(path.join(docs, 'assets', 'js', fileName));
  assert(!/^\s*<script>/i.test(source), `${fileName} has no <script> wrapper`);
});

assert(manifest.name === '趣味部屋図書館', 'manifest name is set');
const publicManifestUrl = 'https://nikoneco.github.io/hobby-room-library-PWA/manifest.webmanifest';
const publicStartUrl = new URL(manifest.start_url, publicManifestUrl);
const publicScopeUrl = new URL(manifest.scope, publicManifestUrl);
// Manifest IDs resolve against the start_url origin, not the manifest directory.
// Preserve existing installs; moving this ID to the library path makes a new app.
const appIdBase = publicStartUrl.origin + '/';
const resolvedAppId = new URL(manifest.id, appIdBase);
const previousAppId = new URL('./', appIdBase);
assert(manifest.id === '/', 'manifest explicitly pins the existing origin-root identity');
assert(resolvedAppId.href === previousAppId.href && resolvedAppId.href === 'https://nikoneco.github.io/',
  'manifest preserves the resolved identity of existing library installs');
assert(publicStartUrl.href === 'https://nikoneco.github.io/hobby-room-library-PWA/',
  'manifest start_url resolves to the library, not another same-origin app');
assert(publicScopeUrl.href === publicStartUrl.href,
  'manifest scope remains confined to the library directory');
assert(resolvedAppId.href !== new URL('/Sudoku/', appIdBase).href,
  'library identity differs from the Sudoku identity');
assert(manifest.lang === 'ja', 'manifest language is Japanese');
assert(manifest.display === 'standalone', 'manifest display is standalone');
assert(Array.isArray(manifest.display_override) && manifest.display_override.includes('standalone'), 'manifest has display override fallback');
assert(manifest.theme_color === '#0f0e13', 'manifest theme color matches shikon app shell');
assert(manifest.background_color === '#0f0e13', 'manifest launch background matches shikon app shell');
assert(manifest.background_color === '#0f0e13', 'manifest splash background matches shikon app shell');
assert(manifest.start_url === './', 'manifest start_url stays within docs scope');
assert(Array.isArray(manifest.categories) && manifest.categories.includes('books'), 'manifest declares library category');
assert(manifest.prefer_related_applications === false, 'manifest keeps web app as preferred app');
assert(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest has install icons');
assert(manifest.icons.some(icon => icon.src === './assets/icons/icon-lantern-192.png'), 'manifest references renamed 192px lantern icon');
assert(manifest.icons.some(icon => icon.src === './assets/icons/icon-lantern-512.png'), 'manifest references renamed 512px lantern icon');
assert(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 3, 'manifest has app shortcuts');
assert(!manifest.shortcuts.some(item => item.url === './?launch=recent'), 'manifest omits recent-book shortcut');
assert(manifest.shortcuts.some(item => item.url === './?launch=search'), 'manifest has search shortcut');
assert(manifest.shortcuts.some(item => item.url === './?launch=bookshelf'), 'manifest has bookshelf shortcut');
assert(manifest.shortcuts.some(item => item.url === './?launch=random'), 'manifest has random shortcut');

assert(sw.includes('offline.html'), 'service worker caches offline fallback');
assert(/shumi-library-pwa-[a-f0-9]{12}/.test(sw), 'service worker cache name is content hashed');
assert(!sw.includes('./assets/logo.png'), 'hidden legacy logo is excluded from precache');
assert(sw.includes('./assets/librarian-presence.jpg'), 'service worker caches librarian presence logo');
for (const name of ['room-map', 'room-map-librarian', 'room-map-walk']) {
  const file = name + '.webp';
  const image = fs.readFileSync(path.join(docs, 'assets', file));
  assert(image.toString('ascii', 8, 12) === 'WEBP', file + ' is a WebP asset');
  assert(sw.includes('./assets/' + file), file + ' is available for offline guidance');
}
assert(!sw.includes('splash-lantern.'), 'hidden splash images are excluded from precache');
assert(/\.\/assets\/js\/script\.state\.[a-f0-9]{10}\.js/.test(sw), 'service worker caches hashed state script');
assert(/\.\/assets\/css\/style\.responsive\.[0-9a-f]{10}\.css/.test(sw), 'service worker caches versioned responsive CSS');
assert(sw.includes('./assets/icons/icon-lantern-192.png'), 'service worker caches renamed 192px lantern icon');
assert(sw.includes('./assets/icons/icon-lantern-512.png'), 'service worker caches renamed 512px lantern icon');
assert(sw.includes('./assets/icons/apple-touch-icon-lantern-180.png'), 'service worker caches renamed apple touch lantern icon');
assert(sw.includes('SKIP_WAITING'), 'service worker supports update activation');
assert(sw.includes("const NAVIGATION_FALLBACK = './index.html'"), 'service worker uses cached app shell for offline navigation');
assert(sw.includes('isAppShellUrl_'), 'service worker recognizes app shell assets');
assert(sw.includes("if (request.mode === 'navigate')"), 'service worker handles app navigation requests');
assert(sw.includes('event.respondWith(loadNavigation_(request))'), 'navigation reads its own release snapshot and can recover evicted HTML');
assert(!sw.includes('caches.match('), 'shell and runtime lookups never search unrelated release caches');
assert(sw.includes("const CACHE_PREFIX = 'shumi-library-pwa-'"), 'service worker scopes cache cleanup to this app prefix');
assert(sw.includes('key.startsWith(CACHE_PREFIX)'), 'service worker preserves foreign origin caches');
assert(sw.includes('async function validateShell_'), 'worker validates a complete matching shell before installation succeeds');
assert(sw.includes('event.waitUntil('), 'service worker keeps cache writes alive through waitUntil');
assert(sw.includes('return cached || Response.error()'), 'failed assets never receive an offline HTML response');

const buildScript = read(path.join(root, 'tools', 'build-pages.js'));
assert(buildScript.includes("crypto.createHash('sha256')"), 'build script hashes app shell for service worker cache');
assert(buildScript.includes('buildAppShellCacheName_'), 'build script derives service worker cache name from app shell');
assert(buildScript.includes("const CACHE_PREFIX = 'shumi-library-pwa-'"), 'build script emits app-scoped cache cleanup');
assert(require('./page-sources').readPage('service-worker.js').includes('validateShell_'), 'build script emits snapshot validation');

const pwaCss = read(path.join(docs, 'assets', 'css', 'pwa.css'));
const nightCss = read(path.join(docs, 'assets', 'css', 'style.night-library.css'));
const pwaClient = read(path.join(docs, 'assets', 'js', 'pwa-client.js'));
{
  const applyUpdate = pwaClient.match(/  function applyServiceWorkerUpdate_\(worker\) \{[\s\S]*?\n  \}/)[0];
  const messages = [];
  const old = { state: 'redundant', postMessage() { throw new Error('obsolete worker must not receive update'); } };
  const current = { state: 'installed', postMessage(message) { messages.push(message.type); } };
  const update = { activeRegistration: { waiting: current }, reloadForUpdate: false, requested: 0, reloaded: 0 };
  update.requestServiceWorkerUpdate_ = () => { update.requested += 1; };
  update.window = { location: { reload() { update.reloaded += 1; } } };
  vm.createContext(update);
  vm.runInContext(applyUpdate, update);
  update.applyServiceWorkerUpdate_(old);
  assert(messages.join(',') === 'SKIP_WAITING', 'update uses the latest waiting worker when an older button target was replaced');
  update.activeRegistration.waiting = null;
  update.reloadForUpdate = false;
  update.applyServiceWorkerUpdate_(old);
  assert(!update.reloadForUpdate && update.requested === 1, 'replaced worker cannot leave the update action permanently locked');
  update.applyServiceWorkerUpdate_({ state: 'activated' });
  assert(update.reloaded === 1, 'a worker that activated before the tap reloads directly');
}
const gasRunShim = read(path.join(docs, 'assets', 'js', 'gas-run-shim.js'));
const bootClient = read(path.join(docs, 'assets', 'js', 'script.boot.js'));
const searchClient = read(path.join(docs, 'assets', 'js', 'script.search.js'));
assert(pwaCss.includes('body.pwa-standalone .mobile-app-dock'), 'PWA CSS styles standalone dock');
assert(pwaCss.includes('.pwa-settings-button'), 'PWA CSS styles settings button');
assert(pwaCss.includes('.pwa-settings-panel'), 'PWA CSS styles settings panel');
assert(pwaCss.includes('.pwa-perf-hud'), 'PWA CSS styles performance HUD');
assert(pwaCss.includes('.pwa-perf-hud-row.is-slow'), 'PWA CSS highlights slow performance rows');
assert(nightCss.includes('grid-template-columns: minmax(190px, 0.45fr) minmax(360px, 1.1fr) auto'), 'desktop search header reserves a column for the view switch');
assert(nightCss.includes('"brand status view"') && nightCss.includes('"brand form view"'), 'desktop search header assigns the view switch to both header rows');
assert(/body\.sandbox-redesign\s+\.view-toggle\s*\{[\s\S]*?position:\s*static;[\s\S]*?grid-area:\s*view;/.test(nightCss), 'desktop view switch participates in search header layout');
assert(nightCss.includes('padding-right: max(5.5rem, calc((100vw - var(--night-max)) / 2))'), 'desktop search header reserves a settings-button gutter');
assert(pwaCss.includes('body.pwa-theme-shinhaku'), 'PWA CSS includes shinhaku theme');
assert(pwaCss.includes('body.pwa-theme-kohi'), 'PWA CSS includes kohi theme');
assert(pwaCss.includes('body.pwa-theme-shikon'), 'PWA CSS includes shikon theme');
assert(pwaCss.includes('body.pwa-theme-kohaku'), 'PWA CSS includes kohaku theme');
assert(pwaCss.includes('body.pwa-quiet-motion .result-fade.show'), 'PWA CSS adds quiet motion option');
assert(pwaCss.includes('--pwa-accent-rgb'), 'PWA CSS uses theme color variables for detailed accents');
assert(pwaCss.includes('--pwa-safe-top: env(safe-area-inset-top'), 'PWA CSS defines standalone top safe-area');
assert(pwaCss.includes('top: var(--pwa-safe-top)'), 'PWA CSS keeps sticky header below standalone status bar');
assert(pwaCss.includes('body.pwa-network-visible .mobile-app-dock'), 'PWA CSS offsets dock while network banner is visible');
assert(pwaCss.includes('body.pwa-update-visible .mobile-app-dock'), 'PWA CSS keeps dock stable while update toast is visible');
assert(pwaClient.includes("currentBannerKind && currentBannerKind !== 'update'"), 'PWA client separates update toast from network banner state');
assert(!pwaCss.includes('.pwa-recent-rail'), 'PWA CSS omits recent book rail');
assert(!pwaCss.includes('.pwa-recent-book'), 'PWA CSS omits recent book cards');
assert(pwaClient.includes("document.body.classList.add('pwa-shell')"), 'PWA client marks shell body');
assert(pwaClient.includes("window.matchMedia('(display-mode: standalone)')"), 'PWA client detects standalone display mode');
assert(pwaClient.includes('requestServiceWorkerUpdate_'), 'PWA client can request service worker update checks');
assert(pwaClient.includes("document.addEventListener('visibilitychange'"), 'PWA client checks updates when returning to foreground');
assert(pwaClient.includes("window.addEventListener('focus'"), 'PWA client checks updates on app focus');
assert(pwaClient.includes("window.addEventListener('beforeinstallprompt'"), 'PWA client handles install prompt availability');
assert(pwaClient.includes('INSTALL_PROMPT_STORAGE_KEY'), 'PWA client remembers dismissed install prompt');
assert(pwaClient.includes("window.addEventListener('appinstalled'"), 'PWA client handles completed installation');
assert(pwaClient.includes('IOS_INSTALL_STORAGE_KEY'), 'PWA client remembers dismissed iOS install hint');
assert(pwaClient.includes('THEME_STORAGE_KEY'), 'PWA client persists selected color theme');
assert(pwaClient.includes('LIBRARIAN_PRESENCE_STORAGE_KEY'), 'PWA client persists librarian presence setting');
assert(pwaClient.includes('QUIET_MOTION_STORAGE_KEY'), 'PWA client persists quiet motion setting');
assert(pwaClient.includes('PERF_HUD_STORAGE_KEY'), 'PWA client persists performance HUD setting');
assert(pwaClient.includes('PERF_LOG_STORAGE_KEY'), 'PWA client persists performance HUD logs');
assert(pwaClient.includes('recordPerf_'), 'PWA client records performance entries');
assert(pwaClient.includes('observeLongTasks_'), 'PWA client observes long tasks for performance HUD');
assert(pwaClient.includes('copyPerfLog_'), 'PWA client can copy performance logs');
assert(!pwaClient.includes('assets/logo.png') && !pwaClient.includes('pwa-launch-splash-visible'), 'startup skips unused image and scroll lock');
assert(pwaClient.includes('LIBRARIAN_LOGO_SRC'), 'PWA client can switch to librarian logo');
assert(pwaClient.includes("document.getElementById('appBrandLibrarianImage')"), 'PWA client updates the redesigned librarian brand image');
assert(pwaClient.includes("document.getElementById('appBrandResetBtn')"), 'PWA client updates the redesigned brand label');
assert(pwaClient.includes('getLibrarianText'), 'PWA client exposes librarian text hook');
assert(pwaClient.includes('THEME_COLORS'), 'PWA client maps themes to shell colors');
assert(pwaClient.includes("THEME_OPTIONS = ['shinhaku', 'kohi', 'shikon', 'kohaku']"), 'PWA client exposes the four named themes');
assert(pwaClient.includes('LEGACY_THEME_ALIASES'), 'PWA client migrates old stored theme values');
assert(pwaClient.includes('meta[name="theme-color"]'), 'PWA client updates browser theme color');

// Exercise the actual preference functions: changing the fallback must not
// overwrite a theme already selected on this device, including legacy values.
{
  let stored = null;
  let storageBlocked = false;
  const writes = [];
  const classes = new Set(['sandbox-redesign', 'pwa-theme-shikon']);
  const radios = ['shinhaku', 'kohi', 'shikon', 'kohaku'].map(value => ({ value, checked: false }));
  let themeColor = '';
  const context = vm.createContext({
    window: { localStorage: {
      getItem() { if (storageBlocked) throw new Error('storage denied'); return stored; },
      setItem(key, value) { if (storageBlocked) throw new Error('storage denied'); stored = value; writes.push([key, value]); }
    } },
    document: {
      body: { classList: { toggle(name, active) { active ? classes.add(name) : classes.delete(name); } } },
      querySelector() { return { setAttribute(name, value) { themeColor = value; } }; },
      querySelectorAll() { return radios; }
    }
  });
  const constants = pwaClient.slice(pwaClient.indexOf('  const THEME_DEFAULT ='), pwaClient.indexOf('  const LIBRARIAN_TEXTS ='));
  const functions = pwaClient.slice(pwaClient.indexOf('  function normalizeTheme_('), pwaClient.indexOf('  function getStoredBoolean_('));
  vm.runInContext("const THEME_STORAGE_KEY = 'shumiLibrary.pwaTheme.v1';\n" + constants + functions, context);
  for (const value of [null, '', 'invalid']) {
    stored = value;
    assert(vm.runInContext('getStoredTheme_()', context) === 'shikon', 'unset or invalid theme defaults to purple');
  }
  for (const [value, expected] of [
    ['shinhaku', 'shinhaku'], ['kohi', 'kohi'], ['shikon', 'shikon'], ['kohaku', 'kohaku'],
    ['default', 'shinhaku'], ['calm', 'shinhaku'], ['warm', 'kohaku']
  ]) {
    stored = value;
    assert(vm.runInContext('getStoredTheme_()', context) === expected, `stored theme ${value} is preserved or migrated`);
    vm.runInContext('applyTheme_(getStoredTheme_())', context);
    assert(classes.has('sandbox-redesign') && classes.has('pwa-theme-' + expected), 'theme application preserves the app class');
    assert([...classes].filter(name => name.startsWith('pwa-theme-')).length === 1, 'only the chosen theme stays active');
    assert(radios.filter(radio => radio.checked).map(radio => radio.value).join() === expected, 'theme radio matches the active palette');
  }
  vm.runInContext("setTheme_('shinhaku')", context);
  assert(stored === 'shinhaku' && writes.at(-1)[0] === 'shumiLibrary.pwaTheme.v1', 'selected green theme survives a reload');
  storageBlocked = true;
  assert(vm.runInContext('getStoredTheme_()', context) === 'shikon', 'blocked storage uses purple fallback');
  vm.runInContext("setTheme_('shikon')", context);
  assert(classes.has('pwa-theme-shikon') && themeColor === manifest.theme_color, 'theme switching still works without storage');
}

for (const theme of ['shinhaku', 'kohi', 'shikon', 'kohaku']) {
  const palette = nightCss.match(new RegExp('body\\.sandbox-redesign\\.pwa-theme-' + theme + '\\s*\\{([^}]+)\\}'));
  assert(palette && palette[1].includes('--night-accent:') && palette[1].includes('--pwa-warm-rgb:'), `${theme} defines the controls and detailed accent palette`);
}
assert(pwaClient.includes('moveSensitiveToggleToSettings_'), 'PWA client moves sensitive toggle into settings');
assert(pwaClient.includes('bindSettingsPanel_'), 'PWA client binds settings panel controls');
assert(pwaClient.includes('perfStart: startPerf_'), 'PWA client exposes performance start hook');
assert(pwaClient.includes('perfEnd: endPerf_'), 'PWA client exposes performance end hook');
assert(gasRunShim.includes("startPerf_('api:' + config.api"), 'GAS JSONP shim measures API calls');
assert(gasRunShim.includes('LOCAL_INDEX_DB_NAME'), 'Pages client defines an IndexedDB-backed local index');
assert(gasRunShim.includes('function searchLocalSimple_'), 'Pages client can run simple searches locally');
assert(gasRunShim.includes('function searchLocalAdvanced_'), 'Pages client can run advanced searches locally');
assert(gasRunShim.includes('function pickLocalRandom_'), 'Pages client can pick random books locally');
assert(gasRunShim.includes('local index refresh failed; previous index remains active'), 'Pages client keeps the previous index when refresh fails');
assert(gasRunShim.includes("localIndexFreshnessState = 'unchecked'"), 'Pages client tracks whether the stored local index is fresh');
assert(
  gasRunShim.includes("localIndexFreshnessState !== 'fresh'"),
  'Pages client bypasses local queries until the server revision is confirmed'
);
assert(
  gasRunShim.includes("getFreshnessState: function()"),
  'Pages client exposes local-index freshness for diagnostics and regression checks'
);
assert(gasRunShim.includes('forceRefresh: forceRefreshLocalIndex_'),
  'Pages client exposes an explicit full-index refresh operation');
assert(gasRunShim.includes('localIndexForceDownloadRequested'),
  'manual force request survives a concurrent automatic revision check');
assert(gasRunShim.includes('acquisitionId !== localIndexLastAcquisitionId'),
  'out-of-order IndexedDB opens cannot persist an older index over a newer acquisition');
assert(gasRunShim.includes('getLastSuccessfulUpdateAt: function()') &&
  gasRunShim.includes('getPersistenceState: function()'),
  'Pages client exposes the last successful acquisition time and persistence state');
assert(gasRunShim.includes("'shumi-library-local-index-persistence'"),
  'Pages client notifies the menu when local persistence succeeds or fails');
assert(gasRunShim.includes("window.addEventListener('focus'"), 'Pages client checks the local index when focus returns');
assert(gasRunShim.includes("document.addEventListener('visibilitychange'"), 'Pages client checks the local index when visible again');
assert(gasRunShim.includes("window.addEventListener('online'"), 'Pages client checks the local index when connectivity returns');
assert(gasRunShim.includes('LOCAL_INDEX_CHECK_INTERVAL_MS'), 'Pages client periodically checks the local index while active');
assert(gasRunShim.includes('const LOCAL_INDEX_SCHEMA_VERSION = 7'), 'Pages client invalidates the previous local-index schema');
const serverIndexVersion = Number((serverSource.match(/LOCAL_LIBRARY_INDEX_VERSION_\s*=\s*(\d+)/) || [])[1]);
const pagesIndexVersion = Number((shimTemplate.match(/LOCAL_INDEX_SCHEMA_VERSION\s*=\s*(\d+)/) || [])[1]);
assert(serverIndexVersion === pagesIndexVersion && serverIndexVersion === 7, 'GAS and Pages use the same series-order-aware local-index schema');
assert(gasRunShim.includes("'detailMedia'"), 'Pages JSONP and local-search shim forwards the media filter');
assert(gasRunShim.includes('genres.media.includes(criteria.media)'), 'Pages local search applies the media filter');
assert(gasRunShim.includes("getSeriesInventoryStatus: { api: 'seriesStatus', argNames: [] }"), 'Pages client maps the series status read API');
assert(gasRunShim.includes('getMetadata: function()'), 'Pages client exposes locally stored search metadata');
assert(gasRunShim.includes('getBookById: function(bookId)'), 'Pages client exposes local book metadata by stable ID');
assert(gasRunShim.includes('getBookByRowIndex: function(rowIndex)'), 'Pages client exposes local book metadata for immediate popup rendering');
assert(gasRunShim.includes('whenLoaded: function()'), 'Pages client allows initial UI data to await IndexedDB');
assert(
  /window\.addEventListener\('load',[\s\S]*?refreshLocalIndex_\(true, ''\)/.test(gasRunShim),
  'Pages client starts a freshness check immediately on page load'
);
assert(pwaClient.includes("'popup.detailLoading': 'あらすじを読み込んでいます'"), 'popup loading text identifies the deferred synopsis precisely');
assert(searchClient.includes('syncSearchDataFromLocalIndex_'), 'search UI adopts metadata and preview data from the active local index');
assert(searchClient.includes('if (settled || useLocalIndex_()) return;'), 'initial data fallback first checks for available local metadata');
assert(gasRunShim.includes('isInitialDownloadPending: isInitialDownloadPending_') &&
  searchClient.includes('manager.isInitialDownloadPending?.()') &&
  searchClient.includes('window.setTimeout(fallbackToInitialData_, initialDownloadWaitMs - localIndexWaitMs)'),
  'only an active first index download extends the bounded metadata wait');
assert(searchClient.includes('noteServerRevision(payload.datasetRevision)'), 'initial data revision triggers local index synchronization');
assert(gasRunShim.includes("endPerf_(perfToken"), 'GAS JSONP shim completes API performance measures');
assert(gasRunShim.includes("params.set('perf', '1')"), 'GAS JSONP shim requests server timings only while performance HUD is active');
assert(gasRunShim.includes('server: serverPerf'), 'GAS JSONP shim attaches server timings to performance entries');
assert(pwaClient.includes('outsideServerMs'), 'PWA client estimates network and GAS startup overhead');
assert(gasRunShim.includes('requestSentAtEpochMs'), 'JSONP shim records the client request-sent time');
assert(gasRunShim.includes('callbackReceivedAtEpochMs'), 'JSONP shim records the client callback-received time');
assert(gasRunShim.includes('beforeServerApproxMs'), 'JSONP shim estimates time before the GAS handler starts');
assert(gasRunShim.includes('afterServerApproxMs'), 'JSONP shim estimates time after the GAS response is ready');
assert(gasRunShim.includes('jsonpResponseChars'), 'JSONP shim carries the response character count');
assert(pwaClient.includes("label: 'GAS内部'"), 'performance HUD summarizes server execution time');
assert(pwaClient.includes("label: '通信・起動等'"), 'performance HUD summarizes time outside measured server execution');
assert(pwaClient.includes("label: 'リクエスト送信'"), 'performance HUD shows request-sent time');
assert(pwaClient.includes("label: 'GAS処理開始'"), 'performance HUD shows GAS handler start time');
assert(pwaClient.includes("label: 'GAS応答準備'"), 'performance HUD shows GAS response-ready time');
assert(pwaClient.includes("label: 'コールバック受信'"), 'performance HUD shows callback-received time');
assert(pwaClient.includes("label: 'JSONP文字数'"), 'performance HUD shows JSONP response character count');
assert(pwaClient.includes('概算値は端末とGoogleの時計差を含みます'), 'performance HUD explains cross-clock approximate timings');
assert(pwaClient.includes("label: 'キャッシュ'"), 'performance HUD summarizes cache status');
assert(pwaClient.includes('function isIosLike_'), 'PWA client detects iOS-like browsers');
assert(pwaClient.includes('showIosInstallHint_'), 'PWA client can show iOS install hint');
assert(pwaClient.includes('INSTALL_HINT_AUTO_HIDE_MS'), 'PWA client auto-hides install hints');
assert(pwaClient.includes('autoHideInstallHint_'), 'PWA client schedules install hint auto-hide');
assert(pwaCss.includes('.pwa-network-banner-action-muted'), 'PWA CSS styles secondary banner action');
assert(bootClient.includes('clearLaunchActionFromUrl_'), 'boot client clears consumed PWA launch shortcut');
assert(bootClient.includes('window.history.replaceState'), 'boot client rewrites launch shortcut URL after use');
assert(!pwaClient.includes('shumiLibrary.pwaRecentBooks.v1'), 'PWA client does not persist recent books');
assert(!pwaClient.includes('pwaRecentRail'), 'PWA client does not render recent book rail');
assert(!pwaClient.includes('launch=recent'), 'PWA client omits recent launch flow');
assert(pwaCss.includes('.pwa-network-banner.is-notice'), 'PWA CSS styles notice banner');

const appendedScripts = [];
const timeouts = [];
const sandboxWindow = {
  addEventListener() {},
  setTimeout(callback) {
    timeouts.push(callback);
    return timeouts.length;
  },
  clearTimeout() {},
  ShumiLibraryPwa: {
    failures: [],
    cleared: 0,
    perfEntries: [],
    perfStart(name, meta) {
      return { name, meta };
    },
    perfEnd(token, meta) {
      this.perfEntries.push({ token, meta });
    },
    handleApiFailure(error) {
      this.failures.push(error && error.code);
    },
    clearApiFailure() {
      this.cleared += 1;
    }
  }
};
const sandboxDocument = {
  createElement(tagName) {
    return {
      tagName,
      async: false,
      src: '',
      parentNode: {
        removeChild() {}
      }
    };
  },
  head: {
    appendChild(script) {
      appendedScripts.push(script);
    }
  }
};
const sandboxNavigator = { onLine: true };
require('./frame-test-fixture').installFrameFixture(sandboxWindow, sandboxDocument);

vm.runInNewContext(read(path.join(docs, 'assets', 'js', 'gas-run-shim.js')), {
  window: sandboxWindow,
  document: sandboxDocument,
  navigator: sandboxNavigator,
  URLSearchParams,
  btoa: value => Buffer.from(String(value), 'binary').toString('base64'),
  Proxy,
  Error,
  Date,
  String,
  Array,
  console
});

let successPayload = null;
let failureCode = '';
sandboxWindow.google.script.run
  .withSuccessHandler(data => {
    successPayload = data;
  })
  .withFailureHandler(error => {
    failureCode = error && error.code;
  })
  .searchBooksSimple('葬送');

assert(appendedScripts.length === 1 && appendedScripts[0].frame, 'search sends one HtmlService iframe request');
assert(!new URL(appendedScripts[0].frame.src).searchParams.has('callback'), 'frame URL has no JSONP callback');
const searchUrl = new URL(appendedScripts[0].src);
assert(searchUrl.searchParams.get('api') === 'searchSimple', 'JSONP shim maps searchBooksSimple');
assert(searchUrl.searchParams.get('perf') === '1', 'JSONP shim opts into server timings while the performance HUD records');
assert(!searchUrl.searchParams.has('keyword'), 'JSONP shim avoids direct keyword transfer');
assert(searchUrl.searchParams.get('keywordB64') === '6JGs6YCB', 'JSONP shim serializes keyword as Base64URL');
const callbackName = searchUrl.searchParams.get('callback');
const jsonpCallback = callbackName.split('.').reduce((value, part) => value[part], sandboxWindow);
assert(callbackName && typeof jsonpCallback === 'function', 'JSONP callback is registered');
jsonpCallback({
  ok: true,
  data: [{ title: '葬送のフリーレン' }],
  error: null,
  perf: {
    version: 2,
    serverMs: 240,
    serverStartedAtEpochMs: Date.now() - 250,
    serverResponseReadyAtEpochMs: Date.now() - 10,
    jsonpResponseChars: 1234,
    cacheStatus: 'hit',
    cacheReadMs: 210,
    filterMs: 4,
    mapMs: 2
  }
});
assert(Array.isArray(successPayload) && successPayload[0].title === '葬送のフリーレン', 'JSONP shim delivers success payload');
assert(sandboxWindow.ShumiLibraryPwa.perfEntries.length === 1, 'JSONP shim completes the API performance entry');
assert(sandboxWindow.ShumiLibraryPwa.perfEntries[0].meta.server.cacheStatus === 'hit', 'JSONP shim carries server timing details into the performance entry');
assert(sandboxWindow.ShumiLibraryPwa.perfEntries[0].meta.transport.requestSentAtEpochMs > 0, 'JSONP shim records request-sent epoch time');
assert(sandboxWindow.ShumiLibraryPwa.perfEntries[0].meta.transport.callbackReceivedAtEpochMs > 0, 'JSONP shim records callback-received epoch time');
assert(sandboxWindow.ShumiLibraryPwa.perfEntries[0].meta.transport.name === 'apiFrame', 'read APIs report HtmlService frame transport');
assert(failureCode === '', 'JSONP shim does not call failure on success');
assert(sandboxWindow.ShumiLibraryPwa.cleared === 1, 'JSONP shim clears network warning on success');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getAllBooks();
assert(appendedScripts.length === 2, 'JSONP shim appends one script for shelf');
const shelfUrl = new URL(appendedScripts[1].src);
assert(shelfUrl.searchParams.get('api') === 'shelf', 'JSONP shim maps getAllBooks to shelf');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getBookshelfBooks();
assert(appendedScripts.length === 3, 'JSONP shim appends one script for bookshelf');
const bookshelfUrl = new URL(appendedScripts[2].src);
assert(bookshelfUrl.searchParams.get('api') === 'shelf', 'JSONP shim maps getBookshelfBooks to shelf');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getBookshelfBooksChunk(300, 300);
assert(appendedScripts.length === 4, 'JSONP shim appends one script for shelf chunk');
const shelfChunkUrl = new URL(appendedScripts[3].src);
assert(shelfChunkUrl.searchParams.get('api') === 'shelfChunk', 'JSONP shim maps getBookshelfBooksChunk');
assert(shelfChunkUrl.searchParams.has('offsetB64'), 'JSONP shim serializes shelf chunk offset');
assert(shelfChunkUrl.searchParams.has('limitB64'), 'JSONP shim serializes shelf chunk limit');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getBookDetailById('11111111-1111-4111-8111-111111111111');
assert(appendedScripts.length === 5, 'JSONP shim appends one script for stable-ID book detail');
const bookDetailByIdUrl = new URL(appendedScripts[4].src);
assert(bookDetailByIdUrl.searchParams.get('api') === 'bookDetailById', 'JSONP shim maps getBookDetailById');
assert(bookDetailByIdUrl.searchParams.has('bookIdB64'), 'JSONP shim serializes stable book ID');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getBookDetailsByIds('11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222');
assert(appendedScripts.length === 6, 'JSONP shim appends one script for stable-ID detail batch');
const bookDetailsByIdsUrl = new URL(appendedScripts[5].src);
assert(bookDetailsByIdsUrl.searchParams.get('api') === 'bookDetailsByIds', 'JSONP shim maps getBookDetailsByIds');
assert(bookDetailsByIdsUrl.searchParams.has('bookIdsB64'), 'JSONP shim serializes stable book IDs');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .getBookDetailByRowIndex(12);
assert(appendedScripts.length === 7, 'JSONP shim appends one script for legacy row-index detail');
const bookDetailUrl = new URL(appendedScripts[6].src);
assert(bookDetailUrl.searchParams.get('api') === 'bookDetail', 'JSONP shim maps getBookDetailByRowIndex');
assert(bookDetailUrl.searchParams.has('rowIndexB64'), 'JSONP shim serializes book detail row index');

sandboxWindow.google.script.run
  .withSuccessHandler(() => {})
  .searchBooksSimple('');
assert(appendedScripts.length === 8, 'JSONP shim appends one script for blank search');
const blankSearchUrl = new URL(appendedScripts[7].src);
assert(blankSearchUrl.searchParams.get('api') === 'shelf', 'JSONP shim maps blank search to shelf');
assert(!blankSearchUrl.searchParams.has('keyword'), 'JSONP shim omits blank keyword');

sandboxNavigator.onLine = false;
sandboxWindow.google.script.run
  .withFailureHandler(error => {
    failureCode = error && error.code;
  })
  .getRandomBooks(10);
assert(failureCode === 'OFFLINE', 'JSONP shim reports offline before script injection');
assert(sandboxWindow.ShumiLibraryPwa.failures.includes('OFFLINE'), 'JSONP shim notifies PWA offline handler');

require('./check-pwa-shell-cache')().then(() => console.log('pages checks ok')).catch(error => { console.error(error); process.exitCode = 1; });
