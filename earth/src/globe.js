/**
 * The scene: one planet, one camera operator, drawn only when it changes.
 *
 * The old cockpit compiled dozens of GPU programs before its first picture and
 * froze for about twelve seconds. Keep this scene free of post-processing,
 * star boxes and overlays that are not on screen.
 */
import * as Cesium from 'cesium';
import { createCosmos } from './cosmos.js';
import { lifted } from './path.js';
import { AIR_ANGLE, createRig } from './rig.js';
import { createWorld } from './world.js';

const MB = 1024 * 1024;

/**
 * Hardware quality tiers.
 *
 * Mobile WebKit (iOS Jetsam) kills tabs past ~500 MB unified CPU+GPU memory, so
 * phones get a tight 192 MB tileset cap, 1x MSAA, dynamic horizon SSE, and
 * capped resolutionScale (~1.75x) while keeping streets sharp and crash-free.
 * Desktop keeps full 4x MSAA, crisp static SSE, and a large revisit cache.
 */
export const QUALITY = {
  mobile: {
    tier: 'mobile',
    pixels: 850_000,
    least: 0.75,
    maxScale: 1.65,
    msaa: 1,
    error: 18,
    dynamicSse: true,
    dynamicFactor: 5.0,
    cullWhileMoving: true,
    preload: false,
    downloads: 10,
    maxRequests: 24,
    cacheBytes: 128 * MB,
    overflowBytes: 32 * MB,
  },
  light: {
    tier: 'light',
    pixels: 1_250_000,
    least: 0.85,
    maxScale: 1.5,
    msaa: 2,
    error: 15,
    dynamicSse: true,
    dynamicFactor: 2.4,
    cullWhileMoving: false,
    preload: true,
    downloads: 16,
    maxRequests: 48,
    cacheBytes: 512 * MB,
    overflowBytes: 256 * MB,
  },
  strong: {
    tier: 'strong',
    pixels: 2_600_000,
    least: 1,
    maxScale: 2,
    msaa: 2,
    error: 10,
    dynamicSse: true,
    dynamicFactor: 2.0,
    cullWhileMoving: false,
    preload: true,
    downloads: 24,
    maxRequests: 64,
    cacheBytes: 1024 * MB,
    overflowBytes: 384 * MB,
  },
};

/** Detect phones and touch tablets where WebKit/Android enforce strict RAM caps. */
export function isMobileDevice(env = globalThis) {
  const ua = String(env.navigator?.userAgent || '');
  if (/iPhone|iPad|iPod|Android|Mobi/i.test(ua)) return true;
  // iPadOS Safari reports a Mac UA with multi-touch support.
  if (/Macintosh/i.test(ua) && (env.navigator?.maxTouchPoints || 0) > 1)
    return true;
  const coarse =
    typeof env.matchMedia === 'function' &&
    env.matchMedia('(pointer: coarse)').matches;
  const small =
    Math.min(env.screen?.width || 9999, env.screen?.height || 9999) <= 900;
  return Boolean(coarse && small);
}

/** Pick quality tier from GPU renderer string and mobile flag. */
export function pickQuality({ renderer = '', mobile = false } = {}) {
  if (mobile) return QUALITY.mobile;
  return /nvidia|geforce|rtx|radeon (rx|pro)|apple m/i.test(renderer)
    ? QUALITY.strong
    : QUALITY.light;
}

function chooseQuality(context, mobile) {
  if (mobile) return QUALITY.mobile;
  const info = context._gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = info
    ? String(context._gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
    : '';
  return pickQuality({ renderer, mobile: false });
}
const EARTH = 6_378_137;
/** From this far the whole Earth is on screen. */
const WHOLE = 9_000_000;
/** How much of the smaller side the whole Earth fills. */
const FILL = 0.84;
const still =
  typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };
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
  const mobile = isMobileDevice();
  const widget = new Cesium.CesiumWidget(container, {
    baseLayer: false,
    skyBox: false,
    scene3DOnly: true,
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    orderIndependentTranslucency: false,
    msaaSamples: mobile ? QUALITY.mobile.msaa : 2,
    creditContainer,
    contextOptions: {
      webgl: { powerPreference: mobile ? 'default' : 'high-performance' },
    },
  });
  const { scene, camera, canvas } = widget;
  // Cesium's own error box covers the page; the caller shows a plain notice.
  scene.rethrowRenderErrors = false;
  scene.backgroundColor = Cesium.Color.fromCssColorString('#030508');
  scene.fog.enabled = false;
  // Air glows only where the sun is; otherwise night has a white outline.
  scene.atmosphere.lighting = Cesium.DynamicAtmosphereLightingType.SUNLIGHT;
  scene.skyAtmosphere.atmosphereLightIntensity = 14;
  const quality = chooseQuality(scene.context, mobile);
  scene.msaaSamples = quality.msaa;
  const draw = () => scene.requestRender();
  const cosmos = createCosmos({ scene, mobile, draw });
  const sharpen = () => {
    const { clientWidth, clientHeight } = container;
    const room = Math.sqrt(
      quality.pixels / Math.max(1, clientWidth * clientHeight),
    );
    const maxScale = Math.min(quality.maxScale, Math.max(1, devicePixelRatio));
    widget.resolutionScale = clamp(room, quality.least, maxScale);
  };
  sharpen();
  addEventListener('resize', sharpen);
  const onContextLost = (event) => {
    event.preventDefault();
    console.warn('[globe] WebGL context lost; waiting for restore');
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  const controller = scene.screenSpaceCameraController;
  controller.minimumZoomDistance = 80;
  controller.maximumZoomDistance = 90_000_000;
  camera.percentageChanged = 0.05;
  const start = homeView(canvas, free);
  const skipIntro =
    still.matches ||
    (typeof location !== 'undefined' && /#v=/.test(location.hash));
  // Cinematic deep-space intro: start far out in the starry cosmos and glide
  // smoothly into the full Earth so it emerges seamlessly rather than popping in.
  const introRange = skipIntro
    ? start.range
    : Math.min(72_000_000, start.range * 3.1);
  const introLon = skipIntro ? start.lon : start.lon - 10;
  camera.setView({
    destination: Cesium.Cartesian3.fromDegrees(introLon, start.lat, introRange),
  });

  const world = await createWorld(scene, quality);
  const onVisibility = () => {
    if (document.hidden && mobile) world.tileset?.trimLoadedTiles?.();
  };
  document.addEventListener('visibilitychange', onVisibility);
  const height = () => camera.positionCartographic.height;
  const rig = createRig({ widget, world, still: () => still.matches });

  let introRaf = 0;
  const stopIntro = () => {
    if (!introRaf) return;
    cancelAnimationFrame(introRaf);
    introRaf = 0;
    controller.maximumZoomDistance = 40_000_000;
  };
  if (!skipIntro) {
    const t0 = performance.now();
    const duration = 1350;
    const cancel = () => stopIntro();
    canvas.addEventListener('pointerdown', cancel, { once: true });
    canvas.addEventListener('wheel', cancel, { once: true, passive: true });
    const stepIntro = (now) => {
      if (scene.isDestroyed() || rig.moving || rig.chasing) return stopIntro();
      const u = clamp((now - t0) / duration, 0, 1);
      // Quintic ease-out: glides boldly out of deep space and lands like silk.
      const ease = 1 - (1 - u) ** 5;
      const r = introRange + (start.range - introRange) * ease;
      const lon = introLon + (start.lon - introLon) * ease;
      camera.setView({
        destination: Cesium.Cartesian3.fromDegrees(lon, start.lat, r),
      });
      draw();
      if (u < 1) {
        introRaf = requestAnimationFrame(stepIntro);
      } else {
        stopIntro();
      }
    };
    introRaf = requestAnimationFrame(stepIntro);
  } else {
    controller.maximumZoomDistance = 40_000_000;
  }

  /** How many pixels wide one radian is in the middle of the screen. */
  const focal = () =>
    Math.max(canvas.clientWidth, canvas.clientHeight) /
    2 /
    Math.tan(AIR_ANGLE / 2);

  let moodGrade = 0;
  function onCamera() {
    const h = height();
    world.onHeight(h);
    world.setView(rig.looking().range, 0);
    cosmos.setVisibility(h, moodGrade);
    onMove?.({ height: h });
    draw();
  }
  camera.changed.addEventListener(onCamera);
  camera.moveEnd.addEventListener(onCamera);
  onCamera();

  return {
    widget,
    scene,
    world,
    cosmos,
    rig,
    mobile,
    strong: quality.tier === 'strong',
    draw,
    height,
    setMoodGrade(next) {
      moodGrade = Number(next) || 0;
      cosmos.setVisibility(height(), moodGrade);
    },
    /** Show an area from above, or a spot from a low, tilted camera. */
    goTo({ lat, lon, radiusKm, close, tilt }) {
      stopIntro();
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
          range: close ? Math.max(range, 340) : range,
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
      stopIntro();
      cosmos.destroy();
      rig.destroy();
      removeEventListener('resize', sharpen);
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      widget.destroy();
    },
  };
}
