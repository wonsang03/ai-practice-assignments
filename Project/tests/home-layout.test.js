// Created: 2026-12-01
// 문 연결 옮기기·집 전체 배치도(home-layout.js) 시험. 실행: node --test tests/*.test.js (Project 폴더에서)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const H = require("../web/js/home-layout.js");

function room(openings) {
  const r = G.defaultRoom(1.5);
  r.corners = [[-1.5, 2.0], [1.5, 2.0], [1.5, -2.0], [-1.5, -2.0]];
  r.openings = openings;
  return r;
}
const door = (id, wall, offset, extra) => Object.assign({ id, type: "door", wall, offset, width: 0.9, height: 2.05, sill: 0, hinge: "start" }, extra || {});
const win = (id, wall, offset) => ({ id, type: "window", wall, offset, width: 0.9, height: 1.2, sill: 0.9 });

test("AI를 다시 돌려도 방위가 가까운 문에 연결이 옮겨진다", () => {
  const old = room([door("d1", 2, 1.0, { to: "s2" })]);
  // n1: 같은 벽에서 0.5 m 옆(방위 약 14° 차이), n2: 오른쪽 벽(100° 넘게 차이), n3: 예전 문 자리의 창(종류가 다름)
  const neu = room([door("n1", 2, 1.5), door("n2", 1, 1.0), win("n3", 2, 1.0)]);
  H.carryLinks(old, neu);
  assert.equal(neu.openings[0].to, "s2");
  assert.equal(neu.openings[1].to, undefined);
  assert.equal(neu.openings[2].to, undefined, "창과 문은 섞이지 않는다");
});

test("방위가 20° 넘게 다르면 옮기지 않는다", () => {
  const old = room([door("d1", 2, 1.0, { to: "outside" })]);
  const neu = room([door("n1", 3, 0.6)]);   // 왼쪽 벽: 약 58° 차이
  const lost = H.carryLinks(old, neu);
  assert.equal(neu.openings[0].to, undefined);
  assert.equal(lost, 1, "옮기지 못한 연결 수");
});

test("새 문 하나는 연결을 하나만 받는다(더 가까운 것)", () => {
  const old = room([door("a", 2, 1.0, { to: "s2" }), door("b", 2, 1.6, { to: "s3" })]);
  const neu = room([door("n1", 2, 1.55)]);
  const lost = H.carryLinks(old, neu);
  assert.equal(neu.openings[0].to, "s3");
  assert.equal(lost, 1);
});

// ───── Task 13: 문 맞대기 배치도 ─────
function boxRoom(w, d) {
  const r = G.defaultRoom(1.5);
  r.corners = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
  r.openings = [];
  return r;
}
const sp = (id, type, room) => ({ id, type, name: id, room });
const place = (res, id) => res.placed.find((p) => p.id === id);
function outwardHome(res, space, o) {
  const pl = place(res, space.id), w = G.wall(space.room, o.wall);
  return H.dirToHome(pl, G.scale(w.inward, -1));
}
function midHome(res, space, o) { return H.toHome(place(res, space.id), H.openingMid(space.room, o)); }

test("문으로 이은 두 공간: 문 가운데가 벽 두께만큼 떨어지고 법선이 마주 본다", () => {
  for (const bWall of [0, 1, 3]) {   // B 쪽 문이 어느 벽에 있든(공간마다 축이 제멋대로)
    const A = sp("A", "room", boxRoom(3, 4)), B = sp("B", "bathroom", boxRoom(1.4, 2.0));
    A.room.openings = [door("a1", 2, 1.0, { to: "outside" }), door("a2", 3, 1.5, { to: "B" })];
    B.room.openings = [Object.assign(door("b1", bWall, 0.3, { to: "A" }), { width: 0.7 })];
    const res = H.placeSpaces([A, B], { wall: 0.15 });
    assert.deepEqual(res.unlinked, []);
    const d = G.dist(midHome(res, A, A.room.openings[1]), midHome(res, B, B.room.openings[0]));
    assert.ok(Math.abs(d - 0.15) < 0.01, `B 문 벽 ${bWall}: 문 사이 ${d}`);
    const dot = G.dot(outwardHome(res, A, A.room.openings[1]), outwardHome(res, B, B.room.openings[0]));
    assert.ok(dot < -0.999, `법선 내적 ${dot}`);
  }
});

test("창으로 이은 베란다도 붙는다", () => {
  const A = sp("A", "room", boxRoom(3, 4)), B = sp("B", "balcony", boxRoom(1.2, 3.2));
  A.room.openings = [win("w1", 0, 0.6), door("a1", 2, 1.0, { to: "outside" })];
  A.room.openings[0].to = "B";
  B.room.openings = [door("b1", 3, 1.1, { to: "A" })];
  const res = H.placeSpaces([A, B]);
  assert.deepEqual(res.unlinked, []);
  const d = G.dist(midHome(res, A, A.room.openings[0]), midHome(res, B, B.room.openings[0]));
  assert.ok(Math.abs(d - 0.15) < 0.01, `창-문 사이 ${d}`);
});

test("한쪽만 표시돼도 B의 문이 하나면 붙고, 여럿이면 연결 안 됨", () => {
  const A = sp("A", "room", boxRoom(3, 4)), B = sp("B", "bathroom", boxRoom(1.4, 2.0));
  A.room.openings = [door("a2", 3, 1.5, { to: "B" })];
  B.room.openings = [door("b1", 2, 0.3)];
  assert.deepEqual(H.placeSpaces([A, B]).unlinked, []);
  B.room.openings.push(door("b2", 0, 0.3));
  assert.deepEqual(H.placeSpaces([A, B]).unlinked, ["B"]);
});

test("연결 없는 공간·안 찍은 공간·시작용 사각형", () => {
  const A = sp("A", "room", boxRoom(3, 4)), C = sp("C", "utility", boxRoom(1.5, 1.5));
  A.room.openings = [door("a1", 2, 1.0)];
  const res = H.placeSpaces([A, C, sp("N", "bathroom", null), sp("D", "room", G.defaultRoom(1.5))]);
  assert.equal(res.start, "A");
  assert.deepEqual(res.placed.map((p) => p.id), ["A"]);
  assert.deepEqual(res.unlinked, ["C"]);
  assert.deepEqual(H.placeSpaces([]), { placed: [], unlinked: [], start: null });
});

test("바깥 문이 아래를 향하게 집 전체를 돌린다", () => {
  const A = sp("A", "room", boxRoom(3, 4)), B = sp("B", "bathroom", boxRoom(1.4, 2.0));
  A.room.openings = [door("a1", 1, 1.0, { to: "outside" }), door("a2", 3, 1.5, { to: "B" })];   // 바깥 문이 오른쪽 벽에
  B.room.openings = [door("b1", 0, 0.3, { to: "A" })];
  const res = H.placeSpaces([B, A]);
  assert.equal(res.start, "A", "바깥 문이 있는 공간에서 시작");
  const n = outwardHome(res, A, A.room.openings[0]);
  assert.ok(n[1] < -0.99, `바깥 문 법선 ${n}`);
  const d = G.dist(midHome(res, A, A.room.openings[1]), midHome(res, B, B.room.openings[0]));
  assert.ok(Math.abs(d - 0.15) < 0.01, "돌린 뒤에도 맞대어 있음");
});
