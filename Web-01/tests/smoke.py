"""시작 페이지 화면 테스트 (실제 Chrome을 headless로 한 번 띄워 확인하고 바로 닫습니다).

준비:  pip install playwright   (Chrome이 설치돼 있으면 브라우저를 따로 받지 않아도 됩니다)
실행:  python tests/smoke.py          ← Web-01 폴더에서
       python tests/smoke.py --offline-only   ← 외부 API를 부르지 않고 실패 표시·할 일만 확인

확인하는 것
  - 콘솔 오류 없음, 1440px·375px에서 가로 넘침 없음, 다크 모드
  - 날씨(Open-Meteo)·뉴스(Hacker News·GitHub·DEV) 실제 호출 성공 표시, 도시 검색, 내 위치(가짜 좌표)
  - 네트워크를 막았을 때 실패 안내·다시 시도, 저장해 둔 값으로 버티기
  - 할 일 추가·체크·고치기·지우기·되돌리기·새로고침 후 유지, 날짜가 바뀌었을 때 규칙
  - 바로가기 편집(javascript: 주소 거절), 검색창 / 키, file:// 로 열기
"""
import functools
import http.server
import pathlib
import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OFFLINE_ONLY = "--offline-only" in sys.argv
# --shots <폴더> 를 주면 확인용 화면 사진을 저장합니다.
SHOTS = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None


def shot(page, name, full=True):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=full)
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:  # noqa: BLE001
    pass

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail and not ok else ""))


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/index.html"


def no_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")


def watch_errors(page, bucket):
    page.on("console", lambda m: bucket.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: bucket.append(str(e)))


API_HOSTS = ["api.open-meteo.com", "air-quality-api.open-meteo.com", "geocoding-api.open-meteo.com",
             "hn.algolia.com", "api.github.com", "dev.to", "api.bigdatacloud.net"]


def block_apis(context):
    for host in API_HOSTS:
        context.route(f"https://{host}/**", lambda route: route.abort("internetdisconnected"))


def unnamed_buttons(page):
    return page.evaluate("""() => [...document.querySelectorAll('button, a[href], input, select')]
      .filter(e => e.offsetParent !== null)
      .filter(e => {
        const t = (e.getAttribute('aria-label') || e.textContent || e.title || '').trim();
        const labelled = e.labels && e.labels.length > 0;
        return !t && !labelled && e.type !== 'hidden';
      }).map(e => e.outerHTML.slice(0, 80))""")


def todo_tests(page, url):
    page.fill("#todo-input", "보고서 쓰기")
    page.press("#todo-input", "Enter")
    page.fill("#todo-input", "<img src=x onerror=alert(1)>")
    page.click("#todo-form button[type=submit]")
    check("할 일 2개 추가", page.locator("#todo-list li").count() == 2)
    check("입력한 HTML은 글자로만 보임", page.locator("#todo-list img").count() == 0
          and "<img" in page.locator("#todo-list li").nth(1).inner_text())
    page.locator("#todo-list li").first.locator("input[type=checkbox]").check()
    check("체크하면 줄 긋기", "done" in (page.locator("#todo-list li").first.get_attribute("class") or ""))
    check("완료 개수 표시", page.inner_text("#todo-count").replace(" ", "") == "1/2")
    # 고치기
    page.locator("#todo-list li").nth(1).hover()
    page.locator("#todo-list li").nth(1).locator("button[data-act=edit]").click()
    page.fill(".todo-edit", "운동 30분")
    page.press(".todo-edit", "Enter")
    check("할 일 고치기", page.locator("#todo-list li").nth(1).inner_text().startswith("운동 30분"))
    # 새로고침 후 유지
    page.reload()
    page.wait_for_selector("#todo-list li")
    items = page.locator("#todo-list li")
    check("새로고침해도 할 일 유지", items.count() == 2 and items.first.locator("input[type=checkbox]").is_checked())
    # 지우기 → 되돌리기
    items.nth(1).hover()
    items.nth(1).locator("button[data-act=del]").click()
    check("지우기", page.locator("#todo-list li").count() == 1)
    page.click("#toast-action")
    check("되돌리기", page.locator("#todo-list li").count() == 2
          and page.locator("#todo-list li").nth(1).inner_text().startswith("운동 30분"))
    # 날짜가 바뀐 상황: 어제 날짜로 저장된 목록
    page.evaluate("""() => {
      const d = new Date(); d.setDate(d.getDate() - 1);
      const k = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      localStorage.setItem('web01/todos', JSON.stringify({version:1, day:k, items:[
        {id:'a', text:'어제 끝낸 일', done:true, created:k},
        {id:'b', text:'어제 못 한 일', done:false, created:k}]}));
    }""")
    page.reload()
    page.wait_for_selector("#todo-list li")
    notice = page.inner_text("#todo-notice-text") if page.is_visible("#todo-notice") else ""
    check("날짜가 바뀌면 끝낸 일 정리·못 한 일 이월", page.locator("#todo-list li").count() == 1
          and "어제부터" in page.locator("#todo-list li").first.inner_text() and "정리했고" in notice, notice)


def shortcut_tests(page):
    page.click(".shortcut-edit")
    page.wait_for_selector("#shortcut-dialog[open]")
    page.click("#sc-add")
    rows = page.locator("#sc-rows li")
    last = rows.nth(rows.count() - 1)
    last.locator("input[name=name]").fill("나쁜 링크")
    last.locator("input[name=url]").fill("javascript:alert(1)")
    page.click("#shortcut-form button[type=submit]")
    check("바로가기: javascript: 주소 거절", page.is_visible("#shortcut-dialog") and last.locator(".row-error").count() == 1)
    last.locator("input[name=url]").fill("example.com")
    page.click("#shortcut-form button[type=submit]")
    href = page.locator(".shortcut[href='https://example.com/']")
    check("바로가기 저장·표시", not page.is_visible("#shortcut-dialog") and href.count() == 1)


def search_tests(page):
    page.route("https://www.google.com/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<p>search</p>"))
    page.keyboard.press("Escape")
    page.locator("body").click(position={"x": 5, "y": 300})
    page.keyboard.press("/")
    check("/ 키로 검색창", page.evaluate("document.activeElement.id") == "search-input")
    page.keyboard.type("오늘 날씨")
    page.keyboard.press("Enter")
    page.wait_for_url("https://www.google.com/**")
    check("검색어는 구글 검색으로", "q=%EC%98%A4%EB%8A%98" in page.url, page.url)
    page.go_back()
    page.wait_for_selector("#search-input")


def main():
    httpd, url = start_server()
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True)
        except Exception:  # noqa: BLE001 — Chrome이 없으면 Playwright 기본 브라우저
            browser = p.chromium.launch(headless=True)
        try:
            # ── 1) 실제 API 호출 ──
            if not OFFLINE_ONLY:
                ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR", timezone_id="Asia/Seoul",
                                          geolocation={"latitude": 37.5665, "longitude": 126.978}, permissions=["geolocation"])
                page = ctx.new_page()
                errors = []
                watch_errors(page, errors)
                page.goto(url)
                page.wait_for_selector("#weather-view:not([hidden]), #weather-status.error", timeout=20000)
                ok = page.is_visible("#weather-view")
                check("날씨: Open-Meteo 실제 호출 성공", ok, page.inner_text("#weather-status") if not ok else "")
                if ok:
                    check("날씨: 기온·시간대별 6칸·3일", page.inner_text("#w-temp").lstrip("-").isdigit()
                          and page.locator("#w-hourly li").count() == 6 and page.locator("#w-daily li").count() == 3)
                    check("날씨: 미세먼지 등급 표시", "미세먼지" in page.inner_text("#w-air"), page.inner_text("#w-air"))
                page.wait_for_selector("#news-list li, #news-status.error", timeout=20000)
                n = page.locator("#news-list li").count()
                check("뉴스: Hacker News 실제 호출 성공", n >= 5, page.inner_text("#news-status"))
                links = page.eval_on_selector_all("#news-list a", "as => as.map(a => [a.href, a.target, a.rel])")
                check("뉴스 링크는 http(s)·새 탭·noopener", links and all(h.startswith("http") and t == "_blank" and "noopener" in r for h, t, r in links))
                for tab, label in [("github", "GitHub"), ("dev", "DEV")]:
                    page.click(f"#tab-{tab}")
                    page.wait_for_selector("#news-list li, #news-status.error", timeout=20000)
                    cnt = page.locator("#news-list li").count()
                    check(f"뉴스: {label} 실제 호출 성공", cnt >= 3, page.inner_text("#news-status") if cnt < 3 else "")
                page.click("#tab-hn")
                page.check("#news-translate")
                first = page.get_attribute("#news-list a.news-title", "href") or ""
                check("번역해서 열기 켜면 Google 번역 주소", first.startswith("https://translate.google.com/translate?"), first)
                page.uncheck("#news-translate")
                # 도시 검색
                page.click("#place-btn")
                page.fill("#city-input", "춘천")
                page.press("#city-input", "Enter")
                page.wait_for_selector("#city-results li", timeout=15000)
                check("도시 검색: '춘천' → 춘천시", "춘천시" in page.inner_text("#city-results"))
                page.locator("#city-results button").first.click()
                page.wait_for_selector("#weather-view:not([hidden])", timeout=15000)
                check("도시 바꾸면 날씨 다시 받음", page.inner_text("#place-name") == "춘천시"
                      and page.is_visible("#weather-view"), page.inner_text("#place-name"))
                # 내 위치(가짜 좌표: 서울 시청)
                page.click("#place-btn")
                page.click("#locate-btn")
                page.wait_for_function("!document.getElementById('city-dialog').open"
                                       " && document.getElementById('place-name').textContent !== '춘천시'", timeout=20000)
                page.wait_for_selector("#weather-view:not([hidden])", timeout=15000)
                check("내 위치 → 지명으로(역지오코딩)", page.inner_text("#place-name") not in ("", "춘천시", "내 위치"),
                      page.inner_text("#place-name"))
                todo_tests(page, url)
                shortcut_tests(page)
                search_tests(page)
                check("이름 없는 버튼·링크·입력 없음", not unnamed_buttons(page), str(unnamed_buttons(page)))
                check("1440px 가로 넘침 없음", no_overflow(page))
                shot(page, "web01-1440-light")
                page.emulate_media(color_scheme="dark")
                bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
                check("다크 모드(시스템 설정 따름)", bg == "rgb(32, 33, 36)", bg)
                page.set_viewport_size({"width": 375, "height": 812})
                cols = page.evaluate("getComputedStyle(document.querySelector('.board')).gridTemplateColumns.split(' ').length")
                check("375px: 메모지 한 줄에 하나", cols == 1)
                check("375px 가로 넘침 없음", no_overflow(page))
                shot(page, "web01-375-dark")
                page.click("#settings-btn")
                check("375px: 설정 창 넘침 없음", no_overflow(page))
                page.keyboard.press("Escape")
                check("콘솔 오류 없음 (실제 호출)", not errors, "; ".join(errors[:3]))
                ctx.close()

            # ── 2) 네트워크를 막았을 때 ──
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR", timezone_id="Asia/Seoul")
            block_apis(ctx)
            page = ctx.new_page()
            errors = []
            watch_errors(page, errors)
            page.goto(url)
            # 회귀 검사: display를 준 요소도 hidden이면 안 보여야 함(예전에는 빈 알림 상자가 보였음)
            check("숨긴 알림(토스트·날짜 안내)은 안 보임", not page.is_visible("#toast") and not page.is_visible("#todo-notice"))
            page.wait_for_selector("#weather-status.error", timeout=15000)
            check("실패: 날씨 안내와 다시 시도", "불러오지 못했어요" in page.inner_text("#weather-status")
                  and page.locator("#weather-status button").count() == 1, page.inner_text("#weather-status"))
            page.wait_for_selector("#news-status.error", timeout=15000)
            check("실패: 뉴스 안내와 다시 시도", "불러오지 못했어요" in page.inner_text("#news-status"))
            # 오래된 캐시가 있으면 그걸 보여 주고 실패를 알림
            page.evaluate("""() => {
              const at = Date.now() - 2 * 3600 * 1000;
              const items = [{id:'hn-1', title:'저장해 둔 기사', url:'https://example.com/a', site:'example.com', score:10, comments:2, discussUrl:'https://news.ycombinator.com/item?id=1', time: at, desc:''}];
              localStorage.setItem('web01/cache/news/hn', JSON.stringify({at, data: items}));
            }""")
            page.reload()
            page.wait_for_selector("#news-list li")
            page.wait_for_function("document.getElementById('news-foot').textContent.includes('새로 받지 못했어요')", timeout=15000)
            check("실패: 저장해 둔 뉴스로 버팀 + 실패 표시", "저장해 둔 기사" in page.inner_text("#news-list")
                  and "2시간 전" in page.inner_text("#news-foot"), page.inner_text("#news-foot"))
            if OFFLINE_ONLY:
                todo_tests(page, url)
                shortcut_tests(page)
            # 콘솔 오류: 막힌 요청은 브라우저가 net::ERR_로 찍으므로 그것만 빼고 확인
            real = [e for e in errors if "net::ERR_" not in e and "Failed to load resource" not in e]
            check("콘솔 오류 없음 (실패 상황, 막힌 요청 표시 제외)", not real, "; ".join(real[:3]))
            ctx.close()

            # ── 3) file:// 로 열기 (index.html 더블 클릭과 같음) ──
            ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ko-KR", timezone_id="Asia/Seoul")
            if OFFLINE_ONLY:
                block_apis(ctx)
            page = ctx.new_page()
            errors = []
            watch_errors(page, errors)
            page.goto((ROOT / "index.html").as_uri())
            page.wait_for_function("/\\d{2}:\\d{2}/.test(document.getElementById('clock-main').textContent)")
            check("file://: 시계 동작", True)
            if not OFFLINE_ONLY:
                page.wait_for_selector("#weather-view:not([hidden]), #weather-status.error", timeout=20000)
                check("file://: 날씨 호출 성공(CORS)", page.is_visible("#weather-view"), page.inner_text("#weather-status"))
                page.wait_for_selector("#news-list li, #news-status.error", timeout=20000)
                check("file://: 뉴스 호출 성공(CORS)", page.locator("#news-list li").count() >= 5, page.inner_text("#news-status"))
                check("콘솔 오류 없음 (file://)", not errors, "; ".join(errors[:3]))
            ctx.close()
        finally:
            browser.close()
            httpd.shutdown()

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} 통과")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
