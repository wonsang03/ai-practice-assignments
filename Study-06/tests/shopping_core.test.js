// shopping-list.html 안의 목록 로직(ShoppingCore) 단위 테스트
// 실행: Study-06 폴더에서  node --test tests/
// 앱은 파일 하나(shopping-list.html)로 두기 위해, 로직을 '// ==== core:start ====' ~ '// ==== core:end ===='
// 구간에 넣어 두었다. 이 테스트는 그 구간만 잘라 node의 vm으로 실행한다.
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HTML_PATH = path.join(__dirname, '..', 'shopping-list.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function loadCore() {
  const start = html.indexOf('// ==== core:start ====');
  const end = html.indexOf('// ==== core:end ====');
  assert.ok(start !== -1 && end > start, 'core 구간 표시를 찾지 못했습니다');
  const code = html.slice(start, end);
  return vm.runInNewContext(code + '\n;ShoppingCore', {});
}

const C = loadCore();

// vm 안에서 만든 배열/객체는 다른 realm이라 deepStrictEqual이 프로토타입 차이로 실패한다 → JSON으로 비교
const plain = (v) => JSON.parse(JSON.stringify(v));

function ids(prefix = 'id') {
  let n = 0;
  return () => prefix + ++n;
}

function addAll(names, extra = {}) {
  const newId = ids();
  let items = [];
  for (const name of names) {
    const r = C.addItem(items, { name, ...extra }, { newId, now: 1 });
    assert.equal(r.ok, true);
    items = r.items;
  }
  return items;
}

const aisleOf = (name, prefs) => C.classifyAisle(name, prefs);
const pick = (items, keys) => items.map((i) => keys.map((k) => i[k]));

// ---------------------------------------------------------------- 기존 기능

test('강의 시나리오: 사과·우유·빵 추가 → 사과 체크/해제 → 우유·빵 삭제', () => {
  let items = addAll(['사과', '우유', '빵']);
  assert.deepEqual(plain(items.map((i) => i.name)), ['사과', '우유', '빵']);
  assert.deepEqual(plain(C.counts(items)), { total: 3, done: 0, left: 3 });

  const apple = items[0].id;
  items = C.toggleItem(items, apple);
  assert.equal(items[0].done, true);
  assert.deepEqual(plain(C.counts(items)), { total: 3, done: 1, left: 2 });
  items = C.toggleItem(items, apple);
  assert.equal(items[0].done, false);

  items = C.removeItem(items, items[1].id).items; // 우유
  items = C.removeItem(items, items[1].id).items; // 빵
  assert.deepEqual(plain(items.map((i) => i.name)), ['사과']);
});

test('빈 입력·공백만 있는 입력은 추가하지 않는다', () => {
  for (const name of ['', '   ', '\n\t', null, undefined]) {
    const r = C.addItem([], { name });
    assert.equal(r.ok, false);
    assert.equal(r.field, 'name');
    assert.match(r.error, /이름/);
  }
});

test('이름 다듬기: 앞뒤 공백 제거, 연속 공백 한 칸, 길이 제한(글자 기준)', () => {
  assert.equal(C.cleanText('  초코   우유 \n '), '초코 우유');
  assert.equal(C.cleanText('a'.repeat(80), 50).length, 50);
  // 이모지처럼 두 칸짜리 문자도 반으로 잘리지 않는다
  const cut = C.cleanText('🍎'.repeat(60), C.NAME_MAX);
  assert.equal(Array.from(cut).length, 50);
  // 조합형 한글(NFD)도 완성형과 같은 이름으로 본다
  assert.equal(C.nameKey('사과'.normalize('NFD')), C.nameKey('사과'));
});

test('수량: 비우면 1, 1~999 정수만', () => {
  assert.deepEqual(plain(C.parseQty('')), { ok: true, value: 1 });
  assert.deepEqual(plain(C.parseQty(' 3 ')), { ok: true, value: 3 });
  for (const bad of ['0', '-1', '1000', '1.5', 'abc', 'Infinity']) {
    assert.equal(C.parseQty(bad).ok, false, bad);
  }
  const r = C.addItem([], { name: '계란', qty: '0' });
  assert.equal(r.ok, false);
  assert.equal(r.field, 'qty');
});

test('중복: 안 산 항목이면 새로 만들지 않고 수량을 더한다(대소문자·공백 무시)', () => {
  const newId = ids();
  let r = C.addItem([], { name: 'Milk', qty: 2, memo: '저지방' }, { newId });
  r = C.addItem(r.items, { name: '  milk ', qty: 3 }, { newId });
  assert.equal(r.ok, true);
  assert.equal(r.kind, 'merged');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].qty, 5);
  assert.equal(r.items[0].memo, '저지방', '새 메모가 없으면 기존 메모 유지');
  // 999를 넘지 않는다
  r = C.addItem(r.items, { name: 'milk', qty: 999 }, { newId });
  assert.equal(r.items[0].qty, 999);
});

test('중복: 이미 산(체크한) 항목이면 체크를 풀고 새 수량으로 다시 살 것에 넣는다', () => {
  let items = addAll(['두부']);
  items = C.toggleItem(items, items[0].id, true);
  const r = C.addItem(items, { name: '두부', qty: 2, memo: '찌개용' });
  assert.equal(r.kind, 'reactivated');
  assert.equal(r.items.length, 1);
  assert.deepEqual(plain({ done: r.items[0].done, qty: r.items[0].qty, memo: r.items[0].memo }), { done: false, qty: 2, memo: '찌개용' });
});

test('수정: 이름·수량·메모를 바꾸고, 다른 항목과 같은 이름은 막는다', () => {
  const items = addAll(['사과', '우유']);
  let r = C.updateItem(items, items[0].id, { name: '청사과', qty: '4', memo: '작은 걸로' });
  assert.equal(r.ok, true);
  assert.deepEqual(plain({ name: r.items[0].name, qty: r.items[0].qty, memo: r.items[0].memo }), { name: '청사과', qty: 4, memo: '작은 걸로' });
  assert.equal(items[0].name, '사과', '원래 배열은 그대로');

  r = C.updateItem(items, items[0].id, { name: '우유' });
  assert.equal(r.ok, false);
  assert.equal(r.field, 'name');
  assert.match(r.error, /이미 목록에/);

  // 자기 이름을 그대로 두고 수량만 바꾸는 것은 괜찮다
  r = C.updateItem(items, items[0].id, { name: '사과', qty: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.items[0].qty, 2);

  r = C.updateItem(items, 'nope', { name: 'x' });
  assert.equal(r.ok, false);
});

test('삭제 되돌리기: 원래 자리로 돌아온다', () => {
  const items = addAll(['A', 'B', 'C', 'D']);
  const r = C.removeItem(items, items[2].id);
  assert.deepEqual(plain(r.items.map((i) => i.name)), ['A', 'B', 'D']);
  const back = C.restore(r.items, r.removed);
  assert.deepEqual(plain(back.map((i) => i.name)), ['A', 'B', 'C', 'D']);
  // 이미 다시 들어가 있으면 두 번 넣지 않는다
  assert.equal(C.restore(back, r.removed).length, 4);
  assert.equal(C.removeItem(items, 'nope'), null);
});

test('구매 완료 정리와 되돌리기: 체크한 것만 지우고 순서대로 복구', () => {
  let items = addAll(['A', 'B', 'C', 'D', 'E']);
  items = C.toggleItem(items, items[1].id, true);
  items = C.toggleItem(items, items[3].id, true);
  const r = C.clearDone(items);
  assert.deepEqual(plain(r.items.map((i) => i.name)), ['A', 'C', 'E']);
  assert.equal(r.removed.length, 2);
  const back = C.restore(r.items, r.removed);
  assert.deepEqual(plain(back.map((i) => i.name)), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(plain(back.map((i) => i.done)), [false, true, false, true, false]);
  assert.equal(C.clearDone(addAll(['X'])).removed.length, 0);
});

test('저장 형식: 저장했다 읽으면 같다 (목록·기록·구역 기억 포함)', () => {
  let state = C.emptyState({ newListId: ids('l') });
  let items = addAll(['사과', '우유'], { price: '1,200' });
  items = C.toggleItem(items, items[1].id, true);
  state = C.setListItems(state, state.activeListId, items);
  state = C.createList(state, '다이소', { newListId: () => 'l9' }).state;
  state = C.setBudget(state, 'l9', '30,000').state;
  state = C.patchState(state, {
    history: C.recordPurchases([], [items[1]], 1000),
    aislePrefs: C.rememberAisle([], '곤약', 'pantry')
  });
  const r = C.parseState(C.serializeState(state));
  assert.equal(r.error, undefined);
  assert.equal(r.migrated, undefined);
  assert.deepEqual(plain(r.state), plain(state));
});

test('v1 형식 읽기: 망가졌으면 빈 목록 + error, 이상한 항목은 걸러 낸다', () => {
  assert.deepEqual(plain(C.parse(null)), { items: [] });
  assert.equal(C.parse('{not json').error, 'corrupt');
  assert.equal(C.parse('"text"').error, 'corrupt');
  assert.equal(C.parse('{"items": 3}').error, 'corrupt');

  const newId = ids();
  const r = C.parse(JSON.stringify({
    items: [
      { id: 'a', name: '  사과 ', qty: 2, done: true },
      { id: 'a', name: '같은 id', qty: 'abc' },   // id 중복 → 새 id, 수량 잘못 → 1
      { name: '' },                               // 이름 없음 → 버림
      null, 7, 'x',                               // 객체 아님 → 버림
      { text: '강의 형식', completed: true, id: 5 }, // 강의 예제 형식 { text, completed }
      { id: 'a b"<', name: '이상한 id' }            // 화면 id로 못 쓰는 값 → 새 id
    ]
  }), { newId });
  assert.equal(r.error, undefined);
  assert.deepEqual(plain(pick(r.items, ['id', 'name', 'qty', 'done'])), [
    ['a', '사과', 2, true],
    ['id1', '같은 id', 1, false],
    ['5', '강의 형식', 1, true],
    ['id2', '이상한 id', 1, false]
  ]);
});

test('조사: 받침에 따라 을/를, 이/가를 고른다', () => {
  assert.equal(C.quoted('사과', '을/를'), '‘사과’를');
  assert.equal(C.quoted('빵', '을/를'), '‘빵’을');
  assert.equal(C.quoted('우유', '이/가'), '‘우유’가');
  assert.equal(C.quoted('식빵', '은/는'), '‘식빵’은');
  assert.equal(C.quoted('milk', '을/를'), '‘milk’을(를)');
  assert.equal(C.quoted('콜라 2', '을/를'), '‘콜라 2’를');
  assert.equal(C.quoted('계란 3', '을/를'), '‘계란 3’을');
  assert.equal(C.quoted('물 10', '을/를'), '‘물 10’을');
});

test('원래 배열·상태를 바꾸지 않는다(불변)', () => {
  const items = addAll(['A', '사과', '우유']);
  const snapshot = JSON.stringify(items);
  C.addItem(items, { name: 'C' });
  C.addItem(items, { name: 'A' });
  C.toggleItem(items, items[0].id);
  C.updateItem(items, items[0].id, { name: 'Z' });
  C.removeItem(items, items[0].id);
  C.clearDone(items);
  C.addMany(items, C.parseBulk('사과 2, 배'));
  C.revertChanges(items, [{ id: items[0].id, before: null }]);
  C.groupByAisle(items);
  assert.equal(JSON.stringify(items), snapshot);

  let state = C.setListItems(C.emptyState(), 'x', []);
  state = C.setListItems(state, state.activeListId, items);
  const stateSnap = JSON.stringify(state);
  C.createList(state, '다이소');
  C.renameList(state, state.activeListId, '새 이름');
  C.setBudget(state, state.activeListId, 5000);
  C.removeList(C.createList(state, '다이소').state, state.activeListId);
  C.patchState(state, { history: C.recordPurchases(state.history, items, 1) });
  C.rememberAisle(state.aislePrefs, '곤약', 'pantry');
  assert.equal(JSON.stringify(state), stateSnap);
});

test('HTML 규칙: innerHTML 안 씀, 일반 <script>(모듈 아님), 외부 파일 안 불러옴', () => {
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), false);
  assert.equal(/<script[^>]*type=["']module/.test(html), false);
  assert.equal(/<script[^>]*\ssrc=|<link[^>]*stylesheet/.test(html), false);
  // CSS의 url()은 data: 그림만 쓴다(웹 글꼴·외부 그림 없음)
  const urls = html.match(/url\(\s*["']?([^"')]+)/g) || [];
  for (const u of urls) assert.match(u, /url\(\s*["']?data:/, u);
  assert.equal(/@import|@font-face/.test(html), false);
});

// ---------------------------------------------------------------- 매장 구역

test('구역 자동 분류: 자주 사는 것은 사전대로', () => {
  const cases = {
    사과: 'produce', 대파: 'produce', 삼겹살: 'meat', 고등어: 'meat', 우유: 'dairy', 계란: 'dairy', 두부: 'dairy',
    식빵: 'bakery', 과자: 'bakery', 라면: 'pantry', 간장: 'pantry', 만두: 'frozen', 아이스크림: 'frozen',
    콜라: 'drinks', 맥주: 'drinks', 휴지: 'household', 세제: 'household', 곤약: 'etc', '': 'etc'
  };
  for (const [name, aisle] of Object.entries(cases)) assert.equal(aisleOf(name), aisle, name);
});

test('구역 자동 분류: 합성어는 뒤 낱말, 조사는 무시, 한 글자 낱말은 낱말 끝에서만', () => {
  const cases = {
    사과주스: 'drinks',      // 주스가 중심
    딸기우유: 'dairy',
    초코우유: 'dairy',
    우유식빵: 'bakery',
    고추장: 'pantry',        // 고추보다 고추장이 길고 뒤에서 끝남
    고추: 'produce',
    '사과를': 'produce',      // 조사
    '양배추를': 'produce',
    '배가': 'produce',
    배터리: 'household',      // '배'로 시작해도 과일 아님
    물티슈: 'household',      // '물'로 시작해도 음료 아님
    나물: 'produce',          // '물'로 끝나도 음료 아님
    통닭: 'meat',             // 한 글자 낱말 '닭'이 낱말 끝
    딸기잼: 'pantry',
    장난감: 'etc',            // '감'으로 끝나도 과일 아님
    '냉동 블루베리': 'frozen', // '냉동'이 붙으면 냉동 칸
    '라면 5봉지': 'pantry',
    'Milk': 'dairy'
  };
  for (const [name, aisle] of Object.entries(cases)) assert.equal(aisleOf(name), aisle, name);
});

test('구역 사전: 구역은 9개(도는 순서), 같은 낱말이 두 구역에 없다', () => {
  assert.deepEqual(plain(C.AISLES.map((a) => a.id)),
    ['produce', 'meat', 'dairy', 'bakery', 'pantry', 'frozen', 'drinks', 'household', 'etc']);
  assert.equal(C.aisleName('dairy'), '유제품·계란');
  assert.equal(C.aisleName('없는구역'), '기타');
  const seen = new Map();
  for (const [aisle, words] of Object.entries(C.KEYWORDS)) {
    assert.ok(C.isAisle(aisle), aisle);
    for (const w of words.split(' ')) {
      assert.equal(seen.has(w), false, `'${w}'가 ${seen.get(w)}와 ${aisle}에 모두 있음`);
      seen.set(w, aisle);
    }
  }
});

test('구역 기억: 사용자가 고친 구역을 같은 이름에 다시 쓰고, 사전과 같으면 기억을 지운다', () => {
  let prefs = C.rememberAisle([], '곤약', 'pantry');
  assert.deepEqual(plain(prefs), [{ key: '곤약', aisle: 'pantry' }]);
  assert.equal(aisleOf('곤약', prefs), 'pantry');
  assert.equal(aisleOf(' 곤약 ', prefs), 'pantry', '공백 무시');

  // 새로 추가할 때 기억한 구역으로 들어간다
  const r = C.addItem([], { name: '곤약' }, { prefs });
  assert.equal(r.item.aisle, 'pantry');
  // 직접 고른 구역이 기억보다 먼저
  assert.equal(C.addItem([], { name: '곤약', aisle: 'frozen' }, { prefs }).item.aisle, 'frozen');

  // 다시 고치면 덮어쓰고, 사전 분류(기타)로 되돌리면 기억이 사라진다
  prefs = C.rememberAisle(prefs, '곤약', 'produce');
  assert.deepEqual(plain(prefs), [{ key: '곤약', aisle: 'produce' }]);
  assert.deepEqual(plain(C.rememberAisle(prefs, '곤약', 'etc')), []);
  // 잘못된 구역은 무시
  assert.deepEqual(plain(C.rememberAisle(prefs, '곤약', 'nope')), plain(prefs));
});

test('수정: 이름을 바꾸면 다시 분류, 구역·가격을 직접 주면 그대로, 가격을 안 주면 원래 가격 유지', () => {
  const items = addAll(['사과'], { price: 1000 });
  let r = C.updateItem(items, items[0].id, { name: '우유', qty: 1 });
  assert.equal(r.item.aisle, 'dairy');
  assert.equal(r.item.price, 1000);
  r = C.updateItem(items, items[0].id, { name: '사과', qty: 1, aisle: 'frozen', price: '' });
  assert.equal(r.item.aisle, 'frozen');
  assert.equal(r.item.price, null, '빈 가격 = 가격 지움');
  r = C.updateItem(items, items[0].id, { name: '사과', price: '천 원' });
  assert.equal(r.ok, false);
  assert.equal(r.field, 'price');
});

test('구역별 묶기: 도는 순서대로, 빈 구역 빼고, 담은 것은 따로, 구역 합계', () => {
  let items = addAll(['휴지', '우유', '사과', '곤약', '배'], { price: 1000 });
  items = C.updateItem(items, items[4].id, { name: '배', qty: 2 }).items;
  items = C.toggleItem(items, items[1].id, true); // 우유 담음
  const g = C.groupByAisle(items);
  assert.deepEqual(plain(g.groups.map((x) => [x.id, x.items.map((i) => i.name), x.sum])), [
    ['produce', ['사과', '배'], 3000],
    ['household', ['휴지'], 1000],
    ['etc', ['곤약'], 1000]
  ]);
  assert.deepEqual(plain(g.done.map((i) => i.name)), ['우유']);
  assert.deepEqual(plain(C.routeSegments(items)), [
    { id: 'produce', name: '채소·과일', total: 2, done: 0 },
    { id: 'dairy', name: '유제품·계란', total: 1, done: 1 },
    { id: 'household', name: '생활용품', total: 1, done: 0 },
    { id: 'etc', name: '기타', total: 1, done: 0 }
  ]);
});

// ---------------------------------------------------------------- 가격·예산

test('가격 읽기: 쉼표·원 허용, 비우면 null, 숫자 아니거나 범위 밖이면 오류', () => {
  assert.equal(C.parsePrice('3,500').value, 3500);
  assert.equal(C.parsePrice(' 3500원 ').value, 3500);
  assert.equal(C.parsePrice(4200).value, 4200);
  assert.equal(C.parsePrice('').value, null);
  assert.equal(C.parsePrice(undefined).value, null);
  for (const bad of ['0', '-5', '1.5', 'abc', '10000001']) assert.equal(C.parsePrice(bad).ok, false, bad);
  assert.match(C.parsePrice('abc').error, /가격은/);
  assert.equal(C.parseBudget('100,000,000').value, 100000000);
  assert.equal(C.parseBudget('100,000,001').ok, false);
  assert.equal(C.formatWon(1234567), '1,234,567원');
  assert.equal(C.formatNumber(0), '0');
});

test('금액 요약: 예상(전체)·카트(담은 것)·남은 금액, 가격 없는 것 세기, 예산 초과', () => {
  let items = addAll(['사과', '우유', '휴지']);
  items = C.updateItem(items, items[0].id, { name: '사과', qty: 3, price: '1,000' }).items;
  items = C.updateItem(items, items[1].id, { name: '우유', qty: 2, price: 2500 }).items;
  items = C.toggleItem(items, items[1].id, true);
  let s = C.summarize(items, null);
  assert.deepEqual(plain(s), {
    total: 3, done: 1, left: 2, estimate: 8000, cart: 5000, remaining: 3000,
    unpriced: 1, budget: null, over: 0, budgetLeft: null
  });
  s = C.summarize(items, 7000);
  assert.equal(s.over, 1000);
  assert.equal(s.budgetLeft, 0);
  s = C.summarize(items, 10000);
  assert.equal(s.over, 0);
  assert.equal(s.budgetLeft, 2000);
  assert.equal(C.itemTotal(items[2]), null);
});

test('중복 추가와 가격: 새 가격이 있으면 바꾸고, 없으면 원래 가격을 둔다', () => {
  let r = C.addItem([], { name: '우유', price: 2000 });
  r = C.addItem(r.items, { name: '우유' });
  assert.equal(r.item.price, 2000);
  r = C.addItem(r.items, { name: '우유', price: '2,400' });
  assert.equal(r.item.price, 2400);
  assert.equal(r.item.qty, 3);
});

// ---------------------------------------------------------------- 산 것 기록

test('산 것 기록: 정리할 때마다 횟수·마지막 날짜·가격을 남긴다', () => {
  const items = addAll(['우유', '계란'], { price: 2000 });
  let h = C.recordPurchases([], items, 100);
  h = C.recordPurchases(h, [{ ...items[0], price: null, name: ' 우유 ' }], 200);
  assert.deepEqual(plain(h.map((e) => [e.key, e.count, e.lastAt, e.price, e.aisle])), [
    ['우유', 2, 200, 2000, 'dairy'],   // 가격을 모르면 지난 가격 유지
    ['계란', 1, 100, 2000, 'dairy']
  ]);
  // 너무 많으면 오래된 것부터 버린다
  const many = Array.from({ length: C.HISTORY_MAX + 5 }, (_, i) => ({ name: '물건' + i, qty: 1, aisle: 'etc', price: null }));
  const big = C.recordPurchases([], many.slice(0, 5), 1).concat([]);
  const full = C.recordPurchases(big, many.slice(5), 2);
  assert.equal(full.length, C.HISTORY_MAX);
  assert.equal(full.some((e) => e.name === '물건0'), false);
});

test('다시 담기 칩: 자주 사는 것(2번 이상)과 최근 산 것, 지금 살 것에 있는 이름은 뺀다', () => {
  const mk = (name, count, lastAt) => ({ key: C.nameKey(name), name, count, lastAt, aisle: C.classifyAisle(name), price: null, qty: 1 });
  const history = [mk('우유', 5, 10), mk('계란', 2, 50), mk('사과', 1, 40), mk('휴지', 1, 60), mk('두부', 3, 20)];
  let items = addAll(['두부']);
  let p = C.quickPicks(history, items, 8);
  assert.deepEqual(plain(p.frequent.map((e) => e.name)), ['우유', '계란']); // 두부는 목록에 있어서 뺌
  assert.deepEqual(plain(p.recent.map((e) => e.name)), ['휴지', '사과']);
  // 담은(체크한) 것은 '지금 살 것'이 아니므로 다시 보인다
  items = C.toggleItem(items, items[0].id, true);
  p = C.quickPicks(history, items, 2);
  assert.deepEqual(plain(p.frequent.map((e) => e.name)), ['우유', '두부']);
  assert.deepEqual(plain(C.quickPicks([], [], 8)), { frequent: [], recent: [] });
});

// ---------------------------------------------------------------- 여러 개 한 번에 / 보내기

test('한 줄 읽기: 수량(3개·x2·5봉지·두 개), 무게는 메모로, 괄호는 메모, 가격', () => {
  const cases = [
    ['사과 3개 (작은 걸로)', { name: '사과', qty: 3, memo: '작은 걸로', price: null }],
    ['우유 2', { name: '우유', qty: 2, memo: '', price: null }],
    ['우유 x2', { name: '우유', qty: 2, memo: '', price: null }],
    ['라면 5봉지', { name: '라면', qty: 5, memo: '', price: null }],
    ['우유 두 개', { name: '우유', qty: 2, memo: '', price: null }],
    ['삼겹살 600g', { name: '삼겹살', qty: 1, memo: '600g', price: null }],
    ['물 2L 6병', { name: '물', qty: 6, memo: '2L', price: null }],
    ['계란 30구', { name: '계란', qty: 1, memo: '30구', price: null }],
    ['우유 2 1,500원', { name: '우유', qty: 2, memo: '', price: 1500 }],
    ['- [ ] 두부', { name: '두부', qty: 1, memo: '', price: null }],
    ['1. 콜라 1.5L', { name: '콜라', qty: 1, memo: '1.5L', price: null }],
    ['비타500', { name: '비타500', qty: 1, memo: '', price: null }], // 띄어쓰기 없는 숫자는 이름
    ['2080치약 2개', { name: '2080치약', qty: 2, memo: '', price: null }]
  ];
  for (const [text, want] of cases) assert.deepEqual(plain(C.parseLine(text)), want, text);
  assert.equal(C.parseLine('   '), null);
  assert.equal(C.parseLine('우유 5000').qty, 999, '수량은 999까지');
});

test('여러 개 읽기: 쉼표·줄바꿈으로 나누고, 천 단위 쉼표는 나누지 않고, 머리 줄은 건너뛴다', () => {
  const r = C.parseBulk('우유 2, 계란, 사과 3개\n[채소·과일]\n- 대파\n\n# 메모 줄\n계란 1,000원,식빵；잼');
  assert.deepEqual(plain(r.map((e) => [e.name, e.qty, e.price])), [
    ['우유', 2, null], ['계란', 1, null], ['사과', 3, null], ['대파', 1, null], ['계란', 1, 1000], ['식빵', 1, null], ['잼', 1, null]
  ]);
  assert.deepEqual(plain(C.parseBulk('')), []);
  assert.equal(C.parseBulk(Array.from({ length: 150 }, (_, i) => 'x' + i).join(',')).length, 100);
});

test('여러 개 추가와 되돌리기: 새것은 빼고, 수량만 늘린 것은 원래대로', () => {
  const base = addAll(['우유']);
  const newId = ids('n');
  const r = C.addMany(base, C.parseBulk('우유 2, 계란, 사과 3개, 계란'), { newId });
  assert.deepEqual(plain({ added: r.added, merged: r.merged, total: r.total }), { added: 2, merged: 2, total: 4 });
  assert.deepEqual(plain(pick(r.items, ['name', 'qty', 'aisle'])), [
    ['우유', 3, 'dairy'], ['계란', 2, 'dairy'], ['사과', 3, 'produce']
  ]);
  assert.equal(r.changes.length, 3, '같은 아이템은 한 번만 기록');
  const back = C.revertChanges(r.items, r.changes);
  assert.deepEqual(plain(back), plain(base));
  assert.equal(C.addMany(base, [{ name: '' }]).total, 0);
});

test('글로 보내기: 남은 것만 구역별로, 다시 붙여 넣으면 같은 항목', () => {
  let items = addAll(['휴지', '사과', '우유']);
  items = C.updateItem(items, items[1].id, { name: '사과', qty: 3, memo: '작은 걸로', price: 1000 }).items;
  items = C.toggleItem(items, items[2].id, true); // 우유는 담음 → 빠짐
  const text = C.formatListText('마트', items);
  assert.equal(text, '[마트] 살 것 2개, 예상 3,000원\n\n[채소·과일]\n- 사과 3개 (작은 걸로)\n\n[생활용품]\n- 휴지');
  assert.deepEqual(plain(C.parseBulk(text).map((e) => [e.name, e.qty, e.memo])), [['사과', 3, '작은 걸로'], ['휴지', 1, '']]);
  assert.equal(C.formatListText('마트', []), '[마트] 살 것이 없어요');
});

// ---------------------------------------------------------------- 여러 목록

test('목록 만들기·이름 바꾸기: 빈 이름·같은 이름은 막고, 만든 목록을 연다', () => {
  let state = C.emptyState({ newListId: () => 'l1' });
  assert.equal(state.lists[0].name, '마트');
  let r = C.createList(state, ' 다이소 ', { newListId: () => 'l2' });
  assert.equal(r.ok, true);
  assert.equal(r.state.activeListId, 'l2');
  assert.deepEqual(plain(r.state.lists.map((l) => l.name)), ['마트', '다이소']);
  state = r.state;
  assert.equal(C.createList(state, '').ok, false);
  assert.match(C.createList(state, '마트').error, /이미 있는 목록/);
  r = C.renameList(state, 'l2', '다이소 생활');
  assert.equal(C.activeList(r.state).name, '다이소 생활');
  assert.equal(C.renameList(state, 'l2', '다이소').ok, true, '자기 이름 그대로는 괜찮다');
  assert.equal(C.renameList(state, 'l2', '마트').ok, false);
  // 20개까지
  let s = C.emptyState();
  for (let i = 1; i < C.LISTS_MAX; i++) s = C.createList(s, '목록' + i).state;
  assert.equal(s.lists.length, C.LISTS_MAX);
  assert.match(C.createList(s, '하나 더').error, /20개까지/);
});

test('목록 지우기와 되돌리기: 하나뿐이면 못 지움, 지우면 옆 목록을 열고, 되돌리면 제자리', () => {
  let state = C.emptyState({ newListId: () => 'a' });
  assert.equal(C.removeList(state, 'a').ok, false);
  state = C.createList(state, 'B', { newListId: () => 'b' }).state;
  state = C.createList(state, 'C', { newListId: () => 'c' }).state;
  state = C.setActiveList(state, 'b');
  state = C.setListItems(state, 'b', addAll(['우유']));
  const r = C.removeList(state, 'b');
  assert.equal(r.ok, true);
  assert.deepEqual(plain(r.state.lists.map((l) => l.id)), ['a', 'c']);
  assert.equal(r.state.activeListId, 'c');
  const back = C.restoreList(r.state, r.removed);
  assert.deepEqual(plain(back.lists.map((l) => l.id)), ['a', 'b', 'c']);
  assert.equal(back.activeListId, 'b');
  assert.equal(back.lists[1].items[0].name, '우유');
  assert.equal(C.restoreList(back, r.removed), back, '이미 있으면 그대로');
  assert.equal(C.setActiveList(back, 'nope'), back);
});

test('예산: 목록마다 따로, 비우면 지움, 잘못된 값은 오류', () => {
  let state = C.createList(C.emptyState({ newListId: () => 'a' }), 'B', { newListId: () => 'b' }).state;
  let r = C.setBudget(state, 'a', '50,000원');
  assert.equal(r.budget, 50000);
  state = r.state;
  assert.equal(C.getList(state, 'a').budget, 50000);
  assert.equal(C.getList(state, 'b').budget, null);
  r = C.setBudget(state, 'a', '');
  assert.equal(C.getList(r.state, 'a').budget, null);
  r = C.setBudget(state, 'a', '오만원');
  assert.equal(r.ok, false);
  assert.match(r.error, /예산은/);
  assert.equal(C.setBudget(state, 'zz', 1).ok, false);
});

// ---------------------------------------------------------------- 옮기기(마이그레이션)

test('옮기기: 예전 키(study06.shoppingList.v1)의 목록을 하나도 잃지 않고 새 형식으로', () => {
  const v1 = JSON.stringify({
    version: 1,
    items: [
      { id: 'iabc1', name: '사과', qty: 3, memo: '작은 걸로', done: false, createdAt: 11 },
      { id: 'iabc2', name: '우유', qty: 1, memo: '', done: true, createdAt: 12 },
      { id: 'iabc3', name: '휴지', qty: 2, memo: '30롤', done: false, createdAt: 13 }
    ]
  });
  const r = C.parseState(v1, { newListId: () => 'l1' });
  assert.equal(r.error, undefined);
  assert.equal(r.migrated, true);
  assert.equal(r.state.version, 2);
  assert.equal(r.state.activeListId, 'l1');
  assert.equal(r.state.lists.length, 1);
  assert.equal(r.state.lists[0].name, '마트');
  assert.equal(r.state.lists[0].budget, null);
  assert.deepEqual(plain(r.state.lists[0].items), [
    { id: 'iabc1', name: '사과', qty: 3, memo: '작은 걸로', price: null, aisle: 'produce', done: false, createdAt: 11 },
    { id: 'iabc2', name: '우유', qty: 1, memo: '', price: null, aisle: 'dairy', done: true, createdAt: 12 },
    { id: 'iabc3', name: '휴지', qty: 2, memo: '30롤', price: null, aisle: 'household', done: false, createdAt: 13 }
  ]);
  assert.deepEqual(plain({ h: r.state.history, p: r.state.aislePrefs }), { h: [], p: [] });
  // 옮긴 결과를 저장했다 읽어도 같다(다시 옮기지 않음)
  const again = C.parseState(C.serializeState(r.state));
  assert.equal(again.migrated, undefined);
  assert.deepEqual(plain(again.state), plain(r.state));
  // 배열 형식, 강의 예제 형식도 옮긴다
  assert.deepEqual(plain(C.parseState('[{"text":"빵","completed":true}]').state.lists[0].items.map((i) => [i.name, i.done, i.aisle])), [['빵', true, 'bakery']]);
  // 망가진 값은 error + 빈 목록 하나
  const bad = C.parseState('{broken');
  assert.equal(bad.error, 'corrupt');
  assert.equal(bad.state.lists.length, 1);
  assert.equal(bad.state.lists[0].items.length, 0);
  assert.equal(C.parseState(null).state.lists.length, 1);
});

test('새 형식 읽기: 망가진 목록·기록·구역 기억을 다듬는다', () => {
  const r = C.parseState(JSON.stringify({
    version: 2,
    activeListId: 'nope',
    lists: [
      { id: 'a', name: '마트', budget: '3만', items: [{ id: 'x', name: '사과', price: -3, aisle: 'moon' }] },
      { id: 'a', name: '마트', budget: 20000, items: 'x' },     // id·이름 중복 → 새 id, '마트 2'
      null,
      { name: '', items: [] }                                  // 이름 없음 → '목록 3'
    ],
    history: [{ name: '우유', count: 'x', lastAt: 'y' }, { name: '우유', count: 4 }, { name: '' }, 5],
    aislePrefs: [{ key: '곤약', aisle: 'pantry' }, { key: '곤약', aisle: 'frozen' }, { key: 'x', aisle: 'moon' }]
  }), { newListId: ids('n') });
  const s = r.state;
  assert.equal(r.error, undefined);
  assert.deepEqual(plain(s.lists.map((l) => [l.id, l.name, l.budget, l.items.length])), [
    ['a', '마트', null, 1], ['n1', '마트 2', 20000, 0], ['n2', '목록 3', null, 0]
  ]);
  assert.equal(s.activeListId, 'a', '없는 목록이면 첫 목록');
  assert.deepEqual(plain(pick(s.lists[0].items, ['price', 'aisle'])), [[null, 'produce']]);
  assert.deepEqual(plain(s.history.map((e) => [e.name, e.count, e.lastAt, e.aisle])), [['우유', 1, 0, 'dairy']]);
  assert.deepEqual(plain(s.aislePrefs), [{ key: '곤약', aisle: 'pantry' }]);
  assert.equal(C.parseState('{"version":2,"lists":[]}').state.lists.length, 1, '목록이 없으면 빈 목록 하나');
});
