/**
 * Two trains for the Earth page, made of flat faces like build-earth-ships.mjs:
 * a 4-car Shinkansen (N700S style, ~96 m) and a 3-car commuter train (~60 m).
 * glTF axes: Y up, nose towards minus X (same as aircraft/ships), rail at Y 0.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../earth/public/models',
);
const hex = (code) =>
  [1, 3, 5].map((i) => (parseInt(code.slice(i, i + 2), 16) / 255) ** 2.2);

function builder() {
  const parts = new Map();
  const face = (color, ...points) => {
    const [a, b, c] = points;
    const u = b.map((v, i) => v - a[i]);
    const w = c.map((v, i) => v - a[i]);
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const size = Math.hypot(...n) || 1;
    const list = parts.get(color) ?? [];
    parts.set(color, list);
    for (let i = 1; i + 1 < points.length; i++)
      for (const p of [points[0], points[i], points[i + 1]])
        list.push([p, n.map((v) => v / size)]);
  };
  const solid = (color, outline, y0, y1, topScale = 1) => {
    const low = outline.map(([x, z]) => [x, y0, z]);
    const high = outline.map(([x, z]) => [x, y1, z * topScale]);
    face(color, ...high);
    face(color, ...[...low].reverse());
    outline.forEach((_, i) => {
      const j = (i + 1) % outline.length;
      face(color, low[i], low[j], high[j], high[i]);
    });
  };
  const box = (color, x0, x1, width, y0, y1, z = 0) =>
    solid(
      color,
      [
        [x0, z - width / 2],
        [x0, z + width / 2],
        [x1, z + width / 2],
        [x1, z - width / 2],
      ],
      y0,
      y1,
    );
  return { parts, solid, box };
}

function write(name, { parts }, emissiveColors = new Set()) {
  const chunks = [];
  let offset = 0;
  const gltf = {
    asset: { version: '2.0', generator: 'build-earth-trains' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [] }],
    materials: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const push = (rows, bounds) => {
    const data = Buffer.from(new Float32Array(rows.flat()).buffer);
    gltf.bufferViews.push({
      buffer: 0,
      byteOffset: offset,
      byteLength: data.length,
    });
    gltf.accessors.push({
      bufferView: gltf.bufferViews.length - 1,
      componentType: 5126,
      count: rows.length,
      type: 'VEC3',
      ...(bounds && {
        min: [0, 1, 2].map((i) => Math.min(...rows.map((r) => r[i]))),
        max: [0, 1, 2].map((i) => Math.max(...rows.map((r) => r[i]))),
      }),
    });
    chunks.push(data);
    offset += data.length;
    return gltf.accessors.length - 1;
  };
  for (const [color, list] of parts) {
    const rgb = hex(color);
    gltf.materials.push({
      pbrMetallicRoughness: {
        baseColorFactor: [...rgb, 1],
        metallicFactor: color === '#bfc6cc' ? 0.35 : 0.08,
        roughnessFactor: 0.45,
      },
      ...(emissiveColors.has(color)
        ? { emissiveFactor: rgb.map((v) => Math.min(1, v * 0.9)) }
        : {}),
      doubleSided: true,
    });
    gltf.meshes[0].primitives.push({
      attributes: {
        POSITION: push(
          list.map(([p]) => p),
          true,
        ),
        NORMAL: push(list.map(([, n]) => n)),
      },
      material: gltf.materials.length - 1,
    });
  }
  const bin = Buffer.concat(chunks);
  gltf.buffers.push({ byteLength: bin.length });
  const pad = (buffer, fill) =>
    Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)]);
  const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20);
  const body = pad(bin, 0);
  const head = (length, type) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(length, 0);
    h.writeUInt32LE(type, 4);
    return h;
  };
  const start = Buffer.alloc(12);
  start.write('glTF', 0);
  start.writeUInt32LE(2, 4);
  start.writeUInt32LE(28 + json.length + body.length, 8);
  const file = Buffer.concat([
    start,
    head(json.length, 0x4e4f534a),
    json,
    head(body.length, 0x004e4942),
    body,
  ]);
  fs.writeFileSync(path.join(out, `${name}.glb`), file);
  console.log(name, `${Math.round(file.length / 1024)} KB`);
}

// --- 1. Shinkansen (N700S silhouette: 4-car 96 m, white + cobalt stripes) ---
const shinkansen = builder();
const BODY = '#f2f5f8';
const STRIPE = '#0e4da4';
const UNDER = '#232830';
const CAB = '#121a24';
const WIN = '#ffe8b8';
const HEADLIGHT = '#ffffff';
const TAILLIGHT = '#ff3838';

const noseProfile = (dir) => {
  // dir = -1 for front nose (x < 0), +1 for rear nose (x > 0)
  const pts = [
    [48, 0.55],
    [44.5, 1.15],
    [39.5, 1.55],
    [34, 1.68],
    [24, 1.68],
    [24, -1.68],
    [34, -1.68],
    [39.5, -1.55],
    [44.5, -1.15],
    [48, -0.55],
  ];
  return dir < 0 ? pts.map(([x, z]) => [-x, z]).reverse() : pts;
};

// Front & rear aerodynamic noses
for (const dir of [-1, 1]) {
  shinkansen.solid(UNDER, noseProfile(dir), 0.15, 0.75, 0.98);
  shinkansen.solid(BODY, noseProfile(dir), 0.75, 2.75, 0.95);
  // Sloped upper crown
  const crown = [
    [41, 0.9],
    [36, 1.45],
    [24, 1.58],
    [24, -1.58],
    [36, -1.45],
    [41, -0.9],
  ];
  shinkansen.solid(
    BODY,
    dir < 0 ? crown.map(([x, z]) => [-x, z]).reverse() : crown,
    2.75,
    3.65,
    0.78,
  );
  // Cab windshield
  shinkansen.box(
    CAB,
    dir < 0 ? -40.8 : 37.2,
    dir < 0 ? -37.2 : 40.8,
    2.3,
    2.55,
    3.3,
  );
  // Headlight / taillight bar
  shinkansen.box(
    dir < 0 ? HEADLIGHT : TAILLIGHT,
    dir < 0 ? -46.2 : 45.2,
    dir < 0 ? -45.2 : 46.2,
    1.7,
    1.25,
    1.6,
  );
}

// 4 articulated car bodies from x = -40 to +40
const carBounds = [
  [-36, -24.2],
  [-23.6, -0.4],
  [0.4, 23.6],
  [24.2, 36],
];
for (const [x0, x1] of carBounds) {
  shinkansen.box(UNDER, x0, x1, 3.1, 0.15, 0.85);
  shinkansen.box(BODY, x0, x1, 3.36, 0.85, 3.35);
  shinkansen.box(BODY, x0 + 0.3, x1 - 0.3, 2.7, 3.35, 3.72);
  // Double blue Shinkansen waist stripes
  shinkansen.box(STRIPE, x0, x1, 3.42, 1.35, 1.62);
  shinkansen.box(STRIPE, x0, x1, 3.42, 1.74, 1.88);
  // Warm lit passenger windows band
  shinkansen.box(WIN, x0 + 1.2, x1 - 1.2, 3.41, 2.02, 2.62);
}
// Flexible gangways between cars
for (const gx of [-23.9, 0, 23.9]) {
  shinkansen.box(UNDER, gx - 0.4, gx + 0.4, 2.95, 0.6, 3.3);
}
// Pantographs on cars 2 & 3
for (const px of [-12, 12]) {
  shinkansen.box('#7a8490', px - 1.4, px + 1.4, 1.4, 3.72, 4.35);
}
write('shinkansen', shinkansen, new Set([WIN, HEADLIGHT, TAILLIGHT]));

// --- 2. Commuter / Metro train (3-car 60 m, stainless steel + green stripe) ---
const train = builder();
const STEEL = '#bfc6cc';
const BAND = '#58c968';
const ROOF = '#8e969e';

const commuterCars = [
  [-30, -10.3],
  [-9.8, 9.8],
  [10.3, 30],
];
for (const [x0, x1] of commuterCars) {
  train.box(UNDER, x0 + 0.2, x1 - 0.2, 2.75, 0.15, 0.85);
  train.box(STEEL, x0, x1, 2.96, 0.85, 3.45);
  train.box(ROOF, x0 + 0.3, x1 - 0.3, 2.55, 3.45, 3.72);
  // Green commuter stripe + lit windows
  train.box(BAND, x0 - 0.02, x1 + 0.02, 3.02, 1.4, 1.85);
  train.box(BAND, x0 - 0.02, x1 + 0.02, 3.02, 3.1, 3.3);
  train.box(WIN, x0 + 1.0, x1 - 1.0, 3.01, 2.0, 2.85);
  // Roof AC unit
  train.box('#d5dce2', (x0 + x1) / 2 - 2.6, (x0 + x1) / 2 + 2.6, 1.7, 3.72, 4.05);
}
for (const gx of [-10.05, 10.05]) {
  train.box(UNDER, gx - 0.3, gx + 0.3, 2.5, 0.7, 3.25);
}
// Front & rear cab windows + lights
train.box(CAB, -30.1, -29.4, 2.6, 1.9, 3.0);
train.box(CAB, 29.4, 30.1, 2.6, 1.9, 3.0);
train.box(HEADLIGHT, -30.15, -29.8, 1.9, 1.05, 1.35);
train.box(TAILLIGHT, 29.8, 30.15, 1.9, 1.05, 1.35);
write('train', train, new Set([WIN, HEADLIGHT, TAILLIGHT]));
