// Created: 2026-12-08
// 사진 여러 장으로 만든 방에서 핀(방 전체 + 상태를 확대해 볼 곳)이 제대로 나오는지. 실행: node --test tests/*.test.js (Project 폴더에서)
// 왜: 실제 방 42개에 돌려 보니 좁은 방은 방 전체 핀 1개·벽 9~16%, 대신 선 자리가 침대 위, 조각난 욕조마다 핀이 생겼다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const P = require("../web/js/pins.js");
const SP = require("../web/js/spaces.js");

function box(w, d) {
  const r = G.defaultRoom(1.3);
  r.corners = [[-w / 2, d / 2], [w / 2, d / 2], [w / 2, -d / 2], [-w / 2, -d / 2]];
  r.ceilingHeight = 2.4;
  r.pano = { source: "photos" };
  return r;
}
const onFurniture = (r, p) => r.furniture.some((f) => G.occupiesFloor(f) && G.pointInFurniture(f, [p.x, p.y], 0));

// 1.9×3.3 m 기숙사 방: 침대가 바닥 대부분과 가운데(원점)를 덮고, 옷장은 아래 벽에
function crampedRoom() {
  const r = box(1.9, 3.3);
  r.furniture = [
    { id: "b", type: "bed", label: "침대", x: 0.2, y: 0.6, w: 1.5, d: 2.0, h: 0.5, rot: 0 },
    { id: "w", type: "wardrobe", label: "옷장", x: 0.3, y: -1.35, w: 1.0, d: 0.6, h: 2.0, rot: Math.PI },
    { id: "s", type: "desk", label: "책상", x: -0.65, y: 1.3, w: 0.6, d: 0.6, h: 0.75, rot: 0 }
  ];
  return r;
}

test("좁은 방: 핀은 가구(침대) 위에 서지 않고, 방 전체 핀이 벽 대부분을 담는다", () => {
  const r = crampedRoom();
  const stands = [[-0.7, -0.6], [-0.7, 0.4], [0.5, -0.75], [-0.3, -0.75]];   // 실제로 사진 찍은 자리(침대 밖)
  for (const opts of [{}, { stands }]) {
    const res = P.computePins(r, Object.assign({ shotHeight: 1.22, spaceType: "room" }, opts));
    res.pins.forEach((p) => assert.ok(!onFurniture(r, p), `#${p.id} ${p.label}이 가구 위 (${p.x.toFixed(2)}, ${p.y.toFixed(2)})`));
    const cov = res.pins.filter((p) => p.kind === "coverage");
    assert.ok(cov.length >= 2, `방 전체 핀 ${cov.length}개`);
    assert.ok(res.coverage.wall >= 0.6, `벽 ${Math.round(res.coverage.wall * 100)}%`);
    assert.ok(res.pins.some((p) => p.kind === "closet" && p.furniture === "w"), "옷장 안 핀");
  }
});

test("7 m² 미만 방은 방 전체 핀을 0.5× 광각으로", () => {
  const res = P.computePins(crampedRoom(), { shotHeight: 1.22 });
  res.pins.filter((p) => p.kind === "coverage").forEach((p) => assert.equal(p.zoom, 0.5));
  const big = box(3.5, 4.5);
  P.computePins(big, { shotHeight: 1.22 }).pins.filter((p) => p.kind === "coverage").forEach((p) => assert.equal(p.zoom, 1));
});

test("같은 종류로 맞붙은 조각(욕조 3조각)은 확대 핀 하나, 떨어진 변기는 따로", () => {
  const r = box(1.8, 1.7);
  r.furniture = [
    { id: "t1", type: "bathtub", label: "욕조", x: -0.55, y: 0.55, w: 0.6, d: 0.3, h: 0.5, rot: 0 },
    { id: "t2", type: "bathtub", label: "욕조", x: -0.55, y: 0.25, w: 0.6, d: 0.3, h: 0.5, rot: 0 },
    { id: "t3", type: "bathtub", label: "욕조", x: -0.55, y: -0.05, w: 0.7, d: 0.32, h: 0.5, rot: 0 },
    { id: "c", type: "toilet", label: "변기", x: 0.6, y: -0.55, w: 0.4, d: 0.6, h: 0.75, rot: 0 }
  ];
  const res = P.computePins(r, { shotHeight: 1.22, profile: "small", spaceType: "bathroom" });
  const fx = res.pins.filter((p) => p.kind === "fixture");
  assert.equal(fx.filter((p) => ["t1", "t2", "t3"].includes(p.furniture)).length, 1, "욕조 핀 하나");
  assert.equal(fx.filter((p) => p.furniture === "t3").length, 1, "가장 큰 조각이 대표");
  assert.equal(fx.filter((p) => p.furniture === "c").length, 1, "변기 핀");
  res.pins.forEach((p) => assert.ok(!onFurniture(r, p), `#${p.id} ${p.label}이 가구 위`));
});

test("확대 핀은 대상이 가리지 않는 자리에 선다(옷장 바로 앞의 높은 선반을 피해서)", () => {
  const r = box(4, 4);
  r.furniture = [
    { id: "w", type: "wardrobe", label: "옷장", x: 0, y: 1.7, w: 1.2, d: 0.6, h: 2.0, rot: 0 },
    { id: "k", type: "other", label: "기타", x: 0, y: 0.35, w: 0.5, d: 0.4, h: 1.8, rot: 0 }   // 이상적인 자리(앞 1.1 m) 바로 그 앞
  ];
  const pin = P.computePins(r, { shotHeight: 1.22 }).pins.find((p) => p.kind === "closet" && p.furniture === "w");
  assert.ok(pin, "옷장 안 핀");
  const front = [0, 1.4 - 0.06];
  assert.equal(G.segmentBoxRange(r.furniture[1], [pin.x, pin.y], front), null, `(${pin.x.toFixed(2)}, ${pin.y.toFixed(2)})에서 선반에 가림`);
  assert.ok(G.dist([pin.x, pin.y], front) < 2, "확대 핀은 대상 가까이");
});

test("벽 이름은 시선이 닿는 곳 가까이 그 벽에 붙은 가구로(구석 가구가 두 벽 이름을 다 갖지 않게)", () => {
  // 3×4.6 m: 세면대는 왼쪽 아래 구석(아래 벽·왼쪽 벽 둘 다 가까움), 냉장고는 왼쪽 벽 가운데, 오른쪽 벽에 옷장(키 큼)과 침대(낮음)가 겹쳐 붙음
  const r = box(3, 4.6);
  r.furniture = [
    { id: "b", type: "basin", label: "세면대", x: -1.2, y: -1.6, w: 1.4, d: 0.55, h: 0.9, rot: -Math.PI / 2 },
    { id: "f", type: "fridge", label: "냉장고", x: -1.1, y: 0.2, w: 0.8, d: 0.8, h: 1.7, rot: -Math.PI / 2 },
    { id: "w", type: "wardrobe", label: "옷장", x: 1.22, y: -0.6, w: 1.8, d: 0.55, h: 2.0, rot: Math.PI / 2 },
    { id: "d", type: "bed", label: "침대", x: 0.9, y: 0.5, w: 2.4, d: 1.1, h: 0.5, rot: Math.PI / 2 }
  ];
  assert.equal(P.describeView(r, [0, 0], Math.PI, {}).label, "세면대 쪽 벽");           // 아래 벽: 붙은 건 세면대뿐
  assert.equal(P.describeView(r, [0, 0.2], -Math.PI / 2, {}).label, "냉장고 쪽 벽");    // 왼쪽 벽 가운데: 예전엔 "세면대 쪽 벽"
  assert.equal(P.describeView(r, [0, -1.6], -Math.PI / 2, {}).label, "세면대 쪽 벽");   // 왼쪽 벽 아래
  assert.equal(P.describeView(r, [-1, -0.3], Math.PI / 2, {}).label, "옷장 쪽 벽");     // 오른쪽 벽: 침대와 겹치면 키 큰 옷장
});

test("사진 찍은 자리는 방 크기를 고친 비율만큼 같이 움직인다(photoStands)", () => {
  const room = box(3, 4);
  room.camera.height = 1.5;
  const s = { photos: [{ x: 1, y: -0.5 }, { x: NaN, y: 0 }], scan: { camH0: 1.2 }, room };
  assert.deepEqual(SP.photoStands(s), [[1.25, -0.625]]);
  assert.deepEqual(SP.photoStands({ room }), []);
});
