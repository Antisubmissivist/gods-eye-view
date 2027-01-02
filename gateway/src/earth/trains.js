/**
 * Live rail and Shinkansen positions from Transitous (`/api/v1/map/trips`).
 *
 * Each trip carries its exact track polyline and scheduled/live leg times so
 * the browser can glide trains smoothly along the rails at 60 fps between
 * three-minute refreshes. Shares the global Transitous daily budget and caches
 * on a 0.2-degree grid at the edge so crowds stay well under the volunteer cap.
 */
import { takeCall } from '../ai-budget.js';
import { readLine } from './google.js';
import { JOURNEYS_PER_DAY } from './transit.js';

const AGENT = 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)';
const MOST_TRAINS = 140;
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
    path: path.map(([lon, lat]) => [
      Number(lon.toFixed(5)),
      Number(lat.toFixed(5)),
    ]),
  };
}

/** Query active trains in a bounding box for the next few minutes. */
export async function trainsIn({ south, west, north, east }, env) {
  if (!(await takeCall(env, 'transitous', JOURNEYS_PER_DAY))) {
    return { at: Date.now(), trains: [], limited: true };
  }
  const now = Date.now();
  const start = new Date(now - 60_000).toISOString();
  const end = new Date(now + 300_000).toISOString();
  // MOTIS map/trips expects min = north,west (top-left) and max = south,east.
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
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!response.ok) throw new Error(`transitous trains HTTP ${response.status}`);
  const rows = await response.json();
  if (!Array.isArray(rows)) return { at: now, trains: [] };

  const seen = new Map();
  for (const row of rows) {
    const train = trainFromTrip(row);
    if (!train) continue;
    // Keep the segment covering `now`, or the soonest upcoming segment.
    const prev = seen.get(train.id);
    if (!prev) {
      seen.set(train.id, train);
      continue;
    }
    const prevLive = prev.dep <= now && now <= prev.arr;
    const nextLive = train.dep <= now && now <= train.arr;
    if ((nextLive && !prevLive) || (nextLive === prevLive && train.dep < prev.dep))
      seen.set(train.id, train);
  }

  const trains = [...seen.values()]
    .sort((a, b) => {
      const pa = PRIORITY[a.mode] ?? 9;
      const pb = PRIORITY[b.mode] ?? 9;
      if (pa !== pb) return pa - pb;
      return a.dep - b.dep;
    })
    .slice(0, MOST_TRAINS);

  return { at: now, trains };
}
