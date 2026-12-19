// Adds a 3D view to the existing book-location dialog. The original panel,
// 2D marker, shelf jump and focus restoration remain owned by the PWA.
const LibraryRoomGuide = (() => {
  const D = LibraryDirections;
  const landmark = {
    1:'PCの奥、壁ぎわの木目の棚です。',
    2:'中央の棚のPC側、奥の列です。',
    3:'中央の棚のPC側、手前の列です。',
    4:'ワゴンの隣にある木目の棚です。',
    5:'中央の棚のランプ側、手前の列です。',
    6:'中央の棚のランプ側、奥の列です。',
    7:'壁ぎわの黒い棚、向かって右側です。',
    8:'壁ぎわの黒い棚、向かって左側です。',
    PC横:'PC本体の横にある黒い収納です。'
  };
  let shared, active, releaseTimer;

  function close(dialog) {
    if (active?.dialog === dialog) active.stop();
  }

  function open(dialog, book, config, position, assets) {
    const target = D.locate(assets.map, position);
    if (!target || target.key !== String(config.key)) return false;
    const panel = dialog.querySelector('.shelf-room-map-modal-panel');
    const flat = panel.querySelector('.shelf-room-map-viewport');
    const closeButton = panel.querySelector('.shelf-room-map-modal-close');
    const marker = flat.querySelector('.room-map-location-marker');
    const caption = panel.querySelector('.room-map-guide-caption');
    const meta = panel.querySelector('.shelf-room-map-modal-meta');
    const title = panel.querySelector('.shelf-room-map-modal-title');
    const original = {title:title.textContent, meta:meta.textContent, caption:caption?.textContent};
    const prefers = matchMedia('(prefers-reduced-motion: reduce)');
    const quiet = () => prefers.matches || document.body.classList.contains('pwa-quiet-motion');
    const presence = () => (!assets.hasReader || assets.hasReader()) && document.body.classList.contains('pwa-shell') &&
      document.body.classList.contains('pwa-librarian-presence');
    let plan,arrived;
    function itinerary(){
      return plan ||= LibraryMotion.plan(target.path,target.yaw,.225);
    }
    function rest(){
      if(!presence())return null;
      const route=itinerary();
      return arrived ||= route.sample(route.end);
    }
    const world = document.createElement('div');
    world.className = 'book-world';
    world.innerHTML = `
      <div class="book-stage">
        <div class="book-signal" aria-live="polite"></div>
      </div>
      <div class="book-shots" role="group" aria-label="カメラの位置">
        <button type="button" data-shot="room">全景</button>
        <button type="button" data-shot="shelf">棚全体</button>
        <button type="button" data-shot="row">この段</button>
        <button type="button" data-shot="again" aria-label="入口からもう一度案内する">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5v6h6M4 11a8 8 0 1 1 1.5 6"/></svg>再案内
        </button>
      </div>`;
    const stage = world.querySelector('.book-stage');
    const signal = stage.querySelector('.book-signal');
    const buttons = [...world.querySelectorAll('[data-shot]')];
    const last = target.level ? 'row' : 'shelf';
    const switcher = document.createElement('button');
    switcher.type = 'button';
    switcher.className = 'book-change-map';
    const portrait = new Image();
    portrait.alt = '';
    portrait.className = 'book-guide-face';
    const message = target.unit + (target.level ? 'の' : '、') + target.title;
    const stopSignal = new AbortController();
    const listen = (el,type,fn) => el.addEventListener(type,fn,{signal:stopSignal.signal});
    let enabled=false, dead=false, frame=0, observer, preferenceObserver;
    let orbit,stopClock;
    let current, flight, mode=last;
    function readable() { return !dead && dialog.isConnected && dialog.open; }

    function schedule() {
      if (enabled && !frame && readable()) frame = requestAnimationFrame(render);
    }
    function getWorld() {
      clearTimeout(releaseTimer);
      if (!shared) {
        const canvas=document.createElement('canvas');
        canvas.setAttribute('role','img');
        const renderer=LibraryRoomRenderer.create(canvas,assets,()=>active?.schedule());
        shared={canvas,renderer};
      }
      return shared;
    }
    function stop() {
      if(dead)return;
      dead=true;
      orbit.close();
      stopClock?.();
      cancelAnimationFrame(frame);
      stopSignal.abort();
      observer?.disconnect();
      preferenceObserver?.disconnect();
      if(active?.dialog===dialog)active=null;
      if(shared?.canvas.parentElement===stage)shared.canvas.remove();
      clearTimeout(releaseTimer);
      releaseTimer=setTimeout(()=>{
        if(!active && shared){shared.renderer.dispose(); shared=null;}
      },30000);
    }
    function toFlat(failed=false) {
      orbit.enable(false);
      stopClock?.();
      stopClock=null;
      cancelAnimationFrame(frame);
      frame=0; flight=null; enabled=false;
      delete world.dataset.pointing;
      world.hidden=true;
      for(const button of buttons)button.disabled=true;
      flat.hidden=false;
      title.textContent=original.title;
      meta.textContent=original.meta;
      if(caption)caption.textContent=original.caption;
      portrait.remove();
      dialog.classList.remove('is-3d');
      switcher.textContent='立体図';
      if(marker)marker.disabled=false;
      if(failed){
        switcher.remove();
        meta.textContent += '　平面図で表示中';
        if(shared){shared.renderer.dispose();shared=null;}
        closeButton.focus({preventScroll:true});
      }
      showRoomMapLibrarian_(dialog,config.key,config.librarian);
    }
    function panels() {
      const moving = !!flight;
      const guide = presence();
      for (const button of buttons) {
        const id=button.dataset.shot;
        button.hidden=(id==='row'&&!target.level)||(id==='again'&&quiet());
        button.disabled=button.hidden;
        if (id!=='again')button.setAttribute('aria-pressed',String(id===mode&&!moving));
      }
      if(guide && caption && assets.portrait){
        if(!portrait.hasAttribute('src'))portrait.src=assets.portrait();
        if(!portrait.isConnected)caption.before(portrait);
      }else portrait.remove();
      if(caption)caption.textContent=guide ? (moving ? 'こちらへどうぞ。' : landmark[target.key]) :
        target.level ? message : target.name+'までの案内です';
      signal.textContent=moving ? '案内中' : mode==='room' ? '入口からの道順' :
        target.level ? '棚全体で上から ' + target.row + ' 段目' : '棚の位置';
      world.dataset.mode=moving?'moving':mode;
    }
    function choose(id, direct=false) {
      orbit.enable(false);
      const intro=id==='again';
      const prev=current;
      mode=intro ? last : id;
      if(quiet()||direct)flight=null;
      else if (intro) {
        const walk=presence()?itinerary():null;
        const duration=walk?(walk.land+(target.level ? LibraryPoint.afterLanding : 2.04))*1000:2450+target.distance*235;
        flight={intro, walk, duration, from:prev, lead:prev?860:0};
      } else if (prev) flight={from:prev, duration: id==='room'||prev.camera.cut<.5?960:630, lead:0};
      panels(); schedule();
    }
    function render(now) {
      frame=0;
      if (!enabled||!readable()) return;
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w||!h)return;
      const aspect=w/h;
      if(flight && (quiet()||document.hidden)) flight=null;
      if(flight) {
        if(!flight.walk || shared.renderer.prepareReader())flight.start ??= now;
        const elapsed=Math.max(0,now-(flight.start??now));
        const t=D.clamp((elapsed-flight.lead)/flight.duration);
        if(t>=1)flight=null;
        else if(flight.intro && elapsed>=flight.lead){
          const time=(elapsed-flight.lead)/1000;
          current=flight.walk?LibraryPoint.perform(target,flight.walk,time,aspect):D.flight(target,t,aspect);
          const atShelf=flight.walk && time>=flight.walk.turnEnd-.06;
          if(atShelf && !flight.announced){
            flight.announced=true;
            signal.textContent='到着';
            if(caption)caption.textContent=landmark[target.key];
          }
        }
        else {
          const ratio=D.ease(flight.intro ? elapsed/flight.lead : t);
          const base=D.view(target,flight.intro?'origin':mode,aspect);
          const dest=!flight.intro && mode==='room' ? orbit.camera(base,aspect) : base;
          const first=flight.intro&&flight.walk?flight.walk.sample(0):rest();
          const before=flight.from.pose;
          const change=before && first && before!==first;
          const initial=flight.from.actor??(1-D.phase(flight.from.camera.cut,.4,1));
          const final=dest.cut?0:1;
          current={
            camera:D.tween(flight.from.camera,dest,ratio),
            pose:change && ratio<.5?before:first,
            actor:change ? initial*(1-D.phase(ratio,0,.48))+final*D.phase(ratio,.52,1):D.mix(initial,final,ratio),
            progress:flight.intro ? D.mix(flight.from.progress,0,ratio):D.mix(flight.from.progress,1,ratio),
            light:D.mix(flight.from.light,flight.intro?0:1,ratio)
          };
        }
      }
      if(!flight){
        const base=D.view(target,mode,aspect);
        const camera=mode==='room' ? orbit.camera(base,aspect) : base;
        current={camera,progress:1,light:1,pose:mode==='room'?rest():null};
        if(world.dataset.mode!==mode)panels();
      }
      orbit.enable(!flight && mode==='room');
      const pointing = flight?.intro && current.pose?.point?.beam > .12 && current.actor>.94;
      if(pointing && !world.dataset.pointing) {
        world.dataset.pointing=target.level.key;
        signal.textContent='棚全体で上から ' + target.row + ' 段目';
        if(caption)caption.textContent=target.unit+'の'+target.title+'です。';
      } else if (!pointing && world.dataset.pointing) delete world.dataset.pointing;
      try {
        shared.renderer.draw(target,current.camera,current.progress,current.light,presence(),current.pose,current.actor);
      } catch(error) {
        toFlat(true);
        return;
      }
      if(flight)schedule();
    }
    function toWorld() {
      stopClock=LibraryLighting.watch(schedule);
      clearRoomMapGuide_(dialog);
      if(marker)marker.disabled=true;
      enabled=true;
      flat.hidden=true;
      world.hidden=false;
      dialog.classList.add('is-3d');
      title.textContent=target.unit;
      const detail=document.createElement('span');
      detail.textContent=target.title;
      detail.title=target.title;
      title.append(detail);
      meta.textContent=String(book.title||'この本の置き場所');
      switcher.textContent='平面図';
      current=null;
      choose('again');
    }
    function settings() {
      if(!enabled || !readable())return;
      if(quiet() || (flight?.intro && Boolean(flight.walk)!==presence()))flight=null;
      panels();schedule();
    }
    active?.stop();
    let canvas;
    try { canvas=getWorld().canvas; }
    catch(error) {
      meta.textContent+='　平面図で表示中';
      return false;
    }
    orbit=LibraryOrbit.create(stage,schedule,quiet);
    active={dialog,stop,schedule};
    canvas.setAttribute('aria-label',message+'を示す立体マップ');
    stage.prepend(canvas);
    closeButton.before(switcher);
    flat.before(world);
    world.dataset.shelf=target.key;
    world.dataset.level=target.level?.key||'';
    listen(canvas,'webglcontextlost',event=>{event.preventDefault();if(readable())toFlat(true);});
    listen(switcher,'click',()=>enabled?toFlat():toWorld());
    listen(world,'click',e=>{
      const b=e.target.closest('button[data-shot]');
      if(b && !b.hidden)choose(b.dataset.shot);
    });
    listen(dialog,'close',stop);
    listen(prefers,'change',settings);
    listen(document,'visibilitychange',()=>{if(!document.hidden&&flight)choose(mode,true)});
    observer=new ResizeObserver(schedule);
    observer.observe(stage);
    preferenceObserver=new MutationObserver(settings);
    preferenceObserver.observe(document.body,{attributes:true,attributeFilter:['class']});
    toWorld();
    return true;
  }
  return {open,close};
})();
