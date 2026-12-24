"""Voice the narration with Kokoro-82M (af_heart, speed 1.0), one wav per line, then check each with faster-whisper.
<kokoro venv>/Scripts/python promo/voice/tts.py promo/voice/lines.json promo/voice [ids...]   (the venv: promo/README.md)
lines.json: {"id": "text as spoken (spelled for the voice)", ...}
"""
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro import KPipeline

lines = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
only = set(sys.argv[3:])
pipe = KPipeline(lang_code="a", repo_id="hexgrad/Kokoro-82M")
for k, text in lines.items():
    if only and k not in only:
        continue
    audio = np.concatenate([np.asarray(a) for _, _, a in pipe(text, voice="af_heart", speed=1.0)])
    # trim leading/trailing silence to 40 ms
    loud = np.where(np.abs(audio) > 0.01)[0]
    a, b = max(0, loud[0] - 960), min(len(audio), loud[-1] + 2400)
    sf.write(out / f"{k}.wav", audio[a:b], 24000)

from faster_whisper import WhisperModel  # noqa: E402  (loaded after the voice model is done with the memory)

model = WhisperModel("small.en", device="cpu", compute_type="int8")
report = {}
for k in lines:
    if only and k not in only:
        continue
    f = out / f"{k}.wav"
    segs, _ = model.transcribe(str(f), language="en")
    heard = " ".join(s.text.strip() for s in segs)
    dur = sf.info(str(f)).duration
    report[k] = {"dur": round(dur, 2), "heard": heard}
    print(f"{k} {dur:5.2f}s | {heard}")
prev = out / "durations.json"
old = json.loads(prev.read_text()) if prev.exists() else {}
old.update(report)
prev.write_text(json.dumps(old, indent=1, ensure_ascii=False))
