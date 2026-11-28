"""앱 안 촬영 방식에 따라 AI 방 모서리(HorizonNet) 정확도가 어떻게 달라지는지 합성 방으로 잰다.

Created: 2026-11-28
같은 합성 방을 휴대폰 카메라 규칙(docs/DESIGN.md 6장)으로 찍고, web/js/stitch.js로 이어 붙인 뒤
server/layout.py(HorizonNet)에 넣어 정답 모서리와 비교한다.

  full   : 완전한 360° 파노라마(합성 렌더 그대로) — 기준선
  ring12 : 기본 촬영 12장(30°마다, 10° 아래)
  ring18 : 12장 + 천장 쪽 6장(60°마다, 40° 위)

자이로 오차(±2°)를 넣은 방위로 찍고, 앱과 같이 화각 찾기·방위 맞추기를 거친다(--ideal이면 정답 방향 그대로).
Node.js, torch, HorizonNet 가중치(server/models)가 필요하다. 렌더링 때문에 몇 분 걸린다.

사용법 (Project 폴더에서):
    python tests/eval_capture.py            # 방 3개 × 3가지 방식
    python tests/eval_capture.py --ideal    # 정답 방향으로 이어 붙이기(촬영 범위의 영향만 보기)
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "server"))

import make_synthetic as ms  # noqa: E402
import layout  # noqa: E402

SHOT_W, SHOT_H, HFOV = 360, 480, 50.0
RINGS = {
    "ring12": [(-10, 12)],
    "ring18": [(-10, 12), (40, 6)],
}


def shots_for(room: dict, rings, seed: int) -> list[dict]:
    """링마다 같은 간격으로 찍고, 실제 자세에는 작은 흔들림을, 기록(보고된 방위)에는 자이로 오차를 넣는다."""
    rng = np.random.default_rng(seed)
    out = []
    for pitch_deg, count in rings:
        for k in range(count):
            nominal_yaw = math.remainder(2 * math.pi * k / count, 2 * math.pi)
            yaw = nominal_yaw + math.radians(rng.uniform(-2, 2))        # 실제로 향한 방향
            pitch = math.radians(pitch_deg + rng.uniform(-1.5, 1.5))
            roll = math.radians(rng.uniform(-2, 2))
            img = ms.render_shot(room, yaw, pitch, roll, HFOV, SHOT_W, SHOT_H, ss=1, seed=seed + len(out))
            rgba = np.dstack([img, np.full(img.shape[:2], 255, np.uint8)])
            out.append({
                "yaw": yaw, "pitch": pitch, "roll": roll, "hfov": HFOV, "width": SHOT_W, "height": SHOT_H,
                "reportedYaw": nominal_yaw + math.radians(rng.uniform(-2, 2)),  # 센서가 알려 준 방향(오차 포함)
                "pixels": base64.b64encode(rgba.tobytes()).decode("ascii"),
            })
    return out


def stitch(shots: list[dict], ideal: bool) -> tuple[Image.Image, float]:
    job_shots = []
    for s in shots:
        j = dict(s)
        if not ideal:
            j["yaw"] = s["reportedYaw"]
            j["hfov"] = 55.0  # 화각을 모른다고 보고 대충 넣은 값에서 찾게 한다
        j.pop("reportedYaw")
        job_shots.append(j)
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "job.json"
        p.write_text(json.dumps({"shots": job_shots, "outW": 1024, "outH": 512, "refine": not ideal}), encoding="utf-8")
        res = json.loads(subprocess.run(["node", str(ROOT / "tests" / "stitch_cli.js"), str(p)],
                                        capture_output=True, text=True, check=True).stdout)
    arr = np.frombuffer(base64.b64decode(res["pano"]), dtype=np.uint8).reshape(512, 1024, 4)[..., :3]
    return Image.fromarray(arr), res["hfov"]


def corner_errors(pano: Image.Image, room: dict) -> tuple[list[float], int, float | None]:
    h = room["camera"]["height"]
    r = layout.estimate_layout(pano)
    pts = []
    for c in r["corners"]:
        th, ph = (c["u"] - 0.5) * 2 * math.pi, (0.5 - c["vFloor"]) * math.pi
        if ph < 0:
            d = h / math.tan(-ph)
            pts.append((d * math.sin(th), d * math.cos(th)))
    errs = [min(math.dist(t, p) for p in pts) for t in room["corners"]] if pts else [float("inf")]
    # 천장 높이(같은 방향의 바닥·천장 모서리)
    hs = []
    for c in r["corners"]:
        pf, pc = (0.5 - c["vFloor"]) * math.pi, (0.5 - c["vCeil"]) * math.pi
        if pf < 0 < pc:
            hs.append(h + h / math.tan(-pf) * math.tan(pc))
    return errs, len(r["corners"]), float(np.median(hs)) if hs else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--ideal", action="store_true", help="정답 방향·화각으로 이어 붙이기")
    args = ap.parse_args()
    samples = json.loads((ROOT / "web" / "samples" / "index.json").read_text(encoding="utf-8"))["samples"]
    print(f"{'방':10} {'방식':7} {'모서리':>5} {'평균 오차':>9} {'최대 오차':>9} {'천장(정답)':>14} {'화각':>6}")
    summary = {}
    for si, s in enumerate(samples):
        room = json.loads((ROOT / "web" / "samples" / s["room"]).read_text(encoding="utf-8"))
        full = Image.open(ROOT / "web" / "samples" / s["image"]).convert("RGB")
        runs = [("full", full, None)]
        for name, rings in RINGS.items():
            t = time.time()
            shots = shots_for(room, rings, seed=100 + si)
            pano, hfov = stitch(shots, args.ideal)
            runs.append((name, pano, hfov))
        for name, pano, hfov in runs:
            errs, n, ceil = corner_errors(pano, room)
            mean, mx = float(np.mean(errs)) * 100, float(np.max(errs)) * 100
            summary.setdefault(name, []).append(mean)
            ceil_txt = f"{ceil:.2f} ({room['ceilingHeight']})" if ceil else "-"
            print(f"{s['id']:10} {name:7} {n:5d} {mean:7.0f}cm {mx:7.0f}cm {ceil_txt:>14} {('%.1f°' % hfov) if hfov else '-':>6}")
    print("\n방식별 평균 모서리 오차: " + ", ".join(f"{k} {np.mean(v):.0f} cm" for k, v in summary.items()))


if __name__ == "__main__":
    main()
