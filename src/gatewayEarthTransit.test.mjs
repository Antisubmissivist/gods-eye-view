import assert from 'node:assert/strict';
import test from 'node:test';
import { dated } from '../earth/src/strings.js';
import { AiBudget } from '../gateway/src/ai-budget.js';
import { runTool } from '../gateway/src/earth/tools.js';
import {
  JOURNEYS_PER_DAY,
  busCompanyAt,
  busMinutes,
  calendar,
  momentOf,
  oneName,
} from '../gateway/src/earth/transit.js';
import {
  plainAnswer,
  unsupportedNumbers,
} from '../gateway/src/earth/wording.js';

const TOKYO = { name: 'Tokyo Station', lat: 35.68124, lon: 139.76712 };
const HAMAMATSU = { name: 'Hamamatsu Station', lat: 34.70377, lon: 137.73465 };
const HOSPITAL = { name: 'University Hospital', lat: 34.7699, lon: 137.7337 };
const LONDON = { name: 'London', lat: 51.5, lon: -0.12 };
const PARIS = { name: 'Paris', lat: 48.86, lon: 2.35 };

const stop = (name) => ({ name, tz: 'Asia/Tokyo' });
const walk = (startTime, endTime) => ({
  mode: 'WALK',
  from: { name: 'START' },
  to: { name: 'END' },
  startTime,
  endTime,
  legGeometry: { points: '_ibE_ibE', precision: 5 },
});
const ride = (startTime, endTime, more) => ({
  mode: 'HIGHSPEED_RAIL',
  routeLongName: '',
  displayName: 'ひかり705号',
  headsign: '岡山',
  from: stop('東京'),
  to: stop('浜松'),
  startTime,
  endTime,
  legGeometry: { points: '_ibE_ibE', precision: 6 },
  ...more,
});
const HIKARI = {
  startTime: '2027-01-08T00:00:00Z',
  endTime: '2027-01-08T01:28:00Z',
  legs: [
    walk('2027-01-08T00:00:00Z', '2027-01-08T00:03:00Z'),
    ride('2027-01-08T00:03:00Z', '2027-01-08T01:27:00Z'),
    walk('2027-01-08T01:27:00Z', '2027-01-08T01:28:00Z'),
  ],
};
/** A train that leaves most of the way to be walked. */
const FAR_WALK = {
  startTime: '2027-01-08T00:12:00Z',
  endTime: '2027-01-08T01:10:00Z',
  legs: [
    ride('2027-01-08T00:12:00Z', '2027-01-08T00:30:00Z'),
    walk('2027-01-08T00:30:00Z', '2027-01-08T01:10:00Z'),
  ],
};

/** `timetable(url)` answers for Transitous; the clock stands at noon. */
function setting(t, { timetable, used = 0 }) {
  const asked = [];
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2027-01-02T03:00:00Z'),
  });
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(new URL(url));
    if (!String(url).includes('transitous')) return Response.json({});
    return timetable(new URL(url));
  });
  const data = new Map([['budget', { day: '2027-01-02', used }]]);
  const counter = new AiBudget({
    storage: {
      get: async (key) => data.get(key),
      put: async (key, value) => void data.set(key, value),
    },
  });
  const places = [TOKYO, HAMAMATSU, HOSPITAL, LONDON, PARIS];
  return {
    asked,
    context: {
      lang: 'zh',
      world: 'google',
      view: { lat: 35, lon: 139 },
      seen: new Map(places.map((place) => [place.name.toLowerCase(), place])),
      env: {
        GOOGLE_MAPSTOOLS_KEY: 'k',
        GOOGLE_EMBED_KEY: 'browser-key',
        AI_BUDGET: { idFromName: (name) => name, get: () => counter },
      },
      ctx: { waitUntil() {} },
    },
  };
}
const go = (from, to, more) => ({
  from: from.name,
  to: to.name,
  mode: 'transit',
  ...more,
});
const answers = (...itineraries) => Response.json({ itineraries });

test('the daily number of timetable requests stays below what Transitous allows', () => {
  assert.ok(JOURNEYS_PER_DAY < 720);
});

test('a time named by the visitor is read on the clocks at the start', () => {
  const iso = (local, zone) => new Date(momentOf(local, zone)).toISOString();
  assert.equal(
    iso('2027-01-08T09:00', 'Asia/Tokyo'),
    '2027-01-08T00:00:00.000Z',
  );
  assert.equal(
    iso('2027-07-08T09:00', 'Europe/London'),
    '2027-07-08T08:00:00.000Z',
  );
});

test('names written twice are shown once, in the language of the visitor', () => {
  assert.equal(oneName('草６４', 'zh'), '草64');
  const express = '(通勤特快 Commuter Special Rapid) 東京 Tōkyō';
  assert.equal(oneName(express, 'ja'), '(通勤特快) 東京');
  assert.equal(oneName(express, 'en'), '(Commuter Special Rapid) Tōkyō');
  assert.equal(
    oneName('JR中央線快速 JR Chūō Rapid Line', 'zh'),
    'JR中央線快速',
  );
  assert.equal(oneName('ひかり705号', 'en'), 'ひかり705号');
  assert.equal(oneName('King’s Cross', 'zh'), 'King’s Cross');
});

test('Japanese trains come with their name and station times', async (t) => {
  const { context, asked } = setting(t, { timetable: () => answers(HIKARI) });
  const { facts, source, map } = await runTool(
    'plan_route',
    go(TOKYO, HAMAMATSU, { time: '2027-01-08T09:00' }),
    context,
  );
  assert.equal(source, 'transit');
  assert.equal(facts.date, '2027-01-08');
  assert.equal(facts.asked_for, 'leaving from 2027-01-08 09:00');
  const [journey] = facts.journeys;
  assert.deepEqual(
    [journey.leave, journey.arrive, journey.duration, journey.changes],
    ['09:00', '10:28', '1 h 28 min', 0],
  );
  assert.equal(journey.total_walk_minutes, 4);
  assert.deepEqual(journey.rides[0].line, 'ひかり705号');
  assert.equal(journey.rides[0].departs, '09:03');
  assert.equal(journey.rides[0].arrives, '10:27');
  // No bus is needed to reach the station itself.
  assert.equal(facts.buses, undefined);
  assert.equal(map.embed.open, false);
  assert.ok(map.line.length > 1);
  // Google has no Japanese timetable for programs, so its share is not spent.
  assert.deepEqual(
    [...new Set(asked.map((url) => url.hostname))],
    ['api.transitous.org'],
  );
  const said = '09:03 坐ひかり705号，10:27 到滨松，全程 1 小时 28 分钟。';
  assert.deepEqual(unsupportedNumbers(said, [facts]), []);
  assert.match(plainAnswer([{ facts }], 'zh'), /ひかり705号 09:03 从 東京/);
});

test('arriving by a time lists the latest departure first', async (t) => {
  const early = {
    ...HIKARI,
    startTime: '2027-01-07T23:00:00Z',
    endTime: '2027-01-08T00:28:00Z',
  };
  const { context, asked } = setting(t, {
    timetable: () => answers(early, HIKARI),
  });
  const when = { time: '2027-01-08T10:30', arrive_by: true };
  const { facts } = await runTool(
    'plan_route',
    go(TOKYO, HAMAMATSU, when),
    context,
  );
  assert.equal(asked[0].searchParams.get('arriveBy'), 'true');
  assert.deepEqual(
    facts.journeys.map(({ leave }) => leave),
    ['09:00', '08:00'],
  );
});

test('"the 9:00 from the station" includes the 9:03, but not the 8:59', async (t) => {
  const from = (start, departs) => ({
    ...HIKARI,
    startTime: start,
    legs: [walk(start, departs), ride(departs, '2027-01-08T01:27:00Z')],
  });
  const inside = from('2027-01-07T23:57:00Z', '2027-01-08T00:03:00Z');
  const gone = from('2027-01-07T23:55:00Z', '2027-01-07T23:59:00Z');
  const { context, asked } = setting(t, {
    timetable: () => answers(gone, inside),
  });
  const nine = go(TOKYO, HAMAMATSU, { time: '2027-01-08T09:00' });
  const { facts } = await runTool('plan_route', nine, context);
  assert.ok(asked[0].searchParams.get('time') < '2027-01-08T00:00');
  assert.deepEqual(
    facts.journeys.map(({ rides }) => rides[0].departs),
    ['09:03'],
  );
});

test('a direct train comes before one a minute faster with changes', async (t) => {
  const hop = (start, end) =>
    ride(`2027-01-08T00:${start}:00Z`, `2027-01-08T00:${end}:00Z`);
  const changes = {
    startTime: '2027-01-08T00:03:00Z',
    endTime: '2027-01-08T00:39:00Z',
    legs: [hop('03', '12'), hop('15', '25'), hop('28', '39')],
  };
  const direct = {
    startTime: '2027-01-08T00:03:00Z',
    endTime: '2027-01-08T00:40:00Z',
    legs: [hop('03', '40')],
  };
  const { context } = setting(t, {
    timetable: () => answers(changes, direct),
  });
  const { facts } = await runTool('plan_route', go(TOKYO, HAMAMATSU), context);
  assert.deepEqual(
    facts.journeys.map((journey) => journey.changes),
    [0, 2],
  );
});

test('a name the open map lacks is looked up on Google', async (t) => {
  const before = globalThis.caches;
  globalThis.caches = {
    default: { match: async () => undefined, put: async () => {} },
  };
  t.after(() => {
    globalThis.caches = before;
  });
  const { context } = setting(t, { timetable: () => answers() });
  const answer = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('nominatim')) return Response.json([]);
    if (String(url).includes('searchText'))
      return Response.json({
        places: [
          {
            location: { latitude: HOSPITAL.lat, longitude: HOSPITAL.lon },
            attribution: { title: '浜松医科大学医学部附属病院 - Google Maps' },
          },
        ],
      });
    return answer(url, init);
  });
  const { facts } = await runTool(
    'plan_route',
    { from: HAMAMATSU.name, to: '浜松医科大学医学部附属病院', mode: 'transit' },
    context,
  );
  assert.equal(facts.to, '浜松医科大学医学部附属病院');
  assert.equal(facts.buses.company, '远铁巴士');
});

test('a time in the past is refused, not replaced by now', async (t) => {
  const { context, asked } = setting(t, { timetable: () => answers(HIKARI) });
  const past = go(TOKYO, HAMAMATSU, { time: '2026-01-08T09:00' });
  const { facts } = await runTool('plan_route', past, context);
  assert.match(facts.error, /has passed/);
  assert.equal(asked.length, 0);
});

test('where only buses go, no time is stated and the company is named', async (t) => {
  const { context } = setting(t, { timetable: () => answers(FAR_WALK) });
  const { facts, map } = await runTool(
    'plan_route',
    go(HAMAMATSU, HOSPITAL),
    context,
  );
  // The train with the 40 minute walk would only hide the bus.
  assert.equal(facts.journeys, undefined);
  assert.equal(facts.buses.company, '远铁巴士');
  assert.match(facts.buses.times, /Never state a bus time/);
  assert.deepEqual(
    map.links.map(({ kind }) => kind),
    ['busSearch', 'busLive', 'busStop', 'journey'],
  );
  assert.equal(map.embed.open, true);
  const embed = new URL(map.embed.url);
  assert.equal(embed.origin, 'https://www.google.com');
  assert.equal(embed.searchParams.get('mode'), 'transit');
});

test('from far away the train goes to the hub and the bus does the rest', async (t) => {
  const hub = '34.70377,137.73465';
  const { context, asked } = setting(t, {
    timetable: (url) =>
      url.searchParams.get('toPlace') === hub ? answers(HIKARI) : answers(),
  });
  const { facts, map } = await runTool(
    'plan_route',
    go(TOKYO, HOSPITAL),
    context,
  );
  assert.equal(asked.length, 2);
  assert.equal(facts.journeys[0].rides[0].to, '浜松');
  assert.match(facts.important, /end at 浜松駅, not at the destination/);
  // Even without the model, the answer does not stop at the station.
  assert.match(plainAnswer([{ facts }], 'zh'), /10:27 到 浜松。.*远铁巴士/);
  assert.equal(
    new URL(map.embed.url).searchParams.get('origin'),
    '浜松駅, 静岡県浜松市',
  );
});

/** The time the timetable was asked for, on Japanese clocks. */
const askedTime = (url) =>
  new Date(Date.parse(url.searchParams.get('time')) + 9 * 3_600_000)
    .toISOString()
    .slice(0, 16);

test('before an appointment the train leaves time for the bus', async (t) => {
  const hub = '34.70377,137.73465';
  const { context, asked } = setting(t, {
    timetable: (url) =>
      url.searchParams.get('toPlace') === hub ? answers(HIKARI) : answers(),
  });
  const by = go(TOKYO, HOSPITAL, { time: '2027-01-08T11:00', arrive_by: true });
  const { facts } = await runTool('plan_route', by, context);
  assert.equal(askedTime(asked[1]), '2027-01-08T10:15');
  assert.equal(facts.asked_for, 'arriving by 2027-01-08 11:00');
  assert.deepEqual(facts.bus_ride, {
    hub: '浜松駅',
    part: 'after',
    minutes_kept_free: 45,
  });
  assert.match(facts.important, /45 minutes stay free/);
});

test('after a start only buses reach, the train is one that can be caught', async (t) => {
  const hub = '34.70377,137.73465';
  const { context, asked } = setting(t, {
    timetable: (url) =>
      url.searchParams.get('fromPlace') === hub ? answers(HIKARI) : answers(),
  });
  const home = go(HOSPITAL, TOKYO, { time: '2027-01-07T17:00' });
  const { facts } = await runTool('plan_route', home, context);
  // 17:45, and the few minutes that are always looked at before.
  assert.equal(askedTime(asked[1]), '2027-01-07T17:38');
  assert.equal(facts.bus_ride.part, 'before');
  assert.match(facts.important, /bus is needed first/);
});

test('the time kept for a bus covers what Google Maps showed', () => {
  // Hamamatsu Station to the hospital (37 min) and to the flower park (43 min).
  assert.ok(busMinutes(7.4) >= 37 + 8 && busMinutes(7.4) <= 50);
  assert.ok(busMinutes(11.4) >= 43 + 8);
});

test('a journey that is mostly a walk is not offered as a train', async (t) => {
  const stroll = {
    startTime: '2027-01-08T00:00:00Z',
    endTime: '2027-01-08T00:21:00Z',
    legs: [
      walk('2027-01-08T00:00:00Z', '2027-01-08T00:06:00Z'),
      ride('2027-01-08T00:06:00Z', '2027-01-08T00:08:00Z'),
      walk('2027-01-08T00:08:00Z', '2027-01-08T00:21:00Z'),
    ],
  };
  const { context } = setting(t, { timetable: () => answers(stroll) });
  const castle = { name: 'Hamamatsu Castle', lat: 34.71177, lon: 137.72472 };
  context.seen.set('hamamatsu castle', castle);
  const { facts, map } = await runTool(
    'plan_route',
    go(HAMAMATSU, castle),
    context,
  );
  assert.equal(facts.journeys, undefined);
  assert.equal(facts.buses.company, '远铁巴士');
  assert.equal(map.embed.open, true);
});

test('the calendar names each day, so that next Friday is a Friday', () => {
  const now = Date.parse('2027-01-01T15:43:00Z');
  const text = calendar(now, 'Asia/Tokyo');
  assert.match(text, /^2027-01-02 00:43\. /);
  assert.match(text, /today: Saturday 2027-01-02, Sunday 2027-01-03/);
  assert.match(text, /Friday 2027-01-08/);
  assert.equal(dated('2027-01-08', 'zh'), '2027-01-08 周五');
});

test('a silent timetable is called silent, and Google’s map still helps', async (t) => {
  const { context } = setting(t, {
    timetable: () => new Response('busy', { status: 503 }),
  });
  const { facts, map } = await runTool(
    'plan_route',
    go(TOKYO, HAMAMATSU),
    context,
  );
  assert.match(facts.outcome, /not answering/);
  assert.equal(map.embed.open, true);
});

test('the timetable is not asked once the daily share is used', async (t) => {
  const { context, asked } = setting(t, {
    timetable: () => answers(HIKARI),
    used: JOURNEYS_PER_DAY,
  });
  const { facts } = await runTool('plan_route', go(TOKYO, HAMAMATSU), context);
  assert.equal(asked.length, 0);
  assert.match(facts.outcome, /not answering/);
});

test('bus times of a town: the company’s own pages, or an honest no', async (t) => {
  const { context } = setting(t, { timetable: () => answers() });
  const known = await runTool('town_buses', { place: HAMAMATSU.name }, context);
  assert.equal(known.map.sign, '遠鉄バス');
  assert.ok(!JSON.stringify(known.facts).includes('遠鉄'));
  assert.ok(known.map.links.every(({ url }) => url.startsWith('https://')));
  assert.match(plainAnswer([known], 'zh'), /远铁巴士 的官方页面/);
  const other = await runTool('town_buses', { place: PARIS.name }, context);
  assert.match(other.facts.error, /not known here/);
  assert.equal(busCompanyAt(TOKYO), null);
});

test('outside Japan Google answers first when it is for now', async (t) => {
  const { context, asked } = setting(t, { timetable: () => answers() });
  await runTool('plan_route', go(LONDON, PARIS), context);
  assert.deepEqual(
    asked.map((url) => url.hostname),
    ['mapstools.googleapis.com', 'api.transitous.org'],
  );
});
