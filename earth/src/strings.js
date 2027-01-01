/** Interface text. Every key exists in all three languages; a test checks. */
export const LANGUAGES = ['en', 'zh', 'ja'];
const STORAGE_KEY = 'gev-lang';

const locale = { en: 'en-US', zh: 'zh-CN', ja: 'ja-JP' };

export const TEXT = {
  en: {
    title: 'Ask the Earth',
    intro: 'Aircraft, earthquakes and fires, live. Ask, and the globe answers.',
    askLabel: 'Your question',
    placeholder: 'What is happening over…',
    mic: 'Speak your question',
    listening: 'Listening…',
    micFailed: 'The microphone did not work. Please type instead.',
    send: 'Ask',
    examples: [
      'How many planes are over Tokyo, and where is the highest one going?',
      'Where was the strongest earthquake today?',
      'Where are the biggest fires in Australia?',
    ],
    now: 'Right now',
    quakeRow: (q) => `${ago(q.time, 'en')}, ${q.depthKm ?? '?'} km deep`,
    fireRow: (f) => `${f.detections} fire detections in 24 hours`,
    nearTitle: 'Near you',
    nearRow: (n) => `aircraft in the air within ${n} km`,
    quakesDown: 'Earthquake data is not available now.',
    firesDown: 'Fire data is not available now.',
    openSea: 'Open sea',
    thinking: 'Reading the question…',
    looking: {
      find_flights: (p) => `Looking at aircraft ${p ? `near ${p}` : 'nearby'}…`,
      find_earthquakes: (p) =>
        `Looking at earthquakes ${p ? `in ${p}` : 'worldwide'}…`,
      find_fires: (p) => `Looking at fires ${p ? `in ${p}` : 'nearby'}…`,
      show_place: (p) => `Finding ${p ?? 'the place'}…`,
    },
    back: 'Back',
    sources: 'Data',
    updated: (time) => `at ${time}`,
    volunteers:
      'Aircraft come from volunteer receivers, so there may be more than shown.',
    byModel: 'Written by AI. Its figures were checked against the data.',
    byData: 'Written directly from the data.',
    errors: {
      spent: "Today's AI answers are used up. They return at 00:00 UTC.",
      slow: 'That was quick. Please wait a minute and ask again.',
      model: 'The AI is not answering right now. Please try again shortly.',
      network: 'No connection to the server. Check your network and try again.',
    },
    unknownCraft: 'No callsign',
    craftRow: (c) =>
      `${metres(c.altitude_m, 'en')} · ${c.speed_kmh ?? '?'} km/h`,
    onGround: 'On the ground',
    routeUnknown: 'Route not published',
    hoursAgo: (h) => ago(Date.now() - h * 3_600_000, 'en'),
    details: 'Official record',
    map: 'Globe',
    layers: 'Shown on the globe',
    flights: 'Aircraft',
    quakes: 'Earthquakes',
    fires: 'Fires',
    zoomForFlights: 'Move closer to see aircraft.',
    flightsDown: 'Aircraft data is not available now.',
    city: 'Buildings in 3D',
    cityLoading: 'Loading buildings…',
    cityFailed: '3D buildings could not be loaded.',
    globeFailed:
      'This browser could not draw the globe. Questions still work on the left.',
    home: 'Whole Earth',
    closer: 'Closer',
    farther: 'Farther',
    classic: 'Classic version with every layer',
    engine: 'Open-source engine',
  },
  zh: {
    title: '问问地球',
    intro: '飞机、地震和火点的实时数据都在这里。你来问，地球来答。',
    askLabel: '你的问题',
    placeholder: '现在哪里正在发生什么？',
    mic: '用说的',
    listening: '正在听…',
    micFailed: '麦克风没有成功，请改用打字。',
    send: '提问',
    examples: [
      '东京上空现在有几架飞机，最高的那架去哪？',
      '今天最强的地震在哪里？',
      '澳大利亚哪里的火最大？',
    ],
    now: '此刻',
    quakeRow: (q) => `${ago(q.time, 'zh')}，深 ${q.depthKm ?? '?'} 公里`,
    fireRow: (f) => `24 小时内 ${f.detections} 个火点`,
    nearTitle: '你附近',
    nearRow: (n) => `架飞机在 ${n} 公里内的空中`,
    quakesDown: '地震数据现在取不到。',
    firesDown: '火点数据现在取不到。',
    openSea: '海上',
    thinking: '正在理解问题…',
    looking: {
      find_flights: (p) => `正在查${p ? ` ${p} ` : '附近'}的飞机…`,
      find_earthquakes: (p) => `正在查${p ? ` ${p} ` : '全球'}的地震…`,
      find_fires: (p) => `正在查${p ? ` ${p} ` : '附近'}的火点…`,
      show_place: (p) => `正在找${p ? ` ${p}` : '这个地方'}…`,
    },
    back: '返回',
    sources: '数据',
    updated: (time) => `${time} 更新`,
    volunteers: '飞机数据来自志愿者的接收站，实际数量可能更多。',
    byModel: '文字由 AI 写成，其中的数字已和数据核对。',
    byData: '这段文字直接由数据生成。',
    errors: {
      spent: '今天的 AI 次数用完了，日本时间早上 9 点恢复。',
      slow: '问得有点快，请等一分钟再问。',
      model: 'AI 现在没有回应，请稍后再试。',
      network: '连不上服务器，请检查网络后再试。',
    },
    unknownCraft: '没有呼号',
    craftRow: (c) =>
      `${metres(c.altitude_m, 'zh')} · 时速 ${c.speed_kmh ?? '?'} 公里`,
    onGround: '在地面',
    routeUnknown: '航线未公开',
    hoursAgo: (h) => ago(Date.now() - h * 3_600_000, 'zh'),
    details: '官方记录',
    map: '地球',
    layers: '地球上显示的内容',
    flights: '飞机',
    quakes: '地震',
    fires: '火点',
    zoomForFlights: '靠近一点就能看到飞机。',
    flightsDown: '飞机数据现在取不到。',
    city: '看 3D 建筑',
    cityLoading: '正在加载建筑…',
    cityFailed: '3D 建筑没有加载成功。',
    globeFailed: '这个浏览器画不出地球，但左边仍然可以提问。',
    home: '看整个地球',
    closer: '靠近',
    farther: '拉远',
    classic: '经典版，包含全部图层',
    engine: '开源引擎',
  },
  ja: {
    title: '地球に聞く',
    intro: '航空機、地震、火災のライブデータ。聞けば、地球が答えます。',
    askLabel: '質問',
    placeholder: 'いま、どこで何が起きている？',
    mic: '声で質問する',
    listening: '聞いています…',
    micFailed: 'マイクを使えませんでした。文字で入力してください。',
    send: '質問する',
    examples: [
      '東京の上空にいま何機いて、一番高い機体はどこへ向かっている？',
      '今日いちばん強かった地震はどこ？',
      'オーストラリアで一番大きな火災はどこ？',
    ],
    now: 'いま',
    quakeRow: (q) => `${ago(q.time, 'ja')}、深さ ${q.depthKm ?? '?'} km`,
    fireRow: (f) => `24 時間で ${f.detections} 件の火災検知`,
    nearTitle: 'あなたの近く',
    nearRow: (n) => `機が ${n} km 以内を飛行中`,
    quakesDown: '地震データを取得できません。',
    firesDown: '火災データを取得できません。',
    openSea: '海上',
    thinking: '質問を読んでいます…',
    looking: {
      find_flights: (p) => `${p ? `${p} ` : '付近'}の航空機を調べています…`,
      find_earthquakes: (p) => `${p ? `${p} ` : '世界'}の地震を調べています…`,
      find_fires: (p) => `${p ? `${p} ` : '付近'}の火災を調べています…`,
      show_place: (p) => `${p ?? '場所'} を探しています…`,
    },
    back: '戻る',
    sources: 'データ',
    updated: (time) => `${time} 更新`,
    volunteers:
      '航空機データは有志の受信局によるもので、実際の数はこれより多い場合があります。',
    byModel: '文章は AI が書き、数字はデータと照合済みです。',
    byData: 'データから直接作成した文章です。',
    errors: {
      spent:
        '本日の AI 回答は上限に達しました。日本時間の午前 9 時に戻ります。',
      slow: '少し間をあけて、1 分後にもう一度お試しください。',
      model: 'AI が応答していません。しばらくしてからお試しください。',
      network: 'サーバーに接続できません。通信環境をご確認ください。',
    },
    unknownCraft: 'コールサインなし',
    craftRow: (c) =>
      `${metres(c.altitude_m, 'ja')} · 時速 ${c.speed_kmh ?? '?'} km`,
    onGround: '地上',
    routeUnknown: '路線は非公開',
    hoursAgo: (h) => ago(Date.now() - h * 3_600_000, 'ja'),
    details: '公式記録',
    map: '地球',
    layers: '地球に表示するもの',
    flights: '航空機',
    quakes: '地震',
    fires: '火災',
    zoomForFlights: '近づくと航空機が見えます。',
    flightsDown: '航空機データを取得できません。',
    city: '建物を 3D で見る',
    cityLoading: '建物を読み込んでいます…',
    cityFailed: '3D の建物を読み込めませんでした。',
    globeFailed: 'このブラウザーでは地球を描画できません。質問は使えます。',
    home: '地球全体',
    closer: '近づく',
    farther: '離れる',
    classic: '全レイヤーのクラシック版',
    engine: 'オープンソースのエンジン',
  },
};

export function metres(value, lang) {
  return Number.isFinite(value)
    ? `${value.toLocaleString(locale[lang])} ${lang === 'zh' ? '米' : 'm'}`
    : '?';
}

export function ago(time, lang) {
  const minutes = Math.max(0, (Date.now() - time) / 60_000);
  const format = new Intl.RelativeTimeFormat(locale[lang], {
    numeric: 'always',
  });
  return minutes < 90
    ? format.format(-Math.max(1, Math.round(minutes)), 'minute')
    : format.format(-Math.round(minutes / 60), 'hour');
}

export function clock(time, lang) {
  return new Date(time).toLocaleTimeString(locale[lang], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export const speechLocale = (lang) => locale[lang];

/** Same order and storage key as the classic version, so a choice carries over. */
export function chooseLanguage() {
  const asked = new URLSearchParams(location.search).get('lang');
  if (LANGUAGES.includes(asked)) return asked;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (LANGUAGES.includes(saved)) return saved;
  } catch {
    // Private windows can refuse storage; the browser's language still works.
  }
  for (const tag of navigator.languages || []) {
    const short = tag.slice(0, 2).toLowerCase();
    if (LANGUAGES.includes(short)) return short;
  }
  return 'en';
}

export function saveLanguage(lang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // The choice still applies until the page is closed.
  }
}
