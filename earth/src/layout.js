/**
 * Two ways to see the page. "Bare" is only the globe and one long question
 * box; answers open above the box. "Full" has the words in a column beside the
 * globe. Both are the same elements, so switching loses nothing.
 */
const STORAGE_KEY = 'gev-layout';
/** Below the panel: the question box, its margins and the credits. */
const BOX = 108;
const TOP = 64;

/**
 * What of the globe stays uncovered: `up` is how far its middle lies above the
 * middle of the screen, `half` is half its height, `edge` is what the question
 * box takes at the bottom. All in pixels.
 */
export function freeView(height, { bare, open }) {
  const edge = bare ? BOX : 0;
  if (!open) return { up: 0, half: height / 2, edge };
  const covered = BOX + Math.min(height * 0.46, 560);
  return {
    up: Math.max(0, (covered - TOP) / 2),
    half: Math.max(60, (height - covered - TOP) / 2),
    edge,
  };
}

export function createLayout({ t, reshape, onFree }) {
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  let content = 'home';
  let folded = false;
  const bare = () => root.dataset.layout === 'bare';
  const open = () => bare() && content !== 'home' && !folded;

  function draw() {
    $('panel').toggleAttribute('data-open', open());
    $('unfold').hidden = !(bare() && content !== 'home' && folded);
    const label = bare() ? t.toFull : t.toBare;
    $('layout').querySelector('span').textContent = label;
    $('layout').setAttribute('aria-label', label);
    onFree(freeView(innerHeight, { bare: bare(), open: open() }));
  }
  function fold(next = true) {
    folded = next;
    draw();
  }

  $('layout').onclick = () => {
    const next = bare() ? 'full' : 'bare';
    reshape(() => {
      root.dataset.layout = next;
      draw();
    });
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice still applies until the page is closed.
    }
  };
  $('fold').onclick = () => fold();
  $('unfold').onclick = () => fold(false);
  addEventListener('resize', draw);
  draw();

  return {
    fold,
    /** The column now shows something else: 'home' is nothing at all here. */
    shown(name) {
      content = name;
      folded = false;
      draw();
    },
    showing: (name) => open() && content === name,
  };
}
