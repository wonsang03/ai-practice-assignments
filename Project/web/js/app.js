/* Created: 2026-11-27
 * 방로그 스캔 화면 흐름: 1 촬영 → 2 방 맞추기 → 3 촬영 핀 → 4 3D.
 */
import { state, on, emit, checkpoint, undo, roomChanged, select, setPano, loadSaved, clearSaved, clearHistory, exportProject, importProject, download, saveNow } from "./store.js";
import { PanoEditor } from "./pano-editor.js";
import { PlanEditor } from "./plan-editor.js";
import * as AI from "./ai.js";
import { openCapture } from "./capture.js";

const G = window.BLGeom, P = window.BLPins;
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const pano = new PanoEditor($("#pano"));
const plan = new PlanEditor($("#plan"), { mode: "edit" });
const planPins = new PlanEditor($("#plan-pins"), { mode: "pins" });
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

function camHeight() {
  const v = parseFloat($("#cam-height").value);
  return v > 0.4 && v < 2.3 ? v : 1.4;
}

function goStep(step) {
  if (step !== "capture" && !state.room) return;
  state.step = step;
  $$(".panel").forEach((p) => { p.hidden = p.dataset.panel !== step; });
  $$(".step").forEach((b) => b.classList.toggle("is-active", b.dataset.step === step));
  window.scrollTo({ top: 0, behavior: "smooth" });
  if (step === "edit") { pano.resize(); plan.render(); renderInspector(); updateSummary(); }
  if (step === "pins") { if (!state.pins) computePins(); else renderPins(); }
  if (step === "view") show3D();
}

function updateStepButtons() {
  const has = !!state.room;
  $$(".step").forEach((b) => {
    if (b.dataset.step === "capture") return;
    b.disabled = !has || (b.dataset.step !== "edit" && G.validateRoom(state.room).length > 0);
  });
}

$$(".step").forEach((b) => b.addEventListener("click", () => goStep(b.dataset.step)));

// ───── 1. 촬영·불러오기 ─────
async function startWithPano(blob, source, truth) {
  try {
    await setPano(blob, source);
  } catch (e) { toast(e.message); return; }
  const room = G.defaultRoom(truth ? truth.camera.height : camHeight());
  if (truth) $("#cam-height").value = truth.camera.height.toFixed(2);
  room.pano = { width: state.pano.naturalWidth, height: state.pano.naturalHeight, source };
  state.room = room;
  state.sampleTruth = truth || null;
  state.selection = null;
  clearHistory();
  roomChanged({ fresh: true });
  goStep("edit");
  pano.resetView();
  const h = await AI.health();
  setAiAvailability(h);
  setStatus(h.ok && h.layout
    ? "AI 서버가 연결되어 있어요. 'AI 모서리 찾기'를 누르거나, 주황 점을 직접 끌어 방 모서리를 맞춰 주세요."
    : "기본 사각형을 놓아 두었어요. 주황 점을 사진 속 바닥 모서리에 맞춰 끌어 주세요(모서리가 더 있으면 '모서리 추가').");
}

$("#file-pano").addEventListener("change", (e) => {
  const f = e.target.files[0];
  if (f) startWithPano(f, "upload");
  e.target.value = "";
});

$('[data-action="capture"]').addEventListener("click", () => {
  openCapture({
    onDone: async (blob) => { await startWithPano(blob, "capture"); },
    onToast: toast
  });
});

async function loadSamples() {
  const list = $("#sample-list");
  try {
    const res = await fetch("samples/index.json", { cache: "no-cache" });
    if (!res.ok) throw new Error();
    const idx = await res.json();
    const items = Array.isArray(idx) ? idx : idx.samples || [];
    list.innerHTML = items.map((s) => `<button type="button" class="sample-btn" data-sample="${esc(s.name || s.id)}"><img src="samples/${esc(s.image || (s.name || s.id) + ".jpg")}" alt="" loading="lazy"><span>${esc(s.title || s.name)}</span></button>`).join("") || '<span class="muted">예시가 없어요.</span>';
    $$(".sample-btn", list).forEach((b) => b.addEventListener("click", async () => {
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
  if (!saved || !saved.room || !saved.panoBlob) return;
  const el = $("#resume");
  el.hidden = false;
  el.innerHTML = `지난 작업이 있어요 (${new Date(saved.savedAt).toLocaleString("ko-KR")}). <button type="button" class="btn small" id="btn-resume">이어서 하기</button>`;
  $("#btn-resume").addEventListener("click", async () => {
    try {
      await setPano(saved.panoBlob, saved.panoSource || "upload");
      state.room = saved.room;
      state.sampleTruth = saved.sampleTruth || null;
      $("#cam-height").value = state.room.camera.height.toFixed(2);
      clearHistory();
      roomChanged({ resumed: true });
      goStep("edit");
      pano.resetView();
      setAiAvailability(await AI.health());
    } catch (e) { toast(e.message); }
  });
}

// ───── 2. 방 맞추기 ─────
function setStatus(msg, kind) {
  const s = $("#ai-status");
  s.textContent = msg || "";
  s.className = "status" + (kind ? " is-" + kind : "");
}

function setAiAvailability(h) {
  const layout = $('[data-action="ai-layout"]'), furn = $('[data-action="ai-furniture"]');
  layout.disabled = !(h && h.ok && h.layout);
  furn.disabled = !(h && h.ok && h.furniture);
  const why = h && h.ok ? "" : ` (AI 서버 꺼짐: ${AI.serverUrl()})`;
  layout.title = layout.disabled ? "AI 서버가 연결되지 않았어요" + why : "HorizonNet이 방 모서리를 찾아요";
  furn.title = furn.disabled ? (h && h.ok ? "서버에 BAZE API 키가 없어요" : "AI 서버가 연결되지 않았어요" + why) : "BAZE 비전 모델이 가구·문·창 방향을 찾아요";
}

$('[data-action="ai-layout"]').addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  setStatus("AI가 방 모서리를 찾는 중이에요… (서버를 켜고 처음 한 번은 모델을 불러오느라 20초쯤, 그다음부터는 1~2초)");
  try {
    const r = await AI.estimateLayout(state.pano, state.room.camera.height);
    checkpoint();
    const room = state.room;
    room.corners = r.corners;
    if (r.ceilingHeight) room.ceilingHeight = r.ceilingHeight;
    // 모서리 수가 바뀌면 문·창의 벽 번호가 맞지 않으므로 지운다
    if (room.openings.length) { room.openings = []; toast("방 모양이 바뀌어 문·창 표시를 지웠어요. 다시 찾거나 추가해 주세요."); }
    roomChanged({ source: "ai" });
    pano.draw();
    setStatus(`AI가 모서리 ${r.corners.length}개를 찾았어요(${r.ms ? Math.round(r.ms) + "ms" : ""}). 사진과 어긋난 점은 끌어서 고쳐 주세요.`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally { btn.disabled = false; }
});

$('[data-action="ai-furniture"]').addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  setStatus("AI가 가구·문·창을 찾는 중이에요… (10~30초)");
  try {
    const r = await AI.estimateFurniture(state.pano, state.room);
    checkpoint();
    state.room.furniture = state.room.furniture.concat(r.furniture);
    state.room.openings = state.room.openings.concat(r.openings);
    roomChanged({ source: "ai" });
    pano.draw();
    setStatus(`가구 ${r.furniture.length}개, 문·창 ${r.openings.length}개를 놓았어요. AI는 방향만 알려 주니 도면에서 위치·크기를 사진에 맞게 고쳐 주세요.`, "ok");
  } catch (err) {
    setStatus(err.message, "error");
  } finally { btn.disabled = false; }
});

const addCornerBtn = $('[data-action="add-corner"]');
addCornerBtn.addEventListener("click", () => {
  pano.addMode = !pano.addMode;
  addCornerBtn.setAttribute("aria-pressed", String(pano.addMode));
  $("#pano").classList.toggle("is-adding", pano.addMode);
  if (pano.addMode) toast("사진에서 바닥과 벽이 만나는 모서리를 눌러 주세요.");
});

// 가구·문·창 추가 메뉴
const addMenu = $("#add-menu");
addMenu.innerHTML = Object.entries(G.FURNITURE_TYPES).map(([k, t]) => `<button type="button" data-add="${k}">${t.label}</button>`).join("") +
  '<hr><button type="button" data-add="door">문</button><button type="button" data-add="window">창</button>';
$('[data-action="toggle-add-menu"]').addEventListener("click", () => { addMenu.hidden = !addMenu.hidden; });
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
    room.corners.splice(sel.index, 1);
    room.openings = room.openings.filter((o) => o.wall !== sel.index).map((o) => Object.assign(o, { wall: o.wall > sel.index ? o.wall - 1 : o.wall }));
  } else if (sel.kind === "furniture") room.furniture.splice(sel.index, 1);
  else if (sel.kind === "opening") room.openings.splice(sel.index, 1);
  select(null);
  roomChanged({ source: "delete" });
}

// 속성 패널
function renderInspector() {
  const el = $("#inspector"), sel = state.selection, room = state.room;
  if (!room) { el.innerHTML = ""; return; }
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
    el.innerHTML = `<h3>모서리 ${sel.index + 1}</h3><p class="muted">촬영 위치에서 ${Math.hypot(c[0], c[1]).toFixed(2)} m · (${c[0].toFixed(2)}, ${c[1].toFixed(2)})</p>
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
      ${f.ai ? '<p class="tiny">AI가 방향을 보고 놓은 가구예요. 사진과 맞는지 확인해 주세요.</p>' : ""}`;
  } else if (sel.kind === "opening") {
    const o = room.openings[sel.index];
    if (!o) { el.innerHTML = ""; return; }
    el.innerHTML = `<h3>${o.type === "door" ? "문" : "창"}</h3>
      <div class="row"><span>종류</span><select data-o="type"><option value="door"${o.type === "door" ? " selected" : ""}>문</option><option value="window"${o.type === "window" ? " selected" : ""}>창</option></select></div>
      <div class="row"><span>폭 (m)</span><input data-o="width" type="number" step="0.05" min="0.3" value="${o.width.toFixed(2)}"></div>
      <div class="row"><span>높이 (m)</span><input data-o="height" type="number" step="0.05" min="0.3" value="${(o.height || 0).toFixed(2)}"></div>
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
  $("#cam-height").value = v.toFixed(2);
});
bindDim($("#ceil-height"), () => state.room.ceilingHeight || 2.4, (v) => { state.room.ceilingHeight = Math.max(1.8, Math.min(4, v)); });

function updateSummary() {
  const room = state.room;
  if (!room) return;
  const errs = room.corners.length >= 3 ? G.validateRoom(room) : ["모서리가 3개 이상 필요합니다."];
  $("#room-errors").textContent = errs.join(" ");
  let txt = `넓이 ${G.area(room.corners).toFixed(1)}㎡ · 모서리 ${room.corners.length}개 · 둘레 ${G.perimeter(room.corners).toFixed(1)} m`;
  if (state.sampleTruth) {
    const t = state.sampleTruth;
    const err = t.corners.map((c) => Math.min(...room.corners.map((d) => G.dist(c, d))));
    const mean = err.reduce((a, b) => a + b, 0) / err.length;
    const areaErr = Math.abs(G.area(room.corners) - G.area(t.corners)) / G.area(t.corners) * 100;
    txt += ` · 정답과 비교: 모서리 평균 ${Math.round(mean * 100)} cm 차이, 넓이 ${areaErr.toFixed(1)}% 차이`;
  }
  $("#room-summary").textContent = txt;
  updateStepButtons();
}

$('[data-action="go-pins"]').addEventListener("click", () => {
  const errs = G.validateRoom(state.room);
  if (errs.length) { toast(errs[0]); return; }
  goStep("pins");
});

// ───── 3. 촬영 핀 ─────
function computePins() {
  const t0 = performance.now();
  state.pins = P.computePins(state.room, { hfov: Number($("#opt-fov").value), maxCoveragePins: Number($("#opt-max").value) });
  state.pins.ms = performance.now() - t0;
  renderPins();
}

function renderPins() {
  const res = state.pins;
  if (!res) return;
  const cov = res.coverage, pct = (x) => Math.round(x * 100) + "%";
  $("#pin-count").textContent = `${res.pins.length}곳`;
  $("#coverage").innerHTML = [
    ["벽", cov.wall], ["바닥", cov.floor], ["가구 앞면", cov.furniture]
  ].map(([n, v]) => `<div class="cov"><b>${pct(v)}</b><span>${n}이 담겨요</span><i style="--p:${pct(v)}"></i></div>`).join("") +
    `<div class="cov"><b>${res.pins.filter((p) => p.kind === "coverage").length} + ${res.pins.filter((p) => p.kind !== "coverage").length}</b><span>방 전체 핀 + 놓치기 쉬운 곳</span></div>`;
  const kindName = { coverage: "방 전체", door: "놓치기 쉬움", closet: "놓치기 쉬움", window: "놓치기 쉬움", ceiling: "놓치기 쉬움" };
  $("#pin-list").innerHTML = res.pins.map((p) => `
    <li class="pin-item${p.kind !== "coverage" ? " special" : ""}" data-pin="${p.id}">
      <span class="pin-item__num">${p.id}</span>
      <div><h4>${esc(p.label)}<span class="tag">${kindName[p.kind]}</span></h4>
        <p>${esc(p.reason)}</p>
        <p>바라보는 방향 ${Math.round((((p.yaw * 180) / Math.PI) + 360) % 360)}° · 기울기 ${Math.round((p.pitch * 180) / Math.PI)}°</p></div>
      <canvas hidden aria-label="${p.id}번 핀에서 찍힐 모습"></canvas>
    </li>`).join("");
  planPins.render();
}

$("#pin-list").addEventListener("click", (e) => {
  const li = e.target.closest(".pin-item");
  if (li) select({ kind: "pin", index: Number(li.dataset.pin) });
});
$('[data-action="recompute"]').addEventListener("click", computePins);
$("#opt-fov").addEventListener("change", computePins);
$("#opt-max").addEventListener("change", computePins);
$("#show-samples").addEventListener("change", (e) => { planPins.opts.showSamples = e.target.checked; planPins.render(); });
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
    v.setRoom(state.room, state.pins);
    const canvas = $("canvas", li);
    v.renderPinPreview(p, canvas);
    canvas.hidden = false;
  } catch (e) { /* 3D 없이도 목록은 쓸 수 있다 */ }
}

// ───── 4. 3D ─────
async function show3D() {
  const v = await ensure3D();
  if (!state.pins) state.pins = P.computePins(state.room);
  v.setPano(state.pano);
  v.setRoom(state.room, state.pins);
  v.setOptions({ photo: $("#v-photo").checked, furniture: $("#v-furniture").checked, pins: $("#v-pins").checked, ceiling: $("#v-ceiling").checked });
  v.resetView(true);
  $("#view-pinbar").innerHTML = `<button type="button" data-view="overview" class="is-active">전체 보기</button>` +
    state.pins.pins.map((p) => `<button type="button" data-view="${p.id}">${p.id}. ${esc(p.label)}</button>`).join("");
  $("#view-caption").textContent = "끌어서 돌려 보고, 핀 버튼을 누르면 그 자리에서 찍힐 모습을 볼 수 있어요.";
}

$("#view-pinbar").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || !view3d) return;
  $$("#view-pinbar button").forEach((x) => x.classList.toggle("is-active", x === b));
  if (b.dataset.view === "overview") { view3d.resetView(); $("#view-caption").textContent = "전체 보기"; return; }
  const p = state.pins.pins.find((x) => x.id === Number(b.dataset.view));
  view3d.viewFromPin(p);
  $("#view-caption").textContent = `${p.id}. ${p.label} — ${p.reason}`;
});
["v-photo", "v-furniture", "v-pins", "v-ceiling"].forEach((id) => $("#" + id).addEventListener("change", () => {
  if (view3d) view3d.setOptions({ photo: $("#v-photo").checked, furniture: $("#v-furniture").checked, pins: $("#v-pins").checked, ceiling: $("#v-ceiling").checked });
}));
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
    $("#cam-height").value = state.room.camera.height.toFixed(2);
    goStep("edit");
    pano.resetView();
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
on("pano", () => { $$(".step").forEach((b) => { if (b.dataset.step === "edit") b.disabled = false; }); });
window.addEventListener("beforeunload", () => { saveNow(); });

loadSamples();
offerResume();

// 개발·테스트용: 콘솔에서 상태를 볼 수 있게 한다(예: BLApp.state.room)
window.BLApp = { state, roomChanged, goStep, pano, plan };
