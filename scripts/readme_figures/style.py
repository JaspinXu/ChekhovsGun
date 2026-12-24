from pathlib import Path

FONTS = [
 ("IBM Plex Sans",400,"normal","ibm-plex-sans-latin-400-normal.woff2"),
 ("IBM Plex Sans",500,"normal","ibm-plex-sans-latin-500-normal.woff2"),
 ("IBM Plex Sans",600,"normal","ibm-plex-sans-latin-600-normal.woff2"),
 ("JetBrains Mono",400,"normal","jetbrains-mono-latin-400-normal.woff2"),
 ("JetBrains Mono",500,"normal","jetbrains-mono-latin-500-normal.woff2"),
]
def fontface(urlmap):
    return "\n".join(f"@font-face{{font-family:'{f}';font-weight:{w};font-style:{s};src:url('{urlmap[file]}') format('woff2');}}" for f,w,s,file in FONTS)

# Shared with scripts/store_figures/: the page's colours, and a few bare helpers.
CSS = r"""
body{margin:0}
.fig{--sans:'IBM Plex Sans','HarmonyOS Sans SC','PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif;
--mono:'JetBrains Mono','HarmonyOS Sans SC','Microsoft YaHei',ui-monospace,monospace;
--bg:#FDF7EE;--card:#FFFFFF;--ink:#12283B;--muted:#4F677A;--line:#EADFCE;--beak:#FFAB2E;--lip:#CF7405;
position:relative;overflow:hidden;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:14px;line-height:1.4;box-sizing:border-box}
.fig *{box-sizing:border-box}
.mono{font-family:var(--mono)}.serif{font-weight:600}
.abs{position:absolute}
"""

# The README figures are shown at two thirds of their size, so nothing in them is set below 18px.
FIGURE_CSS = r"""
.fig{--sans:'HarmonyOS Sans SC','MiSans','IBM Plex Sans','PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif}
.title{font-size:46px;font-weight:800;line-height:1.2;letter-spacing:-.01em}
.sub{font-size:21px;line-height:1.5;color:#3C5468;margin-top:8px}
.sign,.paper{background:var(--card);border:3.5px solid var(--ink);border-radius:20px;box-shadow:0 5px 0 rgba(18,40,59,.22)}
.sign{position:absolute;padding:13px 16px 14px;text-align:center}
.sign h3{display:flex;align-items:center;justify-content:center;gap:9px;margin:0;font-size:25px;font-weight:800;line-height:1.25;white-space:nowrap}
.sign p{margin:5px 0 0;font-size:18.5px;line-height:1.42;color:#3C5468;text-wrap:balance}
.num{display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--beak);border:3px solid var(--ink);font-size:18px;line-height:1}
.sign.extra{background:#FFF6E6;border-style:dashed;border-width:3px;box-shadow:none}
.paper{position:absolute;padding:26px 28px 24px}
.key{font-size:18px;font-weight:600;color:var(--muted)}
.page-title{font-size:25px;font-weight:800;line-height:1.36;margin-top:4px;height:68px;overflow:hidden;word-break:keep-all;text-wrap:pretty}
.first{display:flex;gap:13px;align-items:center;margin-top:16px;padding:12px 16px;border-radius:14px;background:#E9F5FC}
.first b{font-size:19px;line-height:1.4;font-weight:600;max-height:2.8em;overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.meter{display:flex;justify-content:space-between;align-items:baseline;margin-top:20px}
.meter b{font-size:27px;font-weight:800;font-variant-numeric:tabular-nums;line-height:1}
.bar{position:relative;height:26px;margin-top:9px;border:3.5px solid var(--ink);border-radius:13px;background:#FDF1DC}
.bar i{display:block;height:100%;border-radius:9px 0 0 9px;border-right:3.5px solid var(--ink)}
.gate{position:absolute;top:-13px;height:45px;width:0;border-left:4px dashed #D8402B}
.verdict{display:flex;align-items:center;gap:14px;margin-top:22px;font-size:19px;line-height:1.4;color:#3C5468}
.verdict b{flex:none;padding:7px 20px;border-radius:14px;border:3px solid var(--ink);font-size:22px;color:var(--ink)}
"""

# The gull, straight from the extension's own drawing: a slot in the figure, filled by GULL_SCRIPT.
GULL_SCRIPT = ("<script>" + (Path(__file__).resolve().parents[2] / "extension" / "gull.js").read_text(encoding="utf-8")
               + 'for (const e of document.querySelectorAll("[data-gull]")) e.innerHTML = ChekhovsGunGull(e.dataset.gull);</script>')

def gull(mood="calm", size=40, style=""):
    return f'<span data-gull="{mood}" style="display:block;flex:none;width:{size}px;{style}"></span>'
