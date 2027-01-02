/**
 * Live 3D Shinkansen and commuter trains gliding along real railway polylines.
 *
 * Positions are interpolated at 60 fps between three-minute Transitous refreshes.
 * Nearby trains wear 3D GLB models; distant ones glow in their line colour.
 * Supports third-person rail chasing and a first-person cab view from the nose.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Matrix4, HeadingPitchRoll } = Cesium;
const { toRadians, clamp } = Cesium.Math;
const MODELS = { light: 22, strong: 56 };
const SMALLEST_PX = 28;
const SHOW_BELOW = 240_000;
const REFRESH_MS = 180_000;
const GRACE_MS = 45_000;
const url = (name) => `${import.meta.env.BASE_URL}models/${name}.glb`;

const METRES_PER_DEG = 111_200;

/** Precompute cumulative distances (metres) along a `[lon, lat][]` track. */
export function measureTrack(path) {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    const [lon0, lat0] = path[i - 1];
    const [lon1, lat1] = path[i];
    const cos = Math.cos(((lat0 + lat1) * Math.PI) / 360);
    const seg = Math.hypot(lat1 - lat0, (lon1 - lon0) * cos) * METRES_PER_DEG;
    cum.push(cum[i - 1] + seg);
  }
  return { cum, total: cum[cum.length - 1] };
}

/** Exact position, heading (degrees) and speed along a train's current leg. */
export function positionAlong(train, nowMs) {
  if (!train?.path || train.path.length < 2) return null;
  if (nowMs < train.dep - GRACE_MS || nowMs > train.arr + GRACE_MS) return null;
  const span = Math.max(1000, train.arr - train.dep);
  const raw = (nowMs - train.dep) / span;
  // Gentle station acceleration and braking at leg endpoints.
  const u = clamp(raw, 0, 1);
  const eased = u < 0.08 ? (u * u) / 0.16 + u * 0.5 : u > 0.92 ? 1 - ((1 - u) * (1 - u)) / 0.16 - (1 - u) * 0.5 : u;
  const track = train._track ?? (train._track = measureTrack(train.path));
  const target = track.total * clamp(eased, 0, 1);

  let i = 1;
  while (i < track.cum.length - 1 && track.cum[i] < target) i += 1;
  const d0 = track.cum[i - 1];
  const d1 = track.cum[i];
  const frac = d1 > d0 ? clamp((target - d0) / (d1 - d0), 0, 1) : 0;
  const [lon0, lat0] = train.path[i - 1];
  const [lon1, lat1] = train.path[i];
  const lat = lat0 + (lat1 - lat0) * frac;
  const lon = lon0 + (lon1 - lon0) * frac;
  const cos = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const east = (lon1 - lon0) * cos;
  const north = lat1 - lat0;
  const heading = ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
  const avgKmh = (track.total / (span / 1000)) * 3.6;
  const dwelling = raw < 0 || raw > 1;
  const speedKmh = dwelling
    ? 0
    : Math.round(
        avgKmh * (u < 0.06 ? u / 0.06 : u > 0.94 ? (1 - u) / 0.06 : 1),
      );
  return { lat, lon, heading, speedKmh, progress: u, dwelling };
}

const TRAIN_DOT = (() => {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const pen = canvas.getContext('2d');
  const glow = pen.createRadialGradient(16, 16, 2, 16, 16, 14);
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.45, 'rgba(255,255,255,0.9)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 32, 32);
  return canvas;
})();

export function createTrains({ widget, rig, strong, draw, onStatus }) {
  const { scene, camera, canvas } = widget;
  const most = strong ? MODELS.strong : MODELS.light;
  const lights = scene.primitives.add(new Cesium.BillboardCollection());
  const items = new Map();
  const loading = new Set();
  let enabled = true;
  let chosen = null;
  let ground = 0;
  let lastFetch = 0;
  let fetchedAt = 0;
  let fetchedBox = null;
  let busy = false;
  let lastSort = 0;
  let lastSlow = 0;
  let lastFloor = 0;
  let turn = 0;

  function viewBox() {
    const { lat, lon, range } = rig.looking();
    const latDeg = (lat * 180) / Math.PI;
    const lonDeg = (lon * 180) / Math.PI;
    const halfLat = clamp((range / 111_200) * 0.9, 0.14, 0.9);
    const halfLon = clamp(
      halfLat / Math.max(0.2, Math.cos(lat)),
      0.16,
      1.1,
    );
    return {
      lat: latDeg,
      lon: lonDeg,
      south: latDeg - halfLat,
      west: lonDeg - halfLon,
      north: latDeg + halfLat,
      east: lonDeg + halfLon,
    };
  }

  function dropModel(entry) {
    if (entry.model) scene.primitives.remove(entry.model);
    entry.model = null;
  }

  function remove(entry) {
    lights.remove(entry.light);
    dropModel(entry);
  }

  function clearAll() {
    for (const entry of items.values()) remove(entry);
    items.clear();
  }

  function colorFor(train) {
    if (train.color) return train.color;
    return train.kind === 'shinkansen' ? '#58c4ff' : '#7ae582';
  }

  function ingest(list, at) {
    fetchedAt = at;
    const keep = new Set();
    for (const train of list) {
      keep.add(train.id);
      const existing = items.get(train.id);
      const idPayload = { kind: 'train', train, at };
      if (existing) {
        existing.train = train;
        existing.light.id = idPayload;
        if (existing.model) existing.model.id = idPayload;
        continue;
      }
      const pos = positionAlong(train, Date.now());
      if (!pos) continue;
      items.set(train.id, {
        id: train.id,
        train,
        floor: undefined,
        spot: null,
        position: Cartesian3.fromDegrees(pos.lon, pos.lat, ground + 2),
        facing: pos.heading,
        model: null,
        wantsModel: false,
        light: lights.add({
          image: TRAIN_DOT,
          imageId: 'train-dot',
          color: Cesium.Color.fromCssColorString(colorFor(train)),
          position: Cartesian3.fromDegrees(pos.lon, pos.lat, ground + 6),
          scale: train.kind === 'shinkansen' ? 0.42 : 0.28,
          id: idPayload,
        }),
      });
    }
    for (const [id, entry] of items) {
      if (!keep.has(id) && id !== chosen) {
        remove(entry);
        items.delete(id);
      }
    }
    lastSort = 0;
    onStatus?.(items.size ? 'on' : 'empty', items.size);
    draw();
  }

  async function refresh({ force = false } = {}) {
    if (!enabled || busy || document.hidden) return;
    const height = camera.positionCartographic.height;
    if (height > SHOW_BELOW) {
      if (!items.size) onStatus?.('closer');
      return;
    }
    const box = viewBox();
    const fresh = Date.now() - lastFetch < REFRESH_MS;
    const nearPrev =
      fetchedBox &&
      Math.abs(fetchedBox.lat - box.lat) < 0.16 &&
      Math.abs(fetchedBox.lon - box.lon) < 0.2;
    if (!force && fresh && nearPrev) return;
    busy = true;
    if (!items.size) onStatus?.('loading');
    try {
      const query = new URLSearchParams({
        south: box.south.toFixed(3),
        west: box.west.toFixed(3),
        north: box.north.toFixed(3),
        east: box.east.toFixed(3),
      });
      const response = await fetch(`/api/earth/trains?${query}`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const feed = await response.json();
      if (!enabled) return;
      fetchedBox = box;
      lastFetch = Date.now();
      ingest(feed.trains ?? [], feed.at ?? Date.now());
    } catch (error) {
      console.warn('[trains]', error?.message || error);
      onStatus?.('failed');
    } finally {
      busy = false;
    }
  }

  async function giveModel(entry) {
    const name = entry.train.kind === 'shinkansen' ? 'shinkansen' : 'train';
    loading.add(entry.id);
    try {
      const model = await Cesium.Model.fromGltfAsync({
        url: url(name),
        id: entry.light.id,
        modelMatrix: Matrix4.IDENTITY,
        minimumPixelSize: SMALLEST_PX,
        environmentMapOptions: { enabled: false },
        incrementallyLoadTextures: false,
      });
      if (!entry.wantsModel || !enabled) return model.destroy();
      entry.model = scene.primitives.add(model);
      place(entry, Date.now());
      pose(entry);
      draw();
    } catch (error) {
      console.warn('[trains] model', name, error?.message || error);
    } finally {
      loading.delete(entry.id);
    }
  }

  function place(entry, now) {
    const pos = positionAlong(entry.train, now);
    if (!pos) return false;
    const floor = entry.floor ?? ground;
    // Slight clearance above rough photogrammetry rails and viaducts.
    const height = floor + 2.6;
    entry.facing = pos.heading;
    entry.spot = {
      lat: pos.lat,
      lon: pos.lon,
      altitudeM: height,
      heading: pos.heading,
      speedKmh: pos.speedKmh,
      dwelling: pos.dwelling,
      kind: 'train',
      train: entry.train,
    };
    entry.position = Cartesian3.fromDegrees(pos.lon, pos.lat, height);
    return true;
  }

  function pose(entry) {
    const frame = Cesium.Transforms.headingPitchRollToFixedFrame(
      entry.position,
      new HeadingPitchRoll(toRadians(entry.facing + 180), 0, 0),
      Cesium.Ellipsoid.WGS84,
      Cesium.Transforms.eastNorthUpToFixedFrame,
      new Matrix4(),
    );
    entry.model.modelMatrix = frame;
  }

  function cast() {
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const near = camera.positionCartographic.height < 60_000;
    const all = [];
    for (const entry of items.values()) {
      if (!entry.spot) continue;
      const at = Cesium.SceneTransforms.worldToWindowCoordinates(
        scene,
        entry.position,
      );
      const off = at
        ? Math.hypot(at.x - middle.x, at.y - middle.y)
        : Infinity;
      entry.off =
        entry.id === chosen ? -1 : off > canvas.clientWidth ? Infinity : off;
      all.push(entry);
    }
    all.sort((a, b) => a.off - b.off);
    all.forEach((entry, index) => {
      entry.wantsModel =
        enabled && near && index < most && entry.off < Infinity;
      if (entry.wantsModel && !entry.model && !loading.has(entry.id))
        void giveModel(entry);
      else if (!entry.wantsModel && entry.model) dropModel(entry);
      entry.light.show = enabled && (!entry.model || entry.train.kind === 'shinkansen');
      entry.light.scale = entry.model ? 0.24 : entry.train.kind === 'shinkansen' ? 0.48 : 0.34;
    });
  }

  function feelGround(now) {
    if (now - lastFloor < 180) return;
    lastFloor = now;
    const visible = [];
    for (const entry of items.values()) {
      if (
        entry.model &&
        entry.spot &&
        Cartesian3.distance(entry.position, camera.positionWC) < 10_000
      )
        visible.push(entry);
    }
    if (!visible.length) return;
    const first = visible.find((e) => e.id === chosen);
    const picked = first && turn % 2 ? first : visible[(turn >> 1) % visible.length];
    turn += 1;
    const h = rig.groundAt(
      toRadians(picked.spot.lat),
      toRadians(picked.spot.lon),
    );
    if (h !== undefined) picked.floor = h;
  }

  function step() {
    if (!enabled || document.hidden || !items.size) return;
    const now = Date.now();
    const height = camera.positionCartographic.height;
    const close = height < 25_000;
    if (!close && now - lastSlow < 200) return;
    lastSlow = now;
    for (const entry of items.values()) {
      const alive = place(entry, now);
      if (!alive) {
        entry.light.show = false;
        if (entry.model) entry.model.show = false;
        continue;
      }
      entry.light.position = entry.position;
      if (entry.model) {
        entry.model.show = true;
        pose(entry);
      }
    }
    feelGround(now);
    if (now - lastSort > 650) {
      lastSort = now;
      ground = rig.ground();
      cast();
    }
    draw();
  }

  const stop = rig.before(step);
  camera.moveEnd.addEventListener(() => void refresh());
  const timer = setInterval(() => void refresh(), 30_000);

  return {
    refresh,
    set(on) {
      enabled = Boolean(on);
      if (!enabled) {
        clearAll();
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
      const entry = items.get(id);
      if (!entry?.spot) return null;
      return { ...entry.spot, id: entry.id, fetchedAt };
    },
    nameOf(id) {
      return items.get(id)?.train.name ?? null;
    },
    count() {
      return {
        all: items.size,
        models: [...items.values()].filter((e) => e.model).length,
      };
    },
    destroy() {
      stop();
      clearInterval(timer);
      clearAll();
      scene.primitives.remove(lights);
    },
  };
}
