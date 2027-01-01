/**
 * Street pictures, for walking in first person.
 *
 * The page uses Google's own viewer. Opening it is billed above 5,000 a month;
 * walking on and looking around inside it is not. So its key is handed out at
 * most 120 times a day. Google stops at 130 (quota "Map loads per day" of the
 * project antist-earth-maps), but its count runs some seconds late and may let
 * a few more through: 31 full days are about 4,030 of the 5,000.
 */
import { takeCall } from '../ai-budget.js';

export const WALKS_PER_DAY = 120;
const SEARCH_METRES = 300;

/** The browser key for one opening, or null once today's are used up. */
export async function streetKey(env) {
  const key = env.GOOGLE_STREET_KEY?.trim();
  if (!key) return null;
  return (await takeCall(env, 'google-street', WALKS_PER_DAY)) ? key : null;
}

/** Whether pictures exist near a point. This question is free and uncounted. */
export async function streetNear({ lat, lon }, env) {
  const query = new URLSearchParams({
    location: `${lat},${lon}`,
    radius: String(SEARCH_METRES),
    source: 'outdoor',
    key: env.GOOGLE_MAPSTOOLS_KEY?.trim() ?? '',
  });
  const response = await fetch(
    `https://maps.googleapis.com/maps/api/streetview/metadata?${query}`,
    { signal: AbortSignal.timeout(6000) },
  );
  const { status } = await response.json();
  if (status === 'OK') return true;
  if (status === 'ZERO_RESULTS') return false;
  throw new Error(`street pictures: ${status}`);
}
