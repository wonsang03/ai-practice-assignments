"""app.py(Flask) 테스트 — 테스트 클라이언트로 CORS·오류 경로를 본다. 네트워크·BAZE 호출 없음.

Created: 2026-11-27

실행: python -m unittest discover -s tests -v   (Project/server 폴더에서)
"""
import io
import logging
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import app as server  # noqa: E402
import furniture  # noqa: E402
import layout  # noqa: E402
import weights  # noqa: E402

FAKE_KEY = "sk-baze-TEST-ONLY-app-0000"
SKIP_MODEL = os.environ.get("BANGLOG_SKIP_MODEL", "").strip() not in ("", "0")
LAYOUT_RESULT = {"corners": [{"u": 0.1, "vFloor": 0.7, "vCeil": 0.3}, {"u": 0.4, "vFloor": 0.7, "vCeil": 0.3},
                             {"u": 0.6, "vFloor": 0.7, "vCeil": 0.3}, {"u": 0.9, "vFloor": 0.7, "vCeil": 0.3}],
                 "model": "horizonnet-zind", "ms": 5}
FURNITURE_RESULT = {"items": [{"type": "bed", "label": "침대", "u0": 0.55, "u1": 0.72, "confidence": "high"}],
                    "openings": [{"type": "door", "u0": 0.9, "u1": 0.98}], "model": "google/gemma-4-31B-it"}


def image_bytes(w=2048, h=1024, fmt="JPEG", noise=False):
    if noise:
        arr = np.random.default_rng(0).integers(0, 256, (h, w, 3), dtype=np.uint8)
        img = Image.fromarray(arr)
    else:
        img = Image.new("RGB", (w, h), (90, 110, 130))
    buf = io.BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def upload(data, name="room.jpg", **fields):
    form = {"image": (io.BytesIO(data), name)}
    form.update(fields)
    return form


class Base(unittest.TestCase):
    def setUp(self):
        logging.disable(logging.CRITICAL)  # 테스트 출력에 서버 경고 로그가 섞이지 않게
        self.app = server.create_app()
        self.client = self.app.test_client()
        self.addCleanup(logging.disable, logging.NOTSET)

    def assertError(self, res, status, *must_contain):
        self.assertEqual(res.status_code, status, res.get_data(as_text=True))
        body = res.get_json()
        self.assertEqual(set(body), {"error"})
        self.assertIsInstance(body["error"], str)
        self.assertTrue(any("가" <= ch <= "힣" for ch in body["error"]), "error must be Korean")
        for s in must_contain:
            self.assertIn(s, body["error"])
        return body["error"]


class HealthTest(Base):
    def test_all_ready(self):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key=FAKE_KEY)), \
                mock.patch.object(server.scan3d, "availability", return_value=(True, "")), \
                mock.patch.object(server.scan3d, "device", return_value="cuda"):
            res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        # 2026-12-08: 사진 여러 장 3D(scan)와 그 장치도 알려 준다
        self.assertEqual(res.get_json(), {"ok": True, "layout": True, "furniture": True, "scan": True, "scanDevice": "cuda"})
        self.assertNotIn(FAKE_KEY, res.get_data(as_text=True))

    def test_nothing_ready_gives_next_steps(self):
        with mock.patch.object(layout, "availability", return_value=(False, weights.MSG_MISSING)), \
                mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key="")):
            body = self.client.get("/api/health").get_json()
        self.assertEqual((body["ok"], body["layout"], body["furniture"]), (True, False, False))
        self.assertIn("download_weights.py", body["messages"]["layout"])
        self.assertIn("BAZE_API_KEY", body["messages"]["furniture"])

    def test_does_not_load_model(self):
        with mock.patch.object(layout, "_net", None), \
                mock.patch.object(layout, "get_model", side_effect=AssertionError("must not load")) as gm, \
                mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key="")):
            res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        gm.assert_not_called()
        self.assertIsInstance(res.get_json()["layout"], bool)

    def test_real_weights_check_reports_missing_and_invalid(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(layout, "_net", None), \
                mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key="")):
            with mock.patch.object(weights, "WEIGHTS_PATH", Path(d) / "none.pth"):
                body = self.client.get("/api/health").get_json()
                self.assertFalse(body["layout"])
                self.assertEqual(body["messages"]["layout"], weights.MSG_MISSING)
            bad = Path(d) / "bad.pth"
            bad.write_bytes(b"0" * 10)
            with mock.patch.object(weights, "WEIGHTS_PATH", bad):
                body = self.client.get("/api/health").get_json()
                self.assertEqual(body["messages"]["layout"], weights.MSG_INVALID)


class CorsTest(Base):
    ALLOWED = ["http://localhost:5173", "http://localhost", "http://127.0.0.1:8000", "https://wonsang03.github.io"]
    DENIED = ["https://evil.example", "http://localhost.evil.com", "https://localhost:5173", "http://127.0.0.1.nip.io",
              "https://wonsang03.github.io.evil.com", "http://wonsang03.github.io", "null"]

    def health(self, origin):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key="")):
            return self.client.get("/api/health", headers={"Origin": origin})

    def test_allowed_origins_echoed(self):
        for o in self.ALLOWED:
            res = self.health(o)
            self.assertEqual(res.headers.get("Access-Control-Allow-Origin"), o, o)
            self.assertIn("Origin", res.headers.get("Vary", ""))

    def test_denied_origins_get_no_header(self):
        for o in self.DENIED:
            res = self.health(o)
            self.assertIsNone(res.headers.get("Access-Control-Allow-Origin"), o)

    def test_preflight_allowed(self):
        res = self.client.options("/api/layout", headers={
            "Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type", "Access-Control-Request-Private-Network": "true"})
        self.assertEqual(res.status_code, 204)
        self.assertEqual(res.headers["Access-Control-Allow-Origin"], "http://localhost:5173")
        self.assertIn("POST", res.headers["Access-Control-Allow-Methods"])
        self.assertEqual(res.headers["Access-Control-Allow-Headers"], "content-type")
        self.assertEqual(res.headers["Access-Control-Allow-Private-Network"], "true")
        self.assertTrue(res.headers.get("Access-Control-Max-Age"))

    def test_preflight_denied(self):
        res = self.client.options("/api/furniture", headers={
            "Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
        self.assertError(res, 403)
        self.assertIsNone(res.headers.get("Access-Control-Allow-Origin"))

    def test_error_responses_carry_cors(self):
        res = self.client.post("/api/layout", headers={"Origin": "https://wonsang03.github.io"}, data={})
        self.assertEqual(res.status_code, 400)
        self.assertEqual(res.headers.get("Access-Control-Allow-Origin"), "https://wonsang03.github.io")


class UploadValidationTest(Base):
    def test_missing_image(self):
        for path in ("/api/layout", "/api/furniture"):
            self.assertError(self.client.post(path, data={}), 400, "image")
            self.assertError(self.client.post(path, data={"image": (io.BytesIO(b""), "x.jpg")}), 400)

    def test_not_an_image(self):
        for path in ("/api/layout", "/api/furniture"):
            self.assertError(self.client.post(path, data=upload(b"hello, not an image", "a.jpg")), 400, "이미지")

    def test_disallowed_format(self):
        self.assertError(self.client.post("/api/layout", data=upload(image_bytes(fmt="GIF"), "a.gif")), 400)

    def test_not_panorama(self):
        err = self.assertError(self.client.post("/api/layout", data=upload(image_bytes(800, 800, "PNG"), "sq.png")),
                               400, "2:1")
        self.assertIn("800×800", err)

    def test_too_many_pixels(self):
        with mock.patch.object(server, "MAX_PIXELS", 1000):
            self.assertError(self.client.post("/api/layout", data=upload(image_bytes(64, 32))), 400, "해상도")

    def test_too_large_upload(self):
        self.assertEqual(server.MAX_UPLOAD_BYTES, 20 * 1024 * 1024)
        self.assertEqual(self.app.config["MAX_CONTENT_LENGTH"], 20 * 1024 * 1024)
        self.app.config["MAX_CONTENT_LENGTH"] = 2000
        res = self.client.post("/api/layout", data=upload(b"\xff" * 5000),
                               headers={"Origin": "http://localhost:3000"})
        self.assertError(res, 413, "20MB")
        self.assertEqual(res.headers.get("Access-Control-Allow-Origin"), "http://localhost:3000")


class LayoutRouteTest(Base):
    def test_503_when_weights_missing(self):
        with mock.patch.object(layout, "availability", return_value=(False, weights.MSG_MISSING)), \
                mock.patch.object(layout, "estimate_layout") as est:
            self.assertError(self.client.post("/api/layout", data=upload(image_bytes())), 503, "download_weights.py")
        est.assert_not_called()

    def test_503_when_weights_invalid_at_load(self):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(layout, "estimate_layout", side_effect=layout.LayoutUnavailable(weights.MSG_INVALID)):
            self.assertError(self.client.post("/api/layout", data=upload(image_bytes())), 503, "다시 받")

    def test_422_when_no_corners(self):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(layout, "estimate_layout", side_effect=layout.LayoutFailed(layout.MSG_FAILED)):
            self.assertError(self.client.post("/api/layout", data=upload(image_bytes())), 422, "직접")

    def test_success_and_cuboid_flag(self):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(layout, "estimate_layout", return_value=LAYOUT_RESULT) as est:
            res = self.client.post("/api/layout", data=upload(image_bytes()))
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.get_json(), LAYOUT_RESULT)
            self.assertFalse(est.call_args.kwargs["cuboid"])
            self.client.post("/api/layout", data=upload(image_bytes(), cuboid="1"))
            self.assertTrue(est.call_args.kwargs["cuboid"])
            img = est.call_args.args[0]
            self.assertEqual((img.mode, img.size), ("RGB", (2048, 1024)))

    def test_internal_error_hides_details(self):
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(layout, "estimate_layout", side_effect=RuntimeError("secret detail")):
            res = self.client.post("/api/layout", data=upload(image_bytes()))
        err = self.assertError(res, 500)
        self.assertNotIn("secret", err)

    def test_wrong_method_and_unknown_path(self):
        self.assertError(self.client.get("/api/layout"), 405)
        self.assertError(self.client.get("/api/nope"), 404)

    @unittest.skipIf(SKIP_MODEL or not layout.availability()[0], "model run skipped")
    def test_real_model_through_http(self):
        res = self.client.post("/api/layout", data=upload(image_bytes(2048, 1024, noise=True)),
                               headers={"Origin": "http://127.0.0.1:5500"})
        self.assertEqual(res.status_code, 200, res.get_data(as_text=True))
        body = res.get_json()
        self.assertEqual(body["model"], "horizonnet-zind")
        us = [c["u"] for c in body["corners"]]
        self.assertEqual(us, sorted(us))
        self.assertEqual(res.headers.get("Access-Control-Allow-Origin"), "http://127.0.0.1:5500")


class FurnitureRouteTest(Base):
    def test_503_when_key_missing(self):
        with mock.patch.object(furniture, "load_config", return_value=furniture.Config(api_key="")), \
                mock.patch.object(furniture, "detect_furniture") as det:
            self.assertError(self.client.post("/api/furniture", data=upload(image_bytes())), 503, "BAZE_API_KEY")
        det.assert_not_called()

    def test_success(self):
        cfg = furniture.Config(api_key=FAKE_KEY)
        with mock.patch.object(furniture, "load_config", return_value=cfg), \
                mock.patch.object(furniture, "detect_furniture", return_value=FURNITURE_RESULT) as det:
            res = self.client.post("/api/furniture", data=upload(image_bytes()))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json(), FURNITURE_RESULT)
        self.assertIs(det.call_args.args[1], cfg)
        self.assertNotIn(FAKE_KEY, res.get_data(as_text=True))

    def test_space_hint_forwarded(self):
        """2026-12-01: 폼의 space(공간 종류)를 detect_furniture에 넘긴다. 없으면 None."""
        cfg = furniture.Config(api_key=FAKE_KEY)
        with mock.patch.object(furniture, "load_config", return_value=cfg), \
                mock.patch.object(furniture, "detect_furniture", return_value=FURNITURE_RESULT) as det:
            data = upload(image_bytes())
            data["space"] = "bathroom"
            self.client.post("/api/furniture", data=data)
            self.assertEqual(det.call_args.kwargs.get("space"), "bathroom")
            self.client.post("/api/furniture", data=upload(image_bytes()))
            self.assertIsNone(det.call_args.kwargs.get("space"))

    def test_upstream_error_without_key(self):
        """BAZE가 키를 메아리친 401을 돌려줘도 응답에 키가 없다(실제 detect_furniture + 가짜 세션)."""
        cfg = furniture.Config(api_key=FAKE_KEY)

        class Resp:
            status_code = 401

            def json(self):
                return {"error": {"message": f"bad key {FAKE_KEY}"}}

        class Sess:
            def post(self, url, **kw):
                return Resp()

        real = furniture.detect_furniture
        with mock.patch.object(furniture, "load_config", return_value=cfg), \
                mock.patch.object(furniture, "detect_furniture", side_effect=lambda img, c, **kw: real(img, c, session=Sess(), **kw)):
            res = self.client.post("/api/furniture", data=upload(image_bytes()))
        self.assertError(res, 502, "BAZE_API_KEY")
        self.assertNotIn(FAKE_KEY, res.get_data(as_text=True))


if __name__ == "__main__":
    unittest.main()


class PublicModeTest(unittest.TestCase):
    """2026-12-01: 공개 서버(Hugging Face Spaces)로 올릴 때 남이 BAZE 크레딧을 쓰지 못하게 막는 장치.
    환경 변수로만 켜지므로 내 PC에서 쓸 때는 지금과 같다."""

    LAYOUT_RESULT = {"corners": [{"u": 0.1, "vFloor": 0.7, "vCeil": 0.3}] * 4, "model": "horizonnet-zind", "ms": 5}

    def make(self, **env):
        with mock.patch.dict(os.environ, env, clear=False):
            return server.create_app().test_client()

    def post_layout(self, client, origin="https://wonsang03.github.io", ip="1.2.3.4"):
        headers = {"X-Forwarded-For": ip}
        if origin:
            headers["Origin"] = origin
        with mock.patch.object(layout, "availability", return_value=(True, None)), \
                mock.patch.object(layout, "estimate_layout", return_value=self.LAYOUT_RESULT):
            return client.post("/api/layout", data=upload(image_bytes(), name="p.jpg"), headers=headers)

    def test_off_by_default(self):
        c = self.make()
        for _ in range(5):
            self.assertEqual(self.post_layout(c, origin=None).status_code, 200)

    def test_require_origin(self):
        c = self.make(REQUIRE_ORIGIN="1")
        res = self.post_layout(c, origin=None)
        self.assertEqual(res.status_code, 403)
        self.assertIn("허용되지 않은 출처", res.get_json()["error"])
        self.assertEqual(self.post_layout(c, origin="https://evil.example").status_code, 403)
        self.assertEqual(self.post_layout(c).status_code, 200)
        self.assertEqual(c.get("/api/health").status_code, 200, "상태 확인은 막지 않는다")

    def test_rate_limit_per_ip(self):
        c = self.make(RATE_LIMIT_PER_IP="2")
        self.assertEqual(self.post_layout(c, ip="1.2.3.4").status_code, 200)
        self.assertEqual(self.post_layout(c, ip="1.2.3.4").status_code, 200)
        res = self.post_layout(c, ip="1.2.3.4")
        self.assertEqual(res.status_code, 429)
        self.assertIn("잠시 후", res.get_json()["error"])
        self.assertEqual(self.post_layout(c, ip="5.6.7.8").status_code, 200, "다른 사람은 따로 센다")

    def test_furniture_daily_cap(self):
        c = self.make(FURNITURE_DAILY_CAP="1")
        cfg = furniture.Config(api_key=FAKE_KEY)
        with mock.patch.object(furniture, "load_config", return_value=cfg), \
                mock.patch.object(furniture, "detect_furniture", return_value=FURNITURE_RESULT):
            ok = c.post("/api/furniture", data=upload(image_bytes()), headers={"Origin": "https://wonsang03.github.io"})
            over = c.post("/api/furniture", data=upload(image_bytes()), headers={"Origin": "https://wonsang03.github.io"})
        self.assertEqual(ok.status_code, 200)
        self.assertEqual(over.status_code, 429)
        self.assertIn("오늘", over.get_json()["error"])


class FurnitureJobTest(unittest.TestCase):
    """2026-12-01: 가구 찾기(BAZE 10~20초)를 작업 번호로 나눈다. 무료 터널·클라우드 게이트웨이가 긴 요청을 끊어도 되게."""

    def setUp(self):
        self.client = server.create_app().test_client()
        self.cfg = furniture.Config(api_key=FAKE_KEY)

    def wait(self, job):
        import time as _t
        for _ in range(100):
            res = self.client.get(f"/api/furniture/{job}")
            if res.status_code != 202:
                return res
            _t.sleep(0.02)
        self.fail("작업이 끝나지 않음")

    def test_async_job_returns_result(self):
        with mock.patch.object(furniture, "load_config", return_value=self.cfg), \
                mock.patch.object(furniture, "detect_furniture", return_value=FURNITURE_RESULT) as det:
            res = self.client.post("/api/furniture", data=upload(image_bytes(), **{"async": "1", "space": "bathroom"}))
            self.assertEqual(res.status_code, 202)
            job = res.get_json()["job"]
            self.assertRegex(job, r"^[0-9a-f]{32}$")
            done = self.wait(job)
        self.assertEqual(done.status_code, 200)
        self.assertEqual(done.get_json(), FURNITURE_RESULT)
        self.assertEqual(det.call_args.kwargs.get("space"), "bathroom")

    def test_async_job_error_and_unknown_job(self):
        err = furniture.FurnitureError("모델 응답 시간이 초과되었습니다.", 504, "timeout")
        with mock.patch.object(furniture, "load_config", return_value=self.cfg), \
                mock.patch.object(furniture, "detect_furniture", side_effect=err):
            job = self.client.post("/api/furniture", data=upload(image_bytes(), **{"async": "1"})).get_json()["job"]
            done = self.wait(job)
        self.assertEqual(done.status_code, 504)
        self.assertIn("시간이 초과", done.get_json()["error"])
        self.assertNotIn(FAKE_KEY, done.get_data(as_text=True))
        missing = self.client.get("/api/furniture/" + "0" * 32)
        self.assertEqual(missing.status_code, 404)
        self.assertIn("작업", missing.get_json()["error"])

    def test_sync_still_works(self):
        with mock.patch.object(furniture, "load_config", return_value=self.cfg), \
                mock.patch.object(furniture, "detect_furniture", return_value=FURNITURE_RESULT):
            res = self.client.post("/api/furniture", data=upload(image_bytes()))
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.get_json(), FURNITURE_RESULT)
