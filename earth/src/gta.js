/**
 * Self-built GTA Procedural 3D World Engine.
 *
 * Replaces messy photogrammetry blobs with razor-sharp procedural architecture,
 * flat asphalt roads, railways, rivers, parks, street trees, and glowing night
 * windows built directly from compact OpenStreetMap vector blocks — cached
 * permanently in browser IndexedDB for instant 60 fps revisits worldwide.
 */
import * as Cesium from 'cesium';
import { readBlock, saveBlock } from './cache.js';

const { Cartesian3, Color, GeometryInstance, PolygonGeometry, PolygonHierarchy } =
  Cesium;
const { clamp } = Cesium.Math;
const STEP = 0.01;
const MAX_BLOCKS = 12;
const SHOW_BELOW = 18_000;
const AUTO_BLEND_BELOW = 2_600;

/** Procedural glass-facade & lit-window shader material for crisp buildings. */
function buildingMaterial(baseRgb, windowRgb, kindVal) {
  return new Cesium.Material({
    fabric: {
      type: `GtaFacade_${kindVal}`,
      uniforms: {
        u_base: new Color(baseRgb[0], baseRgb[1], baseRgb[2], 1),
        u_win: new Color(windowRgb[0], windowRgb[1], windowRgb[2], 1),
        u_grade: 0,
        u_kind: kindVal,
      },
      source: `
        uniform vec4 u_base;
        uniform vec4 u_win;
        uniform float u_grade;
        uniform float u_kind;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }

        czm_material czm_getMaterial(czm_materialInput materialInput) {
          czm_material m = czm_getDefaultMaterial(materialInput);
          vec3 nEC = normalize(materialInput.normalEC);
          vec3 posEC = -materialInput.positionToEyeEC;
          vec3 posWC = (czm_inverseView * vec4(posEC, 1.0)).xyz;
          vec3 upWC = normalize(posWC);
          vec3 nWC = normalize((czm_inverseViewRotation * nEC));

          float isRoof = smoothstep(0.65, 0.88, abs(dot(nWC, upWC)));
          float alt = length(posWC) - 6371000.0;

          // Approximate horizontal facade coordinate from world position
          float horiz = dot(posWC, vec3(0.73, 0.52, 0.44));
          float floorH = u_kind > 1.5 ? 3.8 : 3.2;
          float winW = u_kind > 1.5 ? 2.6 : 2.2;
          float fy = fract(alt / floorH);
          float fx = fract(horiz / winW);
          vec2 cell = floor(vec2(horiz / winW, alt / floorH));
          float rnd = hash21(cell);

          // Crisp architectural window grid (vertical glass panels + floor slabs)
          float isGlass = step(0.16, fx) * step(fx, 0.86) * step(0.22, fy) * step(fy, 0.84);
          float facadeShade = 0.72 + 0.28 * abs(dot(nWC, normalize(vec3(0.5, 0.7, 0.4))));

          vec3 wallDay = u_base.rgb * facadeShade;
          vec3 glassDay = mix(u_win.rgb * (0.75 + 0.35 * rnd), vec3(0.75, 0.88, 0.98), 0.25);
          vec3 roofDay = u_base.rgb * 0.58;

          // Sunset warm tint + cyber night interior window lights
          float nightAmt = clamp(u_grade - 1.0, 0.0, 1.0);
          float sunsetAmt = clamp(u_grade, 0.0, 1.0) * (1.0 - nightAmt);

          vec3 dayColor = mix(mix(wallDay, glassDay, isGlass), roofDay, isRoof);
          vec3 sunsetColor = dayColor * vec3(1.22, 0.84, 0.62);

          float lit = step(u_kind > 1.5 ? 0.42 : 0.55, rnd) * isGlass * (1.0 - isRoof);
          vec3 warmGlow = mix(vec3(1.0, 0.78, 0.38), vec3(0.55, 0.88, 1.0), step(0.78, rnd));
          vec3 nightWall = u_base.rgb * vec3(0.12, 0.16, 0.26) * facadeShade;
          vec3 nightColor = mix(nightWall, warmGlow * 1.15, lit);
          nightColor = mix(nightColor, vec3(0.08, 0.1, 0.15), isRoof);

          vec3 finalCol = mix(dayColor, sunsetColor, sunsetAmt);
          finalCol = mix(finalCol, nightColor, nightAmt);

          m.diffuse = finalCol;
          m.emission = warmGlow * lit * nightAmt * 0.85;
          m.specular = isGlass * (1.0 - isRoof) * 0.65;
          m.shininess = 0.75;
          return m;
        }
      `,
    },
  });
}

function flatMaterial(colorCss, spec = 0.1) {
  return new Cesium.Material({
    fabric: {
      type: 'Color',
      uniforms: { color: Color.fromCssColorString(colorCss) },
    },
    translucent: false,
  });
}

function makeLightDot(inner, outer) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(16, 16, 2, 16, 16, 15);
  rad.addColorStop(0, inner);
  rad.addColorStop(1, outer);
  g.fillStyle = rad;
  g.fillRect(0, 0, 32, 32);
  return c;
}

const LAMP_DOT = makeLightDot('rgba(255,215,130,0.95)', 'rgba(255,190,90,0)');

function ringPositions(ring) {
  return ring.map(([lon, lat]) => Cartesian3.fromDegrees(lon, lat));
}

export function createGtaWorld({ widget, world, rig, mobile, draw, onStatus }) {
  const { scene, camera } = widget;
  const maxBlocks = mobile ? 4 : MAX_BLOCKS;
  const root = scene.primitives.add(new Cesium.PrimitiveCollection());
  const lamps = scene.primitives.add(new Cesium.BillboardCollection());
  lamps.show = false;
  root.show = false;

  const mats = [
    buildingMaterial([0.62, 0.60, 0.58], [0.24, 0.31, 0.40], 0), // Residential
    buildingMaterial([0.52, 0.54, 0.58], [0.28, 0.40, 0.52], 1), // Commercial
    buildingMaterial([0.38, 0.45, 0.54], [0.32, 0.52, 0.68], 2), // Skyscraper / Office
  ];
  const roadMat = flatMaterial('#252a33');
  const railMat = flatMaterial('#4a5058');
  const parkMat = flatMaterial('#2d5a3c');
  const waterMat = flatMaterial('#183a5c');
  const treeMat = flatMaterial('#2c6b3f');

  const blocks = new Map();
  const inflight = new Set();
  let fullGta = false;
  let hybridActive = false;
  let hybridTimer = null;
  let grade = 0;

  function buildBlockPrimitives(data, { full = true } = {}) {
    const group = new Cesium.PrimitiveCollection();
    const byKind = [[], [], []];
    const lampSpots = [];
    for (const r of data.roads ?? []) {
      if (!r?.p || r.p.length < 2) continue;
      if (r.w >= 9 && lampSpots.length < 48) {
        for (let i = 0; i < r.p.length; i += 3) lampSpots.push(r.p[i]);
      }
    }

    if (full) {
      for (const b of data.buildings ?? []) {
        if (!b?.p || b.p.length < 3) continue;
        const positions = ringPositions(b.p);
        byKind[b.k ?? 0].push(
          new GeometryInstance({
            geometry: new PolygonGeometry({
              polygonHierarchy: new PolygonHierarchy(positions),
              height: 0,
              extrudedHeight: b.h,
              perPositionHeight: false,
            }),
          }),
        );
      }

      byKind.forEach((instances, kindIdx) => {
        if (!instances.length) return;
        group.add(
          new Cesium.Primitive({
            geometryInstances: instances,
            appearance: new Cesium.MaterialAppearance({
              material: mats[kindIdx],
              faceForward: true,
              closed: true,
            }),
            asynchronous: true,
          }),
        );
      });

      // Flat asphalt roads
      const roadInstances = [];
      for (const r of data.roads ?? []) {
        if (!r?.p || r.p.length < 2) continue;
        roadInstances.push(
          new GeometryInstance({
            geometry: new Cesium.CorridorGeometry({
              positions: ringPositions(r.p),
              width: r.w || 7,
              height: 0.35,
              cornerType: Cesium.CornerType.MITERED,
            }),
          }),
        );
      }
      if (roadInstances.length) {
        group.add(
          new Cesium.Primitive({
            geometryInstances: roadInstances,
            appearance: new Cesium.MaterialAppearance({ material: roadMat }),
            asynchronous: true,
          }),
        );
      }

      // Surface rails
      const railInstances = [];
      for (const line of data.rails ?? []) {
        if (!line || line.length < 2) continue;
        railInstances.push(
          new GeometryInstance({
            geometry: new Cesium.CorridorGeometry({
              positions: ringPositions(line),
              width: 4.5,
              height: 0.55,
            }),
          }),
        );
      }
      if (railInstances.length) {
        group.add(
          new Cesium.Primitive({
            geometryInstances: railInstances,
            appearance: new Cesium.MaterialAppearance({ material: railMat }),
            asynchronous: true,
          }),
        );
      }

      // Parks & water
      const polyLayer = (rings, height, mat) => {
        const inst = [];
        for (const ring of rings ?? []) {
          if (!ring || ring.length < 3) continue;
          inst.push(
            new GeometryInstance({
              geometry: new PolygonGeometry({
                polygonHierarchy: new PolygonHierarchy(ringPositions(ring)),
                height,
              }),
            }),
          );
        }
        if (inst.length) {
          group.add(
            new Cesium.Primitive({
              geometryInstances: inst,
              appearance: new Cesium.MaterialAppearance({ material: mat }),
              asynchronous: true,
            }),
          );
        }
      };
      polyLayer(data.water, 0.18, waterMat);
      polyLayer(data.parks, 0.25, parkMat);

      // 3D low-poly tree canopies (batched single draw call)
      const treeInstances = [];
      for (const [lon, lat] of data.trees ?? []) {
        treeInstances.push(
          new GeometryInstance({
            geometry: new Cesium.EllipsoidGeometry({
              radii: new Cartesian3(2.8, 2.8, 3.6),
            }),
            modelMatrix: Cesium.Transforms.eastNorthUpToFixedFrame(
              Cartesian3.fromDegrees(lon, lat, 4.2),
            ),
          }),
        );
      }
      if (treeInstances.length) {
        group.add(
          new Cesium.Primitive({
            geometryInstances: treeInstances,
            appearance: new Cesium.MaterialAppearance({ material: treeMat }),
            asynchronous: true,
          }),
        );
      }
    }

    const lampBillboards = lampSpots.map(([lon, lat]) =>
      lamps.add({
        image: LAMP_DOT,
        imageId: 'gta-lamp',
        position: Cartesian3.fromDegrees(lon, lat, 6.2),
        scale: 0.45,
        show: (fullGta || hybridActive) && grade > 0.55,
      }),
    );

    return {
      group,
      lampBillboards,
      buildings: data.buildings?.length ?? 0,
      hasBuildings: full,
      data: full ? null : data,
    };
  }

  function evictFar(centerLat, centerLon) {
    if (blocks.size <= maxBlocks) return;
    const ranked = [...blocks.entries()].sort((a, b) => {
      const da = Math.hypot(a[1].lat - centerLat, a[1].lon - centerLon);
      const db = Math.hypot(b[1].lat - centerLat, b[1].lon - centerLon);
      return db - da;
    });
    while (blocks.size > maxBlocks && ranked.length) {
      const [key, entry] = ranked.shift();
      root.remove(entry.group);
      for (const b of entry.lampBillboards) lamps.remove(b);
      blocks.delete(key);
    }
  }

  async function ensureBlock(lat, lon) {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const existing = blocks.get(key);
    if (existing) {
      if (fullGta && !existing.hasBuildings && existing.data) {
        root.remove(existing.group);
        for (const b of existing.lampBillboards) lamps.remove(b);
        const rebuilt = buildBlockPrimitives(existing.data, { full: true });
        root.add(rebuilt.group);
        blocks.set(key, { lat, lon, ...rebuilt });
        draw();
      }
      return;
    }
    if (inflight.has(key)) return;
    inflight.add(key);
    try {
      let data = await readBlock(key);
      if (!data) {
        const res = await fetch(
          `/api/earth/city?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`,
          { signal: AbortSignal.timeout(14_000) },
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        data = await res.json();
        void saveBlock(key, data);
      }
      if ((!fullGta && !hybridActive) || blocks.has(key)) return;
      const built = buildBlockPrimitives(data, { full: fullGta });
      root.add(built.group);
      blocks.set(key, { lat, lon, ...built });
      if (fullGta) {
        const totalB = [...blocks.values()].reduce((s, b) => s + b.buildings, 0);
        onStatus?.('on', totalB);
      }
      draw();
    } catch (error) {
      console.warn('[gta]', key, error?.message || error);
      if (fullGta && !blocks.size) onStatus?.('failed');
    } finally {
      inflight.delete(key);
    }
  }

  async function syncAround() {
    if (document.hidden || rig.moving) return;
    clearTimeout(hybridTimer);
    const height = camera.positionCartographic.height;
    // In hybrid mode, only load vector street lamps on desktop at dusk/night.
    // Phones stay lean and never fetch background city blocks unless GTA is on.
    hybridActive =
      !mobile && !fullGta && height < AUTO_BLEND_BELOW && grade > 0.55;
    const active = fullGta || hybridActive;
    root.show = fullGta;
    lamps.show = active && grade > 0.55;
    if (!active) return;
    if (fullGta && height > SHOW_BELOW) {
      if (!blocks.size) onStatus?.('closer');
      return;
    }
    const center = rig.looking();
    const lat0 = Math.round((center.lat * 180) / Math.PI / STEP) * STEP;
    const lon0 = Math.round((center.lon * 180) / Math.PI / STEP) * STEP;
    if (!fullGta) {
      // Stagger hybrid lamp fetch so road traffic loads first without Overpass 429.
      hybridTimer = setTimeout(() => {
        if (hybridActive) void ensureBlock(lat0, lon0);
      }, 2200);
      return;
    }
    if (!blocks.size) onStatus?.('loading');
    await ensureBlock(lat0, lon0);
    const offsets = [
      [STEP, 0],
      [-STEP, 0],
      [0, STEP],
      [0, -STEP],
    ];
    await Promise.all(
      offsets.map(([dLat, dLon]) => ensureBlock(lat0 + dLat, lon0 + dLon)),
    );
    evictFar(lat0, lon0);
  }

  function applyBaseGlobe(on) {
    if (world.tileset) world.tileset.show = !on;
    scene.globe.show = on || world.kind === 'plain';
    if (on) {
      scene.globe.baseColor = Color.fromCssColorString(
        grade > 1.2 ? '#0c1018' : '#1b2029',
      );
      scene.globe.showGroundAtmosphere = true;
    }
  }

  camera.moveEnd.addEventListener(() => void syncAround());

  return {
    isOn: () => fullGta,
    async set(on) {
      fullGta = Boolean(on);
      root.show = fullGta;
      lamps.show = (fullGta || hybridActive) && grade > 0.55;
      applyBaseGlobe(fullGta);
      if (!fullGta) {
        onStatus?.('off');
        draw();
        return;
      }
      if (camera.positionCartographic.height > SHOW_BELOW) {
        const now = rig.looking();
        await rig.flyTo(
          {
            lat: (now.lat * 180) / Math.PI,
            lon: (now.lon * 180) / Math.PI,
            range: 900,
            heading: (now.heading * 180) / Math.PI,
            pitch: -32,
          },
          { seconds: 1.5 },
        );
      }
      await syncAround();
      draw();
    },
    setMood(nextGrade) {
      grade = clamp(Number(nextGrade) || 0, 0, 2);
      for (const m of mats) m.uniforms.u_grade = grade;
      if (fullGta) applyBaseGlobe(true);
      const showLamps = (fullGta || hybridActive) && grade > 0.55;
      lamps.show = showLamps;
      for (const entry of blocks.values())
        for (const b of entry.lampBillboards) b.show = showLamps;
      if (!fullGta && grade > 0.55) void syncAround();
      draw();
    },
    stats() {
      return {
        on: fullGta,
        hybrid: hybridActive,
        blocks: blocks.size,
        buildings: [...blocks.values()].reduce((s, b) => s + b.buildings, 0),
      };
    },
    destroy() {
      clearTimeout(hybridTimer);
      scene.primitives.remove(root);
      scene.primitives.remove(lamps);
    },
  };
}
