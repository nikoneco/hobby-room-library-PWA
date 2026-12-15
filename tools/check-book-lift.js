const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function readSource(file) {
  return fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/^<script>\r?\n|\r?\n<\/script>\s*$/g, '');
}

const masked = 'data:image/png;base64,masked';
const generated = 'data:image/svg+xml,test';
const first = { id: 'first', url: 'https://example.test/first.jpg' };
const next = { id: 'next', url: 'https://example.test/next.jpg' };
const animations = [];
const events = new Map();
const timers = new Map();
let timerId = 0;
let reduced = false;
let popupOpen = false;
let activeElement;
let resizeTarget;

function box(tagName, x = 30, y = 35, width = 60, height = 95) {
  const classes = new Set();
  return {
    tagName, x, y, width, height, isConnected: true, attributes: {}, style: {}, children: [],
    classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key) },
    append(child) { this.children.push(child); child.parent = this; },
    appendChild(child) { this.append(child); },
    remove() { this.isConnected = false; this.parent.children = this.parent.children.filter(child => child !== this); },
    setAttribute(key, value) { this.attributes[key] = value; },
    getAttribute(key) { return this.attributes[key] ?? this[key]; },
    focus() { activeElement = this; },
    closest(selector) { return selector === 'button' && this.tagName === 'BUTTON' ? this : null; },
    querySelector(selector) { return selector === 'img' ? this.children[0] : null; },
    getBoundingClientRect() {
      return { left: this.x, top: this.y, width: this.width, height: this.height, right: this.x + this.width, bottom: this.y + this.height };
    },
    animate(frames, options) {
      let finish;
      const animation = { frames, options, currentTime: 0, cancel() { this.canceled = true; },
        finished: new Promise(resolve => { finish = resolve; }) };
      animation.finish = finish;
      animations.push(animation);
      return animation;
    }
  };
}

function image(book, x, y, width, height) {
  const node = box('IMG', x, y, width, height);
  return Object.assign(node, { currentSrc: book.url, src: book.url, complete: true, naturalWidth: 200, naturalHeight: 300 });
}

const body = box('BODY');
const context = vm.createContext({
  NO_IMAGE_URL: masked,
  document: { body, addEventListener() {}, createElement: name => box(name.toUpperCase()) },
  window: { innerHeight: 800, innerWidth: 1200, addEventListener() {},
    matchMedia: () => ({ addEventListener: (name, callback) => events.set(name, callback) }),
    setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
    clearTimeout: id => timers.delete(id) },
  ResizeObserver: class {
    constructor(callback) { this.callback = callback; }
    observe() { resizeTarget = this; }
    disconnect() { if (resizeTarget === this) resizeTarget = null; }
  },
  similarBookIdentity_: book => book?.id || '',
  prepareBookImageHandoff_: img => {
    assert(img.classList.contains('book-lift-cover-hidden'), 'prepare the resting image before removing the snapshot');
    img.prepared = true;
  },
  isBookPopupOpen_: () => popupOpen,
  shouldReducePopupCardMotion_: () => reduced,
  popupCardFlip_: null,
  getBookImageLoadPlan_: book => ({ candidates: book.mask ? [{ url: masked }]
    : [{ url: book.url }, { url: generated, generated: true }] })
});
vm.runInContext(readSource('script.modal.lift.js.html'), context);
const state = name => vm.runInContext(name, context);
const overlay = box('DIV');
const panel = box('DIV');
const destination = image(first, 510, 40, 270, 430);
const source = image(first);
const popupData = [first, next];

async function checkMotion() {
  popupOpen = true;
  const cover = context.beginBookLift_(source, first, popupData);
  assert.equal(cover.url, first.url);
  assert.deepEqual([cover.from.width, cover.from.height], [60, 90], 'the painted cover keeps its aspect ratio');
  context.openBookLift_(cover, overlay, panel, destination);
  const flight = body.children[0];
  let motion = state('bookLiftMotion_');
  assert.equal(flight.children[0].src, first.url);
  assert.equal(flight.attributes['aria-hidden'], 'true');
  assert.equal(motion.travel.options.duration, 300);
  assert(source.classList.contains('book-lift-cover-hidden'));
  assert(destination.classList.contains('book-lift-cover-hidden'));
  const priorTravel = motion.travel;
  priorTravel.currentTime = 120;
  destination.width = 220;
  resizeTarget.callback();
  assert(priorTravel.canceled);
  assert.equal(motion.travel.options.duration, 180);
  assert.equal(motion.effects.length, 1, 'only the panel animates in parallel with travel');
  motion.travel.finish();
  await Promise.resolve();
  assert(!destination.classList.contains('book-lift-cover-hidden'));
  assert.equal(body.children.length, 1, 'the snapshot stays up until the destination can paint');
  assert(destination.prepared);
  const fade = motion.effects.at(-1);
  assert(fade.options.delay > 0);
  assert.equal(fade.frames.at(-1).opacity, 0);
  fade.finish();
  await Promise.resolve();
  assert.equal(body.children.length, 0);
  assert.equal(resizeTarget, null);
  assert(!source.classList.contains('book-lift-cover-hidden'));
  assert(!destination.classList.contains('book-lift-cover-hidden'));

  source.closest = selector => selector === '.list-view' ? box('DIV') : null;
  source.complete = false;
  const listCover = context.beginBookLift_(source, first, popupData);
  assert.equal(listCover.url, generated, 'pending covers share the standard generated image');
  context.openBookLift_(listCover, overlay, panel, destination);
  motion = state('bookLiftMotion_');
  assert.equal(motion.travel.options.duration, 250);
  context.syncBookLiftRender_({ ...first, mask: true });
  assert.equal(body.children.length, 0, 'a refreshed sensitivity flag immediately discards the open snapshot');
  assert.equal(context.captureBookLiftCover_(image(first), { ...first, mask: true }).url, masked);

  const origin = state('bookLiftOrigin_');
  const button = box('BUTTON');
  button.append(image(next));
  const grid = context.captureSeriesBookLift_(button, next);
  assert.equal(grid.url, next.url);
  assert.equal(grid.view, 'card');
  assert.equal(context.captureSeriesBookLift_(button, { ...next, mask: true }).url, masked);
  const label = box('SPAN', 76, 182, 84, 30);
  button.querySelector = selector => selector === '.series-volume-label' ? label : null;
  const row = context.captureSeriesBookLift_(button, next);
  assert.equal(row.url, generated);
  assert.equal(row.view, 'list');
  assert.equal(row.from.y, label.y);
  assert.equal(state('bookLiftOrigin_'), origin, 'the parent book still returns to the original shelf or result');
  button.isConnected = label.isConnected = false;
  context.openBookLift_(row, overlay, panel, destination);
  assert.equal(state('bookLiftMotion_').travel.options.duration, 250);
  context.cancelBookLift_();
  assert.equal(context.captureSeriesBookLift_(button, next), null);
  assert(!destination.classList.contains('book-lift-cover-hidden'));

  context.openBookLift_(listCover, overlay, panel, destination);
  reduced = true;
  events.get('change')();
  assert.equal(body.children.length, 0);
  assert.equal(context.captureBookLiftCover_(source, first), null);
  reduced = false;
}

async function checkReturn() {
  popupOpen = false;
  const start = image(next, 510, 50, 270, 410);
  const cover = context.captureBookLiftCover_(start, next);
  const previousButton = box('BUTTON');
  const currentButton = box('BUTTON');
  currentButton.append(image(next));
  const origin = { view: 'shelf', source: previousButton, data: popupData, identity: first.id };
  let reveal;
  context.revealShelfBookForReturn_ = (book, data, callback) => {
    assert.equal(book, next, 'closing targets the last book, even in a new set of detail results');
    assert.equal(data, popupData);
    reveal = callback;
    return true;
  };

  context.returnBookLift_(origin, next, cover, previousButton);
  reveal(currentButton);
  assert.equal(activeElement, currentButton);
  assert(currentButton.children[0].classList.contains('book-lift-cover-hidden'));
  const returning = state('bookLiftMotion_');
  returning.travel.finish();
  await Promise.resolve();
  assert(!currentButton.children[0].classList.contains('book-lift-cover-hidden'));
  returning.effects.at(-1).finish();
  await Promise.resolve();
  assert.equal(body.children.length, 0);

  activeElement = overlay;
  context.returnBookLift_(origin, next, cover, previousButton);
  context.cancelBookLift_();
  reveal(currentButton);
  assert.equal(activeElement, overlay, 'a canceled virtual row callback cannot steal focus');
  assert.equal(body.children.length, 0);

  context.returnBookLift_(origin, next, cover, previousButton);
  reveal(null);
  assert.equal(activeElement, previousButton);
  assert.equal(state('bookLiftMotion_').travel.frames[1].opacity, 0, 'a missing return fades at the last position');
  context.cancelBookLift_();

  context.returnBookLift_(origin, next, null, previousButton);
  reveal(currentButton);
  assert.equal(activeElement, currentButton, 'reduced motion still focuses the last book');
  assert.equal(body.children.length, 0);
}

function checkResultReturn() {
  const frames = [];
  Object.assign(context, {
    resultRenderRunId: 0, resultRenderObserver: null, pwaPerfStart_: () => null, pwaPerfEnd_() {},
    RESULT_RENDER_INITIAL_BOOK_LIMIT: 2, RESULT_RENDER_CARD_CHUNK_SIZE: 2, RESULT_RENDER_LIST_CHUNK_SIZE: 3
  });
  context.window.requestAnimationFrame = callback => frames.push(callback);
  context.window.IntersectionObserver = class { observe() {} disconnect() {} };
  vm.runInContext(readSource('script.shelf.results.js.html'), context);
  const books = Array.from({ length: 8 }, (_, index) => ({ id: String(index) }));
  const result = box('DIV');
  const rendered = [];
  const container = box('DIV');
  container.querySelector = selector => rendered[Number(selector.match(/"(\d+)"/)[1])];
  const revealIndex = context.scheduleIncrementalResultRender_(result, books, 'card', (start, end) => {
    for (let index = start; index < end; index++) rendered[index] = box('BUTTON');
  });
  const revealBook = context.createResultBookReturn_(container, books, books, null, revealIndex);
  assert.equal(rendered.length, 2);
  let chosen = null;
  assert.equal(revealBook(books[4], books, item => { chosen = item; }, () => true), true);
  while (frames.length) frames.shift()();
  assert.equal(rendered.length, 5, 'materialize only through the requested return card');
  assert.equal(chosen, rendered[4]);
  assert.equal(revealBook(books[7], books, () => assert.fail('stale return ran'), () => false), true);
  while (frames.length) frames.shift()();
  assert.equal(rendered.length, 5, 'a newer action cancels background materialization');
  assert.equal(revealBook(first, books, () => assert.fail('unrelated result chosen'), () => true), false);
}

checkMotion().then(checkReturn).then(checkResultReturn).then(() => console.log('Book lift cover policy, motion and return checks passed.'))
  .catch(error => { console.error(error); process.exitCode = 1; });
