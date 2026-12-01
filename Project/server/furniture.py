"""360° 파노라마에서 가구와 문·창의 방향(가로 범위)을 찾는다 — BAZE 게이트웨이 비전 모델.

Created: 2026-11-27

BAZE API 게이트웨이의 OpenAI 호환 chat completions API에 이미지를 base64 data URL로 보낸다
(Study-04/vision.py와 같은 방식이지만 가져다 쓰지 않고 이 폴더 안에서 따로 구현한다).

위치를 잘 잡도록 줄인 사본(1536×768 JPEG)에 30°마다 세로 눈금선과 각도(왼쪽 끝 0° → 오른쪽 끝 360°)를
그려 보내고, 모델에게 그 각도로 범위를 받는다. 각도 → u는 u = 각도 / 360 (u = 0이 사진 왼쪽 끝).
범위가 이음매(오른쪽 끝 360° = 왼쪽 끝 0°)를 넘으면 u0 > u1로 둔다(예: u0 = 0.95, u1 = 0.04).

API 키는 .env에서만 읽고, 오류 메시지·로그·응답에 절대 넣지 않는다. 요청마다 크레딧이 쓰이므로 자동 재시도는 없다.
"""
import base64
import io
import json
import math
import os
import re
from dataclasses import dataclass
from pathlib import Path

import requests
from dotenv import load_dotenv
from PIL import Image, ImageDraw, ImageFont

DEFAULT_BASE_URL = "https://api.baze.co/v1/gateway"
CHAT_PATH = "/chat/completions/"
DEFAULT_VISION_MODEL = "google/gemma-4-31B-it"
TIMEOUT_SECONDS = 90
GRID_SIZE = (1536, 768)
GRID_STEP_DEG = 30
MAX_ITEMS = 30
MAX_OPENINGS = 15
MIN_HALF_WIDTH_DEG = 1.5  # 시작 = 끝처럼 폭이 0인 범위는 양쪽으로 이만큼 넓힌다
DEDUPE_IOU = 0.5

# DESIGN.md 4장 표: type → 한국어 이름
FURNITURE_TYPES = {
    "bed": "침대",
    "desk": "책상",
    "chair": "의자",
    "wardrobe": "옷장",
    "shelf": "선반·수납장",
    "kitchen": "주방(싱크대·화구)",
    "fridge": "냉장고",
    "washer": "세탁기",
    "table": "테이블",
    "sofa": "소파",
    "tv": "TV·모니터",
    # 2026-12-01 화장실·현관 설비
    "toilet": "변기",
    "basin": "세면대",
    "shower": "샤워부스",
    "bathtub": "욕조",
    "shoe_cabinet": "신발장",
    "boiler": "보일러",
    "aircon": "에어컨",
    "other": "기타",
}

# 공간 종류(앱의 공간 고르기) → (한국어 이름, 그 공간에 흔한 물건). 프롬프트에 넣어 먼저 찾게 한다.
SPACE_HINTS = {
    "room": ("방", ("bed", "desk", "wardrobe", "shelf", "aircon")),
    "living": ("거실", ("sofa", "table", "tv", "shelf", "aircon")),
    "kitchen": ("부엌", ("kitchen", "fridge", "washer")),
    "bathroom": ("화장실", ("toilet", "basin", "shower", "bathtub", "washer")),
    "balcony": ("베란다", ("washer", "boiler")),
    "entrance": ("현관", ("shoe_cabinet",)),
    "utility": ("다용도실", ("washer", "boiler", "shelf")),
}
# 같은 말이 공간에 따라 다른 물건이다: 화장실의 sink는 세면대, 현관의 cabinet은 신발장.
_SPACE_ALIASES = {
    "bathroom": {"sink": "basin", "싱크대": "basin", "wash basin": "basin", "cabinet": "shelf"},
    "entrance": {"cabinet": "shoe_cabinet", "수납장": "shoe_cabinet", "storage": "shoe_cabinet", "shelf": "shoe_cabinet",
                 "shelves": "shoe_cabinet"},
}
OPENING_TYPES = ("door", "window")

# 모델이 표에 없는 이름을 쓸 때를 위한 별칭(소문자, 공백 하나로 정리한 뒤 찾는다)
_TYPE_ALIASES = {
    "bunk bed": "bed", "single bed": "bed", "double bed": "bed", "mattress": "bed", "침대": "bed",
    "writing desk": "desk", "computer desk": "desk", "책상": "desk",
    "stool": "chair", "office chair": "chair", "armchair": "chair", "의자": "chair",
    "closet": "wardrobe", "armoire": "wardrobe", "옷장": "wardrobe", "붙박이장": "wardrobe",
    "shelves": "shelf", "bookshelf": "shelf", "bookcase": "shelf", "cabinet": "shelf", "drawer": "shelf",
    "drawers": "shelf", "dresser": "shelf", "chest of drawers": "shelf", "storage": "shelf",
    "선반": "shelf", "수납장": "shelf", "책장": "shelf", "서랍장": "shelf", "선반·수납장": "shelf",
    "sink": "kitchen", "kitchen sink": "kitchen", "counter": "kitchen", "kitchen counter": "kitchen",
    "stove": "kitchen", "주방": "kitchen", "싱크대": "kitchen", "주방(싱크대)": "kitchen",
    "refrigerator": "fridge", "냉장고": "fridge",
    "washing machine": "washer", "dryer": "washer", "세탁기": "washer",
    "dining table": "table", "coffee table": "table", "side table": "table", "nightstand": "table",
    "테이블": "table", "식탁": "table", "탁자": "table",
    "couch": "sofa", "소파": "sofa",
    "television": "tv", "monitor": "tv", "tv monitor": "tv", "모니터": "tv", "티비": "tv", "tv·모니터": "tv",
    "주방(싱크대·화구)": "kitchen", "화구": "kitchen", "가스레인지": "kitchen", "인덕션": "kitchen",
    "toilet bowl": "toilet", "wc": "toilet", "변기": "toilet",
    "washbasin": "basin", "wash basin": "basin", "bathroom sink": "basin", "lavatory": "basin", "세면대": "basin",
    "shower booth": "shower", "shower stall": "shower", "shower cabin": "shower", "샤워부스": "shower", "샤워실": "shower",
    "샤워": "shower",
    "tub": "bathtub", "bath": "bathtub", "욕조": "bathtub",
    "shoe cabinet": "shoe_cabinet", "shoe rack": "shoe_cabinet", "shoe shelf": "shoe_cabinet", "신발장": "shoe_cabinet",
    "water heater": "boiler", "gas boiler": "boiler", "보일러": "boiler",
    "air conditioner": "aircon", "air conditioning": "aircon", "ac": "aircon", "a/c": "aircon", "에어컨": "aircon",
    "기타": "other",
}
_OPENING_ALIASES = {
    "door": "door", "doorway": "door", "sliding door": "door", "entrance": "door", "front door": "door",
    "문": "door", "현관문": "door", "방문": "door", "미닫이문": "door",
    "window": "window", "windows": "window", "창": "window", "창문": "window", "베란다 창": "window",
}
_CONFIDENCE_ALIASES = {"high": "high", "medium": "medium", "mid": "medium", "low": "low",
                       "높음": "high", "보통": "medium", "중간": "medium", "낮음": "low"}

_TYPE_LIST = ", ".join(f"{t}({name})" for t, name in FURNITURE_TYPES.items())


def build_prompt(space=None):
    """공간 종류를 알면 '이 사진은 화장실…'과 흔한 물건 목록을 넣는다. 모르는 공간은 기본 문장."""
    hint = SPACE_HINTS.get(space) if isinstance(space, str) else None
    where = f"{hint[0]} 안" if hint else "방 안"
    common = ""
    if hint:
        names = ", ".join(f"{t}({FURNITURE_TYPES[t]})" for t in hint[1])
        common = f"\n- 이 공간은 {hint[0]}입니다. 특히 {names}이(가) 있는지 먼저 살펴보세요."
    return f"""이 사진은 {where}에서 찍은 360° 파노라마(등장방형)입니다. 사진의 왼쪽 끝과 오른쪽 끝은 같은 방향이라 서로 이어집니다.
사진 위에 {GRID_STEP_DEG}°마다 노란 세로 눈금선을 그리고 위·아래에 각도를 적어 두었습니다. 왼쪽 끝이 0°, 오른쪽 끝이 360°입니다.

공간에 있는 가구·설비와 문·창문을 찾아, 각각이 사진에서 가로로 차지하는 범위를 이 각도로 알려 주세요.
- 가구 type은 다음 중 하나만 씁니다: {_TYPE_LIST}{common}
- label은 그 물건의 짧은 한국어 이름입니다(예: "2인용 소파").
- start는 물건의 왼쪽 끝 각도, end는 오른쪽 끝 각도입니다(0~360). 물건이 오른쪽 끝(360°)을 넘어 왼쪽 끝(0°)으로 이어지면 start를 end보다 크게 씁니다(예: start 350, end 15).
- confidence는 high, medium, low 중 하나입니다.
- openings에는 문(door)과 창문(window)만 넣습니다.
반드시 아래 JSON 형식으로만 답하고, 다른 설명은 붙이지 마세요.
{{"items": [{{"type": "bed", "label": "침대", "start": 120, "end": 165, "confidence": "high"}}], "openings": [{{"type": "door", "start": 300, "end": 320}}]}}
확실히 보이지 않는 것은 넣지 마세요. 없으면 빈 배열로 답하세요."""


PROMPT = build_prompt(None)


class FurnitureError(Exception):
    """사용자에게 그대로 보여 줘도 되는 오류(API 키를 포함하지 않는다).

    status는 이 서버가 돌려줄 HTTP 상태 코드, reason은 로그용 영어 코드.
    """

    def __init__(self, message, status=502, reason="error"):
        super().__init__(message)
        self.status = status
        self.reason = reason


@dataclass
class Config:
    api_key: str
    vision_model: str = DEFAULT_VISION_MODEL
    base_url: str = DEFAULT_BASE_URL

    def __repr__(self):  # 실수로 출력해도 키가 드러나지 않게
        return (f"Config(api_key={'설정됨' if self.api_key else '없음'}, "
                f"vision_model={self.vision_model!r}, base_url={self.base_url!r})")


def load_config(env_path=None):
    """Project/server/.env를 읽어 설정을 만든다. 이미 있는 환경 변수가 우선한다."""
    load_dotenv(env_path or Path(__file__).with_name(".env"), override=False)
    return Config(
        api_key=os.getenv("BAZE_API_KEY", "").strip(),
        vision_model=os.getenv("VISION_MODEL", "").strip() or DEFAULT_VISION_MODEL,
        base_url=(os.getenv("BAZE_BASE_URL", "").strip() or DEFAULT_BASE_URL).rstrip("/"),
    )


MSG_NO_KEY = ("BAZE API 키가 없습니다. Project/server/.env 파일에 BAZE_API_KEY를 넣은 뒤 다시 시도해 주세요. "
              "(.env.example을 복사해 만들면 됩니다)")


# ───── 이미지 준비: 줄이고 눈금 그리기 ─────
def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # 아주 오래된 Pillow
        return ImageFont.load_default()


def make_grid_image(pil_image, size=GRID_SIZE, step_deg=GRID_STEP_DEG):
    """파노라마를 size로 줄이고 step_deg마다 세로선과 각도 숫자를 그린 RGB 이미지를 돌려준다."""
    w, h = size
    img = pil_image.convert("RGB").resize((w, h), Image.Resampling.BICUBIC)
    draw = ImageDraw.Draw(img)
    font = _font(max(14, h // 34))
    for deg in range(0, 360, step_deg):
        x = round(deg / 360 * w)
        x = min(x, w - 1)
        draw.line([(x, 0), (x, h)], fill=(0, 0, 0), width=5)       # 어떤 배경에서도 보이게 검은 테두리
        draw.line([(x, 0), (x, h)], fill=(255, 230, 0), width=2)   # 노란 선
        for y_top in (4, None):
            _label(draw, font, str(deg), x, y_top, w, h, align="left" if deg == 0 else "center")
    # 오른쪽 끝(= 왼쪽 끝과 같은 방향)
    for y_top in (4, None):
        _label(draw, font, "360", w - 1, y_top, w, h, align="right")
    return img


def _label(draw, font, text, x, y_top, w, h, align):
    l, t, r, b = draw.textbbox((0, 0), text, font=font)
    tw, th = r - l, b - t
    pad = 3
    bw, bh = tw + 2 * pad, th + 2 * pad
    if align == "left":
        x0 = x + 3
    elif align == "right":
        x0 = x - 3 - bw
    else:
        x0 = x - bw // 2
    x0 = max(0, min(x0, w - bw))
    y0 = y_top if y_top is not None else h - 4 - bh
    draw.rectangle([x0, y0, x0 + bw, y0 + bh], fill=(0, 0, 0))
    draw.text((x0 + pad - l, y0 + pad - t), text, fill=(255, 255, 255), font=font)


def encode_jpeg(img, quality=85):
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def to_data_url(data, mime="image/jpeg"):
    return f"data:{mime};base64,{base64.b64encode(data).decode('ascii')}"


def build_payload(jpeg_bytes, model, space=None):
    return {
        "model": model,
        "messages": [{
            "role": "user",
            "content": [
                {"type": "text", "text": build_prompt(space)},
                {"type": "image_url", "image_url": {"url": to_data_url(jpeg_bytes)}},
            ],
        }],
        "temperature": 0.2,
    }


# ───── 답 해석 ─────
_FENCE = re.compile(r"```(?:json|JSON)?\s*(.*?)```", re.S)
_NUMBER = re.compile(r"[-+]?\d+(?:\.\d+)?")
_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


_DECODER = json.JSONDecoder()


def load_json(text):
    """코드 블록·앞뒤 설명이 섞인 답에서 JSON 객체(또는 객체 배열)를 꺼낸다. 못 찾으면 None.

    '{'·'[' 자리마다 앞에서부터 그 자리에서 시작하는 JSON을 읽어 보고, 처음 읽히는 것(= 가장 바깥)을 쓴다.
    설명 글 속 괄호("{참고}", "[1]")는 JSON으로 읽히지 않거나 객체가 없는 배열이라 건너뛴다.
    """
    candidates = [m.group(1) for m in _FENCE.finditer(text)] + [text]
    for c in candidates:
        for m in re.finditer(r"[{\[]", c):
            try:
                obj, _ = _DECODER.raw_decode(c, m.start())
            except ValueError:
                continue
            if isinstance(obj, dict):
                return obj
            if isinstance(obj, list) and (not obj or any(isinstance(x, dict) for x in obj)):
                return obj
    return None


def _to_float(value):
    """120, "120", "120°", "약 120도" → 120.0. 숫자가 아니거나 무한대면 None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        f = float(value)
    elif isinstance(value, str):
        m = _NUMBER.search(value)
        if not m:
            return None
        f = float(m.group(0))
    else:
        return None
    return f if math.isfinite(f) else None


def _norm_key(value):
    return re.sub(r"[\s_\-]+", " ", str(value)).strip().lower()


def normalize_type(value, space=None):
    """가구 type → DESIGN 4장 표의 type. 모르는 이름은 "other". space(화장실 등)에 따라 같은 말을 다르게 읽는다."""
    key = _norm_key(value or "")
    space_alias = _SPACE_ALIASES.get(space, {}) if isinstance(space, str) else {}
    if key in space_alias:
        return space_alias[key]
    if key in FURNITURE_TYPES:
        return key
    return _TYPE_ALIASES.get(key, "other")


def normalize_opening_type(value):
    """문·창 type → "door"/"window". 둘 다 아니면 None(버린다)."""
    return _OPENING_ALIASES.get(_norm_key(value or ""))


def normalize_confidence(value):
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        f = float(value)
        if f > 1:
            f /= 100  # 85 → 0.85
        return "high" if f >= 0.75 else "medium" if f >= 0.4 else "low"
    return _CONFIDENCE_ALIASES.get(_norm_key(value or ""), "medium")


def _clean_label(value, fallback):
    if not isinstance(value, str):
        return fallback
    text = re.sub(r"\s+", " ", _CONTROL.sub(" ", value)).strip()
    return text[:20] if text else fallback


def degrees_to_u_range(start, end):
    """각도 범위(0° = 왼쪽 끝, 360° = 오른쪽 끝) → (u0, u1). 쓸 수 없으면 None.

    - 0~360 밖의 값은 360으로 나눈 나머지로 접는다(−10 → 350, 370 → 10).
    - 끝이 360°(또는 0°)이면 u1 = 1.0으로 둔다(오른쪽 끝까지).
    - 이음매를 넘는 범위는 u0 > u1 (예: 350° → 15°는 u0 0.9722, u1 0.0417).
    - 폭이 0이면 양쪽으로 MIN_HALF_WIDTH_DEG씩 넓힌다.
    - 폭이 180°를 넘으면 모델이 시작·끝을 바꿔 쓴 것으로 보고 뒤집는다(가구 하나가 방의 절반 넘게
      보이는 일은 드물고, 순서를 뒤집어 쓴 실수가 더 흔하다).
    """
    s, e = _to_float(start), _to_float(end)
    if s is None or e is None:
        return None
    s_n, e_n = s % 360.0, e % 360.0
    if e_n == 0.0 and s_n != 0.0:
        e_n = 360.0
    width = e_n - s_n if e_n >= s_n else e_n + 360.0 - s_n
    if width == 0.0:
        s_n = (s_n - MIN_HALF_WIDTH_DEG) % 360.0
        e_n = e_n + MIN_HALF_WIDTH_DEG
        if e_n > 360.0:
            e_n -= 360.0
        width = 2 * MIN_HALF_WIDTH_DEG
    if width > 180.0:
        s_n, e_n = (e_n % 360.0), (s_n if s_n != 0.0 else 360.0)
    u0 = round(s_n / 360.0, 4)
    u1 = round(e_n / 360.0, 4)
    if u0 >= 1.0:
        u0 = 0.0
    return u0, u1


def _range_of(raw):
    """여러 이름으로 올 수 있는 범위 값을 (start, end)로 꺼낸다."""
    for a, b in (("start", "end"), ("from", "to"), ("left", "right"),
                 ("start_deg", "end_deg"), ("startDeg", "endDeg"), ("시작", "끝")):
        if a in raw and b in raw:
            return raw[a], raw[b]
    for key in ("range", "degrees", "deg", "범위"):
        val = raw.get(key)
        if isinstance(val, (list, tuple)) and len(val) == 2:
            return val[0], val[1]
        if isinstance(val, str):
            nums = _NUMBER.findall(val)
            if len(nums) == 2:
                return nums[0], nums[1]
    return None, None


def _arcs(u0, u1):
    return [(u0, u1)] if u0 <= u1 else [(u0, 1.0), (0.0, u1)]


def circular_iou(a, b):
    """두 범위 (u0, u1)의 겹침 비율(이음매를 넘는 범위도 처리)."""
    arcs_a, arcs_b = _arcs(*a), _arcs(*b)
    inter = sum(max(0.0, min(x1, y1) - max(x0, y0)) for x0, x1 in arcs_a for y0, y1 in arcs_b)
    len_a = sum(x1 - x0 for x0, x1 in arcs_a)
    len_b = sum(y1 - y0 for y0, y1 in arcs_b)
    union = len_a + len_b - inter
    return inter / union if union > 0 else 0.0


_CONF_RANK = {"high": 2, "medium": 1, "low": 0}


def _dedupe(entries, limit):
    """같은 type이고 범위가 많이 겹치면(IoU ≥ DEDUPE_IOU) 하나만 남긴다(확신도가 높은 쪽, 같으면 먼저 온 쪽)."""
    kept = []
    for e in entries:
        dup = None
        for i, k in enumerate(kept):
            if k["type"] == e["type"] and circular_iou((k["u0"], k["u1"]), (e["u0"], e["u1"])) >= DEDUPE_IOU:
                dup = i
                break
        if dup is None:
            kept.append(e)
        elif _CONF_RANK.get(e.get("confidence"), 1) > _CONF_RANK.get(kept[dup].get("confidence"), 1):
            kept[dup] = e
    return kept[:limit]


def _first_list(data, keys):
    for k in keys:
        v = data.get(k)
        if isinstance(v, list):
            return v
    return []


def parse_response(text, space=None):
    """모델의 답 → {"items": [...], "openings": [...]}. JSON을 못 찾으면 FurnitureError."""
    data = load_json(text or "")
    if isinstance(data, list):  # 배열만 왔으면 가구 목록으로 본다
        data = {"items": data}
    if not isinstance(data, dict):
        raise FurnitureError("모델의 답을 이해하지 못했습니다. 다시 시도해 주세요.", 502, "bad_json")

    raw_items = _first_list(data, ("items", "furniture", "가구"))
    raw_openings = _first_list(data, ("openings", "doors_windows", "문창", "문·창"))

    items = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        # 모델이 가구 목록에 문·창을 넣은 경우 openings로 옮긴다
        if normalize_type(raw.get("type"), space) == "other" and normalize_opening_type(raw.get("type")):
            raw_openings.append(raw)
            continue
        rng = degrees_to_u_range(*_range_of(raw))
        if rng is None:
            continue
        t = normalize_type(raw.get("type"), space)
        items.append({
            "type": t,
            "label": _clean_label(raw.get("label") or raw.get("name") or raw.get("이름"), FURNITURE_TYPES[t]),
            "u0": rng[0],
            "u1": rng[1],
            "confidence": normalize_confidence(raw.get("confidence")),
        })

    openings = []
    for raw in raw_openings:
        if not isinstance(raw, dict):
            continue
        t = normalize_opening_type(raw.get("type"))
        rng = degrees_to_u_range(*_range_of(raw))
        if t is None or rng is None:
            continue
        openings.append({"type": t, "u0": rng[0], "u1": rng[1]})

    return {"items": _dedupe(items, MAX_ITEMS), "openings": _dedupe(openings, MAX_OPENINGS)}


# ───── API 호출 ─────
_STATUS_MESSAGES = {
    400: "요청이 거부되었습니다. 이 모델이 이미지 입력을 지원하는지 확인해 주세요. 지원하지 않으면 .env의 VISION_MODEL을 다른 모델로 바꿔 주세요.",
    401: "API 키가 올바르지 않습니다. Project/server/.env의 BAZE_API_KEY를 확인해 주세요. (키는 발급한 BAZE 배포 주소에서만 동작합니다)",
    402: "BAZE 크레딧(사용 한도)이 부족합니다. BAZE 대시보드에서 사용량을 확인해 주세요.",
    403: "이 모델은 API로 쓸 수 없거나, 이 키(조직·그룹)에 허용되지 않은 모델입니다. .env의 VISION_MODEL을 바꿔 주세요.",
    404: "모델을 찾을 수 없습니다. .env의 VISION_MODEL이 BAZE 모델 목록(/models/)에 있는 모델 ID인지 확인해 주세요.",
    408: "모델 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.",
    413: "보낸 사진이 너무 큽니다. 더 작은 사진으로 다시 시도해 주세요.",
    429: "요청 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.",
}


def _scrub(message, api_key):
    return message.replace(api_key, "***") if api_key else message


def _message_text(body):
    content = body["choices"][0]["message"]["content"]
    if isinstance(content, list):  # 일부 모델은 조각 배열로 돌려준다
        content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
    return content or ""


def chat(payload, config, session=requests):
    """chat completions를 한 번 호출해 모델이 쓴 글자를 돌려준다. 실패하면 FurnitureError(키 미포함)."""
    if not config.api_key:
        raise FurnitureError(MSG_NO_KEY, 503, "missing_key")
    url = config.base_url.rstrip("/") + CHAT_PATH
    headers = {"Authorization": f"Bearer {config.api_key}", "Content-Type": "application/json"}

    try:
        res = session.post(url, headers=headers, json=payload, timeout=TIMEOUT_SECONDS)
    except requests.Timeout:
        raise FurnitureError("BAZE 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.", 504, "timeout") from None
    except requests.RequestException:
        raise FurnitureError("BAZE API에 연결하지 못했습니다. 인터넷 연결과 .env의 BAZE_BASE_URL을 확인해 주세요.",
                             502, "connection") from None

    try:
        body = res.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    # 게이트웨이가 200 응답 안에 error를 담아 보내는 경우도 처리한다
    if res.status_code != 200 or "error" in body:
        err = body.get("error")
        code = res.status_code if res.status_code != 200 else (err.get("code", 0) if isinstance(err, dict) else 0)
        msg = _STATUS_MESSAGES.get(code) if isinstance(code, int) else None
        if not msg:
            msg = ("BAZE 서버에 문제가 있습니다. 잠시 후 다시 시도해 주세요." if isinstance(code, int) and code >= 500
                   else f"BAZE 요청에 실패했습니다(코드 {code}). 잠시 후 다시 시도해 주세요.")
        # 응답 본문(키가 메아리처럼 담겨 있을 수 있음)은 메시지에 넣지 않는다
        raise FurnitureError(_scrub(msg, config.api_key), 502, f"upstream_{code}")

    try:
        return _message_text(body)
    except (KeyError, IndexError, TypeError, AttributeError):
        raise FurnitureError("모델의 응답 형식을 이해하지 못했습니다. 다시 시도해 주세요.", 502, "bad_body") from None


def detect_furniture(pil_image, config, session=requests, space=None):
    """파노라마(PIL 이미지)에서 가구·문·창을 찾는다. space = 공간 종류(SPACE_HINTS의 키, 모르면 무시).

    돌려주는 값: {"items": [{"type", "label", "u0", "u1", "confidence"}], "openings": [{"type", "u0", "u1"}],
    "model": 모델 ID}. 실패하면 FurnitureError.
    """
    if not config.api_key:
        raise FurnitureError(MSG_NO_KEY, 503, "missing_key")
    space = space if space in SPACE_HINTS else None
    jpeg = encode_jpeg(make_grid_image(pil_image))
    text = chat(build_payload(jpeg, config.vision_model, space), config, session)
    try:
        result = parse_response(text, space)
    except FurnitureError as e:
        raise FurnitureError(_scrub(str(e), config.api_key), e.status, e.reason) from None
    result["model"] = config.vision_model
    return result
