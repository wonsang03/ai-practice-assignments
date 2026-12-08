# Project — 방로그 스캔

> Created: 2026-11-27. 방로그(휴먼컴퓨터인터페이스 07)에서 모의로 두었던 **방 스캔 → 도면·가구 → 촬영 핀 → 3D**를 실제로 동작하게 만든 프로젝트.

## 구조

- `index.html`(2026-12-08) — Pages `/Project/` 시작하기 페이지. 127.0.0.1:5005 `/api/health`로 내 PC 서버를 확인해 앱 열기·QR로 잇는다. `docs/demo/` — 사용 영상·단계 화면·결과 페이지(`tools/record_demo.py`, `tools/scan_report.py`가 만듦).
- `docs/DESIGN.md` — **모든 모듈이 따르는 약속**(파노라마·세계 좌표, 방 데이터 `banglog-room` v1, 핀 형식, 촬영 카메라 규칙, AI API). 좌표나 형식을 바꾸면 web·server·tools·tests를 함께 고친다.
- `web/` — 정적 웹앱(빌드 없음, GitHub Pages). `index.html` + `css/app.css` + `js/`
  - `geometry.js`, `pin-guide.js`, `pins.js`, `spaces.js`, `home-layout.js`, `stitch.js` — 화면과 무관한 계산(UMD: 브라우저 전역 + Node `require`). 테스트 대상.
    (`spaces.js` 공간 목록·작업 파일 v2·집 전체 핀 번호, `pin-guide.js` 핀 들기·확인할 것·서는 곳 문장, `home-layout.js` 문 연결·배치도)
  - `store.js`(상태·되돌리기·IndexedDB), `pano-editor.js`(파노라마 위 보정), `plan-editor.js`(도면 SVG), `view3d.js`(three.js), `capture.js`(카메라+방향 센서 촬영), `ai.js`(서버 호출), `app.js`(화면 흐름) — ES 모듈.
  - three.js는 import map으로 jsdelivr `three@0.160.0`을 쓴다. 3D 모듈은 동적 import라 CDN이 막혀도 나머지는 동작한다.
  - `scan-capture.js`(2026-12-08) — 사진 여러 장 '안내 따라 찍기' 화면(카메라·기울기 센서·확인 지도). ES 모듈.
- `server/` — Flask AI 서버. HorizonNet(MIT, 가중치는 `server/models/`, git 제외)으로 방 모서리, BAZE 비전 모델로 가구·문·창 방향. 키는 `server/.env`(git 제외).
  - `scan3d/`(2026-12-08) — 사진 여러 장 → VGGT-1B 3D → 방 윤곽·가구 덩어리(`layout3d`) → BAZE+SAM2 이름(`naming`) → 방 데이터(`convert`). 작업 줄(`jobs`), API(`routes`).
    무거운 패키지는 3D용 가상환경(가중치도 그 안 `hf/`)에: 새 설치는 `%LOCALAPPDATA%\BangLogScan\venv3d`(깊은 폴더의 260자 경로 제한 피하기), 예전 설치·개발 PC는 `server/.venv3d`(git 제외). 위치는 `scan3d.venv3d_dir()`이 돌고 있는 파이썬으로 정한다. 작업 폴더 `server/scan_jobs/`(실제 집 사진, git 제외).
  - `serve.py` — 웹앱+API를 같이 내주고, 휴대폰용 임시 주소(serveo)와 접속 열쇠 QR(`/qr`)을 띄운다. `Project/start.bat`이 `setup_3d.py`(처음 설치) 뒤 이걸 켠다.
  - `selftest.py`(2026-12-08) — `Project/check.bat`이 부르는 설치 확인. 설치·GPU·가중치·서버(꺼져 있으면 잠깐 켬) → `web/samples/scan_oneroom`(합성 14장, 키 149) 실제 처리 → `tools/eval_scan.score`로 정답 비교(IoU ≥ 0.7, 가구 ≥ 3) → PASS/FAIL. 앱의 '예시로 해 보기 → 사진 14장으로 3D'(`samples/index.json`의 `scans`)도 같은 사진을 쓴다.
- `tools/make_synthetic.py` — 정답을 아는 합성 방 렌더러. `web/samples/`와 `tests/fixtures/`를 만든다.
- `tools/eval_scan.py` — 켜 둔 서버로 정답 있는 사진 세트를 돌려 방 윤곽 IoU·가구 찾음을 잰다(실제 방 세트는 `.venv3d/report/testsets`, 로컬 전용).
- `tests/` — `node --test tests/*.test.js`(기하·핀·공간·배치도·찍기 안내), `python tests/check_stitch.py`(이어 붙이기), `python tests/test_synthetic.py`(렌더러), `server/tests`(서버, `test_scan.py`는 GPU 없이).

## 규칙

- 방 데이터(미터)가 원본이다. 파노라마의 선·점, 도면, 3D는 모두 그 데이터를 투영해서 그린다. 화면 좌표를 따로 저장하지 않는다.
- 숫자(덮인 비율, 정확도, 화각)는 코드로 계산한 값만 보여 준다. AI 결과는 "추정"이고 사용자가 고칠 수 있어야 한다.
- AI 서버가 없어도 촬영·직접 보정·핀·3D가 모두 동작해야 한다(서버는 보조).
- 사용자 입력·AI 응답 문자열은 HTML에 넣을 때 `esc()`를 거친다.
- 키·가중치·실제 집 사진은 커밋하지 않는다. 예시는 합성 방만 쓴다.
- 새 파일에는 `Created: YYYY-MM-DD`를 남기고, 주석은 한국어로 "왜"를 적는다.
- 개발 PC는 사용자가 게임에도 쓴다: GPU를 쓰는 시험(서버 켜기·check.bat·eval_scan)은 사용자가 괜찮다고 할 때만 짧게 돌리고 바로 끈다.
