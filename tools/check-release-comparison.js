const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, 'compare-release.js');
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'library-release-check-'));
const fakeSecret = 'test-secret-that-must-not-be-printed';

function write(directory, name, source) {
  const file = path.join(directory, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, source);
}

function compare(args, expectedCode, { mock, env = {} } = {}) {
  const preload = mock ? ['--import', 'data:text/javascript,' + encodeURIComponent(mock)] : [];
  const result = spawnSync(process.execPath, [...preload, script, ...args], {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, ...env }
  });
  assert.ifError(result.error);
  const output = result.stdout + result.stderr;
  assert.equal(result.status, expectedCode, output);
  assert.ok(!output.includes(fakeSecret), 'Comparison output exposed fixture data');
  return output;
}

try {
  const localGas = path.join(workspace, 'local-gas');
  const remoteGas = path.join(workspace, 'remote-gas');
  write(localGas, 'appsscript.json', '{}\r\n');
  write(remoteGas, 'appsscript.json', '{}\n');
  write(localGas, '名前.gs', 'const item = 1;\r\n');
  write(remoteGas, '名前.js', 'const item = 1;\n');
  write(localGas, 'script.js.html', '<script>1</script>\r\n');
  write(remoteGas, 'script.js.html', '<script>1</script>\n');
  write(localGas, 'skills-lock.json', '{}\n');
  write(remoteGas, '.clasp.json', JSON.stringify({ scriptId: fakeSecret }));
  const gasArgs = ['gas', '--local', localGas, '--snapshot', remoteGas];
  assert.match(compare(gasArgs, 0), /\[サーバー JS\] 一致 1/);
  write(remoteGas, 'script.js.html', `<script>"${fakeSecret}"</script>\n`);
  write(localGas, 'script.search.filters.js.html', '<script>2</script>\n');
  write(remoteGas, 'lib/Other.js', '// remote\n');
  const changedGas = compare(gasArgs, 1);
  assert.match(changedGas, /\[HTML\] 一致 0 \/ 同名差 1 \/ ローカルのみ 1/);
  assert.match(changedGas, /同名差 "script\.js\.html"/);
  assert.match(changedGas, /ローカルのみ "script\.search\.filters\.js\.html"/);
  assert.match(changedGas, /比較先のみ "lib\/Other\.js"/);
  write(localGas, '名前.js', '// conflicting extension\n');
  assert.match(compare(gasArgs, 2), /取得エラー/);

  const syntheticAuth = path.join(workspace, 'fixture-auth.json');
  fs.writeFileSync(syntheticAuth, fakeSecret);
  const mockClasp = `
    import assert from 'node:assert/strict';
    import fs from 'node:fs';
    import path from 'node:path';
    import childProcess from 'node:child_process';
    const originalRead = fs.readFileSync;
    const projectDir = path.dirname(path.dirname(process.argv[1]));
    const config = path.join(projectDir, '.clasp.json');
    fs.readFileSync = function(file, ...args) {
      if (file === config) return JSON.stringify({ scriptId: process.env.P5_SECRET, rootDir: projectDir });
      return originalRead.call(this, file, ...args);
    };
    childProcess.spawnSync = function(command, args, { cwd }) {
      assert.ok(command === 'clasp' || command === 'cmd.exe');
      assert.equal(args[args.indexOf('--project') + 1], '.clasp.json');
      if (args.includes('status')) {
        assert.equal(cwd, projectDir);
        return { status: 0, stdout: JSON.stringify({ filesToPush: ['appsscript.json'] }) };
      }
      assert.ok(args.includes('pull'));
      assert.equal(args[args.indexOf('--auth') + 1], '.clasprc.json');
      assert.notEqual(cwd, projectDir);
      const copiedConfig = JSON.parse(originalRead(path.join(cwd, '.clasp.json'), 'utf8'));
      assert.equal(copiedConfig.scriptId, process.env.P5_SECRET);
      assert.equal(copiedConfig.rootDir, '.');
      const auth = path.join(cwd, '.clasprc.json');
      assert.equal(originalRead(auth, 'utf8'), process.env.P5_SECRET);
      fs.writeFileSync(auth, 'refreshed');
      fs.writeFileSync(path.join(cwd, 'appsscript.json'), '{"fixture":true}');
      fs.writeFileSync(process.env.P5_TEMP_RECORD, cwd);
      return { status: 0, stdout: process.env.P5_SECRET };
    };
  `;
  const tempRecord = path.join(workspace, 'temp-record');
  assert.match(compare(['gas'], 1, {
    mock: mockClasp,
    env: { P5_SECRET: fakeSecret, P5_TEMP_RECORD: tempRecord, clasp_config_auth: syntheticAuth }
  }), /同名差 "appsscript\.json"/);
  assert.equal(fs.readFileSync(syntheticAuth, 'utf8'), fakeSecret);
  assert.ok(!fs.existsSync(fs.readFileSync(tempRecord, 'utf8')), 'The GAS pull directory was not removed');

  const localPages = path.join(workspace, 'local-pages');
  const remotePages = path.join(workspace, 'remote-pages');
  const index = `<link rel=manifest href="./manifest.webmanifest">
    <link href='assets/main.abc.css' rel='stylesheet'>
    <!-- <script src="./unused.js"></script> -->
    <script src="./assets/main.abc.js?v=1"></script>
    <script src="https://external.invalid/ignore.js"></script>
  `;
  for (const directory of [localPages, remotePages]) {
    write(directory, 'index.html', index);
    write(directory, 'manifest.webmanifest', '{}\n');
    write(directory, 'sw.js', '/* sw */\n');
    write(directory, 'assets/main.abc.css', '.a {}\n');
    write(directory, 'assets/main.abc.js', '// js\n');
  }
  const pagesArgs = ['pages', '--local', localPages, '--snapshot', remotePages];
  write(remotePages, 'assets/main.abc.js', '// js\r\n');
  assert.match(compare(pagesArgs, 0), /\[JS\] 一致 1/);
  write(remotePages, 'index.html', index.replace('main.abc.js?v=1', 'main.old.js?v=2'));
  write(remotePages, 'assets/main.old.js', '// old\n');
  const changedPages = compare(pagesArgs, 1);
  assert.match(changedPages, /同名差 "index\.html"/);
  assert.match(changedPages, /ローカルのみ "assets\/main\.abc\.js"/);
  assert.match(changedPages, /比較先のみ "assets\/main\.old\.js"/);
  fs.unlinkSync(path.join(remotePages, 'assets/main.abc.css'));
  assert.match(compare(pagesArgs, 1), /ローカルのみ "assets\/main\.abc\.css"/);
  fs.unlinkSync(path.join(localPages, 'assets/main.abc.css'));
  assert.match(compare(pagesArgs, 2), /取得エラー "assets\/main\.abc\.css"/);
  write(localPages, 'assets/main.abc.css', '.a {}\n');

  const mockFetch = `
    import assert from 'node:assert/strict';
    const index = ${JSON.stringify(index)};
    globalThis.fetch = async (url, options) => {
      assert.equal(url.origin, 'https://example.invalid');
      assert.equal(options.redirect, 'error');
      if (url.pathname.endsWith('/index.html')) return new Response(index);
      if (url.pathname.endsWith('/manifest.webmanifest')) return new Response('{}\\n');
      if (url.pathname.endsWith('/main.abc.js') && url.search === '?v=1') return new Response('// js\\n');
      if (url.pathname.endsWith('/main.abc.css')) return new Response(${JSON.stringify(fakeSecret)}, { status: 404 });
      if (url.pathname.endsWith('/sw.js')) return new Response(${JSON.stringify(fakeSecret)}, { status: 503 });
      throw new Error(${JSON.stringify(fakeSecret)});
    };
  `;
  const publicArgs = ['pages', '--local', localPages, '--url'];
  const failedFetch = compare([...publicArgs, 'https://example.invalid/lib/'], 2, { mock: mockFetch });
  assert.match(failedFetch, /\[JS\] 一致 1/);
  assert.match(failedFetch, /ローカルのみ "assets\/main\.abc\.css"/);
  assert.match(failedFetch, /取得エラー "sw\.js" \(比較先 HTTP 503\)/);
  assert.match(compare([...publicArgs, `https://user:${fakeSecret}@example.invalid/`], 2), /取得エラー/);
  assert.match(compare([...publicArgs, `https://example.invalid/?key=${fakeSecret}`], 2), /取得エラー/);
  console.log('Release comparisons passed without network access.');
} finally {
  fs.rmSync(workspace, { recursive: true, force: true });
}
