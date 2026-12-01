// Created: 2026-12-01
// 공간 목록(spaces.js) 시험. 실행: node --test tests/*.test.js (Project 폴더에서)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../web/js/geometry.js");
const SP = require("../web/js/spaces.js");

function fittedRoom() {
  const r = G.defaultRoom(1.5);
  r.corners = [[-1.5, 2.0], [1.4, 2.0], [1.4, -2.1], [-1.5, -2.1]];
  return r;
}

test("공간 만들기: 이름 자동, 같은 종류 여러 개면 번호", () => {
  const s = SP.makeSpaces({ room: 2, bathroom: 1 });
  assert.deepEqual(s.map((x) => x.name), ["방 1", "방 2", "화장실"]);
  assert.equal(new Set(s.map((x) => x.id)).size, 3);
  assert.ok(s.every((x) => x.room === null && x.panoSource === null));
  assert.deepEqual(s.map((x) => x.type), ["room", "room", "bathroom"]);
});

test("공간 만들기: 0개나 모르는 종류는 빼고, 아무것도 없으면 방 하나", () => {
  assert.deepEqual(SP.makeSpaces({ room: 1, balcony: 0, attic: 3 }).map((x) => x.name), ["방"]);
  assert.deepEqual(SP.makeSpaces({}).map((x) => x.type), ["room"]);
});

test("동선 순서: 현관 → 방 → 부엌 → 화장실 → 다용도실 → 베란다", () => {
  const mk = (id, type) => ({ id, type, name: id, room: null });
  const list = [mk("b", "balcony"), mk("t", "bathroom"), mk("r1", "room"), mk("e", "entrance"), mk("k", "kitchen"), mk("u", "utility"), mk("r2", "living")];
  assert.deepEqual(SP.tourOrder(list).map((x) => x.id), ["e", "r1", "r2", "k", "t", "u", "b"]);
  assert.deepEqual(list.map((x) => x.id)[0], "b", "원래 배열은 그대로");
});

test("v1 작업 파일 → v2 공간 하나", () => {
  const room = fittedRoom();
  const v2 = SP.migrateProject({ app: "banglog-scan", version: 1, room, pano: "data:image/jpeg;base64,AAA", panoSource: "capture" });
  assert.equal(v2.version, 2);
  assert.equal(v2.spaces.length, 1);
  assert.equal(v2.spaces[0].type, "room");
  assert.equal(v2.spaces[0].name, "방");
  assert.deepEqual(v2.spaces[0].room, room);
  assert.equal(v2.spaces[0].pano, "data:image/jpeg;base64,AAA");
  assert.equal(v2.spaces[0].panoSource, "capture");
  assert.equal(v2.currentSpace, v2.spaces[0].id);
});

test("v2는 안 찍은 공간(room null)도 그대로", () => {
  const data = {
    app: "banglog-scan", version: 2, userHeight: 180, currentSpace: "s2",
    spaces: [
      { id: "s1", type: "room", name: "방", room: fittedRoom(), panoSource: "sample", pano: "data:x" },
      { id: "s2", type: "bathroom", name: "화장실", room: null, panoSource: null, pano: null }
    ]
  };
  const out = SP.migrateProject(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(out.spaces, data.spaces);
  assert.equal(out.currentSpace, "s2");
  assert.equal(out.userHeight, 180);
});

test("v2의 공간 방 데이터가 망가졌으면 알려 준다", () => {
  const bad = { app: "banglog-scan", version: 2, spaces: [{ id: "s1", type: "room", name: "방", room: { format: "nope" } }] };
  assert.throws(() => SP.migrateProject(bad), /방로그 방 파일이 아닙니다/);
});

test("상태: 사진 없음 / 시작용 사각형 / 맞춘 방", () => {
  assert.equal(SP.spaceStatus({ room: null }, false), "empty");
  assert.equal(SP.spaceStatus({ room: G.defaultRoom(1.5) }, true), "fitting");
  assert.equal(SP.spaceStatus({ room: fittedRoom() }, true), "done");
  assert.equal(SP.spaceStatus({ room: fittedRoom() }, false), "empty", "사진이 없으면 방이 있어도 안 찍은 것");
});

test("잘못된 파일은 알기 쉬운 오류", () => {
  assert.throws(() => SP.migrateProject({ app: "x" }), /작업 파일이 아닙니다/);
  assert.throws(() => SP.migrateProject(null), /작업 파일이 아닙니다/);
});

test("공간 종류별 촬영 프로필", () => {
  assert.equal(SP.profileOf("bathroom"), "small");
  assert.equal(SP.profileOf("balcony"), "small");
  assert.equal(SP.profileOf("room"), "normal");
  assert.equal(SP.profileOf("unknown"), "normal");
});

// ───── Task 10: 집 전체 핀 번호와 25곳 상한 ─────
const HOME = require("../web/samples/home_a.json");
const clone = (x) => JSON.parse(JSON.stringify(x));

test("집 전체 번호: 동선 순서로 이어지고 공간 이름이 붙는다", () => {
  const sp = clone(HOME.spaces);
  const list = [sp[1], sp[0]];   // 화장실을 먼저 넣어도 방이 먼저 번호를 받는다
  const res = SP.computeHomePins(list, { shotHeight: 1.3 });
  assert.equal(res.list[0].space, "s1");
  res.list.forEach((p, i) => assert.equal(p.no, i + 1));
  const lastRoom = Math.max(...res.list.filter((p) => p.space === "s1").map((p) => p.no));
  const firstBath = Math.min(...res.list.filter((p) => p.space === "s2").map((p) => p.no));
  assert.equal(firstBath, lastRoom + 1);
  assert.ok(res.list.every((p) => p.spaceName && p.height === 1.3));
  assert.deepEqual(Object.keys(res.bySpace).sort(), ["s1", "s2"]);
});

test("문 연결로 이름·현관문·들어오는 문을 정한다", () => {
  const res = SP.computeHomePins(clone(HOME.spaces), { shotHeight: 1.3 });
  const room = res.list.filter((p) => p.space === "s1"), bath = res.list.filter((p) => p.space === "s2");
  assert.ok(room.some((p) => p.label === "현관문 안쪽"), "현관이 방과 붙은 집: 방에 현관문 안쪽 핀");
  assert.ok(bath.some((p) => p.kind === "door" && p.label === "방 문 뒤"), "화장실 문은 방으로 이어진 문");
  assert.ok(bath.some((p) => p.kind === "drain") && res.list.some((p) => p.space === "s3" && p.kind === "drain"));
});

test("안 찍은 공간·시작용 사각형은 건너뛴다", () => {
  const sp = clone(HOME.spaces);
  sp.push({ id: "s9", type: "utility", name: "다용도실", room: null });
  sp.push({ id: "s8", type: "room", name: "방 2", room: G.defaultRoom(1.5) });
  const res = SP.computeHomePins(sp, { shotHeight: 1.3 });
  assert.ok(!res.bySpace.s9 && !res.bySpace.s8);
  assert.ok(res.list.every((p) => p.space !== "s9" && p.space !== "s8"));
});

test("25곳 상한: 공간이 많으면 방 전체 핀을 줄여 맞춘다", () => {
  const room = clone(HOME.spaces[0].room);
  const many = [1, 2, 3, 4, 5].map((k) => ({ id: "r" + k, type: "room", name: "방 " + k, room: clone(room) }));
  const res = SP.computeHomePins(many, { shotHeight: 1.3, target: 25 });
  const covPer = many.map((s) => res.list.filter((p) => p.space === s.id && p.kind === "coverage").length);
  assert.ok(res.list.length <= 25 || covPer.every((n) => n <= 1), `핀 ${res.list.length}, 공간별 방 전체 핀 ${covPer}`);
  const one = SP.computeHomePins(many.slice(0, 1), { shotHeight: 1.3, target: 25 });
  assert.ok(one.list.filter((p) => p.kind === "coverage").length > 1, "공간 하나면 줄이지 않는다");
});
