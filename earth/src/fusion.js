/**
 * Seamless Real-3D + GTA Fusion Engine.
 *
 * Automatically blends real-world Google Photorealistic 3D Tiles with:
 *  1. Japan MLIT Project PLATEAU LOD2 semantic 3D buildings (upgraded with
 *     normal-offset anti-z-fighting + dynamic day/sunset/cyber-night window
 *     shaders) whenever zooming below 1,650 m inside Japan on desktop.
 *  2. Ground-draped GTA asphalt road ribbons (`GroundPolylinePrimitive` on
 *     `CESIUM_3D_TILE`) and warm night streetlamps worldwide below 1,800 m,
 *     reusing `traffic.js`'s cached road geometry at zero extra API cost.
 *
 * Respects mobile 128 MB VRAM ceilings by staying inert on phones.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Color } = Cesium;
const { clamp, toDegrees } = Cesium.Math;

const PLATEAU_IN_M = 1_650;
const PLATEAU_OUT_M = 2_250;
const STREET_IN_M = 1_800;
const STREET_OUT_M = 2_400;
const MAX_STREETS = 64;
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

/** Decide whether ground-draped GTA street polish should show, with hysteresis. */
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

  let asphalt = null;
  let asphaltTurn = 0;
  let lastRoadSig = '';
  let lastRoads = [];
  let lastGround = 0;
  let grade = 0;
  let gtaFull = false;
  let plateauManual = false;
  let autoPlateauOn = false;
  let streetsOn = false;

  function dropAsphalt() {
    if (asphalt) scene.groundPrimitives.remove(asphalt);
    asphalt = null;
  }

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

  async function rebuildAsphalt(roads) {
    const turn = ++asphaltTurn;
    dropAsphalt();
    if (mobile || !streetsOn || !roads.length) return;
    const picked = roads.slice(0, MAX_STREETS);
    const instances = [];
    for (const road of picked) {
      if (!Array.isArray(road.path) || road.path.length < 2) continue;
      const width = road.rank === 3 ? 11 : road.rank === 2 ? 8 : 6;
      instances.push(
        new Cesium.GeometryInstance({
          geometry: new Cesium.GroundPolylineGeometry({
            positions: road.path.map(([lon, lat]) =>
              Cartesian3.fromDegrees(lon, lat),
            ),
            width,
          }),
        }),
      );
    }
    if (!instances.length) return;
    await Cesium.GroundPolylinePrimitive.initializeTerrainHeights();
    if (turn !== asphaltTurn || scene.isDestroyed() || !streetsOn) return;
    const nightAmt = clamp((grade - 0.5) / 1.5, 0, 1);
    const roadColor = Color.fromCssColorString('#141922').withAlpha(
      0.26 + nightAmt * 0.28,
    );
    const edgeColor = Color.fromCssColorString(
      nightAmt > 0.35 ? '#ffd28a' : '#2f3847',
    ).withAlpha(0.18 + nightAmt * 0.22);
    asphalt = scene.groundPrimitives.add(
      new Cesium.GroundPolylinePrimitive({
        geometryInstances: instances,
        appearance: new Cesium.PolylineMaterialAppearance({
          material: Cesium.Material.fromType('PolylineOutline', {
            color: roadColor,
            outlineColor: edgeColor,
            outlineWidth: 1.0,
          }),
        }),
        classificationType: Cesium.ClassificationType.CESIUM_3D_TILE,
        asynchronous: true,
      }),
    );
    asphalt.show = streetsOn;
    draw();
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
      if (asphalt) asphalt.show = streetsOn;
      else if (streetsOn && lastRoads.length) void rebuildAsphalt(lastRoads);
      lamps.show = streetsOn && grade >= 0.55;
      draw();
    }
  }

  camera.moveEnd.addEventListener(sync);

  return {
    /** Reuse road polylines already fetched by `traffic.js` (zero extra API calls). */
    setRoads(roads, ground = 0) {
      if (mobile) return;
      lastRoads = Array.isArray(roads) ? roads : [];
      lastGround = Number.isFinite(ground) ? ground : 0;
      const sig = lastRoads
        .slice(0, 6)
        .map((r) => `${r.metres}:${r.path?.[0]?.[0] ?? 0}`)
        .join('|');
      if (sig === lastRoadSig && asphalt) return;
      lastRoadSig = sig;
      rebuildLamps(lastRoads, lastGround);
      if (streetsOn) void rebuildAsphalt(lastRoads);
    },
    setMood(nextGrade) {
      const prevNight = grade >= 0.55;
      grade = clamp(Number(nextGrade) || 0, 0, 2);
      const nextNight = grade >= 0.55;
      lamps.show = streetsOn && nextNight;
      if (prevNight !== nextNight && streetsOn && lastRoads.length) {
        void rebuildAsphalt(lastRoads);
      }
      draw();
    },
    setGtaFull(on) {
      gtaFull = Boolean(on);
      if (gtaFull) {
        if (asphalt) asphalt.show = false;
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
        hasAsphalt: Boolean(asphalt),
      };
    },
    sync,
    destroy() {
      camera.moveEnd.removeEventListener(sync);
      dropAsphalt();
      scene.primitives.remove(lamps);
    },
  };
}
