'use strict';

// node scripts/render-miami-preview.cjs <built Miami 305 model directory> [Chrome executable] [output directory] [floating-v2]
// The model's dependencies supply sharp. Install Playwright alongside the model for this offline export.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');

if (!process.argv[2]) throw new Error('Supply the directory containing the built Miami 305 model viewer.');
const modelDir = path.resolve(process.argv[2]);
const studio = path.resolve(__dirname, '../client/public/studio');
const assetPath = 'assets/miami/r6-miami-305';
const output = path.resolve(process.argv[4] || path.join(studio, assetPath));
const target = process.argv[5];
if (target && target !== 'floating-v2') throw new Error(`Unknown preview target ${target}`);
const vision = target === 'floating-v2';
const suffix = vision ? '-floating-v2' : '';
const medallion = vision ? 'data:image/png;base64,' +
  fs.readFileSync(path.join(studio, assetPath, 'angry-miao-medallion.png')).toString('base64') : undefined;
const sharp = require(require.resolve('sharp', {paths: [modelDir]}));
const {chromium} = require(require.resolve('playwright', {paths: [modelDir, __dirname]}));
const keys = JSON.parse(fs.readFileSync(path.join(modelDir, 'key-layout.json')));
const width = 1624, height = 916;
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(path.join(studio, 'data.js'), 'utf8'), context);
const protocol = context.window.STUDIO_DATA.views.front.keyZones;

// Bundle in memory with the same pinned Three.js dependency as the model.
// Keep the calibrated camera and identifier passes in their original viewer.
async function bakeBundle() {
  const webpack = require(require.resolve('webpack', {paths: [modelDir]}));
  const compiler = webpack({
    mode: 'development', devtool: false, entry: path.join(__dirname, 'bake-miami-views.mjs'),
    resolve: {modules: [path.join(modelDir, 'node_modules')]},
    output: {filename: 'bake.js', library: {name: 'MiamiBake', type: 'window'}},
  });
  compiler.hooks.shouldEmit.tap('only-read-bundle', () => false);
  try {
    const stats = await new Promise((resolve, reject) => compiler.run((err, result) => err ? reject(err) : resolve(result)));
    if (stats.hasErrors()) throw new Error(stats.toString({all:false, errors:true}));
    return stats.compilation.getAsset('bake.js').source.source().toString();
  } finally {
    await new Promise((resolve, reject) => compiler.close(err => err ? reject(err) : resolve()));
  }
}

// Evaluated in the model viewer. Both the raster and its calibration use the
// same camera, including the reference photograph's off-center optical axis.
async function captureLayers({keys, width, height, vision, medallion}) {
  const app = window.r6, meshes = [];
  app.model.traverse(mesh => { if (mesh.isMesh) meshes.push(mesh); });
  app.hideUI(true);
  app.setFinish('miami');
  app.setView('bottom');
  const bottom = app.camera.clone();
  app.setView('top');
  const capture = () => app.captureInspection(width, height).split(',')[1];
  const matrix = meshes.find(mesh => mesh.material.name === 'ledMatrix');
  const surfaceViews = await window.MiamiBake.bakeMiamiViews(app.camera, bottom, width, height, {vision, medallion});
  const positions = matrix.geometry.attributes.position;
  const quad = [3, 39 * 4 + 2, 199 * 4 + 1, 160 * 4].map(index => {
    const pos = matrix.position.clone().fromBufferAttribute(positions, index);
    matrix.localToWorld(pos).project(app.camera);
    return [(1 + pos.x) * width / 2, (1 - pos.y) * height / 2];
  });

  for (const child of [...app.scene.children]) if (child.isMesh) app.scene.remove(child);
  app.scene.background.set(0);
  const blank = meshes.find(mesh => mesh.material.name === 'gasket').material;
  function passMaterial(code, cacheKey) {
    const material = blank.clone();
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 location; varying float skirt;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\nlocation=position; skirt=uv.y;');
      shader.fragmentShader = 'varying vec3 location; varying float skirt;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', code);
    };
    material.customProgramCacheKey = () => cacheKey;
    return material;
  }
  const white = passMaterial('gl_FragColor=vec4(1.);', 'silhouette');
  for (const mesh of meshes) mesh.material = white;
  const silhouette = capture();
  const black = passMaterial('gl_FragColor=vec4(0.,0.,0.,1.);', 'occluder');

  // Red identifies the molded cap; green is its local optical response. ID
  // and coverage are kept separate so no color can bleed across the case.
  function capMaterial(key, art) {
    const pitch = 10 * Math.PI / 180, south = .00435;
    const lampX = key.x / 1000;
    const lampY = (-69 + key.along * Math.cos(pitch)) / 1000 - south * Math.cos(pitch);
    const lampZ = (21.703 + key.along * Math.sin(pitch)) / 1000 - south * Math.sin(pitch);
    const crown = vision ? .022 : key.space ? .075 : key.mat === 'capMic' ? .30 : key.mat === 'capTicket' ? .10 : .225;
    const wall = vision ? .97 : key.space ? .83 : key.mat === 'capTicket' ? .46 : .94;
    const skirt = vision ? 'smoothstep(.46,.97,skirt)' : 'smoothstep(.01,.82,skirt)';
    const code = `
      float u=(location.x-(${lampX.toFixed(7)}))/${(key.w/1000).toFixed(7)};
      float v=((-location.z-(${lampY.toFixed(7)}))*.98481+(location.y-(${lampZ.toFixed(7)}))*.17365)/.01807;
      float cone=exp(-${key.space ? '0.' : 'u*u*4.2'}-v*v*1.65);
      float response=(${crown}+${art ? '0.' : skirt}*${wall})*(.47+.53*cone);
      gl_FragColor=vec4(${key.id+1}./255., clamp(response,0.,1.), 1., 1.);`;
    return passMaterial(code, 'cap' + key.id + art);
  }
  for (const mesh of meshes) {
    const match = /^Key_(\d\d)_/.exec(mesh.name);
    if (match) mesh.material = capMaterial(keys[Number(match[1]) - 1], false);
    else if (mesh.name === 'Spacebar_Miami_Coast') mesh.material = capMaterial(keys.find(key => key.space), true);
    else if (mesh.name === 'Key_Legends') mesh.visible = false;
    else mesh.material = black;
  }
  return {...surfaceViews, silhouette, mask: capture(), quad};
}

async function render() {
  const bake = await bakeBundle();
  const browser = await chromium.launch({executablePath: process.argv[3], headless: true});
  try {
    const page = await browser.newPage({viewport: {width, height}, deviceScaleFactor: 1});
    await page.goto(pathToFileURL(path.join(modelDir, 'index.html')).href);
    await page.waitForFunction(() => window.__R6_READY__ || window.__R6_ERROR__, null, {timeout: 60000});
    assert.equal(await page.evaluate(() => window.__R6_ERROR__), null);
    // The stage reads only the protocol positions. This remains available on
    // a first bake when the destination view.js has yet to be generated.
    await page.evaluate(zones => { window.StudioMiami305View = {keyZones: zones}; }, protocol);
    await page.addScriptTag({content: bake});
    return await page.evaluate(captureLayers, {keys: keys.keys, width, height, vision, medallion});
  } finally { await browser.close(); }
}

function include(box, x, y) {
  box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y);
  box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
}

async function exportPreview() {
  const frame = await render();
  const pixels = value => sharp(Buffer.from(value, 'base64')).removeAlpha().raw().toBuffer();
  const [base, silhouette, mask] = await Promise.all([frame.base, frame.silhouette, frame.mask].map(pixels));
  const whole = [width, height, 0, 0], boxes = keys.keys.map(() => [width, height, 0, 0]);
  for (let i = 0; i < width * height; i++) {
    const x = i % width, y = Math.floor(i / width), pixel = 3 * i;
    if (silhouette[pixel]) include(whole, x, y);
    const id = mask[pixel] - 1;
    if (mask[pixel+2] >= 248 && boxes[id]) include(boxes[id], x, y);
  }
  const left = whole[0] - 4, top = whole[1] - 4;
  const w = whole[2] - whole[0] + 9, h = whole[3] - whole[1] + 9;
  assert(left >= 0 && top >= 0 && left + w <= width && top + h <= height);
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const src = ((top + y) * width + left + x) * 3, dst = (y * w + x) * 4;
    const alpha = silhouette[src] / 255;
    rgba[dst+3] = silhouette[src];
    if (!alpha) continue;
    for (let c = 0; c < 3; c++) {
      const unmatte = (base[src+c] - (1-alpha) * base[c]) / alpha;
      rgba[dst+c] = Math.max(0, Math.min(255, Math.round(unmatte)));
    }
  }
  fs.mkdirSync(output, {recursive: true});
  await sharp(rgba, {raw:{width:w, height:h, channels:4}})
    .webp({quality:93, alphaQuality:100, smartSubsample:true, effort:6}).toFile(path.join(output, `front${suffix}.webp`));
  const transparent = {r:0, g:0, b:0, alpha:0};
  await sharp(Buffer.from(frame.underside, 'base64')).trim({background:transparent, threshold:2})
    .resize(1344, 684, {fit:'contain', background:transparent})
    .extend({left:28, right:28, top:20, bottom:20, background:transparent})
    .webp({quality:93, alphaQuality:100, smartSubsample:true, effort:6}).toFile(path.join(output, `underside${suffix}.webp`));

  // Preserve the protocol's holes and independent L/C/R spacebar positions.
  const pieces = [], zones = [], atlasWidth = 1400;
  let atlasX = 1, atlasY = 1, rowHeight = 0, physical = 0;
  for (const zone of protocol) {
    const [x0,y0,x1,y1] = boxes[physical];
    const x = x0-1, y = y0-1, sw = x1-x+2, sh = y1-y+2;
    assert(sw > 10 && sw < atlasWidth && sh > 10, 'Invalid cap footprint for '+zone.name);
    const space = keys.keys[physical].space;
    if (atlasX + sw + 1 > atlasWidth) { atlasX = 1; atlasY += rowHeight + 2; rowHeight = 0; }
    const opacity = Buffer.alloc(sw * sh);
    for (let j = 0; j < sh; j++) for (let i = 0; i < sw; i++) {
      const pixel = ((y+j) * width + x+i) * 3;
      if (mask[pixel] !== physical+1 || mask[pixel+2] < 248) continue;
      const distance = ((i+.5) / sw - zone.lamp_uv[0]) / .18;
      opacity[j*sw+i] = Math.round(mask[pixel+1] * (space ? Math.exp(-distance*distance) : 1));
    }
    const raw = {width:sw, height:sh, channels:1};
    const tile = await sharp(Buffer.alloc(sw*sh, 255), {raw}).joinChannel(opacity, {raw}).png().toBuffer();
    pieces.push({input: tile, left: atlasX, top: atlasY});
    const sx = x-left, sy = y-top;
    zones.push({index:zone.index, name:zone.name, quad:[[sx,sy],[sx+sw,sy],[sx+sw,sy+sh],[sx,sy+sh]],
      sprite:[atlasX,atlasY,sw,sh]});
    atlasX += sw + 2; rowHeight = Math.max(rowHeight, sh);
    if (!space || zone.name === 'RSPACEBAR') physical++;
  }
  assert.equal(physical, keys.keys.length); assert.equal(zones.length, 83);
  await sharp({create:{width:atlasWidth,height:atlasY+rowHeight+1,channels:4,background:{r:255,g:255,b:255,alpha:0}}})
    .composite(pieces).png({palette:true, colours:112, dither:0}).toFile(path.join(output, `switch-light${suffix}.png`));

  const quad = frame.quad.map(([x,y]) => [Number((x-left).toFixed(2)),Number((y-top).toFixed(2))]);
  const view = {id:'r6-miami-305',name:'R6 · Miami 305',source_size:[w,h],full_crop:[0,0,w,h],crop:[0,0,w,h],
    quad,mask_quad:quad,keyboard_outline:[[0,0],[w,0],[w,h],[0,h]],angle:'front',galleryAllowed:true,
    product_id:'CYBERBOARD R6',appearance_id:'r6-miami-305',appearance_name:'Miami 305',
    source:'calibrated-3d-render',image:`${assetPath}/front${suffix}.webp`,key_light_atlas:`${assetPath}/switch-light${suffix}.png`};
  const fields = Object.entries(view).map(([key,value]) => '  '+key+': '+JSON.stringify(value)+',');
  const zoneLines = zones.map(zone => '    '+JSON.stringify(zone)).join(',\n');
  fs.writeFileSync(path.join(output,`view${suffix}.js`), '// Generated by scripts/render-miami-preview.cjs.\n'+
    'window.StudioMiami305View = {\n'+fields.join('\n')+'\n  keyZones: [\n'+zoneLines+'\n  ]\n};\n');
}
exportPreview().catch(error => { console.error(error); process.exitCode = 1; });
