/* Created: 2026-11-27
 * AI 서버(Project/server) 호출과 결과를 방 데이터로 바꾸기. API 형식은 docs/DESIGN.md 7장.
 * 서버가 없거나 꺼져 있어도 앱은 직접 보정으로 계속 쓸 수 있다.
 */
const G = window.BLGeom;
const KEY = "banglog-scan.server";
// 2026-12-01: 휴대폰에서도 AI를 쓰도록 AI 서버를 Hugging Face Spaces에 올린다(Project/deploy/hf-space).
// GitHub Pages에서 열면 클라우드 서버, 내 PC(localhost)에서 열면 내 PC 서버를 쓴다. ?ai=<주소>로 열면 그 주소를 기억한다.
export const CLOUD_SERVER = "";   // 예: https://<아이디>-banglog-scan-ai.hf.space (Space를 만든 뒤 채운다)
const LOCAL_SERVER = "http://127.0.0.1:5005";
const onPages = typeof location !== "undefined" && /\.github\.io$/.test(location.hostname);
export const DEFAULT_SERVER = onPages && CLOUD_SERVER ? CLOUD_SERVER : LOCAL_SERVER;

(function rememberServerFromUrl() {
  try {
    const u = new URLSearchParams(location.search).get("ai");
    if (u && /^https?:\/\/[^\s"'<>]+$/.test(u)) localStorage.setItem(KEY, u.replace(/\/+$/, ""));
  } catch (e) { /* 저장이 막힌 환경 */ }
})();

export function serverUrl() {
  try { return localStorage.getItem(KEY) || DEFAULT_SERVER; } catch (e) { return DEFAULT_SERVER; }
}

/** 클라우드(https) 서버인지. 무료 Space는 한동안 안 쓰면 잠들어서 깨우는 데 1~2분 걸린다. */
export function isRemote() { return /^https:/.test(serverUrl()); }

export function setServerUrl(url) {
  try { localStorage.setItem(KEY, url.replace(/\/+$/, "")); } catch (e) { /* 저장 불가 */ }
}

async function call(path, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs || 60000);
  try {
    let res;
    // 임시 터널·클라우드는 새 주소를 연 직후나 가끔 연결이 끊긴다: 연결 오류면 3초 간격으로 3번까지 다시
    for (let attempt = 0; ; attempt++) {
      try {
        res = await fetch(serverUrl() + path, Object.assign({ signal: ctrl.signal }, init || {}));
        break;
      } catch (e) {
        if (!(e instanceof TypeError) || attempt >= 3) throw e;
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
    let body = null;
    try { body = await res.json(); } catch (e) { /* JSON 아님 */ }
    if (!res.ok) throw new Error((body && body.error) || `AI 서버 오류(${res.status})`);
    return body;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("AI 서버가 제때 답하지 않았어요. 잠시 후 다시 시도해 주세요.");
    if (e instanceof TypeError) throw new Error(isRemote()
      ? "AI 서버에 연결할 수 없어요. 인터넷 연결을 확인하고 잠시 뒤 다시 시도해 주세요(서버가 잠들어 있으면 깨우는 데 1~2분 걸려요). 직접 맞출 수도 있어요."
      : `AI 서버(${serverUrl()})에 연결할 수 없어요. Project/server/run_server.bat으로 서버를 켰는지 확인해 주세요. 서버 없이도 직접 맞출 수 있어요.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 가구 찾기 작업 결과: 아직이면 null, 끝났으면 결과, 실패면 오류를 던진다. */
async function pollJob(job) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(serverUrl() + "/api/furniture/" + job, { signal: ctrl.signal });
    let body = null;
    try { body = await res.json(); } catch (e) { /* JSON 아님 */ }
    if (res.status === 202) return null;
    if (!res.ok) throw new Error((body && body.error) || `AI 서버 오류(${res.status})`);
    return body;
  } catch (e) {
    if (e.name === "AbortError" || e instanceof TypeError) return null;   // 한 번 끊겨도 다음 확인에서 다시
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function health() {
  try { return await call("/api/health", {}, 4000); } catch (e) { return { ok: false, error: e.message }; }
}

/** 파노라마를 서버로 보낼 크기(2048×1024 JPEG)로 줄인다. */
async function panoBlob(img) {
  const w = Math.min(2048, img.naturalWidth), h = w / 2;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob(resolve, "image/jpeg", 0.9));
}

function form(blob, extra) {
  const fd = new FormData();
  fd.append("image", blob, "pano.jpg");
  Object.entries(extra || {}).forEach(([k, v]) => fd.append(k, v));
  return fd;
}

/** HorizonNet으로 방 모서리를 찾아 방 다각형과 천장 높이를 돌려준다. */
export async function estimateLayout(img, camHeight) {
  const body = await call("/api/layout", { method: "POST", body: form(await panoBlob(img)) }, 90000);
  if (!body || !Array.isArray(body.corners) || body.corners.length < 3) throw new Error("AI가 방 모서리를 3개 이상 찾지 못했어요. 직접 맞춰 주세요.");
  const corners = body.corners.slice().sort((a, b) => a.u - b.u);
  const shape = G.roomFromPanoCorners(corners, camHeight);
  return { corners: shape.corners.map((c) => [r3(c[0]), r3(c[1])]), ceilingHeight: shape.ceilingHeight ? r3(shape.ceilingHeight) : null, ms: body.ms, model: body.model };
}

/** u 범위의 가운데 방위(이음매를 넘는 범위도 처리). */
function midTheta(u0, u1) {
  const span = u1 >= u0 ? u1 - u0 : u1 + 1 - u0;
  return (G.wrapU(u0 + span / 2) - 0.5) * G.TAU;
}

/**
 * BAZE 비전으로 가구·문·창의 방향을 받아, 현재 도면의 벽에 붙여 놓는다.
 * spaceType(화장실·현관…)을 함께 보내면 서버가 그 공간에 흔한 물건을 먼저 찾고, '싱크대'를 화장실에선 세면대로 읽는다.
 * 서버는 방위만 돌려주므로 크기·벽걸이 높이(z)는 여기서 종류 기본값으로 붙인다.
 */
export async function estimateFurniture(img, room, spaceType) {
  // 작업 번호 방식(2026-12-01): BAZE가 10~20초 걸리는데 무료 터널·클라우드 게이트웨이는 긴 요청을 중간에 끊는다.
  // 서버가 202 + 작업 번호를 주면 1.5초마다 결과를 확인한다(최대 2분). 예전 서버는 바로 결과를 준다.
  let body = await call("/api/furniture", { method: "POST", body: form(await panoBlob(img), Object.assign({ async: "1" }, spaceType ? { space: spaceType } : {})) }, 60000);
  if (body && body.job && !body.items) {
    const job = encodeURIComponent(body.job), until = Date.now() + 120000;
    for (;;) {
      await new Promise((r) => setTimeout(r, 1500));
      const res = await pollJob(job);
      if (res) { body = res; break; }
      if (Date.now() > until) throw new Error("AI 가구 찾기가 너무 오래 걸려요. 잠시 후 다시 시도하거나 가구를 직접 넣어 주세요.");
    }
  }
  const furniture = [], openings = [];
  (body.items || []).forEach((it, i) => {
    const t = G.FURNITURE_TYPES[it.type] ? it.type : "other", def = G.FURNITURE_TYPES[t];
    const base = { id: "ai" + Date.now().toString(36) + i, type: t, label: it.label || def.label, w: def.w, d: def.d, h: def.h, x: 0, y: 0, rot: 0, ai: it.confidence || "medium" };
    if (def.z) base.z = def.z;
    const f = G.snapFurnitureToWall(room, base, midTheta(it.u0, it.u1));
    // 파노라마에서 차지한 폭으로 가구 폭을 가늠한다(벽까지 거리 × 각도 폭)
    const span = (it.u1 >= it.u0 ? it.u1 - it.u0 : it.u1 + 1 - it.u0) * G.TAU;
    const distToCam = Math.hypot(f.x, f.y);
    const est = 2 * distToCam * Math.tan(Math.min(span, 2.2) / 2);
    if (est > 0.3 && est < 4) f.w = r3(Math.max(def.w * 0.6, Math.min(def.w * 1.6, est)));
    furniture.push(G.snapFurnitureToWall(room, f, midTheta(it.u0, it.u1)));
  });
  (body.openings || []).forEach((op, i) => {
    const th0 = (op.u0 - 0.5) * G.TAU, th1 = (op.u1 - 0.5) * G.TAU;
    const h0 = G.rayToWalls(room, [0, 0], th0), h1 = G.rayToWalls(room, [0, 0], th1), hm = G.rayToWalls(room, [0, 0], midTheta(op.u0, op.u1));
    if (!hm) return;
    const w = G.wall(room, hm.wall);
    const along = (p) => G.dot(G.sub(p, w.a), w.dir);
    let a = h0 && h0.wall === hm.wall ? along(h0.point) : along(hm.point) - 0.45;
    let b = h1 && h1.wall === hm.wall ? along(h1.point) : along(hm.point) + 0.45;
    if (a > b) { const t = a; a = b; b = t; }
    a = Math.max(0, a); b = Math.min(w.length, b);
    if (b - a < 0.3) return;
    const isDoor = op.type === "door";
    openings.push({ id: "ai-o" + Date.now().toString(36) + i, type: isDoor ? "door" : "window", wall: hm.wall, offset: r3(a), width: r3(b - a), height: isDoor ? 2.05 : 1.2, sill: isDoor ? 0 : 0.9, hinge: "start" });
  });
  return { furniture, openings, model: body.model };
}

function r3(x) { return Math.round(x * 1000) / 1000; }
