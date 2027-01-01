/**
 * Lands on a street like a visitor, walks, and goes back up, watching every
 * picture. Fails if the street picture and the globe ever look in different
 * directions while both are visible, if walking does not move the visitor, or
 * if the way up does not start where the visitor has walked to.
 *
 * Every run opens the street viewer once (120 a day are allowed).
 *
 *   node scripts/walk-check.mjs [address] [latitude,longitude]
 */
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const address = process.argv[2] ?? 'https://antist.ai/gods-eye/';
const [lat, lon] = (process.argv[3] ?? '34.7038,137.7351')
  .split(',')
  .map(Number);
const browser = await puppeteer.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'],
  defaultViewport: { width: 1440, height: 900 },
});
const limit = setTimeout(() => {
  console.error('walk-check: no result after 80 seconds');
  browser.process().kill();
  process.exit(1);
}, 80_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const metres = (a, b) =>
  Math.hypot(
    a.lat - b.lat,
    (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180),
  ) * 111_200;

try {
  const page = await browser.newPage();
  // Before a release the server has no key to give; use the local one.
  if (address.includes('localhost')) {
    const env = readFileSync(new URL('../.env', import.meta.url), 'utf8');
    const key = /^GOOGLE_STREET_KEY=(\S+)/m.exec(env)[1];
    await page.setRequestInterception(true);
    page.on('request', (request) =>
      request.url().endsWith('/api/earth/street')
        ? request.respond({
            contentType: 'application/json',
            body: JSON.stringify({ key }),
          })
        : request.continue(),
    );
  }
  await page.goto(`${address}?lang=en`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__earth?.street, { timeout: 30_000 });
  await page.evaluate(
    (lat, lon) => {
      const { __earth: earth } = window;
      void earth.goTo({ lat, lon, radiusKm: 0.35, close: true });
      const seen = (window.__walk = {
        pictures: 0,
        blended: 0,
        worst: 0,
        slow: 0,
      });
      let last;
      earth.scene.postRender.addEventListener(() => {
        const shown = Number(document.querySelector('#street').style.opacity);
        const now = performance.now();
        if (!shown || !earth.street.viewer || earth.street.at)
          return void (last = null);
        seen.pictures += 1;
        if (last && now - last > 100) seen.slow += 1;
        last = now;
        if (shown === 1) return;
        const { heading, pitch } = earth.street.viewer.getPov();
        const { camera } = earth.scene;
        const off = (a, b) =>
          Math.abs(((a - (b * 180) / Math.PI + 540) % 360) - 180);
        seen.blended += 1;
        seen.worst = Math.max(
          seen.worst,
          off(heading, camera.heading),
          off(pitch, camera.pitch),
        );
      });
    },
    lat,
    lon,
  );
  await wait(14_000);
  const began = Date.now();
  await page.click('#walk');
  const at = () => page.evaluate(() => window.__earth.street.at);
  await page.waitForFunction(() => window.__earth.street.at, {
    timeout: 25_000,
  });
  const landing = (Date.now() - began) / 1000;
  const start = await at();
  await wait(1000);
  await page.keyboard.down('KeyW');
  await wait(6000);
  await page.keyboard.up('KeyW');
  await wait(900);
  const end = await at();
  await page.click('#leave');
  await wait(6000);
  const { seen, up } = await page.evaluate(() => ({
    seen: window.__walk,
    up: window.__earth.center(),
  }));
  const walked = metres(start, end);
  const apart = metres(end, up);
  const good =
    metres(start, { lat, lon }) < 150 &&
    walked > 25 &&
    apart < 150 &&
    seen.blended > 10 &&
    seen.worst < 1.5;
  console.log(
    `${good ? 'ok' : 'FAILED'}: on the street after ${landing.toFixed(1)} s, both views within ${seen.worst.toFixed(2)} degrees in ${seen.blended} blended pictures (${seen.slow} of ${seen.pictures} slower than 100 ms), walked ${Math.round(walked)} m in 6 s, back up ${Math.round(apart)} m from there`,
  );
  process.exitCode = good ? 0 : 1;
} finally {
  clearTimeout(limit);
  await browser.close();
}
