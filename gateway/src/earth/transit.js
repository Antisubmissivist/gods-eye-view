/**
 * Trains and buses.
 *
 * Google gives Japanese timetables to nobody's program, only to its own map. So
 * times come from Transitous (open timetables, run by volunteers), and the page
 * can show Google's own map of the same journey.
 *
 * Some bus companies publish no open timetable. Then only the company's own
 * page is exact, and its terms forbid reading it by program: the page links
 * there, and no bus time is ever stated here.
 */
import zoneAt from '@photostructure/tz-lookup';
import { takeCall } from '../ai-budget.js';
import { readLine } from './google.js';
import { distanceKm } from './places.js';

// Transitous wants to be asked before anyone sends more than about 720 a day.
export const JOURNEYS_PER_DAY = 600;
const LINE_POINTS = 2000;
/** A "train journey" with a longer walk than this only hides a missing bus. */
const WALK_MINUTES = 20;

/** From this near the main station nobody needs a bus. */
const HUB_KM = 1.2;

const ENTETSU = 'https://transfer-cloud.navitime.biz/entetsu';
const COMPANIES = [
  {
    name: '遠鉄バス',
    area: { south: 34.6, north: 35.12, west: 137.49, east: 137.95 },
    hub: { name: '浜松駅', lat: 34.70377, lon: 137.73465 },
    links: [
      { kind: 'busSearch', url: `${ENTETSU}?feature=transfer` },
      { kind: 'busLive', url: `${ENTETSU}?feature=busApproaching` },
      {
        kind: 'busStop',
        name: '浜松駅',
        url: `${ENTETSU}/courses?busstop=00460001`,
      },
    ],
  },
];

/** The company that runs the buses there and keeps its timetable to itself. */
export const busCompanyAt = ({ lat, lon }) =>
  COMPANIES.find(
    ({ area }) =>
      lat > area.south &&
      lat < area.north &&
      lon > area.west &&
      lon < area.east,
  ) ?? null;

export const inJapan = ({ lat, lon }) => zoneAt(lat, lon) === 'Asia/Tokyo';

/** Swedish writes dates as 2027-01-01 21:05. */
export const localTime = (time, timeZone) =>
  new Date(time).toLocaleString('sv-SE', { timeZone }).slice(0, 16);

/** The moment when clocks in that zone show this time. */
export function momentOf(local, timeZone) {
  const asUtc = Date.parse(`${local.slice(0, 16)}Z`);
  const shown = Date.parse(
    `${localTime(asUtc, timeZone).replace(' ', 'T')}:00Z`,
  );
  return asUtc * 2 - shown;
}

const CJK = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}';
const LATIN = "[A-Za-z\\u00c0-\\u024f][A-Za-z\\u00c0-\\u024f'’. -]*";
const AFTER_JAPANESE = new RegExp(`(?<=[${CJK}ー)]) +${LATIN}`, 'gu');
const BEFORE_LATIN = new RegExp(
  `[^ (]*[${CJK}][^ )]* +(?=[A-Za-z\\u00c0-\\u024f])`,
  'gu',
);

/** "新宿 Shinjuku" is two names in one; keep the one the visitor reads. */
export const oneName = (text, lang) =>
  String(text || '')
    .replace(lang === 'en' ? BEFORE_LATIN : AFTER_JAPANESE, '')
    .trim();

function lineName({ mode, routeLongName, displayName, agencyName }, lang) {
  const names =
    mode === 'BUS'
      ? [displayName, routeLongName]
      : [routeLongName, displayName];
  // Some feeds put an internal number where the name belongs.
  return oneName(
    names.find((name) => name && !/^\d{5,}$/.test(name)) ?? agencyName,
    lang,
  );
}

const between = (start, end) =>
  Math.round((Date.parse(end) - Date.parse(start)) / 60_000);

/** One way to travel, in the local times of the stations. */
export function readJourney({ startTime, endTime, legs }, zone, lang) {
  const clock = (time, place) =>
    localTime(time, place?.tz ?? zone).slice(11, 16);
  const rides = legs.filter((leg) => leg.mode !== 'WALK');
  const minutes = between(startTime, endTime);
  return {
    leave: clock(startTime, rides[0]?.from),
    arrive: clock(endTime, rides.at(-1)?.to),
    minutes,
    duration: `${minutes < 60 ? '' : `${Math.floor(minutes / 60)} h `}${minutes % 60} min`,
    changes: rides.length - 1,
    walk_minutes: legs
      .filter((leg) => leg.mode === 'WALK')
      .reduce((sum, leg) => sum + between(leg.startTime, leg.endTime), 0),
    rides: rides.map((leg) => ({
      line: lineName(leg, lang),
      towards: oneName(leg.headsign, lang) || undefined,
      from: oneName(leg.from.name, lang),
      departs: clock(leg.startTime, leg.from),
      platform: leg.from.track || undefined,
      to: oneName(leg.to.name, lang),
      arrives: clock(leg.endTime, leg.to),
    })),
  };
}

const readLegs = (legs) =>
  legs.flatMap(({ legGeometry }) =>
    readLine(
      legGeometry.points,
      10 ** legGeometry.precision,
      Math.ceil(LINE_POINTS / legs.length),
    ),
  );

async function askTimetable(from, to, { moment, arriveBy }, { env }) {
  if (!(await takeCall(env, 'transitous', JOURNEYS_PER_DAY)))
    throw new Error('transitous: no call left today');
  const point = ({ lat, lon }) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const response = await fetch(
    `https://api.transitous.org/api/v5/plan?${new URLSearchParams({
      fromPlace: point(from),
      toPlace: point(to),
      numItineraries: '4',
      ...(moment ? { time: new Date(moment).toISOString() } : {}),
      ...(moment && arriveBy ? { arriveBy: 'true' } : {}),
    })}`,
    {
      headers: {
        'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
      },
      signal: AbortSignal.timeout(12_000),
    },
  );
  if (!response.ok) throw new Error(`transitous HTTP ${response.status}`);
  const { itineraries } = await response.json();
  const soonest = (a, b) => Date.parse(a.endTime) - Date.parse(b.endTime);
  const latest = (a, b) => Date.parse(b.startTime) - Date.parse(a.startTime);
  return itineraries
    .filter(({ legs }) => legs.some((leg) => leg.mode !== 'WALK'))
    .sort(moment && arriveBy ? latest : soonest);
}

/** Google's own map of the journey, for people only. Free without a limit. */
function googleMap(from, to, { env, lang }) {
  const key = env.GOOGLE_EMBED_KEY?.trim();
  if (!key) return null;
  const point = ({ lat, lon }) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
  return `https://www.google.com/maps/embed/v1/directions?${new URLSearchParams(
    {
      key,
      origin: point(from),
      destination: point(to),
      mode: 'transit',
      language: { zh: 'zh-CN', ja: 'ja' }[lang] ?? 'en',
    },
  )}`;
}

const busFacts = ({ name }) => ({
  company: name,
  times:
    'Not known here. Never state a bus time, line, stop or duration. Say that the exact times and the live positions are on the page of this company, linked under the answer.',
});

/** What is known about the buses of one town. */
export const townBuses = (company) => ({
  facts: { kind: 'buses', buses: busFacts(company) },
  links: company.links,
});

/**
 * Trains and buses from one point to another. `when` is {moment, arriveBy}.
 * Returns facts for the model, and what the page shows.
 */
export async function planTransit(from, to, when, context) {
  const { lang } = context;
  const needed = (place) => {
    const company = busCompanyAt(place);
    return company && distanceKm(place, company.hub) > HUB_KM ? company : null;
  };
  const company = needed(to) ?? needed(from);
  const zone = zoneAt(from.lat, from.lon);
  const search = async (start, end) =>
    (await askTimetable(start, end, when, context))
      .map((found) => ({ found, journey: readJourney(found, zone, lang) }))
      .filter(({ journey }) => !company || journey.walk_minutes <= WALK_MINUTES)
      .slice(0, 3);
  let ends = [from, to];
  let rest = null;
  let journeys = [];
  let silent = false;
  try {
    journeys = await search(from, to);
    // To an address only buses reach: by train to the hub, then the bus.
    if (
      !journeys.length &&
      company &&
      busCompanyAt(from) !== busCompanyAt(to)
    ) {
      const arriving = company === busCompanyAt(to);
      ends = arriving ? [from, company.hub] : [company.hub, to];
      rest = arriving ? [company.hub, to] : [from, company.hub];
      journeys = await search(...ends);
    }
  } catch (error) {
    console.warn('[earth] timetable:', error?.message || error);
    silent = true;
  }
  if (!journeys.length) rest = null;
  const map = googleMap(...(rest ?? [from, to]), context);
  return {
    source: journeys.length ? 'transit' : null,
    line: journeys.length ? readLegs(journeys[0].found.legs) : null,
    links: company?.links ?? [],
    // Without a train to show, Google's map is the answer: open it at once.
    embed: map && { url: map, open: Boolean(company) || !journeys.length },
    facts: {
      ...(journeys.length
        ? {
            date: localTime(journeys[0].found.startTime, zone).slice(0, 10),
            journeys: journeys.map(({ journey }) => journey),
            note: 'Planned times from open timetables, without delays, fares or free seats.',
          }
        : {
            outcome: silent
              ? 'The timetable is not answering right now.'
              : 'The open timetable has no connection for this; it lacks many bus companies.',
          }),
      ...(rest && journeys.length
        ? {
            journeys_cover_only: `${ends[0].name ?? 'the start'} to ${ends[1].name ?? 'the destination'}; the rest is by bus`,
          }
        : {}),
      ...(company ? { buses: busFacts(company) } : {}),
      ...(map
        ? {
            on_the_page:
              'Google Maps with the trains and buses of this journey for leaving now. You cannot read it.',
          }
        : {}),
    },
  };
}
