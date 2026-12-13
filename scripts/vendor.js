#!/usr/bin/env node
// Copia builds locais de distribuição para public/vendor/ e fontes woff2 para public/fonts/.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const vendorDir = path.join(root, 'public', 'vendor');
const fontsDir = path.join(root, 'public', 'fonts');

const vendorAssets = [
  ['node_modules/motion/dist/motion.js', 'motion.js'],
  ['node_modules/@formkit/auto-animate/index.min.js', 'auto-animate.min.mjs'],
  ['node_modules/lucide/dist/umd/lucide.min.js', 'lucide.min.js'],
  ['node_modules/@floating-ui/core/dist/floating-ui.core.umd.min.js', 'floating-ui.core.umd.min.js'],
  ['node_modules/@floating-ui/dom/dist/floating-ui.dom.umd.min.js', 'floating-ui.dom.umd.min.js'],
  ['node_modules/notyf/notyf.min.js', 'notyf.min.js'],
  ['node_modules/notyf/notyf.min.css', 'notyf.min.css'],
  ['node_modules/zzfx/ZzFX.js', 'zzfx.mjs'],
  ['node_modules/@mojs/core/dist/mo.umd.js', 'mo.umd.js'],
  ['node_modules/dynamics.js/lib/dynamics.min.js', 'dynamics.min.js'],
  ['node_modules/humbleicons/humbleicons.svg', 'humbleicons.svg'],
];

const vendorDirs = [
  ['node_modules/ogl/src/core', 'ogl/core'],
  ['node_modules/ogl/src/math', 'ogl/math'],
  ['node_modules/ogl/src/extras/Triangle.js', 'ogl/extras/Triangle.js'],
];

const fontAssets = [
  ['node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2', 'instrument-serif-latin-400-normal.woff2'],
  ['node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2', 'instrument-serif-latin-400-italic.woff2'],
  ['node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-ext-400-normal.woff2', 'instrument-serif-latin-ext-400-normal.woff2'],
  ['node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-ext-400-italic.woff2', 'instrument-serif-latin-ext-400-italic.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-400-normal.woff2', 'literata-latin-400-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-ext-400-normal.woff2', 'literata-latin-ext-400-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-400-italic.woff2', 'literata-latin-400-italic.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-ext-400-italic.woff2', 'literata-latin-ext-400-italic.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-600-normal.woff2', 'literata-latin-600-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-ext-600-normal.woff2', 'literata-latin-ext-600-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-700-normal.woff2', 'literata-latin-700-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-ext-700-normal.woff2', 'literata-latin-ext-700-normal.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-700-italic.woff2', 'literata-latin-700-italic.woff2'],
  ['node_modules/@fontsource/literata/files/literata-latin-ext-700-italic.woff2', 'literata-latin-ext-700-italic.woff2'],
  ['node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2', 'jetbrains-mono-latin-400-normal.woff2'],
  ['node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-ext-400-normal.woff2', 'jetbrains-mono-latin-ext-400-normal.woff2'],
];

function copyGroup(entries, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  for (const [srcRel, destName] of entries) {
    const src = path.join(root, srcRel);
    const dest = path.join(outDir, destName);
    if (!fs.existsSync(src)) {
      throw new Error(`Arquivo não encontrado: ${srcRel}`);
    }
    fs.copyFileSync(src, dest);
    const kb = (fs.statSync(dest).size / 1024).toFixed(1);
    console.log(`  ${path.relative(root, dest)} (${kb} KB)`);
  }
}

console.log('Copiando bibliotecas para public/vendor/...');
copyGroup(vendorAssets, vendorDir);
for (const [srcRel, destRel] of vendorDirs) {
  const src = path.join(root, srcRel);
  const dest = path.join(vendorDir, destRel);
  if (!fs.existsSync(src)) throw new Error(`Recurso não encontrado: ${srcRel}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(src, dest, { recursive: true });
  console.log(`  ${path.relative(root, dest)}`);
}
console.log('Copiando fontes para public/fonts/...');
copyGroup(fontAssets, fontsDir);
