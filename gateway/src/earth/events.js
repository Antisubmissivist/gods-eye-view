/**
 * Earthquakes (USGS) and satellite fire detections (NASA FIRMS).
 *
 * A browser used to download every fire on Earth as about 16 MB of JSON. Here
 * the edge reads the feed once, keeps half-degree totals, and sends those.
 */
import { distanceKm, namePoint } from './places.js';

const USGS = 'https://earthquake.usgs.gov';
const FIRMS = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv';
const FIRE_SATELLITES = [
  'VIIRS_NOAA20_NRT',
  'VIIRS_NOAA21_NRT',
  'VIIRS_SNPP_NRT',
];
const DAY_MS = 86_400_000;
const CELL = 0.5;

export function quakeFromFeature(feature) {
  const [lon, lat, depth] = feature?.geometry?.coordinates || [];
  const { mag, place, time, url } = feature?.properties || {};
  if (![lon, lat, mag, time].every(Number.isFinite)) return null;
  return {
    lat: Number(lat.toFixed(3)),
    lon: Number(lon.toFixed(3)),
    magnitude: Math.round(mag * 10) / 10,
    depthKm: Number.isFinite(depth) ? Math.round(depth) : null,
    place: place || '',
    time,
    url,
  };
}

async function usgs(path) {
  const response = await fetch(USGS + path, {
    signal: AbortSignal.timeout(9000),
  });
  if (response.status === 204) return [];
  if (!response.ok) throw new Error(`USGS HTTP ${response.status}`);
  const body = await response.json();
  return (body.features || []).map(quakeFromFeature).filter(Boolean);
}

/** Everything of magnitude 2.5 and above in the past day. */
export function quakesPastDay() {
  return usgs('/earthquakes/feed/v1.0/summary/2.5_day.geojson');
}

export function findQuakes({ hours, minMagnitude, order, area }) {
  const params = new URLSearchParams({
    format: 'geojson',
    starttime: new Date(Date.now() - hours * 3_600_000).toISOString(),
    minmagnitude: String(minMagnitude),
    orderby: order === 'latest' ? 'time' : 'magnitude',
    limit: '200',
  });
  if (area?.bounds) {
    params.set('minlatitude', String(area.bounds.south));
    params.set('maxlatitude', String(area.bounds.north));
    params.set('minlongitude', String(area.bounds.west));
    params.set('maxlongitude', String(area.bounds.east));
  } else if (area) {
    params.set('latitude', area.lat.toFixed(3));
    params.set('longitude', area.lon.toFixed(3));
    params.set('maxradiuskm', String(area.radiusKm));
  }
  return usgs(`/fdsnws/event/1/query?${params}`);
}

/** Visit each fire of the past 24 hours without building a record per row. */
export function eachFire(csv, now, visit) {
  const headerEnd = csv.indexOf('\n');
  const columns = csv
    .slice(0, headerEnd === -1 ? undefined : headerEnd)
    .trim()
    .split(',');
  const at = Object.fromEntries(columns.map((name, index) => [name, index]));
  for (const needed of ['latitude', 'longitude', 'acq_date', 'acq_time', 'frp'])
    if (!(needed in at)) throw new Error('FIRMS did not return fire data');
  let start = headerEnd + 1;
  while (headerEnd !== -1 && start < csv.length) {
    let end = csv.indexOf('\n', start);
    if (end === -1) end = csv.length;
    const row = csv.slice(start, end).split(',');
    start = end + 1;
    const clock = String(row[at.acq_time] || '').padStart(4, '0');
    const seen = Date.parse(
      `${row[at.acq_date]}T${clock.slice(0, 2)}:${clock.slice(2)}:00Z`,
    );
    const lat = Number(row[at.latitude]);
    const lon = Number(row[at.longitude]);
    if (!(now - seen <= DAY_MS) || !Number.isFinite(lat + lon)) continue;
    visit(lat, lon, Number(row[at.frp]) || 0);
  }
}

/** Add fires into cells: [lon, lat, detections, megawatts], sums until read. */
export function addToCells(cells, csv, now) {
  eachFire(csv, now, (lat, lon, frp) => {
    const x = Math.floor(lon / CELL);
    const y = Math.floor(lat / CELL);
    const key = `${x},${y}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = [0, 0, 0, 0];
      cells.set(key, cell);
    }
    cell[0] += lon;
    cell[1] += lat;
    cell[2] += 1;
    cell[3] += frp;
  });
}

/** Place each cell at the middle of its fires, so no grid shows on the map. */
export function readCells(cells) {
  return [...cells.values()].map(([lon, lat, n, mw]) => [
    Number((lon / n).toFixed(2)),
    Number((lat / n).toFixed(2)),
    n,
    Math.round(mw),
  ]);
}

/** The strongest cells that are not neighbours of a stronger one. */
export function strongestCells(cells, count, apartKm = 400) {
  const picked = [];
  for (const cell of [...cells].sort((a, b) => b[3] - a[3])) {
    const point = { lat: cell[1], lon: cell[0] };
    if (picked.some((other) => distanceKm(other, point) < apartKm)) continue;
    picked.push({ ...point, detections: cell[2], megawatts: cell[3] });
    if (picked.length === count) break;
  }
  return picked;
}

/** One satellite failing is reported, not hidden: `satellites` says how many. */
export async function fireCells(env, box = 'world') {
  const key = String(env.FIRMS_MAP_KEY || '').trim();
  if (!key) throw new Error('FIRMS key missing');
  const now = Date.now();
  const cells = new Map();
  const results = await Promise.allSettled(
    FIRE_SATELLITES.map(async (satellite) => {
      const response = await fetch(`${FIRMS}/${key}/${satellite}/${box}/2`, {
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) throw new Error(`FIRMS HTTP ${response.status}`);
      addToCells(cells, await response.text(), now);
    }),
  );
  const satellites = results.filter((r) => r.status === 'fulfilled').length;
  if (!satellites) throw new Error('No FIRMS satellite answered');
  const list = readCells(cells);
  return {
    satellites,
    detections: list.reduce((sum, cell) => sum + cell[2], 0),
    cells: list,
  };
}

export async function namedStrongest(cells, count, lang, ctx) {
  const top = strongestCells(cells, count);
  for (const spot of top) {
    spot.place = await namePoint(spot, lang, ctx).catch(() => null);
  }
  return top;
}
