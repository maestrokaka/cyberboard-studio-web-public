// Offline only. The calibration viewer supplies its measured camera and the
// embedded model. Use the same materials, environment and black frame as the
// interactive stage while leaving the calibration viewer's ID passes alone.
import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {applyCaseMaterials} from '../design/r6-miami-305/case-materials.mjs';
import {lightStudio} from '../design/r6-miami-305/product-lighting.mjs';
import {capInspection, configureProductRenderer, frameTexture, lightSurfaces} from '../design/r6-miami-305/stage3d.mjs';
import {applyVisionMedallion} from '../design/r6-miami-305/vision-medallion.mjs';

export async function bakeMiamiViews(front, bottom, width, height, {vision = false, medallion} = {}) {
  const encoded = document.getElementById('asset').textContent.trim();
  const bytes = Uint8Array.from(atob(encoded), symbol => symbol.charCodeAt(0));
  const {scene: model} = await new GLTFLoader().parseAsync(bytes.buffer, '');
  const scene = new THREE.Scene();
  scene.add(model);
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, preserveDrawingBuffer: true});
  renderer.setSize(width, height, false);
  configureProductRenderer(renderer);
  const lights = frameTexture();
  const common = {studioLights: {value: lights.texture}, studioLevel: {value: 0}};
  const studio = lightStudio(scene, renderer, new THREE.Box3().setFromObject(model), {vision});
  let caps;
  try {
    applyCaseMaterials(THREE, model, {vision});
    lightSurfaces(model, common, {vision});
    if (vision) {
      await applyVisionMedallion(model, medallion);
      caps = capInspection(model, common, {vision});
      caps.set(true);
    }
    const capture = camera => {
      studio.forCamera(camera.position);
      // The PNGs are composited onto multiple backgrounds. Keep self-shadowing,
      // but leave the table shadow to the destination page.
      for (const child of scene.children) if (child.material?.isShadowMaterial) child.visible = false;
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png').split(',')[1];
    };
    scene.background = new THREE.Color(0);
    const base = capture(front); // RGB matted on black for the calibrated silhouette.
    scene.background = null;
    renderer.setClearColor(0, 0);
    return {base, underside: capture(bottom)};
  } finally {
    caps?.dispose();
    studio.dispose();
    lights.texture.dispose();
    renderer.dispose();
  }
}
