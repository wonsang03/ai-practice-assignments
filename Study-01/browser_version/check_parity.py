"""브라우저 버전(inference.js)이 파이썬 버전(common/)과 같은 결과를 내는지 검증한다.

Created: 2026-11-19
MNIST 테스트 이미지를 사용자가 그린 것처럼 280x280 흰 캔버스에 검은 글씨로 옮긴 뒤,
두 파이프라인에 똑같이 넣어 다음을 비교한다.
  - 전처리 결과(모델이 보는 28x28 이미지)가 픽셀 단위로 같은지
  - 예측한 숫자가 같은지, 클래스별 확률 차이가 얼마나 되는지
  - 두 버전의 정답률

가중치를 다시 학습·내보낸 뒤나 inference.js를 고친 뒤에 실행한다(Node.js 필요).

사용법 (Study-01 폴더에서):
    python browser_version/check_parity.py            # 기본 300장
    python browser_version/check_parity.py --count 1000
"""

from __future__ import annotations

import argparse
import base64
import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

PROJECT_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT_ROOT))

from common.model import load_model  # noqa: E402
from common.preprocess import predict_digit  # noqa: E402

CANVAS = 280
DATA_DIR = PROJECT_ROOT / "data"


def mnist_cases(count: int) -> list[tuple[Image.Image, int]]:
    """MNIST 테스트 숫자를 흰 캔버스의 검은 글씨 그림으로 바꾼다."""
    from torchvision import datasets

    test = datasets.MNIST(str(DATA_DIR), train=False, download=False)
    rng = np.random.default_rng(20261119)
    cases = []
    for index in rng.choice(len(test), size=count, replace=False):
        digit, label = test[int(index)]
        # 크기·위치를 조금씩 바꿔 실제로 그린 것처럼 만든다.
        size = int(rng.integers(150, 270))
        big = digit.resize((size, size), Image.BILINEAR)
        canvas = Image.new("L", (CANVAS, CANVAS), 0)
        canvas.paste(big, (int(rng.integers(0, CANVAS - size + 1)), int(rng.integers(0, CANVAS - size + 1))))
        cases.append((Image.eval(canvas, lambda v: 255 - v).convert("RGB"), int(label)))
    return cases


def stroke_cases() -> list[tuple[Image.Image, int]]:
    """브러시로 그은 선(가는 '1', 점, 가로로 긴 획)처럼 가로세로 비율이 극단적인 경우."""
    shapes = [
        (1, [(140, 40), (140, 240)]),
        (1, [(150, 60), (130, 230)]),
        (-1, [(60, 140), (220, 145)]),
        (-1, [(139, 139), (140, 140)]),
        (7, [(70, 60), (210, 60), (120, 240)]),
        (-1, [(10, 10), (30, 260)]),
    ]
    cases = []
    for label, points in shapes:
        img = Image.new("RGB", (CANVAS, CANVAS), "white")
        ImageDraw.Draw(img).line(points, fill="black", width=22, joint="curve")
        cases.append((img, label))
    return cases


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare browser (JS) and Python recognition pipelines.")
    parser.add_argument("--count", type=int, default=300, help="number of MNIST test images (default 300)")
    args = parser.parse_args()

    model = load_model()
    cases = mnist_cases(args.count) + stroke_cases()

    expected = []
    fixture = {"width": CANVAS, "height": CANVAS, "cases": []}
    for image, label in cases:
        digit, _, scores, processed = predict_digit(model, image)
        expected.append((label, digit, np.array(scores), np.asarray(processed, dtype=np.uint8)))
        gray = np.asarray(image.convert("L"), dtype=np.uint8)
        fixture["cases"].append({"gray": base64.b64encode(gray.tobytes()).decode("ascii")})

    with tempfile.TemporaryDirectory() as tmp:
        fixture_path = Path(tmp) / "fixture.json"
        fixture_path.write_text(json.dumps(fixture), encoding="utf-8")
        script = Path(__file__).resolve().parent / "check_parity.js"
        out = subprocess.run(["node", str(script), str(fixture_path)], capture_output=True, text=True, check=True)
    js = json.loads(out.stdout)

    same_pixels = same_digit = py_correct = js_correct = labelled = 0
    max_pixel_diff = 0
    max_score_diff = 0.0
    for (label, py_digit, py_scores, py_pixels), result in zip(expected, js):
        js_pixels = np.frombuffer(base64.b64decode(result["pixels"]), dtype=np.uint8).reshape(28, 28)
        diff = int(np.abs(js_pixels.astype(int) - py_pixels.astype(int)).max())
        max_pixel_diff = max(max_pixel_diff, diff)
        same_pixels += diff == 0
        same_digit += result["digit"] == py_digit
        max_score_diff = max(max_score_diff, float(np.abs(np.array(result["scores"]) - py_scores).max()))
        if label >= 0:
            labelled += 1
            py_correct += py_digit == label
            js_correct += result["digit"] == label

    n = len(expected)
    avg_ms = sum(r["ms"] for r in js) / n
    print(f"cases: {n} ({args.count} MNIST test images + {n - args.count} brush strokes)")
    print(f"28x28 input identical : {same_pixels}/{n}  (max pixel difference {max_pixel_diff})")
    print(f"same predicted digit  : {same_digit}/{n}")
    print(f"max score difference  : {max_score_diff:.4f} percentage points")
    print(f"accuracy  python {py_correct}/{labelled}  |  browser {js_correct}/{labelled}")
    print(f"browser time per image: {avg_ms:.1f} ms (Node)")
    if same_digit != n:
        sys.exit(1)


if __name__ == "__main__":
    main()
