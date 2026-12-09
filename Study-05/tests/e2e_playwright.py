"""브라우저 e2e 테스트 (가짜 AI, 실제 serve.py, headless 크롬 1개)

  <playwright가 깔린 파이썬> tests/e2e_playwright.py

- 127.0.0.1에 가짜 업스트림(BAZE 흉내)을 띄우고, serve.py를 하위 프로세스로 켜서 그쪽으로 보내게 한다.
  실제 API·실제 키를 쓰지 않는다(가짜 키가 로그·화면에 안 나오는지도 확인).
- PC 자원을 아끼려고 브라우저는 headless 1개만 쓰고, 끝나면 브라우저·서버·가짜 업스트림을 모두 끈다.
"""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures"
FAKE_KEY = "e2e-FAKE-KEY-0000-should-never-appear"
MODEL = "fake-e2e-model"
NOISE = ("Failed to load resource",)  # 일부러 낸 502/503 응답에 크롬이 남기는 기본 메시지

results = []


def check(name, cond, detail=""):
    results.append((bool(cond), name, detail))
    print(("  PASS " if cond else "  FAIL ") + name + ("" if cond or not detail else f"  ← {detail}"))


# ───────── 가짜 업스트림 ─────────
class Fake:
    calls = []
    counts = {}
    map_calls = 0
    final_calls = 0
    lock = threading.Lock()


def reply(content, delay=0.0):
    return 200, {"model": MODEL, "choices": [{"message": {"content": content}, "finish_reason": "stop"}],
                 "usage": {"prompt_tokens": 120, "completion_tokens": 60}}, delay


DIARY_OK = {"emotion": "뿌듯함", "emoji": "😊", "intensity": 4, "secondary": ["안도"],
            "empathy": "걱정했던 발표를 끝까지 해낸 자신이 정말 대견하네요. 떨리는 마음을 이겨 낸 오늘을 꼭 기억해 주세요.",
            "suggestion": "오늘 저녁엔 좋아하는 간식으로 스스로를 칭찬해 주세요.", "crisis": False}

PDF_MD = """## 한 줄 요약
이 문서는 **AI 에이전트 팀**의 역할을 설명해요.
## 요약
### 역할 나누기
- **PM**: PRD로 목표와 일정을 정해요.
- **QA**: 여러 상황을 테스트해요.
| 역할 | 하는 일 |
| --- | --- |
| 백엔드 | API 연동 |
<img src=x onerror="window.__xss=1">
## 결론
역할을 나누면 혼자서도 팀처럼 일할 수 있어요."""


def respond(body):
    msgs = body.get("messages", [])
    system = msgs[0]["content"] if msgs else ""
    user = msgs[-1]["content"] if msgs else ""
    if "공감 다이어리" in system:
        diary = user.split("<diary>")[-1].split("</diary>")[0].strip()
        if "서버오류" in diary:
            return 500, {"error": {"message": "upstream boom"}}, 0.1
        if "깨진응답" in diary:
            with Fake.lock:
                n = Fake.counts[diary] = Fake.counts.get(diary, 0) + 1
            if n == 1:
                return reply("음... 분석 결과는 {{ 이렇게 }} 입니다", 0.2)
        if "죽고 싶" in diary:
            return reply(json.dumps({**DIARY_OK, "emotion": "슬픔", "emoji": "😢", "crisis": True,
                                     "empathy": "많이 지치고 힘든 마음이 느껴져요. 혼자 견디지 않아도 괜찮아요."}, ensure_ascii=False), 0.2)
        if "사라지고 싶" in diary:  # 모델은 crisis=false로 답해도 앱의 키워드 검사가 잡아야 한다
            return reply(json.dumps({**DIARY_OK, "emotion": "외로움", "crisis": False, "empathy": "외로운 하루였군요. 그 마음을 들려줘서 고마워요."}, ensure_ascii=False), 0.2)
        if "<img" in diary:
            return reply("```json\n" + json.dumps({**DIARY_OK, "empathy": "<b>굵게</b> 괜찮아요. <script>window.__xss=2</script>"}, ensure_ascii=False) + "\n```", 0.1)
        return reply(json.dumps(DIARY_OK, ensure_ascii=False), 0.35)
    if "문서 요약 전문가" in system:
        if "부분 노트" in system:
            with Fake.lock:
                Fake.map_calls += 1
            return reply("- 조각 노트: 에이전트 역할 정리 (p.1)\n- 품질 보증 단계 (p.4)", 0.4)
        if "노트 묶기" in system:
            return reply("- 묶은 노트 (p.1)", 0.2)
        with Fake.lock:
            Fake.final_calls += 1
        if "[출력 형식: 간단 요약]" in system:
            return reply("## 간단 요약\n- 에이전트 다섯이 역할을 나눠요.\n- QA가 가장 오래 걸려요.\n- 기록을 남겨요.", 0.3)
        return reply(PDF_MD, 0.3)
    return reply("알 수 없는 요청")


class FakeHandler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode("utf-8"))
        with Fake.lock:
            Fake.calls.append({"auth": self.headers.get("Authorization"), "model": body.get("model"), "path": self.path})
        status, payload, delay = respond(body)
        if delay:
            time.sleep(delay)
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def start_stack(tmp):
    fake = ThreadingHTTPServer(("127.0.0.1", 0), FakeHandler)
    fake.daemon_threads = True
    threading.Thread(target=fake.serve_forever, daemon=True).start()
    port = free_port()
    env = {k: v for k, v in os.environ.items() if not k.startswith(("BAZE_", "OPENROUTER_", "AI_PROVIDER", "TEXT_MODEL"))}
    env.update({"BAZE_API_KEY": FAKE_KEY, "BAZE_BASE_URL": f"http://127.0.0.1:{fake.server_address[1]}/v1/gateway",
                "TEXT_MODEL": MODEL, "PYTHONIOENCODING": "utf-8", "NO_PROXY": "127.0.0.1,localhost"})
    log_path = Path(tmp) / "server.log"
    log = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen([sys.executable, str(ROOT / "serve.py"), "--port", str(port), "--no-browser",
                             "--env-file", str(Path(tmp) / "no.env")], cwd=str(ROOT), env=env, stdout=log, stderr=subprocess.STDOUT)
    for _ in range(50):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as r:
                if json.loads(r.read()).get("configured"):
                    break
        except Exception:
            time.sleep(0.2)
    return fake, proc, port, log, log_path


def no_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def wait_text(locator, text, timeout=8000):
    locator.filter(has_text=text).first.wait_for(timeout=timeout)


# ───────── 다이어리 ─────────
def diary_tests(ctx, base, tmp):
    print("\n[AI 공감 다이어리]")
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and not any(n in m.text for n in NOISE) and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto((ROOT / "index.html").as_uri())
    check("file://로 열면 서버 켜는 방법 안내", page.locator("#guide").is_visible() and "run.bat" in page.locator("#guide").inner_text())
    check("file://에서는 쓰기 칸이 꺼짐", page.locator("#entryText").is_disabled())

    page.goto(base + "/")
    page.locator("#conn.ok").wait_for(timeout=5000)
    check("서버로 열면 'AI 연결됨 · 모델' 표시", MODEL in page.locator("#conn").inner_text())
    check("안내 카드 숨김", not page.locator("#guide").is_visible())

    page.locator("#submitBtn").click()
    check("빈 글 제출 → 안내", "한 줄이라도" in page.locator("#formError").inner_text())

    page.locator("#entryText").fill("발표를 망칠까 봐 걱정했는데 끝까지 잘 해냈다!")
    page.locator("#entryText").press("Control+Enter")
    page.locator("#resultBody .pending").wait_for(timeout=3000)
    check("분석 중 표시(쓴 글은 이미 저장)", page.evaluate("JSON.parse(localStorage.getItem('empathy-diary.v1')).entries.length") == 1)
    page.locator("#resultBody h3").wait_for(timeout=8000)
    check("결과: 감정 이름", page.locator("#resultBody h3").inner_text() == "뿌듯함")
    check("결과: 공감 메시지·작은 제안·세기", "대견" in page.locator(".empathy").inner_text()
          and "간식" in page.locator(".suggest").inner_text() and page.locator(".meter i.on").count() == 4)
    check("결과: 함께 느낀 감정 태그", page.locator("#resultBody .tag").inner_text() == "안도")
    check("기록 목록에 1개", page.locator("#timeline .entry").count() == 1)
    check("쓰기 칸 비움", page.locator("#entryText").input_value() == "")

    # 깨진 응답 → 실패 표시, 글은 남음 → 다시 분석 성공
    page.locator("#entryText").fill("오늘은 깨진응답 테스트 날")
    page.locator("#submitBtn").click()
    wait_text(page.locator("#resultBody"), "AI 답을 이해하지 못했어요")
    check("깨진 AI 응답 → 이해 못 함 안내 + 다시 분석 버튼", page.locator("#resultBody button", has_text="다시 분석").is_visible())
    st = page.evaluate("JSON.parse(localStorage.getItem('empathy-diary.v1')).entries.find(e => e.text.includes('깨진응답')).status")
    check("실패해도 글은 저장(status=error)", st == "error", st)
    page.locator("#resultBody button", has_text="다시 분석").click()
    page.locator("#resultBody h3").wait_for(timeout=8000)
    check("다시 분석 → 성공", page.locator("#resultBody h3").inner_text() == "뿌듯함")

    # 업스트림 500
    page.locator("#entryText").fill("서버오류가 나는 날")
    page.locator("#submitBtn").click()
    wait_text(page.locator("#resultBody"), "일시적인 문제")
    check("업스트림 500 → 친절한 안내, 글 유지", page.locator("#timeline .entry", has_text="서버오류가 나는 날").count() == 1)

    # 위기 표현
    page.locator("#entryText").fill("요즘 너무 힘들어서 죽고 싶다는 생각이 들어")
    page.locator("#submitBtn").click()
    page.locator("#resultBody h3").wait_for(timeout=8000)
    help_text = page.locator("#resultBody .help").inner_text()
    check("위기 표현 → 109·1577-0199 안내", "109" in help_text and "1577-0199" in help_text)
    check("전화 링크(tel:)", page.locator("#resultBody .help a[href='tel:109']").count() == 1)
    page.locator("#entryText").fill("그냥 어디론가 사라지고 싶은 밤")
    page.locator("#submitBtn").click()
    page.locator("#resultBody h3").wait_for(timeout=8000)
    check("모델이 crisis=false여도 앱 키워드 검사로 안내", page.locator("#resultBody .help").count() == 1)

    # XSS
    page.locator("#entryText").fill('<img src=x onerror="window.__xss=1">테스트')
    page.locator("#submitBtn").click()
    page.locator("#resultBody h3").wait_for(timeout=8000)
    check("사용자·AI 글의 HTML은 글자로만 보임", page.locator("#timeline img").count() == 0 and page.locator("#resultBody b").count() == 0
          and "<b>굵게</b>" in page.locator(".empathy").inner_text() and page.evaluate("window.__xss") is None)

    # 새로고침 후 유지·시간순
    page.reload()
    page.locator("#timeline .entry").first.wait_for()
    n = page.locator("#timeline .entry").count()
    check("새로고침 후 기록 유지(6개)", n == 6, str(n))
    first_text = page.locator("#timeline .entry .entry-text").first.inner_text()
    check("목록은 최근 기록이 위", "테스트" in first_text, first_text)
    stored = page.evaluate("JSON.parse(localStorage.getItem('empathy-diary.v1')).entries.map(e => e.createdAt)")
    check("저장은 시간순(오래된 것 먼저)", stored == sorted(stored))

    # 검색·날짜별 보기
    page.locator("#search").fill("뿌듯")
    check("검색(감정 이름)", page.locator("#timeline .entry").count() == 3 and page.locator("#timeline mark").count() >= 1)
    page.locator("#search").fill("")
    page.locator("#filterDate").fill("2020-01-01")
    check("날짜별 보기: 없는 날 → 빈 안내", "조건에 맞는 기록이 없어요" in page.locator("#timeline").inner_text())
    page.locator("#clearFilter").click()
    check("전체 보기로 되돌림", page.locator("#timeline .entry").count() == 6)

    # 감정 흐름
    check("감정 흐름 차트(7일)", page.locator("#moodChart svg rect").count() >= 1 and "7일 동안" in page.locator("#moodSummary").inner_text())
    page.locator(".seg button[data-days='30']").click()
    check("30일 보기 전환", page.locator(".seg button[data-days='30']").get_attribute("aria-pressed") == "true"
          and "30일 동안" in page.locator("#moodSummary").inner_text())

    # 삭제·되돌리기
    page.locator("#timeline .entry").first.locator("button", has_text="삭제").click()
    check("삭제 → 5개", page.locator("#timeline .entry").count() == 5)
    check("되돌리기 버튼에 포커스", page.evaluate("document.activeElement.id") == "toastUndo")
    page.locator("#toastUndo").click()
    check("되돌리기 → 6개", page.locator("#timeline .entry").count() == 6)

    # 내보내기·가져오기
    with page.expect_download() as d:
        page.locator("#exportBtn").click()
    path = d.value.path()
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    check("내보내기 JSON(6개)", data.get("app") == "empathy-diary" and data.get("count") == 6 and d.value.suggested_filename.startswith("공감다이어리_백업_"))
    page.locator("#importFile").set_input_files(path)
    wait_text(page.locator("#toast"), "가져왔어요")
    check("같은 파일 가져오기 → 중복 건너뜀", "이미 있는 기록 6개" in page.locator("#toast").inner_text())
    bad = Path(tmp) / "bad.json"
    bad.write_text("{not json", encoding="utf-8")
    page.locator("#importFile").set_input_files(str(bad))
    wait_text(page.locator("#toast"), "읽지 못했어요")
    check("깨진 JSON 가져오기 → 안내", True)

    # 모두 지우기 + 되돌리기
    page.once("dialog", lambda dlg: dlg.accept())
    page.locator("#clearAllBtn").click()
    check("모두 지우기 → 빈 목록", page.locator("#timeline .entry").count() == 0)
    page.locator("#toastUndo").click()
    check("모두 지우기 되돌리기", page.locator("#timeline .entry").count() == 6)

    # 다크 모드·모바일·키보드
    page.locator("#themeBtn").click()
    dark_bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    page.reload()
    check("다크 모드 전환·유지", page.evaluate("document.documentElement.dataset.theme") == "dark" and dark_bg == "rgb(28, 23, 20)", dark_bg)
    page.set_viewport_size({"width": 375, "height": 812})
    page.locator("#timeline .entry").first.wait_for()
    check("375px 가로 넘침 없음(다크)", no_overflow(page))
    page.locator("#themeBtn").click()
    check("375px 가로 넘침 없음(밝은)", no_overflow(page))
    page.set_viewport_size({"width": 1280, "height": 900})
    page.locator("body").click(position={"x": 5, "y": 5})
    focused = []
    for _ in range(8):
        page.keyboard.press("Tab")
        focused.append(page.evaluate("document.activeElement.id || document.activeElement.tagName"))
    check("Tab으로 쓰기 칸·분석 버튼 도달", "entryText" in focused and "submitBtn" in focused, ",".join(focused))
    check("콘솔 오류 없음", not errors, "; ".join(errors[:3]))
    page.close()


# ───────── PDF ─────────
def pdf_tests(ctx, base, tmp):
    print("\n[PDF 요약 AI]")
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: m.type == "error" and not any(n in m.text for n in NOISE) and errors.append(m.text))
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto((ROOT / "index_pdf.html").as_uri())
    check("file://로 열면 안내, PDF 고르기 꺼짐", page.locator("#guide").is_visible() and page.locator("#pickBtn").is_disabled())

    page.goto(base + "/index_pdf.html")
    page.locator("#conn.ok").wait_for(timeout=5000)
    page.locator("#pdfInput").set_input_files(str(FIX / "korean_sample.pdf"))
    page.locator("#docCard").wait_for(state="visible", timeout=15000)
    facts = page.locator("#facts").inner_text()
    check("한글 PDF: 6쪽·글자 수 표시", "6쪽" in facts and "자" in facts, facts.replace("\n", " "))
    check("한 번에 읽기(짧은 문서)", "한 번에 읽기" in facts)
    preview = page.locator("#preview").text_content()
    check("한글 추출(미리 보기)", "제품 기획 관리자는 PRD를 작성해" in preview)
    check("반복 꼬리말 제거 안내", "머리말·꼬리말" in page.locator("#docNotices").inner_text())
    check("꼬리말이 본문에서 지워짐", preview.count("AI 에이전트로 소프트웨어 개발 자동화하기") <= 1, str(preview.count("AI 에이전트로 소프트웨어 개발 자동화하기")))

    before = Fake.final_calls
    page.locator("#runBtn").click()
    page.locator("#resultBody h3").first.wait_for(timeout=10000)
    check("일반 요약 결과(제목·목록·표)", page.locator("#resultBody h3").count() >= 2 and page.locator("#resultBody table").count() == 1
          and page.locator("#resultBody strong").count() >= 1)
    check("모델 응답의 HTML은 글자로만", page.locator("#resultBody img").count() == 0 and page.evaluate("window.__xss") is None
          and "<img" in page.locator("#resultBody").inner_text())
    check("한 번에 요약 = 요청 1번", Fake.final_calls - before == 1)
    check("결과 정보(모드·모델·토큰)", all(s in page.locator("#resultMeta").inner_text() for s in ("일반 요약", MODEL, "토큰")))

    page.locator("#copyBtn").click()
    wait_text(page.locator("#toast"), "복사")
    clip = page.evaluate("navigator.clipboard.readText()")
    check("복사 = 마크다운 원문", clip.startswith("## 한 줄 요약"), clip[:30])
    with page.expect_download() as d:
        page.locator("#saveBtn").click()
    md = Path(d.value.path()).read_text(encoding="utf-8")
    check(".md 저장(파일명·머리말)", d.value.suggested_filename == "korean_sample_일반요약.md" and md.startswith("# korean_sample — 일반 요약")
          and "## 한 줄 요약" in md, d.value.suggested_filename)
    check("최근 요약에 저장", page.locator("#history li").count() == 1)

    # 긴 문서 흐름(map-reduce): 조각 크기를 줄여 확인
    page.goto(base + "/index_pdf.html?chunk=1000")
    page.locator("#pdfInput").set_input_files(str(FIX / "korean_sample.pdf"))
    page.locator("#docCard").wait_for(state="visible", timeout=15000)
    facts = page.locator("#facts").inner_text()
    check("조각으로 나눠 읽기 계획", "조각으로 나눠 읽기" in facts, facts.replace("\n", " "))
    page.locator("label[for='mode-keypoints']").click()
    maps0, fin0 = Fake.map_calls, Fake.final_calls
    page.locator("#runBtn").click()
    wait_text(page.locator("#runText"), "조각별로 읽는 중", 5000)
    check("진행률: 조각별로 읽는 중 n/N", True)
    page.locator("#resultBody h3").first.wait_for(timeout=20000)
    chunks = Fake.map_calls - maps0
    check("map-reduce: 조각 요청 N번 + 합치기 1번", chunks >= 3 and Fake.final_calls - fin0 == 1, f"조각 {chunks}, 합치기 {Fake.final_calls - fin0}")
    check("결과 정보에 조각 수", f"{chunks}조각" in page.locator("#resultMeta").inner_text())
    page.locator("label[for='mode-brief']").click()
    check("모드 바꾸면 '저장된 조각 노트로 합치기 1번'", "저장된 조각 노트" in page.locator("#plan").inner_text())
    maps1, fin1 = Fake.map_calls, Fake.final_calls
    page.locator("#runBtn").click()
    wait_text(page.locator("#resultBody h3"), "간단 요약", 10000)
    check("모드 변경 → 합치기만 다시(조각 요청 0번)", Fake.map_calls == maps1 and Fake.final_calls - fin1 == 1)
    page.locator("label[for='mode-keypoints']").click()
    check("이미 만든 모드는 바로 다시 보여 줌", "핵심 정리" in page.locator("#resultMeta").inner_text() and page.locator("#runBtn").inner_text() == "다시 생성하기")

    # 취소 → 다시 시도
    page.locator("#resetBtn").click()
    page.locator("#pdfInput").set_input_files(str(FIX / "korean_sample.pdf"))
    page.locator("#docCard").wait_for(state="visible", timeout=15000)
    page.locator("label[for='mode-analysis']").click()
    page.locator("#runBtn").click()
    page.locator("#runCard").wait_for(state="visible")
    page.wait_for_timeout(150)
    page.locator("#cancelBtn").click()
    wait_text(page.locator("#resultBody"), "요약을 멈췄어요", 8000)
    check("취소 → 멈춤 안내 + 다시 시도", page.locator("#resultBody button", has_text="다시 시도").is_visible())
    page.locator("#resultBody button", has_text="다시 시도").click()
    page.locator("#resultBody h3").first.wait_for(timeout=20000)
    check("다시 시도 → 완료", "분석" in page.locator("#resultMeta").inner_text())

    # 최근 요약 유지
    page.reload()
    page.locator("#history li").first.wait_for()
    hist = page.locator("#history li").count()
    check("새로고침 후 최근 요약 유지", hist == 4, str(hist))
    page.locator("#history li").first.locator("button", has_text="보기").click()
    check("최근 요약 다시 보기", "저장된 요약" in page.locator("#resultMeta").inner_text())

    # 스캔 PDF·잘못된 파일
    page.locator("#pdfInput").set_input_files(str(FIX / "scanned_like.pdf"))
    wait_text(page.locator("#docNotices"), "글자가 거의 없어요", 15000)
    check("스캔 PDF → 이유 안내, 요약 단계 숨김", not page.locator("#modeCard").is_visible() and "OCR" in page.locator("#docNotices").inner_text())
    fake_pdf = Path(tmp) / "가짜.pdf"
    fake_pdf.write_text("이건 PDF가 아니에요", encoding="utf-8")
    page.locator("#pdfInput").set_input_files(str(fake_pdf))
    wait_text(page.locator("#uploadError"), "PDF 파일이 아니거나", 5000)
    check("PDF가 아닌 내용 → 안내", True)
    docx = Path(tmp) / "보고서.docx"
    docx.write_bytes(b"PK\x03\x04")
    page.locator("#pdfInput").set_input_files(str(docx))
    check("확장자가 PDF가 아님 → 안내", "PDF 파일만" in page.locator("#uploadError").inner_text())
    dt = page.evaluate_handle("() => { const d = new DataTransfer(); d.items.add(new File(['x'], '메모.txt', { type: 'text/plain' })); return d; }")
    page.locator("#drop").dispatch_event("drop", {"dataTransfer": dt})
    check("끌어다 놓기도 같은 검사(메모.txt → 안내)", "메모.txt" in page.locator("#uploadError").inner_text())

    # 다크·모바일
    page.locator("#pdfInput").set_input_files(str(FIX / "korean_sample.pdf"))
    page.locator("#modeCard").wait_for(state="visible", timeout=15000)
    page.locator("#history li").first.locator("button", has_text="보기").click()
    page.locator("#themeBtn").click()
    page.set_viewport_size({"width": 375, "height": 812})
    check("375px 가로 넘침 없음(다크, 결과·표 포함)", no_overflow(page))
    page.locator("#themeBtn").click()
    check("375px 가로 넘침 없음(밝은)", no_overflow(page))
    check("콘솔 오류 없음", not errors, "; ".join(errors[:3]))
    page.close()


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    tmp = tempfile.mkdtemp(prefix="study05-e2e-")
    fake, proc, port, log, log_path = start_stack(tmp)
    base = f"http://127.0.0.1:{port}"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(channel="chrome", headless=True)
            ctx = browser.new_context(accept_downloads=True, locale="ko-KR", viewport={"width": 1280, "height": 900})
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin=base)
            try:
                diary_tests(ctx, base, tmp)
                pdf_tests(ctx, base, tmp)
            finally:
                ctx.close()
                browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()
        fake.shutdown()
        fake.server_close()
        server_log = log_path.read_text(encoding="utf-8", errors="replace")
        shutil.rmtree(tmp, ignore_errors=True)  # 임시 폴더(서버 로그·내려받은 파일) 정리

    print("\n[서버·보안]")
    check("서버 로그에 키 없음", FAKE_KEY not in server_log)
    check("서버 로그에 일기 본문 없음", "발표를 망칠까 봐" not in server_log)
    check("서버 로그에 요청 기록(목적·모델·시간)", "POST /api/chat → 200 · diary" in server_log and "pdf-map" in server_log)
    check("업스트림은 서버 키·서버 모델로만 호출", Fake.calls and all(c["auth"] == "Bearer " + FAKE_KEY and c["model"] == MODEL for c in Fake.calls))

    passed = sum(1 for ok, _, _ in results if ok)
    print(f"\n결과: {passed}/{len(results)} 통과, AI 요청(가짜) {len(Fake.calls)}번")
    return 0 if passed == len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
