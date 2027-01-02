/**
 * Local weather, real solar lighting grade, and lightweight screen rain/snow.
 *
 * Uses the existing free `/api/weather-effects` Open-Meteo proxy when close to
 * a city (< 45 km). Runs zero animation frames when skies are clear.
 */

const WEATHER_BELOW = 45_000;
const GRID_DEG = 0.15;

/** Rough solar elevation angle (degrees) at (lat, lon) for a given Date. */
export function sunElevation(latDeg, lonDeg, date = new Date()) {
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const day = Math.floor((date.getTime() - start) / 86_400_000);
  const decl = -23.44 * Math.cos(rad * ((360 / 365) * (day + 10)));
  const utcHours =
    date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const solarHours = (utcHours + lonDeg / 15 + 24) % 24;
  const hourAngle = (solarHours - 12) * 15;
  const sinEl =
    Math.sin(latDeg * rad) * Math.sin(decl * rad) +
    Math.cos(latDeg * rad) *
      Math.cos(decl * rad) *
      Math.cos(hourAngle * rad);
  return Math.asin(Math.max(-1, Math.min(1, sinEl))) / rad;
}

/** Map Open-Meteo WMO weather code to precipitation kind and intensity. */
export function weatherKind(code) {
  const n = Number(code);
  if (!Number.isFinite(n)) return { kind: 'clear', rain: 0, snow: 0 };
  if (n >= 71 && n <= 77) return { kind: 'snow', rain: 0, snow: 0.85 };
  if (n >= 85 && n <= 86) return { kind: 'snow', rain: 0, snow: 1 };
  if (n >= 95) return { kind: 'storm', rain: 1, snow: 0 };
  if ((n >= 61 && n <= 67) || (n >= 80 && n <= 82))
    return { kind: 'rain', rain: n >= 65 || n >= 81 ? 0.95 : 0.65, snow: 0 };
  if (n >= 51 && n <= 57) return { kind: 'drizzle', rain: 0.35, snow: 0 };
  if (n === 45 || n === 48) return { kind: 'fog', rain: 0, snow: 0 };
  if (n >= 2 && n <= 3) return { kind: 'cloudy', rain: 0, snow: 0 };
  return { kind: 'clear', rain: 0, snow: 0 };
}

export const MOODS = ['day', 'live', 'sunset', 'rainy_night'];

export function createAtmosphere({
  globe,
  traffic,
  gta,
  plateau,
  fusion,
  canvas,
  onChange,
}) {
  const ctx = canvas.getContext('2d');
  // Default to real local solar lighting and real-time Open-Meteo weather.
  let mode = 'live';
  let local = null;
  let lastGrid = null;
  let busy = false;
  let particles = [];
  let raf = 0;
  let precip = { rain: 0, snow: 0 };

  function resize() {
    const parent = canvas.parentElement;
    if (!parent) return;
    canvas.width = parent.clientWidth;
    canvas.height = parent.clientHeight;
  }
  resize();
  addEventListener('resize', resize);

  function computeGrade() {
    if (mode === 'day') return { grade: 0, wet: 0, rain: 0, snow: 0 };
    if (mode === 'sunset') return { grade: 1, wet: 0.15, rain: 0, snow: 0 };
    if (mode === 'rainy_night')
      return { grade: 2, wet: 1, rain: 0.9, snow: 0 };
    // mode === 'live'
    const center = globe.center();
    const el = sunElevation(center.lat, center.lon);
    let grade = 0;
    if (el < -4) grade = 2;
    else if (el < 8) grade = 1 + (8 - el) / 12;
    else if (el < 18) grade = (18 - el) / 10;
    const wx = weatherKind(local?.weatherCode);
    return {
      grade: Math.max(0, Math.min(2, grade)),
      wet: wx.rain > 0 ? 0.8 : wx.kind === 'fog' ? 0.3 : 0,
      rain: wx.rain,
      snow: wx.snow,
    };
  }

  function startParticles() {
    const active = precip.rain > 0 || precip.snow > 0;
    if (!active) {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles = [];
      return;
    }
    const mobileScale = globe.mobile ? 0.5 : 1;
    const want = Math.round(
      (precip.snow > 0 ? 110 : 90 + precip.rain * 140) * mobileScale,
    );
    if (particles.length !== want) {
      particles = Array.from({ length: want }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        z: 0.5 + Math.random() * 0.9,
      }));
    }
    if (!raf) raf = requestAnimationFrame(tick);
  }

  function tick() {
    raf = 0;
    if (document.hidden || (precip.rain <= 0 && precip.snow <= 0)) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    if (precip.rain > 0) {
      ctx.strokeStyle =
        mode === 'rainy_night'
          ? 'rgba(185, 220, 255, 0.34)'
          : 'rgba(215, 232, 250, 0.28)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      for (const p of particles) {
        const len = 14 + p.z * 16;
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - len * 0.16, p.y + len);
        p.x -= 2.6 * p.z;
        p.y += 17 * p.z;
        if (p.y > h) {
          p.y = -20;
          p.x = Math.random() * (w + 80);
        }
        if (p.x < -20) p.x += w + 40;
      }
      ctx.stroke();
    } else if (precip.snow > 0) {
      ctx.fillStyle = 'rgba(245, 248, 255, 0.72)';
      for (const p of particles) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.2 + p.z * 1.4, 0, Math.PI * 2);
        ctx.fill();
        p.x += Math.sin(p.y * 0.02 + p.z) * 0.6;
        p.y += 1.6 * p.z;
        if (p.y > h) {
          p.y = -6;
          p.x = Math.random() * w;
        }
      }
    }
    raf = requestAnimationFrame(tick);
  }

  function apply() {
    const height = globe.height();
    const low = height < WEATHER_BELOW * 2;
    const state = computeGrade();
    globe.world.setMood(state.grade, state.wet);
    globe.setMoodGrade?.(state.grade);
    plateau?.setMood(state.grade, state.wet);
    fusion?.setMood(state.grade);
    traffic?.setNight(Math.max(0, state.grade - 0.3) / 1.7);
    gta?.setMood(state.grade);
    precip = low
      ? { rain: state.rain, snow: state.snow }
      : { rain: 0, snow: 0 };
    startParticles();
    onChange?.({ mode, weather: local });
  }

  async function pollWeather() {
    if (busy || document.hidden) return;
    if (globe.height() > WEATHER_BELOW) return apply();
    const { lat, lon } = globe.center();
    const key = `${Math.round(lat / GRID_DEG)},${Math.round(lon / GRID_DEG)}`;
    if (key === lastGrid && local) return apply();
    busy = true;
    try {
      const res = await fetch(
        `/api/weather-effects?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}`,
        { signal: AbortSignal.timeout(8_000) },
      );
      if (!res.ok) return;
      const body = await res.json();
      if (body?.weather) {
        lastGrid = key;
        local = {
          tempC: body.weather.temperatureC,
          weatherCode: body.weather.weatherCode,
          kind: weatherKind(body.weather.weatherCode).kind,
          windKph: body.weather.windSpeedKph,
        };
      }
    } catch {
      // Weather is optional ambience; stay quiet if offline.
    } finally {
      busy = false;
      apply();
    }
  }

  globe.scene.camera.moveEnd.addEventListener(() => void pollWeather());
  // Apply initial live sky right away so each place reflects real local weather.
  void pollWeather();

  return {
    get mode() {
      return mode;
    },
    get weather() {
      return local;
    },
    setMode(next) {
      if (!MOODS.includes(next)) return;
      mode = next;
      apply();
      if (mode === 'live') void pollWeather();
    },
    cycle() {
      const i = (MOODS.indexOf(mode) + 1) % MOODS.length;
      this.setMode(MOODS[i]);
      return mode;
    },
    destroy() {
      if (raf) cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
    },
  };
}
