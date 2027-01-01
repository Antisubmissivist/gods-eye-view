/**
 * Three simple ships for the Earth page, 100 m long and made only of flat
 * faces: cargo, tanker and passenger. Scaled to each ship's real length.
 * glTF axes: Y up, bow towards minus X like the aircraft, waterline at Y 0.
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
  /** A solid with the given outline (x, z), from height y0 to y1. */
  const solid = (color, outline, y0, y1, flare = 1) => {
    const low = outline.map(([x, z]) => [
      x * (flare === 1 ? 1 : 0.97),
      y0,
      z / flare,
    ]);
    const high = outline.map(([x, z]) => [x, y1, z]);
    face(color, ...[...high]);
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

const hull = (half) => [
  [-50, 0],
  [-44, half * 0.55],
  [-36, half * 0.92],
  [-26, half],
  [46, half],
  [50, half * 0.8],
  [50, -half * 0.8],
  [46, -half],
  [-26, -half],
  [-36, -half * 0.92],
  [-44, -half * 0.55],
];

function write(name, { parts }) {
  const chunks = [];
  let offset = 0;
  const gltf = {
    asset: { version: '2.0', generator: 'build-earth-ships' },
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
    gltf.materials.push({
      pbrMetallicRoughness: {
        baseColorFactor: [...hex(color), 1],
        metallicFactor: 0,
        roughnessFactor: 0.85,
      },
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

const WHITE = '#eef0ee';
const GLASS = '#26323c';
function bridge(ship, x, width, y, decks, color = WHITE) {
  ship.box(color, x, x + 8, width, y, y + decks * 2.2);
  ship.box(
    GLASS,
    x - 0.2,
    x + 6,
    width * 1.02,
    y + decks * 2.2 - 1.9,
    y + decks * 2.2 - 0.9,
  );
  ship.box(
    color,
    x + 1,
    x + 4,
    width * 1.25,
    y + decks * 2.2,
    y + decks * 2.2 + 0.7,
  );
  ship.box(
    '#d4622c',
    x + 5,
    x + 7.5,
    width * 0.24,
    y + decks * 2.2,
    y + decks * 2.2 + 3.4,
  );
}

const cargo = builder();
cargo.solid('#7c2f2a', hull(7), -3, 0.6, 1.25);
cargo.solid('#22344a', hull(7.3), 0.6, 5, 1.03);
const boxes = [
  '#b4472f',
  '#2f6d8c',
  '#d8a23a',
  '#4d7f56',
  '#8a8f93',
  '#c9ccca',
];
for (let bay = 0; bay < 11; bay++)
  for (let lane = 0; lane < 5; lane++) {
    const high =
      1 + ((bay * 7 + lane * 5 + bay * lane) % 4) * 0.8 + (bay > 1 ? 1.6 : 0);
    const x = -36 + bay * 6 + (bay > 8 ? 9.5 : 0);
    if (x > 44) continue;
    cargo.box(
      boxes[(bay * 3 + lane * 2) % boxes.length],
      x,
      x + 5.5,
      2.5,
      5,
      5 + high * 2,
      (lane - 2) * 2.7,
    );
  }
bridge(cargo, 18.5, 12.5, 5, 6);
write('cargo', cargo);

const tanker = builder();
tanker.solid('#7c2f2a', hull(7.6), -3, 1.2, 1.2);
tanker.solid('#2b2e33', hull(7.9), 1.2, 3.8, 1.02);
tanker.solid('#8f4038', hull(7.5), 3.8, 4);
for (const z of [-1.4, 0, 1.4])
  tanker.box('#c7c3b8', -38, 32, 0.5, 4.3, 4.8, z);
for (let i = 0; i < 6; i++)
  tanker.box('#a3a6a6', -32 + i * 11, -30.5 + i * 11, 12, 4, 4.6);
tanker.box('#d8a23a', -3, -2, 0.9, 4, 11);
bridge(tanker, 36, 12, 4, 5);
write('tanker', tanker);

const passenger = builder();
passenger.solid('#1f3a5f', hull(7.2), -3, 2.4, 1.2);
passenger.solid(WHITE, hull(7.4), 2.4, 6.2, 1.02);
for (let deck = 0; deck < 5; deck++) {
  const y = 6.2 + deck * 2.3;
  passenger.box(
    WHITE,
    -33 + deck * 2.6,
    45 - deck * 1.6,
    14 - deck * 0.5,
    y,
    y + 2.1,
  );
  passenger.box(
    GLASS,
    -32.5 + deck * 2.6,
    44.5 - deck * 1.6,
    14.15 - deck * 0.5,
    y + 0.6,
    y + 1.5,
  );
}
passenger.box('#1f3a5f', 20, 29, 5, 17.7, 23);
passenger.box('#d4622c', 20.2, 28.8, 5.1, 20, 21.4);
write('passenger', passenger);
