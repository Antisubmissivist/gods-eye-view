/**
 * The camera operator. One unbroken shot from the whole Earth to a street.
 *
 * Google's Earth is a tree of ever finer pieces. A camera that outruns them
 * shows a blur that snaps sharp. So every move here does two things: it asks
 * for the pieces that will be needed about a second from now, and it slows
 * down while the pieces in front of it are still coarse.
 */
import * as Cesium from 'cesium';
import { createPath } from './path.js';

const { Cartesian3, Cartographic, Matrix3, Matrix4, Quaternion } = Cesium;
const LOOK_AHEAD_SECONDS = 1.3;
/** Above this height a right drag slides the planet; below, the ground. */
const PLANET_HEIGHT = 3_000_000;
const clamp = Cesium.Math.clamp;
const smooth = (x) => {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Where the camera stands and looks for a view of one point. */
function poseFor({ lat, lon, ground, range, heading, pitch }) {
  const target = Cartesian3.fromRadians(lon, lat, ground);
  const frame = Cesium.Transforms.eastNorthUpToFixedFrame(target);
  const flat = Math.cos(pitch);
  const toward = new Cartesian3(
    Math.sin(heading) * flat,
    Math.cos(heading) * flat,
    Math.sin(pitch),
  );
  // Straight down has no "forward", so "up" on screen is taken from heading.
  const up = new Cartesian3(
    -Math.sin(heading) * Math.sin(pitch),
    -Math.cos(heading) * Math.sin(pitch),
    flat,
  );
  const turn = Matrix4.getMatrix3(frame, new Matrix3());
  const direction = Matrix3.multiplyByVector(turn, toward, new Cartesian3());
  return {
    direction,
    up: Matrix3.multiplyByVector(turn, up, new Cartesian3()),
    position: Cartesian3.add(
      target,
      Cartesian3.multiplyByScalar(direction, -range, new Cartesian3()),
      new Cartesian3(),
    ),
  };
}

function turnOf({ direction, up }) {
  const right = Cartesian3.cross(direction, up, new Cartesian3());
  Cartesian3.normalize(right, right);
  const m = new Matrix3();
  Matrix3.setColumn(m, 0, right, m);
  Matrix3.setColumn(
    m,
    1,
    Cartesian3.cross(right, direction, new Cartesian3()),
    m,
  );
  Matrix3.setColumn(m, 2, Cartesian3.negate(direction, new Cartesian3()), m);
  return Quaternion.fromRotationMatrix(m);
}

export function createRig({ widget, world, still }) {
  const { scene, camera, canvas, container } = widget;
  const controller = scene.screenSpaceCameraController;
  const { CameraEventType } = Cesium;
  controller.inertiaZoom = 0;
  controller.zoomEventTypes = [CameraEventType.WHEEL, CameraEventType.PINCH];
  let flight = null;
  let chase = null;
  let ripple = false;
  const began = performance.now();
  let wheel = 0;
  let wheelAt = { x: 0, y: 0 };
  let last = performance.now();

  /**
   * 1 when what is in front of the camera is sharp, falling towards 0.15 while
   * it is still coarse. Cesium keeps each piece's error in pixels, but looking
   * ahead overwrites it, so it is only true right after a picture is drawn.
   */
  let sharp = 1;
  const measure = scene.postRender.addEventListener(() => {
    const tiles = world.tileset?._selectedTiles;
    if (!tiles?.length) return;
    const allowed = world.tileset.maximumScreenSpaceError;
    let coarse = 0;
    let all = 0;
    for (const tile of tiles) {
      if (tile._foveatedFactor > 0.08) continue;
      // Around the camera lie pieces with nothing on screen; they stay coarse.
      if (tile.children.length && !tile.children.some((c) => c._visible))
        continue;
      // Count pieces by how much of the view they fill.
      const weight = Math.min(
        1,
        tile.boundingSphere.radius / Math.max(tile._distanceToCamera, 1),
      );
      const error = tile.children.length ? tile._screenSpaceError / allowed : 1;
      coarse += weight * Math.max(1, error);
      all += weight;
    }
    sharp = all ? clamp(1.7 / Math.max(1.7, coarse / all), 0.15, 1) : 1;
  });
  const sharpness = () => sharp;

  /** Ask for the pieces a future view needs, without showing it. */
  function foresee(pose) {
    const ahead = scene.preloadFlightCamera;
    Cartesian3.clone(pose.position, ahead.position);
    Cartesian3.clone(pose.direction, ahead.direction);
    Cartesian3.clone(pose.up, ahead.up);
    Cartesian3.cross(pose.direction, pose.up, ahead.right);
    camera.frustum.clone(ahead.frustum);
    scene.preloadFlightCullingVolume = camera.frustum.computeCullingVolume(
      pose.position,
      pose.direction,
      pose.up,
    );
    // Cesium preloads only while it believes a flight of its own is running.
    camera._currentFlight ??= { cancelTween() {} };
  }
  const stopForeseeing = () => {
    camera._currentFlight = undefined;
  };

  function groundAt(lat, lon) {
    const { tileset } = world;
    if (!tileset) return 0;
    // Heights are only given while this is on, and it is costly to leave on.
    tileset.enableCollision = true;
    const height = tileset.getHeight(new Cartographic(lon, lat), scene);
    tileset.enableCollision = false;
    return Number.isFinite(height) ? height : undefined;
  }

  /** Ground height in the middle of the view, asked for only after moving. */
  let known = { lat: 9, lon: 9, range: 1, height: 0 };
  function ground() {
    if (flight || chase || wheel) return known.height;
    const now = looking();
    const moved = Math.hypot(now.lat - known.lat, now.lon - known.lon) * 6.4e6;
    if (now.range > 60_000) return 0;
    if (moved < now.range * 0.5 && now.range > known.range * 0.5)
      return known.height;
    const height = groundAt(now.lat, now.lon);
    if (height !== undefined)
      known = { lat: now.lat, lon: now.lon, range: now.range, height };
    return known.height;
  }

  /** The point in the middle of the screen, or the one right below. */
  function looking() {
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const hit = camera.pickEllipsoid(middle);
    const at = hit
      ? Cartographic.fromCartesian(hit)
      : camera.positionCartographic;
    const range = hit
      ? Cartesian3.distance(hit, camera.positionWC)
      : camera.positionCartographic.height;
    return {
      lat: at.latitude,
      lon: at.longitude,
      range,
      heading: hit ? camera.heading : 0,
      pitch: hit ? camera.pitch : -Cesium.Math.PI_OVER_TWO,
    };
  }

  function poseAt(f, s) {
    const at = f.path.at(s);
    const done = s / f.path.length;
    const turn = smooth(done);
    // Stay above the target for most of the way, then lean into the view.
    const lean = smooth((done - 0.5) / 0.5);
    return poseFor({
      ...at,
      ground: at.height,
      heading: f.from.heading + f.headingTurn * turn,
      pitch:
        f.from.pitch < -1.2
          ? Cesium.Math.lerp(f.from.pitch, f.to.pitch, lean)
          : Cesium.Math.lerp(f.from.pitch, f.to.pitch, turn),
    });
  }

  function place(pose) {
    camera.setView({
      destination: pose.position,
      orientation: { direction: pose.direction, up: pose.up },
    });
  }

  /**
   * Fly to a view. With `live`, the target moves: it is asked where it is for
   * every picture, and the flight ends exactly behind it, still in motion.
   */
  function flyTo(target, { seconds, live } = {}) {
    chase = null;
    wheel = 0;
    camera.cancelFlight();
    const from = looking();
    const to = {
      lat: Cesium.Math.toRadians(target.lat),
      lon: Cesium.Math.toRadians(target.lon),
      range: target.range,
      heading: Cesium.Math.toRadians(target.heading ?? 0),
      pitch: Cesium.Math.toRadians(target.pitch ?? -90),
    };
    to.height = target.height ?? groundAt(to.lat, to.lon) ?? 0;
    const path = createPath(from, to);
    const f = {
      path,
      from,
      to,
      live,
      groundAim: to.height,
      headingTurn: Cesium.Math.negativePiToPi(to.heading - from.heading),
      s: 0,
      v: 0,
      cruise: path.length / (seconds ?? clamp(path.length * 1.35, 1.3, 10)),
    };
    if (still()) {
      place(poseAt(f, path.length));
      flight = null;
      scene.requestRender();
      return Promise.resolve(true);
    }
    // The visitor may have left the camera anywhere; start exactly there and
    // let the difference melt away over the first third of the flight.
    const start = poseAt(f, 0);
    f.slip = Cartesian3.subtract(
      camera.positionWC,
      start.position,
      new Cartesian3(),
    );
    f.twist = Quaternion.multiply(
      turnOf({ direction: camera.directionWC, up: camera.upWC }),
      Quaternion.inverse(turnOf(start), new Quaternion()),
      new Quaternion(),
    );
    flight?.end(false);
    return new Promise((resolve) => {
      f.end = (arrived) => {
        flight = null;
        stopForeseeing();
        resolve(arrived);
      };
      flight = f;
      scene.requestRender();
    });
  }

  /** Bend the rest of the flight to where the target is now. */
  function aimAt(f, { lat, lon, height, heading }) {
    Object.assign(f.to, { lat, lon, height });
    if (heading !== undefined)
      f.headingTurn += Cesium.Math.negativePiToPi(
        heading - f.from.heading - f.headingTurn,
      );
    const done = f.s / f.path.length;
    f.path = createPath(f.from, f.to);
    f.s = done * f.path.length;
  }

  function advanceFlight(f, dt) {
    const now = f.live?.();
    if (now) aimAt(f, now);
    const left = f.path.length - f.s;
    const wanted = Math.min(
      f.cruise * sharpness(),
      left * 2.6 + f.path.length * 0.004,
    );
    f.v += (wanted - f.v) * (1 - Math.exp(-dt * 4));
    f.s = Math.min(f.path.length, f.s + f.v * dt);
    const range = f.path.at(f.s).range;
    // Asking for the height of the ground is slow, so ask only on the way past
    // a few marks, each about three times lower than the last.
    const mark = Math.floor(Math.log(Math.max(range, 1) / 400) / 1.1);
    if (!f.live && range < 40_000) {
      if (mark !== f.mark) {
        f.mark = mark;
        f.groundAim = groundAt(f.to.lat, f.to.lon) ?? f.groundAim;
      }
      const height =
        f.to.height + (f.groundAim - f.to.height) * (1 - Math.exp(-dt * 3));
      aimAt(f, { ...f.to, height, heading: undefined });
    }

    const pose = poseAt(f, f.s);
    const keep = 1 - smooth(f.s / (f.path.length * 0.33));
    if (keep > 0) {
      Cartesian3.add(
        pose.position,
        Cartesian3.multiplyByScalar(f.slip, keep, new Cartesian3()),
        pose.position,
      );
      const twist = Quaternion.slerp(
        Quaternion.IDENTITY,
        f.twist,
        keep,
        new Quaternion(),
      );
      const turn = Matrix3.fromQuaternion(twist);
      Matrix3.multiplyByVector(turn, pose.direction, pose.direction);
      Matrix3.multiplyByVector(turn, pose.up, pose.up);
    }
    place(pose);
    // What is on screen comes first; look ahead only once that is sharp.
    if (sharp < 0.6) stopForeseeing();
    else
      foresee(
        poseAt(
          f,
          Math.min(
            f.path.length,
            f.s + Math.max(f.v, f.cruise * 0.5) * LOOK_AHEAD_SECONDS,
          ),
        ),
      );
    if (f.path.length - f.s < 1e-4) f.end(true);
  }

  /**
   * Ride along behind something that moves. `get` returns where it is now; the
   * wheel changes the distance and a left drag looks around it.
   */
  async function follow(get, { range = 260, pitch = -12, now = false } = {}) {
    const first = get();
    if (!first) return;
    if (now) {
      const from = looking();
      chase = {
        get,
        range: from.range,
        aim: range,
        pitch: Cesium.Math.toDegrees(from.pitch),
        tilt: pitch,
        heading: from.heading,
        turn: 0,
      };
      return scene.requestRender();
    }
    const live = () => {
      const at = get();
      return (
        at && {
          lat: Cesium.Math.toRadians(at.lat),
          lon: Cesium.Math.toRadians(at.lon),
          height: at.altitudeM,
          heading: Cesium.Math.toRadians(at.heading ?? 0),
        }
      );
    };
    const view = { ...first, height: first.altitudeM, range, pitch };
    if (!(await flyTo(view, { live })) || !get()) return;
    chase = { get, range, aim: range, pitch, tilt: pitch, turn: 0 };
    scene.requestRender();
  }

  function advanceChase(c, dt) {
    const at = c.get();
    if (!at) return void (chase = null);
    const ease = 1 - Math.exp(-dt * 1.6);
    if (at.range) c.aim = at.range;
    if (at.pitch) c.tilt = at.pitch;
    c.range *= (c.aim / c.range) ** ease;
    c.pitch += (c.tilt - c.pitch) * ease;
    const wanted = Cesium.Math.toRadians(at.heading ?? 0) + c.turn;
    c.heading ??= wanted;
    c.heading += Cesium.Math.negativePiToPi(wanted - c.heading) * ease;
    place(
      poseFor({
        lat: Cesium.Math.toRadians(at.lat),
        lon: Cesium.Math.toRadians(at.lon),
        ground: at.altitudeM,
        range: c.range,
        heading: c.heading,
        pitch: Cesium.Math.toRadians(c.pitch),
      }),
    );
  }

  /* ---- wheel: one notch becomes a glide, not a jump ---- */

  const ours = new WeakSet();
  function sendWheel(size) {
    // One notch of an ordinary mouse closes about a sixth of the distance.
    const deltaY = size * 3.2;
    const event = new WheelEvent('wheel', {
      deltaY,
      deltaMode: 0,
      clientX: wheelAt.x,
      clientY: wheelAt.y,
      bubbles: true,
      cancelable: true,
    });
    ours.add(event);
    canvas.dispatchEvent(event);
  }
  const onWheel = (event) => {
    if (ours.has(event)) return;
    event.preventDefault();
    event.stopPropagation();
    flight?.end(false);
    if (chase) {
      chase.aim = clamp(chase.aim * 1.0015 ** event.deltaY, 60, 40_000);
      return scene.requestRender();
    }
    const unit = [1, 40, 120][event.deltaMode] ?? 1;
    const size = event.deltaY * unit * (event.ctrlKey ? 8 : 1);
    if (Math.sign(size) !== Math.sign(wheel)) wheel = 0;
    wheel = clamp(wheel + clamp(size, -240, 240), -900, 900);
    wheelAt = { x: event.clientX, y: event.clientY };
    scene.requestRender();
  };
  container.addEventListener('wheel', onWheel, {
    capture: true,
    passive: false,
  });

  function advanceWheel(dt) {
    const step = wheel * (1 - Math.exp(-dt * 7)) * sharpness();
    wheel -= step;
    if (Math.abs(wheel) < 0.5) {
      wheel = 0;
      stopForeseeing();
      return;
    }
    sendWheel(step);
    if (wheel > 0) return;
    const box = canvas.getBoundingClientRect();
    const aim = camera.pickEllipsoid({
      x: wheelAt.x - box.x,
      y: wheelAt.y - box.y,
    });
    if (!aim) return;
    foresee({
      position: Cartesian3.lerp(
        aim,
        camera.positionWC,
        Math.max(0.35, Math.exp(wheel / 450)),
        new Cartesian3(),
      ),
      direction: camera.directionWC,
      up: camera.upWC,
    });
  }

  /* ---- right drag: slide the planet, or the ground when close ---- */

  let drag = null;
  const perPixel = (depth) =>
    (2 * depth * Math.tan(camera.frustum.fovy / 2)) / canvas.clientHeight;
  const onDown = (event) => {
    flight?.end(false);
    wheel = 0;
    controller.enableRotate = controller.enableTilt = !chase;
    if (chase) {
      if (event.button === 2) chase = null;
      else {
        drag = { around: true, x: event.clientX, y: event.clientY };
        return;
      }
    }
    if (event.button !== 2) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    const planet = camera.positionCartographic.height > PLANET_HEIGHT;
    const box = canvas.getBoundingClientRect();
    const at = { x: event.clientX - box.x, y: event.clientY - box.y };
    const hit = planet ? null : camera.pickEllipsoid(at);
    const reach = Cartesian3.subtract(
      hit ?? Cartesian3.ZERO,
      camera.positionWC,
      new Cartesian3(),
    );
    drag = {
      planet,
      x: event.clientX,
      y: event.clientY,
      depth: Cartesian3.dot(reach, camera.directionWC),
    };
  };
  const onMove = (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.around) {
      if (!chase) return void (drag = null);
      chase.turn += dx * 0.006;
      chase.tilt = clamp(chase.tilt - dy * 0.25, -85, -3);
      return scene.requestRender();
    }
    const size = perPixel(drag.depth);
    if (drag.planet) slidePlanet(dx * size, dy * size);
    else slideGround(dx * size, dy * size);
    scene.requestRender();
  };
  const onUp = (event) => {
    if (event.button === 2 || drag?.around) drag = null;
  };

  function slidePlanet(x, y) {
    const before = Cartesian3.clone(camera.position);
    camera.moveLeft(x);
    camera.moveUp(y);
    // Keep the middle of the Earth on screen, so it cannot be lost.
    const home = Cartesian3.normalize(
      Cartesian3.negate(camera.position, new Cartesian3()),
      new Cartesian3(),
    );
    const off = Math.acos(clamp(Cartesian3.dot(home, camera.direction), -1, 1));
    if (off > camera.frustum.fovy * 0.5) camera.position = before;
  }

  function slideGround(x, y) {
    const out = Cartesian3.normalize(camera.position, new Cartesian3());
    const flat = (v) =>
      Cartesian3.normalize(
        Cartesian3.subtract(
          v,
          Cartesian3.multiplyByScalar(
            out,
            Cartesian3.dot(v, out),
            new Cartesian3(),
          ),
          new Cartesian3(),
        ),
        new Cartesian3(),
      );
    const ahead = flat(camera.up);
    const steep = Math.max(
      0.3,
      Math.abs(Cartesian3.dot(camera.direction, out)),
    );
    const move = Cartesian3.add(
      Cartesian3.multiplyByScalar(flat(camera.right), -x, new Cartesian3()),
      Cartesian3.multiplyByScalar(ahead, y / steep, new Cartesian3()),
      new Cartesian3(),
    );
    const far = Cartesian3.magnitude(move);
    if (!far) return;
    const axis = Cartesian3.cross(move, out, new Cartesian3());
    camera.rotate(axis, far / Cartesian3.magnitude(camera.position));
  }

  const noMenu = (event) => event.preventDefault();
  container.addEventListener('contextmenu', noMenu);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', () => (drag = null));

  /** Things that move go first, so the camera never trails one picture behind. */
  const movers = new Set();
  const stop = scene.preUpdate.addEventListener(() => {
    for (const move of movers) move();
    const now = performance.now();
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (flight) advanceFlight(flight, dt);
    else if (chase) advanceChase(chase, dt);
    else if (wheel) advanceWheel(dt);
    else if (!ripple) return;
    if (ripple || flight || wheel)
      world.setView(looking().range, (now - began) / 1000);
    scene.requestRender();
  });

  return {
    flyTo,
    follow,
    before(move) {
      movers.add(move);
      return () => movers.delete(move);
    },
    ground,
    groundAt,
    /** Keep drawing while the ground is moving. */
    setRipple(on) {
      ripple = on;
      scene.requestRender();
    },
    get chasing() {
      return Boolean(chase);
    },
    release() {
      chase = null;
    },
    looking,
    sharpness,
    get moving() {
      return Boolean(flight || wheel);
    },
    destroy() {
      stop();
      measure();
      flight?.end(false);
      container.removeEventListener('wheel', onWheel, { capture: true });
      container.removeEventListener('contextmenu', noMenu);
    },
  };
}
