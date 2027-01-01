"""Render the store listing images into docs/assets/store, and the extension's own pages for the website into
site/img, in Chinese and English.

Usage: uv run --no-project --with playwright --with pillow python scripts/store_figures/render.py [--keep-raw]

Loads extension/ unpacked into Playwright's Chromium with a throwaway profile, saves a made-up library (demo.json,
demo-en.json in English, and the saves of eval/, so that it is the size of a real one), and photographs the real
card, popup and library page; then sets them under a line of text at the sizes the stores accept (screenshots
1280x800, small tile 440x280, logo 300x300). The page the card pops up on is a stand-in served at a bilibili.com
(youtube.com in English) address, so the content script runs on it; its pictures are the website's (site/img, drawn
by ../readme_figures/lecture.mjs). No site is contacted.
"""

import asyncio
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

from PIL import Image
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
EXT = ROOT / "extension"
OUT = ROOT / "docs" / "assets" / "store"
SITE = ROOT / "site" / "img"

DEMOS = {lang: json.loads((HERE / name).read_text(encoding="utf-8"))
         for lang, name in (("zh", "demo.json"), ("en", "demo-en.json"))}
MORE = json.loads((ROOT / "eval" / "library.json").read_text(encoding="utf-8"))
HOSTS = {"bilibili": "https://www.bilibili.com/video/BV1ev{}", "youtube": "https://www.youtube.com/watch?v=ev{}",
         "zhihu": "https://www.zhihu.com/question/9{0}/answer/{0}", "xiaohongshu": "https://www.xiaohongshu.com/explore/{:0>24}",
         "juejin": "https://juejin.cn/post/7{}", "medium": "https://medium.com/@eval/{}"}
ICON = (EXT / "icons" / "icon128.png").as_uri()
LOGO_SOURCE = (ROOT / "packaging" / "icon.png").as_uri()
LEFT, TOP, BAR = 56, 152, 40  # where the browser window stands on a screenshot, and how high its bar is
POPUP_W = 340  # popup.html's body
PAGE_W, PAGE_H = 1280 - 2 * LEFT, 800 - TOP - BAR  # the window's viewport, down to the shot's edge


def L(lang, zh, en):
    return zh if lang == "zh" else en


# ------------------------------------------------------------- the stand-in page

BESIDE = [("descent", "梯度下降，到底在下降什么", "Gradient descent: what goes down?", "一米八的导数", "18.2 万", "182K", "14:06"),
          ("overfit", "过拟合：验证集什么时候开始变坏", "Overfitting: when validation turns", "调参笔记", "9.7 万", "97K", "8:41"),
          ("position", "位置编码为什么用正弦", "Why positional encoding uses sines", "周末读论文", "6.3 万", "63K", "11:52"),
          ("softmax", "Softmax 的温度，一张图讲清", "Softmax temperature in one plot", "茶歇算法课", "12.4 万", "124K", "5:28"),
          ("kernel", "卷积核在看什么", "What a kernel looks at", "深一度视觉", "21 万", "210K", "9:15")]


def stand_in_page(lang: str) -> str:
    page = DEMOS[lang]["page"]
    tags = "".join(f'<a class="tag">{t}</a>' for t in page["tags"])
    side = "".join(
        f'<div class="rec"><span class="thumb"><img src="/__img/thumb-{key}.svg"><i>{length}</i></span><span><b>{L(lang, zh, en)}</b>'
        f'<small>{L(lang, f"{by}<br>{views}播放", f"{views_en} views")}</small></span></div>'
        for key, zh, en, by, views, views_en, length in BESIDE)
    about = L(lang, f"""<h1 class="video-title">{page["title"]}</h1>
<div class="up"><i>{page["author"][0]}</i><span class="up-name">{page["author"]}</span><span>· 12.6 万播放</span></div>
<div class="basic-desc-info">{page["description"]}</div>
<div class="video-tag-container">{tags}</div>""", f"""<ytd-watch-flexy><div id="title"><h1 class="video-title ytd-watch-metadata"><yt-formatted-string>{page["title"]}</yt-formatted-string></h1></div>
<div class="up" id="owner"><i>{page["author"][0]}</i><span class="up-name" id="channel-name"><a>{page["author"]}</a></span><span>· 126K views</span></div>
<div class="basic-desc-info" id="description-inline-expander"><span id="snippet-text">{page["description"]}</span></div>
<div class="video-tag-container">{tags}</div></ytd-watch-flexy>""")
    return f"""<!doctype html><html lang="{L(lang, "zh-CN", "en")}"><head><meta charset="utf-8">
<title>{page["title"]}</title><meta name="description" content="{page["description"]}">
<style>
body{{margin:0;background:#fff;color:#18191c;font:14px/1.5 "HarmonyOS Sans SC","Microsoft YaHei UI","PingFang SC",sans-serif}}
.top{{height:52px;border-bottom:1px solid #e9ebee;display:flex;align-items:center;gap:22px;padding:0 28px;color:#61666d}}
.find{{margin:0 auto;width:400px;height:34px;border-radius:8px;background:#f1f2f3;display:flex;align-items:center;padding:0 14px}}
.wrap{{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:24px;padding:18px 28px}}
.player{{aspect-ratio:16/9;border-radius:8px;position:relative;overflow:hidden;background:#0f1828}}
.player img{{width:100%;height:100%}}
.player .bar{{position:absolute;left:18px;right:118px;bottom:17px;height:4px;border-radius:2px;background:rgba(255,255,255,.28)}}
.player .bar i{{display:block;width:15%;height:4px;border-radius:2px;background:#fff}}
.player span{{position:absolute;right:18px;bottom:8px;font-size:13px;color:#e9edf3}}
h1.video-title{{font-size:20px;line-height:1.4;margin:14px 0 6px;font-weight:600}}
.up{{display:flex;align-items:center;gap:10px;color:#61666d}}
.up i{{width:30px;height:30px;border-radius:50%;background:#3b6f9e;color:#fff;display:grid;place-items:center;font-style:normal;font-weight:600}}
.up-name,.up-name a{{color:#18191c;font-weight:600;text-decoration:none}}
.basic-desc-info{{margin-top:10px;color:#3d4046;line-height:1.7}}
.video-tag-container{{margin-top:10px;display:flex;gap:8px;flex-wrap:wrap}}
.tag{{background:#f1f2f3;border-radius:14px;padding:3px 12px;color:#61666d;font-size:13px}}
.side{{display:grid;gap:13px;align-content:start}}
.rec{{display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px;font-size:13.5px;line-height:1.45}}
.thumb{{position:relative;border-radius:6px;overflow:hidden;height:max-content}}.thumb img{{display:block;width:100%}}
.thumb i{{position:absolute;right:5px;bottom:5px;padding:0 5px;border-radius:3px;font-style:normal;font-size:11px;line-height:16px;color:#fff;background:rgba(0,0,0,.7)}}
.rec b{{display:block;font-weight:600}}.rec small{{display:block;margin-top:3px;font-size:12px;color:#797f87}}
</style></head><body>
<div class="top"><b style="color:#18191c">{L(lang, "视频", "Videos")}</b><span>{L(lang, "首页", "Home")}</span><span>{L(lang, "知识", "Learning")}</span><div class="find">{L(lang, "transformer 注意力", "transformer attention")}</div><span>{L(lang, "动态", "Following")}</span><span>{L(lang, "收藏", "Library")}</span></div>
<div class="wrap"><div>
<div class="player"><img src="/__img/lecture-b.svg"><div class="bar"><i></i></div><span>3:41 / 24:10</span></div>
{about}
</div><div class="side">{side}</div></div></body></html>"""


def more_saves(lang: str) -> list[dict]:
    """The evaluation's saves in this language: real titles to scroll through, from several sites."""
    out = []
    for n, item in enumerate(x for x in MORE if x["lang"] == lang and x["source"] in HOSTS and not x["id"].startswith("ai")):
        digits = "".join(str(ord(c) % 10) for c in item["id"])
        out.append({"url": HOSTS[item["source"]].format(digits), "title": item["title"], "author": item["author"], "daysAgo": 3 + n * 5 % 160,
                    "text": " ".join(item.get("paragraphs") or [s["text"] for s in item.get("segments", [])]) or item["description"]})
    return out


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
        await ctx.route("**/__img/*.svg", lambda route: route.fulfill(
            status=200, content_type="image/svg+xml", body=(SITE / route.request.url.rsplit("/", 1)[1]).read_text(encoding="utf-8")))

        lib = await ctx.new_page()
        await lib.goto(f"chrome-extension://{ext}/library.html")
        await lib.evaluate("language => chrome.storage.sync.set({language})", lang)
        now = time.time()
        ids = {}
        for item in more_saves(lang) + demo["items"]:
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
        await page.evaluate("document.getElementById('chekhovsgun-host').remove()")
        await page.screenshot(path=str(raw / "page.png"))
        await page.close()

        # The library page, sorted the way it opens.
        await lib.set_viewport_size({"width": 1000, "height": 640})
        await lib.reload()
        await lib.wait_for_timeout(1500)
        await lib.screenshot(path=str(raw / "library-site.png"))
        await lib.set_viewport_size({"width": PAGE_W, "height": PAGE_H})
        await lib.wait_for_timeout(300)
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

        # What the options page says about the model and the AI, as it is for everybody who changed nothing.
        options = await ctx.new_page()
        await options.set_viewport_size({"width": 600, "height": 1000})
        await options.goto(f"chrome-extension://{ext}/options.html")
        await options.wait_for_timeout(1200)
        await options.wait_for_timeout(6000)  # the model card says "loading" until the encoder is up
        cards = [await options.locator("fieldset", has_text=name).first.bounding_box()
                 for name in (L(lang, "语义模型", "Semantic model"), L(lang, "AI 讲解", "AI explanation"))]
        await options.screenshot(path=str(raw / "ai.png"), full_page=True, clip={
            "x": 0, "y": cards[0]["y"] - 20, "width": 600, "height": cards[1]["y"] + cards[1]["height"] - cards[0]["y"] + 40})
    finally:
        await ctx.close()
        shutil.rmtree(profile, ignore_errors=True)


# ---------------------------------------------------------------- the frames

CSS = """
*{box-sizing:border-box}body{margin:0}
.fig{position:relative;overflow:hidden;background:#e9edf2;color:#0f1b2d;font:17px/1.6 "HarmonyOS Sans SC","Inter","PingFang SC","Microsoft YaHei UI",sans-serif}
.abs{position:absolute}h1{margin:0;font-size:33px;font-weight:700;line-height:1.3}p{margin:6px 0 0;color:#43516a}
.window{border:1px solid #c9d2dc;border-bottom:0;border-radius:12px 12px 0 0;overflow:hidden;background:#fff;box-shadow:0 30px 70px -30px rgba(15,27,45,.5)}
.bar{display:flex;align-items:center;gap:8px;height:39px;padding:0 14px;border-bottom:1px solid #e1e6ec;background:#f5f6f8;font-size:13px;color:#5b6880}
.bar i{width:10px;height:10px;border-radius:50%;background:#d3dae2}.bar span{flex:1;margin-left:12px;height:25px;border-radius:7px;background:#fff;border:1px solid #e1e6ec;display:flex;align-items:center;padding:0 12px}
.bar img{border-radius:5px}.bar img.on{outline:2px solid #14233a;outline-offset:3px}
.popup{border-radius:10px;box-shadow:0 22px 60px -14px rgba(15,27,45,.6),0 0 0 1px #c9d2dc;overflow:hidden}
table{border-collapse:collapse;width:100%;font-size:19px;line-height:1.55}tr{border-top:1px solid #cbd4de}td{padding:24px 0;vertical-align:top;color:#43516a}td b{display:block;color:#0f1b2d}td:last-child{width:134px;text-align:right;color:#0f1b2d;font-weight:600;white-space:nowrap}.no{color:#1d6b3f!important}
"""


def heading(title, sub):
    return f'<div class="abs" style="left:{LEFT}px;top:38px;right:{LEFT}px"><h1>{title}</h1><p>{sub}</p></div>'


def window(shot: Path, address: str, pressed=False):
    return (f'<div class="abs window" style="left:{LEFT}px;top:{TOP}px;width:{PAGE_W}px"><div class="bar"><i></i><i></i><i></i><span>{address}</span>'
            f'<img class="{"on" if pressed else ""}" src="{ICON}" width="20" height="20"></div><img src="{shot.as_uri()}" width="{PAGE_W}" height="{PAGE_H}" style="display:block"></div>')


def address(lang):
    return L(lang, "bilibili.com/video/…", "youtube.com/watch?v=…")


def card_shot(lang, raw):
    return 1280, 800, heading(
        L(lang, "刷到相关内容，你收藏过的那一条自己跳出来", "Scroll onto something related, and your save speaks up"),
        L(lang, "视频直接跳到讲这件事的那一秒，帖子高亮讲这件事的那一段。你只需要像平时一样点收藏。",
          "Videos jump to the exact second, posts highlight the exact passage. All you do is hit save, as usual.")) + window(raw / "card.png", address(lang))


def search_shot(lang, raw):
    return 1280, 800, heading(
        L(lang, "想起来了？在工具栏里直接搜", "Remembered something? Search from the toolbar"),
        L(lang, "所有平台的收藏一起搜，搜的是里面讲过的话，不只是标题。换个说法也找得到。",
          "Every platform at once, through what was said and not only the title, even when you phrase it differently.")) + window(
        raw / "page.png", address(lang), pressed=True) + (
        f'<div class="abs popup" style="right:{LEFT + 14}px;top:{TOP + BAR + 6}px;width:{POPUP_W + 60}px"><img src="{(raw / "popup.png").as_uri()}" style="display:block;width:100%"></div>')


def library_shot(lang, raw):
    return 1280, 800, heading(
        L(lang, "收藏过的，都在收藏库里", "Everything you saved, in one library"),
        L(lang, "不分网站，按标题、作者、里面讲过的话搜，按待看和已学完筛，随时导出备份。",
          "Whatever site it came from. Search titles, authors and what was said, filter by what is left, export any time.")) + window(
        raw / "library.png", L(lang, "ChekhovsGun · 收藏库", "ChekhovsGun · Library"))


def privacy_shot(lang, raw):
    rows = [(L(lang, "收藏、索引、搜索、判断", "Saving, indexing, searching, deciding"), L(lang, "全在浏览器里，没有账号，没有遥测", "All in the browser. No account, no telemetry"), L(lang, "不联网", "Offline"), "no"),
            (L(lang, "取一条视频的字幕", "Fetching a video’s subtitles"), L(lang, "用你自己的登录状态向原网站取一次，存在本机", "Asked of that site once, as you, and kept here"), L(lang, "只找原网站", "That site"), ""),
            (L(lang, "AI 讲解", "AI explanations"), L(lang, "要你填自己的密钥并打开；只发标题、简介和匹配的段落，不发网址", "Needs your own key and your switch. Titles, descriptions and matched passages only, never addresses"), L(lang, "默认关", "Off"), ""),
            (L(lang, "导出和导入备份", "Exporting and importing a backup"), L(lang, "一个 JSON 文件，存在哪儿你自己定", "One JSON file, kept wherever you like"), L(lang, "不联网", "Offline"), "no")]
    table = "".join(f'<tr><td><b>{a}</b>{b}</td><td class="{k}">{c}</td></tr>' for a, b, c, k in rows)
    return 1280, 800, heading(
        L(lang, "你的收藏，只在你自己的电脑上", "Your saves stay on your computer"),
        L(lang, "什么会联网，什么不会，一张表说清。", "What goes online and what does not, in one table.")) + (
        f'<div class="abs" style="left:{LEFT}px;top:178px;width:580px"><table>{table}</table></div>'
        f'<div class="abs popup" style="right:{LEFT}px;top:178px;width:528px;background:#fff"><img src="{(raw / "ai.png").as_uri()}" style="display:block;width:100%"></div>')


def small_tile(lang, raw):
    return 440, 280, (
        f'<div class="abs" style="left:34px;top:36px;display:flex;align-items:center;gap:13px"><img src="{ICON}" width="46" height="46" style="border-radius:11px"><b style="font-size:25px">ChekhovsGun</b></div>'
        f'<div class="abs" style="left:34px;top:108px;font-size:33px;font-weight:700;line-height:1.35">{L(lang, "你只管收藏。<br>该看的时候，<br>它自己回来。", "Just hit save.<br>It comes back<br>when it matters.")}</div>')


SHOTS = {"card": card_shot, "search": search_shot, "library": library_shot, "privacy": privacy_shot, "tile": small_tile}


async def frame(tab, width, height, body, target, lang):
    html = (f'<!doctype html><html lang="{"zh-CN" if lang == "zh" else "en"}"><head><meta charset="utf-8"><style>{CSS}</style></head><body>'
            f'<div id="fig" class="fig" style="width:{width}px;height:{height}px">{body}</div></body></html>')
    source = Path(tempfile.mkdtemp(prefix="cg-store-frame-")) / "frame.html"
    source.write_text(html, encoding="utf-8")
    await tab.set_viewport_size({"width": width, "height": height})
    await tab.goto(source.as_uri())
    await tab.wait_for_timeout(150)
    await tab.locator("#fig").screenshot(path=str(target))
    shutil.rmtree(source.parent, ignore_errors=True)
    print(target.relative_to(ROOT))


def for_the_site(raw: Path, lang: str) -> None:
    """The same pages as the website shows them: only as much of the library as its frame holds."""
    with Image.open(raw / "library-site.png") as shot:
        shot.convert("RGB").resize((1600, round(shot.height * 1600 / shot.width)), Image.LANCZOS).save(SITE / f"library-{lang}.webp", quality=88, method=6)
    with Image.open(raw / "popup.png") as shot:
        shot.convert("RGB").save(SITE / f"search-{lang}.webp", quality=90, method=6)


async def main(keep: bool) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    raw = Path(tempfile.mkdtemp(prefix="cg-store-raw-"))
    try:
        async with async_playwright() as playwright:
            for lang in ("zh", "en"):
                await photograph(playwright, raw / lang, lang)
                for_the_site(raw / lang, lang)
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
