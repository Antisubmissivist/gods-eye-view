import assert from 'node:assert/strict';
import test from 'node:test';
import { createPath } from '../earth/src/path.js';

const rad = Math.PI / 180;
const at = (lat, lon, range) => ({ lat: lat * rad, lon: lon * rad, range });
const near = (a, b, within) =>
  assert.ok(Math.abs(a - b) <= within, `${a} is not near ${b}`);

test('a flight starts and ends exactly where it should', () => {
  for (const [from, to] of [
    [at(18, 135, 1e7), at(35.66, 139.75, 1500)],
    [at(35.66, 139.75, 1500), at(51.5, -0.12, 1500)],
    [at(10, 179, 5000), at(10, -179, 8e6)],
    [at(5, 5, 9000), at(5, 5, 400)],
  ]) {
    const path = createPath(from, to);
    for (const [s, end] of [
      [0, from],
      [path.length, to],
    ]) {
      const point = path.at(s);
      near(point.lat, end.lat, 1e-6);
      near(Math.cos(point.lon - end.lon), 1, 1e-9);
      near(point.range / end.range, 1, 1e-6);
    }
  }
});

test('a dive never rises, and a long hop does', () => {
  const dive = createPath(at(18, 135, 1e7), at(35.66, 139.75, 1500));
  let previous = Infinity;
  for (let i = 0; i <= 200; i++) {
    const { range } = dive.at((dive.length * i) / 200);
    assert.ok(range <= previous * 1.0001);
    previous = range;
  }
  const hop = createPath(at(35.66, 139.75, 1500), at(51.5, -0.12, 1500));
  assert.ok(hop.at(hop.length / 2).range > 1e6);
});
