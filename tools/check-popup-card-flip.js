const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');

const source = fs.readFileSync(path.join(__dirname, '..', 'script.modal.js.html'), 'utf8');
const start = source.indexOf('let popupCardFlip_ = null;');
const end = source.indexOf('function updatePopupCardBack_(', start);
assert(start >= 0 && end > start, 'card lifecycle source is available');

function fixture() {
  const ids = new Map();
  const animations = [];
  let mediaChange;
  let reduced = false;
  const document = { activeElement: null, body: null, getElementById: id => ids.get(id) };
  function classes() {
    const values = new Set();
    return { contains: key => values.has(key), toggle(key, on) { on ? values.add(key) : values.delete(key); },
      add: key => values.add(key), remove: (...keys) => keys.forEach(key => values.delete(key)) };
  }
  function element(id, face) {
    let scroll = 0;
    const attributes = new Map();
    const node = { hidden: false, inert: false, classList: classes(), style: {}, childNodes: [], selectors: new Map(),
      setAttribute: (key, value) => attributes.set(key, value), getAttribute: key => attributes.get(key),
      contains: other => other === node || other?.face === node,
      querySelector: key => node.selectors.get(key),
      replaceWith() { node.removed = true; },
      focus() { if (!face || (!face.hidden && !face.inert)) document.activeElement = node; }, face };
    Object.defineProperty(node, 'scrollTop', {
      get: () => face?.hidden ? 0 : scroll,
      set: value => { if (!face?.hidden) scroll = value; }
    });
    if (id) ids.set(id, node);
    return node;
  }
  const panel = element('image-popup-content');
  const front = element();
  const back = element();
  back.hidden = back.inert = true;
  const info = element('image-popup-info', front);
  const body = element('popup-card-front-body', front);
  const summary = element(null, back);
  const frontButton = element(null, front);
  const backButton = element(null, back);
  front.selectors.set('[data-popup-card-back]', frontButton);
  front.selectors.set('.popup-card-front-body', body);
  back.selectors.set('[data-popup-card-front]', backButton);
  back.selectors.set('.popup-card-summary', summary);
  const turn = element();
  turn.contains = node => node?.face === front || node?.face === back;
  turn.animate = (frames, timing) => {
    const from = Number(frames[0].transform.match(/\(([-.\d]+)/)[1]);
    const to = Number(frames[1].transform.match(/\(([-.\d]+)/)[1]);
    let resolve, reject;
    const animation = { from, to, timing, currentTime: 0, playState: 'running',
      finished: new Promise((yes, no) => { resolve = yes; reject = no; }),
      finish() { animation.currentTime = timing.duration; animation.playState = 'finished'; resolve(); },
      cancel() { animation.playState = 'idle'; reject(new Error('canceled')); } };
    animations.push(animation);
    return animation;
  };
  document.body = { classList: classes() };
  const state = { identity: 'fixture', book: {}, front, back, turn, generation: 0, animation: null,
    turning: false, showingBack: false, targetBack: false };
  const context = vm.createContext({ document, console, Math,
    window: { matchMedia: () => ({ matches: reduced, addEventListener: (name, fn) => { mediaChange = fn; } }),
      getComputedStyle: node => {
        const a = state.animation;
        return { transform: a && a.playState === 'running'
          ? `rotateY(${a.from + (a.to - a.from) * a.currentTime / a.timing.duration}deg)` : node.style.transform || 'none' };
      } },
    DOMMatrix: class { constructor(value) {
      const angle = Number(value.match(/\(([-.\d]+)/)?.[1] || 0) * Math.PI / 180;
      this.m11 = Math.cos(angle); this.m31 = Math.sin(angle);
    } },
    similarPopupScroll_: () => ['image-popup-content', 'image-popup-info', 'popup-card-front-body'].map(id => ({ id, top: ids.get(id).scrollTop })),
    restoreSimilarPopupScroll_: positions => positions.forEach(position => { ids.get(position.id).scrollTop = position.top; }),
    updatePopupCardBack_() {}, isBookLocationShelfMapOpen_: () => false, closeBookLocationShelfMap_() {}, state });
  vm.runInContext(source.slice(start, end) + '\npopupCardFlip_ = state;', context);
  document.activeElement = frontButton;
  body.scrollTop = 120;
  info.scrollTop = 60;
  return { state, context, document, panel, front, back, body, info, summary, frontButton, backButton, animations,
    request: value => context.turnPopupCard_(value),
    reduce() { reduced = true; mediaChange?.(); },
    current: () => vm.runInContext('popupCardFlip_', context) };
}

const drain = () => new Promise(resolve => setImmediate(resolve));
async function finishHalf(f) { assert(f.state.animation, 'half turn is active'); f.state.animation.finish(); await drain(); }

module.exports = async function checkPopupCardFlip() {
  {
    const f = fixture();
    const pending = f.request(true);
    assert.equal(f.document.activeElement, f.panel, 'temporary focus does not activate close on repeated Enter');
    assert(f.front.inert && f.back.hidden, 'outgoing cannot receive input and incoming is not painted');
    assert.equal(f.state.animation.timing.duration, 180);
    await finishHalf(f);
    assert(f.front.hidden && f.front.inert && !f.back.hidden, 'edge swap hides old face before showing new face');
    assert.equal(f.document.activeElement, f.backButton);
    f.summary.scrollTop = 300;
    await finishHalf(f);
    await pending;
    assert.equal(f.summary.scrollTop, 300, 'completion does not reset scroll performed during incoming half');
    const returning = f.request(false);
    await finishHalf(f);
    assert.equal(f.body.scrollTop, 120, 'front body scroll survives display:none');
    assert.equal(f.info.scrollTop, 60, 'desktop info scroll survives display:none');
    await finishHalf(f);
    await returning;
    const again = f.request(true);
    await finishHalf(f);
    assert.equal(f.summary.scrollTop, 300, 'synopsis scroll survives a round trip');
    await finishHalf(f);
    await again;
  }
  for (const incoming of [false, true]) {
    const f = fixture();
    const first = f.request(true);
    if (incoming) await finishHalf(f);
    f.state.animation.currentTime = 60;
    const reversed = f.request(false);
    assert.equal(f.animations[incoming ? 1 : 0].playState, 'idle', 'superseded animation is canceled');
    await finishHalf(f);
    if (incoming) await finishHalf(f);
    await Promise.all([first, reversed]);
    assert.equal(f.state.showingBack, false, 'latest reversal wins in either half');
    assert.equal(f.state.turning, false);
    assert(f.back.hidden && f.back.inert);
  }
  {
    const f = fixture();
    const pending = f.request(true);
    f.context.resetPopupCardFlip_();
    await pending;
    assert.equal(f.current(), null, 'closing discards the old animation owner');
    assert.equal(f.animations[0].playState, 'idle');
    assert(f.state.turn.removed && !f.front.hidden && !f.front.inert, 'reset restores the original front children');
  }
  {
    const f = fixture();
    f.document.body.classList.add('pwa-quiet-motion');
    await f.request(true);
    assert.equal(f.animations.length, 0, 'app reduced motion swaps without rotation');
    assert(f.state.showingBack && f.front.hidden);
  }
  {
    const f = fixture();
    f.context.bindPopupCardMotion_();
    const pending = f.request(true);
    f.reduce();
    await pending;
    assert(f.state.showingBack && !f.state.turning && f.front.hidden, 'OS change settles the requested face immediately');
    assert.equal(f.animations[0].playState, 'idle');
  }
  console.log('popup card lifecycle checks ok');
};

if (require.main === module) module.exports().catch(error => { console.error(error); process.exitCode = 1; });
