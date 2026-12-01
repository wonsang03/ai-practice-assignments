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
    var mask = opts.mask || null;   // 넘기면 사진이 덮은 픽셀에 1을 적는다(빈칸 채우기·밝기 맞추기에 씀)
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
        if (mask) mask[y * outW + x] = wsum > 0 ? 1 : 0;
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

  /** 위·아래 줄끼리 겹치는 쌍: 사진마다 위쪽 줄에서 방위가 가장 가까운 사진. */
  function crossRingPairs(shots) {
    // 줄(ring) = 기울기가 20° 넘게 차이 나는 무리. 바로 위 줄하고만 짝짓는다(2026-12-01: 세 줄 촬영에서
    // 맨 아래(−50°)와 맨 위(+40°)는 겹치는 곳이 없는데 방위만 같아 짝이 되면 정렬이 틀어진다).
    var levels = [];
    shots.map(function (s) { return s.pitch; }).sort(function (a, b) { return a - b; }).forEach(function (p) {
      if (!levels.length || p - levels[levels.length - 1] > 20 * DEG) levels.push(p);
    });
    function ringOf(s) {
      var r = 0;
      levels.forEach(function (lv, i) { if (s.pitch >= lv - 1e-9) r = i; });
      return r;
    }
    var rings = shots.map(ringOf), pairs = [];
    shots.forEach(function (a, i) {
      var best = -1, bd = Infinity;
      shots.forEach(function (b, j) {
        if (rings[j] !== rings[i] + 1) return; // 바로 위 줄만(같은 쌍이 두 번 들어가지 않게)
        var d = Math.abs(angleDiff(b.yaw, a.yaw));
        if (d < bd) { bd = d; best = j; }
      });
      if (best >= 0 && bd < 30 * DEG) pairs.push([i, best]);
    });
    return pairs;
  }

  /**
   * 이웃 사진이 가장 잘 겹치는 가로 화각(°)을 찾는다.
   * - 위·아래 줄 쌍도 쓴다: 두 줄이 겹치는 폭은 세로 화각(= 가로 화각 × 사진 비율)으로 정해져서, 방위 오차와 상관없이
   *   화각을 잘 알려 준다.
   * - 화각을 너무 작게 잡으면 덜 겹치는 쌍이 아예 빠지는데(Infinity), 빠진 쌍을 그냥 빼고 평균하면 남은 쌍 구성이
   *   바뀌어 값이 한쪽으로 쏠렸다(2026-11-28, 41°를 38.8°로 잡음). 그래서 빠진 쌍은 큰 벌점으로 센다.
   */
  var NO_OVERLAP_PENALTY = 120;
  function estimateHfov(shots, range, step) {
    range = range || [34, 84];
    step = step || 2;
    var pairs = neighborPairs(shots).concat(crossRingPairs(shots));
    if (!pairs.length) return null;
    function cost(h) {
      var s = 0;
      pairs.forEach(function (p) { var e = overlapError(shots[p[0]], shots[p[1]], h); s += isFinite(e) ? e : NO_OVERLAP_PENALTY; });
      return s / pairs.length;
    }
    var best = null;
    for (var h = range[0]; h <= range[1]; h += step) {
      var c = cost(h);
      if (!best || c < best.c) best = { h: h, c: c };
    }
    // 거칠게 찾은 뒤 ±step 안을 0.25° 간격으로 다시 찾는다
    for (var h2 = best.h - step; h2 <= best.h + step; h2 += 0.25) {
      var c2 = cost(h2);
      if (c2 < best.c) best = { h: h2, c: c2 };
    }
    return best.h;
  }

  /**
   * 자이로 방위의 작은 오차를 이웃 사진끼리 맞춰 줄인다(±maxDeg 안에서 찾음).
   * 같은 줄 이웃과 위·아래 줄에서 방위가 가까운 사진을 함께 본다. 첫 사진은 기준으로 고정한다. 반환: 고친 yaw 배열.
   */
  function refineYaws(shots, hfov, maxDeg) {
    maxDeg = maxDeg || 4;
    var yaws = shots.map(function (s) { return s.yaw; });
    var order = shots.map(function (s, i) { return i; }).sort(function (a, b) { return shots[a].yaw - shots[b].yaw; });
    for (var pass = 0; pass < 2; pass++) {
      for (var k = 1; k < order.length; k++) {
        var i = order[k];
        var neighbors = order.filter(function (j) {
          if (j === i) return false;
          var dy = Math.abs(angleDiff(yaws[j], yaws[i])), sameRing = Math.abs(shots[j].pitch - shots[i].pitch) < 20 * DEG;
          return sameRing ? dy < 70 * DEG : dy < 35 * DEG;
        });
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

  /** RGBA 사진을 긴 변 maxSide로 줄인다(칸 평균). 화각·방위 맞추기는 작은 사진으로 충분하다(속도). */
  function downscale(s, maxSide) {
    var k = Math.min(1, maxSide / Math.max(s.width, s.height));
    var w = Math.max(1, Math.round(s.width * k)), h = Math.max(1, Math.round(s.height * k));
    var out = new Uint8ClampedArray(w * h * 4), sx = s.width / w, sy = s.height / h;
    for (var y = 0; y < h; y++) {
      var y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
      for (var x = 0; x < w; x++) {
        var x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
        var r = 0, g = 0, b = 0, n = 0;
        for (var yy = y0; yy < y1; yy++) {
          for (var xx = x0; xx < x1; xx++) {
            var i = (yy * s.width + xx) * 4;
            r += s.pixels[i]; g += s.pixels[i + 1]; b += s.pixels[i + 2]; n++;
          }
        }
        var o = (y * w + x) * 4;
        out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
      }
    }
    return Object.assign({}, s, { width: w, height: h, pixels: out });
  }

  /**
   * 찍은 사진들의 화각·방위·밝기 배율을 맞춘다(앱 capture.js와 시험 tests/stitch_cli.js가 같은 경로를 쓰게).
   * 화각 찾기 → 방위 맞추기 → (맞춘 방위로) 화각 다시 찾기 → 센서 방위에서 다시 맞추기.
   * 방위가 틀어진 채로 찾은 화각은 조금 쏠리므로 한 번 더 돈다.
   * 반환: { hfov, yaws, gains }
   */
  function align(shots, opts) {
    opts = opts || {};
    var small = shots.map(function (s) { return downscale(s, opts.maxSide || 200); });
    var guess = opts.guessHfov || shots[0].hfov;
    var hfov = estimateHfov(small) || guess;
    var yaws = refineYaws(small, hfov, opts.maxDeg || 4);
    var withYaws = small.map(function (s, i) { return Object.assign({}, s, { yaw: yaws[i] }); });
    hfov = estimateHfov(withYaws, [hfov - 4, hfov + 4], 1) || hfov;
    yaws = refineYaws(small, hfov, opts.maxDeg || 4);
    return { hfov: hfov, yaws: yaws, gains: exposureGains(shots, hfov) };
  }

  /**
   * 어두운 파노라마를 밝게 편다(server/layout.py normalize_brightness와 같은 규칙). 밝으면 그대로.
   * 어두운 방에서 찍으면 AI가 경계를 못 찾고(2026-11-28 실제 기숙사), 3D도 알아보기 어렵다.
   * mask(1 = 사진이 덮음)가 있으면 덮인 곳만으로 밝기를 잰다. 반환: 적용한 배율(그대로면 1).
   */
  function autoLevels(out, mask) {
    var hist = new Uint32Array(256), n = 0;
    for (var p = 0, i = 0; i < out.length; i += 4, p++) {
      if (mask && !mask[p]) continue;
      hist[Math.round((out[i] + out[i + 1] + out[i + 2]) / 3)]++; n++;
    }
    if (n < 1000) return 1;
    function pct(q) { var t = q * n, c = 0; for (var v = 0; v < 256; v++) { c += hist[v]; if (c >= t) return v; } return 255; }
    var p99 = pct(0.99), med = pct(0.5);
    if (p99 >= 200 && med >= 90) return 1;
    var gain = Math.min(3, 235 / Math.max(p99, 1)), med2 = Math.min(254, med * gain), gamma = 1;
    if (med2 < 100) gamma = Math.max(0.6, Math.min(1, Math.log(100 / 255) / Math.log(Math.max(med2, 1) / 255)));
    var lut = new Uint8ClampedArray(256);
    for (var v = 0; v < 256; v++) lut[v] = Math.round(255 * Math.pow(Math.min(255, v * gain) / 255, gamma));
    for (var j = 0; j < out.length; j += 4) { out[j] = lut[out[j]]; out[j + 1] = lut[out[j + 1]]; out[j + 2] = lut[out[j + 2]]; }
    return gain;
  }

  /**
   * 사진이 닿지 않은 칸을 세로로 이웃한 색으로 채운다: 맨 위·맨 아래는 가장 가까운 찍힌 색을 늘이고,
   * 가운데 틈은 위아래 색을 섞는다. 회색 띠가 남으면 AI(HorizonNet)가 그 경계를 방 경계로 착각하기 쉽다.
   */
  function fillHoles(out, mask, W, H) {
    for (var x = 0; x < W; x++) {
      var prev = -1;
      for (var y = 0; y <= H; y++) {
        var covered = y < H && mask[y * W + x];
        if (y < H && !covered) continue;
        if (y - prev > 1) {   // prev+1 .. y-1 이 비어 있다
          for (var yy = prev + 1; yy < y; yy++) {
            var o = (yy * W + x) * 4, a = prev >= 0 ? (prev * W + x) * 4 : -1, b = y < H ? (y * W + x) * 4 : -1;
            if (a < 0 && b < 0) break;
            var t = a < 0 ? 1 : b < 0 ? 0 : (yy - prev) / (y - prev);
            for (var k = 0; k < 3; k++) out[o + k] = (a < 0 ? 0 : out[a + k] * (1 - t)) + (b < 0 ? 0 : out[b + k] * t);
          }
        }
        prev = y;
      }
    }
    return out;
  }

  var api = {
    shotBasis: shotBasis, project: project, stitch: stitch, stitchRows: stitchRows,
    overlapError: overlapError, estimateHfov: estimateHfov, refineYaws: refineYaws, exposureGains: exposureGains,
    neighborPairs: neighborPairs, crossRingPairs: crossRingPairs, downscale: downscale, align: align,
    autoLevels: autoLevels, fillHoles: fillHoles
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BLStitch = api;
})(this);
