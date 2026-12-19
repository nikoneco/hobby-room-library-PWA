const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = ['config.js', 'NewBookImport.js', 'Web画像取得.js']
  .map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n');
const importId = 'b7e067af-438f-4721-816c-7a56015b67d1';
const isbn = '9784098501809';
const otherIsbn = '9784088931722';
const large = 'https://thumbnail.image.rakuten.co.jp/fixture-large.jpg?_ex=200x200';
const resized = large.replace('200x200', '600x600');
const medium = 'https://thumbnail.image.rakuten.co.jp/fixture-medium.jpg';
const small = 'https://thumbnail.image.rakuten.co.jp/fixture-small.jpg';
const google = 'https://example.test/google.jpg';
const wrapped = (...items) => ({ Items: items.map(Item => ({ Item })) });
const ok = value => ({ code: 200, body: JSON.stringify(value) });

function fixture(storage = new Map()) {
  const state = {
    now: 1000, requests: [], reads: [], writes: [], sleeps: [], cacheBroken: false, putBroken: false,
    credentials: 0, openbd: ok([]), rakuten: ok(wrapped({ isbn, largeImageUrl: large })),
    google: ok({ items: [{ volumeInfo: { imageLinks: { thumbnail: google } } }] })
  };
  const context = vm.createContext({
    console: { warn() {} },
    CacheService: { getScriptCache() {
      if (state.cacheBroken) throw new Error('Cache unavailable');
      return {
        get(key) {
          state.reads.push(key);
          const entry = storage.get(key);
          return entry && entry.expires > state.now ? entry.value : null;
        },
        put(key, value, ttl) {
          if (state.putBroken) throw new Error('Cache capacity reached');
          state.writes.push({ key, ttl });
          storage.set(key, { value, expires: state.now + ttl * 1000 });
        }
      };
    } },
    Utilities: { sleep: ms => state.sleeps.push(ms) },
    getRakutenBooksApiCredentials_() {
      state.credentials++;
      return { appId: 'fixture-app', accessKey: 'fixture-secret' };
    },
    UrlFetchApp: { fetch(url) {
      const provider = url.includes('api.openbd.jp') ? 'openbd' : url.includes('BooksBook/Search') ? 'rakuten' : 'google';
      state.requests.push(provider);
      const response = typeof state[provider] === 'function' ? state[provider]() : state[provider];
      if (response instanceof Error) throw response;
      return { getResponseCode: () => response.code, getContentText: () => response.body };
    } }
  });
  vm.runInContext(source, context);
  return { state, storage, context,
    read: (id = importId, book = isbn) => context.readImportRakuten_(id, book),
    remember: (json, id = importId, book = isbn) => context.rememberImportRakuten_(id, book, json),
    cover: () => context.resolveBestFallbackImageUrlByIsbn_(isbn, true, importId)
  };
}

{
  const f = fixture();
  const matching = {
    isbn: 'ISBN 978-4-09-850180-9', titleKana: 'テスト', itemCaption: 'あらすじ', contents: '目次',
    largeImageUrl: large, mediumImageUrl: medium, smallImageUrl: small,
    applicationId: 'fixture-app', accessKey: 'fixture-secret', itemUrl: 'unused', title: 'unused'
  };
  const json = { ...wrapped(matching, { isbn: otherIsbn, titleKana: '別の本' }, { titleKana: 'ISBNなし' }),
    accessKey: 'fixture-secret', page: 1 };
  assert.equal(f.remember(json), json, 'keeps the full response for the live caller');
  const [{ key, ttl }] = f.state.writes;
  assert.equal(ttl, 3600);
  assert.equal(key, `import-rakuten:v1:${importId}:${isbn}`);
  const nextRun = fixture(f.storage);
  const expected = wrapped({ isbn, titleKana: 'テスト', itemCaption: 'あらすじ', contents: '目次',
    largeImageUrl: large, mediumImageUrl: medium, smallImageUrl: small });
  assert.deepEqual(JSON.parse(JSON.stringify(nextRun.read())), expected);
  assert.equal(nextRun.read('different-request'), null);
  assert.equal(nextRun.read(importId, otherIsbn), null);
  assert.equal(nextRun.cover().url, resized);
  assert.deepEqual(nextRun.state.requests, ['openbd']);
  assert.equal(nextRun.state.credentials, 0);
  assert.equal(nextRun.state.writes.length, 0, 'a read never extends the TTL');
  nextRun.state.now += ttl * 1000;
  assert.equal(nextRun.read(), null);
  assert.equal(nextRun.cover().url, resized);
  assert.deepEqual(nextRun.state.requests, ['openbd', 'openbd', 'rakuten']);
}

{
  const f = fixture();
  for (const json of [null, '', {}, wrapped(), wrapped({ isbn }), wrapped({ isbn: otherIsbn, largeImageUrl: large }),
    wrapped({ titleKana: 'ISBNなし' }), wrapped({ isbn, itemCaption: ' ', titleKana: ['不正値'] }),
    { ...wrapped({ isbn, titleKana: '失敗結果' }), error: 'unavailable' },
    wrapped({ isbn, largeImageUrl: 'https://user:password@example.test/cover.jpg' }),
    wrapped({ isbn, largeImageUrl: 'https://example.test/cover.jpg?accessKey=fixture-secret' })]) {
    assert.equal(f.remember(json), json);
  }
  assert.equal(f.state.writes.length, 0);
  assert.equal(f.read(), null);
  const json = wrapped({ isbn, titleKana: 'テスト' });
  assert.equal(f.remember(json, ''), json);
  assert.equal(f.read(''), null);
  assert.equal(f.state.writes.length, 0);
}

{
  const f = fixture();
  f.remember(wrapped({ isbn, largeImageUrl: large }));
  const direct = 'https://example.test/openbd.jpg';
  f.state.openbd = ok([{ summary: { cover: direct } }]);
  assert.equal(f.cover().url, direct);
  assert.deepEqual(f.state.requests, ['openbd']);
  assert.equal(f.state.reads.length, 0, 'OpenBD wins before the Rakuten cache is read');

  f.state.openbd = ok([]);
  f.state.rakuten = ok(wrapped({ smallImageUrl: small }));
  const manual = f.context.resolveBestFallbackImageUrlByIsbn_(isbn);
  assert.equal(manual.url, small + '?_ex=600x600', 'manual fetch still accepts a live item with no ISBN');
  assert.deepEqual(f.state.requests, ['openbd', 'openbd', 'rakuten']);
  assert.equal(f.state.reads.length, 0);
  assert.equal(f.state.writes.length, 1);
}

{
  const f = fixture();
  f.remember(wrapped({ isbn, titleKana: 'テスト', itemCaption: '先に取得した説明' }));
  f.state.rakuten = ok(wrapped({ isbn, mediumImageUrl: medium, smallImageUrl: small }));
  assert.equal(f.cover().url, medium + '?_ex=600x600');
  assert.deepEqual(f.state.requests, ['openbd', 'rakuten']);
  assert.equal(f.read().Items[0].Item.mediumImageUrl, medium, 'the live result refreshes the cache');

  f.remember(wrapped({ mediumImageUrl: medium }, { isbn, largeImageUrl: large, titleKana: 'テスト' }));
  assert.equal(f.read().Items[0].Item.largeImageUrl, undefined, 'an uncacheable live winner cannot change cover priority');
  f.state.rakuten = ok(wrapped({ mediumImageUrl: medium }, { isbn, largeImageUrl: large }));
  assert.equal(f.cover().url, medium + '?_ex=600x600');
}

for (const invalid of ['{', '{}', JSON.stringify(wrapped({ isbn: otherIsbn, largeImageUrl: large })),
  JSON.stringify(wrapped({ isbn, largeImageUrl: { invalid: true }, titleKana: 'テスト' }))]) {
  const f = fixture();
  f.remember(wrapped({ isbn, largeImageUrl: large }));
  const [entry] = f.storage.values();
  entry.value = invalid;
  assert.equal(f.read(), null);
  assert.equal(f.cover().url, resized);
  assert.deepEqual(f.state.requests, ['openbd', 'rakuten']);
}

{
  const f = fixture();
  f.state.cacheBroken = true;
  assert.equal(f.read(), null);
  assert.equal(f.cover().url, resized);
  assert.deepEqual(f.state.requests, ['openbd', 'rakuten']);
  f.state.cacheBroken = false;
  f.state.putBroken = true;
  const json = wrapped({ isbn, largeImageUrl: large });
  assert.equal(f.remember(json), json);
  assert.equal(f.cover().url, resized);
  assert.equal(f.state.writes.length, 0);
}

{
  const f = fixture();
  let requests = 0;
  f.state.rakuten = () => ++requests === 1 ? new Error('Network interruption') : ok(wrapped({ isbn, largeImageUrl: large }));
  assert.equal(f.cover().url, resized);
  assert.deepEqual(f.state.requests, ['openbd', 'rakuten', 'rakuten']);
  assert.deepEqual(f.state.sleeps, [400]);
}

for (const missing of [{ code: 429, body: '{}' }, { code: 404, body: '{}' }, { code: 200, body: '{' }, ok(wrapped())]) {
  const f = fixture();
  f.state.rakuten = missing;
  const result = f.cover();
  assert.equal(result.url, google);
  assert.equal(result.source, 'GoogleBooks');
  assert.deepEqual(f.state.requests, ['openbd', 'rakuten', 'google']);
  assert.equal(f.state.writes.length, 0);
}

console.log('Import Rakuten Books cache and cover fallback checks passed.');
