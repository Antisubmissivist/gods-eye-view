/** Satellites where they are now, from their published orbits. */
import * as Cesium from 'cesium';
import { eciToEcf, gstime, propagate, twoline2satrec } from 'satellite.js';

const GROUPS = [
  'stations',
  'visual',
  'gps-ops',
  'galileo',
  'glo-ops',
  'geo',
  'starlink',
];
/** Everyone gets a new position within this many steps of 250 ms. */
const SLICES = 24;

function parse(text, group) {
  const rows = text.split(/\r?\n/);
  const found = [];
  for (let i = 0; i + 2 < rows.length; i += 3) {
    const [name, one, two] = rows.slice(i, i + 3);
    if (!one?.startsWith('1 ') || !two?.startsWith('2 ')) {
      i -= 2;
      continue;
    }
    found.push({ name: name.trim(), group, orbit: twoline2satrec(one, two) });
  }
  return found;
}

export async function createOrbits({ scene, draw, color }) {
  const texts = await Promise.allSettled(
    GROUPS.map(async (group) => {
      const response = await fetch(`/api/celestrak/${group}`);
      if (!response.ok) throw new Error(`${group} ${response.status}`);
      return parse(await response.text(), group);
    }),
  );
  const seen = new Map();
  for (const text of texts)
    for (const one of text.value ?? [])
      if (!seen.has(one.orbit.satnum)) seen.set(one.orbit.satnum, one);
  if (!seen.size) throw new Error('no orbits');

  const points = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const base = Cesium.Color.fromCssColorString(color);
  const at = new Cesium.Cartesian3();
  function locate(one, now, sidereal) {
    const state = propagate(one.orbit, now);
    if (!state?.position || Number.isNaN(state.position.x)) return false;
    const { x, y, z } = eciToEcf(state.position, sidereal);
    Cesium.Cartesian3.fromElements(x * 1000, y * 1000, z * 1000, at);
    return true;
  }
  const fleet = [];
  const start = new Date();
  for (const one of seen.values()) {
    if (!locate(one, start, gstime(start))) continue;
    const special = one.group === 'stations';
    one.point = points.add({
      position: at,
      pixelSize: special ? 6 : one.group === 'starlink' ? 1.6 : 3,
      color: special
        ? Cesium.Color.WHITE
        : base.withAlpha(one.group === 'starlink' ? 0.55 : 0.9),
      id: {
        kind: 'orbit',
        name: one.name,
        group: one.group,
        satnum: one.orbit.satnum,
      },
    });
    fleet.push(one);
  }
  let slice = 0;
  const timer = setInterval(() => {
    if (document.hidden) return;
    const now = new Date();
    const sidereal = gstime(now);
    for (let i = slice; i < fleet.length; i += SLICES)
      if (locate(fleet[i], now, sidereal)) fleet[i].point.position = at;
    slice = (slice + 1) % SLICES;
    draw();
  }, 250);
  draw();
  return {
    count: fleet.length,
    destroy() {
      clearInterval(timer);
      scene.primitives.remove(points);
      draw();
    },
  };
}
