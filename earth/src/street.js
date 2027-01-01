/**
 * Walking in first person, with Google's own street pictures.
 *
 * The camera of the globe flies down to where the picture was taken. On the
 * last metres the picture appears over the globe and turns with it, so both
 * show the same view and no cut is seen. Going up is the same, backwards.
 *
 * Opening the viewer is counted (see gateway/src/earth/street.js); walking and
 * searching are not. So there is one viewer a visit, and it is kept.
 */
const METRES = 111_200;
/** Nearest pictures are often a guest's snapshot or an underpass: look wider. */
const RINGS = [
  [30, 6],
  [60, 6],
];
const SOURCES = ['google', 'outdoor'];
const YEAR = 365 * 86_400_000;
/** One picture is about ten metres on, so this is a brisk run. */
const STEP_MS = 850;
const LOCALE = { en: 'en', zh: 'zh-CN', ja: 'ja' };

const degrees = (radians) => (radians * 180) / Math.PI;
const radians = (value) => (value * Math.PI) / 180;
const turnBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/** The viewer shows 90 degrees of the longer side at zoom 1, half at zoom 2. */
export const zoomFor = (angle) => 1 - Math.log2(Math.tan(angle / 2));
export const angleFor = (zoom) => 2 * Math.atan(2 ** (1 - zoom));

export function metresBetween(a, b) {
  const east = (b.lon - a.lon) * Math.cos(radians(a.lat));
  return Math.hypot(b.lat - a.lat, east) * METRES;
}
export function bearing(a, b) {
  const east = (b.lon - a.lon) * Math.cos(radians(a.lat));
  return (degrees(Math.atan2(east, b.lat - a.lat)) + 360) % 360;
}

function around({ lat, lon }) {
  const points = [{ lat, lng: lon }];
  for (const [metres, count] of RINGS)
    for (let i = 0; i < count; i++) {
      const turn = (2 * Math.PI * (i + metres / 60)) / count;
      points.push({
        lat: lat + (metres * Math.cos(turn)) / METRES,
        lng: lon + (metres * Math.sin(turn)) / METRES / Math.cos(radians(lat)),
      });
    }
  return points;
}

/** From what was found: one to walk on from, and ten metres are worth a year. */
export function choosePicture(found, at, now = Date.now()) {
  const cost = (picture) =>
    metresBetween(at, picture) / 10 +
    (picture.date ? (now - Date.parse(`${picture.date}-15`)) / YEAR : 30);
  return (
    found
      .filter((picture) => picture.links.length)
      .sort((a, b) => cost(a) - cost(b))[0] ?? null
  );
}

/** A road bending more than this takes the view with it. */
const BEND = 40;
/**
 * Where to go for a wanted direction. Further to the side counts only if it is
 * not the way the visitor just came from.
 */
export function nextLink(links, wanted, came = null) {
  const turn = (link) => turnBetween(link.heading, wanted);
  return (
    (links ?? [])
      .filter((link) => link && turn(link) < (link.pano === came ? BEND : 120))
      .sort((a, b) => turn(a) - turn(b))[0] ?? null
  );
}

const read = ({ data }) => ({
  id: data.location.pano,
  lat: data.location.latLng.lat(),
  lon: data.location.latLng.lng(),
  place: data.location.shortDescription?.trim() || null,
  date: /^\d{4}-\d\d$/.test(data.imageDate ?? '') ? data.imageDate : null,
  links: (data.links ?? []).filter(Boolean).map((link) => link.heading),
});

/** Google's own notice, over inverted colours, once its daily limit is hit. */
const REFUSED = '.dismissButton';

/** A reason the page can explain: limit, none or failed. */
const problem = (code) => Object.assign(new Error(`street: ${code}`), { code });

export function createStreet({ rig, box, lang, onChange }) {
  let library = null;
  let service = null;
  let viewer = null;
  let picture = null;
  let next = null;
  let low = 0;
  let walking = false;
  let trip = 0;
  let came = null;

  function load() {
    library ??= (async () => {
      const response = await fetch('/api/earth/street');
      if (response.status === 429) throw problem('limit');
      if (!response.ok) throw problem('failed');
      const { key } = await response.json();
      await new Promise((resolve, reject) => {
        window.gm_authFailure = () => reject(problem('failed'));
        window.onStreetReady = resolve;
        const query = new URLSearchParams({
          key,
          v: 'quarterly',
          loading: 'async',
          callback: 'onStreetReady',
          language: LOCALE[lang],
        });
        document.head.append(
          Object.assign(document.createElement('script'), {
            src: `https://maps.googleapis.com/maps/api/js?${query}`,
            onerror: () => reject(problem('failed')),
          }),
        );
      });
      return window.google.maps.importLibrary('streetView');
    })();
    library.catch(() => (library = null));
    return library;
  }

  async function find(at) {
    const ask = (request) =>
      service
        .getPanorama({ sources: SOURCES, ...request })
        .then(read, () => null);
    const near = await Promise.all(
      around(at).map((location) =>
        ask({ location, radius: 30, preference: 'nearest' }),
      ),
    );
    const good = choosePicture(near.filter(Boolean), at);
    if (good) return good;
    const wide = await ask({
      location: { lat: at.lat, lng: at.lon },
      radius: 500,
      preference: 'nearest',
    });
    return wide && choosePicture([wide], at);
  }

  const tell = () => onChange({ walking, picture });

  /** Another picture, but never while the visitor still sees the last one. */
  function turnTo({ Panorama, spot, heading }) {
    const pov = { heading, pitch: 0 };
    if (!viewer) {
      viewer = new Panorama(box, {
        pano: spot.id,
        pov,
        zoom: 1,
        disableDefaultUI: true,
        linksControl: true,
        clickToGo: true,
        showRoadLabels: true,
        motionTracking: false,
      });
      viewer.addListener('position_changed', stepped);
      viewer.addListener('pov_changed', looked);
      viewer.addListener('zoom_changed', looked);
    } else {
      viewer.setPano(spot.id);
      viewer.setPov(pov);
      viewer.setZoom(1);
    }
    picture = spot;
    next = null;
  }

  const view = () => ({
    lat: picture.lat,
    lon: picture.lon,
    ...viewer.getPov(),
    angle: angleFor(viewer.getZoom()),
  });
  function looked() {
    if (walking) rig.stand(view());
  }

  /** The next picture ahead (1) or behind (-1). In a bend, turn with the road. */
  function step(way) {
    if (!walking) return;
    const { heading, pitch } = viewer.getPov();
    const link = nextLink(
      viewer.getLinks(),
      heading + (way < 0 ? 180 : 0),
      came,
    );
    if (!link) return;
    came = viewer.getPano();
    viewer.setPano(link.pano);
    const bend = ((link.heading - heading + 540) % 360) - 180;
    if (way < 0 || Math.abs(bend) < BEND) return;
    const began = performance.now();
    const turn = () => {
      const t = Math.min(1, (performance.now() - began) / (STEP_MS * 0.8));
      if (!walking) return;
      viewer.setPov({ heading: heading + bend * t * (2 - t), pitch });
      if (t < 1) requestAnimationFrame(turn);
    };
    turn();
  }

  /* Held keys walk on; Google's own keys stop after one step. */
  const WAYS = { ArrowUp: 1, KeyW: 1, ArrowDown: -1, KeyS: -1 };
  let held = null;
  const pace = () => {
    if (!held) return;
    step(WAYS[held.code]);
    held.timer = setTimeout(pace, STEP_MS);
  };
  const halt = () => {
    clearTimeout(held?.timer);
    held = null;
  };
  box.addEventListener(
    'keydown',
    (event) => {
      if (!WAYS[event.code] || event.ctrlKey || event.metaKey || event.altKey)
        return;
      event.preventDefault();
      event.stopPropagation();
      if (held?.code === event.code) return;
      halt();
      held = { code: event.code };
      pace();
    },
    true,
  );
  addEventListener('keyup', (event) => event.code === held?.code && halt());
  addEventListener('blur', halt);
  function stepped() {
    const at = viewer.getPosition();
    if (!walking || !at) return;
    const id = viewer.getPano();
    picture = { ...picture, id, lat: at.lat(), lon: at.lng() };
    rig.stand(view(), { walked: true });
    tell();
    service.getPanorama({ pano: id }).then(
      (found) => {
        if (picture.id !== id) return;
        picture = read(found);
        tell();
      },
      () => {
        if (picture.id !== id) return;
        picture = { ...picture, place: null, date: null };
        tell();
      },
    );
  }

  rig.watchStreet((now) => {
    low = now.low;
    if (walking) {
      walking = false;
      tell();
    }
    // The model of the ground looks melted from close up, so cover it early.
    const shown = Math.min(1, low * 1.7);
    box.style.opacity = shown;
    box.toggleAttribute('data-front', shown > 0.5);
    box.toggleAttribute('data-on', low > 0);
    if (!low) {
      if (next) turnTo(next);
      return;
    }
    viewer?.setPov({ heading: now.heading, pitch: now.pitch });
    viewer?.setZoom(zoomFor(now.angle));
  });

  return {
    /** Where the visitor stands, or null while the globe is shown. */
    get at() {
      return walking ? { lat: picture.lat, lon: picture.lon } : null;
    },
    get viewer() {
      return viewer;
    },
    /** Land at a place; with `face`, look at it. Resolves once on the ground. */
    async walk(at, { face = false } = {}) {
      const mine = ++trip;
      const { StreetViewPanorama: Panorama, StreetViewService } = await load();
      service ??= new StreetViewService();
      const spot = await find(at);
      if (mine !== trip) return false;
      if (!spot) throw problem('none');
      const before = degrees(rig.looking().heading);
      const ahead = [...spot.links].sort(
        (a, b) => turnBetween(a, before) - turnBetween(b, before),
      )[0];
      const heading =
        face && metresBetween(spot, at) > 5 ? bearing(spot, at) : ahead;
      const plan = { Panorama, spot, heading };
      if (low) next = plan;
      else turnTo(plan);
      const landed = await rig.flyTo({
        ...spot,
        street: true,
        heading,
        pitch: 0,
      });
      if (!landed || mine !== trip) return false;
      if (next) turnTo(next);
      walking = true;
      if (box.querySelector(REFUSED)) {
        this.leave();
        throw problem('limit');
      }
      looked();
      viewer.focus?.();
      tell();
      return true;
    },
    /** Back up into the air, over the place the visitor has walked to. */
    leave() {
      if (!walking) return;
      trip += 1;
      const { heading } = viewer.getPov();
      void rig.flyTo({
        lat: picture.lat,
        lon: picture.lon,
        range: 420,
        heading,
        pitch: -34,
      });
    },
  };
}
