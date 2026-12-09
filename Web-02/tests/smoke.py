"""포트폴리오 화면 테스트 (실제 Chrome을 headless로 한 번 띄워 확인하고 바로 닫습니다).

준비:  pip install playwright   (Chrome이 설치돼 있으면 브라우저를 따로 받지 않아도 됩니다)
실행:  python tests/smoke.py                ← Web-02 폴더에서
       python tests/smoke.py --shots 폴더   ← 확인용 화면 사진도 저장

확인하는 것
  - 콘솔 오류 없음, 1440px·375px 가로 넘침 없음, 다크 모드, 첫 화면에 대표 지표 3개(스크롤 없이)
  - Hero 문장·카운트업·Before/After 차트(툴팁·표), 내비게이션, 케이스 필터
  - 케이스 상세(STARL): 카드로 열기, 주소 해시, 이전/다음, 링크 복사, Esc·뒤로 가기로 닫기, 공유 주소로 바로 열기
  - 문의 폼: 필수·형식 오류, mailto 만들기(메일 앱은 열지 않음), 1분 제한, honeypot
  - Formspree 주소·GA4 ID를 넣었을 때 전송과 이벤트(가짜 서버로 가로채서 확인), 전송 실패 안내
  - 내부 링크·이력서 PDF·resume.html 응답, 새 창 링크 rel, JSON-LD, file:// 로 열기, 동작 줄이기 설정
"""
import functools
import http.server
import json
import pathlib

import socketserver
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = pathlib.Path(sys.argv[sys.argv.index("--shots") + 1]) if "--shots" in sys.argv else None
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:  # noqa: BLE001
    pass

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + (f"  ({detail})" if detail and not ok else ""))


def shot(page, name, full=True):
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(SHOTS / f"{name}.png"), full_page=full)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def start_server():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    httpd = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/"


def no_overflow(page):
    return page.evaluate("document.documentElement.scrollWidth <= document.documentElement.clientWidth")


def watch_errors(page, bucket):
    page.on("console", lambda m: bucket.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: bucket.append(str(e)))


def events(page, name=None):
    evs = page.evaluate("window.portfolioEvents.map(e => e.name)")
    return evs if name is None else [e for e in evs if e == name]


def content(page):
    return page.evaluate("window.PORTFOLIO")


VALID = {"#f-name": "김담당", "#f-company": "예시상사", "#f-contact": "kim@company.co.kr",
         "#f-message": "다음 분기 메타 광고 운영을 맡길 분을 찾고 있습니다. 예산은 월 2천만 원입니다."}


def fill_valid(page):
    for sel, val in VALID.items():
        page.fill(sel, val)
    page.select_option("#f-type", index=1)


def main_tests(page, base):
    C = content(page)
    expected_h1 = page.evaluate("PortfolioLogic.buildPositioning(PORTFOLIO.hero.positioning)")
    check("Hero 한 줄 포지셔닝(PRD 템플릿)", page.inner_text("#hero-title") == expected_h1, page.inner_text("#hero-title"))
    page.wait_for_timeout(700)
    kpis = page.eval_on_selector_all(".kpi-value", "ns => ns.map(n => n.textContent)")
    check("대표 지표 3개, 카운트업 끝 값이 원래 값", kpis == [k["value"] for k in C["hero"]["kpis"]], str(kpis))
    box = page.locator("#hero-kpis").bounding_box()
    check("1440px: 대표 지표가 스크롤 없이 보임", box and box["y"] + box["height"] <= 900)
    n_chart = len(C["hero"]["chart"]["cases"])
    n_cases = len(C["cases"])
    rows = page.locator("#hero-chart g.row")
    check(f"Hero Before/After 차트(SVG) {n_chart}줄", rows.count() == n_chart)
    if SHOTS:
        SHOTS.mkdir(parents=True, exist_ok=True)
        page.locator("#hero-chart-card").screenshot(path=str(SHOTS / "web02-hero-chart.png"))
    rows.first.focus()
    tip = page.locator("#hero-chart .chart-tip")
    check("차트 줄에 키보드 포커스 → 툴팁", tip.is_visible() and "Before" in tip.inner_text())
    page.click(".chart-table-toggle")
    check("차트를 표로 보기", page.locator("#hero-chart-table tbody tr").count() == n_chart)
    # 내비게이션
    page.click("#site-nav a[href='#case-studies']")
    page.wait_for_timeout(400)
    check("메뉴 → 케이스 섹션", page.evaluate("location.hash") == "#case-studies")
    # 필터
    cats = [c["category"] for c in C["cases"]]
    cat = max(set(cats), key=cats.count)  # 케이스가 가장 많은 분류로 확인
    label = C["categories"][cat]
    page.click(f"[data-filter='{cat}']")
    chips = page.eval_on_selector_all("#case-grid .case-meta .chip", "ns => ns.map(n => n.textContent)")
    check(f"필터: {label}만", len(chips) == cats.count(cat) and all(c == label for c in chips), str(chips))
    check("필터: 개수 안내", f"{label} {cats.count(cat)}개" in page.inner_text("#case-count"), page.inner_text("#case-count"))
    page.click("[data-filter='all']")
    check(f"필터: 전체 {n_cases}개", page.locator("#case-grid > li").count() == n_cases)
    # 케이스 상세
    page.locator("#case-grid a.case-link").first.click()
    page.wait_for_selector("#case-dialog[open]")
    first = C["cases"][0]
    check("카드 → 상세 창(STARL)", page.inner_text("#cd-title") == first["title"]
          and page.locator("#cd-action li").count() == len(first["starl"]["action"])
          and page.inner_text("#cd-learning") == first["starl"]["learning"])
    check("상세 주소 해시 #case/slug", page.evaluate("location.hash") == "#case/" + first["slug"])
    check("Result 그래프(지표 수만큼)", page.locator("#cd-chart g.row").count() == len(first["metrics"]))
    check("이벤트 case_card_open", "case_card_open" in events(page))
    page.click("#cd-next")
    second = C["cases"][1]
    check("다음 케이스로 (주소도 바뀜)", page.inner_text("#cd-title") == second["title"]
          and page.evaluate("location.hash") == "#case/" + second["slug"])
    page.click("#cd-copy")
    page.wait_for_selector("#toast:not([hidden])")
    check("링크 복사 안내", "링크" in page.inner_text("#toast"), page.inner_text("#toast"))
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    check("Esc로 닫으면 이전 주소로", not page.evaluate("document.getElementById('case-dialog').open")
          and page.evaluate("location.hash") == "#case-studies", page.evaluate("location.hash"))
    check("닫은 뒤 포커스가 카드로", page.evaluate("document.activeElement.classList.contains('case-link')"))
    # 뒤로 가기로 닫기
    page.locator("#case-grid a.case-link").nth(2).click()
    page.wait_for_selector("#case-dialog[open]")
    page.go_back()
    page.wait_for_timeout(400)
    # 회귀 검사: 'close' 이벤트가 비동기라 예전에는 뒤로 가기 한 번에 두 칸이 돌아갔음
    check("브라우저 뒤로 가기로 닫힘 (한 칸만 돌아감)", not page.evaluate("document.getElementById('case-dialog').open")
          and page.evaluate("location.hash") == "#case-studies", page.evaluate("location.hash"))
    # 공유 주소로 바로 열기 (새로 여는 상황)
    page.goto("about:blank")
    shared = C["cases"][-2]
    page.goto(base + "index.html#case/" + shared["slug"])
    page.wait_for_selector("#case-dialog[open]")
    check("공유 주소로 바로 열림", page.inner_text("#cd-title") == shared["title"])
    page.click("#cd-close")
    page.wait_for_timeout(300)
    check("닫으면 #case-studies 로", page.evaluate("location.hash") == "#case-studies", page.evaluate("location.hash"))
    page.goto("about:blank")
    page.goto(base + "index.html#case/nope")
    page.wait_for_selector("#toast:not([hidden])")
    check("없는 케이스 주소는 안내", not page.evaluate("document.getElementById('case-dialog').open"))
    # 문의 폼
    page.goto("about:blank")
    page.goto(base + "index.html#contact")
    page.wait_for_selector("#f-type option:nth-child(2)", state="attached")
    page.evaluate("localStorage.removeItem('web02/contact-sent')")
    page.click("#form-submit")
    errs = [k for k in ["name", "contact", "type", "message"] if page.inner_text(f"#e-{k}")]
    check("빈 폼: 필수 칸 오류 4개 + 첫 칸으로 포커스", errs == ["name", "contact", "type", "message"]
          and page.evaluate("document.activeElement.id") == "f-name", str(errs))
    check("오류 칸 aria-invalid", page.get_attribute("#f-contact", "aria-invalid") == "true")
    fill_valid(page)
    page.fill("#f-contact", "abc")
    page.click("#form-submit")
    check("연락처 형식 오류", "형식" in page.inner_text("#e-contact"))
    page.fill("#f-contact", "kim@company.co.kr")
    page.click("#form-submit")
    mailto = page.evaluate("window.__lastMailto || ''")
    check("mailto: 받는 사람·제목 자동", mailto.startswith("mailto:" + C["contact"]["email"] + "?subject=")
          and "body=" in mailto, mailto[:80])
    check("보낸 뒤 안내 + 복사용 내용", page.locator("#form-result textarea").count() == 1)
    check("이벤트 contact_submit", "contact_submit" in events(page))
    page.click("#form-submit")
    check("1분 안에 다시 보내기 막음", "초 뒤" in page.inner_text("#form-result"), page.inner_text("#form-result"))
    page.evaluate("localStorage.removeItem('web02/contact-sent'); window.__lastMailto = null")
    page.evaluate("document.getElementById('f-website').value = 'http://spam.example'")
    page.click("#form-submit")
    check("honeypot: 성공처럼 보이고 아무것도 안 보냄", page.evaluate("window.__lastMailto") is None
          and "받았어요" in page.inner_text("#form-result"))
    # 이벤트
    page.goto(base + "index.html")
    page.wait_for_selector("#case-grid li")
    page.click("#cta-contact")
    page.evaluate("window.scrollTo(0, document.documentElement.scrollHeight)")
    page.wait_for_timeout(400)
    with page.expect_download():
        page.click("#cta-resume")
    evs = events(page)
    check("이벤트 hero_cta_click·scroll_75·resume_download", all(e in evs for e in ["hero_cta_click", "scroll_75", "resume_download"]), str(evs))
    # 링크 점검
    bad = page.evaluate("""() => [...document.querySelectorAll('a[href^="#"]')].map(a => a.getAttribute('href'))
        .filter(h => h.length > 1 && !h.startsWith('#case/') && !document.getElementById(h.slice(1)))""")
    check("내부 링크 대상이 모두 있음", not bad, str(bad))
    case_links = page.evaluate("[...document.querySelectorAll('a[href^=\"#case/\"]')].map(a => a.getAttribute('href').slice(6))")
    check("케이스 링크가 모두 실제 케이스", all(s in [c["slug"] for c in C["cases"]] for s in case_links) and len(case_links) == n_cases)
    rel_links = page.evaluate("""() => [...new Set([...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'))
        .filter(h => !/^(#|https?:|mailto:)/.test(h)))]""")
    statuses = {h: page.request.get(base + h).status for h in rel_links}
    check("상대 경로 링크(이력서 PDF·resume.html) 응답 200", rel_links and all(s == 200 for s in statuses.values()), str(statuses))
    blank = page.evaluate("[...document.querySelectorAll('a[target=_blank]')].filter(a => !/noopener/.test(a.rel)).length")
    check("새 창 링크는 rel=noopener", blank == 0)
    ld = json.loads(page.inner_text("#ld-json") or page.evaluate("document.getElementById('ld-json').textContent"))
    check("JSON-LD Person·WebSite", ld[0]["@type"] == "Person" and ld[1]["@type"] == "WebSite" and ld[0]["name"] == C["person"]["name"])
    if C["meta"]["isExample"]:
        check("예시 데이터 안내가 바닥에", "가상" in page.inner_text("#example-notice"))
    else:
        check("실제 포트폴리오: 예시 안내 숨김", not page.is_visible("#example-notice"))
    unnamed = page.evaluate("""() => [...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')]
        .filter(e => e.offsetParent !== null && !e.closest('.hp'))
        .filter(e => !((e.getAttribute('aria-label') || e.textContent || '').trim() || (e.labels && e.labels.length)))
        .map(e => e.outerHTML.slice(0, 60))""")
    check("이름 없는 버튼·링크·입력 없음", not unnamed, str(unnamed))
    check("1440px 가로 넘침 없음", no_overflow(page))
    page.evaluate("window.scrollTo(0, 0)")
    shot(page, "web02-1440-light")


def mobile_tests(page, base):
    page.set_viewport_size({"width": 375, "height": 812})
    page.goto(base + "index.html")
    page.wait_for_selector("#case-grid li")
    page.wait_for_timeout(500)
    box = page.locator("#hero-kpis").bounding_box()
    check("375px: 대표 지표가 스크롤 없이 보임(하단 바 제외)", box and box["y"] + box["height"] <= 812 - 68, str(box))
    check("375px: 하단 고정 CTA 보임", page.is_visible("#sticky-cta"))
    check("375px 가로 넘침 없음", no_overflow(page))
    shot(page, "web02-375-top", full=False)
    page.click("#menu-toggle")
    check("375px: 메뉴 열림", page.is_visible("#site-nav a[href='#about']"))
    page.click("#site-nav a[href='#about']")
    page.wait_for_timeout(400)
    check("375px: 메뉴 링크 누르면 닫힘", not page.is_visible("#site-nav a[href='#about']"))
    page.locator("#case-grid a.case-link").first.click()
    page.wait_for_selector("#case-dialog[open]")
    check("375px: 상세 창 가로 넘침 없음", page.evaluate("(() => { const d = document.getElementById('case-dialog'); return d.scrollWidth <= d.clientWidth; })()"))
    shot(page, "web02-375-dialog", full=False)
    page.keyboard.press("Escape")


def main():
    httpd, base = start_server()
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True)
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(headless=True)
        try:
            # ── 1) 기본 (메일 앱은 열지 않게) ──
            ctx = browser.new_context(viewport={"width": 1440, "height": 900}, locale="ko-KR", accept_downloads=True)
            ctx.add_init_script("window.__NO_EXTERNAL_NAV__ = true;")
            page = ctx.new_page()
            errors = []
            watch_errors(page, errors)
            page.goto(base + "index.html")
            page.wait_for_selector("#case-grid li")
            C = content(page)
            main_tests(page, base)
            page.emulate_media(color_scheme="dark")
            bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
            check("다크 모드(시스템 설정 따름)", bg == "rgb(13, 16, 23)", bg)
            mobile_tests(page, base)
            shot(page, "web02-375-dark")
            page.emulate_media(color_scheme="light")
            for q, n_exp in (("resume.html", len(C["experience"])), ("resume.html?lang=en", len(C["resumeEn"]["experience"]))):
                page.goto(base + q)
                page.wait_for_selector("#r-name")
                check(f"{q}: 이름·경력 표시, 넘침 없음", page.inner_text("#r-name").strip() != ""
                      and page.locator("#r-exp li").count() == n_exp and no_overflow(page))
            check("콘솔 오류 없음", not errors, "; ".join(errors[:3]))
            ctx.close()

            # ── 2) Formspree·GA4 를 켰을 때 (가짜 서버) ──
            ctx = browser.new_context(viewport={"width": 1280, "height": 800}, locale="ko-KR")
            original = (ROOT / "js" / "content.js").read_text(encoding="utf-8")
            patched = original + "\nwindow.PORTFOLIO.contact.formEndpoint = 'https://formspree.io/f/testform';" \
                                 "\nwindow.PORTFOLIO.analytics.ga4Id = 'G-TEST1234';\n"
            ctx.route("**/js/content.js", lambda r: r.fulfill(status=200, content_type="text/javascript", body=patched))
            ctx.route("https://www.googletagmanager.com/**", lambda r: r.fulfill(status=200, content_type="text/javascript", body=""))
            posted = []
            fail_next = {"on": False}

            def formspree(route):
                posted.append(route.request.post_data or "")
                if fail_next["on"]:
                    route.fulfill(status=500, content_type="application/json", body='{"error":"x"}')
                else:
                    route.fulfill(status=200, content_type="application/json", body='{"ok":true}')

            ctx.route("https://formspree.io/**", formspree)
            page = ctx.new_page()
            errors = []
            watch_errors(page, errors)
            page.goto(base + "index.html#contact")
            page.wait_for_selector("#case-grid li")
            check("Formspree 모드 안내", "바로 전송" in page.inner_text("#form-mode"))
            fill_valid(page)
            page.click("#form-submit")
            page.wait_for_selector(".result-box")
            body = json.loads(posted[-1]) if posted else {}
            check("Formspree로 전송(제목·내용 포함)", "보냈어요" in page.inner_text("#form-result")
                  and body.get("_subject", "").startswith(C["contact"]["subjectPrefix"]) and body.get("name") == "김담당", str(body)[:120])
            dl = page.evaluate("(window.dataLayer || []).filter(a => a && a[0] === 'event').map(a => a[1])")
            check("GA4 켜짐: contact_submit 이벤트가 dataLayer로", "contact_submit" in dl, str(dl))
            ga_loaded = page.evaluate("!!document.querySelector('script[src*=\"googletagmanager.com/gtag/js?id=G-TEST1234\"]')")
            check("GA4 스크립트는 ID를 넣었을 때만 불러옴", ga_loaded)
            page.evaluate("localStorage.removeItem('web02/contact-sent')")
            fail_next["on"] = True
            fill_valid(page)
            page.click("#form-submit")
            page.wait_for_selector(".result-box.err")
            check("전송 실패: 안내 + 메일로 보낼 내용", page.locator("#form-result textarea").count() == 1)
            check("콘솔 오류 없음 (Formspree·GA4)", not [e for e in errors if "500" not in e], "; ".join(errors[:3]))
            ctx.close()

            # 기본 설정에서는 GA 스크립트를 불러오지 않음
            ctx = browser.new_context(reduced_motion="reduce", locale="ko-KR")
            page = ctx.new_page()
            errors = []
            watch_errors(page, errors)
            requested = []
            page.on("request", lambda r: requested.append(r.url))
            # ── 3) file:// 로 열기 + 동작 줄이기 ──
            target = C["cases"][1]
            page.goto((ROOT / "index.html").as_uri() + "#case/" + target["slug"])
            page.wait_for_selector("#case-dialog[open]")
            check("file://: 공유 주소로 상세 열림", page.inner_text("#cd-title") == target["title"])
            page.keyboard.press("Escape")
            kpis = page.eval_on_selector_all(".kpi-value", "ns => ns.map(n => n.textContent)")
            check("동작 줄이기: 카운트업 없이 바로 최종 값", kpis[0] == content(page)["hero"]["kpis"][0]["value"])
            check("기본 설정: GA·GTM 요청 없음", not any("googletagmanager" in u for u in requested))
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
