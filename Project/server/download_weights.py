"""HorizonNet 가중치(resnet50_rnn__zind.pth, 약 135MB)를 Hugging Face에서 받아 models/에 둔다.

Created: 2026-11-27

실행: python download_weights.py          (받기 전에 이용 조건 동의를 묻는다)
      python download_weights.py --yes    (이미 동의한 경우)

- 출처: https://huggingface.co/sunset1995/HorizonNet (HorizonNet 코드는 MIT, (c) 2019 Cheng Sun)
- 이 가중치는 Zillow Indoor Dataset(ZInD)으로 학습되었다. HorizonNet README에 따르면 가중치를 받으면
  학습 데이터셋의 라이선스·이용 조건에 동의하는 것이다: https://github.com/zillow/zind
- 받은 파일은 sha256을 확인한 뒤에만 제자리(models/resnet50_rnn__zind.pth)로 옮긴다.
"""
import argparse
import hashlib
import os
import sys

import requests

import weights

TERMS = (
    "이 모델 가중치는 Zillow Indoor Dataset(ZInD)으로 학습되었습니다.\n"
    "받으면 ZInD 데이터셋의 라이선스·이용 조건에 동의하는 것입니다: https://github.com/zillow/zind\n"
    "(출처: https://huggingface.co/sunset1995/HorizonNet)"
)


def download(url, dest, expected_sha256, expected_size, timeout=60):
    """url을 dest로 받는다. 진행률을 보여 주고, sha256이 맞을 때만 dest로 옮긴다."""
    part = str(dest) + ".part"
    h = hashlib.sha256()
    done = 0
    with requests.get(url, stream=True, timeout=timeout) as res:
        res.raise_for_status()
        total = int(res.headers.get("Content-Length") or expected_size)
        with open(part, "wb") as f:
            for chunk in res.iter_content(chunk_size=1 << 20):
                if not chunk:
                    continue
                f.write(chunk)
                h.update(chunk)
                done += len(chunk)
                pct = done * 100 / total if total else 0
                print(f"\r  {done / 1e6:7.1f} / {total / 1e6:.1f} MB ({pct:5.1f}%)", end="", flush=True)
    print()
    actual = h.hexdigest()
    if actual != expected_sha256 or done != expected_size:
        os.remove(part)
        raise SystemExit(f"[오류] 받은 파일이 예상과 다릅니다(sha256 {actual[:16]}…, {done} bytes). "
                         "인터넷 연결을 확인하고 다시 실행해 주세요.")
    os.replace(part, dest)


def main():
    parser = argparse.ArgumentParser(description="Download HorizonNet ZInD weights")
    parser.add_argument("--yes", action="store_true", help="agree to the dataset terms without asking")
    parser.add_argument("--force", action="store_true", help="download again even if a valid file exists")
    args = parser.parse_args()

    dest = weights.WEIGHTS_PATH
    ok, _ = weights.check_weights(dest)
    if ok and not args.force:
        print(f"이미 올바른 가중치가 있습니다: {dest}")
        return

    print(TERMS)
    if not args.yes:
        answer = input("동의하고 받을까요? (y/N) ").strip().lower()
        if answer not in ("y", "yes"):
            print("받지 않았습니다.")
            sys.exit(1)

    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"받는 중: {weights.WEIGHTS_URL}")
    try:
        download(weights.WEIGHTS_URL, dest, weights.WEIGHTS_SHA256, weights.WEIGHTS_SIZE)
    except requests.RequestException as e:
        raise SystemExit(f"[오류] 내려받지 못했습니다({type(e).__name__}). 인터넷 연결을 확인하고 다시 실행해 주세요.")
    print(f"완료: {dest} (sha256 확인됨)")


if __name__ == "__main__":
    main()
