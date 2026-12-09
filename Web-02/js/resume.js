/**
 * 이력서 페이지 — content.js의 내용으로 한국어(기본) 또는 영어(?lang=en) 이력서를 그립니다.
 * 브라우저의 인쇄(Ctrl+P) → "PDF로 저장"으로 PDF를 만들 수 있고, tools/make_assets.py가 assets/의 PDF를 이 페이지로 만듭니다.
 */
(function () {
  'use strict';

  const C = window.PORTFOLIO;
  const P = window.PortfolioLogic;
  const $ = (id) => document.getElementById(id);
  const en = new URLSearchParams(location.search).get('lang') === 'en';

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, String(v));
    }
    for (const kid of kids) if (kid !== null && kid !== undefined && kid !== false) n.append(kid instanceof Node ? kid : String(kid));
    return n;
  }

  const T = en
    ? { summary: 'Summary', exp: 'Experience', cases: 'Selected Results', skills: 'Skills', updated: 'Last updated', example: 'Fictional example person and data, made for a class assignment.' }
    : { summary: '요약', exp: '경력', cases: '대표 성과', skills: '채널 · 도구 (실무 적용 사례 수)', updated: '마지막 업데이트', example: C.meta.exampleNotice };

  document.documentElement.lang = en ? 'en' : 'ko';
  document.title = (en ? C.person.nameEn + ' — Resume' : C.person.name + ' 이력서') + (C.meta.isExample ? (en ? ' (example)' : ' (예시)') : '');
  $('lang-link').textContent = en ? '한국어' : 'English';
  $('lang-link').href = en ? 'resume.html' : 'resume.html?lang=en';
  $('lang-link').setAttribute('hreflang', en ? 'ko' : 'en');
  $('back-link').textContent = en ? '← Portfolio' : '← 포트폴리오';
  $('print-btn').textContent = en ? 'Save as PDF · Print' : 'PDF로 저장 · 인쇄';
  $('print-btn').addEventListener('click', () => window.print());

  $('r-name').textContent = en ? C.person.nameEn : C.person.name + ' ';
  if (!en) $('r-name').append(el('span', { class: 'r-name-en', text: C.person.nameEn }));
  $('r-title').textContent = en ? C.resumeEn.jobTitle : P.buildPositioning(C.hero.positioning);
  $('r-contact').replaceChildren(
    el('li', null, el('a', { href: 'mailto:' + C.person.email, text: C.person.email })),
    el('li', { text: en ? C.resumeEn.location : C.person.location }),
    el('li', null, el('a', { href: C.meta.siteUrl, text: C.meta.siteUrl.replace(/^https:\/\//, '') })),
    en ? null : el('li', { text: C.person.availability }));
  if (C.meta.isExample) {
    $('r-example').textContent = T.example;
    $('r-example').hidden = false;
  }

  $('h-summary').textContent = T.summary;
  $('r-summary').textContent = en ? C.resumeEn.summary : C.hero.summary;
  $('r-kpis').replaceChildren(...(en
    ? C.resumeEn.highlights.map((h) => el('li', { text: h }))
    : C.hero.kpis.map((k) => el('li', null, el('strong', { text: k.value }), ' ' + k.label + ' ', el('span', { class: 'muted', text: '(' + k.note + ')' })))));

  $('h-exp').textContent = T.exp;
  const exp = en ? C.resumeEn.experience : C.experience;
  $('r-exp').replaceChildren(...exp.map((x) => el('li', null,
    el('span', { class: 'r-period', text: x.period }),
    el('div', null, el('strong', { text: x.org + ' · ' + x.role }), x.desc ? el('p', { text: x.desc }) : null))));

  $('h-cases').textContent = T.cases;
  if (en) {
    $('sec-cases').hidden = true;
  } else {
    $('r-cases').replaceChildren(...C.cases.map((cs) => el('li', null,
      el('div', { class: 'r-case-head' }, el('strong', { text: cs.client }), el('span', { class: 'r-period', text: cs.period })),
      el('p', { text: cs.headline + ' — ' + cs.role }),
      el('p', { class: 'muted', text: cs.metrics.map((m) => m.label + ' ' + m.before + ' → ' + m.after + ' (' + P.formatDelta(P.computeDelta(m.before, m.after)) + ')').join(' · ') }))));
  }

  $('h-skills').textContent = T.skills;
  if (en) {
    $('r-skills').replaceChildren(el('p', { text: C.resumeEn.skills }));
  } else {
    $('r-skills').replaceChildren(el('dl', { class: 'r-skill-groups' }, ...C.skills.groups.flatMap((g) => [
      el('dt', { text: g.name }),
      el('dd', { text: g.items.slice().sort((a, b) => b.cases - a.cases).map((it) => it.name + ' ' + it.cases).join(' · ') }),
    ])));
  }

  $('r-foot').textContent = T.updated + ' ' + C.meta.lastUpdated;
})();
