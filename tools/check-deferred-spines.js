const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = ['script.shelf.thumbnails.js.html', 'script.shelf.box.js.html']
  .map(name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8')
    .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, ''))
  .join('\n');
const manual = { label: 'Manual' };

function harness() {
  const frames = [];
  const observers = new Set();
  const draws = [];
  let frameNumber = 0;
  const result = { opacity: '1' };
  const context = vm.createContext({
    currentDatasetRevision: 'r1',
    savedCoverSource_: book => book.saved,
    isSensitiveBook_: book => book.sensitive,
    isSensitiveCoverVisible_: () => false,
    isCurrentSeriesBook_: (a, b) => a.bookId === b.bookId,
    isCompleteSeriesBooks_: (key, books, count) => books.length === count,
    sortSeriesBooksForDisplay_: books => books.slice().sort((a, b) => a.order - b.order),
    buildBookImageCandidates_: book => book.sensitive || book.saved ? [] : [book.candidate],
    getBookImageLoadPlan_: book => ({ candidates: [book.candidate] }),
    window: {
      requestAnimationFrame(callback) { frames.push(callback); },
      getComputedStyle(element) { return element; },
      MutationObserver: class {
        constructor(callback) { this.callback = callback; this.targets = new Set(); }
        observe(target) { this.targets.add(target); observers.add(this); }
        disconnect() { this.targets.clear(); observers.delete(this); }
      }
    },
    document: {
      createElement(tag) {
        if (tag === 'canvas') {
          const canvas = { getContext: () => ({
            fillRect() {}, clearRect() {},
            drawImage(cover, sx, sy, sw, sh, x) {
              if (canvas.width <= 110) draws.push({ cover, src: cover.src, frameNumber, slot: x / 11 });
            }
          }) };
          return canvas;
        }
        assert.equal(tag, 'span', 'uses the supplied image and never creates another request');
        const card = { opacity: '1' };
        const frame = { appendChild(cover) { this.firstElementChild = cover; } };
        const foil = { classList: { add() {} } };
        const side = {
          children: [],
          get firstElementChild() { return this.children[0]; },
          replaceChildren() { this.children = []; },
          appendChild(canvas) { this.children.push(canvas); }
        };
        const parts = { '.series-box-frame': frame, '.series-box-foil': foil, '.series-box-spines': side };
        return {
          isConnected: true,
          style: { setProperty() {} },
          querySelector: selector => parts[selector],
          closest: selector => selector === '#result' ? result : card
        };
      }
    }
  });
  vm.runInContext(source, context);

  function makeBox(count = 4, overrides = {}) {
    const cover = {
      src: 'https://example.test/original.jpg', currentSrc: 'https://example.test/original.jpg',
      naturalWidth: 300, naturalHeight: 430, complete: true, ...overrides
    };
    const books = Array.from({ length: count }, (_, index) => ({
      bookId: String(index + 1), order: index + 1,
      candidate: { label: 'Hanmoto600', detail: 'HanmotoDirect', url: 'https://example.test/' + index + '?shumi-cover=1' }
    }));
    const group = { key: 'series', books, representativeBook: books[0], seriesCountRevision: 'r1' };
    const { stage, finishCover } = context.createSeriesBox_(cover, '図書館', count, group);
    return {
      group, books,
      cover, stage, card: stage.closest('.search-series-card'),
      frame: stage.querySelector('.series-box-frame'), side: stage.querySelector('.series-box-spines'),
      settle(candidate = manual) { finishCover(cover, candidate); }
    };
  }

  function advanceFrame() {
    frameNumber++;
    frames.splice(0).forEach(callback => callback());
  }

  function mutation(target) {
    for (const observer of observers) if (observer.targets.has(target)) observer.callback();
  }

  return { makeBox, advanceFrame, mutation, frames, draws, result, context };
}

async function main() {
  {
    const { makeBox, advanceFrame, frames, result } = harness();
    result.opacity = '0';
    makeBox().settle();
    for (let n = 0; n < 95 && frames.length; n++) advanceFrame();
    assert.equal(frames.length, 0, 'permanently hidden results stop scheduling frames');
  }
  {
    const { makeBox, advanceFrame, draws, result } = harness();
    const box = makeBox(40);
    result.opacity = '0';
    box.card.opacity = '0';
    box.settle();
    advanceFrame();
    advanceFrame();
    result.opacity = '0.3';
    advanceFrame();
    assert.equal(draws.length, 0, 'a cached jacket can finish while both entrance effects hide it');
    box.card.opacity = '0.2';
    advanceFrame();
    assert.equal(draws.length, 0, 'first visible frame contains only the cover');
    advanceFrame();
    assert.equal(draws.length, 1, 'the first jacket is not repeated across a long series');
    assert.equal(box.side.firstElementChild.width, 110, 'ten fixed width slots');
    assert(draws.every(draw => draw.cover === box.cover));
    assert.equal(box.side.children.length, 1, 'one canvas per box');
  }

  {
    const { makeBox, advanceFrame, frames, draws } = harness();
    const boxes = Array.from({ length: 7 }, () => makeBox());
    boxes.forEach(box => box.settle());
    assert.equal(frames.length, 1, 'all boxes share the same scheduler');
    for (let i = 0; i < 20 && frames.length > 0; i++) advanceFrame();
    assert(boxes.every(box => box.side.children.length === 1), 'no box starves');
    const workByFrame = new Map();
    draws.forEach(({ frameNumber, cover }) => {
      if (!workByFrame.has(frameNumber)) workByFrame.set(frameNumber, new Set());
      workByFrame.get(frameNumber).add(cover);
    });
    assert([...workByFrame.values()].every(covers => covers.size <= 2), 'paint at most two boxes per frame');
  }

  {
    const { makeBox, advanceFrame, mutation, draws } = harness();
    const old = makeBox();
    old.settle();
    advanceFrame();
    old.stage.isConnected = false;
    const afterSearch = makeBox();
    afterSearch.settle();
    advanceFrame();
    assert.equal(draws.length, 0, 'the discarded search cannot paint');
    advanceFrame();
    assert.equal(afterSearch.side.children.length, 1);
    assert.equal(old.side.children.length, 0);

    afterSearch.cover.src = 'https://example.test/replacement.jpg';
    mutation(afterSearch.cover);
    assert.equal(afterSearch.side.children.length, 0, 'the old jacket disappears before the next image settles');
    afterSearch.cover.currentSrc = afterSearch.cover.src;
    afterSearch.settle();
    advanceFrame();
    afterSearch.settle({ label: 'NO_IMAGE', detail: 'SensitiveHidden' });
    advanceFrame();
    assert.equal(draws.length, 1, 'hiding a cover invalidates a pending paint');
    afterSearch.settle({ label: 'Generated', generated: true });
    advanceFrame();
    advanceFrame();
    assert.equal(draws.length, 1, 'generated covers are not sampled');

    afterSearch.settle();
    advanceFrame();
    advanceFrame();
    assert.equal(draws.at(-1).src, afterSearch.cover.src);
    afterSearch.frame.firstElementChild = {};
    mutation(afterSearch.frame);
    assert.equal(afterSearch.side.children.length, 0, 'replacing the image node also removes the old canvas');
  }

  {
    const { makeBox, advanceFrame, frames, draws } = harness();
    let completeDecode;
    const box = makeBox(5, { decode: () => new Promise(resolve => { completeDecode = resolve; }) });
    box.settle();
    advanceFrame();
    assert.equal(frames.length, 0, 'do not poll while an async decode is pending');
    completeDecode();
    await Promise.resolve();
    advanceFrame();
    assert.equal(draws.length, 0, 'decoded cover can paint on an intervening frame even without fade motion');
    advanceFrame();
    assert.equal(draws.length, 1);

    box.settle();
    advanceFrame();
    const staleDecode = completeDecode;
    box.settle({ label: 'NO_IMAGE', detail: 'SensitiveHidden' });
    advanceFrame();
    advanceFrame();
    staleDecode();
    await Promise.resolve();
    assert.equal(frames.length, 0, 'late decode cannot revive a hidden cover');
    assert.equal(draws.length, 1, 'the hidden cover contributes no artwork to the new bindings');
  }

  for (const candidate of [
    { label: 'NO_IMAGE', generated: true },
    { label: 'NO_IMAGE', detail: 'SensitiveHidden' }
  ]) {
    const { makeBox, advanceFrame, draws } = harness();
    const box = makeBox(3, { naturalWidth: 0, naturalHeight: 0 });
    box.books[0].sensitive = candidate.detail === 'SensitiveHidden';
    box.settle(candidate);
    advanceFrame();
    advanceFrame();
    assert.equal(draws.length, 0, 'a missing or hidden front is not sampled');
    const second = box.books[1];
    const img = { complete: true, naturalWidth: 300, naturalHeight: 430, getAttribute: () => second.candidate.url };
    box.group.onSpineCover(1, second, img, second.candidate);
    advanceFrame();
    assert.deepEqual(draws.map(d => d.slot), [1], 'the next eligible volume still paints in its own position');
  }

  {
    const { makeBox, advanceFrame, draws } = harness();
    const box = makeBox(14);
    // Only #4 matched. Until the full order is known it must not appear in slot 1.
    box.group.representativeBook = box.books[3];
    box.group.books = [box.books[3]];
    box.settle();
    advanceFrame();
    advanceFrame();
    assert.equal(draws.length, 0);
    const supply = slot => {
      const book = box.books[slot];
      const image = { ...box.cover, src: book.candidate.url, getAttribute: () => book.candidate.url };
      box.group.onSpineCover(slot, book, image, book.candidate);
      return image;
    };
    const third = supply(2);
    const first = supply(0);
    supply(10);
    supply(5).naturalWidth = 0;
    supply(6).getAttribute = () => 'changed';
    supply(7);
    box.books[7].sensitive = true;
    box.books[8].saved = true;
    supply(8);
    advanceFrame();
    assert.deepEqual(draws.map(d => d.slot), [2, 0], 'panel loading order never moves a spine');
    assert.equal(draws[0].cover, third);
    assert.equal(draws[1].cover, first);
    supply(3);
    box.stage.isConnected = false;
    advanceFrame();
    assert.equal(draws.length, 2, 'no late patch on a discarded tile');
    const repeated = makeBox(14);
    repeated.settle();
    advanceFrame();
    advanceFrame();
    assert.deepEqual(draws.slice(2).map(d => d.slot), [0, 2], 'a re-render reuses the other viewed volume in this tab');
    const edited = makeBox(14);
    edited.books[2].candidate.url = 'https://example.test/new.jpg';
    edited.settle();
    advanceFrame();
    advanceFrame();
    assert.equal(draws.length, 5, 'changed candidate cannot inherit a previous spine');
  }

  {
    const { makeBox, advanceFrame, draws, context } = harness();
    const box = makeBox(10);
    box.books[0].order = 4;
    box.books[3].order = 1;
    box.group.books = [box.books[0]];
    context.window.ShumiLibraryLocalIndex = { getCompleteSeriesBooks: () => box.books };
    const reads = [];
    const closed = [];
    let show;
    context.window.IntersectionObserver = class {
      constructor(fn) { show = () => fn([{ target: box.stage, isIntersecting: true }]); }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    box.books[2].sensitive = true;
    box.books[4].saved = true;
    box.books[5].candidate.detail = 'Manual';
    box.books[6].candidate.detail = 'RakutenBooks';
    context.window.caches = { async match(url, { cacheName }) {
      assert.equal(cacheName, 'shumi-library-covers-v1');
      const i = box.books.findIndex(book => book.candidate.url === url);
      reads.push(i);
      if (i === 7) return;
      const expires = Date.now() + (i === 8 ? -1000 : 60000);
      return { headers: new Map([['X-Cover-Expires', String(expires)], ['Content-Type', 'image/jpeg']]),
        blob: async () => ({ size: 50, i }) };
    } };
    context.window.createImageBitmap = async ({ i }) => {
      if (i === 1) throw new Error('corrupt image');
      if (i === 9) context.currentDatasetRevision = 'r2';
      return { width: 300, height: 400, src: String(i), close() { closed.push(i); } };
    };
    box.settle();
    advanceFrame();
    advanceFrame();
    assert.equal(reads.length, 0, 'offscreen boxes do not inspect cached JPEGs');
    show();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(reads, [3, 1, 7, 8, 9], 'skip representative, hidden, saved and non-managed covers');
    assert.deepEqual(draws.map(d => d.slot), [3, 0], 'use full order and only a valid, current cached image');
    assert.deepEqual(closed, [3, 9], 'release decoded bitmaps even if the dataset changed');
  }

  {
    const { context, makeBox, draws, advanceFrame, mutation } = harness();
    const { window, document } = context;
    let covered = false;
    const timers = new Map();
    const enter = [];
    const images = [];
    const flush = () => new Promise(resolve => setImmediate(resolve));
    function advanceDelay() {
      for (const [callback, delay] of timers) {
        if (delay !== 400) continue;
        timers.delete(callback);
        callback();
      }
    }
    document.addEventListener = () => {};
    document.body = { matches: () => covered };
    Object.assign(window, {
      ShumiLibraryPwa: { isPwaShell: true },
      navigator: { onLine: true, connection: { saveData: true } },
      addEventListener() {},
      setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
      clearTimeout(fn) { timers.delete(fn); },
      IntersectionObserver: class {
        constructor(fn) {
          enter.push(ratio => fn([{ target: box.stage, isIntersecting: ratio > 0, intersectionRatio: ratio }]));
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      Image: class {
        constructor() { images.push(this); this.naturalWidth = 84; this.naturalHeight = 120; }
        removeAttribute(key) { delete this[key]; }
      }
    });
    context.normalizeBookImageIsbn_ = value => value;
    context.isBookImageRouteHintIsbn_ = () => true;
    const box = makeBox(10);
    box.books.forEach((book, i) => { book.isbn = String(i); });
    box.books[1].sensitive = true;
    box.books[2].saved = true;
    box.books[3].fallbackImageSource = 'Manual';
    box.settle();
    advanceFrame();
    advanceFrame();
    enter[0](1);
    await flush();
    enter[1](1);
    enter[1](0);
    advanceDelay();
    assert.equal(images.length, 0, 'passing through the viewport schedules no downloads');
    enter[1](1);
    advanceDelay();
    assert.equal(images.length, 0, 'honour reduced data mode');
    window.navigator.connection.saveData = false;
    window.navigator.onLine = false;
    context.pumpSpineThumbnails_();
    assert.equal(images.length, 0, 'offline');
    window.navigator.onLine = true;
    covered = true;
    mutation(document.body);
    assert.equal(images.length, 0, 'a volume picker has priority');
    covered = false;
    mutation(document.body);
    assert.deepEqual(images.map(i => i.src), [4, 5].map(i => 'https://img.hanmoto.com/bd/img/' + i + '_200.jpg'),
      'load two small public covers, skipping the front, hidden, saved and manual images');
    const book = box.books[4];
    const full = { ...box.cover, getAttribute: () => book.candidate.url };
    box.group.onSpineCover(4, book, full, book.candidate);
    images[0].onload();
    images[1].onload();
    advanceFrame();
    await flush();
    assert.deepEqual(draws.map(d => d.slot), [0, 5, 4]);
    assert.equal(draws.at(-1).cover, full, 'a late thumbnail cannot paint over the panel cover');
    assert.equal(images.length, 4);
    enter[1](0);
    images[2].onerror();
    images[3].naturalWidth = 50;
    images[3].naturalHeight = 71;
    images[3].onload();
    await flush();
    assert.equal(draws.length, 3, 'no placeholder or fallback for a failed small image');
    assert.equal(images.length, 4, 'no further requests outside the viewport');
    enter[1](1);
    advanceDelay();
    assert.equal(images.length, 6);
    context.resetSeriesSpineReaders_();
    await flush();
    assert(images.slice(4).every(i => !i.src && !i.onload));
    assert.equal(timers.size, 0, 'changing results releases all active downloads and timers');
  }

  console.log('deferred series spine checks ok');
}

module.exports = main;
if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
