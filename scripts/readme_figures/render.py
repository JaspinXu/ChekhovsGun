"""Render the README figures into docs/assets/v2, in Chinese and English.

Usage: pip install playwright && playwright install chromium
       python scripts/readme_figures/render.py [hero pipeline retrieval]
CJK text uses Noto Sans/Serif CJK SC if installed. Fonts: Fraunces, IBM Plex Sans,
JetBrains Mono (SIL OFL).
"""

import asyncio
import sys
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from figs import FIGS  # (needs HERE on the path; E402 is off for scripts/)
from style import CSS, FONTS, fontface

OUT = HERE.parent.parent / "docs" / "assets" / "v2"
FONT_URLS = {file: (HERE / "fonts" / file).as_uri() for *_, file in FONTS}


def page(name: str, lang: str) -> tuple[int, int, str]:
    width, height, body = FIGS[name](lang)
    html_lang = "zh-CN" if lang == "zh" else "en"
    html = (
        f'<!doctype html><html lang="{html_lang}"><head><meta charset="utf-8">'
        f"<style>{fontface(FONT_URLS)}{CSS}</style></head><body>"
        f'<div id="fig" class="fig" style="width:{width}px;height:{height}px">{body}</div>'
        "</body></html>"
    )
    return width, height, html


async def main(only: list[str]) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp())
    jobs = [(name, lang) for name in FIGS if not only or name in only for lang in ("zh", "en")]
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        tab = await browser.new_page(device_scale_factor=2, viewport={"width": 1400, "height": 900})
        for name, lang in jobs:
            _, _, html = page(name, lang)
            source = tmp / f"_{name}.html"
            source.write_text(html, encoding="utf-8")
            await tab.goto(source.as_uri())
            await tab.evaluate("document.fonts.ready")
            await tab.wait_for_timeout(150)
            target = OUT / f"{name}-{lang}.png"
            await tab.locator("#fig").screenshot(path=str(target))
            print(target.name)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
