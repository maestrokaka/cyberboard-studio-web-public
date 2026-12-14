import * as THREE from 'three';

// Coordinates come from the hollow cap mesh. Its second UV component measures
// the distance below the sculpted crown. The illustrated spacebar has art UVs.
const vertexHeader = `uniform vec4 capBounds;
  varying vec2 capArea;
  varying vec2 capFinish;`;
const fragmentHeader = `uniform sampler2D studioLights;
  uniform float studioLevel;
  uniform vec2 capLamp;
  uniform vec4 capBounds;
  varying vec2 capArea;
  varying vec2 capFinish;
  // Object-space mold texture. Fade it out when a pixel covers a full grain.
  float grainHash(vec2 p) {
    vec3 h = fract(vec3(p.xyx) * .1031);
    h += dot(h, h.yzx + 33.33);
    return fract((h.x + h.y) * h.z);
  }
  float moldGrain() {
    vec2 p = capArea * capBounds.zw * 2400.;
    vec2 cell = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    float lower = mix(grainHash(cell), grainHash(cell + vec2(1., 0.)), f.x);
    float upper = mix(grainHash(cell + vec2(0., 1.)), grainHash(cell + 1.), f.x);
    vec2 footprint = fwidth(p);
    return (mix(lower, upper, f.y) - .5) * (1. - smoothstep(.35, 1.15, max(footprint.x, footprint.y)));
  }
  vec3 readLamp(float id) {
    return texture2D(studioLights, (vec2(mod(id, 40.), 5. + floor(id / 40.)) + .5) / vec2(40., 8.)).rgb;
  }
  vec3 liveLamp() {
    vec3 signal = readLamp(capLamp.x);
    if (capLamp.y > .5) {
      vec3 d = (capArea.x - vec3(.09259, .49537, .90972)) / .17;
      vec3 w = exp(-d * d);
      signal = signal * w.x + readLamp(capLamp.x + 1.) * w.y + readLamp(capLamp.x + 2.) * w.z;
    }
    return signal * studioLevel;
  }`;

const fineMoldNormal = `
  vec3 visibleMoldNormal(vec3 baseNormal, vec3 surfacePosition, float grain, float relief) {
    vec3 dx = dFdx(surfacePosition), dy = dFdy(surfacePosition);
    vec3 rx = cross(dy, baseNormal), ry = cross(baseNormal, dx);
    float det = dot(dx, rx);
    vec3 gradient = sign(det) * (dFdx(grain) * rx + dFdy(grain) * ry);
    return normalize(max(abs(det), 1e-10) * baseNormal - relief * gradient);
  }`;

export function keycapMaterial(source, common, zone, box, {clear = false, artwork = false, lens = false, vision = false} = {}) {
  const useVision = vision && clear;
  const ticket = source.name === 'capTicket';
  const material = clear ? new THREE.MeshPhysicalMaterial({
    name: 'Clear polycarbonate', color: 0xcbd5e0, ior: 1.54, roughness: .13, specularIntensity: .76,
    transparent: true, depthWrite: false, transmission: .99, thickness: .00135, attenuationColor: 0xb2ceda, attenuationDistance: .0048,
  }) : source.clone();
  if (!lens) {
    material.metalness = 0;
    material.clearcoat = clear ? .37 : .55;
    material.clearcoatRoughness = .13;
  }
  if (useVision) {
    material.name = 'Vision smoked transparent keycap';
    material.color.set('#26303b');
    material.transmission = .96;
    material.thickness = .00145;
    material.attenuationColor.set('#8293a7');
    material.attenuationDistance = .0038;
    material.clearcoat = .31;
    material.clearcoatRoughness = .085;
    material.specularIntensity = .88;
  }
  const width = box.max.x - box.min.x, depth = box.max.z - box.min.z;
  const capBounds = new THREE.Vector4(box.min.x, box.min.z, width, depth);
  const capLamp = new THREE.Vector2(zone.index, Number(zone.name === 'LSPACEBAR'));
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, common, {capBounds: {value: capBounds}, capLamp: {value: capLamp}});
    // Classify inward-facing walls from the actual normals. Distinct inner
    // frosting leaves the polished exterior able to pick up the studio cards.
    const vertex = `capArea = (position.xz - capBounds.xy) / capBounds.zw;
      vec3 outward = vec3(capArea.x - .5, 0., capArea.y - .5);
      float inside = max(1. - smoothstep(-.08, .05, dot(normal, outward)),
                         1. - smoothstep(-.4, -.05, dot(normal, vec3(0., .985, .174))));
      capFinish = ${artwork || lens ? 'vec2(0.)' : 'vec2(uv.y, inside * smoothstep(.04, .20, uv.y))'};`;
    shader.vertexShader = vertexHeader + '\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + vertex);
    let fragment = shader.fragmentShader;
    if (!lens) {
      let surfaceColor = clear
        ? 'mix(1., .89, wall) * mix(1., .80, inner)'
        : 'mix(.89, .51, wall) * mix(1., .56, inner)';
      let roughness = clear
        ? 'mix(.10, .080, wall)'
        : 'clamp(roughnessFactor + mix(.060, .014, wall), .11, .46)';
      let clearcoat = `material.clearcoat *= mix(.48, 1., wall) * (1. - .84 * inner);
        material.clearcoatRoughness = clamp(material.clearcoatRoughness + .06 * (1. - wall) + .19 * inner, .10, .52);`;
      if (useVision) {
        surfaceColor = 'mix(1.18, .68, wall) * mix(1., .75, inner) * (1. + .13 * moldGrain() * (1. - wall))';
        roughness = 'mix(.39, .085, wall)';
        clearcoat = `material.clearcoat *= mix(.09, 1., wall) * (1. - .86 * inner);
          material.clearcoatRoughness = mix(material.clearcoatRoughness, .38, (1. - wall) + wall * inner);`;
      }
      fragment = fragment.replace('#include <color_fragment>', `#include <color_fragment>
        float wall = smoothstep(.025, .30, capFinish.x);
        float inner = clamp(capFinish.y, 0., 1.);
        diffuseColor.rgb *= ${surfaceColor};`);
      fragment = fragment.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        // Keep the molded optical map on dyed caps. The clear resin uses the
        // same polished exterior and the deliberately frosted inner surface.
        roughnessFactor = ${roughness};
        roughnessFactor = mix(roughnessFactor, .47, inner) + moldGrain() * mix(.072, .012, wall * (1. - inner));`);
      fragment = fragment.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        ${clearcoat}`);
    }
    if (useVision) {
      fragment = fragment.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        normal = visibleMoldNormal(normal, -vViewPosition, moldGrain(), .000015 * (1. - wall));`);
      // The top is frosted and the skirt transmits a clear view of the switch.
      const transmission = THREE.ShaderChunk.transmission_fragment.replace('material.transmission = transmission;',
        'material.transmission = transmission * mix(.11, 1., wall) * (1. - .33 * inner);');
      fragment = fragment.replace('#include <transmission_fragment>', transmission);
    }
    if (clear) {
      // The polished crown is a thin, parallel-sided plate. Retain the direct
      // sightline to the switch, then layer the refracted walls over it.
      fragment = fragment.replace('#include <opaque_fragment>', `#include <opaque_fragment>
        float incidence = 1. - saturate(dot(normal, normalize(vViewPosition)));
        gl_FragColor.a *= ${useVision
          ? 'clamp(mix(.91, .47, wall) + .36 * pow(incidence, 2.) + .12 * inner, .47, .98)'
          : 'clamp(.29 + .44 * wall + .20 * incidence + .10 * inner, .29, .94)'};`);
    }
    // Shading comes from the PBR environment even on a black frame. Only the
    // light scattered inside the cap and the diffuser itself follow the LEDs.
    let scatter = '1.28';
    if (!lens) {
      const crown = clear ? '.065' : ticket || artwork ? '.023' : '.056';
      const lip = clear ? '.70' : '.52';
      scatter = `${crown} + ${lip} * smoothstep(.18, .92, capFinish.x) * (.46 + .54 * south)
                + ${clear ? '.27' : '.07'} * south * bulb`;
      if (useVision) {
        scatter = `.016 + .16 * wall * south * bulb
          + smoothstep(.54, .98, capFinish.x) * (.15 + .24 * south + .87 * south * bulb)`;
      }
    }
    shader.fragmentShader = fragmentHeader + (useVision ? fineMoldNormal : '') + '\n' + fragment.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      vec2 offset = capArea - vec2(.5, .72);
      float south = exp(-9. * offset.y * offset.y);
      float bulb = capLamp.y > .5 ? 1. : exp(-17. * offset.x * offset.x);
      totalEmissiveRadiance += liveLamp() * (${scatter});`);
  };
  material.customProgramCacheKey = () => `miami-cap-${clear}-${artwork}-${lens}-${ticket}${useVision ? '-vision' : ''}`;
  return material;
}

// Some of the original caps carry dark legends on bright pigment. The clear
// set needs silver print there so its black switch housings stay legible.
export function clearKeyLegends(source, {vision = false} = {}) {
  const material = source.clone();
  material.transparent = true;
  material.depthWrite = false;
  material.opacity = vision ? .94 : .89;
  material.alphaTest = .30;
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      float ink = dot(diffuseColor.rgb, vec3(.2126, .7152, .0722));
      diffuseColor.rgb = mix(vec3(.56, .61, .65), diffuseColor.rgb, smoothstep(.08, .48, ink));`);
  };
  material.customProgramCacheKey = () => 'miami-clear-legend';
  return material;
}
