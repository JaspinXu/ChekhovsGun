"""Evens a recording out: no silence at its head, a little at its end, no pause inside longer than `most` seconds (the
engine sometimes waits a second and a half between two sentences), and no breath drawn in a pause. What is spoken is not
touched: 0.2 s before a pause ends and `after` seconds from where it starts stay as they are. That is where a quiet t, s or sh
lives: 0.2 is enough for Chinese, English needs 0.5 (trash, branch and Express lost their last sound at 0.2).

python promo/voice/even.py <recordings folder> <out folder> [most=0.7] [tempo=1.0] [after=0.2]      (needs ffmpeg and numpy)
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

SR = 48000


def without_breaths(x: np.ndarray) -> np.ndarray:
    """Silences what sounds without a voice in the middle of a pause."""
    lo, hop = x[::3], SR // 300  # 16 kHz is enough to hear the voice's pitch
    voiced, db = [], []
    for i in range(0, len(lo) - 640, hop):
        w = lo[i:i + 640] - lo[i:i + 640].mean()
        power = (w * w).mean() + 1e-12
        db.append(10 * np.log10(power))
        r = np.fft.irfft(np.abs(np.fft.rfft(w, 1280)) ** 2)
        voiced.append(r[40:230].max() / r[0] > 0.45 if r[0] > 0 else False)
    db = np.array(db)
    speech = np.array(voiced) & (db > np.percentile(db, 90) - 42)  # the last word of a sentence can be very soft
    gain = np.ones(len(db))
    i = 0
    while i < len(speech):
        j = i
        while j < len(speech) and not speech[j]:
            j += 1
        a, b = i + (int(after * 100) if i else 0), j - (20 if j < len(speech) else 0)
        if b - a > 8 and j - i > 50:
            gain[a:b] = 0
        i = max(j, i + 1)
    gain = np.convolve(np.pad(gain, 3, mode="edge"), np.ones(7) / 7, mode="valid")
    at = np.arange(len(x)) / (hop * 3)
    return x * np.interp(at, np.arange(len(gain)) + 2, gain).astype(np.float32)


src, out = Path(sys.argv[1]), Path(sys.argv[2])
most, tempo, after = (float((sys.argv[i:] or [d])[0]) for i, d in ((3, "0.7"), (4, "1.0"), (5, "0.2")))
out.mkdir(parents=True, exist_ok=True)
for p in sorted(src.glob("*.mp3")):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", str(p), "-af", f"atempo={tempo}", "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    x = np.frombuffer(raw, dtype=np.float32).copy()
    n = SR // 100
    x = without_breaths(x)
    db = 10 * np.log10((x[: len(x) // n * n].reshape(-1, n) ** 2).mean(1) + 1e-12)
    quiet = db < np.percentile(db, 90) - 32
    keep, i, last = [], 0, len(quiet)
    while i < last:
        j = i
        while j < last and quiet[j] == quiet[i]:
            j += 1
        if quiet[i]:
            room = 4 if i == 0 else 20 if j == last else int(most * 100)
            if j - i > room:  # what goes is the middle of the silence, so the ends of words stay whole
                a = 0 if i == 0 else room * 2 // 3
                keep += [(i, i + a)] if a else []
                keep.append((j - (room - a), j) if j < last else (i + a, i + room))
            else:
                keep.append((i, j))
        else:
            keep.append((i, j))
        i = j
    y = np.concatenate([x[a * n:b * n] for a, b in keep])
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ac", "1", "-ar", str(SR), "-i", "-", "-b:a", "160k", str(out / p.name)], input=y.tobytes(), check=True)
    print(f"{p.stem} {len(x) / SR:.1f} -> {len(y) / SR:.1f} s")
