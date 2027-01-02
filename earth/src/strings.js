/** Interface text. Every key exists in all three languages; a test checks. */
export const LANGUAGES = ['en', 'zh', 'ja'];
const STORAGE_KEY = 'gev-lang';

const locale = { en: 'en-US', zh: 'zh-CN', ja: 'ja-JP' };

export const TEXT = {
  en: {
    myPlace: 'My location',
    locating: 'Finding you…',
    meLabel: (m) => `You are here, within about ${m} m`,
    locateDenied:
      'Location is blocked. Allow it from the icon beside the address, then press again.',
    locateFailed: 'Your position could not be found. Please try again.',
    layersTitle: 'Layers',
    layersButton: 'Layers',
    groups: {
      sky: 'Sky and space',
      sea: 'Sea',
      land: 'Earth',
      city: 'City life',
      works: 'Infrastructure',
    },
    names: {
      flights: 'Aircraft',
      military: 'Military aircraft',
      satellites: 'Satellites',
      launches: 'Rocket launches',
      quakes: 'Earthquakes',
      fires: 'Fires',
      ships: 'Ships',
      cables: 'Submarine cables',
      gta: 'GTA 3D Engine (Self-built)',
      trains: 'Live trains & Shinkansen',
      traffic: 'City traffic',
      plateau: 'Japan 3D buildings (PLATEAU)',
      transit: 'Buses and trains',
      bikes: 'Shared bikes',
      cameras: 'Road cameras',
      readers: 'Number plate readers',
      radio: 'Live radio',
      datacenters: 'Data centres',
      dams: 'Dams',
      bases: 'Military sites',
    },
    layerStatus: {
      loading: 'Loading…',
      closer: 'Move closer to a place to see it',
      none: 'No data for this area',
      empty: 'Nothing here right now',
      failed: 'The source is not answering',
      on: (n) => `${n.toLocaleString('en-US')} shown`,
    },
    ride: 'Ride along',
    cabView: 'Cab view',
    trainDwelling: 'At station',
    trainRow: (c) =>
      `${c.speedKmh > 0 ? `${c.speedKmh} km/h` : 'At station'}${c.from && c.to ? ` · ${c.from} → ${c.to}` : ''}`,
    busName: 'City Bus',
    carName: 'Road Vehicle',
    trafficRow: (v) =>
      `${v.speedKmh} km/h${v.roadName ? ` · ${v.roadName}` : ''} · Live street traffic`,
    leave: 'Stop riding',
    roam: 'Free roam (G)',
    roamHelp:
      'WASD to move, Q/E up & down, Shift to boost, drag to look around. Esc to exit.',
    leaveRoam: 'Exit roam',
    moodButton: 'Lighting and weather',
    gtaButton: 'GTA 3D',
    moods: {
      day: 'Day',
      live: 'Live sky',
      sunset: 'Sunset',
      rainy_night: 'Rainy night',
    },
    watchLaunch: 'Watch the launch',
    launchNote: 'A picture of a typical flight to orbit, not live tracking.',
    waveNote:
      'The waves show where and how strong it was. Their height is exaggerated.',
    tsunami: {
      warning: 'Tsunami warning',
      watch: 'Tsunami watch',
      advisory: 'Tsunami advisory',
      threat: 'Tsunami threat',
    },
    bikesFree: (b, d) => `${b} bikes free, ${d} docks free`,
    noPicture: 'This camera has no picture right now.',
    website: 'Website',
    links: {
      rooms: 'Rooms and prices on Booking.com',
      rakuten: 'Check rooms on Rakuten Travel',
      rakutenBook: 'Book this room on Rakuten Travel',
      googleFlights: 'Search & book on Google Flights',
      skyscanner: 'Compare on Skyscanner',
      website: 'Website',
      google: 'Reviews and booking on Google Maps',
      phone: 'Call',
      journey: 'Open in Google Maps',
      busSearch: 'Official route and time search',
      busLive: 'Official: where is the bus now',
      busStop: (stop) => `Platforms and timetables at ${stop}`,
    },
    journeySum: (j) =>
      `Arrives ${j.arrive}, ${duration(j.minutes, 'en')}, ${j.changes ? `${j.changes} change${j.changes > 1 ? 's' : ''}` : 'direct'}${j.total_walk_minutes ? `, ${j.total_walk_minutes} min on foot` : ''}`,
    rideRow: (r) =>
      `${r.line}${r.towards ? ` to ${r.towards}` : ''}\n${r.departs} ${r.from} → ${r.arrives} ${r.to}`,
    airfareRow: (o) =>
      `${o.departs} → ${o.arrives} · ${o.stops ? `${o.stops} stop${o.stops > 1 ? 's' : ''}` : 'direct'}`,
    prepareOrder: 'Open official booking page',
    prepareSent:
      'Opened booking page in a new tab and copied trip details for quick paste.',
    prepareFailed: 'Booking link could not be opened.',
    yahooTransit: 'Pre-filled timetable & booking (Yahoo Transit)',
    buildingTitle: 'PLATEAU 3D Building',
    buildingFacts: (b) =>
      [
        b.heightM && `${b.heightM} m tall`,
        b.floorsAbove && `${b.floorsAbove}F`,
        b.floorsBelow && `B${b.floorsBelow}`,
        b.usage,
        b.yearBuilt && `Built ${b.yearBuilt}`,
        b.structure,
      ]
        .filter(Boolean)
        .join(' · '),
    busNote: ({ company, sign }) =>
      `${company} (${sign}) publishes its times only on its own page. Go by that page; Google's times may differ.`,
    busRide: ({ hub, part, minutes_kept_free: kept }) =>
      `These trains ${part === 'after' ? `only go to ${hub}; then take a bus` : `start at ${hub}; take a bus there first`}.${kept ? ` ${kept} minutes are kept free for the bus: a rough guess from the distance, not a timetable.` : ''}`,
    noTrain: 'The open timetables have no connection for this journey.',
    googleMap: 'Trains and buses on Google Maps',
    googleMapShow: 'Show trains and buses on Google Maps',
    googleMapNote:
      'Google Maps, for leaving now. For another time, open it in Google Maps.',
    goThere: 'Route from me',
    walk: 'Walk the street here',
    walkLooking: 'Looking for the nearest street picture…',
    walkHelp: 'Drag to look around. Click the road or hold ↑ to walk.',
    walkTouch: 'Drag to look around. Tap the road to walk.',
    walkCloser: 'Move closer first, so it is clear which street you mean.',
    leaveStreet: 'Back up',
    streetNone: 'Google has no street pictures near here.',
    streetLimit:
      'Today’s street visits are used up. They return tomorrow at 00:00 UTC.',
    streetFailed: 'Street pictures are not available right now.',
    streetDate: (month) => `Picture taken ${month}, by Google`,
    streetOld: 'Picture by Google, date unknown',
    routeTo: (name) => `How do I get from my location to ${name}?`,
    metresAway: (m) =>
      m < 1000 ? `${m} m away` : `${(m / 1000).toFixed(1)} km away`,
    modes: {
      car: 'By car',
      foot: 'On foot',
      bike: 'By bike',
      transit: 'By train or bus',
    },
    openNow: 'Open now',
    closedNow: 'Closed now',
    specialHours: 'Different on',
    routeSum: (km, min) => `${km} km, usually ${duration(min, 'en')}`,
    routeNow: (km, min, mode) =>
      `${km} km, ${duration(min, 'en')} ${mode === 'car' ? 'with the traffic now' : 'if you leave now'}`,
    title: 'Ask the Earth',
    intro:
      'One Earth from space to your street. Ask what is happening, where to eat, or how to get there.',
    askLabel: 'Your question',
    placeholder: 'Ask anything, or type a place',
    toBare: 'Globe only',
    toFull: 'Show everything',
    fold: 'Fold away',
    unfold: 'Show the answer',
    clear: 'Clear',
    guessLabel: 'Suggestions',
    guess: {
      kinds: {
        n: 'Country',
        c: 'City',
        s: 'Station',
        a: 'Airport',
        v: 'Place',
      },
      layer: 'Layer',
      // A question, and the words that bring it up.
      about: (p) => [
        [
          `What is there to eat near ${p}?`,
          'eat food restaurant lunch dinner ramen cafe hungry',
        ],
        [`Find a hotel near ${p}`, 'hotel stay sleep night'],
        [`Take me for a walk in ${p}`, 'walk street stroll see'],
        [
          `How many planes are over ${p} right now?`,
          'plane flight aircraft fly',
        ],
        [
          `How do I get to ${p} from my location?`,
          'get route way train drive go how',
        ],
        [
          `Were there earthquakes near ${p} this week?`,
          'quake earthquake shake',
        ],
      ],
      general: [
        [
          'Where was the strongest earthquake today?',
          'quake earthquake strong shake today',
        ],
        ['Where are the strongest fires burning now?', 'fire burn smoke'],
        [
          'What is there to eat near me?',
          'eat food restaurant lunch dinner hungry near',
        ],
        ['Find a hotel near me', 'hotel stay sleep near'],
        ['Which planes are flying near me?', 'plane flight aircraft fly near'],
        ['Take me for a walk on the nearest street', 'walk street stroll'],
      ],
    },
    mic: 'Speak your question',
    listening: 'Listening…',
    micFailed: 'The microphone did not work. Please type instead.',
    send: 'Ask',
    examples: [
      'How many planes are over Tokyo, and where is the highest one going?',
      'Find a ramen place near Shibuya Station',
      'Where was the strongest earthquake today?',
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
      find_places: (p) => `Looking for places ${p ? `near ${p}` : 'nearby'}…`,
      find_airfares: (p) => `Looking for flights${p ? ` to ${p}` : ''}…`,
      plan_route: (p) => `Planning the way${p ? ` to ${p}` : ''}…`,
      town_buses: () => 'Looking for the bus company…',
      switch_layer: () => 'Changing the globe…',
      set_mood: () => 'Adjusting lighting and weather…',
      start_roam: (p) => `Entering free roam${p ? ` at ${p}` : ''}…`,
      ride_train: (p) => `Locking onto a live train${p ? ` near ${p}` : ''}…`,
      find_flights: (p) => `Looking at aircraft ${p ? `near ${p}` : 'nearby'}…`,
      find_earthquakes: (p) =>
        `Looking at earthquakes ${p ? `in ${p}` : 'worldwide'}…`,
      find_fires: (p) => `Looking at fires ${p ? `in ${p}` : 'nearby'}…`,
      show_place: (p) => `Finding ${p ?? 'the place'}…`,
      walk_street: (p) => `Looking for the street${p ? ` at ${p}` : ''}…`,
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
    flightsDown: 'Aircraft data is not available now.',
    cityFailed:
      '3D buildings are not available right now; you are seeing satellite pictures only.',
    globeFailed: 'This browser could not draw the globe. Questions still work.',
    home: 'Whole Earth',
    north: 'North up',
    closer: 'Closer',
    farther: 'Farther',
    engine: 'Source code',
    terms: 'Terms',
    privacy: 'Privacy',
    copyright: 'Copyright',
    legal: {
      terms: {
        title: 'Terms of Service',
        paragraphs: [
          "God's Eye (antist.ai/gods-eye) is a non-commercial interactive 3D Earth and travel research interface operated by Antist.",
          'Live aircraft, rail timetables, weather, traffic, and map geometry are aggregated from public and partner feeds on an "as is" basis and should not be relied on for navigation or safety-critical decisions.',
          'Hotel, rail, and flight booking links redirect to official third-party providers (such as SmartEX, JR Ekinet, Rakuten Travel, Booking.com, Google Flights, and Skyscanner). All reservations and payments are completed directly by you on those third-party sites.',
        ],
      },
      privacy: {
        title: 'Privacy Policy',
        paragraphs: [
          'Your browser geolocation is requested only when you explicitly click "My location", is used solely to answer your current query, and is never stored on our servers.',
          'Language choice, panel state, and open city vector blocks (OpenStreetMap / PLATEAU) are cached locally in your browser (localStorage, Cache Storage, and IndexedDB) for instant performance. You can clear them anytime via your browser settings.',
          'Questions sent to the AI copilot are processed to fetch live map/transit facts and are not sold or used for third-party advertising.',
        ],
      },
      copyright: {
        title: 'Copyright & Data Attributions',
        paragraphs: [
          '© Antist (antist.ai). Site source code is published under the MIT License at github.com/Antisubmissivist/gods-eye-view.',
          '3D Earth & Street View: Google Photorealistic 3D Tiles, Google Maps, and Dynamic Street View © Google, streamed via Cesium ion © Cesium GS, Inc. On-screen Google Maps and Cesium ion credits are required by their terms of service.',
          'Open Data Sources: Japan 3D City Models by MLIT Project PLATEAU (CC BY 4.0); Map & road/building vectors © OpenStreetMap contributors (ODbL); Rail timetables by Transitous (open GTFS); Aviation by adsb.lol; Weather by Open-Meteo; Earthquakes by USGS; Fires by NASA FIRMS; Maritime by Digitraffic / AISStream.',
        ],
      },
    },
  },
  zh: {
    myPlace: '我的位置',
    locating: '正在找你的位置…',
    meLabel: (m) => `你在这里，误差约 ${m} 米`,
    locateDenied: '定位被浏览器拦住了。点网址旁边的图标允许定位，再按一次。',
    locateFailed: '没有找到你的位置，请再试一次。',
    layersTitle: '图层',
    layersButton: '图层',
    groups: {
      sky: '天空和太空',
      sea: '海洋',
      land: '大地',
      city: '城市生活',
      works: '基础设施',
    },
    names: {
      flights: '飞机',
      military: '军机',
      satellites: '卫星',
      launches: '火箭发射',
      quakes: '地震',
      fires: '火点',
      ships: '船只',
      cables: '海底光缆',
      gta: '自建 GTA 3D 城市引擎',
      trains: '实时电车与新干线',
      traffic: '城市车流',
      plateau: '日本 3D 语义建筑 (PLATEAU)',
      transit: '公交和电车',
      bikes: '共享单车',
      cameras: '道路摄像头',
      readers: '车牌识别器',
      radio: '实时电台',
      datacenters: '数据中心',
      dams: '水坝',
      bases: '军事设施',
    },
    layerStatus: {
      loading: '正在加载…',
      closer: '靠近一个地方才会显示',
      none: '这一带没有数据',
      empty: '这里现在什么都没有',
      failed: '数据来源没有回应',
      on: (n) => `已显示 ${n.toLocaleString('zh-CN')} 个`,
    },
    ride: '跟着它飞',
    cabView: '进驾驶室',
    trainDwelling: '停站中',
    trainRow: (c) =>
      `${c.speedKmh > 0 ? `时速 ${c.speedKmh} 公里` : '停站中'}${c.from && c.to ? ` · ${c.from} → ${c.to}` : ''}`,
    busName: '城市公交车',
    carName: '道路车辆',
    trafficRow: (v) =>
      `时速 ${v.speedKmh} 公里${v.roadName ? ` · ${v.roadName}` : ''} · 道路实时车流`,
    leave: '停止跟随',
    roam: '自由穿行 (G)',
    roamHelp:
      'WASD 移动，Q/E 升降，Shift 加速，拖曳环顾四周。按 Esc 退出。',
    leaveRoam: '退出穿行',
    moodButton: '光影与天气',
    gtaButton: 'GTA 引擎',
    moods: {
      day: '白昼',
      live: '实时天色',
      sunset: '黄昏',
      rainy_night: '雨夜',
    },
    watchLaunch: '看一次发射',
    launchNote: '这是典型入轨飞行的示意，不是实时追踪。',
    waveNote: '波纹表示位置和强弱，起伏的高度是夸张过的。',
    tsunami: {
      warning: '海啸警报',
      watch: '海啸监视',
      advisory: '海啸注意报',
      threat: '海啸威胁',
    },
    bikesFree: (b, d) => `可借 ${b} 辆，可还 ${d} 个车位`,
    noPicture: '这个摄像头现在没有画面。',
    website: '网站',
    links: {
      rooms: '在 Booking.com 看房间和价格',
      rakuten: '在乐天 Travel 查空房与价格',
      rakutenBook: '直达乐天 Travel 预订此房型',
      googleFlights: '在 Google Flights 查价订票',
      skyscanner: '在 Skyscanner 比价',
      website: '官网',
      google: '在 Google 地图看评价和预订',
      phone: '打电话',
      journey: '在 Google 地图打开',
      busSearch: '官方路线和时刻查询',
      busLive: '官方：车现在到哪了',
      busStop: (stop) => `${stop}的站台和时刻表`,
    },
    journeySum: (j) =>
      `${j.arrive} 到，${duration(j.minutes, 'zh')}，${j.changes ? `换乘 ${j.changes} 次` : '不用换乘'}${j.total_walk_minutes ? `，步行 ${j.total_walk_minutes} 分钟` : ''}`,
    rideRow: (r) =>
      `${r.line}${r.towards ? `，开往 ${r.towards}` : ''}\n${r.departs} ${r.from} → ${r.arrives} ${r.to}`,
    airfareRow: (o) =>
      `${o.departs} → ${o.arrives} · ${o.stops ? `中转 ${o.stops} 次` : '直飞'}`,
    prepareOrder: '前往官方订票页',
    prepareSent: '已在新标签页打开官方预订页，并顺手复制了行程明细方便粘贴。',
    prepareFailed: '暂时无法打开该预订页面。',
    yahooTransit: '已预填站名与时刻（Yahoo 乘换案内）',
    buildingTitle: '日本 PLATEAU 3D 建筑',
    buildingFacts: (b) =>
      [
        b.heightM && `高 ${b.heightM} 米`,
        b.floorsAbove && `地上 ${b.floorsAbove} 层`,
        b.floorsBelow && `地下 ${b.floorsBelow} 层`,
        b.usage,
        b.yearBuilt && `${b.yearBuilt} 年建`,
        b.structure,
      ]
        .filter(Boolean)
        .join(' · '),
    busNote: ({ company, sign }) =>
      `${company}（${sign}）只在自己的官方页面公布时刻，发车时间以那里为准，Google 的时间可能有出入。`,
    busRide: ({ hub, part, minutes_kept_free: kept }) =>
      `${part === 'after' ? `这些车只到${hub}，下车后还要坐公交。` : `这些车从${hub}出发，要先坐公交过去。`}${kept ? `选车时给公交留了 ${kept} 分钟，这是按距离粗估的，不是时刻表。` : ''}`,
    noTrain: '公开的时刻表里没有这段行程。',
    googleMap: 'Google 地图上的电车和公交',
    googleMapShow: '在 Google 地图上看电车和公交',
    googleMapNote:
      '这是 Google 地图，按现在出发计算。要看别的时间，请在 Google 地图打开。',
    goThere: '从我这里怎么走',
    walk: '走进街景',
    walkLooking: '正在找最近的街景…',
    walkHelp: '拖动看四周，点路面或按住 ↑ 往前走。',
    walkTouch: '拖动看四周，点路面往前走。',
    walkCloser: '请先靠近一点，才知道你想走哪条街。',
    leaveStreet: '回到空中',
    streetNone: '谷歌在这附近没有街景。',
    streetLimit: '今天的街景次数用完了，日本时间明早 9 点恢复。',
    streetFailed: '街景暂时打不开。',
    streetDate: (month) => `谷歌拍摄于 ${month}`,
    streetOld: '谷歌拍摄，日期不详',
    routeTo: (name) => `从我的位置到${name}怎么走？`,
    metresAway: (m) => (m < 1000 ? `${m} 米` : `${(m / 1000).toFixed(1)} 公里`),
    modes: { car: '开车', foot: '步行', bike: '骑车', transit: '坐电车或公交' },
    openNow: '营业中',
    closedNow: '现在没开',
    specialHours: '特殊日期',
    routeSum: (km, min) => `${km} 公里，通常 ${duration(min, 'zh')}`,
    routeNow: (km, min, mode) =>
      `${km} 公里，${mode === 'car' ? '按现在的路况' : '现在出发'} ${duration(min, 'zh')}`,
    title: '问问地球',
    intro: '从太空到你家门口，同一个地球。问它正在发生什么、去哪吃、怎么走。',
    askLabel: '你的问题',
    placeholder: '问点什么，或输入一个地名',
    toBare: '只看地球',
    toFull: '显示全部',
    fold: '收起',
    unfold: '显示回答',
    clear: '清除',
    guessLabel: '输入预测',
    guess: {
      kinds: { n: '国家', c: '城市', s: '车站', a: '机场', v: '地点' },
      layer: '图层',
      about: (p) => [
        [`${p}附近有什么好吃的？`, '吃 餐 饭 拉面 咖啡 美食 店'],
        [`${p}附近有哪些酒店？`, '酒店 住 宿 旅馆'],
        [`带我去${p}街头走走`, '走 逛 街 带 看'],
        [`${p}上空现在有几架飞机？`, '飞机 航班 天上 上空'],
        [`从我的位置怎么去${p}？`, '怎么 去 路线 电车 开车 到'],
        [`${p}附近这周有地震吗？`, '地震 震'],
      ],
      general: [
        ['今天最强的地震在哪里？', '地震 震 最强 今天'],
        ['现在哪里的火最大？', '火 烧 烟'],
        ['我附近有什么好吃的？', '吃 餐 饭 附近 拉面 咖啡 美食'],
        ['我附近有哪些酒店？', '酒店 住 宿 旅馆 附近'],
        ['我附近天上有哪些飞机？', '飞机 航班 天上 附近'],
        ['带我到最近的街上走走', '走 逛 街 带'],
      ],
    },
    mic: '用说的',
    listening: '正在听…',
    micFailed: '麦克风没有成功，请改用打字。',
    send: '提问',
    examples: [
      '东京上空现在有几架飞机，最高的那架去哪？',
      '涩谷站附近有什么拉面店？',
      '今天最强的地震在哪里？',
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
      find_places: (p) => `正在找${p ? ` ${p} ` : ''}附近的地方…`,
      find_airfares: (p) => `正在查${p ? `飞往 ${p} ` : ''}的机票…`,
      plan_route: (p) => `正在规划${p ? `去 ${p} ` : ''}的路线…`,
      town_buses: () => '正在找当地的公交公司…',
      switch_layer: () => '正在调整地球…',
      set_mood: () => '正在切换光影与天气…',
      start_roam: (p) => `正在进入${p ? ` ${p} ` : '这里'}的自由穿行…`,
      ride_train: (p) => `正在自动锁定${p ? ` ${p} ` : '附近'}的实时列车…`,
      find_flights: (p) => `正在查${p ? ` ${p} ` : '附近'}的飞机…`,
      find_earthquakes: (p) => `正在查${p ? ` ${p} ` : '全球'}的地震…`,
      find_fires: (p) => `正在查${p ? ` ${p} ` : '附近'}的火点…`,
      show_place: (p) => `正在找${p ? ` ${p}` : '这个地方'}…`,
      walk_street: (p) => `正在找${p ? ` ${p} ` : '这里'}的街景…`,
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
    flightsDown: '飞机数据现在取不到。',
    cityFailed: '3D 建筑暂时用不了，现在只显示卫星影像。',
    globeFailed: '这个浏览器画不出地球，但仍然可以提问。',
    home: '看整个地球',
    north: '让北边朝上',
    closer: '靠近',
    farther: '拉远',
    engine: '源代码',
    terms: '服务协议',
    privacy: '隐私政策',
    copyright: '版权声明',
    legal: {
      terms: {
        title: '服务协议',
        paragraphs: [
          'God’s Eye（antist.ai/gods-eye）是由 Antist 运营的非商用 3D 地球探索与出行信息辅助网站。',
          '站内展示的实时航班、列车时刻、城市车流、实时天气与三维地理数据均聚合自公开与合作数据源，按现状提供，仅供参考，请勿用于航空航海等安全关键导航。',
          '新干线、酒店与机票预订按钮仅提供前往第三方官方平台（如 SmartEX、JR Ekinet、乐天 Travel、Booking.com、Google Flights、Skyscanner）的预填跳转链接，所有下单与付款均由您在官方页面自行核对并完成。',
        ],
      },
      privacy: {
        title: '隐私政策',
        paragraphs: [
          '浏览器定位仅在您主动点击“我的位置”时获取，仅用于当次距离与路线计算，服务端绝不落盘保存您的位置历史。',
          '语言偏好、面板状态以及开源城市矢量块（OpenStreetMap / PLATEAU）仅保存在您本机浏览器的 localStorage、Cache Storage 与 IndexedDB 中以加快加载，您可随时在浏览器设置中清除。',
          '提问内容仅用于实时调用地图与交通工具接口，不用于第三方广告追踪，也不向任何商业机构出售。',
        ],
      },
      copyright: {
        title: '版权与数据声明',
        paragraphs: [
          '© Antist（antist.ai）。本站核心代码以 MIT 开源协议发布于 github.com/Antisubmissivist/gods-eye-view。',
          '三维地球与街景底图：Google Photorealistic 3D Tiles、Google Maps 与 Dynamic Street View 版权归 Google 所有，经 Cesium ion（© Cesium GS, Inc.）流式分发。依据 Google Maps 与 Cesium ion 服务条款，画面右下角须保留二者署名标识。',
          '开源数据归属：日本 3D 建筑模型来自国土交通省 Project PLATEAU（CC BY 4.0）；全球道路与建筑矢量 © OpenStreetMap 贡献者（ODbL）；铁道时刻来自 Transitous；航空数据来自 adsb.lol；气象数据来自 Open-Meteo；地震来自 USGS；火点来自 NASA FIRMS；航运来自 Digitraffic / AISStream。',
        ],
      },
    },
  },
  ja: {
    myPlace: '現在地',
    locating: '現在地を探しています…',
    meLabel: (m) => `現在地（誤差 約${m} m）`,
    locateDenied:
      '位置情報がブロックされています。アドレス横のアイコンから許可して、もう一度押してください。',
    locateFailed: '現在地を取得できませんでした。もう一度お試しください。',
    layersTitle: 'レイヤー',
    layersButton: 'レイヤー',
    groups: {
      sky: '空と宇宙',
      sea: '海',
      land: '大地',
      city: '街の暮らし',
      works: 'インフラ',
    },
    names: {
      flights: '航空機',
      military: '軍用機',
      satellites: '人工衛星',
      launches: 'ロケット打ち上げ',
      quakes: '地震',
      fires: '火災',
      ships: '船舶',
      cables: '海底ケーブル',
      gta: '自作 GTA 3D 都市エンジン',
      trains: '電車・新幹線 (3D)',
      traffic: '街の車列',
      plateau: '日本 3D 建物 (PLATEAU)',
      transit: 'バスと電車',
      bikes: 'シェアサイクル',
      cameras: '道路カメラ',
      readers: 'ナンバー読取機',
      radio: 'ライブラジオ',
      datacenters: 'データセンター',
      dams: 'ダム',
      bases: '軍事施設',
    },
    layerStatus: {
      loading: '読み込み中…',
      closer: '場所に近づくと表示されます',
      none: 'この地域のデータはありません',
      empty: 'いまは何もありません',
      failed: 'データ元が応答していません',
      on: (n) => `${n.toLocaleString('ja-JP')} 件を表示中`,
    },
    ride: '一緒に飛ぶ',
    cabView: '運転席ビュー',
    trainDwelling: '停車中',
    trainRow: (c) =>
      `${c.speedKmh > 0 ? `時速 ${c.speedKmh} km` : '停車中'}${c.from && c.to ? ` · ${c.from} → ${c.to}` : ''}`,
    busName: '路線バス',
    carName: '一般車両',
    trafficRow: (v) =>
      `時速 ${v.speedKmh} km${v.roadName ? ` · ${v.roadName}` : ''} · リアルタイム交通流`,
    leave: '追跡をやめる',
    roam: '自由飛行 (G)',
    roamHelp:
      'WASD で移動、Q/E で上下、Shift で加速、ドラッグで見回し。Esc で終了。',
    leaveRoam: '自由飛行を終える',
    moodButton: '光と天気',
    gtaButton: 'GTA 3D',
    moods: {
      day: '昼',
      live: 'リアルタイム',
      sunset: '夕暮れ',
      rainy_night: '雨の夜',
    },
    watchLaunch: '打ち上げを見る',
    launchNote:
      '軌道投入までの典型的な飛行を示すもので、実際の追跡ではありません。',
    waveNote: '波は場所と強さを表します。高さは誇張しています。',
    tsunami: {
      warning: '津波警報',
      watch: '津波監視',
      advisory: '津波注意報',
      threat: '津波の脅威',
    },
    bikesFree: (b, d) => `利用可能 ${b} 台、返却可能 ${d} 台`,
    noPicture: 'このカメラの映像はいまありません。',
    website: 'ウェブサイト',
    links: {
      rooms: 'Booking.com で部屋と料金を見る',
      rakuten: '楽天トラベルで空室・料金を見る',
      rakutenBook: '楽天トラベルでこのプランを予約',
      googleFlights: 'Google フライトで検索・予約',
      skyscanner: 'スカイスキャナーで比較',
      website: '公式サイト',
      google: 'Google マップで口コミと予約を見る',
      phone: '電話する',
      journey: 'Google マップで開く',
      busSearch: '公式の経路・時刻検索',
      busLive: '公式：バスの現在位置',
      busStop: (stop) => `${stop}の乗り場と時刻表`,
    },
    journeySum: (j) =>
      `${j.arrive} 着、${duration(j.minutes, 'ja')}、${j.changes ? `乗換 ${j.changes} 回` : '乗換なし'}${j.total_walk_minutes ? `、徒歩 ${j.total_walk_minutes} 分` : ''}`,
    rideRow: (r) =>
      `${r.line}${r.towards ? ` ${r.towards}行` : ''}\n${r.departs} ${r.from} → ${r.arrives} ${r.to}`,
    airfareRow: (o) =>
      `${o.departs} → ${o.arrives} · ${o.stops ? `経由 ${o.stops} 回` : '直行便'}`,
    prepareOrder: '公式予約ページを開く',
    prepareSent: '新しいタブで公式予約ページを開き、行程メモをコピーしました。',
    prepareFailed: '予約ページを開けませんでした。',
    yahooTransit: '駅名・時刻入力済み（Yahoo! 乗換案内）',
    buildingTitle: 'PLATEAU 3D 建築物',
    buildingFacts: (b) =>
      [
        b.heightM && `高さ ${b.heightM} m`,
        b.floorsAbove && `地上 ${b.floorsAbove} 階`,
        b.floorsBelow && `地下 ${b.floorsBelow} 階`,
        b.usage,
        b.yearBuilt && `${b.yearBuilt} 年築`,
        b.structure,
      ]
        .filter(Boolean)
        .join(' · '),
    busNote: ({ company, sign }) =>
      `${sign}の時刻は公式ページだけで公開されています。発車時刻は公式ページでご確認ください。Google の時刻は異なる場合があります。`,
    busRide: ({ hub, part, minutes_kept_free: kept }) =>
      `${part === 'after' ? `これらの列車は${hub}までです。その先はバスに乗ります。` : `これらの列車は${hub}発です。先にバスで${hub}へ向かいます。`}${kept ? `バスのために ${kept} 分を見込んで列車を選びました。距離からのおおよその目安で、時刻表ではありません。` : ''}`,
    noTrain: '公開されている時刻表に、この経路は見つかりませんでした。',
    googleMap: 'Google マップの電車・バス',
    googleMapShow: 'Google マップで電車・バスを見る',
    googleMapNote:
      'Google マップの、いま出発する場合の経路です。別の時刻は Google マップで開いてください。',
    goThere: '現在地からの道順',
    walk: 'この通りを歩く',
    walkLooking: '一番近いストリートビューを探しています…',
    walkHelp: 'ドラッグで見回し、道路をクリックか ↑ 長押しで進みます。',
    walkTouch: 'ドラッグで見回し、道路をタップして進みます。',
    walkCloser: '通りが分かるくらいまで、先に近づいてください。',
    leaveStreet: '空へ戻る',
    streetNone: 'この付近には Google のストリートビューがありません。',
    streetLimit:
      '本日のストリートビューは上限に達しました。明日の午前 9 時に戻ります。',
    streetFailed: 'ストリートビューをいま開けません。',
    streetDate: (month) => `Google 撮影 ${month}`,
    streetOld: 'Google 撮影、日付不明',
    routeTo: (name) => `現在地から${name}までの行き方は？`,
    metresAway: (m) => (m < 1000 ? `${m} m` : `${(m / 1000).toFixed(1)} km`),
    modes: { car: '車', foot: '徒歩', bike: '自転車', transit: '電車・バス' },
    openNow: '営業中',
    closedNow: '営業時間外',
    specialHours: '特別営業',
    routeSum: (km, min) => `${km} km、通常 ${duration(min, 'ja')}`,
    routeNow: (km, min, mode) =>
      `${km} km、${mode === 'car' ? '現在の交通状況で' : 'いま出発して'} ${duration(min, 'ja')}`,
    title: '地球に聞く',
    intro:
      '宇宙から街角まで、ひとつの地球。いま起きていること、食事の場所、行き方を聞けます。',
    askLabel: '質問',
    placeholder: '質問や地名を入力',
    toBare: '地球だけ',
    toFull: 'すべて表示',
    fold: 'たたむ',
    unfold: '回答を表示',
    clear: '消去',
    guessLabel: '入力候補',
    guess: {
      kinds: { n: '国', c: '都市', s: '駅', a: '空港', v: '場所' },
      layer: 'レイヤー',
      about: (p) => [
        [
          `${p}の近くでおいしい店は？`,
          '食 店 ごはん ラーメン カフェ ランチ レストラン',
        ],
        [`${p}の近くのホテルは？`, 'ホテル 宿 泊'],
        [`${p}の街を歩きたい`, '歩 街 散歩 見'],
        [`${p}の上空にいま何機いる？`, '飛行機 便 上空 機'],
        [`現在地から${p}への行き方は？`, '行 経路 電車 車 道'],
        [`${p}の近くで今週地震はあった？`, '地震 揺'],
      ],
      general: [
        ['今日いちばん強かった地震はどこ？', '地震 揺 今日'],
        ['いま火災がいちばん激しいのはどこ？', '火 煙 燃'],
        [
          '現在地の近くでおいしい店は？',
          '食 店 ごはん ラーメン カフェ ランチ 近く',
        ],
        ['現在地の近くのホテルは？', 'ホテル 宿 泊 近く'],
        ['近くを飛んでいる飛行機は？', '飛行機 便 近く'],
        ['一番近い通りを歩きたい', '歩 街 散歩'],
      ],
    },
    mic: '声で質問する',
    listening: '聞いています…',
    micFailed: 'マイクを使えませんでした。文字で入力してください。',
    send: '質問する',
    examples: [
      '東京の上空にいま何機いて、一番高い機体はどこへ向かっている？',
      '渋谷駅の近くでラーメン店を探して',
      '今日いちばん強かった地震はどこ？',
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
      find_places: (p) => `${p ? `${p} ` : ''}付近を探しています…`,
      find_airfares: (p) => `${p ? `${p} 行き` : ''}航空券を調べています…`,
      plan_route: (p) => `${p ? `${p} ` : ''}までの経路を調べています…`,
      town_buses: () => '地元のバス会社を探しています…',
      switch_layer: () => '地球の表示を変えています…',
      set_mood: () => '光と天気を切り替えています…',
      start_roam: (p) => `${p ? `${p} ` : 'ここ'}で自由飛行に入ります…`,
      ride_train: (p) => `${p ? `${p} ` : '付近'}の列車を自動追跡しています…`,
      find_flights: (p) => `${p ? `${p} ` : '付近'}の航空機を調べています…`,
      find_earthquakes: (p) => `${p ? `${p} ` : '世界'}の地震を調べています…`,
      find_fires: (p) => `${p ? `${p} ` : '付近'}の火災を調べています…`,
      show_place: (p) => `${p ?? '場所'} を探しています…`,
      walk_street: (p) => `${p ? `${p} ` : 'ここ'}の通りを探しています…`,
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
    flightsDown: '航空機データを取得できません。',
    cityFailed: '3D の建物を利用できないため、衛星画像だけを表示しています。',
    globeFailed: 'このブラウザーでは地球を描画できません。質問は使えます。',
    home: '地球全体',
    north: '北を上にする',
    closer: '近づく',
    farther: '離れる',
    engine: 'ソースコード',
    terms: '利用規約',
    privacy: 'プライバシー',
    copyright: '著作権・出典',
    legal: {
      terms: {
        title: '利用規約',
        paragraphs: [
          'God’s Eye（antist.ai/gods-eye）は Antist が運営する非商用の 3D 地球探索・移動支援ウェブサービスです。',
          '航空機、鉄道時刻、交通流、天気、3D 都市データは公開・提携データ元から取得した参考情報であり、安全に関わるナビゲーション用途には使用しないでください。',
          '新幹線・ホテル・航空券の予約ボタンは各公式予約サイト（スマートEX、えきねっと、楽天トラベル、Booking.com、Google フライト等）へ移動するもので、予約確定および決済はご自身で公式サイト上にて行うものとします。',
        ],
      },
      privacy: {
        title: 'プライバシーポリシー',
        paragraphs: [
          '位置情報は「現在地」ボタンを押した場合のみ取得し、その場の経路計算・検索にのみ使用します。サーバーに保存されることはありません。',
          '言語設定やオープンデータ（OpenStreetMap / PLATEAU）の高速表示キャッシュはお使いのブラウザ内（localStorage / Cache Storage / IndexedDB）にのみ保存され、ブラウザ設定からいつでも削除できます。',
          'AI への質問内容は地図・交通データの照会のみに使用し、第三者広告や追跡には使用しません。',
        ],
      },
      copyright: {
        title: '著作権・データ出典',
        paragraphs: [
          '© Antist（antist.ai）。ソースコードは MIT ライセンスのもと github.com/Antisubmissivist/gods-eye-view で公開しています。',
          '3D 地球・ストリートビュー：Google Photorealistic 3D Tiles、Google マップおよび Dynamic Street View © Google（Cesium ion © Cesium GS, Inc. 経由）。両社の利用規約に基づき、地図画面上のクレジット表示を維持しています。',
          'オープンデータ：日本 3D 都市モデル 国土交通省 Project PLATEAU（CC BY 4.0）、道路・建物データ © OpenStreetMap contributors（ODbL）、時刻表 Transitous、航空機 adsb.lol、気象 Open-Meteo、地震 USGS、火災 NASA FIRMS、船舶 Digitraffic / AISStream。',
        ],
      },
    },
  },
};

function duration(minutes, lang) {
  const [hour, minute] = {
    en: [' h ', ' min'],
    zh: [' 小时 ', ' 分钟'],
    ja: [' 時間 ', ' 分'],
  }[lang];
  return minutes < 60
    ? `${minutes}${minute}`
    : `${Math.floor(minutes / 60)}${hour}${minutes % 60}${minute}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WORDS = {
  zh: { Closed: '休息', 'Open 24 hours': '24 小时营业', to: '到' },
  ja: { Closed: '休業', 'Open 24 hours': '24 時間営業', to: 'から' },
};

/** "2027-01-08 Fri", with the weekday in the page's language. */
export const dated = (date, lang) =>
  `${date} ${new Date(`${date}T12:00Z`).toLocaleDateString(locale[lang], { timeZone: 'UTC', weekday: 'short' })}`;

/** Opening hours as Google writes them, with the days in the page's language. */
export function localDays(text, lang) {
  if (lang === 'en') return text;
  const format = new Intl.DateTimeFormat(locale[lang], {
    weekday: 'short',
    timeZone: 'UTC',
  });
  return text
    .replace(/\b(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\b/g, (day) =>
      // 2023-01-01 was a Sunday.
      format.format(Date.UTC(2023, 0, 1 + DAYS.indexOf(day))),
    )
    .replace(/Closed|Open 24 hours|\bto\b/g, (word) => WORDS[lang][word]);
}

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
