/** The words beside the globe: now, one answer, one thing, or the layers. */
import { TEXT, ago, clock, dated, localDays } from './strings.js';
import { LAYER_GROUPS } from './layers.js';
import { yahooTransitLink } from './bridge.js';

const SOURCES = {
  flights: ['adsb.lol', 'https://www.adsb.lol'],
  earthquakes: ['USGS', 'https://earthquake.usgs.gov/earthquakes/map/'],
  fires: ['NASA FIRMS', 'https://firms.modaps.eosdis.nasa.gov/map/'],
  google: ['Google Maps', 'https://maps.google.com'],
  places: ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  roads: ['OpenStreetMap', 'https://www.openstreetmap.org/copyright'],
  transit: ['Transitous', 'https://transitous.org/sources/'],
  rakuten: ['Rakuten Travel', 'https://travel.rakuten.co.jp/'],
  duffel: ['Duffel', 'https://duffel.com/'],
  plateau: ['MLIT Project PLATEAU', 'https://www.mlit.go.jp/plateau/'],
  ships: ['Digitraffic / AISStream', 'https://www.digitraffic.fi/en/marine/'],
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
  node.append(...children.filter((child) => child || child === 0));
  return node;
}
const webLink = (url) => (/^(https?:\/\/|tel:)/i.test(url || '') ? url : null);

export function createColumn({ root, lang, act }) {
  const t = TEXT[lang];
  let world;
  let nearby = null;
  let view = 'home';
  let layerRows = null;

  const outside = (href, text) =>
    webLink(href) &&
    el('a', { href: webLink(href), target: '_blank', rel: 'noopener' }, text);
  const spotName = (spot) =>
    [spot?.area, spot?.country].filter(Boolean).join(' · ') || t.openSea;
  const button = (text, onclick, kind = 'plain') =>
    el('button', { type: 'button', class: kind, onclick }, text);
  const show = (name, ...children) => {
    view = name;
    layerRows = null;
    root.replaceChildren(...children.filter(Boolean));
    root.scrollTop = 0;
    act.shown(name);
  };

  function row({ figure, title, detail, tone, onclick, extra }) {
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
      extra,
    );
  }

  const quakeRow = (quake) =>
    row({
      figure: quake.magnitude.toFixed(1),
      tone: 'amber',
      title: quake.name ?? quake.place,
      detail: t.quakeRow(quake),
      onclick: () => act.quake(quake),
    });
  const fireRow = (spot) =>
    row({
      figure: el('i', { class: 'ember' }),
      title: spotName(spot.place),
      detail: t.fireRow(spot),
      onclick: () =>
        act.goTo(spot, { label: spotName(spot.place), radiusKm: 300 }),
    });
  const tsunamiRow = (alert) =>
    row({
      figure: '!',
      tone: 'alarm',
      title: `${t.tsunami[alert.level] ?? t.tsunami.threat} · ${alert.place}`,
      detail: ago(alert.time, lang),
      onclick: () => {
        const label = t.tsunami[alert.level] ?? t.tsunami.threat;
        detail(
          label,
          facts(`${alert.place} · ${ago(alert.time, lang)}`),
          el(
            'p',
            { class: 'sources' },
            t.waveNote,
            ' ',
            outside('https://www.tsunami.gov', t.details),
          ),
        );
        act.goTo(alert, { label, radiusKm: 1500 });
      },
    });
  const missing = (text) => el('li', { class: 'missing' }, text);

  function nowRows() {
    if (!world) return [el('li', { class: 'waiting', 'aria-hidden': 'true' })];
    return [
      ...(world.tsunamis ?? []).map(tsunamiRow),
      nearby?.failed
        ? missing(t.flightsDown)
        : nearby &&
          row({
            figure: String(nearby.count),
            title: t.nearTitle,
            detail: t.nearRow(nearby.radiusKm),
            onclick: () => act.goTo(nearby, { radiusKm: nearby.radiusKm }),
          }),
      ...(world.quakes
        ? world.quakes.top.map(quakeRow)
        : [missing(t.quakesDown)]),
      ...(world.fires ? world.fires.top.map(fireRow) : [missing(t.firesDown)]),
    ].filter(Boolean);
  }

  function renderHome() {
    show(
      'home',
      el('h1', {}, t.title),
      el('p', { class: 'intro' }, t.intro),
      el(
        'ul',
        { class: 'examples' },
        ...t.examples.map((text) =>
          el(
            'li',
            {},
            button(text, () => act.ask(text)),
          ),
        ),
      ),
      el('h2', {}, t.now),
      el('ul', { class: 'rows' }, ...nowRows()),
    );
  }
  const backButton = () =>
    el(
      'button',
      {
        type: 'button',
        class: 'back',
        onclick: () => {
          renderHome();
          act.back();
        },
      },
      // Beside the globe this leads back to the start; over it, there is none.
      el('span', { class: 'in-full' }, t.back),
      el('span', { class: 'in-bare' }, t.clear),
    );

  function sourceLine(names, at) {
    const line = el('p', { class: 'sources' }, `${t.sources} `);
    const unique = new Map(
      [...names]
        .filter((n) => SOURCES[n])
        .map((n) => [SOURCES[n][0], SOURCES[n][1]]),
    );
    if (!unique.size) return null;
    [...unique].forEach(([label, href], index) => {
      if (index) line.append(', ');
      line.append(outside(href, label));
    });
    line.append(` ${t.updated(clock(at, lang))}`);
    return line;
  }
  const linkRow = (links, name, spot, prep) => {
    const items = (links ?? []).map(({ kind, url, name: of }) =>
      outside(url, of ? t.links[kind](of) : t.links[kind]),
    );
    if (prep && act.canPrepare?.())
      items.unshift(button(t.prepareOrder, () => act.prepare(prep), 'action'));
    if (spot)
      items.push(
        button(t.walk, () => act.walk(spot), 'inline'),
        button(t.goThere, () => act.routeTo(name, spot), 'inline'),
      );
    return items.some(Boolean) && el('div', { class: 'links' }, ...items);
  };

  /** Google's own map, which also knows the buses. It loads only when needed. */
  function googleMap(embed) {
    if (!embed?.url?.startsWith('https://www.google.com/maps/embed/v1/'))
      return null;
    const box = el('div', { class: 'google' });
    const open = () =>
      box.replaceChildren(
        el('iframe', {
          src: embed.url,
          title: t.googleMap,
          allowFullscreen: true,
          referrerPolicy: 'strict-origin-when-cross-origin',
        }),
        el('p', {}, t.googleMapNote),
      );
    if (embed.open) open();
    else box.append(button(t.googleMapShow, open, 'inline'));
    return box;
  }

  const journeyRow = (journey, date) => {
    const first = journey.rides?.[0];
    const last = journey.rides?.[journey.rides.length - 1];
    const prep = first && {
      kind: 'shinkansen',
      from: first.from,
      to: last?.to || first.to,
      date: date || null,
      departs: first.departs,
      line: first.line,
      rides: journey.rides,
    };
    return row({
      figure: journey.leave,
      tone: 'time',
      title: t.journeySum(journey),
      detail: journey.rides.map(t.rideRow).join('\n'),
      extra: prep
        ? el(
            'div',
            { class: 'links' },
            button(t.prepareOrder, () => act.prepare(prep), 'action'),
            outside(yahooTransitLink(prep), t.yahooTransit),
          )
        : null,
    });
  };
  const busNote = ({ buses }, { sign }) =>
    buses && t.busNote({ company: buses.company, sign });

  /** Rows for one lookup; each leads back to its place on the globe. */
  function factRows({ facts, map }) {
    const visit = (index, radiusKm, close) => () =>
      map.items?.[index] &&
      act.goTo(map.items[index], {
        id: map.items[index].id,
        label: labelFor(facts, index),
        radiusKm,
        close,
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
          onclick: visit(index, 12),
          extra: el(
            'div',
            { class: 'links' },
            button(t.ride, () => act.ride(map.items[index].id), 'inline'),
          ),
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
          onclick: () =>
            act.quake({ ...quake, depthKm: quake.depth_km, name: quake.place }),
        }),
      );
    if (facts.kind === 'fires')
      return facts.strongest_spots.map((spot, index) =>
        row({
          figure: el('i', { class: 'ember' }),
          title: spotName(spot),
          detail: t.fireRow({ detections: spot.detections_within_about_50_km }),
          onclick: visit(index, 300),
        }),
      );
    if (facts.kind === 'places')
      return facts.places.map((place, index) =>
        row({
          figure: place.price_yen ? place.price : String(index + 1),
          tone: 'amber',
          title: place.name,
          detail: placeDetail(place),
          onclick: visit(index, 0.25, true),
          extra: linkRow(
            map.items[index].links,
            place.name,
            map.items[index],
            map.items[index].prep,
          ),
        }),
      );
    if (facts.kind === 'airfares')
      return [
        ...(facts.offers ?? []).map((offer) =>
          row({
            figure: offer.price || offer.departs,
            tone: 'amber',
            title: `${offer.airline}${offer.flight ? ` ${offer.flight}` : ''} · ${offer.from} → ${offer.to}`,
            detail: t.airfareRow(offer),
            extra: linkRow(map.links, null, null, {
              ...map.prep,
              offerId: offer.offerId,
              flight: offer.flight,
            }),
          }),
        ),
        row({
          figure: `${facts.from_code}→${facts.to_code}`,
          tone: 'time',
          title: `${facts.from} → ${facts.to}`,
          detail: [
            dated(facts.date, lang),
            facts.return_date && `↩ ${dated(facts.return_date, lang)}`,
            `${facts.distance_km.toLocaleString('en-US')} km`,
          ]
            .filter(Boolean)
            .join(' · '),
          extra: linkRow(map.links, null, null, map.prep),
        }),
      ];
    if (facts.kind === 'street' || (facts.kind === 'place' && map.radiusKm < 5))
      return [
        row({
          figure: '',
          title: facts.name,
          extra: el(
            'div',
            { class: 'links' },
            button(t.walk, () => act.walk(map), 'inline'),
          ),
        }),
      ];
    if (facts.kind === 'buses')
      return [
        row({
          figure: '',
          title: facts.place,
          detail: busNote(facts, map),
          extra: linkRow(map.links),
        }),
      ];
    if (facts.kind === 'route')
      return [
        ...(facts.journeys ?? []).map((j) => journeyRow(j, facts.date)),
        row({
          figure: '',
          title: [
            t.modes[facts.mode],
            facts.date && dated(facts.date, lang),
            `${placeWord(facts.from)} → ${placeWord(facts.to)}`,
          ]
            .filter(Boolean)
            .join(' · '),
          detail: facts.minutes_now
            ? t.routeNow(facts.distance_km, facts.minutes_now, facts.mode)
            : facts.distance_km
              ? `${t.routeSum(facts.distance_km, facts.usual_minutes)}\n${facts.main_roads
                  .map((road) => road.name)
                  .join(' → ')}`
              : [
                  facts.bus_ride && t.busRide(facts.bus_ride),
                  busNote(facts, map),
                  !facts.journeys && !facts.buses && t.noTrain,
                ]
                  .filter(Boolean)
                  .join('\n'),
          extra: el('div', {}, linkRow(map.links), googleMap(map.embed)),
        }),
      ];
    return [];
  }

  const placeDetail = (place) =>
    [
      [
        place.rating &&
          `★ ${place.rating} (${place.reviews.toLocaleString('en-US')})`,
        place.price,
        t.metresAway(place.distance_m),
        place.cuisine,
        { true: t.openNow, false: t.closedNow }[place.open_now],
      ]
        .filter(Boolean)
        .join(' · '),
      place.opening_hours && localDays(place.opening_hours, lang),
      place.special_hours &&
        `${t.specialHours} ${localDays(place.special_hours, lang)}`,
    ]
      .filter(Boolean)
      .join('\n');

  const placeWord = (name) => (/^(me|here)$/i.test(name) ? t.myPlace : name);

  function labelFor(facts, index) {
    if (facts.kind === 'flights')
      return facts.aircraft[index]?.callsign ?? t.unknownCraft;
    if (facts.kind === 'earthquakes') {
      const quake = facts.earthquakes[index];
      return quake && `${quake.magnitude.toFixed(1)}  ${quake.place}`;
    }
    if (facts.kind === 'fires') {
      const spot = facts.strongest_spots[index];
      return spot && spotName(spot);
    }
    if (facts.kind === 'places') return facts.places[index]?.name;
    return facts.name ?? null;
  }

  function startAnswer(question) {
    const status = el('p', { class: 'status' }, t.thinking);
    const text = el('p', { class: 'answer' });
    const list = el('ul', { class: 'rows' });
    const foot = el('div', { class: 'foot' });
    show(
      'answer',
      backButton(),
      el('p', { class: 'question' }, question),
      status,
      text,
      list,
      foot,
    );
    const used = new Set();
    const shown = [];
    let at = Date.now();
    return {
      looking({ tool, place }) {
        const named = /^(here|world|me)$/i.test(place ?? '') ? null : place;
        status.textContent = t.looking[tool]?.(named) ?? t.thinking;
      },
      found(event) {
        if (event.source) used.add(event.source);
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
          if (title) title.textContent = quake ? name : spotName(spot);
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
            used.has('earthquakes') && el('p', {}, t.waveNote),
            el('p', {}, writtenBy === 'model' ? t.byModel : t.byData),
          ].filter(Boolean),
        );
      },
      failed(code) {
        status.textContent = t.errors[code] ?? t.errors.model;
        status.classList.add('failed');
      },
      /** What to remember for the next question. */
      memory: () => ({
        question,
        answer: text.textContent,
        places: shown.flatMap(({ event }) =>
          (event.facts.kind === 'places' ? event.map.items : []).map(
            ({ name, lat, lon }) => ({ name, lat, lon }),
          ),
        ),
      }),
    };
  }

  const detail = (label, ...parts) =>
    show('thing', backButton(), el('p', { class: 'answer' }, label), ...parts);
  const facts = (text) => text && el('p', { class: 'facts' }, text);

  /** Something on the globe was clicked. Returns the label to pin there. */
  function showPicked(hit) {
    if (hit.kind === 'building') {
      const b = hit.building;
      const label = b.name || b.usage || t.buildingTitle;
      const spot =
        Number.isFinite(hit.lat) && Number.isFinite(hit.lon)
          ? { lat: hit.lat, lon: hit.lon }
          : null;
      detail(
        label,
        facts(t.buildingFacts(b)),
        b.address && facts(b.address),
        spot && linkRow([], label, spot),
        sourceLine(['plateau'], Date.now()),
      );
      return spot ? { ...spot, label } : null;
    }
    if (hit.kind === 'traffic') {
      const { vehicle } = hit;
      const live = act.vehicleOf?.(vehicle.id);
      const baseTitle = vehicle.kind === 'bus' ? t.busName : t.carName;
      const label = vehicle.roadName
        ? `${baseTitle} · ${vehicle.roadName}`
        : baseTitle;
      detail(
        label,
        facts(
          t.trafficRow({
            speedKmh: live?.speedKmh ?? vehicle.speedKmh ?? 0,
            roadName: vehicle.roadName,
          }),
        ),
        el(
          'div',
          { class: 'links' },
          button(t.cabView, () => act.ride(vehicle.id, { cab: true }), 'action'),
          button(t.ride, () => act.ride(vehicle.id), 'inline'),
        ),
        sourceLine(['roads'], hit.at ?? Date.now()),
      );
      return live
        ? { lat: live.lat, lon: live.lon, id: vehicle.id, label }
        : null;
    }
    if (hit.kind === 'train') {
      const { train } = hit;
      const live = act.trainOf?.(train.id);
      const label = train.name;
      const when =
        train.dep && train.arr
          ? `${clock(train.dep, lang)} → ${clock(train.arr, lang)}`
          : '';
      detail(
        label,
        facts(
          t.trainRow({
            speedKmh: live?.speedKmh ?? 0,
            from: train.from,
            to: train.to,
          }),
        ),
        when && facts(when),
        el(
          'div',
          { class: 'links' },
          button(t.cabView, () => act.ride(train.id, { cab: true }), 'action'),
          button(t.ride, () => act.ride(train.id), 'inline'),
        ),
        sourceLine(['transit'], hit.at ?? Date.now()),
      );
      return {
        lat: live?.lat ?? train.path[0][1],
        lon: live?.lon ?? train.path[0][0],
        id: train.id,
        label,
      };
    }
    if (hit.kind === 'flight' || hit.kind === 'ship') {
      const { craft } = hit;
      const label = craft.callsign ?? craft.name ?? t.unknownCraft;
      const route = el('p', { class: 'route' });
      if (hit.kind === 'flight' && craft.callsign)
        fetch(`/api/adsbdb/route/${encodeURIComponent(craft.callsign)}`)
          .then((response) => (response.ok ? response.json() : null))
          .then((found) => {
            route.textContent = routeText(craft, found) ?? t.routeUnknown;
          })
          .catch(() => {
            route.textContent = t.routeUnknown;
          });
      const speed =
        craft.speedKmh === null ? '' : `${Math.round(craft.speedKmh)} km/h`;
      detail(
        label,
        facts(
          hit.kind === 'ship'
            ? [speed, craft.lengthM && `${craft.lengthM} m`]
                .filter(Boolean)
                .join(' · ')
            : craft.onGround
              ? t.onGround
              : t.craftRow({
                  altitude_m: craft.altitudeM,
                  speed_kmh: craft.speedKmh,
                }),
        ),
        route,
        button(t.ride, () => act.ride(craft.id), 'action'),
        sourceLine([hit.kind === 'ship' ? 'ships' : 'flights'], hit.at),
      );
      return { lat: craft.lat, lon: craft.lon, id: craft.id, label };
    }
    if (hit.kind === 'quake') {
      const { quake } = hit;
      const label = `${quake.magnitude.toFixed(1)}  ${quake.name ?? quake.place}`;
      detail(
        label,
        facts(
          t.quakeRow({
            ...quake,
            time: quake.time ?? Date.parse(quake.time_utc),
          }),
        ),
        el(
          'p',
          { class: 'sources' },
          t.waveNote,
          ' ',
          outside(quake.url, t.details),
        ),
      );
      return { lat: quake.lat, lon: quake.lon, label };
    }
    if (hit.kind === 'orbit') {
      detail(hit.name, facts(`NORAD ${hit.satnum}`));
      return null;
    }
    if (hit.kind === 'sight') return showSight(hit);
    if (hit.kind === 'fire') {
      const label = t.fireRow({ detections: hit.count });
      detail(label, sourceLine(['fires'], world?.fires?.at ?? Date.now()));
      return { lat: hit.lat, lon: hit.lon, label };
    }
    return undefined;
  }

  function showSight({ layer, item }) {
    const parts = [
      facts(
        [t.names[layer], ...(item.lines ?? [])].filter(Boolean).join(' · '),
      ),
    ];
    if (item.bikes !== undefined)
      parts.push(facts(t.bikesFree(item.bikes, item.docks)));
    if (item.picture) {
      const frame = el('div', { class: 'picture' }, t.layerStatus.loading);
      parts.push(frame);
      // A stand-in drawing is marked as such; never pass it off as live.
      fetch(item.picture)
        .then(async (response) => {
          if (
            !response.ok ||
            response.headers.get('x-cctv-source') === 'synthetic'
          )
            throw new Error('no picture');
          const src = URL.createObjectURL(await response.blob());
          frame.replaceChildren(
            el('img', {
              src,
              alt: item.title,
              onload: () => URL.revokeObjectURL(src),
            }),
          );
        })
        .catch(() => frame.replaceChildren(t.noPicture));
    }
    if (item.sound)
      parts.push(
        el('audio', { src: item.sound, controls: true, autoplay: true }),
      );
    if (item.launch) {
      const { launch } = item;
      parts.push(
        facts(
          [launch.vehicle, launch.provider, launch.pad]
            .filter(Boolean)
            .join(' · '),
        ),
        facts(
          launch.time
            ? new Date(launch.time).toLocaleString(undefined, {
                dateStyle: 'medium',
                timeStyle: 'short',
              })
            : launch.when,
        ),
        button(t.watchLaunch, () => act.launch(launch), 'action'),
        el('p', { class: 'sources' }, t.launchNote),
      );
    }
    if (item.link)
      parts.push(el('p', { class: 'sources' }, outside(item.link, t.website)));
    detail(item.title, ...parts);
    return { lat: item.lat, lon: item.lon, label: item.title };
  }

  function statusText({ status, count }) {
    const words = t.layerStatus[status];
    return typeof words === 'function' ? words(count ?? 0) : (words ?? '');
  }

  function showLayers() {
    const rows = new Map();
    show(
      'layers',
      backButton(),
      el('p', { class: 'answer' }, t.layersTitle),
      ...LAYER_GROUPS.map(([group, names]) =>
        el(
          'section',
          {},
          el('h2', {}, t.groups[group]),
          el(
            'ul',
            { class: 'switches' },
            ...names.map(([name, color]) => {
              const note = el('span', {});
              const node = el(
                'button',
                {
                  type: 'button',
                  role: 'switch',
                  onclick: () => act.setLayer(name, !act.layer(name).on),
                },
                el('i', { style: `--key:${color}` }),
                el('strong', {}, t.names[name]),
                note,
              );
              rows.set(name, { node, note });
              return el('li', {}, node);
            }),
          ),
        ),
      ),
    );
    layerRows = rows;
    for (const name of rows.keys()) updateLayer(name);
  }
  function updateLayer(name) {
    const found = layerRows?.get(name);
    if (!found) return;
    const state = act.layer(name);
    found.node.setAttribute('aria-checked', String(state.on));
    found.note.textContent = state.on ? statusText(state) : '';
  }

  function showLegal(kind) {
    const doc = t.legal?.[kind];
    if (!doc) return;
    show(
      'legal',
      backButton(),
      el('p', { class: 'answer' }, doc.title),
      el(
        'div',
        { class: 'legal-body' },
        ...doc.paragraphs.map((text) => el('p', {}, text)),
      ),
    );
  }

  renderHome();
  return {
    startAnswer,
    showPicked,
    showLayers,
    showLegal,
    updateLayer,
    labelFor,
    setWorld(next) {
      world = next;
      if (view === 'home') renderHome();
    },
    setNearby(next) {
      nearby = next;
      if (view === 'home') renderHome();
    },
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
