#!/usr/bin/env node
/**
 * Relevance eval for the in-browser engine: does the card fire when it should,
 * and stay quiet when it should not?
 *
 * Three synthetic but realistic sets (eval/README.md says how they were made and
 * labelled). `eval/` itself is the one thresholds are picked on: 60 saves over 12
 * topics, Chinese and English, videos and posts, and 144 pages someone might
 * land on. `eval/holdout` is the same with 12 other topics and is only ever
 * checked. `eval/heavy` is someone with forty saves in each of four fields.
 *
 * The pages come in six kinds, because they fail in different ways:
 *   related / cross_lang / paraphrase  → should fire, on the right save
 *   hard_negative / lexical_trap / unrelated → should stay quiet
 *
 * Usage:
 *   node scripts/eval-relevance.mjs            # hashed vectors (lite build)
 *   node scripts/eval-relevance.mjs --model    # the on-device encoder, needs `npm run fetch-model`
 *   node scripts/eval-relevance.mjs --set holdout   # or heavy
 *   node scripts/eval-relevance.mjs --titles   # every save is a bare title, as most favourites-folder scans store it
 *   node scripts/eval-relevance.mjs --intro    # title, author and intro, what Bilibili's folders give
 *   node scripts/eval-relevance.mjs --all      # every set as each of those three, one line a run
 *   node scripts/eval-relevance.mjs --gate     # exit 1 if worse than eval/baseline.json (CI runs --all --gate)
 *   node scripts/eval-relevance.mjs --searches # the search box instead of the card
 *   node scripts/eval-relevance.mjs --cross    # with --model: the pages in eval/cross-language.json, other language only
 *   node scripts/eval-relevance.mjs --llm      # also run the AI explanation's decision (needs a key, never gated)
 *   node scripts/eval-relevance.mjs --json out.json
 *
 * Every run also scores the card as it ships: kept to the page's own platform
 * (`samePlatform`), a Bilibili page only ever brings back Bilibili saves. The
 * headline numbers are the engine over the whole library; the "same platform"
 * block below them compares the two on the pages where it matters. Sets with a
 * `searches.json` also score the card on a site's own search page. --gate
 * checks all three.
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
import { LocalEngine, NEAR } from "../extension/engine/local.js";
import { MAX_CANDIDATES, buildExplainMessage, explainEvents, pickRelated } from "../extension/engine/explain.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const useModel = args.includes("--model");
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : null;
const gate = args.includes("--gate");
const everything = args.includes("--all");
const useLlm = args.includes("--llm");
const RUN = {
  set: args.includes("--set") ? args[args.indexOf("--set") + 1] : "main",
  saves: args.includes("--titles") ? "titles" : args.includes("--intro") ? "intro" : "full",
};
/** What a save holds: the whole page, what a list with an intro gives, or a bare title. Heavy saves have no more than an intro. */
const RUNS = [
  ...["main", "holdout"].flatMap((set) => ["full", "intro", "titles"].map((saves) => ({ set, saves }))),
  { set: "heavy", saves: "full" }, { set: "heavy", saves: "titles" },
];
const folder = (set) => join(ROOT, "eval", ...(set === "main" ? [] : [set]));
const read = async (...path) => JSON.parse(await readFile(join(...path), "utf8"));
const LLM_CONCURRENCY = 6;
const CARD_ITEMS = 3; // the extension's default card size
const idOf = new Map();

const POSITIVE = ["related", "cross_lang", "paraphrase"];
const NEGATIVE = ["hard_negative", "lexical_trap", "unrelated"];

/** The offscreen document's encoder, with the files it ships, behind the interface `LocalEngine` expects. */
async function modelEmbedder() {
  const { Encoder } = await import("../extension/engine/encoder.js");
  const { ModelEmbedder } = await import("../extension/engine/embed-proxy.js");
  const ort = await import("../extension/vendor/ort.wasm.min.mjs");
  ort.env.wasm.numThreads = 1;
  const encoder = await Encoder.load(ort, async (file) => {
    const bytes = await readFile(join(ROOT, "extension", "models", "bekko-a8m", file));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  });
  const { signature } = new ModelEmbedder();
  const seen = new Map(); // the same pages come back with every run
  const embed = async (texts) => {
    const vectors = [];
    for (const text of texts) {
      if (!seen.has(text)) seen.set(text, (await encoder.embed([text]))[0]);
      vectors.push(seen.get(text));
    }
    return vectors;
  };
  return {
    signature,
    usingModel: true,
    embed,
    embedOne: async (text) => (await embed([text]))[0],
    embedWithSignature: async (texts) => ({ vectors: await embed(texts), signature }),
  };
}

const digits = (id) => [...id].map((c) => c.charCodeAt(0)).join("");
const HOSTS = {
  bilibili: (id) => `https://www.bilibili.com/video/BV1ev${id}`,
  youtube: (id) => `https://www.youtube.com/watch?v=ev${id}`,
  zhihu: (id) => `https://zhuanlan.zhihu.com/p/9${id.length}${digits(id)}`,
  xiaohongshu: (id) => `https://www.xiaohongshu.com/explore/${digits(id).padStart(24, "0")}`,
  wechat: (id) => `https://mp.weixin.qq.com/s/ev${id}`,
  juejin: (id) => `https://juejin.cn/post/7${digits(id)}`,
  reddit: (id) => `https://www.reddit.com/r/eval/comments/${id}/post/`,
  medium: (id) => `https://medium.com/@eval/${id}`,
  stackoverflow: (id) => `https://stackoverflow.com/questions/9${digits(id)}`,
};

/** What the extension would have captured: posts arrive as `blockText` does, one line per paragraph. */
function toCapture(item, saves) {
  const url = (HOSTS[item.source] || HOSTS.medium)(item.id);
  // A folder scan sees only the list: link, title, folder, on some sites an intro.
  if (saves === "titles") return { url, title: item.title, folder: item.folder, mediaKind: item.kind };
  const base = {
    url,
    title: item.title,
    author: item.author,
    folder: item.folder,
    description: item.description,
    mediaKind: item.kind,
  };
  if (saves === "intro") return base;
  if (item.kind === "video" && item.segments.length) {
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

/** An engine holding one set's library, as the extension would after saving every item. */
async function engineWith(embedder, { set, saves }) {
  const library = await read(folder(set), "library.json");
  const engine = new LocalEngine(new IdbStore(new IDBFactory(), "eval"), embedder);
  idOf.clear();
  for (const item of library) {
    const { item: stored } = await engine.capture(toCapture(item, saves));
    idOf.set(stored.id, item.id);
  }
  // Two addresses read as one page would quietly shrink the library.
  if (idOf.size !== library.length) throw new Error(`${library.length} saves became ${idOf.size}`);
  return { engine, library };
}

async function main() {
  const embedder = useModel ? await modelEmbedder() : new HashingEmbedder();
  if (args.includes("--cross")) return crossLanguage(embedder);
  if (args.includes("--searches")) return searches(embedder);
  const out = [];
  for (const run of everything ? RUNS : [RUN]) out.push({ ...run, ...(await relevance(embedder, run)) });
  if (jsonOut) await writeFile(jsonOut, JSON.stringify(everything ? out : out[0], null, 1));
  if (gate && !useLlm) await checkGate(out);
}

async function relevance(embedder, run) {
  const contexts = await read(folder(run.set), "contexts.json");
  const t0 = performance.now();
  const { engine, library } = await engineWith(embedder, run);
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

  const samePlatform = platformCounts(platformRows);
  const onSearch = await searchPages(engine, run.set, sourceOf);
  const counts = {
    positives: pos.length, hits: pos.filter((r) => r.topCorrect).length,
    negatives: neg.length, falsePops: neg.filter((r) => r.fired).length, samePlatform, onSearch,
  };
  if (everything) {
    console.log(
      `${run.set.padEnd(8)} ${run.saves.padEnd(6)}  hit rate ${pct(counts.hits, counts.positives).padStart(5)} (${counts.hits}/${counts.positives})  ` +
      `false pops ${pct(counts.falsePops, counts.negatives).padStart(5)} (${counts.falsePops}/${counts.negatives})  precision ${pct(fired.filter((r) => r.shouldFire && r.topCorrect).length, fired.length).padStart(6)}  ` +
      `own platform ${samePlatform.hits}/${samePlatform.here}, false pops ${samePlatform.falsePops}` +
      (onSearch ? `  search pages ${onSearch.words + onSearch.idea + onSearch.broad}/${onSearch.asked.words + onSearch.asked.idea + onSearch.asked.broad}, false pops ${onSearch.absent + onSearch.trap}` : "")
    );
    return { summary, rows, counts };
  }
  console.log(`\nembedder      ${summary.embedder} · ${run.set} set · saves hold ${{ full: "the whole page", intro: "title, author and intro", titles: "a title only" }[run.saves]}`);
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
  reportPlatform(samePlatform);
  if (onSearch) {
    const { asked } = onSearch;
    console.log(`
on a site's own search page: the save looked for is on the card
  words from its title       ${onSearch.words} of ${asked.words}
  what it was about          ${onSearch.idea} of ${asked.idea}
  one broad word             ${onSearch.broad} of ${asked.broad}
and a card nobody needed was raised
  something never saved      ${onSearch.absent} of ${asked.absent}
  a title's word, not its subject  ${onSearch.trap} of ${asked.trap}`);
  }
  summary.samePlatform = samePlatform;
  summary.onSearch = onSearch;
  if (llmRows) {
    const label = `with the AI decision · ${process.env.CHEKHOVSGUN_LLM_PROVIDER || "openai"} · ${process.env.CHEKHOVSGUN_LLM_MODEL || "default model"}`;
    summary.llm = report(label, llmRows);
  }
  return { summary, rows, llmRows, counts };
}

/**
 * Pages whose only relevant save is in the other language, next to pages from
 * the same fields that nothing in the library answers, with the cross-language
 * rule off and on. The pages were written before the rule was tried; its floor
 * was then picked with these and `contexts.json` in view, so read the result as
 * a tuned number, not a blind one.
 */
async function crossLanguage(embedder) {
  const pages = await read(folder("main"), "cross-language.json");
  const { engine } = await engineWith(embedder, { set: "main", saves: RUN.saves });
  console.log(`\ncross-language pages · ${embedder.signature} · saves: ${RUN.saves}`);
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
 * The search box: does the save come back when its owner types a word they
 * remember from it, or only what it was about, and what do searches for things
 * that were never saved get? As the library page runs it: sure results, or
 * when there are none the closest few, shown as a guess.
 */
async function searches(embedder) {
  console.log(`\nsearches · ${embedder.signature}`);
  const names = { words: "a word from the title", idea: "what it was about", broad: "one broad word", absent: "nothing saved" };
  const out = [];
  for (const set of ["main", "holdout"]) {
    const list = await read(folder(set), "searches.json");
    for (const saves of ["full", "intro", "titles"]) {
      const { engine } = await engineWith(embedder, { set, saves });
      const tally = {};
      for (const { q, kind, wants } of list) {
        if (kind === "trap") continue; // asked for, a title with the word in it is an answer
        const row = tally[kind] ??= { n: 0, sure: 0, guess: 0, found: 0 };
        row.n += 1;
        const sure = await engine.search(q, { limit: 10 });
        const shown = sure.length ? sure : await engine.search(q, NEAR);
        if (sure.length) row.sure += 1;
        else if (shown.length) row.guess += 1;
        if (wants && shown.slice(0, 5).some((hit) => idOf.get(hit.item.id) === wants)) row.found += 1;
      }
      out.push({ set, saves, ...tally });
      console.log(`  ${set.padEnd(8)}${saves.padEnd(7)}${Object.entries(tally).map(([kind, r]) => (kind === "absent"
        ? `${names[kind]}: ${r.sure} answered, ${r.guess} guessed of ${r.n}`
        : `${names[kind]}: found ${r.found}/${r.n}`)).join(" · ")}`);
    }
  }
  if (jsonOut) await writeFile(jsonOut, JSON.stringify(out, null, 1));
}

/**
 * The card on a site's own search page. A search for a save is typed on the
 * platform it was saved from; one for something never saved is tried on every
 * platform, and counts when any of them raises a card.
 */
async function searchPages(engine, set, sourceOf) {
  const list = await read(folder(set), "searches.json").catch(() => null);
  if (!list) return null;
  const platforms = [...new Set(sourceOf.values())];
  const none = () => ({ words: 0, idea: 0, broad: 0, absent: 0, trap: 0 });
  const out = { ...none(), asked: none() };
  for (const { q, kind, wants } of list) {
    out.asked[kind] += 1;
    for (const source of wants ? [sourceOf.get(wants)] : platforms) {
      const hits = await engine.relateSearch(q, { source, limit: CARD_ITEMS });
      if (wants ? hits.some((hit) => idOf.get(hit.item.id) === wants) : hits.length) {
        out[kind] += 1;
        break;
      }
    }
  }
  return out;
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

function platformCounts(rows) {
  const here = rows.filter((r) => r.kind === "here");
  const elsewhere = rows.filter((r) => r.kind === "elsewhere");
  const quiet = rows.filter((r) => r.kind === "quiet");
  const count = (list, test) => list.filter(test).length;
  return {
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
}

/** The card as it ships against the whole library, on the pages where they can differ. */
function reportPlatform(out) {
  console.log(`
same platform: the card only draws on the page's own platform (whole library in brackets)`);
  console.log(`  relevant save on this platform  ${String(out.here).padStart(3)} pages  right save on top ${out.hits} (${out.hitsWhole}) · on the card ${out.onCard} (${out.onCardWhole})`);
  console.log(`  relevant saves elsewhere only   ${String(out.elsewhere).padStart(3)} pages  fired with another save ${out.elsewhereFired} (${out.elsewhereFiredWhole})`);
  console.log(`  should stay quiet               ${String(out.quiet).padStart(3)} pages  false pops ${out.falsePops} (${out.falsePopsWhole})`);
  console.log(`  saves from another platform on a card: ${out.foreign}`);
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

/** Fail when a run is worse than what eval/baseline.json records for it. */
async function checkGate(runs) {
  const baseline = (await read(folder("main"), "baseline.json"))[useModel ? "model" : "hash"];
  const problems = [];
  let better = false;
  for (const { set, saves, counts: now } of runs) {
    const base = baseline[`${set} ${saves}`];
    const fail = (what) => problems.push(`${set} ${saves}: ${what}`);
    if (!base) {
      fail("no baseline");
      continue;
    }
    const own = now.samePlatform;
    if (now.positives !== base.positives || now.negatives !== base.negatives) {
      fail(`dataset changed (${now.positives}/${now.negatives} pages, baseline ${base.positives}/${base.negatives})`);
    }
    if (now.hits < base.hits) fail(`hits ${now.hits}, baseline ${base.hits}`);
    if (now.falsePops > base.falsePops) fail(`false popups ${now.falsePops}, baseline ${base.falsePops}`);
    // The card as it ships: kept to the page's platform, it must not lose a
    // right save the whole library found, nor pop where it should not.
    if (own.hits < base.ownHits) fail(`same-platform hits ${own.hits}, baseline ${base.ownHits}`);
    if (own.falsePops > base.ownFalsePops) fail(`same-platform false popups ${own.falsePops}, baseline ${base.ownFalsePops}`);
    if (own.elsewhereFired > base.elsewhereFired) {
      fail(`cards on pages whose saves are all elsewhere ${own.elsewhereFired}, baseline ${base.elsewhereFired}`);
    }
    if (own.hits < own.hitsWhole) fail(`keeping to the platform lost right saves (${own.hits} < ${own.hitsWhole})`);
    if (own.foreign) fail(`${own.foreign} save(s) from another platform reached a card`);
    if (now.onSearch) {
      for (const [kind, was] of Object.entries(base.onSearch || { words: Infinity })) {
        const found = ["words", "idea", "broad"].includes(kind);
        const is = now.onSearch[kind];
        if (found ? is < was : is > was) fail(`search pages, ${kind}: ${is} cards, baseline ${was}`);
      }
    }
    if (now.hits > base.hits || now.falsePops < base.falsePops) better = true;
  }
  if (problems.length) {
    console.error(`eval gate FAILED: ${problems.join("; ")}`);
    process.exitCode = 1;
  } else {
    console.log(`eval gate passed${better ? " (better than baseline: consider raising it)" : ""}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
