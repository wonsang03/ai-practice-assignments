/* Created: 2026-11-27
 * 3D 방 보기(three.js).
 * - 좌표: 방(세계) (x 오른쪽, y 앞, z 위) → three.js (X = x, Y = z, Z = −y). 오른손 좌표계끼리의 회전이다.
 * - 사진 입히기: 파노라마를 찍은 자리(0, 0, 카메라 높이)에서 각 면의 점을 바라본 방향으로 파노라마를 읽는다.
 *   그 자리에서 보이지 않는 면(가구 뒤 벽, 가구의 뒷면)은 셰이더에서 가구 상자와의 교차를 직접 계산해 사진 대신 기본색으로 칠한다.
 * - 바깥에서 볼 때 앞쪽 벽은 자동으로 숨겨(인형의 집처럼) 방 안이 보이게 한다.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const G = window.BLGeom;
const MAX_BOXES = 24;
const FURN_COLOR = {
  bed: 0xd9c7b0, desk: 0xc9b79c, chair: 0xd8d2c4, wardrobe: 0xb9a58a, shelf: 0xc4b59b, kitchen: 0xc8ccd0,
  fridge: 0xd6dadd, washer: 0xdde1e4, table: 0xcdb99a, sofa: 0xc9bfb4, tv: 0x5f646a, other: 0xd0ccc4,
  toilet: 0xf4f4f2, basin: 0xf0f0ee, shower: 0xbfd9e8, bathtub: 0xf2f2f0, shoe_cabinet: 0xc4b59b, boiler: 0xe6e6e3, aircon: 0xf5f5f3
};

const toThree = (x, y, z) => new THREE.Vector3(x, z, -y);
// 핀 사진: 찍는 높이(키 × 0.72)·들기(가로·세로)·줌은 핀마다 다르다(2026-12-01 전에는 1.4 m·세로 4:3으로 박혀 있었다)
const pinHeight = (p) => (p.height > 0 ? p.height : 1.4);
const pinAspect = (p) => (p.aspect > 0 ? p.aspect : 0.75);
const pinVfov = (p) => (2 * Math.atan(Math.tan((p.hfov * Math.PI) / 360) * pinAspect(p)) * 180) / Math.PI;

const VERT = /* glsl */`
  varying vec3 vWorld;
  varying vec3 vNormalW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D pano;
  uniform float usePhoto;
  uniform vec3 camPos;
  uniform vec3 baseColor;
  uniform float selfBox;          // 이 메시가 가구면 그 가구 번호(자기 자신은 가림 계산에서 뺀다), 아니면 -1
  uniform int boxCount;
  uniform vec3 boxCenter[${MAX_BOXES}];
  uniform vec3 boxHalf[${MAX_BOXES}];
  uniform float boxRot[${MAX_BOXES}];
  varying vec3 vWorld;
  varying vec3 vNormalW;

  // 광선(o + t d, t는 0~1이 카메라→점)이 회전된 상자에 먼저 닿는지
  bool hitsBox(vec3 o, vec3 d, int i) {
    float c = cos(boxRot[i]), s = sin(boxRot[i]);
    // three.js Y축 회전의 역회전으로 상자 로컬 좌표로
    vec3 lo = o - boxCenter[i];
    vec3 ro = vec3(c * lo.x - s * lo.z, lo.y, s * lo.x + c * lo.z);
    vec3 rd = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
    vec3 inv = 1.0 / (rd + vec3(1e-9));
    vec3 t0 = (-boxHalf[i] - ro) * inv, t1 = (boxHalf[i] - ro) * inv;
    vec3 tmin = min(t0, t1), tmax = max(t0, t1);
    float tn = max(max(tmin.x, tmin.y), tmin.z), tf = min(min(tmax.x, tmax.y), tmax.z);
    return tf > max(tn, 0.0) && tn > 0.0 && tn < 0.985;
  }

  void main() {
    vec3 toP = vWorld - camPos;
    vec3 dir = normalize(toP);
    float facing = dot(normalize(vNormalW), -dir);    // 촬영 자리를 향한 면이면 양수
    float light = 0.72 + 0.28 * abs(dot(normalize(vNormalW), normalize(vec3(0.4, 1.0, 0.25))));
    vec3 base = baseColor * light;
    bool visible = facing > 0.02;
    for (int i = 0; i < ${MAX_BOXES}; i++) {
      if (i >= boxCount || !visible) break;
      if (float(i) == selfBox) continue;
      if (hitsBox(camPos, toP, i)) visible = false;
    }
    if (usePhoto < 0.5 || !visible) { gl_FragColor = vec4(base, 1.0); return; }
    // three(X, Y, Z) → 방(x, y, z) = (X, −Z, Y)
    float th = atan(dir.x, -dir.z);
    float ph = asin(clamp(dir.y, -1.0, 1.0));
    vec2 uv = vec2(th / 6.28318530718 + 0.5, 1.0 - (0.5 - ph / 3.14159265359));
    vec3 photo = texture2D(pano, uv).rgb;
    gl_FragColor = vec4(photo, 1.0);
  }`;

export class View3D {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d0d0e);
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.05, 100);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.0));
    this.walls = [];
    this.opts = { photo: true, furniture: true, pins: true, ceiling: false };
    this.panoTexture = null;
    this.materials = [];
    this.anim = null;
    this.pinMode = null;
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  resize() {
    const w = this.container.clientWidth || 600, h = this.container.clientHeight || 400;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * 사진 여러 장 공간의 점 구름(2026-12-08): { n, xyz: Float32Array(방 좌표 x,y,z), rgb: Uint8Array } 또는 null.
   * scale: 방 맞추기에서 휴대폰 높이를 고쳐 방 크기가 바뀌었으면 그 비율. 점이 있으면 벽은 조금 뒤로 물리고 가구는 반투명으로
   * 그려 실제 사진 색 점이 보이게 한다(벽 면과 점이 같은 자리에 있으면 깜빡인다).
   */
  setPoints(pts, scale) {
    if (this.points) { this.scene.remove(this.points); this.points.geometry.dispose(); this.points.material.dispose(); this.points = null; }
    this.hasPoints = !!(pts && pts.n);
    if (!this.hasPoints) return;
    const k = scale > 0 ? scale : 1;
    const pos = new Float32Array(pts.n * 3);
    for (let i = 0; i < pts.n; i++) {
      // 방(x, y, z) → three(X = x, Y = z, Z = −y)
      pos[i * 3] = pts.xyz[i * 3] * k;
      pos[i * 3 + 1] = pts.xyz[i * 3 + 2] * k;
      pos[i * 3 + 2] = -pts.xyz[i * 3 + 1] * k;
    }
    // 사진 색(sRGB)을 three.js가 계산에 쓰는 선형 색으로 바꾼다(그대로 넣으면 허옇게 뜬다)
    const lut = new Float32Array(256);
    for (let v = 0; v < 256; v++) { const c = v / 255; lut[v] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
    const col = new Float32Array(pts.n * 3);
    for (let i = 0; i < pts.n * 3; i++) col[i] = lut[pts.rgb[i]];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    // 6만 점이면 점 사이가 3~4 cm라 이 크기가 빈틈과 '네모 알갱이' 사이의 타협(핀 시점처럼 가까이서도 덜 거칠다)
    const m = new THREE.PointsMaterial({ size: 0.022, vertexColors: true });
    this.points = new THREE.Points(g, m);
    this.points.visible = this.opts.points !== false;
    this.scene.add(this.points);
  }

  setPano(img) {
    if (this.panoTexture) this.panoTexture.dispose();
    if (!img) { this.panoTexture = null; return; }
    const t = new THREE.Texture(img);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.generateMipmaps = false;           // 이음매(u=0/1)에서 밉맵이 섞여 생기는 세로줄을 막는다
    t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    this.panoTexture = t;
  }

  material(color, selfBox) {
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
      uniforms: {
        pano: { value: this.panoTexture }, usePhoto: { value: this.opts.photo && this.panoTexture ? 1 : 0 },
        camPos: { value: this.camPos.clone() }, baseColor: { value: new THREE.Color(color) },
        selfBox: { value: selfBox === undefined ? -1 : selfBox },
        boxCount: { value: this.boxes.count }, boxCenter: { value: this.boxes.center }, boxHalf: { value: this.boxes.half }, boxRot: { value: this.boxes.rot }
      }
    });
    this.materials.push(m);
    return m;
  }

  /** 방·가구·핀을 다시 만든다. */
  setRoom(room, pins) {
    this.room = room;
    this.pins = pins;
    this.root.clear();
    this.materials.forEach((m) => m.dispose());
    this.materials = [];
    this.walls = [];
    if (!room || room.corners.length < 3) return;
    const hc = room.camera.height, H = room.ceilingHeight || 2.4;
    this.camPos = toThree(0, 0, hc);

    // 셰이더 가림 계산용 가구 상자. 유리 샤워부스는 뒤를 가리지 않으므로 넣지 않는다. 벽걸이는 z부터.
    const occ = room.furniture.filter((f) => G.blocksView(f)).slice(0, MAX_BOXES);
    const n = occ.length;
    this.boxIndex = new Map(occ.map((f, i) => [f, i]));
    this.boxes = {
      count: n,
      center: Array.from({ length: MAX_BOXES }, (_, i) => i < n ? toThree(occ[i].x, occ[i].y, G.furnitureZ(occ[i]) + occ[i].h / 2) : new THREE.Vector3()),
      half: Array.from({ length: MAX_BOXES }, (_, i) => i < n ? new THREE.Vector3(occ[i].w / 2, occ[i].h / 2, occ[i].d / 2) : new THREE.Vector3(0.001, 0.001, 0.001)),
      // 가구 rot(위에서 시계 방향) = three.js Y축 기준 −rot 회전
      rot: Array.from({ length: MAX_BOXES }, (_, i) => i < n ? -(occ[i].rot || 0) : 0)
    };

    // 바닥 (점 구름이 있으면 2 cm 아래로: 바닥 점과 겹쳐 깜빡이지 않게)
    const shape = new THREE.Shape(room.corners.map((c) => new THREE.Vector2(c[0], c[1])));
    const floorGeo = new THREE.ShapeGeometry(shape);
    floorGeo.rotateX(-Math.PI / 2);
    if (this.hasPoints) floorGeo.translate(0, -0.02, 0);
    const floor = new THREE.Mesh(floorGeo, this.material(0xb08d63));
    this.root.add(floor);

    // 천장
    const ceilGeo = new THREE.ShapeGeometry(shape);
    ceilGeo.rotateX(-Math.PI / 2);
    ceilGeo.translate(0, H, 0);
    this.ceiling = new THREE.Mesh(ceilGeo, this.material(0xf2f0eb));
    this.ceiling.visible = this.opts.ceiling;
    this.root.add(this.ceiling);

    // 벽: 문·창 구간을 비워 세로 띠로 나눠 만든다
    G.walls(room).forEach((w) => {
      const group = new THREE.Group();
      const ops = room.openings.filter((o) => o.wall === w.i).map((o) => ({ o, s0: Math.max(0, o.offset), s1: Math.min(w.length, o.offset + o.width) })).sort((a, b) => a.s0 - b.s0);
      const cuts = [0];
      ops.forEach((x) => cuts.push(x.s0, x.s1));
      cuts.push(w.length);
      const wallMat = this.material(0xe9e6df);
      for (let k = 0; k < cuts.length - 1; k++) {
        const s0 = cuts[k], s1 = cuts[k + 1];
        if (s1 - s0 < 1e-3) continue;
        const op = ops.find((x) => Math.abs(x.s0 - s0) < 1e-6 && Math.abs(x.s1 - s1) < 1e-6);
        const bands = [];
        if (!op) bands.push([0, H]);
        else if (op.o.type === "door") bands.push([Math.min(H, op.o.height || 2.05), H]);
        else { const sill = op.o.sill || 0.9, top = Math.min(H, sill + (op.o.height || 1.2)); bands.push([0, sill], [top, H]); }
        bands.forEach(([z0, z1]) => { if (z1 - z0 > 1e-3) group.add(this.wallQuad(w, s0, s1, z0, z1, wallMat)); });
        if (op) group.add(this.openingPanel(w, s0, s1, op.o, H));
      }
      group.userData.inward = toThree(w.inward[0], w.inward[1], 0);
      group.userData.mid = toThree((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2, H / 2);
      this.walls.push(group);
      this.root.add(group);
      // 바닥 쪽 모서리선
      const edge = new THREE.BufferGeometry().setFromPoints([toThree(w.a[0], w.a[1], 0.002), toThree(w.b[0], w.b[1], 0.002)]);
      this.root.add(new THREE.Line(edge, new THREE.LineBasicMaterial({ color: 0xf26b1d })));
    });

    // 가구
    this.furnitureGroup = new THREE.Group();
    room.furniture.forEach((f) => {
      const geo = new THREE.BoxGeometry(f.w, f.h, f.d), z0 = G.furnitureZ(f);
      // 점 구름이 있으면 가구 상자는 반투명(상자 안의 실제 가구 점이 보이게)
      const glass = !G.blocksView(f) || this.hasPoints;
      const mat = glass
        ? new THREE.MeshBasicMaterial({ color: FURN_COLOR[f.type] || FURN_COLOR.other, transparent: true, opacity: 0.25, depthWrite: false })
        : this.material(FURN_COLOR[f.type] || FURN_COLOR.other, this.boxIndex.has(f) ? this.boxIndex.get(f) : -1);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(toThree(f.x, f.y, z0 + f.h / 2));
      mesh.rotation.y = -(f.rot || 0);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0x1b1b1b, transparent: true, opacity: 0.55 }));
      mesh.add(edges);
      this.furnitureGroup.add(mesh);
      const label = this.textSprite(f.label || (G.FURNITURE_TYPES[f.type] || {}).label || "가구", "#ffffff", "rgba(0,0,0,0.55)");
      label.position.copy(toThree(f.x, f.y, z0 + f.h + 0.18));
      this.furnitureGroup.add(label);
    });
    this.furnitureGroup.visible = this.opts.furniture;
    this.root.add(this.furnitureGroup);

    // 360° 촬영 자리
    this.camMarker = new THREE.Group();
    const cam = new THREE.Mesh(new THREE.SphereGeometry(0.06, 20, 14), new THREE.MeshBasicMaterial({ color: 0xf26b1d }));
    cam.position.copy(this.camPos);
    this.camMarker.add(cam);
    const stick = new THREE.BufferGeometry().setFromPoints([toThree(0, 0, 0), this.camPos]);
    this.camMarker.add(new THREE.Line(stick, new THREE.LineBasicMaterial({ color: 0xf26b1d, transparent: true, opacity: 0.6 })));
    this.root.add(this.camMarker);

    // 핀
    this.pinGroup = new THREE.Group();
    (pins ? pins.pins : []).forEach((p) => this.pinGroup.add(this.pinObject(p, room)));
    this.pinGroup.visible = this.opts.pins;
    this.root.add(this.pinGroup);

    this.bounds = this.computeBounds(room);
    if (!this.pinMode) this.resetView(true);
  }

  wallQuad(w, s0, s1, z0, z1, mat) {
    // 점 구름이 있으면 벽 면을 8 cm 바깥으로 물린다(벽에 붙은 점이 벽 면에 묻혀 깜빡이지 않게)
    const a = this.hasPoints && w.inward ? G.add(w.a, G.scale(w.inward, -0.08)) : w.a;
    const p0 = G.add(a, G.scale(w.dir, s0)), p1 = G.add(a, G.scale(w.dir, s1));
    const geo = new THREE.BufferGeometry();
    const v = [toThree(p0[0], p0[1], z0), toThree(p1[0], p1[1], z0), toThree(p1[0], p1[1], z1), toThree(p0[0], p0[1], z1)];
    geo.setFromPoints([v[0], v[1], v[2], v[0], v[2], v[3]]);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, mat);
  }

  openingPanel(w, s0, s1, op, H) {
    const isDoor = op.type === "door";
    const z0 = isDoor ? 0 : op.sill || 0.9, z1 = Math.min(H, z0 + (op.height || (isDoor ? 2.05 : 1.2)));
    // 벽면에서 2 cm 바깥(방 밖 쪽)으로 물려 문짝·유리를 둔다
    const back = G.scale(w.inward, -0.02);
    const shifted = { a: G.add(w.a, back), dir: w.dir };
    // 문짝·창도 파노라마를 입혀 사진 속 문과 바깥 풍경이 그대로 보이게 한다
    const mat = this.material(isDoor ? 0x8a5a2b : 0x9cc8f0);
    return this.wallQuad(shifted, s0, s1, z0, z1, mat);
  }

  pinObject(p, room) {
    const g = new THREE.Group(), special = p.kind !== "coverage";
    const color = special ? 0x2b7bd6 : 0xf26b1d, hc = pinHeight(p);
    const origin = toThree(p.x, p.y, hc);
    const dist = 0.55, hf = (p.hfov * Math.PI) / 360, vf = Math.atan(Math.tan(hf) * pinAspect(p));
    const f = new THREE.Vector3(...G.dirFromAngles(p.yaw, p.pitch).map((v, i) => v)).normalize();
    const fw = toThree(f.x, f.y, f.z);
    const right = new THREE.Vector3().crossVectors(fw, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, fw).normalize();
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => origin.clone()
      .add(fw.clone().multiplyScalar(dist)).add(right.clone().multiplyScalar(a * Math.tan(hf) * dist)).add(up.clone().multiplyScalar(b * Math.tan(vf) * dist)));
    const pts = [];
    corners.forEach((c, i) => { pts.push(origin, c, c, corners[(i + 1) % 4]); });
    const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 }));
    g.add(lines);
    const face = new THREE.BufferGeometry().setFromPoints([corners[0], corners[1], corners[2], corners[0], corners[2], corners[3]]);
    g.add(new THREE.Mesh(face, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false })));
    const stem = new THREE.BufferGeometry().setFromPoints([toThree(p.x, p.y, 0), origin]);
    g.add(new THREE.Line(stem, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.7 })));
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.13, 28), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
    dot.rotation.x = -Math.PI / 2;
    dot.position.copy(toThree(p.x, p.y, 0.004));
    g.add(dot);
    const label = this.textSprite(String(p.no || p.id), "#ffffff", special ? "#2b7bd6" : "#f26b1d", true);
    label.position.copy(origin.clone().add(new THREE.Vector3(0, 0.22, 0)));
    g.add(label);
    g.userData.pin = p;
    return g;
  }

  textSprite(text, color, bg, round) {
    const c = document.createElement("canvas"), ctx = c.getContext("2d"), fs = 44;
    ctx.font = `700 ${fs}px Pretendard Variable, Pretendard, sans-serif`;
    const w = Math.ceil(ctx.measureText(text).width) + (round ? 40 : 36);
    c.width = Math.max(round ? 72 : 0, w); c.height = 72;
    ctx.font = `700 ${fs}px Pretendard Variable, Pretendard, sans-serif`;
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.roundRect(0, 0, c.width, c.height, round ? 36 : 16); ctx.fill();
    ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, c.width / 2, c.height / 2 + 2);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
    const hgt = round ? 0.2 : 0.17;
    s.scale.set(hgt * (c.width / c.height), hgt, 1);
    s.renderOrder = 10;
    return s;
  }

  computeBounds(room) {
    const xs = room.corners.map((c) => c[0]), ys = room.corners.map((c) => c[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    return { cx, cy, size, H: room.ceilingHeight || 2.4 };
  }

  setOptions(o) {
    Object.assign(this.opts, o);
    this.materials.forEach((m) => { m.uniforms.usePhoto.value = this.opts.photo && this.panoTexture ? 1 : 0; });
    if (this.furnitureGroup) this.furnitureGroup.visible = this.opts.furniture;
    if (this.pinGroup) this.pinGroup.visible = this.opts.pins;
    if (this.ceiling) this.ceiling.visible = this.opts.ceiling;
    if (this.points) this.points.visible = this.opts.points !== false;
  }

  /** 위에서 비스듬히 내려다보는 처음 시점. */
  resetView(instant) {
    this.pinMode = null;
    this.controls.enabled = true;
    const b = this.bounds || { cx: 0, cy: 0, size: 4, H: 2.4 };
    const target = toThree(b.cx, b.cy, 0.6);
    const pos = toThree(b.cx - b.size * 0.15, b.cy - b.size * 1.15, b.size * 1.25 + 1.2);
    this.flyTo(pos, target, 50, instant);
  }

  /** 핀의 자리·방향에서 본 모습(그 핀에서 찍을 사진의 미리보기). */
  viewFromPin(p) {
    this.pinMode = p;
    const pos = toThree(p.x, p.y, pinHeight(p));
    const d = G.dirFromAngles(p.yaw, p.pitch);
    const target = pos.clone().add(toThree(d[0], d[1], d[2]));
    const vfov = pinVfov(p);
    this.flyTo(pos, target, vfov, false);
    this.controls.enabled = false;
  }

  flyTo(pos, target, fov, instant) {
    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
      this.controls.update();
      return;
    }
    this.anim = { t0: performance.now(), dur: 650, p0: this.camera.position.clone(), p1: pos, q0: this.controls.target.clone(), q1: target, f0: this.camera.fov, f1: fov };
  }

  loop(now) {
    requestAnimationFrame(this.loop);
    if (this.anim) {
      const a = this.anim, t = Math.min(1, (now - a.t0) / a.dur), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      this.camera.position.lerpVectors(a.p0, a.p1, e);
      this.controls.target.lerpVectors(a.q0, a.q1, e);
      this.camera.fov = a.f0 + (a.f1 - a.f0) * e;
      this.camera.updateProjectionMatrix();
      if (t >= 1) this.anim = null;
    }
    if (this.controls.enabled) this.controls.update();
    else this.camera.lookAt(this.controls.target);
    // 인형의 집: 카메라가 벽 바깥쪽에 있으면 그 벽을 숨긴다(핀 시점일 때는 모두 보임)
    this.walls.forEach((w) => {
      const toCam = this.camera.position.clone().sub(w.userData.mid);
      w.visible = !!this.pinMode || toCam.dot(w.userData.inward) > -0.05;
    });
    if (this.pinGroup) this.pinGroup.visible = this.opts.pins && !this.pinMode;
    // 핀 시점은 그 자리에서 찍힐 사진처럼: 천장을 보이고, 360° 촬영 표시는 숨긴다
    if (this.ceiling) this.ceiling.visible = this.opts.ceiling || !!this.pinMode;
    if (this.camMarker) this.camMarker.visible = !this.pinMode;
    this.renderer.render(this.scene, this.camera);
  }

  /** 핀 미리보기 이미지(작은 캔버스에 그리기). */
  renderPinPreview(p, canvas) {
    if (!this.previewRenderer) {
      this.previewRenderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      this.previewRenderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    // 미리보기 모양 = 사진 모양(가로로 든 핀은 가로 4:3, 세로로 든 핀은 세로 3:4)
    const r = this.previewRenderer, portrait = p.hold === "portrait", w = portrait ? 300 : 400, h = portrait ? 400 : 300;
    r.setSize(w, h, false);
    const cam = new THREE.PerspectiveCamera(pinVfov(p), w / h, 0.05, 50);
    const pos = toThree(p.x, p.y, pinHeight(p)), d = G.dirFromAngles(p.yaw, p.pitch);
    cam.position.copy(pos);
    cam.lookAt(pos.clone().add(toThree(d[0], d[1], d[2])));
    const pinVis = this.pinGroup ? this.pinGroup.visible : false;
    if (this.pinGroup) this.pinGroup.visible = false;
    const wallVis = this.walls.map((x) => x.visible), ceilVis = this.ceiling ? this.ceiling.visible : false, camVis = this.camMarker ? this.camMarker.visible : false;
    this.walls.forEach((x) => { x.visible = true; });
    if (this.ceiling) this.ceiling.visible = true;
    if (this.camMarker) this.camMarker.visible = false;
    r.render(this.scene, cam);
    this.walls.forEach((x, i) => { x.visible = wallVis[i]; });
    if (this.ceiling) this.ceiling.visible = ceilVis;
    if (this.camMarker) this.camMarker.visible = camVis;
    if (this.pinGroup) this.pinGroup.visible = pinVis;
    canvas.width = w; canvas.height = h;
    canvas.getContext("2d").drawImage(r.domElement, 0, 0);
  }
}
