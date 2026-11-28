"""layout.py 테스트.

Created: 2026-11-27

- cor_id → DESIGN 좌표 변환: 항상 실행(torch 불필요)
- 실제 HorizonNet 실행: 시간이 걸리므로 BANGLOG_SKIP_MODEL=1이면 건너뛴다(가중치가 없어도 건너뜀)
- Project/web/samples/*.jpg + 같은 이름의 .json(정답)이 있으면 실제 모델 결과와 정답의 차이를 출력한다(정확도로 실패하지 않음)

실행: python -m unittest discover -s tests -v   (Project/server 폴더에서)
"""
import json
import math
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

SERVER = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVER))
import geometry  # noqa: E402
import layout  # noqa: E402
import weights  # noqa: E402

SAMPLES = SERVER.parent / "web" / "samples"
SKIP_MODEL = os.environ.get("BANGLOG_SKIP_MODEL", "").strip() not in ("", "0")


def _model_ready():
    return not SKIP_MODEL and layout.availability()[0]


def check_structure(test, result, min_corners=3):
    test.assertEqual(set(result), {"corners", "model", "ms"})
    test.assertEqual(result["model"], "horizonnet-zind")
    test.assertIsInstance(result["ms"], int)
    test.assertGreaterEqual(result["ms"], 0)
    cs = result["corners"]
    test.assertGreaterEqual(len(cs), min_corners)
    for c in cs:
        test.assertEqual(set(c), {"u", "vFloor", "vCeil"})
        for k in ("u", "vFloor", "vCeil"):
            test.assertIsInstance(c[k], float)
            test.assertTrue(math.isfinite(c[k]))
        test.assertTrue(0.0 <= c["u"] < 1.0)
        test.assertTrue(0.0 <= c["vCeil"] < 0.5 < c["vFloor"] <= 1.0)
    us = [c["u"] for c in cs]
    test.assertEqual(us, sorted(us), "corners must be sorted by u ascending")


class CorIdConversionTest(unittest.TestCase):
    def test_exact_half_pixel_shift_and_rows(self):
        # 픽셀 인덱스(HorizonNet 기준) — 행 2j = 천장, 2j+1 = 바닥, 일부러 u 순서를 섞어 둔다
        px = np.array([[700.25, 120.0], [700.25, 400.5],
                       [10.0, 100.0], [10.0, 420.0],
                       [1023.0, 90.0], [1023.0, 430.0]])
        cor_id = (px / np.array([1024, 512])).astype(np.float32)  # 원본 inference()와 같은 float32
        cs = layout.cor_id_to_corners(cor_id)
        self.assertEqual([round(c["u"] * 1024 - 0.5, 2) for c in cs], [10.0, 700.25, 1023.0])
        self.assertAlmostEqual(cs[0]["vCeil"], (100.0 + 0.5) / 512, places=5)
        self.assertAlmostEqual(cs[0]["vFloor"], (420.0 + 0.5) / 512, places=5)
        self.assertAlmostEqual(cs[1]["u"], (700.25 + 0.5) / 1024, places=5)

    def test_u_wraps_at_seam(self):
        # np_xy2coor는 coorx를 [−0.5, W−0.5]로 낸다 → u = 0 또는 1이 될 수 있으므로 [0,1)로 감싼다
        cor_id = np.array([[-0.5 / 1024, 0.2], [-0.5 / 1024, 0.8],
                           [1023.5 / 1024, 0.2], [1023.5 / 1024, 0.8]], np.float32)
        cs = layout.cor_id_to_corners(cor_id)
        for c in cs:
            self.assertTrue(0.0 <= c["u"] < 1.0)

    def test_bad_shape(self):
        with self.assertRaises(ValueError):
            layout.cor_id_to_corners(np.zeros((3, 2)))


class CameraInsideTest(unittest.TestCase):
    @staticmethod
    def cs(*us):
        return [{"u": u, "vFloor": 0.7, "vCeil": 0.3} for u in us]

    def test_inside(self):
        self.assertTrue(layout.camera_inside(self.cs(0.1, 0.4, 0.6, 0.9)))
        self.assertTrue(layout.camera_inside(self.cs(0.9, 0.1, 0.5)))        # 순서와 무관, 간격 0.4·0.4·이음매 0.2

    def test_outside_when_gap_reaches_half_turn(self):
        self.assertFalse(layout.camera_inside(self.cs(0.02, 0.11, 0.80, 0.92)))  # 0.11→0.80 간격 0.69
        self.assertFalse(layout.camera_inside(self.cs(0.6, 0.7, 0.8, 0.95)))     # 0.95→0.6 간격 0.65
        self.assertFalse(layout.camera_inside(self.cs(0.0, 0.25, 0.5)))       # 0.5→0.0 간격이 정확히 반 바퀴
        self.assertFalse(layout.camera_inside(self.cs(0.1, 0.6)))             # 꼭짓점 2개

    def test_matches_ground_truth_rooms(self):
        """DESIGN 규칙(카메라는 다각형 안)을 지키는 방의 정답 모서리는 통과해야 한다."""
        for room in ({"camera": {"height": 1.4}, "ceilingHeight": 2.5,
                      "corners": [[-1.1, 3.9], [1.4, 3.9], [1.4, 1.1], [3.9, 1.1], [3.9, -1.3], [-1.1, -1.3]]},
                     {"camera": {"height": 1.4}, "ceilingHeight": 2.4,
                      "corners": [[-1.6, 2.1], [1.7, 2.1], [1.7, -2.4], [-1.6, -2.4]]}):
            self.assertTrue(layout.camera_inside(geometry.room_corners_to_uv(room)))
        # 카메라가 방 밖(모든 꼭짓점이 뒤쪽)
        behind = {"camera": {"height": 1.4}, "ceilingHeight": 2.4,
                  "corners": [[-1.1, -7.0], [-1.1, -1.3], [4.0, -1.3], [4.0, -7.0]]}
        self.assertFalse(layout.camera_inside(geometry.room_corners_to_uv(behind)))


class BrightnessTest(unittest.TestCase):
    """어두운 사진 밝히기(2026-11-28 실제 기숙사 사진 대응). 밝은 사진·합성 예시는 그대로여야 한다."""

    def test_dark_gets_brighter_and_bright_unchanged(self):
        rng = np.random.default_rng(0)
        dark = Image.fromarray(rng.integers(10, 70, (64, 128, 3), dtype=np.uint8), "RGB")
        out = np.asarray(layout.normalize_brightness(dark), dtype=np.float32)
        self.assertGreater(out.mean(), np.asarray(dark, dtype=np.float32).mean() * 2)
        bright = Image.open(SAMPLES / "oneroom_a.jpg").convert("RGB").resize((256, 128))
        self.assertIs(layout.normalize_brightness(bright), bright)

    def test_fill_color_is_ignored_in_stats(self):
        # 위아래 회색 빈칸(40,40,42)이 넓어도 밝은 사진으로 본다
        a = np.full((64, 128, 3), 200, np.uint8)
        a[:24] = (40, 40, 42)
        a[40:] = (40, 40, 42)
        img = Image.fromarray(a, "RGB")
        self.assertIs(layout.normalize_brightness(img), img)


class WeightsCheckTest(unittest.TestCase):
    def test_missing_and_wrong_file(self):
        with tempfile.TemporaryDirectory() as d:
            missing = Path(d) / "nope.pth"
            self.assertEqual(weights.check_weights(missing), (False, weights.MSG_MISSING))
            wrong = Path(d) / "wrong.pth"
            wrong.write_bytes(b"x" * 100)
            self.assertEqual(weights.check_weights(wrong), (False, weights.MSG_INVALID))
            orig = weights.WEIGHTS_SIZE
            try:  # 크기는 맞지만 내용(sha256)이 다른 파일
                weights.WEIGHTS_SIZE = 100
                self.assertEqual(weights.check_weights(wrong), (False, weights.MSG_INVALID))
            finally:
                weights.WEIGHTS_SIZE = orig

    def test_loader_refuses_wrong_hash_before_unpickling(self):
        try:
            from horizonnet.misc import utils
            from horizonnet.model import HorizonNet
        except ImportError:
            self.skipTest("torch not installed")
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "evil.pth"
            p.write_bytes(b"not a checkpoint")  # torch.load까지 가면 다른 오류가 난다
            with self.assertRaises(utils.CheckpointHashError):
                utils.load_trained_model(HorizonNet, str(p), weights.WEIGHTS_SHA256)
            with self.assertRaises(ValueError):
                utils.load_trained_model(HorizonNet, str(p), "")


@unittest.skipUnless(_model_ready(), "model run skipped (BANGLOG_SKIP_MODEL=1 or weights unavailable)")
class RealModelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        t0 = time.perf_counter()
        layout.get_model()
        cls.load_s = time.perf_counter() - t0

    def test_random_image_structure(self):
        rng = np.random.default_rng(0)
        img = Image.fromarray(rng.integers(0, 256, (512, 1024, 3), dtype=np.uint8))
        result = layout.estimate_layout(img)
        check_structure(self, result)
        times = [layout.estimate_layout(img)["ms"] for _ in range(3)]
        print(f"\n  [layout] model load {self.load_s:.1f}s, CPU inference ms (1024x512 noise): "
              f"{result['ms']}, {times}", file=sys.stderr)

    def test_cuboid_gives_four(self):
        rng = np.random.default_rng(1)
        img = Image.fromarray(rng.integers(0, 256, (512, 1024, 3), dtype=np.uint8))
        result = layout.estimate_layout(img, cuboid=True)
        check_structure(self, result, min_corners=4)
        self.assertEqual(len(result["corners"]), 4)

    def test_other_size_and_mode(self):
        rng = np.random.default_rng(2)
        img = Image.fromarray(rng.integers(0, 256, (1024, 2048), dtype=np.uint8))  # 흑백(L) 2048×1024
        self.assertEqual(img.mode, "L")
        check_structure(self, layout.estimate_layout(img))


def _match_report(pred, gt, cam_h):
    """정답 모서리마다 u가 가장 가까운 예측 모서리와 비교한다. 각도 차이는 도(°)."""
    du, dvf, dvc = [], [], []
    for g in gt:
        best = min(pred, key=lambda p: abs((p["u"] - g["u"] + 0.5) % 1.0 - 0.5))
        du.append(abs((best["u"] - g["u"] + 0.5) % 1.0 - 0.5) * 360)
        dvf.append(abs(best["vFloor"] - g["vFloor"]) * 180)
        dvc.append(abs(best["vCeil"] - g["vCeil"]) * 180)
    return du, dvf, dvc


def _iou(pred, room):
    from shapely.geometry import Polygon
    h = float(room.get("camera", {}).get("height", 1.4))
    p = Polygon([geometry.floor_uv_to_xy(c["u"], c["vFloor"], h) for c in pred]).buffer(0)
    g = Polygon(room["corners"]).buffer(0)
    union = p.union(g).area
    return p.intersection(g).area / union if union > 0 else 0.0


def _sample_pairs():
    if not SAMPLES.is_dir():
        return []
    return [(j, j.with_suffix(".json")) for j in sorted(SAMPLES.glob("*.jpg")) if j.with_suffix(".json").is_file()]


@unittest.skipUnless(_model_ready(), "model run skipped (BANGLOG_SKIP_MODEL=1 or weights unavailable)")
class SampleAccuracyReport(unittest.TestCase):
    """정답이 있는 합성 샘플로 정확도를 '출력'만 한다(기준 미달이어도 실패하지 않음)."""

    def test_samples(self):
        pairs = _sample_pairs()
        if not pairs:
            self.skipTest(f"no samples with ground truth in {SAMPLES}")
        lines = []
        for jpg, js in pairs:
            room = json.loads(js.read_text(encoding="utf-8"))
            h = float(room.get("camera", {}).get("height", 1.4))
            gt = geometry.room_corners_to_uv(room)
            img = Image.open(jpg)
            img.load()
            for cuboid in (False, True):
                try:
                    res = layout.estimate_layout(img, cuboid=cuboid)
                except layout.LayoutFailed:  # 예: ㄱ자 방을 직육면체로 맞추라고 한 경우
                    lines.append(f"  {jpg.name} cuboid={int(cuboid)}: no valid layout (422)")
                    continue
                check_structure(self, res, min_corners=4 if cuboid else 3)
                self.assertTrue(layout.camera_inside(res["corners"]))
                du, dvf, dvc = _match_report(res["corners"], gt, h)
                ceil_est = float(np.median([geometry.ceiling_height(c["u"], c["vFloor"], c["vCeil"], h)
                                            for c in res["corners"]]))
                lines.append(
                    f"  {jpg.name} ({img.width}x{img.height}) cuboid={int(cuboid)}: corners pred {len(res['corners'])} / gt {len(gt)}, "
                    f"|du| mean {np.mean(du):.2f} max {np.max(du):.2f} deg, |dvFloor| mean {np.mean(dvf):.2f} deg, "
                    f"|dvCeil| mean {np.mean(dvc):.2f} deg, floor 2D IoU {_iou(res['corners'], room):.3f}, "
                    f"ceiling {ceil_est:.2f} m (gt {room['ceilingHeight']} m), {res['ms']} ms")
        print("\n  [layout vs ground truth]\n" + "\n".join(lines), file=sys.stderr)


if __name__ == "__main__":
    unittest.main()
