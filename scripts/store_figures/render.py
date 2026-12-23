"""Render the Edge Add-ons listing images into docs/assets/store, in Chinese and English.

Usage: uv run --no-project --with playwright python scripts/store_figures/render.py [--keep-raw]

Loads extension/ unpacked into Playwright's Chromium with a throwaway profile,
saves the made-up library in demo.json (demo-en.json in English), and photographs the real card, popup
and library page; then frames them at the sizes the store accepts
(screenshots 1280x800, small tile 440x280, logo 300x300). The page the card
pops up on is a plain stand-in served at a bilibili.com (youtube.com in
English) address, so the content script runs on it; no site is contacted.
"""

import asyncio
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
EXT = ROOT / "extension"
OUT = ROOT / "docs" / "assets" / "store"
FIGS = HERE.parent / "readme_figures"
sys.path.insert(0, str(FIGS))

from style import (  # (needs FIGS on the path; E402 is off for scripts/)
    CSS,
    FONTS,
    GULL_SCRIPT,
    fontface,
    gull,
)

FONT_URLS = {file: (FIGS / "fonts" / file).as_uri() for *_, file in FONTS}
DEMOS = {lang: json.loads((HERE / name).read_text(encoding="utf-8"))
         for lang, name in (("zh", "demo.json"), ("en", "demo-en.json"))}
ICON = (EXT / "icons" / "icon128.png").as_uri()
LOGO_SOURCE = (ROOT / "packaging" / "icon.png").as_uri()
FRAME_TOP = 214
POPUP_W = 340  # popup.html's body
PAGE_W, PAGE_H = 1120, 800 - FRAME_TOP - 39  # the browser frame's viewport, down to the shot's edge


def L(lang, zh, en):
    return zh if lang == "zh" else en


# ------------------------------------------------------------- the stand-in page

def stand_in_page(lang: str) -> str:
    page = DEMOS[lang]["page"]
    tags = "".join(f'<a class="tag">{t}</a>' for t in page["tags"])
    side = "".join(
        '<div class="rec"><div class="thumb"></div><div class="lines"><i style="width:92%"></i>'
        '<i style="width:64%"></i><i class="faint" style="width:40%"></i></div></div>'
        for _ in range(5)
    )
    about = L(lang, f"""<h1 class="video-title">{page["title"]}</h1>
<div class="up"><i></i><span class="up-name">{page["author"]}</span><span>· 12.6 万播放</span></div>
<div class="basic-desc-info">{page["description"]}</div>
<div class="video-tag-container">{tags}</div>""", f"""<ytd-watch-flexy><div id="title"><h1 class="video-title ytd-watch-metadata"><yt-formatted-string>{page["title"]}</yt-formatted-string></h1></div>
<div class="up" id="owner"><i></i><span class="up-name" id="channel-name"><a>{page["author"]}</a></span><span>· 126K views</span></div>
<div class="basic-desc-info" id="description-inline-expander"><span id="snippet-text">{page["description"]}</span></div>
<div class="video-tag-container">{tags}</div></ytd-watch-flexy>""")
    playing = L(lang, "<small>正在播放</small><b>Transformer 注意力机制</b>", "<small>Now playing</small><b>Attention in transformers</b>")
    return f"""<!doctype html><html lang="{L(lang, "zh-CN", "en")}"><head><meta charset="utf-8">
<title>{page["title"]}</title><meta name="description" content="{page["description"]}">
<style>
body{{margin:0;background:#fff;color:#18191c;font:14px/1.5 "Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif}}
.top{{height:56px;border-bottom:1px solid #eceef0;display:flex;align-items:center;gap:16px;padding:0 32px}}
.logo{{width:84px;height:24px;border-radius:6px;background:#e9ecef}}
.searchbox{{margin-left:120px;width:420px;height:34px;border-radius:8px;background:#f1f2f3}}
.wrap{{display:flex;gap:28px;padding:22px 32px}}
.main{{width:720px}}
.player{{height:405px;border-radius:10px;background:linear-gradient(135deg,#2a2c31,#1b1d21);position:relative;overflow:hidden}}
.player .cap{{position:absolute;left:36px;top:40px;right:36px;color:#f3efe7}}
.player .cap small{{display:block;font-size:13px;letter-spacing:.12em;color:#9a958b}}
.player .cap b{{display:block;font-size:30px;line-height:1.3;margin-top:10px}}
.player .cap span{{display:block;font-size:20px;color:#b3aea4;margin-top:6px}}
.player .bar{{position:absolute;left:24px;right:24px;bottom:22px;height:4px;border-radius:2px;background:#45484f}}
.player .bar i{{display:block;width:34%;height:4px;border-radius:2px;background:#f3efe7}}
h1.video-title{{font-size:20px;line-height:1.4;margin:16px 0 6px;font-weight:600}}
.up{{display:flex;align-items:center;gap:10px;color:#61666d}}
.up i{{width:32px;height:32px;border-radius:50%;background:#e3e5e7}}
.up-name{{color:#18191c;font-weight:600}}
.basic-desc-info{{margin-top:12px;color:#3d4046;line-height:1.7}}
.video-tag-container{{margin-top:12px;display:flex;gap:8px;flex-wrap:wrap}}
.tag{{background:#f1f2f3;border-radius:14px;padding:3px 12px;color:#61666d;font-size:13px}}
.side{{flex:1;display:flex;flex-direction:column;gap:14px}}
.rec{{display:flex;gap:10px}}.thumb{{width:140px;height:80px;border-radius:8px;background:#e9ecef;flex:none}}
.lines{{flex:1;display:flex;flex-direction:column;gap:8px;padding-top:4px}}
.lines i{{display:block;height:10px;border-radius:5px;background:#e3e5e7}}.lines i.faint{{background:#f1f2f3}}
</style></head><body>
<div class="top"><div class="logo"></div><div class="searchbox"></div></div>
<div class="wrap"><div class="main">
<div class="player"><div class="cap">{playing}<span>Query · Key · Value</span></div><div class="bar"><i></i></div></div>
{about}
</div><div class="side">{side}</div></div></body></html>"""


# ----------------------------------------------------------- photograph the UI

def capture_payload(item: dict, now: float) -> dict:
    payload = {
        "url": item["url"],
        "title": item["title"],
        "author": item.get("author", ""),
        "tags": item.get("tags", []),
        "duration": item.get("duration", 0),
        "savedAt": now - item["daysAgo"] * 86400,
        "origin": "import",
    }
    if "segments" in item:
        payload["segments"] = [{"start": s, "end": e, "text": t} for s, e, t in item["segments"]]
        payload["mediaKind"] = "video"
    else:
        payload["text"] = item["text"]
    return payload


async def photograph(playwright, raw: Path, lang: str) -> None:
    demo = DEMOS[lang]
    raw.mkdir()
    profile = tempfile.mkdtemp(prefix="cg-store-profile-")
    ctx = await playwright.chromium.launch_persistent_context(
        profile,
        channel="chromium",
        headless=True,
        locale=L(lang, "zh-CN", "en-US"),
        viewport={"width": PAGE_W, "height": PAGE_H},
        device_scale_factor=2,
        args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"],
    )
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
        ext = worker.url.split("/")[2]
        html = stand_in_page(lang)
        await ctx.route(demo["page"]["url"], lambda route: route.fulfill(
            status=200, content_type="text/html; charset=utf-8", body=html))

        lib = await ctx.new_page()
        await lib.goto(f"chrome-extension://{ext}/library.html")
        await lib.evaluate("language => chrome.storage.sync.set({language})", lang)
        now = time.time()
        ids = {}
        for item in demo["items"]:
            result = await lib.evaluate(
                "p => chrome.runtime.sendMessage({type: 'capture', payload: p})", capture_payload(item, now))
            if not result or not result.get("ok"):
                raise RuntimeError(f"capture failed for {item['url']}: {result}")
            ids[item["url"]] = result["item"]["id"]
        for item in demo["items"]:
            if any(item["url"].endswith(key) for key in demo["digested"]):
                await lib.evaluate("id => chrome.runtime.sendMessage({type: 'mark', itemId: id, status: 'digested'})",
                                   ids[item["url"]])

        # The card, on the stand-in page.
        page = await ctx.new_page()
        await page.goto(demo["page"]["url"])
        await page.wait_for_selector("#chekhovsgun-host", state="attached", timeout=30000)
        await page.wait_for_timeout(1200)  # the card slides in
        await page.screenshot(path=str(raw / "card.png"))
        await page.close()

        # The library page, sorted the way it opens.
        await lib.reload()
        await lib.wait_for_timeout(1500)
        await lib.screenshot(path=str(raw / "library.png"))

        # The popup, as a tab of its own width, with a search run.
        popup = await ctx.new_page()
        await popup.set_viewport_size({"width": POPUP_W, "height": 1200})
        await popup.goto(f"chrome-extension://{ext}/popup.html")
        await popup.wait_for_timeout(1200)
        await popup.fill("#search-query", demo["query"])
        await popup.press("#search-query", "Enter")
        await popup.wait_for_selector("#search-results > *", timeout=15000)
        await popup.wait_for_timeout(600)
        # Only the search: opened as a tab, the popup's top half describes
        # itself ("这个页面收不进来") instead of the page it would sit over.
        box = await popup.evaluate("""() => {
          const top = document.getElementById('search-form').getBoundingClientRect().top;
          const bottom = document.getElementById('search-results').getBoundingClientRect().bottom;
          return { top, bottom };
        }""")
        await popup.screenshot(path=str(raw / "popup.png"), clip={
            "x": 0, "y": box["top"] - 8, "width": POPUP_W, "height": box["bottom"] - box["top"] + 20})

        # The options page's AI section.
        options = await ctx.new_page()
        await options.set_viewport_size({"width": 600, "height": 1000})
        await options.goto(f"chrome-extension://{ext}/options.html")
        await options.wait_for_timeout(1200)
        box = await options.locator("fieldset", has_text=L(lang, "AI 讲解", "AI explanation")).first.bounding_box()
        await options.screenshot(path=str(raw / "ai.png"), full_page=True, clip={
            "x": box["x"] + 1, "y": box["y"] + 1, "width": box["width"] - 2, "height": box["height"] - 2})
    finally:
        await ctx.close()
        shutil.rmtree(profile, ignore_errors=True)


# ---------------------------------------------------------------- the frames

def brand(x=64, y=48):
    return (f'<div class="abs" style="left:{x}px;top:{y}px;display:flex;align-items:center;gap:10px">'
            f'<img src="{ICON}" width="34" height="34" style="border-radius:9px">'
            '<span style="font-size:21px;font-weight:600">ChekhovsGun</span></div>')


def sea(height=230, sun=(1110, 190, 230)):
    """The product page's horizon: a sunrise, three swells below. ``sun`` is left, bottom, width."""
    left, bottom, width = sun
    return ('<div class="abs" style="inset:0;background:linear-gradient(#C9E7F8,#FDF0DD 52%,#FFCF94 84%)"></div>'
            f'<div class="abs" style="left:{left}px;bottom:{bottom}px;width:{width}px;height:{width}px;border-radius:50%;background:#FFB648;'
            f'box-shadow:0 0 0 {width * .16:.0f}px rgba(255,182,72,.24),0 0 0 {width * .38:.0f}px rgba(255,182,72,.13)"></div>'
            f'<svg class="abs" style="left:0;bottom:0;width:100%;height:{height}px" viewBox="0 0 1440 320" preserveAspectRatio="none">'
            '<path d="M0 70c120-34 240-34 360 0s240 34 360 0 240-34 360 0 240 34 360 0v250H0z" fill="#8ccbee"/>'
            '<path d="M0 120c120 30 240 30 360 0s240-30 360 0 240 30 360 0 240-30 360 0v200H0z" fill="#4aa6d9"/>'
            '<path d="M0 180c120-26 240-26 360 0s240 26 360 0 240-26 360 0 240 26 360 0v140H0z" fill="#1f8ac4"/></svg>')


def heading(lang, title, sub, x=64, y=100, width=1150):
    size = 40 if lang == "zh" else 38
    return (f'<div class="abs" style="left:{x}px;top:{y}px;width:{width}px">'
            f'<div class="serif" style="font-size:{size}px;font-weight:{700 if lang == "zh" else 600};line-height:1.15">{title}</div>'
            f'<div style="font-size:18px;line-height:1.55;color:var(--muted);margin-top:10px">{sub}</div></div>')


def browser(shot: Path, address: str, x=80, y=FRAME_TOP):
    return (f'<div class="abs" style="left:{x}px;top:{y}px;width:{PAGE_W}px;border-radius:14px 14px 0 0;'
            'background:var(--card);border:1px solid var(--line);border-bottom:none;'
            'box-shadow:0 40px 80px -36px rgba(11,60,92,.55);overflow:hidden">'
            '<div style="height:38px;display:flex;align-items:center;gap:7px;padding:0 14px;border-bottom:1px solid var(--line);background:#fff">'
            + '<span style="width:10px;height:10px;border-radius:50%;background:var(--line)"></span>' * 3
            + f'<span class="mono" style="margin-left:14px;flex:1;height:22px;border-radius:6px;background:var(--bg);color:var(--muted);font-size:11px;display:flex;align-items:center;padding:0 10px">{address}</span></div>'
            f'<img src="{shot.as_uri()}" width="{PAGE_W}" height="{PAGE_H}" style="display:block"></div>')


def card_shot(lang, raw):
    return 1280, 800, "".join([
        sea(), brand(),
        heading(lang,
                L(lang, "刷到相关内容，你收藏过的那一条自己跳出来",
                  "Scroll onto something related, and your save speaks up"),
                L(lang, "视频直接跳到讲这件事的那一秒，帖子高亮讲这件事的那一段。你只需要像平时一样点收藏。",
                  "Videos jump to the exact second, posts highlight the exact passage. All you do is hit save, as usual.")),
        browser(raw / "card.png", L(lang, "bilibili.com/video/…", "youtube.com/watch?v=…")),
    ])


def library_shot(lang, raw):
    return 1280, 800, "".join([
        sea(), brand(),
        heading(lang,
                L(lang, "收藏过的，都在收藏库里", "Everything you saved, in one library"),
                L(lang, "不分网站，按标题、作者、收藏夹搜，按待看和已学完筛，随时导出备份。",
                  "Whatever site it came from. Filter by title, author, folder or status, and export a backup any time.")),
        browser(raw / "library.png", L(lang, "ChekhovsGun · 收藏库", "ChekhovsGun · Library")),
    ])


def side_by_side(lang, title, points, shot: Path, width, mood):
    """Text on the left, one real piece of UI on the right, both centred."""
    items = "".join(
        f'<div style="display:flex;gap:12px;align-items:flex-start;margin-top:18px"><span style="flex:none;width:8px;height:8px;border-radius:50%;background:var(--beak);margin-top:11px"></span>'
        f'<span style="font-size:19px;line-height:1.55">{p}</span></div>' for p in points)
    return 1280, 800, "".join([
        sea(150, (560, 60, 210)), brand(),
        '<div class="abs" style="left:64px;top:110px;bottom:40px;width:1152px;display:flex;align-items:center;gap:56px">'
        f'<div style="flex:1;min-width:0"><div class="serif" style="font-size:42px;font-weight:{700 if lang == "zh" else 600};line-height:1.18">{title}</div>'
        f'<div style="margin-top:12px">{items}</div></div>'
        f'<div style="flex:none;position:relative;width:{width}px">{gull(mood, 104, "position:absolute;left:26px;top:-97px")}'
        f'<div style="border-radius:20px;background:var(--card);border:1px solid var(--line);'
        'box-shadow:0 40px 80px -30px rgba(11,60,92,.55);overflow:hidden">'
        f'<img src="{shot.as_uri()}" style="display:block;width:100%"></div></div></div>',
    ])


def search_shot(lang, raw):
    return side_by_side(lang, L(lang, "想起来了？直接搜", "Remembered something?<br>Search it"), [
        L(lang, "所有平台的收藏一起搜，从第一条收藏起就能用", "Searches every platform at once, from your very first save"),
        L(lang, "自带本地语义模型：换个说法也找得到", "An on-device semantic model finds it even when you phrase it differently"),
        L(lang, "每条结果都带着匹配到的那一段", "Every result shows the passage that matched"),
    ], raw / "popup.png", 420, "carry")


def privacy_shot(lang, raw):
    return side_by_side(lang, L(lang, "你的收藏，<br>只在你自己的电脑上", "Your saves never<br>leave your computer"), [
        L(lang, "检索、索引、语义模型都在浏览器里跑，不用注册，没有遥测",
          "Indexing, retrieval and the semantic model run in the browser. No account, no telemetry"),
        L(lang, "AI 讲解是可选的：填你自己的密钥、打开开关才会联网",
          "AI explanations are optional: they go online only with your own key, once you switch them on"),
        L(lang, "发给 AI 的只有标题、简介和匹配到的段落，不发网址",
          "Only titles, descriptions and the matched passages are sent, never addresses"),
    ], raw / "ai.png", 540, "calm")


def small_tile(lang, raw):
    title = L(lang, "你只管收藏。", "Just hit save.")
    return 440, 280, "".join([
        sea(84, (300, 44, 104)), gull("carry", 118, "position:absolute;right:28px;bottom:36px"),
        f'<div class="abs" style="left:32px;top:30px;display:flex;align-items:center;gap:12px">'
        f'<img src="{ICON}" width="44" height="44" style="border-radius:10px">'
        '<span style="font-size:26px;font-weight:600">ChekhovsGun</span></div>',
        f'<div class="abs serif" style="left:32px;top:92px;font-size:42px;font-weight:{700 if lang == "zh" else 600};line-height:1.1">{title}</div>',
        f'<div class="abs" style="left:32px;top:152px;width:250px;font-size:15px;line-height:1.5;color:var(--muted)">'
        f'{L(lang, "该看的时候，它自己回来。", "It comes back when it matters.")}</div>',
    ])


SHOTS = {"card": card_shot, "search": search_shot, "library": library_shot, "privacy": privacy_shot,
         "tile": small_tile}


async def frame(tab, width, height, body, target, lang):
    html = (f'<!doctype html><html lang="{"zh-CN" if lang == "zh" else "en"}"><head><meta charset="utf-8">'
            f"<style>{fontface(FONT_URLS)}{CSS}</style></head><body>"
            f'<div id="fig" class="fig" style="width:{width}px;height:{height}px">{body}</div>{GULL_SCRIPT}</body></html>')
    source = Path(tempfile.mkdtemp(prefix="cg-store-frame-")) / "frame.html"
    source.write_text(html, encoding="utf-8")
    await tab.set_viewport_size({"width": width, "height": height})
    await tab.goto(source.as_uri())
    await tab.evaluate("document.fonts.ready")
    await tab.wait_for_timeout(150)
    await tab.locator("#fig").screenshot(path=str(target))
    shutil.rmtree(source.parent, ignore_errors=True)
    print(target.relative_to(ROOT))


async def main(keep: bool) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    raw = Path(tempfile.mkdtemp(prefix="cg-store-raw-"))
    try:
        async with async_playwright() as playwright:
            for lang in ("zh", "en"):
                await photograph(playwright, raw / lang, lang)
            browser_ = await playwright.chromium.launch()
            tab = await browser_.new_page(device_scale_factor=1)
            for name, make in SHOTS.items():
                for lang in ("zh", "en"):
                    width, height, body = make(lang, raw / lang)
                    await frame(tab, width, height, body, OUT / f"{name}-{lang}.png", lang)
            # The listing logo: the extension's own icon at 300x300.
            logo = raw / "logo.html"
            logo.write_text(f'<body style="margin:0;background:transparent"><img id="logo" src="{LOGO_SOURCE}" '
                            'width="300" height="300" style="display:block"></body>', encoding="utf-8")
            await tab.set_viewport_size({"width": 300, "height": 300})
            await tab.goto(logo.as_uri())
            await tab.locator("#logo").screenshot(path=str(OUT / "logo.png"), omit_background=True)
            print((OUT / "logo.png").relative_to(ROOT))
            await browser_.close()
    finally:
        if keep:
            print(f"raw captures kept in {raw}")
        else:
            shutil.rmtree(raw, ignore_errors=True)


if __name__ == "__main__":
    asyncio.run(main(keep="--keep-raw" in sys.argv))
