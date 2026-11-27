"""이어 붙이기(web/js/stitch.js)를 합성 사진으로 검증한다.

Created: 2026-11-27
tests/fixtures/shots_oneroom_a/의 사진 12장은 정답 방향(yaw·pitch·roll)과 화각(50°)을 알고 찍은 것이다.
1) 정답 방향으로 이어 붙인 결과가 정답 파노라마(web/samples/oneroom_a.jpg)와 얼마나 같은지
2) 사진만 보고 찾은 화각이 50°에 가까운지
3) 방위에 자이로 오차(±2° 안팎, 안내 목표값 = nominal)를 넣었을 때 이웃 맞추기로 오차가 줄어드는지

사용법 (Project 폴더에서, Node.js 필요):
    python tests/check_stitch.py
"""

from __future__ import annotations

import base64
import json
import math
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
FIX = ROOT / "fixtures" / "shots_oneroom_a"
OUT_W, OUT_H = 1024, 512


def load_shots(scale: float = 1.0) -> tuple[list[dict], float]:
    meta = json.loads((FIX / "shots.json").read_text(encoding="utf-8"))
    shots = []
    for s in meta["shots"]:
        img = Image.open(FIX / s["image"]).convert("RGBA")
        if scale != 1.0:
            img = img.resize((round(img.width * scale), round(img.height * scale)), Image.BILINEAR)
        shots.append({
            "yaw": s["yaw"], "pitch": s["pitch"], "roll": s["roll"], "hfov": s["hfov"],
            "yawReported": s["nominal"]["yaw"],
            "width": img.width, "height": img.height,
            "pixels": base64.b64encode(np.asarray(img, dtype=np.uint8).tobytes()).decode("ascii"),
        })
    return shots, meta["shots"][0]["hfov"]


def to_array(b64: str) -> np.ndarray:
    return np.frombuffer(base64.b64decode(b64), dtype=np.uint8).reshape(OUT_H, OUT_W, 4)[..., :3].astype(np.int16)


def main() -> None:
    shots, true_hfov = load_shots()
    small, _ = load_shots(160 / 480)
    job = {"shots": shots, "small": small, "trueHfov": true_hfov, "outW": OUT_W, "outH": OUT_H}
    with tempfile.TemporaryDirectory() as tmp:
        jp = Path(tmp) / "job.json"
        jp.write_text(json.dumps(job), encoding="utf-8")
        res = json.loads(subprocess.run(["node", str(ROOT / "stitch_runner.js"), str(jp)],
                                        capture_output=True, text=True, check=True).stdout)

    truth = np.asarray(Image.open(ROOT.parent / "web" / "samples" / "oneroom_a.jpg").convert("RGB").resize((OUT_W, OUT_H), Image.BILINEAR), dtype=np.int16)
    # 사진이 덮은 띠(위·아래 끝은 어느 사진에도 없음)만 비교한다: 채움색(40,40,42)이 아닌 곳
    def score(arr: np.ndarray) -> tuple[float, float]:
        covered = ~np.all(arr == np.array([40, 40, 42]), axis=2)
        return float(np.abs(arr - truth)[covered].mean()), float(covered.mean())

    mae_true, cov = score(to_array(res["pano"]))
    mae_naive, _ = score(to_array(res["panoNaive"]))
    mae_ref, _ = score(to_array(res["panoRefined"]))

    true_yaws = [s["yaw"] for s in shots]
    def yaw_err(yaws: list[float]) -> float:
        # 첫 장을 기준으로 맞춘 뒤 나머지의 평균 오차(°)
        off = yaws[0] - true_yaws[0]
        return float(np.mean([abs(math.degrees(math.remainder(y - off - t, 2 * math.pi))) for y, t in zip(yaws, true_yaws)]))

    print(f"덮인 범위: 파노라마의 {cov * 100:.0f}% (위·아래 끝은 사진 밖)")
    print(f"정답 방향으로 이어 붙이기: 정답 파노라마와 평균 색 차이 {mae_true:.1f} / 255  ({res['stitchMs']} ms, {OUT_W}x{OUT_H})")
    print(f"화각 찾기: {res['hfovEstimate']}° (정답 {true_hfov}°, {res['hfovMs']} ms)")
    print(f"방위 오차: 자이로(목표값) {yaw_err([s['yawReported'] for s in shots]):.2f}° → 이웃 맞추기 후 {yaw_err(res['refinedYaws']):.2f}°  ({res['refineMs']} ms)")
    print(f"색 차이: 오차 있는 방위 {mae_naive:.1f} → 맞춘 방위·찾은 화각 {mae_ref:.1f}")

    if len(sys.argv) > 1:  # 결과 그림 저장(눈으로 확인용)
        out = Path(sys.argv[1])
        Image.fromarray(to_array(res["panoRefined"]).astype(np.uint8)).save(out)
        print(f"저장: {out}")

    ok = mae_true < 12 and abs(res["hfovEstimate"] - true_hfov) <= 2 and yaw_err(res["refinedYaws"]) < yaw_err([s["yawReported"] for s in shots])
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
