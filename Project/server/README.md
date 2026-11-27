# 방로그 스캔 AI 서버

> Created: 2026-11-27

360° 파노라마 사진을 받아 두 가지를 추정해 주는 내 PC용 Flask 서버입니다. 웹 화면(`Project/web`)이 부르며,
서버가 없어도 웹은 직접 모서리를 찍는 방식으로 동작합니다. API 형식과 좌표계는 `Project/docs/DESIGN.md` 2·7장을 따릅니다.

- **방 모서리** (`/api/layout`): [HorizonNet](https://github.com/sunset1995/HorizonNet)(Zillow Indoor 학습 가중치)으로
  벽과 벽이 만나는 곳의 천장·바닥 점을 찾습니다. CPU에서 사진 한 장에 0.2~0.4초쯤 걸립니다(첫 요청은 모델을 불러오느라 몇 초 더).
- **가구·문·창 방향** (`/api/furniture`): BAZE API 게이트웨이의 비전 모델(기본 `google/gemma-4-31B-it`)에
  30° 눈금을 그린 사진을 보내 가구·문·창이 보이는 가로 범위를 받습니다. 요청마다 BAZE 크레딧이 쓰입니다.

## 실행

```
cd Project/server
pip install -r requirements.txt
copy .env.example .env          # 가구 찾기를 쓰려면 .env에 BAZE_API_KEY를 넣는다
python download_weights.py      # 모델 가중치(약 135MB)가 models/에 없을 때만
python app.py                   # 또는 run_server.bat 더블 클릭
```

기본 주소는 `http://127.0.0.1:5005`이고 내 PC에서만 열립니다(내 BAZE 키를 쓰므로). 포트는 `python app.py --port 5006`처럼 바꿉니다.

## 모델 가중치와 이용 조건

- 파일: `models/resnet50_rnn__zind.pth` (134,597,650 bytes, sha256 `b9607cea9c8fa447592bf8e6de511d9359dbd942ebc3996809f81f31b5282c8b`)
- 출처: https://huggingface.co/sunset1995/HorizonNet — HorizonNet README에 따르면 가중치를 받으면
  학습 데이터셋(Zillow Indoor Dataset, https://github.com/zillow/zind)의 라이선스·이용 조건에 동의하는 것입니다.
- 서버는 파일의 sha256이 위 값과 같을 때만 모델을 불러옵니다. 다르면 503과 함께 다시 받으라는 안내를 돌려줍니다.
- 가중치는 git에 올리지 않습니다(`.gitignore`).
- HorizonNet 코드(MIT, © 2019 Cheng Sun)는 `horizonnet/`에 옮겨 왔습니다. 출처 커밋과 바꾼 점은 `horizonnet/NOTICE.md`.

## API

오류는 HTTP 상태 코드와 `{"error": "다음에 할 일을 알려 주는 한국어 문장"}`으로 옵니다.
사진은 multipart `image` 항목으로 보내고, 등장방형(가로:세로 = 2:1, 허용 1.9~2.1)·최대 20MB·JPG/PNG/WEBP/BMP만 받습니다.

```
curl http://127.0.0.1:5005/api/health
# {"ok": true, "layout": true, "furniture": false, "messages": {"furniture": "BAZE API 키가 없습니다. ..."}}

curl -F "image=@room.jpg" http://127.0.0.1:5005/api/layout
curl -F "image=@room.jpg" -F "cuboid=1" http://127.0.0.1:5005/api/layout
# {"corners": [{"u": 0.12, "vFloor": 0.71, "vCeil": 0.31}, ...], "model": "horizonnet-zind", "ms": 240}

curl -F "image=@room.jpg" http://127.0.0.1:5005/api/furniture
# {"items": [{"type": "bed", "label": "침대", "u0": 0.55, "u1": 0.72, "confidence": "high"}],
#  "openings": [{"type": "door", "u0": 0.9, "u1": 0.98}], "model": "google/gemma-4-31B-it"}
```

- `/api/health`의 `messages`는 쓸 수 없는 기능이 있을 때만 붙고, 기능마다 다음에 할 일을 알려 줍니다. 모델은 불러오지 않습니다.
- `/api/layout`: `corners`는 u 오름차순. u·v는 DESIGN 2장 정규화 좌표(픽셀 중심 기준 `u = (x+0.5)/W`). `cuboid=1`이면 모서리 4개(직육면체 방)로 고정합니다.
  일반 모양 후처리가 실패하면 HorizonNet 원본처럼 직육면체로 바꿔 다시 계산합니다. 결과 다각형이 카메라를 품지 않으면(이웃 모서리 사이 방위 차이가 180° 이상,
  DESIGN 4장 규칙 위반) 실패로 봅니다. `cuboid=1`을 요청했는데 직육면체로 맞추지 못하면(예: ㄱ자 방) 다른 모양으로 바꾸지 않고 422로 알립니다.
  `ms`는 전처리+추론+후처리 시간(첫 모델 불러오기 제외).
- `/api/furniture`: `u0`→`u1`이 사진 왼쪽에서 오른쪽으로 물건이 보이는 범위입니다. **`u0 > u1`이면 사진의 이음매(오른쪽 끝 = 왼쪽 끝)를 넘는 범위**입니다(예: `u0 0.95, u1 0.04`).
  `type`은 DESIGN 4장 표의 값만 쓰고, 표에 없는 가구는 `other`가 됩니다. 문·창(`openings`)은 `door`/`window`만 남깁니다.

| 상태 | 언제 |
| --- | --- |
| 400 | 사진이 없음, 이미지가 아님, 2:1 파노라마가 아님, 해상도가 너무 큼 |
| 403 | 허용되지 않은 출처의 CORS 사전 요청 |
| 413 | 20MB 초과 |
| 422 | 모델은 돌았지만 모서리를 만들지 못함(직접 찍기 안내) |
| 502 / 504 | BAZE 호출 실패 / 시간 초과 |
| 503 | 가중치가 없거나 손상됨, BAZE 키가 없음 |

CORS는 `http://localhost:<포트>`, `http://127.0.0.1:<포트>`, `https://wonsang03.github.io`만 허용합니다.

## 테스트

```
cd Project/server
python -m unittest discover -s tests -v
set BANGLOG_SKIP_MODEL=1 && python -m unittest discover -s tests -v   # 실제 모델 실행 테스트 건너뛰기
```

네트워크·API 키 없이 돕니다(BAZE 호출은 가짜 세션으로 대체). `Project/web/samples/*.jpg`와 정답 `.json`이 있으면
실제 모델로 모서리를 찾아 정답과의 차이를 출력합니다(정확도로 실패하지는 않습니다).

## 알아 둘 점

- HorizonNet은 카메라가 수평(기울지 않음)인 파노라마를 가정합니다. 기울어진 사진은 결과가 나빠집니다.
- HorizonNet 저자의 ZInD 보고서(README_ZInD.md)에 따르면 ZInD 가중치에서는 원본 후처리가 복잡한 방에서 성능을 떨어뜨립니다.
  그래서 결과는 '초안'으로 쓰고 웹에서 모서리를 끌어 보정하는 흐름을 전제로 합니다.
