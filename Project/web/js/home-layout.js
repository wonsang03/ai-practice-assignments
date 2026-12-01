/* Created: 2026-12-01
 * 집 전체: 공간끼리 문 연결(opening.to)을 다루는 계산. 화면과 무관(UMD: 브라우저 전역 BLHome + Node require).
 * - carryLinks: AI를 다시 돌리면 문·창을 새로 찾으므로, 사용자가 골라 둔 "이어지는 곳"을 방위가 가까운 새 문·창에 옮긴다.
 * - placeSpaces: 이어진 문을 맞대어 공간을 대략 한 장에 놓는다(배치도). 숫자·치수는 그리지 않는다.
 * 설계: docs/superpowers/specs/2026-12-01-spaces-design.md 4.2·6장
 */
(function (root) {
  "use strict";

  var G = typeof module !== "undefined" && module.exports ? require("./geometry.js") : root.BLGeom;
  var MAX_BEARING = 20 * Math.PI / 180;   // 같은 문으로 볼 방위 차이(AI 결과는 조금씩 흔들린다)

  function openingMid(room, o) {
    var e = G.openingEnds(room, o);
    return G.scale(G.add(e[0], e[1]), 0.5);
  }

  /** 카메라(공간 원점)에서 본 문·창 가운데의 방위. */
  function bearing(room, o) {
    var m = openingMid(room, o);
    return Math.atan2(m[0], m[1]);
  }

  /**
   * oldRoom의 문·창 to를 newRoom의 문·창으로 옮긴다(같은 종류, 방위 20° 이내, 가까운 짝부터, 새 문 하나에 하나).
   * newRoom.openings를 고친다. 돌려주는 값: 옮기지 못한 연결 수(알림용).
   */
  function carryLinks(oldRoom, newRoom) {
    var pairs = [];
    (oldRoom.openings || []).forEach(function (o) {
      if (!o.to) return;
      var bo = bearing(oldRoom, o);
      newRoom.openings.forEach(function (n, j) {
        if (n.type !== o.type) return;
        var d = Math.abs(G.normalizeAngle(bearing(newRoom, n) - bo));
        if (d <= MAX_BEARING) pairs.push({ o: o, j: j, d: d });
      });
    });
    pairs.sort(function (a, b) { return a.d - b.d; });
    var usedOld = new Set(), usedNew = new Set();
    pairs.forEach(function (p) {
      if (usedOld.has(p.o) || usedNew.has(p.j)) return;
      usedOld.add(p.o);
      usedNew.add(p.j);
      newRoom.openings[p.j].to = p.o.to;
    });
    return (oldRoom.openings || []).filter(function (o) { return o.to && !usedOld.has(o); }).length;
  }

  // ───── 배치도: 공간 좌표 → 집 좌표 ─────
  // 회전 rot은 위에서 보면 시계 방향(yaw와 같은 규칙): 방위 θ인 방향이 θ + rot이 된다.
  function rotVec(a, v) {
    var c = Math.cos(a), s = Math.sin(a);
    return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c];
  }
  /** 공간 좌표 점 → 집 좌표. placement = { id, rot, tx, ty } */
  function toHome(pl, p) {
    var r = rotVec(pl.rot, p);
    return [r[0] + pl.tx, r[1] + pl.ty];
  }
  function dirToHome(pl, v) { return rotVec(pl.rot, v); }
  function bearingOf(v) { return Math.atan2(v[0], v[1]); }

  /** 맞춘 방이 있는 공간만 배치도에 놓는다(시작용 사각형은 실제 모양이 아니라서 뺀다). */
  function fitted(s) {
    return !!(s && s.room && !G.isDefaultBox(s.room) && !G.validateRoom(s.room).length);
  }

  /** 공간 s에서 otherId로 가는 문·창: 그쪽을 가리키는 것, 없으면 연결이 안 정해진 문·창이 하나뿐일 때 그것. */
  function pickOpening(s, otherId) {
    var os = s.room.openings || [];
    return os.filter(function (o) { return o.to === otherId; })[0] || (os.length === 1 && !os[0].to ? os[0] : null);
  }

  /**
   * 이어진 문·창을 맞대어 공간을 놓는다(대략 배치 — 공간끼리 조금 겹치거나 벌어져도 그대로).
   * 시작 공간(현관 → 바깥 문이 있는 공간 → 첫 공간)을 원점에 두고 연결을 따라가며(너비 우선) 놓은 뒤,
   * 바깥으로 나가는 문이 아래(−y)를 향하게 집 전체를 돌린다. 카메라 나침반은 실내에서 크게 흔들려 쓰지 않는다.
   * 돌려주는 값: { placed: [{ id, rot, tx, ty }], unlinked: [id], start: id|null }
   */
  function placeSpaces(spaces, opts) {
    var wallT = (opts && opts.wall) || 0.15;
    var list = (spaces || []).filter(fitted);
    if (!list.length) return { placed: [], unlinked: [], start: null };
    function linked(a, b) {
      return a.room.openings.some(function (o) { return o.to === b.id; }) || b.room.openings.some(function (o) { return o.to === a.id; });
    }
    var start = list.filter(function (s) { return s.type === "entrance"; })[0] ||
      list.filter(function (s) { return s.room.openings.some(function (o) { return o.to === "outside"; }); })[0] || list[0];
    var placed = {}, order = [], queue = [start];
    placed[start.id] = { id: start.id, rot: 0, tx: 0, ty: 0 };
    order.push(start.id);
    while (queue.length) {
      var A = queue.shift(), pa = placed[A.id];
      list.forEach(function (B) {
        if (placed[B.id] || !linked(A, B)) return;
        var a = pickOpening(A, B.id), b = pickOpening(B, A.id);
        if (!a || !b) return;
        var wa = G.wall(A.room, a.wall), wb = G.wall(B.room, b.wall);
        var MA = toHome(pa, openingMid(A.room, a)), NA = dirToHome(pa, G.scale(wa.inward, -1));
        // B의 안쪽 법선이 A의 바깥 법선과 같은 방향(A에서 B로 들어감), B의 문 가운데는 A의 문에서 벽 두께만큼 바깥
        var pl = { id: B.id, rot: G.normalizeAngle(bearingOf(NA) - bearingOf(wb.inward)), tx: 0, ty: 0 };
        var mb = rotVec(pl.rot, openingMid(B.room, b)), at = G.add(MA, G.scale(NA, wallT));
        pl.tx = at[0] - mb[0];
        pl.ty = at[1] - mb[1];
        placed[B.id] = pl;
        order.push(B.id);
        queue.push(B);
      });
    }

    // 바깥 문(시작 공간 → 놓인 다른 공간)이 아래를 향하게. 없으면 시작 공간의 첫 문.
    var ref = null;
    [start].concat(list.filter(function (s) { return s !== start && placed[s.id]; })).some(function (s) {
      var o = s.room.openings.filter(function (x) { return x.to === "outside"; })[0];
      if (o) ref = { s: s, o: o };
      return !!o;
    });
    if (!ref) {
      var d0 = start.room.openings.filter(function (x) { return x.type === "door"; })[0];
      if (d0) ref = { s: start, o: d0 };
    }
    if (ref) {
      var n = dirToHome(placed[ref.s.id], G.scale(G.wall(ref.s.room, ref.o.wall).inward, -1));
      var d = G.normalizeAngle(Math.PI - bearingOf(n));
      order.forEach(function (id) {
        var pl = placed[id], t = rotVec(d, [pl.tx, pl.ty]);
        pl.rot = G.normalizeAngle(pl.rot + d);
        pl.tx = t[0];
        pl.ty = t[1];
      });
    }
    return {
      placed: order.map(function (id) { return placed[id]; }),
      unlinked: list.filter(function (s) { return !placed[s.id]; }).map(function (s) { return s.id; }),
      start: start.id
    };
  }

  var api = {
    carryLinks: carryLinks, bearing: bearing, openingMid: openingMid,
    placeSpaces: placeSpaces, toHome: toHome, dirToHome: dirToHome, fitted: fitted
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLHome = api;
})(this);
