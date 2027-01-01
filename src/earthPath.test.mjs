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

test('a flight to an aircraft ends at its height without touching the ground', () => {
  const from = at(35.5, 138.9, 200_000);
  const craft = { ...at(35.4, 138.8, 260), height: 10_000 };
  const path = createPath(from, craft);
  near(path.at(0).height, 0, 1e-6);
  near(path.at(path.length).height, 10_000, 1e-6);
  for (let i = 1; i <= 200; i++) {
    const { height, range } = path.at((path.length * i) / 200);
    // By the time the view is narrow, it must already be up there.
    assert.ok(10_000 - height < range * 1.5, `${height} at range ${range}`);
  }
});

test('bending a flight to a target that moved a little moves the view a little', () => {
  const from = at(35.5, 138.9, 200_000);
  const craft = { ...at(35.4, 138.8, 260), height: 10_000 };
  const later = { ...at(35.40008, 138.8, 260), height: 10_001 };
  const a = createPath(from, craft);
  const b = createPath(from, later);
  for (let i = 0; i <= 50; i++) {
    const one = a.at((a.length * i) / 50);
    const two = b.at((b.length * i) / 50);
    near(two.lat, one.lat, 2e-6);
    near(two.range / one.range, 1, 0.001);
  }
});
