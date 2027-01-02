/**
 * Low-altitude ambient road traffic rendered in a single draw call.
 *
 * Pulls arterial road geometry from `/api/earth/roads` (cached 24 h at the
 * edge) whenever the camera drops below 5 km, then glides warm-white headlights
 * and ruby tail-lights along both lanes at realistic speeds.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Color } = Cesium;
const { clamp } = Cesium.Math;
const SHOW_BELOW = 5_500;
const METRES_PER_DEG = 111_200;
const LANE_OFFSET_M = 3.2;

/** Deterministic pseudo-random generator for stable vehicle placement. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Measure cumulative segment lengths (metres) along a road polyline. */
export function buildRoad(road) {
  const path = road.path;
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const [lon0, lat0] = path[i - 1];
    const [lon1, lat1] = path[i];
    const cos = Math.cos(((lat0 + lat1) * Math.PI) / 360);
    cum.push(
      cum[i - 1] + Math.hypot(lat1 - lat0, (lon1 - lon0) * cos) * METRES_PER_DEG,
    );
  }
  return { ...road, cum, total: cum[cum.length - 1] };
}

/** Sample a point along a measured road with lateral lane offset (metres). */
export function sampleRoad(road, dist, dir, lateralM = LANE_OFFSET_M) {
  const d = clamp(dist, 0, road.total);
  let i = 1;
  while (i < road.cum.length - 1 && road.cum[i] < d) i += 1;
  const d0 = road.cum[i - 1];
  const d1 = road.cum[i];
  const frac = d1 > d0 ? clamp((d - d0) / (d1 - d0), 0, 1) : 0;
  const [lon0, lat0] = road.path[i - 1];
  const [lon1, lat1] = road.path[i];
  const lat = lat0 + (lat1 - lat0) * frac;
  const lon = lon0 + (lon1 - lon0) * frac;
  const cos = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const dx = (lon1 - lon0) * cos * dir;
  const dy = (lat1 - lat0) * dir;
  const len = Math.hypot(dx, dy) || 1;
  // Offset to the left lane in Japan-like or standard dual carriageway split.
  const nx = (-dy / len) * lateralM;
  const ny = (dx / len) * lateralM;
  return {
    lat: lat + ny / METRES_PER_DEG,
    lon: lon + nx / (METRES_PER_DEG * cos),
  };
}

function makeLightSprite(inner, mid, outer) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const pen = canvas.getContext('2d');
  const g = pen.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, mid);
  g.addColorStop(1, outer);
  pen.fillStyle = g;
  pen.fillRect(0, 0, 32, 32);
  return canvas;
}

const HEAD_SPRITE = makeLightSprite(
  'rgba(255,250,232,1)',
  'rgba(255,228,176,0.72)',
  'rgba(255,228,176,0)',
);
const TAIL_SPRITE = makeLightSprite(
  'rgba(255,110,90,1)',
  'rgba(255,52,40,0.75)',
  'rgba(255,40,30,0)',
);

export function createTraffic({ widget, rig, strong, draw, onStatus }) {
  const { scene, camera } = widget;
  const maxCars = strong ? 380 : 210;
  const lights = scene.primitives.add(new Cesium.BillboardCollection());
  let enabled = true;
  let nightBoost = 0;
  let cars = [];
  let fetchedAt = null;
  let busy = false;
  let ground = 0;
  let lastGroundAt = 0;
  let lastFrame = performance.now();

  function clearCars() {
    lights.removeAll();
    cars = [];
  }

  function spawn(rawRoads) {
    clearCars();
    const roads = rawRoads.map(buildRoad).filter((r) => r.total >= 120);
    if (!roads.length) {
      onStatus?.('empty', 0);
      return;
    }
    const rng = mulberry32(roads.length * 9973);
    const totalWeight = roads.reduce((s, r) => s + r.total * r.rank, 0);
    const speedByRank = { 3: 24, 2: 15, 1: 11 };

    for (const road of roads) {
      const share = Math.max(
        2,
        Math.round(((road.total * road.rank) / totalWeight) * maxCars),
      );
      for (let i = 0; i < share && cars.length < maxCars; i++) {
        const dir = road.oneway ? 1 : i % 2 === 0 ? 1 : -1;
        const speed = (speedByRank[road.rank] ?? 13) * (0.78 + rng() * 0.44);
        const dist = rng() * road.total;
        const isTail = dir < 0;
        const p = sampleRoad(road, dist, dir);
        const billboard = lights.add({
          image: isTail ? TAIL_SPRITE : HEAD_SPRITE,
          imageId: isTail ? 'car-tail' : 'car-head',
          color: Color.WHITE,
          position: Cartesian3.fromDegrees(p.lon, p.lat, ground + 4.2),
          eyeOffset: new Cartesian3(0, 0, -4),
          scale: isTail ? 0.42 : 0.48,
        });
        cars.push({ road, dir, speed, dist, isTail, billboard });
      }
    }
    onStatus?.('on', cars.length);
    draw();
  }

  async function refresh({ force = false } = {}) {
    if (!enabled || busy || document.hidden) return;
    const height = camera.positionCartographic.height;
    if (height > SHOW_BELOW) {
      if (cars.length) {
        lights.show = false;
        draw();
      }
      if (!cars.length) onStatus?.('closer');
      return;
    }
    lights.show = true;
    const center = rig.aimed() ?? rig.looking();
    const lat = (center.lat * 180) / Math.PI;
    const lon = (center.lon * 180) / Math.PI;
    const nearPrev =
      fetchedAt &&
      Math.hypot(
        fetchedAt.lat - lat,
        (fetchedAt.lon - lon) * Math.cos((lat * Math.PI) / 180),
      ) *
        METRES_PER_DEG <
        850;
    if (!force && nearPrev) return;
    busy = true;
    if (!cars.length) onStatus?.('loading');
    try {
      const response = await fetch(
        `/api/earth/roads?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`,
        { signal: AbortSignal.timeout(12_000) },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const feed = await response.json();
      if (!enabled) return;
      fetchedAt = { lat, lon };
      ground = rig.ground();
      spawn(feed.roads ?? []);
    } catch (error) {
      console.warn('[traffic]', error?.message || error);
      if (!cars.length) onStatus?.('failed');
    } finally {
      busy = false;
    }
  }

  function step() {
    if (!enabled || !cars.length || document.hidden) return;
    const height = camera.positionCartographic.height;
    if (height > SHOW_BELOW) {
      if (lights.show) {
        lights.show = false;
        draw();
      }
      return;
    }
    if (!lights.show) lights.show = true;
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (now - lastGroundAt > 1200) {
      lastGroundAt = now;
      ground = rig.ground();
    }
    const baseScale = clamp(0.36 + (1 - height / SHOW_BELOW) * 0.44, 0.3, 0.85);
    const glow = 1 + nightBoost * 0.65;
    for (const car of cars) {
      car.dist += car.speed * car.dir * dt;
      if (car.dist > car.road.total) car.dist -= car.road.total;
      else if (car.dist < 0) car.dist += car.road.total;
      const p = sampleRoad(car.road, car.dist, car.dir);
      car.billboard.position = Cartesian3.fromDegrees(
        p.lon,
        p.lat,
        ground + 4.2,
      );
      car.billboard.scale = baseScale * (car.isTail ? 0.92 : 1.05) * glow;
    }
    draw();
  }

  const stop = rig.before(step);
  camera.moveEnd.addEventListener(() => void refresh());

  return {
    refresh,
    set(on) {
      enabled = Boolean(on);
      if (!enabled) {
        clearCars();
        onStatus?.('off');
        draw();
      } else {
        void refresh({ force: true });
      }
    },
    isOn: () => enabled,
    /** Increase headlight/tail-light glow at sunset or night (0..1). */
    setNight(amount) {
      nightBoost = clamp(Number(amount) || 0, 0, 1);
    },
    count: () => cars.length,
    destroy() {
      stop();
      clearCars();
      scene.primitives.remove(lights);
    },
  };
}
