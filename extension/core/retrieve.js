/**
 * Hybrid retrieval: dense vectors + BM25, fused, diversified, aggregated.
 * Port of `chekhovsgun/rag/retriever.py`.
 *
 * *Why hybrid.* The zero-download embedder is a hashed bag of n-grams; it
 * captures topical drift but misses exact terminology ("KV cache", "BV1xx4y1…").
 * BM25 is the mirror image. Fusing them recovers most of what a real encoder
 * would give you, and keeps working when you *do* plug one in.
 *
 * *Why RRF and not a weighted score sum.* Cosine similarity and BM25 live on
 * incomparable scales, and BM25's range shifts with corpus size. Reciprocal
 * Rank Fusion only looks at ranks, so it needs no calibration and cannot be
 * destabilised by one outlier score.
 *
 * *Why a per-item cap instead of MMR.* A 40-minute lecture produces dozens of
 * near-identical chunks. Results are aggregated up to the *item*, so multiple
 * passages from one save are corroborating evidence, not redundancy — and MMR
 * actively deletes them, including the single best-matching passage, because it
 * sits closest to an already-selected sibling. Capping how many chunks each
 * item may contribute spreads results across saves while keeping each save's
 * strongest evidence intact.
 */

import { RETRIEVAL_DEFAULTS } from "./config.js";
import { STATUS_ACTIVE } from "./ids.js";
import { cpLength, cpSlice, languageOf, scriptOf, strip, tokenize } from "./text.js";

// Chunk kinds carry different amounts of signal: a title match is a strong
// topical hint, a description match is weaker (descriptions are full of
// boilerplate). Kept deliberately mild — rank-fusion scores are tightly packed,
// so a larger spread would let a weak title match outrank a passage that was
// the top result of *both* retrievers.
const KIND_WEIGHT = {
  title: 1.06,
  transcript: 1.0,
  body: 1.0,
  comment: 0.95,
  description: 0.92,
};

function rrf(rankedIds, k) {
  const out = new Map();
  rankedIds.forEach((cid, rank) => out.set(cid, 1.0 / (k + rank + 1)));
  return out;
}

export function partitionByScript(weights) {
  const buckets = { cjk: new Map(), latin: new Map(), mixed: new Map(weights) };
  for (const [token, weight] of weights) {
    // Python: any(ord(ch) > 0x2E80 for ch in token), astral characters included.
    const bucket = [...token].some((ch) => ch.codePointAt(0) > 0x2e80) ? "cjk" : "latin";
    buckets[bucket].set(token, weight);
  }
  return buckets;
}

/**
 * IDF-weighted recall of the query's vocabulary inside this passage.
 *
 * Two corrections make this number mean what it should. *Unknown words are
 * ignored*: `buckets` already excludes tokens the library has never seen, so
 * "how I made my React app faster" is judged on `react` alone rather than being
 * diluted by four words no saved item could contain. *Scripts are scored
 * separately*: a Chinese query term cannot appear in an English transcript no
 * matter how relevant that transcript is, so an English passage is scored only
 * against the query's latin terms. Without this, every cross-language match
 * looks irrelevant — and a library of Chinese and English saves is exactly the
 * case this project is built for.
 */
export function coverage(buckets, text, chunkTokens) {
  let weights = buckets[scriptOf(text)];
  if (!weights || !weights.size) weights = buckets.mixed;
  if (!weights.size) return 0.0;

  let total = 0;
  for (const w of weights.values()) total += w;
  if (total <= 0) return 0.0;

  let matchedWeight = 0;
  let matchedCount = 0;
  for (const [token, weight] of weights) {
    if (chunkTokens.has(token)) {
      matchedWeight += weight;
      matchedCount += 1;
    }
  }
  if (!matchedCount) return 0.0;

  const ratio = Math.min(1.0, matchedWeight / total);
  // A ratio computed from a single shared word is not evidence, however rare
  // that word looks in a small library — "红烧肉的做法" and a Redis talk both
  // contain 做法, and both would otherwise score a perfect 1.0. Saturating on
  // the *number* of distinct matched terms caps a lone match well below a
  // genuine multi-term overlap, and approaches 1.0 as the overlap grows.
  const saturation = matchedCount / (matchedCount + 0.8);
  return ratio * saturation;
}

/**
 * The query terms a passage actually shares, rarest first.
 *
 * Display-only: the card highlights these so the reader sees *why* an old
 * bookmark surfaced. Single CJK characters are skipped (highlighting every 的
 * is noise), and a term already inside a longer kept term is dropped. CJK
 * comes back as overlapping bigrams (注意, 意力); the card marks every
 * character any of them covers, so the run reads as 注意力.
 */
export function matchedTerms(buckets, chunkTokens, max = 24) {
  const weights = new Map();
  for (const bucket of Object.values(buckets)) {
    for (const [token, weight] of bucket) {
      if (chunkTokens.has(token) && token.length >= 2) {
        weights.set(token, Math.max(weights.get(token) || 0, weight));
      }
    }
  }
  const ranked = [...weights.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .map(([token]) => token);
  const kept = [];
  for (const token of ranked) {
    if (kept.some((k) => k.includes(token))) continue;
    kept.push(token);
    if (kept.length >= max) break;
  }
  return kept;
}

/**
 * Blend semantic similarity with literal term coverage into one 0..1 gate.
 *
 * Either signal alone is exploitable: cosine similarity from a hashed embedder
 * reads high for any two texts in the same register, and term coverage reads
 * high when a long passage happens to contain the query's words scattered
 * across unrelated sentences. Requiring both to be non-trivial is what stops
 * "a monad is a design pattern" from surfacing under a query about chunking.
 */
export function confidenceOf(dense, cov) {
  dense = Math.max(0, Math.min(1, dense));
  cov = Math.max(0, Math.min(1, cov));
  const arithmetic = 0.45 * dense + 0.55 * cov;
  const geometric = Math.sqrt(dense * cov); // zero unless *both* signals fire
  return 0.55 * arithmetic + 0.45 * geometric;
}

/**
 * The same gate when a neural encoder made the vectors.
 *
 * It already reads meaning, so similarity leads and shared words only add to
 * it. The blend above asks for both, which silenced matches told in other words
 * and let a bare title with two everyday words through. How much a shared word
 * adds depends on who wrote the query: a page runs to hundreds of words and
 * shares some with anything, a typed search is a few words someone chose.
 */
export function confidenceNeural(dense, cov, wordWeight) {
  dense = Math.max(0, Math.min(1, dense));
  cov = Math.max(0, Math.min(1, cov));
  return Math.min(1, dense + wordWeight * cov);
}

/**
 * Penalty applied when only lexical evidence exists. Chosen so that a passage
 * still has to reach ~0.39 coverage to clear the 0.33 confidence floor — a
 * genuine multi-term overlap, not one shared word.
 */
const LEXICAL_ONLY_FACTOR = 0.85;

/**
 * Confidence for a chunk whose vector cannot be compared to the query.
 *
 * This is not the same situation as "the encoder looked and saw nothing".
 * `confidenceOf` deliberately multiplies in a geometric term that is zero
 * unless *both* signals fire, so feeding it `dense = 0` for a chunk that simply
 * has no comparable vector would gate that chunk out permanently, no matter how
 * well its text matches. That state is reachable in normal use — it is exactly
 * what every chunk looks like between the moment the neural encoder becomes
 * available and the moment the background re-embed reaches that chunk — so the
 * missing signal is treated as unknown rather than as evidence of irrelevance,
 * and the surviving signal is discounted instead of annihilated.
 */
export function confidenceLexicalOnly(cov) {
  return Math.max(0, Math.min(1, cov)) * LEXICAL_ONLY_FACTOR;
}

export class Retriever {
  /**
   * @param {import("./index-memory.js").MemoryIndex} index
   * @param {{embedOne(text: string): Float32Array}} embedder
   */
  constructor(index, embedder, config = null) {
    this.index = index;
    this.embedder = embedder;
    this.config = { ...RETRIEVAL_DEFAULTS, ...(config || {}) };
  }

  searchChunks(query, { limit = null, excludeItems = null, sources = null } = {}) {
    const cfg = this.config;
    limit = limit || cfg.topKChunks;
    query = strip(query || "");
    if (!query) return [];

    // `sources` narrows both scans before the pool is cut: filtering only
    // afterwards let a big platform fill all 64 places and starve a small one.
    const pool = Math.max(limit * 4, 64);
    sources = sources && sources.size ? sources : null;
    const { hits: dense, background } = this.index.denseScan(
      this.embedder.embedOne(query), pool, sources,
      this.hashed() ? Infinity : cfg.crossLanguageMinItems
    );
    const lexical = this.index.lexicalSearch(query, pool, sources);
    if (!dense.length && !lexical.length) return [];

    // Neural encoders are anisotropic: two texts about nothing in common
    // still score 0.1 with ours and ~0.8 with some others, more in a library
    // that is all one field, and more again within one language. Measuring
    // each query against its own background (its mean similarity to the saves
    // in the passage's language) and keeping only the lift above it makes one
    // gate work for any encoder. The hashing encoder's background is ~0.02 for
    // the whole library, so this barely moves it.
    // The mean only stands for "unrelated" once the library is big enough that
    // most of it is about something else; in a handful of saves it is mostly
    // the match itself, so small libraries keep raw scores.
    const usable = this.index.itemCount >= cfg.minLibraryItems;
    const whole = background.get("");
    const lift = (cid, s) => {
      const language = background.size > 1 ? languageOf(this.index.chunks.get(cid).text) : "";
      const base = background.get(language) ?? whole;
      return usable && base > 0 ? Math.max(0, (s - base) / (1 - base)) : s;
    };
    const denseScores = new Map(dense.map(([cid, s]) => [cid, lift(cid, s)]));
    const lexicalScores = new Map(lexical);
    const fusedDense = rrf(dense.map(([cid]) => cid), cfg.rrfK);
    const fusedLexical = rrf(lexical.map(([cid]) => cid), cfg.rrfK);

    const fused = new Map();
    for (const [cid, score] of fusedDense) {
      fused.set(cid, (fused.get(cid) || 0) + cfg.denseWeight * score);
    }
    for (const [cid, score] of fusedLexical) {
      fused.set(cid, (fused.get(cid) || 0) + cfg.lexicalWeight * score);
    }

    const candidateIds = [...fused.keys()]
      .sort((a, b) => fused.get(b) - fused.get(a))
      .slice(0, pool);

    // Apply filters and per-kind weighting before diversification, so the cap
    // ranks only things the caller can actually use.
    const relevance = new Map();
    const filtered = [];
    for (const cid of candidateIds) {
      const chunk = this.index.chunks.get(cid);
      if (!chunk) continue;
      const item = this.index.items.get(chunk.itemId);
      if (!item) continue;
      if (excludeItems && excludeItems.has(item.id)) continue;
      if (sources && !sources.has(this.index.platformOfItem(item.id))) continue;
      filtered.push(cid);
      relevance.set(cid, fused.get(cid) * (KIND_WEIGHT[chunk.kind] ?? 1.0));
    }
    if (!filtered.length) return [];

    // Spread the budget across saves: one long lecture must not consume the
    // whole candidate list, but each save keeps its strongest passages.
    const perItem = new Map();
    const selected = [];
    for (const cid of filtered.sort((a, b) => relevance.get(b) - relevance.get(a))) {
      const itemId = this.index.chunks.get(cid).itemId;
      const used = perItem.get(itemId) || 0;
      if (used >= cfg.maxChunksPerItem) continue;
      perItem.set(itemId, used + 1);
      selected.push(cid);
      if (selected.length >= limit) break;
    }

    return selected
      .map((cid) => {
        const chunk = this.index.chunks.get(cid);
        return {
          chunk,
          item: this.index.items.get(chunk.itemId),
          score: relevance.get(cid),
          denseScore: denseScores.get(cid) || 0,
          lexicalScore: lexicalScores.get(cid) || 0,
        };
      })
      .sort((a, b) => b.score - a.score);
  }

  /**
   * Score and rank candidate items before applying confidence / score-ratio
   * cuts. `typed` marks words someone put into the search box.
   */
  _scoreItems(query, { limit = null, excludeItems = null, sources = null, typed = false } = {}) {
    const cfg = this.config;
    const hashed = this.hashed();
    const wordWeight = typed ? cfg.wordWeightTyped : cfg.wordWeight;
    const confidenceFor = (dense, cov) =>
      hashed ? confidenceOf(dense, cov) : confidenceNeural(dense, cov, wordWeight);
    limit = limit || cfg.topKItems;
    const hits = this.searchChunks(query, {
      limit: Math.max(cfg.topKChunks, limit * 6),
      excludeItems,
      sources,
    });
    if (!hits.length) return [];

    const grouped = new Map();
    for (const hit of hits) {
      if (!grouped.has(hit.item.id)) grouped.set(hit.item.id, []);
      grouped.get(hit.item.id).push(hit);
    }
    for (const group of grouped.values()) group.sort((a, b) => b.score - a.score);

    const queryBuckets = partitionByScript(
      this.index.idfWeights(tokenize(query).filter((t) => cpLength(t) >= 2))
    );

    const results = [];
    for (const group of grouped.values()) {
      const best = group[0].score;
      // Extra matching passages are corroborating evidence, but with sharply
      // diminishing returns — one strong match beats five weak ones.
      const support = group.slice(1, 4).reduce((n, h) => n + h.score, 0) * 0.25;
      const perChunk = group.slice(0, 4).map((h) => {
        const cov = coverage(queryBuckets, h.chunk.text, this.index.tokensOf(h.chunk.id));
        return this.index.hasVector(h.chunk.id)
          ? confidenceFor(h.denseScore, cov)
          : confidenceLexicalOnly(cov);
      });
      // A page's context is a title plus a few hundred characters of
      // description, and a passage is ~420 characters, so one passage can
      // only ever echo part of it. The item's best few passages together are
      // the fairer test of "same subject"; per-passage scores still count so
      // a single strong passage is not diluted.
      const windows = group.length > 1 ? [group.slice(0, 3)] : [];
      for (const win of windows) {
        const union = new Set(win.flatMap((h) => [...this.index.tokensOf(h.chunk.id)]));
        const cov = coverage(queryBuckets, win[0].chunk.text, union);
        const vectored = win.filter((h) => this.index.hasVector(h.chunk.id));
        perChunk.push(
          vectored.length
            ? confidenceFor(Math.max(...vectored.map((h) => h.denseScore)), cov)
            : confidenceLexicalOnly(cov)
        );
      }
      const confidence = Math.max(...perChunk);
      results.push({
        item: group[0].item,
        score: best + support,
        chunks: group.slice(0, 3).map((h) => h.chunk),
        timestamps: group
          .slice(0, 3)
          .filter((h) => h.chunk.kind === "transcript")
          .map((h) => h.chunk.start),
        confidence,
        // Measured on the passage a card quotes (the first that is not the
        // title), so every term handed over can actually be highlighted there.
        terms: matchedTerms(
          queryBuckets,
          this.index.tokensOf(
            (group.slice(0, 3).find((h) => h.chunk.kind !== "title") || group[0]).chunk.id
          )
        ),
      });
    }

    // Final ordering is driven by confidence, with the fusion score as a
    // tie-breaker rather than the primary signal. Rank fusion over-rewards a
    // long passage that merely shares common bigrams with the query;
    // confidence is the calibrated "is this the same subject" number, and
    // measuring both on the golden set put the right answer first in every case
    // only once confidence carried ~80% of the weight. With a neural encoder
    // the rank adds nothing: confidence alone decides.
    results.sort((a, b) => orderOf(b, hashed) - orderOf(a, hashed));
    return results;
  }

  /** Apply confidence and relative-score cuts without mutating `results`. */
  _selectItems(results, { limit = null, floor = null } = {}) {
    if (!results.length) return [];
    const cfg = this.config;
    const cap = limit || cfg.topKItems;
    const cut = floor === null ? this.confidenceFloor() : floor;
    // Two cuts, doing two different jobs. `confidence` is absolute and
    // corpus-independent: it answers "is this the same subject at all?".
    // `minScoreRatio` is relative: once a query has one excellent match, it
    // suppresses the long tail that merely ranked next.
    const top = results[0].score || 1.0;
    return results
      .filter((r) => r.confidence >= cut && r.score / top >= cfg.minScoreRatio)
      .slice(0, cap)
      .map((result) => ({ ...result, score: Number(Math.min(1, result.score / top).toFixed(5)) }));
  }

  /** What the search box asks: chunk hits, up to the item the user actually saved. */
  searchItems(
    query,
    { limit = null, excludeItems = null, sources = null, minScore = null } = {}
  ) {
    const cap = limit || this.config.topKItems;
    const scored = this._scoreItems(query, { limit: cap, excludeItems, sources, typed: true });
    if (!scored.length) return [];
    const floor = minScore === null ? this.confidenceFloor() : minScore;
    return this._selectItems(scored, { limit: cap, floor });
  }

  /** The two encoders' confidences are different sums, so each has its own floor. */
  confidenceFloor() {
    return this.hashed() ? this.config.minConfidence : this.config.minConfidenceNeural;
  }

  /** True when the vectors come from the hashing encoder (or there are none). */
  hashed() {
    const signature = this.index.embedderSignature || "";
    return !signature || signature.startsWith("local-hash") || !this.index.vectors.length;
  }

  /**
   * Saves that came close to the floor, for a second opinion.
   *
   * Same readings as `relate` (the full page, and with hashed vectors the page's
   * title against a title-only save), but the bar is `slack` below the floor. The result is a
   * shortlist for the optional LLM review, not a decision: `relate` itself is
   * untouched, so without a key nothing changes.
   *
   * What `relate` would show must be on it, the save in the other language
   * included: the review replaces the plain result, so a save it never saw
   * would lose its card to near misses in the page's own language.
   */
  relateCandidates(context, { limit = 5, excludeItems = null, slack = null, sources = null } = {}) {
    const cfg = this.config;
    const exclude = this.relateExclusions(context, excludeItems);
    const margin = slack === null ? cfg.llmReviewSlack : slack;
    const nearFloor = Math.max(0, this.confidenceFloor() - margin);
    const query = contextAsQuery(context);
    const title = this.titleReading(context);
    const scoredQuery = this._scoreItems(query, { limit, excludeItems: exclude, sources });
    const scoredTitle = title && title !== query
      ? this._scoreItems(title, { limit, excludeItems: exclude, sources })
      : null;

    const nearHits = this._selectItems(scoredQuery, { limit, floor: nearFloor });
    const nearEchoes = scoredTitle
      ? this._selectItems(scoredTitle, { limit, floor: nearFloor })
        .filter((hit) => this.index.isTitleOnly(hit.item.id))
      : [];
    const near = nearEchoes.length ? mergeRelated(nearHits, nearEchoes, limit, this.hashed()) : nearHits;

    const plainHits = this._relateByWords(context, {
      limit, excludeItems, sources, scoredQuery, scoredTitle,
    });
    if (plainHits.length) return near;
    const [across] = this._relateAcrossLanguages(context, { excludeItems, sources });
    if (!across) return near;
    return [across, ...near.filter((hit) => hit.item.id !== across.item.id)].slice(0, limit);
  }

  /**
   * The page's title when it gets a reading of its own, else "". Only hashed
   * vectors need one (see `_relateByWords`); a neural encoder matches a bare
   * title to a whole page by meaning, and the second reading only added false
   * popups there.
   */
  titleReading(context) {
    return this.hashed() ? contextTitleQuery(context) : "";
  }

  /** What a page's own card may never list: itself, and (by config) finished saves. */
  relateExclusions(context, excludeItems) {
    const cfg = this.config;
    const exclude = new Set(excludeItems || []);
    if (cfg.excludeSameVideo && context.source && context.sourceId) {
      exclude.add(`${context.source}:${context.sourceId}`);
    }
    if (cfg.excludeDigested) {
      // Items marked 学完了 stop firing. They stay fully searchable — the point
      // is to stop being interrupted about them, not to hide them.
      for (const item of this.index.items.values()) {
        if (item.status && item.status !== STATUS_ACTIVE) exclude.add(item.id);
      }
    }
    return exclude;
  }

  /**
   * The core "your bookmark is about to fire" query. `sources` (a Set) keeps
   * it to saves from those platforms; the card passes the page's own.
   */
  relate(context, { limit = null, excludeItems = null, sources = null } = {}) {
    const hits = this._relateByWords(context, { limit, excludeItems, sources });
    // Only a page with nothing to show in its own words looks further, so
    // this can add a card but never change one.
    return hits.length ? hits : this._relateAcrossLanguages(context, { excludeItems, sources });
  }

  /**
   * The one save in the other language that answers this very page, or none.
   *
   * The lead over the runner-up is taken across the whole library, before
   * `sources`: a save that wins only because its platform has few others has
   * not shown that it is the right one.
   */
  _relateAcrossLanguages(context, { excludeItems = null, sources = null } = {}) {
    const cfg = this.config;
    if (this.hashed()) return []; // hashed vectors share nothing across scripts
    const query = contextAsQuery(context);
    const language = languageOf(query);
    if (!language) return [];
    const exclude = this.relateExclusions(context, excludeItems);
    const ranked = this.index
      .crossLanguageScan(this.embedder.embedOne(query), language, cfg.crossLanguageMinItems)
      .filter((row) => !exclude.has(row.itemId));
    if (ranked.length < 2) return [];
    const [best, second] = ranked;
    const confidence = Math.min(1, best.score + (best.score - second.score));
    // A bare title says less about its save, so it has to match more clearly.
    const margin = this.index.isTitleOnly(best.itemId) ? cfg.titleMatchMargin : 0;
    if (confidence < cfg.crossLanguageFloor + margin) return [];
    if (sources && sources.size && !sources.has(this.index.platformOfItem(best.itemId))) return [];
    const chunks = best.chunkIds.slice(0, 3).map((id) => this.index.chunks.get(id));
    return [{
      item: this.index.items.get(best.itemId),
      score: 1,
      chunks,
      timestamps: chunks.filter((c) => c.kind === "transcript").map((c) => c.start),
      confidence,
      terms: [],
    }];
  }

  _relateByWords(
    context,
    { limit = null, excludeItems = null, sources = null, scoredQuery = null, scoredTitle = null } = {}
  ) {
    const cfg = this.config;
    const cap = limit || cfg.topKItems;
    const exclude = this.relateExclusions(context, excludeItems);
    const query = contextAsQuery(context);
    const scored = scoredQuery ?? this._scoreItems(query, { limit: cap, excludeItems: exclude, sources });
    const hits = this._selectItems(scored, { limit: cap });
    // A save scanned from a favourites folder is a title alone. Against a
    // video page's uploader, dozen tags and plug for likes, a twenty-character
    // title cannot cover enough of the query, so even the save the page ranks
    // first stays under the floor. Read that one save like with like, the
    // page's title against its title, and let it through only when that
    // reading is clearly confident: two readings agreeing on one save is the
    // evidence a bare title cannot give on its own. Saves with a transcript or
    // body keep the full query, whose description is what tells a lexical
    // trap from the real subject.
    const title = this.titleReading(context);
    if (!title || title === query) return hits;
    const [lead] = scored;
    if (!lead || !this.index.isTitleOnly(lead.item.id)) return hits;
    if (hits.some((hit) => hit.item.id === lead.item.id)) return hits;
    const floor = this.confidenceFloor() + cfg.titleMatchMargin;
    const titleScored = scoredTitle ?? this._scoreItems(title, { limit: cap, excludeItems: exclude, sources });
    const echo = this._selectItems(titleScored, { limit: cap })
      .find((hit) => hit.item.id === lead.item.id && hit.confidence >= floor);
    if (!echo) return hits;
    return mergeRelated(hits, [echo], cap, true);
  }
}

/** Mirrors `Context.title_query` in `chekhovsgun/models.py`. */
export function contextTitleQuery(context) {
  return strip(context.title || "");
}

/** What `_scoreItems` sorts by. Mirrors `_order_of`. */
function orderOf(hit, hashed) {
  return hashed ? hit.score * (0.2 + 0.8 * hit.confidence) : hit.confidence;
}

/**
 * The page's answer plus the one title-only save its title confirmed, in
 * `_scoreItems`' order. Mirrors `_merge_related`.
 */
function mergeRelated(first, second, limit, hashed) {
  const best = new Map();
  for (const hit of [...first, ...second]) {
    const kept = best.get(hit.item.id);
    if (!kept || hit.confidence > kept.confidence) best.set(hit.item.id, hit);
  }
  return [...best.values()].sort((a, b) => orderOf(b, hashed) - orderOf(a, hashed)).slice(0, limit);
}

/** Mirrors `Context.as_query` in `chekhovsgun/models.py`. */
export function contextAsQuery(context) {
  return strip(
    [
      context.title,
      context.author,
      (context.tags || []).join(" "),
      cpSlice(context.description || "", 0, 600),
    ]
      .filter(Boolean)
      .join("\n")
  );
}
