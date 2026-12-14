import * as THREE from 'three';

// Dimensions of the insert and its UV mapping in model-source.zip, in metres.
const insertRadius = .0086;
const insertZ = .061;
const caseWidth = .3405;
const caseDepth = .181;
const logoDiameter = .0132;

export async function applyVisionMedallion(model, source) {
  const plate = model.getObjectByName('Underside_separate_service_plate');
  if (!plate?.isMesh) throw new Error('The R6 model is missing its underside service plate');

  const logo = await new THREE.TextureLoader().loadAsync(source);
  logo.name = 'Official Angry Miao circular emblem';
  logo.colorSpace = THREE.SRGBColorSpace;
  logo.anisotropy = 4;

  const geometry = new THREE.CircleGeometry(insertRadius, 64);
  const {position, uv} = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) / caseWidth, .5 - (insertZ + position.getY(i)) / caseDepth);
  }

  const material = plate.material.clone();
  material.name = 'Angry Miao etched metal medallion';
  material.polygonOffset = true;
  material.polygonOffsetFactor = -1;
  material.polygonOffsetUnits = -1;
  // Keep the logo on a material property so the stage releases it on unmount.
  material.alphaMap = logo;
  material.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vEmblemUv;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vEmblemUv = position.xy / ${logoDiameter} + .5;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vEmblemUv;')
      .replace('#include <alphamap_fragment>', `
        vec4 emblem = texture2D(alphaMap, vEmblemUv);
        // The white part of Angry Miao's original orange/white icon is etched.
        float inside = step(0., vEmblemUv.x) * step(vEmblemUv.x, 1.)
          * step(0., vEmblemUv.y) * step(vEmblemUv.y, 1.);
        float mark = clamp((emblem.g - .0802) / .9198, 0., 1.) * emblem.a * inside;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.022, .014, .026), mark * .94);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .66, mark);`);
  };
  material.customProgramCacheKey = () => 'vision-angry-miao-medallion';

  const insert = new THREE.Mesh(geometry, material);
  insert.name = 'Angry_Miao_official_medallion';
  // Sit just above the modeled insert, inside the untouched machined rim.
  insert.rotation.x = Math.PI / 2;
  insert.position.set(0, .0008, insertZ);
  insert.receiveShadow = plate.receiveShadow;
  plate.add(insert);
}
