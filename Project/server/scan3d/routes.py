"""사진 여러 장 API(Flask Blueprint). 형식은 Project/docs/DESIGN.md 7장. Created: 2026-12-08

  POST /api/scan                     {space}                → 201 {"job": "<16자>"}
  POST /api/scan/<job>/photo/<i>     본문 = JPEG(가로 사진)  → {"n": 올라온 장수}
  POST /api/scan/<job>/check         {height}(cm)           → 202 (찍는 도중 확인: 안 찍힌 벽·다음 자리)
  POST /api/scan/<job>/start         {height}(cm)           → 202 (최종 처리)
  GET  /api/scan/<job>                                      → {stage, n, done, started, error, notice, check, result}
  GET  /api/scan/<job>/points.bin                           → 점 구름(uint32 개수 + float32 xyz + uint8 rgb)
  GET/PUT /api/project                                      → 휴대폰 작업 파일을 PC에도 보관(임시 주소가 바뀌어도 이어서)

사진은 한 장씩 올린다: 임시 공개 주소(serveo)는 가끔 끊기고 긴 요청을 자르므로, 한 장 실패해도 그 장만 다시 보내면 된다.
"""
import io
import json
import time

from flask import Blueprint, jsonify, request, send_file
from PIL import Image

from . import availability, jobs

bp = Blueprint("scan3d", __name__)

MAX_PHOTO_BYTES = 8 * 1024 * 1024
MAX_PROJECT_BYTES = 64 * 1024 * 1024
PROJECT_FILE = jobs.JOBS_DIR / "project.json"

MSG_NO_JOB = "사진 여러 장 작업을 찾을 수 없어요(3일이 지나 지워졌을 수 있어요). 처음부터 다시 찍어 주세요."
MSG_BAD_PHOTO = "사진을 읽지 못했어요. JPG 사진을 다시 보내 주세요."
MSG_PORTRAIT = "세로 사진은 쓸 수 없어요(3D 엔진이 위아래를 잘라 써요). 휴대폰을 가로로 들고 찍어 주세요."
MSG_TOO_MANY = f"사진은 한 공간에 {jobs.MAX_PHOTOS}장까지예요(넘으면 GPU 메모리가 넘쳐요)."
MSG_STARTED = "이미 배치도를 만들고 있어요(또는 만들었어요). 새로 찍으려면 처음부터 다시 시작해 주세요."


def _err(status, msg):
    return jsonify(error=msg), status


def _job(jid):
    return jobs.get(jid)


def _height():
    body = request.get_json(silent=True) or {}
    return body.get("height", 170)


@bp.before_request
def need_3d():
    if request.path.startswith("/api/project"):
        return None
    ok, msg = availability()
    if not ok:
        return _err(503, msg)
    return None


@bp.post("/api/scan")
def new_job():
    body = request.get_json(silent=True) or {}
    space = str(body.get("space") or "")[:20] or None
    job = jobs.new(space)
    return jsonify(job=job["id"]), 201


@bp.post("/api/scan/<jid>/photo/<int:i>")
def add_photo(jid, i):
    job = _job(jid)
    if not job:
        return _err(404, MSG_NO_JOB)
    if job.get("started"):
        return _err(409, MSG_STARTED)
    if not (0 <= i < jobs.MAX_PHOTOS):
        return _err(400, MSG_TOO_MANY)
    data = request.get_data(cache=False)
    if not data or len(data) > MAX_PHOTO_BYTES:
        return _err(400, MSG_BAD_PHOTO)
    try:
        im = Image.open(io.BytesIO(data))
        if im.format != "JPEG" or im.width * im.height > 40_000_000:
            raise ValueError
        w, h = im.size
        im.verify()
    except Exception:
        return _err(400, MSG_BAD_PHOTO)
    if h > w:
        return _err(400, MSG_PORTRAIT)
    return jsonify(n=jobs.add_photo(job, i, data))


@bp.post("/api/scan/<jid>/check")
def check(jid):
    job = _job(jid)
    if not job:
        return _err(404, MSG_NO_JOB)
    if job["n"] < jobs.MIN_CHECK:
        return _err(400, f"사진이 {jobs.MIN_CHECK}장은 있어야 확인할 수 있어요.")
    if not job.get("started"):
        jobs.ask_check(job, _height())
    return jsonify(ok=True), 202


@bp.post("/api/scan/<jid>/start")
def start(jid):
    job = _job(jid)
    if not job:
        return _err(404, MSG_NO_JOB)
    if job["n"] < jobs.MIN_START:
        return _err(400, f"사진이 {jobs.MIN_START}장보다 적어요. 12장 이상 찍어 주세요.")
    jobs.start(job, _height())
    return jsonify(ok=True), 202


@bp.get("/api/scan/<jid>")
def status(jid):
    job = _job(jid)
    if not job:
        return _err(404, MSG_NO_JOB)
    return jsonify(jobs.public(job))


@bp.get("/api/scan/<jid>/points.bin")
def points(jid):
    p = jobs.points_path(jid)
    if not _job(jid) or not p.exists():
        return _err(404, MSG_NO_JOB)
    return send_file(p, mimetype="application/octet-stream", max_age=0)


# ---------------------------------------------------------------- 작업 파일 보관
# 휴대폰은 임시 주소(serveo)로 앱을 연다. 주소가 바뀌면 브라우저 입장에선 다른 사이트라 브라우저에 저장한 작업이 안 보인다.
# 그래서 앱이 저장할 때마다 PC에도 한 벌 두고, 새 주소로 열면 이어서 하게 한다(이 PC 서버 한 대 = 작업 하나).

@bp.get("/api/project")
def get_project():
    if not PROJECT_FILE.exists():
        return "", 204          # 없음은 오류가 아니다(앱이 열릴 때마다 묻는다 — 404면 브라우저 콘솔에 빨간 줄이 남는다)
    return send_file(PROJECT_FILE, mimetype="application/json", max_age=0)


@bp.put("/api/project")
def put_project():
    try:
        request.max_content_length = MAX_PROJECT_BYTES      # 360° 사진이 든 작업 파일은 20 MB를 넘을 수 있다
    except Exception:
        pass
    data = request.get_data(cache=False)
    try:
        obj = json.loads(data)
        if obj.get("app") != "banglog-scan" or not isinstance(obj.get("spaces"), list):
            raise ValueError
    except Exception:
        return _err(400, "방로그 스캔 작업 파일이 아니에요.")
    jobs.JOBS_DIR.mkdir(exist_ok=True)
    tmp = PROJECT_FILE.with_suffix(".tmp")
    tmp.write_bytes(data)
    tmp.replace(PROJECT_FILE)
    return jsonify(ok=True, savedAt=time.time())
