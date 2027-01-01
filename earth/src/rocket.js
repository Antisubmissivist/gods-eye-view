/**
 * A rocket on its real pad, and its launch.
 *
 * The flight is a picture of a typical launch to orbit, not live tracking: no
 * public source gives a rocket's position during ascent. The page says so.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Matrix4, Color } = Cesium;
const { toRadians } = Cesium.Math;

/** Seconds after lift-off, height in metres, distance flown in metres. */
const FLIGHT = [
  [0, 0, 0],
  [8, 260, 0],
  [20, 2_000, 60],
  [40, 8_500, 1_200],
  [60, 17_000, 6_000],
  [90, 38_000, 28_000],
  [120, 62_000, 62_000],
  [155, 92_000, 118_000],
  [240, 150_000, 330_000],
  [360, 190_000, 780_000],
  [520, 210_000, 1_700_000],
];

export function flightAt(seconds) {
  const t = Math.min(Math.max(seconds, 0), FLIGHT.at(-1)[0]);
  const i = Math.max(
    1,
    FLIGHT.findIndex(([time]) => time >= t),
  );
  const [a, b] = [FLIGHT[i - 1], FLIGHT[i]];
  const part = (t - a[0]) / (b[0] - a[0]);
  // Quadratic at the start: it leaves the pad slowly.
  const ease = i === 1 ? part * part : part;
  return {
    up: a[1] + (b[1] - a[1]) * ease,
    along: a[2] + (b[2] - a[2]) * ease,
  };
}

const part = (length, top, bottom, up, color, z = 0, id) =>
  new Cesium.GeometryInstance({
    id,
    geometry: new Cesium.CylinderGeometry({
      length,
      topRadius: top,
      bottomRadius: bottom,
      slices: 24,
      vertexFormat: Cesium.PerInstanceColorAppearance.VERTEX_FORMAT,
    }),
    modelMatrix: Matrix4.fromTranslation(new Cartesian3(z, 0, up)),
    attributes: {
      color: Cesium.ColorGeometryInstanceAttribute.fromColor(
        Color.fromCssColorString(color),
      ),
    },
  });

function smokeImage() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext('2d');
  const puff = pen.createRadialGradient(32, 32, 2, 32, 32, 31);
  puff.addColorStop(0, 'rgba(255,255,255,0.9)');
  puff.addColorStop(0.5, 'rgba(255,255,255,0.4)');
  puff.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = puff;
  pen.fillRect(0, 0, 64, 64);
  return canvas;
}

export function createRocket({ widget, rig, draw }) {
  const { scene } = widget;
  let pads = [];
  let flight = null;
  const smoke = scene.primitives.add(new Cesium.BillboardCollection());
  const image = smokeImage();

  function build(launch) {
    // Clicking the rocket opens the same card as its dot on the map.
    const id = {
      kind: 'sight',
      layer: 'launches',
      item: { ...launch, title: launch.name, launch },
    };
    const solid = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: [
          part(42, 1.85, 1.85, 21, '#f2f0ec', 0, id),
          part(2, 1.95, 1.95, 1, '#1a1c20'),
          part(5, 1.86, 1.86, 44.5, '#1a1c20'),
          part(13, 1.85, 1.85, 53.5, '#f2f0ec'),
          part(8, 2.6, 2.6, 64, '#f6f5f2', 0, id),
          part(5, 0.15, 2.6, 70.5, '#f6f5f2'),
        ],
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: false,
          closed: true,
        }),
        asynchronous: false,
      }),
    );
    const tower = scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: [
          part(78, 2.2, 3, 39, '#3b4048', -14),
          part(3, 13, 15, 0, '#6a6f76'),
        ],
        appearance: new Cesium.PerInstanceColorAppearance({
          translucent: false,
          closed: true,
        }),
        asynchronous: false,
        allowPicking: false,
      }),
    );
    return { launch, solid, tower };
  }

  function flame() {
    return scene.primitives.add(
      new Cesium.Primitive({
        geometryInstances: [
          part(34, 1.7, 0.2, -17, '#ffb45a'),
          part(18, 1.1, 0.1, -9, '#fff3d6'),
        ],
        appearance: new Cesium.PerInstanceColorAppearance({
          flat: true,
          translucent: false,
        }),
        asynchronous: false,
        allowPicking: false,
        show: false,
      }),
    );
  }

  function stand(pad, up = 0, along = 0, lean = 0) {
    const { lat, lon } = pad.launch;
    const base = pad.ground ?? 0;
    const east = along / (111_200 * Math.cos(toRadians(lat)));
    const spot = { lat, lon: lon + east, altitudeM: base + up };
    const position = Cartesian3.fromDegrees(spot.lon, lat, base + up);
    const frame = Cesium.Transforms.eastNorthUpToFixedFrame(position);
    // Seen from afar the rocket is drawn larger, or it would be a speck.
    const distance = Cartesian3.distance(position, widget.camera.positionWC);
    const scale = Math.max(1, distance / 2600);
    const turn = Matrix4.fromRotationTranslation(
      Cesium.Matrix3.fromRotationY(lean),
    );
    const sized = Matrix4.multiplyByUniformScale(
      Matrix4.multiply(frame, turn, new Matrix4()),
      scale,
      new Matrix4(),
    );
    return { position, sized, spot, scale };
  }

  function step() {
    if (!pads.length) return;
    for (const pad of pads) {
      const { sized } = stand(pad);
      pad.tower.modelMatrix = sized;
      if (flight?.pad !== pad) pad.solid.modelMatrix = sized;
    }
    if (!flight) return;
    const now = performance.now();
    const seconds = ((now - flight.start) / 1000) * flight.speed(now);
    const here = flightAt(seconds);
    const soon = flightAt(seconds + 1);
    const lean = Math.atan2(
      soon.along - here.along,
      Math.max(1, soon.up - here.up),
    );
    const { position, sized, spot, scale } = stand(
      flight.pad,
      here.up,
      here.along,
      lean,
    );
    flight.pad.solid.modelMatrix = sized;
    flight.fire.modelMatrix = sized;
    flight.fire.show = seconds > -0.6 && here.up < 150_000;
    // The camera stands south of it and falls back as it climbs.
    flight.spot = {
      ...spot,
      altitudeM: spot.altitudeM + 30 * scale,
      heading: 12,
      range: 620 + here.up * 1.15,
      pitch: -4 - Math.min(24, here.up / 5000),
    };
    // A trail of hot gas that cools to grey and spreads.
    if (now - flight.puffed > 45 && here.up < 70_000) {
      flight.puffed = now;
      const size = Math.min(2.2, 0.35 + here.up / 30_000);
      flight.puffs.push({
        born: now,
        size,
        mark: smoke.add({
          image,
          imageId: 'puff',
          position,
          sizeInMeters: true,
          width: 26 * scale * size,
          height: 26 * scale * size,
          color: Color.fromCssColorString('#ffd28a'),
        }),
      });
      if (flight.puffs.length > 260) smoke.remove(flight.puffs.shift().mark);
    }
    for (const puff of flight.puffs) {
      const age = (now - puff.born) / 1000;
      const grown = (1 + age * 0.9) * 26 * scale * puff.size;
      puff.mark.width = grown;
      puff.mark.height = grown;
      const cool = Math.min(1, age / 1.2);
      puff.mark.color = Color.lerp(
        Color.fromCssColorString('#ffb347'),
        Color.fromCssColorString('#d9dadb').withAlpha(
          Math.max(0, 0.75 - age / 16),
        ),
        cool,
        new Color(),
      );
    }
    if (seconds >= FLIGHT.at(-1)[0]) return end();
    draw();
  }

  function end() {
    if (!flight) return;
    const { done, fire } = flight;
    scene.primitives.remove(fire);
    smoke.removeAll();
    flight = null;
    draw();
    done();
  }

  return {
    step,
    setPads(launches) {
      end();
      for (const pad of pads) {
        scene.primitives.remove(pad.solid);
        scene.primitives.remove(pad.tower);
      }
      pads = launches.map(build);
      draw();
    },
    get flying() {
      return flight;
    },
    /** Play the launch. Early seconds run in real time, later ones faster. */
    launch(id) {
      const pad = pads.find((p) => p.launch.id === id);
      if (!pad) return Promise.resolve();
      end();
      pad.ground = rig.ground();
      const start = performance.now() + 1200;
      return new Promise((done) => {
        flight = {
          pad,
          start,
          done,
          puffs: [],
          puffed: 0,
          speed: (now) => 1 + Math.max(0, (now - start) / 1000 - 12) * 0.14,
          spot: null,
          fire: flame(),
        };
        draw();
      });
    },
    end,
    destroy: end,
  };
}
