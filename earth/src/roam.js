/**
 * Low-altitude first-person free roam (GTA-style drone / street cruiser).
 *
 * Uses its own continuous animation loop with smooth velocity damping so
 * holding WASD glides uninterrupted at 60 fps (never stalling in Cesium's
 * requestRenderMode). Ground height is sampled sparsely to avoid GPU stalls.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Cartographic, Matrix3, Matrix4 } = Cesium;
const { clamp, toRadians, toDegrees } = Cesium.Math;
const EARTH_R = 6_371_000;
const ROAM_FOV = toRadians(72);
const MIN_CLEARANCE = 4.5;
const MAX_ALTITUDE = 8_000;
const LOOK_SENS = 0.0042;
const FLOOR_INTERVAL_MS = 1200;

/** Adaptive cruise speed (m/s) from height above ground (m). */
export function roamSpeed(agl, boost = false) {
  const base = clamp(10 + agl * 0.65, 10, 480);
  return boost ? base * 3 : base;
}

const isTyping = () => {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
};

const MOVE_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'KeyC',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export function createRoam({ widget, rig, draw, onChange }) {
  const { camera, canvas } = widget;
  let active = false;
  let lat = 0;
  let lon = 0;
  let alt = 40;
  let floor = 0;
  let targetFloor = 0;
  let heading = 0;
  let pitch = toRadians(-12);
  let vx = 0; // east m/s
  let vy = 0; // north m/s
  let vz = 0; // up m/s
  let lastFrame = 0;
  let lastFloorAt = 0;
  let lastFloorSpot = { lat: 9, lon: 9 };
  let drag = null;
  let raf = 0;
  const keys = new Set();

  function applyPose() {
    const pos = Cartesian3.fromRadians(lon, lat, alt);
    const frame = Cesium.Transforms.eastNorthUpToFixedFrame(pos);
    const turn = Matrix4.getMatrix3(frame, new Matrix3());
    const flat = Math.cos(pitch);
    const toward = new Cartesian3(
      Math.sin(heading) * flat,
      Math.cos(heading) * flat,
      Math.sin(pitch),
    );
    const up = new Cartesian3(
      -Math.sin(heading) * Math.sin(pitch),
      -Math.cos(heading) * Math.sin(pitch),
      flat,
    );
    camera.frustum.fov = ROAM_FOV;
    camera.setView({
      destination: pos,
      orientation: {
        direction: Matrix3.multiplyByVector(turn, toward, new Cartesian3()),
        up: Matrix3.multiplyByVector(turn, up, new Cartesian3()),
      },
    });
  }

  function sampleFloor(force = false) {
    const now = performance.now();
    const moved =
      Math.hypot(lat - lastFloorSpot.lat, lon - lastFloorSpot.lon) * EARTH_R;
    if (!force && (now - lastFloorAt < FLOOR_INTERVAL_MS || moved < 45)) return;
    lastFloorAt = now;
    lastFloorSpot = { lat, lon };
    const h = rig.groundAt(lat, lon);
    if (h !== undefined) {
      targetFloor = h;
      if (force) floor = h;
    }
  }

  function tick() {
    raf = 0;
    if (!active) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;

    let fwd = 0;
    let right = 0;
    let up = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) right += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) right -= 1;
    if (keys.has('KeyE') || keys.has('Space')) up += 1;
    if (keys.has('KeyQ') || keys.has('KeyC')) up -= 1;

    const agl = Math.max(MIN_CLEARANCE, alt - floor);
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const speed = roamSpeed(agl, boost);

    let wantX = 0;
    let wantY = 0;
    let wantZ = 0;
    if (fwd || right) {
      const len = Math.hypot(fwd, right);
      const nf = fwd / len;
      const nr = right / len;
      const sinH = Math.sin(heading);
      const cosH = Math.cos(heading);
      wantY = (nf * cosH - nr * sinH) * speed;
      wantX = (nf * sinH + nr * cosH) * speed;
    }
    if (up) {
      wantZ = up * Math.max(10, agl * 0.85) * (boost ? 2.5 : 1);
    }

    // Smooth acceleration & glide braking so movement feels continuous.
    const damp = 1 - Math.exp(-dt * (fwd || right || up ? 10 : 8));
    vx += (wantX - vx) * damp;
    vy += (wantY - vy) * damp;
    vz += (wantZ - vz) * damp;

    const moving = Math.hypot(vx, vy, vz) > 0.15;
    if (moving) {
      lat = clamp(lat + (vy * dt) / EARTH_R, -1.48, 1.48);
      lon += (vx * dt) / (EARTH_R * Math.max(0.1, Math.cos(lat)));
      alt += vz * dt;
      sampleFloor(false);
    }
    floor += (targetFloor - floor) * (1 - Math.exp(-dt * 4));
    alt = clamp(alt, floor + MIN_CLEARANCE, floor + MAX_ALTITUDE);

    if (moving || drag) {
      applyPose();
      draw();
    }
    // Keep the rAF loop alive continuously while roaming so held keys never stall.
    if (active) raf = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!raf && active) {
      lastFrame = performance.now();
      raf = requestAnimationFrame(tick);
    }
  }

  const onKeyDown = (event) => {
    if (!active || isTyping()) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!MOVE_CODES.has(event.code)) return;
    event.preventDefault();
    keys.add(event.code);
    startLoop();
  };
  const onKeyUp = (event) => keys.delete(event.code);
  const onBlur = () => {
    keys.clear();
    drag = null;
    vx = vy = vz = 0;
  };

  const onDown = (event) => {
    if (!active) return;
    if (event.button !== 0 && event.button !== 2) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drag = { x: event.clientX, y: event.clientY };
  };
  const onMove = (event) => {
    if (!active || !drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    heading = (heading - dx * LOOK_SENS + Math.PI * 2) % (Math.PI * 2);
    pitch = clamp(pitch + dy * LOOK_SENS, toRadians(-82), toRadians(45));
    applyPose();
    draw();
  };
  const onUp = () => (drag = null);

  const onWheel = (event) => {
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    const agl = Math.max(MIN_CLEARANCE, alt - floor);
    const delta = Math.sign(event.deltaY) * Math.max(4, agl * 0.14);
    alt = clamp(alt + delta, floor + MIN_CLEARANCE, floor + MAX_ALTITUDE);
    applyPose();
    draw();
  };

  addEventListener('keydown', onKeyDown, true);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  widget.container.addEventListener('wheel', onWheel, {
    capture: true,
    passive: false,
  });

  async function enter() {
    if (active) return true;
    const current = rig.looking();
    if (current.range > 1800) {
      const target = rig.aimed() ?? current;
      const arrived = await rig.flyTo({
        lat: toDegrees(target.lat),
        lon: toDegrees(target.lon),
        range: 95,
        heading: toDegrees(current.heading),
        pitch: -18,
      });
      if (!arrived) return false;
    }
    const pos = Cartographic.fromCartesian(camera.positionWC);
    lat = pos.latitude;
    lon = pos.longitude;
    sampleFloor(true);
    alt = clamp(pos.height, floor + 18, floor + MAX_ALTITUDE);
    heading = camera.heading;
    pitch = clamp(camera.pitch, toRadians(-45), toRadians(15));
    vx = vy = vz = 0;
    active = true;
    rig.setRoaming(true);
    applyPose();
    onChange?.({ roaming: true });
    draw();
    startLoop();
    return true;
  }

  function leave() {
    if (!active) return;
    active = false;
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    keys.clear();
    drag = null;
    vx = vy = vz = 0;
    rig.setRoaming(false);
    onChange?.({ roaming: false });
    draw();
  }

  return {
    get active() {
      return active;
    },
    get at() {
      return active
        ? {
            lat: toDegrees(lat),
            lon: toDegrees(lon),
            agl: Math.round(Math.max(0, alt - floor)),
            heading: toDegrees(heading),
            pitch: toDegrees(pitch),
          }
        : null;
    },
    enter,
    leave,
    toggle() {
      return active ? (leave(), Promise.resolve(false)) : enter();
    },
    destroy() {
      leave();
      removeEventListener('keydown', onKeyDown, true);
      removeEventListener('keyup', onKeyUp);
      removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      widget.container.removeEventListener('wheel', onWheel, { capture: true });
    },
  };
}
