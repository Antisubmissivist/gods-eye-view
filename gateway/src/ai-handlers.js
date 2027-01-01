/**
 * Workers-native AI handlers powered by OpenCode Go (`glm-5.3-flash`).
 *
 * Replaces paid OpenAI Responses + OpenAI Realtime WebRTC with:
 *   1. POST /api/openai/hud-summary   -> 5-word intelligence HUD summary (10m Edge Cache)
 *   2. POST /api/openai/voice-command -> Natural-language command -> GEV tool calls
 *
 * Zero quota polling. Passive graceful degradation on 429 / upstream errors.
 */
import { GEV_REALTIME_TOOLS } from '../../server/providers/openai/tools.js';
import { takeAiCall, takeBackupCall } from './ai-budget.js';

const OPENCODE_GO_URL = 'https://opencode.ai/inference/go/openai/v1/chat/completions';
const OPENCODE_MODEL = 'glm-5.3-flash';
const WORKERS_AI_FALLBACK_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const OPENCODE_UA = 'antist-ai-gods-eye/1.0 (+https://antist.ai/gods-eye/)';

async function runWorkersAiText(env, messages, maxTokens, temperature = 0.2) {
  if (!env?.AI || typeof env.AI.run !== 'function') return null;
  if (!(await takeBackupCall(env))) return null;
  try {
    const res = await env.AI.run(WORKERS_AI_FALLBACK_MODEL, {
      messages,
      max_tokens: maxTokens,
      temperature,
    });
    const text =
      typeof res?.response === 'string'
        ? res.response
        : typeof res?.choices?.[0]?.message?.content === 'string'
          ? res.choices[0].message.content
          : '';
    return text.trim() || null;
  } catch {
    return null;
  }
}

const HUD_CACHE_TTL_SEC = 600; // 10 min edge cache per normalized context
const HUD_RATE_PER_MIN = 15;
const VOICE_RATE_PER_MIN = 12;

/** Core high-value actions exposed to public voice/text commands. */
const VOICE_ALLOWED_ACTIONS = new Set([
  'fly_to_location',
  'zoom_to_globe',
  'adjust_camera_zoom',
  'move_camera',
  'set_layer_visibility',
  'set_visual_style',
  'set_panel_open',
  'show_data_layers_menu',
  'select_nearest_aircraft',
  'control_cctv',
  'control_radio',
  'control_scene',
  'set_hud',
  'set_context_mode',
  'set_map_stack',
  'frame_overhead',
  'stop_tracking',
  'next_iss_pass',
]);

const OPENAI_CHAT_TOOLS = GEV_REALTIME_TOOLS.filter((tool) =>
  VOICE_ALLOWED_ACTIONS.has(tool.name),
).map((tool) => ({
  type: 'function',
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}));

// Lightweight per-isolate sliding-window rate limiter (defense against abuse).
const rateBuckets = new Map();

export function checkRateLimit(bucketName, ip, maxPerMin) {
  const now = Date.now();
  const key = `${bucketName}:${ip}`;
  let entry = rateBuckets.get(key);
  if (!entry || now - entry.windowStart >= 60_000) {
    entry = { windowStart: now, count: 0 };
  }
  entry.count += 1;
  rateBuckets.set(key, entry);
  if (rateBuckets.size > 500) {
    for (const [k, v] of rateBuckets) {
      if (now - v.windowStart >= 60_000) rateBuckets.delete(k);
    }
  }
  return entry.count <= maxPerMin;
}

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function clientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function toFiveWordHudSummary(value) {
  return String(value || '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5)
    .join(' ');
}

export async function handleHudSummary(request, env, ctx) {
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const apiKey = String(env.OPENCODE_API_KEY || '').trim();
  if (!apiKey && !env?.AI) {
    return Response.json(
      { summary: null, error: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = clientIp(request);
  if (!checkRateLimit('hud', ip, HUD_RATE_PER_MIN)) {
    return Response.json(
      { summary: null, error: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let rawBody = '';
  try {
    rawBody = (await request.text()).slice(0, 16_384);
  } catch {
    return Response.json({ summary: null, error: 'Bad request' }, { status: 400 });
  }

  let context = {};
  try {
    context = JSON.parse(rawBody || '{}');
  } catch {
    return Response.json({ summary: null, error: 'Invalid JSON' }, { status: 400 });
  }

  const canonicalContext = JSON.stringify(context);
  const hash = await sha256Hex(canonicalContext);
  const cache = caches.default;
  const cacheKey = new Request(`https://cache.antist.ai/gev/hud/${hash}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    const headers = new Headers(cached.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('X-GEV-Cache', 'HIT');
    return new Response(cached.body, { status: 200, headers });
  }

  if (!(await takeAiCall(env))) {
    return Response.json(
      { summary: null, error: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const hudMessages = [
    {
      role: 'system',
      content: [
        "Write one concise intelligence-HUD summary for God's Eye View.",
        'Use only the supplied place, street, nearby-place, and enabled-layer text labels.',
        'Prefer the clearest named place and include a relevant enabled layer only when useful.',
        'Do not infer from coordinates or invent a place.',
        'Output exactly five words with no title, punctuation, markdown, or introductory phrase.',
      ].join(' '),
    },
    { role: 'user', content: canonicalContext },
  ];

  try {
    let rawText = '';
    let providerHeader = 'opencode';

    if (apiKey) {
      const sessionHash = (await sha256Hex(`hud:${ip}`)).slice(0, 16);
      try {
        const resp = await fetch(OPENCODE_GO_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'User-Agent': OPENCODE_UA,
            'x-opencode-session': `gev-hud-${sessionHash}`,
          },
          body: JSON.stringify({
            model: OPENCODE_MODEL,
            temperature: 0.2,
            max_tokens: 48,
            messages: hudMessages,
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (resp.ok) {
          const data = await resp.json().catch(() => ({}));
          rawText = data?.choices?.[0]?.message?.content || '';
        }
      } catch {
        // Fall through to Workers AI fallback below.
      }
    }

    if (!rawText) {
      const fb = await runWorkersAiText(env, hudMessages, 48, 0.2);
      if (fb) {
        rawText = fb;
        providerHeader = 'workers-ai-fallback';
      }
    }

    const summary = toFiveWordHudSummary(rawText);
    const payload = JSON.stringify({ summary: summary || null, error: null });

    if (summary) {
      const cacheResp = new Response(payload, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${HUD_CACHE_TTL_SEC}`,
          'X-GEV-AI-Provider': providerHeader,
        },
      });
      ctx.waitUntil(cache.put(cacheKey, cacheResp.clone()));
    }

    return new Response(payload, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-GEV-Cache': 'MISS',
        'X-GEV-AI-Provider': providerHeader,
      },
    });
  } catch {
    return Response.json(
      { summary: null, error: null },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

export async function handleVoiceCommand(request, env) {
  if (request.method !== 'POST') {
    return Response.json(
      { error: 'Method not allowed' },
      { status: 405, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const apiKey = String(env.OPENCODE_API_KEY || '').trim();
  if (!apiKey && !env?.AI) {
    return Response.json(
      { error: 'AI command service is not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const ip = clientIp(request);
  if (!checkRateLimit('voice', ip, VOICE_RATE_PER_MIN)) {
    return Response.json(
      { error: 'Too many commands — wait a moment and try again.' },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  let body;
  try {
    body = JSON.parse((await request.text()).slice(0, 8192) || '{}');
  } catch {
    return Response.json(
      { error: 'Invalid JSON body' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const transcript = String(body?.transcript || '').trim().slice(0, 500);
  const language = String(body?.language || 'en').trim().slice(0, 16);
  if (!transcript) {
    return Response.json(
      { error: 'Empty command' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (!(await takeAiCall(env))) {
    return Response.json(
      { error: "Today's AI commands are used up. They return at 00:00 UTC." },
      { status: 429, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const fallbackVoiceViaWorkersAi = async () => {
    const allowedList = Array.from(VOICE_ALLOWED_ACTIONS).join(', ');
    const fbRaw = await runWorkersAiText(
      env,
      [
        {
          role: 'system',
          content: [
            "You are the tactical voice copilot for God's Eye View (3D Earth globe).",
            `Return ONLY valid raw JSON: {"reply":"short reply under 18 words in ${language}","actions":[{"name":"<tool>","arguments":{...}}]}.`,
            `Allowed tool names: ${allowedList}.`,
            'For fly_to_location use locationId (austin/sf/nyc/tokyo/london/paris/dubai/dc) or query. For set_layer_visibility use layerId (flights/military/satellites/earthquakes/firms/traffic/bikeshare/transit/cctv/radio/launches/installations/cables/ships) and enabled (boolean). For set_visual_style use style (normal/retro/surveillance/thermal/anime/noir/snow).',
          ].join(' '),
        },
        { role: 'user', content: transcript },
      ],
      320,
      0.1,
    );
    if (!fbRaw) return null;
    try {
      const cleaned = fbRaw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
      const parsed = JSON.parse(cleaned);
      const actions = (Array.isArray(parsed?.actions) ? parsed.actions : [])
        .filter((a) => a?.name && VOICE_ALLOWED_ACTIONS.has(a.name))
        .slice(0, 4)
        .map((a) => ({
          name: a.name,
          arguments: a.arguments && typeof a.arguments === 'object' ? a.arguments : {},
        }));
      const reply = String(parsed?.reply || '').trim() || 'Command executed.';
      return Response.json(
        { reply, actions },
        {
          status: 200,
          headers: {
            'Cache-Control': 'no-store',
            'X-GEV-AI-Provider': 'workers-ai-fallback',
          },
        },
      );
    } catch {
      return null;
    }
  };

  try {
    if (!apiKey) {
      const fbResp = await fallbackVoiceViaWorkersAi();
      if (fbResp) return fbResp;
      return Response.json(
        { error: 'AI command service unavailable.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const sessionHash = (await sha256Hex(`voice:${ip}`)).slice(0, 16);
    const resp = await fetch(OPENCODE_GO_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'User-Agent': OPENCODE_UA,
        'x-opencode-session': `gev-voice-${sessionHash}`,
      },
      body: JSON.stringify({
        model: OPENCODE_MODEL,
        temperature: 0.1,
        max_tokens: 320,
        tools: OPENAI_CHAT_TOOLS,
        tool_choice: 'auto',
        messages: [
          {
            role: 'system',
            content: [
              "You are the tactical voice copilot for God's Eye View, a 3D Earth intelligence globe.",
              'Translate the user command into 1 to 3 tool calls using the provided tools whenever the user asks to navigate, zoom, toggle data layers (flights, military, satellites, earthquakes, firms, traffic, bikeshare, transit, cctv, radio, launches, installations, cables, ships), change visual style (normal, retro, surveillance, thermal, anime, noir, snow), open panels, play radio/CCTV, or query view state.',
              `Reply briefly (under 18 words) in the user's language (hint: ${language}).`,
              'Prefer exact preset locationId when matching austin/sf/nyc/tokyo/london/paris/dubai/dc, otherwise pass query to fly_to_location.',
            ].join(' '),
          },
          { role: 'user', content: transcript },
        ],
      }),
      signal: AbortSignal.timeout(18_000),
    });

    if (!resp.ok) {
      const fbResp = await fallbackVoiceViaWorkersAi();
      if (fbResp) return fbResp;
      if (resp.status === 429) {
        return Response.json(
          { error: 'AI copilot is busy right now. Try again shortly.' },
          { status: 429, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return Response.json(
        { error: `AI command upstream error (${resp.status})` },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const data = await resp.json().catch(() => ({}));
    const message = data?.choices?.[0]?.message || {};
    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];

    const actions = [];
    for (const tc of toolCalls.slice(0, 4)) {
      const name = tc?.function?.name;
      if (!name || !VOICE_ALLOWED_ACTIONS.has(name)) continue;
      let args = {};
      try {
        args =
          typeof tc.function.arguments === 'string'
            ? JSON.parse(tc.function.arguments || '{}')
            : tc.function.arguments || {};
      } catch {
        args = {};
      }
      actions.push({ name, arguments: args });
    }

    const reply =
      String(message.content || '').trim() ||
      (actions.length > 0
        ? `Executed ${actions.map((a) => a.name).join(', ')}`
        : 'Command understood.');

    return Response.json(
      { reply, actions },
      {
        status: 200,
        headers: { 'Cache-Control': 'no-store', 'X-GEV-AI-Provider': 'opencode' },
      },
    );
  } catch {
    const fbResp = await fallbackVoiceViaWorkersAi();
    if (fbResp) return fbResp;
    return Response.json(
      { error: 'AI command request timed out or failed.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
