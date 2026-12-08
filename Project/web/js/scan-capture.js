/* Created: 2026-12-08
 * 사진 여러 장 '안내 따라 찍기' 화면. 서버 API는 ai.js scan*, 설계는 docs/superpowers/specs/2026-12-08-multiview-scan-design.md.
 *
 * 2026-12-08 휴대폰 시험에서 사용자 의견: "말로만 하니까 뭐가 뭔지 모르겠음" → 페이지 안 카메라로 한 장씩 안내한다.
 * - 처음 6장은 정해진 순서(문 앞에서 왼쪽·가운데·오른쪽 → 반대쪽 끝에서 문 쪽 3장). 오른쪽 위 작은 방 그림에 설 자리·방향.
 * - 방금 찍은 사진의 오른쪽 35%를 화면 왼쪽에 흐리게 겹쳐 보여 준다: 맞추면 저절로 1/3쯤 겹친다(3D 엔진이 사진끼리 잇는 데 필요).
 * - 6장째부터, 그 뒤로 3장마다 서버가 지금까지 사진으로 3D를 만들어 '안 찍힌 벽(빨강)'과 '다음에 설 자리(★)'를 돌려준다.
 * - 휴대폰은 가로. 화면 회전 잠금이 켜져 있어도 기울기 센서로 실제 들고 있는 방향을 알아내 영상과 화면을 돌린다
 *   (시험에서 "가로로 돌려도 가로로 안 돌렸다고 함" — 잠금 때문에 화면 크기로는 알 수 없었다).
 * - 임시 공개 주소가 바뀌면(15~20분마다) 찍기를 멈추고 알린다. 올린 사진은 PC에 남아 새 QR로 열면 이어진다.
 */
import * as AI from "./ai.js";

const MAX = 16, MIN_DONE = 8;
const FIXED = [
  { at: "door", look: -1, text: "문 앞에 서서 방 안쪽의 <b>왼쪽</b>을 찍어요", tip: "바닥이 조금 보이게, 수평으로" },
  { at: "door", look: 0, text: "그 자리에서 몸만 오른쪽으로 돌려 <b>가운데</b>", tip: "왼쪽 흐린 사진이 지금 화면과 겹치게 맞춰요" },
  { at: "door", look: 1, text: "한 번 더 오른쪽으로 돌려 <b>오른쪽</b>", tip: "왼쪽 흐린 사진이 지금 화면과 겹치게 맞춰요" },
  { at: "far", look: -1, text: "방 <b>반대쪽 끝</b>까지 걸어가서, 문 쪽을 보고 <b>왼쪽</b>", tip: "걸어서 자리를 옮기는 게 중요해요" },
  { at: "far", look: 0, text: "몸만 오른쪽으로 돌려 <b>가운데</b>(문이 보이게)", tip: "왼쪽 흐린 사진이 지금 화면과 겹치게 맞춰요" },
  { at: "far", look: 1, text: "한 번 더 오른쪽으로 돌려 <b>오른쪽</b>", tip: "왼쪽 흐린 사진이 지금 화면과 겹치게 맞춰요" }
];

/** 처음 6장 안내 그림: '문이 아래'인 방 + 선 자리 ● + 보는 방향 부채꼴. */
export function fixedMap(s) {
  const P = s.at === "door" ? [50, 66] : [50, 14];
  const base = s.at === "door" ? -90 : 90;
  const a = (base + s.look * 38) * Math.PI / 180, w = 30 * Math.PI / 180, R = 34;
  const p1 = [P[0] + R * Math.cos(a - w), P[1] + R * Math.sin(a - w)], p2 = [P[0] + R * Math.cos(a + w), P[1] + R * Math.sin(a + w)];
  return `<svg viewBox="0 0 100 82"><rect x="8" y="4" width="84" height="70" fill="#fff" stroke="#333" stroke-width="2"/>
    <line x1="40" y1="74" x2="60" y2="74" stroke="#fff" stroke-width="4"/><text x="50" y="81" font-size="7" text-anchor="middle" fill="#333">문</text>
    <path d="M${P} L${p1} L${p2} Z" fill="rgba(242,107,29,.35)" stroke="#f26b1d"/>
    <circle cx="${P[0]}" cy="${P[1]}" r="4" fill="#e53935"/><text x="${P[0] + 6}" y="${P[1] + (s.at === "door" ? 2 : 6)}" font-size="7" fill="#e53935">나</text></svg>`;
}

/** 확인 결과 지도: 벽(찍힘 초록 / 안 찍힘 빨강), 가구 덩어리, 찍은 자리 번호, 다음 자리 ★ → 화살표. 좌표는 방 좌표(+y가 위). */
export function liveMap(c) {
  const pts = c.poly.concat(c.cams);
  if (c.suggest) pts.push(c.suggest.stand);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs) - 0.4, x1 = Math.max(...xs) + 0.4, y0 = Math.min(...ys) - 0.4, y1 = Math.max(...ys) + 0.4;
  const W = 100, H = Math.max(40, Math.min(140, W * (y1 - y0) / (x1 - x0)));
  const sx = (x) => ((x - x0) / (x1 - x0) * W).toFixed(1), sy = (y) => ((y1 - y) / (y1 - y0) * H).toFixed(1);
  let s = `<svg viewBox="0 0 ${W} ${H.toFixed(1)}">`;
  for (const o of c.objs || []) {
    const cr = Math.cos(o.rot), sr = Math.sin(o.rot), ex = [cr, -sr], ey = [sr, cr];
    const q = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => [o.x + a * o.w / 2 * ex[0] + b * o.d / 2 * ey[0], o.y + a * o.w / 2 * ex[1] + b * o.d / 2 * ey[1]]);
    s += `<polygon points="${q.map((p) => sx(p[0]) + "," + sy(p[1])).join(" ")}" fill="#e9e3d8" stroke="#b9a58a" stroke-width=".6"/>`;
  }
  for (const w of c.walls) {
    const k = w.seen.length;
    for (let i = 0; i < k; i++) {
      const t0 = i / k, t1 = (i + 1) / k;
      const a = [w.a[0] + (w.b[0] - w.a[0]) * t0, w.a[1] + (w.b[1] - w.a[1]) * t0], b = [w.a[0] + (w.b[0] - w.a[0]) * t1, w.a[1] + (w.b[1] - w.a[1]) * t1];
      s += `<line x1="${sx(a[0])}" y1="${sy(a[1])}" x2="${sx(b[0])}" y2="${sy(b[1])}" stroke="${w.seen[i] ? "#2e9e4f" : "#e53935"}" stroke-width="2.6"/>`;
    }
  }
  c.cams.forEach((p, i) => { s += `<circle cx="${sx(p[0])}" cy="${sy(p[1])}" r="1.8" fill="#333"/><text x="${+sx(p[0]) + 2}" y="${+sy(p[1]) - 1.5}" font-size="4.5">${i + 1}</text>`; });
  if (c.suggest) {
    const [a, b] = [c.suggest.stand, c.suggest.look];
    s += `<defs><marker id="scan-ar" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6 Z" fill="#ff9800"/></marker></defs>
      <line x1="${sx(a[0])}" y1="${sy(a[1])}" x2="${sx(b[0])}" y2="${sy(b[1])}" stroke="#ff9800" stroke-width="1.6" marker-end="url(#scan-ar)"/>
      <text x="${sx(a[0])}" y="${+sy(a[1]) + 3}" font-size="10" text-anchor="middle" fill="#ff6f00">★</text>`;
  }
  return s + "</svg>";
}

/** 지금 안내 문장(HTML). n = 지금까지 장수, chk = 마지막 확인 결과. 화면과 테스트가 같이 쓴다. */
export function stepText(n, chk) {
  if (n < FIXED.length) return `${n + 1}. ${FIXED[n].text}<small>${FIXED[n].tip}</small>`;
  if (n >= MAX) return `${MAX}장을 다 찍었어요. <b>다 찍었어요</b>를 눌러 주세요.`;
  if (chk && chk.state === "done" && chk.ok) {
    const pct = Math.round(chk.cov * 100);
    if (!chk.suggest || (chk.cov >= 0.85 && n >= 10)) {
      return `벽이 ${pct}% 찍혔어요. 충분해요 — <b>다 찍었어요</b>를 눌러도 돼요<small>더 찍고 싶으면 가구 뒤·구석 쪽을 옆과 겹치게</small>`;
    }
    return `${n + 1}. 지도의 <b class="scancap__star">★ 자리</b>에 서서 화살표 쪽 <b class="scancap__red">빨간 벽</b>을 찍어요` +
      `<small>벽 ${pct}% 찍힘 · 그 자리에서 몸을 조금씩 돌리며 2~3장(옆과 겹치게)</small>`;
  }
  if (chk && chk.state === "done" && !chk.ok) return `${n + 1}. ${chk.msg}<small>벽을 따라 한 바퀴 돌며 옆 사진과 절반씩 겹치게</small>`;
  return `${n + 1}. 지금까지 사진으로 방을 확인하는 중(20초쯤)…<small>그동안 벽을 따라 걸으며 옆 사진과 절반씩 겹치게 찍어도 돼요</small>`;
}

/**
 * 찍기 화면을 연다.
 * opts: { job, base(이미 올린 장수), check(마지막 확인 결과), heightCm(), onFinish(n), onClose(n, lostMsg), onToast(msg) }
 * onFinish는 '다 찍었어요'를 누르고 남은 사진이 다 올라간 뒤 부른다(처리 시작은 부르는 쪽이 한다).
 */
export async function openScanCapture(opts) {
  const job = opts.job;
  const shots = [];
  let base = opts.base || 0, uploaded = base, chkAsked = base, chk = opts.check || null;
  let stream = null, uploadChain = Promise.resolve(), polling = false, lost = "", closed = false;
  const total = () => base + shots.length;

  const root = document.createElement("div");
  root.className = "scancap";
  root.innerHTML = `
    <video class="scancap__video" playsinline muted autoplay></video>
    <div class="scancap__vwrap"><canvas class="scancap__pv"></canvas><canvas class="scancap__ghost"></canvas><div class="scancap__ghosttip"></div></div>
    <div class="scancap__step" role="status" aria-live="polite"></div>
    <div class="scancap__map" title="누르면 크게"></div>
    <button type="button" class="scancap__shutter" aria-label="찍기"></button>
    <div class="scancap__count"></div>
    <div class="scancap__btns"><button type="button" class="btn small btn--primary" data-sc="done" disabled>다 찍었어요</button><button type="button" class="btn small" data-sc="close">닫기</button></div>
    <div class="scancap__rotate"></div>
    <div class="scancap__flash"></div>`;
  document.body.appendChild(root);
  const q = (s) => root.querySelector(s);
  const video = q(".scancap__video"), pv = q(".scancap__pv"), ghost = q(".scancap__ghost");

  function warn(html) { lost = lost || html; q(".scancap__step").innerHTML = `<span class="scancap__lost">${html}</span>`; }

  function showStep() {
    if (lost) return;               // 연결이 끊겼다는 안내를 덮어쓰지 않는다
    const n = total();
    q(".scancap__count").textContent = `${n}/${MAX}장`;
    q('[data-sc="done"]').disabled = n < MIN_DONE;
    q(".scancap__shutter").disabled = n >= MAX;
    drawGhost();
    q(".scancap__step").innerHTML = stepText(n, chk);
    if (n < FIXED.length) q(".scancap__map").innerHTML = fixedMap(FIXED[n]);
    else if (chk && chk.state === "done" && chk.ok) q(".scancap__map").innerHTML = liveMap(chk);
  }

  function drawGhost() {
    const last = shots[shots.length - 1], tip = q(".scancap__ghosttip");
    const fresh = total() === 0 || total() === 3;               // 1번·4번은 새 자리라 겹칠 사진이 없다
    if (!last || fresh) { ghost.style.display = "none"; tip.textContent = ""; return; }
    const src = last.canvas, part = 0.35;
    ghost.width = Math.round(src.width * part); ghost.height = src.height;
    ghost.getContext("2d").drawImage(src, src.width * (1 - part), 0, ghost.width, src.height, 0, 0, ghost.width, ghost.height);
    ghost.style.width = (part * 100) + "%"; ghost.style.display = "block";
    tip.textContent = "방금 사진(흐린 부분)과 겹치게";
  }
  q(".scancap__map").addEventListener("click", () => q(".scancap__map").classList.toggle("is-big"));

  // ---- 휴대폰을 실제로 어떻게 들고 있나(기울기 센서). 중력은 기기 좌표(x 오른쪽, y 위쪽)로 온다.
  // 표준(안드로이드): 세로로 똑바로 들면 y≈+9.8, 위쪽을 왼쪽으로 눕히면 x≈+9.8. iOS는 부호가 반대 → 세로로 든 순간의 y 부호로 배운다(sy).
  let grav = null, sy = 0, lastPh = null;
  const onMotion = (e) => {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    grav = { x: a.x, y: a.y };
    if (Math.abs(a.y) > 8.5 && Math.abs(a.x) < 2) sy = Math.sign(a.y);
  };
  window.addEventListener("devicemotion", onMotion);
  function physical() {
    if (!grav) return null;
    const { x, y } = grav;
    if (Math.hypot(x, y) < 4) return lastPh;                 // 거의 눕혀 들었으면(바닥 찍기) 직전 값 유지
    const s = sy || (/iPhone|iPad|iPod/.test(navigator.userAgent) ? -1 : 1);
    lastPh = Math.abs(y) >= Math.abs(x) ? "portrait" : (x * s > 0 ? "landL" : "landR");   // landL = 위쪽이 왼쪽
    return lastPh;
  }
  // 영상이 세로 모양인데 휴대폰은 가로로 들었으면(회전 잠금) 영상을 돌려 세운다
  function frameRot(ph) {
    if (video.videoWidth >= video.videoHeight) return 0;
    return ph === "landL" ? -90 : ph === "landR" ? 90 : 0;
  }
  function drawRot(ctx, rot, W, H) {
    ctx.save();
    if (rot === -90) { ctx.translate(0, H); ctx.rotate(-Math.PI / 2); ctx.drawImage(video, 0, 0, H, W); }
    else if (rot === 90) { ctx.translate(W, 0); ctx.rotate(Math.PI / 2); ctx.drawImage(video, 0, 0, H, W); }
    else ctx.drawImage(video, 0, 0, W, H);
    ctx.restore();
  }
  let uiKey = "";
  function frame() {
    if (!stream) return;
    requestAnimationFrame(frame);
    if (!video.videoWidth) return;
    const ph = physical();
    const uiPortrait = innerHeight > innerWidth;
    const uiRot = uiPortrait && ph === "landL" ? 90 : uiPortrait && ph === "landR" ? -90 : 0;
    const rot = frameRot(ph);
    const fw = rot ? video.videoHeight : video.videoWidth, fh = rot ? video.videoWidth : video.videoHeight;
    const key = [uiRot, rot, fw, fh, innerWidth, innerHeight, ph].join();
    if (key !== uiKey) {
      uiKey = key;
      if (uiRot) Object.assign(root.style, { inset: "auto", left: "50%", top: "50%", width: innerHeight + "px", height: innerWidth + "px", transform: `translate(-50%, -50%) rotate(${uiRot}deg)` });
      else Object.assign(root.style, { inset: "0", left: "", top: "", width: "", height: "", transform: "" });
      const W = uiRot ? innerHeight : innerWidth, H = uiRot ? innerWidth : innerHeight;
      const ar = fw / fh, w = Math.min(W, H * ar);
      const vw = q(".scancap__vwrap");
      vw.style.width = w + "px"; vw.style.height = (w / ar) + "px";
      const s = Math.min(1, 960 / Math.max(fw, fh));
      pv.width = Math.round(fw * s); pv.height = Math.round(fh * s);
      const r = q(".scancap__rotate");
      r.style.display = fh > fw ? "flex" : "none";
      r.innerHTML = grav ? "휴대폰을 <b>가로</b>로 돌려 주세요"
        : "휴대폰을 <b>가로</b>로 돌려 주세요<br><small>(계속 이 글이 보이면 화면 회전 잠금을 끄거나, '동작 및 방향' 접근을 허용해 주세요)</small>";
    }
    drawRot(pv.getContext("2d"), rot, pv.width, pv.height);
  }

  function stop() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    closed = true;
    window.removeEventListener("devicemotion", onMotion);
    root.remove();
  }

  async function askCheck() {
    chkAsked = uploaded;
    try { await AI.scanCheck(job, opts.heightCm()); } catch (e) { /* 아래 상태 읽기에서 끊김을 알린다 */ }
    if (!polling) pollCheck();
  }

  async function pollCheck() {
    // 찍기 화면이 열려 있는 동안 확인 결과를 읽는다(사진이 더 오면 서버가 다시 확인하므로 결과가 여러 번 온다)
    polling = true;
    let fails = 0;
    while (!closed && !lost) {
      try {
        const d = await AI.scanStatus(job, 1);
        fails = 0;
        const c = d.check;
        if (c && c.state === "done" && (!chk || chk.n !== c.n || chk.state !== "done")) { chk = c; showStep(); }
      } catch (e) {
        if (e.status === 404) { warn(e.message); break; }
        if (++fails >= 4) { warn(AI.LOST_MSG); break; }
      }
      await new Promise((s) => setTimeout(s, 2000));
    }
    polling = false;
  }

  q(".scancap__shutter").addEventListener("click", () => {
    if (!video.videoWidth || total() >= MAX || lost) return;
    const rot = frameRot(physical());
    const fw = rot ? video.videoHeight : video.videoWidth, fh = rot ? video.videoWidth : video.videoHeight;
    if (fh > fw) return;                                       // 세로 사진은 안 받는다('가로로 돌려 주세요'가 떠 있음)
    const s = Math.min(1, 1280 / Math.max(fw, fh));
    const c = document.createElement("canvas");
    c.width = Math.round(fw * s); c.height = Math.round(fh * s);
    drawRot(c.getContext("2d"), rot, c.width, c.height);
    const fl = q(".scancap__flash");
    fl.style.opacity = 0.7; setTimeout(() => { fl.style.opacity = 0; }, 120);
    const idx = total();
    shots.push({ canvas: c });
    showStep();
    c.toBlob((b) => {
      uploadChain = uploadChain.then(() => (lost ? Promise.reject(new Error(lost)) : AI.scanPhoto(job, idx, b))).then(() => {
        uploaded++;
        // 6장째부터, 그 뒤로 3장마다 지금까지 사진으로 확인(안 찍힌 벽·다음 자리)
        if (uploaded >= 6 && uploaded - chkAsked >= (chkAsked >= 6 ? 3 : 6 - chkAsked)) askCheck();
      }).catch((e) => warn(e.message));
    }, "image/jpeg", 0.9);
  });

  q('[data-sc="close"]').addEventListener("click", async () => {
    const n = total();
    stop();
    await uploadChain.catch(() => {});
    opts.onClose && opts.onClose(n, lost);
  });

  q('[data-sc="done"]').addEventListener("click", async () => {
    stop();
    try {
      await uploadChain;
      if (lost) throw new Error(lost);
      opts.onFinish(total());
    } catch (e) { opts.onClose && opts.onClose(total(), e.message); }
  });

  // iOS는 기울기 센서도 허락을 받아야 한다(누른 순간에 바로 물어야 해서 부르는 쪽 클릭 처리 안에서 열어야 한다)
  if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
    try { await DeviceMotionEvent.requestPermission(); } catch (e) { /* 거절해도 화면 크기로 판단 */ }
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
  } catch (e) {
    stop();
    throw new Error(`카메라를 켜지 못했어요(${e.name}). https 주소로 열었는지, 브라우저의 카메라 허용을 확인하거나 '사진첩에서 고르기'를 써 주세요.`);
  }
  video.srcObject = stream;
  await video.play().catch(() => {});
  requestAnimationFrame(frame);
  showStep();
  if (!polling) pollCheck();
  return { close: stop };
}
