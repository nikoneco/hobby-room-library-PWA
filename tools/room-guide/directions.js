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
