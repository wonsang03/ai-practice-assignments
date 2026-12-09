/**
 * 할 일 데이터를 다루는 순수 함수 모음.
 *
 * DOM이나 저장소를 전혀 건드리지 않으므로 브라우저와 Node(테스트) 양쪽에서
 * 그대로 쓸 수 있습니다. 브라우저에서는 window.TodoTasks 로, Node에서는
 * require('./tasks.js') 로 불러옵니다.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TodoTasks = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MAX_TEXT = 200;
  const MAX_NOTE = 5000;
  const MAX_IMAGES = 10;

  const CATEGORIES = [
    { id: 'work', label: '업무', aliases: ['업무', 'work', '일'] },
    { id: 'personal', label: '개인', aliases: ['개인', 'personal', '생활'] },
    { id: 'study', label: '공부', aliases: ['공부', 'study', '학습', '과제'] },
  ];

  const SORTS = [
    { id: 'manual', label: '직접 정렬' },
    { id: 'created-desc', label: '최신순' },
    { id: 'created-asc', label: '오래된순' },
    { id: 'due', label: '마감일순' },
    { id: 'category', label: '카테고리순' },
  ];

  const REPEATS = [
    { id: 'none', label: '반복 안 함', aliases: [] },
    { id: 'daily', label: '매일', aliases: ['매일', 'daily'] },
    { id: 'weekly', label: '매주', aliases: ['매주', 'weekly'] },
    { id: 'monthly', label: '매월', aliases: ['매월', '매달', 'monthly'] },
  ];

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  const categoryIds = CATEGORIES.map((c) => c.id);
  const sortIds = SORTS.map((s) => s.id);
  const repeatIds = REPEATS.map((r) => r.id);

  // ---------------------------------------------------------------------------
  // 날짜 도우미
  // 날짜는 모두 '로컬' 기준 YYYY-MM-DD 문자열로 다룹니다. toISOString()은 UTC라서
  // 한국 시간 오전 0~9시에는 하루 전 날짜가 나오는 문제가 있어 쓰지 않습니다.
  // ---------------------------------------------------------------------------

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toDateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function isValidDateKey(key) {
    if (typeof key !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    return toDateKey(parseDateKey(key)) === key;
  }

  function addDays(date, days) {
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    next.setDate(next.getDate() + days);
    return next;
  }

  /** 두 날짜 키 사이의 일수 (b - a). 서머타임과 무관하게 정수로 나옵니다. */
  function daysBetween(aKey, bKey) {
    const a = parseDateKey(aKey);
    const b = parseDateKey(bKey);
    return Math.round((Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())
      - Date.UTC(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  }

  // ---------------------------------------------------------------------------
  // 빠른 입력 문법
  //   #업무 #개인 #공부 (#과제)                  카테고리
  //   @오늘 @내일 @모레 @금 @10/5 @2026-10-05   마감일
  //   @10/3~10/7  @오늘~금                       기간 (시작일~마감일)
  // 토큰은 공백으로 구분된 단어 전체가 일치할 때만 인식합니다. 그래서
  // "메일@회사"나 "C#" 같은 일반 문장은 건드리지 않습니다.
  // ---------------------------------------------------------------------------

  function findCategory(word) {
    const w = word.toLowerCase();
    return CATEGORIES.find((c) => c.aliases.includes(w))?.id ?? null;
  }

  function parseDateToken(word, now) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const relative = { '오늘': 0, today: 0, '내일': 1, tomorrow: 1, '모레': 2 };
    const lower = word.toLowerCase();
    if (lower in relative) return toDateKey(addDays(today, relative[lower]));

    // 요일: '금' 또는 '금요일' → 오늘 포함 가장 가까운 그 요일
    const weekday = word.replace(/요일$/, '');
    const wIndex = WEEKDAYS.indexOf(weekday);
    if (weekday.length === 1 && wIndex >= 0) {
      return toDateKey(addDays(today, (wIndex - today.getDay() + 7) % 7));
    }

    if (isValidDateKey(word)) return word;

    // 10/5, 10-5, 10.5 → 올해 날짜, 이미 지났으면 내년
    const md = word.match(/^(\d{1,2})[/.-](\d{1,2})$/);
    if (md) {
      const month = Number(md[1]);
      const day = Number(md[2]);
      let candidate = new Date(today.getFullYear(), month - 1, day);
      if (candidate.getMonth() !== month - 1) return null;
      if (candidate < today) candidate = new Date(today.getFullYear() + 1, month - 1, day);
      return toDateKey(candidate);
    }
    return null;
  }

  /** '10/3~10/7' 같은 기간. 순서가 뒤집혀 있으면 바로잡습니다. */
  function parseRangeToken(word, now) {
    const parts = word.split('~');
    if (parts.length !== 2) return null;
    const a = parseDateToken(parts[0], now);
    const b = parseDateToken(parts[1], now);
    if (!a || !b) return null;
    return a <= b ? { start: a, due: b } : { start: b, due: a };
  }

  /**
   * 입력 문자열에서 빠른 입력 토큰을 찾아 떼어 냅니다.
   * @returns {{text: string, category: string|null, start: string|null, due: string|null}}
   */
  function parseQuickAdd(input, now = new Date()) {
    const result = { text: '', category: null, start: null, due: null, repeat: null };
    const kept = [];
    for (const token of String(input).split(/\s+/).filter(Boolean)) {
      if (token.length > 1 && token[0] === '#') {
        const category = findCategory(token.slice(1));
        if (category) { result.category = category; continue; }
      }
      if (token.length > 1 && token[0] === '!') {
        const repeat = REPEATS.find((r) => r.aliases.includes(token.slice(1).toLowerCase()));
        if (repeat) { result.repeat = repeat.id; continue; }
      }
      if (token.length > 1 && token[0] === '@') {
        const range = parseRangeToken(token.slice(1), now);
        if (range) { result.start = range.start; result.due = range.due; continue; }
        const due = parseDateToken(token.slice(1), now);
        if (due) { result.due = due; result.start = null; continue; }
      }
      kept.push(token);
    }
    result.text = kept.join(' ');
    return result;
  }

  // ---------------------------------------------------------------------------
  // 할 일 생성 / 정리
  // ---------------------------------------------------------------------------

  function makeId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function cleanText(text) {
    return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  }

  /** 메모는 줄바꿈을 살리고, 끝의 공백과 3줄 넘게 이어진 빈 줄만 정리합니다. */
  function cleanNote(note) {
    return String(note ?? '')
      .replace(/\r\n?/g, '\n')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim()
      .slice(0, MAX_NOTE);
  }

  function cleanImages(images) {
    if (!Array.isArray(images)) return [];
    const ids = images.filter((id) => typeof id === 'string' && /^[\w-]{1,64}$/.test(id));
    return [...new Set(ids)].slice(0, MAX_IMAGES);
  }

  /** 시작일·마감일을 검사하고, 시작일이 마감일보다 늦으면 서로 바꿉니다. */
  function cleanPeriod(start, due) {
    const s = isValidDateKey(start) ? start : null;
    const d = isValidDateKey(due) ? due : null;
    if (s && d && s > d) return { start: d, due: s };
    return { start: s, due: d };
  }

  /** 반복은 날짜(시작일이나 마감일)가 있어야 의미가 있어서, 날짜가 없으면 'none'으로 돌립니다. */
  function cleanRepeat(repeat, period) {
    if (!repeatIds.includes(repeat)) return 'none';
    return period.start || period.due ? repeat : 'none';
  }

  function createTask({ text, category = 'work', start = null, due = null, repeat = 'none', note = '', images = [], order = 0 }, now = new Date()) {
    const iso = now.toISOString();
    const period = cleanPeriod(start, due);
    return {
      id: makeId(),
      text: cleanText(text),
      category: categoryIds.includes(category) ? category : 'work',
      ...period,
      repeat: cleanRepeat(repeat, period),
      note: cleanNote(note),
      images: cleanImages(images),
      completed: false,
      createdAt: iso,
      updatedAt: iso,
      completedAt: null,
      order,
    };
  }

  function isIsoDate(value) {
    return typeof value === 'string' && !Number.isNaN(Date.parse(value));
  }

  /**
   * 외부(가져오기 파일, 오래된 저장 데이터)에서 들어온 값을 안전한 할 일 객체로 바꿉니다.
   * 쓸 수 없는 값이면 null. 강의 버전 앱이 내보낸 JSON 형식도 그대로 받아들입니다.
   */
  function normalizeTask(raw, fallbackOrder = 0, now = new Date()) {
    if (!raw || typeof raw !== 'object') return null;
    const text = cleanText(raw.text ?? raw.title);
    if (!text) return null;
    const createdAt = isIsoDate(raw.createdAt) ? new Date(raw.createdAt).toISOString() : now.toISOString();
    const completed = Boolean(raw.completed);
    let completedAt = null;
    if (completed) completedAt = isIsoDate(raw.completedAt) ? new Date(raw.completedAt).toISOString() : createdAt;
    const period = cleanPeriod(raw.start, raw.due);
    return {
      id: typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : makeId(),
      text,
      category: categoryIds.includes(raw.category) ? raw.category : 'work',
      ...period,
      repeat: cleanRepeat(raw.repeat, period),
      note: cleanNote(raw.note),
      images: cleanImages(raw.images),
      completed,
      createdAt,
      updatedAt: isIsoDate(raw.updatedAt) ? new Date(raw.updatedAt).toISOString() : createdAt,
      completedAt,
      order: Number.isFinite(raw.order) ? raw.order : fallbackOrder,
    };
  }

  // ---------------------------------------------------------------------------
  // 반복 일정
  // ---------------------------------------------------------------------------

  /** 날짜를 반복 주기만큼 미룹니다. 매월은 같은 날짜로, 그 달에 없으면(31일 등) 말일로 맞춥니다. */
  function shiftDate(key, repeat) {
    const d = parseDateKey(key);
    if (repeat === 'daily') return toDateKey(addDays(d, 1));
    if (repeat === 'weekly') return toDateKey(addDays(d, 7));
    if (repeat === 'monthly') {
      const lastDay = new Date(d.getFullYear(), d.getMonth() + 2, 0).getDate();
      return toDateKey(new Date(d.getFullYear(), d.getMonth() + 1, Math.min(d.getDate(), lastDay)));
    }
    return key;
  }

  /**
   * 반복 일정을 완료했을 때 이어질 다음 일정. 반복이 아니거나 날짜가 없으면 null.
   * 기간(시작~마감 길이)은 그대로 유지하고, 사진은 가져가지 않습니다(같은 사진을 두 할 일이 나눠 쓰면 지울 때 꼬입니다).
   * existing에 같은 다음 일정이 이미 있으면 null이라서, 완료 체크를 껐다 켜도 중복으로 생기지 않습니다.
   */
  function nextOccurrence(task, existing = [], now = new Date()) {
    if (!task.repeat || task.repeat === 'none') return null;
    if (!task.start && !task.due) return null;
    const start = task.start ? shiftDate(task.start, task.repeat) : null;
    const due = task.due ? shiftDate(task.due, task.repeat) : null;
    const dup = existing.some((t) => !t.completed && t.id !== task.id && t.text === task.text
      && t.category === task.category && t.start === start && t.due === due);
    if (dup) return null;
    return createTask({ text: task.text, category: task.category, start, due, repeat: task.repeat, note: task.note, order: task.order }, now);
  }

  // ---------------------------------------------------------------------------
  // 캘린더 파일(.ics) 내보내기: 구글 캘린더·애플 캘린더·아웃룩에서 가져올 수 있습니다.
  // ---------------------------------------------------------------------------

  function icsEscape(text) {
    return String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  }

  /** RFC 5545: 한 줄은 75바이트까지. 넘으면 CRLF+공백으로 이어 씁니다(한글이 중간에 잘리지 않게 글자 단위로). */
  function icsFold(line) {
    const out = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
      const size = new TextEncoder().encode(ch).length;
      const limit = out.length === 0 ? 75 : 74;
      if (bytes + size > limit) { out.push(cur); cur = ''; bytes = 0; }
      cur += ch;
      bytes += size;
    }
    out.push(cur);
    return out.join('\r\n ');
  }

  function icsDate(key) {
    return key.replace(/-/g, '');
  }

  /** 아직 끝나지 않은 일정 중 날짜가 있는 것만 종일 일정으로 만듭니다. */
  function toICS(tasks, now = new Date()) {
    const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//My Tasks//KO', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:My Tasks'];
    let count = 0;
    for (const task of tasks) {
      if (task.completed || (!task.start && !task.due)) continue;
      const { start, end } = taskSpan(task);
      const category = CATEGORIES.find((c) => c.id === task.category);
      lines.push('BEGIN:VEVENT', `UID:${task.id}@my-tasks`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${icsDate(start)}`,
        `DTEND;VALUE=DATE:${icsDate(toDateKey(addDays(parseDateKey(end), 1)))}`,
        `SUMMARY:${icsEscape(task.text)}`,
        `CATEGORIES:${icsEscape(category.label)}`);
      if (task.note) lines.push(`DESCRIPTION:${icsEscape(task.note)}`);
      lines.push('END:VEVENT');
      count++;
    }
    lines.push('END:VCALENDAR');
    return { text: lines.map(icsFold).join('\r\n') + '\r\n', count };
  }

  /** id가 겹치면 뒤에 오는 항목에 새 id를 줍니다. */
  function dedupeIds(tasks) {
    const seen = new Set();
    return tasks.map((t) => {
      if (!seen.has(t.id)) { seen.add(t.id); return t; }
      const copy = { ...t, id: makeId() };
      seen.add(copy.id);
      return copy;
    });
  }

  // ---------------------------------------------------------------------------
  // 목록 계산: 필터, 정렬, 순서 바꾸기
  // ---------------------------------------------------------------------------

  function matchesFilter(task, { category = 'all', query = '' } = {}) {
    if (category !== 'all' && task.category !== category) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const label = CATEGORIES.find((c) => c.id === task.category)?.label ?? '';
    return task.text.toLowerCase().includes(q)
      || (task.note ?? '').toLowerCase().includes(q)
      || label.includes(q);
  }

  function byCreatedDesc(a, b) {
    return b.createdAt.localeCompare(a.createdAt);
  }

  const comparators = {
    manual: (a, b) => a.order - b.order || byCreatedDesc(a, b),
    'created-desc': byCreatedDesc,
    'created-asc': (a, b) => a.createdAt.localeCompare(b.createdAt),
    due: (a, b) => {
      if (a.due && b.due) return a.due.localeCompare(b.due) || a.order - b.order;
      if (a.due) return -1;
      if (b.due) return 1;
      return a.order - b.order;
    },
    category: (a, b) => categoryIds.indexOf(a.category) - categoryIds.indexOf(b.category)
      || a.order - b.order,
  };

  function sortTasks(tasks, sort) {
    return [...tasks].sort(comparators[sort] ?? comparators.manual);
  }

  /**
   * 화면에 보일 목록. 진행 중인 일과 완료된 일을 나눠서 돌려줍니다.
   * 완료된 일은 정렬 기준과 상관없이 최근에 완료한 순서입니다.
   */
  function visibleLists(tasks, { category = 'all', query = '', sort = 'manual' } = {}) {
    const filtered = tasks.filter((t) => matchesFilter(t, { category, query }));
    const active = sortTasks(filtered.filter((t) => !t.completed), sort);
    const done = filtered
      .filter((t) => t.completed)
      .sort((a, b) => (b.completedAt ?? '').localeCompare(a.completedAt ?? ''));
    return { active, done };
  }

  /** 맨 위에 넣을 새 항목의 order 값 */
  function topOrder(tasks) {
    return tasks.length ? Math.min(...tasks.map((t) => t.order)) - 1 : 0;
  }

  /**
   * 필터가 걸린 상태에서 드래그로 순서를 바꿨을 때, 화면에 보이던 항목들끼리만
   * order 값을 맞바꿔서 숨겨진 항목의 위치는 그대로 둡니다.
   * @param {object[]} tasks 전체 목록
   * @param {string[]} newVisibleIds 드래그 후 화면에 보이는 순서대로의 id
   */
  function applyVisibleOrder(tasks, newVisibleIds) {
    const visible = new Set(newVisibleIds);
    const slots = tasks
      .filter((t) => visible.has(t.id))
      .map((t) => t.order)
      .sort((a, b) => a - b);
    const nextOrder = new Map(newVisibleIds.map((id, i) => [id, slots[i]]));
    return tasks.map((t) => (nextOrder.has(t.id) ? { ...t, order: nextOrder.get(t.id) } : t));
  }

  /** order 값을 0,1,2… 로 다시 매깁니다(값이 계속 작아지는 것을 막기 위해). */
  function compactOrder(tasks) {
    const ranked = [...tasks].sort(comparators.manual);
    const orderOf = new Map(ranked.map((t, i) => [t.id, i]));
    return tasks.map((t) => ({ ...t, order: orderOf.get(t.id) }));
  }

  // ---------------------------------------------------------------------------
  // 달력
  // ---------------------------------------------------------------------------

  /**
   * 달력에 그릴 기간. 시작일이 없으면 등록한 날부터, 마감일이 없으면 시작한 그날 하루입니다.
   * 등록한 날보다 마감일이 이르면(지난 일을 나중에 적은 경우) 마감일 하루로 봅니다.
   */
  function taskSpan(task) {
    let start = task.start ?? toDateKey(new Date(task.createdAt));
    const end = task.due ?? start;
    if (start > end) start = end;
    return { start, end };
  }

  /** 그 달을 덮는 주(일요일 시작) 목록. 각 주는 날짜 키 7개입니다. */
  function monthWeeks(year, month) {
    const first = new Date(year, month, 1);
    const last = new Date(year, month + 1, 0);
    let cursor = addDays(first, -first.getDay());
    const end = addDays(last, 6 - last.getDay());
    const weeks = [];
    while (cursor <= end) {
      const week = [];
      for (let i = 0; i < 7; i += 1) {
        week.push(toDateKey(cursor));
        cursor = addDays(cursor, 1);
      }
      weeks.push(week);
    }
    return weeks;
  }

  /**
   * 한 주 안에서 할 일 막대를 줄(lane)에 배치합니다. 겹치지 않으면 같은 줄을 씁니다.
   * 여러 날에 걸친 일(과제 기간 등)을 먼저 배치해서 하루짜리 일에 밀려 가려지지 않게 합니다.
   * @returns {{segments: object[], overflow: number[], lanes: number}}
   *   segments: 보이는 막대 {task, startCol, endCol, lane, continuesBefore, continuesAfter}
   *   overflow: 요일별로 자리가 없어 숨긴 개수
   */
  function layoutWeek(weekKeys, tasks, maxLanes = 3) {
    const first = weekKeys[0];
    const last = weekKeys[weekKeys.length - 1];
    const items = [];
    for (const task of tasks) {
      const span = taskSpan(task);
      if (span.end < first || span.start > last) continue;
      const startCol = span.start < first ? 0 : daysBetween(first, span.start);
      const endCol = span.end > last ? weekKeys.length - 1 : daysBetween(first, span.end);
      items.push({
        task,
        startCol,
        endCol,
        multiDay: span.start !== span.end,
        continuesBefore: span.start < first,
        continuesAfter: span.end > last,
      });
    }
    items.sort((a, b) => Number(b.multiDay) - Number(a.multiDay)
      || Number(a.task.completed) - Number(b.task.completed)
      || a.startCol - b.startCol
      || (b.endCol - b.startCol) - (a.endCol - a.startCol)
      || a.task.order - b.task.order);

    // 줄마다 요일별로 차 있는지 기억해서, 중간에 빈 칸이 있으면 그 자리에 넣습니다.
    const lanes = [];
    const segments = [];
    const overflow = new Array(weekKeys.length).fill(0);
    const fits = (used, item) => {
      for (let c = item.startCol; c <= item.endCol; c += 1) if (used[c]) return false;
      return true;
    };
    for (const item of items) {
      let lane = lanes.findIndex((used) => fits(used, item));
      if (lane === -1) { lane = lanes.length; lanes.push(new Array(weekKeys.length).fill(false)); }
      for (let c = item.startCol; c <= item.endCol; c += 1) lanes[lane][c] = true;
      if (lane < maxLanes) segments.push({ ...item, lane });
      else for (let c = item.startCol; c <= item.endCol; c += 1) overflow[c] += 1;
    }
    return { segments, overflow, lanes: Math.min(lanes.length, maxLanes) };
  }

  /** 그날에 걸쳐 있는 할 일 (진행 중 먼저, 마감 빠른 순) */
  function tasksOnDay(tasks, dayKey) {
    return tasks
      .filter((t) => {
        const span = taskSpan(t);
        return span.start <= dayKey && dayKey <= span.end;
      })
      .sort((a, b) => Number(a.completed) - Number(b.completed)
        || taskSpan(a).end.localeCompare(taskSpan(b).end)
        || a.order - b.order);
  }

  // ---------------------------------------------------------------------------
  // 통계
  // ---------------------------------------------------------------------------

  function lastNDays(history, todayKey, n = 7) {
    const today = parseDateKey(todayKey);
    const days = [];
    for (let i = n - 1; i >= 0; i -= 1) {
      const date = addDays(today, -i);
      const key = toDateKey(date);
      days.push({ key, weekday: WEEKDAYS[date.getDay()], count: history[key] ?? 0, isToday: i === 0 });
    }
    return days;
  }

  function computeStats(tasks, history, todayKey) {
    const total = tasks.length;
    const done = tasks.filter((t) => t.completed).length;
    const byCategory = CATEGORIES.map((c) => {
      const inCat = tasks.filter((t) => t.category === c.id);
      return { id: c.id, label: c.label, total: inCat.length, done: inCat.filter((t) => t.completed).length };
    });
    return {
      total,
      done,
      remaining: total - done,
      percent: total ? Math.round((done / total) * 100) : 0,
      addedToday: tasks.filter((t) => toDateKey(new Date(t.createdAt)) === todayKey).length,
      doneToday: history[todayKey] ?? 0,
      overdue: tasks.filter((t) => !t.completed && t.due && t.due < todayKey).length,
      dueToday: tasks.filter((t) => !t.completed && t.due === todayKey).length,
      byCategory,
      week: lastNDays(history, todayKey, 7),
    };
  }

  /** 완료 기록 갱신: 완료하면 +1, 완료를 취소하면 그 일을 완료했던 날짜에서 -1 */
  function recordCompletion(history, dayKey, delta) {
    const next = { ...history };
    const value = Math.max(0, (next[dayKey] ?? 0) + delta);
    if (value) next[dayKey] = value;
    else delete next[dayKey];
    return next;
  }

  /** 오래된 기록 정리 (기본 90일 보관) */
  function pruneHistory(history, todayKey, keepDays = 90) {
    const next = {};
    for (const [key, value] of Object.entries(history ?? {})) {
      if (!isValidDateKey(key) || !(Number.isFinite(value) && value > 0)) continue;
      const age = daysBetween(key, todayKey);
      if (age >= 0 && age < keepDays) next[key] = Math.floor(value);
    }
    return next;
  }

  // ---------------------------------------------------------------------------
  // 키워드 자동 분류 (05강)
  //
  // 할 일 제목에 들어 있는 단어로 업무·개인·공부 중 어디에 가까운지 점수를 매깁니다.
  //  - 한국어는 조사·복합어가 붙으므로("회의를", "회의록", "시험공부") 단어 속 일부로도 찾습니다.
  //  - 그래서 생기는 오탐("업데이트" 속 '데이트', "스마트폰" 속 '마트', "공부방 청소" 속 '공부')은
  //    더 긴 단어가 먼저 자리를 차지하는 방식으로 막습니다. 가중치 0인 '가림' 단어가 그 역할입니다.
  //  - 여러 카테고리가 섞이면 한국어 특성상 끝에 오는 단어(중심어)에 조금 더 무게를 줍니다
  //    ("회사 동료 생일 선물" → 선물).
  //  - 확신(0~1) = 1등 점수 비율 × 근거의 세기. 확신이 기준보다 낮으면 추천하지 않습니다.
  //  - 사용자가 추가한 '내 키워드'는 기본 단어보다 먼저 찾고 훨씬 큰 가중치를 줍니다.
  // ---------------------------------------------------------------------------

  const CLASSIFY_MODES = [
    { id: 'suggest', label: '추천만' },
    { id: 'auto', label: '바로 적용' },
  ];
  const classifyModeIds = CLASSIFY_MODES.map((m) => m.id);
  const CLASSIFY_THRESHOLD = { min: 30, max: 95, step: 5, value: 60 };
  const MAX_KEYWORD = 20;
  const MAX_CUSTOM_KEYWORDS = 100;
  const USER_WEIGHT = 6; // 내 키워드: 기본 단어 두 개를 이길 만큼
  const FULL_SCORE = 3; // 이 점수 이상이면 근거가 충분하다고 봅니다
  const HEAD_BONUS = 1; // 여러 카테고리가 섞였을 때 맨 끝 단어에 더하는 점수

  // 가중치 3: 거의 확실한 단어 · 2: 대체로 그 카테고리 · 1: 약한 힌트(혼자서는 추천하지 않음)
  // 띄어쓰기가 있는 단어는 붙여 써도 찾습니다('장 보기' = '장보기').
  const KEYWORDS = {
    work: {
      3: '회의, 미팅, 업무, 회사, 출근, 출장, 외근, 야근, 근무, 재택, 결재, 기안, 품의, 거래처, 클라이언트, 고객사, '
        + '협력사, 견적, 발주, 납품, 매출, 기획서, 제안서, 보고서, 주간 보고, 월간 보고, 업무 보고, 결과 보고, '
        + '중간 보고, 인수인계, 회식, 사내, 팀장, 부장, 과장님, 대리님, 차장님, 이사님, 이사회, 대표님, 사무실, '
        + '세금계산서, 공문, 연봉 협상, 휴가 신청, 연차 신청, 업무 메일, 사업 계획, kpi, okr, meeting',
      2: '퇴근, 메일, 회신, 동료, 상사, 고객, 계약, 실적, 정산, 프로젝트, 엑셀, 프레젠테이션, ppt, 세미나, 워크숍, '
        + '워크샵, 컨퍼런스, 배포, 코드 리뷰, 서버, 마케팅, 영업, 예산, 결산, 부서, 면접, 채용, 입사, 인보이스, '
        + '출고, 입고, 협업, 브리핑, 개선 과제, 추진 과제, 해결 과제, email, report, invoice',
      1: '스케줄, 서류, 문서, 발표, 개발, 코딩, 일정 조율',
    },
    personal: {
      3: '영화, 드라마, 넷플릭스, 콘서트, 공연, 전시회, 뮤지컬, 운동, 헬스, 요가, 필라테스, 조깅, 등산, 병원, '
        + '치과, 안과, 피부과, 한의원, 건강검진, 진료, 약국, 약 먹기, 약 타기, 장 보기, 마트, 생일, 기념일, '
        + '데이트, 가족, 부모님, 엄마, 아빠, 할머니, 할아버지, 청소, 빨래, 설거지, 분리수거, 집안일, 미용실, '
        + '네일, 여행, 캠핑, 택배, 반품, 공과금, 관리비, 월세, 카드값, 은행 업무, 반려견, 강아지, 고양이, '
        + '동물병원, 결혼식, 돌잔치, 장례식, 소개팅, gym, movie, netflix',
      2: '약속, 선물, 쇼핑, 예매, 휴가, 주말, 은행, 세탁소, 게임, 독서, 책 읽기, 일기, 친구, 동창, 수영, '
        + '자전거, 이사, 요리, 레시피, 맛집, 카페, 다이어트, 영양제, 보험, 적금, 가계부, 세차, 주유, 유튜브, '
        + '러닝, 산책, 동생, 언니, 오빠, 누나, 고객센터, 미용, 머리 자르기, 취미',
      1: '예약, 모임, 주문, 구매, 사기, 연락, 안부, 휴식, 낮잠',
    },
    study: {
      3: '공부, 과제, 숙제, 시험, 중간고사, 기말고사, 모의고사, 퀴즈, 강의, 수업, 인강, 레포트, 리포트, 복습, '
        + '예습, 논문, 학점, 수강 신청, 교수님, 스터디, 팀플, 토익, 토플, 텝스, 오픽, 자격증, 정처기, 수능, '
        + '문제집, 기출, 영단어, 개강, 종강, 휴강, 독서실, 자료구조, 전공, 독후감, 이러닝, 수행평가, '
        + 'homework, assignment, exam, quiz, lecture',
      2: '학교, 학원, 과외, 실습, 실험, 알고리즘, 도서관, 단어, 암기, 필기, 노트 정리, 수학, 영어, 국어, 과학, '
        + '물리, 화학, 생물, 한국사, 코딩 테스트, 코테, 프로그래밍, 머신러닝, 딥러닝, 졸업, 장학금, 등록금, '
        + '조교, 학습, 연습 문제, 문제 풀이, 강좌, 교양, 학기, 성적, 출석',
      1: '발표, 공모전, 자료 조사',
    },
    // 가림 단어: 다른 단어 속에 키워드가 우연히 들어 있는 경우. 자리만 차지하고 점수는 없습니다.
    none: {
      0: '공부방, 시험 삼아, 회의적, 협회, 청소년, 스마트, 헬스케어, 업데이트, 썸네일',
    },
  };

  function defaultClassify() {
    return {
      enabled: true,
      mode: 'suggest', // 'suggest' 추천만 | 'auto' 바로 적용
      threshold: CLASSIFY_THRESHOLD.value, // 확신 기준(%)
      learn: true, // '그대로'를 고르면 근거 단어를 내 키워드로 기억
      custom: Object.fromEntries(categoryIds.map((id) => [id, []])),
    };
  }

  /** 띄어쓰기·대소문자와 상관없이 같은 단어인지 비교하는 열쇠 */
  function keywordKey(word) {
    return String(word).normalize('NFC').replace(/\s+/g, '').toLowerCase();
  }

  /** 사용자가 입력한 키워드 정리. 쓸 수 없으면 null */
  function cleanKeyword(word) {
    if (typeof word !== 'string') return null;
    const w = word.normalize('NFC').trim().replace(/^#+/, '').replace(/\s+/g, ' ').trim().toLowerCase();
    if (!w || w.length > MAX_KEYWORD || /[\u0000-\u001f]/.test(w)) return null;
    return w;
  }

  function clampThreshold(value) {
    const { min, max, step } = CLASSIFY_THRESHOLD;
    return Math.min(max, Math.max(min, Math.round(value / step) * step));
  }

  /** 저장된 값·가져온 파일의 분류 설정을 검사합니다. 없거나 틀린 값은 기본값. */
  function normalizeClassify(raw) {
    const out = defaultClassify();
    if (!raw || typeof raw !== 'object') return out;
    if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
    if (classifyModeIds.includes(raw.mode)) out.mode = raw.mode;
    if (Number.isFinite(raw.threshold)) out.threshold = clampThreshold(raw.threshold);
    if (typeof raw.learn === 'boolean') out.learn = raw.learn;
    const seen = new Set(); // 한 단어는 한 카테고리에만
    for (const id of categoryIds) {
      const list = raw.custom && Array.isArray(raw.custom[id]) ? raw.custom[id] : [];
      for (const item of list) {
        const w = cleanKeyword(item);
        if (!w || seen.has(keywordKey(w))) continue;
        if (out.custom[id].length >= MAX_CUSTOM_KEYWORDS) break;
        seen.add(keywordKey(w));
        out.custom[id].push(w);
      }
    }
    return out;
  }

  function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  const ASCII_WORD = /^[a-z0-9 ]+$/;
  const isAsciiAlnum = (ch) => Boolean(ch) && /[a-z0-9]/.test(ch);

  /**
   * 키워드 목록으로 찾기 도구를 만듭니다. 긴 단어를 앞에 둔 하나의 정규식이라
   * 같은 자리에서는 가장 긴 단어가 먼저 걸리고, 걸린 글자는 다시 세지 않습니다.
   * @param {{word: string, category: string|null, weight: number, user?: boolean}[]} list
   */
  function buildMatcher(list) {
    const entries = new Map(); // 열쇠 → { word, ascii, hits: [{category, weight, user}] }
    for (const item of list) {
      const key = keywordKey(item.word);
      if (!key) continue;
      let entry = entries.get(key);
      if (!entry) {
        entry = { key, word: item.word, ascii: ASCII_WORD.test(item.word), hits: [] };
        entries.set(key, entry);
      }
      const same = entry.hits.find((h) => h.category === item.category);
      if (same) same.weight = Math.max(same.weight, item.weight);
      else entry.hits.push({ category: item.category, weight: item.weight, user: Boolean(item.user) });
    }
    const sorted = [...entries.values()].sort((a, b) => b.key.length - a.key.length);
    const source = sorted
      .map((e) => e.word.toLowerCase().split(' ').filter(Boolean).map(escapeRegExp).join('\\s?'))
      .join('|');
    return { entries, re: source ? new RegExp(source, 'g') : null };
  }

  /** 글에서 키워드가 걸린 자리 목록 */
  function scanText(text, matcher) {
    const found = [];
    if (!matcher.re) return found;
    for (const m of text.matchAll(matcher.re)) {
      const entry = matcher.entries.get(keywordKey(m[0]));
      if (!entry) continue;
      const start = m.index;
      const end = start + m[0].length;
      // 영어 단어는 다른 영어 단어 속에서 걸리지 않게 합니다(exam ↔ example).
      if (entry.ascii && (isAsciiAlnum(text[start - 1]) || isAsciiAlnum(text[end]))) continue;
      found.push({ entry, start, end });
    }
    return found;
  }

  let builtinMatcher = null;
  function getBuiltinMatcher() {
    if (!builtinMatcher) {
      const list = [];
      for (const [category, groups] of Object.entries(KEYWORDS)) {
        for (const [weight, words] of Object.entries(groups)) {
          for (const word of words.split(',')) {
            const w = word.trim();
            if (w) list.push({ word: w, category: category === 'none' ? null : category, weight: Number(weight) });
          }
        }
      }
      builtinMatcher = buildMatcher(list);
    }
    return builtinMatcher;
  }

  /** 화면에 보여 줄 기본 키워드 (가림 단어 제외, 가중치 높은 순) */
  function builtinKeywords() {
    const out = Object.fromEntries(categoryIds.map((id) => [id, []]));
    for (const id of categoryIds) {
      const groups = KEYWORDS[id];
      for (const weight of Object.keys(groups).sort((a, b) => b - a)) {
        for (const word of groups[weight].split(',')) {
          if (word.trim()) out[id].push({ word: word.trim(), weight: Number(weight) });
        }
      }
    }
    return out;
  }

  let userMatcherCache = { key: null, matcher: null };
  function getUserMatcher(custom) {
    const key = categoryIds.map((id) => (custom && Array.isArray(custom[id]) ? custom[id].join('\u0001') : '')).join('\u0002');
    if (userMatcherCache.key !== key) {
      const list = [];
      for (const id of categoryIds) {
        for (const word of (custom && custom[id]) || []) {
          const w = cleanKeyword(word);
          if (w) list.push({ word: w, category: id, weight: USER_WEIGHT, user: true });
        }
      }
      userMatcherCache = { key, matcher: buildMatcher(list) };
    }
    return userMatcherCache.matcher;
  }

  /**
   * 할 일 제목을 분류합니다. 확신이 낮아도 1등 카테고리를 돌려주므로,
   * 추천할지는 suggestCategory()처럼 확신 기준과 비교해서 정합니다.
   * @returns {{category: string|null, confidence: number, scores: object, evidence: string[]}}
   *   category: 1등 카테고리(동점이거나 단서가 없으면 null)
   *   confidence: 0~1 (소수 둘째 자리)
   *   evidence: 1등 카테고리의 근거가 된 단어 (나온 순서, 최대 3개)
   */
  function classifyText(text, classify) {
    const scores = Object.fromEntries(categoryIds.map((id) => [id, 0]));
    const empty = { category: null, confidence: 0, scores, evidence: [] };
    const norm = String(text ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!norm) return empty;

    // 1) 내 키워드를 먼저 찾고, 그 글자는 가려서 기본 단어가 겹쳐 세지 않게 합니다.
    const userHits = scanText(norm, getUserMatcher(classify && classify.custom));
    let masked = norm;
    if (userHits.length) {
      // matchAll의 위치는 UTF-16 단위라서 같은 단위(split(''))로 잘라 가립니다(이모지가 섞여도 위치가 맞음).
      const chars = norm.split('');
      for (const h of userHits) for (let i = h.start; i < h.end; i += 1) chars[i] = '\u0000';
      masked = chars.join('');
    }
    const hits = userHits.concat(scanText(masked, getBuiltinMatcher())).sort((a, b) => a.start - b.start);

    const counted = hits.filter((h) => h.entry.hits.some((x) => x.category && x.weight > 0));
    for (const h of counted) {
      for (const x of h.entry.hits) if (x.category && x.weight > 0) scores[x.category] += x.weight;
    }
    const raw = { ...scores };
    const active = categoryIds.filter((id) => scores[id] > 0);
    if (!active.length) return empty;

    // 2) 여러 카테고리가 섞였으면 맨 끝 단어(중심어)에 점수를 조금 더 줍니다.
    if (active.length >= 2) {
      const last = counted.reduce((a, b) => (b.end >= a.end ? b : a));
      for (const x of last.entry.hits) if (x.category && x.weight > 0) scores[x.category] += HEAD_BONUS;
    }

    const ranked = [...categoryIds].sort((a, b) => scores[b] - scores[a]);
    const total = categoryIds.reduce((sum, id) => sum + scores[id], 0);
    const best = ranked[0];
    const share = scores[best] / total;
    if (scores[best] === scores[ranked[1]]) {
      return { category: null, confidence: Math.round(share * 100) / 100, scores, evidence: [] };
    }
    const strength = Math.min(1, raw[best] / FULL_SCORE);
    const evidence = [];
    for (const h of counted) {
      if (!h.entry.hits.some((x) => x.category === best && x.weight > 0)) continue;
      if (!evidence.includes(h.entry.word)) evidence.push(h.entry.word);
    }
    return {
      category: best,
      confidence: Math.round(share * strength * 100) / 100,
      scores,
      evidence: evidence.slice(0, 3),
    };
  }

  /**
   * 고른 카테고리와 다른 카테고리를 추천할 만큼 확신하면 추천 내용을, 아니면 null.
   * 켜기/끄기는 부르는 쪽에서 확인합니다(재분류는 꺼져 있어도 쓸 수 있게).
   */
  function suggestCategory(text, chosen, classify) {
    const settings = classify || defaultClassify();
    const result = classifyText(text, settings);
    if (!result.category || result.category === chosen) return null;
    if (Math.round(result.confidence * 100) < settings.threshold) return null;
    return { category: result.category, confidence: result.confidence, evidence: result.evidence };
  }

  /**
   * 자동 재분류 미리 보기: 카테고리를 바꾸면 좋을 할 일 목록.
   * @returns {{id, text, from, to, confidence, evidence, completed}[]}
   */
  function planReclassify(tasks, classify, { includeDone = false } = {}) {
    const out = [];
    for (const task of tasks) {
      if (task.completed && !includeDone) continue;
      const s = suggestCategory(task.text, task.category, classify);
      if (s) out.push({ id: task.id, text: task.text, from: task.category, to: s.category, confidence: s.confidence, evidence: s.evidence, completed: task.completed });
    }
    return out;
  }

  /** 고른 항목의 카테고리를 바꿉니다. changes: [{id, to}] */
  function applyCategoryChanges(tasks, changes, now = new Date()) {
    const target = new Map(changes.filter((c) => categoryIds.includes(c.to)).map((c) => [c.id, c.to]));
    const iso = now.toISOString();
    return tasks.map((t) => (target.has(t.id) && t.category !== target.get(t.id)
      ? { ...t, category: target.get(t.id), updatedAt: iso }
      : t));
  }

  /**
   * 내 키워드 추가. 다른 카테고리에 있던 같은 단어는 옮깁니다.
   * @returns {{classify: object, status: 'added'|'moved'|'exists'|'invalid'|'full', word?: string, movedFrom?: string}}
   */
  function addKeyword(classify, word, category) {
    const w = cleanKeyword(word);
    if (!w || !categoryIds.includes(category)) return { classify, status: 'invalid' };
    const key = keywordKey(w);
    if (classify.custom[category].some((x) => keywordKey(x) === key)) return { classify, status: 'exists', word: w };
    if (classify.custom[category].length >= MAX_CUSTOM_KEYWORDS) return { classify, status: 'full', word: w };
    let movedFrom = null;
    const custom = {};
    for (const id of categoryIds) {
      custom[id] = classify.custom[id].filter((x) => {
        if (keywordKey(x) !== key) return true;
        movedFrom = id;
        return false;
      });
    }
    custom[category] = [...custom[category], w];
    return { classify: { ...classify, custom }, status: movedFrom ? 'moved' : 'added', word: w, movedFrom };
  }

  function removeKeyword(classify, word, category) {
    const key = keywordKey(word);
    if (!categoryIds.includes(category)) return classify;
    return { ...classify, custom: { ...classify.custom, [category]: classify.custom[category].filter((x) => keywordKey(x) !== key) } };
  }

  /** '그대로'를 골랐을 때: 근거 단어들을 고른 카테고리의 내 키워드로 기억합니다. */
  function learnKeywords(classify, words, category) {
    let next = classify;
    const learned = [];
    for (const word of words) {
      const r = addKeyword(next, word, category);
      next = r.classify;
      if (r.status === 'added' || r.status === 'moved') learned.push(r.word);
    }
    return { classify: next, learned };
  }

  /** 가져오기(합치기): 지금 설정은 그대로 두고, 가져온 내 키워드 중 없는 단어만 더합니다. */
  function mergeClassify(current, incoming) {
    const base = normalizeClassify(current);
    const extra = normalizeClassify(incoming);
    const custom = Object.fromEntries(categoryIds.map((id) => [id, [...base.custom[id]]]));
    const seen = new Set(categoryIds.flatMap((id) => base.custom[id].map(keywordKey)));
    for (const id of categoryIds) {
      for (const w of extra.custom[id]) {
        if (seen.has(keywordKey(w)) || custom[id].length >= MAX_CUSTOM_KEYWORDS) continue;
        seen.add(keywordKey(w));
        custom[id].push(w);
      }
    }
    return { ...base, custom };
  }

  // ---------------------------------------------------------------------------
  // 표시용 문구
  // ---------------------------------------------------------------------------

  function relativeTime(iso, now = new Date()) {
    const then = new Date(iso);
    const diffMin = Math.floor((now - then) / 60000);
    if (diffMin < 1) return '방금 전';
    if (diffMin < 60) return `${diffMin}분 전`;
    const diffHour = Math.floor(diffMin / 60);
    const dayDiff = daysBetween(toDateKey(then), toDateKey(now));
    if (dayDiff === 0) return `${diffHour}시간 전`;
    if (dayDiff === 1) return '어제';
    if (dayDiff < 7) return `${dayDiff}일 전`;
    if (then.getFullYear() === now.getFullYear()) return `${then.getMonth() + 1}월 ${then.getDate()}일`;
    return `${then.getFullYear()}. ${then.getMonth() + 1}. ${then.getDate()}.`;
  }

  /**
   * 마감일 표시. tone은 화면 색을 정하는 데 씁니다.
   * @returns {{label: string, tone: 'overdue'|'today'|'soon'|'later'}|null}
   */
  function dueInfo(due, todayKey) {
    if (!due) return null;
    const diff = daysBetween(todayKey, due);
    if (diff < 0) return { label: `${-diff}일 지남`, tone: 'overdue' };
    if (diff === 0) return { label: '오늘까지', tone: 'today' };
    if (diff === 1) return { label: '내일까지', tone: 'soon' };
    const date = parseDateKey(due);
    if (diff < 7) return { label: `${WEEKDAYS[date.getDay()]}요일까지`, tone: 'soon' };
    return { label: `${formatMonthDay(due, todayKey)}까지`, tone: 'later' };
  }

  /** 아직 시작 전인 일의 시작일 표시. 시작했거나 시작일이 없으면 null */
  function startInfo(start, todayKey) {
    if (!start || start <= todayKey) return null;
    const diff = daysBetween(todayKey, start);
    if (diff === 1) return '내일 시작';
    return `${formatMonthDay(start, todayKey)} 시작`;
  }

  function formatMonthDay(key, todayKey) {
    const date = parseDateKey(key);
    const sameYear = !todayKey || date.getFullYear() === parseDateKey(todayKey).getFullYear();
    return sameYear
      ? `${date.getMonth() + 1}월 ${date.getDate()}일`
      : `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`;
  }

  function formatLongDate(date) {
    return `${date.getMonth() + 1}월 ${date.getDate()}일 ${WEEKDAYS[date.getDay()]}요일`;
  }

  function formatShortDate(key) {
    const date = parseDateKey(key);
    return `${date.getMonth() + 1}월 ${date.getDate()}일(${WEEKDAYS[date.getDay()]})`;
  }

  /** 기간 문구: '10월 3일(토) ~ 10월 7일(수)' 또는 하루면 '10월 3일(토)' */
  function formatPeriod(start, end) {
    return start === end ? formatShortDate(start) : `${formatShortDate(start)} ~ ${formatShortDate(end)}`;
  }

  return {
    MAX_TEXT,
    MAX_NOTE,
    MAX_IMAGES,
    CATEGORIES,
    SORTS,
    REPEATS,
    WEEKDAYS,
    categoryIds,
    sortIds,
    repeatIds,
    shiftDate,
    nextOccurrence,
    toICS,
    toDateKey,
    parseDateKey,
    isValidDateKey,
    addDays,
    daysBetween,
    parseQuickAdd,
    makeId,
    cleanText,
    cleanNote,
    cleanPeriod,
    createTask,
    normalizeTask,
    dedupeIds,
    matchesFilter,
    sortTasks,
    visibleLists,
    topOrder,
    applyVisibleOrder,
    compactOrder,
    taskSpan,
    monthWeeks,
    layoutWeek,
    tasksOnDay,
    lastNDays,
    computeStats,
    recordCompletion,
    pruneHistory,
    relativeTime,
    dueInfo,
    startInfo,
    formatMonthDay,
    formatLongDate,
    formatShortDate,
    formatPeriod,
    CLASSIFY_MODES,
    CLASSIFY_THRESHOLD,
    MAX_KEYWORD,
    MAX_CUSTOM_KEYWORDS,
    defaultClassify,
    normalizeClassify,
    cleanKeyword,
    keywordKey,
    builtinKeywords,
    classifyText,
    suggestCategory,
    planReclassify,
    applyCategoryChanges,
    addKeyword,
    removeKeyword,
    learnKeywords,
    mergeClassify,
  };
});
