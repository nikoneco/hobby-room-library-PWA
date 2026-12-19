// Keep the existing shelf buttons, search counts, focus order and jump action.
// The directory stays available when the camera leaves the numbered overview.
function directory(host, asset, fallback, groups = []) {
  const D = LibraryDirections;
  const frame = host.querySelector('.shelf-room-map-canvas');
  const pins = [...frame.querySelectorAll('button[data-room-key]')];
  const targets = new Map();
  for (const pin of pins) {
    const key = pin.dataset.roomKey;
    const target = D.locate(asset.map, {type:key === 'PC横' ? 'pcside' : 'normal', groupSort:key});
    if (!target) throw Error('Incomplete shelf geometry');
    targets.set(pin,target);
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'room-view-switch';
  const viewpoint = document.createElement('button');
  viewpoint.type = 'button';
  viewpoint.className = 'room-camera-view';
  viewpoint.hidden = true;
  const anchor = host.closest('.shelf-room-map-overlay')?.querySelector('.shelf-room-map-modal-close')
    || host.querySelector('.room-map-directory-title');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const presence = () => asset.hasReader() && document.body.classList.contains('pwa-librarian-presence');
  const quiet = () => reduce.matches || document.body.classList.contains('pwa-quiet-motion');
  let id, plan, target, start, last, blend, follow = false;
  let group, pointing;
  let raf = 0, active = false, dead = false;
  const renderer = LibraryRoomRenderer.create(canvas,asset,schedule);
  const orbit = LibraryOrbit.create(frame,schedule,quiet);
  let stopClock;
  const levels = roomLevels(host,frame,asset.map,schedule);
  const selected = () => host.querySelector('.room-map-move').dataset.shelfTarget;
  const observer = new ResizeObserver(schedule);
  const prefs = new MutationObserver(() => {
    if (quiet() || (target && Boolean(plan) !== presence())) finish();
  });
  function schedule() {
    if (!dead && active && !raf) raf = requestAnimationFrame(draw);
  }
  function finish() {
    start = undefined;
    blend = null;
    if (pointing) pointing.start = pointing.entered = -Infinity;
    if (active && target && Boolean(plan) !== presence()) {
      plan = presence() ? LibraryMotion.plan(target.path, target.yaw, .225) : null;
    }
    schedule();
  }
  function clearPoint() {
    pointing = null;
    delete frame.dataset.pointing;
  }
  function setView(close, seconds) {
    orbit.enable(false);
    clearPoint();
    levels.reset();
    follow = close;
    blend = seconds && !quiet() && last ? {from:last, seconds} : null;
    viewpoint.hidden = !target;
    viewpoint.textContent = follow ? '全景に戻る' : '棚を見る';
    // The pin will disappear on the next frame. WebKit can leave focus on
    // the body after a pointer click, outside the overlay's Escape handler.
    if (id && (pins.includes(document.activeElement) || document.activeElement === document.body)) {
      host.querySelector('.room-map-index-button[aria-pressed="true"]')?.focus({preventScroll:true});
    }
    schedule();
  }
  function select(next) {
    if (!active) return false;
    if (next && next === id) {
      if (target && !follow) setView(true,.85);
      return true;
    }
    id = next;
    const pin = next && pins.find(p => p.dataset.shelfTarget === next);
    group = pin && groups.find(g => g.key === pin.dataset.mapGroup);
    const nextTarget = targets.get(pin);
    const from = !quiet() && nextTarget && presence() && last?.pose;
    target = from ? D.redirect(nextTarget, from.center, targets.values(),
      {key:last.target?.key,yaw:last.camera.yaw}) : nextTarget;
    plan = target && presence() ? LibraryMotion.plan(target.path, target.yaw, .225, from?.yaw) : null;
    start = (quiet() || !target || (from && target===nextTarget)) ? undefined : null;
    setView(Boolean(target),.78);
    return true;
  }
  const entrance=frame.querySelector('.room-map-entrance');
  const cabinet=frame.querySelector('.room-map-doujin');
  function layout(cam,w,h) {
    const labels=D.mapPins([...targets.values()],cam,w,h,viewpoint.offsetWidth);
    const place=(el,{u,v,opacity})=>{
      el.style.setProperty('--pin-u',u+'px');
      el.style.setProperty('--pin-v',v+'px');
      if(opacity!==undefined)el.style.setProperty('--landmark',opacity);
    };
    place(entrance,labels.entrance);
    place(cabinet,labels.cabinet);
    pins.forEach((el,i)=>place(el,labels.points[i]));
  }
  function draw(now) {
    raf = 0;
    if (!active || dead || !host.isConnected) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w/h;
    const overview = orbit.camera(D.mapOverview(aspect),aspect);
    // Let the overview appear while Luna's material links. Never advance a
    // newly selected route before the first visible step, even on a cold GPU.
    if (start === null && (!plan || renderer.prepareReader())) start = now;
    const duration = plan ? plan.land + 1.34 : 1.95;
    const time = start === undefined || quiet() ? duration : start === null ? 0 : Math.min(duration, (now-start)/1000);
    const shot = !target ? {progress:0} : plan ? D.performance(target,plan,time,aspect,overview)
      : D.flight(target,time/duration,aspect,overview);
    let scene = target, pose = shot.pose, progress = shot.progress;
    let camera = follow ? shot.camera : overview;
    let light = follow ? shot.light : target ? .84 : 0;
    let actor = follow ? shot.actor ?? (1-D.phase(camera.cut,.4,1)) : 1;
    // Reversing a move or choosing another shelf always starts at the frame
    // actually on screen, including halfway through a previous transition.
    if (blend) {
      if (start !== null) blend.start ??= now;
      const t = quiet() ? 1 : start === null ? 0 : D.phase(now,blend.start,blend.start+blend.seconds*1000);
      const from = blend.from;
      const next = camera;
      camera = D.tween(from.camera,next,t);
      if (from.target && from.target!==target && from.camera.cut>0 && !target?.adjacent) {
        // Keep the old cutaway until the rest of the room is visible again.
        // Otherwise choosing a distant shelf makes the old one vanish instantly.
        const reveal = D.phase(t,0,.5);
        camera.cut = from.camera.cut*(1-reveal) + next.cut*D.phase(t,.5,1);
        if (t<.5) {
          scene = from.target; pose = from.pose; progress = from.progress;
          light = from.light*(1-reveal);
          actor = from.actor*(1-reveal);
        } else {
          light *= D.phase(t,.5,1);
          actor *= D.phase(t,.5,1);
        }
      } else {
        light = D.mix(from.target===target ? from.light : 0,light,t);
        actor = D.mix(from.actor,actor,t);
      }
      if (t>=1) blend = null;
    }
    const wide = !follow && (!blend || blend.intro);
    orbit.enable(wide);
    frame.classList.toggle('room-camera-near',!wide);
    if (wide) layout(camera,w,h);
    try {
      const settled = follow && target && !blend && time >= duration;
      const focus = settled ? levels.layout(target,group,camera,w,h) : scene;
      if (settled && plan && presence() && focus?.level) {
        if (pointing?.focus !== focus) {
          // Retarget the hand without restarting or skipping the entrance fade.
          pointing = {focus,start:now,entered:pointing?.entered ?? now,previous:pointing?.pose?.point};
          frame.dataset.pointing = focus.level.key;
        }
        const previous = pointing.previous;
        // Let her eyes become visible through the entrance fade before
        // the first glance. Row changes and reduced motion never wait.
        const elapsed = Math.max(0, now-pointing.start-(previous ? 0 : 146));
        const t = quiet() ? LibraryPoint.duration : Math.min(LibraryPoint.duration,elapsed/1000);
        const cue = LibraryPoint.point(focus,plan,camera,aspect,t,{directory:true,previous});
        pointing.pose = cue;
        const opacity = quiet() ? 1 : D.phase(now-pointing.entered,0,240);
        renderer.draw(focus,camera,progress,light,true,cue,opacity);
        if (t<LibraryPoint.duration) schedule();
      } else {
        if (pointing) clearPoint();
        renderer.draw(focus,camera,progress,light,presence(),pose,actor);
      }
      last = {target:scene,camera,light,actor,pose,progress};
    } catch {
      lost();
      return;
    }
    if (blend || time < duration) schedule();
  }
  function toggle() {
    active = !active;
    frame.classList.toggle('room-in-3d',active);
    canvas.hidden = !active;
    control.textContent = active ? '平面図' : '立体図';
    if (active) {
      stopClock=LibraryLighting.watch(schedule);
      clearRoomMapGuide_(host);
      id = last = null;
      select(selected());
      if (!target && !quiet()) {
        const overview = D.mapOverview(frame.clientWidth/frame.clientHeight || 1);
        blend = {intro:true, seconds:.8, from:{light:0, actor:1,
          camera:{...overview, yaw:overview.yaw-.11, pitch:.94, span:overview.span*1.13}}};
      }
    } else {
      orbit.enable(false);
      stopClock?.();
      stopClock=null;
      clearPoint();
      levels.reset();
      cancelAnimationFrame(raf);
      raf = 0;
      viewpoint.hidden = true;
      frame.classList.remove('room-camera-near');
      const pin = selected() && pins.find(p => p.dataset.shelfTarget === selected());
      const config = getRoomMapShelfConfigs_().find(s => s.key === pin?.dataset.roomKey);
      if (config) showRoomMapLibrarian_(host,selected(),config.librarian);
    }
  }
  function lost() {
    if (dead) return;
    if (active) toggle();
    fallback();
  }
  function close() {
    dead = true;
    orbit.close();
    stopClock?.();
    clearPoint();
    levels.reset();
    cancelAnimationFrame(raf);
    observer.disconnect();
    prefs.disconnect();
    reduce.removeEventListener('change',finish);
    document.removeEventListener('visibilitychange',finish);
    canvas.removeEventListener('webglcontextlost',lost);
    frame.classList.remove('room-in-3d','room-camera-near');
    viewpoint.remove();
    canvas.remove();
    control.remove();
    renderer.dispose();
  }
  control.onclick = toggle;
  viewpoint.onclick = () => setView(!follow,.9);
  anchor.before(control);
  frame.prepend(canvas);
  frame.append(viewpoint);
  canvas.addEventListener('webglcontextlost',lost);
  observer.observe(frame);
  prefs.observe(document.body,{attributes:true, attributeFilter:['class']});
  reduce.addEventListener('change',finish);
  document.addEventListener('visibilitychange',finish);
  toggle();
  return {select,close};
}
