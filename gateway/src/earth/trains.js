/**
 * Live rail and Shinkansen positions from Transitous (`/api/v1/map/trips`).
 *
 * Groups consecutive legs of the same trip into a multi-segment journey so
 * trains glide continuously across stations instead of freezing after one stop.
 * Filters strictly to moving trips active around `now`.
 */
import { takeCall } from '../ai-budget.js';
import { readLine } from './google.js';
import { JOURNEYS_PER_DAY } from './transit.js';

const AGENT = 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)';
const MOST_TRAINS = 120;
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
]);

const PRIORITY = {
  HIGHSPEED_RAIL: 0,
  LONG_DISTANCE: 1,
  NIGHT_RAIL: 2,
  REGIONAL_FAST_RAIL: 3,
  REGIONAL_RAIL: 4,
  RAIL: 5,
  METRO: 6,
  SUBWAY: 6,
  TRAM: 7,
};

/** Decode a Transitous polyline, auto-matching 1e5 vs 1e6 against `from`. */
export function decodeTrack(packed, from, to) {
  if (!packed) {
    return from && to
      ? [
          [from.lon, from.lat],
          [to.lon, to.lat],
        ]
      : null;
  }
  let line = readLine(packed, 1e5, 90);
  if (line.length >= 2 && from) {
    const err5 =
      Math.abs(line[0][1] - from.lat) + Math.abs(line[0][0] - from.lon);
    if (err5 > 0.5) {
      const line6 = readLine(packed, 1e6, 90);
      const err6 =
        Math.abs(line6[0][1] - from.lat) + Math.abs(line6[0][0] - from.lon);
      if (err6 < err5) line = line6;
    }
  }
  return line.length >= 2 ? line : null;
}

/** Normalize one Transitous map trip record, or null if unusable. */
export function trainFromTrip(row) {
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
    (mode === 'HIGHSPEED_RAIL' ? 'Shinkansen' : 'Train');
  const rawColor = String(row.routeColor || '').replace(/^#/, '');
  const color = /^[0-9a-f]{6}$/i.test(rawColor) ? `#${rawColor}` : null;
  const compact = path.map(([lon, lat]) => [
    Number(lon.toFixed(5)),
    Number(lat.toFixed(5)),
  ]);
  return {
    id,
    name,
    mode,
    kind: mode === 'HIGHSPEED_RAIL' ? 'shinkansen' : 'train',
    color,
    from: from.name || null,
    to: to.name || null,
    dep,
    arr,
    realTime: Boolean(row.realTime),
    path: compact,
  };
}

/** Query active moving trains in a bounding box, stitching multi-stop legs. */
export async function trainsIn({ south, west, north, east }, env) {
  if (!(await takeCall(env, 'transitous', JOURNEYS_PER_DAY))) {
    return { at: Date.now(), trains: [], limited: true };
  }
  const now = Date.now();
  const start = new Date(now - 15_000).toISOString();
  const end = new Date(now + 360_000).toISOString();
  const query = new URLSearchParams({
    min: `${north.toFixed(3)},${west.toFixed(3)}`,
    max: `${south.toFixed(3)},${east.toFixed(3)}`,
    startTime: start,
    endTime: end,
    zoom: '12',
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
    const leg = trainFromTrip(row);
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

  const trains = [];
  for (const entry of grouped.values()) {
    entry.legs.sort((a, b) => a.dep - b.dep);
    const first = entry.legs[0];
    const last = entry.legs[entry.legs.length - 1];
    // Drop trips that already finished before `now` or start too far in the future.
    if (last.arr <= now + 15_000 || first.dep > now + 240_000) continue;
    trains.push({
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
    });
  }

  trains.sort((a, b) => {
    const aLive = a.dep <= now && now <= a.arr ? 0 : 1;
    const bLive = b.dep <= now && now <= b.arr ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    const pa = PRIORITY[a.mode] ?? 9;
    const pb = PRIORITY[b.mode] ?? 9;
    if (pa !== pb) return pa - pb;
    return a.dep - b.dep;
  });

  return { at: now, trains: trains.slice(0, MOST_TRAINS) };
}
