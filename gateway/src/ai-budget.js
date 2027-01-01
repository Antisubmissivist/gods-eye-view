/**
 * One site-wide daily budget for AI calls.
 *
 * The per-IP limit in ai-handlers.js lives in the memory of a single Worker
 * instance, so changing IP or data center resets it. This counter is a single
 * Durable Object: every caller in the world draws from the same budget, and the
 * shared AI subscription cannot be emptied through this public endpoint.
 */
export const AI_CALLS_PER_DAY = 300;

export class AiBudget {
  constructor(ctx) {
    this.storage = ctx.storage;
  }

  async fetch() {
    const day = new Date().toISOString().slice(0, 10);
    const saved = await this.storage.get('budget');
    const used = saved?.day === day ? saved.used : 0;
    if (used >= AI_CALLS_PER_DAY) return Response.json({ ok: false, used });
    await this.storage.put('budget', { day, used: used + 1 });
    return Response.json({ ok: true, used: used + 1 });
  }
}

/** True if this call may reach an AI provider. No counter means no AI. */
export async function takeAiCall(env) {
  try {
    const stub = env.AI_BUDGET.get(env.AI_BUDGET.idFromName('global'));
    const { ok, used } = await (await stub.fetch('https://budget/')).json();
    if (!ok) console.warn(`[AI budget] daily limit reached (${used})`);
    return ok === true;
  } catch (error) {
    console.error('[AI budget] unavailable', error?.message || String(error));
    return false;
  }
}
