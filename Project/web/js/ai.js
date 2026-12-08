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

// 2026-12-08: AI 서버가 웹앱도 함께 내주면(start.bat → server/serve.py) 서버가 window.BANGLOG_SERVER를 넣어 준다.
// 그때는 같은 주소의 /api를 쓴다(휴대폰이 임시 https 주소 하나로 앱과 AI를 같이 씀). 예전에 기억한 ?ai= 주소보다 먼저.
const SAME_ORIGIN = typeof window !== "undefined" && window.BANGLOG_SERVER ? String(window.BANGLOG_SERVER) : "";
// 공개 주소로 열 때 QR 주소에 붙는 접속 열쇠(?k=). 서버가 공개 주소로 온 AI 요청을 이 열쇠로 거른다.
const KEY_KEY = "banglog-scan.key";
let accessKey = "";

(function rememberServerFromUrl() {
  try {
    const q = new URLSearchParams(location.search);
    const u = q.get("ai");
    if (u && /^https?:\/\/[^\s"'<>]+$/.test(u)) localStorage.setItem(KEY, u.replace(/\/+$/, ""));
    const k = q.get("k");
    if (k && /^[\w-]{6,64}$/.test(k)) {
      localStorage.setItem(KEY_KEY, k);
      // 주소창에 열쇠가 남지 않게(화면을 찍어 공유해도 새지 않게) 지운다
      q.delete("k");
      history.replaceState(null, "", location.pathname + (q.toString() ? "?" + q : "") + location.hash);
    }
    accessKey = localStorage.getItem(KEY_KEY) || k || "";
  } catch (e) { /* 저장이 막힌 환경 */ }
})();

export function serverUrl() {
  if (SAME_ORIGIN) return SAME_ORIGIN;
  try { return localStorage.getItem(KEY) || DEFAULT_SERVER; } catch (e) { return DEFAULT_SERVER; }
}

/** 이 화면을 AI 서버(내 PC)가 직접 내줬는지. 그러면 작업을 PC에도 보관한다(임시 주소가 바뀌어도 이어서). */
export function servedByServer() { return !!SAME_ORIGIN; }

/** 클라우드(https) 서버인지. 무료 Space는 한동안 안 쓰면 잠들어서 깨우는 데 1~2분 걸린다. 내 PC가 내준 화면은 아니다. */
export function isRemote() { return !SAME_ORIGIN && /^https:/.test(serverUrl()); }

function keyHeaders(extra) {
  return Object.assign(accessKey ? { "X-Scan-Key": accessKey } : {}, extra || {});
}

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
        const opts = Object.assign({ signal: ctrl.signal }, init || {});
        opts.headers = keyHeaders(opts.headers);
        res = await fetch(serverUrl() + path, opts);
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
    if (e instanceof TypeError && SAME_ORIGIN) throw new LostError();
    if (e instanceof TypeError) throw new Error(isRemote()
      ? "AI 서버에 연결할 수 없어요. 인터넷 연결을 확인하고 잠시 뒤 다시 시도해 주세요(서버가 잠들어 있으면 깨우는 데 1~2분 걸려요). 직접 맞출 수도 있어요."
      : `AI 서버(${serverUrl()})에 연결할 수 없어요. Project/server/run_server.bat으로 서버를 켰는지 확인해 주세요. 서버 없이도 직접 맞출 수 있어요.`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 임시 공개 주소(15~20분마다 바뀜)가 끊겼을 때. 찍은 사진·작업은 PC에 남아 있어 새 QR로 열면 이어진다. */
export const LOST_MSG = "PC 서버에 연결하지 못했어요. 임시 주소가 바뀌었을 수 있어요(15~20분마다 바뀜). " +
  "PC 화면의 새 QR을 찍어 다시 열면 찍던 데서 이어져요.";
export class LostError extends Error {
  constructor() { super(LOST_MSG); this.name = "LostError"; this.lost = true; }
}

/** 가구 찾기 작업 결과: 아직이면 null, 끝났으면 결과, 실패면 오류를 던진다. */
async function pollJob(job) {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(serverUrl() + "/api/furniture/" + job, { signal: ctrl.signal, headers: keyHeaders() });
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

// ───── 사진 여러 장 → 3D → 배치도 (2026-12-08, 서버 scan3d/routes.py) ─────
// 사진은 한 장씩 올린다: 임시 주소는 가끔 끊기고 긴 요청을 자르므로, 실패하면 그 장만 2초 뒤 다시(4번까지).

async function scanFetch(path, init, tries) {
  const n = tries || 4;
  for (let k = 0; k < n; k++) {
    try {
      const opts = Object.assign({ cache: "no-store" }, init || {});
      opts.headers = keyHeaders(opts.headers);
      const r = await fetch(serverUrl() + path, opts);
      if (r.ok) return r;
      let body = null;
      try { body = await r.json(); } catch (e) { /* JSON 아님 */ }
      // 4xx는 다시 보내도 같다(429는 잠깐 뒤 다시). 5xx·게이트웨이 오류는 다시.
      if (r.status < 500 && r.status !== 429) throw Object.assign(new Error((body && body.error) || `AI 서버 오류(${r.status})`), { final: true, status: r.status });
      if (k === n - 1) throw new Error((body && body.error) || `AI 서버 오류(${r.status})`);
    } catch (e) {
      if (e.final) throw e;
      if (k === n - 1) throw (e instanceof TypeError ? (SAME_ORIGIN ? new LostError() : new Error(`AI 서버(${serverUrl()})에 연결할 수 없어요.`)) : e);
    }
    await new Promise((s) => setTimeout(s, 2000));
  }
  throw new LostError();
}

const jsonInit = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });

/** 새 작업 → 작업 번호. */
export async function scanNew(spaceType) {
  return (await (await scanFetch("/api/scan", jsonInit("POST", { space: spaceType || "" }))).json()).job;
}

/** i번째 사진(JPEG Blob)을 올린다 → 서버에 올라온 장수. */
export async function scanPhoto(job, i, blob) {
  const r = await scanFetch(`/api/scan/${encodeURIComponent(job)}/photo/${i}`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: blob });
  return (await r.json()).n;
}

/** 찍는 도중 확인(지금까지 사진으로 안 찍힌 벽·다음 자리). 결과는 scanStatus(job).check로 온다. */
export async function scanCheck(job, heightCm) {
  await scanFetch(`/api/scan/${encodeURIComponent(job)}/check`, jsonInit("POST", { height: heightCm }));
}

/** 최종 처리 시작. */
export async function scanStart(job, heightCm) {
  await scanFetch(`/api/scan/${encodeURIComponent(job)}/start`, jsonInit("POST", { height: heightCm }));
}

/** 작업 상태 { stage, n, done, started, error, notice, check, result }. */
export async function scanStatus(job, tries) {
  return (await scanFetch(`/api/scan/${encodeURIComponent(job)}`, {}, tries || 2)).json();
}

/** 점 구름(uint32 개수 + float32 xyz + uint8 rgb) → ArrayBuffer. */
export async function scanPoints(job) {
  return (await scanFetch(`/api/scan/${encodeURIComponent(job)}/points.bin`, {}, 3)).arrayBuffer();
}

/** PC에 보관된 작업 파일(없으면 null). */
export async function projectGet() {
  try {
    const r = await scanFetch("/api/project", {}, 1);
    return r.status === 204 ? null : await r.json();
  } catch (e) { return null; }
}

/** 작업 파일을 PC에도 보관한다(실패해도 조용히 — 브라우저 저장은 따로 된다). */
export async function projectPut(text) {
  try {
    await scanFetch("/api/project", { method: "PUT", headers: { "Content-Type": "application/json" }, body: text }, 2);
    return true;
  } catch (e) { return false; }
}

/** 점 구름 ArrayBuffer → { n, xyz: Float32Array, rgb: Uint8Array }. 형식이 틀리면 null. */
export function parsePoints(buf) {
  if (!buf || buf.byteLength < 4) return null;
  const n = new DataView(buf).getUint32(0, true);
  if (buf.byteLength < 4 + n * 15) return null;
  return { n, xyz: new Float32Array(buf.slice(4, 4 + n * 12)), rgb: new Uint8Array(buf, 4 + n * 12, n * 3) };
}
