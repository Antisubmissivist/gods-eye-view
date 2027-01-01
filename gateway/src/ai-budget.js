/**
 * Site-wide daily budgets: one for AI calls, one for each paid-if-exceeded API.
 *
 * The per-IP limit in ai-handlers.js lives in the memory of a single Worker
 * instance, so changing IP or data center resets it. This counter is a single
 * Durable Object: every caller in the world draws from the same budget, and the
 * shared AI subscription cannot be emptied through this public endpoint.
 */
export const AI_CALLS_PER_DAY = 1000;
/**
 * The backup model runs on Cloudflare, where 10,000 neurons a day are free. One
 * question with its tools takes up to about 200 (26,668 per million tokens in,
 * 204,805 out), so more than this could cost money while the main model is down.
 */
export const BACKUP_CALLS_PER_DAY = 50;

export class AiBudget {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch(request) {
    const limit = Number(new URL(request.url).searchParams.get('limit'));
    const day = new Date().toISOString().slice(0, 10);
    const saved = await this.storage.get('budget');
    const used = saved?.day === day ? saved.used : 0;
    if (!(used < limit)) return Response.json({ ok: false, used });
    await this.storage.put('budget', { day, used: used + 1 });
    return Response.json({ ok: true, used: used + 1 });
  }
}

/** Count one call of the named budget. No working counter means no call. */
export async function takeCall(env, name, limit) {
  try {
    const stub = env.AI_BUDGET.get(env.AI_BUDGET.idFromName(name));
    const request = new Request(`https://budget/?limit=${limit}`);
    const { ok, used } = await (await stub.fetch(request)).json();
    if (!ok) console.warn(`[budget] ${name}: daily limit reached (${used})`);
    return ok === true;
  } catch (error) {
    console.error(`[budget] ${name}:`, error?.message || String(error));
    return false;
  }
}

/** True if this call may reach an AI provider. */
export const takeAiCall = (env) => takeCall(env, 'global', AI_CALLS_PER_DAY);

/** True if the backup model may step in once more today. */
export const takeBackupCall = (env) =>
  takeCall(env, 'backup', BACKUP_CALLS_PER_DAY);
