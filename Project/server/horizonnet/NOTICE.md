# HorizonNet 추론 코드 출처

> Created: 2026-11-27

- 원본: https://github.com/sunset1995/HorizonNet
- 커밋: `43b7fdea131e306f781a57b5476dd37390040fa5` (2026-11-27에 master에서 가져옴)
- 라이선스: MIT, Copyright (c) 2019 Cheng Sun — 전문은 같은 폴더의 `LICENSE`
- 가중치는 이 폴더에 없다. `resnet50_rnn__zind.pth`(https://huggingface.co/sunset1995/HorizonNet)는
  Zillow Indoor Dataset으로 학습되었고, 받으면 그 데이터셋의 이용 조건에 동의하는 것이다.

## 가져온 파일과 바꾼 점

| 파일 | 원본 | 바꾼 점 |
| --- | --- | --- |
| `model.py` | `model.py` | `distutils.version.LooseVersion`(Python 3.12에서 제거) 버전 분기 삭제. 백본(ResNet·DenseNet)을 `weights=None`으로 만들어 ImageNet 가중치를 내려받지 않음(체크포인트가 덮어씀). 모르는 backbone이면 `NotImplementedError`. 머리말 추가. |
| `misc/post_proc.py` | `misc/post_proc.py` | 바꾸지 않음(머리말만 추가). |
| `misc/utils.py` | `misc/utils.py` | `load_trained_model(Net, path, expected_sha256)`: 파일을 메모리로 읽어 sha256을 먼저 확인하고(다르면 `CheckpointHashError`), 확인한 바이트를 `torch.load(..., map_location='cpu', weights_only=False)`로 불러옴. 네트워크는 체크포인트의 `kwargs`로 만듦(원본과 같음). |
| `inference.py` | `inference.py` | 추론 부분만 남김: `find_N_peaks`, `augment`, `augment_undo`, `inference`. `scipy.ndimage.filters` → `scipy.ndimage`. 명령줄 실행부·`tqdm`·시각화(`dataset.visualize_a_data`)·`panostretch` import 삭제. `inference()`를 `run_net()`(네트워크)과 `post_process()`(후처리)로 나눔 — 식·상수는 그대로이고, 한 번 계산한 네트워크 출력으로 일반 → 직육면체 후처리를 다시 할 수 있게 하려는 것. `visualize` 인자·`vis_out` 반환값 삭제 → `(cor_id, z0, z1)` 반환. 실패 안내 `print(..., file=sys.stderr)` → `logging`. `rotate=[]` 기본값 → `()`. |
| `__init__.py`, `misc/__init__.py` | – | 패키지로 import하기 위해 추가. |

## 확인한 환경

Python 3.13.3, torch 2.12 (CPU), torchvision 0.27, scipy 1.18, scikit-learn 1.7, shapely 2.1, numpy 2.3.

참고: 파일 이름은 `resnet50_...`이지만 이 체크포인트의 `kwargs`는 `{'backbone': 'resnet34', 'use_rnn': True}`다.
그래서 네트워크 구조를 파일 이름이 아니라 `kwargs`로 만든다.
