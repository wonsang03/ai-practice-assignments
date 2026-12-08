# -*- coding: utf-8 -*-
# Created: 2026-12-08
"""사진 여러 장 API 전체를 켜진 서버로 돌려 보는 도구: 사진 폴더 → 올리기 → (확인) → 처리 → 결과 요약.

  python tools/eval_scan.py <세트 폴더> [<세트 폴더> ...] [--server http://127.0.0.1:5005] [--height 170] [--check]

세트 폴더 = images/*.jpg(또는 폴더 바로 아래 사진) + 선택 gt.json({"room": banglog-room, "cams": [{"pos": [x,y,z]}]}).
gt.json이 있으면 카메라 자리로 닮음 변환을 맞춘 뒤 방 윤곽 IoU(모양)·가구 찾음을 낸다(앱은 치수를 보여 주지 않으므로 축척은 맞춘다).
합성 세트: tests/fixtures/scan_*  ·  실제 방 세트는 실제 집 사진이라 git에 넣지 않는다(.venv3d/report/testsets, 로컬 전용).
"""
import argparse
import io
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import requests
from PIL import Image


def photos_of(d):
    src = d / "images" if (d / "images").is_dir() else d
    return sorted(p for p in src.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png"))[:16]


def jpeg(p):
    im = Image.open(p).convert("RGB")
    s = min(1.0, 1280 / max(im.size))
    if s < 1:
        im = im.resize((round(im.width * s), round(im.height * s)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=90)
    return buf.getvalue()


def similarity(src, dst):
    """dst ≈ s·R·src + t (2D)."""
    ms, md = src.mean(0), dst.mean(0)
    A, B = src - ms, dst - md
    U, S, Vt = np.linalg.svd(A.T @ B)
    D = np.diag([1, np.sign(np.linalg.det(U @ Vt))])
    R = (U @ D @ Vt).T
    s = (S * np.diag(D)).sum() / (A ** 2).sum()
    return s, R, md - s * R @ ms


def poly_iou(a, b, res=0.01):
    import cv2
    lo = np.minimum(a.min(0), b.min(0)) - 0.2
    sz = ((np.maximum(a.max(0), b.max(0)) + 0.2 - lo) / res).astype(int) + 1
    m1, m2 = np.zeros(sz[::-1], np.uint8), np.zeros(sz[::-1], np.uint8)
    cv2.fillPoly(m1, [np.round((a - lo) / res).astype(np.int32)], 1)
    cv2.fillPoly(m2, [np.round((b - lo) / res).astype(np.int32)], 1)
    return (m1 & m2).sum() / max(1, (m1 | m2).sum())


def footprint(f):
    c, s = math.cos(f.get("rot", 0)), math.sin(f.get("rot", 0))
    ex, ey = np.array([c, -s]), np.array([s, c])
    ctr = np.array([f["x"], f["y"]])
    return np.array([ctr + sx * f["w"] / 2 * ex + sy * f["d"] / 2 * ey for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1))])


def score(result, gt):
    room = result["room"]
    pc = np.array([[p["x"], p["y"]] for p in result["photos"]])
    gc = np.array([c["pos"][:2] for c in gt["cams"]])[:len(pc)]
    s, R, t = similarity(pc, gc)
    gpoly = np.array(gt["room"]["corners"], float)
    # iou: 축척은 서버가 정한 그대로(키 → 카메라 높이), 회전·이동만 카메라 자리로 맞춤 — 앱이 실제로 보여 주는 것(보고서의 주 지표)
    # iou_shape: 축척까지 카메라 자리로 맞춤(모양만). 카메라 자리가 흔들리면 오히려 낮게 나온다.
    t1 = gc.mean(0) - R @ pc.mean(0)
    T1 = lambda q: (R @ np.asarray(q, float).T).T + t1  # noqa: E731
    Ts = lambda q: (s * (R @ np.asarray(q, float).T)).T + t  # noqa: E731
    iou = poly_iou(T1(room["corners"]), gpoly)
    iou_s = poly_iou(Ts(room["corners"]), gpoly)
    found = 0
    for f in gt["room"]["furniture"]:
        g = footprint(f)
        if any(poly_iou(T1(footprint(o)), g) > 0.15 for o in room["furniture"]):
            found += 1
    cam_err = float(np.sqrt((np.linalg.norm(Ts(pc) - gc, axis=1) ** 2).mean()))
    return {"iou": round(float(iou), 3), "iou_shape": round(float(iou_s), 3), "furniture_found": f"{found}/{len(gt['room']['furniture'])}",
            "extra": max(0, len(room["furniture"]) - found), "cam_rmse_m": round(cam_err, 3), "scale_fit": round(float(s), 3)}


def run(server, d, height, do_check, key):
    H = {"X-Scan-Key": key} if key else {}
    paths = photos_of(d)
    t0 = time.time()
    job = requests.post(f"{server}/api/scan", json={"space": "room"}, headers=H, timeout=30).json()["job"]
    for i, p in enumerate(paths):
        r = requests.post(f"{server}/api/scan/{job}/photo/{i}", data=jpeg(p), headers=dict(H, **{"Content-Type": "image/jpeg"}), timeout=60)
        r.raise_for_status()
        if do_check and i + 1 in (6, 9):
            requests.post(f"{server}/api/scan/{job}/check", json={"height": height}, headers=H, timeout=30)
    t_up = time.time() - t0
    if do_check:
        while (requests.get(f"{server}/api/scan/{job}", headers=H, timeout=30).json().get("check") or {}).get("state") != "done":
            time.sleep(1)
        c = requests.get(f"{server}/api/scan/{job}", headers=H, timeout=30).json()["check"]
        print(f"  확인 {c.get('n')}장: {c.get('secs')}초, 벽 {round((c.get('cov') or 0) * 100)}% 찍힘, 다음 자리 {c.get('suggest')}")
    requests.post(f"{server}/api/scan/{job}/start", json={"height": height}, headers=H, timeout=30).raise_for_status()
    while True:
        st = requests.get(f"{server}/api/scan/{job}", headers=H, timeout=30).json()
        if st.get("done"):
            break
        time.sleep(1)
    if st.get("error"):
        return {"set": d.name, "error": st["error"]}
    res = st["result"]
    room = res["room"]
    out = {"set": d.name, "photos": len(paths), "upload_s": round(t_up, 1), "process_s": st.get("secs"),
           "corners": len(room["corners"]), "furniture": [f["label"] for f in room["furniture"]],
           "wall_cov": res["quality"]["cov"], "notice": st.get("notice")}
    pts = requests.get(f"{server}/api/scan/{job}/points.bin", headers=H, timeout=60).content
    out["points"] = int(np.frombuffer(pts[:4], np.uint32)[0])
    gtp = d / "gt.json"
    if gtp.exists():
        out.update(score(res, json.loads(gtp.read_text(encoding="utf-8"))))
    out["job"] = job
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("sets", nargs="+")
    ap.add_argument("--server", default="http://127.0.0.1:5005")
    ap.add_argument("--height", type=float, default=170)
    ap.add_argument("--check", action="store_true", help="찍는 도중 확인(6장·9장)도 돌린다")
    ap.add_argument("--key", default="")
    ap.add_argument("--gt-height", action="store_true", help="키 대신 gt.json의 카메라 높이를 쓴다")
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    rows = []
    for s in a.sets:
        h = a.height
        gtp = Path(s) / "gt.json"
        if a.gt_height and gtp.exists():
            # 정답 카메라 높이를 키로 되돌려 보낸다(서버는 키 × 0.87을 카메라 높이로 쓴다) — 엔진·배치도 뽑기만 따로 재려고
            g = json.loads(gtp.read_text(encoding="utf-8"))
            h = float(np.median([c["pos"][2] for c in g["cams"]])) / 0.87 * 100
        r = run(a.server.rstrip("/"), Path(s), h, a.check, a.key)
        print(json.dumps(r, ensure_ascii=False), flush=True)
        rows.append(r)
    ious = [r["iou"] for r in rows if "iou" in r]
    if ious:
        print(f"== 평균 IoU {np.mean(ious):.3f} · 모양만 {np.mean([r['iou_shape'] for r in rows if 'iou' in r]):.3f} ({len(ious)}세트)")


if __name__ == "__main__":
    main()
