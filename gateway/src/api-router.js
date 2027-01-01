/**
 * Unified `/api/*` router for standalone Cloudflare Workers deployment.
 *
 * Mounts all upstream Connect-compatible free public data providers, swaps out
 * Node-only providers (`radio`, `ais-live`, `openai`, `key-setup`), and wraps
 * high-fanout public data endpoints with Cloudflare Edge Cache (`caches.default`).
 */
import { openSkyProxy } from '../../server/providers/aircraft/opensky.js';
import { adsbLolProxy } from '../../server/providers/aircraft/adsb-lol.js';
import { adsbdbProxy } from '../../server/providers/aircraft/enrichment.js';
import { trackBackfillProxies } from '../../server/providers/aircraft/tracks.js';
import {
  celestrakProxy,
  rocketLaunchesProxy,
} from '../../server/providers/space.js';
import { tomtomProxy } from '../../server/providers/traffic.js';
import { firmsProxy } from '../../server/providers/firms.js';
import { terrainHeightsProxy } from '../../server/providers/terrain.js';
import { overpassProxy } from '../../server/providers/overpass.js';
import { militaryInstallationsProxy } from '../../server/providers/military-installations.js';
import { regionalBriefProxy } from '../../server/providers/regional/briefing.js';
import {
  createNominatimSearchProvider,
  createRegionalPlaceProvider,
  geocodeProxy,
} from '../../server/providers/regional/place.js';
import { fetchRegionalJson } from '../../server/providers/regional/http.js';
import { weatherEffectsProxy } from '../../server/providers/regional/weather-effects.js';
import { cctvProxy } from '../../server/providers/cctv.js';
import { gbfsProxy } from '../../server/providers/gbfs.js';
import { transitProxy } from '../../server/providers/transit.js';
import { googlePlacesContextProxy } from '../../server/providers/places.js';

import { invokeConnectMiddleware, syncProcessEnv } from './connect-adapter.js';
import { handleRadio } from './radio-handler.js';
import { handleHudSummary, handleVoiceCommand } from './ai-handlers.js';
import { handleEarth } from './earth/index.js';

// Workers rejects `redirect: 'error'`, so place lookups never left the edge.
// 'manual' keeps the same promise: a redirect is not ok, and not followed.
const requestJson = (url, options) =>
  fetchRegionalJson(url, { ...options, redirect: 'manual' });

/**
 * Edge cache TTLs (seconds) for GET requests by path prefix.
 * Prevents concurrent public visitors from exhausting upstream free quotas.
 */
const GET_CACHE_RULES = [
  { prefix: '/api/opensky-track', ttl: 90 },
  { prefix: '/api/opensky', ttl: 45 },
  { prefix: '/api/adsblol/trace', ttl: 90 },
  { prefix: '/api/adsblol/mil', ttl: 45 },
  { prefix: '/api/adsbdb', ttl: 3600 },
  { prefix: '/api/celestrak', ttl: 3600 },
  { prefix: '/api/launches', ttl: 1800 },
  { prefix: '/api/cctv/sources', ttl: 900 },
  { prefix: '/api/cctv/frame/', ttl: 20 },
  { prefix: '/api/military-installations', ttl: 1800 },
  { prefix: '/api/regional-brief', ttl: 600 },
  { prefix: '/api/geocode', ttl: 1800 },
  { prefix: '/api/weather-effects', ttl: 600 },
  { prefix: '/api/terrain/heights', ttl: 3600 },
  { prefix: '/api/gbfs', ttl: 120 },
  { prefix: '/api/transit', ttl: 60 },
  { prefix: '/api/route', ttl: 600 },
  { prefix: '/api/google/', ttl: 600 },
  { prefix: '/api/firms', ttl: 900 },
];

let mountedRoutes = null;

function initConnectRoutes(env) {
  syncProcessEnv(env);
  if (mountedRoutes) return mountedRoutes;

  const routes = [];
  const fakeServer = {
    middlewares: {
      use(prefix, handler) {
        if (typeof prefix === 'string' && typeof handler === 'function') {
          routes.push({ prefix, handler });
        }
      },
    },
  };

  const plugins = [
    openSkyProxy(),
    celestrakProxy(),
    tomtomProxy(),
    firmsProxy(),
    rocketLaunchesProxy(),
    terrainHeightsProxy(),
    adsbdbProxy(),
    overpassProxy(),
    militaryInstallationsProxy(),
    regionalBriefProxy({
      placeProvider: createRegionalPlaceProvider({ requestJson }),
    }),
    geocodeProxy({ search: createNominatimSearchProvider({ requestJson }) }),
    weatherEffectsProxy(),
    cctvProxy({ sourceRoot: '/nonexistent-workers-root' }),
    gbfsProxy(),
    transitProxy(),
    adsbLolProxy(),
    trackBackfillProxies(),
    googlePlacesContextProxy(),
  ];

  for (const plugin of plugins) {
    if (typeof plugin?.configurePreviewServer === 'function') {
      plugin.configurePreviewServer(fakeServer);
    } else if (typeof plugin?.configureServer === 'function') {
      plugin.configureServer(fakeServer);
    }
  }

  // Match longer prefixes first (e.g. /api/opensky-track before /api/opensky).
  routes.sort((a, b) => b.prefix.length - a.prefix.length);
  mountedRoutes = routes;
  return mountedRoutes;
}

function matchPrefix(pathname, prefix) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function findGetCacheTtl(pathname) {
  if (pathname.endsWith('/status') || pathname.endsWith('/health')) return 0;
  for (const rule of GET_CACHE_RULES) {
    if (pathname === rule.prefix || pathname.startsWith(rule.prefix)) {
      return rule.ttl;
    }
  }
  return 0;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function handleAisStub(url) {
  const sub = url.pathname.replace(/^\/api\/ais-live/, '') || '/';
  if (sub === '/track' || sub.startsWith('/track/')) {
    const mmsi = String(url.searchParams.get('mmsi') || '').trim();
    if (!/^\d{5,10}$/.test(mmsi)) {
      return Response.json(
        { error: 'mmsi query param required', samples: [] },
        { status: 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return Response.json(
      {
        mmsi,
        samples: [],
        source: 'AISStream (disabled on public edge)',
        retainedSec: 0,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return Response.json(
    {
      rows: [],
      source: 'AISStream',
      status: 'disabled',
      error: 'AISStream live feed is not configured on this public instance',
      refreshing: false,
      newestPositionAt: null,
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}

export async function handleApiRequest(request, env, ctx) {
  const url = new URL(request.url);
  const { pathname } = url;

  // 1. Public security boundary: NEVER expose local key-setup panel.
  if (pathname === '/api/setup' || pathname.startsWith('/api/setup/')) {
    return Response.json(
      { error: 'Setup endpoint disabled in public cloud mode' },
      { status: 404, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (pathname.startsWith('/api/earth/')) {
    return handleEarth(request, env, ctx, (path, init) =>
      handleApiRequest(new Request(url.origin + path, init), env, ctx),
    );
  }

  // 2. Workers-native replacements for Node-only / paid-AI endpoints.
  if (pathname === '/api/ais-live' || pathname.startsWith('/api/ais-live/')) {
    return handleAisStub(url);
  }
  if (pathname === '/api/radio' || pathname.startsWith('/api/radio/')) {
    return handleRadio(request, ctx);
  }
  if (pathname === '/api/openai/hud-summary') {
    return handleHudSummary(request, env, ctx);
  }
  if (pathname === '/api/openai/voice-command') {
    return handleVoiceCommand(request, env);
  }
  if (pathname === '/api/realtime/debug-log') {
    return new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (pathname === '/api/realtime/token') {
    return Response.json(
      { error: 'OpenAI Realtime disabled; use /api/openai/voice-command' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // 2b. CelesTrak satellite TLEs: fast 4s live attempt + bundled Static Assets
  // fallback (CelesTrak frequently tarpits Cloudflare Workers egress IPs).
  if (pathname.startsWith('/api/celestrak/')) {
    const group = pathname.replace('/api/celestrak/', '').split('/')[0];
    if (!/^[a-z0-9-]+$/i.test(group)) {
      return new Response('invalid group', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    const cacheKey = new Request(
      `https://cache.antist.ai/gev/celestrak/${group}`,
    );
    const cached = await caches.default.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-GEV-Cache', 'HIT');
      return new Response(cached.body, { status: 200, headers });
    }
    let body = null;
    let source = 'LIVE';
    try {
      const live = await fetch(
        `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`,
        {
          headers: {
            'User-Agent':
              'antist-ai-gods-eye/1.0 (+https://antist.ai/gods-eye/)',
          },
          signal: AbortSignal.timeout(4000),
        },
      );
      if (live.ok) {
        const text = await live.text();
        if (/^1 /m.test(text)) body = text;
      }
    } catch {
      /* fall through to bundled TLE snapshot */
    }
    if (!body && env.ASSETS) {
      const fallbackReq = new Request(
        new URL(`/gods-eye/tle-fallback/${group}.tle`, url.origin),
      );
      const fallbackResp = await env.ASSETS.fetch(fallbackReq);
      if (fallbackResp.ok) {
        const text = await fallbackResp.text();
        if (/^1 /m.test(text)) {
          body = text;
          source = 'FALLBACK';
        }
      }
    }
    if (!body) {
      return new Response('celestrak fetch failed and no cache available', {
        status: 502,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    const cacheResp = new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
        'X-TLE-Cache': source,
      },
    });
    ctx.waitUntil(caches.default.put(cacheKey, cacheResp.clone()));
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-TLE-Cache': source,
        'X-GEV-Cache': 'MISS',
      },
    });
  }

  // 3. POST /api/overpass edge-cache shortcut (identical map queries reuse edge cache).
  if (pathname === '/api/overpass' && request.method === 'POST') {
    const bodyText = await request.clone().text();
    const hash = await sha256Hex(bodyText);
    const cacheKey = new Request(
      `https://cache.antist.ai/gev/overpass/${hash}`,
    );
    const cached = await caches.default.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-GEV-Cache', 'HIT');
      return new Response(cached.body, { status: cached.status, headers });
    }

    const routes = initConnectRoutes(env);
    const route = routes.find((r) => matchPrefix(pathname, r.prefix));
    if (!route) return Response.json({ error: 'Not found' }, { status: 404 });

    const resp = await invokeConnectMiddleware(
      route.handler,
      request,
      route.prefix,
      env,
    );
    if (!resp) return Response.json({ error: 'Not found' }, { status: 404 });

    if (resp.status === 200) {
      const cacheHeaders = new Headers(resp.headers);
      cacheHeaders.set('Cache-Control', 'public, max-age=1800');
      const bodyBuf = await resp.arrayBuffer();
      ctx.waitUntil(
        caches.default.put(
          cacheKey,
          new Response(bodyBuf, { status: 200, headers: cacheHeaders }),
        ),
      );
      const clientHeaders = new Headers(resp.headers);
      clientHeaders.set('X-GEV-Cache', 'MISS');
      return new Response(bodyBuf, { status: 200, headers: clientHeaders });
    }
    return resp;
  }

  // 4. GET Edge Cache check before invoking Connect provider.
  const cacheTtl = request.method === 'GET' ? findGetCacheTtl(pathname) : 0;
  let cacheKey = null;
  if (cacheTtl > 0) {
    cacheKey = new Request(
      `https://cache.antist.ai/gev/get${url.pathname}${url.search}`,
    );
    const cached = await caches.default.match(cacheKey);
    if (cached) {
      const headers = new Headers(cached.headers);
      headers.set('Cache-Control', 'no-store');
      headers.set('X-GEV-Cache', 'HIT');
      return new Response(cached.body, { status: cached.status, headers });
    }
  }

  const routes = initConnectRoutes(env);
  for (const route of routes) {
    if (!matchPrefix(pathname, route.prefix)) continue;
    const resp = await invokeConnectMiddleware(
      route.handler,
      request,
      route.prefix,
      env,
    );
    if (!resp) continue;

    if (cacheKey && cacheTtl > 0 && resp.status === 200) {
      const cctvSource = resp.headers.get('x-cctv-source');
      // Never cache synthetic CCTV fallback SVGs for long; only cache real upstream data.
      if (cctvSource !== 'synthetic') {
        const bodyBuf = await resp.arrayBuffer();
        const cacheHeaders = new Headers(resp.headers);
        cacheHeaders.set('Cache-Control', `public, max-age=${cacheTtl}`);
        ctx.waitUntil(
          caches.default.put(
            cacheKey,
            new Response(bodyBuf, { status: 200, headers: cacheHeaders }),
          ),
        );
        const clientHeaders = new Headers(resp.headers);
        clientHeaders.set('X-GEV-Cache', 'MISS');
        return new Response(bodyBuf, { status: 200, headers: clientHeaders });
      }
    }
    return resp;
  }

  return Response.json(
    { error: 'Unknown API endpoint' },
    { status: 404, headers: { 'Cache-Control': 'no-store' } },
  );
}
