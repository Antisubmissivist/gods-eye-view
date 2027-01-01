/** Live layers that need a key or some work before a browser can draw them. */
import { aircraftFromRecord } from './flights.js';
import { findPlace } from './places.js';

const AGENT = 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)';
const LISTEN_MS = 7000;
const MOST_SHIPS = 600;

export async function militaryAircraft(env) {
  const key = String(env.ADSB_LOL_API_KEY || '').trim();
  const response = await fetch('https://api.adsb.lol/v2/mil', {
    headers: { 'User-Agent': AGENT, ...(key ? { 'x-api-key': key } : {}) },
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`adsb.lol HTTP ${response.status}`);
  const body = await response.json();
  return {
    at: body.now || Date.now(),
    aircraft: (body.ac || []).map(aircraftFromRecord).filter(Boolean),
  };
}

/** One AIS message as a ship, or null if it does not say where it is. */
export function shipFromMessage(message) {
  const report = message?.Message?.PositionReport;
  const about = message?.MetaData;
  const lat = report?.Latitude;
  const lon = report?.Longitude;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90)
    return null;
  return {
    id: String(about?.MMSI ?? report.UserID),
    name: String(about?.ShipName || '').trim() || null,
    lat: Number(lat.toFixed(5)),
    lon: Number(lon.toFixed(5)),
    // 102.3 knots and 360 degrees are the codes for "not available".
    knots: report.Sog < 102 ? report.Sog : null,
    heading: report.Cog < 360 ? Math.round(report.Cog) : null,
  };
}

/**
 * Ships only report over a live connection. Listen for a few seconds to one
 * area and hand over who was heard; `listened` says how long that was.
 */
async function listenForShips({ south, west, north, east }, env) {
  const key = String(env.AISSTREAM_API_KEY || '').trim();
  if (!key) throw new Error('AISStream key missing');
  const response = await fetch('https://stream.aisstream.io/v0/stream', {
    headers: { Upgrade: 'websocket' },
  });
  const socket = response.webSocket;
  if (!socket) throw new Error(`AISStream HTTP ${response.status}`);
  const ships = new Map();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, LISTEN_MS);
    const finish = (error) => {
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    socket.addEventListener('message', async ({ data }) => {
      const text =
        typeof data === 'string' ? data : await new Response(data).text();
      const message = JSON.parse(text);
      if (message.error) return finish(new Error(message.error));
      const ship = shipFromMessage(message);
      if (ship) ships.set(ship.id, ship);
      if (ships.size >= MOST_SHIPS) finish();
    });
    socket.addEventListener('close', () => finish());
    socket.addEventListener('error', () =>
      finish(new Error('AISStream connection failed')),
    );
    socket.accept();
    socket.send(
      JSON.stringify({
        APIKey: key,
        BoundingBoxes: [
          [
            [south, west],
            [north, east],
          ],
        ],
        FilterMessageTypes: ['PositionReport'],
      }),
    );
  });
  try {
    socket.close();
  } catch {
    // Already closed by the other side.
  }
  return {
    at: Date.now(),
    listened: LISTEN_MS / 1000,
    ships: [...ships.values()],
  };
}

/** Finland's open feed: the whole Baltic Sea, without a key. */
const BALTIC = { south: 53, west: 9, north: 66.5, east: 31 };

async function balticShips({ south, west, north, east }) {
  const headers = { 'User-Agent': AGENT, 'Digitraffic-User': 'antist.ai' };
  const read = async (what) => {
    const response = await fetch(
      `https://meri.digitraffic.fi/api/ais/v1/${what}`,
      { headers, signal: AbortSignal.timeout(12_000) },
    );
    if (!response.ok) throw new Error(`Digitraffic HTTP ${response.status}`);
    return response.json();
  };
  const [places, vessels] = await Promise.all([
    read('locations'),
    read('vessels'),
  ]);
  const about = new Map(vessels.map((vessel) => [vessel.mmsi, vessel]));
  const now = Date.now();
  const ships = [];
  for (const { geometry, properties } of places.features) {
    const [lon, lat] = geometry.coordinates;
    if (lat < south || lat > north || lon < west || lon > east) continue;
    if (now - properties.timestampExternal > 1_800_000) continue;
    const vessel = about.get(properties.mmsi);
    ships.push({
      id: String(properties.mmsi),
      name: vessel?.name?.trim() || null,
      type: vessel?.shipType ?? null,
      lat,
      lon,
      knots: properties.sog < 102 ? properties.sog : null,
      heading: properties.cog < 360 ? Math.round(properties.cog) : null,
      lengthM: lengthOf(vessel),
    });
  }
  return { at: now, from: 'digitraffic', ships: ships.slice(0, MOST_SHIPS) };
}

const lengthOf = (vessel) => {
  const metres =
    (vessel?.referencePointA ?? 0) + (vessel?.referencePointB ?? 0);
  return metres > 5 && metres < 500 ? metres : null;
};

/** AISStream covers the world but is sometimes down; the Baltic has a spare. */
export async function shipsIn(box, env) {
  try {
    return { from: 'aisstream', ...(await listenForShips(box, env)) };
  } catch (error) {
    const inBaltic =
      box.south < BALTIC.north &&
      box.north > BALTIC.south &&
      box.west < BALTIC.east &&
      box.east > BALTIC.west;
    if (!inBaltic) throw error;
    return balticShips(box);
  }
}

/** Launch pads, because a map search finds only the middle of the base. */
const PADS = [
  [/SLC-40/, 28.5619, -80.5772],
  [/SLC-41/, 28.5834, -80.583],
  [/LC-36/, 28.4706, -80.5405],
  [/LC-39A/, 28.6084, -80.6043],
  [/LC-39B/, 28.6272, -80.6209],
  [/SLC-4E/, 34.6321, -120.6108],
  [/Starbase/, 25.9971, -97.156],
  [/LA-Y/, 30.4022, 130.975],
  [/(LC-1|Mahia)/, -39.2609, 177.8656],
  [/Jiuquan/, 40.9606, 100.2983],
  [/Wenchang/, 19.6145, 110.9511],
  [/Xichang/, 28.2455, 102.0268],
  [/Taiyuan/, 38.8491, 111.6085],
  [/Satish Dhawan|Sriharikota/, 13.72, 80.2304],
];
const padAt = (name) => {
  const found = PADS.find(([pattern]) => pattern.test(name));
  return found && { lat: found[1], lon: found[2] };
};

/** The next five launches, placed on the map by the name of their site. */
export async function nextLaunches(lang, ctx) {
  const response = await fetch(
    'https://fdo.rocketlaunch.live/json/launches/next/5',
    { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(9000) },
  );
  if (!response.ok)
    throw new Error(`RocketLaunch.Live HTTP ${response.status}`);
  const { result } = await response.json();
  const launches = [];
  for (const launch of result || []) {
    const site = launch.pad?.location;
    const known = padAt(`${launch.pad?.name}, ${site?.name}`);
    const spot =
      known ??
      (await findPlace(
        [site?.name?.replace(/\b(SFS|SFB)\b/, 'Space Force'), site?.country]
          .filter(Boolean)
          .join(', '),
        lang,
        ctx,
      ).catch(() => null));
    const fallback =
      spot ?? (await findPlace(site?.name ?? '', lang, ctx).catch(() => null));
    if (!fallback) continue;
    launches.push({
      id: String(launch.id),
      name: launch.name,
      provider: launch.provider?.name ?? null,
      vehicle: launch.vehicle?.name ?? null,
      pad: [launch.pad?.name, site?.name].filter(Boolean).join(', '),
      time: launch.t0 || launch.win_open || null,
      when: launch.date_str || null,
      lat: fallback.lat,
      lon: fallback.lon,
    });
  }
  return {
    at: Date.now(),
    launches,
    missing: (result || []).length - launches.length,
  };
}

const TSUNAMI_FEEDS = ['PAAQ', 'PHEB'];
const ALERT = /^(Warning|Advisory|Watch|Threat)/i;

/** A real alert from one bulletin, or null for the usual "no danger" notes. */
export function tsunamiFromBulletin(xml, now) {
  const pick = (pattern) => pattern.exec(xml)?.[1]?.trim();
  const category = pick(/Category:<\/strong>\s*([^<]+)/);
  const time = Date.parse(pick(/<entry>[\s\S]*?<updated>([^<]+)/) ?? '');
  const lat = Number(pick(/<geo:lat>([^<]+)/));
  const lon = Number(pick(/<geo:long>([^<]+)/));
  if (!category || !Number.isFinite(time + lat + lon))
    throw new Error('tsunami.gov sent something unreadable');
  if (!ALERT.test(category) || now - time > 86_400_000) return null;
  return {
    lat,
    lon,
    time,
    level: category.split(/\s/)[0].toLowerCase(),
    place: pick(/<entry>[\s\S]*?<title>([^<]+)/) ?? '',
  };
}

export async function tsunamiAlerts() {
  const now = Date.now();
  const alerts = await Promise.all(
    TSUNAMI_FEEDS.map(async (centre) => {
      const response = await fetch(
        `https://www.tsunami.gov/events/xml/${centre}Atom.xml`,
        { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(8000) },
      );
      if (!response.ok) throw new Error(`tsunami.gov HTTP ${response.status}`);
      return tsunamiFromBulletin(await response.text(), now);
    }),
  );
  return alerts.filter(Boolean);
}
