"""사진 여러 장 작업: 사진 받기 → (찍는 도중) 확인 → 처리. GPU 작업은 한 번에 하나. Created: 2026-12-08

- 작업 폴더 `server/scan_jobs/<id>/`(git 제외 — 실제 집 사진): images/NN.jpg, job.json, points.bin.
  서버를 다시 켜거나 임시 공개 주소가 바뀌어도(15~20분마다) 같은 작업 번호로 이어서 찍고 결과를 다시 받는다.
- 일꾼 하나가 줄을 차례로 처리한다: 8 GB GPU에서 VGGT 두 개를 같이 돌리면 메모리가 넘친다(시험에서 확인).
- 찍는 도중 확인(6장째부터, 그 뒤 3장마다): 지금까지 사진으로 3D → 방 윤곽 → 안 찍힌 벽(빨강)과 다음에 설 자리(★).
  확인하는 동안 사진이 더 오면 끝난 뒤 한 번 더(예전 시험 서버는 그 요청을 버려 9장 결과에 머물렀다).
"""
import json
import logging
import queue
import secrets
import shutil
import threading
import time
import traceback
from pathlib import Path

from . import SERVER_DIR

log = logging.getLogger("banglog.scan")

JOBS_DIR = SERVER_DIR / "scan_jobs"
MAX_PHOTOS = 16          # 넘으면 GPU 메모리가 넘쳐 10배 느려진다
MIN_CHECK, MIN_START = 4, 8
KEEP_DAYS = 3            # 실제 집 사진이라 오래 두지 않는다
PUBLIC_KEYS = ("id", "stage", "n", "done", "started", "error", "notice", "secs", "check", "result", "space")

MSG_FLOOR = "바닥이나 벽을 찾지 못했어요. 바닥이 조금 보이게, 옆 사진과 절반쯤 겹치게 다시 찍어 주세요."
MSG_OOM = "GPU 메모리가 모자랐어요. 사진을 12장쯤으로 줄여 다시 해 주세요."

_jobs = {}
_lock = threading.RLock()
_q = queue.Queue()
_worker = None


def cam_height(height_cm):
    """방 사진은 화면을 보며 얼굴 앞에서 찍는다 → 키의 0.87쯤(170 cm → 1.48 m). 틀려도 천장 높이로 한 번 더 바로잡는다(layout3d CEIL_REL)."""
    try:
        h = float(height_cm)
    except (TypeError, ValueError):
        h = 170.0
    return min(max(h, 120.0), 210.0) / 100 * 0.87


def _dir(jid):
    return JOBS_DIR / jid


def _save(job):
    try:
        (_dir(job["id"]) / "job.json").write_text(json.dumps(job, ensure_ascii=False), encoding="utf-8")
    except Exception:
        log.exception("job save failed")


def load():
    """켤 때: 저장된 작업을 읽고, 오래된 작업은 지운다. 처리 도중 꺼졌던 작업은 다시 시작할 수 있게 되돌린다."""
    JOBS_DIR.mkdir(exist_ok=True)
    now = time.time()
    for p in sorted(JOBS_DIR.glob("*/job.json"), key=lambda q: q.stat().st_mtime):
        try:
            job = json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            continue
        if now - job.get("touched", 0) > KEEP_DAYS * 86400:
            shutil.rmtree(p.parent, ignore_errors=True)
            continue
        if job.get("started") and not job.get("done"):
            job.update(started=False, stage="사진 받는 중")
        if (job.get("check") or {}).get("state") in ("queued", "running"):
            job["check"] = {}
        _jobs[job["id"]] = job


def ensure_worker():
    global _worker
    with _lock:
        if _worker is None:
            load()
            _worker = threading.Thread(target=_work, daemon=True, name="scan-worker")
            _worker.start()


def public(job):
    return {k: job[k] for k in PUBLIC_KEYS if k in job}


def get(jid):
    with _lock:
        return _jobs.get(jid)


def new(space=None):
    ensure_worker()
    jid = secrets.token_hex(8)
    (_dir(jid) / "images").mkdir(parents=True, exist_ok=True)
    job = {"id": jid, "stage": "사진 받는 중", "n": 0, "done": False, "started": False, "created": time.time(),
           "touched": time.time(), "space": space}
    with _lock:
        _jobs[jid] = job
    _save(job)
    return job


def add_photo(job, i, data):
    (_dir(job["id"]) / "images" / f"{i:02d}.jpg").write_bytes(data)
    with _lock:
        job["n"] = len(list((_dir(job["id"]) / "images").glob("*.jpg")))
        job["touched"] = time.time()
    _save(job)
    return job["n"]


def ask_check(job, height_cm):
    with _lock:
        job["cam_h"] = cam_height(height_cm)
        if (job.get("check") or {}).get("state") in ("queued", "running"):
            job["recheck"] = True
            return
        job["check"] = {"state": "queued", "n": job["n"]}
    _q.put(("check", job["id"]))


def start(job, height_cm):
    with _lock:
        if job.get("started"):
            return
        job.update(started=True, done=False, error=None, cam_h=cam_height(height_cm),
                   stage=f"차례 기다리는 중(앞에 {_q.qsize()}개)")
    _save(job)
    _q.put(("final", job["id"]))


def points_path(jid):
    return _dir(jid) / "points.bin"


def preload():
    """서버를 켤 때 미리 VGGT를 올려 둔다(첫 작업이 20초 빨라짐)."""
    def run():
        try:
            from . import engine
            engine.model()
            log.info("VGGT ready")
        except Exception:
            log.exception("VGGT preload failed")
    threading.Thread(target=run, daemon=True).start()


# ---------------------------------------------------------------- 처리

def _paths(jid):
    return sorted((_dir(jid) / "images").glob("*.jpg"))


def _check(job):
    from . import convert, engine, layout3d
    d = _dir(job["id"])
    paths = _paths(job["id"])
    chk = job["check"]
    chk.update(state="running", n=len(paths))
    t0 = time.time()
    engine.run(paths, d / "check.npz")
    try:
        res = layout3d.analyze(str(d / "check.npz"), job.get("cam_h", 1.48))
    except Exception:
        traceback.print_exc()
        chk.update(state="done", ok=False, msg="아직 방 모양을 못 잡았어요. 안내대로 몇 장 더 찍어 주세요.", secs=round(time.time() - t0, 1))
        return
    fr = convert.Frame(res)
    walls, cov = convert.wall_coverage(res, fr)
    poly = fr.xy(res["poly"])
    objs = []
    for o in res["objs"]:
        x, y = fr.xy([[o["x"], o["y"]]])[0]
        objs.append({"x": convert.r3(x), "y": convert.r3(y), "w": convert.r3(o["w"]), "d": convert.r3(o["d"]), "rot": convert.r3(fr.rot(o["rot"]))})
    chk.update(state="done", ok=True, secs=round(time.time() - t0, 1), cov=round(cov, 2), walls=walls,
               suggest=convert.suggest(poly, walls), cams=[[convert.r3(a), convert.r3(b)] for a, b in fr.xy(res["cams"][:, :2])],
               poly=[[convert.r3(a), convert.r3(b)] for a, b in poly], objs=objs)
    (d / "check.npz").unlink(missing_ok=True)


MSG_WARMING = "3D 엔진 켜는 중(PC 서버를 켠 뒤 처음 한 번, 2~3분)"


def _final(job):
    # 서버를 막 켰으면 미리 올리기(preload)가 아직 가중치를 읽는 중이라 여기서 기다린다 → 그동안 '차례 기다리는 중'에 멈춰 보이지 않게
    job.update(stage=MSG_WARMING)
    from . import convert, engine, layout3d, naming
    d = _dir(job["id"])
    paths = _paths(job["id"])
    t0 = time.time()
    job.update(stage="3D 만드는 중" if engine.ready() else MSG_WARMING)
    if not engine.ready():
        engine.model()
        job.update(stage="3D 만드는 중")
    engine.run(paths, d / "vggt.npz")
    job.update(stage="벽·바닥·가구 찾는 중")
    try:
        res = layout3d.analyze(str(d / "vggt.npz"), job["cam_h"])
    except Exception as ex:
        traceback.print_exc()
        raise RuntimeError(MSG_FLOOR) from ex
    fr = convert.Frame(res)
    job.update(stage="가구 이름 붙이는 중")
    notice = None
    try:
        objs, notice = naming.name_objects(res, d / "images", paths)
    except Exception as ex:
        traceback.print_exc()
        objs = [dict(o, type="other") for o in res["objs"]]
        notice = f"가구 이름 붙이기는 실패했어요({type(ex).__name__}). 방 맞추기에서 종류를 골라 주세요."
    room, photos = convert.to_room(res, objs, fr)
    walls, cov = convert.wall_coverage(res, fr)
    warnings = []
    if cov < 0.7:
        warnings.append(f"벽이 {round(cov * 100)}%만 찍혔어요. 빨간 벽 쪽을 더 찍으면 윤곽이 정확해져요.")
    points_path(job["id"]).write_bytes(convert.points_bin(res, fr))
    (d / "vggt.npz").unlink(missing_ok=True)       # 50 MB — 결과를 만들었으면 필요 없다
    job.update(result={"room": room, "photos": photos, "quality": {"cov": round(cov, 2), "walls": walls, "warnings": warnings},
                       "engine": "vggt-1b", "pointsVersion": int(time.time())},
               notice=notice, stage="끝", done=True, secs=round(time.time() - t0, 1))


def _work():
    while True:
        kind, jid = _q.get()
        job = get(jid)
        if not job:
            continue
        if kind == "check":
            try:
                _check(job)
            except Exception as ex:
                traceback.print_exc()
                job["check"].update(state="done", ok=False, msg=f"확인 중 오류가 났어요({type(ex).__name__}). 계속 찍어 주세요.")
                _free()
            with _lock:
                again = job.pop("recheck", False) and not job.get("started")
                if again:
                    job["check"] = {"state": "queued", "n": job["n"]}
            if again:
                _q.put(("check", jid))
            _save(job)
            continue
        try:
            _final(job)
        except Exception as ex:
            traceback.print_exc()
            msg = str(ex) if isinstance(ex, RuntimeError) else f"처리 중 오류가 났어요({type(ex).__name__}). 다시 시도해 주세요."
            if "out of memory" in str(ex).lower():
                msg = MSG_OOM
            job.update(stage="실패", error=msg, done=True, started=False)
            _free()
        _save(job)


def _free():
    try:
        from . import engine
        engine.free()
    except Exception:
        pass
