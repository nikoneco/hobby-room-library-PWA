const assert = require('node:assert/strict');
const { context, document, window, flushFrames } = require('./check-shelf-window');

const shelves = context.getRoomMapShelfConfigs_();
assert.equal(shelves.length, 9);
const entrance = [161, 915];
const furniture = [
  ...shelves.map(({ x, y, w, h }) => [x, y, x + w, y + h]),
  [583, 884, 872, 1017], [870, 875, 1419, 1017], [1150, 562, 1419, 875],
  [964, 631, 1122, 787], [1151, 352, 1418, 450]
];
function checkRoute(points, from, to, label) {
  assert.deepEqual([...points[0]], [...from], `${label} starts at the guide`);
  assert.deepEqual([...points.at(-1)], [...to], `${label} ends at the selected shelf`);
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    const distance = Math.hypot(x1 - x0, y1 - y0);
    assert(distance > 0, `${label} has a zero-length segment`);
    length += distance;
    for (let step = 0; step <= Math.ceil(distance); step++) {
      const t = step / Math.ceil(distance);
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      // Opaque body of the guide, excluding the transparent cell padding.
      for (const [left, top, right, bottom] of furniture) {
        assert(x + 46 <= left || x - 46 >= right || y + 75 <= top || y - 75 >= bottom,
          `${label} intersects furniture at ${x}, ${y}`);
      }
    }
  }
  return length;
}

const retargetPoints = new Map();
function sampleRoute(points) {
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1];
    const [x1, y1] = points[i];
    // Include the turns and intermediate positions within each aisle.
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const point = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
      retargetPoints.set(point.join(','), point);
    }
  }
}

for (const to of shelves) {
  const points = context.getRoomMapWaypoints_(to.librarian);
  checkRoute(points, entrance, to.librarian, `entrance to ${to.key}`);
  sampleRoute(points);
  for (const from of shelves) {
    const label = `${from.key} to ${to.key}`;
    const route = context.getRoomMapWaypoints_(to.librarian, from.librarian);
    checkRoute(route, from.librarian, to.librarian, label);
    assert(route.every(([, y]) => y < entrance[1]), `${label} stays inside the room`);
    if (from === to) assert.equal(route.length, 1, `${label} needs no movement`);
    sampleRoute(route);
  }
}

for (const current of retargetPoints.values()) {
  for (const to of shelves) {
    const route = context.getRoomMapWaypoints_(to.librarian, current);
    const label = `retarget from ${current} to ${to.key}`;
    checkRoute(route, current, to.librarian, label);
    assert(route.slice(1).every(([, y]) => y < entrance[1]), `${label} stays inside the room`);
  }
}

for (const [fromKey, toKey] of [['7', '8'], ['5', '6'], ['2', '3'], ['PC横', '3']]) {
  const from = shelves.find(({ key }) => key === fromKey).librarian;
  const to = shelves.find(({ key }) => key === toKey).librarian;
  for (const [start, end] of [[from, to], [to, from]]) {
    const label = `nearby shelves ${fromKey} and ${toKey}`;
    const route = context.getRoomMapWaypoints_(end, start);
    const length = checkRoute(route, start, end, label);
    assert(length <= Math.abs(from[0] - to[0]) + Math.abs(from[1] - to[1]), `${label} needs no detour`);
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

function checkMapRetargeting() {
  function append(parent, tag, className) {
    const node = document.createElement(tag);
    node.className = className;
    return parent.appendChild(node);
  }

  // The VM DOM does not parse innerHTML. Provide the main map's guide and controls.
  const overlay = append(document.body, 'div', 'shelf-room-map-overlay');
  overlay.hidden = true;
  const content = append(overlay, 'div', 'shelf-room-map-content');
  const viewport = append(content, 'div', 'shelf-room-map-viewport');
  append(viewport, 'div', 'shelf-room-map-canvas');
  append(content, 'p', 'room-map-destination');
  append(content, 'button', 'room-map-move');

  const querySelector = document.querySelector;
  const { setTimeout, clearTimeout } = window;
  const originalNow = context.performance.now;
  const timers = new Map();
  let timerId = 0;
  let now = 3000;
  document.querySelector = selector => selector === '.shelf-room-map-overlay:not(.shelf-room-map-book-location)'
    ? overlay : querySelector(selector);
  window.setTimeout = (callback, delay) => {
    timers.set(++timerId, { callback, deadline: now + delay });
    return timerId;
  };
  window.clearTimeout = id => timers.delete(id);
  context.performance.now = () => now;
  function advance(ms) {
    now += ms;
    for (const [id, { callback, deadline }] of timers) {
      if (deadline > now) continue;
      timers.delete(id);
      callback();
    }
    flushFrames(now);
  }
  const configFor = key => shelves.find(shelf => shelf.key === key);
  function select(key) {
    const { label, librarian } = configFor(key);
    context.setRoomMapDestination_(content, `shelf-${key}`, label, librarian);
  }
  const walking = () => content.querySelector('.room-map-walk');
  const portrait = () => content.querySelector('.room-map-librarian');
  const atlases = () => images.filter(image => image.src?.endsWith('/room-map-walk.webp'));
  function walkPosition() {
    const match = walking()?.style.transform?.match(/^translate3d\(([^%]+)%, ([^%]+)%, 0\)$/);
    assert(match, 'the guide has a walking position');
    return [Number(match[1]) * 1464 / 100, Number(match[2]) * 1075 / 100];
  }
  function assertPosition(actual, expected, label) {
    assert(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) < 0.001, label);
  }
  function assertArrival(key) {
    assert(!walking());
    const arrived = portrait();
    assert(arrived && content.querySelector('.guide-arrived'), `the guide arrived at shelf ${key}`);
    const position = [parseFloat(arrived.style.left) * 1464 / 100, parseFloat(arrived.style.top) * 1075 / 100];
    assertPosition(position, configFor(key).librarian, `the portrait is at shelf ${key}`);
  }

  try {
    context.openShelfRoomMapOverlay_(opener);
    const atlasCount = atlases().length;
    select('7');
    const pendingAtlas = atlases().at(-1);
    const failedPortrait = images.at(-2);
    assert(failedPortrait.src.endsWith('/room-map-librarian.webp'));
    failedPortrait.onerror();
    select('8');
    assert.equal(atlases().length, atlasCount + 1, 'retargeting while loading reuses the pending atlas');
    assert(!walking());
    pendingAtlas.onload();
    assertPosition(walkPosition(), entrance, 'the first walk starts at the entrance');
    advance(2300);
    assertArrival('8');
    assert.notEqual(portrait(), failedPortrait, 'a new selection retries a failed portrait');

    select('7');
    assertPosition(walkPosition(), configFor('8').librarian, 'after arriving, a new walk starts at the previous shelf');
    advance(120);
    const enRoute = walkPosition();
    assert(enRoute[0] > configFor('8').librarian[0] && enRoute[0] < configFor('7').librarian[0]);
    select('3');
    assertPosition(walkPosition(), enRoute, 'the first interruption keeps the visible position');
    select('PC横');
    assertPosition(walkPosition(), enRoute, 'a second immediate interruption keeps the visible position');
    assert.equal(content.querySelectorAll('.room-map-walk').length, 1);
    advance(2300);
    assertArrival('PC横');

    select('3');
    const beforeClose = walking();
    assert(beforeClose);
    context.closeShelfRoomMapOverlay_();
    assert(overlay.hidden);
    assert(!beforeClose.isConnected);
    advance(2300);
    assert(!walking() && !portrait() && !content.querySelector('.guide-arrived'));

    context.openShelfRoomMapOverlay_(opener);
    select('4');
    const closingAtlas = atlases().at(-1);
    assert.equal(typeof closingAtlas.onload, 'function');
    context.closeShelfRoomMapOverlay_();
    assert.equal(closingAtlas.onload, null);
    assert.equal(closingAtlas.onerror, null);
    advance(2300);
    assert(!walking() && !portrait() && !content.querySelector('.guide-arrived'));

    context.openShelfRoomMapOverlay_(opener);
    select('6');
    atlases().at(-1).onload();
    assertPosition(walkPosition(), entrance, 'reopening the map starts a new visit');
    advance(2300);
    assertArrival('6');

    context.closeShelfRoomMapOverlay_();
    context.openShelfRoomMapOverlay_(opener);
    select('5');
    const slowAtlas = atlases().at(-1);
    select('4');
    advance(1000);
    assert.equal(slowAtlas.onload, null, 'the timed-out atlas can no longer start a walk');
    assertArrival('4');
    select('7');
    images.findLast(image => image.src?.endsWith('/room-map-librarian.webp')).onerror();
    advance(2300);
    assert(!portrait() && content.querySelector('.guide-arrived'), 'missing portrait does not break arrival');
  } finally {
    context.closeShelfRoomMapOverlay_();
    document.querySelector = querySelector;
    window.setTimeout = setTimeout;
    window.clearTimeout = clearTimeout;
    context.performance.now = originalNow;
    overlay.remove();
  }
}

checkMapRetargeting();
function checkLevelDirectory() {
  const {roomLevelBooks, roomLevelRects} = require('./room-guide/levels');
  const map = require('./room-guide/map.json');
  const D = require('./room-guide/directions');
  let total = 0;
  for (const [key,shelf] of Object.entries(map.shelves)) {
    const pc = key === 'PC横';
    const target = D.locate(map,{type:pc ? 'pcside' : 'normal', groupSort:key});
    const books = shelf.levels.flatMap(({key:row}) => {
      const number = pc ? row : row.slice(1);
      const name = pc ? key : key + '-' + row[0];
      const full = String.fromCharCode(0xff10 + Number(number));
      return [full,number+'段目',number].map(location => ({shelf:name,location,title:row}));
    });
    books.push(...['手前2','', '99', '0'].map(location => ({shelf:books[0].shelf,location})));
    const [group] = context.groupBooksByShelf_(books);
    const rows = roomLevelBooks(map,target,group,D.locate);
    const other = rows.pop();
    assert.equal(other.key,'other');
    assert.equal(other.books.length,4);
    assert.equal(other.scene.level,null);
    assert.equal(rows.length,shelf.levels.length);
    rows.forEach((row,index) => {
      assert.equal(row.scene.level,shelf.levels[index]);
      assert.deepEqual(row.books,books.slice(3*index,3*index+3));
      row.books.forEach(book => assert.equal(D.locate(map,context.parseBookshelfPosition_(book)).level.key,row.key));
    });
    const empty = roomLevelBooks(map,target,{sections:[]},D.locate);
    assert(empty.every(row => !row.books.length));
    for (const width of [274,329,344,384,642]) {
      const height = Math.round(width/1.16);
      const camera = D.view(target,'shelf',width/height);
      const rects = roomLevelRects(target,D.projection(camera,width/height),width,height);
      rects.forEach((rect,i) => {
        const {left,right,top,bottom,center,label,tagHeight} = rect;
        assert(left>0 && right>left && right<width && top<center && center<bottom);
        assert(label-tagHeight/2>0 && label+tagHeight/2<height && tagHeight>=24);
        if (i) assert(rects[i-1].label+rects[i-1].tagHeight/2 <= label-tagHeight/2, key+' label overlap');
      });
    }
    total += rows.length;
  }
  assert.equal(total,57);
}
checkLevelDirectory();
// A room row owns its own array. The shared lift must use the actual
// clicked cover, even if the detail loader has since replaced the record.
{
  const map = require('./room-guide/map.json');
  const D = require('./room-guide/directions');
  const target = D.locate(map,{type:'normal',groupSort:4});
  const books = ['A','B','C'].map(title => ({title,shelf:'④-上',location:'2'}));
  const [group] = context.groupBooksByShelf_(books);
  const host = createElement('div'), frame = createElement('div'), directory = createElement('div');
  directory.className = 'room-map-directory';
  host.append(frame,directory);
  frame.parentElement = host;
  let opened;
  const source = require('node:fs').readFileSync(require.resolve('./room-guide/levels'),'utf8');
  const levels = require('node:vm').runInNewContext(source+'\nroomLevels',{
    document, LibraryDirections:D, getShelfBookVolumeLabel_:context.getShelfBookVolumeLabel_,
    setupBookImageElement_(){}, showPopup(...args) { opened=args; }
  })(host,frame,map,()=>{});
  levels.layout(target,group,D.projection(D.view(target,'shelf',1),1),344,344);
  frame.querySelectorAll('.room-level-target').find(el=>el.dataset.level==='上2').onclick();
  const buttons = directory.querySelectorAll('.room-level-book');
  buttons[1].onclick();
  assert.equal(opened[0],books[1]);
  assert.equal(opened[1],1);
  assert.deepEqual([...opened[2]],books);
  assert.equal(opened[4].liftSource,buttons[1]);
  assert(opened[4].liftSource.querySelector('.room-level-image'));
  const updated = {...books[2],detailLoaded:true};
  opened[2][2]=updated;
  buttons[2].onclick();
  assert.equal(opened[0],updated);
  assert.equal(opened[4].liftSource,buttons[2]);
}
require('./room-guide/check-motion');
require('./room-guide/check-pace');
require('./room-guide/check-room-view');
require('./room-guide/check-pointing');
require('./room-guide/check-gaze');
console.log('room guide checks ok: shelf-to-shelf routes, retargeting, motion, cleanup, fallback and ID navigation');
