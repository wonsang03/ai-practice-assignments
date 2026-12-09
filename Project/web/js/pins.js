/* Created: 2026-11-27
 * 핀(촬영 자리) 자동 계산. docs/DESIGN.md 5장 형식으로 돌려준다.
 *
 * 1) 목표점: 벽(높이 3단), 바닥(격자), 가구 앞면에 점을 흩뿌린다.
 * 2) 후보: 방 안 격자 위치 × 15° 간격 방향. 위치마다 목표점이 보이는지(화각·거리·벽을 마주 보는 각도·
 *    가구·꺾인 벽에 가리는지)를 미리 계산해 둔다. 가구 가림은 높이까지 따지는 2.5D 계산이다
 *    (낮은 침대 너머의 벽 윗부분은 보이고, 높은 옷장 뒤는 안 보임).
 * 3) 탐욕적 집합 덮기: 새로 덮는 목표점 가중치가 가장 큰 후보를 하나씩 고른다.
 * 4) 놓치기 쉬운 곳(문 뒤, 옷장·수납장 안, 창틀, 천장 모서리)은 규칙으로 따로 핀을 둔다.
 * 5) 현관 쪽부터 동선이 짧게 번호를 매긴다.
 * 2026-12-01: 화각을 실제 휴대폰(가로 1× 67°×53°)에 맞춤(전에는 세로 화각을 82°로 너무 넓게 봤다), 찍는 높이를 키에서,
 *   좁은 공간(profile "small")은 0.5× 광각·벽에 더 가까운 자리·문턱 자리로 계산. 핀마다 들기(hold)·줌(zoom)·높이(height).
 * 2026-12-08: 핀 = 방 전체(빠짐없이) + 상태를 확대해 볼 곳(문 뒤·창틀·옷장 안·설비·천장 구석). 사진 여러 장으로 만든 실제 방 42개에서
 *   좁은 방은 설 자리가 없어 방 전체 핀 1개·벽 9%, 대신 선 자리가 침대 위, 조각난 욕조마다 핀이 생겼다 →
 *   설 자리가 적으면 간격을 단계적으로 풀고 실제로 사진 찍은 자리(opts.stands)를 후보로, 확대 핀은 대상이 보이는 자리에만,
 *   가구 위에는 절대 세우지 않고, 같은 종류로 붙은 조각은 핀 하나, 7 m² 미만 방은 좁은 공간 규칙.
 */
(function (root) {
  "use strict";

  var isNode = typeof module !== "undefined" && module.exports;
  var G = isNode ? require("./geometry.js") : root.BLGeom;
  var PG = isNode ? require("./pin-guide.js") : root.BLPinGuide;
  var DEG = Math.PI / 180;

  var DEFAULTS = {
    hfov: 67,             // 방 전체 핀: 휴대폰을 가로로 든 기본 카메라(1×) 가로 화각(°)
    aspect: 0.75,         // 세로 화각 비율(tan): 가로로 든 4:3 사진이라 세로가 짧다(53°)
    shotHeight: 1.3,      // 핀 사진을 찍는 높이(m). 앱은 키 × 0.72(가슴 높이)를 넘긴다
    profile: "normal",    // "small"(화장실·현관·베란다…)이면 0.5× 광각, 벽 가까운 자리, 문턱 자리
    pitch: -10,           // 기본 카메라 기울기(°)
    grid: 0.35,           // 후보 위치 간격(m)
    wallClearance: 0.45,  // 벽에서 최소 거리(m)
    dirStep: 15,          // 후보 방향 간격(°)
    maxCoveragePins: 6,   // 집 전체 25곳 안팎(이삿날 15분)을 맞추려고 공간당 방 전체 핀을 줄임(전에는 8)
    targetCoverage: 0.97,
    minQuality: 0.3,      // 이 이상으로 보여야 "찍혔다"고 본다
    maxDist: 4.5,
    minDist: 0.5
  };
  // 좁은 공간: 1.2 m 폭이면 벽에서 0.45 m 떨어진 자리가 거의 없어서 줄이고, 방 전체 핀은 3곳까지
  var SMALL = { wallClearance: 0.25, minDist: 0.3, grid: 0.2, maxCoveragePins: 3 };

  // ───── 목표점 ─────
  function buildSamples(room) {
    var samples = [];
    var ceil = room.ceilingHeight || 2.4;
    var heights = [0.25, 1.2, Math.min(2.0, ceil - 0.25)];
    G.walls(room).forEach(function (w) {
      var n = Math.max(1, Math.round(w.length / 0.3));
      for (var k = 0; k < n; k++) {
        var p = G.add(w.a, G.scale(w.dir, ((k + 0.5) / n) * w.length));
        heights.forEach(function (z) {
          samples.push({ kind: "wall", wall: w.i, p: p, z: z, n: w.inward, weight: 1 });
        });
      }
    });

    // 바닥: 가구 밑은 빼고, 벽에 너무 붙은 점도 뺀다(벽 아랫단 목표점이 대신함)
    var xs = room.corners.map(function (c) { return c[0]; }), ys = room.corners.map(function (c) { return c[1]; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    for (var x = minX + 0.2; x < maxX; x += 0.45) {
      for (var y = minY + 0.2; y < maxY; y += 0.45) {
        var q = [x, y];
        if (!G.pointInPolygon(q, room.corners) || G.distToPolygonEdges(q, room.corners) < 0.15) continue;
        if (room.furniture.some(function (f) { return G.occupiesFloor(f) && G.pointInFurniture(f, q, 0.05); })) continue;
        samples.push({ kind: "floor", p: q, z: 0, n: null, weight: 0.6 });
      }
    }

    // 가구: 벽에 붙지 않은 옆면의 가운데, 높이 60%
    room.furniture.forEach(function (f, fi) {
      var c = G.furnitureCorners(f);
      for (var i = 0; i < 4; i++) {
        var a = c[i], b = c[(i + 1) % 4], mid = G.scale(G.add(a, b), 0.5);
        var out = G.norm([b[1] - a[1], a[0] - b[0]]); // 시계 방향 사각형의 바깥 법선
        var probe = G.add(mid, G.scale(out, 0.12));
        if (!G.pointInPolygon(probe, room.corners) || G.distToPolygonEdges(probe, room.corners) < 0.08) continue;
        // 다른 가구에 맞붙은 면(냉장고 옆면과 싱크대 등)은 사진에 담을 수 없으므로 목표에서 뺀다
        if (room.furniture.some(function (g, gi) { return gi !== fi && G.pointInFurniture(g, probe, 0.02); })) continue;
        samples.push({ kind: "furniture", furniture: fi, p: G.add(mid, G.scale(out, 0.01)), z: G.furnitureZ(f) + f.h * 0.6, n: out, weight: 1.5 }); // 옵션 가구 앞면은 하나하나가 중요해서 가중치를 높인다
      }
    });
    return samples;
  }

  // ───── 보이는지 ─────
  /** 카메라 c(높이 hc)에서 목표점 s가 얼마나 잘 보이는지 0~1. 방향(화각)은 따지지 않는다. */
  function visibility(room, c, hc, s, opts) {
    var d = G.dist(c, s.p);
    if (d < opts.minDist || d > opts.maxDist) return 0;
    var to = G.norm(G.sub(c, s.p));
    var facing = 1;
    if (s.n) {
      facing = G.dot(s.n, to);
      if (facing < 0.2) return 0;
    }
    // 꺾인 방(ㄱ자 등)에서 벽에 가리는지. 목표점이 있는 벽 자신은 끝점 여유로 넘어간다.
    // 열린 문은 지나간다(좁은 화장실을 문턱에서 들여다보는 핀).
    var ws = G.walls(room);
    for (var i = 0; i < ws.length; i++) {
      if (s.kind === "wall" && s.wall === i) continue;
      var t = G.segmentIntersectT(c, s.p, ws[i].a, ws[i].b, 1e-6);
      if (t === null) continue;
      if (!throughDoor(room, ws[i], G.add(c, G.scale(G.sub(s.p, c), t)), hc + (s.z - hc) * t)) return 0;
    }
    // 가구 가림(2.5D): 선분이 가구 바닥 사각형을 지나는 구간의 시선 높이가 가구 상자 높이 [z, z+h]와 겹치면 가림.
    // 벽걸이(에어컨·보일러)는 아래로 지나가는 시선을 가리지 않고, 유리 샤워부스는 아예 가리지 않는다.
    for (var k = 0; k < room.furniture.length; k++) {
      if (s.kind === "furniture" && s.furniture === k) continue;
      var f = room.furniture[k];
      if (!G.blocksView(f)) continue;
      var range = G.segmentBoxRange(f, c, s.p);
      if (!range) continue;
      var za = hc + (s.z - hc) * range[0], zb = hc + (s.z - hc) * range[1], fz = G.furnitureZ(f);
      if (Math.min(za, zb) < fz + f.h && Math.max(za, zb) > fz) return 0;
    }
    var distQ = d < 1 ? 0.6 + 0.4 * d : d <= 3 ? 1 : Math.max(0.3, 1 - (d - 3) / 3);
    return Math.max(0, Math.min(1, facing)) * distQ;
  }

  /** 벽 w 위의 점 x(높이 z)가 그 벽의 문 구멍 안인지. */
  function throughDoor(room, w, x, z) {
    var along = G.dot(G.sub(x, w.a), w.dir);
    return room.openings.some(function (o) {
      return o.type === "door" && o.wall === w.i && along > o.offset + 0.03 && along < o.offset + o.width - 0.03 &&
        z > 0.02 && z < (o.height || 2.05) - 0.02;
    });
  }

  /** 문턱 자리: 문 가운데에서 바깥쪽으로 0.15 m, 0.3 m. 좁은 화장실은 문턱에서 들여다보며 찍는 게 보통이다. */
  function thresholdPositions(room) {
    var out = [];
    room.openings.forEach(function (o) {
      if (o.type !== "door") return;
      var w = G.wall(room, o.wall), e = G.openingEnds(room, o), mid = G.scale(G.add(e[0], e[1]), 0.5);
      [0.15, 0.3].forEach(function (k) {
        var p = G.add(mid, G.scale(w.inward, -k));
        p.threshold = true;
        p.opening = o.id;
        out.push(p);
      });
    });
    return out;
  }

  function inView(c, hc, yaw, pitch, s, opts) {
    var bearing = Math.atan2(s.p[0] - c[0], s.p[1] - c[1]);
    var dh = Math.abs(G.normalizeAngle(bearing - yaw));
    var halfH = (opts.hfov / 2) * DEG * 0.92;
    if (dh > halfH) return false;
    var halfV = Math.atan(Math.tan((opts.hfov / 2) * DEG) * opts.aspect) * 0.92;
    var elev = Math.atan2(s.z - hc, G.dist(c, s.p));
    return Math.abs(elev - pitch) <= halfV;
  }

  // ───── 설 자리 ─────
  function onFloorFurniture(room, p, margin) {
    return room.furniture.some(function (f) { return G.occupiesFloor(f) && G.pointInFurniture(f, p, margin); });
  }

  /** 사진 여러 장 공간에서 사람이 실제로 서서 찍은 자리(opts.stands: [{x,y}] 또는 [x,y]) 중 지금도 설 수 있는 곳.
   *  2026-12-08: 침대가 바닥을 거의 덮은 좁은 방은 격자 규칙으로는 설 자리가 1%뿐이었다 — 실제로 서 있던 곳이 가장 확실한 후보다. */
  function standSpots(room, opts) {
    return (opts.stands || []).map(function (s) { return Array.isArray(s) ? [s[0], s[1]] : [s.x, s.y]; })
      .filter(function (p) {
        return isFinite(p[0]) && isFinite(p[1]) && G.pointInPolygon(p, room.corners) &&
          G.distToPolygonEdges(p, room.corners) >= 0.15 && !onFloorFurniture(room, p, 0.05);
      })
      .map(function (p) { p.photo = true; return p; });
  }

  function gridPositions(room, wallClearance, furnMargin, grid) {
    var xs = room.corners.map(function (c) { return c[0]; }), ys = room.corners.map(function (c) { return c[1]; });
    var out = [];
    for (var x = Math.min.apply(null, xs) + grid / 2; x < Math.max.apply(null, xs); x += grid) {
      for (var y = Math.min.apply(null, ys) + grid / 2; y < Math.max.apply(null, ys); y += grid) {
        var p = [x, y];
        if (!G.pointInPolygon(p, room.corners) || G.distToPolygonEdges(p, room.corners) < wallClearance) continue;
        if (onFloorFurniture(room, p, furnMargin)) continue;
        out.push(p);
      }
    }
    return out;
  }

  // 설 자리가 이보다 적으면(가구로 꽉 찬 방) 벽·가구에 더 붙어 서도 되게 단계적으로 푼다
  var MIN_POSITIONS = 12;
  var RELAX = [{ wallClearance: 0.3, furnMargin: 0.12, grid: 0.25 }, { wallClearance: 0.2, furnMargin: 0.06, grid: 0.2 }];

  function candidatePositions(room, opts) {
    var margin = opts.profile === "small" ? 0.15 : 0.25;
    var out = gridPositions(room, opts.wallClearance, margin, opts.grid);
    for (var i = 0; i < RELAX.length && out.length < MIN_POSITIONS; i++) {
      var r = RELAX[i];
      out = gridPositions(room, Math.min(opts.wallClearance, r.wallClearance), Math.min(margin, r.furnMargin), Math.min(opts.grid, r.grid));
    }
    out = out.concat(standSpots(room, opts));
    if (opts.profile === "small") out = out.concat(thresholdPositions(room));
    return out;
  }

  /** c(높이 hc)에서 대상 점(target, 높이 tz)이 벽·다른 가구에 가리지 않는지. skip = 대상 물건(그 조각들)은 빼고 본다.
   *  확대 핀은 대상이 실제로 보이는 자리에 서야 한다(책상 너머 옷장 안은 못 찍음). 벽 위의 대상은 normal 쪽으로 6 cm 당겨서 본다. */
  function seesTarget(room, c, hc, target, tz, normal, skip) {
    var t = normal ? G.add(target, G.scale(normal, 0.06)) : target;
    var ws = G.walls(room);
    for (var i = 0; i < ws.length; i++) {
      var u = G.segmentIntersectT(c, t, ws[i].a, ws[i].b, 1e-6);
      if (u === null) continue;
      if (!throughDoor(room, ws[i], G.add(c, G.scale(G.sub(t, c), u)), hc + (tz - hc) * u)) return false;
    }
    for (var k = 0; k < room.furniture.length; k++) {
      var f = room.furniture[k];
      if ((skip && skip.indexOf(f) >= 0) || !G.blocksView(f)) continue;
      var range = G.segmentBoxRange(f, c, t);
      if (!range) continue;
      var za = hc + (tz - hc) * range[0], zb = hc + (tz - hc) * range[1], fz = G.furnitureZ(f);
      if (Math.min(za, zb) < fz + f.h && Math.max(za, zb) > fz) return false;
    }
    return true;
  }

  function polygonArea(poly) {
    var a = 0;
    for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2;
  }

  // ───── 이름·이유 ─────
  /** 핀이 바라보는 벽의 이름. 문이 있는 벽은 그 문이 이어지는 곳으로("화장실 문 쪽 벽", "현관문 쪽 벽"). */
  function describeView(room, p, yaw, opts) {
    var hit = G.rayToWalls(room, p, yaw);
    if (!hit) return { label: "방 안쪽", wall: null, window: false };
    var ops = room.openings.filter(function (o) { return o.wall === hit.wall; });
    if (ops.some(function (o) { return o.type === "window"; })) return { label: "창문 쪽 벽", wall: hit.wall, window: true };
    var door = ops.filter(function (o) { return o.type === "door"; })[0];
    if (door) return { label: PG.doorName(door, opts && opts.linkNames) + " 쪽 벽", wall: hit.wall, window: false };
    // 시선이 벽에 닿는 곳에서 가장 가까운, 그 벽에 붙은 가구 이름. 2026-12-08
    // 왜: 벽 전체에서 가운데가 가장 가까운 가구로 부르면 긴 벽은 어디를 보든 같은 이름이고, 구석 가구(세면대)는
    // 양쪽 두 벽의 이름이 돼서 냉장고를 보라는 핀에 "세면대 쪽 벽"이 붙었다(그 이름을 보고 엉뚱한 쪽으로 돈다).
    var w = G.wall(room, hit.wall), best = null;
    room.furniture.forEach(function (f) {
      var cs = G.furnitureCorners(f), gap = Infinity;
      cs.forEach(function (c) { gap = Math.min(gap, G.distToSegment(c, w.a, w.b)); });
      if (gap > 0.4) return;   // 그 벽에 붙어 있지 않음
      var l = G.toFurnitureLocal(f, hit.point);
      var d = Math.hypot(Math.max(0, Math.abs(l[0]) - f.w / 2), Math.max(0, Math.abs(l[1]) - f.d / 2));
      // 거리가 비슷하면 눈에 더 띄는 것(긴 변 × 높이: 낮은 침대보다 키 큰 옷장)
      var big = Math.max(f.w, f.d) * f.h;
      if (d <= 1.5 && (!best || d < best.d - 0.05 || (d < best.d + 0.05 && big > best.big))) best = { d: d, f: f, big: big };
    });
    if (best) return { label: (best.f.label || G.FURNITURE_TYPES[best.f.type].label) + " 쪽 벽", wall: hit.wall };
    // 닿는 곳 가까이 붙은 가구가 없으면 예전처럼 그 벽에 가장 가까운 가구
    room.furniture.forEach(function (f) {
      var d = G.distToSegment([f.x, f.y], w.a, w.b);
      if (d < 1.2 && (!best || d < best.d)) best = { d: d, f: f };
    });
    if (best) return { label: (best.f.label || G.FURNITURE_TYPES[best.f.type].label) + " 쪽 벽", wall: hit.wall };
    return { label: (hit.wall + 1) + "번 벽", wall: hit.wall };
  }

  function coverageReason(covered) {
    var parts = [];
    if (covered.wall) parts.push("벽 " + covered.wall + "곳");
    if (covered.floor) parts.push("바닥 " + covered.floor + "곳");
    if (covered.furniture) parts.push("가구 앞면 " + covered.furniture + "곳");
    return parts.length ? "아직 안 찍힌 " + parts.join(", ") + "이 이 한 장에 담겨요" : "다른 핀과 겹치지만 구도를 보완해요";
  }

  // ───── 놓치기 쉬운 곳 ─────
  /**
   * 목표 앞쪽 distance만큼 떨어진 이상적인 자리에서 가장 가까운, 서 있을 수 있는 자리.
   * 구석의 목표(문 뒤 등)는 바로 앞이 옆 벽에 너무 붙기 때문에 옆으로도 비켜 찾는다.
   */
  function standInFront(room, target, normal, distance, opts, look) {
    // 좁은 공간은 대상에 더 가까이·벽에 더 붙어 서도 된다. 그래도 없으면(가구로 꽉 찬 방) 한 번 더 붙어 서도 되게 넓혀 찾는다.
    // look = { z, skip }: 그 자리에서 대상이 가리지 않고 보여야 한다(확대 핀은 대상을 찍으려고 서는 자리).
    var small = opts && opts.profile === "small";
    var passes = [{ minD: small ? 0.4 : 0.6, edge: small ? 0.2 : 0.3, margin: 0.15, span: 0.8, far: 0.6 },
                  { minD: 0.35, edge: 0.15, margin: 0.05, span: 1.2, far: 1.0 }];
    var ideal = G.add(target, G.scale(normal, distance)), hc = opts.shotHeight || DEFAULTS.shotHeight;
    for (var k = 0; k < passes.length; k++) {
      var ps = passes[k], best = null;
      for (var dx = -ps.span; dx <= ps.span + 1e-4; dx += 0.1) {
        for (var dy = -ps.span; dy <= ps.span + 1e-4; dy += 0.1) {
          var p = [ideal[0] + dx, ideal[1] + dy], d = G.dist(p, target);
          if (d < ps.minD || d > distance + ps.far) continue;
          if (G.dot(G.sub(p, target), normal) < 0.3) continue; // 목표의 앞쪽이어야 한다
          if (!G.pointInPolygon(p, room.corners) || G.distToPolygonEdges(p, room.corners) < ps.edge) continue;
          if (onFloorFurniture(room, p, ps.margin)) continue;
          if (look && !seesTarget(room, p, hc, target, look.z, normal, look.skip)) continue;
          var cost = G.dist(p, ideal);
          if (!best || cost < best.cost) best = { p: p, cost: cost };
        }
      }
      if (best) return best.p;
    }
    return null;
  }

  /** 대상 앞에 설 자리가 없을 때 대신 설 곳: 문턱 자리(좁은 공간)·실제로 사진 찍은 자리·공간 가운데·빈 바닥 중
   *  가구 위가 아니고, 대상이 가리지 않고 보이며, 대상에서 1.2 m쯤(확대해 찍기 좋은 거리)인 곳. */
  function fallbackStand(room, target, opts, look) {
    var hc = opts.shotHeight || DEFAULTS.shotHeight;
    var origin = [0, 0];
    var cands = (opts.profile === "small" ? thresholdPositions(room) : []).concat(standSpots(room, opts), [origin]);
    function pick(list) {
      var best = null;
      list.forEach(function (p) {
        var d = G.dist(p, target);
        if (d < 0.3 || onFloorFurniture(room, p, 0.02)) return;
        if (!p.threshold && !G.pointInPolygon(p, room.corners)) return;
        var sees = !look || seesTarget(room, p, hc, target, look.z, look.normal, look.skip);
        var cost = (sees ? 0 : 10) + Math.abs(d - 1.2);
        if (!best || cost < best.cost) best = { p: p, cost: cost };
      });
      return best;
    }
    var best = pick(cands);
    // 가운데도 가구에 덮였거나 대상이 안 보이면 빈 바닥을 촘촘히 훑는다
    if (!best || best.cost >= 10) {
      var more = pick(gridPositions(room, 0.15, 0.05, 0.15));
      if (more && (!best || more.cost < best.cost)) best = more;
    }
    return best ? best.p : null;
  }

  /** 두 가구 바닥 사각형 사이 틈(겹치면 0). */
  function rectGap(a, b) {
    var ca = G.furnitureCorners(a), cb = G.furnitureCorners(b);
    if (ca.some(function (p) { return G.pointInFurniture(b, p, 0); }) || cb.some(function (p) { return G.pointInFurniture(a, p, 0); })) return 0;
    var m = Infinity;
    ca.forEach(function (p) { m = Math.min(m, G.distToPolygonEdges(p, cb)); });
    cb.forEach(function (p) { m = Math.min(m, G.distToPolygonEdges(p, ca)); });
    return m;
  }

  /** 확대 핀을 둘 물건을 묶는다: 같은 종류가 30 cm 안으로 붙어 있으면 한 묶음(사진 여러 장 방은 욕조 하나가 6조각으로 잡히기도 함).
   *  묶음마다 가장 큰 조각을 대표로 핀 하나 — 같은 곳을 여러 번 찍게 하지 않는다. */
  function groupSameType(room, types) {
    var items = room.furniture.filter(function (f) { return types(f); }), groups = [];
    items.forEach(function (f) {
      var hit = groups.filter(function (g) { return g[0].type === f.type && g.some(function (h) { return rectGap(h, f) < 0.3; }); });
      if (!hit.length) { groups.push([f]); return; }
      var merged = [f];
      hit.forEach(function (g) { merged = merged.concat(g); groups.splice(groups.indexOf(g), 1); });
      groups.push(merged);
    });
    return groups.map(function (g) {
      var main = g.reduce(function (a, b) { return b.w * b.d > a.w * a.d ? b : a; });
      return { main: main, parts: g };
    }).sort(function (a, b) { return room.furniture.indexOf(a.main) - room.furniture.indexOf(b.main); });
  }

  // 설비 핀을 두는 물건(앞에서 찍음). 옷장·수납장·신발장은 '안쪽' 핀(closet)으로 따로.
  var FIXTURE_TYPES = ["kitchen", "fridge", "washer", "toilet", "basin", "shower", "bathtub", "boiler", "aircon"];

  /** 가구의 앞면(벽에서 먼 쪽) 가운데와 앞쪽 법선. */
  function frontOf(room, f) {
    var ax = G.furnitureAxes(f), front = G.scale(ax.uy, -1);
    var pf = G.add([f.x, f.y], G.scale(front, f.d / 2)), pb = G.add([f.x, f.y], G.scale(front, -f.d / 2));
    if (G.distToPolygonEdges(pf, room.corners) < G.distToPolygonEdges(pb, room.corners)) { front = G.scale(front, -1); pf = pb; }
    return { p: pf, n: front };
  }

  function centroid(poly) {
    var a = 0, cx = 0, cy = 0;
    for (var i = 0; i < poly.length; i++) {
      var p = poly[i], q = poly[(i + 1) % poly.length], cr = p[0] * q[1] - q[0] * p[1];
      a += cr; cx += (p[0] + q[0]) * cr; cy += (p[1] + q[1]) * cr;
    }
    return Math.abs(a) < 1e-9 ? [0, 0] : [cx / (3 * a), cy / (3 * a)];
  }

  /** 바닥의 한 점(배수구)을 내려다보는 자리: 대상에서 공간 가운데(촬영 자리) 쪽으로 0.8 m 이내. */
  function lookDownStand(room, target, opts) {
    var d = G.dist(target, [0, 0]);
    if (d < 0.4) return fallbackStand(room, target, opts);
    return G.add(target, G.scale(G.norm(G.sub([0, 0], target)), Math.min(0.8, d)));
  }

  function specialPins(room, opts) {
    var out = [], hc = opts.shotHeight, bath = opts.spaceType === "bathroom";
    // look = { normal, skip }: 대신 설 곳을 찾을 때도 대상이 보이는지 본다(skip = 대상 물건 조각들)
    function push(kind, p, target, targetZ, label, reason, extra, look) {
      if (p && onFloorFurniture(room, p, 0.02)) p = null;   // 가구 위에는 설 수 없다(가운데 자리가 침대에 덮인 방 등)
      if (!p) p = fallbackStand(room, target, opts, { z: targetZ, normal: look && look.normal, skip: look && look.skip });
      if (!p) return;
      var dist = G.dist(p, target);
      var yaw = dist < 1e-6 ? 0 : Math.atan2(target[0] - p[0], target[1] - p[1]);
      var pitch = Math.atan2(targetZ - hc, Math.max(0.3, dist));
      var hz = PG.holdFor((extra && extra.holdKind) || kind, opts.profile), fov = PG.fovFor(hz.hold, hz.zoom);
      var pin = Object.assign({ kind: kind, x: p[0], y: p[1], yaw: yaw, pitch: pitch, hfov: fov.hfov, aspect: fov.aspect,
        hold: hz.hold, zoom: hz.zoom, height: hc, label: label, reason: reason, closeup: PG.CLOSEUP }, extra || {});
      delete pin.holdKind;
      if (p.threshold) pin.threshold = true;
      pin.stand = PG.standText(room, p, { threshold: !!p.threshold, spaceName: opts.spaceName, linkNames: opts.linkNames });
      out.push(pin);
    }

    room.openings.forEach(function (op) {
      var w = G.wall(room, op.wall), ends = G.openingEnds(room, op);
      if (op.type === "door") {
        // 문이 안쪽으로 열리면 경첩 옆 벽(문 폭만큼)이 문짝에 가린다 → 그 구석을 따로 찍는다
        var hinge = op.hinge === "end" ? ends[1] : ends[0];
        var away = op.hinge === "end" ? w.dir : G.scale(w.dir, -1);
        var reach = Math.min(op.width, op.hinge === "end" ? w.length - (op.offset + op.width) : op.offset);
        var behind = G.add(hinge, G.scale(away, Math.max(0.2, reach) / 2));
        var stand = standInFront(room, behind, w.inward, 1.3, opts, { z: 0.6 });
        var name = PG.doorName(op, opts.linkNames);
        push("door", stand, behind, 0.6, name + " 뒤", "문을 활짝 열면 문짝에 가리는 벽과 바닥 구석이에요. 문을 닫은 상태로 찍어요",
          { opening: op.id, target: "문짝과 문 뒤 벽·바닥 구석", checks: PG.CHECKS[bath ? "door-bathroom" : "door"].slice() }, { normal: w.inward });
      } else if (op.type === "window") {
        var mid = G.scale(G.add(ends[0], ends[1]), 0.5), wz = (op.sill || 0.9) + 0.1;
        var standW = standInFront(room, mid, w.inward, 1.2, opts, { z: wz });
        push("window", standW, mid, wz, "창틀·방충망", "창틀 실리콘, 방충망 찢어짐, 결로 자국은 멀리서 찍으면 안 보여요. 가까이 찍어요",
          { opening: op.id, target: "창틀·방충망·실리콘", checks: PG.CHECKS.window.slice() }, { normal: w.inward });
      }
    });

    // 현관문 안쪽: 현관 공간이거나(그 공간의 바깥 문, 모르면 가장 넓은 문), 현관이 방과 붙은 집에서 바깥 문이 있는 공간
    if (opts.frontDoor || opts.spaceType === "entrance") {
      var doors = room.openings.filter(function (o) { return o.type === "door"; });
      var fd = doors.filter(function (o) { return o.to === "outside"; })[0] ||
        (opts.spaceType === "entrance" ? doors.slice().sort(function (a, b) { return b.width - a.width; })[0] : null);
      if (fd) {
        var fw = G.wall(room, fd.wall), fe = G.openingEnds(room, fd), fm = G.scale(G.add(fe[0], fe[1]), 0.5);
        push("door", standInFront(room, fm, fw.inward, 1.3, opts, { z: 1.0 }), fm, 1.0, "현관문 안쪽", "현관문 안쪽 흠과 도어락 상태는 퇴실 때 자주 따지는 곳이에요",
          { opening: fd.id, frontDoor: true, target: "현관문 안쪽과 도어락", checks: PG.CHECKS["front-door"].slice() }, { normal: fw.inward });
      }
    }

    // 확대 핀(옷장 안·설비): 같은 종류가 붙은 조각은 한 묶음 → 가장 큰 조각 앞에 핀 하나, 그 자리에서 대상이 보여야 한다
    function kindOf(f) { var t = G.FURNITURE_TYPES[f.type] || G.FURNITURE_TYPES.other; return t.inside ? "closet" : FIXTURE_TYPES.indexOf(f.type) >= 0 ? "fixture" : null; }
    groupSameType(room, kindOf).forEach(function (g) {
      var f = g.main, t = G.FURNITURE_TYPES[f.type] || G.FURNITURE_TYPES.other, name = f.label || t.label;
      if (kindOf(f) === "closet") {
        var fr = frontOf(room, f), cz = Math.min(1.2, G.furnitureZ(f) + f.h * 0.5);
        push("closet", standInFront(room, fr.p, fr.n, 1.1, opts, { z: cz, skip: g.parts }), fr.p, cz, name + " 안",
          "문을 열고 안쪽 선반·바닥·경첩을 찍어요. 닫힌 채로는 아무것도 남지 않아요",
          { furniture: f.id, target: name + " 안쪽 선반·바닥", checks: PG.CHECKS.closet.slice() }, { normal: fr.n, skip: g.parts });
      } else {
        var fx = frontOf(room, f), high = !G.occupiesFloor(f);
        var tz = f.type === "shower" ? 1.0 : G.furnitureZ(f) + f.h * 0.6;
        push("fixture", standInFront(room, fx.p, fx.n, high ? 1.2 : 1.0, opts, { z: tz, skip: g.parts }), fx.p, tz, name,
          high ? "벽에 단 설비는 올려다봐야 겉면과 배관 둘레가 보여요" : "설비 둘레의 물자국·곰팡이·흠은 멀리서 찍은 사진에는 안 보여요",
          { furniture: f.id, holdKind: high ? "fixture-high" : "fixture", target: PG.TARGETS[f.type] || name, checks: (PG.CHECKS[f.type] || PG.CHECKS.wall).slice(0, 4) },
          { normal: fx.n, skip: g.parts });
      }
    });

    // 화장실: 바닥 배수구(샤워부스·욕조가 있으면 그 바닥 가운데, 없으면 공간 가운데)와 천장 환풍기
    if (bath) {
      var wets = room.furniture.filter(function (f) { return f.type === "shower" || f.type === "bathtub"; });
      var wet = wets.reduce(function (a, b) { return !a || b.w * b.d > a.w * a.d ? b : a; }, null);   // 조각이 여럿이면 가장 큰 것
      var dt = wet ? [wet.x, wet.y] : centroid(room.corners);
      push("drain", lookDownStand(room, dt, opts), dt, 0, "바닥 배수구", "배수구 막힘·냄새와 둘레 줄눈은 내려다봐야 보여요. 배수구가 있는 곳을 찍어요",
        { holdKind: "drain", target: "바닥 배수구와 둘레 줄눈", checks: PG.CHECKS.drain.slice() }, { skip: wets });
      var vc = centroid(room.corners);
      push("vent", [0, 0], vc, (room.ceilingHeight || 2.3) - 0.05, "천장 환풍기", "환풍기와 천장재의 곰팡이·누수 얼룩은 위를 봐야 보여요",
        { holdKind: "vent", target: "천장 환풍기와 천장재", checks: PG.CHECKS.vent.slice() });
    }
    // 베란다: 문에서 가장 먼 바닥 구석(배수구가 보통 그쪽 바깥벽 아래)
    if (opts.spaceType === "balcony") {
      var bd = room.openings.filter(function (o) { return o.type === "door" && o.to; })[0] || room.openings.filter(function (o) { return o.type === "door"; })[0];
      var from = bd ? (function () { var e = G.openingEnds(room, bd); return G.scale(G.add(e[0], e[1]), 0.5); })() : [0, 0];
      var fi = 0, fdist = -1;
      room.corners.forEach(function (c, i) { var d = G.dist(c, from); if (d > fdist) { fdist = d; fi = i; } });
      var fc = room.corners[fi], fp = room.corners[(fi - 1 + room.corners.length) % room.corners.length], fn = room.corners[(fi + 1) % room.corners.length];
      var fb = G.norm(G.add(G.norm(G.sub(fp, fc)), G.norm(G.sub(fn, fc))));
      if (!G.pointInPolygon(G.add(fc, G.scale(fb, 0.2)), room.corners)) fb = G.scale(fb, -1);
      var bt = G.add(fc, G.scale(fb, 0.25));
      push("drain", lookDownStand(room, bt, opts), bt, 0, "바닥 배수구", "베란다 배수구 막힘과 둘레 물때는 내려다봐야 보여요. 배수구가 있는 곳을 찍어요",
        { holdKind: "drain", target: "바닥 배수구와 바깥벽 아래", checks: PG.CHECKS.drain.slice() });
    }

    // 천장 모서리: 창문이 있는 벽의 구석(바깥벽이라 결로·곰팡이가 잘 생김), 없으면 카메라에서 가장 먼 구석.
    // 화장실은 환풍기 핀이 천장을 맡는다(좁은 화장실에 핀이 너무 많아지지 않게).
    var cornerIdx = -1, winWall = room.openings.filter(function (o) { return o.type === "window"; })[0];
    if (winWall) cornerIdx = (winWall.wall + 1) % room.corners.length;
    else {
      var far = -1;
      room.corners.forEach(function (c, i) { var d = G.len(c); if (d > far) { far = d; cornerIdx = i; } });
    }
    if (cornerIdx >= 0 && !bath) {
      var corner = room.corners[cornerIdx];
      var prev = room.corners[(cornerIdx - 1 + room.corners.length) % room.corners.length], next = room.corners[(cornerIdx + 1) % room.corners.length];
      var bis = G.norm(G.add(G.norm(G.sub(prev, corner)), G.norm(G.sub(next, corner))));
      if (!G.pointInPolygon(G.add(corner, G.scale(bis, 0.2)), room.corners)) bis = G.scale(bis, -1);
      var ceil = room.ceilingHeight || 2.4;
      var standC = standInFront(room, corner, bis, 1.4, opts, { z: ceil - 0.05 });
      push("ceiling", standC, corner, ceil - 0.05, opts.spaceType === "balcony" ? "바깥벽 천장 모서리" : "천장 모서리",
        "바깥벽 쪽 천장 구석은 결로·곰팡이·누수 자국이 처음 생기는 곳이에요. 위를 보고 찍어요",
        { target: "천장 구석과 벽 윗단", checks: PG.CHECKS.ceiling.slice() }, { normal: bis });
    }
    return out;
  }

  // ───── 순서 ─────
  /** 들어오는 문(앞 공간에서 오는 문 → 바깥 문 → 첫 문)부터 동선이 짧게 번호를 매긴다. */
  function orderPins(room, pins, opts) {
    var doors = room.openings.filter(function (o) { return o.type === "door"; });
    var door = (opts && opts.entryOpening && doors.filter(function (o) { return o.id === opts.entryOpening; })[0]) ||
      doors.filter(function (o) { return o.to === "outside"; })[0] || doors[0];
    var start = door ? (function () { var e = G.openingEnds(room, door); return G.scale(G.add(e[0], e[1]), 0.5); })() : [0, 0];
    function tour(list, from) {
      var rest = list.slice(), out = [], cur = from;
      while (rest.length) {
        var bi = 0, bd = Infinity;
        rest.forEach(function (p, i) { var d = G.dist(cur, [p.x, p.y]); if (d < bd) { bd = d; bi = i; } });
        cur = [rest[bi].x, rest[bi].y];
        out.push(rest.splice(bi, 1)[0]);
      }
      return out;
    }
    var cov = tour(pins.filter(function (p) { return p.kind === "coverage"; }), start);
    var last = cov.length ? [cov[cov.length - 1].x, cov[cov.length - 1].y] : start;
    var spec = tour(pins.filter(function (p) { return p.kind !== "coverage"; }), last);
    return cov.concat(spec).map(function (p, i) { return Object.assign(p, { id: i + 1 }); });
  }

  // ───── 본체 ─────
  function computePins(room, options) {
    options = options || {};
    var prof = options.profile === "small" ? "small" : "normal";
    // 7 m²보다 작은 방(침대 하나로 꽉 차는 기숙사 방 등)은 1×로는 한 장에 벽 조금만 담긴다 → 좁은 공간처럼 0.5× 광각·벽 가까이(2026-12-08)
    if (prof === "normal" && polygonArea(room.corners) < 7) prof = "small";
    var res = computeWith(room, options, prof);
    // 좁고 긴 방은 벽까지 가까워 1× 가로 사진에 벽 위아래가 한 장에 안 들어온다(기숙사 E: 벽 47%) →
    // 벽을 60%도 못 담으면 0.5× 광각으로 다시 계산해 더 많이 담는 쪽을 쓴다(방 전체 핀 상한은 보통 방 그대로)
    if (prof === "normal" && res.coverage.wall < 0.6) {
      var wide = computeWith(room, Object.assign({}, options, { maxCoveragePins: options.maxCoveragePins || DEFAULTS.maxCoveragePins }), "small");
      if (wide.coverage.wall + wide.coverage.floor > res.coverage.wall + res.coverage.floor + 0.1) res = wide;
    }
    return res;
  }

  function computeWith(room, options, prof) {
    // 방 전체 핀의 들기·화각은 공간 크기로 정한다(좁은 곳은 0.5× 광각). 부른 쪽이 넘긴 값이 마지막에 이긴다.
    var hz = PG.holdFor("coverage", prof), covFov = PG.fovFor(hz.hold, hz.zoom);
    var opts = Object.assign({}, DEFAULTS, prof === "small" ? SMALL : {}, { hfov: covFov.hfov, aspect: covFov.aspect, profile: prof }, options, { profile: prof });
    var hc = opts.shotHeight, pitch = opts.pitch * DEG;
    var samples = buildSamples(room);
    var positions = candidatePositions(room, opts);
    var dirs = [];
    for (var a = 0; a < 360; a += opts.dirStep) dirs.push(G.normalizeAngle(a * DEG));

    // 위치별 목표점 보임 정도(방향과 무관한 부분)를 먼저 계산
    var vis = positions.map(function (p) {
      return samples.map(function (s) { return visibility(room, p, hc, s, opts); });
    });

    // 어느 후보에서도 보이지 않는 목표점(가구 사이 틈 등)은 덮을 수 없는 점으로 따로 센다
    var reachable = samples.map(function (s, si) {
      return positions.some(function (p, pi) { return vis[pi][si] >= opts.minQuality; });
    });
    var totalWeight = samples.reduce(function (acc, s, i) { return acc + (reachable[i] ? s.weight : 0); }, 0) || 1;

    var covered = samples.map(function () { return false; });
    var coveredWeight = 0, chosen = [];
    // 종류별 덮인 비율. 벽 점이 가장 많아서 전체 비율만 보면 가구 앞면·바닥이 빠져도 멈추기 때문에 따로 본다.
    function kindRatio(kind) {
      var tot = 0, cov = 0;
      samples.forEach(function (s, i) { if (s.kind === kind && reachable[i]) { tot += s.weight; if (covered[i]) cov += s.weight; } });
      return tot ? cov / tot : 1;
    }
    function allKindsAbove(th) { return kindRatio("wall") >= th && kindRatio("floor") >= th && kindRatio("furniture") >= th - 0.15; } // 가구 옆면은 비스듬히만 보이는 곳이 많아 기준을 조금 낮춘다
    while (chosen.length < opts.maxCoveragePins && (coveredWeight / totalWeight < opts.targetCoverage || !allKindsAbove(0.9))) {
      var best = null;
      positions.forEach(function (p, pi) {
        if (chosen.some(function (c) { return G.dist([c.x, c.y], p) < 0.6; })) return;
        dirs.forEach(function (yaw) {
          var gain = 0, gained = [];
          for (var si = 0; si < samples.length; si++) {
            if (covered[si] || vis[pi][si] < opts.minQuality) continue;
            if (!inView(p, hc, yaw, pitch, samples[si], opts)) continue;
            gain += samples[si].weight * vis[pi][si];
            gained.push(si);
          }
          if (!best || gain > best.gain) best = { gain: gain, p: p, yaw: yaw, gained: gained };
        });
      });
      if (!best || best.gain < 0.5) break;
      // 종류마다 90% 넘게 덮였으면, 거의 새로 덮지 못하는 핀은 촬영 부담만 늘리므로 그만둔다
      if (allKindsAbove(0.9) && best.gain < totalWeight * 0.03) break;
      var counts = { wall: 0, floor: 0, furniture: 0 };
      best.gained.forEach(function (si) {
        covered[si] = true;
        coveredWeight += samples[si].weight;
        counts[samples[si].kind] += 1;
      });
      var view = describeView(room, best.p, best.yaw, opts);
      chosen.push({
        kind: "coverage", x: best.p[0], y: best.p[1], yaw: best.yaw, pitch: pitch, hfov: opts.hfov, aspect: opts.aspect,
        hold: hz.hold, zoom: hz.zoom, height: hc, label: view.label, reason: coverageReason(counts),
        target: view.label + (counts.floor ? "과 그 앞 바닥" : ""),
        checks: PG.coverageChecks({ wall: counts.wall, floor: counts.floor, window: view.window }, opts.spaceType),
        closeup: PG.CLOSEUP,
        stand: PG.standText(room, best.p, { threshold: !!best.p.threshold, spaceName: opts.spaceName, linkNames: opts.linkNames })
      });
      if (best.p.threshold) chosen[chosen.length - 1].threshold = true;
    }

    var pins = orderPins(room, chosen.concat(specialPins(room, opts)), opts);

    function ratio(kind) {
      var tot = 0, cov = 0;
      samples.forEach(function (s, i) { if (s.kind === kind && reachable[i]) { tot += s.weight; if (covered[i]) cov += s.weight; } });
      return tot ? cov / tot : 1;
    }
    return {
      pins: pins,
      coverage: { wall: ratio("wall"), floor: ratio("floor"), furniture: ratio("furniture"), total: coveredWeight / totalWeight },
      samples: samples.map(function (s, i) {
        return { kind: s.kind, x: s.p[0], y: s.p[1], z: s.z, covered: covered[i], reachable: reachable[i] };
      }),
      options: opts
    };
  }

  var api = { computePins: computePins, buildSamples: buildSamples, visibility: visibility, inView: inView, describeView: describeView, DEFAULTS: DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLPins = api;
})(this);
