// One-time, local import. Pages and CI need only the resulting fingerprinted bin.
// node tools/room-guide/pack-librarian.js Luna-Motion.glb Viewer portrait.webp output-dir
// Viewer contains the v13-compatible v15 shader and shadow projection. Do not distribute the project or its comparison scenes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');
const R = require('./rig');

const [input, viewer, badge, destination] = process.argv.slice(2);
assert(destination, 'Expected GLB, Viewer directory, WebP portrait and output directory');
const bytes = fs.readFileSync(input);
const hash = b => createHash('sha256').update(b).digest('hex');
const encode = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
// One native skin. Check the specific asset, shader, projection and badge together.
assert.equal(hash(bytes), '610e229858c77f473e42e36148aefac460e7cbcd65106c8a36ca007ed1c16a12');
const length = bytes.readUInt32LE(12);
const g = JSON.parse(bytes.toString('utf8', 20, 20 + length));
assert.equal(g.asset.generator, 'Moonlight | Luna v15');
function view(index) {
  const b = g.bufferViews[index];
  const start = 28 + length + (b.byteOffset || 0);
  assert(!b.byteStride && !b.buffer);
  return bytes.subarray(start, start + b.byteLength);
}
function read(index, type, component) {
  const a = g.accessors[index];
  assert.equal(a.type, type);
  assert.equal(a.componentType, component);
  assert(!a.sparse && !a.byteOffset);
  const Type = {5121:Uint8Array, 5123:Uint16Array, 5126:Float32Array}[component];
  const b = view(a.bufferView);
  return new Type(b.buffer, b.byteOffset, a.count * {SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[type]);
}

const skin = g.skins[0];
const joints = skin.joints.map(j => R.index[g.nodes[j].name]);
assert.deepEqual([...joints].sort((a,b)=>a-b), R.bones.map((_,i)=>i));
const inverse = read(skin.inverseBindMatrices, 'MAT4', 5126);
// glTF face cels are attached directly to the head. Undo the rigid inverse bind
// matrix to give their shared surface the same rest space as the skinned body.
function bind(joint, values, vector=false) {
  const m = inverse.subarray(16*joint,16*joint+16);
  return Float32Array.from(values, (_,i) => {
    const k = i-i%3, r = 4*(i%3);
    const axis = d => values[k+d] - (vector ? 0 : m[12+d]);
    return m[r]*axis(0) + m[r+1]*axis(1) + m[r+2]*axis(2);
  });
}
for (const [joint,id] of joints.entries()) {
  const origin = bind(joint,[0,0,0]);
  assert(R.len(R.sub(origin,R.bones[id].at)) < 1e-6, 'Incorrect pivot for '+R.bones[id].name);
}
function normals(p, ids) {
  const result = new Float32Array(p.length);
  const point = i => p.subarray(3*i,3*i+3);
  for (let i=0; i<ids.length; i+=3) {
    const tri = ids.subarray(i,i+3);
    const [a,b,c] = Array.from(tri,point);
    const n = R.cross(R.sub(b,a),R.sub(c,a));
    for (const j of tri) for (let k=0; k<3; k++) result[j*3+k]+=n[k];
  }
  for (let i=0; i<result.length; i+=3) {
    // Collapsed triangles at the two poles have no area. Never send
    // normalize(vec3(0)) to a GPU even on these subpixel triangles.
    const n = result.subarray(i,i+3);
    result.set(R.len(n) ? R.unit(n) : [0,p[i+1]<.5 ? -1 : 1,0],i);
  }
  return Int8Array.from(result,x=>Math.round(x*127));
}
function compressed(array, scale) {
  return encode(Int16Array.from(array, value => {
    const x = Math.round(value*scale);
    assert(x>=-32768 && x<=32767);
    return x;
  }));
}
function srgb(value) {
  const x = value/65535;
  return Math.round(255*(x<=.0031308 ? 12.92*x : 1.055*x**(1/2.4)-.055));
}
const primitive = name => g.meshes.find(m=>m.name===name).primitives[0];
function pack(name) {
  const face = name==='Gaze';
  const p = primitive(face ? 'Gaze | 381' : name);
  const a = p.attributes;
  const head = joints.indexOf(R.index.Gaze);
  const position = read(a.POSITION,'VEC3',5126);
  const xyz = face ? bind(head,position) : position;
  const ids = read(p.indices,'SCALAR',5123);
  const block = {name, xyz:compressed(xyz,40000), ids:encode(ids)};
  if (p.targets) {
    const delta = read(p.targets[0].POSITION,'VEC3',5126);
    block.delta = compressed(face ? bind(head,delta,true) : delta,1e6);
  }
  if (face) {
    block.normal = encode(normals(xyz,ids));
    block.uv = encode(read(a.TEXCOORD_0,'VEC2',5123));
  } else {
    const color = read(a.COLOR_0,'VEC4',5123);
    block.col = encode(Uint8Array.from({length:xyz.length},(_,i)=>srgb(color[i+Math.floor(i/3)])));
    block.joints = encode(Uint8Array.from(read(a.JOINTS_0,'VEC4',5121),id=>joints[id]));
    block.weights = encode(read(a.WEIGHTS_0,'VEC4',5121));
  }
  return block;
}
assert.equal(joints.length,46);
assert.equal(g.nodes.find(n=>n.name==='IndexTip.L').translation[2],-.0142);
const blocks = ['Attire','Indigo','Embroidery','Locks','Fringe','Gaze'].map(pack);
const shader = fs.readFileSync(path.join(viewer,'v13.glsl'));
assert.equal(hash(shader),'b4b04d12801232da1a2ef90b83990099078bc97e7291dadd5df9b83d6fd28d11');
const pigment = shader.toString('utf8').split('vec3 pigment4(')[0].trim();
const shade = fs.readFileSync(path.join(viewer,'shade.png'));
assert.equal(hash(shade),'3e8d8852239e2dc4a9ada5854b8fa7e8d88b7a96803e047803167ec084924bad');
const webp = fs.readFileSync(badge);
assert.equal(hash(webp),'020be3ab4f55d0ed47dd8efafc48106919390e1c852afaed67357641d6ec743b');
assert.equal(webp.toString('ascii',8,12),'WEBP');
// Tiny fallback for drivers that cannot compile the detailed skin shader.
// Keep just the resting, closed-eye smile and ordinary blink of 72 full cels.
const cels = [381,431,507].map(frame=>{
  const img = g.images.find(x=>x.name==='Gaze | '+frame);
  return 'data:image/jpeg;base64,'+encode(view(img.bufferView));
});
const model = {version:13, blocks, pigment, shade:'data:image/png;base64,'+encode(shade),
  cels, portrait:'data:image/webp;base64,'+encode(webp)};
const file = gzipSync(JSON.stringify(model), {level:9});
const filename = 'librarian.'+hash(file).slice(0,10)+'.bin';
fs.mkdirSync(destination,{recursive:true});
fs.writeFileSync(path.join(destination,filename),file);
console.log(filename,file.length,'bytes');
