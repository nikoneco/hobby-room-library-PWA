const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

// The GAS template defines execution order. Pages folds adjacent parts of the
// same script into one versioned asset so splitting a source costs no requests.
const bundles = new Map();
const includes = new Set();
let previous;
for (const [, file, name] of read('index.html').matchAll(/createHtmlOutputFromFile\('(script\.(\w+)(?:\.\w+)?\.js\.html)'\)/g)) {
  const bundle = 'script.' + name + '.js.html';
  if (includes.has(file) || (bundles.has(bundle) && previous !== bundle)) {
    throw new Error('Duplicate or non-contiguous script include: ' + file);
  }
  includes.add(file);
  if (!bundles.has(bundle)) bundles.set(bundle, []);
  bundles.get(bundle).push(file);
  previous = bundle;
}
for (const file of fs.readdirSync(root)) {
  if (/^script\..+\.js\.html$/.test(file) && !includes.has(file)) {
    throw new Error('Missing script include: ' + file);
  }
}

function readClientScript(name) {
  const files = bundles.get(name);
  if (!files) throw new Error('Unknown client bundle: ' + name);
  const parts = files.map(file => {
    const match = read(file).match(/^\s*<script>\n([\s\S]*?)\n<\/script>\s*$/);
    if (!match) throw new Error('Expected one script wrapper: ' + file);
    return match[1];
  });
  return '<script>\n' + parts.join('\n\n') + '\n</script>\n';
}

module.exports = { bundles, readClientScript };
