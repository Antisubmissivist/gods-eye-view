/**
 * Low-altitude city road traffic: real 3D buses & cars close up + light streams.
 *
 * Pulls arterial road geometry from `/api/earth/roads` (cached 24 h at the
 * edge and persisted locally by sw.js). Vehicles near the camera wear real 3D
 * GLB models (city buses & sedans) oriented smoothly along each street curve;
 * distant traffic stays in a single BillboardCollection draw call.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Color, Matrix4, HeadingPitchRoll } = Cesium;
const { clamp, toRadians } = Cesium.Math;
const SHOW_BELOW = 7_500;
const MODELS_BELOW = 3_600;
const METRES_PER_DEG = 111_200;
const LANE_OFFSET_M = 3.2;
const modelUrl = (name) => `${import.meta.env.BASE_URL}models/${name}.glb`;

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
      cum[i - 1] +
        Math.hypot(lat1 - lat0, (lon1 - lon0) * cos) * METRES_PER_DEG,
    );
  }
  return { ...road, cum, total: cum[cum.length - 1] };
}

/** Sample position and travel heading (degrees) along a road with lane offset. */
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
  const heading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  const nx = (-dy / len) * lateralM;
  const ny = (dx / len) * lateralM;
  return {
    lat: lat + ny / METRES_PER_DEG,
    lon: lon + nx / (METRES_PER_DEG * cos),
    heading,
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

export function createTraffic({
  widget,
  rig,
  mobile,
  strong,
  draw,
  onStatus,
  onRoads,
}) {
  const { scene, camera, canvas } = widget;
  const maxCars = mobile ? 75 : strong ? 340 : 190;
  const maxModels = mobile ? 10 : strong ? 44 : 24;
  const lights = scene.primitives.add(new Cesium.BillboardCollection());
  const loading = new Set();
  let enabled = true;
  let flatGround = false;
  let nightBoost = 0;
  let cars = [];
  let chosen = null;
  let fetchedAt = null;
  let busy = false;
  let retryTimer = null;
  let retries = 0;
  let ground = 0;
  let lastGroundAt = 0;
  let lastFloorAt = 0;
  let floorTurn = 0;
  let lastSort = 0;
  let lastFrame = performance.now();

  function dropModel(car) {
    if (car.model) scene.primitives.remove(car.model);
    car.model = null;
  }

  function clearCars() {
    for (const car of cars) dropModel(car);
    lights.removeAll();
    cars = [];
  }

  function poseCar(car) {
    const base = flatGround ? 0.45 : (car.floor ?? ground) + 0.35;
    const pos = Cartesian3.fromDegrees(car.lon, car.lat, base);
    car.model.modelMatrix = Cesium.Transforms.headingPitchRollToFixedFrame(
      pos,
      new HeadingPitchRoll(toRadians(car.heading + 180), 0, 0),
      Cesium.Ellipsoid.WGS84,
      Cesium.Transforms.eastNorthUpToFixedFrame,
      new Matrix4(),
    );
  }

  async function giveModel(car) {
    loading.add(car.id);
    try {
      const model = await Cesium.Model.fromGltfAsync({
        url: modelUrl(car.kind),
        id: car.pickId,
        modelMatrix: Matrix4.IDENTITY,
        minimumPixelSize: car.kind === 'bus' ? 30 : 18,
        environmentMapOptions: { enabled: false },
        incrementallyLoadTextures: false,
      });
      if (!car.wantsModel || !enabled) return model.destroy();
      car.model = scene.primitives.add(model);
      poseCar(car);
      draw();
    } catch (error) {
      console.warn('[traffic] model', car.kind, error?.message || error);
    } finally {
      loading.delete(car.id);
    }
  }

  function castModels() {
    const height = camera.positionCartographic.height;
    const near = enabled && height < MODELS_BELOW;
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    for (const car of cars) {
      if (!near) {
        car.off = Infinity;
        continue;
      }
      const at = Cesium.SceneTransforms.worldToWindowCoordinates(
        scene,
        car.billboard.position,
      );
      car.off =
        car.id === chosen
          ? -1
          : at
            ? Math.hypot(at.x - middle.x, at.y - middle.y)
            : Infinity;
    }
    const ranked = [...cars].sort((a, b) => {
      if (a.id === chosen) return -1;
      if (b.id === chosen) return 1;
      // Prioritize city buses slightly so they are always visible on avenues.
      const bonusA = a.kind === 'bus' ? -80 : 0;
      const bonusB = b.kind === 'bus' ? -80 : 0;
      return a.off + bonusA - (b.off + bonusB);
    });
    ranked.forEach((car, index) => {
      car.wantsModel =
        car.id === chosen ||
        (near && index < maxModels && car.off < canvas.clientWidth * 0.7);
      if (car.wantsModel && !car.model && !loading.has(car.id))
        void giveModel(car);
      else if (!car.wantsModel && car.model) dropModel(car);
      car.billboard.show = enabled && (!car.model || nightBoost > 0.35);
    });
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
    const speedByRank = { 3: 22, 2: 14, 1: 10 };

    for (const road of roads) {
      const share = Math.max(
        2,
        Math.round(((road.total * road.rank) / totalWeight) * maxCars),
      );
      for (let i = 0; i < share && cars.length < maxCars; i++) {
        const dir = road.oneway ? 1 : i % 2 === 0 ? 1 : -1;
        // Put visible Japanese green-white city buses on every arterial & bus avenue.
        const isBus =
          road.rank === 1 ? i % 2 === 0 : road.rank === 2 && i % 3 === 0;
        const speed =
          (speedByRank[road.rank] ?? 12) *
          (isBus ? 0.72 : 0.8 + rng() * 0.42);
        const dist = rng() * road.total;
        const isTail = dir < 0;
        const p = sampleRoad(road, dist, dir);
        const id = `v-${cars.length}`;
        const kind = isBus ? 'bus' : 'car';
        const pickId = {
          kind: 'traffic',
          vehicle: {
            id,
            kind,
            roadName: road.name || null,
            speedKmh: Math.round(speed * 3.6),
          },
          at: Date.now(),
        };
        const billboard = lights.add({
          image: isTail ? TAIL_SPRITE : HEAD_SPRITE,
          imageId: isTail ? 'car-tail' : 'car-head',
          color: Color.WHITE,
          position: Cartesian3.fromDegrees(p.lon, p.lat, ground + 4.0),
          eyeOffset: new Cartesian3(0, 0, -4),
          scale: isTail ? 0.4 : 0.46,
          id: pickId,
        });
        cars.push({
          id,
          kind,
          pickId,
          road,
          dir,
          speed,
          dist,
          lat: p.lat,
          lon: p.lon,
          heading: p.heading,
          isTail,
          billboard,
          model: null,
          wantsModel: false,
          off: Infinity,
        });
      }
    }
    lastSort = 0;
    onRoads?.(roads, ground);
    onStatus?.('on', cars.length);
    draw();
  }

  async function refresh({ force = false } = {}) {
    if (!enabled || busy || document.hidden) return;
    if (!force && rig.moving) return;
    const height = camera.positionCartographic.height;
    if (height > SHOW_BELOW) {
      if (cars.length) {
        lights.show = false;
        for (const car of cars) if (car.model) car.model.show = false;
        draw();
      }
      if (!cars.length) onStatus?.('closer');
      return;
    }
    lights.show = true;
    const center = rig.looking();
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
    clearTimeout(retryTimer);
    if (!cars.length) onStatus?.('loading');
    try {
      const response = await fetch(
        `/api/earth/roads?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const feed = await response.json();
      if (!enabled) return;
      retries = 0;
      fetchedAt = { lat, lon };
      ground = rig.ground();
      spawn(feed.roads ?? []);
    } catch (error) {
      console.warn('[traffic]', error?.message || error);
      if (!cars.length) onStatus?.('failed');
      if (enabled && retries < 2) {
        retries += 1;
        retryTimer = setTimeout(() => void refresh({ force: true }), 2400);
      }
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
        for (const car of cars) if (car.model) car.model.show = false;
        draw();
      }
      return;
    }
    if (!lights.show) lights.show = true;
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (now - lastGroundAt > 1000) {
      lastGroundAt = now;
      ground = rig.ground();
    }
    const baseScale = clamp(
      0.34 + (1 - height / SHOW_BELOW) * 0.42,
      0.28,
      0.8,
    );
    const glow = 1 + nightBoost * 0.65;
    for (const car of cars) {
      car.dist += car.speed * car.dir * dt;
      if (car.dist > car.road.total) car.dist -= car.road.total;
      else if (car.dist < 0) car.dist += car.road.total;
      const p = sampleRoad(car.road, car.dist, car.dir);
      car.lat = p.lat;
      car.lon = p.lon;
      car.heading = p.heading;
      car.billboard.position = Cartesian3.fromDegrees(
        p.lon,
        p.lat,
        flatGround ? 1.8 : ground + 4.0,
      );
      car.billboard.scale = baseScale * (car.isTail ? 0.9 : 1.05) * glow;
      if (car.model) {
        car.model.show = true;
        poseCar(car);
      }
    }
    if (!flatGround) {
      const tracked = chosen && cars.find((c) => c.id === chosen);
      if (tracked && now - (tracked.floorAt ?? 0) > 220) {
        tracked.floorAt = now;
        const h = rig.groundAt(toRadians(tracked.lat), toRadians(tracked.lon));
        if (h !== undefined)
          tracked.floor =
            tracked.floor === undefined
              ? h
              : tracked.floor + (h - tracked.floor) * 0.4;
      }
      if (now - lastFloorAt > 450) {
        lastFloorAt = now;
        const modeled = cars.filter((c) => c.model && c.id !== chosen);
        if (modeled.length) {
          const c = modeled[floorTurn++ % modeled.length];
          const h = rig.groundAt(toRadians(c.lat), toRadians(c.lon));
          if (h !== undefined)
            c.floor = c.floor === undefined ? h : c.floor + (h - c.floor) * 0.45;
        }
      }
    }
    if (now - lastSort > 800) {
      lastSort = now;
      castModels();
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
    choose(id) {
      chosen = id;
      lastSort = 0;
      draw();
    },
    find(id) {
      const car = cars.find((c) => c.id === id);
      if (!car) return null;
      const base = flatGround ? 0.45 : (car.floor ?? ground) + 0.35;
      return {
        id: car.id,
        lat: car.lat,
        lon: car.lon,
        altitudeM: base,
        heading: car.heading,
        speedKmh: Math.round(car.speed * 3.6),
        kind: 'traffic',
        vehicleType: car.kind,
        roadName: car.road.name || null,
      };
    },
    nameOf(id) {
      const car = cars.find((c) => c.id === id);
      if (!car) return null;
      return car.road.name || (car.kind === 'bus' ? 'City Bus' : 'City Vehicle');
    },
    setFlatGround(on) {
      flatGround = Boolean(on);
    },
    setNight(amount) {
      nightBoost = clamp(Number(amount) || 0, 0, 1);
    },
    count: () => cars.length,
    models: () => cars.filter((c) => c.model).length,
    destroy() {
      clearTimeout(retryTimer);
      stop();
      clearCars();
      scene.primitives.remove(lights);
    },
  };
}
