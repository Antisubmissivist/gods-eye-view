/**
 * Shrink the bundled maps of cables, data centres and dams for the Earth page:
 * outlines become one point each, and cable curves keep only the bends one can
 * see. Run again after the files in src/data/local_data change.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'src', 'data', 'local_data');
const target = path.join(root, 'earth', 'public', 'data');
fs.mkdirSync(target, { recursive: true });
const write = (name, value) => {
  const file = path.join(target, name);
  fs.writeFileSync(file, JSON.stringify(value));
  console.log(
    name,
    value.length,
    `${Math.round(fs.statSync(file).size / 1024)} KB`,
  );
};
const round = (value, digits) => Number(value.toFixed(digits));

function middle(geometry) {
  const points = [];
  const walk = (value) =>
    typeof value[0] === 'number' ? points.push(value) : value.forEach(walk);
  walk(geometry.coordinates);
  const at = (index) =>
    points.reduce((sum, point) => sum + point[index], 0) / points.length;
  return [round(at(0), 4), round(at(1), 4)];
}

function pointsFrom(file, describe) {
  return fs
    .readFileSync(path.join(source, file), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .map(({ geometry, properties }) => [
      ...middle(geometry),
      ...describe(properties.tags ?? properties),
    ]);
}
write(
  'datacenters.json',
  pointsFrom('datacenters/datacenters.geojsonl', (tags) => [
    tags.name ?? tags.operator ?? '',
    tags.operator && tags.operator !== tags.name ? tags.operator : '',
  ]),
);
write(
  'dams.json',
  pointsFrom('dams/dams.geojsonl', (tags) => [
    tags.name ?? tags['name:en'] ?? '',
    tags.operator ?? '',
  ]),
);

/** Douglas-Peucker: drop points closer than `limit` degrees to the line. */
function simplify(points, limit) {
  if (points.length < 3) return points;
  const [a, b] = [points[0], points.at(-1)];
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-9;
  let far = 0;
  let split = 0;
  points.forEach((p, i) => {
    const off =
      Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) /
      length;
    if (off > far) [far, split] = [off, i];
  });
  if (far <= limit) return [a, b];
  return [
    ...simplify(points.slice(0, split + 1), limit).slice(0, -1),
    ...simplify(points.slice(split), limit),
  ];
}
const cables = JSON.parse(
  fs.readFileSync(
    path.join(source, 'telegeography_submarine_cables', 'cable-geo.json'),
    'utf8',
  ),
);
write(
  'cables.json',
  cables.features.map(({ properties, geometry }) => [
    properties.name,
    geometry.coordinates.map((line) =>
      simplify(line, 0.04).map(([lon, lat]) => [round(lon, 2), round(lat, 2)]),
    ),
  ]),
);
