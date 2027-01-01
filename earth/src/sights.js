/**
 * The optional layers. Nothing here is downloaded until it is switched on, and
 * layers about a city ask only for the part of the world on screen.
 */
import * as Cesium from 'cesium';
import { GBFS_CITY_REGISTRY } from '../../src/layers/bikeshare/registry.js';
import { asReports } from './reports.js';
import { TRANSIT_ENABLED_FEEDS } from '../../src/data/transitFeeds.js';

const { Cartesian3, Color } = Cesium;
const json = async (path, init) => {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(40_000),
    ...init,
  });
  if (!response.ok) throw new Error(`${path.slice(0, 60)} ${response.status}`);
  return response.json();
};
const file = (name) => `${import.meta.env.BASE_URL}data/${name}.json`;
const kmBetween = (a, b) =>
  Math.hypot(
    (a.lat - b.lat) * 111.2,
    (a.lon - b.lon) * 111.2 * Math.cos((a.lat * Math.PI) / 180),
  );
const nearest = (feeds, at, withinKm) =>
  feeds
    .map((feed) => ({ feed, km: kmBetween(at, feed) }))
    .filter(({ km }) => km < withinKm)
    .sort((a, b) => a.km - b.km)[0]?.feed;

async function overpassNodes(box, filter) {
  const body = await json('/api/overpass', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `data=${encodeURIComponent(
      `[out:json][timeout:20];node${filter}(${box.south.toFixed(3)},${box.west.toFixed(3)},${box.north.toFixed(3)},${box.east.toFixed(3)});out 400;`,
    )}`,
  });
  return body.elements;
}

/**
 * `below`: only asked for when the camera is lower than this many metres.
 * `every`: seconds between updates. `load` returns points with a title and
 * lines of text; `actors` marks layers drawn as 3D objects instead.
 */
export const SIGHTS = {
  military: {
    group: 'sky',
    color: '#ff8fa3',
    every: 60,
    actors: 'flight',
    load: async () => {
      const feed = await json('/api/earth/military');
      return { at: feed.at, list: feed.aircraft };
    },
  },
  satellites: { group: 'sky', color: '#a9d3ff', orbit: true },
  launches: {
    group: 'sky',
    color: '#ffffff',
    every: 1800,
    pads: true,
    load: async (_, lang) => {
      const feed = await json(`/api/earth/launches?lang=${lang}`);
      return { at: feed.at, list: feed.launches };
    },
  },
  ships: {
    group: 'sea',
    color: '#8fd0ff',
    every: 60,
    below: 900_000,
    actors: 'ship',
    load: async ({ box }) => {
      const query = new URLSearchParams(
        Object.entries(box).map(([k, v]) => [k, v.toFixed(2)]),
      );
      const feed = await json(`/api/earth/ships?${query}`);
      return {
        at: feed.at,
        list: feed.ships.map((ship) => ({
          ...ship,
          speedKmh: ship.knots === null ? null : ship.knots * 1.852,
        })),
      };
    },
  },
  cables: { group: 'sea', color: '#5fa8ff', lines: () => json(file('cables')) },
  transit: {
    group: 'city',
    color: '#8fe0a0',
    every: 20,
    below: 400_000,
    load: async ({ at }) => {
      const feed = nearest(
        TRANSIT_ENABLED_FEEDS.map((f) => ({ ...f, ...f.center })),
        at,
        400,
      );
      if (!feed) return { list: [], none: true };
      const body = await json(
        `/api/transit/vehicles/${encodeURIComponent(feed.id)}`,
      );
      return {
        at: body.fetchedAt,
        list: body.vehicles
          .map((v) => ({
            ...v,
            title: v.label || v.routeId || v.id,
            lines: [
              feed.name,
              v.speedMps ? `${Math.round(v.speedMps * 3.6)} km/h` : '',
            ],
            km: kmBetween(at, v),
          }))
          .sort((a, b) => a.km - b.km)
          .slice(0, 1200),
      };
    },
  },
  bikes: {
    group: 'city',
    color: '#63d2bf',
    every: 120,
    below: 120_000,
    load: async ({ at }) => {
      const city = nearest(
        GBFS_CITY_REGISTRY.map((c) => ({
          ...c,
          lat: c.centerLat,
          lon: c.centerLon,
        })),
        at,
        150,
      );
      if (!city) return { list: [], none: true };
      const through = (address) => `/api/gbfs/${encodeURIComponent(address)}`;
      const [where, now] = await Promise.all([
        json(through(city.stationInformationUrl)),
        json(through(city.stationStatusUrl)),
      ]);
      const status = new Map(now.data.stations.map((s) => [s.station_id, s]));
      return {
        at: Date.now(),
        list: where.data.stations.map((s) => {
          const live = status.get(s.station_id);
          return {
            id: s.station_id,
            lat: s.lat,
            lon: s.lon,
            title: s.name,
            bikes: live?.num_bikes_available,
            docks: live?.num_docks_available,
            lines: [city.provider],
          };
        }),
      };
    },
  },
  cameras: {
    group: 'city',
    color: '#d9b8ff',
    load: async () => {
      const { sources } = await json('/api/cctv/sources');
      return {
        at: Date.now(),
        list: sources.map((s) => ({
          id: s.id,
          lat: s.lat,
          lon: s.lon,
          title: s.name,
          lines: [s.city, s.provider],
          picture: `/api/cctv/frame/${encodeURIComponent(s.id)}`,
        })),
      };
    },
  },
  readers: {
    group: 'city',
    color: '#c08bff',
    below: 30_000,
    load: async ({ box }) => ({
      at: Date.now(),
      list: (await overpassNodes(box, '["surveillance:type"="ALPR"]')).map(
        ({ id, lat, lon, tags }) => ({
          id: String(id),
          lat,
          lon,
          title: tags?.manufacturer || tags?.operator || 'ALPR',
          lines: [tags?.operator].filter(Boolean),
        }),
      ),
    }),
  },
  radio: {
    group: 'city',
    color: '#ffc98a',
    load: async () => {
      const { stations } = await json('/api/radio/stations');
      return {
        at: Date.now(),
        list: stations
          .filter((s) => s.streamUrl?.startsWith('https://'))
          .map((s) => ({
            id: s.id,
            lat: s.lat,
            lon: s.lon,
            title: s.name,
            lines: [[s.state, s.country].filter(Boolean).join(', ')],
            sound: s.streamUrl,
            link: s.homepage,
          })),
      };
    },
  },
  datacenters: {
    group: 'works',
    color: '#8ce4ff',
    load: async () => ({ list: fromRows(await json(file('datacenters'))) }),
  },
  dams: {
    group: 'works',
    color: '#7fa4ff',
    load: async () => ({ list: fromRows(await json(file('dams'))) }),
  },
  bases: {
    group: 'works',
    color: '#ffa27a',
    below: 500_000,
    load: async ({ box }) => {
      const query = new URLSearchParams(
        Object.entries(box).map(([k, v]) => [k, v.toFixed(5)]),
      );
      const { elements } = await json(`/api/military-installations?${query}`);
      return {
        at: Date.now(),
        list: elements
          .map((e) => ({
            id: `${e.type}/${e.id}`,
            lat: e.lat ?? e.center?.lat,
            lon: e.lon ?? e.center?.lon,
            title: e.tags?.name || e.tags?.['name:en'] || '',
            lines: [String(e.tags?.military || '').replace(/_/g, ' ')],
          }))
          .filter((e) => Number.isFinite(e.lat) && e.title),
      };
    },
  },
};

const fromRows = (rows) =>
  rows.map(([lon, lat, title, operator], index) => ({
    id: String(index),
    lat,
    lon,
    title,
    lines: [operator].filter(Boolean),
  }));

const DOT = (() => {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const pen = canvas.getContext('2d');
  pen.beginPath();
  pen.arc(24, 24, 15, 0, Math.PI * 2);
  pen.fillStyle = '#fff';
  pen.fill();
  pen.lineWidth = 6;
  pen.strokeStyle = 'rgba(5,7,10,0.8)';
  pen.stroke();
  return canvas;
})();

export function createSights({ globe, actors, lang, onStatus }) {
  const { scene, rig, draw } = globe;
  const camera = scene.camera;
  const on = new Map();

  /** What is on screen: its middle and a box around it. */
  function view() {
    const at = globe.center();
    const range = rig.looking().range;
    const half = Math.min(4.9, Math.max(0.02, (range / 111_200) * 0.6));
    const side = Math.min(
      4.9,
      half / Math.max(0.2, Math.cos((at.lat * Math.PI) / 180)),
    );
    return {
      at,
      box: {
        south: Math.max(-89, at.lat - half),
        west: Math.max(-180, at.lon - side),
        north: Math.min(89, at.lat + half),
        east: Math.min(180, at.lon + side),
      },
      range,
    };
  }

  function drawPoints(state, list, distanceDisplayCondition) {
    state.marks ??= scene.primitives.add(new Cesium.BillboardCollection());
    state.marks.removeAll();
    const color = Color.fromCssColorString(SIGHTS[state.name].color);
    const base = rig.ground();
    for (const item of list)
      state.marks.add({
        position: Cartesian3.fromDegrees(item.lon, item.lat, base + 12),
        image: DOT,
        imageId: 'dot',
        color,
        scale: 0.34,
        scaleByDistance: new Cesium.NearFarScalar(2e3, 1.5, 8e6, 0.55),
        disableDepthTestDistance: 60_000,
        distanceDisplayCondition,
        id: { kind: 'sight', layer: state.name, item },
      });
  }

  function drawLines(state, rows) {
    state.marks = scene.primitives.add(new Cesium.PolylineCollection());
    const material = Cesium.Material.fromType('Color', {
      color: Color.fromCssColorString(SIGHTS[state.name].color).withAlpha(0.55),
    });
    rows.forEach(([name, lines], index) => {
      for (const line of lines)
        state.marks.add({
          positions: line.map(([lon, lat]) =>
            Cartesian3.fromDegrees(lon, lat, 3000),
          ),
          width: 1.6,
          material,
          id: {
            kind: 'sight',
            layer: state.name,
            item: {
              id: String(index),
              lat: line[Math.floor(line.length / 2)][1],
              lon: line[Math.floor(line.length / 2)][0],
              title: name,
              lines: ['TeleGeography'],
            },
          },
        });
    });
  }

  const say = (state, status, count) => {
    state.status = status;
    state.count = count;
    onStatus(state.name, status, count);
  };

  async function refresh(state) {
    const sight = SIGHTS[state.name];
    const now = view();
    if (sight.below && camera.positionCartographic.height > sight.below) {
      say(state, 'closer');
      return;
    }
    if (state.busy) return;
    state.busy = true;
    if (!state.count) say(state, 'loading');
    try {
      const { list, at, none } = await sight.load(now, lang);
      if (!on.has(state.name)) return;
      state.from = now;
      state.at = Date.now();
      if (sight.actors)
        actors.setFleet(state.name, asReports(list), at, {
          color: sight.color,
          kind: sight.actors,
        });
      else if (sight.pads) {
        actors.rocket.setPads(list);
        drawPoints(
          state,
          list.map((launch) => ({ ...launch, title: launch.name, launch })),
          // Close by stands the rocket itself.
          new Cesium.DistanceDisplayCondition(15_000, 1e9),
        );
      } else drawPoints(state, list);
      draw();
      cull();
      say(state, none ? 'none' : list.length ? 'on' : 'empty', list.length);
    } catch (error) {
      console.warn('[sights]', state.name, error?.message || error);
      say(state, 'failed');
    } finally {
      state.busy = false;
    }
  }

  async function startOrbits(state) {
    say(state, 'loading');
    try {
      const { createOrbits } = await import('./orbits.js');
      const orbits = await createOrbits({
        scene,
        draw,
        color: SIGHTS.satellites.color,
      });
      if (!on.has(state.name)) return orbits.destroy();
      state.orbits = orbits;
      say(state, 'on', orbits.count);
    } catch (error) {
      console.warn('[sights] satellites:', error?.message || error);
      say(state, 'failed');
    }
  }

  /** After the camera settles, refill layers that show only what is near. */
  function settle() {
    const now = view();
    for (const state of on.values()) {
      if (!SIGHTS[state.name].below) continue;
      const moved =
        !state.from ||
        kmBetween(state.from.at, now.at) * 1000 > state.from.range * 0.35 ||
        now.range > state.from.range * 1.6;
      if (moved) void refresh(state);
    }
  }
  /** See hideFar in markers.js: low down, show only this side of the horizon. */
  function cull() {
    const height = camera.positionCartographic.height;
    const reach = Math.sqrt(2 * 6_371_000 * Math.max(height, 30)) + 60_000;
    for (const { marks, name } of on.values()) {
      if (!marks || SIGHTS[name].lines) continue;
      for (let i = 0; i < marks.length; i++) {
        const mark = marks.get(i);
        mark.show =
          height > 600_000 ||
          Cartesian3.distance(mark.position, camera.positionWC) < reach;
      }
      draw();
    }
  }
  camera.moveEnd.addEventListener(cull);
  camera.moveEnd.addEventListener(settle);
  const timer = setInterval(() => {
    if (document.hidden) return;
    for (const state of on.values()) {
      const { every } = SIGHTS[state.name];
      if (every && Date.now() - (state.at ?? 0) > every * 1000)
        void refresh(state);
    }
  }, 5000);

  return {
    isOn: (name) => on.has(name),
    status: (name) => on.get(name),
    async set(name, wanted) {
      if (wanted === on.has(name) || !SIGHTS[name]) return;
      if (wanted) {
        const state = { name };
        on.set(name, state);
        if (SIGHTS[name].orbit) return startOrbits(state);
        if (SIGHTS[name].lines) {
          say(state, 'loading');
          try {
            const rows = await SIGHTS[name].lines();
            if (!on.has(name)) return;
            drawLines(state, rows);
            say(state, 'on', rows.length);
          } catch (error) {
            console.warn('[sights]', name, error?.message || error);
            say(state, 'failed');
          }
          return draw();
        }
        return refresh(state);
      }
      const state = on.get(name);
      on.delete(name);
      state.orbits?.destroy();
      if (state.marks) scene.primitives.remove(state.marks);
      if (SIGHTS[name].actors) actors.clear(name);
      if (SIGHTS[name].pads) actors.rocket.setPads([]);
      onStatus(name, 'off');
      draw();
    },
    destroy() {
      clearInterval(timer);
      camera.moveEnd.removeEventListener(settle);
    },
  };
}
