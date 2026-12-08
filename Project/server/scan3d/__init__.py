"""사진 여러 장 → 3D(VGGT) → 방 배치도(banglog-room v1). 설계: Project/docs/superpowers/specs/2026-12-08-multiview-scan-design.md

Created: 2026-12-08

360° 짜깁기 + HorizonNet은 실제 기숙사·랩실에서 무너져서(짜깁기 오차, 가구로 꽉 찬 좁은 방), 보통 사진 12~16장을
다중 시점 3D 엔진(VGGT-1B)으로 한 좌표계에 올린 뒤 바닥·벽·가구 덩어리를 뽑는다. 실제 방 7곳(ARKitScenes)에서
방 윤곽 IoU 0.76~0.79, 카메라 위치 오차 약 10 cm(보고서 .venv3d/report/REPORT.md, git 제외).

무거운 모듈(torch·vggt·sam2)은 작업을 처리할 때 처음 불러온다. 서버는 이 패키지 없이도 360° 기능으로 뜬다.
"""
import importlib.util
import os
import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent.parent


def venv3d_dir():
    """3D용 가상환경 폴더. 그 환경의 파이썬으로 돌고 있으면 그 폴더, 아니면 예전 자리(server/.venv3d).
    2026-12-08: 압축을 깊은 폴더에 풀면 server/.venv3d 안 경로가 Windows 260자 제한을 넘어 PyTorch 설치가 실패해서,
    start.bat은 새 설치를 짧은 자리(%LOCALAPPDATA%\\BangLogScan\\venv3d)에 만든다. 이미 있는 server/.venv3d는 그대로 쓴다."""
    here = Path(sys.prefix)
    if here != Path(sys.base_prefix) and ((here / "setup-ok").exists() or here.name.endswith("venv3d")):
        return here
    return SERVER_DIR / ".venv3d"


VENV3D = venv3d_dir()

# 모델 가중치(VGGT 약 5 GB, SAM2.1-small)는 Hugging Face 캐시에 받는다. 3D용 가상환경 폴더 안에 두면 git에서 빠지고 한곳에 모인다.
os.environ.setdefault("HF_HOME", str(VENV3D / "hf"))
os.environ.setdefault("TORCH_HOME", str(VENV3D / "torch"))


def _cached(repo):
    snap = Path(os.environ["HF_HOME"]) / "hub" / ("models--" + repo.replace("/", "--")) / "snapshots"
    return snap.is_dir() and any(snap.iterdir())


# 두 모델을 다 받아 두었으면 켤 때마다 Hugging Face에 '새 버전 있나' 묻지 않는다(인터넷 없이도 켜지고, 켜는 시간이 준다)
if _cached("facebook/VGGT-1B") and _cached("facebook/sam2.1-hiera-small"):
    os.environ.setdefault("HF_HUB_OFFLINE", "1")

# 예전 시험 환경은 VGGT를 설치하지 않고 소스 폴더로 썼다(.venv3d/vggt-src). 있으면 그대로 쓴다.
_VGGT_SRC = VENV3D / "vggt-src"
if _VGGT_SRC.is_dir() and str(_VGGT_SRC) not in sys.path:
    sys.path.append(str(_VGGT_SRC))

MSG_NO_3D = ("사진 여러 장 3D 기능이 설치되지 않았어요. Project 폴더의 start.bat을 실행하면 필요한 것을 설치해요"
             "(NVIDIA 그래픽카드 권장, 처음 한 번 약 10 GB 내려받음).")

_device = None


def installed():
    """torch와 vggt가 설치돼 있는지(불러오지 않고 확인)."""
    return importlib.util.find_spec("torch") is not None and importlib.util.find_spec("vggt") is not None


def device():
    """'cuda' 또는 'cpu'(처음 한 번만 torch를 불러와 확인). 설치 안 됐으면 None."""
    global _device
    if _device is None and installed():
        try:
            import torch
            _device = "cuda" if torch.cuda.is_available() else "cpu"
        except Exception:
            _device = ""
    return _device or None


def availability():
    """(쓸 수 있나, 못 쓰면 다음에 할 일)."""
    if not installed():
        return False, MSG_NO_3D
    if not device():
        return False, "PyTorch를 불러오지 못했어요. start.bat을 다시 실행해 설치를 고쳐 주세요."
    return True, ""
