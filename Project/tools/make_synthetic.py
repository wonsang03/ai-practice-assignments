# -*- coding: utf-8 -*-
# Created: 2026-11-27
"""방로그 스캔 — 정답을 아는 합성 방 만들기.

docs/DESIGN.md의 좌표계(2·3장), 방 데이터(4장), 촬영 카메라(6장)를 그대로 따라
방 하나를 광선 추적으로 그린다. 여기서 나온 그림과 JSON이 웹(JS)과 서버(Python)를
검증하는 정답이다.

  python tools/make_synthetic.py        # 전부 다시 만들기(시간 출력)

만드는 것
  web/samples/<이름>.jpg   2048×1024 등장방형 파노라마 (JPEG q=90)
  web/samples/<이름>.json  그림을 그릴 때 쓴 방 데이터 그대로(= 정답, pano.source = "synthetic")
  web/samples/index.json   예시 목록(한국어 제목)
  tests/fixtures/shots_oneroom_a/shot_XX.jpg + shots.json  (6장 규칙 카메라로 찍은 사진)

다른 모듈에서 쓰는 함수
  render(room, width, height, ss, return_labels)  → (uint8 그림, 라벨)
  render_shot(room, yaw, pitch, roll, hfov, width, height, ss, return_labels)
  equirect_labels(room, W, H), shot_labels(...), cast(scene, dirs)
라벨은 픽셀 가운데 광선(2장의 +0.5 규칙)으로 구한다.
"""
from __future__ import annotations

import json
import math
import sys
import time
import zlib
from pathlib import Path

import numpy as np
from PIL import Image

PROJECT_DIR = Path(__file__).resolve().parent.parent
SAMPLES_DIR = PROJECT_DIR / "web" / "samples"
FIXTURES_DIR = PROJECT_DIR / "tests" / "fixtures"

# ───── 라벨 ─────
KIND_NONE, KIND_FLOOR, KIND_CEILING, KIND_WALL, KIND_DOOR, KIND_WINDOW, KIND_FURNITURE = range(7)
KIND_NAMES = {
    KIND_NONE: "none", KIND_FLOOR: "floor", KIND_CEILING: "ceiling", KIND_WALL: "wall",
    KIND_DOOR: "door", KIND_WINDOW: "window", KIND_FURNITURE: "furniture",
}

# DESIGN §4 가구 표: type → (한국어 이름, w, d, h)
FURNITURE_TYPES = {
    "bed": ("침대", 2.0, 1.1, 0.5),
    "desk": ("책상", 1.2, 0.6, 0.75),
    "chair": ("의자", 0.5, 0.5, 0.9),
    "wardrobe": ("옷장", 1.0, 0.6, 2.0),
    "shelf": ("선반·수납장", 0.8, 0.35, 1.8),
    "kitchen": ("주방(싱크대·화구)", 1.6, 0.6, 0.9),
    "fridge": ("냉장고", 0.6, 0.65, 1.6),
    "washer": ("세탁기", 0.6, 0.6, 0.85),
    "table": ("테이블", 0.8, 0.8, 0.72),
    "sofa": ("소파", 1.8, 0.8, 0.8),
    "tv": ("TV·모니터", 1.0, 0.25, 0.6),
    # 2026-12-01 화장실·현관 설비
    "toilet": ("변기", 0.4, 0.65, 0.75),
    "basin": ("세면대", 0.55, 0.45, 0.2),
    "shower": ("샤워부스", 0.9, 0.9, 2.0),
    "bathtub": ("욕조", 1.5, 0.7, 0.55),
    "shoe_cabinet": ("신발장", 0.9, 0.35, 1.2),
    "boiler": ("보일러", 0.45, 0.3, 0.7),
    "aircon": ("에어컨", 0.9, 0.25, 0.3),
    "other": ("기타", 0.6, 0.6, 0.8),
}
# 벽걸이 물건의 아랫면 높이(m, DESIGN §4의 z 기본값). 없으면 바닥(0).
FURNITURE_Z = {"basin": 0.7, "boiler": 1.2, "aircon": 1.9}
# 유리 칸막이라 뒤를 가리지 않는 물건. 그림에는 바닥 받침(TRAY_H)만 단단하게 그리고 유리는 옅은 색만 입힌다.
SEE_THROUGH = {"shower"}
TRAY_H = 0.06


def furniture_z(f):
    return float(f.get("z", FURNITURE_Z.get(f["type"], 0.0)))


def solid_height(f):
    """광선이 막히는 높이(유리 샤워부스는 받침만)."""
    return min(f["h"], TRAY_H) if f["type"] in SEE_THROUGH else f["h"]

PANO_W, PANO_H = 2048, 1024
CHUNK_RAYS = 1 << 20  # 한 번에 추적할 광선 수(메모리 한도)

# ───── 재질 색(0~1, 화면 공간) ─────
WALL_COLOR = np.array([0.88, 0.86, 0.82])
BASEBOARD_COLOR = np.array([0.30, 0.26, 0.23])
BASEBOARD_H = 0.08
CROWN_COLOR = np.array([0.93, 0.92, 0.90])
CROWN_H = 0.035
CEILING_COLOR = np.array([0.94, 0.94, 0.92])
WOOD_COLOR = np.array([0.66, 0.49, 0.33])
DOOR_LEAF_COLOR = np.array([0.50, 0.40, 0.31])
DOOR_FRAME_COLOR = np.array([0.72, 0.68, 0.62])
HANDLE_COLOR = np.array([0.20, 0.20, 0.22])
WINDOW_FRAME_COLOR = np.array([0.93, 0.93, 0.91])
AMBIENT = 0.50
CEILING_BOUNCE = 1.10  # 바닥·벽에서 튄 빛(천장이 회색으로 가라앉지 않게)


# ═════════════════════════ 방 정의 ═════════════════════════
def _furniture(fid, ftype, x, y, rot, w=None, d=None, h=None, z=None):
    label, dw, dd, dh = FURNITURE_TYPES[ftype]
    f = {"id": fid, "type": ftype, "label": label, "x": x, "y": y,
         "w": dw if w is None else w, "d": dd if d is None else d, "h": dh if h is None else h,
         "rot": rot}
    zz = FURNITURE_Z.get(ftype, 0.0) if z is None else z
    if zz:
        f["z"] = zz
    return f


def _room(corners, camera_h, ceiling, openings, furniture):
    return {
        "format": "banglog-room",
        "version": 1,
        "units": "m",
        "camera": {"height": camera_h},
        "ceilingHeight": ceiling,
        "corners": corners,
        "openings": openings,
        "furniture": furniture,
        "pano": {"width": PANO_W, "height": PANO_H, "source": "synthetic"},
    }


# rot 규칙(DESIGN §4 + web/js/geometry.js의 snapFurnitureToWall과 같게):
# 벽에 붙인 가구는 로컬 +x = 벽 방향, 로컬 +y = 벽 바깥쪽(뒤) → 앞면은 로컬 −y.
# 벽 방향 (1,0) → rot 0, (0,−1) → π/2, (−1,0) → π, (0,1) → −π/2.
R0, R90, R180, RM90 = 0.0, 1.5708, 3.1416, -1.5708

ROOMS = {
    # 1) 직사각형 원룸 3.3 × 4.6 m, 카메라는 가운데에서 비켜 섬
    "oneroom_a": _room(
        corners=[[-1.4, 1.7], [1.9, 1.7], [1.9, -2.9], [-1.4, -2.9]],
        camera_h=1.4, ceiling=2.4,
        openings=[
            {"id": "o1", "type": "door", "wall": 2, "offset": 0.25, "width": 0.9, "height": 2.05,
             "sill": 0, "hinge": "start"},
            {"id": "o2", "type": "window", "wall": 0, "offset": 0.9, "width": 1.5, "height": 1.2,
             "sill": 0.9},
        ],
        furniture=[
            _furniture("f1", "bed", 1.33, 0.6, R90),
            _furniture("f2", "desk", -0.35, 1.38, R0),
            _furniture("f3", "chair", -0.45, 0.72, 0.4),  # 비스듬히 빼 둔 의자: 90°가 아닌 rot의 방향(시계)까지 검증
            _furniture("f4", "wardrobe", 1.58, -1.25, R90),
            _furniture("f5", "kitchen", -1.08, -2.0, RM90),
            _furniture("f6", "fridge", -1.055, -0.82, RM90),
        ],
    ),
    # 2) L자 방(모서리 6개). 카메라는 긴 쪽(세로 팔)에서 두 팔이 겹치는 칸에 있어 모든 벽이 보인다.
    "lroom_b": _room(
        corners=[[-1.1, 3.9], [1.4, 3.9], [1.4, 1.1], [3.9, 1.1], [3.9, -1.3], [-1.1, -1.3]],
        camera_h=1.4, ceiling=2.5,
        openings=[
            {"id": "o1", "type": "door", "wall": 4, "offset": 3.75, "width": 0.9, "height": 2.05,
             "sill": 0, "hinge": "end"},
            {"id": "o2", "type": "window", "wall": 0, "offset": 0.5, "width": 1.5, "height": 1.3,
             "sill": 0.85},
            {"id": "o3", "type": "window", "wall": 3, "offset": 0.5, "width": 1.4, "height": 1.2,
             "sill": 0.9},
        ],
        furniture=[
            _furniture("f1", "bed", -0.53, 2.86, RM90),
            _furniture("f2", "desk", 2.6, 0.78, R0),
            _furniture("f3", "shelf", 1.205, 2.5, R90),
        ],
    ),
    # 3) 작은 방 2.8 × 3.2 m, 카메라 1.5 m, 천장 2.3 m
    "small_c": _room(
        corners=[[-1.3, 1.7], [1.5, 1.7], [1.5, -1.5], [-1.3, -1.5]],
        camera_h=1.5, ceiling=2.3,
        openings=[
            {"id": "o1", "type": "door", "wall": 3, "offset": 0.2, "width": 0.85, "height": 2.0,
             "sill": 0, "hinge": "start"},
            {"id": "o2", "type": "window", "wall": 0, "offset": 0.8, "width": 1.2, "height": 1.1,
             "sill": 1.0},
        ],
        furniture=[
            _furniture("f1", "wardrobe", 0.85, -1.18, R180),
            _furniture("f2", "bed", 0.93, 0.62, R90),
            _furniture("f3", "washer", -0.1, -1.18, R180),
        ],
    ),
    # 4) 기숙사 2인실 2.6 × 5.0 m (2026-11-28 추가). 실제 기숙사 사진에서 AI가 크게 틀린 조건을 그대로 둔다:
    #    방이 좁아 벽이 가깝고, 천장까지 닿는 옷장·책장·침대가 양쪽 긴 벽의 바닥 선을 거의 다 가린다.
    #    카메라(키 180 cm가 든 휴대폰 ≈ 1.5 m)는 두 침대 사이 통로에 있다.
    "dorm_d": _room(
        corners=[[-1.2, 2.8], [1.4, 2.8], [1.4, -2.2], [-1.2, -2.2]],
        camera_h=1.5, ceiling=2.35,
        openings=[
            {"id": "o1", "type": "window", "wall": 0, "offset": 0.55, "width": 1.5, "height": 1.3,
             "sill": 0.85},
            {"id": "o2", "type": "door", "wall": 2, "offset": 0.95, "width": 0.9, "height": 2.05,
             "sill": 0, "hinge": "start"},
        ],
        furniture=[
            _furniture("f1", "wardrobe", 1.1, -1.7, R90, h=2.2),
            _furniture("f2", "bed", 0.9, -0.1, R90, d=1.0, h=0.45),
            _furniture("f3", "shelf", 1.225, 1.2, R90, w=0.6),
            _furniture("f4", "desk", 1.1, 2.15, R90),
            _furniture("f5", "wardrobe", -0.9, -1.7, RM90, h=2.2),
            _furniture("f6", "shelf", -1.025, -0.75, RM90),
            _furniture("f7", "bed", -0.7, 0.7, RM90, d=1.0, h=0.45),
            _furniture("f8", "desk", -0.9, 2.25, RM90, w=1.0),
            _furniture("f9", "chair", 0.55, 2.1, 0.3),
        ],
    ),
    # 5) 기숙사 1인실: 현관 옆 화장실이 방 안으로 튀어나와 꺾인 방(모서리 6개).
    "dorm_e": _room(
        corners=[[-1.1, 2.0], [1.5, 2.0], [1.5, -0.9], [0.3, -0.9], [0.3, -2.4], [-1.1, -2.4]],
        camera_h=1.5, ceiling=2.3,
        openings=[
            {"id": "o1", "type": "window", "wall": 0, "offset": 0.6, "width": 1.4, "height": 1.2,
             "sill": 0.9},
            {"id": "o2", "type": "door", "wall": 4, "offset": 0.3, "width": 0.85, "height": 2.05,
             "sill": 0, "hinge": "start"},
            {"id": "o3", "type": "door", "wall": 3, "offset": 0.35, "width": 0.75, "height": 2.0,
             "sill": 0, "hinge": "end"},
        ],
        furniture=[
            _furniture("f1", "bed", 1.0, 0.6, R90, d=1.0, h=0.45),
            _furniture("f2", "fridge", 1.2, -0.65, R180, w=0.5, d=0.5, h=0.85),
            _furniture("f3", "desk", -0.8, 1.3, RM90),
            _furniture("f4", "shelf", -0.925, 0.2, RM90, h=1.9),
            _furniture("f5", "wardrobe", -0.8, -1.05, RM90, h=2.2),
            _furniture("f6", "chair", -0.35, 1.3, -1.2),
        ],
    ),
    # 6~8) 좁은 공간(2026-12-01): 공간마다 따로 찍는 흐름과 좁은 공간 촬영 줄(tests/eval_capture.py) 시험용.
    #      휴대폰 높이 1.51 m(키 180 cm × 0.84). 벽이 가까워 벽과 바닥이 만나는 선이 −60°보다 아래에 있다.
    "bath_a": _room(  # 화장실 1.4 × 2.0 m: 변기·벽걸이 세면대·유리 샤워부스
        corners=[[-0.7, 1.2], [0.7, 1.2], [0.7, -0.8], [-0.7, -0.8]],
        camera_h=1.51, ceiling=2.3,
        openings=[
            {"id": "o1", "type": "door", "wall": 2, "offset": 0.3, "width": 0.7, "height": 2.0, "sill": 0,
             "hinge": "start"},
            {"id": "o2", "type": "window", "wall": 1, "offset": 0.2, "width": 0.4, "height": 0.5, "sill": 1.5},
        ],
        furniture=[
            _furniture("f1", "toilet", 0.4, 0.875, R0),
            _furniture("f2", "shower", -0.3, 0.8, R0, w=0.8, d=0.8),
            _furniture("f3", "basin", 0.475, -0.05, R90),
        ],
    ),
    "balcony_a": _room(  # 베란다 1.2 × 3.2 m: 바깥 큰 창, 방으로 가는 유리문, 세탁기·벽걸이 보일러
        corners=[[-0.6, 1.9], [0.6, 1.9], [0.6, -1.3], [-0.6, -1.3]],
        camera_h=1.51, ceiling=2.3,
        openings=[
            {"id": "o1", "type": "window", "wall": 1, "offset": 0.3, "width": 2.6, "height": 1.2, "sill": 0.9},
            {"id": "o2", "type": "door", "wall": 3, "offset": 1.1, "width": 1.0, "height": 2.05, "sill": 0,
             "hinge": "start"},
        ],
        furniture=[
            _furniture("f1", "washer", -0.25, 1.6, R0),
            _furniture("f2", "boiler", 0.3, 1.75, R0),
        ],
    ),
    "entrance_a": _room(  # 현관 1.2 × 1.3 m: 현관문, 방으로 가는 문, 신발장
        corners=[[-0.6, 0.75], [0.6, 0.75], [0.6, -0.55], [-0.6, -0.55]],
        camera_h=1.51, ceiling=2.3,
        openings=[
            {"id": "o1", "type": "door", "wall": 2, "offset": 0.15, "width": 0.9, "height": 2.05, "sill": 0,
             "hinge": "start"},
            {"id": "o2", "type": "door", "wall": 0, "offset": 0.2, "width": 0.8, "height": 2.05, "sill": 0,
             "hinge": "end"},
        ],
        furniture=[
            _furniture("f1", "shoe_cabinet", -0.425, 0.1, RM90),
        ],
    ),
    # 9) 합성 집(home_a)의 방: 위쪽 큰 창 너머 베란다, 왼쪽 문 너머 화장실, 아래 현관문(원룸이라 현관이 방과 붙어 있음)
    "home_room": _room(
        corners=[[-1.5, 2.2], [1.5, 2.2], [1.5, -2.0], [-1.5, -2.0]],
        camera_h=1.51, ceiling=2.35,
        openings=[
            {"id": "o1", "type": "window", "wall": 0, "offset": 0.6, "width": 1.8, "height": 1.8, "sill": 0.4},
            {"id": "o2", "type": "door", "wall": 2, "offset": 0.2, "width": 0.9, "height": 2.05, "sill": 0,
             "hinge": "start"},
            {"id": "o3", "type": "door", "wall": 3, "offset": 1.05, "width": 0.75, "height": 2.0, "sill": 0,
             "hinge": "end"},
        ],
        furniture=[
            _furniture("f1", "bed", 0.95, 0.9, R90),
            _furniture("f2", "desk", -1.2, 1.65, RM90, w=1.0),
            _furniture("f3", "wardrobe", -1.2, 0.55, RM90),
            _furniture("f4", "kitchen", -0.3, -1.7, R180, w=1.0),
            _furniture("f5", "fridge", -1.15, -1.675, R180),
            _furniture("f6", "aircon", 1.375, 0.9, R90),
            _furniture("f7", "chair", -0.7, 1.6, 0.3),
        ],
    ),
}

# 여러 공간짜리 합성 집: 작업 파일 v2(web/samples/<이름>.json)로 저장한다. 공간마다 ROOMS의 방을 쓰고 문·창에 to(이어지는 공간)를 붙인다.
# (공간 id, 종류, 이름, ROOMS 이름, {opening id: to})
HOMES = {
    "home_a": {
        "title": "합성 집 — 원룸(방·화장실·베란다)",
        "description": "방 위쪽 큰 창 너머 베란다, 왼쪽 문 너머 화장실, 아래 현관문. 공간마다 정답 방이 들어 있어 바로 배치도를 볼 수 있어요.",
        "spaces": [
            ("s1", "room", "방", "home_room", {"o1": "s3", "o2": "outside", "o3": "s2"}),
            ("s2", "bathroom", "화장실", "bath_a", {"o1": "s1"}),
            ("s3", "balcony", "베란다", "balcony_a", {"o2": "s1"}),
        ],
    },
}

# 벽 장식(방 JSON에는 없는 순수 꾸밈 — 라벨은 그대로 벽). 이어 붙이기에서 맞출 특징점이 되고 실제 방처럼 보이게 한다.
# (종류, 벽 번호, 벽을 따라 잰 가운데 위치 a, 가운데 높이 z, 폭, 높이, 그림 색 번호)
DECOR = {
    "oneroom_a": [
        ("picture", 3, 3.45, 1.55, 0.70, 0.50, 0),
        ("picture", 1, 1.10, 1.45, 0.80, 0.50, 1),
        ("picture", 2, 2.20, 1.50, 0.50, 0.65, 2),
        ("switch", 2, 1.35, 1.20, 0.08, 0.12, 0),
        ("outlet", 3, 3.00, 0.30, 0.08, 0.08, 0),
        ("outlet", 0, 0.50, 0.30, 0.08, 0.08, 0),
        ("outlet", 1, 2.30, 0.30, 0.08, 0.08, 0),
    ],
    "lroom_b": [
        ("picture", 5, 1.60, 1.50, 0.90, 0.60, 0),
        ("picture", 4, 1.80, 1.50, 0.60, 0.80, 1),
        ("picture", 2, 1.20, 1.60, 0.50, 0.40, 2),
        ("switch", 4, 3.55, 1.20, 0.08, 0.12, 0),
        ("outlet", 5, 0.60, 0.30, 0.08, 0.08, 0),
        ("outlet", 1, 2.30, 0.30, 0.08, 0.08, 0),
        ("outlet", 2, 0.40, 0.90, 0.08, 0.08, 0),
    ],
    "small_c": [
        ("picture", 3, 2.30, 1.50, 0.60, 0.45, 2),
        ("picture", 1, 1.00, 1.40, 0.70, 0.45, 0),
        ("switch", 3, 1.25, 1.20, 0.08, 0.12, 0),
        ("outlet", 0, 0.40, 0.30, 0.08, 0.08, 0),
        ("outlet", 2, 2.20, 0.30, 0.08, 0.08, 0),
    ],
    "dorm_d": [
        ("picture", 0, 0.30, 1.60, 0.40, 0.50, 1),
        ("picture", 1, 2.90, 1.40, 0.80, 0.50, 0),
        ("picture", 3, 2.90, 1.50, 0.70, 0.45, 2),
        ("switch", 2, 2.05, 1.20, 0.08, 0.12, 0),
        ("outlet", 0, 2.30, 0.30, 0.08, 0.08, 0),
        ("outlet", 2, 0.75, 0.30, 0.08, 0.08, 0),
    ],
    "dorm_e": [
        ("picture", 1, 1.40, 1.45, 0.90, 0.55, 0),
        ("picture", 0, 2.30, 1.60, 0.40, 0.50, 2),
        ("picture", 5, 3.70, 1.55, 0.60, 0.45, 1),
        ("switch", 4, 1.25, 1.20, 0.08, 0.12, 0),
        ("outlet", 2, 0.90, 0.30, 0.08, 0.08, 0),
    ],
    "bath_a": [
        ("picture", 1, 1.25, 1.40, 0.45, 0.55, 2),   # 세면대 위 거울 자리
        ("switch", 2, 1.15, 1.20, 0.08, 0.12, 0),
        ("outlet", 3, 0.30, 1.10, 0.08, 0.08, 0),
    ],
    "balcony_a": [
        ("outlet", 0, 0.15, 0.30, 0.08, 0.08, 0),
        ("switch", 3, 2.30, 1.20, 0.08, 0.12, 0),
        ("picture", 2, 0.60, 1.50, 0.40, 0.30, 1),
    ],
    "entrance_a": [
        ("switch", 0, 1.10, 1.20, 0.08, 0.12, 0),
        ("picture", 1, 0.65, 1.50, 0.40, 0.50, 0),
        ("outlet", 2, 1.12, 0.30, 0.08, 0.08, 0),
    ],
    "home_room": [
        ("picture", 1, 1.60, 1.55, 0.80, 0.50, 0),
        ("picture", 3, 3.90, 1.50, 0.40, 0.50, 2),
        ("switch", 2, 1.25, 1.20, 0.08, 0.12, 0),
        ("outlet", 1, 3.10, 0.30, 0.08, 0.08, 0),
        ("outlet", 0, 0.30, 0.30, 0.08, 0.08, 0),
    ],
}

SAMPLE_TITLES = {
    "oneroom_a": ("원룸 A — 직사각형 3.3×4.6 m",
                  "문·창 하나, 침대·책상·의자·옷장·싱크대·냉장고가 있는 원룸. 카메라는 가운데에서 비켜 서 있어요."),
    "lroom_b": ("L자 방 B — 모서리 6개",
                "꺾인(직육면체가 아닌) 방. 문 하나, 창 둘, 침대·책상·선반."),
    "small_c": ("작은 방 C — 2.8×3.2 m",
                "천장 2.3 m, 카메라 1.5 m. 옷장·침대·세탁기."),
    "dorm_d": ("기숙사 D — 좁은 2인실 2.6×5.0 m",
               "옷장·책장·침대·책상이 양쪽 벽을 거의 다 가려 바닥 선이 잘 안 보이는 방. 카메라는 침대 사이 통로(1.5 m)."),
    "dorm_e": ("기숙사 E — 화장실이 튀어나온 1인실",
               "현관 옆 화장실 때문에 꺾인 방(모서리 6개). 천장 2.3 m, 카메라 1.5 m."),
    "bath_a": ("화장실 — 1.4×2.0 m",
               "변기·벽걸이 세면대·유리 샤워부스. 좁아서 벽과 바닥이 만나는 선이 아주 아래에 있어요. '화장실' 공간에 넣어 보세요."),
    "balcony_a": ("베란다 — 1.2×3.2 m",
                  "바깥 큰 창, 방으로 가는 유리문, 세탁기·벽걸이 보일러. '베란다' 공간에 넣어 보세요."),
    "entrance_a": ("현관 — 1.2×1.3 m",
                   "현관문과 방으로 가는 문, 신발장. '현관' 공간에 넣어 보세요."),
    "home_room": ("원룸 F — 합성 집의 방 3.0×4.2 m",
                  "큰 창(베란다 쪽)·화장실 문·현관문, 침대·책상·옷장·싱크대·냉장고·벽걸이 에어컨."),
}

# 이어 붙이기 테스트용 촬영(DESIGN §6): 12장, yaw 30° 간격, pitch −10°, 세로 사진
SHOT_ROOM = "oneroom_a"
SHOT_COUNT = 12
SHOT_PITCH = -0.1745
SHOT_W, SHOT_H, SHOT_HFOV = 360, 480, 50.0
SHOT_NOISE_DEG = {"yaw": 2.0, "pitch": 1.5, "roll": 2.0}


# ═════════════════════════ 좌표 (DESIGN §2·§3·§6) ═════════════════════════
def dir_from_angles(theta, phi):
    """§2: d = (cos φ sin θ, cos φ cos θ, sin φ)."""
    theta = np.asarray(theta, float)
    phi = np.asarray(phi, float)
    c = np.cos(phi)
    return np.stack([c * np.sin(theta), c * np.cos(theta), np.sin(phi) * np.ones_like(theta)], axis=-1)


def uv_from_point(x, y, z, cam_h):
    """§3: 점 → (u, v)."""
    theta = math.atan2(x, y)
    phi = math.atan2(z - cam_h, math.hypot(x, y))
    return theta / (2 * math.pi) + 0.5, 0.5 - phi / math.pi


def uv_from_dir(d):
    """방향 벡터(…,3) → (u, v)."""
    d = np.asarray(d, float)
    theta = np.arctan2(d[..., 0], d[..., 1])
    phi = np.arctan2(d[..., 2], np.hypot(d[..., 0], d[..., 1]))
    return theta / (2 * np.pi) + 0.5, 0.5 - phi / np.pi


def camera_basis(yaw, pitch, roll):
    """§6: f = dir(yaw, pitch), r = normalize(f × z), up = r × f, roll은 뒤에서 봐서 시계 방향."""
    f = dir_from_angles(yaw, pitch)
    r = np.cross(f, [0.0, 0.0, 1.0])
    r /= np.linalg.norm(r)
    up = np.cross(r, f)
    c, s = math.cos(roll), math.sin(roll)
    r2 = r * c - up * s
    up2 = r * s + up * c
    return f, r2, up2


def _equirect_row_dirs(width, height):
    """등장방형 픽셀 가운데 광선(행 범위별). width/height는 실제 추적 격자 크기."""
    u = (np.arange(width) + 0.5) / width
    theta = (u - 0.5) * 2 * np.pi
    st, ct = np.sin(theta), np.cos(theta)

    def rows(r0, r1):
        v = (np.arange(r0, r1) + 0.5) / height
        phi = (0.5 - v) * np.pi
        cp, sp = np.cos(phi)[:, None], np.sin(phi)[:, None]
        d = np.empty((r1 - r0, width, 3))
        d[..., 0] = cp * st[None, :]
        d[..., 1] = cp * ct[None, :]
        d[..., 2] = sp
        return d

    return rows


def _shot_row_dirs(yaw, pitch, roll, hfov_deg, width, height, ss=1):
    """§6 사진 광선. ss>1이면 한 픽셀을 ss×ss 개로 나눈 하위 광선(가운데 정렬)."""
    f, r, up = camera_basis(yaw, pitch, roll)
    F = (width / 2) / math.tan(math.radians(hfov_deg) / 2)
    px = (np.arange(width * ss) + 0.5) / ss - width / 2  # = px + 0.5 − W/2

    def rows(r0, r1):
        py = (np.arange(r0, r1) + 0.5) / ss - height / 2  # = py + 0.5 − H/2
        ray = px[None, :, None] * r[None, None, :] - py[:, None, None] * up[None, None, :] + F * f[None, None, :]
        ray /= np.linalg.norm(ray, axis=-1, keepdims=True)
        return ray

    return rows, F


# ═════════════════════════ 방 검사 ═════════════════════════
def signed_area(corners):
    c = np.asarray(corners, float)
    x, y = c[:, 0], c[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def point_in_polygon(x, y, corners):
    """짝홀 규칙(벡터화). x, y는 배열 가능."""
    c = np.asarray(corners, float)
    x = np.asarray(x, float)
    y = np.asarray(y, float)
    inside = np.zeros(np.broadcast(x, y).shape, bool)
    n = len(c)
    for i in range(n):
        x1, y1 = c[i]
        x2, y2 = c[(i + 1) % n]
        crosses = (y1 > y) != (y2 > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xin = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
        inside ^= crosses & (x < xin)
    return inside


def furniture_axes(f):
    """로컬 축: rot은 위에서 보면 시계 방향(yaw와 같은 방향). rot=0이면 폭이 +x, 깊이가 +y."""
    c, s = math.cos(f["rot"]), math.sin(f["rot"])
    return np.array([c, -s]), np.array([s, c])


def furniture_footprint(f):
    ex, ey = furniture_axes(f)
    ctr = np.array([f["x"], f["y"]])
    hw, hd = f["w"] / 2, f["d"] / 2
    return np.array([ctr + sx * hw * ex + sy * hd * ey for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1))])


def validate_room(room):
    """DESIGN §4 약속을 지키는지 확인. 어기면 ValueError."""
    if room.get("format") != "banglog-room" or room.get("version") != 1:
        raise ValueError("format/version이 banglog-room v1이 아님")
    c = np.asarray(room["corners"], float)
    if c.ndim != 2 or c.shape[1] != 2 or len(c) < 3:
        raise ValueError("corners는 [x, y] 3개 이상")
    if signed_area(c) >= 0:
        raise ValueError("corners가 위에서 봐서 시계 방향이 아님(넓이가 음수여야 함)")
    if not point_in_polygon(0.0, 0.0, c):
        raise ValueError("카메라(0,0)가 바닥 다각형 밖에 있음")
    th = np.arctan2(c[:, 0], c[:, 1])
    dth = np.mod(np.roll(th, -1) - th, 2 * np.pi)
    if not (np.all(dth > 0) and abs(dth.sum() - 2 * np.pi) < 1e-6):
        raise ValueError("corners가 θ 증가 순서가 아님(카메라에서 모든 모서리가 보여야 함)")
    h_cam, ceil = room["camera"]["height"], room["ceilingHeight"]
    if not (0 < h_cam < ceil):
        raise ValueError("카메라 높이는 0과 천장 높이 사이")
    n = len(c)
    for op in room.get("openings", []):
        L = float(np.hypot(*(c[(op["wall"] + 1) % n] - c[op["wall"]])))
        if not (0 <= op["wall"] < n) or op["offset"] < 0 or op["offset"] + op["width"] > L + 1e-9:
            raise ValueError(f"{op['id']}: 벽 범위를 벗어남")
        if op["sill"] + op["height"] > ceil + 1e-9:
            raise ValueError(f"{op['id']}: 천장보다 높음")
    for f in room.get("furniture", []):
        fp = furniture_footprint(f)
        # 경계에서 5 mm 안쪽으로 줄여서 검사(3.1416 같은 반올림 각도 허용)
        ctr = fp.mean(axis=0)
        shrunk = ctr + (fp - ctr) * (1 - 0.005 / max(f["w"], f["d"]))
        if not np.all(point_in_polygon(shrunk[:, 0], shrunk[:, 1], c)):
            raise ValueError(f"{f['id']}: 가구가 방 밖으로 나감")
        if furniture_z(f) + f["h"] > ceil + 1e-9:
            raise ValueError(f"{f['id']}: 가구가 천장보다 높음")
        ex, ey = furniture_axes(f)
        rel = -np.array([f["x"], f["y"]])
        if abs(rel @ ex) < f["w"] / 2 and abs(rel @ ey) < f["d"] / 2 and furniture_z(f) < h_cam:
            raise ValueError(f"{f['id']}: 카메라가 가구 위/안에 있음")


# ═════════════════════════ 장면 ═════════════════════════
class Scene:
    """방 JSON을 광선 추적용 배열로 바꿔 둔 것."""

    def __init__(self, room, decor=None):
        validate_room(room)
        self.room = room
        self.decor = list(decor or [])
        self.cam_h = float(room["camera"]["height"])
        self.ceil = float(room["ceilingHeight"])
        c = np.asarray(room["corners"], float)
        self.corners = c
        n = self.n = len(c)
        self.wall_a = c.copy()
        self.wall_e = np.roll(c, -1, axis=0) - c
        self.wall_len = np.hypot(self.wall_e[:, 0], self.wall_e[:, 1])
        # 시계 방향 다각형에서 벽 방향의 오른쪽 = 방 안쪽
        self.wall_n = np.stack([self.wall_e[:, 1], -self.wall_e[:, 0]], axis=1) / self.wall_len[:, None]
        # 모서리 i가 볼록(안쪽 각 < 180°)인지: 시계 방향이면 오른쪽으로 꺾일 때 볼록
        e_prev = np.roll(self.wall_e, 1, axis=0)
        cross = e_prev[:, 0] * self.wall_e[:, 1] - e_prev[:, 1] * self.wall_e[:, 0]
        self.convex = (cross < 0).astype(float)
        # 벽마다 살짝 다른 밝기(모서리가 보이도록)
        self.wall_tint = np.array([1.0 + 0.035 * math.sin(2.3 * i + 0.7) for i in range(n)])
        self.openings = list(room.get("openings", []))
        self.furniture = list(room.get("furniture", []))
        self.boxes = []
        self.glass = []   # 유리 칸막이(샤워부스): 광선을 막지 않고 색만 옅게 입힌다
        for f in self.furniture:
            ex, ey = furniture_axes(f)
            b = {"f": f, "cx": float(f["x"]), "cy": float(f["y"]), "ex": ex, "ey": ey,
                 "hw": f["w"] / 2, "hd": f["d"] / 2, "h": float(solid_height(f)), "z0": furniture_z(f)}
            self.boxes.append(b)
            if f["type"] in SEE_THROUGH:
                self.glass.append(dict(b, h=float(f["h"])))
        # 조명: 창마다 창 앞 0.35 m의 점광원 + 천장 등
        self.lights = []
        for op in self.openings:
            if op["type"] != "window":
                continue
            i = op["wall"]
            u = self.wall_e[i] / self.wall_len[i]
            p2 = self.wall_a[i] + u * (op["offset"] + op["width"] / 2) + self.wall_n[i] * 0.35
            area = op["width"] * op["height"]
            self.lights.append((np.array([p2[0], p2[1], op["sill"] + op["height"] / 2]),
                                0.55 * min(1.3, area / 1.6), 2.8))
        cx, cy = self._centroid()
        if not point_in_polygon(cx, cy, c):
            cx, cy = 0.3, 0.3
        self.lamp = np.array([cx, cy])
        # 등이 카메라 바로 위(0.5 m 안)면 파노라마 맨 위가 크게 일그러지므로 둥근 등은 그리지 않는다(빛은 남김)
        self.lamp_visible = math.hypot(cx, cy) >= 0.5
        self.lights.append((np.array([cx, cy, self.ceil - 0.15]), 0.28, 2.5))

    def _centroid(self):
        c = self.corners
        x, y = c[:, 0], c[:, 1]
        cr = x * np.roll(y, -1) - np.roll(x, -1) * y
        a = cr.sum() / 2
        return float(((x + np.roll(x, -1)) * cr).sum() / (6 * a)), float(((y + np.roll(y, -1)) * cr).sum() / (6 * a))


def _as_scene(room_or_scene, decor=None):
    return room_or_scene if isinstance(room_or_scene, Scene) else Scene(room_or_scene, decor)


# ═════════════════════════ 광선 추적 ═════════════════════════
def cast(scene, d):
    """방향 d(N,3, 단위 벡터)로 카메라 (0,0,h)에서 광선을 쏴서 처음 닿는 것을 찾는다.

    반환(dict, 모두 길이 N):
      kind        보이는 것(KIND_*). 가구가 벽을 가리면 KIND_FURNITURE
      struct      가구를 무시한 방 구조(KIND_FLOOR/CEILING/WALL/DOOR/WINDOW)
      struct_wall 구조가 벽·문·창이면 벽 번호, 아니면 −1
      wall        보이는 것이 벽·문·창이면 벽 번호, 아니면 −1
      opening     보이는 것이 문·창이면 openings 번호, 아니면 −1
      furniture   보이는 것이 가구면 furniture 번호, 아니면 −1
      face        가구 면: 0 = 로컬 ±x(옆), 1 = 로컬 ±y(앞뒤), 2 = 윗면, 아니면 −1
      t           카메라에서 거리(m), P(N,3) 닿은 점, a 벽을 따라 잰 위치(m, 구조 벽일 때)
    """
    d = np.asarray(d, float)
    N = d.shape[0]
    dx, dy, dz = d[:, 0], d[:, 1], d[:, 2]
    h, C = scene.cam_h, scene.ceil

    # 1) 벽: 2D 광선과 선분의 교점(가장 가까운 것)
    t_wall = np.full(N, np.inf)
    wall = np.full(N, -1, np.int32)
    s_wall = np.zeros(N)
    with np.errstate(divide="ignore", invalid="ignore"):
        for i in range(scene.n):
            ax, ay = scene.wall_a[i]
            exx, eyy = scene.wall_e[i]
            denom = dx * eyy - dy * exx
            t = (ax * eyy - ay * exx) / denom
            s = (ax * dy - ay * dx) / denom
            ok = (t > 0) & (s >= -1e-9) & (s <= 1 + 1e-9) & (t < t_wall)
            t_wall[ok] = t[ok]
            wall[ok] = i
            s_wall[ok] = s[ok]

    # 2) 벽 높이에서 바닥/천장 판정
    z_w = h + t_wall * dz
    struct = np.full(N, KIND_WALL, np.int8)
    t_s = t_wall.copy()
    fl = z_w < 0
    ce = z_w > C
    with np.errstate(divide="ignore", invalid="ignore"):
        t_s[fl] = -h / dz[fl]
        t_s[ce] = (C - h) / dz[ce]
    struct[fl] = KIND_FLOOR
    struct[ce] = KIND_CEILING
    on_wall = struct == KIND_WALL
    struct_wall = np.where(on_wall, wall, -1).astype(np.int32)
    a = np.where(on_wall, np.clip(s_wall, 0, 1) * scene.wall_len[np.maximum(wall, 0)], 0.0)

    # 3) 문·창(벽 위의 사각형)
    opening = np.full(N, -1, np.int32)
    for k, op in enumerate(scene.openings):
        m = ((struct_wall == op["wall"]) & (a >= op["offset"]) & (a <= op["offset"] + op["width"])
             & (z_w >= op["sill"]) & (z_w <= op["sill"] + op["height"]))
        struct[m] = KIND_DOOR if op["type"] == "door" else KIND_WINDOW
        opening[m] = k

    # 4) 가구 상자(슬래브 방식, 가까운 것만 남김 = z-버퍼). 상자는 z0(벽걸이 아랫면)부터 z0+h까지.
    kind = struct.copy()
    t_best = t_s.copy()
    furn = np.full(N, -1, np.int32)
    face = np.full(N, -1, np.int8)

    def slab(b):
        ex, ey = b["ex"], b["ey"]
        ox = -b["cx"] * ex[0] - b["cy"] * ex[1]
        oy = -b["cx"] * ey[0] - b["cy"] * ey[1]
        dlx = dx * ex[0] + dy * ex[1]
        dly = dx * ey[0] + dy * ey[1]
        t1 = (-b["hw"] - ox) / dlx
        t2 = (b["hw"] - ox) / dlx
        txn, txf = np.minimum(t1, t2), np.maximum(t1, t2)
        t1 = (-b["hd"] - oy) / dly
        t2 = (b["hd"] - oy) / dly
        tyn, tyf = np.minimum(t1, t2), np.maximum(t1, t2)
        t1 = (b["z0"] - h) / dz
        t2 = (b["z0"] + b["h"] - h) / dz
        tzn, tzf = np.minimum(t1, t2), np.maximum(t1, t2)
        tn = np.maximum(np.maximum(txn, tyn), tzn)
        tf = np.minimum(np.minimum(txf, tyf), tzf)
        return tn, tf, txn, tyn

    with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
        for j, b in enumerate(scene.boxes):
            tn, tf, txn, tyn = slab(b)
            hit = (tn <= tf) & (tn > 1e-9) & (tn < t_best)
            if not hit.any():
                continue
            ax_id = np.where(tn == txn, 0, np.where(tn == tyn, 1, 2)).astype(np.int8)
            kind[hit] = KIND_FURNITURE
            furn[hit] = j
            face[hit] = ax_id[hit]
            t_best[hit] = tn[hit]
        glass = np.zeros(N, bool)
        for b in scene.glass:
            tn, tf, _, _ = slab(b)
            glass |= (tn <= tf) & (tn > 1e-9) & (tn < t_best)

    vis_wall = np.where(kind == KIND_FURNITURE, -1, struct_wall).astype(np.int32)
    vis_open = np.where(kind == KIND_FURNITURE, -1, opening).astype(np.int32)
    P = d * t_best[:, None]
    P[:, 2] += h
    return {"kind": kind, "struct": struct, "struct_wall": struct_wall, "wall": vis_wall,
            "opening": vis_open, "furniture": furn, "face": face, "t": t_best, "P": P, "a": a,
            "t_struct": t_s, "glass": glass}


# ═════════════════════════ 색칠 ═════════════════════════
def _hash2(a, b):
    v = np.sin(a * 127.1 + b * 311.7) * 43758.5453
    return v - np.floor(v)


def _line_cov(e, w, f):
    """폭 w인 선(선 중심에서 거리 e ≥ 0)이 크기 f인 픽셀을 덮는 비율(상자 필터, 앤티에일리어싱)."""
    lo = np.maximum(e - f / 2, -w / 2)
    hi = np.minimum(e + f / 2, w / 2)
    return np.clip(hi - lo, 0, None) / f


def _step(x, f):
    """x > 0 쪽이 1이 되는 부드러운 계단(가장자리 앤티에일리어싱)."""
    return np.clip(x / f + 0.5, 0.0, 1.0)


def _mix(col, w, c):
    c = np.asarray(c, float)
    w = np.asarray(w, float)[:, None]
    return col * (1 - w) + (c[None, :] if c.ndim == 1 else c) * w


def _floor_albedo(x, y, foot):
    """나무 마루: 폭 15 cm 판(+y 방향으로 긴), 엇갈린 이음매, 판마다 다른 색, 결 무늬."""
    pw, pl = 0.15, 1.1
    cx = (x + 0.061) / pw  # 이음매가 카메라 바로 아래(x=0)를 지나지 않게 살짝 밀기
    col = np.floor(cx)
    fx = cx - col
    stag = _hash2(col, 3.7) * pl
    cy = (y + stag) / pl
    row = np.floor(cy)
    fy = cy - row
    pid = _hash2(col, row)
    var_amp = np.clip(pw / (2 * foot), 0, 1)
    tone = 1.0 + (pid - 0.5) * 0.22 * var_amp
    grain_amp = 0.05 * np.clip(0.012 / foot, 0, 1)
    grain = np.sin(2 * np.pi * (x * 41.0 + 0.9 * np.sin(y * 2.1 + pid * 6.3) + pid * 3.0))
    knot = 0.03 * np.clip(0.03 / foot, 0, 1) * np.sin(2 * np.pi * (y * 3.3 + pid * 9.0))
    shade = tone + grain_amp * grain + knot
    warm = np.stack([np.ones_like(pid), 0.98 + 0.04 * pid, 0.95 + 0.08 * pid], axis=1)
    alb = WOOD_COLOR[None, :] * warm * shade[:, None]
    ex = np.minimum(fx, 1 - fx) * pw
    ey = np.minimum(fy, 1 - fy) * pl
    cov = np.maximum(_line_cov(ex, 0.004, foot), _line_cov(ey, 0.004, foot))
    return alb * (1 - 0.5 * cov)[:, None]


def _value_noise(x, y, cell):
    """격자 값 잡음(부드러운 보간, 0~1). 세계 좌표에 붙어 있어 파노라마와 사진에서 같은 무늬가 된다."""
    gx, gy = x / cell, y / cell
    fxl, fyl = np.floor(gx), np.floor(gy)
    fx, fy = gx - fxl, gy - fyl
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    ix, iy = fxl.astype(np.int64), fyl.astype(np.int64)
    v00, v10 = _ihash(ix, iy), _ihash(ix + 1, iy)
    v01, v11 = _ihash(ix, iy + 1), _ihash(ix + 1, iy + 1)
    return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy


def _ihash(ix, iy):
    """정수 격자 해시(0~1). sin 해시보다 빨라 잡음 격자에 쓴다(모든 곱이 int64 안에 들어감)."""
    h = (ix * 374761393 + iy * 668265263) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h ^= h >> 16
    return h * (1.0 / 4294967296.0)


def _wallpaper(wi, a, z, foot):
    """벽지 결: 아주 옅은 여러 크기 얼룩(±2% 안팎)."""
    x = a + 17.3 * wi
    n = 0.014 * (_value_noise(x, z, 0.37) - 0.5) + 0.011 * (_value_noise(x + 5.1, z, 0.11) - 0.5)
    n += 0.010 * np.clip(0.02 / foot, 0, 1) * (_value_noise(x + 9.7, z, 0.035) - 0.5)
    return 1.0 + 2.0 * n


PICTURE_PALETTES = [
    ([0.55, 0.70, 0.86], [0.38, 0.55, 0.32], [0.95, 0.80, 0.35]),  # 하늘·들판·해
    ([0.86, 0.52, 0.36], [0.25, 0.28, 0.45], [0.95, 0.92, 0.85]),  # 노을·바다·달
    ([0.90, 0.88, 0.80], [0.70, 0.25, 0.22], [0.20, 0.35, 0.55]),  # 추상(면 나누기)
]


def _decor_color(kind, s, r, w, h, pal, foot, col):
    """장식 하나의 색. s, r = 장식 안 상대 좌표(0~1, r은 위가 0)."""
    ex = np.minimum(s, 1 - s) * w  # 가장자리까지 거리(m)
    ey = np.minimum(r, 1 - r) * h
    e = np.minimum(ex, ey)
    if kind == "picture":
        top, bottom, accent = (np.array(c) for c in PICTURE_PALETTES[pal % len(PICTURE_PALETTES)])
        art = np.where((r < 0.58)[:, None], top[None, :] * (0.9 + 0.2 * r)[:, None], bottom[None, :])
        sun = _step(0.11 - np.hypot((s - 0.70) * w / h, r - 0.30), foot / h)
        art = _mix(art, sun, accent)
        frame = _step(0.03 - e, foot)
        mat = _step(0.07 - e, foot) * (1 - frame)
        out = _mix(art, mat, [0.95, 0.94, 0.92])
        return _mix(out, frame, [0.20, 0.15, 0.12])
    # 스위치·콘센트: 흰 판 + 가는 테두리 + 버튼/구멍
    out = _mix(col, _step(e, foot), [0.95, 0.95, 0.94])
    out *= (1 - 0.35 * _line_cov(e, 0.004, foot))[:, None]
    if kind == "switch":
        btn = _step(0.022 - np.abs((s - 0.5) * w), foot) * _step(0.035 - np.abs((r - 0.5) * h), foot)
        out *= (1 - 0.10 * btn)[:, None]
    else:
        hole = _step(0.006 - np.minimum(np.hypot((s - 0.33) * w, (r - 0.5) * h),
                                        np.hypot((s - 0.67) * w, (r - 0.5) * h)), foot)
        out = _mix(out, hole, [0.15, 0.15, 0.15])
    return out


def _dist_to_walls(scene, x, y):
    dmin = np.full(x.shape, np.inf)
    for i in range(scene.n):
        ax, ay = scene.wall_a[i]
        exx, eyy = scene.wall_e[i]
        L2 = exx * exx + eyy * eyy
        s = np.clip(((x - ax) * exx + (y - ay) * eyy) / L2, 0, 1)
        dmin = np.minimum(dmin, np.hypot(x - ax - s * exx, y - ay - s * eyy))
    return dmin


def _sky(dz):
    """창밖: 시선 고도에 따른 하늘(위로 갈수록 파랗게), 지평선 아래는 흐린 건물·나무색."""
    phi = np.arcsin(np.clip(dz, -1, 1))
    horizon = np.array([0.93, 0.96, 0.99])
    zenith = np.array([0.60, 0.76, 0.94])
    ground = np.array([0.70, 0.75, 0.70])
    up = np.clip(phi / 0.7, 0, 1)
    dn = np.clip(-phi / 0.35, 0, 1)
    col = _mix(np.tile(horizon, (len(phi), 1)), up, zenith)
    return _mix(col, dn * (phi < 0), ground)


def _furniture_albedo(b, lx, ly, z, axis, foot):
    """가구 종류별 색 + 앞면 장식. 앞면 = 로컬 −y 면(벽에 붙이면 방 안을 향함)."""
    f = b["f"]
    t = f["type"]
    hw, hd, h = b["hw"], b["hd"], b["h"]
    k = len(lx)
    top = axis == 2
    front = (axis == 1) & (ly < 0)
    side = axis == 0
    fu = np.where(side, ly, lx)  # 면의 가로 좌표
    fhalf = np.where(side, hd, hw)
    ones = np.ones(k)

    def base(c):
        return np.tile(np.asarray(c, float), (k, 1))

    if t == "bed":
        col = base([0.50, 0.37, 0.27])  # 나무 틀
        upper = np.where(top, 1.0, _step(z - 0.28, foot))
        col = _mix(col, upper, [0.84, 0.85, 0.89])  # 이불
        pil = top * _step(lx - (hw - 0.55), foot) * _step(hd - 0.10 - np.abs(ly), foot)
        col = _mix(col, pil, [0.96, 0.96, 0.97])  # 베개(로컬 +x 끝)
        fold = _line_cov(np.abs(lx - (hw - 0.62)), 0.03, foot) * (top | ((~top) & (z > 0.28)))
        col *= (1 - 0.18 * fold)[:, None]
    elif t == "desk":
        col = base([0.72, 0.58, 0.42])
        slab = (~top) * _step(z - (h - 0.035), foot)
        col = _mix(col, slab, [0.45, 0.33, 0.24])
        knee = (front | side) * _step(fhalf - 0.06 - np.abs(fu), foot) * _step(h - 0.10 - z, foot)
        col = _mix(col, knee, [0.17, 0.15, 0.14])  # 다리 사이 빈 곳(그늘)
    elif t == "chair":
        col = base([0.38, 0.44, 0.56])  # 파란 회색 천
        seat = np.where(top, 0.0, _step(z - 0.42, foot) * _step(0.49 - z, foot))
        col = _mix(col, seat, [0.62, 0.64, 0.68])
        under = (~top) * _step(0.42 - z, foot) * _step(fhalf - 0.045 - np.abs(fu), foot)
        col = _mix(col, under, [0.30, 0.27, 0.24])  # 의자 다리 사이로 보이는 그늘진 바닥
        back = (~top) * _step(z - 0.49, foot) * _step(fhalf - 0.06 - np.abs(fu), foot) * (axis == 1)
        col *= (1 - 0.12 * back)[:, None]  # 등받이 판
    elif t == "wardrobe":
        col = base([0.88, 0.85, 0.80])
        split = front * _line_cov(np.abs(lx), 0.01, foot)
        col *= (1 - 0.55 * split)[:, None]
        hdl = front * _step(0.05 - np.abs(np.abs(lx) - 0.05), foot) * (np.abs(np.abs(lx) - 0.05) < 0.0075) \
            * _step(z - 0.90, foot) * _step(1.25 - z, foot)
        col = _mix(col, hdl, [0.36, 0.34, 0.31])
        plinth = (~top) * _step(0.07 - z, foot)
        col = _mix(col, plinth, [0.58, 0.55, 0.51])
    elif t == "shelf":
        frame = np.array([0.62, 0.47, 0.33])
        col = base(frame)
        inner = front * _step(hw - 0.03 - np.abs(lx), foot) * _step(z - 0.06, foot) * _step(h - 0.03 - z, foot)
        pitch_ = 0.42
        zz = z - 0.06
        level = np.floor(zz / pitch_)
        zin = zz - level * pitch_ - 0.025
        board = zin < 0
        cell = np.floor((lx + hw) / 0.035)
        book_h = 0.18 + 0.14 * _hash2(cell, level)
        has_book = _hash2(cell, level + 7.0) > 0.3
        palette = np.array([[0.62, 0.20, 0.18], [0.20, 0.35, 0.55], [0.85, 0.80, 0.68],
                            [0.25, 0.45, 0.30], [0.75, 0.55, 0.20], [0.35, 0.30, 0.40]])
        bc = palette[(_hash2(cell, level + 3.0) * len(palette)).astype(int) % len(palette)]
        interior = np.where((has_book & (zin >= 0) & (zin < book_h))[:, None], bc, [0.20, 0.16, 0.13])
        interior = np.where(board[:, None], frame[None, :], interior)
        col = col * (1 - inner)[:, None] + interior * inner[:, None]
    elif t == "kitchen":
        col = base([0.90, 0.90, 0.88])
        counter = np.where(top, 1.0, _step(z - (h - 0.04), foot))
        col = _mix(col, counter, [0.30, 0.30, 0.32])
        sink = top * _step(0.25 - np.abs(lx + 0.30), foot) * _step(0.20 - np.abs(ly), foot)
        col = _mix(col, sink, [0.62, 0.63, 0.66])
        rim = top * _line_cov(np.abs(np.maximum(np.abs(lx + 0.30) - 0.25, np.abs(ly) - 0.20)), 0.012, foot)
        col *= (1 - 0.4 * rim)[:, None]
        cook = top * _step(0.20 - np.abs(lx - 0.45), foot) * _step(0.22 - np.abs(ly), foot)
        col = _mix(col, cook, [0.07, 0.07, 0.08])
        dl = np.abs(((lx + hw) / 0.4) - np.round((lx + hw) / 0.4)) * 0.4  # 40 cm 문짝 경계까지 거리
        doors = front * (z < h - 0.04) * np.maximum(_line_cov(dl, 0.007, foot),
                                                     _line_cov(np.abs(z - (h - 0.22)), 0.007, foot))
        col *= (1 - 0.5 * doors)[:, None]
        plinth = (~top) * _step(0.10 - z, foot)
        col = _mix(col, plinth, [0.36, 0.34, 0.33])
    elif t == "fridge":
        col = base([0.80, 0.81, 0.82])
        zs = h * 0.63
        split = front * _line_cov(np.abs(z - zs), 0.012, foot)
        col *= (1 - 0.55 * split)[:, None]
        hx = -hw + 0.06
        hdl = front * _step(0.012 - np.abs(lx - hx), foot) * (
            (_step(z - (zs - 0.45), foot) * _step(zs - 0.08 - z, foot))
            + (_step(z - (zs + 0.08), foot) * _step(zs + 0.35 - z, foot)))
        col = _mix(col, np.clip(hdl, 0, 1), [0.50, 0.50, 0.53])
    elif t == "washer":
        col = base([0.92, 0.92, 0.92])
        rr = np.hypot(lx, z - h * 0.45)
        ring = front * _step(0.21 - rr, foot)
        col = _mix(col, ring, [0.68, 0.69, 0.71])
        glass = front * _step(0.16 - rr, foot)
        col = _mix(col, glass, [0.17, 0.19, 0.23])
        panel = front * _step(z - (h - 0.12), foot)
        col = _mix(col, panel, [0.82, 0.82, 0.84])
        disp = panel * _step(0.08 - np.abs(lx - 0.12), foot) * _step(0.03 - np.abs(z - (h - 0.06)), foot)
        col = _mix(col, disp, [0.12, 0.14, 0.16])
    elif t in ("toilet", "basin", "bathtub", "shower"):
        col = base([0.95, 0.95, 0.94])  # 흰 도기
        if t == "toilet":
            tank = _step(ly - (hd - 0.18), foot) * (top | (z > h - 0.30))
            col = _mix(col, tank, [0.90, 0.90, 0.90])
            seat = top * _line_cov(np.abs(np.hypot(lx / 0.17, (ly + 0.08) / 0.22) - 1.0) * 0.18, 0.012, foot)
            col *= (1 - 0.45 * seat)[:, None]
        elif t == "basin":
            bowl = top * _step(1.0 - np.hypot(lx / (hw - 0.07), ly / (hd - 0.08)), foot * 4)
            col = _mix(col, bowl, [0.80, 0.82, 0.84])
            tap = top * _step(0.03 - np.hypot(lx, ly - (hd - 0.06)), foot)
            col = _mix(col, tap, [0.55, 0.56, 0.58])
        elif t == "bathtub":
            inner = top * _step(hw - 0.08 - np.abs(lx), foot) * _step(hd - 0.08 - np.abs(ly), foot)
            col = _mix(col, inner, [0.84, 0.87, 0.89])
    elif t == "shoe_cabinet":
        col = base([0.80, 0.72, 0.60])
        split = front * _line_cov(np.abs(lx), 0.008, foot)
        col *= (1 - 0.5 * split)[:, None]
        plinth = (~top) * _step(0.06 - z, foot)
        col = _mix(col, plinth, [0.55, 0.50, 0.44])
    elif t == "boiler":
        col = base([0.91, 0.91, 0.90])
        disp = front * _step(0.07 - np.abs(lx), foot) * _step(0.04 - np.abs(z - h * 0.62), foot)
        col = _mix(col, disp, [0.15, 0.20, 0.22])
        pipes = (~top) * _step(0.04 - z, foot)
        col = _mix(col, pipes, [0.55, 0.55, 0.56])
    elif t == "aircon":
        col = base([0.96, 0.96, 0.95])
        vent = front * _step(0.06 - z, foot) * _step(hw - 0.05 - np.abs(lx), foot)
        col = _mix(col, vent, [0.30, 0.31, 0.33])
    else:
        other = {"table": [0.66, 0.50, 0.35], "sofa": [0.42, 0.47, 0.55], "tv": [0.08, 0.08, 0.09]}
        col = base(other.get(t, [0.60, 0.60, 0.60]))

    # 면별 밝기(옆면·윗면을 어둡게 해서 상자 모양이 읽히게) + 모서리 선 + 바닥 가까이 그늘
    face_f = np.where(side, 0.78, np.where(top, 0.86, 1.0))
    e = np.where(top, np.minimum(hw - np.abs(lx), hd - np.abs(ly)),
                 np.minimum(fhalf - np.abs(fu), np.minimum(z, h - z)))
    edge = _line_cov(np.maximum(e, 0), 0.014, foot)
    col = col * (face_f * (1 - 0.35 * edge))[:, None]
    col = col * np.where(top, ones, 1 - 0.25 * np.exp(-z / 0.06))[:, None]
    return col


def shade(scene, hit, d, pix_ang):
    """광선 추적 결과를 색(N,3)으로. pix_ang = 한 하위 픽셀의 각도(라디안)."""
    d = np.asarray(d, float)
    N = d.shape[0]
    kind, P, t = hit["kind"], hit["P"], hit["t"]
    alb = np.zeros((N, 3))
    nrm = np.zeros((N, 3))
    ao = np.ones(N)
    emis_w = np.zeros(N)
    emis_c = np.zeros((N, 3))
    h, C = scene.cam_h, scene.ceil

    # ── 바닥 ──
    idx = np.nonzero(kind == KIND_FLOOR)[0]
    if idx.size:
        x, y = P[idx, 0], P[idx, 1]
        foot = t[idx] * pix_ang / np.maximum(-d[idx, 2], 0.05)
        alb[idx] = _floor_albedo(x, y, foot)
        nrm[idx, 2] = 1.0
        dw = _dist_to_walls(scene, x, y)
        ao[idx] *= 1 - 0.28 * np.exp(-dw / 0.10)

    # ── 천장(+ 가운데 둥근 등) ──
    idx = np.nonzero(kind == KIND_CEILING)[0]
    if idx.size:
        x, y = P[idx, 0], P[idx, 1]
        foot = t[idx] * pix_ang / np.maximum(d[idx, 2], 0.05)
        col = np.tile(CEILING_COLOR, (idx.size, 1))
        nrm[idx, 2] = -1.0
        dw = _dist_to_walls(scene, x, y)
        ao[idx] *= (1 - 0.14 * np.exp(-dw / 0.12)) * CEILING_BOUNCE
        if scene.lamp_visible:
            rr = np.hypot(x - scene.lamp[0], y - scene.lamp[1])
            col = _mix(col, _step(0.19 - rr, foot), [0.78, 0.78, 0.77])
            emis_w[idx] = _step(0.16 - rr, foot)
            emis_c[idx] = [1.0, 0.99, 0.95]
        alb[idx] = col

    # ── 벽·문·창 ──
    idx = np.nonzero((kind == KIND_WALL) | (kind == KIND_DOOR) | (kind == KIND_WINDOW))[0]
    if idx.size:
        wi = hit["wall"][idx]
        a = hit["a"][idx]
        z = P[idx, 2]
        n2 = scene.wall_n[wi]
        nrm[idx, 0] = n2[:, 0]
        nrm[idx, 1] = n2[:, 1]
        cosang = np.abs(d[idx, 0] * n2[:, 0] + d[idx, 1] * n2[:, 1])
        foot = t[idx] * pix_ang / np.maximum(cosang, 0.05)
        L = scene.wall_len[wi]
        col = WALL_COLOR[None, :] * (scene.wall_tint[wi] * _wallpaper(wi, a, z, foot))[:, None]
        # 장식(그림·스위치·콘센트) — 벽 라벨은 그대로
        for kd, dw_, dac, dzc, dwid, dhei, dpal in scene.decor:
            m = (wi == dw_) & (np.abs(a - dac) < dwid / 2) & (np.abs(z - dzc) < dhei / 2)
            if m.any():
                s_ = (a[m] - (dac - dwid / 2)) / dwid
                r_ = ((dzc + dhei / 2) - z[m]) / dhei
                col[m] = _decor_color(kd, s_, r_, dwid, dhei, dpal, foot[m], col[m])
        # 걸레받이(어두운 띠) + 윗선 하이라이트
        bb = _step(BASEBOARD_H - z, foot)
        col = _mix(col, bb, BASEBOARD_COLOR)
        col *= (1 + 0.25 * _line_cov(np.abs(z - (BASEBOARD_H - 0.005)), 0.008, foot))[:, None]
        # 천장 몰딩(밝은 띠) + 아래 가는 그늘선
        cr = _step(z - (C - CROWN_H), foot)
        col = _mix(col, cr, CROWN_COLOR * 1.0)
        col *= (1 - 0.45 * _line_cov(np.abs(z - (C - CROWN_H)), 0.010, foot))[:, None]
        occ = (1 - 0.20 * np.exp(-z / 0.12)) * (1 - 0.10 * np.exp(-(C - z) / 0.12))
        occ *= 1 - 0.14 * scene.convex[wi] * np.exp(-a / 0.16)
        occ *= 1 - 0.14 * scene.convex[(wi + 1) % scene.n] * np.exp(-(L - a) / 0.16)
        ew = np.zeros(idx.size)
        ec = np.zeros((idx.size, 3))
        op_idx = hit["opening"][idx]
        for k, op in enumerate(scene.openings):
            m = op_idx == k
            if not m.any():
                continue
            la = a[m] - op["offset"]
            lz = z[m] - op["sill"]
            W_, H_ = op["width"], op["height"]
            fm = foot[m]
            if op["type"] == "door":
                fw = 0.06
                e_leaf = np.minimum(np.minimum(la - fw, W_ - fw - la), H_ - fw - lz)
                leaf = _step(e_leaf, fm)
                c2 = _mix(np.tile(DOOR_FRAME_COLOR, (m.sum(), 1)), leaf, DOOR_LEAF_COLOR)
                c2 *= (1 - 0.6 * _line_cov(np.abs(e_leaf), 0.012, fm))[:, None]
                c2 *= (1 - 0.18 * leaf * _line_cov(np.abs(e_leaf - 0.13), 0.010, fm))[:, None]  # 판 장식선
                lh = la if op.get("hinge", "start") == "start" else W_ - la  # 경첩에서 잰 거리
                latch = W_ - fw - 0.08
                ros = _step(0.03 - np.abs(lh - latch), fm) * _step(0.045 - np.abs(lz - 1.0), fm)
                lever = _step(lh - (latch - 0.13), fm) * _step(latch + 0.01 - lh, fm) \
                    * _step(0.013 - np.abs(lz - 1.0), fm)
                c2 = _mix(c2, np.clip(ros + lever, 0, 1), HANDLE_COLOR)
                col[m] = c2
                occ[m] = (1 - 0.12 * np.exp(-lz / 0.10))
            else:
                fw = 0.05
                e_glass = np.minimum(np.minimum(la - fw, W_ - fw - la), np.minimum(lz - fw * 1.5, H_ - fw - lz))
                glass = _step(e_glass, fm)
                bar = np.maximum(_line_cov(np.abs(la - W_ / 2), 0.045, fm), _line_cov(np.abs(lz - H_ / 2), 0.045, fm))
                glass = glass * (1 - bar)
                e_out = np.minimum(np.minimum(la, W_ - la), np.minimum(lz, H_ - lz))  # 창틀 바깥 경계까지
                c2 = np.tile(WINDOW_FRAME_COLOR, (m.sum(), 1))
                c2 *= (1 - 0.40 * _line_cov(e_out, 0.012, fm) - 0.25 * _line_cov(np.abs(e_glass), 0.006, fm))[:, None]
                col[m] = c2
                ew[m] = glass
                ec[m] = _sky(d[idx[m], 2]) * (1.0 + 0.04 * np.clip(lz / H_, 0, 1))[:, None]
                occ[m] = 1.0
        alb[idx] = col
        ao[idx] *= occ
        emis_w[idx] = np.maximum(emis_w[idx], ew)
        emis_c[idx] = np.where(ew[:, None] > 0, ec, emis_c[idx])

    # ── 가구 근처 접촉 그늘(바닥·벽) ──
    sidx = np.nonzero((kind == KIND_FLOOR) | (kind == KIND_WALL) | (kind == KIND_DOOR))[0]
    if sidx.size:
        sx, sy, sz = P[sidx, 0], P[sidx, 1], P[sidx, 2]
        for b in scene.boxes:
            # 상자에서 0.6 m 넘게 떨어진 점은 그늘이 0.3% 미만이라 건너뜀
            reach = math.hypot(b["hw"], b["hd"]) + 0.6
            near = np.nonzero((np.abs(sx - b["cx"]) < reach) & (np.abs(sy - b["cy"]) < reach)
                              & (sz < b["z0"] + b["h"] + 0.6) & (sz > b["z0"] - 0.6))[0]
            if not near.size:
                continue
            rx = sx[near] - b["cx"]
            ry = sy[near] - b["cy"]
            lx = rx * b["ex"][0] + ry * b["ex"][1]
            ly = rx * b["ey"][0] + ry * b["ey"][1]
            qx = np.maximum(np.abs(lx) - b["hw"], 0)
            qy = np.maximum(np.abs(ly) - b["hd"], 0)
            qz = np.maximum(np.maximum(sz[near] - (b["z0"] + b["h"]), b["z0"] - sz[near]), 0)
            dist = np.sqrt(qx * qx + qy * qy + qz * qz)
            ao[sidx[near]] *= 1 - 0.38 * np.exp(-dist / 0.10)

    # ── 가구 ──
    fidx = np.nonzero(kind == KIND_FURNITURE)[0]
    if fidx.size:
        fj = hit["furniture"][fidx]
        for j, b in enumerate(scene.boxes):
            sel = fidx[fj == j]
            if not sel.size:
                continue
            rx = P[sel, 0] - b["cx"]
            ry = P[sel, 1] - b["cy"]
            lx = rx * b["ex"][0] + ry * b["ex"][1]
            ly = rx * b["ey"][0] + ry * b["ey"][1]
            z = P[sel, 2] - b["z0"]  # 상자 안 높이(벽걸이는 아랫면부터)
            axis = hit["face"][sel]
            nx = np.where(axis == 0, np.sign(lx) * b["ex"][0], np.where(axis == 1, np.sign(ly) * b["ey"][0], 0.0))
            ny = np.where(axis == 0, np.sign(lx) * b["ex"][1], np.where(axis == 1, np.sign(ly) * b["ey"][1], 0.0))
            nz = np.where(axis == 2, 1.0, 0.0)
            nrm[sel] = np.stack([nx, ny, nz], axis=1)
            cosang = np.abs(d[sel] * nrm[sel]).sum(axis=1)
            foot = t[sel] * pix_ang / np.maximum(cosang, 0.05)
            alb[sel] = _furniture_albedo(b, lx, ly, z, axis, foot)

    # ── 조명: 주변광 + 램버트(창 빛, 천장 등) × 거리 감쇠 ──
    light = np.full(N, AMBIENT)
    for pos, inten, fall in scene.lights:
        lv = pos[None, :] - P
        dist = np.linalg.norm(lv, axis=1)
        ndl = np.maximum((nrm * lv).sum(axis=1) / np.maximum(dist, 1e-6), 0)
        light += inten * ndl / (1 + (dist / fall) ** 2)
    col = alb * (light * ao)[:, None]
    col = col * (1 - emis_w)[:, None] + emis_c * emis_w[:, None]
    # 유리 칸막이 너머: 옅은 청록 빛과 반사로 유리가 있는 것이 보이게(라벨은 그대로 뒤의 벽·바닥)
    g = hit.get("glass")
    if g is not None and g.any():
        col[g] = col[g] * np.array([0.84, 0.92, 0.95]) + 0.05
    return col


# ═════════════════════════ 그리기 ═════════════════════════
def _render_grid(scene, row_dirs, out_w, out_h, ss, pix_ang):
    """하위 격자(out×ss)로 추적·색칠한 뒤 ss×ss 평균(상자 필터)으로 줄인다."""
    Wf, Hf = out_w * ss, out_h * ss
    rows_per = max(1, CHUNK_RAYS // Wf // ss) * ss
    img = np.empty((out_h, out_w, 3), np.float32)
    for r0 in range(0, Hf, rows_per):
        r1 = min(Hf, r0 + rows_per)
        d = row_dirs(r0, r1).reshape(-1, 3)
        hit = cast(scene, d)
        rgb = shade(scene, hit, d, pix_ang)
        img[r0 // ss:r1 // ss] = rgb.reshape((r1 - r0) // ss, ss, out_w, ss, 3).mean(axis=(1, 3))
    return img


LABEL_KEYS = ("kind", "struct", "struct_wall", "wall", "opening", "furniture", "face", "t", "t_struct")


def _labels_grid(scene, row_dirs, out_w, out_h):
    """픽셀 가운데 광선의 라벨(dict of (H,W) 배열)."""
    rows_per = max(1, CHUNK_RAYS // out_w)
    out = {}
    for r0 in range(0, out_h, rows_per):
        r1 = min(out_h, r0 + rows_per)
        hit = cast(scene, row_dirs(r0, r1).reshape(-1, 3))
        for key in LABEL_KEYS:
            if key not in out:
                out[key] = np.empty((out_h, out_w), hit[key].dtype)
            out[key][r0:r1] = hit[key].reshape(r1 - r0, out_w)
    return out


def _finish(img, seed, noise):
    rng = np.random.default_rng(seed)
    if noise > 0:
        img = img + rng.normal(0.0, noise, img.shape).astype(np.float32)
    return (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)


def equirect_labels(room, width=PANO_W, height=None):
    scene = _as_scene(room)
    height = height or width // 2
    return _labels_grid(scene, _equirect_row_dirs(width, height), width, height)


def render(room, width=PANO_W, height=None, ss=2, return_labels=False, seed=0, noise=0.010, decor=None):
    """등장방형 파노라마(H,W,3 uint8). return_labels=True면 (그림, 라벨). room은 방 JSON 또는 Scene."""
    scene = _as_scene(room, decor)
    height = height or width // 2
    pix_ang = 2 * np.pi / (width * ss)
    img = _render_grid(scene, _equirect_row_dirs(width * ss, height * ss), width, height, ss, pix_ang)
    img = _finish(img, seed, noise)
    if return_labels:
        return img, equirect_labels(scene, width, height)
    return img


def shot_labels(room, yaw, pitch, roll, hfov, width, height):
    scene = _as_scene(room)
    rows, _ = _shot_row_dirs(yaw, pitch, roll, hfov, width, height, 1)
    return _labels_grid(scene, rows, width, height)


def render_shot(room, yaw, pitch, roll, hfov, width, height, ss=2, return_labels=False, seed=0, noise=0.010,
                decor=None):
    """DESIGN §6 카메라로 찍은 사진(H,W,3 uint8). yaw/pitch/roll은 라디안, hfov는 도."""
    scene = _as_scene(room, decor)
    rows, F = _shot_row_dirs(yaw, pitch, roll, hfov, width, height, ss)
    img = _render_grid(scene, rows, width, height, ss, 1.0 / (F * ss))
    img = _finish(img, seed, noise)
    if return_labels:
        return img, shot_labels(scene, yaw, pitch, roll, hfov, width, height)
    return img


# ═════════════════════════ 파일 만들기 ═════════════════════════
def _seed(name):
    return zlib.crc32(name.encode("utf-8"))


def _save_jpeg(arr, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr, "RGB").save(path, "JPEG", quality=90)


def _write_json(obj, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def shot_plan(count=SHOT_COUNT, seed=None):
    """12장의 (명목값, 실제값). 실제값 = 명목값 + 정해진 잡음(±2°, ±1.5°, ±2°), 소수 6자리."""
    rng = np.random.default_rng(_seed("shots_" + SHOT_ROOM) if seed is None else seed)
    plan = []
    for k in range(count):
        yaw_deg = 360.0 * k / count
        ny = math.radians(yaw_deg)
        dyaw = math.radians(rng.uniform(-1, 1) * SHOT_NOISE_DEG["yaw"])
        dpitch = math.radians(rng.uniform(-1, 1) * SHOT_NOISE_DEG["pitch"])
        droll = math.radians(rng.uniform(-1, 1) * SHOT_NOISE_DEG["roll"])
        yaw = (ny + dyaw + math.pi) % (2 * math.pi) - math.pi  # θ와 같은 범위 [−π, π)
        plan.append({
            "yaw": round(yaw, 6), "pitch": round(SHOT_PITCH + dpitch, 6), "roll": round(droll, 6),
            "nominal": {"yaw": round((ny + math.pi) % (2 * math.pi) - math.pi, 6), "pitch": SHOT_PITCH, "roll": 0.0},
        })
    return plan


def make_home(name):
    """HOMES[name] → 작업 파일 v2(dict). 공간 방은 ROOMS 그대로 + 문·창 to."""
    home = HOMES[name]
    spaces = []
    for sid, stype, sname, room_name, links in home["spaces"]:
        room = json.loads(json.dumps(ROOMS[room_name]))
        for op in room["openings"]:
            if op["id"] in links:
                op["to"] = links[op["id"]]
        spaces.append({"id": sid, "type": stype, "name": sname, "room": room,
                       "panoSource": "sample", "pano": f"{room_name}.jpg"})
    return {"app": "banglog-scan", "version": 2, "userHeight": 180, "spaces": spaces,
            "currentSpace": spaces[0]["id"]}


def generate(verbose=True):
    t_all = time.perf_counter()
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    index = {"format": "banglog-samples", "version": 1, "samples": []}
    for name, room in ROOMS.items():
        room = json.loads(json.dumps(room))  # JSON으로 저장되는 값 그대로 그린다
        t0 = time.perf_counter()
        img = render(Scene(room, DECOR.get(name)), PANO_W, PANO_H, ss=2, seed=_seed(name))
        dt = time.perf_counter() - t0
        _save_jpeg(img, SAMPLES_DIR / f"{name}.jpg")
        _write_json(room, SAMPLES_DIR / f"{name}.json")
        title, desc = SAMPLE_TITLES[name]
        index["samples"].append({"id": name, "title": title, "description": desc,
                                 "image": f"{name}.jpg", "room": f"{name}.json",
                                 "width": PANO_W, "height": PANO_H})
        if verbose:
            print(f"[pano] {name}: {PANO_W}x{PANO_H} ss=2 렌더 {dt:.2f}s → web/samples/{name}.jpg")

    # 여러 공간짜리 합성 집 = 작업 파일 v2. 사진은 위에서 그린 공간별 jpg를 파일 이름으로 가리킨다(앱이 samples/ 기준으로 받음).
    index["homes"] = []
    for name, home in HOMES.items():
        _write_json(make_home(name), SAMPLES_DIR / f"{name}.json")
        index["homes"].append({"id": name, "title": home["title"], "description": home["description"],
                               "image": f"{home['spaces'][0][3]}.jpg", "project": f"{name}.json"})
        if verbose:
            print(f"[home] {name}: 공간 {len(home['spaces'])}개 → web/samples/{name}.json")
    _write_json(index, SAMPLES_DIR / "index.json")

    # 이어 붙이기용 사진
    room = json.loads(json.dumps(ROOMS[SHOT_ROOM]))
    scene = Scene(room, DECOR.get(SHOT_ROOM))
    out_dir = FIXTURES_DIR / f"shots_{SHOT_ROOM}"
    out_dir.mkdir(parents=True, exist_ok=True)
    shots = []
    t0 = time.perf_counter()
    for k, p in enumerate(shot_plan()):
        fname = f"shot_{k:02d}.jpg"
        img = render_shot(scene, p["yaw"], p["pitch"], p["roll"], SHOT_HFOV, SHOT_W, SHOT_H, ss=2,
                          seed=_seed(f"{SHOT_ROOM}_{k}"))
        _save_jpeg(img, out_dir / fname)
        shots.append({"image": fname, "yaw": p["yaw"], "pitch": p["pitch"], "roll": p["roll"],
                      "hfov": SHOT_HFOV, "width": SHOT_W, "height": SHOT_H, "nominal": p["nominal"]})
    dt = time.perf_counter() - t0
    _write_json({
        "room": SHOT_ROOM,
        "roomJson": f"../../../web/samples/{SHOT_ROOM}.json",
        "pano": f"../../../web/samples/{SHOT_ROOM}.jpg",
        "note": "yaw/pitch/roll = 실제로 찍은 방향(라디안, 정답). nominal = 가이드가 의도한 방향(잡음 전). "
                "hfov는 도. 광선 식은 docs/DESIGN.md 6장.",
        "shots": shots,
    }, out_dir / "shots.json")
    if verbose:
        print(f"[shots] {SHOT_ROOM}: {len(shots)}장 {SHOT_W}x{SHOT_H} hfov {SHOT_HFOV:g}° 렌더 {dt:.2f}s "
              f"→ tests/fixtures/shots_{SHOT_ROOM}/")
        print(f"[done] 전체 {time.perf_counter() - t_all:.2f}s")


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    generate()
