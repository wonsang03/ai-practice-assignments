"""3D 점 지도(VGGT npz) → 바닥·벽·방 윤곽·가구 덩어리. Created: 2026-12-08 (시험 코드 spike_layout.py를 옮김)

순서: 바닥 평면 → 카메라 높이로 축척 → 벽 방향(직각) 맞추기 → 천장 → 사진마다 광선으로 '비어 있는 칸' 깎기
→ 높은 띠의 벽선 → 격자 칸 투표로 방 윤곽 → 벽에서 떨어진 점 덩어리 = 가구.
설정값(PARAMS)은 정답을 아는 연습 8세트로 맞추고 처음 보는 시험 8세트로 확인했다(IoU 0.742→0.834).
바꿀 때는 같은 세트로 다시 잰다(보고서 4장).
"""
import math
from collections import deque

import cv2
import numpy as np
from scipy import ndimage, signal

CELL = 0.05


def unproject(depth, extr, intr):
    S, H, W = depth.shape
    v, u = np.mgrid[0:H, 0:W].astype(np.float32)
    P = np.empty((S, H, W, 3), np.float32)
    C, UP, FWD = [], [], []
    for i in range(S):
        K, R, t = intr[i], extr[i, :, :3], extr[i, :, 3]
        z = depth[i]
        cam = np.stack([(u - K[0, 2]) / K[0, 0] * z, (v - K[1, 2]) / K[1, 1] * z, z], -1)
        P[i] = (cam - t) @ R
        C.append(-R.T @ t)
        UP.append(-R[1, :])
        FWD.append(R[2, :])
    return P, np.array(C), np.array(UP), np.array(FWD)


def normals(P, C, k=2):
    dx = np.zeros_like(P)
    dy = np.zeros_like(P)
    dx[:, :, k:-k] = P[:, :, 2 * k:] - P[:, :, :-2 * k]
    dy[:, k:-k] = P[:, 2 * k:] - P[:, :-2 * k]
    n = np.cross(dx, dy)
    n /= np.linalg.norm(n, axis=-1, keepdims=True) + 1e-12
    to_cam = C[:, None, None, :] - P
    flip = (n * to_cam).sum(-1) < 0
    n[flip] *= -1
    edge = np.maximum(np.linalg.norm(dx, axis=-1), np.linalg.norm(dy, axis=-1))
    return n, edge


def umeyama(src, dst, w=None):
    """dst ≈ s R src + t (가중치 w)."""
    w = np.ones(len(src)) if w is None else w
    w = w / w.sum()
    ms_, md = (src * w[:, None]).sum(0), (dst * w[:, None]).sum(0)
    A, B = src - ms_, dst - md
    cov = (B * w[:, None]).T @ A
    U, Sg, Vt = np.linalg.svd(cov)
    D = np.eye(3)
    D[2, 2] = np.sign(np.linalg.det(U @ Vt))
    R = U @ D @ Vt
    var = (w * (A ** 2).sum(1)).sum()
    s = (Sg * np.diag(D)).sum() / var
    return s, R, md - s * R @ ms_


def refine_frames(P, valid, C, iters=6, per=5000, seed=0):
    """사진마다 닮음 변환(축척·회전·이동)을 고쳐, 겹치는 다른 사진들의 점과 맞춘다(다중 ICP).
    VGGT가 사진마다 축척을 조금씩 다르게 내서 벽이 두 겹으로 보이는 것을 줄인다. 첫 사진은 기준으로 고정."""
    from scipy.spatial import cKDTree
    S = P.shape[0]
    rng = np.random.default_rng(seed)
    pts = []
    for i in range(S):
        q = P[i][valid[i]]
        pts.append(q[rng.choice(len(q), min(per, len(q)), replace=False)] if len(q) else q)
    T = [(1.0, np.eye(3), np.zeros(3)) for _ in range(S)]
    scene_sz = np.median(np.linalg.norm(np.concatenate(pts) - C.mean(0), axis=1))
    for it in range(iters):
        cur = [(s * (R @ p.T)).T + t for (s, R, t), p in zip(T, pts)]
        thr = scene_sz * (0.08 if it < 2 else 0.04 if it < 4 else 0.025)
        newT = list(T)
        for i in range(1, S):
            others = np.concatenate([cur[j] for j in range(S) if j != i])
            tree = cKDTree(others)
            d, idx = tree.query(cur[i], distance_upper_bound=thr)
            ok = np.isfinite(d)
            if ok.sum() < 200:
                continue
            src, dst = cur[i][ok], others[idx[ok]]
            # 가까운 70%만(잘못 짝지은 점 버리기)
            keep = d[ok] <= np.percentile(d[ok], 70)
            s, R, t = umeyama(src[keep], dst[keep])
            s0, R0, t0 = T[i]
            newT[i] = (s * s0, R @ R0, s * R @ t0 + t)
        T = newT
    out = np.empty_like(P)
    Cn = np.empty_like(C)
    for i, (s, R, t) in enumerate(T):
        out[i] = (s * (P[i].reshape(-1, 3) @ R.T) + t).reshape(P[i].shape)
        Cn[i] = s * R @ C[i] + t
    return out, Cn, T


def plane_fit(pts):
    c = pts.mean(0)
    _, _, vt = np.linalg.svd(pts - c, full_matrices=False)
    n = vt[2]
    return n, float(n @ c)


def peaks_1d(vals, lo, hi, step, weights=None, rel=0.3, sigma=1.5):
    bins = np.arange(lo - 10 * step, hi + 11 * step, step)   # 양 끝 봉우리도 잡히게 여유
    h, _ = np.histogram(vals, bins, weights=weights)
    hs = ndimage.gaussian_filter1d(h.astype(float), sigma)
    pk, _ = signal.find_peaks(hs, height=rel * hs.max() if hs.max() > 0 else 1)
    return (bins[pk] + step / 2), hs[pk]


# VGGT 점 지도 머리(wp)를 쓰고, 사진마다 축척·회전을 서로 맞춘다(다중 ICP). 둘 다 시험에서 IoU를 올렸다.
USE_WP = True
REFINE = True
CEIL_REL = True   # 천장 찾는 범위를 카메라 높이에 비례(키로 짐작한 카메라 높이가 틀려도 천장을 놓치지 않게)
NO_TALL_BLOCK = True   # 천장까지 닿는 깊은 덩어리(옆 공간 벽)는 가구가 아니다
# 처음 값: conf_pct=35, occ_min=3, peak_rel=0.08 → tune.py(연습 8세트 0.745→0.971, 처음 보는 시험 8세트 0.947→1.086)로 맞춘 값
PARAMS = dict(conf_pct=20, vote=0.4, seg_tol=0.12, min_cells=12, occ_min=2, peak_rel=0.05, band_lo=1.2)


def analyze(npz_path, cam_h=1.3, conf_pct=None):
    conf_pct = PARAMS["conf_pct"] if conf_pct is None else conf_pct
    D = np.load(npz_path)
    depth, conf, extr, intr, images = D["depth"], D["conf"], D["extr"], D["intr"], D["images"]
    S, H, W = depth.shape
    P, C, UP, FWD = unproject(depth, extr, intr)
    if USE_WP and "wp" in D:
        # VGGT 점 지도 머리: 모든 사진의 점을 한 좌표계로 바로 낸다(사진마다 깊이 축척이 따로 노는 문제가 없을 수 있음)
        P = D["wp"].astype(np.float32)
        conf = D["wpc"]
        depth = np.linalg.norm(P - C[:, None, None, :], axis=-1)
    N, edge = normals(P, C)
    valid = (conf >= np.percentile(conf, conf_pct)) &(edge / np.maximum(depth, 1e-6) < 0.25)
    valid[:, :3] = valid[:, -3:] = False
    valid[:, :, :3] = valid[:, :, -3:] = False
    # 하얀 패딩(사진 밖)
    valid &= ~(images.min(-1) >= 254)
    if REFINE:
        P, C, T = refine_frames(P, valid, C)
        UP = np.array([R @ u for (s_, R, t_), u in zip(T, UP)])
        FWD = np.array([R @ f_ for (s_, R, t_), f_ in zip(T, FWD)])
        N, _ = normals(P, C)
    p, nrm = P[valid], N[valid]
    col = images[valid]
    cam_of = np.broadcast_to(np.arange(S)[:, None, None], (S, H, W))[valid]

    # 1) 바닥: 카메라 위쪽 평균으로 대략 위를 잡고, 위를 향한 점들의 가장 낮은 큰 봉우리
    up0 = UP.mean(0)
    up0 /= np.linalg.norm(up0)
    for _ in range(2):
        upf = (nrm @ up0) > 0.85
        h0 = p @ up0
        lo, hi = np.percentile(h0, [0.5, 99.5])
        step = (hi - lo) / 300
        pk, ph = peaks_1d(h0[upf], lo, hi, step, rel=0.08)
        # 바닥 = 그 아래에 점이 거의 없는(3% 미만) 가장 낮은 '위를 향한 면' 봉우리 (침대·책상 윗면을 바닥으로 오인하지 않게)
        floor_h = pk.min()
        for cand in sorted(pk):
            if (h0 < cand - 5 * step).mean() < 0.03:
                floor_h = cand
                break
        sel = upf & (np.abs(h0 - floor_h) < 3 * step)
        sub = p[sel][:: max(1, sel.sum() // 50000)]
        n, d = plane_fit(sub)
        if n @ up0 < 0:
            n, d = -n, -d
        # 이상치 빼고 다시
        r = sub @ n - d
        keep = np.abs(r) < 2.5 * np.std(r)
        n, d = plane_fit(sub[keep])
        if n @ up0 < 0:
            n, d = -n, -d
        up0 = n
    hc_raw = np.median(C @ n - d)
    s = cam_h / hc_raw

    # 2) 평면 좌표(오른손: e1 × e2 = 위)
    f0 = FWD.mean(0) - (FWD.mean(0) @ n) * n
    e1 = np.cross(f0 / np.linalg.norm(f0), n)
    e1 /= np.linalg.norm(e1)
    e2 = np.cross(n, e1)
    o = n * d

    def to2(q):
        q = q - o
        return np.stack([q @ e1 * s, q @ e2 * s, q @ n * s], -1)

    X = to2(p)
    Cm = to2(C)
    N3 = np.stack([nrm @ e1, nrm @ e2, nrm @ n], -1)

    # 3) 직각 방향: 수직 면(벽·가구 옆면) 법선의 방향을 90°로 접은 최빈값
    hor = np.abs(N3[:, 2]) < 0.2
    ang = np.arctan2(N3[hor, 1], N3[hor, 0]) % (np.pi / 2)
    hist, _ = np.histogram(ang, 180, (0, np.pi / 2))
    hist = ndimage.gaussian_filter1d(hist.astype(float), 2, mode="wrap")
    th0 = (np.argmax(hist) + 0.5) * (np.pi / 2) / 180
    c0, s0 = math.cos(th0), math.sin(th0)
    Rm = np.array([[c0, s0], [-s0, c0]])
    X[:, :2] = X[:, :2] @ Rm.T
    Cm[:, :2] = Cm[:, :2] @ Rm.T
    N3[:, :2] = N3[:, :2] @ Rm.T

    # 4) 천장: 아래를 향한 점의 가장 높은 큰 봉우리
    if CEIL_REL:
        # 찾는 범위를 카메라 높이에 비례시킨다: 키로 짐작한 카메라 높이가 틀리면 방 전체가 그만큼 작거나 커져서
        # 고정 범위(1.9~3.5 m)로는 천장을 놓치고, 천장을 '방만 한 가구'로 잘못 잡았다(2026-12-08 휴대폰 시험 서버에서 발견)
        zlo, zhi = 1.2 * cam_h, 2.7 * cam_h
    else:
        zlo, zhi = 1.9, 3.5
    dn = (N3[:, 2] < -0.85) & (X[:, 2] > zlo) & (X[:, 2] < zhi)
    ceil = None
    if dn.sum() > 2000:
        pk, _ = peaks_1d(X[dn, 2], zlo, zhi, 0.02, rel=0.25)
        if len(pk):
            ceil = float(pk.max())
    if CEIL_REL and ceil is not None and not (2.1 <= ceil <= 3.3):
        # 천장 높이가 집에서 나올 수 없는 값이면 카메라 높이 짐작이 크게 틀린 것 → 천장 2.4 m에 맞춰 축척을 다시 잡는다
        k = 2.4 / ceil
        s *= k
        X *= k
        Cm *= k
        ceil = 2.4
    if ceil is None:
        ceil = 2.4   # 천장이 거의 안 찍혔으면 한국 집의 흔한 천장 높이로 둔다(치수는 보여 주지 않으므로 충분)

    # 5) 격자
    inr = (X[:, 2] > 0.05) & (X[:, 2] < ceil - 0.05)
    x0, y0 = np.percentile(X[inr, 0], 0.5) - 0.5, np.percentile(X[inr, 1], 0.5) - 0.5
    x1, y1 = np.percentile(X[inr, 0], 99.5) + 0.5, np.percentile(X[inr, 1], 99.5) + 0.5
    GW, GH = int((x1 - x0) / CELL) + 1, int((y1 - y0) / CELL) + 1

    def cell(x, y):
        i = np.clip(((x - x0) / CELL).astype(int), 0, GW - 1)
        j = np.clip(((y - y0) / CELL).astype(int), 0, GH - 1)
        return i, j

    rng = np.random.default_rng(0)

    def carve(mask_pts, zmax=None, nsamp=200000, K=160, keep_high=None):
        idx = np.nonzero(mask_pts)[0]
        if len(idx) > nsamp:
            # 높은 점(천장 바로 아래 벽 띠)은 적어서 다 쓴다: 키 큰 옷장 위로 지나는 광선이 옷장 자리를 '방 안'으로 만든다
            hi_ = idx[X[idx, 2] > keep_high] if keep_high is not None else idx[:0]
            lo_ = idx[X[idx, 2] <= keep_high] if keep_high is not None else idx
            idx = np.concatenate([hi_, rng.choice(lo_, max(1, nsamp - len(hi_)), replace=False)])
        cnt = np.zeros(GW * GH, np.int32)
        cx, cy, cz = Cm[cam_of[idx], 0], Cm[cam_of[idx], 1], Cm[cam_of[idx], 2]
        px, py, pz = X[idx, 0], X[idx, 1], X[idx, 2]
        for k in range(K):
            t = (k + 0.5) / K * 0.97
            xx, yy, zz = cx + t * (px - cx), cy + t * (py - cy), cz + t * (pz - cz)
            m = np.ones_like(xx, bool) if zmax is None else zz < zmax
            i, j = cell(xx[m], yy[m])
            cnt += np.bincount(j * GW + i, minlength=GW * GH).astype(np.int32)
        return cnt.reshape(GH, GW)

    near = np.linalg.norm(X[:, :2] - Cm[cam_of, :2], axis=1) < 8
    # 사진마다 따로 깎고 '몇 장이 비어 있다고 보았나'를 센다: 위치가 조금 틀린 사진 한 장이 벽 밖을 방으로 만들지 않게
    base = near & (X[:, 2] > -0.1) & (X[:, 2] < ceil - 0.03)
    carved = np.zeros((GH, GW), np.int32)
    for fi in range(S):
        cf = carve(base & (cam_of == fi), nsamp=30000, K=120, keep_high=ceil - 0.35)
        carved += (cf >= 1).astype(np.int32)
    carved_frames = carved
    lowfree = carve(near & (X[:, 2] < 0.3) & (X[:, 2] > -0.1), zmax=0.35)

    # 6) 벽 선: 높은 띠(가구 위)의 수직 면 점
    band = (X[:, 2] > max(PARAMS["band_lo"], 0.5 * ceil)) & (X[:, 2] < ceil - 0.06)
    lines = {}
    for ax in (0, 1):
        m = band & (np.abs(N3[:, ax]) > 0.9)
        lo, hi = (x0, x1) if ax == 0 else (y0, y1)
        pk, ph = peaks_1d(X[m, ax], lo, hi, 0.02, rel=PARAMS["peak_rel"], sigma=1.5)
        cam_c = np.median(Cm[:, :2], axis=0)
        lines[ax] = sorted(c for c in pk.tolist() if line_kind(X, N3, ax, c, ceil, cam_c) != "furniture")
    # 격자 칸 투표
    xs = sorted(set([x0] + lines[0] + [x1]))
    ys = sorted(set([y0] + lines[1] + [y1]))
    occ_c = carved_frames >= 1
    inside_cells = np.zeros((len(ys) - 1, len(xs) - 1), bool)
    for a in range(len(xs) - 1):
        for b in range(len(ys) - 1):
            i0, i1 = cell(np.array([xs[a], xs[a + 1]]), np.array([ys[b], ys[b + 1]]))
            sl = occ_c[i1[0]:i1[1], i0[0]:i0[1]]
            if sl.size and sl.mean() >= PARAMS["vote"]:
                inside_cells[b, a] = True
    lab, nl = ndimage.label(inside_cells)
    if nl > 1:
        sizes = ndimage.sum(np.ones_like(lab), lab, range(1, nl + 1))
        inside_cells = lab == (1 + int(np.argmax(sizes)))
    inside_cells = ndimage.binary_fill_holes(inside_cells)
    # 다각형: 1 cm 격자에 칸을 그려 윤곽선
    R = 0.01
    MW, MH = int((x1 - x0) / R) + 3, int((y1 - y0) / R) + 3
    m01 = np.zeros((MH, MW), np.uint8)
    for a in range(len(xs) - 1):
        for b in range(len(ys) - 1):
            if inside_cells[b, a]:
                m01[int((ys[b] - y0) / R) + 1:int((ys[b + 1] - y0) / R) + 1,
                    int((xs[a] - x0) / R) + 1:int((xs[a + 1] - x0) / R) + 1] = 1
    cs, _ = cv2.findContours(m01, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cnt = max(cs, key=cv2.contourArea)[:, 0, :].astype(float)
    poly = np.stack([(cnt[:, 0] - 1) * R + x0, (cnt[:, 1] - 1) * R + y0], 1)
    poly = simplify_rect(poly)

    # 7) 가구: 벽에서 떨어진 점 + 낮은 곳이 비어 보이지 않는 칸(가려진 부피)
    room_mask = np.zeros((GH, GW), np.uint8)
    cv2.fillPoly(room_mask, [np.round(np.stack([(poly[:, 0] - x0) / CELL, (poly[:, 1] - y0) / CELL], 1)).astype(np.int32)], 1)
    dist_in = ndimage.distance_transform_edt(room_mask) * CELL
    pi, pj = cell(X[:, 0], X[:, 1])
    dpt = dist_in[pj, pi]
    obst = (X[:, 2] > 0.04) & (X[:, 2] < ceil - 0.10) & (dpt > 0.08)
    occ = np.zeros(GW * GH, np.int32)
    np.add.at(occ, pj[obst] * GW + pi[obst], 1)
    occ = occ.reshape(GH, GW)
    top = np.full(GW * GH, -1.0)
    np.maximum.at(top, pj[obst] * GW + pi[obst], X[obst, 2])
    top = top.reshape(GH, GW)
    floor_seen = np.zeros(GW * GH, np.int32)
    fl = np.abs(X[:, 2]) < 0.04
    np.add.at(floor_seen, pj[fl] * GW + pi[fl], 1)
    floor_seen = floor_seen.reshape(GH, GW) >= 2
    has = occ >= PARAMS["occ_min"]
    inner = dist_in > 0.06
    lowseen = floor_seen | (lowfree >= 2)          # 낮은 곳이 비어 있는 게 보인 칸
    objm = has & inner
    objm = ndimage.binary_closing(objm, np.ones((2, 2))) & inner
    # 얇은 앞면(옷장·책장)은 남기고 외딴 잡음만 지운다
    lab0, n0 = ndimage.label(objm, np.ones((3, 3)))
    if n0:
        sz0 = ndimage.sum(objm, lab0, range(1, n0 + 1))
        objm = np.isin(lab0, 1 + np.nonzero(sz0 >= 8)[0])
    # 닫기로 생긴 빈 칸의 높이는 가장 가까운 '점 있는' 칸에서
    has2 = has & objm
    _, (ii_, jj_) = ndimage.distance_transform_edt(~has2, return_indices=True)
    topf = np.where(has2, top, top[ii_, jj_])
    segs = segment(objm, topf, PARAMS["seg_tol"])
    lab = -np.ones((GH, GW), int)
    for sid, cells_ in segs.items():
        cc = np.array(cells_)
        lab[cc[:, 0], cc[:, 1]] = sid
    objs = []
    cam_h_m = float(np.median(Cm[:, 2]))
    for sid, cells_ in segs.items():
        if len(cells_) < PARAMS["min_cells"]:
            continue
        cc = np.array(cells_)
        jj, ii = cc[:, 0], cc[:, 1]
        tops = topf[jj, ii]
        h_top = float(np.percentile(tops, 90))
        ins = np.isin(pj * GW + pi, jj * GW + ii) & obst
        zb = float(np.percentile(X[ins, 2], 5)) if ins.sum() > 20 else 0.0
        # 떠 있는 물건인지: (가) 더 낮은 덩어리 위에 얹힘(책상 위 모니터) (나) 아래 바닥이 보임(벽걸이)
        z = 0.0
        ring = ndimage.binary_dilation(lab == sid, np.ones((3, 3))) & (lab != sid) & (lab >= 0)
        if zb > 0.25 and ring.any():
            # 바로 옆 덩어리 중 윗면이 이 물건 아랫면 높이이고, 이 물건이 그 덩어리 범위 '안'에 있으면 얹힌 것
            for nb in np.unique(lab[ring]):
                nbm = lab == nb
                nt = float(np.median(topf[nbm]))
                if not (zb - 0.25 < nt < zb + 0.08):
                    continue
                nj, ni = np.nonzero(nbm)
                inb = ((ii >= ni.min() - 2) & (ii <= ni.max() + 2) & (jj >= nj.min() - 2) & (jj <= nj.max() + 2)).mean()
                if inb >= 0.6:
                    z = nt
                    break
        # 벽걸이(에어컨·보일러·세면대): 아랫면이 높고 그 아래 바닥이 보임
        if z == 0.0 and zb >= 0.55 and floor_seen[jj, ii].mean() >= 0.5:
            z = zb
        # 바닥에 붙은 아주 낮은 덩어리(문턱 너머 높이가 다른 바닥·러그)는 가구가 아니다
        if z == 0.0 and h_top < 0.15:
            continue
        pts = np.stack([x0 + (ii + 0.5) * CELL, y0 + (jj + 0.5) * CELL], 1).astype(np.float32)
        box = fit_box(pts)
        # 벽 표면의 울퉁불퉁함(복원 잡음)이 만든 얇은 띠는 버린다: 벽에 바짝(20 cm 안) 붙은 얇은(20 cm 미만) 것
        if min(box["w"], box["d"]) < 0.2 and np.median(dist_in[jj, ii]) < 0.2:
            continue
        # 천장까지 닿으면서 가로·세로 모두 1 m 넘는 덩어리는 가구가 아니다(옷장도 깊이 0.7 m 안쪽):
        # 문 너머 옆 공간의 벽·기둥, 또는 천장을 잘못 잡은 것(2026-12-08 실제 방에서 방만 한 '가구'로 나옴)
        if NO_TALL_BLOCK and h_top >= ceil - 0.2 and min(box["w"], box["d"]) > 1.0:
            continue
        # 키보다 큰 물건(옷장·책장·냉장고)은 앞면만 보인다: 뒤가 안 보이고 1 m 안에 벽이 있으면 벽까지 늘린다
        if h_top > cam_h_m - 0.1 and min(box["w"], box["d"]) < 0.35 and box["rot"] == 0.0:
            box = extend_to_wall(box, room_mask, lowseen, (x0, y0))
        objs.append(dict(box, h=h_top - z, z=z, cells=len(cells_)))
    # 사진 픽셀마다 배치도 좌표(AI 상자·SAM 마스크 안의 점을 모으는 데 쓴다)
    Xmap = to2(P.reshape(-1, 3)).reshape(S, H, W, 3)
    Xmap[..., :2] = Xmap[..., :2] @ Rm.T
    return {"Xmap": Xmap.astype(np.float32), "valid": valid,
            "xf": {"o": o, "e1": e1, "e2": e2, "n": n, "s": s, "Rm": Rm},
            "T": T if REFINE else [(1.0, np.eye(3), np.zeros(3))] * S, "extr": extr, "intr": intr, "images": images,
            "poly": poly, "objs": objs, "cams": Cm, "ceil": ceil, "scale": s, "X": X, "N3": N3, "col": col,
            "grid": (x0, y0, GW, GH), "carved": carved, "lowfree": lowfree, "objm": objm, "lines": lines,
            "theta": th0}


def line_kind(X, N3, ax, c, ceil, cam_c, step=0.1):
    """키 큰 옷장 앞면을 벽과 가른다: 면 윗끝이 천장보다 낮고, 면 '너머'(카메라 반대쪽)에 천장이 보이면 가구.
    진짜 벽 너머에는 천장이 없다(방 밖). 증거가 없으면 벽으로 둔다(보수적)."""
    ob = 1 - ax
    on = (np.abs(X[:, ax] - c) < 0.04) & (np.abs(N3[:, ax]) > 0.8) & (X[:, 2] > 0.3)
    if on.sum() < 50:
        return "wall"
    far = np.sign(c - cam_c[ax]) or 1.0
    beyond = (X[:, 2] > ceil - 0.06) & ((X[:, ax] - c) * far > 0.05) & ((X[:, ax] - c) * far < 0.8)
    lo, hi = np.percentile(X[on, ob], [1, 99])
    bins = np.arange(lo, hi + step, step)
    furn = wall = 0
    for b0 in bins[:-1]:
        sel = on & (X[:, ob] >= b0) & (X[:, ob] < b0 + step)
        if sel.sum() < 5:
            continue
        zmax = np.percentile(X[sel, 2], 98)
        if zmax >= ceil - 0.08:
            wall += 1
        elif (beyond & (X[:, ob] >= b0) & (X[:, ob] < b0 + step)).sum() >= 5:
            furn += 1
    return "furniture" if furn >= 3 and furn > wall else "wall"


def fit_box(pts):
    """칸 가운데 점들 → 상자. 직각에서 15° 안이면 축에 맞춘 상자."""
    (cx, cy), (w, d), a = cv2.minAreaRect(pts)
    a = math.radians(a)
    am = round(a / (math.pi / 2)) * (math.pi / 2)
    # 가구는 대개 벽과 나란하다: 20° 안이거나 길쭉하면(앞면만 보인 옷장 등) 축에 맞춘다. 비스듬한 의자는 그대로.
    if abs(a - am) < math.radians(20) or max(w, d) > 2.5 * max(min(w, d), CELL):
        mn, mx = pts.min(0) - CELL / 2, pts.max(0) + CELL / 2
        return {"x": float((mn[0] + mx[0]) / 2), "y": float((mn[1] + mx[1]) / 2),
                "w": float(mx[0] - mn[0]), "d": float(mx[1] - mn[1]), "rot": 0.0}
    return {"x": float(cx), "y": float(cy), "w": float(w + CELL), "d": float(d + CELL), "rot": float(-a)}


def extend_to_wall(box, room_mask, lowseen, origin, max_gap=1.0):
    x0, y0 = origin
    GH, GW = room_mask.shape
    i0 = int((box["x"] - box["w"] / 2 - x0) / CELL)
    i1 = int((box["x"] + box["w"] / 2 - x0) / CELL)
    j0 = int((box["y"] - box["d"] / 2 - y0) / CELL)
    j1 = int((box["y"] + box["d"] / 2 - y0) / CELL)
    best = None
    if box["w"] < box["d"]:   # 얇은 쪽이 x → ±x로 벽 찾기
        for sgn in (-1, 1):
            k = 0
            while k * CELL < max_gap:
                i = (i0 - 1 - k) if sgn < 0 else (i1 + 1 + k)
                if i < 0 or i >= GW or room_mask[j0:j1 + 1, i].mean() < 0.5:
                    break
                k += 1
            if k * CELL < max_gap:
                gap = lowseen[j0:j1 + 1, (i0 - k):i0] if sgn < 0 else lowseen[j0:j1 + 1, i1 + 1:i1 + 1 + k]
                if gap.size == 0 or gap.mean() < 0.3:
                    if best is None or k < best[1]:
                        best = (sgn, k)
        if best:
            sgn, k = best
            lo, hi = box["x"] - box["w"] / 2, box["x"] + box["w"] / 2
            lo, hi = (lo - k * CELL, hi) if sgn < 0 else (lo, hi + k * CELL)
            box = dict(box, x=(lo + hi) / 2, w=hi - lo)
    else:
        for sgn in (-1, 1):
            k = 0
            while k * CELL < max_gap:
                j = (j0 - 1 - k) if sgn < 0 else (j1 + 1 + k)
                if j < 0 or j >= GH or room_mask[j, i0:i1 + 1].mean() < 0.5:
                    break
                k += 1
            if k * CELL < max_gap:
                gap = lowseen[(j0 - k):j0, i0:i1 + 1] if sgn < 0 else lowseen[j1 + 1:j1 + 1 + k, i0:i1 + 1]
                if gap.size == 0 or gap.mean() < 0.3:
                    if best is None or k < best[1]:
                        best = (sgn, k)
        if best:
            sgn, k = best
            lo, hi = box["y"] - box["d"] / 2, box["y"] + box["d"] / 2
            lo, hi = (lo - k * CELL, hi) if sgn < 0 else (lo, hi + k * CELL)
            box = dict(box, y=(lo + hi) / 2, d=hi - lo)
    return box


def simplify_rect(poly, tol=0.02):
    out = []
    n = len(poly)
    for k in range(n):
        a, b, c = poly[k - 1], poly[k], poly[(k + 1) % n]
        if abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-6:
            out.append(b)
    return np.array(out)


def segment(mask, top, tol):
    GH, GW = mask.shape
    lab = -np.ones((GH, GW), int)
    segs = {}
    nid = 0
    for j0, i0 in zip(*np.nonzero(mask)):
        if lab[j0, i0] >= 0:
            continue
        q = deque([(j0, i0)])
        lab[j0, i0] = nid
        segs[nid] = []
        tot, cnt = 0.0, 0
        while q:
            j, i = q.popleft()
            segs[nid].append((j, i))
            tot += top[j, i]
            cnt += 1
            mean = tot / cnt
            for dj, di in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                jn, inn = j + dj, i + di
                # 이웃끼리 + 덩어리 평균과도 비슷해야(조금씩 이어지는 다리로 의자·책상이 합쳐지지 않게)
                if (0 <= jn < GH and 0 <= inn < GW and mask[jn, inn] and lab[jn, inn] < 0
                        and abs(top[jn, inn] - top[j, i]) < tol and abs(top[jn, inn] - mean) < tol):
                    lab[jn, inn] = nid
                    q.append((jn, inn))
        nid += 1
    return segs


def footprint(f):
    c, s_ = math.cos(f["rot"]), math.sin(f["rot"])
    ex, ey = np.array([c, -s_]), np.array([s_, c])
    ctr = np.array([f["x"], f["y"]])
    return np.array([ctr + sx * f["w"] / 2 * ex + sy * f["d"] / 2 * ey for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1))])
