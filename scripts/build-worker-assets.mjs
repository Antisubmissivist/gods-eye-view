/**
 * Build the site into `dist-worker/gods-eye/`: the Earth page, Cesium's runtime
 * files, and the satellite orbits kept for when CelesTrak does not answer.
 *
 * The upstream cockpit in `src/` is no longer published. Its data providers,
 * tests and map sources are still used.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outRoot = path.join(root, 'dist-worker');
const outApp = path.join(outRoot, 'gods-eye');
const orbits = path.join(outApp, 'tle-fallback');

// The orbits come from another script, and CelesTrak refuses hasty repeats.
const saved = fs.mkdtempSync(path.join(os.tmpdir(), 'gev-orbits-'));
const hadOrbits = fs.existsSync(orbits);
if (hadOrbits) fs.cpSync(orbits, saved, { recursive: true });

fs.rmSync(outRoot, { recursive: true, force: true });
fs.mkdirSync(outApp, { recursive: true });
if (hadOrbits) fs.cpSync(saved, orbits, { recursive: true });
fs.rmSync(saved, { recursive: true, force: true });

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

const cesium = path.join(root, 'node_modules', 'cesium', 'Build', 'Cesium');
for (const name of ['Cesium.js', 'Assets', 'ThirdParty', 'Widgets', 'Workers'])
  fs.cpSync(path.join(cesium, name), path.join(outApp, 'cesium', name), {
    recursive: true,
  });

const required = [
  'index.html',
  'cesium/Cesium.js',
  'cesium/Workers',
  'cesium/Assets/approximateTerrainHeights.json',
  'textures/day.webp',
  'textures/night.webp',
  'fonts/archivo.woff2',
  'models/b789.glb',
  'models/cargo.glb',
  'models/shinkansen.glb',
  'models/train.glb',
  'models/bus.glb',
  'models/car.glb',
  'sw.js',
  'data/cables.json',
  'data/places.json',
];
for (const rel of required)
  if (!fs.existsSync(path.join(outApp, rel))) {
    console.error(`Expected file missing: ${rel}`);
    process.exit(1);
  }
if (!hadOrbits)
  console.warn('No stored orbits: run scripts/fetch-tle-fallback.mjs next.');

let files = 0;
let bytes = 0;
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else {
      files += 1;
      bytes += fs.statSync(full).size;
    }
  }
};
walk(outRoot);
console.log(
  `Assembled dist-worker/gods-eye: ${files} files, ${(bytes / (1024 * 1024)).toFixed(2)} MB`,
);
