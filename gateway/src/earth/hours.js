/** Opening hours as Google writes them, and whether a place is open now. */
import zoneAt from '@photostructure/tz-lookup';

const DAY_MS = 86_400_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "5-11PM" as "17:00-23:00"; the first half borrows the second's PM. */
export function hours24(text) {
  const clock = (hour, minute = '00', half) =>
    `${String((hour % 12) + (half === 'PM' ? 12 : 0)).padStart(2, '0')}:${minute}`;
  return text.replace(
    /(\d{1,2})(?::(\d\d))?(AM|PM)?-(\d{1,2})(?::(\d\d))?(AM|PM)/g,
    (_, h1, m1, half1, h2, m2, half2) =>
      `${clock(h1, m1, half1 ?? half2)}-${clock(h2, m2, half2)}`,
  );
}

const isoDay = (time) => new Date(time).toISOString().slice(0, 10);

/** Usual hours, and the different ones of the coming week, if any. */
export function readHours(text, now) {
  const [usual, ...others] = hours24(text)
    .replace(/^\[(?!Exception)[^\]]*\]\s*/, '')
    .split(' / ')[0]
    .split(/\s*\[Exception\]\s*/);
  const from = isoDay(now - 2 * DAY_MS);
  const until = isoDay(now + 7 * DAY_MS);
  const special = others
    .flatMap((part) => part.split('; '))
    .filter((part) => {
      const [first, last] = datesOf(part);
      return first && first <= until && last >= from;
    });
  return {
    hours: usual.trim() || null,
    specialHours: special.join('; ') || null,
  };
}

function datesOf(part) {
  const [first, last = first] =
    part.split(': ')[0].match(/\d{4}-\d\d-\d\d/g) ?? [];
  return [first, last];
}

function coversDay(days, weekday) {
  return days.split(', ').some((span) => {
    const [first, last = first] = span.split('-').map((d) => DAYS.indexOf(d));
    return first <= last
      ? weekday >= first && weekday <= last
      : weekday >= first || weekday <= last;
  });
}

const minutes = (clock) =>
  Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** Opening times of one day as minutes; an end after midnight exceeds 1440. */
function spansOn(date, { hours, specialHours }) {
  const weekday = new Date(`${date}T00:00Z`).getUTCDay();
  const special = (specialHours?.split('; ') ?? []).find((part) => {
    const [first, last] = datesOf(part);
    return first <= date && date <= last;
  });
  const line =
    special ??
    hours
      .split('; ')
      .find((part) => coversDay(part.slice(0, part.indexOf(': ')), weekday));
  // Google leaves out the days on which a place is closed.
  if (!line) return [];
  const times = line.slice(line.indexOf(': ') + 2);
  if (/24 hours/.test(times)) return [[0, 1440]];
  return [...times.matchAll(/(\d\d:\d\d)-(\d\d:\d\d)/g)].map(
    ([, open, close]) => {
      const start = minutes(open);
      const end = minutes(close);
      return [start, end > start ? end : end + 1440];
    },
  );
}

/** True or false at the place's own local time; null without known hours. */
export function openNow(place, now) {
  if (!place.hours) return null;
  // Swedish writes dates as 2027-01-01 21:05.
  const [date, clock] = new Date(now)
    .toLocaleString('sv-SE', { timeZone: zoneAt(place.lat, place.lon) })
    .split(' ');
  const time = minutes(clock.slice(0, 5));
  const inside = (spans, at) =>
    spans.some(([start, end]) => at >= start && at < end);
  const yesterday = isoDay(Date.parse(`${date}T00:00Z`) - DAY_MS);
  return (
    inside(spansOn(date, place), time) ||
    inside(spansOn(yesterday, place), time + 1440)
  );
}
