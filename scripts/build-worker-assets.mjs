/**
 * Assemble `dist-worker/gods-eye/` from `dist/` (built with `vite build --base=/gods-eye/`).
 *
 * Why: `vite-plugin-cesium` outputs `dist/gods-eye/cesium/...` while Vite outputs
 * everything else at `dist/`. Normalizing into `dist-worker/gods-eye/...` lets
 * Cloudflare Workers Static Assets serve every `/gods-eye/*` URL 1:1 with zero
 * asymmetric prefix-stripping hacks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const outRoot = path.join(root, 'dist-worker');
const outApp = path.join(outRoot, 'gods-eye');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error('Missing dist/index.html. Run `npx vite build --base=/gods-eye/` first.');
  process.exit(1);
}

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outApp, { recursive: true });

for (const entry of fs.readdirSync(distDir, { withFileTypes: true })) {
  const src = path.join(distDir, entry.name);
  if (entry.name === 'gods-eye') {
    // Move dist/gods-eye/* (specifically cesium/) directly into dist-worker/gods-eye/*
    for (const nested of fs.readdirSync(src, { withFileTypes: true })) {
      fs.cpSync(path.join(src, nested.name), path.join(outApp, nested.name), {
        recursive: true,
      });
    }
    continue;
  }
  fs.cpSync(src, path.join(outApp, entry.name), { recursive: true });
}

const required = [
  'index.html',
  'cesium/Cesium.js',
  'mic.svg',
  'logo.svg',
];
for (const rel of required) {
  const full = path.join(outApp, rel);
  if (!fs.existsSync(full)) {
    console.error(`Expected assembled asset missing: ${full}`);
    process.exit(1);
  }
}

let files = 0;
let bytes = 0;
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else {
      files += 1;
      bytes += fs.statSync(p).size;
    }
  }
};
walk(outRoot);
console.log(
  `Assembled dist-worker/gods-eye: ${files} files, ${(bytes / (1024 * 1024)).toFixed(2)} MB`,
);
