# 인공지능활용실습 과제

2026년 2학기 인공지능활용실습 과제 모음입니다. 과제마다 하위 폴더로 나뉘어 있고, 폴더마다 자세한 사용 설명서(README)가 있습니다.

## 온라인으로 바로 해 보기 (설치 없음)

**과제 모음 페이지: https://wonsang03.github.io/ai-practice-assignments/**

| 과제 | 바로 실행 | 비고 |
| --- | --- | --- |
| Study-01 손글씨 숫자 인식 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-01/browser_version/) | 학습한 CNN이 브라우저 안에서 동작 (그림은 전송되지 않음) |
| Study-02 할 일 관리 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-02/) | 기록은 내 브라우저에만 저장 |
| Study-03 정보처리기사 퀴즈 | [열기](https://wonsang03.github.io/ai-practice-assignments/Study-03/) | 선생님 모드 예시: [보고서](https://wonsang03.github.io/ai-practice-assignments/Study-03/teacher_report.html) (시연용 가상 데이터) |
| Study-04 냉장고를 부탁해 | 과제 모음 페이지의 카드 | API 키가 필요해 Streamlit Community Cloud에 따로 배포, 접속 비밀번호 필요 ([배포 방법](Study-04/README.md#6-인터넷에-올리기-streamlit-community-cloud)) |

GitHub Pages는 `main` 브랜치의 저장소 맨 위(`/`)를 그대로 보여 줍니다. 첫 화면은 [`index.html`](index.html)입니다.

## 과제 목록

| 폴더 | 내용 |
| --- | --- |
| [`Study-01/`](Study-01/) | 03. 손글씨 인식 프로그램 (MNIST, 데스크톱 + 웹 + 브라우저) |
| [`Study-02/`](Study-02/) | 04. 개인용 할 일 관리 애플리케이션 (순수 HTML·CSS·JS) |
| [`Study-03/`](Study-03/) | 07~09. 정보처리기사 퀴즈 게임 (할루시네이션 검증 가이드라인, 스피드 모드·힌트, 통계·프로필, 커스텀 명령어·선생님 모드) |
| [`Study-04/`](Study-04/) | 11~12. 냉장고를 부탁해 — BAZE API 게이트웨이로 냉장고 사진 재료 인식 + 레시피 추천 (Streamlit, 1·2단계 구현 · 3단계 PRD) |

## 내 PC에서 실행하기

| 과제 | 준비 | 실행 방법 | 자세한 설명 |
| --- | --- | --- | --- |
| Study-01 손글씨 인식 | 파이썬 (브라우저 버전은 필요 없음) | `run_desktop.bat` 또는 `run_web.bat` 더블 클릭 (처음 한 번은 학습 때문에 몇 분 걸림). 브라우저 버전은 `browser_version/index.html` 더블 클릭 | [Study-01/README.md](Study-01/README.md) |
| Study-02 할 일 관리 | 없음 | `index.html` 더블 클릭 | [Study-02/README.md](Study-02/README.md) |
| Study-03 퀴즈 게임 | 없음 | `index.html` 더블 클릭 | [Study-03/README.md](Study-03/README.md) |
| Study-04 냉장고를 부탁해 | 파이썬 + BAZE API 키 | `pip install -r requirements.txt` 한 번 → `.env`에 키 입력 → `run.bat` 더블 클릭 | [Study-04/README.md](Study-04/README.md) |

- Study-04의 API 키는 `Study-04/.env`(내 PC) 또는 Streamlit Cloud의 Secrets(온라인)에만 넣습니다. `.env`는 `.gitignore`에 들어 있어 GitHub에 올라가지 않습니다.
- 테스트는 폴더마다 있습니다: Study-01 `python browser_version/check_parity.py`, Study-03 `node tests/run.js`, Study-04 `python -m unittest discover -s tests -v`.
