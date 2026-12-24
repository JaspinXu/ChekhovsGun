"""The Chinese narration, with edge-tts (Microsoft's neural voices: online, free, no key; voice zh-CN-XiaoxiaoNeural).
Every line of voice/zh/lines.json becomes voice/zh/<key>.mp3, and voice/zh/timing.json records each line's length and
the times of its words: the film times its subtitles and its highlights by them. A line is said as written, so word it
the way it should sound (the product is "契诃夫之枪" when spoken; "ChekhovsGun" is only shown).

    python promo/voice/zh.py            every line
    python promo/voice/zh.py w03 w05    only these
"""
import asyncio
import json
import subprocess
import sys
from pathlib import Path

import edge_tts

HERE = Path(__file__).resolve().parent / "zh"
VOICE = "zh-CN-XiaoxiaoNeural"
RATE = "+0%"


def length(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return round(float(out), 3)


async def say(key: str, text: str) -> dict:
    words = []
    mp3 = HERE / f"{key}.mp3"
    for attempt in range(5):
        try:
            words = []
            with open(mp3, "wb") as f:
                async for part in edge_tts.Communicate(text, VOICE, rate=RATE, boundary="WordBoundary").stream():
                    if part["type"] == "audio":
                        f.write(part["data"])
                    elif part["type"] == "WordBoundary":
                        a = part["offset"] / 1e7
                        words.append([part["text"], round(a, 3), round(a + part["duration"] / 1e7, 3)])
            break
        except Exception as err:  # the service drops a request now and then
            if attempt == 4:
                raise SystemExit(f"edge-tts failed on {key}: {err}") from err
            await asyncio.sleep(2 ** attempt)
    return {"text": text, "dur": length(mp3), "words": words}


async def main(keys: list[str]) -> None:
    lines = json.loads((HERE / "lines.json").read_text(encoding="utf-8"))
    timing_path = HERE / "timing.json"
    timing = json.loads(timing_path.read_text(encoding="utf-8")) if timing_path.exists() else {}
    timing = {k: v for k, v in timing.items() if k in lines}
    for key in keys or list(lines):
        timing[key] = await say(key, lines[key])
        print(f"{key}  {timing[key]['dur']:5.2f} s  {lines[key]}")
    timing_path.write_text(json.dumps({k: timing[k] for k in lines if k in timing}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    asyncio.run(main(sys.argv[1:]))
