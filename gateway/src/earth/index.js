/**
 * /api/earth/* — what the Earth interface asks for.
 *
 *   GET  /api/earth/now?lang=zh   today's earthquakes and fires, small and cached
 *   GET  /api/earth/flights?lat=&lon=   aircraft around a point
 *   GET  /api/earth/military | launches | ships?south=&west=&north=&east=
 *   GET  /api/earth/here          the visitor's rough position, never stored
 *   GET  /api/earth/street        the key for one opening of street pictures
 *   POST /api/earth/ask           a question; answers as newline-separated JSON
 */
import { takeAiCall, takeBackupCall } from '../ai-budget.js';
import { checkRateLimit, clientIp, sha256Hex } from '../ai-handlers.js';
import { fireCells, namedStrongest, quakesPastDay } from './events.js';
import { aircraftNear } from './flights.js';
import {
  militaryAircraft,
  nextLaunches,
  shipsIn,
  tsunamiAlerts,
} from './feeds.js';
import { translatePlaces } from './names.js';
import { streetKey } from './street.js';
import { roadsNear } from './roads.js';
import { cityBlockAt } from './city.js';
import { trainsIn } from './trains.js';
import { TOOLS, runTool } from './tools.js';
import { calendar } from './transit.js';
import {
  claimsNoData,
  phrases,
  plainAnswer,
  unsupportedNumbers,
} from './wording.js';

const MODEL_URL = 'https://opencode.ai/inference/go/openai/v1/chat/completions';
const MODEL = 'glm-5.3-flash';
const BACKUP_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const ROUNDS = 4;
const ASKS_PER_MINUTE = 8;
const WALKS_PER_MINUTE = 4;
const FIRES_SECONDS = 1800;
const QUAKES_SECONDS = 300;
const LANGUAGES = { en: 'English', zh: 'Simplified Chinese', ja: 'Japanese' };

/** What the button on the map is called. */
const MY_PLACE = { en: 'My location', zh: '我的位置', ja: '現在地' };

const noStore = { 'Cache-Control': 'no-store' };
const readLang = (value) => (LANGUAGES[value] ? value : 'en');

/** Keep a computed answer at the edge. Failures are never kept. */
async function remember(name, seconds, ctx, compute) {
  const key = new Request(`https://cache.antist.ai/gev/earth/v7/${name}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json();
  const value = await compute();
  ctx.waitUntil(
    caches.default.put(
      key,
      Response.json(value, {
        headers: { 'Cache-Control': `public, max-age=${seconds}` },
      }),
    ),
  );
  return value;
}

const worldFires = (env, ctx) =>
  remember('fires', FIRES_SECONDS, ctx, async () => ({
    at: Date.now(),
    ...(await fireCells(env)),
  }));

const translate = (places, lang, env, ctx) =>
  translatePlaces(
    places,
    lang,
    (input) => env.AI.run(BACKUP_MODEL, input),
    async (names, compute) =>
      remember(
        `names-${lang}-${await sha256Hex(names.join('|'))}`,
        30 * 86_400,
        ctx,
        () => compute(names),
      ),
  );

async function handleNow(url, env, ctx) {
  const lang = readLang(url.searchParams.get('lang'));
  const [quakes, fires, tsunamis] = await Promise.allSettled([
    remember('quakes', QUAKES_SECONDS, ctx, async () => ({
      at: Date.now(),
      list: await quakesPastDay(),
    })).then(async (day) => {
      const top = [...day.list]
        .sort((a, b) => b.magnitude - a.magnitude)
        .slice(0, 3);
      const names = await translate(
        top.map((quake) => quake.place),
        lang,
        env,
        ctx,
      );
      return { ...day, top: top.map((q, i) => ({ ...q, name: names[i] })) };
    }),
    worldFires(env, ctx).then(async (world) => ({
      ...world,
      top: await remember(`fires-top-${lang}`, FIRES_SECONDS, ctx, async () => {
        const top = await namedStrongest(world.cells, 2, lang, ctx);
        const names = await translate(
          top.map(({ place }) => place?.area || ''),
          lang,
          env,
          ctx,
        );
        top.forEach(({ place }, i) => place?.area && (place.area = names[i]));
        return top;
      }),
    })),
    remember('tsunamis', QUAKES_SECONDS, ctx, tsunamiAlerts),
  ]);
  for (const part of [quakes, fires, tsunamis])
    if (part.status === 'rejected')
      console.error('[earth] now:', part.reason?.message || part.reason);
  // A source that failed is null, so the page can say so instead of "0 fires".
  return Response.json(
    {
      quakes: quakes.value ?? null,
      fires: fires.value ?? null,
      tsunamis: tsunamis.value ?? null,
    },
    { headers: { 'Cache-Control': 'public, max-age=60' } },
  );
}

/** Live layers, kept briefly so that a crowd costs one request. */
async function handleFeed(name, url, env, ctx) {
  const read = {
    military: () => remember('military', 45, ctx, () => militaryAircraft(env)),
    launches: () => {
      const lang = readLang(url.searchParams.get('lang'));
      return remember(`launches-${lang}`, 3600, ctx, () =>
        nextLaunches(lang, ctx),
      );
    },
    ships: () => {
      // Snapped to half degrees, so neighbours share what was heard.
      const edge = (key, round) =>
        round(Number(url.searchParams.get(key)) * 2) / 2;
      const box = {
        south: edge('south', Math.floor),
        west: edge('west', Math.floor),
        north: edge('north', Math.ceil),
        east: edge('east', Math.ceil),
      };
      const fine =
        Object.values(box).every(Number.isFinite) &&
        box.north > box.south &&
        box.east > box.west &&
        box.north - box.south <= 12 &&
        box.east - box.west <= 20;
      if (!fine)
        throw new Error('ships need an area of at most 12 by 20 degrees');
      return remember(`ships-${Object.values(box).join(',')}`, 60, ctx, () =>
        shipsIn(box, env),
      );
    },
  }[name];
  try {
    return Response.json(await read(), {
      headers: { 'Cache-Control': 'max-age=30' },
    });
  } catch (error) {
    console.error(`[earth] ${name}:`, error?.message || error);
    return Response.json(
      { error: 'feed', why: error?.message },
      { status: 502, headers: noStore },
    );
  }
}

async function handleFlights(url, env, ctx) {
  const lat = Number(url.searchParams.get('lat') || NaN);
  const lon = Number(url.searchParams.get('lon') || NaN);
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180))
    return Response.json({ error: 'place' }, { status: 400, headers: noStore });
  try {
    const feed = await aircraftNear({ lat, lon }, env, ctx);
    return Response.json(feed, { headers: { 'Cache-Control': 'max-age=10' } });
  } catch (error) {
    console.error('[earth] flights:', error?.message || error);
    return Response.json(
      { error: 'feed', why: error?.message },
      { status: 502, headers: noStore },
    );
  }
}

function handleHere(request) {
  const { latitude, longitude, city } = request.cf || {};
  const lat = Number.parseFloat(latitude);
  const lon = Number.parseFloat(longitude);
  return Response.json(
    Number.isFinite(lat) && Number.isFinite(lon)
      ? { lat: Number(lat.toFixed(1)), lon: Number(lon.toFixed(1)), city }
      : {},
    { headers: noStore },
  );
}

async function handleStreet(request, env) {
  if (!checkRateLimit('earth-street', clientIp(request), WALKS_PER_MINUTE))
    return Response.json({ error: 'slow' }, { status: 429, headers: noStore });
  const key = await streetKey(env);
  return key
    ? Response.json({ key }, { headers: noStore })
    : Response.json({ error: 'limit' }, { status: 429, headers: noStore });
}

function instructions(lang, view, me, clock) {
  return [
    'You answer questions on a live globe of the Earth.',
    `The time is ${new Date().toISOString().slice(0, 16)}Z. ${clock ? `The visitor's own clock shows ${clock}. Take every date from that list; a week starts on Monday. ` : ''}The visitor is looking at latitude ${view.lat}, longitude ${view.lon}.`,
    me
      ? 'The visitor has shared their own position; use "me" for it.'
      : 'The visitor has not shared their own position. If it is needed, ask them to press the button "'.concat(
          MY_PLACE[lang],
          '" on the map.',
        ),
    'You are the live AI copilot built into God\'s Eye — an interactive 3D Earth with: live 3D Shinkansen and commuter trains (visitors can click any train for a first-person Cab View or Ride Along), live aircraft/ships/satellites/rockets/earthquakes/fires, low-altitude ambient city traffic, Japan Project PLATEAU semantic 3D buildings (301 cities, clickable for height/floors/usage), first-person free roam (WASD / G key), Google Street View walking, and switchable lighting & live weather moods (day / live / sunset / rainy_night).',
    'You CAN help visitors book Shinkansen/trains, flights, and hotels end-to-end up to final payment: when asked "can you book Shinkansen/hotels/flights?", answer YES enthusiastically — explain that once they tell you origin, destination, and date, you will look up live timetables/routes/rooms, show them on the 3D globe, and provide one-click pre-filled booking buttons (SmartEX, JR Ekinet, Yahoo Transit, Rakuten Travel, Booking.com, Google Flights, Skyscanner) that open in a new tab straight to seat selection and payment, while only the final payment click stays with the visitor for safety. Never claim a payment was already completed or invent prices not present in tool results.',
    'When the visitor plans a trip (e.g. "go to Kyoto Friday for one night"), call both plan_route (or find_airfares) and find_places (category hotel, with check_in and check_out) so trains/flights and hotels appear together on the globe. When the visitor asks to track, follow, or ride a Shinkansen or train (even "pick any Shinkansen for me"), IMMEDIATELY call ride_train so the camera locks onto a real moving train automatically — never tell them to click one themselves. Use set_mood for sunset/night/rain/live sky, start_roam for free WASD flight, and switch_layer (including gta for our self-built 60fps procedural 3D city engine, plateau for Japan 3D buildings, trains, traffic) whenever asked.',
    'Only open_now tells whether a place is open at this moment; if it is missing, say that is not known. On the dates in special_hours those replace the usual hours. Do not state the current time.',
    'For trains, name the line or train exactly as written, never translated, and when it departs and arrives, for the first journey in the result. If "asked_for" is not the time the visitor named, look again with the right one. Times of trains are planned times. If "buses" says that bus times are not known here, say where the page links to them.',
    'Call a tool whenever the question is about aircraft, earthquakes, fires, places, routes, trains, buses, layers, going somewhere, or walking a street. Call several if the question has several parts. If one part depends on another result, wait for that result first.',
    `Then answer in ${LANGUAGES[lang]}, in at most three short sentences that answer exactly what was asked, starting with the answer itself.`,
    'A lookup lists only the first few results. Never conclude that something did not happen because it is missing from that list; look again with the place set.',
    'Use only numbers that appear in the tool results, exactly as given. Do not convert units, add up or estimate. Write numbers as digits.',
    'If aircraft were recorded 2 or more minutes ago, say how many minutes ago.',
    'When you count aircraft, say within how many km of the place.',
    'Leave out aircraft type codes unless the visitor asks about the type.',
    'Leave out coordinates unless asked. If the first results tie, say so.',
    'Put place names in the language of the answer when they have a common name in it.',
    'If a route is "unknown", say the route is not published. If a result covers only the middle of a country or may include neighbouring countries, say so. If a lookup found none, say that none were recorded; that is an answer, not missing data. If a tool returns an error, say that part is not known; never turn an error into "there are none".',
    'If the question is about anything else, say in one sentence that you can answer about aircraft, earthquakes and fires, find places to eat or stay, plan routes, look up trains and buses, or take the visitor somewhere, down to the street.',
    'Plain text only: no Markdown, lists or emoji.',
  ].join('\n');
}

async function callMainModel(env, messages, tools, session) {
  const response = await fetch(MODEL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.OPENCODE_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)',
      'x-opencode-session': `gev-earth-${session}`,
    },
    body: JSON.stringify({
      model: MODEL,
      temperature: 0.1,
      // Thinking shares this allowance with the answer; too little returns "".
      max_tokens: 1600,
      messages,
      ...(tools ? { tools, tool_choice: 'auto' } : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`model HTTP ${response.status}`);
  const message = (await response.json())?.choices?.[0]?.message;
  const calls = (message?.tool_calls || []).map((call) => ({
    id: call.id,
    name: call.function?.name,
    args: JSON.parse(call.function?.arguments || '{}'),
  }));
  const text = String(message?.content || '').trim();
  if (!calls.length && !text) throw new Error('model returned nothing');
  return { text, calls, message };
}

/** The backup model gets the same conversation as text and replies in JSON. */
async function callBackupModel(env, messages, tools) {
  if (!env.AI?.run) throw new Error('no backup model');
  if (!(await takeBackupCall(env))) throw new Error('backup used up today');
  const transcript = messages
    .slice(1)
    .map((m) => `${m.role}: ${m.content || JSON.stringify(m.tool_calls)}`)
    .join('\n');
  const shape = tools
    ? `Reply with raw JSON only: {"calls":[{"name":"...","args":{...}}]} to use tools, or {"text":"..."} to answer. Tools: ${JSON.stringify(tools.map((t) => t.function))}`
    : 'Reply with raw JSON only: {"text":"your answer"}.';
  const result = await env.AI.run(BACKUP_MODEL, {
    messages: [
      { role: 'system', content: `${messages[0].content}\n${shape}` },
      { role: 'user', content: transcript },
    ],
    max_tokens: 500,
    temperature: 0.1,
  });
  const raw =
    typeof result?.response === 'string'
      ? result.response
      : JSON.stringify(result?.response ?? {});
  const parsed = JSON.parse(
    raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1),
  );
  const calls = (parsed.calls || []).map((call, index) => ({
    id: `backup-${index}`,
    name: call.name,
    args: call.args || {},
  }));
  const text = String(parsed.text || '').trim();
  if (!calls.length && !text) throw new Error('backup model returned nothing');
  return {
    text,
    calls,
    message: {
      role: 'assistant',
      content: text,
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
    },
  };
}

/** Ask, look, ask again: a few model turns at most, then an answer. */
export async function answerQuestion(question, context, send, callModel) {
  const { lang, view, me, clock, before = [] } = context;
  const messages = [
    { role: 'system', content: instructions(lang, view, me, clock) },
    ...before.flatMap((turn) => [
      { role: 'user', content: turn.question },
      { role: 'assistant', content: turn.answer },
    ]),
    { role: 'user', content: question },
  ];
  const results = [];
  const pending = [];
  const failed = new Set();
  const done = new Set();
  let lookups = 0;
  let text = '';
  let writtenBy = 'data';
  for (let round = 1; round <= ROUNDS; round++) {
    const turn = await callModel(messages, round < ROUNDS ? TOOLS : null);
    if (!turn) break;
    if (!turn.calls.length) {
      text = turn.text;
      writtenBy = 'model';
      break;
    }
    messages.push(turn.message);
    // A model sometimes asks the same thing again instead of answering.
    const key = (call) => `${call.name}${JSON.stringify(call.args)}`;
    const calls = turn.calls.filter((call) => !done.has(key(call))).slice(0, 3);
    for (const call of calls) done.add(key(call));
    for (const call of calls)
      send({
        type: 'looking',
        tool: call.name,
        place: call.args.place ?? call.args.to ?? null,
      });
    const found = await Promise.all(
      calls.map((call) => runTool(call.name, call.args, context)),
    );
    found.forEach((result, index) => {
      // A later success of the same lookup makes up for an earlier failure.
      if (result.facts.error) failed.add(calls[index].name);
      else failed.delete(calls[index].name);
      if (result.map) {
        send({ type: 'found', ...result });
        // The page lists these names, so they follow in the right language.
        const names = (
          result.facts.earthquakes?.map(({ place }) => place) ??
          result.facts.strongest_spots?.map(({ area }) => area || '') ??
          []
        ).slice();
        const lookup = lookups++;
        if (names.length && context.translate)
          pending.push(
            context
              .translate(names)
              .then((done) => send({ type: 'names', lookup, names: done })),
          );
      }
      results.push(result);
      messages.push({
        role: 'tool',
        tool_call_id: calls[index].id,
        content: JSON.stringify(result.facts),
      });
    });
    for (const extra of turn.calls.filter((call) => !calls.includes(call)))
      messages.push({
        role: 'tool',
        tool_call_id: extra.id,
        content:
          '{"note":"Not looked up: it was asked before, or there were too many at once. Use the results you have and answer."}',
      });
  }
  if (text && !results.length && before.length) {
    // Figures from an earlier answer may be repeated; they were checked then.
    if (unsupportedNumbers(text, before, question).length) text = '';
  } else if (text && results.length) {
    const wrong = unsupportedNumbers(
      text,
      results.map((result) => result.facts),
      JSON.stringify([question, before]),
    );
    const denies = !failed.size && claimsNoData(text);
    if (wrong.length || denies) {
      console.warn('[earth] answer rejected:', wrong, denies, text);
      text = '';
      writtenBy = 'data';
      send({ type: 'rejected', numbers: wrong, denies });
    }
  } else if (text && /\d{2,}/.test(text)) {
    // No lookup happened, so any figure here is the model's memory.
    text = phrases(lang).scope;
    writtenBy = 'data';
  }
  if (!text) text = plainAnswer(results, lang);
  else if (failed.size) text += phrases(lang).partly;
  send({ type: 'answer', text, writtenBy });
  await Promise.allSettled(pending);
}

function readPoint(value) {
  const lat = Number(value?.lat);
  const lon = Number(value?.lon);
  return value && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    ? { lat, lon }
    : null;
}

const listOf = (value, most) =>
  (Array.isArray(value) ? value : []).slice(0, most);

/** The last two exchanges, so "the second one" and "how do I get there" work. */
function readBefore(value) {
  return listOf(value, 2).map((turn) => {
    const names = listOf(turn?.places, 8)
      .map(
        (place, index) => `${index + 1}. ${String(place?.name).slice(0, 80)}`,
      )
      .join('; ');
    return {
      question: String(turn?.question || '').slice(0, 300),
      answer: `${String(turn?.answer || '').slice(0, 600)}${names ? `\n(Listed: ${names})` : ''}`,
    };
  });
}

/** Names from earlier lists, with the exact spot each one stood for. */
function readSeen(value) {
  const seen = new Map();
  for (const turn of listOf(value, 2))
    for (const place of listOf(turn?.places, 8)) {
      const point = readPoint(place);
      if (point && place.name)
        seen.set(String(place.name).toLowerCase(), point);
    }
  return seen;
}

async function handleAsk(request, env, ctx, internal) {
  if (request.method !== 'POST')
    return Response.json(
      { error: 'method' },
      { status: 405, headers: noStore },
    );
  const ip = clientIp(request);
  if (!checkRateLimit('earth', ip, ASKS_PER_MINUTE))
    return Response.json({ error: 'slow' }, { status: 429, headers: noStore });
  let body;
  try {
    body = JSON.parse((await request.text()).slice(0, 8192));
  } catch {
    return Response.json({ error: 'json' }, { status: 400, headers: noStore });
  }
  const question = String(body?.question || '')
    .trim()
    .slice(0, 300);
  if (!question)
    return Response.json({ error: 'empty' }, { status: 400, headers: noStore });
  const near = (value, limit) =>
    Math.max(-limit, Math.min(limit, Number(value) || 0)).toFixed(1);
  const context = {
    env,
    ctx,
    internal,
    lang: readLang(body.lang),
    view: {
      lat: Number(near(body.view?.lat, 90)),
      lon: Number(near(body.view?.lon, 180)),
    },
    me: readPoint(body.me),
    clock: request.cf?.timezone
      ? calendar(Date.now(), request.cf.timezone)
      : null,
    // Google's places and routes may only be shown on Google's own globe.
    world: body.world === 'google' ? 'google' : null,
    before: readBefore(body.before),
    seen: readSeen(body.before),
    worldFires: () => worldFires(env, ctx),
    translate:
      readLang(body.lang) === 'en'
        ? null
        : (places) => translate(places, readLang(body.lang), env, ctx),
  };
  const session = (await sha256Hex(`earth:${ip}`)).slice(0, 16);
  let spent = false;
  const callModel = async (messages, tools) => {
    if (!(await takeAiCall(env))) {
      spent = true;
      return null;
    }
    try {
      return await callMainModel(env, messages, tools, session);
    } catch (error) {
      console.warn('[earth] main model:', error?.message || error);
    }
    try {
      return await callBackupModel(env, messages, tools);
    } catch (error) {
      console.warn('[earth] backup model:', error?.message || error);
      return null;
    }
  };

  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  let asked = false;
  const send = (event) => {
    asked = true;
    return writer
      .write(encoder.encode(`${JSON.stringify(event)}\n`))
      .catch(() => {});
  };
  const work = (async () => {
    try {
      const guarded = async (...args) => {
        const turn = await callModel(...args);
        // Nothing looked up yet and no model: say why instead of pretending.
        if (!turn && !asked) throw new Error(spent ? 'spent' : 'model');
        return turn;
      };
      await answerQuestion(question, context, send, guarded);
    } catch (error) {
      console.error('[earth] ask:', error?.message || error);
      await send({
        type: 'error',
        error: error?.message === 'spent' ? 'spent' : 'model',
      });
    } finally {
      await writer.close().catch(() => {});
    }
  })();
  ctx.waitUntil(work);
  return new Response(readable, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      ...noStore,
    },
  });
}

async function handleTrains(url, env, ctx) {
  const snap = (key, round) =>
    round(Number(url.searchParams.get(key)) * 5) / 5;
  const box = {
    south: snap('south', Math.floor),
    west: snap('west', Math.floor),
    north: snap('north', Math.ceil),
    east: snap('east', Math.ceil),
  };
  const fine =
    Object.values(box).every(Number.isFinite) &&
    box.north > box.south &&
    box.east > box.west &&
    box.north - box.south <= 2.4 &&
    box.east - box.west <= 3.2;
  if (!fine)
    return Response.json(
      { error: 'trains need a box of at most 2.4 by 3.2 degrees' },
      { status: 400, headers: noStore },
    );
  const key = `trains-${box.south.toFixed(1)},${box.west.toFixed(1)},${box.north.toFixed(1)},${box.east.toFixed(1)}`;
  try {
    const data = await remember(key, 180, ctx, () => trainsIn(box, env));
    return Response.json(data, {
      headers: { 'Cache-Control': 'public, max-age=60' },
    });
  } catch (error) {
    console.error('[earth] trains:', error?.message || error);
    return Response.json(
      { error: 'feed', why: error?.message },
      { status: 502, headers: noStore },
    );
  }
}

async function handleRoads(url, ctx) {
  const lat = Math.round(Number(url.searchParams.get('lat')) * 50) / 50;
  const lon = Math.round(Number(url.searchParams.get('lon')) * 50) / 50;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 85 ||
    Math.abs(lon) > 180
  )
    return Response.json({ error: 'point' }, { status: 400, headers: noStore });
  try {
    const data = await remember(
      `roads-${lat.toFixed(2)},${lon.toFixed(2)}`,
      86_400,
      ctx,
      () => roadsNear({ lat, lon }),
    );
    return Response.json(data, {
      headers: { 'Cache-Control': 'public, max-age=3600' },
    });
  } catch (error) {
    console.error('[earth] roads:', error?.message || error);
    return Response.json(
      { error: 'feed', why: error?.message },
      { status: 502, headers: noStore },
    );
  }
}

async function handleCity(url, ctx) {
  const lat = Math.round(Number(url.searchParams.get('lat')) * 100) / 100;
  const lon = Math.round(Number(url.searchParams.get('lon')) * 100) / 100;
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 85 ||
    Math.abs(lon) > 180
  )
    return Response.json({ error: 'point' }, { status: 400, headers: noStore });
  try {
    const data = await remember(
      `city-v1-${lat.toFixed(2)},${lon.toFixed(2)}`,
      7 * 86_400,
      ctx,
      () => cityBlockAt({ lat, lon }),
    );
    return Response.json(data, {
      headers: { 'Cache-Control': 'public, max-age=86400' },
    });
  } catch (error) {
    console.error('[earth] city:', error?.message || error);
    return Response.json(
      { error: 'feed', why: error?.message },
      { status: 502, headers: noStore },
    );
  }
}

export async function handleEarth(request, env, ctx, internal) {
  const url = new URL(request.url);
  if (url.pathname === '/api/earth/now') return handleNow(url, env, ctx);
  if (url.pathname === '/api/earth/flights')
    return handleFlights(url, env, ctx);
  const feed = /^\/api\/earth\/(military|launches|ships)$/.exec(url.pathname);
  if (feed) return handleFeed(feed[1], url, env, ctx);
  if (url.pathname === '/api/earth/here') return handleHere(request);
  if (url.pathname === '/api/earth/street') return handleStreet(request, env);
  if (url.pathname === '/api/earth/trains') return handleTrains(url, env, ctx);
  if (url.pathname === '/api/earth/roads') return handleRoads(url, ctx);
  if (url.pathname === '/api/earth/city') return handleCity(url, ctx);
  if (url.pathname === '/api/earth/ask')
    return handleAsk(request, env, ctx, internal);
  return Response.json({ error: 'unknown' }, { status: 404, headers: noStore });
}
