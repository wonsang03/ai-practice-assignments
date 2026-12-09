/**
 * 포트폴리오 화면 코드. 내용은 전부 content.js(window.PORTFOLIO)에서 가져와 그립니다.
 * 글자는 모두 textContent로만 넣습니다(innerHTML 사용 안 함).
 */
(function () {
  'use strict';

  const C = window.PORTFOLIO;
  const P = window.PortfolioLogic;
  const $ = (id) => document.getElementById(id);
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COUNT_MS = 300; // PRD 9. 리스크: 모션은 300ms 이내
  const SVG_NS = 'http://www.w3.org/2000/svg';

  /* ───────────── DOM 도우미 ───────────── */

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    setProps(n, props);
    append(n, kids);
    return n;
  }
  function svgEl(tag, props, ...kids) {
    const n = document.createElementNS(SVG_NS, tag);
    setProps(n, props, true);
    append(n, kids);
    return n;
  }
  function setProps(n, props, isSvg) {
    if (!props) return;
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') isSvg ? n.setAttribute('class', v) : (n.className = v);
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : String(v));
    }
  }
  function append(n, kids) {
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
  }
  function icon(paths) {
    const svg = svgEl('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.9', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    for (const d of paths) svg.append(svgEl('path', { d }));
    return svg;
  }
  const ICONS = {
    mail: ['M4 6h16v12H4z', 'M4 7l8 6 8-6'],
    form: ['M6 3h9l3 3v15H6z', 'M9 10h6M9 14h6M9 18h4'],
    calendar: ['M4 6h16v14H4z', 'M4 10h16M9 3v5M15 3v5'],
  };

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o && k in o ? o[k] : ''), obj);
  }

  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }

  function storageGet(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }
  function storageSet(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* 저장 못 해도 동작은 계속 */ }
  }

  /* ───────────── 이벤트 트래킹 (GA4/GTM ID를 넣었을 때만 전송) ───────────── */

  const events = [];
  window.portfolioEvents = events; // 개발·테스트용 기록 (어디로도 보내지 않음)
  let analytics = '';

  function loadScript(src) {
    const s = document.createElement('script');
    s.async = true;
    s.src = src;
    document.head.append(s);
  }

  function initAnalytics() {
    const a = C.analytics || {};
    if (a.ga4Id && /^G-[A-Z0-9]{4,}$/.test(a.ga4Id)) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag('js', new Date());
      window.gtag('config', a.ga4Id);
      loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(a.ga4Id));
      analytics = 'ga4';
    } else if (a.gtmId && /^GTM-[A-Z0-9]{4,}$/.test(a.gtmId)) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' });
      loadScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(a.gtmId));
      analytics = 'gtm';
    }
  }

  /** PRD 5.8 이벤트: hero_cta_click, case_card_open, resume_download, contact_submit, scroll_75 */
  function track(name, params) {
    const p = params || {};
    events.push({ name, params: p, at: Date.now() });
    if (analytics === 'ga4') window.gtag('event', name, p);
    else if (analytics === 'gtm') window.dataLayer.push(Object.assign({ event: name }, p));
  }

  /* ───────────── 공통 채우기 ───────────── */

  function bindTexts() {
    for (const n of document.querySelectorAll('[data-bind]')) n.textContent = getPath(C, n.dataset.bind);
  }

  function resumeHref(lang) {
    const r = C.resume || {};
    const pdf = r[lang];
    if (pdf && P.isSafeHref(pdf)) return { href: pdf, download: true };
    const page = r.page && P.isSafeHref(r.page) ? r.page : 'resume.html';
    return { href: lang === 'en' ? page + '?lang=en' : page, download: false };
  }

  function setupResumeLinks() {
    for (const a of document.querySelectorAll('[data-resume]')) {
      const r = resumeHref(a.dataset.resume);
      a.href = r.href;
      if (r.download) a.setAttribute('download', '');
      else a.removeAttribute('download');
    }
  }

  const contactMailto = (subject) => P.buildMailto(C.contact.email, subject, '');

  /* ───────────── 1. Hero ───────────── */

  function renderHero() {
    const positioning = P.buildPositioning(C.hero.positioning);
    $('hero-title').textContent = positioning;
    document.title = C.person.name + ' | ' + positioning;
    $('hero-summary').textContent = C.hero.summary;
    $('hero-kpis').replaceChildren(...C.hero.kpis.map((k) => {
      const spec = P.parseCountUp(k.value);
      const shown = el('span', { class: 'kpi-value', 'aria-hidden': 'true', text: k.value });
      if (spec) shown.dataset.count = JSON.stringify(spec);
      return el('li', { class: 'kpi' },
        shown,
        el('span', { class: 'visually-hidden', text: k.value + ' ' }),
        el('span', { class: 'kpi-label', text: k.label }),
        el('span', { class: 'kpi-note', text: k.note }));
    }));
    $('hero-chart-title').textContent = C.hero.chart.title;
    $('hero-chart-note').textContent = C.hero.chart.note;
  }

  function runCountUp() {
    const nodes = Array.from(document.querySelectorAll('.kpi-value[data-count]'));
    if (reduceMotion || !nodes.length || !('IntersectionObserver' in window)) return;
    const specs = nodes.map((n) => JSON.parse(n.dataset.count));
    nodes.forEach((n, i) => { n.textContent = P.countUpText(specs[i], 0); });
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / COUNT_MS);
        nodes.forEach((n, i) => { n.textContent = P.countUpText(specs[i], t); });
        if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    io.observe($('hero-kpis'));
  }

  /* ───────────── Before → After 지수 차트 (SVG 직접 그리기) ───────────── */

  function metricRow(cs, m, withClient) {
    const delta = P.formatDelta(P.computeDelta(m.before, m.after));
    const lower = m.better === 'lower';
    const label = m.label;
    const sub = withClient ? cs.client : '';
    const index = P.metricIndex(m);
    const aria = (withClient ? cs.client + ', ' : '') + label + ': ' + m.before + '에서 ' + m.after + '로 ' + delta + (lower ? ' (낮을수록 좋은 지표)' : '') + ', ' + cs.period;
    return { label, sub, before: m.before, after: m.after, delta, lower, index, period: cs.period, client: cs.client, aria };
  }

  const charts = new Map(); // 컨테이너 → { rows, label }

  function drawIndexChart(container, rows, label) {
    charts.set(container, { rows, label });
    const W = Math.max(260, Math.round(container.clientWidth || 320));
    const rowH = 76;
    const top = 2;
    const axisH = 24;
    const H = top + rows.length * rowH + axisH;
    const maxIdx = Math.max(100, ...rows.map((r) => r.index));
    const { top: tmax, ticks } = P.indexTicks(maxIdx);
    const pad = 9;
    const x = (v) => pad + (W - pad * 2) * (v / tmax);
    const svg = svgEl('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'list', 'aria-label': label });
    const grid = svgEl('g', { class: 'grid', 'aria-hidden': 'true' });
    ticks.forEach((t, i) => {
      grid.append(svgEl('line', { x1: x(t), x2: x(t), y1: top, y2: H - axisH + 2, 'stroke-opacity': t === 100 ? 1 : 0.6 }));
      grid.append(svgEl('text', {
        class: 'tick', x: x(t), y: H - 6,
        'text-anchor': i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle',
        text: t === 100 ? '100 = Before' : String(t),
      }));
    });
    svg.append(grid);
    const tip = el('div', { class: 'chart-tip', role: 'tooltip', hidden: true });
    rows.forEach((r, i) => {
      const y0 = top + i * rowH;
      const cy = 56;
      const g = svgEl('g', { class: 'row', tabindex: '0', role: 'listitem', 'aria-label': r.aria, transform: 'translate(0 ' + y0 + ')' });
      g.append(svgEl('rect', { class: 'row-hit', x: 0, y: 0, width: W, height: rowH - 4, rx: 10 }));
      g.append(svgEl('text', { class: 'row-label', x: pad, y: 18, text: r.label }));
      g.append(svgEl('text', { class: 'row-value', x: W - pad, y: 18, 'text-anchor': 'end', text: r.delta + (r.lower ? ' · 낮을수록 좋음' : '') }));
      if (r.sub) g.append(svgEl('text', { class: 'row-sub', x: pad, y: 37, text: r.sub }));
      g.append(svgEl('text', { class: 'row-sub', x: W - pad, y: 37, 'text-anchor': 'end', text: r.before + ' → ' + r.after }));
      g.append(svgEl('line', { class: 'connector', x1: x(100), x2: x(r.index), y1: cy, y2: cy }));
      g.append(svgEl('circle', { class: 'dot-before', cx: x(100), cy, r: 6 }));
      g.append(svgEl('circle', { class: 'dot-after', cx: x(r.index), cy, r: 7 }));
      const show = () => {
        tip.replaceChildren(
          el('strong', { text: (r.client ? r.client + ' · ' : '') + r.label }), el('br'),
          'Before ' + r.before + ' → After ' + r.after + ' (' + r.delta + ')', el('br'),
          r.period + (r.lower ? ' · 낮을수록 좋은 지표' : ''));
        tip.hidden = false;
        const left = Math.min(Math.max(0, x(r.index) - 120), Math.max(0, W - 250));
        tip.style.left = left + 'px';
        tip.style.top = (y0 + cy + 14) + 'px';
      };
      const hide = () => { tip.hidden = true; };
      g.addEventListener('mouseenter', show);
      g.addEventListener('mouseleave', hide);
      g.addEventListener('focus', show);
      g.addEventListener('blur', hide);
      svg.append(g);
    });
    container.replaceChildren(svg, tip);
  }

  function chartTable(rows, caption, withClient) {
    return el('table', null,
      el('caption', { class: 'visually-hidden', text: caption }),
      el('thead', null, el('tr', null,
        withClient ? el('th', { scope: 'col', text: '케이스' }) : null,
        el('th', { scope: 'col', text: '지표' }),
        el('th', { scope: 'col', text: 'Before' }),
        el('th', { scope: 'col', text: 'After' }),
        el('th', { scope: 'col', text: '변화' }))),
      el('tbody', null, ...rows.map((r) => el('tr', null,
        withClient ? el('td', { text: r.client }) : null,
        el('td', { text: r.label + (r.lower ? ' (낮을수록 좋음)' : '') }),
        el('td', { class: 'num', text: r.before }),
        el('td', { class: 'num', text: r.after }),
        el('td', { class: 'num', text: r.delta })))));
  }

  function renderHeroChart() {
    const rows = C.hero.chart.cases
      .map((slug) => P.findCase(C.cases, slug))
      .filter(Boolean)
      .map((cs) => metricRow(cs, cs.metrics[0], true));
    drawIndexChart($('hero-chart'), rows, C.hero.chart.title + ' (Before를 100으로 둔 지수)');
    $('hero-chart-table').replaceChildren(chartTable(rows, C.hero.chart.title, true));
    const btn = document.querySelector('.chart-table-toggle');
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', String(open));
      btn.textContent = open ? '표 닫기' : '표로 보기';
      $('hero-chart-table').hidden = !open;
    });
  }

  if ('ResizeObserver' in window) {
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        for (const [box, c] of charts) if (box.isConnected && box.clientWidth && Math.abs(box.clientWidth - (box.firstChild ? box.firstChild.getAttribute('width') : 0)) > 4) drawIndexChart(box, c.rows, c.label);
      });
    });
    ro.observe(document.body);
  }

  /* ───────────── 2. Proof Bar ───────────── */

  function renderProof() {
    $('proof-title').textContent = C.proof.title;
    $('proof-industries').replaceChildren(...C.proof.industries.map((n) => el('li', { text: n })));
    $('proof-stats').replaceChildren(...C.proof.stats.map((s) => el('div', null, el('dt', { text: s.label }), el('dd', { text: s.value }))));
  }

  /* ───────────── 3. 성과 지표 ───────────── */

  function renderMetrics() {
    const m = C.performance;
    $('metrics-title').textContent = m.title;
    $('metrics-intro').textContent = m.intro;
    $('metrics-tiles').replaceChildren(...m.tiles.map((t) => el('li', { class: 'tile' },
      el('span', { class: 'tile-value', text: t.value }),
      el('span', { class: 'tile-label', text: t.label }),
      el('span', { class: 'tile-note', text: t.note }))));
    $('metrics-years').replaceChildren(...m.years.map((y) => el('li', { class: 'year' },
      el('div', { class: 'year-head' },
        el('span', null, el('span', { class: 'year-num', text: y.year }), ' ', el('span', { class: 'year-label', text: y.label })),
        el('span', { class: 'year-projects', text: '프로젝트 ' + y.projects + '건' })),
      el('ul', null, ...y.items.map((t) => el('li', { text: t }))))));
  }

  /* ───────────── 4. 케이스 스터디 ───────────── */

  let filter = 'all';

  function renderFilters() {
    const counts = P.caseCounts(C.cases, C.categories);
    const ids = ['all', ...Object.keys(C.categories)];
    $('case-filters').replaceChildren(...ids.map((id) => el('button', {
      type: 'button', class: 'filter', 'data-filter': id, 'aria-pressed': String(filter === id),
    }, id === 'all' ? '전체' : C.categories[id], el('span', { class: 'count', text: String(counts[id]) }))));
  }

  function thumbArt(m) {
    // 카드 장식용 작은 막대 두 개 (Before 연하게, After 진하게). 정보는 글자로 따로 있음.
    const b = P.parseMetricNumber(m.before);
    const a = P.parseMetricNumber(m.after);
    const max = Math.max(a, b);
    const h = (v) => Math.max(6, (v / max) * 52);
    return svgEl('svg', { class: 'thumb-art', viewBox: '0 0 96 56', 'aria-hidden': 'true' },
      svgEl('rect', { x: 18, y: 56 - h(b), width: 26, height: h(b), rx: 4, fill: 'currentColor', 'fill-opacity': '0.35' }),
      svgEl('rect', { x: 52, y: 56 - h(a), width: 26, height: h(a), rx: 4, fill: 'currentColor' }));
  }

  function caseCard(cs) {
    const m0 = cs.metrics[0];
    const thumb = el('div', { class: 'case-thumb', 'data-category': cs.category });
    if (cs.thumbnail && P.isSafeHref(cs.thumbnail)) {
      thumb.append(el('img', { src: cs.thumbnail, alt: cs.client + ' — ' + cs.headline, loading: 'lazy', decoding: 'async' }));
    } else {
      thumb.append(thumbArt(m0),
        el('span', { class: 'thumb-delta', text: P.formatDelta(P.computeDelta(m0.before, m0.after)) }),
        el('span', { class: 'thumb-label', text: m0.label + (m0.better === 'lower' ? ' (낮을수록 좋음)' : '') }));
    }
    return el('li', null, el('article', { class: 'case-card', 'data-category': cs.category },
      thumb,
      el('div', { class: 'case-body' },
        el('p', { class: 'case-meta' },
          el('span', { class: 'chip', 'data-category': cs.category, text: C.categories[cs.category] }),
          el('span', { text: cs.client }),
          el('span', { text: cs.period })),
        el('h3', { class: 'case-title' }, el('a', { class: 'case-link', href: '#case/' + cs.slug, text: cs.title })),
        el('p', { class: 'case-headline', text: cs.headline }),
        el('ul', { class: 'case-metrics' }, ...cs.metrics.slice(0, 2).map((m) => el('li', null,
          el('span', { text: m.label }),
          el('span', { class: 'm-val' }, m.before + ' → ' + m.after + ' ', el('span', { class: 'm-delta', text: P.formatDelta(P.computeDelta(m.before, m.after)) }))))),
        el('p', { class: 'fine', text: '역할 · ' + cs.role }),
        el('ul', { class: 'tags', 'aria-label': '사용 채널' }, ...cs.channels.map((ch) => el('li', { text: ch }))),
        el('span', { class: 'case-more', 'aria-hidden': 'true', text: '상세 보기 (STARL) →' }))));
  }

  function renderCaseGrid() {
    const list = P.filterCases(C.cases, filter);
    $('case-grid').replaceChildren(...list.map(caseCard));
    $('case-count').textContent = (filter === 'all' ? '전체 ' : C.categories[filter] + ' ') + list.length + '개 케이스';
  }

  $('case-filters').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    filter = b.dataset.filter;
    for (const x of $('case-filters').children) x.setAttribute('aria-pressed', String(x === b));
    renderCaseGrid();
  });

  /* 케이스 상세 대화상자 — 주소 해시(#case/slug)로 열고 닫아서 링크로 공유할 수 있음 */
  const dialog = $('case-dialog');
  let currentSlug = null;
  let openedByNav = false; // 카드 클릭으로 기록(history)이 하나 생겼는지
  let closingByRoute = false;
  let lastFocus = null;

  function navList() {
    const filtered = P.filterCases(C.cases, filter);
    return filtered.some((c) => c.slug === currentSlug) ? filtered : C.cases;
  }

  function fillCase(cs) {
    const chip = $('cd-category');
    chip.textContent = C.categories[cs.category];
    chip.dataset.category = cs.category;
    $('cd-client').textContent = cs.client + ' · ' + cs.industry;
    $('cd-title').textContent = cs.title;
    $('cd-sub').textContent = cs.role + ' · ' + cs.period + (cs.confidential ? ' · NDA로 회사명은 업종으로 표기' : '');
    $('cd-metrics').replaceChildren(...cs.metrics.map((m) => el('li', null,
      el('span', { class: 'ml', text: m.label + (m.better === 'lower' ? ' (낮을수록 좋음)' : '') }),
      el('span', { class: 'mv', text: m.before + ' → ' + m.after }),
      el('span', { class: 'md', text: P.formatDelta(P.computeDelta(m.before, m.after)) }))));
    $('cd-situation').textContent = cs.starl.situation;
    $('cd-task').textContent = cs.starl.task;
    $('cd-action').replaceChildren(...cs.starl.action.map((a) => el('li', { text: a })));
    $('cd-result').textContent = cs.starl.result;
    $('cd-learning').textContent = cs.starl.learning;
    $('cd-chart-caption').textContent = '결과 그래프: Before를 100으로 둔 지수. 점에 마우스를 올리거나 Tab으로 고르면 실제 값이 보입니다.';
    $('cd-images').replaceChildren(...(cs.images || []).filter((im) => P.isSafeHref(typeof im === 'string' ? im : im.src)).map((im) => {
      const src = typeof im === 'string' ? im : im.src;
      const alt = typeof im === 'string' ? cs.client + ' 결과 화면' : im.alt || cs.client + ' 결과 화면';
      return el('figure', null, el('img', { src, alt, loading: 'lazy' }), typeof im === 'object' && im.caption ? el('figcaption', { text: im.caption }) : null);
    }));
    $('cd-tags').replaceChildren(...cs.channels.map((ch) => el('span', { text: ch })));
    const list = navList();
    const i = list.findIndex((c) => c.slug === cs.slug);
    $('cd-prev').disabled = i <= 0;
    $('cd-next').disabled = i < 0 || i >= list.length - 1;
  }

  function openCase(cs, from) {
    const changed = currentSlug !== cs.slug;
    currentSlug = cs.slug;
    fillCase(cs);
    if (!dialog.open) {
      lastFocus = document.activeElement;
      dialog.showModal();
    }
    dialog.scrollTop = 0;
    drawIndexChart($('cd-chart'), cs.metrics.map((m) => metricRow(cs, m, false)), cs.client + ' 결과 지표 (Before를 100으로 둔 지수)');
    if (changed) track('case_card_open', { case_slug: cs.slug, case_category: cs.category, open_from: from });
  }

  function sectionUrl(id) {
    return location.pathname + location.search + '#' + id;
  }

  function route(kind) {
    const h = P.parseHash(location.hash);
    if (h && h.type === 'case') {
      const cs = P.findCase(C.cases, h.slug);
      if (!cs) {
        history.replaceState(null, '', sectionUrl('case-studies'));
        $('case-studies').scrollIntoView();
        toast('그 케이스는 없어요. 목록에서 골라 주세요.');
        return;
      }
      if (kind === 'hashchange' && !dialog.open) openedByNav = true;
      openCase(cs, kind === 'load' ? 'shared_link' : 'card');
    } else if (dialog.open) {
      // 'close' 이벤트는 나중에(비동기로) 오므로 표시는 이벤트 처리기에서 지웁니다.
      closingByRoute = true;
      dialog.close();
    }
  }

  let pendingFocus = null; // 기록을 되돌린 뒤(hashchange 후) 다시 포커스할 카드

  dialog.addEventListener('close', () => {
    const slug = currentSlug;
    const byRoute = closingByRoute;
    closingByRoute = false;
    currentSlug = null;
    charts.delete($('cd-chart'));
    let target = slug && document.querySelector('a.case-link[href="#case/' + slug + '"]');
    if (!target && lastFocus && lastFocus.isConnected && lastFocus !== document.body) target = lastFocus;
    if (!target) {
      target = $('cases-title');
      target.setAttribute('tabindex', '-1');
    }
    if (!byRoute) {
      // 사용자가 닫음: 카드로 열었으면 기록을 하나 되돌리고, 공유 주소로 들어왔으면 주소만 바꿈
      if (openedByNav) {
        pendingFocus = target; // 조각(#) 이동은 브라우저가 포커스를 body로 돌려놓으므로 이동이 끝난 뒤 한 번 더
        history.back();
      } else {
        history.replaceState(null, '', sectionUrl('case-studies'));
      }
    }
    openedByNav = false;
    target.focus();
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  $('cd-close').addEventListener('click', () => dialog.close());

  function stepCase(dir) {
    const list = navList();
    const i = list.findIndex((c) => c.slug === currentSlug);
    const next = list[i + dir];
    if (!next) return;
    history.replaceState(null, '', '#case/' + next.slug);
    openCase(next, 'prev_next');
    (dir < 0 ? ($('cd-prev').disabled ? $('cd-next') : $('cd-prev')) : ($('cd-next').disabled ? $('cd-prev') : $('cd-next'))).focus();
  }
  $('cd-prev').addEventListener('click', () => stepCase(-1));
  $('cd-next').addEventListener('click', () => stepCase(1));

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (e) { /* 아래 방법으로 */ }
    const ta = el('textarea', { readonly: true, style: 'position:fixed;top:0;left:-9999px' });
    ta.value = text;
    (dialog.open ? dialog : document.body).append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    return ok;
  }

  $('cd-copy').addEventListener('click', async () => {
    const ok = await copyText(location.href);
    toast(ok ? '이 케이스 링크를 복사했어요.' : '복사하지 못했어요. 주소창의 주소를 직접 복사해 주세요.');
  });

  window.addEventListener('hashchange', () => {
    route('hashchange');
    if (pendingFocus) {
      const t = pendingFocus;
      pendingFocus = null;
      setTimeout(() => { if (t.isConnected) t.focus({ preventScroll: true }); }, 0);
    }
  });

  /* ───────────── 5. 스킬 ───────────── */

  function renderSkills() {
    $('skills-note').textContent = C.skills.note;
    $('skill-groups').replaceChildren(...C.skills.groups.map((g) => el('section', { class: 'skill-group', 'aria-label': g.name },
      el('h3', { text: g.name }),
      el('ul', { class: 'skill-list' }, ...g.items.slice().sort((a, b) => b.cases - a.cases).map((it) => el('li', { class: 'skill' },
        el('span', { text: it.name }),
        el('span', { class: 'skill-count', text: '실무 ' + it.cases + '건' })))))));
  }

  /* ───────────── 6. About ───────────── */

  function renderAbout() {
    const a = C.about;
    $('about-title').textContent = a.title;
    $('about-story').replaceChildren(...a.story.map((t) => el('p', { text: t })));
    $('about-process').replaceChildren(...a.process.map((s) => el('li', null,
      el('strong', { text: s.title }), el('span', { class: 'dur', text: s.duration }),
      el('p', { text: s.desc }))));
    $('about-services').replaceChildren(...a.services.map((s) => el('tr', null,
      el('td', { text: s.name }), el('td', { text: s.leadTime }), el('td', { text: s.price || '문의' }))));
    $('about-price-note').textContent = (a.priceNote || '') + ' ' + C.person.availability + '.';
    $('about-experience').replaceChildren(...C.experience.map((x) => el('li', null,
      el('span', { class: 'period', text: x.period }),
      el('span', { class: 'org', text: x.org + ' · ' + x.role }),
      el('span', { class: 'desc', text: x.desc }))));
  }

  /* ───────────── 7. 연락 ───────────── */

  const SENT_KEY = 'web02/contact-sent';

  function renderContact() {
    const ct = C.contact;
    $('contact-response').textContent = ct.responseTime;
    const mail = contactMailto(ct.subjectPrefix + ' 프로젝트 문의');
    const opts = [
      el('li', null, el('a', { class: 'option', href: mail, 'data-cta': 'contact-mail' },
        el('span', { class: 'option-icon' }, icon(ICONS.mail)),
        el('span', null, el('span', { class: 'option-title', text: '이메일' }), el('span', { class: 'option-desc', text: ct.email + ' · 제목이 자동으로 채워져요' })))),
      el('li', null, el('a', { class: 'option', href: '#contact-form', id: 'option-form' },
        el('span', { class: 'option-icon' }, icon(ICONS.form)),
        el('span', null, el('span', { class: 'option-title', text: '문의 폼' }), el('span', { class: 'option-desc', text: '오른쪽(모바일은 아래) 양식 — 1분이면 충분해요' })))),
    ];
    if (ct.meetingUrl && /^https:\/\//.test(ct.meetingUrl)) {
      opts.push(el('li', null, el('a', { class: 'option', href: ct.meetingUrl, target: '_blank', rel: 'noopener noreferrer', 'data-cta': 'contact-meeting' },
        el('span', { class: 'option-icon' }, icon(ICONS.calendar)),
        el('span', null, el('span', { class: 'option-title', text: '15분 미팅 예약' }), el('span', { class: 'option-desc', text: '원하는 시간을 바로 골라요 (새 창)' })))));
    } else {
      opts.push(el('li', null, el('div', { class: 'option disabled' },
        el('span', { class: 'option-icon' }, icon(ICONS.calendar)),
        el('span', null, el('span', { class: 'option-title', text: '15분 미팅 예약' }), el('span', { class: 'option-desc', text: '예약 링크를 준비하고 있어요. 메일로 편한 시간을 알려 주세요.' })))));
    }
    $('contact-options').replaceChildren(...opts);
    $('sticky-mail').href = mail;
    $('option-form').addEventListener('click', (e) => {
      e.preventDefault();
      $('contact-form').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      $('f-name').focus({ preventScroll: true });
    });

    const typeSel = $('f-type');
    ct.requestTypes.forEach((t) => typeSel.append(el('option', { value: t, text: t })));
    const budgetSel = $('f-budget');
    ct.budgets.forEach((b) => budgetSel.append(el('option', { value: b, text: b })));
    $('form-mode').textContent = ct.formEndpoint
      ? '보내기를 누르면 바로 전송됩니다.'
      : '보내기를 누르면 메일 앱이 열리고 내용이 채워집니다. 메일 앱에서 한 번 더 [보내기]를 눌러 주세요.';
  }

  const FIELDS = ['name', 'company', 'contact', 'type', 'budget', 'message'];

  function formValues() {
    const f = $('contact-form');
    const v = {};
    for (const k of [...FIELDS, 'website']) v[k] = f.elements[k].value;
    return v;
  }

  function showFieldErrors(errors) {
    let first = null;
    for (const k of FIELDS) {
      const input = $('f-' + k);
      const msg = errors[k] || '';
      $('e-' + k).textContent = msg;
      if (msg) {
        input.setAttribute('aria-invalid', 'true');
        if (!first) first = input;
      } else {
        input.removeAttribute('aria-invalid');
      }
    }
    return first;
  }

  function openMailto(url) {
    // 자동 테스트에서는 실제로 메일 앱을 열지 않고 주소만 남깁니다.
    if (window.__NO_EXTERNAL_NAV__) {
      window.__lastMailto = url;
      return;
    }
    window.location.href = url;
  }

  function resultBox(kind, ...kids) {
    const box = el('div', { class: 'result-box ' + kind }, ...kids);
    $('form-result').replaceChildren(box);
    $('form-result').focus({ preventScroll: false });
  }

  function mailFallback(subject, body, mailto) {
    const text = '받는 사람: ' + C.contact.email + '\n제목: ' + subject + '\n\n' + body.replace(/\r\n/g, '\n');
    const ta = el('textarea', { readonly: true, 'aria-label': '보낼 메일 내용' });
    ta.value = text;
    return [
      el('p', null, '메일 앱이 열리지 않았다면 아래 내용을 복사해 ', el('strong', { text: C.contact.email }), '로 보내 주세요.'),
      ta,
      el('p', null,
        el('button', { type: 'button', class: 'btn btn-ghost-dark', onclick: async () => toast((await copyText(text)) ? '메일 내용을 복사했어요.' : '복사하지 못했어요. 직접 선택해 복사해 주세요.') }, '내용 복사'),
        ' ',
        el('a', { href: mailto, text: '메일 앱 다시 열기' })),
    ];
  }

  $('f-message').addEventListener('input', (e) => { $('message-count').textContent = String(e.target.value.length); });
  for (const k of FIELDS) {
    $('f-' + k).addEventListener('input', () => {
      if ($('e-' + k).textContent) {
        $('e-' + k).textContent = '';
        $('f-' + k).removeAttribute('aria-invalid');
      }
    });
  }

  $('contact-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = formValues();
    const v = P.validateContact(values, C.contact);
    const first = showFieldErrors(v.errors);
    if (!v.ok) {
      $('form-result').replaceChildren();
      first.focus();
      return;
    }
    if (v.spam) {
      // 봇에게는 성공한 것처럼 보여 주고 아무것도 보내지 않습니다.
      resultBox('ok', el('p', { text: '문의를 받았어요. 고맙습니다.' }));
      $('contact-form').reset();
      return;
    }
    const now = Date.now();
    const rl = P.rateLimitCheck(storageGet(SENT_KEY), now);
    if (!rl.ok) {
      resultBox('err', el('p', {
        text: rl.reason === 'gap'
          ? '방금 보냈어요. ' + rl.waitSec + '초 뒤에 다시 보낼 수 있어요.'
          : '이 브라우저에서는 오늘 더 보낼 수 없어요(하루 5번). ' + C.contact.email + '로 직접 메일을 보내 주세요.',
      }));
      return;
    }
    const subject = P.contactSubject(C.contact.subjectPrefix, values);
    const body = P.contactBody(values);
    const mailto = P.buildMailto(C.contact.email, subject, body);
    const endpoint = C.contact.formEndpoint;
    if (endpoint && /^https:\/\//.test(endpoint)) {
      const btn = $('form-submit');
      btn.disabled = true;
      btn.textContent = '보내는 중…';
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: values.name, company: values.company, contact: values.contact,
            type: values.type, budget: values.budget, message: values.message,
            _subject: subject, _gotcha: values.website,
          }),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        storageSet(SENT_KEY, [...rl.recent, now]);
        track('contact_submit', { method: 'form', request_type: values.type });
        resultBox('ok', el('p', { text: '문의를 보냈어요. ' + C.contact.responseTime }));
        $('contact-form').reset();
        $('message-count').textContent = '0';
      } catch (err) {
        resultBox('err', el('p', { text: '전송하지 못했어요. 잠시 뒤에 다시 시도하거나 메일로 보내 주세요.' }), ...mailFallback(subject, body, mailto));
      } finally {
        btn.disabled = false;
        btn.textContent = '문의 보내기';
      }
      return;
    }
    storageSet(SENT_KEY, [...rl.recent, now]);
    track('contact_submit', { method: 'mailto', request_type: values.type });
    resultBox('ok', el('p', null, el('strong', { text: '메일 앱으로 내용을 옮겼어요.' }), ' 메일 앱에서 [보내기]를 눌러야 전송됩니다.'), ...mailFallback(subject, body, mailto));
    openMailto(mailto);
  });

  /* ───────────── 바닥·SEO ───────────── */

  function renderFooter() {
    const m = C.meta;
    $('example-notice').textContent = m.isExample ? m.exampleNotice : '';
    $('example-notice').hidden = !m.isExample;
    $('footer-copy').textContent = '© ' + m.lastUpdated.slice(0, 4) + ' ' + C.person.name;
    $('footer-updated').textContent = m.lastUpdated;
    $('footer-updated').setAttribute('datetime', m.lastUpdated);
    const howto = $('footer-howto');
    if (m.isExample && m.howToEditUrl && /^https:\/\//.test(m.howToEditUrl)) howto.href = m.howToEditUrl;
    else howto.parentNode.removeChild(howto.previousSibling), howto.remove();
    for (const n of document.querySelectorAll('.example-chip')) n.hidden = !m.isExample;
    $('ld-json').textContent = JSON.stringify(P.jsonLd(C));
  }

  /* ───────────── 메뉴·현재 위치·스크롤 ───────────── */

  const nav = $('site-nav');
  const toggle = $('menu-toggle');
  function setMenu(open) {
    toggle.setAttribute('aria-expanded', String(open));
    nav.classList.toggle('open', open);
  }
  toggle.addEventListener('click', () => setMenu(toggle.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', (e) => { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
      setMenu(false);
      toggle.focus();
    }
  });
  document.addEventListener('click', (e) => {
    if (toggle.getAttribute('aria-expanded') === 'true' && !e.target.closest('#site-nav, #menu-toggle')) setMenu(false);
  });

  function setupScrollSpy() {
    if (!('IntersectionObserver' in window)) return;
    const links = new Map(Array.from(nav.querySelectorAll('a')).map((a) => [a.getAttribute('href').slice(1), a]));
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        for (const [id, a] of links) {
          if (id === en.target.id) a.setAttribute('aria-current', 'true');
          else a.removeAttribute('aria-current');
        }
      }
    }, { rootMargin: '-45% 0px -50% 0px' });
    for (const id of links.keys()) if ($(id)) io.observe($(id));
  }

  // scroll_75: 페이지의 75%까지 내려 본 방문자 (한 번만)
  let scrolled75 = false;
  let scrollRaf = 0;
  window.addEventListener('scroll', () => {
    if (scrolled75 || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const h = document.documentElement.scrollHeight;
      if ((window.scrollY + window.innerHeight) / h >= 0.75) {
        scrolled75 = true;
        track('scroll_75', { percent: 75 });
      }
    });
  }, { passive: true });

  // 섹션별 머문 시간: 분석이 켜져 있을 때만 페이지를 떠날 때 보냄(section_dwell)
  function setupDwell() {
    if (!analytics || !('IntersectionObserver' in window)) return;
    const ids = ['hero-introduction', 'proof-bar', 'performance-metrics', 'case-studies', 'skills-tools', 'about', 'contact'];
    const since = {};
    const total = {};
    const io = new IntersectionObserver((entries) => {
      const now = performance.now();
      for (const en of entries) {
        const id = en.target.id;
        if (en.isIntersecting) since[id] = now;
        else if (since[id]) { total[id] = (total[id] || 0) + now - since[id]; since[id] = 0; }
      }
    }, { threshold: 0.4 });
    ids.forEach((id) => $(id) && io.observe($(id)));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return;
      const now = performance.now();
      for (const id of ids) {
        if (since[id]) { total[id] = (total[id] || 0) + now - since[id]; since[id] = now; }
        const sec = Math.round((total[id] || 0) / 1000);
        if (sec >= 1) track('section_dwell', { section_id: id, seconds: sec });
        total[id] = 0;
      }
    });
  }

  // CTA·이력서 클릭 기록
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a, button');
    if (!a) return;
    if (a.dataset.cta) track('hero_cta_click', { cta: 'contact', cta_location: a.dataset.cta });
    if (a.id === 'cta-resume') track('hero_cta_click', { cta: 'resume', cta_location: 'hero' });
    if (a.dataset.resume) track('resume_download', { resume_lang: a.dataset.resume, file: a.getAttribute('href') });
  });

  /* ───────────── 시작 ───────────── */

  initAnalytics();
  bindTexts();
  setupResumeLinks();
  renderHero();
  renderHeroChart();
  renderProof();
  renderMetrics();
  renderFilters();
  renderCaseGrid();
  renderSkills();
  renderAbout();
  renderContact();
  renderFooter();
  setupScrollSpy();
  setupDwell();
  runCountUp();
  route('load');
})();
