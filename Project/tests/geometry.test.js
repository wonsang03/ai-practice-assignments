// Created: 2026-11-27
// 실행: node --test Project/tests/   (설치 필요 없음, Node 18+)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const P = require("../web/js/pins.js");

const close = (a, b, eps = 1e-6, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ""} ${a} vs ${b}`);

function sampleRoom() {
  const r = G.defaultRoom(1.4);
  r.corners = [[-1.6, 2.4], [1.7, 2.4], [1.7, -2.2], [-1.6, -2.2]]; // 3.3 x 4.6, 시계 방향
  r.ceilingHeight = 2.4;
  r.openings = [
    { id: "d1", type: "door", wall: 2, offset: 0.4, width: 0.9, height: 2.05, sill: 0, hinge: "start" },
    { id: "w1", type: "window", wall: 0, offset: 1.0, width: 1.4, height: 1.2, sill: 0.9 }
  ];
  r.furniture = [
    { id: "f1", type: "bed", label: "침대", x: 1.15, y: 1.0, w: 2.0, d: 1.1, h: 0.5, rot: Math.PI / 2 },
    { id: "f2", type: "wardrobe", label: "옷장", x: -1.3, y: -1.2, w: 1.0, d: 0.6, h: 2.0, rot: -Math.PI / 2 },
    { id: "f3", type: "desk", label: "책상", x: -1.3, y: 1.3, w: 1.2, d: 0.6, h: 0.75, rot: -Math.PI / 2 }
  ];
  return r;
}

test("파노라마 각도 ↔ u,v 왕복", () => {
  for (const [u, v] of [[0.5, 0.5], [0.1, 0.8], [0.93, 0.2], [0.0, 0.6]]) {
    const a = G.uvToAngles(u, v), b = G.anglesToUv(a.theta, a.phi);
    close(b.u, u); close(b.v, v);
  }
  // θ=0은 +y(앞), θ=90°는 +x(오른쪽)
  const front = G.dirFromAngles(0, 0), right = G.dirFromAngles(Math.PI / 2, 0);
  close(front[1], 1); close(right[0], 1);
});

test("바닥 점 ↔ 파노라마 왕복, 천장 높이 계산", () => {
  const h = 1.4;
  for (const p of [[1, 2], [-2.5, 0.4], [0.3, -3]]) {
    const uv = G.uvFromPoint(p[0], p[1], 0, h);
    assert.ok(uv.v > 0.5, "바닥 점은 지평선 아래");
    const q = G.floorPointFromUv(uv.u, uv.v, h);
    close(q[0], p[0], 1e-9); close(q[1], p[1], 1e-9);
    const top = G.uvFromPoint(p[0], p[1], 2.4, h);
    close(G.ceilingHeightFromPair(uv.v, top.v, h), 2.4, 1e-9);
  }
  assert.equal(G.floorPointFromUv(0.3, 0.4, h), null, "지평선 위는 바닥이 아님");
});

test("모서리 순서: θ 증가 순서가 시계 방향(넓이 음수)", () => {
  const r = sampleRoom();
  assert.ok(G.signedArea(r.corners) < 0);
  assert.ok(G.signedArea(G.toClockwise(r.corners.slice().reverse())) < 0);
  const thetas = r.corners.map((c) => Math.atan2(c[0], c[1]));
  const sorted = G.sortByTheta(r.corners).map((c) => Math.atan2(c[0], c[1]));
  assert.deepEqual(sorted, thetas.slice().sort((a, b) => a - b));
});

test("벽 안쪽 법선은 방 안을 가리킨다", () => {
  const r = sampleRoom();
  G.walls(r).forEach((w) => {
    const mid = G.scale(G.add(w.a, w.b), 0.5);
    assert.ok(G.pointInPolygon(G.add(mid, G.scale(w.inward, 0.1)), r.corners), `벽 ${w.i}`);
  });
});

test("가구 축: rot=0이면 폭이 x, 시계 방향 90°면 폭이 -y", () => {
  const f = { x: 0, y: 0, w: 2, d: 1, h: 0.5, rot: 0 };
  const c0 = G.furnitureCorners(f);
  close(Math.max(...c0.map((p) => p[0])), 1); close(Math.max(...c0.map((p) => p[1])), 0.5);
  const ax = G.furnitureAxes({ rot: Math.PI / 2 });
  close(ax.ux[0], 0, 1e-12); close(ax.ux[1], -1, 1e-12);
  assert.ok(G.signedArea(c0) < 0, "가구 꼭짓점도 시계 방향");
});

test("선분-가구 교차 구간", () => {
  const f = { x: 0, y: 0, w: 2, d: 1, h: 1, rot: 0 };
  const r = G.segmentBoxRange(f, [-3, 0], [3, 0]);
  close(r[0], 2 / 6); close(r[1], 4 / 6);
  assert.equal(G.segmentBoxRange(f, [-3, 2], [3, 2]), null);
});

test("방 → 파노라마 모서리 → 방 왕복", () => {
  const r = sampleRoom();
  const pano = G.panoCornersFromRoom(r).map((c, i) => {
    const top = G.uvFromPoint(r.corners[i][0], r.corners[i][1], r.ceilingHeight, r.camera.height);
    return { u: c.u, vFloor: c.v, vCeil: top.v };
  }).sort((a, b) => a.u - b.u);
  const back = G.roomFromPanoCorners(pano, r.camera.height);
  close(back.ceilingHeight, 2.4, 1e-9);
  assert.equal(back.corners.length, 4);
  back.corners.forEach((c) => assert.ok(r.corners.some((d) => G.dist(c, d) < 1e-9)));
});

test("가구를 벽에 붙이면 벽과 나란하고 방 안에 들어온다", () => {
  const r = sampleRoom();
  const f = G.snapFurnitureToWall(r, { type: "bed", w: 2, d: 1.1, h: 0.5, x: 0, y: 0, rot: 0 }, Math.PI / 2); // 오른쪽 벽
  G.furnitureCorners(f).forEach((c) => assert.ok(G.pointInPolygon(c, r.corners) || G.distToPolygonEdges(c, r.corners) < 1e-6));
  const ax = G.furnitureAxes(f);
  close(Math.abs(ax.ux[1]), 1, 1e-9, "오른쪽 벽(세로)과 폭 방향이 나란함");
  close(G.distToPolygonEdges([f.x, f.y], r.corners), 1.1 / 2 + 0.02, 1e-6);
});

test("2.5D 가림: 높은 옷장 뒤 벽은 가리고, 낮은 침대 너머 벽 윗부분은 보인다", () => {
  const r = sampleRoom();
  const opts = Object.assign({}, P.DEFAULTS);
  const cam = [0, 0];
  // 옷장(x≈-1.3, y≈-1.2) 뒤의 왼쪽 벽 점
  const behindWardrobe = { kind: "wall", wall: 3, p: [-1.6, -1.2], z: 1.2, n: [1, 0], weight: 1 };
  assert.equal(P.visibility(r, cam, 1.4, behindWardrobe, opts), 0);
  // 침대(높이 0.5) 너머 오른쪽 벽: 높은 곳은 보이고, 바닥 근처는 가린다
  const high = { kind: "wall", wall: 1, p: [1.7, 1.0], z: 2.0, n: [-1, 0], weight: 1 };
  const low = { kind: "wall", wall: 1, p: [1.7, 1.0], z: 0.1, n: [-1, 0], weight: 1 };
  assert.ok(P.visibility(r, cam, 1.4, high, opts) > 0);
  assert.equal(P.visibility(r, cam, 1.4, low, opts), 0);
});

test("핀 계산: 방 대부분을 덮고, 놓치기 쉬운 곳 핀이 있고, 번호가 순서대로", () => {
  const r = sampleRoom();
  const res = P.computePins(r);
  assert.ok(res.coverage.wall >= 0.9, `벽 덮임 ${res.coverage.wall}`);
  assert.ok(res.coverage.floor >= 0.85, `바닥 덮임 ${res.coverage.floor}`);
  const kinds = res.pins.map((p) => p.kind);
  for (const k of ["door", "window", "closet", "ceiling"]) assert.ok(kinds.includes(k), `${k} 핀 없음`);
  res.pins.forEach((p, i) => {
    assert.equal(p.id, i + 1);
    assert.ok(G.pointInPolygon([p.x, p.y], r.corners), `핀 ${p.id}가 방 밖`);
    assert.ok(!r.furniture.some((f) => G.pointInFurniture(f, [p.x, p.y])), `핀 ${p.id}가 가구 안`);
    assert.ok(p.label && p.reason);
  });
  // 덮는 핀이 먼저, 놓치기 쉬운 곳이 뒤
  const firstSpecial = kinds.findIndex((k) => k !== "coverage");
  assert.ok(kinds.slice(firstSpecial).every((k) => k !== "coverage"));
  assert.ok(kinds.filter((k) => k === "coverage").length <= P.DEFAULTS.maxCoveragePins);
});

test("ㄱ자 방에서도 꺾인 벽 뒤는 보이지 않는다", () => {
  const r = G.defaultRoom(1.4);
  // ㄱ자: 시계 방향
  r.corners = [[-1, 3], [1, 3], [1, 1], [3, 1], [3, -1], [-1, -1]];
  const cam = [0, 0];
  const hidden = { kind: "wall", wall: 2, p: [2, 1], z: 1.2, n: [0, -1], weight: 1 }; // 꺾인 안쪽 벽 윗면(카메라 쪽을 봄)
  const seenBehind = { kind: "floor", p: [2.5, 2.5], z: 0, n: null, weight: 1 };      // 방 밖
  assert.ok(P.visibility(r, cam, 1.4, hidden, P.DEFAULTS) > 0);
  assert.ok(!G.pointInPolygon(seenBehind.p, r.corners));
  const corner = { kind: "wall", wall: 0, p: [0.5, 3], z: 1.2, n: [0, -1], weight: 1 };
  assert.equal(P.visibility(r, [2.5, 0], 1.4, corner, P.DEFAULTS), 0, "오른쪽 팔 끝에서 위쪽 팔의 끝 벽은 꺾인 벽에 가림");
  const res = P.computePins(r);
  assert.ok(res.coverage.wall > 0.85, `ㄱ자 방 벽 덮임 ${res.coverage.wall}`);
});

test("방 검사: 카메라가 방 밖이면 알려 준다", () => {
  const r = sampleRoom();
  assert.deepEqual(G.validateRoom(r), []);
  r.corners = r.corners.map((c) => [c[0] + 5, c[1]]);
  assert.ok(G.validateRoom(r).some((e) => e.includes("방 안")));
});
