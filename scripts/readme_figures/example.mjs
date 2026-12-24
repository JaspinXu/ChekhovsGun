/**
 * The numbers behind the `retrieval` figure, straight from the extension's own engine.
 *
 * For two pages from eval/ the same save comes first, and only one of them is about it. Each page is matched
 * the way the card does it, against saves from its own platform. Prints JSON:
 * { floor, floorNeural, zh: [page, page], en: [page, page] }. render.py runs this, so the figure cannot
 * drift from the code.
 */
import { readFile } from "node:fs/promises";
import { IDBFactory } from "fake-indexeddb";

import { RETRIEVAL_DEFAULTS } from "../../extension/core/config.js";
import { HashingEmbedder } from "../../extension/core/embed-hash.js";
import { contextAsQuery } from "../../extension/core/retrieve.js";
import { LocalEngine } from "../../extension/engine/local.js";
import { IdbStore } from "../../extension/platform/idb.js";

const PAGES = { zh: ["photo-c01", "mind-c11"], en: ["travel-c02", "music-c09"] };
// The platforms those pages are on; a save from anywhere else only has to count as somewhere else.
const URLS = { bilibili: (id) => `https://www.bilibili.com/video/BV1ev${id}`, reddit: (id) => `https://www.reddit.com/r/eval/comments/${id}/post/` };
const read = async (name) => JSON.parse(await readFile(new URL(`../../eval/${name}`, import.meta.url), "utf8"));
const [library, contexts] = await Promise.all([read("library.json"), read("contexts.json")]);

const engine = new LocalEngine(new IdbStore(new IDBFactory(), "figure"), new HashingEmbedder());
for (const { id, kind, source, title, author, folder, description, segments = [], paragraphs = [] } of library) {
  const base = { url: URLS[source]?.(id) ?? `https://example.com/${id}`, title, author, folder, description, mediaKind: kind };
  await engine.capture(kind === "video"
    ? { ...base, segments: segments.map(({ text, start }, i) => ({ text, start, end: segments[i + 1]?.start ?? start + 30 })) }
    : { ...base, text: paragraphs.join("\n") });
}

async function score(id) {
  const { title, author, description, source } = contexts.find((page) => page.id === id);
  const page = { source, sourceId: "", title, author, description, tags: [] };
  const query = contextAsQuery(page);
  const [first] = (await engine._retrieverFor(query))._scoreItems(query, { sources: new Set([source]) });
  const { hits } = await engine.relate(page, { samePlatform: true });
  return { id, title, source, first: first.item.title, score: first.score, confidence: first.confidence, fires: hits.length > 0 };
}

const out = { floor: RETRIEVAL_DEFAULTS.minConfidence, floorNeural: RETRIEVAL_DEFAULTS.minConfidenceNeural };
for (const [lang, ids] of Object.entries(PAGES)) out[lang] = await Promise.all(ids.map(score));
console.log(JSON.stringify(out, null, 1));
