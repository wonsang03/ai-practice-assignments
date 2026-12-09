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

function ids() {
  let n = 0;
  return () => 'id' + ++n;
}

function addAll(names) {
  const newId = ids();
  let items = [];
  for (const name of names) {
    const r = C.addItem(items, { name }, { newId, now: 1 });
    assert.equal(r.ok, true);
    items = r.items;
  }
  return items;
}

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

test('저장 형식: 저장했다 읽으면 같다', () => {
  let items = addAll(['사과', '우유']);
  items = C.toggleItem(items, items[1].id, true);
  const parsed = C.parse(C.serialize(items));
  assert.equal(parsed.error, undefined);
  assert.deepEqual(plain(parsed.items), plain(items));
});

test('저장 값이 망가졌으면 빈 목록 + error, 이상한 항목은 걸러 낸다', () => {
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
      { text: '강의 형식', completed: true, id: 5 } // 강의 예제 형식 { text, completed }
    ]
  }), { newId });
  assert.equal(r.error, undefined);
  assert.deepEqual(plain(r.items.map((i) => [i.id, i.name, i.qty, i.done])), [
    ['a', '사과', 2, true],
    ['id1', '같은 id', 1, false],
    ['5', '강의 형식', 1, true]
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

test('원래 배열을 바꾸지 않는다(불변)', () => {
  const items = addAll(['A', 'B']);
  const snapshot = JSON.stringify(items);
  C.addItem(items, { name: 'C' });
  C.addItem(items, { name: 'A' });
  C.toggleItem(items, items[0].id);
  C.updateItem(items, items[0].id, { name: 'Z' });
  C.removeItem(items, items[0].id);
  C.clearDone(items);
  assert.equal(JSON.stringify(items), snapshot);
});

test('HTML 규칙: innerHTML 안 씀, 일반 <script>(모듈 아님), 외부 파일 안 불러옴', () => {
  assert.equal(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html), false);
  assert.equal(/<script[^>]*type=["']module/.test(html), false);
  assert.equal(/<script[^>]*\ssrc=|<link[^>]*stylesheet/.test(html), false);
});
