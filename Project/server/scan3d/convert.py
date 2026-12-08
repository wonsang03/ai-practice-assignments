"""배치도 뽑기 결과(엔진 좌표) → 방 좌표 → banglog-room v1·찍힌 벽·점 구름. Created: 2026-12-08

방 좌표(DESIGN.md 3장): 미터, x 오른쪽, y 앞, z 위, 바닥 z = 0, 카메라(원점)는 방 윤곽 안.
- 돌리기: 처음 3장(문 앞) → 다음 3장(반대쪽 끝) 방향이 +y(도면 위)가 되게 돌린 뒤 90° 단위로 맞춘다.
  안내 그림('문이 아래')과 같은 방향이라 사용자가 도면과 실제 방을 맞춰 보기 쉽고, 90° 단위라 벽이 축과 나란히 남는다.
- 원점: 방 윤곽 안에서 벽에서 가장 먼 '사진 찍은 자리'. 없으면 윤곽 안에서 벽에서 가장 먼 곳.
  v1은 카메라 (0,0)가 다각형 안이어야 한다(validateRoom).
"""
import math
import struct

import cv2
import numpy as np

from .naming import KO

# 앱(geometry.js FURNITURE_TYPES)과 같은 종류만 쓴다
TYPES = set(KO)


class Frame:
    """엔진 배치도 좌표 → 방 좌표: p' = R(phi)·p − origin."""

    def __init__(self, res):
        cams = np.asarray(res["cams"], float)[:, :2]
        phi = 0.0
        if len(cams) >= 6:
            dv = cams[3:6].mean(0) - cams[0:3].mean(0)
            if np.linalg.norm(dv) > 0.5:
                phi = math.pi / 2 - math.atan2(dv[1], dv[0])
        self.phi = round(phi / (math.pi / 2)) * (math.pi / 2)
        c, s = math.cos(self.phi), math.sin(self.phi)
        self.R = np.array([[c, -s], [s, c]])
        poly = self._rot(res["poly"])
        cams_r = self._rot(cams)
        cnt = poly.astype(np.float32).reshape(-1, 1, 2)
        best = None
        for i, q in enumerate(cams_r):
            d = cv2.pointPolygonTest(cnt, (float(q[0]), float(q[1])), True)
            if d > 0.25 and (best is None or d > best[0]):
                best = (d, i)
        if best is not None:
            self.origin = cams_r[best[1]]
            self.cam_h = float(res["cams"][best[1]][2])
        else:
            self.origin = pole(poly)
            self.cam_h = float(np.median(np.asarray(res["cams"])[:, 2]))

    def _rot(self, p):
        return (self.R @ np.asarray(p, float).T).T

    def xy(self, p):
        return self._rot(p) - self.origin

    def rot(self, r):
        """가구 회전(위에서 시계 방향 양수): 좌표계를 반시계로 phi 돌리면 rot은 phi만큼 준다."""
        return normalize_angle(r - self.phi)


def pole(poly, res=0.02):
    """다각형 안에서 벽에서 가장 먼 점(격자 거리 변환)."""
    lo = poly.min(0) - 0.1
    sz = ((poly.max(0) + 0.1 - lo) / res).astype(int) + 1
    m = np.zeros((sz[1], sz[0]), np.uint8)
    cv2.fillPoly(m, [np.round((poly - lo) / res).astype(np.int32)], 1)
    d = cv2.distanceTransform(m, cv2.DIST_L2, 5)
    j, i = np.unravel_index(int(np.argmax(d)), d.shape)
    return lo + np.array([i, j]) * res


def normalize_angle(a):
    a = math.fmod(a + math.pi, 2 * math.pi)
    if a < 0:
        a += 2 * math.pi
    return a - math.pi


def signed_area(poly):
    x, y = poly[:, 0], poly[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def ray_to_poly(poly, p, u):
    """p에서 u 방향으로 처음 닿는 벽까지 거리(없으면 inf)."""
    best = math.inf
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        e = b - a
        den = u[0] * e[1] - u[1] * e[0]
        if abs(den) < 1e-12:
            continue
        w = a - p
        t = (w[0] * e[1] - w[1] * e[0]) / den
        s = (w[0] * u[1] - w[1] * u[0]) / den
        if t > 1e-6 and -1e-9 <= s <= 1 + 1e-9:
            best = min(best, t)
    return best


def face_wall(poly, f):
    """축에 나란한 가구를 가장 가까운 벽 쪽으로 돌린다(DESIGN.md 4장: 로컬 +y가 벽, 앞면은 −y — 옷장 안 확인 핀이 앞면을 쓴다)."""
    k = round(f["rot"] / (math.pi / 2))
    if abs(f["rot"] - k * math.pi / 2) > 1e-3:
        return f                                     # 비스듬한 물건(의자 등)은 그대로
    wx, wy = (f["w"], f["d"]) if k % 2 == 0 else (f["d"], f["w"])
    p = np.array([f["x"], f["y"]])
    # (방향, rot, 그 방향 반폭): +y는 rot 0, +x는 π/2, −y는 π, −x는 −π/2
    cands = [((0, 1), 0.0, wy / 2), ((1, 0), math.pi / 2, wx / 2), ((0, -1), math.pi, wy / 2), ((-1, 0), -math.pi / 2, wx / 2)]
    gap, rot, half = min(((ray_to_poly(poly, p, np.array(u, float)) - h, r, h) for u, r, h in cands), key=lambda t: t[0])
    w, d = (wx, wy) if rot in (0.0, math.pi) else (wy, wx)
    return dict(f, w=w, d=d, rot=normalize_angle(rot) if rot != math.pi else math.pi)


def to_room(res, objs, frame=None):
    """→ (banglog-room v1, 사진 자리 목록)."""
    fr = frame or Frame(res)
    poly = fr.xy(res["poly"])
    if signed_area(poly) > 0:                        # 위에서 봐서 시계 방향(DESIGN.md 4장)
        poly = poly[::-1]
    furniture = []
    for k, o in enumerate(objs):
        x, y = fr.xy([[o["x"], o["y"]]])[0]
        t = o.get("type") if o.get("type") in TYPES else "other"
        f = {"x": float(x), "y": float(y), "w": max(0.2, float(o["w"])), "d": max(0.2, float(o["d"])), "rot": fr.rot(o.get("rot", 0.0))}
        f = face_wall(poly, f)
        item = {"id": f"s{k + 1}", "type": t, "label": KO[t], "x": r3(f["x"]), "y": r3(f["y"]), "w": r3(f["w"]), "d": r3(f["d"]),
                "h": r3(max(0.05, float(o.get("h", 0.5)))), "rot": r3(f["rot"]), "ai": "scan"}
        z = float(o.get("z", 0.0))
        if z > 0.05:
            item["z"] = r3(z)
        furniture.append(item)
    room = {"format": "banglog-room", "version": 1, "units": "m", "camera": {"height": r3(fr.cam_h)},
            "ceilingHeight": r3(float(res["ceil"])), "corners": [[r3(a), r3(b)] for a, b in poly],
            "openings": [], "furniture": furniture, "pano": {"source": "photos"}}
    cams = fr.xy(np.asarray(res["cams"])[:, :2])
    photos = [{"index": i, "x": r3(c[0]), "y": r3(c[1]), "height": r3(float(res["cams"][i][2]))} for i, c in enumerate(cams)]
    return room, photos


def points_bin(res, frame, n=60000, seed=0):
    """3D 보기용 점 구름: 천장은 빼고(위에서 들여다보게) 최대 n점. uint32 개수 + float32 xyz(방 좌표) + uint8 rgb."""
    X, col, ceil = res["X"], res["col"], res["ceil"]
    keep = (X[:, 2] > -0.2) & (X[:, 2] < ceil - 0.08)
    X, col = X[keep], col[keep]
    if len(X) > n:
        idx = np.random.default_rng(seed).choice(len(X), n, replace=False)
        X, col = X[idx], col[idx]
    xyz = np.empty((len(X), 3), np.float32)
    xyz[:, :2] = frame.xy(X[:, :2])
    xyz[:, 2] = X[:, 2]
    return struct.pack("<I", len(X)) + xyz.tobytes() + col.astype(np.uint8).tobytes()


def wall_coverage(res, frame, step=0.1, near=0.15):
    """방 윤곽의 벽마다 '3D 점이 붙어 있는(= 사진에 찍힌)' 구간. 10 cm마다 보고, 15 cm 안에 벽 높이 점이 5개 이상이면 찍힘."""
    from scipy.spatial import cKDTree
    X, ceil = res["X"], res["ceil"]
    poly = frame.xy(res["poly"])
    pts = frame.xy(X[(X[:, 2] > 0.3) & (X[:, 2] < ceil - 0.3)][:, :2])
    tree = cKDTree(pts[:: max(1, len(pts) // 300000)])
    walls = []
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        L = float(np.linalg.norm(b - a))
        k = max(2, int(L / step))
        S = a + (b - a) * ((np.arange(k) + 0.5) / k)[:, None]
        seen = np.asarray(tree.query_ball_point(S, near, return_length=True)) >= 5
        walls.append({"a": [r3(v) for v in a], "b": [r3(v) for v in b], "len": r3(L), "seen": seen.astype(int).tolist()})
    total = sum(w["len"] for w in walls)
    cov = sum(w["len"] * float(np.mean(w["seen"])) for w in walls) / max(total, 1e-6)
    return walls, float(cov)


def suggest(poly, walls):
    """가장 길게 안 찍힌 벽 구간과, 그 구간을 마주 보는 방 안쪽 자리(★). 40 cm 미만이면 None."""
    poly = np.asarray(poly, float)
    ctr = poly.mean(0)
    best = None
    for w in walls:
        s = np.array(w["seen"])
        k, i = len(s), 0
        while i < k:
            if s[i]:
                i += 1
                continue
            j = i
            while j < k and not s[j]:
                j += 1
            run = (j - i) / k * w["len"]
            if best is None or run > best[0]:
                best = (run, w, (i + j) / 2 / k)
            i = j
    if best is None or best[0] < 0.4:
        return None
    run, w, t = best
    a, b = np.array(w["a"]), np.array(w["b"])
    target = a + (b - a) * t
    nrm = np.array([-(b - a)[1], (b - a)[0]]) / max(np.linalg.norm(b - a), 1e-6)
    if (ctr - target) @ nrm < 0:
        nrm = -nrm                                    # 방 안쪽을 향하게
    cnt = poly.astype(np.float32).reshape(-1, 1, 2)
    stand = target + nrm * 1.0
    for dist in (2.5, 2.0, 1.5, 1.0):                 # 벽에서 2.5 m 뒤에 서면 벽이 넓게 담긴다(방이 좁으면 더 가까이)
        p = target + nrm * dist
        if cv2.pointPolygonTest(cnt, (float(p[0]), float(p[1])), True) > 0.3:
            stand = p
            break
    return {"stand": [r3(v) for v in stand], "look": [r3(v) for v in target], "run": round(float(run), 1)}


def r3(x):
    return round(float(x), 3)
