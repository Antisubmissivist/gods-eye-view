/**
 * The Earth model: one continuous 3D surface from space down to the street.
 *
 * Google's Photorealistic 3D Tiles are the whole planet, not only its cities,
 * so nothing is swapped on the way down. The real night, with its city lights,
 * is painted on the same surface from afar and fades into daylight on approach.
 *
 * Google allows a limited number of openings a month. When it refuses, a plain
 * globe with Esri imagery takes its place, and the page says so.
 */
import * as Cesium from 'cesium';
import { createEsriImagery } from '../../src/maps/imagery.js';
import { createGoogleIonTileset } from '../../src/maps/google3d.js';

const MB = 1024 * 1024;
const { clamp } = Cesium.Math;
const textureUrl = (name) => `${import.meta.env.BASE_URL}textures/${name}.webp`;

/** Night above this height is complete; below the second, it is day. */
const NIGHT_FROM = 6_000_000;
const DAY_UNDER = 1_200_000;

/** Earthquakes and tsunami alerts the ground can show at once. */
const EVENTS = 64;

/*
 * Waves are part of the ground, so they are there at every distance. Their
 * length follows the camera: a wave of fixed size would be too small to see
 * from space and too large to see from a street. They show where and how
 * strong, not how far the ground really moved.
 */
const WAVES = `
  vec2 wave(float metres, float reach, float phase) {
    float long_ = clamp(u_view * 0.11, 90.0, 260000.0);
    float fade = exp(-pow(metres / reach, 2.0) * 2.2);
    return vec2(sin(6.2831853 * (metres / long_ - u_time * 0.55) + phase), fade);
  }`;

function createGroundShader() {
  const empty = new Cesium.TextureUniform({
    typedArray: new Float32Array(EVENTS * 2 * 4),
    width: EVENTS,
    height: 2,
    pixelFormat: Cesium.PixelFormat.RGBA,
    pixelDatatype: Cesium.PixelDatatype.FLOAT,
    repeat: false,
    minificationFilter: Cesium.TextureMinificationFilter.NEAREST,
    magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST,
  });
  const { UniformType } = Cesium;
  return new Cesium.CustomShader({
    lightingModel: Cesium.LightingModel.UNLIT,
    uniforms: {
      u_lights: {
        type: UniformType.SAMPLER_2D,
        value: new Cesium.TextureUniform({ url: textureUrl('night') }),
      },
      u_events: { type: UniformType.SAMPLER_2D, value: empty },
      u_count: { type: UniformType.INT, value: 0 },
      u_night: { type: UniformType.FLOAT, value: 1 },
      u_grade: { type: UniformType.FLOAT, value: 0 },
      u_wet: { type: UniformType.FLOAT, value: 0 },
      u_view: { type: UniformType.FLOAT, value: 1e7 },
      u_time: { type: UniformType.FLOAT, value: 0 },
    },
    vertexShaderText: `
      ${WAVES}
      void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
        if (u_count == 0) return;
        vec3 p = vsOutput.positionMC;
        vec3 up = p - (czm_inverseModel * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 n = normalize(mat3(czm_model) * up);
        float lift = 0.0;
        for (int i = 0; i < ${EVENTS}; i++) {
          if (i >= u_count) break;
          vec4 where = texelFetch(u_events, ivec2(i, 0), 0);
          vec4 what = texelFetch(u_events, ivec2(i, 1), 0);
          float metres = length(n - where.xyz) * 6371000.0;
          float reach = max(what.x * 3.0, u_view * 0.3);
          if (what.y <= 0.0 || metres > reach * 1.8) continue;
          vec2 w = wave(metres, reach, 0.0);
          lift += w.x * w.y * what.y * clamp(u_view * 0.006, 1.5, 22000.0);
        }
        vsOutput.positionMC = p + normalize(up) * lift;
      }`,
    fragmentShaderText: `
      ${WAVES}
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        vec3 p = fsInput.attributes.positionWC;
        vec3 n = normalize(p);
        float night = u_night * (1.0 - smoothstep(-0.12, 0.12, dot(n, czm_sunDirectionWC)));
        if (night > 0.0) {
          // Maps use the slope of the ground; the planet is slightly flattened.
          float lat = atan(p.z / 0.99330562, length(p.xy));
          vec2 uv = vec2(atan(p.y, p.x) / 6.28318531 + 0.5, lat / 3.14159265 + 0.5);
          vec3 lights = textureLod(u_lights, uv, 0.0).rgb;
          vec3 dark = material.diffuse * 0.05 + lights * lights * 1.9;
          material.diffuse = mix(material.diffuse, dark, night);
        }
        // Low-altitude mood grade: 0 = clear day, 1 = golden sunset, 2 = cyber night.
        if (u_grade > 0.01 && night < 0.95) {
          float low = 1.0 - night;
          float luma = dot(material.diffuse, vec3(0.299, 0.587, 0.114));
          vec3 sunset = material.diffuse * vec3(1.22, 0.80, 0.54) + vec3(0.08, 0.025, 0.0) * luma;
          float windowGlow = smoothstep(0.54, 0.92, luma);
          vec3 nightCity = material.diffuse * vec3(0.11, 0.16, 0.28) + vec3(1.0, 0.74, 0.34) * windowGlow * 0.52;
          vec3 graded = u_grade <= 1.0
            ? mix(material.diffuse, sunset, u_grade)
            : mix(sunset, nightCity, clamp(u_grade - 1.0, 0.0, 1.0));
          if (u_wet > 0.01) {
            graded = mix(graded, graded * vec3(0.84, 0.92, 1.06), u_wet * 0.55);
          }
          material.diffuse = mix(material.diffuse, graded, low);
        }
        for (int i = 0; i < ${EVENTS}; i++) {
          if (i >= u_count) break;
          vec4 where = texelFetch(u_events, ivec2(i, 0), 0);
          vec4 what = texelFetch(u_events, ivec2(i, 1), 0);
          float metres = length(n - where.xyz) * 6371000.0;
          // Crisp, high-resolution pulse rings instead of thick flat discs.
          float reach = max(what.x * 0.65, u_view * (0.007 + 0.015 * where.w));
          float far = what.y > 0.0 ? max(what.x * 2.4, u_view * 0.22) : reach * 1.4;
          if (metres > far * 1.6) continue;
          float ratio = metres / reach;
          float aa = max(fwidth(ratio) * 1.35, 0.012);
          float ring = smoothstep(aa * 2.0, 0.0, abs(ratio - 1.0));
          float innerHalo = exp(-ratio * ratio * 3.8) * 0.28;
          float core = smoothstep(0.14 + aa, 0.03, ratio);
          vec2 w = wave(metres, far, 0.0);
          float crest = pow(max(0.0, w.x), 6.0) * step(0.001, what.y);
          vec3 tint = what.z > 0.5 ? vec3(0.42, 0.86, 1.0) : vec3(1.0, 0.74, 0.34);
          vec3 hotCore = what.z > 0.5 ? vec3(0.85, 0.97, 1.0) : vec3(1.0, 0.94, 0.78);
          float glow = clamp(
            crest * w.y * (0.85 - 0.2 * what.z) +
            (ring * 0.82 + innerHalo + core * 0.95) * (1.0 - what.z),
            0.0,
            1.0
          );
          vec3 markColor = mix(tint, hotCore, core);
          material.diffuse = mix(material.diffuse, markColor, glow * (0.55 + 0.45 * where.w));
        }
      }`,
  });
}

/** Metres from the centre within which people usually feel it, roughly. */
const feltWithin = (magnitude) => 1000 * 10 ** (0.45 * magnitude - 0.4);

async function createGoogleWorld(scene, quality) {
  const tileset = await createGoogleIonTileset(
    Cesium,
    import.meta.env.CESIUM_ION_TOKEN,
  );
  // Keep visited places hot on desktop, while enforcing a strict VRAM ceiling on phones.
  tileset.cacheBytes = quality.cacheBytes ?? 1024 * MB;
  tileset.maximumCacheOverflowBytes = quality.overflowBytes ?? 384 * MB;
  tileset.maximumScreenSpaceError = quality.error;
  tileset.cullRequestsWhileMoving = Boolean(quality.cullWhileMoving);
  tileset.preloadFlightDestinations = quality.preload !== false;
  tileset.preferLeaves = false;
  tileset.foveatedScreenSpaceError = true;
  tileset.foveatedTimeDelay = 0;
  // Dynamic horizon SSE keeps foreground streets sharp while cutting far-horizon
  // triangle bloat so low-altitude panning stays locked at 40-60 fps.
  tileset.dynamicScreenSpaceError = Boolean(quality.dynamicSse);
  if (quality.dynamicSse) {
    tileset.dynamicScreenSpaceErrorDensity = 0.00278;
    tileset.dynamicScreenSpaceErrorFactor = quality.dynamicFactor ?? 2.4;
  }
  // Both of these read data back from the GPU while the camera moves, which
  // stops everything until it has caught up. Together they took 9.6 seconds of
  // a 15-second dive. The pictures already contain their light, and the camera
  // keeps its own distance from the ground (see rig.js).
  tileset.environmentMapManager.enabled = false;
  tileset.enableCollision = false;
  Cesium.RequestScheduler.maximumRequests = quality.maxRequests ?? 64;
  Cesium.RequestScheduler.requestsByServer['tile.googleapis.com:443'] =
    quality.downloads;
  const shader = createGroundShader();
  let events = [];
  let shownKey = null;
  /**
   * Every pixel of the ground looks at every event it is given, so it is given
   * only those this side of the horizon.
   */
  function sendEvents() {
    const { positionWC, positionCartographic } = scene.camera;
    const here = Cesium.Cartesian3.normalize(
      positionWC,
      new Cesium.Cartesian3(),
    );
    const height = Math.max(1, positionCartographic.height);
    const horizon = Math.acos(6_371_000 / (6_371_000 + height));
    // Below 80 km, skip static global quake rings so city streets avoid a
    // 64-iteration per-pixel shader loop; keep only active focused/tsunami waves.
    const lowCity = height < 80_000;
    const near = events
      .filter(
        ({ at, reach, moving }) =>
          (!lowCity || moving) &&
          Math.acos(clamp(Cesium.Cartesian3.dot(at, here), -1, 1)) <
            horizon +
              Math.max(reach * (moving ? 6 : 1.2), height * 0.1) / 6_371_000,
      )
      .slice(0, EVENTS);
    const key = near
      .map(({ lat, lon, moving }) => `${lat},${lon},${!!moving}`)
      .join();
    if (key === shownKey) return;
    shownKey = key;
    const data = new Float32Array(EVENTS * 2 * 4);
    near.forEach((event, i) => {
      const weight = clamp((event.magnitude - 2) / 5, 0.12, 1);
      data.set([event.at.x, event.at.y, event.at.z, weight], i * 4);
      data.set(
        [
          event.reach,
          event.moving ? 0.5 + weight * 0.5 : 0,
          event.sea ? 1 : 0,
          0,
        ],
        (EVENTS + i) * 4,
      );
    });
    if (near.length)
      shader.setUniform(
        'u_events',
        new Cesium.TextureUniform({
          typedArray: data,
          width: EVENTS,
          height: 2,
          pixelFormat: Cesium.PixelFormat.RGBA,
          pixelDatatype: Cesium.PixelDatatype.FLOAT,
          repeat: false,
          minificationFilter: Cesium.TextureMinificationFilter.NEAREST,
          magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST,
        }),
      );
    shader.setUniform('u_count', near.length);
  }
  tileset.customShader = shader;
  scene.primitives.add(tileset, 0);
  return {
    kind: 'google',
    tileset,
    onHeight(height) {
      const night = Cesium.Math.clamp(
        (height - DAY_UNDER) / (NIGHT_FROM - DAY_UNDER),
        0,
        1,
      );
      shader.setUniform('u_night', night * night * (3 - 2 * night));
      sendEvents();
    },
    /** Low-altitude lighting mood: grade 0=day, 1=sunset, 2=night; wet 0..1. */
    setMood(grade, wet = 0) {
      shader.setUniform('u_grade', clamp(grade, 0, 2));
      shader.setUniform('u_wet', clamp(wet, 0, 1));
      scene.requestRender();
    },
    /** How far the camera is from what it looks at, and the time for waves. */
    setView(range, seconds) {
      shader.setUniform('u_view', range);
      shader.setUniform('u_time', seconds);
    },
    /** Earthquakes, and tsunami alerts with `sea: true`. `moving` ones swell. */
    setEvents(list) {
      events = list.map((event) => ({
        ...event,
        at: Cesium.Cartesian3.normalize(
          Cesium.Cartesian3.fromDegrees(event.lon, event.lat),
          new Cesium.Cartesian3(),
        ),
        reach: event.sea ? 900_000 : feltWithin(event.magnitude) * 0.25,
      }));
      shownKey = null;
      sendEvents();
    },
  };
}

/**
 * Paint a crisp local Earth immediately on Frame 1 (< 300 ms), then stream
 * Google Photorealistic 3D Tiles asynchronously in the background and swap
 * seamlessly once the first 3D tiles arrive — zero black waiting screen.
 */
export async function createWorld(scene, quality) {
  const { globe } = scene;
  globe.show = true;
  globe.baseColor = Cesium.Color.fromCssColorString('#0a1017');
  globe.enableLighting = true;
  globe.showGroundAtmosphere = true;
  globe.imageryLayers.addImageryProvider(
    await Cesium.SingleTileImageryProvider.fromUrl(textureUrl('day')),
  );
  scene.requestRender();

  let google = null;
  let plain = null;
  let pendingHeight = 1.5e7;
  let pendingRange = 1.5e7;
  let pendingTime = 0;
  let pendingGrade = 0;
  let pendingWet = 0;
  let pendingEvents = null;

  const hasToken = Boolean(import.meta.env.CESIUM_ION_TOKEN);
  const facade = {
    kind: hasToken ? 'google' : 'plain',
    tileset: null,
    onHeight(height) {
      pendingHeight = height;
      google?.onHeight(height);
      plain?.onHeight(height);
    },
    setMood(grade, wet = 0) {
      pendingGrade = grade;
      pendingWet = wet;
      google?.setMood(grade, wet);
    },
    setView(range, seconds) {
      pendingRange = range;
      pendingTime = seconds;
      google?.setView(range, seconds);
    },
    setEvents(list) {
      pendingEvents = list;
      google?.setEvents(list);
    },
  };

  function activatePlain() {
    facade.kind = 'plain';
    globe.show = true;
    globe.showGroundAtmosphere = false;
    let detail = null;
    plain = {
      onHeight(height) {
        if (height > 2_600_000 || detail) return;
        detail = createEsriImagery().then(
          (provider) => globe.imageryLayers.addImageryProvider(provider),
          (error) => console.warn('[globe] imagery:', error?.message || error),
        );
      },
    };
    plain.onHeight(pendingHeight);
    scene.requestRender();
  }

  if (!hasToken) {
    activatePlain();
    return facade;
  }

  // Stream Google Photorealistic 3D Tiles without blocking first Earth frame.
  // Never destroy a healthy tileset on a fixed timeout: pump frames gently
  // until initial tiles paint, then hide the instant 2D placeholder globe.
  facade.ready = createGoogleWorld(scene, quality)
    .then(async (next) => {
      google = next;
      facade.tileset = next.tileset;
      if (pendingEvents) next.setEvents(pendingEvents);
      next.onHeight(pendingHeight);
      next.setView(pendingRange, pendingTime);
      next.setMood(pendingGrade, pendingWet);
      let swapped = false;
      const finishSwap = () => {
        if (swapped || scene.isDestroyed()) return;
        swapped = true;
        globe.show = false;
        scene.requestRender();
      };
      // Pump requestRenderMode gently while Google 3D initial tiles stream in.
      const pump = setInterval(() => {
        if (swapped || scene.isDestroyed()) return clearInterval(pump);
        scene.requestRender();
      }, 120);
      await new Promise((resolve) => {
        let seenTiles = 0;
        const done = () => {
          clearInterval(pump);
          finishSwap();
          resolve();
        };
        const stopInit = next.tileset.initialTilesLoaded.addEventListener(() => {
          stopInit();
          stopVis();
          done();
        });
        // If the user immediately zooms into a city before global initialTilesLoaded,
        // swap as soon as enough 3D tiles are visibly drawn so 2D never covers 3D.
        const stopVis = next.tileset.tileVisible.addEventListener(() => {
          seenTiles += 1;
          if (seenTiles >= 6 && next.tileset.totalMemoryUsageInBytes > 2 * MB) {
            stopInit();
            stopVis();
            done();
          }
        });
        scene.requestRender();
      });
      return facade;
    })
    .catch((error) => {
      console.warn('[globe] Google 3D:', error?.message || error);
      if (google?.tileset && !scene.isDestroyed()) {
        scene.primitives.remove(google.tileset);
      }
      google = null;
      facade.tileset = null;
      activatePlain();
      return facade;
    });

  return facade;
}
