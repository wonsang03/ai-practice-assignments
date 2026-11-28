// Created: 2026-11-28
// 사진 묶음(JSON)을 web/js/stitch.js로 이어 붙여 RGBA를 base64로 돌려준다. eval_capture.py가 부른다.
// 입력: { shots: [{yaw, pitch, roll, hfov, width, height, pixels(base64 RGBA)}], outW, outH, refine: bool }
"use strict";
const fs = require("fs");
const path = require("path");
const S = require(path.join(__dirname, "..", "web", "js", "stitch.js"));

const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let shots = job.shots.map((s) => Object.assign({}, s, { pixels: new Uint8ClampedArray(Buffer.from(s.pixels, "base64")) }));
let hfov = shots[0].hfov;
if (job.refine) {
  // 앱(capture.js)과 같은 경로: 화각 찾기 → 방위 맞추기. 맞추기는 작은 사진으로 충분하지만 여기서는 원본 그대로 쓴다.
  hfov = S.estimateHfov(shots) || hfov;
  const yaws = S.refineYaws(shots, hfov, 4);
  shots = shots.map((s, i) => Object.assign({}, s, { yaw: yaws[i] }));
}
const out = S.stitch(shots, job.outW, job.outH, { hfov, gains: S.exposureGains(shots, hfov) });
process.stdout.write(JSON.stringify({ hfov, pano: Buffer.from(out.buffer).toString("base64") }));
