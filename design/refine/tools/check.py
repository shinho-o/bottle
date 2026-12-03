# 스크린샷 + 겹침·넘침·대비 검사
#   python design/refine/tools/check.py            (전부)
#   python design/refine/tools/check.py home turn  (일부 화면만)
# 필요: pip install playwright, 설치된 Chrome. file:// 로 연다(글꼴은 CDN이라 인터넷 필요).
import json
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "shots"
SCREENS = ["home", "match", "turn", "turn-sd", "verdict", "verdict-fail", "result",
           "rank-vs", "rank-mine", "rank-week", "me", "rank-loading", "rank-empty"]
SMALL = ["home", "turn"]  # 360x740 추가 촬영
only = sys.argv[1:]

AUDIT = r"""
() => {
  const app = document.getElementById('app');
  const W = innerWidth, H = innerHeight;
  const vis = (el) => {
    if (el.closest('[hidden]') || el.closest('svg[width="0"]') || el.closest('.viewer')) return false;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const label = (el) => {
    const t = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 18);
    return el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') +
      (typeof el.className === 'string' && el.className ? '.' + el.className.split(' ')[0] : '') + (t ? `"${t}"` : '');
  };
  // 스크롤 영역에 가려진 부분은 잘린 뒤의 사각형으로 본다
  const clipRect = (el) => {
    let r = el.getBoundingClientRect();
    r = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowY;
      if (o !== 'visible') {
        const q = p.getBoundingClientRect();
        r = { l: Math.max(r.l, q.left), t: Math.max(r.t, q.top), r: Math.min(r.r, q.right), b: Math.min(r.b, q.bottom) };
      }
    }
    return r;
  };
  const out = { overflowX: [], overlap: [], clippedText: [], cutAtFold: [], contrast: [], minContrast: null, fonts: [] };

  // 1) 가로 넘침
  if (document.documentElement.scrollWidth > W) out.overflowX.push(`document ${document.documentElement.scrollWidth} > ${W}`);
  const all = [...app.querySelectorAll('*')].filter((el) => !el.closest('svg') || el.tagName === 'svg').filter(vis);
  for (const el of all) {
    const r = el.getBoundingClientRect();
    if (r.right > W + 0.5 || r.left < -0.5) out.overflowX.push(label(el));
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible' && !el.matches('.scroll,.app,.cam,.bar,.meter,.hero,li'))
      out.clippedText.push(label(el));
  }

  // 2) 겹침: 글자·아이콘·버튼 같은 "잎" 요소끼리, 서로 조상-자손이 아닌데 사각형이 겹치면 문제
  const leaves = all.filter((el) => {
    if (el.dataset.audit === 'bg' || el.closest('[data-audit="bg"]')) return false;
    if (el.tagName === 'svg' || el.tagName === 'IMG') return true;
    return [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  });
  const textRect = (el) => {
    if (el.tagName === 'svg') return clipRect(el);
    if (el.tagName === 'IMG') {  // 그림 자산은 정사각 틀 안 여백을 빼고 실제 그려진 범위로 본다 (data-inset: 위 오른쪽 아래 왼쪽 비율)
      const q = el.getBoundingClientRect(), c = clipRect(el);
      const [t, r, b, l] = (el.dataset.inset || '0 0 0 0').split(' ').map(Number);
      return { l: Math.max(q.left + q.width * l, c.l), t: Math.max(q.top + q.height * t, c.t), r: Math.min(q.right - q.width * r, c.r), b: Math.min(q.bottom - q.height * b, c.b) };
    }
    const range = document.createRange();
    let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.textContent.trim()) continue;
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) { l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); }
    }
    const c = clipRect(el);
    return { l: Math.max(l, c.l), t: Math.max(t, c.t), r: Math.min(r, c.r), b: Math.min(b, c.b) };
  };
  const rects = leaves.map((el) => [el, textRect(el)]).filter(([, r]) => r.r - r.l > 0.5 && r.b - r.t > 0.5);
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
    const [a, ra] = rects[i], [b, rb] = rects[j];
    if (a.contains(b) || b.contains(a)) continue;
    const w = Math.min(ra.r, rb.r) - Math.max(ra.l, rb.l), h = Math.min(ra.b, rb.b) - Math.max(ra.t, rb.t);
    if (w > 1 && h > 1) out.overlap.push(`${label(a)} x ${label(b)} (${w.toFixed(1)}x${h.toFixed(1)})`);
  }
  // 글자가 자기 상자(버튼·칸) 밖으로 나가는지
  for (const [el, r] of rects) {
    const box = el.closest('.btn,.row,.card,.tab,.seg a,.hero,.panel,.cam-chip');
    if (!box || el.tagName === 'IMG') continue;
    const q = box.getBoundingClientRect();
    if (r.l < q.left - 0.5 || r.r > q.right + 0.5) out.overflowX.push('밖으로: ' + label(el));
  }

  // 3) 접히는 선(스크롤 영역 아래)에서 잘린 요소 — 스크롤이라 오류는 아니고 참고용
  for (const el of leaves) {
    const r = el.getBoundingClientRect(), c = clipRect(el);
    if (c.b - c.t > 0.5 && c.b < r.bottom - 1) out.cutAtFold.push(label(el));
  }

  // 4) 대비: 글자색을 실제 바탕(조상 배경을 차례로 합성)과 비교
  const parse = (s) => { let m = s.match(/-?[\d.]+(e-?\d+)?/g).map(Number); if (s.startsWith('color(')) m = [m[0] * 255, m[1] * 255, m[2] * 255, ...m.slice(3)]; return m.length >= 4 ? m : [...m, 1]; };
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
  const over = (f, b) => { const a = f[3]; return [0, 1, 2].map((i) => f[i] * a + b[i] * (1 - a)).concat(1); };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const bgOf = (el) => {
    const stack = [];
    for (let p = el; p; p = p.parentElement) {
      if (p.dataset && p.dataset.auditBg) { stack.push(hex(p.dataset.auditBg)); break; }
      const c = parse(getComputedStyle(p).backgroundColor);
      if (c[3] > 0) { stack.push(c); if (c[3] === 1) break; }
    }
    let base = [255, 255, 255, 1];
    for (const c of stack.reverse()) base = over(c, base);
    return base;
  };
  let min = 99;
  for (const el of leaves) {
    if (el.tagName === 'svg' || el.tagName === 'IMG') continue;
    const cs = getComputedStyle(el);
    const bg = bgOf(el);
    const fg = over(parse(cs.color), bg);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
    if (ratio < min) { min = ratio; out.minContrast = `${ratio.toFixed(2)}:1 ${label(el)}`; }
    if (ratio < need) out.contrast.push(`${ratio.toFixed(2)}:1 < ${need} ${label(el)}`);
  }
  out.fonts = ['600 16px "Pretendard Variable"', '700 16px "Barlow Condensed"'].map((f) => `${f}: ${document.fonts.check(f, '가1')}`);
  return out;
}
"""

report = {}
fails = 0
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    for w, h, screens in [(390, 844, SCREENS), (360, 740, SMALL)]:
        ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2)
        page = ctx.new_page()
        for s in screens:
            if only and s not in only:
                continue
            page.goto((ROOT / "index.html").as_uri() + "#" + s)
            page.reload()
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(1700)  # 진입 움직임이 끝난 뒤
            name = s + ("" if w == 390 else f"-{w}")
            page.screenshot(path=str(SHOTS / f"{name}.png"))
            r = page.evaluate(AUDIT)
            report[name] = r
            bad = len(r["overflowX"]) + len(r["overlap"]) + len(r["clippedText"]) + len(r["contrast"])
            fails += bad
            print(f"{name:18s} 넘침 {len(r['overflowX'])} 겹침 {len(r['overlap'])} 글자잘림 {len(r['clippedText'])} "
                  f"대비미달 {len(r['contrast'])} | 최소 대비 {r['minContrast']} | 접힘 {len(r['cutAtFold'])}")
            for k in ("overflowX", "overlap", "clippedText", "contrast"):
                for item in r[k]:
                    print("    !", k, item)
        ctx.close()
    browser.close()
(ROOT / "audit.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
print("문제 합계:", fails)
