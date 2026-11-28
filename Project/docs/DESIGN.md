# 방로그 스캔 — 설계 기준 (모든 모듈이 따르는 약속)

> Created: 2026-11-27. 웹(JS), 서버(Python), 테스트·도구가 모두 이 문서의 좌표계와 데이터 형식을 따른다.
> 값을 바꾸면 세 곳을 함께 고치고 테스트를 돌린다.

## 1. 전체 흐름

```
① 360° 촬영(앱 안 가이드 촬영 → 이어 붙이기) 또는 360° 사진 올리기
② AI 추정(선택): 서버 /api/layout(HorizonNet: 방 모서리) + /api/furniture(BAZE 비전: 가구·문·창 방향)
③ 직접 보정: 파노라마 위 모서리 점 끌기 ↔ 도면 편집(가구 상자·문·창) — 두 화면이 실시간으로 같은 방을 보여 줌
④ 핀 자동 계산: 방 전체(벽·바닥·가구 앞면)가 담기는 촬영 자리·방향 + 놓치기 쉬운 곳(문 뒤·장 안·창틀·천장 모서리)
⑤ 3D: 도면·가구를 세우고 파노라마를 벽·바닥에 입혀 보여 주며, 핀과 카메라 시야를 표시
```

AI 서버가 없어도 ①③④⑤는 브라우저만으로 동작한다(직접 모서리를 찍는 방식).

## 2. 파노라마 좌표

- 파노라마는 등장방형(equirectangular), 가로 W = 세로 H × 2.
- 정규화 좌표: 픽셀 (x, y) → `u = (x + 0.5) / W`, `v = (y + 0.5) / H` (u ∈ [0,1), v ∈ [0,1]).
- 각도:
  - 방위 `θ = (u − 0.5) · 2π` ∈ [−π, π). θ = 0이 파노라마 가운데, 오른쪽으로 갈수록 커진다.
  - 고도 `φ = (0.5 − v) · π` ∈ [−π/2, π/2]. 지평선 위가 양수.
  - HorizonNet의 `coorx2u`, `coory2v`와 같은 정의다(픽셀 중심 +0.5 포함).
- 방향 벡터(세계 좌표, 카메라 원점): `d = (cos φ · sin θ, cos φ · cos θ, sin φ)`.

## 3. 세계(방) 좌표

- 단위 미터. **x 오른쪽, y 앞(파노라마 가운데 방향), z 위**. 바닥 z = 0.
- 촬영 위치(카메라)는 바닥 위 `(0, 0)`, 높이 `camera.height`(앱은 사용자가 넣은 키 × 0.84로 어림, 키 170 cm → 1.43 m).
- 바닥 점 ↔ 파노라마:
  - 파노라마 → 바닥: φ < 0일 때 `r = h_cam / tan(−φ)`, `P = (r sin θ, r cos θ, 0)`.
  - 점 → 파노라마: `θ = atan2(x, y)`, `φ = atan2(z − h_cam, hypot(x, y))`, `u = θ/(2π) + 0.5`, `v = 0.5 − φ/π`.
- 천장 높이: 같은 θ의 바닥 모서리(φ_f < 0)와 천장 모서리(φ_c > 0)가 있으면 `r = h_cam / tan(−φ_f)`, `h_ceil = h_cam + r · tan(φ_c)`.
- 위에서 본 도면(SVG)은 화면 좌표가 y 아래 방향이므로 `(x, −y)`로 그린다.
- 회전(yaw)은 θ와 같다: 0 = +y(앞), 양수 = +x 쪽(위에서 보면 시계 방향). pitch는 φ와 같다(위가 양수).

## 4. 방 데이터 형식 (`banglog-room` v1)

```json
{
  "format": "banglog-room",
  "version": 1,
  "units": "m",
  "camera": { "height": 1.4 },
  "ceilingHeight": 2.4,
  "corners": [[-1.6, 2.1], [1.7, 2.1], [1.7, -2.4], [-1.6, -2.4]],
  "openings": [
    { "id": "o1", "type": "door",   "wall": 2, "offset": 0.3, "width": 0.9, "height": 2.05, "sill": 0, "hinge": "start" },
    { "id": "o2", "type": "window", "wall": 0, "offset": 1.0, "width": 1.4, "height": 1.2,  "sill": 0.9 }
  ],
  "furniture": [
    { "id": "f1", "type": "bed", "label": "침대", "x": 1.0, "y": 0.9, "w": 2.0, "d": 1.1, "h": 0.5, "rot": 1.5708 }
  ],
  "pano": { "width": 2048, "height": 1024, "source": "capture" }
}
```

- `corners`: 바닥 다각형 꼭짓점, **위에서 봤을 때 시계 방향**(x 오른쪽, y 앞 좌표에서 θ가 커지는 순서 = 파노라마 왼쪽→오른쪽 순서). 3개 이상. 카메라(0,0)는 다각형 안에 있어야 한다.
  - 순서는 **고리 모양**일 뿐이라 `corners[0]`이 파노라마 맨 왼쪽 모서리라는 보장은 없다.
  - θ 순서로 늘어놓을 수 있으려면 **카메라에서 모든 모서리가 보여야** 한다(ㄱ자 방은 두 팔이 겹치는 칸에서 찍는다). 가려진 모서리가 있는 방은 지원하지 않는다.
- 벽 i = `corners[i] → corners[(i+1) % n]`. 문·창의 `offset`은 `corners[i]`에서 벽을 따라 잰 시작 위치, `width`는 벽을 따라 잰 폭.
- 문 `hinge`: `"start"`(offset 쪽에 경첩) 또는 `"end"`. 문은 방 안쪽으로 열린다고 본다(문 뒤 = 경첩 쪽 벽 구석).
- 높이: 문은 바닥(z=0)부터 `height`까지, 창은 `sill`부터 `sill + height`까지.
- 가구: 바닥 위 상자. 중심 `(x, y)`, 폭 `w`(가구 자체 x축), 깊이 `d`, 높이 `h`, 회전 `rot`(라디안, 위에서 보면 시계 방향 양수 — yaw와 같은 방향).
  - `rot = 0`이면 폭이 +x, 깊이가 +y. 가구 로컬 축은 `ux = (cos rot, −sin rot)`, `uy = (sin rot, cos rot)`.
  - **앞면은 로컬 −y 쪽**이다(벽에 붙일 때 로컬 +y가 벽을 향함). 옷장 문, 핀의 '가구 앞면'이 이 면이다.
- `type`과 기본 크기(m, 폭×깊이×높이), 한국어 이름:

| type | 이름 | w × d × h | 비고 |
| --- | --- | --- | --- |
| bed | 침대 | 2.0 × 1.1 × 0.5 | |
| desk | 책상 | 1.2 × 0.6 × 0.75 | |
| chair | 의자 | 0.5 × 0.5 × 0.9 | |
| wardrobe | 옷장 | 1.0 × 0.6 × 2.0 | 안쪽 확인 핀 대상 |
| shelf | 선반·수납장 | 0.8 × 0.35 × 1.8 | 안쪽 확인 핀 대상 |
| kitchen | 주방(싱크대) | 1.6 × 0.6 × 0.9 | |
| fridge | 냉장고 | 0.6 × 0.65 × 1.6 | |
| washer | 세탁기 | 0.6 × 0.6 × 0.85 | |
| table | 테이블 | 0.8 × 0.8 × 0.72 | |
| sofa | 소파 | 1.8 × 0.8 × 0.8 | |
| tv | TV·모니터 | 1.0 × 0.25 × 0.6 | 받침 위로 본다 |
| other | 기타 | 0.6 × 0.6 × 0.8 | |

## 5. 핀(촬영 자리) 형식

```json
{
  "pins": [
    { "id": 1, "kind": "coverage", "x": 0.4, "y": -0.6, "yaw": 0.35, "pitch": -0.1, "hfov": 66,
      "label": "창문 쪽 벽", "reason": "창문 쪽 벽과 창틀이 한 장에 담겨요" }
  ],
  "coverage": { "wall": 0.97, "floor": 0.92, "furniture": 0.95 }
}
```

- `kind`: `coverage`(방 전체를 덮는 자리), `door`(문 뒤), `closet`(옷장·수납장 안), `window`(창틀·방충망), `ceiling`(천장 모서리).
- 핀 번호는 촬영하기 좋은 순서(현관 쪽부터 동선이 짧게)로 매긴다.
- 사진 카메라의 기본 화각: 가로 66°(휴대폰 기본 카메라를 세로로 든 기준), 세로 비율 4:3.

## 6. 촬영(이어 붙이기) 기록 형식

앱 안 가이드 촬영은 사진마다 방향을 남긴다.

```json
{ "shots": [ { "yaw": 0.0, "pitch": -0.17, "roll": 0.0, "hfov": 50, "width": 1080, "height": 1440, "image": "<jpeg>" } ] }
```

- 카메라가 바라보는 방향 `f = dir(yaw, pitch)`(2장의 방향 벡터 식에서 θ=yaw, φ=pitch).
- roll = 0일 때 카메라 오른쪽 `r = normalize(f × (0,0,1))`, 위쪽 `up = r × f`.
  roll이 양수면 카메라를 바라보는 방향 축으로 **시계 방향**(뒤에서 본 기준)으로 돌린 것: `r' = r cos ρ − up sin ρ`, `up' = r sin ρ + up cos ρ`.
- 단위: yaw·pitch·roll은 라디안(yaw는 θ처럼 [−π, π)), `hfov`는 도(°). `image`는 앱 안에서는 픽셀 데이터, 테스트 데이터(`shots.json`)에서는 같은 폴더의 파일 이름이다.
- 사진 픽셀 (px, py) → 카메라 광선: 초점거리 `F = (W/2) / tan(hfov/2)`, `ray = normalize((px + 0.5 − W/2)·r' − (py + 0.5 − H/2)·up' + F·f)`.
- 촬영 줄(2026-11-28, `web/js/capture.js`의 `RINGS`): **바닥 쪽 pitch −28° 12장 + 천장 쪽 pitch +25° 10장 = 22장**, 줄마다 첫 장 방위부터 같은 간격.
  휴대폰이 브라우저에 주는 16:9 영상을 세로로 들면 가로 화각이 약 41°, 세로 약 67°라서(실제 아이폰 사진에서 잼) 예전 규칙
  (−10° 12장 + +40° 6장)은 바닥이 −44°까지만 담기고 위 줄 사이에 틈이 생겼다. 좁은 방에서는 벽과 바닥이 만나는 선이 그보다 아래에 있다.
  줄 각도·장수는 `tests/eval_capture.py`(기숙사형 합성 방 포함)로 정했다.
- 이어 붙이기(`stitch.js`): `align`(화각 찾기 → 방위 맞추기 → 화각 다시 찾기 → 다시 맞추기, 같은 줄 이웃 + 위·아래 줄 쌍) →
  `stitchRows`(mask에 덮인 칸 기록) → `autoLevels`(어두우면 밝게) → `fillHoles`(빈칸을 세로로 이웃한 색으로 채움).

## 7. AI 서버 API (`Project/server`, Flask)

| 메서드 | 경로 | 요청 | 응답 |
| --- | --- | --- | --- |
| GET | `/api/health` | – | `{ "ok": true, "layout": true, "furniture": true }` (각 기능을 쓸 수 있는지) |
| POST | `/api/layout` | multipart `image`(등장방형), 선택 `cuboid=1` | `{ "corners": [{ "u": 0.12, "vFloor": 0.71, "vCeil": 0.31 }], "model": "horizonnet-zind", "ms": 820 }` — u 오름차순 |
| POST | `/api/furniture` | multipart `image` | `{ "items": [{ "type": "bed", "label": "침대", "u0": 0.55, "u1": 0.72, "confidence": "high" }], "openings": [{ "type": "door", "u0": 0.9, "u1": 0.98 }], "model": "google/gemma-4-31B-it" }` |

- 오류는 HTTP 상태 코드와 `{ "error": "다음에 할 일을 알려 주는 한국어 문장" }`.
- CORS 허용: `http://localhost:*`, `http://127.0.0.1:*`, `https://wonsang03.github.io`.
- BAZE 키는 `Project/server/.env`의 `BAZE_API_KEY`(git 제외). 응답·로그에 키를 넣지 않는다.

## 8. 테스트용 합성 데이터

`tools/make_synthetic.py`가 정답을 아는 방을 직접 렌더링한다.

- `web/samples/<이름>.jpg`(2048×1024 등장방형) + `<이름>.json`(위 4장의 방 데이터 = 정답).
- `tests/fixtures/shots_<이름>/`: 같은 방을 6장의 카메라 규칙으로 찍은 사진 12장 + `shots.json`(정답 방향과, 오차를 넣기 전 안내 목표값 `nominal`).
- `web/samples/index.json`: `{ format: "banglog-samples", version: 1, samples: [{ id, title, description, image, room, width, height }] }`.
