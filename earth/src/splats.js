/**
 * 3D Gaussian Splatting (3DGS / SPZ / KHR_gaussian_splatting) district slot.
 *
 * Built on CesiumJS 1.148+ native 3D Tiles Gaussian Splatting support. Lets the
 * Earth mount photorealistic street-level splat districts on demand (from a
 * curated list or `?splat=<tileset-url>`), ready for future world-model or
 * community street scans without rewriting the renderer.
 */
import * as Cesium from 'cesium';

const MB = 1024 * 1024;

/** Verify URL is a safe HTTPS 3D Tiles endpoint. */
export function safeSplatUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function createSplats({ widget, rig, draw, onStatus }) {
  const { scene } = widget;
  const mounted = new Map();
  let enabled = false;

  async function mount(rawUrl, { fly = false } = {}) {
    const url = safeSplatUrl(rawUrl);
    if (!url) throw new Error('splat url must be https');
    if (mounted.has(url)) return mounted.get(url);
    onStatus?.('loading');
    const tileset = await Cesium.Cesium3DTileset.fromUrl(url, {
      maximumScreenSpaceError: 4,
      cacheBytes: 256 * MB,
    });
    tileset.enableCollision = false;
    if (tileset.environmentMapManager)
      tileset.environmentMapManager.enabled = false;
    scene.primitives.add(tileset);
    mounted.set(url, tileset);
    enabled = true;
    onStatus?.('on', mounted.size);
    if (fly && tileset.boundingSphere) {
      const carto = Cesium.Cartographic.fromCartesian(
        tileset.boundingSphere.center,
      );
      void rig.flyTo({
        lat: Cesium.Math.toDegrees(carto.latitude),
        lon: Cesium.Math.toDegrees(carto.longitude),
        range: Math.max(80, tileset.boundingSphere.radius * 2.2),
        pitch: -28,
      });
    }
    draw();
    return tileset;
  }

  // Optional immediate mount via `?splat=https://.../tileset.json`.
  const queryUrl = new URLSearchParams(location.search).get('splat');
  if (queryUrl) {
    void mount(queryUrl, { fly: true }).catch((error) => {
      console.warn('[splats]', error?.message || error);
      onStatus?.('failed');
    });
  }

  return {
    mount,
    isOn: () => enabled,
    count: () => mounted.size,
    set(on) {
      enabled = Boolean(on);
      for (const tileset of mounted.values()) tileset.show = enabled;
      onStatus?.(enabled ? (mounted.size ? 'on' : 'empty') : 'off', mounted.size);
      draw();
    },
    destroy() {
      for (const tileset of mounted.values()) scene.primitives.remove(tileset);
      mounted.clear();
    },
  };
}
