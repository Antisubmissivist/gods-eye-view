/**
 * Compact global city vector tiles for the Procedural GTA 3D World Engine.
 *
 * Fetches a 0.01-degree (~1.1 km) urban block from OpenStreetMap Overpass:
 * buildings (footprint + real height/levels + usage), roads (width/class),
 * surface rails, water bodies, parks, and street trees.
 * Cached 7 days at the Cloudflare edge and persisted in browser IndexedDB.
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

const ROAD_WIDTH = {
  motorway: 15,
  trunk: 13,
  primary: 11,
  secondary: 9,
  tertiary: 7.5,
  residential: 5.5,
};

const round5 = (n) => Number(n.toFixed(5));

function ringFrom(geometry, maxPts = 18) {
  if (!Array.isArray(geometry) || geometry.length < 3) return null;
  const step = Math.max(1, Math.ceil(geometry.length / maxPts));
  const out = [];
  for (let i = 0; i < geometry.length; i++) {
    if (i % step === 0 || i === geometry.length - 1) {
      const p = geometry[i];
      if (Number.isFinite(p?.lat) && Number.isFinite(p?.lon))
        out.push([round5(p.lon), round5(p.lat)]);
    }
  }
  return out.length >= 3 ? out : null;
}

function lineFrom(geometry, maxPts = 24) {
  if (!Array.isArray(geometry) || geometry.length < 2) return null;
  const step = Math.max(1, Math.ceil(geometry.length / maxPts));
  const out = [];
  for (let i = 0; i < geometry.length; i++) {
    if (i % step === 0 || i === geometry.length - 1) {
      const p = geometry[i];
      if (Number.isFinite(p?.lat) && Number.isFinite(p?.lon))
        out.push([round5(p.lon), round5(p.lat)]);
    }
  }
  return out.length >= 2 ? out : null;
}

function polygonAreaM2(ring) {
  if (ring.length < 3) return 0;
  const lat0 = ring[0][1];
  const cos = Math.cos((lat0 * Math.PI) / 180);
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * cos * y2 - x2 * cos * y1;
  }
  return Math.abs(sum) * 0.5 * 111_200 * 111_200;
}

/** Classify building kind & derive realistic height (m) when OSM lacks tags. */
export function parseBuilding(el) {
  const tags = el?.tags || {};
  if (!tags.building || tags.location === 'underground') return null;
  const ring = ringFrom(el.geometry, 16);
  if (!ring) return null;
  const area = polygonAreaM2(ring);
  if (area < 18) return null;

  const rawH = Number.parseFloat(String(tags.height || '').replace(/[^\d.]/g, ''));
  const levels = Number.parseFloat(tags['building:levels'] || '');
  const bType = String(tags.building).toLowerCase();
  let kind = 'residential';
  if (/office|commercial|retail|hotel|tower|train_station|public|civic|hospital|university/.test(bType))
    kind = bType === 'commercial' || bType === 'retail' ? 'commercial' : 'office';
  else if (area > 900 || rawH > 40 || levels > 10) kind = 'office';
  else if (area > 350) kind = 'commercial';

  let height = Number.isFinite(rawH) && rawH >= 3 ? rawH : null;
  if (!height && Number.isFinite(levels) && levels >= 1) height = levels * 3.5;
  if (!height) {
    // Deterministic height from footprint size + vertex hash so skyline looks alive.
    const hash = Math.abs(Math.sin(ring[0][0] * 1234.5 + ring[0][1] * 6789.1));
    height =
      kind === 'office'
        ? 26 + hash * 48
        : kind === 'commercial'
          ? 14 + hash * 22
          : 8 + hash * 12;
  }
  return {
    k: kind === 'office' ? 2 : kind === 'commercial' ? 1 : 0,
    h: Math.round(Math.min(340, Math.max(4, height))),
    p: ring,
  };
}

/** Parse an Overpass JSON response into compact procedural city layers. */
export function cityFromOverpass(elements) {
  const buildings = [];
  const roads = [];
  const rails = [];
  const water = [];
  const parks = [];
  const trees = [];

  for (const el of elements ?? []) {
    const tags = el?.tags || {};
    if (el.type === 'node' && tags.natural === 'tree') {
      if (Number.isFinite(el.lat) && Number.isFinite(el.lon))
        trees.push([round5(el.lon), round5(el.lat)]);
      continue;
    }
    if (el.type !== 'way') continue;

    if (tags.building) {
      const b = parseBuilding(el);
      if (b) buildings.push(b);
      continue;
    }
    if (tags.highway && tags.tunnel !== 'yes') {
      const hw = String(tags.highway).replace(/_link$/, '');
      const w = ROAD_WIDTH[hw];
      if (w) {
        const line = lineFrom(el.geometry, 24);
        if (line) roads.push({ w, p: line });
      }
      continue;
    }
    if (tags.railway && tags.tunnel !== 'yes') {
      if (/^(rail|light_rail|tram|narrow_gauge|monorail)$/.test(tags.railway)) {
        const line = lineFrom(el.geometry, 24);
        if (line) rails.push(line);
      }
      continue;
    }
    if (tags.natural === 'water' || tags.waterway === 'riverbank') {
      const ring = ringFrom(el.geometry, 22);
      if (ring && polygonAreaM2(ring) > 150) water.push(ring);
      continue;
    }
    if (
      tags.leisure === 'park' ||
      tags.leisure === 'garden' ||
      tags.landuse === 'grass' ||
      tags.landuse === 'forest'
    ) {
      const ring = ringFrom(el.geometry, 20);
      if (ring && polygonAreaM2(ring) > 200) parks.push(ring);
    }
  }

  // Keep tallest / largest buildings first so the city skyline stays complete.
  buildings.sort((a, b) => b.h - a.h);
  return {
    buildings: buildings.slice(0, 650),
    roads: roads.slice(0, 180),
    rails: rails.slice(0, 60),
    water: water.slice(0, 24),
    parks: parks.slice(0, 40),
    trees: trees.slice(0, 140),
  };
}

async function askCityMirror(url, query, signal) {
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

/** Fetch one 0.01-degree (~1.1 km) urban block centered at `(lat, lon)`. */
export async function cityBlockAt({ lat, lon }) {
  const halfLat = 0.0052;
  const halfLon = 0.0062;
  const bbox = `${(lat - halfLat).toFixed(4)},${(lon - halfLon).toFixed(4)},${(lat + halfLat).toFixed(4)},${(lon + halfLon).toFixed(4)}`;
  const query = `[out:json][timeout:10];(way["building"](${bbox});way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential)$"](${bbox});way["railway"~"^(rail|light_rail|tram|narrow_gauge|monorail)$"](${bbox});way["natural"="water"](${bbox});way["leisure"~"^(park|garden)$"](${bbox});node["natural"="tree"](${bbox}););out geom 1100;`;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 13_000);
  try {
    const elements = await new Promise((resolve, reject) => {
      const errs = [];
      let next = 0;
      let open = 0;
      const launch = () => {
        if (next >= SERVERS.length) return;
        const url = SERVERS[next++];
        open += 1;
        const hedge = setTimeout(launch, 2400);
        askCityMirror(url, query, stop.signal).then(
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
    return {
      at: Date.now(),
      center: { lat, lon },
      ...cityFromOverpass(elements),
    };
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}
