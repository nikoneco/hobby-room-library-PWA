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
