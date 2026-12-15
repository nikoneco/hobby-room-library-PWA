const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function readPage(name) {
  return fs.readFileSync(path.join(__dirname, 'pages', name), 'utf8').replace(/\r\n/g, '\n');
}

function gasRunShimSource(gasEndpoint) {
  // Keep the matching and inventory rules identical to the server.
  const readFunction = (file, name) => {
    const source = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
    const start = source.indexOf('function ' + name + '(');
    const end = source.indexOf('\n}', start);
    if (start < 0 || end < 0) throw new Error('Could not find ' + name + ' in ' + file);
    return source.slice(start, end + 2);
  };
  const createMatcher = readFunction('Webアプリ.js', 'createLibrarySearchMatcher_');
  const normalizeKana = readFunction('config.js', 'normalizeKana');
  return readPage('gas-run-shim.js')
    .replace('__CREATE_DETAIL_TAGGER__', () => readFunction('Webアプリ.js', 'createBookDetailTagger_'))
    .replace('__BUILD_INVENTORY__', () => readFunction('Webアプリ.js', 'buildSeriesInventoryStatus_'))
    .replace('__CREATE_MATCHER__', () => createMatcher)
    .replace('__NORMALIZE_KANA__', () => normalizeKana)
    .replace('__GAS_ENDPOINT__', () => JSON.stringify(gasEndpoint));
}

module.exports = { readPage, gasRunShimSource };
