"""3D 가구 덩어리에 이름 붙이기: BAZE 비전 상자 → SAM2.1 마스크 → 그 픽셀의 3D 점 → 덩어리마다 종류 투표.
Created: 2026-12-08 (시험 코드 trial_server.py·spike_fuse.py를 옮김)

시험 결과(보고서 5장): AI가 찾은 물건을 그대로 놓으면 찾은 수는 같고 헛것만 63 → 94로 늘었다.
그래서 위치·크기는 3D 덩어리가 정하고, AI는 겹치는 덩어리에 **이름만** 투표한다(종류 맞음 약 60%).
BAZE 키가 없거나 실패하면 모두 '기타'로 둔다(배치도는 그대로).
"""
import json
import re
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
from PIL import Image

from . import device

KO = {"bed": "침대", "desk": "책상", "chair": "의자", "wardrobe": "옷장", "shelf": "선반·수납장", "kitchen": "주방",
      "fridge": "냉장고", "washer": "세탁기", "table": "테이블", "sofa": "소파", "tv": "TV·모니터", "toilet": "변기",
      "basin": "세면대", "shower": "샤워부스", "bathtub": "욕조", "shoe_cabinet": "신발장", "boiler": "보일러",
      "aircon": "에어컨", "other": "기타"}
# 같은 무리끼리만 합친다(책상과 테이블은 사진마다 헷갈려서 한 무리)
GROUP = {"desk": "table", "table": "table", "wardrobe": "storage", "shelf": "storage", "shoe_cabinet": "storage",
         "kitchen": "storage", "chair": "chair", "sofa": "sofa", "bed": "bed", "tv": "tv", "toilet": "toilet",
         "basin": "basin", "bathtub": "bathtub", "shower": "bathtub", "fridge": "fridge", "washer": "washer",
         "aircon": "aircon", "boiler": "boiler", "other": "other"}
WALL_MOUNT = {"tv", "aircon", "boiler"}
MASK_H, MASK_W = 240, 320
_sam = None

PROMPT = ("이 방 사진에서 가구·가전·설비와 문·창을 모두 찾아 각각의 상자를 주세요. 종류는 다음 중 하나: " +
          ", ".join(list(KO) + ["door", "window"]) +
          ". 모니터·TV는 tv. 협탁·서랍장·작은 수납장은 shelf, 키 큰 옷장·붙박이장은 wardrobe, 식탁·탁자는 table, 책상은 desk, "
          "의자·스툴은 chair, 세면대·싱크는 basin. 같은 물건을 두 번 넣지 마세요. 상자 좌표는 사진 왼쪽 위가 (0,0), 오른쪽 아래가 "
          "(1000,1000)인 [x0, y0, x1, y1] 정수. 사진 밖으로 잘린 물건도 보이는 부분만. JSON 배열로만 답하세요. "
          "예: [{\"type\": \"desk\", \"box\": [120, 400, 560, 780]}]")


def detect_all(paths):
    """사진마다 BAZE 비전에 가구 상자를 묻는다(동시 4개, 3번까지 다시). 키가 없으면 None."""
    import furniture as fz
    cfg = fz.load_config()
    if not cfg.api_key:
        return None

    def one(p):
        im = Image.open(p).convert("RGB")
        payload = {"model": cfg.vision_model, "temperature": 0.1, "messages": [{"role": "user", "content": [
            {"type": "text", "text": PROMPT}, {"type": "image_url", "image_url": {"url": fz.to_data_url(fz.encode_jpeg(im))}}]}]}
        for _ in range(3):
            try:
                text = fz.chat(payload, cfg)
                m = re.search(r"\[.*\]", text, re.S)
                out = []
                for it in (json.loads(m.group(0)) if m else []):
                    b = it.get("box") or it.get("bbox")
                    if isinstance(b, list) and len(b) == 4:
                        x0, x1 = sorted([float(b[0]), float(b[2])])
                        y0, y1 = sorted([float(b[1]), float(b[3])])
                        out.append({"type": str(it.get("type", "")).lower(), "box": [x0, y0, x1, y1]})
                return out
            except Exception:
                time.sleep(2)
        return []

    with ThreadPoolExecutor(4) as ex:
        return {p.name: r for p, r in zip(paths, ex.map(one, paths))}


def _predictor():
    global _sam
    if _sam is None:
        from huggingface_hub import hf_hub_download
        from sam2.build_sam import build_sam2
        from sam2.sam2_image_predictor import SAM2ImagePredictor
        ckpt = hf_hub_download("facebook/sam2.1-hiera-small", "sam2.1_hiera_small.pt")
        _sam = SAM2ImagePredictor(build_sam2("configs/sam2.1/sam2.1_hiera_s.yaml", ckpt, device=device()))
    return _sam


def masks_for(image_dir, det):
    """AI 상자 → 물건 모양 마스크(MASK_H×MASK_W). SAM2를 못 쓰면 상자 네모 그대로(조금 덜 정확)."""
    try:
        pred = _predictor()
    except Exception:
        pred = None
    import torch
    out = []
    for name, items in sorted(det.items()):
        items = [it for it in items if it["type"] in GROUP]
        if not items:
            continue
        im = np.asarray(Image.open(image_dir / name).convert("RGB"))
        H, W = im.shape[:2]
        if pred is not None:
            ctx = torch.autocast("cuda", dtype=torch.bfloat16) if device() == "cuda" else torch.no_grad()
            with torch.inference_mode(), ctx:
                pred.set_image(im)
                for it in items:
                    x0, y0, x1, y1 = it["box"]
                    m, _, _ = pred.predict(box=np.array([x0 * W / 1000, y0 * H / 1000, x1 * W / 1000, y1 * H / 1000]),
                                           multimask_output=False)
                    mm = np.asarray(Image.fromarray(m[0].astype(np.uint8) * 255).resize((MASK_W, MASK_H), Image.NEAREST)) > 127
                    out.append((name, it["type"], mm))
        else:
            for it in items:
                x0, y0, x1, y1 = it["box"]
                mm = np.zeros((MASK_H, MASK_W), bool)
                mm[int(y0 * MASK_H / 1000):int(np.ceil(y1 * MASK_H / 1000)), int(x0 * MASK_W / 1000):int(np.ceil(x1 * MASK_W / 1000))] = True
                out.append((name, it["type"], mm))
    return out


def _box_of(pts):
    """벽 방향(배치도 x·y축)에 맞춘 상자. 끝의 튀는 점은 잘라 낸다."""
    x0, x1 = np.percentile(pts[:, 0], [4, 96])
    y0, y1 = np.percentile(pts[:, 1], [4, 96])
    z0, z1 = np.percentile(pts[:, 2], [2, 98])
    return {"x": float((x0 + x1) / 2), "y": float((y0 + y1) / 2), "w": float(max(x1 - x0, 0.1)), "d": float(max(y1 - y0, 0.1)),
            "rot": 0.0, "z0": float(z0), "z1": float(z1)}


def iou2(a, b):
    """축에 맞춘 두 상자의 (IoU, 작은 쪽 대비 겹친 비율)."""
    ix = max(0, min(a["x"] + a["w"] / 2, b["x"] + b["w"] / 2) - max(a["x"] - a["w"] / 2, b["x"] - b["w"] / 2))
    iy = max(0, min(a["y"] + a["d"] / 2, b["y"] + b["d"] / 2) - max(a["y"] - a["d"] / 2, b["y"] - b["d"] / 2))
    inter = ix * iy
    return inter / max(1e-6, a["w"] * a["d"] + b["w"] * b["d"] - inter), inter / max(1e-6, min(a["w"] * a["d"], b["w"] * b["d"]))


def fuse(res, masks, names):
    """마스크 아래 3D 점을 모아 사진끼리 같은 물건을 합친다 → [{x,y,w,d,type,npts,…}]."""
    X, valid, ceil, cams = res["Xmap"], res["valid"], res["ceil"], res["cams"]
    S, H, W = valid.shape
    name_to_i = {n: i for i, n in enumerate(names)}
    dets = []
    for name, typ, m in masks:
        i = name_to_i.get(name)
        if i is None:
            continue
        mm = cv2.resize(m.astype(np.uint8), (W, H), interpolation=cv2.INTER_NEAREST)
        mm = cv2.erode(mm, np.ones((3, 3), np.uint8)).astype(bool)   # 테두리(배경과 섞인 깊이) 빼기
        sel = mm & valid[i]
        if sel.sum() < 30:
            continue
        p = X[i][sel]
        p = p[(p[:, 2] > 0.02) & (p[:, 2] < ceil - 0.05)]
        if len(p) < 30:
            continue
        dist = np.linalg.norm(p - cams[i], axis=1)                   # 마스크 뒤로 새어 나간 벽·바닥: 먼 쪽 꼬리를 자른다
        p = p[dist <= np.percentile(dist, 60) + 0.35]
        med = np.median(p[:, :2], 0)
        mad = np.median(np.abs(p[:, :2] - med), 0) + 0.05
        p = p[(np.abs(p[:, :2] - med) < 4 * mad).all(1)]
        if len(p) < 30:
            continue
        dets.append({"type": typ, "g": GROUP[typ], "pts": p, "box": _box_of(p), "img": i})
    objs = []
    for dd in sorted(dets, key=lambda q: -len(q["pts"])):
        for o in objs:
            if o["g"] != dd["g"]:
                continue
            iou, cover = iou2(o["box"], dd["box"])
            if iou > 0.1 or cover > 0.3:                              # 사진마다 일부만 보이므로 조금만 겹쳐도 같은 물건
                o["pts"] = np.vstack([o["pts"], dd["pts"]])
                o["types"].append(dd["type"])
                o["box"] = _box_of(o["pts"])
                break
        else:
            objs.append({"g": dd["g"], "pts": dd["pts"], "types": [dd["type"]], "box": dd["box"]})
    out = []
    for o in objs:
        b = o["box"]
        t = max(set(o["types"]), key=o["types"].count)
        out.append({"x": b["x"], "y": b["y"], "w": b["w"], "d": b["d"], "type": t, "npts": len(o["pts"])})
    return out


def vote(geo, ai):
    """3D 덩어리마다 겹친 AI 물건들이 종류를 투표(점 수 × 겹친 비율). 투표가 없으면 other."""
    out = []
    for g in geo:
        votes = {}
        for a in ai:
            _, cover = iou2({"x": g["x"], "y": g["y"], "w": g["w"], "d": g["d"]}, a)
            if cover > 0.25:
                votes[a["type"]] = votes.get(a["type"], 0) + a["npts"] * cover
        out.append(dict(g, type=max(votes, key=votes.get) if votes else "other"))
    return out


def drop_unnamed_structure(objs, ceil):
    """AI 물건과 하나도 안 겹친(other) 덩어리 중 가구가 아닐 것을 뺀다.
    앱에서 합성 원룸을 돌려 보니 '기타'가 8개 나왔는데, 대부분 천장까지 닿는 덩어리(문 양옆 벽을 윤곽이 넘어가서 안쪽 덩어리로 잡음),
    18 cm 높이 얇은 조각, 손바닥만 한 조각이었다. 이름 있는 가구는 건드리지 않는다(옷장은 천장까지 닿아도 이름이 붙는다)."""
    keep = []
    for o in objs:
        if o["type"] == "other":
            h = float(o.get("h", 0.5))
            if h >= ceil - 0.25 or h < 0.25 or o["w"] * o["d"] < 0.08:
                continue
        keep.append(o)
    return keep


def name_objects(res, image_dir, paths):
    """→ (이름 붙은 덩어리 목록, 알림 문장 또는 None)."""
    geo = res["objs"]
    if not geo:
        return [dict(g, type="other") for g in geo], None
    det = detect_all(paths)
    if det is None:
        return [dict(g, type="other") for g in geo], "AI 키가 없어 가구 이름은 '기타'로 두었어요. 방 맞추기에서 종류를 골라 주세요."
    masks = masks_for(image_dir, det)
    ai = fuse(res, masks, [p.name for p in paths])
    return drop_unnamed_structure(vote(geo, ai), float(res["ceil"])), None
