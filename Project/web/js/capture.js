/* Created: 2026-11-27 (2026-11-28 실제 기숙사 시험 뒤 촬영 줄·자동 촬영·자동 이어 붙이기로 고침)
 * 앱 안 360° 가이드 촬영: 카메라 + 방향 센서(DeviceOrientation)로 사진마다 방향을 기록하고 이어 붙인다.
 * - 방 가운데 서서 휴대폰을 세로로 들고 제자리에서 돈다. 화면의 주황 점에 가운데 원을 맞추고
 *   잠깐 멈추면 저절로 찍힌다(첫 장도). 다 찍으면 저절로 이어 붙인다.
 * - 촬영 줄(RINGS): 바닥 쪽으로 숙인 한 바퀴 + 천장 쪽으로 든 한 바퀴.
 *   처음엔 10° 아래 12장 + 40° 위 6장이었는데, 실제 아이폰은 세로로 들면 가로 화각이 약 41°(16:9 영상)라
 *   바닥이 −44°까지만 찍히고(좁은 방은 벽과 바닥이 만나는 선이 그보다 아래) 위쪽 6장 사이에 틈이 생겨
 *   AI 모서리가 크게 틀렸다. 줄 각도·장수는 tests/eval_capture.py(기숙사형 합성 방, 실제 화각)로 정했다.
 * - 아이폰은 방향 센서를 쓰려면 버튼을 누른 순간 권한을 물어야 한다(그래서 openCapture를 클릭 처리 안에서 바로 부른다).
 * 카메라 축 규칙은 docs/DESIGN.md 6장, 센서 각도 정의는 W3C DeviceOrientation(알파·베타·감마 = Z-X'-Y'').
 */
const S = window.BLStitch;
const DEG = Math.PI / 180;
const $ = (s) => document.querySelector(s);

// 공간 종류별 촬영 줄(2026-12-01). 좁은 공간(화장실·현관·다용도실·베란다)은 벽이 가까워 벽과 바닥이 만나는 선이
// −60°보다 아래에 있어서 첫 바퀴를 더 숙인다. small 줄은 tests/eval_capture.py(합성 화장실·베란다·현관)로 정했다.
export const RING_PROFILES = {
  normal: [
    { pitch: -28 * DEG, count: 12, name: "바닥 쪽" },
    { pitch: 25 * DEG, count: 10, name: "천장 쪽" }
  ],
  small: [
    { pitch: -50 * DEG, count: 8, name: "바닥 쪽" },
    { pitch: 0, count: 10, name: "정면" },
    { pitch: 40 * DEG, count: 6, name: "천장 쪽" }
  ]
};
export let RINGS = RING_PROFILES.normal;
const ALIGN_TOL = 4 * DEG;
const HOLD_MS = 450;
const MAX_SIDE = 960;            // 저장하는 사진의 긴 변(이어 붙이기 속도와 화질의 절충)
const LONG_SIDE_FOV = 67;        // 휴대폰 기본 카메라(26 mm 환산)의 긴 변 화각. 실제 아이폰 사진에서 잰 값과 맞음
const DARK_MEAN = 60;            // 첫 장 평균 밝기가 이보다 낮으면 불을 켜 달라고 한다(0~255)
const START_MSG = "휴대폰을 세로로 들고 바닥 쪽으로 기울여, 주황 점을 가운데 원에 맞춰 주세요. 잠깐 멈추면 저절로 찍혀요.";

/** 영상 비율로 세로 사진의 가로 화각을 어림한다(16:9면 약 41°, 4:3이면 약 53°). 정확한 값은 이어 붙일 때 찾는다. */
function guessHfov(vw, vh) {
  const shortOverLong = Math.min(vw, vh) / Math.max(vw, vh);
  return 2 * Math.atan(Math.tan((LONG_SIDE_FOV / 2) * DEG) * shortOverLong) / DEG;
}

/** W3C 장치 방향(α, β, γ) → 회전 행렬(장치 좌표 → 지구 좌표 동·북·위). */
function deviceMatrix(alpha, beta, gamma) {
  const a = alpha * DEG, b = beta * DEG, g = gamma * DEG;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  // Rz(α)·Rx(β)·Ry(γ)
  return [
    [ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg],
    [sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg],
    [-cb * sg, sb, cb * cg]
  ];
}

const mul = (m, v) => [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const crs = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const nrm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a <= -Math.PI) a += 2 * Math.PI; return a; };

/** 장치 방향 → 뒤 카메라의 yaw·pitch·roll(DESIGN 6장). 화면이 세로(0°)라고 본다. */
export function cameraPose(alpha, beta, gamma, screenAngle) {
  const R = deviceMatrix(alpha, beta, gamma);
  const f = mul(R, [0, 0, -1]);                       // 뒤 카메라는 화면 반대쪽(-z)을 본다
  let right = mul(R, [1, 0, 0]);                      // 세로 화면에서 사진의 오른쪽 = 장치 +x
  const sa = (screenAngle || 0) * DEG;                // 화면이 돌아가 있으면 사진의 오른쪽도 같이 돈다
  if (sa) { const up = mul(R, [0, 1, 0]); right = [right[0] * Math.cos(sa) + up[0] * Math.sin(sa), right[1] * Math.cos(sa) + up[1] * Math.sin(sa), right[2] * Math.cos(sa) + up[2] * Math.sin(sa)]; }
  const yaw = Math.atan2(f[0], f[1]), pitch = Math.asin(Math.max(-1, Math.min(1, f[2])));
  let r0 = crs(f, [0, 0, 1]);
  r0 = Math.hypot(r0[0], r0[1], r0[2]) < 1e-6 ? [1, 0, 0] : nrm(r0);
  const up0 = crs(r0, f);
  const roll = Math.atan2(-dot(right, up0), dot(right, r0));
  return { yaw, pitch, roll };
}

/** 찍어야 할 방향 목록(첫 장 방위 기준 상대 방위). */
export function captureTargets(profile) {
  const list = [], rings = RING_PROFILES[profile] || RINGS;
  rings.forEach((r, ri) => { for (let k = 0; k < r.count; k++) list.push({ yaw: wrap((k * 2 * Math.PI) / r.count), pitch: r.pitch, ring: ri }); });
  return list;
}

export function openCapture({ onDone, onToast, profile }) {
  RINGS = RING_PROFILES[profile] || RING_PROFILES.normal;
  const root = $("#capture"), video = $("#cap-video"), guide = $("#cap-guide"), ring = $("#cap-ring");
  const msg = $("#cap-msg"), progress = $("#cap-progress"), shutter = $("#cap-shutter"), finishBtn = $("#cap-finish");
  const cap = { shots: [], pose: null, yaw0: null, holdSince: 0, stream: null, running: true, lastRate: 0, finishing: false, hfov: 45 };
  const targets = captureTargets(profile in RING_PROFILES ? profile : "normal");

  // 아이폰: 클릭 직후(await 전에) 권한을 물어야 한다
  const permission = typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function"
    ? DeviceOrientationEvent.requestPermission().catch(() => "denied") : Promise.resolve("granted");

  root.hidden = false;
  document.body.style.overflow = "hidden";

  const isDone = (t) => cap.shots.some((s) => Math.abs(wrap(s.relYaw - t.yaw)) < 12 * DEG && Math.abs(s.pitch - t.pitch) < 15 * DEG);
  const ringDone = (ri) => targets.filter((t) => t.ring === ri).every(isDone);

  /** 다음에 찍을 곳. 첫 장 전에는 방위는 지금 보는 쪽, 기울기만 첫 줄에 맞춘다. 한 줄을 다 찍은 뒤 다음 줄로 넘어간다. */
  function nextTarget() {
    if (!cap.pose) return null;
    if (cap.yaw0 === null) return { yaw: wrap(cap.pose.yaw), pitch: RINGS[0].pitch, ring: 0, first: true, abs: true };
    const rel = wrap(cap.pose.yaw - cap.yaw0);
    const ri = RINGS.findIndex((r, i) => !ringDone(i));
    if (ri < 0) return null;
    let best = null;
    targets.forEach((t) => {
      if (t.ring !== ri || isDone(t)) return;
      const d = Math.abs(wrap(t.yaw - rel));
      if (!best || d < best.d) best = Object.assign({ d }, t);
    });
    return best;
  }

  function onOrientation(e) {
    if (e.alpha === null || e.beta === null) return;
    const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    cap.pose = cameraPose(e.alpha, e.beta, e.gamma, angle);
  }
  function onMotion(e) {
    const r = e.rotationRate;
    if (r) cap.lastRate = Math.hypot(r.alpha || 0, r.beta || 0, r.gamma || 0);
  }

  async function start() {
    const p = await permission;
    if (p !== "granted") { msg.textContent = "방향 센서 권한이 없어 촬영 방향을 알 수 없어요. 설정에서 허용하거나, 360° 사진을 올려 주세요."; return; }
    window.addEventListener("deviceorientation", onOrientation);
    window.addEventListener("devicemotion", onMotion);
    try {
      cap.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      video.srcObject = cap.stream;
      await video.play();
    } catch (e) {
      msg.textContent = "카메라를 열 수 없어요. 카메라 권한을 허용하고 https 주소(GitHub Pages)에서 열어 주세요.";
      return;
    }
    if (video.videoWidth) cap.hfov = guessHfov(video.videoWidth, video.videoHeight);
    setTimeout(() => {
      if (!cap.pose) msg.textContent = "이 기기에서는 방향 센서를 읽을 수 없어요. 휴대폰에서 열거나, 360° 사진을 올려 주세요.";
    }, 1500);
    msg.textContent = START_MSG + (RINGS.length > 2 ? " 좁은 곳이라 바닥 쪽·정면·천장 쪽 세 바퀴를 돌아요." : "");
    requestAnimationFrame(tick);
  }

  function grab() {
    if (!cap.pose || !video.videoWidth || cap.finishing) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(vw, vh));
    const w = Math.round(vw * scale), h = Math.round(vh * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    if (cap.yaw0 === null) cap.yaw0 = cap.pose.yaw;
    const pixels = ctx.getImageData(0, 0, w, h).data;
    cap.shots.push({
      yaw: cap.pose.yaw, relYaw: wrap(cap.pose.yaw - cap.yaw0), pitch: cap.pose.pitch, roll: cap.pose.roll,
      width: w, height: h, pixels, hfov: cap.hfov
    });
    if (cap.shots.length === 1 && meanBrightness(pixels) < DARK_MEAN) onToast("방이 어두워요. 불을 켜고 찍으면 방 모양을 더 정확하게 찾아요.");
    if (navigator.vibrate) navigator.vibrate(30);
    shutter.classList.add("is-ready");
    setTimeout(() => shutter.classList.remove("is-ready"), 180);
    updateUi();
  }

  function updateUi() {
    const done = targets.filter(isDone).length;
    progress.textContent = `${done} / ${targets.length}`;
    finishBtn.disabled = done < Math.ceil(targets.length * 0.7);
    if (done >= targets.length) {
      msg.textContent = "다 찍었어요! 사진을 이어 붙이는 중…";
      setTimeout(finish, 300);   // 마지막 장 진동·표시가 보이게 잠깐 두고 저절로 이어 붙인다
    }
  }

  function tick(now) {
    if (!cap.running) return;
    requestAnimationFrame(tick);
    drawGuide();
    const t = nextTarget();
    if (!t || !cap.pose) return;
    const turn = t.first ? 0 : wrap(t.yaw - wrap(cap.pose.yaw - cap.yaw0));
    const off = Math.hypot(turn, t.pitch - cap.pose.pitch);
    const upright = Math.abs(cap.pose.roll) < 12 * DEG;
    const steady = cap.lastRate < 25 && upright;
    if (off < ALIGN_TOL && steady) {
      if (!cap.holdSince) cap.holdSince = now;
      if (now - cap.holdSince > HOLD_MS) { cap.holdSince = 0; grab(); }
      else msg.textContent = "그대로 멈춰 주세요…";
    } else {
      cap.holdSince = 0;
      const far = Math.abs(t.pitch - cap.pose.pitch) > 10 * DEG;
      const newRing = !t.first && t.ring > 0 && targets.filter((x) => x.ring === t.ring).every((x) => !isDone(x));
      msg.textContent = !upright ? "휴대폰을 똑바로 세워 주세요." :
        t.first && far ? START_MSG :
        newRing && far ? `${RINGS[t.ring - 1].name} 한 바퀴 끝! 이제 휴대폰을 ${RINGS[t.ring].name}으로 들어 주세요.` :
        Math.abs(turn) > ALIGN_TOL ? `${turn > 0 ? "오른쪽" : "왼쪽"}으로 천천히 돌아 주세요 (${RINGS[t.ring].name})` :
        t.pitch > cap.pose.pitch ? "조금 위로 들어 주세요" : "조금 아래로 숙여 주세요";
    }
  }

  /** 화면(영상이 object-fit: cover로 꽉 찬 상태)의 가로 화각. 점을 화면에 정확히 찍으려면 잘린 만큼을 셈한다. */
  function screenHfov(W, H) {
    const vw = video.videoWidth || W, vh = video.videoHeight || H;
    const scale = Math.max(W / vw, H / vh);
    const F = ((vw / 2) / Math.tan((cap.hfov / 2) * DEG)) * scale;
    return 2 * Math.atan((W / 2) / F) / DEG;
  }

  function drawGuide() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = guide.clientWidth, H = guide.clientHeight;
    if (guide.width !== Math.round(W * dpr)) { guide.width = Math.round(W * dpr); guide.height = Math.round(H * dpr); }
    const ctx = guide.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    // 가운데 조준 원
    ctx.strokeStyle = "rgba(255,255,255,.9)"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(W / 2, H / 2, 26, 0, Math.PI * 2); ctx.stroke();
    if (!cap.pose) { drawRing(); return; }
    const b = S.shotBasis({ yaw: cap.pose.yaw, pitch: cap.pose.pitch, roll: cap.pose.roll, width: W, height: H, hfov: screenHfov(W, H) });
    const next = nextTarget();
    const dotAt = (yawAbs, pitch, style, r) => {
      const c = Math.cos(pitch), p = S.project(b, [c * Math.sin(yawAbs), c * Math.cos(yawAbs), Math.sin(pitch)]);
      if (!p) return null;
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, Math.PI * 2); ctx.fillStyle = style; ctx.fill();
      return p;
    };
    if (next && next.first) {
      dotAt(next.yaw, next.pitch, "rgba(242,107,29,.95)", 18);
    } else if (cap.yaw0 !== null) {
      targets.forEach((t) => {
        const done = isDone(t), isNext = next && t.yaw === next.yaw && t.pitch === next.pitch;
        const p = dotAt(cap.yaw0 + t.yaw, t.pitch, done ? "rgba(31,157,85,.85)" : isNext ? "rgba(242,107,29,.95)" : "rgba(255,255,255,.35)", isNext ? 18 : 10);
        if (p && done) { ctx.fillStyle = "#fff"; ctx.font = "700 14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("✓", p[0], p[1] + 1); }
      });
    }
    drawRing();
  }

  /** 아래 동그라미: 바깥 고리부터 바닥 쪽 → 천장 쪽 줄. 주황 바늘 = 지금 보는 방향. */
  function drawRing() {
    const ctx = ring.getContext("2d"), cx = 110, cy = 110;
    ctx.clearRect(0, 0, 220, 220);
    ctx.fillStyle = "rgba(0,0,0,.45)"; ctx.beginPath(); ctx.arc(cx, cy, 104, 0, Math.PI * 2); ctx.fill();
    RINGS.forEach((r, ri) => {
      const R = 90 - ri * (RINGS.length > 2 ? 20 : 24);
      targets.filter((t) => t.ring === ri).forEach((t) => {
        const a0 = t.yaw - Math.PI / r.count - Math.PI / 2, a1 = t.yaw + Math.PI / r.count - Math.PI / 2;
        ctx.beginPath(); ctx.arc(cx, cy, R, a0 + 0.04, a1 - 0.04);
        ctx.strokeStyle = isDone(t) ? "#1f9d55" : "rgba(255,255,255,.3)"; ctx.lineWidth = 14; ctx.stroke();
      });
    });
    if (cap.pose && cap.yaw0 !== null) {
      const a = wrap(cap.pose.yaw - cap.yaw0) - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * 50, cy + Math.sin(a) * 50);
      ctx.strokeStyle = "#f26b1d"; ctx.lineWidth = 5; ctx.stroke();
    }
    ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fill();
  }

  function close() {
    cap.running = false;
    window.removeEventListener("deviceorientation", onOrientation);
    window.removeEventListener("devicemotion", onMotion);
    if (cap.stream) cap.stream.getTracks().forEach((t) => t.stop());
    root.hidden = true;
    document.body.style.overflow = "";
    root.removeEventListener("click", onClick);
    shutter.removeEventListener("click", grab);
  }

  async function finish() {
    if (cap.finishing || cap.shots.length < 3) return;
    cap.finishing = true;
    finishBtn.disabled = true;
    cap.running = false;
    msg.textContent = "카메라 화각과 방향을 맞추는 중…";
    await pause();
    const rel = cap.shots.map((s) => Object.assign({}, s, { yaw: s.relYaw }));
    const a = S.align(rel, { guessHfov: cap.hfov });
    const shots = rel.map((s, i) => Object.assign({}, s, { yaw: a.yaws[i], hfov: a.hfov }));
    const W = 2048, H = 1024, out = new Uint8ClampedArray(W * H * 4), mask = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 32) {
      S.stitchRows(shots, W, H, y, Math.min(H, y + 32), out, { hfov: a.hfov, gains: a.gains, mask });
      msg.textContent = `이어 붙이는 중… ${Math.round(((y + 32) / H) * 100)}%`;
      await pause();
    }
    const brightened = S.autoLevels(out, mask) > 1.05;
    S.fillHoles(out, mask, W, H);
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    c.getContext("2d").putImageData(new ImageData(out, W, H), 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
    close();
    onToast(`사진 ${shots.length}장을 이어 붙였어요(카메라 화각 ${a.hfov.toFixed(1)}°${brightened ? ", 어두워서 밝게 폈어요" : ""}).`);
    onDone(blob);
  }

  function onClick(e) {
    const a = e.target.closest("[data-action]");
    if (!a) return;
    if (a.dataset.action === "cap-close") close();
    if (a.dataset.action === "cap-undo") { cap.shots.pop(); if (!cap.shots.length) cap.yaw0 = null; updateUi(); }
    if (a.dataset.action === "cap-finish") finish();
  }
  root.addEventListener("click", onClick);
  shutter.addEventListener("click", grab);
  progress.onclick = null;

  updateUi();
  start();
}

function meanBrightness(px) {
  let s = 0, n = 0;
  for (let i = 0; i < px.length; i += 64) { s += px[i] + px[i + 1] + px[i + 2]; n++; }
  return s / (3 * n);
}

const pause = () => new Promise((r) => setTimeout(r, 0));
