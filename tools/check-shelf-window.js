const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function eventTarget() {
  const handlers = new Map();
  return {
    addEventListener(name, handler) {
      if (!handlers.has(name)) handlers.set(name, new Set());
      handlers.get(name).add(handler);
    },
    removeEventListener(name, handler) { handlers.get(name)?.delete(handler); },
    fire(name, fields = {}) {
      const event = {
        target: this, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...fields
      };
      handlers.get(name)?.forEach(handler => handler(event));
      return event;
    }
  };
}

let document;
let window;
let bookWidth = 104;
let bookHeight = 198;

class Element {
  constructor(tag) {
    Object.assign(this, eventTarget());
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.attributes = {};
    this.className = '';
    this.scrollLeft = 0;
    this.clientWidth = 390;
    this.classList = {
      contains: name => this.className.split(' ').includes(name),
      add: name => { if (!this.classList.contains(name)) this.className += ' ' + name; },
      remove: (...names) => { this.className = this.className.split(' ').filter(part => !names.includes(part)).join(' '); },
      toggle: (name, on) => { if (on) this.classList.add(name); else this.classList.remove(name); }
    };
    this.value = '';
  }

  get isConnected() { return this === document.body || Boolean(this.parent?.isConnected); }
  setAttribute(name, value) { this.attributes[name] = value; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  removeAttribute(name) { delete this.attributes[name]; }
  appendChild(node) { return this.insertBefore(node, null); }
  append(...nodes) { nodes.forEach(node => this.appendChild(node)); }
  insertBefore(node, next) {
    node.parent = this;
    this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, node);
    return node;
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(node => [
      ...(node.classList.contains(selector.slice(1)) ? [node] : []), ...node.querySelectorAll(selector)
    ]);
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  closest(selector) {
    if (this.classList.contains(selector.slice(1))) return this;
    return this.parent?.closest(selector) || null;
  }
  focus() { document.activeElement = this; }
  blur() { if (document.activeElement === this) document.activeElement = document.body; }
  showModal() {
    this.open = true;
    this.querySelector('.shelf-room-map-modal-close').focus();
  }
  close() { this.open = false; }
  getBoundingClientRect() {
    if (this.classList.contains('shelf-window-probe')) return { width: bookWidth, height: bookHeight };
    const row = this.closest('.shelf-view').querySelectorAll('.bookshelf-strip').indexOf(this);
    const top = 450 + row * (bookHeight + 42) - window.scrollY;
    return { top, bottom: top + bookHeight, height: bookHeight };
  }
}

let fallbackOpener;
document = {
  ...eventTarget(),
  createElement: tag => new Element(tag),
  body: new Element('body'),
  querySelector: () => fallbackOpener,
  querySelectorAll: selector => document.body.querySelectorAll(selector),
  getElementById: () => null
};
document.activeElement = document.body;

const queuedFrames = new Map();
const scriptedTimers = new Map();
let frameId = 0;
let timerId = 0;
window = {
  ...eventTarget(),
  innerHeight: 760,
  scrollY: 0,
  PointerEvent: function () {},
  getComputedStyle: () => ({ columnGap: '8px' }),
  scrollTo({ top }) { this.scrollY = Math.max(0, top); this.fire('scroll'); },
  setTimeout(callback) { scriptedTimers.set(++timerId, callback); return timerId; },
  clearTimeout(id) { scriptedTimers.delete(id); },
  requestAnimationFrame(callback) { queuedFrames.set(++frameId, callback); return frameId; },
  cancelAnimationFrame(id) { queuedFrames.delete(id); }
};
function flushFrames(now = 0) {
  const callbacks = [...queuedFrames.values()];
  queuedFrames.clear();
  callbacks.forEach(callback => callback(now));
}

let restored = false;
let opened;
let covers = 0;
const context = vm.createContext({
  document, window,
  escapeHtml: String,
  pwaPerfStart_() {}, pwaPerfEnd_() {},
  restoreBookshelfScroll_() { restored = true; },
  setupBookImageElement_() { covers += 1; },
  syncRoomMapCurrent_() {}
});
for (const file of ['script.state.js.html', 'script.search.setup.js.html', 'script.shelf.js.html', 'script.modal.js.html']) {
  const source = file === 'script.search.setup.js.html' ? fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    : require('./client-sources').readClientScript(file);
  vm.runInContext(source.replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, ''), context, { filename: file });
}
context.showPopup = (book, index, data, options, lift) => { opened = { book, index, data, lift }; };
context.queueBookDetailPrefetch_ = () => {};
context.resetBookDetailPrefetchObserver_ = () => {};
context.observeBookDetailPrefetch_ = () => {};

const books = Array.from({ length: 24 }, (_, row) => {
  const shelf = '①②③④⑤⑥⑦⑧'[Math.floor(row / 3)] + '-上';
  const location = String(row % 3 + 1);
  return Array.from({ length: row < 12 ? 104 : 103 }, (_, index) => ({
    bookId: `${row}:${index}`, title: `Book ${row}:${index}`, location, shelf
  }));
}).flat();
assert.equal(books.length, 2484);
Object.assign(books[0], { title: '長い書名のシリーズ 12', volume: 12, seriesOrder: 30 });
Object.assign(books[103], { title: '長い書名のシリーズ 下', volume: 0 });
for (const [title, volume, expected, seriesSearchTitle] of [
  ['本 1', 1, '1巻'], ['本 ３３', 33, '33巻'], ['本 012 上', 12, '上巻'],
  ['本（中）', 0, '中巻'], ['本 後編', 0, '後編'], ['本. 下巻', 0, '下巻'], ['本上巻', 0, '上巻'],
  ['1984', 0, ''], ['年鑑 (2025)', 2025, ''], ['86―物語―', 86, ''],
  ['物語 99', 99, '', '物語 99'], ['物語 99 第99巻', 99, '99巻', '物語 99'],
  ['旅の 100 の記録', 100, ''], ['旅の 100 の記録 第2巻', 2, '2巻'],
  ['本 01', 1, '1巻'], ['本 その2 続き', 2, '2巻'], ['本〈３〉 特装版', 3, '3巻'],
  ['物語 3', 0, ''], ['番外編', undefined, ''], ['本 8.5', 8.5, ''], ['屋上', 0, '']
]) {
  assert.equal(context.getShelfBookVolumeLabel_({ title, volume, seriesOrder: 5, seriesSearchTitle }), expected, title);
}
assert.equal(context.getShelfBookVolumeLabel_({ title: '旅の 100 の記録', volume: 100, seriesCount: 1 }), '');
assert.equal(context.getShelfBookVolumeLabel_({ title: '長編 第12巻', volume: 12, seriesCount: 1 }), '12巻');

vm.runInContext('bookshelfPendingRestoreScroll = true', context);
const result = document.body.appendChild(new Element('div'));
const shelf = context.renderShelfView_(books, result);
const strips = shelf.querySelectorAll('.bookshelf-strip');
const renderedBooks = () => shelf.querySelectorAll('.shelf-book').filter(node => !node.classList.contains('shelf-window-probe'));
assert.equal(strips.length, 24);
assert(restored, 'vertical scroll can be restored as soon as row dimensions exist');
assert(strips.every(strip => Number.parseFloat(strip.children[0].style.height) === bookHeight));
assert.equal(Number.parseFloat(strips[0].children[0].style.width), 104 * 112 - 8);
flushFrames();
assert(renderedBooks().length > 0 && renderedBooks().length < 40);
assert.equal(covers, renderedBooks().length, 'only mounted books start creating image plans');
assert.equal(strips[23].querySelectorAll('.shelf-book').length, 0);

const first = strips[0].querySelectorAll('.shelf-book').find(book => book.dataset.shelfBookIndex === '0');
const label = first.querySelector('.shelf-book-cover-wrap').querySelector('.shelf-book-volume');
assert.equal(label.textContent, '12巻');
assert.equal(label.attributes['aria-hidden'], 'true');
assert.match(first.attributes['aria-label'], /12巻/);
assert.equal(renderedBooks()[1].querySelector('.shelf-book-volume'), null);
// On touch screens a cached book can open over the tap coordinate before
// the browser dispatches a second (compatibility) click on the author.
const timers = [];
const originalSetTimeout = window.setTimeout;
window.setTimeout = callback => timers.push(callback);
const finger = { pointerType: 'touch', clientX: 85, clientY: 422 };
first.fire('pointerdown', finger);
assert(first.fire('pointerup', finger).defaultPrevented);
assert.equal(opened.index, 0);
assert(first.fire('touchend', { cancelable: true }).defaultPrevented);
opened = null;
first.fire('pointerdown', finger);
first.fire('pointerup', { ...finger, clientX: 110 });
assert(!first.fire('touchend', { cancelable: true }).defaultPrevented);
first.fire('pointerdown', finger);
first.fire('pointercancel');
first.fire('pointerup', finger);
assert(!first.fire('touchend', { cancelable: true }).defaultPrevented);
assert.equal(opened, null, 'a drag or cancellation must not open a book');
timers.forEach(callback => callback());
window.setTimeout = originalSetTimeout;
first.onkeydown({ key: 'Enter', preventDefault() {}, stopPropagation() {} });
assert.equal(opened.book, books[0]);
assert.equal(opened.lift.liftSource, first);
first.focus();
assert(shelf.fire('keydown', { key: 'End', target: first }).defaultPrevented);
flushFrames();
assert.equal(document.activeElement.dataset.shelfBookIndex, '103');
assert.equal(document.activeElement.querySelector('.shelf-book-volume').textContent, '下巻');
assert(!first.isConnected, 'books outside the horizontal window are removed');
document.activeElement.onclick();
assert.equal(opened.book.bookId, '0:103');
assert.equal(opened.index, 103);
assert.equal(opened.data.length, 2484);
assert.equal(opened.data[opened.index + 1].bookId, '1:0', 'swipe continues into the next row');
const scrollBeforeReturn = window.scrollY;
const stripBeforeReturn = strips[0].scrollLeft;
assert(context.revealShelfBookForReturn_(opened.book, opened.data, button => {
  assert.equal(button, document.activeElement, 'visible return reuses its mounted book');
}));
assert.equal(window.scrollY, scrollBeforeReturn, 'visible return does not scroll vertically');
assert.equal(strips[0].scrollLeft, stripBeforeReturn, 'visible return does not scroll horizontally');
assert(!context.revealShelfBookForReturn_(opened.book, opened.data.slice(), () => assert.fail('obsolete shelf array')));
flushFrames();

window.scrollY = 5600;
window.fire('scroll');
flushFrames();
assert(renderedBooks().length > 0 && renderedBooks().length < 50);
assert(document.activeElement.isConnected, 'focused book survives eviction until focus moves');
strips[22].focus();
shelf.fire('focusin');
flushFrames();
assert.equal(strips[0].querySelectorAll('.shelf-book').filter(node => node.dataset.shelfBookIndex).length, 0);
assert(strips[22].querySelectorAll('.shelf-book').length, 'distant shelf appears on a direct jump');

bookWidth = 88;
bookHeight = 180;
window.fire('resize');
flushFrames();
assert(strips.every(strip => Number.parseFloat(strip.children[0].style.height) === bookHeight));
assert.equal(Number.parseFloat(strips[0].children[0].style.width), 104 * 96 - 8);

for (const shelf of ['①-上', '８－下', 'PC横']) assert(context.canShowBookLocationShelfMap_({ shelf }));
for (const shelf of ['', '⑨-下', '茨城', '別室']) assert(!context.canShowBookLocationShelfMap_({ shelf }));
const opener = document.body.appendChild(new Element('button'));
assert(context.openBookLocationShelfMap_({ shelf: '②-下', location: '3' }, opener));
assert(context.isBookLocationShelfMapOpen_());
const dialog = document.body.querySelector('.shelf-room-map-book-location');
assert.equal(dialog.querySelector('.shelf-room-map-modal-meta').textContent, '②-下・3段');
assert.match(dialog.querySelector('.room-map-location-marker').innerHTML, />2</);
assert.equal(document.activeElement, dialog.querySelector('.shelf-room-map-modal-close'));
dialog.fire('cancel');
assert.equal(document.activeElement, opener);
assert(!context.isBookLocationShelfMapOpen_());

assert(context.openBookLocationShelfMap_({ shelf: 'PC横' }, opener));
fallbackOpener = document.body.appendChild(new Element('button'));
opener.remove();
context.closeBookLocationShelfMap_();
assert.equal(document.activeElement, fallbackOpener, 'opening control is restored after a detail re-render');

window.fire('scroll');
context.resetResultRenderQueue_();
assert.equal(queuedFrames.size, 0);
window.fire('scroll');
assert.equal(queuedFrames.size, 0, 'replacing the view removes its scroll listener');
console.log('shelf window checks ok: 2484-book navigation, bounded rows/covers, resize, focus, and detail map');

module.exports = { context, document, window, result, shelf, books, flushFrames };
