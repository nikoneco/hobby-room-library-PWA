// The eye mark moves in projection space. Exercise both UI paths, including
// scene objects produced by the directory rather than just detail targets.
const assert=require('node:assert/strict');
const D=require('./directions'), R=require('./rig'), P=require('./pointing');
const M=require('./motion'), map=require('./map.json');
const {roomLevelBooks}=require('./levels');
const near=(a,b)=>assert(Math.abs(a-b)<1e-6,a+' differs from '+b);

function valid({face,eyes,joy}) {
  const {x,y,brow,warmth}=face;
  for(const v of [x,y])assert(Math.abs(v)<=1);
  for(const v of [brow,warmth,eyes,joy])assert(v>=0 && v<=1);
  assert(eyes>=joy);
}

function sightline(pose,aspect) {
  const head=pose.get('Gaze'), {goal,camera}=pose.point;
  const pos=R.add(head.p,R.rotate(head.q,[0,.048,.073]));
  const eye=P.project(D.projection(camera,aspect),R.add(pos,[0,.005,0]));
  return Math.sign(goal[1]-eye[1]);
}

let views=0, changes=0, reversals=0;
for(const [key,shelf] of Object.entries(map.shelves)){
  const target=D.locate(map,{type:key==='PC横'?'pcside':'normal',groupSort:key});
  const plan=M.plan(target.path,target.yaw,.225);
  const rows=roomLevelBooks(map,target,{sections:[]},D.locate).map(r=>r.scene);
  assert.equal(rows.length,shelf.levels.length);
  for(let i=0;i<plan.end*60;i++)valid(plan.sample(i/60));
  assert(plan.sample(plan.apex).face.warmth>.95);
  assert(plan.sample(plan.land+.11).eyes<.01);
  assert(plan.sample(plan.turnEnd-.09).face.brow>.45);
  if(Math.abs(plan.delta)>.1){
    assert(Math.sign(plan.sample(plan.walkEnd-.094).face.x)===Math.sign(plan.delta));
  }
  for(const aspect of [.43,.64,1,1.16,1.6,2.4]){
    const camera=D.view(target,'shelf',aspect);
    const at=(r,t,previous)=>P.point(r,plan,camera,aspect,t,{directory:true,previous});
    for(const [i,row] of rows.entries()){
      assert.equal(row.row,i+1);
      const first=at(row,.144);
      assert(first.face.x>.45 && first.eyes===0);
      assert(first.point.state.look<.02 && first.point.state.reach===0);
      assert(at(row,.354).face.warmth<.1);
      const meet=at(row,1.206);
      assert(meet.face.x<-.17 && meet.eyes===0 && meet.point.state.look>.2);
      const happy=at(row,1.51);
      assert(happy.face.warmth>.95 && happy.joy>.99);
      const settled=at(row,P.duration);
      for(const p of [first,meet,happy,settled])valid(p);
      near(settled.face.x,0);near(settled.face.y,0);near(settled.eyes,0);
      const directory=at(row,.86);
      const detail=P.perform(row,plan,plan.land+.53+.86,aspect).pose;
      for(const pose of [directory,detail]){
        valid(pose);
        assert(pose.face.x>.35 && pose.eyes===0);
        assert.equal(Math.sign(pose.face.y),sightline(pose,aspect));
        views++;
      }
      if(Math.sign(directory.face.y)!==Math.sign(detail.face.y))reversals++;
    }
  }

  // Retarget during a saccade, mid-reach, at full extension or with eyes
  // closed. Preserve the whole visible pose, including the finger and light.
  const at=(r,t,previous)=>P.point(r,plan,D.view(r,'shelf',1),1,t,{directory:true,previous});
  for(const from of rows)for(const to of rows)if(from!==to){
    for(const time of [.085,.43,.831,1.52]){
      const a=at(from,time), b=at(to,0,a.point);
      for(const key in a.face)near(a.face[key],b.face[key]);
      near(a.eyes,b.eyes);near(a.joy,b.joy);
      near(a.point.state.reach,b.point.state.reach);
      assert(a.palette.every((v,i)=>Math.abs(v-b.palette[i])<1e-6),'retarget jumped at '+time);
      near(R.len(R.sub(a.point.hand.finger,b.point.hand.finger)),0);
      for(const k of [0,1]){
        near(a.point.origin[k],b.point.origin[k]);
        near(a.point.goal[k],b.point.goal[k]);
      }
      const ack=at(to,1.18,a.point);
      const adjacent=Math.abs(to.row-from.row)===1;
      assert.equal(ack.eyes<.01,adjacent);
      assert(ack.face.warmth>.74 && ack.face.warmth<=(adjacent?.8:1));
      const end=at(to,P.duration,a.point),rest=at(to,P.duration);
      for(const key in rest.face)near(end.face[key],rest.face[key]);
      changes++;
    }
  }
}
assert.equal(views,57*6*2);
assert(reversals>0);
console.log('Gaze OK:',views,'projected views,',reversals,'height reversals,',changes,'interrupted gestures');
