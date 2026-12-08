"""사진 여러 장(scan3d) 테스트 — GPU·모델 없이 API 경로, 접속 열쇠, 작업 파일 보관, 방 좌표 바꾸기를 본다.

Created: 2026-12-08

실행: python -m unittest discover -s tests -v   (Project/server 폴더에서, 3D 가상환경이 아니어도 됨)
3D 엔진 자체는 tools/eval_scan.py(켜 둔 서버로 정답 있는 세트를 돌림)로 잰다.
"""
import io
import json
import logging
import math
import os
import queue
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as server  # noqa: E402
from scan3d import convert, jobs, naming, routes  # noqa: E402

KEY = "test-key-123456"


def jpeg(w=640, h=480, fmt="JPEG"):
    buf = io.BytesIO()
    Image.new("RGB", (w, h), (120, 100, 90)).save(buf, format=fmt)
    return buf.getvalue()


class ScanApiTest(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        patches = [
            mock.patch.object(jobs, "JOBS_DIR", d),
            mock.patch.object(routes, "PROJECT_FILE", d / "project.json"),
            mock.patch.object(routes, "availability", lambda: (True, "")),   # torch 없는 환경에서도 API 경로는 시험
            mock.patch.object(jobs, "_worker", object()),                    # GPU 일꾼 스레드는 띄우지 않는다
            mock.patch.object(jobs, "_jobs", {}),
            mock.patch.object(jobs, "_q", queue.Queue()),
            mock.patch.dict(os.environ, {"BANGLOG_KEY": KEY}),
        ]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(logging.disable, logging.NOTSET)
        self.client = server.create_app().test_client()

    def new_job(self, **kw):
        r = self.client.post("/api/scan", json={"space": "room"}, **kw)
        self.assertEqual(r.status_code, 201, r.get_data(as_text=True))
        return r.get_json()["job"]

    def put_photo(self, jid, i, data=None, **kw):
        return self.client.post(f"/api/scan/{jid}/photo/{i}", data=data or jpeg(), content_type="image/jpeg", **kw)

    def test_flow_until_start(self):
        jid = self.new_job()
        for i in range(3):
            self.assertEqual(self.put_photo(jid, i).get_json(), {"n": i + 1})
        r = self.client.post(f"/api/scan/{jid}/check", json={"height": 170})
        self.assertEqual(r.status_code, 400, "4장보다 적으면 확인하지 않는다")
        r = self.client.post(f"/api/scan/{jid}/start", json={"height": 170})
        self.assertEqual(r.status_code, 400, "8장보다 적으면 만들지 않는다")
        for i in range(3, 8):
            self.put_photo(jid, i)
        self.assertEqual(self.client.post(f"/api/scan/{jid}/check", json={"height": 170}).status_code, 202)
        self.assertEqual(self.client.post(f"/api/scan/{jid}/start", json={"height": 160}).status_code, 202)
        st = self.client.get(f"/api/scan/{jid}").get_json()
        self.assertEqual((st["n"], st["started"], st["done"]), (8, True, False))
        self.assertTrue(set(st) <= set(jobs.PUBLIC_KEYS))
        self.assertAlmostEqual(jobs.get(jid)["cam_h"], 1.6 * 0.87)
        self.assertEqual([jobs._q.get_nowait(), jobs._q.get_nowait()], [("check", jid), ("final", jid)])
        self.assertEqual(self.put_photo(jid, 8).status_code, 409, "만들기 시작한 뒤에는 사진을 받지 않는다")
        saved = json.loads((jobs.JOBS_DIR / jid / "job.json").read_text(encoding="utf-8"))
        self.assertTrue(saved["started"], "서버를 다시 켜도 이어지게 작업을 파일에 남긴다")

    def test_rejects_bad_photos(self):
        jid = self.new_job()
        r = self.put_photo(jid, 0, jpeg(480, 640))
        self.assertEqual(r.status_code, 400)
        self.assertIn("세로", r.get_json()["error"])
        self.assertEqual(self.put_photo(jid, 0, jpeg(fmt="PNG")).status_code, 400)
        self.assertEqual(self.put_photo(jid, 0, b"not an image").status_code, 400)
        self.assertEqual(self.put_photo(jid, jobs.MAX_PHOTOS).status_code, 400)
        self.assertEqual(self.put_photo("0" * 16, 0).status_code, 404)
        self.assertEqual(self.client.get(f"/api/scan/{jid}/points.bin").status_code, 404)

    def test_public_address_needs_key(self):
        remote = {"base_url": "https://abc.serveo.net"}
        self.assertEqual(self.client.post("/api/scan", json={}, **remote).status_code, 403)
        jid = self.new_job(headers={"X-Scan-Key": KEY}, **remote)
        self.assertEqual(self.client.get(f"/api/scan/{jid}", **remote).status_code, 403, "공개 주소에서는 읽기도 열쇠가 있어야")
        self.assertEqual(self.client.get(f"/api/scan/{jid}", headers={"X-Scan-Key": KEY}, **remote).status_code, 200)
        self.assertEqual(self.client.get(f"/api/scan/{jid}", headers={"X-Scan-Key": "wrong-key-0000"}, **remote).status_code, 403)
        self.assertEqual(self.client.get("/api/project", **remote).status_code, 403)
        self.assertEqual(self.client.get("/api/health", **remote).status_code, 200)
        self.assertEqual(self.client.get(f"/api/scan/{jid}").status_code, 200, "이 PC 브라우저는 열쇠 없이")

    def test_project_roundtrip(self):
        self.assertEqual(self.client.get("/api/project").status_code, 204)
        bad = self.client.put("/api/project", data=b'{"app": "other"}', content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        proj = {"app": "banglog-scan", "version": 2, "spaces": [{"id": "s1", "type": "room", "name": "방"}]}
        self.assertEqual(self.client.put("/api/project", json=proj).status_code, 200)
        r = self.client.get("/api/project")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), proj)
        r.close()                                    # send_file이 연 파일을 닫는다(Windows에서 임시 폴더 지우기)

    def test_serves_web_app(self):
        r = self.client.get("/")
        self.assertEqual(r.status_code, 200)
        html = r.get_data(as_text=True)
        self.assertIn("window.BANGLOG_SERVER", html, "같은 주소의 /api를 쓰라고 알려 준다")
        self.assertIn("no-cache", r.headers.get("Cache-Control", ""))
        r = self.client.get("/js/scan-capture.js")
        self.assertEqual(r.status_code, 200)
        r.close()
        r = self.client.get("/api/nothing")
        self.assertEqual(r.status_code, 404)
        self.assertIn("error", r.get_json())


def fake_res():
    """엔진 좌표의 5×4 m 방. 문 앞 3장은 x=−2, 반대쪽 3장은 x=+2, 7번째는 가운데. 벽 y=+2(길이 5 m)는 안 찍힘."""
    rng = np.random.default_rng(0)
    pts = []
    for z in np.linspace(0.4, 2.1, 12):
        for t in np.linspace(-2.0, 2.0, 80):
            pts += [[-2.5, t, z], [2.5, t, z]]
        for t in np.linspace(-2.5, 2.5, 100):
            pts.append([t, -2.0, z])                     # y=+2 벽은 빠뜨린다
    for x in np.linspace(-2.4, 2.4, 40):
        for y in np.linspace(-1.9, 1.9, 30):
            pts += [[x, y, 0.0], [x, y, 2.5]]            # 바닥과 천장
    X = np.array(pts, float)
    return {"poly": np.array([[-2.5, -2], [2.5, -2], [2.5, 2], [-2.5, 2]], float),
            "cams": np.array([[-2, 0, 1.4], [-2, 0.1, 1.4], [-2, -0.1, 1.4], [2, 0, 1.4], [2, 0.1, 1.4], [2, -0.1, 1.4], [0, 0, 1.45]]),
            "ceil": 2.5, "X": X, "col": rng.integers(0, 256, (len(X), 3))}


class ConvertTest(unittest.TestCase):
    def test_frame_puts_door_at_bottom_and_origin_at_clear_camera(self):
        res = fake_res()
        fr = convert.Frame(res)
        self.assertAlmostEqual(fr.phi, math.pi / 2)
        cams = fr.xy(res["cams"][:, :2])
        self.assertTrue(np.all(cams[:3, 1] < -1.5), "문 앞 사진이 도면 아래")
        self.assertTrue(np.all(cams[3:6, 1] > 1.5))
        np.testing.assert_allclose(cams[6], [0, 0], atol=1e-9)
        self.assertAlmostEqual(fr.cam_h, 1.45)

    def test_to_room_is_valid_v1_and_furniture_backs_onto_wall(self):
        res = fake_res()
        objs = [{"x": 2.2, "y": 0.0, "w": 0.4, "d": 1.2, "h": 1.9, "rot": 0.0, "type": "wardrobe"},
                {"x": 0.0, "y": 0.0, "w": 0.5, "d": 0.5, "h": 0.4, "rot": 0.0, "type": "spaceship"}]
        room, photos = convert.to_room(res, objs)
        self.assertEqual((room["format"], room["version"], room["pano"]), ("banglog-room", 1, {"source": "photos"}))
        self.assertLess(convert.signed_area(np.array(room["corners"])), 0, "위에서 봐서 시계 방향")
        xs, ys = zip(*room["corners"])
        self.assertAlmostEqual(max(xs) - min(xs), 4.0, places=3)
        self.assertAlmostEqual(max(ys) - min(ys), 5.0, places=3)
        w = room["furniture"][0]
        self.assertEqual((w["type"], w["label"], w["ai"]), ("wardrobe", "옷장", "scan"))
        self.assertEqual((w["w"], w["d"], w["rot"]), (1.2, 0.4, 0.0), "등(+y)이 위쪽 벽, 앞면이 방 안쪽")
        self.assertAlmostEqual(w["y"] + w["d"] / 2, 2.4, places=3)
        self.assertEqual(room["furniture"][1]["type"], "other", "앱에 없는 종류는 기타")
        self.assertEqual(len(photos), 7)
        self.assertEqual(room["camera"]["height"], 1.45)

    def test_wall_coverage_finds_missing_wall_and_suggests_spot(self):
        res = fake_res()
        fr = convert.Frame(res)
        walls, cov = convert.wall_coverage(res, fr)
        self.assertAlmostEqual(cov, 13 / 18, delta=0.05)
        missing = [w for w in walls if np.mean(w["seen"]) < 0.1]   # 모서리 바로 옆 몇 칸은 옆 벽 점이 닿아 '찍힘'
        self.assertEqual(len(missing), 1)
        self.assertAlmostEqual(missing[0]["a"][0], -2.0, places=2, msg="빠진 벽은 돌린 뒤 왼쪽 벽")
        sug = convert.suggest(fr.xy(res["poly"]), walls)
        self.assertAlmostEqual(sug["look"][0], -2.0, places=2)
        self.assertGreater(sug["stand"][0], -1.5, "★는 그 벽을 마주 보는 방 안쪽")

    def test_points_bin_skips_ceiling(self):
        res = fake_res()
        b = convert.points_bin(res, convert.Frame(res), n=500)
        n = int(np.frombuffer(b[:4], np.uint32)[0])
        self.assertEqual(n, 500)
        self.assertEqual(len(b), 4 + n * 15)
        xyz = np.frombuffer(b[4:4 + n * 12], np.float32).reshape(-1, 3)
        self.assertLess(xyz[:, 2].max(), 2.5 - 0.08)


class JobsAndNamingTest(unittest.TestCase):
    def test_cam_height_from_user_height(self):
        self.assertAlmostEqual(jobs.cam_height(170), 1.479)
        self.assertAlmostEqual(jobs.cam_height("모름"), 1.479)
        self.assertAlmostEqual(jobs.cam_height(300), 2.1 * 0.87)

    def test_unnamed_structure_is_dropped_but_named_furniture_kept(self):
        objs = [{"type": "other", "w": 0.65, "d": 1.85, "h": 2.48},   # 천장까지 — 벽 조각
                {"type": "other", "w": 0.6, "d": 0.2, "h": 0.18},     # 바닥 위 얇은 조각
                {"type": "other", "w": 0.2, "d": 0.3, "h": 1.0},      # 손바닥만 한 조각
                {"type": "other", "w": 0.9, "d": 0.5, "h": 0.8},      # 이름 모를 가구는 남긴다
                {"type": "wardrobe", "w": 1.0, "d": 0.6, "h": 2.45}]  # 천장까지 닿아도 이름 있으면 남긴다
        kept = naming.drop_unnamed_structure(objs, 2.58)
        self.assertEqual([o["type"] for o in kept], ["other", "wardrobe"])
        self.assertEqual(kept[0]["w"], 0.9)


if __name__ == "__main__":
    unittest.main()
