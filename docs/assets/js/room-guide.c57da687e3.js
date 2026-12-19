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

;
// Shelf identity comes from parseBookshelfPosition_ in the existing book detail.
const LibraryDirections = (() => {
  const clamp = v => Math.max(0, Math.min(1, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = t => t * t * t * (t * (6 * t - 15) + 10);
  const phase = (t, from, to) => ease(clamp((t - from) / (to - from)));
  const rad = Math.PI / 180;
  const neighbors = {2:'3',3:'2',5:'6',6:'5',7:'8',8:'7'};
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
  function redirect(target, from, destinations, departure) {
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
    const leg=route(path);
    const adjacent=leg.distance<.4 && !!departure?.key && neighbors[target.key]===departure.key;
    return {...target,...leg,departure,adjacent};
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
    // A change of destination starts from the current aisle. The directory
    // blends in from the last rendered frame, including a mid-stride turn.
    const {departure,adjacent}=target;
    const approach=phase(time,.08,Math.min(departure ? 4.7 : 2.55,plan.walkEnd*.74));
    const local=departure ? 1-phase(target.distance,.42,1.55) : 0;
    // Look past the PC rack from its open side on a return from shelf 1.
    const eastYaw=target.key==='PC横' ? -.68 : .48;
    const startYaw=departure ? mix(departure.yaw,eastYaw,phase(target.path[0][0],-.06,.51)) : origin.yaw;
    const aerial=tween({...origin,yaw:startYaw},room,approach);
    aerial.yaw=mix(aerial.yaw,target.yaw,local);
    // The camera follows the route, never the individual footfalls. Look
    // through a bend by averaging positions a little ahead of the reader.
    const follow=departure ? 1 : phase(time,.056,Math.min(1.8,plan.walkEnd*.72));
    const s=plan.path.length*pose.progress;
    const behind=plan.path.point(s-.16), ahead=plan.path.point(s+.21), far=plan.path.point(s+.44);
    const aim=(v,i)=>.13*behind[i]+.35*v+.34*ahead[i]+.18*far[i];
    aerial.x=mix(aerial.x,aim(x,0),follow);
    aerial.z=mix(aerial.z,aim(z,2),follow);
    aerial.y=mix(aerial.y,.407,follow);
    // Rise gently to see over the workstation as the path enters the
    // east aisle. Keep a lower three-quarter view on the open floor.
    const pitch=.352+.45*phase(aim(x,0),-.65,.61);
    aerial.pitch=mix(aerial.pitch,adjacent ? .34 : pitch,follow);
    const span=Math.max(1.88-.39*local,(1.4-.22*local)/aspect);
    aerial.span=Math.exp(mix(Math.log(aerial.span),Math.log(span),follow));
    const close={x,y:.391,z,yaw:target.yaw,pitch:.26,
      span:Math.max(1.092,.848/aspect),cut:1};
    const move=phase(time,Math.max(.16,plan.walkEnd-1.39),plan.turnEnd-.047);
    const guided=tween(aerial,close,move);
    guided.cut=adjacent ? 1 : phase(time,Math.max(.096,plan.walkEnd-1.46),plan.walkEnd+.025);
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
  // Project the numbered nameplates. At a grazing angle the tops of two
  // shelves can coincide. Separate their hit areas in screen pixels only.
  function mapPins(shelves,camera,w,h,buttonWidth){
    const m=projection(camera,w/h);
    const project=([x,y,z])=>({
      u:(1+x*m[0]+y*m[4]+z*m[8]+m[12])*w/2,
      v:(1-x*m[1]-y*m[5]-z*m[9]-m[13])*h/2
    });
    const points=shelves.map(t=>{
      const pc=t.key==='PC横';
      return project([t.point[0]-(pc?.095:0),t.shelf.size_mm[2]/1000+(pc?0:.06),
        t.point[2]+({2:-.075,6:-.075,3:.08,5:.08}[t.key]||0)]);
    });
    const gap=Math.max(21,Math.min(.071*w,43))+1;
    const pad=gap/2+2;
    for(let pass=0;pass<6;pass++){
      for(const p of points){
        const corner=buttonWidth ? 1-phase(p.u,9+buttonWidth+pad,49+buttonWidth+pad) : 0;
        p.v=Math.max(p.v,pad+49*corner);
      }
      let clear=true;
      for(let i=1;i<points.length;i++)for(let j=0;j<i;j++){
        const a=points[i],b=points[j];
        const du=a.u-b.u,dv=a.v-b.v,len=Math.hypot(du,dv);
        if(len>=gap-.01)continue;
        clear=false;
        const dx=len>0?(gap-len)*du/(2*len):gap/2;
        const dy=len>0?(gap-len)*dv/(2*len):0;
        a.u+=dx;a.v+=dy;b.u-=dx;b.v-=dy;
      }
      if(clear)break;
    }
    // Floor labels disappear behind the numbered shelves when seen from
    // the back. They should never obscure a selectable pin.
    function landmark(position){
      const p=project(position);
      const free=Math.min(...points.map(q=>Math.hypot(Math.max(0,Math.abs(q.u-p.u)-8),q.v-p.v)));
      p.opacity=phase(free,gap/2+7,gap/2+16);
      return p;
    }
    return {points,entrance:landmark([-1.52,.03,1.34]),cabinet:landmark([.175,.07,1.27])};
  }
  return { locate, redirect, neighbors, along, view, mapOverview, mapPins, tween, flight, performance, projection, phase, ease, clamp, mix };
})();
if (typeof module !== 'undefined') module.exports = LibraryDirections;

;
// Luna v13, generated from PointLow / PointMid / PointHigh.
const LunaArmKeys = [
  [0,[18000,-18460,-1000,0,0,0,100000,14,-25386,-52037,81533,39181,-60690,9561,68485,26674,-51717,8346,80896],[18000,-18460,-1000,0,0,0,100000,14,-25386,-52037,81533,39181,-60690,9561,68485,26674,-51717,8346,80896],[18000,-18460,-1000,0,0,0,100000,14,-25386,-52037,81533,39181,-60690,9561,68485,26674,-51717,8346,80896],[67,-9758,686,99520,0,3141,0,99951,-30,-9671,-313,99531,0,2443,0,99970,0,873,0,99996,-55,-10453,-521,99451,0,2530,0,99968,0,873,0,99996,-218,-11405,-1899,99329,0,2312,0,99973,0,873,0,99996,14571,-4658,-4220,98733,-152,8714,-1739,99604]],
  [12,[18000,-18460,-1000,0,0,0,100000,-190,-27177,-49139,82745,39187,-61133,6117,68481,27062,-49186,10725,82057],[18000,-18460,-1000,0,0,0,100000,-190,-27177,-49139,82745,39187,-61133,6117,68481,27062,-49186,10725,82057],[18000,-18460,-1000,0,0,0,100000,-190,-27177,-49139,82745,39187,-61133,6117,68481,27062,-49186,10725,82057],[67,-9758,686,99520,0,3141,0,99951,-30,-9671,-313,99531,0,2443,0,99970,0,873,0,99996,-55,-10453,-521,99451,0,2530,0,99968,0,873,0,99996,-218,-11405,-1899,99329,0,2312,0,99973,0,873,0,99996,14571,-4658,-4220,98733,-152,8714,-1739,99604]],
  [16,[18096,-18422,-943,-1,-553,117,99998,-1279,-28063,-47996,83110,39143,-60479,4466,69211,26875,-48589,11677,82344],[18096,-18422,-943,-1,-528,167,99998,-1289,-28087,-48049,83071,39171,-60443,4459,69227,26882,-48602,11704,82330],[18096,-18422,-943,-1,-503,217,99999,-1299,-28110,-48103,83032,39198,-60409,4452,69242,26888,-48614,11729,82318],[67,-9758,685,99520,0,3141,0,99951,-30,-10000,-303,99498,0,1953,0,99981,0,579,0,99998,-55,-10509,-520,99445,0,2450,0,99970,0,832,0,99997,-218,-11405,-1899,99329,0,2312,0,99973,0,873,0,99996,14921,-4976,-4398,98657,-233,8464,-2029,99620]],
  [19,[18341,-18324,-795,-8,-1970,417,99980,-3268,-27810,-47771,83270,38846,-59433,3143,70348,26507,-47763,11494,82970],[18341,-18324,-795,-11,-1881,595,99981,-3304,-27890,-47962,83132,38928,-59322,3126,70397,26527,-47807,11567,82928],[18341,-18324,-795,-14,-1792,774,99981,-3341,-27970,-48151,82994,39007,-59213,3111,70446,26545,-47851,11637,82887],[74,-10846,678,99408,0,3141,0,99951,-28,-13183,-211,99127,0,-2802,0,99961,0,-2269,0,99974,-61,-12985,-466,99152,0,-1123,0,99994,0,-954,0,99995,-251,-12988,-1914,99134,0,107,0,100000,0,5,0,100000,16540,-6455,-5235,98272,-603,7247,-3351,99679]],
  [22,[18674,-18191,-596,-32,-3890,822,99921,-5647,-26872,-47772,83449,38074,-58347,1605,71718,26148,-44872,10646,84790],[18674,-18191,-596,-44,-3714,1175,99924,-5718,-27021,-48150,83179,38210,-58148,1584,71808,26180,-44964,10757,84718],[18674,-18191,-596,-54,-3537,1527,99926,-5789,-27169,-48526,82907,38343,-57950,1564,71897,26210,-45056,10867,84645],[107,-15879,663,98729,0,-1431,0,99990,-8,-19023,-43,98174,0,-11559,0,99330,0,-7523,0,99717,-65,-18469,-348,98279,0,-9068,0,99588,0,-4931,0,99878,-354,-17777,-1959,98387,0,-6590,0,99783,0,-2633,0,99965,19010,-8727,-6546,97568,-1154,5225,-5278,99717]],
  [25,[19031,-18048,-382,-75,-5951,1257,99815,-7858,-25495,-47673,83759,37000,-57387,500,73058,25805,-40107,9995,87325],[19031,-18048,-382,-102,-5681,1796,99822,-7963,-25712,-48251,83350,37173,-57109,481,73188,25845,-40252,10124,87232],[19031,-18048,-382,-127,-5411,2335,99826,-8069,-25929,-48823,82939,37339,-56836,465,73316,25881,-40396,10249,87140],[156,-23656,639,97159,0,-13186,0,99127,47,-26589,172,96400,0,-22918,0,97339,0,-14390,0,98959,-50,-26003,-186,96560,0,-20020,0,97976,0,-10452,0,99452,-517,-24854,-2015,96840,0,-16537,0,98623,0,-6572,0,99784,21794,-11326,-8077,96600,-1739,2721,-7271,99683]],
  [28,[19350,-17920,-190,-128,-7790,1644,99682,-9597,-24305,-47128,84238,35972,-55940,1168,74669,25171,-36305,9976,89157],[19350,-17920,-190,-175,-7437,2349,99695,-9737,-24587,-47887,83711,36178,-55602,1164,74821,25229,-36481,10040,89061],[19350,-17920,-190,-217,-7083,3055,99702,-9871,-24867,-48626,83185,36336,-55301,1169,74967,25259,-36658,10133,88969],[210,-32639,609,94521,0,-28931,0,95724,150,-34934,402,93699,0,-35362,0,93539,0,-22056,0,97537,-1,-34599,-4,93824,0,-32485,0,94576,0,-16855,0,98569,-728,-33248,-2064,94286,0,-28354,0,95896,0,-11329,0,99356,24435,-13850,-9589,95494,-2236,144,-8915,99577]],
  [31,[19642,-17803,-15,-190,-9467,1996,99531,-10859,-23304,-46047,84963,34955,-54159,2740,76403,24404,-32972,10016,90648],[19642,-17803,-15,-259,-9038,2853,99550,-11027,-23642,-46970,84340,35171,-53826,2817,76536,24488,-33150,9762,90588],[19642,-17803,-15,-321,-8607,3710,99559,-11185,-23974,-47868,83719,35272,-53561,2903,76673,24493,-33350,9738,90515],[260,-41335,573,91055,0,-45218,0,89193,295,-43137,617,90215,0,-47394,0,88056,0,-29708,0,95485,84,-43283,174,90147,0,-44934,0,89336,0,-23473,0,97206,-968,-41989,-2092,90728,0,-40596,0,91389,0,-16417,0,98643,26627,-16019,-10894,94423,-2575,-2131,-10021,99441]],
  [34,[19952,-17679,171,-268,-11251,2370,99336,-11671,-21978,-44488,86032,33741,-52549,4297,77985,23608,-28513,10021,92354],[19952,-17679,171,-366,-10740,3387,99363,-11851,-22379,-45571,85335,33857,-52321,4531,78075,23658,-28695,9394,92351],[19952,-17679,171,-453,-10228,4405,99377,-12028,-22764,-46643,84626,33851,-52155,4784,78173,23618,-28918,9144,92317],[299,-48424,540,87491,0,-58952,0,80776,462,-50382,793,86376,0,-57735,0,81649,0,-36584,0,93068,195,-51177,327,85912,0,-56004,0,82847,0,-29661,0,95500,-1214,-50180,-2092,86465,0,-51906,0,85474,0,-21354,0,97694,28228,-17678,-11881,93539,-2753,-3872,-10611,99322]],
  [37,[20274,-17550,365,-364,-13097,2754,99100,-11875,-19943,-42753,87370,32349,-51740,5718,79018,22855,-22756,9838,94144],[20274,-17550,365,-497,-12501,3937,99136,-12019,-20417,-43951,86643,32191,-51764,6202,79030,22762,-22928,9051,94204],[20274,-17550,365,-615,-11904,5121,99155,-12190,-20874,-45176,85877,32015,-51771,6715,79055,22645,-23150,8460,94232],[321,-52804,516,84920,0,-68046,0,73278,620,-55993,917,82847,0,-65477,0,75583,0,-42003,0,90751,310,-57556,441,81774,0,-64682,0,76264,0,-34818,0,93743,-1439,-57066,-2069,82080,0,-61206,0,79081,0,-25673,0,96648,29470,-19039,-12669,92782,-2827,-5272,-10876,99227]],
  [40,[20600,-17420,560,-475,-14959,3141,98824,-11496,-17137,-40919,88881,30818,-51251,7525,79793,22000,-16166,9554,95726],[20600,-17420,560,-648,-14278,4490,98871,-11544,-17697,-42170,88177,30233,-51658,8402,79667,21660,-16276,9134,95826],[20600,-17420,560,-803,-13595,5842,98896,-11656,-18259,-43473,87412,29736,-51970,9343,79547,21380,-16451,8187,95944],[324,-53705,508,84353,0,-71325,0,70091,729,-59422,987,80421,0,-70060,0,71355,0,-45362,0,89120,403,-61859,512,78569,0,-70349,0,71071,0,-38395,0,92335,-1612,-62064,-2036,78367,0,-67781,0,73524,0,-28934,0,95723,30550,-20317,-13372,92060,-2819,-6535,-10884,99151]],
  [43,[20923,-17291,754,-600,-16793,3519,98515,-10946,-14030,-39114,90296,29665,-49805,10019,80865,21216,-8602,9040,96923],[20923,-17291,754,-818,-16028,5032,98575,-10841,-14670,-40346,89663,28631,-50663,11523,80503,20620,-8501,9494,97017],[20923,-17291,754,-1013,-15259,6548,98607,-10832,-15374,-41619,88962,27670,-51353,13132,80155,20079,-8544,8789,97194],[321,-53381,509,84558,0,-70965,0,70456,760,-60327,1004,79744,0,-71246,0,70171,0,-46254,0,88660,444,-63606,539,77161,0,-72597,0,68772,0,-39875,0,91706,-1708,-64709,-2012,76196,0,-71183,0,70235,0,-30711,0,95167,31405,-21453,-13942,91428,-2727,-7581,-10622,99107]],
  [46,[21233,-17167,940,-733,-18555,3880,98184,-10591,-10970,-37643,91381,28910,-47283,12565,82284,20500,-977,7607,97575],[21233,-17167,940,-1000,-17709,5550,98258,-10265,-11662,-38775,90858,27523,-48628,15006,81564,19734,-440,9014,97617],[21233,-17167,940,-1239,-16858,7224,98296,-10085,-12549,-39901,90270,26159,-49595,17531,80924,18966,-177,9111,97761],[357,-52610,577,85039,0,-68912,0,72465,766,-60507,1008,79607,0,-71481,0,69931,0,-46432,0,88567,450,-63846,542,76962,0,-72903,0,68448,0,-40079,0,91617,-1726,-65185,-2007,75789,0,-71788,0,69616,0,-31036,0,95062,32018,-22414,-14356,90920,-2570,-8374,-10124,99100]],
  [49,[21525,-17050,1115,-870,-20203,4216,97843,-10609,-8208,-36694,92052,28337,-44013,14750,83919,19768,5774,5138,97722],[21525,-17050,1115,-1188,-19280,6032,97931,-9995,-8913,-37637,91674,26745,-45865,18431,82713,18957,6875,7113,97687],[21525,-17050,1115,-1471,-18352,7852,97976,-9599,-10046,-38485,91246,25181,-46871,22026,81755,18092,7622,8435,97690],[437,-49882,759,86666,0,-63114,0,77567,769,-60591,1009,79543,0,-71591,0,69819,0,-46516,0,88523,453,-63959,544,76869,0,-73047,0,68295,0,-40175,0,91575,-1732,-65338,-2005,75657,0,-71982,0,69416,0,-31140,0,95028,32404,-23187,-14617,90547,-2376,-8917,-9468,99122]],
  [52,[21789,-16944,1274,-1005,-21693,4517,97509,-10818,-5484,-36301,92386,27445,-40943,16656,85399,18824,11022,1745,97576],[21789,-16944,1274,-1371,-20702,6465,97610,-9840,-6225,-36900,92211,25762,-43427,21709,83541,18068,12785,3683,97450],[21789,-16944,1274,-1698,-19702,8417,97663,-9122,-7699,-37221,92044,24175,-44096,26343,82324,17205,14039,6660,97276],[523,-45548,1022,89017,0,-56711,0,82364,769,-60592,1009,79543,0,-71592,0,69818,0,-46516,0,88523,453,-63961,544,76867,0,-73050,0,68291,0,-40178,0,91574,-1732,-65343,-2005,75652,0,-71989,0,69409,0,-31144,0,95027,32608,-23772,-14750,90300,-2178,-9245,-8769,99161]],
  [55,[22019,-16852,1412,-1130,-22985,4777,97199,-10799,-2245,-36321,92516,25995,-38532,19020,86474,17565,15650,-4414,97093],[22019,-16852,1412,-1541,-21933,6838,97313,-9436,-3089,-36451,92589,24595,-41724,25659,83641,17136,18500,-1640,96755],[22019,-16852,1412,-1909,-20872,8905,97373,-8261,-5080,-35866,92842,23269,-41264,31331,82305,16449,20133,4051,96476],[588,-40669,1321,91345,0,-49766,0,86737,768,-60567,1009,79561,0,-71560,0,69851,0,-46492,0,88535,452,-63936,544,76887,0,-73018,0,68325,0,-40156,0,91583,-1731,-65318,-2005,75674,0,-71957,0,69442,0,-31127,0,95032,32690,-24183,-14797,90153,-2008,-9418,-8146,99201]],
  [58,[22211,-16776,1526,-1238,-24054,4991,96928,-10817,846,-36691,92391,24217,-36191,21504,87415,16048,19570,-12014,95995],[22211,-16776,1526,-1690,-22952,7145,97053,-9021,-62,-36242,92764,23570,-39645,29950,83521,16263,23343,-7723,95556],[22211,-16776,1526,-2093,-21840,9307,97119,-7290,-2746,-34398,93574,22935,-37456,36490,82095,16078,25301,1026,95396],[598,-34673,1617,93781,0,-42054,0,90728,767,-60527,1008,79592,0,-71508,0,69904,0,-46453,0,88556,451,-63895,543,76921,0,-72966,0,68381,0,-40121,0,91599,-1730,-65277,-2006,75709,0,-71905,0,69495,0,-31099,0,95041,32711,-24536,-14797,90050,-1835,-9517,-7506,99246]],
  [61,[22395,-16702,1637,-1348,-25082,5195,96654,-11116,3578,-37302,92044,22419,-33830,23645,88283,14513,22507,-18910,94474],[22395,-16702,1637,-1839,-23932,7439,96791,-8820,2593,-36131,92790,22770,-36510,33747,83724,15489,26321,-13000,94331],[22395,-16702,1637,-2278,-22771,9691,96863,-6420,-819,-32816,94240,23100,-32687,40888,82013,16042,28674,-1812,94431],[533,-27054,1896,96251,0,-34103,0,94005,765,-60477,1007,79630,0,-71443,0,69971,0,-46403,0,88582,450,-63844,542,76964,0,-72900,0,68451,0,-40077,0,91618,-1728,-65225,-2006,75754,0,-71840,0,69563,0,-31063,0,95053,32679,-24858,-14756,89980,-1654,-9559,-6822,99294]],
  [64,[22577,-16629,1746,-1461,-26096,5395,96373,-11650,5971,-38057,91544,21043,-31487,25188,89058,13357,24041,-23243,93292],[22577,-16629,1746,-1993,-24898,7728,96521,-8729,4838,-35888,92803,22000,-32071,36546,84569,14764,26543,-16260,93878],[22577,-16629,1746,-2469,-23687,10069,96599,-5556,753,-31016,94903,23123,-27426,44188,82223,15963,29542,-4068,94106],[433,-19183,2216,98117,0,-26525,0,96418,763,-60422,1006,79672,0,-71370,0,70045,0,-46348,0,88611,448,-63787,541,77012,0,-72828,0,68528,0,-40029,0,91639,-1725,-65168,-2007,75803,0,-71768,0,69638,0,-31025,0,95066,32602,-25142,-14680,89942,-1471,-9550,-6132,99343]],
  [67,[22750,-16560,1850,-1572,-27051,5583,96097,-12147,8383,-38891,90938,20132,-28596,26134,89967,12671,23403,-24093,93334],[22750,-16560,1850,-2145,-25809,7998,96257,-8434,7081,-35375,92884,20705,-26198,38819,85896,13820,23321,-17458,94659],[22750,-16560,1850,-2656,-24552,10423,96341,-4319,2208,-28595,95702,21946,-21312,46664,82986,15164,27090,-5615,94893],[321,-12554,2535,99176,0,-19478,0,98085,761,-60366,1005,79714,0,-71298,0,70119,0,-46293,0,88639,447,-63730,541,77059,0,-72755,0,68606,0,-39980,0,91660,-1723,-65112,-2008,75852,0,-71695,0,69712,0,-30986,0,95078,32494,-25381,-14579,89930,-1296,-9503,-5477,99388]],
  [70,[22905,-16498,1943,-1674,-27908,5750,95840,-12563,10461,-39518,90394,18633,-25313,25938,91320,11634,22788,-23284,93826],[22905,-16498,1943,-2285,-26625,8239,96010,-7824,8777,-34042,93289,18752,-19183,39119,88035,12393,19537,-16856,95815],[22905,-16498,1943,-2830,-25326,10739,96100,-2589,3359,-25281,96659,20176,-14565,47246,84549,13866,24009,-5716,95909],[239,-8482,2810,99600,0,-12514,0,99214,759,-60316,1004,79752,0,-71232,0,70185,0,-46244,0,88665,446,-63678,540,77102,0,-72689,0,68676,0,-39936,0,91679,-1721,-65060,-2008,75896,0,-71630,0,69780,0,-30950,0,95090,32374,-25573,-14469,89937,-1139,-9434,-4899,99427]],
  [74,[23071,-16431,2043,-1788,-28824,5928,95555,-12879,12316,-39630,90066,15840,-20606,23744,93599,9776,22205,-20560,94809],[23071,-16431,2043,-2440,-27498,8496,95738,-6096,10220,-30419,94515,15440,-10164,34862,91885,9969,15525,-13461,97357],[23071,-16431,2043,-3023,-26153,11076,95834,429,4666,-19695,97929,17504,-6545,44314,87676,11781,20653,-3524,97068],[137,-4478,3047,99853,0,-6105,0,99813,758,-60266,1003,79790,0,-71167,0,70252,0,-46194,0,88691,445,-63626,539,77144,0,-72623,0,68745,0,-39892,0,91699,-1720,-65008,-2009,75940,0,-71564,0,69847,0,-30915,0,95101,32232,-25750,-14341,89958,-980,-9343,-4322,99464]],
  [78,[23175,-16390,2105,-1861,-29392,6038,95374,-12828,13043,-38885,90296,12709,-16401,19987,95760,7758,21971,-17140,95725],[23175,-16390,2105,-2539,-28039,8654,95564,-3510,11214,-25464,95987,12021,-4340,26485,95578,7559,13943,-8351,98380],[23175,-16390,2105,-3145,-26666,11284,95664,3389,5881,-14257,98746,15246,-1688,38974,90806,9988,19193,90,97631],[60,-1940,3072,99934,0,-3016,0,99954,757,-60246,1003,79805,0,-71141,0,70277,0,-46175,0,88701,444,-63606,539,77161,0,-72597,0,68772,0,-39875,0,91706,-1719,-64988,-2009,75957,0,-71539,0,69873,0,-30902,0,95106,32156,-25830,-14273,89973,-902,-9293,-4047,99481]],
  [82,[23199,-16381,2119,-1878,-29524,6063,95331,-12699,12872,-38219,90622,10340,-14211,17315,96909,6266,22526,-15120,96045],[23199,-16381,2119,-2562,-28164,8691,95523,-1939,11534,-22528,96725,9941,-2491,20973,97237,6165,14639,-5064,98600],[23199,-16381,2119,-3174,-26785,11332,95625,4744,6381,-11715,98993,14368,-137,35971,92193,9275,19570,2602,97592],[48,-1570,3053,99941,0,-2094,0,99978,757,-60246,1003,79805,0,-71141,0,70277,0,-46175,0,88701,444,-63606,539,77161,0,-72597,0,68772,0,-39875,0,91706,-1719,-64988,-2009,75957,0,-71539,0,69873,0,-30902,0,95106,32153,-25833,-14270,89973,-899,-9290,-4035,99482]],
  [88,[23146,-16401,2088,-1841,-29236,6008,95424,-12562,12203,-38048,90805,9574,-13740,16360,97221,5783,22868,-15101,95998],[23146,-16401,2088,-2512,-27891,8611,95612,-1914,11169,-22654,96739,9700,-2569,21187,97213,6011,15325,-5096,98504],[23146,-16401,2088,-3111,-26526,11227,95711,4735,6037,-11791,99006,14459,-91,36224,92080,9335,20056,2755,97484],[48,-1570,3053,99941,0,-2094,0,99978,757,-60246,1003,79805,0,-71141,0,70277,0,-46175,0,88701,444,-63606,539,77161,0,-72597,0,68772,0,-39875,0,91706,-1719,-64988,-2009,75957,0,-71539,0,69873,0,-30902,0,95106,32153,-25833,-14270,89973,-899,-9290,-4035,99482]],
  [94,[23061,-16436,2037,-1781,-28769,5917,95573,-12342,11411,-38026,90948,9653,-13500,15968,97312,5825,22538,-15543,96003],[23061,-16436,2037,-2431,-27446,8481,95754,-1934,10586,-22987,96725,9858,-2641,21702,97082,6116,15093,-5991,98483],[23061,-16435,2037,-3011,-26104,11056,95850,4649,5484,-12059,99009,14548,-114,36831,91825,9421,19910,1735,97529],[48,-1570,3053,99941,0,-2094,0,99978,757,-60246,1003,79805,0,-71141,0,70277,0,-46175,0,88701,444,-63606,539,77161,0,-72597,0,68772,0,-39875,0,91706,-1719,-64988,-2009,75957,0,-71539,0,69873,0,-30902,0,95106,32153,-25833,-14270,89973,-899,-9290,-4035,99482]]
];
if(typeof module!=='undefined')module.exports=LunaArmKeys;

;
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

;
// A distance-based gait. No frame history is required to scrub, skip or replay.
const LibraryMotion = ((R,finishPose) => {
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
  // Lay down alternating footprints in metres before assigning any times.
  // Long open stretches invite a trot. Braking begins before the bend so
  // the inside foot can take a shorter step, even on rerouted journeys.
  function gait(path,repeat,begin) {
    const L=path.length;
    const distance=repeat ? soft(1.15,2.03,L) : soft(2.15,2.65,L);
    function bend(s) {
      const ahead=path.direction(s+.29), now=path.direction(s+.047);
      return soft(.24,1.22,abs(ahead-now)+abs(now-path.direction(s-.151)));
    }
    function jog(s) {
      return distance*phase(.112,.678,s)*phase(.142,.785,L-s)*(1-.87*bend(s));
    }
    // Integrate the reciprocal step length. Redistribute the remainder
    // across all steps so the last one lands on the exact shelf mark.
    const N=ceil(L/.018), beats=[0];
    for(let i=0;i<N;i++){
      const s=(i+.5)*L/N;
      beats.push(beats[i]+(L/N)/(.157+.039*jog(s)-.018*bend(s)));
    }
    const count=max(2,round(beats[N])), stops=[0];
    for(let i=1,j=1;i<count;i++){
      const at=i*beats[N]/count;
      while(beats[j]<at)j++;
      stops.push((j-1+(at-beats[j-1])/(beats[j]-beats[j-1]))*L/N);
    }
    stops.push(L);
    const times=[begin], lengths=[], speeds=stops.map(jog);
    for(let i=0;i<=count;i++){
      const s=stops[i], stride=((stops[i+1]??L)-(stops[i-1]??0))*.5;
      const brisk=speeds[i];
      const seconds=max(.17,.243-.073*brisk+.012*bend(s),stride/1.107);
      lengths.push(seconds);
      times.push(times[i]+seconds);
    }

    // Match cadence on both sides of every beat. Quadratic weights blend
    // adjacent footfalls under the pelvis without moving the planted foot.
    function at(t) {
      let i=0;
      while(i<count && t>=times[i+1])i++;
      const dt=lengths[i],u=clamp((t-times[i])/dt);
      const enter=2*dt/(dt+(lengths[i-1]??dt));
      const leave=2*dt/(dt+(lengths[i+1]??dt));
      const k=u+u*(1-u)*((enter-1)*(1-u)-(leave-1)*u);
      // Spread the change of posture over the same footfalls as the
      // change in speed. A sharp corner must not jerk the book forward.
      const blend=values=>values[i]+.5*((values[i+1]??values[i])-values[i])*k*k
        +.5*((values[i-1]??values[i])-values[i])*(1-k)**2;
      return {u:i+k,s:blend(stops),jog:blend(speeds)};
    }
    return {count,times,stops,at,speeds};
  }

  const demo=[[-1.10,0,.40],[-.64,0,.38],[-.29,0,.26],[0,0,0]];
  function plan(points=demo, facing=0, gaze=.085, initialYaw) {
    const path=pathFor(points),L=path.length;
    const entry=path.direction(0);
    const pivot=initialYaw===undefined ? 0 : angle(initialYaw,entry);
    const pivots=abs(pivot)>.04 ? ceil(abs(pivot)/.79)+1 : 0;
    const begin=.18+.15*pivots;
    const pace=gait(path,initialYaw!==undefined,begin);
    const {count,times,stops}=pace;
    const step=times[1]-begin, walkEnd=times.at(-1);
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
      const f=(n%2?-1:1)*first,s=stops[n+1]??L;
      const list=feet[f];
      // At a walk both shoes share the floor briefly. During a trot the
      // trailing shoe pushes off just before the leading shoe touches down.
      const dt=times[n+1]-times[n], jog=pace.speeds[n];
      list.push({t:times[n]+dt*(.018-.136*jog),dt:dt*(.913+.309*jog),jog,
        from:list.at(-1)?.to||startFoot(f),to:at(s,path.direction(s),f),
        size:n===0||n===count?.74:1});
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
        const run=move.jog||0;
        const k=mix(phase(.026,.957,u),soft(.018,.982,u),.5+.42*run);
        const bow=sin(PI*u)**2;
        const yaw=mix(move.from.yaw,to.yaw,k);
        const outside=f*(move.pivot?.011:.0055)*bow;
        to={pos:add(lerp(move.from.pos,to.pos,k),turn([outside,0,0],yaw)),yaw};
        pitch=move.size*((.365+.255*run)*pulse(u,.25,.195)-.155*pulse(u,.786,.156))
          *soft(0,.125,u)*soft(1,.93,u);
        height=(.032+.023*run)*move.size*sin(PI*clamp((u-.04)/.921))**2;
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
      const {u,s,jog}=pace.at(t);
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
      const prepare=phase(begin-.16,begin+.01,t)*(1-phase(begin+.01,begin+.134,t));
      const weight=-load*w*(.012-.004*jog)-first*.009*prepare+
        .006*swivel*sin(PI*turnCount*tf)*Math.sign(delta);
      // Stay lower at full stride so the leading knee is still flexed
      // when its heel lands, including the long outside step at a bend.
      const bounce=mix(.0102*beat-.0055,.001-.021*beat,jog);
      const dy=bounce*w-.006*prepare-.004*swivel+.004*swivel*sin(turnCount*PI*tf)**2+
        hop-.027*crouch+.0055*rise-.002*settle+carry;
      const pitch=.055*w+.155*jog+.052*prepare+.145*crouch-.095*up+.027*swivel;
      const hipTurn=(.081+.036*jog)*sway*w;
      const bank=.035*w*load-(.064+.045*jog)*corner;
      const nod=.028*w*sin(wave*2-.68)+.046*jog+.13*prep-.062*up+.155*pulse(landTime,.145,.10)-.044*rise;
      const invitation=soft(turnEnd-.35,turnEnd+.105,t);
      const tilt=.105*pulse(t,apex+.051,.195)+.078*phase(land+.15,land+.61,t);
      const headPitch=-.106+( .106-gaze)*invitation+nod;
      const headYaw=y+look-.045*sway*w+.035*sin(PI*tf)*Math.sign(delta);
      const chestYaw=y+look*.43-(.082+.045*jog)*sway*w;
      const headRoll=.037*load*w-.092*look+tilt+.018*sin(t*3);
      return {s,y,w,jog,weight,dy,hop,up,crouch,rise,beat,load,sway,wave,pitch,bank,swivel,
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
      const flow=spring('flow',.064*b.w+.204*b.jog+.016*abs(velocity)-.137*vertical,2.61,.67);
      const flap=spring('flap',-.12*vertical+.063*b.crouch+.074*b.jog,3.4,.53);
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

    function sample(t, point, aspect) {
      const gesture=point?.state;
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
      // Tuck the atlas in as she gathers speed, steadying it on the rise.
      const hug=gesture?.hug || 0;
      const tuck=b.jog*(.87+.13*b.beat);
      r.set('Atlas',rot(-.072*b.up-.02*b.crouch-.054*hug-.119*tuck,.025*b.w*b.load+.08*hug,.046*b.up-.063*hug-.074*tuck),
        [-.002*hug,lift+.006*hug+.011*tuck,b.crouch*.005-.003*hug-.004*tuck]);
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
        r.set('Ear'+suffix,rot(h.ear-.057*b.crouch+.54*perk-.104*b.jog,-f*.23*perk,
          f*(perk-twitch-.058*b.up+.09*b.crouch)));
        // Sweep the left lock behind the lifted sleeve. Let both locks
        // hang down as the head bows towards the bottom shelf.
        const sweep=gesture ? (f>0 ? .48*gesture.sweep+1.22*gesture.bend : 0)-gesture.nod : 0;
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
      const swish=(.055*b.w+.042*b.jog)*sin(b.wave-.78);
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
      const pose={...r,feet:limbs,time:t,center:b.pos,yaw:b.y,progress:b.s/L,jog:b.jog,hop:b.hop,eyes,joy,face:travelFace(t,b)};
      if(point)pose.point=point;
      return finishPose(pose,aspect);
    }
    const trot=pace.speeds.findIndex(j=>j>.55);
    return {sample,path,walkEnd,turnEnd,takeoff,apex,land,end,delta,count,turnCount,step,begin,
      marks:[['出発',0],trot<0?['歩行',begin+step]:['小走り',times[trot]],
        ['振り向き',walkEnd],['踏み切り',takeoff-.12],['ジャンプ',apex],['着地',land+.086],['余韻',end]]};
  }
  return {plan,pathFor,phase};
})(typeof module!=='undefined'?require('./rig'):LibraryRig,
   typeof module!=='undefined'?require('./luna-arm'):finishLunaPose);
if(typeof module!=='undefined')module.exports=LibraryMotion;

;
// A presentation shot for the shelf cutaway. The reader and the cabinet
// each have an orthographic camera. Their projections meet at the active
// shelf edge, even for the PC drawers (the actual aisle ends beside them).
const LibraryPoint = ((R,D) => {
  const {sin,cos,max,atan2}=Math;
  const {add,scale,rotate}=R;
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
    const eye=project(D.projection(actor,aspect),add(pos,[0,.479,0]));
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
      sweep:f(.135,.694),
      reach, level
    };
    for (const key in g) {
      const gaze=['look','tilt','nod','nearEar','farEar'].includes(key);
      const late=key==='tail'||key==='hair';
      if (previous) {
        // Let a partly open hand finish turning as the mark changes rows.
        // Matching the faster torso blend can snap the index across the book.
        const blend=key==='smile'?phase(time,0,.133)
          :key==='reach'?phase(time,0,.55)
          :gaze?phase(time,.062,.307):late?phase(time,.09,.52):phase(time,.046,.425);
        g[key]=mix(previous.state[key],g[key],blend);
      }
      if(key!=='level')g[key]*=1-release;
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

  function point(target,plan,camera,aspect,time,options={}) {
    const {directory,previous,release=0,from,spread=1}=options;
    const layout=stage(target,camera,aspect,directory);
    const cam=from?D.tween(from,layout.camera,spread):layout.camera;
    // A one-row correction gets a smaller open-eyed acknowledgement.
    const nearby=!!previous && Math.abs(target.row-previous.row)===1;
    const cue={time,t:previous ? time+.33 : time,previous,release,nearby};
    const state=channels(target.point[1],layout.elevation,cue);
    const goal=layout.goal.slice();
    if(previous){
      const turn=phase(time,.06,.51);
      goal[0]=mix(previous.goal[0],goal[0],turn);
      goal[1]=mix(previous.goal[1],goal[1],turn);
    }
    const beam=phase(time,previous?.47:.79,previous?.77:1.11);
    const spark=pulse(time,previous?.77:1.11,.127);
    const point={state,goal,camera:cam,beam,spark,spread,row:target.row,glow:options.glow??1};
    const pose=plan.sample(options.walkTime??plan.end,point,aspect);
    pose.face=attention(pose,layout,aspect,cue);
    point.face=pose.face;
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

;
// Colours are in display space, like the room's baked vertex colours after
// conversion. The window and floor lamp are anchored in v05 model coordinates.
const LibraryLighting = (() => {
  // Local hour, ambient, sky, horizon, direct light, slope, drift, sun, lamp.
  // Only the sky changes at twilight. The indoor light is already coming on.
  const keys=[
    [4.5, '969ed8','0b1644','364c8b','192969',.46, .00,0,1],
    [5.8, 'c2bddb','665990','f9a58a','ed8161',.40,-.13,.42,.73],
    [7.5, 'fff2e1','72badc','ffe4ae','ffe1a2',.49,-.15,1,.12],
    [12.5,'f2fbff','489ada','c4f3ff','b3ecff',.88, .01,1,.02],
    [15,  'fff5e6','59a2da','ffe6be','ffe0ac',.73, .08,1,.06],
    [17.75,'ffbfaa','91588a','ffb356','ff883e',.46, .2,1,.61],
    [18.6,'c3a9d2','352d69','fa8277','d65c58',.40,.16,.43,.94],
    [19.6,'9faee4','10245c','4a70a4','233878',.43,.03,0,1],
    [22,  '969ed8','0b1644','364c8b','192969',.46, .00,0,1]
  ];
  for(const key of keys)for(let i=1;i<=4;i++){
    key[i]=key[i].match(/../g).map(v=>parseInt(v,16)/255);
  }

  function sample(hour) {
    const i=keys.findIndex(k=>hour<=k[0]);
    const end=keys[Math.max(0,i)],start=keys[Math.max(0,i-1)];
    const t=i<=0?0:(hour-start[0])/(end[0]-start[0]);
    const f=t*t*(3-2*t);
    const mix=(x,y)=>x+f*(y-x);
    const rgb=k=>start[k].map((x,j)=>mix(x,end[k][j]));
    const [ambient,sky,horizon,sun]=[1,2,3,4].map(rgb);
    const [slope,drift,day,lamp]=[5,6,7,8].map(k=>mix(start[k],end[k]));
    const css=values=>'rgb('+values.map(x=>Math.round(x*255)).join(',')+')';
    const rim=css(horizon.map((x,j)=>x*.29+sky[j]*.23+.054));
    const edge=css(sky.map((x,j)=>x*.18+.032));
    return {ambient:[...ambient,lamp],sky:[...sky,day],horizon:[...horizon,drift],sun:[...sun,slope],
      backdrop:'radial-gradient(ellipse at 64% 24%, '+rim+', '+edge+' 93%)'};
  }

  // A stationary view only needs a redraw on a minute boundary. No frames
  // run in a closed or background tab, including after a PWA is suspended.
  function watch(refresh) {
    let timer;
    function arm(){
      clearTimeout(timer);
      if(!document.hidden)timer=setTimeout(update,60000-Date.now()%60000);
    }
    function update(){
      arm();
      if(!document.hidden)refresh();
    }
    arm();
    document.addEventListener('visibilitychange',update);
    window.addEventListener('pageshow',update);
    return ()=>{
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',update);
      window.removeEventListener('pageshow',update);
    };
  }
  return {sample,watch};
})();
if(typeof module!=='undefined')module.exports=LibraryLighting;

;
// Only the overview can be rotated. Leave taps to the existing map buttons
// and vertical gestures to the page, including in the bottom sheet on phones.
const LibraryOrbit=(D=>{
  const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
  function turn(camera,offset,aspect){
    if(!offset)return camera;
    const yaw=camera.yaw+offset;
    // Enclose the upright book and its covers even when seen diagonally.
    const x=Math.abs(Math.sin(yaw)),z=Math.abs(Math.cos(yaw));
    const depth=Math.max(2.18*x+1.55*z,2.65*x+.69*z);
    const height=2*depth*Math.sin(camera.pitch)+2.73*Math.cos(camera.pitch)+.16;
    const margin=D.phase(Math.abs(wrap(offset)),0,.67);
    const span=Math.max(camera.span,height,5.52/aspect);
    return {...camera,yaw,span:camera.span+margin*(span-camera.span)};
  }

  function create(stage,schedule,quiet){
    const reset=document.createElement('button');
    reset.type='button';
    reset.className='room-rotation-reset';
    reset.title='最初の向きに戻す';
    reset.setAttribute('aria-label',reset.title);
    reset.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M4 5v6h6M4.3 10.8A8 8 0 1 1 6 17.4"/><path d="m12 8 2.6 7L12 13.7 9.4 15Z" fill="currentColor" stroke-width=".8"/></svg>';
    reset.hidden=true;
    stage.append(reset);
    const controller=new AbortController();
    const on=(node,name,fn,capture=false)=>node.addEventListener(name,fn,{signal:controller.signal,capture});
    let enabled=false,offset=0,drag,anim=0,blockClick=false;
    function brake(){
      cancelAnimationFrame(anim);
      anim=0;
    }
    function stop(){
      brake();
      drag=null;
      stage.classList.remove('room-rotating');
    }
    function change(a){
      offset=wrap(a);
      reset.hidden=!enabled||Math.abs(offset)<.015;
      schedule();
    }
    function enable(value){
      if(enabled===value)return;
      enabled=value;
      stage.classList.toggle('room-can-rotate',value);
      if(value){
        stage.tabIndex=0;
        stage.setAttribute('aria-description','左右にスワイプ、または左右の矢印キーで回転。Homeキーで最初の向きに戻ります。');
      }else{
        stop();
        stage.removeAttribute('tabindex');
        stage.removeAttribute('aria-description');
      }
      reset.hidden=!enabled||Math.abs(offset)<.015;
    }
    function animate(angle,duration,progress){
      const start=performance.now(),from=offset;
      function tick(now){
        const t=quiet()?1:Math.min(1,Math.max(0,(now-start)/duration));
        change(from+angle*progress(t));
        anim=t<1?requestAnimationFrame(tick):0;
      }
      anim=requestAnimationFrame(tick);
    }
    function restore(){
      stop();
      if(document.activeElement===reset)stage.focus({preventScroll:true});
      if(quiet())change(0);
      else animate(-offset,440,D.ease);
    }
    on(reset,'click',restore);
    on(stage,'keydown',e=>{
      if(!enabled||e.target!==stage||e.altKey||e.ctrlKey||e.metaKey)return;
      if(e.key==='Home')restore();
      else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        stop();
        change(offset+(e.key==='ArrowLeft'?1:-1)*Math.PI/12);
      }else return;
      e.preventDefault();
    });
    on(stage,'pointerdown',e=>{
      blockClick=false;
      if(!enabled)return;
      stop();
      if(!e.isPrimary||e.button!==0||e.target.closest('button:not(.room-map-shelf)'))return;
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,lastX:e.clientX,time:e.timeStamp,
        angle:offset,scale:3.8/Math.max(1,stage.clientWidth),speed:0};
    },true);
    on(window,'pointermove',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.started){
        if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;
        if(Math.abs(dy)>=Math.abs(dx)){stop();return;}
        drag.started=blockClick=true;
        if(!stage.hasPointerCapture(e.pointerId)){
          // Synthetic pointers and pointers released outside the window
          // may no longer be eligible for capture.
          try{stage.setPointerCapture(e.pointerId);}catch{}
        }
        stage.classList.add('room-rotating');
      }
      const dt=e.timeStamp-drag.time;
      if(dt>0){
        drag.speed=.35*drag.speed-.65*(e.clientX-drag.lastX)*drag.scale/dt;
        drag.lastX=e.clientX;
        drag.time=e.timeStamp;
      }
      change(drag.angle-dx*drag.scale);
    });
    on(window,'pointerup',e=>{
      if(!drag||e.pointerId!==drag.id)return;
      const {started,time,speed}=drag;
      stop();
      if(!started||quiet()||e.timeStamp-time>85||Math.abs(speed)<.00035)return;
      animate(Math.max(-.58,Math.min(.58,speed*98)),320,t=>1-(1-t)**3);
    });
    on(window,'pointercancel',e=>{if(e.pointerId===drag?.id)stop();});
    on(stage,'click',e=>{
      if(!blockClick||(!e.detail&&!e.pointerType))return;
      blockClick=false;
      e.preventDefault();
      e.stopImmediatePropagation();
    },true);
    on(window,'blur',stop);
    on(document,'visibilitychange',stop);
    return {enable,stop,camera:(cam,aspect)=>turn(cam,offset,aspect),
      close(){enable(false);controller.abort();reset.remove();}};
  }
  return {create,turn};
})(typeof module!=='undefined'?require('./directions'):LibraryDirections);
if(typeof module!=='undefined')module.exports=LibraryOrbit;

;
// Shared WebGL 1/2 renderer for the baked v05 room and the skinned v13 reader.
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

  // v13 carries 46 joints, but no single draw uses more than 27.
  // Keep the room vertex shader small even when the reader is disabled.
  const localBones=27;
  const vertexSource = [
    webgl2 ? '#version 300 es' : '',
    webgl2 ? 'in vec3 position; in vec4 color; out mediump vec3 linearColor;' :
      'attribute vec3 position; attribute vec4 color; varying mediump vec3 linearColor;',
    webgl2 ? 'in vec4 joints, weights;' : 'attribute vec4 joints, weights;',
    webgl2 ? 'in vec3 morph;' : 'attribute vec3 morph;',
    'uniform float lift;',
    webgl2 ? 'out mediump vec3 world;' : 'varying mediump vec3 world;',
    'uniform mat4 camera; uniform mediump int kind; uniform vec4 placement;',
    'uniform vec4 pose['+(localBones*3)+'];',
    'vec3 joint(float i, vec4 p){',
    '  int k=int(i)*3;',
    '  return vec3(dot(pose[k],p), dot(pose[k+1],p), dot(pose[k+2],p));',
    '}',
    'void main() {',
    '  world = position;',
    '  if(kind==4){',
    '    gl_Position=camera*vec4(-1.137,1.5,-.285,1.);',
    '    gl_Position.xy+=position.xy*placement.xy;',
    '    return;',
    '  }',
    '  linearColor = color.rgb;',
    '  if(kind==1){',
    '    vec4 p=vec4(position/40000.0+morph*(lift*.000001),1.0);',
    '    vec3 v=weights.x*joint(joints.x,p) + weights.y*joint(joints.y,p);',
    '    v+=weights.z*joint(joints.z,p) + weights.w*joint(joints.w,p);',
    '    gl_Position = camera * vec4(v+vec3(0.,.005,0.),1.0);',
    '    return;',
    '  }',
    '  gl_Position = camera * vec4(position, 1.0);',
    '}',
  ].join('\n');
  const fragmentSource = [
    webgl2 ? '#version 300 es' : '',
    'precision mediump float; uniform mediump int kind; uniform vec4 paint;',
    webgl2 ? 'in mediump vec3 linearColor; out vec4 pixel;' : 'varying mediump vec3 linearColor;',
    'uniform vec4 aisle;',
    'uniform vec2 depthFade;',
    webgl2 ? 'in mediump vec3 world;' : 'varying mediump vec3 world;',
    `
    uniform vec4 ambient, sky, horizon, sun;
    uniform float closeUp;

    // The moon and stars are separate geometry directly on the inner pane.
    // Replace the whole pane in daylight, retaining both frame and curtains.
    vec3 windowView(vec3 base){
      float h=clamp((world.y-.815)/1.2,0.,1.);
      vec3 air=mix(horizon.rgb,sky.rgb,smoothstep(.14,1.12,h));
      vec2 d=world.zy-vec2(.16+horizon.w*1.52,1.23+sun.w*.79);
      float r=length(d);
      vec3 solar=air+sun.rgb*(.36/(1.+36.*r*r));
      solar=mix(solar,vec3(1.,.982,.83),1.-smoothstep(.106,.117,r));
      vec3 stars=mix(air,base,smoothstep(.42,.81,base.g));
      return mix(stars,solar,sky.w);
    }

    float pool(vec3 d){return 1./(1.+dot(d,d));}
    vec3 roomLight(vec3 base){
      vec3 p=world;
      if(p.x>2.04 && p.x<2.064 && p.y>.814 && p.y<2.016 && p.z>-.691 && p.z<1.071)
        return windowView(base);

      // Project back to the only window, behind the PC. The higher midday
      // sun shortens the patch of light. Its edges soften across the room.
      float reach=max(0.,2.05-p.x);
      vec2 pane=vec2(p.z-.19-reach*horizon.w,p.y+reach*sun.w-1.415);
      float blur=.025+.039*reach;
      float beam=(1.-smoothstep(.64-blur,.64+blur,abs(pane.x)))*
                 (1.-smoothstep(.56-blur,.56+blur,abs(pane.y)));
      // Soft penumbrae from the monitors, the nearer chair back and
      // the island. Reuse the same ray as the pane, including at sunset.
      if(beam>.001){
        float z=pane.x+.19+.20*horizon.w;
        float h=pane.y+1.415-.20*sun.w;
        float pc=smoothstep(.05,.21,z)*(1.-smoothstep(.95,1.05,z))*
                 (1.-smoothstep(1.33-blur,1.42+blur,h));
        float chairZ=p.z-(.91-p.x)*horizon.w;
        float chairY=p.y+(.91-p.x)*sun.w;
        float chair=(1.-smoothstep(.13,.34,abs(chairZ-.55)))*
                    (1.-smoothstep(.95,1.28,chairY))*smoothstep(.04,.24,.91-p.x);
        float island=(1.-smoothstep(-.29,-.14,p.z+p.x*horizon.w))*
                     (1.-smoothstep(-.62,-.44,p.x));
        beam*=1.-.76*max(island,max(chair,pc*smoothstep(.18,.38,reach)));
      }
      float shade=smoothstep(-.62,-.14,p.z)*(1.-smoothstep(1.12,1.4,p.z));
      float spill=shade*pool(vec3(.71*reach,.77*(p.y-1.24),p.z-.16));
      // Brass floor lamp, and the cooler light from the monitor after dusk.
      vec3 l=p-vec3(-1.137,1.50,-.285);
      float bulb=pool(l*vec3(2.45,1.6,2.45));
      float desk=pool((p-vec3(1.69,1.06,.59))*vec3(2.9,3.4,2.5));
      float floorMask=1.-smoothstep(.02,.10,abs(p.y));
      float poolLight=1.-smoothstep(.11,1.17,length(l.xz));
      float daylight=sky.w;
      vec3 tint=ambient.rgb;
      vec3 sunlight=sun.rgb*(beam*(.18+.58*daylight)+spill*(.13+.28*daylight));
      vec3 lamplight=vec3(1.,.54,.17)*ambient.w*(bulb*1.42+floorMask*poolLight*.91);
      vec3 blue=vec3(.14,.64,1.)*(1.-daylight)*desk*.87;
      // Warm bounce on the dark floor and cool shadows under the furniture.
      vec3 glow=sunlight+lamplight+blue;
      vec3 lit=base*tint;
      lit+=(1.-lit)*glow*(.33*base+vec3(.16+.23*floorMask));
      lit+=vec3(1.,.59,.18)*ambient.w*.24*bulb*bulb;
      if(floorMask>.0){
        float book=length(max(abs(p.xz-vec2(-.15,-.835))-vec2(.30,.625),0.));
        float wall=min(p.z+1.43,2.05-p.x);
        float contact=min(length(l.xz)-.13,min(wall,min(book,p.z+1.09+max(0.,p.x+1.15))));
        lit*=1.-.30*floorMask*(1.-smoothstep(.0,.16,contact));
        lit=mix(lit,base*tint,.72*smoothstep(.5,.85,base.r));
      }
      // Preserve spine contrast and paper colour as we approach a row.
      return mix(lit,base*(.77+.23*tint)+.035*glow,closeUp);
    }
    `,
    'void main() {',
    '  vec3 linear = clamp(linearColor, 0.0, 1.0);',
    '  vec3 curved = 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055;',
    '  vec3 srgb = mix(12.92 * linear, curved, step(vec3(0.0031308), linear));',
    '  if(kind>0)srgb=linearColor;',
    '  if(kind==0)srgb=roomLight(srgb);',
    '  vec4 value = kind==3 ? paint : vec4(srgb*paint.rgb, paint.a);',
    '  if(kind==4){',
    '    float glow=max(0.,1.-length(world.xy));',
    '    value=vec4(paint.rgb,paint.a*glow*glow*glow);',
    '  }',
    // Fade the part of a lamp, chair or shelf that crosses in front of
    // the guide. Keep objects behind her and the rest of the room intact.
    '  if(kind==0 && depthFade.y>0.) {',
    '    vec2 d=abs(gl_FragCoord.xy-aisle.xy)*aisle.w;',
    '    d.y=max(0.,d.y-aisle.z);',
    '    float front=smoothstep(-.006,.013,depthFade.x-gl_FragCoord.z);',
    '    value.a*=1.-depthFade.y*front*(1.-smoothstep(.196,.418,length(d)));',
    '  }',
    webgl2 ? '  pixel = value;' : '  gl_FragColor = value;',
    '}',
  ].join('\n');

  // Submit both stages before any status query. Checking every compile
  // synchronously would block the first step while the face shader links.
  function link(vertexSource,fragmentSource) {
    const program=gl.createProgram();
    for(const [type,source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]]){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    return program;
  }
  function checkProgram(program) {
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  }
  const program=link(vertexSource,fragmentSource);
  checkProgram(program);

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
  const jointAttr = gl.getAttribLocation(program, 'joints');
  const weightAttr = gl.getAttribLocation(program, 'weights');
  const morph = gl.getAttribLocation(program, 'morph');
  const lift = gl.getUniformLocation(program, 'lift');
  const palette = gl.getUniformLocation(program,'pose[0]');
  const aisle = gl.getUniformLocation(program,'aisle');
  const depthFade = gl.getUniformLocation(program,'depthFade');
  const closeUp = gl.getUniformLocation(program,'closeUp');
  const lights = ['ambient','sky','horizon','sun'].map(key=>[key,gl.getUniformLocation(program,key)]);
  let clockMinute,lighting;
  function illuminate(cut) {
    const now=new Date();
    const minute=now.getHours()*60+now.getMinutes();
    if(clockMinute!==minute){
      lighting=LibraryLighting.sample(minute/60);
      for(const [name,location] of lights)gl.uniform4fv(location,lighting[name]);
      canvas.style.background=lighting.backdrop;
      clockMinute=minute;
    }
    gl.uniform1f(closeUp,cut);
  }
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

  // The v13 skin material is expensive compared with the room shader.
  // Compile it only for an enabled guide and run it only on the face.
  let disposed=false;
  async function faceMaterial(data) {
    const parallel=gl.getExtension('KHR_parallel_shader_compile');
    async function prepare(vertex,fragment,images,live) {
      const surface=link(vertex,fragment);
      try {
        const decoded=await Promise.all(images.map(async src=>{
          const img=new Image();
          img.src=src;
          await img.decode();
          return img;
        }));
        // Keep the overview responsive while the GPU compiles. On drivers
        // without parallel compilation, the route timer still waits for us.
        const deadline=performance.now()+2000;
        while(live && parallel && !disposed && !gl.isContextLost() &&
            !gl.getProgramParameter(surface,parallel.COMPLETION_STATUS_KHR)){
          // A driver that never reports completion must not strand the map.
          if(performance.now()>=deadline)throw Error('Use the simpler face material');
          await new Promise(requestAnimationFrame);
        }
        if(disposed || gl.isContextLost())throw Error('Room closed');
        checkProgram(surface);
        return {program:surface,images:decoded,live};
      } catch(error){
        gl.deleteProgram(surface);
        throw error;
      }
    }
    const version=webgl2 ? '#version 300 es\n' : '';
    const attr=webgl2 ? 'in' : 'attribute';
    const vertex=live=>version+`
      precision highp float;
      ${attr} vec3 position, normal, delta;
      ${attr} vec2 uv;
      uniform mat4 camera;
      uniform vec4 head[3];
      uniform float cheek;
      ${webgl2?'out':'varying'} ${live?'highp':'mediump'} vec2 faceUV;
      ${webgl2?'out':'varying'} highp vec3 N, Veye;
      ${webgl2?'out':'varying'} highp float cameraX;
      // The GLB gives most texels to the eyes. Restore the material's UV
      // coordinates at the vertices, before interpolation across the face.
      float unfold(float x,float p,float b) {
        if(x<b)return x*p/b;
        if(x>1.-b)return 1.-(1.-x)*p/b;
        return p+(x-b)*(1.-2.*p)/(1.-2.*b);
      }
      void main(){
        vec4 p=vec4(position/40000.+delta*(cheek*.000001),1.);
        vec3 v=vec3(dot(head[0],p),dot(head[1],p),dot(head[2],p));
        gl_Position=camera*vec4(v+vec3(0.,.005,0.),1.);
        N=vec3(dot(head[0].xyz,normal),dot(head[1].xyz,normal),dot(head[2].xyz,normal));
        Veye=-normalize(vec3(camera[0].z,camera[1].z,camera[2].z));
        cameraX=dot(Veye,vec3(head[0].x,head[1].x,head[2].x));
        faceUV=${live?'vec2(unfold(uv.x,.091,.034),1.-unfold(uv.y,.24,.064))':'uv'};
      }`;
    const result=webgl2?'pixel':'gl_FragColor';
    const sample=webgl2?'texture':'texture2D';
    const output=webgl2?'out vec4 pixel;':'';
    if (webgl2 || (gl.getExtension('OES_standard_derivatives') &&
        gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_FLOAT)?.precision)) {
      const fragment=version+(webgl2?'':'#extension GL_OES_standard_derivatives : enable\n')+`
        precision highp float;
        ${webgl2?'in':'varying'} highp vec2 faceUV;
        ${webgl2?'in':'varying'} highp vec3 N, Veye;
        ${webgl2?'in':'varying'} highp float cameraX;
        uniform sampler2D shadeMap;
        uniform vec4 eyes, feeling;
        uniform float alpha;
        float edgeDot;
        ${output}
        ${data.pigment.replace('texture(shadeMap',sample+'(shadeMap')}
        void main(){
          vec3 n=normalize(N);
          float light=dot(n,vec3(-.43,.725,.53));
          edgeDot=abs(dot(n,Veye));
          // The original material's jaw channel stays closed, even at the apex.
          vec3 tone=pigment3(eyes.x,eyes.y,eyes.z,eyes.w,feeling.x,feeling.y,0.,feeling.z,feeling.w);
          tone*=vec3(.977,.984,1.);
          tone*=mix(vec3(1.),vec3(.961,.953,.949),smoothstep(.556,.707,faceUV.y));
          tone*=mix(vec3(.994,.936,.944),vec3(1.),smoothstep(-.41,.16,light));
          ${result}=vec4(1.055*pow(max(tone,vec3(0.)),vec3(1./2.4))-.055,alpha);
        }`;
      try {
        return await prepare(vertex(true),fragment,[data.shade],true);
      } catch(error) {
        if(disposed || gl.isContextLost())throw error;
        // Some mobile drivers exceed the instruction limit for the full material.
      }
    }
    const simpleFragment=version+`
      precision mediump float;
      ${webgl2?'in':'varying'} mediump vec2 faceUV;
      uniform sampler2D shadeMap;
      uniform float alpha;
      ${output}
      void main(){${result}=vec4(${sample}(shadeMap,faceUV).rgb,alpha);}`;
    return prepare(vertex(false),simpleFragment,data.cels,false);
  }

  async function loadReader() {
    const data=source.mini();
    if(data.version!==13)throw Error('Expected Luna v13');
    const material=await faceMaterial(data);
    function upload(data,target=gl.ARRAY_BUFFER) {
      const buffer=gl.createBuffer();
      gl.bindBuffer(target,buffer);
      gl.bufferData(target,data,gl.STATIC_DRAW);
      return buffer;
    }
    function attribute(index,buffer,size,type,normalized=false) {
      if(index<0)return;
      gl.enableVertexAttribArray(index);
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.vertexAttribPointer(index,size,type,normalized,0,0);
    }
    const maps=material.images.map(img=>{
      const tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,material.live);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      return tex;
    });
    const head=data.blocks.find(b=>b.name==='Gaze');
    const surface=material.program;
    const part=name=>[gl.getAttribLocation(surface,name),upload(decodeBase64(head[name]))];
    const face=[
      [gl.getAttribLocation(surface,'position'),upload(decodeBase64(head.xyz)),3,gl.SHORT,false],
      [...part('uv'),2,gl.UNSIGNED_SHORT,true],
      [...part('normal'),3,gl.BYTE,true],
      [...part('delta'),3,gl.SHORT,false]
    ];
    const tris=decodeBase64(head.ids);
    const faceCount=tris.byteLength/2;
    const faceIndex=upload(tris,gl.ELEMENT_ARRAY_BUFFER);
    const uniform=name=>gl.getUniformLocation(surface,name);
    const lens=uniform('camera'),neck=uniform('head[0]'),opacity=uniform('alpha');
    const cheek=uniform('cheek'),eyes=uniform('eyes'),feeling=uniform('feeling');
    const gaze=LibraryRig.index.Gaze*12;
    function drawFace(pose,projection,alpha) {
      gl.disableVertexAttribArray(position);
      gl.disableVertexAttribArray(color);
      gl.useProgram(surface);
      const f=pose.face,clamp=LibraryRig.clamp;
      const smile=clamp(.055+.945*f.warmth);
      const lift=clamp(.06+.63*smile+.31*pose.joy);
      gl.uniformMatrix4fv(lens,false,projection);
      gl.uniform4fv(neck,pose.palette.subarray(gaze,gaze+12));
      gl.uniform1f(opacity,alpha);
      gl.uniform1f(cheek,lift);
      if(material.live){
        const soft=clamp(.04+.56*smile+.4*pose.joy);
        gl.uniform4f(eyes,pose.eyes,soft,clamp(.82*f.x-.065,-.84,.84),.68*f.y-.018);
        gl.uniform4f(feeling,clamp(.065+.79*f.brow),smile,lift,
          .19+.33*f.brow+.11*Math.sin(3*pose.time)-.81*pose.joy);
      }
      const cel=pose.joy>.5 ? 1 : pose.eyes>.5 ? 2 : 0;
      gl.bindTexture(gl.TEXTURE_2D,maps[material.live ? 0 : cel]);
      for(const args of face)attribute(...args);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,faceIndex);
      gl.drawElements(gl.TRIANGLES,faceCount,gl.UNSIGNED_SHORT,0);
      for(const [i] of face)if(i>=0)gl.disableVertexAttribArray(i);
      gl.useProgram(program);
      gl.enableVertexAttribArray(position);
      gl.enableVertexAttribArray(color);
    }
    const pieces=data.blocks.filter(b=>b!==head).map(block=>{
      const raw=decodeBase64(block.ids);
      const indices=new Uint16Array(raw.buffer,raw.byteOffset,raw.byteLength/2);
      const joints=decodeBase64(block.joints);
      const slots=[],lookup=new Int16Array(256).fill(-1);
      for(let i=0;i<joints.length;i++){
        const id=joints[i];
        if(id>=LibraryRig.bones.length)throw Error('Bad joint in '+block.name);
        if(lookup[id]===-1){
          lookup[id]=slots.length;
          slots.push(id*12);
        }
        joints[i]=lookup[id];
      }
      if(slots.length>localBones)throw Error('Skin palette too large for '+block.name);
      return {
        position:upload(decodeBase64(block.xyz)),color:upload(decodeBase64(block.col)),
        joints:upload(joints),weights:upload(decodeBase64(block.weights)),
        delta:block.delta&&upload(decodeBase64(block.delta)),
        indices:upload(indices,gl.ELEMENT_ARRAY_BUFFER),size:indices.length,
        slots,skin:new Float32Array(slots.length*12)
      };
    });
    function draw(pose,projection,alpha) {
      gl.uniform4f(paint,1,1,1,alpha);
      gl.uniform1i(mode,1);
      const flutter=.058*Math.sin(4*pose.time)+.088*(pose.jog||0)*Math.sin(15*pose.time);
      gl.uniform1f(lift,LibraryRig.clamp(.23+flutter+.35*pose.face.warmth+2.9*pose.hop));
      for(const piece of pieces){
        const {skin,slots}=piece;
        for(let i=0;i<slots.length;i++){
          const first=slots[i];
          for(let k=0;k<12;k++)skin[12*i+k]=pose.palette[first+k];
        }
        gl.uniform4fv(palette,skin);
        attribute(jointAttr,piece.joints,4,gl.UNSIGNED_BYTE);
        attribute(weightAttr,piece.weights,4,gl.UNSIGNED_BYTE,true);
        attribute(position,piece.position,3,gl.SHORT);
        attribute(color,piece.color,3,gl.UNSIGNED_BYTE,true);
        if(piece.delta)attribute(morph,piece.delta,3,gl.SHORT);
        else{
          gl.disableVertexAttribArray(morph);
          gl.vertexAttrib3f(morph,0,0,0);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,piece.indices);
        gl.drawElements(gl.TRIANGLES,piece.size,gl.UNSIGNED_SHORT,0);
      }
      gl.uniform1i(mode,0);
      gl.disableVertexAttribArray(jointAttr);
      gl.disableVertexAttribArray(weightAttr);
      gl.disableVertexAttribArray(morph);
      drawFace(pose,projection,alpha);
    }
    return draw;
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
  function opacity(alpha, fn, partial=false) {
    if (alpha <= .001) return;
    if (alpha < .999 || partial) {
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

  let prepared, reader, loading=false;
  function prepareReader(){
    if(reader!==undefined)return true;
    if(!loading && !disposed){
      loading=true;
      // A missing optional character must never stop shelf navigation.
      loadReader().catch(()=>null).then(draw=>{
        reader=draw;
        if(!disposed)redraw();
      });
    }
    return false;
  }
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
  // The cutaway has its own floor plane. Ground the feet with a small
  // compass like the one on the cover of the book she carries.
  function compass(x,z,alpha) {
    if(alpha<.001)return;
    const base=[],rim=[],marks=[];
    disc(base,x,z,.204,.002,64);
    const at=(i,r,h=.004)=>[x+r*Math.cos(i*Math.PI/32),h,z+r*Math.sin(i*Math.PI/32)];
    for(let i=0;i<64;i++) {
      const a=at(i,.204),b=at(i+1,.204),c=at(i,.204,-.001),d=at(i+1,.204,-.001);
      rim.push(...a,...b,...c,...b,...c,...d);
      const size=i%8===0?.04:i%4===0?.016:.006;
      marks.push(...at(i-.42,.195),...at(i+.42,.195),...at(i,.195-size));
      marks.push(...at(i,.168),...at(i+1,.168),...at(i,.164),
        ...at(i+1,.168),...at(i,.164),...at(i+1,.164));
    }
    ink(base,[.11,.113,.188],.93*alpha);
    ink(rim,[.94,.725,.394],.88*alpha);
    ink(marks,[1,.837,.526],.88*alpha);
  }
  const screen=new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  function trail({origin,goal,beam,spark},alpha,aspect) {
    if(beam<.001)return;
    const [x,y]=origin;
    const dx=goal[0]-x,dy=goal[1]-y;
    const length=Math.hypot(dx*aspect,dy);
    const unit=Math.min(1,aspect);
    if(length<.019*unit)return;
    const gap=Math.min(.37,.032*unit/length);
    const end=gap+beam*(1-gap);
    const star=[],light=[],dots=[];
    function gem(out,k,size,n,spike=1) {
      const u=x+dx*k,v=y+dy*k;
      const point=i=>{
        const a=i*2*Math.PI/n,r=size*unit*(i%2?spike:1);
        return [u+r*Math.cos(a)/aspect,v+r*Math.sin(a),0];
      };
      for(let i=0;i<n;i++)out.push(u,v,0,...point(i),...point(i+1));
    }
    const count=Math.min(27,Math.floor(length/(.036*unit)));
    for(let i=0;i<count;i++) {
      const f=gap+i*(1-gap)/count;
      if(f+.02<end)gem(dots,f,.0048+.0019*f,8);
    }
    gem(light,end,.044+spark*.035,18);
    gem(star,end,.028+spark*.023,8,.37);
    gl.uniformMatrix4fv(matrix,false,screen);
    gl.uniform1i(mode,3);
    gl.disableVertexAttribArray(color);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    ink(dots,[1,.832,.41],alpha*Math.min(1,beam*3)*.94);
    ink(light,[1,.658,.08],alpha*beam*(.25+.18*spark));
    ink(star,[1,.956,.70],alpha*Math.min(1,beam*4));
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.enableVertexAttribArray(color);
  }
  function draw(target, camera, progress, light, presence, pose, actor) {
    if(gl.isContextLost()) throw new Error('WebGL context lost');
    if (target && prepared?.target!==target) prepared=prepare(target);
    const {clientWidth:w,clientHeight:h}=canvas;
    if(!w||!h)return;
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const projection=D.projection(camera,w/h);
    gl.uniformMatrix4fv(matrix,false,projection);
    gl.uniform1i(mode,0);
    const cut=camera.cut;
    illuminate(cut);
    const side = Math.sin(camera.yaw);
    const fade=[], east=[], north=[];
    const surroundings=1-light*D.mix(.28,.59,cut);
    for(const item of items){
      if(item.part==='cabinet'||item.part==='tool_board') continue;
      if(item.part==='wall_east'){east.push(item);continue;}
      if(item.part==='wall_north'){north.push(item);continue;}
      if(!target || item.part==='desk'||item.part==='decor'||item.shelf &&
         item.shelf!==target.key && item.shelf!==D.neighbors[target.key]){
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
    const backAlpha=D.phase(Math.cos(camera.yaw),-.08,.26);
    opacity(backAlpha,()=>{
      gl.uniform4f(paint,surroundings,surroundings,surroundings,backAlpha);
      for(const item of north) mesh(item);
    });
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
    const visibility=target ? actor??(1-D.phase(cut,.4,1)) : 0;
    const point=pose?.point;
    const pathAlpha=visibility*(1-(point?.spread || 0));
    const guideVisible=presence && prepareReader() && !!reader;
    if(pathAlpha>.001){
      const dots=prepared.route;
      ink(dots,[.99,.80,.40],pathAlpha*.34);
      ink(dots.slice(0,Math.round(progress*(dots.length/36))*36),[1,.88,.52],pathAlpha);
      const center=[];
      if(guideVisible && pose) {
        if (!point) shadow(pose,x,z,pathAlpha);
      }
      else disc(center,x,z,.051,.01,24);
      ink(center,[1,.87,.47],pathAlpha);
    }
    // Draw the marker after the cutaway so even the deep PC drawers stay legible.
    if(target && light>.001){
      ink(prepared.glow,[1,.57,.085],light*.19);
      ink(prepared.halo,[1,.66,.13],light*.44);
      ink(prepared.border,[1,.91,.52],light);
      ink(prepared.arrow,[1,.82,.32],light*(1-(guideVisible && point ? visibility:0)));
    }
    const actorProjection=guideVisible && point ? D.projection(point.camera,w/h) : projection;
    if (guideVisible && point && visibility>.001) {
      // In the cutaway the reader is in front of the shelving, including
      // the two aisle ends where a side wall would obscure the sleeve.
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.depthMask(false);
      gl.uniformMatrix4fv(matrix,false,actorProjection);
      compass(x,z,visibility*point.spread);
      shadow(pose,x,z,visibility);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enableVertexAttribArray(color);
    if(guideVisible && pose && visibility>.001){
      opacity(visibility,()=>reader(pose,actorProjection,visibility));
      if (point) {
        trail(point,visibility*point.glow,w/h);
        gl.uniformMatrix4fv(matrix,false,projection);
      }
    }
    gl.uniform1i(mode,0);
    // A partially transparent desk must not write an opaque silhouette
    // into the depth buffer before the guide behind it is drawn.
    const moving=!!(guideVisible && pose && !point && visibility>.001 && cut<.999);
    if (moving) {
      const at=i=>.5*(1+x*projection[i]+.365*projection[i+4]+z*projection[i+8]+projection[i+12]);
      const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
      gl.uniform4f(aisle,at(0)*width,at(1)*height,.194*Math.cos(camera.pitch),camera.span/height);
      gl.uniform2f(depthFade,at(2),.948*visibility);
    }
    opacity(1-cut,()=>{
      gl.uniform4f(paint,1,1,1,1-cut);
      for(const item of fade) mesh(item);
    },moving);
    if(moving)gl.uniform2f(depthFade,0,0);
    // Small depth-tested, camera-facing halo around the brass floor lamp.
    const halo=lighting.ambient[3]*(1-cut);
    if(halo>.01){
      gl.uniform1i(mode,4);
      gl.uniform4f(placement,1.13*h/w/camera.span,1.13/camera.span,0,0);
      gl.disableVertexAttribArray(color);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
      ink([-1,-1,0,1,-1,0,1,1,0,-1,-1,0,1,1,0,-1,1,0],[1,.56,.14],.84*halo);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.enableVertexAttribArray(color);
      gl.uniform1i(mode,0);
    }
  }
  function portrait(camera,pose){
    if (gl.isContextLost())throw new Error('WebGL context lost');
    if(!prepareReader())return false;
    if(!reader)throw Error('Guide unavailable');
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const projection=D.projection(camera,canvas.clientWidth/canvas.clientHeight);
    gl.uniformMatrix4fv(matrix,false,projection);
    gl.disableVertexAttribArray(color);
    gl.uniform1i(mode,3);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    shadow(pose,pose.center[0],pose.center[2],1);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.enableVertexAttribArray(color);
    reader(pose,projection,1);
    return true;
  }
  return {draw,portrait,prepareReader,dispose(){
    disposed=true;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }};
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
    let orbit,stopClock;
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
      orbit.close();
      stopClock?.();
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
      orbit.enable(false);
      stopClock?.();
      stopClock=null;
      cancelAnimationFrame(frame);
      frame=0; flight=null; enabled=false;
      delete world.dataset.pointing;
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
      orbit.enable(false);
      const intro=id==='again';
      const prev=current;
      mode=intro ? last : id;
      if(quiet()||direct)flight=null;
      else if (intro) {
        const walk=presence()?itinerary():null;
        const duration=walk?(walk.land+(target.level ? LibraryPoint.afterLanding : 2.04))*1000:2450+target.distance*235;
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
        if(!flight.walk || shared.renderer.prepareReader())flight.start ??= now;
        const elapsed=Math.max(0,now-(flight.start??now));
        const t=D.clamp((elapsed-flight.lead)/flight.duration);
        if(t>=1)flight=null;
        else if(flight.intro && elapsed>=flight.lead){
          const time=(elapsed-flight.lead)/1000;
          current=flight.walk?LibraryPoint.perform(target,flight.walk,time,aspect):D.flight(target,t,aspect);
          const atShelf=flight.walk && time>=flight.walk.turnEnd-.06;
          if(atShelf && !flight.announced){
            flight.announced=true;
            signal.textContent='到着';
            if(caption)caption.textContent=landmark[target.key];
          }
        }
        else {
          const ratio=D.ease(flight.intro ? elapsed/flight.lead : t);
          const base=D.view(target,flight.intro?'origin':mode,aspect);
          const dest=!flight.intro && mode==='room' ? orbit.camera(base,aspect) : base;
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
        const base=D.view(target,mode,aspect);
        const camera=mode==='room' ? orbit.camera(base,aspect) : base;
        current={camera,progress:1,light:1,pose:mode==='room'?rest():null};
        if(world.dataset.mode!==mode)panels();
      }
      orbit.enable(!flight && mode==='room');
      const pointing = flight?.intro && current.pose?.point?.beam > .12 && current.actor>.94;
      if(pointing && !world.dataset.pointing) {
        world.dataset.pointing=target.level.key;
        signal.textContent='棚全体で上から ' + target.row + ' 段目';
        if(caption)caption.textContent=target.unit+'の'+target.title+'です。';
      } else if (!pointing && world.dataset.pointing) delete world.dataset.pointing;
      try {
        shared.renderer.draw(target,current.camera,current.progress,current.light,presence(),current.pose,current.actor);
      } catch(error) {
        toFlat(true);
        return;
      }
      if(flight)schedule();
    }
    function toWorld() {
      stopClock=LibraryLighting.watch(schedule);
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
    orbit=LibraryOrbit.create(stage,schedule,quiet);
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
  const rows = target.shelf.levels.map((level,i) => ({
    key:level.key, books:[], scene:{...target, level, row:i+1, point:level.glb_position}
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
        showPopup(row.books[index],index,row.books,null,{liftSource:button});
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
  let group, pointing;
  let raf = 0, active = false, dead = false;
  const renderer = LibraryRoomRenderer.create(canvas,asset,schedule);
  const orbit = LibraryOrbit.create(frame,schedule,quiet);
  let stopClock;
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
    if (pointing) pointing.start = pointing.entered = -Infinity;
    if (active && target && Boolean(plan) !== presence()) {
      plan = presence() ? LibraryMotion.plan(target.path, target.yaw, .225) : null;
    }
    schedule();
  }
  function clearPoint() {
    pointing = null;
    delete frame.dataset.pointing;
  }
  function setView(close, seconds) {
    orbit.enable(false);
    clearPoint();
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
    target = from ? D.redirect(nextTarget, from.center, targets.values(),
      {key:last.target?.key,yaw:last.camera.yaw}) : nextTarget;
    plan = target && presence() ? LibraryMotion.plan(target.path, target.yaw, .225, from?.yaw) : null;
    start = (quiet() || !target || (from && target===nextTarget)) ? undefined : null;
    setView(Boolean(target),.78);
    return true;
  }
  const entrance=frame.querySelector('.room-map-entrance');
  const cabinet=frame.querySelector('.room-map-doujin');
  function layout(cam,w,h) {
    const labels=D.mapPins([...targets.values()],cam,w,h,viewpoint.offsetWidth);
    const place=(el,{u,v,opacity})=>{
      el.style.setProperty('--pin-u',u+'px');
      el.style.setProperty('--pin-v',v+'px');
      if(opacity!==undefined)el.style.setProperty('--landmark',opacity);
    };
    place(entrance,labels.entrance);
    place(cabinet,labels.cabinet);
    pins.forEach((el,i)=>place(el,labels.points[i]));
  }
  function draw(now) {
    raf = 0;
    if (!active || dead || !host.isConnected) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const aspect = w/h;
    const overview = orbit.camera(D.mapOverview(aspect),aspect);
    // Let the overview appear while Luna's material links. Never advance a
    // newly selected route before the first visible step, even on a cold GPU.
    if (start === null && (!plan || renderer.prepareReader())) start = now;
    const duration = plan ? plan.land + 1.34 : 1.95;
    const time = start === undefined || quiet() ? duration : start === null ? 0 : Math.min(duration, (now-start)/1000);
    const shot = !target ? {progress:0} : plan ? D.performance(target,plan,time,aspect,overview)
      : D.flight(target,time/duration,aspect,overview);
    let scene = target, pose = shot.pose, progress = shot.progress;
    let camera = follow ? shot.camera : overview;
    let light = follow ? shot.light : target ? .84 : 0;
    let actor = follow ? shot.actor ?? (1-D.phase(camera.cut,.4,1)) : 1;
    // Reversing a move or choosing another shelf always starts at the frame
    // actually on screen, including halfway through a previous transition.
    if (blend) {
      if (start !== null) blend.start ??= now;
      const t = quiet() ? 1 : start === null ? 0 : D.phase(now,blend.start,blend.start+blend.seconds*1000);
      const from = blend.from;
      const next = camera;
      camera = D.tween(from.camera,next,t);
      if (from.target && from.target!==target && from.camera.cut>0 && !target?.adjacent) {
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
    orbit.enable(wide);
    frame.classList.toggle('room-camera-near',!wide);
    if (wide) layout(camera,w,h);
    try {
      const settled = follow && target && !blend && time >= duration;
      const focus = settled ? levels.layout(target,group,camera,w,h) : scene;
      if (settled && plan && presence() && focus?.level) {
        if (pointing?.focus !== focus) {
          // Retarget the hand without restarting or skipping the entrance fade.
          pointing = {focus,start:now,entered:pointing?.entered ?? now,previous:pointing?.pose?.point};
          frame.dataset.pointing = focus.level.key;
        }
        const previous = pointing.previous;
        // Let her eyes become visible through the entrance fade before
        // the first glance. Row changes and reduced motion never wait.
        const elapsed = Math.max(0, now-pointing.start-(previous ? 0 : 146));
        const t = quiet() ? LibraryPoint.duration : Math.min(LibraryPoint.duration,elapsed/1000);
        const cue = LibraryPoint.point(focus,plan,camera,aspect,t,{directory:true,previous});
        pointing.pose = cue;
        const opacity = quiet() ? 1 : D.phase(now-pointing.entered,0,240);
        renderer.draw(focus,camera,progress,light,true,cue,opacity);
        if (t<LibraryPoint.duration) schedule();
      } else {
        if (pointing) clearPoint();
        renderer.draw(focus,camera,progress,light,presence(),pose,actor);
      }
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
      stopClock=LibraryLighting.watch(schedule);
      clearRoomMapGuide_(host);
      id = last = null;
      select(selected());
      if (!target && !quiet()) {
        const overview = D.mapOverview(frame.clientWidth/frame.clientHeight || 1);
        blend = {intro:true, seconds:.8, from:{light:0, actor:1,
          camera:{...overview, yaw:overview.yaw-.11, pitch:.94, span:overview.span*1.13}}};
      }
    } else {
      orbit.enable(false);
      stopClock?.();
      stopClock=null;
      clearPoint();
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
    orbit.close();
    stopClock?.();
    clearPoint();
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
