// Keep the existing shelf buttons, search counts, focus order and jump action.
// The overview stays still so a second destination can be picked during a walk.
function directory(host, asset, fallback) {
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
  const anchor = host.closest('.shelf-room-map-overlay')?.querySelector('.shelf-room-map-modal-close')
    || host.querySelector('.room-map-directory-title');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const presence = () => asset.hasReader() && document.body.classList.contains('pwa-librarian-presence');
  const quiet = () => reduce.matches || document.body.classList.contains('pwa-quiet-motion');
  let id, plan, target, start, camera, lastPose, raf = 0, active = false, dead = false;
  const heading = -.31;
  const renderer = LibraryRoomRenderer.create(canvas,asset,schedule);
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
    if (active && target) select(id, true);
  }
  function select(next, instant = false) {
    if (!active) return false;
    id = next;
    const pin = next && pins.find(p => p.dataset.shelfTarget === next);
    const nextTarget = targets.get(pin);
    const from = !instant && !quiet() && nextTarget && presence() && lastPose;
    target = from ? D.redirect(nextTarget, from.center, targets.values()) : nextTarget;
    plan = target && presence() ? LibraryMotion.plan(target.path, heading, .3, from?.yaw) : null;
    start = (instant || quiet() || !target || (from && target===nextTarget)) ? undefined : null;
    if (!plan) lastPose = null;
    schedule();
    return true;
  }
  function layout(w,h) {
    const aspect = w/h;
    const cam = {x:0, y:.99, z:0, pitch:.83, yaw:heading, span:Math.max(4.98,5.36/aspect), cut:0, width:w, height:h};
    const proj = D.projection(cam,aspect);
    for (const [pin,t] of targets) {
      // Project onto the enamel number at each bookcase's top front edge.
      const pc = t.key === 'PC横';
      const x = t.point[0]-(pc ? .095 : 0), y = t.shelf.size_mm[2]/1000+(pc ? 0 : .06);
      const z = t.point[2] + ({2:-.075,6:-.075,3:.08,5:.08}[t.key] || 0);
      const u = (1+x*proj[0]+y*proj[4]+z*proj[8]+proj[12])*50;
      const v = (1-x*proj[1]-y*proj[5]-z*proj[9]-proj[13])*50;
      pin.style.setProperty('--pin-u',u+'%');
      pin.style.setProperty('--pin-v',v+'%');
    }
    return cam;
  }
  function draw(now) {
    raf = 0;
    if (!active || dead || !host.isConnected) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    if (camera?.width !== w || camera?.height !== h) camera = layout(w,h);
    if (start === null) start = now;
    const duration = plan ? plan.end : 1.25;
    const time = start === undefined || quiet() ? duration : Math.min(duration, (now-start)/1000);
    const pose = plan?.sample(time);
    lastPose = pose;
    const progress = pose ? pose.progress : D.ease(time/duration);
    try {
      renderer.draw(target,camera,progress,target ? .84 : 0,presence(),pose);
    } catch {
      lost();
      return;
    }
    if (time < duration) schedule();
  }
  function toggle() {
    active = !active;
    frame.classList.toggle('room-in-3d',active);
    canvas.hidden = !active;
    control.textContent = active ? '平面図' : '立体図';
    if (active) {
      clearRoomMapGuide_(host);
      select(selected(),true);
    } else {
      cancelAnimationFrame(raf);
      raf = 0;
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
    cancelAnimationFrame(raf);
    observer.disconnect();
    prefs.disconnect();
    reduce.removeEventListener('change',finish);
    document.removeEventListener('visibilitychange',finish);
    canvas.removeEventListener('webglcontextlost',lost);
    frame.classList.remove('room-in-3d');
    canvas.remove();
    control.remove();
    renderer.dispose();
  }
  control.onclick = toggle;
  anchor.before(control);
  frame.prepend(canvas);
  canvas.addEventListener('webglcontextlost',lost);
  observer.observe(frame);
  prefs.observe(document.body,{attributes:true, attributeFilter:['class']});
  reduce.addEventListener('change',finish);
  document.addEventListener('visibilitychange',finish);
  toggle();
  return {select,close};
}
