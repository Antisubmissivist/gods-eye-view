import { createVoiceCommands as bindVoiceCommands } from './sessionCommands.js';
import { createOpenCodeVoiceSession } from './opencodeVoiceSession.js';

/** Default composition; callers may supply another session adapter factory. */
export function createVoiceCommands(options) {
  return bindVoiceCommands({
    createSession: createOpenCodeVoiceSession,
    ...options,
  });
}
