/**
 * Build `earth/public/data/places.json`: the place names the question box knows
 * while the visitor types. From Wikidata (CC0), in English, Chinese and
 * Japanese. Run it by hand, about once a year:
 *
 *   npm install --no-save opencc-js && node scripts/build-places.mjs
 *
 * One line a place: [en, zh, ja, kind, country, lat, lon]; countries also have
 * how many kilometres around the middle to show. An empty name means "the same
 * as the English one". The best known places come first.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { Converter } from 'opencc-js';

const ENDPOINT = 'https://qlever.dev/api/wikidata';
const toSimplified = Converter({ from: 't', to: 'cn' });

const typed = (list) => `VALUES ?t { ${list.map((q) => `wd:${q}`).join(' ')} }`;
const SIGHTS = [
  'Q570116', // tourist attraction
  'Q4989906', // monument
  'Q839954', // archaeological site
  'Q8502', // mountain
  'Q8072', // volcano
  'Q22698', // park
  'Q33506', // museum
  'Q34038', // waterfall
  'Q23413', // castle
  'Q5393308', // Buddhist temple
  'Q845945', // Shinto shrine
  'Q194195', // amusement park
  'Q12280', // bridge
  'Q12518', // tower
];
const QUERIES = {
  n: ['?i wdt:P31 wd:Q3624078'], // countries
  c: [
    '?i wdt:P31/wdt:P279* wd:Q486972 . ?i wdt:P1082 ?pop . FILTER(?pop > 100000 && ?n >= 45)',
    // Cities and special wards of Japan.
    `${typed(['Q494721', 'Q5327704', 'Q1749269', 'Q1145012', 'Q17221353'])} ?i wdt:P31 ?t`,
  ],
  s: [
    '?i wdt:P31/wdt:P279* wd:Q55488 . ?i wdt:P17 wd:Q17 . FILTER(?n >= 9)',
    '?i wdt:P31/wdt:P279* wd:Q55488 . FILTER(?n >= 30)',
  ],
  a: ['?i wdt:P238 ?iata . FILTER(?n >= 20)'],
  v: [
    `${typed(SIGHTS)} ?i wdt:P31/wdt:P279* ?t . FILTER(?n >= 45)`,
    `${typed([...SIGHTS, 'Q12819564'])} ?i wdt:P31/wdt:P279* ?t . ?i wdt:P17 wd:Q17 . FILTER(?n >= 12)`,
  ],
};
const LANGUAGES = {
  en: 'en',
  ja: 'ja',
  zh: 'zh',
  hans: 'zh-hans',
  cn: 'zh-cn',
};

async function ask(body, tries = 30) {
  const names = Object.entries(LANGUAGES)
    .map(
      ([key, tag]) =>
        `OPTIONAL { ?i rdfs:label ?${key} FILTER(LANG(?${key})="${tag}") }`,
    )
    .join(' ');
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/sparql-query',
      Accept: 'application/sparql-results+json',
      'User-Agent': 'antist.ai gods-eye (+https://antist.ai/gods-eye/)',
    },
    body: `PREFIX wd: <http://www.wikidata.org/entity/>
      PREFIX wdt: <http://www.wikidata.org/prop/direct/>
      PREFIX wikibase: <http://wikiba.se/ontology#>
      PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
      SELECT * WHERE {
        { SELECT DISTINCT ?i ?n ?at WHERE {
          ?i wikibase:sitelinks ?n . ?i wdt:P625 ?at . ${body}
        } }
        ${names} OPTIONAL { ?i wdt:P17 ?c . ?c wdt:P297 ?cc }
        ${body.includes('Q3624078') ? 'OPTIONAL { ?i wdt:P2046 ?area }' : ''}
      }`,
    signal: AbortSignal.timeout(80_000),
  });
  // A public service: when it asks for patience, give it some.
  if (response.status === 429 && tries > 1) {
    const seconds = Number(response.headers.get('retry-after')) || 60;
    console.log(`asked to wait ${seconds} seconds`);
    await wait((seconds + 1) * 1000);
    return ask(body, tries - 1);
  }
  if (!response.ok) throw new Error(`Wikidata: HTTP ${response.status}`);
  return (await response.json()).results.bindings;
}

const clean = (name) =>
  (name ?? '').replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim();
const places = new Map();
for (const [kind, bodies] of Object.entries(QUERIES))
  for (const body of bodies) {
    // Kept on disk, so a run that was cut short goes on where it stopped.
    const saved = path.join(
      tmpdir(),
      `places-${createHash('sha1').update(body).digest('hex').slice(0, 12)}.json`,
    );
    const rows = existsSync(saved)
      ? JSON.parse(readFileSync(saved, 'utf8'))
      : await ask(body);
    writeFileSync(saved, JSON.stringify(rows));
    for (const row of rows) {
      const value = (key) => row[key]?.value;
      const [, lon, lat] =
        /POINT\(([-\d.]+) ([-\d.]+)\)/i.exec(value('at')) ?? [];
      const en = clean(value('en'));
      if (!en || lat === undefined || places.has(value('i'))) continue;
      // Mountains on Mars have coordinates too, but no country.
      if (kind === 'v' && !value('cc')) continue;
      places.set(value('i'), {
        rank: Number(value('n')),
        line: [
          en,
          clean(value('hans') ?? value('cn')) ||
            toSimplified(clean(value('zh') ?? value('ja'))),
          clean(value('ja')),
          kind,
          value('cc') ?? '',
          Number(Number(lat).toFixed(4)),
          Number(Number(lon).toFixed(4)),
          ...(kind === 'n'
            ? [Math.round(Math.sqrt(Number(value('area') ?? 1e5)) * 0.9)]
            : []),
        ],
      });
    }
    console.log(kind, rows.length, 'rows,', places.size, 'places so far');
    await wait(5_000);
  }

const list = [...places.values()]
  .sort((a, b) => b.rank - a.rank)
  .map(({ line }) =>
    line.map((v, i) => ((i === 1 || i === 2) && v === line[0] ? '' : v)),
  );
writeFileSync(
  new URL('../earth/public/data/places.json', import.meta.url),
  `[\n${list.map((line) => JSON.stringify(line)).join(',\n')}\n]\n`,
);
console.log(list.length, 'places written');
