/**
 * Major city road geometry for ambient low-altitude traffic streams.
 *
 * Pulls arterial ways around a 0.02-degree grid cell (~2.2 km) from volunteer
 * Overpass servers and caches them at the edge for 24 hours. Roads rarely
 * change, so the map gets living headlights and tail-lights at almost zero load.
 */
const AGENT = {
  'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
};
const SERVERS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];
const MOST_ROADS = 85;
const CLASS_RANK = {
  motorway: 3,
  trunk: 3,
  primary: 2,
  secondary: 1,
};

/** Extract compact road polylines with speed class and one-way flag. */
export function roadsFromOverpass(elements) {
  const roads = [];
  for (const el of elements ?? []) {
    if (el?.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const hw = String(el.tags?.highway || '').replace(/_link$/, '');
    const rank = CLASS_RANK[hw];
    if (!rank || el.geometry.length < 2) continue;
    // Skip underground tunnels so headlights stay on visible streets.
    if (el.tags?.tunnel === 'yes') continue;
    const step = Math.max(1, Math.ceil(el.geometry.length / 28));
    const path = [];
    for (let i = 0; i < el.geometry.length; i++) {
      if (i % step === 0 || i === el.geometry.length - 1) {
        const pt = el.geometry[i];
        if (Number.isFinite(pt?.lat) && Number.isFinite(pt?.lon))
          path.push([Number(pt.lon.toFixed(5)), Number(pt.lat.toFixed(5))]);
      }
    }
    if (path.length < 2) continue;
    let metres = 0;
    for (let i = 1; i < path.length; i++) {
      const cos = Math.cos(((path[i - 1][1] + path[i][1]) * Math.PI) / 360);
      metres +=
        Math.hypot(
          path[i][1] - path[i - 1][1],
          (path[i][0] - path[i - 1][0]) * cos,
        ) * 111_200;
    }
    if (metres < 140) continue;
    roads.push({
      rank,
      oneway: el.tags?.oneway === 'yes' || hw === 'motorway',
      metres: Math.round(metres),
      path,
    });
  }
  return roads
    .sort((a, b) => b.rank * b.metres - a.rank * a.metres)
    .slice(0, MOST_ROADS);
}

export async function roadsNear({ lat, lon }) {
  const query = `[out:json][timeout:8];way["highway"~"^(motorway|trunk|primary|secondary)$"](around:1500,${lat.toFixed(4)},${lon.toFixed(4)});out geom 160;`;
  let lastError;
  for (const url of SERVERS) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          ...AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(7500),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = await response.json();
      if (body.remark) throw new Error(body.remark);
      return { at: Date.now(), roads: roadsFromOverpass(body.elements) };
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('roads unavailable');
}
