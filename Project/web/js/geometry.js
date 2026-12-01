/* Created: 2026-11-27
 * 파노라마 ↔ 방(세계) 좌표 변환과 도면 계산. docs/DESIGN.md 2~4장의 약속을 그대로 코드로 옮겼다.
 * 브라우저(전역 BLGeom)와 Node 테스트(module.exports) 양쪽에서 쓴다.
 */
(function (root) {
  "use strict";

  var TAU = Math.PI * 2;

  // ───── 파노라마 각도 ─────
  function uvToAngles(u, v) {
    return { theta: (u - 0.5) * TAU, phi: (0.5 - v) * Math.PI };
  }

  function wrapU(u) {
    u = u % 1;
    return u < 0 ? u + 1 : u;
  }

  function anglesToUv(theta, phi) {
    return { u: wrapU(theta / TAU + 0.5), v: 0.5 - phi / Math.PI };
  }

  function dirFromAngles(theta, phi) {
    var c = Math.cos(phi);
    return [c * Math.sin(theta), c * Math.cos(theta), Math.sin(phi)];
  }

  function anglesFromDir(d) {
    var len = Math.hypot(d[0], d[1], d[2]) || 1;
    return { theta: Math.atan2(d[0], d[1]), phi: Math.asin(Math.max(-1, Math.min(1, d[2] / len))) };
  }

  // ───── 바닥·천장 점 ─────
  /** 파노라마의 바닥 쪽 점(v > 0.5) → 바닥 위 점 [x, y]. 지평선 위면 null. */
  function floorPointFromUv(u, v, camHeight) {
    var a = uvToAngles(u, v);
    if (a.phi >= -1e-4) return null;
    var r = camHeight / Math.tan(-a.phi);
    return [r * Math.sin(a.theta), r * Math.cos(a.theta)];
  }

  /** 천장 쪽 점(v < 0.5) → 천장 위 점 [x, y]. */
  function ceilingPointFromUv(u, v, camHeight, ceilingHeight) {
    var a = uvToAngles(u, v);
    if (a.phi <= 1e-4) return null;
    var r = (ceilingHeight - camHeight) / Math.tan(a.phi);
    return [r * Math.sin(a.theta), r * Math.cos(a.theta)];
  }

  /** 세계 점 (x, y, z) → 파노라마 {u, v}. 카메라는 (0, 0, camHeight). */
  function uvFromPoint(x, y, z, camHeight) {
    var theta = Math.atan2(x, y);
    var phi = Math.atan2(z - camHeight, Math.hypot(x, y));
    return anglesToUv(theta, phi);
  }

  /** 같은 방향의 바닥 모서리 v와 천장 모서리 v로 천장 높이를 구한다. */
  function ceilingHeightFromPair(vFloor, vCeil, camHeight) {
    var phiF = (0.5 - vFloor) * Math.PI, phiC = (0.5 - vCeil) * Math.PI;
    if (phiF >= 0 || phiC <= 0) return null;
    var r = camHeight / Math.tan(-phiF);
    return camHeight + r * Math.tan(phiC);
  }

  // ───── 2D 벡터·다각형 ─────
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
  function scale(a, s) { return [a[0] * s, a[1] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1]; }
  function cross(a, b) { return a[0] * b[1] - a[1] * b[0]; }
  function len(a) { return Math.hypot(a[0], a[1]); }
  function norm(a) { var l = len(a) || 1; return [a[0] / l, a[1] / l]; }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  /** 신발끈 공식 넓이(수학 좌표, 반시계 양수). 이 프로젝트의 꼭짓점은 시계 방향이라 음수가 정상. */
  function signedArea(poly) {
    var s = 0;
    for (var i = 0; i < poly.length; i++) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  }

  function area(poly) { return Math.abs(signedArea(poly)); }

  function perimeter(poly) {
    var s = 0;
    for (var i = 0; i < poly.length; i++) s += dist(poly[i], poly[(i + 1) % poly.length]);
    return s;
  }

  /** 꼭짓점을 위에서 봤을 때 시계 방향(θ 증가 순서)으로 맞춘다. */
  function toClockwise(poly) {
    return signedArea(poly) > 0 ? poly.slice().reverse() : poly.slice();
  }

  /** 카메라에서 본 방위 θ 순서로 정렬하고 가장 왼쪽(θ 최소)부터 시작하게 한다. */
  function sortByTheta(poly) {
    return poly.slice().sort(function (a, b) { return Math.atan2(a[0], a[1]) - Math.atan2(b[0], b[1]); });
  }

  function pointInPolygon(p, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    return inside;
  }

  function distToSegment(p, a, b) {
    var ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)));
    return dist(p, add(a, scale(ab, t)));
  }

  function distToPolygonEdges(p, poly) {
    var m = Infinity;
    for (var i = 0; i < poly.length; i++) m = Math.min(m, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
    return m;
  }

  /**
   * 선분 p→q와 선분 a→b가 만나면 p→q 위의 매개변수 t(0~1), 안 만나면 null.
   * 끝점을 살짝 빼서(eps) 같은 벽 위의 목표점이 자기 벽에 막히지 않게 한다.
   */
  function segmentIntersectT(p, q, a, b, eps) {
    eps = eps || 1e-9;
    var r = sub(q, p), s = sub(b, a), den = cross(r, s);
    if (Math.abs(den) < 1e-12) return null;
    var ap = sub(a, p), t = cross(ap, s) / den, w = cross(ap, r) / den;
    if (t > eps && t < 1 - eps && w >= -1e-9 && w <= 1 + 1e-9) return t;
    return null;
  }

  // ───── 벽·문·창 ─────
  function wall(room, i) {
    var c = room.corners, a = c[i], b = c[(i + 1) % c.length];
    var d = norm(sub(b, a));
    // 시계 방향 다각형에서 방 안쪽은 진행 방향의 오른쪽 → (dy, -dx)
    return { i: i, a: a, b: b, dir: d, inward: [d[1], -d[0]], length: dist(a, b) };
  }

  function walls(room) {
    var out = [];
    for (var i = 0; i < room.corners.length; i++) out.push(wall(room, i));
    return out;
  }

  /** 문·창의 양 끝점(바닥 위) [p0, p1]. offset/width가 벽을 넘으면 벽 안으로 자른다. */
  function openingEnds(room, op) {
    var w = wall(room, op.wall);
    var s = Math.max(0, Math.min(w.length, op.offset)), e = Math.max(0, Math.min(w.length, op.offset + op.width));
    return [add(w.a, scale(w.dir, s)), add(w.a, scale(w.dir, e))];
  }

  /** 벽 위의 점 p에 가장 가까운 벽 번호와 offset. */
  function nearestWallOffset(room, p) {
    var best = null;
    walls(room).forEach(function (w) {
      var t = Math.max(0, Math.min(w.length, dot(sub(p, w.a), w.dir)));
      var d = dist(p, add(w.a, scale(w.dir, t)));
      if (!best || d < best.dist) best = { wall: w.i, offset: t, dist: d };
    });
    return best;
  }

  // ───── 가구 ─────
  var FURNITURE_TYPES = {
    bed: { label: "침대", w: 2.0, d: 1.1, h: 0.5 },
    desk: { label: "책상", w: 1.2, d: 0.6, h: 0.75 },
    chair: { label: "의자", w: 0.5, d: 0.5, h: 0.9 },
    wardrobe: { label: "옷장", w: 1.0, d: 0.6, h: 2.0, inside: true },
    shelf: { label: "선반·수납장", w: 0.8, d: 0.35, h: 1.8, inside: true },
    kitchen: { label: "주방(싱크대·화구)", w: 1.6, d: 0.6, h: 0.9 },
    fridge: { label: "냉장고", w: 0.6, d: 0.65, h: 1.6 },
    washer: { label: "세탁기", w: 0.6, d: 0.6, h: 0.85 },
    table: { label: "테이블", w: 0.8, d: 0.8, h: 0.72 },
    sofa: { label: "소파", w: 1.8, d: 0.8, h: 0.8 },
    tv: { label: "TV·모니터", w: 1.0, d: 0.25, h: 0.6 },
    // 2026-12-01 화장실·현관 설비. z = 상자 아랫면 높이(벽걸이). seeThrough = 유리라 뒤를 가리지 않음.
    toilet: { label: "변기", w: 0.4, d: 0.65, h: 0.75 },
    basin: { label: "세면대", w: 0.55, d: 0.45, h: 0.2, z: 0.7 },
    shower: { label: "샤워부스", w: 0.9, d: 0.9, h: 2.0, seeThrough: true },
    bathtub: { label: "욕조", w: 1.5, d: 0.7, h: 0.55 },
    shoe_cabinet: { label: "신발장", w: 0.9, d: 0.35, h: 1.2, inside: true },
    boiler: { label: "보일러", w: 0.45, d: 0.3, h: 0.7, z: 1.2 },
    aircon: { label: "에어컨", w: 0.9, d: 0.25, h: 0.3, z: 1.9 },
    other: { label: "기타", w: 0.6, d: 0.6, h: 0.8 }
  };

  function furnitureType(f) { return FURNITURE_TYPES[f && f.type] || FURNITURE_TYPES.other; }

  /** 가구 상자 아랫면 높이(m). 가구에 적힌 z가 먼저, 없으면 종류 기본값(벽걸이), 아니면 바닥(0). */
  function furnitureZ(f) {
    if (f && typeof f.z === "number" && isFinite(f.z)) return f.z;
    return furnitureType(f).z || 0;
  }

  /** 뒤를 가리는지(유리 샤워부스는 가리지 않는다). */
  function blocksView(f) { return !furnitureType(f).seeThrough; }

  /** 바닥을 차지하는지(1 m 넘게 떠 있는 벽걸이 아래에는 설 수 있고 바닥도 보인다). */
  function occupiesFloor(f) { return furnitureZ(f) < 1.0; }

  /** 가구의 로컬 축. rot은 위에서 보면 시계 방향(yaw와 같은 방향). rot=0이면 폭이 +x, 깊이가 +y. */
  function furnitureAxes(f) {
    var c = Math.cos(f.rot || 0), s = Math.sin(f.rot || 0);
    return { ux: [c, -s], uy: [s, c] };
  }

  /** 가구 바닥 사각형의 네 꼭짓점(위에서 봐서 시계 방향). */
  function furnitureCorners(f) {
    var ax = furnitureAxes(f), hw = f.w / 2, hd = f.d / 2, c = [f.x, f.y];
    return [
      add(c, add(scale(ax.ux, -hw), scale(ax.uy, hd))),
      add(c, add(scale(ax.ux, hw), scale(ax.uy, hd))),
      add(c, add(scale(ax.ux, hw), scale(ax.uy, -hd))),
      add(c, add(scale(ax.ux, -hw), scale(ax.uy, -hd)))
    ];
  }

  /** 세계 점을 가구 로컬 좌표로. */
  function toFurnitureLocal(f, p) {
    var ax = furnitureAxes(f), d = sub(p, [f.x, f.y]);
    return [dot(d, ax.ux), dot(d, ax.uy)];
  }

  function pointInFurniture(f, p, margin) {
    margin = margin || 0;
    var l = toFurnitureLocal(f, p);
    return Math.abs(l[0]) <= f.w / 2 + margin && Math.abs(l[1]) <= f.d / 2 + margin;
  }

  /**
   * 선분 p→q가 가구 바닥 사각형을 지나는 구간 [t0, t1](0~1). 안 지나면 null.
   * 로컬 좌표에서 슬래브 방식으로 자른다.
   */
  function segmentBoxRange(f, p, q) {
    var lp = toFurnitureLocal(f, p), lq = toFurnitureLocal(f, q);
    var d = sub(lq, lp), t0 = 0, t1 = 1, half = [f.w / 2, f.d / 2];
    for (var k = 0; k < 2; k++) {
      if (Math.abs(d[k]) < 1e-12) {
        if (Math.abs(lp[k]) > half[k]) return null;
      } else {
        var a = (-half[k] - lp[k]) / d[k], b = (half[k] - lp[k]) / d[k];
        if (a > b) { var tmp = a; a = b; b = tmp; }
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
        if (t0 > t1) return null;
      }
    }
    return [t0, t1];
  }

  /** 가구를 가장 가까운 벽에 붙이고 벽과 나란히 돌린다(AI가 방향만 알려 준 가구를 처음 놓을 때). */
  function snapFurnitureToWall(room, f, theta) {
    var hit = rayToWalls(room, [0, 0], theta);
    if (!hit) return f;
    var w = wall(room, hit.wall);
    // 폭(w)이 벽과 나란하도록: 로컬 +x가 벽 방향, 로컬 +y는 벽 바깥쪽(뒤)이 되게
    var rot = Math.atan2(w.dir[0], w.dir[1]) - Math.PI / 2; // ux = dir 이 되는 회전
    var out = Object.assign({}, f, { rot: normalizeAngle(rot) });
    var along = Math.max(f.w / 2, Math.min(w.length - f.w / 2, dot(sub(hit.point, w.a), w.dir)));
    var base = add(w.a, scale(w.dir, along));
    var c = add(base, scale(w.inward, f.d / 2 + 0.02));
    out.x = c[0];
    out.y = c[1];
    return out;
  }

  // ───── 광선 ─────
  /** 점 p에서 방위 theta로 쏜 광선이 처음 닿는 벽. */
  function rayToWalls(room, p, theta) {
    var far = add(p, scale([Math.sin(theta), Math.cos(theta)], 100));
    var best = null;
    walls(room).forEach(function (w) {
      var t = segmentIntersectT(p, far, w.a, w.b, 0);
      if (t !== null && (!best || t < best.t)) best = { wall: w.i, t: t, point: add(p, scale(sub(far, p), t)) };
    });
    return best;
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= TAU;
    while (a <= -Math.PI) a += TAU;
    return a;
  }

  // ───── 파노라마에서 얻은 모서리 → 방 ─────
  /**
   * 바닥 모서리 {u, v}(그리고 선택적으로 천장 vCeil) 목록으로 방 다각형과 천장 높이를 만든다.
   * corners는 u 오름차순이어야 한다(= 시계 방향).
   */
  function roomFromPanoCorners(panoCorners, camHeight) {
    var pts = [], heights = [];
    panoCorners.forEach(function (c) {
      var p = floorPointFromUv(c.u, c.vFloor !== undefined ? c.vFloor : c.v, camHeight);
      if (p) pts.push(p);
      if (c.vCeil !== undefined && c.vCeil !== null) {
        var h = ceilingHeightFromPair(c.vFloor, c.vCeil, camHeight);
        if (h && h > camHeight && h < 5) heights.push(h);
      }
    });
    heights.sort(function (a, b) { return a - b; });
    var ceiling = heights.length ? heights[Math.floor(heights.length / 2)] : null;
    return { corners: toClockwise(pts), ceilingHeight: ceiling };
  }

  /** 방 모서리 → 파노라마 바닥 모서리 {u, v}. */
  function panoCornersFromRoom(room) {
    var h = room.camera.height;
    return room.corners.map(function (c) { return uvFromPoint(c[0], c[1], 0, h); });
  }

  /**
   * 벽 위쪽·아래쪽 경계선을 파노라마에 그리기 위한 점열. 직선 벽은 파노라마에서 곡선이므로 잘게 나눈다.
   * 반환: [{u, v}] (u가 0/1 경계를 넘으면 break: true 점을 넣어 끊어 그리게 한다)
   */
  function wallCurve(room, i, z, steps) {
    steps = steps || 24;
    var w = wall(room, i), h = room.camera.height, out = [], prevU = null;
    for (var k = 0; k <= steps; k++) {
      var p = add(w.a, scale(sub(w.b, w.a), k / steps));
      var uv = uvFromPoint(p[0], p[1], z, h);
      if (prevU !== null && Math.abs(uv.u - prevU) > 0.5) out.push({ break: true });
      out.push(uv);
      prevU = uv.u;
    }
    return out;
  }

  /** 세계의 3D 선분을 파노라마 곡선으로(가구 상자·문틀 표시용). */
  function segmentCurve(p0, p1, camHeight, steps) {
    steps = steps || 16;
    var out = [], prevU = null;
    for (var k = 0; k <= steps; k++) {
      var t = k / steps;
      var x = p0[0] + (p1[0] - p0[0]) * t, y = p0[1] + (p1[1] - p0[1]) * t, z = p0[2] + (p1[2] - p0[2]) * t;
      var uv = uvFromPoint(x, y, z, camHeight);
      if (prevU !== null && Math.abs(uv.u - prevU) > 0.5) out.push({ break: true });
      out.push(uv);
      prevU = uv.u;
    }
    return out;
  }

  /** 가구 상자의 12개 모서리(3D 선분). */
  function furnitureEdges(f) {
    var b = furnitureCorners(f), edges = [], z0 = furnitureZ(f), z1 = z0 + f.h;
    for (var i = 0; i < 4; i++) {
      var a = b[i], c = b[(i + 1) % 4];
      edges.push([[a[0], a[1], z0], [c[0], c[1], z0]]);
      edges.push([[a[0], a[1], z1], [c[0], c[1], z1]]);
      edges.push([[a[0], a[1], z0], [a[0], a[1], z1]]);
    }
    return edges;
  }

  // ───── 방 데이터 ─────
  function emptyRoom() {
    return {
      format: "banglog-room", version: 1, units: "m",
      camera: { height: 1.4 }, ceilingHeight: 2.4,
      corners: [], openings: [], furniture: [], pano: null
    };
  }

  var DEFAULT_BOX = [[-1.6, 2.2], [1.6, 2.2], [1.6, -2.2], [-1.6, -2.2]];

  /** 기본 사각형 방(AI 없이 직접 보정을 시작할 때). */
  function defaultRoom(camHeight) {
    var r = emptyRoom();
    r.camera.height = camHeight || 1.4;
    r.corners = DEFAULT_BOX.map(function (c) { return c.slice(); });
    return r;
  }

  /**
   * 모서리가 아직 손대지 않은 기본 사각형인지(휴대폰 높이를 바꿔 통째로 커지고 작아진 것도 포함).
   * 2026-11-28 실제 시험에서 이 사각형이 그대로 3D가 되어 "인식이 이상하다"고 보였다. 맞추기 전에는 핀·3D로 넘어가지 않는다.
   */
  function isDefaultBox(room) {
    var c = room && room.corners;
    if (!c || c.length !== 4) return false;
    var k = c[1][0] / DEFAULT_BOX[1][0];
    if (!(k > 0)) return false;
    for (var i = 0; i < 4; i++) {
      if (Math.abs(c[i][0] - DEFAULT_BOX[i][0] * k) > 1e-6 || Math.abs(c[i][1] - DEFAULT_BOX[i][1] * k) > 1e-6) return false;
    }
    return true;
  }

  /** 저장·불러오기 전에 모양을 검사한다. 문제를 한국어 문장 목록으로 돌려준다. */
  function validateRoom(room) {
    var errors = [];
    if (!room || room.format !== "banglog-room") errors.push("방로그 방 파일이 아닙니다.");
    else {
      if (!Array.isArray(room.corners) || room.corners.length < 3) errors.push("방 모서리가 3개 이상 필요합니다.");
      else {
        if (!pointInPolygon([0, 0], room.corners)) errors.push("촬영 위치가 방 안에 있지 않습니다. 모서리를 다시 맞춰 주세요.");
        // 작은 화장실·현관(1 ㎡ 남짓)도 받는다. 그보다 작으면 휴대폰 높이나 모서리가 잘못됐을 가능성이 크다.
        if (area(room.corners) < 0.5) errors.push("공간이 너무 작습니다(0.5㎡ 미만). 휴대폰 높이나 모서리를 확인해 주세요.");
      }
      if (!(room.camera && room.camera.height > 0.3 && room.camera.height < 2.5)) errors.push("카메라 높이는 0.3~2.5 m 사이여야 합니다.");
    }
    return errors;
  }

  var api = {
    TAU: TAU,
    uvToAngles: uvToAngles, anglesToUv: anglesToUv, wrapU: wrapU,
    dirFromAngles: dirFromAngles, anglesFromDir: anglesFromDir,
    floorPointFromUv: floorPointFromUv, ceilingPointFromUv: ceilingPointFromUv, uvFromPoint: uvFromPoint,
    ceilingHeightFromPair: ceilingHeightFromPair,
    sub: sub, add: add, scale: scale, dot: dot, cross: cross, len: len, norm: norm, dist: dist,
    signedArea: signedArea, area: area, perimeter: perimeter, toClockwise: toClockwise, sortByTheta: sortByTheta,
    pointInPolygon: pointInPolygon, distToSegment: distToSegment, distToPolygonEdges: distToPolygonEdges,
    segmentIntersectT: segmentIntersectT,
    wall: wall, walls: walls, openingEnds: openingEnds, nearestWallOffset: nearestWallOffset,
    FURNITURE_TYPES: FURNITURE_TYPES, furnitureAxes: furnitureAxes, furnitureCorners: furnitureCorners,
    furnitureZ: furnitureZ, blocksView: blocksView, occupiesFloor: occupiesFloor,
    toFurnitureLocal: toFurnitureLocal, pointInFurniture: pointInFurniture, segmentBoxRange: segmentBoxRange,
    snapFurnitureToWall: snapFurnitureToWall, furnitureEdges: furnitureEdges,
    rayToWalls: rayToWalls, normalizeAngle: normalizeAngle,
    roomFromPanoCorners: roomFromPanoCorners, panoCornersFromRoom: panoCornersFromRoom,
    wallCurve: wallCurve, segmentCurve: segmentCurve,
    emptyRoom: emptyRoom, defaultRoom: defaultRoom, isDefaultBox: isDefaultBox, validateRoom: validateRoom
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLGeom = api;
})(this);
