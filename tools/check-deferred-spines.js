const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.shelf.box.js.html'), 'utf8')
  .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, '');
const manual = { label: 'Manual' };

function harness() {
  const frames = [];
  const observers = new Set();
  const draws = [];
  let frameNumber = 0;
  const result = { opacity: '1' };
  const context = vm.createContext({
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
        if (tag === 'canvas') return { getContext: () => ({
          drawImage(cover) { draws.push({ cover, src: cover.src, frameNumber }); }
        }) };
        assert.equal(tag, 'span', 'uses the supplied image and never creates another request');
        const card = { opacity: '1' };
        const frame = { appendChild(cover) { this.firstElementChild = cover; } };
        const foil = { classList: { add() {} } };
        const side = {
          children: [],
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
    const { stage, finishCover } = context.createSeriesBox_(cover, '図書館', count);
    return {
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

  return { makeBox, advanceFrame, mutation, frames, draws, result };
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
    assert.equal(draws.length, 10, 'only ten spines on long series');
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
    assert.equal(draws.length, 4, 'hiding a cover invalidates a pending paint');
    afterSearch.settle({ label: 'Generated', generated: true });
    advanceFrame();
    advanceFrame();
    assert.equal(draws.length, 4, 'generated covers are not sampled');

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
    assert.equal(draws.length, 5);

    box.settle();
    advanceFrame();
    const staleDecode = completeDecode;
    box.settle({ label: 'NO_IMAGE', detail: 'SensitiveHidden' });
    staleDecode();
    await Promise.resolve();
    assert.equal(frames.length, 0, 'late decode cannot revive a hidden cover');
    assert.equal(box.side.children.length, 0);
  }

  console.log('deferred series spine checks ok');
}

module.exports = main;
if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
