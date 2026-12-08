# -*- coding: utf-8 -*-
"""설치 확인(자가 진단) — Project/check.bat이 3D용 가상환경의 파이썬으로 부른다.

Created: 2026-12-08

  python selftest.py [--port 5005] [--keep]

왜: 저장소를 내려받은 사람이 휴대폰·방 사진 없이도 '내 PC에서 제대로 되는지'를 한 번에 알 수 있게.
차례로 확인한다: 설치 표시 → PyTorch·그래픽카드 → VGGT·SAM2 코드 → 모델 가중치 → PC 서버 → 예시 사진 14장(합성 원룸)으로
실제 3D 처리 → 정답과 비교(방 윤곽 IoU·가구 찾음·점 구름). 서버가 꺼져 있으면 잠깐 켰다가 끝나면 끈다(--keep이면 둔다).
마지막 줄에 통과/실패와 고칠 방법을 쓴다. 종료 코드 0 = 통과.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

SERVER = Path(__file__).resolve().parent
PROJECT = SERVER.parent
SAMPLE = PROJECT / "web" / "samples" / "scan_oneroom"
SAMPLE_HEIGHT = 149          # 예시 사진은 휴대폰 1.30 m(= 키 149 cm × 0.87)에서 찍었다
PASS_IOU, PASS_FOUND = 0.70, 3   # 이 PC 기준(RTX 8 GB) IoU 0.95·가구 6/6 — 여유를 크게 둔 합격선

sys.path.insert(0, str(SERVER))
sys.path.insert(0, str(PROJECT / "tools"))

problems = []        # (무엇이, 어떻게 고치나)
warnings = []


def line(mark, text):
    print(f"  [{mark}] {text}", flush=True)


def ok(text):
    line("OK", text)


def warn(text, fix=""):
    line("주의", text)
    warnings.append((text, fix))


def bad(text, fix):
    line("실패", text)
    problems.append((text, fix))


def finish(code):
    print()
    if problems:
        print("=" * 60)
        print(" 결과: 실패 — 아래를 고친 뒤 check.bat을 다시 실행해 주세요.")
        print("=" * 60)
        for text, fix in problems:
            print(f" - {text}\n   → {fix}")
    else:
        print("=" * 60)
        print(" 결과: 통과 — 이 PC에서 사진 여러 장 3D가 제대로 돌아요.")
        print("=" * 60)
        print(" 다음: start.bat을 켜고 앱(http://127.0.0.1:5005)에서 '예시로 해 보기 → 사진 14장으로 3D'를 눌러 보거나,")
        print("       PC 화면의 QR을 휴대폰으로 찍어 내 방을 찍어 보세요.")
    for text, fix in warnings:
        print(f" (참고) {text}" + (f" → {fix}" if fix else ""))
    sys.exit(code)


# ───── 1~4. 설치 ─────
def check_install():
    import scan3d
    import setup_3d
    print(f"\n[1/6] 설치 자리: {scan3d.VENV3D}")
    if setup_3d.MARK.exists() and setup_3d.MARK.read_text(encoding="utf-8").strip() == setup_3d.SETUP_VERSION:
        ok("처음 설치가 끝나 있어요.")
    else:
        bad("처음 설치가 끝나지 않았어요.", "start.bat을 먼저 실행해 설치를 끝내 주세요(처음 한 번 약 10 GB, 20~40분).")

    print("\n[2/6] PyTorch·그래픽카드")
    # 그래픽카드 메모리를 서버에 남겨 두려고 따로 띄운 파이썬에서 확인하고 바로 끝낸다
    code = ("import json, torch; d = {'torch': torch.__version__, 'cuda': torch.cuda.is_available()}\n"
            "if d['cuda']:\n p = torch.cuda.get_device_properties(0); d.update(name=p.name, vram=round(p.total_memory / 2**30, 1))\n"
            "print(json.dumps(d))")
    r = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        bad("PyTorch를 불러오지 못했어요: " + ((r.stderr or "").strip().splitlines() or ["?"])[-1],
            "start.bat을 다시 실행해 주세요. 계속되면 설치 폴더(위 [1/6] 자리)를 지우고 start.bat으로 새로 설치해 주세요.")
        return None
    info = json.loads(r.stdout.strip().splitlines()[-1])
    if info["cuda"]:
        ok(f"PyTorch {info['torch']} · GPU {info['name']} ({info['vram']} GB)")
        if info["vram"] < 6:
            warn(f"그래픽카드 메모리가 {info['vram']} GB예요.", "8 GB 미만이면 사진을 12장쯤으로 줄여 주세요.")
    else:
        warn(f"PyTorch {info['torch']} · GPU 없이 CPU로 돌아요.", "처리가 GPU보다 훨씬 느려요(몇 분~수십 분). NVIDIA 그래픽카드가 있으면 드라이버를 설치한 뒤 설치 폴더를 지우고 start.bat을 다시 실행해 주세요.")

    print("\n[3/6] 3D 엔진 코드")
    avail, msg = scan3d.availability()
    for mod, name in (("vggt", "VGGT(Meta)"), ("sam2", "SAM2(Meta)")):
        if setup_3d.has_module(mod):
            ok(f"{name} 설치됨")
        else:
            bad(f"{name} 코드가 없어요.", "start.bat을 다시 실행해 주세요(빠진 단계만 다시 설치해요).")
    if not avail:
        bad(msg, "start.bat을 다시 실행해 주세요.")

    print("\n[4/6] 모델 가중치")
    hub = Path(os.environ["HF_HOME"]) / "hub"
    for repo, fname, label in (("facebook/VGGT-1B", "model.safetensors", "VGGT-1B(약 5 GB)"),
                               ("facebook/sam2.1-hiera-small", "sam2.1_hiera_small.pt", "SAM2.1-small")):
        snaps = hub / ("models--" + repo.replace("/", "--")) / "snapshots"
        found = [p for p in snaps.glob("*/" + fname)] if snaps.is_dir() else []
        if found and found[0].stat().st_size > 1_000_000:
            ok(f"{label}: {found[0].stat().st_size / 2**30:.2f} GB")
        else:
            bad(f"{label} 가중치가 없어요.", "인터넷에 연결한 뒤 start.bat을 다시 실행해 주세요(받다 끊긴 곳부터 이어 받아요).")
    try:
        import weights
        if weights.check_weights(weights.WEIGHTS_PATH)[0]:
            ok("HorizonNet(360° 모서리 찾기)")
        else:
            warn("HorizonNet 가중치가 없어요 — 360° 사진의 'AI로 방 맞추기'만 꺼져요(사진 여러 장과는 상관없음).",
                 "쓰려면 server 폴더에서 download_weights.py 실행")
    except Exception as e:      # 360° 쪽은 선택 기능이라 확인 실패도 참고로만
        warn(f"HorizonNet 확인 못 함: {e}")
    return info


# ───── 5. 서버 ─────
def health(base):
    import requests
    try:
        r = requests.get(base + "/api/health", timeout=3)
        return r.json() if r.ok else {"_other": True}
    except ValueError:
        return {"_other": True}           # 다른 프로그램이 그 포트를 쓰는 중
    except Exception:
        return None


def ensure_server(port, keep):
    print(f"\n[5/6] PC 서버(포트 {port})")
    base = f"http://127.0.0.1:{port}"
    h = health(base)
    if h and h.get("_other"):
        warn(f"{port}번 포트를 다른 프로그램이 쓰고 있어요 → {port + 1}번으로 시험해요.", f"start.bat --port {port + 1} 처럼 다른 포트로 켤 수 있어요.")
        port += 1
        base = f"http://127.0.0.1:{port}"
        h = health(base)
    if h and not h.get("_other"):
        if not h.get("scan"):
            bad("서버는 켜져 있는데 사진 여러 장 3D가 꺼져 있어요.",
                "그 서버 창을 닫고 start.bat으로 다시 켜 주세요(다른 파이썬으로 켠 서버일 수 있어요).")
            return None, None
        ok(f"이미 켜져 있는 서버를 써요 ({h.get('scanDevice')}).")
        return base, None
    log = Path(tempfile.gettempdir()) / "banglog-selftest-server.log"
    print(f"  서버가 꺼져 있어서 잠깐 켜요(기록: {log}) …", flush=True)
    fh = open(log, "w", encoding="utf-8", errors="replace")
    env = dict(os.environ, PYTHONUTF8="1", PYTHONIOENCODING="utf-8")
    proc = subprocess.Popen([sys.executable, str(SERVER / "serve.py"), "--no-tunnel", "--no-browser", "--port", str(port)],
                            cwd=str(SERVER), stdout=fh, stderr=subprocess.STDOUT, env=env,
                            creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
    t0 = time.time()
    while time.time() - t0 < 180:
        if proc.poll() is not None:
            fh.close()
            tail = log.read_text(encoding="utf-8", errors="replace").strip().splitlines()[-3:]
            bad("서버가 켜지다가 멈췄어요: " + " / ".join(tail), "기록 파일을 확인하고, start.bat을 다시 실행해 주세요.")
            return None, None
        h = health(base)
        if h and h.get("scan"):
            ok(f"서버를 켰어요 ({round(time.time() - t0)}초, {h.get('scanDevice')}).")
            return base, (None if keep else (proc, fh))
        time.sleep(2)
    proc.terminate()
    bad("서버가 3분 안에 켜지지 않았어요.", f"기록 파일({log})을 확인해 주세요.")
    return None, None


def stop_server(handle):
    if not handle:
        return
    proc, fh = handle
    proc.terminate()
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()
    fh.close()
    print("  (시험하려고 켠 서버를 껐어요.)")


# ───── 6. 예시 사진으로 실제 처리 ─────
def run_sample(base, info):
    import numpy as np
    import requests
    import eval_scan
    print(f"\n[6/6] 예시 사진 14장(합성 원룸, 정답 있음)으로 실제 3D 처리")
    photos = eval_scan.photos_of(SAMPLE)
    gt = json.loads((SAMPLE / "gt.json").read_text(encoding="utf-8"))
    t0 = time.time()
    job = requests.post(base + "/api/scan", json={"space": "room"}, timeout=30).json()["job"]
    for i, p in enumerate(photos):
        requests.post(f"{base}/api/scan/{job}/photo/{i}", data=eval_scan.jpeg(p),
                      headers={"Content-Type": "image/jpeg"}, timeout=60).raise_for_status()
    ok(f"사진 {len(photos)}장 올림 ({time.time() - t0:.1f}초)")
    requests.post(f"{base}/api/scan/{job}/start", json={"height": SAMPLE_HEIGHT}, timeout=30).raise_for_status()
    limit = 600 if (info or {}).get("cuda") else 3600     # CPU는 훨씬 느리다
    t1, last = time.time(), ""
    while True:
        st = requests.get(f"{base}/api/scan/{job}", timeout=30).json()
        if st.get("done"):
            break
        stage = st.get("stage") or "차례 기다리는 중"
        if stage != last:
            print(f"    … {stage} ({round(time.time() - t1)}초)", flush=True)
            last = stage
        if time.time() - t1 > limit:
            bad(f"{limit // 60}분 안에 끝나지 않았어요(마지막 단계: {stage}).", "다른 프로그램이 그래픽카드를 쓰고 있지 않은지 확인해 주세요.")
            return
        time.sleep(2)
    if st.get("error"):
        bad("처리 중 오류: " + st["error"], "start.bat 창의 오류 줄을 확인해 주세요. GPU 메모리 문제면 다른 프로그램을 닫고 다시 해 주세요.")
        return
    res = st["result"]
    s = eval_scan.score(res, gt)
    pts = requests.get(f"{base}/api/scan/{job}/points.bin", timeout=60).content
    npts = int(np.frombuffer(pts[:4], np.uint32)[0]) if len(pts) >= 4 else 0
    ok(f"처리 {st.get('secs')}초 · 벽 모서리 {len(res['room']['corners'])}개 · 가구 덩어리 {len(res['room']['furniture'])}개 · 점 {npts:,}개")
    found, total = (int(x) for x in s["furniture_found"].split("/"))
    print(f"    정답과 비교: 방 윤곽 IoU {s['iou']:.2f} (1 = 완전히 겹침, 합격 {PASS_IOU}) · 가구 {found}/{total} 찾음 (합격 {PASS_FOUND}개 이상)")
    if st.get("notice"):
        print(f"    서버 안내: {st['notice']}")
    if s["iou"] < PASS_IOU:
        bad(f"방 윤곽이 정답과 덜 맞아요(IoU {s['iou']:.2f}).", "설치가 꼬였을 수 있어요. 설치 폴더를 지우고 start.bat으로 새로 설치해 주세요.")
    if found < PASS_FOUND:
        bad(f"가구를 {found}개만 찾았어요.", "설치가 꼬였을 수 있어요. 설치 폴더를 지우고 start.bat으로 새로 설치해 주세요.")
    if npts <= 0:
        bad("3D 점 구름이 비어 있어요.", "start.bat 창의 오류 줄을 확인해 주세요.")


def main():
    ap = argparse.ArgumentParser(description="방로그 스캔 설치 확인")
    ap.add_argument("--port", type=int, default=5005)
    ap.add_argument("--keep", action="store_true", help="시험하려고 켠 서버를 끄지 않고 둔다")
    a = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    print("방로그 스캔 — 설치 확인")
    print(f"  파이썬 {sys.version.split()[0]} · {sys.executable}")
    info = check_install()
    if problems:                       # 설치가 덜 됐으면 서버·처리 시험은 의미가 없다
        finish(1)
    base, handle = ensure_server(a.port, a.keep)
    try:
        if base:
            run_sample(base, info)
    except Exception as e:             # 연결 끊김 등 — 무슨 일인지 한 줄로
        bad(f"예시 처리 중 문제: {type(e).__name__}: {e}", "start.bat 창(또는 서버 기록)의 오류 줄을 확인해 주세요.")
    finally:
        stop_server(handle)
    finish(1 if problems else 0)


if __name__ == "__main__":
    main()
