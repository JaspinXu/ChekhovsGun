/**
 * The in-browser engine: storage + core, behind the same shape as the remote
 * one so `background.js` can call either without caring which it has.
 *
 * Everything durable lives in IndexedDB. The MV3 service worker that hosts this
 * is killed after ~30s idle and restarted on the next message, so this class
 * holds nothing it cannot rebuild — the in-memory index is a cache keyed on the
 * store's revision counter, exactly as the Python `Store` caches its BM25
 * postings and vector matrix.
 */

import { RETRIEVAL_DEFAULTS } from "../core/config.js";
import { chunkItem } from "../core/chunker.js";
import { dot } from "../core/embed-hash.js";
import { MemoryIndex } from "../core/index-memory.js";
import { Retriever, contextAsQuery, contextTitleQuery } from "../core/retrieve.js";
import { isCjk, strip, tokenize, wellFormed } from "../core/text.js";
import { makeChunkId, makeItemId, savedDay, STATUS_ACTIVE, STATUS_DIGESTED } from "../core/ids.js";
import { identifyUrl, platformOf, withoutTracking } from "../core/sites.js";

// How long a page's query vectors are shared between calls (see _queryVectors).
const QUERY_MEMO_MS = 5000;
// A re-save with less than this share of the text we hold is a glimpse of it, not an edit.
const THINNER = 0.5;
// Of a save from a list, this many passages go through the model at once: its title, and where the text starts.
const FIRST_PASSAGES = 2;

/**
 * Someone who typed a question is better served by the closest saves, said to
 * be a guess, than by nothing: when `search` is sure of nothing, search again
 * with this. The card never does: unasked for, a guess is an interruption.
 */
export const NEAR = Object.freeze({ limit: 5, minScore: 0.2 });

/**
 * What a save has to reach to be raised on a site's own search page, by
 * encoder. Higher than in the library's search box: there you asked us.
 * `titled` is enough for a title holding everything typed, once that is more
 * than one word: 番茄 is in the title of 番茄工作法 too (eval/README.md).
 */
export const SURE = Object.freeze({ hashed: 0.48, model: 0.52, titled: 0.4 });

// `pair`: how many of a platform's newest saves are compared, how many of the
// closest pairs are tried for real, and when two titles are one series.
const PAIR_POOL = 300;
const PAIR_TRIES = 8;
const PAIR_ALIKE = 0.7;

export class LocalEngine {
  /**
   * @param {import("../platform/idb.js").IdbStore} store
   * @param {{embed(texts: string[]): Promise<Float32Array[]>, embedOne(text: string): Promise<Float32Array>|Float32Array, signature: string}} embedder
   */
  constructor(store, embedder, config = null) {
    this.store = store;
    this.embedder = embedder;
    this.config = { ...RETRIEVAL_DEFAULTS, ...(config || {}) };
    this._index = null;
    this._indexRevision = -1;
    this._indexSignature = "";
    this._building = null;
  }

  /** Swap the embedder (hash → neural) without discarding the library. */
  setEmbedder(embedder) {
    this.embedder = embedder;
    this._index = null; // the vector matrix is now for the wrong space
  }

  async index(signature = this.embedder.signature) {
    if (
      this._index &&
      this._indexRevision === this.store.revision &&
      this._indexSignature === signature
    ) {
      return this._index.refresh();
    }
    const revision = this.store.revision;
    // Callers arriving during a build share it: several tabs restored at once
    // otherwise each loaded and indexed the whole library.
    const flight = this._building;
    if (flight && flight.revision === revision && flight.signature === signature) {
      return flight.promise;
    }
    const entry = { revision, signature };
    entry.promise = (async () => {
      const [items, chunks] = await Promise.all([
        this.store.allItems(),
        this.store.allChunks(),
      ]);
      const built = new MemoryIndex(items, chunks, signature);
      // A write during the read must force the next query to refresh this view.
      this._index = built;
      this._indexRevision = revision;
      this._indexSignature = signature;
      return built;
    })().finally(() => {
      if (this._building === entry) this._building = null;
    });
    this._building = entry;
    return entry.promise;
  }

  /**
   * Run a storage write, then apply it to the live index instead of leaving a
   * stale revision that costs a full reload on the next query. Only when this
   * write was the sole change since the index was current and `patch` accepts
   * the index's embedding space; otherwise the revision mismatch rebuilds.
   */
  async _write(write, patch) {
    const before = this.store.revision;
    const result = await write();
    const index = this._index;
    if (
      index &&
      this._indexRevision === before &&
      this.store.revision === before + 1 &&
      patch(index, result) !== false
    ) {
      this._indexRevision = before + 1;
    }
    return result;
  }

  /**
   * Retrieval takes a pre-computed query vector rather than an embedder,
   * because the neural backend is asynchronous (it lives in the offscreen
   * document) while `Retriever` is synchronous throughout. The query is one
   * string, so embedding it once up front costs nothing and keeps the whole
   * ranking path free of promises.
   */
  async _retrieverFor(...queries) {
    const texts = [...new Set(queries.filter(Boolean))];
    const { vectors, signature } = await this._queryVectors(texts);
    // Embedding can demote the model. Build the view for the resulting space,
    // so this very query receives lexical fallback for the model's old rows.
    const index = await this.index(signature);
    const byText = new Map(texts.map((text, i) => [text, vectors[i]]));
    const embedOne = (text) => {
      const vector = byText.get(text);
      if (!vector) throw new Error("query was not embedded up front");
      return vector;
    };
    return new Retriever(index, { embedOne }, this.config);
  }

  /** The page as a whole, plus its title when that gets a reading of its own (`titleReading`). */
  async _retrieverForPage(query, context) {
    const title = contextTitleQuery(context);
    if (!this.embedder.usingModel) return this._retrieverFor(query, title);
    const retriever = await this._retrieverFor(query);
    // The model may have failed on this very page, leaving hashed vectors.
    return retriever.titleReading(context) ? this._retrieverFor(query, title) : retriever;
  }

  /**
   * Query vectors, shared by calls that ask for the same texts moments apart.
   * With the AI explanation on, a card runs `relate` and `relateCandidates`
   * on one page together, and the encoder should not read the page twice. A
   * failure is not kept, and nothing outlives a few seconds (the model may
   * arrive meanwhile).
   */
  _queryVectors(texts) {
    const key = JSON.stringify(texts);
    const memo = this._queryMemo;
    if (memo && memo.key === key && Date.now() - memo.at < QUERY_MEMO_MS) return memo.promise;
    const promise = this._embed(texts);
    this._queryMemo = { key, at: Date.now(), promise };
    promise.catch(() => {
      if (this._queryMemo && this._queryMemo.promise === promise) this._queryMemo = null;
    });
    return promise;
  }

  async _embed(texts) {
    const encoder = this.embedder;
    if (encoder.embedWithSignature) return encoder.embedWithSignature(texts);
    const { signature } = encoder;
    return { vectors: await encoder.embed(texts), signature };
  }

  /** `minScore` replaces the confidence floor (see `handleSearch`). */
  async search(query, { limit = null, minScore = null } = {}) {
    if (!(query || "").trim()) return [];
    const retriever = await this._retrieverFor(query);
    return retriever.searchItems(query, { limit, minScore });
  }

  /**
   * What was typed into a site's own search, answered from the saves of that
   * platform. Nobody asked us, so the card's rules hold: enough saves for a
   * confidence to mean something, nothing marked 学完了, and `SURE` as the bar.
   */
  async relateSearch(query, { source = "", url = "", limit = 5, excludeItems = null } = {}) {
    const index = await this.index();
    if (index.itemCount < this.config.minLibraryItems) return [];
    const typed = tokenize(query);
    if (!typed.length) return [];
    // Chinese goes without spaces: four characters are about two words.
    const several = /\S\s+\S/.test(query) || [...query].filter(isCjk).length >= 4;
    const retriever = await this._retrieverFor(query);
    const floor = retriever.hashed() ? SURE.hashed : SURE.model;
    const hits = retriever.searchItems(query, {
      limit: limit * 2,
      excludeItems: retriever.relateExclusions({}, excludeItems),
      sources: pagePlatform({ source, url }, true),
      minScore: several ? SURE.titled : floor,
    });
    return hits.filter(({ item, confidence }) => {
      if (confidence >= floor) return true;
      const title = new Set(tokenize(item.title));
      return typed.every((word) => title.has(word));
    }).slice(0, limit);
  }

  /**
   * The unprompted "you already saved this" query.
   *
   * Returns `[]` rather than throwing when the library is too small: confidence
   * leans on IDF, and IDF means nothing over a handful of documents — in a
   * three-item library every word looks rare, so an unrelated page matches on
   * one shared common word. Explicit search is never gated this way.
   *
   * `samePlatform` keeps the answer to saves from the page's own platform
   * (`context.source`): the card asks for it, so a Bilibili video only ever
   * brings back Bilibili saves. Without it the whole library competes, which
   * is what the relevance eval measures.
   */
  async relate(context, { limit = null, excludeItems = null, samePlatform = false } = {}) {
    const index = await this.index();
    if (index.itemCount < this.config.minLibraryItems) {
      return { hits: [], gated: true, itemCount: index.itemCount };
    }
    const query = contextAsQuery(context);
    if (!query.trim()) return { hits: [], gated: false, itemCount: index.itemCount };
    const retriever = await this._retrieverForPage(query, context);
    return {
      hits: retriever.relate(context, { limit, excludeItems, sources: pagePlatform(context, samePlatform) }),
      gated: false,
      itemCount: index.itemCount,
    };
  }

  /**
   * The shortlist for the optional LLM review: saves near the floor, in the same
   * shape as `relate`'s hits. Same library-size gate; never changes `relate`.
   */
  async relateCandidates(
    context,
    { limit = 5, excludeItems = null, slack = null, samePlatform = false } = {}
  ) {
    const index = await this.index();
    if (index.itemCount < this.config.minLibraryItems) return [];
    const query = contextAsQuery(context);
    if (!query.trim()) return [];
    const retriever = await this._retrieverForPage(query, context);
    return retriever.relateCandidates(context, {
      limit, excludeItems, slack, sources: pagePlatform(context, samePlatform),
    });
  }

  /**
   * Two of your own saves from one platform that belong together, to show what
   * this does with your own things: open `page`, and the card brings back
   * `brings`, the older of the two. The closest titles are the candidates;
   * which of them is offered is `relate`'s word, so the card that was promised
   * is the card that comes. `context` is what it was asked with. Null when the
   * library has no such pair. `prefer` is a platform to look at first.
   */
  async pair(prefer = "") {
    const index = (await this.index()).refresh();
    if (index.itemCount < this.config.minLibraryItems) return null;
    const pools = new Map();
    index.vectorIds.forEach((id, at) => {
      const { kind, itemId } = index.chunks.get(id);
      const item = index.items.get(itemId);
      if (kind !== "title" || !item || item.status !== STATUS_ACTIVE || [...item.title].length < 6) return;
      const platform = platformOf(item.source, item.url);
      if (!pools.has(platform)) pools.set(platform, []);
      pools.get(platform).push({ item, vector: index.vectors[at], words: new Set(tokenize(item.title).filter((word) => word.length > 1)) });
    });
    const platforms = [...pools.keys()].filter((name) => name && name !== "web")
      .sort((a, b) => (b === prefer) - (a === prefer) || pools.get(b).length - pools.get(a).length);
    for (const platform of platforms) {
      const pool = pools.get(platform).sort((a, b) => b.item.savedAt - a.item.savedAt).slice(0, PAIR_POOL);
      const close = [];
      pool.forEach((one, i) => {
        for (const other of pool.slice(i + 1)) {
          // Part 2 of the same series, or the same author again, shows little.
          if (one.item.author && one.item.author === other.item.author) continue;
          const shared = [...one.words].filter((word) => other.words.has(word)).length;
          if (shared > PAIR_ALIKE * Math.max(one.words.size, other.words.size)) continue;
          close.push({ page: one.item, brings: other.item, near: dot(one.vector, other.vector) });
        }
      });
      close.sort((a, b) => b.near - a.near);
      let best = null;
      for (const { page, brings } of close.slice(0, PAIR_TRIES)) {
        const context = { source: page.source, sourceId: page.sourceId, url: page.url, title: page.title, author: page.author, tags: page.tags, description: page.description };
        const { hits } = await this.relate(context, { limit: 1, excludeItems: [page.id], samePlatform: true });
        if (hits[0]?.item.id === brings.id && hits[0].confidence > (best?.confidence || 0)) {
          best = { page, brings, context, confidence: hits[0].confidence };
        }
      }
      if (best) return best;
    }
    return null;
  }

  // ----------------------------------------------------------------- ingest

  /**
   * Take a captured page or video into the library.
   *
   * @param {object} capture `{source, sourceId, title, url, ...}` plus either
   *   `segments` (timed or untimed passages) or `body` text.
   * @param {{quick?: boolean}} options `quick`, for one of hundreds: the model
   *   reads how it starts, and `later` passages get their vectors from the
   *   re-embed alarm. A long article takes seconds to read; its title and first
   *   lines are what most reminders go by, and keywords find the rest meanwhile.
   */
  async capture(capture, { quick = false } = {}) {
    capture = wellFormedCapture(capture);
    const item = await normalizeCapture(capture);
    const segments = segmentsOf(capture);
    const existing = await this.store.getItem(item.id);
    // A teaser, or nothing, where the first save had the whole description: a
    // video card in a feed, a page still loading. The full one stays, on the
    // item and in what is indexed (without captions it is most of a video).
    if (existing && item.description.length < (existing.description || "").length * THINNER) {
      item.description = existing.description;
    }
    if (existing && existing.hasTranscript && (await this._isThinner(item.id, segments))) {
      // A re-save from a page whose text did not load (a lazy feed card, a
      // video whose subtitles are behind a login), or showing a fraction of it
      // (a timeline's teaser of a long post), must not wipe the passages
      // indexed the first time. Refresh what the page did tell us and keep
      // the rest.
      const stored = await this._write(
        () => this.store.updateItem(item.id, (prev) => ({
          ...prev,
          title: item.title || prev.title,
          author: item.author || prev.author,
          description: item.description || prev.description,
          thumbnail: item.thumbnail || prev.thumbnail,
          folder: item.folder || prev.folder,
          tags: item.tags.length ? item.tags : prev.tags,
          ...savedDay(prev, item),
        })),
        (index, next) => next && index.setItem(next)
      );
      await this.store.logEvent("capture", { itemId: item.id, source: item.source });
      return { item: stored, chunks: null, created: false, later: 0 };
    }
    const chunks = chunkItem(item, segments, this.config, capture.comments || []);

    const texts = onOneLine(chunks);
    const hash = quick && this.embedder.usingModel && this.embedder.hash;
    const first = hash ? FIRST_PASSAGES : texts.length;
    const { vectors, signature } = await this._embed(texts.slice(0, first));
    const hashed = texts.length > first ? await hash.embed(texts.slice(first)) : [];
    const rows = chunks.map((chunk, i) => ({
      ...chunk,
      // Computed once here because tokenising the candidate set on every query
      // was the single largest cost in the Python hot path.
      tokens: tokenize(chunk.text),
      vector: i < first ? vectors[i] : hashed[i - first],
      embedder: i < first ? signature : hash.signature,
    }));

    // Embedding takes a while. If the user deleted the item meanwhile, writing
    // now would bring it back; the store checks inside its own transaction.
    const stored = await this._write(
      () => this.store.replaceItem(
        { ...item, hasTranscript: segments.length > 0 },
        rows,
        { onlyIfExists: Boolean(existing) }
      ),
      (index, merged) => merged ? signature === this._indexSignature && index.replaceItem(merged, rows) !== false : false
    );
    if (!stored) return { item: null, chunks: 0, created: false, later: 0 };
    await this.store.logEvent("capture", { itemId: item.id, source: item.source });
    return { item: stored, chunks: rows.length, created: !existing, later: hashed.length };
  }

  /** Whether these segments are less than half the text already indexed: the backend's `_is_thinner`. */
  async _isThinner(itemId, segments) {
    if (!segments.length) return true;
    const body = (await this.store.chunksOf(itemId)).filter((c) => c.kind === "body" || c.kind === "transcript");
    if (!body.length) return false;
    const chars = (rows) => rows.reduce((sum, row) => sum + row.text.length, 0);
    const had = Math.max(1, chars(body) - this.config.chunkOverlapChars * (body.length - 1));
    return chars(segments) < had * THINNER;
  }

  /**
   * Take an exported item back in: its stored passages as they were, embedded
   * by whichever encoder this browser has. Passages are not re-chunked, so an
   * export → import round trip returns exactly what was indexed.
   */
  async restore(row, passages, { quick = false } = {}) {
    row = wellFormedCapture(row);
    const item = await normalizeCapture(row);
    const existing = await this.store.getItem(item.id);
    const kept = passages.filter((p) => p && typeof p.text === "string" && p.text.trim());
    if (existing && holdsMore(await this.store.chunksOf(item.id), kept)) {
      // An older backup, or one from a browser that only scanned the list: the
      // library already has more of this item. Take only what is missing here.
      const stored = await this._write(
        () => this.store.updateItem(item.id, (prev) => ({
          ...prev,
          author: prev.author || item.author,
          folder: prev.folder || item.folder,
          thumbnail: prev.thumbnail || item.thumbnail,
          tags: prev.tags && prev.tags.length ? prev.tags : item.tags,
          ...savedDay(prev, item),
        })),
        (index, next) => next && index.setItem(next)
      );
      if (stored) return { created: false };
    }
    // quick: hash vectors now (cheap); the re-embed alarm upgrades them later.
    const hash = quick && this.embedder.hash;
    const { vectors, signature } = hash
      ? { vectors: await hash.embed(onOneLine(kept)), signature: hash.signature }
      : await this._embed(onOneLine(kept));
    const rows = kept.map((p, i) => ({
      id: makeChunkId(item.id, p.ordinal ?? i, p.text),
      itemId: item.id,
      ordinal: p.ordinal ?? i,
      kind: p.kind || "body",
      text: p.text,
      start: p.start || 0,
      end: p.end || 0,
      tokens: tokenize(p.text),
      vector: vectors[i],
      embedder: signature,
    }));
    await this._write(
      () => this.store.replaceItem(
        {
          ...item,
          savedAt: row.savedAt || item.savedAt,
          status: row.status || STATUS_ACTIVE,
          digestedAt: row.digestedAt || 0,
          hasTranscript: rows.some((r) => r.kind === "transcript" || r.kind === "body"),
        },
        rows
      ),
      (index, merged) => signature === this._indexSignature && index.replaceItem(merged, rows) !== false
    );
    return { created: !existing };
  }

  async mark(itemId, status = STATUS_DIGESTED) {
    const item = await this._write(
      () => this.store.setStatus(itemId, status),
      (index, changed) => changed && index.setItem(changed)
    );
    if (item) await this.store.logEvent(status, { itemId });
    return item;
  }

  async unmark(itemId) {
    return this.mark(itemId, STATUS_ACTIVE);
  }

  async remove(itemId) {
    await this._write(() => this.store.deleteItem(itemId), (index) => index.removeItem(itemId));
  }

  async has(url) {
    const identity = await identifyUrl(url);
    if (await this.store.getItem(makeItemId(identity.source, identity.sourceId))) return true;
    return Boolean(await this.store.findItemByUrl(withoutTracking(url))); // saved when its site had another id
  }

  /**
   * Whether a list says something the library does not have of a save it
   * already holds: its words, its author, or the day it was really saved.
   * Importing again fills these in for what earlier versions took as a title.
   */
  async lacks(row) {
    const { source, sourceId } = await identifyUrl(row.url);
    const item = await this.store.getItem(makeItemId(source, sourceId));
    if (!item) return false;
    const says = (value) => Boolean(String(value || "").trim());
    return (says(row.text) && !item.hasTranscript)
      || (says(row.excerpt) && !item.description)
      || (says(row.author) && !item.author)
      || (row.saved_at > 0 && (item.imported || row.saved_at < item.savedAt - 86400));
  }

  async stats() {
    // Row counts only: the popup asks for this on a cold worker, and building
    // the search index here cost seconds to minutes on a big library.
    const signature = this.embedder.signature;
    const [stats, covered] = await Promise.all([
      this.store.stats(),
      this.store.countChunksByEmbedder(signature),
    ]);
    return {
      ...stats,
      embedder: signature,
      vectorCoverage: stats.chunks ? covered / stats.chunks : 1, // as MemoryIndex
      minLibraryItems: this.config.minLibraryItems,
      ready: stats.items >= this.config.minLibraryItems,
    };
  }

  /**
   * Re-embed one batch of chunks left behind by an embedder change.
   *
   * Deliberately incremental: the caller loops until this reports zero so the
   * work is spread across service-worker wake-ups rather than held in one long
   * task that the browser may kill halfway through.
   */
  async reembedBatch(size = 64) {
    const target = this.embedder.signature;
    const stale = await this.store.chunksNeedingEmbedding(target, size);
    if (!stale.length) return 0;
    const { vectors, signature } = await this._embed(onOneLine(stale));
    // The encoder can change mid-batch (the model was switched off, the
    // offscreen document crashed). Writing those vectors would stamp the
    // batch with the wrong space; write nothing and say "try again", which is
    // not the same as 0, "nothing left to do".
    if (signature !== target) return -1;
    const updates = stale.map((chunk, i) => ({ id: chunk.id, vector: vectors[i] }));
    await this._write(
      () => this.store.putVectors(updates, signature),
      (index) => signature === this._indexSignature && index.setVectors(updates, signature) !== false
    );
    return stale.length;
  }
}

/** The page's own platform as a filter, when the caller asked for one. */
function pagePlatform(context, samePlatform) {
  if (!samePlatform) return null;
  const platform = platformOf(context.source, context.url);
  return platform ? new Set([platform]) : null;
}

/**
 * Unpaired surrogates become U+FFFD. A page cut at a UTF-16 index can end in
 * half an emoji; the backend makes the same replacement on what it receives,
 * so both engines store, chunk and hash the same text.
 */
function wellFormedCapture(capture) {
  const out = { ...(capture || {}) };
  for (const key of ["title", "author", "text", "body", "excerpt", "description", "folder"]) {
    if (typeof out[key] === "string") out[key] = wellFormed(out[key]);
  }
  if (Array.isArray(out.tags)) out.tags = out.tags.map((tag) => wellFormed(tag));
  if (Array.isArray(out.segments)) {
    out.segments = out.segments.map((s) =>
      typeof s === "string" ? wellFormed(s) : { ...s, text: wellFormed(s.text || "") });
  }
  return out;
}

/** Whether these stored passages say more than those: the text itself first, then everything indexed. */
function holdsMore(stored, incoming) {
  const chars = (rows) => rows.reduce((sum, row) => sum + row.text.length, 0);
  const body = (rows) => chars(rows.filter((row) => (row.kind || "body") === "body" || row.kind === "transcript"));
  const had = body(stored);
  const brings = body(incoming);
  return had > brings || (had === brings && chars(stored) > chars(incoming));
}

async function normalizeCapture(capture) {
  let url;
  try {
    url = new URL(capture.url);
  } catch {
    throw new Error("capture needs a valid HTTP(S) URL");
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("capture needs a valid HTTP(S) URL");
  }
  // The content script reads the page; it does not decide what the page *is*.
  // Identity comes from the URL through the same rules the Python side uses, so
  // a page captured here and the same page synced by an adapter collide on one
  // id instead of appearing twice.
  const identity = await identifyUrl(capture.url || "");
  const source = capture.source || identity.source || "web";
  const sourceId = capture.sourceId || capture.source_id || identity.sourceId || capture.url || "";
  const mediaKind = capture.mediaKind || capture.media_kind || identity.mediaKind || "post";

  return {
    id: capture.id || makeItemId(source, sourceId),
    source,
    sourceId,
    title: capture.title || "",
    url: withoutTracking(url.href),
    author: capture.author || "",
    // A video's `excerpt` is its description; a post's is a preview of a body
    // we are also indexing, and the chunker drops it in that case so one item
    // cannot dominate its own results.
    description: capture.description || capture.excerpt || "",
    thumbnail: capture.thumbnail || "",
    duration: capture.duration || 0,
    publishedAt: capture.publishedAt || capture.published_at || 0,
    savedAt: capture.savedAt || capture.saved_at || Date.now() / 1000,
    // From a list that does not say when: `savedAt` is the day it came in.
    imported: Boolean(capture.imported),
    folder: capture.folder || "",
    lang: capture.lang || "",
    tags: capture.tags || [],
    mediaKind,
    status: STATUS_ACTIVE,
  };
}

/** What is embedded: a passage's lines matter to the link, not to its meaning. */
const onOneLine = (passages) => passages.map(({ text }) => text.replace(/\n/g, " "));

/**
 * Accept either timed segments (a subtitle track) or a plain body string.
 * A post's paragraphs arrive as untimed segments so the chunker can keep them
 * addressable without pretending they have timestamps.
 */
function segmentsOf(capture) {
  if (Array.isArray(capture.segments) && capture.segments.length) {
    return capture.segments.map((s) =>
      typeof s === "string"
        ? { text: s, start: 0, end: 0 }
        : { text: s.text || "", start: s.start || 0, end: s.end || 0 }
    );
  }
  // `text` is what the page recipes produce; `body` is what a direct API caller
  // would send. Both mean the same thing.
  const body = strip(String(capture.body || capture.text || ""));
  if (!body) return [];
  // Recipes join a post's blocks with single newlines (one per <p>/<li>), so
  // splitting on blank lines only would hand the chunker the whole article as
  // one indivisible segment, and so one chunk however long the post.
  return body
    .split(/\n+/)
    .map((p) => strip(p))
    .filter(Boolean)
    .map((text) => ({ text, start: 0, end: 0 }));
}
