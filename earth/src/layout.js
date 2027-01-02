/**
 * Two ways to see the page, connected with Spring Physics & FLIP Magic Move.
 *
 * "Bare" is only the globe and one floating question box; clicking the top-left
 * God's Eye brand toggles the full sidebar panel with Framer-Motion-style
 * spring physics (stiffness 320, damping 26) and FLIP layoutId morphing on the
 * header and question bar.
 */
const STORAGE_KEY = 'gev-layout';
const BOX = 108;
const TOP = 64;

/** True spring physics curve (stiffness ~320, damping ~26, subtle overshoot). */
const SPRING_EASE =
  'linear(0, 0.012, 0.046 2%, 0.17 5%, 0.48 11%, 0.77 18%, 0.94 25%, 1.022 33%, 1.04 40%, 1.028 49%, 1.008 61%, 0.998 74%, 1.001 87%, 1)';

const prefersReduced = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Hardware-accelerated FLIP layoutId morph between two DOM states. */
function flipMorph(elements, mutate) {
  if (prefersReduced()) {
    mutate();
    return;
  }
  const before = new Map();
  for (const el of elements) {
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) before.set(el, r);
  }
  mutate();
  for (const [el, first] of before) {
    const last = el.getBoundingClientRect();
    if (!last.width || !last.height) continue;
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    const sx = first.width / last.width;
    const sy = first.height / last.height;
    if (
      Math.abs(dx) < 0.5 &&
      Math.abs(dy) < 0.5 &&
      Math.abs(sx - 1) < 0.01 &&
      Math.abs(sy - 1) < 0.01
    )
      continue;
    el.animate(
      [
        {
          transformOrigin: 'top left',
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
        },
        {
          transformOrigin: 'top left',
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
        },
      ],
      { duration: 540, easing: SPRING_EASE },
    );
  }
}

/** Pure GPU-composited spring reveal (transform + opacity only — zero blur repaint). */
function springReveal(container) {
  if (!container || prefersReduced()) return;
  const mobile = innerWidth <= 760;
  const start = mobile
    ? 'translate3d(0, 28px, 0)'
    : 'translate3d(-28px, 0, 0)';
  container.animate(
    [
      { opacity: 0, transform: start },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ],
    { duration: 380, easing: SPRING_EASE },
  );
  const children = [...container.querySelectorAll(':scope > *')].slice(0, 6);
  children.forEach((node, i) => {
    node.animate(
      [
        { opacity: 0, transform: 'translate3d(0, 10px, 0)' },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: 340,
        delay: 25 + i * 24,
        easing: SPRING_EASE,
        fill: 'backwards',
      },
    );
  });
}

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
    $('layout').setAttribute('aria-label', label);
    $('layout').setAttribute('title', label);
    $('layout').setAttribute('aria-expanded', String(!bare()));
    onFree(freeView(innerHeight, { bare: bare(), open: open() }));
  }
  function fold(next = true) {
    const panel = $('panel');
    if (next && open() && !prefersReduced() && panel) {
      const anim = panel.animate(
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          { opacity: 0, transform: 'translate3d(0, 14px, 0) scale(0.97)' },
        ],
        { duration: 220, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
      );
      anim.onfinish = () => {
        folded = true;
        draw();
      };
      return;
    }
    folded = next;
    draw();
  }

  $('layout').onclick = () => {
    const next = bare() ? 'full' : 'bare';
    // Never resize the WebGL canvas on toggle: keep globe full-bleed and
    // slide the frosted sidebar purely on the GPU compositor at locked 60/120fps.
    const morphTargets = [document.querySelector('header'), $('ask')];
    flipMorph(morphTargets, () => {
      root.dataset.layout = next;
      draw();
    });
    if (next === 'full') springReveal($('talk'));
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
