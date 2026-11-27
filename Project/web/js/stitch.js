/* Created: 2026-11-27
 * 방향을 아는 사진 여러 장 → 등장방형 파노라마. 카메라 규칙은 docs/DESIGN.md 6장.
 * - 출력 픽셀마다 방향을 구하고, 그 방향이 들어 있는 사진들에서 색을 읽어 가장자리로 갈수록 약하게 섞는다.
 * - 휴대폰 카메라 화각은 기기마다 다르고 브라우저가 알려 주지 않으므로, 이웃 사진이 가장 잘 겹치는
 *   화각을 찾는다(estimateHfov). 자이로 방위가 조금씩 틀어진 것은 refineYaws로 이웃끼리 맞춘다.
 * 브라우저(전역 BLStitch)와 Node 테스트 양쪽에서 쓴다.
 */
(function (root) {
  "use strict";

  var DEG = Math.PI / 180;

  function dir(theta, phi) {
    var c = Math.cos(phi);
    return [c * Math.sin(theta), c * Math.cos(theta), Math.sin(phi)];
  }

  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function normalize(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }

  /** 사진 한 장의 카메라 축(DESIGN 6장): f(앞), r(오른쪽), up(위)과 초점거리 F(픽셀). */
  function shotBasis(s, hfovDeg) {
    var f = dir(s.yaw, s.pitch);
    var r = cross(f, [0, 0, 1]);
    if (Math.hypot(r[0], r[1], r[2]) < 1e-6) r = [1, 0, 0]; // 똑바로 위·아래를 볼 때
    r = normalize(r);
    var up = cross(r, f);
    var c = Math.cos(s.roll || 0), sn = Math.sin(s.roll || 0);
    var r2 = [r[0] * c - up[0] * sn, r[1] * c - up[1] * sn, r[2] * c - up[2] * sn];
    var up2 = [r[0] * sn + up[0] * c, r[1] * sn + up[1] * c, r[2] * sn + up[2] * c];
    var hf = (hfovDeg !== undefined ? hfovDeg : s.hfov) * DEG;
    return { f: f, r: r2, up: up2, F: (s.width / 2) / Math.tan(hf / 2), w: s.width, h: s.height };
  }

  /** 방향 d가 사진에 찍혔으면 [px, py](픽셀 좌표, 연속값), 아니면 null. */
  function project(b, d) {
    var z = d[0] * b.f[0] + d[1] * b.f[1] + d[2] * b.f[2];
    if (z <= 1e-6) return null;
    var x = d[0] * b.r[0] + d[1] * b.r[1] + d[2] * b.r[2];
    var y = d[0] * b.up[0] + d[1] * b.up[1] + d[2] * b.up[2];
    var px = (x / z) * b.F + b.w / 2 - 0.5, py = -(y / z) * b.F + b.h / 2 - 0.5;
    if (px < 0 || py < 0 || px > b.w - 1 || py > b.h - 1) return null;
    return [px, py];
  }

  function sample(pixels, w, h, px, py, out) {
    var x0 = Math.floor(px), y0 = Math.floor(py), x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
    var fx = px - x0, fy = py - y0;
    var i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4, i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
    for (var k = 0; k < 3; k++) {
      out[k] = (pixels[i00 + k] * (1 - fx) + pixels[i10 + k] * fx) * (1 - fy) + (pixels[i01 + k] * (1 - fx) + pixels[i11 + k] * fx) * fy;
    }
    return out;
  }

  /** 가장자리로 갈수록 0에 가까운 섞기 가중치. */
  function feather(b, p) {
    var e = Math.min(p[0], b.w - 1 - p[0], p[1], b.h - 1 - p[1]) / (0.18 * Math.min(b.w, b.h));
    e = Math.max(0, Math.min(1, e));
    return e * e * (3 - 2 * e) + 1e-4;
  }

  /**
   * 파노라마의 y0~y1 줄을 채운다(화면이 멈추지 않게 나눠 부르기 위함).
   * shots: [{yaw, pitch, roll, hfov, width, height, pixels(RGBA)}], out: RGBA 버퍼(outW*outH*4)
   */
  function stitchRows(shots, outW, outH, y0, y1, out, opts) {
    opts = opts || {};
    var bases = shots.map(function (s) { return shotBasis(s, opts.hfov); });
    var gains = opts.gains || shots.map(function () { return 1; });
    var fill = opts.fill || [40, 40, 42];
    var col = [0, 0, 0];
    for (var y = y0; y < y1; y++) {
      var phi = (0.5 - (y + 0.5) / outH) * Math.PI;
      for (var x = 0; x < outW; x++) {
        var theta = ((x + 0.5) / outW - 0.5) * 2 * Math.PI;
        var d = dir(theta, phi);
        var r = 0, g = 0, bl = 0, wsum = 0;
        for (var s = 0; s < shots.length; s++) {
          var p = project(bases[s], d);
          if (!p) continue;
          var w = feather(bases[s], p);
          sample(shots[s].pixels, shots[s].width, shots[s].height, p[0], p[1], col);
          r += col[0] * gains[s] * w; g += col[1] * gains[s] * w; bl += col[2] * gains[s] * w; wsum += w;
        }
        var i = (y * outW + x) * 4;
        if (wsum > 0) {
          out[i] = r / wsum; out[i + 1] = g / wsum; out[i + 2] = bl / wsum; out[i + 3] = 255;
        } else {
          out[i] = fill[0]; out[i + 1] = fill[1]; out[i + 2] = fill[2]; out[i + 3] = 255;
        }
      }
    }
    return out;
  }

  function stitch(shots, outW, outH, opts) {
    var out = new Uint8ClampedArray(outW * outH * 4);
    return stitchRows(shots, outW, outH, 0, outH, out, opts);
  }

  // ───── 맞추기(보정) ─────
  /**
   * 두 사진이 겹치는 부분의 평균 색 차이. 사진 a의 픽셀 격자를 돌며 같은 방향을 사진 b에서 읽는다.
   * 겹치는 점이 너무 적으면 Infinity.
   */
  function overlapError(a, b, hfov, yawB) {
    var ba = shotBasis(a, hfov), bb = shotBasis(yawB === undefined ? b : Object.assign({}, b, { yaw: yawB }), hfov);
    var ca = [0, 0, 0], cb = [0, 0, 0], err = 0, n = 0, step = Math.max(2, Math.round(a.width / 60));
    for (var py = step; py < a.height - step; py += step) {
      for (var px = step; px < a.width - step; px += step) {
        // 사진 a의 픽셀 → 방향
        var x = px + 0.5 - a.width / 2, y = -(py + 0.5 - a.height / 2);
        var d = normalize([
          ba.f[0] * ba.F + ba.r[0] * x + ba.up[0] * y,
          ba.f[1] * ba.F + ba.r[1] * x + ba.up[1] * y,
          ba.f[2] * ba.F + ba.r[2] * x + ba.up[2] * y
        ]);
        var p = project(bb, d);
        if (!p) continue;
        sample(a.pixels, a.width, a.height, px, py, ca);
        sample(b.pixels, b.width, b.height, p[0], p[1], cb);
        err += Math.abs(ca[0] - cb[0]) + Math.abs(ca[1] - cb[1]) + Math.abs(ca[2] - cb[2]);
        n++;
      }
    }
    return n < 30 ? Infinity : err / n;
  }

  /** 방위가 가장 가까운 이웃 사진 쌍(같은 높이 줄끼리). */
  function neighborPairs(shots) {
    var pairs = [];
    shots.forEach(function (a, i) {
      var best = -1, bd = Infinity;
      shots.forEach(function (b, j) {
        if (i === j || Math.abs(a.pitch - b.pitch) > 20 * DEG) return;
        var d = ((b.yaw - a.yaw) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI); // a의 오른쪽 이웃
        if (d > 1e-3 && d < bd) { bd = d; best = j; }
      });
      if (best >= 0 && bd < 80 * DEG) pairs.push([i, best]);
    });
    return pairs;
  }

  /** 이웃 사진이 가장 잘 겹치는 가로 화각(°)을 찾는다. */
  function estimateHfov(shots, range) {
    range = range || [38, 80];
    var pairs = neighborPairs(shots);
    if (!pairs.length) return null;
    function cost(h) {
      var s = 0, n = 0;
      pairs.forEach(function (p) { var e = overlapError(shots[p[0]], shots[p[1]], h); if (isFinite(e)) { s += e; n++; } });
      return n ? s / n : Infinity;
    }
    var best = null;
    for (var h = range[0]; h <= range[1]; h += 2) {
      var c = cost(h);
      if (!best || c < best.c) best = { h: h, c: c };
    }
    // 2° 간격으로 찾은 뒤 ±2° 안을 0.25° 간격으로 다시 찾는다
    for (var h2 = best.h - 2; h2 <= best.h + 2; h2 += 0.25) {
      var c2 = cost(h2);
      if (c2 < best.c) best = { h: h2, c: c2 };
    }
    return best.h;
  }

  /**
   * 자이로 방위의 작은 오차를 이웃 사진끼리 맞춰 줄인다(±maxDeg 안에서 찾음).
   * 첫 사진은 기준으로 고정한다. 반환: 고친 yaw 배열.
   */
  function refineYaws(shots, hfov, maxDeg) {
    maxDeg = maxDeg || 4;
    var yaws = shots.map(function (s) { return s.yaw; });
    var order = shots.map(function (s, i) { return i; }).sort(function (a, b) { return shots[a].yaw - shots[b].yaw; });
    for (var pass = 0; pass < 2; pass++) {
      for (var k = 1; k < order.length; k++) {
        var i = order[k];
        var neighbors = order.filter(function (j) { return j !== i && Math.abs(shots[j].pitch - shots[i].pitch) < 20 * DEG && Math.abs(angleDiff(yaws[j], yaws[i])) < 70 * DEG; });
        if (!neighbors.length) continue;
        var best = { y: yaws[i], c: Infinity };
        for (var dd = -maxDeg; dd <= maxDeg; dd += 0.5) {
          var cand = shots[i].yaw + dd * DEG, c = 0, n = 0;
          neighbors.forEach(function (j) {
            var e = overlapError(Object.assign({}, shots[j], { yaw: yaws[j] }), shots[i], hfov, cand);
            if (isFinite(e)) { c += e; n++; }
          });
          if (n && c / n < best.c) best = { y: cand, c: c / n };
        }
        yaws[i] = best.y;
      }
    }
    return yaws;
  }

  function angleDiff(a, b) {
    var d = a - b;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    return d;
  }

  /** 사진마다 밝기가 다르게 찍힌 것(자동 노출)을 이웃과의 겹친 부분 평균으로 맞추는 배율. */
  function exposureGains(shots, hfov) {
    var means = shots.map(function (s) {
      var sum = 0, n = 0;
      for (var i = 0; i < s.pixels.length; i += 16) { sum += s.pixels[i] + s.pixels[i + 1] + s.pixels[i + 2]; n++; }
      return sum / (3 * n);
    });
    var target = means.reduce(function (a, b) { return a + b; }, 0) / means.length;
    // 너무 세게 고치면 창가·그늘 차이까지 없어지므로 절반만, 0.75~1.33 안에서만 고친다
    return means.map(function (m) { return Math.max(0.75, Math.min(1.33, 1 + ((target / (m || 1)) - 1) * 0.5)); });
  }

  var api = {
    shotBasis: shotBasis, project: project, stitch: stitch, stitchRows: stitchRows,
    overlapError: overlapError, estimateHfov: estimateHfov, refineYaws: refineYaws, exposureGains: exposureGains,
    neighborPairs: neighborPairs
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLStitch = api;
})(this);
