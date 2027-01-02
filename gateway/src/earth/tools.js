/**
 * The questions the AI may put to live data. The model only chooses a tool and
 * its arguments; every number in the result is computed here.
 */
import { distanceKm, findPlace, namePoint } from './places.js';
import { findQuakes, fireCells, namedStrongest } from './events.js';
import { FEED_KM, aircraftNear, routeFits } from './flights.js';
import {
  CATEGORIES,
  bookingLinks,
  journeyLink,
  placesNear,
  routeBetween,
} from './life.js';
import { googlePlace, googlePlaces, googleRoute } from './google.js';
import {
  busCompanyAt,
  inJapan,
  momentOf,
  planTransit,
  townBuses,
} from './transit.js';
import {
  flightArc,
  flightBookingLinks,
  resolveAirport,
  searchDuffelFlights,
  searchRakutenHotels,
} from './travel.js';
import { trainsIn } from './trains.js';
import { streetNear } from './street.js';
import zoneAt from '@photostructure/tz-lookup';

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
  tool(
    'walk_street',
    'Land on the street at a place, in first person, with Google Street View. Use when the visitor wants to walk or stroll somewhere, or to see a street, an entrance or a shop front from the ground.',
    {
      place: string(
        'Place in English and with its city, e.g. "Shibuya Crossing, Tokyo". "me" is the visitor\'s own position, "here" is the middle of the map.',
      ),
    },
    ['place'],
  ),
];

TOOLS.push(
  tool(
    'find_places',
    'Shops and services near a place: restaurants, cafes, hotels, pharmacies, stations and so on, usually with Google ratings, price range and opening hours. It does not know room prices or what is free. For hotels and restaurants the page shows links where the visitor can book.',
    {
      category: choice(Object.keys(CATEGORIES), 'What to look for.'),
      wish: string(
        'One or two words the name or cuisine should contain, in English as OpenStreetMap writes cuisines, e.g. "sushi", "ramen", "italian". "any" if the visitor named nothing.',
      ),
      request: string(
        'What the visitor wants, in their own words and without the place, e.g. "quiet sushi bar open late".',
      ),
      order: choice(
        ['best', 'rating', 'nearest'],
        'rating if the visitor wants the highest rated, nearest if they want the closest, otherwise best.',
      ),
      place: string(
        'Where, in English. "me" is the visitor\'s own position, "here" is the middle of the map.',
      ),
      radius_m: number('How far to look, 200 to 5000. Default 1000.'),
      check_in: string('Hotels only: arrival date as YYYY-MM-DD.'),
      check_out: string('Hotels only: departure date as YYYY-MM-DD.'),
      adults: number('Hotels only. Default 2.'),
      max_price_yen: number(
        'Hotels in Japan only: maximum price per night in JPY, e.g. 15000.',
      ),
    },
    ['category', 'wish', 'request', 'order', 'place'],
  ),
  tool(
    'find_airfares',
    'Search commercial flights and fares between two cities or airports, draw the 3D flight arc on the globe, and show direct booking links. Use when the visitor asks to fly, compare plane tickets, or book a flight.',
    {
      from: string(
        'Origin city or 3-letter IATA code in English, e.g. "Tokyo", "HND", "Osaka".',
      ),
      to: string(
        'Destination city or 3-letter IATA code in English, e.g. "Sapporo", "CTS", "Seoul".',
      ),
      date: string('Outbound departure date as YYYY-MM-DD.'),
      return_date: string('Optional return date as YYYY-MM-DD for round trips.'),
      adults: number('Number of adult passengers. Default 1.'),
      cabin: choice(
        ['economy', 'premium_economy', 'business', 'first'],
        'Cabin class. Default economy.',
      ),
    },
    ['from', 'to', 'date'],
  ),
  tool(
    'plan_route',
    'A route drawn on the map, with distance and travel time. By car the time includes the traffic right now. "transit" gives trains and buses with their lines and times, now or at a given time.',
    {
      from: string(
        'Start, in English and with its city, e.g. "Shinjuku Station, Tokyo". "me" is the visitor\'s own position, "here" is the middle of the map.',
      ),
      to: string(
        'Destination, in English and with its city, or "me" or "here".',
      ),
      mode: choice(
        ['car', 'foot', 'bike', 'transit'],
        'transit for trains, Shinkansen and buses. Default car.',
      ),
      time: string(
        'Only for transit, and only if the visitor named a day or time: YYYY-MM-DDTHH:MM exactly as they said it, never converted to UTC. "By 11:00 on 8 January" is 2027-01-08T11:00 with arrive_by true.',
      ),
      arrive_by: {
        type: 'boolean',
        description: 'true if the visitor must be there by that time.',
      },
    },
    ['from', 'to'],
  ),
  tool(
    'town_buses',
    'Where to find the exact bus times, stops and live bus positions of one town. Only when the visitor asks about buses without naming a destination; plan_route already includes this.',
    { place: PLACE },
    ['place'],
  ),
  tool(
    'switch_layer',
    'Show or hide something on the globe when the visitor asks to see it or to turn it off.',
    {
      layer: choice(
        [
          'flights',
          'military',
          'satellites',
          'launches',
          'quakes',
          'fires',
          'ships',
          'trains',
          'traffic',
          'gta',
          'plateau',
          'transit',
          'bikes',
          'cameras',
          'readers',
          'radio',
          'cables',
          'datacenters',
          'dams',
          'bases',
        ],
        'bikes: shared bikes. cameras: public road cameras. readers: number plate readers. radio: live radio stations. bases: military sites.',
      ),
      on: { type: 'boolean' },
    },
    ['layer', 'on'],
  ),
  tool(
    'set_mood',
    'Change the globe lighting and weather ambience: clear daylight, live local sun and real-time weather, golden sunset, or cyberpunk rainy night.',
    {
      mood: choice(
        ['day', 'live', 'sunset', 'rainy_night'],
        'day: clear daylight. live: real local solar time and weather. sunset: golden sunset. rainy_night: dark city lights with rain.',
      ),
    },
    ['mood'],
  ),
  tool(
    'start_roam',
    'Enter low-altitude first-person free roam mode (WASD flight / street cruising) at a place, or right where the visitor is looking.',
    {
      place: PLACE,
    },
    ['place'],
  ),
  tool(
    'ride_train',
    'Automatically pick an active moving Shinkansen or train near a place and immediately lock the camera onto it (chase view or first-person Cab View). Use whenever the visitor asks to track, follow, or ride a Shinkansen or train — never make them click manually.',
    {
      place: PLACE,
      kind: choice(
        ['shinkansen', 'any'],
        'shinkansen to prefer bullet trains, any for any moving rail train.',
      ),
      cab: {
        type: 'boolean',
        description:
          'true to sit inside the front driver cab view, false for third-person chase view.',
      },
    },
    ['place'],
  ),
);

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
  if (/^me$/i.test(query)) {
    if (!context.me)
      throw new NotFound(
        'The visitor has not shared their position. They can press the button for their own position on the map and ask again.',
      );
    return { ...context.me, radiusKm: cityKm, name: null };
  }
  if (/^here$/i.test(query)) {
    const { lat, lon } = context.view;
    return { lat, lon, radiusKm: cityKm, name: null };
  }
  // "Fires near that earthquake": USGS's wording is not a name a map knows.
  const known = context.seen?.get(query.toLowerCase());
  if (known) return { ...known, radiusKm: 300, name: query };
  const place =
    (await findPlace(query, context.lang, context.ctx)) ??
    (await googlePlace(query, context));
  if (!place)
    throw new NotFound(
      `No place called "${query}" was found.${/[^\p{sc=Latin}\p{sc=Common}]/u.test(query) ? ' Try once more with its name in English and its city.' : ''}`,
    );
  const half = (place.spanKm ?? 0) / 2;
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

const AS_NAMED = { cityKm: 1, maxKm: 4000 };

async function walkStreet(args, context) {
  const area = await resolveArea(args, context, AS_NAMED);
  if (!area) throw new NotFound('Say where to walk.');
  if (context.world !== 'google')
    throw new NotFound('Street pictures cannot be shown on this globe now.');
  if (!(await streetNear(area, context.env)))
    throw new NotFound('There are no street pictures near this place.');
  return {
    facts: {
      kind: 'street',
      name: area.name ?? args.place,
      note: 'The page is landing on the street there now. Say only that, and that the visitor can drag to look around and press the arrows to walk. The pictures were taken earlier, not live; the page shows when.',
    },
    source: 'google',
    at: Date.now(),
    map: {
      layer: null,
      lat: area.lat,
      lon: area.lon,
      radiusKm: 0.35,
      focus: null,
      street: true,
    },
  };
}

/** Everything found in one view, each place with where to read on or book. */
export function placesMap(area, places, category, stay, radiusM = 0) {
  let lat = area.lat;
  let lon = area.lon;
  let radiusKm = Math.max(0.35, (radiusM / 1000) * 1.1);
  let close = false;
  if (places.length === 1) {
    // A single matched hotel/place should zoom right onto the building itself.
    lat = places[0].lat;
    lon = places[0].lon;
    radiusKm = 0.16;
    close = true;
  } else if (places.length > 1) {
    // Frame the matched places themselves instead of an unrelated city center.
    lat = places.reduce((sum, p) => sum + p.lat, 0) / places.length;
    lon = places.reduce((sum, p) => sum + p.lon, 0) / places.length;
    const cos = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    const spreadKm = Math.max(
      ...places.map(
        (p) => Math.hypot(p.lat - lat, (p.lon - lon) * cos) * 111.2,
      ),
    );
    radiusKm = Math.max(0.22, spreadKm * 1.2);
    close = spreadKm < 0.7;
  }
  return {
    layer: null,
    lat,
    lon,
    radiusKm,
    close,
    focus: null,
    tilt: true,
    items: places.map((place) => {
      const links = bookingLinks(place, category, stay);
      return {
        lat: place.lat,
        lon: place.lon,
        name: place.name,
        badge: place.priceYen ? place.price : null,
        links,
        prep:
          category === 'hotel'
            ? {
                kind: 'hotel',
                name: place.name,
                checkIn: stay.checkIn || null,
                checkOut: stay.checkOut || null,
                adults: stay.adults || 2,
                priceYen: place.priceYen || null,
                url: links[0]?.url || null,
              }
            : null,
      };
    }),
    spots: true,
  };
}

/** Add one day to YYYY-MM-DD when the visitor asks for "one night". */
function nextDay(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd || '')) return null;
  return new Date(Date.parse(`${ymd}T12:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
}

async function findPlaces(args, context) {
  const category = CATEGORIES[args.category] ? args.category : 'restaurant';
  const area = await resolveArea(
    { place: args.place || 'here' },
    context,
    AS_NAMED,
  );
  if (!area) throw new NotFound('Say near which place to look.');
  const radius = clamp(args.radius_m, 200, 5000, 1000);
  const checkIn = /^\d{4}-\d{2}-\d{2}$/.test(args.check_in || '')
    ? args.check_in
    : null;
  const checkOut = /^\d{4}-\d{2}-\d{2}$/.test(args.check_out || '')
    ? args.check_out
    : checkIn
      ? nextDay(checkIn)
      : null;
  const stay = {
    checkIn,
    checkOut,
    adults: clamp(args.adults, 1, 10, 2),
    inJapan: inJapan(area),
  };
  const common = {
    kind: 'places',
    category,
    near: area.name ?? (/^me$/i.test(args.place) ? 'the visitor' : 'here'),
    wish: args.wish || null,
  };
  if (category === 'hotel' && stay.inJapan && checkIn && checkOut) {
    const vacant = await searchRakutenHotels(
      {
        area,
        checkIn,
        checkOut,
        adults: stay.adults,
        maxPriceYen: Number(args.max_price_yen) || null,
        radiusM: Math.max(radius, 1500),
      },
      context,
    );
    if (vacant) {
      return {
        facts: {
          ...common,
          check_in: checkIn,
          check_out: checkOut,
          adults: stay.adults,
          live_availability: true,
          ...(vacant.length
            ? {}
            : { outcome: 'The lookup worked. None found.' }),
          note: 'Live rooms and tax-included prices from Rakuten Travel. Booking is confirmed by the visitor on Rakuten Travel.',
          places: vacant.map((hotel) => ({
            name: hotel.name,
            distance_m: hotel.distanceM,
            rating: hotel.rating,
            reviews: hotel.reviews,
            price: hotel.price,
            price_yen: hotel.priceYen,
            plan: hotel.planName,
            address: hotel.address,
          })),
        },
        source: 'rakuten',
        at: Date.now(),
        map: placesMap(area, vacant, category, stay, radius),
      };
    }
  }
  const nearest = args.order === 'nearest';
  const rated = await googlePlaces(
    `${args.request || args.wish || ''} (${category.replace('_', ' ')})`,
    area,
    nearest ? Math.min(radius, 300) : radius,
    context,
  );
  if (rated) {
    if (nearest) rated.sort((a, b) => a.distanceM - b.distanceM);
    if (args.order === 'rating')
      rated.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    return {
      facts: {
        ...common,
        listed_by:
          { nearest: 'distance', rating: 'rating' }[args.order] ?? 'fit',
        note: 'The best matches on Google Maps, not every place there is. Vacancies are not known.',
        places: rated.map((place) => ({
          name: place.name,
          distance_m: place.distanceM,
          rating: place.rating,
          reviews: place.reviews,
          price: place.price,
          open_now: place.openNow,
          opening_hours: place.hours,
          special_hours: place.specialHours,
          address: place.address,
          about: place.about,
        })),
      },
      source: 'google',
      at: Date.now(),
      map: placesMap(area, rated, category, stay),
    };
  }
  const { places: all, partial } = await placesNear(
    category,
    args.wish,
    area,
    radius,
    context,
  );
  const top = all.slice(0, 8);
  return {
    facts: {
      ...common,
      within_m: radius,
      count:
        partial || all.length === 120 ? `at least ${all.length}` : all.length,
      ...(partial
        ? {
            incomplete:
              'Only part of the map could be searched just now, so there are probably more. Say so.',
          }
        : {}),
      ...(all.length ? {} : { outcome: 'The lookup worked. None found.' }),
      listed_by: 'distance',
      note: 'Mapped by volunteers; no ratings, prices or vacancies. Opening hours may be out of date.',
      places: top.map((place) => ({
        name: place.name,
        distance_m: place.distanceM,
        cuisine: place.cuisine,
        opening_hours: place.hours,
        stars: place.stars,
        takes_bookings: place.takesBookings,
      })),
    },
    source: 'places',
    at: Date.now(),
    map: placesMap(area, top, category, stay, radius),
  };
}

/** The time the visitor named, or null for now. */
function readMoment(time, { lat, lon }) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(time || '')) return null;
  const moment = momentOf(time, zoneAt(lat, lon));
  if (!(moment > Date.now() - 3_600_000))
    throw new NotFound(
      'That time has passed. Check the date against the clock and try again.',
    );
  return moment;
}

async function planRoute(args, context) {
  const mode = ['car', 'foot', 'bike', 'transit'].includes(args.mode)
    ? args.mode
    : 'car';
  const [from, to] = await Promise.all(
    [args.from, args.to].map((place) =>
      resolveArea({ place }, context, AS_NAMED),
    ),
  );
  if (!from || !to) throw new NotFound('A route needs a start and an end.');
  const links = [{ kind: 'journey', url: journeyLink(from, to, mode) }];
  const ends = [from, to].map(({ lat, lon, name }) => ({ lat, lon, name }));
  const half = distanceKm(from, to) / 2;
  const middle = {
    lat: (from.lat + to.lat) / 2,
    lon: (from.lon + to.lon) / 2,
    radiusKm: Math.max(0.4, half * 1.25),
  };
  const facts = {
    kind: 'route',
    from: from.name ?? args.from,
    to: to.name ?? args.to,
    mode,
  };
  const whole = { ...middle, layer: null, focus: null, ends, links };
  const moment = mode === 'transit' ? readMoment(args.time, from) : null;
  // Google answers programs with nothing in Japan, and knows only "now".
  const live =
    mode === 'car' || (mode === 'transit' && !moment && !inJapan(from))
      ? await googleRoute(from, to, mode, context)
      : null;
  if (live)
    return {
      source: 'google',
      at: Date.now(),
      facts: {
        ...facts,
        distance_km: live.km,
        minutes_now: live.minutes,
        note:
          mode === 'car'
            ? 'Time with the traffic right now, from Google Maps.'
            : 'Leaving now, from Google Maps. Lines and changes are not known here; the link under the answer shows them.',
      },
      map: { ...whole, tilt: half < 40, line: live.line },
    };
  if (mode === 'transit') {
    const when = { moment, arriveBy: args.arrive_by === true };
    const plan = await planTransit(from, to, when, context);
    return {
      source: plan.source ?? 'roads',
      at: Date.now(),
      facts: { ...facts, ...plan.facts },
      map: {
        ...whole,
        ...(plan.line ? { tilt: half < 40, line: plan.line } : {}),
        links: [...plan.links, ...links],
        sign: plan.sign,
        embed: plan.embed,
      },
    };
  }
  const route = await routeBetween(from, to, mode, context.ctx);
  if (!route)
    throw new NotFound('There is no road route between these two places.');
  return {
    source: 'roads',
    at: Date.now(),
    facts: {
      ...facts,
      distance_km: route.km,
      usual_minutes: route.minutes,
      main_roads: route.roads,
      note: 'Usual time without current traffic.',
    },
    map: { ...whole, tilt: half < 40, line: route.line },
  };
}

async function findTownBuses(args, context) {
  const area = await resolveArea(args, context, AS_NAMED);
  const company = area && busCompanyAt(area);
  if (!company)
    throw new NotFound(
      'Stop timetables of this town are not known here. With a start and a destination the journey can be looked up.',
    );
  const { facts, links, sign } = townBuses(company, context.lang);
  return {
    facts: { ...facts, place: area.name ?? args.place },
    source: null,
    at: Date.now(),
    map: {
      layer: null,
      lat: area.lat,
      lon: area.lon,
      radiusKm: 1,
      focus: null,
      links,
      sign,
    },
  };
}

async function switchLayer(args) {
  const on = args.on !== false;
  return {
    facts: { kind: 'layer', layer: args.layer, shown: on },
    source: null,
    at: Date.now(),
    map: { switch: { layer: String(args.layer), on } },
  };
}

async function findAirfares(args, context) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(args.date || '') ? args.date : null;
  if (!date) throw new NotFound('Give a departure date (YYYY-MM-DD).');
  const returnDate = /^\d{4}-\d{2}-\d{2}$/.test(args.return_date || '')
    ? args.return_date
    : null;
  const adults = clamp(args.adults, 1, 6, 1);
  const cabin = ['economy', 'premium_economy', 'business', 'first'].includes(
    args.cabin,
  )
    ? args.cabin
    : 'economy';

  let from = resolveAirport(args.from);
  if (!from) {
    const place = await resolveArea({ place: args.from }, context, AS_NAMED).catch(
      () => null,
    );
    from = resolveAirport(args.from, place);
  }
  let to = resolveAirport(args.to);
  if (!to) {
    const place = await resolveArea({ place: args.to }, context, AS_NAMED).catch(
      () => null,
    );
    to = resolveAirport(args.to, place);
  }
  if (!from || !to || from.code === to.code)
    throw new NotFound('Could not match two different airports for this flight.');

  const km = Math.round(distanceKm(from, to));
  const offers = await searchDuffelFlights(
    { fromCode: from.code, toCode: to.code, date, returnDate, adults, cabin },
    context,
  );
  const links = flightBookingLinks({
    fromCode: from.code,
    toCode: to.code,
    date,
    returnDate,
    adults,
  });
  const arc = flightArc(from, to);
  const mid = {
    lat: (from.lat + to.lat) / 2,
    lon: (from.lon + to.lon) / 2,
    radiusKm: Math.max(200, km * 0.68),
  };
  return {
    source: offers ? 'duffel' : null,
    at: Date.now(),
    facts: {
      kind: 'airfares',
      from: `${from.name} (${from.code})`,
      to: `${to.name} (${to.code})`,
      from_code: from.code,
      to_code: to.code,
      date,
      return_date: returnDate,
      adults,
      distance_km: km,
      live_prices: Boolean(offers?.length),
      offers: offers ?? [],
      note: offers?.length
        ? 'Live airline offers from Duffel. The visitor confirms and pays on the booking page.'
        : 'Live airfare pricing is not enabled on this server yet; the pre-filled links under the answer open Google Flights and Skyscanner with these airports and dates.',
    },
    map: {
      ...mid,
      layer: null,
      focus: null,
      tilt: true,
      arc,
      ends: [
        { lat: from.lat, lon: from.lon, name: `${from.code} ${from.name}` },
        { lat: to.lat, lon: to.lon, name: `${to.code} ${to.name}` },
      ],
      links,
      prep: {
        kind: 'flight',
        fromCode: from.code,
        toCode: to.code,
        date,
        returnDate,
        adults,
        url: links[0]?.url || null,
      },
    },
  };
}

async function setMood(args) {
  const mood = ['day', 'live', 'sunset', 'rainy_night'].includes(args.mood)
    ? args.mood
    : 'day';
  return {
    facts: { kind: 'mood', mood },
    source: null,
    at: Date.now(),
    map: { mood },
  };
}

async function startRoam(args, context) {
  const area = await resolveArea(args, context, AS_NAMED);
  if (!area) throw new NotFound('Say where to roam.');
  return {
    facts: {
      kind: 'roam',
      name: area.name ?? args.place,
      note: 'The page is entering free-roam mode there. Tell the visitor they can move with WASD, climb with Q/E, hold Shift to boost, drag to look around, and press Esc to exit.',
    },
    source: null,
    at: Date.now(),
    map: {
      layer: null,
      lat: area.lat,
      lon: area.lon,
      radiusKm: 0.25,
      focus: null,
      roam: true,
    },
  };
}

async function rideTrain(args, context) {
  const area =
    (await resolveArea(args, context, { cityKm: 40, maxKm: 120 }).catch(
      () => null,
    )) ?? { lat: 35.6812, lon: 139.7671, name: 'Tokyo' };
  const box = {
    south: area.lat - 0.35,
    west: area.lon - 0.45,
    north: area.lat + 0.35,
    east: area.lon + 0.45,
  };
  const feed = await trainsIn(box, context.env);
  const now = Date.now();
  const moving = (feed.trains ?? []).filter(
    (t) =>
      t.legs?.some((l) => l.dep <= now && now <= l.arr) ||
      (t.dep <= now && now <= t.arr),
  );
  const wantBullet = args.kind !== 'any';
  const picked =
    (wantBullet && moving.find((t) => t.kind === 'shinkansen')) ||
    moving[0] ||
    (wantBullet && feed.trains?.find((t) => t.kind === 'shinkansen')) ||
    feed.trains?.[0];
  if (!picked)
    throw new NotFound(
      `No active trains were found near ${area.name ?? args.place} right now.`,
    );
  const cab = args.cab === true;
  return {
    source: 'transit',
    at: feed.at ?? now,
    facts: {
      kind: 'ride_train',
      name: picked.name,
      train_kind: picked.kind,
      from: picked.from,
      to: picked.to,
      cab,
      note: 'The page has automatically locked the camera onto this live train. Tell the visitor which train they are riding and between which stations.',
    },
    map: {
      layer: 'trains',
      lat: picked.path[0][1],
      lon: picked.path[0][0],
      radiusKm: 0.4,
      focus: null,
      rideTrain: { id: picked.id, cab, train: picked },
    },
  };
}

const RUN = {
  find_places: findPlaces,
  find_airfares: findAirfares,
  plan_route: planRoute,
  town_buses: findTownBuses,
  switch_layer: switchLayer,
  set_mood: setMood,
  start_roam: startRoam,
  ride_train: rideTrain,
  find_flights: findFlights,
  find_earthquakes: findEarthquakes,
  find_fires: findFires,
  show_place: showPlace,
  walk_street: walkStreet,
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
