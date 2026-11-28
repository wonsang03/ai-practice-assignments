/* Created: 2026-11-27
 * 앱 안 360° 가이드 촬영: 카메라 + 방향 센서(DeviceOrientation)로 사진마다 방향을 기록하고 이어 붙인다.
 * - 방 가운데 서서 휴대폰을 세로로 들고 제자리에서 돈다. 화면의 다음 목표 점에 가운데 원을 맞추고
 *   잠깐 멈추면 저절로 찍힌다(셔터를 눌러도 됨).
 * - 기본 18장: 30°마다 10° 아래로 12장(바닥 모서리) + 60°마다 40° 위로 6장(천장 모서리).
 *   위쪽 6장이 없으면 천장 띠가 비어 AI(HorizonNet) 모서리 오차가 평균 14 cm → 32 cm로 커진다(tests/eval_capture.py).
 *   진행 표시를 누르면 위쪽 6장을 끌 수 있다(급할 때).
 * - 아이폰은 방향 센서를 쓰려면 버튼을 누른 순간 권한을 물어야 한다(그래서 openCapture를 클릭 처리 안에서 바로 부른다).
 * 카메라 축 규칙은 docs/DESIGN.md 6장, 센서 각도 정의는 W3C DeviceOrientation(알파·베타·감마 = Z-X'-Y'').
 */
const S = window.BLStitch;
const DEG = Math.PI / 180;
const $ = (s) => document.querySelector(s);

const RING = { pitch: -10 * DEG, count: 12 };
const UPPER = { pitch: 40 * DEG, count: 6 };
const ALIGN_TOL = 4 * DEG;
const HOLD_MS = 450;
const MAX_SIDE = 960;            // 저장하는 사진의 긴 변(이어 붙이기 속도와 화질의 절충)
const GUESS_HFOV = 52;           // 화각을 찾기 전 안내 화면에 쓰는 대략값(세로로 든 휴대폰의 가로 화각)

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

export function openCapture({ onDone, onToast }) {
  const root = $("#capture"), video = $("#cap-video"), guide = $("#cap-guide"), ring = $("#cap-ring");
  const msg = $("#cap-msg"), progress = $("#cap-progress"), shutter = $("#cap-shutter"), finishBtn = $("#cap-finish");
  const cap = { shots: [], pose: null, yaw0: null, holdSince: 0, stream: null, upper: true, running: true, lastRate: 0 };

  // 아이폰: 클릭 직후(await 전에) 권한을 물어야 한다
  const permission = typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function"
    ? DeviceOrientationEvent.requestPermission().catch(() => "denied") : Promise.resolve("granted");

  root.hidden = false;
  document.body.style.overflow = "hidden";

  function targets() {
    const list = [];
    for (let k = 0; k < RING.count; k++) list.push({ yaw: (k * 2 * Math.PI) / RING.count, pitch: RING.pitch, ring: 0 });
    if (cap.upper) for (let k = 0; k < UPPER.count; k++) list.push({ yaw: (k * 2 * Math.PI) / UPPER.count, pitch: UPPER.pitch, ring: 1 });
    return list;
  }
  const isDone = (t) => cap.shots.some((s) => Math.abs(wrap(s.relYaw - t.yaw)) < 12 * DEG && Math.abs(s.pitch - t.pitch) < 15 * DEG);

  function nextTarget() {
    if (!cap.pose || cap.yaw0 === null) return null;
    const rel = wrap(cap.pose.yaw - cap.yaw0);
    let best = null;
    targets().forEach((t) => {
      if (isDone(t)) return;
      const d = Math.abs(wrap(t.yaw - rel)) + Math.abs(t.pitch - cap.pose.pitch) * 0.5;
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
    setTimeout(() => {
      if (!cap.pose) msg.textContent = "이 기기에서는 방향 센서를 읽을 수 없어요. 휴대폰에서 열거나, 360° 사진을 올려 주세요.";
    }, 1500);
    msg.textContent = "방 가운데에 서서 휴대폰을 세로로 들고, 셔터를 눌러 첫 장을 찍어 주세요.";
    requestAnimationFrame(tick);
  }

  function grab() {
    if (!cap.pose || !video.videoWidth) return;
    const vw = video.videoWidth, vh = video.videoHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(vw, vh));
    const w = Math.round(vw * scale), h = Math.round(vh * scale);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, w, h);
    if (cap.yaw0 === null) cap.yaw0 = cap.pose.yaw;
    cap.shots.push({
      yaw: cap.pose.yaw, relYaw: wrap(cap.pose.yaw - cap.yaw0), pitch: cap.pose.pitch, roll: cap.pose.roll,
      width: w, height: h, pixels: ctx.getImageData(0, 0, w, h).data, hfov: GUESS_HFOV
    });
    if (navigator.vibrate) navigator.vibrate(30);
    shutter.classList.add("is-ready");
    setTimeout(() => shutter.classList.remove("is-ready"), 180);
    updateUi();
  }

  function updateUi() {
    const total = targets().length, done = targets().filter(isDone).length;
    progress.textContent = `${done} / ${total}`;
    finishBtn.disabled = cap.shots.length < Math.min(10, total);
    const lowerDone = targets().filter((t) => t.ring === 0).every(isDone);
    if (done >= total) msg.textContent = "다 찍었어요! '이어 붙이기'를 눌러 주세요.";
    else if (cap.upper && lowerDone) msg.textContent = "아래쪽 한 바퀴 끝! 이제 휴대폰을 위로 들어 천장 쪽 6장을 찍어 주세요.";
  }

  function tick(now) {
    if (!cap.running) return;
    requestAnimationFrame(tick);
    drawGuide();
    const t = nextTarget();
    if (!t || !cap.pose) return;
    const rel = wrap(cap.pose.yaw - cap.yaw0);
    const off = Math.hypot(wrap(t.yaw - rel), t.pitch - cap.pose.pitch);
    const steady = cap.lastRate < 25 && Math.abs(cap.pose.roll) < 12 * DEG;
    if (off < ALIGN_TOL && steady) {
      if (!cap.holdSince) cap.holdSince = now;
      if (now - cap.holdSince > HOLD_MS) { cap.holdSince = 0; grab(); }
      msg.textContent = "그대로 멈춰 주세요…";
    } else {
      cap.holdSince = 0;
      if (cap.shots.length) {
        const turn = wrap(t.yaw - rel);
        msg.textContent = Math.abs(cap.pose.roll) >= 12 * DEG ? "휴대폰을 똑바로 세워 주세요." :
          Math.abs(turn) > ALIGN_TOL ? `${turn > 0 ? "오른쪽" : "왼쪽"}으로 천천히 돌아 주세요` :
          t.pitch > cap.pose.pitch ? "조금 위를 봐 주세요" : "조금 아래를 봐 주세요";
      }
    }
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
    if (!cap.pose || cap.yaw0 === null) { drawRing(); return; }
    // 목표 점을 지금 카메라 화면에 투영
    const shot = { yaw: cap.pose.yaw, pitch: cap.pose.pitch, roll: cap.pose.roll, width: W, height: H, hfov: GUESS_HFOV * (W / Math.min(W, H * 0.75)) };
    const b = S.shotBasis(shot);
    const next = nextTarget();
    targets().forEach((t) => {
      const yawAbs = cap.yaw0 + t.yaw, c = Math.cos(t.pitch);
      const p = S.project(b, [c * Math.sin(yawAbs), c * Math.cos(yawAbs), Math.sin(t.pitch)]);
      if (!p) return;
      const done = isDone(t), isNext = next && t.yaw === next.yaw && t.pitch === next.pitch;
      ctx.beginPath(); ctx.arc(p[0], p[1], isNext ? 18 : 10, 0, Math.PI * 2);
      ctx.fillStyle = done ? "rgba(31,157,85,.85)" : isNext ? "rgba(242,107,29,.95)" : "rgba(255,255,255,.35)";
      ctx.fill();
      if (done) { ctx.fillStyle = "#fff"; ctx.font = "700 14px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText("✓", p[0], p[1] + 1); }
    });
    drawRing();
  }

  function drawRing() {
    const ctx = ring.getContext("2d"), R = 90, cx = 110, cy = 110;
    ctx.clearRect(0, 0, 220, 220);
    ctx.fillStyle = "rgba(0,0,0,.45)"; ctx.beginPath(); ctx.arc(cx, cy, 104, 0, Math.PI * 2); ctx.fill();
    targets().filter((t) => t.ring === 0).forEach((t) => {
      const a0 = t.yaw - Math.PI / RING.count - Math.PI / 2, a1 = t.yaw + Math.PI / RING.count - Math.PI / 2;
      ctx.beginPath(); ctx.arc(cx, cy, R, a0 + 0.04, a1 - 0.04);
      ctx.strokeStyle = isDone(t) ? "#1f9d55" : "rgba(255,255,255,.3)"; ctx.lineWidth = 14; ctx.stroke();
    });
    if (cap.pose && cap.yaw0 !== null) {
      const a = wrap(cap.pose.yaw - cap.yaw0) - Math.PI / 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * 70, cy + Math.sin(a) * 70);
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
    finishBtn.disabled = true;
    cap.running = false;
    msg.textContent = "카메라 화각을 맞추는 중…";
    await pause();
    const small = cap.shots.map(shrink);
    const hfov = S.estimateHfov(small) || GUESS_HFOV;
    msg.textContent = `화각 ${hfov.toFixed(1)}° · 방향을 다듬는 중…`;
    await pause();
    const yaws = S.refineYaws(small.map((s) => Object.assign({}, s, { yaw: s.yaw - cap.yaw0 })), hfov, 4);
    const shots = cap.shots.map((s, i) => Object.assign({}, s, { yaw: yaws[i], hfov }));
    const gains = S.exposureGains(shots, hfov);
    const W = 2048, H = 1024, out = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 32) {
      S.stitchRows(shots, W, H, y, Math.min(H, y + 32), out, { hfov, gains });
      msg.textContent = `이어 붙이는 중… ${Math.round(((y + 32) / H) * 100)}%`;
      await pause();
    }
    const c = document.createElement("canvas");
    c.width = W; c.height = H;
    c.getContext("2d").putImageData(new ImageData(out, W, H), 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.9));
    close();
    onToast(`사진 ${shots.length}장을 이어 붙였어요(카메라 화각 ${hfov.toFixed(1)}°).`);
    onDone(blob);
  }

  /** 화각·방향 맞추기는 작은 사진으로 충분하다(속도). */
  function shrink(s) {
    const k = 160 / Math.max(s.width, s.height), w = Math.round(s.width * k), h = Math.round(s.height * k);
    const src = document.createElement("canvas");
    src.width = s.width; src.height = s.height;
    src.getContext("2d").putImageData(new ImageData(s.pixels, s.width, s.height), 0, 0);
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    return Object.assign({}, s, { width: w, height: h, pixels: ctx.getImageData(0, 0, w, h).data });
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
  // 위쪽 6장 켜기·끄기: 진행 표시(0 / 18)를 누른다(화면을 단순하게 두려고 버튼을 따로 두지 않음)
  progress.onclick = () => { cap.upper = !cap.upper; updateUi(); onToast(cap.upper ? "천장 쪽 6장도 찍어요." : "천장 쪽 촬영을 껐어요. AI 모서리 찾기가 덜 정확해져요."); };

  updateUi();
  start();
}

const pause = () => new Promise((r) => setTimeout(r, 0));
