# 02. 버그 수정과 성능 최적화 — performance-optimizer

> 13강 협업 2단계. [01-code-review.md](01-code-review.md)에서 찾은 문제를 [`.claude/agents/performance-optimizer.md`](../../.claude/agents/performance-optimizer.md)의 원칙(측정 → 수정 → 다시 측정, 고친 버그에는 테스트)대로 고쳤습니다.
> 측정은 PC 자원을 아끼려고 최소 횟수(2~3회 중 최솟값)로 했고, 측정 스크립트는 프로젝트 밖 임시 폴더에 두었습니다.

## 고친 버그

| ID | 내용 | 고친 곳 | 확인한 테스트 |
| --- | --- | --- | --- |
| B1 | 휴대폰 세로 사진이 옆으로 누운 채 AI에게 감 | `vision.prepare_image`: 줄이기 전에 `ImageOps.exif_transpose`. 회전 태그가 있으면 작은 사진도 바로 세워 보냄 | `test_phone_photo_is_rotated_upright_when_downscaled`, `test_small_rotated_photo_is_also_rotated` |
| B2 | '만들어 봤어요'를 누르면 펼친 레시피가 접힘 | `app.page_saved`: expander 라벨에서 요리 횟수를 빼고(라벨이 바뀌면 다른 요소로 취급됨) `key=open_<id>`로 펼침 상태를 세션에 둠. 횟수는 펼친 안쪽 배지로 | `SaveFlowTest`(누른 뒤 같은 버튼을 바로 다시 누를 수 있음) |
| B3 | 사진이 아닌 파일을 올리면 트레이스백이 뜨고 화면이 멈춤 | `vision.prepare_upload`로 업로드 직후 한 번 열어 보고, 실패하면 `st.error` 안내 + [재료 인식 시작] 비활성 | `PrepareUploadTest.test_not_an_image` |
| B4 | 미리보기가 옆으로 눕고, 재실행마다 큰 사진을 다시 줄임 | 업로드마다 한 번만 "바로 세우고 줄인" 사진(AI용)과 폭 1400px 이하 미리보기를 만들어 `st.session_state["photo_data"]`에 둠 | `test_preview_is_narrow_enough_for_streamlit`, `test_wide_photo_preview_is_shrunk` |
| B5 | 나의 레시피가 접힌 레시피 내용까지 매번 다 그림 | `st.expander(..., on_change="rerun")` + `if not exp.open: continue` — 펼친 것만 그림 | `SaveFlowTest`(접혀 있으면 버튼이 없음) |
| B6 | 투명 PNG를 줄이면 투명한 곳이 검게 됨 | `vision._to_jpeg`: 흰 배경에 합성한 뒤 JPEG | `test_transparent_png_gets_white_background` |
| B7 | 조리 순서가 문자열이면 문장이 쉼표에서 쪼개짐 | `recipe._as_steps`: 줄 단위로만 나누고 앞 번호("1. ", "2) ", "- ")를 뗌. "1. … 2. …"처럼 한 줄에 이어 쓴 번호도 나눔. 재료는 예전처럼 쉼표로 나눔 | `test_string_steps_split_by_line_not_comma` |
| R1 | 토스트에 모델이 만든 요리 이름을 escape 없이 넣음 | `cooked_once`, `delete_saved`에 `escape_markdown()` | `test_model_text_in_toast_is_escaped` |
| R2 | `vision.chat`의 줄 합치기 흔적 | `elif` / `else` 두 갈래로 나눔(동작 같음) | 기존 `test_http_errors` |

> B7을 고치면서 **기존 테스트 하나의 기대값을 바꿨습니다.** `test_drops_recipes_without_name_or_steps`가 `"썬다, 굽는다"`를 두 단계로 나누는 것을 기대하고 있었는데, 이것이 바로 B7의 동작입니다. 이제 한 줄짜리 문장은 쉼표가 있어도 한 단계로 두고, 그 테스트는 줄바꿈(`"썬다\n굽는다"`)으로 바꿨습니다.

## 최적화 (전/후 측정)

입력 사진은 PIL로 만든 "사진처럼 무늬가 있는" 가짜 사진입니다(같은 함수·같은 시드로 전/후 측정).

| 항목 | 측정 방법·입력 | 전 | 후 | 변화 |
| --- | --- | --- | --- | --- |
| 미리보기 처리(재료 인식 화면의 **모든 재실행**) | Streamlit `_ensure_image_size_and_format`, 4032×3024 JPEG 2.8MB | **144 ms** (매번 디코딩·리사이즈) | **0.03 ms** (이미 줄인 사진을 그대로 씀) | 재실행마다 약 144ms 절약 |
| 사진 준비(업로드 1번) | `prepare_image`, 4032×3024 JPEG, 3회 중 최소 | 175 ms (회전 안 함) | **73 ms** (회전까지 함) | −58% — `Image.draft`로 1/2 크기로 바로 디코딩 |
| [재료 인식 시작] 누를 때 사진 확인 | 이미 준비된 1176×1568 사진을 `prepare_image`가 다시 확인 | (매번 원본 175 ms) | 8 ms | 원본 대신 준비된 사진을 넘김 |
| 보내는 크기(해상도는 작지만 큰 파일) | 1500×1500 PNG 3,046,505B | base64 **4,062,030 B** | base64 **506,451 B** (JPEG) | −87.5%. 1MB(`MAX_PASSTHROUGH_BYTES`)보다 큰 파일만 다시 저장 |
| 나의 레시피 재실행 | AppTest, 저장 100개, 2회 중 최소 | **356 ms**, 본문 요소 2,107개 | **42 ms**, 본문 요소 7개 | −88%. 펼친 레시피만 그림 |

사진 해상도(긴 변 1568px, PRD F1-4)와 JPEG 품질(85)은 인식 품질과 바로 이어지므로 바꾸지 않았습니다.

## 측정했지만 손대지 않은 것

| 항목 | 측정 | 판단 |
| --- | --- | --- |
| P3 저장소 매번 JSON 읽기 | 저장 300개(한도, 250KB): `dashboard` 5.1ms, `saved_ids` 2.7ms, `get_user` 0.13ms. 10개면 0.5ms 이하 | 대시보드를 한 번 그릴 때 최악 약 8ms. 캐시를 넣으면 "파일이 바뀌었는지" 판단과 잠금이 복잡해지는데 효과가 작아서 그대로 둠 |
| P4 HTTP 연결 재사용(`requests.Session`) | BAZE 주소 응답(키 없이 401): 새 연결 ≈80ms, 재사용 ≈57ms → 요청당 약 25ms | 재료 인식 1번이 약 8초라 0.3%. Streamlit은 사용자마다 스레드가 따로 돌아 세션 공유 시 스레드 안전성도 따져야 해서 보류 |
| 비밀번호 해시(PBKDF2 600,000회) | 1회 244ms | 일부러 느리게 만든 보안 장치라 낮추지 않음(가입·로그인 때 1번만) |

## 테스트 결과

```
python -m unittest discover -s tests -v
Ran 110 tests ... OK
```

(이 단계 끝 기준. UX 단계에서 테스트가 더 늘었습니다 — 최종 개수는 README 7장.)
