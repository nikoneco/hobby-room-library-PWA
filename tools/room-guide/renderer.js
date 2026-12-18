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
