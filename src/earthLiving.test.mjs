import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeTrack,
  simplifyTrack,
  trainFromTrip,
  trimActiveLeg,
} from '../gateway/src/earth/trains.js';
import { roadsFromOverpass } from '../gateway/src/earth/roads.js';
import { measureTrack, positionAlong } from '../earth/src/trains.js';
import { buildRoad, sampleRoad } from '../earth/src/traffic.js';
import { roamSpeed } from '../earth/src/roam.js';
import { sunElevation, weatherKind } from '../earth/src/atmosphere.js';
import { readBuildingFeature } from '../earth/src/plateau.js';
import { safeSplatUrl } from '../earth/src/splats.js';
import { cityFromOverpass, parseBuilding } from '../gateway/src/earth/city.js';
import {
  safeBookingUrl,
  shinkansenPortal,
  yahooTransitLink,
} from '../earth/src/bridge.js';
import { isMobileDevice, pickQuality } from '../earth/src/globe.js';
import {
  BRIGHT_STARS,
  computePlanets,
  eciToFixedMatrix,
  gmstRadians,
} from '../earth/src/cosmos.js';
import { placesMap } from '../gateway/src/earth/tools.js';
import {
  inJapan,
  shouldAutoPlateau,
  shouldBlendStreets,
} from '../earth/src/fusion.js';

test('trainFromTrip keeps rail & GTFS bus legs, rejects walks, and decodes polylines', () => {
  const walk = trainFromTrip({
    mode: 'WALK',
    from: { lat: 35.68, lon: 139.76, name: 'A' },
    to: { lat: 35.7, lon: 139.77, name: 'B' },
    departure: '2027-01-02T03:40:00Z',
    arrival: '2027-01-02T03:50:00Z',
  });
  assert.equal(walk, null);

  const bus = trainFromTrip({
    mode: 'BUS',
    trips: [{ tripId: 'b1', routeShortName: '都01' }],
    from: { lat: 35.68, lon: 139.76, name: 'A' },
    to: { lat: 35.7, lon: 139.77, name: 'B' },
    departure: '2027-01-02T03:40:00Z',
    arrival: '2027-01-02T03:50:00Z',
  });
  assert.equal(bus.kind, 'bus');
  assert.equal(bus.name, '都01');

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

test('simplifyTrack and trimActiveLeg preserve curved railway geometry within 2 m', () => {
  // Build a 10 km arc curved smoothly eastward by ~1.5 km in the middle.
  const arc = [];
  for (let i = 0; i <= 200; i++) {
    const t = i / 200;
    const lat = 35.5 + t * 0.09;
    const lon = 139.6 + Math.sin(t * Math.PI) * 0.015;
    arc.push([lon, lat]);
  }
  const kept = simplifyTrack(arc, 1.8);
  // A 1.5 km bow must keep plenty of curve vertices (never collapse to a straight line).
  assert.ok(kept.length >= 18);

  const now = 2_000_000;
  const trimmed = trimActiveLeg(
    { dep: now - 600_000, arr: now + 1_200_000, path: arc, from: 'A', to: 'B' },
    now,
  );
  assert.ok(trimmed.dep >= now - 100_000);
  assert.ok(trimmed.arr <= now + 460_000);
  assert.ok(trimmed.path.length >= 8);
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

test('PLATEAU building parser, 3DGS URL guard, and online booking helpers work cleanly', () => {
  const props = {
    名称: '東京ミッドタウン',
    用途: '商業施設',
    計測高さ: 248.12,
    地上階数: 54,
    地下階数: 5,
    建築年: 2007,
  };
  const info = readBuildingFeature({
    getPropertyIds: () => Object.keys(props),
    getProperty: (k) => props[k],
  });
  assert.equal(info.name, '東京ミッドタウン');
  assert.equal(info.heightM, 248.1);
  assert.equal(info.floorsAbove, 54);
  assert.equal(info.floorsBelow, 5);

  assert.equal(safeSplatUrl('https://example.com/scene/tileset.json'), 'https://example.com/scene/tileset.json');
  assert.equal(safeSplatUrl('javascript:alert(1)'), null);

  assert.equal(shinkansenPortal('のぞみ23号').name, 'SmartEX');
  assert.equal(shinkansenPortal('はやぶさ14号').name, 'JR Ekinet');
  assert.ok(safeBookingUrl('https://www.booking.com/searchresults.html?ss=Kyoto'));
  assert.equal(safeBookingUrl('https://evil.example/phish'), null);

  const yUrl = yahooTransitLink({
    from: '東京',
    to: '京都',
    date: '2027-01-08',
    departs: '09:03',
  });
  assert.ok(yUrl.includes('y=2027'));
  assert.ok(yUrl.includes('hh=09'));
});

test('cityFromOverpass extracts buildings, roads, rails, water, parks, and trees', () => {
  const b = parseBuilding({
    type: 'way',
    tags: { building: 'office', 'building:levels': '20' },
    geometry: [
      { lat: 35.68, lon: 139.76 },
      { lat: 35.68, lon: 139.7604 },
      { lat: 35.6804, lon: 139.7604 },
      { lat: 35.6804, lon: 139.76 },
    ],
  });
  assert.equal(b.k, 2);
  assert.equal(b.h, 70);

  const city = cityFromOverpass([
    {
      type: 'way',
      tags: { building: 'yes', height: '45 m' },
      geometry: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.68, lon: 139.7603 },
        { lat: 35.6803, lon: 139.7603 },
        { lat: 35.6803, lon: 139.76 },
      ],
    },
    {
      type: 'way',
      tags: { highway: 'primary' },
      geometry: [
        { lat: 35.68, lon: 139.76 },
        { lat: 35.685, lon: 139.76 },
      ],
    },
    {
      type: 'way',
      tags: { railway: 'rail' },
      geometry: [
        { lat: 35.68, lon: 139.761 },
        { lat: 35.685, lon: 139.761 },
      ],
    },
    { type: 'node', lat: 35.681, lon: 139.762, tags: { natural: 'tree' } },
  ]);
  assert.equal(city.buildings.length, 1);
  assert.equal(city.buildings[0].h, 45);
  assert.equal(city.roads.length, 1);
  assert.equal(city.rails.length, 1);
  assert.equal(city.trees.length, 1);
});

test('mobile detection enforces strict VRAM, MSAA, and dynamic SSE caps while desktop stays sharp', () => {
  assert.equal(
    isMobileDevice({
      navigator: {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      },
    }),
    true,
  );
  assert.equal(
    isMobileDevice({
      navigator: {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        maxTouchPoints: 5,
      },
    }),
    true,
  );
  assert.equal(
    isMobileDevice({
      navigator: {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/142.0',
        maxTouchPoints: 0,
      },
      matchMedia: () => ({ matches: false }),
      screen: { width: 1920, height: 1080 },
    }),
    false,
  );

  const phone = pickQuality({ renderer: 'Apple GPU', mobile: true });
  assert.equal(phone.tier, 'mobile');
  assert.equal(phone.msaa, 1);
  assert.equal(phone.dynamicSse, true);
  assert.equal(phone.cullWhileMoving, true);
  assert.ok(phone.cacheBytes <= 256 * 1024 * 1024);

  const rtx = pickQuality({ renderer: 'NVIDIA GeForce RTX 4080', mobile: false });
  assert.equal(rtx.tier, 'strong');
  assert.equal(rtx.msaa, 2);
  assert.equal(rtx.dynamicSse, true);
  assert.ok(rtx.cacheBytes >= 1024 * 1024 * 1024);
});

test('real astronomical cosmos computes J2000 stars, live planets, and Earth GMST rotation', () => {
  assert.ok(BRIGHT_STARS.length >= 80);
  const date = new Date('2027-01-02T13:00:00Z');
  const planets = computePlanets(date);
  assert.equal(planets.length, 5);
  for (const p of planets) {
    assert.ok(Number.isFinite(p.raDeg) && p.raDeg >= 0 && p.raDeg < 360);
    assert.ok(Number.isFinite(p.decDeg) && p.decDeg >= -90 && p.decDeg <= 90);
  }
  const g = gmstRadians(date);
  assert.ok(Number.isFinite(g) && g >= 0 && g < 2 * Math.PI);
  const mat = eciToFixedMatrix(date);
  assert.ok(Math.abs(mat[0] * mat[0] + mat[1] * mat[1] - 1) < 1e-12);
});

test('placesMap zooms right onto a single matched hotel instead of zooming out to city center', () => {
  const map = placesMap(
    { lat: 34.7038, lon: 137.7347, name: 'Hamamatsu' },
    [
      {
        name: 'Hotel Route-Inn 濱松西交流道口',
        lat: 34.7652,
        lon: 137.6881,
        distanceM: 7172,
      },
    ],
    'hotel',
    { inJapan: true },
  );
  assert.equal(map.lat, 34.7652);
  assert.equal(map.lon, 137.6881);
  assert.equal(map.close, true);
  assert.ok(map.radiusKm <= 0.2);
});

test('seamless fusion activates PLATEAU in Japan and street blend worldwide with hysteresis and mobile safety', () => {
  assert.equal(inJapan(35.6812, 139.7671), true);
  assert.equal(inJapan(34.7038, 137.7347), true);
  assert.equal(inJapan(40.7128, -74.006), false);

  // Tokyo low altitude on desktop -> auto-blends PLATEAU LOD2.
  assert.equal(
    shouldAutoPlateau({ lat: 35.6812, lon: 139.7671, heightM: 900 }),
    true,
  );
  // Hysteresis keeps PLATEAU active up to 2,250 m once enabled.
  assert.equal(
    shouldAutoPlateau({
      lat: 35.6812,
      lon: 139.7671,
      heightM: 1950,
      wasOn: true,
    }),
    true,
  );
  // Mobile, manual override, full GTA, or outside Japan never auto-load PLATEAU.
  assert.equal(
    shouldAutoPlateau({
      lat: 35.6812,
      lon: 139.7671,
      heightM: 900,
      mobile: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoPlateau({
      lat: 35.6812,
      lon: 139.7671,
      heightM: 900,
      manual: true,
    }),
    false,
  );
  assert.equal(
    shouldAutoPlateau({ lat: 40.7128, lon: -74.006, heightM: 900 }),
    false,
  );

  // Street polish blends worldwide on desktop, stays off on mobile or full GTA.
  assert.equal(shouldBlendStreets({ heightM: 1200 }), true);
  assert.equal(shouldBlendStreets({ heightM: 1200, mobile: true }), false);
  assert.equal(shouldBlendStreets({ heightM: 1200, gtaFull: true }), false);
});
