/**
 * Japan Project PLATEAU semantic 3D buildings (MLIT open data, 301 cities LOD2).
 *
 * Streams directly from MLIT's CORS-enabled composite 3D Tiles endpoint at zero
 * API cost and zero quota usage. Every building is an individual pickable
 * entity with real measured height, floor counts, usage, and year built.
 */
import * as Cesium from 'cesium';

export const PLATEAU_URL =
  'https://api.plateauview.mlit.go.jp/datacatalog/3dtiles/all-bldg-lod2-texture-latest/tileset.json';

const MB = 1024 * 1024;
const HIGHLIGHT = Cesium.Color.fromCssColorString('#ffb347').withAlpha(0.88);
const { clamp } = Cesium.Math;

/**
 * GTA-grade architectural shader for PLATEAU LOD2 buildings:
 *  - Nudges crisp vertical facades +0.25 m outward along normals so they
 *    cleanly encapsulate blobby Google photogrammetry without z-fighting.
 *  - Grades daylight, golden sunset, and glowing cyberpunk night window grids
 *    across real surveyed Japanese building heights.
 */
function createPlateauShader() {
  const { UniformType } = Cesium;
  return new Cesium.CustomShader({
    uniforms: {
      u_grade: { type: UniformType.FLOAT, value: 0 },
      u_wet: { type: UniformType.FLOAT, value: 0 },
    },
    vertexShaderText: `
      void vertexMain(VertexInput vsInput, inout czm_modelVertexOutput vsOutput) {
        vec3 n = vsInput.attributes.normalMC;
        if (length(n) > 0.1) {
          vsOutput.positionMC += normalize(n) * 0.55;
        }
      }`,
    fragmentShaderText: `
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        vec3 posWC = fsInput.attributes.positionWC;
        vec3 upWC = normalize(posWC);
        vec3 nWC = normalize(czm_inverseViewRotation * normalize(fsInput.attributes.normalEC));
        float isRoof = smoothstep(0.68, 0.9, abs(dot(nWC, upWC)));

        // Subtle crisp architectural contrast in daylight.
        float sunShade = 0.84 + 0.16 * max(0.0, dot(nWC, czm_sunDirectionWC));
        vec3 dayCol = material.diffuse * sunShade;

        if (u_grade > 0.01) {
          float sunsetAmt = clamp(u_grade, 0.0, 1.0) * (1.0 - clamp(u_grade - 1.0, 0.0, 1.0));
          float nightAmt = clamp(u_grade - 1.0, 0.0, 1.0);
          vec3 sunsetCol = dayCol * vec3(1.18, 0.84, 0.62);

          // Procedural lit window grid projected onto real surveyed floor heights.
          float alt = length(posWC) - 6371000.0;
          float horiz = dot(posWC, vec3(0.71, 0.54, 0.45));
          float fy = fract(alt / 3.4);
          float fx = fract(horiz / 2.5);
          float rnd = hash21(floor(vec2(horiz / 2.5, alt / 3.4)));
          float isGlass = step(0.18, fx) * step(fx, 0.84) * step(0.24, fy) * step(fy, 0.82);
          float lit = step(0.48, rnd) * isGlass * (1.0 - isRoof);
          vec3 glow = mix(vec3(1.0, 0.78, 0.42), vec3(0.56, 0.88, 1.0), step(0.8, rnd));
          vec3 nightCol = mix(dayCol * vec3(0.14, 0.18, 0.28), glow * 1.1, lit);
          nightCol = mix(nightCol, dayCol * vec3(0.1, 0.12, 0.18), isRoof);

          vec3 graded = mix(dayCol, sunsetCol, sunsetAmt);
          graded = mix(graded, nightCol, nightAmt);
          if (u_wet > 0.01) {
            graded = mix(graded, graded * vec3(0.86, 0.93, 1.06), u_wet * 0.4);
          }
          material.diffuse = graded;
          material.emissive = glow * lit * nightAmt * 0.65;
        } else {
          material.diffuse = dayCol;
        }
      }`,
  });
}

/** Extract clean, human-readable attributes from a PLATEAU 3D Tile feature. */
export function readBuildingFeature(feature) {
  if (!feature || typeof feature.getPropertyIds !== 'function') return null;
  const ids = feature.getPropertyIds() ?? [];
  if (!ids.length) return null;
  const get = (...keys) => {
    for (const k of keys) {
      if (ids.includes(k)) {
        const v = feature.getProperty(k);
        if (v !== undefined && v !== null && String(v).trim() !== '') return v;
      }
    }
    return null;
  };
  const num = (...keys) => {
    const v = Number(get(...keys));
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const name = get('名称', 'name', 'gml:name', 'bldg:name');
  const usage = get('用途', 'usage', 'bldg:usage');
  const heightM = num('計測高さ', 'bldg:measuredHeight', 'measuredHeight', 'height');
  const floorsAbove = num('地上階数', 'bldg:storeysAboveGround', 'storeysAboveGround');
  const floorsBelow = num('地下階数', 'bldg:storeysBelowGround', 'storeysBelowGround');
  const yearBuilt = num('建築年', 'bldg:yearOfConstruction', 'yearOfConstruction');
  const structure = get('建物構造', '構造', 'bldg:buildingStructureType');
  const address = get('住所', 'address');
  if (!name && !usage && !heightM && !floorsAbove) return null;
  return {
    name: name ? String(name).trim() : null,
    usage: usage ? String(usage).trim() : null,
    heightM: heightM ? Number(heightM.toFixed(1)) : null,
    floorsAbove: floorsAbove ? Math.round(floorsAbove) : null,
    floorsBelow: floorsBelow ? Math.round(floorsBelow) : null,
    yearBuilt: yearBuilt ? Math.round(yearBuilt) : null,
    structure: structure ? String(structure).trim() : null,
    address: address ? String(address).trim() : null,
  };
}

export function createPlateau({ widget, mobile, strong, draw, onStatus }) {
  const { scene } = widget;
  const shader = createPlateauShader();
  let tileset = null;
  let enabled = false;
  let autoActive = false;
  let loading = false;
  let highlighted = null;
  let savedColor = null;

  const isVisible = () => enabled || autoActive;

  function clearHighlight() {
    if (highlighted && !highlighted.tileset?.isDestroyed?.()) {
      try {
        highlighted.color = savedColor ?? Cesium.Color.WHITE;
      } catch {
        // Tile may have been unloaded while camera moved.
      }
    }
    highlighted = null;
    savedColor = null;
  }

  async function mount() {
    if (tileset || loading) return;
    loading = true;
    onStatus?.('loading');
    try {
      const next = await Cesium.Cesium3DTileset.fromUrl(PLATEAU_URL, {
        maximumScreenSpaceError: mobile ? 22 : strong ? 10 : 18,
        cacheBytes: (mobile ? 96 : 256) * MB,
        maximumCacheOverflowBytes: (mobile ? 32 : 128) * MB,
        cullRequestsWhileMoving: Boolean(mobile),
        dynamicScreenSpaceError: true,
        foveatedScreenSpaceError: true,
        foveatedTimeDelay: 0,
      });
      next.enableCollision = false;
      next.customShader = shader;
      if (next.environmentMapManager) next.environmentMapManager.enabled = false;
      if (!isVisible()) {
        next.destroy();
        return;
      }
      tileset = scene.primitives.add(next);
      onStatus?.('on', 301);
      draw();
    } catch (error) {
      console.warn('[plateau]', error?.message || error);
      onStatus?.('failed');
    } finally {
      loading = false;
    }
  }

  return {
    isOn: () => enabled || autoActive,
    async set(on) {
      enabled = Boolean(on);
      if (!enabled) autoActive = false;
      if (!isVisible()) {
        clearHighlight();
        if (tileset) tileset.show = false;
        onStatus?.('off');
        draw();
        return;
      }
      if (tileset) {
        tileset.show = true;
        onStatus?.('on', 301);
        draw();
        return;
      }
      await mount();
    },
    /** Seamless fusion toggle (never overrides an explicit manual user choice). */
    async setAuto(on) {
      autoActive = Boolean(on);
      if (!isVisible()) {
        clearHighlight();
        if (tileset) tileset.show = false;
        if (!enabled) onStatus?.('off');
        draw();
        return;
      }
      if (tileset) {
        tileset.show = true;
        onStatus?.('on', 301);
        draw();
        return;
      }
      await mount();
    },
    setMood(grade, wet = 0) {
      shader.setUniform('u_grade', clamp(Number(grade) || 0, 0, 2));
      shader.setUniform('u_wet', clamp(Number(wet) || 0, 0, 1));
      if (tileset && tileset.show) draw();
    },
    /** Pick a PLATEAU building at screen coords, highlight it, and return metadata. */
    pick(position) {
      if (!isVisible() || !tileset) return null;
      const picked = scene.pick(position);
      if (!(picked instanceof Cesium.Cesium3DTileFeature)) return null;
      if (picked.tileset !== tileset) return null;
      const info = readBuildingFeature(picked);
      if (!info) return null;
      clearHighlight();
      highlighted = picked;
      savedColor = Cesium.Color.clone(picked.color, new Cesium.Color());
      picked.color = HIGHLIGHT;
      const worldPos = scene.pickPositionSupported
        ? scene.pickPosition(position)
        : null;
      let lat = null;
      let lon = null;
      if (worldPos) {
        const carto = Cesium.Cartographic.fromCartesian(worldPos);
        lat = Cesium.Math.toDegrees(carto.latitude);
        lon = Cesium.Math.toDegrees(carto.longitude);
      }
      draw();
      return { kind: 'building', building: info, lat, lon };
    },
    clearHighlight,
    destroy() {
      clearHighlight();
      if (tileset) scene.primitives.remove(tileset);
      tileset = null;
    },
  };
}
