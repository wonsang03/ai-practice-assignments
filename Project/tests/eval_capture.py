"""앱 안 촬영 방식에 따라 AI 방 모서리(HorizonNet) 정확도가 어떻게 달라지는지 합성 방으로 잰다.

Created: 2026-11-28 (같은 날 기숙사 방·실제 휴대폰 화각·어두운 방 조건 추가)
같은 합성 방을 휴대폰 카메라 규칙(docs/DESIGN.md 6장)으로 찍고, web/js/stitch.js로 이어 붙인 뒤
server/layout.py(HorizonNet)에 넣어 정답과 비교한다.

왜 다시 만들었나: 실제 기숙사에서 아이폰으로 찍은 사진은 바닥이 거의 안 찍히고(아래 26%가 빈칸)
천장 쪽 6장 사이에 틈이 생겨 AI가 크게 틀렸다. 처음 시험은 넓고 가구가 낮은 방에, 화각을 실제보다
넓게(50°) 가정해서 결과가 좋게 나왔다. 그래서
  - 카메라: 아이폰이 브라우저에 주는 16:9 영상을 세로로 든 것(가로 약 41°, 세로 약 67°)을 기본으로 하고
    (실제 사진에서 잰 값: 10° 아래로 찍은 줄이 −44°까지 담김 → 세로 67~68°)
  - 방: 좁고 키 큰 가구가 벽을 가리는 기숙사형 방(dorm_d, dorm_e)을 넣고
  - 사람이 점을 맞출 때의 흔들림(±4°)과 센서 방위 오차(±2°)를 따로 넣었다.

  full    완전한 360° 파노라마(합성 렌더 그대로) — 기준선
  나머지  CONFIGS의 촬영 줄 묶음(줄마다 (기울기°, 장수))

정답 비교: 모서리 오차(정답 모서리마다 가장 가까운 예측 모서리까지 거리)와 바닥 IoU(겹친 넓이 비율).
모서리 오차만 보면 AI가 가구 때문에 모서리를 지그재그로 잔뜩 찍어도 좋게 나오므로 IoU를 같이 본다.
Node.js, torch, HorizonNet 가중치(server/models)가 필요하다. 몇 분 걸린다.

사용법 (Project 폴더에서):
    python tests/eval_capture.py                                  # 모든 방 × 모든 촬영 방식, 16:9 세로 카메라
    python tests/eval_capture.py --rooms dorm_d dorm_e --configs now B22
    python tests/eval_capture.py --camera phone43                 # 4:3 영상을 받았을 때(가로 약 53°)
    python tests/eval_capture.py --dark                           # 어두운 방(밝기 1/3, 잡음 큼)
    python tests/eval_capture.py --dark --no-normalize            # 서버의 어두운 사진 밝히기를 끄고 비교
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "server"))

import make_synthetic as ms  # noqa: E402
import layout  # noqa: E402

# 카메라: (가로 화각°, 너비, 높이) — 세로로 든 휴대폰 사진. 렌더 속도 때문에 작게 찍는다.
CAMERAS = {
    "phone169": (41.0, 270, 480),   # 아이폰·안드로이드가 getUserMedia 1920×1080으로 주는 16:9 영상(실측과 맞음)
    "phone43": (53.0, 360, 480),    # 4:3 영상을 받았을 때(26 mm 환산 렌즈)
    "synth": (50.0, 360, 480),      # 처음 시험에 쓴 가정
}
# 촬영 줄 묶음: [(기울기°, 장수), ...]. 줄마다 방위 0°부터 같은 간격.
CONFIGS = {
    "now": [(-10, 12), (40, 6)],      # 지금 앱(18장)
    "A24": [(-30, 12), (22, 12)],
    "B22": [(-28, 12), (25, 10)],
    "C20": [(-30, 12), (25, 8)],
    "D18": [(-35, 9), (15, 9)],
    # 2026-12-01 좁은 공간(화장실·현관·베란다) 후보: 벽과 바닥이 만나는 선이 −60°보다 아래라 첫 바퀴를 더 숙인다
    "S20": [(-45, 10), (15, 10)],
    "S22": [(-45, 12), (18, 10)],
    "T24": [(-50, 8), (0, 10), (40, 6)],
}
# 어두운 방: 밝기 1/3. 잡음은 실제 기숙사 사진(휴대폰이 잡음을 지운 뒤, 1024×512로 줄였을 때 벽의 잡음 0.5/255)과
# 맞췄다. 처음엔 0.035로 실제의 3배였고, 그 상태로는 밝게 펴면 잡음까지 커져 오히려 나빠지는 것처럼 보였다.
DARK_GAIN, DARK_NOISE = 0.33, 0.010


def shots_for(scene, rings, cam, seed: int, dark: bool) -> list[dict]:
    """사람이 점을 맞춘 실제 자세(±4°/±3°)와 센서가 알려 준 방위(실제 + ±2°)를 따로 둔다."""
    hfov, w, h = cam
    rng = np.random.default_rng(seed)
    out = []
    for pitch_deg, count in rings:
        for k in range(count):
            nominal_yaw = math.remainder(2 * math.pi * k / count, 2 * math.pi)
            yaw = nominal_yaw + math.radians(rng.uniform(-4, 4))
            pitch = math.radians(pitch_deg + rng.uniform(-3, 3))
            roll = math.radians(rng.uniform(-3, 3))
            img = ms.render_shot(scene, yaw, pitch, roll, hfov, w, h, ss=1, seed=seed + len(out),
                                 noise=DARK_NOISE if dark else 0.010)
            if dark:   # 어두운 방: 휴대폰이 노출을 다 못 올려 어둡고 잡음이 많다
                img = np.clip(img.astype(np.float32) * DARK_GAIN, 0, 255).astype(np.uint8)
            rgba = np.dstack([img, np.full(img.shape[:2], 255, np.uint8)])
            out.append({
                "yaw": yaw, "pitch": pitch, "roll": roll, "hfov": hfov, "width": w, "height": h,
                "reportedYaw": yaw + math.radians(rng.uniform(-2, 2)),
                "pixels": base64.b64encode(rgba.tobytes()).decode("ascii"),
            })
    return out


def stitch(shots: list[dict], ideal: bool, fill: bool, level: bool = True) -> tuple[Image.Image, float, float]:
    job_shots = []
    for s in shots:
        j = dict(s)
        if not ideal:
            j["yaw"] = s["reportedYaw"]
            j["hfov"] = 52.0  # 앱처럼 화각을 모르고 대략값에서 찾게 한다(capture.js GUESS_HFOV)
        j.pop("reportedYaw")
        job_shots.append(j)
    with tempfile.TemporaryDirectory() as tmp:
        p = Path(tmp) / "job.json"
        p.write_text(json.dumps({"shots": job_shots, "outW": 1024, "outH": 512, "refine": not ideal, "fill": fill,
                                 "level": level}), encoding="utf-8")
        res = json.loads(subprocess.run(["node", str(ROOT / "tests" / "stitch_cli.js"), str(p)],
                                        capture_output=True, text=True, check=True).stdout)
    arr = np.frombuffer(base64.b64decode(res["pano"]), dtype=np.uint8).reshape(512, 1024, 4)[..., :3]
    return Image.fromarray(arr), res["hfov"], res["empty"]


def polygon_iou(a, b, cell=0.02) -> float:
    a, b = np.asarray(a, float), np.asarray(b, float)
    lo = np.minimum(a.min(0), b.min(0)) - cell
    hi = np.maximum(a.max(0), b.max(0)) + cell
    xs, ys = np.meshgrid(np.arange(lo[0], hi[0], cell), np.arange(lo[1], hi[1], cell))
    x, y = xs.ravel(), ys.ravel()
    ia, ib = ms.point_in_polygon(x, y, a), ms.point_in_polygon(x, y, b)
    union = np.logical_or(ia, ib).sum()
    return float(np.logical_and(ia, ib).sum() / union) if union else 0.0


def evaluate(pano: Image.Image, room: dict, normalize: bool) -> dict:
    h = room["camera"]["height"]
    try:
        r = layout.estimate_layout(pano, normalize=normalize)
    except layout.LayoutError:
        return {"n": 0, "mean": float("inf"), "max": float("inf"), "iou": 0.0, "ceil": None}
    pts = []
    for c in r["corners"]:
        th, ph = (c["u"] - 0.5) * 2 * math.pi, (0.5 - c["vFloor"]) * math.pi
        if ph < 0:
            d = h / math.tan(-ph)
            pts.append((d * math.sin(th), d * math.cos(th)))
    if len(pts) < 3:
        return {"n": len(pts), "mean": float("inf"), "max": float("inf"), "iou": 0.0, "ceil": None}
    errs = [min(math.dist(t, p) for p in pts) for t in room["corners"]]
    hs = []
    for c in r["corners"]:
        pf, pc = (0.5 - c["vFloor"]) * math.pi, (0.5 - c["vCeil"]) * math.pi
        if pf < 0 < pc:
            hs.append(h + h / math.tan(-pf) * math.tan(pc))
    return {"n": len(r["corners"]), "mean": float(np.mean(errs)), "max": float(np.max(errs)),
            "iou": polygon_iou(pts, room["corners"]), "ceil": float(np.median(hs)) if hs else None}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rooms", nargs="*", default=list(ms.ROOMS))
    ap.add_argument("--configs", nargs="*", default=list(CONFIGS))
    ap.add_argument("--camera", default="phone169", choices=list(CAMERAS))
    ap.add_argument("--dark", action="store_true", help="어두운 방(밝기 1/3, 잡음 큼)")
    ap.add_argument("--no-normalize", action="store_true", help="서버의 어두운 사진 밝히기를 끈다")
    ap.add_argument("--ideal", action="store_true", help="정답 방향·화각으로 이어 붙이기")
    ap.add_argument("--no-fill", action="store_true", help="빈칸을 회색으로 둔다(채우기 효과 비교)")
    ap.add_argument("--no-level", action="store_true", help="이어 붙인 뒤 어두운 사진 밝히기(앱)를 끈다")
    ap.add_argument("--seeds", type=int, default=1, help="흔들림·센서 오차를 바꿔 몇 번씩 찍을지(평균이 덜 흔들린다)")
    ap.add_argument("--save", help="이어 붙인 파노라마를 저장할 폴더(눈으로 보기용)")
    args = ap.parse_args()
    cam = CAMERAS[args.camera]
    normalize = not args.no_normalize
    print(f"카메라 {args.camera}(가로 {cam[0]:g}°, {cam[1]}×{cam[2]}) · {'어두운 방' if args.dark else '밝은 방'}"
          f" · 서버 밝히기 {'켬' if normalize else '끔'} · 빈칸 {'회색' if args.no_fill else '채움'}"
          f"{' · 정답 방향' if args.ideal else ''}")

    jobs = []
    for ri, name in enumerate(args.rooms):
        room = json.loads(json.dumps(ms.ROOMS[name]))
        scene = ms.Scene(room, ms.DECOR.get(name))
        for cname in args.configs:
            for si in range(args.seeds):
                jobs.append((name, room, scene, cname, 100 + ri + 1000 * si))

    def run(job):
        name, room, scene, cname, seed = job
        shots = shots_for(scene, CONFIGS[cname], cam, seed, args.dark)
        pano, hfov, empty = stitch(shots, args.ideal, not args.no_fill, not args.no_level)
        return name, cname, pano, hfov, empty, len(shots)

    # 렌더·이어 붙이기는 동시에, AI는 한 번에 하나씩(layout 안에서 잠근다)
    with ThreadPoolExecutor(max_workers=4) as ex:
        stitched = list(ex.map(run, jobs))

    rows, summary = [], {}
    for name in args.rooms:
        room = json.loads(json.dumps(ms.ROOMS[name]))
        full = ms.render(ms.Scene(room, ms.DECOR.get(name)), 1024, 512, ss=1, seed=7,
                         noise=DARK_NOISE if args.dark else 0.010)
        if args.dark:
            full = np.clip(full.astype(np.float32) * DARK_GAIN, 0, 255).astype(np.uint8)
        runs = [("full", Image.fromarray(full), None, 0.0, 0)]
        runs += [(c, p, hf, e, n) for (rn, c, p, hf, e, n) in stitched if rn == name]
        for cname, pano, hfov, empty, n in runs:
            if args.save:
                Path(args.save).mkdir(parents=True, exist_ok=True)
                pano.save(Path(args.save) / f"{name}_{cname}.jpg", quality=90)
            r = evaluate(pano, room, normalize)
            summary.setdefault(cname, []).append(r)
            ceil = f"{r['ceil']:.2f}({room['ceilingHeight']})" if r["ceil"] else "-"
            rows.append(f"{name:9} {cname:5} {n:3d}장 빈칸{empty * 100:4.0f}% 모서리{r['n']:3d} "
                        f"평균{r['mean'] * 100:5.0f}cm 최대{r['max'] * 100:5.0f}cm IoU {r['iou']:.2f} "
                        f"천장 {ceil:>11} 화각 {('%.1f°' % hfov) if hfov else '-':>6}")
            print(rows[-1], flush=True)
    print("\n방식별 평균 (모서리 오차 / 바닥 IoU):")
    for k, v in summary.items():
        means = [x["mean"] for x in v if math.isfinite(x["mean"])]
        fails = sum(1 for x in v if not math.isfinite(x["mean"]))
        print(f"  {k:5} {np.mean(means) * 100 if means else float('nan'):5.0f} cm / IoU {np.mean([x['iou'] for x in v]):.2f}"
              + (f"  (실패 {fails})" if fails else ""))


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    main()
