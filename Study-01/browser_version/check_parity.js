/* Created: 2026-11-19
 * check_parity.py가 만든 테스트 그림을 브라우저 버전 파이프라인(inference.js)으로 인식해
 * 결과를 JSON으로 출력한다. 직접 실행하지 않고 check_parity.py가 호출한다.
 *
 * 사용법: node check_parity.js <fixture.json>
 */
"use strict";

const fs = require("fs");
const path = require("path");
const inference = require(path.join(__dirname, "inference.js"));
const weights = require(path.join(__dirname, "model", "weights.js"));

const fixture = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const model = inference.createModel(weights);

const results = fixture.cases.map((c) => {
  // 흑백 픽셀을 캔버스와 같은 RGBA(불투명)로 펼친다.
  const gray = Buffer.from(c.gray, "base64");
  const rgba = new Uint8ClampedArray(gray.length * 4);
  for (let i = 0; i < gray.length; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = gray[i];
    rgba[i * 4 + 3] = 255;
  }
  const started = process.hrtime.bigint();
  const pre = inference.preprocess(rgba, fixture.width, fixture.height);
  const pred = model.predict(pre.pixels);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  return { pixels: Buffer.from(pre.pixels).toString("base64"), digit: pred.digit, scores: pred.scores, ms };
});

process.stdout.write(JSON.stringify(results));
