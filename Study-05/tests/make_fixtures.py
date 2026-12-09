"""e2e 테스트용 PDF를 만든다(이미 만들어 둔 파일이 tests/fixtures/에 있으므로 보통은 다시 돌릴 필요 없음).

  <playwright가 깔린 파이썬> tests/make_fixtures.py

- korean_sample.pdf : 한글 6쪽. 모든 쪽 아래에 같은 꼬리말(강의 제목)과 쪽 번호 → 머리말·꼬리말 제거, 한글 추출, 조각 나누기 확인용
- scanned_like.pdf  : 글자를 그림으로만 넣은 2쪽 → "스캔 PDF(글자 없음)" 안내 확인용
"""
from pathlib import Path

from playwright.sync_api import sync_playwright

OUT = Path(__file__).resolve().parent / "fixtures"

SECTIONS = [
    ("AI 개발팀을 꾸리는 이유", "혼자 프로젝트를 진행하면 기획서 작성, 서버 구축, 화면 디자인, 테스트까지 모든 역할을 한 사람이 맡아야 한다. "
     "역할마다 필요한 관점이 달라서 한 사람이 모두 챙기다 보면 빠뜨리는 부분이 생기기 쉽다. 전문 분야별로 에이전트를 나누면 "
     "각자 자기 영역에서 최선의 결과를 내고, 서로의 결과물을 이어받아 더 완성도 높은 앱을 짧은 시간에 만들 수 있다."),
    ("제품 기획 관리자", "제품 기획 관리자는 PRD를 작성해 제품의 목표, 기능, 사용자 요구사항을 정의하고 전체 개발 일정을 관리한다. "
     "5W1H로 무엇을, 왜, 언제, 어디서, 어떻게, 누가 할지를 먼저 정리하면 다른 에이전트가 같은 기준으로 일할 수 있다. "
     "완료 기준을 체크리스트로 적어 두면 개발이 끝났는지 판단하기도 쉽다."),
    ("백엔드와 프런트엔드", "백엔드 개발자는 서버를 만들고 API를 연동해 앱의 핵심 로직을 구현한다. API 키처럼 숨겨야 하는 정보는 서버에만 두고, "
     "브라우저에는 결과만 보낸다. 프런트엔드 개발자는 사용자가 보는 화면과 인터페이스를 설계한다. 따뜻한 색, 읽기 쉬운 글자 크기, "
     "키보드만으로도 쓸 수 있는 조작이 좋은 화면의 조건이다."),
    ("품질 보증 엔지니어", "품질 보증 엔지니어는 버그를 찾아내고 성능을 테스트해 제품이 안정적으로 동작하는지 확인한다. 정상 상황뿐 아니라 "
     "빈 입력, 아주 긴 입력, 서버가 꺼진 상황, AI 응답이 깨진 상황까지 시험해 본다. 다른 에이전트의 결과물을 모두 검토하고 "
     "문제를 고친 뒤 다시 확인하므로 가장 오래 걸리는 단계인 것이 자연스럽다."),
    ("AI 통합 전문가", "AI 통합 전문가는 인공지능 모델을 프로젝트에 연동하고 최적화한다. 모델에 보낼 지시문(프롬프트)을 설계하고, "
     "응답 형식을 정해 화면이 안정적으로 결과를 보여 줄 수 있게 한다. 긴 문서는 여러 조각으로 나눠 요약한 뒤 합치는 방식으로 "
     "처리하고, 요청 횟수와 토큰 수를 줄여 비용을 아낀다."),
    ("정리", "다섯 에이전트는 기획에서 시작해 백엔드, 프런트엔드, AI 통합, 품질 보증 순서로 일을 이어받는다. 각 단계의 결과물과 "
     "발견한 문제를 기록해 두면 다음 사람이 같은 실수를 반복하지 않는다. 이렇게 역할을 나누면 혼자서도 작은 개발팀처럼 일할 수 있다."),
]

FOOTER = ('<div style="width:100%;font-size:9px;padding:0 40px;display:flex;justify-content:space-between;'
          'font-family:Malgun Gothic,sans-serif"><span>AI 에이전트로 소프트웨어 개발 자동화하기</span>'
          '<span class="pageNumber"></span></div>')


def korean_html():
    pages = []
    for i, (title, body) in enumerate(SECTIONS, 1):
        paras = "".join(f"<p>{body}</p>" for _ in range(3))
        pages.append(f'<section style="page-break-after:always"><h1>{i}. {title}</h1>{paras}</section>')
    return ('<html><head><meta charset="utf-8"><style>body{font-family:"Malgun Gothic",sans-serif;font-size:14px;'
            'line-height:1.7} h1{font-size:22px}</style></head><body>' + "".join(pages) + "</body></html>")


SCAN_HTML = """<html><head><meta charset="utf-8"></head><body style="margin:0">
<div id="out"></div>
<script>
  for (let p = 1; p <= 2; p++) {
    const c = document.createElement('canvas'); c.width = 700; c.height = 900;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 700, 900);
    g.fillStyle = '#222'; g.font = '28px Malgun Gothic';
    for (let i = 0; i < 12; i++) g.fillText('스캔한 문서 ' + p + '쪽 ' + (i + 1) + '번째 줄입니다', 40, 80 + i * 60);
    const img = new Image(); img.src = c.toDataURL('image/png'); img.style.width = '100%';
    img.style.pageBreakAfter = 'always'; img.style.display = 'block';
    document.getElementById('out').append(img);
  }
</script></body></html>"""


def main():
    OUT.mkdir(exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page()
        page.set_content(korean_html())
        page.pdf(path=str(OUT / "korean_sample.pdf"), format="A4", display_header_footer=True,
                 header_template="<span></span>", footer_template=FOOTER,
                 margin={"top": "60px", "bottom": "60px", "left": "50px", "right": "50px"})
        page.set_content(SCAN_HTML)
        page.wait_for_timeout(300)
        page.pdf(path=str(OUT / "scanned_like.pdf"), format="A4")
        browser.close()
    for f in sorted(OUT.glob("*.pdf")):
        print(f.name, f.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
