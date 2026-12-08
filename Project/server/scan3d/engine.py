"""VGGT-1B로 사진 여러 장 → 점 지도·카메라. Created: 2026-12-08

- GPU(8 GB 시험): 몸통(aggregator)만 bf16으로 올려 약 5 GB, 15장 8초. 머리는 float32라야 점 지도가 깨지지 않는다.
- 16장을 넘기면 GPU 메모리가 넘쳐 공유 메모리로 넘어가 10배 느려진다 → 받는 쪽(routes)에서 16장으로 막는다.
- `set_per_process_memory_fraction(0.92)`: 넘치면 멈춘 듯 느려지는 대신 차라리 메모리 오류를 내게 한다.
- GPU가 없으면 CPU float32(느림 — 몇 분). 결과는 같다.
"""
import threading
from pathlib import Path

import numpy as np

from . import device

MODEL_ID = "facebook/VGGT-1B"
_model = None
_lock = threading.Lock()


def ready():
    """가중치가 이미 올라가 있나(아니면 첫 작업이 2~3분 더 걸린다 — 진행 문구에 쓴다)."""
    return _model is not None


def model():
    """처음 부를 때 가중치를 불러온다(처음 한 번은 Hugging Face에서 약 5 GB 내려받음)."""
    global _model
    with _lock:
        if _model is None:
            import torch
            from vggt.models.vggt import VGGT
            dev = device()
            m = VGGT.from_pretrained(MODEL_ID).eval()
            m.track_head = None                               # 점 추적 머리는 쓰지 않는다(메모리 절약)
            if dev == "cuda":
                torch.cuda.set_per_process_memory_fraction(0.92)
                m.aggregator = m.aggregator.to(torch.bfloat16)
            else:
                torch.set_num_threads(max(1, (__import__("os").cpu_count() or 2)))
            _model = m.to(dev)
    return _model


def run(paths, out):
    """사진 경로들 → npz(depth·conf·extr·intr·wp·wpc·images·names). layout3d.analyze가 읽는다."""
    import torch
    from vggt.utils.load_fn import load_and_preprocess_images
    from vggt.utils.pose_enc import pose_encoding_to_extri_intri
    m = model()
    dev = device()
    imgs = load_and_preprocess_images([str(p) for p in paths], mode="crop").to(dev)
    with torch.no_grad():
        if dev == "cuda":
            with torch.autocast("cuda", dtype=torch.bfloat16):
                pred = m(imgs)
        else:
            pred = m(imgs)
    extr, intr = pose_encoding_to_extri_intri(pred["pose_enc"].float(), imgs.shape[-2:])
    f = lambda t: t.float().cpu().numpy()  # noqa: E731
    np.savez_compressed(out, depth=f(pred["depth"][0, ..., 0]), conf=f(pred["depth_conf"][0]), extr=f(extr[0]), intr=f(intr[0]),
                        wp=f(pred["world_points"][0]), wpc=f(pred["world_points_conf"][0]),
                        images=(imgs.permute(0, 2, 3, 1).cpu().numpy() * 255).astype(np.uint8),
                        names=np.array([Path(p).name for p in paths]))
    del pred, imgs
    free()


def free():
    try:
        import torch
        if torch.cuda.is_available():
            torch.cuda.empty_cache()
    except Exception:
        pass
