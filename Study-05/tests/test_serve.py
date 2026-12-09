"""serve.py 테스트: python -m unittest discover -s tests -v

네트워크·실제 API 키 없이 돈다. 업스트림(BAZE)은 127.0.0.1에 띄운 가짜 서버로 대신하고,
가짜 키(FAKE_KEY)가 응답·로그 어디에도 나오지 않는지 확인한다.
"""
import contextlib
import http.client
import io
import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import serve  # noqa: E402

FAKE_KEY = "sk-test-FAKE-KEY-1234567890-abcdef"
NO_PROXY_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({})).open


class FixedSource:
    def __init__(self, config):
        self.config = config

    def get(self):
        return self.config


def make_config(base_url, key=FAKE_KEY, model="test-model", provider="baze"):
    return serve.Config(provider=provider, api_key=key, base_url=base_url, model=model)


# ───────── 가짜 업스트림(BAZE 흉내) ─────────
class FakeUpstreamHandler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        self.server.calls.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
        status, payload, delay = self.server.script(body)
        if delay:
            time.sleep(delay)
        data = payload if isinstance(payload, bytes) else json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def ok_reply(content, finish="stop", model="test-model"):
    return {"model": model, "choices": [{"message": {"role": "assistant", "content": content}, "finish_reason": finish}],
            "usage": {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18}}


class FakeUpstream:
    def __init__(self):
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeUpstreamHandler)
        self.httpd.daemon_threads = True
        self.httpd.calls = []
        self.httpd.script = lambda body: (200, ok_reply("안녕하세요"), 0)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    @property
    def base_url(self):
        return f"http://127.0.0.1:{self.httpd.server_address[1]}/v1/gateway"

    @property
    def calls(self):
        return self.httpd.calls

    def set(self, fn):
        self.httpd.script = fn

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ───────── 설정 ─────────
class EnvTests(unittest.TestCase):
    def test_parse_env_file(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / ".env"
            p.write_bytes("\ufeff# 주석\r\nBAZE_API_KEY=abc\r\nexport TEXT_MODEL = \"m-1\" \r\nA='x y'\r\nB=값 # 설명\r\n\r\nNOEQUALS\r\nC=a#b\r\n".encode("utf-8"))
            env = serve.parse_env_file(p)
            self.assertEqual(env, {"BAZE_API_KEY": "abc", "TEXT_MODEL": "m-1", "A": "x y", "B": "값", "C": "a#b"})
            self.assertEqual(serve.parse_env_file(Path(d) / "없음.env"), {})

    def test_load_config_defaults_and_precedence(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / ".env"
            p.write_text("BAZE_API_KEY=file-key\nTEXT_MODEL=file-model\nBAZE_BASE_URL=https://x.example/gw/\n", encoding="utf-8")
            c = serve.load_config(p, environ={})
            self.assertEqual((c.provider, c.api_key, c.model, c.base_url), ("baze", "file-key", "file-model", "https://x.example/gw"))
            self.assertEqual(c.chat_url, "https://x.example/gw/chat/completions/")
            c2 = serve.load_config(p, environ={"TEXT_MODEL": "env-model", "BAZE_API_KEY": ""})
            self.assertEqual(c2.model, "env-model", "환경 변수가 .env보다 우선")
            self.assertEqual(c2.api_key, "file-key", "빈 환경 변수는 무시")
            c3 = serve.load_config(Path(d) / "none.env", environ={})
            self.assertEqual((c3.provider, c3.model, c3.base_url, c3.api_key),
                             ("baze", "deepseek-v4.1-flash", "https://api.baze.co/v1/gateway", ""))

    def test_provider_selection(self):
        none = Path(tempfile.gettempdir()) / "study05-no-such.env"
        c = serve.load_config(none, environ={"OPENROUTER_API_KEY": "or-key"})
        self.assertEqual((c.provider, c.api_key, c.model), ("openrouter", "or-key", "deepseek/deepseek-chat-v3.1:free"))
        self.assertEqual(c.chat_url, "https://openrouter.ai/api/v1/chat/completions")
        c = serve.load_config(none, environ={"OPENROUTER_API_KEY": "or-key", "BAZE_API_KEY": "b"})
        self.assertEqual(c.provider, "baze", "BAZE 키가 있으면 BAZE가 기본")
        c = serve.load_config(none, environ={"OPENROUTER_API_KEY": "or-key", "BAZE_API_KEY": "b", "AI_PROVIDER": "OpenRouter"})
        self.assertEqual(c.provider, "openrouter")

    def test_repr_hides_key(self):
        c = make_config("https://x", key=FAKE_KEY)
        self.assertNotIn(FAKE_KEY, repr(c))
        self.assertNotIn(FAKE_KEY, str(c))
        self.assertIn("설정됨", repr(c))

    def test_config_source_reloads_after_env_edit(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / ".env"
            p.write_text("BAZE_API_KEY=\n", encoding="utf-8")
            src = serve.ConfigSource(p, environ={})
            self.assertEqual(src.get().api_key, "")
            p.write_text("BAZE_API_KEY=new-key\n", encoding="utf-8")
            st = p.stat()
            os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns + 5_000_000_000))
            self.assertEqual(src.get().api_key, "new-key")


# ───────── 요청 검사·업스트림 요청 ─────────
class RequestTests(unittest.TestCase):
    def test_validate_errors(self):
        bad = [None, [], {}, {"messages": []}, {"messages": "hi"},
               {"messages": [{"role": "tool", "content": "x"}]},
               {"messages": [{"role": "user", "content": 3}]},
               {"messages": [{"role": "system", "content": "only system"}]},
               {"messages": [{"role": "user", "content": "x"}] * (serve.MAX_MESSAGES + 1)}]
        for body in bad:
            with self.assertRaises(serve.ApiError, msg=repr(body)[:60]) as cm:
                serve.validate_chat_request(body)
            self.assertEqual(cm.exception.status, 400)
        with self.assertRaises(serve.ApiError) as cm:
            serve.validate_chat_request({"messages": [{"role": "user", "content": "가" * (serve.MAX_TOTAL_CHARS + 1)}]})
        self.assertEqual(cm.exception.status, 413)

    def test_validate_clamps_and_strips(self):
        msgs, t, mt, purpose = serve.validate_chat_request({
            "messages": [{"role": "user", "content": "안녕", "name": "x", "extra": 1}],
            "temperature": 9, "max_tokens": 999999, "purpose": "pdf-map", "model": "evil-model"})
        self.assertEqual(msgs, [{"role": "user", "content": "안녕"}])
        self.assertEqual((t, mt, purpose), (1.5, serve.MAX_TOKENS_CAP, "pdf-map"))
        _, t, mt, purpose = serve.validate_chat_request({"messages": [{"role": "user", "content": "a"}],
                                                         "temperature": True, "max_tokens": "abc", "purpose": "<script>"})
        self.assertEqual((t, mt, purpose), (0.5, 1024, "chat"))

    def test_build_upstream_request_uses_server_model(self):
        cfg = make_config("https://api.baze.co/v1/gateway/", model="deepseek-v4.1-flash")
        url, headers, payload = serve.build_upstream_request(cfg, [{"role": "user", "content": "a"}], 0.3, 100)
        self.assertEqual(url, "https://api.baze.co/v1/gateway/chat/completions/")
        self.assertEqual(headers["Authorization"], "Bearer " + FAKE_KEY)
        self.assertEqual(payload["model"], "deepseek-v4.1-flash")
        self.assertEqual((payload["temperature"], payload["max_tokens"], payload["stream"]), (0.3, 100, False))


class FakeResponse:
    def __init__(self, status, body):
        self.status = status
        self._body = body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")

    def read(self, n=-1):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def opener_returning(status, body):
    def _open(req, timeout=None):
        if status != 200:
            raise urllib.error.HTTPError(req.full_url, status, "err", {}, io.BytesIO(
                body if isinstance(body, bytes) else json.dumps(body).encode("utf-8")))
        return FakeResponse(status, body)
    return _open


def opener_raising(exc):
    def _open(req, timeout=None):
        raise exc
    return _open


class CallUpstreamTests(unittest.TestCase):
    cfg = make_config("https://gw.example/v1/gateway")
    msgs = [{"role": "user", "content": "hi"}]

    def call(self, opener, cfg=None):
        return serve.call_upstream(cfg or self.cfg, self.msgs, 0.5, 100, opener=opener)

    def assertApiError(self, opener, status, code=None, contains=None, cfg=None):
        with self.assertRaises(serve.ApiError) as cm:
            self.call(opener, cfg)
        e = cm.exception
        self.assertEqual(e.status, status)
        if code is not None:
            self.assertEqual(e.code, code)
        if contains:
            self.assertIn(contains, e.message)
        blob = json.dumps(e.to_json(), ensure_ascii=False)
        self.assertNotIn(FAKE_KEY, blob)
        return e

    def test_success_plain_and_list_content(self):
        r = self.call(opener_returning(200, ok_reply("답이에요")))
        self.assertEqual(r["content"], "답이에요")
        self.assertEqual(r["usage"], {"prompt_tokens": 11, "completion_tokens": 7, "total_tokens": 18})
        self.assertFalse(r["truncated"])
        body = {"choices": [{"message": {"content": [{"type": "text", "text": "조각1"}, {"type": "text", "text": "조각2"}]}, "finish_reason": "length"}]}
        r = self.call(opener_returning(200, body))
        self.assertEqual(r["content"], "조각1조각2")
        self.assertTrue(r["truncated"])
        self.assertEqual(r["model"], "test-model")

    def test_no_key(self):
        self.assertApiError(None, 503, "no_key", "BAZE_API_KEY", cfg=make_config("https://x", key=""))

    def test_status_messages(self):
        cases = {401: "BAZE_API_KEY", 402: "크레딧", 403: "TEXT_MODEL", 404: "TEXT_MODEL", 429: "1분", 500: "일시적인", 503: "일시적인", 418: "418"}
        for status, text in cases.items():
            e = self.assertApiError(opener_returning(status, {"error": {"message": "x"}}), 502, status, text)
        e = self.assertApiError(opener_returning(408, {}), 504, 408)

    def test_error_body_echoing_key_is_scrubbed(self):
        body = {"error": {"message": f"Invalid key: Bearer {FAKE_KEY}", "code": 401}}
        e = self.assertApiError(opener_returning(401, body), 502, 401)
        self.assertIn("***", e.detail)

    def test_error_inside_200(self):
        self.assertApiError(opener_returning(200, {"error": {"code": 402, "message": "no credit"}}), 502, 402, "크레딧")
        self.assertApiError(opener_returning(200, {"error": "boom"}), 502, 200)

    def test_bad_and_empty_bodies(self):
        self.assertApiError(opener_returning(200, b"<html>not json"), 502, "bad_format")
        self.assertApiError(opener_returning(200, {"choices": []}), 502, "bad_format")
        self.assertApiError(opener_returning(200, ok_reply("   ")), 502, "empty")
        self.assertApiError(opener_returning(200, ok_reply(None)), 502, "empty")
        # 추론 모델이 생각에 토큰을 다 써서 본문 없이 잘린 경우
        self.assertApiError(opener_returning(200, ok_reply("", finish="length")), 502, "length", "길이 한도")

    def test_network_and_timeout(self):
        self.assertApiError(opener_raising(urllib.error.URLError("refused")), 502, "network", "BAZE_BASE_URL")
        self.assertApiError(opener_raising(ConnectionResetError()), 502, "network")
        self.assertApiError(opener_raising(TimeoutError()), 504, "timeout")
        self.assertApiError(opener_raising(socket.timeout()), 504, "timeout")

    def test_model_reply_containing_key_is_scrubbed(self):
        r = self.call(opener_returning(200, ok_reply(f"키는 {FAKE_KEY} 입니다")))
        self.assertNotIn(FAKE_KEY, r["content"])


# ───────── 정적 파일 경로 검사 ─────────
class StaticPathTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name)
        (root / "index.html").write_text("<h1>home</h1>", encoding="utf-8")
        (root / "index_pdf.html").write_text("<h1>pdf</h1>", encoding="utf-8")
        (root / ".env").write_text(f"BAZE_API_KEY={FAKE_KEY}\n", encoding="utf-8")
        (root / "serve.py").write_text("print('secret code')", encoding="utf-8")
        (root / "vendor" / "pdfjs").mkdir(parents=True)
        (root / "vendor" / "pdfjs" / "pdf.min.mjs").write_text("export const x = 1;", encoding="utf-8")
        (root / "vendor" / "pdfjs" / "LICENSE").write_text("license", encoding="utf-8")
        (root / "vendor" / ".hidden.js").write_text("x", encoding="utf-8")
        (root / "tests").mkdir()
        (root / "tests" / "page.html").write_text("test", encoding="utf-8")
        (root / ".claude").mkdir()
        (root / ".claude" / "a.html").write_text("agent", encoding="utf-8")
        cls.root = root

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_allowed(self):
        r = self.root.resolve()
        self.assertEqual(serve.resolve_static(self.root, "/"), r / "index.html")
        self.assertEqual(serve.resolve_static(self.root, "/index.html?x=1#y"), r / "index.html")
        self.assertEqual(serve.resolve_static(self.root, "/index_pdf.html"), r / "index_pdf.html")
        self.assertEqual(serve.resolve_static(self.root, "/vendor/pdfjs/pdf.min.mjs"), r / "vendor" / "pdfjs" / "pdf.min.mjs")
        self.assertEqual(serve.resolve_static(self.root, "/vendor/pdfjs/pdf%2Emin.mjs"), r / "vendor" / "pdfjs" / "pdf.min.mjs")

    def test_blocked(self):
        blocked = [
            "/.env", "/%2eenv", "/%2Eenv", "/serve.py", "/../.env", "/%2e%2e/.env", "/vendor/../.env",
            "/vendor/%2e%2e/.env", "/vendor/..%2f.env", "/..%5c.env", "/vendor\\..\\serve.py", "/.env%00.html",
            "/index.html%00", "//etc/passwd", "/C:/Windows/win.ini", "/index.html::$DATA", "/index.html.",
            "/vendor/pdfjs/LICENSE", "/vendor/.hidden.js", "/tests/page.html", "/.claude/a.html", "/nope.html",
            "/%c0%ae%c0%ae/.env", "/vendor/pdfjs/", "/vendor", "/index.html ", "/index.html%20", "/docs/agent-log.md",
        ]
        for p in blocked:
            self.assertIsNone(serve.resolve_static(self.root, p), p)


# ───────── 실제 HTTP 서버 ─────────
class LiveServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = Path(cls.tmp.name)
        (root / "index.html").write_text("<!DOCTYPE html><title>diary</title>", encoding="utf-8")
        (root / ".env").write_text(f"BAZE_API_KEY={FAKE_KEY}\n", encoding="utf-8")
        (root / "vendor" / "pdfjs").mkdir(parents=True)
        (root / "vendor" / "pdfjs" / "pdf.min.mjs").write_text("export const x = 1;", encoding="utf-8")
        (root / "vendor" / "pdfjs" / "a.bcmap").write_bytes(b"\x00\x01")
        cls.upstream = FakeUpstream()
        cls.log = io.StringIO()
        cls.source = FixedSource(make_config(cls.upstream.base_url))
        cls.server = serve.make_server(0, root=root, config_source=cls.source, upstream_opener=NO_PROXY_OPENER, log_stream=cls.log)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.upstream.close()
        cls.tmp.cleanup()

    def setUp(self):
        self.source.config = make_config(self.upstream.base_url)
        self.upstream.set(lambda body: (200, ok_reply("안녕하세요"), 0))
        self.upstream.calls.clear()

    def request(self, method, path, body=None, headers=None, raw_body=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        h = {"Host": f"127.0.0.1:{self.port}"}
        if body is not None:
            raw_body = json.dumps(body, ensure_ascii=False).encode("utf-8")
            h["Content-Type"] = "application/json"
        if raw_body is not None:
            h["Content-Length"] = str(len(raw_body))
        h.update(headers or {})
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        for k, v in h.items():
            conn.putheader(k, v)
        conn.endheaders(raw_body)
        res = conn.getresponse()
        data = res.read()
        out = (res.status, dict((k.lower(), v) for k, v in res.getheaders()), data)
        conn.close()
        self.assertNotIn(FAKE_KEY.encode(), data, f"키가 응답에 나왔다: {method} {path}")
        return out

    def chat(self, content="오늘 기분 좋았다", headers=None, **extra):
        body = {"messages": [{"role": "user", "content": content}], **extra}
        return self.request("POST", "/api/chat", body=body, headers=headers)

    def test_binds_loopback_only(self):
        self.assertEqual(self.server.server_address[0], "127.0.0.1")
        for host in ("0.0.0.0", "192.168.0.10", "", "example.com"):
            with self.assertRaises(ValueError):
                serve.make_server(0, host=host)

    def test_static_files_and_headers(self):
        status, h, data = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertTrue(h["content-type"].startswith("text/html"))
        self.assertEqual(h["x-content-type-options"], "nosniff")
        self.assertIn(b"diary", data)
        status, h, _ = self.request("GET", "/vendor/pdfjs/pdf.min.mjs")
        self.assertEqual((status, h["content-type"]), (200, "text/javascript; charset=utf-8"))
        status, h, _ = self.request("GET", "/vendor/pdfjs/a.bcmap")
        self.assertEqual((status, h["content-type"]), (200, "application/octet-stream"))
        status, h, data = self.request("HEAD", "/")
        self.assertEqual((status, data), (200, b""))

    def test_secret_paths_blocked_over_http(self):
        for p in ("/.env", "/%2e%2e/.env", "/../.env", "/vendor/../.env", "/vendor/%2e%2e/.env", "/..%5c.env",
                  "/.env%00.html", "/serve.py", "/%2e%65%6e%76", "/vendor/pdfjs/../../.env"):
            status, _, _ = self.request("GET", p)
            self.assertEqual(status, 404, p)

    def test_host_header_check(self):
        status, _, _ = self.request("GET", "/", headers={"Host": "evil.example"})
        self.assertEqual(status, 403)
        status, _, _ = self.request("GET", "/api/health", headers={"Host": f"evil.example:{self.port}"})
        self.assertEqual(status, 403)
        status, _, _ = self.request("GET", "/", headers={"Host": f"localhost:{self.port}"})
        self.assertEqual(status, 200)
        status, _, _ = self.chat(headers={"Host": "attacker.test"})
        self.assertEqual(status, 403)
        self.assertEqual(self.upstream.calls, [])

    def test_health(self):
        status, _, data = self.request("GET", "/api/health")
        body = json.loads(data)
        self.assertEqual(status, 200)
        self.assertEqual((body["app"], body["configured"], body["model"], body["provider"]), (serve.APP_ID, True, "test-model", "BAZE"))
        self.source.config = make_config(self.upstream.base_url, key="")
        body = json.loads(self.request("GET", "/api/health")[2])
        self.assertFalse(body["configured"])

    def test_chat_success_uses_server_key_and_model(self):
        status, h, data = self.chat("비밀 일기 내용 XYZ", model="evil-model", temperature=0.7, max_tokens=300, purpose="diary")
        body = json.loads(data)
        self.assertEqual(status, 200)
        self.assertEqual(h["cache-control"], "no-store")
        self.assertEqual((body["ok"], body["content"], body["model"]), (True, "안녕하세요", "test-model"))
        self.assertIn("elapsed", body)
        call = self.upstream.calls[0]
        self.assertEqual(call["path"], "/v1/gateway/chat/completions/")
        self.assertEqual(call["auth"], "Bearer " + FAKE_KEY)
        self.assertEqual(call["body"]["model"], "test-model")
        self.assertEqual((call["body"]["temperature"], call["body"]["max_tokens"]), (0.7, 300))
        log = self.log.getvalue()
        self.assertNotIn(FAKE_KEY, log)
        self.assertNotIn("비밀 일기 내용", log, "요청 본문은 로그에 남기지 않는다")
        self.assertIn("POST /api/chat → 200 · diary", log)

    def test_cross_site_requests_blocked(self):
        status, h, _ = self.chat(headers={"Origin": "https://evil.example"})
        self.assertEqual(status, 403)
        status, _, _ = self.chat(headers={"Origin": "null"})
        self.assertEqual(status, 403)
        status, _, _ = self.chat(headers={"Sec-Fetch-Site": "cross-site"})
        self.assertEqual(status, 403)
        status, _, _ = self.chat(headers={"Origin": f"http://127.0.0.1:{self.port}", "Sec-Fetch-Site": "same-origin"})
        self.assertEqual(status, 200)
        status, h, _ = self.request("OPTIONS", "/api/chat", headers={"Origin": "https://evil.example"})
        self.assertEqual(status, 405)
        self.assertNotIn("access-control-allow-origin", h)
        self.assertEqual(len(self.upstream.calls), 1)

    def test_bad_requests(self):
        raw = json.dumps({"messages": [{"role": "user", "content": "x"}]}).encode()
        status, _, _ = self.request("POST", "/api/chat", raw_body=raw, headers={"Content-Type": "text/plain"})
        self.assertEqual(status, 415)
        status, _, _ = self.request("POST", "/api/chat", raw_body=b"{not json", headers={"Content-Type": "application/json"})
        self.assertEqual(status, 400)
        status, _, _ = self.request("POST", "/api/chat", raw_body=b"x" * 10,
                                    headers={"Content-Type": "application/json", "Content-Length": str(serve.MAX_BODY_BYTES + 1)})
        self.assertEqual(status, 413)
        status, _, _ = self.request("POST", "/api/other", body={})
        self.assertEqual(status, 404)
        status, _, data = self.request("POST", "/api/chat", body={"messages": [{"role": "bad", "content": "x"}]})
        self.assertEqual(status, 400)
        self.assertEqual(self.upstream.calls, [])

    def test_upstream_errors_are_friendly_and_keyless(self):
        self.upstream.set(lambda body: (401, {"error": {"message": f"bad key {FAKE_KEY}"}}, 0))
        status, _, data = self.chat()
        body = json.loads(data)
        self.assertEqual((status, body["ok"], body["code"]), (502, False, 401))
        self.assertIn("BAZE_API_KEY", body["error"])
        self.upstream.set(lambda body: (500, b"Internal Error", 0))
        status, _, data = self.chat()
        self.assertEqual(status, 502)
        self.assertIn("일시적인", json.loads(data)["error"])
        self.upstream.set(lambda body: (429, {"error": {"message": "rate"}}, 0))
        self.assertIn("1분", json.loads(self.chat()[2])["error"])
        self.assertNotIn(FAKE_KEY, self.log.getvalue())

    def test_unreachable_upstream_and_missing_key(self):
        self.source.config = make_config(f"http://127.0.0.1:{free_port()}/v1/gateway")
        status, _, data = self.chat()
        self.assertEqual(status, 502)
        self.assertIn("연결하지 못했어요", json.loads(data)["error"])
        self.source.config = make_config(self.upstream.base_url, key="")
        status, _, data = self.chat()
        self.assertEqual((status, json.loads(data)["code"]), (503, "no_key"))

    def test_concurrent_requests(self):
        self.upstream.set(lambda body: (200, ok_reply("느린 답"), 0.6))
        results = []
        threads = [threading.Thread(target=lambda: results.append(self.chat()[0])) for _ in range(2)]
        t0 = time.monotonic()
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(results, [200, 200])
        self.assertLess(time.monotonic() - t0, 1.15, "두 요청이 동시에 처리돼야 한다")

    def test_probe_existing(self):
        self.assertTrue(serve.probe_existing(self.port))
        self.assertFalse(serve.probe_existing(free_port(), timeout=0.5))


class MainTests(unittest.TestCase):
    def test_port_in_use_by_our_server_opens_existing(self):
        server = serve.make_server(0, config_source=FixedSource(make_config("http://127.0.0.1:9")), log_stream=io.StringIO())
        t = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.1}, daemon=True)
        t.start()
        try:
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = serve.main(["--port", str(server.server_port), "--no-browser", "--env-file", "none.env"])
            self.assertEqual(code, 0)
            self.assertIn("이미 켜져", out.getvalue())
        finally:
            server.shutdown()
            server.server_close()

    def test_port_in_use_by_other_program(self):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            s.listen(1)
            port = s.getsockname()[1]
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = serve.main(["--port", str(port), "--no-browser", "--env-file", "none.env"])
            self.assertEqual(code, 1)
            self.assertIn("다른 프로그램", out.getvalue())

    def test_second_server_cannot_share_port(self):
        a = serve.make_server(0, config_source=FixedSource(make_config("http://x")))
        try:
            with self.assertRaises(OSError):
                serve.make_server(a.server_port, config_source=FixedSource(make_config("http://x")))
        finally:
            a.server_close()


if __name__ == "__main__":
    unittest.main()
