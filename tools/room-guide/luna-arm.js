// Apply only the v13 left arm. The existing map owns gaze, motion, camera and timing.
// Input rotations are rest-space deformations (rig.js), not GLB joint-local TRS.
function createLunaArm(R,D,keys) {
  const {add,scale,rotate,mul,norm,unit,cross,dot,clamp,soft}=R;
  const joints=R.bones.slice(29).map(b=>b.name);
  if(joints.length!==17 || joints[0]!=='Shoulder.L' || joints[5]!=='Index2.L')
    throw Error('Append Luna v13 joints 29…45 to rig.js first');
  const X=[1,0,0], shoe=[0,.005,0];
  const mix=(a,b,t)=>a.map((x,i)=>x+t*(b[i]-x));
  const blend=(a,b,t)=>norm(mix(a,a.reduce((s,v,i)=>s+v*b[i],0)<0?b.map(v=>-v):b,t));
  const quat=(row,i)=>norm(row.slice(i,i+4));
  // The map already eases reach. Spend more of each short cue on turning the palm
  // and opening the fingers, while fitting the still lead and tail into less time.
  const times=keys.map(([frame])=>{
    const t=frame/94;
    return D.ease(t+.57*(t*t*(3-2*t)-t));
  });
  function sample(reach,slope) {
    const i=times.findIndex(t=>t>=reach),a=keys[Math.max(0,i-1)],b=keys[i];
    const dt=i?(reach-times[i-1])/(times[i]-times[i-1]):0;
    const lo=slope<0?1:2, f=slope<0?1+slope:slope;
    const pos=k=>mix(k[lo].slice(0,3),k[lo+1].slice(0,3),f);
    const offset=scale(mix(pos(a),pos(b),dt),1e-6);
    const local=joints.map((_,j)=>{
      const k=3+j*4;
      const pick=row=>j<4?blend(quat(row[lo],k),quat(row[lo+1],k),f):quat(row[4],(j-4)*4);
      return blend(pick(a),pick(b),dt);
    });
    return {offset,local,frame:a[0]+dt*(b[0]-a[0])};
  }
  return function applyLunaArm(pose,aspect) {
    const atlas=pose.get('Atlas'), point=pose.point;
    const reach=point?clamp(point.state.reach):0;
    let slope=0, project, turn, error;
    if(point){
      const m=D.projection(point.camera,aspect), goal=point.goal;
      const right=[m[0]*aspect,m[4]*aspect,m[8]*aspect], up=[m[1],m[5],m[9]];
      const axis=unit(cross(right,up));
      project=p=>[dot(right,add(p,shoe))/aspect+m[12],dot(up,add(p,shoe))+m[13]];
      // Rotate about the line of sight. This preserves depth and forearm roll.
      error=(p,q)=>{
        const [x,y]=project(p), dx=(goal[0]-x)*aspect, dy=goal[1]-y;
        const v=rotate(q,X), u=dot(v,right), w=dot(v,up);
        return Math.atan2(u*dy-w*dx,u*dx+w*dy);
      };
      const angle=error(atlas.p,atlas.q);
      slope=clamp(angle/(angle<0 ? .62 : .89),-1,1);
      turn=(q,theta)=>mul([...scale(axis,Math.sin(theta/2)),Math.cos(theta/2)],q);
    }
    const {offset,local,frame}=sample(reach,slope);
    pose.worldAt(joints[0],mul(atlas.q,local[0]),add(atlas.p,rotate(atlas.q,offset)));
    for(let j=1;j<=3;j++)pose.set(joints[j],local[j]);
    const settle=soft(62,94,frame);
    if(settle>0){
      const palm=pose.get('Hand.L');
      const residual=settle*error(palm.p,palm.q);
      // Leave a small gap under the ribbon at the highest shelves. The wrist and
      // index compensate below, so the projected fingertip still points at the shelf.
      const high=soft(.67,1.10,error(atlas.p,atlas.q))*soft(.84,1.43,point.state.level);
      const dip=settle*high*clamp(.063*point.camera.span,.16,.30);
      pose.worldAt(joints[1],turn(pose.get(joints[1]).q,residual*.24-dip));
      const fore=pose.get(joints[2]);
      pose.worldAt(joints[2],turn(fore.q,residual*.56-dip));
      pose.set(joints[3],local[3]);
      const wrist=pose.get(joints[3]);
      pose.worldAt(joints[3],turn(wrist.q,settle*error(wrist.p,wrist.q)*.87));
    }
    for(let j=4;j<joints.length;j++)pose.set(joints[j],local[j]);
    if(!point)return pose;
    if(settle>0){
      const knuckle=pose.get('Index1.L'), palm=pose.get('Hand.L').q;
      const aim=turn(palm,error(knuckle.p,palm));
      pose.worldAt('Index1.L',blend(knuckle.q,aim,settle));
      pose.set('Index2.L',blend(local[5],R.identity,settle));
    }
    // Equivalent to the GLB's non-skinned IndexTip.L marker in deformation space.
    const distal=pose.get('Index2.L');
    const finger=add(distal.p,rotate(distal.q,[.0142,0,0]));
    const [root,elbow,wrist,knuckle]=joints.slice(1,5).map(name=>pose.get(name).p);
    point.hand={root,elbow,wrist,knuckle,distal:distal.p,finger};
    point.origin=project(finger);
    return pose;
  };
}

// Luna v13. Apply once per fresh pose after the guide arm.
function adjustHair(pose,R){
  const g=pose.point?.state;
  const reach=g?.reach||0,lead=Math.max(reach,g?.hug||0);
  const high=reach*R.soft(.91,1.50,g?.level||0);
  const low=reach*R.soft(.68,.24,g?.level||0);
  const d=Math.PI/180;
  const add=(name,p,y=0,r=0)=>pose.set(name,R.mul(pose.local[R.index[name]].q,R.rot(p*d,y*d,r*d)));
  add('Temple.R',7*lead,0,-10.9-1.6*lead);
  add('Temple.L',6.5+11.5*lead+5*reach+6*low,0,5*(1-lead)-6*high);
  add('Tassel',11*reach,0,-11*reach-16*high);
  // Open space above the cuffs, then let the lower lengths fall back down.
  // Refresh each tip after the parent rotation, keeping its local swing.
  const lift=6.33-1.98*reach+2*low;
  add('Mantle',lift);
  for(const side of ['','.L','.R']){
    add('Wave'+side,-.85*lift+(side==='.L'?11*reach+4*low:0));
    add('Tip'+side,0);
  }
  return pose;
}

// Complete each newly sampled pose exactly once, including walking and idle.
// The arm projects the fingertip with the shoe offset already included.
const finishLunaPose = ((R,D,keys) => {
  const applyArm=createLunaArm(R,D,keys);
  return (pose,aspect)=>{
    applyArm(pose,aspect);
    return adjustHair(pose,R);
  };
})(typeof module!=='undefined'?require('./rig'):LibraryRig,
   typeof module!=='undefined'?require('./directions'):LibraryDirections,
   typeof module!=='undefined'?require('./luna-arm-keys'):LunaArmKeys);
if(typeof module!=='undefined')module.exports=finishLunaPose;
