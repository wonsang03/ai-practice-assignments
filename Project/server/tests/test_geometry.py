"""좌표 변환 테스트 — DESIGN.md 2·3장과 HorizonNet 좌표가 정확히 맞는지 본다. (torch 불필요)

Created: 2026-11-27

실행: python -m unittest discover -s tests -v   (Project/server 폴더에서)
"""
import math
import sys
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import geometry  # noqa: E402
from horizonnet.misc import post_proc  # noqa: E402

W, H = 1024, 512


class PixelToUvTest(unittest.TestCase):
    def test_pixel_centers(self):
        u, v = geometry.pixel_to_uv(0, 0, W, H)
        self.assertAlmostEqual(float(u), 0.5 / W)
        self.assertAlmostEqual(float(v), 0.5 / H)
        u, v = geometry.pixel_to_uv(511.5, 255.5, W, H)  # 사진 정가운데 = θ 0, φ 0
        self.assertAlmostEqual(float(u), 0.5)
        self.assertAlmostEqual(float(v), 0.5)

    def test_wraps_u_and_clips_v(self):
        u, _ = geometry.pixel_to_uv(-0.5, 0, W, H)
        self.assertAlmostEqual(float(u), 0.0)
        u, _ = geometry.pixel_to_uv(W - 0.5, 0, W, H)  # 오른쪽 끝 = 왼쪽 끝
        self.assertAlmostEqual(float(u), 0.0)
        u, _ = geometry.pixel_to_uv(-10.5, 0, W, H)
        self.assertAlmostEqual(float(u), 1 - 10 / W)
        _, v = geometry.pixel_to_uv(0, H + 5, W, H)
        self.assertEqual(float(v), 1.0)

    def test_same_angles_as_horizonnet(self):
        """DESIGN θ = (u−0.5)·2π, φ = (0.5−v)·π 가 HorizonNet np_coorx2u·np_coory2v와 같다."""
        rng = np.random.default_rng(1)
        x = rng.uniform(0, W - 1, 200)
        y = rng.uniform(0, H - 1, 200)
        u, v = geometry.pixel_to_uv(x, y, W, H)
        theta, phi = geometry.uv_to_angles(u, v)
        theta_hn = post_proc.np_coorx2u(x, W)
        # HorizonNet θ는 [−π, π), 감싼 u에서 나온 θ도 같은 범위
        np.testing.assert_allclose(theta, theta_hn, atol=1e-12)
        np.testing.assert_allclose(phi, post_proc.np_coory2v(y, H), atol=1e-12)


class WorldTest(unittest.TestCase):
    def test_world_to_uv_known_points(self):
        h = 1.4
        u, v = geometry.world_to_uv(0, 2, 0, h)       # 바로 앞 바닥
        self.assertAlmostEqual(u, 0.5)
        self.assertAlmostEqual(v, 0.5 + math.atan2(h, 2) / math.pi)
        u, _ = geometry.world_to_uv(2, 0, 0, h)       # 오른쪽 = θ +90°
        self.assertAlmostEqual(u, 0.75)
        u, _ = geometry.world_to_uv(-2, 0, 0, h)      # 왼쪽 = θ −90°
        self.assertAlmostEqual(u, 0.25)
        u, _ = geometry.world_to_uv(0, -2, 0, h)      # 뒤 = 이음매
        self.assertAlmostEqual(u % 1.0, 0.0)
        _, v = geometry.world_to_uv(1, 1, h, h)       # 카메라 높이 = 지평선
        self.assertAlmostEqual(v, 0.5)

    def test_matches_horizonnet_floor_plane(self):
        """DESIGN 세계 좌표 (x, y, z)가 HorizonNet np_xy2coor(평면 좌표 (x+W/2−.5, −y+H/2−.5), z−h)와 같은 (u, v)."""
        rng = np.random.default_rng(2)
        h = 1.4
        for _ in range(100):
            x, y = rng.uniform(-5, 5, 2)
            z = rng.choice([0.0, rng.uniform(2.2, 3.0)])  # 바닥 또는 천장
            hn_xy = np.array([[x + W / 2 - 0.5, -y + H / 2 - 0.5]])
            coor = post_proc.np_xy2coor(hn_xy, z=z - h)
            u_hn, v_hn = geometry.pixel_to_uv(coor[0, 0], coor[0, 1], W, H)
            u, v = geometry.world_to_uv(x, y, z, h)
            du = abs((float(u_hn) - u + 0.5) % 1.0 - 0.5)
            self.assertLess(du, 1e-9)
            self.assertAlmostEqual(float(v_hn), v, places=9)

    def test_floor_roundtrip_and_ceiling_height(self):
        h = 1.4
        for x, y in [(1.7, 2.1), (-1.6, -2.4), (0.3, -0.5), (-3.0, 0.2)]:
            u, vf = geometry.world_to_uv(x, y, 0, h)
            _, vc = geometry.world_to_uv(x, y, 2.4, h)
            px, py = geometry.floor_uv_to_xy(u, vf, h)
            self.assertAlmostEqual(px, x, places=9)
            self.assertAlmostEqual(py, y, places=9)
            self.assertAlmostEqual(geometry.ceiling_height(u, vf, vc, h), 2.4, places=9)
        with self.assertRaises(ValueError):
            geometry.floor_uv_to_xy(0.5, 0.4, h)  # 지평선 위

    def test_room_corners_to_uv_sorted(self):
        room = {"camera": {"height": 1.4}, "ceilingHeight": 2.4,
                "corners": [[-1.6, 2.1], [1.7, 2.1], [1.7, -2.4], [-1.6, -2.4]]}
        cs = geometry.room_corners_to_uv(room)
        self.assertEqual(len(cs), 4)
        self.assertEqual([c["u"] for c in cs], sorted(c["u"] for c in cs))
        for c in cs:
            self.assertLess(c["vCeil"], 0.5)
            self.assertGreater(c["vFloor"], 0.5)
        # 시계 방향(θ가 커지는 순서) 꼭짓점은 u 순서와 같다(이음매에서 한 번 돈다)
        us = [geometry.world_to_uv(x, y, 0, 1.4)[0] for x, y in room["corners"]]
        self.assertEqual(sorted(us), [c["u"] for c in cs])


if __name__ == "__main__":
    unittest.main()
