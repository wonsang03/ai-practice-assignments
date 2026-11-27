# Vendored from https://github.com/sunset1995/HorizonNet (MIT, (c) 2019 Cheng Sun)
# commit 43b7fdea131e306f781a57b5476dd37390040fa5 — 바꾼 점은 ../NOTICE.md 참고.
# Created: 2026-11-27 (이 프로젝트로 가져온 날)
import hashlib
import io

import torch
import torch.nn as nn
from collections import OrderedDict


def group_weight(module):
    # Group module parameters into two group
    # One need weight_decay and the other doesn't
    group_decay = []
    group_no_decay = []
    for m in module.modules():
        if isinstance(m, nn.Linear):
            group_decay.append(m.weight)
            if m.bias is not None:
                group_no_decay.append(m.bias)
        elif isinstance(m, nn.modules.conv._ConvNd):
            group_decay.append(m.weight)
            if m.bias is not None:
                group_no_decay.append(m.bias)
        elif isinstance(m, nn.modules.batchnorm._BatchNorm):
            if m.weight is not None:
                group_no_decay.append(m.weight)
            if m.bias is not None:
                group_no_decay.append(m.bias)
        elif isinstance(m, nn.GroupNorm):
            if m.weight is not None:
                group_no_decay.append(m.weight)
            if m.bias is not None:
                group_no_decay.append(m.bias)

    assert len(list(module.parameters())) == len(group_decay) + len(group_no_decay)
    return [dict(params=group_decay), dict(params=group_no_decay, weight_decay=.0)]


def adjust_learning_rate(optimizer, args):
    if args.cur_iter < args.warmup_iters:
        frac = args.cur_iter / args.warmup_iters
        step = args.lr - args.warmup_lr
        args.running_lr = args.warmup_lr + step * frac
    else:
        frac = (float(args.cur_iter) - args.warmup_iters) / (args.max_iters - args.warmup_iters)
        scale_running_lr = max((1. - frac), 0.) ** args.lr_pow
        args.running_lr = args.lr * scale_running_lr

    for param_group in optimizer.param_groups:
        param_group['lr'] = args.running_lr


def save_model(net, path, args):
    state_dict = OrderedDict({
        'args': args.__dict__,
        'kwargs': {
            'backbone': net.backbone,
            'use_rnn': net.use_rnn,
        },
        'state_dict': net.state_dict(),
    })
    torch.save(state_dict, path)


class CheckpointHashError(ValueError):
    """[patch] 체크포인트 파일의 sha256이 기대값과 다르다(손상됐거나 다른 파일)."""

    def __init__(self, path, expected, actual):
        super().__init__('checkpoint sha256 mismatch: %s (expected %s, got %s)' % (path, expected, actual))
        self.path, self.expected, self.actual = path, expected, actual


def load_trained_model(Net, path, expected_sha256):
    # [patch] torch 2.6+는 weights_only=True가 기본인데, 이 체크포인트는 argparse 설정(dict) 등
    # 텐서가 아닌 값도 담고 있어 weights_only=False가 필요하다. 이 옵션은 pickle 코드를 실행할 수
    # 있으므로 먼저 파일 전체의 sha256을 기대값과 비교하고, 확인한 '같은 바이트'(메모리)를 불러온다.
    # (확인과 불러오기 사이에 파일이 바뀌어도 확인하지 않은 내용이 실행되지 않는다.)
    if not expected_sha256:
        raise ValueError('expected_sha256 is required')
    with open(path, 'rb') as f:
        data = f.read()
    actual = hashlib.sha256(data).hexdigest()
    if actual.lower() != expected_sha256.lower():
        raise CheckpointHashError(path, expected_sha256, actual)
    state_dict = torch.load(io.BytesIO(data), map_location='cpu', weights_only=False)
    del data
    # 네트워크 구조는 체크포인트에 저장된 kwargs(backbone, use_rnn)로 만든다.
    net = Net(**state_dict['kwargs'])
    net.load_state_dict(state_dict['state_dict'])
    return net
