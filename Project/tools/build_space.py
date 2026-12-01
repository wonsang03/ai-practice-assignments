# -*- coding: utf-8 -*-
# Created: 2026-12-01
"""Hugging Face Space 저장소 내용을 만든다(서버 코드 + Dockerfile + Space 설명).

  python Project/tools/build_space.py <Space를 clone한 폴더>

- Project/server의 실행에 필요한 파일과 Project/deploy/hf-space의 Dockerfile·README.md를 그 폴더에 복사한다.
- 키(.env), 모델 가중치(models/), 시험(tests/), 캐시는 절대 복사하지 않는다. 가중치는 Space가 빌드할 때 원래 출처에서 받는다.
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
SERVER = PROJECT / "server"
DEPLOY = PROJECT / "deploy" / "hf-space"

SERVER_FILES = ["app.py", "furniture.py", "geometry.py", "layout.py", "weights.py", "download_weights.py",
                "requirements.txt"]
SERVER_DIRS = ["horizonnet"]
DEPLOY_FILES = ["Dockerfile", "README.md"]
NEVER = {".env", "models", "tests", "__pycache__"}


def build(dest: Path) -> list[str]:
    dest.mkdir(parents=True, exist_ok=True)
    copied = []
    for name in SERVER_FILES:
        shutil.copy2(SERVER / name, dest / name)
        copied.append(name)
    for name in SERVER_DIRS:
        target = dest / name
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(SERVER / name, target, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        copied.append(name + "/")
    for name in DEPLOY_FILES:
        shutil.copy2(DEPLOY / name, dest / name)
        copied.append(name)
    # .gitignore: 혹시라도 키·가중치가 Space 저장소에 들어가지 않게
    (dest / ".gitignore").write_text(".env\n.env.*\nmodels/\n__pycache__/\n*.pyc\n", encoding="utf-8")
    copied.append(".gitignore")
    leaked = [p.name for p in dest.iterdir() if p.name in NEVER and p.name != "models"]
    if (dest / ".env").exists() or leaked:
        raise SystemExit(f"[오류] 올리면 안 되는 파일이 있습니다: {leaked or ['.env']}")
    return copied


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        raise SystemExit("사용법: python Project/tools/build_space.py <Space를 clone한 폴더>")
    out = Path(sys.argv[1]).resolve()
    names = build(out)
    print(f"{out}에 {len(names)}개 복사: {', '.join(names)}")
