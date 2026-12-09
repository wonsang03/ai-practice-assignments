# MCP 연동하기 · MCP로 완전 자동화 개발 환경

Claude Code에 **MCP 서버 5개**(노션, Sequential Thinking, Context7, Playwright, GitHub)를 붙여 쓰는 실습입니다.
결과물로 **쇼핑 리스트 앱**을 만들고, Playwright로 자동 테스트하고, 리서치 노트를 남겼습니다.

> 인공지능활용실습 — 15. MCP 연동하기 · 16. MCP를 활용한 완전 자동화 개발 환경

| 무엇 | 파일 | 바로 되는지 |
| --- | --- | --- |
| 쇼핑 리스트 앱 | [`shopping-list.html`](shopping-list.html) | 더블 클릭하면 바로 실행 |
| 자동 테스트 | [`tests/`](tests) → 결과 스크린샷 [`.playwright-mcp/shopping-list-test.png`](.playwright-mcp/shopping-list-test.png), 화면 사진 [`docs/`](docs) | 바로 실행 (아래 [테스트](#테스트)) |
| MCP 설정 (프로젝트 범위) | [`.mcp.json`](.mcp.json) + [`start_claude.bat`](start_claude.bat) | 토큰을 넣고 처음 열 때 승인 |
| MCP 설정 (강의 방식, 로컬 범위) | [`setup_mcp.bat`](setup_mcp.bat) / 되돌리기 [`remove_mcp.bat`](remove_mcp.bat) | 직접 실행 |
| 15강 노트 | [`notes/`](notes) | 마크다운으로 저장. 노션 인증 후 올리기 |
| 토큰 견본 | [`.env.example`](.env.example) | `.env`로 복사해 채우기 |

## 쇼핑 리스트 바로 써 보기

`Study-06` 폴더의 **`shopping-list.html`을 더블 클릭**하면 브라우저에서 열립니다. 설치할 것도, 인터넷도 필요 없습니다.

1. **아이템 이름**에 살 것을 적고 **추가**를 누르거나 Enter를 칩니다. `사과 3개`, `우유 2`처럼 적으면 수량까지 알아듣습니다.
   가격·메모·구역은 넓은 화면에서는 바로 아래 칸, 휴대폰에서는 이름 칸 옆 **조절 버튼**을 눌러 엽니다(모두 선택).
2. 적은 것은 **마트 구역**별로 자동으로 나뉘고, 매장을 도는 순서(채소·과일 → 정육·수산 → 유제품·계란 → 베이커리·간식 → 가공식품·양념 → 냉동 → 음료 → 생활용품 → 기타)로 줄을 섭니다.
   구역이 틀렸으면 **수정**에서 바꾸면 다음에 같은 이름을 적을 때 기억합니다.
3. 산 것은 왼쪽 **체크 상자**를 누르면 아래 **담은 것** 묶음으로 내려갑니다(눌러서 펼치면 취소선이 보임). 다시 누르면 살 것으로 돌아옵니다.
4. 잘못 적었으면 **수정**, 필요 없으면 **삭제**. 지운 것은 아래 알림의 **되돌리기** 또는 `Ctrl+Z`로 살립니다.
5. 마트에 도착하면 **장보기 시작**. 줄이 커지고 줄 아무 곳이나 누르면 담기며, 지원하는 브라우저에서는 장보는 동안 화면이 꺼지지 않습니다. **장보기 끝내기** 또는 `Esc`로 나옵니다.
6. 장을 다 봤으면 **구매 완료 정리**로 담은 것을 한 번에 지웁니다(이것도 되돌리기 됨). 정리한 것은 오른쪽 **다시 담기**의 "자주 사는 것·최근 산 것"에 모여 다음에 한 번에 다시 담을 수 있습니다.

그 밖에:

- **가격·예산**: 개당 가격을 적으면 위에 예상 금액과 카트에 담은 금액이 나옵니다. 목록마다 **예산**을 정하면 남은 돈을 보여 주고, 넘으면 빨간색으로 알립니다.
- **여러 목록**: 위 탭의 **새 목록**으로 "마트", "다이소"처럼 따로 만들고, 연필 버튼으로 이름을 바꾸고, 휴지통 버튼으로 지웁니다(되돌리기 됨).
- **여러 개 한 번에 추가**: 메모장·메신저에서 복사한 목록을 붙여 넣으면 줄마다 나눠 넣습니다(`양파 2개 1,500원`처럼 가격도 읽음). 이름 칸에 바로 붙여 넣어도 됩니다.
- **보내기**: **텍스트로 복사**하면 남은 것을 구역별 글로 복사해 메신저에 붙여 넣을 수 있고, 휴대폰처럼 공유 기능이 있는 브라우저에서는 **공유** 버튼도 나옵니다. 이 글을 다시 붙여 넣으면 그대로 목록이 됩니다.

목록은 이 브라우저(localStorage)에 저장돼 새로고침하거나 창을 닫아도 남습니다. 다른 브라우저·시크릿 창에서는 보이지 않습니다.
예전 버전에서 적은 목록(`study06.shoppingList.v1`)은 처음 열 때 새 형식(`study06.shoppingList.v2`)으로 자동으로 옮기고, 예전 값은 지우지 않고 그대로 둡니다.

| 넓은 화면 (예산·구역·다시 담기) | 휴대폰 다크 모드 | 장보기 모드 |
| --- | --- | --- |
| ![넓은 화면: 왼쪽에 입력 칸, 오른쪽에 구역별로 나뉜 목록과 예상 금액·예산](docs/screen-desktop.png) | ![휴대폰 375px 다크 모드: 구역별 목록과 아래에 고정된 입력 줄](docs/screen-mobile-dark.png) | ![장보기 모드: 큰 줄과 남은 개수, 아래 장보기 끝내기 버튼](docs/screen-shopping.png) |

강의 시나리오 테스트 결과(사과·우유·빵을 추가하고 사과를 체크했다가 풀고, 우유와 빵을 지운 화면):

![강의 시나리오 테스트 결과: 사과·우유·빵을 추가하고 사과를 체크했다가 풀고, 우유와 빵을 지운 화면](.playwright-mcp/shopping-list-test.png)

### 강의 예제와 무엇이 다른가

| 기능 | 강의 | 이 앱 |
| --- | --- | --- |
| 추가·삭제·체크(취소선) | 있음 | 있음 (강의 시나리오 그대로 테스트). 체크한 것은 접히는 **담은 것** 묶음으로 내려가 살 것만 남음 |
| 저장 | 새로고침하면 사라짐 | localStorage에 저장, 다른 탭에서 바꿔도 바로 반영, 저장값이 망가져도 앱은 열림(원본은 따로 보관). 예전 형식(v1) 목록은 잃지 않고 새 형식으로 옮김 |
| 매장 구역 | — | 이름을 보고 9개 구역으로 자동 분류(사전은 core 안). 매장을 도는 순서로 정렬하고 구역마다 색 띠. 직접 고친 구역은 기억 |
| 수량·메모 | — | 수량(1~999, −/+ 버튼), 메모(100자). `사과 3개`, `x2`, `두 개`처럼 이름에 적어도 수량으로 읽음 |
| 가격·예산 | — | 개당 가격 → 예상 금액·카트 금액. 목록마다 예산, 넘으면 빨간색 경고. 가격 없는 것은 따로 알려 줌 |
| 다시 담기 | — | 정리한 것을 기록해 "자주 사는 것(2번 이상)·최근 산 것" 버튼으로 한 번에 다시 담기(가격·구역도 기억) |
| 장보기 모드 | — | 큰 줄, 줄 아무 곳이나 눌러 담기, 남은 개수 고정 표시, 화면 켜 두기(Screen Wake Lock, 지원 브라우저만) |
| 여러 목록 | — | 탭으로 만들기·이름 바꾸기·옮겨 가기·지우기(되돌리기 됨), 최대 20개 |
| 여러 개 한 번에 | — | 붙여 넣은 목록을 줄·쉼표로 나눠 추가(`1,500원` 같은 가격, `600g` 같은 용량은 메모로). 한 번에 되돌리기 |
| 보내기 | — | 남은 것을 구역별 글로 복사, 공유 기능이 있으면 **공유** 버튼. 이 글을 다시 붙여 넣으면 같은 목록이 됨 |
| 수정 | — | 이름·수량·가격·메모·구역 수정. Enter 저장, Esc 취소. 다른 항목과 같은 이름이면 막음 |
| 다 산 것 정리 | — | **구매 완료 정리** 한 번에 지우기(다시 담기 기록에 남음) |
| 실수 되돌리기 | — | 삭제·정리·목록 지우기·여러 개 추가 후 **되돌리기** 버튼, `Ctrl+Z`(최근 30번까지). 원래 자리로 돌아감 |
| 빈 입력 | 빈 줄이 추가되기도 함 | 공백만 입력하면 추가하지 않고 안내 |
| 중복 | 같은 줄이 또 생김 | 같은 이름(대소문자·띄어쓰기 무시)이면 수량을 더함. 이미 산 것이면 다시 살 것으로 옮김 |
| 남은 개수 | — | 큰 숫자로 "N개 남음" + 구역 색으로 나뉜 진행 막대 |
| 화면 | — | 넓은 화면은 두 칸, 휴대폰은 한 칸 + 아래 고정 입력 줄. 다크 모드 자동, 375px 휴대폰 폭, 키보드만으로 모든 기능(`/`로 이름 칸), 화면 낭독기 안내, 인쇄용 화면 |
| 안전 | — | 입력을 HTML로 해석하지 않음(`textContent`만 사용). 외부 글꼴·CDN 없이 파일 하나 |

## MCP 한눈에 보기

**MCP(Model Context Protocol)** 는 AI 앱(클라이언트)이 바깥 도구·데이터(서버)를 같은 방식으로 쓰게 해 주는 약속입니다. USB처럼 한 번 꽂으면 Claude Code가 그 서버의 도구를 직접 부릅니다.

| 개념 | 뜻 | 이 폴더의 예 |
| --- | --- | --- |
| 클라이언트 - 서버 | Claude Code가 클라이언트, 노션·GitHub 연결 프로그램이 서버. 서버가 "도구"(예: 페이지 만들기)를 내놓고 Claude가 필요할 때 부른다 | Claude Code ↔ 서버 5개 |
| 로컬 서버 (stdio) | 내 PC에서 프로그램을 띄워 표준 입출력으로 대화. `npx`로 내려받아 실행 | sequential-thinking, playwright |
| 원격 서버 (HTTP) | 인터넷 주소로 접속. 설치가 필요 없음 | notion, context7, github |
| 인증 | 원격 서버가 "누구인지" 확인하는 방법 | 노션: 브라우저 로그인(OAuth) / Context7: API 키 / GitHub: 개인 액세스 토큰(PAT) |
| 범위 `-s local` | 나만, 이 프로젝트에서만 (기본값). `~/.claude.json`에 저장 | `setup_mcp.bat` |
| 범위 `-s project` | 팀과 공유. 프로젝트의 `.mcp.json`에 저장(저장소에 올라감) | [`.mcp.json`](.mcp.json) |
| 범위 `-s user` | 나만, 모든 프로젝트에서 | (이 실습에서는 안 씀) |
| 이중 하이픈 `--` | `claude mcp add`의 옵션과 "서버를 실행할 명령"을 나누는 표시. `--` 뒤는 그대로 서버 명령이 된다 | `claude mcp add playwright -s local -- cmd /c npx -y @playwright/mcp@latest` |
| `cmd /c` (Windows) | Windows에서 `npx`는 `npx.cmd`라는 배치 파일이라, `cmd /c`로 감싸 실행해야 안정적이다 | stdio 서버 2개 |

같은 이름의 서버가 여러 범위에 있으면 **local → project → user** 순으로 앞의 것 하나만 씁니다([문서](https://code.claude.com/docs/en/mcp)).

## 이 폴더의 MCP 서버 5개

| 이름 | 종류 | 인증 | 하는 일 | 설정 근거 (2026-12-08 확인) |
| --- | --- | --- | --- | --- |
| `notion` | 원격 HTTP `https://mcp.notion.com/mcp` | 노션 계정 OAuth (`/mcp`에서 로그인) | 노션 페이지 검색·만들기·고치기 | [Claude Code MCP 문서](https://code.claude.com/docs/en/mcp)의 예시, [노션 MCP 문서](https://developers.notion.com/docs/get-started-with-mcp) |
| `sequential-thinking` | 로컬 stdio `@modelcontextprotocol/server-sequential-thinking` | 없음 | 생각을 단계로 나누고 고쳐 가며 추론 (`sequentialthinking` 도구 1개) | [서버 README](https://github.com/modelcontextprotocol/servers/tree/main/src/sequentialthinking) (Claude Code 명령은 README에 없어 강의 명령을 따름) |
| `context7` | 원격 HTTP `https://mcp.context7.com/mcp` | API 키(선택) `Authorization: Bearer 키` | 라이브러리 최신 문서 찾아 주기 (`resolve-library-id`, `query-docs`) | [Context7 클라이언트별 설치](https://context7.com/docs/resources/all-clients), [README](https://github.com/upstash/context7) |
| `playwright` | 로컬 stdio `@playwright/mcp` | 없음 | 브라우저 열기·클릭·입력·스크린샷 | [Playwright MCP README](https://github.com/microsoft/playwright-mcp), [옵션](https://playwright.dev/mcp/configuration/options) |
| `github` | 원격 HTTP `https://api.githubcopilot.com/mcp/` | GitHub PAT `Authorization: Bearer 토큰` | 저장소·파일·이슈·PR 다루기 | [Claude Code MCP 문서](https://code.claude.com/docs/en/mcp)의 예시, [GitHub MCP 설치 안내](https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-claude.md) |

확인해 둔 사실과 이 폴더에서 정한 것:

- **Context7 헤더**: 강의나 예전 글에는 `CONTEXT7_API_KEY: 키` 헤더가 나오기도 하지만, 지금 Context7 문서의 Claude Code 안내는 `Authorization: Bearer 키`입니다. 키 없이도 동작하고(호출 한도가 낮음), 잘못된 키를 보내면 "Invalid API key"로 실패하는 것을 직접 확인했습니다. 그래서 `.mcp.json`은 `Bearer ${CONTEXT7_API_KEY:-}`로 써서 키가 없으면 빈 값이 가게 했습니다.
- **`cmd /c`**: 지금 Claude Code MCP 문서에는 `cmd /c` 안내가 없지만, Context7 문서의 Windows 설정은 `cmd /c npx`를 씁니다. 이 PC(Windows 11, Node 24)에서 `.mcp.json`과 같은 `cmd /c npx -y ...` 명령으로 두 stdio 서버가 실행되고 도구 목록(sequential-thinking 1개, playwright 25개)을 내놓는 것을 확인했습니다.
- **Playwright MCP 기본 동작**: 브라우저 창이 보이는 모드가 기본이고(`--headless`로 숨김), 자동 이름 파일은 실행 폴더의 `.playwright-mcp/`에, 이름을 준 스크린샷은 작업 폴더 기준으로 저장되며, **`file://` 주소 열기는 기본으로 막혀 있습니다**(`--allow-unrestricted-file-access`로 풂). 그래서 아래 Playwright 프롬프트는 로컬 웹 서버로 엽니다.
- **GitHub 주소**: Claude Code 문서는 `https://api.githubcopilot.com/mcp/`(끝에 `/`), GitHub 안내는 `.../mcp`로 적습니다. 이 폴더는 Claude Code 문서를 따랐습니다.

## 설치·인증 순서 (처음 하는 분)

### 0. 준비물

- **Claude Code**: 명령 프롬프트에서 `claude --version`이 나오면 됩니다. 오래됐으면 `claude update`.
- **Node.js 20 이상**: `node --version`. Playwright MCP가 Node 20 이상을 요구합니다. `npx`가 같이 깔립니다.
- **크롬**: Playwright MCP가 기본으로 크롬을 씁니다.

### 1. 토큰 준비 (`.env`)

1. `.env.example`을 복사해 이름을 **`.env`** 로 바꿉니다(`.env`는 `.gitignore`에 있어 저장소에 올라가지 않습니다).
2. 메모장으로 열어 `=` 뒤에 값을 붙여 씁니다. 띄어쓰기·따옴표 없이 `GITHUB_PAT=ghp_...` 처럼 한 줄씩.

**GitHub 토큰(PAT) 만들기** — GitHub MCP에만 필요합니다.

1. GitHub → 오른쪽 위 프로필 → **Settings** → 맨 아래 **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)**.
2. Note에 `Claude Code MCP`, Expiration은 30일처럼 짧게.
3. 범위(scopes)는 강의대로 **`repo`, `user`, `project`** 를 체크합니다. GitHub 안내의 문제 해결 항목은 최소한 `repo`가 있어야 한다고 적고 있습니다.
4. **Generate token** → 나온 `ghp_...` 값을 바로 `.env`의 `GITHUB_PAT=` 뒤에 붙입니다(다시 볼 수 없음).
- fine-grained 토큰을 쓰려면 기능별로 필요한 권한을 GitHub의 [권한 표](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)에서 확인하세요(이 문서에서는 직접 확인하지 못했습니다).

**Context7 API 키** — 선택입니다. [context7.com/dashboard](https://context7.com/dashboard)에서 무료로 받고(`ctx7sk`로 시작), `.env`의 `CONTEXT7_API_KEY=` 뒤에 붙입니다. 비워 두면 키 없이 동작합니다.

### 2-A. 강의 방식: `setup_mcp.bat` (로컬 범위)

강의의 `claude mcp add` 명령을 그대로 실행합니다. `Study-06` 폴더의 **`setup_mcp.bat`을 더블 클릭**하세요.

- `.env`의 토큰을 읽어 서버 5개를 `-s local`로 등록하고(같은 이름이 있으면 지우고 다시 등록), 마지막에 `claude mcp list`로 연결 상태를 보여 줍니다.
- 토큰은 화면에 찍히지 않습니다. 단, 로컬 범위 설정은 사용자 폴더의 `~/.claude.json`에 **평문으로** 저장됩니다(저장소에는 안 올라감).
- `GITHUB_PAT`가 없으면 github만 건너뜁니다. 토큰을 넣은 뒤 다시 실행하면 됩니다.
- 실행되는 명령(강의와 같음, 토큰 부분만 `.env` 값으로 바뀜):

```
claude mcp add --transport http notion https://mcp.notion.com/mcp -s local
claude mcp add sequential-thinking -s local -- cmd /c npx -y @modelcontextprotocol/server-sequential-thinking@latest
claude mcp add --transport http context7 https://mcp.context7.com/mcp -s local --header "Authorization: Bearer <CONTEXT7_API_KEY>"
claude mcp add playwright -s local -- cmd /c npx -y @playwright/mcp@latest
claude mcp add --transport http github https://api.githubcopilot.com/mcp/ -s local -H "Authorization: Bearer <GITHUB_PAT>"
claude mcp list
```

> **주의 — 이 저장소에서는 로컬 범위가 저장소 전체에 걸립니다.** `Study-06`은 깃 저장소(`Study-01`) 안에 있어서, `Study-06`에서 등록해도 로컬 범위는 **저장소 맨 위 폴더** 기준으로 저장됩니다(Claude Code 2.1.321에서 임시 설정 폴더로 직접 확인). 그러면 `Project` 같은 다른 폴더에서 `claude`를 열어도 서버 5개가 같이 뜹니다. 실습이 끝나면 **`remove_mcp.bat`** 으로 지우세요. `Study-06`에서만 쓰고 싶으면 아래 2-B 방식이 맞습니다.

### 2-B. 폴더 방식: `start_claude.bat` (프로젝트 범위 `.mcp.json`)

이 폴더에는 이미 [`.mcp.json`](.mcp.json)이 있어서, `Study-06`에서 Claude Code를 열면 서버 5개를 쓸 수 있습니다. 토큰 자리는 `${GITHUB_PAT}`, `${CONTEXT7_API_KEY:-}` 처럼 **환경 변수**로 적혀 있어 파일을 올려도 안전합니다.

1. **`start_claude.bat`을 더블 클릭**합니다. `.env`를 읽어 환경 변수로 올린 뒤(값은 화면에 안 나옴) 이 폴더에서 `claude`를 엽니다. Claude Code는 `.env`를 스스로 읽지 않기 때문에 이 파일로 엽니다.
2. 처음 열면 "이 폴더의 `.mcp.json`에 있는 서버를 쓸지" 묻습니다. 목록을 확인하고 승인합니다. 고른 것을 되돌리려면 `claude mcp reset-project-choices`.
3. 2-A를 이미 했다면 같은 이름은 로컬 범위가 우선이라 그쪽 설정이 쓰입니다.

### 3. 노션 인증

1. Claude Code 안에서 **`/mcp`** 를 입력합니다.
2. 목록에서 **notion**을 고르고 **Authenticate**를 누르면 브라우저에 노션 로그인 화면이 뜹니다.
3. 쓸 **워크스페이스**를 고르고 허용합니다. 브라우저가 안 열리면 화면에 나온 주소를 복사해 직접 엽니다.
4. 다시 `/mcp`에서 notion이 연결됨으로 바뀌면 끝입니다. 끊으려면 같은 메뉴의 **Clear authentication**.

### 4. 확인

- 명령 프롬프트에서 `claude mcp list` — 서버마다 연결 상태가 나옵니다. 처음에는 `npx`가 패키지를 내려받느라 30초쯤 걸릴 수 있습니다.
  프로젝트 범위 서버를 아직 승인하지 않았으면 `⏸ Pending approval`로 나옵니다(그때는 `claude`를 열어 승인).
- Claude Code 안에서 `/mcp` — 연결 상태, 인증, 도구 목록을 봅니다.
- `claude mcp get github`은 **토큰을 화면에 그대로 보여 주므로** 화면 녹화·캡처 중에는 쓰지 마세요.

### 5. 정리

- 로컬 범위로 등록한 것 지우기: **`remove_mcp.bat`** (노션 로그인, `.mcp.json`은 그대로)
- 토큰을 다 썼으면 GitHub에서 토큰을 **Delete**하고 `.env`를 지웁니다.

## 테스트

| 테스트 | 명령 (`Study-06` 폴더에서) | 결과 (2026-12-09) |
| --- | --- | --- |
| 로직 단위 테스트 | `node --test tests/shopping_core.test.js` | 34개 통과 (이전 14개) |
| 화면 테스트(Playwright, 파이썬) | `python tests/shopping_list_e2e.py` | 98개 통과 (이전 31개), 강의 시나리오 스크린샷 생성 |
| 화면 테스트 + README 화면 사진 | `python tests/shopping_list_e2e.py --shots-dir docs` | 101개 통과, `docs/`에 화면 3장 저장 |

- 화면 테스트 준비: `pip install playwright` 한 번. PC에 설치된 크롬을 쓰므로 `playwright install`은 필요 없습니다. 창 없이(headless) 돌고 끝나면 브라우저를 닫습니다. 움직이는 모습을 보려면 `--headed`.
- 화면 테스트 내용
  1. **강의 시나리오**: 사과·우유·빵 추가 → 사과 체크(담은 것으로 내려가고 취소선 확인)·해제 → 우유·빵 삭제 → `.playwright-mcp/shopping-list-test.png` 저장
  2. **기본 기능**: 새로고침 후 유지, 되돌리기(버튼·`Ctrl+Z`), 빈 입력, 중복(수량 합침), Enter로 추가, 수정·같은 이름 막기·Esc 취소, 구매 완료 정리와 되돌리기, 다른 탭 동기화
  3. **새 기능**: 구역 자동 분류·도는 순서·고친 구역 기억, 가격·예상 금액·예산 초과, 다시 담기 버튼, 장보기 모드(줄 높이, 줄 눌러 담기, Esc), 여러 목록(만들기·이름 바꾸기·지우기와 되돌리기), 여러 개 한 번에 추가·붙여 넣기·텍스트 복사, 키보드만으로 쓰기
  4. **저장**: 예전 형식(v1) 목록을 잃지 않고 옮기는지, 망가진 저장값에도 열리는지
  5. **375px 휴대폰 + 다크 모드**: 아래 고정 입력 줄이 마지막 내용을 가리지 않는지, 긴 이름·메모에도 가로 넘침 없음, 어두운 배경, 버튼·입력 크기 24px 이상, 장보기 모드, 자바스크립트 오류 없음
- `--shots-dir docs`를 주면 미리 정한 예시 목록으로 README의 화면 3장(넓은 화면, 휴대폰 다크, 장보기 모드)을 다시 찍습니다. 앱 모양을 바꾼 뒤 함께 갱신하세요.
- 단위 테스트는 `shopping-list.html` 안의 `// ==== core:start ====` ~ `// ==== core:end ====` 구간(목록 로직)만 잘라 node로 실행합니다. 앱을 파일 하나로 두면서도 로직을 검사하기 위해서입니다. 구역 분류, 수량·가격 읽기, 붙여 넣기 나누기, 예산 계산, 여러 목록, v1 옮기기를 검사하고, `innerHTML`을 쓰지 않는지, 모듈·외부 파일·외부 글꼴을 쓰지 않는지도 검사합니다.

### Playwright MCP로 같은 테스트 시키기 (16강)

Playwright MCP를 등록하고 `Study-06`에서 Claude Code를 연 뒤 아래를 붙여 넣으세요. Playwright MCP는 기본 설정에서 `file://` 주소를 막으므로 로컬 웹 서버로 엽니다.

```
shopping-list.html을 Playwright MCP로 테스트해 줘.
1. 이 폴더를 로컬 웹 서버로 백그라운드에서 띄워 줘: python -m http.server 8806 --bind 127.0.0.1
2. 브라우저로 http://127.0.0.1:8806/shopping-list.html 을 열어. 목록에 예전 항목이 남아 있으면 먼저 모두 삭제해.
3. '사과', '우유', '빵'을 차례로 추가해.
4. '사과'를 체크하고, 아래 '담은 것' 묶음을 펼쳐서 취소선이 생겼는지 확인해. 다시 체크를 풀어 취소선이 사라지는지도 확인해.
5. '우유'와 '빵'을 삭제해.
6. 화면을 .playwright-mcp/shopping-list-test.png 로 저장해.
7. 끝나면 브라우저를 닫고 웹 서버도 꺼 줘. 단계마다 통과/실패를 표로 알려 줘.
```

- 스크린샷은 작업 폴더 기준이라 `Study-06/.playwright-mcp/shopping-list-test.png`에 저장됩니다(파이썬 테스트가 만든 것을 덮어씀).
- Playwright MCP는 기본으로 브라우저 프로필을 디스크에 남겨서, 같은 주소의 localStorage(이전 목록)가 다음 실행에도 남습니다. 2번의 "먼저 모두 삭제"가 그 때문입니다. 매번 새 프로필을 쓰려면 `.mcp.json`의 playwright `args` 끝에 `"--isolated"`를 더합니다.
- 브라우저 창이 PC를 무겁게 하면 `args` 끝에 `"--headless"`를 더합니다.

## 15강 실습 프롬프트

노션 인증을 마친 뒤 `Study-06`에서 Claude Code에 붙여 넣습니다.

**① 클로드 코드 업데이트 요약 → 노션 저장**

```
클로드 코드의 업데이트, 변경 사항을 검색하고 요약해 줘. 그 결과를 노션 MCP를 이용해 노션에 저장해 줘.
출처 링크와 확인한 날짜를 꼭 넣고, 확인하지 못한 내용은 쓰지 마.
```

**② 일반 추론 vs 순차적 추론 비교**

```
웹 포트폴리오 방문자의 체류 시간을 두 배로 늘리는 방법을 정리해서 노션에 '체류 시간 늘리기' 페이지로 저장해 줘.
```

```
sequential thinking MCP를 사용해서, 웹 포트폴리오 방문자의 체류 시간을 두 배로 늘리는 방법을
목표 → 현재 상태 → 원인 → 실행 방법 → 로드맵 → 측정 지표 → 리스크 대응 순서로 단계별로 구상해 줘.
결과는 노션에 '체류 시간 늘리기-체계적인 구상' 페이지로 저장해 줘.
```

**이번에 남긴 노트** (노션 인증 전이라 마크다운으로 저장)

| 노트 | 내용 |
| --- | --- |
| [클로드-코드-업데이트-요약.md](notes/클로드-코드-업데이트-요약.md) | 2.1.331~2.1.339(11/23~12/7) 변경 사항. 공식 변경 기록과 npm 공개 날짜로 확인, 출처·확인 날짜 포함 |
| [체류-시간-늘리기.md](notes/체류-시간-늘리기.md) | 일반 방식: 바로 떠오르는 방법 10가지 |
| [체류-시간-늘리기-체계적인-구상.md](notes/체류-시간-늘리기-체계적인-구상.md) | 단계별 방식: 지표·기준값 정하기 → 진단 → 가설 → 점수로 우선순위 → 12주 로드맵 → 지표 → 리스크 |

두 문서의 차이: 일반 방식은 빠르고 아이디어가 많지만 "두 배"를 어떻게 잴지, 무엇부터 할지, 무엇이 잘못될 수 있는지가 없습니다. 단계별 방식은 목표를 숫자로 바꾸고, 해결책을 원인 가설에 연결하고, 중간에 "체류 시간만 늘면 성공인가?"라며 앞 단계를 고쳐 연락 클릭 수를 함께 보도록 했습니다.

> 체계적인 구상 문서는 Sequential Thinking MCP를 연결하지 않은 세션에서, 그 방식을 손으로 따라 쓴 것입니다(문서 머리에 밝혀 둠). MCP를 등록한 뒤 위 프롬프트로 다시 만들어 비교해 보세요.

## 노트를 노션에 올리기

노션 인증 후 아래를 붙여 넣으면 `notes/`의 노트 3개가 노션으로 올라갑니다.

```
notes 폴더의 마크다운 3개를 노션 MCP로 노션에 올려 줘.
- 노션에 '바이브 코딩 15강 MCP 실습' 페이지를 만들고, 그 아래 하위 페이지 3개로 넣어.
- 제목: '클로드 코드 업데이트 요약 (2026-12-08)', '체류 시간 늘리기', '체류 시간 늘리기-체계적인 구상'
- 내용은 바꾸지 말고 표, 링크, 출처, 확인 날짜를 그대로 살려.
- 다 올리면 각 페이지 주소를 알려 줘.
```

## Context7 써 보기 (16강)

프롬프트 끝에 `use context7`을 붙이면 Context7이 라이브러리의 최신 문서를 찾아 답에 씁니다.

```
Playwright MCP에서 스크린샷이 저장되는 폴더를 바꾸는 옵션과, file:// 주소를 열 수 있게 하는 옵션을 알려 줘. use context7
```

(이 폴더를 만들 때 같은 내용을 Context7로 찾아 `.playwright-mcp` 기본 폴더와 `file://` 차단 동작을 확인했습니다.)

## GitHub MCP로 올리기 (16강)

강의는 GitHub MCP로 `shopping-list-app` 저장소를 새로 만들어 앱을 올립니다. **이번에는 별도 저장소를 만들지 않기로 했습니다.** 앱은 이 과제 저장소의 `Study-06`에 함께 들어가고, 저장소를 올린 뒤에는 GitHub Pages 주소 `https://wonsang03.github.io/ai-practice-assignments/Study-06/shopping-list.html`에서 열립니다.

나중에 강의처럼 따로 올리고 싶을 때 쓸 프롬프트(토큰 범위 `repo` 필요):

```
GitHub MCP로 내 계정에 'shopping-list-app' 공개 저장소를 만들어 줘. 설명은 '로컬에서 쓰는 장보기 목록 웹 앱'.
그다음 이 폴더의 shopping-list.html을 저장소 맨 위에 올리고, 사용법을 적은 README.md도 만들어서 함께 올려 줘.
저장소를 만들기 전과 파일을 올리기 전에 무엇을 할지 먼저 보여 주고 내 확인을 받아.
다 끝나면 저장소 주소를 알려 줘.
```

저장소를 만들지 않고 GitHub MCP 연결만 확인하는 프롬프트(읽기만 함):

```
GitHub MCP로 wonsang03/ai-practice-assignments 저장소의 최근 커밋 5개와 Study-06 폴더의 파일 목록을 보여 줘. 아무것도 바꾸지 마.
```

## 문제 해결

| 증상 | 원인과 해결 |
| --- | --- |
| 장보기 모드에서 "화면 켜 두기를 지원하지 않아요" / "쓸 수 없어요" | 브라우저가 화면 켜 두기(Screen Wake Lock)를 지원하지 않거나, 절전 모드 등으로 막은 경우입니다. 장보기 모드의 다른 기능은 그대로 쓸 수 있습니다. 다른 앱을 보고 돌아오면 다시 켜려고 시도합니다 |
| **텍스트로 복사**가 "복사하지 못했어요" | 브라우저가 클립보드 쓰기를 막았습니다. 주소창의 권한 설정에서 클립보드를 허용하거나, 다른 브라우저로 열어 보세요 |
| **공유** 버튼이 안 보임 | 브라우저에 공유 기능(`navigator.share`)이 없으면 숨깁니다. **텍스트로 복사**를 쓰면 됩니다 |
| 새 버전으로 열었더니 "예전에 적은 목록 N개를 새 형식으로 옮겼어요" | 예전 버전 목록을 새 형식으로 한 번 옮긴 것입니다. 예전 값(`study06.shoppingList.v1`)은 지우지 않고 남겨 둡니다 |
| `/mcp`나 `claude mcp list`에서 stdio 서버가 `Failed` / `Connection closed` | Windows에서 `npx`를 그대로 쓰면 실행이 안 될 수 있습니다. `cmd /c npx ...`로 등록했는지 `claude mcp get 이름`으로 확인하세요. Node.js 20 이상인지(`node --version`)도 확인합니다. 처음 실행은 내려받기 때문에 느리니 `set MCP_TIMEOUT=60000` 후 `claude`로 시작 시간 제한을 늘려 볼 수 있습니다 |
| Git Bash에서 강의 명령을 쳤더니 `/c`가 `C:/`로 바뀜 | Git Bash가 `/c`를 경로로 바꿉니다. 명령 프롬프트(cmd)나 `setup_mcp.bat`을 쓰세요. Git Bash에서는 앞에 `MSYS_NO_PATHCONV=1`을 붙입니다 |
| `MCP server ... already exists` | 같은 이름이 이미 있습니다. `claude mcp remove 이름 -s local` 후 다시 추가하거나 `setup_mcp.bat`을 다시 실행하세요(자동으로 지우고 등록) |
| 노션 Authenticate 후에도 실패 | 브라우저 로그인 창에서 허용까지 눌렀는지, 고른 워크스페이스의 **멤버**인지 확인하세요(게스트는 연결 불가). `/mcp` → notion → Clear authentication 후 다시 Authenticate |
| github가 `401` / 인증 실패 | 토큰이 만료됐거나 범위가 부족합니다. classic 토큰에 `repo`가 있는지 확인하고, 새 토큰을 `.env`에 넣은 뒤 `setup_mcp.bat`을 다시 실행(2-A)하거나 `start_claude.bat`으로 다시 엽니다(2-B) |
| `.mcp.json` 방식에서 github만 안 됨, 시작할 때 변수 경고 | `GITHUB_PAT` 환경 변수가 없습니다. 그냥 `claude`로 열지 말고 `start_claude.bat`으로 여세요 |
| context7이 `Invalid API key` | 키가 틀렸습니다(`ctx7sk`로 시작해야 함). 키를 지우면 키 없이 동작합니다 |
| 이미 Context7 플러그인이 설치돼 있음 | Claude Code는 같은 주소·명령을 가리키는 플러그인 서버를 중복으로 보고 한 번만 연결합니다(우선순위: local → project → user → 플러그인). 주소가 다르면 둘 다 뜨므로, 하나만 쓰려면 `/plugin`에서 플러그인을 끄거나 `.mcp.json`의 context7을 승인하지 않습니다 |
| `.mcp.json` 서버 승인을 거절했음 | `claude mcp reset-project-choices` 후 다시 `claude`를 열면 다시 묻습니다 |
| Playwright MCP가 `file://`를 못 연다 | 기본 보안 설정입니다. 위 프롬프트처럼 로컬 웹 서버로 열거나, playwright `args`에 `--allow-unrestricted-file-access`를 더합니다 |
| Playwright 스크린샷이 다른 곳에 저장됨 | 이름을 준 파일은 작업 폴더 기준입니다. `Study-06`에서 `claude`를 열었는지 확인하세요 |
| 메모장으로 `.mcp.json`을 고친 뒤 이상함 | 메모장이 파일 앞에 BOM을 붙였을 수 있습니다. Claude Code 2.1.334부터 일부 BOM 문제가 고쳐졌으니 `claude update`, 또는 VS Code로 "UTF-8"(BOM 없음) 저장 |
| `setup_mcp.bat` 글자가 깨짐 | 파일이 UTF-8로 저장돼 있어야 합니다. 직접 고쳤다면 VS Code에서 UTF-8, 줄 끝 CRLF로 저장하세요 |

## 보안 메모

- 토큰은 `.env`에만 둡니다. `.env`는 `.gitignore`에 있고, 저장소에는 빈 견본 `.env.example`만 올라갑니다.
- `.mcp.json`에는 토큰 대신 `${GITHUB_PAT}` 같은 이름만 있습니다. Claude Code는 원격 서버 주소·헤더에서 `ANTHROPIC_API_KEY` 같은 Claude 자격 증명 변수는 일부러 빈 값으로 읽으므로, 토큰은 이처럼 따로 이름을 붙인 변수로 넘깁니다([문서](https://code.claude.com/docs/en/mcp)).
- `start_claude.bat`으로 연 창에서는 Claude가 실행하는 명령도 같은 환경 변수를 봅니다. 믿을 수 없는 스크립트를 그 창에서 실행하지 마세요.
- GitHub MCP는 저장소를 만들고 지울 수 있습니다. 토큰 범위는 필요한 만큼만, 기간은 짧게 정하고, 저장소를 만들거나 올리는 작업은 Claude가 먼저 확인받게 합니다([`CLAUDE.md`](CLAUDE.md)에 적어 둠).

## 파일 구성

```
Study-06/
├─ shopping-list.html          쇼핑 리스트 앱 (파일 하나: 화면 + 스타일 + 로직)
├─ tests/
│  ├─ shopping_core.test.js    로직 단위 테스트 (node --test)
│  └─ shopping_list_e2e.py     화면 테스트 (Playwright, 강의 시나리오 + 추가 검사)
├─ docs/                       README 화면 사진 3장 (e2e --shots-dir docs 로 다시 찍음)
├─ .playwright-mcp/
│  └─ shopping-list-test.png   강의 시나리오 결과 스크린샷 (이 폴더의 다른 출력은 커밋 안 함)
├─ notes/                      15강 노트 (노션에 올릴 원본)
├─ .mcp.json                   프로젝트 범위 MCP 설정 (토큰은 환경 변수)
├─ setup_mcp.bat               강의 방식 로컬 범위 등록 (.env → claude mcp add)
├─ remove_mcp.bat              로컬 범위 등록 지우기
├─ start_claude.bat            .env를 환경 변수로 올리고 claude 열기 (.mcp.json 방식)
├─ .env.example                토큰 견본 → .env로 복사
├─ .gitignore                  .env, Playwright MCP 출력 제외
├─ CLAUDE.md                   Claude Code용 프로젝트 설명·규칙
└─ README.md                   이 문서
```
