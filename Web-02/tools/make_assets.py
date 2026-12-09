"""content.js를 고친 뒤 이력서 PDF 2개와 공유 미리보기 이미지(og.png)를 다시 만듭니다.

준비:  pip install playwright   (Chrome이 설치돼 있으면 브라우저를 따로 받지 않아도 됩니다)
실행:  python tools/make_assets.py      ← Web-02 폴더에서

만드는 파일
  assets/resume-ko.pdf   resume.html 을 A4로 인쇄
  assets/resume-en.pdf   resume.html?lang=en 을 A4로 인쇄
  assets/og.png          tools/og.html 을 1200×630으로 찍은 사진 (카카오톡·슬랙 링크 미리보기)

Playwright 없이 하려면: 브라우저로 resume.html 을 열고 [PDF로 저장 · 인쇄] → 대상 "PDF로 저장".
"""
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:  # noqa: BLE001
    pass


def settle(page):
    page.wait_for_load_state("networkidle")
    page.evaluate("document.fonts.ready.then(() => true)")


def main():
    ASSETS.mkdir(exist_ok=True)
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True)
        except Exception:  # noqa: BLE001
            browser = p.chromium.launch(headless=True)
        try:
            page = browser.new_page()
            for lang, query in (("ko", ""), ("en", "?lang=en")):
                page.goto((ROOT / "resume.html").as_uri() + query)
                settle(page)
                out = ASSETS / f"resume-{lang}.pdf"
                page.emulate_media(media="print")
                page.pdf(path=str(out), format="A4", print_background=True, prefer_css_page_size=True)
                page.emulate_media(media="screen")
                print(f"만듦: {out.relative_to(ROOT)} ({out.stat().st_size // 1024} KB)")
            page.set_viewport_size({"width": 1200, "height": 630})
            page.goto((ROOT / "tools" / "og.html").as_uri())
            settle(page)
            out = ASSETS / "og.png"
            page.screenshot(path=str(out), clip={"x": 0, "y": 0, "width": 1200, "height": 630})
            print(f"만듦: {out.relative_to(ROOT)} ({out.stat().st_size // 1024} KB)")
        finally:
            browser.close()


if __name__ == "__main__":
    main()
