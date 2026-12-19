// Only the overview can be rotated. Leave taps to the existing map buttons
// and vertical gestures to the page, including in the bottom sheet on phones.
const LibraryOrbit=(D=>{
  const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  function turn(camera,offset,aspect){
    if(!offset)return camera;
    const yaw=camera.yaw+offset;
    // Enclose the upright book and its covers even when seen diagonally.
    const x=Math.abs(Math.sin(yaw)),z=Math.abs(Math.cos(yaw));
    const depth=Math.max(2.18*x+1.55*z,2.65*x+.69*z);
    const height=2*depth*Math.sin(camera.pitch)+2.73*Math.cos(camera.pitch)+.16;
    const margin=D.phase(Math.abs(wrap(offset)),0,.67);
    const span=Math.max(camera.span,height,5.52/aspect);
    return {...camera,yaw,span:camera.span+margin*(span-camera.span)};
  }

  function create(stage,schedule,quiet){
    const reset=document.createElement('button');
    reset.type='button';
    reset.className='room-rotation-reset';
    reset.title='最初の向きに戻す';
    reset.setAttribute('aria-label',reset.title);
    reset.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 5v6h6M4.3 10.8A8 8 0 1 1 6 17.4"/><path d="m12 8 2.6 7L12 13.7 9.4 15Z" fill="currentColor" stroke-width=".8"/></svg>';
    reset.hidden=true;
    stage.append(reset);
    const controller=new AbortController();
    const on=(node,name,fn,capture=false)=>node.addEventListener(name,fn,{signal:controller.signal,capture});
    let enabled=false,offset=0,drag,anim=0,blockClick=false;
    function brake(){
      cancelAnimationFrame(anim);
      anim=0;
    }
    function stop(){
      brake();
      drag=null;
      stage.classList.remove('room-rotating');
    }
    function change(a){
      offset=wrap(a);
      reset.hidden=!enabled||Math.abs(offset)<.015;
      schedule();
    }
    function enable(value){
      if(enabled===value)return;
      enabled=value;
      stage.classList.toggle('room-can-rotate',value);
      if(value){
        stage.tabIndex=0;
        stage.setAttribute('aria-description','左右にスワイプ、または左右の矢印キーで回転。Homeキーで最初の向きに戻ります。');
      }else{
        stop();
        stage.removeAttribute('tabindex');
        stage.removeAttribute('aria-description');
      }
      reset.hidden=!enabled||Math.abs(offset)<.015;
    }
    function animate(angle,duration,progress){
      const start=performance.now(),from=offset;
      function tick(now){
        const t=quiet()?1:Math.min(1,Math.max(0,(now-start)/duration));
        change(from+angle*progress(t));
        anim=t<1?requestAnimationFrame(tick):0;
      }
      anim=requestAnimationFrame(tick);
    }
    function restore(){
      stop();
      if(document.activeElement===reset)stage.focus({preventScroll:true});
      if(quiet())change(0);
      else animate(-offset,440,D.ease);
    }
    on(reset,'click',restore);
    on(stage,'keydown',e=>{
      if(!enabled||e.target!==stage||e.altKey||e.ctrlKey||e.metaKey)return;
      if(e.key==='Home')restore();
      else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        stop();
        change(offset+(e.key==='ArrowLeft'?1:-1)*Math.PI/12);
      }else return;
      e.preventDefault();
    });
    on(stage,'pointerdown',e=>{
      blockClick=false;
      if(!enabled)return;
      stop();
      if(!e.isPrimary||e.button!==0||e.target.closest('button:not(.room-map-shelf)'))return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,time:e.timeStamp,
        angle:offset,scale:3.8/Math.max(1,stage.clientWidth),speed:0};
    },true);
    on(window,'pointermove',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.started){
        if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;
        if(Math.abs(dy)>=Math.abs(dx)){stop();return;}
        drag.started=blockClick=true;
        if(!stage.hasPointerCapture(e.pointerId)){
          // Synthetic pointers and pointers released outside the window
          // may no longer be eligible for capture.
          try{stage.setPointerCapture(e.pointerId);}catch{}
        }
        stage.classList.add('room-rotating');
      }
      const dt=e.timeStamp-drag.time;
      if(dt>0){
        drag.speed=.35*drag.speed-.65*(e.clientX-drag.lastX)*drag.scale/dt;
        drag.lastX=e.clientX;
        drag.time=e.timeStamp;
      }
      change(drag.angle-dx*drag.scale);
    });
    on(window,'pointerup',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const {started,time,speed}=drag;
      stop();
      if(!started||quiet()||e.timeStamp-time>85||Math.abs(speed)<.00035)return;
      animate(Math.max(-.58,Math.min(.58,speed*98)),320,t=>1-(1-t)**3);
    });
    on(window,'pointercancel',e=>{if(e.pointerId===drag?.id)stop();});
    on(stage,'click',e=>{
      if(!blockClick||(!e.detail&&!e.pointerType))return;
      blockClick=false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },true);
    on(window,'blur',stop);
    on(document,'visibilitychange',stop);
    return {enable,stop,camera:(cam,aspect)=>turn(cam,offset,aspect),
      close(){enable(false);controller.abort();reset.remove();}};
  }
  return {create,turn};
})(typeof module!=='undefined'?require('./directions'):LibraryDirections);
if(typeof module!=='undefined')module.exports=LibraryOrbit;
