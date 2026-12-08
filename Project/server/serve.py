# -*- coding: utf-8 -*-
# Created: 2026-12-08
"""방로그 스캔 한 번에 켜기: 웹앱 + AI 서버(360°·사진 여러 장 3D) + 휴대폰용 임시 https 주소 + PC 화면 QR.

  Project/start.bat 이 설치를 끝낸 뒤 이 파일을 실행한다.   python serve.py [--no-tunnel] [--port 5005]

- PC 브라우저에 http://127.0.0.1:5005/qr 이 열린다: 휴대폰 카메라로 QR을 찍으면 휴대폰에서 앱이 열린다.
- 휴대폰은 카메라 때문에 https가 필요해서 serveo.net 임시 주소(무료·계정 없음, Windows 기본 ssh)를 쓴다.
  주소는 15~20분쯤 지나면 바뀐다 → QR 화면이 새 주소로 바뀌고, 앱은 PC에 보관한 작업에서 이어서 한다(/api/project).
- 공개 주소로 온 AI 요청은 접속 열쇠(BANGLOG_KEY, QR 주소의 ?k=)가 맞아야 받는다. 주소에는 이 PC의 공인 IP가 들어 있으니 남에게 퍼뜨리지 않는다.
"""
from __future__ import annotations

import argparse
import base64
import io
import logging
import os
import re
import secrets
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

HERE = Path(__file__).resolve().parent
KEY_FILE = HERE / ".banglog_key"          # git 제외: 다시 켜도 휴대폰에 열어 둔 주소의 열쇠가 그대로 맞게
URL_RE = re.compile(r"https://[0-9a-f]{8,}-[0-9a-z-]+\.serveousercontent\.com")
state = {"public": None, "since": None, "tunnel": "끔"}


def access_key() -> str:
    if KEY_FILE.exists():
        k = KEY_FILE.read_text(encoding="utf-8").strip()
        if k:
            return k
    k = secrets.token_urlsafe(9)
    KEY_FILE.write_text(k, encoding="utf-8")
    return k


def tunnel_loop(port: int) -> None:
    """serveo 임시 주소를 열고, 만료되거나 끊기면 새로 연다."""
    for attempt in range(1, 500):
        state["tunnel"] = "여는 중"
        try:
            t = subprocess.Popen(["ssh", "-T", "-o", "StrictHostKeyChecking=accept-new", "-o", "ServerAliveInterval=30",
                                  "-o", "ExitOnForwardFailure=yes", "-R", f"80:127.0.0.1:{port}", "serveo.net"],
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                 text=True, encoding="utf-8", errors="replace")
        except FileNotFoundError:
            state["tunnel"] = "ssh 없음"
            print("[알림] ssh가 없어 휴대폰용 주소를 열 수 없어요. Windows 설정 > 선택적 기능 > OpenSSH 클라이언트를 켜 주세요.", flush=True)
            return
        for line in t.stdout:
            m = URL_RE.search(line)
            if m and "expired" not in line:
                state.update(public=m.group(0), since=time.time(), tunnel="열림")
                print(f"\n[휴대폰 주소] {m.group(0)}/?k=…  (PC 화면 http://127.0.0.1:{port}/qr 의 QR을 찍으세요)\n", flush=True)
            if "expired" in line:
                break
        state.update(public=None, tunnel="다시 여는 중")
        t.terminate()
        time.sleep(3 if attempt < 5 else 10)


def qr_png(text: str) -> str:
    try:
        import qrcode
    except ImportError:
        return ""
    buf = io.BytesIO()
    qrcode.make(text, box_size=8, border=2).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode()


def add_qr_page(app, port: int, key: str) -> None:
    from flask import Response, abort

    from app import is_local_request

    @app.get("/qr")
    def qr():
        # PC 화면 전용: 공개 주소로 들어온 요청(휴대폰·낯선 사람)은 못 본다
        if not is_local_request():
            abort(404)
        link = f"{state['public']}/?k={key}" if state["public"] else None
        img = qr_png(link) if link else ""
        local = f"http://127.0.0.1:{port}/"
        left = ""
        if state["since"]:
            left = f" (열린 지 {int((time.time() - state['since']) // 60)}분 — 15~20분쯤 지나면 새 주소로 바뀌어요)"
        body = f"""
<h1>방로그 스캔</h1>
<p><b>휴대폰</b>: 카메라 앱으로 아래 QR을 찍어 여세요. 주소가 바뀌면 이 화면이 새 QR로 바뀌어요(작업은 PC에 보관돼서 이어져요).</p>
{f'<img src="data:image/png;base64,{img}" alt="휴대폰용 QR" width="300">' if img else ''}
<p class="link">{link or ('휴대폰용 주소를 여는 중… (' + state['tunnel'] + ')')}</p><p class="muted">{left}</p>
<p><b>이 PC에서</b>: <a href="{local}" target="_blank">{local}</a> — 휴대폰으로 찍은 결과도 여기서 이어서 볼 수 있어요(메뉴 ☰ → PC에 보관된 작업 열기).</p>
<p class="muted">주소에는 이 PC의 공인 IP가 들어 있어요. 남에게 퍼뜨리지 말고, 다 쓰면 검은 창을 닫아 끄세요.</p>"""
        html = ("<!doctype html><meta charset=utf-8><meta http-equiv=refresh content=6><title>방로그 스캔 — 휴대폰 QR</title>"
                "<style>body{font-family:'Malgun Gothic',sans-serif;max-width:680px;margin:2em auto;color:#222;line-height:1.5}"
                ".link{word-break:break-all;font-size:13px;color:#555}.muted{color:#777;font-size:14px}</style>" + body)
        return Response(html, mimetype="text/html")


class Tee:
    """검은 창과 serve.log에 같이 쓴다(창을 닫아도 무슨 일이 있었는지 남게)."""

    def __init__(self, *streams):
        self.streams = streams

    def write(self, s):
        for st in self.streams:
            try:
                st.write(s)
                st.flush()
            except Exception:
                pass

    def flush(self):
        pass


def main() -> None:
    ap = argparse.ArgumentParser(description="BangLog Scan: web app + AI server + phone tunnel")
    ap.add_argument("--port", type=int, default=5005)
    ap.add_argument("--no-tunnel", action="store_true", help="휴대폰용 공개 주소를 열지 않는다(PC에서만)")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    log_file = open(HERE / "serve.log", "a", encoding="utf-8")
    sys.stdout, sys.stderr = Tee(sys.stdout, log_file), Tee(sys.stderr, log_file)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s", stream=sys.stdout)
    logging.getLogger("werkzeug").setLevel(logging.WARNING)      # 사진 한 장마다 찍히는 접속 기록은 숨긴다

    key = access_key()
    os.environ["BANGLOG_KEY"] = key
    sys.path.insert(0, str(HERE))
    import app as appmod
    import scan3d
    from scan3d import jobs

    app = appmod.create_app()
    add_qr_page(app, args.port, key)
    ok, msg = scan3d.availability()
    print(f"사진 여러 장 3D: {'켜짐 (' + str(scan3d.device()) + ')' if ok else '꺼짐 — ' + msg}", flush=True)
    if ok:
        jobs.ensure_worker()
        jobs.preload()
        if scan3d.device() == "cpu":
            print("[알림] NVIDIA 그래픽카드가 없어 CPU로 3D를 만들어요. 한 공간에 몇 분 걸려요.", flush=True)
    if not args.no_tunnel:
        threading.Thread(target=tunnel_loop, args=(args.port,), daemon=True).start()
    url = f"http://127.0.0.1:{args.port}/qr"
    print(f"\n방로그 스캔이 켜졌어요. PC 화면: {url}\n끝내려면 이 창을 닫으세요.\n", flush=True)
    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=args.port, threaded=True)


if __name__ == "__main__":
    main()
