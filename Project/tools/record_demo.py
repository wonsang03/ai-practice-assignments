# -*- coding: utf-8 -*-
"""방로그 스캔 사용법 영상 찍기: 켜 둔 PC 서버로 '사진 여러 장 찍기 → 배치도 → 핀 → 3D'를 끝까지 돌리며 화면을 녹화한다.

Created: 2026-12-08

  pip install playwright imageio-ffmpeg        (브라우저는 이 PC에 설치된 Edge/Chrome을 쓴다 — 따로 받지 않음)
  python tools/record_demo.py <사진 세트 폴더> [--server http://127.0.0.1:5005] [--height 149] [--out docs/demo]

- 카메라는 캔버스 영상으로 바꿔 끼워, 세트 사진을 한 장씩 보여 주며 셔터를 누른다(사진 사이에 살짝 흔들리고 넘어가게).
  README에 올리는 영상이라 **합성 방 사진만** 쓴다(실제 집 사진 금지 — CLAUDE.md).
- 기다리는 구간(찍는 도중 확인 20초, 배치도 만들기 1분)은 빨리 감는다. 화면 아래 자막은 페이지에 직접 그린다.
- 결과: demo.mp4(H.264), demo.gif(README용 — 작게), steps/NN-이름.png(단계별 화면).
- 서버에 PC 보관 작업이 있으면 '이어서 하기'가 떠서 지운다(scan_jobs/project.json) — 녹화용 PC에서만 돌린다.
"""
import argparse
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# 페이지보다 먼저 도는 스크립트: 가짜 카메라(캔버스) + 자막·손가락 표시
INIT_JS = r"""
(() => {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 768;
  const ctx = c.getContext('2d');
  let cur = null, prev = null, fadeT = 1, t0 = performance.now();
  function draw() {
    const t = (performance.now() - t0) / 1000;
    ctx.fillStyle = '#222'; ctx.fillRect(0, 0, c.width, c.height);
    const dx = Math.sin(t * 1.3) * 6, dy = Math.cos(t * 1.7) * 4;      // 손에 든 듯 살짝 흔들림
    const put = (im, a) => { if (!im) return; ctx.globalAlpha = a; ctx.drawImage(im, -20 + dx, -15 + dy, c.width + 40, c.height + 30); ctx.globalAlpha = 1; };
    fadeT = Math.min(1, fadeT + 0.06);
    put(prev, 1 - fadeT); put(cur, fadeT);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  window.__fakeCam = {
    show(url) {
      return new Promise((ok) => { const im = new Image(); im.onload = () => { prev = cur; cur = im; fadeT = 0; setTimeout(ok, 450); }; im.src = url; });
    }
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => c.captureStream(24);

  function ensure() {
    if (!document.body || document.getElementById('demo-cap')) return;
    const st = document.createElement('style');
    st.textContent = `#demo-cap{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);z-index:99999;max-width:88%;padding:12px 22px;border-radius:14px;
      background:rgba(20,20,20,.86);color:#fff;font:700 22px/1.4 "Malgun Gothic",sans-serif;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none;transition:opacity .25s}
      #demo-cap small{display:block;font-weight:500;font-size:16px;color:#ffcc80;margin-top:2px}
      #demo-cap:empty{opacity:0}
      #demo-ptr{position:fixed;z-index:99998;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;background:rgba(242,107,29,.55);border:3px solid #fff;
      box-shadow:0 2px 10px rgba(0,0,0,.4);pointer-events:none;transition:left .45s ease,top .45s ease,transform .15s;left:-40px;top:-40px}
      #demo-ptr.tap{transform:scale(.7)}
      #demo-title{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;
      background:#141414;color:#fff;font-family:"Malgun Gothic",sans-serif;text-align:center;transition:opacity .4s}
      #demo-title h1{margin:0;font-size:46px;letter-spacing:-1px}#demo-title p{margin:0;font-size:22px;color:#ccc;line-height:1.6}
      #demo-title i{display:inline-block;width:16px;height:16px;border-radius:50%;background:#f26b1d;box-shadow:0 0 0 7px rgba(242,107,29,.25);margin-right:14px}`;
    document.head.appendChild(st);
    const cap = document.createElement('div'); cap.id = 'demo-cap'; document.body.appendChild(cap);
    const p = document.createElement('div'); p.id = 'demo-ptr'; document.body.appendChild(p);
  }
  document.addEventListener('DOMContentLoaded', ensure);
  window.__demo = {
    caption(html) { ensure(); document.getElementById('demo-cap').innerHTML = html; },
    pointer(x, y, tap) { ensure(); const p = document.getElementById('demo-ptr'); p.style.left = x + 'px'; p.style.top = y + 'px'; p.classList.toggle('tap', !!tap); },
    title(h, sub) {
      let el = document.getElementById('demo-title');
      if (!h) { if (el) { el.style.opacity = 0; setTimeout(() => el.remove(), 450); } return; }
      if (!el) { el = document.createElement('div'); el.id = 'demo-title'; document.body.appendChild(el); }
      el.innerHTML = `<h1><i></i>${h}</h1><p>${sub || ''}</p>`;
    }
  };
})();
"""


class Demo:
    def __init__(self, page, out):
        self.page, self.out = page, out
        self.t0 = time.monotonic()
        self.fast = []          # 빨리 감을 구간 [(시작 초, 끝 초)]
        self.shots = 0

    def now(self):
        return time.monotonic() - self.t0

    def cap(self, text, sub=""):
        self.page.evaluate("([a, b]) => __demo.caption(a + (b ? '<small>' + b + '</small>' : ''))", [text, sub])

    def pause(self, s):
        self.page.wait_for_timeout(int(s * 1000))

    def tap(self, selector=None, xy=None, hold=0.5):
        if xy is None:
            loc = self.page.locator(selector).first
            loc.scroll_into_view_if_needed()
            b = loc.bounding_box()
            xy = (b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)
        self.page.evaluate("([x, y]) => __demo.pointer(x, y, false)", list(xy))
        self.pause(hold)
        self.page.evaluate("([x, y]) => __demo.pointer(x, y, true)", list(xy))
        self.page.mouse.click(*xy)
        self.pause(0.15)
        self.page.evaluate("([x, y]) => __demo.pointer(x, y, false)", list(xy))

    def wait_until(self, js, timeout=240, fast=True):
        """조건이 참이 될 때까지 기다린다. 기다린 구간은 영상에서 빨리 감는다."""
        a = self.now()
        self.page.wait_for_function(js, timeout=timeout * 1000, polling=500)
        if fast and self.now() - a > 3:
            self.fast.append((a + 1.0, self.now() - 0.8))

    def snap(self, name):
        self.shots += 1
        (self.out / "steps").mkdir(parents=True, exist_ok=True)
        self.page.screenshot(path=str(self.out / "steps" / f"{self.shots:02d}-{name}.png"))


def run(args):
    from playwright.sync_api import sync_playwright

    photos = sorted(p for p in Path(args.photos, "images").glob("*.jpg"))[:16] or sorted(Path(args.photos).glob("*.jpg"))[:16]
    if len(photos) < 8:
        sys.exit("사진이 8장보다 적어요.")
    proj = ROOT / "server" / "scan_jobs" / "project.json"
    if proj.exists():
        proj.unlink()                      # '지난 작업 이어서 하기'가 뜨지 않게(녹화용)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    W, H = args.size
    with sync_playwright() as p:
        browser = None
        for ch in ("msedge", "chrome"):
            try:
                browser = p.chromium.launch(channel=ch, headless=not args.show,
                                            args=["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader"])
                break
            except Exception as e:  # noqa: BLE001 — 다음 브라우저로
                print(f"{ch} 실행 실패: {e}")
        if browser is None:
            sys.exit("Edge나 Chrome을 찾지 못했어요.")
        ctx = browser.new_context(viewport={"width": W, "height": H}, locale="ko-KR")
        ctx.add_init_script(INIT_JS)
        # 세트 사진은 서버 폴더에 복사하지 않고 가로채서 내준다(/__demo/<i>.jpg)
        ctx.route("**/__demo/*.jpg", lambda route: route.fulfill(path=str(photos[int(route.request.url.rsplit("/", 1)[1][:-4])]),
                                                                content_type="image/jpeg"))
        page = ctx.new_page()
        page.on("dialog", lambda d: d.accept())
        # 화면 녹화: Playwright 녹화는 따로 ffmpeg를 내려받아야 해서, 브라우저 화면 전송(CDP screencast) 프레임을 시각과 함께 모은다
        cdp = ctx.new_cdp_session(page)
        frames = []

        def on_frame(ev):
            frames.append((time.monotonic(), ev["data"]))
            cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})

        cdp.on("Page.screencastFrame", on_frame)
        cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 85, "maxWidth": W, "maxHeight": H, "everyNthFrame": 1})
        d = Demo(page, out)
        page.goto(args.server.rstrip("/") + "/")
        page.wait_for_load_state("networkidle")
        page.evaluate("() => __demo.title('방로그 스캔', '휴대폰으로 방 사진 여러 장을 찍으면<br>위에서 본 배치도 · 촬영 자리(핀) · 3D를 만들어요')")
        d.pause(3.2)
        page.evaluate("() => __demo.title(null)")
        d.pause(0.6)

        d.cap("① PC에서 start.bat을 켜고, 휴대폰으로 QR을 열어요", "이 영상은 PC 화면으로 같은 과정을 보여 줘요(합성 방)")
        d.pause(2.8)
        d.cap("② 이 집에 있는 공간을 고르고 시작")
        d.pause(1.0)
        d.tap('[data-action="start-home"]')
        d.pause(1.2)
        d.cap("③ 내 키를 넣어요", "휴대폰을 든 높이로 사진의 실제 크기를 정해요")
        d.tap("#user-height")
        page.locator("#user-height").fill("")
        page.keyboard.type(str(args.height), delay=140)
        page.locator("#user-height").dispatch_event("change")
        d.pause(1.2)
        d.snap("공간-카드")
        d.cap("④ '사진 여러 장으로 찍기'", "휴대폰을 가로로 들고, 화면 안내대로 한 장씩")
        d.pause(1.4)
        d.tap('[data-action="scan"]')
        page.wait_for_selector(".scancap__shutter")
        page.evaluate("(u) => __fakeCam.show(u)", "/__demo/0.jpg")
        d.pause(1.6)
        d.cap("처음 6장은 정해진 순서: 문 앞 3장 → 반대쪽 끝 3장", "오른쪽 위 그림 = 설 자리와 볼 방향")
        d.pause(1.8)
        d.snap("찍기-안내")
        n_check = min(6, len(photos))
        for i in range(len(photos)):
            if i > 0:
                page.evaluate("(u) => __fakeCam.show(u)", f"/__demo/{i}.jpg")
                d.pause(0.7 if i > 1 else 1.4)
            if i == 1:
                d.cap("왼쪽에 흐리게 보이는 방금 사진과 겹치게", "3D 엔진이 사진끼리 이으려면 1/3쯤 겹쳐야 해요")
            d.tap(".scancap__shutter", hold=0.35)
            d.pause(0.5)
            if i + 1 == n_check:
                d.cap("6장째부터 PC가 3D로 확인해요", "안 찍힌 벽은 빨강, 다음에 설 자리는 ★")
                d.wait_until("() => !!document.querySelector('.scancap__map line[stroke=\"#e53935\"], .scancap__map line[stroke=\"#2e9e4f\"]')")
                d.pause(1.5)
                d.snap("확인-지도")
                d.tap(".scancap__map", hold=0.4)
                d.pause(2.6)
                d.tap(".scancap__map", hold=0.3)
                d.cap("★ 자리에 서서 빨간 벽 쪽을 찍어요", "3장마다 다시 확인해서 지도가 바뀌어요")
                d.pause(1.2)
        d.pause(1.0)
        d.cap(f"{len(photos)}장 다 찍었으면 '다 찍었어요'")
        d.pause(1.2)
        d.tap('[data-sc="done"]')
        d.cap("⑤ PC가 배치도를 만들어요(보통 1분 안쪽)", "3D 복원 → 바닥·벽·가구 찾기 → AI가 가구 이름 붙이기")
        d.pause(2.0)
        d.snap("만드는-중")
        d.wait_until("() => window.BLApp && BLApp.state.step === 'edit'", timeout=600)
        d.pause(1.0)
        d.cap("⑥ 위에서 본 배치도(추정) — 모서리·가구를 끌어 고쳐요", "가구 이름도 AI 추정이라 눌러서 바꿀 수 있어요")
        page.evaluate("() => document.querySelector('.plan-wrap').scrollIntoView({block: 'center'})")
        d.pause(2.4)
        d.snap("배치도")
        bed = page.evaluate("() => BLApp.state.room.furniture.findIndex((f) => f.type === 'bed')")
        if bed >= 0:
            d.tap(f'.plan [data-kind="furniture"][data-i="{bed}"]')
            d.pause(2.6)
        d.cap("⑦ 이 도면으로 촬영 자리(핀)를 계산해요", "빠짐없이 담기는 자리 · 들기 · 확인할 것")
        d.tap('[data-action="go-pins"]')
        d.pause(2.6)
        d.snap("핀")
        items = page.locator("#pin-list .pin-item")
        if items.count() > 1:
            d.tap("#pin-list .pin-item >> nth=1")
            d.pause(1.6)
            # 미리보기 그림은 고른 핀 카드 맨 아래에 생겨 화면 밖에 있다 → 보이게 내린다
            page.evaluate("() => { const c = document.querySelector('#pin-list .pin-item.is-selected canvas'); if (c) c.scrollIntoView({block: 'center', behavior: 'smooth'}); }")
            d.pause(2.4)
            d.snap("핀-미리보기")
        d.cap("⑧ 3D — 실제 사진에서 나온 점 구름 + 가구 상자", "끌어서 돌려 보고, 핀 버튼으로 그 자리에서 찍힐 모습")
        d.tap('[data-step="view"]')
        page.wait_for_timeout(2500)
        box = page.locator("#view3d").bounding_box()
        cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.evaluate("([x, y]) => __demo.pointer(x, y, true)", [cx, cy])
        page.mouse.move(cx, cy)
        page.mouse.down()
        for k in range(50):
            x = cx + 160 * (k / 49)
            page.mouse.move(x, cy + 20 * (k / 49))
            page.evaluate("([x, y]) => __demo.pointer(x, y, true)", [x, cy + 20 * (k / 49)])
            page.wait_for_timeout(40)
        page.mouse.up()
        d.pause(1.2)
        d.snap("3D")
        pins = page.locator("#view-pinbar button")
        if pins.count() > 2:
            d.tap("#view-pinbar button >> nth=1")
            d.pause(2.8)
            d.snap("3D-핀-시점")
            d.tap("#view-pinbar button >> nth=0")
            d.pause(1.5)
        d.cap("")
        page.evaluate("(s) => __demo.title('끝', s)", args.end)
        d.pause(3.5)
        fast = d.fast
        t0 = d.t0
        cdp.send("Page.stopScreencast")
        ctx.close()
        browser.close()
    print(f"녹화 {frames[-1][0] - t0:.0f}초, 프레임 {len(frames)}장, 빨리 감기 {len(fast)}구간 → 만드는 중")
    encode(frames, t0, out, fast, args)


def encode(frames, t0, out, fast, args, fps=25):
    """프레임(시각, jpeg) → 일정한 초당 25장 영상. 기다린 구간은 12배 빨리 감는다 → demo.mp4, 그다음 README용 작은 gif."""
    import base64

    import imageio_ffmpeg
    ff = imageio_ffmpeg.get_ffmpeg_exe()

    def warp(t):
        """녹화 시각 → 영상 시각(빨리 감은 구간만큼 줄임)."""
        out_t, last = 0.0, 0.0
        for a, b in fast:
            if t <= a:
                break
            out_t += a - last
            if t < b:
                return out_t + (t - a) / 12.0
            out_t += (b - a) / 12.0
            last = b
        return out_t + (t - last)

    times = [warp(t - t0) for t, _ in frames]
    n_out = int(times[-1] * fps) + fps // 2
    mp4 = out / "demo.mp4"
    W, H = args.size
    proc = subprocess.Popen([ff, "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(fps), "-c:v", "mjpeg", "-i", "-",
                             # jpeg 프레임은 색 범위가 full(pc)이라 그대로 두면 yuvj420p가 된다 → 일반(tv) 범위로 바꿔 어느 브라우저에서나 재생
                             "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease:in_range=pc:out_range=tv,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:white",
                             "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "24", "-preset", "slow", "-movflags", "+faststart", str(mp4)],
                            stdin=subprocess.PIPE)
    j = 0
    decoded = {}
    for k in range(n_out):                       # 영상의 k번째 칸 = 그 시각 직전에 받은 프레임(화면이 안 바뀌면 프레임이 안 오므로 반복)
        t = k / fps
        while j + 1 < len(frames) and times[j + 1] <= t:
            j += 1
        if j not in decoded:
            decoded.clear()
            decoded[j] = base64.b64decode(frames[j][1])
        proc.stdin.write(decoded[j])
    proc.stdin.close()
    if proc.wait() != 0:
        sys.exit("영상 만들기 실패")
    gif = out / "demo.gif"
    # README에 바로 보이는 gif: GitHub가 10 MB 넘는 그림은 잘 안 보여 주므로 2.4배 빠르게, 가로 600, 초당 5장, 128색(약 7 MB)
    vf = (f"setpts=PTS/2.4,fps=5,scale={args.gif_width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];"
          "[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle")
    subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(mp4), "-vf", vf, str(gif)], check=True)
    for f in (mp4, gif):
        print(f"{f}  {f.stat().st_size / 1e6:.1f} MB")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photos", help="사진 세트 폴더(images/*.jpg) — 합성 방만")
    ap.add_argument("--server", default="http://127.0.0.1:5005")
    ap.add_argument("--height", type=int, default=149, help="내 키(cm). 합성 세트는 카메라 1.296 m로 렌더링 → 149")
    ap.add_argument("--out", default=str(ROOT / "docs" / "demo"))
    ap.add_argument("--size", type=int, nargs=2, default=[1280, 800])
    ap.add_argument("--gif-width", type=int, default=600)
    ap.add_argument("--end", default="결과 한눈에 보기: Project/README.md")
    ap.add_argument("--show", action="store_true", help="브라우저 창을 띄워서(기본은 화면 없이)")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    run(args)


if __name__ == "__main__":
    main()
