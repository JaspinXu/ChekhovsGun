"""Render the README figures into docs/assets/v2, in Chinese and English, and the page's share image.

Usage: npm ci, then
uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py [hero pipeline retrieval]

`hero` plays the demo on the product page (site/) and keeps it as an animated WebP,
so the README and the page always show the same thing. The other two are laid out in figs.py:
`pipeline` over drawings in art/, `retrieval` over numbers from the extension's own engine (example.mjs).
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

from figs import ART, FIGS, cloud  # (needs HERE on the path; E402 is off for scripts/)
from style import CSS, FIGURE_CSS, FONTS, GULL_SCRIPT, fontface

ROOT = HERE.parent.parent
OUT = ROOT / "docs" / "assets" / "v2"
FONT_URLS = {file: (HERE / "fonts" / file).as_uri() for *_, file in FONTS}

# The page's first screen, laid out side by side: words on the left, the demo on the right.
HERO_CSS = """
.nav nav, .cta, .hero > .fine, .rail, #again, main > :not(.hero), footer { display: none !important; }
body { width: 1280px; }
.nav { padding: 40px 56px; } .home img { width: 44px; height: 44px; } .home { font-size: 24px; }
.hero { height: var(--h); padding: 0; text-align: left; }
.hero h1 { position: absolute; left: 56px; top: 136px; width: 480px; font-size: var(--title); line-height: 1.22; word-break: keep-all; }
.hero .lede { position: absolute; left: 56px; top: calc(136px + var(--title) * 1.22 * var(--lines) + 18px); width: 460px; margin: 0; font-size: 22px; word-break: keep-all; text-wrap: wrap; }
.stage { position: absolute; left: 560px; top: 122px; width: 620px; margin: 0; }
.page { grid-template-columns: minmax(0, 1fr); padding: 16px; } .watch h2 { font-size: 20px; margin-top: 12px; }
.sea { height: 230px; } .hero::before { right: 640px; bottom: 116px; width: 220px; } .card { right: -52px; bottom: -44px; }
.caption { left: 18px; translate: none; max-width: 268px; padding: 3px 10px; font-size: 13px; text-align: left; } .bubble:empty { transition: none; }
.save { animation: none !important; } button { outline: none !important; }
.boat { position: absolute; left: 92px; bottom: 34px; width: 236px; }
.abs { position: absolute; z-index: -1; }
"""


# Boxes have a fixed size, and English runs longer than Chinese.
SPILLED = """() => [
  ...[...document.querySelectorAll(".page-title")].filter(e => e.scrollHeight > e.clientHeight + 2),
  ...[...document.querySelectorAll(".sign h3")].filter(e => e.scrollWidth > e.clientWidth),
  ...[...document.querySelectorAll(".paper > *")].filter(e => e.getBoundingClientRect().bottom > e.parentElement.getBoundingClientRect().bottom - 12),
].map(e => e.innerText.slice(0, 40))"""


def page(name: str, lang: str) -> str:
    width, height, body = FIGS[name](lang)
    html_lang = "zh-CN" if lang == "zh" else "en"
    return (
        f'<!doctype html><html lang="{html_lang}"><head><meta charset="utf-8">'
        f"<style>{fontface(FONT_URLS)}{CSS}{FIGURE_CSS}</style></head><body>"
        f'<div id="fig" class="fig" style="width:{width}px;height:{height}px">{body}</div>'
        f"{GULL_SCRIPT}</body></html>"
    )


async def hero(browser, lang: str, site: Path) -> None:
    height = 680
    context = await browser.new_context(viewport={"width": 1280, "height": height}, device_scale_factor=1.25,
                                        locale="zh-CN" if lang == "zh" else "en-US")
    tab = await context.new_page()
    await tab.goto(f"{(site / 'index.html').as_uri()}?lang={lang}")
    title, lines = ("56px", 3) if lang == "zh" else ("50px", 3)
    await tab.add_style_tag(content=f":root{{--h:{height}px;--title:{title};--lines:{lines}}}" + HERO_CSS)
    await tab.evaluate("html => document.querySelector('.hero').insertAdjacentHTML('beforeend', html)",
                       f'<img class="boat" src="{ART["boat"]}">' + cloud(330, 40, 96, .9) + cloud(1130, 34, 110, .9) + cloud(470, 98, 60, .7))
    await tab.evaluate("dispatchEvent(new Event('resize'))")
    await tab.wait_for_timeout(300)
    frames: list[tuple[Image.Image, int]] = []

    async def shot(ms: int) -> None:
        frames.append((Image.open(io.BytesIO(await tab.screenshot())).convert("RGB"), ms))

    async def flight(ms: int, count: int) -> None:
        """Film a flight: hold it at each point in time, photograph it, then let it land. Played a little slower than life."""
        await tab.wait_for_function("document.getElementById('bird').classList.contains('flying')", polling=5)
        step = ms / count
        for i in range(count):
            await tab.evaluate("""t => { for (const a of document.getElementById('bird').getAnimations({ subtree: true })) {
                a.pause(); a.currentTime = t; } }""", i * step)
            await shot(60)
        await tab.evaluate("for (const a of document.getElementById('bird').getAnimations()) a.finish()")

    await shot(2200)
    await tab.evaluate("document.getElementById('save').click()")
    await flight(1100, 20)
    await tab.wait_for_function("document.getElementById('window').dataset.page === 'b'")
    await tab.evaluate("for (const a of document.getAnimations()) a.finish()")
    await shot(1500)
    await flight(850, 22)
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


async def figure(browser, name: str, lang: str, tmp: Path) -> str:
    """Draw one figure; returns what is wrong with it, if anything."""
    source = tmp / f"{name}-{lang}.html"
    source.write_text(page(name, lang), encoding="utf-8")
    tab = await browser.new_page(device_scale_factor=2, viewport={"width": 1400, "height": 900})
    await tab.goto(source.as_uri())
    await tab.evaluate("document.fonts.ready")
    spilled = await tab.evaluate(SPILLED)
    image = Image.open(io.BytesIO(await tab.locator("#fig").screenshot())).convert("RGB")
    target = OUT / f"{name}-{lang}.webp"
    image.save(target, quality=90, method=6)
    print(target.name, image.size, target.stat().st_size // 1024, "KB")
    await tab.close()
    return f"{name}-{lang}: text runs out of its box: {spilled}" if spilled else ""


async def main(only: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="cg-figures-"))
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        if not only or "hero" in only:
            site = tmp / "site"
            shutil.copytree(ROOT / "site", site)
            for name in ("gull.js", "marks.js"):
                shutil.copy(ROOT / "extension" / name, site)
            shutil.copy(ROOT / "extension" / "icons" / "icon128.png", site)
            await asyncio.gather(*(hero(browser, lang, site) for lang in ("zh", "en")))
        problems = await asyncio.gather(*(figure(browser, name, lang, tmp) for name in FIGS if not only or name in only for lang in ("zh", "en")))
        await browser.close()
    shutil.rmtree(tmp, ignore_errors=True)
    if any(problems):
        raise SystemExit("\n".join(filter(None, problems)))


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
