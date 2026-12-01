// Created: 2026-11-28
// 이어 붙이기 보조 함수와 '기본 사각형' 판정. 실행: node --test Project/tests/
// 실제 기숙사 시험(빈칸 회색 띠, 어두운 사진, 기본 사각형이 3D가 됨)에서 나온 문제를 막는 부분만 본다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const S = require("../web/js/stitch.js");

test("기본 사각형 판정: 그대로이거나 통째로 커진 것만 기본, 점 하나라도 옮기면 아님", () => {
  const r = G.defaultRoom(1.4);
  assert.equal(G.isDefaultBox(r), true);
  const scaled = JSON.parse(JSON.stringify(r));
  scaled.corners = scaled.corners.map((c) => [c[0] * 1.07, c[1] * 1.07]);  // 휴대폰 높이를 바꾼 경우
  assert.equal(G.isDefaultBox(scaled), true);
  const moved = JSON.parse(JSON.stringify(r));
  moved.corners[2] = [1.5, -2.3];
  assert.equal(G.isDefaultBox(moved), false);
  const six = JSON.parse(JSON.stringify(r));
  six.corners.splice(1, 0, [0, 2.5]);
  assert.equal(G.isDefaultBox(six), false);
});

test("빈칸 채우기: 위·아래 띠는 가장 가까운 찍힌 색으로, 가운데 틈은 위아래 색을 섞어서", () => {
  const W = 2, H = 6, out = new Uint8ClampedArray(W * H * 4), mask = new Uint8Array(W * H);
  // 열 0: 2줄(빨강), 4줄(파랑)만 찍힘 → 0,1줄 빨강 / 3줄 보라 / 5줄 파랑
  const put = (x, y, rgb) => { out.set([...rgb, 255], (y * W + x) * 4); mask[y * W + x] = 1; };
  put(0, 2, [200, 0, 0]);
  put(0, 4, [0, 0, 200]);
  S.fillHoles(out, mask, W, H);
  const px = (x, y) => Array.from(out.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
  assert.deepEqual(px(0, 0), [200, 0, 0]);
  assert.deepEqual(px(0, 1), [200, 0, 0]);
  assert.deepEqual(px(0, 3), [100, 0, 100]);
  assert.deepEqual(px(0, 5), [0, 0, 200]);
  assert.deepEqual(px(1, 3), [0, 0, 0]);  // 아무것도 안 찍힌 열은 그대로 둔다
});

test("밝기 펴기: 어두운 사진은 밝게, 밝은 사진은 그대로", () => {
  const n = 4000;
  const dark = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const v = 20 + (i % 60); dark.set([v, v, v, 255], i * 4); }
  const gain = S.autoLevels(dark);
  assert.ok(gain > 2, `배율 ${gain}`);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += dark[i * 4];
  assert.ok(sum / n > 90, `평균 ${sum / n}`);

  const bright = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const v = 60 + (i % 190); bright.set([v, v, v, 255], i * 4); }
  const before = bright.slice();
  assert.equal(S.autoLevels(bright), 1);
  assert.deepEqual(bright, before);
});

test("위·아래 줄 쌍: 아래 줄 사진마다 방위가 가까운 위 줄 사진 하나", () => {
  const D = Math.PI / 180, shots = [];
  for (let k = 0; k < 12; k++) shots.push({ yaw: k * 30 * D, pitch: -28 * D });
  for (let k = 0; k < 10; k++) shots.push({ yaw: k * 36 * D, pitch: 25 * D });
  const pairs = S.crossRingPairs(shots);
  assert.equal(pairs.length, 12);
  pairs.forEach(([i, j]) => {
    assert.ok(i < 12 && j >= 12);
    const d = Math.abs(((shots[i].yaw - shots[j].yaw + Math.PI) % (2 * Math.PI)) - Math.PI);
    assert.ok(d <= 18 * D + 1e-9);
  });
});

test("작게 줄이기: 칸 평균으로 줄이고 비율을 지킨다", () => {
  const w = 8, h = 4, px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x < 4 ? 0 : 200, 0, 0, 255], (y * w + x) * 4);
  const s = S.downscale({ width: w, height: h, pixels: px, yaw: 1 }, 4);
  assert.equal(s.width, 4); assert.equal(s.height, 2); assert.equal(s.yaw, 1);
  assert.equal(s.pixels[0], 0); assert.equal(s.pixels[3 * 4], 200);
});

test("세 줄이면 맨 아래 줄은 가운데 줄하고만 짝(바로 위 줄끼리만)", () => {
  // 2026-12-01 좁은 공간 촬영 후보(−50°/0°/40°): 맨 아래와 맨 위는 겹치는 곳이 없어 짝지으면 정렬이 틀어진다
  const D = Math.PI / 180, shots = [];
  for (let k = 0; k < 8; k++) shots.push({ yaw: k * 45 * D, pitch: -50 * D });
  for (let k = 0; k < 10; k++) shots.push({ yaw: k * 36 * D, pitch: 0 });
  for (let k = 0; k < 8; k++) shots.push({ yaw: k * 45 * D, pitch: 40 * D });   // 맨 아래 줄과 방위가 똑같은 맨 위 줄
  const pairs = S.crossRingPairs(shots);
  assert.ok(pairs.length >= 8 + 10 - 2, `짝 ${pairs.length}`);
  pairs.forEach(([i, j]) => {
    const ri = i < 8 ? 0 : i < 18 ? 1 : 2, rj = j < 8 ? 0 : j < 18 ? 1 : 2;
    assert.equal(rj - ri, 1, `줄 ${ri}–${rj} 짝`);
  });
});
