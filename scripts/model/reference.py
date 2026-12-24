"""Record what the published model gives, for `extension/test/encoder.test.js` to compare with.

    uv run --no-project -p 3.13 --with onnxruntime --with tokenizers --with numpy \\
        python scripts/model/reference.py <downloaded repo>

Token ids have to be the same, id for id. Vectors only have to point the same
way: the extension keeps the token table at 4 bits a value.
"""
import base64
import json
import random
import sys
from pathlib import Path

import numpy as np
import onnxruntime
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
MAX_TOKENS = 512

# What a hand-written tokenizer gets wrong: spaces, joined emoji, characters
# outside the basic plane, combining marks, markup, other scripts, long runs.
AWKWARD = [
    "", "  ", " a  b   c ", "\n\n\nfoo\n bar\r\n\tbaz", "👩‍👩‍👧‍👦🏳️‍🌈 ok 👍🏽", "<table><tr> x", "𠮷野家で𩸽",
    "e\u0301 café ＡＢＣ １２３", "▁▁x", "a\u00a0b\u200bc", "ไทยภาษา", "<bos>hi<eos>",
    "https://github.com/someone/repo?tab=readme#top", "∑∫≈≠ → ⇒ ①②③", "안녕하세요 세계", "Привет, мир", "مرحبا بالعالم",
    "x" * 700, "很" * 700,
]


def main() -> None:
    source = Path(sys.argv[1])
    rng = random.Random(7)
    texts = []
    for folder in ("eval", "eval/holdout"):
        saves = json.loads((ROOT / folder / "library.json").read_text(encoding="utf-8"))
        pages = json.loads((ROOT / folder / "contexts.json").read_text(encoding="utf-8"))
        texts += [f"{save['title']}\n{save['description']}" for save in rng.sample(saves, 12)]
        texts += [f"{page['title']}\n{page['description']}" for page in rng.sample(pages, 12)]
    compared = len(texts)
    texts += AWKWARD

    tokenizer = Tokenizer.from_file(str(source / "tokenizer.json"))
    end = tokenizer.token_to_id("<eos>")
    ids = [tokenizer.encode(text).ids for text in texts]
    ids = [row if len(row) <= MAX_TOKENS else [*row[:MAX_TOKENS - 1], end] for row in ids]

    session = onnxruntime.InferenceSession(str(source / "onnx" / "model.onnx"), providers=["CPUExecutionProvider"])
    vectors = []
    for row in ids[:compared]:
        hidden = session.run(None, {
            "input_ids": np.array([row], dtype=np.int64),
            "attention_mask": np.ones((1, len(row)), dtype=np.int64),
        })[0][0].mean(axis=0)
        # Eight bits a value is plenty to compare directions with.
        vectors.append(base64.b64encode(np.round(hidden / np.abs(hidden).max() * 127).astype(np.int8).tobytes()).decode())

    rows = [
        {"text": text, "ids": row, **({"vector": vectors[i]} if i < compared else {})}
        for i, (text, row) in enumerate(zip(texts, ids, strict=True))
    ]
    out = ROOT / "extension" / "test" / "fixtures-encoder.json"
    out.write_text("[\n" + ",\n".join(json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in rows) + "\n]\n",
                   encoding="utf-8", newline="\n")
    print(f"{len(rows)} texts, {compared} with vectors, {out.stat().st_size / 1000:.0f} KB")


if __name__ == "__main__":
    main()
