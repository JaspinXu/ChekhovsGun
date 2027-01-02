"""When every character of the narration is spoken: voice/<lang>/<line>.mp3 + lines.json -> film/voice.<lang>.js, which
the film's pictures and captions follow. faster-whisper hears the recording; what it hears is lined up with what was
written, so a word it mishears still gets its place.

python promo/voice/times.py [en|zh]        (pip install faster-whisper numpy; needs ffmpeg)
"""
import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel

HERE = Path(__file__).resolve().parent
SR = 48000


def bare(s: str) -> str:
    return re.sub(r"[^\w]|_", "", s).lower()


def loudness(path: Path) -> np.ndarray:
    """dB of every 10 ms."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(path), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, dtype=np.float32)
    x = x[: len(x) // 480 * 480].reshape(-1, 480)
    return 10 * np.log10((x * x).mean(1) + 1e-12)


def line(model: WhisperModel, lang: str, path: Path, caps: list[str]) -> dict:
    db = loudness(path)
    dur = len(db) / 100
    segments, _ = model.transcribe(str(path), language=lang, word_timestamps=True, beam_size=5, initial_prompt="以下是普通话的句子，用简体字。" if lang == "zh" else None)
    heard = []
    for w in (w for s in segments for w in s.words):
        chars = bare(w.word)
        heard += [(c, w.start + (w.end - w.start) * i / len(chars), w.start + (w.end - w.start) * (i + 1) / len(chars)) for i, c in enumerate(chars)]
    text = "".join(map(bare, caps))
    at: list = [None] * len(text)
    for a, b, n in difflib.SequenceMatcher(None, text, "".join(h[0] for h in heard), autojunk=False).get_matching_blocks():
        for i in range(n):
            at[a + i] = heard[b + i][1:]
    known = [i for i, v in enumerate(at) if v]
    for i, v in enumerate(at):
        if v is None:  # misheard: shared out between its neighbours
            lo = max((j for j in known if j < i), default=-1)
            hi = min((j for j in known if j > i), default=len(at))
            a, b = (at[lo][1] if lo >= 0 else 0.03), (at[hi][0] if hi < len(at) else dur - 0.1)
            at[i] = (a + (b - a) * (i - lo - 1) / (hi - lo - 1), a + (b - a) * (i - lo) / (hi - lo - 1))
    out, i = [], 0
    for c in caps:
        n = len(bare(c))
        start = int(at[i][0] * 100)
        while start < len(db) - 1 and db[start] < -45 and start - at[i][0] * 100 < 45:  # whisper puts the pause inside the word after it
            start += 1
        out.append([c, start / 100, round(at[i + n - 1][1], 3)])
        i += n
    same = difflib.SequenceMatcher(None, text, "".join(h[0] for h in heard)).ratio()
    print(f"{lang} {path.stem} {dur:.2f} s, heard {same:.0%}", "" if same > 0.9 else "".join(h[0] for h in heard))
    return {"dur": round(dur, 3), "caps": out, "chars": [[c, round(a, 3), round(b, 3)] for c, (a, b) in zip(text, at)]}


def main() -> None:
    lines = json.loads((HERE / "lines.json").read_text(encoding="utf-8"))
    model = WhisperModel("small", device="cpu", compute_type="int8")
    for lang in sys.argv[1:] or list(lines):
        voice = {k: line(model, lang, HERE / lang / f"{k}.mp3", caps) for k, caps in lines[lang].items()}
        (HERE.parent / "film" / f"voice.{lang}.js").write_text(f"window.VOICE_{lang.upper()} = {json.dumps(voice, ensure_ascii=False)};\n", encoding="utf-8")


if __name__ == "__main__":
    main()
