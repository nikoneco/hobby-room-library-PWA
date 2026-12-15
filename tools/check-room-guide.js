const assert = require('node:assert/strict');
const { context, document, window, flushFrames } = require('./check-shelf-window');

const shelves = context.getRoomMapShelfConfigs_();
assert.equal(shelves.length, 9);
const furniture = [
  ...shelves.map(({ x, y, w, h }) => [x, y, x + w, y + h]),
  [583, 884, 872, 1017], [870, 875, 1419, 1017], [1150, 562, 1419, 875],
  [964, 631, 1122, 787], [1151, 352, 1418, 450]
];
for (const config of shelves) {
  const points = context.getRoomMapWaypoints_(config.librarian);
  assert.deepEqual([...points[0]], [161, 915]);
  assert.deepEqual(points.at(-1), config.librarian);
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const distance = Math.hypot(x1 - x0, y1 - y0);
    assert(distance > 0);
    for (let step = 0; step <= Math.ceil(distance); step++) {
      const t = step / Math.ceil(distance);
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      // Opaque body of the guide, excluding the transparent cell padding.
      for (const [left, top, right, bottom] of furniture) {
        assert(x + 46 <= left || x - 46 >= right || y + 75 <= top || y - 75 >= bottom,
          `path to ${config.key} intersects furniture at ${x}, ${y}`);
      }
    }
  }
}

const caption = (shelf, location) => {
  const position = context.parseBookshelfPosition_({ shelf, location });
  return context.describeRoomMapPosition_(context.getBookLocationShelfMapConfig_(position), position);
};
assert.equal(caption('⑦-下', '3'), '⑦の下側ユニット、上から3段目');
assert.equal(caption('７－上', '２'), '⑦の上側ユニット、上から2段目');
assert.equal(caption('①-上', '-'), '①の上側ユニット');
assert.equal(caption('PC横', ''), 'PC横');
assert.equal(caption('PC横', '手前'), 'PC横、手前');
assert.equal(context.getRoomMapGroupIndex_([{ key: 'normal:７' }], shelves[6]), 0);
const sameShelf = context.groupBooksByShelf_(['⑦-下', '7-上', '７ー下'].map((shelf, i) =>
  ({ shelf, location: '3', title: 'Test ' + i, bookId: 'item-' + i })));
assert.equal(sameShelf.length, 1);
assert.equal(sameShelf[0].key, 'normal:⑦');
assert.equal(context.getShelfRoomMapStats_(sameShelf).mappedBooks, 3);
assert.deepEqual([...sameShelf[0].sections.map(section => section.label)], ['⑦-上', '⑦-下']);

const createElement = document.createElement;
const images = [];
document.createElement = tag => {
  const node = createElement(tag);
  if (tag === 'img') images.push(node);
  return node;
};
document.body.classList.add('pwa-shell');
context.performance = { now: () => 100 };
const opener = document.body.appendChild(createElement('button'));
const book = { shelf: '⑦-下', location: '3', bookId: 'stable-7' };
function open() {
  assert(context.openBookLocationShelfMap_(book, opener));
  const dialog = document.body.querySelector('.shelf-room-map-book-location');
  assert.equal(dialog.querySelector('.room-map-location-marker').tag, 'button');
  return dialog;
}
let dialog = open();
assert.equal(images.length, 0, 'no guide request with presence off');
assert(dialog.querySelector('.guide-arrived'));
context.closeBookLocationShelfMap_();

document.body.classList.add('pwa-librarian-presence');
document.body.classList.add('pwa-quiet-motion');
dialog = open();
assert(dialog.querySelector('.room-map-librarian'));
assert.equal(images.length, 1, 'no atlas requested with reduced motion');
assert(!dialog.querySelector('.room-map-walk'));
context.closeBookLocationShelfMap_();
document.body.classList.remove('pwa-quiet-motion');

dialog = open();
const loading = images.at(-1);
context.closeBookLocationShelfMap_();
assert.equal(loading.onload, null);
assert.equal(loading.onerror, null);
assert(!dialog.isConnected);
dialog = open();
images.at(-1).onerror();
assert(dialog.querySelector('.guide-arrived'));
assert(dialog.querySelector('.room-map-librarian'));
context.closeBookLocationShelfMap_();

dialog = open();
images.at(-1).onload();
const walker = dialog.querySelector('.room-map-walk');
assert(walker);
const start = walker.style.transform;
flushFrames(320);
assert.notEqual(walker.style.transform, start);
flushFrames(2600);
assert(!walker.isConnected);
assert(dialog.querySelector('.guide-arrived'));
assert.match(dialog.querySelector('.room-map-guide-caption').textContent, /⑦の下側ユニット、上から3段目/);
const transitions = [];
context.closeBookPopupForNavigation_ = () => {
  assert(!context.isBookLocationShelfMapOpen_());
  transitions.push('unlock');
};
context.getCurrentViewMode_ = () => 'card';
context.showAllBookshelf = id => transitions.push(id);
dialog.querySelector('.room-map-location-marker').onclick();
assert.deepEqual(transitions, ['unlock', book.bookId]);
assert(!dialog.isConnected);

dialog = open();
images.at(-1).onload();
context.getCurrentViewMode_ = () => 'shelf';
context.locateShelfBook_ = id => { transitions.push('reuse-' + id); return true; };
dialog.querySelector('.room-map-move').onclick();
flushFrames(2600);
assert.deepEqual(transitions.slice(-2), ['unlock', 'reuse-' + book.bookId]);
assert(!dialog.querySelector('.room-map-walk'));
assert(!dialog.querySelector('.room-map-librarian'));
console.log('room guide checks ok: all routes, level direction, motion, cleanup, fallback and ID navigation');
