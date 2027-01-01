/** The words beside the globe: what is happening now, or one answer. */
import { TEXT, ago, clock } from './strings.js';

const SOURCES = {
  flights: ['adsb.lol', 'https://www.adsb.lol'],
  earthquakes: ['USGS', 'https://earthquake.usgs.gov/earthquakes/map/'],
  fires: ['NASA FIRMS', 'https://firms.modaps.eosdis.nasa.gov/map/'],
  places: ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
};

/** Build elements without ever treating data as HTML. */
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.filter((child) => child !== null && child !== ''));
  return node;
}

const spotName = (spot, t) =>
  [spot?.area, spot?.country].filter(Boolean).join(' · ') || t.openSea;

export function createColumn({ root, lang, goTo, ask, back }) {
  const t = TEXT[lang];
  let world;
  let nearby = null;
  let home = true;

  function row({ figure, title, detail, tone, onclick }) {
    return el(
      'li',
      {},
      el(
        onclick ? 'button' : 'div',
        { class: 'row', type: onclick ? 'button' : undefined, onclick },
        el('span', { class: `figure ${tone || ''}` }, figure),
        el(
          'span',
          { class: 'words' },
          el('strong', {}, title),
          el('span', {}, detail),
        ),
      ),
    );
  }

  const quakeRow = (quake) =>
    row({
      figure: quake.magnitude.toFixed(1),
      tone: 'amber',
      title: quake.name ?? quake.place,
      detail: t.quakeRow(quake),
      onclick: () =>
        goTo(quake, {
          label: `${quake.magnitude.toFixed(1)}  ${quake.name ?? quake.place}`,
          radiusKm: 700,
        }),
    });

  const fireRow = (spot) =>
    row({
      figure: el('i', { class: 'ember' }),
      title: spotName(spot.place, t),
      detail: t.fireRow(spot),
      onclick: () =>
        goTo(spot, { label: spotName(spot.place, t), radiusKm: 300 }),
    });

  function nowRows() {
    if (!world) return [el('li', { class: 'waiting', 'aria-hidden': 'true' })];
    return [
      ...(nearby?.failed
        ? [el('li', { class: 'missing' }, t.flightsDown)]
        : nearby
          ? [
              row({
                figure: String(nearby.count),
                title: t.nearTitle,
                detail: t.nearRow(nearby.radiusKm),
                onclick: () => goTo(nearby, { radiusKm: nearby.radiusKm }),
              }),
            ]
          : []),
      ...(world.quakes
        ? world.quakes.top.map(quakeRow)
        : [el('li', { class: 'missing' }, t.quakesDown)]),
      ...(world.fires
        ? world.fires.top.map(fireRow)
        : [el('li', { class: 'missing' }, t.firesDown)]),
    ];
  }

  function renderHome() {
    home = true;
    root.replaceChildren(
      el('h1', {}, t.title),
      el('p', { class: 'intro' }, t.intro),
      el(
        'ul',
        { class: 'examples' },
        ...t.examples.map((text) =>
          el(
            'li',
            {},
            el('button', { type: 'button', onclick: () => ask(text) }, text),
          ),
        ),
      ),
      el('h2', {}, t.now),
      el('ul', { class: 'rows' }, ...nowRows()),
    );
  }

  function goHome() {
    renderHome();
    back();
  }

  const backButton = () =>
    el('button', { type: 'button', class: 'back', onclick: goHome }, t.back);

  function sourceLine(names, at) {
    const line = el('p', { class: 'sources' }, `${t.sources} `);
    [...names].forEach((name, index) => {
      if (index) line.append(', ');
      const [label, href] = SOURCES[name];
      line.append(el('a', { href, target: '_blank', rel: 'noopener' }, label));
    });
    line.append(` ${t.updated(clock(at, lang))}`);
    return line;
  }

  /** Rows for one lookup; each leads back to its place on the globe. */
  function factRows({ facts, map }) {
    const visit = (index, radiusKm) => () =>
      map.items?.[index] &&
      goTo(map.items[index], {
        id: map.items[index].id,
        label: labelFor(facts, index),
        radiusKm,
      });
    if (facts.kind === 'flights')
      return facts.aircraft.map((craft, index) =>
        row({
          figure: String(index + 1),
          title: craft.callsign ?? t.unknownCraft,
          detail: `${t.craftRow(craft)}\n${
            craft.to === 'unknown'
              ? t.routeUnknown
              : `${craft.from} → ${craft.to}`
          }`,
          onclick: visit(index, 40),
        }),
      );
    if (facts.kind === 'earthquakes')
      return facts.earthquakes.map((quake, index) =>
        row({
          figure: quake.magnitude.toFixed(1),
          tone: 'amber',
          title: quake.place,
          detail: t.quakeRow({
            time: Date.parse(quake.time_utc),
            depthKm: quake.depth_km,
          }),
          onclick: visit(index, 700),
        }),
      );
    if (facts.kind === 'fires')
      return facts.strongest_spots.map((spot, index) =>
        row({
          figure: el('i', { class: 'ember' }),
          title: spotName(spot, t),
          detail: t.fireRow({ detections: spot.detections_within_about_50_km }),
          onclick: visit(index, 300),
        }),
      );
    return [];
  }

  function labelFor(facts, index) {
    if (facts.kind === 'flights')
      return facts.aircraft[index]?.callsign ?? t.unknownCraft;
    if (facts.kind === 'earthquakes') {
      const quake = facts.earthquakes[index];
      return quake && `${quake.magnitude.toFixed(1)}  ${quake.place}`;
    }
    if (facts.kind === 'fires') {
      const spot = facts.strongest_spots[index];
      return spot && spotName(spot, t);
    }
    return facts.name ?? null;
  }

  function startAnswer(question) {
    home = false;
    const status = el('p', { class: 'status' }, t.thinking);
    const text = el('p', { class: 'answer' });
    const list = el('ul', { class: 'rows' });
    const foot = el('div', { class: 'foot' });
    root.replaceChildren(
      backButton(),
      el('p', { class: 'question' }, question),
      status,
      text,
      list,
      foot,
    );
    root.scrollTop = 0;
    const used = new Set();
    const shown = [];
    let at = Date.now();
    return {
      looking({ tool, place }) {
        const named = /^(here|world)$/i.test(place ?? '') ? null : place;
        status.textContent = t.looking[tool]?.(named) ?? t.thinking;
      },
      found(event) {
        used.add(event.source);
        at = event.at;
        const rows = factRows(event);
        shown.push({ event, rows });
        list.append(...rows);
      },
      /** Names arrive in the visitor's language a moment after the numbers. */
      names({ lookup, names }) {
        const { event, rows } = shown[lookup] ?? {};
        if (!event) return null;
        const from = labelFor(event.facts, 0);
        names.forEach((name, index) => {
          const quake = event.facts.earthquakes?.[index];
          const spot = event.facts.strongest_spots?.[index];
          if (quake) quake.place = name;
          if (spot) spot.area = name;
          const title = rows[index]?.querySelector('strong');
          if (title) title.textContent = quake ? name : spotName(spot, t);
        });
        return { from, to: labelFor(event.facts, 0) };
      },
      answer({ text: words, writtenBy }) {
        status.remove();
        text.textContent = words;
        if (!used.size) return;
        foot.replaceChildren(
          ...[
            sourceLine(used, at),
            used.has('flights') && el('p', {}, t.volunteers),
            el('p', {}, writtenBy === 'model' ? t.byModel : t.byData),
          ].filter(Boolean),
        );
      },
      failed(code) {
        status.textContent = t.errors[code] ?? t.errors.model;
        status.classList.add('failed');
      },
    };
  }

  /** Something on the globe was clicked. Returns the label to pin there. */
  function showPicked(hit) {
    home = false;
    let label;
    let parts;
    if (hit.kind === 'flight') {
      const { craft } = hit;
      label = craft.callsign ?? t.unknownCraft;
      const route = el('p', { class: 'route' });
      if (craft.callsign)
        fetch(`/api/adsbdb/route/${encodeURIComponent(craft.callsign)}`)
          .then((response) => (response.ok ? response.json() : null))
          .then((found) => {
            route.textContent = routeText(craft, found) ?? t.routeUnknown;
          })
          .catch(() => {
            route.textContent = t.routeUnknown;
          });
      parts = [
        el('p', { class: 'answer' }, label),
        el(
          'p',
          { class: 'facts' },
          craft.onGround
            ? t.onGround
            : t.craftRow({
                altitude_m: craft.altitudeM,
                speed_kmh: craft.speedKmh,
              }),
        ),
        route,
        sourceLine(['flights'], hit.at),
      ];
      root.replaceChildren(backButton(), ...parts);
      return { ...craft, label };
    }
    if (hit.kind === 'quake') {
      const { quake } = hit;
      label = `${quake.magnitude.toFixed(1)}  ${quake.name ?? quake.place}`;
      parts = [
        el('p', { class: 'answer' }, label),
        el('p', { class: 'facts' }, t.quakeRow(quake)),
        el(
          'p',
          { class: 'sources' },
          el(
            'a',
            { href: quake.url, target: '_blank', rel: 'noopener' },
            t.details,
          ),
        ),
      ];
      root.replaceChildren(backButton(), ...parts);
      return { lat: quake.lat, lon: quake.lon, label };
    }
    label = t.fireRow({ detections: hit.count });
    root.replaceChildren(
      backButton(),
      el('p', { class: 'answer' }, label),
      sourceLine(['fires'], world?.fires?.at ?? Date.now()),
    );
    return { lat: hit.lat, lon: hit.lon, label };
  }

  renderHome();
  return {
    startAnswer,
    showPicked,
    labelFor,
    setWorld(next) {
      world = next;
      if (home) renderHome();
    },
    setNearby(next) {
      nearby = next;
      if (home) renderHome();
    },
    ago,
  };
}

/** Same rule as the server: show a route only if the aircraft is on it. */
export function routeText(craft, found) {
  const { origin, destination } = found?.found ? found : {};
  const ends = [origin?.lat, origin?.lon, destination?.lat, destination?.lon];
  if (!ends.every(Number.isFinite)) return null;
  const rad = Math.PI / 180;
  const km = (a, b) =>
    6371 *
    Math.acos(
      Math.min(
        1,
        Math.sin(a.lat * rad) * Math.sin(b.lat * rad) +
          Math.cos(a.lat * rad) *
            Math.cos(b.lat * rad) *
            Math.cos((a.lon - b.lon) * rad),
      ),
    );
  const fits =
    km(origin, craft) + km(craft, destination) <=
    km(origin, destination) * 1.15 + 250;
  return fits
    ? `${origin.name} (${origin.code}) → ${destination.name} (${destination.code})`
    : null;
}
