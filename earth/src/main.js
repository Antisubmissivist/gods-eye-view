/**
 * The page: one column for words, one globe for everything else.
 * Text and the question box work before the globe arrives, and without it.
 */
import { createColumn } from './column.js';
import { openOnlineBooking } from './bridge.js';
import { askEarth } from './ask.js';
import { createGuess } from './guess.js';
import { createLayout } from './layout.js';
import { createStreet } from './street.js';
import { asReports } from './reports.js';
import { TEXT, chooseLanguage, saveLanguage, speechLocale } from './strings.js';

const $ = (id) => document.getElementById(id);
const lang = chooseLanguage();
const t = TEXT[lang];
const NEAR_KM = 100;
/** `?demo=tsunami` shows the waves without a real alert, marked as a demo. */
const demo = new URLSearchParams(location.search).get('demo');
const FLIGHTS_BELOW = 1_500_000;
/** From higher up, the middle of the view is no particular street. */
const WALK_BELOW = 30_000;
// The feed allows few requests a day; aircraft glide on between updates.
const FLIGHT_SECONDS = 60;

document.documentElement.lang = { en: 'en', zh: 'zh-CN', ja: 'ja' }[lang];
document.title = `God's Eye · ${t.title}`;
for (const el of document.querySelectorAll('[data-text]'))
  el.textContent = t[el.dataset.text];
for (const el of document.querySelectorAll('[data-label]'))
  el.setAttribute('aria-label', t[el.dataset.label]);
$('question').placeholder = t.placeholder;
for (const button of document.querySelectorAll('[data-lang]')) {
  button.setAttribute('aria-pressed', String(button.dataset.lang === lang));
  button.onclick = () => {
    saveLanguage(button.dataset.lang);
    const url = new URL(location.href);
    url.searchParams.delete('lang');
    location.replace(url);
  };
}

const getJson = async (path) => {
  const response = await fetch(path, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`${path} HTTP ${response.status}`);
  return response.json();
};

let globe = null;
let free;
const layout = createLayout({
  t,
  reshape: (change) => (globe ? globe.reshape(change) : change()),
  onFree(view) {
    free = view;
    globe?.setFree(view);
  },
});
let markers = null;
let actors = null;
let trains = null;
let traffic = null;
let gta = null;
let plateau = null;
let fusion = null;
let splats = null;
let roam = null;
let atmosphere = null;
let sights = null;
let street = null;
let world = null;
let pinned = null;
let me = null;
let focusQuake = null;
let noticeTimer;
const base = {
  flights: true,
  gta: false,
  trains: true,
  traffic: true,
  plateau: false,
  quakes: true,
  fires: true,
};
const status = {};

function notice(text, seconds = 5) {
  clearTimeout(noticeTimer);
  $('notice').textContent = text;
  if (text && seconds)
    noticeTimer = setTimeout(
      () => ($('notice').textContent = ''),
      seconds * 1000,
    );
}

/* ---- the label that follows one thing on the globe ---- */

let mapWidth = $('map').clientWidth;
let pinWidth = 0;
let lastPinX = NaN;
let lastPinY = NaN;
addEventListener('resize', () => {
  mapWidth = $('map').clientWidth;
});

function placePin() {
  const pin = $('pin');
  if (!pinned || !markers) {
    if (!pin.hidden) pin.hidden = true;
    return;
  }
  const live =
    pinned.id &&
    (actors?.find(pinned.id) ||
      trains?.find(pinned.id) ||
      traffic?.find(pinned.id));
  const at = markers.onScreen(live || pinned);
  if (!at) {
    if (!pin.hidden) pin.hidden = true;
    return;
  }
  if (pin.hidden) {
    pin.hidden = false;
    if (!pinWidth) pinWidth = pin.offsetWidth;
  }
  const room = mapWidth - pinWidth - 12;
  const x = Math.max(12, at.x + 20 <= room ? at.x + 20 : at.x - 20 - pinWidth);
  const y = at.y - 50;
  if (Math.abs(x - lastPinX) < 0.5 && Math.abs(y - lastPinY) < 0.5) return;
  lastPinX = x;
  lastPinY = y;
  pin.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
}

function pinTo(target) {
  pinned = target;
  const pin = $('pin');
  pin.textContent = target?.label ?? '';
  pinWidth = target?.label ? pin.offsetWidth : 0;
  lastPinX = lastPinY = NaN;
  actors?.choose(target?.id ?? null);
  trains?.choose(target?.id ?? null);
  traffic?.choose(target?.id ?? null);
  placePin();
}

/* ---- aircraft, only when close enough to tell them apart ---- */

let flightsFor = null;
let flightsAt = 0;
let flightsBusy = false;

const far = (a, b) =>
  Math.abs(a.lat - b.lat) > 1.2 || Math.abs(a.lon - b.lon) > 1.5;

async function loadFlights(near, { force = false } = {}) {
  if (!actors || flightsBusy) return;
  const fresh = Date.now() - flightsAt < FLIGHT_SECONDS * 1000;
  if (!force && fresh && flightsFor && !far(flightsFor, near)) return;
  flightsBusy = true;
  try {
    const feed = await getJson(
      `/api/earth/flights?lat=${near.lat.toFixed(1)}&lon=${near.lon.toFixed(1)}`,
    );
    flightsFor = near;
    actors.setFleet('flights', asReports(feed.aircraft), feed.at, {
      color: '#f3f0ea',
      kind: 'flight',
    });
    setStatus('flights', 'on', feed.aircraft.length);
  } catch (error) {
    console.warn('[earth] flights:', error?.message || error);
    setStatus('flights', 'failed');
    notice(t.flightsDown);
  } finally {
    flightsAt = Date.now();
    flightsBusy = false;
  }
}

function keepFlights() {
  if (!globe || !base.flights || document.hidden) return;
  if (globe.height() < FLIGHTS_BELOW) void loadFlights(globe.center());
  else if (!actors.has('flights')) setStatus('flights', 'closer');
}

/* ---- earthquakes and tsunami alerts, as part of the ground ---- */

function showQuakes() {
  if (!globe) return;
  const same = (quake) =>
    focusQuake &&
    Math.abs(quake.lat - focusQuake.lat) < 0.02 &&
    Math.abs(quake.lon - focusQuake.lon) < 0.02;
  const quakes = base.quakes ? (world?.quakes?.list ?? []) : [];
  const alerts = world?.tsunamis ?? [];
  globe.world.setEvents([
    ...alerts.map((alert) => ({
      ...alert,
      magnitude: 7,
      sea: true,
      moving: true,
    })),
    ...(focusQuake ? [{ ...focusQuake, moving: true }] : []),
    ...quakes.filter((quake) => !same(quake)),
  ]);
  globe.rig.setRipple(Boolean(focusQuake || alerts.length));
}

function visitQuake(quake) {
  focusQuake = quake;
  showQuakes();
  pinTo(column.showPicked({ kind: 'quake', quake }));
  void globe?.goTo({
    lat: quake.lat,
    lon: quake.lon,
    radiusKm: 260,
    tilt: true,
  });
}

/** The ground itself cannot be clicked, so look for the nearest quake. */
function quakeNear(point) {
  if (!point || !base.quakes) return null;
  const reach = Math.max(25, (globe.rig.looking().range / 1000) * 0.03);
  const close = (world?.quakes?.list ?? [])
    .map((quake) => ({
      quake,
      km: Math.hypot(
        (quake.lat - point.lat) * 111.2,
        (quake.lon - point.lon) * 111.2 * Math.cos((point.lat * Math.PI) / 180),
      ),
    }))
    .sort((a, b) => a.km - b.km)[0];
  return close && close.km < reach ? close.quake : null;
}

/* ---- down on the street ---- */

const howToWalk = matchMedia('(pointer: coarse)').matches
  ? t.walkTouch
  : t.walkHelp;

/** Land at a spot, or in the middle of the view if none is given. */
async function walk(spot) {
  if (!street) return notice(t.streetFailed);
  if (street.at && !spot) return;
  if (roam?.active) {
    const here = roam.at;
    roam.leave();
    spot ??= here;
  }
  if (!spot && globe.rig.looking().range > WALK_BELOW)
    return notice(t.walkCloser);
  notice(t.walkLooking, 0);
  try {
    const landing = street.walk(spot ?? globe.aimed(), {
      face: Boolean(spot),
    });
    pinTo(null);
    const landed = await landing;
    if (landed || !street.at) notice(landed ? howToWalk : '', 8);
  } catch (error) {
    console.warn('[earth] street:', error?.message || error);
    notice(
      { limit: t.streetLimit, none: t.streetNone }[error.code] ??
        t.streetFailed,
      8,
    );
  }
}

function onStreet({ walking, picture }) {
  if (walking && $('where').hidden) layout.fold();
  $('leave').textContent = walking ? t.leaveStreet : t.leave;
  $('leave').hidden = $('where').hidden = !walking;
  if (!walking) return;
  const name = Object.assign(document.createElement('strong'), {
    textContent: picture.place ?? '',
  });
  $('where').replaceChildren(
    ...(picture.place ? [name] : []),
    picture.date ? t.streetDate(picture.date) : t.streetOld,
  );
}

/* ---- what the column can do to the globe ---- */

function goTo(target, { id, label, radiusKm = 400, close } = {}) {
  if (!globe) return;
  void globe.goTo({ ...target, radiusKm, close }).then(() => markers.settle());
  pinTo(label ? { ...target, id, label } : null);
}

async function ride(id, { cab = false } = {}) {
  roam?.leave();
  const get = () => actors?.find(id) || trains?.find(id) || traffic?.find(id);
  if (!get()) {
    const craft = pinned?.id === id ? pinned : null;
    if (craft) await loadFlights(craft, { force: true });
  }
  if (!get()) return notice(t.flightsDown);
  const target = get();
  const label =
    actors?.nameOf(id) ??
    trains?.nameOf(id) ??
    (target.kind === 'traffic'
      ? `${target.vehicleType === 'bus' ? t.busName : t.carName}${target.roadName ? ` · ${target.roadName}` : ''}`
      : null) ??
    t.unknownCraft;
  pinTo(cab ? null : { ...target, id, label });
  $('leave').textContent = t.leave;
  $('leave').hidden = false;
  layout.fold();
  const ship = target.kind === 'ship';
  const train = target.kind === 'train';
  const road = target.kind === 'traffic';
  await globe.rig.follow(
    get,
    cab
      ? { cab: true }
      : road
        ? { range: 52, pitch: -18 }
        : train
          ? { range: 150, pitch: -16 }
          : ship
            ? { range: 420, pitch: -16 }
            : undefined,
  );
}

async function watchLaunch(launch) {
  layout.fold();
  await globe.goTo({
    lat: launch.lat,
    lon: launch.lon,
    radiusKm: 0.35,
    close: true,
  });
  const done = actors.rocket.launch(launch.id);
  const { rocket } = actors;
  // Its place is known once the first picture of the flight is drawn.
  setTimeout(() => {
    void globe.rig.follow(() => rocket.flying?.spot, { range: 620, now: true });
  }, 300);
  await done;
  globe.rig.release();
}

function setStatus(name, state, count) {
  status[name] = { status: state, count };
  column.updateLayer(name);
}
const layerState = (name) =>
  name in base
    ? { on: base[name], ...status[name] }
    : { on: Boolean(sights?.isOn(name)), ...status[name] };

function setLayer(name, on) {
  if (!globe) return;
  if (name in base) {
    base[name] = on;
    if (name === 'fires') markers.showFires(on);
    if (name === 'quakes') showQuakes();
    if (name === 'flights') {
      actors.show('flights', on);
      if (on) keepFlights();
    }
    if (name === 'trains') trains?.set(on);
    if (name === 'traffic') traffic?.set(on);
    if (name === 'plateau') {
      fusion?.setPlateauManual(true);
      void plateau?.set(on);
    }
    if (name === 'gta') {
      fusion?.setGtaFull(on);
      trains?.setFlatGround(on);
      traffic?.setFlatGround(on);
      void gta?.set(on);
    }
  } else void sights.set(name, on);
  column.updateLayer(name);
}

function prepareOrder(payload) {
  if (openOnlineBooking(payload)) notice(t.prepareSent, 7);
  else notice(t.prepareFailed, 7);
}

const column = createColumn({
  root: $('talk'),
  lang,
  act: {
    goTo,
    ask,
    ride,
    canPrepare: () => true,
    prepare: prepareOrder,
    trainOf: (id) => trains?.find(id),
    vehicleOf: (id) => traffic?.find(id),
    setLayer,
    layer: layerState,
    quake: visitQuake,
    launch: watchLaunch,
    routeTo,
    walk,
    shown: layout.shown,
    back() {
      pinTo(null);
      plateau?.clearHighlight();
      focusQuake = null;
      markers?.setPlaces([]);
      markers?.setArc([]);
      void markers?.setRoute(null);
      if (world) showWorld();
    },
  },
});

function showWorld() {
  if (!markers) return;
  showQuakes();
  if (world.fires) markers.setFires(world.fires.cells);
  setStatus('quakes', 'on', world.quakes?.list.length ?? 0);
  setStatus('fires', 'on', world.fires?.cells.length ?? 0);
}

/** Draw what a lookup found and bring it into view. */
function showFound({ facts, map }) {
  if (!map || !markers) return;
  if (map.switch) return setLayer(map.switch.layer, map.switch.on);
  if (map.mood) return atmosphere?.setMode(map.mood);
  if (map.street) return void walk({ lat: map.lat, lon: map.lon });
  if (map.roam) {
    layout.fold();
    void globe.goTo(map).then(() => roam?.enter());
    return;
  }
  if (map.rideTrain) {
    const { id, cab, train } = map.rideTrain;
    if (train) trains?.inject(train);
    void ride(id, { cab: Boolean(cab) });
    return;
  }
  const label = column.labelFor(facts, 0);
  if (facts.kind === 'earthquakes' && map.focus) {
    const [first] = facts.earthquakes;
    focusQuake = { ...first, magnitude: first.magnitude };
    showQuakes();
  }
  if (map.fires) markers.setFires(map.fires);
  if (map.layer && !base[map.layer]) setLayer(map.layer, true);
  if (map.layer === 'flights')
    void loadFlights({ lat: map.lat, lon: map.lon }, { force: true });
  markers.setPlaces(map.spots ? map.items : []);
  markers.setArc(map.arc ?? []);
  if (facts.kind === 'route') {
    void markers.setRoute(map.line);
    markers.setPlaces(map.ends);
  }
  if (facts.kind === 'airfares' && map.ends) {
    markers.setPlaces(map.ends);
  }
  void globe.goTo(map).then(() => markers.settle());
  pinTo(map.focus ? { ...map.focus, label } : null);
}

/* ---- where the visitor is ---- */

/** Ask the browser once; resolves to a point, or null with a notice shown. */
function locate() {
  if (!navigator.geolocation) {
    notice(t.locateFailed);
    return Promise.resolve(null);
  }
  notice(t.locating, 0);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        notice('');
        me = {
          lat: coords.latitude,
          lon: coords.longitude,
          accuracy: Math.max(1, Math.round(coords.accuracy)),
        };
        markers?.setMe(me);
        resolve(me);
      },
      (error) => {
        console.warn('[earth] location:', error.code, error.message);
        notice(error.code === 1 ? t.locateDenied : t.locateFailed, 9);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}

async function goToMe() {
  const point = await locate();
  if (!point) return;
  goTo(point, {
    label: t.meLabel(point.accuracy),
    radiusKm: Math.max(0.35, (point.accuracy / 1000) * 2),
    close: true,
  });
}

async function routeTo(name, spot) {
  if (!me && !(await locate())) return;
  known.push({ question: name, answer: name, places: [{ name, ...spot }] });
  void ask(t.routeTo(name));
}

/* ---- asking ---- */

let current = null;
/** The last exchanges, so the next question can build on them. */
const known = [];

async function ask(question) {
  const clean = question.trim();
  if (!clean) return $('question').focus();
  current?.abort();
  const controller = (current = new AbortController());
  guess.remember(clean);
  guess.close();
  $('question').value = '';
  $('question').blur();
  const view = column.startAnswer(clean);
  let focused = false;
  try {
    await askEarth(
      {
        question: clean,
        lang,
        view: globe?.center() ?? { lat: 20, lon: 0 },
        me: me && { lat: me.lat, lon: me.lon },
        world: globe?.world.kind,
        before: known.slice(-2),
      },
      (event) => {
        if (controller !== current) return;
        if (event.type === 'looking') view.looking(event);
        if (event.type === 'found') {
          view.found(event);
          // A plain "go there" must not pull the view off the real finding.
          if (event.map?.focus || event.map?.switch || !focused)
            showFound(event);
          focused ||= Boolean(event.map?.focus);
        }
        if (event.type === 'names') {
          const renamed = view.names(event);
          if (renamed && pinned?.label === renamed.from)
            pinTo({ ...pinned, label: renamed.to });
        }
        if (event.type === 'answer') view.answer(event);
        if (event.type === 'error') view.failed(event.error);
      },
      controller.signal,
    );
    const memory = view.memory();
    if (memory.answer) known.push(memory);
    while (known.length > 2) known.shift();
  } catch (error) {
    if (controller.signal.aborted) return;
    console.warn('[earth] ask:', error?.message || error);
    view.failed(error.code ?? 'network');
  }
}

/** How much around a predicted place to show, by its kind. */
const ROOM_KM = { c: 8, s: 0.22, a: 2.2, v: 0.28 };

const guess = createGuess({
  input: $('question'),
  list: $('guess'),
  url: `${import.meta.env.BASE_URL}data/places.json`,
  lang,
  words: t.guess,
  layers: Object.entries(t.names),
  pick(item) {
    if (item.kind === 'ask') return void ask(item.text);
    $('question').value = '';
    $('question').blur();
    if (item.kind === 'layer') {
      setLayer(item.layer, true);
      return column.showLayers();
    }
    const { lat, lon, kind, name, reach } = item.place;
    layout.fold();
    goTo(
      { lat, lon },
      {
        label: name,
        radiusKm: reach ?? ROOM_KM[kind],
        close: 'sav'.includes(kind),
      },
    );
  },
});

$('ask').onsubmit = (event) => {
  event.preventDefault();
  void ask($('question').value);
};

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  const mic = $('mic');
  mic.hidden = false;
  let hearing = null;
  mic.onclick = () => {
    if (hearing) return hearing.stop();
    hearing = new Speech();
    hearing.lang = speechLocale(lang);
    hearing.interimResults = true;
    let final = '';
    hearing.onresult = ({ results }) => {
      const heard = [...results].map((r) => r[0].transcript).join('');
      $('question').value = heard;
      if (results[results.length - 1].isFinal) final = heard;
    };
    hearing.onerror = ({ error }) => {
      if (error !== 'aborted' && error !== 'no-speech') notice(t.micFailed);
    };
    hearing.onend = () => {
      hearing = null;
      mic.removeAttribute('data-on');
      $('question').placeholder = t.placeholder;
      if (final) void ask(final);
    };
    hearing.start();
    mic.setAttribute('data-on', '');
    $('question').placeholder = t.listening;
  };
}

/* ---- controls ---- */

/** A compass, only while north is not at the top. */
function showNorth() {
  const off = (globe.scene.camera.heading * 180) / Math.PI;
  const straight = Math.min(off, 360 - off) < 1 || globe.rig.chasing;
  if ($('north').hidden !== straight) $('north').hidden = straight;
  if (!straight)
    $('north').firstElementChild.style.rotate = `${-off.toFixed(1)}deg`;
}

$('north').onclick = () => globe?.rig.faceNorth();
$('layers').onclick = () =>
  layout.showing('layers') ? layout.fold() : column.showLayers();
$('me').onclick = () => void goToMe();
$('roam').onclick = () => {
  if (!roam) return;
  if (street?.at) street.leave();
  layout.fold();
  void roam.toggle();
};
for (const btn of document.querySelectorAll('footer [data-legal]')) {
  btn.onclick = () => column.showLegal(btn.dataset.legal);
}
$('walk').onclick = () => void walk();
addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (street?.at) street.leave();
    else if (roam?.active) roam.leave();
    else if (globe?.rig.chasing) globe.rig.release();
    else layout.fold();
    return;
  }
  const activeEl = document.activeElement;
  const typing =
    activeEl &&
    (activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.isContentEditable);
  if (
    !typing &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.altKey &&
    event.code === 'KeyG' &&
    roam &&
    !street?.at
  ) {
    event.preventDefault();
    layout.fold();
    void roam.toggle();
  }
});
$('leave').onclick = () => {
  if (street?.at) return street.leave();
  if (roam?.active) return roam.leave();
  globe?.rig.release();
  actors?.rocket.end();
};

/* ---- start ---- */

const now = getJson(`/api/earth/now?lang=${lang}`).then(
  (result) => {
    world = result;
    // The same quakes appear in both lists; only the top ones are translated.
    const named = new Map(result.quakes?.top.map((q) => [q.url, q.name]));
    for (const quake of result.quakes?.list ?? [])
      quake.name = named.get(quake.url);
    column.setWorld(result);
    if (demo === 'tsunami')
      world.tsunamis = [
        {
          lat: 38.1,
          lon: 143.4,
          time: Date.now(),
          level: 'watch',
          place: 'DEMO',
        },
      ];
    if (markers) showWorld();
  },
  (error) => {
    console.warn('[earth] now:', error?.message || error);
    column.setWorld({ quakes: null, fires: null });
  },
);

async function lookNearby() {
  const here = await getJson('/api/earth/here');
  if (!Number.isFinite(here.lat)) return;
  const feed = await getJson(
    `/api/earth/flights?lat=${here.lat}&lon=${here.lon}`,
  );
  const limit = NEAR_KM / 111.2;
  const count = feed.aircraft.filter((craft) => {
    const dLat = craft.lat - here.lat;
    const dLon = (craft.lon - here.lon) * Math.cos((here.lat * Math.PI) / 180);
    return !craft.onGround && Math.hypot(dLat, dLon) <= limit;
  }).length;
  column.setNearby({ ...here, count, radiusKm: NEAR_KM });
}

const loadScript = (src) =>
  new Promise((resolve, reject) => {
    const script = Object.assign(document.createElement('script'), {
      src,
      onload: resolve,
      onerror: () => reject(new Error(`${src} did not load`)),
    });
    document.head.append(script);
  });

async function startGlobe() {
  const base = `${import.meta.env.BASE_URL}cesium/`;
  window.CESIUM_BASE_URL = base;
  // Cesium.js exposes window.Cesium, which globe.js reads on module eval.
  await loadScript(`${base}Cesium.js`);
  const { createGlobe } = await import('./globe.js');
  globe = await createGlobe({
    container: $('globe'),
    creditContainer: $('credits'),
    free,
  });
  document.body.dataset.globe = 'ready';
  globe.scene.renderError.addEventListener((_, error) => {
    console.error('[earth] drawing stopped:', error);
    notice(t.globeFailed, 0);
  });

  // Load interactive living-world layers in parallel while Earth is already live.
  const [
    { createMarkers },
    { createActors },
    { createTrains },
    { createTraffic },
    { createGtaWorld },
    { createPlateau },
    { createFusion },
    { createSplats },
    { createRoam },
    { createAtmosphere },
  ] = await Promise.all([
    import('./markers.js'),
    import('./actors.js'),
    import('./trains.js'),
    import('./traffic.js'),
    import('./gta.js'),
    import('./plateau.js'),
    import('./fusion.js'),
    import('./splats.js'),
    import('./roam.js'),
    import('./atmosphere.js'),
  ]);
  markers = createMarkers(globe);
  actors = createActors(globe);
  trains = createTrains({
    ...globe,
    onStatus: (state, count) => setStatus('trains', state, count),
  });
  plateau = createPlateau({
    ...globe,
    onStatus: (state, count) => setStatus('plateau', state, count),
  });
  fusion = createFusion({
    ...globe,
    plateau,
  });
  traffic = createTraffic({
    ...globe,
    onRoads: (roads, ground) => fusion?.setRoads(roads, ground),
    onStatus: (state, count) => setStatus('traffic', state, count),
  });
  gta = createGtaWorld({
    ...globe,
    onStatus: (state, count) => setStatus('gta', state, count),
  });
  splats = createSplats({
    ...globe,
  });
  roam = createRoam({
    ...globe,
    onChange({ roaming }) {
      $('roam').setAttribute('aria-pressed', String(roaming));
      $('leave').textContent = roaming ? t.leaveRoam : t.leave;
      $('leave').hidden = !roaming;
      if (roaming) notice(t.roamHelp, 8);
    },
  });
  atmosphere = createAtmosphere({
    globe,
    traffic,
    gta,
    plateau,
    fusion,
    canvas: $('sky-fx'),
  });
  // Google's street pictures may be shown only beside Google's own globe.
  if (globe.world.kind === 'google')
    street = createStreet({
      rig: globe.rig,
      box: $('street'),
      lang,
      onChange: onStreet,
    });
  else $('walk').hidden = true;
  const { createSights } = await import('./sights.js');
  sights = createSights({ globe, actors, lang, onStatus: setStatus });
  globe.scene.postRender.addEventListener(() => {
    placePin();
    showNorth();
    const riding =
      globe.rig.chasing ||
      Boolean(actors.rocket.flying || street?.at || roam?.active);
    if ($('leave').hidden === riding) $('leave').hidden = !riding;
  });
  globe.scene.camera.moveEnd.addEventListener(keepFlights);
  setInterval(keepFlights, FLIGHT_SECONDS * 1000);
  if (world) showWorld();
  if (me) markers.setMe(me);

  const canvas = globe.widget.canvas;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    down = e.button === 0 ? [e.offsetX, e.offsetY] : null;
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.offsetX - down[0], e.offsetY - down[1]) > 6)
      return;
    const at = { x: e.offsetX, y: e.offsetY };
    const hit = markers.pick(at) ?? plateau?.pick(at);
    const quake = hit ? null : quakeNear(markers.under(at));
    if (quake) return visitQuake(quake);
    if (!hit || hit.kind === 'place' || hit.kind === 'me') return;
    current?.abort();
    const target = column.showPicked(hit);
    if (target !== undefined) pinTo(target);
  });

  $('home').onclick = () => {
    pinTo(null);
    void globe.home();
  };
  $('closer').onclick = () => void globe.zoom(0.4);
  $('farther').onclick = () => void globe.zoom(2.5);
  if (globe.world.kind === 'plain') notice(t.cityFailed, 12);
  // Links shared from the old cockpit still open the same place.
  const old = new URLSearchParams(location.hash.slice(1));
  if (old.get('v') && Number.isFinite(parseFloat(old.get('lat'))))
    goTo(
      { lat: Number(old.get('lat')), lon: Number(old.get('lon')) },
      { radiusKm: Math.max(0.5, Number(old.get('alt')) / 2000), close: true },
    );
  // For the browser tests only.
  window.__earth = Object.assign(globe, {
    actors,
    trains,
    traffic,
    gta,
    plateau,
    fusion,
    splats,
    roam,
    atmosphere,
    markers,
    sights,
    street,
  });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, {
        scope: import.meta.env.BASE_URL,
      })
      .catch(() => {});
  }
}

// Boot the globe immediately — no artificial frame/timer delay.
startGlobe().catch((error) => {
  console.error('[earth] globe:', error);
  notice(t.globeFailed, 0);
});
void now.then(lookNearby).catch((error) => {
  console.warn('[earth] nearby:', error?.message || error);
  column.setNearby({ failed: true });
  // The feed often recovers by itself; try once more, quietly.
  setTimeout(() => void lookNearby().catch(() => {}), 25_000);
});
