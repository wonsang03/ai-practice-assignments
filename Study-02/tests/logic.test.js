// 실행: node --test tests/
// 화면 없이 할 일 계산 로직(tasks.js)과 저장 형식(storage.js)을 검사합니다.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../js/tasks.js');
const S = require('../js/storage.js');

// 2026-10-01(목) 오전 8시 (한국 시간 기준 오전에는 UTC 날짜가 하루 전이라 날짜 버그가 잘 드러납니다)
const NOW = new Date(2026, 9, 1, 8, 0, 0);

function memoryBackend() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    map,
  };
}

test('날짜 키는 UTC가 아니라 로컬 날짜를 씁니다', () => {
  assert.equal(T.toDateKey(new Date(2026, 9, 1, 0, 30)), '2026-10-01');
  assert.equal(T.daysBetween('2026-09-28', '2026-10-01'), 3);
  assert.equal(T.isValidDateKey('2026-02-30'), false);
  assert.equal(T.isValidDateKey('2026-02-28'), true);
});

test('빠른 입력: 카테고리·마감일 토큰을 떼어 냅니다', () => {
  const r = T.parseQuickAdd('보고서 제출 #업무 @내일', NOW);
  assert.deepEqual(r, { text: '보고서 제출', category: 'work', start: null, due: '2026-10-02', repeat: null });
  assert.equal(T.parseQuickAdd('자료구조 #과제', NOW).category, 'study');
});

test('빠른 입력: 기간 @시작~마감', () => {
  assert.deepEqual(T.parseQuickAdd('과제 @10/3~10/7', NOW), { text: '과제', category: null, start: '2026-10-03', due: '2026-10-07', repeat: null });
  assert.deepEqual(T.parseQuickAdd('과제 @오늘~금', NOW), { text: '과제', category: null, start: '2026-10-01', due: '2026-10-02', repeat: null });
  // 거꾸로 적어도 바로잡습니다.
  assert.equal(T.parseQuickAdd('a @10/7~10/3', NOW).start, '2026-10-03');
  assert.equal(T.parseQuickAdd('a @10/7~이상함', NOW).text, 'a @10/7~이상함');
});

test('빠른 입력: 요일과 월/일', () => {
  assert.equal(T.parseQuickAdd('a @금', NOW).due, '2026-10-02'); // 목요일 → 다음 날 금요일
  assert.equal(T.parseQuickAdd('a @목요일', NOW).due, '2026-10-01'); // 오늘
  assert.equal(T.parseQuickAdd('a @10/5', NOW).due, '2026-10-05');
  assert.equal(T.parseQuickAdd('a @9/1', NOW).due, '2027-09-01'); // 이미 지났으면 내년
  assert.equal(T.parseQuickAdd('a @2/30', NOW).due, null);
});

test('빠른 입력: 문장 속 기호는 건드리지 않습니다', () => {
  const r = T.parseQuickAdd('끝내기! 메일@회사 #해시태그 C#', NOW);
  assert.equal(r.text, '끝내기! 메일@회사 #해시태그 C#');
  assert.equal(r.category, null);
  assert.equal(r.due, null);
});

test('할 일 생성: 공백 정리, 길이 제한, 잘못된 값은 기본값', () => {
  const t = T.createTask({ text: '  공부   하기  ', category: 'nope', due: 'x' }, NOW);
  assert.equal(t.text, '공부 하기');
  assert.equal(t.category, 'work');
  assert.equal(t.due, null);
  assert.deepEqual(t.images, []);
  assert.equal(t.note, '');
  assert.equal(T.createTask({ text: 'a'.repeat(500) }).text.length, T.MAX_TEXT);
  // 시작일이 마감일보다 늦으면 바꿔 넣습니다.
  const p = T.createTask({ text: 'x', start: '2026-10-09', due: '2026-10-03' }, NOW);
  assert.deepEqual([p.start, p.due], ['2026-10-03', '2026-10-09']);
});

test('메모: 줄바꿈은 살리고 지나친 빈 줄과 끝 공백만 정리', () => {
  assert.equal(T.cleanNote('  첫 줄  \r\n둘째 줄\n\n\n\n\n끝  '), '첫 줄\n둘째 줄\n\n\n끝');
  assert.equal(T.cleanNote('a'.repeat(6000)).length, T.MAX_NOTE);
});

test('정렬: 마감일순은 마감일 없는 항목을 뒤로 보냅니다', () => {
  const mk = (text, due, order) => ({ ...T.createTask({ text, due, order }, NOW) });
  const tasks = [mk('없음', null, 0), mk('늦음', '2026-10-09', 1), mk('빠름', '2026-10-02', 2)];
  assert.deepEqual(T.sortTasks(tasks, 'due').map((t) => t.text), ['빠름', '늦음', '없음']);
});

test('정렬: 카테고리순', () => {
  const tasks = [
    T.createTask({ text: '공부', category: 'study', order: 0 }, NOW),
    T.createTask({ text: '업무', category: 'work', order: 1 }, NOW),
    T.createTask({ text: '개인', category: 'personal', order: 2 }, NOW),
  ];
  assert.deepEqual(T.sortTasks(tasks, 'category').map((t) => t.text), ['업무', '개인', '공부']);
});

test('목록: 완료 항목은 따로, 필터와 검색 적용', () => {
  const a = T.createTask({ text: '기획서 검토', category: 'work', order: 0 }, NOW);
  const b = { ...T.createTask({ text: '운동', category: 'personal', order: 1 }, NOW), completed: true, completedAt: NOW.toISOString() };
  const c = T.createTask({ text: '영어 단어', category: 'study', order: 2 }, NOW);
  const all = T.visibleLists([a, b, c]);
  assert.deepEqual(all.active.map((t) => t.text), ['기획서 검토', '영어 단어']);
  assert.deepEqual(all.done.map((t) => t.text), ['운동']);
  assert.deepEqual(T.visibleLists([a, b, c], { category: 'study' }).active.map((t) => t.text), ['영어 단어']);
  assert.deepEqual(T.visibleLists([a, b, c], { query: '검토' }).active.map((t) => t.text), ['기획서 검토']);
  // 카테고리 이름과 메모로도 검색됩니다.
  assert.deepEqual(T.visibleLists([a, b, c], { query: '공부' }).active.map((t) => t.text), ['영어 단어']);
  const withNote = { ...a, note: '회의실 3층 예약' };
  assert.deepEqual(T.visibleLists([withNote, c], { query: '회의실' }).active.map((t) => t.text), ['기획서 검토']);
});

test('드래그 순서: 필터로 숨긴 항목의 위치는 그대로 둡니다', () => {
  const tasks = ['A', 'B', 'C', 'D'].map((text, order) => ({ ...T.createTask({ text, order }, NOW) }));
  // 화면에는 A, C, D만 보이는데 D를 맨 위로 옮김
  const [A, B, C, D] = tasks;
  const next = T.applyVisibleOrder(tasks, [D.id, A.id, C.id]);
  const order = T.sortTasks(next, 'manual').map((t) => t.text);
  assert.deepEqual(order, ['D', 'B', 'A', 'C']); // B는 2번째 자리를 지킵니다
  assert.equal(next.find((t) => t.id === B.id).order, 1);
});

test('완료 기록: 취소하면 줄고 0이면 지워집니다', () => {
  let h = T.recordCompletion({}, '2026-10-01', 1);
  h = T.recordCompletion(h, '2026-10-01', 1);
  assert.equal(h['2026-10-01'], 2);
  h = T.recordCompletion(h, '2026-10-01', -1);
  h = T.recordCompletion(h, '2026-10-01', -1);
  assert.deepEqual(h, {});
});

test('통계: 진행률, 기한 지남, 오늘 추가', () => {
  const tasks = [
    T.createTask({ text: 'a', due: '2026-09-30' }, NOW),
    { ...T.createTask({ text: 'b' }, NOW), completed: true, completedAt: NOW.toISOString() },
    T.createTask({ text: 'c', due: '2026-10-01' }, new Date(2026, 8, 20)),
  ];
  const s = T.computeStats(tasks, { '2026-10-01': 1 }, '2026-10-01');
  assert.equal(s.percent, 33);
  assert.equal(s.overdue, 1);
  assert.equal(s.dueToday, 1);
  assert.equal(s.addedToday, 2);
  assert.equal(s.doneToday, 1);
  assert.equal(s.streak, undefined);
  assert.equal(s.week.length, 7);
  assert.equal(s.week[6].isToday, true);
});

test('마감일 문구', () => {
  assert.deepEqual(T.dueInfo('2026-09-29', '2026-10-01'), { label: '2일 지남', tone: 'overdue' });
  assert.equal(T.dueInfo('2026-10-01', '2026-10-01').label, '오늘까지');
  assert.equal(T.dueInfo('2026-10-02', '2026-10-01').label, '내일까지');
  assert.equal(T.dueInfo('2026-10-03', '2026-10-01').label, '토요일까지');
  assert.equal(T.dueInfo('2026-11-20', '2026-10-01').label, '11월 20일까지');
  assert.equal(T.dueInfo('2027-01-20', '2026-10-01').label, '2027. 1. 20.까지');
});

test('상대 시간 문구', () => {
  assert.equal(T.relativeTime(new Date(2026, 9, 1, 7, 59, 40).toISOString(), NOW), '방금 전');
  assert.equal(T.relativeTime(new Date(2026, 9, 1, 7, 15).toISOString(), NOW), '45분 전');
  assert.equal(T.relativeTime(new Date(2026, 9, 1, 5, 0).toISOString(), NOW), '3시간 전');
  assert.equal(T.relativeTime(new Date(2026, 8, 30, 23, 0).toISOString(), NOW), '어제');
  assert.equal(T.relativeTime(new Date(2026, 8, 12).toISOString(), NOW), '9월 12일');
});

test('저장소: 저장 후 다시 불러오면 같은 상태', () => {
  const backend = memoryBackend();
  const store = S.createStore(backend);
  assert.equal(store.available, true);
  const state = S.emptyState();
  state.tasks.push(T.createTask({ text: '저장 테스트', category: 'study', start: '2026-10-01', due: '2026-10-03', note: '메모\n둘째 줄', images: ['img-1'] }, NOW));
  state.settings.theme = 'dark';
  assert.equal(store.save(state), true);
  const loaded = S.createStore(backend).load(NOW).state;
  assert.deepEqual(loaded.tasks, state.tasks);
  assert.equal(loaded.settings.theme, 'dark');
});

test('저장소: 쓸 수 없는 환경에서도 앱이 멈추지 않습니다', () => {
  const fail = () => { throw new Error('QuotaExceeded'); };
  const store = S.createStore({ getItem: fail, setItem: fail, removeItem: fail });
  assert.equal(store.available, false);
  assert.deepEqual(store.load(NOW).state.tasks, []);
  assert.equal(store.save(S.emptyState()), false);
});

test('저장소: 망가진 데이터는 따로 보관하고 빈 상태로 시작합니다', () => {
  const backend = memoryBackend();
  backend.setItem(S.KEY, '{망가짐');
  const result = S.createStore(backend).load(NOW);
  assert.equal(result.recovered, true);
  assert.deepEqual(result.state.tasks, []);
  assert.ok([...backend.map.keys()].some((k) => k.includes('corrupt')));
});

test('가져오기: 강의 버전 앱이 내보낸 JSON도 읽습니다', () => {
  const legacy = JSON.stringify({
    tasks: [
      { id: '1757654783527xnr7uhkm3', text: '주말 가족 모임 장소 예약', category: 'personal', completed: false, createdAt: '2025-09-12T05:26:23.527Z' },
      { id: '1757654759497ngaozpfbr', text: '프로젝트 기획서 검토', category: 'work', completed: true, createdAt: '2025-09-12T05:25:59.497Z' },
    ],
    settings: { currentFilter: 'all', currentSort: 'date-desc', isDarkMode: true },
    metadata: { version: '1.0.0', exportDate: '2025-09-15T05:53:55.255Z', taskCount: 2 },
  });
  const { state, skipped } = S.parseImport(legacy, NOW);
  assert.equal(skipped, 0);
  assert.equal(state.tasks.length, 2);
  assert.equal(state.tasks[0].note, '');
  assert.deepEqual(state.tasks[0].images, []);
  assert.equal(state.tasks[1].completedAt, '2025-09-12T05:25:59.497Z');
  assert.equal(state.settings.theme, 'dark');
});

test('가져오기: 잘못된 항목은 건너뛰고, 형식이 틀리면 알려 줍니다', () => {
  const { state, skipped } = S.parseImport(JSON.stringify([{ text: '정상' }, { text: '   ' }, 42, null]), NOW);
  assert.equal(state.tasks.length, 1);
  assert.equal(skipped, 3);
  assert.throws(() => S.parseImport('not json', NOW), /JSON/);
  assert.throws(() => S.parseImport('{"foo": 1}', NOW), /tasks/);
});

test('가져오기: 스크립트가 섞인 텍스트도 글자 그대로 보관됩니다', () => {
  const { state } = S.parseImport(JSON.stringify([{ text: '<img src=x onerror=alert(1)>' }]), NOW);
  assert.equal(state.tasks[0].text, '<img src=x onerror=alert(1)>');
});

test('합치기: 같은 id는 덮어쓰고 새 항목은 위에 붙입니다', () => {
  const a = T.createTask({ text: '기존', order: 0 }, NOW);
  const current = { tasks: [a], history: { '2026-09-30': 1 }, settings: S.emptyState().settings };
  const incoming = {
    tasks: [{ ...a, text: '기존(수정됨)' }, T.createTask({ text: '새 항목' }, NOW)],
    history: { '2026-09-30': 3, '2026-09-29': 1 },
  };
  const merged = S.mergeStates(current, incoming);
  const order = T.sortTasks(merged.tasks, 'manual').map((t) => t.text);
  assert.deepEqual(order, ['새 항목', '기존(수정됨)']);
  assert.deepEqual(merged.history, { '2026-09-30': 3, '2026-09-29': 1 });
});

test('가져오기: id가 겹치는 파일은 새 id를 줍니다', () => {
  const { state } = S.parseImport(JSON.stringify([{ id: 'x', text: '하나' }, { id: 'x', text: '둘' }]), NOW);
  assert.notEqual(state.tasks[0].id, state.tasks[1].id);
});

// ---------------------------------------------------------------------------
// 달력
// ---------------------------------------------------------------------------

test('달력: 2026년 10월은 9월 27일(일)부터 10월 31일(토)까지 5주', () => {
  const weeks = T.monthWeeks(2026, 9);
  assert.equal(weeks.length, 5);
  assert.equal(weeks[0][0], '2026-09-27');
  assert.equal(weeks[0][4], '2026-10-01');
  assert.equal(weeks[4][6], '2026-10-31');
});

test('달력: 기간은 시작일(없으면 등록일)부터 마감일(없으면 그날)까지', () => {
  const created = new Date(2026, 9, 1, 14);
  assert.deepEqual(T.taskSpan(T.createTask({ text: 'a', due: '2026-10-05' }, created)), { start: '2026-10-01', end: '2026-10-05' });
  assert.deepEqual(T.taskSpan(T.createTask({ text: 'b' }, created)), { start: '2026-10-01', end: '2026-10-01' });
  assert.deepEqual(T.taskSpan(T.createTask({ text: 'c', start: '2026-10-03' }, created)), { start: '2026-10-03', end: '2026-10-03' });
  // 지난 마감일을 나중에 등록하면 마감일 하루로
  assert.deepEqual(T.taskSpan(T.createTask({ text: 'd', due: '2026-09-28' }, created)), { start: '2026-09-28', end: '2026-09-28' });
});

test('달력: 주를 넘는 기간은 주마다 잘라서 이어진다고 표시합니다', () => {
  const task = T.createTask({ text: '과제', start: '2026-10-01', due: '2026-10-06' }, NOW);
  const [w1, w2] = T.monthWeeks(2026, 9);
  const a = T.layoutWeek(w1, [task]).segments[0];
  const b = T.layoutWeek(w2, [task]).segments[0];
  assert.deepEqual([a.startCol, a.endCol, a.continuesBefore, a.continuesAfter], [4, 6, false, true]);
  assert.deepEqual([b.startCol, b.endCol, b.continuesBefore, b.continuesAfter], [0, 2, true, false]);
});

test('달력: 겹치는 일은 다른 줄, 안 겹치면 같은 줄, 넘치면 +N', () => {
  const week = T.monthWeeks(2026, 9)[1]; // 10/4(일) ~ 10/10(토)
  const mk = (text, start, due, order) => ({ ...T.createTask({ text, start, due }, NOW), order });
  const long = mk('긴 과제', '2026-10-04', '2026-10-10', 0);
  const early = mk('월~화', '2026-10-05', '2026-10-06', 1);
  const late = mk('목~금', '2026-10-08', '2026-10-09', 2);
  const one = mk('수요일 하루', '2026-10-07', '2026-10-07', 3);
  const extra1 = mk('월 하루', '2026-10-05', '2026-10-05', 4);
  const extra2 = mk('월 하루 2', '2026-10-05', '2026-10-05', 5);
  const { segments, overflow } = T.layoutWeek(week, [one, late, early, long, extra1, extra2], 3);
  const lane = (t) => segments.find((s) => s.task === t)?.lane;
  assert.equal(lane(long), 0); // 여러 날짜 일이 먼저 자리를 잡습니다
  assert.equal(lane(early), 1);
  assert.equal(lane(late), 1); // 월~화와 겹치지 않으니 같은 줄
  assert.equal(lane(one), 1); // 수요일은 비어 있음
  assert.equal(lane(extra1), 2);
  assert.equal(lane(extra2), undefined); // 4번째 줄이라 숨김
  assert.equal(overflow[1], 1); // 월요일에 +1
  assert.equal(overflow[2], 0);
});

test('달력: 그날에 걸친 일 목록', () => {
  const a = T.createTask({ text: '기간', start: '2026-10-01', due: '2026-10-05' }, NOW);
  const b = T.createTask({ text: '그날', due: '2026-10-03' }, NOW);
  const c = T.createTask({ text: '다른 날', start: '2026-10-07', due: '2026-10-08' }, NOW);
  assert.deepEqual(T.tasksOnDay([a, b, c], '2026-10-03').map((t) => t.text), ['그날', '기간']);
  assert.deepEqual(T.tasksOnDay([a, b, c], '2026-10-06').map((t) => t.text), []);
});

test('기간 문구', () => {
  assert.equal(T.formatPeriod('2026-10-03', '2026-10-07'), '10월 3일(토) ~ 10월 7일(수)');
  assert.equal(T.formatPeriod('2026-10-03', '2026-10-03'), '10월 3일(토)');
  assert.equal(T.startInfo('2026-10-02', '2026-10-01'), '내일 시작');
  assert.equal(T.startInfo('2026-10-01', '2026-10-01'), null);
});

test('가져오기: 사진은 형식이 맞는 data URL만 받습니다', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const { images } = S.parseImport(JSON.stringify({
    tasks: [{ text: '사진 있음', images: ['ok', 'bad id!'] }],
    images: { ok: png, js: 'data:text/html;base64,PHNjcmlwdD4=', 'bad id!': png },
  }), NOW);
  assert.deepEqual(images, { ok: png });
  const { state } = S.parseImport(JSON.stringify({ tasks: [{ text: 'x', images: ['ok', 'bad id!'] }] }), NOW);
  assert.deepEqual(state.tasks[0].images, ['ok']);
});

test('내보내기: 사진을 함께 담습니다', () => {
  const out = S.buildExport(S.emptyState(), { a: 'data:image/png;base64,AAAA' }, NOW);
  assert.equal(out.images.a, 'data:image/png;base64,AAAA');
  assert.equal(out.app, 'personal-todo');
});

test('설정: 보기 방식 저장, 없어진 정렬(우선순위)은 기본값으로', () => {
  const { state } = S.normalizeState({ tasks: [], settings: { view: 'calendar', sort: 'priority' } }, NOW);
  assert.equal(state.settings.view, 'calendar');
  assert.equal(state.settings.sort, 'manual');
});

test('빠른 입력: !매일 !매주 !매월 로 반복을 지정합니다', () => {
  assert.equal(T.parseQuickAdd('운동 !매일 @오늘', NOW).repeat, 'daily');
  assert.equal(T.parseQuickAdd('청소 !매주 @토', NOW).repeat, 'weekly');
  assert.equal(T.parseQuickAdd('월세 !매월 @10/25', NOW).repeat, 'monthly');
  const r = T.parseQuickAdd('놀람!매일 !모름', NOW);
  assert.equal(r.repeat, null);
  assert.equal(r.text, '놀람!매일 !모름');
});

test('반복: 날짜가 없으면 반복 안 함으로 정리합니다', () => {
  assert.equal(T.createTask({ text: 'a', repeat: 'daily' }, NOW).repeat, 'none');
  assert.equal(T.createTask({ text: 'a', repeat: 'daily', due: '2026-10-02' }, NOW).repeat, 'daily');
  assert.equal(T.createTask({ text: 'a', repeat: '이상함', due: '2026-10-02' }, NOW).repeat, 'none');
  assert.equal(T.normalizeTask({ text: 'a', repeat: 'weekly', due: '2026-10-02' }).repeat, 'weekly');
  assert.equal(T.normalizeTask({ text: 'a' }).repeat, 'none');
});

test('반복: 날짜 이동(매일·매주·매월, 말일 보정, 연말)', () => {
  assert.equal(T.shiftDate('2026-10-31', 'daily'), '2026-11-01');
  assert.equal(T.shiftDate('2026-12-28', 'weekly'), '2027-01-04');
  assert.equal(T.shiftDate('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(T.shiftDate('2028-01-31', 'monthly'), '2028-02-29');
  assert.equal(T.shiftDate('2026-12-15', 'monthly'), '2027-01-15');
  assert.equal(T.shiftDate('2026-10-01', 'none'), '2026-10-01');
});

test('반복: 완료하면 같은 길이의 다음 일정이 생기고, 중복은 만들지 않습니다', () => {
  const t = T.createTask({ text: '주간 보고', category: 'work', start: '2026-10-05', due: '2026-10-07', repeat: 'weekly', note: '메모', images: ['img1'] }, NOW);
  const next = T.nextOccurrence({ ...t, completed: true }, [], NOW);
  assert.equal(next.start, '2026-10-12');
  assert.equal(next.due, '2026-10-14');
  assert.equal(next.repeat, 'weekly');
  assert.equal(next.completed, false);
  assert.notEqual(next.id, t.id);
  assert.deepEqual(next.images, []);
  assert.equal(next.note, '메모');
  assert.equal(T.nextOccurrence({ ...t, completed: true }, [next], NOW), null);
  assert.equal(T.nextOccurrence({ ...t, repeat: 'none' }, [], NOW), null);
});
test('ICS: 진행 중인 날짜 일정만 종일 일정으로 내보냅니다', () => {
  const a = T.createTask({ text: '과제, 제출; 끝', start: '2026-10-03', due: '2026-10-05', note: '줄1\n줄2' }, NOW);
  const b = T.createTask({ text: '날짜 없음' }, NOW);
  const c = { ...T.createTask({ text: '끝난 일', due: '2026-10-02' }, NOW), completed: true };
  const d = T.createTask({ text: '하루짜리', due: '2026-12-31' }, NOW);
  const { text, count } = T.toICS([a, b, c, d], NOW);
  assert.equal(count, 2);
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.ok(text.includes('DTSTART;VALUE=DATE:20261003\r\n'));
  assert.ok(text.includes('DTEND;VALUE=DATE:20261006\r\n')); // 종료일은 다음 날(미포함)
  assert.ok(text.includes('SUMMARY:과제\\, 제출\\; 끝'));
  assert.ok(text.includes('DESCRIPTION:줄1\\n줄2'));
  assert.ok(text.includes('DTEND;VALUE=DATE:20270101')); // 연말 하루 일정
  assert.ok(!text.includes('날짜 없음') && !text.includes('끝난 일'));
  assert.equal((text.match(/BEGIN:VEVENT/g) || []).length, 2);
});

test('ICS: 긴 줄은 75바이트로 접고, 한글 글자가 쪼개지지 않습니다', () => {
  const long = T.createTask({ text: '가'.repeat(60), due: '2026-10-02' }, NOW);
  const { text } = T.toICS([long], NOW);
  for (const line of text.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, line);
  const unfolded = text.replace(/\r\n /g, '');
  assert.ok(unfolded.includes('SUMMARY:' + '가'.repeat(60)));
});

// ---------------------------------------------------------------------------
// 키워드 자동 분류 (05강)
// ---------------------------------------------------------------------------

const CLS = T.defaultClassify();
const categoryOf = (text, cls = CLS) => T.classifyText(text, cls).category;

test('자동 분류: 강의 예시 — 업무로 둔 "영화 보러 가기"는 개인으로 추천', () => {
  const s = T.suggestCategory('영화 보러 가기', 'work', CLS);
  assert.equal(s.category, 'personal');
  assert.equal(s.confidence, 1);
  assert.deepEqual(s.evidence, ['영화']);
  // 이미 개인을 골랐으면 물어볼 필요가 없습니다.
  assert.equal(T.suggestCategory('영화 보러 가기', 'personal', CLS), null);
});

test('자동 분류: 강의 예시 — "내일 회사 스케줄 확인"은 업무', () => {
  const r = T.classifyText('내일 회사 스케줄 확인', CLS);
  assert.equal(r.category, 'work');
  assert.ok(r.evidence.includes('회사'));
  assert.equal(T.suggestCategory('내일 회사 스케줄 확인', 'personal', CLS).category, 'work');
});

test('자동 분류: 실제로 자주 쓰는 할 일 (업무)', () => {
  for (const text of ['팀 회의 준비하기', '프로젝트 기획서 검토', '주간 보고', '거래처에 견적서 메일 보내기',
    '부장님 결재 받기', '출장 경비 정산', '월간보고서 작성', '앱 업데이트 배포', 'meeting with client']) {
    assert.equal(categoryOf(text), 'work', text);
  }
});

test('자동 분류: 실제로 자주 쓰는 할 일 (개인)', () => {
  for (const text of ['주말 가족 모임 장소 예약', '헬스장 가기', '치과 예약', '엄마 생일 선물 사기', '마트에서 장보기',
    '빨래 돌리기', '친구랑 저녁 약속', '택배 반품', '영화관 예매', '퇴근 후 운동']) {
    assert.equal(categoryOf(text), 'personal', text);
  }
});

test('자동 분류: 실제로 자주 쓰는 할 일 (공부)', () => {
  for (const text of ['자료구조 과제', '영어 단어 외우기', '중간고사 대비 복습', '토익 모의고사 풀기', '알고리즘 강의 듣기',
    '레포트 제출', '도서관에서 자료 조사', '팀플 발표 준비', '머신러닝 과제']) {
    assert.equal(categoryOf(text), 'study', text);
  }
});

test('자동 분류: 조사가 붙거나 붙여 쓴 복합어도 찾습니다', () => {
  assert.equal(categoryOf('회의를 잡기'), 'work');
  assert.equal(categoryOf('회의록 정리'), 'work');
  assert.equal(categoryOf('시험공부'), 'study');
  assert.equal(categoryOf('기말고사 시험공부 계획'), 'study');
  assert.equal(categoryOf('마트 장 보기'), 'personal');
  assert.equal(categoryOf('마트 장보기'), 'personal'); // 띄어 쓰든 붙여 쓰든
});

test('자동 분류: 다른 단어 속에 우연히 들어간 키워드는 세지 않습니다', () => {
  assert.equal(categoryOf('공부방 청소'), 'personal'); // '공부'가 아니라 청소
  assert.equal(categoryOf('청소년 교육 자료 만들기'), null); // '청소'가 아님
  assert.equal(categoryOf('스마트폰 요금 확인'), null); // '마트'가 아님
  assert.equal(categoryOf('썸네일 만들기'), null); // '네일'이 아님
  assert.equal(T.classifyText('앱 업데이트 배포', CLS).evidence.includes('데이트'), false);
  assert.equal(categoryOf('example 코드 정리'), null); // 영어는 단어 단위로(exam ↔ example)
  assert.equal(categoryOf('은행 업무 보기'), 'personal'); // 긴 표현이 '업무'보다 먼저
});

test('자동 분류: 단서가 약하거나 섞여 있으면 추천하지 않습니다', () => {
  assert.equal(T.suggestCategory('스케줄 확인', 'personal', CLS), null); // 약한 단어 하나뿐
  assert.equal(T.suggestCategory('물 마시기', 'work', CLS), null); // 단서 없음
  assert.equal(T.suggestCategory('업무 과제', 'personal', CLS), null); // 업무·공부가 섞임
  assert.equal(T.suggestCategory('', 'work', CLS), null);
  // 섞여 있으면 끝에 오는 중심어 쪽으로 기웁니다.
  assert.equal(categoryOf('회사 동료 생일 선물'), 'personal');
  assert.ok(T.classifyText('회사 동료 생일 선물', CLS).confidence < 0.6);
});

test('자동 분류: 확신 기준을 낮추면 약한 단서도 추천합니다', () => {
  assert.equal(T.suggestCategory('스케줄 확인', 'personal', { ...CLS, threshold: 30 }).category, 'work');
  assert.equal(T.suggestCategory('앱 업데이트 배포', 'personal', { ...CLS, threshold: 70 }), null); // 67%
  assert.equal(T.suggestCategory('앱 업데이트 배포', 'personal', { ...CLS, threshold: 60 }).category, 'work');
});

test('자동 분류: 내 키워드가 기본 단어보다 우선합니다', () => {
  const { classify, status } = T.addKeyword(CLS, '  #영화 ', 'work');
  assert.equal(status, 'added');
  assert.deepEqual(classify.custom.work, ['영화']);
  assert.equal(categoryOf('영화 보러 가기', classify), 'work');
  assert.equal(categoryOf('영화관 예매', classify), 'work'); // '영화관'(개인)보다 내 키워드가 먼저
  assert.equal(T.suggestCategory('영화 보러 가기', 'work', classify), null);
  assert.deepEqual(CLS.custom.work, []); // 원래 설정은 그대로(불변)
});

test('내 키워드: 다른 카테고리에 있던 단어는 옮기고, 중복·빈 값은 막습니다', () => {
  let c = T.addKeyword(CLS, '사보', 'work').classify;
  const moved = T.addKeyword(c, '사보', 'personal');
  assert.equal(moved.status, 'moved');
  assert.equal(moved.movedFrom, 'work');
  assert.deepEqual(moved.classify.custom, { work: [], personal: ['사보'], study: [] });
  assert.equal(T.addKeyword(moved.classify, '사 보', 'personal').status, 'exists'); // 띄어쓰기만 다른 같은 단어
  assert.equal(T.addKeyword(c, '   ', 'work').status, 'invalid');
  assert.equal(T.addKeyword(c, 'a'.repeat(T.MAX_KEYWORD + 1), 'work').status, 'invalid');
  assert.equal(T.addKeyword(c, '단어', 'nope').status, 'invalid');
  c = T.removeKeyword(moved.classify, '사보', 'personal');
  assert.deepEqual(c.custom.personal, []);
});

test('학습: "그대로"를 고르면 근거 단어를 그 카테고리 키워드로 기억해 다시 묻지 않습니다', () => {
  const s = T.suggestCategory('넷플릭스 영화 리뷰 작성', 'work', CLS);
  assert.equal(s.category, 'personal');
  const { classify, learned } = T.learnKeywords(CLS, s.evidence, 'work');
  assert.deepEqual(learned, ['영화', '넷플릭스'].filter((w) => s.evidence.includes(w)).sort((a, b) => s.evidence.indexOf(a) - s.evidence.indexOf(b)));
  assert.equal(T.suggestCategory('넷플릭스 영화 리뷰 작성', 'work', classify), null);
  assert.equal(T.suggestCategory('영화 보러 가기', 'work', classify), null);
});

test('자동 재분류: 바꿀 항목만 미리 보여 주고, 고른 것만 바꿉니다', () => {
  const tasks = [
    T.createTask({ text: '영화 보러 가기', category: 'work' }, NOW),
    T.createTask({ text: '내일 회사 스케줄 확인', category: 'personal' }, NOW),
    T.createTask({ text: '자료구조 과제', category: 'study' }, NOW), // 이미 맞음
    T.createTask({ text: '물 마시기', category: 'work' }, NOW), // 단서 없음
    { ...T.createTask({ text: '토익 접수', category: 'personal' }, NOW), completed: true, completedAt: NOW.toISOString() },
  ];
  const plan = T.planReclassify(tasks, CLS);
  assert.deepEqual(plan.map((p) => [p.text, p.from, p.to]), [
    ['영화 보러 가기', 'work', 'personal'],
    ['내일 회사 스케줄 확인', 'personal', 'work'],
  ]);
  assert.equal(T.planReclassify(tasks, CLS, { includeDone: true }).length, 3); // 완료한 일도 포함하면 토익까지

  const later = new Date(2026, 9, 1, 9, 0);
  const next = T.applyCategoryChanges(tasks, [{ id: plan[0].id, to: plan[0].to }, { id: tasks[2].id, to: 'nope' }], later);
  assert.equal(next[0].category, 'personal');
  assert.equal(next[0].updatedAt, later.toISOString());
  assert.equal(next[1].category, 'personal'); // 고르지 않은 항목은 그대로
  assert.equal(next[2], tasks[2]); // 잘못된 카테고리는 무시
});

test('분류 설정: 저장 후 다시 불러와도 그대로, 잘못된 값은 기본값으로', () => {
  const backend = memoryBackend();
  const store = S.createStore(backend);
  const state = S.emptyState();
  state.settings.classify = { ...T.addKeyword(state.settings.classify, '사보', 'work').classify, enabled: false, mode: 'auto', threshold: 75, learn: false };
  store.save(state);
  const loaded = S.createStore(backend).load(NOW).state.settings.classify;
  assert.deepEqual(loaded, { enabled: false, mode: 'auto', threshold: 75, learn: false, custom: { work: ['사보'], personal: [], study: [] } });

  const bad = S.normalizeSettings({ classify: { enabled: 'yes', mode: 'magic', threshold: 999, custom: { work: ['회의', '', 42, '회 의'], personal: '영화', study: ['회의'] } } }).classify;
  assert.equal(bad.enabled, true);
  assert.equal(bad.mode, 'suggest');
  assert.equal(bad.threshold, T.CLASSIFY_THRESHOLD.max);
  assert.deepEqual(bad.custom, { work: ['회의'], personal: [], study: [] }); // 한 단어는 한 곳에만
  assert.equal(S.normalizeSettings({ classify: { threshold: 62 } }).classify.threshold, 60); // 5% 단위
});

test('분류 설정: 이 기능이 없던 옛 데이터·강의 파일도 기본값으로 읽힙니다', () => {
  const backend = memoryBackend();
  backend.setItem(S.KEY, JSON.stringify({ version: 1, tasks: [{ id: 'a', text: '옛 할 일', category: 'work' }], history: {}, settings: { theme: 'dark', view: 'calendar' } }));
  const { state } = S.createStore(backend).load(NOW);
  assert.equal(state.tasks[0].text, '옛 할 일');
  assert.equal(state.settings.theme, 'dark');
  assert.deepEqual(state.settings.classify, T.defaultClassify());
  assert.deepEqual(S.emptyState().settings.classify, T.defaultClassify());
  // 기본값 객체를 공유하지 않습니다(한쪽을 고쳐도 다른 쪽은 그대로).
  S.emptyState().settings.classify.custom.work.push('x');
  assert.deepEqual(S.emptyState().settings.classify.custom.work, []);
});

test('분류 설정: 내보내기에 들어가고, 가져올 때 합치기·모두 바꾸기 규칙을 따릅니다', () => {
  const current = S.emptyState();
  current.settings.classify = { ...T.addKeyword(current.settings.classify, '사보', 'work').classify, threshold: 80 };
  const exported = S.buildExport(current, {}, NOW);
  assert.equal(exported.settings.classify.threshold, 80);

  const fileState = { tasks: [{ text: '가져온 일' }], settings: { classify: { threshold: 40, custom: { work: ['사보'], personal: ['동호회'], study: [] } } } };
  const parsed = S.parseImport(JSON.stringify(fileState), NOW);
  assert.equal(parsed.hasClassify, true);
  const merged = S.applyImport(current, parsed, 'merge');
  assert.equal(merged.settings.classify.threshold, 80); // 지금 설정 유지
  assert.deepEqual(merged.settings.classify.custom, { work: ['사보'], personal: ['동호회'], study: [] }); // 키워드만 더함
  assert.equal(merged.tasks.length, 1);
  const replaced = S.applyImport(current, parsed, 'replace');
  assert.equal(replaced.settings.classify.threshold, 40);

  // 분류 설정이 없는 파일로 모두 바꾸기를 해도 내 설정은 지워지지 않습니다.
  const legacy = S.parseImport(JSON.stringify([{ text: '옛 파일' }]), NOW);
  assert.equal(legacy.hasClassify, false);
  assert.equal(S.applyImport(current, legacy, 'replace').settings.classify.threshold, 80);
});
