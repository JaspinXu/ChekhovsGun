"""The two drawn README figures: `pipeline` (a chart of islands) and `retrieval` (two pages, one bookmark)."""

import json
import subprocess
from functools import cache
from html import escape
from pathlib import Path

from style import gull

HERE = Path(__file__).resolve().parent
ART = {file.stem: file.as_uri() for file in (HERE / "art").glob("*.webp")}  # drawn by Codex from gull.js poses


def cloud(x, y, width, opacity=1.0):
    return (f'<svg class="abs" style="left:{x}px;top:{y}px;width:{width}px;opacity:{opacity}" viewBox="0 -8 120 62">'
            '<path d="M22 52a18 18 0 0 1-2-36 26 26 0 0 1 49-6 20 20 0 0 1 29 14 14 14 0 0 1 2 28z" fill="#fff"/></svg>')


def sun(x, y, radius):
    rings = "".join(f'<circle cx="{x}" cy="{y}" r="{radius * k}" fill="#FFB648" opacity="{o}"/>' for k, o in ((1.95, .14), (1.45, .26), (1, 1)))
    return f'<svg class="abs" style="inset:0;width:100%;height:100%">{rings}</svg>'


def wave(width, y, depth, swell, step, shift=0):
    """A closed strip of sea whose top edge rolls: `step` px per half wave, `swell` px high."""
    x, path = -step * 2 + shift, ""
    path = f"M{x} {y}"
    up = True
    while x < width + step:
        path += f"q{step / 2} {-swell if up else swell} {step} 0"
        x, up = x + step, not up
    return f"{path}V{y + depth}H{-step * 2 + shift}z"


# ---------------------------------------------------------------- PIPELINE
def pipeline(lang):
    W, H = 1280, 902

    def t(zh, en):
        return zh if lang == "zh" else en

    sea = "".join(f'<path d="{wave(W, y, H - y, swell, step, shift)}" fill="{fill}"/>' for y, swell, step, shift, fill in (
        (180, 13, 150, 0, "#A6DAF5"), (262, 15, 190, 70, "#8CCDF0"), (506, 17, 210, 20, "#6DBCE7"), (738, 18, 190, 100, "#51ABDD")))
    glints = "".join(f'<path d="M{x} {y}q12 -9 24 0t24 0" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".6"/>'
                     for x, y in ((36, 548), (416, 250), (846, 250), (1192, 700), (62, 716), (1158, 826), (72, 850), (548, 552), (716, 552)))
    # The flight from island to island, around the signs.
    legs = ("M394 326C446 350 452 440 420 526", "M514 640C562 594 470 520 480 410",
            "M816 326C872 348 884 440 868 536", "M1124 656C1224 632 1254 540 1238 408")
    route = "".join(f'<path d="{d}" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-dasharray="1 14" marker-end="url(#tip)"/>' for d in legs)
    tip = ('<marker id="tip" viewBox="0 0 12 12" refX="4" refY="6" markerWidth="25" markerHeight="25" markerUnits="userSpaceOnUse" orient="auto">'
           '<path d="M2 1.5L10 6 2 10.5z" fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></marker>')

    def island(name, cx, base, width):
        return f'<img class="abs" src="{ART[name]}" style="left:{cx - width / 2}px;bottom:{H - base}px;width:{width}px">'

    def sign(n, cx, base, title, line, width=276):
        """Stands on the near shore of the island whose water ends at `base`."""
        return (f'<div class="sign" style="left:{cx - width / 2}px;top:{base - 16}px;width:{width}px">'
                f'<h3><span class="num">{n}</span>{title}</h3><p>{line}</p></div>')

    top, low = 392, 772
    return W, H, f'''
<div class="abs" style="inset:0;background:linear-gradient(#C9E7F8,#FDF0DD 15%,#FFD9A8 23%)"></div>
{sun(860, 178, 84)}{cloud(612, 34, 112)}{cloud(1010, 62, 78, .85)}{cloud(1140, 26, 96, .9)}
<svg class="abs" style="left:0;top:0" width="{W}" height="{H}">{sea}{glints}</svg>
<div class="abs title" style="left:52px;top:36px">{t("一次收藏的旅程", "The journey of one save")}</div>
{island("save", 205, top, 330)}{island("weigh", 640, top, 340)}{island("done", 1072, top, 316)}
{island("index", 326, low, 344)}{island("remind", 956, low, 312)}{island("boat", 641, 736, 226)}
<svg class="abs" style="left:0;top:0" width="{W}" height="{H}"><defs>{tip}</defs>{route}</svg>
{sign(1, 205, top, t("收进来", "Save"), t("点网站自己的收藏就行<br>旧收藏夹也能一键导入", "Press the site's own button, or import a whole folder"))}
{sign(2, 326, low, t("建索引", "Index"), t("切成小段，编好号<br>只存在你的浏览器里", "Cut into passages, kept inside your browser"))}
{sign(3, 640, top, t("找出来，掂一掂", "Find, then weigh"), t("只在同一个平台里找<br>不够像，就不出声", "Only this site's saves, and silence unless it is close"))}
{sign(4, 956, low, t("提醒你", "Remind"), t("视频跳到那一秒<br>帖子滚到那一段", "To the second in a video, the passage in a post"))}
{sign(5, 1072, top, t("学完了", "Learned"), t("点一下「学完了」<br>就不再来打扰", "Press “Got it” and it will not bother you again"))}
<div class="sign extra" style="left:516px;top:752px;width:250px"><h3 style="font-size:21px">{t("可选的 Python 后端", "Optional backend")}</h3>
<p>{t("批量同步、语音转写<br>补全正文", "Bulk sync, transcripts, full page text")}</p></div>'''


# ---------------------------------------------------------------- RETRIEVAL
@cache
def example() -> dict:
    """Two real pages scored by the extension's engine (needs `npm ci`)."""
    run = subprocess.run(["node", str(HERE / "example.mjs")], capture_output=True, check=True)
    return json.loads(run.stdout)


SITES = {"bilibili": ("一个 B 站视频", "a Bilibili video"), "reddit": ("一条 Reddit 帖子", "a Reddit post")}


def retrieval(lang):
    W, H = 1280, 806
    data = example()
    yes, no = data[lang]
    if yes["first"] != no["first"] or not yes["fires"] or no["fires"]:
        raise SystemExit(f"retrieval-{lang}: the example no longer shows its point, pick other pages: {yes} {no}")

    def t(zh, en):
        return zh if lang == "zh" else en

    full_score, full_conf = 0.03, 0.6  # both bars start at zero; the same scale on both sides
    ribbon = '<svg width="24" height="36" viewBox="0 0 24 36" style="flex:none"><path d="M3 3h18v29l-9-7-9 7z" fill="#F0523A" stroke="#12283B" stroke-width="3.5" stroke-linejoin="round"/></svg>'

    def side(page, x):
        fires = page["fires"]
        filled = page["confidence"] / full_conf * 100
        verdict = (t("过了门槛，弹出卡片", "Past the gate, so the card shows up") if fires
                   else t("总有一条会排第一，可它讲的是另一回事", "Something always comes first"))
        return f'''<div class="paper" style="left:{x}px;top:150px;width:574px;height:578px">
<div class="key">{t("你正在看", "You are looking at ")}{t(*SITES[page["source"]])}</div>
<div class="page-title"{t("", ' style="font-size:20.5px"')}>{escape(page["title"])}</div>
<div class="first">{ribbon}<b{t("", ' style="font-size:18px;letter-spacing:-.015em"')}><span style="color:var(--muted)">{t("收藏里第一：", "Top save: ")}</span>{escape(page["first"])}</b></div>
<div class="meter"><span class="key">{t("排序分：哪一条最像", "Rank score: which save is closest")}</span><b>{page["score"]:.4f}</b></div>
<div class="bar"><i style="width:{page["score"] / full_score * 100:.1f}%;background:#6DBCE7"></i></div>
<div class="meter" style="margin-top:20px"><span class="key">{t("置信度：到底有多像", "Confidence: how close it really is")}</span><b>{page["confidence"]:.2f}</b></div>
<div class="bar" style="margin-top:86px"><i style="width:{filled:.1f}%;background:{"#FFAB2E" if fires else "#C3D3DE"}"></i><span class="gate" style="left:{data["floor"] / full_conf * 100:.1f}%"></span>
{gull("carry" if fires else "asleep", 90, f"position:absolute;left:calc({filled:.1f}% - 58px);bottom:16px")}</div>
<div style="position:relative;height:24px;margin-top:9px"><span class="key abs" style="left:{data["floor"] / full_conf * 100:.1f}%;transform:translateX(-50%);color:#B3301F;white-space:nowrap">{t("门槛", "gate")} {data["floor"]:.2f}</span></div>
<div class="verdict" style="margin-top:14px"><b style="background:{"#FFAB2E" if fires else "#E6EEF3"}">{t("提醒你", "Remind") if fires else t("不出声", "Stay quiet")}</b><span>{verdict}</span></div>
</div>'''

    sea = "".join(f'<path d="{wave(W, y, H - y, 12, step, shift)}" fill="{fill}"/>' for y, step, shift, fill in (
        (600, 170, 0, "#A6DAF5"), (662, 200, 60, "#8CCDF0"), (736, 180, 20, "#6DBCE7")))
    return W, H, f'''
<div class="abs" style="inset:0;background:linear-gradient(#C9E7F8,#FDF0DD 46%,#FFD9A8 80%)"></div>
{sun(1094, 164, 82)}{cloud(1168, 30, 92)}{cloud(920, 26, 80, .85)}
<svg class="abs" style="left:0;top:0" width="{W}" height="{H}">{sea}</svg>
<div class="abs" style="left:52px;top:32px"><div class="title" style="font-size:42px">{t("排第一，不等于值得打扰你", "First place is not enough to interrupt you")}</div>
<div class="sub" style="margin-top:4px">{t("两个页面，在收藏里排第一的是同一条。要不要出声，看的是另一个数。", "The same save comes first for both pages. A second number decides whether to speak.")}</div></div>
{side(yes, 52)}{side(no, 654)}
<div class="abs" style="left:52px;right:52px;top:757px;font-size:18.5px;line-height:1.5;text-align:center;color:var(--ink)">{t(
    f"页面和分数来自仓库里的评测集，由扩展自己的检索引擎算出。装了本地模型时，门槛是 {data['floorNeural']:.2f}。",
    f"Pages and scores come from the repo's eval set, run through the extension's own engine. With the local model the gate is {data['floorNeural']:.2f}.")}</div>'''


FIGS = {"pipeline": pipeline, "retrieval": retrieval}
