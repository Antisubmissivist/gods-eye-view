/**
 * Aircraft around a point, from adsb.lol, a network of volunteer receivers.
 *
 * Without a key it allows 500 requests a day per network address, and Workers
 * share their addresses with strangers, so that allowance is often gone. With
 * the secret ADSB_LOL_API_KEY the allowance is our own. It must be a key from
 * https://www.adsb.lol/request: anonymous keys are refused through Cloudflare.
 * Waiting or retrying does not help with a 429 here. Other feeds (adsb.fi, airplanes.live, OpenSky)
 * do not answer Workers at all; checked 2027-01-01.
 */
import { distanceKm } from './places.js';

/** The feed reaches 460 km; part of that is lost to sharing a centre. */
export const FEED_KM = 400;
/** Nearby requests share one centre, so they also share one stored answer. */
const GRID = 0.5;
const KEEP_SECONDS = 45;
const SPARE_SECONDS = 300;

const scaled = (value, factor) =>
  Number.isFinite(value) ? Math.round(value * factor) : null;

/** One adsb.lol record as an aircraft, or null without a position. */
export function aircraftFromRecord(record) {
  const { lat, lon } = record;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const onGround = record.alt_baro === 'ground';
  return {
    id: record.hex,
    callsign: String(record.flight || '').trim() || null,
    type: record.t || null,
    lat,
    lon,
    altitudeM: onGround ? 0 : scaled(record.alt_baro, 0.3048),
    speedKmh: scaled(record.gs, 1.852),
    heading: scaled(record.track, 1),
    // For drawing: height above the globe's own surface, climb and bank.
    geomM: onGround ? null : scaled(record.alt_geom, 0.3048),
    climb: Number.isFinite(record.baro_rate)
      ? Number((record.baro_rate * 0.00508).toFixed(1))
      : null,
    roll: scaled(record.roll, 1),
    category: record.category || null,
    onGround,
  };
}

async function readFeed(lat, lon, key) {
  const response = await fetch(
    `https://api.adsb.lol/v2/point/${lat}/${lon}/250`,
    {
      headers: {
        'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
        ...(key ? { 'x-api-key': key } : {}),
      },
      signal: AbortSignal.timeout(8000),
    },
  );
  if (!response.ok) {
    const reason = (await response.text().catch(() => '')).slice(0, 160);
    throw new Error(`adsb.lol HTTP ${response.status} ${reason}`);
  }
  const body = await response.json();
  if (!Array.isArray(body.ac)) throw new Error('adsb.lol sent no aircraft');
  return {
    at: body.now || Date.now(),
    aircraft: body.ac.map(aircraftFromRecord).filter(Boolean),
  };
}

export async function aircraftNear(point, env, ctx) {
  const lat = (Math.round(point.lat / GRID) * GRID).toFixed(1);
  const lon = (Math.round(point.lon / GRID) * GRID).toFixed(1);
  const stored = (name) =>
    new Request(`https://cache.antist.ai/gev/earth/v5/${name}/${lat},${lon}`);
  const hit = await caches.default.match(stored('air'));
  if (hit) return hit.json();
  let feed;
  try {
    feed = await readFeed(lat, lon, String(env.ADSB_LOL_API_KEY || '').trim());
  } catch (error) {
    // The page shows when this was recorded, so a short-lived spare is honest.
    const spare = await caches.default.match(stored('air-spare'));
    if (spare) return spare.json();
    throw error;
  }
  for (const [name, seconds] of [
    ['air', KEEP_SECONDS],
    ['air-spare', SPARE_SECONDS],
  ])
    ctx.waitUntil(
      caches.default.put(
        stored(name),
        Response.json(feed, {
          headers: { 'Cache-Control': `public, max-age=${seconds}` },
        }),
      ),
    );
  return feed;
}

/**
 * Routes are looked up by callsign in a public table that is often out of date.
 * Keep one only if the aircraft is somewhere between its two airports.
 */
export function routeFits(craft, route) {
  const { origin, destination } = route;
  const ends = [origin?.lat, origin?.lon, destination?.lat, destination?.lon];
  if (!ends.every(Number.isFinite)) return false;
  const direct = distanceKm(origin, destination);
  const viaCraft = distanceKm(origin, craft) + distanceKm(craft, destination);
  return viaCraft <= direct * 1.15 + 250;
}
