/**
 * Workers-native `/api/radio/*` handler.
 *
 * Replaces `server/providers/radio/catalog.js` (`node:dns/promises` + `node:https`
 * pinned sockets) with standard Cloudflare Workers `fetch()` + Edge Cache.
 * Reuses upstream station normalization so the browser UI gets the exact schema.
 */
import {
  normalizeRadioBrowserStation,
  publicRadioStation,
  cleanRadioText,
} from '../../server/providers/radio/stations.js';
import {
  RADIO_FALLBACK_MIRRORS,
  RADIO_DIRECTORY_LIMIT,
  RADIO_USER_AGENT,
  RADIO_UUID_RE,
  RADIO_CATALOG_HEALTHY_MIN_STATIONS,
} from '../../server/providers/radio/constants.js';

const RADIO_CACHE_TTL_SEC = 900; // 15 min edge cache
const RADIO_FETCH_TIMEOUT_MS = 10_000;

let catalogInstance = null;
function getCatalogInstance() {
  if (!catalogInstance) catalogInstance = crypto.randomUUID();
  return catalogInstance;
}

let memoryCatalog = null;
let memoryCatalogAt = 0;
let memoryGeneration = 0;
let servedStationIds = new Set();

async function fetchMirrorJson(pathname) {
  let lastError = null;
  for (const origin of RADIO_FALLBACK_MIRRORS) {
    try {
      const resp = await fetch(`${origin}${pathname}`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': RADIO_USER_AGENT,
        },
        signal: AbortSignal.timeout(RADIO_FETCH_TIMEOUT_MS),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('No Radio Browser mirror is available');
}

async function buildCatalog() {
  const queries = [
    null,
    'news',
    'talk',
    'weather',
    'emergency',
    'scanner',
    'aviation',
    'marine',
    'traffic',
  ];

  const settled = await Promise.allSettled(
    queries.map(async (tag, index) => {
      const params = new URLSearchParams({
        has_geo_info: 'true',
        is_https: 'true',
        hidebroken: 'true',
        order: 'clickcount',
        reverse: 'true',
        limit: index === 0 ? '1200' : '150',
      });
      if (tag) params.set('tag', tag);
      const rows = await fetchMirrorJson(`/json/stations/search?${params}`);
      if (!Array.isArray(rows)) return { succeeded: false, stations: [] };
      const stations = rows.map(normalizeRadioBrowserStation).filter(Boolean);
      const requestedTag = cleanRadioText(tag, 80)
        .toLowerCase()
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const covered =
        !requestedTag ||
        stations.some((s) =>
          s.tags.some((t) => t === requestedTag || t.includes(requestedTag)),
        );
      return { succeeded: stations.length > 0 && covered, stations };
    }),
  );

  const outcomes = settled.map((r) =>
    r.status === 'fulfilled' ? r.value : { succeeded: false, stations: [] },
  );
  const resultSets = outcomes.map((o) => o.stations);

  const selected = [];
  const seen = new Set();
  const take = (station) => {
    if (
      !station ||
      seen.has(station.id) ||
      selected.length >= RADIO_DIRECTORY_LIMIT
    ) {
      return;
    }
    seen.add(station.id);
    selected.push(station);
  };

  for (const rows of resultSets.slice(1)) rows.slice(0, 45).forEach(take);
  resultSets
    .flat()
    .sort((a, b) => b.clickCount - a.clickCount || a.name.localeCompare(b.name))
    .forEach(take);

  if (!selected.length) {
    throw new Error('Radio Browser catalog returned no usable stations');
  }

  const successfulQueries = outcomes.filter((o) => o.succeeded).length;
  const degraded =
    !outcomes[0].succeeded || selected.length < RADIO_CATALOG_HEALTHY_MIN_STATIONS;

  servedStationIds = new Set(selected.map((s) => s.id));
  const payload = {
    stations: selected.map(publicRadioStation),
    updatedAt: new Date().toISOString(),
    stale: false,
    degraded,
    degradedReason: degraded ? 'partial-query-coverage' : null,
    coverage: {
      successfulQueries,
      totalQueries: queries.length,
      stationCount: selected.length,
      healthyStationMinimum: RADIO_CATALOG_HEALTHY_MIN_STATIONS,
    },
    acceptedGeneration: degraded ? null : ++memoryGeneration,
    catalogInstance: getCatalogInstance(),
  };
  memoryCatalog = payload;
  memoryCatalogAt = Date.now();
  return payload;
}

export async function handleRadio(request, ctx) {
  const url = new URL(request.url);
  const subPath = url.pathname.replace(/^\/api\/radio/, '') || '/';

  if (subPath === '/stations') {
    if (request.method !== 'GET') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'GET', 'Cache-Control': 'no-store' },
      });
    }

    const cache = caches.default;
    const cacheKey = new Request('https://cache.antist.ai/gev/radio/stations');
    const cached = await cache.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-GEV-Cache', 'HIT');
      return new Response(cached.body, { status: 200, headers });
    }

    try {
      const payload =
        memoryCatalog && Date.now() - memoryCatalogAt < RADIO_CACHE_TTL_SEC * 1000
          ? memoryCatalog
          : await buildCatalog();
      const body = JSON.stringify(payload);
      const cacheResp = new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${RADIO_CACHE_TTL_SEC}`,
        },
      });
      ctx.waitUntil(cache.put(cacheKey, cacheResp.clone()));
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-GEV-Cache': 'MISS',
        },
      });
    } catch {
      return Response.json(
        {
          error: 'Radio directory is temporarily unavailable',
          degraded: true,
        },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  const clickMatch = subPath.match(/^\/click\/([0-9a-f-]+)$/i);
  if (clickMatch) {
    if (request.method !== 'POST') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'POST', 'Cache-Control': 'no-store' },
      });
    }
    const id = clickMatch[1].toLowerCase();
    if (!RADIO_UUID_RE.test(id)) {
      return Response.json(
        { error: 'Unknown radio station' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (servedStationIds.size === 0 || servedStationIds.has(id)) {
      ctx.waitUntil(fetchMirrorJson(`/json/url/${id}`).catch(() => {}));
    }
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  }

  return Response.json(
    { error: 'Unknown radio route' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}
