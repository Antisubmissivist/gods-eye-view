/**
 * The globe itself: one light scene, drawn only when something changes.
 *
 * The classic cockpit compiles dozens of GPU programs, uploads a star box and
 * loads Google's city models before its first picture, which froze the page for
 * about twelve seconds. This scene starts with two images of the Earth and one
 * sprite program. Detail is added when the visitor moves close enough to see it.
 */
import * as Cesium from 'cesium';
import { createEsriImagery } from '../../src/maps/imagery.js';
import { createGoogleIonTileset } from '../../src/maps/google3d.js';
import { installTrackpadPinchZoom } from '../../src/app/viewer.js';

const DETAIL_BELOW = 2_600_000;
const CITY_BELOW = 120_000;
const CITY_ABOVE = 200_000;
/** Sharp on small screens without drawing more than this many pixels. */
const PIXELS = 1_600_000;
const still = matchMedia('(prefers-reduced-motion: reduce)');

const texture = (name) =>
  Cesium.SingleTileImageryProvider.fromUrl(
    `${import.meta.env.BASE_URL}textures/${name}.webp`,
    { credit: new Cesium.Credit('NASA Earth Observatory') },
  );

const EARTH = 6_378_137;
/** How much of the smaller side the whole Earth fills. */
const FILL = 0.84;

/** Your own side of the Earth, guessed from the clock; no lookup needed. */
function homeView(canvas, camera) {
  const lon = (-new Date().getTimezoneOffset() / 60) * 15;
  const { clientWidth: width, clientHeight: height } = canvas;
  const focal = Math.max(width, height) / 2 / Math.tan(camera.frustum.fov / 2);
  const radius = (Math.min(width, height) * FILL) / 2;
  const distance = EARTH * Math.hypot(1, focal / radius);
  return Cesium.Cartesian3.fromDegrees(lon, 18, distance - EARTH);
}

export async function createGlobe({ container, creditContainer, onMove }) {
  const day = texture('day');
  const night = texture('night');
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
  const { scene, camera } = widget;
  const { globe } = scene;
  // Cesium's own error box covers the page; the caller shows a plain notice.
  scene.rethrowRenderErrors = false;
  scene.backgroundColor = Cesium.Color.fromCssColorString('#05070a');
  scene.sun = undefined;
  scene.moon = undefined;
  scene.fog.enabled = false;
  scene.skyAtmosphere.saturationShift = -0.1;
  globe.baseColor = Cesium.Color.fromCssColorString('#0a1017');
  globe.enableLighting = true;
  // The haze on the ground also hides city lights, so only the rim has air.
  globe.showGroundAtmosphere = false;
  // Measured from the centre of the Earth: night from afar, full light close up.
  globe.lightingFadeOutDistance = EARTH + DETAIL_BELOW * 0.6;
  globe.lightingFadeInDistance = EARTH + DETAIL_BELOW * 2;
  let buildings = null;
  const sharpen = () => {
    const { clientWidth, clientHeight } = container;
    const room = Math.sqrt(PIXELS / Math.max(1, clientWidth * clientHeight));
    widget.resolutionScale = buildings?.show
      ? 1
      : Math.max(1, Math.min(devicePixelRatio, room));
  };
  sharpen();
  addEventListener('resize', sharpen);
  const unpinch = installTrackpadPinchZoom(widget);
  scene.screenSpaceCameraController.minimumZoomDistance = 150;
  scene.screenSpaceCameraController.maximumZoomDistance = 40_000_000;
  camera.percentageChanged = 0.05;
  camera.setView({ destination: homeView(widget.canvas, camera) });

  const [dayImage, nightImage] = await Promise.all([day, night]);
  const dayLayer = globe.imageryLayers.addImageryProvider(dayImage);
  dayLayer.saturation = 0.85;
  const nightLayer = globe.imageryLayers.addImageryProvider(nightImage);
  nightLayer.dayAlpha = 0;
  // Let a little land through, so a dark continent keeps its outline.
  nightLayer.nightAlpha = 0.82;
  nightLayer.brightness = 3.2;

  const height = () => camera.positionCartographic.height;
  const draw = () => scene.requestRender();
  let detail = null;
  let buildingsPending = null;

  async function addDetail() {
    detail = 'loading';
    try {
      detail = globe.imageryLayers.addImageryProvider(
        await createEsriImagery(),
        1,
      );
      onCamera();
    } catch (error) {
      console.warn('[globe] close-up imagery:', error?.message || error);
      detail = null;
    }
  }

  function onCamera() {
    const h = height();
    if (h < DETAIL_BELOW && !detail) void addDetail();
    nightLayer.alpha = Cesium.Math.clamp(h / DETAIL_BELOW - 0.6, 0, 1);
    if (detail?.alpha !== undefined) {
      const closeness = Cesium.Math.clamp(
        (DETAIL_BELOW - h) / (DETAIL_BELOW * 0.45),
        0,
        1,
      );
      detail.alpha = closeness;
      detail.show = closeness > 0;
    }
    if (buildings?.show && h > CITY_ABOVE) {
      buildings.show = false;
      globe.show = true;
      sharpen();
    }
    onMove?.({ height: h, cityPossible: h < CITY_BELOW && !buildings?.show });
    draw();
  }
  camera.changed.addEventListener(onCamera);
  camera.moveEnd.addEventListener(onCamera);

  function goTo({ lat, lon, radiusKm }, seconds = 2.4) {
    camera.cancelFlight();
    const sphere = new Cesium.BoundingSphere(
      Cesium.Cartesian3.fromDegrees(lon, lat),
      radiusKm * 1000,
    );
    const { fov } = camera.frustum;
    const range = Math.min(
      (radiusKm * 1000 * 1.15) / Math.sin(fov / 2),
      20_000_000,
    );
    camera.flyToBoundingSphere(sphere, {
      duration: still.matches ? 0 : seconds,
      offset: new Cesium.HeadingPitchRange(0, -Cesium.Math.PI_OVER_TWO, range),
    });
  }

  return {
    widget,
    scene,
    draw,
    goTo,
    height,
    center() {
      const { latitude, longitude } = camera.positionCartographic;
      return {
        lat: Cesium.Math.toDegrees(latitude),
        lon: Cesium.Math.toDegrees(longitude),
      };
    },
    home() {
      camera.cancelFlight();
      camera.flyTo({
        destination: homeView(widget.canvas, camera),
        duration: still.matches ? 0 : 1.8,
      });
    },
    zoom(factor) {
      const h = height();
      const { latitude, longitude } = camera.positionCartographic;
      camera.flyTo({
        destination: Cesium.Cartesian3.fromRadians(
          longitude,
          latitude,
          Cesium.Math.clamp(h * factor, 400, 30_000_000),
        ),
        orientation: {
          heading: camera.heading,
          pitch: camera.pitch,
          roll: 0,
        },
        duration: still.matches ? 0 : 0.5,
      });
    },
    /** Google's buildings cost a monthly quota, so they load only on request. */
    async showBuildings() {
      buildingsPending ||= createGoogleIonTileset(
        Cesium,
        import.meta.env.CESIUM_ION_TOKEN,
      ).catch((error) => {
        buildingsPending = null;
        throw error;
      });
      const tileset = await buildingsPending;
      if (!buildings) {
        buildings = tileset;
        buildings.cacheBytes = 384 * 1024 * 1024;
        buildings.maximumCacheOverflowBytes = 128 * 1024 * 1024;
        buildings.maximumScreenSpaceError = 20;
        buildings.dynamicScreenSpaceError = true;
        scene.primitives.add(buildings);
      }
      buildings.show = true;
      sharpen();
      const { latitude, longitude } = camera.positionCartographic;
      camera.flyToBoundingSphere(
        new Cesium.BoundingSphere(
          Cesium.Cartesian3.fromRadians(longitude, latitude),
          300,
        ),
        {
          duration: still.matches ? 0 : 3,
          offset: new Cesium.HeadingPitchRange(
            camera.heading,
            Cesium.Math.toRadians(-32),
            1900,
          ),
          complete: () => {
            globe.show = false;
            draw();
          },
        },
      );
    },
    destroy() {
      unpinch();
      removeEventListener('resize', sharpen);
      widget.destroy();
    },
  };
}
