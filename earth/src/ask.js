/** Send a question and hand over each line of the reply as it arrives. */
export async function askEarth(body, onEvent, signal) {
  const response = await fetch('/api/earth/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(75_000)]),
  });
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}));
    throw Object.assign(new Error(`HTTP ${response.status}`), {
      code: error === 'slow' ? 'slow' : 'model',
    });
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let finished = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      const event = JSON.parse(line);
      finished ||= event.type === 'answer' || event.type === 'error';
      onEvent(event);
    }
  }
  // A cut connection ends the stream quietly; do not leave "looking" forever.
  if (!finished) throw new Error('the reply was cut off');
}
