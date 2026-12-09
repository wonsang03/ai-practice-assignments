/* Created: 2026-11-27 (2026-12-01 공간 고르기·공간 줄 추가, 2026-12-08 사진 여러 장 → 3D)
 * 방로그 스캔 화면 흐름: 0 공간 고르기 → 공간마다 1 촬영 → 2 방 맞추기 → 3 촬영 핀 → 4 3D.
 * 촬영은 두 길: 사진 여러 장(추천, PC 서버의 3D 엔진) 또는 360° 한 바퀴(서버 없이도 됨).
 */
import { state, on, emit, checkpoint, undo, roomChanged, select, setPano, loadSaved, clearSaved, clearHistory, exportProject, importProject, download, saveNow,
  currentSpace, setSpaces, switchSpace, addSpace, removeSpace, renameSpace, statusOf, restoreSaved,
  isPhotoSpace, setScan, setScanResult, setRemoteSaver, spaceById } from "./store.js";
import { PanoEditor } from "./pano-editor.js";
import { PlanEditor, HomePlan } from "./plan-editor.js";
import * as AI from "./ai.js";
import { openCapture, RING_PROFILES } from "./capture.js";
import { openScanCapture } from "./scan-capture.js";

const G = window.BLGeom, P = window.BLPins, SP = window.BLSpaces, H = window.BLHome;
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const pano = new PanoEditor($("#pano"));
const plan = new PlanEditor($("#plan"), { mode: "edit" });
const planPins = new PlanEditor($("#plan-pins"), { mode: "pins" });
// 집 전체 배치도: 공간이나 핀을 누르면 그 공간(핀이면 핀 단계)으로 간다
const homePlan = new HomePlan($("#home-plan"), (id, pinId) => openPin(id, pinId));
let view3d = null;

// ───── 공통 ─────
let toastTimer = 0;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3600);
}
on("toast", toast);

// 휴대폰을 든 높이는 사람들이 잘 모르므로 키로 어림한다. 화면을 보며 세로로 든 휴대폰은 대략 어깨와 턱 사이(키 × 0.84).
const PHONE_HEIGHT_RATIO = 0.84;
function userHeightCm() {
  const v = parseFloat($("#user-height").value);
  return v >= 120 && v <= 210 ? v : 170;
}
function camHeight() { return Math.round(userHeightCm() * PHONE_HEIGHT_RATIO) / 100; }
function showPhoneHeight() { $("#phone-height").textContent = camHeight().toFixed(2); }
try { const saved = localStorage.getItem("banglog-user-height"); if (saved) $("#user-height").value = saved; } catch (e) { /* 저장이 막힌 환경 */ }
showPhoneHeight();
state.userHeight = userHeightCm();
$("#user-height").addEventListener("input", () => {
  showPhoneHeight();
  state.userHeight = userHeightCm();
  // 핀 사진 높이(가슴 높이)가 키를 따르므로 계산해 둔 핀은 버린다
  state.pins = null;
  state.homePins = null;
  try { localStorage.setItem("banglog-user-height", String(userHeightCm())); } catch (e) { /* 무시 */ }
});

// ───── 0. 공간 고르기·공간 줄 ─────
// 기본은 원룸(방 1 + 화장실 1). 공간마다 따로 찍고, 집 전체 배치도는 문 연결로 그린다.
const pickCounts = { room: 1, bathroom: 1 };
function renderSpacePicker() {
  $("#space-picker").innerHTML = SP.PICK_ORDER.filter((t) => t !== "other").map((t) => {
    const T = SP.SPACE_TYPES[t], n = pickCounts[t] || 0;
    const ctl = T.multi
      ? `<button type="button" data-pick="${t}" data-d="-1" aria-label="${T.label} 빼기">−</button><output aria-live="polite">${n}</output><button type="button" data-pick="${t}" data-d="1" aria-label="${T.label} 더하기">+</button>`
      : `<button type="button" data-pick="${t}" data-d="${n ? -1 : 1}" aria-pressed="${!!n}">${n ? "✓" : ""}</button>`;
    return `<div class="space-pick${n ? " is-on" : ""}"><span class="space-pick__name">${T.label}</span><span class="space-pick__ctl">${ctl}</span></div>`;
  }).join("");
}
$("#space-picker").addEventListener("click", (e) => {
  const b = e.target.closest("[data-pick]");
  if (!b) return;
  const t = b.dataset.pick, T = SP.SPACE_TYPES[t];
  pickCounts[t] = Math.max(0, Math.min(T.multi ? 4 : 1, (pickCounts[t] || 0) + Number(b.dataset.d)));
  renderSpacePicker();
});
renderSpacePicker();

async function startHome(counts) {
  setSpaces(SP.makeSpaces(counts));
  await switchSpace(state.spaces[0].id);
  goStep("capture");
}
$('[data-action="start-home"]').addEventListener("click", () => {
  if (!Object.values(pickCounts).some((n) => n > 0)) { toast("공간을 하나 이상 골라 주세요."); return; }
  startHome(pickCounts);
});

const STATUS_TEXT = { empty: "안 찍음", fitting: "맞추는 중", done: "끝" };
function renderSpaceBar() {
  const bar = $("#space-bar");
  bar.hidden = !state.spaces.length;
  if (!state.spaces.length) return;
  bar.innerHTML = state.spaces.map((s) => {
    const st = statusOf(s), on = s.id === state.currentSpace && state.step !== "home";
    return `<button type="button" class="space-chip${on ? " is-active" : ""}" data-space="${esc(s.id)}" aria-current="${on}" title="${esc(s.name)} · ${STATUS_TEXT[st]}"><i class="st-${st}" aria-hidden="true"></i>${esc(s.name)}<span class="visually-hidden"> (${STATUS_TEXT[st]})</span></button>`;
  }).join("") + `<button type="button" class="space-chip space-chip--home${state.step === "home" ? " is-active" : ""}" data-space-home aria-current="${state.step === "home"}">집 전체</button>` +
    `<button type="button" class="space-chip space-chip--add" data-space-add aria-haspopup="true">+ 공간</button>`;
}
$("#space-bar").addEventListener("click", (e) => {
  const add = e.target.closest("[data-space-add]");
  if (add) {
    const m = $("#space-add-menu"), r = add.getBoundingClientRect();
    m.innerHTML = SP.PICK_ORDER.map((t) => `<button type="button" data-add-space="${t}">${SP.SPACE_TYPES[t].label}</button>`).join("");
    m.style.left = Math.max(8, Math.min(window.innerWidth - 250, r.left)) + "px";
    m.style.top = (r.bottom + 6) + "px";
    m.hidden = !m.hidden;
    e.stopPropagation();
    return;
  }
  if (e.target.closest("[data-space-home]")) { goStep("home"); return; }
  const b = e.target.closest("[data-space]");
  if (b) openSpace(b.dataset.space);
});

/** 집 전체 화면에서 공간·핀을 눌렀을 때: 그 공간을 열고, 핀이면 핀 단계에서 그 핀을 고른다. */
async function openPin(spaceId, pinId) {
  await openSpace(spaceId);
  if (pinId == null || !state.room || notReadyReason()) return;
  goStep("pins");
  select({ kind: "pin", index: pinId });
}
$("#space-add-menu").addEventListener("click", (e) => {
  const t = e.target.dataset.addSpace;
  if (!t) return;
  $("#space-add-menu").hidden = true;
  const s = addSpace(t);
  openSpace(s.id);
});
document.addEventListener("click", (e) => { if (!e.target.closest("#space-add-menu")) $("#space-add-menu").hidden = true; });

/** 공간을 연다: 찍은 방이 있으면 방 맞추기, 없으면 촬영 화면. */
async function openSpace(id) {
  if (id !== state.currentSpace) await switchSpace(id);
  if (state.room && (state.pano || isPhotoSpace(currentSpace()))) {
    goStep("edit");
    pano.resetView();
    setAiAvailability(await AI.health());
  } else goStep("capture");
}

/** 촬영 화면: 공간이 없으면 공간 고르기, 있으면 지금 공간 찍기. */
function renderCaptureMode() {
  const s = currentSpace(), setup = !s;
  $("#home-setup").hidden = !setup;
  $("#space-capture").hidden = setup;
  $$("[data-space-only]").forEach((el) => { el.hidden = setup; });
  if (s) {
    $("#cap-space-title").textContent = `${s.name} 찍기`;
    const rings = RING_PROFILES[SP.profileOf(s.type)], n = rings.reduce((a, r) => a + r.count, 0);
    $("#cap-space-eyebrow").textContent = `사진 12~16장(추천) · 또는 가운데에서 제자리 ${rings.length === 3 ? "세" : "두"} 바퀴 360° ${n}장`;
    $('[data-action="capture"] .card__desc').textContent = rings.length === 3
      ? "좁은 공간이라 바닥 쪽·정면·천장 쪽 세 바퀴를 돌아요. 불을 켜고 가운데에 서서 주황 점을 따라가면 저절로 찍고 이어 붙여요."
      : "불을 켜고 이 공간 가운데에 서서, 주황 점을 따라 바닥 쪽 한 바퀴·천장 쪽 한 바퀴를 돌면 저절로 찍고 이어 붙여요. 휴대폰을 몸 가까이 두고 제자리에서 돌아 주세요.";
    $('[data-action="remove-space"]').hidden = state.spaces.length <= 1;
  }
  renderScanBox();
}
$('[data-action="rename-space"]').addEventListener("click", () => {
  const s = currentSpace();
  if (!s) return;
  const name = prompt("공간 이름", s.name);
  if (name !== null) renameSpace(s.id, name);
  renderCaptureMode();
});
$('[data-action="remove-space"]').addEventListener("click", async () => {
  const s = currentSpace();
  if (!s || !confirm(`'${s.name}' 공간과 그 사진·맞춘 방을 지울까요? (되돌릴 수 없어요)`)) return;
  await removeSpace(s.id);
  openSpace(state.currentSpace);
});

function goStep(step) {
  if (step !== "capture" && step !== "home" && !state.room) return;
  state.step = step;
  $$(".panel").forEach((p) => { p.hidden = p.dataset.panel !== step; });
  $$(".step").forEach((b) => b.classList.toggle("is-active", b.dataset.step === step));
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (step === "capture") renderCaptureMode();
  if (step === "home") renderHome();
  renderSpaceBar();
  if (step === "edit") { renderEditMode(); pano.resize(); plan.render(); renderInspector(); updateSummary(); }
  if (step === "pins") { if (!state.pins) computePins(); else renderPins(); }
  if (step === "view") show3D();
}

/** 핀·3D로 넘어가면 안 되는 이유(없으면 빈 문자열). 기본 사각형 그대로면 3D가 실제 방과 달라 보인다. */
function notReadyReason() {
  if (!state.room) return "먼저 사진을 넣어 주세요.";
  if (G.isDefaultBox(state.room)) return "먼저 주황 점을 사진 속 바닥 모서리에 맞춰 주세요(지금 사각형은 시작용이에요).";
  const errs = G.validateRoom(state.room);
  return errs.length ? errs[0] : "";
}

function updateStepButtons() {
  const has = !!state.room, blocked = !!notReadyReason();
  $$(".step").forEach((b) => {
    if (b.dataset.step === "capture") return;
    b.disabled = !has || (b.dataset.step !== "edit" && blocked);
  });
  $("#fit-banner").hidden = !(has && G.isDefaultBox(state.room));
}

$$(".step").forEach((b) => b.addEventListener("click", () => goStep(b.dataset.step)));

// ───── 1. 촬영·불러오기 ─────
async function startWithPano(blob, source, truth) {
  // 공간을 고르기 전에 예시·사진을 넣으면 방 하나짜리 집으로 시작한다
  if (!state.spaces.length) { setSpaces(SP.makeSpaces({ room: 1 })); await switchSpace(state.spaces[0].id); }
  try {
    await setPano(blob, source);
  } catch (e) { toast(e.message); return; }
  // 예시 방은 정답의 카메라 높이를 쓴다(정확도 비교가 키 입력에 흔들리지 않게)
  const room = G.defaultRoom(truth ? truth.camera.height : camHeight());
  room.pano = { width: state.pano.naturalWidth, height: state.pano.naturalHeight, source };
  state.room = room;
  state.sampleTruth = truth || null;
  state.selection = null;
  clearHistory();
  roomChanged({ fresh: true });
  goStep("edit");
  pano.resetView();
  const h = await wakeAi();
  if (h.ok && h.layout) {
    runAi();   // 서버가 있으면 바로 AI로 맞춘다(누를 단추를 하나 줄임). 결과는 직접 고칠 수 있다.
  } else {
    setStatus("주황 점 4개를 사진 속 바닥 모서리에 맞춰 끌어 주세요. 모서리가 더 있으면 '모서리 추가'를 눌러요.");
  }
}

/**
 * AI 서버 상태를 확인한다. 클라우드(무료 Hugging Face Space)는 한동안 안 쓰면 잠들어서 첫 요청에 1~2분 걸리므로,
 * 답이 없으면 안내를 띄우고 5초마다 다시 물어본다(최대 2분). 내 PC 서버는 한 번만 묻는다.
 */
async function wakeAi() {
  let h = await AI.health();
  setAiAvailability(h);
  if ((h.ok && h.layout) || !AI.isRemote()) return h;
  for (let i = 0; i < 24 && !(h.ok && h.layout); i++) {
    setStatus(`AI 서버를 깨우는 중이에요… (처음엔 1~2분, ${i * 5}초 지남)`);
    await new Promise((r) => setTimeout(r, 5000));
    h = await AI.health();
  }
  setAiAvailability(h);
  if (!(h.ok && h.layout)) setStatus("AI 서버가 답하지 않아요. 잠시 뒤 'AI로 방 맞추기'를 다시 누르거나, 주황 점을 직접 끌어 맞춰 주세요.", "error");
  return h;
}

$("#file-pano").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (f) startWithPano(f, "upload");
  e.target.value = "";
});

$('[data-action="capture"]').addEventListener("click", () => {
  const cur = currentSpace();
  openCapture({
    onDone: async (blob) => { await startWithPano(blob, "capture"); },
    onToast: toast,
    profile: cur ? SP.profileOf(cur.type) : "normal"   // 화장실·현관·베란다는 세 바퀴(더 숙여서)
  });
});

// ───── 1-b. 사진 여러 장 → 3D → 배치도 (2026-12-08) ─────
// 실제 기숙사·랩실에서 360° 짜깁기가 무너져서 들인 길. PC 서버(start.bat)의 3D 엔진(VGGT)이 사진 12~16장으로 방을 세운다.
// 작업 상태는 공간(space.scan)에 두고 PC에도 보관한다: 임시 주소가 바뀌거나 화면을 닫아도 같은 작업 번호로 이어서 찍고 결과를 받는다.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scanNote = new Map();       // 공간 id → 잠깐 보여 줄 안내(올리는 중·연결 끊김)
const polling = new Set();        // 결과를 기다리는 작업 번호
const pointsCache = new Map();    // 공간 id → 풀어 둔 점 구름

async function refreshScanAvailability() {
  const h = await AI.health();
  const on = !!(h.ok && h.scan);
  $$("[data-scan-only]").forEach((el) => {
    el.classList.toggle("is-off", !on);
    el.title = on ? "" : "PC에서 Project/start.bat으로 켠 서버가 필요해요(이 화면은 그 서버가 보여 준 주소로 열어야 해요).";
  });
  return h;
}

async function ensureScanServer() {
  const h = await AI.health();
  if (h.ok && h.scan) return true;
  toast(h.ok ? ((h.messages && h.messages.scan) || "사진 여러 장 3D가 설치되지 않았어요. PC에서 start.bat을 실행해 주세요.")
    : "사진 여러 장은 PC 서버가 필요해요. PC에서 Project/start.bat을 실행하고, PC 화면의 QR로 이 앱을 열어 주세요.");
  return false;
}

async function ensureSpace() {
  if (!state.spaces.length) { setSpaces(SP.makeSpaces({ room: 1 })); await switchSpace(state.spaces[0].id); }
  return currentSpace();
}

/** 공간의 사진 여러 장 작업 상태를 바꾸고 저장·화면 갱신. */
function patchScan(spaceId, patch) {
  const s = spaceById(spaceId);
  if (!s) return;
  s.capture = "photos";
  s.scan = Object.assign({}, s.scan || {}, patch);
  saveNow();
  if (state.currentSpace === spaceId && state.step === "capture") renderScanBox();
  renderSpaceBar();
}

function noteScan(spaceId, html, kind) {
  if (html) scanNote.set(spaceId, { html, kind }); else scanNote.delete(spaceId);
  if (state.currentSpace === spaceId && state.step === "capture") renderScanBox();
}

/** 촬영 화면 위 상자: 찍던 사진 이어 하기 / 만드는 중 / 실패 안내. */
function renderScanBox() {
  const box = $("#scan-box"), s = currentSpace();
  const sc = s && isPhotoSpace(s) ? s.scan : null, note = s && scanNote.get(s.id);
  let html = "";
  if (note) html = note.html;
  else if (sc && sc.state === "processing") html = `<b>배치도를 만드는 중이에요</b> — ${esc(sc.stage || "차례 기다리는 중")}<br><span class="muted">보통 1분 안쪽이에요. 다른 공간으로 가도 계속 만들어요.</span>`;
  else if (sc && sc.state === "failed") {
    html = `<b>배치도를 만들지 못했어요.</b> ${esc(sc.error || "")}<div class="actions"><button type="button" class="btn small" data-scan="resume">사진 더 찍기</button>` +
      `<button type="button" class="btn small" data-scan="retry">다시 만들기</button><button type="button" class="btn small" data-scan="discard">처음부터</button></div>`;
  } else if (sc && sc.state === "capturing" && sc.n > 0) {
    html = `<b>찍던 사진 ${sc.n}장이 PC에 있어요.</b><div class="actions"><button type="button" class="btn small btn--primary" data-scan="resume">이어서 찍기</button>` +
      (sc.n >= 8 ? `<button type="button" class="btn small" data-scan="start">이 사진으로 배치도 만들기</button>` : "") +
      `<button type="button" class="btn small" data-scan="discard">버리고 처음부터</button></div>`;
  }
  box.hidden = !html;
  box.className = "scan-box" + (note && note.kind ? " is-" + note.kind : sc && sc.state === "failed" ? " is-error" : "");
  box.innerHTML = html;
}

$("#scan-box").addEventListener("click", async (e) => {
  const a = e.target.dataset.scan, s = currentSpace();
  if (!a || !s || !s.scan) return;
  if (a === "resume") startScan();
  if (a === "start" || a === "retry") startScanProcessing(s.id, s.scan.job);
  if (a === "discard") {
    if (!confirm("찍어 둔 사진으로 만든 작업을 버리고 처음부터 할까요?")) return;
    if (!s.room) delete s.capture;
    delete s.scan;
    scanNote.delete(s.id);
    saveNow();
    renderScanBox();
  }
});

/** iOS는 기울기 센서 허락을 '누른 순간'에 물어야 한다: 클릭 처리의 첫 줄에서 부른다. */
function askMotionPermission() {
  try {
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") return DeviceMotionEvent.requestPermission().catch(() => {});
  } catch (e) { /* 무시 */ }
  return Promise.resolve();
}

/** '사진 여러 장으로 찍기': 찍던 작업이 있으면 이어서, 없으면 새 작업. */
async function startScan() {
  const motion = askMotionPermission();
  await ensureSpace();
  if (!(await ensureScanServer())) return;
  await motion;
  const s = currentSpace();
  let job = s.scan && (s.scan.state === "capturing" || s.scan.state === "failed") ? s.scan.job : null, base = 0, check = null;
  if (job) {
    try {
      const st = await AI.scanStatus(job);
      if (st.started) job = null;
      else { base = st.n || 0; check = st.check && st.check.state === "done" ? st.check : null; }
    } catch (e) {
      if (e.status !== 404) { toast(e.message); return; }
      job = null;
    }
  }
  if (!job) {
    if (state.room && !confirm("이 공간을 사진 여러 장으로 새로 찍을까요? 지금 맞춘 방은 새 결과로 바뀌어요.")) return;
    try { job = await AI.scanNew(s.type); } catch (e) { toast(e.message); return; }
    patchScan(s.id, { job, state: "capturing", n: 0, error: null });
  }
  noteScan(s.id, null);
  const spaceId = s.id;
  try {
    await openScanCapture({
      job, base, check, heightCm: userHeightCm, onToast: toast,
      onFinish: (n) => { patchScan(spaceId, { n }); startScanProcessing(spaceId, job); },
      onClose: (n, lost) => {
        patchScan(spaceId, { n });
        if (lost) noteScan(spaceId, `<b>${esc(lost)}</b>`, "error");
        else if (n) toast(`${n}장 찍었어요. '이어서 찍기'로 계속하거나, 8장 이상이면 바로 배치도를 만들 수 있어요.`);
      }
    });
  } catch (e) { toast(e.message); }
}
$('[data-action="scan"]').addEventListener("click", startScan);

async function startScanProcessing(spaceId, job, heightCm) {
  noteScan(spaceId, null);
  patchScan(spaceId, { state: "processing", stage: "시작하는 중", error: null });
  try {
    await AI.scanStart(job, heightCm || userHeightCm());
  } catch (e) {
    if (e.lost) { patchScan(spaceId, { state: "capturing" }); noteScan(spaceId, `<b>${esc(e.message)}</b>`, "error"); }
    else patchScan(spaceId, { state: "failed", error: e.message });
    return;
  }
  pollScan(spaceId, job);
}

async function pollScan(spaceId, job) {
  if (polling.has(job)) return;
  polling.add(job);
  let fails = 0;
  try {
    for (;;) {
      let st;
      try { st = await AI.scanStatus(job, 1); fails = 0; } catch (e) {
        if (e.status === 404) { patchScan(spaceId, { state: "failed", error: e.message }); return; }
        if (++fails >= 6) { noteScan(spaceId, `<b>${esc(AI.LOST_MSG)}</b>`, "error"); return; }
        await sleep(2000);
        continue;
      }
      if (st.done && st.error) { patchScan(spaceId, { state: "failed", error: st.error }); return; }
      if (st.done && st.result) { await applyScanResult(spaceId, job, st); return; }
      if (!st.started) { patchScan(spaceId, { state: "capturing", n: st.n }); return; }   // 서버가 다시 켜져 처리 전으로 돌아감
      const s = spaceById(spaceId);
      if (s && s.scan && s.scan.stage !== st.stage) patchScan(spaceId, { stage: st.stage });
      await sleep(2000);
    }
  } finally { polling.delete(job); }
}

async function applyScanResult(spaceId, job, st) {
  let blob = null;
  try { blob = new Blob([await AI.scanPoints(job)], { type: "application/octet-stream" }); } catch (e) { /* 점 구름 없이도 방은 쓸 수 있다 */ }
  const r = st.result, room = r.room;
  pointsCache.delete(spaceId);
  const warn = (r.quality && r.quality.warnings) || [];
  const msg = `사진 ${st.n}장으로 배치도를 만들었어요(${Math.round(st.secs || 0)}초). 가구 ${room.furniture.length}개는 AI 추정이라 이름·자리를 확인해 주세요.` +
    (warn.length ? " " + warn.join(" ") : "") + (st.notice ? " " + st.notice : "");
  if (state.currentSpace === spaceId) {
    setScanResult(room, r.photos, blob);
    noteScan(spaceId, null);
    goStep("edit");
    pano.resetView();
    setStatus(msg, warn.length ? "" : "ok");
  } else {
    const s = spaceById(spaceId);
    if (!s) return;
    Object.assign(s, { room, photos: r.photos, points: blob, capture: "photos", pins: null });
    s.scan = Object.assign({}, s.scan, { state: "done", camH0: room.camera.height });
    saveNow();
    renderSpaceBar();
    toast(`'${s.name}' 배치도가 다 됐어요. 공간 줄에서 눌러 확인해 주세요.`);
  }
}

/** 다시 열었을 때: 만드는 중이던 작업은 결과를 기다리고, 찍던 작업은 PC에 올라간 장수를 읽어 온다. */
async function resumeScans() {
  for (const s of state.spaces) {
    const sc = s.scan;
    if (!sc || !sc.job) continue;
    if (sc.state === "processing") pollScan(s.id, sc.job);
    else if (sc.state === "capturing") {
      try {
        const st = await AI.scanStatus(sc.job, 1);
        if (st.started && !st.done) patchScan(s.id, { state: "processing", stage: st.stage }), pollScan(s.id, sc.job);
        else if (st.done && st.result && !s.room) applyScanResult(s.id, sc.job, st);
        else patchScan(s.id, { n: st.n });
      } catch (e) { /* 서버가 없으면 나중에 */ }
    }
  }
}

/** 사진첩에서 고른 사진 → 1280 px JPEG(브라우저가 EXIF 회전을 반영). */
function shrinkPhoto(file) {
  return new Promise((ok, bad) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob((b) => (b ? ok({ blob: b, w, h }) : bad(new Error("toBlob"))), "image/jpeg", 0.88);
    };
    img.onerror = () => { URL.revokeObjectURL(url); bad(new Error("이 사진을 열지 못했어요")); };
    img.src = url;
  });
}

$("#file-photos").addEventListener("change", async (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (!files.length) return;
  await ensureSpace();
  if (!(await ensureScanServer())) return;
  if (state.room && !confirm("이 공간을 고른 사진으로 새로 만들까요? 지금 맞춘 방은 새 결과로 바뀌어요.")) return;
  const s = currentSpace();
  noteScan(s.id, "사진 준비 중…");
  let blobs = [], portrait = 0, broken = 0;
  for (const f of files) {
    try {
      const r = await shrinkPhoto(f);
      if (r.h > r.w) portrait++;            // 세로 사진은 3D 엔진이 위아래를 잘라 써서 뺀다
      else blobs.push(r.blob);
    } catch (err) { broken++; }
  }
  if (blobs.length > 16) {                  // 16장 넘으면 GPU 메모리가 넘쳐 매우 느려진다 → 고르게 16장
    const step = blobs.length / 16;
    blobs = Array.from({ length: 16 }, (_, i) => blobs[Math.floor(i * step)]);
  }
  const extra = (portrait ? ` 세로 사진 ${portrait}장은 뺐어요(가로로 찍어 주세요).` : "") + (broken ? ` 못 연 사진 ${broken}장.` : "");
  if (blobs.length < 8) { noteScan(s.id, `<b>쓸 수 있는 가로 사진이 ${blobs.length}장이에요.</b> 8장 이상(12장 이상 권장) 골라 주세요.${esc(extra)}`, "error"); return; }
  await uploadPhotoSet(s, blobs, extra);
});

/** 사진 묶음 → 새 작업에 올리고 배치도 만들기 시작. 사진첩 고르기와 '예시 사진으로 해 보기'가 같이 쓴다. */
async function uploadPhotoSet(s, blobs, extra, heightCm) {
  try {
    const job = await AI.scanNew(s.type);
    patchScan(s.id, { job, state: "capturing", n: 0, error: null });
    for (let i = 0; i < blobs.length; i++) {
      noteScan(s.id, `사진 올리는 중 ${i + 1}/${blobs.length}…${esc(extra || "")}`);
      const n = await AI.scanPhoto(job, i, blobs[i]);
      patchScan(s.id, { n });
    }
    startScanProcessing(s.id, job, heightCm);
  } catch (err) { noteScan(s.id, `<b>${esc(err.message)}</b>`, "error"); }
}

/** 2026-12-08 '예시 사진으로 해 보기': 저장소에 든 합성 사진으로 실제 처리 과정을 그대로 돌린다.
 *  왜: 내려받은 사람이 휴대폰·방 없이도 1분 안에 '설치가 잘 됐는지 + 무엇이 나오는지' 볼 수 있게. */
async function runScanSample(item) {
  await ensureSpace();
  if (!(await ensureScanServer())) return;
  if (state.room && !confirm("이 공간을 예시 사진으로 새로 만들까요? 지금 맞춘 방은 새 결과로 바뀌어요.")) return;
  const s = currentSpace();
  noteScan(s.id, "예시 사진 불러오는 중…");
  let blobs;
  try {
    blobs = await Promise.all(item.photos.map((f) => fetch(`samples/${item.dir}/${f}`).then((r) => { if (!r.ok) throw new Error(f); return r.blob(); })));
  } catch (e) { noteScan(s.id, "<b>예시 사진을 불러오지 못했어요.</b> PC 서버가 내준 주소(start.bat → QR 또는 http://127.0.0.1:5005)로 열어 주세요.", "error"); return; }
  if (item.heightCm) {
    // 예시 사진은 정해진 휴대폰 높이에서 찍었다 → 키를 그 값으로 맞춰야 크기가 맞는다(나중에 바꾸면 방 크기도 같은 비율로 바뀜)
    $("#user-height").value = item.heightCm;
    $("#user-height").dispatchEvent(new Event("input"));
    // 사진 여러 장은 키 × 0.87을 휴대폰 높이로 쓴다(server/scan3d/jobs.py cam_height)
    toast(`예시 사진은 휴대폰 ${(item.heightCm * 0.87 / 100).toFixed(2)} m 높이(키 ${item.heightCm} cm)에서 찍어서 키를 맞췄어요. 내 방을 찍을 땐 내 키로 바꿔 주세요.`);
  }
  await uploadPhotoSet(s, blobs, " (예시 사진)", item.heightCm);
}

/** 지금 공간의 점 구름(없으면 서버 작업에서 다시 받는다). */
async function currentPoints() {
  const s = currentSpace();
  if (!isPhotoSpace(s) || !state.room) return null;
  if (pointsCache.has(s.id)) return pointsCache.get(s.id);
  let blob = s.points || null;
  if (!blob && s.scan && s.scan.job) {
    try { blob = new Blob([await AI.scanPoints(s.scan.job)]); s.points = blob; saveNow(); } catch (e) { blob = null; }
  }
  const p = blob ? AI.parsePoints(await blob.arrayBuffer()) : null;
  if (p) pointsCache.set(s.id, p);
  return p;
}

/** 3D 화면에 점 구름을 넣는다(방 크기를 휴대폰 높이로 고쳤으면 같은 비율로). setRoom보다 먼저 불러야 벽을 뒤로 물린다. */
async function applyPoints(v) {
  const p = await currentPoints(), s = currentSpace();
  const k = p && s.scan && s.scan.camH0 ? state.room.camera.height / s.scan.camH0 : 1;
  v.setPoints(p, k);
  const b = $('[data-action="view-points"]');
  b.hidden = !p;
  b.setAttribute("aria-pressed", String(v.opts.points !== false));
}

/** 방 맞추기 화면: 사진 여러 장 공간은 파노라마가 없으니 도면만. */
function renderEditMode() {
  const photos = isPhotoSpace(currentSpace()) && !state.pano;
  $(".pano-wrap").hidden = photos;
  $('[data-action="add-corner"]').hidden = photos;
  $("#photo-banner").hidden = !photos;
}

async function loadSamples() {
  const list = $("#sample-list");
  try {
    const res = await fetch("samples/index.json", { cache: "no-cache" });
    if (!res.ok) throw new Error();
    const idx = await res.json();
    const items = Array.isArray(idx) ? idx : idx.samples || [];
    const homes = Array.isArray(idx.homes) ? idx.homes : [];
    const scans = Array.isArray(idx.scans) ? idx.scans : [];
    list.innerHTML = scans.map((s) => `<button type="button" class="sample-btn sample-btn--scan" data-scan-sample="${esc(s.id)}" data-scan-only><img src="samples/${esc(s.image)}" alt="" loading="lazy"><span>${esc(s.title)}</span></button>`).join("") +
      homes.map((h) => `<button type="button" class="sample-btn sample-btn--home" data-home="${esc(h.id)}"><img src="samples/${esc(h.image)}" alt="" loading="lazy"><span>${esc(h.title)}</span></button>`).join("") +
      items.map((s) => `<button type="button" class="sample-btn" data-sample="${esc(s.name || s.id)}"><img src="samples/${esc(s.image || (s.name || s.id) + ".jpg")}" alt="" loading="lazy"><span>${esc(s.title || s.name)}</span></button>`).join("") || '<span class="muted">예시가 없어요.</span>';
    $$(".sample-btn[data-scan-sample]", list).forEach((b) => b.addEventListener("click", () => runScanSample(scans.find((x) => x.id === b.dataset.scanSample))));
    if (scans.length) refreshScanAvailability();      // 방금 그린 버튼도 서버 유무(흐리게)를 반영
    $$(".sample-btn[data-home]", list).forEach((b) => b.addEventListener("click", async () => {
      const h = homes.find((x) => x.id === b.dataset.home);
      if (state.spaces.some((s) => s.room) && !confirm("지금 작업을 예시 집으로 바꿀까요? (지금 작업은 사라져요. 먼저 ☰ 메뉴에서 작업 파일로 저장할 수 있어요)")) return;
      try {
        const data = await fetch("samples/" + h.project).then((r) => r.json());
        await importProject(data, new URL("samples/", location.href).href);
        if (state.userHeight) { $("#user-height").value = state.userHeight; showPhoneHeight(); }
        goStep("home");
      } catch (e) { toast("예시 집을 불러오지 못했어요."); }
    }));
    $$(".sample-btn[data-sample]", list).forEach((b) => b.addEventListener("click", async () => {
      const name = b.dataset.sample, item = items.find((s) => (s.name || s.id) === name);
      try {
        const [img, truth] = await Promise.all([
          fetch("samples/" + (item.image || name + ".jpg")).then((r) => r.blob()),
          fetch("samples/" + (item.room || name + ".json")).then((r) => r.json())
        ]);
        startWithPano(img, "sample", truth);
      } catch (e) { toast("예시를 불러오지 못했어요."); }
    }));
  } catch (e) {
    list.innerHTML = '<span class="muted">예시를 불러오지 못했어요(로컬 서버나 GitHub Pages에서 열면 보여요).</span>';
  }
}

async function offerResume() {
  const saved = await loadSaved();
  // PC 서버가 내준 화면이면 PC에 보관된 작업도 본다(휴대폰 임시 주소가 바뀌면 브라우저 저장이 안 보이므로). 더 최근 것을 고른다.
  const remote = AI.servedByServer() ? await AI.projectGet() : null;
  const remoteNewer = remote && (!saved || new Date(remote.exportedAt) > new Date(saved.savedAt));
  if (!saved && !remote) return;
  const el = $("#resume");
  el.hidden = false;
  const src = remoteNewer ? remote : saved, when = remoteNewer ? remote.exportedAt : saved.savedAt;
  const names = src.spaces.map((s) => s.name).join(", ");
  el.innerHTML = `${remoteNewer ? "PC에 보관된 작업" : "지난 작업"}이 있어요 (${esc(new Date(when).toLocaleString("ko-KR"))} · ${esc(names)}). <button type="button" class="btn small" id="btn-resume">이어서 하기</button>`;
  $("#btn-resume").addEventListener("click", async () => {
    try {
      if (remoteNewer) await importProject(remote);
      else await restoreSaved(saved);
      if (state.userHeight) { $("#user-height").value = state.userHeight; showPhoneHeight(); }
      await openSpace(state.currentSpace);
      resumeScans();
    } catch (e) { toast(e.message); }
  });
}

// ───── 2. 방 맞추기 ─────
function setStatus(msg, kind) {
  const s = $("#ai-status");
  s.textContent = msg || "";
  s.className = "status" + (kind ? " is-" + kind : "");
}

let aiHealth = null;
/** AI 서버가 있으면 'AI로 방 맞추기' 단추를 보이고, 없으면 숨긴다(누를 수 없는 단추는 헷갈리기만 한다). */
function setAiAvailability(h) {
  aiHealth = h;
  // 클라우드 서버는 잠들어 있어도 단추를 보인다(누르면 깨워서 맞춤). 내 PC 서버가 꺼져 있으면 숨긴다.
  // 사진 여러 장 공간은 파노라마가 없어 360° 모서리 찾기를 쓸 수 없다.
  const on = (!!(h && h.ok && h.layout) || AI.isRemote()) && !!state.pano;
  $('[data-action="ai-auto"]').hidden = !on;
  $$("[data-ai-only]").forEach((el) => { el.hidden = !on; });
}

/** 방 모서리(HorizonNet) → 가구·문·창(BAZE)을 차례로 찾는다. 모서리가 바뀌면 문·창 벽 번호가 안 맞으므로 가구 찾기는 그 뒤에. */
async function runAi() {
  const btn = $('[data-action="ai-auto"]');
  if (btn.disabled) return;
  btn.disabled = true;
  try {
    // 클라우드 서버가 잠들어 있으면 먼저 깨운다
    if (AI.isRemote() && !(aiHealth && aiHealth.ok && aiHealth.layout)) {
      const h = await wakeAi();
      if (!(h.ok && h.layout)) return;
    }
    setStatus("AI가 방 모서리를 찾는 중이에요… (서버를 켜고 처음 한 번은 20초쯤, 그다음부터는 1~2초)");
    const r = await AI.estimateLayout(state.pano, state.room.camera.height);
    const before = JSON.parse(JSON.stringify(state.room));   // 사용자가 골라 둔 '이어지는 곳'을 새 문·창에 옮기려고
    checkpoint();
    const room = state.room;
    room.corners = r.corners;
    if (r.ceilingHeight) room.ceilingHeight = r.ceilingHeight;
    room.openings = [];
    room.furniture = room.furniture.filter((f) => !f.ai);   // 다시 돌리면 AI가 놓았던 가구는 새로 찾는다
    roomChanged({ source: "ai" });
    pano.draw();
    let text = `AI가 모서리 ${r.corners.length}개를 찾았어요.`;
    if (aiHealth && aiHealth.furniture) {
      setStatus(text + " 이어서 가구·문·창을 찾는 중이에요… (10~30초)");
      try {
        const f = await AI.estimateFurniture(state.pano, state.room, (currentSpace() || {}).type);
        checkpoint();
        state.room.furniture = state.room.furniture.concat(f.furniture);
        state.room.openings = state.room.openings.concat(f.openings);
        roomChanged({ source: "ai" });
        pano.draw();
        text += ` 가구 ${f.furniture.length}개, 문·창 ${f.openings.length}개도 놓았어요.`;
        const lost = H.carryLinks(before, state.room);
        if (lost) text += ` 이어진 문 ${lost}개는 다시 골라 주세요(문을 누르면 '이어지는 곳'이 있어요).`;
      } catch (err) {
        text += ` 가구 찾기는 실패했어요(${err.message}).`;
      }
    }
    setStatus(text + " 사진과 어긋난 점은 끌어서 고쳐 주세요.", "ok");
  } catch (err) {
    setStatus(err.message + " 주황 점을 직접 끌어 맞춰 주세요.", "error");
  } finally { btn.disabled = false; }
}
$('[data-action="ai-auto"]').addEventListener("click", runAi);

const addCornerBtn = $('[data-action="add-corner"]');
addCornerBtn.addEventListener("click", () => {
  pano.addMode = !pano.addMode;
  addCornerBtn.setAttribute("aria-pressed", String(pano.addMode));
  $("#pano").classList.toggle("is-adding", pano.addMode);
  if (pano.addMode) toast("사진에서 바닥과 벽이 만나는 모서리를 눌러 주세요.");
});

// 가구·문·창 추가 메뉴
const addMenu = $("#add-menu");
// 공간 종류에 흔한 물건을 위에 보여 준다(화장실에서 침대부터 찾지 않게). 나머지는 구분선 아래.
const SPACE_ITEMS = {
  bathroom: ["toilet", "basin", "shower", "bathtub", "washer"],
  entrance: ["shoe_cabinet"],
  kitchen: ["kitchen", "fridge", "washer"],
  balcony: ["washer", "boiler"],
  utility: ["washer", "boiler", "shelf"],
  room: ["bed", "desk", "chair", "wardrobe", "shelf", "kitchen", "fridge", "aircon"],
  living: ["sofa", "table", "tv", "shelf", "aircon"]
};
function renderAddMenu() {
  const s = currentSpace(), top = SPACE_ITEMS[s && s.type] || SPACE_ITEMS.room;
  const rest = Object.keys(G.FURNITURE_TYPES).filter((k) => !top.includes(k));
  const btn = (k) => `<button type="button" data-add="${k}">${G.FURNITURE_TYPES[k].label}</button>`;
  addMenu.innerHTML = top.map(btn).join("") + "<hr>" + rest.map(btn).join("") +
    '<hr><button type="button" data-add="door">문</button><button type="button" data-add="window">창</button>';
}
$('[data-action="toggle-add-menu"]').addEventListener("click", () => { if (addMenu.hidden) renderAddMenu(); addMenu.hidden = !addMenu.hidden; });
document.addEventListener("click", (e) => { if (!e.target.closest(".tool-menu")) addMenu.hidden = true; });

function viewTheta() {
  // 지금 파노라마 화면 가운데가 보는 방위
  return (G.wrapU(pano.ou + (pano.cssW / pano.sx) / 2) - 0.5) * G.TAU;
}

addMenu.addEventListener("click", (e) => {
  const kind = e.target.dataset.add;
  if (!kind) return;
  addMenu.hidden = true;
  checkpoint();
  const room = state.room, th = viewTheta();
  if (kind === "door" || kind === "window") {
    const hit = G.rayToWalls(room, [0, 0], th);
    if (!hit) return;
    const w = G.wall(room, hit.wall), width = kind === "door" ? 0.9 : 1.2;
    const along = G.dot(G.sub(hit.point, w.a), w.dir);
    room.openings.push({ id: "o" + Date.now().toString(36), type: kind, wall: hit.wall, offset: Math.max(0, Math.min(w.length - width, along - width / 2)), width: Math.min(width, w.length), height: kind === "door" ? 2.05 : 1.2, sill: kind === "door" ? 0 : 0.9, hinge: "start" });
    select({ kind: "opening", index: room.openings.length - 1 });
  } else {
    const t = G.FURNITURE_TYPES[kind];
    const f = G.snapFurnitureToWall(room, { id: "f" + Date.now().toString(36), type: kind, label: t.label, w: t.w, d: t.d, h: t.h, x: 0, y: 0, rot: 0 }, th);
    room.furniture.push(f);
    select({ kind: "furniture", index: room.furniture.length - 1 });
  }
  roomChanged({ source: "add" });
  toast("파노라마 화면 가운데 방향의 벽에 붙여 놓았어요. 도면에서 끌어 맞춰 주세요.");
});

$('[data-action="undo"]').addEventListener("click", () => { if (!undo()) toast("되돌릴 작업이 없어요."); });
$('[data-action="zoom-in"]').addEventListener("click", () => pano.setZoom(pano.zoom * 1.4));
$('[data-action="zoom-out"]').addEventListener("click", () => pano.setZoom(pano.zoom / 1.4));

document.addEventListener("keydown", (e) => {
  if (state.step !== "edit" || e.target.matches("input, select, textarea")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); }
  if ((e.key === "Delete" || e.key === "Backspace") && state.selection) { e.preventDefault(); deleteSelection(); }
  if (e.key === "Escape") { select(null); if (pano.addMode) addCornerBtn.click(); }
});

function deleteSelection() {
  const sel = state.selection, room = state.room;
  if (!sel) return;
  checkpoint();
  if (sel.kind === "corner") {
    if (room.corners.length <= 3) { toast("모서리는 3개 이상 있어야 해요."); return; }
    if (room.openings.some((o) => o.wall === sel.index && o.to)) toast("이어진 문이 지워졌어요 — 문을 다시 놓고 이어지는 곳을 골라 주세요.");
    room.corners.splice(sel.index, 1);
    room.openings = room.openings.filter((o) => o.wall !== sel.index).map((o) => Object.assign(o, { wall: o.wall > sel.index ? o.wall - 1 : o.wall }));
  } else if (sel.kind === "furniture") room.furniture.splice(sel.index, 1);
  else if (sel.kind === "opening") room.openings.splice(sel.index, 1);
  select(null);
  roomChanged({ source: "delete" });
}

/** 문·창 '이어지는 곳' 선택지: 다른 공간들, 바깥(현관문·바깥 창), 모름. 집 전체 배치도는 이 연결로 공간을 맞댄다. */
function linkOptions(o) {
  const cur = state.currentSpace;
  const opts = [["", "모름"]].concat(state.spaces.filter((s) => s.id !== cur).map((s) => [s.id, s.name]), [["outside", o.type === "door" ? "바깥(현관문)" : "바깥"]]);
  return opts.map(([v, n]) => `<option value="${esc(v)}"${(o.to || "") === v ? " selected" : ""}>${esc(n)}</option>`).join("");
}

// 속성 패널
function renderInspector() {
  const el = $("#inspector"), sel = state.selection, room = state.room;
  if (!room) { el.innerHTML = ""; return; }
  if ((!sel || sel.kind === "pin") && !state.pano && isPhotoSpace(currentSpace())) {
    el.innerHTML = `<h3>도면 고치는 법</h3>
      <p class="muted">① 도면의 <b>모서리 점</b>을 끌어 실제 벽 모서리에 맞춰요.<br>
      ② <b>가구</b>를 누르면 종류·크기·회전을 바꿀 수 있어요(이름은 AI 추정). 없는 물건은 지우기.<br>
      ③ 빠진 가구·<b>문·창</b>은 <b>가구·문·창 추가</b>로 넣고 도면에서 끌어요. 문을 넣고 '이어지는 곳'을 고르면 집 전체 배치도가 이어져요.</p>
      <p class="tiny">가구 ${room.furniture.length}개 · 문 ${room.openings.filter((o) => o.type === "door").length}개 · 창 ${room.openings.filter((o) => o.type === "window").length}개</p>`;
    return;
  }
  if (!sel || sel.kind === "pin") {
    el.innerHTML = `<h3>방 맞추는 법</h3>
      <p class="muted">① 파노라마의 <b>주황 점</b>을 사진 속 바닥 모서리에, <b>네모</b>를 천장 모서리에 맞춰요.<br>
      ② 모서리가 더 있으면 <b>모서리 추가</b>를 누르고 사진의 모서리를 눌러요.<br>
      ③ <b>가구·문·창 추가</b>로 넣고, 도면에서 끌어 사진 속 위치에 맞춰요. 가구 선이 파노라마에 함께 그려져요.<br>
      ④ 도면의 가구를 누르면 크기·회전을 바꿀 수 있어요.</p>
      <p class="tiny">가구 ${room.furniture.length}개 · 문 ${room.openings.filter((o) => o.type === "door").length}개 · 창 ${room.openings.filter((o) => o.type === "window").length}개</p>`;
    return;
  }
  if (sel.kind === "corner") {
    const c = room.corners[sel.index];
    if (!c) { el.innerHTML = ""; return; }
    el.innerHTML = `<h3>모서리 ${sel.index + 1}</h3><p class="muted">파노라마의 주황 점이나 도면의 점을 끌어 사진 속 모서리에 맞춰요.</p>
      <div class="actions"><button type="button" class="btn small" data-insp="delete">이 모서리 지우기</button></div>`;
  } else if (sel.kind === "furniture") {
    const f = room.furniture[sel.index];
    if (!f) { el.innerHTML = ""; return; }
    el.innerHTML = `<h3>가구</h3>
      <div class="row"><span>종류</span><select data-f="type">${Object.entries(G.FURNITURE_TYPES).map(([k, t]) => `<option value="${k}"${k === f.type ? " selected" : ""}>${t.label}</option>`).join("")}</select></div>
      <div class="row"><span>이름</span><input data-f="label" value="${esc(f.label || "")}"></div>
      <div class="row"><span>폭 (m)</span><input data-f="w" type="number" step="0.05" min="0.2" value="${f.w.toFixed(2)}"></div>
      <div class="row"><span>깊이 (m)</span><input data-f="d" type="number" step="0.05" min="0.2" value="${f.d.toFixed(2)}"></div>
      <div class="row"><span>높이 (m)</span><input data-f="h" type="number" step="0.05" min="0.05" value="${f.h.toFixed(2)}"></div>
      <div class="row"><span>회전 (°)</span><input data-f="rot" type="number" step="5" value="${Math.round(((f.rot || 0) * 180) / Math.PI)}"></div>
      <div class="actions"><button type="button" class="btn small" data-insp="snap">가까운 벽에 붙이기</button><button type="button" class="btn small" data-insp="delete">지우기</button></div>
      ${f.ai === "scan" ? '<p class="tiny">3D에서 찾은 덩어리예요. 자리·크기는 3D, 이름은 AI 추정이에요.</p>' : f.ai ? '<p class="tiny">AI가 방향을 보고 놓은 가구예요. 사진과 맞는지 확인해 주세요.</p>' : ""}`;
  } else if (sel.kind === "opening") {
    const o = room.openings[sel.index];
    if (!o) { el.innerHTML = ""; return; }
    el.innerHTML = `<h3>${o.type === "door" ? "문" : "창"}</h3>
      <div class="row"><span>종류</span><select data-o="type"><option value="door"${o.type === "door" ? " selected" : ""}>문</option><option value="window"${o.type === "window" ? " selected" : ""}>창</option></select></div>
      <div class="row"><span>폭 (m)</span><input data-o="width" type="number" step="0.05" min="0.3" value="${o.width.toFixed(2)}"></div>
      <div class="row"><span>높이 (m)</span><input data-o="height" type="number" step="0.05" min="0.3" value="${(o.height || 0).toFixed(2)}"></div>
      <div class="row"><span>이어지는 곳</span><select data-o="to">${linkOptions(o)}</select></div>
      ${o.type === "window" ? `<div class="row"><span>창 아래 (m)</span><input data-o="sill" type="number" step="0.05" min="0" value="${(o.sill || 0).toFixed(2)}"></div>` : `<div class="row"><span>경첩</span><select data-o="hinge"><option value="start"${o.hinge !== "end" ? " selected" : ""}>왼쪽 끝</option><option value="end"${o.hinge === "end" ? " selected" : ""}>오른쪽 끝</option></select></div>`}
      <div class="actions"><button type="button" class="btn small" data-insp="delete">지우기</button></div>
      <p class="tiny">도면에서 끌면 벽을 따라 옮겨지고, 다른 벽 가까이 끌면 그 벽으로 옮겨져요.</p>`;
  }
}

$("#inspector").addEventListener("change", (e) => {
  const sel = state.selection, room = state.room, t = e.target;
  if (!sel) return;
  checkpoint();
  if (sel.kind === "furniture" && t.dataset.f) {
    const f = room.furniture[sel.index], k = t.dataset.f;
    if (k === "type") { const d = G.FURNITURE_TYPES[t.value]; Object.assign(f, { type: t.value, label: d.label, w: d.w, d: d.d, h: d.h }); }
    else if (k === "label") f.label = t.value.slice(0, 20);
    else if (k === "rot") f.rot = G.normalizeAngle((parseFloat(t.value) || 0) * Math.PI / 180);
    else { const v = parseFloat(t.value); if (v > 0.04 && v < 6) f[k] = v; }
  } else if (sel.kind === "opening" && t.dataset.o) {
    const o = room.openings[sel.index], k = t.dataset.o;
    if (k === "type") { o.type = t.value; o.height = t.value === "door" ? 2.05 : 1.2; o.sill = t.value === "door" ? 0 : 0.9; }
    else if (k === "hinge") o.hinge = t.value;
    else if (k === "to") { if (t.value) o.to = t.value; else delete o.to; }
    else { const v = parseFloat(t.value); if (v >= 0 && v < 6) o[k] = v; }
  }
  roomChanged({ source: "inspector" });
});

$("#inspector").addEventListener("click", (e) => {
  const a = e.target.dataset.insp, sel = state.selection;
  if (!a || !sel) return;
  if (a === "delete") deleteSelection();
  if (a === "snap" && sel.kind === "furniture") {
    checkpoint();
    const f = state.room.furniture[sel.index];
    state.room.furniture[sel.index] = G.snapFurnitureToWall(state.room, f, Math.atan2(f.x, f.y));
    roomChanged({ source: "inspector" });
  }
});

function bindDim(input, get, set) {
  input.addEventListener("change", () => {
    const v = parseFloat(input.value);
    if (!(v > 0)) return;
    checkpoint();
    set(v);
    roomChanged({ source: "dims" });
  });
  on("room", () => { if (state.room && document.activeElement !== input) input.value = get().toFixed(2); });
}
bindDim($("#cam-height-2"), () => state.room.camera.height, (v) => {
  // 카메라 높이를 바꾸면 사진 속 모서리 방향은 그대로 두고 거리만 비례해서 바뀐다
  const k = v / state.room.camera.height;
  const room = state.room;
  room.corners = room.corners.map((c) => [c[0] * k, c[1] * k]);
  room.furniture.forEach((f) => { f.x *= k; f.y *= k; });
  room.ceilingHeight = room.ceilingHeight * k;
  room.camera.height = v;
});
bindDim($("#ceil-height"), () => state.room.ceilingHeight || 2.4, (v) => { state.room.ceilingHeight = Math.max(1.8, Math.min(4, v)); });

function updateSummary() {
  const room = state.room;
  if (!room) return;
  const errs = room.corners.length >= 3 ? G.validateRoom(room) : ["모서리가 3개 이상 필요합니다."];
  $("#room-errors").textContent = errs.join(" ");
  // 치수·넓이는 보여 주지 않는다(사용자: "치수는 필요 없음"). 휴대폰 높이로 어림한 크기라 정확해 보이는 숫자가 오히려 헷갈린다.
  let txt = "";
  if (state.sampleTruth) {
    const t = state.sampleTruth;
    const err = t.corners.map((c) => Math.min(...room.corners.map((d) => G.dist(c, d))));
    const mean = err.reduce((a, b) => a + b, 0) / err.length;
    const areaErr = Math.abs(G.area(room.corners) - G.area(t.corners)) / G.area(t.corners) * 100;
    txt = `예시 방 정답과 비교: 모서리 평균 ${Math.round(mean * 100)} cm 차이, 넓이 ${areaErr.toFixed(1)}% 차이`;
  }
  $("#room-summary").textContent = txt;
  updateStepButtons();
}

$('[data-action="go-pins"]').addEventListener("click", () => {
  const why = notReadyReason();
  if (why) { toast(why); return; }
  goStep("pins");
});

// ───── 3. 촬영 핀 ─────
// 집 전체 핀을 한꺼번에 계산하고(번호가 공간을 넘어 이어지고, 합계 25곳 안팎으로 맞춤) 지금 공간 것만 보여 준다.
// 찍는 높이는 키로 어림한 가슴 높이(키 × 0.72). 화각·핀 개수는 고르게 하지 않는다(설정 줄이기).
const SHOT_HEIGHT_RATIO = 0.72;
function shotHeight() { return Math.round(userHeightCm() * SHOT_HEIGHT_RATIO) / 100; }

function computePins() {
  const t0 = performance.now();
  const cur = currentSpace();
  state.homePins = SP.computeHomePins(state.spaces, { shotHeight: shotHeight() });
  state.pins = (cur && state.homePins.bySpace[cur.id]) ||
    P.computePins(state.room, { shotHeight: shotHeight(), profile: cur ? SP.profileOf(cur.type) : "normal", spaceType: cur && cur.type, spaceName: cur && cur.name,
      stands: cur ? SP.photoStands(cur, state.room) : [] });
  state.pins.ms = performance.now() - t0;
  renderPins();
}

const KIND_NAME = { coverage: "방 전체", door: "놓치기 쉬움", closet: "놓치기 쉬움", window: "놓치기 쉬움", ceiling: "놓치기 쉬움", fixture: "설비", drain: "놓치기 쉬움", vent: "놓치기 쉬움" };

/** 핀 카드(핀 단계·집 전체 목록에서 같이 쓴다). 서는 곳·바라볼 것·들기·확인할 것·가까이 찍기. */
function pinCardHtml(p, withSpace) {
  const tilt = p.pitch < -0.35 ? " · 아래를 보며" : p.pitch > 0.35 ? " · 위를 보며" : " · 수평으로";
  const hold = `${p.hold === "portrait" ? "세로" : "가로"}로 · ${p.zoom === 0.5 ? "0.5× 광각" : "1× 기본"} · 가슴 높이${tilt}`;
  const zoomNote = p.zoom === 0.5 ? `<span class="tiny">0.5×가 없으면 1×로 찍고, 안 담기면 문턱에서 찍어요.</span>` : "";
  const checks = (p.checks || []).map((c) => `<li>${esc(c)}</li>`).join("");
  return `
    <li class="pin-item${p.kind !== "coverage" ? " special" : ""}" data-pin="${p.id}"${withSpace ? ` data-space="${esc(p.space)}"` : ""}>
      <span class="pin-item__num">${p.no || p.id}</span>
      <div>
        <h4>${withSpace && p.spaceName ? `<span class="pin-space">${esc(p.spaceName)}</span> ` : ""}${esc(p.label)}<span class="tag">${KIND_NAME[p.kind] || "놓치기 쉬움"}</span></h4>
        <dl class="pin-guide">
          <div><dt>서는 곳</dt><dd>${esc(p.stand || "")}</dd></div>
          <div><dt>바라볼 것</dt><dd>${esc(p.target || p.label)}</dd></div>
          <div><dt>들기</dt><dd>${hold}${zoomNote}</dd></div>
          ${checks ? `<div><dt>확인할 것</dt><dd><ul class="checks">${checks}</ul></dd></div>` : ""}
          ${p.closeup ? `<div><dt>가까이</dt><dd>${esc(p.closeup)}</dd></div>` : ""}
        </dl>
        <p class="muted pin-reason">${esc(p.reason || "")}</p>
        <details class="pin-more"><summary>방향 자세히</summary>바라보는 방향 ${Math.round((((p.yaw * 180) / Math.PI) + 360) % 360)}° · 기울기 ${Math.round((p.pitch * 180) / Math.PI)}°</details>
      </div>
      <canvas hidden aria-label="${p.no || p.id}번 핀에서 찍힐 모습"></canvas>
    </li>`;
}

function renderPins() {
  const res = state.pins;
  if (!res) return;
  const cov = res.coverage, pct = (x) => Math.round(x * 100) + "%";
  const total = state.homePins ? state.homePins.list.length : res.pins.length;
  $("#pin-count").textContent = `${res.pins.length}곳` + (state.spaces.length > 1 ? ` (집 전체 ${total}곳)` : "");
  $("#coverage").innerHTML = [
    ["벽", cov.wall], ["바닥", cov.floor], ["가구 앞면", cov.furniture]
  ].map(([n, v]) => `<div class="cov"><b>${pct(v)}</b><span>${n}이 담겨요</span><i style="--p:${pct(v)}"></i></div>`).join("") +
    `<div class="cov"><b>${res.pins.filter((p) => p.kind === "coverage").length} + ${res.pins.filter((p) => p.kind !== "coverage").length}</b><span>방 전체 핀 + 놓치기 쉬운 곳·설비</span></div>`;
  $("#pin-list").innerHTML = res.pins.map((p) => pinCardHtml(p, false)).join("");
  planPins.render();
}

$("#pin-list").addEventListener("click", (e) => {
  const li = e.target.closest(".pin-item");
  if (li) select({ kind: "pin", index: Number(li.dataset.pin) });
});
$('[data-action="go-view"]').addEventListener("click", () => goStep("view"));

async function ensure3D() {
  if (view3d) return view3d;
  try {
    const mod = await import("./view3d.js");
    view3d = new mod.View3D($("#view3d"));
    return view3d;
  } catch (e) {
    toast("3D 화면을 열지 못했어요(인터넷 연결 또는 WebGL 지원을 확인해 주세요).");
    throw e;
  }
}

async function showPinPreview(id) {
  const li = $(`.pin-item[data-pin="${id}"]`), p = state.pins && state.pins.pins.find((x) => x.id === id);
  if (!li || !p) return;
  try {
    const v = await ensure3D();
    v.setPano(state.pano);
    await applyPoints(v);
    v.setRoom(state.room, state.pins);
    const canvas = $("canvas", li);
    v.renderPinPreview(p, canvas);
    canvas.hidden = false;
  } catch (e) { /* 3D 없이도 목록은 쓸 수 있다 */ }
}

// ───── 집 전체 ─────
function renderHome() {
  state.homePins = SP.computeHomePins(state.spaces, { shotHeight: shotHeight() });
  const placement = H.placeSpaces(state.spaces);
  homePlan.render(state.spaces, placement, state.homePins.list);
  $("#home-count").textContent = state.homePins.list.length ? `핀 ${state.homePins.list.length}곳` : "";
  const notYet = state.spaces.filter((s) => !H.fitted(s)).map((s) => s.name);
  const notes = [];
  if (notYet.length) notes.push(`아직 찍거나 맞추지 않은 공간: ${notYet.join(", ")} — 찍고 맞추면 배치도와 핀에 나와요.`);
  if (placement.unlinked.length) notes.push("점선 공간은 어디에 붙는지 몰라요. 그 공간의 방 맞추기에서 문을 누르고 '이어지는 곳'을 골라 주세요.");
  $("#home-note").textContent = notes.join(" ");
  $("#home-pin-list").innerHTML = state.homePins.list.map((p) => pinCardHtml(p, true)).join("") ||
    '<li class="muted">맞춘 공간이 생기면 찍는 순서가 여기에 나와요.</li>';
}
$("#home-pin-list").addEventListener("click", (e) => {
  if (e.target.closest("details")) return;
  const li = e.target.closest(".pin-item[data-space]");
  if (li) openPin(li.dataset.space, Number(li.dataset.pin));
});

// ───── 4. 3D ─────
async function show3D() {
  const v = await ensure3D();
  if (!state.pins) computePins();
  v.setPano(state.pano);
  await applyPoints(v);
  v.setRoom(state.room, state.pins);
  v.setOptions({ photo: true, furniture: true, pins: true, ceiling: false });
  v.resetView(true);
  $("#view-pinbar").innerHTML = `<button type="button" data-view="overview" class="is-active">전체 보기</button>` +
    state.pins.pins.map((p) => `<button type="button" data-view="${p.id}">${p.no || p.id}. ${esc(p.label)}</button>`).join("");
  $("#view-caption").textContent = "끌어서 돌려 보고, 핀 버튼을 누르면 그 자리에서 찍힐 모습을 볼 수 있어요.";
}

$("#view-pinbar").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !view3d) return;
  $$("#view-pinbar button").forEach((x) => x.classList.toggle("is-active", x === b));
  if (b.dataset.view === "overview") { view3d.resetView(); $("#view-caption").textContent = "전체 보기"; return; }
  const p = state.pins.pins.find((x) => x.id === Number(b.dataset.view));
  view3d.viewFromPin(p);
  $("#view-caption").textContent = `${p.no || p.id}. ${p.label} — ${p.stand || ""}${p.target ? " · " + p.target : ""}`;
});
$('[data-action="view-points"]').addEventListener("click", (e) => {
  if (!view3d) return;
  const on = view3d.opts.points === false;
  view3d.setOptions({ points: on });
  e.currentTarget.setAttribute("aria-pressed", String(on));
});
$('[data-action="view-reset"]').addEventListener("click", () => {
  if (!view3d) return;
  view3d.resetView();
  $$("#view-pinbar button").forEach((x, i) => x.classList.toggle("is-active", i === 0));
});

// ───── 메뉴 ─────
const menu = $("#menu");
$("#btn-menu").addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
document.addEventListener("click", (e) => { if (!e.target.closest("#menu")) menu.hidden = true; });
menu.addEventListener("click", async (e) => {
  const a = e.target.dataset.action;
  if (!a) return;
  if ((a === "export" || a === "export-room") && !state.room) { toast("저장할 작업이 없어요."); return; }
  if (a === "export") download("banglog-scan.json", JSON.stringify(await exportProject()));
  if (a === "export-room") download("banglog-room.json", JSON.stringify(Object.assign({}, state.room, { pins: state.pins ? state.pins.pins : undefined }), null, 2));
  if (a === "open-pc") {
    const remote = await AI.projectGet();
    if (!remote) toast("PC에 보관된 작업이 없어요.");
    else if (!state.spaces.some((s) => s.room) || confirm("지금 작업을 PC에 보관된 작업으로 바꿀까요?")) {
      try {
        await importProject(remote);
        if (state.userHeight) { $("#user-height").value = state.userHeight; showPhoneHeight(); }
        await openSpace(state.currentSpace);
        resumeScans();
        toast("PC에 보관된 작업을 열었어요.");
      } catch (err) { toast(err.message); }
    }
  }
  if (a === "reset" && confirm("지금 작업을 지우고 처음부터 할까요? (되돌릴 수 없어요)")) {
    await clearSaved();
    location.reload();
  }
  menu.hidden = true;
});
$("#file-project").addEventListener("change", async (e) => {
  const f = e.target.files[0];
  e.target.value = "";
  if (!f) return;
  try {
    await importProject(JSON.parse(await f.text()));
    if (state.userHeight) { $("#user-height").value = state.userHeight; showPhoneHeight(); }
    await openSpace(state.currentSpace);
    toast("작업 파일을 불러왔어요.");
  } catch (err) { toast(err.message); }
  menu.hidden = true;
});

// ───── 상태 변화 → 화면 ─────
on("room", (d) => {
  if (state.step === "edit") {
    pano.draw();
    if (!d.live || d.source !== "plan") plan.render();
    if (!d.live) renderInspector();
    updateSummary();
  }
  updateStepButtons();
  renderSpaceBar();
});
on("spaces", () => { renderSpaceBar(); if (state.step === "capture") renderCaptureMode(); });
on("space", () => {
  renderSpaceBar();
  updateStepButtons();
  if (state.step === "capture") renderCaptureMode();
});
on("select", (sel) => {
  pano.draw();
  plan.render();
  renderInspector();
  if (state.step === "pins") {
    planPins.render();
    $$(".pin-item").forEach((li) => li.classList.toggle("is-selected", sel && sel.kind === "pin" && Number(li.dataset.pin) === sel.index));
    if (sel && sel.kind === "pin") {
      const li = $(`.pin-item[data-pin="${sel.index}"]`);
      if (li) li.scrollIntoView({ block: "nearest", behavior: "smooth" });
      showPinPreview(sel.index);
    }
  }
});
on("pano", () => { $$(".step").forEach((b) => { if (b.dataset.step === "edit") b.disabled = false; }); renderSpaceBar(); });
window.addEventListener("beforeunload", () => { saveNow(); });

// PC 서버가 내준 화면(휴대폰 → 임시 주소)이면 작업을 PC에도 보관하고, 메뉴에 'PC에 보관된 작업 열기'를 보인다
if (AI.servedByServer()) {
  setRemoteSaver(AI.projectPut);
  $$("[data-server-only]").forEach((el) => { el.hidden = false; });
}

loadSamples();
offerResume();
renderCaptureMode();
refreshScanAvailability();

// 개발·테스트용: 콘솔에서 상태를 볼 수 있게 한다(예: BLApp.state.room)
window.BLApp = { state, roomChanged, goStep, pano, plan, openSpace, startHome, resumeScans };
