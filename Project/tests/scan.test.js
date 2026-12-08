// Created: 2026-12-08
// 사진 여러 장: 찍기 안내 문장·지도(scan-capture.js), 작업 파일에 남는 공간 정보(spaces.js), 점 구름 풀기(ai.js).
// 실행: node --test tests/*.test.js (Project 폴더에서). 화면 모듈은 ES 모듈이라 브라우저 전역을 흉내 낸 뒤 import()로 부른다.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const G = require("../web/js/geometry.js");
const SP = require("../web/js/spaces.js");

// ai.js가 불러올 때 읽는 브라우저 전역(서버 주소·열쇠)만 흉내 낸다
globalThis.window = globalThis.window || { BLGeom: G };
globalThis.location = globalThis.location || { hostname: "localhost", search: "", pathname: "/", hash: "" };
const mem = {};
globalThis.localStorage = globalThis.localStorage || { getItem: (k) => mem[k] || null, setItem: (k, v) => { mem[k] = String(v); } };

const load = (f) => import(pathToFileURL(path.join(__dirname, "..", "web", "js", f)).href);

const CHECK = {
  state: "done", ok: true, n: 6, cov: 0.62,
  poly: [[-1.5, -2], [-1.5, 2], [1.5, 2], [1.5, -2]],
  cams: [[0, -1.6], [0.1, -1.6], [0.2, -1.6], [0, 1.6], [0.1, 1.6], [0.2, 1.6]],
  walls: [{ a: [-1.5, -2], b: [-1.5, 2], seen: [true, false, false] }, { a: [-1.5, 2], b: [1.5, 2], seen: [true, true] }],
  objs: [{ x: 1, y: 1, w: 0.9, d: 2, rot: 0 }],
  suggest: { stand: [0.5, 0], look: [-1.5, 0] }
};

test("찍기 안내: 처음 6장은 정해진 순서, 16장이면 끝", async () => {
  const S = await load("scan-capture.js");
  assert.match(S.stepText(0, null), /^1\. 문 앞에 서서.*왼쪽/);
  assert.match(S.stepText(3, null), /^4\. .*반대쪽 끝/);
  assert.match(S.stepText(16, null), /16장을 다 찍었어요/);
});

test("찍기 안내: 확인 결과에 따라 ★ 자리 / 충분 / 다시 / 확인 중", async () => {
  const S = await load("scan-capture.js");
  const t = S.stepText(6, CHECK);
  assert.match(t, /^7\. /);
  assert.match(t, /★ 자리/);
  assert.match(t, /벽 62% 찍힘/);
  assert.match(S.stepText(10, Object.assign({}, CHECK, { cov: 0.9 })), /충분해요/, "85% 넘고 10장 넘으면 그만 찍어도 된다고");
  assert.match(S.stepText(7, Object.assign({}, CHECK, { suggest: null })), /충분해요/, "더 설 자리가 없으면 충분");
  assert.match(S.stepText(7, { state: "done", ok: false, msg: "아직 방 모양을 못 잡았어요." }), /못 잡았어요/);
  assert.match(S.stepText(7, { state: "running" }), /확인하는 중/);
});

test("확인 지도: 안 찍힌 벽은 빨강, 찍힌 벽은 초록, 다음 자리 ★와 찍은 자리 번호", async () => {
  const S = await load("scan-capture.js");
  const svg = S.liveMap(CHECK);
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
  assert.equal((svg.match(/#e53935/g) || []).length, 2, "첫 벽의 안 찍힌 두 칸");
  assert.equal((svg.match(/#2e9e4f/g) || []).length, 3);
  assert.match(svg, /★/);
  assert.equal((svg.match(/<circle /g) || []).length, 6);
  assert.match(S.fixedMap({ at: "door", look: 0 }), /문/);
});

test("작업 파일: 사진 여러 장 공간은 작업 번호·찍은 자리·점 구름을 그대로 남긴다", () => {
  const room = G.defaultRoom(1.5);
  room.corners = [[-1.5, 2.0], [1.4, 2.0], [1.4, -2.1], [-1.5, -2.1]];
  room.pano = { source: "photos" };
  const data = {
    app: "banglog-scan", version: 2, currentSpace: "s1",
    spaces: [
      { id: "s1", type: "room", name: "방", room, capture: "photos", scan: { job: "abc123", state: "done", camH0: 1.48 },
        photos: [{ index: 0, x: 0, y: -1.5, height: 1.48 }], points: "data:application/octet-stream;base64,AAAA" },
      { id: "s2", type: "bathroom", name: "화장실", room: null, scan: { job: "zzz" } }
    ]
  };
  const v2 = SP.migrateProject(data);
  assert.equal(v2.spaces[0].capture, "photos");
  assert.deepEqual(v2.spaces[0].scan, data.spaces[0].scan);
  assert.equal(v2.spaces[0].photos.length, 1);
  assert.equal(v2.spaces[0].points, data.spaces[0].points);
  assert.equal(v2.spaces[1].scan, undefined, "사진 여러 장 공간이 아니면 작업 정보는 버린다");
});

test("점 구름 풀기: uint32 개수 + float32 xyz + uint8 rgb, 모자라면 null", async () => {
  const AI = await load("ai.js");
  const n = 3, buf = new ArrayBuffer(4 + n * 15), dv = new DataView(buf);
  dv.setUint32(0, n, true);
  new Float32Array(buf, 4, n * 3).set([0, 0, 0, 1, 2, 0.5, -1, 0.25, 2.4]);
  new Uint8Array(buf, 4 + n * 12, n * 3).set([255, 0, 0, 0, 255, 0, 0, 0, 255]);
  const p = AI.parsePoints(buf);
  assert.equal(p.n, 3);
  assert.deepEqual(Array.from(p.xyz.slice(3, 6)), [1, 2, 0.5]);
  assert.deepEqual(Array.from(p.rgb.slice(6)), [0, 0, 255]);
  assert.equal(AI.parsePoints(buf.slice(0, 20)), null);
  assert.equal(AI.parsePoints(null), null);
});
