"""파노라마·방 좌표 변환 (Project/docs/DESIGN.md 2·3장과 같은 식).

Created: 2026-11-27

- 픽셀 (x, y) → u = (x + 0.5) / W, v = (y + 0.5) / H
- 방위 θ = (u − 0.5)·2π, 고도 φ = (0.5 − v)·π
- 세계 좌표: x 오른쪽, y 앞(파노라마 가운데), z 위, 바닥 z = 0, 카메라 (0, 0, h_cam)
"""
import math

import numpy as np


def pixel_to_uv(x, y, width, height):
    """픽셀 좌표(픽셀 중심이 정수, HorizonNet의 coorx·coory와 같은 기준) → DESIGN 정규화 좌표 (u, v).

    u는 [0, 1)로 감싸고(이음매를 넘으면 반대편으로), v는 [0, 1]로 자른다.
    """
    u = np.mod((np.asarray(x, dtype=np.float64) + 0.5) / width, 1.0)
    v = np.clip((np.asarray(y, dtype=np.float64) + 0.5) / height, 0.0, 1.0)
    return u, v


def uv_to_angles(u, v):
    """(u, v) → (θ, φ) 라디안."""
    return (np.asarray(u) - 0.5) * 2 * math.pi, (0.5 - np.asarray(v)) * math.pi


def world_to_uv(x, y, z, cam_height):
    """세계 좌표의 점 → (u, v). DESIGN 3장 '점 → 파노라마'."""
    theta = math.atan2(x, y)
    phi = math.atan2(z - cam_height, math.hypot(x, y))
    return (theta / (2 * math.pi) + 0.5) % 1.0, 0.5 - phi / math.pi


def floor_uv_to_xy(u, v_floor, cam_height):
    """바닥 모서리 (u, vFloor) → 바닥 위 점 (x, y). 지평선 아래(v > 0.5)여야 한다."""
    theta, phi = uv_to_angles(u, v_floor)
    if phi >= 0:
        raise ValueError("floor point must be below the horizon")
    r = cam_height / math.tan(-phi)
    return r * math.sin(theta), r * math.cos(theta)


def ceiling_height(u, v_floor, v_ceil, cam_height):
    """같은 θ의 바닥·천장 모서리로 천장 높이(m)를 구한다. DESIGN 3장."""
    _, phi_f = uv_to_angles(u, v_floor)
    _, phi_c = uv_to_angles(u, v_ceil)
    r = cam_height / math.tan(-phi_f)
    return cam_height + r * math.tan(phi_c)


def room_corners_to_uv(room):
    """banglog-room 데이터의 바닥 꼭짓점 → [{"u", "vFloor", "vCeil"}] (u 오름차순). 정답 비교용."""
    h = float(room.get("camera", {}).get("height", 1.4))
    ceil = float(room["ceilingHeight"])
    out = []
    for x, y in room["corners"]:
        u, vf = world_to_uv(x, y, 0.0, h)
        _, vc = world_to_uv(x, y, ceil, h)
        out.append({"u": u, "vFloor": vf, "vCeil": vc})
    return sorted(out, key=lambda c: c["u"])
