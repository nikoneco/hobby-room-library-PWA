// node tools/room-guide/check-motion.js [<Library-Map-v05> [Luna-Motion.glb]]
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const R=require('./rig');
const M=require('./motion');
const D=require('./directions');
const near=(a,b,eps=1e-6)=>assert(Math.abs(a-b)<eps,a+' differs from '+b);
const fromPreview = require.main === module && process.argv[2];
const map = fromPreview ? JSON.parse(fs.readFileSync(path.join(fromPreview,'room-map.json'),'utf8')) : require('./map.json');
const keys=['1','2','3','4','5','6','7','8','PC横'];
let destinations=0,frames=0;
function checkPose(plan) {
  const at=plan.sample(plan.apex);
  near(at.eyes,1);near(at.joy,1);near(at.hop,.109);
  assert(at.feet.every(f=>!f.support));
  assert(plan.sample(plan.walkEnd+.06).eyes>.99);
  assert(plan.sample(plan.walkEnd+.06).joy===0);
  const end=plan.sample(plan.end);
  near(end.hop,0);near(end.eyes,0);near(end.progress,1);
  assert(end.feet.every(f=>f.support));
  let previous;
  for(let f=0;f<=Math.ceil(plan.end*120);f++){
    const t=f/120,p=plan.sample(t);
    assert.equal(p.palette.length,12*R.bones.length);
    assert(p.palette.every(Number.isFinite));
    assert(p.eyes>=0&&p.eyes<=1.000001&&p.joy<=p.eyes);
    if(previous) {
      assert(p.progress>=previous.progress-1e-8);
      for(const [i,foot] of p.feet.entries()){
        const last=previous.feet[i];
        const dx=R.len(R.sub(last.ankle,foot.ankle));
        if(foot.support&&last.support)near(dx,0);
        assert(dx<.03,'discontinuous step at '+t);
      }
    }
    for(const [i,foot] of p.feet.entries()){
      near(R.len(R.sub(p.get(i?'Shoe.L':'Shoe.R').p,foot.ankle)),0);
    }
    previous=p;frames++;
  }
  assert.deepEqual(plan.sample(plan.apex).palette,at.palette,'scrubbing changed the pose');
}
assert.equal(R.bones.length,46);
const clip=M.plan();
checkPose(clip);
for(const key of keys){
  const shelf=map.shelves[key];
  let plan;
  for(const level of shelf.levels){
    const target=D.locate(map,{type:key==='PC横'?'pcside':'normal',groupSort:key,
      sectionSort:level.key[0]==='下'?2:1,levelKey:level.key.slice(-1)});
    assert.equal(target.level,level);
    if(!plan){
      plan=M.plan(target.path,target.yaw,.225);
      checkPose(plan);
    }
    near(R.len(R.sub(plan.sample(plan.end).center,target.path.at(-1))),0);
    for(const aspect of [.43,.64,1,1.6,2.4]){
      const high=D.performance(target,plan,plan.apex,aspect);
      near(high.camera.yaw,target.yaw);near(high.actor,1);near(high.light,0);
      const mat=D.projection(high.camera,aspect);
      for(const {p:[x,y,z]} of high.pose.world){
        assert(Math.abs(x*mat[0]+y*mat[4]+z*mat[8]+mat[12])<1);
        assert(Math.abs(x*mat[1]+y*mat[5]+z*mat[9]+mat[13])<1);
      }
      const final=D.performance(target,plan,plan.land+2.04,aspect);
      near(final.light,1);near(final.actor,0);
      const destination=D.view(target,'row',aspect);
      for(const name in destination)near(final.camera[name],destination[name]);
    }
    destinations++;
  }
}
assert.equal(destinations,57);
for (const levelKey of ['手前','2列目の奥','99','__unknown__']) {
  const target = D.locate(map, {type:'pcside',levelKey});
  assert.equal(target.level,null);
  assert.equal(target.title,levelKey==='__unknown__' ? '段未登録' : '登録位置　'+levelKey);
}
const targets=keys.map(groupSort=>D.locate(map,{type:groupSort==='PC横'?'pcside':'normal',groupSort}));
// The shelf directory has its own projected pins and no row selected.
// Both paths must leave that exact overview and finish on the same shelf.
for (const shelf of targets) {
  const walk = M.plan(shelf.path,shelf.yaw,.225);
  for (const aspect of [1,1.16,1.6]) {
    const overview = D.mapOverview(aspect);
    const front = D.view(shelf,'shelf',aspect);
    const guided = time => D.performance(shelf,walk,time,aspect,overview);
    const solo = t => D.flight(shelf,t,aspect,overview);
    for (const key of Object.keys(front)) {
      near(guided(0).camera[key],overview[key]);
      near(solo(0).camera[key],overview[key]);
      near(guided(walk.land+1.34).camera[key],front[key]);
      near(solo(1).camera[key],front[key]);
    }
    const arrival = guided(walk.apex);
    near(arrival.actor,1);
    near(arrival.camera.yaw,shelf.yaw);
    near(arrival.camera.x,arrival.pose.center[0]);
    near(arrival.camera.z,arrival.pose.center[2]);
    near(guided(walk.land+1.34).light,1);
    assert.ok(solo(.7).camera.span < overview.span);
    assert.ok(solo(.7).camera.span > front.span);
  }
}
console.log('OK: directory overview, moving camera, jump and front view with and without the guide.');
for(const a of targets){
  const origin=M.plan(a.path,-.31,.3);
  for(const b of targets){
    if(a===b)continue;
    for(const time of [origin.walkEnd*.65,origin.end]){
      const p=origin.sample(time);
      const next=D.redirect(b,p.center,targets);
      assert.equal(next.key,b.key);
      assert.deepEqual(next.path[0],p.center);
      assert.deepEqual(next.path.at(-1),b.path.at(-1));
      assert.ok(next.distance<=a.distance+b.distance+.01);
      const plan=M.plan(next.path,-.31,.3,p.yaw);
      const initial=plan.sample(0);
      near(Math.cos(initial.yaw-p.yaw),1);
      assert.ok(initial.palette.every(Number.isFinite));
      near(R.len(R.sub(plan.sample(plan.end).center,b.path.at(-1))),0);
    }
  }
}
console.log('OK: 144 walking and stationary changes of destination.');
console.log('OK:',frames,'poses, 9 routes, 57 rows, 5 aspect ratios, planted feet, gaze, jump, final camera.');
// Check the exported clip independently of the browser skinning path.
if(fromPreview && process.argv[3]){
  const glb=fs.readFileSync(process.argv[3]);
  assert.equal(glb.readUInt32LE(8),glb.length);
  const len=glb.readUInt32LE(12);
  const doc=JSON.parse(glb.toString('utf8',20,20+len));
  if(['Moonlight | Luna v13','Moonlight | Luna v14','Moonlight | Luna v15'].includes(doc.asset.generator))checkLunaExport(doc,glb,28+len);
  else checkLegacyClip(doc,glb,28+len);
}

// The Luna v13-compatible exports use sparse STEP scales to select one face at a time.
// The only weights channel animates the fringe, not the eyelids.
function checkLunaExport(doc,glb,bin){
  const ids=doc.skins[0].joints;
  assert.deepEqual(ids.map(id=>doc.nodes[id].name).sort(),R.bones.map(b=>b.name).sort());
  const distal=doc.nodes[ids.find(id=>doc.nodes[id].name==='Index2.L')];
  const marker=distal.children.map(id=>doc.nodes[id]).find(n=>n.name==='IndexTip.L');
  assert.deepEqual(marker.translation,[0,0,-.0142]);
  function floats(index,type){
    const a=doc.accessors[index],v=doc.bufferViews[a.bufferView];
    assert(!v.byteStride && !a.sparse && !v.buffer);
    assert.equal(a.type,type);assert.equal(a.componentType,5126);
    const offset=glb.byteOffset+bin+(v.byteOffset||0)+(a.byteOffset||0);
    return new Float32Array(glb.buffer,offset,a.count*({SCALAR:1,VEC3:3,VEC4:4}[type]));
  }
  const clips={Okaeri:241,Journey:305,PointHigh:211,PointMid:211,PointLow:211};
  for(const [name,count] of Object.entries(clips)){
    const clip=doc.animations.find(a=>a.name===name);
    assert(clip,'Missing '+name);
    const channels=path=>clip.channels.filter(c=>c.target.path===path);
    const track=c=>clip.samplers[c.sampler];
    const node=c=>doc.nodes[c.target.node].name;
    assert.deepEqual(channels('weights').map(node),['Fringe']);
    const fringe=track(channels('weights')[0]);
    assert.equal(floats(fringe.input,'SCALAR').length,count);
    assert.equal(floats(fringe.output,'SCALAR').length,count);
    const active=new Uint8Array(count), faces=channels('scale').filter(c=>node(c).startsWith('Gaze | '));
    assert.equal(faces.length,72);
    for(const c of faces){
      const {input,output,interpolation}=track(c);
      assert.equal(interpolation,'STEP');
      const times=floats(input,'SCALAR'), values=floats(output,'VEC3');
      assert.equal(values.length,3*times.length);
      for(let f=0,i=0;f<count;f++){
        while(i+1<times.length && times[i+1]*60<=f+1e-4)i++;
        if(values[i*3]>.5)active[f]++;
      }
    }
    assert(active.every(n=>n===1),name+' must show exactly one face on every frame');
    if(!name.startsWith('Point'))continue;
    for(const bone of R.bones.slice(29)){
      const c=channels('rotation').find(c=>node(c)===bone.name);
      assert(c,name+' lacks '+bone.name);
      const times=floats(track(c).input,'SCALAR'), q=floats(track(c).output,'VEC4');
      assert.equal(times.length,count);assert.equal(q.length,count*4);
      for(let f=0;f<count;f++){
        near(times[f]*60,f,1e-4);
        near(Math.hypot(...q.subarray(f*4,f*4+4)),1,1e-5);
      }
    }
  }
  console.log('OK: Luna GLB, five clips, face visibility, 17 arm joints and IndexTip.L.');
}

function checkLegacyClip(doc,glb,bin){
  const anim=doc.animations[0];
  assert.equal(doc.skins[0].joints.length,29);
  // v07 predates the quicker approach to a shelf. Align the landing
  // before comparing the eyelids, keeping the original 60 Hz timing.
  const frames=Math.ceil(clip.end*60)+1;
  const count=anim.name==='Luna · guide and hop'?305:frames;
  const cel=anim.channels.filter(c=>c.target.path==='weights');
  assert.equal(cel.length,8);
  const states=cel.map(c=>{
    const s=anim.samplers[c.sampler],a=doc.accessors[s.output];
    assert.equal(s.interpolation,'STEP');
    assert.equal(a.componentType,5126);
    assert.equal(a.count,count);
    return new Float32Array(glb.buffer,glb.byteOffset+bin+doc.bufferViews[a.bufferView].byteOffset,a.count);
  });
  for(let f=0;f<states[0].length;f++){
    const p=clip.sample(Math.max(0,f-(count-frames))/60);
    const visible=states.flatMap((values,i)=>values[f]?[doc.nodes[cel[i].target.node].name]:[]);
    assert.equal(visible.length,p.eyes<.13?0:1);
    if(visible.length)assert(visible[0].startsWith(p.joy?'Smile':'Blink'));
    if(p.joy>.99)assert.deepEqual(visible,['Smile 4']);
  }
  console.log('OK: portable glTF clip, all',states[0].length,'frames and eight eyelid states.');
}
