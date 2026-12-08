# -*- coding: utf-8 -*-
"""eval_scan.py 결과 → README용 '결과 한눈에' 그림 두 장 + 무리별 표.

Created: 2026-12-08

  python tools/eval_scan.py <세트들> --gt-height > eval.txt      (켜 둔 서버로 먼저 잰다)
  python tools/scan_report.py eval.txt --sets <세트 폴더들의 부모> [--server http://127.0.0.1:5005] [--out docs/demo]

- results_plans.png: 세트마다 정답 윤곽(회색 점선)·뽑은 윤곽(파랑)·뽑은 가구(주황)·정답 가구(회색)를 같은 좌표에 겹침.
  맞추는 방법은 eval_scan.score의 'iou'와 같다(축척은 서버가 정한 그대로, 회전·이동만 카메라 자리로).
- results_iou.png: 무리(합성 일반·합성 광각·실제 고르게·실제 안내식)마다 세트별 IoU 점 + 평균 막대.
- 그림에는 선만 그린다(사진 없음). 실제 방 정답은 ARKitScenes(Apple) 메시에서 뽑은 근사치라 그렇게 적는다.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
from eval_scan import footprint, similarity  # noqa: E402

# 색은 역할로(dataviz 기본 팔레트): 정답 = 회색 잉크, 뽑은 윤곽 = 1번 파랑, 뽑은 가구 = 2번 주황
INK, INK2, GRID = "#191919", "#666666", "#e7e7e7"
PRED, PRED_F = "#257de0", "#f47230"
GROUPS = [("합성 · 일반 렌즈", "syn"), ("합성 · 0.5× 광각", "wide"), ("실제 방 · 고르게 뽑은 15장", "ark"), ("실제 방 · 안내식으로 고른 15장", "arks")]


def group_of(name):
    if name.startswith("arks_"):
        return "arks"
    if name.startswith("ark_"):
        return "ark"
    return "wide" if name.endswith("w") else "syn"


def align(result, gt):
    """뽑은 방 좌표 → 정답 좌표(회전·이동만, eval_scan의 iou와 같은 방법)."""
    pc = np.array([[p["x"], p["y"]] for p in result["photos"]])
    gc = np.array([c["pos"][:2] for c in gt["cams"]])[:len(pc)]
    _, R, _ = similarity(pc, gc)
    t = gc.mean(0) - R @ pc.mean(0)
    return lambda q: (R @ np.asarray(q, float).T).T + t


def load_rows(path, sets_dir, server):
    rows = []
    # utf-8-sig: PowerShell '>'로 받은 파일은 맨 앞에 BOM이 붙어 첫 줄을 놓친다
    for line in Path(path).read_text(encoding="utf-8-sig").splitlines():
        if not line.startswith("{"):
            continue
        r = json.loads(line)
        if "iou" not in r:
            continue
        st = requests.get(f"{server}/api/scan/{r['job']}", timeout=30).json()
        gt = json.loads((Path(sets_dir) / r["set"] / "gt.json").read_text(encoding="utf-8"))
        r.update(result=st["result"], gt=gt, group=group_of(r["set"]))
        rows.append(r)
    return rows


def closed(p):
    p = np.asarray(p, float)
    return np.vstack([p, p[:1]])


def draw_plans(rows, out, pick):
    import matplotlib.pyplot as plt
    chosen = [r for name in pick for r in rows if r["set"] == name]
    n = len(chosen)
    cols = 4
    fig, axes = plt.subplots((n + cols - 1) // cols, cols, figsize=(3.3 * cols, 3.6 * ((n + cols - 1) // cols)), dpi=130)
    axes = np.atleast_1d(axes).ravel()
    for ax, r in zip(axes, chosen):
        T = align(r["result"], r["gt"])
        g = closed(r["gt"]["room"]["corners"])
        ax.plot(g[:, 0], g[:, 1], color=INK2, lw=1.6, ls=(0, (4, 3)), zorder=2)
        for f in r["gt"]["room"]["furniture"]:
            q = closed(footprint(f))
            ax.fill(q[:, 0], q[:, 1], color="#d9d9d9", lw=0, zorder=1)
        p = closed(T(r["result"]["room"]["corners"]))
        ax.plot(p[:, 0], p[:, 1], color=PRED, lw=2.2, zorder=4)
        for f in r["result"]["room"]["furniture"]:
            q = closed(T(footprint(f)))
            ax.plot(q[:, 0], q[:, 1], color=PRED_F, lw=1.3, zorder=3)
        cams = T([[c["x"], c["y"]] for c in r["result"]["photos"]])
        ax.scatter(cams[:, 0], cams[:, 1], s=9, color=INK, zorder=5, linewidths=0)
        ax.set_aspect("equal")
        ax.set_anchor("N")          # 방마다 가로세로 비가 달라도 제목 줄이 같은 높이에 오게 위로 붙인다
        ax.axis("off")
        kind =dict((k, t) for t, k in GROUPS)[r["group"]].split(" · ")[0]
        ax.set_title(f"{kind} {r['set']}\nIoU {r['iou']:.2f} · 가구 {r['furniture_found']}", fontsize=10, color=INK, loc="left")
    for ax in axes[n:]:
        ax.axis("off")
    from matplotlib.lines import Line2D
    from matplotlib.patches import Patch
    handles = [Line2D([], [], color=INK2, lw=1.6, ls=(0, (4, 3)), label="정답 방 윤곽"), Patch(color="#d9d9d9", label="정답 가구"),
               Line2D([], [], color=PRED, lw=2.2, label="앱이 뽑은 윤곽"), Line2D([], [], color=PRED_F, lw=1.3, label="앱이 뽑은 가구"),
               Line2D([], [], marker="o", color=INK, lw=0, markersize=3.5, label="사진 찍은 자리")]
    fig.legend(handles=handles, loc="upper center", ncol=5, frameon=False, fontsize=10, bbox_to_anchor=(0.5, 1.0))
    fig.text(0.01, 0.005, "실제 방 정답 윤곽은 ARKitScenes(Apple) 3D 메시에서 뽑은 근사치. 합성 방은 tools/make_synthetic.py와 같은 렌더러.",
             fontsize=8, color=INK2)
    fig.tight_layout(rect=(0, 0.02, 1, 0.95))
    fig.savefig(out, facecolor="white")
    plt.close(fig)


def draw_iou(rows, out):
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(8.6, 3.3), dpi=130)
    labels = []
    for gi, (title, key) in enumerate(GROUPS):
        v = np.array([r["iou"] for r in rows if r["group"] == key])
        if not len(v):
            continue
        y = len(GROUPS) - 1 - gi
        ax.barh(y, v.mean(), height=0.5, color="#cce3fd", zorder=1)
        jit = (np.arange(len(v)) - (len(v) - 1) / 2) * 0.05
        ax.scatter(v, y + jit, s=34, color=PRED, edgecolors="white", linewidths=1.5, zorder=3)
        # 평균 글자는 막대 안 왼쪽에 — 점들이 0.6~1.0에 몰려 있어 막대 끝에 두면 겹친다
        ax.text(0.015, y, f"평균 {v.mean():.2f}", fontsize=10, color=INK, va="center", fontweight="bold", zorder=4)
        labels.append((y, f"{title}  ({len(v)}세트)"))
    ax.set_yticks([y for y, _ in labels], [t for _, t in labels], fontsize=10, color=INK)
    ax.set_xlim(0, 1.0)
    ax.set_xlabel("방 윤곽 IoU (1 = 정답과 완전히 겹침)", fontsize=9.5, color=INK2)
    ax.grid(axis="x", color=GRID, lw=0.8, zorder=0)
    for s in ("top", "right", "left"):
        ax.spines[s].set_visible(False)
    ax.spines["bottom"].set_color("#c2c2c2")
    ax.tick_params(colors=INK2, length=0)
    ax.set_title("세트별 방 윤곽 IoU (점 = 세트 하나, 막대 = 평균)", fontsize=11, color=INK, loc="left")
    fig.tight_layout()
    fig.savefig(out, facecolor="white")
    plt.close(fig)


def table(rows):
    lines = ["| 무리 | 세트 | 방 윤곽 IoU 평균 (최저~최고) | 가구 찾음 | 헛것(세트당) | 처리 시간(초, 중앙값) |", "| --- | --- | --- | --- | --- | --- |"]
    for title, key in GROUPS:
        g = [r for r in rows if r["group"] == key]
        if not g:
            continue
        iou = np.array([r["iou"] for r in g])
        found = sum(int(r["furniture_found"].split("/")[0]) for r in g)
        total = sum(int(r["furniture_found"].split("/")[1]) for r in g)
        lines.append(f"| {title} | {len(g)} | **{iou.mean():.2f}** ({iou.min():.2f}~{iou.max():.2f}) | {found}/{total} ({found / max(total, 1):.0%}) "
                     f"| {np.mean([r['extra'] for r in g]):.1f} | {np.median([r['process_s'] for r in g]):.0f} |")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("eval_out")
    ap.add_argument("--sets", required=True, help="세트 폴더들이 들어 있는 폴더")
    ap.add_argument("--server", default="http://127.0.0.1:5005")
    ap.add_argument("--out", default=str(Path(__file__).resolve().parents[1] / "docs" / "demo"))
    ap.add_argument("--pick", nargs="*", default=["oneroom_a", "dorm_d", "lab", "oneroom_a_w", "ark_41069050", "ark_47430002", "ark_47332886", "ark_42897552"])
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    import matplotlib
    matplotlib.use("Agg")
    from matplotlib import font_manager
    have = {f.name for f in font_manager.fontManager.ttflist}
    matplotlib.rcParams["font.family"] = [f for f in ("Malgun Gothic", "AppleGothic", "NanumGothic") if f in have] + ["sans-serif"]
    matplotlib.rcParams["axes.unicode_minus"] = False
    rows = load_rows(a.eval_out, a.sets, a.server.rstrip("/"))
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    draw_plans(rows, out / "results_plans.png", a.pick)
    draw_iou(rows, out / "results_iou.png")
    print(table(rows))
    real = [r for r in rows if r["group"] in ("ark", "arks")]
    syn = [r for r in rows if r["group"] in ("syn", "wide")]
    for name, g in (("실제 방", real), ("합성 방", syn), ("전체", rows)):
        if g:
            f = [int(x) for r in g for x in [r["furniture_found"].split("/")[0]]]
            t = [int(r["furniture_found"].split("/")[1]) for r in g]
            print(f"{name} {len(g)}세트: IoU 평균 {np.mean([r['iou'] for r in g]):.3f} · 가구 {sum(f)}/{sum(t)} ({sum(f) / max(sum(t), 1):.0%})"
                  f" · 처리 중앙값 {np.median([r['process_s'] for r in g]):.0f}초 (최소 {min(r['process_s'] for r in g):.0f}, 최대 {max(r['process_s'] for r in g):.0f})")


if __name__ == "__main__":
    main()
