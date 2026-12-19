// Colours are in display space, like the room's baked vertex colours after
// conversion. The window and floor lamp are anchored in v05 model coordinates.
const LibraryLighting = (() => {
  // Local hour, ambient, sky, horizon, direct light, slope, drift, sun, lamp.
  // Only the sky changes at twilight. The indoor light is already coming on.
  const keys=[
    [4.5, '969ed8','0b1644','364c8b','192969',.46, .00,0,1],
    [5.8, 'c2bddb','665990','f9a58a','ed8161',.40,-.13,.42,.73],
    [7.5, 'fff2e1','72badc','ffe4ae','ffe1a2',.49,-.15,1,.12],
    [12.5,'f2fbff','489ada','c4f3ff','b3ecff',.88, .01,1,.02],
    [15,  'fff5e6','59a2da','ffe6be','ffe0ac',.73, .08,1,.06],
    [17.75,'ffbfaa','91588a','ffb356','ff883e',.46, .2,1,.61],
    [18.6,'c3a9d2','352d69','fa8277','d65c58',.40,.16,.43,.94],
    [19.6,'9faee4','10245c','4a70a4','233878',.43,.03,0,1],
    [22,  '969ed8','0b1644','364c8b','192969',.46, .00,0,1]
  ];
  for(const key of keys)for(let i=1;i<=4;i++){
    key[i]=key[i].match(/../g).map(v=>parseInt(v,16)/255);
  }

  function sample(hour) {
    const i=keys.findIndex(k=>hour<=k[0]);
    const end=keys[Math.max(0,i)],start=keys[Math.max(0,i-1)];
    const t=i<=0?0:(hour-start[0])/(end[0]-start[0]);
    const f=t*t*(3-2*t);
    const mix=(x,y)=>x+f*(y-x);
    const rgb=k=>start[k].map((x,j)=>mix(x,end[k][j]));
    const [ambient,sky,horizon,sun]=[1,2,3,4].map(rgb);
    const [slope,drift,day,lamp]=[5,6,7,8].map(k=>mix(start[k],end[k]));
    const css=values=>'rgb('+values.map(x=>Math.round(x*255)).join(',')+')';
    const rim=css(horizon.map((x,j)=>x*.29+sky[j]*.23+.054));
    const edge=css(sky.map((x,j)=>x*.18+.032));
    return {ambient:[...ambient,lamp],sky:[...sky,day],horizon:[...horizon,drift],sun:[...sun,slope],
      backdrop:'radial-gradient(ellipse at 64% 24%, '+rim+', '+edge+' 93%)'};
  }

  // A stationary view only needs a redraw on a minute boundary. No frames
  // run in a closed or background tab, including after a PWA is suspended.
  function watch(refresh) {
    let timer;
    function arm(){
      clearTimeout(timer);
      if(!document.hidden)timer=setTimeout(update,60000-Date.now()%60000);
    }
    function update(){
      arm();
      if(!document.hidden)refresh();
    }
    arm();
    document.addEventListener('visibilitychange',update);
    window.addEventListener('pageshow',update);
    return ()=>{
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',update);
      window.removeEventListener('pageshow',update);
    };
  }
  return {sample,watch};
})();
if(typeof module!=='undefined')module.exports=LibraryLighting;
