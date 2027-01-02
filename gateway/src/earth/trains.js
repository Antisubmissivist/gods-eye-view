/**
 * Live rail and Shinkansen positions from Transitous (`/api/v1/map/trips`).
 *
 * Preserves exact railway curvature: decodes full polylines losslessly, trims
 * long Shinkansen legs to the active time window with a 1.8 m Douglas-Peucker
 * tolerance so bullet trains stay locked on the real tracks instead of cutting
 * corners across buildings or trees. Balances bullet trains and commuter rail.
 */
import { takeCall } from '../ai-budget.js';
import { JOURNEYS_PER_DAY } from './transit.js';

const AGENT = 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)';
const MOST_TRAINS = 125;
const METRES_PER_DEG = 111_200;
const RAIL_MODES = new Set([
  'HIGHSPEED_RAIL',
  'LONG_DISTANCE',
  'NIGHT_RAIL',
  'REGIONAL_FAST_RAIL',
  'REGIONAL_RAIL',
  'RAIL',
  'METRO',
  'SUBWAY',
  'TRAM',
  'BUS',
]);

/** Losslessly decode a Google encoded polyline into `[lon, lat][]`. */
export function decodeFullPolyline(packed, scale = 1e5) {
  const points = [];
  const at = [0, 0];
  let i = 0;
  while (i < packed.length) {
    for (const axis of [0, 1]) {
      let bits = 0;
      let shift = 0;
      let byte;
      do {
        byte = packed.charCodeAt(i++) - 63;
        bits |= (byte & 31) << shift;
        shift += 5;
      } while (byte >= 32);
      at[axis] += bits & 1 ? ~(bits >> 1) : bits >> 1;
    }
    points.push([at[1] / scale, at[0] / scale]);
  }
  return points;
}

/** Perpendicular distance (metres) from point P to segment AB. */
function perpMetres(p, a, b, cosLat) {
  const ax = a[0] * cosLat;
  const ay = a[1];
  const bx = b[0] * cosLat;
  const by = b[1];
  const px = p[0] * cosLat;
  const py = p[1];
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-16) return Math.hypot(px - ax, py - ay) * METRES_PER_DEG;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) * METRES_PER_DEG;
}

/** Douglas-Peucker simplification keeping every curve within `tolMetres`. */
export function simplifyTrack(points, tolMetres = 1.8) {
  if (points.length <= 2) return points;
  const cosLat = Math.max(0.1, Math.cos((points[0][1] * Math.PI) / 180));
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    let bestIdx = -1;
    let bestDist = tolMetres;
    for (let i = start + 1; i < end; i++) {
      const d = perpMetres(points[i], points[start], points[end], cosLat);
      if (d > bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1) {
      keep[bestIdx] = 1;
      stack.push([start, bestIdx], [bestIdx, end]);
    }
  }
  const out = [];
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push(points[i]);
  return out;
}

/** Decode a Transitous polyline, auto-matching 1e5 vs 1e6 without cutting curves. */
export function decodeTrack(packed, from, to) {
  if (!packed) {
    return from && to
      ? [
          [from.lon, from.lat],
          [to.lon, to.lat],
        ]
      : null;
  }
  let line = decodeFullPolyline(packed, 1e5);
  if (line.length >= 2 && from) {
    const err5 =
      Math.abs(line[0][1] - from.lat) + Math.abs(line[0][0] - from.lon);
    if (err5 > 0.5) {
      const line6 = decodeFullPolyline(packed, 1e6);
      const err6 =
        Math.abs(line6[0][1] - from.lat) + Math.abs(line6[0][0] - from.lon);
      if (err6 < err5) line = line6;
    }
  }
  return line.length >= 2 ? line : null;
}

/**
 * Slice a long rail leg to the exact sub-span active around `[now-60s, now+420s]`
 * while preserving true track curvature within 1.8 metres.
 */
export function trimActiveLeg(leg, now) {
  const span = leg.arr - leg.dep;
  if (span <= 0 || leg.path.length < 2) return leg;
  const full = leg.path;
  // For short urban legs (< 12 min), keep full curve simplified to 1.8 m.
  if (span <= 720_000) {
    return {
      ...leg,
      path: simplifyTrack(full, 1.8).map(([lon, lat]) => [
        Number(lon.toFixed(6)),
        Number(lat.toFixed(6)),
      ]),
    };
  }
  // For long Shinkansen legs (e.g. Shin-Yokohama -> Nagoya), extract only the
  // window around `now` so we keep meter-accurate curves at tiny payload size.
  const u0 = Math.max(0, (now - 90_000 - leg.dep) / span);
  const u1 = Math.min(1, (now + 450_000 - leg.dep) / span);
  if (u1 <= u0) return leg;

  const cum = [0];
  for (let i = 1; i < full.length; i++) {
    const [lon0, lat0] = full[i - 1];
    const [lon1, lat1] = full[i];
    const cos = Math.cos(((lat0 + lat1) * Math.PI) / 360);
    cum.push(
      cum[i - 1] +
        Math.hypot(lat1 - lat0, (lon1 - lon0) * cos) * METRES_PER_DEG,
    );
  }
  const total = cum[cum.length - 1];
  const dStart = total * u0;
  const dEnd = total * u1;

  const interpAt = (target) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < target) i += 1;
    const d0 = cum[i - 1];
    const d1 = cum[i];
    const f = d1 > d0 ? (target - d0) / (d1 - d0) : 0;
    return [
      full[i - 1][0] + (full[i][0] - full[i - 1][0]) * f,
      full[i - 1][1] + (full[i][1] - full[i - 1][1]) * f,
    ];
  };

  const sliced = [interpAt(dStart)];
  for (let i = 0; i < full.length; i++) {
    if (cum[i] > dStart && cum[i] < dEnd) sliced.push(full[i]);
  }
  sliced.push(interpAt(dEnd));

  return {
    ...leg,
    dep: Math.round(leg.dep + u0 * span),
    arr: Math.round(leg.dep + u1 * span),
    path: simplifyTrack(sliced, 1.8).map(([lon, lat]) => [
      Number(lon.toFixed(6)),
      Number(lat.toFixed(6)),
    ]),
  };
}

/** Normalize one Transitous map trip record, or null if unusable. */
export function trainFromTrip(row, now = Date.now()) {
  const mode = String(row?.mode || '').toUpperCase();
  if (!RAIL_MODES.has(mode)) return null;
  const dep = Date.parse(row.departure || row.scheduledDeparture || '');
  const arr = Date.parse(row.arrival || row.scheduledArrival || '');
  if (!Number.isFinite(dep) || !Number.isFinite(arr) || arr <= dep) return null;
  const from = row.from;
  const to = row.to;
  if (!Number.isFinite(from?.lat) || !Number.isFinite(to?.lat)) return null;
  const path = decodeTrack(row.polyline, from, to);
  if (!path) return null;
  const first = row.trips?.[0] ?? {};
  const id = String(first.tripId || `${from.stopId}-${to.stopId}-${dep}`);
  const name =
    String(first.routeShortName || first.tripShortName || '').trim() ||
    (mode === 'HIGHSPEED_RAIL'
      ? 'Shinkansen'
      : mode === 'BUS'
        ? 'Bus'
        : 'Train');
  const rawColor = String(row.routeColor || '').replace(/^#/, '');
  const color = /^[0-9a-f]{6}$/i.test(rawColor) ? `#${rawColor}` : null;
  const trimmed = trimActiveLeg({ dep, arr, path, from: from.name || null, to: to.name || null }, now);
  return {
    id,
    name,
    mode,
    kind:
      mode === 'HIGHSPEED_RAIL'
        ? 'shinkansen'
        : mode === 'BUS'
          ? 'bus'
          : 'train',
    color,
    from: trimmed.from,
    to: trimmed.to,
    dep: trimmed.dep,
    arr: trimmed.arr,
    realTime: Boolean(row.realTime),
    path: trimmed.path,
  };
}

/** Query active moving trains in a bounding box, keeping both Shinkansen & local rail. */
export async function trainsIn({ south, west, north, east }, env) {
  if (!(await takeCall(env, 'transitous', JOURNEYS_PER_DAY))) {
    return { at: Date.now(), trains: [], limited: true };
  }
  const now = Date.now();
  const start = new Date(now - 15_000).toISOString();
  const end = new Date(now + 360_000).toISOString();
  const areaDeg2 = Math.abs((north - south) * (east - west));
  // Snapped 0.6 x 0.6 city boxes have area ~0.36; keep zoom=14 so local rail & buses load.
  const zoom = areaDeg2 <= 0.55 ? '14' : '12';
  const query = new URLSearchParams({
    min: `${north.toFixed(3)},${west.toFixed(3)}`,
    max: `${south.toFixed(3)},${east.toFixed(3)}`,
    startTime: start,
    endTime: end,
    zoom,
  });
  const response = await fetch(
    `https://api.transitous.org/api/v1/map/trips?${query}`,
    {
      headers: { 'User-Agent': AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(14_000),
    },
  );
  if (!response.ok) throw new Error(`transitous trains HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) return { at: now, trains: [] };

  const grouped = new Map();
  for (const row of rows) {
    const leg = trainFromTrip(row, now);
    if (!leg) continue;
    let entry = grouped.get(leg.id);
    if (!entry) {
      entry = {
        id: leg.id,
        name: leg.name,
        mode: leg.mode,
        kind: leg.kind,
        color: leg.color,
        realTime: leg.realTime,
        legs: [],
      };
      grouped.set(leg.id, entry);
    }
    entry.legs.push({
      from: leg.from,
      to: leg.to,
      dep: leg.dep,
      arr: leg.arr,
      path: leg.path,
    });
  }

  const bullets = [];
  const locals = [];
  const buses = [];
  for (const entry of grouped.values()) {
    entry.legs.sort((a, b) => a.dep - b.dep);
    const first = entry.legs[0];
    const last = entry.legs[entry.legs.length - 1];
    if (last.arr <= now + 15_000 || first.dep > now + 240_000) continue;
    const item = {
      id: entry.id,
      name: entry.name,
      mode: entry.mode,
      kind: entry.kind,
      color: entry.color,
      realTime: entry.realTime,
      from: first.from,
      to: last.to,
      dep: first.dep,
      arr: last.arr,
      path: first.path,
      legs: entry.legs.slice(0, 6),
    };
    if (item.kind === 'shinkansen') bullets.push(item);
    else if (item.kind === 'bus') buses.push(item);
    else locals.push(item);
  }

  const byLive = (a, b) => {
    const aLive = a.dep <= now && now <= a.arr ? 0 : 1;
    const bLive = b.dep <= now && now <= b.arr ? 0 : 1;
    return aLive !== bLive ? aLive - bLive : a.dep - b.dep;
  };
  bullets.sort(byLive);
  locals.sort(byLive);
  buses.sort(byLive);

  // Reserve room for Shinkansen, commuter trains (JR/Enshu/Yamanote), and live GTFS buses.
  const pickedBullets = bullets.slice(0, 40);
  const pickedBuses = buses.slice(0, 25);
  const pickedLocals = locals.slice(
    0,
    MOST_TRAINS - pickedBullets.length - pickedBuses.length,
  );
  const trains = [...pickedBullets, ...pickedLocals, ...pickedBuses];

  return { at: now, trains };
}
