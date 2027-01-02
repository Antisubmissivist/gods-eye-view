/**
 * Real astronomical sky: true J2000 star catalog, Milky Way galactic band,
 * and live Keplerian positions for Mercury, Venus, Mars, Jupiter & Saturn,
 * rotated into Earth-Fixed coordinates by exact Greenwich Mean Sidereal Time.
 *
 * Uses one PointPrimitiveCollection + one BillboardCollection (< 1 MB VRAM,
 * zero extra network requests) alongside Cesium's native Sun and Moon.
 */
import * as Cesium from 'cesium';

const { Cartesian3, Color, Matrix4 } = Cesium;
const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const OBLIQUITY = 23.43928 * RAD;
// Beyond the Moon (384,400 km) so the lunar disc occludes background stars.
const SKY_RADIUS = 6.0e8;

/**
 * Real brightest naked-eye stars (Hipparcos / Yale Bright Star Catalog J2000):
 * `[raHours, decDeg, visualMag, bvColorIndex]`
 * Covers Orion, Canis Major, Ursa Major (Big Dipper), Ursa Minor (Polaris),
 * Cassiopeia, Cygnus, Lyra, Aquila, Scorpius, Sagittarius, Leo, Virgo, Taurus,
 * Auriga, Gemini, Crux (Southern Cross), Centaurus, Carina, Pegasus, Perseus.
 */
export const BRIGHT_STARS = [
  // Brightest 25 stars in the night sky
  [6.7525, -16.7161, -1.46, 0.0], // Sirius
  [6.3992, -52.6957, -0.74, 0.15], // Canopus
  [14.6601, -60.834, -0.27, 0.71], // Alpha Centauri
  [14.261, 19.1824, -0.05, 1.23], // Arcturus
  [18.6156, 38.7837, 0.03, 0.0], // Vega
  [5.2782, 45.998, 0.08, 0.8], // Capella
  [5.2423, -8.2016, 0.13, -0.03], // Rigel
  [7.655, 5.225, 0.34, 0.42], // Procyon
  [1.6286, -57.2368, 0.46, -0.16], // Achernar
  [5.9195, 7.4071, 0.5, 1.85], // Betelgeuse
  [14.0637, -60.373, 0.61, -0.23], // Hadar
  [19.8464, 8.8683, 0.76, 0.22], // Altair
  [12.4433, -63.0991, 0.77, -0.24], // Acrux
  [4.5987, 16.5093, 0.86, 1.54], // Aldebaran
  [16.4901, -26.432, 0.96, 1.83], // Antares
  [13.4199, -11.1613, 0.97, -0.23], // Spica
  [7.7553, 28.0262, 1.14, 1.0], // Pollux
  [22.9608, -29.6222, 1.16, 0.09], // Fomalhaut
  [20.6905, 45.2803, 1.25, 0.09], // Deneb
  [12.7953, -59.6888, 1.25, -0.23], // Mimosa
  [10.1395, 11.9672, 1.35, -0.11], // Regulus
  [6.9771, -28.9721, 1.5, -0.21], // Adhara
  [7.5767, 31.8883, 1.58, 0.03], // Castor
  [12.5194, -57.1132, 1.63, 1.59], // Gacrux
  [17.5601, -37.1038, 1.63, -0.22], // Shaula
  // Orion complete
  [5.4189, 6.3497, 1.64, -0.22], // Bellatrix
  [5.5334, -0.2991, 2.23, -0.22], // Mintaka
  [5.6036, -1.2019, 1.69, -0.19], // Alnilam
  [5.6793, -1.9426, 1.77, -0.21], // Alnitak
  [5.7959, -9.6696, 2.06, -0.18], // Saiph
  // Big Dipper (Ursa Major) + Polaris
  [11.0621, 61.751, 1.79, 1.07], // Dubhe
  [11.0307, 56.3824, 2.37, -0.02], // Merak
  [11.8972, 53.6948, 2.44, 0.0], // Phecda
  [12.257, 57.0326, 3.31, 0.08], // Megrez
  [12.9005, 55.9598, 1.77, -0.02], // Alioth
  [13.3988, 54.9254, 2.23, 0.02], // Mizar
  [13.7923, 49.3133, 1.86, -0.19], // Alkaid
  [2.5303, 89.2641, 1.98, 0.6], // Polaris
  [14.8451, 74.1555, 2.08, 1.47], // Kochab
  // Cassiopeia W
  [0.1529, 59.1498, 2.27, 0.34], // Caph
  [0.6751, 56.5373, 2.23, 1.17], // Schedar
  [0.9451, 60.7167, 2.47, -0.15], // Gamma Cas
  [1.4303, 60.2353, 2.68, 0.13], // Ruchbah
  [1.9066, 63.6701, 3.38, -0.15], // Segin
  // Cygnus, Taurus, Auriga, Gemini, Perseus, Pegasus, Andromeda
  [5.4382, 28.6075, 1.65, -0.13], // Elnath
  [5.9921, 44.9474, 1.9, 0.03], // Menkalinan
  [6.6285, 16.3993, 1.93, 0.0], // Alhena
  [3.4054, 49.8612, 1.79, 0.48], // Mirfak
  [3.1361, 40.9556, 2.12, -0.05], // Algol
  [3.7914, 24.1051, 2.87, -0.09], // Alcyone (Pleiades)
  [20.3705, 40.2567, 2.2, 0.68], // Sadr
  [20.7702, 33.9703, 2.46, 1.03], // Gienah Cyg
  [19.512, 27.9597, 3.08, 1.13], // Albireo
  [0.1398, 29.0904, 2.06, -0.11], // Alpheratz
  [1.1622, 35.6206, 2.05, 1.58], // Mirach
  [2.065, 42.3297, 2.26, 1.37], // Almach
  [2.1196, 23.4624, 2.0, 1.15], // Hamal
  [23.0793, 15.2053, 2.49, -0.04], // Markab
  [23.0629, 28.0828, 2.42, 1.67], // Scheat
  [21.7364, 9.875, 2.39, 1.53], // Enif
  // Leo, Scorpius, Sagittarius, Carina, Vela, Pavo, Phoenix
  [11.8177, 14.5721, 2.14, 0.09], // Denebola
  [10.3329, 19.8415, 2.08, 1.15], // Algieba
  [17.622, -42.9978, 1.87, 0.4], // Sargas
  [16.0056, -22.6217, 2.32, -0.12], // Dschubba
  [18.4029, -34.3846, 1.85, -0.03], // Kaus Australis
  [18.9211, -26.2967, 2.02, -0.22], // Nunki
  [9.22, -69.7172, 1.68, 0.0], // Miaplacidus
  [8.3752, -59.5095, 1.86, 1.28], // Avior
  [9.1333, -43.4326, 2.21, 1.66], // Suhail
  [8.1589, -47.3366, 1.78, -0.22], // Regor
  [20.4275, -56.7351, 1.94, -0.2], // Peacock
  [0.4381, -42.306, 2.39, 1.09], // Ankaa
  [0.7265, -17.9866, 2.04, 1.02], // Diphda
  [9.4598, -8.6586, 1.98, 1.44], // Alphard
  [15.5781, 26.7147, 2.23, -0.02], // Alphecca
  [17.5822, 12.56, 2.08, 0.15], // Rasalhague
  [17.9434, 51.4889, 2.23, 1.52], // Eltanin
  [7.1399, -26.3932, 1.84, 0.68], // Wezen
  [6.3783, -17.9559, 1.98, -0.23], // Mirzam
  [12.2634, -17.5419, 2.59, -0.11], // Gienah Crv
  [13.854, -47.2884, 2.55, -0.22], // Mu Cen
  [14.1114, -36.37, 2.06, 1.01], // Menkent
  [22.1372, -46.9609, 1.74, -0.13], // Alnair
  [16.8111, -69.0277, 1.92, 1.44], // Atria
];

/**
 * NASA JPL Standish approximate J2000 orbital elements (valid 1800-2050).
 * `[a, aDot, e, eDot, I, IDot, L, LDot, wBar, wBarDot, Omega, OmegaDot]`
 */
const ORBITS = {
  earth: [
    1.00000261, 0.00000562, 0.01671123, -0.00004392, -0.00001531, -0.01294668,
    100.46457166, 35999.37244981, 102.93768193, 0.32327364, 0.0, 0.0,
  ],
  mercury: [
    0.38709927, 0.00000037, 0.20563593, 0.00001906, 7.00497902, -0.00594749,
    252.2503235, 149472.67411175, 77.45779628, 0.16047689, 48.33076593,
    -0.12534081,
  ],
  venus: [
    0.72333566, 0.0000039, 0.00677672, -0.00004107, 3.39467605, -0.0007889,
    181.9790995, 58517.81538729, 131.60246718, 0.00268329, 76.67984255,
    -0.27769418,
  ],
  mars: [
    1.52371034, 0.00001847, 0.0933941, 0.00007882, 1.84969142, -0.00813131,
    -4.55343205, 19140.30268499, -23.94362959, 0.44441088, 49.55953891,
    -0.29257343,
  ],
  jupiter: [
    5.202887, -0.00011607, 0.04838624, -0.00013253, 1.30439695, -0.00183714,
    34.39644051, 3034.74612775, 14.72847983, 0.21252668, 100.47390909,
    0.20469106,
  ],
  saturn: [
    9.53667594, -0.0012506, 0.05386179, -0.00050991, 2.48599187, 0.00193609,
    49.95424423, 1222.49362201, 92.59887831, -0.41897216, 113.66242448,
    -0.28867794,
  ],
};

const PLANET_STYLE = {
  mercury: { name: 'Mercury', color: '#cfd8e3', size: 11 },
  venus: { name: 'Venus', color: '#fff7de', size: 18 },
  mars: { name: 'Mars', color: '#ff8a5b', size: 14 },
  jupiter: { name: 'Jupiter', color: '#f7dfba', size: 16 },
  saturn: { name: 'Saturn', color: '#ebd7a7', size: 14 },
};

/** Julian centuries since J2000.0 for a JS Date. */
export function julianCenturies(date = new Date()) {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  return (jd - 2451545.0) / 36525.0;
}

/** Exact Greenwich Mean Sidereal Time (radians, IAU 1982). */
export function gmstRadians(date = new Date()) {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  const d = jd - 2451545.0;
  const t = d / 36525.0;
  const deg =
    (280.46061837 + 360.98564736629 * d + 0.000387933 * t * t) % 360;
  return ((deg + 360) % 360) * RAD;
}

/** Rotation matrix converting J2000 equatorial inertial vectors into Earth-Fixed ECEF. */
export function eciToFixedMatrix(date = new Date()) {
  const g = gmstRadians(date);
  const c = Math.cos(g);
  const s = Math.sin(g);
  // Row-major arguments: x_ecef = c*x + s*y; y_ecef = -s*x + c*y; z_ecef = z.
  return new Matrix4(c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
}

function helioEcliptic(el, T) {
  const a = el[0] + el[1] * T;
  const e = el[2] + el[3] * T;
  const I = (el[4] + el[5] * T) * RAD;
  const L = (el[6] + el[7] * T) * RAD;
  const wBar = (el[8] + el[9] * T) * RAD;
  const O = (el[10] + el[11] * T) * RAD;
  const w = wBar - O;
  let M = (L - wBar) % (2 * Math.PI);
  if (M > Math.PI) M -= 2 * Math.PI;
  if (M < -Math.PI) M += 2 * Math.PI;
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 6; i++) {
    E -= (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
  }
  const xp = a * (Math.cos(E) - e);
  const yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const cO = Math.cos(O);
  const sO = Math.sin(O);
  const cI = Math.cos(I);
  const sI = Math.sin(I);
  return [
    (cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
    (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
    sw * sI * xp + cw * sI * yp,
  ];
}

/** Real-time geocentric J2000 `(raDeg, decDeg)` for Mercury, Venus, Mars, Jupiter, Saturn. */
export function computePlanets(date = new Date()) {
  const T = julianCenturies(date);
  const earth = helioEcliptic(ORBITS.earth, T);
  const cosE = Math.cos(OBLIQUITY);
  const sinE = Math.sin(OBLIQUITY);
  const out = [];
  for (const key of ['mercury', 'venus', 'mars', 'jupiter', 'saturn']) {
    const p = helioEcliptic(ORBITS[key], T);
    const gx = p[0] - earth[0];
    const gy = p[1] - earth[1];
    const gz = p[2] - earth[2];
    const xe = gx;
    const ye = gy * cosE - gz * sinE;
    const ze = gy * sinE + gz * cosE;
    const r = Math.hypot(xe, ye, ze) || 1;
    const raDeg = ((Math.atan2(ye, xe) * DEG) % 360 + 360) % 360;
    const decDeg = Math.asin(Math.max(-1, Math.min(1, ze / r))) * DEG;
    out.push({ id: key, ...PLANET_STYLE[key], raDeg, decDeg });
  }
  return out;
}

/** Convert J2000 `(raDeg, decDeg)` to a Cartesian3 on the celestial sphere. */
function skyPoint(raDeg, decDeg, radius = SKY_RADIUS) {
  const ra = raDeg * RAD;
  const dec = decDeg * RAD;
  const cosD = Math.cos(dec);
  return new Cartesian3(
    radius * cosD * Math.cos(ra),
    radius * cosD * Math.sin(ra),
    radius * Math.sin(dec),
  );
}

/** Realistic blackbody star RGB from B-V color index (-0.3 blue -> +1.8 red). */
function bvColor(bv, alpha = 1) {
  const t = Math.max(-0.3, Math.min(1.8, bv));
  let r = 1;
  let g = 1;
  let b = 1;
  if (t < 0.0) {
    const u = (t + 0.3) / 0.3;
    r = 0.68 + 0.28 * u;
    g = 0.82 + 0.16 * u;
    b = 1.0;
  } else if (t < 0.5) {
    const u = t / 0.5;
    r = 0.96 + 0.04 * u;
    g = 0.97 + 0.02 * u;
    b = 1.0 - 0.12 * u;
  } else if (t < 1.2) {
    const u = (t - 0.5) / 0.7;
    r = 1.0;
    g = 0.96 - 0.18 * u;
    b = 0.88 - 0.36 * u;
  } else {
    const u = (t - 1.2) / 0.6;
    r = 1.0;
    g = 0.78 - 0.22 * u;
    b = 0.52 - 0.22 * u;
  }
  return new Color(r, g, b, alpha);
}

/** Convert Galactic `(lRad, bRad)` to J2000 equatorial `(raDeg, decDeg)`. */
function galacticToEquatorial(l, b) {
  const raNGP = 192.85948 * RAD;
  const decNGP = 27.12825 * RAD;
  const lNCP = 122.93192 * RAD;
  const sinB = Math.sin(b);
  const cosB = Math.cos(b);
  const sinD =
    sinB * Math.sin(decNGP) +
    cosB * Math.cos(decNGP) * Math.cos(lNCP - l);
  const dec = Math.asin(Math.max(-1, Math.min(1, sinD)));
  const y = cosB * Math.sin(lNCP - l);
  const x =
    sinB * Math.cos(decNGP) -
    cosB * Math.sin(decNGP) * Math.cos(lNCP - l);
  const ra = ((Math.atan2(y, x) + raNGP) * DEG % 360 + 360) % 360;
  return [ra, dec * DEG];
}

function makeStarSprite() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(16, 16, 0.5, 16, 16, 15);
  rad.addColorStop(0, 'rgba(255,255,255,1)');
  rad.addColorStop(0.22, 'rgba(255,255,255,0.85)');
  rad.addColorStop(0.55, 'rgba(255,255,255,0.22)');
  rad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 32, 32);
  return c;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createCosmos({ scene, mobile, draw }) {
  // Real Sun & real Moon with true solar illumination & lunar phases.
  scene.sun = new Cesium.Sun({ glowFactor: 2.0 });
  scene.moon = new Cesium.Moon({ onlySunLighting: true });

  const stars = scene.primitives.add(new Cesium.PointPrimitiveCollection());
  const glow = scene.primitives.add(new Cesium.BillboardCollection());
  const sprite = makeStarSprite();

  // 1. Real J2000 bright stars + constellations.
  for (const [raH, decDeg, mag, bv] of BRIGHT_STARS) {
    const pos = skyPoint(raH * 15, decDeg);
    const bright = Math.max(0.28, Math.min(1, 1.05 - (mag + 1.5) * 0.14));
    const col = bvColor(bv, bright);
    stars.add({
      position: pos,
      color: col,
      pixelSize: Math.max(1.8, Math.min(4.2, 3.6 - mag * 0.55)),
    });
    if (sprite && mag <= 1.7) {
      glow.add({
        image: sprite,
        imageId: 'cosmos-star',
        position: pos,
        color: bvColor(bv, Math.min(0.95, 0.72 + (1.7 - mag) * 0.12)),
        width: Math.round(10 + (1.7 - mag) * 5),
        height: Math.round(10 + (1.7 - mag) * 5),
      });
    }
  }

  // 2. Real Galactic Plane Milky Way + deep-sky background stars (deterministic).
  const rng = mulberry32(20270102);
  const milkyCount = mobile ? 360 : 1000;
  const fieldCount = mobile ? 220 : 620;
  for (let i = 0; i < milkyCount; i++) {
    const l = rng() * 2 * Math.PI;
    // Gaussian spread around Galactic plane (b ~ +/- 11 deg).
    const u = Math.max(1e-6, rng());
    const v = rng();
    const gNorm = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    const b = Math.max(-0.55, Math.min(0.55, gNorm * 0.16));
    const [raDeg, decDeg] = galacticToEquatorial(l, b);
    const bv = -0.15 + rng() * 1.3;
    const alpha = 0.22 + rng() * 0.45;
    stars.add({
      position: skyPoint(raDeg, decDeg),
      color: bvColor(bv, alpha),
      pixelSize: 1.0 + rng() * 1.2,
    });
  }
  for (let i = 0; i < fieldCount; i++) {
    const raDeg = rng() * 360;
    const decDeg = Math.asin(2 * rng() - 1) * DEG;
    const bv = -0.1 + rng() * 1.5;
    stars.add({
      position: skyPoint(raDeg, decDeg),
      color: bvColor(bv, 0.24 + rng() * 0.5),
      pixelSize: 1.0 + rng() * 1.4,
    });
  }

  // 3. Real-time Planets (Mercury, Venus, Mars, Jupiter, Saturn).
  const planetNodes = [];
  if (sprite) {
    for (const p of computePlanets(new Date())) {
      const bb = glow.add({
        image: sprite,
        imageId: 'cosmos-star',
        position: skyPoint(p.raDeg, p.decDeg),
        color: Color.fromCssColorString(p.color),
        width: p.size,
        height: p.size,
      });
      planetNodes.push({ id: p.id, bb });
    }
  }

  function syncSky() {
    const now = new Date();
    const mat = eciToFixedMatrix(now);
    stars.modelMatrix = mat;
    glow.modelMatrix = mat;
    const fresh = computePlanets(now);
    fresh.forEach((p, idx) => {
      if (planetNodes[idx]) {
        planetNodes[idx].bb.position = skyPoint(p.raDeg, p.decDeg);
      }
    });
  }
  syncSky();

  let lastSync = Date.now();
  let visible = true;

  function setVisibility(heightM, moodGrade = 0) {
    // Full stars in space (> 120 km) or at dusk/night; hide in midday low sky.
    const show = heightM > 120_000 || moodGrade >= 0.65;
    if (show !== visible) {
      visible = show;
      stars.show = show;
      glow.show = show;
      draw();
    }
    const now = Date.now();
    if (show && now - lastSync > 60_000) {
      lastSync = now;
      syncSky();
    }
  }

  return {
    setVisibility,
    syncSky,
    destroy() {
      scene.primitives.remove(stars);
      scene.primitives.remove(glow);
    },
  };
}
