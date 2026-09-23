/**
 * i18n core (antist.ai host patch — NOT upstream).
 *
 * The upstream app hard-codes English in ~60 templates/modules. Rather than
 * rewriting hundreds of call sites (and fighting every upstream sync), this
 * layer translates *rendered strings*: an exact-match dictionary, a few
 * pattern rules for strings with live numbers, and a fallback that splits
 * composite labels ("Satellites: OFF", "CelesTrak · never") and translates
 * each piece. Anything unknown passes through untouched — English is the
 * safe default, never a blank.
 *
 * Pure and DOM-free so node tests (and splitFlap) can import it; in node the
 * language resolves to 'en' and translateText is the identity.
 */
import { MESSAGES, RULES } from './messages.js';

export const LANGS = ['en', 'zh', 'ja'];
export const STORAGE_KEY = 'gev-lang';

function detectLang() {
  try {
    const param = new URLSearchParams(globalThis.location?.search || '').get(
      'lang',
    );
    if (LANGS.includes(param)) return param;
  } catch {
    // Unparsable location never blocks boot.
  }
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (LANGS.includes(saved)) return saved;
  } catch {
    // Storage can throw in privacy modes.
  }
  for (const tag of globalThis.navigator?.languages || []) {
    const lower = String(tag).toLowerCase();
    if (lower.startsWith('ja')) return 'ja';
    if (lower.startsWith('zh')) return 'zh';
    if (lower.startsWith('en')) return 'en';
  }
  return 'en';
}

export const lang = detectLang();
const column = { zh: 0, ja: 1 }[lang] ?? -1;

const exact = new Map();
const folded = new Map();
if (column >= 0) {
  for (const [source, targets] of Object.entries(MESSAGES)) {
    const target = targets[column];
    if (!target) continue;
    exact.set(source, target);
    folded.set(source.toLowerCase(), target);
  }
}
const rules =
  column >= 0
    ? RULES.map((rule) => ({ re: rule.re, to: rule[lang] })).filter(
        (rule) => rule.to,
      )
    : [];

const SEPARATORS = [' · ', ' — ', ' – ', ': ', ' / ', ' | ', ' + '];
const HAS_WORD = /[A-Za-z]{2,}/;

/** Every string this layer has produced — so a re-scan never re-translates. */
export const produced = new Set();

function translateCore(text, depth) {
  const hit = exact.get(text) ?? folded.get(text.toLowerCase());
  if (hit !== undefined) return hit;
  for (const rule of rules) {
    const match = rule.re.exec(text);
    if (!match) continue;
    return rule.to.replace(/\$(\d)/g, (_, n) => {
      const group = match[Number(n)] ?? '';
      return depth < 3 ? (translateCore(group, depth + 1) ?? group) : group;
    });
  }
  if (depth >= 3) return null;
  for (const sep of SEPARATORS) {
    if (!text.includes(sep)) continue;
    const parts = text.split(sep);
    let changed = false;
    const out = parts.map((part) => {
      const trimmed = part.trim();
      if (!trimmed || !HAS_WORD.test(trimmed)) return part;
      const next = translateCore(trimmed, depth + 1);
      if (next === null) return part;
      changed = true;
      return part.replace(trimmed, next);
    });
    if (changed) return out.join(sep === ': ' ? '：' : sep);
  }
  return null;
}

const cache = new Map();
const MISS = Symbol('miss');

/** Record untranslated strings when ?i18n-debug=1 (used by the crawl script). */
const debug = (() => {
  try {
    return (
      new URLSearchParams(globalThis.location?.search || '').get(
        'i18n-debug',
      ) === '1'
    );
  } catch {
    return false;
  }
})();
if (debug) globalThis.__gevI18nMisses = new Set();

/**
 * Translate one rendered string into the active language. Leading/trailing
 * whitespace is preserved so inline layout does not shift.
 */
export function translateText(text) {
  if (column < 0 || typeof text !== 'string') return text;
  const core = text.trim();
  if (!core || !HAS_WORD.test(core) || produced.has(core)) return text;
  let result = cache.get(core);
  if (result === undefined) {
    result = translateCore(core.replace(/\s+/g, ' '), 0) ?? MISS;
    // Live readouts (coordinates, clocks) mint endless unique strings.
    if (cache.size > 4000) cache.clear();
    cache.set(core, result);
  }
  if (result === MISS) {
    globalThis.__gevI18nMisses?.add(core);
    return text;
  }
  produced.add(result);
  if (produced.size > 8000) produced.clear();
  const lead = text.slice(0, text.length - text.trimStart().length);
  const trail = text.slice(text.trimEnd().length);
  return lead + result + trail;
}
