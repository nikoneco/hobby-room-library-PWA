const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { bundles, readClientScript } = require('./client-sources');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const scripts = ['state', 'images', 'search', 'render', 'shelf', 'modal', 'boot'];
const index = read('docs/index.html');
const emitted = Array.from(index.matchAll(/src="\.\/assets\/js\/(script\.(\w+)\.[a-f0-9]{10}\.js)"/g));
assert.deepEqual(emitted.map(match => match[2]), scripts);
assert.deepEqual([...bundles.keys()], scripts.map(name => 'script.' + name + '.js.html'));
for (const [, asset, name] of emitted) {
  const bundle = 'script.' + name + '.js.html';
  const files = bundles.get(bundle);
  assert.ok(files.includes(bundle));
  const bodies = files.map(file => {
    const body = read(file).trim().slice(8, -9);
    new vm.Script(body, { filename: file });
    return body.trim();
  });
  const generated = read('docs/assets/js/' + asset);
  assert.equal(generated, bodies.join('\n\n'), name + ' retains template order and content');
  assert.equal(generated, readClientScript(bundle).trim().slice(8, -9).trim());
  assert.equal(generated, read('docs/assets/js/script.' + name + '.js'));
}
console.log('All client parts parse separately and match the seven published bundles.');
