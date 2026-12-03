# 시안 스크린샷: python design/directions/shared/shoot.py [a b c]
# 필요: pip install playwright, 설치된 Chrome. design/directions 폴더를 http.server 로 띄우지 않고 file:// 로 연다.
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
SHOTS = ROOT / "shots"
FILES = {p.name[0]: p for p in ROOT.glob("[abc]-*.html")}
SCREENS = ["home", "turn", "result", "rank"]
which = sys.argv[1:] or sorted(FILES)

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel="chrome")
    for key in which:
        path = FILES[key]
        for w, h, screens in [(390, 844, SCREENS), (360, 740, ["home"])]:
            ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=2)
            page = ctx.new_page()
            for s in screens:
                page.goto(path.as_uri() + "#" + s)
                page.reload()  # 해시만 바뀌면 애니메이션이 다시 돌지 않으므로 새로 연다
                page.evaluate("document.fonts.ready")
                page.wait_for_timeout(1800)  # 진입 애니메이션이 끝난 뒤
                suffix = "" if w == 390 else f"-{w}"
                out = SHOTS / f"{path.stem}-{s}{suffix}.png"
                page.screenshot(path=str(out))
                print(out.relative_to(ROOT.parent.parent))
            ctx.close()
    browser.close()
