import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');

/**
 * Cesium is one large prebuilt script. Leave it out of the bundle and read it
 * from the page, so the text and the question box appear without waiting for it.
 */
const cesiumFromPage = {
  name: 'cesium-from-page',
  enforce: 'pre',
  transform(code, id) {
    if (id.includes('node_modules') || !code.includes("from 'cesium'")) return;
    return code.replace(
      /import \* as Cesium from 'cesium';/g,
      'const Cesium = globalThis.Cesium;',
    );
  },
};

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, project, ''), ...process.env };
  return {
    root: here,
    base: '/gods-eye/',
    plugins: [cesiumFromPage],
    define: {
      'import.meta.env.CESIUM_ION_TOKEN': JSON.stringify(
        env.CESIUM_ION_TOKEN || '',
      ),
    },
    build: {
      outDir: path.join(project, 'dist-earth'),
      emptyOutDir: true,
      assetsDir: 'earth',
    },
    server: {
      port: 4180,
      fs: { allow: [project] },
      // Live data and the large Cesium files come from the public site.
      proxy: {
        '/api': { target: 'https://antist.ai', changeOrigin: true },
        '/gods-eye/cesium': { target: 'https://antist.ai', changeOrigin: true },
      },
    },
  };
});
