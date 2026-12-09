"""3단계: 회원 정보와 저장한 레시피를 JSON 파일로 보관하는 로직 (화면과 무관, 테스트 대상)

- data/users.json   {"<아이디>": {"nickname", "salt", "hash", "iterations", "favorite_cuisine", "created_at"}}
- data/recipes.json {"<아이디>": [{"id", "saved_at", "cooked", "servings", "recipe": {2단계 레시피}}]}

비밀번호는 평문으로 저장하지 않는다(무작위 솔트 + hashlib.pbkdf2_hmac).
파일은 같은 폴더의 임시 파일에 다 쓴 뒤 os.replace로 바꿔치기해서, 쓰는 도중에 앱이 꺼져도 반쯤 쓴 파일이 남지 않는다.
깨진 파일은 *.bak로 옮겨 두고 빈 데이터로 시작한다(앱이 죽지 않게).
"""
import contextlib
import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import tempfile
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path

from recipe import CUISINES, DIFFICULTIES, base_name, clean_ingredients

log = logging.getLogger(__name__)

DEFAULT_DATA_DIR = Path(__file__).with_name("data")
DEMO_ID = "demo"
DEMO_NICKNAME = "체험 손님"
ITERATIONS = 600_000  # PBKDF2-HMAC-SHA256 반복 횟수(OWASP 권장값). 사용자마다 저장해 두므로 나중에 바꿔도 된다.
USERNAME_RE = re.compile(r"[a-z0-9_]{3,20}")
MIN_PASSWORD = 6
MAX_PASSWORD = 128
MAX_NICKNAME = 20
MAX_SAVED = 300  # 한 사람이 저장할 수 있는 레시피 수(파일이 끝없이 커지지 않게)
KST = timezone(timedelta(hours=9), "KST")  # 클라우드 서버는 UTC라 한국 시각으로 고정

LOGIN_FAILED = "아이디 또는 비밀번호가 올바르지 않습니다."
# 소금·식용유처럼 거의 모든 요리에 들어가는 기본 양념은 '자주 쓰는 재료' 통계에서 뺀다
BASIC_SEASONINGS = {"소금", "후추", "후춧가루", "식용유", "설탕", "물", "참기름", "들기름", "깨", "통깨", "올리브유", "간장"}

_LOCK = threading.RLock()  # Streamlit은 사용자(세션)마다 스레드가 따로 돈다 — 읽고 고치고 쓰는 동안 끼어들지 못하게


class StorageError(Exception):
    """화면에 그대로 보여 줘도 되는 오류."""


class AccountError(StorageError):
    """회원가입·로그인·프로필 입력 오류."""


def now_iso():
    return datetime.now(KST).isoformat(timespec="seconds")


# ───── 비밀번호 ─────
def hash_password(password, salt=None, iterations=ITERATIONS):
    """(솔트 hex, 해시 hex)를 돌려준다. 솔트를 안 주면 16바이트 무작위 솔트를 만든다."""
    salt = salt if salt is not None else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", str(password).encode("utf-8"), salt, iterations)
    return salt.hex(), digest.hex()


def verify_password(password, record):
    """저장된 사용자 기록(salt·hash·iterations)과 비밀번호가 맞는지. 비교는 시간 차이가 없는 hmac.compare_digest로."""
    try:
        salt = bytes.fromhex(record["salt"])
        iterations = int(record.get("iterations") or ITERATIONS)
    except (KeyError, TypeError, ValueError):
        return False
    _, digest = hash_password(password, salt, iterations)
    return hmac.compare_digest(digest, str(record.get("hash", "")))


def normalize_username(username):
    return str(username or "").strip().lower()


def validate_signup(username, password, nickname):
    """회원가입 입력을 검사한다. 문제가 있으면 AccountError."""
    if not username or not password or not nickname:
        raise AccountError("아이디, 비밀번호, 닉네임을 모두 입력해 주세요.")
    if not USERNAME_RE.fullmatch(username):
        raise AccountError("아이디는 영문 소문자·숫자·밑줄(_)로 3~20자만 쓸 수 있어요.")
    if username == DEMO_ID:
        raise AccountError("이미 쓰고 있는 아이디입니다. 다른 아이디를 입력해 주세요.")
    if not MIN_PASSWORD <= len(password) <= MAX_PASSWORD:
        raise AccountError(f"비밀번호는 {MIN_PASSWORD}자 이상으로 정해 주세요.")
    if len(nickname) > MAX_NICKNAME:
        raise AccountError(f"닉네임은 {MAX_NICKNAME}자 이하로 정해 주세요.")


# ───── 레시피 ─────
def _norm(text):
    return re.sub(r"\s+", "", str(text or "")).lower()


def recipe_id(recipe):
    """같은 레시피(요리 이름 + 조리 순서가 같음)면 같은 id. 띄어쓰기·대소문자 차이는 무시한다."""
    key = json.dumps([_norm(recipe.get("name")), [_norm(s) for s in recipe.get("steps") or []]], ensure_ascii=False)
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]


def _str_list(value):
    return [str(v).strip() for v in value if str(v).strip()] if isinstance(value, list) else []


def normalize_recipe(raw):
    """2단계 레시피 객체를 저장·표시용으로 정리한다. 파일을 손으로 고쳐 필드가 빠져도 화면이 깨지지 않게."""
    raw = raw if isinstance(raw, dict) else {}
    minutes = raw.get("minutes")
    difficulty = str(raw.get("difficulty") or "").strip()
    return {
        "name": str(raw.get("name") or "").strip() or "이름 없는 요리",
        "summary": str(raw.get("summary") or "").strip(),
        "have": clean_ingredients(_str_list(raw.get("have"))),
        "need": clean_ingredients(_str_list(raw.get("need"))),
        "steps": _str_list(raw.get("steps")),
        "minutes": minutes if isinstance(minutes, int) and not isinstance(minutes, bool) and 0 < minutes <= 1440 else None,
        "difficulty": difficulty if difficulty in DIFFICULTIES else "",
    }


def _entry_id(entry):
    """저장된 항목의 id. 파일을 손으로 고쳐 id가 빠졌으면 레시피 내용으로 다시 만든다."""
    return str(entry.get("id") or recipe_id(normalize_recipe(entry.get("recipe"))))


def _cooked(entry):
    try:
        return max(0, int(entry.get("cooked") or 0))
    except (TypeError, ValueError):
        return 0


def compute_stats(entries, top=5, recent=3):
    """대시보드 숫자. entries는 최근 저장한 순(list_recipes 결과)."""
    counts, display = Counter(), {}
    for e in entries:
        r = e["recipe"]
        used = set()
        for item in r["have"] + r["need"]:
            name = base_name(item)
            key = _norm(name)
            if not key or key in used or name in BASIC_SEASONINGS:
                continue
            used.add(key)  # 한 레시피 안에서는 한 번만 센다
            display.setdefault(key, name)
            counts[key] += 1
    most_cooked = max(entries, key=_cooked, default=None)
    return {
        "saved": len(entries),
        "cooked": sum(_cooked(e) for e in entries),
        "top_ingredients": [(display[k], n) for k, n in counts.most_common(top)],
        "recent": entries[:recent],
        "most_cooked": most_cooked if most_cooked and _cooked(most_cooked) > 0 else None,
    }


# ───── 파일 ─────
def _replace(src, dst, tries=5):
    """os.replace. 윈도에서는 백신·검색 색인이 파일을 잠깐 잡고 있으면 PermissionError가 나므로 몇 번만 다시 해 본다."""
    for i in range(tries):
        try:
            os.replace(src, dst)
            return
        except PermissionError:
            if i == tries - 1:
                raise
            time.sleep(0.05 * (i + 1))


class Store:
    """data 폴더의 users.json·recipes.json을 읽고 쓴다. 객체는 가볍게 매번 만들어도 된다(잠금은 모듈 전체가 공유)."""

    def __init__(self, data_dir=None, iterations=ITERATIONS):
        self.dir = Path(data_dir or os.getenv("FRIDGE_DATA_DIR") or DEFAULT_DATA_DIR)
        self.users_path = self.dir / "users.json"
        self.recipes_path = self.dir / "recipes.json"
        self.iterations = iterations
        self.recovered = []  # 깨져서 .bak로 옮긴 파일 이름(화면에 한 번 알린다)

    # 읽기·쓰기 ------------------------------------------------------------
    def _load(self, path):
        try:
            data = path.read_bytes()
        except FileNotFoundError:
            return {}
        except OSError as e:
            raise StorageError(f"저장 파일({path.name})을 읽지 못했습니다. 파일이 다른 프로그램에서 열려 있는지 확인해 주세요.") from e
        try:
            parsed = json.loads(data.decode("utf-8"))
            if not isinstance(parsed, dict):
                raise ValueError("최상위가 객체가 아님")
            return parsed
        except ValueError:  # JSON 문법 오류·인코딩 오류 모두 여기로 온다
            self._quarantine(path)
            return {}

    def _quarantine(self, path):
        bak, n = path.with_name(path.name + ".bak"), 1
        while bak.exists():
            bak, n = path.with_name(f"{path.name}.{n}.bak"), n + 1
        _replace(path, bak)
        self.recovered.append(bak.name)
        log.warning("깨진 저장 파일을 %s로 옮기고 빈 데이터로 시작합니다.", bak.name)

    def _save(self, path, data):
        try:
            self.dir.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(dir=self.dir, prefix=path.name + ".", suffix=".tmp")
        except OSError as e:
            raise StorageError("저장 폴더(data)에 쓸 수 없습니다.") from e
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
                f.flush()
                os.fsync(f.fileno())
            _replace(tmp, path)
        except BaseException as e:
            with contextlib.suppress(OSError):
                os.unlink(tmp)
            if isinstance(e, OSError):
                raise StorageError(f"저장 파일({path.name})을 쓰지 못했습니다. 잠시 후 다시 시도해 주세요.") from e
            raise

    def _users(self):
        return {k: v for k, v in self._load(self.users_path).items() if isinstance(k, str) and isinstance(v, dict)}

    def _all_recipes(self):
        raw = self._load(self.recipes_path)
        return {k: v for k, v in raw.items() if isinstance(k, str) and isinstance(v, list)}

    # 회원 ----------------------------------------------------------------
    @staticmethod
    def _public(uid, rec):
        cuisine = rec.get("favorite_cuisine")
        return {
            "id": uid,
            "nickname": str(rec.get("nickname") or uid),
            "favorite_cuisine": cuisine if cuisine in CUISINES else CUISINES[0],
            "created_at": str(rec.get("created_at") or ""),
            "demo": uid == DEMO_ID,
        }

    def sign_up(self, username, password, nickname):
        """새 사용자를 만든다. 성공하면 공개용 사용자 정보(dict), 실패하면 AccountError."""
        username, nickname = normalize_username(username), str(nickname or "").strip()
        password = str(password or "")
        validate_signup(username, password, nickname)
        salt, digest = hash_password(password, iterations=self.iterations)  # 느린 계산은 잠금 밖에서
        with _LOCK:
            users = self._users()
            if username in users:
                raise AccountError("이미 쓰고 있는 아이디입니다. 다른 아이디를 입력해 주세요.")
            users[username] = {
                "nickname": nickname, "salt": salt, "hash": digest, "iterations": self.iterations,
                "favorite_cuisine": CUISINES[0], "created_at": now_iso(),
            }
            self._save(self.users_path, users)
            return self._public(username, users[username])

    def login(self, username, password):
        """아이디·비밀번호가 맞으면 공개용 사용자 정보. 틀리면 어느 쪽이 틀렸는지 말하지 않는 AccountError."""
        username, password = normalize_username(username), str(password or "")
        if not username or not password:
            raise AccountError("아이디와 비밀번호를 모두 입력해 주세요.")
        with _LOCK:
            rec = self._users().get(username)
        if not rec or not rec.get("hash") or not verify_password(password, rec):
            if not rec or not rec.get("hash"):
                hash_password(password, b"\0" * 16, self.iterations)  # 없는 아이디도 같은 시간이 걸리게
            raise AccountError(LOGIN_FAILED)
        return self._public(username, rec)

    def ensure_demo(self):
        """데모 계정(비밀번호 없음, 버튼으로만 들어감)이 없으면 만든다."""
        with _LOCK:
            users = self._users()
            if DEMO_ID not in users:
                users[DEMO_ID] = {"nickname": DEMO_NICKNAME, "salt": "", "hash": "",
                                  "favorite_cuisine": CUISINES[0], "created_at": now_iso()}
                self._save(self.users_path, users)
            return self._public(DEMO_ID, users[DEMO_ID])

    def get_user(self, username):
        with _LOCK:
            rec = self._users().get(username)
        return self._public(username, rec) if rec else None

    def update_profile(self, username, nickname, favorite_cuisine):
        nickname = str(nickname or "").strip()
        if not nickname:
            raise AccountError("닉네임을 입력해 주세요.")
        if len(nickname) > MAX_NICKNAME:
            raise AccountError(f"닉네임은 {MAX_NICKNAME}자 이하로 정해 주세요.")
        if favorite_cuisine not in CUISINES:
            raise AccountError("요리 종류를 목록에서 골라 주세요.")
        with _LOCK:
            users = self._users()
            if username not in users:
                raise AccountError("계정을 찾을 수 없습니다. 다시 로그인해 주세요.")
            users[username].update(nickname=nickname, favorite_cuisine=favorite_cuisine)
            self._save(self.users_path, users)
            return self._public(username, users[username])

    # 레시피 --------------------------------------------------------------
    def _entries(self, all_recipes, username):
        out = []
        for e in all_recipes.get(username, []):
            if isinstance(e, dict) and isinstance(e.get("recipe"), dict):
                servings = e.get("servings")
                out.append({"id": _entry_id(e), "saved_at": str(e.get("saved_at") or ""), "cooked": _cooked(e),
                            "servings": servings if isinstance(servings, int) and not isinstance(servings, bool) else None,
                            "recipe": normalize_recipe(e["recipe"])})
        return out

    def list_recipes(self, username):
        """저장한 레시피, 최근 저장한 순."""
        with _LOCK:
            entries = self._entries(self._all_recipes(), username)
        return sorted(entries, key=lambda e: e["saved_at"], reverse=True)

    def saved_ids(self, username):
        return {e["id"] for e in self.list_recipes(username)}

    def save_recipe(self, username, recipe, servings=None):
        """(저장된 항목, 새로 저장했는지)를 돌려준다. 이미 저장한 레시피면 다시 넣지 않는다."""
        recipe = normalize_recipe(recipe)
        if not recipe["steps"]:
            raise StorageError("조리 순서가 없는 레시피는 저장할 수 없습니다.")
        rid = recipe_id(recipe)
        with _LOCK:
            all_recipes = self._all_recipes()
            mine = all_recipes.setdefault(username, [])
            for e in self._entries(all_recipes, username):
                if e["id"] == rid:
                    return e, False
            if len(mine) >= MAX_SAVED:
                raise StorageError(f"레시피는 {MAX_SAVED}개까지 저장할 수 있어요. 안 쓰는 레시피를 지운 뒤 다시 저장해 주세요.")
            entry = {"id": rid, "saved_at": now_iso(), "cooked": 0,
                     "servings": servings if isinstance(servings, int) else None, "recipe": recipe}
            mine.append(entry)
            self._save(self.recipes_path, all_recipes)
            return entry, True

    def _update_entry(self, username, rid, change):
        with _LOCK:
            all_recipes = self._all_recipes()
            mine = all_recipes.get(username, [])
            for i, e in enumerate(mine):
                if isinstance(e, dict) and isinstance(e.get("recipe"), dict) and _entry_id(e) == rid:
                    result = change(mine, i, e)
                    self._save(self.recipes_path, all_recipes)
                    return result
        return None

    def delete_recipe(self, username, rid):
        """지웠으면 True, 없으면 False."""
        return bool(self._update_entry(username, rid, lambda mine, i, e: bool(mine.pop(i))))

    def mark_cooked(self, username, rid):
        """'만들어 봤어요' — 요리 횟수를 1 올리고 새 횟수를 돌려준다. 레시피가 없으면 None."""
        def bump(mine, i, e):
            e["cooked"] = _cooked(e) + 1
            e["last_cooked_at"] = now_iso()
            return e["cooked"]
        return self._update_entry(username, rid, bump)

    def dashboard(self, username):
        return compute_stats(self.list_recipes(username))
