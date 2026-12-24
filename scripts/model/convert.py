"""Turn the published bekko-embedding-v1-a8m into the three files the extension ships.

    uv run --no-project --with onnx --with numpy python scripts/model/convert.py <downloaded repo> <out dir>

Three quarters of the published ONNX file is one table: a row of 384 int8 values
for each of 256,000 tokens. Inside the graph that table is copied into the WASM
heap, which never shrinks again, although a page touches a few hundred rows. So
it is taken out of the graph, and `extension/engine/encoder.js` looks rows up
itself:

  encoder.onnx    the four transformer layers. Takes the token rows as
                  `inputs_embeds`. Weights are stored as float16 and cast back
                  to float32 when the session is built.
  embeddings.bin  the table, 4 bits a value (low nibble first). The graph starts
                  with a LayerNorm, which removes a row's offset and scale, so
                  neither is stored: the nibbles are fed in as they are.
  tokenizer.bin   the byte-pair merges as sorted integer arrays, used straight
                  from the file. The published tokenizer.json is 34 MB of text
                  that takes longer to parse than the model takes to load.

`scripts/model/reference.py` records what the published model gives, and
`extension/test/encoder.test.js` holds the three files to it.
"""
import json
import struct
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

TABLE = "embeddings.tok_embeddings.weight"
FIRST_NORM = "/embeddings/norm/LayerNormalization"


def quantize(table: np.ndarray) -> np.ndarray:
    """Each row to 16 levels, with the clipping point that loses the least of that row."""
    out = np.empty((table.shape[0], table.shape[1] // 2), dtype=np.uint8)
    for start in range(0, len(table), 8192):
        rows = table[start:start + 8192].astype(np.float32)
        rows -= rows.mean(axis=1, keepdims=True)
        peak = np.abs(rows).max(axis=1, keepdims=True)
        peak[peak == 0] = 1
        best = np.full(len(rows), -np.inf, dtype=np.float32)
        levels = np.zeros(rows.shape, dtype=np.uint8)
        for share in np.linspace(0.35, 1.0, 27):
            tried = np.clip(np.round(rows / (peak * share) * 7.5 + 7.5), 0, 15)
            centred = tried - tried.mean(axis=1, keepdims=True)
            norm = np.sqrt((centred**2).sum(axis=1) * (rows**2).sum(axis=1))
            cosine = (centred * rows).sum(axis=1) / np.maximum(norm, 1e-9)
            better = cosine > best
            best[better] = cosine[better]
            levels[better] = tried[better].astype(np.uint8)
        out[start:start + 8192] = levels[:, 0::2] | (levels[:, 1::2] << 4)
    return out


def split_graph(model: onnx.ModelProto) -> np.ndarray:
    """Remove the table lookup from the graph; return the table."""
    graph = model.graph
    table = next(numpy_helper.to_array(i) for i in graph.initializer if i.name == TABLE)
    norm = next(n for n in graph.node if n.op_type == "LayerNormalization" and n.name.startswith(FIRST_NORM))
    looked_up = norm.input[0]
    norm.input[0] = "inputs_embeds"

    # `input_ids` was also asked for its shape (sequence length, positions).
    for node in graph.node:
        if node.op_type == "Shape" and node.input[0] == "input_ids":
            node.input[0] = "attention_mask"
    drop, dead = [], {looked_up}
    for node in reversed(list(graph.node)):
        if node.output and all(o in dead for o in node.output):
            drop.append(node)
            dead.update(i for i in node.input if not any(
                i in n.input for n in graph.node if n not in drop))
    for node in drop:
        graph.node.remove(node)
    used = {i for n in graph.node for i in n.input}
    for tensor in [i for i in graph.initializer if i.name not in used]:
        graph.initializer.remove(tensor)

    kept = [i for i in graph.input if i.name != "input_ids"]
    del graph.input[:]
    graph.input.extend([helper.make_tensor_value_info(
        "inputs_embeds", TensorProto.FLOAT, ["batch_size", "sequence_length", table.shape[1]]), *kept])
    return table


def store_as_float16(model: onnx.ModelProto) -> None:
    graph, casts = model.graph, []
    for tensor in graph.initializer:
        if tensor.data_type != TensorProto.FLOAT or tensor.ByteSize() < 4096:
            continue
        name = tensor.name
        half = numpy_helper.from_array(numpy_helper.to_array(tensor).astype(np.float16), name + "_f16")
        tensor.CopyFrom(half)
        casts.append(helper.make_node("Cast", [half.name], [name], to=TensorProto.FLOAT))
    nodes = list(graph.node)
    del graph.node[:]
    graph.node.extend(casts + nodes)


def pack_tokenizer(source: dict) -> bytes:
    """Header (JSON) followed by the arrays it names, each aligned to four bytes."""
    model = source["model"]
    vocab = model["vocab"]
    rows = []
    seen = set()
    for rank, merge in enumerate(model["merges"]):
        left, right = merge if isinstance(merge, list) else merge.split(" ")
        pair = (vocab[left], vocab[right])
        if pair not in seen:  # the first mention is the one that counts
            seen.add(pair)
            rows.append((*pair, rank, vocab[left + right]))
    rows = np.array(rows, dtype=np.uint32)
    rows = rows[np.lexsort((rows[:, 1], rows[:, 0]))]
    chars = sorted((ord(token), number) for token, number in vocab.items() if len(token) == 1)
    arrays = {
        # merges of a left token t: rows first[t] .. first[t + 1], sorted by right token
        "first": np.searchsorted(rows[:, 0], np.arange(len(vocab) + 1)).astype(np.uint32),
        "right": rows[:, 1],
        "rank": rows[:, 2],
        "merged": rows[:, 3],
        "charCodes": np.array([c for c, _ in chars], dtype=np.uint32),
        "charTokens": np.array([n for _, n in chars], dtype=np.uint32),
    }
    header = {
        "added": sorted(([t["content"], t["id"]] for t in source["added_tokens"]), key=lambda row: row[1]),
        "bytes": [vocab.get(f"<0x{b:02X}>", -1) for b in range(256)],
        "bos": vocab["<bos>"], "eos": vocab["<eos>"], "unk": vocab["<unk>"],
        "arrays": {name: len(values) for name, values in arrays.items()},
    }
    text = json.dumps(header, ensure_ascii=True, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    return struct.pack("<I", len(text)) + text + b"".join(np.ascontiguousarray(a).tobytes() for a in arrays.values())


def main() -> None:
    source, out = Path(sys.argv[1]), Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    model = onnx.load(str(source / "onnx" / "model.onnx"))
    table = split_graph(model)
    store_as_float16(model)
    onnx.checker.check_model(model)
    onnx.save(model, str(out / "encoder.onnx"))
    (out / "embeddings.bin").write_bytes(quantize(table).tobytes())
    (out / "tokenizer.bin").write_bytes(
        pack_tokenizer(json.loads((source / "tokenizer.json").read_text(encoding="utf-8"))))
    for file in sorted(out.iterdir()):
        print(f"{file.name:16} {file.stat().st_size / 1e6:7.2f} MB")


if __name__ == "__main__":
    main()
