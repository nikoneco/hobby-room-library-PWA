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
  bone('Gaze','Chest',0,.419,-.0015);
  bone('Atlas','Chest',0,.38696,.0036);
  bone('Mantle','Gaze',.007,.541,-.053);
  for (const s of [-1,1]){
    const f=s===1?'.L':'.R';
    bone('Thigh'+f,'Hips',s*.031,.2295,0);
    bone('Shin'+f,'Thigh'+f,s*.0328,.1302,0);
    bone('Shoe'+f,'Shin'+f,s*.03465,.0311,0);
    bone('Ear'+f,'Gaze',s*.109,.615,-.012);
    bone('Temple'+f,'Gaze',s*.123,.47,.045);
    bone('Wave'+f,'Mantle',s*.14,.412,-.042);
    bone('Tip'+f,'Wave'+f,s*.172,.24555619,-.046);
  }
  bone('Wave','Mantle',0,.416,-.102);
  bone('Tip','Wave',0,.25222999,-.139);
  bone('Skirt','Hips',0,.278,0);
  for (const f of ['Front','Back','Left','Right']) bone('Hem.'+f,'Skirt',0,.254,0);
  bone('Charms','Hips',.045,.284,.048);
  bone('Tassel','Gaze',.151,.515,.066);
  // Luna v13. Use the joints and weights supplied by the asset, including the sleeve.
  // bind() below is reserved for the legacy procedural mesh.
  bone('Shoulder.L','Chest',0.017999999,0.368499994,0.0026);
  bone('UpperArm.L','Shoulder.L',0.046000004,0.370959997,0.0046);
  bone('Forearm.L','UpperArm.L',0.117999993,0.370959997,0.004600001);
  bone('Hand.L','Forearm.L',0.187999994,0.370959997,0.004600001);
  bone('Index1.L','Hand.L',0.206,0.377959996,0.004600001);
  bone('Index2.L','Index1.L',0.218999997,0.377959996,0.004600001);
  bone('Middle1.L','Hand.L',0.207100004,0.372720003,0.004600001);
  bone('Middle2.L','Middle1.L',0.218850002,0.372720003,0.004600001);
  bone('Middle3.L','Middle2.L',0.226382002,0.372720003,0.004600001);
  bone('Ring1.L','Hand.L',0.206249997,0.367399991,0.004600001);
  bone('Ring2.L','Ring1.L',0.217050001,0.367399991,0.004600001);
  bone('Ring3.L','Ring2.L',0.2238428,0.367399991,0.004600001);
  bone('Little1.L','Hand.L',0.203999996,0.362610012,0.004600001);
  bone('Little2.L','Little1.L',0.213349998,0.362610012,0.004600001);
  bone('Little3.L','Little2.L',0.219101205,0.362610012,0.004600001);
  bone('Thumb1.L','Hand.L',0.193499997,0.37726,0.005450001);
  bone('Thumb2.L','Thumb1.L',0.201299995,0.385060012,0.006450001);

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
