/**
 * Real-browser verification for the living-world features:
 *  - Live 3D trains + cab view around Tokyo Station
 *  - First-person free roam (WASD movement without sinking)
 *  - Rainy night mood + ambient traffic + unobscured Google/Cesium credits
 *
 *   node scripts/living-check.mjs [address] [screenshot-path]
 */
import puppeteer from 'puppeteer-core';

const address = process.argv[2] ?? 'https://antist.ai/gods-eye/';
const shotPath = process.argv[3] ?? null;

const browser = await puppeteer.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'],
  defaultViewport: { width: 1440, height: 900 },
});
const limit = setTimeout(() => {
  console.error('living-check: timed out after 90 s');
  browser.process().kill();
  process.exit(1);
}, 90_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const errors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  await page.goto(`${address}?lang=zh`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__earth?.trains && window.__earth?.roam, {
    timeout: 30_000,
  });

  // 1. Fly low over Tokyo Station so trains, traffic and weather all activate.
  await page.evaluate(async () => {
    await window.__earth.rig.flyTo(
      { lat: 35.6812, lon: 139.7671, range: 650, heading: 25, pitch: -28 },
      { seconds: 1.5 },
    );
    await Promise.all([
      window.__earth.trains.refresh({ force: true }),
      window.__earth.traffic.refresh({ force: true }),
    ]);
  });
  await wait(4500);

  const counts = await page.evaluate(() => ({
    trains: window.__earth.trains.count(),
    traffic: window.__earth.traffic.count(),
    world: window.__earth.world.kind,
  }));

  // 2. Test mood cycling (rainy_night) + check credits are visible and unobstructed.
  await page.evaluate(() => window.__earth.atmosphere.setMode('rainy_night'));
  await wait(800);
  if (shotPath) await page.screenshot({ path: shotPath });

  const creditsOk = await page.evaluate(() => {
    const el = document.querySelector('#credits');
    const r = el?.getBoundingClientRect();
    return Boolean(r && r.width > 40 && r.height > 10 && r.bottom <= innerHeight);
  });

  // 3. Test free FPS roam: drag right (heading decreases), drag down (pitch increases), hold KeyW.
  await page.evaluate(() => window.__earth.atmosphere.setMode('sunset'));
  const before = await page.evaluate(async () => {
    await window.__earth.roam.enter();
    return window.__earth.roam.at;
  });
  await page.mouse.move(720, 450);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(820, 450, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await wait(120);
  const afterRight = await page.evaluate(() => window.__earth.roam.at);
  const rightTurn = ((afterRight.heading - before.heading + 540) % 360) - 180;

  await page.mouse.move(720, 400);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(720, 500, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await wait(120);
  const afterDown = await page.evaluate(() => window.__earth.roam.at);
  const downTilt = afterDown.pitch - afterRight.pitch;

  await page.keyboard.down('KeyW');
  await wait(900);
  await page.keyboard.up('KeyW');
  const after = await page.evaluate(() => {
    const spot = window.__earth.roam.at;
    window.__earth.roam.leave();
    return spot;
  });

  // 4. Test Japan PLATEAU semantic 3D buildings layer activation.
  const plateauOn = await page.evaluate(async () => {
    await window.__earth.plateau.set(true);
    return window.__earth.plateau.isOn();
  });
  await wait(2000);
  if (shotPath) await page.screenshot({ path: shotPath });

  const movedM =
    before && after
      ? Math.hypot(
          (after.lat - before.lat) * 111_200,
          (after.lon - before.lon) *
            111_200 *
            Math.cos((before.lat * Math.PI) / 180),
        )
      : 0;

  console.log(
    JSON.stringify(
      {
        counts,
        creditsOk,
        plateauOn,
        before,
        rightTurn: Number(rightTurn.toFixed(1)),
        downTilt: Number(downTilt.toFixed(1)),
        after,
        movedM: Math.round(movedM),
        errors,
      },
      null,
      2,
    ),
  );

  const ok =
    counts.trains.all > 0 &&
    counts.traffic > 0 &&
    creditsOk &&
    plateauOn &&
    rightTurn < -5 &&
    downTilt > 5 &&
    movedM > 10 &&
    errors.length === 0;
  process.exitCode = ok ? 0 : 1;
} finally {
  clearTimeout(limit);
  await browser.close();
}
