/**
 * Clicks "ride along" like a visitor and watches the camera in every picture.
 * Fails if it ever jumps: one picture may not move it by more than 0.3 of its
 * distance to the aircraft (the version with the cut scored 13).
 *
 *   node scripts/ride-check.mjs [address]
 */
import puppeteer from 'puppeteer-core';

const address = process.argv[2] ?? 'https://antist.ai/gods-eye/';
const MOST = 0.3;
const browser = await puppeteer.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'],
  defaultViewport: { width: 1440, height: 900 },
});
const limit = setTimeout(() => {
  console.error('ride-check: no result after 90 seconds');
  browser.process().kill();
  process.exit(1);
}, 90_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  const page = await browser.newPage();
  await page.goto(`${address}?lang=en`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__earth, { timeout: 30_000 });
  await page.evaluate(() => {
    document.querySelector('#question').value =
      'How many planes are over Tokyo, and where is the highest one going?';
    document.querySelector('#ask').requestSubmit();
  });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('#talk button')].some(
        (button) => button.textContent === 'Ride along',
      ),
    { timeout: 30_000 },
  );
  await wait(9000);
  await page.evaluate(() => {
    const { Cesium, __earth: earth } = window;
    const { Cartesian3 } = Cesium;
    const seen = (window.__ride = { pictures: 0, worst: 0, far: null });
    const choose = earth.actors.choose;
    let id;
    let before;
    earth.actors.choose = (next) => choose((id = next));
    earth.scene.postRender.addEventListener(() => {
      const craft = id && earth.actors.find(id);
      if (!craft) return;
      // Where the camera is, seen from the aircraft.
      const at = Cartesian3.subtract(
        earth.scene.camera.positionWC,
        Cartesian3.fromDegrees(craft.lon, craft.lat, craft.altitudeM),
        new Cartesian3(),
      );
      const far = Cartesian3.magnitude(at);
      if (before) {
        const near = Math.min(far, Cartesian3.magnitude(before));
        const step = Cartesian3.distance(at, before) / near;
        seen.worst = Math.max(seen.worst, step);
        seen.pictures += 1;
      }
      seen.far = far;
      before = at;
    });
    [...document.querySelectorAll('#talk button')]
      .find((button) => button.textContent === 'Ride along')
      .click();
  });
  await wait(14_000);
  const { pictures, worst, far } = await page.evaluate(() => window.__ride);
  const good = pictures > 100 && worst <= MOST && far < 400;
  console.log(
    `${good ? 'ok' : 'FAILED'}: ${pictures} pictures, largest step ${worst.toFixed(3)} of the distance, ends ${Math.round(far)} m behind the aircraft`,
  );
  process.exitCode = good ? 0 : 1;
} finally {
  clearTimeout(limit);
  await browser.close();
}
