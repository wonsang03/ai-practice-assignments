# -*- coding: utf-8 -*-
"""방로그 스캔 사용법 영상 찍기: 켜 둔 PC 서버로 '사진 여러 장 찍기 → 배치도 → 핀 → 3D'를 끝까지 돌리며 화면을 녹화한다.

Created: 2026-12-08
2026-12-09 사용자: "사람이 보고 따라 할 수 있게 속도가 느려야 하고 설명도 자세히" → 따라 하기 영상으로 다시 짰다.
  - 6단계로 나누고 단계마다 제목 카드(무엇을 하는지·알아 둘 것) + 위쪽에 지금 단계 표시.
  - 자막은 글자 수만큼 오래 띄운다(1초에 READ_CPS자). 설명하는 화면 부분은 주황 테두리로 짚고 나머지는 살짝 어둡게.
  - 누르기 전에 손가락 표시가 천천히 가서 멈췄다가 누른다.
  - 처음 6장은 한 장씩 앱 안내 문장을 그대로 읽어 주고, 확인 지도는 크게 띄워 색과 ★을 설명한다.
  - 기다리는 구간(PC 확인 20초, 만들기 1분)만 빨리 감고, 그동안 화면에 '빨리 감기 · 실제로는 약 N초'를 띄운다.
  - 단계 시작 시각을 chapters.json으로 남겨 영상 페이지(docs/demo/index.html)에서 단계별로 건너뛰게 한다.

  pip install playwright imageio-ffmpeg        (브라우저는 이 PC에 설치된 Edge/Chrome을 쓴다 — 따로 받지 않음)
  python tools/record_demo.py <사진 세트 폴더> [--server http://127.0.0.1:5005] [--height 149] [--out docs/demo]

- 카메라는 캔버스 영상으로 바꿔 끼워, 세트 사진을 한 장씩 보여 주며 셔터를 누른다(사진 사이에 살짝 흔들리고 넘어가게).
  README에 올리는 영상이라 **합성 방 사진만** 쓴다(실제 집 사진 금지 — CLAUDE.md).
- 결과: demo.mp4(H.264), demo.gif(README용 빨리 감은 미리보기), chapters.json, steps/NN-이름.png(단계별 화면, 영상용 표시 없이).
- 서버에 PC 보관 작업이 있으면 '이어서 하기'가 떠서 지운다(scan_jobs/project.json) — 녹화용 PC에서만 돌린다.
- GPU를 쓴다(서버의 VGGT). 이 PC로 게임 중이면 돌리지 않는다(CLAUDE.md).
"""
import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# 자막 읽는 속도(공백 뺀 글자/초). 화면도 같이 봐야 하니 보통 자막(12~14자/초)보다 느리게.
# 첫 녹화는 7로 11분이 나와 너무 길었다 → 8 + 같은 말 되풀이 줄이기(2026-12-10)
READ_CPS = 8.0
FF_RATE = 12.0          # 기다린 구간 빨리 감기 배수
# 화면 없는 Edge의 WebGL: 기본은 실제 GPU(D3D11). 첫 녹화의 SwiftShader(CPU)는 3D를 그리는 데 1분 넘게 화면이 멈췄다.
GL_ARGS = {"gpu": ["--ignore-gpu-blocklist", "--use-angle=d3d11", "--enable-gpu"],
           "soft": ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--use-angle=swiftshader"]}

# 페이지보다 먼저 도는 스크립트: 가짜 카메라(캔버스) + 자막·손가락·짚기 테두리·단계 표시·제목 카드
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
    fadeT = Math.min(1, fadeT + 0.04);
    put(prev, 1 - fadeT); put(cur, fadeT);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  window.__fakeCam = {
    show(url) {
      return new Promise((ok) => { const im = new Image(); im.onload = () => { prev = cur; cur = im; fadeT = 0; setTimeout(ok, 700); }; im.src = url; });
    }
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => c.captureStream(24);

  function ensure() {
    if (!document.body || document.getElementById('demo-cap')) return;
    const st = document.createElement('style');
    st.textContent = `#demo-cap{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;max-width:90%;padding:14px 26px;border-radius:14px;
      background:rgba(20,20,20,.9);color:#fff;font:700 24px/1.45 "Malgun Gothic",sans-serif;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35);pointer-events:none;transition:opacity .3s}
      #demo-cap small{display:block;font-weight:500;font-size:18px;color:#ffd08a;margin-top:4px}
      #demo-cap:empty{opacity:0}
      #demo-ptr{position:fixed;z-index:99998;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:rgba(242,107,29,.6);border:3px solid #fff;
      box-shadow:0 2px 10px rgba(0,0,0,.4);pointer-events:none;transition:left .8s ease,top .8s ease,transform .18s;left:-40px;top:-40px}
      #demo-ptr.tap{transform:scale(.65)}
      #demo-hl{position:fixed;z-index:99997;border:4px solid #ffb300;border-radius:12px;box-shadow:0 0 0 9999px rgba(0,0,0,.30);pointer-events:none;
      transition:left .35s ease,top .35s ease,width .35s ease,height .35s ease,opacity .3s;opacity:0;left:0;top:0;width:0;height:0}
      #demo-chap{position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99996;background:#f26b1d;color:#fff;font:700 17px/1 "Malgun Gothic",sans-serif;
      padding:9px 18px;border-radius:999px;box-shadow:0 3px 12px rgba(0,0,0,.25);pointer-events:none}
      #demo-chap:empty{display:none}
      #demo-ff{position:fixed;top:58px;left:50%;transform:translateX(-50%);z-index:99999;background:#1565c0;color:#fff;font:700 20px/1 "Malgun Gothic",sans-serif;
      padding:10px 20px;border-radius:10px;pointer-events:none}
      #demo-ff:empty{display:none}
      #demo-title{position:fixed;inset:0;z-index:100000;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
      background:#141414;color:#fff;font-family:"Malgun Gothic",sans-serif;text-align:center;transition:opacity .4s}
      #demo-title .no{font-size:22px;color:#ffb37a;font-weight:700}
      #demo-title h1{margin:0;font-size:48px;letter-spacing:-1px}#demo-title p{margin:0;font-size:23px;color:#ccc;line-height:1.6}
      #demo-title ul{margin:6px 0 0;padding:0;list-style:none;font-size:24px;line-height:1.75;color:#eee;text-align:left}
      #demo-title ul li::before{content:"•";color:#f26b1d;margin-right:12px}
      #demo-title ol{margin:6px 0 0;padding-left:34px;font-size:24px;line-height:1.75;color:#eee;text-align:left}
      #demo-title ol li::marker{color:#f26b1d;font-weight:700}
      #demo-title .end{margin-top:14px;font-size:20px;color:#ffb37a}
      #demo-title i{display:inline-block;width:16px;height:16px;border-radius:50%;background:#f26b1d;box-shadow:0 0 0 7px rgba(242,107,29,.25);margin-right:14px}
      .demo-hide #demo-cap,.demo-hide #demo-ptr,.demo-hide #demo-hl,.demo-hide #demo-chap,.demo-hide #demo-ff{visibility:hidden}`;
    document.head.appendChild(st);
    for (const id of ['demo-cap', 'demo-ptr', 'demo-hl', 'demo-chap', 'demo-ff']) {
      const el = document.createElement('div'); el.id = id; document.body.appendChild(el);
    }
  }
  document.addEventListener('DOMContentLoaded', ensure);
  const $ = (id) => { ensure(); return document.getElementById(id); };
  window.__demo = {
    caption(html) { $('demo-cap').innerHTML = html; },
    pointer(x, y, tap) { const p = $('demo-ptr'); p.style.left = x + 'px'; p.style.top = y + 'px'; p.classList.toggle('tap', !!tap); },
    hl(sel, pad) {
      const box = $('demo-hl'), el = sel && document.querySelector(sel);
      if (!el) { box.style.opacity = 0; return false; }
      const r = el.getBoundingClientRect(), p = pad == null ? 6 : pad;
      Object.assign(box.style, { left: (r.left - p) + 'px', top: (r.top - p) + 'px', width: (r.width + 2 * p) + 'px', height: (r.height + 2 * p) + 'px', opacity: 1 });
      return true;
    },
    chap(text) { $('demo-chap').textContent = text || ''; },
    ff(text) { $('demo-ff').textContent = text || ''; },
    hide(on) { document.documentElement.classList.toggle('demo-hide', !!on); },
    title(h, sub, no, items, numbered) {
      let el = document.getElementById('demo-title');
      if (!h) { if (el) { el.style.opacity = 0; setTimeout(() => el.remove(), 450); } return; }
      if (!el) { el = document.createElement('div'); el.id = 'demo-title'; document.body.appendChild(el); }
      const tag = numbered ? 'ol' : 'ul';
      el.innerHTML = (no ? `<div class="no">${no}</div>` : '') + `<h1><i></i>${h}</h1>` + (sub ? `<p>${sub}</p>` : '') +
        (items && items.length ? `<${tag}>${items.map((x) => `<li>${x}</li>`).join('')}</${tag}>` : '');
    }
  };
})();
"""

STEPS = ["공간 고르기·내 키", "사진 찍기", "PC가 배치도 만들기", "배치도 확인·고치기", "촬영 핀 따라 찍기", "3D로 보기"]


class Demo:
    def __init__(self, page, out):
        self.page, self.out = page, out
        self.t0 = time.monotonic()
        self.fast = []          # 빨리 감을 구간 [(시작 초, 끝 초)]
        self.chapters = []      # [(녹화 초, 제목)]
        self.shots = 0

    def now(self):
        return time.monotonic() - self.t0

    def pause(self, s):
        self.page.wait_for_timeout(int(s * 1000))

    def js(self, code, arg=None):
        return self.page.evaluate(code, arg)

    @staticmethod
    def chars(*texts):
        return sum(len(re.sub(r"<[^>]+>|\s", "", t or "")) for t in texts)

    def read_time(self, *texts):
        return 1.2 + self.chars(*texts) / READ_CPS

    def card_time(self, *texts):
        """제목 카드는 훑어보는 것이라 자막보다 빨리(뒤에서 하나씩 다시 설명한다). 4~9초."""
        return min(9.0, max(4.0, 2.5 + self.chars(*texts) / 14))

    def say(self, text, sub="", hold=None, min_s=2.8):
        """자막을 띄우고 읽을 만큼 기다린다(hold를 주면 그만큼)."""
        self.js("([a, b]) => __demo.caption(a + (b ? '<small>' + b + '</small>' : ''))", [text, sub])
        self.pause(hold if hold is not None else max(min_s, self.read_time(text, sub)))

    def hl(self, selector=None, pad=6):
        """설명하는 부분을 주황 테두리로 짚는다(나머지는 살짝 어둡게). None이면 끈다."""
        if selector:
            # 화면 가운데로 굴린다: 가장자리에 걸치면 위에 붙은 머리줄(sticky)이 카드 윗부분을 가렸다(첫 녹화)
            moved = self.js("""(s) => { const el = document.querySelector(s); if (!el || el.closest('.scancap')) return false;
              const r = el.getBoundingClientRect(); if (r.top > 110 && r.bottom < innerHeight - 120) return false;
              el.scrollIntoView({block: 'center'}); return true; }""", selector)
            if moved:
                self.pause(0.4)
        ok = self.js("([s, p]) => __demo.hl(s, p)", [selector, pad])
        self.pause(0.4)
        return ok

    def chapter(self, i, sub, items):
        """단계 제목 카드. i는 1부터."""
        title = STEPS[i - 1]
        self.chapters.append((self.now(), f"{i}. {title}"))
        self.hl(None)
        self.js("() => __demo.caption('')")
        self.js("([h, s, no, it]) => __demo.title(h, s, no, it)", [title, sub, f"{i} / {len(STEPS)} 단계", items])
        self.js("(t) => __demo.chap(t)", f"{i}/{len(STEPS)} · {title}")
        self.pause(self.card_time(title, sub, *items))
        self.js("() => __demo.title(null)")
        self.pause(0.7)

    def card(self, h, sub, items=(), mark=None, numbered=False):
        """단계 밖의 제목 카드(처음·준비·끝)."""
        if mark:
            self.chapters.append((self.now(), mark))
        self.js("([h, s, it, n]) => __demo.title(h, s, '', it, n)", [h, sub, list(items), numbered])
        self.pause(self.card_time(h, sub, *items))

    def point(self, xy, tap=False):
        self.js("([x, y, t]) => __demo.pointer(x, y, t)", [xy[0], xy[1], tap])

    def center(self, selector):
        loc = self.page.locator(selector).first
        loc.scroll_into_view_if_needed()
        b = loc.bounding_box()
        return (b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)

    def tap(self, selector=None, xy=None, hold=1.0):
        """손가락 표시가 천천히 가서(0.8초) 잠깐 멈췄다가 누른다."""
        if xy is None:
            xy = self.center(selector)
        self.point(xy)
        self.pause(hold)
        self.point(xy, True)
        self.page.mouse.click(*xy)
        self.pause(0.25)
        self.point(xy)
        self.pause(0.5)

    def drag(self, start, dx, dy, steps=40):
        self.point(start)
        self.pause(1.0)
        self.point(start, True)
        self.page.mouse.move(*start)
        self.page.mouse.down()
        for k in range(1, steps + 1):
            x, y = start[0] + dx * k / steps, start[1] + dy * k / steps
            self.page.mouse.move(x, y)
            self.js("([x, y]) => { const p = document.getElementById('demo-ptr'); p.style.transition = 'none'; p.style.left = x + 'px'; p.style.top = y + 'px'; }", [x, y])
            self.page.wait_for_timeout(45)
        self.page.mouse.up()
        self.js("() => { document.getElementById('demo-ptr').style.transition = ''; }")
        self.point((start[0] + dx, start[1] + dy))
        self.pause(0.6)

    def wait_until(self, js, real="", timeout=240):
        """조건이 참이 될 때까지 기다린다. 3초 넘게 기다렸으면 그 구간은 영상에서 빨리 감고, 그동안 화면에 표시한다."""
        if self.page.evaluate(js):           # 이미 됐으면 '빨리 감기' 표시가 번쩍이지 않게
            return
        a = self.now()
        self.js("(t) => __demo.ff(t)", "⏩ 빨리 감기" + (f" · 실제로는 {real}" if real else ""))
        self.page.wait_for_function(js, timeout=timeout * 1000, polling=500)
        self.js("() => __demo.ff('')")
        if self.now() - a > 3:
            self.fast.append((a + 1.0, self.now() - 0.8))

    def snap(self, name, anchor=None, show_pin=False):
        """단계별 화면(README 표). 영상용 자막·테두리는 빼고 찍는다.
        anchor를 주면 그 부분 윗변이 위에 붙은 머리줄 바로 아래 오게 굴린 뒤 찍는다(가운데로 굴린 채 찍으면 머리줄이 윗부분을 가렸다)."""
        self.shots += 1
        snap_page(self.page, self.out / "steps" / f"{self.shots:02d}-{name}.png", anchor, show_pin)


def snap_page(page, path, anchor=None, show_pin=False):
    """show_pin: 핀 목록(따로 굴러가는 칸) 안에서 고른 핀 카드 아랫변(미리보기 그림)이 보이게 굴린다."""
    path.parent.mkdir(parents=True, exist_ok=True)
    if anchor:
        page.evaluate("""(s) => { const el = document.querySelector(s); if (!el) return;
          const top = document.querySelector('header.top'), h = top ? top.getBoundingClientRect().bottom : 0;
          scrollTo(0, scrollY + el.getBoundingClientRect().top - h - 12); }""", anchor)
        page.wait_for_timeout(400)
    if show_pin:
        page.evaluate("""() => { const li = document.querySelector('#pin-list .pin-item.is-selected'); if (li) li.scrollIntoView({block: 'end'}); }""")
        page.wait_for_timeout(400)
    page.evaluate("() => { if (window.__demo) __demo.hide(true); const t = document.getElementById('toast'); if (t) t.hidden = true; }")
    page.screenshot(path=str(path))
    page.evaluate("() => window.__demo && __demo.hide(false)")

    def step_text(self):
        """찍기 화면 위쪽 안내 문장(앱이 띄운 그대로) → (본문, 작은 글씨)."""
        return self.js("""() => { const el = document.querySelector('.scancap__step'); if (!el) return ['', ''];
          const c = el.cloneNode(true), sm = c.querySelector('small'); const tip = sm ? sm.textContent : ''; if (sm) sm.remove();
          return [c.textContent.trim(), tip.trim()]; }""")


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
                browser = p.chromium.launch(channel=ch, headless=not args.show, args=GL_ARGS[args.gl])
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
        page.on("dialog", lambda dlg: dlg.accept())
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
        script(d, page, photos, args)
        fast, chapters, t0 = d.fast, d.chapters, d.t0
        cdp.send("Page.stopScreencast")
        ctx.close()
        browser.close()
    print(f"녹화 {frames[-1][0] - t0:.0f}초, 프레임 {len(frames)}장, 빨리 감기 {len(fast)}구간 → 만드는 중")
    encode(frames, t0, out, fast, chapters, args)


def script(d, page, photos, args):
    """영상 내용. 자막은 사람이 보고 그대로 따라 할 수 있게: 무엇을 누르는지 + 왜/무엇을 보면 되는지."""
    n_photos = len(photos)
    d.card("방로그 스캔 사용법", "휴대폰으로 방 사진 12~16장을 찍으면<br>위에서 본 배치도 · 촬영 자리(핀) · 3D를 만들어요", mark="처음")
    d.card("준비물", "", [
        "NVIDIA 그래픽카드가 있는 Windows PC + 휴대폰",
        "PC에서 <b>start.bat</b>을 켜면 화면에 QR이 나와요",
        "휴대폰으로 QR을 찍으면 이 앱이 열려요",
        "이 영상은 PC 화면으로 같은 과정을 보여 줘요(합성 방 사진)"])
    d.js("() => __demo.title(null)")
    d.pause(0.7)

    # ── 1. 공간 고르기·내 키
    d.chapter(1, "찍기 전에 이 집에 어떤 공간이 있는지와 내 키를 알려 줘요", [
        "방·거실·화장실…의 개수를 고르고", "내 키를 넣어요(도면 크기를 정하는 데 써요)"])
    d.hl("#space-picker")
    d.say("이 집에 있는 공간을 골라요", "공간 이름 옆 − / + 로 개수를 정해요. 원룸이면 '방 1개'만 그대로 두면 돼요")
    d.hl('[data-action="start-home"]')
    d.say("다 골랐으면 '이 공간들로 시작'", "공간마다 따로 찍고, 나중에 집 전체 배치도로 이어 줘요", min_s=2.5)
    d.tap('[data-action="start-home"]')
    d.hl(None)
    d.pause(1.0)
    d.hl(".field")
    d.say("내 키를 cm로 넣어요", "휴대폰을 든 높이(키 × 0.87)로 사진 속 방의 실제 크기를 어림해요. 키가 틀리면 도면도 그만큼 크거나 작게 나와요")
    d.tap("#user-height", hold=0.6)
    page.locator("#user-height").fill("")
    page.keyboard.type(str(args.height), delay=260)
    page.locator("#user-height").dispatch_event("change")
    d.pause(1.2)
    d.hl(None)
    d.snap("공간-카드")

    # ── 2. 사진 찍기
    d.chapter(2, "휴대폰을 <b>가로</b>로 들고, 화면 위쪽 안내를 한 장씩 따라 해요", [
        "처음 6장은 정해진 순서: 문 앞에서 3장 → 반대쪽 끝에서 3장",
        "사진끼리 1/3쯤 겹치게(왼쪽 흐린 사진에 맞추기)",
        f"6장째부터 PC가 안 찍힌 벽과 다음에 설 자리(★)를 알려 줘요 · 보통 12~16장"])
    d.hl('[data-action="scan"]')
    d.say("'사진 여러 장으로 찍기'를 눌러요", "휴대폰 카메라 화면이 열려요. 처음 한 번은 카메라 허용을 눌러 주세요")
    d.tap('[data-action="scan"]')
    d.hl(None)
    page.wait_for_selector(".scancap__shutter")
    d.js("(u) => __fakeCam.show(u)", "/__demo/0.jpg")
    d.pause(1.5)
    d.hl(".scancap__step")
    d.say("위쪽 글씨 = 지금 찍을 것", "번호 순서대로 그대로 따라 하면 돼요")
    d.hl(".scancap__map")
    d.say("오른쪽 위 그림 = 설 자리와 찍을 방향", "빨간 점 '나'가 설 자리, 주황 부채꼴이 휴대폰을 향할 쪽이에요. 그림 아래쪽이 문이에요")
    d.hl(".scancap__count")
    d.say("찍은 장수", "8장부터 '다 찍었어요'를 누를 수 있어요")
    d.snap("찍기-안내")
    n_check = min(6, n_photos)
    for i in range(n_photos):
        if i > 0:
            d.js("(u) => __fakeCam.show(u)", f"/__demo/{i}.jpg")
            d.pause(0.9)
        main, tip = d.step_text()
        # 새로 알려 줄 게 있는 장(첫 장·겹치기·자리 옮기기·★ 따라 찍기)은 자세히, 같은 동작을 되풀이하는 장은 안내 문장만,
        # 9장째부터는 짧게(첫 녹화는 모든 장을 자세히 읽어 사진 찍기만 4분 20초였다)
        if i in (2, 4, 5, 7):
            d.hl(".scancap__step")
            d.say(main, "", min_s=3.0)
            d.hl(None)
            d.tap(".scancap__shutter", hold=0.6)
        elif i in (0, 1, 3, 6):
            if i == 1:
                d.hl(".scancap__ghost", pad=2)
                d.say("왼쪽 흐린 부분 = 방금 찍은 사진의 오른쪽 끝",
                      "지금 화면이 이 흐린 부분과 겹치도록 몸을 돌린 뒤 찍어요. 사진끼리 겹쳐야 PC가 이어 붙일 수 있어요")
            if i == 3:
                d.hl(".scancap__map")
                d.say("4번째부터는 자리를 옮겨요", "방 반대쪽 끝까지 걸어가서 문 쪽을 봐요. 선 자리가 달라야 PC가 거리를 잴 수 있어요")
            d.hl(".scancap__step")
            d.say(main, tip)
            if i == 0:
                d.hl(".scancap__shutter")
                d.say("둥근 버튼을 눌러 찍어요", "흔들리지 않게 잠깐 멈췄다가 눌러요", min_s=2.5)
            d.hl(None)
            d.tap(".scancap__shutter", hold=0.8)
        else:
            d.say(f"같은 방법으로 계속 찍어요 ({i + 1}/{n_photos})", "★ 자리에서 화살표 쪽 · 옆 사진과 겹치게", hold=2.6)
            d.tap(".scancap__shutter", hold=0.5)
        d.pause(0.6)
        if i + 1 == n_check:
            d.say("6장을 찍으면 PC가 지금까지 사진으로 방을 확인해요", "20초쯤 걸려요. 그동안 계속 찍어도 돼요", min_s=3)
            d.wait_until("() => !!document.querySelector('.scancap__map line[stroke=\"#e53935\"], .scancap__map line[stroke=\"#2e9e4f\"]')",
                         real="약 20초")
            d.pause(0.8)
            d.snap("확인-지도")
            d.tap(".scancap__map", hold=0.8)
            d.pause(0.6)
            d.hl(".scancap__map", pad=4)
            d.say("확인 지도(누르면 크게): 초록 벽 = 찍힌 곳, 빨간 벽 = 아직 안 찍힌 곳", "작은 숫자는 지금까지 사진을 찍은 자리예요")
            d.say("★ = 다음에 설 자리, 화살표 = 찍을 방향", "★ 자리에 가서 화살표 쪽 빨간 벽을 2~3장, 옆 사진과 겹치게 찍어요")
            d.hl(None)
            d.tap(".scancap__map", hold=0.6)
            d.pause(0.6)
        if i + 1 == 9:
            d.say("3장마다 다시 확인해서 지도가 새로 바뀌어요", "빨간 벽이 거의 없어지면 충분해요", min_s=3)
    d.pause(0.8)
    d.hl('[data-sc="done"]')
    d.say("다 찍었으면 '다 찍었어요'", "확인 지도의 벽이 대부분 초록이면 충분해요. 보통 12~16장")
    d.tap('[data-sc="done"]')
    d.hl(None)

    # ── 3. PC가 배치도 만들기
    d.chapter(3, "찍은 사진은 PC로 가요. PC가 방을 3D로 세워 배치도를 만들어요", [
        "사진 → 3D(VGGT) → 바닥·벽·가구 찾기 → AI가 가구 이름 붙이기", "보통 1분 안쪽이에요"])
    d.say("PC가 만드는 중이에요", "다 되면 저절로 다음 화면(방 맞추기)으로 넘어가요", min_s=3)
    d.snap("만드는-중")
    d.wait_until("() => window.BLApp && BLApp.state.step === 'edit'", real="약 1분", timeout=600)
    d.pause(1.0)

    # ── 4. 배치도 확인·고치기
    d.chapter(4, "AI가 어림한 결과라 틀린 곳이 있을 수 있어요. 실제 방과 맞춰 줘요", [
        "벽·가구 자리가 맞는지 보고", "가구는 끌어서 옮기고, 눌러서 종류·이름을 고쳐요", "잘못 건드리면 '되돌리기'"])
    d.hl(".plan-wrap")
    d.say("위에서 내려다본 배치도예요", "굵은 선 = 벽, 이름 붙은 네모 = 가구(AI 추정). 모서리의 주황 점을 끌면 방 모양이 바뀌어요")
    d.hl(None)
    d.snap("배치도", anchor=".plan-wrap")
    bed = d.js("() => BLApp.state.room.furniture.findIndex((f) => f.type === 'bed')")
    if bed < 0:
        bed = 0
    fsel = f'#plan [data-kind="furniture"][data-i="{bed}"]'
    d.tap(fsel)
    d.pause(0.6)
    d.hl("#inspector")
    d.say("가구를 누르면 옆에 자세한 칸이 나와요", "종류가 틀렸으면 '종류'에서 바꾸고, 이름도 고칠 수 있어요")
    d.hl(None)
    d.say("가구는 끌어서 옮겨요", "실제 방에서 놓인 자리와 맞춰 줘요", min_s=2.5)
    d.drag(d.center(fsel), 70, 0)
    d.pause(0.8)
    d.hl('[data-action="undo"]')
    d.say("잘못 옮겼으면 '되돌리기'", "키보드 Ctrl+Z도 돼요", min_s=2.5)
    d.tap('[data-action="undo"]')
    d.pause(0.8)
    d.hl('[data-action="go-pins"]')
    d.say("다 맞췄으면 '이 도면으로 촬영 핀 계산'", "이 배치도로 사진 찍을 자리를 계산해요", min_s=2.5)
    d.tap('[data-action="go-pins"]')
    d.hl(None)
    d.pause(1.2)

    # ── 5. 촬영 핀 따라 찍기
    d.chapter(5, "이사 들어갈 때 방 상태를 빠짐없이 사진으로 남기는 자리예요", [
        "주황 핀 = 방 전체(벽·바닥·가구 앞면)",
        "파란 핀 = 가까이 볼 곳(옷장 안·설비·천장 모서리)",
        "카드마다 서는 곳 · 바라볼 것 · 드는 법 · 확인할 것"])
    cov = d.js("() => [...document.querySelectorAll('#coverage .cov b')].map((b) => b.textContent)")
    d.hl("#coverage")
    if len(cov) >= 3:
        d.say(f"핀대로 다 찍으면 벽 {cov[0]} · 바닥 {cov[1]} · 가구 앞면 {cov[2]}가 사진에 담겨요", "가구 뒤처럼 어느 자리에서도 안 보이는 곳은 빠져요")
    d.hl("#plan-pins")
    d.say("도면의 번호 = 찍을 자리와 순서", "부채꼴이 휴대폰을 향할 방향이에요. 주황은 방 전체, 파란 점선은 가까이 찍을 곳")
    d.hl(None)
    d.snap("핀", anchor="#coverage")
    first = "#pin-list .pin-item:first-child"
    info = d.js("""(s) => { const li = document.querySelector(s); if (!li) return null;
      const row = (k) => { const dt = [...li.querySelectorAll('.pin-guide dt')].find((x) => x.textContent === k); return dt ? dt.nextElementSibling.textContent.trim() : ''; };
      return { no: li.querySelector('.pin-item__num').textContent, label: li.querySelector('h4').firstChild.textContent.trim(),
        stand: row('서는 곳'), target: row('바라볼 것'), hold: row('들기'),
        checks: [...li.querySelectorAll('.checks li')].map((x) => x.textContent).slice(0, 3) }; }""", first)
    if info:
        d.hl(first)
        d.say(f"{info['no']}번 핀: {info['label']}", "위에서부터 번호 순서대로 따라가면 돼요")
        d.hl(first + " .pin-guide > div:nth-child(1)", pad=4)
        d.say(f"서는 곳 — {info['stand']}", f"도면의 {info['no']}번 자리예요")
        d.hl(first + " .pin-guide > div:nth-child(2)", pad=4)
        d.say(f"바라볼 것 — {info['target']}", "휴대폰을 이쪽으로 향해요")
        d.hl(first + " .pin-guide > div:nth-child(3)", pad=4)
        d.say(f"들기 — {info['hold']}", "가슴 높이 = 키 × 0.72쯤. 1×는 기본 카메라 배율이에요")
        if info["checks"]:
            d.hl(first + " .pin-guide > div:nth-child(4)", pad=4)
            d.say("확인할 것 — " + " · ".join(info["checks"]), "흠이 보이면 손가락이나 자를 옆에 대고 가까이 한 장 더 찍어요")
        d.hl(None)
    special = "#pin-list .pin-item.special"
    if page.locator(special).count():
        label = d.js("(s) => document.querySelector(s + ' h4').firstChild.textContent.trim()", special)
        d.tap(special)
        d.pause(0.8)
        d.hl(special)
        d.say(f"파란 핀은 가까이 볼 곳 — {label}", "안쪽의 청결·곰팡이·파손 같은 상태를 확인하는 사진이에요")
        d.hl(None)
        d.js("() => { const c = document.querySelector('#pin-list .pin-item.is-selected canvas'); if (c) c.scrollIntoView({block: 'center', behavior: 'smooth'}); }")
        d.pause(1.6)
        d.hl("#pin-list .pin-item.is-selected canvas", pad=4)
        d.say("핀을 누르면 그 자리에서 찍힐 모습을 미리 보여 줘요", "이 그림처럼 담기게 서서 찍으면 돼요")
        d.hl(None)
        d.snap("핀-미리보기", anchor=".pins-grid", show_pin=True)

    # ── 6. 3D로 보기
    d.chapter(6, "실제 사진에서 나온 점 구름 위에 가구 상자를 올려 보여 줘요", [
        "끌어서 돌려 보고", "핀 번호를 누르면 그 자리에서 보이는 모습"])
    d.tap('[data-step="view"]')
    # 점 구름을 받아 그릴 때까지(이 PC 그래픽카드로 몇 초). 다 그려진 화면이 한 번 나온 뒤에 설명한다
    d.wait_until("() => !!document.querySelector('#view3d canvas') && document.querySelectorAll('#view-pinbar button').length > 0", real="몇 초")
    page.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))")
    d.pause(1.5)
    box = page.locator("#view3d").bounding_box()
    cx, cy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    d.say("끌어서 방을 돌려 봐요", "점 하나하나가 찍은 사진에서 나온 실제 색이에요", hold=1.2)
    d.drag((cx - 80, cy), 200, 24, steps=40)
    d.say("끌어서 방을 돌려 봐요", "점 하나하나가 찍은 사진에서 나온 실제 색이에요", min_s=2.5)
    d.snap("3D")
    pins = page.locator("#view-pinbar button")
    if pins.count() > 2:
        d.hl("#view-pinbar")
        d.say("핀 번호를 누르면 그 자리에서 보이는 모습", "찍기 전에 어디를 향할지 미리 볼 수 있어요")
        d.hl(None)
        d.tap("#view-pinbar button >> nth=1")
        d.pause(2.5)
        d.snap("3D-핀-시점")
        d.tap("#view-pinbar button >> nth=0")
        d.pause(1.5)
    d.js("() => { __demo.caption(''); __demo.chap(''); }")
    d.card("정리", args.end, STEPS, mark="정리", numbered=True)
    d.pause(1.5)


def encode(frames, t0, out, fast, chapters, args, fps=25):
    """프레임(시각, jpeg) → 일정한 초당 25장 영상. 기다린 구간은 FF_RATE배 빨리 감는다 → demo.mp4, chapters.json, README용 작은 gif."""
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
                return out_t + (t - a) / FF_RATE
            out_t += (b - a) / FF_RATE
            last = b
        return out_t + (t - last)

    times = [warp(t - t0) for t, _ in frames]
    n_out = int(times[-1] * fps) + fps // 2
    mp4 = out / "demo.mp4"
    W, H = args.size
    proc = subprocess.Popen([ff, "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(fps), "-c:v", "mjpeg", "-i", "-",
                             # jpeg 프레임은 색 범위가 full(pc)이라 그대로 두면 yuvj420p가 된다 → 일반(tv) 범위로 바꿔 어느 브라우저에서나 재생
                             "-vf", f"scale={W}:{H}:force_original_aspect_ratio=decrease:in_range=pc:out_range=tv,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:white",
                             "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", "-preset", "slow", "-movflags", "+faststart", str(mp4)],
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
    total = n_out / fps
    marks = [{"t": round(warp(t), 1), "title": title} for t, title in chapters]
    (out / "chapters.json").write_text(json.dumps({"duration": round(total, 1), "chapters": marks}, ensure_ascii=False, indent=1), encoding="utf-8")
    gif = out / "demo.gif"
    # README에 바로 보이는 gif: GitHub가 10 MB 넘는 그림은 잘 안 보여 주므로 빨리 감은 미리보기(가로 600, 초당 5장, 128색)
    vf = (f"setpts=PTS/{args.gif_speed},fps=5,scale={args.gif_width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];"
          "[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle")
    subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(mp4), "-vf", vf, str(gif)], check=True)
    print(f"영상 {total / 60:.1f}분, 단계 {len(marks)}개")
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
    ap.add_argument("--gif-speed", type=float, default=6.0, help="README gif를 몇 배 빨리(미리보기라 영상보다 빠르게)")
    ap.add_argument("--end", default="시작하기: wonsang03.github.io/ai-practice-assignments/Project/")
    ap.add_argument("--show", action="store_true", help="브라우저 창을 띄워서(기본은 화면 없이)")
    ap.add_argument("--gl", choices=sorted(GL_ARGS), default="gpu", help="3D 그리기: gpu(기본) 또는 soft(그래픽카드 없는 PC)")
    args = ap.parse_args()
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    run(args)


if __name__ == "__main__":
    main()
