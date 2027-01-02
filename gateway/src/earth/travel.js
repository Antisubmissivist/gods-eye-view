/**
 * Live travel pricing and booking preparation:
 *  - Japan hotels: Rakuten Travel VacantHotelSearch API (free with RAKUTEN_APP_ID)
 *  - Airfares: Duffel Offer Requests API v2 (optional DUFFEL_ACCESS_TOKEN)
 *  - Keyless fallback: honest pre-filled search links + 3D great-circle arc +
 *    structured booking payloads for the user's own local browser bridge.
 */
import { takeCall } from '../ai-budget.js';
import { distanceKm } from './places.js';

export const RAKUTEN_CALLS_PER_DAY = 1500;
export const DUFFEL_CALLS_PER_DAY = 120;
const AGENT = 'antist-ai-gods-eye/2.0 (+https://antist.ai/gods-eye/)';

/** Major Japanese and international airports for fast city/IATA resolution. */
export const AIRPORTS = [
  { code: 'HND', name: 'Tokyo Haneda', lat: 35.5494, lon: 139.7798, keys: ['hnd', 'haneda', 'tokyo', '東京', '东京', '羽田', 'yokohama', '横浜', '横滨'] },
  { code: 'NRT', name: 'Tokyo Narita', lat: 35.772, lon: 140.3929, keys: ['nrt', 'narita', '成田'] },
  { code: 'ITM', name: 'Osaka Itami', lat: 34.7855, lon: 135.4382, keys: ['itm', 'itami', '伊丹', 'kyoto', '京都', 'osaka', '大阪'] },
  { code: 'KIX', name: 'Kansai International', lat: 34.4347, lon: 135.244, keys: ['kix', 'kansai', '関西', '关西'] },
  { code: 'NGO', name: 'Chubu Centrair', lat: 34.8584, lon: 136.8054, keys: ['ngo', 'nagoya', 'centrair', '名古屋', '中部', 'hamamatsu', '浜松', '滨松'] },
  { code: 'FSZ', name: 'Mt. Fuji Shizuoka', lat: 34.7961, lon: 138.1894, keys: ['fsz', 'shizuoka', '静岡', '静冈'] },
  { code: 'CTS', name: 'New Chitose (Sapporo)', lat: 42.7752, lon: 141.6923, keys: ['cts', 'sapporo', 'chitose', '札幌', '新千歳', '北海道', 'hokkaido'] },
  { code: 'FUK', name: 'Fukuoka', lat: 33.5859, lon: 130.4507, keys: ['fuk', 'fukuoka', '福岡', '福冈'] },
  { code: 'OKA', name: 'Naha (Okinawa)', lat: 26.1958, lon: 127.6459, keys: ['oka', 'naha', 'okinawa', '那覇', '那霸', '沖縄', '冲绳'] },
  { code: 'SDJ', name: 'Sendai', lat: 38.1397, lon: 140.9169, keys: ['sdj', 'sendai', '仙台'] },
  { code: 'HIJ', name: 'Hiroshima', lat: 34.4361, lon: 132.9194, keys: ['hij', 'hiroshima', '広島', '广岛'] },
  { code: 'KOJ', name: 'Kagoshima', lat: 31.8034, lon: 130.7194, keys: ['koj', 'kagoshima', '鹿児島', '鹿儿岛'] },
  { code: 'ICN', name: 'Seoul Incheon', lat: 37.4602, lon: 126.4407, keys: ['icn', 'incheon', 'seoul', 'ソウル', '首尔', '仁川'] },
  { code: 'TPE', name: 'Taipei Taoyuan', lat: 25.0777, lon: 121.2328, keys: ['tpe', 'taipei', 'taoyuan', '台北', '桃園', '桃园'] },
  { code: 'HKG', name: 'Hong Kong', lat: 22.308, lon: 113.9185, keys: ['hkg', 'hong kong', '香港'] },
  { code: 'PVG', name: 'Shanghai Pudong', lat: 31.1443, lon: 121.8083, keys: ['pvg', 'shanghai', 'pudong', '上海', '浦东'] },
  { code: 'PEK', name: 'Beijing Capital', lat: 40.0799, lon: 116.6031, keys: ['pek', 'beijing', '北京'] },
  { code: 'SIN', name: 'Singapore Changi', lat: 1.3644, lon: 103.9915, keys: ['sin', 'singapore', 'changi', '新加坡', 'シンガポール'] },
  { code: 'BKK', name: 'Bangkok Suvarnabhumi', lat: 13.69, lon: 100.7501, keys: ['bkk', 'bangkok', '曼谷', 'バンコク'] },
  { code: 'SFO', name: 'San Francisco', lat: 37.6213, lon: -122.379, keys: ['sfo', 'san francisco', '旧金山', 'サンフランシスコ'] },
  { code: 'LAX', name: 'Los Angeles', lat: 33.9416, lon: -118.4085, keys: ['lax', 'los angeles', '洛杉矶', 'ロサンゼルス'] },
  { code: 'JFK', name: 'New York JFK', lat: 40.6413, lon: -73.7781, keys: ['jfk', 'new york', 'nyc', '纽约', 'ニューヨーク'] },
  { code: 'LHR', name: 'London Heathrow', lat: 51.47, lon: -0.4543, keys: ['lhr', 'london', 'heathrow', '伦敦', 'ロンドン'] },
  { code: 'CDG', name: 'Paris Charles de Gaulle', lat: 49.0097, lon: 2.5479, keys: ['cdg', 'paris', '巴黎', 'パリ'] },
  { code: 'SYD', name: 'Sydney', lat: -33.9399, lon: 151.1753, keys: ['syd', 'sydney', '悉尼', 'シドニー'] },
];

/** Resolve a city name, IATA code or coordinates to the best matching airport. */
export function resolveAirport(query, fallbackPoint = null) {
  const clean = String(query || '').trim().toLowerCase();
  if (clean) {
    const exactCode = AIRPORTS.find((a) => a.code.toLowerCase() === clean);
    if (exactCode) return exactCode;
    const matched = AIRPORTS.find((a) =>
      a.keys.some((k) => clean === k || clean.includes(k)),
    );
    if (matched) return matched;
  }
  if (fallbackPoint && Number.isFinite(fallbackPoint.lat)) {
    return [...AIRPORTS]
      .map((a) => ({ a, km: distanceKm(fallbackPoint, a) }))
      .sort((x, y) => x.km - y.km)[0]?.a ?? null;
  }
  return null;
}

/** Generate an elevated 3D great-circle flight arc (`[lon, lat, altM][]`). */
export function flightArc(from, to, steps = 44) {
  const rad = Math.PI / 180;
  const lat1 = from.lat * rad;
  const lon1 = from.lon * rad;
  const lat2 = to.lat * rad;
  const lon2 = to.lon * rad;
  const d =
    2 *
    Math.asin(
      Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 +
          Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2,
      ),
    );
  const km = d * 6371;
  const peak = Math.min(280_000, Math.max(12_000, km * 85));
  const points = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    let lat;
    let lon;
    if (d < 1e-5) {
      lat = from.lat;
      lon = from.lon;
    } else {
      const a = Math.sin((1 - f) * d) / Math.sin(d);
      const b = Math.sin(f * d) / Math.sin(d);
      const x = a * Math.cos(lat1) * Math.cos(lon1) + b * Math.cos(lat2) * Math.cos(lon2);
      const y = a * Math.cos(lat1) * Math.sin(lon1) + b * Math.cos(lat2) * Math.sin(lon2);
      const z = a * Math.sin(lat1) + b * Math.sin(lat2);
      lat = Math.atan2(z, Math.hypot(x, y)) / rad;
      lon = Math.atan2(y, x) / rad;
    }
    const alt = Math.round(Math.sin(f * Math.PI) * peak);
    points.push([Number(lon.toFixed(4)), Number(lat.toFixed(4)), alt]);
  }
  return points;
}

/** Parse one Rakuten Travel VacantHotelSearch entry into a clean hotel card. */
export function parseRakutenHotel(entry, center) {
  const parts = Array.isArray(entry?.hotel) ? entry.hotel : [];
  const basic = parts.find((p) => p?.hotelBasicInfo)?.hotelBasicInfo;
  const room = parts.find((p) => p?.roomInfo)?.roomInfo;
  if (!basic?.hotelName) return null;
  const lat = Number(basic.latitude);
  const lon = Number(basic.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const roomBasic = Array.isArray(room)
    ? room.find((r) => r?.roomBasicInfo)?.roomBasicInfo
    : null;
  const charge = Array.isArray(room)
    ? room.find((r) => r?.dailyCharge)?.dailyCharge
    : null;
  const priceYen = Number(charge?.total ?? charge?.rakutenCharge ?? basic.hotelMinCharge) || null;
  return {
    id: `rakuten/${basic.hotelNo}`,
    name: basic.hotelName,
    lat,
    lon,
    distanceM: Math.round(distanceKm(center, { lat, lon }) * 1000),
    rating: Number(basic.reviewAverage) || null,
    reviews: Number(basic.reviewCount) || 0,
    priceYen,
    price: priceYen ? `¥${priceYen.toLocaleString('en-US')}` : null,
    planName: roomBasic?.planName?.slice(0, 80) || null,
    address: [basic.address1, basic.address2].filter(Boolean).join('') || null,
    bookingUrl:
      roomBasic?.reserveUrl ||
      basic.planListUrl ||
      basic.hotelInformationUrl ||
      null,
    vacant: true,
  };
}

/** Query live Japanese hotel availability & JPY tax-included prices via Rakuten. */
export async function searchRakutenHotels(
  { area, checkIn, checkOut, adults = 2, maxPriceYen, radiusM = 2000 },
  context,
) {
  const appId = String(context.env?.RAKUTEN_APP_ID || '').trim();
  if (!appId || !checkIn || !checkOut || checkOut <= checkIn) return null;
  const radiusKm = Math.min(3, Math.max(0.5, Number((radiusM / 1000).toFixed(1))));
  const cacheKey = new Request(
    `https://cache.antist.ai/gev/earth/rakuten/v1/${area.lat.toFixed(2)},${area.lon.toFixed(2)}/${checkIn}/${checkOut}/${adults}/${maxPriceYen || 0}/${radiusKm}`,
  );
  const hit = await caches.default.match(cacheKey);
  if (hit) return hit.json();

  if (!(await takeCall(context.env, 'rakuten-hotel', RAKUTEN_CALLS_PER_DAY)))
    return null;

  const params = new URLSearchParams({
    applicationId: appId,
    format: 'json',
    datumType: '1',
    latitude: area.lat.toFixed(5),
    longitude: area.lon.toFixed(5),
    searchRadius: String(radiusKm),
    checkinDate: checkIn,
    checkoutDate: checkOut,
    adultNum: String(Math.min(9, Math.max(1, adults))),
    hits: '8',
    sort: maxPriceYen ? '+roomCharge' : 'standard',
    ...(maxPriceYen ? { maxCharge: String(Math.round(maxPriceYen)) } : {}),
  });
  const affiliateId = String(context.env?.RAKUTEN_AFFILIATE_ID || '').trim();
  if (affiliateId) params.set('affiliateId', affiliateId);

  try {
    const response = await fetch(
      `https://app.rakuten.co.jp/services/api/Travel/VacantHotelSearch/20170426?${params}`,
      { headers: { 'User-Agent': AGENT }, signal: AbortSignal.timeout(9000) },
    );
    if (response.status === 404) return [];
    if (!response.ok) throw new Error(`Rakuten HTTP ${response.status}`);
    const body = await response.json();
    const hotels = (body.hotels ?? [])
      .map((entry) => parseRakutenHotel(entry, area))
      .filter(Boolean);
    context.ctx?.waitUntil(
      caches.default.put(
        cacheKey,
        Response.json(hotels, {
          headers: { 'Cache-Control': 'public, max-age=600' },
        }),
      ),
    );
    return hotels;
  } catch (error) {
    console.warn('[earth] rakuten:', error?.message || error);
    return null;
  }
}

/** Build a Rakuten Travel search URL with dates & occupancy pre-filled. */
export function rakutenSearchLink(placeName, { checkIn, checkOut, adults = 2 } = {}) {
  const params = new URLSearchParams({ f_keyword: placeName || '' });
  if (checkIn && checkOut && checkOut > checkIn) {
    const [y1, m1, d1] = checkIn.split('-');
    const [y2, m2, d2] = checkOut.split('-');
    params.set('f_nen1', y1);
    params.set('f_tuki1', m1);
    params.set('f_hi1', d1);
    params.set('f_nen2', y2);
    params.set('f_tuki2', m2);
    params.set('f_hi2', d2);
  }
  params.set('f_otona_su', String(Math.min(9, Math.max(1, adults))));
  return `https://kw.travel.rakuten.co.jp/keyword/Search.do?${params}`;
}

/** Parse Duffel v2 offers into compact flight choices sorted by total price. */
export function parseDuffelOffers(offers) {
  return (offers ?? [])
    .map((offer) => {
      const slice = offer.slices?.[0];
      const segs = slice?.segments ?? [];
      if (!segs.length) return null;
      const first = segs[0];
      const last = segs[segs.length - 1];
      const carrier = first.marketing_carrier || first.operating_carrier || {};
      const flightNo = [carrier.iata_code, first.flight_number]
        .filter(Boolean)
        .join('');
      return {
        offerId: offer.id,
        airline: carrier.name || carrier.iata_code || 'Airline',
        flight: flightNo || null,
        from: first.origin?.iata_code || null,
        to: last.destination?.iata_code || null,
        departs: String(first.departing_at || '').slice(11, 16),
        arrives: String(last.arriving_at || '').slice(11, 16),
        duration: slice.duration || null,
        stops: Math.max(0, segs.length - 1),
        amount: Number(offer.total_amount) || null,
        currency: offer.total_currency || 'USD',
        price:
          offer.total_amount && offer.total_currency
            ? `${offer.total_currency} ${offer.total_amount}`
            : null,
      };
    })
    .filter((o) => o && o.amount !== null)
    .sort((a, b) => a.amount - b.amount)
    .slice(0, 6);
}

/** Search live airfare offers via Duffel v2 when DUFFEL_ACCESS_TOKEN is set. */
export async function searchDuffelFlights(
  { fromCode, toCode, date, returnDate, adults = 1, cabin = 'economy' },
  context,
) {
  const token = String(context.env?.DUFFEL_ACCESS_TOKEN || '').trim();
  if (!token || !fromCode || !toCode || !date) return null;
  if (!(await takeCall(context.env, 'duffel-flight', DUFFEL_CALLS_PER_DAY)))
    return null;

  const slices = [
    { origin: fromCode, destination: toCode, departure_date: date },
  ];
  if (returnDate && returnDate >= date) {
    slices.push({
      origin: toCode,
      destination: fromCode,
      departure_date: returnDate,
    });
  }
  const passengers = Array.from(
    { length: Math.min(6, Math.max(1, adults)) },
    () => ({ type: 'adult' }),
  );
  try {
    const response = await fetch(
      'https://api.duffel.com/air/offer_requests?return_offers=true',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Duffel-Version': 'v2',
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          data: { slices, passengers, cabin_class: cabin },
        }),
        signal: AbortSignal.timeout(14_000),
      },
    );
    if (!response.ok) throw new Error(`Duffel HTTP ${response.status}`);
    const body = await response.json();
    return parseDuffelOffers(body?.data?.offers);
  } catch (error) {
    console.warn('[earth] duffel:', error?.message || error);
    return null;
  }
}

/** Build direct pre-filled flight booking search URLs (zero key required). */
export function flightBookingLinks({ fromCode, toCode, date, returnDate, adults = 1 }) {
  const q = returnDate
    ? `Flights from ${fromCode} to ${toCode} on ${date} returning ${returnDate} ${adults} adult`
    : `One way flights from ${fromCode} to ${toCode} on ${date} ${adults} adult`;
  const googleFlights = `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`;
  const ymd = (d) => String(d || '').replaceAll('-', '').slice(2);
  const skyscanner = `https://www.skyscanner.jp/transport/flights/${fromCode.toLowerCase()}/${toCode.toLowerCase()}/${ymd(date)}/${returnDate ? `${ymd(returnDate)}/` : ''}?adults=${adults}`;
  return [
    { kind: 'googleFlights', url: googleFlights },
    { kind: 'skyscanner', url: skyscanner },
  ];
}
