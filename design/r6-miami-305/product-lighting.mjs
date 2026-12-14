import * as THREE from 'three';
import {RectAreaLightUniformsLib} from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

// The environment supplies the long reflected strips on the molded shoulders.
// The nearby panel falls off across the 340 mm chassis as it would on a table.
function reflectionStudio(renderer, vision) {
  const room = new THREE.Scene();
  room.background = vision ? new THREE.Color(.115, .120, .134) : new THREE.Color(.12, .132, .152);
  const panelGeometry = new THREE.PlaneGeometry(1, 1);
  const cards = [];

  function card(x, y, z, width, height, strength, tint) {
    const material = new THREE.MeshBasicMaterial({color: tint, side: THREE.DoubleSide, toneMapped: false});
    material.color.multiplyScalar(strength);
    const mesh = new THREE.Mesh(panelGeometry, material);
    mesh.scale.set(width, height, 1);
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    room.add(mesh);
    cards.push(material);
  }

  if (vision) {
    card(-2.7, 2.1, .3, 2.4, 2.5, 2.6, 0xfff9f1);
    card(.35, 1.8, -3.6, 4.8, .36, 4.9, 0xf2f6ff);
    card(3.4, .85, .45, .65, 3.8, 4.6, 0xf6f9ff);
    card(-.55, .75, 3.1, 3.9, .9, 1.27, 0xfff8f0);
    card(-1.5, -2.8, .75, 2.8, 1.6, 1.45, 0xecefff);
  } else {
    card(-2.3, 2.8, -.35, 2.7, 3.4, 3.8, 0xfff6ec);
    card(.6, 2.1, -3.7, 4.3, .38, 6.4, 0xeaf4ff);
    card(3.4, .65, .5, .60, 3.4, 4.8, 0xffffff);
    card(-.2, .65, 3.6, 4.0, 1.7, .73, 0xdbe4ef);
    card(-1.5, -2.8, .75, 2.8, 1.6, 1.55, 0xe4eaff);
  }

  const pmrem = new THREE.PMREMGenerator(renderer);
  try {
    return pmrem.fromScene(room, .012, .1, 14);
  } finally {
    pmrem.dispose();
    panelGeometry.dispose();
    cards.forEach(material => material.dispose());
  }
}

export function lightStudio(scene, renderer, bounds, {vision = false} = {}) {
  RectAreaLightUniformsLib.init();
  const env = reflectionStudio(renderer, vision);
  scene.environment = env.texture;
  scene.environmentIntensity = vision ? .89 : .76;
  scene.add(new THREE.HemisphereLight(0xe8edf8, 0x5e5369, vision ? .20 : .16));

  const softbox = new THREE.RectAreaLight(0xfff7f0, vision ? 3.2 : 4.8, .32, .128);
  softbox.position.set(-.105, .24, vision ? -.121 : -.155);
  softbox.lookAt(-.026, .021, 0);
  softbox.rotateZ(.24);
  scene.add(softbox);

  const key = new THREE.DirectionalLight(0xfff4ec, vision ? .78 : 1.05);
  key.position.set(-.19, .34, -.23);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, {left: -.22, right: .22, top: .175, bottom: -.175, near: .06, far: .92});
  key.shadow.bias = -.00012;
  key.shadow.normalBias = .00012;
  const rim = new THREE.DirectionalLight(0xe1efff, vision ? .39 : .30);
  rim.position.set(.29, .24, .12);
  const bottom = new THREE.Group();
  const baseFill = new THREE.DirectionalLight(0xeef1ff, .76);
  baseFill.position.set(-.24, -.55, .35);
  const baseStrip = new THREE.RectAreaLight(0xfaf1e8, 3.4, .10, .31);
  baseStrip.position.set(-.12, -.22, .055);
  baseStrip.lookAt(-.047, 0, .007);
  baseStrip.rotateZ(-.24);
  bottom.add(baseFill, baseStrip);
  scene.add(key, rim, bottom);

  // The original stage has a ground receiver. The floating stage uses only surface shading.
  const floor = vision ? null : new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShadowMaterial({
    color: 0x140c1b, opacity: .12, depthWrite: false
  }));
  if (floor) {
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = bounds.min.y - .00015;
    floor.receiveShadow = true;
    floor.renderOrder = -1;
    scene.add(floor);
  }

  return {
    forCamera(position) {
      const below = position.y < bounds.min.y;
      if (vision) {
        // Keep the light counts stable so switching sides reuses the linked shaders.
        baseFill.intensity = below ? .76 : 0;
        baseStrip.intensity = below ? 3.4 : 0;
      } else {
        bottom.visible = below;
      }
      if (floor) floor.visible = !below;
    },
    dispose() {
      floor?.geometry.dispose();
      floor?.material.dispose();
      env.dispose();
      key.shadow.dispose();
    }
  };
}
