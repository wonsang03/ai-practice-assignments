"""backup.py(백업·복원) 테스트 — 임시 폴더에 가짜 프로젝트를 만들어서 한다. 실제 Study-04는 건드리지 않는다.

실행: python -m unittest discover -s tests -v   (Study-04 폴더에서)
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import backup  # noqa: E402

T1 = datetime(2026, 12, 8, 19, 0, 0)
T2 = datetime(2026, 12, 8, 19, 5, 0)


class BackupTestCase(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "Study-04"
        self.write("app.py", "print('v1')")
        self.write("tests/test_x.py", "# test")
        self.write(".env", "BAZE_API_KEY=secret-value")
        self.write(".env.local", "X=1")
        self.write(".env.example", "BAZE_API_KEY=")
        self.write(".streamlit/config.toml", "[theme]")
        self.write(".streamlit/secrets.toml", 'BAZE_API_KEY = "secret-value"')
        self.write("data/users.json", "{}")
        self.write("__pycache__/app.cpython-313.pyc", "bin")
        self.write("tests/__pycache__/t.pyc", "bin")

    def write(self, rel, text):
        p = self.root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")

    def read(self, rel):
        return (self.root / rel).read_text(encoding="utf-8")


class CreateTest(BackupTestCase):
    def test_backup_copies_project_but_not_secrets_or_data(self):
        name = backup.create_backup(self.root, "3단계 완료", now=T1)
        self.assertEqual(name, "20261208-190000-3단계_완료")
        files = self.root / "backup" / name / "files"
        copied = sorted(p.relative_to(files).as_posix() for p in files.rglob("*") if p.is_file())
        self.assertEqual(copied, [".env.example", ".streamlit/config.toml", "app.py", "tests/test_x.py"])
        manifest = json.loads((self.root / "backup" / name / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["note"], "3단계 완료")
        for p in (self.root / "backup").rglob("*"):  # API 키는 백업 어디에도 없다
            if p.is_file():
                self.assertNotIn("secret-value", p.read_text(encoding="utf-8"))

    def test_backup_does_not_include_older_backups(self):
        first = backup.create_backup(self.root, now=T1)
        second = backup.create_backup(self.root, now=T2)
        self.assertFalse((self.root / "backup" / second / "files" / "backup").exists())
        self.assertNotEqual(first, second)

    def test_same_second_gets_new_name(self):
        a = backup.create_backup(self.root, now=T1)
        b = backup.create_backup(self.root, now=T1)
        self.assertEqual((a, b), ("20261208-190000", "20261208-190000-2"))

    def test_list_newest_first_and_skips_junk(self):
        backup.create_backup(self.root, "처음", now=T1)
        backup.create_backup(self.root, now=T2)
        (self.root / "backup" / "아무폴더").mkdir()
        listed = backup.list_backups(self.root)
        self.assertEqual([b["name"] for b in listed], ["20261208-190500", "20261208-190000-처음"])
        self.assertEqual(listed[1]["files"], 4)
        self.assertEqual(listed[1]["note"], "처음")

    def test_list_without_backups(self):
        self.assertEqual(backup.list_backups(self.root), [])


class RestoreTest(BackupTestCase):
    def test_restore_brings_back_files_and_backs_up_first(self):
        name = backup.create_backup(self.root, now=T1)
        self.write("app.py", "print('v2 — 망가뜨림')")
        self.write("new_file.py", "# 백업 뒤에 생김")
        (self.root / "tests" / "test_x.py").unlink()
        self.write("data/users.json", '{"alice": {}}')  # 데이터는 복원 대상이 아니다
        self.write(".env", "BAZE_API_KEY=new-secret")

        result = backup.restore_backup(self.root, name, now=T2)
        self.assertEqual(self.read("app.py"), "print('v1')")
        self.assertTrue((self.root / "tests" / "test_x.py").exists())
        self.assertFalse((self.root / "new_file.py").exists())
        self.assertEqual(result["removed"], ["new_file.py"])
        self.assertEqual(self.read("data/users.json"), '{"alice": {}}')
        self.assertEqual(self.read(".env"), "BAZE_API_KEY=new-secret")

        # 되돌리기 직전 상태가 자동 백업돼 있어서, 원하면 다시 돌아갈 수 있다
        safety = result["safety"]
        self.assertIn("복원전", safety)
        self.assertEqual((self.root / "backup" / safety / "files" / "app.py").read_text(encoding="utf-8"),
                         "print('v2 — 망가뜨림')")
        backup.restore_backup(self.root, safety, now=datetime(2026, 12, 8, 19, 10))
        self.assertEqual(self.read("app.py"), "print('v2 — 망가뜨림')")
        self.assertTrue((self.root / "new_file.py").exists())

    def test_bad_names_are_rejected(self):
        backup.create_backup(self.root, now=T1)
        for bad in ("..", "../Study-04", "..\\x", "20261208-190000/../..", "C:\\Windows", "/etc", "", "없는백업",
                    "20261208-999999"):
            with self.subTest(name=bad):
                with self.assertRaises(backup.BackupError):
                    backup.restore_backup(self.root, bad)
        self.assertEqual(len(backup.list_backups(self.root)), 1)  # 실패하면 자동 백업도 만들지 않는다

    def test_secrets_inside_backup_are_not_restored(self):
        """누가 백업 폴더에 .env·data를 넣어 두어도 복원으로 덮어쓰지 않는다."""
        name = backup.create_backup(self.root, now=T1)
        files = self.root / "backup" / name / "files"
        (files / ".env").write_text("BAZE_API_KEY=planted", encoding="utf-8")
        (files / "data").mkdir()
        (files / "data" / "users.json").write_text('{"planted": {}}', encoding="utf-8")
        backup.restore_backup(self.root, name, now=T2)
        self.assertEqual(self.read(".env"), "BAZE_API_KEY=secret-value")
        self.assertEqual(self.read("data/users.json"), "{}")

    @unittest.skipUnless(hasattr(os, "symlink"), "심볼릭 링크를 만들 수 없는 환경")
    def test_symlink_in_backup_is_not_followed(self):
        name = backup.create_backup(self.root, now=T1)
        outside = self.root.parent / "outside.txt"
        outside.write_text("밖의 파일", encoding="utf-8")
        try:
            os.symlink(outside, self.root / "backup" / name / "files" / "link.txt")
        except (OSError, NotImplementedError):
            self.skipTest("이 PC에서는 심볼릭 링크를 만들 권한이 없음")
        backup.restore_backup(self.root, name, now=T2)
        self.assertFalse((self.root / "link.txt").exists())
        self.assertEqual(outside.read_text(encoding="utf-8"), "밖의 파일")


class CliTest(BackupTestCase):
    def run_cli(self, *args):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = backup.main(list(args), root=self.root)
        return code, out.getvalue()

    def test_backup_list_restore_commands(self):
        code, out = self.run_cli("backup", "첫", "백업")
        self.assertEqual(code, 0)
        self.assertIn("백업했습니다", out)
        name = backup.list_backups(self.root)[0]["name"]
        code, out = self.run_cli("list")
        self.assertIn(name, out)
        self.write("app.py", "print('v2')")
        code, out = self.run_cli("restore", name)
        self.assertEqual(code, 0)
        self.assertIn("되돌렸습니다", out)
        self.assertEqual(self.read("app.py"), "print('v1')")

    def test_errors_and_help(self):
        code, out = self.run_cli("restore", "../../x")
        self.assertEqual(code, 1)
        self.assertIn("[오류]", out)
        code, out = self.run_cli()
        self.assertEqual(code, 0)
        self.assertIn("python backup.py backup", out)
        self.assertEqual(self.run_cli("explode")[0], 2)


if __name__ == "__main__":
    unittest.main()
