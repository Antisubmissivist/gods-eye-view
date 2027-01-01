/**
 * Google Maps: rated places, and travel times with the traffic right now.
 *
 * Two locks keep this free. Google itself stops at 80 searches and 70 routes a
 * day (quotas of the project antist-earth-maps), and the counter here stops a
 * little earlier. 31 full days are 4,650 calls; 5,000 a month are free.
 *
 * Google's terms: show this only on Google's own globe, link the source, and
 * never store the content. So nothing here is cached, and every function
 * returns null when Google may not or cannot answer; OpenStreetMap then does.
 */
import { takeCall } from '../ai-budget.js';
import { openNow, readHours } from './hours.js';
import { distanceKm } from './places.js';

export const SEARCHES_PER_DAY = 75;
export const ROUTES_PER_DAY = 65;
const LANGUAGE = { en: 'en', zh: 'zh-CN', ja: 'ja' };
const LINE_POINTS = 2000;

async function ask(method, limit, body, { env, world }) {
  const key = env.GOOGLE_MAPSTOOLS_KEY?.trim();
  if (!key || world !== 'google') return null;
  if (!(await takeCall(env, `google-${method}`, limit))) return null;
  try {
    const response = await fetch(
      `https://mapstools.googleapis.com/v1:${method}`,
      {
        method: 'POST',
        headers: { 'X-Goog-Api-Key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(8000),
      },
    );
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (error) {
    console.warn(`[earth] google ${method}:`, error?.message || error);
    return null;
  }
}

/** The text inside the bracket that opens the string, brackets in it included. */
function bracketed(text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && --depth === 0) return text.slice(1, i);
  }
  return null;
}

/** One paragraph of Google's text. What cannot be read is left out. */
function readParagraph(text, now) {
  const [start, name, index] = /^\*\*(.+?)\*\* \[(\d+)\] /.exec(text) ?? [];
  if (!start) return null;
  const rest = text.slice(start.length);
  const head = rest.startsWith('(') ? bracketed(rest) : null;
  const place = { index: Number(index), name };
  for (const part of head?.split(' · ') ?? []) {
    const rated = /^(\d(?:\.\d)?)★ \(([\d,]+)\)$/.exec(part);
    if (rated) {
      place.rating = Number(rated[1]);
      place.reviews = Number(rated[2].replaceAll(',', ''));
    } else if (/^https?:\/\//.test(part)) place.website = part;
    else if (/^\+?\d[\d\s()-]{5,}$/.test(part)) place.phone = part;
    else if (/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b[^:]*: /.test(part))
      Object.assign(place, readHours(part, now));
    else if (/^[^\d\s+]{1,4}\s?[\d,]+([-–][\d,]+|\+)?$/.test(part))
      place.price = part;
    else place.address ??= part;
  }
  place.about =
    rest
      .slice(head === null ? 0 : head.length + 2)
      .trim()
      .slice(0, 300) || null;
  return place;
}

export function readPlaces({ places = [], summary = '' }, now = Date.now()) {
  const told = new Map();
  for (const paragraph of summary.split(/\n+(?=\*\*)/)) {
    const place = readParagraph(paragraph, now);
    if (place) told.set(place.index, place);
  }
  return places
    .map(({ location, attribution }, index) => ({
      name: attribution?.title?.replace(/ - Google Maps$/, ''),
      ...told.get(index),
      lat: location?.latitude,
      lon: location?.longitude,
      mapsUrl: attribution?.url ?? null,
    }))
    .filter(
      ({ name, lat, lon }) =>
        name && Number.isFinite(lat) && Number.isFinite(lon),
    )
    .map((place) => ({ ...place, openNow: openNow(place, now) }));
}

export async function googlePlaces(text, area, radiusM, context) {
  const found = await ask(
    'searchText',
    SEARCHES_PER_DAY,
    {
      textQuery: text,
      locationBias: {
        circle: {
          center: { latitude: area.lat, longitude: area.lon },
          radiusMeters: radiusM,
        },
      },
      languageCode: LANGUAGE[context.lang],
      pageSize: 8,
    },
    context,
  );
  const places = found ? readPlaces(found) : [];
  return places.length
    ? places.map((place) => ({
        ...place,
        distanceM: Math.round(distanceKm(area, place) * 1000),
      }))
    : null;
}

/** One place by its name, for names the open map does not know. */
export async function googlePlace(text, context) {
  const found = await ask(
    'searchText',
    SEARCHES_PER_DAY,
    { textQuery: text, languageCode: LANGUAGE[context.lang], pageSize: 1 },
    context,
  );
  const [place] = found ? readPlaces(found) : [];
  return place ? { name: place.name, lat: place.lat, lon: place.lon } : null;
}

/** Google's packed line as [lon, lat] pairs, thinned for long journeys. */
export function readLine(packed, scale = 1e5, most = LINE_POINTS) {
  const points = [];
  const at = [0, 0];
  let i = 0;
  while (i < packed.length) {
    for (const axis of [0, 1]) {
      let bits = 0;
      let shift = 0;
      let byte;
      do {
        byte = packed.charCodeAt(i++) - 63;
        bits |= (byte & 31) << shift;
        shift += 5;
      } while (byte >= 32);
      at[axis] += bits & 1 ? ~(bits >> 1) : bits >> 1;
    }
    points.push([at[1] / scale, at[0] / scale]);
  }
  const step = Math.ceil(points.length / most);
  return points.filter(
    (_, index) => index % step === 0 || index === points.length - 1,
  );
}

/** By car with the traffic right now, or by train and bus leaving now. */
export async function googleRoute(from, to, mode, context) {
  const point = ({ lat, lon }) => ({
    latLng: { latitude: lat, longitude: lon },
  });
  const found = await ask(
    'computeRoutes',
    ROUTES_PER_DAY,
    {
      origin: point(from),
      destination: point(to),
      includePolyline: true,
      ...(mode === 'transit'
        ? { travelMode: 'TRANSIT' }
        : {
            travelMode: 'DRIVE',
            routingPreference: 'ROUTING_PREFERENCE_TRAFFIC_AWARE_OPTIMAL',
          }),
    },
    context,
  );
  const route = found?.routes?.[0];
  const seconds = Number.parseInt(route?.duration, 10);
  if (!route?.distanceMeters || !seconds || !route.encodedPolyline) return null;
  return {
    km: Number((route.distanceMeters / 1000).toFixed(1)),
    minutes: Math.max(1, Math.round(seconds / 60)),
    line: readLine(route.encodedPolyline),
  };
}
