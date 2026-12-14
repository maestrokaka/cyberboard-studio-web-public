// The Miami GLB carries the dye separations, panel graphics and foil masks.
// Finish the metal in tangent space so reflections follow the studio and camera.
const width = .3405, depth = .181;

function satinGrain(THREE) {
  const size = 128, mask = size - 1;
  const height = new Float32Array(size * size);
  let seed = 305;
  for (let i = 0; i < height.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    height[i] = seed / 4294967296;
  }
  const sample = (x, y) => height[(x & mask) + size * (y & mask)];
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = sample(x - 1, y) - sample(x + 1, y);
      const dy = sample(x, y - 1) - sample(x, y + 1);
      const normal = 1 / Math.hypot(dx, dy, 1);
      const i = 4 * (y * size + x);
      bytes[i] = Math.round(127.5 * (1 + dx * normal));
      bytes[i + 1] = Math.round(127.5 * (1 + dy * normal));
      bytes[i + 2] = Math.round(127.5 * (1 + normal));
      bytes[i + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(bytes, size, size);
  texture.name = 'Satin aluminum microtexture, 12 mm repeat';
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// The narrow deck ribs see less of the room under the cap skirts. Compute
// indirect occlusion from this model's layout, independently of any light rig.
function deckOcclusion(THREE, model) {
  const cols = 512, rows = 272;
  const pixels = new Uint8Array(cols * rows).fill(255);
  const reach = .007, radius = .0015;
  model.traverse(mesh => {
    if (!mesh.isMesh || !/^Key_\d\d_/.test(mesh.name)) return;
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox;
    const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
    const hx = (box.max.x - box.min.x) / 2, hz = (box.max.z - box.min.z) / 2;
    const x0 = Math.max(0, Math.floor((.5 + (box.min.x - reach) / width) * cols));
    const x1 = Math.min(cols, Math.ceil((.5 + (box.max.x + reach) / width) * cols));
    const z0 = Math.max(0, Math.floor((.5 + (box.min.z - reach) / depth) * rows));
    const z1 = Math.min(rows, Math.ceil((.5 + (box.max.z + reach) / depth) * rows));
    for (let z = z0; z < z1; z++) {
      const dz = Math.abs(((z + .5) / rows - .5) * depth - cz) - hz + radius;
      for (let x = x0; x < x1; x++) {
        const dx = Math.abs(((x + .5) / cols - .5) * width - cx) - hx + radius;
        const distance = Math.hypot(Math.max(0, dx), Math.max(0, dz)) + Math.min(0, Math.max(dx, dz)) - radius;
        const t = Math.max(0, Math.min(1, distance / reach));
        const exposure = .43 + .57 * t * (2 - t);
        const i = z * cols + x;
        pixels[i] = Math.min(pixels[i], Math.round(255 * exposure));
      }
    }
  });
  const texture = new THREE.DataTexture(pixels, cols, rows, THREE.RedFormat);
  texture.name = 'Deck indirect visibility';
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function applyCaseMaterials(THREE, model, {vision = false} = {}) {
  const grain = satinGrain(THREE);
  const panels = [
    { names: ['top', 'rearRoof', 'servicePlate'], axes: [width, depth] },
    { names: ['upperLeft', 'upperRight', 'lowerLeft', 'lowerRight'], axes: [depth, .0424] },
    { names: ['front', 'rear'], axes: [width, .019] },
  ];
  const materials = new Set();
  model.traverse(mesh => { if (mesh.isMesh) materials.add(mesh.material); });
  for (const [index, panel] of panels.entries()) {
    const normalMap = index === 0 ? grain : grain.clone();
    normalMap.repeat.set(panel.axes[0] / .012, panel.axes[1] / .012);
    for (const material of materials) {
      if (!panel.names.includes(material.name)) continue;
      material.normalMap = normalMap;
      const servicePlate = material.name === 'servicePlate';
      material.normalScale.setScalar(servicePlate ? .07 : vision ? .19 : .14);
      material.clearcoat = vision ? .11 : .055;
      material.clearcoatRoughness = vision ? .29 : .36;
      if (material.name !== 'servicePlate') {
        material.onBeforeCompile = shader => {
          const chunk = '#include <metalnessmap_fragment>';
          // The color texture locates the dye. The ORM texture controls where
          // colored aluminum gives way to the smoother inlaid markings.
          const finish = vision ? `
            roughnessFactor = mix(.23, .47, smoothstep(.19, .57, roughnessFactor));
            metalnessFactor = mix(.76, .98, metalnessFactor);` : `
            roughnessFactor = clamp(roughnessFactor * 1.29 - .046, .15, .8);
            metalnessFactor = mix(.58, .995, metalnessFactor);`;
          let fragment = shader.fragmentShader.replace(chunk, chunk + finish);
          if (vision) {
            const physical = '#include <lights_physical_fragment>';
            // The anodic layer is thin. At grazing angles a pale reflection
            // rolls across the colored aluminum without tinting the LED light.
            fragment = fragment.replace(physical, `${physical}
              float grazing = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 3.);
              material.specularColor = mix(material.specularColor,
                material.specularColor * .68 + vec3(.12), .55 * grazing);`);
          }
          shader.fragmentShader = fragment;
        };
        material.customProgramCacheKey = () => vision ? 'miami-satin-anodized-aluminum' : 'miami-anodized-aluminum';
      }
      if (material.name === 'top') material.aoMap = deckOcclusion(THREE, model);
      material.needsUpdate = true;
    }
  }
  for (const material of materials) {
    if (material.name !== 'edge') continue;
    material.color.set(vision ? '#c3bdc4' : '#c8c1c9');
    material.roughness = vision ? .16 : .21;
    material.metalness = vision ? .93 : .96;
  }
}
