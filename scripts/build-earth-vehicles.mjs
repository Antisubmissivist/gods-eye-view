/**
 * Procedural 3D city bus (~10.5 m) and sedan (~4.5 m) GLB models for live road
 * traffic. glTF axes: Y up, front towards minus X, wheels at Y 0.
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
  const box = (color, x0, x1, width, y0, y1, z = 0) => {
    const outline = [
      [x0, z - width / 2],
      [x0, z + width / 2],
      [x1, z + width / 2],
      [x1, z - width / 2],
    ];
    const low = outline.map(([x, zz]) => [x, y0, zz]);
    const high = outline.map(([x, zz]) => [x, y1, zz]);
    face(color, ...high);
    face(color, ...[...low].reverse());
    outline.forEach((_, i) => {
      const j = (i + 1) % outline.length;
      face(color, low[i], low[j], high[j], high[i]);
    });
  };
  return { parts, box };
}

function write(name, { parts }, emissive = new Set()) {
  const chunks = [];
  let offset = 0;
  const gltf = {
    asset: { version: '2.0', generator: 'build-earth-vehicles' },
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
        metallicFactor: 0.15,
        roughnessFactor: 0.4,
      },
      ...(emissive.has(color)
        ? { emissiveFactor: rgb.map((v) => Math.min(1, v * 0.95)) }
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

const WHEEL = '#181b20';
const GLASS = '#1e2c3a';
const HEAD = '#fff7d6';
const TAIL = '#ff3630';

// --- 1. City Bus (Japanese Toei/Entetsu green-white non-step bus, 10.5 m) ---
const bus = builder();
bus.box('#f2f4f0', -5.2, 5.2, 2.5, 0.45, 2.95);
bus.box('#2e9e5b', -5.22, 5.22, 2.54, 0.55, 1.3);
bus.box('#f7931e', -5.22, 5.22, 2.55, 1.3, 1.45);
// Side & front windows
bus.box(GLASS, -4.8, 4.8, 2.54, 1.55, 2.58);
bus.box(GLASS, -5.24, -4.9, 2.25, 1.15, 2.55);
// Roof AC pod
bus.box('#dde2e6', -2.2, 2.4, 1.6, 2.95, 3.3);
// Wheels
for (const wx of [-3.2, 3.1]) {
  bus.box(WHEEL, wx - 0.55, wx + 0.55, 2.58, 0, 0.92);
}
// Headlights & taillights
bus.box(HEAD, -5.26, -5.1, 1.9, 0.65, 0.95);
bus.box(TAIL, 5.1, 5.26, 2.0, 0.7, 1.05);
write('bus', bus, new Set([HEAD, TAIL]));

// --- 2. City Car / Taxi (4.6 m) ---
const car = builder();
car.box('#f5f7fa', -2.3, 2.3, 1.82, 0.3, 0.95);
car.box('#e8edf2', -1.05, 1.15, 1.58, 0.95, 1.48);
car.box(GLASS, -1.12, 1.18, 1.62, 0.98, 1.42);
for (const wx of [-1.35, 1.35]) {
  car.box(WHEEL, wx - 0.35, wx + 0.35, 1.88, 0, 0.62);
}
car.box(HEAD, -2.34, -2.2, 1.42, 0.52, 0.74);
car.box(TAIL, 2.2, 2.34, 1.44, 0.56, 0.76);
write('car', car, new Set([HEAD, TAIL]));
