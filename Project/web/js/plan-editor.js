/* Created: 2026-11-27
 * 위에서 본 도면(SVG). 편집 모드에서는 모서리 끌기, 가구 옮기기·돌리기·크기 바꾸기, 문·창을 벽 따라 옮기기를 한다.
 * 핀 모드에서는 핀 위치·번호·시야 부채꼴과 덮인 곳/빠진 곳 점을 보여 준다.
 * 화면 좌표는 y가 아래로 커지므로 세계 (x, y)를 (x, −y)로 그린다(DESIGN 3장).
 */
import { state, checkpoint, roomChanged, select, emit } from "./store.js";

const G = window.BLGeom;
const FURN_FILL = {
  bed: "#d9c7b0", desk: "#c9b79c", chair: "#d8d2c4", wardrobe: "#b9a58a", shelf: "#c4b59b", kitchen: "#c8ccd0",
  fridge: "#d6dadd", washer: "#dde1e4", table: "#cdb99a", sofa: "#c9bfb4", tv: "#9aa0a6", other: "#d0ccc4",
  toilet: "#eeeeec", basin: "#e9e9e6", shower: "#bfd9e8", bathtub: "#ecece9", shoe_cabinet: "#c4b59b", boiler: "#e2e2de", aircon: "#efefec"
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
    const m = 0.5; // 핀·손잡이가 잘리지 않을 여백(m)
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
      // 벽걸이(에어컨·보일러, 1 m 넘게 떠 있음)는 점선, 유리 샤워부스는 옅게
      const wallMounted = !G.occupiesFloor(f), glass = !G.blocksView(f);
      const op = glass ? 0.35 : this.opts.mode === "pins" ? 0.6 : 0.9;
      out.push(`<polygon class="furn${wallMounted ? " furn--wall" : ""}${isSel ? " is-selected" : ""}" data-kind="furniture" data-i="${i}" fill="${FURN_FILL[f.type] || FURN_FILL.other}" fill-opacity="${wallMounted ? 0.35 : op}" points="${c.map((p) => this.pt(p)).join(" ")}"/>`);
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
    // 벽 길이 글씨는 그리지 않는다(2026-12-01 사용자: 치수 필요 없음 — 휴대폰 높이로 어림한 크기라 정확해 보이는 숫자가 오해를 부른다)
    G.walls(room).forEach((w) => {
      out.push(`<line class="wall" x1="${this.X(w.a[0])}" y1="${this.Y(w.a[1])}" x2="${this.X(w.b[0])}" y2="${this.Y(w.b[1])}"/>`);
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

    // 촬영 위치(원점). 핀 화면에서는 핀보다 먼저 그린다(2026-12-08): 사진 여러 장 방은 찍은 자리에 핀이 서서
    // 원점에 핀이 놓일 수 있는데, 위에 그리면 그 핀 번호를 가렸다.
    const camTitle = room.pano && room.pano.source === "photos" ? "기준점(사진 찍은 자리 중 가장 가운데)" : "360° 촬영 위치";
    const cam = `<circle class="cam-ring" cx="${this.X(0)}" cy="${this.Y(0)}" r="14"/>`
      + `<circle class="cam" cx="${this.X(0)}" cy="${this.Y(0)}" r="6"><title>${camTitle}</title></circle>`;
    if (this.opts.mode === "pins") out.push(cam);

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
        out.push(`<circle class="pin${special ? " special" : ""}${isSel ? " is-selected" : ""}" data-kind="pin" data-i="${p.id}" cx="${this.X(p.x)}" cy="${this.Y(p.y)}" r="11"><title>${p.no || p.id}. ${esc(p.label)}</title></circle>`);
        out.push(`<text class="pin-num" x="${this.X(p.x)}" y="${this.Y(p.y)}">${p.no || p.id}</text>`);
      });
    }

    // 모서리 점(편집 모드)
    if (this.opts.mode === "edit") {
      room.corners.forEach((c, i) => {
        const isSel = sel.kind === "corner" && sel.index === i;
        out.push(`<circle class="corner${isSel ? " is-selected" : ""}" data-kind="corner" data-i="${i}" cx="${this.X(c[0])}" cy="${this.Y(c[1])}" r="7"><title>모서리 ${i + 1}: 끌어서 옮기기</title></circle>`);
      });
    }

    if (this.opts.mode !== "pins") out.push(cam);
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

/**
 * 집 전체 배치도(2026-12-01): 공간마다 맞춘 방을 문 맞대기 배치(home-layout.js placeSpaces)대로 한 장에 그린다.
 * 공간 이름·문·창·물건·핀 번호만 그리고 치수·넓이·격자는 그리지 않는다(사용자: "어디에 어디 있는지 그 정도, 치수는 필요 없음").
 * 연결이 정해지지 않은 공간은 오른쪽(좁은 화면은 아래)에 따로 늘어놓는다. 공간이나 핀을 누르면 onSpace(id, pinId).
 */
const SPACE_CLASS = { room: "sp-room", living: "sp-room", kitchen: "sp-kitchen", bathroom: "sp-bath", balcony: "sp-balcony", entrance: "sp-entrance", utility: "sp-utility", other: "sp-other" };

export class HomePlan {
  constructor(svg, onSpace) {
    this.svg = svg;
    this.onSpace = onSpace;
    svg.addEventListener("click", (e) => {
      const t = e.target.closest("[data-space]");
      if (t && this.onSpace) this.onSpace(t.dataset.space, t.dataset.pin ? Number(t.dataset.pin) : null);
    });
    svg.addEventListener("keydown", (e) => {
      if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.space) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent("click", { bubbles: true })); }
    });
  }

  /** spaces: 공간 목록, placement: placeSpaces 결과, pins: 집 전체 핀(list, space·no 포함) */
  render(spaces, placement, pins) {
    const H = window.BLHome;
    const byId = new Map(spaces.map((s) => [s.id, s]));
    const items = [];   // { s, pl }
    placement.placed.forEach((pl) => items.push({ s: byId.get(pl.id), pl }));
    // 연결 안 된 공간: 놓인 공간들 오른쪽에 차례로(위쪽 맞춤)
    const homePts = (s, pl) => s.room.corners.map((c) => H.toHome(pl, c));
    let maxX = -Infinity, maxY = -Infinity, minY = Infinity;
    items.forEach(({ s, pl }) => homePts(s, pl).forEach((p) => { maxX = Math.max(maxX, p[0]); maxY = Math.max(maxY, p[1]); minY = Math.min(minY, p[1]); }));
    if (!items.length) { maxX = -1; maxY = 0; minY = 0; }
    let cx = maxX + 1.2;
    placement.unlinked.forEach((id) => {
      const s = byId.get(id), xs = s.room.corners.map((c) => c[0]), ys = s.room.corners.map((c) => c[1]);
      const pl = { id, rot: 0, tx: cx - Math.min(...xs), ty: maxY - Math.max(...ys), loose: true };
      items.push({ s, pl });
      cx += Math.max(...xs) - Math.min(...xs) + 0.8;
    });
    if (!items.length) { this.svg.innerHTML = ""; return; }

    // 화면 맞춤
    const all = [];
    items.forEach(({ s, pl }) => all.push(...homePts(s, pl)));
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), m = 0.5;
    const x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, y0 = Math.min(...ys) - m, y1 = Math.max(...ys) + m;
    const W = Math.max(300, this.svg.clientWidth || 640), k = Math.min(W / (x1 - x0), 70), Hh = Math.max(220, (y1 - y0) * k);
    const ox = (W - (x1 - x0) * k) / 2;
    const X = (x) => ox + (x - x0) * k, Y = (y) => (y1 - y) * k;
    const pt = (p) => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`;
    this.svg.setAttribute("viewBox", `0 0 ${W} ${Hh}`);
    this.svg.style.height = Hh + "px";

    const out = [], labels = [];
    items.forEach(({ s, pl }) => {
      const T = (p) => H.toHome(pl, p), poly = s.room.corners.map(T);
      out.push(`<g class="home-space ${SPACE_CLASS[s.type] || "sp-other"}${pl.loose ? " is-loose" : ""}" data-space="${esc(s.id)}" tabindex="0" role="button" aria-label="${esc(s.name)} 열기">`);
      out.push(`<polygon class="floor" points="${poly.map(pt).join(" ")}"/>`);
      // 물건(벽걸이는 점선, 유리 샤워부스는 옅게)
      s.room.furniture.forEach((f) => {
        const c = G.furnitureCorners(f).map(T), wall = !G.occupiesFloor(f);
        out.push(`<polygon class="furn${wall ? " furn--wall" : ""}" fill="${FURN_FILL[f.type] || FURN_FILL.other}" fill-opacity="${wall || !G.blocksView(f) ? 0.35 : 0.85}" points="${c.map(pt).join(" ")}"/>`);
        if (Math.min(f.w, f.d) * k > 24) { const q = T([f.x, f.y]); out.push(`<text class="furn-label" x="${X(q[0])}" y="${Y(q[1])}">${esc(f.label || (G.FURNITURE_TYPES[f.type] || {}).label || "")}</text>`); }
      });
      out.push(`<polygon class="walls" points="${poly.map(pt).join(" ")}"/>`);
      // 문·창
      s.room.openings.forEach((op) => {
        const w = G.wall(s.room, op.wall), e = G.openingEnds(s.room, op).map(T);
        if (op.type === "door") {
          const eL = G.openingEnds(s.room, op), hingeL = op.hinge === "end" ? eL[1] : eL[0];
          const leafL = G.add(hingeL, G.scale(w.inward, G.dist(eL[0], eL[1])));
          const hinge = T(hingeL), other = op.hinge === "end" ? e[0] : e[1], leaf = T(leafL), r = G.dist(e[0], e[1]) * k;
          out.push(`<line class="door-gap" x1="${X(e[0][0])}" y1="${Y(e[0][1])}" x2="${X(e[1][0])}" y2="${Y(e[1][1])}"/>`);
          out.push(`<line class="door-leaf" x1="${X(hinge[0])}" y1="${Y(hinge[1])}" x2="${X(leaf[0])}" y2="${Y(leaf[1])}"/>`);
          out.push(`<path class="door-arc" d="M${pt(leaf)} A${r},${r} 0 0 ${op.hinge === "end" ? 1 : 0} ${pt(other)}"/>`);
        } else {
          out.push(`<line class="win" x1="${X(e[0][0])}" y1="${Y(e[0][1])}" x2="${X(e[1][0])}" y2="${Y(e[1][1])}"/>`);
          out.push(`<line class="win-inner" x1="${X(e[0][0])}" y1="${Y(e[0][1])}" x2="${X(e[1][0])}" y2="${Y(e[1][1])}"/>`);
        }
      });
      // 공간 이름은 공간 위쪽 가장자리 안에(가운데는 핀이 몰려 있어 가려진다). 핀보다 나중에 그려 위에 오게 한다.
      const sx = poly.map((q) => X(q[0])), sy = poly.map((q) => Y(q[1]));
      const lx = (Math.min(...sx) + Math.max(...sx)) / 2, ly = Math.min(...sy) + 14;
      labels.push(`<text class="space-label" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}">${esc(s.name)}</text>`);
      if (pl.loose) labels.push(`<text class="space-note" x="${lx.toFixed(1)}" y="${(ly + 16).toFixed(1)}">어디에 붙는지 몰라요</text>`);
      out.push("</g>");
    });
    // 핀(집 전체 번호)
    const plOf = new Map(items.map(({ s, pl }) => [s.id, pl]));
    (pins || []).forEach((p) => {
      const pl = plOf.get(p.space);
      if (!pl) return;
      const q = H.toHome(pl, [p.x, p.y]), special = p.kind !== "coverage";
      out.push(`<g data-space="${esc(p.space)}" data-pin="${p.id}" class="home-pin"><circle class="pin${special ? " special" : ""}" cx="${X(q[0])}" cy="${Y(q[1])}" r="10"><title>${p.no}. ${esc(p.spaceName || "")} ${esc(p.label)}</title></circle>` +
        `<text class="pin-num" x="${X(q[0])}" y="${Y(q[1])}">${p.no}</text></g>`);
    });
    this.svg.innerHTML = out.join("") + labels.join("");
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
