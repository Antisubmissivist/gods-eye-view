/**
 * Checks the model's sentence against the data, and writes a plain sentence
 * from the data when the model is unavailable or got a number wrong.
 */

/** Every number anywhere in the facts, including inside text and field names. */
function collectNumbers(value, into) {
  if (typeof value === 'number') into.push(Math.abs(value));
  else if (typeof value === 'string') {
    for (const match of value.matchAll(/\d+(?:\.\d+)?/g))
      into.push(Number(match[0]));
    // "23:00" may be said as "11 PM".
    for (const [, hour] of value.matchAll(/\b(\d\d):\d\d\b/g))
      into.push(hour % 12 || 12);
  } else if (value && typeof value === 'object')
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
    rated: ([p]) =>
      p
        ? `First result: ${p.name}${p.price ? ` (${p.price})` : ''}${p.rating ? `, rated ${p.rating} by ${p.reviews} people` : ''}, ${p.distance_m} m away.`
        : 'No matching places were found there.',
    airfares: (f) =>
      f.offers?.[0]
        ? `${f.from} to ${f.to} on ${f.date}: from ${f.offers[0].price} (${f.offers[0].airline}, ${f.offers[0].departs}–${f.offers[0].arrives}).`
        : `${f.from} to ${f.to} on ${f.date} is ${f.distance_km} km. Open the links below to compare fares and book.`,
    routeNow: (f) =>
      `${f.from} to ${f.to} is ${f.distance_km} km and takes ${f.minutes_now} minutes now.`,
    places: (f) =>
      `${f.count} places found within ${f.within_m} m${f.places[0] ? `; the nearest is ${f.places[0].name}, ${f.places[0].distance_m} m away.` : '.'}`,
    route: (f) =>
      f.distance_km
        ? `${f.from} to ${f.to} is ${f.distance_km} km, usually ${f.usual_minutes} minutes.`
        : `The links below open the journey from ${f.from} to ${f.to}.`,
    train: (r) =>
      `${r.line} leaves ${r.from} at ${r.departs} and reaches ${r.to} at ${r.arrives}. `,
    buses: (f) =>
      `The links below open the exact times and live positions of ${f.buses.company}.`,
    layer: (f) => (f.shown ? 'It is on the globe now.' : 'It is hidden now.'),
    mood: (f) => `Switched the sky and lighting to ${f.mood}.`,
    roam: (f) =>
      `Entering free-roam mode at ${f.name}. Use WASD to move, Q/E to climb or descend, Shift to boost, and drag to look around.`,
    ride_train: (f) =>
      `Tracking ${f.name}${f.from && f.to ? ` (${f.from} → ${f.to})` : ''} in ${f.cab ? 'cab view' : 'chase view'}.`,
    place: (f) => `This is ${f.name ?? 'the place you asked for'}.`,
    street: (f) =>
      `Landing on the street at ${f.name}. Drag to look around, press the arrows to walk.`,
    failed: 'That data source is not answering right now. Please try again.',
    partly: ' One of the lookups failed, so that part is not known.',
    scope:
      'I can answer questions about aircraft, earthquakes and fires, find places to eat or stay, plan routes, look up trains and buses, or take you somewhere, down to the street.',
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
    rated: ([p]) =>
      p
        ? `排在第一的是 ${p.name}${p.price ? `（${p.price}）` : ''}${p.rating ? `，${p.reviews} 人评分 ${p.rating}` : ''}，距离 ${p.distance_m} 米。`
        : '附近没有找到符合条件的地点。',
    airfares: (f) =>
      f.offers?.[0]
        ? `${f.date} 从 ${f.from} 飞往 ${f.to}，最低 ${f.offers[0].price}（${f.offers[0].airline}，${f.offers[0].departs}–${f.offers[0].arrives}）。`
        : `${f.date} 从 ${f.from} 飞往 ${f.to}，航距约 ${f.distance_km} 公里。点下面链接直接查价订票。`,
    routeNow: (f) =>
      `从 ${f.from} 到 ${f.to} 全程 ${f.distance_km} 公里，现在出发要 ${f.minutes_now} 分钟。`,
    places: (f) =>
      `${f.within_m} 米内找到 ${f.count} 处${f.places[0] ? `，最近的是 ${f.places[0].name}，距离 ${f.places[0].distance_m} 米。` : '。'}`,
    route: (f) =>
      f.distance_km
        ? `从 ${f.from} 到 ${f.to} 全程 ${f.distance_km} 公里，通常要 ${f.usual_minutes} 分钟。`
        : `下面的链接可以打开从 ${f.from} 到 ${f.to} 的行程。`,
    train: (r) =>
      `${r.line} ${r.departs} 从 ${r.from} 出发，${r.arrives} 到 ${r.to}。`,
    buses: (f) =>
      `准确的发车时间和实时位置，请看下面 ${f.buses.company} 的官方页面。`,
    layer: (f) => (f.shown ? '已经显示在地球上了。' : '已经隐藏了。'),
    mood: (f) => `已切换光影与天气模式。`,
    roam: (f) =>
      `正在进入 ${f.name} 的自由穿行模式。WASD 移动，Q/E 升降，Shift 加速，拖曳环顾四周。`,
    ride_train: (f) =>
      `已自动锁定 ${f.name}${f.from && f.to ? `（${f.from} → ${f.to}）` : ''}，正在进入${f.cab ? '驾驶室视角' : '跟车追踪'}。`,
    place: (f) => `这里是${f.name ?? '你要找的地方'}。`,
    street: (f) => `正在落到 ${f.name} 的街上。拖动看四周，按方向键往前走。`,
    failed: '这个数据来源现在没有回应，请稍后再试。',
    partly: '其中一项查询没有成功，所以那一部分暂时不能下结论。',
    scope:
      '我能回答飞机、地震和火点的问题，也能找餐厅和酒店、规划路线、查电车和公交，或者带你去某个地方，走进街景。',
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
    rated: ([p]) =>
      p
        ? `先頭は ${p.name}${p.price ? `（${p.price}）` : ''}${p.rating ? `、${p.reviews} 人の評価は ${p.rating}` : ''}、${p.distance_m} m です。`
        : '該当する場所は見つかりませんでした。',
    airfares: (f) =>
      f.offers?.[0]
        ? `${f.date} の ${f.from} から ${f.to} は最安 ${f.offers[0].price}（${f.offers[0].airline}、${f.offers[0].departs}〜${f.offers[0].arrives}）です。`
        : `${f.date} の ${f.from} から ${f.to} は約 ${f.distance_km} km です。下のリンクから料金確認・予約ができます。`,
    routeNow: (f) =>
      `${f.from} から ${f.to} まで ${f.distance_km} km、いま出発すると ${f.minutes_now} 分です。`,
    places: (f) =>
      `${f.within_m} m 以内に ${f.count} 件見つかりました${f.places[0] ? `。一番近いのは ${f.places[0].name}、${f.places[0].distance_m} m です。` : '。'}`,
    route: (f) =>
      f.distance_km
        ? `${f.from} から ${f.to} まで ${f.distance_km} km、通常 ${f.usual_minutes} 分です。`
        : `下のリンクから ${f.from} から ${f.to} への経路を開けます。`,
    train: (r) =>
      `${r.line}は ${r.departs} に${r.from}を出発し、${r.arrives} に${r.to}へ到着します。`,
    buses: (f) =>
      `正確な時刻と現在位置は、下の${f.buses.company}公式ページで確認できます。`,
    layer: (f) => (f.shown ? '地球に表示しました。' : '非表示にしました。'),
    mood: () => '光と天気モードを切り替えました。',
    roam: (f) =>
      `${f.name} で自由飛行モードに入ります。WASD で移動、Q/E で上下、Shift で加速、ドラッグで見回せます。`,
    ride_train: (f) =>
      `${f.name}${f.from && f.to ? `（${f.from} → ${f.to}）` : ''} を自動追跡しています。`,
    place: (f) => `${f.name ?? 'お探しの場所'}です。`,
    street: (f) =>
      `${f.name} の路上に降ります。ドラッグで見回し、矢印キーで歩けます。`,
    partly: 'なお、照会の一つが失敗したため、その部分は分かっていません。',
    failed:
      'このデータ元はいま応答していません。しばらくしてからお試しください。',
    scope:
      '航空機、地震、火災のほか、飲食店やホテル探し、経路や電車・バスの案内、場所への移動、街歩きができます。',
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
  if (facts.kind === 'places' && !facts.within_m)
    return words.rated(facts.places);
  if (facts.minutes_now) return words.routeNow(facts);
  const trains = (facts.journeys?.[0].rides ?? []).map(words.train);
  if (facts.buses) trains.push(words.buses(facts));
  if (trains.length) return trains.join('').trim();
  return (words[facts.kind] ?? words.place)(facts);
}

/** A correct, plain answer made only from data. */
export function plainAnswer(results, lang) {
  const words = phrases(lang);
  if (!results.length) return words.scope;
  return results
    .map((result) => describeFacts(result.facts, words))
    .join(lang === 'en' ? ' ' : '');
}
