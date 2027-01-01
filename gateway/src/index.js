/**
 * antist-ai-gods-eye — Standalone $0 Cloudflare Worker for https://antist.ai/gods-eye/
 *
 * Architecture (2026-12-30 public cloud migration):
 *   - Static bundle (`dist-worker/gods-eye/*`, including CesiumJS 1.124) served
 *     directly from Cloudflare Workers Static Assets (`env.ASSETS`).
 *   - Public data `/api/*` proxies + Edge Cache (`caches.default`) run directly
 *     in this Worker (zero local PC, zero Cloudflare Tunnel, zero Access lock).
 *   - AI HUD summary & AI Voice/Text commands run on OpenCode Go (`glm-5.3-flash`).
 *   - `/api/setup/*` is hard-404 on the public edge.
 */
import { handleApiRequest } from './api-router.js';

export { AiBudget } from './ai-budget.js';

const APP_PREFIX = '/gods-eye';
const ASSET_EXT =
  /\.(?:js|mjs|css|json|jsonl|geojson|glb|gltf|wasm|png|jpe?g|webp|avif|gif|svg|ico|ttf|woff2?|xml|txt|map|pbf)$/i;

const SEO_HEAD = [
  '<link rel="canonical" href="https://antist.ai/gods-eye/">',
  '<meta name="description" content="God\'s Eye View — Open-source 3D spatial intelligence globe with live public flights, military ADS-B, satellites, earthquakes, CCTV, radio, and AI voice copilot.">',
  '<meta property="og:type" content="website">',
  '<meta property="og:url" content="https://antist.ai/gods-eye/">',
  '<meta property="og:title" content="God\'s Eye View — Real-Time 3D Intelligence Globe">',
  '<meta property="og:description" content="Live public aircraft, military ADS-B, satellites, earthquakes, CCTV cameras, global radio, and AI copilot on one 3D Earth.">',
  '<meta name="twitter:card" content="summary_large_image">',
].join('');

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. API endpoints (all 23 explicit GEV prefixes routed here via wrangler.jsonc)
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApiRequest(request, env, ctx);
      } catch (error) {
        console.error('[GEV Worker API]', error?.message || String(error));
        return Response.json(
          { error: 'Internal edge proxy error' },
          { status: 500, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    }

    // 2. Static app assets under /gods-eye/*
    if (url.pathname === APP_PREFIX) {
      return Response.redirect(`${url.origin}${APP_PREFIX}/${url.search}`, 301);
    }

    if (!env.ASSETS) {
      return new Response('Static assets binding missing', { status: 500 });
    }

    const assetResp = await env.ASSETS.fetch(request);
    const contentType = assetResp.headers.get('content-type') || '';

    // Silent-failure guard: never answer a missing static file with HTML.
    if (
      url.pathname.startsWith(`${APP_PREFIX}/`) &&
      ASSET_EXT.test(url.pathname) &&
      (assetResp.status === 404 || contentType.includes('text/html'))
    ) {
      return new Response(`Missing static asset: ${url.pathname}\n`, {
        status: 404,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        },
      });
    }

    if (contentType.includes('text/html')) {
      const html = await assetResp.text();
      const patched = html.includes('</head>')
        ? html.replace('</head>', `${SEO_HEAD}</head>`)
        : html;
      const headers = new Headers(assetResp.headers);
      headers.delete('content-length');
      headers.delete('x-frame-options');
      headers.delete('content-security-policy');
      headers.set('cache-control', 'public, max-age=300');
      return new Response(patched, { status: assetResp.status, headers });
    }

    // Cache immutable Vite/Cesium bundles aggressively at the edge & browser.
    if (
      assetResp.status === 200 &&
      (url.pathname.startsWith(`${APP_PREFIX}/assets/`) ||
        url.pathname.startsWith(`${APP_PREFIX}/cesium/`))
    ) {
      const headers = new Headers(assetResp.headers);
      headers.set('cache-control', 'public, max-age=31536000, immutable');
      return new Response(assetResp.body, {
        status: assetResp.status,
        headers,
      });
    }

    return assetResp;
  },
};
