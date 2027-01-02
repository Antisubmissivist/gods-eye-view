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
  let tileset = null;
  let enabled = false;
  let loading = false;
  let highlighted = null;
  let savedColor = null;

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
      if (next.environmentMapManager) next.environmentMapManager.enabled = false;
      if (!enabled) {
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
    isOn: () => enabled,
    async set(on) {
      enabled = Boolean(on);
      if (!enabled) {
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
    /** Pick a PLATEAU building at screen coords, highlight it, and return metadata. */
    pick(position) {
      if (!enabled || !tileset) return null;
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
