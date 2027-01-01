/**
 * Place names in the visitor's language.
 *
 * USGS writes places in English only, and OpenStreetMap often has Chinese names
 * in traditional characters only. The free backup model translates the name;
 * distance and direction are put together here, because on its own the model
 * rounds ESE to SE.
 */
const COMPASS = {
  zh: {
    N: '北',
    E: '东',
    S: '南',
    W: '西',
    NE: '东北',
    NW: '西北',
    SE: '东南',
    SW: '西南',
    NNE: '东北偏北',
    NNW: '西北偏北',
    SSE: '东南偏南',
    SSW: '西南偏南',
    ENE: '东北偏东',
    ESE: '东南偏东',
    WNW: '西北偏西',
    WSW: '西南偏西',
  },
  ja: {
    N: '北',
    E: '東',
    S: '南',
    W: '西',
    NE: '北東',
    NW: '北西',
    SE: '南東',
    SW: '南西',
    NNE: '北北東',
    NNW: '北北西',
    SSE: '南南東',
    SSW: '南南西',
    ENE: '東北東',
    ESE: '東南東',
    WNW: '西北西',
    WSW: '西南西',
  },
};

const OFFSET = /^(\d+) km ([NESW]{1,3}) of (.+)$/;
/** "southeast of the Loyalty Islands" */
const BESIDE = /^((?:north|south)?(?:east|west)?) of (?:the )?(.+)$/i;
const LETTER = { north: 'N', south: 'S', east: 'E', west: 'W' };
const SIDES = { north: /北/, south: /南/, east: /[东東]/, west: /西/ };

/** True if the translation still has every compass side the original names. */
export const keepsSides = (original, translated) =>
  Object.entries(SIDES).every(
    ([word, sign]) =>
      !original.toLowerCase().includes(word) || sign.test(translated),
  );
const WORLD = { zh: 'Simplified Chinese', ja: 'Japanese' };

/** "248 km ESE of Biak, Indonesia" as its name and a way to write it again. */
export function splitPlace(place, lang) {
  const [, km, point, name] = OFFSET.exec(place) ?? [];
  const exact = COMPASS[lang]?.[point];
  if (exact)
    return {
      name,
      write: (translated) =>
        lang === 'ja'
          ? `${translated}の${exact} ${km} km`
          : `${translated}${exact} ${km} 公里`,
    };
  const [, side, centre] = BESIDE.exec(place) ?? [];
  const letters = side
    ?.toLowerCase()
    .replace(/north|south|east|west/g, (word) => LETTER[word]);
  const rough = letters && COMPASS[lang]?.[letters];
  if (rough)
    return {
      name: centre,
      write: (translated) =>
        lang === 'ja' ? `${translated}の${rough}` : `${translated}${rough}方向`,
    };
  return { name: place, write: (translated) => translated };
}

/** Names that cannot be translated stay as they are. */
export async function translatePlaces(places, lang, run, remember) {
  if (!WORLD[lang] || !places.some(Boolean)) return places;
  const parts = places.map((place) => splitPlace(place, lang));
  try {
    const names = await remember(
      parts.map(({ name }) => name),
      async (wanted) => {
        const result = await run({
          messages: [
            {
              role: 'system',
              content: `Translate each place name into natural ${WORLD[lang]}, using the usual names of places. Reply with only a JSON array of ${wanted.length} strings in the same order.`,
            },
            { role: 'user', content: JSON.stringify(wanted) },
          ],
          max_tokens: 400,
          temperature: 0,
        });
        const raw = result?.response;
        const list = Array.isArray(raw)
          ? raw
          : JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
        if (list.length !== wanted.length) throw new Error('wrong count');
        return list.map(String);
      },
    );
    return parts.map(({ name, write }, i) =>
      keepsSides(name, names[i]) ? write(names[i]) : places[i],
    );
  } catch (error) {
    console.warn('[earth] place names:', error?.message || error);
    return places;
  }
}
