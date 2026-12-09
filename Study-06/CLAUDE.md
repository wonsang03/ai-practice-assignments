# Study-06 — MCP 연동하기 · MCP 자동화 개발 환경 (15·16강)

MCP 서버 5개(notion, sequential-thinking, context7, playwright, github)를 Claude Code에 붙여 쓰는 실습 폴더.
결과물: 쇼핑 리스트 앱(`shopping-list.html`), 그 자동 테스트, 리서치 노트(`notes/`).

## 구조

- `.mcp.json` — 프로젝트 범위 MCP 설정. 토큰은 `${GITHUB_PAT}`, `${CONTEXT7_API_KEY:-}` 환경 변수 확장으로만 넣는다.
- `setup_mcp.bat` — 강의 방식(`claude mcp add ... -s local`)으로 등록. `.env`에서 토큰을 읽고 화면에 찍지 않는다. `remove_mcp.bat`이 되돌린다.
  이 폴더는 깃 저장소(Study-01) 안이라 로컬 범위는 **저장소 맨 위 폴더 기준**으로 저장된다(2.1.321에서 확인). 실습 뒤에는 지운다.
- `start_claude.bat` — `.env`를 환경 변수로 올리고 이 폴더에서 `claude`를 연다(`.mcp.json` 방식).
- `shopping-list.html` — 단일 파일 앱. `// ==== core:start ====` ~ `// ==== core:end ====` 구간이 화면과 무관한 로직(`ShoppingCore`)이고, 나머지가 화면 처리. localStorage 키 `study06.shoppingList.v1`.
- `tests/shopping_core.test.js` — core 구간만 잘라 vm으로 실행하는 단위 테스트.
- `tests/shopping_list_e2e.py` — Playwright(파이썬) 화면 테스트. 강의 시나리오 → `.playwright-mcp/shopping-list-test.png`.
- `notes/` — 15강 노트(클로드 코드 업데이트 요약, 체류 시간 두 문서). 노션에 올릴 원본.

## 테스트 (앱을 고친 뒤 반드시)

```
node --test tests/shopping_core.test.js
python tests/shopping_list_e2e.py          # headless. 크롬 + pip install playwright 필요
```

## 규칙

- 토큰(GitHub PAT, Context7 키)은 `.env`에만 둔다. 코드·문서·출력·커밋에 넣지 않는다. 새 설정은 `.env.example`에 빈 값으로 추가.
- `claude mcp get github`은 헤더(토큰)를 그대로 출력하므로 결과를 문서·로그에 붙이지 않는다.
- 앱은 파일 하나로 유지한다: 일반 `<script>`(모듈 금지), 외부 파일·CDN 없음, 더블 클릭(file://)으로 동작.
- 사용자 입력은 `textContent`로만 넣는다(`innerHTML`·`insertAdjacentHTML` 금지 — 단위 테스트가 검사).
- 로직을 바꾸면 core 구간 안에서 순수 함수로 고치고 단위 테스트를 붙인다. 원래 배열을 바꾸지 않는다(불변).
- 다크 모드, 375px 가로 넘침 없음, 키보드로 모든 기능, 버튼에 이름(aria-label) — e2e가 검사한다.
- `.bat` 파일은 CRLF·UTF-8(BOM 없음)로 저장하고 `chcp 65001` 앞에는 한글을 쓰지 않는다. `claude`는 `call claude`로 부른다(npm 설치본 claude.cmd 대비). 괄호 블록 안 `echo`에 `( )`를 쓰지 않는다.

## MCP 사용 규칙

- **GitHub MCP로 저장소를 만들거나, 푸시·이슈·PR처럼 밖에 보이는 작업은 먼저 사용자에게 확인**받는다. 사용자는 별도 저장소(`shopping-list-app`)를 만들지 않기로 했다.
- 노션에 올릴 때는 `notes/`의 내용을 바꾸지 않고, 출처 링크와 확인 날짜를 유지한다.
- 노트에는 웹에서 직접 확인한 내용만 쓰고 출처·확인 날짜를 남긴다. 확인 못 한 것은 쓰지 않거나 "확인 못 함"이라고 적는다.
- Playwright MCP는 기본 설정에서 `file://` 주소를 막는다. 앱을 열 때는 이 폴더를 로컬 웹 서버(예: `python -m http.server 8806 --bind 127.0.0.1`)로 띄우고 끝나면 끈다. 스크린샷은 `.playwright-mcp/`에 저장한다.
- 사용자가 같은 PC로 게임을 하므로 브라우저·서버는 짧게 쓰고 바로 닫는다(가능하면 headless).
