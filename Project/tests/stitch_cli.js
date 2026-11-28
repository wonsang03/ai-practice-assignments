// Created: 2026-11-28
// 사진 묶음(JSON)을 web/js/stitch.js로 이어 붙여 RGBA를 base64로 돌려준다. eval_capture.py가 부른다.
// 입력: { shots: [{yaw, pitch, roll, hfov, width, height, pixels(base64 RGBA)}], outW, outH, refine: bool, fill: bool }
// 앱(capture.js)과 같은 경로: align(화각·방위·밝기 배율) → 이어 붙이기 → 어두우면 밝히기 → (fill이면) 빈칸 채우기.
"use strict";
const fs = require("fs");
const path = require("path");
const S = require(path.join(__dirname, "..", "web", "js", "stitch.js"));

const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let shots = job.shots.map((s) => Object.assign({}, s, { pixels: new Uint8ClampedArray(Buffer.from(s.pixels, "base64")) }));
let hfov = shots[0].hfov, gains;
if (job.refine) {
  const a = S.align(shots, { guessHfov: hfov });
  hfov = a.hfov;
  gains = a.gains;
  shots = shots.map((s, i) => Object.assign({}, s, { yaw: a.yaws[i] }));
} else {
  gains = S.exposureGains(shots, hfov);
}
const mask = new Uint8Array(job.outW * job.outH);
const out = S.stitch(shots, job.outW, job.outH, { hfov, gains, mask });
const level = job.level === false ? 1 : S.autoLevels(out, mask);
if (job.fill) S.fillHoles(out, mask, job.outW, job.outH);
let covered = 0;
for (let i = 0; i < mask.length; i++) covered += mask[i];
process.stdout.write(JSON.stringify({ hfov, level, empty: 1 - covered / mask.length, pano: Buffer.from(out.buffer).toString("base64") }));
