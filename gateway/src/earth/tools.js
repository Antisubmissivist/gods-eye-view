/**
 * The questions the AI may put to live data. The model only chooses a tool and
 * its arguments; every number in the result is computed here.
 */
import { distanceKm, findPlace, namePoint } from './places.js';
import { findQuakes, fireCells, namedStrongest } from './events.js';
import { FEED_KM, aircraftNear, routeFits } from './flights.js';

const string = (description) => ({ type: 'string', description });
const number = (description) => ({ type: 'number', description });
const choice = (values, description) => ({
  type: 'string',
  enum: values,
  description,
});
const tool = (name, description, properties, required = []) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: { type: 'object', properties, required },
  },
});

const PLACE = string(
  'Place name in English, e.g. "Tokyo" or "Chile". Use "here" for the area the visitor is looking at.',
);
const PLACE_OR_WORLD = string(
  'Place name in English. If the question names a country, region or city, it must go here. "here" is the area the visitor is looking at; "world" is only for questions about the whole Earth.',
);

export const TOOLS = [
  tool(
    'find_flights',
    'Aircraft in the air right now around one place, with altitude, speed and, when known, route. Coverage is at most 400 km around a point.',
    {
      place: PLACE,
      scope: choice(
        ['city', 'region'],
        'city: within 100 km, for a city or airport. region: as wide as the feed allows, for a state or country.',
      ),
      order: choice(
        ['highest', 'lowest', 'fastest', 'nearest'],
        'Which aircraft to list first.',
      ),
    },
    ['place', 'scope'],
  ),
  tool(
    'find_earthquakes',
    'Recorded earthquakes, worldwide or around a place.',
    {
      place: PLACE_OR_WORLD,
      hours: number('How far back to look, 1 to 720. Default 24.'),
      min_magnitude: number('Smallest magnitude, 1 to 9. Default 2.5.'),
      order: choice(['strongest', 'latest'], 'Default strongest.'),
    },
    ['place'],
  ),
  tool(
    'find_fires',
    'Fires seen by satellite in the past 24 hours, worldwide, around a place, or around coordinates from an earlier result.',
    {
      place: PLACE_OR_WORLD,
      lat: number('Latitude of an earlier result, to look around that point.'),
      lon: number('Longitude of an earlier result, to look around that point.'),
    },
    ['place'],
  ),
  tool(
    'show_place',
    'Only move the map to a place. Use when the visitor asks to go somewhere and asks nothing about it.',
    { place: PLACE },
    ['place'],
  ),
];

const clamp = (value, low, high, fallback) =>
  Number.isFinite(Number(value)) && value !== null && value !== ''
    ? Math.min(high, Math.max(low, Number(value)))
    : fallback;
const round = (value, digits = 0) => Number(value.toFixed(digits));

class NotFound extends Error {}

/** A point and a search radius for whatever the model called a place. */
async function resolveArea(args, context, { cityKm, maxKm }) {
  if (Number.isFinite(args.lat) && Number.isFinite(args.lon)) {
    return { lat: args.lat, lon: args.lon, radiusKm: 300, name: null };
  }
  const query = String(args.place || '').trim();
  if (!query || /^(the )?(whole )?(world|earth|globe)$/i.test(query))
    return null;
  if (/^here$/i.test(query)) {
    const { lat, lon } = context.view;
    return { lat, lon, radiusKm: cityKm, name: null };
  }
  // "Fires near that earthquake": USGS's wording is not a name a map knows.
  const known = context.seen?.get(query.toLowerCase());
  if (known) return { ...known, radiusKm: 300, name: query };
  const place = await findPlace(query, context.lang, context.ctx);
  if (!place) throw new NotFound(`No place called "${query}" was found.`);
  const half = place.spanKm / 2;
  return {
    name: place.name,
    lat: place.lat,
    lon: place.lon,
    bounds: place.bounds,
    isCountry: place.isCountry,
    radiusKm: Math.round(Math.min(maxKm, Math.max(cityKm, half))),
  };
}

const describeArea = (area) =>
  area && {
    name: area.name,
    lat: round(area.lat, 2),
    lon: round(area.lon, 2),
    radius_km: area.radiusKm,
  };

/** A search by a place's own box has no radius to report. */
const describeBox = (area) =>
  area?.bounds
    ? { name: area.name, shape: 'rectangle around the place' }
    : describeArea(area);

const FLIGHT_ORDER = {
  highest: (a, b) => (b.altitudeM ?? -1) - (a.altitudeM ?? -1),
  lowest: (a, b) => (a.altitudeM ?? 1e9) - (b.altitudeM ?? 1e9),
  fastest: (a, b) => (b.speedKmh ?? -1) - (a.speedKmh ?? -1),
  nearest: (a, b) => a.distanceKm - b.distanceKm,
};

async function addRoute(craft, context) {
  if (!craft.callsign) return;
  const found = await context
    .internal(`/api/adsbdb/route/${encodeURIComponent(craft.callsign)}`)
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  if (!found?.found || !routeFits(craft, found)) return;
  craft.airline = found.airline;
  craft.from = `${found.origin.name} (${found.origin.code})`;
  craft.to = `${found.destination.name} (${found.destination.code})`;
}

async function findFlights(args, context) {
  const area = await resolveArea(args, context, {
    cityKm: 100,
    maxKm: args.scope === 'region' ? FEED_KM : 100,
  });
  if (!area) throw new NotFound('Flights need a place.');
  const order = FLIGHT_ORDER[args.order] ? args.order : 'highest';
  const feed = await aircraftNear(area, context.env, context.ctx);
  const nearby = feed.aircraft
    .map((craft) => ({ ...craft, distanceKm: distanceKm(area, craft) }))
    .filter((craft) => craft.distanceKm <= area.radiusKm);
  const airborne = nearby.filter((craft) => !craft.onGround);
  airborne.sort(FLIGHT_ORDER[order]);
  const top = airborne.slice(0, 5);
  await Promise.all(top.slice(0, 3).map((craft) => addRoute(craft, context)));
  return {
    facts: {
      kind: 'flights',
      area: describeArea(area),
      ...(area.isCountry
        ? { covers_only_the_middle_of_this_country: true }
        : {}),
      recorded_minutes_ago: Math.max(
        0,
        Math.round((Date.now() - feed.at) / 60_000),
      ),
      airborne: airborne.length,
      on_ground: nearby.length - airborne.length,
      listed_by: order,
      aircraft: top.map((craft) => ({
        callsign: craft.callsign,
        type: craft.type,
        altitude_m: craft.altitudeM,
        speed_kmh: craft.speedKmh,
        heading_degrees: craft.heading,
        distance_km: Math.round(craft.distanceKm),
        airline: craft.airline ?? null,
        from: craft.from ?? 'unknown',
        to: craft.to ?? 'unknown',
      })),
    },
    source: 'flights',
    at: feed.at,
    map: {
      layer: 'flights',
      lat: area.lat,
      lon: area.lon,
      radiusKm: area.radiusKm,
      focus: top[0]
        ? { id: top[0].id, lat: top[0].lat, lon: top[0].lon }
        : null,
      items: top.map(({ id, lat, lon }) => ({ id, lat, lon })),
    },
  };
}

async function findEarthquakes(args, context) {
  const area = await resolveArea(args, context, { cityKm: 300, maxKm: 3000 });
  const hours = clamp(args.hours, 1, 720, 24);
  const minMagnitude = clamp(args.min_magnitude, 1, 9, 2.5);
  const order = args.order === 'latest' ? 'latest' : 'strongest';
  let quakes = await findQuakes({ hours, minMagnitude, order, area });
  // A country's box reaches into its neighbours, but USGS names the country.
  const country = area?.isCountry && String(args.place).toLowerCase();
  const inside =
    country && quakes.filter((q) => q.place.toLowerCase().includes(country));
  const mixed = Boolean(country) && !inside.length && quakes.length > 0;
  if (inside?.length) quakes = inside;
  const now = Date.now();
  const top = quakes.slice(0, 5);
  context.seen ??= new Map();
  for (const { place, lat, lon } of top)
    context.seen.set(place.toLowerCase(), { lat, lon });
  return {
    facts: {
      kind: 'earthquakes',
      area: describeBox(area) ?? 'whole world',
      ...(mixed ? { may_include_neighbouring_countries: true } : {}),
      past_hours: hours,
      min_magnitude: minMagnitude,
      count: quakes.length === 200 ? 'at least 200' : quakes.length,
      ...(quakes.length ? {} : { outcome: 'The lookup worked. None found.' }),
      coverage:
        'Outside the United States, mostly magnitude 4.5 and above is listed, so smaller ones may be missing.',
      listed_by: order,
      list_shows_only_first: top.length,
      earthquakes: top.map((quake) => ({
        magnitude: quake.magnitude,
        place: quake.place,
        depth_km: quake.depthKm,
        hours_ago: round((now - quake.time) / 3_600_000, 1),
        time_utc: `${new Date(quake.time).toISOString().slice(0, 16)}Z`,
        lat: round(quake.lat, 2),
        lon: round(quake.lon, 2),
      })),
    },
    source: 'earthquakes',
    at: now,
    map: {
      layer: 'quakes',
      lat: top[0]?.lat ?? area?.lat ?? 0,
      lon: top[0]?.lon ?? area?.lon ?? 0,
      radiusKm: top[0] ? 600 : (area?.radiusKm ?? 6000),
      focus: top[0] ? { lat: top[0].lat, lon: top[0].lon } : null,
      items: top.map(({ lat, lon }) => ({ lat, lon })),
      quakes,
    },
  };
}

/** FIRMS wants west,south,east,north; a place's own box beats a circle. */
export function fireBox(area) {
  const box = area.bounds ?? {
    south: area.lat - area.radiusKm / 111,
    north: area.lat + area.radiusKm / 111,
    west: area.lon - area.radiusKm / (111 * Math.cos(area.lat * 0.01745)),
    east: area.lon + area.radiusKm / (111 * Math.cos(area.lat * 0.01745)),
  };
  return [
    Math.max(-180, box.west),
    Math.max(-90, box.south),
    Math.min(180, box.east),
    Math.min(90, box.north),
  ]
    .map((edge) => edge.toFixed(2))
    .join(',');
}

async function findFires(args, context) {
  const area = await resolveArea(args, context, { cityKm: 100, maxKm: 3000 });
  const fires = area
    ? await fireCells(context.env, fireBox(area))
    : await context.worldFires();
  const top = await namedStrongest(
    fires.cells,
    area ? 1 : 3,
    context.lang,
    context.ctx,
  );
  return {
    facts: {
      kind: 'fires',
      area: describeBox(area) ?? 'whole world',
      past_hours: 24,
      fire_detections: fires.detections,
      ...(fires.detections
        ? {}
        : { outcome: 'The lookup worked. None found.' }),
      note: 'A detection is one hot spot seen by a satellite; one large fire gives many, and gas flares count too.',
      strongest_spots: top.map((spot) => ({
        area: spot.place?.area ?? null,
        country: spot.place?.country ?? null,
        detections_within_about_50_km: spot.detections,
        heat_megawatts: Math.round(spot.megawatts),
        lat: round(spot.lat, 2),
        lon: round(spot.lon, 2),
      })),
    },
    source: 'fires',
    at: fires.at ?? Date.now(),
    map: {
      layer: 'fires',
      lat: top[0]?.lat ?? area?.lat ?? 0,
      lon: top[0]?.lon ?? area?.lon ?? 0,
      radiusKm: top[0] ? 400 : (area?.radiusKm ?? 6000),
      focus: top[0] ? { lat: top[0].lat, lon: top[0].lon } : null,
      items: top.map(({ lat, lon }) => ({ lat, lon })),
      fires: area ? fires.cells : undefined,
    },
  };
}

async function showPlace(args, context) {
  const area = await resolveArea(args, context, { cityKm: 3, maxKm: 4000 });
  if (!area) throw new NotFound('No place was given.');
  const named = area.name
    ? null
    : await namePoint(area, context.lang, context.ctx).catch(() => null);
  return {
    facts: {
      kind: 'place',
      name: area.name ?? named?.area ?? null,
      lat: round(area.lat, 2),
      lon: round(area.lon, 2),
    },
    source: 'places',
    at: Date.now(),
    map: {
      layer: null,
      lat: area.lat,
      lon: area.lon,
      radiusKm: area.radiusKm,
      focus: null,
    },
  };
}

const RUN = {
  find_flights: findFlights,
  find_earthquakes: findEarthquakes,
  find_fires: findFires,
  show_place: showPlace,
};

/** Run one tool. A failure becomes a fact the model must report, not a crash. */
export async function runTool(name, args, context) {
  if (!RUN[name]) return { facts: { error: `There is no tool ${name}.` } };
  try {
    return await RUN[name](args || {}, context);
  } catch (error) {
    console.warn(`[earth] ${name} failed:`, error?.message || error);
    return {
      facts: {
        error:
          error instanceof NotFound
            ? error.message
            : 'This data source is not answering right now.',
      },
    };
  }
}
