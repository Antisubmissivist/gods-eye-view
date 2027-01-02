/**
 * Optional local booking bridge (`http://127.0.0.1:4189`).
 *
 * Opt-in per browser (`?bridge=1` once to remember in localStorage, `?bridge=0`
 * to forget, or automatically enabled on localhost). Public visitors never hit
 * localhost and never see connection errors in the console.
 */
const BRIDGE = 'http://127.0.0.1:4189';
const KEY = 'gev-bridge';

function shouldProbe() {
  try {
    const param = new URLSearchParams(location.search).get('bridge');
    if (param === '1') {
      localStorage.setItem(KEY, '1');
      return true;
    }
    if (param === '0') {
      localStorage.removeItem(KEY);
      return false;
    }
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1')
      return true;
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function createBridge() {
  let online = false;

  async function probe() {
    try {
      const res = await fetch(`${BRIDGE}/health`, {
        signal: AbortSignal.timeout(650),
      });
      if (!res.ok) return false;
      const body = await res.json();
      online = body?.ok === true;
    } catch {
      online = false;
    }
    return online;
  }

  if (shouldProbe()) void probe();

  async function prepare(payload) {
    const res = await fetch(`${BRIDGE}/prepare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`bridge HTTP ${res.status}`);
    return res.json();
  }

  return {
    get online() {
      return online;
    },
    probe,
    prepare,
  };
}
