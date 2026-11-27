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
 */
(function (root) {
  "use strict";

  var G = typeof module !== "undefined" && module.exports ? require("./geometry.js") : root.BLGeom;
  var DEG = Math.PI / 180;

  var DEFAULTS = {
    hfov: 66,             // 휴대폰 기본 카메라를 세로로 든 가로 화각(°)
    aspect: 4 / 3,        // 세로 / 가로
    shotHeight: 1.4,      // 핀 사진을 찍는 높이(m)
    pitch: -10,           // 기본 카메라 기울기(°)
    grid: 0.35,           // 후보 위치 간격(m)
    wallClearance: 0.45,  // 벽에서 최소 거리(m)
    dirStep: 15,          // 후보 방향 간격(°)
    maxCoveragePins: 8,
    targetCoverage: 0.97,
    minQuality: 0.3,      // 이 이상으로 보여야 "찍혔다"고 본다
    maxDist: 4.5,
    minDist: 0.5
  };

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
        if (room.furniture.some(function (f) { return G.pointInFurniture(f, q, 0.05); })) continue;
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
        samples.push({ kind: "furniture", furniture: fi, p: G.add(mid, G.scale(out, 0.01)), z: f.h * 0.6, n: out, weight: 1.5 }); // 옵션 가구 앞면은 하나하나가 중요해서 가중치를 높인다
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
    var ws = G.walls(room);
    for (var i = 0; i < ws.length; i++) {
      if (s.kind === "wall" && s.wall === i) continue;
      if (G.segmentIntersectT(c, s.p, ws[i].a, ws[i].b, 1e-6) !== null) return 0;
    }
    // 가구 가림(2.5D): 선분이 가구 바닥 사각형을 지나는 구간에서 시선 높이가 가구보다 낮으면 가림
    for (var k = 0; k < room.furniture.length; k++) {
      if (s.kind === "furniture" && s.furniture === k) continue;
      var f = room.furniture[k], range = G.segmentBoxRange(f, c, s.p);
      if (!range) continue;
      var zAt = function (t) { return hc + (s.z - hc) * t; };
      if (Math.min(zAt(range[0]), zAt(range[1])) < f.h) return 0;
    }
    var distQ = d < 1 ? 0.6 + 0.4 * d : d <= 3 ? 1 : Math.max(0.3, 1 - (d - 3) / 3);
    return Math.max(0, Math.min(1, facing)) * distQ;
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

  function candidatePositions(room, opts) {
    var xs = room.corners.map(function (c) { return c[0]; }), ys = room.corners.map(function (c) { return c[1]; });
    var out = [];
    for (var x = Math.min.apply(null, xs) + opts.grid / 2; x < Math.max.apply(null, xs); x += opts.grid) {
      for (var y = Math.min.apply(null, ys) + opts.grid / 2; y < Math.max.apply(null, ys); y += opts.grid) {
        var p = [x, y];
        if (!G.pointInPolygon(p, room.corners) || G.distToPolygonEdges(p, room.corners) < opts.wallClearance) continue;
        if (room.furniture.some(function (f) { return G.pointInFurniture(f, p, 0.25); })) continue;
        out.push(p);
      }
    }
    return out;
  }

  // ───── 이름·이유 ─────
  function describeView(room, p, yaw) {
    var hit = G.rayToWalls(room, p, yaw);
    if (!hit) return { label: "방 안쪽", wall: null };
    var ops = room.openings.filter(function (o) { return o.wall === hit.wall; });
    if (ops.some(function (o) { return o.type === "window"; })) return { label: "창문 쪽 벽", wall: hit.wall };
    if (ops.some(function (o) { return o.type === "door"; })) return { label: "현관 쪽 벽", wall: hit.wall };
    // 그 벽에 가장 가까이 붙은 가구 이름
    var w = G.wall(room, hit.wall), best = null;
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
  function standInFront(room, target, normal, distance) {
    var ideal = G.add(target, G.scale(normal, distance)), best = null;
    for (var dx = -0.8; dx <= 0.8001; dx += 0.1) {
      for (var dy = -0.8; dy <= 0.8001; dy += 0.1) {
        var p = [ideal[0] + dx, ideal[1] + dy], d = G.dist(p, target);
        if (d < 0.6 || d > distance + 0.6) continue;
        if (G.dot(G.sub(p, target), normal) < 0.3) continue; // 목표의 앞쪽이어야 한다
        if (!G.pointInPolygon(p, room.corners) || G.distToPolygonEdges(p, room.corners) < 0.3) continue;
        if (room.furniture.some(function (f) { return G.pointInFurniture(f, p, 0.15); })) continue;
        var cost = G.dist(p, ideal);
        if (!best || cost < best.cost) best = { p: p, cost: cost };
      }
    }
    return best ? best.p : null;
  }

  function specialPins(room, opts) {
    var out = [], hc = opts.shotHeight;
    function push(kind, p, target, targetZ, label, reason, extra) {
      if (!p) return;
      var yaw = Math.atan2(target[0] - p[0], target[1] - p[1]);
      var pitch = Math.atan2(targetZ - hc, Math.max(0.3, G.dist(p, target)));
      out.push(Object.assign({ kind: kind, x: p[0], y: p[1], yaw: yaw, pitch: pitch, hfov: opts.hfov, label: label, reason: reason }, extra || {}));
    }

    room.openings.forEach(function (op) {
      var w = G.wall(room, op.wall), ends = G.openingEnds(room, op);
      if (op.type === "door") {
        // 문이 안쪽으로 열리면 경첩 옆 벽(문 폭만큼)이 문짝에 가린다 → 그 구석을 따로 찍는다
        var hinge = op.hinge === "end" ? ends[1] : ends[0];
        var away = op.hinge === "end" ? w.dir : G.scale(w.dir, -1);
        var reach = Math.min(op.width, op.hinge === "end" ? w.length - (op.offset + op.width) : op.offset);
        var behind = G.add(hinge, G.scale(away, Math.max(0.2, reach) / 2));
        var stand = standInFront(room, behind, w.inward, 1.3);
        push("door", stand, behind, 0.6, "문 뒤", "문을 활짝 열면 문짝에 가리는 벽과 바닥 구석이에요. 문을 닫은 상태로 찍어요", { opening: op.id });
      } else if (op.type === "window") {
        var mid = G.scale(G.add(ends[0], ends[1]), 0.5);
        var standW = standInFront(room, mid, w.inward, 1.2);
        push("window", standW, mid, (op.sill || 0.9) + 0.1, "창틀·방충망", "창틀 실리콘, 방충망 찢어짐, 결로 자국은 멀리서 찍으면 안 보여요. 가까이 찍어요", { opening: op.id });
      }
    });

    room.furniture.forEach(function (f) {
      var t = G.FURNITURE_TYPES[f.type] || G.FURNITURE_TYPES.other;
      if (!t.inside) return;
      // 앞면 = 로컬 -y 쪽(벽에서 먼 쪽). 벽에 더 가까운 면을 뒤로 본다.
      var ax = G.furnitureAxes(f), front = G.scale(ax.uy, -1);
      var pf = G.add([f.x, f.y], G.scale(front, f.d / 2)), pb = G.add([f.x, f.y], G.scale(front, -f.d / 2));
      if (G.distToPolygonEdges(pf, room.corners) < G.distToPolygonEdges(pb, room.corners)) { front = G.scale(front, -1); pf = pb; }
      var stand = standInFront(room, pf, front, 1.1);
      push("closet", stand, pf, Math.min(1.2, f.h * 0.5), (f.label || t.label) + " 안", "문을 열고 안쪽 선반·바닥·경첩을 찍어요. 닫힌 채로는 아무것도 남지 않아요", { furniture: f.id });
    });

    // 천장 모서리: 창문이 있는 벽의 구석(바깥벽이라 결로·곰팡이가 잘 생김), 없으면 카메라에서 가장 먼 구석
    var cornerIdx = -1, winWall = room.openings.filter(function (o) { return o.type === "window"; })[0];
    if (winWall) cornerIdx = (winWall.wall + 1) % room.corners.length;
    else {
      var far = -1;
      room.corners.forEach(function (c, i) { var d = G.len(c); if (d > far) { far = d; cornerIdx = i; } });
    }
    if (cornerIdx >= 0) {
      var corner = room.corners[cornerIdx];
      var prev = room.corners[(cornerIdx - 1 + room.corners.length) % room.corners.length], next = room.corners[(cornerIdx + 1) % room.corners.length];
      var bis = G.norm(G.add(G.norm(G.sub(prev, corner)), G.norm(G.sub(next, corner))));
      if (!G.pointInPolygon(G.add(corner, G.scale(bis, 0.2)), room.corners)) bis = G.scale(bis, -1);
      var standC = standInFront(room, corner, bis, 1.4);
      var ceil = room.ceilingHeight || 2.4;
      push("ceiling", standC, corner, ceil - 0.05, "천장 모서리", "바깥벽 쪽 천장 구석은 결로·곰팡이·누수 자국이 처음 생기는 곳이에요. 위를 보고 찍어요");
    }
    return out;
  }

  // ───── 순서 ─────
  function orderPins(room, pins) {
    var door = room.openings.filter(function (o) { return o.type === "door"; })[0];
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
    var opts = Object.assign({}, DEFAULTS, options || {});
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
      var view = describeView(room, best.p, best.yaw);
      chosen.push({
        kind: "coverage", x: best.p[0], y: best.p[1], yaw: best.yaw, pitch: pitch, hfov: opts.hfov,
        label: view.label, reason: coverageReason(counts)
      });
    }

    var pins = orderPins(room, chosen.concat(specialPins(room, opts)));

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

  var api = { computePins: computePins, buildSamples: buildSamples, visibility: visibility, inView: inView, DEFAULTS: DEFAULTS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLPins = api;
})(this);
