// Exercise the actual miniature and both presentation cameras without WebGL.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const R=require('./rig'), D=require('./directions'), M=require('./motion');
const P=require('./pointing'), S=require('./sleeve'), map=require('./map.json');
const near=(a,b,tol=1e-6)=>assert(Math.abs(a-b)<tol,a+' differs from '+b);
const gap=(a,b)=>R.len(R.sub(a,b));

// Check the shipped v12 mesh from the opposite direction to sleeve.js.
// Of all Atlas-bound vertices the book, right arm and their trim must stay.
const dir=path.resolve(__dirname,'../../docs/assets/room');
const readers=fs.readdirSync(dir).filter(name=>/^librarian\.[0-9a-f]+\.bin$/.test(name));
assert.equal(readers.length,1);
const {blocks,version}=JSON.parse(gunzipSync(fs.readFileSync(path.join(dir,readers[0]))));
assert.equal(version,12);
assert.deepEqual(blocks.map(b=>b.name),['Attire','Indigo','Embroidery','Locks','Fringe','Gaze']);
for(const block of blocks){
  const bytes=field=>Buffer.from(block[field],'base64');
  const xyz=bytes('xyz'), count=xyz.length/6, indices=bytes('ids');
  assert(Number.isInteger(count) && count>0 && count<65536);
  assert(indices.length>0 && indices.length%6===0);
  for(let i=0;i<indices.length;i+=2)assert(indices.readUInt16LE(i)<count);
  if(block.name==='Gaze' || block.name==='Fringe'){
    assert.equal(bytes('delta').length,xyz.length);
    assert(bytes('delta').some(Boolean),'missing facial or hair motion');
  }
  if(block.name==='Gaze'){
    // The head transform is applied by the renderer, just once. The face
    // must already be in the same bind space as the animated fringe.
    const normals=bytes('normal'), heights=[];
    assert.equal(bytes('uv').length,count*4);
    assert.equal(normals.length,count*3);
    for(let i=0;i<count;i++){
      const j=3*i;
      near(Math.hypot(normals.readInt8(j),normals.readInt8(j+1),normals.readInt8(j+2)),127,1);
      heights.push(xyz.readInt16LE(6*i+2)/40000);
    }
    near(Math.min(...heights),.401875);
    near(Math.max(...heights),.631525);
    continue;
  }
  const joints=bytes('joints'), weights=bytes('weights');
  assert.equal(bytes('col').length,count*3);
  assert.equal(joints.length,count*4);
  assert.equal(weights.length,count*4);
  assert(joints.every(j=>j<R.bones.length));
  for(let i=0;i<weights.length;i+=4)
    assert.equal(weights[i]+weights[i+1]+weights[i+2]+weights[i+3],255);
}
for(const [name,triangles,keep] of [
  ['Attire',1942,[[24539,25970]]],
  ['Embroidery',3520,[[0,611],[3708,4880],[10252,11583]]]
]){
  const block=blocks.find(b=>b.name===name);
  assert(block,'Missing '+name);
  const decode=field=>Buffer.from(block[field],'base64');
  const b=decode('ids'), ids=new Uint16Array(b.buffer,b.byteOffset,b.length/2);
  const count=decode('xyz').length/6, joints=decode('joints');
  const expected=ids.filter(i=>joints[4*i]!==R.index.Atlas || keep.some(([a,b])=>i>=a&&i<b));
  const body=S.freeHand(ids,count,name);
  assert.equal(ids.length-body.length,triangles*3);
  assert.deepEqual(body,expected);
  assert.throws(()=>S.freeHand(ids,count-1,name),/topology/);
}
for(const name of ['Indigo','Locks','Fringe','Gaze'])assert.equal(S.freeHand(null,0,name),null);
const arm=S.geometry(), n=arm.xyz.length/3;
assert.equal(arm.col.length,3*n);
assert.equal(arm.joints.length,4*n);
assert.equal(arm.weights.length,4*n);
assert.equal(arm.ids.length%3,0);
assert(arm.ids.every(i=>i<n));
assert(arm.joints.every(i=>i<5));
for(let i=0;i<n;i++)assert.equal(arm.weights.slice(4*i,4*i+4).reduce((a,b)=>a+b),255);

let cases=0, rows=0;
function checkAim(target,aspect,camera,pose) {
  const {goal,origin,hand,camera:stage}=pose.point;
  assert(pose.palette.every(Number.isFinite) && hand.palette.every(Number.isFinite));
  assert(pose.feet.every(f=>f.support));
  assert([...goal,...origin].every(n=>Math.abs(n)<1));
  near(gap(hand.root,hand.elbow),.072);
  near(gap(hand.elbow,hand.wrist),.070);
  near(gap(hand.knuckle,hand.distal),.013);
  near(gap(hand.distal,hand.finger),.0142);
  // Match the shader's 5 mm shoe clearance, then compare the actual finger
  // axis with the ray to the front of the selected row in screen space.
  const m=D.projection(stage,aspect);
  const joint=P.project(m,R.add(hand.knuckle,[0,.005,0]));
  const dx=(goal[0]-origin[0])*aspect, dy=goal[1]-origin[1];
  const px=(origin[0]-joint[0])*aspect, py=origin[1]-joint[1];
  near((px*dy-py*dx)/(Math.hypot(px,py)*Math.hypot(dx,dy)),0,1e-5);
  assert(dx>.03 && px>0);
  const mark=P.mark(target);
  near(mark[1],target.level.glb_position[1]);
  near(gap(mark,target.point),Math.hypot(.023,target.shelf.size_mm[0]/2000));
  const anchor=P.project(D.projection(camera,aspect),mark);
  near(anchor[0],goal[0]); near(anchor[1],goal[1]);
  if(target.level===target.shelf.levels.at(-1))assert(dy<0);
  if(target.row===1 && target.key!=='PC横')assert(dy>0);
  cases++;
}
for(const [key,shelf] of Object.entries(map.shelves)) {
  const find=level=>D.locate(map,{type:key==='PC横'?'pcside':'normal',groupSort:key,
    sectionSort:level.startsWith('下')?2:1,levelKey:level.slice(-1)});
  const unknown=find('?'), plan=M.plan(unknown.path,unknown.yaw,.225);
  assert(!P.perform(unknown,plan,plan.land+1.8,1).pose.point);
  const first=find(shelf.levels[0].key), last=find(shelf.levels.at(-1).key);
  const cam=D.view(first,'shelf',1);
  const at=(target,time,previous)=>P.point(target,plan,cam,1,time,{directory:true,previous});
  const start=at(first,0), raised=at(first,P.duration);
  const next=at(last,0,raised.point), lowered=at(last,P.duration,raised.point);
  near(gap(next.point.hand.finger,raised.point.hand.finger),0);
  near(gap(lowered.point.hand.finger,at(last,P.duration).point.hand.finger),0);
  assert(lowered.point.state.bend>raised.point.state.bend);
  assert.equal(start.point.beam,0);
  assert.equal(raised.point.beam,1);
  const lead=at(first,.343).point.state, follow=at(first,1.191).point.state;
  assert(lead.look>.2 && lead.elbow>lead.hand && lead.hand>lead.tip);
  assert(lead.nearEar>.18 && follow.farEar>.16 && follow.farEar>follow.nearEar);
  assert(at(first,1.5).joy>.99);
  const before=P.perform(first,plan,plan.land+.31999,1);
  const begin=P.perform(first,plan,plan.land+.32001,1);
  near(before.camera.span,begin.camera.span);
  const end=P.perform(first,plan,plan.land+P.afterLanding,1);
  near(end.actor,0);
  near(end.camera.span,D.view(first,'row',1).span);
  let prev;
  for(let i=0;i<=120;i++){
    const pose=at(last,i/60,raised.point);
    for(const [f,foot] of pose.feet.entries())near(gap(start.feet[f].ankle,foot.ankle),0);
    if(prev)assert(gap(prev.point.hand.finger,pose.point.hand.finger)<.04);
    prev=pose;
  }
  for(const level of shelf.levels) {
    const target=find(level.key);
    assert.equal(target.level,level);
    rows++;
    for(const aspect of [.43,.64,1,1.16,1.6,2.4]){
      const camera=D.view(target,'shelf',aspect);
      checkAim(target,aspect,camera,P.point(target,plan,camera,aspect,P.duration,{directory:true}));
      for(const sec of [1.75,2.55]){
        const shot=P.perform(target,plan,plan.land+sec,aspect);
        checkAim(target,aspect,shot.camera,shot.pose);
      }
    }
  }
}
assert.equal(rows,57);
console.log('Pointing OK:',rows,'rows,',cases,'projections, pinned feet, retarget, ear flicks and v12 arm');
