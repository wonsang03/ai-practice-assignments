"""HorizonNet 가중치 파일의 위치와 검증 (모델을 불러오지 않고 파일만 확인한다).

Created: 2026-11-27

app.py(/api/health), layout.py(모델 불러오기), download_weights.py가 함께 쓴다.
"""
import hashlib
import threading
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parent / "models"
WEIGHTS_FILENAME = "resnet50_rnn__zind.pth"
WEIGHTS_PATH = MODELS_DIR / WEIGHTS_FILENAME
WEIGHTS_SIZE = 134_597_650
WEIGHTS_SHA256 = "b9607cea9c8fa447592bf8e6de511d9359dbd942ebc3996809f81f31b5282c8b"
# Zillow Indoor(ZInD)로 학습한 HorizonNet 가중치. 받으면 ZInD 데이터셋 이용 조건에 동의하는 것이다.
WEIGHTS_URL = "https://huggingface.co/sunset1995/HorizonNet/resolve/main/" + WEIGHTS_FILENAME

MSG_MISSING = ("방 모서리 AI 모델 파일이 없습니다. Project/server 폴더에서 python download_weights.py를 실행해 "
               "모델을 받은 뒤 서버를 다시 켜 주세요. (그동안은 파노라마에서 모서리를 직접 찍을 수 있어요)")
MSG_INVALID = ("방 모서리 AI 모델 파일이 손상되었거나 다른 파일입니다. Project/server/models/" + WEIGHTS_FILENAME +
               "을 지우고 python download_weights.py로 다시 받은 뒤 서버를 다시 켜 주세요.")

_hash_cache = {}
_hash_lock = threading.Lock()


def sha256_file(path, chunk_size=1 << 20):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(chunk_size), b""):
            h.update(chunk)
    return h.hexdigest()


def check_weights(path=None):
    """(쓸 수 있는지, 안 될 때 사용자에게 보여 줄 한국어 문장)을 돌려준다.

    sha256 결과는 (경로, 크기, 수정 시각)별로 기억해 두므로 /api/health를 자주 불러도 처음 한 번만 계산한다.
    """
    path = Path(path or WEIGHTS_PATH)
    try:
        st = path.stat()
    except OSError:
        return False, MSG_MISSING
    if not path.is_file():
        return False, MSG_MISSING
    if st.st_size != WEIGHTS_SIZE:
        return False, MSG_INVALID
    key = (str(path), st.st_size, st.st_mtime_ns)
    with _hash_lock:
        ok = _hash_cache.get(key)
        if ok is None:
            try:
                ok = sha256_file(path) == WEIGHTS_SHA256
            except OSError:
                return False, MSG_MISSING
            _hash_cache[key] = ok
    return (True, None) if ok else (False, MSG_INVALID)
