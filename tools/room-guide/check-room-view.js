// Exercise the same clocks, overview projection and button layout as the PWA.
const assert=require('node:assert/strict');
const D=require('./directions');
const Orbit=require('./orbit');
const Light=require('./lighting');
const map=require('./map.json');

const channels=hour=>{
  const {ambient,sky,horizon,sun}=Light.sample(hour);
  return [...ambient,...sky,...horizon,...sun];
};
assert.deepEqual(channels(0),channels(24));
for(let minute=0;minute<1440;minute++){
  const current=channels(minute/60),next=channels((minute+1)/60);
  assert(current.every((v,i)=>Number.isFinite(v)&&Math.abs(next[i]-v)<.025),'abrupt light change at '+minute);
}
const morning=Light.sample(7.5),noon=Light.sample(13),dusk=Light.sample(17.75),night=Light.sample(22.5);
assert.equal(noon.sky[3],1);
assert.equal(night.sky[3],0);
assert(night.ambient[3]>dusk.ambient[3] && dusk.ambient[3]>noon.ambient[3]);
assert(noon.sun[3]>morning.sun[3] && noon.sun[3]>dusk.sun[3]);
assert(morning.horizon[3]<0 && dusk.horizon[3]>0);
assert.equal(new Set([morning,noon,dusk,night].map(s=>s.backdrop)).size,4);

const targets=Object.keys(map.shelves).map(groupSort=>D.locate(map,
  {type:groupSort==='PC横'?'pcside':'normal',groupSort}));
const aspect=1.16,overview=D.mapOverview(aspect);
assert.deepEqual(Orbit.turn(overview,0,aspect),overview);
for(const width of [270,320,380,430,600,820]){
  const height=width/aspect;
  const hit=Math.max(21,Math.min(width*.071,43));
  for(const button of [0,86])for(let degree=0;degree<360;degree++){
    const camera=Orbit.turn(overview,degree*Math.PI/180,aspect);
    const {points,entrance,cabinet}=D.mapPins(targets,camera,width,height,button);
    for(const [i,{u,v}]of points.entries()){
      assert(Math.min(u,width-u,v,height-v)>hit/2,'offscreen pin');
      assert(Math.hypot(u-width+27,v-27)>hit/2+20,'pin under reset');
      if(button)assert(Math.max(Math.abs(v-29)-20,u-9-button)>hit/2,'pin under camera control');
      for(let j=0;j<i;j++)assert(Math.hypot(u-points[j].u,v-points[j].v)>=hit,'overlapping pins');
      for(const q of [entrance,cabinet]){
        assert(q.opacity>=-1e-8 && q.opacity<=1+1e-8);
        if(q.opacity>.5)assert(Math.hypot(u-q.u,v-q.v)>hit/2+10);
      }
    }
    const opposite=Orbit.turn(overview,(degree-360)*Math.PI/180,aspect);
    const m=D.projection(camera,aspect),n=D.projection(opposite,aspect);
    assert(m.every((x,i)=>Math.abs(x-n[i])<1e-6),'discontinuous rotation');
  }
}
console.log('OK: 1440 lighting transitions and 4320 overview layouts, including rotated pins and controls.');
