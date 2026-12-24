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

CSS = r"""
body{margin:0}
.fig{--k:#A4CFE9;--sans:'IBM Plex Sans','HarmonyOS Sans SC','PingFang SC','Microsoft YaHei','Noto Sans CJK SC',sans-serif;
--mono:'JetBrains Mono','HarmonyOS Sans SC','Microsoft YaHei',ui-monospace,monospace;
--bg:#FDF7EE;--card:#FFFFFF;--ink:#12283B;--muted:#4F677A;--faint:#8FA5B4;--line:#EADFCE;--accent:#9A5600;--accent-ink:#FFFFFF;
--beak:#FFAB2E;--lip:#CF7405;--hl:#FFE2A3;
--t1:#DEF0FB;--k1:#A4CFE9;--d1:#0B5A8A;--t2:#E2F5E9;--k2:#A9DBBD;--d2:#1D6B3F;--t3:#E8EAFB;--k3:#BCC3EE;--d3:#434FA0;
--t4:#FFF1D8;--k4:#F2CF93;--d4:#9A5600;--t5:#FDEAE7;--k5:#EFB7B0;--d5:#A8302A;--shadow:0 18px 40px -18px rgba(18,40,59,.35);
position:relative;overflow:hidden;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:14px;line-height:1.4;box-sizing:border-box}
.fig *{box-sizing:border-box}
.mono{font-family:var(--mono)}.serif{font-weight:600}
.abs{position:absolute}
.ov{position:absolute;left:0;top:0;pointer-events:none;overflow:visible}
.s1{--t:var(--t1);--k:var(--k1);--d:var(--d1)}.s2{--t:var(--t2);--k:var(--k2);--d:var(--d2)}.s3{--t:var(--t3);--k:var(--k3);--d:var(--d3)}
.s4{--t:var(--t4);--k:var(--k4);--d:var(--d4)}.s5{--t:var(--t5);--k:var(--k5);--d:var(--d5)}
.panel{position:absolute;background:var(--t);border:1px solid var(--k);border-radius:16px;padding:16px 14px 14px;display:flex;flex-direction:column;gap:8px}
.ph{display:flex;align-items:center;gap:10px;margin-bottom:4px}
.num{width:28px;height:28px;border-radius:50%;background:var(--d);color:var(--bg);display:flex;align-items:center;justify-content:center;font-family:var(--mono);font-weight:500;font-size:14px;flex:none}
.pt{font-weight:700;font-size:20px;line-height:1.1;color:var(--ink)}
.blk{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px}
.blk b{display:block;font-weight:600;font-size:14px;line-height:1.3}
.blk span{display:block;color:var(--muted);font-size:12.5px;line-height:1.35;margin-top:2px}
.blk.hl{border:1.5px solid var(--d);box-shadow:0 0 0 3px color-mix(in srgb,var(--d) 14%,transparent)}
.blk.opt{border-style:dashed;border-color:var(--k);background:transparent}
.row{display:flex;gap:6px}.row>*{flex:1;min-width:0}
.lbl{font-size:12.5px;color:var(--muted)}
.chip{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--k);background:var(--card);border-radius:999px;padding:3px 9px;font-size:12.5px;white-space:nowrap}
.chip.dash{border-style:dashed;background:transparent;color:var(--muted)}
.dn{display:flex;justify-content:center;height:14px;color:var(--d)}
.cap{font-size:13.5px;color:var(--muted);line-height:1.5}.cap b{color:var(--ink);font-weight:600}
.tag{font-size:12.5px}
"""

def svg_defs():
    return """<defs>
<marker id="ah" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style="fill:var(--muted)"></path></marker>
<marker id="ahA" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style="fill:var(--accent)"></path></marker>
<marker id="ahD" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style="fill:var(--d5)"></path></marker>
<marker id="ahB" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,1 L9,5 L0,9 z" style="fill:var(--d3)"></path></marker>
</defs>"""

DOWN = '<div class="dn"><svg width="12" height="14" viewBox="0 0 12 14"><path d="M6 1v10M2 8l4 4 4-4" style="fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round"></path></svg></div>'

# The gull, straight from the extension's own drawing: a slot in the figure, filled by GULL_SCRIPT.
GULL_SCRIPT = ("<script>" + (Path(__file__).resolve().parents[2] / "extension" / "gull.js").read_text(encoding="utf-8")
               + 'for (const e of document.querySelectorAll("[data-gull]")) e.innerHTML = ChekhovsGunGull(e.dataset.gull);</script>')

def gull(mood="calm", size=40, style=""):
    return f'<span data-gull="{mood}" style="display:block;flex:none;width:{size}px;{style}"></span>'
