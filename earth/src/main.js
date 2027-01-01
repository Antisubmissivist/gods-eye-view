/**
 * The page: one column for words, one globe for everything else.
 * Text and the question box work before the globe arrives, and without it.
 */
import { createColumn } from './column.js';
import { askEarth } from './ask.js';
import { TEXT, chooseLanguage, saveLanguage, speechLocale } from './strings.js';

const $ = (id) => document.getElementById(id);
const lang = chooseLanguage();
const t = TEXT[lang];
const NEAR_KM = 100;
const FLIGHTS_BELOW = 1_500_000;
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
let markers = null;
let world = null;
let pinned = null;
let noticeTimer;
const visible = { flights: true, quakes: true, fires: true };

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

function placePin() {
  const pin = $('pin');
  if (!pinned || !markers) return void (pin.hidden = true);
  const craft = pinned.id && markers.find(pinned.id);
  const point = craft ? { ...craft, ...markers.glide(craft) } : pinned;
  const at = markers.onScreen(point);
  pin.hidden = !at;
  if (!at) return;
  const room = $('map').clientWidth - pin.offsetWidth - 12;
  const x = at.x + 14 <= room ? at.x + 14 : at.x - 14 - pin.offsetWidth;
  pin.style.transform = `translate(${Math.max(12, x)}px, ${at.y - 46}px)`;
}

function pinTo(target) {
  pinned = target;
  $('pin').textContent = target?.label ?? '';
  markers?.choose(target?.id ?? null);
  placePin();
}

/* ---- aircraft, only when close enough to tell them apart ---- */

let flightsFor = null;
let flightsAt = 0;
let flightsBusy = false;

const far = (a, b) =>
  Math.abs(a.lat - b.lat) > 1.2 || Math.abs(a.lon - b.lon) > 1.5;

async function loadFlights(near, { force = false } = {}) {
  if (!markers || flightsBusy) return;
  const fresh = Date.now() - flightsAt < FLIGHT_SECONDS * 1000;
  if (!force && fresh && flightsFor && !far(flightsFor, near)) return;
  flightsBusy = true;
  try {
    const feed = await getJson(
      `/api/earth/flights?lat=${near.lat.toFixed(1)}&lon=${near.lon.toFixed(1)}`,
    );
    flightsFor = near;
    markers.setFlights(feed);
    if (pinned?.id) markers.choose(pinned.id);
  } catch (error) {
    console.warn('[earth] flights:', error?.message || error);
    notice(t.flightsDown);
  } finally {
    flightsAt = Date.now();
    flightsBusy = false;
  }
}

function keepFlights() {
  if (!globe || !visible.flights || document.hidden) return;
  if (globe.height() < FLIGHTS_BELOW) void loadFlights(globe.center());
}

/* ---- what the column can do to the globe ---- */

function goTo(target, { id, label, radiusKm = 400 } = {}) {
  if (!globe) return;
  globe.goTo({ ...target, radiusKm });
  pinTo(label ? { ...target, id, label } : null);
}

const column = createColumn({
  root: $('talk'),
  lang,
  goTo,
  ask,
  back: () => {
    pinTo(null);
    if (world && markers) showWorld();
  },
});

function showWorld() {
  if (world.quakes) markers.setQuakes(world.quakes.list);
  if (world.fires) markers.setFires(world.fires.cells);
}

/** Draw what a lookup found and bring it into view. */
function showFound({ facts, map }) {
  if (!map || !markers) return;
  if (map.quakes) markers.setQuakes(map.quakes);
  if (map.fires) markers.setFires(map.fires);
  if (map.layer) setLayer(map.layer, true);
  const label = column.labelFor(facts, 0);
  if (map.layer === 'flights')
    void loadFlights({ lat: map.lat, lon: map.lon }, { force: true });
  goTo(map, {
    id: map.focus?.id,
    label: map.focus && label,
    radiusKm: map.radiusKm,
  });
  if (map.focus) pinTo({ ...map.focus, label });
}

/* ---- asking ---- */

let current = null;

async function ask(question) {
  const clean = question.trim();
  if (!clean) return $('question').focus();
  current?.abort();
  const controller = (current = new AbortController());
  $('question').value = '';
  $('question').blur();
  const view = column.startAnswer(clean);
  let focused = false;
  try {
    await askEarth(
      { question: clean, lang, view: globe?.center() ?? { lat: 20, lon: 0 } },
      (event) => {
        if (controller !== current) return;
        if (event.type === 'looking') view.looking(event);
        if (event.type === 'found') {
          view.found(event);
          // A plain "go there" must not pull the view off the real finding.
          if (event.map?.focus || !focused) showFound(event);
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
  } catch (error) {
    if (controller.signal.aborted) return;
    console.warn('[earth] ask:', error?.message || error);
    view.failed(error.code ?? 'network');
  }
}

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

/* ---- layers and controls ---- */

function setLayer(layer, on) {
  visible[layer] = on;
  markers?.show(layer, on);
  document
    .querySelector(`[data-layer="${layer}"]`)
    .setAttribute('aria-pressed', String(on));
}

for (const button of document.querySelectorAll('[data-layer]')) {
  const { layer } = button.dataset;
  setLayer(layer, true);
  button.onclick = () => {
    setLayer(layer, !visible[layer]);
    if (layer !== 'flights' || !visible.flights || !globe) return;
    if (globe.height() >= FLIGHTS_BELOW) notice(t.zoomForFlights);
    else keepFlights();
  };
}

/* ---- start ---- */

const now = getJson(`/api/earth/now?lang=${lang}`).then(
  (result) => {
    world = result;
    // The same quakes appear in both lists; only the top ones are translated.
    const named = new Map(result.quakes?.top.map((q) => [q.url, q.name]));
    for (const quake of result.quakes?.list ?? [])
      quake.name = named.get(quake.url);
    column.setWorld(result);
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
  await loadScript(`${base}Cesium.js`);
  const [{ createGlobe }, { createMarkers }] = await Promise.all([
    import('./globe.js'),
    import('./markers.js'),
  ]);
  globe = await createGlobe({
    container: $('globe'),
    creditContainer: $('credits'),
    onMove: ({ cityPossible }) => {
      $('city').hidden = !cityPossible;
    },
  });
  globe.scene.renderError.addEventListener((_, error) => {
    console.error('[earth] drawing stopped:', error);
    notice(t.globeFailed, 0);
  });
  markers = createMarkers(globe);
  for (const layer of Object.keys(visible)) markers.show(layer, visible[layer]);
  globe.scene.postRender.addEventListener(placePin);
  globe.scene.camera.moveEnd.addEventListener(keepFlights);
  setInterval(keepFlights, FLIGHT_SECONDS * 1000);
  if (world) showWorld();

  const canvas = globe.widget.canvas;
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    down = [e.offsetX, e.offsetY];
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.offsetX - down[0], e.offsetY - down[1]) > 6)
      return;
    const hit = markers.pick({ x: e.offsetX, y: e.offsetY });
    if (!hit) return;
    current?.abort();
    pinTo(column.showPicked(hit));
  });

  $('home').onclick = () => {
    pinTo(null);
    globe.home();
  };
  $('closer').onclick = () => globe.zoom(0.45);
  $('farther').onclick = () => globe.zoom(2.2);
  $('city').onclick = async () => {
    notice(t.cityLoading, 0);
    try {
      await globe.showBuildings();
      notice('');
    } catch (error) {
      console.warn('[earth] buildings:', error?.message || error);
      notice(t.cityFailed);
    }
  };
  document.body.dataset.globe = 'ready';
}

// Let the words reach the screen before the heavy script starts.
requestAnimationFrame(() =>
  setTimeout(() => {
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
  }),
);
