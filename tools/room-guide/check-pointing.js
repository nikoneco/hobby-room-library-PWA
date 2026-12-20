// Exercise the actual miniature and both presentation cameras without WebGL.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {gunzipSync}=require('node:zlib');
const R=require('./rig'), D=require('./directions'), M=require('./motion');
const P=require('./pointing'), map=require('./map.json');
const near=(a,b,tol=1e-6)=>assert(Math.abs(a-b)<tol,a+' differs from '+b);
const gap=(a,b)=>R.len(R.sub(a,b));
const aspects=[.43,.64,1,1.16,1.6,2.4];
const arm=R.bones.slice(29);
assert.equal(R.bones.length,46);
assert.equal(R.index.Atlas,4);
assert.deepEqual(arm.map(b=>b.name),[
  'Shoulder.L','UpperArm.L','Forearm.L','Hand.L','Index1.L','Index2.L',
  'Middle1.L','Middle2.L','Middle3.L','Ring1.L','Ring2.L','Ring3.L',
  'Little1.L','Little2.L','Little3.L','Thumb1.L','Thumb2.L'
]);

// Use the shipped skin. Vertex ranges below are from Luna v15 rig.json,
// so the checks need neither a local Blender project nor a GLB in CI.
const dir=path.resolve(__dirname,'../../docs/assets/room');
const readers=fs.readdirSync(dir).filter(name=>/^librarian\.[0-9a-f]+\.bin$/.test(name));
assert.equal(readers.length,1);
const {blocks,version,cels}=JSON.parse(gunzipSync(fs.readFileSync(path.join(dir,readers[0]))));
assert.equal(version,13);
assert.equal(cels.length,3);
assert(cels.every(s=>s.startsWith('data:image/jpeg;base64,')) && new Set(cels).size===3);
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
    near(Math.min(...heights),0.40315);
    near(Math.max(...heights),0.6219);
    continue;
  }
  const joints=bytes('joints'), weights=bytes('weights');
  assert.equal(bytes('col').length,count*3);
  assert.equal(joints.length,count*4);
  assert.equal(weights.length,count*4);
  assert(joints.every(j=>j<R.bones.length));
  // The renderer assigns slots even to the zero-weight padding.
  assert(new Set(joints).size<=27,block.name+' exceeds the WebGL joint budget');
  for(let i=0;i<weights.length;i+=4)
    assert.equal(weights[i]+weights[i+1]+weights[i+2]+weights[i+3],255);
  function boundTo(first,length,...names){
    assert(first+length<=count);
    const used=new Set();
    for(let i=4*first;i<4*(first+length);i++)if(weights[i])used.add(joints[i]);
    assert.deepEqual(used,new Set(names.map(name=>R.index[name])),block.name+' at vertex '+first);
  }
  if(block.name==='Attire')boundTo(24622,734,'Atlas'); // book
  if(block.name==='Embroidery'){
    boundTo(9102,2245,'Shoulder.L','UpperArm.L','Forearm.L'); // left sleeve
    boundTo(11347,1912,'UpperArm.L','Forearm.L'); // left sleeve gold thread
    boundTo(13259,1577,'Forearm.L'); // left lace cuff
    boundTo(14836,2281,'Atlas'); // right sleeve
    boundTo(17117,1414,'Atlas'); // right sleeve gold thread
    boundTo(18531,1535,'Atlas'); // right lace cuff
    boundTo(20066,2660,'Forearm.L','Hand.L','Index1.L','Index2.L','Middle1.L','Middle2.L','Middle3.L','Ring1.L','Ring2.L','Ring3.L','Little1.L','Little2.L','Little3.L','Thumb1.L','Thumb2.L'); // left hand and fingers
    boundTo(22726,2290,'Atlas'); // right grip
    boundTo(25016,1195,'Atlas'); // book trim
  }
}

// Transform the GLB's IndexTip.L through the actual Index2.L skin matrix.
// The marker lies 14.2 mm along +X in the miniature's bind space.
function indexTip(pose){
  const joint=R.index['Index2.L'], p=R.add(R.bones[joint].at,[.0142,0,0]);
  const m=pose.palette.subarray(12*joint,12*joint+12);
  return [0,4,8].map(i=>R.dot(m.subarray(i,i+3),p)+m[i+3]);
}
function checkPose(pose,aspect){
  assert.equal(pose.palette.length,46*12);
  assert(pose.palette.every(Number.isFinite));
  for(const bone of arm){
    const {p,q}=pose.get(bone.name);
    near(Math.hypot(...q),1);
    if(bone!==arm[0])near(gap(p,pose.world[bone.parent].p),R.len(bone.t));
  }
  if(!pose.point)return;
  const {hand,camera,origin}=pose.point, tip=indexTip(pose);
  near(gap(tip,hand.finger),0);
  const screen=P.project(D.projection(camera,aspect),R.add(tip,[0,.005,0]));
  near(screen[0],origin[0]);near(screen[1],origin[1]);
}

// PointMid frame 0 in book coordinates. The resting hand follows the
// volume through the trot, jump, landing and return from a gesture.
function checkHold(pose){
  const book=pose.get('Atlas');
  const relative=p=>R.rotate(R.inverse(book.q),R.sub(p,book.p));
  near(gap(relative(pose.get('Hand.L').p),[.02864317,-.08597216,.08677216]),0,1e-5);
  near(gap(relative(pose.get('Thumb2.L').p),[.01743615,-.07373210,.07702083]),0,1e-5);
  near(gap(relative(indexTip(pose)),[-.01399361,-.07553837,.07427273]),0,1e-5);
}

let cases=0, rows=0, frames=0;
function checkAim(target,aspect,camera,pose) {
  const {goal,origin,hand,camera:stage}=pose.point;
  checkPose(pose,aspect);
  near(pose.point.state.reach,1);
  assert(pose.feet.every(f=>f.support));
  assert([...goal,...origin].every(n=>Math.abs(n)<1));
  near(gap(hand.knuckle,pose.get('Index1.L').p),0);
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

function continuity(sample,steps,aspect){
  let previous, planted;
  for(let i=0;i<=steps;i++){
    const pose=sample(i/60);
    checkPose(pose,aspect);
    assert(pose.feet.every(f=>f.support));
    planted??=pose.feet;
    for(const [f,foot] of pose.feet.entries())near(gap(planted[f].ankle,foot.ankle),0);
    if(!pose.point.state.reach)checkHold(pose);
    if(previous){
      assert(gap(previous.point.hand.finger,pose.point.hand.finger)<.04,'fingertip jump at frame '+i);
      for(const {name} of arm){
        const a=previous.get(name).q, b=pose.get(name).q;
        // q and -q represent the same rotation. Limit changes to 30 degrees per frame.
        const dot=a.reduce((sum,v,k)=>sum+v*b[k],0);
        assert(Math.abs(dot)>Math.cos(Math.PI/12),name+' jumps at frame '+i);
      }
    }
    previous=pose;
    frames++;
  }
}
for(const [key,shelf] of Object.entries(map.shelves)) {
  const find=level=>D.locate(map,{type:key==='PC横'?'pcside':'normal',groupSort:key,
    sectionSort:level.startsWith('下')?2:1,levelKey:level.slice(-1)});
  const unknown=find('?'), plan=M.plan(unknown.path,unknown.yaw,.225);
  assert(!P.perform(unknown,plan,plan.land+1.8,1).pose.point);
  for(const t of [0,plan.walkEnd*.4,plan.turnEnd,plan.apex,plan.land,plan.end]){
    const pose=plan.sample(t);
    checkPose(pose);
    checkHold(pose);
    if(t===0){
      // Both side locks start at identity before the one-time hair correction.
      const q=pose.local[R.index['Temple.R']].q;
      near(q[2],Math.sin(-10.9*Math.PI/360));
    }
  }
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
  assert(lead.look>.2 && lead.reach>0 && lead.reach<.2);
  assert(lead.nearEar>.18 && follow.farEar>.16 && follow.farEar>follow.nearEar);
  assert(at(first,1.5).joy>.99);
  const before=P.perform(first,plan,plan.land+.31999,1);
  const begin=P.perform(first,plan,plan.land+.32001,1);
  near(before.camera.span,begin.camera.span);
  const end=P.perform(first,plan,plan.land+P.afterLanding,1);
  near(end.actor,0);
  near(end.camera.span,D.view(first,'row',1).span);
  const idle=plan.sample(plan.end);
  assert(end.pose.palette.every((v,i)=>Math.abs(v-idle.palette[i])<1e-6),'return to the idle pose');
  for(const aspect of aspects){
    const camera=D.view(first,'shelf',aspect);
    const cue=(target,t,previous,release)=>P.point(target,plan,camera,aspect,t,{directory:true,previous,release});
    for(const target of [first,last]){
      continuity(t=>cue(target,t),60,aspect);
      continuity(t=>P.perform(target,plan,plan.land+.33+t,aspect).pose,202,aspect);
    }
    const high=cue(first,P.duration).point, low=cue(last,P.duration).point;
    continuity(t=>cue(last,t,high),120,aspect);
    continuity(t=>cue(first,t,low),60,aspect);
    // A tap during the glance or early lift used to snap the distal joint.
    const glance=cue(last,.085).point, lifting=cue(first,.33).point;
    continuity(t=>cue(first,t,glance),33,aspect);
    continuity(t=>cue(last,t,lifting),33,aspect);
    continuity(t=>cue(first,2+t,null,D.phase(t,0,.734)),60,aspect);
  }
  for(const level of shelf.levels) {
    const target=find(level.key);
    assert.equal(target.level,level);
    rows++;
    for(const aspect of aspects){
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
assert.equal(cases,57*aspects.length*3);
console.log('Pointing OK:',rows,'rows,',cases,'projections,',frames,'frames, v15 grip, fingertip and pinned feet');
