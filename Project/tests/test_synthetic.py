# -*- coding: utf-8 -*-
# Created: 2026-11-27
"""합성 방 생성기(tools/make_synthetic.py)를 DESIGN.md 식으로 따로 계산한 기하와 맞춰 본다.

생성기의 라벨 버퍼(픽셀마다 바닥/천장/벽 i/문/창/가구 j)를 쓰고, 비교 대상은 이 파일에서
DESIGN §2·§3·§4·§6 식을 직접 다시 구현한 것(생성기 함수를 빌리지 않음)이다.

실행(Project 폴더에서):  python -m unittest tests.test_synthetic -v
           또는        python tests/test_synthetic.py
"""
import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

PROJECT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PROJECT / "tools"))
import make_synthetic as ms  # noqa: E402

W, H = 1024, 512  # 테스트용으로 줄인 등장방형 해상도
TWO_PI = 2 * math.pi


# ═════════════ DESIGN 식(테스트 쪽 독립 구현) ═════════════
def design_dir(theta, phi):
    """§2: d = (cos φ sin θ, cos φ cos θ, sin φ)."""
    return np.array([math.cos(phi) * math.sin(theta), math.cos(phi) * math.cos(theta), math.sin(phi)])


def design_pixel_of_point(x, y, z, h_cam, width=W, height=H):
    """§3 점 → (u, v), §2 u = (x + 0.5)/W 를 거꾸로 → 픽셀 좌표(소수, 픽셀 가운데가 정수)."""
    theta = math.atan2(x, y)
    phi = math.atan2(z - h_cam, math.hypot(x, y))
    u = theta / TWO_PI + 0.5
    v = 0.5 - phi / math.pi
    return u * width - 0.5, v * height - 0.5


def design_pixel_dir(col, row, width=W, height=H):
    """§2: 픽셀 가운데 (col, row)의 방향."""
    u = (col + 0.5) / width
    v = (row + 0.5) / height
    return design_dir((u - 0.5) * TWO_PI, (0.5 - v) * math.pi)


def design_dir_to_pixel(d, width=W, height=H):
    """방향 → 가장 가까운 등장방형 픽셀 (col, row)."""
    theta = math.atan2(d[0], d[1])
    phi = math.atan2(d[2], math.hypot(d[0], d[1]))
    u = theta / TWO_PI + 0.5
    v = 0.5 - phi / math.pi
    col = int(math.floor(u * width)) % width  # round(u·W − 0.5)
    row = min(height - 1, max(0, int(math.floor(v * height))))
    return col, row


def design_shot_ray(yaw, pitch, roll, hfov_deg, width, height, px, py):
    """§6: f = dir(yaw, pitch), r = normalize(f × z), up = r × f, roll(뒤에서 봐서 시계 방향) 적용."""
    f = design_dir(yaw, pitch)
    r = np.cross(f, [0.0, 0.0, 1.0])
    r /= np.linalg.norm(r)
    up = np.cross(r, f)
    r2 = r * math.cos(roll) - up * math.sin(roll)
    up2 = r * math.sin(roll) + up * math.cos(roll)
    F = (width / 2) / math.tan(math.radians(hfov_deg) / 2)
    ray = (px + 0.5 - width / 2) * r2 - (py + 0.5 - height / 2) * up2 + F * f
    return ray / np.linalg.norm(ray)


def design_furniture_axes(rot):
    """§4: rot은 위에서 보면 시계 방향 양수(yaw와 같은 방향).
    yaw 방향 벡터 (sin, cos)처럼 로컬 +y = (sin rot, cos rot), 로컬 +x는 그보다 시계 방향 90° = (cos rot, −sin rot)."""
    return (np.array([math.sin(rot + math.pi / 2), math.cos(rot + math.pi / 2)]),
            np.array([math.sin(rot), math.cos(rot)]))


def inside_polygon(px, py, corners):
    """짝홀 규칙(벡터)."""
    inside = np.zeros(px.shape, bool)
    n = len(corners)
    for i in range(n):
        (x1, y1), (x2, y2) = corners[i], corners[(i + 1) % n]
        if y1 == y2:
            continue
        cond = (y1 > py) != (y2 > py)
        xin = x1 + (py - y1) * (x2 - x1) / (y2 - y1)
        inside ^= cond & (px < xin)
    return inside


def nearest_wall(x, y, corners):
    n = len(corners)
    best, bi = 1e9, -1
    for i in range(n):
        a = np.array(corners[i], float)
        b = np.array(corners[(i + 1) % n], float)
        e = b - a
        s = min(1.0, max(0.0, float(np.dot([x, y] - a, e) / np.dot(e, e))))
        dist = float(np.hypot(*([x, y] - (a + s * e))))
        if dist < best:
            best, bi = dist, i
    return bi


def oracle(room, d, step=0.002, tmax=12.0):
    """광선을 2 mm씩 따라가며 처음 들어가는 것을 찾는 느리지만 단순한 판정(생성기와 독립).
    반환: ("floor"|"ceiling"|"wall"|"furniture", 번호)."""
    h = room["camera"]["height"]
    C = room["ceilingHeight"]
    s = np.arange(step, tmax, step)
    px, py, pz = s * d[0], s * d[1], h + s * d[2]
    hits = {}
    below = np.nonzero(pz < 0)[0]
    above = np.nonzero(pz > C)[0]
    outside = np.nonzero(~inside_polygon(px, py, room["corners"]))[0]
    if below.size:
        hits[("floor", -1)] = below[0]
    if above.size:
        hits[("ceiling", -1)] = above[0]
    if outside.size:
        k = outside[0]
        hits[("wall", nearest_wall(px[k], py[k], room["corners"]))] = k
    for j, f in enumerate(room["furniture"]):
        ex, ey = design_furniture_axes(f["rot"])
        rx, ry = px - f["x"], py - f["y"]
        inb = np.nonzero((np.abs(rx * ex[0] + ry * ex[1]) <= f["w"] / 2) & (np.abs(rx * ey[0] + ry * ey[1]) <= f["d"] / 2)
                         & (pz >= ms.furniture_z(f)) & (pz <= ms.furniture_z(f) + ms.solid_height(f)))[0]
        if inb.size:
            hits[("furniture", j)] = inb[0]
    return min(hits, key=hits.get)


def label_of(lab, col, row):
    """생성기 라벨을 oracle과 같은 꼴로."""
    k = int(lab["kind"][row, col])
    if k == ms.KIND_FURNITURE:
        return ("furniture", int(lab["furniture"][row, col]))
    if k == ms.KIND_FLOOR:
        return ("floor", -1)
    if k == ms.KIND_CEILING:
        return ("ceiling", -1)
    return ("wall", int(lab["wall"][row, col]))  # 벽·문·창은 벽 번호로


def code_map(lab):
    """비교용 정수 라벨: kind*1000 + (가구 번호 또는 벽 번호)."""
    k = lab["kind"].astype(np.int64)
    idx = np.where(k == ms.KIND_FURNITURE, lab["furniture"], np.maximum(lab["wall"], 0))
    return k * 1000 + idx


def load_rooms():
    return {name: json.loads(json.dumps(room)) for name, room in ms.ROOMS.items()}


# ═════════════ 테스트 ═════════════
class SyntheticGeometryTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rooms = load_rooms()
        cls.labels = {name: ms.equirect_labels(room, W, H) for name, room in cls.rooms.items()}

    def test_rooms_follow_design_section4(self):
        for name, room in self.rooms.items():
            with self.subTest(room=name):
                ms.validate_room(room)
                c = np.array(room["corners"], float)
                area = 0.5 * np.sum(c[:, 0] * np.roll(c[:, 1], -1) - np.roll(c[:, 0], -1) * c[:, 1])
                self.assertLess(area, 0, "위에서 봐서 시계 방향이면 넓이가 음수")
                th = np.arctan2(c[:, 0], c[:, 1])
                steps = np.mod(np.roll(th, -1) - th, TWO_PI)
                self.assertTrue(np.all(steps > 0) and abs(steps.sum() - TWO_PI) < 1e-9, "θ 증가 순서로 한 바퀴")
                self.assertEqual(room["pano"], {"width": 2048, "height": 1024, "source": "synthetic"})
        with self.assertRaises(ValueError):
            bad = json.loads(json.dumps(self.rooms["oneroom_a"]))
            bad["corners"] = bad["corners"][::-1]  # 반시계
            ms.validate_room(bad)

    # (a) 바닥·천장 모서리가 경계 위에 투영되는지
    def test_floor_corners_project_onto_floor_wall_boundary(self):
        for name, room in self.rooms.items():
            lab, h, n = self.labels[name], room["camera"]["height"], len(room["corners"])
            for i, (x, y) in enumerate(room["corners"]):
                with self.subTest(room=name, corner=i):
                    pxf, pyf = design_pixel_of_point(x, y, 0.0, h)
                    col = int(round(pxf)) % W
                    r0 = int(round(pyf))
                    self.assertEqual(lab["struct"][r0 + 2, col], ms.KIND_FLOOR, "모서리 2픽셀 아래는 바닥")
                    self.assertIn(lab["struct"][r0 - 2, col], (ms.KIND_WALL, ms.KIND_DOOR), "2픽셀 위는 벽")
                    self.assertIn(lab["struct_wall"][r0 - 2, col], ((i - 1) % n, i), "모서리를 이루는 두 벽 중 하나")
                    # 지평선에서 아래로 내려가며 처음 바닥이 되는 행이 투영 위치와 1픽셀 안
                    colv = lab["struct"][H // 2:, col]
                    first_floor = H // 2 + int(np.argmax(colv == ms.KIND_FLOOR))
                    self.assertTrue(-0.6 <= first_floor - pyf <= 1.6, f"경계 행 {first_floor} vs 투영 {pyf:.2f}")

    def test_ceiling_corners_project_onto_ceiling_wall_boundary(self):
        for name, room in self.rooms.items():
            lab, h, C, n = self.labels[name], room["camera"]["height"], room["ceilingHeight"], len(room["corners"])
            for i, (x, y) in enumerate(room["corners"]):
                with self.subTest(room=name, corner=i):
                    pxf, pyf = design_pixel_of_point(x, y, C, h)
                    col = int(round(pxf)) % W
                    r0 = int(round(pyf))
                    self.assertEqual(lab["struct"][r0 - 2, col], ms.KIND_CEILING, "2픽셀 위는 천장")
                    self.assertEqual(lab["struct"][r0 + 2, col], ms.KIND_WALL, "2픽셀 아래는 벽")
                    self.assertIn(lab["struct_wall"][r0 + 2, col], ((i - 1) % n, i))
                    colv = lab["struct"][:H // 2, col][::-1]
                    first_ceil = H // 2 - 1 - int(np.argmax(colv == ms.KIND_CEILING))
                    self.assertTrue(-0.6 <= pyf - first_ceil <= 1.6, f"경계 행 {first_ceil} vs 투영 {pyf:.2f}")

    def test_floor_pixels_match_section3_floor_formula(self):
        """§3: φ<0이면 r = h/tan(−φ). 바닥 라벨 픽셀의 실제 거리와 같아야 한다."""
        rng = np.random.default_rng(1)
        for name, room in self.rooms.items():
            lab, h = self.labels[name], room["camera"]["height"]
            rows, cols = np.nonzero(lab["struct"] == ms.KIND_FLOOR)
            pick = rng.choice(len(rows), 200, replace=False)
            for row, col in zip(rows[pick], cols[pick]):
                phi = (0.5 - (row + 0.5) / H) * math.pi
                r_formula = h / math.tan(-phi)
                r_render = lab["t_struct"][row, col] * math.cos(phi)
                self.assertAlmostEqual(r_render, r_formula, delta=1e-9 * max(1, r_formula), msg=name)

    # (b) 벽 가운데를 향한 지평선 픽셀은 그 벽
    def test_wall_midpoint_at_horizon_hits_that_wall(self):
        for name, room in self.rooms.items():
            lab, h, c = self.labels[name], room["camera"]["height"], room["corners"]
            for i in range(len(c)):
                with self.subTest(room=name, wall=i):
                    mx = (c[i][0] + c[(i + 1) % len(c)][0]) / 2
                    my = (c[i][1] + c[(i + 1) % len(c)][1]) / 2
                    pxf, pyf = design_pixel_of_point(mx, my, h, h)
                    col = int(round(pxf)) % W
                    self.assertAlmostEqual(pyf, H / 2 - 0.5)  # 지평선은 두 행 사이
                    for row in (H // 2 - 1, H // 2):
                        self.assertEqual(lab["struct_wall"][row, col], i)
                        dist = lab["t_struct"][row, col]
                        self.assertAlmostEqual(dist, math.hypot(mx, my), delta=0.03 * math.hypot(mx, my))

    # (c) 가구가 예상한 방향에 보이는지
    def test_furniture_visible_in_expected_direction(self):
        for name, room in self.rooms.items():
            lab, h = self.labels[name], room["camera"]["height"]
            for j, f in enumerate(room["furniture"]):
                with self.subTest(room=name, furniture=f["id"], type=f["type"]):
                    ex, ey = design_furniture_axes(f["rot"])
                    c = np.array([f["x"], f["y"]])
                    cands = []
                    # 2026-12-01: 벽걸이는 z0부터, 유리 샤워부스는 받침만 단단하다(ms.solid_height)
                    z0, hs = ms.furniture_z(f), ms.solid_height(f)
                    if z0 + hs < h - 0.05:
                        cands.append((c, z0 + hs - 0.02))  # 윗면 가운데
                    cands.append((c, z0 + hs / 2))
                    for sgn in (-1, 1):
                        cands.append((c + sgn * (f["d"] / 2 - 0.03) * ey, z0 + hs / 2))
                        cands.append((c + sgn * (f["w"] / 2 - 0.03) * ex, z0 + hs / 2))
                    seen = 0
                    for p2, z in cands:
                        pxf, pyf = design_pixel_of_point(p2[0], p2[1], z, h)
                        col, row = int(round(pxf)) % W, int(round(pyf))
                        expect = oracle(room, design_pixel_dir(col, row))
                        self.assertEqual(label_of(lab, col, row), expect, f"픽셀 ({col},{row})")
                        seen += expect == ("furniture", j)
                    self.assertGreater(seen, 0, "가구가 어느 방향에서도 안 보임")

    def test_rotation_convention_clockwise_from_above(self):
        """rot = +45°면 폭(로컬 x) 방향이 (cos, −sin) = 오른쪽 아래(−y 쪽)로 눕는다."""
        base = json.loads(json.dumps(ms.ROOMS["oneroom_a"]))
        base["corners"] = [[-3, 4], [3, 4], [3, -3], [-3, -3]]
        base["openings"] = []
        probe = (0.6, 1.4, 0.5)  # 가운데 (0, 2)에서 (cos45, −sin45) 방향으로 0.85 m
        results = {}
        for rot in (math.pi / 4, -math.pi / 4):
            room = dict(base, furniture=[{"id": "f1", "type": "other", "label": "기타", "x": 0.0, "y": 2.0,
                                          "w": 2.0, "d": 0.2, "h": 1.0, "rot": rot}])
            d = np.array([probe[0], probe[1], probe[2] - room["camera"]["height"]])
            d /= np.linalg.norm(d)
            hit = ms.cast(ms.Scene(room), d[None, :])
            results[rot] = int(hit["kind"][0])
            self.assertEqual(results[rot] == ms.KIND_FURNITURE, oracle(room, d)[0] == "furniture")
        self.assertEqual(results[math.pi / 4], ms.KIND_FURNITURE)
        self.assertEqual(results[-math.pi / 4], ms.KIND_FLOOR)

    def test_random_pixels_match_independent_oracle(self):
        rng = np.random.default_rng(7)
        for name, room in self.rooms.items():
            lab = self.labels[name]
            bad = []
            for _ in range(250):
                col, row = int(rng.integers(W)), int(rng.integers(20, H - 20))
                got, want = label_of(lab, col, row), oracle(room, design_pixel_dir(col, row))
                if got != want:
                    bad.append((col, row, got, want))
            self.assertLessEqual(len(bad), 3, f"{name}: {bad}")

    # (d) 사진 광선과 등장방형이 같은 것을 본다
    def test_shot_rays_follow_section6_exactly(self):
        for yaw, pitch, roll in ((0.3, -0.17, 0.05), (-2.5, 0.2, -0.6), (3.0, -0.1745, 1.2)):
            rows, _ = ms._shot_row_dirs(yaw, pitch, roll, 50.0, 36, 48, 1)
            got = rows(0, 48)
            for py in (0, 17, 47):
                for px in (0, 20, 35):
                    want = design_shot_ray(yaw, pitch, roll, 50.0, 36, 48, px, py)
                    np.testing.assert_allclose(got[py, px], want, atol=1e-12)

    def test_roll_positive_is_clockwise_seen_from_behind(self):
        """roll = +90°: 사진 오른쪽 끝 픽셀은 아래(z<0)를, 위쪽 끝은 오른쪽(+x)을 본다(yaw=0)."""
        Wd, Hd = 30, 40
        right = design_shot_ray(0.0, 0.0, math.pi / 2, 50.0, Wd, Hd, Wd - 1, Hd // 2)
        top = design_shot_ray(0.0, 0.0, math.pi / 2, 50.0, Wd, Hd, Wd // 2, 0)
        self.assertLess(right[2], -0.3)
        self.assertGreater(top[0], 0.3)
        rows, _ = ms._shot_row_dirs(0.0, 0.0, math.pi / 2, 50.0, Wd, Hd, 1)
        np.testing.assert_allclose(rows(0, Hd)[Hd // 2, Wd - 1], right, atol=1e-12)

    def test_shot_labels_match_equirect_lookup(self):
        room = self.rooms[ms.SHOT_ROOM]
        eq = code_map(self.labels[ms.SHOT_ROOM])
        shots = json.loads((ms.FIXTURES_DIR / f"shots_{ms.SHOT_ROOM}" / "shots.json").read_text(encoding="utf-8"))
        cases = [(s["yaw"], s["pitch"], s["roll"]) for s in shots["shots"][:4]] + [(2.2, 0.35, 0.9)]
        Wd, Hd, hfov = 90, 120, 50.0  # 줄인 크기(화각은 그대로)
        for yaw, pitch, roll in cases:
            with self.subTest(yaw=yaw, pitch=pitch, roll=roll):
                sl = code_map(ms.shot_labels(room, yaw, pitch, roll, hfov, Wd, Hd))
                exact, total = 0, 0
                for py in range(0, Hd, 3):
                    for px in range(0, Wd, 3):
                        col, row = design_dir_to_pixel(design_shot_ray(yaw, pitch, roll, hfov, Wd, Hd, px, py))
                        total += 1
                        if eq[row, col] == sl[py, px]:
                            exact += 1
                            continue
                        nb = eq[max(0, row - 1):row + 2, [(col - 1) % W, col, (col + 1) % W]]
                        self.assertIn(sl[py, px], nb, f"사진 ({px},{py}) ↔ 파노라마 ({col},{row})")
                self.assertGreater(exact / total, 0.97)

    def test_baseboard_darker_than_wall_and_surfaces_distinct(self):
        room = self.rooms["oneroom_a"]
        img, lab = ms.render(room, W, H, ss=1, noise=0.0, return_labels=True)
        lum = img.astype(float).mean(axis=2) / 255
        h = room["camera"]["height"]
        x, y = -1.4, 0.7  # 왼쪽 벽(벽 3), 가구 없는 곳
        def at(z):
            pxf, pyf = design_pixel_of_point(x, y, z, h)
            col, row = int(round(pxf)) % W, int(round(pyf))
            self.assertEqual(lab["wall"][row, col], 3)
            return lum[row, col]
        self.assertGreater(at(0.6) - at(0.04), 0.3, "걸레받이가 벽보다 어두움")
        pxf, pyf = design_pixel_of_point(x * 0.7, y * 0.7, 0.0, h)  # 같은 방향의 바닥
        floor = img[int(round(pyf)), int(round(pxf)) % W].astype(float)
        pxf, pyf = design_pixel_of_point(x, y, 0.6, h)
        wall = img[int(round(pyf)), int(round(pxf)) % W].astype(float)
        self.assertGreater(np.abs(floor - wall).sum(), 120, "바닥(나무)과 벽(밝은색)이 구별됨")


class SyntheticFilesTest(unittest.TestCase):
    """만들어 둔 파일(web/samples, tests/fixtures)이 생성기 정의와 맞는지. 없으면 tools/make_synthetic.py 실행."""

    def test_samples_written(self):
        index = json.loads((ms.SAMPLES_DIR / "index.json").read_text(encoding="utf-8"))
        self.assertEqual([s["id"] for s in index["samples"]], list(ms.ROOMS))
        for s in index["samples"]:
            with self.subTest(sample=s["id"]):
                self.assertTrue(s["title"])
                saved = json.loads((ms.SAMPLES_DIR / s["room"]).read_text(encoding="utf-8"))
                self.assertEqual(saved, json.loads(json.dumps(ms.ROOMS[s["id"]])))
                with Image.open(ms.SAMPLES_DIR / s["image"]) as im:
                    self.assertEqual(im.size, (2048, 1024))

    def test_home_written(self):
        """2026-12-01 합성 집: 작업 파일 v2, 공간마다 ROOMS의 방 + 문·창 to, 사진 파일이 있다."""
        index = json.loads((ms.SAMPLES_DIR / "index.json").read_text(encoding="utf-8"))
        self.assertEqual([h["id"] for h in index["homes"]], list(ms.HOMES))
        for h in index["homes"]:
            home = json.loads((ms.SAMPLES_DIR / h["project"]).read_text(encoding="utf-8"))
            self.assertEqual((home["app"], home["version"]), ("banglog-scan", 2))
            self.assertEqual(home, json.loads(json.dumps(ms.make_home(h["id"]))))
            ids = {s["id"] for s in home["spaces"]}
            for sp in home["spaces"]:
                with self.subTest(home=h["id"], space=sp["id"]):
                    self.assertTrue((ms.SAMPLES_DIR / sp["pano"]).is_file())
                    ms.validate_room(sp["room"])
                    for op in sp["room"]["openings"]:
                        if "to" in op:
                            self.assertTrue(op["to"] == "outside" or op["to"] in ids, op)
            # 이어진 문은 양쪽에서 서로를 가리킨다(배치도의 문 맞대기)
            links = {(sp["id"], op["to"]) for sp in home["spaces"] for op in sp["room"]["openings"] if op.get("to") not in (None, "outside")}
            for a, b in links:
                self.assertIn((b, a), links)

    def test_shots_written_and_consistent_with_pano(self):
        """정답 방향으로 사진 픽셀을 파노라마에 대 보면 색이 거의 같고, 의도한(잡음 전) 방향이면 더 어긋난다."""
        sdir = ms.FIXTURES_DIR / f"shots_{ms.SHOT_ROOM}"
        meta = json.loads((sdir / "shots.json").read_text(encoding="utf-8"))
        self.assertEqual(len(meta["shots"]), 12)
        pano = np.asarray(Image.open(ms.SAMPLES_DIR / f"{ms.SHOT_ROOM}.jpg"), float) / 255
        PH, PW = pano.shape[:2]

        def err(shot_img, yaw, pitch, roll, s):
            diffs = []
            for py in range(8, s["height"] - 8, 12):
                for px in range(8, s["width"] - 8, 12):
                    d = design_shot_ray(yaw, pitch, roll, s["hfov"], s["width"], s["height"], px, py)
                    col, row = design_dir_to_pixel(d, PW, PH)
                    diffs.append(np.abs(pano[row, col] - shot_img[py, px]).mean())
            return float(np.mean(diffs))

        for k, s in enumerate(meta["shots"]):
            with self.subTest(shot=s["image"]):
                nom = s["nominal"]
                self.assertLessEqual(abs(math.remainder(s["yaw"] - nom["yaw"], TWO_PI)), math.radians(2.0) + 1e-6)
                self.assertLessEqual(abs(s["pitch"] - nom["pitch"]), math.radians(1.5) + 1e-6)
                self.assertLessEqual(abs(s["roll"] - nom["roll"]), math.radians(2.0) + 1e-6)
                img = np.asarray(Image.open(sdir / s["image"]), float) / 255
                self.assertEqual(img.shape, (s["height"], s["width"], 3))
                e_true = err(img, s["yaw"], s["pitch"], s["roll"], s)
                self.assertLess(e_true, 0.03, f"정답 방향 평균 색 차 {e_true:.4f}")
                if k < 3:
                    e_nom = err(img, nom["yaw"], nom["pitch"], nom["roll"], s)
                    self.assertGreater(e_nom, e_true, "잡음 전 방향은 덜 맞아야 함")


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):  # unittest는 stderr에 쓴다(Windows 콘솔 cp949에서 한글 깨짐 방지)
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    unittest.main(verbosity=2)
