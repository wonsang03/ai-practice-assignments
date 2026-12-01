// Created: 2026-12-01
// 핀 안내(pin-guide.js)와 공간별 핀 규칙 시험. 실행: node --test tests/*.test.js (Project 폴더에서)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const PG = require("../web/js/pin-guide.js");
const P = require("../web/js/pins.js");

function box(w, d, cx = 0, cy = 0) {
  const r = G.defaultRoom(1.51);
  const x0 = -w / 2 + cx, x1 = w / 2 + cx, y0 = -d / 2 + cy, y1 = d / 2 + cy;
  r.corners = [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];
  r.ceilingHeight = 2.3;
  return r;
}

test("들기·줌 표: 좁은 공간 방 전체 핀은 0.5× 가로, 배수구는 세로 1×", () => {
  assert.deepEqual(PG.holdFor("coverage", "small"), { hold: "landscape", zoom: 0.5 });
  assert.deepEqual(PG.holdFor("coverage", "normal"), { hold: "landscape", zoom: 1 });
  assert.deepEqual(PG.holdFor("drain", "small"), { hold: "portrait", zoom: 1 });
  assert.deepEqual(PG.holdFor("door", "small"), { hold: "portrait", zoom: 0.5 });
  assert.deepEqual(PG.holdFor("closet", "small"), { hold: "portrait", zoom: 1 });
  assert.deepEqual(PG.holdFor("fixture-high", "small"), { hold: "portrait", zoom: 1 });
  assert.equal(PG.FOV["landscape-1"].hfov, 67);
  assert.equal(PG.FOV["landscape-1"].aspect, 0.75);
  assert.equal(PG.FOV["landscape-0.5"].hfov, 100);
});

test("작은 현관(1.2×1.3 m)·화장실(0.9×1.2 m)에서도 핀이 나오고 예외가 없다", () => {
  const ent = box(1.2, 1.3, 0, 0.1);
  ent.openings = [
    { id: "d1", type: "door", wall: 2, offset: 0.15, width: 0.9, height: 2.05, sill: 0, hinge: "start" },
    { id: "d2", type: "door", wall: 0, offset: 0.2, width: 0.8, height: 2.05, sill: 0, hinge: "end" }
  ];
  ent.furniture = [{ id: "s", type: "shoe_cabinet", label: "신발장", x: -0.425, y: 0.2, w: 0.9, d: 0.35, h: 1.2, rot: -Math.PI / 2 }];
  const wc = box(0.9, 1.2, 0, 0.2);
  wc.openings = [{ id: "d1", type: "door", wall: 2, offset: 0.1, width: 0.7, height: 2.0, sill: 0, hinge: "start" }];
  wc.furniture = [{ id: "t", type: "toilet", label: "변기", x: 0.15, y: 0.475, w: 0.4, d: 0.65, h: 0.75, rot: 0 }];
  for (const [name, r] of [["현관", ent], ["화장실", wc]]) {
    const res = P.computePins(r, { profile: "small" });
    assert.ok(res.pins.length >= 1, `${name}: 핀 없음`);
    const cov = res.pins.filter((p) => p.kind === "coverage");
    assert.ok(cov.length <= 3, `${name}: 방 전체 핀 ${cov.length}`);
    cov.forEach((p) => { assert.equal(p.zoom, 0.5); assert.equal(p.hfov, 100); });
    res.pins.forEach((p) => {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.yaw), `${name}: 좌표`);
      if (!G.pointInPolygon([p.x, p.y], r.corners)) assert.equal(p.threshold, true, `${name}: 방 밖 핀은 문턱 자리여야 함`);
    });
  }
});

test("문턱 자리에서는 열린 문을 지나 공간 안이 보인다", () => {
  const r = box(1.2, 1.4);
  r.openings = [{ id: "d1", type: "door", wall: 2, offset: 0.25, width: 0.7, height: 2.0, sill: 0, hinge: "start" }];
  // 문(아래 벽 y=-0.7, x -0.35..0.35) 바로 밖에서 안쪽 위 벽을 본다
  const outside = [0, -0.85];
  const target = { kind: "wall", wall: 0, p: [0, 0.7], z: 1.2, n: [0, -1], weight: 1 };
  assert.ok(P.visibility(r, outside, 1.3, target, Object.assign({}, P.DEFAULTS, { minDist: 0.3 })) > 0);
  // 문이 아닌 곳(벽 너머)에서는 안 보인다
  assert.equal(P.visibility(r, [0.55, -0.85], 1.3, target, Object.assign({}, P.DEFAULTS, { minDist: 0.3 })), 0);
});

// ───── Task 9: 자세한 핀(서는 곳·바라볼 것·확인할 것)과 공간별 규칙 핀 ─────
const BATH = require("../web/samples/bath_a.json");
const BALCONY = require("../web/samples/balcony_a.json");
const NO_NUM_OR_SIDE = /\d+(\.\d+)?\s*m\b|왼쪽|오른쪽/;

test("화장실: 변기·세면대·샤워 설비 핀과 배수구·환풍기 핀, 방 전체 핀은 0.5×", () => {
  const r = JSON.parse(JSON.stringify(BATH));
  const res = P.computePins(r, { profile: "small", spaceType: "bathroom", shotHeight: 1.3 });
  const kinds = res.pins.map((p) => p.kind);
  const fixtures = res.pins.filter((p) => p.kind === "fixture");
  assert.ok(fixtures.length >= 3, `설비 핀 ${fixtures.length}`);
  for (const t of ["변기", "세면대", "샤워부스"]) assert.ok(fixtures.some((p) => p.label.includes(t)), `${t} 핀 없음`);
  assert.ok(kinds.includes("drain"), "배수구 핀 없음");
  assert.ok(kinds.includes("vent"), "환풍기 핀 없음");
  res.pins.filter((p) => p.kind === "coverage").forEach((p) => assert.equal(p.zoom, 0.5));
  res.pins.forEach((p) => {
    assert.ok(Array.isArray(p.checks) && p.checks.length >= 1 && p.checks.length <= 4, `${p.label} 확인할 것 ${p.checks}`);
    assert.ok(p.closeup && p.target && p.stand, `${p.label} 안내 비어 있음`);
    assert.ok(!NO_NUM_OR_SIDE.test(p.stand), `서는 곳에 m·왼쪽·오른쪽: ${p.stand}`);
  });
  const drain = res.pins.find((p) => p.kind === "drain");
  assert.ok(drain.pitch < -0.6, "배수구는 아래를 본다");
  assert.equal(drain.hold, "portrait");
  const door = res.pins.find((p) => p.kind === "door");
  assert.ok(door.checks.some((c) => c.includes("문틀 아래")), "화장실 문은 문틀 아래 부식을 본다");
});

test("베란다: 배수구 핀은 문에서 먼 바닥 구석을 본다", () => {
  const r = JSON.parse(JSON.stringify(BALCONY));
  const res = P.computePins(r, { profile: "small", spaceType: "balcony" });
  const drain = res.pins.find((p) => p.kind === "drain");
  assert.ok(drain, "배수구 핀 없음");
  const door = r.openings.find((o) => o.type === "door");
  const e = G.openingEnds(r, door), mid = G.scale(G.add(e[0], e[1]), 0.5);
  const aim = [drain.x + Math.sin(drain.yaw), drain.y + Math.cos(drain.yaw)];
  assert.ok(G.dist(aim, mid) > G.dist([drain.x, drain.y], mid), "문 반대쪽을 향함");
  assert.ok(res.pins.some((p) => p.kind === "fixture" && p.label.includes("보일러") && p.hold === "portrait"), "벽걸이 보일러는 세로로 올려다봄");
});

test("현관 공간이 없으면 바깥 문이 있는 방에 현관문 안쪽 핀", () => {
  const r = G.defaultRoom(1.4);
  r.corners = [[-1.6, 2.4], [1.7, 2.4], [1.7, -2.2], [-1.6, -2.2]];
  r.openings = [{ id: "d1", type: "door", wall: 2, offset: 0.4, width: 0.9, height: 2.05, sill: 0, hinge: "start", to: "outside" }];
  const res = P.computePins(r, { frontDoor: true });
  const fd = res.pins.find((p) => p.kind === "door" && p.label.includes("현관문") && p.label.includes("안쪽"));
  assert.ok(fd, "현관문 안쪽 핀 없음");
  assert.ok(fd.checks.some((c) => c.includes("도어락")));
  assert.ok(!P.computePins(r, {}).pins.some((p) => p.label.includes("안쪽") && p.label.includes("현관문")), "frontDoor가 아니면 없음");
});

test("문이 있는 벽 이름은 이어지는 공간으로", () => {
  const r = G.defaultRoom(1.4);
  r.corners = [[-1.6, 2.4], [1.7, 2.4], [1.7, -2.2], [-1.6, -2.2]];
  r.openings = [{ id: "d1", type: "door", wall: 2, offset: 0.4, width: 0.9, height: 2.05, sill: 0, hinge: "start", to: "s2" }];
  assert.equal(P.describeView(r, [0, 0], Math.PI, { linkNames: { s2: "화장실" } }).label, "화장실 문 쪽 벽");
  r.openings[0].to = "outside";
  assert.equal(P.describeView(r, [0, 0], Math.PI, {}).label, "현관문 쪽 벽");
  delete r.openings[0].to;
  assert.equal(P.describeView(r, [0, 0], Math.PI, {}).label, "문 쪽 벽");
});

test("서는 곳 문장: 걸음, 앞/옆, 바로, 문턱", () => {
  const r = G.defaultRoom(1.4);
  r.corners = [[-1.5, 2.0], [1.5, 2.0], [1.5, -2.0], [-1.5, -2.0]];
  r.openings = [{ id: "d1", type: "door", wall: 2, offset: 0.4, width: 0.9, height: 2.05, sill: 0, hinge: "start", to: "outside" }];
  r.furniture = [{ id: "b", type: "bed", label: "침대", x: 1.0, y: 1.0, w: 2.0, d: 1.1, h: 0.5, rot: Math.PI / 2 }];
  assert.equal(PG.standText(r, [-0.4, 1.0], {}), "침대 앞, 1걸음");
  assert.equal(PG.standText(r, [0.3, 1.0], {}), "침대 바로 앞");
  assert.equal(PG.standText(r, [-0.3, -1.85], {}), "현관문 옆, 1걸음");
  assert.equal(PG.standText(r, [0.6, -2.2], { threshold: true, spaceName: "화장실" }), "화장실 문턱에서");
});

test("방 전체 핀의 확인할 것: 벽 + 덮은 바닥 + 보이는 창, 4개까지", () => {
  assert.deepEqual(PG.coverageChecks({ wall: 3, floor: 0, window: false }), PG.CHECKS.wall.slice(0, 3));
  const c = PG.coverageChecks({ wall: 2, floor: 4, window: true });
  assert.equal(c.length, 4);
  assert.ok(c.includes(PG.CHECKS.floor[0]) && c.includes(PG.CHECKS.window[0]));
});
