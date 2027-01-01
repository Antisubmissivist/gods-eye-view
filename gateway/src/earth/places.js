/**
 * Place names to coordinates and back, for the Earth interface.
 *
 * The upstream provider asks fetch() for `redirect: 'error'`, which Workers does
 * not implement, so its requests never leave the edge. This module talks to
 * OpenStreetMap's Nominatim directly and remembers each answer for 30 days.
 */
const HEADERS = {
  'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
  Referer: 'https://antist.ai/gods-eye/',
};
const KEEP_SECONDS = 30 * 86_400;
const KM_PER_DEGREE = 111.2;

export function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}

async function cachedJson(url, ctx) {
  const key = new Request(
    `https://cache.antist.ai/gev/earth/place?u=${encodeURIComponent(url)}`,
  );
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const response = await fetch(url, {
    headers: HEADERS,
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(`place lookup HTTP ${response.status}`);
  const body = await response.text();
  const data = JSON.parse(body);
  ctx.waitUntil(
    caches.default.put(
      key,
      new Response(body, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${KEEP_SECONDS}`,
        },
      }),
    ),
  );
  return data;
}

/** Nominatim's [south, north, west, east] strings, or null. */
function readBounds(box) {
  const [south, north, west, east] = (box || []).map(Number);
  return [south, north, west, east].every(Number.isFinite)
    ? { south, north, west, east }
    : null;
}

/** OpenStreetMap joins variants of a name with ";" or "/"; keep the first. */
const firstName = (name) =>
  String(name || '')
    .split(/[;/]/)[0]
    .replace(/[(（]改札[内外][)）]/, '')
    .trim() || null;

/** Plain "zh" brings traditional characters for many places. */
const nameLanguages = (lang) => (lang === 'zh' ? 'zh-Hans,zh-CN,zh' : lang);

export function placeFromRow(row) {
  const lat = Number(row?.lat);
  const lon = Number(row?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const bounds = readBounds(row.boundingbox);
  const spanKm = bounds
    ? Math.max(
        (bounds.north - bounds.south) * KM_PER_DEGREE,
        (bounds.east - bounds.west) *
          KM_PER_DEGREE *
          Math.cos((lat * Math.PI) / 180),
      )
    : 0;
  return {
    name: firstName(row.name || String(row.display_name || '').split(',')[0]),
    isCountry: row.addresstype === 'country',
    lat,
    lon,
    bounds,
    spanKm: Math.round(spanKm),
  };
}

/**
 * Chinese and Japanese names the map lacks are matched by single characters:
 * "新宿站" became a statue in Taiwan. Most of them must really be there.
 */
export function namesIt(query, row) {
  const signs = new Set(
    query.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/gu) ?? [],
  );
  const found = [...signs].filter((sign) => row.display_name?.includes(sign));
  return !signs.size || found.length > signs.size / 2;
}

/** The best match for a place name, named in the visitor's language. */
export async function findPlace(query, lang, ctx) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    q: String(query).slice(0, 120),
    limit: '5',
    'accept-language': nameLanguages(lang),
  });
  const rows = await cachedJson(
    `https://nominatim.openstreetmap.org/search?${params}`,
    ctx,
  );
  return placeFromRow(rows?.find((row) => namesIt(String(query), row)));
}

/** "State, Country" for a point, or null over open sea. */
export async function namePoint({ lat, lon }, lang, ctx) {
  const params = new URLSearchParams({
    format: 'jsonv2',
    lat: lat.toFixed(2),
    lon: lon.toFixed(2),
    zoom: '8',
    'accept-language': nameLanguages(lang),
  });
  const row = await cachedJson(
    `https://nominatim.openstreetmap.org/reverse?${params}`,
    ctx,
  );
  const address = row?.address;
  if (!address?.country) return null;
  const area = address.state || address.region || address.county || row.name;
  return { area: firstName(area), country: firstName(address.country) };
}
