/**
 * Checks the model's sentence against the data, and writes a plain sentence
 * from the data when the model is unavailable or got a number wrong.
 */

/** Every number anywhere in the facts, including inside text and field names. */
function collectNumbers(value, into) {
  if (typeof value === 'number') into.push(Math.abs(value));
  else if (typeof value === 'string')
    for (const match of value.matchAll(/\d+(?:\.\d+)?/g))
      into.push(Number(match[0]));
  else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) {
      collectNumbers(key, into);
      collectNumbers(item, into);
    }
  return into;
}

function collectCodes(value, into) {
  if (typeof value === 'string')
    for (const match of value.matchAll(/[A-Z0-9]*[A-Z][A-Z0-9]*\d[A-Z0-9]*/g))
      into.add(match[0]);
  else if (value && typeof value === 'object')
    for (const item of Object.values(value)) collectCodes(item, into);
  return into;
}

/** Numbers in the sentence that the facts do not support. */
export function unsupportedNumbers(sentence, facts, question = '') {
  const known = collectNumbers([facts, question], []);
  let text = String(sentence);
  const codes = [...collectCodes(facts, new Set())];
  for (const code of codes.sort((a, b) => b.length - a.length))
    text = text.split(code).join(' ');
  text = text.replace(/(\d)[,，](?=\d{3}(?!\d))/g, '$1');
  const wrong = [];
  for (const match of text.matchAll(/(\d+(?:\.(\d+))?)\s*(万|億|亿)?/g)) {
    const scale = { 万: 1e4, 億: 1e8, 亿: 1e8 }[match[3]] ?? 1;
    const said = Number(match[1]) * scale;
    const step = scale / 10 ** (match[2]?.length ?? 0);
    const near = (fact) =>
      Math.abs(fact - said) <= Math.max(step * 0.51, fact * 0.01);
    if (!known.some(near)) wrong.push(match[1]);
  }
  return wrong;
}

/** The model saying a source is down. Only true if a lookup really failed. */
export const claimsNoData = (text) =>
  /取不到|无法获取|無法|获取不到|暂时无法|数据不可用|取得できません|取得できない|利用できません|(?:not|un)\s?available|(?:can't|cannot|couldn't|could not) (?:get|access|retrieve)/i.test(
    text,
  );

const PHRASES = {
  en: {
    here: 'this area',
    world: 'the world',
    flights: (f, p) =>
      `${f.airborne} aircraft are in the air within ${f.area.radius_km} km of ${p}.`,
    craft: (a) =>
      ` First on the list is ${a.callsign ?? 'an aircraft without a callsign'} at ${a.altitude_m ?? 'unknown'} m${a.to === 'unknown' ? '; its route is not published.' : `, flying from ${a.from} to ${a.to}.`}`,
    quakes: (f, p) =>
      `${f.count} earthquakes of magnitude ${f.min_magnitude} or more in the past ${f.past_hours} hours, ${p}.`,
    quake: (q) =>
      ` First on the list: magnitude ${q.magnitude}, ${q.place}, ${q.hours_ago} hours ago.`,
    fires: (f, p) =>
      `Satellites made ${f.fire_detections} fire detections in the past 24 hours, ${p}.`,
    fire: (s) => ` The strongest spot is in ${s}.`,
    place: (f) => `This is ${f.name ?? 'the place you asked for'}.`,
    failed: 'That data source is not answering right now. Please try again.',
    partly: ' One of the lookups failed, so that part is not known.',
    scope:
      'I can answer questions about aircraft in the air, earthquakes and fires, or take you to a place.',
  },
  zh: {
    here: '这一带',
    world: '全球',
    flights: (f, p) =>
      `${p}周围 ${f.area.radius_km} 公里内，现在有 ${f.airborne} 架飞机在空中。`,
    craft: (a) =>
      `排在第一的是${a.callsign ? ` ${a.callsign}` : '一架没有呼号的飞机'}，高度 ${a.altitude_m ?? '未知'} 米${a.to === 'unknown' ? '，航线没有公开。' : `，从 ${a.from} 飞往 ${a.to}。`}`,
    quakes: (f, p) =>
      `过去 ${f.past_hours} 小时，${p}记录到 ${f.count} 次 ${f.min_magnitude} 级以上地震。`,
    quake: (q) =>
      `排在第一的是 ${q.magnitude} 级，位置 ${q.place}，${q.hours_ago} 小时前。`,
    fires: (f, p) =>
      `过去 24 小时，卫星在${p}探测到 ${f.fire_detections} 个火点。`,
    fire: (s) => `最强的一处在${s}。`,
    place: (f) => `这里是${f.name ?? '你要找的地方'}。`,
    failed: '这个数据来源现在没有回应，请稍后再试。',
    partly: '其中一项查询没有成功，所以那一部分暂时不能下结论。',
    scope: '我能回答空中的飞机、地震和火点，也能带你去某个地方。',
  },
  ja: {
    here: 'この付近',
    world: '世界全体',
    flights: (f, p) =>
      `${p}から ${f.area.radius_km} km 以内を、いま ${f.airborne} 機が飛んでいます。`,
    craft: (a) =>
      `先頭は${a.callsign ? ` ${a.callsign}` : 'コールサインのない機体'}、高度 ${a.altitude_m ?? '不明'} m${a.to === 'unknown' ? '、路線は公開されていません。' : `、${a.from} から ${a.to} へ向かっています。`}`,
    quakes: (f, p) =>
      `過去 ${f.past_hours} 時間に、${p}でマグニチュード ${f.min_magnitude} 以上の地震が ${f.count} 回ありました。`,
    quake: (q) =>
      `先頭はマグニチュード ${q.magnitude}、${q.place}、${q.hours_ago} 時間前です。`,
    fires: (f, p) =>
      `過去 24 時間に、衛星が${p}で ${f.fire_detections} 件の火災を検知しました。`,
    fire: (s) => `最も強いのは${s}です。`,
    place: (f) => `${f.name ?? 'お探しの場所'}です。`,
    partly: 'なお、照会の一つが失敗したため、その部分は分かっていません。',
    failed:
      'このデータ元はいま応答していません。しばらくしてからお試しください。',
    scope:
      '飛行中の航空機、地震、火災についてお答えできます。場所への移動もできます。',
  },
};

export const phrases = (lang) => PHRASES[lang] ?? PHRASES.en;

function describeFacts(facts, words) {
  if (facts.error) return words.failed;
  const place =
    facts.area === 'whole world'
      ? words.world
      : (facts.area?.name ?? words.here);
  if (facts.kind === 'flights')
    return (
      words.flights(facts, place) +
      (facts.aircraft[0] ? words.craft(facts.aircraft[0]) : '')
    );
  if (facts.kind === 'earthquakes')
    return (
      words.quakes(facts, place) +
      (facts.earthquakes[0] ? words.quake(facts.earthquakes[0]) : '')
    );
  if (facts.kind === 'fires') {
    const spot = facts.strongest_spots[0];
    const name = spot && [spot.area, spot.country].filter(Boolean).join(', ');
    return words.fires(facts, place) + (name ? words.fire(name) : '');
  }
  return words.place(facts);
}

/** A correct, plain answer made only from data. */
export function plainAnswer(results, lang) {
  const words = phrases(lang);
  if (!results.length) return words.scope;
  return results
    .map((result) => describeFacts(result.facts, words))
    .join(lang === 'en' ? ' ' : '');
}
