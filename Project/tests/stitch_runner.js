// Created: 2026-11-27
// check_stitch.py가 넘긴 사진들로 web/js/stitch.js를 돌려 결과를 JSON으로 돌려준다(직접 실행하지 않음).
"use strict";
const fs = require("fs");
const path = require("path");
const S = require(path.join(__dirname, "..", "web", "js", "stitch.js"));

const job = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const toShot = (s) => Object.assign({}, s, { pixels: new Uint8ClampedArray(Buffer.from(s.pixels, "base64")) });
const shots = job.shots.map(toShot);
const small = job.small.map(toShot);
const out = {};

let t = Date.now();
out.hfovEstimate = S.estimateHfov(small);
out.hfovMs = Date.now() - t;

// 자이로 오차를 흉내 낸 방위(yawReported)를 이웃 사진끼리 맞춰 고친다
t = Date.now();
const reported = small.map((s) => Object.assign({}, s, { yaw: s.yawReported }));
out.refinedYaws = S.refineYaws(reported, job.trueHfov, 4);
out.refineMs = Date.now() - t;

// 정답 방향·화각으로 이어 붙이기
t = Date.now();
const pano = S.stitch(shots, job.outW, job.outH, { hfov: job.trueHfov });
out.stitchMs = Date.now() - t;
out.pano = Buffer.from(pano.buffer).toString("base64");

// 고친 방위로 이어 붙이기(실제 앱과 같은 경로). 파노라마 전체의 방향(어디가 0°인지)은 의미가 없으므로
// 정답과 비교하기 전에 평균 방위 차이만큼 통째로 돌려 맞춘다(naive도 똑같이).
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const meanOffset = (ys) => Math.atan2(ys.reduce((a, y, i) => a + Math.sin(wrap(y - shots[i].yaw)), 0), ys.reduce((a, y, i) => a + Math.cos(wrap(y - shots[i].yaw)), 0));
const offR = meanOffset(out.refinedYaws), offN = meanOffset(shots.map((s) => s.yawReported));
const refined = shots.map((s, i) => Object.assign({}, s, { yaw: out.refinedYaws[i] - offR }));
out.panoRefined = Buffer.from(S.stitch(refined, job.outW, job.outH, { hfov: out.hfovEstimate || job.trueHfov }).buffer).toString("base64");
const naive = shots.map((s) => Object.assign({}, s, { yaw: s.yawReported - offN }));
out.panoNaive = Buffer.from(S.stitch(naive, job.outW, job.outH, { hfov: job.trueHfov }).buffer).toString("base64");

process.stdout.write(JSON.stringify(out));
