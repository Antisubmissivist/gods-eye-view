/**
 * The scene: one planet, one camera operator, drawn only when it changes.
 *
 * The old cockpit compiled dozens of GPU programs before its first picture and
 * froze for about twelve seconds. Keep this scene free of post-processing,
 * star boxes and overlays that are not on screen.
 */
import * as Cesium from 'cesium';
import { lifted } from './path.js';
import { AIR_ANGLE, createRig } from './rig.js';
import { createWorld } from './world.js';

/**
 * Measured on an Iris Xe: with the first setting a dive from space runs at 43
 * frames a second and lands at 58; with more pixels or finer pieces, 30 and 24.
 * `pixels` is the most the scene may draw, `error` how coarse a piece may be.
 * A full window is a third larger than the globe beside the words; `least`
 * lets it be drawn a little coarser, so that it moves just as smoothly.
 */
const LIGHT = { pixels: 1_000_000, least: 0.85, error: 24, downloads: 14 };
const STRONG = { pixels: 2_600_000, least: 1, error: 16, downloads: 24 };

function chooseQuality(context) {
  const info = context._gl.getExtension('WEBGL_debug_renderer_info');
  const name = info
    ? String(context._gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    : '';
  return /nvidia|geforce|rtx|radeon (rx|pro)|apple m/i.test(name)
    ? STRONG
    : LIGHT;
}
const EARTH = 6_378_137;
/** From this far the whole Earth is on screen. */
const WHOLE = 9_000_000;
/** How much of the smaller side the whole Earth fills. */
const FILL = 0.84;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const { toDegrees, toRadians, clamp } = Cesium.Math;

/** Your own side of the Earth, guessed from the clock; no lookup needed. */
function homeView(canvas, { edge }) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const focal = Math.max(width, height) / 2 / Math.tan(AIR_ANGLE / 2);
  // The question box may lie over the lower edge; the Earth ends above it.
  const radius =
    Math.min(Math.min(width, height) * FILL, height - 2 * edge - 24) / 2;
  return {
    lat: 18,
    lon: (-new Date().getTimezoneOffset() / 60) * 15,
    range: EARTH * Math.hypot(1, focal / radius) - EARTH,
    heading: 0,
    pitch: -90,
  };
}

export async function createGlobe({
  container,
  creditContainer,
  free,
  onMove,
}) {
  const widget = new Cesium.CesiumWidget(container, {
    baseLayer: false,
    skyBox: false,
    scene3DOnly: true,
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    orderIndependentTranslucency: false,
    msaaSamples: 2,
    creditContainer,
    contextOptions: { webgl: { powerPreference: 'high-performance' } },
  });
  const { scene, camera, canvas } = widget;
  // Cesium's own error box covers the page; the caller shows a plain notice.
  scene.rethrowRenderErrors = false;
  scene.backgroundColor = Cesium.Color.fromCssColorString('#05070a');
  scene.sun = undefined;
  scene.moon = undefined;
  scene.fog.enabled = false;
  // Air glows only where the sun is; otherwise night has a white outline.
  scene.atmosphere.lighting = Cesium.DynamicAtmosphereLightingType.SUNLIGHT;
  scene.skyAtmosphere.atmosphereLightIntensity = 14;
  const quality = chooseQuality(scene.context);
  const sharpen = () => {
    const { clientWidth, clientHeight } = container;
    const room = Math.sqrt(
      quality.pixels / Math.max(1, clientWidth * clientHeight),
    );
    widget.resolutionScale = clamp(
      room,
      quality.least,
      Math.max(1, devicePixelRatio),
    );
  };
  sharpen();
  addEventListener('resize', sharpen);
  const controller = scene.screenSpaceCameraController;
  controller.minimumZoomDistance = 80;
  controller.maximumZoomDistance = 40_000_000;
  camera.percentageChanged = 0.05;
  const start = homeView(canvas, free);
  camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(
      start.lon,
      start.lat,
      start.range,
    ),
  });

  const world = await createWorld(scene, quality);
  const height = () => camera.positionCartographic.height;
  const draw = () => scene.requestRender();
  const rig = createRig({ widget, world, still: () => still.matches });

  /** How many pixels wide one radian is in the middle of the screen. */
  const focal = () =>
    Math.max(canvas.clientWidth, canvas.clientHeight) /
    2 /
    Math.tan(AIR_ANGLE / 2);

  function onCamera() {
    world.onHeight(height());
    world.setView(rig.looking().range, 0);
    onMove?.({ height: height() });
    draw();
  }
  camera.changed.addEventListener(onCamera);
  camera.moveEnd.addEventListener(onCamera);
  onCamera();

  return {
    widget,
    scene,
    world,
    rig,
    strong: quality === STRONG,
    draw,
    height,
    /** Show an area from above, or a spot from a low, tilted camera. */
    goTo({ lat, lon, radiusKm, close, tilt }) {
      const pitch = toRadians(close ? -34 : tilt ? -48 : -90);
      const metres = radiusKm * 1000;
      // Where an answer covers the lower part, step back until most of the
      // area fits into what is left above it.
      const room = free.up
        ? (metres * 0.75 * -Math.sin(pitch) * focal()) / free.half
        : 0;
      const range = Math.min(
        Math.max((metres * 1.15) / Math.sin(AIR_ANGLE / 2), room),
        20_000_000,
      );
      const view = lifted(
        {
          lat: toRadians(lat),
          lon: toRadians(lon),
          range: close ? Math.max(range, 700) : range,
          pitch,
          heading: 0,
        },
        free.up,
        focal(),
      );
      return rig.flyTo({
        lat: toDegrees(view.lat),
        lon: toDegrees(view.lon),
        range: view.range,
        pitch: toDegrees(view.pitch),
        heading: 0,
      });
    },
    /** Tell which part of the globe is not covered (see layout.js). */
    setFree(view) {
      free = view;
    },
    /** Change the size of the globe's box without a stretched or empty frame. */
    reshape(change) {
      const before = focal();
      change();
      sharpen();
      widget.resize();
      rig.rescale(focal() / before);
      onCamera();
      widget.render();
      // The whole Earth should fit again; anything closer keeps its size.
      const now = rig.looking();
      if (now.range > WHOLE && !rig.moving)
        void rig.flyTo(
          {
            ...homeView(canvas, free),
            lat: toDegrees(now.lat),
            lon: toDegrees(now.lon),
          },
          { seconds: 0.6 },
        );
    },
    home: () => rig.flyTo(homeView(canvas, free), { seconds: 3 }),
    center() {
      const { lat, lon } = rig.looking();
      return { lat: toDegrees(lat), lon: toDegrees(lon) };
    },
    /** Where the middle of the screen really touches the ground. */
    aimed() {
      const spot = rig.aimed() ?? rig.looking();
      return { lat: toDegrees(spot.lat), lon: toDegrees(spot.lon) };
    },
    zoom(factor) {
      const now = rig.looking();
      return rig.flyTo(
        {
          lat: toDegrees(now.lat),
          lon: toDegrees(now.lon),
          range: clamp(now.range * factor, 250, 30_000_000),
          heading: toDegrees(now.heading),
          pitch: toDegrees(Math.min(now.pitch, toRadians(-15))),
        },
        { seconds: 0.9 },
      );
    },
    destroy() {
      rig.destroy();
      removeEventListener('resize', sharpen);
      widget.destroy();
    },
  };
}
