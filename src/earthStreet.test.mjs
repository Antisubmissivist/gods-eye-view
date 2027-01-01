import assert from 'node:assert/strict';
import test from 'node:test';
import { LANDED, nearGround } from '../earth/src/path.js';
import {
  angleFor,
  bearing,
  choosePicture,
  metresBetween,
  nextLink,
  zoomFor,
} from '../earth/src/street.js';
import { streetKey, WALKS_PER_DAY } from '../gateway/src/earth/street.js';
import { runTool } from '../gateway/src/earth/tools.js';
import { AiBudget } from '../gateway/src/ai-budget.js';

const FREE_A_MONTH = 5000;
const HERE = { lat: 35.6595, lon: 139.7005 };
/** `metres` to the north of HERE. */
const picture = (id, metres, date, links = [0]) => ({
  id,
  lat: HERE.lat + metres / 111_200,
  lon: HERE.lon,
  date,
  links,
});
const NOW = Date.parse('2027-01-02');

test('a month of full days of street visits stays free', () => {
  // Google stops at 130 a day, but may count up to a few minutes late.
  assert.ok(WALKS_PER_DAY < 130);
  assert.ok(130 * 31 < FREE_A_MONTH * 0.85);
});

test('the viewer is opened only while the day has visits left', async () => {
  const data = new Map();
  const counter = new AiBudget({
    storage: {
      get: async (key) => data.get(key),
      put: async (key, value) => void data.set(key, value),
    },
  });
  const env = {
    GOOGLE_STREET_KEY: 'street-key',
    AI_BUDGET: { idFromName: (name) => name, get: () => counter },
  };
  for (let i = 0; i < WALKS_PER_DAY; i++)
    assert.equal(await streetKey(env), 'street-key');
  assert.equal(await streetKey(env), null);
  assert.equal(await streetKey({ ...env, GOOGLE_STREET_KEY: '' }), null);
  assert.equal(await streetKey({ GOOGLE_STREET_KEY: 'k' }), null);
});

test('a new picture across the road beats an old one underfoot', () => {
  const found = [
    picture('underpass 2018', 1, '2018-05'),
    picture('crossing 2024', 30, '2024-12'),
    picture('far 2026', 180, '2026-11'),
  ];
  assert.equal(choosePicture(found, HERE, NOW).id, 'crossing 2024');
});

test('a picture nobody can walk on from is never chosen', () => {
  const snapshot = picture('snapshot', 0, '2026-12', []);
  assert.equal(choosePicture([snapshot], HERE, NOW), null);
  const old = picture('street', 50, null);
  assert.equal(choosePicture([snapshot, old], HERE, NOW).id, 'street');
});

test('held keys follow the road around a bend but do not turn back', () => {
  const bend = [
    { pano: 'back', heading: 180 },
    { pano: 'on', heading: 85 },
  ];
  assert.equal(nextLink(bend, 0, 'back').pano, 'on');
  const end = [{ pano: 'back', heading: 100 }];
  assert.equal(nextLink(end, 0, 'back'), null);
  // Someone who has turned around may go back the way they came.
  assert.equal(nextLink(bend, 180, 'back').pano, 'back');
  assert.equal(nextLink(null, 0), null);
});

test('the globe and the viewer agree on how wide the view is', () => {
  const wide = (90 * Math.PI) / 180;
  assert.ok(Math.abs(zoomFor(wide) - 1) < 1e-9);
  for (const zoom of [0.5, 1, 1.79, 3])
    assert.ok(Math.abs(zoomFor(angleFor(zoom)) - zoom) < 1e-9);
});

test('directions and distances on the ground', () => {
  const north = picture('n', 100, null);
  assert.ok(Math.abs(metresBetween(HERE, north) - 100) < 0.5);
  assert.ok(Math.abs(bearing(HERE, north)) < 0.01);
  const east = { lat: HERE.lat, lon: HERE.lon + 0.001 };
  assert.ok(Math.abs(bearing(HERE, east) - 90) < 0.01);
});

test('the street takes over gradually, and only close to the ground', () => {
  assert.equal(nearGround(LANDED), 1);
  assert.equal(nearGround(45), 0);
  assert.equal(nearGround(5000), 0);
  let before = 1;
  for (let range = LANDED; range < 60; range *= 1.02) {
    const now = nearGround(range);
    assert.ok(now <= before && before - now < 0.05);
    before = now;
  }
});

test('the AI lands the visitor only where pictures exist', async (t) => {
  const answers = { status: 'OK' };
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    asked.push(new URL(url));
    return Response.json(answers);
  });
  const context = {
    lang: 'en',
    world: 'google',
    view: HERE,
    env: { GOOGLE_MAPSTOOLS_KEY: 'k' },
    ctx: { waitUntil() {} },
  };
  const walk = (more) =>
    runTool('walk_street', { place: 'here' }, { ...context, ...more });
  const { facts, map } = await walk();
  assert.equal(facts.kind, 'street');
  assert.equal(map.street, true);
  assert.deepEqual([map.lat, map.lon], [HERE.lat, HERE.lon]);
  // Only the free question may be asked; pictures themselves cost money.
  for (const url of asked)
    assert.equal(url.pathname, '/maps/api/streetview/metadata');

  answers.status = 'ZERO_RESULTS';
  assert.match((await walk()).facts.error, /no street pictures/i);
  answers.status = 'REQUEST_DENIED';
  assert.match((await walk()).facts.error, /not answering/);
  const before = asked.length;
  assert.match((await walk({ world: 'plain' })).facts.error, /this globe/);
  assert.equal(asked.length, before);
});
