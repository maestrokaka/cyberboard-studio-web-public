import * as THREE from 'three';
import {applyCaseMaterials} from './case-materials.mjs';
import {clearKeyLegends, keycapMaterial} from './keycap-materials.mjs';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/examples/jsm/controls/OrbitControls.js';
import {lightStudio} from './product-lighting.mjs';
import {applyVisionMedallion} from './vision-medallion.mjs';

const stageScript = document.currentScript?.src || document.baseURI;
const vision = typeof STUDIO_VISION_FINISH !== 'undefined' && STUDIO_VISION_FINISH;
// Keep a tiny positive Z so both face-on views remain upright and the animated
// flip passes through the typing side rather than the back of the keyboard.
const angles = {
  hero: vision ? [0, 1, .001] : [-.08, 1.65, 1.04],
  bottom: vision ? [0, -1, .001] : [0, -1, .14],
  rear: [.28, .29, -1]
};
const entranceAngle = [-.72, 1.06, 1.09];
const visionFraming = {hero: {height: .89, lift: .105}, bottom: {lift: .022}};
const artwork = 'Spacebar_Miami_Coast';

// The first five rows of the texture are the 40×5 display. The last three
// contain the 90 protocol switch slots, including their seven reserved gaps.
export function frameTexture() {
  const bytes = new Uint8Array(40 * 8 * 4);
  for (let i = 3; i < bytes.length; i += 4) bytes[i] = 255;
  const texture = new THREE.DataTexture(bytes, 40, 8);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  function write(colors, offset, count) {
    if (colors?.length !== count && colors?.length !== count * 3) throw new RangeError('灯效帧长度不正确');
    const packed = colors.length === count;
    for (let i = 0; i < count; i++) {
      const p = (i + offset) * 4;
      if (packed) {
        const rgb = typeof colors[i] === 'number' ? colors[i] : parseInt(colors[i].slice(1), 16);
        bytes[p] = rgb >> 16; bytes[p + 1] = rgb >> 8; bytes[p + 2] = rgb;
      } else {
        bytes[p] = colors[i * 3]; bytes[p + 1] = colors[i * 3 + 1]; bytes[p + 2] = colors[i * 3 + 2];
      }
    }
  }
  return {texture, write};
}

function patchLight(material, common, uniforms, vertex, fragment, cacheKey) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, common, uniforms);
    const header = 'uniform sampler2D studioLights; uniform float studioLevel;\n';
    shader.vertexShader = vertex.header + '\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertex.main);
    shader.fragmentShader = header + fragment.header + '\n' + shader.fragmentShader.replace(
      '#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + fragment.main);
    if (fragment.color) shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\n' + fragment.color);
  };
  material.customProgramCacheKey = () => cacheKey;
}

export function lightSurfaces(model, common, {vision = false} = {}) {
  const zones = window.StudioMiami305View.keyZones.filter(z => z.name !== 'SPACEBAR' && z.name !== 'RSPACEBAR');
  const keyBounds = new Map(), originalMaterials = new Set();
  let displayCount = 0;
  model.traverse(mesh => {
    const key = /^Key_(\d\d)_/.exec(mesh.name);
    if (!key) return;
    mesh.geometry.computeBoundingBox();
    keyBounds.set(Number(key[1]), mesh.geometry.boundingBox);
  });
  if (keyBounds.size !== 81 || zones.length !== 81) throw new Error('键盘模型与轴灯校准表不符');
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const m = mesh.material;
    mesh.castShadow = mesh.receiveShadow = !m.alphaTest && m.name !== 'glass';
    if (vision && m.name === 'glass') {
      m.color.set('#20232b');
      m.opacity = .16;
      m.roughness = .20;
      m.clearcoat = .54;
      m.clearcoatRoughness = .16;
      m.envMapIntensity = .63;
    }
    if (vision && m.name === 'capLegend') {
      m.alphaToCoverage = true;
      m.alphaTest = .29;
      m.map.anisotropy = 4;
    }
    if (m.name === 'ledMatrix') {
      displayCount++;
      // The concept GLB ships with a demo emission texture. Remove it before
      // the first draw; a black protocol frame must leave every cell dark.
      m.emissiveMap?.dispose(); m.emissiveMap = null; m.emissive.set(0);
      if (vision) m.color.set('#181c23');
      patchLight(m, common, {}, {header:'varying vec2 studioUV;',main:'studioUV = uv;'}, {
        header:'varying vec2 studioUV;',
        color: vision ? `
          vec2 diffuserEdge = abs(fract(studioUV * vec2(40., 5.)) * 2. - 1.);
          float inactiveLens = 1. - smoothstep(.66, .95, max(diffuserEdge.x, diffuserEdge.y));
          diffuseColor.rgb *= mix(.47, 1.17, inactiveLens);` : '',
        main:`
          vec2 cell = min(studioUV * vec2(40., 5.), vec2(39.9999, 4.9999));
          vec2 local = abs(fract(cell) * 2. - 1.);
          float radius = pow(pow(local.x,4.) + pow(local.y,4.), .25);
          float diffuser = exp(-.693 * pow(radius / .775, 5.8)) + .016 * exp(-2.4*radius*radius);
          vec3 signal = texture2D(studioLights, (floor(cell) + .5) / vec2(40.,8.)).rgb;
          totalEmissiveRadiance += signal * diffuser * studioLevel * 1.65;`
      }, vision ? 'miami-smoked-display' : 'miami-display');
      return;
    }
    const key = /^(?:Key|Backlight)_(\d\d)_/.exec(mesh.name);
    const spaceArt = mesh.name === artwork;
    if (!key && !spaceArt) return;
    const number = spaceArt ? 76 : Number(key[1]), zone = zones[number - 1], bound = keyBounds.get(number);
    const lens = mesh.name.startsWith('Backlight_');
    originalMaterials.add(m);
    mesh.material = keycapMaterial(m, common, zone, bound, {artwork: spaceArt, lens, vision});
  });
  if (displayCount !== 1) throw new Error('模型缺少 40 × 5 灯板');
  for (const m of originalMaterials) m.dispose();
}

// These emitters occupy the switch lenses, below the cap. Project the glow
// along the ten-degree switch plate so it remains anchored while orbiting.
function switchEmission(model, common) {
  const pos = [], uv = [], ids = [], indices = [];
  const pitch = THREE.MathUtils.degToRad(10), cos = Math.cos(pitch), sin = Math.sin(pitch);
  const zones = window.StudioMiami305View.keyZones;
  const physical = zones.filter(zone => !['SPACEBAR','RSPACEBAR'].includes(zone.name));
  const space = model.getObjectByName('Key_76_Space');
  space.geometry.computeBoundingBox();
  const spaceBounds = space.geometry.boundingBox;
  function emitter(x, y, z, id) {
    const start = pos.length / 3;
    for (const [u,v] of [[0,0],[0,1],[1,1],[1,0]]) {
      const dz = (v-.5) * .016;
      pos.push(x + (u-.5)*.0175, y + .0005 - dz*sin, z + dz*cos);
      uv.push(u,v); ids.push(id);
    }
    indices.push(start,start+1,start+2,start,start+2,start+3);
  }
  model.traverse(mesh => {
    const match = /^Backlight_(\d\d)_/.exec(mesh.name);
    if (!match) return;
    const zone = physical[Number(match[1])-1];
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox, center = box.getCenter(new THREE.Vector3());
    if (zone.name === 'LSPACEBAR') {
      for (const [i,t] of [.09259,.49537,.90972].entries()) {
        emitter(THREE.MathUtils.lerp(spaceBounds.min.x,spaceBounds.max.x,t),box.max.y,center.z,zone.index+i);
      }
    } else emitter(center.x,box.max.y,center.z,zone.index);
  });
  if (ids.length !== 83*4) throw new Error('轴灯投影不完整');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geometry.setAttribute('lamp',new THREE.Float32BufferAttribute(ids,1));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, toneMapped:false, uniforms:common,
    vertexShader:`attribute float lamp; varying float id; varying vec2 point;
      void main(){id=lamp; point=(uv-.5)*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`uniform sampler2D studioLights; uniform float studioLevel;
      varying float id; varying vec2 point;
      void main(){
        float index=floor(id+.5);
        vec3 rgb=texture2D(studioLights,(vec2(mod(index,40.),floor(index/40.)+5.)+.5)/vec2(40.,8.)).rgb;
        float peak=max(rgb.r,max(rgb.g,rgb.b))*studioLevel;
        if(peak<.0001)discard;
        vec2 lensPoint=point-vec2(0.,${vision ? '.43' : '0.'});
        float shell=exp(-${vision ? '4.8' : '2.5'}*dot(lensPoint,lensPoint));
        float diode=1.-smoothstep(.7,1.6,max(abs(lensPoint.x)*5.,abs(lensPoint.y)*8.));
        gl_FragColor=vec4(rgb*studioLevel,min(.83,${vision ? 'shell*.15+diode*.16' : 'shell*.54+diode*.30'})*smoothstep(0.,.10,peak));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry,material);
  mesh.name='Switch emission through clear caps'; mesh.renderOrder=2; mesh.visible=false;
  model.add(mesh); return mesh;
}

export function capInspection(model, common, {vision = false} = {}) {
  const variants = [];
  const physical = window.StudioMiami305View.keyZones.filter(zone => !['SPACEBAR','RSPACEBAR'].includes(zone.name));
  model.traverse(mesh => {
    const key=/^Key_(\d\d)_/.exec(mesh.name), legend=mesh.name==='Key_Legends', art=mesh.name===artwork;
    if (!mesh.isMesh || !(key || art || legend)) return;
    const original=mesh.material;
    let clear;
    if (legend) {
      clear=clearKeyLegends(original,{vision});
    } else {
      const number=art?76:Number(key[1]);
      const box=art?model.getObjectByName('Key_76_Space').geometry.boundingBox:mesh.geometry.boundingBox;
      clear=keycapMaterial(original, common, physical[number-1], box, {clear:true, artwork:art, vision});
    }
    variants.push([mesh,original,clear]);
  });
  return {
    set(on) {
      for (const [mesh,original,clear] of variants) {
        mesh.material=on?clear:original;
        if(mesh.name!=='Key_Legends')mesh.castShadow=!on;
      }
    },
    dispose(){for(const [,,clear] of variants)clear.dispose();},
  };
}

export function configureProductRenderer(renderer) {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = .98;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = true;
}

function interpolatePose(from, to, pullback = 0) {
  const pose = {target:new THREE.Vector3(), position:new THREE.Vector3()};
  const fromAxis = from.position.clone().sub(from.target);
  const toAxis = to.position.clone().sub(to.target);
  const fromDistance = fromAxis.length(), toDistance = toAxis.length();
  const rotation = new THREE.Quaternion().setFromUnitVectors(fromAxis.normalize(),toAxis.normalize());
  const turn = new THREE.Quaternion(), direction = new THREE.Vector3();
  return fraction => {
    turn.identity().slerp(rotation,fraction);
    direction.copy(fromAxis).applyQuaternion(turn);
    pose.target.lerpVectors(from.target,to.target,fraction);
    const distance = THREE.MathUtils.lerp(fromDistance,toDistance,fraction) + Math.sin(Math.PI*fraction)*pullback;
    pose.position.copy(pose.target).addScaledVector(direction,distance);
    return pose;
  };
}

// Interpolating along a great circle toward a near-vertical view leaves most
// of the heading correction to the last few frames. Ease both orbit angles together.
const entranceDuration = 1050;
const entranceFrameLimit = 50;

function interpolateEntrance(from, to) {
  const start = new THREE.Spherical().setFromVector3(from.position.clone().sub(from.target));
  const end = new THREE.Spherical().setFromVector3(to.position.clone().sub(to.target));
  const heading = THREE.MathUtils.euclideanModulo(end.theta-start.theta+Math.PI,2*Math.PI)-Math.PI;
  const orbit = new THREE.Spherical();
  const pose = {target:new THREE.Vector3(), position:new THREE.Vector3()};
  return fraction => {
    orbit.set(THREE.MathUtils.lerp(start.radius,end.radius,fraction),
      THREE.MathUtils.lerp(start.phi,end.phi,fraction), start.theta+heading*fraction);
    pose.target.lerpVectors(from.target,to.target,fraction);
    pose.position.setFromSpherical(orbit).add(pose.target);
    return pose;
  };
}

async function mount(container, options = {}) {
  const spatial = options.spatial === true;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
  canvas.setAttribute('aria-label',spatial ? 'Miami 305 三维键盘，拖动旋转，滚轮缩放，点击顶屏查看特写' : 'Miami 305 三维键盘，拖动旋转，滚轮缩放');
  const renderer = new THREE.WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:'high-performance'});
  renderer.setClearColor(0,0); renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  configureProductRenderer(renderer);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(23,1,.003,6);
  const controls = new OrbitControls(camera,canvas);
  controls.enablePan = false; controls.rotateSpeed = .72; controls.zoomSpeed = .78;
  controls.minDistance = .17; controls.maxDistance = 1.8;
  controls.minPolarAngle = .001; controls.maxPolarAngle = Math.PI-.001;
  const lights = frameTexture(), level = {value:1};
  let model, lighting, caps, emitters, observer, disposed = false, visible = true, job = 0;
  let mounted = false, contextLost = false;
  let view = vision && options.animateEntrance && !reduceMotion.matches ? 'entrance' : 'hero';
  let cameraJob = 0, arriveAtPose;
  const center = new THREE.Vector3(), bounds = new THREE.Box3(), vertices = [];
  const topSurfaces = [];
  let displayInspector, orbiting = false, topVisible = true;
  function selectView(name) {
    if (view === name) return;
    view = name;
    options.onViewChange?.(name);
  }
  function draw() {
    job = 0;
    if (disposed || !visible || document.hidden || !model || !lighting || !container.clientWidth || !container.clientHeight) return;
    // In either direction, keep the optical stack culled while the camera is under the case.
    const showTop = !vision || (view !== 'bottom' && !cameraJob) || camera.position.y >= bounds.min.y;
    if (showTop !== topVisible) {
      topVisible = showTop;
      for (const surface of topSurfaces) surface.visible = showTop;
    }
    lighting.forCamera(camera.position);
    renderer.render(scene,camera);
  }
  function drawNow() {
    cancelAnimationFrame(job);
    draw();
  }
  function invalidate() {
    if (!disposed && visible && !document.hidden && !job && !cameraJob) job = requestAnimationFrame(draw);
  }
  function onContextLost(event) {
    event.preventDefault();
    contextLost = true;
    if (!disposed && mounted) container.dispatchEvent(new CustomEvent('studio-3d-error',{detail:'三维预览中断'}));
  }
  function checkContext() {
    if (contextLost || renderer.getContext().isContextLost()) throw new Error('三维预览中断');
  }
  function fittedPose(origin, points, dir, {height = .93, lift = 0} = {}) {
    const right = new THREE.Vector3().crossVectors(camera.up,dir).normalize();
    const up = new THREE.Vector3().crossVectors(dir,right).normalize();
    const halfY = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), halfX = halfY * camera.aspect;
    let distance = 0, shiftX = 0, shiftY = 0;
    const samples = points.map(v => [v.dot(right),v.dot(up),v.dot(dir)]);
    for (let pass=0; pass<4; pass++) {
      distance = 0;
      for (const [x,y,z] of samples) {
        distance = Math.max(distance, z+Math.abs(x-shiftX)/(.94*halfX), z+Math.abs(y-shiftY)/(height*halfY));
      }
      let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
      for (const [x,y,z] of samples) {
        const px=(x-shiftX)/(distance-z), py=(y-shiftY)/(distance-z);
        xmin=Math.min(xmin,px); xmax=Math.max(xmax,px); ymin=Math.min(ymin,py); ymax=Math.max(ymax,py);
      }
      shiftX+=(xmin+xmax)*distance*.47; shiftY+=(ymin+ymax)*distance*.47;
    }
    if (lift) {
      // Move the composition up without clipping its top when the stage resizes.
      const top = Math.min(.995,1-4/Math.max(1,container.clientHeight));
      let offset = distance * halfY * lift;
      for (const [,y,z] of samples) offset = Math.min(offset,(distance-z)*top*halfY-y+shiftY);
      shiftY -= Math.max(0,offset);
    }
    const target = origin.clone().addScaledVector(right,shiftX).addScaledVector(up,shiftY);
    return {target, position:target.clone().addScaledVector(dir,distance)};
  }
  function applyPose(pose) {
    controls.target.copy(pose.target);
    camera.position.copy(pose.position);
    controls.update(); invalidate();
  }
  function currentPose() {
    return {position:camera.position.clone(), target:controls.target.clone()};
  }
  function flipPullback(from, to) {
    return Math.min(from.position.y,to.position.y) < bounds.min.y ? .18*(bounds.max.x-bounds.min.x) : 0;
  }
  function heroPose(name) {
    const direction = name === 'entrance' ? entranceAngle : angles[name];
    return fittedPose(center,vertices,new THREE.Vector3(...direction).normalize(),vision ? visionFraming[name] : undefined);
  }
  function fit() {
    const pose = heroPose(view);
    if (view === 'entrance') pose.position.sub(pose.target).multiplyScalar(1.16).add(pose.target);
    applyPose(pose);
  }
  function stopCameraMotion() {
    cancelAnimationFrame(cameraJob);
    cameraJob = 0;
    arriveAtPose = undefined;
  }
  function settleCameraMotion() {
    const arrive = arriveAtPose;
    stopCameraMotion();
    arrive?.();
  }
  function canAnimateCamera() {
    return !reduceMotion.matches && visible && !document.hidden;
  }
  function animateCamera(duration, at, arrive, frameLimit = 160) {
    stopCameraMotion();
    cancelAnimationFrame(job);
    job = 0;
    arriveAtPose = arrive;
    let elapsed = 0, previousTime;
    function step(now) {
      // A slow WebGL frame should not skip the turn through the intermediate angles.
      if (previousTime !== undefined) elapsed += Math.min(frameLimit,now-previousTime);
      previousTime = now;
      if (!canAnimateCamera() || elapsed >= duration) {
        settleCameraMotion();
        drawNow();
        return;
      }
      applyPose(at(elapsed));
      drawNow();
      cameraJob = requestAnimationFrame(step);
    }
    cameraJob = requestAnimationFrame(step);
  }
  function playEntrance() {
    if (disposed || view !== 'entrance' || cameraJob) return;
    if (!canAnimateCamera()) {
      setPresetView('hero');
      return;
    }
    const target = heroPose('hero');
    const at = interpolateEntrance(currentPose(),target);
    options.onViewChange?.('entrance');
    animateCamera(entranceDuration,elapsed => at(THREE.MathUtils.smoothstep(elapsed,0,entranceDuration)),
      () => { selectView('hero'); applyPose(target); },entranceFrameLimit);
  }
  function interruptCameraMotion() {
    if (!cameraJob && view !== 'entrance') return;
    stopCameraMotion();
    if (view !== 'display') selectView(null);
  }
  function inspectDisplay(glass, blockers) {
    const ray = new THREE.Raycaster();
    const cursor = new THREE.Vector2();
    const positions = glass.geometry.attributes.position;
    const origin = new THREE.Box3().setFromObject(glass).getCenter(new THREE.Vector3());
    const points = Array.from({length:positions.count}, (_, index) =>
      new THREE.Vector3().fromBufferAttribute(positions,index).applyMatrix4(glass.matrixWorld).sub(origin));
    // Stay on the typing side when looking down at the display. Looking straight
    // along the backwards-sloping glass normal would turn its text upside down.
    const displayDirection = new THREE.Vector3(0,1,.075).normalize();
    const listeners = new AbortController();
    const settings = {signal:listeners.signal};
    let previous, pointer;

    function snapshot() {
      return {...currentPose(),view:cameraJob || view === 'entrance' ? null : view, aspect:camera.aspect};
    }
    function displayPose() {
      return fittedPose(origin,points,displayDirection);
    }
    function stopMove() {
      stopCameraMotion();
      delete canvas.dataset.displayHit;
    }
    function moveTo(to) {
      stopMove();
      if (!canAnimateCamera()) {
        applyPose(to);
        return;
      }
      const from = currentPose(), duration = vision ? 430 : 245;
      const at = interpolatePose(from,to,vision ? flipPullback(from,to) : 0);
      animateCamera(duration,elapsed => at(1-(1-elapsed/duration)**3),() => applyPose(to));
    }
    function setFocus(enabled, source) {
      if (disposed) return false;
      if (enabled === Boolean(previous)) return true;
      if (enabled) {
        previous = source || snapshot();
        selectView(vision ? 'display' : null);
        canvas.dataset.displayFocused = '';
        moveTo(displayPose());
      } else {
        const restored = previous;
        previous = null;
        delete canvas.dataset.displayFocused;
        selectView(restored.view);
        moveTo(view && restored.aspect !== camera.aspect ? heroPose(view) : restored);
      }
      options.onDisplayFocusChange?.(enabled);
      return true;
    }
    function releaseFocus() {
      stopMove();
      if (!previous) return;
      previous = null;
      delete canvas.dataset.displayFocused;
      options.onDisplayFocusChange?.(false);
    }
    function overDisplay(event) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height || cameraJob || (vision && view === 'bottom')) return false;
      cursor.set(2*(event.clientX-rect.left)/rect.width-1,1-2*(event.clientY-rect.top)/rect.height);
      if (Math.abs(cursor.x)>1 || Math.abs(cursor.y)>1) return false;
      camera.updateMatrixWorld();
      ray.far = Infinity;
      ray.setFromCamera(cursor,camera);
      const [intersection] = ray.intersectObject(glass,false);
      if (!intersection) return false;
      ray.far = intersection.distance - .0002;
      return ray.intersectObjects(blockers,false).length === 0;
    }
    function moved(event) {
      return Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>5;
    }
    // Capture the pose before OrbitControls marks the view as manually orbited.
    canvas.addEventListener('pointerdown',event=>{
      if (event.isPrimary && event.button===0) {
        pointer = {id:event.pointerId,x:event.clientX,y:event.clientY,pose:snapshot(),drag:false};
      } else pointer = null;
    },{...settings,capture:true});
    canvas.addEventListener('pointermove',event=>{
      if (pointer?.id===event.pointerId) {
        pointer.drag ||= moved(event);
      } else if (event.pointerType==='mouse' && !event.buttons) {
        canvas.toggleAttribute('data-display-hit',overDisplay(event));
      }
    },settings);
    canvas.addEventListener('pointerup',event=>{
      if (pointer?.id!==event.pointerId) return;
      if (!pointer.drag && !moved(event) && overDisplay(event)) setFocus(!previous,pointer.pose);
      pointer = null;
    },settings);
    canvas.addEventListener('pointercancel',()=>{pointer=null;},settings);
    canvas.addEventListener('pointerleave',()=>{delete canvas.dataset.displayHit;},settings);
    return {
      setFocus,
      releaseFocus,
      stopMove,
      hasPendingTap: () => Boolean(pointer && !pointer.drag),
      resize() {
        if (!previous) return false;
        stopMove();
        applyPose(displayPose());
        return true;
      },
      dispose() {
        stopMove();
        listeners.abort();
      },
    };
  }
  function resize() {
    const w=container.clientWidth,h=container.clientHeight;
    if (!w || !h || disposed) return;
    const aspectChanged = camera.aspect !== w/h;
    renderer.setSize(w,h,false); camera.aspect=w/h; camera.updateProjectionMatrix();
    if (cameraJob && !aspectChanged) {
      invalidate();
      return;
    }
    if (displayInspector?.resize()) return;
    if (cameraJob) {
      if (!view) settleCameraMotion();
      else {
        stopCameraMotion();
        if (view === 'entrance') selectView('hero');
      }
    }
    if (view && vertices.length) fit(); else invalidate();
  }
  function setPresetView(name, animate = false) {
    if (!Object.hasOwn(angles,name) || disposed) return;
    stopCameraMotion();
    displayInspector?.releaseFocus();
    selectView(name);
    const to = heroPose(name);
    if (!animate || !vision || !canAnimateCamera()) {
      applyPose(to);
      return;
    }
    const from = currentPose();
    if (from.position.distanceToSquared(to.position)<1e-12 && from.target.distanceToSquared(to.target)<1e-12) return;
    const pullback = flipPullback(from,to), duration = pullback ? 700 : 480;
    const at = interpolatePose(from,to,pullback);
    animateCamera(duration,elapsed => {
      const progress = elapsed/duration;
      return at(progress*progress*(3-2*progress));
    },() => applyPose(to));
  }
  function dispose() {
    if (disposed) return;
    disposed = true; stopCameraMotion(); cancelAnimationFrame(job); observer?.disconnect();
    document.removeEventListener('visibilitychange',invalidate);
    canvas.removeEventListener('webglcontextlost',onContextLost);
    displayInspector?.dispose();
    controls.dispose(); lighting?.dispose();
    // The dyed caps own the GLB textures even when the clear set is on screen.
    caps?.set(false);
    const textures = new Set(), materials = new Set();
    model?.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      for (const mat of (Array.isArray(mesh.material) ? mesh.material : [mesh.material])) {
        materials.add(mat);
        for (const item of Object.values(mat)) if (item?.isTexture) textures.add(item);
      }
    });
    for (const m of materials) m.dispose();
    for (const t of textures) { t.dispose(); t.source.data?.close?.(); }
    caps?.dispose(); lights.texture.dispose(); renderer.dispose(); canvas.remove();
  }
  try {
    canvas.addEventListener('webglcontextlost',onContextLost);
    options.signal?.throwIfAborted();
    const result = await new GLTFLoader().loadAsync(new URL('model.glb',stageScript).href, event => {
      if(event.total) options.onProgress?.(event.loaded/event.total);
    });
    model = result.scene; options.signal?.throwIfAborted();
    checkContext();
    scene.add(model); model.updateWorldMatrix(true,true); bounds.setFromObject(model); bounds.getCenter(center);
    let glass;
    const blockers = [];
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      const p=mesh.geometry.attributes.position, step=Math.max(1,Math.floor(p.count/48));
      for(let i=0;i<p.count;i+=step) vertices.push(new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld).sub(center));
      if (spatial) {
        if (mesh.material.name === 'glass') glass = mesh;
        else if (!mesh.material.transparent && !mesh.material.alphaTest) blockers.push(mesh);
      }
      if (vision && (/^(?:(?:Key|Backlight)_\d\d_|(?:Stabilizer|Switch)_)/.test(mesh.name) || mesh.name === artwork ||
        ['capLegend','glass','ledMatrix','ledBacking'].includes(mesh.material.name))) topSurfaces.push(mesh);
    });
    lighting = lightStudio(scene, renderer, bounds,{vision});
    const common = {studioLights:{value:lights.texture}, studioLevel:level};
    applyCaseMaterials(THREE, model,{vision});
    if (vision) {
      await applyVisionMedallion(model, new URL('angry-miao-medallion.png',stageScript).href);
      options.signal?.throwIfAborted();
      checkContext();
    }
    lightSurfaces(model,common,{vision});
    emitters = switchEmission(model,common);
    caps = capInspection(model,common,{vision});
    if (vision) {
      caps.set(true);
      emitters.visible = true;
      topSurfaces.push(emitters);
    }
    if (glass) displayInspector = inspectDisplay(glass,blockers);
    controls.addEventListener('change',()=>{
      if (orbiting && (view !== 'display' || !displayInspector?.hasPendingTap())) {
        if (view === 'display') displayInspector?.releaseFocus();
        selectView(null);
      }
      invalidate();
    });
    controls.addEventListener('start',()=>{
      interruptCameraMotion();
      displayInspector?.stopMove();
      if (vision) orbiting = true; else selectView(null);
    });
    controls.addEventListener('end',()=>{orbiting = false;});
    document.addEventListener('visibilitychange',invalidate);
    container.append(canvas); observer=new ResizeObserver(resize); observer.observe(container);
    resize(); drawNow();
    checkContext();
    mounted = true;
    return {
      setFrame(top,keys,brightness=100) {
        if (disposed) return;
        lights.write(top,0,200); lights.write(keys,200,90);
        level.value = Math.max(0,Math.min(100,Number(brightness)||0))/100;
        lights.texture.needsUpdate = true;
        if (!vision || view !== 'bottom') invalidate();
      },
      setView(name='hero') { setPresetView(name,true); },
      reset() { setPresetView('hero',true); },
      playEntrance,
      setDisplayFocus(enabled) {
        if (enabled) interruptCameraMotion();
        return displayInspector?.setFocus(Boolean(enabled)) ?? false;
      },
      setTransparentCaps(enabled) {
        if (!disposed && !vision) {
          emitters.visible = Boolean(enabled); caps.set(emitters.visible);
          renderer.shadowMap.needsUpdate=true; invalidate();
        }
      },
      setVisible(on) {
        visible = Boolean(on);
        if (visible) invalidate();
        else {
          if (cameraJob) settleCameraMotion();
          cancelAnimationFrame(job); job=0;
        }
      },
      dispose,
    };
  } catch (err) { dispose(); throw err; }
}

window.StudioStage3D = Object.freeze({mount});
