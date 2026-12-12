const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readClientScript } = require('./client-sources');
const { readPage } = require('./page-sources');
const enabledKey = 'shumiLibrary.librarianPresence.v1';
const stored = new Map();
function openLibrary() {
  const localStorage = {
    getItem: key => stored.get(key) ?? null,
    setItem: (key, value) => stored.set(key, value)
  };
  const window = { localStorage, addEventListener() {}, location: { search: '' } };
  const ctx = vm.createContext({
    window, navigator: {}, document: { addEventListener() {} }, console, URLSearchParams
  });
  vm.runInContext(readPage('pwa-client.js'), ctx);
  for (const name of ['state', 'search', 'render']) {
    vm.runInContext(readClientScript('script.' + name + '.js.html').trim().slice(8, -9), ctx);
  }
  return ctx;
}

const c = openLibrary();
const note = c.getSearchStatusLibrarianNote_;
const count = c.getSearchStatusCountText_;
const random = { mode: 'random', chips: [], resultCount: 10, librarianView: {} };
assert.equal(note(random), '');
assert.equal(stored.size, 0);
for (const enabled of ['0', '1']) {
  stored.set(enabledKey, enabled);
  const status = { mode: 'result', chips: [{}], resultCount: 17 };
  assert.equal(count(status), '17冊見つかりました');
  assert.equal(count({ ...status, seriesGroupCount: 2 }), '2シリーズ・17冊');
  assert.equal(count({ ...status, resultCount: 0 }), '該当する本はありません');
  assert.equal(count({ mode: 'preview', chips: [{}], previewPending: true }), '件数を確認中');
  assert.equal(count({ mode: 'preview', chips: [{}], previewReady: true, previewCount: 17 }), '該当する本は17冊です');
  assert.equal(note(status), '');
}
for (const [scene, length] of [['random', 6], ['browse', 4], ['shelf', 3]]) {
  const lines = new Set();
  for (let i = 0; i < length; i++) {
    const status = { ...random, mode: scene === 'browse' ? 'result' : scene, discovery: scene, librarianView: {} };
    const line = note(status);
    assert.ok(line);
    assert.equal(note({ ...status }), line);
    lines.add(line);
  }
  assert.equal(lines.size, length);
}
const oldLine = note(random);
const reopened = openLibrary();
assert.notEqual(reopened.getSearchStatusLibrarianNote_({ ...random, librarianView: {} }), oldLine);
assert.equal(note(random), oldLine);
const title = {};
const emptyLines = new Set();
for (let i = 0; i < 3; i++) {
  vm.runInContext('lastResult = [];', c);
  c.refreshEmptyResultCopy_(title, {});
  const line = title.textContent;
  c.refreshEmptyResultCopy_(title, {});
  assert.equal(title.textContent, line);
  emptyLines.add(line);
}
assert.equal(emptyLines.size, 3);
for (const [key, value] of stored) {
  if (key !== enabledKey) assert.match(value, /^\d$/);
}
stored.set(enabledKey, '0');
assert.equal(note(random), '');
c.refreshEmptyResultCopy_(title, {});
assert.equal(title.textContent, '該当する本が見つかりませんでした');
console.log('Librarian rotation, view restoration, reload, opt-out and counts passed.');
