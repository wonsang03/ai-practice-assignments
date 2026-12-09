"""쇼핑 리스트 화면 테스트 (16강 Playwright 실습 시나리오 + 추가 기능 검사)

실행 (Study-06 폴더에서):
    python tests/shopping_list_e2e.py              # 브라우저 창 없이(headless) 실행
    python tests/shopping_list_e2e.py --headed     # 브라우저가 움직이는 모습 보기
    python tests/shopping_list_e2e.py --shots-dir docs   # README용 화면 3장(넓은 화면·휴대폰 다크·장보기 모드)도 저장

준비물: pip install playwright  +  PC에 설치된 크롬(channel="chrome"을 쓰므로 playwright install 불필요)

1) 강의 시나리오: 사과·우유·빵 추가 → 사과 체크(‘담은 것’으로 내려가고 취소선)/해제 → 우유·빵 삭제
   → 스크린샷 .playwright-mcp/shopping-list-test.png
2) 기본 기능: 새로고침 후 유지, 삭제 되돌리기(버튼·Ctrl+Z), 빈 입력·중복, 수정, 구매 완료 정리, 다른 탭 동기화
3) 새 기능: 구역 자동 분류·도는 순서·구역 기억, 가격·예산, 다시 담기, 장보기 모드, 여러 목록,
   여러 개 한 번에 추가·텍스트 복사, 키보드만으로 쓰기
4) 저장: 예전 형식(v1) 옮기기, 망가진 저장 값
5) 375px 휴대폰 + 다크 모드: 가로 넘침, 어두운 배경, 버튼 크기, 장보기 모드
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

from playwright.sync_api import Page, expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "shopping-list.html"
SHOT = ROOT / ".playwright-mcp" / "shopping-list-test.png"
URL = APP.as_uri()
STORAGE_KEY = "study06.shoppingList.v2"
LEGACY_KEY = "study06.shoppingList.v1"

# navigator.clipboard 대신 복사한 글을 window.__copied에 남긴다(헤드리스·file://에서도 확인 가능)
CLIPBOARD_STUB = """
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }
});
"""

results: list[tuple[bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((ok, name))
    mark = "통과" if ok else "실패"
    print(f"[{mark}] {name}" + (f"  — {detail}" if detail and not ok else ""), flush=True)


# ---------------------------------------------------------------- 도우미

def active_names(page: Page) -> list[str]:
    """아직 안 산 것(구역 묶음) — 화면에 보이는 순서대로"""
    return page.locator("#groups .item-name").all_inner_texts()


def done_names(page: Page) -> list[str]:
    """‘담은 것’ 묶음(접혀 있어도 읽음)"""
    return page.locator("#done-items .item-name").evaluate_all("els => els.map(e => e.textContent)")


def row(page: Page, name: str):
    label = page.locator("label.item-name").filter(has_text=re.compile(rf"^{re.escape(name)}$"))
    return page.locator("li.item").filter(has=label)


def aisle_of(page: Page, name: str) -> str | None:
    return row(page, name).get_attribute("data-aisle")


def group_order(page: Page) -> list[str]:
    return page.locator("#groups .aisle").evaluate_all("els => els.map(e => e.dataset.aisle)")


def hero_left(page: Page) -> str:
    return page.locator("#hero-left").inner_text().strip()


def toast(page: Page) -> str:
    return page.locator("#toast-msg").inner_text()


def add(page: Page, name: str, qty: str | None = None, memo: str | None = None,
        price: str | None = None, aisle: str | None = None) -> None:
    if any(v is not None for v in (qty, memo, price, aisle)) and not page.locator("#item-qty").is_visible():
        page.locator("#details-toggle").click()  # 휴대폰 화면: 수량·가격·메모 칸 펼치기
    page.get_by_label("아이템 이름").fill(name)
    if qty is not None:
        page.get_by_label("수량", exact=True).fill(qty)
    if price is not None:
        page.get_by_label("개당 가격 (선택)").fill(price)
    if memo is not None:
        page.get_by_label("메모 (선택)").fill(memo)
    if aisle is not None:
        page.get_by_label("매장 구역").select_option(label=aisle)
    page.get_by_role("button", name="추가", exact=True).click()


def open_done(page: Page) -> None:
    toggle = page.locator("#done-toggle")
    if toggle.get_attribute("aria-expanded") != "true":
        toggle.click()


def decoration(page: Page, name: str) -> str:
    return row(page, name).locator(".item-name").evaluate("e => getComputedStyle(e).textDecorationLine")


def checkbox(page: Page, name: str):
    return page.get_by_role("checkbox", name=name, exact=True)


def tab(page: Page, list_name: str):
    return page.get_by_role("button", name=re.compile(rf"^{re.escape(list_name)} 목록"))


def no_overflow(page: Page, width: int) -> tuple[bool, str]:
    sw = page.evaluate("document.documentElement.scrollWidth")
    widest = page.evaluate("Math.max(...[...document.querySelectorAll('body *')].map(e => e.getBoundingClientRect().right))")
    return sw <= width and widest <= width + 0.5, f"scrollWidth={sw}, 가장 오른쪽={widest:.1f}"


def stored(page: Page) -> dict:
    return json.loads(page.evaluate("k => localStorage.getItem(k)", STORAGE_KEY) or "{}")


# ---------------------------------------------------------------- 1. 강의 시나리오

def lecture_scenario(page: Page) -> None:
    print("\n== 1. 강의 시나리오 ==")
    for item in ["사과", "우유", "빵"]:
        add(page, item)
    check("사과·우유·빵 3개 추가", active_names(page) == ["사과", "우유", "빵"], str(active_names(page)))
    check("구역 자동 분류: 사과=채소·과일, 우유=유제품·계란, 빵=베이커리·간식",
          [aisle_of(page, n) for n in ["사과", "우유", "빵"]] == ["produce", "dairy", "bakery"])
    check("남은 개수 표시: 3개 남음", hero_left(page) == "3개 남음", hero_left(page))

    apple = checkbox(page, "사과")
    apple.click()
    check("사과 체크 → ‘담은 것’으로 내려감", active_names(page) == ["우유", "빵"] and done_names(page) == ["사과"],
          f"{active_names(page)} / {done_names(page)}")
    check("‘담은 것’은 처음에 접혀 있음", page.locator("#done-toggle").get_attribute("aria-expanded") == "false"
          and not page.locator("#done-items").is_visible())
    check("체크 후 남은 개수 2개", hero_left(page) == "2개 남음", hero_left(page))
    open_done(page)
    check("사과 체크 → 체크 상태", apple.is_checked())
    check("사과 체크 → 취소선", "line-through" in decoration(page, "사과"), decoration(page, "사과"))
    apple.uncheck()
    check("사과 체크 해제 → 취소선 없이 채소·과일로 돌아옴",
          active_names(page) == ["사과", "우유", "빵"] and "line-through" not in decoration(page, "사과"))

    page.get_by_role("button", name="우유 삭제", exact=True).click()
    page.get_by_role("button", name="빵 삭제", exact=True).click()
    check("우유·빵 삭제 → 사과만 남음", active_names(page) == ["사과"], str(active_names(page)))
    check("삭제 알림과 되돌리기 버튼 표시", page.locator("#toast.show").is_visible()
          and page.get_by_role("button", name="되돌리기").is_visible())

    SHOT.parent.mkdir(parents=True, exist_ok=True)
    page.wait_for_timeout(400)  # 진행 막대·알림 애니메이션이 끝난 뒤 찍는다
    page.screenshot(path=str(SHOT))
    check(f"스크린샷 저장: {SHOT.relative_to(ROOT).as_posix()}", SHOT.exists() and SHOT.stat().st_size > 5000)


# ---------------------------------------------------------------- 2. 기본 기능

def basic_checks(page: Page) -> None:
    print("\n== 2. 기본 기능 ==")
    page.reload()
    check("새로고침 후에도 목록 유지", active_names(page) == ["사과"], str(active_names(page)))

    page.get_by_role("button", name="사과 삭제", exact=True).click()
    check("마지막 항목 삭제 → 빈 목록 안내(구역 순서 보기 포함)",
          page.locator("#empty").is_visible() and page.locator("#route-legend li").count() == 9)
    page.get_by_role("button", name="되돌리기").click()
    check("되돌리기 버튼 → 사과 복구", active_names(page) == ["사과"])
    page.get_by_role("button", name="사과 삭제", exact=True).click()
    page.keyboard.press("Control+z")
    check("Ctrl+Z → 사과 복구", active_names(page) == ["사과"])

    add(page, "   ")
    msg = page.locator("#form-msg").inner_text()
    check("빈 입력(공백만) → 추가 안 함 + 안내", active_names(page) == ["사과"] and "이름" in msg, msg)
    check("빈 입력 → 입력 칸 오류 표시(aria-invalid)",
          page.get_by_label("아이템 이름").get_attribute("aria-invalid") == "true")

    add(page, " 사과 ", qty="2")
    msg = page.locator("#form-msg").inner_text()
    check("같은 이름 추가 → 새 줄 대신 수량 합침(1+2=3개)",
          active_names(page) == ["사과"] and row(page, "사과").locator(".item-qty").inner_text() == "3개", msg)

    page.get_by_label("아이템 이름").fill("두부")
    page.get_by_label("아이템 이름").press("Enter")
    check("Enter 키로 추가(두부는 유제품·계란 → 사과 다음)", active_names(page) == ["사과", "두부"], str(active_names(page)))

    page.get_by_role("button", name="사과 수정", exact=True).click()
    page.get_by_label("이름", exact=True).fill("청사과")
    page.get_by_label("메모", exact=True).fill("작은 걸로")
    page.get_by_label("메모", exact=True).press("Enter")
    check("수정: 이름·메모 저장", active_names(page) == ["청사과", "두부"]
          and row(page, "청사과").locator(".item-memo").inner_text() == "작은 걸로")
    page.get_by_role("button", name="두부 수정", exact=True).click()
    page.get_by_label("이름", exact=True).fill("청사과")
    page.locator(".edit-form").get_by_role("button", name="저장").click()
    err = page.locator(".edit-error").inner_text()
    check("수정: 다른 항목과 같은 이름은 막음", "이미 목록에" in err, err)
    page.get_by_label("이름", exact=True).press("Escape")
    check("수정: Esc로 취소", active_names(page) == ["청사과", "두부"] and page.locator(".edit-form").count() == 0)

    # 구매 완료 정리 + 되돌리기 (정리하면 ‘다시 담기’에 남고, 되돌리면 기록도 되돌아감)
    add(page, "우유")
    checkbox(page, "청사과").click()
    checkbox(page, "우유").click()
    check("‘담은 것’ 개수 표시: 2", page.locator("#done-count").inner_text() == "2")
    open_done(page)
    page.locator("#clear-done").click()
    check("구매 완료 정리 → 체크한 2개만 지움", active_names(page) == ["두부"] and done_names(page) == [],
          f"{active_names(page)} / {done_names(page)}")
    check("정리한 것은 ‘다시 담기’에 남음",
          page.get_by_role("button", name=re.compile(r"^우유 다시 담기")).is_visible())
    page.get_by_role("button", name="되돌리기").click()
    check("정리 되돌리기 → 담은 것 2개가 체크된 채로 복구",
          active_names(page) == ["두부"] and done_names(page) == ["청사과", "우유"]
          and checkbox(page, "청사과").is_checked() and checkbox(page, "우유").is_checked())
    check("정리 되돌리기 → 산 것 기록도 되돌아감",
          page.get_by_role("button", name=re.compile(r"^우유 다시 담기")).count() == 0)

    other = page.context.new_page()
    other.goto(URL)
    add(other, "식빵")
    expect(page.locator("#groups .item-name")).to_have_count(2, timeout=3000)
    check("다른 탭에서 추가 → 이 탭에도 반영", "식빵" in active_names(page), str(active_names(page)))
    other.close()


# ---------------------------------------------------------------- 3. 새 기능

def aisle_checks(page: Page) -> None:
    print("\n== 3-1. 매장 구역 ==")
    page.get_by_label("아이템 이름").fill("삼겹살")
    auto = page.locator("#item-aisle option").first.inner_text()
    check("입력하는 동안 구역 미리 보기: ‘자동 (정육·수산)’", auto == "자동 (정육·수산)", auto)
    page.get_by_label("아이템 이름").fill("")
    for n in ["휴지", "삼겹살", "사과주스"]:
        add(page, n)
    check("구역 자동 분류: 휴지=생활용품, 삼겹살=정육·수산, 사과주스=음료(합성어는 뒤 낱말)",
          [aisle_of(page, n) for n in ["휴지", "삼겹살", "사과주스"]] == ["household", "meat", "drinks"])
    order = group_order(page)
    walk = ["produce", "meat", "dairy", "bakery", "pantry", "frozen", "drinks", "household", "etc"]
    check("구역 묶음이 마트를 도는 순서대로", order == sorted(order, key=walk.index), str(order))
    check("동선 막대 칸 수 = 아이템이 있는 구역 수(담은 것 포함)",
          page.locator("#route .seg:not([hidden])").count() == len(set(order) | {"produce"}))

    add(page, "곤약")
    check("사전에 없는 이름 → 기타", aisle_of(page, "곤약") == "etc")
    page.get_by_role("button", name="곤약 수정", exact=True).click()
    page.get_by_label("구역", exact=True).select_option(label="가공식품·양념")
    page.locator(".edit-form").get_by_role("button", name="저장").click()
    check("수정에서 구역 바꾸기 → 가공식품·양념 묶음으로 이동", aisle_of(page, "곤약") == "pantry")
    page.get_by_role("button", name="곤약 삭제", exact=True).click()
    add(page, "곤약")
    check("같은 이름을 다시 적으면 고친 구역을 기억", aisle_of(page, "곤약") == "pantry")
    check("구역 기억이 저장됨", {"key": "곤약", "aisle": "pantry"} in stored(page).get("aislePrefs", []))
    add(page, "치약", aisle="음료")
    check("추가할 때 구역을 직접 고르면 그 구역으로", aisle_of(page, "치약") == "drinks")
    for n in ["치약", "곤약", "휴지", "삼겹살", "사과주스"]:
        page.get_by_role("button", name=f"{n} 삭제", exact=True).click()


def list_and_money_checks(page: Page) -> None:
    print("\n== 3-2. 여러 목록 · 가격 · 예산 ==")
    page.get_by_role("button", name="새 목록").click()
    page.locator("#list-name-input").fill("다이소")
    page.locator("#list-name-input").press("Enter")
    check("새 목록 만들기 → 그 목록이 열림", page.locator("#list-title").inner_text() == "다이소"
          and tab(page, "다이소").get_attribute("aria-current") == "true")
    check("새 목록은 비어 있음(빈 목록 안내)", page.locator("#empty").is_visible() and active_names(page) == [])

    add(page, "건전지", qty="2", price="2,000")
    add(page, "수세미", price="1500")
    check("가격: 줄마다 수량×개당 가격", row(page, "건전지").locator(".item-price").inner_text() == "4,000원")
    check("예상 합계 5,500원", page.locator("#est-n").inner_text() == "5,500", page.locator("#est-n").inner_text())

    page.locator("#budget-input").fill("5000")
    page.locator("#budget-input").press("Enter")
    stats = page.locator("#hero-stats").inner_text()
    check("예산 5,000원 → 초과 표시(빨간색·500원 많아요)",
          "500원 많아요" in stats and "over" in (page.locator("#sheet").get_attribute("class") or ""), stats)
    page.locator("#budget-input").fill("10,000")
    page.locator("#budget-btn").click()
    stats = page.locator("#hero-stats").inner_text()
    check("예산 10,000원 → 남은 돈 표시(4,500원 남아요)",
          "4,500원 남아요" in stats and "over" not in (page.locator("#sheet").get_attribute("class") or ""), stats)
    page.locator("#budget-input").fill("오만원")
    page.locator("#budget-btn").click()
    check("예산에 숫자가 아니면 안내", "숫자로만" in page.locator("#budget-msg").inner_text())
    checkbox(page, "건전지").click()
    check("담은 것의 금액은 ‘카트에 담은 것’으로", "카트에 담은 것 4,000원" in page.locator("#hero-stats").inner_text())

    tab(page, "마트").click()
    check("목록 바꾸기 → 마트 목록·예산(없음)", page.locator("#list-title").inner_text() == "마트"
          and "두부" in active_names(page) and page.locator("#budget-input").input_value() == "")
    check("탭에 남은 개수 표시(다이소 1)", tab(page, "다이소").locator(".tab-n").inner_text() == "1")
    tab(page, "다이소").click()

    page.get_by_role("button", name="목록 이름 바꾸기").click()
    page.locator("#list-name-input").fill("다이소 생활")
    page.locator("#list-name-input").press("Enter")
    check("목록 이름 바꾸기", page.locator("#list-title").inner_text() == "다이소 생활" and tab(page, "다이소 생활").count() == 1)
    page.get_by_role("button", name="새 목록").click()
    page.locator("#list-name-input").fill("마트")
    page.locator("#list-name-input").press("Enter")
    check("같은 이름 목록은 막음", "이미 있는 목록" in page.locator("#list-form-error").inner_text())
    page.locator("#list-name-input").press("Escape")
    check("Esc로 목록 이름 칸 닫기", not page.locator("#list-form").is_visible())

    page.get_by_role("button", name="목록 삭제").click()
    check("목록 삭제 → 옆 목록(마트)이 열림", page.locator("#list-title").inner_text() == "마트"
          and tab(page, "다이소 생활").count() == 0)
    check("목록이 하나면 삭제 버튼이 꺼짐", page.get_by_role("button", name="목록 삭제").is_disabled())
    page.get_by_role("button", name="되돌리기").click()
    check("목록 삭제 되돌리기 → 아이템·예산까지 복구", page.locator("#list-title").inner_text() == "다이소 생활"
          and active_names(page) == ["수세미"] and page.locator("#budget-input").input_value() == "10,000")
    tab(page, "마트").click()


def picks_checks(page: Page) -> None:
    print("\n== 3-3. 다시 담기(자주 사는 것 · 최근 산 것) ==")
    # 지금 마트: 두부·식빵(살 것), 청사과·우유(담은 것)
    open_done(page)
    page.locator("#clear-done").click()
    recent = page.locator("#picks-recent .chip-name").all_inner_texts()
    check("정리한 것이 ‘최근 산 것’에", set(recent) >= {"청사과", "우유"}, str(recent))
    page.get_by_role("button", name=re.compile(r"^우유 다시 담기")).click()
    check("칩 한 번 누르면 다시 담김(구역 유지)", "우유" in active_names(page) and aisle_of(page, "우유") == "dairy")
    check("목록에 다시 들어간 이름은 칩에서 빠짐",
          page.get_by_role("button", name=re.compile(r"^우유 다시 담기")).count() == 0)
    checkbox(page, "우유").click()
    open_done(page)
    page.locator("#clear-done").click()
    freq = page.locator("#picks-frequent .chip").all_inner_texts()
    check("두 번 산 것은 ‘자주 사는 것’에 횟수와 함께", any("우유" in t and "2번" in t for t in freq), str(freq))


def shopping_mode_checks(page: Page) -> None:
    print("\n== 3-4. 장보기 모드 ==")
    for n in ["대파", "계란"]:
        add(page, n)
    page.get_by_role("button", name="장보기 시작").click()
    body = page.locator("body").get_attribute("class") or ""
    check("장보기 모드 켜짐", "shopping" in body)
    check("장보기 모드: 추가 칸·도구·목록 탭 숨김",
          not page.locator("#add-form").is_visible() and not page.locator("#tools").is_visible()
          and not page.locator("#tabs").is_visible())
    check("장보기 모드: 끝내기 막대 + 화면 켜 두기 안내",
          page.get_by_role("button", name="장보기 끝내기").is_visible() and page.locator("#wake-status").inner_text() != "")
    h = row(page, "대파").bounding_box()["height"]
    check("장보기 모드: 줄 높이 56px 이상(큰 누름 영역)", h >= 56, f"{h:.0f}px")
    box = row(page, "대파").bounding_box()
    page.mouse.click(box["x"] + box["width"] - 40, box["y"] + box["height"] / 2)  # 체크 상자가 아닌 줄 오른쪽을 누름
    check("장보기 모드: 줄 아무 데나 누르면 담김", "대파" in done_names(page) and "대파" not in active_names(page))
    page.keyboard.press("Escape")
    check("Esc로 장보기 모드 끝내기", "shopping" not in (page.locator("body").get_attribute("class") or "")
          and page.locator("#add-form").is_visible())


def bulk_and_share_checks(page: Page) -> None:
    print("\n== 3-5. 여러 개 한 번에 · 텍스트로 복사 ==")
    page.get_by_role("button", name="텍스트로 복사").click()
    page.wait_for_function("() => typeof window.__copied === 'string'", timeout=3000)
    copied = page.evaluate("window.__copied")
    check("텍스트로 복사: 머리 줄 + 구역별 목록(담은 것은 뺌)", copied.startswith("[마트] 살 것 3개")
          and "[유제품·계란]\n- 두부\n- 계란" in copied and "[베이커리·간식]\n- 식빵" in copied
          and "대파" not in copied, copied)

    page.get_by_role("button", name="새 목록").click()
    page.locator("#list-name-input").fill("받은 목록")
    page.locator("#list-name-input").press("Enter")
    page.locator("#bulk-input").fill(copied)
    page.get_by_role("button", name="모두 추가").click()
    check("복사한 글을 ‘여러 개 한 번에 추가’에 붙여 넣으면 같은 항목", sorted(active_names(page)) ==
          sorted(n for n in ["두부", "식빵", "계란"]), str(active_names(page)))

    page.get_by_label("아이템 이름").fill("우유 2, 바나나, 사과 3개")
    page.get_by_label("아이템 이름").press("Enter")
    check("이름 칸에 쉼표로 여러 개 → 수량까지 읽어서 추가",
          row(page, "우유").locator(".item-qty").inner_text() == "2개"
          and row(page, "사과").locator(".item-qty").inner_text() == "3개" and "바나나" in active_names(page))
    check("여러 개 추가 알림", "3개를 한 번에 추가했어요" in toast(page), toast(page))
    page.keyboard.press("Control+z")
    check("여러 개 추가도 한 번에 되돌리기", not ({"우유", "바나나", "사과"} & set(active_names(page))), str(active_names(page)))

    page.locator("#item-name").evaluate(
        """(el, text) => { const dt = new DataTransfer(); dt.setData('text/plain', text);
             el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }""",
        "키위 3\n삼겹살 600g")
    check("여러 줄 글을 이름 칸에 붙여 넣으면 바로 여러 개 추가",
          row(page, "키위").locator(".item-qty").inner_text() == "3개"
          and row(page, "삼겹살").locator(".item-memo").inner_text() == "600g")
    page.get_by_label("아이템 이름").fill("양파 2개 1,500원")
    page.get_by_label("아이템 이름").press("Enter")
    check("‘양파 2개 1,500원’ 한 줄 → 수량 2, 가격 3,000원",
          row(page, "양파").locator(".item-qty").inner_text() == "2개"
          and row(page, "양파").locator(".item-price").inner_text() == "3,000원")


def keyboard_checks(page: Page) -> None:
    print("\n== 3-6. 키보드만으로 ==")
    page.locator("body").click(position={"x": 5, "y": 5})
    page.keyboard.press("/")
    check("/ 키 → 이름 칸으로", page.evaluate("document.activeElement.id") == "item-name")
    page.keyboard.type("당근")
    page.keyboard.press("Enter")
    check("타자 + Enter로 추가", "당근" in active_names(page))
    checkbox(page, "당근").focus()
    page.keyboard.press("Space")
    check("Space로 체크 → 담은 것으로", "당근" in done_names(page))
    check("체크 뒤 포커스가 옆 줄 체크 상자로", page.evaluate("document.activeElement.classList.contains('check')"))
    page.get_by_role("button", name="키위 삭제", exact=True).focus()
    page.keyboard.press("Enter")
    check("Enter로 삭제", "키위" not in active_names(page))
    page.keyboard.press("Control+z")
    check("Ctrl+Z로 되살리기", "키위" in active_names(page))
    tab(page, "마트").focus()
    page.keyboard.press("Enter")
    check("목록 탭도 키보드로", page.locator("#list-title").inner_text() == "마트")
    page.get_by_role("button", name="장보기 시작").focus()
    page.keyboard.press("Enter")
    check("장보기 모드 들어가면 포커스가 첫 체크 상자로",
          page.evaluate("document.activeElement.classList.contains('check')"))
    page.keyboard.press("Escape")
    focused = page.evaluate("document.activeElement.id")
    check("Esc로 나오면 ‘장보기 시작’ 버튼으로 포커스", focused == "mode-btn", focused)
    outline = page.evaluate("getComputedStyle(document.activeElement).outlineStyle")
    check("포커스 테두리가 보임", outline not in ("none", ""), outline)


# ---------------------------------------------------------------- 4. 저장

def storage_checks(browser) -> None:
    print("\n== 4. 예전 형식 옮기기 · 망가진 저장 값 ==")
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
    page = ctx.new_page()
    page.goto(URL)
    v1 = json.dumps({"version": 1, "items": [
        {"id": "iold1", "name": "사과", "qty": 3, "memo": "작은 걸로", "done": False, "createdAt": 1},
        {"id": "iold2", "name": "우유", "qty": 1, "memo": "", "done": True, "createdAt": 2},
        {"id": "iold3", "name": "휴지", "qty": 1, "memo": "", "done": False, "createdAt": 3},
    ]}, ensure_ascii=False)
    page.evaluate("([k, k2, v]) => { localStorage.removeItem(k); localStorage.setItem(k2, v); }", [STORAGE_KEY, LEGACY_KEY, v1])
    page.reload()
    check("예전 목록(v1)이 그대로 열림: 사과·휴지 + 담은 것 우유",
          active_names(page) == ["사과", "휴지"] and done_names(page) == ["우유"]
          and row(page, "사과").locator(".item-memo").inner_text() == "작은 걸로", f"{active_names(page)} / {done_names(page)}")
    data = stored(page)
    check("새 형식(v2)으로 저장됨", data.get("version") == 2 and len(data["lists"][0]["items"]) == 3
          and [i["id"] for i in data["lists"][0]["items"]] == ["iold1", "iold2", "iold3"])
    check("예전 키는 지우지 않고 그대로 둠", page.evaluate("k => localStorage.getItem(k)", LEGACY_KEY) == v1)
    check("옮겼다는 알림", "옮겼어요" in toast(page), toast(page))
    page.reload()
    check("다시 열어도 두 번 옮기지 않음", active_names(page) == ["사과", "휴지"]
          and not page.locator("#toast.show").is_visible())

    page.evaluate("k => localStorage.setItem(k, '{broken')", STORAGE_KEY)
    page.reload()
    backup = page.evaluate("k => localStorage.getItem(k + '.broken')", STORAGE_KEY)
    check("저장 값이 망가져도 앱이 열림 + 원본 따로 보관",
          active_names(page) == [] and backup == "{broken" and page.locator("#toast.show").is_visible())
    ctx.close()


# ---------------------------------------------------------------- 5. 휴대폰 + 다크

def mobile_dark(browser) -> None:
    print("\n== 5. 375px 휴대폰 + 다크 모드 ==")
    ctx = browser.new_context(viewport={"width": 375, "height": 760}, color_scheme="dark",
                              locale="ko-KR", has_touch=True)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    check("휴대폰: 추가 칸이 화면 아래에 붙어 있음",
          page.locator("#add-form").evaluate("e => getComputedStyle(e).position") == "fixed")
    check("휴대폰: 수량·가격·메모는 접혀 있음", not page.locator("#item-qty").is_visible())
    add(page, "가" * 50)
    add(page, "아주긴영어이름" + "x" * 40, qty="12", price="1234567",
        memo="메모가 길어도 줄바꿈되는지 확인하는 문장입니다 " * 2)
    add(page, "우유", qty="2", memo="저지방")
    page.get_by_role("button", name="새 목록").click()
    page.locator("#list-name-input").fill("아주 긴 목록 이름이에요 스무 글자")
    page.locator("#list-name-input").press("Enter")
    add(page, "건전지")
    tab(page, "마트").click()
    checkbox(page, "우유").click()
    open_done(page)
    ok, detail = no_overflow(page, 375)
    check("375px에서 가로 넘침 없음", ok, detail)
    bg = page.evaluate("getComputedStyle(document.body).backgroundColor")
    nums = [int(n) for n in re.findall(r"\d+", bg)[:3]]
    check("다크 모드: 어두운 배경", sum(nums) < 120, bg)
    ink = page.evaluate("getComputedStyle(document.body).color")
    check("다크 모드: 밝은 글자", sum(int(n) for n in re.findall(r"\d+", ink)[:3]) > 600, ink)
    small = page.evaluate("""() => [...document.querySelectorAll('button:not([disabled]), input, select, textarea')]
        .filter(e => e.offsetParent).map(e => e.getBoundingClientRect())
        .filter(r => r.height < 24 || r.width < 24).length""")
    check("휴대폰: 너무 작은 버튼·입력 없음(24px 이상)", small == 0, f"{small}개")
    page.mouse.wheel(0, 10000)
    page.wait_for_timeout(200)
    overlap = page.evaluate("""() => { const f = document.getElementById('add-form').getBoundingClientRect();
        const tools = [...document.querySelectorAll('#tools .tool')].filter(e => e.offsetParent);
        return tools[tools.length - 1].getBoundingClientRect().bottom - f.top; }""")
    check("휴대폰: 맨 아래 내용이 입력 줄에 가리지 않음", overlap <= 1, f"{overlap:.0f}px 겹침")
    page.get_by_role("button", name="장보기 시작").click()
    ok, detail = no_overflow(page, 375)
    check("휴대폰 장보기 모드: 가로 넘침 없음 + 끝내기 버튼", ok and page.get_by_role("button", name="장보기 끝내기").is_visible(), detail)
    page.get_by_role("button", name="장보기 끝내기").click()
    check("휴대폰·다크: 자바스크립트 오류 없음", not errors, "; ".join(errors))
    ctx.close()


# ---------------------------------------------------------------- README용 화면

def _item(i, name, aisle, qty=1, price=None, memo="", done=False):
    return {"id": f"d{i}", "name": name, "qty": qty, "memo": memo, "price": price, "aisle": aisle, "done": done, "createdAt": i}


def _hist(name, aisle, count, last, price=None):
    return {"key": name.lower(), "name": name, "count": count, "lastAt": last, "aisle": aisle, "price": price, "qty": 1}


DEMO_STATE = {
    "version": 2,
    "activeListId": "mart",
    "lists": [
        {"id": "mart", "name": "마트", "budget": 70000, "items": [
            _item(1, "사과", "produce", 3, 1500, "부사로"), _item(2, "대파", "produce", 1, 2980),
            _item(3, "삼겹살", "meat", 1, 15900, "600g, 구이용"), _item(4, "우유", "dairy", 2, 2650, "저지방"),
            _item(5, "계란", "dairy", 1, 7980, "30구", True), _item(6, "두부", "dairy", 1, 1800),
            _item(7, "식빵", "bakery", 1, 3200, "", True), _item(8, "라면", "pantry", 5, 950), _item(9, "고추장", "pantry"),
            _item(10, "물만두", "frozen", 1, 8980), _item(11, "탄산수", "drinks", 6, 700, "", True),
            _item(12, "키친타월", "household", 1, 6900),
        ]},
        {"id": "daiso", "name": "다이소", "budget": None, "items": [
            _item(21, "건전지", "household", 1, 2000), _item(22, "지퍼백", "household"), _item(23, "수세미", "household", 2, 1000),
        ]},
    ],
    "history": [
        _hist("바나나", "produce", 5, 50, 3980), _hist("요거트", "dairy", 4, 40, 4500), _hist("양파", "produce", 3, 30, 3500),
        _hist("콩나물", "produce", 2, 20, 1200), _hist("쌀", "pantry", 1, 60, 32000), _hist("세제", "household", 1, 55, 9900),
        _hist("치약", "household", 1, 45, 4000),
    ],
    "aislePrefs": [],
}


def readme_shots(browser, shots_dir: Path) -> None:
    print("\n== README용 화면 ==")
    shots_dir.mkdir(parents=True, exist_ok=True)
    for file, vp, scheme, shopping in [
        ("screen-desktop.png", {"width": 1440, "height": 960}, "light", False),
        ("screen-mobile-dark.png", {"width": 375, "height": 812}, "dark", False),
        ("screen-shopping.png", {"width": 375, "height": 812}, "light", True),
    ]:
        ctx = browser.new_context(viewport=vp, color_scheme=scheme, locale="ko-KR")
        page = ctx.new_page()
        page.goto(URL)
        page.evaluate("([k, s]) => localStorage.setItem(k, s)", [STORAGE_KEY, json.dumps(DEMO_STATE, ensure_ascii=False)])
        page.reload()
        if shopping:
            page.get_by_role("button", name="장보기 시작").click()
        page.wait_for_timeout(450)
        page.screenshot(path=str(shots_dir / file))
        check(f"화면 저장: {file}", (shots_dir / file).stat().st_size > 5000)
        ctx.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="쇼핑 리스트 화면 테스트")
    parser.add_argument("--headed", action="store_true", help="브라우저 창을 띄워서 실행")
    parser.add_argument("--shots-dir", type=Path, default=None, help="README용 화면 3장을 저장할 폴더(예: docs)")
    args = parser.parse_args()

    if not APP.exists():
        print(f"앱 파일이 없습니다: {APP}")
        return 2

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=not args.headed,
                                    slow_mo=150 if args.headed else 0)
        try:
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR",
                                      color_scheme="light")
            ctx.add_init_script(CLIPBOARD_STUB)
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
            page.goto(URL)
            check("페이지 열기(file://, 더블 클릭과 같은 방식)", page.title() == "장보기 목록")
            lecture_scenario(page)
            basic_checks(page)
            aisle_checks(page)
            list_and_money_checks(page)
            picks_checks(page)
            shopping_mode_checks(page)
            bulk_and_share_checks(page)
            keyboard_checks(page)
            check("자바스크립트·콘솔 오류 없음", not errors, "; ".join(errors))
            ctx.close()
            storage_checks(browser)
            mobile_dark(browser)
            if args.shots_dir:
                readme_shots(browser, args.shots_dir if args.shots_dir.is_absolute() else ROOT / args.shots_dir)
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
