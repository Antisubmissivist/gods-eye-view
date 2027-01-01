/**
 * Everything drawn on the globe. All marks are sprites from one collection
 * type, so they share a single GPU program.
 */
import * as Cesium from 'cesium';

const SIZE = 64;
/** After this many seconds without news, aircraft stop where they are. */
const MAX_GLIDE = 120;

function sprite(paint) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const pen = canvas.getContext('2d');
  pen.translate(SIZE / 2, SIZE / 2);
  paint(pen);
  return canvas;
}

const PLANE = sprite((pen) => {
  pen.scale(2.3, 2.3);
  pen.beginPath();
  // Nose up: fuselage, swept wings, tail.
  for (const [x, y] of [
    [0, -12],
    [1.6, -9],
    [1.6, -3],
    [11, 3.5],
    [11, 5.5],
    [1.6, 2.6],
    [1.2, 8],
    [4.4, 10.6],
    [4.4, 12],
    [0, 10.8],
  ])
    pen.lineTo(x, y);
  for (const [x, y] of [
    [-4.4, 12],
    [-4.4, 10.6],
    [-1.2, 8],
    [-1.6, 2.6],
    [-11, 5.5],
    [-11, 3.5],
    [-1.6, -3],
    [-1.6, -9],
  ])
    pen.lineTo(x, y);
  pen.closePath();
  pen.lineJoin = 'round';
  pen.lineWidth = 1.6;
  pen.strokeStyle = 'rgba(5, 7, 10, 0.85)';
  pen.stroke();
  pen.fillStyle = '#fff';
  pen.fill();
});

const RING = sprite((pen) => {
  pen.strokeStyle = '#fff';
  pen.fillStyle = 'rgba(255, 255, 255, 0.16)';
  pen.lineWidth = 4;
  pen.beginPath();
  pen.arc(0, 0, 27, 0, Math.PI * 2);
  pen.fill();
  pen.stroke();
  pen.fillStyle = '#fff';
  pen.beginPath();
  pen.arc(0, 0, 5, 0, Math.PI * 2);
  pen.fill();
});

const EMBER = sprite((pen) => {
  const glow = pen.createRadialGradient(0, 0, 2, 0, 0, 30);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.3, 'rgba(255, 255, 255, 0.75)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  pen.fillStyle = glow;
  pen.fillRect(-32, -32, 64, 64);
});

const color = (css, alpha = 1) =>
  Cesium.Color.fromCssColorString(css).withAlpha(alpha);
const INK = color('#f3f0ea');
const AMBER = color('#ffb347');
const FIRE = color('#ff6a3d');

/** Move a point along its heading; fine for the seconds between updates. */
export function glide(craft, seconds) {
  if (craft.onGround || !craft.speedKmh || craft.heading === null) return craft;
  const km = (craft.speedKmh / 3600) * seconds;
  const angle = (craft.heading * Math.PI) / 180;
  return {
    lat: craft.lat + (km * Math.cos(angle)) / 111.2,
    lon:
      craft.lon +
      (km * Math.sin(angle)) /
        (111.2 * Math.max(0.05, Math.cos((craft.lat * Math.PI) / 180))),
  };
}

export function createMarkers({ scene, draw }) {
  const collection = () =>
    scene.primitives.add(new Cesium.BillboardCollection());
  const fires = collection();
  const quakes = collection();
  const flights = collection();
  const scratch = new Cesium.Cartesian3();
  /** A small globe needs small marks, or they cover the land under them. */
  const fit = () => {
    const { clientWidth, clientHeight } = scene.canvas;
    return Cesium.Math.clamp(Math.min(clientWidth, clientHeight) / 800, 0.5, 1);
  };
  let fleet = [];
  let fleetAt = 0;
  let chosen = null;

  const positionOf = (craft, seconds) => {
    const { lat, lon } = glide(craft, seconds);
    return Cesium.Cartesian3.fromDegrees(
      lon,
      lat,
      Math.max(craft.altitudeM || 0, 30),
      undefined,
      scratch,
    );
  };

  // Aircraft creep along between updates; four small steps a second look
  // smooth from this height and leave the computer idle in between.
  const timer = setInterval(() => {
    if (!fleet.length || !flights.show || document.hidden) return;
    const seconds = Math.min(MAX_GLIDE, (Date.now() - fleetAt) / 1000);
    for (const { mark, craft } of fleet)
      mark.position = positionOf(craft, seconds);
    draw();
  }, 250);

  function paintFleet() {
    for (const { mark, craft } of fleet) {
      const on = craft.id === chosen;
      mark.color = on ? AMBER : craft.onGround ? INK.withAlpha(0.45) : INK;
      mark.scale = on ? 0.62 : craft.onGround ? 0.26 : 0.4;
    }
  }

  return {
    setFires(cells) {
      fires.removeAll();
      const size = fit();
      for (const [lon, lat, count, megawatts] of cells) {
        const heat = Math.min(1, Math.log10(1 + megawatts) / 3.6);
        fires.add({
          position: Cesium.Cartesian3.fromDegrees(lon, lat, 2000),
          image: EMBER,
          imageId: 'ember',
          scale: (0.05 + heat ** 2 * 0.26) * size,
          color: FIRE.withAlpha(0.25 + heat * 0.7),
          scaleByDistance: new Cesium.NearFarScalar(8e5, 2.6, 1.1e7, 1),
          id: { kind: 'fire', lat, lon, count, megawatts },
        });
      }
      draw();
    },
    setQuakes(list) {
      quakes.removeAll();
      const size = fit();
      // Strongest last, so it is drawn on top.
      for (const quake of [...list].sort((a, b) => a.magnitude - b.magnitude))
        quakes.add({
          position: Cesium.Cartesian3.fromDegrees(quake.lon, quake.lat, 4000),
          image: RING,
          imageId: 'ring',
          scale: (0.1 + Math.max(0, quake.magnitude - 2) ** 1.5 * 0.1) * size,
          color: AMBER.withAlpha(quake.magnitude >= 4.5 ? 1 : 0.6),
          id: { kind: 'quake', quake },
        });
      draw();
    },
    setFlights({ aircraft, at }) {
      flights.removeAll();
      fleetAt = at;
      const seconds = (Date.now() - at) / 1000;
      fleet = aircraft.map((craft) => ({
        craft,
        mark: flights.add({
          position: positionOf(craft, seconds),
          image: PLANE,
          imageId: 'plane',
          alignedAxis: Cesium.Cartesian3.UNIT_Z,
          rotation: -Cesium.Math.toRadians(craft.heading ?? 0),
          id: { kind: 'flight', craft, at },
        }),
      }));
      paintFleet();
      draw();
    },
    choose(id) {
      chosen = id;
      paintFleet();
      draw();
    },
    find: (id) => fleet.find(({ craft }) => craft.id === id)?.craft ?? null,
    show(layer, visible) {
      ({ fires, quakes, flights })[layer].show = visible;
      draw();
    },
    /** What the pointer is on, with a few pixels of forgiveness. */
    pick(position) {
      const hit = scene.pick(position, 14, 14);
      return hit?.id?.kind ? hit.id : null;
    },
    /** Screen position of a point, or null behind the Earth. */
    onScreen({ lat, lon, altitudeM = 0 }) {
      const point = Cesium.Cartesian3.fromDegrees(lon, lat, altitudeM);
      const hidden = !new Cesium.EllipsoidalOccluder(
        Cesium.Ellipsoid.WGS84,
        scene.camera.positionWC,
      ).isPointVisible(point);
      return hidden
        ? null
        : (Cesium.SceneTransforms.worldToWindowCoordinates(scene, point) ??
            null);
    },
    glide: (craft) =>
      glide(craft, Math.min(MAX_GLIDE, (Date.now() - fleetAt) / 1000)),
    destroy: () => clearInterval(timer),
  };
}
