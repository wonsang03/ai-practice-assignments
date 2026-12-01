/* Created: 2026-11-27 (2026-12-01 공간 여러 개: 방·화장실·베란다…를 따로 찍고 저장)
 * 앱 상태(공간 목록, 지금 공간의 방 데이터·파노라마·핀 결과, 선택)와 되돌리기, 브라우저 저장(IndexedDB).
 * 파노라마는 수 MB라 localStorage 대신 IndexedDB에 Blob으로 둔다. 막혀 있으면 이번 접속 동안만 메모리에 둔다.
 * state.room / pano / panoBlob / panoSource / pins / sampleTruth는 "지금 공간"의 값을 비춘다.
 * 편집기(pano-editor·plan-editor·view3d)는 이 값만 보므로 공간이 생겨도 그대로 쓴다. 공간을 바꿀 때 storeCurrent → syncCurrent.
 */
const G = window.BLGeom, SP = window.BLSpaces;

const listeners = new Map();
export const state = {
  spaces: [],          // [{ id, type, name, room, panoBlob, panoSource, pins, sampleTruth }]
  currentSpace: null,
  userHeight: null,    // cm (작업 파일에 함께 저장)
  room: null,          // 지금 공간의 banglog-room v1
  pano: null,          // 지금 공간의 HTMLImageElement (등장방형)
  panoBlob: null,
  panoSource: null,    // "capture" | "upload" | "sample"
  sampleTruth: null,   // 예시 방의 정답(정확도 비교용)
  pins: null,          // computePins 결과
  selection: null,     // { kind: "corner"|"furniture"|"opening"|"pin", index }
  step: "capture"
};

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event).delete(fn);
}

export function emit(event, detail) {
  (listeners.get(event) || []).forEach((fn) => fn(detail));
}

// ───── 되돌리기 ─────
const history = [];
const HISTORY_LIMIT = 60;

/** 방을 바꾸기 직전에 부른다(끌기 시작, 버튼 동작 전). */
export function checkpoint() {
  if (!state.room) return;
  history.push(JSON.stringify(state.room));
  if (history.length > HISTORY_LIMIT) history.shift();
}

export function undo() {
  if (!history.length) return false;
  state.room = JSON.parse(history.pop());
  state.selection = null;
  roomChanged({ fromUndo: true });
  return true;
}

export function clearHistory() { history.length = 0; }

/** 방이 바뀌었음을 알린다. 핀 결과는 더 이상 맞지 않으므로 지운다. */
export function roomChanged(detail) {
  state.pins = null;
  storeCurrent();
  emit("room", detail || {});
  scheduleSave();
}

export function select(sel) {
  state.selection = sel;
  emit("select", sel);
}

// ───── 공간 ─────
export function currentSpace() {
  return state.spaces.find((s) => s.id === state.currentSpace) || null;
}

export function spaceById(id) {
  return state.spaces.find((s) => s.id === id) || null;
}

/** state의 지금 공간 값 → 공간 목록. */
function storeCurrent() {
  const s = currentSpace();
  if (!s) return;
  s.room = state.room;
  s.panoBlob = state.panoBlob;
  s.panoSource = state.panoSource;
  s.sampleTruth = state.sampleTruth;
  s.pins = state.pins;
}

/** 공간이 하나도 없으면(예전 흐름·불러오기 실패) 방 하나짜리 집을 만든다. */
function ensureSpaces() {
  if (state.spaces.length) return;
  setSpaces(SP.makeSpaces({ room: 1 }).map(blankSpace));
  state.currentSpace = state.spaces[0].id;
}

function blankSpace(s) {
  return { id: s.id, type: s.type, name: s.name, room: s.room || null, panoBlob: s.panoBlob || null, panoSource: s.panoSource || null, pins: null, sampleTruth: s.sampleTruth || null };
}

/** 공간 목록을 통째로 바꾼다(처음 화면의 '시작', 불러오기). 지금 공간은 비워 두므로 뒤이어 switchSpace를 부른다. */
export function setSpaces(spaces) {
  if (state.pano && state.pano.src.startsWith("blob:")) URL.revokeObjectURL(state.pano.src);
  state.spaces = spaces.map(blankSpace);
  state.currentSpace = null;
  Object.assign(state, { room: null, pano: null, panoBlob: null, panoSource: null, sampleTruth: null, pins: null, selection: null });
  clearHistory();
  emit("spaces", {});
  scheduleSave();
}

/** 다른 공간으로 옮긴다. 되돌리기 기록과 선택은 공간마다 따로라 비운다. */
export async function switchSpace(id) {
  const target = spaceById(id);
  if (!target) return;
  storeCurrent();
  if (state.pano && state.pano.src.startsWith("blob:")) URL.revokeObjectURL(state.pano.src);
  let img = null;
  if (target.panoBlob) {
    try { img = await loadImage(URL.createObjectURL(target.panoBlob)); } catch (e) { img = null; }
  }
  state.currentSpace = id;
  Object.assign(state, {
    room: target.room, pano: img, panoBlob: img ? target.panoBlob : null, panoSource: img ? target.panoSource : null,
    sampleTruth: target.sampleTruth || null, pins: target.pins || null, selection: null
  });
  clearHistory();
  emit("space", { id });
  scheduleSave();
}

export function addSpace(type) {
  const T = SP.SPACE_TYPES[type] || SP.SPACE_TYPES.other;
  const same = state.spaces.filter((s) => s.type === type);
  let n = 1;
  state.spaces.forEach((s) => { const k = parseInt(String(s.id).replace(/\D/g, ""), 10); if (k >= n) n = k + 1; });
  // 같은 종류가 이미 있으면 번호를 붙인다(하나뿐이던 "방"은 "방 1"로)
  if (same.length === 1 && same[0].name === T.label) same[0].name = T.label + " 1";
  const s = blankSpace({ id: "s" + n, type: SP.SPACE_TYPES[type] ? type : "other", name: T.label + (same.length ? " " + (same.length + 1) : "") });
  state.spaces.push(s);
  emit("spaces", {});
  scheduleSave();
  return s;
}

/** 공간을 지운다. 다른 공간의 문·창이 이 공간을 가리키면 그 연결도 지운다(배치도가 없는 공간을 찾지 않게). */
export async function removeSpace(id) {
  const i = state.spaces.findIndex((s) => s.id === id);
  if (i < 0 || state.spaces.length <= 1) return false;
  const wasCurrent = state.currentSpace === id;
  if (!wasCurrent) storeCurrent();
  const gone = state.spaces.splice(i, 1)[0];
  // 같은 종류가 하나만 남으면 번호를 뗀다("방 1" → "방")
  const T = SP.SPACE_TYPES[gone.type] || SP.SPACE_TYPES.other, left = state.spaces.filter((s) => s.type === gone.type);
  if (left.length === 1 && left[0].name === T.label + " 1") left[0].name = T.label;
  state.spaces.forEach((s) => {
    if (s.room) s.room.openings.forEach((o) => { if (o.to === id) delete o.to; });
  });
  if (wasCurrent) {
    state.currentSpace = null;
    await switchSpace(state.spaces[Math.min(i, state.spaces.length - 1)].id);
  }
  emit("spaces", {});
  scheduleSave();
  return true;
}

export function renameSpace(id, name) {
  const s = spaceById(id);
  if (!s) return;
  s.name = String(name || "").trim().slice(0, 20) || (SP.SPACE_TYPES[s.type] || SP.SPACE_TYPES.other).label;
  emit("spaces", {});
  scheduleSave();
}

/** 공간마다 상태(empty / fitting / done). 지금 공간은 state 값으로 본다. */
export function statusOf(space) {
  if (space.id === state.currentSpace) return SP.spaceStatus({ room: state.room }, !!state.pano);
  return SP.spaceStatus(space, !!space.panoBlob);
}

// ───── 파노라마 ─────
export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("사진을 열 수 없습니다. JPG·PNG 파일인지 확인해 주세요."));
    img.src = src;
  });
}

/** 등장방형인지(가로:세로 ≈ 2:1) 확인하고 지금 공간에 넣는다. */
export async function setPano(blob, source) {
  ensureSpaces();
  if (!state.currentSpace) state.currentSpace = state.spaces[0].id;
  const url = URL.createObjectURL(blob);
  const img = await loadImage(url);
  const ratio = img.naturalWidth / img.naturalHeight;
  if (ratio < 1.8 || ratio > 2.2) {
    URL.revokeObjectURL(url);
    throw new Error(`가로:세로가 2:1인 360° 파노라마가 필요해요(이 사진은 ${ratio.toFixed(2)}:1). 휴대폰 '파노라마' 모드 사진은 위아래가 잘려 있어 쓸 수 없어요.`);
  }
  if (state.pano && state.pano.src.startsWith("blob:")) URL.revokeObjectURL(state.pano.src);
  state.pano = img;
  state.panoBlob = blob;
  state.panoSource = source;
  storeCurrent();
  emit("pano", { source });
  scheduleSave();
  return img;
}

// ───── IndexedDB 저장 ─────
const DB_NAME = "banglog-scan";
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore("work");
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      } catch (e) { reject(e); }
    });
  }
  return dbPromise;
}

async function idb(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("work", mode), st = tx.objectStore("work");
    const req = fn(st);
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
  });
}

let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}

export async function saveNow() {
  storeCurrent();
  if (!state.spaces.length) return;
  try {
    await idb("readwrite", (st) => st.put({
      version: 2, currentSpace: state.currentSpace, userHeight: state.userHeight,
      spaces: state.spaces.map((s) => ({ id: s.id, type: s.type, name: s.name, room: s.room, panoBlob: s.panoBlob, panoSource: s.panoSource, sampleTruth: s.sampleTruth })),
      savedAt: new Date().toISOString()
    }, "current"));
  } catch (e) { /* 저장이 막힌 환경: 이번 접속 동안만 유지 */ }
}

/** 저장된 작업. 2026-11-30 이전(방 하나: { room, panoBlob })이면 방 하나짜리 집으로 바꿔 돌려준다. */
export async function loadSaved() {
  let saved = null;
  try { saved = (await idb("readonly", (st) => st.get("current"))) || null; } catch (e) { return null; }
  if (!saved) return null;
  if (!Array.isArray(saved.spaces)) {
    if (!saved.room) return null;
    saved = {
      version: 2, currentSpace: "s1", userHeight: null, savedAt: saved.savedAt,
      spaces: [{ id: "s1", type: "room", name: SP.SPACE_TYPES.room.label, room: saved.room, panoBlob: saved.panoBlob || null, panoSource: saved.panoSource || null, sampleTruth: saved.sampleTruth || null }]
    };
  }
  return saved.spaces.length ? saved : null;
}

/** loadSaved()의 결과로 이어서 한다. */
export async function restoreSaved(saved) {
  setSpaces(saved.spaces);
  if (saved.userHeight) state.userHeight = saved.userHeight;
  await switchSpace(saved.spaces.some((s) => s.id === saved.currentSpace) ? saved.currentSpace : saved.spaces[0].id);
}

export async function clearSaved() {
  try { await idb("readwrite", (st) => st.delete("current")); } catch (e) { /* 무시 */ }
}

// ───── 파일로 내보내기·불러오기 ─────
function blobToDataUrl(blob) {
  return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
}

export async function exportProject() {
  storeCurrent();
  const spaces = [];
  for (const s of state.spaces) {
    spaces.push({ id: s.id, type: s.type, name: s.name, room: s.room, panoSource: s.panoSource, pano: s.panoBlob ? await blobToDataUrl(s.panoBlob) : null });
  }
  return { app: "banglog-scan", version: 2, exportedAt: new Date().toISOString(), userHeight: state.userHeight, spaces, currentSpace: state.currentSpace };
}

/** 작업 파일(v1·v2)을 연다. 사진 경로가 data: 가 아니면(예시 집) base 기준 상대 경로로 받아 온다. */
export async function importProject(data, base) {
  const v2 = SP.migrateProject(data);
  const spaces = [];
  for (const s of v2.spaces) {
    let blob = null;
    if (s.pano) {
      const url = s.pano.startsWith("data:") || !base ? s.pano : new URL(s.pano, base).href;
      blob = await (await fetch(url)).blob();
    }
    spaces.push({ id: s.id, type: s.type, name: s.name, room: s.room, panoBlob: blob, panoSource: blob ? (s.panoSource || "upload") : null });
  }
  setSpaces(spaces);
  if (v2.userHeight) state.userHeight = v2.userHeight;
  await switchSpace(v2.currentSpace);
  emit("room", { imported: true });
}

export function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
