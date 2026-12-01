---
title: Banglog Scan AI
colorFrom: yellow
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
short_description: 방로그 스캔 AI 서버 (방 모서리 + 가구 찾기)
---

# 방로그 스캔 AI 서버

> Created: 2026-12-01

[방로그 스캔](https://wonsang03.github.io/ai-practice-assignments/Project/web/) 웹앱이 부르는 AI 서버입니다. 화면은 없고 API만 있습니다.

| 주소 | 하는 일 |
| --- | --- |
| `GET /api/health` | 쓸 수 있는 기능 확인 |
| `POST /api/layout` | 360° 사진에서 방 모서리(HorizonNet, Zillow Indoor 학습 가중치) |
| `POST /api/furniture` | 360° 사진에서 가구·문·창 방향(BAZE 비전 모델) |

- 방로그 웹 화면(`https://wonsang03.github.io`)에서 온 요청만 받고, 한 사람당 10분에 30번, 가구 찾기는 하루 200번까지입니다.
- BAZE 키는 Space 설정의 Secret(`BAZE_API_KEY`)에만 있습니다.
- HorizonNet 코드는 MIT, 가중치는 빌드할 때 원래 출처(huggingface.co/sunset1995/HorizonNet)에서 받으며 ZInD 데이터셋 이용 조건을 따릅니다.
- 소스: https://github.com/wonsang03/ai-practice-assignments (`Project/server`)
