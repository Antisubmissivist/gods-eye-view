import assert from 'node:assert/strict';
import test from 'node:test';
import { localDays } from '../earth/src/strings.js';
import { AiBudget } from '../gateway/src/ai-budget.js';
import {
  ROUTES_PER_DAY,
  SEARCHES_PER_DAY,
  readLine,
  readPlaces,
} from '../gateway/src/earth/google.js';
import { hours24, openNow } from '../gateway/src/earth/hours.js';
import { runTool } from '../gateway/src/earth/tools.js';
import {
  plainAnswer,
  unsupportedNumbers,
} from '../gateway/src/earth/wording.js';

const NOW = Date.parse('2027-01-01T08:00:00Z');
const spot = (latitude, title) => ({
  location: { latitude, longitude: 139 },
  attribution: {
    title: `${title} - Google Maps`,
    url: `https://maps.google.com/maps?cid=${latitude}`,
  },
});
const SUSHI = {
  places: [spot(35.001, 'Itamae'), spot(35.002, 'Plain')],
  summary: [
    '**Itamae** [0] (4.7★ (2,966) · 日本〒105-0004 Tokyo (Shinbashi) 3F · ¥3000-8000 · +81 3-6452-8601 · https://itamae.co.jp/ · [板前寿司] Mon-Sat: 11:30AM-4AM; Sun: 5-11PM [Exception] 2026-12-20: Closed; 2027-01-01 to 2027-01-04: 12-3PM [Exception] 2027-03-21: Closed / [Lunch] Tue-Fri: 11:30AM-2PM) 是一家安静的寿司店。',
    '**Plain** [1] 没有括号的说明。',
  ].join('\n\n'),
};

/** A page on Google's globe, with working counters that already used `used`. */
function setting(t, { used = 0, world = 'google', google } = {}) {
  const before = globalThis.caches;
  const asked = [];
  const kept = [];
  globalThis.caches = {
    default: {
      match: async () => undefined,
      put: async (key) => void kept.push(key.url),
    },
  };
  t.after(() => {
    globalThis.caches = before;
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    asked.push(new URL(url).hostname);
    if (String(url).includes('mapstools')) return google(JSON.parse(init.body));
    if (String(url).includes('routing'))
      return Response.json({
        code: 'Ok',
        routes: [
          {
            distance: 5000,
            duration: 600,
            legs: [{ steps: [] }],
            geometry: { coordinates: [[139, 35]] },
          },
        ],
      });
    return Response.json({ elements: [] });
  });
  const counters = new Map();
  const day = new Date().toISOString().slice(0, 10);
  const counter = (name) => {
    if (!counters.has(name)) {
      const data = new Map([['budget', { day, used }]]);
      counters.set(
        name,
        new AiBudget({
          storage: {
            get: async (key) => data.get(key),
            put: async (key, value) => void data.set(key, value),
          },
        }),
      );
    }
    return counters.get(name);
  };
  return {
    asked,
    kept,
    context: {
      lang: 'zh',
      world,
      view: { lat: 35, lon: 139 },
      me: { lat: 35.01, lon: 139.01 },
      env: {
        GOOGLE_MAPSTOOLS_KEY: 'k',
        AI_BUDGET: { idFromName: (name) => name, get: counter },
      },
      ctx: { waitUntil() {} },
    },
  };
}
const search = {
  category: 'restaurant',
  wish: 'sushi',
  request: '安静的寿司店',
  place: 'here',
};
const drive = { from: 'me', to: 'here', mode: 'car' };
const GOOGLE = 'mapstools.googleapis.com';

test('the daily limits stay inside the free share of the longest month', () => {
  assert.ok((SEARCHES_PER_DAY + ROUTES_PER_DAY) * 32 < 5000);
});

test('ratings, prices and hours are read, and what is unreadable is left out', () => {
  const [itamae, plain] = readPlaces(SUSHI, NOW);
  assert.deepEqual(
    [itamae.rating, itamae.reviews, itamae.price, itamae.phone],
    [4.7, 2966, '¥3000-8000', '+81 3-6452-8601'],
  );
  assert.equal(itamae.address, '日本〒105-0004 Tokyo (Shinbashi) 3F');
  assert.equal(itamae.hours, 'Mon-Sat: 11:30-04:00; Sun: 17:00-23:00');
  assert.equal(itamae.specialHours, '2027-01-01 to 2027-01-04: 12:00-15:00');
  assert.equal(itamae.about, '是一家安静的寿司店。');
  assert.equal(plain.name, 'Plain');
  assert.equal(plain.rating, undefined);
});

test('hours around midnight and noon are converted correctly', () => {
  assert.equal(hours24('12-4AM, 11:30AM-12AM'), '00:00-04:00, 11:30-00:00');
  assert.equal(hours24('2027-01-01: Closed'), '2027-01-01: Closed');
  assert.equal(
    localDays('Mon-Fri: 08:00-20:00; Sun: Closed', 'zh'),
    '周一-周五: 08:00-20:00; 周日: 休息',
  );
});

test('whether a place is open follows its own clock, midnight and holidays', () => {
  const tokyo = {
    lat: 35.66,
    lon: 139.74,
    hours: 'Mon-Tue, Thu-Sat: 18:00-02:00',
    specialHours: '2027-01-01: Closed',
  };
  const at = (time, place = tokyo) =>
    openNow(place, Date.parse(`${time}:00+09:00`));
  assert.equal(at('2027-01-04T19:00'), true); // Monday
  assert.equal(at('2027-01-05T01:30'), true); // still Monday's evening
  assert.equal(at('2027-01-04T01:30'), false); // Sunday is left out
  assert.equal(at('2027-01-06T19:00'), false); // Wednesday is left out
  assert.equal(at('2027-01-01T19:00'), false); // a usual Friday, but closed
  assert.equal(at('2027-01-02T01:30'), false); // nothing ran over from it
  const london = { ...tokyo, lat: 51.5, lon: -0.1 };
  assert.equal(at('2027-01-05T04:00', london), true); // Monday 19:00 there
  const shop = { ...tokyo, hours: 'Mon-Sun: Open 24 hours' };
  assert.equal(at('2027-01-04T04:00', shop), true);
  assert.equal(at('2027-01-04T04:00', { ...tokyo, hours: null }), null);
});

test('an hour may be said in either clock, but not invented', () => {
  const facts = { hours: 'Mon: 11:30-23:00' };
  assert.deepEqual(unsupportedNumbers('开到晚上 11 点。', facts), []);
  assert.deepEqual(unsupportedNumbers('开到晚上 10 点。', facts), ['10']);
});

test("Google's packed line is unpacked", () => {
  // The worked example in Google's description of the format.
  assert.deepEqual(readLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [
    [-120.2, 38.5],
    [-120.95, 40.7],
    [-126.453, 43.252],
  ]);
});

test('a place search answers from Google, links it and stores nothing', async (t) => {
  let sent;
  const { context, kept } = setting(t, {
    google: (body) => {
      sent = body;
      return Response.json(SUSHI);
    },
  });
  const { facts, source, map } = await runTool('find_places', search, context);
  assert.match(sent.textQuery, /安静的寿司店/);
  assert.equal(source, 'google');
  assert.equal(facts.places[0].rating, 4.7);
  assert.ok(
    map.items[0].links.some(
      ({ url }) => url === 'https://maps.google.com/maps?cid=35.001',
    ),
  );
  assert.deepEqual(kept, []);
  assert.match(plainAnswer([{ facts }], 'zh'), /Itamae.*4\.7/);
});

test('driving time includes the traffic right now', async (t) => {
  let sent;
  const { context, kept } = setting(t, {
    google: (body) => {
      sent = body;
      return Response.json({
        routes: [
          {
            distanceMeters: 19169,
            duration: '1347s',
            encodedPolyline: '_p~iF~ps|U_ulLnnqC',
          },
        ],
      });
    },
  });
  const { facts, map } = await runTool('plan_route', drive, context);
  assert.match(sent.routingPreference, /TRAFFIC_AWARE/);
  assert.deepEqual([facts.distance_km, facts.minutes_now], [19.2, 22]);
  assert.equal(map.line.length, 2);
  assert.deepEqual(kept, []);
});

test('a used-up share, another globe or a failure never costs anything', async (t) => {
  const google = () => assert.fail('Google was asked');
  for (const options of [
    { used: Math.max(SEARCHES_PER_DAY, ROUTES_PER_DAY), google },
    { world: null, google },
    { google: () => new Response('', { status: 429 }) },
  ]) {
    const { context, asked } = setting(t, options);
    const route = await runTool('plan_route', drive, context);
    assert.equal(route.source, 'roads');
    assert.equal(route.facts.usual_minutes, 10);
    const places = await runTool('find_places', search, context);
    assert.equal(places.source, 'places');
    assert.ok(asked.filter((host) => host === GOOGLE).length <= 2);
  }
});

test('without a counter Google is not asked at all', async (t) => {
  const { context, asked } = setting(t, { google: () => Response.json(SUSHI) });
  delete context.env.AI_BUDGET;
  const { source } = await runTool('find_places', search, context);
  assert.equal(source, 'places');
  assert.ok(!asked.includes(GOOGLE));
});

test('trains unknown to Google still get a link', async (t) => {
  const { context } = setting(t, { google: () => Response.json({}) });
  const { facts, map } = await runTool(
    'plan_route',
    { ...drive, mode: 'transit' },
    context,
  );
  assert.match(facts.outcome, /not known here/);
  assert.match(map.links[0].url, /travelmode=transit/);
});
