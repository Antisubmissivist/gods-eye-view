/**
 * Major city road & bus corridor geometry for live 3D buses and traffic.
 *
 * Uses hedged parallel Overpass queries (fastest mirror wins) and includes
 * tertiary avenues so regional cities like Hamamatsu get full street coverage.
 * Cached 24 hours at the Cloudflare edge and persisted locally by sw.js.
 */
const AGENT = {
  'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
  Accept: 'application/json',
};
const SERVERS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const MOST_ROADS = 95;
const CLASS_RANK = {
  motorway: 3,
  trunk: 3,
  primary: 2,
  secondary: 2,
  tertiary: 1,
};

/** Extract compact road polylines with speed class and one-way flag. */
export function roadsFromOverpass(elements) {
  const roads = [];
  for (const el of elements ?? []) {
    if (el?.type !== 'way' || !Array.isArray(el.geometry)) continue;
    const hw = String(el.tags?.highway || '').replace(/_link$/, '');
    const rank = CLASS_RANK[hw];
    if (!rank || el.geometry.length < 2) continue;
    if (el.tags?.tunnel === 'yes') continue;
    const step = Math.max(1, Math.ceil(el.geometry.length / 32));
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
    if (metres < 120) continue;
    roads.push({
      rank,
      name: el.tags?.name || null,
      oneway: el.tags?.oneway === 'yes' || hw === 'motorway',
      metres: Math.round(metres),
      path,
    });
  }
  return roads
    .sort((a, b) => b.rank * b.metres - a.rank * a.metres)
    .slice(0, MOST_ROADS);
}

async function askMirror(url, query, signal) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      ...AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  });
  if (!response.ok) throw new Error(`${new URL(url).host} HTTP ${response.status}`);
  const body = await response.json();
  if (body.remark) throw new Error(body.remark);
  return body.elements;
}

/** Hedged Overpass race: hits the fastest mirror first, hedges after 2.2s. */
async function hedgedOverpass(query) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 14_000);
  try {
    return await new Promise((resolve, reject) => {
      const errs = [];
      let next = 0;
      let open = 0;
      const launch = () => {
        if (next >= SERVERS.length) return;
        const url = SERVERS[next++];
        open += 1;
        const hedge = setTimeout(launch, 2200);
        askMirror(url, query, stop.signal).then(
          (els) => {
            clearTimeout(hedge);
            resolve(els);
          },
          (err) => {
            clearTimeout(hedge);
            errs.push(err.message);
            open -= 1;
            if (next < SERVERS.length) launch();
            else if (!open) reject(new Error(errs.join('; ')));
          },
        );
      };
      launch();
    });
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

export async function roadsNear({ lat, lon }) {
  const query = `[out:json][timeout:10];way["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"](around:1600,${lat.toFixed(4)},${lon.toFixed(4)});out geom 200;`;
  const elements = await hedgedOverpass(query);
  return { at: Date.now(), roads: roadsFromOverpass(elements) };
}
