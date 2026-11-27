# Vendored from https://github.com/sunset1995/HorizonNet (MIT, (c) 2019 Cheng Sun)
# commit 43b7fdea131e306f781a57b5476dd37390040fa5
# Created: 2026-11-27 (이 프로젝트로 가져온 날)
# 원본 inference.py에서 추론에 필요한 부분만 남겼다(명령줄 실행부·시각화·tqdm 제거).
# 원본 inference()를 run_net()(네트워크)과 post_process()(후처리)로 나눴지만 계산은 같다.
# 바꾼 점은 ../NOTICE.md 참고.
import logging

import numpy as np
from scipy.ndimage import maximum_filter  # [patch] 폐기 예정인 scipy.ndimage.filters 대신
from shapely.geometry import Polygon

import torch

from .misc import post_proc

log = logging.getLogger(__name__)


def find_N_peaks(signal, r=29, min_v=0.05, N=None):
    max_v = maximum_filter(signal, size=r, mode='wrap')
    pk_loc = np.where(max_v == signal)[0]
    pk_loc = pk_loc[signal[pk_loc] > min_v]
    if N is not None:
        order = np.argsort(-signal[pk_loc])
        pk_loc = pk_loc[order[:N]]
        pk_loc = pk_loc[np.argsort(pk_loc)]
    return pk_loc, signal[pk_loc]


def augment(x_img, flip, rotate):
    x_img = x_img.numpy()
    aug_type = ['']
    x_imgs_augmented = [x_img]
    if flip:
        aug_type.append('flip')
        x_imgs_augmented.append(np.flip(x_img, axis=-1))
    for shift_p in rotate:
        shift = int(round(shift_p * x_img.shape[-1]))
        aug_type.append('rotate %d' % shift)
        x_imgs_augmented.append(np.roll(x_img, shift, axis=-1))
    return torch.FloatTensor(np.concatenate(x_imgs_augmented, 0)), aug_type


def augment_undo(x_imgs_augmented, aug_type):
    x_imgs_augmented = x_imgs_augmented.cpu().numpy()
    sz = x_imgs_augmented.shape[0] // len(aug_type)
    x_imgs = []
    for i, aug in enumerate(aug_type):
        x_img = x_imgs_augmented[i*sz : (i+1)*sz]
        if aug == 'flip':
            x_imgs.append(np.flip(x_img, axis=-1))
        elif aug.startswith('rotate'):
            shift = int(aug.split()[-1])
            x_imgs.append(np.roll(x_img, -shift, axis=-1))
        elif aug == '':
            x_imgs.append(x_img)
        else:
            raise NotImplementedError()

    return np.array(x_imgs)


def run_net(net, x, device, flip=False, rotate=()):
    '''
    [patch] 원본 inference()의 앞부분: 네트워크 계산 + 테스트 증강 되돌리기.
    x: tensor in shape [1, 3, 512, 1024]
    '''
    x, aug_type = augment(x, flip, rotate)
    y_bon_, y_cor_ = net(x.to(device))
    y_bon_ = augment_undo(y_bon_.cpu(), aug_type).mean(0)
    y_cor_ = augment_undo(torch.sigmoid(y_cor_).cpu(), aug_type).mean(0)
    return y_bon_, y_cor_


def post_process(y_bon_, y_cor_, H, W, force_cuboid=False, force_raw=False, min_v=None, r=0.05):
    '''
    [patch] 원본 inference()의 뒷부분(후처리). 식과 상수는 원본 그대로다.
    입력 배열을 바꾸지 않으므로 같은 출력으로 여러 번(예: 일반 → 직육면체) 호출할 수 있다.
    '''
    y_bon_ = (y_bon_[0] / np.pi + 0.5) * H - 0.5
    y_bon_[0] = np.clip(y_bon_[0], 1, H/2-1)
    y_bon_[1] = np.clip(y_bon_[1], H/2+1, H-2)
    y_cor_ = y_cor_[0, 0]

    # Init floor/ceil plane
    z0 = 50
    _, z1 = post_proc.np_refine_by_fix_z(*y_bon_, z0)

    if force_raw:
        # Do not run post-processing, export raw polygon (1024*2 vertices) instead.
        # [TODO] Current post-processing lead to bad results on complex layout.
        cor = np.stack([np.arange(1024), y_bon_[0]], 1)

    else:
        # Detech wall-wall peaks
        if min_v is None:
            min_v = 0 if force_cuboid else 0.05
        r = int(round(W * r / 2))
        N = 4 if force_cuboid else None
        xs_ = find_N_peaks(y_cor_, r=r, min_v=min_v, N=N)[0]

        # Generate wall-walls
        cor, xy_cor = post_proc.gen_ww(xs_, y_bon_[0], z0, tol=abs(0.16 * z1 / 1.6), force_cuboid=force_cuboid)
        if not force_cuboid:
            # Check valid (for fear self-intersection)
            xy2d = np.zeros((len(xy_cor), 2), np.float32)
            for i in range(len(xy_cor)):
                xy2d[i, xy_cor[i]['type']] = xy_cor[i]['val']
                xy2d[i, xy_cor[i-1]['type']] = xy_cor[i-1]['val']
            if not Polygon(xy2d).is_valid:
                # [patch] print(..., file=sys.stderr) → logging
                log.warning('Fail to generate valid general layout; generating cuboid as fallback.')
                xs_ = find_N_peaks(y_cor_, r=r, min_v=0, N=4)[0]
                cor, xy_cor = post_proc.gen_ww(xs_, y_bon_[0], z0, tol=abs(0.16 * z1 / 1.6), force_cuboid=True)

    # Expand with btn coory
    cor = np.hstack([cor, post_proc.infer_coory(cor[:, 1], z1 - z0, z0)[:, None]])

    # Collect corner position in equirectangular
    cor_id = np.zeros((len(cor)*2, 2), np.float32)
    for j in range(len(cor)):
        cor_id[j*2] = cor[j, 0], cor[j, 1]
        cor_id[j*2 + 1] = cor[j, 0], cor[j, 2]

    # Normalized to [0, 1]
    cor_id[:, 0] /= W
    cor_id[:, 1] /= H

    return cor_id, z0, z1


def inference(net, x, device, flip=False, rotate=(),
              force_cuboid=False, force_raw=False, min_v=None, r=0.05):
    '''
    net   : the trained HorizonNet
    x     : tensor in shape [1, 3, 512, 1024]
    flip  : fliping testing augmentation
    rotate: horizontal rotation testing augmentation
    [patch] visualize 인자와 vis_out 반환값을 뺐다 → (cor_id, z0, z1)을 돌려준다.
    '''
    H, W = tuple(x.shape[2:])
    y_bon_, y_cor_ = run_net(net, x, device, flip, rotate)
    return post_process(y_bon_, y_cor_, H, W, force_cuboid=force_cuboid,
                        force_raw=force_raw, min_v=min_v, r=r)
