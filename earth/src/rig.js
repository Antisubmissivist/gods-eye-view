/**
 * The camera operator. One unbroken shot from the whole Earth to a street.
 *
 * Google's Earth is a tree of ever finer pieces. A camera that outruns them
 * shows a blur that snaps sharp. So every move here does two things: it asks
 * for the pieces that will be needed about a second from now, and it slows
 * down while the pieces in front of it are still coarse.
 */
import * as Cesium from 'cesium';
import { LANDED, createPath, nearGround } from './path.js';

const { Cartesian3, Cartographic, Matrix3, Matrix4, Quaternion } = Cesium;
const LOOK_AHEAD_SECONDS = 1.3;
/** Above this height a right drag slides the planet; below, it turns the map. */
const PLANET_HEIGHT = 3_000_000;
/** How wide the camera sees along the longer side of the screen. */
export const AIR_ANGLE = Cesium.Math.toRadians(60);
/** No land lies this low; the shore of the Dead Sea is at about -410 m. */
const SEABED = -500;
/** Height of the lens in street pictures. */
const EYE = 2.5;
/** A flight to or from the street looks down this steeply until it is low. */
const DIVE = Cesium.Math.toRadians(-62);
/** Turning by hand: radians for a pixel, and the flattest view allowed. */
const TURN = 0.006;
const FLATTEST = Cesium.Math.toRadians(-10);
/** A right drag either turns or tilts, decided after this many pixels. */
const DECIDE = 5;
const { clamp, lerp } = Cesium.Math;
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
  // The right button is ours, with or without a key held down.
  controller.tiltEventTypes = [
    CameraEventType.MIDDLE_DRAG,
    CameraEventType.PINCH,
    {
      eventType: CameraEventType.LEFT_DRAG,
      modifier: Cesium.KeyboardEventModifier.CTRL,
    },
  ];
  controller.zoomEventTypes = [CameraEventType.WHEEL, CameraEventType.PINCH];
  let flight = null;
  let chase = null;
  let orbit = null;
  let roaming = false;
  let ripple = false;
  const began = performance.now();
  let wheel = 0;
  let wheelAt = { x: 0, y: 0 };
  let last = performance.now();
  /** The view while the street pictures cover the globe, at least in part. */
  let street = null;
  let streetAngle = Cesium.Math.toRadians(90);
  let onStreet = () => {};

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

  const floorCache = new Map();

  function groundAt(lat, lon, { exact = false } = {}) {
    const { tileset } = world;
    if (!tileset || !tileset.show) return 0;
    const key = `${Math.round(lat * 140_000)},${Math.round(lon * 140_000)}`;
    const now = performance.now();
    const cached = floorCache.get(key);
    if (!exact && cached && now - cached.at < 30_000) return cached.h;
    // Never stall the GPU pipeline during active dragging, zooming, or flying.
    if (!exact && (drag || Math.abs(wheel) > 1 || flight)) return cached?.h;
    // Heights are only given while this is on, and it is costly to leave on.
    tileset.enableCollision = true;
    const height = tileset.getHeight(new Cartographic(lon, lat), scene);
    tileset.enableCollision = false;
    if (!Number.isFinite(height)) return cached?.h;
    // In the sea Google shows the bottom, kilometres down. Stay above water.
    const clean = height < SEABED ? 0 : height;
    if (floorCache.size > 256) floorCache.clear();
    floorCache.set(key, { h: clean, at: now });
    return clean;
  }

  /** Ground height in the middle of the view, asked for only after moving. */
  let known = { lat: 9, lon: 9, range: 1, height: 0 };
  function ground() {
    if (flight || chase || wheel || street) return known.height;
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

  /** The ground in the middle of the screen; hills move it from the sea level. */
  function pierce() {
    const { tileset } = world;
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    if (!tileset?.pick) return camera.pickEllipsoid(middle) ?? null;
    tileset.enableCollision = true;
    const hit = tileset.pick(camera.getPickRay(middle), scene);
    tileset.enableCollision = false;
    return hit ?? null;
  }
  function aimed() {
    const hit = pierce();
    if (!hit) return null;
    const { latitude: lat, longitude: lon } = Cartographic.fromCartesian(hit);
    return { lat, lon };
  }

  /** The point in the middle of the screen, or the one right below. */
  function looking() {
    if (street) return street;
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
    const { from, to } = f;
    const low = from.street || to.street ? nearGround(at.range) : 0;
    const first = from.street ? DIVE : from.pitch;
    const second = to.street ? DIVE : to.pitch;
    const ahead = !to.street
      ? from.pitch
      : !from.street
        ? to.pitch
        : lerp(from.pitch, to.pitch, turn);
    const view = {
      ...at,
      heading: from.heading + f.headingTurn * turn,
      pitch: lerp(lerp(first, second, first < -1.2 ? lean : turn), ahead, low),
    };
    return {
      ...poseFor({ ...view, ground: view.height }),
      low,
      street: low > 0 ? { ...view, street: true } : null,
    };
  }

  function place(pose, { quiet = false } = {}) {
    const low = pose.low ?? 0;
    const was = street;
    street = pose.street ?? null;
    camera.frustum.fov = lerp(AIR_ANGLE, streetAngle, low);
    camera.setView({
      destination: pose.position,
      orientation: { direction: pose.direction, up: pose.up },
    });
    if (!quiet && (street || was))
      onStreet({
        low,
        heading: Cesium.Math.toDegrees(camera.heading),
        pitch: Cesium.Math.toDegrees(camera.pitch),
        angle: camera.frustum.fov,
      });
  }

  /** Keep the hidden globe where the visitor has walked to, for the way up. */
  function stand({ lat, lon, heading, pitch, angle }, { walked } = {}) {
    if (flight || !street) return;
    const spot = {
      lat: Cesium.Math.toRadians(lat),
      lon: Cesium.Math.toRadians(lon),
    };
    const ground = walked ? groundAt(spot.lat, spot.lon) : undefined;
    const view = {
      ...spot,
      height: ground === undefined ? street.height : ground + EYE,
      range: LANDED,
      heading: Cesium.Math.toRadians(heading),
      pitch: Cesium.Math.toRadians(pitch),
      street: true,
    };
    streetAngle = angle;
    const pose = poseFor({ ...view, ground: view.height });
    place({ ...pose, low: 1, street: view }, { quiet: true });
    if (walked) scene.requestRender();
  }

  /**
   * Fly to a view. With `live`, the target moves: it is asked where it is for
   * every picture, and the flight ends exactly behind it, still in motion.
   */
  function flyTo(target, { seconds, live } = {}) {
    chase = null;
    orbit = null;
    wheel = 0;
    camera.cancelFlight();
    const from = looking();
    const to = {
      lat: Cesium.Math.toRadians(target.lat),
      lon: Cesium.Math.toRadians(target.lon),
      range: target.street ? LANDED : target.range,
      heading: Cesium.Math.toRadians(target.heading ?? 0),
      pitch: Cesium.Math.toRadians(target.pitch ?? -90),
      street: target.street,
    };
    to.height = target.height ?? aimHeight(to) ?? 0;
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
      elapsed: 0,
      duration:
        seconds ?? clamp(path.length * (to.street ? 0.65 : 0.72), 1.1, 3.8),
      cruise:
        path.length /
        (seconds ?? clamp(path.length * (to.street ? 0.65 : 0.72), 1.1, 3.8)),
      groundSampled: false,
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

  /** The ground at the end of a flight, or the eye of someone standing there. */
  function aimHeight({ lat, lon, street: standing }) {
    const height = groundAt(lat, lon);
    return standing && height !== undefined ? height + EYE : height;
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
    // Keep flights fluid and continuous: never brake to a crawl waiting on tiles.
    const floorSpeed = f.to.street ? 1 : 0.72 + 0.28 * sharpness();
    f.elapsed += dt * floorSpeed;
    const progress = clamp(f.elapsed / f.duration, 0, 1);
    // Smooth cubic ease-in-out along the van Wijk path.
    const eased =
      progress < 0.5
        ? 4 * progress * progress * progress
        : 1 - (-2 * progress + 2) ** 3 / 2;
    f.s = f.path.length * eased;
    const range = f.path.at(f.s).range;
    // Sample ground height at most once on final low approach so GPU never stutters.
    if (!f.live && !f.groundSampled && range < 2_500) {
      f.groundSampled = true;
      const g = aimHeight(f.to);
      if (g !== undefined) f.groundAim = g;
    }
    if (!f.live && f.groundSampled) {
      const height =
        f.to.height + (f.groundAim - f.to.height) * (1 - Math.exp(-dt * 4));
      if (Math.abs(height - f.to.height) > 0.2)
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
    foresee(
      poseAt(
        f,
        Math.min(
          f.path.length,
          f.s + f.cruise * LOOK_AHEAD_SECONDS,
        ),
      ),
    );
    if (progress >= 1 || f.path.length - f.s < (f.to.street ? 0.04 : 1e-4))
      f.end(true);
  }

  /**
   * Ride along behind something that moves, or sit in the front cab (`cab`).
   * `get` returns where it is now; the wheel changes distance and drag looks around.
   */
  async function follow(
    get,
    { range = 260, pitch = -12, now = false, cab = false } = {},
  ) {
    const first = get();
    if (!first) return;
    if (cab) {
      flight?.end(false);
      orbit = null;
      wheel = 0;
      const heading = Cesium.Math.toRadians(first.heading ?? 0);
      chase = {
        get,
        cab: true,
        range: 1,
        aim: 1,
        pitch: -4,
        tilt: -4,
        heading,
        turn: 0,
      };
      camera.frustum.fov = Cesium.Math.toRadians(74);
      scene.requestRender();
      return;
    }
    if (now) {
      const from = looking();
      chase = {
        get,
        cab: false,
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
    chase = { get, cab: false, range, aim: range, pitch, tilt: pitch, turn: 0 };
    scene.requestRender();
  }

  function advanceChase(c, dt) {
    const at = c.get();
    if (!at) {
      if (c.cab) camera.frustum.fov = AIR_ANGLE;
      return void (chase = null);
    }
    const ease = 1 - Math.exp(-dt * (c.cab ? 4.5 : 1.6));
    if (c.cab) {
      const trackHeading = Cesium.Math.toRadians(at.heading ?? 0);
      const wanted = trackHeading + c.turn;
      c.heading ??= wanted;
      c.heading += Cesium.Math.negativePiToPi(wanted - c.heading) * ease;
      c.pitch += (c.tilt - c.pitch) * ease;
      // Sit right at the front cab nose, 4 m above the rail.
      const lead = at.train?.kind === 'shinkansen' ? 40 : 24;
      const latRad = Cesium.Math.toRadians(at.lat);
      const lonRad = Cesium.Math.toRadians(at.lon);
      const dLat = (Math.cos(trackHeading) * lead) / 6_371_000;
      const dLon =
        (Math.sin(trackHeading) * lead) /
        (6_371_000 * Math.max(0.1, Math.cos(latRad)));
      const eye = Cartesian3.fromRadians(
        lonRad + dLon,
        latRad + dLat,
        at.altitudeM + 4.2,
      );
      const frame = Cesium.Transforms.eastNorthUpToFixedFrame(eye);
      const turn = Matrix4.getMatrix3(frame, new Matrix3());
      const pitchRad = Cesium.Math.toRadians(c.pitch);
      const flat = Math.cos(pitchRad);
      const toward = new Cartesian3(
        Math.sin(c.heading) * flat,
        Math.cos(c.heading) * flat,
        Math.sin(pitchRad),
      );
      const up = new Cartesian3(
        -Math.sin(c.heading) * Math.sin(pitchRad),
        -Math.cos(c.heading) * Math.sin(pitchRad),
        flat,
      );
      camera.setView({
        destination: eye,
        orientation: {
          direction: Matrix3.multiplyByVector(turn, toward, new Cartesian3()),
          up: Matrix3.multiplyByVector(turn, up, new Cartesian3()),
        },
      });
      return;
    }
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
    if (ours.has(event) || roaming) return;
    event.preventDefault();
    event.stopPropagation();
    flight?.end(false);
    orbit = null;
    if (chase) {
      if (chase.cab) return;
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

  /* ---- right drag: slide the planet; close to the ground, turn the map ---- */

  /** Hold on to the ground in the middle; `yaw` and `tilt` are still to do. */
  function startOrbit() {
    const spot = pierce();
    // Looking at the sky there is nothing to go around, so turn on the spot.
    const pivot = spot ?? Cartesian3.clone(camera.positionWC);
    const up = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(
      pivot,
      new Cartesian3(),
    );
    orbit = { pivot, up, yaw: 0, tilt: 0, soft: 16 };
  }

  function advanceOrbit(o, dt) {
    const share = 1 - Math.exp(-dt * o.soft);
    const steepness = Math.asin(
      clamp(Cartesian3.dot(camera.directionWC, o.up), -1, 1),
    );
    const yaw = o.yaw * share;
    const tilt =
      clamp(
        steepness + o.tilt * share,
        -Cesium.Math.PI_OVER_TWO + 1e-3,
        Math.max(FLATTEST, steepness),
      ) - steepness;
    o.yaw -= yaw;
    o.tilt -= o.tilt * share;
    // One stiff turn of place, direction and up: nothing can jump.
    const turn = Matrix3.fromQuaternion(
      Quaternion.multiply(
        // Seen from above, a growing heading runs clockwise.
        Quaternion.fromAxisAngle(o.up, -yaw),
        Quaternion.fromAxisAngle(camera.rightWC, tilt),
        new Quaternion(),
      ),
    );
    const turned = (v) => Matrix3.multiplyByVector(turn, v, new Cartesian3());
    const arm = Cartesian3.subtract(
      camera.positionWC,
      o.pivot,
      new Cartesian3(),
    );
    camera.setView({
      destination: Cartesian3.add(o.pivot, turned(arm), new Cartesian3()),
      orientation: {
        direction: turned(camera.directionWC),
        up: turned(camera.upWC),
      },
    });
    if (!drag && Math.abs(o.yaw) + Math.abs(o.tilt) < 1e-4) orbit = null;
  }

  /** Which way is up on the screen, by the compass of the spot looked at. */
  function headingAt(up) {
    const east = Cartesian3.normalize(
      Cartesian3.cross(Cartesian3.UNIT_Z, up, new Cartesian3()),
      new Cartesian3(),
    );
    const north = Cartesian3.cross(up, east, new Cartesian3());
    // Straight down, only the top of the screen still points somewhere.
    const steep = Math.abs(Cartesian3.dot(camera.directionWC, up)) > 0.999;
    const way = steep ? camera.upWC : camera.directionWC;
    return Math.atan2(Cartesian3.dot(way, east), Cartesian3.dot(way, north));
  }

  /** Turn the map back until north is at the top. */
  function faceNorth() {
    if (flight || chase || street) return;
    startOrbit();
    orbit.yaw = -headingAt(orbit.up);
    orbit.soft = 7;
    scene.requestRender();
  }

  let drag = null;
  const perPixel = (depth) =>
    (2 * depth * Math.tan(camera.frustum.fovy / 2)) / canvas.clientHeight;
  const onDown = (event) => {
    if (roaming) return;
    flight?.end(false);
    wheel = 0;
    orbit = null;
    controller.enableRotate = controller.enableTilt = !chase;
    const at = { x: event.clientX, y: event.clientY };
    if (chase) return void (drag = { around: true, ...at });
    if (event.button !== 2) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    if (camera.positionCartographic.height > PLANET_HEIGHT) {
      const depth = -Cartesian3.dot(camera.positionWC, camera.directionWC);
      drag = { planet: true, depth, ...at };
      return;
    }
    startOrbit();
    drag = { from: at, ...at };
  };
  const onMove = (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.around) {
      if (!chase) return void (drag = null);
      chase.turn -= dx * TURN;
      chase.tilt = clamp(
        chase.tilt + dy * 0.25,
        chase.cab ? -30 : -85,
        chase.cab ? 25 : -3,
      );
      return scene.requestRender();
    }
    if (drag.planet) {
      const size = perPixel(drag.depth);
      slidePlanet(dx * size, dy * size);
      return scene.requestRender();
    }
    if (!orbit) return;
    if (!drag.way) {
      const across = Math.abs(event.clientX - drag.from.x);
      const along = Math.abs(event.clientY - drag.from.y);
      if (Math.max(across, along) < DECIDE) return;
      drag.way = across >= along ? 'turn' : 'tilt';
    }
    if (drag.way === 'turn') orbit.yaw -= dx * TURN;
    else orbit.tilt += dy * TURN * 0.7;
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
    else if (orbit) advanceOrbit(orbit, dt);
    else if (!ripple) return;
    if (ripple || flight || wheel)
      world.setView(looking().range, (now - began) / 1000);
    scene.requestRender();
  });

  /** Keep things the same size on screen when the globe's box has changed. */
  function rescale(ratio) {
    if (street || flight) return;
    if (chase) {
      chase.range *= ratio;
      return;
    }
    const middle = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    const hit = camera.pickEllipsoid(middle);
    if (!hit) return;
    camera.setView({
      destination: Cartesian3.lerp(
        hit,
        camera.positionWC,
        ratio,
        new Cartesian3(),
      ),
      orientation: {
        direction: Cartesian3.clone(camera.directionWC),
        up: Cartesian3.clone(camera.upWC),
      },
    });
  }

  return {
    flyTo,
    follow,
    rescale,
    faceNorth,
    stand,
    /** Hear how much of the view belongs to the street, for every picture. */
    watchStreet(listener) {
      onStreet = listener;
    },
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
    get roaming() {
      return roaming;
    },
    setRoaming(on) {
      roaming = Boolean(on);
      if (roaming) {
        flight?.end(false);
        chase = null;
        orbit = null;
        wheel = 0;
      }
      controller.enableInputs = !roaming;
      if (!roaming) camera.frustum.fov = AIR_ANGLE;
      scene.requestRender();
    },
    release() {
      const was = chase;
      const spot = was?.get?.();
      chase = null;
      drag = null;
      orbit = null;
      wheel = 0;
      controller.enableRotate = true;
      controller.enableTilt = true;
      controller.enableInputs = !roaming;
      if (was?.cab) camera.frustum.fov = AIR_ANGLE;
      // Pull gently up to a safe overview angle so dragging after exiting cab/rail
      // chase never whips the camera across the horizon.
      if (spot && (was?.cab || camera.pitch > Cesium.Math.toRadians(-20))) {
        void flyTo(
          {
            lat: spot.lat,
            lon: spot.lon,
            range: 280,
            heading: Cesium.Math.toDegrees(camera.heading),
            pitch: -36,
          },
          { seconds: 0.55 },
        );
      } else {
        scene.requestRender();
      }
    },
    looking,
    aimed,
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
