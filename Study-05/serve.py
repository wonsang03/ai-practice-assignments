#!/usr/bin/env python3
"""AI 공감 다이어리 · PDF 요약 AI 로컬 서버 (Study-05)

브라우저는 .env 파일을 읽을 수 없고, API 키를 HTML에 넣으면 누구나 볼 수 있다.
그래서 이 작은 서버가 키를 대신 들고 있다가 AI 요청만 중계한다.

- 파이썬 표준 라이브러리만 쓴다(따로 설치할 것 없음).
- 127.0.0.1(내 PC)에서만 열린다. 같은 와이파이의 다른 기기는 접속할 수 없다.
- 이 폴더의 화면 파일(index.html, index_pdf.html, vendor/)만 내보낸다. .env·.py·숨김 폴더는 내보내지 않는다.
- POST /api/chat 을 BAZE API 게이트웨이(OpenAI 호환)로 보낸다. 키는 서버 안에만 있고
  브라우저로 가는 응답·화면·로그에 절대 나가지 않는다.
- 요청마다 크레딧이 쓰이므로 자동 재시도는 하지 않는다(다시 시도는 사용자가 버튼으로).

실행:  python serve.py                 (다이어리를 브라우저로 연다)
       python serve.py --open pdf      (PDF 요약 AI를 연다)
       python serve.py --port 8800 --no-browser
"""
from __future__ import annotations

import argparse
import json
import os
import re
import socket
import socketserver
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

APP_ID = "study05-ai-apps"
VERSION = "1.0.0"
ROOT = Path(__file__).resolve().parent
DEFAULT_PORT = 8765
LOOPBACK_HOSTS = ("127.0.0.1", "localhost", "::1")

PROVIDERS = {
    "baze": {
        "name": "BAZE",
        "base_url": "https://api.baze.co/v1/gateway",
        "chat_path": "/chat/completions/",  # BAZE는 끝의 / 까지 붙인 주소를 쓴다(Study-04와 같음)
        "key_var": "BAZE_API_KEY",
        "url_var": "BAZE_BASE_URL",
        "model_var": "TEXT_MODEL",
        "default_model": "deepseek-v4.1-flash",
    },
    "openrouter": {  # 강의 원래 방식(선택). OpenRouter 키가 살아 있으면 AI_PROVIDER=openrouter 로 쓸 수 있다.
        "name": "OpenRouter",
        "base_url": "https://openrouter.ai/api/v1",
        "chat_path": "/chat/completions",
        "key_var": "OPENROUTER_API_KEY",
        "url_var": "OPENROUTER_BASE_URL",
        "model_var": "OPENROUTER_MODEL",
        "default_model": "deepseek/deepseek-chat-v3.1:free",
    },
}

TIMEOUT_SECONDS = 120
MAX_BODY_BYTES = 600_000        # PDF 조각 하나(약 1만 자)를 넉넉히 담는 크기
MAX_MESSAGES = 30
MAX_TOTAL_CHARS = 150_000
MAX_TOKENS_CAP = 8192          # 추론 모델은 생각 토큰도 여기에 포함된다
ALLOWED_ROLES = ("system", "user", "assistant")

# 내보내도 되는 파일: 확장자 허용 목록 + (폴더 안 파일은) vendor/ 아래만
STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",   # 윈도 레지스트리 설정과 상관없이 고정(모듈 스크립트는 MIME이 틀리면 안 뜬다)
    ".json": "application/json; charset=utf-8",
    ".bcmap": "application/octet-stream",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
STATIC_DIRS = ("vendor",)
PURPOSE_RE = re.compile(r"^[a-z0-9-]{1,24}$")


# ───────────────────────── 설정(.env) ─────────────────────────
def parse_env_file(path):
    """KEY=VALUE 형식의 .env를 읽는다. 없으면 빈 dict. 주석·빈 줄·따옴표·BOM·CRLF를 처리한다."""
    values = {}
    try:
        text = Path(path).read_text(encoding="utf-8-sig")
    except (FileNotFoundError, IsADirectoryError, PermissionError):
        return values
    except UnicodeDecodeError:
        text = Path(path).read_text(encoding="cp949", errors="replace")
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.lower().startswith("export "):
            line = line[7:].lstrip()
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        elif " #" in value:  # KEY=값 # 설명  → 설명은 뺀다
            value = value.split(" #", 1)[0].rstrip()
        if key:
            values[key] = value
    return values


@dataclass
class Config:
    provider: str
    api_key: str
    base_url: str
    model: str

    @property
    def info(self):
        return PROVIDERS[self.provider]

    @property
    def chat_url(self):
        return self.base_url.rstrip("/") + self.info["chat_path"]

    def __repr__(self):  # 실수로 출력해도 키가 드러나지 않게
        return (f"Config(provider={self.provider!r}, api_key={'설정됨' if self.api_key else '없음'}, "
                f"base_url={self.base_url!r}, model={self.model!r})")

    __str__ = __repr__


def load_config(env_path=None, environ=None):
    """.env와 환경 변수로 설정을 만든다. 이미 있는 환경 변수가 .env보다 우선한다(Study-04와 같은 규칙)."""
    merged = dict(parse_env_file(env_path or ROOT / ".env"))
    env = os.environ if environ is None else environ
    for k, v in env.items():
        if v is not None and str(v).strip() != "":
            merged[k] = str(v)

    def get(name):
        return (merged.get(name) or "").strip()

    provider = get("AI_PROVIDER").lower()
    if provider not in PROVIDERS:
        provider = "baze" if get("BAZE_API_KEY") or not get("OPENROUTER_API_KEY") else "openrouter"
    info = PROVIDERS[provider]
    return Config(
        provider=provider,
        api_key=get(info["key_var"]),
        base_url=(get(info["url_var"]) or info["base_url"]).rstrip("/"),
        model=get(info["model_var"]) or info["default_model"],
    )


class ConfigSource:
    """.env를 저장하면 서버를 다시 켜지 않아도 다음 요청부터 반영한다(파일 수정 시각으로 확인)."""

    def __init__(self, env_path=None, environ=None):
        self.env_path = Path(env_path or ROOT / ".env")
        self.environ = dict(os.environ if environ is None else environ)
        self._lock = threading.Lock()
        self._stamp = object()
        self._config = None

    def _file_stamp(self):
        try:
            st = self.env_path.stat()
            return (st.st_mtime_ns, st.st_size)
        except OSError:
            return None

    def get(self):
        with self._lock:
            stamp = self._file_stamp()
            if self._config is None or stamp != self._stamp:
                self._config = load_config(self.env_path, self.environ)
                self._stamp = stamp
            return self._config


# ───────────────────────── AI 요청 ─────────────────────────
class ApiError(Exception):
    """브라우저에 그대로 보여 줘도 되는 오류(키를 포함하지 않는다)."""

    def __init__(self, status, message, code=None, detail=""):
        super().__init__(message)
        self.status = status
        self.message = message
        self.code = code
        self.detail = detail

    def to_json(self):
        body = {"ok": False, "error": self.message}
        if self.code is not None:
            body["code"] = self.code
        if self.detail:
            body["detail"] = self.detail
        return body


UPSTREAM_MESSAGES = {
    400: "요청이 거부되었어요. 글이 너무 길거나, 모델이 이 요청 형식을 지원하지 않을 수 있어요. (.env의 {model_var} 확인)",
    401: "API 키가 올바르지 않아요. .env의 {key_var}를 확인해 주세요. (키는 발급한 {name} 주소에서만 동작해요)",
    402: "{name} 크레딧(사용 한도)이 부족해요. {name} 대시보드에서 사용량을 확인해 주세요.",
    403: "이 키로는 쓸 수 없는 모델이에요. .env의 {model_var}를 다른 모델로 바꿔 주세요.",
    404: "모델을 찾을 수 없어요. .env의 {model_var}가 {name} 모델 목록에 있는 ID인지 확인해 주세요.",
    408: "모델 응답이 너무 오래 걸렸어요. 잠시 후 다시 시도해 주세요.",
    413: "보낸 글이 너무 길어요. 더 짧게 나눠서 시도해 주세요.",
    429: "요청이 너무 많아요(사용 한도 초과). 1분쯤 뒤에 다시 시도해 주세요.",
}


def scrub(text, secret):
    """글자 속에 키가 섞여 있으면 *** 로 가린다."""
    text = str(text)
    if secret:
        text = text.replace(secret, "***")
    return text


def upstream_message(status, config):
    info = config.info
    fmt = UPSTREAM_MESSAGES.get(status)
    if fmt is None:
        if isinstance(status, int) and status >= 500:
            fmt = "AI 서버({name})에 일시적인 문제가 있어요. 잠시 후 다시 시도해 주세요."
        else:
            fmt = "AI 요청에 실패했어요(코드 " + str(status) + ")."
    return fmt.format(name=info["name"], key_var=info["key_var"], model_var=info["model_var"])


def validate_chat_request(body):
    """브라우저가 보낸 요청을 검사해 (messages, temperature, max_tokens, purpose)를 돌려준다."""
    if not isinstance(body, dict):
        raise ApiError(400, "요청 형식이 올바르지 않아요.")
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages:
        raise ApiError(400, "보낼 내용(messages)이 없어요.")
    if len(messages) > MAX_MESSAGES:
        raise ApiError(400, "메시지가 너무 많아요.")
    clean, total = [], 0
    for m in messages:
        if not isinstance(m, dict) or m.get("role") not in ALLOWED_ROLES or not isinstance(m.get("content"), str):
            raise ApiError(400, "메시지 형식이 올바르지 않아요.")
        total += len(m["content"])
        clean.append({"role": m["role"], "content": m["content"]})
    if not any(m["role"] == "user" and m["content"].strip() for m in clean):
        raise ApiError(400, "보낼 글이 비어 있어요.")
    if total > MAX_TOTAL_CHARS:
        raise ApiError(413, "보낸 글이 너무 길어요. 더 짧게 나눠서 시도해 주세요.")

    def number(name, default, lo, hi, cast):
        v = body.get(name, default)
        if isinstance(v, bool):
            v = default
        try:
            v = cast(v)
        except (TypeError, ValueError):
            v = default
        return max(lo, min(hi, v))

    temperature = number("temperature", 0.5, 0.0, 1.5, float)
    max_tokens = number("max_tokens", 1024, 16, MAX_TOKENS_CAP, int)
    purpose = body.get("purpose") if isinstance(body.get("purpose"), str) and PURPOSE_RE.match(body.get("purpose")) else "chat"
    return clean, temperature, max_tokens, purpose


def build_upstream_request(config, messages, temperature, max_tokens):
    """(url, headers, payload). 네트워크는 쓰지 않는다. 모델은 브라우저가 아니라 서버 설정에서 정한다."""
    headers = {
        "Authorization": f"Bearer {config.api_key}",
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": f"study05-local-server/{VERSION}",
    }
    if config.provider == "openrouter":
        headers["X-Title"] = "Study-05 AI Apps"
    payload = {
        "model": config.model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": False,
    }
    return config.chat_url, headers, payload


def _message_text(body):
    choice = body["choices"][0]
    content = choice["message"].get("content")
    if isinstance(content, list):  # 일부 모델은 조각 배열로 돌려준다
        content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
    return (content or ""), choice.get("finish_reason")


def call_upstream(config, messages, temperature, max_tokens, opener=None):
    """AI 모델을 호출해 {content, model, usage, truncated}를 돌려준다. 실패하면 ApiError(키 미포함)."""
    info = config.info
    if not config.api_key:
        raise ApiError(503, f"API 키가 없어요. Study-05 폴더의 .env 파일에 {info['key_var']}를 넣고 저장한 뒤 다시 시도해 주세요.",
                       code="no_key")
    url, headers, payload = build_upstream_request(config, messages, temperature, max_tokens)
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"), headers=headers, method="POST")
    open_fn = opener or urllib.request.urlopen
    try:
        with open_fn(req, timeout=TIMEOUT_SECONDS) as res:
            status = getattr(res, "status", 200)
            raw = res.read(8_000_000)
    except urllib.error.HTTPError as e:
        status = e.code
        try:
            raw = e.read(200_000)
        except Exception:
            raw = b""
    except (TimeoutError, socket.timeout):
        raise ApiError(504, "모델 응답이 너무 오래 걸렸어요. 잠시 후 다시 시도해 주세요.", code="timeout") from None
    except (urllib.error.URLError, ConnectionError, OSError):
        raise ApiError(502, f"AI 서버에 연결하지 못했어요. 인터넷 연결과 .env의 {info['url_var']}를 확인해 주세요.",
                       code="network") from None

    try:
        body = json.loads(raw.decode("utf-8", errors="replace")) if raw else {}
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}

    err = body.get("error")
    if status != 200 or err:
        code = status
        if status == 200 and isinstance(err, dict) and isinstance(err.get("code"), int):
            code = err["code"]  # 게이트웨이가 200 응답 안에 error를 담아 보내는 경우
        detail = ""
        if isinstance(err, dict) and isinstance(err.get("message"), str):
            detail = err["message"]
        elif isinstance(err, str):
            detail = err
        detail = scrub(detail, config.api_key)[:200]
        http_status = 504 if code in (408, 504) else 502
        raise ApiError(http_status, scrub(upstream_message(code, config), config.api_key), code=code, detail=detail)

    try:
        content, finish = _message_text(body)
    except (KeyError, IndexError, TypeError, AttributeError):
        raise ApiError(502, "모델의 응답 형식을 이해하지 못했어요. 다시 시도해 주세요.", code="bad_format") from None
    if not content.strip():
        if finish == "length":  # 추론(생각)에 토큰을 다 써서 답을 쓰기 전에 길이 한도에 걸린 경우
            raise ApiError(502, "모델이 답을 다 쓰기 전에 길이 한도에 걸렸어요. 다시 시도해 주세요.", code="length")
        raise ApiError(502, "모델이 빈 답을 보냈어요. 다시 시도해 주세요.", code="empty")

    usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
    usage = {k: usage[k] for k in ("prompt_tokens", "completion_tokens", "total_tokens") if isinstance(usage.get(k), int)}
    return {
        "content": scrub(content, config.api_key),
        "model": str(body.get("model") or config.model),
        "usage": usage,
        "truncated": finish == "length",
    }


# ───────────────────────── 정적 파일 ─────────────────────────
def resolve_static(root, url_path):
    """URL 경로를 이 폴더 안의 내보내도 되는 파일로 바꾼다. 안 되면 None.

    막는 것: ..·. 경로 탈출, 숨김 파일/폴더(.env, .claude, .git), 역슬래시·NUL, 허용 안 된 확장자(.py 등),
    vendor/ 밖의 하위 폴더(tests/, docs/ 등).
    """
    path = urllib.parse.urlsplit(url_path).path
    try:
        path = urllib.parse.unquote(path, errors="strict")
    except UnicodeDecodeError:
        return None
    if "\\" in path or "\x00" in path or ":" in path:
        return None
    if path in ("", "/"):
        path = "/index.html"
    if not path.startswith("/"):
        return None
    parts = path[1:].split("/")
    for p in parts:
        if p in ("", ".", "..") or p.startswith(".") or p != p.strip() or p.endswith("."):
            return None
    if len(parts) > 1 and parts[0] not in STATIC_DIRS:
        return None
    if Path(parts[-1]).suffix.lower() not in STATIC_TYPES:
        return None
    root = Path(root).resolve()
    target = root.joinpath(*parts).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target if target.is_file() else None


# ───────────────────────── HTTP 서버 ─────────────────────────
class Handler(BaseHTTPRequestHandler):
    server_version = "Study05Local/" + VERSION
    sys_version = ""

    # ── 공통 ──
    def _log(self, text):
        stream = getattr(self.server, "log_stream", None) or sys.stderr
        try:
            stream.write(time.strftime("[%H:%M:%S] ") + text + "\n")
            stream.flush()
        except Exception:
            pass

    def log_request(self, code="-", size="-"):
        path = urllib.parse.urlsplit(self.path).path[:120]
        if path.startswith("/api/"):
            return  # API 요청은 do_POST에서 따로(더 자세히) 남긴다
        if isinstance(code, int) and code >= 400:
            self._log(f"{self.command} {path} → {code}")

    def log_error(self, format, *args):  # noqa: A002 (부모 시그니처)
        self._log("요청 오류: " + (format % args)[:160].encode("ascii", "replace").decode("ascii"))

    def log_message(self, format, *args):  # noqa: A002 — 기본 로그(요청 줄·헤더)는 남기지 않는다
        return

    def _security_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")

    def _send_json(self, status, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self._security_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _send_text(self, status, text):
        data = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._security_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _allowed_origins(self):
        port = self.server.server_port
        return {f"http://127.0.0.1:{port}", f"http://localhost:{port}", f"http://[::1]:{port}"}

    def _host_ok(self):
        """DNS 리바인딩(남의 사이트가 내 서버 주소인 척하기)을 막는다: Host는 내 PC 주소여야 한다."""
        host = (self.headers.get("Host") or "").strip().lower()
        return ("http://" + host) in self._allowed_origins()

    def _origin_ok(self):
        """다른 사이트에서 몰래 보낸 요청(내 크레딧을 쓰는 CSRF)을 막는다."""
        origin = self.headers.get("Origin")
        if origin is not None and origin.strip().lower() not in self._allowed_origins():
            return False
        site = (self.headers.get("Sec-Fetch-Site") or "").lower()
        return site in ("", "same-origin", "none")

    # ── GET ──
    def do_GET(self):
        if not self._host_ok():
            return self._send_text(403, "이 서버는 http://127.0.0.1:%d 주소로만 열 수 있어요." % self.server.server_port)
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/health":
            config = self.server.config_source.get()
            return self._send_json(200, {
                "ok": True,
                "app": APP_ID,
                "version": VERSION,
                "provider": config.info["name"],
                "model": config.model,
                "configured": bool(config.api_key),
                "keyVar": config.info["key_var"],
            })
        if path.startswith("/api/"):
            return self._send_json(404, {"ok": False, "error": "없는 API 주소예요."})
        target = resolve_static(self.server.root, self.path)
        if target is None:
            return self._send_text(404, "파일을 찾을 수 없어요.")
        try:
            data = target.read_bytes()
        except OSError:
            return self._send_text(404, "파일을 찾을 수 없어요.")
        self.send_response(200)
        self.send_header("Content-Type", STATIC_TYPES[target.suffix.lower()])
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self._security_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    do_HEAD = do_GET

    # ── POST ──
    def do_POST(self):
        started = time.monotonic()
        path = urllib.parse.urlsplit(self.path).path
        if not self._host_ok():
            return self._send_json(403, {"ok": False, "error": "허용되지 않은 주소에서 온 요청이에요."})
        if path != "/api/chat":
            return self._send_json(404, {"ok": False, "error": "없는 API 주소예요."})
        if not self._origin_ok():
            self._log("POST /api/chat → 403 (다른 사이트에서 온 요청 차단)")
            return self._send_json(403, {"ok": False, "error": "다른 사이트에서 온 요청은 받지 않아요."})
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            return self._send_json(415, {"ok": False, "error": "JSON 요청만 받아요."})
        if self.headers.get("Transfer-Encoding"):
            return self._send_json(411, {"ok": False, "error": "요청 길이(Content-Length)가 필요해요."})
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            return self._send_json(411, {"ok": False, "error": "요청 길이(Content-Length)가 필요해요."})
        if length < 0 or length > MAX_BODY_BYTES:
            self.close_connection = True
            return self._send_json(413, {"ok": False, "error": "보낸 글이 너무 길어요. 더 짧게 나눠서 시도해 주세요."})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return self._send_json(400, {"ok": False, "error": "요청을 읽지 못했어요(JSON 형식 오류)."})

        config = self.server.config_source.get()
        purpose = "chat"
        try:
            messages, temperature, max_tokens, purpose = validate_chat_request(body)
            result = call_upstream(config, messages, temperature, max_tokens, opener=self.server.upstream_opener)
        except ApiError as e:
            took = time.monotonic() - started
            code = f" (코드 {e.code})" if e.code is not None else ""
            self._log(f"POST /api/chat → {e.status} · {purpose} · {took:.1f}초{code}")
            return self._send_json(e.status, e.to_json())
        took = time.monotonic() - started
        u = result["usage"]
        tokens = f" · 토큰 {u.get('prompt_tokens', '?')}+{u.get('completion_tokens', '?')}" if u else ""
        self._log(f"POST /api/chat → 200 · {purpose} · {result['model']} · {took:.1f}초{tokens}")
        result["ok"] = True
        result["elapsed"] = round(took, 2)
        return self._send_json(200, result)

    def do_OPTIONS(self):
        # CORS를 열지 않는다(다른 사이트의 요청을 허용하지 않음)
        return self._send_json(405, {"ok": False, "error": "허용되지 않은 요청이에요."})

    def do_PUT(self):
        return self.do_OPTIONS()

    do_DELETE = do_PATCH = do_PUT


class LocalServer(socketserver.ThreadingMixIn, HTTPServer):
    daemon_threads = True
    # 윈도에서 SO_REUSEADDR를 켜면 같은 포트에 서버가 두 개 뜰 수 있다 → 끄고, 독점 사용을 켠다.
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        socketserver.TCPServer.server_bind(self)  # HTTPServer.server_bind의 느린 getfqdn() 호출을 건너뛴다
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port


def make_server(port=DEFAULT_PORT, host="127.0.0.1", root=ROOT, config_source=None, upstream_opener=None,
                log_stream=None):
    """내 PC에서만 접속되는 서버를 만든다(아직 serve_forever 전). 다른 주소로 열려고 하면 거부한다."""
    if host not in LOOPBACK_HOSTS:
        raise ValueError("이 서버는 API 키를 쓰므로 내 PC(127.0.0.1)에서만 열 수 있어요.")
    if host == "localhost":
        host = "127.0.0.1"
    cls = LocalServer
    if host == "::1":
        cls = type("LocalServer6", (LocalServer,), {"address_family": socket.AF_INET6})
    server = cls((host, port), Handler)
    server.root = Path(root).resolve()
    server.config_source = config_source or ConfigSource()
    server.upstream_opener = upstream_opener
    server.log_stream = log_stream
    return server


def probe_existing(port, timeout=1.5):
    """이 포트에 이미 우리 서버가 켜져 있으면 True."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8")).get("app") == APP_ID
    except Exception:
        return False


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(errors="replace")
        except Exception:
            pass
    ap = argparse.ArgumentParser(description="AI 공감 다이어리 · PDF 요약 AI 로컬 서버")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"포트 번호(기본 {DEFAULT_PORT})")
    ap.add_argument("--no-browser", action="store_true", help="브라우저를 자동으로 열지 않기")
    ap.add_argument("--open", choices=("diary", "pdf"), default="diary", help="처음 열 화면")
    ap.add_argument("--env-file", default=None, help="설정 파일 경로(기본: 이 폴더의 .env)")
    args = ap.parse_args(argv)

    page = "/" if args.open == "diary" else "/index_pdf.html"
    url = f"http://127.0.0.1:{args.port}{page}"
    source = ConfigSource(args.env_file)
    try:
        server = make_server(args.port, config_source=source)
    except OSError:
        if probe_existing(args.port):
            print(f"서버가 이미 켜져 있어요. 브라우저로 엽니다: {url}")
            if not args.no_browser:
                webbrowser.open(url)
            return 0
        print(f"[오류] {args.port}번 포트를 다른 프로그램이 쓰고 있어요.")
        print(f"       그 프로그램을 끄거나, 다른 포트로 켜 주세요: python serve.py --port {args.port + 1}")
        print("       (포트를 바꾸면 주소가 달라져서, 브라우저에 저장된 일기도 따로 보여요)")
        return 1

    config = source.get()
    print("=" * 60)
    print(" AI 공감 다이어리 · PDF 요약 AI  (Study-05 로컬 서버)")
    print("=" * 60)
    print(f" 다이어리   : http://127.0.0.1:{args.port}/")
    print(f" PDF 요약 AI: http://127.0.0.1:{args.port}/index_pdf.html")
    key_state = "설정됨" if config.api_key else f"없음 → .env에 {config.info['key_var']}를 넣어 주세요"
    print(f" AI 연결    : {config.info['name']} · 모델 {config.model} · 키 {key_state}")
    print(" 내 PC(127.0.0.1)에서만 열립니다. 끄려면 이 창에서 Ctrl+C 를 누르거나 창을 닫으세요.")
    print("-" * 60)
    if not args.no_browser:
        threading.Timer(0.6, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        print("서버를 껐어요.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
