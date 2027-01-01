import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addToCells,
  readCells,
  strongestCells,
} from '../gateway/src/earth/events.js';
import { answerQuestion } from '../gateway/src/earth/index.js';
import {
  aircraftFromRecord,
  aircraftNear,
  routeFits,
} from '../gateway/src/earth/flights.js';
import { fireBox, runTool } from '../gateway/src/earth/tools.js';
import {
  shipFromMessage,
  tsunamiFromBulletin,
} from '../gateway/src/earth/feeds.js';
import {
  bookingLinks,
  placeFromElement,
  placeQuery,
} from '../gateway/src/earth/life.js';
import { namesIt } from '../gateway/src/earth/places.js';
import {
  keepsSides,
  splitPlace,
  translatePlaces,
} from '../gateway/src/earth/names.js';
import {
  claimsNoData,
  plainAnswer,
  unsupportedNumbers,
} from '../gateway/src/earth/wording.js';

const flights = {
  kind: 'flights',
  area: { name: '东京', radius_km: 100 },
  airborne: 37,
  on_ground: 4,
  aircraft: [
    {
      callsign: 'ANA106',
      altitude_m: 11887,
      speed_kmh: 905,
      from: 'Los Angeles (LAX)',
      to: 'Tokyo (HND)',
    },
  ],
};

test('numbers taken from the data pass, including rounded ones and callsigns', () => {
  for (const sentence of [
    '东京周围 100 公里内有 37 架飞机，最高的是 ANA106，高度 11,887 米。',
    'ANA106 is at about 1.19万 m.',
    '37 aircraft; the highest flies at 11900 m.',
  ])
    assert.deepEqual(unsupportedNumbers(sentence, [flights]), [], sentence);
});

test('a number the data does not contain is caught', () => {
  assert.deepEqual(unsupportedNumbers('东京上空有 52 架飞机。', [flights]), [
    '52',
  ]);
  assert.deepEqual(unsupportedNumbers('It flies at 39000 ft.', [flights]), [
    '39000',
  ]);
});

test('numbers from the question may be repeated', () => {
  assert.deepEqual(unsupportedNumbers('过去 48 小时', [], '过去48小时'), []);
});

const craft = (hex, flight, lat, lon, alt_baro) => ({
  hex,
  flight,
  lat,
  lon,
  alt_baro,
  gs: 400,
});

function context(t) {
  const before = globalThis.caches;
  globalThis.caches = {
    default: { match: async () => undefined, put: async () => {} },
  };
  t.after(() => {
    globalThis.caches = before;
  });
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      now: 1_798_790_864_000,
      ac: [
        craft('a', 'LOW1 ', 35, 139, 3000),
        craft('b', 'HIGH2', 35.1, 139, 30000),
        craft('c', 'FAR3', 40, 145, 39000),
        craft('d', 'GND4', 35, 139, 'ground'),
      ],
    }),
  );
  return {
    lang: 'zh',
    view: { lat: 35, lon: 139 },
    env: {},
    ctx: { waitUntil() {} },
    internal: async () => Response.json({ found: false }),
  };
}

const look = {
  text: '',
  calls: [
    {
      id: '1',
      name: 'find_flights',
      args: { place: 'here', order: 'highest' },
    },
  ],
  message: { role: 'assistant', tool_calls: [] },
};

async function ask(t, secondTurn) {
  const events = [];
  const turns = [look, secondTurn];
  let seen;
  await answerQuestion(
    '几架飞机？',
    context(t),
    (e) => events.push(e),
    (m) => {
      seen = m;
      return turns.shift() ?? null;
    },
  );
  return { events, seen };
}

test('the model reads the lookup before it answers', async (t) => {
  const { events, seen } = await ask(t, {
    text: '有 2 架，最高 9144 米。',
    calls: [],
  });
  const facts = JSON.parse(seen.at(-1).content);
  assert.equal(facts.airborne, 2);
  assert.equal(facts.on_ground, 1);
  assert.equal(facts.aircraft[0].callsign, 'HIGH2');
  assert.deepEqual(
    events.map((e) => e.type),
    ['looking', 'found', 'answer'],
  );
  assert.equal(events.at(-1).writtenBy, 'model');
});

test('an invented number is replaced by a sentence made from the data', async (t) => {
  const { events } = await ask(t, { text: '有 88 架飞机。', calls: [] });
  assert.equal(events.at(-1).writtenBy, 'data');
  assert.match(events.at(-1).text, /2 架/);
  assert.doesNotMatch(events.at(-1).text, /88/);
});

test('when the model is gone after a lookup, the data still answers', async (t) => {
  const { events } = await ask(t, null);
  assert.match(events.at(-1).text, /HIGH2/);
});

test('figures without a lookup are not shown', async (t) => {
  const events = [];
  await answerQuestion(
    '人口？',
    context(t),
    (e) => events.push(e),
    () => ({
      text: '东京有 1400 万人。',
      calls: [],
    }),
  );
  assert.doesNotMatch(events[0].text, /1400/);
});

test('fires older than a day are left out and cells add up', () => {
  const now = Date.parse('2027-01-01T08:00:00Z');
  const cells = new Map();
  addToCells(
    cells,
    [
      'latitude,longitude,acq_date,acq_time,frp',
      '10.10,20.10,2027-01-01,45,5',
      '10.20,20.20,2026-12-31,2300,7',
      '10.20,20.20,2026-12-31,700,99',
      '-30.1,-60.1,2027-01-01,100,50',
      '',
    ].join('\n'),
    now,
  );
  const list = readCells(cells);
  assert.deepEqual(list, [
    [20.15, 10.15, 2, 12],
    [-60.1, -30.1, 1, 50],
  ]);
  assert.equal(strongestCells(list, 1)[0].lat, -30.1);
});

test('an error page is not mistaken for zero fires', () => {
  assert.throws(() => addToCells(new Map(), 'Invalid MAP_KEY.', 0));
});

test('aircraft without a position are dropped and units are converted', () => {
  assert.equal(aircraftFromRecord({ hex: 'x', flight: 'A' }), null);
  const plane = aircraftFromRecord(craft('x', ' A ', 1, 2, 10000));
  assert.equal(plane.altitudeM, 3048);
  assert.equal(plane.speedKmh, 741);
  assert.equal(plane.callsign, 'A');
  assert.equal(
    aircraftFromRecord(craft('x', 'A', 1, 2, 'ground')).onGround,
    true,
  );
});

test('an outdated route that the aircraft is nowhere near is dropped', () => {
  const sin = { lat: 1.36, lon: 103.99 };
  const tpe = { lat: 25.08, lon: 121.23 };
  const nearTokyo = { lat: 34, lon: 136 };
  const southChinaSea = { lat: 14, lon: 113 };
  const route = { origin: sin, destination: tpe };
  assert.equal(routeFits(nearTokyo, route), false);
  assert.equal(routeFits(southChinaSea, route), true);
  assert.equal(routeFits(nearTokyo, { origin: {}, destination: tpe }), false);
});

test('every language can answer from data alone', () => {
  for (const lang of ['en', 'zh', 'ja'])
    assert.match(plainAnswer([{ facts: flights }], lang), /37.*ANA106/s);
});

test('the fire search box stays on the map', () => {
  const box = fireBox({ lat: -35, lon: 178, radiusKm: 900 }).split(',');
  assert.equal(box.length, 4);
  assert.equal(Number(box[2]), 180);
});

test('"none found" is not reported as missing data', async (t) => {
  const { events } = await ask(t, { text: '飞机数据现在取不到。', calls: [] });
  assert.equal(events.at(-1).writtenBy, 'data');
  assert.match(events.at(-1).text, /2 架/);
  assert.equal(claimsNoData('東京の上空を 2 機が飛んでいます。'), false);
});

test('a failed lookup is always admitted', async (t) => {
  const shared = context(t);
  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('', { status: 500 }),
  );
  const turns = [look, { text: '附近没有飞机。', calls: [] }];
  const events = [];
  await answerQuestion(
    '几架？',
    shared,
    (e) => events.push(e),
    () => turns.shift(),
  );
  assert.match(events.at(-1).text, /没有成功/);
});

test('distance and direction survive translation', async () => {
  const quake = '248 km ESE of Biak, Indonesia';
  assert.equal(
    splitPlace(quake, 'zh').write('比亚克'),
    '比亚克东南偏东 248 公里',
  );
  assert.equal(
    splitPlace(quake, 'ja').write('ビアク'),
    'ビアクの東南東 248 km',
  );
  const places = [quake, 'Macquarie Island region'];
  const keep = (names, compute) => compute(names);
  const good = async () => ({ response: '["比亚克", "麦夸里岛"]' });
  assert.deepEqual(await translatePlaces(places, 'zh', good, keep), [
    '比亚克东南偏东 248 公里',
    '麦夸里岛',
  ]);
  const short = async () => ({ response: '["比亚克"]' });
  assert.deepEqual(await translatePlaces(places, 'zh', short, keep), places);
  assert.equal(await translatePlaces(places, 'en', good, keep), places);
});

test('the key is sent, and a refusal is an error rather than an empty sky', async (t) => {
  const { ctx } = context(t);
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, { headers }) => {
    sent.push(headers['x-api-key']);
    return new Response('', { status: 429 });
  });
  const tokyo = { lat: 35.68, lon: 139.76 };
  const env = { ADSB_LOL_API_KEY: ' k1 ' };
  await assert.rejects(aircraftNear(tokyo, env, ctx), /429/);
  await assert.rejects(aircraftNear(tokyo, {}, ctx), /429/);
  assert.deepEqual(sent, ['k1', undefined]);
});

test('a translation that loses a direction is not shown', async () => {
  const beside = splitPlace('southeast of the Loyalty Islands', 'zh');
  assert.equal(beside.name, 'Loyalty Islands');
  assert.equal(beside.write('洛亚尔蒂群岛'), '洛亚尔蒂群岛东南方向');
  const coast = 'near the east coast of Honshu, Japan';
  assert.equal(keepsSides(coast, '日本本州东海岸附近'), true);
  assert.equal(keepsSides(coast, '日本本州海岸附近'), false);
  const lossy = async () => ({ response: '["日本本州海岸附近"]' });
  const keep = (names, compute) => compute(names);
  assert.deepEqual(await translatePlaces([coast], 'zh', lossy, keep), [coast]);
});

test('a tsunami is only shown for a real, recent alert', () => {
  const bulletin = (category, updated) =>
    `<feed><entry><title>OFF X</title><updated>${updated}</updated><geo:lat>10.5</geo:lat><geo:long>-140</geo:long><summary><strong>Category:</strong> ${category}<br/></summary></entry></feed>`;
  const now = Date.parse('2027-01-01T12:00:00Z');
  const recent = '2027-01-01T10:00:00Z';
  assert.equal(tsunamiFromBulletin(bulletin('Information', recent), now), null);
  assert.equal(
    tsunamiFromBulletin(bulletin('Warning', '2026-12-25T10:00:00Z'), now),
    null,
  );
  const alert = tsunamiFromBulletin(bulletin('Warning', recent), now);
  assert.deepEqual(
    [alert.level, alert.lat, alert.lon],
    ['warning', 10.5, -140],
  );
  assert.throws(() => tsunamiFromBulletin('<html>busy</html>', now));
});

test('ships without a position or speed are handled', () => {
  const message = (PositionReport) => ({
    MetaData: { MMSI: 1, ShipName: 'EVER ' },
    Message: { PositionReport },
  });
  const ship = shipFromMessage(
    message({ Latitude: 1, Longitude: 2, Sog: 102.3, Cog: 360 }),
  );
  assert.deepEqual([ship.name, ship.knots, ship.heading], ['EVER', null, null]);
  assert.equal(
    shipFromMessage(message({ Latitude: 91, Longitude: 181 })),
    null,
  );
});

test('booking links carry valid dates and never an unsafe address', () => {
  const place = placeFromElement(
    {
      type: 'node',
      id: 1,
      lat: 35,
      lon: 139,
      tags: { name: '宿', 'name:en': 'Inn', website: 'javascript:alert(1)' },
    },
    'en',
  );
  assert.equal(place.website, null);
  const url = (stay) =>
    bookingLinks(place, 'hotel', stay).find((l) => l.kind === 'rooms').url;
  assert.match(
    url({ checkIn: '2027-02-01', checkOut: '2027-02-03' }),
    /checkin=2027-02-01&checkout=2027-02-03/,
  );
  assert.doesNotMatch(
    url({ checkIn: '2027-02-03', checkOut: '2027-02-01' }),
    /checkin/,
  );
});

test('a wish becomes a safe part of the place query', () => {
  const spot = { lat: 35.6586, lon: 139.7454 };
  const query = placeQuery('restaurant', 'Sushi"];out; restaurant', spot, 800);
  assert.match(query, /"cuisine"~"sushi\|out",i/);
  assert.doesNotMatch(query, /"\];out/);
  assert.equal(placeQuery('cafe', 'any', spot, 800).match(/nwr/g).length, 1);
});

test('"me" without a shared position says so instead of guessing', async (t) => {
  const result = await runTool(
    'find_places',
    { category: 'cafe', place: 'me' },
    context(t),
  );
  assert.match(result.facts.error, /own position/);
});

test('a place that only shares a character with the name is not taken for it', () => {
  const at = (display_name) => ({ display_name });
  assert.equal(
    namesIt('新宿站', at('展, 草悟道自行車道, 台中市, 台湾')),
    false,
  );
  assert.equal(namesIt('浅草站', at('草衙, 中山四路, 高雄市, 台湾')), false);
  assert.equal(
    namesIt('羽田机场', at('东京国际机场, 羽田空港, 大田区, 日本')),
    true,
  );
  assert.equal(namesIt('Shinjuku Station', at('新宿駅, 日本')), true);
});

test('a partial place search never claims to be complete', async (t) => {
  const shared = context(t);
  t.mock.method(globalThis, 'fetch', async (url) =>
    String(url).includes('nominatim')
      ? Response.json([
          {
            osm_type: 'node',
            osm_id: 1,
            lat: '35.001',
            lon: '139',
            extratags: { cuisine: 'sushi' },
            namedetails: { name: '奴寿司' },
          },
        ])
      : new Response('', { status: 504 }),
  );
  const { facts } = await runTool(
    'find_places',
    { category: 'restaurant', wish: 'sushi', place: 'here' },
    shared,
  );
  assert.equal(facts.count, 'at least 1');
  assert.match(facts.incomplete, /part of the map/);
});
