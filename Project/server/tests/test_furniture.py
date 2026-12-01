"""furniture.py 테스트 — 네트워크는 쓰지 않는다(HTTP 호출은 가짜 세션으로 대체).

Created: 2026-11-27

실행: python -m unittest discover -s tests -v   (Project/server 폴더에서)
"""
import base64
import io
import json
import sys
import unittest
from pathlib import Path

import requests
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import furniture  # noqa: E402

FAKE_KEY = "sk-baze-TEST-ONLY-not-a-real-key-123456"
CONFIG = furniture.Config(api_key=FAKE_KEY, vision_model="google/gemma-4-31B-it",
                          base_url="https://example.invalid/v1/gateway")


class FakeResponse:
    def __init__(self, status, body):
        self.status_code = status
        self._body = body

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


class FakeSession:
    """requests 대신 넘기는 가짜 세션. 받은 인자를 기록해 둔다."""

    def __init__(self, response=None, error=None):
        self.response, self.error, self.calls = response, error, []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        if self.error:
            raise self.error
        return self.response


def ok_body(content):
    return {"choices": [{"message": {"role": "assistant", "content": content}}]}


def pano(w=2048, h=1024, color=(120, 120, 120)):
    return Image.new("RGB", (w, h), color)


class GridImageTest(unittest.TestCase):
    def test_size_and_lines(self):
        img = furniture.make_grid_image(pano())
        self.assertEqual(img.size, furniture.GRID_SIZE)
        self.assertEqual(img.mode, "RGB")
        w, h = img.size
        for deg in (30, 90, 180, 270, 330):  # 눈금선(노란색) 위치
            r, g, b = img.getpixel((round(deg / 360 * w), h // 2))
            self.assertGreater(r, 200)
            self.assertGreater(g, 180)
            self.assertLess(b, 80)
        r, g, b = img.getpixel((round(45 / 360 * w), h // 2))  # 선 사이는 원래 색
        self.assertEqual((r, g, b), (120, 120, 120))

    def test_payload(self):
        jpeg = furniture.encode_jpeg(furniture.make_grid_image(pano()))
        payload = furniture.build_payload(jpeg, "m1")
        self.assertEqual(payload["model"], "m1")
        content = payload["messages"][0]["content"]
        self.assertIn("360", content[0]["text"])
        for t in furniture.FURNITURE_TYPES:
            self.assertIn(t, content[0]["text"])
        url = content[1]["image_url"]["url"]
        self.assertTrue(url.startswith("data:image/jpeg;base64,"))
        img = Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1])))
        self.assertEqual((img.format, img.size), ("JPEG", furniture.GRID_SIZE))


class DegreesTest(unittest.TestCase):
    def test_plain(self):
        self.assertEqual(furniture.degrees_to_u_range(90, 180), (0.25, 0.5))
        self.assertEqual(furniture.degrees_to_u_range("120°", "약 165도"), (0.3333, 0.4583))

    def test_seam_wrap_keeps_u0_greater(self):
        u0, u1 = furniture.degrees_to_u_range(350, 15)
        self.assertEqual((u0, u1), (0.9722, 0.0417))
        self.assertGreater(u0, u1)
        self.assertEqual(furniture.degrees_to_u_range(-10, 15), (0.9722, 0.0417))  # 음수는 접는다
        self.assertEqual(furniture.degrees_to_u_range(350, 375), (0.9722, 0.0417))  # 360 넘는 값도

    def test_right_edge(self):
        self.assertEqual(furniture.degrees_to_u_range(330, 360), (0.9167, 1.0))
        self.assertEqual(furniture.degrees_to_u_range(330, 0), (0.9167, 1.0))
        self.assertEqual(furniture.degrees_to_u_range(360, 30), (0.0, 0.0833))

    def test_reversed_wide_range_is_swapped(self):
        self.assertEqual(furniture.degrees_to_u_range(165, 120), (0.3333, 0.4583))

    def test_zero_width_widened(self):
        u0, u1 = furniture.degrees_to_u_range(90, 90)
        self.assertAlmostEqual(u0, (90 - furniture.MIN_HALF_WIDTH_DEG) / 360, places=4)
        self.assertAlmostEqual(u1, (90 + furniture.MIN_HALF_WIDTH_DEG) / 360, places=4)
        u0, u1 = furniture.degrees_to_u_range(0, 0)
        self.assertGreater(u0, u1)  # 이음매를 걸친다

    def test_invalid(self):
        for s, e in ((None, 10), ("abc", 10), (float("nan"), 10), (True, 10), (10, float("inf"))):
            self.assertIsNone(furniture.degrees_to_u_range(s, e))

    def test_circular_iou(self):
        self.assertAlmostEqual(furniture.circular_iou((0.1, 0.2), (0.1, 0.2)), 1.0)
        self.assertAlmostEqual(furniture.circular_iou((0.1, 0.2), (0.3, 0.4)), 0.0)
        self.assertAlmostEqual(furniture.circular_iou((0.95, 0.05), (0.0, 0.05)), 0.5)


class ParseTest(unittest.TestCase):
    def test_fenced_json_with_prose(self):
        text = ("네, 찾아봤습니다. 아래와 같아요 {참고}.\n```json\n"
                '{"items": [{"type": "bed", "label": "침대", "start": 120, "end": 165, "confidence": "high"}],'
                ' "openings": [{"type": "door", "start": 300, "end": 320}]}\n```\n도움이 되었길 바랍니다.')
        r = furniture.parse_response(text)
        self.assertEqual(r["items"], [{"type": "bed", "label": "침대", "u0": 0.3333, "u1": 0.4583,
                                       "confidence": "high"}])
        self.assertEqual(r["openings"], [{"type": "door", "u0": 0.8333, "u1": 0.8889}])

    def test_prose_with_braces_no_fence(self):
        text = 'Result {see below}: {"items": [{"type": "sofa", "start": 10, "end": 50}], "openings": []} done.'
        r = furniture.parse_response(text)
        self.assertEqual(r["items"][0]["type"], "sofa")
        self.assertEqual(r["items"][0]["label"], "소파")  # label이 없으면 표의 한국어 이름
        self.assertEqual(r["items"][0]["confidence"], "medium")

    def test_seam_wrap_item(self):
        r = furniture.parse_response('{"items": [{"type": "wardrobe", "label": "옷장", "start": 340, "end": 20}]}')
        it = r["items"][0]
        self.assertGreater(it["u0"], it["u1"])
        self.assertEqual((it["u0"], it["u1"]), (0.9444, 0.0556))

    def test_unknown_and_alias_types(self):
        r = furniture.parse_response(json.dumps({"items": [
            {"type": "piano", "label": "피아노", "start": 0, "end": 20},
            {"type": "Refrigerator", "start": 30, "end": 40},
            {"type": "냉장고", "start": 200, "end": 210},
            {"type": "washing_machine", "label": "드럼 세탁기", "start": 50, "end": 60},
            {"type": None, "start": 70, "end": 80},
        ]}, ensure_ascii=False))
        types = [i["type"] for i in r["items"]]
        self.assertEqual(types, ["other", "fridge", "fridge", "washer", "other"])
        self.assertEqual(r["items"][0]["label"], "피아노")
        self.assertEqual(r["items"][4]["label"], "기타")
        for i in r["items"]:
            self.assertIn(i["type"], furniture.FURNITURE_TYPES)

    def test_openings_filtering(self):
        r = furniture.parse_response(json.dumps({
            "items": [{"type": "window", "start": 100, "end": 130}],          # 가구 목록에 온 창 → openings
            "openings": [{"type": "창문", "range": [10, 40]},
                         {"type": "skylight", "start": 1, "end": 2},          # 문·창이 아니면 버림
                         {"type": "door"}],                                   # 범위가 없으면 버림
        }, ensure_ascii=False))
        self.assertEqual(r["items"], [])
        self.assertEqual(r["openings"], [{"type": "window", "u0": 0.0278, "u1": 0.1111},
                                         {"type": "window", "u0": 0.2778, "u1": 0.3611}])

    def test_dedupe_keeps_higher_confidence(self):
        r = furniture.parse_response(json.dumps({"items": [
            {"type": "bed", "label": "침대A", "start": 100, "end": 150, "confidence": "low"},
            {"type": "bed", "label": "침대B", "start": 105, "end": 152, "confidence": "high"},
            {"type": "desk", "label": "책상", "start": 105, "end": 150},     # type이 다르면 남긴다
            {"type": "bed", "label": "침대C", "start": 200, "end": 250},     # 겹치지 않으면 남긴다
        ]}, ensure_ascii=False))
        self.assertEqual([i["label"] for i in r["items"]], ["침대B", "책상", "침대C"])

    def test_label_and_confidence_cleanup(self):
        r = furniture.parse_response(json.dumps({"items": [
            {"type": "tv", "label": "  아주\n긴   이름의 텔레비전과 모니터 받침대 세트입니다  ", "start": 1, "end": 9,
             "confidence": 0.9},
            {"type": "chair", "label": 123, "start": 20, "end": 30, "confidence": "낮음"},
        ]}, ensure_ascii=False))
        a, b = r["items"]
        self.assertLessEqual(len(a["label"]), 20)
        self.assertNotIn("\n", a["label"])
        self.assertEqual(a["confidence"], "high")
        self.assertEqual((b["label"], b["confidence"]), ("의자", "low"))

    def test_bare_array_and_empty(self):
        r = furniture.parse_response('[{"type": "desk", "start": 10, "end": 30}]')
        self.assertEqual(r["items"][0]["type"], "desk")
        self.assertEqual(furniture.parse_response('{"items": [], "openings": []}'), {"items": [], "openings": []})

    def test_no_json_raises(self):
        with self.assertRaises(furniture.FurnitureError) as cm:
            furniture.parse_response("가구가 잘 안 보여요.")
        self.assertEqual(cm.exception.status, 502)


class DetectTest(unittest.TestCase):
    def test_success_request_shape(self):
        content = '```json\n{"items": [{"type": "desk", "label": "책상", "start": 30, "end": 60}], "openings": []}\n```'
        s = FakeSession(FakeResponse(200, ok_body(content)))
        r = furniture.detect_furniture(pano(), CONFIG, session=s)
        self.assertEqual(r["model"], "google/gemma-4-31B-it")
        self.assertEqual(r["items"][0]["u0"], 0.0833)
        self.assertEqual(len(s.calls), 1)
        url, kw = s.calls[0]
        self.assertEqual(url, "https://example.invalid/v1/gateway/chat/completions/")
        self.assertEqual(kw["headers"]["Authorization"], f"Bearer {FAKE_KEY}")
        self.assertEqual(kw["json"]["model"], "google/gemma-4-31B-it")
        self.assertIn("timeout", kw)

    def test_content_as_parts(self):
        body = {"choices": [{"message": {"content": [{"type": "text", "text": '{"items": [], '},
                                                     {"type": "text", "text": '"openings": [{"type": "door", "start": 5, "end": 25}]}'}]}}]}
        r = furniture.detect_furniture(pano(), CONFIG, session=FakeSession(FakeResponse(200, body)))
        self.assertEqual(r["openings"][0]["type"], "door")

    def test_missing_key_no_request(self):
        s = FakeSession(FakeResponse(200, ok_body("{}")))
        with self.assertRaises(furniture.FurnitureError) as cm:
            furniture.detect_furniture(pano(), furniture.Config(api_key=""), session=s)
        self.assertEqual(cm.exception.status, 503)
        self.assertIn("BAZE_API_KEY", str(cm.exception))
        self.assertEqual(s.calls, [])


class KeyNeverLeaksTest(unittest.TestCase):
    def _err(self, session):
        with self.assertRaises(furniture.FurnitureError) as cm:
            furniture.detect_furniture(pano(), CONFIG, session=session)
        self.assertNotIn(FAKE_KEY, str(cm.exception))
        self.assertNotIn(FAKE_KEY, repr(cm.exception))
        self.assertEqual(len(session.calls), 1, "no retries")
        return cm.exception

    def test_401_echoing_key(self):
        e = self._err(FakeSession(FakeResponse(401, {"error": {"message": f"invalid key {FAKE_KEY}"}})))
        self.assertEqual(e.status, 502)
        self.assertIn("BAZE_API_KEY", str(e))

    def test_200_with_error_body(self):
        e = self._err(FakeSession(FakeResponse(200, {"error": {"code": 429, "message": FAKE_KEY}})))
        self.assertIn("한도", str(e))

    def test_server_error_non_json(self):
        e = self._err(FakeSession(FakeResponse(503, ValueError(FAKE_KEY))))
        self.assertIn("BAZE 서버", str(e))

    def test_connection_error_with_key_in_message(self):
        e = self._err(FakeSession(error=requests.ConnectionError(f"failed Authorization: Bearer {FAKE_KEY}")))
        self.assertEqual(e.status, 502)
        self.assertIsNone(e.__cause__)

    def test_timeout(self):
        e = self._err(FakeSession(error=requests.Timeout(FAKE_KEY)))
        self.assertEqual(e.status, 504)

    def test_bad_body_and_bad_json(self):
        self._err(FakeSession(FakeResponse(200, {"choices": []})))
        e = self._err(FakeSession(FakeResponse(200, ok_body(f"no json here {FAKE_KEY}"))))
        self.assertEqual(e.reason, "bad_json")

    def test_config_repr_hides_key(self):
        self.assertNotIn(FAKE_KEY, repr(CONFIG))
        self.assertNotIn(FAKE_KEY, str(CONFIG))


class LoadConfigTest(unittest.TestCase):
    def test_defaults_and_env(self):
        import os
        from unittest import mock
        with mock.patch.dict(os.environ, {"BAZE_API_KEY": " k ", "BAZE_BASE_URL": "https://x.invalid/gw/",
                                          "VISION_MODEL": ""}, clear=False):
            c = furniture.load_config(env_path=Path(__file__).with_name("does-not-exist.env"))
        self.assertEqual(c.api_key, "k")
        self.assertEqual(c.base_url, "https://x.invalid/gw")
        self.assertEqual(c.vision_model, furniture.DEFAULT_VISION_MODEL)


if __name__ == "__main__":
    unittest.main()


class SpaceHintTest(unittest.TestCase):
    """2026-12-01: 공간 종류(화장실·현관…) 힌트와 공간에 따라 달라지는 이름 읽기."""

    def test_new_types_and_aliases(self):
        for t in ("toilet", "basin", "shower", "bathtub", "shoe_cabinet", "boiler", "aircon"):
            self.assertIn(t, furniture.FURNITURE_TYPES)
        self.assertEqual(furniture.normalize_type("변기"), "toilet")
        self.assertEqual(furniture.normalize_type("air conditioner"), "aircon")
        self.assertEqual(furniture.normalize_type("shoe rack"), "shoe_cabinet")
        self.assertEqual(furniture.normalize_type("water heater"), "boiler")

    def test_space_dependent_aliases(self):
        self.assertEqual(furniture.normalize_type("sink", "bathroom"), "basin")
        self.assertEqual(furniture.normalize_type("싱크대", "bathroom"), "basin")
        self.assertEqual(furniture.normalize_type("sink", None), "kitchen")
        self.assertEqual(furniture.normalize_type("cabinet", "entrance"), "shoe_cabinet")
        self.assertEqual(furniture.normalize_type("cabinet", None), "shelf")
        self.assertEqual(furniture.normalize_type("sink", "unknown-space"), "kitchen")

    def test_prompt_mentions_space_and_common_items(self):
        p = furniture.build_prompt("bathroom")
        self.assertIn("화장실", p)
        self.assertIn("toilet(변기)", p)
        self.assertEqual(furniture.build_prompt("weird"), furniture.build_prompt(None))
        self.assertEqual(furniture.PROMPT, furniture.build_prompt(None))

    def test_parse_and_detect_use_space(self):
        content = '{"items": [{"type": "sink", "label": "세면대", "start": 30, "end": 50}], "openings": []}'
        self.assertEqual(furniture.parse_response(content, "bathroom")["items"][0]["type"], "basin")
        s = FakeSession(FakeResponse(200, ok_body(content)))
        r = furniture.detect_furniture(pano(), CONFIG, session=s, space="bathroom")
        self.assertEqual(r["items"][0]["type"], "basin")
        text = s.calls[0][1]["json"]["messages"][0]["content"][0]["text"]
        self.assertIn("화장실", text)
