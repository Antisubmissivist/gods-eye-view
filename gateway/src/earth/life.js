/**
 * Everyday questions: where to eat or sleep, and how to get there.
 *
 * This is OpenStreetMap's part: walking, cycling, and everything else once
 * Google's free share of the day is used (google.js). It has no ratings, prices
 * or traffic, so none are claimed. A booking link opens the booking site with
 * the dates filled in, and the visitor decides and pays there.
 */
import { distanceKm } from './places.js';
import { rakutenSearchLink } from './travel.js';

const AGENT = {
  'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
};
const PLACE_SECONDS = 6 * 3600;
const ROUTE_SECONDS = 1800;

/** What a visitor may look for, as OpenStreetMap tags it. */
export const CATEGORIES = {
  restaurant: '["amenity"="restaurant"]',
  cafe: '["amenity"="cafe"]',
  bar: '["amenity"~"^(bar|pub|izakaya)$"]',
  fast_food: '["amenity"="fast_food"]',
  hotel: '["tourism"~"^(hotel|hostel|guest_house|motel)$"]',
  attraction: '["tourism"~"^(attraction|viewpoint|theme_park|zoo|aquarium)$"]',
  museum: '["tourism"~"^(museum|gallery)$"]',
  supermarket: '["shop"="supermarket"]',
  convenience_store: '["shop"="convenience"]',
  pharmacy: '["amenity"="pharmacy"]',
  hospital: '["amenity"~"^(hospital|clinic)$"]',
  bank_atm: '["amenity"~"^(bank|atm)$"]',
  fuel: '["amenity"="fuel"]',
  charging: '["amenity"="charging_station"]',
  parking: '["amenity"="parking"]["access"!="private"]',
  train_station: '["railway"="station"]',
  toilets: '["amenity"="toilets"]',
};

async function kept(name, seconds, ctx, compute) {
  const key = new Request(`https://cache.antist.ai/gev/earth/life3/${name}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const value = await compute();
  ctx.waitUntil(
    caches.default.put(
      key,
      Response.json(value, {
        headers: {
          // Half an answer is worth keeping only until a whole one comes.
          'Cache-Control': `public, max-age=${value?.partial ? 300 : seconds}`,
        },
      }),
    ),
  );
  return value;
}

const link = (base, params) => `${base}?${new URLSearchParams(params)}`;
const webLink = (url) => (/^https?:\/\//i.test(url || '') ? url : null);

/** One map element as a place, or null without a name or position. */
export function placeFromElement(element, lang) {
  const tags = element.tags || {};
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  const local = tags.name;
  const name = tags[`name:${lang}`] || local;
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    id: `${element.type}/${element.id}`,
    name,
    localName: local && local !== name ? local : null,
    lat,
    lon,
    cuisine: tags.cuisine ? tags.cuisine.replace(/[;_]/g, ' ') : null,
    hours: tags.opening_hours?.slice(0, 120) || null,
    phone: tags.phone || tags['contact:phone'] || null,
    website: webLink(tags.website || tags['contact:website'] || tags.url),
    stars: Number(tags.stars) || null,
    takesBookings: /^(yes|required|recommended)$/.test(tags.reservation)
      ? true
      : null,
  };
}

const plain = (text) =>
  String(text || '')
    .normalize('NFKC')
    .toLowerCase();

const FILLER = ['any', 'food', 'restaurant', 'hotel', 'cafe', 'shop'];

/** The wish as plain words, safe to place inside a query. */
export const wishWords = (wish) =>
  plain(wish)
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word && !FILLER.includes(word))
    .slice(0, 3);

/** The Overpass question: everything of a kind, or only what fits the wish. */
export function placeQuery(category, wish, { lat, lon }, radiusM) {
  const filter = CATEGORIES[category];
  const around = `(around:${radiusM},${lat.toFixed(4)},${lon.toFixed(4)})`;
  const words = wishWords(wish).join('|');
  const parts = words
    ? ['"cuisine"', '"name"', '"name:en"'].map(
        (tag) => `nwr${filter}["name"][${tag}~"${words}",i]${around};`,
      )
    : [`nwr${filter}["name"]${around};`];
  return `[out:json][timeout:9];(${parts.join('')});out center tags 120;`;
}

const SERVERS = [
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

async function askOverpass(url, query, signal) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      ...AGENT,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `data=${encodeURIComponent(query)}`,
    signal,
  });
  const { host } = new URL(url);
  if (!response.ok) throw new Error(`${host} ${response.status}`);
  const body = await response.json();
  // A query that ran out of time answers 200 with a remark and no places.
  if (body.remark) throw new Error(`${host}: ${body.remark}`);
  return body.elements;
}

/** Ask one volunteer server; only if it is slow or fails, ask the next. */
async function overpass(query) {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 13_000);
  try {
    return await new Promise((resolve, reject) => {
      const why = [];
      let next = 0;
      let open = 0;
      const ask = () => {
        if (next >= SERVERS.length) return;
        const url = SERVERS[next++];
        open += 1;
        const hedge = setTimeout(ask, 3000);
        askOverpass(url, query, stop.signal).then(resolve, (error) => {
          clearTimeout(hedge);
          why.push(error.message);
          open -= 1;
          if (next < SERVERS.length) ask();
          else if (!open) reject(new Error(why.join('; ')));
        });
      };
      ask();
    });
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

/** The same kinds as Nominatim's phrase search calls them. */
const PHRASES = {
  restaurant: 'restaurant',
  cafe: 'cafe',
  bar: 'bar',
  fast_food: 'fast food',
  hotel: 'hotel',
  attraction: 'attraction',
  museum: 'museum',
  supermarket: 'supermarket',
  convenience_store: 'convenience store',
  pharmacy: 'pharmacy',
  hospital: 'hospital',
  bank_atm: 'atm',
  fuel: 'fuel',
  charging: 'charging station',
  parking: 'parking',
  train_station: 'railway station',
  toilets: 'toilets',
};

/**
 * Nominatim knows the same map. It gives at most 40 places and cannot search by
 * cuisine, so the wish is applied afterwards. (Photon refuses Workers.)
 */
async function nominatim(category, wish, { lat, lon }, radiusM) {
  const up = radiusM / 111_200;
  const side = up / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
  const params = new URLSearchParams({
    format: 'jsonv2',
    q: `[${PHRASES[category]}]`,
    limit: '40',
    bounded: '1',
    extratags: '1',
    namedetails: '1',
    viewbox: [lon - side, lat + up, lon + side, lat - up].join(','),
  });
  const response = await fetch(
    `https://nominatim.openstreetmap.org/search?${params}`,
    { headers: AGENT, signal: AbortSignal.timeout(7000) },
  );
  if (!response.ok) throw new Error(`nominatim ${response.status}`);
  const words = wishWords(wish);
  return (await response.json())
    .map((row) => ({
      type: row.osm_type,
      id: row.osm_id,
      lat: Number(row.lat),
      lon: Number(row.lon),
      tags: { ...row.extratags, ...row.namedetails },
    }))
    .filter(({ tags }) => {
      const text = plain(`${tags.name} ${tags['name:en']} ${tags.cuisine}`);
      return !words.length || words.some((word) => text.includes(word));
    });
}

/** The full search if it is quick enough; otherwise the smaller one. */
async function findElements(query, category, wish, area, radiusM) {
  const full = overpass(query);
  full.catch(() => {});
  const late = new Promise((resolve) => setTimeout(resolve, 3500));
  const first = await Promise.race([full.catch(() => null), late]);
  if (first) return { elements: first };
  const some = await nominatim(category, wish, area, radiusM).catch((error) => {
    console.warn('[earth] nominatim:', error?.message || error);
    return [];
  });
  return some.length
    ? { elements: some, partial: true }
    : { elements: await full };
}

export async function placesNear(category, wish, area, radiusM, context) {
  const { lang, ctx } = context;
  const query = placeQuery(category, wish, area, radiusM);
  const found = await kept(
    `places/${encodeURIComponent(query)}`,
    PLACE_SECONDS,
    ctx,
    () => findElements(query, category, wish, area, radiusM),
  );
  const places = new Map();
  for (const element of found.elements) {
    const place = placeFromElement(element, lang);
    if (place)
      places.set(place.id, {
        ...place,
        distanceM: Math.round(distanceKm(area, place) * 1000),
      });
  }
  return {
    partial: Boolean(found.partial),
    places: [...places.values()]
      .filter((place) => place.distanceM <= radiusM)
      .sort((a, b) => a.distanceM - b.distanceM),
  };
}

const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value : null);

/** Where the visitor can book. Nothing is booked from here. */
export function bookingLinks(place, category, stay = {}) {
  const links = [];
  if (category === 'hotel') {
    const checkin = day(stay.checkIn);
    const checkout = day(stay.checkOut);
    if (place.bookingUrl) {
      links.push({ kind: 'rakutenBook', url: place.bookingUrl });
    } else if (stay.inJapan) {
      links.push({
        kind: 'rakuten',
        url: rakutenSearchLink(place.localName || place.name, {
          checkIn: checkin,
          checkOut: checkout,
          adults: stay.adults,
        }),
      });
    }
    links.push({
      kind: 'rooms',
      url: link('https://www.booking.com/searchresults.html', {
        ss: place.localName || place.name,
        latitude: place.lat.toFixed(5),
        longitude: place.lon.toFixed(5),
        ...(checkin && checkout && checkout > checkin
          ? { checkin, checkout }
          : {}),
        group_adults: String(Math.min(10, Math.max(1, stay.adults || 2))),
        no_rooms: '1',
      }),
    });
  }
  if (place.website) links.push({ kind: 'website', url: place.website });
  links.push({
    kind: 'google',
    url:
      place.mapsUrl ??
      link('https://www.google.com/maps/search/', {
        api: '1',
        query: `${place.localName || place.name} ${place.lat.toFixed(5)},${place.lon.toFixed(5)}`,
      }),
  });
  if (place.phone)
    links.push({
      kind: 'phone',
      url: `tel:${place.phone.split(';')[0].replace(/[^\d+]/g, '')}`,
    });
  return links;
}

const PROFILES = {
  car: ['routed-car', 'driving', 'driving'],
  bike: ['routed-bike', 'cycling', 'bicycling'],
  foot: ['routed-foot', 'walking', 'walking'],
};

/** The longest named stretches, in the order they are travelled. */
export function mainRoads(steps, count = 4) {
  const roads = new Map();
  steps.forEach((step, index) => {
    const name = step.name || step.ref;
    if (!name) return;
    const road = roads.get(name) ?? { name, index, distance: 0 };
    road.distance += step.distance;
    roads.set(name, road);
  });
  return [...roads.values()]
    .sort((a, b) => b.distance - a.distance)
    .slice(0, count)
    .sort((a, b) => a.index - b.index)
    .map(({ name, distance }) => ({
      name,
      km: Number((distance / 1000).toFixed(1)),
    }));
}

export async function routeBetween(from, to, mode, ctx) {
  const [server, profile] = PROFILES[mode];
  const point = ({ lat, lon }) => `${lon.toFixed(5)},${lat.toFixed(5)}`;
  const long = distanceKm(from, to) > 60;
  return kept(
    `route/${mode}/${point(from)};${point(to)}`,
    ROUTE_SECONDS,
    ctx,
    async () => {
      const response = await fetch(
        `https://routing.openstreetmap.de/${server}/route/v1/${profile}/${point(from)};${point(to)}?overview=${long ? 'simplified' : 'full'}&geometries=geojson&steps=true`,
        { headers: AGENT, signal: AbortSignal.timeout(14_000) },
      );
      const body = await response.json().catch(() => ({}));
      if (body.code === 'NoRoute') return null;
      if (!response.ok || !body.routes?.[0])
        throw new Error(`routing HTTP ${response.status} ${body.code || ''}`);
      const [route] = body.routes;
      return {
        km: Number((route.distance / 1000).toFixed(1)),
        minutes: Math.round(route.duration / 60),
        roads: mainRoads(route.legs.flatMap((leg) => leg.steps)),
        line: route.geometry.coordinates.map(([lon, lat]) => [
          Number(lon.toFixed(5)),
          Number(lat.toFixed(5)),
        ]),
      };
    },
  );
}

/** Google Maps with the same journey, for trains, traffic and navigation. */
export const journeyLink = (from, to, mode) =>
  link('https://www.google.com/maps/dir/', {
    api: '1',
    ...(from
      ? { origin: `${from.lat.toFixed(5)},${from.lon.toFixed(5)}` }
      : {}),
    destination: `${to.lat.toFixed(5)},${to.lon.toFixed(5)}`,
    travelmode: mode === 'transit' ? 'transit' : PROFILES[mode][2],
  });
