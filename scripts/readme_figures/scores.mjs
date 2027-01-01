/**
 * How sure the extension is about the best match, for every page in eval/: the dots of the chart in the README and
 * on the website. Each page is matched as the card does it, with the on-device model, against the whole library.
 *
 * Usage: node scripts/readme_figures/scores.mjs     (needs `npm run fetch-model`; about 20 seconds)
 * Writes site/scores.js. Run it when the engine, the model, the threshold or eval/ changes: the chart and the
 * numbers beside it are counted from this file.
 */
import { readFile, writeFile } from "node:fs/promises";
import { IDBFactory } from "fake-indexeddb";

import { RETRIEVAL_DEFAULTS } from "../../extension/core/config.js";
import { contextAsQuery } from "../../extension/core/retrieve.js";
import { Encoder } from "../../extension/engine/encoder.js";
import { ModelEmbedder } from "../../extension/engine/embed-proxy.js";
import { LocalEngine } from "../../extension/engine/local.js";
import { IdbStore } from "../../extension/platform/idb.js";
import * as ort from "../../extension/vendor/ort.wasm.min.mjs";

const root = new URL("../../", import.meta.url);
const read = async (path) => JSON.parse(await readFile(new URL(path, root), "utf8"));
const [library, contexts] = await Promise.all([read("eval/library.json"), read("eval/contexts.json")]);

ort.env.wasm.numThreads = 1;
const encoder = await Encoder.load(ort, async (file) => {
  const bytes = await readFile(new URL(`extension/models/bekko-a8m/${file}`, root));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
});
const { signature } = new ModelEmbedder();
const embed = async (texts) => { const out = []; for (const text of texts) out.push((await encoder.embed([text]))[0]); return out; };
const engine = new LocalEngine(new IdbStore(new IDBFactory(), "scores"), {
  signature, usingModel: true, embed, embedOne: async (text) => (await embed([text]))[0],
  embedWithSignature: async (texts) => ({ vectors: await embed(texts), signature }),
});
const at = (id) => `https://example.com/${id}`;
for (const { id, kind, title, author, folder, description, segments = [], paragraphs = [] } of library) {
  const base = { url: at(id), title, author, folder, description, mediaKind: kind };
  await engine.capture(kind === "video"
    ? { ...base, segments: segments.map(({ text, start }, i) => ({ text, start, end: segments[i + 1]?.start ?? start + 30 })) }
    : { ...base, text: paragraphs.join("\n") });
}

/** [how sure, 1 if the page deserves a reminder, 1 if the card came up, with the right save first where there is one] */
const dots = [];
for (const { title, author, description, source, relevant } of contexts) {
  const page = { source, sourceId: "", title, author, description, tags: [] };
  const query = contextAsQuery(page);
  const [first] = (await engine._retrieverFor(query))._scoreItems(query);
  const { hits } = await engine.relate(page);
  const came = hits.length && (!relevant.length || relevant.some((id) => hits[0].item.url === at(id)));
  dots.push([Math.round((first ? first.confidence : 0) * 1000) / 1000, relevant.length ? 1 : 0, came ? 1 : 0]);
}
const count = (should, fired) => dots.filter(([, s, f]) => s === should && f === fired).length;
await writeFile(new URL("site/scores.js", root), `/* Written by scripts/readme_figures/scores.mjs: the ${dots.length} pages of eval/, each [how sure, deserves a reminder, got it]. */
window.SCORES = { floor: ${RETRIEVAL_DEFAULTS.minConfidenceNeural}, pages: ${JSON.stringify(dots)} };
`);
console.log(`${count(1, 1)} of ${count(1, 1) + count(1, 0)} reminded, ${count(0, 1)} of ${count(0, 1) + count(0, 0)} raised for nothing`);
