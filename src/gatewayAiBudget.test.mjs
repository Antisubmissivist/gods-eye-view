import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_CALLS_PER_DAY,
  AiBudget,
  BACKUP_CALLS_PER_DAY,
  takeAiCall,
  takeCall,
} from '../gateway/src/ai-budget.js';
import {
  handleHudSummary,
  handleVoiceCommand,
} from '../gateway/src/ai-handlers.js';

function budgetEnv(saved) {
  const data = new Map(saved ? [['budget', saved]] : []);
  const storage = {
    get: async (key) => data.get(key),
    put: async (key, value) => void data.set(key, value),
  };
  const budget = new AiBudget({ storage });
  return { data, AI_BUDGET: { idFromName: (name) => name, get: () => budget } };
}
const today = () => new Date().toISOString().slice(0, 10);

test('the AI budget ends at the daily limit and renews on a new day', async () => {
  const env = budgetEnv({ day: '2020-01-01', used: AI_CALLS_PER_DAY });
  for (let i = 0; i < AI_CALLS_PER_DAY; i++)
    assert.equal(await takeAiCall(env), true);
  assert.equal(await takeAiCall(env), false);
  assert.deepEqual(env.data.get('budget'), {
    day: today(),
    used: AI_CALLS_PER_DAY,
  });
});

test('each budget has its own limit, and a missing limit allows nothing', async () => {
  const env = budgetEnv();
  assert.equal(await takeCall(env, 'google-searchText', 1), true);
  assert.equal(await takeCall(env, 'google-searchText', 1), false);
  assert.equal(
    await takeCall(budgetEnv(), 'google-searchText', undefined),
    false,
  );
});

test('the backup model stays inside what Cloudflare gives for free', async (t) => {
  assert.ok(BACKUP_CALLS_PER_DAY * 200 <= 10_000);
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('the main model is down');
  });
  const voice = async (used) => {
    let backup = 0;
    const env = {
      ...budgetEnv({ day: today(), used }),
      OPENCODE_API_KEY: 'test',
      AI: { run: async () => void (backup += 1) },
    };
    const request = new Request('https://antist.ai/api/openai/x', {
      method: 'POST',
      body: JSON.stringify({ transcript: 'zoom to globe' }),
    });
    await handleVoiceCommand(request, env, { waitUntil() {} });
    return backup;
  };
  assert.ok((await voice(0)) > 0);
  assert.equal(await voice(BACKUP_CALLS_PER_DAY), 0);
});

test('no AI call is made without a working counter', async () => {
  assert.equal(await takeAiCall({}), false);
});

test('a used-up budget stops both endpoints before any provider is asked', async (t) => {
  const asked = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('a provider was asked');
  });
  const previous = globalThis.caches;
  globalThis.caches = {
    default: { match: async () => undefined, put: async () => {} },
  };
  t.after(() => {
    globalThis.caches = previous;
  });
  const env = {
    ...budgetEnv({ day: today(), used: AI_CALLS_PER_DAY }),
    OPENCODE_API_KEY: 'test',
    AI: { run: () => assert.fail('Workers AI was asked') },
  };
  const post = (body) =>
    new Request('https://antist.ai/api/openai/x', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  const ctx = { waitUntil() {} };

  const voice = await handleVoiceCommand(
    post({ transcript: 'zoom to globe' }),
    env,
    ctx,
  );
  assert.equal(voice.status, 429);
  assert.match((await voice.json()).error, /used up/);
  const hud = await handleHudSummary(post({ place: 'Tokyo' }), env, ctx);
  assert.deepEqual(await hud.json(), { summary: null, error: null });
  assert.equal(asked.mock.callCount(), 0);
});
