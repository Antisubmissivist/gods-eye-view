/**
 * Live 3D Shinkansen and commuter trains gliding along real railway polylines.
 *
 * Only shown when zoomed in (< 90 km) so space views stay clean. Stitches
 * consecutive station legs smoothly and hides expired/parked trains so every
 * clickable Shinkansen or commuter train is genuinely in motion.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Matrix4, HeadingPitchRoll } = Cesium;
const { toRadians, clamp } = Cesium.Math;
const MODELS = { mobile: 8, light: 24, strong: 60 };
const SMALLEST_PX = 28;
const SHOW_BELOW = 90_000;
const REFRESH_MS = 180_000;
const GRACE_MS = 20_000;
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

function positionOnLeg(leg, nowMs) {
  if (!leg?.path || leg.path.length < 2) return null;
  if (nowMs < leg.dep - GRACE_MS || nowMs > leg.arr + GRACE_MS) return null;
  const span = Math.max(1000, leg.arr - leg.dep);
  const raw = (nowMs - leg.dep) / span;
  const u = clamp(raw, 0, 1);
  const track = leg._track ?? (leg._track = measureTrack(leg.path));
  if (track.total < 80) return null;
  const target = track.total * u;

  let i = 1;
  while (i < track.cum.length - 1 && track.cum[i] < target) i += 1;
  const d0 = track.cum[i - 1];
  const d1 = track.cum[i];
  const frac = d1 > d0 ? clamp((target - d0) / (d1 - d0), 0, 1) : 0;
  const [lon0, lat0] = leg.path[i - 1];
  const [lon1, lat1] = leg.path[i];
  const lat = lat0 + (lat1 - lat0) * frac;
  const lon = lon0 + (lon1 - lon0) * frac;
  const cos = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
  const east = (lon1 - lon0) * cos;
  const north = lat1 - lat0;
  const heading = ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360;
  const avgKmh = (track.total / (span / 1000)) * 3.6;
  const dwelling = raw < 0 || raw > 1;
  const speedKmh = dwelling ? 0 : Math.round(avgKmh);
  return {
    lat,
    lon,
    heading,
    speedKmh,
    progress: u,
    dwelling,
    from: leg.from,
    to: leg.to,
  };
}

/** Exact position, heading (degrees) and speed along a single or multi-leg train. */
export function positionAlong(train, nowMs) {
  if (!train) return null;
  if (Array.isArray(train.legs) && train.legs.length) {
    // Prefer the leg actively running right now.
    const active = train.legs.find((l) => l.dep <= nowMs && nowMs <= l.arr);
    if (active) return positionOnLeg(active, nowMs);
    // Otherwise bridge a short station dwell between consecutive legs.
    const upcoming = train.legs.find(
      (l) => nowMs >= l.dep - GRACE_MS && nowMs <= l.arr,
    );
    if (upcoming) return positionOnLeg(upcoming, nowMs);
    return null;
  }
  return positionOnLeg(train, nowMs);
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

export function createTrains({ widget, rig, mobile, strong, draw, onStatus }) {
  const { scene, camera, canvas } = widget;
  const most = mobile ? MODELS.mobile : strong ? MODELS.strong : MODELS.light;
  const lights = scene.primitives.add(new Cesium.BillboardCollection());
  const items = new Map();
  const loading = new Set();
  let enabled = true;
  let flatGround = false;
  let chosen = null;
  let ground = 0;
  let lastFetch = 0;
  let fetchedAt = 0;
  let fetchedBox = null;
  let busy = false;
  let lastSort = 0;
  let lastFloor = 0;
  let turn = 0;

  function viewBox() {
    const { lat, lon, range } = rig.looking();
    const latDeg = (lat * 180) / Math.PI;
    const lonDeg = (lon * 180) / Math.PI;
    const halfLat = clamp((range / 111_200) * 0.9, 0.14, 0.75);
    const halfLon = clamp(halfLat / Math.max(0.2, Math.cos(lat)), 0.16, 0.9);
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

  function hideAll() {
    for (const entry of items.values()) {
      entry.light.show = false;
      if (entry.model) entry.model.show = false;
    }
  }

  function colorFor(train) {
    if (train.color) return train.color;
    if (train.kind === 'shinkansen') return '#58c4ff';
    if (train.kind === 'bus') return '#a3e635';
    return '#7ae582';
  }

  function ingest(list, at) {
    fetchedAt = at;
    const now = Date.now();
    const keep = new Set();
    for (const train of list) {
      const pos = positionAlong(train, now);
      if (!pos) continue;
      keep.add(train.id);
      const existing = items.get(train.id);
      const idPayload = { kind: 'train', train, at };
      if (existing) {
        existing.train = train;
        existing.light.id = idPayload;
        if (existing.model) existing.model.id = idPayload;
        continue;
      }
      items.set(train.id, {
        id: train.id,
        train,
        floor: undefined,
        spot: null,
        position: Cartesian3.fromDegrees(pos.lon, pos.lat, ground + 2.6),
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
      hideAll();
      if (!items.size) onStatus?.('closer');
      return;
    }
    const box = viewBox();
    const fresh = Date.now() - lastFetch < REFRESH_MS;
    const nearPrev =
      fetchedBox &&
      Math.abs(fetchedBox.lat - box.lat) < 0.14 &&
      Math.abs(fetchedBox.lon - box.lon) < 0.18;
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
    const name =
      entry.train.kind === 'shinkansen'
        ? 'shinkansen'
        : entry.train.kind === 'bus'
          ? 'bus'
          : 'train';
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
    const floor = flatGround ? 0 : (entry.floor ?? ground);
    // Keep wheels right on the rail top instead of hovering above treetops.
    const height = flatGround ? 0.55 : floor + 0.35;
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
    const near = camera.positionCartographic.height < 45_000;
    const all = [];
    for (const entry of items.values()) {
      if (!entry.spot || entry.spot.dwelling) continue;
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
      entry.light.show =
        enabled && (!entry.model || entry.train.kind === 'shinkansen');
      entry.light.scale = entry.model
        ? 0.24
        : entry.train.kind === 'shinkansen'
          ? 0.44
          : 0.3;
    });
  }

  function feelGround(now) {
    // Sample the actively tracked train smoothly (220 ms) while using rig's
    // spatial floor cache so tracks stay glued with zero GPU frame stalls.
    const tracked = chosen && items.get(chosen);
    if (tracked?.spot && now - (tracked.floorAt ?? 0) > 220) {
      tracked.floorAt = now;
      const h = rig.groundAt(
        toRadians(tracked.spot.lat),
        toRadians(tracked.spot.lon),
      );
      if (h !== undefined) {
        tracked.floor =
          tracked.floor === undefined
            ? h
            : tracked.floor + (h - tracked.floor) * 0.4;
      }
    }
    if (now - lastFloor < 450) return;
    lastFloor = now;
    const visible = [];
    for (const entry of items.values()) {
      if (
        entry.model &&
        entry.spot &&
        entry.id !== chosen &&
        Cartesian3.distance(entry.position, camera.positionWC) < 10_000
      )
        visible.push(entry);
    }
    if (!visible.length) return;
    const picked = visible[turn++ % visible.length];
    const h = rig.groundAt(
      toRadians(picked.spot.lat),
      toRadians(picked.spot.lon),
    );
    if (h !== undefined) {
      picked.floor =
        picked.floor === undefined ? h : picked.floor + (h - picked.floor) * 0.5;
    }
  }

  function step() {
    if (!enabled || document.hidden || !items.size) return;
    const height = camera.positionCartographic.height;
    if (height > SHOW_BELOW) {
      hideAll();
      return;
    }
    const now = Date.now();
    for (const entry of items.values()) {
      const alive = place(entry, now);
      // Hide parked or expired trains unless actively followed.
      if (!alive || (entry.spot.dwelling && entry.id !== chosen)) {
        entry.light.show = false;
        if (entry.model) entry.model.show = false;
        continue;
      }
      entry.light.position = entry.position;
      if (entry.model) {
        entry.model.show = true;
        pose(entry);
      } else {
        entry.light.show = true;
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
  const timer = setInterval(() => void refresh(), 25_000);

  return {
    refresh,
    inject(train, at = Date.now()) {
      if (!train?.id) return null;
      enabled = true;
      ingest([train], at);
      const entry = items.get(train.id);
      if (entry) {
        place(entry, Date.now());
        chosen = train.id;
        lastSort = 0;
        cast();
        draw();
      }
      return this.find(train.id);
    },
    setFlatGround(on) {
      flatGround = Boolean(on);
    },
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
      const moving = [...items.values()].filter(
        (e) => e.spot && !e.spot.dwelling,
      );
      return {
        all: moving.length,
        models: moving.filter((e) => e.model).length,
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
