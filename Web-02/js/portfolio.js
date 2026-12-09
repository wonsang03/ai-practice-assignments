/**
 * 포트폴리오 계산 함수 (DOM 없음). 브라우저에서는 window.PortfolioLogic, Node에서는 require('./portfolio.js').
 * 숫자 읽기(카운트업·지표 변화율), 케이스 필터, 주소 해시, 문의 폼 검사·메일 만들기, 내용 파일 검사를 맡습니다.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PortfolioLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ───────────── 숫자 ───────────── */

  const normalizeMinus = (s) => String(s).replace(/[−–—]/g, '-');

  /** '2.6배' → {prefix:'', value:2.6, decimals:1, suffix:'배'}, '−41%' → {prefix:'−', value:41, ...} */
  function parseCountUp(str) {
    const m = /^([^\d]*?)(\d[\d,]*(?:\.\d+)?)(.*)$/.exec(String(str || '').trim());
    if (!m) return null;
    const numStr = m[2];
    return {
      prefix: m[1],
      value: parseFloat(numStr.replace(/,/g, '')),
      decimals: (numStr.split('.')[1] || '').length,
      comma: numStr.includes(','),
      suffix: m[3],
    };
  }

  function formatCount(value, decimals, comma) {
    const fixed = Number(value).toFixed(decimals);
    if (!comma) return fixed;
    const [i, d] = fixed.split('.');
    return i.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (d ? '.' + d : '');
  }

  /** 카운트업 중간 글자 (t: 0~1, 끝으로 갈수록 느려짐) */
  function countUpText(spec, t) {
    const p = Math.min(1, Math.max(0, t));
    const eased = 1 - Math.pow(1 - p, 3);
    return spec.prefix + formatCount(spec.value * eased, spec.decimals, spec.comma) + spec.suffix;
  }

  const UNIT = { 천: 1e3, 만: 1e4, 억: 1e8 };

  /** '24,000원' → 24000, '1.2만' → 12000, '18.2만 원' → 182000, '180%' → 180 */
  function parseMetricNumber(s) {
    const str = String(s || '').replace(/[,\s]/g, '');
    const m = /(\d+(?:\.\d+)?)(천|만|억)?/.exec(str);
    if (!m) return NaN;
    return parseFloat(m[1]) * (m[2] ? UNIT[m[2]] : 1);
  }

  /** '+133%' → 133, '−42%' → -42 */
  function parseDelta(s) {
    const m = /^([+-]?)(\d+(?:\.\d+)?)%$/.exec(normalizeMinus(String(s || '').trim()));
    if (!m) return NaN;
    return (m[1] === '-' ? -1 : 1) * parseFloat(m[2]);
  }

  function computeDelta(before, after) {
    const b = parseMetricNumber(before);
    const a = parseMetricNumber(after);
    if (!isFinite(a) || !isFinite(b) || b === 0) return NaN;
    return ((a - b) / b) * 100;
  }

  /** 133.3 → '+133%', -42.1 → '−42%' (빼기는 읽기 좋은 U+2212) */
  function formatDelta(pct) {
    const r = Math.round(pct);
    if (r === 0) return '0%';
    return (r > 0 ? '+' : '−') + Math.abs(r) + '%';
  }

  function isImproved(metric) {
    const b = parseMetricNumber(metric.before);
    const a = parseMetricNumber(metric.after);
    return metric.better === 'lower' ? a < b : a > b;
  }

  /** Before = 100 기준 지수 */
  function metricIndex(metric) {
    const b = parseMetricNumber(metric.before);
    const a = parseMetricNumber(metric.after);
    return b ? (a / b) * 100 : NaN;
  }

  /** 지수 차트 눈금: 0부터 100 간격, 최댓값보다 조금 넉넉하게 */
  function indexTicks(maxIndex) {
    const top = Math.max(200, Math.ceil((maxIndex * 1.06) / 100) * 100);
    const ticks = [];
    for (let v = 0; v <= top; v += 100) ticks.push(v);
    return { top, ticks };
  }

  /* ───────────── 글 ───────────── */

  // 한글 마지막 글자 받침 → 을/를. 숫자는 읽는 소리로(1=일 받침 있음, 2=이 없음 …).
  const DIGIT_BATCHIM = { 0: true, 1: true, 2: false, 3: true, 4: false, 5: false, 6: true, 7: true, 8: true, 9: false };
  function objectParticle(word) {
    const s = String(word || '').trim();
    const ch = s[s.length - 1];
    if (!ch) return '를';
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? '을' : '를';
    if (/\d/.test(ch)) return DIGIT_BATCHIM[ch] ? '을' : '를';
    return '를';
  }

  /** PRD 템플릿: {업종} {채널} 퍼포먼스 마케터 — {대표성과}를 만든 {경력}년차 */
  function buildPositioning(p) {
    return p.industry + ' ' + p.channel + ' 퍼포먼스 마케터 — ' + p.achievement + objectParticle(p.achievement) + ' 만든 ' + p.years + '년차';
  }

  /* ───────────── 케이스 ───────────── */

  function filterCases(cases, category) {
    if (!category || category === 'all') return cases.slice();
    return cases.filter((c) => c.category === category);
  }

  function caseCounts(cases, categories) {
    const out = { all: cases.length };
    for (const id of Object.keys(categories)) out[id] = cases.filter((c) => c.category === id).length;
    return out;
  }

  function findCase(cases, slug) {
    return cases.find((c) => c.slug === slug) || null;
  }

  /** '#case/fashion-roas' → {type:'case', slug}, '#about' → {type:'section', id} */
  function parseHash(hash) {
    let h = String(hash || '');
    try { h = decodeURIComponent(h); } catch (e) { return null; }
    let m = /^#case\/([a-z0-9-]{1,60})$/.exec(h);
    if (m) return { type: 'case', slug: m[1] };
    m = /^#([A-Za-z][\w-]{0,60})$/.exec(h);
    if (m) return { type: 'section', id: m[1] };
    return null;
  }

  /* ───────────── 문의 폼 ───────────── */

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  const MESSAGE_MIN = 20;
  const MESSAGE_MAX = 1500;

  function isPhone(s) {
    return /^[0-9+\-\s().]{9,20}$/.test(s) && (s.match(/\d/g) || []).length >= 9;
  }

  /**
   * 폼 값 검사. website는 사람 눈에 안 보이는 칸(honeypot) — 채워져 있으면 스팸으로 봅니다.
   * 반환: { ok, errors: {칸: 메시지}, spam }
   */
  function validateContact(f, lists) {
    const v = (k) => String((f && f[k]) || '').trim();
    const errors = {};
    if (!v('name')) errors.name = '이름을 적어 주세요.';
    else if (v('name').length > 40) errors.name = '이름은 40자까지 적을 수 있어요.';
    if (v('company').length > 60) errors.company = '회사 이름은 60자까지 적을 수 있어요.';
    const contact = v('contact');
    if (!contact) errors.contact = '답장받을 이메일이나 전화번호를 적어 주세요.';
    else if (!EMAIL_RE.test(contact) && !isPhone(contact)) errors.contact = '이메일(예: name@company.com)이나 전화번호(예: 010-1234-5678) 형식으로 적어 주세요.';
    const types = (lists && lists.requestTypes) || [];
    if (!v('type')) errors.type = '의뢰 유형을 골라 주세요.';
    else if (types.length && !types.includes(v('type'))) errors.type = '목록에서 골라 주세요.';
    const budgets = (lists && lists.budgets) || [];
    if (v('budget') && budgets.length && !budgets.includes(v('budget'))) errors.budget = '목록에서 골라 주세요.';
    const msg = v('message');
    if (!msg) errors.message = '어떤 도움이 필요한지 적어 주세요.';
    else if (msg.length < MESSAGE_MIN) errors.message = '조금 더 자세히 적어 주세요 (' + MESSAGE_MIN + '자 이상, 지금 ' + msg.length + '자).';
    else if (msg.length > MESSAGE_MAX) errors.message = MESSAGE_MAX + '자까지 적을 수 있어요 (지금 ' + msg.length + '자).';
    return { ok: Object.keys(errors).length === 0, errors, spam: v('website').length > 0 };
  }

  function contactSubject(prefix, f) {
    const who = String(f.company || '').trim() || String(f.name || '').trim();
    return (prefix ? prefix + ' ' : '') + String(f.type || '문의').trim() + (who ? ' — ' + who : '');
  }

  function contactBody(f) {
    const line = (label, value) => label + ': ' + (String(value || '').trim() || '-');
    return [
      line('이름', f.name),
      line('회사', f.company),
      line('연락처', f.contact),
      line('의뢰 유형', f.type),
      line('예산 범위', f.budget),
      '',
      String(f.message || '').trim(),
    ].join('\r\n');
  }

  function buildMailto(email, subject, body) {
    let url = 'mailto:' + encodeURIComponent(email).replace(/%40/g, '@');
    const q = [];
    if (subject) q.push('subject=' + encodeURIComponent(subject));
    if (body) q.push('body=' + encodeURIComponent(body));
    return q.length ? url + '?' + q.join('&') : url;
  }

  /**
   * 브라우저 쪽 전송 횟수 제한(서버가 없으므로 보조 수단): 1분에 1번, 하루 5번.
   * history: 지난 전송 시각(ms) 배열
   */
  function rateLimitCheck(history, now, opts) {
    const o = Object.assign({ minGapMs: 60 * 1000, maxPerDay: 5 }, opts || {});
    const recent = (Array.isArray(history) ? history : []).filter((t) => typeof t === 'number' && now - t < 86400000 && t <= now);
    const last = recent.length ? Math.max(...recent) : 0;
    if (last && now - last < o.minGapMs) return { ok: false, reason: 'gap', waitSec: Math.ceil((o.minGapMs - (now - last)) / 1000), recent };
    if (recent.length >= o.maxPerDay) return { ok: false, reason: 'day', waitSec: 0, recent };
    return { ok: true, reason: '', waitSec: 0, recent };
  }

  /** 링크로 써도 되는 주소인가: 상대 경로, http(s), mailto 만 */
  function isSafeHref(url) {
    const s = String(url || '').trim();
    if (!s) return false;
    if (/^(https?:|mailto:)/i.test(s)) return true;
    return !/^[a-z][a-z0-9+.-]*:/i.test(s) && !s.startsWith('//');
  }

  /* ───────────── 구조화 데이터(JSON-LD) ───────────── */

  function jsonLd(c) {
    const skills = [];
    for (const g of c.skills.groups) for (const it of g.items) skills.push(it.name);
    const person = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: c.person.name,
      alternateName: c.person.nameEn,
      jobTitle: c.person.jobTitle,
      description: buildPositioning(c.hero.positioning) + (c.meta.isExample ? ' (가상의 예시 인물)' : ''),
      email: 'mailto:' + c.person.email,
      url: c.meta.siteUrl,
      address: { '@type': 'PostalAddress', addressLocality: c.person.location, addressCountry: 'KR' },
      knowsAbout: skills,
    };
    const site = {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: c.person.name + ' 포트폴리오',
      url: c.meta.siteUrl,
      inLanguage: 'ko',
    };
    return [person, site];
  }

  /* ───────────── 내용 파일 검사 ───────────── */

  const CATEGORY_IDS = ['performance', 'content', 'branding', 'crm'];

  /** content.js 를 검사해 문제 목록(문자열 배열)을 돌려줍니다. 비어 있으면 통과. */
  function validateContent(c) {
    const p = [];
    const need = (cond, msg) => { if (!cond) p.push(msg); };
    const str = (v) => typeof v === 'string' && v.trim().length > 0;

    need(c && c.person && str(c.person.name), 'person.name이 비어 있음');
    if (!c || !c.person) return p;
    need(EMAIL_RE.test(c.person.email || ''), 'person.email 형식이 이상함');
    need(Number.isInteger(c.person.years) && c.person.years > 0, 'person.years는 양의 정수');
    need(c.meta && str(c.meta.siteUrl) && /^https:\/\//.test(c.meta.siteUrl), 'meta.siteUrl은 https:// 주소');
    need(c.meta && /^\d{4}-\d{2}-\d{2}$/.test(c.meta.lastUpdated || ''), 'meta.lastUpdated는 YYYY-MM-DD');
    if (c.meta && c.meta.isExample) need(str(c.meta.exampleNotice), '예시 데이터면 meta.exampleNotice가 필요');

    const pos = c.hero && c.hero.positioning;
    need(pos && str(pos.industry) && str(pos.channel) && str(pos.achievement) && Number.isInteger(pos.years), 'hero.positioning 네 칸(industry·channel·achievement·years)이 필요');
    if (pos) need(pos.years === c.person.years, 'hero.positioning.years와 person.years가 다름');
    need(c.hero && Array.isArray(c.hero.kpis) && c.hero.kpis.length === 3, 'hero.kpis는 정확히 3개 (PRD: 대표 지표 3개)');
    for (const k of (c.hero && c.hero.kpis) || []) {
      need(parseCountUp(k.value) !== null, 'KPI 값에 숫자가 없음: ' + k.value);
      need(str(k.label) && str(k.note), 'KPI에 label·note(기간·기준)가 필요: ' + k.value);
    }

    const cats = c.categories || {};
    need(CATEGORY_IDS.every((id) => str(cats[id])), 'categories에 performance·content·branding·crm 이름이 필요');
    const cases = Array.isArray(c.cases) ? c.cases : [];
    need(cases.length >= 3 && cases.length <= 6, '케이스는 3~6개 (지금 ' + cases.length + '개)');
    const slugs = new Set();
    for (const cs of cases) {
      const id = cs.slug || '(slug 없음)';
      need(/^[a-z0-9-]{1,60}$/.test(cs.slug || ''), id + ': slug는 영어 소문자·숫자·하이픈');
      need(!slugs.has(cs.slug), id + ': slug가 겹침');
      slugs.add(cs.slug);
      need(CATEGORY_IDS.includes(cs.category), id + ': category는 ' + CATEGORY_IDS.join('/') + ' 중 하나');
      for (const f of ['title', 'client', 'industry', 'role', 'period', 'headline']) need(str(cs[f]), id + ': ' + f + '가 비어 있음');
      need(/^\d{4}\.\d{2}\s[–-]\s(\d{4}\.\d{2}|현재)$/.test(cs.period || ''), id + ': period 형식은 "2025.03 – 2025.08"');
      need(Array.isArray(cs.channels) && cs.channels.length > 0, id + ': channels가 비어 있음');
      need(Array.isArray(cs.metrics) && cs.metrics.length >= 1 && cs.metrics.length <= 3, id + ': metrics는 1~3개');
      for (const m of cs.metrics || []) {
        const label = id + ' / ' + m.label;
        const b = parseMetricNumber(m.before);
        const a = parseMetricNumber(m.after);
        need(isFinite(b) && isFinite(a) && b > 0, label + ': before·after에서 숫자를 못 읽음');
        const stated = parseDelta(m.delta);
        need(isFinite(stated), label + ': delta 형식은 "+133%" 또는 "−42%"');
        const computed = computeDelta(m.before, m.after);
        if (isFinite(stated) && isFinite(computed)) need(Math.abs(stated - computed) <= 1, label + ': delta ' + m.delta + '가 계산값 ' + formatDelta(computed) + '와 다름');
        need(m.better === undefined || m.better === 'lower', label + ": better는 비우거나 'lower'");
        if (isFinite(a) && isFinite(b)) need(isImproved(m), label + ': 개선되지 않은 지표 (낮을수록 좋은 지표면 better: \'lower\')');
      }
      const s = cs.starl || {};
      for (const f of ['situation', 'task', 'result', 'learning']) need(str(s[f]), id + ': starl.' + f + '가 비어 있음');
      need(Array.isArray(s.action) && s.action.length >= 1 && s.action.every(str), id + ': starl.action은 한 줄 이상');
      need(typeof cs.confidential === 'boolean', id + ': confidential은 true/false');
      need(!cs.thumbnail || isSafeHref(cs.thumbnail), id + ': thumbnail 주소가 안전하지 않음');
      need(Array.isArray(cs.images || []) && (cs.images || []).every((im) => isSafeHref(typeof im === 'string' ? im : im && im.src)), id + ': images 주소가 안전하지 않음');
    }
    for (const id of CATEGORY_IDS) need(cases.some((cs) => cs.category === id), '필터 "' + (cats[id] || id) + '"에 해당하는 케이스가 없음');
    const chartCases = (c.hero && c.hero.chart && c.hero.chart.cases) || [];
    need(chartCases.length >= 2 && chartCases.length <= 6, 'hero.chart.cases는 2~6개');
    for (const slug of chartCases) need(slugs.has(slug), 'hero.chart.cases에 없는 케이스: ' + slug);

    const years = (c.performance && c.performance.years) || [];
    need(years.length === 3, 'performance.years는 지난 3년 (3개)');
    const sum = years.reduce((acc, y) => acc + (Number.isInteger(y.projects) ? y.projects : NaN), 0);
    need(years.every((y) => /^\d{4}$/.test(y.year) && Array.isArray(y.items) && y.items.length > 0 && y.items.every(str)), 'performance.years 각 해에 year·items가 필요');
    const projStat = ((c.proof && c.proof.stats) || []).find((s) => /프로젝트/.test(s.label));
    need(!!projStat, 'proof.stats에 담당 프로젝트 수가 필요 (PRD Proof Bar)');
    if (projStat) need(parseMetricNumber(projStat.value) === sum, '지난 3년 프로젝트 합(' + sum + ')과 proof의 담당 프로젝트 수(' + projStat.value + ')가 다름');
    need(c.proof && Array.isArray(c.proof.industries) && c.proof.industries.length >= 3, 'proof.industries는 3개 이상');

    const groups = (c.skills && c.skills.groups) || [];
    need(groups.length >= 3, 'skills.groups는 3개 이상');
    for (const g of groups) for (const it of g.items || []) need(str(it.name) && Number.isInteger(it.cases) && it.cases >= 0, '스킬 "' + it.name + '"의 cases는 0 이상 정수');

    need(c.about && Array.isArray(c.about.process) && c.about.process.length === 4, 'about.process는 4단계 (PRD: 협업 프로세스 4단계)');
    need(c.about && Array.isArray(c.about.services) && c.about.services.every((s) => str(s.name) && str(s.leadTime)), 'about.services에 name·leadTime이 필요');

    const ct = c.contact || {};
    need(EMAIL_RE.test(ct.email || ''), 'contact.email 형식이 이상함');
    need(!ct.formEndpoint || /^https:\/\//.test(ct.formEndpoint), 'contact.formEndpoint는 비우거나 https:// 주소');
    need(!ct.meetingUrl || /^https:\/\//.test(ct.meetingUrl), 'contact.meetingUrl은 비우거나 https:// 주소');
    need(Array.isArray(ct.requestTypes) && ct.requestTypes.length >= 2, 'contact.requestTypes가 필요');
    need(Array.isArray(ct.budgets) && ct.budgets.length >= 2, 'contact.budgets가 필요');

    const r = c.resume || {};
    for (const k of ['ko', 'en', 'page']) need(!r[k] || isSafeHref(r[k]), 'resume.' + k + ' 주소가 안전하지 않음');
    const an = c.analytics || {};
    need(!an.ga4Id || /^G-[A-Z0-9]{4,}$/.test(an.ga4Id), 'analytics.ga4Id 형식은 G-XXXXXXX');
    need(!an.gtmId || /^GTM-[A-Z0-9]{4,}$/.test(an.gtmId), 'analytics.gtmId 형식은 GTM-XXXXXX');
    return p;
  }

  return {
    normalizeMinus, parseCountUp, formatCount, countUpText, parseMetricNumber, parseDelta, computeDelta, formatDelta,
    isImproved, metricIndex, indexTicks, objectParticle, buildPositioning,
    filterCases, caseCounts, findCase, parseHash,
    MESSAGE_MIN, MESSAGE_MAX, validateContact, contactSubject, contactBody, buildMailto, rateLimitCheck, isSafeHref,
    jsonLd, validateContent, CATEGORY_IDS,
  };
});
