"""Cuts the Chinese fonts the film draws with (Noto Sans SC and Noto Serif SC, SIL OFL 1.1: film/fonts/OFL.txt) down to
the characters the film's files hold, as film/fonts/noto-sans-sc.woff2 and noto-serif-sc.woff2. Run it after changing
any Chinese text (film.js, the Chinese lines): a character left out falls back to a system font, which shows only by eye.

    python promo/fonts.py [--from <folder with NotoSansSC-VF.ttf and NotoSerifSC-VF.ttf>]

The variable fonts come with Windows 11 (C:/Windows/Fonts) or from https://fonts.google.com/noto/specimen/Noto+Sans+SC
and https://fonts.google.com/noto/specimen/Noto+Serif+SC.
Needs fonttools and brotli (pip install fonttools brotli).
"""
import argparse
import string
from pathlib import Path

from fontTools import subset

HERE = Path(__file__).resolve().parent
FILES = ["film/film.js", "voice/zh/lines.json"]
FONTS = [("NotoSansSC-VF.ttf", "noto-sans-sc.woff2"), ("NotoSerifSC-VF.ttf", "noto-serif-sc.woff2")]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--from", dest="src", default="C:/Windows/Fonts")
    a = ap.parse_args()
    text = "".join((HERE / f).read_text(encoding="utf-8") for f in FILES)
    chars = {c for c in text if ord(c) > 0x7F} | set(string.printable.strip()) | {" ", "　"}
    out = HERE / "film" / "fonts"
    out.mkdir(exist_ok=True)
    for src, dst in FONTS:
        opts = subset.Options()
        opts.flavor = "woff2"
        opts.layout_features = ["*"]
        opts.name_IDs = ["*"]
        opts.hinting = False
        font = subset.load_font(str(Path(a.src) / src), opts)
        sub = subset.Subsetter(opts)
        sub.populate(text="".join(sorted(chars)))
        sub.subset(font)
        subset.save_font(font, str(out / dst), opts)
        print(f"{dst}: {len(chars)} characters, {(out / dst).stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
