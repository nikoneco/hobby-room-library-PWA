const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { format } = require('node:util');
const vm = require('node:vm');

// Use the same HTTP fixtures with and without fetchAll. Only Apps Script services
// are stubbed, so both paths exercise the real parsers, scoring and retry logic.
const script = new vm.Script(['config.js', 'あらすじ取得_Main.js', 'NewBookImport.js']
  .map(file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')).join('\n'));
const isbn = '9780000000002';
const other = '9780000000019';
const credentials = { RAKUTEN_APP_ID: 'fixture-app+id', RAKUTEN_APKEY: 'fixture-key&value' };
const providers = {
  'www.hanmoto.com': 'Hanmoto',
  'openapi.rakuten.co.jp': 'RakutenBooks',
  'api.openbd.jp': 'OpenBD',
  'www.googleapis.com': 'GoogleBooks'
};
const provider = request => providers[new URL(request.url).hostname];
const text = '小さな海辺の図書館から、夜になると消える本を追いかける物語が始まる。';
const longer = text + '主人公が最後の一冊を開くと、見たこともない港の地図が現れる。';
const unavailable = { error: 'No synopsis provider' };
const json = body => ({ body: JSON.stringify(body) });
const hanmoto = description => ({ body: `<meta name="description" content="${description}">` });
const rakuten = itemCaption => json({ Items: [
  { Item: { isbn: other, itemCaption: longer.repeat(4) } },
  { Item: { isbn, itemCaption } }
] });
const openbd = Text => json([{ onix: { CollateralDetail: { TextContent: [{ Text }] } } }]);
const google = description => json({ items: [
  { volumeInfo: { industryIdentifiers: [{ identifier: other }], description: longer.repeat(4) } },
  { volumeInfo: { industryIdentifiers: [{ identifier: isbn }], description } }
] });
const limited = seconds => ({ status: 429, headers: seconds ? { 'Retry-After': String(seconds) } : {} });

function run(responses, parallel, settings) {
  const { automatic = true, withKeys = true, batchError, calls = 1, sample, delays = {} } = settings;
  const logs = [], sleeps = [], singles = [], batches = [], results = [], profiles = [];
  const attempts = {};
  let now = 0;
  function respond(request) {
    const name = provider(request);
    const index = attempts[name] || 0;
    attempts[name] = index + 1;
    const sequence = responses[name] ?? { status: 503 };
    const response = Array.isArray(sequence) ? sequence[index] : sequence;
    if (response === 'offline') throw new Error('Unavailable ' + request.url);
    return {
      getResponseCode: () => response.status ?? 200,
      getContentText: () => { now += delays.parse || 0; return response.body ?? ''; },
      getHeaders: () => response.headers ?? {}
    };
  }
  const UrlFetchApp = {
    fetch(url, options) {
      const request = { url, ...options };
      singles.push(request);
      if (responses[provider(request)] === 'timeout') {
        now += options.timeoutSeconds * 1000;
        throw new Error('Timeout ' + request.url);
      }
      now += delays[provider(request)] || 0;
      return respond(request);
    }
  };
  if (parallel) {
    UrlFetchApp.fetchAll = requests => {
      batches.push(Array.from(requests));
      now += delays.batch || 0;
      if (batchError === 'incomplete') return [];
      if (batchError) throw new Error('Batch unavailable ' + requests.map(r => r.url).join(' '));
      return requests.map(respond);
    };
  }
  const log = (...args) => {
    const message = format(...args);
    logs.push(message);
    if (message.startsWith('{')) {
      const entry = JSON.parse(message);
      if (entry.operation === 'synopsisSources') profiles.push(entry);
    }
  };
  const context = vm.createContext({
    Date: class extends Date { static now() { return now; } },
    UrlFetchApp, Utilities: { sleep(ms) { sleeps.push(ms); now += ms; } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => withKeys ? credentials[key] ?? null : null
    }) },
    console: { log, info: log, warn: log, error: log }, Logger: { log }
  });
  script.runInContext(context);
  context.beginRakutenBooks429RetryBudget_();
  for (let i = 0; i < calls; i++) {
    try {
      const result = context.fetchSynopsisFromSources_('ISBN-13: 978-0-00-000000-2', automatic, sample);
      results.push(result && { ...result });
    } catch (error) {
      results.push({ error: error.message.replace(/^No synopsis provider .+$/, 'No synopsis provider') });
      log(error);
    }
  }
  context.endRakutenBooks429RetryBudget_();
  assert.doesNotMatch(logs.join('\n'), /fixture-(app|key)|9780000000002|小さな海辺/, 'Private data in diagnostics');
  return { results, singles, batches, sleeps, profiles };
}

function compare(responses, expected, settings = {}) {
  const { withKeys = true, automatic = true, calls = 1, batchError, sleeps = [], retries = 0 } = settings;
  const sequential = run(responses, false, settings);
  const parallel = run(responses, true, settings);
  assert.deepEqual(sequential.results, Array(calls).fill(expected), 'Sequential result');
  assert.deepEqual(parallel.results, sequential.results, 'Parallel result');
  assert.deepEqual(sequential.sleeps, sleeps);
  assert.deepEqual(parallel.sleeps, sleeps);
  assert.equal(parallel.profiles.length, automatic ? calls : 0);
  for (const profile of parallel.profiles) {
    assert.equal(profile.mode, batchError ? 'fallback' : 'parallel');
    assert.equal(profile.selected, expected?.source ?? null);
    if (!withKeys) assert.equal(profile.sources.RakutenBooks.skipped, true);
  }

  const names = Object.values(providers).filter(name => withKeys || name !== 'RakutenBooks');
  const expectedSingles = Array(calls).fill(names).flat();
  for (let i = 0; i < retries; i++) expectedSingles.push('RakutenBooks');
  assert.deepEqual(sequential.singles.map(provider).sort(), expectedSingles.sort());
  assert.equal(parallel.batches.length, automatic ? calls : 0);
  for (const batch of parallel.batches) assert.deepEqual(batch.map(provider).sort(), names.slice().sort());
  const singles = automatic && !batchError ? Array(retries).fill('RakutenBooks') : expectedSingles;
  assert.deepEqual(parallel.singles.map(provider).sort(), singles);

  for (const request of [...parallel.batches.flat(), ...parallel.singles]) {
    const name = provider(request);
    const original = sequential.singles.find(r => provider(r) === name);
    const url = new URL(request.url);
    assert.equal(request.url, original.url);
    assert.ok(request.url.includes(isbn));
    assert.equal(request.muteHttpExceptions, true);
    assert.equal(request.followRedirects, true);
    assert.deepEqual({ ...request.headers }, { ...original.headers });
    assert.ok(request.headers['User-Agent'] && request.headers.Accept);
    if (name === 'RakutenBooks') {
      assert.equal(url.searchParams.get('applicationId'), credentials.RAKUTEN_APP_ID);
      assert.equal(url.searchParams.get('accessKey'), credentials.RAKUTEN_APKEY);
      assert.ok(request.headers.Referer && request.headers.Origin);
      assert.equal(request.headers.Accept, 'application/json');
    } else {
      assert.doesNotMatch(request.url, /fixture-(app|key)/);
      assert.equal(request.headers.Referer, undefined);
      assert.equal(request.headers.Origin, undefined);
    }
  }
}

for (const [source, makeResponse] of Object.entries({ Hanmoto: hanmoto, RakutenBooks: rakuten, OpenBD: openbd, GoogleBooks: google })) {
  test(`preserves ${source} response identity when the other three fail`, () => {
    compare({ [source]: makeResponse(text) }, { raw: text, source });
  });
}
test('scores all candidates and keeps the first source for duplicates', () => {
  const responses = { Hanmoto: hanmoto(text), RakutenBooks: rakuten(text), OpenBD: openbd(text), GoogleBooks: google(text) };
  compare(responses, { raw: text, source: 'Hanmoto' });
  compare({ ...responses, GoogleBooks: google(longer) }, { raw: longer, source: 'GoogleBooks' });
});
test('omits only Rakuten without credentials and still maps the remaining responses', () => {
  compare({ OpenBD: openbd(text) }, { raw: text, source: 'OpenBD' }, { withKeys: false });
  compare({}, unavailable, { withKeys: false });
});
test('distinguishes a successful empty response or 404 from a total outage', () => {
  compare({ OpenBD: json([null]) }, null);
  compare({ Hanmoto: { status: 404 } }, null);
  compare({ RakutenBooks: { status: 404 } }, unavailable);
  compare({}, unavailable);
});
test('Google 429 and malformed JSON do not count as answers or suppress other providers', () => {
  for (const GoogleBooks of [limited(3), { body: '{broken' }]) {
    compare({ GoogleBooks }, unavailable);
    compare({ GoogleBooks, OpenBD: openbd(text) }, { raw: text, source: 'OpenBD' });
  }
});
test('counts the batched Rakuten 429 as the first of at most three attempts', () => {
  compare({ RakutenBooks: [limited(2), rakuten(text)] }, { raw: text, source: 'RakutenBooks' }, { sleeps: [2000], retries: 1 });
  compare({ RakutenBooks: limited() }, unavailable, { sleeps: [500, 1000], retries: 2 });
  compare({ RakutenBooks: limited(11) }, unavailable);
});
test('shares the ten-second Rakuten wait budget across books', () => {
  compare({ RakutenBooks: limited(5) }, unavailable, { calls: 2, sleeps: [5000, 5000], retries: 2 });
});
test('falls back to individual requests on a batch exception without leaking credentials', () => {
  compare({ RakutenBooks: 'offline', OpenBD: openbd(text) }, { raw: text, source: 'OpenBD' },
    { batchError: true, sleeps: [500, 1000], retries: 2 });
  compare({ GoogleBooks: google(text) }, { raw: text, source: 'GoogleBooks' }, { batchError: 'incomplete' });
});
test('manual requests remain sequential and return null on an outage', () => {
  compare({ GoogleBooks: google(text) }, { raw: text, source: 'GoogleBooks' }, { automatic: false });
  compare({}, null, { automatic: false });
});
test('times individual providers only in a serial sample and records parallel retries separately', () => {
  const responses = {
    Hanmoto: hanmoto(text), OpenBD: openbd(text), GoogleBooks: google(text),
    RakutenBooks: [limited(2), rakuten(longer)]
  };
  const delays = { Hanmoto: 10, RakutenBooks: 20, OpenBD: 30, GoogleBooks: 40, batch: 40, parse: 3 };
  const serial = run(responses, true, { sample: true, delays });
  const parallel = run(responses, true, { delays });
  assert.deepEqual(serial.results, [{ raw: longer, source: 'RakutenBooks' }]);
  assert.deepEqual(parallel.results, serial.results);
  assert.equal(serial.batches.length, 0);
  const [sample] = serial.profiles;
  const [batch] = parallel.profiles;
  assert.equal(sample.mode, 'serial');
  assert.equal(sample.batchMs, null);
  assert.equal(sample.ms, 100 + 2000 + 20 + 4 * 3);
  assert.equal(batch.mode, 'parallel');
  assert.equal(batch.batchMs, delays.batch);
  assert.equal(batch.ms, delays.batch + 2000 + 20 + 4 * 3);
  for (const name of Object.values(providers)) {
    assert.equal(sample.sources[name].fetchMs, delays[name] + (name === 'RakutenBooks' ? 2020 : 0));
    assert.equal(batch.sources[name].fetchMs, null);
    assert.equal(batch.sources[name].parseMs, 3);
    assert.equal(batch.sources[name].http, 200);
  }
  assert.equal(batch.sources.RakutenBooks.batchHttp, 429);
  assert.equal(batch.sources.RakutenBooks.retryMs, 2020);
});
for (const sample of [true, false]) {
  const mode = sample ? 'serial sample' : 'batch fallback';
  const settings = { sample, batchError: true, delays: { batch: 50000 } };
  for (const slow of Object.values(providers)) {
    test(mode + ' preserves answers when only ' + slow + ' times out', () => {
      const replies = { OpenBD: openbd(text), GoogleBooks: google(text), [slow]: 'timeout' };
      const result = run(replies, true, settings);
      assert.deepEqual(result.results, [{ raw: text, source: slow === 'OpenBD' ? 'GoogleBooks' : 'OpenBD' }]);
      assert.deepEqual(result.singles.map(provider), Object.values(providers));
      assert.equal(result.profiles[0].sources[slow].failed, true);
      assert.ok(result.profiles[0].ms <= 100000);
    });
  }
  test(mode + ' leaves the book retryable on a total outage', () => {
    const replies = Object.fromEntries(Object.values(providers).map(name => [name, 'timeout']));
    const result = run(replies, true, settings);
    assert.deepEqual(result.results, [unavailable]);
    assert.deepEqual(result.singles.map(r => r.timeoutSeconds), [50, 12, 12, 12]);
    assert.ok(result.profiles[0].ms <= 140000);
  });
}
test('an overrun without a usable candidate is not recorded as NOT_FOUND', () => {
  const result = run({ Hanmoto: { status: 404 } }, true, {
    batchError: true, delays: { batch: 50000, Hanmoto: 90000 }
  });
  assert.deepEqual(result.results, [unavailable]);
  assert.equal(result.profiles[0].exhausted, true);
});
