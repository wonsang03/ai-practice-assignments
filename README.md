# 인공지능활용실습 과제

2026년 2학기 인공지능활용실습 과제 모음입니다. 과제마다 하위 폴더로 나뉘어 있고, 폴더마다 자세한 사용 설명서(README)가 있습니다.

## 프로젝트: 방로그 스캔 — 휴대폰 사진으로 방 배치도·촬영 자리·3D

휴대폰을 가로로 들고 안내대로 사진 12~16장을 찍으면, 내 PC가 방을 3D(VGGT-1B)로 세워 위에서 본 배치도와 가구를 뽑고, 방이 빠짐없이 담기는 촬영 자리(핀)와 3D를 보여 줍니다.

![사용법 영상 — 공간 고르기 → 안내 따라 사진 14장 → PC가 배치도 만들기 → 촬영 핀 → 3D (합성 방, 빨리 감기)](Project/docs/demo/demo.gif)

| | |
| --- | --- |
| **시작하기(실행 사이트)** | **https://wonsang03.github.io/ai-practice-assignments/Project/** — 내려받기 → `start.bat` → 내 PC 서버가 켜지면 바로 '앱 열기'·휴대폰 QR |
| **잘 되는지 확인** | `Project/check.bat` 더블 클릭 → 설치·GPU·모델·서버를 보고 예시 사진 14장을 실제로 처리해 정답과 비교 → **PASS / FAIL** (휴대폰·방 사진 없이 약 1분). 또는 앱의 **예시로 해 보기 → 사진 14장으로 3D** · [잘 안 될 때](Project/README.md#잘-안-될-때) |
| **영상·결과 한눈에** | https://wonsang03.github.io/ai-practice-assignments/Project/docs/demo/ (전체 영상 재생, 단계별 화면, 정답과 겹쳐 본 그림, 결과 표) · [mp4 받기](Project/docs/demo/demo.mp4) · [단계별 화면](Project/docs/demo/steps/) |
| 정확도 | 정답이 있는 28세트 — 실제 방 14세트 방 윤곽 IoU **0.76**(가구 43% 찾음), 합성 방 14세트 **0.87**(89%) |
| 설치 없이 둘러보기 | [예시 방 열기](https://wonsang03.github.io/ai-practice-assignments/Project/web/) (합성 방으로 배치도 보정·핀·3D, 360° 촬영) |
| 설명서 | [Project/README.md](Project/README.md) |
| AI 협업 기록 | [Project/docs/AI_COLLAB_LOG.md](Project/docs/AI_COLLAB_LOG.md) — 텀프로젝트 제출용. 프롬프트 29개(정형화) → AI 응답 → 적용 커밋 → 내 판단을 시간순으로, 커밋 기록과 프롬프트 연결(360° 방식 실패와 원인 분석, 엔진 4개 비교, 설치 시험 실패와 수정 포함) |

<img src="Project/docs/demo/results_plans.png" alt="정답(회색 점선)과 앱이 뽑은 방 윤곽(파랑)·가구(주황)를 겹친 그림 8개 — 합성 4곳, 실제 방 4곳" width="100%">

## 온라인으로 바로 해 보기 (설치 없음)

**과제 모음 페이지: https://wonsang03.github.io/ai-practice-assignments/**

| 과제 | 바로 실행 | 비고 |
| --- | --- | --- |
| Web-01 브라우저 시작 페이지 | [열기](https://wonsang03.github.io/ai-practice-assignments/Web-01/) | 시계·검색·바로가기·날씨(Open-Meteo)·기술 뉴스·할 일. 키 없이 동작, 브라우저 시작 페이지로 설정 가능 |
| Web-02 마케터 포트폴리오 | [열기](https://wonsang03.github.io/ai-practice-assignments/Web-02/) | PRD대로 만든 예시 인물 포트폴리오(가상 데이터). STARL 케이스 상세, 이력서 PDF |
| Study-01 손글씨 숫자 인식 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-01/browser_version/) | 학습한 CNN이 브라우저 안에서 동작 (그림은 전송되지 않음) |
| Study-02 할 일 관리 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-02/) · [데스크톱 화면](https://wonsang03.github.io/ai-practice-assignments/Study-02/web_version/) | 기록은 내 브라우저에만 저장. 입력하면 업무·개인·공부를 자동 추천 |
| Study-03 정보처리기사 퀴즈 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-03/) | 선생님 모드 예시: [보고서](https://wonsang03.github.io/ai-practice-assignments/Study-03/teacher_report.html) (시연용 가상 데이터) |
| Study-04 냉장고를 부탁해 | 과제 모음 페이지의 카드 | API 키가 필요해 Streamlit Community Cloud에 따로 배포, 접속 비밀번호 필요 ([배포 방법](Study-04/README.md#6-인터넷에-올리기-streamlit-community-cloud)) |
| Study-05 AI 공감 다이어리 · PDF 요약 | 내려받아 실행 | API 키를 서버에만 두려고 내 PC의 작은 서버(`run.bat`)로 엽니다 |
| Study-06 쇼핑 리스트 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-06/shopping-list.html) | 기록은 내 브라우저에만 저장. MCP 설정은 내려받아서 |
| Project 방로그 스캔 | [시작하기](https://wonsang03.github.io/ai-practice-assignments/Project/) · [예시 방](https://wonsang03.github.io/ai-practice-assignments/Project/web/) | 사진 여러 장 3D는 NVIDIA GPU가 있는 내 PC에서 `start.bat`을 켜야 함(시작하기 페이지가 안내·연결). 예시 방·360°는 설치 없이 |

GitHub Pages는 `main` 브랜치의 저장소 맨 위(`/`)를 그대로 보여 줍니다. 첫 화면은 [`index.html`](index.html)입니다.

## 과제 목록 (강의 순서)

| 폴더 | 내용 |
| --- | --- |
| [`Web-01/`](Web-01/) | 01. AI 어시스턴트 — 브라우저 시작 페이지(시계·검색·날씨·기술 뉴스·할 일, 포스트잇 카드) |
| [`Web-02/`](Web-02/) | 02. 프롬프트 활용 — [PRD](Web-02/PRD.md)로 만든 마케터 포트폴리오(Hero 지표 차트, STARL 케이스, 이력서 PDF, GA4는 측정 ID를 넣었을 때만 켜짐) |
| [`Study-01/`](Study-01/) | 03. 손글씨 인식 프로그램 (MNIST, 데스크톱 + 웹 + 브라우저) |
| [`Study-02/`](Study-02/) | 04~06. 개인용 할 일 관리 애플리케이션 (순수 HTML·CSS·JS) — 05 키워드 자동 분류, 06 데스크톱 화면(`web_version`)·[작업 기록](Study-02/docs/작업-기록.md) |
| [`Study-03/`](Study-03/) | 07~09. 정보처리기사 퀴즈 게임 (할루시네이션 검증 가이드라인, 스피드 모드·힌트, 통계·프로필, 커스텀 명령어·선생님 모드) |
| [`Obsidian/`](Obsidian/) | 10. 클로디언 활용 — 옵시디언 볼트(강의 노트 16개, 텀프로젝트 공고 분석·주제 선정·5분 발표 슬라이드 내용·진행 기록). 옵시디언에서 폴더째 열기 |
| [`Study-04/`](Study-04/) | 11~13. 냉장고를 부탁해 — BAZE API 게이트웨이로 냉장고 사진 재료 인식 + 레시피 추천 (Streamlit). 3단계: 체험하기·회원가입, 레시피 저장·"만들어 봤어요", 대시보드, 프로필. 13강: 서브에이전트 3개(코드 리뷰 → 최적화 → UX)로 고친 기록([docs/agents](Study-04/docs/agents/)), `backup.py` |
| [`Study-05/`](Study-05/) | 14. AI 에이전트 팀(기획·백엔드·프런트엔드·AI 연동·QA 서브에이전트 5개) — AI 공감 다이어리(감정 분석·공감 메시지·기분 그래프) + PDF 요약 AI(긴 문서는 나눠 요약 후 합치기). [역할별 작업 기록](Study-05/docs/agent-log.md) |
| [`Study-06/`](Study-06/) | 15~16. MCP 연동(노션·Sequential Thinking·Context7·Playwright·GitHub) + 쇼핑 리스트 앱과 자동 테스트. 강의의 별도 저장소(`shopping-list-app`) 대신 이 폴더에 정리 |
| [`Project/`](Project/) | 방로그 스캔 — 휴대폰 사진 여러 장 → 3D(VGGT-1B) → 배치도·가구 → 촬영 핀 → 3D (웹앱 + PC 서버, 360° 방식 포함) |

## 내 PC에서 실행하기

| 과제 | 준비 | 실행 방법 | 자세한 설명 |
| --- | --- | --- | --- |
| Web-01 시작 페이지 | 없음 | `index.html` 더블 클릭(날씨·뉴스는 인터넷 필요) | [Web-01/README.md](Web-01/README.md) |
| Web-02 포트폴리오 | 없음 | `index.html` 더블 클릭. 내 내용으로 바꾸려면 `js/content.js`만 고치기 | [Web-02/README.md](Web-02/README.md) |
| Study-01 손글씨 인식 | 파이썬 (브라우저 버전은 필요 없음) | `run_desktop.bat` 또는 `run_web.bat` 더블 클릭 (처음 한 번은 학습 때문에 몇 분 걸림). 브라우저 버전은 `browser_version/index.html` 더블 클릭 | [Study-01/README.md](Study-01/README.md) |
| Study-02 할 일 관리 | 없음 | `index.html` 더블 클릭 | [Study-02/README.md](Study-02/README.md) |
| Study-03 퀴즈 게임 | 없음 | `index.html` 더블 클릭 | [Study-03/README.md](Study-03/README.md) |
| Study-04 냉장고를 부탁해 | 파이썬 + BAZE API 키 | `pip install -r requirements.txt` 한 번 → `.env`에 키 입력 → `run.bat` 더블 클릭 | [Study-04/README.md](Study-04/README.md) |
| Study-05 다이어리 · PDF 요약 | 파이썬 3.10 이상 + BAZE API 키 (설치할 패키지 없음) | `.env.example`을 `.env`로 복사해 키 입력 → `run.bat`(다이어리) 또는 `run_pdf.bat`(PDF 요약) 더블 클릭 | [Study-05/README.md](Study-05/README.md) |
| Study-06 MCP · 쇼핑 리스트 | 앱은 없음. MCP는 Node.js·Claude Code + 토큰 | 앱: `shopping-list.html` 더블 클릭. MCP: `.env.example`을 `.env`로 복사해 토큰 입력 → `start_claude.bat` | [Study-06/README.md](Study-06/README.md) |
| 옵시디언 볼트 | 옵시디언 | 옵시디언에서 **Open folder as vault** → `Obsidian` 폴더. 클로디언은 BRAT으로 설치 | [Obsidian/README.md](Obsidian/README.md) |
| Project 방로그 스캔 | 파이썬 3.10~3.13, NVIDIA GPU 권장, 디스크 약 15 GB | `Project/start.bat` 더블 클릭(처음 한 번 약 10 GB 설치) → `check.bat`으로 PASS 확인 → PC 화면의 QR을 휴대폰으로 | [Project/README.md](Project/README.md) |

- Study-04의 API 키는 `Study-04/.env`(내 PC) 또는 Streamlit Cloud의 Secrets(온라인)에만 넣습니다. `.env`는 `.gitignore`에 들어 있어 GitHub에 올라가지 않습니다.
- Study-05의 키, Study-06의 GitHub 토큰·Context7 키도 각 폴더의 `.env`에만 넣습니다(`.gitignore`로 제외).
- 테스트는 폴더마다 있습니다(각 폴더 안에서 실행).

| 폴더 | 로직 테스트 | 화면 테스트(크롬 + `pip install playwright`) |
| --- | --- | --- |
| Web-01 · Web-02 | `node --test` | `python tests/smoke.py` |
| Study-01 | `python browser_version/check_parity.py` | |
| Study-02 | `node --test` | |
| Study-03 | `node tests/run.js` | |
| Study-04 | `python -m unittest discover -s tests -v` | |
| Study-05 | `node --test "tests/*.test.js"` · `python -m unittest discover -s tests` | `python tests/e2e_playwright.py` |
| Study-06 | `node --test tests/shopping_core.test.js` | `python tests/shopping_list_e2e.py` |
| Project | `node --test tests/*.test.js` · `server`에서 `python -m unittest discover -s tests` | |
