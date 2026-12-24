/**
 * The packed encoder against the published model it was made from: the same
 * tokens, and vectors that point the same way. `scripts/model/reference.py`
 * recorded the published side. Without the model files (they are not in git)
 * there is nothing to check.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

import { DIM, Encoder, FILES, Tokenizer } from "../engine/encoder.js";

const MODEL = new URL("../models/bekko-a8m/", import.meta.url);
const RUNTIME = new URL("../vendor/ort.wasm.min.mjs", import.meta.url);
const missing = [...FILES.map((file) => new URL(file, MODEL)), RUNTIME].some((file) => !existsSync(file))
  && "needs `npm run fetch-model`";

const rows = JSON.parse(await readFile(new URL("fixtures-encoder.json", import.meta.url), "utf8"));
const read = async (file) => {
  const bytes = await readFile(new URL(file, MODEL));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
};

test("texts split into the tokens the published tokenizer gives", { skip: missing }, async () => {
  const tokenizer = new Tokenizer(await read("tokenizer.bin"));
  for (const { text, ids } of rows) assert.deepEqual([...tokenizer.encode(text)], ids, text.slice(0, 60));
});

test("vectors point the way the published model's do", { skip: missing }, async () => {
  const ort = await import(RUNTIME.href);
  ort.env.wasm.numThreads = 1;
  const encoder = await Encoder.load(ort, read);
  const compared = rows.filter((row) => row.vector);
  const vectors = await encoder.embed(compared.map((row) => row.text));
  const cosines = vectors.map((vector, i) => {
    const expected = new Int8Array(Uint8Array.from(atob(compared[i].vector), (c) => c.charCodeAt(0)).buffer);
    assert.equal(vector.length, DIM);
    assert.ok(Math.abs(Math.hypot(...vector) - 1) < 1e-5, "vectors have length 1");
    const length = Math.hypot(...expected);
    return vector.reduce((sum, value, k) => sum + (value * expected[k]) / length, 0);
  }).sort((a, b) => a - b);
  assert.ok(cosines[0] > 0.96, `worst ${cosines[0].toFixed(4)}`);
  assert.ok(cosines[cosines.length >> 1] > 0.98, `median ${cosines[cosines.length >> 1].toFixed(4)}`);

  const alone = await encoder.embed([compared[0].text]);
  assert.ok(alone[0].every((value, k) => Math.abs(value - vectors[0][k]) < 1e-4), "the texts around it change nothing");
});
