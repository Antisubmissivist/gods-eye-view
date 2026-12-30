/**
 * Zero-cost public voice & AI command session powered by browser Web Speech API
 * + OpenCode Go (`/api/openai/voice-command`).
 *
 * Replaces paid OpenAI Realtime WebRTC for public cloud visitors:
 *   - Uses native browser SpeechRecognition (zh-CN / ja-JP / en-US auto-matched).
 *   - Falls back cleanly to an inline prompt when a browser lacks SpeechRecognition.
 *   - Sends the transcript to `/api/openai/voice-command` and executes every
 *     returned action through `runAction(name, args)`.
 */
function resolveSpeechLang() {
  const htmlLang = (document.documentElement?.lang || '').toLowerCase();
  if (htmlLang.startsWith('zh')) return 'zh-CN';
  if (htmlLang.startsWith('ja')) return 'ja-JP';
  return 'en-US';
}

function speakBrief(text, lang) {
  try {
    if (!text || typeof window === 'undefined' || !window.speechSynthesis) {
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang;
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  } catch {
    // Speech output is purely optional.
  }
}

export function createOpenCodeVoiceSession({
  emit,
  runAction,
  signal,
  endpoint = '/api/openai/voice-command',
}) {
  let active = false;
  let recognition = null;
  let inflightAbort = null;

  async function executeTranscript(transcript, { speak = true } = {}) {
    const clean = String(transcript || '').trim();
    if (!clean) {
      active = false;
      emit({ type: 'state', state: 'idle', detail: 'Voice off' });
      return;
    }

    const lang = resolveSpeechLang();
    emit({ type: 'transcript', text: clean });
    emit({
      type: 'state',
      state: 'executing',
      detail: clean.length > 42 ? `${clean.slice(0, 42)}…` : clean,
    });

    inflightAbort?.abort();
    inflightAbort = new AbortController();
    const reqSignal = AbortSignal.any(
      [signal, inflightAbort.signal].filter(Boolean),
    );

    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transcript: clean, language: lang }),
        signal: reqSignal,
        cache: 'no-store',
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data?.error || `Command failed (HTTP ${resp.status})`);
      }

      const actions = Array.isArray(data?.actions) ? data.actions : [];
      for (const action of actions) {
        if (!action?.name) continue;
        try {
          await runAction(action.name, action.arguments || {});
        } catch {
          // Continue executing remaining actions if one rejects.
        }
      }

      const reply = String(data?.reply || 'Done.').trim();
      if (speak) speakBrief(reply, lang);
      active = false;
      emit({ type: 'completion', reply, actions });
      emit({ type: 'state', state: 'idle', detail: reply });
    } catch (error) {
      if (error?.name === 'AbortError') return;
      active = false;
      emit({
        type: 'state',
        state: 'error',
        detail: error?.message || 'AI command failed',
      });
    }
  }

  function stopRecognition() {
    if (recognition) {
      try {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.abort();
      } catch {
        /* no-op */
      }
      recognition = null;
    }
  }

  return {
    capabilities: { costControls: false, pushToTalk: false },

    async start() {
      if (active || signal?.aborted) return;
      active = true;

      const SpeechRec =
        typeof window !== 'undefined'
          ? window.SpeechRecognition || window.webkitSpeechRecognition
          : null;

      if (!SpeechRec) {
        // Fallback for browsers without Web Speech API (e.g. Firefox): text prompt.
        const typed =
          typeof window !== 'undefined'
            ? window.prompt(
                'AI Command (e.g. "Fly to Tokyo and show flights" / "飞到东京，打开航班和卫星"):',
              )
            : null;
        if (!typed || !typed.trim()) {
          active = false;
          emit({ type: 'state', state: 'idle', detail: 'Voice off' });
          return;
        }
        await executeTranscript(typed, { speak: false });
        return;
      }

      stopRecognition();
      const rec = new SpeechRec();
      recognition = rec;
      rec.lang = resolveSpeechLang();
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.continuous = false;

      let gotFinal = false;

      rec.onstart = () => {
        if (!active) return;
        emit({
          type: 'state',
          state: 'listening',
          detail: 'Listening — speak a command',
        });
      };

      rec.onresult = (event) => {
        if (!active) return;
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res?.[0]?.transcript || '';
          if (res.isFinal) finalText += text;
          else interim += text;
        }
        if (interim && !finalText) {
          emit({
            type: 'state',
            state: 'listening',
            detail: interim.trim().slice(0, 48),
          });
        }
        if (finalText.trim()) {
          gotFinal = true;
          stopRecognition();
          void executeTranscript(finalText.trim(), { speak: true });
        }
      };

      rec.onerror = (event) => {
        stopRecognition();
        if (!active) return;
        active = false;
        const code = event?.error || 'speech-error';
        if (code === 'no-speech' || code === 'aborted') {
          emit({ type: 'state', state: 'idle', detail: 'No speech detected' });
          return;
        }
        emit({
          type: 'state',
          state: 'error',
          detail:
            code === 'not-allowed'
              ? 'Microphone permission denied'
              : `Speech recognition error (${code})`,
        });
      };

      rec.onend = () => {
        recognition = null;
        if (active && !gotFinal) {
          active = false;
          emit({ type: 'state', state: 'idle', detail: 'Voice off' });
        }
      };

      try {
        rec.start();
      } catch (error) {
        stopRecognition();
        active = false;
        emit({
          type: 'state',
          state: 'error',
          detail: error?.message || 'Could not start speech recognition',
        });
      }
    },

    stop({ preserveStatus = false } = {}) {
      active = false;
      stopRecognition();
      inflightAbort?.abort();
      inflightAbort = null;
      if (!preserveStatus) {
        emit({ type: 'state', state: 'idle', detail: 'Voice off' });
      }
    },

    async sendText(text) {
      if (signal?.aborted) return;
      active = true;
      await executeTranscript(text, { speak: false });
    },

    sendMapEvent() {
      // No persistent WebRTC channel to push passive map events into.
    },
  };
}
