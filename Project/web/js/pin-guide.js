/* Created: 2026-12-01
 * 촬영 핀 안내: 핀 종류별로 휴대폰을 어떻게 들고(가로·세로, 1×·0.5×) 무엇을 확인할지, 서는 곳을 어떻게 말로 알려 줄지.
 * 화면과 무관한 표·문장 만들기만 둔다(UMD: 브라우저 전역 BLPinGuide + Node require). pins.js가 쓴다.
 * 근거: 영국 보증금 보호기관 mydeposits 안내(넓게 한 장 + 흠은 가까이·크기 기준 함께, 퇴실 때 같은 각도),
 *       실내 사진 안내(문간·구석에서, 가슴 높이, 수평 유지, 좁은 곳은 광각). 설계: docs/superpowers/specs/2026-12-01-spaces-design.md 7장
 */
(function (root) {
  "use strict";

  var G = typeof module !== "undefined" && module.exports ? require("./geometry.js") : root.BLGeom;

  // 휴대폰 기본 카메라(26 mm 환산) 4:3 사진: 긴 변 67°, 짧은 변 53°. 초광각(0.5×, 13 mm 환산)은 보수적으로 100°×84°.
  // aspect = 세로 화각 tan 비율(세로/가로)로, pins.js inView가 tan(세로/2) = tan(가로/2)·aspect로 쓴다.
  var FOV = {
    "landscape-1": { hfov: 67, aspect: 0.75 },
    "portrait-1": { hfov: 53, aspect: 4 / 3 },
    "landscape-0.5": { hfov: 100, aspect: 0.84 },
    "portrait-0.5": { hfov: 84, aspect: 100 / 84 }
  };

  // 핀 종류 → [보통 공간 들기·줌, 좁은 공간 들기·줌]. 넓게 담는 핀은 가로, 문·옷장처럼 세로로 긴 대상은 세로.
  var HOLD = {
    coverage: [["landscape", 1], ["landscape", 0.5]],
    door: [["portrait", 1], ["portrait", 0.5]],
    closet: [["portrait", 1], ["portrait", 1]],
    window: [["landscape", 1], ["landscape", 1]],
    ceiling: [["portrait", 1], ["portrait", 0.5]],
    vent: [["portrait", 1], ["portrait", 0.5]],
    fixture: [["landscape", 1], ["landscape", 0.5]],
    "fixture-high": [["portrait", 1], ["portrait", 1]],
    drain: [["portrait", 1], ["portrait", 1]]
  };

  function holdFor(kind, profile) {
    var row = HOLD[kind] || HOLD.coverage, v = row[profile === "small" ? 1 : 0];
    return { hold: v[0], zoom: v[1] };
  }

  function fovFor(hold, zoom) {
    return FOV[hold + "-" + (zoom === 0.5 ? "0.5" : "1")];
  }

  // ───── 확인할 것(대상별). 분쟁이 잦은 곳(화장실 줄눈, 싱크대 하부장, 창틀 실리콘…)을 앞에 둔다 ─────
  var CHECKS = {
    wall: ["벽지 얼룩·찢김·들뜸", "콘센트·스위치 깨짐", "못 자국"],
    floor: ["바닥재 찍힘·들뜸·탄 자국", "걸레받이"],
    bathroom: ["벽 타일 깨짐·줄눈 곰팡이", "실리콘 들뜸·곰팡이", "바닥 타일 깨짐"],
    window: ["창틀 실리콘 곰팡이", "방충망 찢어짐", "잠금장치", "결로 자국"],
    door: ["문짝 흠·구멍", "손잡이·도어락", "경첩"],
    "door-bathroom": ["문짝 흠·구멍", "손잡이", "문틀 아래 부식"],
    "front-door": ["현관문 안쪽 흠", "도어락·손잡이", "바닥 타일 깨짐"],
    ceiling: ["곰팡이", "누수 얼룩"],
    closet: ["선반·경첩", "곰팡이", "문 닫힘"],
    kitchen: ["하부장 안 물자국·누수", "수전·배수구", "화구·후드 기름때", "상판 흠"],
    fridge: ["그 자리 바닥", "뒤쪽 벽 얼룩"],
    washer: ["그 자리 바닥", "급수 수전·배수구 주변 물자국"],
    toilet: ["바닥 실리콘", "뚜껑·시트 금", "물탱크"],
    basin: ["수전 물때·녹", "배수 마개", "아래 배관 물기", "거울"],
    shower: ["타일 줄눈 곰팡이", "샤워기 헤드·호스", "유리"],
    bathtub: ["타일 줄눈 곰팡이", "욕조 금·변색", "배수구"],
    drain: ["막힘·냄새", "둘레 줄눈"],
    vent: ["환풍기", "천장재 얼룩·처짐"],
    balcony: ["벽 결로·곰팡이", "샷시 레일", "바닥"],
    entrance: ["현관문 안쪽·도어락", "바닥 타일 깨짐"],
    boiler: ["조절기 화면", "배관 물샘"],
    aircon: ["겉면 얼룩·필터", "배관 구멍 주변 벽"]
  };
  // 설비 핀이 바라볼 것
  var TARGETS = {
    kitchen: "싱크대 하부장 안과 화구", fridge: "냉장고 자리와 주변 바닥", washer: "세탁기 수전·배수구",
    toilet: "변기와 바닥 실리콘", basin: "세면대와 아래 배관", shower: "샤워부스 벽 타일·줄눈", bathtub: "욕조와 둘레 줄눈",
    boiler: "보일러 조절기와 배관", aircon: "에어컨 겉면과 배관 구멍"
  };
  // 크기를 알 수 있게 손가락·자를 함께(mydeposits: 넓게 한 장 뒤 가까이 한 장, 크기 기준을 함께)
  var CLOSEUP = "흠이 보이면 손가락이나 자를 옆에 대고 가까이 한 장 더";

  /** 방 전체 핀의 확인할 것: 벽 줄 + (바닥을 덮으면) 바닥 + (창이 보이면) 창, 4개까지. 화장실·베란다·현관은 그 공간 줄로 시작. */
  function coverageChecks(c, spaceType) {
    var own = spaceType === "bathroom" || spaceType === "balcony" || spaceType === "entrance";
    var base = CHECKS[own ? spaceType : "wall"];
    var out = base.slice(0, 2);
    if (c && c.floor && !own) out.push(CHECKS.floor[0]);   // 화장실·베란다·현관 줄에는 바닥이 이미 들어 있다
    if (c && c.window) out.push(CHECKS.window[0]);
    for (var i = 2; out.length < 4 && i < base.length; i++) out.push(base[i]);
    return out.slice(0, 4);
  }

  /** 문 이름: 바깥이면 "현관문", 이어진 공간을 알면 "화장실 문", 아니면 "문". */
  function doorName(o, linkNames) {
    if (o.to === "outside") return "현관문";
    if (o.to && linkNames && linkNames[o.to]) return linkNames[o.to] + " 문";
    return "문";
  }

  var STEP_M = 0.7;   // 한 걸음
  var COS45 = Math.SQRT1_2;

  /**
   * 서는 곳을 말로: 가장 가까운 이름 있는 기준(문·창·물건)의 "앞"(기준의 앞면 ±45° 안) 또는 "옆", 거리는 걸음으로.
   * 들어오는 방향이 정해져 있지 않으므로 왼쪽·오른쪽은 쓰지 않고, 어림한 크기라 m 숫자도 쓰지 않는다.
   */
  function standText(room, p, opts) {
    opts = opts || {};
    if (opts.threshold) return (opts.spaceName || "이 공간") + " 문턱에서";
    var best = null;
    function consider(name, q, normal) {
      var d = G.dist(p, q);
      if (!best || d < best.d) best = { name: name, q: q, n: normal, d: d };
    }
    (room.openings || []).forEach(function (o) {
      var e = G.openingEnds(room, o), w = G.wall(room, o.wall);
      consider(o.type === "door" ? doorName(o, opts.linkNames) : "창", nearestOnSegment(p, e[0], e[1]), w.inward);
    });
    (room.furniture || []).forEach(function (f) {
      var c = G.furnitureCorners(f), ax = G.furnitureAxes(f), q = null, dq = Infinity;
      if (G.pointInFurniture(f, p)) q = p.slice();
      else for (var i = 0; i < 4; i++) {
        var s = nearestOnSegment(p, c[i], c[(i + 1) % 4]), d = G.dist(p, s);
        if (d < dq) { dq = d; q = s; }
      }
      consider(f.label || (G.FURNITURE_TYPES[f.type] || G.FURNITURE_TYPES.other).label, q, G.scale(ax.uy, -1));
    });
    if (!best) return "공간 가운데";
    var v = G.sub(p, best.q), rel = G.len(v) < 1e-6 || G.dot(G.norm(v), best.n) >= COS45 ? "앞" : "옆";
    var steps = Math.round(best.d / STEP_M);
    return steps === 0 ? best.name + " 바로 " + rel : best.name + " " + rel + ", " + steps + "걸음";
  }

  function nearestOnSegment(p, a, b) {
    var ab = G.sub(b, a), L2 = G.dot(ab, ab);
    var t = L2 ? Math.max(0, Math.min(1, G.dot(G.sub(p, a), ab) / L2)) : 0;
    return G.add(a, G.scale(ab, t));
  }

  var api = {
    FOV: FOV, holdFor: holdFor, fovFor: fovFor, CHECKS: CHECKS, TARGETS: TARGETS, CLOSEUP: CLOSEUP,
    coverageChecks: coverageChecks, doorName: doorName, standText: standText
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLPinGuide = api;
})(this);
