/**
 * Assemble `dist-worker/gods-eye/` from two builds:
 *
 *   /gods-eye/          the Earth interface, `dist-earth/` (built here)
 *   /gods-eye/classic/  the upstream cockpit, `dist/`
 *                       (built with `vite build --base=/gods-eye/`)
 *
 * Both share `cesium/`. The cockpit's asset URLs are absolute, so only its HTML
 * page moves.
 *
 * Why: `vite-plugin-cesium` outputs `dist/gods-eye/cesium/...` while Vite outputs
 * everything else at `dist/`. Normalizing into `dist-worker/gods-eye/...` lets
 * Cloudflare Workers Static Assets serve every `/gods-eye/*` URL 1:1 with zero
 * asymmetric prefix-stripping hacks.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const outRoot = path.join(root, 'dist-worker');
const outApp = path.join(outRoot, 'gods-eye');

if (!fs.existsSync(path.join(distDir, 'index.html'))) {
  console.error(
    'Missing dist/index.html. Run `npx vite build --base=/gods-eye/` first.',
  );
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

fs.mkdirSync(path.join(outApp, 'classic'));
fs.renameSync(
  path.join(outApp, 'index.html'),
  path.join(outApp, 'classic', 'index.html'),
);
// Built here, so no publishing route can ship the cockpit without it.
execFileSync(
  process.execPath,
  [
    path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'),
    'build',
    '--config',
    path.join(root, 'earth', 'vite.config.js'),
  ],
  { cwd: root, stdio: 'inherit' },
);
fs.cpSync(path.join(root, 'dist-earth'), outApp, { recursive: true });

const required = [
  'index.html',
  'classic/index.html',
  'textures/day.webp',
  'textures/night.webp',
  'fonts/archivo.woff2',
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
