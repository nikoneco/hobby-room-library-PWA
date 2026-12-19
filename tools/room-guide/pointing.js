// A presentation shot for the shelf cutaway. The reader and the cabinet
// each have an orthographic camera. Their projections meet at the active
// shelf edge, even for the PC drawers (the actual aisle ends beside them).
const LibraryPoint = ((R,D) => {
  const {sin,cos,max,atan2}=Math;
  const {add,scale,rotate,rot,mul}=R;
  const {mix,phase,clamp}=D;
  const pulse=(t,center,width)=>Math.exp(-(((t-center)/width)**2));
  const right=yaw=>[cos(yaw),0,-sin(yaw)];
  const project=(m,[x,y,z])=>[
    x*m[0]+y*m[4]+z*m[8]+m[12],
    x*m[1]+y*m[5]+z*m[9]+m[13]
  ];
  function mark(target) {
    const [nx,nz]=target.direction;
    const w=target.shelf.size_mm[0]/2000;
    return add(target.point,[-nz*w+nx*.023,0,nx*w+nz*.023]);
  }

  // Dolly out for the presentation, then in to the book. Keep the target
  // and her face inside the stage, clear of the top left status label.
  function framing(target,aspect) {
    const height=target.point[1], width=target.shelf.size_mm[0]*.001;
    const span=max(1.11,height+ .36,width/(.435*aspect));
    const pitch=.135;
    const y=clamp((height-.18)/1.5);
    const [x,,z]=add(mark(target),scale(right(target.yaw),-.026*aspect*span));
    return {x,y:height+(.303-.572*y)*span/cos(pitch),z,span,pitch,yaw:target.yaw,cut:1};
  }

  function stage(target,camera,aspect,directory) {
    const goal=project(D.projection(camera,aspect),mark(target));
    const limit=(goal[0]+1)/2;
    const span=max(directory?1.37:1.08,.63/((limit-.018)*aspect));
    const u=limit-.337/(span*aspect);
    const pos=target.path.at(-1);
    const pitch=.133;
    const [x,,z]=add(pos,scale(right(target.yaw),(.5-u)*aspect*span));
    // On tall screens the reader is smaller. Align her feet with the
    // shelves instead of making her point up at a bottom drawer. Keep a
    // single anchor for the directory so changing rows never moves her feet.
    let floor;
    if (directory) {
      const point=target.shelf.levels.at(-1).glb_position;
      const bottom=project(D.projection(camera,aspect),mark({...target,point}));
      floor=Math.min(.383,.212/span-.5*bottom[1]);
    } else {
      const height=target.point[1];
      floor=Math.min(.405,(.122+.26*height)/span-.5*goal[1]+.72*phase(height,.46,1.25));
    }
    const y=pos[1]+floor*span/cos(pitch);
    const actor={x,y,z,pitch,yaw:target.yaw,span,cut:1};
    // The same drawer may be above eye level in the directory and below
    // it in the close-up. Use the mark on screen for both performances.
    const eye=project(D.projection(actor,aspect),add(pos,[0,.456,0]));
    const elevation=sin(atan2(goal[1]-eye[1],(goal[0]-eye[0])*aspect));
    return {goal,camera:actor,elevation};
  }

  // Stagger the action. Eyes lead the turn, the book is gathered in,
  // then the elbow opens and the last joint of the finger straightens.
  function channels(level,elevation,cue) {
    const {time,t,previous,release,nearby}=cue;
    const high=clamp((level-.49)/1.06), low=clamp((.55-level)/.37);
    const f=(a,b)=>phase(t,a,b);
    const reach=f(.16,.83);
    const peak=pulse(t,.84,.094);
    const check=f(1.121,1.476);
    const linger=1-check*.91;
    // A small outward preparation, a quick lift, then a softer rebound.
    // The ear facing the shelf leads, the other reacts to the arriving star.
    const flick=beat=>pulse(t,beat,.081)-.37*pulse(t,beat-.096,.067)-.31*pulse(t,beat+.128,.092);
    const g={
      look:(.427-.092*Math.abs(elevation))*f(.103,.461)*linger,
      nod:(.069-.312*elevation)*f(.119,.524)*linger-.035*peak+(nearby ? .044 : .079)*pulse(t,1.502,.108),
      tilt:(-.036+.104*elevation)*f(.157,.54)*linger+.041*check,
      turn:(.17+.08*low)*f(.125,.62)-.118*check,
      shift:(.015-.013*high)*f(.14,.64)-.005*pulse(t,.21,.12),
      lean:(-.057-.066*low+.166*high)*f(.13,.67),
      bend:(.245*low-.065*high)*f(.13,.69),
      lift:(-.035*low+.004*high)*reach-.009*pulse(t,.224,.105)+.003*peak,
      hug:f(.045,.37),
      hair:.245*f(.145,.61)-.155*f(1.18,1.6),
      tail:.214*f(.21,.73)-.139*f(1.25,1.71),
      sway:-.084*pulse(t,.425,.16)+.048*pulse(t,.682,.153)+.06*pulse(t,1.47,.21),
      hem:.054*pulse(t,.285,.14)-.03*pulse(t,.577,.137)+.03*low*reach,
      nearEar:.282*flick(.343)+.097*flick(1.087),
      farEar:.082*flick(.436)+.224*flick(1.191),
      smile:nearby?0:f(1.376,1.481)*(1-f(1.6,1.742)),
      elbow:f(.135,.694), fore:f(.248,.771), hand:f(.31,.829),
      base:f(.465,.786), tip:f(.539,.838), arc:sin(Math.PI*f(.17,.76)),
      reach, level
    };
    for (const key in g) {
      const gaze=['look','tilt','nod','nearEar','farEar'].includes(key);
      const late=['tip','hand','tail','hair'].includes(key);
      if (previous) {
        const blend=key==='smile'?phase(time,0,.133)
          :gaze?phase(time,.062,.307):late?phase(time,.09,.52):phase(time,.046,.425);
        g[key]=mix(previous.state[key],g[key],blend);
      }
      if (key!=='level') {
        const close=key==='tip'||key==='base';
        const drawBack=key==='hand'||key==='fore';
        g[key]*=1-(close?phase(release,0,.55):drawBack?phase(release,.02,.91):release);
      }
    }
    return g;
  }

  // Fixate the new mark while the head is still, settle as the neck turns,
  // then meet the visitor's eyes before the cheeks rise. On interruption,
  // resume from the expression actually drawn, even halfway through a smile.
  function attention(pose,layout,aspect,cue) {
    const {time,t,previous,release,nearby}=cue;
    const f=(a,b)=>phase(t,a,b);
    const head=pose.get('Gaze');
    const center=add(head.p,rotate(head.q,[0,.048,.073]));
    const eye=project(D.projection(layout.camera,aspect),add(center,[0,.005,0]));
    const angle=atan2(layout.goal[1]-eye[1],(layout.goal[0]-eye[0])*aspect);
    const seek=f(.014,.141)*(1-f(1.04,1.196));
    const hold=seek*(1-.19*f(.194,.52)+.086*pulse(t,.987,.112));
    const contact=f(1.053,1.194)*(1-f(1.224,1.492));
    const beam=f(1.163,1.466)*(1-f(1.574,1.91));
    const notice=previous ? .53*pulse(time,.199,.13) : .82*pulse(t,.21,.152);
    const face={
      x:(.465+.52*cos(angle))*hold-.244*contact,
      y:sin(angle)*hold-.168*layout.elevation*contact,
      brow:notice+.37*pulse(t,.986,.119)+.52*pulse(t,1.264,.128)+.25*beam,
      warmth:.29-.249*f(.034,.33)+.256*f(.787,1.09)+.102*f(1.15,1.389)+(nearby ? .388 : .601)*beam
    };
    const start=previous?.face || pose.face;
    for(const key in face){
      const eyes=key==='x'||key==='y';
      const blend=previous ? phase(time,0,eyes ? .127 : .274) : f(-.075,.012);
      face[key]=mix(mix(start[key],face[key],blend),pose.face[key],release);
    }
    return face;
  }

  function arm(pose,g,goal,cam,aspect) {
    const yaw=cam.yaw, atlas=pose.get('Atlas');
    const base=rot(0,yaw);
    const shoulder=add(atlas.p,rotate(atlas.q,[.046,-.016,-.001]));
    const root=add(shoulder,rotate(base,[.009*g.elbow,.008*g.reach,.020*g.elbow]));
    const m=D.projection(cam,aspect);
    // In the camera's vertical plane, compensate for pitch and for the
    // hand's depth. The pointing axis is solved again at the first knuckle.
    const angleFrom=p=>{
      const [u,v]=project(m,add(p,[0,.005,0]));
      return atan2((goal[1]-v)/cos(cam.pitch),(goal[0]-u)*aspect);
    };
    const atan=angleFrom(root);
    // Start in book space. Unwind the shoulder as the hand clears the spine.
    let offset=mul(R.inverse(base),atlas.q);
    if(offset[3]<0)offset=offset.map(n=>-n);
    const local=(a,e,t)=>{
      const q=R.norm(offset.map((n,i)=>mix(n,i===3?1:0,t)));
      return mul(mul(base,q),rot(0,mix(a[0],e[0],t),mix(a[1],e[1],t)));
    };
    const bearing=atan*.48-.32;
    const upper=local([-.772,-1.134],[-.405-.49*g.bend,bearing],g.elbow);
    const elbow=add(root,rotate(upper,[.072,0,0]));
    const angle=angleFrom(elbow);
    const lower=local([-2.47,-.292],[-.156-.44*g.bend,angle+.024-.34*clamp(angle)],g.fore);
    const wrist=add(elbow,rotate(lower,[.070,0,0]));
    const aim=angleFrom(wrist);
    const palm=local([-2.602,.099-.36*g.arc],[0,aim-.118],g.hand);
    const knuckle=add(wrist,rotate(palm,[.018,.007,0]));
    const direction=angleFrom(knuckle);
    const index=mul(base,rot(0,mix(-2.6,0,g.hand),
      mix(-1.21-.35*g.arc,direction,g.base)));
    const distal=add(knuckle,rotate(index,[.013,0,0]));
    const tip=mul(index,rot(0,0,-1.6*(1-g.tip)));
    const finger=add(distal,rotate(tip,[.0142,0,0]));
    const palette=new Float32Array(5*12);
    for(const [i,[p,q]] of [[root,upper],[elbow,lower],[wrist,palm],[knuckle,index],[distal,tip]].entries()){
      const [x,y,z,w]=q;
      palette.set([1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),p[0],
        2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),p[1],
        2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y),p[2]],i*12);
    }
    return {palette,root,elbow,wrist,knuckle,distal,finger};
  }

  function point(target,plan,camera,aspect,time,options={}) {
    const {directory,previous,release=0,from,spread=1}=options;
    const layout=stage(target,camera,aspect,directory);
    const cam=from?D.tween(from,layout.camera,spread):layout.camera;
    // A one-row correction gets a smaller open-eyed acknowledgement.
    const nearby=!!previous && Math.abs(target.row-previous.row)===1;
    const cue={time,t:previous ? time+.33 : time,previous,release,nearby};
    const state=channels(target.point[1],layout.elevation,cue);
    const pose=plan.sample(options.walkTime??plan.end,state);
    pose.face=attention(pose,layout,aspect,cue);
    const goal=layout.goal;
    if(previous){
      const turn=phase(time,.06,.51);
      goal[0]=mix(previous.goal[0],goal[0],turn);
      goal[1]=mix(previous.goal[1],goal[1],turn);
    }
    const hand=arm(pose,state,goal,cam,aspect);
    const origin=project(D.projection(cam,aspect),add(hand.finger,[0,.005,0]));
    const beam=phase(time,previous?.47:.79,previous?.77:1.11);
    const spark=pulse(time,previous?.77:1.11,.127);
    pose.point={state,goal,camera:cam,origin,hand,beam,spark,spread,
      row:target.row,face:pose.face,glow:options.glow??1};
    return pose;
  }

  // Start at the exact landing close-up used by the v07 walk.
  const afterLanding=3.91;
  function perform(target,plan,time,aspect) {
    const t=time-plan.land;
    if(!target.level || t<.32)return D.performance(target,plan,time,aspect);
    const close=D.performance(target,plan,plan.land+.32,aspect).camera;
    const spread=phase(t,.32,1.32), zoom=phase(t,2.87,afterLanding);
    const frame=framing(target,aspect);
    const camera=D.tween(D.tween(close,frame,spread),D.view(target,'row',aspect),zoom);
    const actor=1-phase(t,2.88,3.55);
    const pose=point(target,plan,frame,aspect,t-.53,{from:close,spread,
      glow:1-phase(t,2.63,2.88),release:phase(t,2.856,3.59),walkTime:time});
    return {camera,pose,progress:1,light:phase(t,1.18,1.655),actor};
  }

  return {perform,point,afterLanding,framing,mark,project,duration:1.93};
})(typeof module!=='undefined'?require('./rig'):LibraryRig,
   typeof module!=='undefined'?require('./directions'):LibraryDirections);
if(typeof module!=='undefined')module.exports=LibraryPoint;
