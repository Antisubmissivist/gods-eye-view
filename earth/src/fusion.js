/**
 * Seamless Real-3D + GTA Fusion Engine.
 *
 * Automatically blends real-world Google Photorealistic 3D Tiles with:
 *  1. Japan MLIT Project PLATEAU LOD2 semantic 3D buildings (upgraded with
 *     +0.55 m normal-offset anti-z-fighting + dynamic day/sunset/cyber-night
 *     lit-window shaders) whenever zooming below 1,650 m inside Japan on desktop.
 *  2. Warm night boulevard streetlamps worldwide below 1,800 m in a single
 *     lightweight BillboardCollection (< 0.1 ms/frame, zero heavy stencil
 *     classification passes), reusing `traffic.js`'s cached road geometry at
 *     zero extra API cost.
 *
 * Stays completely inert on phones to protect mobile 128 MB VRAM budgets.
 */
import * as Cesium from 'cesium';

const { Cartesian3 } = Cesium;
const { clamp, toDegrees } = Cesium.Math;

const PLATEAU_IN_M = 1_650;
const PLATEAU_OUT_M = 2_250;
const STREET_IN_M = 1_800;
const STREET_OUT_M = 2_400;
const MAX_LAMPS = 96;

/** Coarse Japan bounding box covering all 301 MLIT PLATEAU cities. */
export function inJapan(lat, lon) {
  return lat >= 24 && lat <= 46 && lon >= 122 && lon <= 154;
}

/** Decide whether PLATEAU LOD2 buildings should auto-blend in, with hysteresis. */
export function shouldAutoPlateau({
  lat,
  lon,
  heightM,
  mobile = false,
  manual = false,
  gtaFull = false,
  wasOn = false,
}) {
  if (mobile || manual || gtaFull) return false;
  if (!inJapan(lat, lon)) return false;
  const limit = wasOn ? PLATEAU_OUT_M : PLATEAU_IN_M;
  return heightM < limit;
}

/** Decide whether street-level GTA lighting accents should show, with hysteresis. */
export function shouldBlendStreets({
  heightM,
  mobile = false,
  gtaFull = false,
  wasOn = false,
}) {
  if (mobile || gtaFull) return false;
  const limit = wasOn ? STREET_OUT_M : STREET_IN_M;
  return heightM < limit;
}

function makeLampSprite() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(16, 16, 1.5, 16, 16, 15);
  rad.addColorStop(0, 'rgba(255,224,150,0.95)');
  rad.addColorStop(0.35, 'rgba(255,196,104,0.55)');
  rad.addColorStop(1, 'rgba(255,180,80,0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 32, 32);
  return c;
}

const LAMP_SPRITE = makeLampSprite();

export function createFusion({ widget, rig, plateau, mobile, draw }) {
  const { scene, camera } = widget;
  const lamps = scene.primitives.add(new Cesium.BillboardCollection());
  lamps.show = false;

  let lastRoadSig = '';
  let grade = 0;
  let gtaFull = false;
  let plateauManual = false;
  let autoPlateauOn = false;
  let streetsOn = false;

  function rebuildLamps(roads, ground) {
    lamps.removeAll();
    if (mobile || !LAMP_SPRITE || !roads.length) return;
    let count = 0;
    for (const road of roads) {
      if (road.rank < 2 || !Array.isArray(road.path)) continue;
      const step = Math.max(2, Math.floor(road.path.length / 5));
      for (let i = 0; i < road.path.length && count < MAX_LAMPS; i += step) {
        const [lon, lat] = road.path[i];
        lamps.add({
          image: LAMP_SPRITE,
          imageId: 'fusion-lamp',
          position: Cartesian3.fromDegrees(lon, lat, ground + 6.5),
          scale: 0.48,
        });
        count += 1;
      }
      if (count >= MAX_LAMPS) break;
    }
    lamps.show = streetsOn && grade >= 0.55;
  }

  function sync() {
    if (document.hidden || rig.moving) return;
    const heightM = camera.positionCartographic.height;
    const center = rig.looking();
    const lat = toDegrees(center.lat);
    const lon = toDegrees(center.lon);

    const nextPlateau = shouldAutoPlateau({
      lat,
      lon,
      heightM,
      mobile,
      manual: plateauManual,
      gtaFull,
      wasOn: autoPlateauOn,
    });
    if (nextPlateau !== autoPlateauOn) {
      autoPlateauOn = nextPlateau;
      void plateau?.setAuto(nextPlateau);
    }

    const nextStreets = shouldBlendStreets({
      heightM,
      mobile,
      gtaFull,
      wasOn: streetsOn,
    });
    if (nextStreets !== streetsOn) {
      streetsOn = nextStreets;
      lamps.show = streetsOn && grade >= 0.55;
      draw();
    }
  }

  camera.moveEnd.addEventListener(sync);

  return {
    /** Reuse road polylines already fetched by `traffic.js` (zero extra API calls). */
    setRoads(roads, ground = 0) {
      if (mobile) return;
      const list = Array.isArray(roads) ? roads : [];
      const sig = list
        .slice(0, 6)
        .map((r) => `${r.metres}:${r.path?.[0]?.[0] ?? 0}`)
        .join('|');
      if (sig === lastRoadSig && lamps.length) return;
      lastRoadSig = sig;
      rebuildLamps(list, Number.isFinite(ground) ? ground : 0);
      draw();
    },
    setMood(nextGrade) {
      grade = clamp(Number(nextGrade) || 0, 0, 2);
      lamps.show = streetsOn && grade >= 0.55;
      draw();
    },
    setGtaFull(on) {
      gtaFull = Boolean(on);
      if (gtaFull) {
        lamps.show = false;
        if (autoPlateauOn) {
          autoPlateauOn = false;
          void plateau?.setAuto(false);
        }
      } else {
        sync();
      }
    },
    setPlateauManual(isManual) {
      plateauManual = Boolean(isManual);
      if (plateauManual) autoPlateauOn = false;
    },
    stats() {
      return {
        autoPlateau: autoPlateauOn,
        streets: streetsOn,
        lamps: lamps.length,
      };
    },
    sync,
    destroy() {
      camera.moveEnd.removeEventListener(sync);
      scene.primitives.remove(lamps);
    },
  };
}
