// Bind space: metres, +Y up, +Z forward, +X on the reader's left.
// Poses and exported actions use the same parent-local rotations and offsets.
const LibraryRig = (() => {
  const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const scale=(a,f)=>[a[0]*f,a[1]*f,a[2]*f];
  const len=a=>Math.hypot(...a);
  const unit=a=>scale(a,1/(len(a)||1));
  const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm=a=>{const d=Math.hypot(...a)||1;return a.map(v=>v/d)};
  const inverse=([x,y,z,w])=>[-x,-y,-z,w];
  const rotate=(q,a)=>{const k=scale(cross(q,a),2);return add(add(a,scale(k,q[3])),cross(q,k))};
  const mul=([x,y,z,w],[i,j,k,l])=>[w*i+x*l+y*k-z*j,w*j+y*l+z*i-x*k,w*k+z*l+x*j-y*i,w*l-x*i-y*j-z*k];
  const axis=(i,angle)=>{const q=[0,0,0,Math.cos(angle/2)];q[i]=Math.sin(angle/2);return q};
  const rot=(pitch=0,yaw=0,roll=0)=>mul(axis(1,yaw),mul(axis(0,pitch),axis(2,roll)));
  const aim=(a,b)=>norm([...cross(a,b),len(a)*len(b)+dot(a,b)]);
  const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
  const soft=(a,b,t)=>{const u=clamp((t-a)/(b-a));return u*u*(3-2*u)};
  const zero=[0,0,0],identity=[0,0,0,1];
  const bones=[],index={};
  function bone(name,parent,x,y,z){
    const at=[x,y,z],ref=bones[index[parent]];
    index[name]=bones.length;
    bones.push({name,at,parent:ref?index[parent]:-1,t:sub(at,ref?.at||zero)});
  }
  bone('Travel',null,0,0,0);
  bone('Hips','Travel',0,.287,0);
  bone('Chest','Hips',0,.305,0);
  bone('Gaze','Chest',0,.396,-.0015);
  bone('Atlas','Chest',0,.375,.0036);
  bone('Mantle','Gaze',.007,.518,-.053);
  for (const s of [-1,1]){
    const f=s===1?'.L':'.R';
    bone('Thigh'+f,'Hips',s*.031,.2295,0);
    bone('Shin'+f,'Thigh'+f,s*.0328,.1302,0);
    bone('Shoe'+f,'Shin'+f,s*.03465,.0311,0);
    bone('Ear'+f,'Gaze',s*.109,.592,-.012);
    bone('Temple'+f,'Gaze',s*.123,.447,.045);
    bone('Wave'+f,'Mantle',s*.14,.389,-.042);
    bone('Tip'+f,'Wave'+f,s*.172,.234,-.046);
  }
  bone('Wave','Mantle',0,.393,-.102);
  bone('Tip','Wave',0,.24,-.139);
  bone('Skirt','Hips',0,.278,0);
  for (const f of ['Front','Back','Left','Right']) bone('Hem.'+f,'Skirt',0,.254,0);
  bone('Charms','Hips',.045,.284,.048);
  bone('Tassel','Gaze',.151,.492,.066);

  // Weights follow the volume instead of topology. Lace, embroidery, painted
  // strokes and the spline tips therefore follow the same fabric or lock.
  function bind(name,[x,y,z]) {
    const id=Number(name.slice(0,2)), side=x>0?'.L':'.R';
    const weights=[];
    const use=(name,w=1)=>{if(w>1e-7)weights.push([index[name],w])};
    const pair=(a,b,r)=>{use(a,1-r);use(b,r)};
    if(id===20)pair('Shin'+side,'Thigh'+side,soft(.112,.161,y));
    else if(id===21)use('Shoe'+side);
    else if(id>=15&&id<=17){
      const amount=soft(.279,.098,y);
      const horizontal=Math.abs(x)/(Math.abs(x)+1.18*Math.abs(z)+1e-7);
      use('Skirt',1-amount);
      use(x>0?'Hem.Left':'Hem.Right',amount*horizontal);
      use(z>0?'Hem.Front':'Hem.Back',amount*(1-horizontal));
    } else if(id===18||id===19)pair('Hips','Charms',soft(.279,.22,y)*(id===18?.6:1));
    else if([30,31,36].includes(id))use('Atlas');
    else if([12,13,14,26,37,39].includes(id))use('Chest');
    else if(id===7)pair('Gaze','Ear'+side,soft(.573,.671,y));
    else if(id===8)pair('Gaze','Tassel',soft(.492,.405,y));
    else if([53,54,63].includes(id))pair('Gaze','Temple'+side,soft(.481,.253,y));
    else if((id>=40&&id<=49)||[57,59,60,61].includes(id)){
      const down=soft(.478,.309,y), ends=soft(.287,.105,y);
      const outer=soft(.037,.166,Math.abs(x-.008)-Math.max(0,-z-.08)*.26);
      // At any height at most two longitudinal stations and two strips mix.
      use('Gaze', (1-down)*soft(.424,.582,y));
      use('Mantle',(1-down)*(1-soft(.424,.582,y)));
      use('Wave',down*(1-ends)*(1-outer));use('Wave'+side,down*(1-ends)*outer);
      use('Tip',ends*(1-outer));use('Tip'+side,ends*outer);
    } else use('Gaze');
    if(weights.length>4 || weights.some(w=>w[0]==null))throw new Error('Bad skin '+name);
    return weights;
  }

  function pose(){
    const world=[],local=[],palette=new Float32Array(12*bones.length);
    function set(name,q=identity,offset=zero){
      const i=index[name],bone=bones[i],parent=world[bone.parent],t=add(bone.t,offset);
      local[i]={q,t};
      const p=parent?add(parent.p,rotate(parent.q,t)):t;
      const r=parent?mul(parent.q,q):q;
      world[i]={q:r,p};
      const [x,y,z,w]=r,[dx,dy,dz]=sub(p,rotate(r,bone.at));
      palette.set([1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),dx,
        2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),dy,
        2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y),dz],i*12);
    }
    function worldAt(name,q,p) {
      const b=bones[index[name]],parent=world[b.parent],inv=inverse(parent.q);
      set(name,mul(inv,q),p?sub(rotate(inv,sub(p,parent.p)),b.t):zero);
    }
    return {world,local,palette,set,worldAt,get:name=>world[index[name]]};
  }
  return {bones,index,bind,pose,zero,identity,add,sub,scale,unit,dot,cross,len,norm,
    inverse,rotate,mul,axis,rot,aim,clamp,soft};
})();
if(typeof module!=='undefined')module.exports=LibraryRig;

;
// A distance-based gait. No frame history is required to scrub, skip or replay.
const LibraryMotion = (R => {
  const {add,sub,scale,unit,len,dot,inverse,rotate,mul,rot,aim,soft,clamp}=R;
  const {PI,sin,cos,abs,round,ceil,min,max,atan2}=Math;
  const mix=(a,b,t)=>a+(b-a)*t;
  const lerp=(a,b,t)=>add(a,scale(sub(b,a),t));
  const ease=t=>t*t*t*(10+t*(6*t-15));
  const phase=(a,b,t)=>ease(clamp((t-a)/(b-a)));
  const pulse=(t,c,h)=>Math.exp(-Math.pow((t-c)/h,2));
  const angle=(a,b)=>atan2(sin(b-a),cos(b-a));
  const heading=(a,b)=>atan2(b[0]-a[0],b[2]-a[2]);
  const turn=(v,yaw)=>[v[0]*cos(yaw)+v[2]*sin(yaw),v[1],v[2]*cos(yaw)-v[0]*sin(yaw)];
  const clock=120;

  // Round only a few centimetres around each corner. Reparameterize by the
  // length of the rounded line so extra survey points do not change the pace.
  function pathFor(points) {
    const d=[0],p=[points[0]];
    function put(v){
      const step=len(sub(v,p.at(-1)));
      if(step>1e-7){p.push(v);d.push(d.at(-1)+step);}
    }
    for(let i=1;i<points.length-1;i++){
      const c=points[i],u=sub(points[i-1],c),v=sub(points[i+1],c);
      const r=min(.064,len(u)*.33,len(v)*.33);
      const a=add(c,scale(unit(u),r)),b=add(c,scale(unit(v),r));
      put(a);
      for(let j=1;j<=12;j++){
        const t=j/12;
        put(lerp(lerp(a,c,t),lerp(c,b,t),t));
      }
    }
    put(points.at(-1));
    const length=d.at(-1);
    const point=s=>{
      if(s<=0)return p[0];
      if(s>=length)return p.at(-1);
      let lo=0,hi=d.length-1;
      while(hi-lo>1){
        const k=(lo+hi)>>1;
        if(d[k]<s)lo=k;else hi=k;
      }
      return lerp(p[lo],p[hi],(s-d[lo])/(d[hi]-d[lo]));
    };
    const dirs=[];
    const count=ceil(length/.012);
    for(let i=0;i<=count;i++){
      const s=length*i/count;
      const a=heading(point(s-.117),point(s+.117));
      dirs.push(i?dirs.at(-1)+angle(dirs.at(-1),a):a);
    }
    const direction=s=>{
      const k=clamp(s/length)*count,i=min(count-1,Math.floor(k));
      return mix(dirs[i],dirs[i+1],k-i);
    };
    return {length,point,direction};
  }
  const demo=[[-1.10,0,.40],[-.64,0,.38],[-.29,0,.26],[0,0,0]];
  function plan(points=demo, facing=0, gaze=.085, initialYaw) {
    const path=pathFor(points),L=path.length;
    const count=max(3,round(L/.162)),stride=L/count;
    const entry=path.direction(0);
    const pivot=initialYaw===undefined ? 0 : angle(initialYaw,entry);
    const pivots=abs(pivot)>.04 ? ceil(abs(pivot)/.79)+1 : 0;
    const step=.265, begin=.22+.15*pivots, walkEnd=begin+(count+1)*step;
    const incoming=path.direction(L),delta=angle(incoming,facing);
    const turnCount=max(2,ceil(abs(delta)/.76)+1);
    const turnTime=.165*turnCount+.09,turnEnd=walkEnd+turnTime;
    const takeoff=turnEnd+.355, air=.326, apex=takeoff+air/2, land=takeoff+air;
    const end=land+.86;
    const feet={'-1':[],1:[]};
    function at(s,a,f){
      return {pos:add(path.point(s),turn([.03465*f,0,0],a)),yaw:a};
    }
    const startFoot=f=>at(0,entry-pivot,f);
    const first=(count%2===0?1:-1)*(delta>0?-1:1);
    for(let i=0;i<pivots;i++){
      const f=(i%2?-1:1)*Math.sign(pivot),list=feet[f];
      const yaw=entry-pivot*(1-min(1,(i+1)/(pivots-1)));
      list.push({t:.045+i*.15,dt:.147,from:list.at(-1)?.to||startFoot(f),to:at(0,yaw,f),size:.42,pivot:true});
    }
    for(let n=0;n<=count;n++){
      const f=(n%2?-1:1)*first,s=min(L,(n+1)*stride);
      const list=feet[f];
      list.push({t:begin+n*step,dt:step*.93,from:list.at(-1)?.to||startFoot(f),
        to:at(s,path.direction(s),f),size:n===0||n===count?.74:1});
    }
    for(let i=0;i<turnCount;i++){
      const f=(i%2?-1:1)*(delta>0?1:-1), list=feet[f];
      const rotFrac=min(1,(i+1)/(turnCount-1));
      list.push({t:walkEnd+.018+i*.165,dt:.155,from:list.at(-1).to,
        to:at(L,incoming+delta*rotFrac,f),size:.42,pivot:true});
    }

    // One foot bears the weight while the other passes through. Contact
    // locations remain fixed in world space, including on the turn.
    function foot(t,f) {
      let to=startFoot(f), height=0, pitch=0, roll=0, support=true;
      for(const move of feet[f]){
        if(t<move.t)break;
        to=move.to;
        if(t>=move.t+move.dt)continue;
        const u=(t-move.t)/move.dt;
        const k=phase(.035,.96,u),bow=sin(PI*u)**2;
        const yaw=mix(move.from.yaw,to.yaw,k);
        const outside=f*(move.pivot?.011:.0055)*bow;
        to={pos:add(lerp(move.from.pos,to.pos,k),turn([outside,0,0],yaw)),yaw};
        pitch=move.size*(.365*pulse(u,.26,.20)-.155*pulse(u,.776,.158))*soft(0,.12,u)*soft(1,.94,u);
        height=.036*move.size*sin(PI*clamp((u-.073)/.846))**2;
        roll=f*.038*bow;
        support=false;break;
      }
      // Heel rises around the toe on push-off. In the air the rear leg folds
      // first, the front follows through; the soles level out before impact.
      const flight=clamp((t-takeoff)/air), airborne=sin(PI*flight)**2;
      const hop=4*.109*flight*(1-flight);
      pitch+=.255*phase(takeoff-.085,takeoff+.042,t)*(1-phase(land-.12,land,t));
      pitch+=airborne*(f>0?.38:.02);
      roll+=airborne*f*.086;
      const tip=pitch>0?.0592:-.0238;
      const lift=tip*sin(pitch)+.021*abs(sin(roll));
      const relative=turn([f*.009*airborne,hop+height+lift,
        (f>0?-.048:.018)*airborne+tip*(1-cos(pitch))],to.yaw);
      const pos=add(to.pos,relative),q=rot(pitch,to.yaw+f*.105*airborne,roll);
      const ankle=add(pos,rotate(q,[0,.0311,0]));
      // At touchdown sin(PI) is not exactly zero on floating-point hardware.
      return {ankle,pos,q,pitch,support:support && !hop && abs(pitch)<1e-12};
    }

    function body(t) {
      const u=clamp((t-begin)/step,0,count+1);
      const s=stride*(u<1?.5*u*u:u>count?count-.5*(count+1-u)**2:u-.5);
      const w=soft(0,.85,u)*soft(count+1,count+.15,u);
      const wave=PI*u, sway=first*cos(wave),load=first*sin(wave);
      const beat=.5-.5*cos(2*wave);
      const angleAt=path.direction(s);
      const y=angleAt+delta*phase(walkEnd,turnEnd,t)-pivot*(1-phase(0,begin-.1,t));
      const corner=clamp(path.direction(s+.14)-path.direction(s-.07),-.92,.92)*w;
      const tf=clamp((t-walkEnd)/turnTime);
      const swivel=sin(PI*tf)**2;
      const glance=delta*(phase(walkEnd-.12,turnEnd-.082,t)-phase(walkEnd,turnEnd,t));
      const look=clamp(glance,-.58,.58)+corner*.38;
      const flight=clamp((t-takeoff)/air);
      const hop=4*.109*flight*(1-flight);
      const up=sin(PI*flight)**2;
      const prep=phase(takeoff-.305,takeoff-.104,t)*(1-phase(takeoff-.104,takeoff+.018,t));
      const landTime=t-land;
      const squat=phase(-.009,.093,landTime)*(1-phase(.093,.305,landTime));
      const rise=pulse(landTime,.337,.1);
      const settle=pulse(landTime,.52,.11);
      const crouch=prep+.97*squat;
      const carry=sin(2*PI*t*.61)*.0017;
      const weight=-load*w*.0105 + .006*swivel*sin(PI*turnCount*tf)*Math.sign(delta);
      const dy=.0102*beat*w-.004*(w+swivel)+.004*swivel*sin(turnCount*PI*tf)**2+
        hop-.027*crouch+.0055*rise-.002*settle+carry;
      const pitch=.058*w+.145*crouch-.095*up+.027*swivel;
      const hipTurn=.081*sway*w;
      const bank=.035*w*load-.053*corner;
      const nod=.037*w*sin(wave*2-.68)+.13*prep-.062*up+.155*pulse(landTime,.145,.10)-.044*rise;
      const invitation=soft(turnEnd-.35,turnEnd+.105,t);
      const tilt=.105*pulse(t,apex+.051,.195)+.078*phase(land+.15,land+.61,t);
      const headPitch=-.106+( .106-gaze)*invitation+nod;
      const headYaw=y+look-.045*sway*w+.035*sin(PI*tf)*Math.sign(delta);
      const chestYaw=y+look*.43-.082*sway*w;
      const headRoll=.037*load*w-.092*look+tilt+.018*sin(t*3);
      return {s,y,w,weight,dy,hop,up,crouch,rise,beat,load,sway,wave,pitch,bank,swivel,
        pos:path.point(s),hipYaw:y+hipTurn,chestYaw,headYaw,headRoll,headPitch};
    }

    // Fixed-rate damped followers. The hem and the three lengths of hair
    // have different masses. Precomputing these channels makes playback
    // independent of browser frame rate and makes reversing the scrubber safe.
    const tracks=[],followers={};
    function spring(k,target,freq,damping){
      if(!followers[k])followers[k]=[target,0];
      const a=followers[k],om=2*PI*freq;
      a[1]+=(om*om*(target-a[0])-2*om*damping*a[1])/clock;
      a[0]+=a[1]/clock;
      return a[0];
    }
    let prev=body(0);
    for(let i=0;i<=ceil((end+.08)*clock);i++){
      const b=body(i/clock);
      const velocity=clamp((b.headYaw-prev.headYaw)*clock,-6,6);
      const dx=clamp((b.weight-prev.weight)*clock,-.24,.24);
      const vertical=clamp((b.dy-prev.dy)*clock,-1.15,1.15);
      const tw=spring('tw',b.chestYaw,2.18,.79);
      const tail=spring('tail',tw,1.98,.73);
      const side=spring('side',-dx*.47-.023*velocity+.015*b.load*b.w,2.4,.63);
      const hem=spring('hem',b.hipYaw,2.41,.64);
      const flow=spring('flow',.064*b.w+.016*abs(velocity)-.137*vertical,2.61,.67);
      const flap=spring('flap',-.12*vertical+.063*b.crouch,3.4,.53);
      const drag=spring('drag',-.032*velocity-.41*dx,3.22,.66);
      tracks.push({tw,tail,side,flow,hem,flap,drag,
        follow:spring('follow',side,2.9,.62),
        tip:spring('tip',flow,2.35,.59),
        ripple:spring('ripple',flap,3.5,.57),
        ear:spring('ear',-.11*vertical,4,.49),
        fringe:spring('fringe',-dx*.55-.03*velocity,3.8,.67),
        jewel:spring('jewel',-dx*1.08-.064*velocity,3.18,.44)});
      prev=b;
    }
    function sample(t) {
      t=clamp(t,0,end);
      const b=body(t),r=R.pose(),a=Math.floor(t*clock),k=t*clock-a;
      const h={};
      for(const prop in tracks[a]) h[prop]=mix(tracks[a][prop],tracks[a+1][prop],k);
      r.set('Travel',rot(0,b.y),b.pos);
      r.set('Hips',rot(0,b.hipYaw-b.y,b.bank*.44),[b.weight,b.dy,0]);
      r.worldAt('Chest',rot(b.pitch,b.chestYaw,b.bank));
      r.worldAt('Gaze',rot(b.headPitch,b.headYaw,b.headRoll));
      const lift=.007*b.crouch+.006*b.up-.0027*b.w*sin(2*b.wave-.5);
      r.set('Atlas',rot(-.072*b.up-.02*b.crouch,.025*b.w*b.load,.046*b.up),[0,lift,b.crouch*.005]);
      const limbs=[];
      for(const f of [-1,1]){
        const suffix=f>0?'.L':'.R',footprint=foot(t,f);
        const target=footprint.ankle;
        const thigh='Thigh'+suffix,shin='Shin'+suffix;
        const bind=n=>R.bones[R.index[n]].t;
        const hip=add(r.get('Hips').p,rotate(r.get('Hips').q,bind(thigh)));
        const axis=unit(sub(target,hip)),length=len(sub(target,hip));
        const forward=turn([.082*f,0,1],b.y);
        const pole=unit(sub(forward,scale(axis,dot(axis,forward))));
        const knee=add(lerp(hip,target,.5),scale(pole,Math.sqrt(max(.00003,.111**2-(length*.5)**2))));
        const orient=(v,dir,yaw)=>mul(rot(0,yaw),aim(v,turn(dir,-yaw)));
        r.worldAt(thigh,orient(bind(shin),sub(knee,hip),b.y),hip);
        const shoe='Shoe'+suffix;
        r.worldAt(shin,orient(bind(shoe),sub(target,knee),b.y),knee);
        r.worldAt(shoe,footprint.q,target);
        limbs.push(footprint);
        const twitch=.125*pulse(t,land+.254+f*.033,.068)-.056*pulse(t,land+.35,.086);
        r.set('Ear'+suffix,rot(h.ear-.057*b.crouch,0,-f*(twitch+.058*b.up-.09*b.crouch)));
        r.set('Temple'+suffix,rot(-h.flap*.34-.019*b.w,.24*h.fringe,h.fringe*.5+f*.05*b.up));
      }
      // Long hair hangs under gravity when the face looks up. The side locks
      // have a shorter free length than the central back section.
      const yawLag=clamp(h.tw-b.headYaw,-.45,.45);
      r.worldAt('Mantle',rot(.012+h.flow*.14,b.headYaw+yawLag*.45,b.headRoll*.19+h.side*.29));
      for(const f of [-1,0,1]){
        const suffix=f>0?'.L':f<0?'.R':'';
        const trailing=clamp(h.tail-b.chestYaw,-.46,.46);
        const tilt=h.side*.43+.071*f*(b.up+.47*b.swivel)+f*.018*b.w*b.sway;
        r.set('Wave'+suffix,rot(h.flow*(f?.61:.73)+.024,h.side*.18+trailing*.32,tilt));
        r.set('Tip'+suffix,rot((h.tip-h.flow*.32)*.84+f*.021*b.w*b.load,
          trailing*.16,h.follow*.53+f*(.026*b.swivel+.105*h.tip)));
      }
      r.set('Skirt',rot(.02*b.w,clamp(h.hem-b.hipYaw,-.26,.26),h.drag*.29));
      const swish=.055*b.w*sin(b.wave-.78);
      const flare=h.flap*.86+.058*b.swivel+.032*b.w;
      r.set('Hem.Front',rot(-flare-.079*b.beat*b.w,0,h.drag*.41+swish*.37));
      r.set('Hem.Back',rot(flare+.026*b.w,0,h.drag*.47-swish*.47));
      for(const f of [-1,1])r.set('Hem.'+(f>0?'Left':'Right'),
        rot(f*swish*.85,0,h.drag*.43+f*(flare*.74+h.ripple*.31)));
      r.set('Charms',rot(-h.ripple*.55,0,h.jewel*.55));
      r.set('Tassel',rot(-h.ear,h.fringe*.58,h.jewel));
      const blink=(c,hold=0)=>phase(c-.071,c,t)*(1-phase(c+hold,c+hold+.104,t));
      const joy=blink(apex-.079,.18);
      const eyes=max(blink(walkEnd+.06),joy,walkEnd>3?blink(1.48):0,walkEnd>5?blink(3.84):0);
      return {...r,feet:limbs,time:t,center:b.pos,yaw:b.y,progress:b.s/L,hop:b.hop,eyes,joy};
    }
    return {sample,path,walkEnd,turnEnd,takeoff,apex,land,end,delta,count,turnCount,step,begin,
      marks:[['出発',0],['小走り',begin+step],['振り向き',walkEnd],['踏み切り',takeoff-.12],['ジャンプ',apex],['着地',land+.086],['余韻',end]]};
  }
  return {plan,pathFor,phase};
})(typeof module!=='undefined'?require('./rig'):LibraryRig);
if(typeof module!=='undefined')module.exports=LibraryMotion;

;
// Shelf identity comes from parseBookshelfPosition_ in the existing book detail.
const LibraryDirections = (() => {
  const clamp = v => Math.max(0, Math.min(1, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = t => t * t * t * (t * (6 * t - 15) + 10);
  const phase = (t, from, to) => ease(clamp((t - from) / (to - from)));
  const rad = Math.PI / 180;
  const heading = { 1: -9, 2: 79, 3: 78, 4: -13, 5: -78, 6: -79, 7: -8, 8: 10, PC横: -13 };
  // The island hides the east aisle from the entrance. Look down the correct
  // aisle first, then descend onto the bookcase's front, never its back.
  const overview = {
    1:[24,64], 2:[54,62], 3:[56,61], 4:[-27,39], 5:[-4,67],
    6:[-11,67], 7:[-22,60], 8:[-19,58], PC横:[-28,65]
  };

  function locate(map, position) {
    const pc = position.type === 'pcside';
    const key = pc ? 'PC横' : position.type === 'normal' ? String(position.groupSort) : '';
    if (!Object.hasOwn(heading, key)) return null;
    const shelf = map?.shelves?.[key];
    const vector = a => Array.isArray(a) && a.length===3 && a.every(Number.isFinite);
    if (!vector(shelf?.front) || !vector(shelf.size_mm) || !shelf.size_mm.every(n=>n>0) ||
        !Array.isArray(shelf.glb_route) || shelf.glb_route.length<2 || !shelf.glb_route.every(vector) ||
        !Array.isArray(shelf.levels) || !shelf.levels.length ||
        !shelf.levels.every(l=>vector(l?.glb_position) && Number.isFinite(l.clearance_mm) && l.clearance_mm>0)) {
      return null;
    }
    const section = pc ? '' : ({ 1: '上', 2: '下' })[position.sectionSort];
    const label = pc ? key : '①②③④⑤⑥⑦⑧'[Number(key) - 1];
    const raw = String(position.levelKey ?? '').normalize('NFKC').trim();
    // Do not deduce a level from an arbitrary string that happens to contain digits.
    const number = /^([1-9]\d*)(?:段(?:目)?)?$/.exec(raw)?.[1];
    const level = number && section !== undefined
      ? shelf.levels.find(row => row.key === section + number) : null;
    const all = shelf.levels;
    const top = all[0].glb_position[1] + all[0].clearance_mm / 2000;
    const bottom = all.at(-1).glb_position[1] - all.at(-1).clearance_mm / 2000;
    const point = (level || all[0]).glb_position.slice();
    if (!level) point[1] = (top + bottom) / 2;
    const path = shelf.glb_route.slice();
    // Stop 5 cm farther into the aisle at the PC to clear the overhanging
    // desk accessories during the hair swing. Keep the survey coordinates.
    if(pc){
      const [x,y,z]=path.at(-1);
      path[path.length-1]=[x-.05,y,z];
    }
    return {
      key, shelf, level: level || null, section, point, top, bottom, ...route(path),
      direction: [shelf.front[0], -shelf.front[1]], yaw: heading[key] * rad,
      row: level ? all.indexOf(level) + 1 : 0,
      unit: pc ? key : label + ' ' + (section ? section + '側ユニット' : '本棚'),
      title: level ? '上から' + number + '段目' :
        !raw || raw === '__unknown__' ? '段未登録' : '登録位置　' + position.levelKey,
      name: pc ? key : '本棚 ' + label
    };
  }

  const gap = (a,b) => Math.hypot(a[0]-b[0],a[2]-b[2]);
  function route(path) {
    const legs = path.slice(1).map((p,i) => gap(p,path[i]));
    return {path, legs, distance:legs.reduce((a,b) => a+b,0)};
  }

  // Join aisle waypoints on the same side of a bookcase. The longest
  // connector is shorter than the island is wide. Keep the authored paths
  // from the entrance intact for the book-detail performance.
  function redirect(target, from, destinations) {
    const nodes = new Map();
    function node(p) {
      const key = p.join(',');
      if (!nodes.has(key)) nodes.set(key,{p, cost:Infinity, links:new Set()});
      return nodes.get(key);
    }
    function link(a,b) { a.links.add(b); b.links.add(a); }
    const start = node(from), end = node(target.path.at(-1));
    start.cost = 0;
    for (const {path} of destinations) {
      for (let i=1; i<path.length; i++) {
        const a=node(path[i-1]), b=node(path[i]);
        link(a,b);
        // A retarget can start midway along a long segment.
        if (gap(a.p,from)+gap(from,b.p) < gap(a.p,b.p)+.006) {
          link(start,a); link(start,b);
        }
      }
    }
    const open = new Set(nodes.values());
    while (open.size) {
      let u;
      for (const n of open) if (!u || n.cost < u.cost) u=n;
      if (u===end || !Number.isFinite(u.cost)) break;
      open.delete(u);
      for (const v of open) {
        const d=gap(u.p,v.p);
        if ((d<=.37 || u.links.has(v)) && u.cost+d < v.cost) {
          v.cost=u.cost+d;
          v.prev=u;
        }
      }
    }
    if (!Number.isFinite(end.cost) || end.cost<.01) return target;
    const path=[];
    for (let u=end; u; u=u.prev) path.unshift(u.p);
    return {...target,...route(path)};
  }

  function along(target, progress) {
    if(progress>=1)return target.path.at(-1);
    let d = target.distance * clamp(progress);
    for (let i = 0; i < target.legs.length; i++) {
      const length = target.legs[i];
      if (length > 0 && d < length) {
        const a = target.path[i], b = target.path[i+1];
        return a.map((v, j) => mix(v, b[j], d / length));
      }
      d -= length;
    }
    return target.path.at(-1);
  }

  // Height is a vertical field of view in metres. Keep the target in the frame
  // on both axes, even when a phone changes orientation during the flight.
  function view(target, mode, aspect) {
    const [x,y,z] = target.point;
    const [nx,nz] = target.direction;
    const height = target.shelf.size_mm[2] / 1000;
    const width = target.shelf.size_mm[0] / 1000;
    const shelf = { x: x - nx*.105, y: height*.51, z: z - nz*.105,
      yaw: target.yaw, pitch: 12*rad, span: Math.max(height+0.60, 1.38/aspect), cut: 1 };
    if (mode === 'room' || mode === 'origin') {
      const [yaw,pitch]=overview[mode==='origin' ? '4' : target.key];
      return {x:0, y:.91, z:0, yaw:yaw*rad, pitch:pitch*rad,
        span:Math.max(pitch===39 ? 5.44 : 5.72, 6.10/aspect), cut:0};
    }
    if (!target.level || mode === 'shelf') return shelf;
    return { x:x-nx*.042, y:Math.max(.32,Math.min(height-.23,y)), z:z-nz*.042,
      yaw:target.yaw, pitch:(y < .46 ? 13 : 8)*rad,
      span: Math.max(.88, target.level.clearance_mm*.0044, (width+.43)/aspect), cut:1 };
  }

  function tween(a, b, t) {
    const cam = {};
    for (const k of ['x','y','z','pitch','cut']) cam[k]=mix(a[k],b[k],t);
    cam.yaw = a.yaw + Math.atan2(Math.sin(b.yaw-a.yaw), Math.cos(b.yaw-a.yaw))*t;
    cam.span = Math.exp(mix(Math.log(a.span),Math.log(b.span),t));
    return cam;
  }

  function mapOverview(aspect) {
    return {x:0, y:.99, z:0, pitch:.83, yaw:-.31, span:Math.max(4.98,5.36/aspect), cut:0};
  }

  function flight(target, t, aspect, origin = view(target,'origin',aspect)) {
    const room = view(target,'room',aspect);
    const via = tween(origin,room,phase(t,.01,.53));
    const camera = tween(via,view(target,'shelf',aspect),phase(t,.32,.82));
    camera.cut = phase(t,.48,.74);
    const final = tween(camera,view(target,'row',aspect),phase(t,.67,1));
    return {camera:final, progress:phase(t,.025,.51), light:phase(t,.49,.74)};
  }

  // Hold the lens on the guide from the first turning step until the hem
  // settles. Only then pull focus from the guide to the shelf and row.
  function performance(target,plan,time,aspect,origin = view(target,'origin',aspect)) {
    const pose=plan.sample(time);
    const [x,,z]=pose.center;
    const room=view(target,'room',aspect);
    const approach=phase(time,.10,plan.walkEnd*.83);
    const aerial=tween(origin,room,approach);
    const follow=phase(time,.19,Math.min(1.7,plan.walkEnd*.64));
    aerial.x=x*.79*follow;
    aerial.z=z*.79*follow;
    aerial.y=mix(aerial.y,.53,follow);
    aerial.span=mix(aerial.span,Math.max(2.68,2.26/aspect),follow);
    const close={x,y:.391,z,yaw:target.yaw,pitch:.26,
      span:Math.max(1.092,.848/aspect),cut:1};
    const move=phase(time,plan.walkEnd-1.14,plan.turnEnd-.03);
    const guided=tween(aerial,close,move);
    guided.cut=phase(time,plan.walkEnd-1.08,plan.walkEnd+.10);
    const from=plan.land+.39;
    const actor=1-phase(time,from,from+.59);
    const shelf=tween(guided,view(target,'shelf',aspect),phase(time,from,from+.95));
    const camera=tween(shelf,view(target,'row',aspect),phase(time,from+.81,from+1.65));
    return {camera,pose,progress:pose.progress,light:phase(time,from+.32,from+.77),actor};
  }

  function projection(cam, aspect) {
    const x=Math.sin(cam.yaw), z=Math.cos(cam.yaw);
    const a=Math.sin(cam.pitch), b=Math.cos(cam.pitch);
    const u=2/(cam.span*aspect), v=2/cam.span;
    const centerX=z*cam.x-x*cam.z;
    const centerY=-a*(x*cam.x+z*cam.z)+b*cam.y;
    return new Float32Array([
      z*u, -x*a*v, -x*b/8, 0,
      0, b*v, -a/8, 0,
      -x*u, -z*a*v, -z*b/8, 0,
      -centerX*u, -centerY*v, 0, 1
    ]);
  }
  return { locate, redirect, along, view, mapOverview, tween, flight, performance, projection, phase, ease, clamp, mix };
})();
if (typeof module !== 'undefined') module.exports = LibraryDirections;

;
// Shared WebGL 1/2 renderer for the baked v05 room and the skinned v04 reader.
// All room vertices are in world space. The gold frame uses the row's own basis.
const LibraryRoomRenderer = (() => {
'use strict';
function decodeBase64(encoded) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(encoded);
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function readGlb(encoded) {
  const bytes = encoded instanceof Uint8Array ? encoded : decodeBase64(encoded);
  const view = new DataView(bytes.buffer);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== bytes.length) {
    throw new Error('GLB header is invalid');
  }

  let model;
  let binaryView;
  for (let offset = 12; offset < bytes.length;) {
    const length = view.getUint32(offset, true);
    const kind = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + length > bytes.length) throw new Error('GLB chunk is truncated');
    if (kind === 0x4e4f534a) {
      model = JSON.parse(new TextDecoder().decode(bytes.subarray(offset, offset + length)));
    }
    if (kind === 0x004e4942) binaryView = new DataView(bytes.buffer, offset, length);
    offset += length;
  }
  if (!model || !binaryView) throw new Error('GLB is missing JSON or binary data');

  const parts = [];
  const visit = (index, inheritedPart) => {
    const node = model.nodes[index];
    const part = node.extras?.part ?? inheritedPart;
    if (node.mesh !== undefined) {
      for (const primitive of model.meshes[node.mesh].primitives) {
        parts.push({ ...node.extras, part, primitive });
      }
    }
    for (const child of node.children ?? []) visit(child, part);
  };
  const scene = model.scenes?.[model.scene ?? 0];
  if (!scene) throw new Error('GLB is missing its scene');
  for (const root of scene.nodes ?? []) visit(root, '');
  if (!parts.length) throw new Error('GLB has no room geometry');

  return { model, binaryView, parts };
}


function create(canvas, source, redraw) {
  const { model, binaryView, parts } = source.room ? readGlb(source.room()) : {parts:[]};
  const options = { alpha: true, depth: true, antialias: true, premultipliedAlpha: false };
  const webgl2 = canvas.getContext('webgl2', options);
  const gl = webgl2 ?? canvas.getContext('webgl', options);
  if (!gl) throw new Error('WebGL unavailable');
  const uintIndices = webgl2 || gl.getExtension('OES_element_index_uint');

  const vertexSource = [
    webgl2 ? '#version 300 es' : '',
    webgl2 ? 'in vec3 position; in vec4 color; out mediump vec3 linearColor;' :
      'attribute vec3 position; attribute vec4 color; varying mediump vec3 linearColor;',
    webgl2 ? 'in vec2 texCoord; out mediump vec2 st;' : 'attribute vec2 texCoord; varying mediump vec2 st;',
    webgl2 ? 'in vec4 joints, weights;' : 'attribute vec4 joints, weights;',
    webgl2 ? 'in vec3 lids; out mediump vec3 skin;' : 'attribute vec3 lids; varying mediump vec3 skin;',
    'uniform mat4 camera; uniform mediump int kind; uniform vec4 placement;',
    'uniform vec4 pose['+(LibraryRig.bones.length*3)+'];',
    'vec3 joint(float i, vec4 p){',
    '  int k=int(i)*3;',
    '  return vec3(dot(pose[k],p), dot(pose[k+1],p), dot(pose[k+2],p));',
    '}',
    'void main() {',
    '  st=texCoord; linearColor = color.rgb; skin=lids;',
    '  if(kind==1 || kind==2){',
    '    vec4 p=vec4(position/40000.0,1.0);',
    '    vec3 v=weights.x*joint(joints.x,p) + weights.y*joint(joints.y,p);',
    '    v+=weights.z*joint(joints.z,p) + weights.w*joint(joints.w,p);',
    '    vec3 q=vec3(placement.x+placement.z*v.x+placement.w*v.z, v.y+0.005, placement.y+placement.z*v.z-placement.w*v.x);',
    '    gl_Position = camera * vec4(q,1.0);',
    '    return;',
    '  }',
    '  gl_Position = camera * vec4(position, 1.0);',
    '}',
  ].join('\n');
  const fragmentSource = [
    webgl2 ? '#version 300 es' : '',
    'precision mediump float; uniform mediump int kind; uniform sampler2D pigment; uniform vec4 paint;',
    webgl2 ? 'in mediump vec2 st;' : 'varying mediump vec2 st;',
    webgl2 ? 'in mediump vec3 linearColor; out vec4 pixel;' : 'varying mediump vec3 linearColor;',
    'uniform mediump vec3 expression;',
    webgl2 ? 'in mediump vec3 skin;' : 'varying mediump vec3 skin;',
    // The lids occlude a fixed-size iris. Keep the open-eye material exactly
    // intact and reveal the local cheek/temple tint only as the lids move.
    webgl2 ? 'vec3 paintAt(vec2 v){return texture(pigment,v).rgb;}' :
      'vec3 paintAt(vec2 v){return texture2D(pigment,v).rgb;}',
    'vec3 blink(vec3 original){',
    '  float c=expression.x, joy=expression.y;',
    '  float u=abs(st.x-.5), x=(u-.215)/.131, t=st.y;',
    '  float extent=smoothstep(.065,.104,u)*(1.-smoothstep(.407,.436,u));',
    '  extent*=smoothstep(.365,.396,t)*(1.-smoothstep(.582,.608,t));',
    '  float outer=smoothstep(.60,1.19,x);',
    '  float joinY=.527-.048*joy+(.073*joy-.036)*x*x-.026*outer;',
    '  float top=mix(.417+.061*x*x-.031*outer,joinY,c);',
    '  float bottom=mix(.581-.033*x*x,joinY,c);',
    '  float openBand=smoothstep(top-.002,top+.002,t)*(1.-smoothstep(bottom-.003,bottom+.001,t));',
    '  openBand*=1.-smoothstep(.93,1.08,abs(x));',
    '  float cover=smoothstep(0.,.21,c)*(1.-openBand);',
    '  float w=(.009-.0025*c)*(1.-smoothstep(.44,1.12,abs(x-.045)));',
    '  float ink=(1.-smoothstep(w,w+.0038,abs(t-top)))*(1.-smoothstep(.95,1.13,abs(x)));',
    '  float lash=abs(t-top+.029*smoothstep(.66,1.07,x));',
    '  ink=max(ink,(1.-smoothstep(.001,.004,lash))*smoothstep(.66,.79,x)*(1.-smoothstep(.80,1.,x)));',
    '  vec3 base=mix(linearColor,skin,mix(smoothstep(.04,.83,c),cover,extent));',
    '  vec3 pigmentColor=mix(original,paintAt(vec2(st.x,.376)),extent*cover);',
    '  return base*mix(pigmentColor,vec3(.16,.084,.107),ink*extent*smoothstep(0.,.22,c));',
    '}',
    'void main() {',
    '  vec3 linear = clamp(linearColor, 0.0, 1.0);',
    '  vec3 curved = 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055;',
    '  vec3 srgb = mix(12.92 * linear, curved, step(vec3(0.0031308), linear));',
    '  if(kind>0)srgb=linearColor;',
    '  if(kind==2){',
    '    vec3 tex=paintAt(st);',
    '    srgb=expression.x*expression.z>0. ? blink(tex) : srgb*tex;',
    '  }',
    '  vec4 value = kind==3 ? paint : vec4(srgb*paint.rgb, paint.a);',
    webgl2 ? '  pixel = value;' : '  gl_FragColor = value;',
    '}',
  ].join('\n');

  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));

  const matrix = gl.getUniformLocation(program, 'camera');
  const position = gl.getAttribLocation(program, 'position');
  const color = gl.getAttribLocation(program, 'color');
  const bufferCache = new Map();

  function upload(index, target) {
    const key = target + '/' + index;
    if (!bufferCache.has(key)) {
      const bufferView = model.bufferViews[index];
      if (bufferView.buffer !== 0) throw new Error('GLB refers to an external buffer');
      const bytes = new Uint8Array(
        binaryView.buffer,
        binaryView.byteOffset + (bufferView.byteOffset ?? 0),
        bufferView.byteLength,
      );
      const buffer = gl.createBuffer();
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, bytes, gl.STATIC_DRAW);
      bufferCache.set(key, buffer);
    }
    return bufferCache.get(key);
  }

  const items = parts.map(({ part, primitive, shelf_key, level_key }) => {
    const vertices = model.accessors[primitive.attributes.POSITION];
    const colors = model.accessors[primitive.attributes.COLOR_0];
    const indices = model.accessors[primitive.indices];
    if ((primitive.mode ?? 4) !== 4 || vertices?.componentType !== 5126 || vertices?.type !== 'VEC3' ||
        colors?.componentType !== 5121 || colors?.type !== 'VEC4' || colors.normalized !== true ||
        ![5123, 5125].includes(indices?.componentType)) {
      throw new Error('GLB geometry format is unsupported');
    }
    if (indices.componentType === 5125 && !uintIndices) throw new Error('32-bit indices are unavailable');
    const vertexView = model.bufferViews[vertices.bufferView];
    const colorView = model.bufferViews[colors.bufferView];

    return {
      part,
      shelf: shelf_key,
      level: level_key,
      vertexBuffer: upload(vertices.bufferView, gl.ARRAY_BUFFER),
      colorBuffer: upload(colors.bufferView, gl.ARRAY_BUFFER),
      indexBuffer: upload(indices.bufferView, gl.ELEMENT_ARRAY_BUFFER),
      vertexStride: vertexView.byteStride ?? 0,
      colorStride: colorView.byteStride ?? 0,
      vertexOffset: vertices.byteOffset ?? 0,
      colorOffset: colors.byteOffset ?? 0,
      indexOffset: indices.byteOffset ?? 0,
      indexCount: indices.count,
      indexType: indices.componentType,
    };
  });

  gl.useProgram(program);

  const paint = gl.getUniformLocation(program, 'paint');
  const mode = gl.getUniformLocation(program, 'kind');
  const uv = gl.getAttribLocation(program, 'texCoord');
  const jointAttr = gl.getAttribLocation(program, 'joints');
  const weightAttr = gl.getAttribLocation(program, 'weights');
  const lidsAttr = gl.getAttribLocation(program, 'lids');
  const palette = gl.getUniformLocation(program,'pose[0]');
  const expression = gl.getUniformLocation(program,'expression');
  const placement = gl.getUniformLocation(program, 'placement');
  const ornaments = gl.createBuffer();
  // Keep the backing store stable. Resizing an active WebGL surface can leave
  // WebKit showing an empty layer. Projection uses the displayed aspect ratio.
  const size=Math.min(1152,...gl.getParameter(gl.MAX_VIEWPORT_DIMS),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
  canvas.width=canvas.height=size;
  gl.viewport(0,0,size,size);
  gl.enable(gl.DEPTH_TEST);
  gl.enableVertexAttribArray(position);
  gl.enableVertexAttribArray(color);
  gl.clearColor(0,0,0,0);
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Room buffers unavailable');

  function loadReader() {
    const data = source.mini();
    let pending=data.textures.length;
    const upload=(data,target=gl.ARRAY_BUFFER)=>{
      const buffer=gl.createBuffer();
      gl.bindBuffer(target,buffer);
      gl.bufferData(target,data,gl.STATIC_DRAW);
      return buffer;
    };
    const maps=['',...data.textures].map((src,index)=>{
      const tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array([255,255,255,255]));
      if(index){
        const img=new Image();
        img.onload=()=>{
          if(gl.isContextLost()||!gl.isTexture(tex))return;
          gl.bindTexture(gl.TEXTURE_2D,tex);
          gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
          if((img.width&(img.width-1))===0 && (img.height&(img.height-1))===0){
            gl.generateMipmap(gl.TEXTURE_2D);
            gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
          }
          if(--pending===0) redraw();
        };
        img.src=src;
      }
      return tex;
    });
    const pieces=data.blocks.map(data=>{
      const indices=decodeBase64(data.ids);
      return {
        position:upload(decodeBase64(data.xyz)),color:upload(decodeBase64(data.col)),
        joints:upload(decodeBase64(data.joints)),weights:upload(decodeBase64(data.weights)),
        uv:data.uv&&upload(decodeBase64(data.uv)),tex:maps[data.tex+1],face:data.tex===0,
        lids:data.lids&&upload(decodeBase64(data.lids)),
        indices:upload(indices,gl.ELEMENT_ARRAY_BUFFER),size:indices.length/2
      };
    });

    function draw(pose,x, z, yaw, alpha) {
      gl.uniform4fv(palette,pose.palette);
      gl.enableVertexAttribArray(jointAttr);
      gl.enableVertexAttribArray(weightAttr);
      gl.uniform4f(placement,x,z,Math.cos(yaw),Math.sin(yaw));
      gl.uniform4f(paint,1,1,1,alpha);
      for(const piece of pieces){
        gl.uniform3f(expression,pose.eyes,pose.joy,piece.face?1:0);
        if(piece.lids){
          gl.enableVertexAttribArray(lidsAttr);
          gl.bindBuffer(gl.ARRAY_BUFFER,piece.lids);
          gl.vertexAttribPointer(lidsAttr,3,gl.UNSIGNED_BYTE,true,0,0);
        }else gl.disableVertexAttribArray(lidsAttr);
        gl.bindBuffer(gl.ARRAY_BUFFER,piece.joints);
        gl.vertexAttribPointer(jointAttr,4,gl.UNSIGNED_BYTE,false,0,0);
        gl.bindBuffer(gl.ARRAY_BUFFER,piece.weights);
        gl.vertexAttribPointer(weightAttr,4,gl.UNSIGNED_BYTE,true,0,0);
        gl.bindBuffer(gl.ARRAY_BUFFER,piece.position);
        gl.vertexAttribPointer(position,3,gl.SHORT,false,0,0);
        gl.bindBuffer(gl.ARRAY_BUFFER,piece.color);
        gl.vertexAttribPointer(color,3,gl.UNSIGNED_BYTE,true,0,0);
        if(piece.uv){
          gl.enableVertexAttribArray(uv);
          gl.bindBuffer(gl.ARRAY_BUFFER,piece.uv);
          gl.vertexAttribPointer(uv,2,gl.FLOAT,false,0,0);
        }else gl.disableVertexAttribArray(uv);
        gl.uniform1i(mode,piece.uv?2:1);
        gl.bindTexture(gl.TEXTURE_2D,piece.tex);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,piece.indices);
        gl.drawElements(gl.TRIANGLES,piece.size,gl.UNSIGNED_SHORT,0);
      }
      gl.uniform1i(mode,0);
      gl.disableVertexAttribArray(uv);
      gl.disableVertexAttribArray(jointAttr);
      gl.disableVertexAttribArray(weightAttr);
      gl.disableVertexAttribArray(lidsAttr);
    }
    return {draw,ready:()=>pending===0};
  }

  function mesh(item) {
    gl.bindBuffer(gl.ARRAY_BUFFER, item.vertexBuffer);
    gl.vertexAttribPointer(position, 3, gl.FLOAT, false, item.vertexStride, item.vertexOffset);
    gl.bindBuffer(gl.ARRAY_BUFFER, item.colorBuffer);
    gl.vertexAttribPointer(color, 4, gl.UNSIGNED_BYTE, true, item.colorStride, item.colorOffset);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, item.indexBuffer);
    gl.drawElements(gl.TRIANGLES, item.indexCount, item.indexType, item.indexOffset);
  }

  // Draw only the nearest surface when fading a group of opaque objects.
  // Otherwise the many overlapping book pages would remain almost opaque.
  function opacity(alpha, fn) {
    if (alpha <= .001) return;
    if (alpha < .999) {
      gl.colorMask(false,false,false,false);
      fn();
      gl.colorMask(true,true,true,true);
      gl.depthFunc(gl.EQUAL);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      fn();
      gl.disable(gl.BLEND);
      gl.depthFunc(gl.LESS);
    } else fn();
  }

  function ink(coords, rgb, alpha) {
    if (!coords.length || alpha <= .001) return;
    gl.uniform4f(paint, ...rgb, alpha);
    gl.bindBuffer(gl.ARRAY_BUFFER, ornaments);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(coords), gl.STREAM_DRAW);
    gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES,0,coords.length/3);
  }
  function disc(out,x,z,r,h,sides=12) {
    const pt = i => [x+r*Math.cos(Math.PI*2*i/sides),h,z+r*Math.sin(Math.PI*2*i/sides)];
    for(let i=0;i<sides;i++) out.push(x,h,z,...pt(i),...pt(i+1));
  }
  function frameShape(target, spread, weight) {
    const [nx,nz] = target.direction;
    const [x,y,z] = target.point;
    const w = target.shelf.size_mm[0] / 2000 - .012 + spread;
    const h = (target.level ? target.level.clearance_mm / 2000 : (target.top-target.bottom)/2) + .004 + spread;
    const pt = (dx,dy) => [x + dx*nz + nx*.017, y+dy, z-dx*nx+nz*.017];
    function outline(w,h) {
      return [[-w+.014,-h],[w-.014,-h],[w,-h+.014],[w,h-.014],
        [w-.014,h],[-w+.014,h],[-w,h-.014],[-w,-h+.014]].map(([a,b])=>pt(a,b));
    }
    const outer=outline(w,h), inner=outline(w-weight,h-weight);
    const triangles=[];
    for(let i=0;i<8;i++) {
      const j=(i+1)%8;
      triangles.push(...outer[i],...outer[j],...inner[i],...inner[i],...outer[j],...inner[j]);
    }
    return triangles;
  }

  const D=LibraryDirections;
  function prepare(target) {
    if(!items.some(i=>i.shelf===target.key && (!target.level || i.level===target.level.key))) {
      throw new Error('Unknown shelf or row');
    }
    const route=[];
    for(let distance=0;distance<target.distance;distance+=.059){
      const [x,,z]=D.along(target,distance/target.distance);
      disc(route,x,z,.014,.009);
    }
    const [nx,nz]=target.direction;
    const [x,y,z]=target.point;
    const mark=(a,b)=>[x+nz*a+nx*.023,y+b,z-nx*a+nz*.023];
    const edge=target.shelf.size_mm[0]/2000;
    // The back wall abuts the left edge of shelf 6.
    const sign=target.key==='6'?1:-1;
    const arrow=[...mark(sign*(edge+.118),.049),...mark(sign*(edge+.025),0),...mark(sign*(edge+.118),-.049)];
    return { target, route, arrow, border:frameShape(target,.004,.012),
      halo:frameShape(target,.017,.039), glow:frameShape(target,.033,.071) };
  }

  let prepared, reader;
  function shadow(pose,x,z,alpha){
    const shade=[],air=pose.hop/.109;
    for(let i=0;i<8;i++)disc(shade,x,z,(.22-.023*i)*(1+.12*air),.006,40);
    ink(shade,[.035,.015,.077],(.117-.061*air)*alpha);
    for(const foot of pose.feet){
      const contact=1-D.phase(foot.pos[1],.006,.062);
      if(!contact)continue;
      const shoe=[];
      for(let i=0;i<4;i++)disc(shoe,x+foot.pos[0]-pose.center[0],z+foot.pos[2]-pose.center[2],.056-.01*i,.006,24);
      ink(shoe,[.019,.009,.045],alpha*contact*.18);
    }
  }
  function draw(target, camera, progress, light, presence, pose, actor) {
    if(gl.isContextLost()) throw new Error('WebGL context lost');
    if (target && prepared?.target!==target) prepared=prepare(target);
    const {clientWidth:w,clientHeight:h}=canvas;
    if(!w||!h)return;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(matrix,false,D.projection(camera,w/h));
    gl.uniform1i(mode,0);
    const cut=camera.cut;
    const side = Math.sin(camera.yaw);
    const neighbors = {2:'3',3:'2',5:'6',6:'5',7:'8',8:'7'};
    const fade=[], east=[];
    const surroundings=1-light*D.mix(.28,.59,cut);
    for(const item of items){
      if(item.part==='cabinet'||item.part==='tool_board') continue;
      if(item.part==='wall_east'){east.push(item);continue;}
      if(!target || item.part==='desk'||item.part==='decor'||item.shelf &&
         item.shelf!==target.key && item.shelf!==neighbors[target.key]){
        fade.push(item);
        continue;
      }
      const focus=item.shelf===target.key;
      const row=focus && target.level && item.level===target.level.key;
      const gain=row ? 1+light*.25 : focus ? 1-light*(item.level ? .31 : .14) : surroundings;
      gl.uniform4f(paint, gain*(row?1.07:1), gain, gain*(row ? .86 : 1), 1);
      mesh(item);
    }
    const wallAlpha=1-D.phase(side,-.28,.01);
    opacity(wallAlpha,()=>{
      gl.uniform4f(paint,surroundings,surroundings,surroundings,wallAlpha);
      for(const item of east) mesh(item);
    });
    gl.disableVertexAttribArray(color);
    gl.uniform1i(mode,3);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    const [x,,z]=pose?pose.center:target?D.along(target,progress):[0,0,0];
    const pathAlpha=target ? actor??(1-D.phase(cut,.4,1)) : 0;
    if(presence && pathAlpha>.001 && reader===undefined) {
      // The route and row remain usable even without the optional character.
      try { reader=loadReader(); } catch { reader=null; }
    }
    const guideVisible=presence && reader?.ready();
    if(pathAlpha>.001){
      const dots=prepared.route;
      ink(dots,[.99,.80,.40],pathAlpha*.34);
      ink(dots.slice(0,Math.round(progress*(dots.length/36))*36),[1,.88,.52],pathAlpha);
      const center=[];
      if(guideVisible && pose)shadow(pose,x,z,pathAlpha);
      else disc(center,x,z,.051,.01,24);
      ink(center,[1,.87,.47],pathAlpha);
    }
    // Draw the marker after the cutaway so even the deep PC drawers stay legible.
    if(target && light>.001){
      ink(prepared.glow,[1,.57,.085],light*.19);
      ink(prepared.halo,[1,.66,.13],light*.44);
      ink(prepared.border,[1,.91,.52],light);
      ink(prepared.arrow,[1,.82,.32],light);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enableVertexAttribArray(color);
    if(guideVisible && pose && pathAlpha>.001){
      opacity(pathAlpha,()=>reader.draw(pose,0,0,0,pathAlpha));
    }
    gl.uniform1i(mode,0);
    // A partially transparent desk must not write an opaque silhouette
    // into the depth buffer before the guide behind it is drawn.
    opacity(1-cut,()=>{
      gl.uniform4f(paint,1,1,1,1-cut);
      for(const item of fade) mesh(item);
    });
  }
  function portrait(camera,pose){
    if (gl.isContextLost())throw new Error('WebGL context lost');
    reader ||= loadReader();
    if(!reader.ready())return false;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(matrix,false,D.projection(camera,canvas.clientWidth/canvas.clientHeight));
    gl.disableVertexAttribArray(color);
    gl.uniform1i(mode,3);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    shadow(pose,pose.center[0],pose.center[2],1);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enableVertexAttribArray(color);
    reader.draw(pose,0,0,0,1);
    return true;
  }
  return {draw,portrait,dispose:()=>gl.getExtension('WEBGL_lose_context')?.loseContext()};
}
return {create};
})();

;
// Adds a 3D view to the existing book-location dialog. The original panel,
// 2D marker, shelf jump and focus restoration remain owned by the PWA.
const LibraryRoomGuide = (() => {
  const D = LibraryDirections;
  const landmark = {
    1:'PCの奥、壁ぎわの木目の棚です。',
    2:'中央の棚のPC側、奥の列です。',
    3:'中央の棚のPC側、手前の列です。',
    4:'ワゴンの隣にある木目の棚です。',
    5:'中央の棚のランプ側、手前の列です。',
    6:'中央の棚のランプ側、奥の列です。',
    7:'壁ぎわの黒い棚、向かって右側です。',
    8:'壁ぎわの黒い棚、向かって左側です。',
    PC横:'PC本体の横にある黒い収納です。'
  };
  let shared, active, releaseTimer;

  function close(dialog) {
    if (active?.dialog === dialog) active.stop();
  }

  function open(dialog, book, config, position, assets) {
    const target = D.locate(assets.map, position);
    if (!target || target.key !== String(config.key)) return false;
    const panel = dialog.querySelector('.shelf-room-map-modal-panel');
    const flat = panel.querySelector('.shelf-room-map-viewport');
    const closeButton = panel.querySelector('.shelf-room-map-modal-close');
    const marker = flat.querySelector('.room-map-location-marker');
    const caption = panel.querySelector('.room-map-guide-caption');
    const meta = panel.querySelector('.shelf-room-map-modal-meta');
    const title = panel.querySelector('.shelf-room-map-modal-title');
    const original = {title:title.textContent, meta:meta.textContent, caption:caption?.textContent};
    const prefers = matchMedia('(prefers-reduced-motion: reduce)');
    const quiet = () => prefers.matches || document.body.classList.contains('pwa-quiet-motion');
    const presence = () => (!assets.hasReader || assets.hasReader()) && document.body.classList.contains('pwa-shell') &&
      document.body.classList.contains('pwa-librarian-presence');
    let plan,arrived;
    function itinerary(){
      return plan ||= LibraryMotion.plan(target.path,target.yaw,.225);
    }
    function rest(){
      if(!presence())return null;
      const route=itinerary();
      return arrived ||= route.sample(route.end);
    }
    const world = document.createElement('div');
    world.className = 'book-world';
    world.innerHTML = `
      <div class="book-stage">
        <div class="book-signal" aria-live="polite"></div>
      </div>
      <div class="book-shots" role="group" aria-label="カメラの位置">
        <button type="button" data-shot="room">全景</button>
        <button type="button" data-shot="shelf">棚全体</button>
        <button type="button" data-shot="row">この段</button>
        <button type="button" data-shot="again" aria-label="入口からもう一度案内する">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 5v6h6M4 11a8 8 0 1 1 1.5 6"/></svg>再案内
        </button>
      </div>`;
    const stage = world.querySelector('.book-stage');
    const signal = stage.querySelector('.book-signal');
    const buttons = [...world.querySelectorAll('[data-shot]')];
    const last = target.level ? 'row' : 'shelf';
    const switcher = document.createElement('button');
    switcher.type = 'button';
    switcher.className = 'book-change-map';
    const portrait = new Image();
    portrait.alt = '';
    portrait.className = 'book-guide-face';
    const message = target.unit + (target.level ? 'の' : '、') + target.title;
    const stopSignal = new AbortController();
    const listen = (el,type,fn) => el.addEventListener(type,fn,{signal:stopSignal.signal});
    let enabled=false, dead=false, frame=0, observer, preferenceObserver;
    let current, flight, mode=last;
    function readable() { return !dead && dialog.isConnected && dialog.open; }

    function schedule() {
      if (enabled && !frame && readable()) frame = requestAnimationFrame(render);
    }
    function getWorld() {
      clearTimeout(releaseTimer);
      if (!shared) {
        const canvas=document.createElement('canvas');
        canvas.setAttribute('role','img');
        const renderer=LibraryRoomRenderer.create(canvas,assets,()=>active?.schedule());
        shared={canvas,renderer};
      }
      return shared;
    }
    function stop() {
      if(dead)return;
      dead=true;
      cancelAnimationFrame(frame);
      stopSignal.abort();
      observer?.disconnect();
      preferenceObserver?.disconnect();
      if(active?.dialog===dialog)active=null;
      if(shared?.canvas.parentElement===stage)shared.canvas.remove();
      clearTimeout(releaseTimer);
      releaseTimer=setTimeout(()=>{
        if(!active && shared){shared.renderer.dispose(); shared=null;}
      },30000);
    }
    function toFlat(failed=false) {
      cancelAnimationFrame(frame);
      frame=0; flight=null; enabled=false;
      world.hidden=true;
      for(const button of buttons)button.disabled=true;
      flat.hidden=false;
      title.textContent=original.title;
      meta.textContent=original.meta;
      if(caption)caption.textContent=original.caption;
      portrait.remove();
      dialog.classList.remove('is-3d');
      switcher.textContent='立体図';
      if(marker)marker.disabled=false;
      if(failed){
        switcher.remove();
        meta.textContent += '　平面図で表示中';
        if(shared){shared.renderer.dispose();shared=null;}
        closeButton.focus({preventScroll:true});
      }
      showRoomMapLibrarian_(dialog,config.key,config.librarian);
    }
    function panels() {
      const moving = !!flight;
      const guide = presence();
      for (const button of buttons) {
        const id=button.dataset.shot;
        button.hidden=(id==='row'&&!target.level)||(id==='again'&&quiet());
        button.disabled=button.hidden;
        if (id!=='again')button.setAttribute('aria-pressed',String(id===mode&&!moving));
      }
      if(guide && caption && assets.portrait){
        if(!portrait.hasAttribute('src'))portrait.src=assets.portrait();
        if(!portrait.isConnected)caption.before(portrait);
      }else portrait.remove();
      if(caption)caption.textContent=guide ? (moving ? 'こちらへどうぞ。' : landmark[target.key]) :
        target.level ? message : target.name+'までの案内です';
      signal.textContent=moving ? '案内中' : mode==='room' ? '入口からの道順' :
        target.level ? '棚全体で上から ' + target.row + ' 段目' : '棚の位置';
      world.dataset.mode=moving?'moving':mode;
    }
    function choose(id, direct=false) {
      const intro=id==='again';
      const prev=current;
      mode=intro ? last : id;
      if(quiet()||direct)flight=null;
      else if (intro) {
        const walk=presence()?itinerary():null;
        const duration=walk?(walk.land+2.04)*1000:2450+target.distance*235;
        flight={intro, walk, duration, from:prev, lead:prev?860:0};
      } else if (prev) flight={from:prev, duration: id==='room'||prev.camera.cut<.5?960:630, lead:0};
      panels(); schedule();
    }
    function render(now) {
      frame=0;
      if (!enabled||!readable()) return;
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w||!h)return;
      const aspect=w/h;
      if(flight && (quiet()||document.hidden)) flight=null;
      if(flight) {
        flight.start ??= now;
        const elapsed=Math.max(0,now-flight.start);
        const t=D.clamp((elapsed-flight.lead)/flight.duration);
        if(t>=1)flight=null;
        else if(flight.intro && elapsed>=flight.lead){
          const time=(elapsed-flight.lead)/1000;
          current=flight.walk?D.performance(target,flight.walk,time,aspect):D.flight(target,t,aspect);
          const atShelf=flight.walk && time>=flight.walk.turnEnd-.06;
          if(atShelf && !flight.announced){
            flight.announced=true;
            signal.textContent='到着';
            if(caption)caption.textContent=landmark[target.key];
          }
        }
        else {
          const ratio=D.ease(flight.intro ? elapsed/flight.lead : t);
          const dest=D.view(target,flight.intro?'origin':mode,aspect);
          const first=flight.intro&&flight.walk?flight.walk.sample(0):rest();
          const before=flight.from.pose;
          const change=before && first && before!==first;
          const initial=flight.from.actor??(1-D.phase(flight.from.camera.cut,.4,1));
          const final=dest.cut?0:1;
          current={
            camera:D.tween(flight.from.camera,dest,ratio),
            pose:change && ratio<.5?before:first,
            actor:change ? initial*(1-D.phase(ratio,0,.48))+final*D.phase(ratio,.52,1):D.mix(initial,final,ratio),
            progress:flight.intro ? D.mix(flight.from.progress,0,ratio):D.mix(flight.from.progress,1,ratio),
            light:D.mix(flight.from.light,flight.intro?0:1,ratio)
          };
        }
      }
      if(!flight){
        current={camera:D.view(target,mode,aspect),progress:1,light:1,pose:mode==='room'?rest():null};
        if(world.dataset.mode!==mode)panels();
      }
      try {
        shared.renderer.draw(target,current.camera,current.progress,current.light,presence(),current.pose,current.actor);
      } catch(error) {
        toFlat(true);
        return;
      }
      if(flight)schedule();
    }
    function toWorld() {
      clearRoomMapGuide_(dialog);
      if(marker)marker.disabled=true;
      enabled=true;
      flat.hidden=true;
      world.hidden=false;
      dialog.classList.add('is-3d');
      title.textContent=target.unit;
      const detail=document.createElement('span');
      detail.textContent=target.title;
      detail.title=target.title;
      title.append(detail);
      meta.textContent=String(book.title||'この本の置き場所');
      switcher.textContent='平面図';
      current=null;
      choose('again');
    }
    function settings() {
      if(!enabled || !readable())return;
      if(quiet() || (flight?.intro && Boolean(flight.walk)!==presence()))flight=null;
      panels();schedule();
    }
    active?.stop();
    let canvas;
    try { canvas=getWorld().canvas; }
    catch(error) {
      meta.textContent+='　平面図で表示中';
      return false;
    }
    active={dialog,stop,schedule};
    canvas.setAttribute('aria-label',message+'を示す立体マップ');
    stage.prepend(canvas);
    closeButton.before(switcher);
    flat.before(world);
    world.dataset.shelf=target.key;
    world.dataset.level=target.level?.key||'';
    listen(canvas,'webglcontextlost',event=>{event.preventDefault();if(readable())toFlat(true);});
    listen(switcher,'click',()=>enabled?toFlat():toWorld());
    listen(world,'click',e=>{
      const b=e.target.closest('button[data-shot]');
      if(b && !b.hidden)choose(b.dataset.shot);
    });
    listen(dialog,'close',stop);
    listen(prefers,'change',settings);
    listen(document,'visibilitychange',()=>{if(!document.hidden&&flight)choose(mode,true)});
    observer=new ResizeObserver(schedule);
    observer.observe(stage);
    preferenceObserver=new MutationObserver(settings);
    preferenceObserver.observe(document.body,{attributes:true,attributeFilter:['class']});
    toWorld();
    return true;
  }
  return {open,close};
})();

;
// Resolve the same sections as the book-detail map. A free-form position
// belongs to its shelf but must never light a guessed row.
function roomLevelBooks(map, target, group, locate = LibraryDirections.locate) {
  const rows = target.shelf.levels.map(level => ({
    key:level.key, books:[], scene:{...target, level, point:level.glb_position}
  }));
  const other = {key:'other', books:[], scene:target};
  for (const section of group.sections) {
    for (const level of section.levels) {
      const location = locate(map, {
        type:target.key === 'PC横' ? 'pcside' : 'normal',
        groupSort:target.key, sectionSort:section.sort, levelKey:level.key
      });
      const row = rows.find(row => row.key === location?.level?.key) || other;
      for (const item of level.books) row.books.push(item);
    }
  }
  if (other.books.length) rows.push(other);
  // Keep volumes in source order even when 2, ２ and 2段目 were grouped separately.
  for (const row of rows) {
    row.books = row.books.sort((a,b) => a.originalIndex-b.originalIndex).map(item => item.book);
  }
  return rows;
}

// Use the cabinet's projected front edge, including its yaw and the camera
// pitch. On narrow screens spread the labels slightly, leaving the hit area
// on the book spines at its actual height.
function roomLevelRects(target, matrix, width, height) {
  const [nx,nz] = target.direction;
  const half = target.shelf.size_mm[0]/2000;
  const extent = Math.abs(nz*matrix[0]-nx*matrix[8])*half*width/2;
  const rects = target.shelf.levels.map(level => {
    const [x,y,z] = level.glb_position;
    const u = (1+x*matrix[0]+y*matrix[4]+z*matrix[8]+matrix[12])*width/2;
    const v = (1-x*matrix[1]-y*matrix[5]-z*matrix[9]-matrix[13])*height/2;
    return {left:u-extent, right:u+extent, center:v};
  });
  const spacing = Math.min(26, (height-12)/rects.length);
  const labels = [];
  for (const {center} of rects) {
    labels.push(Math.max(center, (labels.at(-1) ?? -spacing) + spacing));
  }
  const shift = (labels.at(-1)-rects.at(-1).center)/2;
  return rects.map(({left,right,center}, i) => {
    const prev = rects[i-1]?.center ?? center-((rects[1]?.center ?? center+spacing)-center);
    const next = rects[i+1]?.center ?? center+(center-prev);
    const tagHeight = Math.min(36,Math.max(24,Math.min(center-prev,next-center)-3));
    return {left,right,top:(prev+center)/2,bottom:(next+center)/2,center,label:labels[i]-shift,tagHeight};
  });
}

function roomLevels(host, frame, map, schedule) {
  const directory = host.querySelector('.room-map-directory');
  const viewport = frame.parentElement;
  let shelf, selected, panel, layer, rows;

  function clearPanel() {
    selected = null;
    if (!panel) return;
    panel.querySelectorAll('img').forEach(cancelBookImageLoad_);
    panel.remove();
    panel = null;
    directory.classList.remove('showing-room-books');
  }
  function reset() {
    clearPanel();
    layer?.remove();
    shelf = layer = rows = null;
  }
  function make(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text != null) el.textContent = text;
    return el;
  }
  function choose(row) {
    if (selected === row) return;
    clearPanel();
    selected = row;
    rows.forEach(r => r.button.setAttribute('aria-pressed', String(r === row)));
    panel = make('section','room-level-panel');
    panel.setAttribute('aria-label',row.title + 'の蔵書');
    const header = make('div','room-level-header');
    const heading = make('strong','room-level-title',row.title);
    heading.setAttribute('role','status');
    heading.append(make('span','room-level-total',row.books.length + '冊'));
    const back = make('button','room-level-back','棚一覧へ');
    back.onclick = () => {
      clearPanel();
      row.button.setAttribute('aria-pressed','false');
      directory.querySelector('.room-map-index-button[aria-pressed="true"]')?.focus({preventScroll:true});
      schedule();
    };
    header.append(heading,back);
    const list = make('div','room-level-list');
    if (!row.books.length) {
      list.append(make('p','room-level-empty','この段に登録された本はありません'));
    }
    panel.append(header,list);
    directory.classList.add('showing-room-books');
    directory.append(panel);
    row.books.forEach((book,index) => {
      const title = String(book.title || 'タイトル未登録');
      const volume = getShelfBookVolumeLabel_(book);
      const button = make('button','room-level-book');
      button.setAttribute('aria-label',title + 'の詳細を開く');
      button.title = title;
      const cover = make('span','room-level-cover');
      const img = make('img','room-level-image');
      img.alt = '';
      cover.append(img);
      if (volume) cover.append(make('span','room-level-volume',volume));
      button.append(cover,make('span','room-level-caption',title));
      button.onclick = () => {
        button.focus({preventScroll:true});
        showPopup(row.books[index],index,row.books);
      };
      list.append(button);
      setupBookImageElement_(img,book,{track:false, loading:'lazy'});
    });
    // If a short viewport only shows the room, reveal the selected books.
    if (viewport.classList.contains('modal')) {
      const bounds = viewport.getBoundingClientRect();
      const need = Math.min(panel.getBoundingClientRect().bottom, list.getBoundingClientRect().top+132);
      if (need > bounds.bottom) viewport.scrollTop += need-bounds.bottom;
    }
    schedule();
  }
  function mount(target,group) {
    reset();
    shelf = target;
    rows = roomLevelBooks(map,target,group);
    layer = make('div','room-level-layer');
    layer.setAttribute('role','group');
    layer.setAttribute('aria-label',target.name + 'の段を選ぶ');
    for (const row of rows) {
      const other = row.key === 'other';
      const pc = target.key === 'PC横';
      const tag = other ? '段未定ほか' : pc ? row.key+'段' : row.key;
      const name = pc ? target.key : group.label.split(' ')[0];
      row.title = name + (other ? ' 段未定ほか' : pc ? ' '+tag+'目' : '-'+tag[0]+' '+tag.slice(1)+'段目');
      const button = make('button',other ? 'room-level-other' : 'room-level-target');
      button.dataset.level = row.key;
      button.setAttribute('aria-label',row.title + '、' + row.books.length + '冊');
      button.setAttribute('aria-pressed','false');
      const label = make('span','room-level-tag');
      label.append(make('b','',tag),make('span','',row.books.length+'冊'));
      button.append(label);
      button.onclick = () => {
        button.focus({preventScroll:true});
        choose(row);
      };
      layer.append(button);
      row.button = button;
    }
    frame.append(layer);
  }
  function layout(target,group,camera,width,height) {
    if (!group) return target;
    if (target !== shelf) mount(target,group);
    const matrix = LibraryDirections.projection(camera,width/height);
    roomLevelRects(target,matrix,width,height).forEach((rect,i) => {
      const style = rows[i].button.style;
      style.left = rect.left+'px';
      style.width = (rect.right-rect.left)+'px';
      style.top = rect.top+'px';
      style.height = (rect.bottom-rect.top)+'px';
      style.setProperty('--tag-y',(rect.label-rect.top)+'px');
      const distance = Math.min(35,(width-rect.right)*.17);
      const dy = rect.label-rect.center;
      style.setProperty('--tag-distance',distance+'px');
      style.setProperty('--line-angle',Math.atan2(dy,distance)+'rad');
      style.setProperty('--line-length',Math.hypot(distance,dy)+'px');
      style.setProperty('--tag-height',rect.tagHeight+'px');
    });
    return selected?.scene || target;
  }
  return {reset,layout};
}

if (typeof module !== 'undefined') module.exports = {roomLevelBooks, roomLevelRects};

;
// Keep the existing shelf buttons, search counts, focus order and jump action.
// The directory stays available when the camera leaves the numbered overview.
function directory(host, asset, fallback, groups = []) {
  const D = LibraryDirections;
  const frame = host.querySelector('.shelf-room-map-canvas');
  const pins = [...frame.querySelectorAll('button[data-room-key]')];
  const targets = new Map();
  for (const pin of pins) {
    const key = pin.dataset.roomKey;
    const target = D.locate(asset.map, {type:key === 'PC横' ? 'pcside' : 'normal', groupSort:key});
    if (!target) throw Error('Incomplete shelf geometry');
    targets.set(pin,target);
  }
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden','true');
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'room-view-switch';
  const viewpoint = document.createElement('button');
  viewpoint.type = 'button';
  viewpoint.className = 'room-camera-view';
  viewpoint.hidden = true;
  const anchor = host.closest('.shelf-room-map-overlay')?.querySelector('.shelf-room-map-modal-close')
    || host.querySelector('.room-map-directory-title');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const presence = () => asset.hasReader() && document.body.classList.contains('pwa-librarian-presence');
  const quiet = () => reduce.matches || document.body.classList.contains('pwa-quiet-motion');
  let id, plan, target, start, last, blend, follow = false;
  let group;
  let raf = 0, active = false, dead = false;
  const renderer = LibraryRoomRenderer.create(canvas,asset,schedule);
  const levels = roomLevels(host,frame,asset.map,schedule);
  const selected = () => host.querySelector('.room-map-move').dataset.shelfTarget;
  const observer = new ResizeObserver(schedule);
  const prefs = new MutationObserver(() => {
    if (quiet() || (target && Boolean(plan) !== presence())) finish();
  });
  function schedule() {
    if (!dead && active && !raf) raf = requestAnimationFrame(draw);
  }
  function finish() {
    start = undefined;
    blend = null;
    if (active && target && Boolean(plan) !== presence()) {
      plan = presence() ? LibraryMotion.plan(target.path, target.yaw, .225) : null;
    }
    schedule();
  }
  function setView(close, seconds) {
    levels.reset();
    follow = close;
    blend = seconds && !quiet() && last ? {from:last, seconds} : null;
    viewpoint.hidden = !target;
    viewpoint.textContent = follow ? '全景に戻る' : '棚を見る';
    // The pin will disappear on the next frame. WebKit can leave focus on
    // the body after a pointer click, outside the overlay's Escape handler.
    if (id && (pins.includes(document.activeElement) || document.activeElement === document.body)) {
      host.querySelector('.room-map-index-button[aria-pressed="true"]')?.focus({preventScroll:true});
    }
    schedule();
  }
  function select(next) {
    if (!active) return false;
    if (next && next === id) {
      if (target && !follow) setView(true,.85);
      return true;
    }
    id = next;
    const pin = next && pins.find(p => p.dataset.shelfTarget === next);
    group = pin && groups.find(g => g.key === pin.dataset.mapGroup);
    const nextTarget = targets.get(pin);
    const from = !quiet() && nextTarget && presence() && last?.pose;
    target = from ? D.redirect(nextTarget, from.center, targets.values()) : nextTarget;
    plan = target && presence() ? LibraryMotion.plan(target.path, target.yaw, .225, from?.yaw) : null;
    start = (quiet() || !target || (from && target===nextTarget)) ? undefined : null;
    setView(Boolean(target),.78);
    return true;
  }
  function layout(cam,aspect) {
    const proj = D.projection(cam,aspect);
    for (const [pin,t] of targets) {
      // Project onto the enamel number at each bookcase's top front edge.
      const pc = t.key === 'PC横';
      const x = t.point[0]-(pc ? .095 : 0), y = t.shelf.size_mm[2]/1000+(pc ? 0 : .06);
      const z = t.point[2] + ({2:-.075,6:-.075,3:.08,5:.08}[t.key] || 0);
      const u = (1+x*proj[0]+y*proj[4]+z*proj[8]+proj[12])*50;
      const v = (1-x*proj[1]-y*proj[5]-z*proj[9]-proj[13])*50;
      pin.style.setProperty('--pin-u',u+'%');
      pin.style.setProperty('--pin-v',v+'%');
    }
  }
  function draw(now) {
    raf = 0;
    if (!active || dead || !host.isConnected) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w/h;
    const overview = D.mapOverview(aspect);
    if (start === null) start = now;
    const duration = plan ? plan.land + 1.34 : 1.95;
    const time = start === undefined || quiet() ? duration : Math.min(duration, (now-start)/1000);
    const shot = !target ? {progress:0} : plan ? D.performance(target,plan,time,aspect,overview)
      : D.flight(target,time/duration,aspect,overview);
    let scene = target, pose = shot.pose, progress = shot.progress;
    let camera = follow ? shot.camera : overview;
    let light = follow ? shot.light : target ? .84 : 0;
    let actor = follow ? shot.actor ?? (1-D.phase(camera.cut,.4,1)) : 1;
    // Reversing a move or choosing another shelf always starts at the frame
    // actually on screen, including halfway through a previous transition.
    if (blend) {
      blend.start ??= now;
      const t = quiet() ? 1 : D.phase(now,blend.start,blend.start+blend.seconds*1000);
      const from = blend.from;
      const next = camera;
      camera = D.tween(from.camera,next,t);
      if (from.target && from.target!==target && from.camera.cut>0) {
        // Keep the old cutaway until the rest of the room is visible again.
        // Otherwise choosing a distant shelf makes the old one vanish instantly.
        const reveal = D.phase(t,0,.5);
        camera.cut = from.camera.cut*(1-reveal) + next.cut*D.phase(t,.5,1);
        if (t<.5) {
          scene = from.target; pose = from.pose; progress = from.progress;
          light = from.light*(1-reveal);
          actor = from.actor*(1-reveal);
        } else {
          light *= D.phase(t,.5,1);
          actor *= D.phase(t,.5,1);
        }
      } else {
        light = D.mix(from.target===target ? from.light : 0,light,t);
        actor = D.mix(from.actor,actor,t);
      }
      if (t>=1) blend = null;
    }
    const wide = !follow && (!blend || blend.intro);
    frame.classList.toggle('room-camera-near',!wide);
    if (wide) layout(camera,aspect);
    try {
      const settled = follow && target && !blend && time >= duration;
      const focus = settled ? levels.layout(target,group,camera,w,h) : scene;
      renderer.draw(focus,camera,progress,light,presence(),pose,actor);
      last = {target:scene,camera,light,actor,pose,progress};
    } catch {
      lost();
      return;
    }
    if (blend || time < duration) schedule();
  }
  function toggle() {
    active = !active;
    frame.classList.toggle('room-in-3d',active);
    canvas.hidden = !active;
    control.textContent = active ? '平面図' : '立体図';
    if (active) {
      clearRoomMapGuide_(host);
      id = last = null;
      select(selected());
      if (!target && !quiet()) {
        const overview = D.mapOverview(frame.clientWidth/frame.clientHeight || 1);
        blend = {intro:true, seconds:.8, from:{light:0, actor:1,
          camera:{...overview, yaw:overview.yaw-.11, pitch:.94, span:overview.span*1.13}}};
      }
    } else {
      levels.reset();
      cancelAnimationFrame(raf);
      raf = 0;
      viewpoint.hidden = true;
      frame.classList.remove('room-camera-near');
      const pin = selected() && pins.find(p => p.dataset.shelfTarget === selected());
      const config = getRoomMapShelfConfigs_().find(s => s.key === pin?.dataset.roomKey);
      if (config) showRoomMapLibrarian_(host,selected(),config.librarian);
    }
  }
  function lost() {
    if (dead) return;
    if (active) toggle();
    fallback();
  }
  function close() {
    dead = true;
    levels.reset();
    cancelAnimationFrame(raf);
    observer.disconnect();
    prefs.disconnect();
    reduce.removeEventListener('change',finish);
    document.removeEventListener('visibilitychange',finish);
    canvas.removeEventListener('webglcontextlost',lost);
    frame.classList.remove('room-in-3d','room-camera-near');
    viewpoint.remove();
    canvas.remove();
    control.remove();
    renderer.dispose();
  }
  control.onclick = toggle;
  viewpoint.onclick = () => setView(!follow,.9);
  anchor.before(control);
  frame.prepend(canvas);
  frame.append(viewpoint);
  canvas.addEventListener('webglcontextlost',lost);
  observer.observe(frame);
  prefs.observe(document.body,{attributes:true, attributeFilter:['class']});
  reduce.addEventListener('change',finish);
  document.addEventListener('visibilitychange',finish);
  toggle();
  return {select,close};
}

const map = {"shelves":{"1":{"front":[0,-1,0],"size_mm":[600,300,1730],"glb_route":[[-1.515,0,1.065],[-0.99,0,0.72],[-0.55,0,0.47],[-0.1,0,0.3],[0.32,0,0.23],[0.495,0,0.06],[0.52,0,-0.22],[0.605,0,-0.551],[0.79,0,-0.731],[1.46,0,-0.739],[1.6,0,-0.775]],"levels":[{"key":"上1","clearance_mm":231.74666666666667,"glb_position":[1.75,1.570127,-1.122]},{"key":"上2","clearance_mm":231.74666666666667,"glb_position":[1.75,1.32038,-1.122]},{"key":"上3","clearance_mm":300.50666666666666,"glb_position":[1.75,1.036253,-1.122]},{"key":"下1","clearance_mm":233.01999999999998,"glb_position":[1.75,0.73949,-1.122]},{"key":"下2","clearance_mm":233.01999999999998,"glb_position":[1.75,0.48847,-1.122]}]},"2":{"front":[1,0,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-0.99,0,0.72],[-0.55,0,0.47],[-0.1,0,0.3],[0.32,0,0.23],[0.495,0,0.06],[0.52,0,-0.22],[0.51,0,-1.065]],"levels":[{"key":"上1","clearance_mm":218.4531886024423,"glb_position":[0.158,1.676773,-1.205]},{"key":"上2","clearance_mm":218.4531886024423,"glb_position":[0.158,1.44032,-1.205]},{"key":"上3","clearance_mm":218.4531886024423,"glb_position":[0.158,1.203867,-1.205]},{"key":"上4","clearance_mm":218.4531886024423,"glb_position":[0.158,0.967414,-1.205]},{"key":"下1","clearance_mm":218.4531886024423,"glb_position":[0.158,0.718961,-1.205]},{"key":"下2","clearance_mm":218.4531886024423,"glb_position":[0.158,0.482507,-1.205]},{"key":"下3","clearance_mm":299.280868385346,"glb_position":[0.158,0.20564,-1.205]}]},"3":{"front":[1,0,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-0.99,0,0.72],[-0.55,0,0.47],[-0.1,0,0.3],[0.32,0,0.23],[0.495,0,0.06],[0.52,0,-0.22],[0.51,0,-0.713]],"levels":[{"key":"上1","clearance_mm":218.4531886024423,"glb_position":[0.158,1.676773,-0.755]},{"key":"上2","clearance_mm":218.4531886024423,"glb_position":[0.158,1.44032,-0.755]},{"key":"上3","clearance_mm":218.4531886024423,"glb_position":[0.158,1.203867,-0.755]},{"key":"上4","clearance_mm":218.4531886024423,"glb_position":[0.158,0.967414,-0.755]},{"key":"下1","clearance_mm":218.4531886024423,"glb_position":[0.158,0.718961,-0.755]},{"key":"下2","clearance_mm":218.4531886024423,"glb_position":[0.158,0.482507,-0.755]},{"key":"下3","clearance_mm":299.280868385346,"glb_position":[0.158,0.20564,-0.755]}]},"4":{"front":[0,-1,0],"size_mm":[600,300,1730],"glb_route":[[-1.515,0,1.065],[-0.99,0,0.72],[-0.55,0,0.47],[-0.1,0,0.205]],"levels":[{"key":"上1","clearance_mm":231.74666666666667,"glb_position":[-0.15,1.570127,-0.222]},{"key":"上2","clearance_mm":231.74666666666667,"glb_position":[-0.15,1.32038,-0.222]},{"key":"上3","clearance_mm":300.50666666666666,"glb_position":[-0.15,1.036253,-0.222]},{"key":"下1","clearance_mm":233.01999999999998,"glb_position":[-0.15,0.73949,-0.222]},{"key":"下2","clearance_mm":233.01999999999998,"glb_position":[-0.15,0.48847,-0.222]},{"key":"下3","clearance_mm":297.96,"glb_position":[-0.15,0.20498,-0.222]}]},"5":{"front":[-1,0,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-1.315,0,0.56],[-1.488,0,0.18],[-1.653,0,-0.19],[-1.67,0,-0.38],[-1.649,0,-0.64],[-1.367,0,-0.757],[-0.8,0,-0.76]],"levels":[{"key":"上1","clearance_mm":194.859241126071,"glb_position":[-0.458,1.68857,-0.755]},{"key":"上2","clearance_mm":194.859241126071,"glb_position":[-0.458,1.475711,-0.755]},{"key":"上3","clearance_mm":194.859241126071,"glb_position":[-0.458,1.262852,-0.755]},{"key":"上4","clearance_mm":194.859241126071,"glb_position":[-0.458,1.049993,-0.755]},{"key":"下1","clearance_mm":194.859241126071,"glb_position":[-0.458,0.825133,-0.755]},{"key":"下2","clearance_mm":194.859241126071,"glb_position":[-0.458,0.612274,-0.755]},{"key":"下3","clearance_mm":194.859241126071,"glb_position":[-0.458,0.399415,-0.755]},{"key":"下4","clearance_mm":227.98531211750304,"glb_position":[-0.458,0.169993,-0.755]}]},"6":{"front":[-1,0,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-1.315,0,0.56],[-1.488,0,0.18],[-1.653,0,-0.19],[-1.67,0,-0.38],[-1.649,0,-0.64],[-1.367,0,-0.757],[-0.93,0,-0.76],[-0.8,0,-0.825],[-0.8,0,-1.076]],"levels":[{"key":"上1","clearance_mm":194.859241126071,"glb_position":[-0.458,1.68857,-1.205]},{"key":"上2","clearance_mm":194.859241126071,"glb_position":[-0.458,1.475711,-1.205]},{"key":"上3","clearance_mm":194.859241126071,"glb_position":[-0.458,1.262852,-1.205]},{"key":"上4","clearance_mm":194.859241126071,"glb_position":[-0.458,1.049993,-1.205]},{"key":"下1","clearance_mm":194.859241126071,"glb_position":[-0.458,0.825133,-1.205]},{"key":"下2","clearance_mm":194.859241126071,"glb_position":[-0.458,0.612274,-1.205]},{"key":"下3","clearance_mm":194.859241126071,"glb_position":[-0.458,0.399415,-1.205]},{"key":"下4","clearance_mm":227.98531211750304,"glb_position":[-0.458,0.169993,-1.205]}]},"7":{"front":[0,-1,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-1.315,0,0.56],[-1.488,0,0.18],[-1.653,0,-0.19],[-1.67,0,-0.38],[-1.649,0,-0.64],[-1.355,0,-0.762]],"levels":[{"key":"上1","clearance_mm":218.4531886024423,"glb_position":[-1.375,1.676773,-1.122]},{"key":"上2","clearance_mm":218.4531886024423,"glb_position":[-1.375,1.44032,-1.122]},{"key":"上3","clearance_mm":218.4531886024423,"glb_position":[-1.375,1.203867,-1.122]},{"key":"上4","clearance_mm":218.4531886024423,"glb_position":[-1.375,0.967414,-1.122]},{"key":"下1","clearance_mm":218.4531886024423,"glb_position":[-1.375,0.718961,-1.122]},{"key":"下2","clearance_mm":218.4531886024423,"glb_position":[-1.375,0.482507,-1.122]},{"key":"下3","clearance_mm":299.280868385346,"glb_position":[-1.375,0.20564,-1.122]}]},"8":{"front":[0,-1,0],"size_mm":[450,300,1830],"glb_route":[[-1.515,0,1.065],[-1.315,0,0.56],[-1.488,0,0.18],[-1.653,0,-0.19],[-1.67,0,-0.38],[-1.649,0,-0.64],[-1.695,0,-0.76]],"levels":[{"key":"上1","clearance_mm":218.4531886024423,"glb_position":[-1.825,1.676773,-1.122]},{"key":"上2","clearance_mm":218.4531886024423,"glb_position":[-1.825,1.44032,-1.122]},{"key":"上3","clearance_mm":218.4531886024423,"glb_position":[-1.825,1.203867,-1.122]},{"key":"上4","clearance_mm":218.4531886024423,"glb_position":[-1.825,0.967414,-1.122]},{"key":"下1","clearance_mm":218.4531886024423,"glb_position":[-1.825,0.718961,-1.122]},{"key":"下2","clearance_mm":218.4531886024423,"glb_position":[-1.825,0.482507,-1.122]},{"key":"下3","clearance_mm":299.280868385346,"glb_position":[-1.825,0.20564,-1.122]}]},"PC横":{"front":[0,-1,0],"size_mm":[600,250,1145],"glb_route":[[-1.515,0,1.065],[-0.99,0,0.72],[-0.55,0,0.47],[-0.1,0,0.3],[0.32,0,0.23],[0.495,0,0.06],[0.52,0,-0.22],[0.69,0,-0.32],[1.05,0,-0.17]],"levels":[{"key":"1","clearance_mm":183,"glb_position":[1.75,0.5925,0.088]},{"key":"2","clearance_mm":189,"glb_position":[1.75,0.3815,0.088]}]}}};
export {map, LibraryRoomGuide as guide, directory};
