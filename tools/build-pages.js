const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const { readPage, gasRunShimSource } = require('./page-sources');
const root = path.resolve(__dirname, '..');
const docsDir = path.join(root, 'docs');
const cssDir = path.join(docsDir, 'assets', 'css');
const jsDir = path.join(docsDir, 'assets', 'js');
const iconDir = path.join(docsDir, 'assets', 'icons');

const gasEndpoint = 'https://script.google.com/macros/s/AKfycbzAfn1SJqfKCRExekRlBMsbo9w4ZwcLNH_W6OJ-1ekS9LUJudAISNhtaGt6kPzAwEWYeQ/exec';

const cssFiles = [
  'style.legacy-core.css.html',
  'style.legacy-modal.css.html',
  'style.shelf.css.html',
  'style.modern-core.css.html',
  'style.modern-modal.css.html',
  'style.modern-shelf.css.html',
  'style.responsive.css.html',
  'style.night-library.css.html'
];

const { bundles, readClientScript } = require('./client-sources');
const jsFiles = [...bundles.keys()];

const jsAssetNames = new Map();
// These layouts must match the shelf renderer even while an older worker controls the page.
const versionedStyles = new Set(cssFiles);
const cssAssetNames = new Map();
let gasRunShimAssetName = 'gas-run-shim.js';
let pwaClientAssetName = 'pwa-client.js';
let pwaCssAssetName = 'pwa.css';
let tokensAssetName = 'tokens.css';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function readUtf8(fileName) {
  return fs.readFileSync(path.join(root, fileName), 'utf8').replace(/\r\n/g, '\n');
}

function stripWrapper(source, tagName) {
  const open = new RegExp(`^\\s*<${tagName}>\\s*`, 'i');
  const close = new RegExp(`\\s*</${tagName}>\\s*$`, 'i');
  return source.replace(open, '').replace(close, '');
}

function shortHash(source) {
  return crypto.createHash('sha256').update(String(source || '')).digest('hex').slice(0, 10);
}

function cssOutBaseName(fileName) {
  return fileName.replace(/\.css\.html$/, '.css');
}

function jsOutBaseName(fileName) {
  return fileName.replace(/\.js\.html$/, '.js');
}

function cssOutName(fileName) {
  return cssAssetNames.get(fileName) || cssOutBaseName(fileName);
}

function jsOutName(fileName) {
  return jsAssetNames.get(fileName) || jsOutBaseName(fileName);
}

function buildHashedAssetName(baseName, source) {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, -ext.length);
  return `${stem}.${shortHash(source)}${ext}`;
}

function writeVersionedAsset(directory, baseName) {
  const sourcePath = path.join(directory, baseName);
  const source = fs.readFileSync(sourcePath, 'utf8');
  const hashedName = buildHashedAssetName(baseName, source);
  const stem = path.basename(baseName, path.extname(baseName)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const extension = path.extname(baseName).slice(1);
  const hashedPattern = new RegExp(`^${stem}\\.[0-9a-f]{10}\\.${extension}$`);

  fs.readdirSync(directory).forEach(fileName => {
    if (hashedPattern.test(fileName) && fileName !== hashedName) {
      fs.rmSync(path.join(directory, fileName));
    }
  });

  fs.copyFileSync(sourcePath, path.join(directory, hashedName));
  return hashedName;
}

function prepareStaticAssetNames() {
  jsAssetNames.clear();

  jsFiles.forEach(fileName => {
    const source = stripWrapper(readClientScript(fileName), 'script');
    jsAssetNames.set(fileName, buildHashedAssetName(jsOutBaseName(fileName), source));
  });
}

function buildStaticIndex() {
  let source = readUtf8('index.html');

  source = source.replace(
    /\s*<\?!= HtmlService\.createHtmlOutputFromFile\('brand\.wordmark\.svg\.html'\)\.getContent\(\); \?>/,
    `\n        ${readUtf8('brand.wordmark.svg.html').trim()}`
  );

  source = source.replace(
    /\s*<!-- PWA_REMOVE_START:series-status-home -->[\s\S]*?<!-- PWA_REMOVE_END:series-status-home -->/,
    `
        <button type="button" class="bookshelf-cta-card top-room-btn" aria-haspopup="dialog">
          <span class="bookshelf-cta-icon ui-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M3 7l9-5 9 5v10l-9 5-9-5z M3 7l9 5 9-5 M12 12v10 M12 2v4 M3 17l5-2.8 M21 17l-5-2.8"></path></svg>
          </span>
          <span class="bookshelf-cta-title">部屋を見る</span>
          <span class="preview-cta-arrow ui-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"></path></svg>
          </span>
        </button>`
  );

  source = source.replace('<html>', '<html lang="ja">');

  source = source.replace(
    /<title>[^<]*<\/title>/,
    [
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">',
      '<meta name="theme-color" content="#0f0e13">',
      '<meta name="color-scheme" content="dark light">',
      '<meta name="apple-mobile-web-app-capable" content="yes">',
      '<meta name="apple-mobile-web-app-title" content="趣味部屋図書館">',
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
      '<link rel="preconnect" href="https://script.google.com">',
      '<link rel="preconnect" href="https://script.googleusercontent.com">',
      '<link rel="dns-prefetch" href="//script.google.com">',
      '<link rel="dns-prefetch" href="//script.googleusercontent.com">',
      '<link rel="manifest" href="./manifest.webmanifest">',
      '<link rel="apple-touch-icon" href="./assets/icons/apple-touch-icon-lantern-180.png">',
      '<title>趣味部屋図書館</title>',
      '<style id="pwa-critical-style">html{background:#0f0e13;color-scheme:dark light;}body{margin:0;background:#0f0e13;color:#edf5f7;}</style>'
    ].join('\n  ')
  );

  source = source.replace(
    /\s*<\?!= HtmlService\.createHtmlOutputFromFile\('([^']+\.css\.html)'\)\.getContent\(\); \?>/g,
    (match, fileName) => `\n  <link rel="stylesheet" href="./assets/css/${cssOutName(fileName)}">`
  );

  source = source.replace(
    '</head>',
    `  <link rel="stylesheet" href="./assets/css/${tokensAssetName}">\n  <link rel="stylesheet" href="./assets/css/${pwaCssAssetName}">\n</head>`
  );

  source = source.replace(/\s*<\?!= getLibrarySearchMatcherScript_\(\); \?>/, '');

  source = source.replace(
    /\s*<\?!= HtmlService\.createHtmlOutputFromFile\('script\.state\.js\.html'\)\.getContent\(\); \?>/,
    [
      `\n  <script src="./assets/js/${gasRunShimAssetName}"></script>`,
      `  <script src="./assets/js/${pwaClientAssetName}"></script>`,
      `  <script src="./assets/js/${jsOutName('script.state.js.html')}"></script>`
    ].join('\n')
  );

  source = source.replace(
    /\s*<\?!= HtmlService\.createHtmlOutputFromFile\('([^']+\.js\.html)'\)\.getContent\(\); \?>/g,
    (match, fileName) => bundles.has(fileName) ? `\n  <script src="./assets/js/${jsOutName(fileName)}"></script>` : ''
  );

  source = source.replace(
    '<body class="sandbox-redesign">',
    '<body class="sandbox-redesign pwa-theme-shikon">'
  );

  source = source.replace(
    /(<body[^>]*>)/,
    `$1
  <div id="pwaNetworkBanner" class="pwa-network-banner" role="status" aria-live="polite" hidden></div>
  <button id="pwaSettingsButton" class="pwa-settings-button" type="button" aria-label="メニューを開く" aria-controls="pwaSettingsPanel" aria-expanded="false">
    <span aria-hidden="true"></span>
    <span aria-hidden="true"></span>
    <span aria-hidden="true"></span>
  </button>
  <div id="pwaSettingsBackdrop" class="pwa-settings-backdrop" hidden></div>
  <section id="pwaSettingsPanel" class="pwa-settings-panel" role="dialog" aria-modal="true" aria-labelledby="pwaSettingsTitle" tabindex="-1" hidden>
    <div class="pwa-settings-header">
      <h2 id="pwaSettingsTitle">メニュー</h2>
      <button id="pwaSettingsClose" class="pwa-settings-close" type="button" aria-label="メニューを閉じる">
        <span aria-hidden="true">×</span>
      </button>
    </div>
    <div class="pwa-settings-section pwa-library-menu" aria-label="蔵書">
      <p class="pwa-settings-section-title">蔵書</p>
      <button id="pwaSeriesStatusEntry" type="button" class="pwa-settings-row pwa-settings-action-row" data-action="series-status">
        <span>
          <span class="pwa-settings-row-title">シリーズ確認</span>
          <span class="pwa-settings-row-note">所蔵巻の抜けや重複を確認します</span>
        </span>
        <span class="pwa-settings-action-arrow" aria-hidden="true">›</span>
      </button>
    </div>
    <div id="pwaSensitiveSetting" class="pwa-settings-section"></div>
    <div class="pwa-settings-section pwa-play-settings" aria-label="遊び">
      <p class="pwa-settings-section-title">遊び</p>
      <label class="pwa-settings-row pwa-settings-toggle-row">
        <span>
          <span class="pwa-settings-row-title">司書の気配</span>
          <span class="pwa-settings-row-note">おまかせや気分で選んだ本にひとこと添え、立体図では棚まで案内します</span>
        </span>
        <input id="pwaLibrarianPresence" type="checkbox">
        <span class="pwa-mini-switch" aria-hidden="true"></span>
      </label>
      <label class="pwa-settings-row pwa-settings-toggle-row">
        <span>
          <span class="pwa-settings-row-title">大きな動きを減らす</span>
          <span class="pwa-settings-row-note">ONにするとカードの回転など大きな動きを抑えます。OSの動き低減も優先します</span>
        </span>
        <input id="pwaQuietMotion" type="checkbox">
        <span class="pwa-mini-switch" aria-hidden="true"></span>
      </label>
    </div>
    <fieldset class="pwa-settings-section pwa-theme-settings">
      <legend>カラーテーマ</legend>
      <label>
        <input type="radio" name="pwaTheme" value="shinhaku">
        <span>深碧</span>
      </label>
      <label>
        <input type="radio" name="pwaTheme" value="kohi">
        <span>紅緋</span>
      </label>
      <label>
        <input type="radio" name="pwaTheme" value="shikon">
        <span>紫紺</span>
      </label>
      <label>
        <input type="radio" name="pwaTheme" value="kohaku">
        <span>琥珀</span>
      </label>
    </fieldset>
    <div class="pwa-settings-section pwa-dev-settings" aria-label="開発">
      <p class="pwa-settings-section-title">開発</p>
      <button id="pwaUpdateLocalIndex" type="button" class="pwa-settings-row pwa-settings-action-row" aria-describedby="pwaLocalIndexUpdateStatus pwaLocalIndexLastUpdated">
        <span>
          <span class="pwa-settings-row-title">キャッシュを強制更新</span>
          <span class="pwa-settings-row-note">通常は自動更新されます</span>
          <span id="pwaLocalIndexUpdateStatus" class="pwa-settings-row-note" role="status" aria-live="polite">状態を確認しています</span>
          <span id="pwaLocalIndexLastUpdated" class="pwa-settings-row-note">最終更新: 未確認</span>
        </span>
        <span class="pwa-settings-action-arrow" aria-hidden="true">›</span>
      </button>
      <label class="pwa-settings-row pwa-settings-toggle-row">
        <span>
          <span class="pwa-settings-row-title">性能HUD</span>
          <span class="pwa-settings-row-note">スマホ画面にAPI、描画、操作の計測を表示します</span>
        </span>
        <input id="pwaPerfHudEnabled" type="checkbox">
        <span class="pwa-mini-switch" aria-hidden="true"></span>
      </label>
      <label class="pwa-settings-row pwa-settings-toggle-row">
        <span><span class="pwa-settings-row-title">失敗再現モード</span><span class="pwa-settings-row-note">検索エラー・日本語入力の検証パネルを表示します。オフで通常に戻ります。</span></span>
        <input id="pwaFailureTestsEnabled" type="checkbox"><span class="pwa-mini-switch" aria-hidden="true"></span>
      </label>
    </div>
  </section>`
  );

  source = source.replace(
    /(<span class="app-brand-default-mark">\s*)<svg /,
    '$1<svg width="33" height="33" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" '
  );
  source = source.replace(
    '<div id="searchContainer" class="search-container centered">',
    `$&
    <div id="pwaIndexNotice" role="status" aria-live="polite" aria-atomic="true" hidden>
      <svg class="index-notice-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 6C9 4 6 4 2 4v14c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2Zm0 0v14"/>
      </svg>
      <span id="pwaIndexTitle"></span>
      <span id="pwaIndexHint"></span>
      <span class="index-notice-track" aria-hidden="true"></span>
    </div>`
  );
  const revision = shortHash(source);
  return source.replace('</head>', `  <meta name="pwa-shell-revision" content="${revision}">\n</head>`);
}

function cleanupGeneratedJsAssets() {
  if (!fs.existsSync(jsDir)) return;

  fs.readdirSync(jsDir)
    .filter(name => /^script\.(boot|images|modal|render|search|shelf|state)\.[0-9a-f]{10}\.js$/.test(name))
    .forEach(name => {
      fs.unlinkSync(path.join(jsDir, name));
    });
}

function writeStaticAssets() {
  cleanupGeneratedJsAssets();

  fs.writeFileSync(path.join(cssDir, 'tokens.css'), readUtf8('tokens.css'), 'utf8');

  cssFiles.forEach(fileName => {
    const source = stripWrapper(readUtf8(fileName), 'style');
    const baseName = cssOutBaseName(fileName);
    fs.writeFileSync(path.join(cssDir, baseName), source, 'utf8');
    if (versionedStyles.has(fileName)) {
      cssAssetNames.set(fileName, writeVersionedAsset(cssDir, baseName));
    }
  });

  jsFiles.forEach(fileName => {
    const source = stripWrapper(readClientScript(fileName), 'script');
    fs.writeFileSync(
      path.join(jsDir, jsOutBaseName(fileName)),
      source,
      'utf8'
    );
    fs.writeFileSync(
      path.join(jsDir, jsOutName(fileName)),
      source,
      'utf8'
    );
  });
}

function writePwaFiles() {
  const manifest = {
    // Keep the installed identity at the origin root, separate from launch scope.
    id: '/',
    name: '趣味部屋図書館',
    short_name: '図書館',
    description: '蔵書目録を検索し、本棚から読みたい本を見つけるPWA。',
    lang: 'ja',
    dir: 'ltr',
    start_url: './',
    scope: './',
    display: 'standalone',
    display_override: ['standalone', 'browser'],
    background_color: '#0f0e13',
    theme_color: '#0f0e13',
    orientation: 'portrait',
    categories: ['books', 'education', 'productivity'],
    prefer_related_applications: false,
    shortcuts: [
      {
        name: '検索を開く',
        short_name: '検索',
        description: 'タイトル、読み仮名、著者・関係者から蔵書を検索する',
        url: './?launch=search',
        icons: [
          {
            src: './assets/icons/icon-lantern-192.png',
            sizes: '192x192',
            type: 'image/png'
          }
        ]
      },
      {
        name: '本棚を開く',
        short_name: '本棚',
        description: '所蔵本を棚順に表示する',
        url: './?launch=bookshelf',
        icons: [
          {
            src: './assets/icons/icon-lantern-192.png',
            sizes: '192x192',
            type: 'image/png'
          }
        ]
      },
      {
        name: 'おまかせ10冊',
        short_name: 'おまかせ10冊',
        description: '棚から10冊をランダムに表示する',
        url: './?launch=random',
        icons: [
          {
            src: './assets/icons/icon-lantern-192.png',
            sizes: '192x192',
            type: 'image/png'
          }
        ]
      }
    ],
    icons: [
      {
        src: './assets/icons/icon-lantern-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable'
      },
      {
        src: './assets/icons/icon-lantern-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable'
      }
    ]
  };

  fs.writeFileSync(
    path.join(docsDir, 'manifest.webmanifest'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8'
  );

  const offlineHtml = readPage('offline.html').replace('__PWA_CSS__', pwaCssAssetName);
  fs.writeFileSync(path.join(docsDir, 'offline.html'), offlineHtml, 'utf8');

  const appShell = [
  './',
  './index.html',
  './offline.html',
  './manifest.webmanifest',
  ...cssFiles.map(fileName => './assets/css/' + cssOutName(fileName)),
  './assets/css/' + tokensAssetName,
  './assets/css/' + pwaCssAssetName,
  './assets/librarian-presence.jpg',
  './assets/room-map.webp',
  './assets/room-map-librarian.webp',
  './assets/room-map-walk.webp',
  './assets/js/' + gasRunShimAssetName,
  './assets/js/pwa-client.js',
  './assets/js/' + pwaClientAssetName,
  ...jsFiles.map(fileName => './assets/js/' + jsOutName(fileName)),
  './assets/icons/icon-lantern-192.png',
  './assets/icons/icon-lantern-512.png',
  './assets/icons/apple-touch-icon-lantern-180.png'
  ];
  const cacheName = buildAppShellCacheName_(appShell);
  const shellRevision = fs.readFileSync(path.join(docsDir, 'index.html'), 'utf8').match(/name="pwa-shell-revision" content="([a-f0-9]+)"/)[1];
  const appShellSource = appShell.map(entry => `  ${JSON.stringify(entry)}`).join(',\n');

  const sw = `
const CACHE_NAME = ${JSON.stringify(cacheName)};
const CACHE_PREFIX = 'shumi-library-pwa-';
const SHELL_REVISION = ${JSON.stringify(shellRevision)};
const APP_SHELL = [
${appShellSource}
];
${readPage('service-worker.js')}`.trim();

  fs.writeFileSync(path.join(docsDir, 'sw.js'), `${sw}\n`, 'utf8');
}

function getAppShellFilePath_(entry) {
  const relativePath = entry === './' ? 'index.html' : entry.replace(/^\.\//, '');
  return path.join(docsDir, relativePath);
}

function buildAppShellCacheName_(appShell) {
  const hash = crypto.createHash('sha256');
  // A new installation policy gets a separate cache from already active workers.
  hash.update('app-shell-snapshot-v2\0');
  hash.update(readPage('service-worker.js'));
  hash.update(writePwaFiles.toString().replace(/\r\n/g, '\n'));
  hash.update('\0');

  appShell.forEach(entry => {
    const filePath = getAppShellFilePath_(entry);
    hash.update(entry);
    hash.update('\0');
    hash.update(fs.readFileSync(filePath));
    hash.update('\0');
  });

  return `shumi-library-pwa-${hash.digest('hex').slice(0, 12)}`;
}

function crc32(buffer) {
  const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    return c >>> 0;
  }));

  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = table[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function readPng(filePath) {
  const source = fs.readFileSync(filePath);
  const signature = source.subarray(0, 8);
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!signature.equals(pngSignature)) {
    throw new Error(`${filePath} is not a PNG`);
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];

  while (offset < source.length) {
    const length = source.readUInt32BE(offset);
    const type = source.subarray(offset + 4, offset + 8).toString('ascii');
    const data = source.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      const compression = data[10];
      const filter = data[11];
      const interlace = data[12];
      if (bitDepth !== 8 || ![2, 6].includes(colorType) || compression !== 0 || filter !== 0 || interlace !== 0) {
        throw new Error(`${filePath} must be a non-interlaced 8-bit RGB/RGBA PNG`);
      }
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  const sourceBytesPerPixel = colorType === 6 ? 4 : 3;
  const bytesPerPixel = 4;
  const scanlineLength = width * sourceBytesPerPixel;
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const sourcePixels = Buffer.alloc(width * height * sourceBytesPerPixel);
  const pixels = Buffer.alloc(width * height * bytesPerPixel);
  let readOffset = 0;

  for (let y = 0; y < height; y++) {
    const filterType = inflated[readOffset++];
    const row = inflated.subarray(readOffset, readOffset + scanlineLength);
    readOffset += scanlineLength;
    const outRowStart = y * scanlineLength;
    const prevRowStart = y > 0 ? (y - 1) * scanlineLength : -1;

    for (let x = 0; x < scanlineLength; x++) {
      const left = x >= sourceBytesPerPixel ? sourcePixels[outRowStart + x - sourceBytesPerPixel] : 0;
      const up = prevRowStart >= 0 ? sourcePixels[prevRowStart + x] : 0;
      const upLeft = prevRowStart >= 0 && x >= sourceBytesPerPixel ? sourcePixels[prevRowStart + x - sourceBytesPerPixel] : 0;
      let value = row[x];

      if (filterType === 1) {
        value = (value + left) & 0xff;
      } else if (filterType === 2) {
        value = (value + up) & 0xff;
      } else if (filterType === 3) {
        value = (value + Math.floor((left + up) / 2)) & 0xff;
      } else if (filterType === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        const predictor = pa <= pb && pa <= pc ? left : (pb <= pc ? up : upLeft);
        value = (value + predictor) & 0xff;
      } else if (filterType !== 0) {
        throw new Error(`Unsupported PNG filter ${filterType}`);
      }

      sourcePixels[outRowStart + x] = value;
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sourceOffset = (y * width + x) * sourceBytesPerPixel;
      const outOffset = (y * width + x) * bytesPerPixel;
      pixels[outOffset] = sourcePixels[sourceOffset];
      pixels[outOffset + 1] = sourcePixels[sourceOffset + 1];
      pixels[outOffset + 2] = sourcePixels[sourceOffset + 2];
      pixels[outOffset + 3] = colorType === 6 ? sourcePixels[sourceOffset + 3] : 255;
    }
  }

  return { width, height, pixels };
}

function writeRgbaPng(filePath, width, height, pixels) {
  const bytesPerPixel = 4;
  const raw = Buffer.alloc((width * bytesPerPixel + 1) * height);

  for (let y = 0; y < height; y++) {
    const rawRowStart = y * (width * bytesPerPixel + 1);
    const pixelRowStart = y * width * bytesPerPixel;
    raw[rawRowStart] = 0;
    pixels.copy(raw, rawRowStart + 1, pixelRowStart, pixelRowStart + width * bytesPerPixel);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);

  fs.writeFileSync(filePath, png);
}

function writeIcons() {
  const source = readPng(path.join(docsDir, 'assets', 'splash-lantern.png'));
  writeLanternIcon(source, path.join(iconDir, 'icon-lantern-192.png'), 192);
  writeLanternIcon(source, path.join(iconDir, 'icon-lantern-512.png'), 512);
  writeLanternIcon(source, path.join(iconDir, 'apple-touch-icon-lantern-180.png'), 180);
}

function writeLanternIcon(source, filePath, size) {
  const bytesPerPixel = 4;
  const out = Buffer.alloc(size * size * bytesPerPixel);
  const cropSize = Math.min(source.width, source.height);
  const cropX = Math.floor((source.width - cropSize) / 2);
  const cropY = Math.floor((source.height - cropSize) * 0.52);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const srcX = Math.min(source.width - 1, Math.max(0, Math.floor(cropX + (x + 0.5) * cropSize / size)));
      const srcY = Math.min(source.height - 1, Math.max(0, Math.floor(cropY + (y + 0.5) * cropSize / size)));
      const srcOffset = (srcY * source.width + srcX) * bytesPerPixel;
      const outOffset = (y * size + x) * bytesPerPixel;
      out[outOffset] = source.pixels[srcOffset];
      out[outOffset + 1] = source.pixels[srcOffset + 1];
      out[outOffset + 2] = source.pixels[srcOffset + 2];
      out[outOffset + 3] = 255;
    }
  }

  writeRgbaPng(filePath, size, size, out);
}

// Only the loader and map controls are part of the shell. The room, optional
// librarian, and WebGL module have their own immutable, on-demand URLs.
function writeRoomGuide() {
  const source = name => readUtf8('tools/room-guide/' + name);
  const files = {};
  const assets = path.join(docsDir, 'assets', 'room');
  for (const part of ['shelves', 'librarian']) {
    const matches = fs.readdirSync(assets).filter(name => name.startsWith(part + '.') && name.endsWith('.bin'));
    if (matches.length !== 1) throw Error('Expected one room asset for ' + part);
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(assets, matches[0]))).digest('hex');
    if (matches[0] !== part + '.' + digest.slice(0,10) + '.bin') throw Error('Room asset hash mismatch');
    files[part] = './assets/room/' + matches[0];
  }
  const code = ['rig','directions','luna-arm-keys','luna-arm','motion','pointing','lighting','orbit','renderer','guide','levels','directory']
    .map(name => source(name + '.js')).join('\n;\n') +
    '\nconst map = ' + JSON.stringify(JSON.parse(source('map.json'))) + ';\n' +
    'export {map, LibraryRoomGuide as guide, directory};\n';
  const filename = buildHashedAssetName('room-guide.js',code);
  for (const old of fs.readdirSync(jsDir)) {
    if (/^room-guide\.[0-9a-f]{10}\.js$/.test(old) && old !== filename) fs.unlinkSync(path.join(jsDir,old));
  }
  fs.writeFileSync(path.join(jsDir,filename),code);
  files.code = './assets/js/' + filename;
  return {
    script: source('loader.js').replace('__ROOM_FILES__', JSON.stringify(files)),
    css: ['guide.css','directory.css','levels.css'].map(source).join('\n')
  };
}

function main() {
  [docsDir, cssDir, jsDir, iconDir].forEach(ensureDir);
  prepareStaticAssetNames();
  writeStaticAssets();
  const room = writeRoomGuide();
  fs.writeFileSync(path.join(cssDir, 'pwa.css'), readPage('pwa.css') + '\n' + room.css);
  pwaCssAssetName = writeVersionedAsset(cssDir, 'pwa.css');
  tokensAssetName = writeVersionedAsset(cssDir, 'tokens.css');
  fs.writeFileSync(path.join(jsDir, 'gas-run-shim.js'), gasRunShimSource(gasEndpoint));
  gasRunShimAssetName = writeVersionedAsset(jsDir, 'gas-run-shim.js');
  fs.writeFileSync(path.join(jsDir, 'pwa-client.js'), readPage('pwa-client.js') + '\n;' + room.script);
  pwaClientAssetName = writeVersionedAsset(jsDir, 'pwa-client.js');
  writeIcons();
  fs.writeFileSync(path.join(docsDir, 'index.html'), buildStaticIndex(), 'utf8');
  writePwaFiles();
  fs.writeFileSync(path.join(docsDir, '.nojekyll'), '', 'utf8');
  console.log('GitHub Pages PWA files generated in docs/');
}

main();
