/**
 * Drags with the right button like a visitor. Close to the ground it must turn
 * the map around the spot in the middle, without moving or zooming; up and down
 * must only tilt; the compass must bring north back. The left button must still
 * slide the map, and from space the right button slides the planet.
 *
 *   node scripts/turn-check.mjs [address]
 */
import puppeteer from 'puppeteer-core';

const address = process.argv[2] ?? 'https://antist.ai/gods-eye/';
const browser = await puppeteer.launch({
  channel: 'chrome',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=d3d11'],
  defaultViewport: { width: 1440, height: 900 },
});
const limit = setTimeout(() => {
  console.error('turn-check: no result after 80 seconds');
  browser.process().kill();
  process.exit(1);
}, 80_000);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let bad = 0;
const check = (name, good, seen) => {
  if (!good) bad += 1;
  console.log(`${good ? 'ok' : 'FAILED'}: ${name} (${seen})`);
};

try {
  const page = await browser.newPage();
  await page.goto(`${address}?lang=en`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__earth, { timeout: 30_000 });
  await wait(800);
  const state = () =>
    page.evaluate(() => {
      const { rig, scene } = window.__earth;
      const spot = rig.aimed() ?? rig.looking();
      const { Cartesian3 } = window.Cesium;
      const at = Cartesian3.fromRadians(
        spot.lon,
        spot.lat,
        rig.groundAt(spot.lat, spot.lon) ?? 0,
      );
      return {
        lat: spot.lat * 6_371_000,
        lon: spot.lon * 6_371_000 * Math.cos(spot.lat),
        range: Cartesian3.distance(at, scene.camera.positionWC),
        heading: (scene.camera.heading * 180) / Math.PI,
        pitch: (scene.camera.pitch * 180) / Math.PI,
        place: { ...scene.camera.positionWC },
        direction: { ...scene.camera.directionWC },
        north: !document.querySelector('#north').hidden,
      };
    });
  const drag = async (button, dx, dy) => {
    await page.mouse.move(700, 400);
    await page.mouse.down({ button });
    await page.mouse.move(700 + dx, 400 + dy, { steps: 15 });
    await page.mouse.up({ button });
    await wait(900);
  };
  const turned = (a, b) => ((b.heading - a.heading + 540) % 360) - 180;
  const moved = (a, b) => Math.hypot(b.lat - a.lat, b.lon - a.lon) / a.range;

  const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  const space = await state();
  await drag('right', 150, 0);
  const slid = await state();
  check(
    'from space the right button slides the planet',
    apart(slid.direction, space.direction) < 1e-6 &&
      apart(slid.place, space.place) > 100_000,
    `${Math.round(apart(slid.place, space.place) / 1000)} km, same direction`,
  );

  await page.evaluate(() =>
    window.__earth.goTo({
      lat: 35.6595,
      lon: 139.7005,
      radiusKm: 0.5,
      tilt: true,
    }),
  );
  await wait(1500);
  const a = await state();
  check(
    'no compass while north is up',
    !a.north,
    `heading ${a.heading.toFixed(1)}`,
  );
  await drag('right', 260, 3);
  const b = await state();
  check(
    'a right drag turns the camera left',
    Math.abs(turned(a, b) + 89) < 6,
    `${turned(a, b).toFixed(1)} degrees`,
  );
  check(
    'the middle stays where it is',
    moved(a, b) < 0.03,
    `${(moved(a, b) * 100).toFixed(1)}% of the distance`,
  );
  check(
    'distance and tilt stay',
    Math.abs(b.range / a.range - 1) < 0.03 && Math.abs(b.pitch - a.pitch) < 1,
    `range x${(b.range / a.range).toFixed(3)}, pitch ${a.pitch.toFixed(1)} to ${b.pitch.toFixed(1)}`,
  );
  check('the compass appears', b.north, String(b.north));
  await drag('right', 4, 60);
  const c = await state();
  check(
    'a drag downwards tilts the camera up',
    c.pitch > b.pitch + 8 && Math.abs(turned(b, c)) < 1,
    `pitch ${b.pitch.toFixed(1)} to ${c.pitch.toFixed(1)}, turned ${turned(b, c).toFixed(1)}`,
  );
  await drag('right', 0, 380);
  const d = await state();
  check(
    'it never tilts below the horizon',
    d.pitch < -9,
    `pitch ${d.pitch.toFixed(1)}`,
  );
  await page.click('#north');
  await page
    .waitForFunction(() => document.querySelector('#north').hidden, {
      timeout: 6000,
    })
    .catch(() => {});
  await wait(500);
  const e = await state();
  check(
    'the compass brings north back and goes away',
    Math.min(e.heading, 360 - e.heading) < 1 && !e.north,
    `heading ${e.heading.toFixed(2)}`,
  );
  await drag('left', 200, 0);
  const f = await state();
  check(
    'the left button still slides the map',
    moved(e, f) > 0.03 && Math.abs(turned(e, f)) < 2,
    `${(moved(e, f) * 100).toFixed(1)}% of the distance`,
  );
  process.exitCode = bad ? 1 : 0;
} finally {
  clearTimeout(limit);
  await browser.close();
}
