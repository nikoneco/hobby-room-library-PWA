const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.resolve(__dirname, '../script.boot.js.html'), 'utf8')
  .replace(/^\s*<script>\s*/, '').replace(/\s*<\/script>\s*$/, '');

function listeners() {
  const callbacks = new Map();
  return {
    addEventListener(type, callback) {
      if (!callbacks.has(type)) callbacks.set(type, []);
      callbacks.get(type).push(callback);
    },
    emit(type, event) {
      for (const callback of callbacks.get(type) || []) callback(event);
    }
  };
}

function fixture() {
  const headerClasses = new Set(['shrink']);
  const bodyClasses = new Set();
  const body = { matches: selector => selector.split(', ').some(name => bodyClasses.has(name.slice(1))) };
  const spacer = { style: {}, setAttribute() {} };
  const media = { ...listeners(), matches: true };
  const frames = [];
  const document = { ...listeners(), body, activeElement: body, createElement: () => spacer };
  const window = { ...listeners(), scrollY: 0, innerWidth: 375, matchMedia: () => media };
  let now = 1000;
  let resultHeight = 1700;
  let filterOpen = false;
  let observer;

  const compact = () => headerClasses.has('compact');
  const headerHeight = () => compact() ? 109 : 244;
  const headerFootprint = () => headerHeight() + (compact() ? Number.parseFloat(spacer.style.blockSize || 0) : 0);
  const root = {
    clientHeight: 780,
    get scrollHeight() { return Math.max(this.clientHeight, resultHeight + headerFootprint()); }
  };
  const maxScroll = () => root.scrollHeight - root.clientHeight;
  const header = {
    classList: {
      contains: name => headerClasses.has(name),
      add: name => headerClasses.add(name),
      remove: name => headerClasses.delete(name)
    },
    after(element) { assert.equal(element, spacer); },
    contains: element => element?.insideHeader,
    matches: () => headerClasses.has('shrink') && !headerClasses.has('shelf-immersive-active'),
    getBoundingClientRect() {
      // Model a layout read that may constrain scrollY at the document end.
      window.scrollY = Math.min(window.scrollY, maxScroll());
      return { height: headerHeight() };
    }
  };
  document.getElementById = id => id === 'searchContainer' ? header : null;
  document.scrollingElement = root;

  const context = vm.createContext({
    window, document, Date: { now: () => now },
    requestAnimationFrame(callback) { frames.push(callback); return frames.length; },
    MutationObserver: class {
      constructor(callback) { observer = callback; }
      observe() {}
    },
    search() {}, showRandomBooks() {}, showAllBookshelf() {}, showSeriesInventoryStatus() {},
    toggleAdvancedSearch() { assert.equal(compact(), false, 'the filter measures the expanded header'); filterOpen = !filterOpen; },
    clearSearchConditions() {}, resetSearch() {}, isAdvancedSearchPanelVisible_: () => filterOpen,
    lastResultKind: 'search', lastResult: [{}], resultRequestGeneration: 1
  });
  vm.runInContext(source, context);
  context.bindMobileResultHeader_();

  function scroll(top) {
    window.scrollY = Math.min(top, maxScroll());
    window.emit('scroll');
    frames.splice(0).forEach(callback => callback());
  }
  function wheel(deltaY, deltaX = 0) { window.emit('wheel', { deltaX, deltaY }); }
  function key(key, extra = {}) { document.emit('keydown', { key, target: body, ...extra }); }
  function touch(type, clientX, clientY) { document.emit(type, { touches: [{ clientX, clientY }] }); }

  return {
    compact, context, document, headerClasses, bodyClasses, window, media,
    scroll, wheel, key, touch, observe: () => observer(), maxScroll,
    setMaxScroll: max => { resultHeight = root.clientHeight + max - headerFootprint(); },
    elapse: ms => { now += ms; },
    openFilter: () => vm.runInContext("STATIC_ACTION_HANDLERS['toggle-advanced']()", context)
  };
}

{
  const page = fixture();
  page.window.scrollY = 410;
  page.wheel(410);
  page.scroll(410);
  assert.equal(page.compact(), true, 'a single compositor scroll may precede a passive wheel handler');
  page.window.scrollY = 330;
  page.wheel(-80);
  page.scroll(330);
  assert.equal(page.compact(), false, 'a single upward wheel event can expand');
}

{
  const page = fixture();
  const initialMax = page.maxScroll();
  page.scroll(300);
  assert.equal(page.compact(), false, 'a programmatic scroll leaves the header alone');
  page.wheel(100, 140);
  page.scroll(430);
  assert.equal(page.compact(), false, 'a horizontal shelf/card gesture does not arm vertical compacting');
  page.wheel(150);
  page.scroll(580);
  assert.equal(page.compact(), true, 'a sustained downward scroll compacts');
  assert.equal(page.maxScroll(), initialMax, 'compacting keeps the page height');
  assert.equal(page.window.scrollY, 580, 'compacting keeps the result position');
  page.wheel(-22);
  page.scroll(558);
  assert.equal(page.compact(), true, 'small scroll reversals do not expand');
  page.wheel(-16);
  page.scroll(542);
  assert.equal(page.compact(), false, 'an intentional upward scroll expands away from the top');
  assert.equal(page.maxScroll(), initialMax, 'expanding keeps the page height');
  assert.equal(page.window.scrollY, 542, 'expanding keeps the result position');
}

{
  const page = fixture();
  page.setMaxScroll(62);
  page.wheel(150);
  page.scroll(62);
  assert.equal(page.compact(), true, 'a short but scrollable result can compact');
  assert.equal(page.window.scrollY, 62, 'a layout read cannot clamp the page end');
  page.key('Home');
  page.scroll(0);
  assert.equal(page.compact(), false, 'the top expands short results');

  page.setMaxScroll(35);
  page.wheel(100);
  page.scroll(35);
  assert.equal(page.compact(), false, 'a result with very little scroll keeps all controls visible');
}

{
  const page = fixture();
  page.touch('touchstart', 40, 500);
  page.touch('touchmove', 42, 355);
  page.scroll(150);
  assert.equal(page.compact(), true, 'one-finger vertical scrolling compacts');
  page.document.activeElement = { insideHeader: true, matches: () => true };
  page.wheel(-100);
  page.scroll(50);
  assert.equal(page.compact(), true, 'input focus keeps the search controls in place');
  page.document.activeElement = page.document.body;
  page.openFilter();
  assert.equal(page.compact(), false, 'opening filters restores the full controls before sizing');
  page.wheel(150);
  page.scroll(200);
  assert.equal(page.compact(), false, 'the open filter panel prevents compaction');
}

{
  const page = fixture();
  page.key('PageDown');
  page.scroll(400);
  assert.equal(page.compact(), true, 'keyboard scrolling can compact');
  page.key('PageUp');
  page.bodyClasses.add('modal-open');
  page.observe();
  page.scroll(0);
  page.bodyClasses.delete('modal-open');
  page.observe();
  page.scroll(400);
  assert.equal(page.compact(), true, 'detail opening and position restoration preserve compacting');
  page.key('PageUp');
  page.scroll(340);
  assert.equal(page.compact(), false, 'keyboard scrolling can expand');
  page.wheel(150);
  page.context.resultRequestGeneration++;
  page.scroll(500);
  assert.equal(page.compact(), false, 'a new or restored result cancels the preceding scroll intent');
  page.wheel(150);
  page.elapse(651);
  page.scroll(650);
  assert.equal(page.compact(), false, 'stale scroll intent cannot compact a later programmatic jump');
}

{
  const page = fixture();
  page.wheel(150);
  page.scroll(150);
  page.headerClasses.add('shelf-view-active');
  page.observe();
  assert.ok(page.compact(), 'a search shelf keeps the same compact search controls');
  page.headerClasses.add('shelf-immersive-active');
  page.observe();
  assert.equal(page.compact(), false, 'switching to the shelf drops the result compact state');
  page.wheel(150);
  page.scroll(680);
  assert.equal(page.compact(), false, 'immersive shelf navigation does not compact');
  page.headerClasses.delete('shelf-immersive-active');
  page.headerClasses.delete('shelf-view-active');
  page.wheel(-150);
  page.scroll(530);
  page.wheel(150);
  page.scroll(680);
  assert.equal(page.compact(), true);
  page.window.innerWidth = 320;
  page.window.emit('resize');
  assert.equal(page.compact(), false, 'a width change invalidates the previous size measurement');
  page.headerClasses.delete('shrink');
  page.wheel(150);
  page.scroll(830);
  assert.equal(page.compact(), false, 'the initial home layout does not compact');
}

console.log('mobile search header scrolling, input, short results and navigation checks ok');
