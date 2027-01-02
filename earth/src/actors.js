/**
 * Things that move through the world as solid objects: aircraft, ships and
 * rockets, at their real size, height and heading.
 *
 * Drawing a few hundred detailed models would stall a laptop, so the ones
 * nearest to the middle of the view are models and the rest are small lights.
 * A model never shrinks below a readable size, whatever the distance.
 */
import * as Cesium from 'cesium';
import { createRocket } from './rocket.js';

const { Cartesian3, Matrix4, HeadingPitchRoll } = Cesium;
const { toRadians, clamp } = Cesium.Math;
const MODELS = { mobile: 6, light: 16, strong: 90 };
const SMALLEST_PX = 34;
/** A new report is never jumped to; catching up may cost this much speed. */
const CATCH_UP = 0.25;
const TURN_SECONDS = 2.5;
/** Beyond this nobody sees whether wheels touch the runway. */
const NEAR_ENOUGH = 8000;
const MAX_GLIDE = 150;
/** From the wheels to the middle of the model, where its position is. */
const HALF_HEIGHT = {
  b789: 7.6,
  atr72: 3.7,
  c172: 1.3,
  citation2: 2.8,
  bell206: 1.6,
  mq9: 1.9,
};
const url = (name) => `${import.meta.env.BASE_URL}models/${name}.glb`;

/** Which bundled model looks most like this aircraft. */
export function modelFor({ type, category }) {
  const code = String(type || '').toUpperCase();
  if (
    category === 'A7' ||
    /^(EC|B06|B4[027]|H[156]|S76|S92|A139|R[24]4|AS|UH|CH)/.test(code)
  )
    return 'bell206';
  if (/^(MQ|RQ|Q[14-9])/.test(code)) return 'mq9';
  if (/^(AT[457]|DH8|DHC|SF34|E120|C130|C30J|P3)/.test(code)) return 'atr72';
  if (
    /^(C1[5-8]|P28|PA|SR2|DA[24]|BE[23]|C2[01])/.test(code) ||
    category === 'A1'
  )
    return 'c172';
  if (/^(C[25][0-9]|C6[58]|CL[36]|GL|G[1-6]|LJ|F[29]|E5[05]|H25)/.test(code))
    return 'citation2';
  return 'b789';
}

/** AIS numbers ship types in tens: 6x passengers, 8x tankers. */
export const shipFor = ({ type }) =>
  ({ 6: 'passenger', 8: 'tanker' })[Math.floor((type ?? 70) / 10)] ?? 'cargo';

/** Where something is now, carried on from its last report. */
export function carryOn(report, seconds) {
  const t = clamp(seconds, 0, MAX_GLIDE);
  const speed = (report.speedKmh || 0) / 3.6;
  const angle = toRadians(report.heading ?? 0);
  const metres = report.onGround ? 0 : speed * t;
  const north = Math.cos(angle) * metres;
  const east = Math.sin(angle) * metres;
  return {
    lat: report.lat + north / 111_200,
    lon:
      report.lon +
      east / (111_200 * Math.max(0.05, Math.cos(toRadians(report.lat)))),
    up: Math.max(
      0,
      (report.height || 0) + (report.climb || 0) * Math.min(t, 40),
    ),
  };
}

const LIGHT_DOT = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const pen = canvas.getContext('2d');
  const glow = pen.createRadialGradient(16, 16, 1, 16, 16, 15);
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.3, 'rgba(255,255,255,0.85)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 32, 32);
  return canvas;
})();

export function createActors({ widget, rig, mobile, strong, draw }) {
  const { scene, camera, canvas } = widget;
  const most = mobile ? MODELS.mobile : strong ? MODELS.strong : MODELS.light;
  const lights = scene.primitives.add(new Cesium.BillboardCollection());
  const fleets = new Map();
  const loading = new Set();
  let chosen = null;
  let ground = 0;
  let lastSort = 0;
  let lastSlow = 0;
  const rocket = createRocket({ widget, rig, draw });
  // Google's pictures are always in daylight; light the models the same way.
  scene.light = new Cesium.DirectionalLight({
    direction: new Cartesian3(1, 0, 0),
    intensity: 2.6,
  });

  function setFleet(name, reports, at, { color, kind }) {
    const before = fleets.get(name);
    const old = new Map(before?.actors.map((actor) => [actor.id, actor]));
    const now = Date.now();
    const actors = reports.map((report) => {
      const known = old.get(report.id);
      old.delete(report.id);
      if (known) {
        known.past = { report: known.report, at: known.at };
        known.changed = now;
        known.report = report;
        known.at = at;
        known.blendSeconds = blendFor(known, now);
        known.light.id = { kind, craft: report, at, fleet: name };
        if (known.model) known.model.id = known.light.id;
        return known;
      }
      const id = { kind, craft: report, at, fleet: name };
      return {
        id: report.id,
        report,
        at,
        kind,
        past: null,
        changed: 0,
        model: null,
        light: lights.add({
          image: LIGHT_DOT,
          imageId: 'light',
          color: Cesium.Color.fromCssColorString(color),
          position: Cartesian3.fromDegrees(report.lon, report.lat, 1000),
          id,
        }),
      };
    });
    for (const gone of old.values()) remove(gone);
    fleets.set(name, { actors, show: before?.show ?? true, color });
    lastSort = 0;
    lastSlow = 0;
    draw();
  }

  function blendFor({ past, report, at }, now) {
    const a = carryOn(past.report, (now - past.at) / 1000);
    const b = carryOn(report, (now - at) / 1000);
    const metres =
      Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(toRadians(b.lat))) *
      111_200;
    const speed = Math.max(5, (report.speedKmh || 0) / 3.6);
    return clamp(metres / (speed * CATCH_UP), 3, 25);
  }

  function remove(actor) {
    lights.remove(actor.light);
    dropModel(actor);
  }
  function dropModel(actor) {
    if (actor.model) scene.primitives.remove(actor.model);
    actor.model = null;
  }

  function place(actor, now) {
    const fresh = carryOn(actor.report, (now - actor.at) / 1000);
    const blend = (now - actor.changed) / 1000 / actor.blendSeconds;
    if (actor.past && blend < 1) {
      const stale = carryOn(actor.past.report, (now - actor.past.at) / 1000);
      const t = blend * blend * (3 - 2 * blend);
      for (const key of ['lat', 'lon', 'up'])
        fresh[key] = stale[key] + (fresh[key] - stale[key]) * t;
    } else actor.past = null;
    const low = actor.report.onGround || actor.kind === 'ship';
    const floor = actor.floor ?? ground;
    const half =
      actor.kind === 'ship' ? 0 : HALF_HEIGHT[modelFor(actor.report)];
    const height = low ? floor + half : Math.max(fresh.up, floor + half);
    const turned =
      1 - Math.exp(-(now - (actor.turnedAt ?? 0)) / 1000 / TURN_SECONDS);
    actor.turnedAt = now;
    const heading = actor.report.heading ?? 0;
    actor.facing ??= heading;
    const off = heading - actor.facing;
    actor.facing += (off - 360 * Math.round(off / 360)) * turned;
    actor.bank ??= 0;
    actor.bank += ((actor.report.roll ?? 0) - actor.bank) * turned;
    actor.spot = { lat: fresh.lat, lon: fresh.lon, altitudeM: height };
    actor.position = Cartesian3.fromDegrees(fresh.lon, fresh.lat, height);
    return actor.position;
  }

  function pose(actor) {
    const { report } = actor;
    const speed = Math.max(40, (report.speedKmh || 0) / 3.6);
    const climb = report.onGround ? 0 : Math.atan2(report.climb || 0, speed);
    // Once loaded, the models point along minus Y, which also swaps what
    // Cesium calls pitch and roll.
    const frame = Cesium.Transforms.headingPitchRollToFixedFrame(
      actor.position,
      new HeadingPitchRoll(
        toRadians(actor.facing + 180),
        toRadians(clamp(actor.bank, -45, 45)),
        -climb,
      ),
      Cesium.Ellipsoid.WGS84,
      Cesium.Transforms.eastNorthUpToFixedFrame,
      new Matrix4(),
    );
    const size = actor.kind === 'ship' ? (report.lengthM || 90) / 100 : 1;
    actor.model.scale = size;
    actor.model.modelMatrix = frame;
  }

  async function giveModel(actor) {
    const name =
      actor.kind === 'ship' ? shipFor(actor.report) : modelFor(actor.report);
    loading.add(actor.id);
    try {
      const model = await Cesium.Model.fromGltfAsync({
        url: url(name),
        id: actor.light.id,
        modelMatrix: Matrix4.IDENTITY,
        minimumPixelSize: SMALLEST_PX,
        // Reflections are read back from the GPU for every model; see world.js.
        environmentMapOptions: { enabled: false },
        incrementallyLoadTextures: false,
      });
      if (!actor.wantsModel) return model.destroy();
      actor.model = scene.primitives.add(model);
      place(actor, Date.now());
      pose(actor);
      draw();
    } catch (error) {
      console.warn('[actors]', name, error?.message || error);
    } finally {
      loading.delete(actor.id);
    }
  }

  /** Decide who is a model: whoever is closest to the middle of the view. */
  function cast() {
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const all = [];
    for (const fleet of fleets.values()) {
      if (!fleet.show) continue;
      for (const actor of fleet.actors) {
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(
          scene,
          actor.position,
        );
        const off = at
          ? Math.hypot(at.x - middle.x, at.y - middle.y)
          : Infinity;
        actor.off =
          actor.id === chosen ? -1 : off > canvas.clientWidth ? Infinity : off;
        all.push(actor);
      }
    }
    all.sort((a, b) => a.off - b.off);
    const near = camera.positionCartographic.height < 900_000;
    all.forEach((actor, index) => {
      actor.wantsModel = near && index < most && actor.off < Infinity;
      if (actor.wantsModel && !actor.model && !loading.has(actor.id))
        void giveModel(actor);
      else if (!actor.wantsModel && actor.model) dropModel(actor);
      actor.light.show = !actor.model;
    });
    for (const fleet of fleets.values())
      if (!fleet.show)
        for (const actor of fleet.actors) {
          actor.wantsModel = false;
          dropModel(actor);
          actor.light.show = false;
        }
  }

  /**
   * The ground under low ones, one at a time: asking is slow. Without it an
   * aircraft that is landing would sink into the runway.
   */
  let turn = 0;
  let lastFloor = 0;
  function feelGround(now) {
    if (now - lastFloor < 160) return;
    lastFloor = now;
    const low = [];
    for (const { actors, show } of fleets.values())
      if (show)
        for (const actor of actors)
          if (
            actor.model &&
            actor.spot?.altitudeM < 2500 &&
            Cartesian3.distance(actor.position, camera.positionWC) < NEAR_ENOUGH
          )
            low.push(actor);
    if (!low.length) return;
    const first = low.find((actor) => actor.id === chosen);
    const actor = first && turn % 2 ? first : low[(turn >> 1) % low.length];
    turn += 1;
    actor.floor =
      rig.groundAt(toRadians(actor.spot.lat), toRadians(actor.spot.lon)) ??
      actor.floor;
  }

  function step() {
    rocket.step();
    if (document.hidden) return;
    const now = Date.now();
    const count = [...fleets.values()].reduce(
      (n, f) => n + (f.show ? f.actors.length : 0),
      0,
    );
    if (!count) return;
    const height = camera.positionCartographic.height;
    // Close by, everything moves with every picture. From afar four small
    // steps a second look the same and leave the computer idle in between.
    const close = height < 25_000;
    if (!close && now - lastSlow < 250) return;
    lastSlow = now;
    for (const { actors, show } of fleets.values()) {
      if (!show) continue;
      for (const actor of actors) {
        const rest = !actor.model && actor.id !== chosen && actor.position;
        if (close && rest && Math.random() > 0.05) continue;
        place(actor, now);
        actor.light.position = actor.position;
        actor.light.scale = actor.report.onGround ? 0.16 : 0.3;
        if (actor.model) pose(actor);
      }
    }
    feelGround(now);
    if (now - lastSort > 700) {
      lastSort = now;
      ground = rig.ground();
      sunlight();
      cast();
    }
    draw();
  }

  function sunlight() {
    const frame = Cesium.Transforms.eastNorthUpToFixedFrame(camera.positionWC);
    Matrix4.multiplyByPointAsVector(
      frame,
      Cartesian3.normalize(new Cartesian3(0.45, 0.35, -0.82), new Cartesian3()),
      scene.light.direction,
    );
  }
  const stop = rig.before(step);

  return {
    setFleet,
    rocket,
    has: (name) => fleets.has(name),
    show(name, on) {
      const fleet = fleets.get(name);
      if (!fleet) return;
      fleet.show = on;
      for (const actor of fleet.actors) {
        actor.light.show = on && !actor.model;
        if (!on) {
          actor.wantsModel = false;
          dropModel(actor);
        }
      }
      lastSort = 0;
      draw();
    },
    clear(name) {
      for (const actor of fleets.get(name)?.actors ?? []) remove(actor);
      fleets.delete(name);
    },
    choose(id) {
      chosen = id;
      lastSort = 0;
      draw();
    },
    nameOf(id) {
      for (const { actors } of fleets.values()) {
        const actor = actors.find((a) => a.id === id);
        if (actor) return actor.report.callsign ?? actor.report.name ?? null;
      }
      return null;
    },
    /** For the browser tests only. */
    all: () => [...fleets.values()].flatMap((f) => f.actors),
    count() {
      const all = [...fleets.values()].flatMap((f) => f.actors);
      return {
        all: all.length,
        models: all.filter((a) => a.model).length,
        loading: loading.size,
        ground: all.filter((a) => a.report.onGround).length,
        near: all
          .filter((a) => a.model)
          .map((a) => [
            a.report.callsign,
            a.report.onGround,
            Math.round(a.off),
            Math.round(a.spot.altitudeM),
            a.floor && Math.round(a.floor),
            a.model.ready,
            a.report.category,
          ])
          .slice(0, 8),
      };
    },
    /** Live position of one of them, for the label and the chase camera. */
    find(id) {
      for (const { actors } of fleets.values()) {
        const actor = actors.find((a) => a.id === id);
        if (actor?.spot)
          return {
            ...actor.spot,
            heading: actor.facing,
            kind: actor.kind,
          };
      }
      return null;
    },
    destroy() {
      stop();
      rocket.destroy();
    },
  };
}
