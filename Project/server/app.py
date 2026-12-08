"""방로그 스캔 AI 서버 (Flask). API 형식은 Project/docs/DESIGN.md 7장.

Created: 2026-11-27

  GET  /api/health     → {"ok": true, "layout": bool, "furniture": bool, "scan": bool}  (모델을 불러오지 않고 확인)
  POST /api/layout     → multipart image(등장방형), 선택 cuboid=1 → HorizonNet 방 모서리
  POST /api/furniture  → multipart image → BAZE 비전 모델로 가구·문·창 방향
  /api/scan…, /api/project → 사진 여러 장 → 3D → 배치도(scan3d/routes.py, 2026-12-08)
  GET  /               → 웹앱(Project/web)도 같이 보여 준다: 휴대폰이 임시 주소 하나로 앱과 AI를 함께 쓰게

실행: python app.py   (기본 http://127.0.0.1:5005, 내 PC에서만 열린다). 휴대폰까지: Project/start.bat(serve.py)
오류는 HTTP 상태 코드와 {"error": "다음에 할 일을 알려 주는 한국어 문장"}으로 돌려준다.
"""
import argparse
import hmac
import os
import threading
import uuid
from collections import deque
import io
import logging
import re
import time
from pathlib import Path

from flask import Flask, jsonify, request, send_from_directory
from PIL import Image, ImageOps
from werkzeug.exceptions import HTTPException
from werkzeug.routing import PathConverter

import furniture
import layout
import scan3d
from scan3d.routes import bp as scan_bp

log = logging.getLogger("banglog.server")

DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 5005
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_PIXELS = 80_000_000          # 이보다 큰 사진은 받지 않는다(압축 폭탄·메모리 보호, 8K 360° 사진은 통과)
DRAFT_WIDTH = 4096               # 이보다 넓은 JPEG은 디코딩 단계에서 줄여 읽는다(결과는 어차피 1024·1536 폭)
ASPECT_MIN, ASPECT_MAX = 1.9, 2.1  # 등장방형은 가로:세로 = 2:1
ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP", "BMP"}

# CORS: http://localhost:<포트>, http://127.0.0.1:<포트>, GitHub Pages
_LOCAL_ORIGIN = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d{1,5})?$")
_EXACT_ORIGINS = {"https://wonsang03.github.io"}

MSG_NO_FILE = "사진 파일이 없습니다. multipart 'image' 항목으로 360° 사진(JPG·PNG·WEBP)을 보내 주세요."
MSG_NOT_IMAGE = "이미지 파일이 아닙니다. JPG·PNG·WEBP 형식의 360° 사진을 보내 주세요."
MSG_TOO_MANY_PIXELS = "사진 해상도가 너무 큽니다. 가로 8000픽셀 이하로 줄여서 다시 보내 주세요."
MSG_NOT_PANO = ("360° 등장방형 사진(가로:세로 = 2:1)만 받을 수 있습니다. 이 사진은 {w}×{h}입니다. "
                "360° 촬영으로 이어 붙인 사진이나 360° 카메라 사진을 보내 주세요.")
MSG_TOO_LARGE = "사진 파일이 너무 큽니다(최대 20MB). 해상도를 줄이거나 JPG로 저장해 다시 보내 주세요."
MSG_ORIGIN = "허용되지 않은 출처(Origin)입니다. 방로그 스캔 웹 화면(localhost 또는 wonsang03.github.io)에서 접속해 주세요."
MSG_INTERNAL = "서버 내부 오류가 났습니다. 서버 창의 로그를 확인한 뒤 다시 시도해 주세요."
MSG_RATE = "요청이 너무 잦습니다. 잠시 후(약 10분 뒤) 다시 시도해 주세요."
MSG_DAILY = "오늘 쓸 수 있는 가구 찾기 횟수를 다 썼습니다. 내일 다시 쓰거나 가구를 직접 넣어 주세요."
RATE_WINDOW_S = 600
JOB_TTL_S = 600                  # 끝난 가구 찾기 작업 결과를 이만큼 보관한다
MSG_NO_JOB = "가구 찾기 작업을 찾을 수 없습니다(10분이 지나 지워졌거나 서버가 다시 켜졌어요). 다시 시도해 주세요."
MSG_KEY = "접속 열쇠가 맞지 않아요. PC 화면(start.bat)의 QR을 다시 찍어 열어 주세요."
WEB_DIR = Path(__file__).resolve().parent.parent / "web"


def _env_int(name):
    try:
        return max(0, int(os.getenv(name, "0") or 0))
    except ValueError:
        return 0


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def is_allowed_origin(origin):
    return bool(origin) and (origin in _EXACT_ORIGINS or bool(_LOCAL_ORIGIN.match(origin)))


def read_upload_image():
    """요청의 multipart 'image'를 검증해 PIL 이미지(RGB)로 돌려준다. 문제가 있으면 ApiError(400)."""
    f = request.files.get("image")
    if f is None:
        raise ApiError(400, MSG_NO_FILE)
    data = f.read()
    if not data:
        raise ApiError(400, MSG_NO_FILE)
    try:
        # 크기 확인은 픽셀을 풀기 전(open 직후)에 한다. warnings 필터는 스레드마다 따로가 아니라서 건드리지 않는다.
        img = Image.open(io.BytesIO(data))
        if img.format not in ALLOWED_FORMATS:
            raise ApiError(400, MSG_NOT_IMAGE)
        w, h = img.size
        if w * h > MAX_PIXELS:
            raise ApiError(400, MSG_TOO_MANY_PIXELS)
        if img.format == "JPEG" and w > DRAFT_WIDTH:
            img.draft("RGB", (DRAFT_WIDTH // 2, DRAFT_WIDTH // 4))
        img.load()
    except ApiError:
        raise
    except Image.DecompressionBombError:
        raise ApiError(400, MSG_TOO_MANY_PIXELS) from None
    except Exception:  # 깨진 파일·이미지가 아닌 파일
        raise ApiError(400, MSG_NOT_IMAGE) from None
    # 브라우저는 EXIF 회전을 적용해 보여 주므로 좌표도 같은 방향 기준으로 맞춘다
    img = ImageOps.exif_transpose(img)
    w, h = img.size
    if h == 0 or not (ASPECT_MIN <= w / h <= ASPECT_MAX):
        raise ApiError(400, MSG_NOT_PANO.format(w=w, h=h))
    return img.convert("RGB")


def _flag(value):
    return str(value or "").strip().lower() in ("1", "true", "yes", "on")


def is_local_request():
    """이 PC의 브라우저에서 온 요청인지. 임시 공개 주소(터널)로 온 요청은 Host가 그 공개 주소다."""
    host = (request.host or "").rsplit(":", 1)[0].strip("[]")
    return host in ("127.0.0.1", "localhost", "::1")


class WebPath(PathConverter):
    """웹앱 파일 경로(api/로 시작하지 않는 것)."""
    regex = r"(?!api/)[^/].*?"


def create_app():
    app = Flask(__name__, static_folder=None)
    app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
    app.json.ensure_ascii = False
    app.json.sort_keys = False

    # ───── 공개 서버 보호(2026-12-01) ─────
    # Hugging Face Spaces처럼 누구나 닿는 주소에 올릴 때만 환경 변수로 켠다(내 PC에서는 모두 꺼져 있음).
    # REQUIRE_ORIGIN=1: 방로그 웹 화면(Origin)에서 온 AI 요청만 받는다(브라우저 밖 호출을 대부분 걸러 냄)
    # RATE_LIMIT_PER_IP=N: 한 사람(IP)당 10분에 AI 요청 N번까지
    # FURNITURE_DAILY_CAP=N: 하루 가구 찾기(BAZE 크레딧을 쓰는 요청) N번까지
    require_origin = os.getenv("REQUIRE_ORIGIN", "").strip() in ("1", "true", "yes")
    rate_limit = _env_int("RATE_LIMIT_PER_IP")
    daily_cap = _env_int("FURNITURE_DAILY_CAP")
    hits = {}                          # ip → deque[시각]
    jobs, jobs_lock = {}, threading.Lock()   # 가구 찾기 작업 번호 → 상태·결과
    daily = {"day": None, "count": 0}

    def client_ip():
        fwd = request.headers.get("X-Forwarded-For", "")
        return (fwd.split(",")[0].strip() or request.remote_addr or "?")[:64]

    # 접속 열쇠(2026-12-08): start.bat이 휴대폰용 임시 공개 주소를 열 때 BANGLOG_KEY를 정해 QR 주소(?k=)에 넣는다.
    # 주소를 우연히 안 사람이 내 GPU·BAZE 키를 쓰지 못하게, 공개 주소로 온 AI 요청은 열쇠가 맞아야 받는다(이 PC 브라우저는 그냥 통과).
    access_key = os.getenv("BANGLOG_KEY", "").strip()

    def key_ok():
        if not access_key or is_local_request():
            return True
        given = request.headers.get("X-Scan-Key", "") or request.args.get("k", "")
        return hmac.compare_digest(given.encode(), access_key.encode())

    # ───── CORS (flask-cors 없이) ─────
    @app.before_request
    def preflight():
        if request.method != "OPTIONS":
            guarded = request.path.startswith("/api/") and request.path != "/api/health"
            if guarded and (request.method != "GET" or request.path.startswith(("/api/scan", "/api/project"))) and not key_ok():
                return jsonify(error=MSG_KEY), 403
            if request.method in ("POST", "PUT") and request.path.startswith("/api/"):
                if require_origin and not is_allowed_origin(request.headers.get("Origin")):
                    return jsonify(error=MSG_ORIGIN), 403
                if rate_limit:
                    now, q = time.time(), hits.setdefault(client_ip(), deque())
                    while q and now - q[0] > RATE_WINDOW_S:
                        q.popleft()
                    if len(q) >= rate_limit:
                        return jsonify(error=MSG_RATE), 429
                    q.append(now)
                    if len(hits) > 5000:   # 오래 쌓이지 않게
                        for k in [k for k, v in hits.items() if not v or now - v[-1] > RATE_WINDOW_S]:
                            hits.pop(k, None)
            return None
        if not is_allowed_origin(request.headers.get("Origin")):
            return jsonify(error=MSG_ORIGIN), 403
        return app.response_class(status=204)

    @app.after_request
    def add_cors_headers(resp):
        origin = request.headers.get("Origin")
        resp.headers.add("Vary", "Origin")
        if is_allowed_origin(origin):
            resp.headers["Access-Control-Allow-Origin"] = origin
            if request.method == "OPTIONS":
                resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS"
                resp.headers["Access-Control-Allow-Headers"] = request.headers.get(
                    "Access-Control-Request-Headers", "Content-Type")
                resp.headers["Access-Control-Max-Age"] = "600"
                # https://wonsang03.github.io → http://127.0.0.1 요청에 Chrome이 묻는 사설망 접근 허용
                if request.headers.get("Access-Control-Request-Private-Network") == "true":
                    resp.headers["Access-Control-Allow-Private-Network"] = "true"
        return resp

    # ───── 오류 → JSON ─────
    @app.errorhandler(ApiError)
    def on_api_error(e):
        return jsonify(error=e.message), e.status

    @app.errorhandler(layout.LayoutError)
    def on_layout_error(e):
        log.warning("layout failed status=%d type=%s", e.status, type(e).__name__)
        return jsonify(error=str(e)), e.status

    @app.errorhandler(furniture.FurnitureError)
    def on_furniture_error(e):
        log.warning("furniture failed status=%d reason=%s", e.status, e.reason)
        return jsonify(error=str(e)), e.status

    @app.errorhandler(413)
    def on_too_large(e):
        return jsonify(error=MSG_TOO_LARGE), 413

    @app.errorhandler(HTTPException)
    def on_http_error(e):
        messages = {
            404: "없는 주소입니다. /api/health, /api/layout, /api/furniture, /api/scan 중 하나를 쓰세요.",
            405: "이 주소에서 쓸 수 없는 방식입니다. /api/layout·/api/furniture·/api/scan은 POST, /api/health는 GET으로 요청해 주세요.",
            400: "요청 형식이 올바르지 않습니다. multipart/form-data로 'image' 항목에 사진을 넣어 보내 주세요.",
        }
        return jsonify(error=messages.get(e.code, f"요청을 처리하지 못했습니다(코드 {e.code}).")), e.code

    @app.errorhandler(Exception)
    def on_unexpected(e):
        log.exception("unhandled error on %s %s", request.method, request.path)
        return jsonify(error=MSG_INTERNAL), 500

    # ───── 라우트 ─────
    @app.get("/api/health")
    def health():
        layout_ok, layout_msg = layout.availability()
        config = furniture.load_config()
        scan_ok, scan_msg = scan3d.availability()
        body = {"ok": True, "layout": layout_ok, "furniture": bool(config.api_key), "scan": scan_ok}
        if scan_ok:
            body["scanDevice"] = scan3d.device()      # "cuda"(1분 안쪽) 또는 "cpu"(몇 분)
        messages = {}
        if not layout_ok:
            messages["layout"] = layout_msg
        if not config.api_key:
            messages["furniture"] = furniture.MSG_NO_KEY
        if not scan_ok:
            messages["scan"] = scan_msg
        if messages:
            body["messages"] = messages  # 쓸 수 없는 기능마다 다음에 할 일
        return jsonify(body)

    @app.post("/api/layout")
    def api_layout():
        img = read_upload_image()
        ok, msg = layout.availability()
        if not ok:
            raise ApiError(503, msg)
        cuboid = _flag(request.form.get("cuboid", request.args.get("cuboid")))
        t0 = time.perf_counter()
        result = layout.estimate_layout(img, cuboid=cuboid)
        log.info("layout ok size=%dx%d cuboid=%s corners=%d ms=%d total_ms=%d", img.width, img.height,
                 cuboid, len(result["corners"]), result["ms"], (time.perf_counter() - t0) * 1000)
        return jsonify(result)

    @app.post("/api/furniture")
    def api_furniture():
        img = read_upload_image()
        config = furniture.load_config()
        if not config.api_key:
            raise ApiError(503, furniture.MSG_NO_KEY)
        if daily_cap:
            today = time.strftime("%Y-%m-%d", time.gmtime())
            if daily["day"] != today:
                daily.update(day=today, count=0)
            if daily["count"] >= daily_cap:
                raise ApiError(429, MSG_DAILY)
            daily["count"] += 1
        # 공간 종류(화장실·현관…) 힌트. 모르는 값은 furniture가 무시한다.
        space = (request.form.get("space") or request.args.get("space") or "").strip()[:20] or None

        def run():
            t0 = time.perf_counter()
            result = furniture.detect_furniture(img, config, space=space)
            log.info("furniture ok space=%s items=%d openings=%d model=%s total_ms=%d", space if space in furniture.SPACE_HINTS else "-",
                     len(result["items"]), len(result["openings"]), result["model"], (time.perf_counter() - t0) * 1000)
            return result

        # async=1: 작업 번호를 바로 돌려주고 뒤에서 처리한다. BAZE가 10~20초 걸리는데 무료 터널·클라우드 게이트웨이는
        # 긴 요청을 중간에 끊으므로, 앱은 GET /api/furniture/<번호>로 몇 초마다 결과를 확인한다.
        if _flag(request.form.get("async", request.args.get("async"))):
            job = uuid.uuid4().hex
            now = time.time()
            with jobs_lock:
                for k in [k for k, v in jobs.items() if now - v["t"] > JOB_TTL_S]:
                    jobs.pop(k, None)
                jobs[job] = {"t": now, "done": False}

            def work():
                try:
                    out = {"done": True, "status": 200, "body": run()}
                except furniture.FurnitureError as e:
                    log.warning("furniture failed status=%d reason=%s", e.status, e.reason)
                    out = {"done": True, "status": e.status, "body": {"error": str(e)}}
                except Exception:
                    log.exception("furniture job failed")
                    out = {"done": True, "status": 500, "body": {"error": MSG_INTERNAL}}
                with jobs_lock:
                    if job in jobs:
                        jobs[job].update(out, t=time.time())

            threading.Thread(target=work, daemon=True).start()
            return jsonify(job=job), 202
        return jsonify(run())

    @app.get("/api/furniture/<job>")
    def api_furniture_job(job):
        with jobs_lock:
            j = dict(jobs.get(job) or {})
        if not j:
            raise ApiError(404, MSG_NO_JOB)
        if not j["done"]:
            return jsonify(status="running"), 202
        return jsonify(j["body"]), j["status"]

    app.register_blueprint(scan_bp)

    # ───── 웹앱(Project/web) ─────
    # 휴대폰은 카메라 때문에 https 주소가 필요하다. 임시 공개 주소 하나로 앱과 AI를 같이 내주면 서버 주소를 따로 고를 필요가 없다.
    @app.get("/")
    def web_index():
        html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
        # 이 서버가 준 화면이라는 표시: ai.js가 같은 주소의 /api를 쓴다(예전에 기억한 ?ai= 주소보다 먼저)
        html = html.replace("</head>", "<script>window.BANGLOG_SERVER = location.origin;</script>\n</head>", 1)
        resp = app.response_class(html, mimetype="text/html")
        resp.headers["Cache-Control"] = "no-cache"
        return resp

    # /api/로 시작하는 주소는 웹 파일 규칙에 걸리지 않게 한다: 걸리면 'GET /api/layout'이 405(방식 틀림) 대신 404가 된다
    app.url_map.converters["webpath"] = WebPath

    @app.get("/<webpath:name>")
    def web_file(name):
        resp = send_from_directory(WEB_DIR, name, max_age=0)
        return resp

    return app


app = create_app()


def main():
    parser = argparse.ArgumentParser(description="BangLog Scan AI server")
    parser.add_argument("--host", default=DEFAULT_HOST,
                        help="listen address (default 127.0.0.1 = this PC only; the BAZE key is yours)")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    layout_ok, _ = layout.availability()
    furniture_ok = bool(furniture.load_config().api_key)
    log.info("starting on http://%s:%d (layout=%s, furniture=%s)", args.host, args.port, layout_ok, furniture_ok)
    app.run(host=args.host, port=args.port, threaded=True)


if __name__ == "__main__":
    main()
