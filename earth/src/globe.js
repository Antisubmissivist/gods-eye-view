/**
 * The scene: one planet, one camera operator, drawn only when it changes.
 *
 * The old cockpit compiled dozens of GPU programs before its first picture and
 * froze for about twelve seconds. Keep this scene free of post-processing,
 * star boxes and overlays that are not on screen.
 */
import * as Cesium from 'cesium';
import { AIR_ANGLE, createRig } from './rig.js';
import { createWorld } from './world.js';

/**
 * Measured on an Iris Xe: with the first setting a dive from space runs at 43
 * frames a second and lands at 58; with more pixels or finer pieces, 30 and 24.
 * `pixels` is the most the scene may draw, `error` how coarse a piece may be.
 */
const LIGHT = { pixels: 1_000_000, error: 24, downloads: 14 };
const STRONG = { pixels: 2_600_000, error: 16, downloads: 24 };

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
/** How much of the smaller side the whole Earth fills. */
const FILL = 0.84;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const { toDegrees, toRadians, clamp } = Cesium.Math;

/** Your own side of the Earth, guessed from the clock; no lookup needed. */
function homeView(canvas) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const focal = Math.max(width, height) / 2 / Math.tan(AIR_ANGLE / 2);
  const radius = (Math.min(width, height) * FILL) / 2;
  return {
    lat: 18,
    lon: (-new Date().getTimezoneOffset() / 60) * 15,
    range: EARTH * Math.hypot(1, focal / radius) - EARTH,
    heading: 0,
    pitch: -90,
  };
}

export async function createGlobe({ container, creditContainer, onMove }) {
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
    widget.resolutionScale = clamp(devicePixelRatio, 1, Math.max(1, room));
  };
  sharpen();
  addEventListener('resize', sharpen);
  const controller = scene.screenSpaceCameraController;
  controller.minimumZoomDistance = 80;
  controller.maximumZoomDistance = 40_000_000;
  camera.percentageChanged = 0.05;
  const start = homeView(canvas);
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
      const range = Math.min(
        (radiusKm * 1000 * 1.15) / Math.sin(AIR_ANGLE / 2),
        20_000_000,
      );
      return rig.flyTo(
        close
          ? { lat, lon, range: Math.max(range, 700), pitch: -34, heading: 0 }
          : { lat, lon, range, pitch: tilt ? -48 : -90 },
      );
    },
    home: () => rig.flyTo(homeView(canvas), { seconds: 3 }),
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
