# -*- coding: utf-8 -*-
"""start.bat이 부르는 처음 한 번 설치 도우미. 3D용 가상환경(새 설치는 %LOCALAPPDATA%\\BangLogScan\\venv3d, 예전 설치는 server/.venv3d)의 파이썬으로 돈다.

Created: 2026-12-08

  python setup_3d.py           필요한 것을 차례로 설치(이미 된 단계는 건너뜀)
  python setup_3d.py --check   설치가 끝났는지만 확인(끝났으면 0) — start.bat이 켤 때마다 부른다

순서: PyTorch(그래픽카드에 맞춰) → 패키지(requirements-3d.txt) → VGGT·SAM2 코드(고정 커밋) → 모델 가중치 → .env.
다운로드한 저장소를 바로 실행하는 사람이 명령을 몰라도 되게 하려고 만들었다. 배치 파일로 쓰면 오류 처리·한국어 안내가 어려워서
배치 파일(start.bat)은 파이썬을 찾고 가상환경을 만드는 데까지만 하고, 나머지는 여기서 한다.
"""
import importlib.util
import os
import shutil
import subprocess
import sys
from pathlib import Path

SETUP_VERSION = "1"            # 설치 단계를 바꾸면 올린다 → 다음 start.bat에서 다시 확인·설치
SERVER = Path(__file__).resolve().parent
# 이 스크립트를 돌리는 가상환경 = 설치할 곳(scan3d.venv3d_dir와 같은 규칙. 무거운 import 없이 쓰려고 그대로 옮겨 둠)
_here = Path(sys.prefix)
VENV = _here if _here != Path(sys.base_prefix) and ((_here / "setup-ok").exists() or _here.name.endswith("venv3d")) else SERVER / ".venv3d"
MARK = VENV / "setup-ok"
VGGT_ZIP = "https://github.com/facebookresearch/vggt/archive/a288dd0f14786c93483e45524328726ab7b1b4ce.zip"
SAM2_ZIP = "https://github.com/facebookresearch/sam2/archive/2b90b9f5ceec907a1c18123530e92e794ad901a4.zip"

# 가중치는 3D 가상환경 폴더 안에 받는다(scan3d/__init__.py와 같은 곳 — git에서 빠지고 지울 때 한 번에 지워진다)
os.environ.setdefault("HF_HOME", str(VENV / "hf"))
os.environ.setdefault("TORCH_HOME", str(VENV / "torch"))


def say(msg):
    print(msg, flush=True)


def pip(*args, env=None):
    subprocess.check_call([sys.executable, "-m", "pip", "install", "--disable-pip-version-check", *args], env=env)


def has_module(name):
    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ValueError):
        return False


def has_nvidia():
    exe = shutil.which("nvidia-smi")
    return bool(exe) and subprocess.run([exe], capture_output=True).returncode == 0


def step_torch():
    if has_module("torch") and has_module("torchvision"):
        say("  PyTorch: 이미 있음")
        return
    if has_nvidia():
        say("  NVIDIA 그래픽카드가 있어요 → CUDA 12.8용 PyTorch를 받아요(약 3 GB).")
        pip("torch", "torchvision", "--index-url", "https://download.pytorch.org/whl/cu128")
    else:
        say("  NVIDIA 그래픽카드가 없어요 → CPU용 PyTorch를 받아요. 사진 여러 장 처리가 GPU보다 훨씬 느려요(몇 분).")
        pip("torch", "torchvision", "--index-url", "https://download.pytorch.org/whl/cpu")


def step_packages():
    pip("setuptools", "wheel")                       # SAM2를 빌드 격리 없이 설치할 때 필요
    pip("-r", str(SERVER / "requirements-3d.txt"))


def step_code():
    src = VENV / "vggt-src"                          # 예전 시험 환경(소스 폴더)도 인정
    if src.is_dir():
        sys.path.append(str(src))
    if has_module("vggt.models.vggt"):
        say("  VGGT 코드: 이미 있음")
    else:
        say("  VGGT 코드(Meta, 고정 커밋)를 설치해요.")
        pip("--no-deps", VGGT_ZIP)
    if has_module("sam2"):
        say("  SAM2 코드: 이미 있음")
    else:
        say("  SAM2 코드(Meta, 고정 커밋)를 설치해요. CUDA 확장은 빌드하지 않아요(없어도 돈다).")
        pip("--no-deps", "--no-build-isolation", SAM2_ZIP, env=dict(os.environ, SAM2_BUILD_CUDA="0"))


def step_weights():
    from huggingface_hub import hf_hub_download
    say("  VGGT-1B 가중치(약 7 GB, 처음 한 번). 비상업 이용 조건: https://huggingface.co/facebook/VGGT-1B")
    hf_hub_download("facebook/VGGT-1B", "config.json")
    hf_hub_download("facebook/VGGT-1B", "model.safetensors")
    say("  SAM2.1-small 가중치(약 180 MB, Apache-2.0)")
    hf_hub_download("facebook/sam2.1-hiera-small", "sam2.1_hiera_small.pt")
    sys.path.insert(0, str(SERVER))
    import weights
    if weights.check_weights(weights.WEIGHTS_PATH)[0]:
        say("  HorizonNet 가중치(360° 모서리 찾기): 이미 있음")
        return
    say("  HorizonNet 가중치(360° 모서리 찾기, 약 135 MB) — 이용 조건에 동의해야 받아요. 안 받아도 사진 여러 장은 돼요.")
    r = subprocess.run([sys.executable, str(SERVER / "download_weights.py")], cwd=str(SERVER))
    if r.returncode != 0:
        say("  → 받지 않았어요. 360° 사진의 'AI로 방 맞추기'만 꺼져요. 나중에 server/download_weights.py로 받을 수 있어요.")


def step_env():
    env, example = SERVER / ".env", SERVER / ".env.example"
    if env.exists() or not example.exists():
        return
    shutil.copyfile(example, env)
    say("  server/.env를 만들었어요. BAZE API 키를 넣으면 가구 이름(침대·책상…)을 AI가 붙여요.")
    say("  키가 없어도 방 윤곽·가구 덩어리·3D는 다 돼요(가구 이름만 '기타').")


def verify():
    out = subprocess.run([sys.executable, "-c",
                          "import sys; sys.path.insert(0, r'%s'); import scan3d; ok, msg = scan3d.availability(); "
                          "print(scan3d.device() if ok else msg); sys.exit(0 if ok else 1)" % SERVER],
                         capture_output=True, text=True, encoding="utf-8", errors="replace")
    return out.returncode == 0, (out.stdout or out.stderr).strip().splitlines()[-1:] or [""]


def main():
    if "--check" in sys.argv:
        ok = MARK.exists() and MARK.read_text(encoding="utf-8").strip() == SETUP_VERSION
        sys.exit(0 if ok else 1)
    steps = [("1/5 PyTorch", step_torch), ("2/5 패키지", step_packages), ("3/5 VGGT·SAM2 코드", step_code),
             ("4/5 모델 가중치", step_weights), ("5/5 설정 파일", step_env)]
    for name, fn in steps:
        say(f"\n== {name}")
        try:
            fn()
        except subprocess.CalledProcessError as e:
            say(f"\n[오류] '{name}' 설치 명령이 실패했어요(코드 {e.returncode}). 인터넷 연결을 확인하고 start.bat을 다시 실행해 주세요.")
            sys.exit(1)
        except Exception as e:   # 내려받기 끊김 등 — 다시 실행하면 받은 데까지 이어서 한다
            say(f"\n[오류] '{name}' 중 문제가 생겼어요: {type(e).__name__}: {e}\n인터넷 연결을 확인하고 start.bat을 다시 실행해 주세요.")
            sys.exit(1)
    ok, line = verify()
    if not ok:
        say(f"\n[오류] 설치는 끝났는데 3D 엔진을 불러오지 못했어요: {line[0]}")
        sys.exit(1)
    MARK.write_text(SETUP_VERSION, encoding="utf-8")
    say(f"\n설치 끝: 사진 여러 장 3D를 {'GPU(CUDA)' if line[0] == 'cuda' else 'CPU'}로 써요.")


if __name__ == "__main__":
    main()
