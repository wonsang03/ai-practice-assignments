/**
 * 시작 페이지 화면 코드 — 그리기와 입력 처리.
 * 계산은 logic.js(StartLogic)에 있고, 여기서는 그 결과를 화면에 옮깁니다.
 * 외부에서 받은 글자(뉴스 제목, 지명 등)와 사용자가 적은 글자는 모두 textContent로만 넣습니다.
 */
(function () {
  'use strict';

  const L = window.StartLogic;
  const $ = (id) => document.getElementById(id);

  const KEYS = {
    todos: 'web01/todos',
    settings: 'web01/settings',
    shortcuts: 'web01/shortcuts',
    news: (s) => 'web01/cache/news/' + s,
  };
  const WEATHER_TTL = 15 * 60 * 1000; // 날씨는 15분 동안 다시 받지 않음
  const NEWS_TTL = 20 * 60 * 1000; // 뉴스는 20분
  const FETCH_TIMEOUT = 10000;
  const NEWS_SHOWN = 8;

  /* ───────────── 저장소 ───────────── */

  // 일부 환경(쿠키 차단 등)에서는 localStorage에 손대기만 해도 오류가 나므로 메모리로 대신합니다.
  const storage = (function () {
    try {
      const s = window.localStorage;
      const k = 'web01/__probe';
      s.setItem(k, '1');
      s.removeItem(k);
      return s;
    } catch (e) {
      const map = new Map();
      return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), memory: true };
    }
  })();

  function load(key) {
    try {
      const raw = storage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  let warnedStorage = false;
  function save(key, value) {
    try {
      storage.setItem(key, JSON.stringify(value));
    } catch (e) {
      if (!warnedStorage) {
        warnedStorage = true;
        showToast('브라우저 저장 공간에 쓸 수 없어 변경 내용이 저장되지 않아요.');
      }
    }
  }

  const todayKey = () => L.dateKey(new Date());

  let settings = L.sanitizeSettings(load(KEYS.settings));
  let todos = L.sanitizeTodos(load(KEYS.todos), todayKey());
  let shortcuts = L.sanitizeShortcuts(load(KEYS.shortcuts));

  const saveSettings = () => save(KEYS.settings, settings);
  const saveTodos = () => save(KEYS.todos, todos);
  const saveShortcuts = () => save(KEYS.shortcuts, shortcuts);

  /* ───────────── DOM 도우미 ───────────── */

  function el(tag, props, ...kids) {
    const n = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
        else if (k in n && typeof v !== 'string') n[k] = v;
        else n.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const kid of kids) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  function icon(id, cls, label) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    if (cls) svg.setAttribute('class', cls);
    if (label) {
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', label);
    } else {
      svg.setAttribute('aria-hidden', 'true');
    }
    const use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }

  function setUse(svg, id) {
    svg.querySelector('use').setAttribute('href', '#' + id);
  }

  const anyDialogOpen = () => !!document.querySelector('dialog[open]');

  /* ───────────── 알림(토스트) ───────────── */

  let toastTimer = null;
  let toastAction = null;
  function showToast(text, actionLabel, onAction, ms) {
    const box = $('toast');
    $('toast-text').textContent = text;
    const btn = $('toast-action');
    toastAction = onAction || null;
    btn.hidden = !actionLabel;
    btn.textContent = actionLabel || '';
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms || 5000);
  }
  function hideToast() {
    $('toast').hidden = true;
    toastAction = null;
  }
  $('toast-action').addEventListener('click', () => {
    const fn = toastAction;
    hideToast();
    if (fn) fn();
  });

  /* ───────────── 네트워크 ───────────── */

  class FetchError extends Error {
    constructor(kind, status) {
      super(kind);
      this.kind = kind;
      this.status = status || 0;
    }
  }

  async function fetchJson(url) {
    if (navigator.onLine === false) throw new FetchError('offline');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    let res;
    try {
      res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    } catch (e) {
      throw new FetchError(e && e.name === 'AbortError' ? 'timeout' : 'network');
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new FetchError('http', res.status);
    try {
      return await res.json();
    } catch (e) {
      throw new FetchError('format');
    }
  }

  function errorText(e, source) {
    const kind = e && e.kind;
    if (kind === 'offline') return '인터넷에 연결되어 있지 않아요.';
    if (kind === 'timeout') return '응답이 10초 넘게 없어요.';
    if (kind === 'http' && source === 'github' && (e.status === 403 || e.status === 429)) return 'GitHub 검색 요청 한도(1분에 10번)를 넘었어요. 1분 뒤에 다시 시도하세요.';
    if (kind === 'http' && e.status === 429) return '요청이 너무 많아요. 잠시 뒤에 다시 시도하세요.';
    if (kind === 'http') return '서버가 오류로 응답했어요 (HTTP ' + e.status + ').';
    if (kind === 'format' || (e && e.message && /형식|기온/.test(e.message))) return '받은 내용의 형식이 예상과 달라요.';
    if (kind === 'empty') return '받은 목록이 비어 있어요.';
    return '서버에 연결하지 못했어요. 광고 차단기나 회사·학교 방화벽이 막고 있을 수도 있어요.';
  }

  /* ───────────── 테마 ───────────── */

  function applyTheme() {
    const root = document.documentElement;
    if (settings.theme === 'light' || settings.theme === 'dark') root.dataset.theme = settings.theme;
    else delete root.dataset.theme;
  }

  /* ───────────── 시계 ───────────── */

  let lastDay = todayKey();
  let lastMinute = -1;

  function renderGreeting(now) {
    const name = settings.name ? ', ' + settings.name + '님' : '';
    $('greeting').textContent = L.greeting(now.getHours()) + name;
  }

  function tick() {
    const now = new Date();
    const p = L.clockParts(now, { hour12: settings.hour12 });
    $('clock-period').textContent = p.period;
    $('clock-main').textContent = p.main;
    $('clock-sec').textContent = settings.showSeconds ? p.seconds : '';
    $('clock-sec').hidden = !settings.showSeconds;

    if (now.getMinutes() !== lastMinute) {
      lastMinute = now.getMinutes();
      $('clock-date').textContent = L.formatDateLong(now);
      const spoken = (settings.hour12 ? p.period + ' ' : '') + now.getHours() % (settings.hour12 ? 12 : 24) + '시 ' + now.getMinutes() + '분';
      $('clock-sr').textContent = '현재 시각 ' + spoken.replace(/^(오전|오후) 0시/, '$1 12시');
      renderGreeting(now);
      const pct = Math.floor(L.dayProgress(now) * 100);
      $('day-progress-fill').style.width = pct + '%';
      $('day-progress').setAttribute('aria-valuenow', String(pct));
      $('day-progress-text').textContent = pct + '% 지남';
      onMinute(now);
    }

    const day = L.dateKey(now);
    if (day !== lastDay) {
      lastDay = day;
      applyRollover(true);
    }
    setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  }

  function renderClockFoot() {
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* 무시 */ }
    $('clock-foot').textContent = (tz ? tz + ' 기준 · ' : '') + '컴퓨터 시계를 따릅니다';
  }

  // 1분마다: '몇 분 전' 글자 갱신, 오래된 날씨·뉴스 다시 받기(화면을 보고 있을 때만)
  function onMinute() {
    if (weatherShown) renderWeatherFoot();
    if (newsShown) renderNewsFoot();
    if (document.visibilityState === 'visible') refreshIfStale();
  }

  function refreshIfStale() {
    const now = Date.now();
    const w = L.readCache(storage, L.weatherCacheKey(settings.location.lat, settings.location.lon), WEATHER_TTL, now);
    if (!weatherLoading && (!w || !w.fresh)) loadWeather(false);
    const n = L.readCache(storage, KEYS.news(settings.newsSource), NEWS_TTL, now);
    if (!newsLoading && (!n || !n.fresh)) loadNews(false);
  }

  /* ───────────── 검색 ───────────── */

  function renderEngines() {
    for (const sel of [$('engine-select'), $('set-engine')]) {
      sel.replaceChildren(...Object.entries(L.ENGINES).map(([id, e]) => el('option', { value: id, text: e.label })));
      sel.value = settings.engine;
    }
    $('search-input').placeholder = '검색 또는 주소 입력';
    $('search-input').setAttribute('aria-label', L.ENGINES[settings.engine].label + ' 검색어 또는 사이트 주소');
  }

  function setEngine(id) {
    if (!(id in L.ENGINES)) return;
    settings.engine = id;
    saveSettings();
    renderEngines();
  }

  $('engine-select').addEventListener('change', (e) => setEngine(e.target.value));

  $('search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const r = L.resolveSearch($('search-input').value, settings.engine);
    if (!r) {
      $('search-input').focus();
      return;
    }
    window.location.href = r.href;
  });

  $('search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (e.target.value) e.target.value = '';
      else e.target.blur();
    }
  });

  function isTypingTarget(t) {
    return t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isTypingTarget(e.target) && !anyDialogOpen()) {
      e.preventDefault();
      const input = $('search-input');
      input.focus();
      input.select();
    }
  });

  /* ───────────── 바로가기 ───────────── */

  function renderShortcuts() {
    const items = shortcuts.map((s) => {
      const look = L.tileLook(s.name, s.url);
      const circle = el('span', { class: 'shortcut-circle', 'aria-hidden': 'true', text: look.letter });
      circle.style.backgroundColor = look.color;
      return el('li', null, el('a', { class: 'shortcut', href: s.url, title: L.hostOf(s.url) }, circle, el('span', { class: 'shortcut-name', text: s.name })));
    });
    const editBtn = el('button', { type: 'button', class: 'shortcut shortcut-edit', 'aria-haspopup': 'dialog', 'aria-label': shortcuts.length ? '바로가기 편집' : '바로가기 추가', onclick: openShortcutDialog },
      el('span', { class: 'shortcut-circle' }, icon(shortcuts.length ? 'i-edit' : 'i-plus')),
      el('span', { class: 'shortcut-name', text: shortcuts.length ? '편집' : '추가' }));
    $('shortcuts').replaceChildren(...items, el('li', null, editBtn));
  }

  let scRows = [];
  let scErrors = [];

  function collectScRows() {
    return Array.from($('sc-rows').children).map((li) => ({
      name: li.querySelector('input[name="name"]').value,
      url: li.querySelector('input[name="url"]').value,
    }));
  }

  function renderScRows(focusIndex, focusField) {
    const list = $('sc-rows');
    list.replaceChildren(...scRows.map((r, i) => {
      const errs = scErrors.filter((e) => e.index === i);
      const nameErr = errs.find((e) => e.field === 'name');
      const urlErr = errs.find((e) => e.field === 'url');
      const errId = 'sc-err-' + i;
      const nameIn = el('input', { type: 'text', name: 'name', value: r.name, maxlength: '20', placeholder: '이름', 'aria-label': (i + 1) + '번째 이름', 'aria-invalid': nameErr ? 'true' : null, 'aria-describedby': errs.length ? errId : null });
      const urlIn = el('input', { type: 'text', name: 'url', value: r.url, inputmode: 'url', spellcheck: 'false', placeholder: 'example.com', 'aria-label': (i + 1) + '번째 주소', 'aria-invalid': urlErr ? 'true' : null, 'aria-describedby': errs.length ? errId : null });
      const btns = el('div', { class: 'row-btns' },
        el('button', { type: 'button', class: 'icon-btn', 'data-act': 'up', 'aria-label': (i + 1) + '번째를 위로', disabled: i === 0 }, icon('i-up')),
        el('button', { type: 'button', class: 'icon-btn', 'data-act': 'down', 'aria-label': (i + 1) + '번째를 아래로', disabled: i === scRows.length - 1 }, icon('i-down')),
        el('button', { type: 'button', class: 'icon-btn', 'data-act': 'del', 'aria-label': (i + 1) + '번째 지우기' }, icon('i-trash')));
      const li = el('li', { class: 'sc-row', 'data-index': String(i) }, nameIn, urlIn, btns);
      if (errs.length) li.append(el('p', { class: 'row-error', id: errId, text: errs.map((e) => e.message).join(' ') }));
      return li;
    }));
    if (focusIndex !== undefined && list.children[focusIndex]) {
      const target = list.children[focusIndex].querySelector(focusField ? 'input[name="' + focusField + '"]' : 'input');
      if (target) target.focus();
    }
  }

  function openShortcutDialog() {
    scRows = shortcuts.map((s) => ({ ...s }));
    if (scRows.length === 0) scRows.push({ name: '', url: '' });
    scErrors = [];
    $('sc-error').textContent = '';
    renderScRows();
    $('shortcut-dialog').showModal();
    const first = $('sc-rows').querySelector('input');
    if (first) first.focus();
  }

  $('sc-rows').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    scRows = collectScRows();
    scErrors = [];
    const i = Number(btn.closest('li').dataset.index);
    const act = btn.dataset.act;
    if (act === 'up' && i > 0) {
      [scRows[i - 1], scRows[i]] = [scRows[i], scRows[i - 1]];
      renderScRows();
      $('sc-rows').children[i - 1].querySelector(i - 1 === 0 ? '[data-act="down"]' : '[data-act="up"]').focus();
    } else if (act === 'down' && i < scRows.length - 1) {
      [scRows[i + 1], scRows[i]] = [scRows[i], scRows[i + 1]];
      renderScRows();
      $('sc-rows').children[i + 1].querySelector(i + 1 === scRows.length - 1 ? '[data-act="up"]' : '[data-act="down"]').focus();
    } else if (act === 'del') {
      scRows.splice(i, 1);
      renderScRows();
      const rows = $('sc-rows').children;
      if (rows.length) rows[Math.min(i, rows.length - 1)].querySelector('input').focus();
      else $('sc-add').focus();
    }
  });

  $('sc-add').addEventListener('click', () => {
    scRows = collectScRows();
    if (scRows.length >= L.MAX_SHORTCUTS) {
      $('sc-error').textContent = '바로가기는 ' + L.MAX_SHORTCUTS + '개까지예요.';
      return;
    }
    scRows.push({ name: '', url: '' });
    renderScRows(scRows.length - 1, 'name');
  });

  $('sc-reset').addEventListener('click', () => {
    scRows = L.DEFAULT_SHORTCUTS.map((s) => ({ ...s }));
    scErrors = [];
    $('sc-error').textContent = '';
    renderScRows(0, 'name');
  });

  $('shortcut-form').addEventListener('submit', (e) => {
    e.preventDefault();
    scRows = collectScRows();
    const v = L.validateShortcutRows(scRows);
    scErrors = v.errors;
    const overall = v.errors.find((x) => x.index === -1);
    $('sc-error').textContent = overall ? overall.message : (v.ok ? '' : '빨갛게 표시된 칸을 고쳐 주세요.');
    if (!v.ok) {
      const firstRow = v.errors.find((x) => x.index >= 0);
      renderScRows(firstRow ? firstRow.index : undefined, firstRow ? firstRow.field : undefined);
      return;
    }
    shortcuts = v.items;
    saveShortcuts();
    renderShortcuts();
    $('shortcut-dialog').close();
    showToast('바로가기를 저장했어요.');
  });

  $('sc-cancel').addEventListener('click', () => $('shortcut-dialog').close());
  $('shortcut-x').addEventListener('click', () => $('shortcut-dialog').close());

  /* ───────────── 할 일 ───────────── */

  let editingId = null;

  function renderTodos() {
    const today = todayKey();
    const list = $('todo-list');
    list.replaceChildren(...todos.items.map((it) => {
      const li = el('li', { class: 'todo' + (it.done ? ' done' : ''), 'data-id': it.id });
      if (editingId === it.id) {
        const input = el('input', { class: 'todo-edit', type: 'text', value: it.text, maxlength: String(L.MAX_TODO_TEXT), 'aria-label': '할 일 고치기 (Enter 저장, Esc 취소)' });
        li.append(input);
        return li;
      }
      const cb = el('input', { type: 'checkbox', checked: it.done });
      const label = el('label', null, cb, el('span', { class: 'todo-text', text: it.text }));
      const carry = L.carryLabel(it.created, today);
      if (carry) label.append(el('span', { class: 'carry', text: carry, title: it.created + '에 적은 일' }));
      li.append(label, el('div', { class: 'todo-actions' },
        el('button', { type: 'button', class: 'icon-btn', 'data-act': 'edit', 'aria-label': '"' + it.text + '" 고치기' }, icon('i-edit')),
        el('button', { type: 'button', class: 'icon-btn', 'data-act': 'del', 'aria-label': '"' + it.text + '" 지우기' }, icon('i-trash'))));
      return li;
    }));
    const total = todos.items.length;
    const done = todos.items.filter((i) => i.done).length;
    $('todo-count').textContent = total ? done + ' / ' + total : '';
    $('todo-empty').hidden = total > 0;
    $('todo-progress').textContent = total ? (done === total ? '모두 끝냈어요!' : total + '개 중 ' + done + '개 끝냄') : '';
    $('todo-clear').hidden = done === 0;
    const editInput = list.querySelector('.todo-edit');
    if (editInput) {
      editInput.focus();
      editInput.select();
    }
  }

  function focusTodoById(id, selector) {
    const li = $('todo-list').querySelector('li[data-id="' + CSS.escape(id) + '"]');
    const target = li && li.querySelector(selector || 'input[type="checkbox"]');
    if (target) target.focus();
  }

  $('todo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('todo-input');
    const r = L.addTodo(todos, input.value, todayKey());
    $('todo-error').textContent = r.error || '';
    if (r.error) {
      input.focus();
      return;
    }
    todos = r.state;
    saveTodos();
    input.value = '';
    renderTodos();
    input.focus();
  });

  $('todo-input').addEventListener('input', () => { $('todo-error').textContent = ''; });

  $('todo-list').addEventListener('change', (e) => {
    if (e.target.type !== 'checkbox') return;
    const id = e.target.closest('li').dataset.id;
    todos = L.toggleTodo(todos, id);
    saveTodos();
    renderTodos();
    focusTodoById(id);
  });

  $('todo-list').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const li = btn.closest('li');
    const id = li.dataset.id;
    if (btn.dataset.act === 'edit') {
      editingId = id;
      renderTodos();
    } else if (btn.dataset.act === 'del') {
      const next = li.nextElementSibling || li.previousElementSibling;
      const r = L.removeTodo(todos, id);
      todos = r.state;
      saveTodos();
      renderTodos();
      if (next) focusTodoById(next.dataset.id, 'button[data-act="del"]');
      else $('todo-input').focus();
      showToast('"' + r.removed.text + '"을(를) 지웠어요.', '되돌리기', () => {
        todos = L.restoreTodo(todos, r.removed, r.index);
        saveTodos();
        renderTodos();
        focusTodoById(r.removed.id);
      }, 7000);
    }
  });

  function finishEdit(commit) {
    const input = $('todo-list').querySelector('.todo-edit');
    if (!input || !editingId) return;
    const id = editingId;
    editingId = null;
    if (commit) {
      todos = L.editTodo(todos, id, input.value);
      saveTodos();
    }
    renderTodos();
    focusTodoById(id, 'button[data-act="edit"]');
  }

  $('todo-list').addEventListener('keydown', (e) => {
    if (!e.target.classList.contains('todo-edit')) return;
    if (e.key === 'Enter') { e.preventDefault(); finishEdit(true); }
    if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
  });
  $('todo-list').addEventListener('focusout', (e) => {
    if (e.target.classList && e.target.classList.contains('todo-edit')) setTimeout(() => finishEdit(true), 0);
  });

  $('todo-clear').addEventListener('click', () => {
    const before = todos;
    const r = L.clearDone(todos);
    todos = r.state;
    saveTodos();
    renderTodos();
    $('todo-input').focus();
    showToast('끝낸 일 ' + r.removed + '개를 지웠어요.', '되돌리기', () => {
      todos = before;
      saveTodos();
      renderTodos();
    }, 7000);
  });

  function applyRollover(fromClock) {
    const r = L.rollover(todos, todayKey());
    if (!r.changed) return;
    todos = r.state;
    saveTodos();
    renderTodos();
    const msg = L.rolloverMessage(r);
    if (msg) {
      $('todo-notice-text').textContent = msg;
      $('todo-notice').hidden = false;
    }
    if (fromClock) loadWeather(true);
  }

  $('todo-notice-close').addEventListener('click', () => {
    $('todo-notice').hidden = true;
    $('todo-input').focus();
  });

  /* ───────────── 날씨 ───────────── */

  let weatherReq = 0;
  let weatherLoading = false;
  let weatherShown = null; // { data, at }
  let weatherError = '';

  function setWeatherStatus(text, retry) {
    const st = $('weather-status');
    st.replaceChildren(text);
    st.classList.toggle('error', !!retry);
    if (retry) st.append(' ', el('button', { type: 'button', class: 'link-btn', text: '다시 시도', onclick: () => loadWeather(true) }));
    st.hidden = false;
  }

  async function loadWeather(force) {
    const loc = settings.location;
    $('place-name').textContent = loc.name;
    const key = L.weatherCacheKey(loc.lat, loc.lon);
    const now = Date.now();
    const cache = L.readCache(storage, key, WEATHER_TTL, now);
    if (cache && (!weatherShown || weatherShown.key !== key)) renderWeather(cache.data, cache.at, key);
    if (cache && cache.fresh && !force) return;
    if (!cache) {
      $('weather-view').hidden = true;
      weatherShown = null;
      setWeatherStatus('날씨를 불러오는 중…');
      $('weather-foot').textContent = '';
    }
    const req = ++weatherReq;
    weatherLoading = true;
    $('weather-card').setAttribute('aria-busy', 'true');
    $('weather-refresh').disabled = true;
    try {
      const [fc, air] = await Promise.all([
        fetchJson(L.forecastUrl(loc.lat, loc.lon)),
        fetchJson(L.airUrl(loc.lat, loc.lon)).catch(() => null),
      ]);
      const data = { forecast: L.parseForecast(fc), air: air ? L.parseAir(air) : null };
      if (req !== weatherReq) return;
      const at = Date.now();
      L.writeCache(storage, key, data, at);
      weatherError = '';
      renderWeather(data, at, key);
    } catch (e) {
      if (req !== weatherReq) return;
      weatherError = errorText(e, 'weather');
      if (weatherShown) renderWeatherFoot();
      else setWeatherStatus('날씨를 불러오지 못했어요. ' + weatherError, true);
    } finally {
      if (req === weatherReq) {
        weatherLoading = false;
        $('weather-card').setAttribute('aria-busy', 'false');
        $('weather-refresh').disabled = false;
      }
    }
  }

  const deg = (v) => (v === null || v === undefined ? '-' : Math.round(v) + '°');

  function renderWeather(data, at, key) {
    weatherShown = { data, at, key };
    const w = data.forecast;
    const info = L.weatherInfo(w.current.code, w.current.isDay);
    setUse($('w-icon'), 'w-' + info.icon);
    $('w-temp').textContent = String(Math.round(w.current.temp));
    $('w-label').textContent = info.label;
    $('w-max').textContent = deg(w.today.max);
    $('w-min').textContent = deg(w.today.min);
    $('w-feels').textContent = deg(w.current.feels);
    $('w-humidity').textContent = w.current.humidity === null ? '-' : w.current.humidity + '%';
    $('w-wind').textContent = w.current.wind === null ? '-' : w.current.wind.toFixed(1) + 'm/s';
    $('w-pop').textContent = w.today.pop === null ? '-' : w.today.pop + '%';

    const air = $('w-air');
    if (data.air) {
      const items = [];
      for (const [k, label] of [['pm10', '미세먼지'], ['pm25', '초미세먼지']]) {
        const g = data.air[k];
        if (!g) continue;
        items.push(el('span', { class: 'air-item' },
          el('span', { class: 'air-dot l' + g.level, 'aria-hidden': 'true' }),
          label + ' ', el('strong', { text: g.label }), ' ' + g.value + '㎍/㎥'));
      }
      air.replaceChildren(...items);
    } else {
      air.replaceChildren(el('span', { class: 'muted', text: '미세먼지 정보를 받지 못했어요.' }));
    }
    $('w-advice').textContent = L.weatherAdvice(w, data.air);

    $('w-hourly').replaceChildren(...w.hourly.map((h) => {
      const hi = L.weatherInfo(h.code, h.isDay);
      return el('li', { 'aria-label': L.hourLabel(h.hour) + ' ' + hi.label + ' ' + deg(h.temp) + (h.pop ? ', 강수확률 ' + h.pop + '%' : '') },
        el('span', { text: h.hour + '시', 'aria-hidden': 'true' }),
        icon('w-' + hi.icon),
        el('span', { class: 't', text: deg(h.temp), 'aria-hidden': 'true' }),
        el('span', { class: 'pop', text: h.pop >= 20 ? h.pop + '%' : '', 'aria-hidden': 'true' }));
    }));

    const localToday = String(w.current.time || '').slice(0, 10) || todayKey();
    $('w-daily').replaceChildren(...w.daily.map((d) => {
      const di = L.weatherInfo(d.code, true);
      return el('li', null,
        el('span', { text: L.dayLabel(d.key, localToday) }),
        icon('w-' + di.icon, null, di.label),
        el('span', { class: 'pop', text: d.pop !== null && d.pop >= 20 ? '강수 ' + d.pop + '%' : '' }),
        el('span', { class: 'temps' }, el('span', { class: 'lo', text: deg(d.min) }), ' / ', deg(d.max)));
    }));

    $('weather-status').hidden = true;
    $('weather-view').hidden = false;
    renderWeatherFoot();
  }

  function renderWeatherFoot() {
    if (!weatherShown) return;
    const foot = $('weather-foot');
    const w = weatherShown.data.forecast;
    const base = String(w.current.time || '').slice(11, 16);
    const ago = L.timeAgo(weatherShown.at, Date.now());
    foot.replaceChildren((base ? base + ' 관측 기준 · ' : '') + ago + ' 받아 옴');
    if (weatherError) {
      foot.append(el('br'), el('strong', { text: '새로 받지 못했어요: ' + weatherError }), ' ',
        el('button', { type: 'button', class: 'link-btn', text: '다시 시도', onclick: () => loadWeather(true) }));
    }
  }

  $('weather-refresh').addEventListener('click', () => loadWeather(true));

  /* 도시 바꾸기 */
  function choosePlace(place) {
    settings.location = { name: place.name, lat: place.lat, lon: place.lon, admin: place.admin || '' };
    saveSettings();
    weatherError = '';
    if ($('city-dialog').open) $('city-dialog').close();
    loadWeather(false);
    $('place-btn').focus();
  }

  function openCityDialog() {
    $('city-input').value = '';
    $('city-status').textContent = '';
    $('locate-error').textContent = '';
    $('city-results').replaceChildren();
    $('city-quick').replaceChildren(...L.QUICK_CITIES.map((c) => el('button', { type: 'button', text: c.name, onclick: () => choosePlace(c) })));
    $('city-dialog').showModal();
    $('city-input').focus();
  }
  $('place-btn').addEventListener('click', openCityDialog);

  let cityReq = 0;
  $('city-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('city-input').value.trim();
    if (!q) {
      $('city-input').focus();
      return;
    }
    const req = ++cityReq;
    $('city-status').textContent = '찾는 중…';
    $('city-results').replaceChildren();
    const queries = L.geocodeQueries(q);
    const lists = await Promise.all(queries.map((qq) => fetchJson(L.geocodeUrl(qq)).catch((err) => ({ __error: err }))));
    if (req !== cityReq) return;
    const failed = lists.filter((x) => x && x.__error);
    if (failed.length === lists.length) {
      $('city-status').textContent = '도시 검색에 실패했어요. ' + errorText(failed[0].__error, 'geo');
      return;
    }
    const ranked = L.rankGeocodeResults(lists.filter((x) => !x || !x.__error));
    if (!ranked.length) {
      $('city-status').textContent = '"' + q + '"을(를) 찾지 못했어요. 시·군까지 붙이거나(예: 강릉시) 영어로 적어 보세요(예: Gangneung).';
      return;
    }
    $('city-status').textContent = ranked.length + '곳을 찾았어요.';
    $('city-results').replaceChildren(...ranked.map((p) => el('li', null,
      el('button', { type: 'button', onclick: () => choosePlace(p) },
        el('strong', { text: p.fullName }),
        p.detail ? el('span', { class: 'detail', text: p.detail }) : null))));
  });

  $('locate-btn').addEventListener('click', () => {
    const errBox = $('locate-error');
    errBox.textContent = '';
    if (!('geolocation' in navigator)) {
      errBox.textContent = '이 브라우저는 위치 기능을 지원하지 않아요. 아래에서 도시를 찾아 주세요.';
      return;
    }
    if (window.isSecureContext === false) {
      errBox.textContent = '보안 연결(https)이 아닌 주소에서는 위치를 쓸 수 없어요. 도시를 직접 찾아 주세요.';
      return;
    }
    const btn = $('locate-btn');
    btn.disabled = true;
    btn.lastChild.textContent = ' 위치 확인 중…';
    const done = () => {
      btn.disabled = false;
      btn.lastChild.textContent = ' 내 위치로';
    };
    navigator.geolocation.getCurrentPosition(async (pos) => {
      const lat = Math.round(pos.coords.latitude * 10000) / 10000;
      const lon = Math.round(pos.coords.longitude * 10000) / 10000;
      let place = null;
      try { place = L.placeFromReverse(await fetchJson(L.reverseGeocodeUrl(lat, lon))); } catch (e) { place = null; }
      done();
      choosePlace({ name: place ? place.name : '내 위치', admin: place ? place.admin : '', lat, lon });
      showToast((place ? place.name : '현재 위치') + ' 날씨로 바꿨어요.');
    }, (err) => {
      done();
      if (err.code === 1) errBox.textContent = '위치 권한이 꺼져 있어요. 주소창 왼쪽의 사이트 정보 아이콘에서 위치를 허용하거나, 아래에서 도시를 찾아 주세요.';
      else if (err.code === 3) errBox.textContent = '위치 확인이 너무 오래 걸려요. 다시 누르거나 도시를 찾아 주세요.';
      else errBox.textContent = '지금 위치를 알 수 없어요. 도시를 직접 찾아 주세요.';
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 10 * 60 * 1000 });
  });

  /* ───────────── 뉴스 ───────────── */

  let newsReq = 0;
  let newsLoading = false;
  let newsShown = null; // { source, items, at }
  let newsError = '';

  function renderTabs() {
    const ids = Object.keys(L.NEWS_SOURCES);
    $('news-tabs').replaceChildren(...ids.map((id) => el('button', {
      type: 'button', role: 'tab', class: 'tab', id: 'tab-' + id, 'data-source': id,
      'aria-selected': id === settings.newsSource ? 'true' : 'false',
      'aria-controls': 'news-panel', tabindex: id === settings.newsSource ? '0' : '-1',
      text: L.NEWS_SOURCES[id].label,
    })));
    $('news-panel').setAttribute('aria-labelledby', 'tab-' + settings.newsSource);
  }

  function selectSource(id, focus) {
    if (!(id in L.NEWS_SOURCES)) return;
    settings.newsSource = id;
    saveSettings();
    renderTabs();
    if (focus) $('tab-' + id).focus();
    newsError = '';
    loadNews(false);
  }

  $('news-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('[role="tab"]');
    if (t) selectSource(t.dataset.source, false);
  });
  $('news-tabs').addEventListener('keydown', (e) => {
    const ids = Object.keys(L.NEWS_SOURCES);
    const i = ids.indexOf(settings.newsSource);
    let next = null;
    if (e.key === 'ArrowRight') next = ids[(i + 1) % ids.length];
    else if (e.key === 'ArrowLeft') next = ids[(i - 1 + ids.length) % ids.length];
    else if (e.key === 'Home') next = ids[0];
    else if (e.key === 'End') next = ids[ids.length - 1];
    if (next) {
      e.preventDefault();
      selectSource(next, true);
    }
  });

  function setNewsStatus(text, retry) {
    const st = $('news-status');
    st.replaceChildren(text);
    st.classList.toggle('error', !!retry);
    if (retry) st.append(' ', el('button', { type: 'button', class: 'link-btn', text: '다시 시도', onclick: () => loadNews(true) }));
    st.hidden = false;
  }

  async function loadNews(force) {
    const source = settings.newsSource;
    const key = KEYS.news(source);
    const now = Date.now();
    const cache = L.readCache(storage, key, NEWS_TTL, now);
    if (cache && Array.isArray(cache.data) && (!newsShown || newsShown.source !== source)) renderNews(source, cache.data, cache.at);
    if (cache && cache.fresh && !force) return;
    if (!cache) {
      newsShown = null;
      $('news-list').replaceChildren();
      setNewsStatus(L.NEWS_SOURCES[source].label + '에서 불러오는 중…');
      $('news-foot').textContent = '';
    }
    const req = ++newsReq;
    newsLoading = true;
    $('news-card').setAttribute('aria-busy', 'true');
    $('news-refresh').disabled = true;
    try {
      const json = await fetchJson(L.newsUrl(source, Date.now()));
      const items = L.parseNews(source, json).slice(0, 12);
      if (!items.length) throw new FetchError('empty');
      if (req !== newsReq) return;
      const at = Date.now();
      L.writeCache(storage, key, items, at);
      newsError = '';
      renderNews(source, items, at);
    } catch (e) {
      if (req !== newsReq) return;
      newsError = errorText(e, source);
      if (newsShown && newsShown.source === source) renderNewsFoot();
      else setNewsStatus('뉴스를 불러오지 못했어요. ' + newsError, true);
    } finally {
      if (req === newsReq) {
        newsLoading = false;
        $('news-card').setAttribute('aria-busy', 'false');
        $('news-refresh').disabled = false;
      }
    }
  }

  function scoreText(source, n) {
    if (source === 'hn') return n.toLocaleString('ko-KR') + '점';
    if (source === 'github') return '★ ' + L.compactNumber(n);
    return '반응 ' + L.compactNumber(n);
  }

  function renderNews(source, items, at) {
    newsShown = { source, items, at };
    const now = Date.now();
    $('news-list').replaceChildren(...items.slice(0, NEWS_SHOWN).map((it) => {
      const href = settings.translateNews ? L.translatedUrl(it.url) : it.url;
      const meta = el('p', { class: 'news-meta' },
        el('span', { text: it.site }),
        el('span', { text: scoreText(source, it.score) }));
      if (it.discussUrl && it.comments !== null) {
        meta.append(el('a', { href: it.discussUrl, target: '_blank', rel: 'noopener noreferrer', text: '댓글 ' + it.comments.toLocaleString('ko-KR') }));
      }
      if (it.time) meta.append(el('span', { text: (source === 'github' ? '만든 지 ' : '') + L.timeAgo(it.time, now) }));
      return el('li', null,
        el('a', { class: 'news-title', href, target: '_blank', rel: 'noopener noreferrer', text: it.title }),
        it.desc ? el('p', { class: 'news-desc', text: it.desc }) : null,
        meta);
    }));
    $('news-status').hidden = true;
    renderNewsFoot();
  }

  function renderNewsFoot() {
    if (!newsShown) return;
    const src = L.NEWS_SOURCES[newsShown.source];
    const foot = $('news-foot');
    foot.replaceChildren(src.label + ' · ' + L.timeAgo(newsShown.at, Date.now()) + ' 받아 옴 · ',
      el('a', { href: src.home, target: '_blank', rel: 'noopener noreferrer', text: '더 보기' }));
    if (newsError) {
      foot.append(el('br'), el('strong', { text: '새로 받지 못했어요: ' + newsError }), ' ',
        el('button', { type: 'button', class: 'link-btn', text: '다시 시도', onclick: () => loadNews(true) }));
    }
  }

  $('news-refresh').addEventListener('click', () => loadNews(true));

  $('news-translate').addEventListener('change', (e) => {
    settings.translateNews = e.target.checked;
    saveSettings();
    if (newsShown) renderNews(newsShown.source, newsShown.items, newsShown.at);
  });

  function renderKoreanLinks() {
    const box = $('kr-links');
    box.replaceChildren();
    L.KOREAN_NEWS_LINKS.forEach((l) => {
      box.append(el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: l.name }));
    });
  }

  /* ───────────── 설정 ───────────── */

  function openSettings() {
    $('set-name').value = settings.name;
    $('set-hour12').checked = settings.hour12;
    $('set-seconds').checked = settings.showSeconds;
    $('set-engine').value = settings.engine;
    for (const r of document.querySelectorAll('input[name="theme"]')) r.checked = r.value === settings.theme;
    $('settings-dialog').showModal();
    $('set-name').focus();
  }
  $('settings-btn').addEventListener('click', openSettings);
  $('settings-x').addEventListener('click', () => $('settings-dialog').close());
  $('settings-form').addEventListener('submit', (e) => {
    e.preventDefault();
    $('settings-dialog').close();
  });
  $('set-name').addEventListener('input', (e) => {
    settings.name = e.target.value.trim().slice(0, 20);
    saveSettings();
    renderGreeting(new Date());
  });
  $('set-hour12').addEventListener('change', (e) => {
    settings.hour12 = e.target.checked;
    saveSettings();
    lastMinute = -1;
  });
  $('set-seconds').addEventListener('change', (e) => {
    settings.showSeconds = e.target.checked;
    saveSettings();
  });
  $('set-engine').addEventListener('change', (e) => setEngine(e.target.value));
  for (const r of document.querySelectorAll('input[name="theme"]')) {
    r.addEventListener('change', () => {
      settings.theme = r.value;
      saveSettings();
      applyTheme();
    });
  }
  $('set-shortcuts').addEventListener('click', () => {
    $('settings-dialog').close();
    openShortcutDialog();
  });
  $('set-reset').addEventListener('click', () => {
    // eslint-disable-next-line no-alert
    if (!window.confirm('할 일, 바로가기, 설정, 저장해 둔 날씨·뉴스를 모두 지웁니다. 되돌릴 수 없어요. 계속할까요?')) return;
    const keys = [];
    for (let i = 0; i < (storage.length || 0); i++) {
      const k = storage.key(i);
      if (k && k.startsWith('web01/')) keys.push(k);
    }
    keys.forEach((k) => storage.removeItem(k));
    window.location.reload();
  });

  /* ───────────── 다른 탭과 맞추기 ───────────── */

  window.addEventListener('storage', (e) => {
    if (e.key === KEYS.todos) {
      todos = L.sanitizeTodos(load(KEYS.todos), todayKey());
      editingId = null;
      renderTodos();
    } else if (e.key === KEYS.shortcuts) {
      shortcuts = L.sanitizeShortcuts(load(KEYS.shortcuts));
      renderShortcuts();
    } else if (e.key === KEYS.settings) {
      const prev = settings;
      settings = L.sanitizeSettings(load(KEYS.settings));
      applyTheme();
      renderEngines();
      renderTabs();
      $('news-translate').checked = settings.translateNews;
      lastMinute = -1;
      if (prev.location.lat !== settings.location.lat || prev.location.lon !== settings.location.lon) loadWeather(false);
      if (prev.newsSource !== settings.newsSource) loadNews(false);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      applyRollover(false);
      refreshIfStale();
    }
  });
  window.addEventListener('online', () => {
    if (weatherError) loadWeather(true);
    if (newsError) loadNews(true);
  });

  /* ───────────── 시작 ───────────── */

  applyTheme();
  renderEngines();
  renderShortcuts();
  renderClockFoot();
  renderKoreanLinks();
  renderTabs();
  $('news-translate').checked = settings.translateNews;
  renderTodos();
  applyRollover(false);
  // 날씨·뉴스를 먼저 시작해야 첫 tick의 '오래됐으면 다시 받기'가 같은 요청을 두 번 보내지 않습니다.
  loadWeather(false);
  loadNews(false);
  tick();
  if (storage.memory) showToast('이 브라우저 설정에서는 저장 공간을 쓸 수 없어, 창을 닫으면 할 일이 사라져요.');
})();
