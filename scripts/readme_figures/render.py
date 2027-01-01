"""The README's three figures, in Chinese and English, and the website's share image: photographs of the website itself.

Usage: uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py [hero pipeline retrieval share]

`hero` plays the demo on the first screen and keeps it as an animated WebP; `pipeline` is the page's picture of the way
from a save to a reminder; `retrieval` is its chart. Each comes twice: `-phone` is the page as a phone lays it out, which
the README shows below 600px, where the wide one would be too small to read. Nothing is drawn here, so the README and the
page cannot disagree.
What the page shows comes from lecture.mjs (the videos), scores.mjs (the chart's dots) and
../store_figures/render.py (the extension's own pages).
"""

import asyncio
import functools
import http.server
import io
import shutil
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "assets" / "v2"
CURSOR = """() => {
  const c = document.createElement("div");
  c.id = "cursor";
  c.innerHTML = '<svg viewBox="0 0 24 24" width="30"><path d="M5 2l14.5 11.5-6.4.8L9.5 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  c.style.cssText = "position:fixed;z-index:99;left:0;top:0;filter:drop-shadow(0 2px 3px rgba(0,0,0,.4))";
  document.body.append(c);
}"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve(folder: Path) -> str:
    shutil.copytree(ROOT / "site", folder, dirs_exist_ok=True)
    for name in ("gull.js", "marks.js", "icons/icon128.png"):
        shutil.copy(ROOT / "extension" / name, folder)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(folder)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/"


async def still(page, selector: str, pad: int) -> Image.Image:
    """An element with some of its surroundings."""
    box = await page.locator(selector).bounding_box()
    shot = await page.screenshot(clip={"x": box["x"] - pad, "y": box["y"] - pad, "width": box["width"] + 2 * pad, "height": box["height"] + 2 * pad}, full_page=True)
    return Image.open(io.BytesIO(shot)).convert("RGB")


async def hero(page, name: str, width: int) -> None:
    """Save it; months later another video, and the card; back at the second. A pointer shows what is pressed."""
    await page.add_style_tag(content=".nav, .pitch, .say, .sites { visibility: hidden !important; } button { outline: none !important; } body { background: #fff; } .hero { padding-top: 90px !important; }")
    if name.endswith("-phone"):  # the video page without its neighbours, the card over it as on a computer
        await page.add_style_tag(content=".card { position: absolute !important; right: -8px; bottom: -18px; width: 330px !important; margin: 0 !important; } .card .bird { display: block !important; }")
    await page.evaluate(CURSOR)
    frames: list[tuple[Image.Image, int]] = []
    box = await page.locator("#window").bounding_box()
    side = 14 if name.endswith("-phone") else 22
    clip = {"x": box["x"] - side, "y": box["y"] - 14, "width": box["width"] + 2 * side, "height": box["height"] + 50}

    async def keep(ms: int) -> None:
        frames.append((Image.open(io.BytesIO(await page.screenshot(clip=clip))).convert("RGB"), ms))

    async def point(selector: str, steps: int = 7) -> None:
        to = await page.locator(selector).bounding_box()
        end = (to["x"] + to["width"] * .62, to["y"] + to["height"] * .55)
        start = await page.evaluate("() => { const r = document.getElementById('cursor').getBoundingClientRect(); return [r.left, r.top]; }")
        for i in range(1, steps + 1):
            t = 1 - (1 - i / steps) ** 2
            await page.evaluate("([x, y]) => { document.getElementById('cursor').style.translate = `${x}px ${y}px`; }", [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t])
            await keep(45)

    await page.evaluate("([x, y]) => { document.getElementById('cursor').style.translate = `${x}px ${y}px`; }", [box["x"] + box["width"] * .42, box["y"] + box["height"] * .62])
    await keep(1300)
    await point("#save")
    await keep(350)
    await page.click("#save")
    await page.wait_for_timeout(120)
    await keep(1100)
    await page.wait_for_function("document.getElementById('when').textContent.length > 4")
    await page.wait_for_timeout(420)
    await keep(1100)
    await page.wait_for_selector("#card:not([hidden])")
    for _ in range(6):
        await keep(50)
    await page.wait_for_timeout(400)
    await keep(2600)
    await point("#jump")
    await keep(350)
    await page.click("#jump")
    await page.wait_for_function("document.getElementById('caption').textContent.length > 4")
    await page.wait_for_timeout(700)
    await keep(3600)
    pictures = [f.resize((width, round(f.height * width / f.width)), Image.LANCZOS) for f, _ in frames]
    target = OUT / f"{name}.webp"
    pictures[0].save(target, "WEBP", save_all=True, append_images=pictures[1:], duration=[ms for _, ms in frames], loop=0, quality=84, method=6)
    print(target.relative_to(ROOT), pictures[0].size, len(frames), "frames", target.stat().st_size // 1024, "KB")


async def figures(browser, url: str, lang: str, phone: bool, wanted: list[str]) -> None:
    """One language, as a computer or as a phone shows it."""
    end, pad = ("-phone", 14) if phone else ("", 24)
    locale = "zh-CN" if lang == "zh" else "en-US"
    for name, selector in (("hero", ""), ("pipeline", ".browser"), ("retrieval", "#chart")):
        if name not in wanted:
            continue
        # The demo needs room for its card; the other two are the page at a phone's own width.
        size = {"width": (520 if name == "hero" else 400) if phone else 1320, "height": 900}
        context = await browser.new_context(viewport=size, device_scale_factor=2, locale=locale)
        page = await context.new_page()
        await page.goto(f"{url}?lang={lang}")
        await page.wait_for_timeout(500)
        if name == "hero":
            await hero(page, f"hero-{lang}{end}", 900 if phone else 1600)
        else:
            await page.add_style_tag(content=".nav { display: none !important; } .inside { background: #fff !important; }")
            await page.wait_for_timeout(300)
            picture = await still(page, selector, pad)
            picture.save(OUT / f"{name}-{lang}{end}.webp", "WEBP", quality=90, method=6)
            print(f"docs/assets/v2/{name}-{lang}{end}.webp", picture.size)
        await context.close()


async def main(wanted: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        url = serve(Path(tmp))
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch()
            await asyncio.gather(*(figures(browser, url, lang, phone, wanted) for lang in ("zh", "en") for phone in (False, True)))
            if "share" in wanted:
                page = await browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1, locale="zh-CN")
                await page.goto(f"{url}?lang=zh")
                await page.add_style_tag(content=""".nav, .cta, .fine, .say, .rail { display: none !important; } .hero { grid-template-columns: 392px minmax(0, 1fr) !important;
                    gap: 40px !important; max-width: none !important; height: 630px; padding: 0 0 0 54px !important; } .pitch h1 { font-size: 46px; } .pitch h1 br { display: inline !important; }
                    .page { grid-template-columns: minmax(0, 1fr) !important; } .window { margin-right: 34px; } .card { right: -14px !important; bottom: -26px !important; }""")
                await page.click("#save")
                await page.wait_for_selector("#card:not([hidden])")
                await page.evaluate("document.activeElement.blur()")
                await page.wait_for_timeout(700)
                await page.screenshot(path=str(ROOT / "site" / "share.png"))
                print("site/share.png")
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:] or ["hero", "pipeline", "retrieval", "share"]))
