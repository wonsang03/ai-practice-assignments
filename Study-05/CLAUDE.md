# CLAUDE.md — Study-05 (14강: AI 에이전트로 소프트웨어 개발 자동화하기)

이 폴더에서 일하는 Claude Code와 서브에이전트가 지킬 규칙이다.

## 무엇이 있나

- **AI 공감 다이어리** `index.html`: 일기를 쓰면 AI가 감정(이름·이모지·세기)을 읽고 공감 메시지와 작은 제안을 준다. 기록은 브라우저 localStorage에 둔다.
- **PDF 요약 AI** `index_pdf.html`: PDF 글자를 브라우저에서 뽑아(pdf.js) 4가지 방식으로 요약한다. 긴 문서는 조각으로 나눠 요약한 뒤 합친다(map-reduce). 기획서는 `PRD_PDF_Summary_App.md`.
- **로컬 서버** `serve.py`: 파이썬 표준 라이브러리만 쓴다. 화면 파일을 내보내고 `POST /api/chat`을 BAZE 게이트웨이(OpenAI 호환)로 중계한다. API 키는 서버 안에만 있다.
- **AI 개발팀** `.claude/agents/`: product-manager-prd(빨강), backend-developer, frontend-developer, qa-engineer, ai-integration-specialist. 모두 Sonnet, 모든 도구.
- 작업 기록은 `docs/agent-log.md`, 사용 안내는 `README.md`.

## 구조

```
serve.py            로컬 서버(127.0.0.1:8765), /api/health, /api/chat
run.bat, run_pdf.bat 더블 클릭 실행
index.html          다이어리(단일 파일). <script id="diary-core">는 화면과 무관한 로직
index_pdf.html      PDF 요약(단일 파일). <script id="pdf-core">는 화면과 무관한 로직
vendor/pdfjs/       pdf.js 6.5.438(내장, VERSION.txt·LICENSE)
tests/              node 로직 테스트, 서버 unittest, 브라우저 e2e, PDF 픽스처
```

## 실행·테스트 (이 폴더에서)

```
run.bat                                  # 다이어리 (run_pdf.bat 또는 run.bat pdf → PDF 요약)
python -m unittest discover -s tests     # 서버 테스트
node --test "tests/*.test.js"            # 로직 테스트 (node --test tests/ 는 윈도에서 안 됨)
<playwright가 깔린 파이썬> tests/e2e_playwright.py   # 브라우저 e2e(가짜 API, headless)
```

## 꼭 지킬 규칙

1. **API 키**: `.env`에만 둔다(`.gitignore`에 있음). 키 값을 출력·로그·파일·HTML·커밋 메시지에 넣지 않는다. 브라우저 코드는 키를 모른다.
2. **화면에 글 넣기**: 사용자 글과 AI 글은 `textContent`/`createElement`로만 넣는다. `innerHTML`·`insertAdjacentHTML`·`document.write`를 쓰지 않는다. 마크다운도 직접 해석해 DOM으로 만든다.
3. **로직 분리**: 화면과 무관한 로직(프롬프트, 응답 해석, 날짜, 검색, 조각 나누기, 마크다운 해석)은 core 블록의 순수 함수로 두고 `module.exports`로 내보내 테스트한다. 바꾸면 테스트도 같이 고친다.
4. **실패해도 글을 잃지 않는다**: 다이어리는 저장 먼저, 분석은 나중. 실패하면 오류와 [다시 분석] 버튼을 보여 준다. 자동 재시도 루프는 만들지 않는다(크레딧).
5. **화면 품질**: 한국어 문구, 다크 모드, 375px에서 가로 넘침 없음, 키보드로 모두 조작 가능.
6. **위기 표현**: 다이어리는 모델 판단(`crisis`)과 앱의 키워드 검사를 둘 다 쓴다. 안내 번호는 109(자살예방상담전화), 1577-0199(정신건강위기상담전화), 긴급 시 119·112.
7. **서버 보안**: 127.0.0.1에서만 연다. Host·Origin 검사, JSON만 받기, 본문 600KB 제한, CORS 없음. 정해 둔 화면 파일과 `vendor/`만 내보낸다.
8. **PC 자원**: 브라우저 테스트는 headless로 짧게 돌리고 바로 닫는다. 띄운 서버는 확인이 끝나면 끈다. 실제 API 확인은 꼭 필요한 만큼만 한다.

## 모델

기본은 `deepseek-v4.1-flash`이고 `.env`의 `TEXT_MODEL`로 바꾼다. 이 모델은 **추론 모델**이다. 답을 쓰기 전 생각에 쓰는 토큰도 `max_tokens`에 포함되므로 상한을 넉넉히 둔다(다이어리 2,000 / PDF 조각 노트 3,000 / 최종 2,500~5,000). 실제로 쓴 토큰만 과금되니 상한을 높여도 비용은 늘지 않는다.

## 에이전트 팀 작업 순서

1. **product-manager-prd**: 목표, 범위, FR, 완료 기준을 정한다(`PRD_*.md`).
2. **backend-developer**: `serve.py`와 `tests/test_serve.py`를 맡는다.
3. **frontend-developer**: `index*.html` 화면과 core 블록을 맡는다.
4. **ai-integration-specialist**: 프롬프트, 응답 해석, 조각 크기, 토큰·비용을 맡는다.
5. **qa-engineer**: 단위·e2e·실제 API 1회 확인을 하고, 버그를 찾으면 고친 뒤 회귀 테스트를 추가한다.

각 단계에서 한 일과 찾은 문제는 `docs/agent-log.md`에 사실만 적는다.
