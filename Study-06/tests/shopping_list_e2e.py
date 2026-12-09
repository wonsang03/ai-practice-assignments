"""쇼핑 리스트 화면 테스트 (16강 Playwright 실습 시나리오 + 추가 검사)

실행 (Study-06 폴더에서):
    python tests/shopping_list_e2e.py              # 브라우저 창 없이(headless) 실행
    python tests/shopping_list_e2e.py --headed     # 브라우저가 움직이는 모습 보기
    python tests/shopping_list_e2e.py --shots-dir 폴더   # 모바일·다크 모드 스크린샷도 저장

준비물: pip install playwright  +  PC에 설치된 크롬(channel="chrome"을 쓰므로 playwright install 불필요)

1) 강의 시나리오: 사과·우유·빵 추가 → 사과 체크(취소선)/해제 → 우유·빵 삭제
   → 스크린샷 .playwright-mcp/shopping-list-test.png
2) 추가 검사: 새로고침 후 유지, 삭제 되돌리기(버튼·Ctrl+Z), 빈 입력·중복, 수정, 구매 완료 정리,
   망가진 저장 값, 다른 탭 동기화, 375px 모바일 가로 넘침, 다크 모드, 콘솔 오류 없음
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "shopping-list.html"
SHOT = ROOT / ".playwright-mcp" / "shopping-list-test.png"
URL = APP.as_uri()
STORAGE_KEY = "study06.shoppingList.v1"

results: list[tuple[bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((ok, name))
    mark = "통과" if ok else "실패"
    print(f"[{mark}] {name}" + (f"  — {detail}" if detail and not ok else ""), flush=True)


def names(page: Page) -> list[str]:
    return page.locator("#items > li .item-name").all_inner_texts()


def row(page: Page, name: str):
    label = page.locator("label.item-name").filter(has_text=re.compile(rf"^{re.escape(name)}$"))
    return page.locator("#items > li").filter(has=label)


def add(page: Page, name: str, qty: str | None = None, memo: str | None = None) -> None:
    page.get_by_label("아이템 이름").fill(name)
    if qty is not None:
        page.get_by_label("수량", exact=True).fill(qty)
    if memo is not None:
        page.get_by_label("메모 (선택)").fill(memo)
    page.get_by_role("button", name="추가", exact=True).click()


def decoration(page: Page, name: str) -> str:
    return row(page, name).locator(".item-name").evaluate("e => getComputedStyle(e).textDecorationLine")


def lecture_scenario(page: Page) -> None:
    print("\n== 1. 강의 시나리오 ==")
    for item in ["사과", "우유", "빵"]:
        add(page, item)
    check("사과·우유·빵 3개 추가", names(page) == ["사과", "우유", "빵"], str(names(page)))
    check("남은 개수 표시: 3개", "살 것 3개 남음 · 전체 3개" in page.locator("#summary").inner_text())

    apple = page.get_by_role("checkbox", name="사과", exact=True)
    apple.check()
    check("사과 체크 → 체크 상태", apple.is_checked())
    check("사과 체크 → 취소선", "line-through" in decoration(page, "사과"), decoration(page, "사과"))
    check("체크 후 남은 개수 2개", "살 것 2개 남음" in page.locator("#summary").inner_text())
    apple.uncheck()
    check("사과 체크 해제 → 취소선 사라짐", "line-through" not in decoration(page, "사과"))

    page.get_by_role("button", name="우유 삭제", exact=True).click()
    page.get_by_role("button", name="빵 삭제", exact=True).click()
    check("우유·빵 삭제 → 사과만 남음", names(page) == ["사과"], str(names(page)))
    check("삭제 알림과 되돌리기 버튼 표시", page.locator("#toast.show").is_visible()
          and page.get_by_role("button", name="되돌리기").is_visible())

    SHOT.parent.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(400)  # 진행 막대·알림 애니메이션이 끝난 뒤 찍는다
    page.screenshot(path=str(SHOT))
    check(f"스크린샷 저장: {SHOT.relative_to(ROOT).as_posix()}", SHOT.exists() and SHOT.stat().st_size > 5000)


def extra_checks(page: Page) -> None:
    print("\n== 2. 추가 검사 ==")
    page.reload()
    check("새로고침 후에도 목록 유지", names(page) == ["사과"], str(names(page)))

    # 삭제 되돌리기 — 버튼
    page.get_by_role("button", name="사과 삭제", exact=True).click()
    check("마지막 항목 삭제 → 빈 목록 안내", page.locator("#empty").is_visible())
    page.get_by_role("button", name="되돌리기").click()
    check("되돌리기 버튼 → 사과 복구", names(page) == ["사과"])
    # 삭제 되돌리기 — Ctrl+Z (빈 목록이 되면 포커스가 빈 입력 칸으로 가도 동작해야 함)
    page.get_by_role("button", name="사과 삭제", exact=True).click()
    page.keyboard.press("Control+z")
    check("Ctrl+Z → 사과 복구", names(page) == ["사과"])

    # 빈 입력
    add(page, "   ")
    msg = page.locator("#form-msg").inner_text()
    check("빈 입력(공백만) → 추가 안 함 + 안내", names(page) == ["사과"] and "이름" in msg, msg)
    check("빈 입력 → 입력 칸 오류 표시(aria-invalid)",
          page.get_by_label("아이템 이름").get_attribute("aria-invalid") == "true")

    # 중복 → 수량 합치기
    add(page, " 사과 ", qty="2")
    msg = page.locator("#form-msg").inner_text()
    check("같은 이름 추가 → 새 줄 대신 수량 합침(1+2=3개)",
          names(page) == ["사과"] and row(page, "사과").locator(".item-qty").inner_text() == "3개", msg)

    # 키보드만으로 추가 (Enter)
    page.get_by_label("아이템 이름").fill("두부")
    page.get_by_label("아이템 이름").press("Enter")
    check("Enter 키로 추가", names(page) == ["사과", "두부"], str(names(page)))

    # 수정
    page.get_by_role("button", name="사과 수정", exact=True).click()
    page.get_by_label("이름", exact=True).fill("청사과")
    page.get_by_label("메모", exact=True).fill("작은 걸로")
    page.get_by_label("메모", exact=True).press("Enter")
    check("수정: 이름·메모 저장", names(page) == ["청사과", "두부"]
          and row(page, "청사과").locator(".item-memo").inner_text() == "작은 걸로")
    page.get_by_role("button", name="두부 수정", exact=True).click()
    page.get_by_label("이름", exact=True).fill("청사과")
    page.get_by_role("button", name="저장").click()
    err = page.locator(".edit-error").inner_text()
    check("수정: 다른 항목과 같은 이름은 막음", "이미 목록에" in err, err)
    page.get_by_label("이름", exact=True).press("Escape")
    check("수정: Esc로 취소", names(page) == ["청사과", "두부"] and page.locator(".edit-form").count() == 0)

    # 구매 완료 정리 + 되돌리기
    add(page, "우유")
    page.get_by_role("checkbox", name="청사과", exact=True).check()
    page.get_by_role("checkbox", name="우유", exact=True).check()
    clear = page.locator("#clear-done")
    check("구매 완료 정리 버튼에 개수 표시", clear.inner_text() == "구매 완료 정리 (2)", clear.inner_text())
    clear.click()
    check("구매 완료 정리 → 체크한 2개만 지움", names(page) == ["두부"], str(names(page)))
    page.get_by_role("button", name="되돌리기").click()
    check("정리 되돌리기 → 원래 순서·체크 상태로 복구",
          names(page) == ["청사과", "두부", "우유"]
          and page.get_by_role("checkbox", name="청사과", exact=True).is_checked()
          and not page.get_by_role("checkbox", name="두부", exact=True).is_checked())

    # 다른 탭 동기화
    other = page.context.new_page()
    other.goto(URL)
    add(other, "식빵")
    expect(page.locator("#items > li")).to_have_count(4, timeout=3000)
    check("다른 탭에서 추가 → 이 탭에도 반영", "식빵" in names(page), str(names(page)))
    other.close()

    # 망가진 저장 값
    page.evaluate("k => localStorage.setItem(k, '{broken')", STORAGE_KEY)
    page.reload()
    backup = page.evaluate("k => localStorage.getItem(k + '.broken')", STORAGE_KEY)
    check("저장 값이 망가져도 앱이 열림 + 원본 따로 보관",
          names(page) == [] and backup == "{broken" and page.locator("#toast.show").is_visible())


def mobile_dark(browser, shots_dir: Path | None) -> None:
    print("\n== 3. 375px 모바일 + 다크 모드 ==")
    ctx = browser.new_context(viewport={"width": 375, "height": 760}, color_scheme="dark",
                              locale="ko-KR", has_touch=True)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    add(page, "가" * 50)
    add(page, "아주긴영어이름" + "x" * 40, qty="12", memo="메모가 길어도 줄바꿈되는지 확인하는 문장입니다 " * 2)
    add(page, "우유", qty="2", memo="저지방")
    page.get_by_role("checkbox", name="우유", exact=True).check()
    width = page.evaluate("document.documentElement.scrollWidth")
    widest = page.evaluate("Math.max(...[...document.querySelectorAll('body *')].map(e => e.getBoundingClientRect().right))")
    check("375px에서 가로 넘침 없음", width <= 375 and widest <= 375.5, f"scrollWidth={width}, 가장 오른쪽={widest:.1f}")
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    nums = [int(n) for n in re.findall(r"\d+", bg)[:3]]
    check("다크 모드: 어두운 배경", sum(nums) < 120, bg)
    small = page.evaluate("""() => [...document.querySelectorAll('button:not([disabled]), input')]
        .filter(e => e.offsetParent).map(e => e.getBoundingClientRect())
        .filter(r => r.height < 24 || r.width < 24).length""")
    check("모바일: 너무 작은 버튼·입력 없음(24px 이상)", small == 0, f"{small}개")
    if shots_dir:
        shots_dir.mkdir(parents=True, exist_ok=True)
        page.screenshot(path=str(shots_dir / "mobile-dark.png"), full_page=True)
    check("모바일·다크: 자바스크립트 오류 없음", not errors, "; ".join(errors))
    ctx.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="쇼핑 리스트 화면 테스트")
    parser.add_argument("--headed", action="store_true", help="브라우저 창을 띄워서 실행")
    parser.add_argument("--shots-dir", type=Path, default=None, help="추가 스크린샷을 저장할 폴더")
    args = parser.parse_args()

    if not APP.exists():
        print(f"앱 파일이 없습니다: {APP}")
        return 2

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=not args.headed,
                                    slow_mo=250 if args.headed else 0)
        try:
            ctx = browser.new_context(viewport={"width": 900, "height": 820}, locale="ko-KR",
                                      color_scheme="light")
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.goto(URL)
            check("페이지 열기(file://, 더블 클릭과 같은 방식)", page.title() == "장보기 목록")
            lecture_scenario(page)
            extra_checks(page)
            check("자바스크립트·콘솔 오류 없음", not errors, "; ".join(errors))
            ctx.close()
            mobile_dark(browser, args.shots_dir)
        finally:
            browser.close()

    failed = [name for ok, name in results if not ok]
    print(f"\n결과: {len(results) - len(failed)}/{len(results)} 통과")
    if failed:
        print("실패한 항목: " + ", ".join(failed))
        return 1
    print(f"스크린샷: {SHOT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
