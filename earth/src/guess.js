/**
 * What the visitor may be about to ask, shown while they type.
 *
 * It all happens in the browser: a list of place names from Wikidata and a few
 * kinds of question. So it is instant, costs no AI call, and nothing that is
 * typed leaves the page before it is sent.
 */
const MOST = 6;
const PLACES = 3;
/** "浜松市" and "浜松駅" are also just "浜松". */
const ENDING = /[市区區县縣県省都府町村]$/;
const CJK = /[\u3040-\u30ff\u3400-\u9fff]/;
const IN_A_SENTENCE = /(?:^|\b(?:in|near|over|to|at|around|from|of|for) )$/;

const COLUMN = { en: 0, zh: 1, ja: 2 };
/** Case, width and accents do not matter; Japanese voicing marks do. */
export const plain = (text) =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** Lines of places.json as places, best known first. */
export function readPlaces(lines, lang) {
  return lines.map((line) => {
    const [en, zh, ja, kind, country, lat, lon, reach] = line;
    const keys = new Set();
    for (const name of [en, zh, ja]) {
      if (!name) continue;
      keys.add(plain(name));
      const short = name.replace(ENDING, '');
      if (CJK.test(name) && short.length > 1) keys.add(plain(short));
    }
    const name = line[COLUMN[lang]] || en;
    // In questions "滨松附近" reads better than "滨松市附近".
    const short =
      kind === 'c' && CJK.test(name) ? name.replace(ENDING, '') : '';
    return {
      name,
      called: short.length > 1 ? short : name,
      kind,
      country,
      lat,
      lon,
      reach,
      keys: [...keys],
    };
  });
}

/** Places whose name begins like the text, the best known first. */
const beginning = (places, text) =>
  places
    .filter(({ keys }) => keys.some((key) => key.startsWith(text)))
    .slice(0, PLACES);

/** The longest place name inside a longer text, and where it stands. */
function inside(places, text) {
  let best = null;
  for (const place of places)
    for (const key of place.keys) {
      if (key.length < (CJK.test(key) ? 2 : 4)) continue;
      if (best && key.length <= best.key.length) continue;
      const at = text.lastIndexOf(key);
      if (at < 0) continue;
      const after = text[at + key.length];
      if (
        !CJK.test(key) &&
        (!IN_A_SENTENCE.test(text.slice(0, at)) || /[a-z]/.test(after ?? ''))
      )
        continue;
      best = { place, key, at };
    }
  return best;
}

/** How well a question fits what is typed: 0 not at all, 3 word for word. */
function fit([question, words], typed, rest) {
  if (plain(question).startsWith(typed)) return 3;
  const said = rest.trim();
  if (!said) return 0;
  return words
    .split(' ')
    .some(
      (word) =>
        said.includes(word) || (said.length > 1 && word.startsWith(said)),
    )
    ? 2
    : 0;
}
const fitting = (questions, typed, rest) =>
  questions
    .map((question) => [fit(question, typed, rest), question[0]])
    .filter(([score]) => score)
    .sort(([a], [b]) => b - a)
    .map(([, text]) => ({ kind: 'ask', text }));

/**
 * @param {string} text what is in the box
 * @param {{places: object[], words: object, layers: [string, string][], asked: string[]}} known
 */
export function predict(text, { places, words, layers = [], asked = [] }) {
  const typed = plain(text).trimStart();
  if (!typed.trim()) return [];
  const starts = beginning(places, typed.trimEnd()).map((place) => ({
    kind: 'place',
    text: place.name,
    place,
  }));
  let questions;
  let named = [];
  if (starts.length) {
    // "滨松" stands for 滨松市: keep to the visitor's own word if it is a name.
    const [{ place }] = starts;
    const whole = place.keys.includes(typed.trimEnd());
    questions = words
      .about(whole ? text.trim() : place.called)
      .map(([question]) => ({ kind: 'ask', text: question }));
  } else {
    const found = inside(places, typed);
    const rest = found
      ? `${typed.slice(0, found.at)} ${typed.slice(found.at + found.key.length)}`
      : typed;
    if (found) {
      // Same length after plain() unless an accent was typed; then use ours.
      const start = text.length - text.trimStart().length + found.at;
      const own = text.slice(start, start + found.key.length);
      const name = plain(own) === found.key ? own : found.place.called;
      questions = fitting(words.about(name), typed, rest);
      named = [{ kind: 'place', text: found.place.name, place: found.place }];
    } else questions = fitting(words.general, typed, typed);
  }
  const before = asked
    .filter((question) => plain(question).includes(typed.trimEnd()))
    .map((question) => ({ kind: 'ask', text: question }));
  const switches = layers
    .filter(([, name]) => plain(name).includes(typed.trimEnd()))
    .map(([layer, name]) => ({ kind: 'layer', text: name, layer }));
  const seen = new Set([typed.trimEnd()]);
  return [...starts, ...switches, ...before, ...questions, ...named]
    .filter((item) => {
      const key =
        item.kind === 'ask' ? plain(item.text) : `${item.kind} ${item.text}`;
      return !seen.has(key) && seen.add(key);
    })
    .slice(0, MOST);
}

/** The list above the question box, worked by mouse, finger or arrow keys. */
export function createGuess({ input, list, url, lang, words, layers, pick }) {
  const asked = [];
  let places = [];
  let loading = null;
  let items = [];
  let active = -1;
  const countries = new Intl.DisplayNames([lang], { type: 'region' });

  function load() {
    loading ??= fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`places HTTP ${response.status}`);
        return response.json();
      })
      .then((lines) => {
        places = readPlaces(lines, lang);
        if (document.activeElement === input) update();
      })
      .catch((error) => {
        // Questions are still suggested without the names.
        console.warn('[earth] places:', error?.message || error);
        loading = null;
      });
  }

  function close() {
    items = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function choose(index) {
    const item = items[index];
    close();
    if (item) pick(item);
  }

  const note = ({ kind, place }) => {
    if (kind === 'layer') return words.layer;
    if (kind !== 'place') return '';
    const country =
      place.country && place.kind !== 'n' && countries.of(place.country);
    return [words.kinds[place.kind], country].filter(Boolean).join(' · ');
  };

  function mark(index) {
    active = index;
    [...list.children].forEach((row, i) =>
      row.setAttribute('aria-selected', String(i === active)),
    );
    if (active < 0) input.removeAttribute('aria-activedescendant');
    else input.setAttribute('aria-activedescendant', list.children[active].id);
  }

  function update() {
    items = predict(input.value, { places, words, layers, asked });
    if (!items.length) return close();
    list.replaceChildren(
      ...items.map((item, index) => {
        const row = Object.assign(document.createElement('li'), {
          id: `guess-${index}`,
          onclick: () => choose(index),
        });
        row.dataset.kind = item.kind;
        row.setAttribute('role', 'option');
        const text = document.createElement('span');
        text.textContent = item.text;
        const small = document.createElement('small');
        small.textContent = note(item);
        row.append(text, small);
        return row;
      }),
    );
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark(-1);
  }

  input.addEventListener('focus', load);
  // Half-typed pinyin or kana is no text yet.
  input.addEventListener('input', (event) => event.isComposing || update());
  input.addEventListener('compositionend', update);
  input.addEventListener('blur', close);
  // Pressing a row must not take the cursor out of the box first.
  list.addEventListener('pointerdown', (event) => event.preventDefault());
  input.addEventListener('keydown', (event) => {
    if (event.isComposing || !items.length) return;
    const way = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (way) {
      event.preventDefault();
      const count = items.length + 1;
      mark(((active + 1 + way + count) % count) - 1);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(active);
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  });

  return {
    close,
    /** Remember a question for the rest of the visit. */
    remember(question) {
      const at = asked.indexOf(question);
      if (at >= 0) asked.splice(at, 1);
      asked.unshift(question);
      asked.length = Math.min(asked.length, 20);
    },
  };
}
