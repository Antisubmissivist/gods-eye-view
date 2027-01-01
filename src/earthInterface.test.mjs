import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { routeText } from '../earth/src/column.js';
import { LANGUAGES, TEXT } from '../earth/src/strings.js';

const shape = (value) =>
  Array.isArray(value)
    ? `list of ${value.length}`
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value).map(([key, item]) => [key, shape(item)]),
        )
      : typeof value;

test('every language has every text', () => {
  for (const lang of LANGUAGES)
    assert.deepEqual(shape(TEXT[lang]), shape(TEXT.en), lang);
});

test('every text the page asks for exists', () => {
  const html = readFileSync(
    new URL('../earth/index.html', import.meta.url),
    'utf8',
  );
  const keys = [...html.matchAll(/data-(?:text|label)="(\w+)"/g)];
  assert.ok(keys.length > 10);
  for (const [, key] of keys) assert.equal(typeof TEXT.en[key], 'string', key);
});

test('a clicked aircraft shows only a route it could be flying', () => {
  const route = {
    found: true,
    origin: { name: 'Singapore', code: 'SIN', lat: 1.36, lon: 103.99 },
    destination: { name: 'Taipei', code: 'TPE', lat: 25.08, lon: 121.23 },
  };
  assert.match(routeText({ lat: 14, lon: 113 }, route), /SIN.*TPE/);
  assert.equal(routeText({ lat: 34, lon: 136 }, route), null);
  assert.equal(routeText({ lat: 34, lon: 136 }, { found: false }), null);
});
