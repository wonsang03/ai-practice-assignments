"""360° 파노라마에서 방 모서리를 찾는다 — HorizonNet(Zillow Indoor 학습 가중치).

Created: 2026-11-27

HorizonNet inference.py의 inference()와 같은 전처리·후처리를 쓴다.
- 전처리: RGB → 1024×512 BICUBIC 리사이즈 → /255, CPU, 테스트 증강(flip·rotate) 없음
- 후처리: z0 = 50, np_refine_by_fix_z, 벽-벽 경계 봉우리(find_N_peaks) → gen_ww(같은 tol), infer_coory
  cuboid=True면 봉우리 4개(직육면체 방)로 고정한다.

좌표: HorizonNet의 cor_id는 '픽셀 인덱스 ÷ 크기'(픽셀 중심 +0.5 없음)이고, 픽셀 인덱스 기준은
post_proc.np_coorx2u(coorx) = ((coorx + 0.5)/W − 0.5)·2π 이다. DESIGN 2장의 u = (x + 0.5)/W 와 θ 식이
같으므로, 정확한 변환은 u = cor_id_x + 0.5/W, v = cor_id_y + 0.5/H 이다(geometry.pixel_to_uv).

모델은 처음 쓸 때 한 번만 불러와 모듈 안에 둔다(스레드 안전).
"""
import importlib.util
import logging
import threading
import time

import numpy as np
from PIL import Image

import geometry
import weights

log = logging.getLogger(__name__)

MODEL_NAME = "horizonnet-zind"
NET_W, NET_H = 1024, 512

MSG_NO_TORCH = "PyTorch(torch, torchvision)가 설치되어 있지 않습니다. pip install -r requirements.txt 후 서버를 다시 켜 주세요."
MSG_FAILED = ("이 사진에서 방 모서리를 찾지 못했습니다. 방 한가운데에서 수평으로 찍은 360° 사진인지 확인하거나, "
              "파노라마에서 모서리를 직접 찍어 주세요.")
MSG_FAILED_CUBOID = ("직육면체(모서리 4개) 방으로 맞추지 못했습니다. ㄱ자 방처럼 모양이 복잡하면 cuboid 없이 다시 시도하거나, "
                     "파노라마에서 모서리를 직접 찍어 주세요.")


class LayoutError(Exception):
    """사용자에게 그대로 보여 줘도 되는 오류. status는 HTTP 상태 코드."""
    status = 500


class LayoutUnavailable(LayoutError):
    """모델 파일·라이브러리가 없어 지금은 쓸 수 없다."""
    status = 503


class LayoutFailed(LayoutError):
    """모델은 돌았지만 이 사진에서 모서리를 만들지 못했다."""
    status = 422


_net = None
_load_lock = threading.Lock()   # 모델을 한 번만 불러오게
_infer_lock = threading.Lock()  # CPU 추론은 한 번에 하나씩(동시에 돌려도 빨라지지 않고 메모리만 는다)


def _torch_installed():
    return all(importlib.util.find_spec(m) is not None for m in ("torch", "torchvision"))


def availability():
    """모델을 불러오지 않고 쓸 수 있는지만 본다. (쓸 수 있는지, 안 될 때 한국어 안내)"""
    if _net is not None:
        return True, None
    if not _torch_installed():
        return False, MSG_NO_TORCH
    return weights.check_weights()


def is_loaded():
    return _net is not None


def get_model():
    """HorizonNet을 불러온다(처음 한 번). 실패하면 LayoutUnavailable."""
    global _net
    if _net is not None:
        return _net
    with _load_lock:
        if _net is not None:
            return _net
        path = weights.WEIGHTS_PATH
        if not path.is_file():
            raise LayoutUnavailable(weights.MSG_MISSING)
        try:
            from horizonnet.misc import utils
            from horizonnet.model import HorizonNet
        except ImportError:
            raise LayoutUnavailable(MSG_NO_TORCH) from None
        t0 = time.perf_counter()
        try:
            # load_trained_model이 sha256을 먼저 확인한 뒤에만 torch.load(weights_only=False)를 한다.
            net = utils.load_trained_model(HorizonNet, str(path), weights.WEIGHTS_SHA256)
        except utils.CheckpointHashError:
            log.error("weights sha256 mismatch: %s", path)
            raise LayoutUnavailable(weights.MSG_INVALID) from None
        except Exception:
            log.exception("failed to load weights: %s", path)
            raise LayoutUnavailable(weights.MSG_INVALID) from None
        net.eval()
        _net = net
        log.info("HorizonNet loaded (backbone=%s, rnn=%s) in %.1fs",
                 net.backbone, net.use_rnn, time.perf_counter() - t0)
    return _net


# 앱이 이어 붙일 때 사진이 없는 곳을 칠하는 색(web/js/stitch.js stitchRows의 fill). 밝기 통계에서 뺀다.
FILL_RGB = np.array([40, 40, 42], dtype=np.float32)


def normalize_brightness(pil_image):
    """어두운 사진을 밝게 편다. 밝은 사진은 그대로 돌려준다.

    2026-11-28 실제 기숙사 사진(평균 밝기 46/255)에서 HorizonNet이 천장 높이를 4.15 m로 잡았는데,
    밝게 편 같은 사진에서는 2.5 m 안팎으로 돌아왔다. 학습 사진(ZInD)은 밝게 찍힌 집 사진이라
    어두운 입력에서 경계를 잘 못 찾는다. 사진이 없는 칸(앱의 회색)은 통계에서만 뺀다.
    """
    img = pil_image if pil_image.mode == "RGB" else pil_image.convert("RGB")
    a = np.asarray(img, dtype=np.float32)
    lum = a.mean(axis=2)
    covered = np.abs(a - FILL_RGB).max(axis=2) > 4
    vals = lum[covered]
    if vals.size < 1000:
        return img
    p99, med = float(np.percentile(vals, 99)), float(np.median(vals))
    if p99 >= 200 and med >= 90:   # 충분히 밝다(합성 예시·보통 사진은 바뀌지 않게)
        return img
    gain = min(3.0, 235.0 / max(p99, 1.0))
    b = np.clip(a * gain, 0, 255)
    med2 = min(254.0, med * gain)
    if med2 < 100:                 # 밝게 해도 가운데 밝기가 낮으면 어두운 쪽을 더 들어 올린다(감마)
        gamma = float(np.clip(np.log(100 / 255) / np.log(max(med2, 1.0) / 255), 0.6, 1.0))
        b = 255 * (b / 255) ** gamma
    return Image.fromarray((b + 0.5).astype(np.uint8), "RGB")


def preprocess(pil_image, normalize=True):
    """PIL 이미지 → [1, 3, 512, 1024] float 텐서 (HorizonNet inference.py와 같은 방식 + 어두운 사진 밝히기)."""
    import torch

    img = pil_image if pil_image.mode == "RGB" else pil_image.convert("RGB")
    if normalize:
        img = normalize_brightness(img)
    if img.size != (NET_W, NET_H):
        img = img.resize((NET_W, NET_H), Image.Resampling.BICUBIC)
    arr = np.asarray(img).transpose(2, 0, 1) / 255  # 원본: torch.FloatTensor([img_ori / 255])
    return torch.from_numpy(arr.astype(np.float32))[None]


def cor_id_to_corners(cor_id, width=NET_W, height=NET_H):
    """HorizonNet cor_id(행 2j = 천장, 2j+1 = 바닥, 값 = 픽셀 인덱스 ÷ 크기) → DESIGN 형식, u 오름차순."""
    cor_id = np.asarray(cor_id, dtype=np.float64)
    if cor_id.ndim != 2 or cor_id.shape[1] != 2 or len(cor_id) % 2:
        raise ValueError("cor_id must be (2N, 2)")
    px = cor_id * np.array([width, height], dtype=np.float64)  # 픽셀 인덱스로 되돌린다
    u, v_ceil = geometry.pixel_to_uv(px[0::2, 0], px[0::2, 1], width, height)
    _, v_floor = geometry.pixel_to_uv(px[1::2, 0], px[1::2, 1], width, height)
    corners = [
        {"u": round(float(a), 5), "vFloor": round(float(f), 5), "vCeil": round(float(c), 5)}
        for a, f, c in zip(u, v_floor, v_ceil)
    ]
    return sorted(corners, key=lambda c: c["u"])


def camera_inside(corners):
    """바닥 다각형이 카메라(원점)를 품는지. DESIGN 4장: 카메라는 다각형 안에 있어야 한다.

    꼭짓점을 방위(u) 순서로 이은 다각형은, 이웃한 두 꼭짓점 사이의 방위 차이가 모두 180° 미만이면
    원점에 대해 별 모양(단순 다각형)이고 원점을 품는다. 하나라도 180° 이상이면 원점이 밖에 있다.
    """
    us = sorted(c["u"] for c in corners)
    if len(us) < 3:
        return False
    gaps = [b - a for a, b in zip(us, us[1:])] + [us[0] + 1.0 - us[-1]]
    return max(gaps) < 0.5


def _valid(corners, min_count):
    return len(corners) >= min_count and camera_inside(corners) and all(
        np.isfinite([c["u"], c["vFloor"], c["vCeil"]]).all() and c["vCeil"] < 0.5 < c["vFloor"] for c in corners)


def estimate_layout(pil_image, cuboid=False, normalize=True):
    """파노라마(PIL 이미지)에서 방 모서리를 찾는다.

    돌려주는 값: {"corners": [{"u", "vFloor", "vCeil"}], "model": "horizonnet-zind", "ms": 처리 시간}
    ms에는 처음 한 번의 모델 불러오기 시간은 넣지 않는다(전처리 + 추론 + 후처리).
    normalize=False는 비교 시험용(tests/eval_capture.py --no-normalize).
    """
    net = get_model()
    import torch
    from horizonnet import inference as hn

    t0 = time.perf_counter()
    x = preprocess(pil_image, normalize)
    with _infer_lock, torch.no_grad():
        y_bon, y_cor = hn.run_net(net, x, torch.device("cpu"))

    # 일반 모양이 실패하면(원본 후처리 오류·카메라가 다각형 밖) 원본처럼 직육면체로 다시 계산한다.
    # cuboid=True를 직접 요청했는데 실패하면 다른 모양으로 바꾸지 않고 422로 알린다(모서리 4개를 기대하므로).
    attempts = [True] if cuboid else [False, True]
    corners = None
    for force_cuboid in attempts:
        try:
            with np.errstate(divide="ignore", invalid="ignore"):
                cor_id, _, _ = hn.post_process(y_bon, y_cor, NET_H, NET_W, force_cuboid=force_cuboid)
            corners = cor_id_to_corners(cor_id)
        except Exception as e:  # 봉우리가 너무 적으면 원본 후처리가 assert·ValueError로 멈춘다
            log.warning("post-processing failed (cuboid=%s): %s", force_cuboid, type(e).__name__)
            corners = None
            continue
        if _valid(corners, 4 if force_cuboid else 3):
            break
        log.warning("post-processing gave invalid corners (cuboid=%s)", force_cuboid)
        corners = None
    if corners is None:
        raise LayoutFailed(MSG_FAILED_CUBOID if cuboid else MSG_FAILED)

    ms = int(round((time.perf_counter() - t0) * 1000))
    return {"corners": corners, "model": MODEL_NAME, "ms": ms}
