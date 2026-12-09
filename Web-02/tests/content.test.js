// 실행: Web-02 폴더에서  node --test
// 1) content.js 형식·숫자 검사(변화율이 Before→After와 맞는지 등)  2) 계산 함수  3) index.html 머리말이 content.js와 맞는지
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../js/content.js');
const P = require('../js/portfolio.js');

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

test('content.js가 PRD 규칙을 모두 지킴 (문제 목록이 비어 있어야 함)', () => {
  const problems = P.validateContent(C);
  assert.deepEqual(problems, [], '\n - ' + problems.join('\n - '));
});

test('검사기가 실제로 잘못을 잡아냄 (일부러 틀린 내용)', () => {
  const bad = JSON.parse(JSON.stringify(C));
  bad.cases[0].metrics[0].delta = '+200%';
  bad.cases[1].metrics[0].better = undefined; // 낮을수록 좋은 CPI인데 표시를 뺌
  bad.hero.kpis.pop();
  bad.performance.years[0].projects += 1;
  bad.cases[2].slug = bad.cases[3].slug;
  bad.contact.formEndpoint = 'http://insecure.example.com';
  const problems = P.validateContent(bad).join('\n');
  assert.match(problems, /delta \+200%가 계산값 \+133%와 다름/);
  assert.match(problems, /개선되지 않은 지표/);
  assert.match(problems, /hero\.kpis는 정확히 3개/);
  assert.match(problems, /프로젝트 합\(48\)/);
  assert.match(problems, /slug가 겹침/);
  assert.match(problems, /formEndpoint/);
});

test('예시 데이터 표시: 가상 인물임을 알리는 문구와 예약 도메인 메일', (t) => {
  // 내 내용으로 바꾸고 isExample: false 로 두면 이 검사는 건너뜁니다.
  if (!C.meta.isExample) return t.skip('isExample: false — 실제 포트폴리오');
  assert.match(C.meta.exampleNotice, /가상/);
  assert.match(C.person.email, /@example\.com$/, 'example.com은 예시용으로 예약된 주소');
  assert.equal(C.contact.email, C.person.email);
  // 회사는 업종 + 알파벳(NDA 표기)만
  for (const cs of C.cases) assert.match(cs.client, /[A-Z]사$/, cs.client);
});

test('카운트업 숫자 읽기·형식', () => {
  assert.deepEqual(P.parseCountUp('2.6배'), { prefix: '', value: 2.6, decimals: 1, comma: false, suffix: '배' });
  assert.deepEqual(P.parseCountUp('−41%'), { prefix: '−', value: 41, decimals: 0, comma: false, suffix: '%' });
  assert.deepEqual(P.parseCountUp('38억 원'), { prefix: '', value: 38, decimals: 0, comma: false, suffix: '억 원' });
  assert.equal(P.parseCountUp('없음'), null);
  const spec = P.parseCountUp('12,400원');
  assert.equal(P.countUpText(spec, 1), '12,400원');
  assert.equal(P.countUpText(spec, 0), '0원');
  assert.equal(P.countUpText(P.parseCountUp('2.6배'), 1), '2.6배');
  for (const k of C.hero.kpis) assert.equal(P.countUpText(P.parseCountUp(k.value), 1), k.value, '끝나면 원래 글자와 같아야 함: ' + k.value);
});

test('지표 숫자 읽기와 변화율', () => {
  assert.equal(P.parseMetricNumber('24,000원'), 24000);
  assert.equal(P.parseMetricNumber('1.2만'), 12000);
  assert.equal(P.parseMetricNumber('18.2만 원'), 182000);
  assert.equal(P.parseMetricNumber('1,100만 원'), 11000000);
  assert.equal(P.parseMetricNumber('0.9%'), 0.9);
  assert.equal(P.parseDelta('+133%'), 133);
  assert.equal(P.parseDelta('−42%'), -42);
  assert.equal(P.parseDelta('-42%'), -42);
  assert.equal(P.formatDelta(133.33), '+133%');
  assert.equal(P.formatDelta(-42.08), '−42%');
  assert.equal(P.formatDelta(0.2), '0%');
  assert.equal(Math.round(P.computeDelta('180%', '420%')), 133);
  assert.equal(P.isImproved({ before: '3,200원', after: '1,980원', better: 'lower' }), true);
  assert.equal(P.isImproved({ before: '3,200원', after: '1,980원' }), false);
  assert.equal(Math.round(P.metricIndex({ before: '180%', after: '420%' })), 233);
  assert.deepEqual(P.indexTicks(300), { top: 400, ticks: [0, 100, 200, 300, 400] });
  assert.deepEqual(P.indexTicks(62), { top: 200, ticks: [0, 100, 200] });
});

test('포지셔닝 문장 템플릿과 을/를', () => {
  assert.equal(P.buildPositioning(C.hero.positioning), '이커머스·앱 메타·구글 퍼포먼스 마케터 — 평균 ROAS 2.6배를 만든 7년차');
  assert.equal(P.objectParticle('매출'), '을');
  assert.equal(P.objectParticle('2.6배'), '를');
  assert.equal(P.objectParticle('300%'), '를');
  assert.equal(P.objectParticle('팔로워 4.8만'), '을');
  assert.equal(P.objectParticle('41'), '을');
  assert.equal(P.objectParticle('ROAS 2'), '를');
});

test('케이스 필터·개수·해시', () => {
  const counts = P.caseCounts(C.cases, C.categories);
  assert.equal(counts.all, C.cases.length);
  assert.equal(counts.performance + counts.content + counts.branding + counts.crm, counts.all);
  assert.ok(P.filterCases(C.cases, 'crm').every((c) => c.category === 'crm'));
  assert.equal(P.filterCases(C.cases, 'all').length, C.cases.length);
  assert.deepEqual(P.parseHash('#case/fashion-roas'), { type: 'case', slug: 'fashion-roas' });
  assert.deepEqual(P.parseHash('#about'), { type: 'section', id: 'about' });
  assert.equal(P.parseHash('#case/<script>'), null);
  assert.equal(P.parseHash('#%E0%A4%A'), null, '잘못된 인코딩');
  assert.equal(P.parseHash(''), null);
});

test('문의 폼 검사: 필수·형식·길이·honeypot', () => {
  const ok = { name: '김담당', company: '예시상사', contact: 'kim@company.co.kr', type: C.contact.requestTypes[0], budget: '', message: '다음 분기 메타 광고 운영을 맡길 분을 찾고 있습니다.', website: '' };
  assert.deepEqual(P.validateContact(ok, C.contact), { ok: true, errors: {}, spam: false });
  const empty = P.validateContact({}, C.contact);
  assert.deepEqual(Object.keys(empty.errors).sort(), ['contact', 'message', 'name', 'type']);
  assert.match(P.validateContact({ ...ok, contact: 'abc' }, C.contact).errors.contact, /형식/);
  assert.equal(P.validateContact({ ...ok, contact: '010-1234-5678' }, C.contact).ok, true);
  assert.equal(P.validateContact({ ...ok, contact: '010-12' }, C.contact).ok, false);
  assert.match(P.validateContact({ ...ok, message: '짧아요' }, C.contact).errors.message, /20자 이상/);
  assert.match(P.validateContact({ ...ok, type: '해킹' }, C.contact).errors.type, /목록/);
  assert.match(P.validateContact({ ...ok, budget: '1억' }, C.contact).errors.budget, /목록/);
  assert.equal(P.validateContact({ ...ok, website: 'http://spam' }, C.contact).spam, true);
});

test('메일 만들기: 제목 자동, 줄바꿈·한글 인코딩', () => {
  const f = { name: '김담당', company: '예시상사', contact: 'kim@company.co.kr', type: 'CRM 자동화', budget: '300만–700만 원', message: '안녕하세요.\n문의드립니다.' };
  const subject = P.contactSubject('[포트폴리오 문의]', f);
  assert.equal(subject, '[포트폴리오 문의] CRM 자동화 — 예시상사');
  assert.equal(P.contactSubject('[문의]', { ...f, company: '' }), '[문의] CRM 자동화 — 김담당');
  const body = P.contactBody(f);
  assert.match(body, /^이름: 김담당\r\n회사: 예시상사/);
  const url = P.buildMailto('hello@example.com', subject, body);
  assert.ok(url.startsWith('mailto:hello@example.com?subject='));
  assert.equal(decodeURIComponent(url.split('subject=')[1].split('&')[0]), subject);
  assert.ok(!/[ \n]/.test(url), '공백·줄바꿈은 인코딩');
  assert.equal(P.buildMailto('a@b.com', '', ''), 'mailto:a@b.com');
});

test('전송 횟수 제한: 1분에 1번, 하루 5번', () => {
  const now = 10 * 86400000;
  assert.equal(P.rateLimitCheck([], now).ok, true);
  const r = P.rateLimitCheck([now - 20000], now);
  assert.deepEqual([r.ok, r.reason, r.waitSec], [false, 'gap', 40]);
  const five = [1, 2, 3, 4, 5].map((i) => now - i * 3600000);
  assert.equal(P.rateLimitCheck(five, now).reason, 'day');
  assert.equal(P.rateLimitCheck(five.map((t) => t - 86400000), now).ok, true, '하루 지난 기록은 셈하지 않음');
  assert.equal(P.rateLimitCheck('깨진 값', now).ok, true);
});

test('안전한 링크만', () => {
  assert.equal(P.isSafeHref('assets/resume-ko.pdf'), true);
  assert.equal(P.isSafeHref('https://formspree.io/f/x'), true);
  assert.equal(P.isSafeHref('mailto:a@b.com'), true);
  assert.equal(P.isSafeHref('javascript:alert(1)'), false);
  assert.equal(P.isSafeHref('data:text/html,x'), false);
  assert.equal(P.isSafeHref('//evil.example.com'), false);
  assert.equal(P.isSafeHref(''), false);
});

test('JSON-LD: Person + WebSite, 예시 인물 표시', () => {
  const [person, site] = P.jsonLd(C);
  assert.equal(person['@type'], 'Person');
  assert.equal(person.name, C.person.name);
  assert.match(person.description, /예시 인물/);
  assert.ok(person.knowsAbout.includes('GA4'));
  assert.equal(site['@type'], 'WebSite');
  assert.equal(site.url, C.meta.siteUrl);
});

test('index.html 머리말(title·og·canonical)이 content.js와 맞음', () => {
  const html = read('index.html');
  const expectedTitle = C.person.name + ' | ' + P.buildPositioning(C.hero.positioning);
  const title = /<title>([^<]+)<\/title>/.exec(html)[1];
  assert.equal(title, expectedTitle);
  const meta = (prop) => {
    const m = new RegExp('<meta (?:property|name)="' + prop.replace(/[:.]/g, '\\$&') + '" content="([^"]*)"').exec(html);
    return m ? m[1] : null;
  };
  assert.equal(meta('og:title'), expectedTitle);
  assert.equal(meta('og:url'), C.meta.siteUrl);
  assert.equal(meta('og:image'), C.meta.siteUrl + 'assets/og.png');
  assert.match(html, new RegExp('<link rel="canonical" href="' + C.meta.siteUrl.replace(/[.]/g, '\\.') + '">'));
  assert.match(meta('description'), new RegExp(C.person.name));
  assert.match(meta('description'), /예시/);
});

test('섹션 id (강의 4단계 전략) 와 내부 링크 대상이 모두 있음', () => {
  const html = read('index.html');
  for (const id of ['hero-introduction', 'proof-bar', 'performance-metrics', 'case-studies', 'skills-tools', 'about', 'contact']) {
    assert.match(html, new RegExp('<section[^>]* id="' + id + '"'), id);
  }
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const anchors = [...html.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]).filter(Boolean);
  for (const a of anchors) assert.ok(ids.has(a), '#' + a + ' 대상이 없음');
});

test('화면 코드에서 innerHTML·eval을 쓰지 않음', () => {
  for (const f of ['js/app.js', 'js/resume.js', 'js/portfolio.js', 'js/content.js']) {
    const src = read(f);
    assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=|\beval\(|new Function\(/.test(src), f);
  }
});

test('이력서 파일·페이지 경로가 실제로 있음', () => {
  for (const k of ['ko', 'en', 'page']) {
    const rel = C.resume[k];
    if (!rel) continue;
    assert.ok(fs.existsSync(path.join(ROOT, rel)), rel + ' 파일이 없음 (python tools/make_assets.py 로 만들기)');
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/og.png')), 'assets/og.png 가 없음');
});
