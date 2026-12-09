"""app.py 화면 흐름 테스트 — Streamlit AppTest로 브라우저 없이 실행한다. 실제 API는 호출하지 않는다.

저장 파일은 테스트마다 새 임시 폴더(FRIDGE_DATA_DIR)에 쓰므로 실제 data/ 폴더는 건드리지 않는다.
실행: python -m unittest discover -s tests -v   (Study-04 폴더에서)
"""
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from streamlit.testing.v1 import AppTest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import storage  # noqa: E402
from test_vision import FakeResponse, ok_body  # noqa: E402

APP = str(Path(__file__).resolve().parents[1] / "app.py")
ENV = {"BAZE_API_KEY": "test-only-key", "VISION_MODEL": "v", "TEXT_MODEL": "t", "APP_PASSWORD": ""}
PAGE_HOME = ":material/space_dashboard: 대시보드"
PAGE_SCAN = ":material/photo_camera: 재료 인식"
PAGE_RECIPE = ":material/restaurant_menu: 레시피 추천"
PAGE_SAVED = ":material/bookmarks: 나의 레시피"
PAGE_PROFILE = ":material/person: 프로필"
TRY = "체험하기 (로그인 없이)"
RECOGNIZED = [
    {"name": "계란", "quantity": "6개", "state": "신선"},
    {"name": "대파", "quantity": "1대", "state": ""},
    {"name": "두부", "quantity": "", "state": ""},
]
MODEL_ANSWER = {"recipes": [
    {"name": "대파 계란말이", "summary": "간단한 반찬", "ingredients": {"have": ["계란 3개", "대파"], "need": ["소금"]},
     "steps": ["계란을 푼다", "대파를 썬다", "말아 가며 굽는다"], "minutes": 15, "difficulty": "쉬움"},
    {"name": "두부 계란국", "summary": "따뜻한 국", "ingredients": {"have": ["두부", "계란"], "need": ["국간장"]},
     "steps": ["물을 끓인다", "두부를 넣는다", "계란을 푼다"], "minutes": 20, "difficulty": "쉬움"},
]}


class AppTestCase(unittest.TestCase):
    """환경 변수와 임시 저장 폴더를 준비한다."""

    env = ENV

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data_dir = Path(tmp.name)
        patcher = mock.patch.dict(os.environ, {**self.env, "FRIDGE_DATA_DIR": tmp.name})
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_app(self, user="demo", **state):
        """user=None이면 로그인 전 상태로 연다."""
        at = AppTest.from_file(APP, default_timeout=30)
        if user:
            at.session_state["user"] = user
        for k, v in state.items():
            at.session_state[k] = v
        return at.run()

    @staticmethod
    def button(at, label):
        return next(b for b in at.button if b.label == label)

    def store(self):
        return storage.Store(self.data_dir)


class HandoffTest(AppTestCase):
    """1단계에서 인식한 재료를 2단계 레시피 추천으로 넘길 수 있는지."""

    def test_recognized_ingredients_move_to_recipe_page(self):
        at = self.run_app(ingredients=RECOGNIZED, nav=PAGE_SCAN)
        self.assertFalse(at.exception)
        at = self.button(at, "이 재료로 레시피 추천받기").click().run()
        self.assertFalse(at.exception)
        self.assertEqual(at.session_state["nav"], PAGE_RECIPE)
        self.assertEqual(at.multiselect[0].value, ["계란", "대파", "두부"])
        self.assertFalse(self.button(at, "레시피 추천받기").disabled)

    def test_handoff_keeps_manually_added_ingredients(self):
        at = self.run_app(ingredients=RECOGNIZED, pantry=["버터"], nav=PAGE_SCAN)
        at = self.button(at, "이 재료로 레시피 추천받기").click().run()
        self.assertEqual(at.multiselect[0].value, ["버터", "계란", "대파", "두부"])

    def test_recipe_page_without_photo_disables_button_until_ingredients(self):
        at = self.run_app(nav=PAGE_RECIPE)
        self.assertFalse(at.exception)
        self.assertTrue(self.button(at, "레시피 추천받기").disabled)  # F2-6: 재료가 없으면 비활성화
        at = at.multiselect[0].set_value(["감자"]).run()
        self.assertFalse(self.button(at, "레시피 추천받기").disabled)

    def test_ingredients_survive_page_switch(self):
        at = self.run_app(nav=PAGE_RECIPE)
        at = at.multiselect[0].set_value(["감자", "양파"]).run()
        at = at.radio[0].set_value(PAGE_SCAN).run()
        at = at.radio[0].set_value(PAGE_RECIPE).run()
        self.assertEqual(at.multiselect[0].value, ["감자", "양파"])
        self.assertEqual(len(at.warning), 0)  # 기본값·세션 값이 겹친다는 Streamlit 경고가 없어야 함


class PasswordGateTest(AppTestCase):
    """인터넷에 올렸을 때 크레딧을 지키는 접속 비밀번호(APP_PASSWORD)."""

    env = {**ENV, "APP_PASSWORD": "open-sesame"}

    def test_locked_until_correct_password(self):
        at = self.run_app(user=None)
        self.assertFalse(at.exception)
        self.assertEqual(len(at.radio), 0)  # 메뉴(본 화면)가 아직 안 보임
        self.assertEqual(len(at.tabs), 0)  # 로그인 화면도 아직 안 보임
        at.text_input[0].set_value("wrong")
        at = at.button[0].click().run()
        self.assertEqual(len(at.tabs), 0)
        self.assertTrue(any("맞지 않습니다" in e.value for e in at.error))
        at.text_input[0].set_value("open-sesame")
        at = at.button[0].click().run()
        self.assertTrue(at.session_state["authed"])
        self.assertEqual(len(at.tabs), 2)  # 통과하면 로그인 화면(로그인·회원가입 탭)

    def test_gate_comes_before_saved_login(self):
        at = self.run_app(user="demo")  # 로그인 기록이 있어도 접속 비밀번호가 먼저
        self.assertEqual(len(at.radio), 0)

    def test_no_password_means_open(self):
        with mock.patch.dict(os.environ, {"APP_PASSWORD": ""}):
            at = self.run_app(user=None)
        self.assertEqual(len(at.tabs), 2)


class LoginTest(AppTestCase):
    """F3-1, F3-2: 로그인 화면, 데모 계정, 회원가입 → 로그아웃 → 로그인."""

    def test_login_screen_comes_first(self):
        at = self.run_app(user=None)
        self.assertFalse(at.exception)
        self.assertEqual(len(at.radio), 0)  # 로그인 전에는 메뉴가 없다
        try_button = self.button(at, TRY)
        self.assertEqual(try_button.proto.type, "primary")  # 처음 온 사람이 누를 버튼이 화면의 주 버튼
        self.assertEqual([b.label for b in at.button if b.proto.type == "primary"], [TRY])

    def test_demo_button(self):
        at = self.run_app(user=None)
        at = self.button(at, TRY).click().run()
        self.assertFalse(at.exception)
        self.assertEqual(at.session_state["user"], storage.DEMO_ID)
        self.assertEqual(at.radio[0].value, PAGE_HOME)
        self.assertTrue(any("체험 손님" in m.value for m in at.sidebar.markdown))

    def test_signup_logout_login(self):
        at = self.run_app(user=None)
        at.text_input(key="signup_id").set_value("cook_01")
        at.text_input(key="signup_pw").set_value("secret123")
        at.text_input(key="signup_pw2").set_value("secret123")
        at.text_input(key="signup_nick").set_value("요리왕")
        at = self.button(at, "가입하고 시작하기").click().run()
        self.assertFalse(at.exception)
        self.assertEqual(at.session_state["user"], "cook_01")
        self.assertTrue(any("요리왕" in m.value for m in at.sidebar.markdown))
        self.assertNotIn("secret123", (self.data_dir / "users.json").read_text(encoding="utf-8"))

        at = self.button(at, "로그아웃").click().run()
        self.assertEqual(len(at.radio), 0)
        self.assertNotIn("user", at.session_state)

        at.text_input(key="login_id").set_value("cook_01")
        at.text_input(key="login_pw").set_value("wrong-pw")
        at = self.button(at, "로그인").click().run()
        self.assertEqual(len(at.radio), 0)
        self.assertTrue(any(storage.LOGIN_FAILED in e.value and "회원가입" in e.value for e in at.error))  # 다음 할 일도 안내

        at.text_input(key="login_pw").set_value("secret123")
        at = self.button(at, "로그인").click().run()
        self.assertEqual(at.session_state["user"], "cook_01")
        self.assertEqual(len(at.radio), 1)

    def test_signup_errors_are_shown(self):
        self.store().sign_up("taken", "secret123", "먼저 온 사람")
        at = self.run_app(user=None)
        at.text_input(key="signup_id").set_value("taken")
        at.text_input(key="signup_pw").set_value("secret123")
        at.text_input(key="signup_pw2").set_value("secret123")
        at.text_input(key="signup_nick").set_value("나중에 온 사람")
        at = self.button(at, "가입하고 시작하기").click().run()
        self.assertNotIn("user", at.session_state)
        self.assertTrue(any("이미 쓰고 있는 아이디" in e.value for e in at.error))

    def test_signup_password_confirmation(self):
        """UX: 비밀번호 찾기가 없으니 확인 칸이 다르면 가입하지 않는다."""
        at = self.run_app(user=None)
        at.text_input(key="signup_id").set_value("typo_user")
        at.text_input(key="signup_pw").set_value("secret123")
        at.text_input(key="signup_pw2").set_value("secret124")
        at.text_input(key="signup_nick").set_value("오타")
        at = self.button(at, "가입하고 시작하기").click().run()
        self.assertNotIn("user", at.session_state)
        self.assertTrue(any("서로 달라요" in e.value for e in at.error))
        self.assertIsNone(self.store().get_user("typo_user"))

    def test_logout_clears_personal_data(self):
        at = self.run_app(ingredients=RECOGNIZED, pantry=["버터"], nav=PAGE_SCAN)
        at = self.button(at, "로그아웃").click().run()
        for key in ("user", "ingredients", "pantry", "nav"):
            self.assertNotIn(key, at.session_state)

    def test_deleted_account_logs_out(self):
        at = self.run_app(user="ghost")  # 파일에 없는 계정(클라우드 재시작 등)
        self.assertFalse(at.exception)
        self.assertEqual(len(at.radio), 0)
        self.assertNotIn("user", at.session_state)


class SaveFlowTest(AppTestCase):
    """F3-3~F3-5: 데모 계정으로 1→2→3단계를 이어서 실행(레시피 생성 API 응답은 가짜)."""

    def test_scan_recipe_save_cook_dashboard(self):
        at = self.run_app(ingredients=RECOGNIZED, nav=PAGE_SCAN)  # 1단계 결과가 있다고 보고 시작
        at = self.button(at, "이 재료로 레시피 추천받기").click().run()
        fake = FakeResponse(200, ok_body(json.dumps(MODEL_ANSWER, ensure_ascii=False)))
        with mock.patch("requests.post", return_value=fake) as post:
            at = self.button(at, "레시피 추천받기").click().run()
        self.assertFalse(at.exception)
        self.assertEqual(post.call_count, 1)
        self.assertEqual(len(at.session_state["recipes"]), 2)

        # 저장 → 버튼이 '저장됨'으로 바뀌고, 다시 저장되지 않는다
        at = at.button(key="save_0").click().run()
        self.assertTrue(at.button(key="save_0").disabled)
        self.assertEqual(at.button(key="save_0").label, "저장됨")
        self.assertFalse(at.button(key="save_1").disabled)
        self.assertEqual(len(self.store().list_recipes("demo")), 1)

        # 나의 레시피: 펼쳐 보기 · 만들어 봤어요(+1)
        at = at.radio[0].set_value(PAGE_SAVED).run()
        self.assertEqual(len(at.main.expander), 1)
        self.assertIn("대파 계란말이", at.main.expander[0].label)
        rid = self.store().list_recipes("demo")[0]["id"]
        self.assertFalse(any(b.key == f"cooked_{rid}" for b in at.button))  # 접혀 있으면 내용을 그리지 않는다(리뷰 B5)
        at.session_state[f"open_{rid}"] = True  # 브라우저에서 펼친 것과 같음
        at = at.run()
        at = at.button(key=f"cooked_{rid}").click().run()
        at = at.button(key=f"cooked_{rid}").click().run()  # 누른 뒤에도 펼쳐져 있어 바로 또 누를 수 있다(리뷰 B2)
        self.assertEqual(self.store().list_recipes("demo")[0]["cooked"], 2)
        self.assertTrue(any("요리 2번" in m.value for m in at.main.markdown))
        self.assertIn("요리 2번째", at.toast[0].value)

        # 대시보드에 반영
        at = at.radio[0].set_value(PAGE_HOME).run()
        metrics = {m.label: m.value for m in at.metric}
        self.assertEqual(metrics["저장한 레시피"], "1개")
        self.assertEqual(metrics["요리 횟수"], "2번")
        self.assertTrue(any("대파 · 1" in m.value for m in at.markdown))  # 자주 쓰는 재료 태그

        # 삭제
        at = at.radio[0].set_value(PAGE_SAVED).run()
        at.session_state[f"open_{rid}"] = True
        at = at.run()
        at = at.button(key=f"delete_{rid}").click().run()  # 바로 지우지 않고 한 번 더 묻는다
        self.assertEqual(len(self.store().list_recipes("demo")), 1)
        self.assertTrue(any("되돌릴 수 없어요" in w.value for w in at.warning))
        at = at.button(key=f"delete_no_{rid}").click().run()  # 취소
        self.assertEqual(len(self.store().list_recipes("demo")), 1)
        self.assertFalse(any("되돌릴 수 없어요" in w.value for w in at.warning))
        at = at.button(key=f"delete_{rid}").click().run()
        at = at.button(key=f"delete_yes_{rid}").click().run()
        self.assertEqual(self.store().list_recipes("demo"), [])
        self.assertEqual(len(at.main.expander), 0)

    def test_saved_state_survives_new_session(self):
        """새로 접속해도(세션이 바뀌어도) 저장한 레시피는 파일에 남아 있다."""
        store = self.store()
        store.ensure_demo()
        store.save_recipe("demo", {"name": "김치볶음밥", "steps": ["볶는다"], "have": ["김치"]})
        at = self.run_app(nav=PAGE_SAVED)
        self.assertEqual(len(at.main.expander), 1)
        at = self.run_app(nav=PAGE_HOME)
        self.assertEqual({m.label: m.value for m in at.metric}["저장한 레시피"], "1개")

    def test_model_text_in_toast_is_escaped(self):
        """리뷰 R1: 토스트도 마크다운을 해석하므로 모델이 만든 요리 이름은 escape_markdown을 거친다."""
        store = self.store()
        store.ensure_demo()
        entry, _ = store.save_recipe("demo", {"name": "**굵게** [링크](http://x)", "steps": ["a"]})
        at = self.run_app(nav=PAGE_SAVED, **{f"open_{entry['id']}": True})
        at = at.button(key=f"cooked_{entry['id']}").click().run()
        self.assertIn(r"\*\*굵게\*\* \[링크\]\(http", at.toast[0].value)

    def test_empty_dashboard_has_next_steps(self):
        at = self.run_app()
        self.assertEqual(at.radio[0].value, PAGE_HOME)
        at = self.button(at, "냉장고 사진으로 시작").click().run()
        self.assertEqual(at.radio[0].value, PAGE_SCAN)


class ProfileTest(AppTestCase):
    """F3-6: 선호 요리 종류가 레시피 추천의 기본값이 된다."""

    def test_favorite_cuisine_becomes_default(self):
        self.store().sign_up("alice", "secret123", "앨리스")
        at = self.run_app(user="alice", nav=PAGE_PROFILE)
        self.assertFalse(at.exception)
        at.text_input[0].set_value("요리하는 앨리스")
        at.button_group[0].set_value("일식")
        at = self.button(at, "저장").click().run()
        self.assertFalse(at.exception)
        self.assertEqual(self.store().get_user("alice")["nickname"], "요리하는 앨리스")
        self.assertEqual(at.session_state["opt_cuisine"], "일식")
        self.assertTrue(any("요리하는 앨리스" in m.value for m in at.sidebar.markdown))  # 사이드바도 바로 바뀜
        self.assertIn("일식", at.toast[0].value)
        at = at.radio[0].set_value(PAGE_RECIPE).run()
        self.assertEqual(at.button_group[0].value, "일식")

    def test_login_uses_saved_favorite(self):
        store = self.store()
        store.sign_up("alice", "secret123", "앨리스")
        store.update_profile("alice", "앨리스", "중식")
        at = self.run_app(user=None)
        at.text_input(key="login_id").set_value("alice")
        at.text_input(key="login_pw").set_value("secret123")
        at = self.button(at, "로그인").click().run()
        at = at.radio[0].set_value(PAGE_RECIPE).run()
        self.assertEqual(at.button_group[0].value, "중식")


class ErrorMessageTest(AppTestCase):
    """UX: 오류 문구 뒤에 '지금 무엇을 하면 되는지'를 붙인다."""

    def generate_with(self, response):
        at = self.run_app(nav=PAGE_RECIPE, pantry=["계란"])
        with mock.patch("requests.post", return_value=response):
            return self.button(at, "레시피 추천받기").click().run()

    def test_config_error_mentions_admin(self):
        at = self.generate_with(FakeResponse(401, {"error": {"message": "bad key"}}))
        self.assertFalse(at.exception)
        self.assertTrue(any("API 키" in e.value and "앱 관리자" in e.value for e in at.error))

    def test_temporary_error_says_try_again(self):
        at = self.generate_with(FakeResponse(503, {}))
        self.assertTrue(any("다시 눌러" in e.value and "자동으로 다시 보내지는 않아요" in e.value for e in at.error))

    def test_bad_format_keeps_raw_answer(self):
        at = self.generate_with(FakeResponse(200, ok_body("레시피를 못 만들겠어요")))
        self.assertTrue(any("한 번 더" in e.value for e in at.error))
        self.assertIn("못 만들겠어요", at.session_state["recipe_raw"])


class BrokenFileAppTest(AppTestCase):
    def test_app_survives_broken_files(self):
        """완료 기준: 깨진 JSON 파일에서 시작해도 앱이 죽지 않는다."""
        (self.data_dir / "users.json").write_text("{깨진", encoding="utf-8")
        (self.data_dir / "recipes.json").write_text("[[[", encoding="utf-8")
        with self.assertLogs("storage", "WARNING"):
            at = self.run_app()
        self.assertFalse(at.exception)
        self.assertEqual(at.radio[0].value, PAGE_HOME)
        self.assertTrue((self.data_dir / "users.json.bak").exists())
        self.assertTrue(any(".bak" in w.value for w in at.warning))


if __name__ == "__main__":
    unittest.main()
