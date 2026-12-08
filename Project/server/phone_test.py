# -*- coding: utf-8 -*-
# Created: 2026-12-01
"""휴대폰 시험용: 이 PC의 AI 서버를 켜고 임시 https 주소(serveo.net, 무료·계정 없음)를 열어 휴대폰용 링크를 보여 준다.

  python phone_test.py        (또는 phone_test.bat 더블 클릭)   — 끝내려면 Ctrl+C 또는 창 닫기

- 공개 주소라서 서버는 방로그 웹 화면에서 온 요청만, 한 사람당 10분에 30번, 가구 찾기는 하루 100번까지 받는다.
- 주소는 켤 때마다 바뀐다. 링크(…/web/?ai=주소)를 휴대폰에서 한 번 열면 앱이 그 주소를 기억한다.
- 주소에는 이 PC의 공인 IP가 들어 있으니 남에게 퍼뜨리지 않는다. 시험이 끝나면 꼭 끈다.
- Windows 10/11에 기본으로 있는 ssh를 쓴다(따로 받을 것 없음). localhost.run은 느려서, Pinggy는 경고 화면 때문에 안 됐다.
"""
from __future__ import annotations

import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP_URL = "https://wonsang03.github.io/ai-practice-assignments/Project/web/"
LOCAL = "http://127.0.0.1:5005/api/health"
# 터널 주소만(안내 문구 속 console.serveo.net 같은 주소는 빼고)
URL_RE = re.compile(r"https://[0-9a-f]{8,}-[0-9a-z-]+\.serveousercontent\.com")


def server_up() -> bool:
    try:
        with urllib.request.urlopen(LOCAL, timeout=2) as r:
            return r.status == 200
    except Exception:
        return False


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    procs = []
    if server_up():
        print("AI 서버가 이미 켜져 있어요(보호 설정 없이 켰다면 끄고 이 파일로 다시 켜 주세요).")
    else:
        env = dict(os.environ, REQUIRE_ORIGIN="1", RATE_LIMIT_PER_IP="30", FURNITURE_DAILY_CAP="100")
        print("AI 서버를 켜는 중… (처음에는 모델을 불러오느라 20초쯤)")
        procs.append(subprocess.Popen([sys.executable, str(HERE / "app.py")], cwd=HERE, env=env))
        for _ in range(60):
            if server_up():
                break
            time.sleep(1)
        else:
            raise SystemExit("[오류] AI 서버가 켜지지 않았어요. run_server.bat으로 먼저 확인해 주세요.")
    try:
        # serveo 무료 주소는 15~20분쯤 지나면 만료된다. 만료되거나 끊기면 새 주소를 열고 새 링크를 다시 보여 준다.
        for attempt in range(1, 50):
            print("임시 https 주소를 여는 중… (serveo.net)" if attempt == 1 else "\n주소가 만료되거나 끊겨서 새 주소를 여는 중…")
            tunnel = subprocess.Popen(
                ["ssh", "-T", "-o", "StrictHostKeyChecking=accept-new", "-o", "ServerAliveInterval=30",
                 "-R", "80:127.0.0.1:5005", "serveo.net"],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
            procs.append(tunnel)
            for line in tunnel.stdout:
                m = URL_RE.search(line)
                if m and "expired" not in line:
                    print("\n휴대폰 사파리에서 아래 링크를 여세요(한 번 열면 앱이 AI 주소를 기억해요):\n")
                    print(f"  {APP_URL}?ai={m.group(0)}\n")
                    print("주소는 15~20분쯤 뒤 바뀔 수 있어요. 새 링크가 나오면 그걸로 다시 여세요.")
                    print("시험이 끝나면 이 창에서 Ctrl+C를 누르거나 창을 닫으세요.")
                if "expired" in line:
                    break
            tunnel.terminate()
            time.sleep(2)
    except KeyboardInterrupt:
        pass
    finally:
        for p in procs:
            p.terminate()


if __name__ == "__main__":
    main()
