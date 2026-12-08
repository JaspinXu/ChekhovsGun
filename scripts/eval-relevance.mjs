#!/usr/bin/env node
/**
 * Relevance eval for the in-browser engine: does the card fire when it should,
 * and stay quiet when it should not?
 *
 * The dataset in `eval/` is a synthetic but realistic library (60 saves over 12
 * topics, Chinese and English, videos and posts) and 140-odd pages someone might
 * land on, each labelled with the saves a reminder would genuinely help with.
 * Labels were drafted by one model pass and checked by an independent judge pass
 * that saw the whole library; pages the two disagreed on are kept out of the
 * score (see eval/README.md).
 *
 * The pages come in six kinds, because they fail in different ways:
 *   related / cross_lang / paraphrase  → should fire, on the right save
 *   hard_negative / lexical_trap / unrelated → should stay quiet
 *
 * Usage:
 *   node scripts/eval-relevance.mjs            # hashing embedder (lite build)
 *   node scripts/eval-relevance.mjs --model    # multilingual-e5-small, needs `npm run fetch-model`
 *   node scripts/eval-relevance.mjs --json out.json
 *   node scripts/eval-relevance.mjs --gate     # exit 1 if worse than eval/baseline.json (CI runs this)
 *   node scripts/eval-relevance.mjs --titles   # every save is a bare title, as a favourites-folder scan stores it
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IDBFactory } from "fake-indexeddb";

import { IdbStore } from "../extension/platform/idb.js";
import { HashingEmbedder } from "../extension/core/embed-hash.js";
import { LocalEngine } from "../extension/engine/local.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const useModel = args.includes("--model");
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const gate = args.includes("--gate");
const titlesOnly = args.includes("--titles");

const POSITIVE = ["related", "cross_lang", "paraphrase"];
const NEGATIVE = ["hard_negative", "lexical_trap", "unrelated"];

/** A Node stand-in for the offscreen encoder, same model and prefixes. */
async function modelEmbedder() {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.allowRemoteModels = false;
  env.localModelPath = join(ROOT, "extension", "models") + "/";
  const extractor = await pipeline("feature-extraction", "multilingual-e5-small", { dtype: "q8" });
  const signature = "multilingual-e5-small:384";
  const run = async (texts, kind) => {
    const out = [];
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16).map((t) => `${kind}: ${t}`);
      const tensor = await extractor(batch, { pooling: "mean", normalize: true });
      const dim = tensor.dims[tensor.dims.length - 1];
      for (let j = 0; j < batch.length; j += 1) {
        out.push(Float32Array.from(tensor.data.slice(j * dim, (j + 1) * dim)));
      }
    }
    return out;
  };
  return {
    signature,
    usingModel: true,
    embed: (texts) => run(texts, "passage"),
    embedOne: async (text) => (await run([text], "query"))[0],
    // Queries one at a time, as the extension's EmbedProxy sends them: padding
    // a batch shifts q8 outputs enough to move a borderline page.
    embedWithSignature: async (texts, { query = false } = {}) => {
      if (!query) return { vectors: await run(texts, "passage"), signature };
      const vectors = [];
      for (const text of texts) vectors.push((await run([text], "query"))[0]);
      return { vectors, signature };
    },
  };
}

const HOSTS = {
  bilibili: (id) => `https://www.bilibili.com/video/BV1ev${id}`,
  youtube: (id) => `https://www.youtube.com/watch?v=ev${id}`,
  zhihu: (id) => `https://zhuanlan.zhihu.com/p/9${id.length}${[...id].map((c) => c.charCodeAt(0)).join("")}`,
  xiaohongshu: (id) => `https://www.xiaohongshu.com/explore/ev${id}`,
  wechat: (id) => `https://mp.weixin.qq.com/s/ev${id}`,
  juejin: (id) => `https://juejin.cn/post/7${[...id].map((c) => c.charCodeAt(0)).join("")}`,
  reddit: (id) => `https://www.reddit.com/r/eval/comments/${id}/post/`,
  medium: (id) => `https://medium.com/@eval/${id}`,
  stackoverflow: (id) => `https://stackoverflow.com/questions/9${[...id].map((c) => c.charCodeAt(0)).join("")}`,
};

/** What the extension would have captured: posts arrive as `blockText` does, one line per paragraph. */
function toCapture(item) {
  const url = (HOSTS[item.source] || HOSTS.medium)(item.id);
  // A folder scan sees only the list: link, title, folder.
  if (titlesOnly) return { url, title: item.title, folder: item.folder, mediaKind: item.kind };
  const base = {
    url,
    title: item.title,
    author: item.author,
    folder: item.folder,
    description: item.description,
    mediaKind: item.kind,
  };
  if (item.kind === "video") {
    const segments = item.segments.map((s, i, all) => ({
      text: s.text,
      start: s.start,
      end: all[i + 1] ? all[i + 1].start : s.start + 30,
    }));
    return { ...base, segments };
  }
  return { ...base, text: item.paragraphs.join("\n") };
}

/**
 * Final labels: the judge saw the whole library at once, so its strong matches
 * win; a page the generator called related but the judge rejected (or only
 * half-accepted) is ambiguous and left out of the score rather than guessed.
 */
function goldOf(ctx) {
  const judge = ctx.judge || [];
  const strong = new Set(judge.filter((m) => m.grade === 2).map((m) => m.id));
  const weak = new Set(judge.filter((m) => m.grade === 1).map((m) => m.id));
  const gen = new Set(ctx.relevant || []);
  if (!ctx.judge) return null;
  if (strong.size) {
    // generator ids that the judge at least half-agreed with also count
    for (const id of gen) if (weak.has(id)) strong.add(id);
    return { fire: true, ids: strong };
  }
  if (gen.size || weak.size) return null; // disagreement or borderline only
  return { fire: false, ids: new Set() };
}

const pct = (n, d) => (d ? `${((100 * n) / d).toFixed(1)}%` : "—");

async function main() {
  const library = JSON.parse(await readFile(join(ROOT, "eval", "library.json"), "utf8"));
  const contexts = JSON.parse(await readFile(join(ROOT, "eval", "contexts.json"), "utf8"));

  const embedder = useModel ? await modelEmbedder() : new HashingEmbedder();
  const store = new IdbStore(new IDBFactory(), "eval");
  const engine = new LocalEngine(store, embedder);

  const idOf = new Map();
  const t0 = performance.now();
  for (const item of library) {
    const { item: stored } = await engine.capture(toCapture(item));
    idOf.set(stored.id, item.id);
  }
  const indexMs = performance.now() - t0;

  const rows = [];
  let scored = 0;
  let skipped = 0;
  const latencies = [];
  for (const ctx of contexts) {
    const gold = goldOf(ctx);
    if (!gold) {
      skipped += 1;
      continue;
    }
    scored += 1;
    const started = performance.now();
    const { hits } = await engine.relate({
      source: ctx.source,
      sourceId: "",
      title: ctx.title,
      author: ctx.author,
      description: ctx.description,
      tags: [],
    });
    latencies.push(performance.now() - started);
    const ids = hits.map((h) => idOf.get(h.item.id));
    const fired = ids.length > 0;
    rows.push({
      id: ctx.id,
      category: ctx.category,
      shouldFire: gold.fire,
      gold: [...gold.ids],
      fired,
      top: ids[0] || null,
      hits: ids,
      topCorrect: fired && gold.ids.has(ids[0]),
      anyCorrect: ids.some((id) => gold.ids.has(id)),
      confidence: hits[0] ? Number(hits[0].confidence.toFixed(3)) : 0,
    });
  }

  const pos = rows.filter((r) => r.shouldFire);
  const neg = rows.filter((r) => !r.shouldFire);
  const fired = rows.filter((r) => r.fired);
  const summary = {
    embedder: embedder.signature,
    library: library.length,
    scored,
    skippedAmbiguous: skipped,
    hitRate: pos.filter((r) => r.topCorrect).length / (pos.length || 1),
    anyHitRate: pos.filter((r) => r.anyCorrect).length / (pos.length || 1),
    falsePopRate: neg.filter((r) => r.fired).length / (neg.length || 1),
    precision: fired.filter((r) => r.shouldFire && r.topCorrect).length / (fired.length || 1),
    indexSeconds: Number((indexMs / 1000).toFixed(2)),
    relateP50ms: Number(latencies.sort((a, b) => a - b)[Math.floor(latencies.length / 2)].toFixed(1)),
    byCategory: {},
  };
  for (const cat of [...POSITIVE, ...NEGATIVE]) {
    const group = rows.filter((r) => r.category === cat);
    summary.byCategory[cat] = POSITIVE.includes(cat)
      ? { n: group.length, hit: group.filter((r) => r.shouldFire ? r.topCorrect : !r.fired).length }
      : { n: group.length, quiet: group.filter((r) => !r.fired).length };
  }

  console.log(`\nembedder      ${summary.embedder}${titlesOnly ? " · saves are titles only" : ""}`);
  console.log(`library       ${library.length} saves · ${scored} pages scored · ${skipped} ambiguous left out`);
  console.log(`hit rate      ${pct(pos.filter((r) => r.topCorrect).length, pos.length)}  (should fire, right save on top; ${pos.length} pages)`);
  console.log(`any-hit rate  ${pct(pos.filter((r) => r.anyCorrect).length, pos.length)}  (right save anywhere on the card)`);
  console.log(`false pops    ${pct(neg.filter((r) => r.fired).length, neg.length)}  (should stay quiet but fired; ${neg.length} pages)`);
  console.log(`precision     ${pct(fired.filter((r) => r.shouldFire && r.topCorrect).length, fired.length)}  (cards whose top save was right)`);
  console.log(`index ${summary.indexSeconds}s · relate p50 ${summary.relateP50ms}ms\n`);
  for (const cat of [...POSITIVE, ...NEGATIVE]) {
    const c = summary.byCategory[cat];
    const good = c.hit ?? c.quiet;
    console.log(`  ${cat.padEnd(14)} ${String(good).padStart(3)}/${String(c.n).padEnd(3)} ${POSITIVE.includes(cat) ? "fired on the right save" : "stayed quiet"}`);
  }
  if (jsonOut) await writeFile(jsonOut, JSON.stringify({ summary, rows }, null, 1));
  if (gate) await checkGate(pos, neg);
}

/** Fail when this run is worse than the recorded baseline for its embedder. */
async function checkGate(pos, neg) {
  const all = JSON.parse(await readFile(join(ROOT, "eval", "baseline.json"), "utf-8"));
  const base = all[`${useModel ? "model" : "hash"}${titlesOnly ? "Titles" : ""}`];
  if (!base) throw new Error("no baseline for this mode in eval/baseline.json");
  const now = {
    positives: pos.length,
    hits: pos.filter((r) => r.topCorrect).length,
    negatives: neg.length,
    falsePops: neg.filter((r) => r.fired).length,
  };
  const problems = [];
  if (now.positives !== base.positives || now.negatives !== base.negatives) {
    problems.push(`dataset changed (${now.positives}/${now.negatives} pages, baseline ${base.positives}/${base.negatives}); update eval/baseline.json`);
  }
  if (now.hits < base.hits) problems.push(`hits ${now.hits}/${now.positives}, baseline ${base.hits}`);
  if (now.falsePops > base.falsePops) problems.push(`false popups ${now.falsePops}/${now.negatives}, baseline ${base.falsePops}`);
  if (problems.length) {
    console.error(`eval gate FAILED: ${problems.join("; ")}`);
    process.exitCode = 1;
  } else {
    const better = now.hits > base.hits || now.falsePops < base.falsePops;
    console.log(`eval gate passed${better ? " (better than baseline: consider raising it)" : ""}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
