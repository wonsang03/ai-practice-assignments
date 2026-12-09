"""storage.py(3단계) 테스트 — 임시 폴더에만 쓰고, 실제 data/ 폴더는 건드리지 않는다.

실행: python -m unittest discover -s tests -v   (Study-04 폴더에서)
"""
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import storage  # noqa: E402
from storage import AccountError, Store, StorageError  # noqa: E402

FAST = 1000  # 테스트에서는 해시 반복 횟수를 줄여 빠르게 돈다(실제 앱은 storage.ITERATIONS)

EGG_ROLL = {"name": "대파 계란말이", "summary": "간단한 반찬", "have": ["계란 3개", "대파"], "need": ["소금 약간"],
            "steps": ["계란을 푼다", "대파를 썬다", "말아 가며 굽는다"], "minutes": 15, "difficulty": "쉬움"}
FRIED_RICE = {"name": "김치볶음밥", "summary": "", "have": ["김치", "밥", "계란"], "need": ["식용유", "대파 1/2대"],
              "steps": ["김치를 볶는다", "밥을 넣는다"], "minutes": 20, "difficulty": "쉬움"}
TOFU_SOUP = {"name": "두부 된장국", "summary": "", "have": ["두부", "대파"], "need": ["된장 1큰술", "물"],
             "steps": ["물을 끓인다", "된장을 푼다"], "minutes": 15, "difficulty": "쉬움"}


class TempStoreTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name) / "data"
        self.store = Store(self.dir, iterations=FAST)


class AccountTest(TempStoreTest):
    def test_signup_logout_login(self):
        """완료 기준: 회원가입 → (로그아웃) → 로그인이 된다."""
        user = self.store.sign_up("Cook_01", "secret123", "요리왕")
        self.assertEqual(user["id"], "cook_01")  # 아이디는 소문자로 맞춘다
        self.assertEqual(user["nickname"], "요리왕")
        self.assertEqual(user["favorite_cuisine"], "상관없음")
        again = Store(self.dir, iterations=FAST).login(" cook_01 ", "secret123")  # 새 객체 = 앱을 다시 켠 것과 같음
        self.assertEqual(again["id"], "cook_01")
        self.assertFalse(again["demo"])

    def test_password_is_never_stored_in_plain_text(self):
        """F3-2: 저장 파일에 평문이 없고, 솔트 + pbkdf2 해시만 있다."""
        self.store.sign_up("alice", "my-plain-pw", "앨리스")
        self.store.sign_up("bob", "my-plain-pw", "밥")
        raw = (self.dir / "users.json").read_text(encoding="utf-8")
        self.assertNotIn("my-plain-pw", raw)
        users = json.loads(raw)
        self.assertNotEqual(users["alice"]["salt"], users["bob"]["salt"])  # 같은 비밀번호라도 솔트가 달라
        self.assertNotEqual(users["alice"]["hash"], users["bob"]["hash"])  # 해시도 다르다
        salt, digest = storage.hash_password("my-plain-pw", bytes.fromhex(users["alice"]["salt"]), FAST)
        self.assertEqual(digest, users["alice"]["hash"])

    def test_login_failure_does_not_say_which_part_is_wrong(self):
        self.store.sign_up("alice", "secret123", "앨리스")
        with self.assertRaises(AccountError) as wrong_pw:
            self.store.login("alice", "nope-nope")
        with self.assertRaises(AccountError) as no_user:
            self.store.login("nobody", "secret123")
        self.assertEqual(str(wrong_pw.exception), storage.LOGIN_FAILED)
        self.assertEqual(str(no_user.exception), storage.LOGIN_FAILED)

    def test_missing_user_still_spends_hash_time(self):
        """없는 아이디도 해시를 계산해서, 응답 시간으로 아이디가 있는지 알아낼 수 없게 한다."""
        with mock.patch.object(storage, "hash_password", wraps=storage.hash_password) as spy:
            with self.assertRaises(AccountError):
                self.store.login("nobody", "secret123")
        self.assertEqual(spy.call_count, 1)

    def test_empty_inputs(self):
        with self.assertRaises(AccountError) as ctx:
            self.store.login("", "")
        self.assertIn("모두 입력", str(ctx.exception))
        with self.assertRaises(AccountError):
            self.store.sign_up("alice", "", "앨리스")

    def test_signup_validation(self):
        cases = [("ab", "secret123", "닉"), ("한글아이디", "secret123", "닉"), ("alice", "123", "닉"),
                 ("alice", "secret123", "가" * 21)]
        for username, password, nickname in cases:
            with self.subTest(username=username, password=password):
                with self.assertRaises(AccountError):
                    self.store.sign_up(username, password, nickname)
        self.assertFalse((self.dir / "users.json").exists())  # 실패한 가입은 아무것도 쓰지 않는다

    def test_duplicate_username(self):
        self.store.sign_up("alice", "secret123", "앨리스")
        with self.assertRaises(AccountError) as ctx:
            self.store.sign_up("ALICE", "other-pw", "다른 사람")
        self.assertIn("이미 쓰고 있는 아이디", str(ctx.exception))
        self.assertEqual(self.store.login("alice", "secret123")["nickname"], "앨리스")  # 기존 계정은 그대로

    def test_demo_account(self):
        demo = self.store.ensure_demo()
        self.assertEqual(demo["id"], storage.DEMO_ID)
        self.assertTrue(demo["demo"])
        self.assertEqual(self.store.ensure_demo(), demo)  # 두 번 불러도 하나만
        with self.assertRaises(AccountError):  # 데모 아이디로는 가입할 수 없다
            self.store.sign_up("demo", "secret123", "가짜 데모")
        with self.assertRaises(AccountError):  # 비밀번호가 없는 계정이라 로그인 창으로는 못 들어간다
            self.store.login("demo", "")
        with self.assertRaises(AccountError):
            self.store.login("demo", "anything")

    def test_profile_update(self):
        """F3-6: 닉네임과 선호 요리 종류를 바꾼다."""
        self.store.sign_up("alice", "secret123", "앨리스")
        user = self.store.update_profile("alice", " 요리하는 앨리스 ", "일식")
        self.assertEqual((user["nickname"], user["favorite_cuisine"]), ("요리하는 앨리스", "일식"))
        self.assertEqual(self.store.get_user("alice")["favorite_cuisine"], "일식")
        for nickname, cuisine in (("", "한식"), ("닉", "프랑스식"), ("가" * 21, "한식")):
            with self.subTest(nickname=nickname, cuisine=cuisine):
                with self.assertRaises(AccountError):
                    self.store.update_profile("alice", nickname, cuisine)
        self.assertTrue(self.store.login("alice", "secret123"))  # 프로필을 바꿔도 비밀번호는 그대로

    def test_get_unknown_user(self):
        self.assertIsNone(self.store.get_user("ghost"))


class RecipeTest(TempStoreTest):
    def setUp(self):
        super().setUp()
        self.store.sign_up("alice", "secret123", "앨리스")

    def test_save_and_duplicate(self):
        """F3-3: 같은 레시피를 두 번 저장하지 않는다(띄어쓰기만 다른 것도 같은 레시피)."""
        entry, created = self.store.save_recipe("alice", EGG_ROLL, servings=2)
        self.assertTrue(created)
        self.assertEqual(entry["cooked"], 0)
        self.assertEqual(entry["servings"], 2)
        same = {**EGG_ROLL, "name": "대파계란말이", "steps": [s + " " for s in EGG_ROLL["steps"]]}
        again, created = self.store.save_recipe("alice", same)
        self.assertFalse(created)
        self.assertEqual(again["id"], entry["id"])
        self.assertEqual(len(self.store.list_recipes("alice")), 1)

    def test_same_name_but_different_steps_is_another_recipe(self):
        self.store.save_recipe("alice", EGG_ROLL)
        _, created = self.store.save_recipe("alice", {**EGG_ROLL, "steps": ["전자레인지에 돌린다"]})
        self.assertTrue(created)

    def test_recipes_are_per_user(self):
        """데모 계정·다른 사용자 데이터와 섞이지 않는다."""
        self.store.ensure_demo()
        self.store.save_recipe("alice", EGG_ROLL)
        self.store.save_recipe(storage.DEMO_ID, FRIED_RICE)
        self.assertEqual([e["recipe"]["name"] for e in self.store.list_recipes("alice")], ["대파 계란말이"])
        self.assertEqual([e["recipe"]["name"] for e in self.store.list_recipes("demo")], ["김치볶음밥"])
        saved = json.loads((self.dir / "recipes.json").read_text(encoding="utf-8"))
        self.assertEqual(set(saved), {"alice", "demo"})

    def test_newest_first(self):
        with mock.patch.object(storage, "now_iso", side_effect=["2026-12-01T10:00:00+09:00", "2026-12-02T10:00:00+09:00"]):
            self.store.save_recipe("alice", EGG_ROLL)
            self.store.save_recipe("alice", FRIED_RICE)
        self.assertEqual([e["recipe"]["name"] for e in self.store.list_recipes("alice")], ["김치볶음밥", "대파 계란말이"])

    def test_delete(self):
        """F3-4: 삭제."""
        entry, _ = self.store.save_recipe("alice", EGG_ROLL)
        self.store.save_recipe("alice", FRIED_RICE)
        self.assertTrue(self.store.delete_recipe("alice", entry["id"]))
        self.assertFalse(self.store.delete_recipe("alice", entry["id"]))  # 이미 지운 것
        self.assertEqual([e["recipe"]["name"] for e in self.store.list_recipes("alice")], ["김치볶음밥"])
        _, created = self.store.save_recipe("alice", EGG_ROLL)  # 지운 뒤에는 다시 저장할 수 있다
        self.assertTrue(created)

    def test_mark_cooked(self):
        """F3-4: '만들어 봤어요'를 누를 때마다 요리 횟수 +1."""
        entry, _ = self.store.save_recipe("alice", EGG_ROLL)
        self.assertEqual(self.store.mark_cooked("alice", entry["id"]), 1)
        self.assertEqual(self.store.mark_cooked("alice", entry["id"]), 2)
        self.assertEqual(self.store.list_recipes("alice")[0]["cooked"], 2)
        self.assertIsNone(self.store.mark_cooked("alice", "no-such-id"))
        self.assertIsNone(self.store.mark_cooked("bob", entry["id"]))  # 남의 레시피는 못 건드린다

    def test_recipe_without_steps_is_rejected(self):
        with self.assertRaises(StorageError):
            self.store.save_recipe("alice", {"name": "빈 레시피", "steps": []})

    def test_save_limit(self):
        with mock.patch.object(storage, "MAX_SAVED", 2):
            self.store.save_recipe("alice", EGG_ROLL)
            self.store.save_recipe("alice", FRIED_RICE)
            with self.assertRaises(StorageError):
                self.store.save_recipe("alice", TOFU_SOUP)
            _, created = self.store.save_recipe("alice", EGG_ROLL)  # 이미 있는 것은 한도와 상관없이 '이미 저장'
            self.assertFalse(created)

    def test_parallel_saves_are_not_lost(self):
        """여러 사용자(스레드)가 동시에 저장해도 서로의 기록을 덮어쓰지 않는다."""
        recipes = [{**EGG_ROLL, "name": f"요리{i}"} for i in range(12)]
        threads = [threading.Thread(target=self.store.save_recipe, args=("alice", r)) for r in recipes]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(len(self.store.list_recipes("alice")), 12)


class DashboardTest(TempStoreTest):
    def test_stats(self):
        """F3-5: 저장 수, 요리 횟수 합, 자주 쓰는 재료 상위 5개, 최근 저장."""
        self.store.sign_up("alice", "secret123", "앨리스")
        stamps = ["2026-12-01T10:00:00+09:00", "2026-12-02T10:00:00+09:00", "2026-12-03T10:00:00+09:00",
                  "2026-12-03T11:00:00+09:00", "2026-12-03T11:00:00+09:00"]
        with mock.patch.object(storage, "now_iso", side_effect=stamps):
            e1, _ = self.store.save_recipe("alice", EGG_ROLL)
            e2, _ = self.store.save_recipe("alice", FRIED_RICE)
            self.store.save_recipe("alice", TOFU_SOUP)
            self.store.mark_cooked("alice", e1["id"])
            self.store.mark_cooked("alice", e1["id"])
        with mock.patch.object(storage, "now_iso", return_value="2026-12-04T09:00:00+09:00"):
            self.store.mark_cooked("alice", e2["id"])
        s = self.store.dashboard("alice")
        self.assertEqual(s["saved"], 3)
        self.assertEqual(s["cooked"], 3)
        top = dict(s["top_ingredients"])
        self.assertEqual(top["대파"], 3)  # '대파', '대파 1/2대'는 같은 재료
        self.assertEqual(top["계란"], 2)  # '계란 3개', '계란'
        self.assertNotIn("소금", top)  # 기본 양념은 통계에서 뺀다
        self.assertNotIn("물", top)
        self.assertEqual(s["top_ingredients"][0], ("대파", 3))
        self.assertLessEqual(len(s["top_ingredients"]), 5)
        self.assertEqual([e["recipe"]["name"] for e in s["recent"]], ["두부 된장국", "김치볶음밥", "대파 계란말이"])
        self.assertEqual(s["most_cooked"]["recipe"]["name"], "대파 계란말이")

    def test_top_five_only(self):
        names = ["계란", "대파", "두부", "양파", "감자", "당근", "버섯"]
        entries = [{"recipe": storage.normalize_recipe({"name": f"r{i}", "have": names[:i + 1], "steps": ["a"]}),
                    "cooked": 0} for i in range(7)]
        s = storage.compute_stats(entries)
        self.assertEqual(s["top_ingredients"], [("계란", 7), ("대파", 6), ("두부", 5), ("양파", 4), ("감자", 3)])
        self.assertIsNone(s["most_cooked"])  # 아직 만든 요리가 없음

    def test_empty(self):
        s = self.store.dashboard("nobody")
        self.assertEqual((s["saved"], s["cooked"], s["top_ingredients"], s["recent"]), (0, 0, [], []))


class BrokenFileTest(TempStoreTest):
    """완료 기준: 깨진 JSON 파일에서 시작해도 죽지 않는다. 깨진 파일은 *.bak로 남는다."""

    def write(self, name, text):
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / name).write_text(text, encoding="utf-8")

    def test_broken_users_json(self):
        self.write("users.json", '{"alice": {"nickname": "앨')
        with self.assertLogs("storage", "WARNING"):  # 콘솔에 경고를 남긴다
            self.assertIsNone(self.store.get_user("alice"))  # 죽지 않고 빈 데이터
        self.assertTrue((self.dir / "users.json.bak").exists())
        self.assertEqual(self.store.recovered, ["users.json.bak"])
        self.store.sign_up("alice", "secret123", "앨리스")  # 새로 시작할 수 있다
        self.assertEqual(self.store.login("alice", "secret123")["nickname"], "앨리스")
        self.assertIn('"nickname": "앨', (self.dir / "users.json.bak").read_text(encoding="utf-8"))  # 원본 보존

    def test_broken_recipes_json_and_second_backup(self):
        self.write("recipes.json.bak", "예전 백업")
        self.write("recipes.json", "\x00\x01 not json")
        with self.assertLogs("storage", "WARNING"):
            self.assertEqual(self.store.list_recipes("alice"), [])
        self.assertTrue((self.dir / "recipes.json.1.bak").exists())  # 예전 .bak를 덮어쓰지 않는다
        self.assertEqual((self.dir / "recipes.json.bak").read_text(encoding="utf-8"), "예전 백업")

    def test_wrong_shapes_are_ignored(self):
        self.write("users.json", "[1, 2, 3]")  # 객체가 아니면 깨진 파일로 본다
        with self.assertLogs("storage", "WARNING"):
            self.assertIsNone(self.store.get_user("alice"))
        self.write("recipes.json", json.dumps({"alice": [42, {"recipe": "x"}, {"recipe": {"name": "남은 요리",
                                                                                         "steps": ["a"], "minutes": "많이"}}],
                                               "bob": "not a list"}, ensure_ascii=False))
        entries = self.store.list_recipes("alice")
        self.assertEqual(len(entries), 1)  # 쓸 수 있는 항목만 남긴다
        self.assertEqual(entries[0]["recipe"]["name"], "남은 요리")
        self.assertIsNone(entries[0]["recipe"]["minutes"])
        self.assertTrue(entries[0]["id"])  # id가 없으면 내용으로 다시 만든다
        self.assertEqual(self.store.mark_cooked("alice", entries[0]["id"]), 1)

    def test_bad_encoding(self):
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / "users.json").write_bytes("{\"a\": 1}".encode("utf-16"))
        with self.assertLogs("storage", "WARNING"):
            self.assertIsNone(self.store.get_user("a"))
        self.assertTrue((self.dir / "users.json.bak").exists())


class AtomicWriteTest(TempStoreTest):
    def test_failed_write_keeps_old_file_and_leaves_no_temp(self):
        """쓰는 도중 실패해도 원래 파일은 그대로이고 임시 파일도 남지 않는다."""
        self.store.sign_up("alice", "secret123", "앨리스")
        before = (self.dir / "users.json").read_text(encoding="utf-8")
        with mock.patch.object(storage.json, "dump", side_effect=OSError("disk full")):
            with self.assertRaises(StorageError):
                self.store.sign_up("bob", "secret123", "밥")
        self.assertEqual((self.dir / "users.json").read_text(encoding="utf-8"), before)
        self.assertEqual(sorted(p.name for p in self.dir.iterdir()), ["users.json"])

    def test_replace_retries_on_windows_lock(self):
        calls = []

        def flaky(src, dst):
            calls.append(src)
            if len(calls) < 3:
                raise PermissionError("locked")

        with mock.patch.object(storage.os, "replace", side_effect=flaky), mock.patch.object(storage.time, "sleep"):
            storage._replace("a", "b")
        self.assertEqual(len(calls), 3)

    def test_data_dir_from_environment(self):
        with mock.patch.dict("os.environ", {"FRIDGE_DATA_DIR": str(self.dir / "env")}):
            self.assertEqual(Store().dir, self.dir / "env")
        self.assertEqual(Store(self.dir).dir, self.dir)


if __name__ == "__main__":
    unittest.main()
