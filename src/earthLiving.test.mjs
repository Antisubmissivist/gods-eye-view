import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTrack, trainFromTrip } from '../gateway/src/earth/trains.js';
import { roadsFromOverpass } from '../gateway/src/earth/roads.js';
import { measureTrack, positionAlong } from '../earth/src/trains.js';
import { buildRoad, sampleRoad } from '../earth/src/traffic.js';
import { roamSpeed } from '../earth/src/roam.js';
import { sunElevation, weatherKind } from '../earth/src/atmosphere.js';

test('trainFromTrip keeps rail legs, rejects buses/walks, and decodes polylines', () => {
  const bus = trainFromTrip({
    mode: 'BUS',
    from: { lat: 35.68, lon: 139.76, name: 'A' },
    to: { lat: 35.7, lon: 139.77, name: 'B' },
    departure: '2027-01-02T03:40:00Z',
    arrival: '2027-01-02T03:50:00Z',
  });
  assert.equal(bus, null);

  const rail = trainFromTrip({
    mode: 'HIGHSPEED_RAIL',
    routeColor: '0000cd',
    trips: [{ tripId: 't1', routeShortName: 'のぞみ23号' }],
    from: { lat: 35.6812, lon: 139.7671, name: '東京' },
    to: { lat: 35.6285, lon: 139.7387, name: '品川' },
    departure: '2027-01-02T03:40:00Z',
    arrival: '2027-01-02T03:47:00Z',
    polyline: '',
  });
  assert.equal(rail.kind, 'shinkansen');
  assert.equal(rail.color, '#0000cd');
  assert.equal(rail.name, 'のぞみ23号');
  assert.equal(rail.path.length, 2);
});

test('decodeTrack falls back cleanly when polyline is empty', () => {
  const line = decodeTrack('', { lat: 35.68, lon: 139.76 }, { lat: 35.71, lon: 139.77 });
  assert.deepEqual(line, [
    [139.76, 35.68],
    [139.77, 35.71],
  ]);
});

test('positionAlong glides along track and drops outside grace window', () => {
  const train = {
    dep: 1_000_000,
    arr: 1_120_000, // 120s
    path: [
      [139.7671, 35.6812],
      [139.7671, 35.7012], // ~2.22 km due north
    ],
  };
  const track = measureTrack(train.path);
  assert.ok(track.total > 2100 && track.total < 2300);

  const mid = positionAlong(train, 1_060_000);
  assert.ok(Math.abs(mid.lat - 35.6912) < 0.0005);
  assert.ok(mid.heading < 2 || mid.heading > 358);
  assert.ok(mid.speedKmh > 55 && mid.speedKmh < 80);

  const dwell = positionAlong(train, 990_000);
  assert.equal(dwell.dwelling, true);
  assert.equal(dwell.speedKmh, 0);

  const gone = positionAlong(train, 1_200_000);
  assert.equal(gone, null);
});

test('roadsFromOverpass filters tunnels and short stubs, ranks arterials first', () => {
  const roads = roadsFromOverpass([
    {
      type: 'way',
      tags: { highway: 'motorway', tunnel: 'yes' },
      geometry: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.69, lon: 139.76 },
      ],
    },
    {
      type: 'way',
      tags: { highway: 'secondary' },
      geometry: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.683, lon: 139.76 },
      ],
    },
    {
      type: 'way',
      tags: { highway: 'motorway' },
      geometry: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.686, lon: 139.76 },
      ],
    },
  ]);
  assert.equal(roads.length, 2);
  assert.equal(roads[0].rank, 3);
  assert.equal(roads[0].oneway, true);
});

test('sampleRoad offsets opposing traffic into distinct lanes', () => {
  const road = buildRoad({
    rank: 2,
    oneway: false,
    path: [
      [139.76, 35.68],
      [139.76, 35.69],
    ],
  });
  const a = sampleRoad(road, 400, 1);
  const b = sampleRoad(road, 400, -1);
  assert.ok(a.lon !== b.lon);
});

test('roamSpeed scales smoothly with altitude and triples under boost', () => {
  const low = roamSpeed(5, false);
  const high = roamSpeed(200, false);
  assert.ok(high > low * 5);
  assert.equal(roamSpeed(50, true), roamSpeed(50, false) * 3);
});

test('sunElevation and weatherKind return honest lighting and precipitation', () => {
  // Tokyo noon (03:00 UTC) should have sun well above horizon; midnight (15:00 UTC) below.
  const noon = sunElevation(35.68, 139.76, new Date('2027-01-02T03:00:00Z'));
  const midnight = sunElevation(35.68, 139.76, new Date('2027-01-02T15:00:00Z'));
  assert.ok(noon > 25);
  assert.ok(midnight < -50);

  assert.equal(weatherKind(63).kind, 'rain');
  assert.ok(weatherKind(63).rain > 0.5);
  assert.equal(weatherKind(73).kind, 'snow');
  assert.equal(weatherKind(0).rain, 0);
});
