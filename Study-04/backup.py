"""Study-04 폴더 백업·복원 도구 (13강 "현재 상태를 백업해 줘" / "백업으로 복원해 줘")

    python backup.py backup [메모]     지금 상태를 backup/<날짜-시각[-메모]>/ 에 통째로 복사
    python backup.py list              백업 목록 보기(최근 것부터)
    python backup.py restore <이름>    그 백업으로 되돌리기(되돌리기 전에 지금 상태를 자동으로 한 번 더 백업)

빼는 것: .env(API 키)·.streamlit/secrets.toml, data/(회원·저장 레시피), backup/ 자신, __pycache__, 가상환경.
복원은 백업에 있는 파일로 덮어쓰고, 백업 뒤에 새로 생긴 파일은 지운다(지운 파일도 자동 백업에 남아 있다).
"""
import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent
BACKUP_DIR = "backup"
FILES_DIR = "files"
MANIFEST = "manifest.json"
EXCLUDED_DIRS = {BACKUP_DIR, "data", "__pycache__", ".venv", "venv", "env", ".git", ".pytest_cache"}
EXCLUDED_FILES = {".streamlit/secrets.toml"}
NAME_RE = re.compile(r"[0-9]{8}-[0-9]{6}(-[0-9A-Za-z가-힣_]+)?(-[0-9]+)?")


class BackupError(Exception):
    """화면(콘솔)에 그대로 보여 줘도 되는 오류."""


def is_excluded(rel):
    """rel: 폴더 기준 상대 경로(PurePosixPath). 백업·복원에서 빼는 파일이면 True."""
    parts = rel.parts
    if any(p in EXCLUDED_DIRS for p in parts[:-1]) or parts[0] in EXCLUDED_DIRS:
        return True
    name = parts[-1]
    if name == ".env" or (name.startswith(".env.") and name != ".env.example"):
        return True  # API 키가 든 파일은 백업에도 남기지 않는다
    return rel.as_posix() in EXCLUDED_FILES or name.endswith((".pyc", ".pyo"))


def iter_files(root):
    """백업할 파일의 상대 경로(PurePosixPath)를 정렬해서 돌려준다. 바로가기(심볼릭 링크)는 따라가지 않는다."""
    root = Path(root)
    found = []
    for path in root.rglob("*"):
        rel = PurePosixPath(path.relative_to(root).as_posix())
        if path.is_symlink() or not path.is_file() or is_excluded(rel):
            continue
        found.append(rel)
    return sorted(found)


def _slug(note):
    return re.sub(r"[^0-9A-Za-z가-힣_]+", "_", note.strip()).strip("_")[:30]


def create_backup(root=ROOT, note="", now=None):
    """지금 상태를 백업하고 백업 이름을 돌려준다."""
    root = Path(root)
    stamp = (now or datetime.now()).strftime("%Y%m%d-%H%M%S")
    base = f"{stamp}-{_slug(note)}" if _slug(note) else stamp
    name, n = base, 2
    while (root / BACKUP_DIR / name).exists():  # 같은 초에 두 번 백업하면 -2, -3 …
        name, n = f"{base}-{n}", n + 1
    dest = root / BACKUP_DIR / name
    files = iter_files(root)
    total = 0
    for rel in files:
        target = dest / FILES_DIR / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(root / rel, target)
        total += target.stat().st_size
    manifest = {"name": name, "created_at": (now or datetime.now()).isoformat(timespec="seconds"), "note": note.strip(),
                "files": [r.as_posix() for r in files], "bytes": total}
    (dest / MANIFEST).write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    return name


def list_backups(root=ROOT):
    """백업 목록(최근 것부터). 매니페스트가 없거나 깨진 폴더는 건너뛴다."""
    base = Path(root) / BACKUP_DIR
    out = []
    for d in base.iterdir() if base.is_dir() else []:
        try:
            m = json.loads((d / MANIFEST).read_text(encoding="utf-8"))
            out.append({"name": d.name, "created_at": str(m.get("created_at", "")), "note": str(m.get("note", "")),
                        "files": len(m.get("files", [])), "bytes": int(m.get("bytes", 0))})
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    return sorted(out, key=lambda b: (b["created_at"], b["name"]), reverse=True)


def _backup_dir(root, name):
    """이름을 검사해서 backup/<이름> 경로를 돌려준다. '..'·경로 구분자·절대 경로는 거절한다."""
    if not isinstance(name, str) or not NAME_RE.fullmatch(name):
        raise BackupError(f"백업 이름이 올바르지 않습니다: {name!r}  ('python backup.py list'로 이름을 확인해 주세요)")
    base = (Path(root) / BACKUP_DIR).resolve()
    d = (base / name).resolve()
    if d.parent != base or not (d / MANIFEST).is_file() or not (d / FILES_DIR).is_dir():
        raise BackupError(f"백업을 찾을 수 없습니다: {name}  ('python backup.py list'로 이름을 확인해 주세요)")
    return d


def _inside(root, target):
    try:
        target.relative_to(root)
        return True
    except ValueError:
        return False


def restore_backup(root=ROOT, name="", now=None):
    """백업으로 되돌린다. 먼저 지금 상태를 자동 백업한다. {"safety", "restored", "removed"}를 돌려준다."""
    root = Path(root).resolve()
    src = _backup_dir(root, name) / FILES_DIR
    plan = []
    for path in src.rglob("*"):
        if path.is_symlink() or not path.is_file():
            continue  # 백업 안의 링크는 따라가지 않는다(폴더 밖 파일을 덮어쓰지 않게)
        rel = PurePosixPath(path.relative_to(src).as_posix())
        target = (root / rel).resolve()
        if ".." in rel.parts or not _inside(root, target) or target == root:
            raise BackupError(f"폴더 밖을 가리키는 파일이 있어 복원을 멈췄습니다: {rel}")
        if is_excluded(rel):
            continue  # .env·data 등은 백업에 들어 있어도 복원하지 않는다
        plan.append((path, target, rel))

    safety = create_backup(root, "복원전", now=now)  # 되돌리기 전에 지금 상태를 한 번 더 남긴다
    keep = {rel for _, _, rel in plan}
    removed = []
    for rel in iter_files(root):
        if rel not in keep:
            (root / rel).unlink()
            removed.append(rel.as_posix())
    for path, target, _ in plan:
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
    _remove_empty_dirs(root)
    return {"safety": safety, "restored": len(plan), "removed": removed}


def _remove_empty_dirs(root):
    for d in sorted((p for p in root.rglob("*") if p.is_dir() and not p.is_symlink()), key=lambda p: len(p.parts), reverse=True):
        rel = PurePosixPath(d.relative_to(root).as_posix())
        if any(part in EXCLUDED_DIRS for part in rel.parts):
            continue
        try:
            d.rmdir()  # 비어 있을 때만 지워진다
        except OSError:
            pass


def _size(n):
    return f"{n / 1024:.0f} KB" if n < 1024 * 1024 else f"{n / 1024 / 1024:.1f} MB"


def main(argv=None, root=ROOT):
    argv = sys.argv[1:] if argv is None else argv
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(errors="replace")
    cmd = argv[0] if argv else "help"
    try:
        if cmd == "backup":
            name = create_backup(root, " ".join(argv[1:]))
            info = next(b for b in list_backups(root) if b["name"] == name)
            print(f"백업했습니다: {BACKUP_DIR}/{name}  (파일 {info['files']}개, {_size(info['bytes'])})")
        elif cmd == "list":
            backups = list_backups(root)
            if not backups:
                print("아직 백업이 없습니다. 'python backup.py backup'으로 만들어 보세요.")
            for b in backups:
                note = f"  — {b['note']}" if b["note"] else ""
                print(f"{b['name']:<32} {b['created_at'][:19].replace('T', ' ')}  파일 {b['files']:>3}개  {_size(b['bytes']):>8}{note}")
        elif cmd == "restore" and len(argv) == 2:
            result = restore_backup(root, argv[1])
            print(f"{argv[1]}(으)로 되돌렸습니다. 파일 {result['restored']}개를 복원했습니다.")
            if result["removed"]:
                print(f"백업 뒤에 새로 생긴 파일 {len(result['removed'])}개를 지웠습니다: {', '.join(result['removed'])}")
            print(f"되돌리기 전 상태는 {BACKUP_DIR}/{result['safety']} 에 남아 있습니다. "
                  f"다시 돌아가려면: python backup.py restore {result['safety']}")
        else:
            print(__doc__.strip())
            return 0 if cmd in ("help", "-h", "--help") else 2
    except BackupError as e:
        print(f"[오류] {e}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
