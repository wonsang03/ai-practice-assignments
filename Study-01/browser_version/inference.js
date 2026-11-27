/* Created: 2026-11-19
 * 브라우저 버전의 인식 파이프라인: common/preprocess.py와 common/model.py를 그대로 옮긴 것.
 *
 * 서버 없이(GitHub Pages) 돌리려고 전처리와 CNN 추론을 자바스크립트로 다시 구현했다.
 * 데스크톱·웹 버전과 결과가 같아야 하므로 Pillow의 동작(흑백 변환 정수 공식, LANCZOS
 * 고정소수점 리샘플링, 파이썬 round의 은행가 반올림)까지 맞췄다.
 * check_parity.py가 MNIST 테스트 이미지로 파이썬 버전과 결과를 비교해 검증한다
 * (2026-11-19: 306장 모두 같은 숫자로 예측, 확률 차이 최대 0.003%p).
 * 알려진 차이: 가로·세로를 모두 줄일 때 Pillow 13은 두 방향의 처리 순서를 내부 기준으로 고르는데
 * 여기서는 항상 가로 먼저 처리한다. 그래서 일부 그림에서 28x28 입력의 몇 픽셀이 1~14 정도 다를 수 있다.
 * 브라우저와 Node 양쪽에서 쓰이도록 전역(MnistInference)과 module.exports를 함께 제공한다.
 */
(function (root) {
  "use strict";

  // common/preprocess.py와 같은 상수
  var DIGIT_BOX = 20;
  var CANVAS_SIZE = 28;
  var INK_THRESHOLD = 20;

  // Pillow Resample.c의 8비트 고정소수점 정밀도
  var PRECISION_BITS = 32 - 8 - 2;
  var PRECISION_ONE = Math.pow(2, PRECISION_BITS);

  // 파이썬 round()와 같은 은행가 반올림(.5는 짝수 쪽으로)
  function roundHalfEven(value) {
    var floor = Math.floor(value);
    var diff = value - floor;
    if (diff > 0.5) return floor + 1;
    if (diff < 0.5) return floor;
    return floor % 2 === 0 ? floor : floor + 1;
  }

  // Pillow의 RGB -> L 변환 (ITU-R 601-2, 정수 연산)
  function rgbaToGray(rgba, width, height) {
    var gray = new Uint8Array(width * height);
    for (var i = 0; i < gray.length; i++) {
      var r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      gray[i] = Math.floor((r * 19595 + g * 38470 + b * 7471 + 0x8000) / 65536);
    }
    return gray;
  }

  // 흰 캔버스(테두리가 밝음)면 MNIST처럼 검은 배경·흰 글씨로 뒤집는다.
  function toWhiteOnBlack(gray, width, height) {
    var sum = 0, count = 0, x, y;
    for (x = 0; x < width; x++) { sum += gray[x] + gray[(height - 1) * width + x]; count += 2; }
    for (y = 0; y < height; y++) { sum += gray[y * width] + gray[y * width + width - 1]; count += 2; }
    if (sum / count <= 127) return gray;
    var out = new Uint8Array(gray.length);
    for (var i = 0; i < gray.length; i++) out[i] = 255 - gray[i];
    return out;
  }

  // Image.getbbox(): 0이 아닌 픽셀의 [left, top, right, bottom) 또는 null
  function getBBox(pixels, width, height) {
    var left = width, top = height, right = -1, bottom = -1;
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        if (pixels[y * width + x] !== 0) {
          if (x < left) left = x;
          if (x > right) right = x;
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    return right < 0 ? null : [left, top, right + 1, bottom + 1];
  }

  function lanczos(x) {
    function sinc(v) {
      if (v === 0) return 1;
      v *= Math.PI;
      return Math.sin(v) / v;
    }
    return x >= -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0;
  }

  // Pillow precompute_coeffs + normalize_coeffs_8bpc
  function lanczosCoeffs(inSize, outSize) {
    var scale = inSize / outSize;
    var filterScale = Math.max(scale, 1);
    var support = 3 * filterScale;
    var bounds = [];
    for (var xx = 0; xx < outSize; xx++) {
      var center = (xx + 0.5) * scale;
      var ss = 1 / filterScale;
      var xmin = Math.max(Math.trunc(center - support + 0.5), 0);
      var xmax = Math.min(Math.trunc(center + support + 0.5), inSize) - xmin;
      var weights = [], total = 0, x;
      for (x = 0; x < xmax; x++) {
        var w = lanczos((x + xmin - center + 0.5) * ss);
        weights.push(w);
        total += w;
      }
      var ints = weights.map(function (k) {
        if (total !== 0) k /= total;
        return k < 0 ? Math.trunc(-0.5 + k * PRECISION_ONE) : Math.trunc(0.5 + k * PRECISION_ONE);
      });
      bounds.push({ min: xmin, weights: ints });
    }
    return bounds;
  }

  function clip8(sum) {
    var v = Math.floor(sum / PRECISION_ONE);
    return v < 0 ? 0 : v > 255 ? 255 : v;
  }

  // Image.resize(..., Image.LANCZOS)와 같은 결과(가로 → 세로 순서, 단계마다 8비트로 자름)
  function resizeLanczos(src, width, height, newWidth, newHeight) {
    if (width === newWidth && height === newHeight) return src.slice();
    var current = src, curWidth = width, x, y, i;
    if (newWidth !== width) {
      var hc = lanczosCoeffs(width, newWidth);
      var horiz = new Uint8Array(newWidth * height);
      for (y = 0; y < height; y++) {
        for (x = 0; x < newWidth; x++) {
          var c = hc[x], sum = PRECISION_ONE / 2;
          for (i = 0; i < c.weights.length; i++) sum += current[y * curWidth + c.min + i] * c.weights[i];
          horiz[y * newWidth + x] = clip8(sum);
        }
      }
      current = horiz;
      curWidth = newWidth;
    }
    if (newHeight !== height) {
      var vc = lanczosCoeffs(height, newHeight);
      var vert = new Uint8Array(curWidth * newHeight);
      for (y = 0; y < newHeight; y++) {
        var cv = vc[y];
        for (x = 0; x < curWidth; x++) {
          var s = PRECISION_ONE / 2;
          for (i = 0; i < cv.weights.length; i++) s += current[(cv.min + i) * curWidth + x] * cv.weights[i];
          vert[y * curWidth + x] = clip8(s);
        }
      }
      current = vert;
    }
    return current;
  }

  // 무게중심이 28x28 프레임 가운데에 오도록 붙인다(_center_by_mass).
  function centerByMass(digit, width, height) {
    var frame = new Uint8Array(CANVAS_SIZE * CANVAS_SIZE);
    var total = 0, sumY = 0, sumX = 0, x, y;
    for (y = 0; y < height; y++) {
      for (x = 0; x < width; x++) {
        var v = digit[y * width + x];
        total += v; sumY += v * y; sumX += v * x;
      }
    }
    var offsetX, offsetY;
    if (total === 0) {
      offsetX = Math.floor((CANVAS_SIZE - width) / 2);
      offsetY = Math.floor((CANVAS_SIZE - height) / 2);
    } else {
      offsetX = roundHalfEven(CANVAS_SIZE / 2 - sumX / total);
      offsetY = roundHalfEven(CANVAS_SIZE / 2 - sumY / total);
      offsetX = Math.max(0, Math.min(offsetX, CANVAS_SIZE - width));
      offsetY = Math.max(0, Math.min(offsetY, CANVAS_SIZE - height));
    }
    for (y = 0; y < height; y++) {
      for (x = 0; x < width; x++) {
        var fy = y + offsetY, fx = x + offsetX;
        if (fy >= 0 && fy < CANVAS_SIZE && fx >= 0 && fx < CANVAS_SIZE) frame[fy * CANVAS_SIZE + fx] = digit[y * width + x];
      }
    }
    return frame;
  }

  /**
   * 캔버스 RGBA 픽셀을 MNIST 규격 28x28 흑백(0~255)으로 바꾼다(preprocess_image).
   * 반환: { pixels: Uint8Array(784), hasInk: boolean }
   */
  function preprocess(rgba, width, height) {
    var gray = toWhiteOnBlack(rgbaToGray(rgba, width, height), width, height);
    var cleaned = new Uint8Array(gray.length);
    for (var i = 0; i < gray.length; i++) cleaned[i] = gray[i] > INK_THRESHOLD ? gray[i] : 0;

    var box = getBBox(cleaned, width, height);
    if (!box) return { pixels: new Uint8Array(CANVAS_SIZE * CANVAS_SIZE), hasInk: false };

    var cropW = box[2] - box[0], cropH = box[3] - box[1];
    var crop = new Uint8Array(cropW * cropH);
    for (var y = 0; y < cropH; y++) {
      for (var x = 0; x < cropW; x++) crop[y * cropW + x] = cleaned[(y + box[1]) * width + x + box[0]];
    }

    var scale = DIGIT_BOX / Math.max(cropW, cropH);
    var newW = Math.max(1, roundHalfEven(cropW * scale));
    var newH = Math.max(1, roundHalfEven(cropH * scale));
    var digit = resizeLanczos(crop, cropW, cropH, newW, newH);
    return { pixels: centerByMass(digit, newW, newH), hasInk: true };
  }

  // ───── CNN (BN은 export_weights.py에서 합성곱에 합쳐 둠) ─────
  function decodeBase64(text) {
    if (typeof Buffer !== "undefined") {
      var buf = Buffer.from(text, "base64");
      return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
    }
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Float32Array(bytes.buffer);
  }

  function loadWeights(bundle) {
    var all = decodeBase64(bundle.data);
    var layers = {};
    bundle.meta.layers.forEach(function (l) {
      layers[l.name] = { shape: l.shape, data: all.subarray(l.offset, l.offset + l.length) };
    });
    return { layers: layers, mean: bundle.meta.mean, std: bundle.meta.std };
  }

  // 3x3, padding 1, stride 1 합성곱 + ReLU
  function conv3x3Relu(input, inC, size, layerW, layerB, outC) {
    var out = new Float32Array(outC * size * size);
    var w = layerW.data, b = layerB.data, plane = size * size;
    for (var o = 0; o < outC; o++) {
      var acc = new Float64Array(plane).fill(b[o]);
      for (var i = 0; i < inC; i++) {
        var inBase = i * plane;
        for (var ky = 0; ky < 3; ky++) {
          for (var kx = 0; kx < 3; kx++) {
            var k = w[((o * inC + i) * 3 + ky) * 3 + kx];
            if (k === 0) continue;
            var dy = ky - 1, dx = kx - 1;
            var yStart = Math.max(0, -dy), yEnd = Math.min(size, size - dy);
            var xStart = Math.max(0, -dx), xEnd = Math.min(size, size - dx);
            for (var y = yStart; y < yEnd; y++) {
              var rowIn = inBase + (y + dy) * size + dx, rowOut = y * size;
              for (var x = xStart; x < xEnd; x++) acc[rowOut + x] += k * input[rowIn + x];
            }
          }
        }
      }
      var outBase = o * plane;
      for (var p = 0; p < plane; p++) out[outBase + p] = acc[p] > 0 ? acc[p] : 0;
    }
    return out;
  }

  function maxPool2(input, channels, size) {
    var half = size / 2, out = new Float32Array(channels * half * half);
    for (var c = 0; c < channels; c++) {
      for (var y = 0; y < half; y++) {
        for (var x = 0; x < half; x++) {
          var base = c * size * size + 2 * y * size + 2 * x;
          out[c * half * half + y * half + x] = Math.max(input[base], input[base + 1], input[base + size], input[base + size + 1]);
        }
      }
    }
    return out;
  }

  function dense(input, layerW, layerB, relu) {
    var outN = layerW.shape[0], inN = layerW.shape[1], w = layerW.data, b = layerB.data;
    var out = new Float32Array(outN);
    for (var o = 0; o < outN; o++) {
      var sum = b[o], row = o * inN;
      for (var i = 0; i < inN; i++) sum += w[row + i] * input[i];
      out[o] = relu && sum < 0 ? 0 : sum;
    }
    return out;
  }

  function softmax(logits) {
    var max = Math.max.apply(null, Array.from(logits));
    var exps = Array.from(logits, function (v) { return Math.exp(v - max); });
    var total = exps.reduce(function (a, b) { return a + b; }, 0);
    return exps.map(function (v) { return v / total; });
  }

  /** 가중치 묶음(MNIST_WEIGHTS)으로 모델을 만든다. predict(pixels784) → {digit, confidence, scores, logits} */
  function createModel(bundle) {
    var m = loadWeights(bundle), L = m.layers;
    function logitsOf(pixels) {
      var x = new Float32Array(CANVAS_SIZE * CANVAS_SIZE);
      for (var i = 0; i < x.length; i++) x[i] = (pixels[i] / 255 - m.mean) / m.std;
      x = conv3x3Relu(x, 1, 28, L["conv1.weight"], L["conv1.bias"], 32);
      x = conv3x3Relu(x, 32, 28, L["conv2.weight"], L["conv2.bias"], 32);
      x = maxPool2(x, 32, 28);
      x = conv3x3Relu(x, 32, 14, L["conv3.weight"], L["conv3.bias"], 64);
      x = conv3x3Relu(x, 64, 14, L["conv4.weight"], L["conv4.bias"], 64);
      x = maxPool2(x, 64, 14);
      x = dense(x, L["fc1.weight"], L["fc1.bias"], true);
      return dense(x, L["fc2.weight"], L["fc2.bias"], false);
    }
    return {
      predict: function (pixels) {
        var logits = logitsOf(pixels);
        var probs = softmax(logits);
        var digit = probs.indexOf(Math.max.apply(null, probs));
        return {
          digit: digit,
          confidence: probs[digit] * 100,
          scores: probs.map(function (p) { return p * 100; }),
          logits: Array.from(logits)
        };
      }
    };
  }

  var api = {
    preprocess: preprocess,
    createModel: createModel,
    resizeLanczos: resizeLanczos,
    roundHalfEven: roundHalfEven,
    CANVAS_SIZE: CANVAS_SIZE
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MnistInference = api;
})(this);
