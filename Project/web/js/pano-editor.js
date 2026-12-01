/* Created: 2026-11-27
 * 파노라마 위에서 방을 맞추는 편집기.
 * 방 데이터(미터)가 원본이고, 파노라마의 선·점은 매번 그 데이터를 투영해서 그린다(geometry.js).
 * 주황 점 = 바닥 모서리(끌면 그 방향·거리로 모서리가 옮겨짐), 네모 = 천장 모서리(끌면 천장 높이가 바뀜).
 * 파노라마 좌우 끝은 이어져 있으므로 모든 그림을 한 바퀴(1.0) 밀어 한 번 더 그린다.
 */
import { state, checkpoint, roomChanged, select, emit } from "./store.js";

const G = window.BLGeom;
const COLORS = {
  floor: "#f26b1d", ceil: "rgba(255,255,255,0.9)", vert: "rgba(255,255,255,0.55)", shadow: "rgba(0,0,0,0.55)",
  door: "#e0a463", window: "#6aa8f0", furn: "rgba(255,255,255,0.85)", furnSel: "#f26b1d"
};

export class PanoEditor {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.zoom = 1;
    this.ou = 0;      // 화면 왼쪽 끝의 u
    this.ov = 0;      // 화면 위쪽 끝의 v
    this.addMode = false;
    this.drag = null;
    this.pointers = new Map();
    this.hover = null;
    this.raf = 0;
    this.bind();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  // ───── 크기와 좌표 ─────
  resize() {
    const w = this.canvas.clientWidth || 600;
    const h = Math.min(w / 2, Math.max(220, window.innerHeight * 0.58));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.cssW = w;
    this.cssH = h;
    this.canvas.style.height = h + "px";
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.clampView();
    this.draw();
  }

  get sx() { return this.cssW * this.zoom; }
  get sy() { return this.sx / 2; }

  clampView() {
    this.ou = G.wrapU(this.ou);
    const maxOv = Math.max(0, 1 - this.cssH / this.sy);
    this.ov = Math.max(0, Math.min(maxOv, this.ov));
  }

  /** 처음 열 때: 바닥 모서리가 잘 보이도록 지평선 약간 아래를 가운데로. */
  resetView() {
    this.zoom = 1;
    this.ou = 0;
    const maxOv = Math.max(0, 1 - this.cssH / this.sy);
    this.ov = Math.min(maxOv, Math.max(0, 0.56 - (this.cssH / this.sy) / 2));
    this.draw();
  }

  setZoom(z, anchorX) {
    const ax = anchorX === undefined ? this.cssW / 2 : anchorX;
    const uAt = this.ou + ax / this.sx, vMid = this.ov + (this.cssH / 2) / this.sy;
    this.zoom = Math.max(1, Math.min(4, z));
    this.ou = uAt - ax / this.sx;
    this.ov = vMid - (this.cssH / 2) / this.sy;
    this.clampView();
    this.draw();
  }

  /** u,v → 화면 x(한 바퀴 밀기 전), y */
  rawX(u) { let d = u - this.ou; d -= Math.floor(d); return d * this.sx; }
  toY(v) { return (v - this.ov) * this.sy; }
  fromScreen(x, y) { return { u: G.wrapU(this.ou + x / this.sx), v: this.ov + y / this.sy }; }

  // ───── 그리기 ─────
  draw() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.drawNow());
  }

  drawNow() {
    const ctx = this.ctx, W = this.cssW, H = this.cssH;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, W, H);
    if (state.pano) {
      // u=0(사진 왼쪽 끝)이 화면의 -ou·sx에 오고, 오른쪽에 한 장을 더 이어 붙인다
      const x0 = -this.ou * this.sx;
      for (const shift of [0, this.sx]) {
        const x = x0 + shift;
        if (x > W || x + this.sx < 0) continue;
        ctx.drawImage(state.pano, x, this.toY(0), this.sx, this.sy);
      }
    }
    const room = state.room;
    if (!room || room.corners.length < 3) return;
    const h = room.camera.height, ceil = room.ceilingHeight || 2.4;

    // 가구(먼저 그려서 벽선이 위에 오게)
    room.furniture.forEach((f, i) => {
      const sel = state.selection && state.selection.kind === "furniture" && state.selection.index === i;
      G.furnitureEdges(f).forEach((e) => this.strokeCurve(G.segmentCurve(e[0], e[1], h, 14), sel ? COLORS.furnSel : COLORS.furn, sel ? 2.4 : 1.4));
      const top = G.uvFromPoint(f.x, f.y, G.furnitureZ(f) + f.h + 0.05, h);
      this.label(top.u, top.v, f.label || (G.FURNITURE_TYPES[f.type] || {}).label || "가구", sel);
    });

    // 문·창
    room.openings.forEach((op, i) => {
      const ends = G.openingEnds(room, op), z0 = op.type === "window" ? (op.sill || 0.9) : 0, z1 = z0 + (op.height || (op.type === "door" ? 2.05 : 1.2));
      const color = op.type === "door" ? COLORS.door : COLORS.window;
      const sel = state.selection && state.selection.kind === "opening" && state.selection.index === i;
      const a0 = [ends[0][0], ends[0][1], z0], a1 = [ends[1][0], ends[1][1], z0], b0 = [ends[0][0], ends[0][1], z1], b1 = [ends[1][0], ends[1][1], z1];
      [[a0, a1], [b0, b1], [a0, b0], [a1, b1]].forEach((s) => this.strokeCurve(G.segmentCurve(s[0], s[1], h, 12), color, sel ? 3 : 2));
    });

    // 벽 경계선
    for (let i = 0; i < room.corners.length; i++) {
      this.strokeCurve(G.wallCurve(room, i, 0, 40), COLORS.floor, 2.4, true);
      this.strokeCurve(G.wallCurve(room, i, ceil, 40), COLORS.ceil, 1.6, true);
    }
    // 모서리 세로선과 점
    room.corners.forEach((c, i) => {
      const f = G.uvFromPoint(c[0], c[1], 0, h), t = G.uvFromPoint(c[0], c[1], ceil, h);
      this.forShifts(f.u, (x) => {
        const yf = this.toY(f.v), yt = this.toY(t.v);
        this.line(x, yt, x, yf, COLORS.vert, 1.2);
        const sel = state.selection && state.selection.kind === "corner" && state.selection.index === i;
        this.handleCircle(x, yf, sel || (this.hover && this.hover.kind === "floor" && this.hover.index === i));
        this.handleSquare(x, yt, this.hover && this.hover.kind === "ceil" && this.hover.index === i);
      });
    });
  }

  forShifts(u, fn) {
    const x = this.rawX(u);
    for (const s of [0, -this.sx, this.sx]) {
      const xx = x + s;
      if (xx >= -20 && xx <= this.cssW + 20) fn(xx);
    }
  }

  strokeCurve(pts, color, width, withShadow) {
    const ctx = this.ctx;
    // 끊긴 곳(break)마다 조각을 나누고, 조각마다 한 바퀴 밀어 다시 그린다
    const pieces = [[]];
    pts.forEach((p) => { if (p.break) pieces.push([]); else pieces[pieces.length - 1].push(p); });
    pieces.forEach((piece) => {
      if (piece.length < 2) return;
      const base = piece.map((p) => [(p.u - this.ou) * this.sx, this.toY(p.v)]);
      for (const s of [-this.sx, 0, this.sx]) {
        const xs = base.map((b) => b[0] + s);
        if (Math.max(...xs) < -10 || Math.min(...xs) > this.cssW + 10) continue;
        const pass = (c, w) => {
          ctx.beginPath();
          base.forEach((b, k) => (k ? ctx.lineTo(b[0] + s, b[1]) : ctx.moveTo(b[0] + s, b[1])));
          ctx.strokeStyle = c;
          ctx.lineWidth = w;
          ctx.stroke();
        };
        if (withShadow) pass(COLORS.shadow, width + 2.5);
        pass(color, width);
      }
    });
  }

  line(x0, y0, x1, y1, color, w) {
    const ctx = this.ctx;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1);
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.stroke();
  }

  handleCircle(x, y, active) {
    const ctx = this.ctx;
    ctx.beginPath(); ctx.arc(x, y, active ? 9 : 7, 0, Math.PI * 2);
    ctx.fillStyle = active ? "#fff" : COLORS.floor; ctx.fill();
    ctx.lineWidth = 2.5; ctx.strokeStyle = active ? COLORS.floor : "#fff"; ctx.stroke();
  }

  handleSquare(x, y, active) {
    const ctx = this.ctx, s = active ? 8 : 6;
    ctx.fillStyle = active ? COLORS.floor : "rgba(255,255,255,0.95)";
    ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.lineWidth = 1.5;
    ctx.fillRect(x - s, y - s, s * 2, s * 2); ctx.strokeRect(x - s, y - s, s * 2, s * 2);
  }

  label(u, v, text, sel) {
    this.forShifts(u, (x) => {
      const ctx = this.ctx, y = this.toY(v) - 6;
      ctx.font = "600 12px Pretendard Variable, Pretendard, sans-serif";
      const w = ctx.measureText(text).width + 12;
      ctx.fillStyle = sel ? COLORS.furnSel : "rgba(0,0,0,0.6)";
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - 18, w, 20, 6); ctx.fill();
      ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(text, x, y - 8);
    });
  }

  // ───── 맞히기(hit test) ─────
  hitTest(x, y) {
    const room = state.room;
    if (!room) return null;
    const h = room.camera.height, ceil = room.ceilingHeight || 2.4, r = 16;
    let best = null;
    room.corners.forEach((c, i) => {
      const f = G.uvFromPoint(c[0], c[1], 0, h), t = G.uvFromPoint(c[0], c[1], ceil, h);
      this.forShifts(f.u, (xx) => {
        const df = Math.hypot(xx - x, this.toY(f.v) - y), dt = Math.hypot(xx - x, this.toY(t.v) - y);
        if (df < r && (!best || df < best.d)) best = { kind: "floor", index: i, d: df };
        if (dt < r && (!best || dt < best.d)) best = { kind: "ceil", index: i, d: dt };
      });
    });
    return best;
  }

  // ───── 입력 ─────
  bind() {
    const c = this.canvas;
    const pos = (e) => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };

    c.addEventListener("pointerdown", (e) => {
      c.setPointerCapture(e.pointerId);
      const p = pos(e);
      this.pointers.set(e.pointerId, p);
      if (this.pointers.size === 2) { this.startPinch(); return; }
      const hit = this.hitTest(p[0], p[1]);
      if (hit) {
        checkpoint();
        this.drag = { type: hit.kind, index: hit.index };
        select({ kind: "corner", index: hit.index });
        c.classList.add("is-dragging");
      } else if (this.addMode) {
        this.addCornerAt(p[0], p[1]);
      } else {
        this.drag = { type: "pan", x: p[0], y: p[1], ou: this.ou, ov: this.ov };
        c.classList.add("is-dragging");
      }
    });

    c.addEventListener("pointermove", (e) => {
      const p = pos(e);
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, p);
      if (this.pinch && this.pointers.size === 2) { this.movePinch(); return; }
      if (!this.drag) {
        const hit = this.hitTest(p[0], p[1]);
        const changed = JSON.stringify(hit && [hit.kind, hit.index]) !== JSON.stringify(this.hover && [this.hover.kind, this.hover.index]);
        this.hover = hit;
        c.style.cursor = hit ? "pointer" : "";
        if (changed) this.draw();
        return;
      }
      if (this.drag.type === "pan") {
        this.ou = this.drag.ou - (p[0] - this.drag.x) / this.sx;
        this.ov = this.drag.ov - (p[1] - this.drag.y) / this.sy;
        this.clampView();
        this.draw();
      } else if (this.drag.type === "floor") {
        this.moveFloorCorner(this.drag.index, p[0], p[1]);
      } else if (this.drag.type === "ceil") {
        this.moveCeiling(this.drag.index, p[0], p[1]);
      }
    });

    const end = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.drag && (this.drag.type === "floor" || this.drag.type === "ceil")) roomChanged({ source: "pano" });
      this.drag = null;
      c.classList.remove("is-dragging");
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);

    c.addEventListener("dblclick", (e) => { const p = pos(e); if (!this.hitTest(p[0], p[1])) this.addCornerAt(p[0], p[1]); });
    c.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey && this.zoom === 1) return; // 일반 스크롤은 페이지에 양보
      e.preventDefault();
      this.setZoom(this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), pos(e)[0]);
    }, { passive: false });
  }

  startPinch() {
    const [a, b] = [...this.pointers.values()];
    this.drag = null;
    this.pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: this.zoom, cx: (a[0] + b[0]) / 2 };
  }

  movePinch() {
    const [a, b] = [...this.pointers.values()];
    const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
    this.setZoom(this.pinch.zoom * (d / this.pinch.d), this.pinch.cx);
  }

  moveFloorCorner(i, x, y) {
    const room = state.room, uv = this.fromScreen(x, y);
    const v = Math.max(0.505, Math.min(0.995, uv.v));
    const p = G.floorPointFromUv(uv.u, v, room.camera.height);
    if (!p || Math.hypot(p[0], p[1]) > 15) return;
    room.corners[i] = [round(p[0]), round(p[1])];
    emit("room", { live: true, source: "pano" });
    this.draw();
  }

  moveCeiling(i, x, y) {
    const room = state.room, c = room.corners[i], uv = this.fromScreen(x, y);
    const phi = (0.5 - Math.min(0.495, uv.v)) * Math.PI;
    const r = Math.hypot(c[0], c[1]);
    room.ceilingHeight = round(Math.max(1.8, Math.min(4, room.camera.height + r * Math.tan(phi))));
    emit("room", { live: true, source: "pano" });
    this.draw();
  }

  addCornerAt(x, y) {
    const room = state.room, uv = this.fromScreen(x, y);
    if (uv.v <= 0.51) { emit("toast", "바닥과 벽이 만나는 선(지평선 아래)을 눌러 주세요."); return; }
    const p = G.floorPointFromUv(uv.u, uv.v, room.camera.height);
    if (!p) return;
    checkpoint();
    const th = Math.atan2(p[0], p[1]);
    // θ가 커지는 방향(시계 방향)으로 두 모서리 사이에 끼워 넣는다
    let at = room.corners.length;
    for (let i = 0; i < room.corners.length; i++) {
      const a = Math.atan2(room.corners[i][0], room.corners[i][1]);
      const b = Math.atan2(room.corners[(i + 1) % room.corners.length][0], room.corners[(i + 1) % room.corners.length][1]);
      const span = G.normalizeAngle(b - a), off = G.normalizeAngle(th - a);
      if ((span > 0 && off > 0 && off < span) || (span <= 0 && (off > 0 || off < span))) { at = i + 1; break; }
    }
    room.corners.splice(at, 0, [round(p[0]), round(p[1])]);
    // 끼워 넣은 자리 뒤의 벽 번호를 쓰던 문·창은 번호를 하나 민다
    room.openings.forEach((op) => { if (op.wall >= at) op.wall += 1; });
    select({ kind: "corner", index: at });
    roomChanged({ source: "pano" });
    this.draw();
  }
}

function round(x) { return Math.round(x * 1000) / 1000; }
