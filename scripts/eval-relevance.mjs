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
 *   node scripts/eval-relevance.mjs --cross    # with --model: the pages in eval/cross-language.json, other language only
 *   node scripts/eval-relevance.mjs --llm      # also run the AI explanation's decision (needs a key, never gated)
 *
 * Every run also scores the card as it ships: kept to the page's own platform
 * (`samePlatform`), a Bilibili page only ever brings back Bilibili saves. The
 * headline numbers are the engine over the whole library, so they stay
 * comparable across versions; the "same platform" block below them compares
 * the two on the pages where it matters, and --gate checks both.
 *
 * --llm reads CHEKHOVSGUN_LLM_PROVIDER (openai|anthropic), CHEKHOVSGUN_LLM_BASE_URL,
 * CHEKHOVSGUN_LLM_MODEL and CHEKHOVSGUN_LLM_API_KEY from the environment and
 * prints the plain result and the AI-decided result side by side, with how long
 * the decision took. It uses the extension's own engine/explain.js, so it
 * measures the shipped code, and stops each call after the decision line: the
 * explanation itself is not paid for.
 */
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IDBFactory } from "fake-indexeddb";

import { IdbStore } from "../extension/platform/idb.js";
import { HashingEmbedder } from "../extension/core/embed-hash.js";
import { LocalEngine } from "../extension/engine/local.js";
import { MAX_CANDIDATES, buildExplainMessage, explainEvents, pickRelated } from "../extension/engine/explain.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const useModel = args.includes("--model");
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const gate = args.includes("--gate");
const titlesOnly = args.includes("--titles");
const useLlm = args.includes("--llm");
const crossOnly = args.includes("--cross");
const LLM_CONCURRENCY = 6;
const CARD_ITEMS = 3; // the extension's default card size
const idOf = new Map();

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
  if (crossOnly) return crossLanguage(engine, library);

  const t0 = performance.now();
  for (const item of library) {
    const { item: stored } = await engine.capture(toCapture(item));
    idOf.set(stored.id, item.id);
  }
  const indexMs = performance.now() - t0;

  const sourceOf = new Map(library.map((item) => [item.id, item.source]));
  const rows = [];
  const platformRows = [];
  const shortlists = [];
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
    const context = {
      source: ctx.source,
      sourceId: "",
      title: ctx.title,
      author: ctx.author,
      description: ctx.description,
      tags: [],
    };
    const { hits } = await engine.relate(context);
    latencies.push(performance.now() - started);
    rows.push(rowOf(ctx, gold, hits));
    const { hits: own } = await engine.relate(context, { samePlatform: true });
    platformRows.push(platformRowOf(ctx, gold, hits, own, sourceOf));
    if (useLlm) shortlists.push({ context, candidates: await engine.relateCandidates(context, { limit: MAX_CANDIDATES }) });
  }

  const llmRows = useLlm ? await decideAll(rows, shortlists) : null;

  const { pos, neg, fired } = split(rows);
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
  summary.samePlatform = reportPlatform(platformRows);
  if (llmRows) {
    const label = `with the AI decision · ${process.env.CHEKHOVSGUN_LLM_PROVIDER || "openai"} · ${process.env.CHEKHOVSGUN_LLM_MODEL || "default model"}`;
    summary.llm = report(label, llmRows);
  }
  if (jsonOut) await writeFile(jsonOut, JSON.stringify({ summary, rows, llmRows }, null, 1));
  if (gate && !useLlm) await checkGate(pos, neg, summary.samePlatform);
}

/**
 * Pages whose only relevant save is in the other language, next to pages from
 * the same fields that nothing in the library answers, with the cross-language
 * rule off and on. The pages were written before the rule was tried; its floor
 * was then picked with these and `contexts.json` in view, so read the result as
 * a tuned number, not a blind one.
 */
async function crossLanguage(engine, library) {
  const pages = JSON.parse(await readFile(join(ROOT, "eval", "cross-language.json"), "utf8"));
  for (const item of library) {
    const { item: stored } = await engine.capture(toCapture(item));
    idOf.set(stored.id, item.id);
  }
  console.log(`\ncross-language pages · ${useModel ? "multilingual-e5-small" : "hashing encoder"}${titlesOnly ? " · saves are titles only" : ""}`);
  const floor = engine.config.crossLanguageFloor;
  const runs = {};
  for (const [name, value] of [["rule off", Infinity], ["rule on", floor]]) {
    engine.config.crossLanguageFloor = value;
    const rows = runs[name] = [];
    for (const page of pages) {
      const context = { source: "web", sourceId: "", title: page.title, author: "", description: page.description, tags: [] };
      const { hits } = await engine.relate(context);
      rows.push({ ...page, top: hits.length ? idOf.get(hits[0].item.id) : null, confidence: hits.length ? hits[0].confidence : 0 });
    }
    const should = rows.filter((r) => r.relevant.length);
    const quiet = rows.filter((r) => !r.relevant.length);
    const right = should.filter((r) => r.relevant.includes(r.top));
    const wrong = should.filter((r) => r.top && !r.relevant.includes(r.top));
    const pops = quiet.filter((r) => r.top);
    console.log(`  ${name.padEnd(9)} right save ${right.length}/${should.length} · wrong save ${wrong.length} · false popups ${pops.length}/${quiet.length}`);
  }
  runs["rule on"].forEach((row, i) => {
    if (row.top && row.top !== runs["rule off"][i].top && !row.relevant.includes(row.top)) {
      console.log(`    added by the rule, not right: ${row.confidence.toFixed(2)} ${row.title} -> ${row.top}`);
    }
  });
  if (jsonOut) await writeFile(jsonOut, JSON.stringify(runs, null, 1));
}

/**
 * One page under both readings. `here` is the page's relevant saves on its own
 * platform: the only ones a card may show now.
 */
function platformRowOf(ctx, gold, wholeHits, ownHits, sourceOf) {
  const here = new Set([...gold.ids].filter((id) => sourceOf.get(id) === ctx.source));
  const whole = wholeHits.map((h) => idOf.get(h.item.id));
  const own = ownHits.map((h) => idOf.get(h.item.id));
  return {
    id: ctx.id,
    kind: !gold.fire ? "quiet" : here.size ? "here" : "elsewhere",
    whole,
    own,
    foreign: own.filter((id) => sourceOf.get(id) !== ctx.source).length,
    ownTop: own.length > 0 && here.has(own[0]),
    ownAny: own.some((id) => here.has(id)),
    wholeTop: whole.length > 0 && here.has(whole[0]),
    wholeAny: whole.some((id) => here.has(id)),
  };
}

/** The card as it ships against the whole library, on the pages where they can differ. */
function reportPlatform(rows) {
  const here = rows.filter((r) => r.kind === "here");
  const elsewhere = rows.filter((r) => r.kind === "elsewhere");
  const quiet = rows.filter((r) => r.kind === "quiet");
  const count = (list, test) => list.filter(test).length;
  const out = {
    here: here.length,
    hits: count(here, (r) => r.ownTop),
    hitsWhole: count(here, (r) => r.wholeTop),
    onCard: count(here, (r) => r.ownAny),
    onCardWhole: count(here, (r) => r.wholeAny),
    elsewhere: elsewhere.length,
    elsewhereFired: count(elsewhere, (r) => r.own.length > 0),
    elsewhereFiredWhole: count(elsewhere, (r) => r.whole.length > 0),
    quiet: quiet.length,
    falsePops: count(quiet, (r) => r.own.length > 0),
    falsePopsWhole: count(quiet, (r) => r.whole.length > 0),
    foreign: rows.reduce((n, r) => n + r.foreign, 0),
  };
  console.log(`
same platform: the card only draws on the page's own platform (whole library in brackets)`);
  console.log(`  relevant save on this platform  ${String(out.here).padStart(3)} pages  right save on top ${out.hits} (${out.hitsWhole}) · on the card ${out.onCard} (${out.onCardWhole})`);
  console.log(`  relevant saves elsewhere only   ${String(out.elsewhere).padStart(3)} pages  fired with another save ${out.elsewhereFired} (${out.elsewhereFiredWhole})`);
  console.log(`  should stay quiet               ${String(out.quiet).padStart(3)} pages  false pops ${out.falsePops} (${out.falsePopsWhole})`);
  console.log(`  saves from another platform on a card: ${out.foreign}`);
  return out;
}

function rowOf(ctx, gold, hits) {
  const ids = hits.map((h) => idOf.get(h.item.id));
  const fired = ids.length > 0;
  return {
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
  };
}

function split(rows) {
  return {
    pos: rows.filter((r) => r.shouldFire),
    neg: rows.filter((r) => !r.shouldFire),
    fired: rows.filter((r) => r.fired),
  };
}

/** The decision line for one shortlist, or null when there was no usable one. */
async function decideOnce(llm, context, candidates) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const started = performance.now();
  try {
    const message = buildExplainMessage(context, candidates);
    const count = Math.min(candidates.length, MAX_CANDIDATES);
    for await (const event of explainEvents(llm, message, count, { signal: controller.signal })) {
      if (event.type === "head") return event.unparsed ? null : { ...event, ms: performance.now() - started };
    }
    return null;
  } finally {
    clearTimeout(timer);
    // The decision is all this eval needs: the explanation is not paid for.
    controller.abort();
  }
}

/** Ask the LLM about every page's shortlist, a few at a time. A failed call keeps the plain result. */
async function decideAll(rows, shortlists) {
  const llm = {
    explain: true,
    provider: process.env.CHEKHOVSGUN_LLM_PROVIDER || "openai",
    baseUrl: process.env.CHEKHOVSGUN_LLM_BASE_URL || "",
    model: process.env.CHEKHOVSGUN_LLM_MODEL || "",
    apiKey: process.env.CHEKHOVSGUN_LLM_API_KEY || "",
  };
  if (!llm.apiKey) throw new Error("--llm needs CHEKHOVSGUN_LLM_API_KEY");
  const out = new Array(rows.length);
  const waits = [];
  let next = 0;
  let failed = 0;
  let calls = 0;
  const worker = async () => {
    while (next < rows.length) {
      const i = next++;
      const { context, candidates } = shortlists[i];
      let decision = null;
      if (candidates.length) {
        calls += 1;
        for (let attempt = 0; attempt < 2 && !decision; attempt += 1) {
          try {
            decision = await decideOnce(llm, context, candidates);
          } catch {
            // retry once, then keep the plain result
          }
        }
        if (decision) waits.push(decision.ms);
        else failed += 1;
      }
      // Nothing near the floor, or no usable answer: the plain result stands.
      const r = rows[i];
      out[i] = decision
        ? {
          ...rowOf({ id: r.id, category: r.category }, { fire: r.shouldFire, ids: new Set(r.gold) },
            pickRelated(candidates, decision.related, CARD_ITEMS)),
          explained: decision.teach.length > 0,
        }
        : r;
    }
  };
  await Promise.all(Array.from({ length: LLM_CONCURRENCY }, worker));
  waits.sort((a, b) => a - b);
  const at = (q) => (waits.length ? (waits[Math.min(waits.length - 1, Math.floor(waits.length * q))] / 1000).toFixed(1) : "-");
  console.log(`
AI decision: ${calls} calls, ${failed} failed (kept the plain result); decision p50 ${at(0.5)}s · p90 ${at(0.9)}s`);
  return out;
}

/** Print the headline numbers for a set of rows and return them. */
function report(label, rows) {
  const { pos, neg, fired } = split(rows);
  console.log(`\n== ${label}`);
  console.log(`hit rate      ${pct(pos.filter((r) => r.topCorrect).length, pos.length)}`);
  console.log(`any-hit rate  ${pct(pos.filter((r) => r.anyCorrect).length, pos.length)}`);
  console.log(`false pops    ${pct(neg.filter((r) => r.fired).length, neg.length)}`);
  console.log(`precision     ${pct(fired.filter((r) => r.shouldFire && r.topCorrect).length, fired.length)}`);
  for (const cat of [...POSITIVE, ...NEGATIVE]) {
    const group = rows.filter((r) => r.category === cat);
    const good = POSITIVE.includes(cat) ? group.filter((r) => r.topCorrect).length : group.filter((r) => !r.fired).length;
    console.log(`  ${cat.padEnd(14)} ${String(good).padStart(3)}/${group.length}`);
  }
  return {
    hitRate: pos.filter((r) => r.topCorrect).length / (pos.length || 1),
    anyHitRate: pos.filter((r) => r.anyCorrect).length / (pos.length || 1),
    falsePopRate: neg.filter((r) => r.fired).length / (neg.length || 1),
    precision: fired.filter((r) => r.shouldFire && r.topCorrect).length / (fired.length || 1),
  };
}

/** Fail when this run is worse than the recorded baseline for its embedder. */
async function checkGate(pos, neg, platform) {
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
  // The card as it ships: kept to the page's platform, it must not lose a
  // right save the whole library found, nor pop where it should not.
  const own = base.samePlatform;
  if (!own) problems.push("no samePlatform baseline for this mode in eval/baseline.json");
  else {
    if (platform.hits < own.hits) problems.push(`same-platform hits ${platform.hits}/${platform.here}, baseline ${own.hits}`);
    if (platform.falsePops > own.falsePops) problems.push(`same-platform false popups ${platform.falsePops}/${platform.quiet}, baseline ${own.falsePops}`);
    if (platform.elsewhereFired > own.elsewhereFired) {
      problems.push(`cards on pages whose saves are all elsewhere ${platform.elsewhereFired}/${platform.elsewhere}, baseline ${own.elsewhereFired}`);
    }
  }
  if (platform.hits < platform.hitsWhole) problems.push(`keeping to the platform lost right saves (${platform.hits} < ${platform.hitsWhole})`);
  if (platform.foreign) problems.push(`${platform.foreign} save(s) from another platform reached a card`);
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
