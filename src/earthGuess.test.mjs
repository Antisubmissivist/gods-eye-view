import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { predict, readPlaces } from '../earth/src/guess.js';
import { freeView } from '../earth/src/layout.js';
import { lifted } from '../earth/src/path.js';
import { LANGUAGES, TEXT } from '../earth/src/strings.js';

const LINES = [
  ['Paris', '巴黎', 'パリ', 'c', 'FR', 48.85, 2.35],
  ['Nice', '尼斯', 'ニース', 'c', 'FR', 43.7, 7.26],
  ['Shibuya', '涩谷区', '渋谷区', 'c', 'JP', 35.66, 139.7],
  ['Shibuya Station', '涩谷站', '渋谷駅', 's', 'JP', 35.66, 139.7],
  ['Hamamatsu', '滨松市', '浜松市', 'c', 'JP', 34.71, 137.73],
  ['Hamamatsu Station', '滨松站', '浜松駅', 's', 'JP', 34.7, 137.73],
  ['São Paulo', '圣保罗', 'サンパウロ', 'c', 'BR', -23.5, -46.6],
];
const known = (lang, more) => ({
  places: readPlaces(LINES, lang),
  words: TEXT[lang].guess,
  layers: Object.entries(TEXT[lang].names),
  ...more,
});
const texts = (list) => list.map(({ text }) => text);

test('a place name brings the place first, then questions about it', () => {
  const list = predict('滨松', known('zh'));
  assert.deepEqual(texts(list).slice(0, 2), ['滨松市', '滨松站']);
  assert.equal(list[0].place.lat, 34.71);
  // The visitor's own word, not "滨松市", goes into the questions.
  assert.ok(texts(list).includes('滨松附近有什么好吃的？'));
  assert.ok(list.length <= 6);
});

test('names are found in any of the three languages and without accents', () => {
  assert.equal(predict('hamam', known('zh'))[0].text, '滨松市');
  assert.equal(predict('浜松', known('zh'))[0].text, '滨松市');
  assert.equal(predict('巴黎', known('ja'))[0].text, 'パリ');
  assert.equal(predict('sao p', known('en'))[0].text, 'São Paulo');
});

test('words after the place choose the question', () => {
  const [first] = predict('涩谷附近吃', known('zh'));
  assert.deepEqual(first, { kind: 'ask', text: '涩谷附近有什么好吃的？' });
  const hotel = predict('渋谷のホテル', known('ja'));
  assert.equal(hotel[0].text, '渋谷の近くのホテルは？');
  const planes = predict('planes over paris', known('en'));
  assert.equal(planes[0].text, 'How many planes are over paris right now?');
});

test('a word that only looks like a place is not taken for one', () => {
  const list = predict('find me a nice hotel', known('en'));
  assert.ok(list.every(({ kind }) => kind !== 'place'));
  assert.equal(list[0].text, 'Find a hotel near me');
  const real = predict('hotel in nice', known('en'));
  assert.equal(real[0].text, 'Find a hotel near nice');
});

test('layers and earlier questions are offered, nothing twice', () => {
  const asked = ['卫星有多少颗？'];
  const list = predict('卫星', known('zh', { asked }));
  assert.deepEqual(list[0], {
    kind: 'layer',
    text: '卫星',
    layer: 'satellites',
  });
  assert.equal(list[1].text, asked[0]);
  const all = texts(
    predict('地震', known('zh', { asked: ['今天最强的地震在哪里？'] })),
  );
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual(predict('   ', known('zh')), []);
});

test('it still suggests questions before the names have arrived', () => {
  for (const [lang, text] of [
    ['en', 'earthq'],
    ['zh', '地震'],
    ['ja', '地震'],
  ]) {
    const list = predict(text, { places: [], words: TEXT[lang].guess });
    assert.ok(list.length >= 1, lang);
  }
});

test('the published list of names is complete and readable', () => {
  const lines = JSON.parse(
    readFileSync(new URL('../earth/public/data/places.json', import.meta.url)),
  );
  assert.ok(lines.length > 5000);
  for (const [en, , , kind, country, lat, lon, reach] of lines) {
    // Without its size a country would open on some street in its middle.
    assert.equal(kind === 'n', reach > 0, en);
    assert.ok(
      en && 'ncsav'.includes(kind) && /^([A-Z]{2})?$/.test(country),
      en,
    );
    assert.ok(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, en);
  }
  const first = (text, lang) =>
    predict(text, {
      places: readPlaces(lines, lang),
      words: TEXT[lang].guess,
    })[0];
  assert.match(first('滨松', 'zh').text, /^滨松/);
  assert.match(first('渋谷', 'ja').text, /^渋谷/);
  assert.equal(first('tokyo', 'en').text, 'Tokyo');
});

test('a covered lower half moves the view up and steps back, not away', () => {
  const deg = Math.PI / 180;
  const view = { lat: 35 * deg, lon: 139 * deg, range: 1000, heading: 0 };
  const focal = 1385;
  for (const pitch of [-34, -48, -90]) {
    const up = 240;
    const now = lifted({ ...view, pitch: pitch * deg }, up, focal);
    // Put the spot back on the screen and see where it lands.
    const north = (view.lat - now.lat) * 6_371_000;
    const height = now.range * Math.sin(-now.pitch);
    const ahead = now.range * Math.cos(now.pitch) + north;
    const below = Math.atan2(height, ahead);
    const shown = Math.tan(-now.pitch - below) * focal;
    assert.ok(Math.abs(shown - up) < 1, `${pitch}: ${shown}`);
    assert.ok(Math.abs(Math.hypot(height, ahead) - 1000) < 1);
  }
  const same = { ...view, pitch: -1 };
  assert.equal(lifted(same, 0, focal), same);
});

test('only an open answer covers the globe', () => {
  assert.deepEqual(freeView(900, { bare: false, open: false }), {
    up: 0,
    half: 450,
    edge: 0,
  });
  const closed = freeView(900, { bare: true, open: false });
  assert.equal(closed.up, 0);
  assert.ok(closed.edge > 90);
  const open = freeView(900, { bare: true, open: true });
  assert.ok(open.up > 150 && open.half > 100 && open.half < 250);
});

test('the page starts in the minimal version in every language', () => {
  const html = readFileSync(
    new URL('../earth/index.html', import.meta.url),
    'utf8',
  );
  assert.match(html, /dataset\.layout = 'bare'/);
  for (const lang of LANGUAGES) {
    assert.equal(TEXT[lang].guess.about('X').length, 6);
    for (const [question, words] of [
      ...TEXT[lang].guess.about('X'),
      ...TEXT[lang].guess.general,
    ])
      assert.ok(question && words, lang);
  }
});
