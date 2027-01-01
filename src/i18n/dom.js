/**
 * i18n DOM layer (antist.ai host patch — NOT upstream).
 *
 * Walks the page once, then watches it: every text node and every
 * aria-label / title / placeholder / alt the app writes is passed through
 * translateText(). Also mounts the EN / 中文 / 日本語 switcher. Switching
 * stores the choice and reloads — restoring English in place would mean
 * tracking every original string, and a reload is simpler and exact.
 */
import { LANGS, STORAGE_KEY, lang, translateText } from './translate.js';

const ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'alt'];
// Icon fonts render ligature *words* ("bolt", "close"): translating them
// breaks the glyph. Flap cells are CSS-only visuals owned by splitFlap.js.
// #intel-hud is the classified-style telemetry readout: it stays English by
// design, and its typewriter appends to live text, so a mid-type translation
// would splice two languages together.
const SKIP_SELECTOR =
  '#intel-hud, script, style, noscript, textarea, [data-i18n-skip], .material-symbols-outlined, .gev-flap-cells, .cesium-credit-textContainer, .cesium-credit-lightbox';

const HTML_LANG = { en: 'en', zh: 'zh-CN', ja: 'ja' };
const LABELS = { en: 'EN', zh: '中文', ja: '日本語' };

function skipped(element) {
  return !element || Boolean(element.closest?.(SKIP_SELECTOR));
}

function translateTextNode(node) {
  if (skipped(node.parentElement)) return;
  const next = translateText(node.data);
  if (next !== node.data) node.data = next;
}

function translateAttributes(element) {
  if (skipped(element)) return;
  for (const name of ATTRIBUTES) {
    const value = element.getAttribute(name);
    if (!value) continue;
    const next = translateText(value);
    if (next !== value) element.setAttribute(name, next);
  }
}

function translateTree(root) {
  if (root.nodeType === Node.TEXT_NODE) {
    translateTextNode(root);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  if (skipped(root)) return;
  translateAttributes(root);
  for (const element of root.querySelectorAll('*'))
    translateAttributes(element);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    translateTextNode(node);
}

function mountSwitcher() {
  const style = document.createElement('style');
  style.textContent = `
#gev-lang{position:fixed;top:8px;right:36px;z-index:120;display:flex;gap:2px;
  font-family:var(--font-mono,monospace);font-size:10px;letter-spacing:1px}
#gev-lang button{cursor:pointer;padding:2px 7px;color:rgba(160,220,235,.62);
  background:rgba(6,16,24,.55);border:1px solid rgba(54,220,255,.22);border-radius:3px;
  font:inherit;letter-spacing:inherit}
#gev-lang button:hover{color:#e1f4f8;border-color:rgba(54,220,255,.55)}
#gev-lang button[aria-pressed="true"]{color:#36dcff;border-color:rgba(54,220,255,.7);
  box-shadow:0 0 8px rgba(54,220,255,.25)}
body.ui-clean-view #gev-lang{display:none}
html[data-gev-lang] #gev-voice-status{white-space:nowrap}`;
  document.head.append(style);

  const group = document.createElement('div');
  group.id = 'gev-lang';
  group.dataset.i18nSkip = '';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Language / 言語 / 语言');
  for (const code of LANGS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.lang = HTML_LANG[code];
    button.textContent = LABELS[code];
    button.setAttribute('aria-pressed', String(code === lang));
    button.addEventListener('click', () => {
      if (code === lang) return;
      try {
        globalThis.localStorage?.setItem(STORAGE_KEY, code);
      } catch {
        // Fall through to the URL param, which always works.
      }
      const url = new URL(globalThis.location.href);
      url.searchParams.set('lang', code);
      globalThis.location.assign(url.toString());
    });
    group.append(button);
  }
  document.body.append(group);
}

export function installI18n() {
  document.documentElement.lang = HTML_LANG[lang];
  mountSwitcher();
  if (lang === 'en') return;
  document.documentElement.dataset.gevLang = lang;
  translateTree(document.body);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') translateTextNode(record.target);
      else if (record.type === 'attributes') translateAttributes(record.target);
      else for (const node of record.addedNodes) translateTree(node);
    }
  }).observe(document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ATTRIBUTES,
  });
}
