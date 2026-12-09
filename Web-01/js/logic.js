/**
 * 시작 홈페이지의 계산 함수 모음 (DOM·네트워크 없음).
 *
 * 브라우저에서는 window.StartLogic 으로, Node(테스트)에서는 require('./logic.js') 로 씁니다.
 * 화면 코드(app.js)는 여기 있는 함수로 날짜·날씨·뉴스·할 일 데이터를 만든 뒤 그리기만 합니다.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StartLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const pad2 = (n) => String(n).padStart(2, '0');
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  /* ───────────── 날짜·시계 ───────────── */

  /** 로컬 날짜 키 'YYYY-MM-DD' (toISOString은 UTC라 한국 오전 0~9시에 하루 밀리므로 쓰지 않음) */
  function dateKey(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function isValidDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /** 두 날짜 키 사이의 날 수 (b - a) */
  function daysBetween(aKey, bKey) {
    const toUtc = (k) => {
      const [y, m, d] = k.split('-').map(Number);
      return Date.UTC(y, m - 1, d);
    };
    return Math.round((toUtc(bKey) - toUtc(aKey)) / 86400000);
  }

  /** 시계 표시용 조각. hour12면 '오전/오후'와 1~12시. */
  function clockParts(d, opts) {
    const o = opts || {};
    const h = d.getHours();
    let hourText;
    let period = '';
    if (o.hour12) {
      period = h < 12 ? '오전' : '오후';
      hourText = String(h % 12 === 0 ? 12 : h % 12);
    } else {
      hourText = pad2(h);
    }
    return { period, main: hourText + ':' + pad2(d.getMinutes()), seconds: pad2(d.getSeconds()) };
  }

  function formatDateLong(d) {
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + WEEKDAYS[d.getDay()] + '요일';
  }

  function greeting(hour) {
    if (hour < 5) return '좋은 새벽이에요';
    if (hour < 11) return '좋은 아침이에요';
    if (hour < 17) return '좋은 오후예요';
    if (hour < 22) return '좋은 저녁이에요';
    return '편안한 밤 되세요';
  }

  /** 오늘 하루가 얼마나 지났는지 0~1 */
  function dayProgress(d) {
    const sec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
    return Math.min(1, Math.max(0, sec / 86400));
  }

  /** '방금', 'n분 전', 'n시간 전', 'n일 전' */
  function timeAgo(ms, nowMs) {
    const diff = Math.max(0, nowMs - ms);
    const min = Math.floor(diff / 60000);
    if (min < 1) return '방금';
    if (min < 60) return min + '분 전';
    const hour = Math.floor(min / 60);
    if (hour < 24) return hour + '시간 전';
    const day = Math.floor(hour / 24);
    if (day < 30) return day + '일 전';
    return Math.floor(day / 30) + '달 전';
  }

  /** 12345 → '1.2만', 1234 → '1,234' */
  function compactNumber(n) {
    const v = Number(n) || 0;
    if (Math.abs(v) >= 10000) {
      const man = v / 10000;
      return (man >= 100 ? Math.round(man) : Math.round(man * 10) / 10) + '만';
    }
    return v.toLocaleString('ko-KR');
  }

  /* ───────────── 검색·바로가기 ───────────── */

  const ENGINES = {
    google: { label: 'Google', url: 'https://www.google.com/search?q=' },
    naver: { label: '네이버', url: 'https://search.naver.com/search.naver?query=' },
    bing: { label: 'Bing', url: 'https://www.bing.com/search?q=' },
    duckduckgo: { label: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  };

  // 주소로 볼 끝자리. 'node.js'·'next.config' 같은 단어가 주소로 오해받지 않게 흔한 것만 둡니다.
  const TLDS = ['com', 'net', 'org', 'kr', 'io', 'dev', 'app', 'ai', 'me', 'co', 'gg', 'xyz', 'edu', 'gov', 'so',
    'tv', 'info', 'us', 'uk', 'jp', 'cn', 'de', 'fr', 'page', 'site', 'blog', 'link', 'cloud', 'tech', 'ly', 'to', 'sh', 'fm', 'im', 'one', 'world', 'zone', 'run'];

  /** 검색창 글이 주소처럼 보이는가 (공백 없음 + http(s):// 또는 알려진 끝자리) */
  function looksLikeUrl(text) {
    const t = String(text || '').trim();
    if (!t || /\s/.test(t)) return false;
    if (/^https?:\/\/[^/\s]+/i.test(t)) return true;
    if (/^localhost(:\d{1,5})?(\/.*)?$/i.test(t)) return true;
    if (/^(\d{1,3}\.){3}\d{1,3}(:\d{1,5})?(\/.*)?$/.test(t)) return true;
    const m = /^([a-z0-9가-힣-]+\.)+([a-z]{2,})(:\d{1,5})?([/?#].*)?$/i.exec(t);
    if (!m) return false;
    return TLDS.includes(m[2].toLowerCase());
  }

  /** 검색창 제출 → 이동할 주소 */
  function resolveSearch(text, engineId) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (looksLikeUrl(t)) {
      const href = normalizeUrl(t);
      if (href) return { type: 'url', href };
    }
    const engine = ENGINES[engineId] || ENGINES.google;
    return { type: 'search', href: engine.url + encodeURIComponent(t) };
  }

  /** 사용자가 적은 주소를 안전한 http(s) 주소로. javascript:, data: 등은 null. */
  function normalizeUrl(input) {
    let t = String(input || '').trim();
    if (!t) return null;
    // 'javascript:' 'data:' 같은 스킴은 그대로 두었다가 아래에서 거절합니다.
    // 'github.com:8080' 'localhost:3000'처럼 콜론 뒤가 숫자(포트)면 스킴이 아니라 주소입니다.
    const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(t);
    if (!hasScheme) t = (/^(localhost|127\.0\.0\.1)([:/]|$)/i.test(t) ? 'http://' : 'https://') + t;
    let u;
    try { u = new URL(t); } catch (e) { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    return u.href;
  }

  function hostOf(url) {
    try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  const TILE_COLORS = ['#1a73e8', '#d93025', '#188038', '#e37400', '#9334e6', '#007b83', '#c5221f', '#3f51b5'];

  function hashString(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return Math.abs(h);
  }

  /** 바로가기 동그라미에 쓸 글자와 색 (사이트 아이콘을 외부에서 받지 않음 — 방문 사이트 목록이 새지 않게) */
  function tileLook(name, url) {
    const label = String(name || hostOf(url) || '?').trim();
    const first = Array.from(label)[0] || '?';
    return { letter: first.toUpperCase(), color: TILE_COLORS[hashString(hostOf(url) || label) % TILE_COLORS.length] };
  }

  const MAX_SHORTCUTS = 12;
  const DEFAULT_SHORTCUTS = [
    { name: 'YouTube', url: 'https://www.youtube.com/' },
    { name: 'Gmail', url: 'https://mail.google.com/' },
    { name: '네이버', url: 'https://www.naver.com/' },
    { name: 'GitHub', url: 'https://github.com/' },
    { name: 'Claude', url: 'https://claude.ai/' },
    { name: '위키백과', url: 'https://ko.wikipedia.org/' },
  ];

  /** 저장된 바로가기 목록을 검사해 안전한 것만 남김 */
  function sanitizeShortcuts(raw) {
    if (!Array.isArray(raw)) return DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    const out = [];
    for (const s of raw) {
      if (!s || typeof s !== 'object') continue;
      const url = normalizeUrl(s.url);
      const name = String(s.name || '').trim().slice(0, 20);
      if (!url || !name) continue;
      out.push({ name, url });
      if (out.length >= MAX_SHORTCUTS) break;
    }
    return out;
  }

  /** 편집 창의 입력 줄들을 검사. 오류가 있으면 줄 번호별 메시지. */
  function validateShortcutRows(rows) {
    const errors = [];
    const items = [];
    rows.forEach((r, i) => {
      const name = String(r.name || '').trim();
      const urlText = String(r.url || '').trim();
      if (!name && !urlText) return; // 빈 줄은 무시
      const url = normalizeUrl(urlText);
      if (!name) errors.push({ index: i, field: 'name', message: '이름을 적어 주세요.' });
      else if (name.length > 20) errors.push({ index: i, field: 'name', message: '이름은 20자까지예요.' });
      if (!url) errors.push({ index: i, field: 'url', message: 'http:// 또는 https:// 로 열 수 있는 주소를 적어 주세요.' });
      if (name && name.length <= 20 && url) items.push({ name, url });
    });
    if (items.length > MAX_SHORTCUTS) errors.push({ index: -1, field: 'all', message: '바로가기는 ' + MAX_SHORTCUTS + '개까지예요.' });
    return { ok: errors.length === 0, errors, items };
  }

  /* ───────────── 할 일 ───────────── */

  const MAX_TODO_TEXT = 120;
  const MAX_TODOS = 50;

  function newId() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function emptyTodos(today) {
    return { version: 1, day: today, items: [] };
  }

  /** 저장소에서 읽은 값이 깨졌어도 쓸 수 있는 형태로 */
  function sanitizeTodos(raw, today) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return emptyTodos(today);
    const day = isValidDateKey(raw.day) ? raw.day : today;
    const items = [];
    for (const it of raw.items) {
      if (!it || typeof it !== 'object') continue;
      const text = String(it.text || '').trim().slice(0, MAX_TODO_TEXT);
      if (!text) continue;
      items.push({
        id: typeof it.id === 'string' && it.id ? it.id : newId(),
        text,
        done: it.done === true,
        created: isValidDateKey(it.created) ? it.created : day,
      });
      if (items.length >= MAX_TODOS) break;
    }
    return { version: 1, day, items };
  }

  function addTodo(state, text, today) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    if (!t) return { state, error: '할 일을 적어 주세요.' };
    if (t.length > MAX_TODO_TEXT) return { state, error: '할 일은 ' + MAX_TODO_TEXT + '자까지 적을 수 있어요.' };
    if (state.items.length >= MAX_TODOS) return { state, error: '할 일은 ' + MAX_TODOS + '개까지예요. 끝낸 일을 지워 주세요.' };
    const item = { id: newId(), text: t, done: false, created: today };
    return { state: { ...state, items: [...state.items, item] }, error: null, item };
  }

  function toggleTodo(state, id) {
    return { ...state, items: state.items.map((it) => (it.id === id ? { ...it, done: !it.done } : it)) };
  }

  function editTodo(state, id, text) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > MAX_TODO_TEXT) return state;
    return { ...state, items: state.items.map((it) => (it.id === id ? { ...it, text: t } : it)) };
  }

  function removeTodo(state, id) {
    const index = state.items.findIndex((it) => it.id === id);
    if (index < 0) return { state, removed: null, index: -1 };
    const items = state.items.slice();
    const [removed] = items.splice(index, 1);
    return { state: { ...state, items }, removed, index };
  }

  function restoreTodo(state, item, index) {
    if (!item || state.items.some((it) => it.id === item.id)) return state;
    const items = state.items.slice();
    items.splice(Math.min(Math.max(0, index), items.length), 0, item);
    return { ...state, items };
  }

  function clearDone(state) {
    const removed = state.items.filter((it) => it.done).length;
    return { state: { ...state, items: state.items.filter((it) => !it.done) }, removed };
  }

  /**
   * 날짜가 바뀌었을 때의 규칙:
   *  - 끝낸 일(체크한 일)은 정리해서 지운다.
   *  - 못 끝낸 일은 오늘 목록으로 그대로 넘어온다(처음 적은 날짜는 남겨서 'N일째'로 보여 줌).
   */
  function rollover(state, today) {
    if (state.day === today) return { state, changed: false, cleared: 0, carried: 0 };
    const kept = state.items.filter((it) => !it.done);
    return {
      state: { version: 1, day: today, items: kept },
      changed: true,
      cleared: state.items.length - kept.length,
      carried: kept.length,
    };
  }

  /** 넘어온 일의 꼬리표: 같은 날이면 null, 하루 전이면 '어제부터', 그보다 오래면 'N일째' */
  function carryLabel(created, today) {
    if (!isValidDateKey(created) || !isValidDateKey(today)) return null;
    const d = daysBetween(created, today);
    if (d <= 0) return null;
    if (d === 1) return '어제부터';
    return (d + 1) + '일째';
  }

  function rolloverMessage(r) {
    if (!r || !r.changed || (r.cleared === 0 && r.carried === 0)) return '';
    if (r.cleared && r.carried) return '날짜가 바뀌어 끝낸 ' + r.cleared + '개는 정리했고, 못 끝낸 ' + r.carried + '개를 오늘로 옮겼어요.';
    if (r.cleared) return '날짜가 바뀌어 끝낸 ' + r.cleared + '개를 정리했어요.';
    return '날짜가 바뀌어 못 끝낸 ' + r.carried + '개를 오늘로 옮겼어요.';
  }

  /* ───────────── 날씨 ───────────── */

  // WMO 날씨 코드 → 한국어 설명과 아이콘 이름 (Open-Meteo 문서의 코드표)
  const WMO = {
    0: ['맑음', 'clear'], 1: ['대체로 맑음', 'clear'], 2: ['구름 조금', 'partly'], 3: ['흐림', 'cloudy'],
    45: ['안개', 'fog'], 48: ['짙은 안개', 'fog'],
    51: ['약한 이슬비', 'drizzle'], 53: ['이슬비', 'drizzle'], 55: ['강한 이슬비', 'drizzle'],
    56: ['어는 이슬비', 'drizzle'], 57: ['강한 어는 이슬비', 'drizzle'],
    61: ['약한 비', 'rain'], 63: ['비', 'rain'], 65: ['강한 비', 'rain'],
    66: ['어는 비', 'rain'], 67: ['강한 어는 비', 'rain'],
    71: ['약한 눈', 'snow'], 73: ['눈', 'snow'], 75: ['많은 눈', 'snow'], 77: ['싸락눈', 'snow'],
    80: ['약한 소나기', 'rain'], 81: ['소나기', 'rain'], 82: ['강한 소나기', 'rain'],
    85: ['약한 눈보라', 'snow'], 86: ['눈보라', 'snow'],
    95: ['뇌우', 'thunder'], 96: ['우박 동반 뇌우', 'thunder'], 99: ['강한 우박 동반 뇌우', 'thunder'],
  };

  /** 아이콘 이름은 'clear-day', 'partly-night', 'rain' 처럼 낮/밤이 필요한 것만 접미사가 붙음 */
  function weatherInfo(code, isDay) {
    const hit = WMO[code] || ['알 수 없음', 'cloudy'];
    let icon = hit[1];
    if (icon === 'clear' || icon === 'partly') icon += isDay === false || isDay === 0 ? '-night' : '-day';
    let label = hit[0];
    if ((code === 0 || code === 1) && (isDay === false || isDay === 0)) label = code === 0 ? '맑은 밤' : '대체로 맑은 밤';
    return { label, icon };
  }

  const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const round = (v) => (v === null ? null : Math.round(v));

  /** Open-Meteo forecast 응답 → 화면에 쓸 형태 */
  function parseForecast(json) {
    if (!json || !json.current || !json.daily || !Array.isArray(json.daily.time)) throw new Error('날씨 응답 형식이 달라요.');
    const c = json.current;
    const d = json.daily;
    const h = json.hourly || { time: [] };
    const current = {
      time: c.time,
      temp: num(c.temperature_2m),
      feels: num(c.apparent_temperature),
      humidity: num(c.relative_humidity_2m),
      wind: num(c.wind_speed_10m),
      code: c.weather_code,
      isDay: c.is_day === 1,
    };
    if (current.temp === null) throw new Error('현재 기온이 없어요.');
    const today = {
      max: num(d.temperature_2m_max && d.temperature_2m_max[0]),
      min: num(d.temperature_2m_min && d.temperature_2m_min[0]),
      pop: num(d.precipitation_probability_max && d.precipitation_probability_max[0]),
      sunrise: d.sunrise ? d.sunrise[0] : null,
      sunset: d.sunset ? d.sunset[0] : null,
    };
    // 지금 시각 이후 3시간 간격 6칸
    const hourly = [];
    const startIdx = Math.max(0, (h.time || []).findIndex((t) => t > c.time));
    for (let i = startIdx + 2; i < (h.time || []).length && hourly.length < 6; i += 3) {
      hourly.push({
        time: h.time[i],
        hour: Number(String(h.time[i]).slice(11, 13)),
        temp: num(h.temperature_2m[i]),
        code: h.weather_code[i],
        isDay: h.is_day ? h.is_day[i] === 1 : true,
        pop: num(h.precipitation_probability ? h.precipitation_probability[i] : null),
      });
    }
    const daily = [];
    for (let i = 1; i < d.time.length && daily.length < 3; i++) {
      daily.push({
        key: d.time[i],
        code: d.weather_code[i],
        max: num(d.temperature_2m_max[i]),
        min: num(d.temperature_2m_min[i]),
        pop: num(d.precipitation_probability_max ? d.precipitation_probability_max[i] : null),
      });
    }
    return { current, today, hourly, daily, timezone: json.timezone || '' };
  }

  /** '2026-12-09' → '내일' / '목 12/10' (기준일 todayKey) */
  function dayLabel(key, todayKey) {
    const diff = daysBetween(todayKey, key);
    const [y, m, d] = key.split('-').map(Number);
    const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
    if (diff === 1) return '내일';
    return wd + ' ' + m + '/' + d;
  }

  function hourLabel(hour) {
    if (hour === 0) return '자정';
    if (hour === 12) return '정오';
    return (hour < 12 ? '오전 ' : '오후 ') + (hour % 12) + '시';
  }

  // 환경부 대기질 예보 기준(2018~) — PM10: 좋음 0~30, 보통 31~80, 나쁨 81~150, 매우 나쁨 151~
  //                                    PM2.5: 좋음 0~15, 보통 16~35, 나쁨 36~75, 매우 나쁨 76~
  const PM_LEVELS = { pm10: [30, 80, 150], pm25: [15, 35, 75] };
  const PM_LABELS = ['좋음', '보통', '나쁨', '매우 나쁨'];

  function pmGrade(kind, value) {
    const v = num(value);
    if (v === null) return null;
    const cut = PM_LEVELS[kind];
    if (!cut) return null;
    const r = Math.round(v);
    let level = 3;
    if (r <= cut[0]) level = 0;
    else if (r <= cut[1]) level = 1;
    else if (r <= cut[2]) level = 2;
    return { level, label: PM_LABELS[level], value: r };
  }

  function parseAir(json) {
    if (!json || !json.current) return null;
    const pm10 = pmGrade('pm10', json.current.pm10);
    const pm25 = pmGrade('pm25', json.current.pm2_5);
    if (!pm10 && !pm25) return null;
    return { pm10, pm25 };
  }

  /** 한 줄 조언 — 우산·옷차림·마스크 */
  function weatherAdvice(w, air) {
    if (!w) return '';
    const tips = [];
    const nextPop = Math.max(w.today.pop || 0, ...w.hourly.slice(0, 4).map((x) => x.pop || 0));
    const info = WMO[w.current.code];
    const kind = info ? info[1] : '';
    if (kind === 'snow') tips.push('눈이 와요. 미끄럼 조심하세요');
    else if (kind === 'rain' || kind === 'drizzle' || kind === 'thunder') tips.push('비가 와요. 우산을 챙기세요');
    else if (nextPop >= 60) tips.push('비 올 확률 ' + nextPop + '%. 우산을 챙기세요');
    else if (nextPop >= 40) tips.push('비 올 수도 있어요(' + nextPop + '%). 작은 우산이 있으면 좋아요');
    const feels = w.current.feels !== null ? w.current.feels : w.current.temp;
    if (feels <= -10) tips.push('아주 추워요. 두꺼운 외투와 장갑을');
    else if (feels <= 0) tips.push('영하의 체감 온도예요. 따뜻하게 입으세요');
    else if (feels >= 33) tips.push('무더워요. 물을 자주 드세요');
    if (w.today.max !== null && w.today.min !== null && w.today.max - w.today.min >= 10) tips.push('일교차가 ' + Math.round(w.today.max - w.today.min) + '도로 커요');
    if (air) {
      const worst = Math.max(air.pm10 ? air.pm10.level : 0, air.pm25 ? air.pm25.level : 0);
      if (worst >= 2) tips.push('미세먼지가 나빠요. 마스크를 챙기세요');
    }
    if (tips.length === 0) return '외출하기 무난한 날씨예요.';
    return tips.slice(0, 2).join(' · ') + '.';
  }

  function forecastUrl(lat, lon) {
    const p = new URLSearchParams({
      latitude: String(lat), longitude: String(lon),
      current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m',
      hourly: 'temperature_2m,weather_code,precipitation_probability,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset',
      timezone: 'auto', forecast_days: '4', forecast_hours: '24', wind_speed_unit: 'ms',
    });
    return 'https://api.open-meteo.com/v1/forecast?' + p.toString();
  }

  function airUrl(lat, lon) {
    const p = new URLSearchParams({ latitude: String(lat), longitude: String(lon), current: 'pm10,pm2_5', timezone: 'auto' });
    return 'https://air-quality-api.open-meteo.com/v1/air-quality?' + p.toString();
  }

  /* ───────────── 도시 검색 ───────────── */

  // 자주 쓰는 도시 (Open-Meteo 지오코딩으로 확인한 좌표)
  const QUICK_CITIES = [
    { name: '서울', lat: 37.566, lon: 126.9784, admin: '서울특별시' },
    { name: '부산', lat: 35.10168, lon: 129.03004, admin: '부산광역시' },
    { name: '인천', lat: 37.45646, lon: 126.70515, admin: '인천광역시' },
    { name: '대구', lat: 35.87102, lon: 128.60121, admin: '대구광역시' },
    { name: '대전', lat: 36.35022, lon: 127.3848, admin: '대전광역시' },
    { name: '광주', lat: 35.15472, lon: 126.91556, admin: '광주광역시' },
    { name: '울산', lat: 35.53917, lon: 129.3124, admin: '울산광역시' },
    { name: '수원', lat: 37.27818, lon: 127.03164, admin: '경기도' },
    { name: '제주', lat: 33.50972, lon: 126.52194, admin: '제주특별자치도' },
  ];

  /**
   * Open-Meteo 지오코딩은 한국어 지명을 정확히 써야 찾습니다('부산'은 산 이름, '부산광역시'가 도시).
   * 그래서 '시·광역시·특별시·군'을 붙인 이름도 함께 찾아서 합칩니다.
   */
  function geocodeQueries(q) {
    const t = String(q || '').trim().replace(/\s+/g, ' ');
    if (!t) return [];
    const list = [t];
    if (/[가-힣]$/.test(t) && !/(시|군|구|도|동|읍|면|리)$/.test(t)) {
      list.push(t + '시', t + '광역시', t + '특별시', t + '군');
    }
    return list;
  }

  const FEATURE_RANK = { PPLC: 0, PPLA: 1, PPLA2: 2, PPLA3: 3, PPLA4: 4, PPL: 5, PPLX: 6 };

  /** 여러 검색 결과를 합쳐 도시다운 것부터 (수도·도청 소재지·인구 순) */
  function rankGeocodeResults(lists) {
    const seen = new Set();
    const all = [];
    for (const json of lists) {
      const results = json && Array.isArray(json.results) ? json.results : [];
      for (const r of results) {
        if (!r || typeof r.latitude !== 'number' || typeof r.longitude !== 'number') continue;
        const key = r.id || r.latitude.toFixed(3) + ',' + r.longitude.toFixed(3);
        if (seen.has(key)) continue;
        seen.add(key);
        all.push(r);
      }
    }
    const rank = (r) => (r.feature_code in FEATURE_RANK ? FEATURE_RANK[r.feature_code] : 9);
    all.sort((a, b) => rank(a) - rank(b) || (b.population || 0) - (a.population || 0));
    return all.slice(0, 8).map((r) => ({
      name: shortPlaceName(String(r.name || '')),
      fullName: String(r.name || ''),
      detail: [r.admin1, r.country].filter(Boolean).filter((v, i, arr) => arr.indexOf(v) === i && v !== r.name).join(' · '),
      lat: r.latitude,
      lon: r.longitude,
      admin: String(r.admin1 || ''),
    }));
  }

  /** '서울특별시' → '서울', '부산광역시' → '부산' (짧게 보여 주기용) */
  function shortPlaceName(name) {
    const m = /^(.+?)(특별시|광역시|특별자치시)$/.exec(name);
    return m ? m[1] : name;
  }

  function geocodeUrl(q) {
    const p = new URLSearchParams({ name: q, count: '6', language: 'ko', format: 'json' });
    return 'https://geocoding-api.open-meteo.com/v1/search?' + p.toString();
  }

  function reverseGeocodeUrl(lat, lon) {
    const p = new URLSearchParams({ latitude: String(lat), longitude: String(lon), localityLanguage: 'ko' });
    return 'https://api.bigdatacloud.net/data/reverse-geocode-client?' + p.toString();
  }

  function placeFromReverse(json) {
    if (!json || typeof json !== 'object') return null;
    const name = json.city || json.locality || json.principalSubdivision || '';
    if (!name) return null;
    return { name: shortPlaceName(String(name)).slice(0, 30), admin: String(json.principalSubdivision || '').slice(0, 30) };
  }

  /* ───────────── 뉴스 ───────────── */

  function safeHttpUrl(u) {
    if (typeof u !== 'string') return null;
    try {
      const url = new URL(u);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch (e) { return null; }
  }

  const clip = (s, n) => {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  };

  const NEWS_SOURCES = {
    hn: { label: 'Hacker News', home: 'https://news.ycombinator.com/' },
    github: { label: 'GitHub 인기', home: 'https://github.com/trending' },
    dev: { label: 'DEV', home: 'https://dev.to/top/week' },
  };

  function newsUrl(source, nowMs) {
    if (source === 'hn') return 'https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=30';
    if (source === 'dev') return 'https://dev.to/api/articles?top=7&per_page=20';
    if (source === 'github') {
      const since = dateKey(new Date(nowMs - 7 * 86400000));
      const p = new URLSearchParams({ q: 'created:>' + since, sort: 'stars', order: 'desc', per_page: '15' });
      return 'https://api.github.com/search/repositories?' + p.toString();
    }
    return null;
  }

  function fromHackerNews(json) {
    const hits = json && Array.isArray(json.hits) ? json.hits : [];
    return hits
      .filter((h) => h && h.title && h.objectID)
      .map((h) => {
        const discussUrl = 'https://news.ycombinator.com/item?id=' + encodeURIComponent(h.objectID);
        const url = safeHttpUrl(h.url) || discussUrl;
        return {
          id: 'hn-' + h.objectID,
          title: clip(h.title, 160),
          url,
          site: hostOf(url),
          score: Number(h.points) || 0,
          comments: Number(h.num_comments) || 0,
          discussUrl,
          time: (Number(h.created_at_i) || 0) * 1000,
          desc: '',
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  function fromGitHub(json) {
    const items = json && Array.isArray(json.items) ? json.items : [];
    return items
      .filter((r) => r && r.full_name && safeHttpUrl(r.html_url))
      .map((r) => ({
        id: 'gh-' + r.id,
        title: clip(r.full_name, 100),
        url: safeHttpUrl(r.html_url),
        site: r.language ? String(r.language) : 'GitHub',
        score: Number(r.stargazers_count) || 0,
        comments: null,
        discussUrl: null,
        time: Date.parse(r.created_at) || 0,
        desc: clip(r.description, 140),
      }));
  }

  function fromDev(json) {
    const items = Array.isArray(json) ? json : [];
    return items
      .filter((a) => a && a.title && safeHttpUrl(a.url))
      .map((a) => ({
        id: 'dev-' + a.id,
        title: clip(a.title, 160),
        url: safeHttpUrl(a.url),
        site: 'dev.to' + (a.user && a.user.name ? ' · ' + clip(a.user.name, 30) : ''),
        score: Number(a.positive_reactions_count) || 0,
        comments: Number(a.comments_count) || 0,
        discussUrl: safeHttpUrl(a.url) + '#comments',
        time: Date.parse(a.published_at) || 0,
        desc: '',
      }));
  }

  function parseNews(source, json) {
    if (source === 'hn') return fromHackerNews(json);
    if (source === 'github') return fromGitHub(json);
    if (source === 'dev') return fromDev(json);
    return [];
  }

  /** 영어 기사를 구글 번역으로 열기 */
  function translatedUrl(url) {
    return 'https://translate.google.com/translate?sl=auto&tl=ko&u=' + encodeURIComponent(url);
  }

  // 한국어 기술 뉴스는 브라우저에서 직접 불러오는 것(CORS)을 막아 두어서, 바로가기로만 둡니다.
  const KOREAN_NEWS_LINKS = [
    { name: 'GeekNews', url: 'https://news.hada.io/' },
    { name: 'ZDNet Korea', url: 'https://zdnet.co.kr/' },
    { name: '블로터', url: 'https://www.bloter.net/' },
    { name: '전자신문', url: 'https://www.etnews.com/' },
  ];

  /* ───────────── 캐시·설정 ───────────── */

  /** 저장해 둔 응답. 없거나 깨졌으면 null, 있으면 신선한지와 나이 */
  function readCache(storage, key, ttlMs, nowMs) {
    let raw = null;
    try { raw = storage.getItem(key); } catch (e) { return null; }
    if (!raw) return null;
    let entry;
    try { entry = JSON.parse(raw); } catch (e) { return null; }
    if (!entry || typeof entry.at !== 'number' || !('data' in entry)) return null;
    const age = nowMs - entry.at;
    return { data: entry.data, at: entry.at, age, fresh: age >= 0 && age < ttlMs };
  }

  function writeCache(storage, key, data, nowMs) {
    try {
      storage.setItem(key, JSON.stringify({ at: nowMs, data }));
      return true;
    } catch (e) { return false; }
  }

  const DEFAULT_SETTINGS = {
    name: '',
    hour12: false,
    showSeconds: true,
    engine: 'google',
    theme: 'system',
    translateNews: false,
    newsSource: 'hn',
    location: { name: '서울', lat: 37.566, lon: 126.9784, admin: '서울특별시' },
  };

  function sanitizeSettings(raw) {
    const s = { ...DEFAULT_SETTINGS, location: { ...DEFAULT_SETTINGS.location } };
    if (!raw || typeof raw !== 'object') return s;
    if (typeof raw.name === 'string') s.name = raw.name.trim().slice(0, 20);
    if (typeof raw.hour12 === 'boolean') s.hour12 = raw.hour12;
    if (typeof raw.showSeconds === 'boolean') s.showSeconds = raw.showSeconds;
    if (raw.engine in ENGINES) s.engine = raw.engine;
    if (['system', 'light', 'dark'].includes(raw.theme)) s.theme = raw.theme;
    if (typeof raw.translateNews === 'boolean') s.translateNews = raw.translateNews;
    if (raw.newsSource in NEWS_SOURCES) s.newsSource = raw.newsSource;
    const loc = raw.location;
    if (loc && typeof loc === 'object' && typeof loc.lat === 'number' && typeof loc.lon === 'number'
      && Math.abs(loc.lat) <= 90 && Math.abs(loc.lon) <= 180 && typeof loc.name === 'string' && loc.name.trim()) {
      s.location = { name: loc.name.trim().slice(0, 30), lat: loc.lat, lon: loc.lon, admin: typeof loc.admin === 'string' ? loc.admin.slice(0, 30) : '' };
    }
    return s;
  }

  /** 날씨 캐시 키 — 같은 장소(소수 둘째 자리)면 같은 키 */
  function weatherCacheKey(lat, lon) {
    return 'web01/cache/weather/' + lat.toFixed(2) + ',' + lon.toFixed(2);
  }

  return {
    dateKey, isValidDateKey, daysBetween, clockParts, formatDateLong, greeting, dayProgress, timeAgo, compactNumber,
    ENGINES, looksLikeUrl, resolveSearch, normalizeUrl, hostOf, tileLook,
    MAX_SHORTCUTS, DEFAULT_SHORTCUTS, sanitizeShortcuts, validateShortcutRows,
    MAX_TODO_TEXT, MAX_TODOS, emptyTodos, sanitizeTodos, addTodo, toggleTodo, editTodo, removeTodo, restoreTodo, clearDone,
    rollover, carryLabel, rolloverMessage,
    weatherInfo, parseForecast, dayLabel, hourLabel, pmGrade, parseAir, weatherAdvice, forecastUrl, airUrl,
    QUICK_CITIES, geocodeQueries, rankGeocodeResults, shortPlaceName, geocodeUrl, reverseGeocodeUrl, placeFromReverse,
    NEWS_SOURCES, newsUrl, parseNews, safeHttpUrl, translatedUrl, KOREAN_NEWS_LINKS,
    readCache, writeCache, DEFAULT_SETTINGS, sanitizeSettings, weatherCacheKey,
  };
});
