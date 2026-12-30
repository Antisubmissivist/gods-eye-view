/**
 * Fetch the 7 CelesTrak TLE groups used by God's Eye View into
 * `dist-worker/gods-eye/tle-fallback/<group>.tle`.
 *
 * Anti-rate-limit / politeness rules:
 *   - Sequential requests only, with a 3s pause between groups (never burst).
 *   - Zero retry storms on 403/429 (fail soft to existing live asset on antist.ai).
 *   - Exits with fresh count written to GITHUB_OUTPUT (if set) so CI skips deploy
 *     when 0 groups refreshed, and aborts if any of the 7 files ends up missing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const GROUPS = [
  'stations',
  'visual',
  'gps-ops',
  'glo-ops',
  'galileo',
  'geo',
  'starlink',
];

const DELAY_MS = 3000;
const UA = 'antist-ai-gods-eye-weekly-tle/1.0 (+https://antist.ai/gods-eye/)';
const LIVE_FALLBACK_BASE = 'https://antist.ai/gods-eye/tle-fallback';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-worker', 'gods-eye', 'tle-fallback');
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let totalBytes = 0;
let freshCount = 0;
let preservedCount = 0;
const missing = [];

for (let i = 0; i < GROUPS.length; i++) {
  const group = GROUPS[i];
  if (i > 0) await sleep(DELAY_MS);

  const outFile = path.join(outDir, `${group}.tle`);
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`;

  let text = null;
  let source = 'live';

  try {
    const resp = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/plain' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const body = await resp.text();
    const satCount = (body.match(/^1 /gm) || []).length;
    if (satCount < 5) throw new Error(`Too few TLEs (${satCount})`);
    text = body;
    freshCount += 1;
  } catch (err) {
    console.warn(`TLE ${group} live fetch skipped (${err?.message || err}); preserving previous live copy`);
    source = 'preserved';
    try {
      const prev = await fetch(`${LIVE_FALLBACK_BASE}/${group}.tle`, {
        headers: { 'User-Agent': UA },
        signal: AbortSignal.timeout(10_000),
      });
      if (prev.ok) {
        const body = await prev.text();
        if ((body.match(/^1 /gm) || []).length >= 5) {
          text = body;
          preservedCount += 1;
        }
      }
    } catch {
      /* handled below */
    }
  }

  if (!text) {
    missing.push(group);
    continue;
  }

  fs.writeFileSync(outFile, text, 'utf8');
  const bytes = Buffer.byteLength(text, 'utf8');
  totalBytes += bytes;
  const satCount = (text.match(/^1 /gm) || []).length;
  console.log(`TLE ${group}: ${satCount} sats (${bytes} B) [${source}]`);
}

console.log(
  `TLE summary: fresh=${freshCount}/${GROUPS.length}, preserved=${preservedCount}, missing=${missing.length}, total=${(totalBytes / 1024).toFixed(1)} KB`,
);

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    `fresh_count=${freshCount}\npreserved_count=${preservedCount}\n`,
    'utf8',
  );
}

if (missing.length > 0) {
  console.error(`Aborting: missing TLE groups with no fallback: ${missing.join(', ')}`);
  process.exit(1);
}
