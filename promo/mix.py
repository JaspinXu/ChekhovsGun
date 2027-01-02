"""The promo film's soundtrack, as the timeline the page wrote (render.mjs) describes: the music placed on the film's
bar grid, the narration over it with the music ducked under each line, the ending, and light sound effects made here.

python promo/mix.py --timeline <frames dir>/timeline.json --out <frames dir>/mix.wav

Timeline fields: duration; music [{file (in promo/music/), at, from, len, fadeIn, fadeOut, gain}]; voices [{file (under
promo/), at, rms_db, af}] placed at a fixed RMS for their voiced parts; duck [{from, to, db, ramp}] lowering the music;
ending {finale, fin, end, dip}: from `finale` the music eases down `dip` dB to `fin`, then fades out (cos²) by `end`;
effect times: whooshes, pops, clicks, keys, chimes, sparkles. The mix is loudness-normalised to -14 LUFS.
(From the AI Tutor films' common/audio.py.)
"""
import argparse
import json
import subprocess
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

HERE = Path(__file__).resolve().parent
SR = 48000
rng = np.random.default_rng(3)


def decode(path: Path, start: float = 0.0, dur: float | None = None, af: str | None = None) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-ss", str(start), "-i", str(path)]
    if dur:
        cmd += ["-t", str(dur)]
    if af:
        cmd += ["-af", af]
    cmd += ["-f", "f32le", "-ac", "2", "-ar", str(SR), "-"]
    x = np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, dtype=np.float32).copy()
    return x.reshape(-1, 2)


def band(x, lo, hi):
    return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x)


def place(dst, clip, at, gain=1.0):
    s = int(at * SR)
    if s < 0:
        clip, s = clip[-s:], 0
    if s >= len(dst):
        return
    n = min(len(clip), len(dst) - s)
    dst[s:s + n] += clip[:n] * gain


def whoosh(d=0.45):
    n = int(d * SR)
    t = np.arange(n) / SR
    noise = rng.standard_normal(n)
    out = np.zeros(n)
    chunks = 12
    for i in range(chunks):
        a, b = i * n // chunks, min((i + 1) * n // chunks + 512, n)
        f = 400 * (2 ** (i / chunks * 3.2))
        out[a:b] += band(noise, f, min(f * 2.2, 18000))[a:b] * np.hanning(b - a)
    return out * np.sin(np.pi * np.clip(t / d, 0, 1)) ** 2


def pop(f0=1100, d=0.12):
    n = int(d * SR)
    t = np.arange(n) / SR
    f = f0 * np.exp(-t / 0.05)
    return np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.03)


def click():
    n = int(0.03 * SR)
    t = np.arange(n) / SR
    return (0.6 * band(rng.standard_normal(n), 1500, 6000) + 0.4 * np.sin(2 * np.pi * 2400 * t)) * np.exp(-t / 0.006)


def key():
    # a soft keyboard tick: a short band of noise with a low body, a little different each time
    n = int(0.045 * SR)
    t = np.arange(n) / SR
    f = 1800 + rng.uniform(-300, 300)
    return (band(rng.standard_normal(n), f, f * 2.4) * 0.8 + 0.3 * np.sin(2 * np.pi * 180 * t)) * np.exp(-t / 0.008)


def chime():
    n = int(0.9 * SR)
    t = np.arange(n) / SR
    tone = sum(np.sin(2 * np.pi * f * t) * a for f, a in [(1318.5, 1.0), (1661.2, 0.7), (2637.0, 0.25)])
    return tone * np.exp(-t / 0.28) * np.minimum(1, t / 0.004)


def sparkle():
    notes = [1046.5, 1318.5, 1568.0, 2093.0]
    step = int(0.055 * SR)
    n = step * len(notes) + int(1.2 * SR)
    out = np.zeros(n)
    for i, f in enumerate(notes):
        t = np.arange(n - i * step) / SR
        out[i * step:] += (np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)) * np.exp(-t / 0.35) * 0.6
    t = np.arange(n) / SR
    return out + band(rng.standard_normal(n), 6000, 14000) * np.exp(-t / 0.5) * 0.25


def rms(x):
    return float(np.sqrt(np.mean(np.square(x)) + 1e-12))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--timeline", required=True)
    ap.add_argument("--out", required=True)
    args = ap.parse_args()
    tl = json.loads(Path(args.timeline).read_text(encoding="utf-8"))
    n = int(tl["duration"] * SR)
    t = np.arange(n) / SR

    music = np.zeros((n, 2))
    for m in tl["music"]:
        path = HERE / "music" / m["file"]
        if not path.exists():
            raise SystemExit(f"missing {path}: see 来源.md")
        y = decode(path, start=m["from"], dur=m["len"])
        y = np.pad(y, ((0, max(0, round(m["len"] * SR) - len(y))), (0, 0)))
        fi, fo = int(m.get("fadeIn", 0.005) * SR), int(m.get("fadeOut", 0.02) * SR)
        if fi:
            y[:fi] *= np.linspace(0, 1, fi)[:, None]
        if fo:
            y[-fo:] *= np.linspace(1, 0, fo)[:, None]
        place(music, y * m.get("gain", 1.0), m["at"])
    end = tl.get("ending")
    if end:
        db = -end.get("dip", 4) * np.clip((t - end["finale"]) / max(end["fin"] - end["finale"], 1e-3), 0, 1)
        tail = np.cos(np.pi / 2 * np.clip((t - end["fin"]) / (end["end"] - end["fin"]), 0, 1)) ** 2
        music *= (10 ** (db / 20) * tail)[:, None]
    for d in tl.get("duck", []):
        r = d.get("ramp", 0.35)
        k = np.clip((t - d["from"] + r) / r, 0, 1) * np.clip((d["to"] + r - t) / r, 0, 1)
        music *= (10 ** (d["db"] * k / 20))[:, None]

    voice = np.zeros((n, 2))
    for v in tl.get("voices", []):
        y = decode(HERE / v["file"], af=v.get("af"))
        loud = np.abs(y[:, 0]) > 10 ** (-40 / 20)
        y = y * (10 ** (v.get("rms_db", -11.5) / 20) / rms(y[loud]))
        place(voice, y, v["at"])

    fx = np.zeros(n)
    # recorded effects: {file, at, gain}, each brought to the same peak first
    for x in tl.get("sfx", []):
        y = decode(HERE / "sfx" / x["file"], af=x.get("af"))[:, 0]
        place(fx, y / (np.abs(y).max() + 1e-9), x["at"], x.get("gain", 0.2))
    for x in tl.get("whooshes", []):
        place(fx, whoosh(), x - 0.3, 0.06)
    for x in tl.get("pops", []):
        place(fx, pop(), x, 0.09)
    for x in tl.get("clicks", []):
        place(fx, click(), x, 0.10)
    for x in tl.get("keys", []):
        place(fx, key(), x, 0.05)
    for x in tl.get("chimes", []):
        place(fx, chime(), x, 0.10)
    for x in tl.get("sparkles", []):
        place(fx, sparkle(), x - 0.16, 0.08)

    out = Path(args.out)
    raw = out.with_name(out.stem + "-raw.wav")
    write_wav(raw, (music + voice + fx[:, None]).astype(np.float32))
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", str(raw), "-af", "loudnorm=I=-14:TP=-1.0:LRA=11", "-ar", str(SR), str(out)], check=True)
    raw.unlink()
    print(f"{out.name} {tl['duration']:.2f} s")


def write_wav(path: Path, data: np.ndarray) -> None:
    pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


if __name__ == "__main__":
    main()
