// 실행: Web-01 폴더에서  node --test
// 화면 없이 계산 로직(js/logic.js)을 검사합니다. 네트워크는 쓰지 않고, 실제 API 응답 모양을 본뜬 값으로 확인합니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

test('날짜 키는 UTC가 아니라 로컬 날짜', () => {
  assert.equal(L.dateKey(new Date(2026, 11, 8, 0, 30)), '2026-12-08');
  assert.equal(L.daysBetween('2026-12-06', '2026-12-08'), 2);
  assert.equal(L.daysBetween('2026-12-31', '2027-01-01'), 1);
  assert.equal(L.isValidDateKey('2026-02-30'), false);
  assert.equal(L.isValidDateKey('2026-12-08'), true);
  assert.equal(L.isValidDateKey('20261208'), false);
});

test('시계: 24시간제·12시간제, 날짜, 인사말', () => {
  const d = new Date(2026, 11, 8, 19, 5, 7);
  assert.deepEqual(L.clockParts(d, { hour12: false }), { period: '', main: '19:05', seconds: '07' });
  assert.deepEqual(L.clockParts(d, { hour12: true }), { period: '오후', main: '7:05', seconds: '07' });
  assert.equal(L.clockParts(new Date(2026, 0, 1, 0, 0, 0), { hour12: true }).main, '12:00');
  assert.equal(L.clockParts(new Date(2026, 0, 1, 0, 0, 0), { hour12: true }).period, '오전');
  assert.equal(L.formatDateLong(d), '2026년 12월 8일 화요일');
  assert.equal(L.greeting(3), '좋은 새벽이에요');
  assert.equal(L.greeting(8), '좋은 아침이에요');
  assert.equal(L.greeting(13), '좋은 오후예요');
  assert.equal(L.greeting(19), '좋은 저녁이에요');
  assert.equal(L.greeting(23), '편안한 밤 되세요');
  assert.equal(L.dayProgress(new Date(2026, 0, 1, 12, 0, 0)), 0.5);
});

test('시간 경과·숫자 줄이기', () => {
  const now = Date.UTC(2026, 11, 8, 10, 0, 0);
  assert.equal(L.timeAgo(now - 20 * 1000, now), '방금');
  assert.equal(L.timeAgo(now - 5 * 60000, now), '5분 전');
  assert.equal(L.timeAgo(now - 3 * 3600000, now), '3시간 전');
  assert.equal(L.timeAgo(now - 2 * 86400000, now), '2일 전');
  assert.equal(L.compactNumber(1234), '1,234');
  assert.equal(L.compactNumber(12345), '1.2만');
  assert.equal(L.compactNumber(1234567), '123만');
});

test('검색창: 주소는 바로 이동, 단어는 검색', () => {
  assert.equal(L.looksLikeUrl('github.com'), true);
  assert.equal(L.looksLikeUrl('naver.com/news'), true);
  assert.equal(L.looksLikeUrl('https://example.org/a b'), false);
  assert.equal(L.looksLikeUrl('https://example.org/x'), true);
  assert.equal(L.looksLikeUrl('localhost:8000'), true);
  assert.equal(L.looksLikeUrl('node.js'), false, "'node.js'는 검색어");
  assert.equal(L.looksLikeUrl('오늘 날씨'), false);
  assert.equal(L.looksLikeUrl('3.14'), false);
  assert.deepEqual(L.resolveSearch('github.com', 'google'), { type: 'url', href: 'https://github.com/' });
  assert.deepEqual(L.resolveSearch('localhost:3000', 'google'), { type: 'url', href: 'http://localhost:3000/' });
  assert.deepEqual(L.resolveSearch('오늘 날씨', 'google'), { type: 'search', href: 'https://www.google.com/search?q=' + encodeURIComponent('오늘 날씨') });
  assert.equal(L.resolveSearch('맛집', 'naver').href, 'https://search.naver.com/search.naver?query=' + encodeURIComponent('맛집'));
  assert.equal(L.resolveSearch('x', 'unknown').href.startsWith('https://www.google.com/'), true);
  assert.equal(L.resolveSearch('   ', 'google'), null);
});

test('주소 정리: http(s)만 허용 (javascript: 등 거절)', () => {
  assert.equal(L.normalizeUrl('naver.com'), 'https://naver.com/');
  assert.equal(L.normalizeUrl('http://intranet.local/x'), 'http://intranet.local/x');
  assert.equal(L.normalizeUrl('github.com:8080/a'), 'https://github.com:8080/a');
  assert.equal(L.normalizeUrl('javascript:alert(1)'), null);
  assert.equal(L.normalizeUrl('JavaScript:alert(1)'), null);
  assert.equal(L.normalizeUrl('data:text/html,<b>x</b>'), null);
  assert.equal(L.normalizeUrl('ftp://a.com'), null);
  assert.equal(L.normalizeUrl(''), null);
});

test('바로가기: 검사·기본값·최대 개수', () => {
  assert.equal(L.sanitizeShortcuts(null).length, L.DEFAULT_SHORTCUTS.length);
  const s = L.sanitizeShortcuts([{ name: '좋음', url: 'example.com' }, { name: '나쁨', url: 'javascript:alert(1)' }, { name: '', url: 'a.com' }, 7]);
  assert.deepEqual(s, [{ name: '좋음', url: 'https://example.com/' }]);
  const many = Array.from({ length: 20 }, (_, i) => ({ name: 'n' + i, url: 'https://e' + i + '.com' }));
  assert.equal(L.sanitizeShortcuts(many).length, L.MAX_SHORTCUTS);
  const v = L.validateShortcutRows([{ name: 'A', url: 'a.com' }, { name: '', url: '' }, { name: '', url: 'b.com' }, { name: 'C', url: 'javascript:x' }]);
  assert.equal(v.ok, false);
  assert.deepEqual(v.errors.map((e) => [e.index, e.field]), [[2, 'name'], [3, 'url']]);
  assert.deepEqual(v.items, [{ name: 'A', url: 'https://a.com/' }]);
  const look = L.tileLook('github', 'https://github.com/');
  assert.equal(look.letter, 'G');
  assert.match(look.color, /^#[0-9a-f]{6}$/);
});

test('할 일: 추가·체크·고치기·삭제·되돌리기·완료 지우기', () => {
  let st = L.emptyTodos('2026-12-08');
  let r = L.addTodo(st, '  보고서   쓰기 ', '2026-12-08');
  assert.equal(r.error, null);
  st = r.state;
  assert.equal(st.items[0].text, '보고서 쓰기');
  assert.equal(L.addTodo(st, '   ', '2026-12-08').error, '할 일을 적어 주세요.');
  assert.match(L.addTodo(st, 'x'.repeat(121), '2026-12-08').error, /120자/);
  st = L.addTodo(st, '운동', '2026-12-08').state;
  const id0 = st.items[0].id;
  st = L.toggleTodo(st, id0);
  assert.equal(st.items[0].done, true);
  st = L.editTodo(st, id0, '보고서 마감');
  assert.equal(st.items[0].text, '보고서 마감');
  assert.equal(L.editTodo(st, id0, '   ').items[0].text, '보고서 마감', '빈 글로는 안 바뀜');
  const rem = L.removeTodo(st, id0);
  assert.equal(rem.state.items.length, 1);
  st = L.restoreTodo(rem.state, rem.removed, rem.index);
  assert.equal(st.items[0].id, id0, '같은 자리로 되돌아옴');
  const cd = L.clearDone(st);
  assert.equal(cd.removed, 1);
  assert.equal(cd.state.items.length, 1);
});

test('할 일: 최대 50개', () => {
  let st = L.emptyTodos('2026-12-08');
  for (let i = 0; i < L.MAX_TODOS; i++) st = L.addTodo(st, 't' + i, '2026-12-08').state;
  assert.match(L.addTodo(st, 'over', '2026-12-08').error, /50개/);
});

test('날짜가 바뀌면: 끝낸 일은 정리, 못 끝낸 일은 오늘로 (처음 날짜 유지)', () => {
  const st = {
    version: 1, day: '2026-12-06',
    items: [
      { id: 'a', text: '끝냄', done: true, created: '2026-12-06' },
      { id: 'b', text: '못 끝냄', done: false, created: '2026-12-06' },
      { id: 'c', text: '더 오래됨', done: false, created: '2026-12-01' },
    ],
  };
  const r = L.rollover(st, '2026-12-08');
  assert.equal(r.changed, true);
  assert.equal(r.cleared, 1);
  assert.equal(r.carried, 2);
  assert.equal(r.state.day, '2026-12-08');
  assert.deepEqual(r.state.items.map((i) => i.id), ['b', 'c']);
  assert.equal(r.state.items[0].created, '2026-12-06');
  assert.equal(L.rollover(r.state, '2026-12-08').changed, false, '같은 날 두 번 해도 그대로');
  assert.equal(L.carryLabel('2026-12-08', '2026-12-08'), null);
  assert.equal(L.carryLabel('2026-12-07', '2026-12-08'), '어제부터');
  assert.equal(L.carryLabel('2026-12-06', '2026-12-08'), '3일째');
  assert.equal(L.rolloverMessage(r), '날짜가 바뀌어 끝낸 1개는 정리했고, 못 끝낸 2개를 오늘로 옮겼어요.');
  assert.equal(L.rolloverMessage({ changed: true, cleared: 2, carried: 0 }), '날짜가 바뀌어 끝낸 2개를 정리했어요.');
  assert.equal(L.rolloverMessage({ changed: true, cleared: 0, carried: 1 }), '날짜가 바뀌어 못 끝낸 1개를 오늘로 옮겼어요.');
  assert.equal(L.rolloverMessage({ changed: true, cleared: 0, carried: 0 }), '');
});

test('할 일: 깨진 저장값도 안전하게 읽음', () => {
  assert.deepEqual(L.sanitizeTodos(null, '2026-12-08'), { version: 1, day: '2026-12-08', items: [] });
  assert.deepEqual(L.sanitizeTodos({ items: 'x' }, '2026-12-08').items, []);
  const s = L.sanitizeTodos({ day: 'bad', items: [{ text: '<img src=x onerror=alert(1)>', done: 'yes' }, { text: '' }, null] }, '2026-12-08');
  assert.equal(s.day, '2026-12-08');
  assert.equal(s.items.length, 1);
  assert.equal(s.items[0].done, false, "'yes'는 true가 아님");
  assert.equal(s.items[0].text, '<img src=x onerror=alert(1)>', '글자는 그대로 두고 화면에서 textContent로만 씀');
});

// 2026-12-08 19:15 서울에서 실제로 받은 Open-Meteo 응답을 줄인 것
const FORECAST = {
  timezone: 'Asia/Seoul',
  current: { time: '2026-12-08T19:15', temperature_2m: 6.9, apparent_temperature: 4.2, relative_humidity_2m: 75, weather_code: 2, is_day: 0, wind_speed_10m: 2.12 },
  hourly: {
    time: Array.from({ length: 24 }, (_, i) => { const h = (19 + i) % 24; const day = 19 + i >= 24 ? '09' : '08'; return '2026-12-' + day + 'T' + String(h).padStart(2, '0') + ':00'; }),
    temperature_2m: Array.from({ length: 24 }, (_, i) => 7 - i * 0.2),
    weather_code: Array.from({ length: 24 }, (_, i) => (i === 3 ? 61 : 2)),
    precipitation_probability: Array.from({ length: 24 }, (_, i) => (i === 3 ? 70 : 10)),
    is_day: Array.from({ length: 24 }, () => 0),
  },
  daily: {
    time: ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'],
    weather_code: [61, 3, 51, 0],
    temperature_2m_max: [9.1, 8, 5.5, 3],
    temperature_2m_min: [2.2, 1, -1.5, -4],
    precipitation_probability_max: [33, 84, 40, 0],
    sunrise: ['2026-12-08T07:35'], sunset: ['2026-12-08T17:13'],
  },
};

test('날씨 응답 해석: 지금·오늘·3시간 간격 6칸·다음 3일', () => {
  const w = L.parseForecast(FORECAST);
  assert.equal(w.current.temp, 6.9);
  assert.equal(w.current.isDay, false);
  assert.equal(w.today.max, 9.1);
  assert.equal(w.hourly.length, 6);
  assert.equal(w.hourly[0].time, '2026-12-08T22:00', '19:15 이후 첫 칸은 22시');
  assert.equal(w.hourly[0].pop, 70);
  assert.equal(w.hourly[1].time, '2026-12-09T01:00');
  assert.deepEqual(w.daily.map((d) => d.key), ['2026-12-09', '2026-12-10', '2026-12-11']);
  assert.equal(L.dayLabel('2026-12-09', '2026-12-08'), '내일');
  assert.equal(L.dayLabel('2026-12-10', '2026-12-08'), '목 12/10');
  assert.equal(L.hourLabel(0), '자정');
  assert.equal(L.hourLabel(13), '오후 1시');
  assert.throws(() => L.parseForecast({}), /형식/);
});

test('날씨 코드 → 한국어·아이콘 (밤에는 달)', () => {
  assert.deepEqual(L.weatherInfo(0, true), { label: '맑음', icon: 'clear-day' });
  assert.deepEqual(L.weatherInfo(0, false), { label: '맑은 밤', icon: 'clear-night' });
  assert.deepEqual(L.weatherInfo(2, 0), { label: '구름 조금', icon: 'partly-night' });
  assert.deepEqual(L.weatherInfo(63, true), { label: '비', icon: 'rain' });
  assert.deepEqual(L.weatherInfo(95, true), { label: '뇌우', icon: 'thunder' });
  assert.equal(L.weatherInfo(1234, true).label, '알 수 없음');
});

test('미세먼지 등급: 환경부 기준 경계값', () => {
  assert.equal(L.pmGrade('pm10', 30).label, '좋음');
  assert.equal(L.pmGrade('pm10', 31).label, '보통');
  assert.equal(L.pmGrade('pm10', 80.4).label, '보통');
  assert.equal(L.pmGrade('pm10', 81).label, '나쁨');
  assert.equal(L.pmGrade('pm10', 151).label, '매우 나쁨');
  assert.equal(L.pmGrade('pm25', 15).label, '좋음');
  assert.equal(L.pmGrade('pm25', 16).label, '보통');
  assert.equal(L.pmGrade('pm25', 36).label, '나쁨');
  assert.equal(L.pmGrade('pm25', 76).label, '매우 나쁨');
  assert.equal(L.pmGrade('pm25', null), null);
  assert.deepEqual(L.parseAir({ current: { pm10: 6.8, pm2_5: 40 } }), { pm10: { level: 0, label: '좋음', value: 7 }, pm25: { level: 2, label: '나쁨', value: 40 } });
  assert.equal(L.parseAir({}), null);
});

test('날씨 한 줄 조언', () => {
  const w = L.parseForecast(FORECAST);
  assert.match(L.weatherAdvice(w, null), /우산/, '앞으로 몇 시간 안에 비 70%');
  const clear = L.parseForecast({ ...FORECAST, hourly: { ...FORECAST.hourly, precipitation_probability: FORECAST.hourly.precipitation_probability.map(() => 0) }, daily: { ...FORECAST.daily, precipitation_probability_max: [0, 0, 0, 0], temperature_2m_max: [9, 8, 5, 3], temperature_2m_min: [4, 1, -1, -4] } });
  assert.equal(L.weatherAdvice(clear, null), '외출하기 무난한 날씨예요.');
  assert.match(L.weatherAdvice(clear, { pm10: { level: 2 }, pm25: { level: 1 } }), /마스크/);
});

test('도시 검색: 한국어 지명 보완과 도시 우선 정렬', () => {
  assert.deepEqual(L.geocodeQueries('부산'), ['부산', '부산시', '부산광역시', '부산특별시', '부산군']);
  assert.deepEqual(L.geocodeQueries('수원시'), ['수원시']);
  assert.deepEqual(L.geocodeQueries('Tokyo'), ['Tokyo']);
  assert.deepEqual(L.geocodeQueries('  '), []);
  // '부산'만 찾으면 산(MT)이 먼저 나오는 실제 응답을 본뜸
  const lists = [
    { results: [{ id: 1, name: '부산', feature_code: 'MT', latitude: 37.04, longitude: 128.07, admin1: '충청북도', country: '대한민국' }] },
    { results: [{ id: 2, name: '부산광역시', feature_code: 'PPLA', population: 3285147, latitude: 35.10168, longitude: 129.03004, admin1: '부산광역시', country: '대한민국' }] },
    { results: [{ id: 1, name: '부산', feature_code: 'MT', latitude: 37.04, longitude: 128.07 }] },
    {},
  ];
  const r = L.rankGeocodeResults(lists);
  assert.equal(r.length, 2, '중복 제거');
  assert.equal(r[0].name, '부산');
  assert.equal(r[0].fullName, '부산광역시');
  assert.equal(r[0].detail, '대한민국', '이름과 같은 admin1은 빼고 보여 줌');
  assert.equal(L.shortPlaceName('서울특별시'), '서울');
  assert.equal(L.shortPlaceName('제주시'), '제주시');
  assert.deepEqual(L.placeFromReverse({ city: '서울특별시', principalSubdivision: '서울특별시' }), { name: '서울', admin: '서울특별시' });
  assert.deepEqual(L.placeFromReverse({ city: '', locality: '역삼동', principalSubdivision: '서울특별시' }), { name: '역삼동', admin: '서울특별시' });
  assert.equal(L.placeFromReverse({}), null);
});

test('뉴스: 세 곳의 응답을 같은 모양으로, 위험한 주소는 버림', () => {
  const hn = L.parseNews('hn', { hits: [
    { objectID: '1', title: '낮은 점수', url: 'https://a.com/x', points: 10, num_comments: 1, created_at_i: 1796669169 },
    { objectID: '2', title: 'Ask HN: 높은 점수', url: null, points: 500, num_comments: 80, created_at_i: 1796669169 },
    { objectID: '3', title: '나쁜 링크', url: 'javascript:alert(1)', points: 5 },
    { objectID: '', title: '아이디 없음' },
  ] });
  assert.equal(hn.length, 3);
  assert.equal(hn[0].title, 'Ask HN: 높은 점수', '점수 높은 순');
  assert.equal(hn[0].url, 'https://news.ycombinator.com/item?id=2', '주소 없는 글은 HN 토론으로');
  assert.equal(hn[2].url, 'https://news.ycombinator.com/item?id=3', 'javascript: 주소는 버림');
  assert.equal(hn[1].site, 'a.com');
  const gh = L.parseNews('github', { items: [{ id: 9, full_name: 'acme/tool', html_url: 'https://github.com/acme/tool', description: '설명', stargazers_count: 1500, language: 'Rust', created_at: '2026-12-03T00:00:00Z' }] });
  assert.deepEqual([gh[0].title, gh[0].site, gh[0].score, gh[0].comments], ['acme/tool', 'Rust', 1500, null]);
  const dev = L.parseNews('dev', [{ id: 5, title: 'Post', url: 'https://dev.to/u/post', positive_reactions_count: 202, comments_count: 81, published_at: '2026-12-06T13:50:17Z', user: { name: 'Kim' } }]);
  assert.equal(dev[0].site, 'dev.to · Kim');
  assert.equal(dev[0].discussUrl, 'https://dev.to/u/post#comments');
  assert.deepEqual(L.parseNews('hn', null), []);
  assert.match(L.newsUrl('github', Date.UTC(2026, 11, 8, 3)), /created%3A%3E2026-12-01/);
  assert.equal(L.translatedUrl('https://a.com/x?y=1'), 'https://translate.google.com/translate?sl=auto&tl=ko&u=https%3A%2F%2Fa.com%2Fx%3Fy%3D1');
});

test('캐시: 신선함 판단, 깨진 값은 무시', () => {
  const st = memoryStorage();
  const now = 1_000_000;
  assert.equal(L.readCache(st, 'k', 1000, now), null);
  L.writeCache(st, 'k', { a: 1 }, now);
  assert.deepEqual(L.readCache(st, 'k', 1000, now + 500), { data: { a: 1 }, at: now, age: 500, fresh: true });
  assert.equal(L.readCache(st, 'k', 1000, now + 1500).fresh, false);
  st.setItem('bad', '{not json');
  assert.equal(L.readCache(st, 'bad', 1000, now), null);
  const full = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } };
  assert.equal(L.writeCache(full, 'k', 1, now), false);
  assert.equal(L.weatherCacheKey(37.566, 126.9784), 'web01/cache/weather/37.57,126.98');
});

test('설정: 잘못된 값은 기본값으로', () => {
  const s = L.sanitizeSettings({ name: '  상원  ', hour12: 'yes', engine: 'evil', theme: 'dark', newsSource: 'dev', location: { name: '부산', lat: 35.1, lon: 129 } });
  assert.equal(s.name, '상원');
  assert.equal(s.hour12, false);
  assert.equal(s.engine, 'google');
  assert.equal(s.theme, 'dark');
  assert.equal(s.newsSource, 'dev');
  assert.equal(s.location.name, '부산');
  assert.equal(L.sanitizeSettings({ location: { name: 'x', lat: 999, lon: 0 } }).location.name, '서울');
  assert.deepEqual(L.sanitizeSettings(null), L.DEFAULT_SETTINGS);
});
