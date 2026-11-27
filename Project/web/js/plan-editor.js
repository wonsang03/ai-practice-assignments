/* Created: 2026-11-27
 * 위에서 본 도면(SVG). 편집 모드에서는 모서리 끌기, 가구 옮기기·돌리기·크기 바꾸기, 문·창을 벽 따라 옮기기를 한다.
 * 핀 모드에서는 핀 위치·번호·시야 부채꼴과 덮인 곳/빠진 곳 점을 보여 준다.
 * 화면 좌표는 y가 아래로 커지므로 세계 (x, y)를 (x, −y)로 그린다(DESIGN 3장).
 */
import { state, checkpoint, roomChanged, select, emit } from "./store.js";

const G = window.BLGeom;
const FURN_FILL = {
  bed: "#d9c7b0", desk: "#c9b79c", chair: "#d8d2c4", wardrobe: "#b9a58a", shelf: "#c4b59b", kitchen: "#c8ccd0",
  fridge: "#d6dadd", washer: "#dde1e4", table: "#cdb99a", sofa: "#c9bfb4", tv: "#9aa0a6", other: "#d0ccc4"
};
const SNAP = 0.05;
const snap = (x) => Math.round(x / SNAP) * SNAP;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export class PlanEditor {
  constructor(svg, opts) {
    this.svg = svg;
    this.opts = Object.assign({ mode: "edit", showSamples: true }, opts || {});
    this.drag = null;
    this.raf = 0;
    this.bind();
    new ResizeObserver(() => this.render()).observe(svg);
  }

  render() {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => this.renderNow());
  }

  layout() {
    const room = state.room, pts = room.corners.slice();
    room.furniture.forEach((f) => pts.push(...G.furnitureCorners(f)));
    if (this.opts.mode === "pins" && state.pins) state.pins.pins.forEach((p) => pts.push([p.x, p.y]));
    pts.push([0, 0]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const m = 0.9; // 벽 길이 글자가 잘리지 않을 여백(m)
    const minX = Math.min(...xs) - m, maxX = Math.max(...xs) + m, minY = Math.min(...ys) - m, maxY = Math.max(...ys) + m;
    const W = Math.max(280, this.svg.clientWidth || 600);
    const bw = maxX - minX, bh = maxY - minY;
    const H = Math.max(260, Math.min(680, W * (bh / bw)));
    const k = Math.min(W / bw, H / bh);
    const ox = (W - bw * k) / 2, oy = (H - bh * k) / 2;
    this.view = { W, H, k, minX, maxY, ox, oy };
  }

  X(x) { const v = this.view; return v.ox + (x - v.minX) * v.k; }
  Y(y) { const v = this.view; return v.oy + (v.maxY - y) * v.k; }
  toWorld(sx, sy) { const v = this.view; return [(sx - v.ox) / v.k + v.minX, v.maxY - (sy - v.oy) / v.k]; }
  pt(p) { return `${this.X(p[0]).toFixed(1)},${this.Y(p[1]).toFixed(1)}`; }

  renderNow() {
    const room = state.room;
    if (!room || room.corners.length < 3) { this.svg.innerHTML = ""; return; }
    this.layout();
    const { W, H, k } = this.view, out = [], sel = state.selection || {};
    this.svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    this.svg.style.height = H + "px";

    // 0.5 m 격자
    out.push('<g class="grid">');
    const [x0, y1] = this.toWorld(0, 0), [x1, y0] = this.toWorld(W, H);
    for (let x = Math.ceil(x0 * 2) / 2; x <= x1; x += 0.5) out.push(`<line x1="${this.X(x)}" y1="0" x2="${this.X(x)}" y2="${H}"/>`);
    for (let y = Math.ceil(y0 * 2) / 2; y <= y1; y += 0.5) out.push(`<line x1="0" y1="${this.Y(y)}" x2="${W}" y2="${this.Y(y)}"/>`);
    out.push("</g>");

    out.push(`<polygon class="floor" points="${room.corners.map((c) => this.pt(c)).join(" ")}"/>`);

    // 핀 모드: 덮인 곳/빠진 곳
    if (this.opts.mode === "pins" && state.pins && this.opts.showSamples) {
      state.pins.samples.forEach((s) => {
        if (!s.reachable) return;
        out.push(`<circle class="${s.covered ? "sample-ok" : "sample-miss"}" cx="${this.X(s.x)}" cy="${this.Y(s.y)}" r="${s.covered ? 2 : 3}"/>`);
      });
    }

    // 가구
    room.furniture.forEach((f, i) => {
      const isSel = sel.kind === "furniture" && sel.index === i && this.opts.mode === "edit";
      const c = G.furnitureCorners(f);
      out.push(`<polygon class="furn${isSel ? " is-selected" : ""}" data-kind="furniture" data-i="${i}" fill="${FURN_FILL[f.type] || FURN_FILL.other}" fill-opacity="${this.opts.mode === "pins" ? 0.6 : 0.9}" points="${c.map((p) => this.pt(p)).join(" ")}"/>`);
      // 앞면(로컬 −y)을 짧은 선으로 표시: 옷장 문 방향 등
      const ax = G.furnitureAxes(f), fc = G.add([f.x, f.y], G.scale(ax.uy, -f.d / 2));
      const fa = G.add(fc, G.scale(ax.ux, -f.w * 0.3)), fb = G.add(fc, G.scale(ax.ux, f.w * 0.3));
      out.push(`<line x1="${this.X(fa[0])}" y1="${this.Y(fa[1])}" x2="${this.X(fb[0])}" y2="${this.Y(fb[1])}" stroke="currentColor" stroke-opacity=".35" stroke-width="2" pointer-events="none"/>`);
      if (Math.min(f.w, f.d) * k > 26) out.push(`<text class="furn-label" x="${this.X(f.x)}" y="${this.Y(f.y)}">${esc(f.label || (G.FURNITURE_TYPES[f.type] || {}).label || "")}</text>`);
      if (isSel) {
        const rot = G.add([f.x, f.y], G.scale(ax.uy, -(f.d / 2 + 0.35)));
        const corner = G.add([f.x, f.y], G.add(G.scale(ax.ux, f.w / 2), G.scale(ax.uy, -f.d / 2)));
        out.push(`<line class="handle-line" x1="${this.X(fc[0])}" y1="${this.Y(fc[1])}" x2="${this.X(rot[0])}" y2="${this.Y(rot[1])}"/>`);
        out.push(`<circle class="handle" data-kind="rotate" data-i="${i}" cx="${this.X(rot[0])}" cy="${this.Y(rot[1])}" r="8"><title>끌어서 돌리기</title></circle>`);
        out.push(`<rect class="handle" data-kind="resize" data-i="${i}" x="${this.X(corner[0]) - 7}" y="${this.Y(corner[1]) - 7}" width="14" height="14" rx="3"><title>끌어서 크기 바꾸기</title></rect>`);
      }
    });

    // 벽
    G.walls(room).forEach((w) => {
      out.push(`<line class="wall" x1="${this.X(w.a[0])}" y1="${this.Y(w.a[1])}" x2="${this.X(w.b[0])}" y2="${this.Y(w.b[1])}"/>`);
      const mid = G.add(G.scale(G.add(w.a, w.b), 0.5), G.scale(w.inward, -0.28));
      if (w.length * k > 40) out.push(`<text class="wall-label" x="${this.X(mid[0])}" y="${this.Y(mid[1])}">${w.length.toFixed(2)} m</text>`);
    });

    // 문·창
    room.openings.forEach((op, i) => {
      const w = G.wall(room, op.wall), e = G.openingEnds(room, op);
      const isSel = sel.kind === "opening" && sel.index === i && this.opts.mode === "edit";
      if (op.type === "door") {
        const hinge = op.hinge === "end" ? e[1] : e[0], other = op.hinge === "end" ? e[0] : e[1];
        const leafEnd = G.add(hinge, G.scale(w.inward, G.dist(e[0], e[1])));
        const r = G.dist(e[0], e[1]) * k;
        const sweep = op.hinge === "end" ? 1 : 0;
        out.push(`<line class="door-gap" x1="${this.X(e[0][0])}" y1="${this.Y(e[0][1])}" x2="${this.X(e[1][0])}" y2="${this.Y(e[1][1])}"/>`);
        out.push(`<line class="door-leaf" x1="${this.X(hinge[0])}" y1="${this.Y(hinge[1])}" x2="${this.X(leafEnd[0])}" y2="${this.Y(leafEnd[1])}"/>`);
        out.push(`<path class="door-arc" d="M${this.pt(leafEnd)} A${r},${r} 0 0 ${sweep} ${this.pt(other)}"/>`);
      } else {
        out.push(`<line class="win" x1="${this.X(e[0][0])}" y1="${this.Y(e[0][1])}" x2="${this.X(e[1][0])}" y2="${this.Y(e[1][1])}"/>`);
        out.push(`<line class="win-inner" x1="${this.X(e[0][0])}" y1="${this.Y(e[0][1])}" x2="${this.X(e[1][0])}" y2="${this.Y(e[1][1])}"/>`);
      }
      if (isSel) out.push(`<line x1="${this.X(e[0][0])}" y1="${this.Y(e[0][1])}" x2="${this.X(e[1][0])}" y2="${this.Y(e[1][1])}" stroke="var(--accent)" stroke-width="3" stroke-dasharray="4 3" pointer-events="none" transform="translate(${(-w.inward[0] * 6).toFixed(1)},${(w.inward[1] * 6).toFixed(1)})"/>`);
      if (this.opts.mode === "edit") out.push(`<line class="opening-hit" data-kind="opening" data-i="${i}" x1="${this.X(e[0][0])}" y1="${this.Y(e[0][1])}" x2="${this.X(e[1][0])}" y2="${this.Y(e[1][1])}"><title>${op.type === "door" ? "문" : "창"}: 끌어서 벽을 따라 옮기기</title></line>`);
    });

    // 핀
    if (this.opts.mode === "pins" && state.pins) {
      state.pins.pins.forEach((p) => {
        const special = p.kind !== "coverage", isSel = sel.kind === "pin" && sel.index === p.id;
        const R = isSel ? 1.3 : 0.75; // 시야 부채꼴 반지름(m)
        const a0 = p.yaw - (p.hfov / 2) * Math.PI / 180, a1 = p.yaw + (p.hfov / 2) * Math.PI / 180;
        const q0 = [p.x + Math.sin(a0) * R, p.y + Math.cos(a0) * R], q1 = [p.x + Math.sin(a1) * R, p.y + Math.cos(a1) * R];
        out.push(`<path class="pin-fov${special ? " special" : ""}" d="M${this.pt([p.x, p.y])} L${this.pt(q0)} A${R * k},${R * k} 0 0 1 ${this.pt(q1)} Z"${isSel ? ' style="opacity:1;stroke-width:2"' : ""}/>`);
      });
      state.pins.pins.forEach((p) => {
        const special = p.kind !== "coverage", isSel = sel.kind === "pin" && sel.index === p.id;
        out.push(`<circle class="pin${special ? " special" : ""}${isSel ? " is-selected" : ""}" data-kind="pin" data-i="${p.id}" cx="${this.X(p.x)}" cy="${this.Y(p.y)}" r="11"><title>${p.id}. ${esc(p.label)}</title></circle>`);
        out.push(`<text class="pin-num" x="${this.X(p.x)}" y="${this.Y(p.y)}">${p.id}</text>`);
      });
    }

    // 모서리 점(편집 모드)
    if (this.opts.mode === "edit") {
      room.corners.forEach((c, i) => {
        const isSel = sel.kind === "corner" && sel.index === i;
        out.push(`<circle class="corner${isSel ? " is-selected" : ""}" data-kind="corner" data-i="${i}" cx="${this.X(c[0])}" cy="${this.Y(c[1])}" r="7"><title>모서리 ${i + 1}: 끌어서 옮기기</title></circle>`);
      });
    }

    // 촬영 위치
    out.push(`<circle class="cam-ring" cx="${this.X(0)}" cy="${this.Y(0)}" r="14"/>`);
    out.push(`<circle class="cam" cx="${this.X(0)}" cy="${this.Y(0)}" r="6"><title>360° 촬영 위치</title></circle>`);
    this.svg.innerHTML = out.join("");
  }

  // ───── 입력 ─────
  bind() {
    const svg = this.svg;
    const local = (e) => {
      const b = svg.getBoundingClientRect(), v = this.view;
      return this.toWorld(((e.clientX - b.left) / b.width) * v.W, ((e.clientY - b.top) / b.height) * v.H);
    };

    svg.addEventListener("pointerdown", (e) => {
      if (!state.room || !this.view) return;
      const t = e.target.closest("[data-kind]");
      const p = local(e);
      if (!t) {
        if (this.opts.mode === "edit") select(null);
        return;
      }
      const kind = t.dataset.kind, i = Number(t.dataset.i);
      if (kind === "pin") { select({ kind: "pin", index: i }); return; }
      if (this.opts.mode !== "edit") return;
      svg.setPointerCapture(e.pointerId);
      checkpoint();
      const room = state.room;
      if (kind === "corner") {
        this.drag = { kind, i };
        select({ kind: "corner", index: i });
      } else if (kind === "furniture") {
        const f = room.furniture[i];
        this.drag = { kind, i, dx: p[0] - f.x, dy: p[1] - f.y };
        select({ kind: "furniture", index: i });
      } else if (kind === "rotate" || kind === "resize") {
        this.drag = { kind, i };
      } else if (kind === "opening") {
        const op = room.openings[i], w = G.wall(room, op.wall);
        this.drag = { kind, i, grab: G.dot(G.sub(p, w.a), w.dir) - op.offset };
        select({ kind: "opening", index: i });
      }
      e.preventDefault();
    });

    svg.addEventListener("pointermove", (e) => {
      if (!this.drag) return;
      const p = local(e), room = state.room, d = this.drag;
      if (d.kind === "corner") {
        room.corners[d.i] = [snap(p[0]), snap(p[1])];
      } else if (d.kind === "furniture") {
        const f = room.furniture[d.i];
        f.x = snap(p[0] - d.dx);
        f.y = snap(p[1] - d.dy);
      } else if (d.kind === "rotate") {
        const f = room.furniture[d.i], n = G.norm(G.sub(p, [f.x, f.y]));
        f.rot = snapRotation(room, Math.atan2(-n[0], -n[1]));
      } else if (d.kind === "resize") {
        const f = room.furniture[d.i], l = G.toFurnitureLocal(f, p);
        f.w = Math.max(0.2, snap(Math.abs(l[0]) * 2));
        f.d = Math.max(0.2, snap(Math.abs(l[1]) * 2));
      } else if (d.kind === "opening") {
        const op = room.openings[d.i];
        const near = G.nearestWallOffset(room, p);
        if (near.wall !== op.wall && near.dist < 0.6) { op.wall = near.wall; d.grab = op.width / 2; }
        const w = G.wall(room, op.wall);
        op.offset = Math.max(0, Math.min(w.length - op.width, snap(G.dot(G.sub(p, w.a), w.dir) - d.grab)));
      }
      emit("room", { live: true, source: "plan" });
      this.render();
    });

    const end = () => {
      if (this.drag) roomChanged({ source: "plan" });
      this.drag = null;
    };
    svg.addEventListener("pointerup", end);
    svg.addEventListener("pointercancel", end);
  }
}

/** 5° 단위로 돌리고, 벽과 나란한 각도 근처(6° 안)면 그 각도에 붙인다. */
function snapRotation(room, a) {
  const deg = 180 / Math.PI;
  let best = Math.round((a * deg) / 5) * 5 / deg;
  G.walls(room).forEach((w) => {
    const base = Math.atan2(w.dir[0], w.dir[1]) - Math.PI / 2;
    for (let q = 0; q < 4; q++) {
      const cand = G.normalizeAngle(base + (q * Math.PI) / 2);
      if (Math.abs(G.normalizeAngle(cand - a)) < 6 / deg) best = cand;
    }
  });
  return G.normalizeAngle(best);
}
