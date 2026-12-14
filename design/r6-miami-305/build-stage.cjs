'use strict';

// Run after building the archived model. Its package pins Three and webpack.
const path = require('node:path');
const fs = require('node:fs');
const target = process.argv[3];
if (!process.argv[2] || target && !['spatial-v1', 'floating-v2'].includes(target)) {
  throw new Error('Usage: node build-stage.cjs <model directory> [spatial-v1|floating-v2]');
}
const model = path.resolve(process.argv[2]);
const out = path.resolve(__dirname, '../../client/public/studio/assets/miami/r6-miami-305');
const webpack = require(require.resolve('webpack', {paths: [model]}));
const packages = path.join(model, 'node_modules');
const compiler = webpack({
  mode: 'production', context: __dirname, entry: './stage3d.mjs', devtool: false,
  resolve: {modules: [packages]},
  output: {path: out, filename: target ? `stage3d-${target}.js` : 'stage3d.js'},
  plugins: [new webpack.DefinePlugin({STUDIO_VISION_FINISH: JSON.stringify(target === 'floating-v2')})],
  performance: {hints: false},
});
compiler.run((err, stats) => {
  compiler.close(() => {});
  if (err) throw err;
  if (stats.hasErrors()) throw new Error(stats.toString({all: false, errors: true}));
  if (!target) {
    fs.copyFileSync(path.join(model, 'model.glb'), path.join(out, 'model.glb'));
    fs.copyFileSync(path.join(packages, 'three/LICENSE'), path.join(out, 'THREE-LICENSE.txt'));
  }
});
