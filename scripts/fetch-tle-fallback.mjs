/**
 * Fetch the 7 CelesTrak TLE groups used by God's Eye View into
 * `dist-worker/gods-eye/tle-fallback/<group>.tle`.
 *
 * Why: CelesTrak frequently tarpits Cloudflare Workers egress IPs. Having the
 * 7 TLE groups bundled in Workers Static Assets gives `/api/celestrak/:group`
 * an instant (<30ms) SGP4 orbital fallback whenever live fetch times out.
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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist-worker', 'gods-eye', 'tle-fallback');
fs.mkdirSync(outDir, { recursive: true });

let totalBytes = 0;
for (const group of GROUPS) {
  const url = `https://celestrak.org/NORAD/elements/gp.php?GROUP=${encodeURIComponent(group)}&FORMAT=tle`;
  try {
    const resp = await fetch(url, {
      headers: {
        'User-Agent': 'antist-ai-gods-eye-tle-sync/1.0 (+https://antist.ai/gods-eye/)',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const text = await resp.text();
    if (!/^1 /m.test(text)) throw new Error('No valid TLE lines');
    const outFile = path.join(outDir, `${group}.tle`);
    fs.writeFileSync(outFile, text, 'utf8');
    totalBytes += Buffer.byteLength(text, 'utf8');
    const satCount = (text.match(/^1 /gm) || []).length;
    console.log(`TLE ${group}: ${satCount} sats (${Buffer.byteLength(text)} B)`);
  } catch (err) {
    console.warn(`TLE ${group} failed:`, err?.message || err);
  }
}
console.log(`Saved TLE fallback bundle: ${(totalBytes / 1024).toFixed(1)} KB`);
