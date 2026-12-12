const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { parseArgs } = require('node:util');

const root = path.resolve(__dirname, '..');
const pagesUrl = 'https://nikoneco.github.io/hobby-room-library-PWA/';
const timeoutMs = 20000;
const gasGroups = ['サーバー JS', 'マニフェスト', 'HTML'];
const pagesGroups = ['HTML', 'マニフェスト', 'Service Worker', 'JS', 'CSS'];

class ComparisonError extends Error {}

function normalize(source) {
  return source.replace(/\r\n?/g, '\n');
}

function gasFile(relativePath) {
  const name = relativePath.split(path.sep).join('/');
  const extension = path.posix.extname(name).toLowerCase();
  if (name === 'appsscript.json') return { name, group: 'マニフェスト' };
  if (extension === '.html') return { name, group: 'HTML' };
  if (extension === '.js' || extension === '.gs') {
    return { name: name.slice(0, -extension.length) + '.js', group: 'サーバー JS' };
  }
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)));
}

function collectGas(directory, paths = walk(directory)) {
  const files = new Map();
  for (const relativePath of paths) {
    const file = gasFile(relativePath);
    if (!file) continue;
    if (files.has(file.name)) {
      throw new ComparisonError('GAS の同じファイル名に対応するソースが複数あります。');
    }
    files.set(file.name, { ...file, ...readFile(directory, relativePath) });
  }
  return files;
}

function readFile(directory, relativePath) {
  try {
    const absolutePath = fs.realpathSync(path.resolve(directory, relativePath));
    const relative = path.relative(fs.realpathSync(directory), absolutePath);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
      return { error: '比較フォルダの範囲外' };
    }
    return { source: normalize(fs.readFileSync(absolutePath, 'utf8')) };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return {};
    return { error: 'ファイルを読み込めません' };
  }
}

function runClasp(command, cwd) {
  // Windows npm installs a .cmd shim. Only these fixed commands reach cmd.exe.
  const args = command === 'pull'
    ? ['--project', '.clasp.json', '--auth', '.clasprc.json', 'pull']
    : ['--project', '.clasp.json', '--ignore', '.claspignore', 'status', '--json'];
  const windows = process.platform === 'win32';
  const result = spawnSync(
    windows ? 'cmd.exe' : 'clasp',
    windows ? ['/d', '/s', '/c', 'clasp.cmd', ...args] : args,
    { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, windowsHide: true }
  );
  if (result.error || result.status !== 0) {
    throw new ComparisonError(`clasp ${command} に失敗しました。clasp の設定・ログイン・接続状態を確認してください。`);
  }
  return result.stdout;
}

function localGasPaths() {
  let paths;
  try {
    paths = JSON.parse(runClasp('status', root)).filesToPush;
    if (!Array.isArray(paths) || paths.some(name => typeof name !== 'string')) throw new Error();
  } catch (error) {
    if (error instanceof ComparisonError) throw error;
    throw new ComparisonError('clasp status から push 対象を取得できません。clasp 3 系を使用してください。');
  }
  return paths;
}

function pullGas() {
  let config;
  try {
    config = JSON.parse(fs.readFileSync(path.join(root, '.clasp.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (typeof config.scriptId !== 'string' || !/^[\w-]+$/.test(config.scriptId)) throw new Error();
  } catch {
    throw new ComparisonError('GAS のプロジェクト設定を読み込めません。');
  }
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'library-release-'));
  try {
    const authPath = process.env.clasp_config_auth || path.join(os.homedir(), '.clasprc.json');
    try {
      // clasp can save refreshed tokens. Keep those writes in the temporary directory too.
      fs.writeFileSync(path.join(directory, '.clasprc.json'), fs.readFileSync(authPath), { mode: 0o600 });
    } catch {
      throw new ComparisonError('clasp のログイン設定を読み込めません。');
    }
    // The working tree and any paths set in the original configuration stay out of the pull.
    fs.writeFileSync(path.join(directory, '.clasp.json'), JSON.stringify({
      scriptId: config.scriptId,
      rootDir: '.',
      scriptExtensions: config.scriptExtensions,
      htmlExtensions: config.htmlExtensions,
      jsonExtensions: config.jsonExtensions
    }), { mode: 0o600 });
    runClasp('pull', directory);
    const files = collectGas(directory);
    if (!files.has('appsscript.json')) throw new ComparisonError('GAS head のマニフェストを取得できません。');
    return files;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function pageBase(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || /[?#]/.test(url.href)) throw new Error();
    if (!url.pathname.endsWith('/')) url.pathname += '/';
    return url;
  } catch {
    throw new ComparisonError('Pages には認証情報・クエリーを含まない HTTPS の公開ディレクトリ URL を指定してください。');
  }
}

function pageReferences(source, base) {
  const references = new Map();
  const withoutComments = source.replace(/<!--[\s\S]*?-->/g, '');
  for (const [, tag, attributeSource] of withoutComments.matchAll(
    /<(script|link)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi
  )) {
    const attributes = new Map();
    for (const [, key, double, single, bare] of attributeSource.matchAll(
      /([^/\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^"'=`<>\s]+))/g
    )) {
      attributes.set(key.toLowerCase(), double ?? single ?? bare);
    }
    const relation = (attributes.get('rel') || '').toLowerCase().split(/\s+/);
    let group;
    if (tag.toLowerCase() === 'script') group = 'JS';
    else if (relation.includes('stylesheet')) group = 'CSS';
    else if (relation.includes('manifest')) group = 'マニフェスト';
    if (!group) continue;
    const attribute = attributes.get(group === 'JS' ? 'src' : 'href');
    if (!attribute) continue;
    const url = new URL(attribute.replace(/&amp;/gi, '&'), base);
    if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) continue;
    if (url.username || url.password) throw new ComparisonError('認証情報を含む Pages の参照を読み込めません。');

    const segments = url.pathname.slice(base.pathname.length).split('/').map(decodeURIComponent);
    if (segments.some(part => !part || part === '.' || part === '..' || /[/\\]/.test(part))) {
      throw new ComparisonError('Pages に読み込めない参照先があります。');
    }
    const name = segments.join('/');
    url.hash = '';
    const previous = references.get(name);
    if (previous && (previous.url.href !== url.href || previous.group !== group)) {
      throw new ComparisonError('Pages の同名ファイルに複数の参照先があります。');
    }
    references.set(name, { name, group, url });
  }
  return references;
}

async function fetchPage(url) {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (response.status === 404 || response.status === 410) return {};
    if (!response.ok) return { error: `HTTP ${response.status}` };
    return { source: normalize(Buffer.from(await response.arrayBuffer()).toString('utf8')) };
  } catch {
    return { error: '公開ファイルの取得に失敗しました' };
  }
}

async function collectPages(base, read) {
  const files = new Map();
  const index = await read('index.html', new URL('index.html', base));
  files.set('index.html', { group: 'HTML', ...index });
  const references = index.source === undefined ? new Map() : pageReferences(index.source, base);
  if (![...references.values()].some(file => file.group === 'マニフェスト')) {
    references.set('manifest.webmanifest', {
      name: 'manifest.webmanifest', group: 'マニフェスト', url: new URL('manifest.webmanifest', base)
    });
  }
  references.set('sw.js', { name: 'sw.js', group: 'Service Worker', url: new URL('sw.js', base) });
  await Promise.all([...references.values()].map(async ({ name, group, url }) => {
    files.set(name, { group, ...await read(name, url) });
  }));
  return files;
}

function outcome(local, remote) {
  if (local?.error || remote?.error) {
    const errors = [local?.error && `ローカル ${local.error}`, remote?.error && `比較先 ${remote.error}`];
    return { status: '取得エラー', detail: errors.filter(Boolean).join(' / ') };
  }
  const localPresent = local?.source !== undefined;
  const remotePresent = remote?.source !== undefined;
  if (!localPresent && !remotePresent) return { status: '取得エラー', detail: '両側で見つかりません' };
  if (!localPresent) return { status: '比較先のみ' };
  if (!remotePresent) return { status: 'ローカルのみ' };
  return { status: local.source === remote.source ? '一致' : '同名差' };
}

function report(local, remote, groups) {
  const names = [...new Set([...local.keys(), ...remote.keys()])].sort();
  if (names.length === 0) throw new ComparisonError('比較できるファイルがありません。');
  let exitCode = 0;
  for (const group of groups) {
    const counts = { '一致': 0, '同名差': 0, 'ローカルのみ': 0, '比較先のみ': 0, '取得エラー': 0 };
    const changes = [];
    for (const name of names) {
      if ((local.get(name) || remote.get(name)).group !== group) continue;
      const { status, detail } = outcome(local.get(name), remote.get(name));
      counts[status]++;
      if (status === '一致') continue;
      exitCode = Math.max(exitCode, status === '取得エラー' ? 2 : 1);
      changes.push(`  ${status} ${JSON.stringify(name)}${detail ? ` (${detail})` : ''}`);
    }
    console.log(`[${group}] ${Object.entries(counts).map(([label, count]) => `${label} ${count}`).join(' / ')}`);
    changes.forEach(change => console.log(change));
  }
  return exitCode;
}

async function main() {
  const [mode, ...args] = process.argv.slice(2);
  if (!mode || mode === '--help') {
    console.log('node tools/compare-release.js gas [--local DIR] [--snapshot DIR]');
    console.log('node tools/compare-release.js pages [--local DIR] [--snapshot DIR | --url HTTPS_URL]');
    return mode ? 0 : 2;
  }
  if (mode !== 'gas' && mode !== 'pages') throw new ComparisonError('gas または pages を指定してください。');
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      local: { type: 'string' }, snapshot: { type: 'string' }, url: { type: 'string' }
    } }));
    if (values.url !== undefined && (mode === 'gas' || values.snapshot !== undefined)) throw new Error();
    if (mode === 'gas' && values.local !== undefined && values.snapshot === undefined) throw new Error();
    if (Object.values(values).includes('')) throw new Error();
  } catch {
    throw new ComparisonError('引数を確認してください。使い方は --help で表示します。');
  }
  if (mode === 'gas') {
    const local = values.local ? collectGas(path.resolve(values.local)) : collectGas(root, localGasPaths());
    const remote = values.snapshot ? collectGas(path.resolve(values.snapshot)) : pullGas();
    return report(local, remote, gasGroups);
  }
  const base = pageBase(values.url || pagesUrl);
  const localDirectory = path.resolve(values.local || path.join(root, 'docs'));
  const remoteDirectory = values.snapshot && path.resolve(values.snapshot);
  for (const directory of [localDirectory, remoteDirectory].filter(Boolean)) {
    if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
      throw new ComparisonError('Pages の比較フォルダを読み込めません。');
    }
  }
  const [local, remote] = await Promise.all([
    collectPages(base, name => readFile(localDirectory, name)),
    collectPages(base, remoteDirectory ? name => readFile(remoteDirectory, name) : (_name, url) => fetchPage(url))
  ]);
  return report(local, remote, pagesGroups);
}

main().then(code => {
  process.exitCode = code;
}).catch(error => {
  console.error(`取得エラー ${error instanceof ComparisonError ? error.message : '比較に必要なファイルまたは設定を読み込めません。'}`);
  process.exitCode = 2;
});
