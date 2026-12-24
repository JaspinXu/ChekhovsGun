"""Render the README figures into docs/assets/v2, in Chinese and English, and the page's share image.

Usage: uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py [hero pipeline retrieval]

`hero` plays the demo on the product page (site/) and keeps it as an animated WebP,
so the README and the page always show the same thing. The other two are drawn here.
CJK text uses HarmonyOS Sans SC, PingFang SC or Microsoft YaHei, whichever is installed.
Fonts in fonts/: IBM Plex Sans, JetBrains Mono (SIL OFL).
"""

import asyncio
import io
import shutil
import sys
import tempfile
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from figs import FIGS  # (needs HERE on the path; E402 is off for scripts/)
from style import CSS, FONTS, GULL_SCRIPT, fontface

ROOT = HERE.parent.parent
OUT = ROOT / "docs" / "assets" / "v2"
FONT_URLS = {file: (HERE / "fonts" / file).as_uri() for *_, file in FONTS}

# The page's first screen, laid out side by side: words on the left, the demo on the right.
HERO_CSS = """
.nav nav, .cta, .hero > .fine, .rail, #again, main > :not(.hero), footer { display: none !important; }
body { width: 1280px; }
.nav { padding: 40px 56px; } .home img { width: 44px; height: 44px; } .home { font-size: 24px; }
.hero { height: var(--h); padding: 0; text-align: left; }
.hero h1 { position: absolute; left: 56px; top: 168px; width: 470px; font-size: var(--title); line-height: 1.25; word-break: keep-all; }
.hero .lede { position: absolute; left: 56px; top: calc(168px + var(--title) * 1.25 * var(--lines) + 20px); width: 420px; margin: 0; font-size: 21px; }
.stage { position: absolute; left: 556px; top: 128px; width: 640px; margin: 0; }
.page { grid-template-columns: minmax(0, 1fr); padding: 16px; } .watch h2 { font-size: 19px; margin-top: 12px; }
.sea { height: 200px; } .hero::before { right: 610px; bottom: 96px; width: 210px; } .card { right: -28px; bottom: -40px; }
.save { animation: none !important; } button { outline: none !important; }
"""


# Panels have a fixed height, and English runs longer than Chinese.
SPILLED = """() => [...document.querySelectorAll(".panel")].flatMap(panel => {
  const floor = panel.getBoundingClientRect().bottom;
  return [...panel.children].filter(child => child.getBoundingClientRect().bottom > floor)
    .map(child => child.innerText.slice(0, 40));
})"""


def page(name: str, lang: str) -> str:
    width, height, body = FIGS[name](lang)
    html_lang = "zh-CN" if lang == "zh" else "en"
    return (
        f'<!doctype html><html lang="{html_lang}"><head><meta charset="utf-8">'
        f"<style>{fontface(FONT_URLS)}{CSS}</style></head><body>"
        f'<div id="fig" class="fig" style="width:{width}px;height:{height}px">{body}</div>'
        f"{GULL_SCRIPT}</body></html>"
    )


async def hero(browser, lang: str, site: Path) -> None:
    height = 640
    context = await browser.new_context(viewport={"width": 1280, "height": height}, device_scale_factor=1.25,
                                        locale="zh-CN" if lang == "zh" else "en-US")
    tab = await context.new_page()
    await tab.goto(f"{(site / 'index.html').as_uri()}?lang={lang}")
    title, lines = ("52px", 3) if lang == "zh" else ("47px", 3)
    await tab.add_style_tag(content=f":root{{--h:{height}px;--title:{title};--lines:{lines}}}" + HERO_CSS)
    await tab.evaluate("dispatchEvent(new Event('resize'))")
    await tab.wait_for_timeout(300)
    frames: list[tuple[Image.Image, int]] = []

    async def shot(ms: int) -> None:
        frames.append((Image.open(io.BytesIO(await tab.screenshot())).convert("RGB"), ms))

    async def flight(count: int, until: str) -> None:
        """Film a flight in slow motion: every animation runs at a twelfth of its speed."""
        slow = "for (const a of document.getAnimations()) a.playbackRate = 1 / 12"
        for _ in range(count):
            await tab.evaluate(slow)
            await shot(70)
            if await tab.evaluate(until):
                break
            await tab.wait_for_timeout(500)

    await shot(2200)
    await tab.evaluate("document.getElementById('save').click()")
    await flight(24, "document.getElementById('bird').style.visibility === 'hidden'")
    await tab.wait_for_function("document.getElementById('window').dataset.page === 'b'")
    await tab.evaluate("for (const a of document.getAnimations()) a.finish()")
    await shot(1500)
    await tab.wait_for_function("document.getElementById('bird').style.visibility === ''", timeout=20000)
    await flight(20, "document.getElementById('bird').classList.contains('flying') === false")
    await tab.wait_for_function("document.getElementById('bubble').textContent !== ''", timeout=20000)
    await tab.evaluate("for (const a of document.getAnimations()) try { a.finish() } catch {}")
    await tab.wait_for_timeout(200)
    await shot(3000)
    if lang == "zh":
        await tab.screenshot(path=str(ROOT / "site" / "share.png"))
    await tab.evaluate("document.getElementById('jump').click()")
    await tab.wait_for_timeout(1500)
    await shot(2600)
    await tab.evaluate("document.getElementById('done').click()")
    await tab.wait_for_timeout(1100)
    await shot(3200)
    images = [image for image, _ in frames]
    target = OUT / f"hero-{lang}.webp"
    images[0].save(target, save_all=True, append_images=images[1:], duration=[ms for _, ms in frames],
                   loop=0, quality=82, method=4)
    print(target.name, len(frames), "frames", target.stat().st_size // 1024, "KB")
    await context.close()


async def main(only: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="cg-figures-"))
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        if not only or "hero" in only:
            site = tmp / "site"
            shutil.copytree(ROOT / "site", site)
            shutil.copy(ROOT / "extension" / "gull.js", site)
            shutil.copy(ROOT / "extension" / "icons" / "icon128.png", site)
            await asyncio.gather(*(hero(browser, lang, site) for lang in ("zh", "en")))
        tab = await browser.new_page(device_scale_factor=2, viewport={"width": 1400, "height": 900})
        for name in FIGS:
            if only and name not in only:
                continue
            for lang in ("zh", "en"):
                source = tmp / f"_{name}.html"
                source.write_text(page(name, lang), encoding="utf-8")
                await tab.goto(source.as_uri())
                await tab.evaluate("document.fonts.ready")
                await tab.wait_for_timeout(150)
                spilled = await tab.evaluate(SPILLED)
                if spilled:
                    raise SystemExit(f"{name}-{lang}: text runs out of its panel: {spilled}")
                target = OUT / f"{name}-{lang}.png"
                await tab.locator("#fig").screenshot(path=str(target))
                print(target.name)
        await browser.close()
    shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
