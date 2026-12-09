/* Created: 2026-12-01
 * 집의 공간 목록(방·화장실·베란다…). 공간마다 360° 사진과 방 데이터(banglog-room v1)를 따로 갖는다.
 * 화면과 무관한 계산만 둔다(UMD: 브라우저 전역 BLSpaces + Node require). 설계: docs/superpowers/specs/2026-12-01-spaces-design.md
 * - 작업 파일 v2 = { version: 2, userHeight, spaces: [{ id, type, name, room, panoSource, pano }], currentSpace }
 * - 공간끼리 위치는 저장하지 않는다. 문 연결(opening.to)로 배치도를 그릴 때마다 계산한다(home-layout.js).
 */
(function (root) {
  "use strict";

  var isNode = typeof module !== "undefined" && module.exports;
  var G = isNode ? require("./geometry.js") : root.BLGeom;
  var P = isNode ? require("./pins.js") : root.BLPins;

  // order: 집 전체 핀 번호를 매기는 동선 순서(현관에서 들어가 방을 보고 물 쓰는 곳, 마지막에 베란다).
  // profile: 촬영 줄. 좁은 공간은 벽과 바닥이 만나는 선이 더 아래에 있어서 첫 바퀴를 더 숙여 찍는다.
  var SPACE_TYPES = {
    entrance: { label: "현관", profile: "small", order: 0, multi: false },
    room: { label: "방", profile: "normal", order: 1, multi: true },
    living: { label: "거실", profile: "normal", order: 1, multi: true },
    kitchen: { label: "부엌", profile: "normal", order: 2, multi: false },
    bathroom: { label: "화장실", profile: "small", order: 3, multi: true },
    utility: { label: "다용도실", profile: "small", order: 4, multi: false },
    balcony: { label: "베란다", profile: "small", order: 5, multi: true },
    other: { label: "기타", profile: "normal", order: 6, multi: true }
  };
  // 처음 화면에서 고르는 순서(사람들이 떠올리는 순서)
  var PICK_ORDER = ["room", "living", "kitchen", "bathroom", "balcony", "entrance", "utility", "other"];

  function profileOf(type) {
    return (SPACE_TYPES[type] || SPACE_TYPES.other).profile;
  }

  /** {종류: 개수} → 공간 목록. 같은 종류가 둘 이상이면 "방 1", "방 2". 아무것도 없으면 방 하나. */
  function makeSpaces(counts) {
    var out = [], n = 0;
    PICK_ORDER.forEach(function (type) {
      var c = Math.max(0, Math.floor((counts && counts[type]) || 0));
      if (!SPACE_TYPES[type].multi) c = Math.min(c, 1);
      for (var i = 0; i < c; i++) {
        n += 1;
        out.push({ id: "s" + n, type: type, name: SPACE_TYPES[type].label + (c > 1 ? " " + (i + 1) : ""), room: null, panoSource: null });
      }
    });
    if (!out.length) out.push({ id: "s1", type: "room", name: SPACE_TYPES.room.label, room: null, panoSource: null });
    return out;
  }

  /** 공간 줄에 보여 줄 상태. 사진이 없으면 empty, 시작용 사각형이거나 방 데이터에 문제가 있으면 fitting, 아니면 done. */
  function spaceStatus(space, panoPresent) {
    if (!panoPresent || !space || !space.room) return "empty";
    if (G.isDefaultBox(space.room) || G.validateRoom(space.room).length) return "fitting";
    return "done";
  }

  var NOT_PROJECT = "방로그 스캔 작업 파일이 아닙니다.";

  /** 작업 파일(v1 또는 v2) → v2 모양. v1은 방 하나짜리 집으로 바꾼다. */
  function migrateProject(data) {
    if (!data || data.app !== "banglog-scan") throw new Error(NOT_PROJECT);
    if (data.version === 2 || Array.isArray(data.spaces)) {
      if (!Array.isArray(data.spaces) || !data.spaces.length) throw new Error(NOT_PROJECT);
      var spaces = data.spaces.map(function (s, i) {
        if (s.room) {
          var errs = G.validateRoom(s.room);
          // 맞추는 중인 방(카메라가 밖 등)도 저장될 수 있으므로 형식 오류만 막는다
          if (s.room.format !== "banglog-room") throw new Error(errs[0]);
        }
        var out = {
          id: String(s.id || "s" + (i + 1)), type: SPACE_TYPES[s.type] ? s.type : "other",
          name: String(s.name || (SPACE_TYPES[s.type] || SPACE_TYPES.other).label).slice(0, 20),
          room: s.room || null, panoSource: s.panoSource || null, pano: s.pano || null
        };
        // 2026-12-08 사진 여러 장 공간: 촬영 방법·서버 작업·찍은 자리·점 구름(data URL)
        if (s.capture === "photos") {
          out.capture = "photos";
          if (s.scan && typeof s.scan === "object") out.scan = s.scan;
          if (Array.isArray(s.photos)) out.photos = s.photos;
          if (typeof s.points === "string") out.points = s.points;
        }
        return out;
      });
      var cur = spaces.some(function (s) { return s.id === data.currentSpace; }) ? data.currentSpace : spaces[0].id;
      return { version: 2, userHeight: data.userHeight || null, spaces: spaces, currentSpace: cur };
    }
    // v1: { room, pano, panoSource }
    var errors = G.validateRoom(data.room);
    if (!data.room || data.room.format !== "banglog-room") throw new Error(errors[0] || NOT_PROJECT);
    return {
      version: 2, userHeight: null, currentSpace: "s1",
      spaces: [{ id: "s1", type: "room", name: SPACE_TYPES.room.label, room: data.room, panoSource: data.panoSource || "upload", pano: data.pano || null }]
    };
  }

  /** 동선 순서(현관 → 방·거실 → 부엌 → 화장실 → 다용도실 → 베란다). 같은 종류는 목록 순서. 원래 배열은 그대로 둔다. */
  function tourOrder(spaces) {
    return spaces.map(function (s, i) { return { s: s, i: i }; }).sort(function (a, b) {
      var oa = (SPACE_TYPES[a.s.type] || SPACE_TYPES.other).order, ob = (SPACE_TYPES[b.s.type] || SPACE_TYPES.other).order;
      return oa - ob || a.i - b.i;
    }).map(function (x) { return x.s; });
  }

  /** 핀을 계산할 수 있는 공간인지(맞춘 방이 있음). 시작용 사각형 그대로면 엉뚱한 핀이 나오므로 뺀다. */
  function fitted(space) {
    return !!(space && space.room && !G.isDefaultBox(space.room) && !G.validateRoom(space.room).length);
  }

  /** 사진 여러 장 공간에서 실제로 사진 찍은 자리 → 핀의 설 자리 후보(pins.js opts.stands). 2026-12-08
   *  방 맞추기에서 휴대폰 높이(크기)를 고쳤으면 방이 원점 기준으로 같은 비율로 커지므로 찍은 자리도 같이(점 구름과 같은 규칙). */
  function photoStands(space, room) {
    room = room || (space && space.room);
    if (!space || !room || !Array.isArray(space.photos)) return [];
    var h0 = space.scan && space.scan.camH0, k = h0 && room.camera && room.camera.height ? room.camera.height / h0 : 1;
    return space.photos.filter(function (p) { return p && isFinite(p.x) && isFinite(p.y); })
      .map(function (p) { return [p.x * k, p.y * k]; });
  }

  var HOME_TARGET = 25;   // 집 전체 핀 목표(HCI 07 요구사항 4: 이삿날 15분, 핀당 30초 남짓)

  /**
   * 집 전체 핀: 동선 순서로 공간마다 computePins를 부르고 번호(no)를 이어서 매긴다.
   * 합계가 target을 넘으면 공간마다 방 전체 핀 상한을 1씩(최소 1) 줄여 다시 계산한다(놓치기 쉬운 곳 핀은 줄이지 않음).
   * opts: { shotHeight, target } → { bySpace: { id: computePins 결과 }, list: [핀 + space, spaceName, no] }
   */
  function computeHomePins(spaces, opts) {
    opts = opts || {};
    var target = opts.target || HOME_TARGET;
    var order = tourOrder(spaces).filter(fitted);
    var hasEntrance = spaces.some(function (s) { return s.type === "entrance"; });
    var linkNames = {};
    spaces.forEach(function (s) { linkNames[s.id] = s.name; });
    var caps = {};
    order.forEach(function (s) { caps[s.id] = profileOf(s.type) === "small" ? 3 : 6; });

    function run() {
      var bySpace = {}, list = [];
      order.forEach(function (s, i) {
        var doors = s.room.openings.filter(function (o) { return o.type === "door"; });
        // 들어오는 문: 동선에서 앞선 공간(가까운 것부터)을 가리키는 이 공간의 문
        var entry = null;
        for (var k = i - 1; k >= 0 && !entry; k--) {
          entry = doors.filter(function (o) { return o.to === order[k].id; })[0] || null;
        }
        var res = P.computePins(s.room, {
          shotHeight: opts.shotHeight, profile: profileOf(s.type), spaceType: s.type, spaceName: s.name,
          linkNames: linkNames, entryOpening: entry ? entry.id : null, maxCoveragePins: caps[s.id],
          frontDoor: !hasEntrance && doors.some(function (o) { return o.to === "outside"; }),
          stands: photoStands(s)
        });
        res.pins.forEach(function (p) { p.space = s.id; p.spaceName = s.name; list.push(p); });
        bySpace[s.id] = res;
      });
      list.forEach(function (p, i) { p.no = i + 1; });
      return { bySpace: bySpace, list: list };
    }

    var out = run();
    while (out.list.length > target) {
      var shrunk = false;
      order.forEach(function (s) { if (caps[s.id] > 1) { caps[s.id] -= 1; shrunk = true; } });
      if (!shrunk) break;
      out = run();
    }
    return out;
  }

  var api = {
    SPACE_TYPES: SPACE_TYPES, PICK_ORDER: PICK_ORDER, profileOf: profileOf, makeSpaces: makeSpaces,
    spaceStatus: spaceStatus, migrateProject: migrateProject, tourOrder: tourOrder,
    computeHomePins: computeHomePins, photoStands: photoStands, HOME_TARGET: HOME_TARGET
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLSpaces = api;
})(this);
