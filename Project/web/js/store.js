/* Created: 2026-11-27
 * 앱 상태(방 데이터, 파노라마, 핀 결과, 선택)와 되돌리기, 브라우저 저장(IndexedDB).
 * 파노라마는 수 MB라 localStorage 대신 IndexedDB에 Blob으로 둔다. 막혀 있으면 이번 접속 동안만 메모리에 둔다.
 */
const G = window.BLGeom;

const listeners = new Map();
export const state = {
  room: null,          // banglog-room v1
  pano: null,          // HTMLImageElement (등장방형)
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
  emit("room", detail || {});
  scheduleSave();
}

export function select(sel) {
  state.selection = sel;
  emit("select", sel);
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

/** 등장방형인지(가로:세로 ≈ 2:1) 확인하고 상태에 넣는다. */
export async function setPano(blob, source) {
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
  try {
    await idb("readwrite", (st) => st.put({
      room: state.room, panoBlob: state.panoBlob, panoSource: state.panoSource,
      sampleTruth: state.sampleTruth, savedAt: new Date().toISOString()
    }, "current"));
  } catch (e) { /* 저장이 막힌 환경: 이번 접속 동안만 유지 */ }
}

export async function loadSaved() {
  try { return (await idb("readonly", (st) => st.get("current"))) || null; } catch (e) { return null; }
}

export async function clearSaved() {
  try { await idb("readwrite", (st) => st.delete("current")); } catch (e) { /* 무시 */ }
}

// ───── 파일로 내보내기·불러오기 ─────
function blobToDataUrl(blob) {
  return new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsDataURL(blob); });
}

export async function exportProject() {
  return {
    app: "banglog-scan", version: 1, exportedAt: new Date().toISOString(),
    room: state.room, panoSource: state.panoSource,
    pano: state.panoBlob ? await blobToDataUrl(state.panoBlob) : null
  };
}

export async function importProject(data) {
  if (!data || data.app !== "banglog-scan") throw new Error("방로그 스캔 작업 파일이 아닙니다.");
  const errors = G.validateRoom(data.room);
  if (errors.length) throw new Error(errors[0]);
  if (data.pano) {
    const blob = await (await fetch(data.pano)).blob();
    await setPano(blob, data.panoSource || "upload");
  }
  state.room = data.room;
  state.sampleTruth = null;
  clearHistory();
  roomChanged({ imported: true });
}

export function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type || "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
