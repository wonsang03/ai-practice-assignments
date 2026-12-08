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

2026-12-08 추가 — **사진 여러 장**(실제 기숙사·랩실에서 360° 짜깁기가 무너져서 들인 길, 설계 `docs/superpowers/specs/2026-12-08-multiview-scan-design.md`):

```
①' 가로 사진 8~16장(앱 안 '안내 따라 찍기' 또는 사진첩) → PC 서버(start.bat)의 VGGT-1B가 한 3D 좌표계에 올림
②' 3D 점 → 바닥·벽 → 방 윤곽 + 가구 덩어리(위치·크기) → BAZE 비전 + SAM2가 덩어리마다 종류 이름 투표
③' 도면만으로 보정(파노라마 없음) → ④ 핀 → ⑤ 3D(점 구름을 함께 그림)
```

이 길은 PC 서버가 꼭 있어야 한다(GPU 권장). 결과는 같은 방 데이터(4장)라서 핀·3D·집 전체는 그대로 쓴다.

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
| kitchen | 주방(싱크대·화구) | 1.6 × 0.6 × 0.9 | 설비 핀 대상 |
| fridge | 냉장고 | 0.6 × 0.65 × 1.6 | |
| washer | 세탁기 | 0.6 × 0.6 × 0.85 | |
| table | 테이블 | 0.8 × 0.8 × 0.72 | |
| sofa | 소파 | 1.8 × 0.8 × 0.8 | |
| tv | TV·모니터 | 1.0 × 0.25 × 0.6 | 받침 위로 본다 |
| toilet | 변기 | 0.4 × 0.65 × 0.75 | 설비 핀 대상 |
| basin | 세면대 | 0.55 × 0.45 × 0.2 | `z` 0.7(벽걸이) |
| shower | 샤워부스 | 0.9 × 0.9 × 2.0 | `seeThrough`(유리라 가리지 않음) |
| bathtub | 욕조 | 1.5 × 0.7 × 0.55 | |
| shoe_cabinet | 신발장 | 0.9 × 0.35 × 1.2 | 안쪽 확인 핀 대상 |
| boiler | 보일러 | 0.45 × 0.3 × 0.7 | `z` 1.2(벽걸이) |
| aircon | 에어컨 | 0.9 × 0.25 × 0.3 | `z` 1.9(벽걸이) |
| other | 기타 | 0.6 × 0.6 × 0.8 | |

- 2026-12-01 추가(모두 선택, 없으면 예전과 같음):
  - 가구 `z`: 상자 아랫면 높이(m). 없으면 종류 기본값(위 표), 그것도 없으면 0. 가림 계산·3D·파노라마 상자는 `z ~ z+h`를 쓴다. `z ≥ 1.0`이면 바닥을 차지하지 않는다(그 아래에 설 수 있고 바닥이 보임).
  - 종류 `seeThrough`(샤워부스): 시선을 가리지 않는다.
  - 문·창 `to`: 이 문·창 너머 공간의 id, 또는 `"outside"`(현관문·바깥 창). 집 전체 배치도가 이 연결로 공간을 맞댄다(9장).
  - 방 검사의 최소 넓이는 0.5 ㎡(작은 화장실·현관).
- 2026-12-08 사진 여러 장으로 만든 방(`server/scan3d/convert.py to_room`):
  - `pano`는 `{ "source": "photos" }`(파노라마 없음). 방 좌표 원점 = 윤곽 안에서 벽에서 가장 먼 '사진 찍은 자리', `camera.height` = 그 사진의 높이.
  - 도면 방향: 처음 3장(문 앞) → 다음 3장(반대쪽 끝) 방향이 +y가 되게 돌린 뒤 90° 단위로 맞춘다(문이 아래, 벽은 축과 나란히).
  - 가구 `ai: "scan"`(3D 덩어리에서 온 추정), `id`는 `s1, s2…`. 축과 나란한 가구는 가장 가까운 벽 쪽이 로컬 +y가 되게 돌린다. 문·창은 찾지 않는다(`openings: []`, 직접 넣음).
  - AI가 이름을 못 붙인(`other`) 덩어리 중 천장까지 닿거나(벽 조각), 25 cm보다 낮거나, 0.08 ㎡보다 작은 것은 뺀다.

## 5. 핀(촬영 자리) 형식

```json
{
  "pins": [
    { "id": 1, "no": 1, "space": "s1", "kind": "coverage", "x": 0.4, "y": -0.6, "yaw": 0.35, "pitch": -0.17,
      "hfov": 67, "aspect": 0.75, "hold": "landscape", "zoom": 1, "height": 1.3,
      "label": "창문 쪽 벽", "stand": "침대 앞, 1걸음", "target": "창문 쪽 벽과 그 앞 바닥",
      "checks": ["벽지 얼룩·찢김·들뜸", "콘센트·스위치 깨짐", "창틀 실리콘 곰팡이"],
      "closeup": "흠이 보이면 손가락이나 자를 옆에 대고 가까이 한 장 더",
      "reason": "아직 안 찍힌 벽 35곳…이 이 한 장에 담겨요" }
  ],
  "coverage": { "wall": 0.97, "floor": 0.92, "furniture": 0.95 }
}
```

- `kind`: `coverage`(방 전체를 덮는 자리), `door`(문 뒤·현관문 안쪽), `closet`(옷장·수납장·신발장 안), `window`(창틀·방충망), `ceiling`(천장 모서리),
  `fixture`(설비: 싱크대·냉장고·세탁기·변기·세면대·샤워부스·욕조·보일러·에어컨), `drain`(바닥 배수구), `vent`(천장 환풍기).
- `id`는 공간 안 번호(선택 키), `no`는 집 전체 동선 번호(현관 → 방·거실 → 부엌 → 화장실 → 다용도실 → 베란다, `spaces.js computeHomePins`). 화면에는 `no`를 보여 준다.
- 들기·화각(2026-12-01, `pin-guide.js`): 1× 가로 67°×53°(`aspect` 0.75), 1× 세로 53°×67°, 0.5× 가로 100°×84°. 방 전체 핀은 가로(좁은 공간은 0.5×),
  문·옷장·천장·배수구는 세로. 예전 "가로 66°·세로 비율 4:3"은 세로 화각을 82°로 넓게 보는 버그였다.
- `height` = 찍는 높이 = 키 × 0.72(가슴 높이). `stand`는 서는 곳을 말로(가장 가까운 문·창·물건의 앞/옆, 걸음 수 — m·왼쪽·오른쪽은 쓰지 않음).
- 방 전체 핀은 공간당 최대 6곳(좁은 공간 3곳). 집 전체가 25곳을 넘으면 공간마다 1곳씩 줄여 다시 계산한다.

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
- 촬영 줄(2026-11-28, `web/js/capture.js`의 `RING_PROFILES.normal`): **바닥 쪽 pitch −28° 12장 + 천장 쪽 pitch +25° 10장 = 22장**, 줄마다 첫 장 방위부터 같은 간격.
  좁은 공간(화장실·현관·다용도실·베란다, 2026-12-01 `RING_PROFILES.small`): **−50° 8장 + 0° 10장 + +40° 6장 = 24장**
  (합성 화장실·베란다·현관에서 모서리 평균 3 cm, 빈칸 없는 파노라마와 같음. 22장 방식은 14 cm). 이어 붙이기의 위·아래 줄 쌍은 바로 위 줄끼리만.
  휴대폰이 브라우저에 주는 16:9 영상을 세로로 들면 가로 화각이 약 41°, 세로 약 67°라서(실제 아이폰 사진에서 잼) 예전 규칙
  (−10° 12장 + +40° 6장)은 바닥이 −44°까지만 담기고 위 줄 사이에 틈이 생겼다. 좁은 방에서는 벽과 바닥이 만나는 선이 그보다 아래에 있다.
  줄 각도·장수는 `tests/eval_capture.py`(기숙사형 합성 방 포함)로 정했다.
- 이어 붙이기(`stitch.js`): `align`(화각 찾기 → 방위 맞추기 → 화각 다시 찾기 → 다시 맞추기, 같은 줄 이웃 + 위·아래 줄 쌍) →
  `stitchRows`(mask에 덮인 칸 기록) → `autoLevels`(어두우면 밝게) → `fillHoles`(빈칸을 세로로 이웃한 색으로 채움).

## 7. AI 서버 API (`Project/server`, Flask)

| 메서드 | 경로 | 요청 | 응답 |
| --- | --- | --- | --- |
| GET | `/api/health` | – | `{ "ok": true, "layout": true, "furniture": true, "scan": true, "scanDevice": "cuda" }` (각 기능을 쓸 수 있는지, 못 쓰면 `messages`에 할 일) |
| POST | `/api/layout` | multipart `image`(등장방형), 선택 `cuboid=1` | `{ "corners": [{ "u": 0.12, "vFloor": 0.71, "vCeil": 0.31 }], "model": "horizonnet-zind", "ms": 820 }` — u 오름차순 |
| POST | `/api/furniture` | multipart `image`, 선택 `space`(공간 종류: room·bathroom·entrance…) | `{ "items": [{ "type": "bed", "label": "침대", "u0": 0.55, "u1": 0.72, "confidence": "high" }], "openings": [{ "type": "door", "u0": 0.9, "u1": 0.98 }], "model": "google/gemma-4-31B-it" }` |

- `async=1`을 보내면 `202 { "job": "<32자>" }`을 바로 돌려주고 뒤에서 처리한다. `GET /api/furniture/<job>`은 처리 중이면 202, 끝나면 결과(또는 오류 상태·메시지), 모르는 작업은 404. 결과는 10분 보관(임시 터널·게이트웨이가 긴 요청을 끊으므로).
- `space`를 보내면 프롬프트에 공간과 흔한 물건을 넣고, 같은 말을 공간에 따라 다르게 읽는다(화장실의 sink → basin, 현관의 cabinet → shoe_cabinet).
- 오류는 HTTP 상태 코드와 `{ "error": "다음에 할 일을 알려 주는 한국어 문장" }`.
- CORS 허용: `http://localhost:*`, `http://127.0.0.1:*`, `https://wonsang03.github.io`.
- 공개 배포(Hugging Face Space, 2026-12-01)에서만 켜는 환경 변수: `REQUIRE_ORIGIN=1`(허용된 Origin이 없는 POST는 403), `RATE_LIMIT_PER_IP=N`(IP당 10분에 N번, 넘으면 429), `FURNITURE_DAILY_CAP=N`(하루 가구 찾기 N번, 넘으면 429). 웹앱은 Pages에서 `CLOUD_SERVER` 또는 `?ai=<주소>`로 서버를 고른다.
- BAZE 키는 `Project/server/.env`의 `BAZE_API_KEY`(git 제외). 응답·로그에 키를 넣지 않는다.

### 7-1. 사진 여러 장 API (2026-12-08, `server/scan3d/routes.py`)

| 메서드 | 경로 | 요청 | 응답 |
| --- | --- | --- | --- |
| POST | `/api/scan` | `{ "space": "room" }` | `201 { "job": "<16자>" }` |
| POST | `/api/scan/<job>/photo/<i>` | 본문 = JPEG 한 장(가로, 8 MB 이하), i = 0~15 | `{ "n": 올라온 장수 }` · 세로·JPEG 아님 400, 처리 시작 뒤 409 |
| POST | `/api/scan/<job>/check` | `{ "height": 170 }`(키 cm) | `202` — 찍는 도중 확인(4장 이상). 확인 중에 사진이 더 오면 끝난 뒤 한 번 더 |
| POST | `/api/scan/<job>/start` | `{ "height": 170 }` | `202` — 최종 처리(8장 이상) |
| GET | `/api/scan/<job>` | – | `{ id, stage, n, done, started, error, notice, secs, space, check, result }` |
| GET | `/api/scan/<job>/points.bin` | – | 점 구름: uint32 개수 + float32 xyz(방 좌표, 천장 뺌) + uint8 rgb, 최대 6만 점 |
| GET/PUT | `/api/project` | PUT 본문 = 작업 파일 v2(64 MB 이하) | GET: 작업 파일, 없으면 204 |

- `check`(확인 결과): `{ state: "queued|running|done", n, ok, msg, cov(벽이 찍힌 비율), walls: [{ a, b, len, seen: [0/1 …10 cm마다] }], suggest: { stand, look, run } | null, cams, poly, objs }` — 모두 방 좌표.
- `result`: `{ room(4장), photos: [{ index, x, y, height }], quality: { cov, walls, warnings }, engine: "vggt-1b", pointsVersion }`.
- 카메라 높이 = 키 × 0.87(얼굴 앞에서 화면을 보며 찍음, 170 cm → 1.48 m). 360° 촬영의 0.84와 다르다.
- GPU 작업은 일꾼 하나가 차례로(8 GB GPU에서 VGGT 둘은 메모리가 넘침). 한 공간 16장까지(넘으면 GPU 메모리가 넘쳐 10배 느려짐).
- 작업은 `server/scan_jobs/<job>/`(git 제외 — 실제 집 사진)에 남고 3일 뒤 지운다. 서버를 다시 켜도 같은 작업 번호로 이어진다.
- 웹앱도 같은 서버가 내준다: `GET /`은 `web/index.html`에 `window.BANGLOG_SERVER = location.origin`을 넣어 주고(앱이 같은 주소의 `/api`를 씀), 나머지 경로는 `web/` 파일. `/api/`로 시작하는 주소는 웹 파일로 가지 않는다.
- 접속 열쇠: `serve.py`가 `BANGLOG_KEY`(`server/.banglog_key`, git 제외)를 정해 QR 주소에 `?k=`로 넣는다. 앱은 열쇠를 localStorage에 두고 `X-Scan-Key` 머리글로 보낸다.
  이 PC(`Host`가 127.0.0.1·localhost)가 아닌 곳에서 온 `/api/` POST·PUT과 `/api/scan`·`/api/project` GET은 열쇠가 맞아야 한다(틀리면 403). `/api/health`는 열쇠 없이.

## 8. 테스트용 합성 데이터

`tools/make_synthetic.py`가 정답을 아는 방을 직접 렌더링한다.

- `web/samples/<이름>.jpg`(2048×1024 등장방형) + `<이름>.json`(위 4장의 방 데이터 = 정답).
- `tests/fixtures/shots_<이름>/`: 같은 방을 6장의 카메라 규칙으로 찍은 사진 12장 + `shots.json`(정답 방향과, 오차를 넣기 전 안내 목표값 `nominal`).
- `web/samples/index.json`: `{ format: "banglog-samples", version: 1, samples: [{ id, title, description, image, room, width, height }] }`.

## 9. 집과 공간(2026-12-01)

- 집 = 공간 목록. 공간마다 360° 사진 하나와 방 데이터(4장, 카메라 = 그 공간 원점)를 갖는다. 종류: `room`(방) `living`(거실) `kitchen`(부엌)
  `bathroom`(화장실) `balcony`(베란다) `entrance`(현관) `utility`(다용도실) `other`(기타). 좁은 공간(화장실·현관·다용도실·베란다)은 촬영 줄·핀 계산이 다르다.
- 작업 파일 v2: `{ "app": "banglog-scan", "version": 2, "userHeight": 180, "spaces": [{ "id", "type", "name", "room", "panoSource", "pano" }], "currentSpace" }`.
  안 찍은 공간은 `room`·`pano`가 null. v1(방 하나)은 열 때 공간 하나로 바꾼다(`spaces.js migrateProject`). 예시 집(`web/samples/home_a.json`)은 `pano`가 파일 이름.
- 2026-12-08 사진 여러 장 공간은 `"capture": "photos"`와 함께 `scan`(`{ job, state: "capturing|processing|done|failed", n, stage, error, camH0 }`),
  `photos`(찍은 자리, 7-1의 `result.photos`), `points`(점 구름 data URL — PC에 보관하는 사본에는 넣지 않고 작업 번호로 다시 받음)를 갖는다.
  `camH0`는 처리 직후 카메라 높이: 사용자가 '휴대폰 높이'를 고치면 3D 점 구름도 같은 비율로 키운다. 다른 공간은 이 키들을 버린다.
- 집 전체 배치도(`home-layout.js placeSpaces`): 시작 공간(현관 → 바깥 문이 있는 공간 → 첫 공간)을 원점에 두고, 이어진 문·창(`to`)을 맞대어
  (B의 안쪽 법선 = A의 바깥 법선, 문 가운데 사이 벽 두께 0.15 m) 공간을 놓은 뒤 바깥 문이 아래를 향하게 돌린다. 공간 좌표 → 집 좌표는
  `R(rot)·p + (tx, ty)`(rot은 위에서 보면 시계 방향). 연결이 없거나 짝을 못 찾은 공간은 옆에 따로 둔다. 치수·넓이는 그리지 않는다.
