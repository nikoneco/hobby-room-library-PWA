// Run the actual directory plans under a fixed clock, independent of refresh rate.
const assert=require('node:assert/strict');
const D=require('./directions');
const R=require('./rig');
const M=require('./motion');
const map=require('./map.json');
const shelves=Object.keys(map.shelves).map(groupSort=>D.locate(map,
  {type:groupSort==='PC横'?'pcside':'normal',groupSort}));
const fps=60;
let runs=0,walks=0,adjacent=0;
for(const from of [null,...shelves])for(const dest of shelves){
  if(from===dest)continue;
  const target=from ? D.redirect(dest,from.path.at(-1),shelves,{key:from.key,yaw:from.yaw}) : dest;
  const id=(from?.key || 'entry')+' -> '+target.key;
  const p=M.plan(target.path,target.yaw,.225,from?.yaw);
  const aspect=.62,overview=D.mapOverview(aspect);
  let previous,fastest=0,brisk=0,air=0;
  assert.equal(p.sample(p.begin).jog,0,id);
  assert(Math.abs(p.sample(p.walkEnd).jog)<1e-8,id);
  for(let i=0;i<=Math.ceil(p.walkEnd*fps);i++){
    const frame=D.performance(target,p,i/fps,aspect,overview);
    const {camera,pose}=frame;
    assert(pose.jog>=-1e-8 && pose.jog<=1+1e-8,id);
    brisk=Math.max(brisk,pose.jog);
    if(pose.feet.every(f=>!f.support && f.pos[1]>0))air++;
    for(const side of ['.L','.R']){
      const length=R.len(R.sub(pose.get('Thigh'+side).p,pose.get('Shoe'+side).p));
      assert(length<=.2221,id+' overextended knee');
    }
    if(previous){
      const {camera:c,pose:b}=previous;
      assert(pose.progress>=b.progress-1e-8,id);
      fastest=Math.max(fastest,R.len(R.sub(pose.center,b.center))*fps);
      assert(Math.abs(pose.jog-b.jog)*fps<4.2,id+' sudden lean');
      for(const [j,f] of pose.feet.entries()){
        const prev=b.feet[j];
        if(f.support && prev.support)assert(R.len(R.sub(f.ankle,prev.ankle))<1e-6,id+' sliding shoe');
      }
      assert(Math.abs(Math.log(camera.span/c.span))*fps<1.6,id+' sudden zoom');
      assert(Math.abs(camera.yaw-c.yaw)*fps<1.3,id+' sudden pan');
      assert(Math.abs(camera.pitch-c.pitch)*fps<1,id+' sudden tilt');
    }
    if(target.adjacent)assert.equal(camera.cut,1,id);
    const m=D.projection(camera,aspect);
    const [x,y,z]=pose.get('Gaze').p;
    for(const a of [0,1])assert(Math.abs(x*m[a]+y*m[4+a]+z*m[8+a]+m[12+a])<1,id+' face outside view');
    previous=frame;
  }
  assert(fastest<1.21,id);
  if(target.adjacent){
    adjacent++;
    assert.equal(brisk,0,id);
    assert(p.walkEnd<2,id);
  }
  if(p.path.length>3){
    assert(brisk>.93 && air>3 && fastest>1,id+' expected a running stride');
    assert(p.walkEnd<p.begin+p.path.length/.77+.35,id+' slow trip');
  }
  if(brisk===0){
    assert.equal(air,0,id);
    assert(fastest<.8,id);
    walks++;
  }else runs++;
  const final=D.performance(target,p,p.land+1.34,aspect,overview);
  const shelf=D.view(dest,'shelf',aspect);
  for(const k of Object.keys(shelf))assert(Math.abs(final.camera[k]-shelf[k])<1e-6,id);
}
assert.equal(walks+runs,81);
assert.equal(adjacent,6);
console.log('OK: directory pace and tracking camera,',runs,'brisk routes,',walks,'walking routes including',adjacent,'adjacent changes.');
