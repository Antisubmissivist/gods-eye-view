/**
 * Pure online booking jump helper (zero local port / zero desktop daemon).
 *
 * Opens the pre-filled booking page in a new browser tab and copies concise
 * trip parameters (date, train, station, E-seat window preference) to the
 * clipboard when helpful so the visitor lands straight on selection/payment.
 */

const ALLOWED_HOSTS = new Set([
  'travel.rakuten.co.jp',
  'kw.travel.rakuten.co.jp',
  'hb.afl.rakuten.co.jp',
  'www.booking.com',
  'www.google.com',
  'www.skyscanner.jp',
  'shinkansen2.jr-central.co.jp',
  'smart-ex.jp',
  'www.eki-net.com',
  'transit.yahoo.co.jp',
]);

export function safeBookingUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' || !ALLOWED_HOSTS.has(u.hostname)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Build a Yahoo! Transit pre-filled search URL (station names + exact date/time). */
export function yahooTransitLink({ from, to, date, departs }) {
  const params = new URLSearchParams({
    from: String(from || ''),
    to: String(to || ''),
    type: '1',
    ticket: 'ic',
    expkind: '1',
    ws: '3',
    s: '0',
    al: '1',
    shin: '1',
    ex: '1',
    hb: '1',
    lb: '1',
    sr: '1',
  });
  if (/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    const [y, m, d] = date.split('-');
    params.set('y', y);
    params.set('m', m);
    params.set('d', d);
  }
  if (/^\d{2}:\d{2}/.test(departs || '')) {
    const [hh, mm] = departs.split(':');
    params.set('hh', hh);
    params.set('m1', mm[0]);
    params.set('m2', mm[1]);
  }
  return `https://transit.yahoo.co.jp/search/result?${params}`;
}

/** Official JR Shinkansen booking portal for a given train line. */
export function shinkansenPortal(line = '') {
  const isEast = /はやぶさ|やまびこ|かがやき|はくたか|とき|こまち|つばさ/i.test(
    String(line),
  );
  return isEast
    ? {
        name: 'JR Ekinet',
        url: 'https://www.eki-net.com/Personal/top/index',
      }
    : {
        name: 'SmartEX',
        url: 'https://shinkansen2.jr-central.co.jp/RSV_P/smart_index.htm',
      };
}

/** Open a pre-filled online booking tab and copy trip details for instant paste. */
export function openOnlineBooking(payload) {
  let targetUrl = null;
  let note = '';
  if (payload?.kind === 'shinkansen') {
    const portal = shinkansenPortal(payload.line);
    targetUrl = portal.url;
    note = `${payload.date || ''} ${payload.departs || ''} ${payload.from || ''} → ${payload.to || ''} (${payload.line || 'Shinkansen'})`;
  } else if (payload?.url) {
    targetUrl = safeBookingUrl(payload.url);
    note = payload.name || `${payload.fromCode || ''} → ${payload.toCode || ''}`;
  }
  if (!targetUrl) return false;
  if (note && navigator.clipboard?.writeText) {
    void navigator.clipboard.writeText(note).catch(() => {});
  }
  window.open(targetUrl, '_blank', 'noopener');
  return true;
}
