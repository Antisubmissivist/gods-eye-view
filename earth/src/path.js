/**
 * The smoothest way to move and zoom at once (van Wijk and Nuij, 2003): equal
 * steps along it look like equal changes on screen. A long hop rises first, and
 * a dive shrinks the view by the same share every second.
 *
 * `height` is where the thing looked at stands above sea level. It counts as
 * distance like any other, so a flight to an aircraft climbs on the way.
 */
const EARTH = 6_371_000;
const RHO = 1.25;

/** Distance to the spot when standing in the street, and where that begins. */
export const LANDED = 3;
const SWING = 45;

/**
 * How much a flight belongs to the street: 0 from 45 m up, 1 on the ground.
 * In between, the camera turns from looking down to looking ahead.
 */
export function nearGround(range) {
  const t = Math.log(range / LANDED) / Math.log(SWING / LANDED);
  const up = Math.min(1, Math.max(0, t));
  return 1 - up * up * (3 - 2 * up);
}

/**
 * Where to look so that a spot appears `up` pixels above the middle, because
 * the lower part of the globe is covered. The distance to the spot stays the
 * same. `focal` is the distance to the screen in pixels; angles in radians.
 */
export function lifted(view, up, focal) {
  const { lat, lon, range, pitch, heading } = view;
  // Seen from far out the ground is a ball and this flat sum is wrong.
  if (!(up > 0) || range > 8_000_000) return view;
  const turn = Math.atan(up / focal);
  const middle = Math.min(Math.PI / 2, -pitch + turn);
  const spot = middle - turn;
  const height = range * Math.sin(spot);
  const back = range * Math.cos(spot) - height / Math.tan(middle);
  return {
    ...view,
    lat: lat - (back / EARTH) * Math.cos(heading),
    lon: lon - ((back / EARTH) * Math.sin(heading)) / Math.cos(lat),
    range: height / Math.sin(middle),
    pitch: -middle,
  };
}

const toVector = ({ lat, lon }) => [
  Math.cos(lat) * Math.cos(lon),
  Math.cos(lat) * Math.sin(lon),
  Math.sin(lat),
];

/** A point on the great circle, 0 at `a` and 1 at `b`. */
function between(a, b, t) {
  const dot = Math.min(
    1,
    Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]),
  );
  const angle = Math.acos(dot);
  const s = Math.sin(angle);
  const [p, q] =
    s < 1e-9
      ? [1 - t, t]
      : [Math.sin((1 - t) * angle) / s, Math.sin(t * angle) / s];
  const v = a.map((value, i) => value * p + b[i] * q);
  return {
    lat: Math.atan2(v[2], Math.hypot(v[0], v[1])),
    lon: Math.atan2(v[1], v[0]),
  };
}

export function createPath(from, to) {
  const a = toVector(from);
  const b = toVector(to);
  const dot = Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
  const low = from.height ?? 0;
  const rise = (to.height ?? 0) - low;
  const far = Math.hypot(Math.acos(Math.max(-1, dot)) * EARTH, rise);
  const along = (share) => ({
    ...between(a, b, share),
    height: low + rise * share,
  });
  const w0 = from.range;
  const w1 = to.range;
  const rho2 = RHO * RHO;
  // Hardly any sideways motion: only zoom.
  if (far < Math.min(w0, w1) * 1e-3) {
    const turn = Math.log(w1 / w0) / RHO;
    const length = Math.max(Math.abs(turn), 0.05);
    return {
      length,
      at: (s) => ({
        ...along(s / length),
        range: w0 * (w1 / w0) ** (s / length),
      }),
    };
  }
  const grow = (w, sign) =>
    (w1 * w1 - w0 * w0 + sign * rho2 * rho2 * far * far) / (2 * w * rho2 * far);
  const r0 = -Math.asinh(grow(w0, 1));
  const r1 = -Math.asinh(grow(w1, -1));
  const length = (r1 - r0) / RHO;
  const moved = (s) =>
    (w0 * (Math.cosh(r0) * Math.tanh(RHO * s + r0) - Math.sinh(r0))) /
    (rho2 * far);
  return {
    length,
    at: (s) => ({
      ...along(Math.min(1, Math.max(0, moved(s)))),
      range: (w0 * Math.cosh(r0)) / Math.cosh(RHO * s + r0),
    }),
  };
}
