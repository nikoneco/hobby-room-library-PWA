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
    // Look through each corner before the next step, then find the visitor
    // during the pivot. The smile starts before the jump and lingers after
    // the eyes reopen. These channels use the same clock as the feet.
    function travelFace(t,b) {
      const corner=path.direction(b.s+.27)-path.direction(b.s+.065);
      const depart=pivot*phase(.008,.107,t)*(1-phase(.12,begin,t));
      const arrive=delta*phase(walkEnd-.26,walkEnd-.113,t)*(1-phase(walkEnd,turnEnd-.087,t));
      const turn=clamp(.62*corner*b.w+.49*(depart+arrive),-.72,.72);
      const ready=phase(turnEnd-.33,turnEnd+.058,t);
      const hop=phase(takeoff-.2,apex-.03,t)*(1-phase(apex+.094,land+.39,t));
      return {
        x:turn,
        y:-.18*b.w+.32*pulse(t,turnEnd-.083,.2)+.25*pulse(t,takeoff-.09,.12)-.21*pulse(t,land+.052,.123),
        brow:.35*abs(turn)+.57*pulse(t,turnEnd-.06,.187)+.28*hop,
        warmth:.29*ready+.71*hop
      };
    }

    function sample(t, gesture) {
      t=clamp(t,0,end);
      const b=body(t),r=R.pose(),a=Math.floor(t*clock),k=t*clock-a;
      const h={};
      for(const prop in tracks[a]) h[prop]=mix(tracks[a][prop],tracks[a+1][prop],k);
      // The feet still use the two planted ankle targets below. Apply the
      // change of balance before solving the knees, not to the whole model.
      if (gesture) {
        const g=gesture;
        b.dy+=g.lift;
        b.weight+=g.shift;
        b.bank+=g.lean;
        b.hipYaw+=g.turn*.26;
        b.chestYaw+=g.turn;
        b.pitch+=g.bend;
        b.headYaw+=g.look;
        b.headPitch+=g.nod;
        b.headRoll+=g.tilt;
        h.tw+=g.hair;
        h.tail+=g.tail;
        h.side+=g.sway;
        h.fringe-=g.sway;
        h.jewel+=g.sway*2;
        h.flap+=g.hem;
      }
      r.set('Travel',rot(0,b.y),b.pos);
      r.set('Hips',rot(0,b.hipYaw-b.y,b.bank*.44),[b.weight,b.dy,0]);
      r.worldAt('Chest',rot(b.pitch,b.chestYaw,b.bank));
      r.worldAt('Gaze',rot(b.headPitch,b.headYaw,b.headRoll));
      const lift=.007*b.crouch+.006*b.up-.0027*b.w*sin(2*b.wave-.5);
      const hug=gesture?.hug || 0;
      r.set('Atlas',rot(-.072*b.up-.02*b.crouch-.054*hug,.025*b.w*b.load+.08*hug,.046*b.up-.063*hug),
        [-.002*hug,lift+.006*hug,b.crouch*.005-.003*hug]);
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
        const perk=gesture ? (f>0 ? gesture.nearEar : gesture.farEar) : 0;
        r.set('Ear'+suffix,rot(h.ear-.057*b.crouch+.54*perk,-f*.23*perk,
          f*(perk-twitch-.058*b.up+.09*b.crouch)));
        // Sweep the left lock behind the lifted sleeve. Let both locks
        // hang down as the head bows towards the bottom shelf.
        const sweep=gesture ? (f>0 ? .48*gesture.elbow+1.22*gesture.bend : 0)-gesture.nod : 0;
        r.set('Temple'+suffix,rot(-h.flap*.34-.019*b.w+sweep,.24*h.fringe,h.fringe*.5+f*.05*b.up));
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
      r.set('Tassel',rot(-h.ear-(gesture?.nod||0)*.87,h.fringe*.58,h.jewel));
      const blink=(c,hold=0)=>phase(c-.071,c,t)*(1-phase(c+hold,c+hold+.104,t));
      const joy=max(blink(apex-.079,.18),gesture?.smile || 0);
      const eyes=max(blink(walkEnd+.06),joy,walkEnd>3?blink(1.48):0,walkEnd>5?blink(3.84):0);
      return {...r,feet:limbs,time:t,center:b.pos,yaw:b.y,progress:b.s/L,hop:b.hop,eyes,joy,face:travelFace(t,b)};
    }
    return {sample,path,walkEnd,turnEnd,takeoff,apex,land,end,delta,count,turnCount,step,begin,
      marks:[['出発',0],['小走り',begin+step],['振り向き',walkEnd],['踏み切り',takeoff-.12],['ジャンプ',apex],['着地',land+.086],['余韻',end]]};
  }
  return {plan,pathFor,phase};
})(typeof module!=='undefined'?require('./rig'):LibraryRig);
if(typeof module!=='undefined')module.exports=LibraryMotion;
