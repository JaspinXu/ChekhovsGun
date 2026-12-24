/**
 * The in-memory searchable view of the library — the JavaScript counterpart of
 * the caches `chekhovsgun.rag.store.Store` builds in `_ensure_caches`.
 *
 * Storage (IndexedDB, or SQLite on Android) hands over plain rows; everything
 * queries need — the BM25 postings, the vector matrix, the per-chunk token sets
 * — is derived here. Tokens are computed once at write time and carried on the
 * row, because tokenising the candidate set on every query was the single
 * largest cost in the Python hot path and would be worse here.
 */

import { Bm25Index } from "./bm25.js";
import { dot } from "./embed-hash.js";
import { platformOf } from "./sites.js";
import { languageOf, tokenize } from "./text.js";

export class MemoryIndex {
  /**
   * @param {object[]} items
   * @param {object[]} chunks rows carrying `tokens`, and `vector`/`embedder`
   * @param {string} embedderSignature only vectors from this embedder are
   *   comparable; chunks embedded by a different one still participate in BM25,
   *   so nothing in the library becomes invisible during a re-embed.
   */
  constructor(items, chunks, embedderSignature = "") {
    this.items = new Map(items.map((item) => [item.id, item]));
    this.chunks = new Map(chunks.map((chunk) => [chunk.id, chunk]));
    this.embedderSignature = embedderSignature;
    this._build();
  }

  /** Derive postings, token sets and the dense matrix from `this.chunks`. */
  _build() {
    this._platforms = new Map();
    const chunks = [...this.chunks.values()];
    this.chunkIds = chunks.map((c) => c.id);
    this.chunksPerItem = new Map();
    for (const chunk of chunks) {
      this.chunksPerItem.set(chunk.itemId, (this.chunksPerItem.get(chunk.itemId) || 0) + 1);
    }
    this.tokenSets = new Map();
    const tokenLists = chunks.map((chunk) => {
      const tokens = chunk.tokens && chunk.tokens.length ? chunk.tokens : tokenize(chunk.text);
      this.tokenSets.set(chunk.id, new Set(tokens));
      return tokens;
    });
    this.bm25 = new Bm25Index(this.chunkIds, tokenLists);

    // Only same-space vectors go into the dense matrix. A chunk embedded by a
    // different backend is not dropped from the library — it still answers
    // through BM25 — it just cannot be compared against this query vector.
    this.vectorIds = [];
    this.vectors = [];
    this._vectorPos = new Map();
    for (const chunk of chunks) {
      if (!chunk.vector || !chunk.vector.length) continue;
      if (this.embedderSignature && chunk.embedder !== this.embedderSignature) continue;
      this._vectorPos.set(chunk.id, this.vectorIds.length);
      this.vectorIds.push(chunk.id);
      this.vectors.push(chunk.vector);
    }
    this._byLanguage = null;
  }

  // The service worker applies its own writes here instead of reloading the
  // whole library from storage, which is what made every capture followed by a
  // relate cost a full cold build.

  /** True when the item was saved as a title and nothing else (a scanned folder entry). */
  isTitleOnly(itemId) {
    this.refresh();
    return this.chunksPerItem.get(itemId) === 1;
  }

  /** Replace an item's row (a status or metadata change). */
  setItem(item) {
    this.items.set(item.id, item);
    this._platforms.delete(item.id);
  }

  /** Replace one item and its chunks; `chunks` are rows with tokens and vectors. */
  replaceItem(item, chunks) {
    // A brand-new item has no old chunks to find among thousands of rows.
    if (this.items.has(item.id)) this._dropChunks(item.id);
    this.items.set(item.id, item);
    this._platforms.delete(item.id);
    for (const chunk of chunks) this.chunks.set(chunk.id, chunk);
    this._dirty = true;
  }

  removeItem(itemId) {
    if (this.items.delete(itemId)) this._dropChunks(itemId);
    this._platforms.delete(itemId);
    this._dirty = true;
  }

  /** Rebuild the derived structures once if writes changed the rows since. */
  refresh() {
    if (!this._dirty) return this;
    this._dirty = false;
    this._build();
    return this;
  }

  /** Re-embedded chunks: swap vectors without touching the postings. */
  setVectors(updates, signature) {
    this.refresh();
    this._byLanguage = null;
    const matchesSpace = !this.embedderSignature || signature === this.embedderSignature;
    for (const { id, vector } of updates) {
      const chunk = this.chunks.get(id);
      if (!chunk) continue;
      chunk.vector = vector;
      chunk.embedder = signature;
      const pos = this._vectorPos.get(id);
      if (matchesSpace && vector && vector.length) {
        if (pos === undefined) {
          this._vectorPos.set(id, this.vectorIds.length);
          this.vectorIds.push(id);
          this.vectors.push(vector);
        } else {
          this.vectors[pos] = vector;
        }
      } else if (pos !== undefined) {
        // Evict vectors that no longer belong to the active embedder space.
        this._removeVectorAt(pos);
      }
    }
  }

  _removeVectorAt(pos) {
    const removedId = this.vectorIds[pos];
    const last = this.vectorIds.length - 1;
    if (pos !== last) {
      const movedId = this.vectorIds[last];
      this.vectorIds[pos] = movedId;
      this.vectors[pos] = this.vectors[last];
      this._vectorPos.set(movedId, pos);
    }
    this.vectorIds.pop();
    this.vectors.pop();
    this._vectorPos.delete(removedId);
  }

  _dropChunks(itemId) {
    for (const [id, chunk] of this.chunks) if (chunk.itemId === itemId) this.chunks.delete(id);
  }

  get itemCount() {
    return this.items.size;
  }

  /** How much of the library the active embedder can actually see. */
  get vectorCoverage() {
    this.refresh();
    // An empty library has nothing left to rebuild.
    return this.chunkIds.length ? this.vectorIds.length / this.chunkIds.length : 1;
  }

  denseSearch(queryVector, limit) {
    return this.denseScan(queryVector, limit).hits;
  }

  /**
   * Top hits plus the background: a Map with the query's mean similarity to
   * the whole library under `""`, and to each language with at least
   * `languageMinItems` saves under its name. An encoder may put all Chinese
   * texts close together, and against a half-English library's average every
   * Chinese save would then look like a match for a Chinese page.
   *
   * `sources`, a Set of item sources, limits the hits to saves from those
   * platforms *before* the top `limit` is taken, so a platform with few saves
   * is not crowded out of the pool by a bigger one. The background stays the
   * whole library's: it measures the encoder, not the platform.
   */
  denseScan(queryVector, limit, sources = null, languageMinItems = Infinity) {
    this.refresh();
    const nothing = { hits: [], background: new Map([["", 0]]) };
    if (!this.vectors.length || !queryVector) return nothing;
    if (queryVector.length !== this.vectors[0].length) return nothing;
    const { groups, languages } = languageMinItems < Infinity ? this._languages() : { groups: new Map(), languages: [] };
    const sums = new Map([...groups.keys()].map((language) => [language, 0]));
    const scored = [];
    let total = 0;
    for (let i = 0; i < this.vectors.length; i += 1) {
      const score = dot(this.vectors[i], queryVector);
      total += score;
      if (languages[i]) sums.set(languages[i], sums.get(languages[i]) + score);
      if (sources && !sources.has(this.sourceOfChunk(this.vectorIds[i]))) continue;
      scored.push([this.vectorIds[i], score]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    const background = new Map([["", total / this.vectors.length]]);
    for (const [language, { items, count }] of groups) {
      if (items.size >= languageMinItems) background.set(language, sums.get(language) / count);
    }
    return { hits: scored.slice(0, Math.min(limit, scored.length)), background };
  }

  /** Each language's mean vector and number of saves, and how far each vector is from its mean. */
  _languages() {
    if (this._byLanguage) return this._byLanguage;
    const size = this.vectors.length ? this.vectors[0].length : 0;
    const groups = new Map();
    const languages = this.vectorIds.map((id) => languageOf(this.chunks.get(id).text));
    languages.forEach((language, i) => {
      if (!language) return;
      let group = groups.get(language);
      if (!group) groups.set(language, group = { mean: new Float64Array(size), count: 0, items: new Set() });
      const vector = this.vectors[i];
      for (let d = 0; d < size; d += 1) group.mean[d] += vector[d];
      group.count += 1;
      group.items.add(this.chunks.get(this.vectorIds[i]).itemId);
    });
    for (const group of groups.values()) {
      for (let d = 0; d < size; d += 1) group.mean[d] /= group.count;
      group.squared = dot(group.mean, group.mean);
    }
    const spread = languages.map((language, i) => {
      if (!language) return 0;
      const { mean, squared } = groups.get(language);
      const vector = this.vectors[i];
      return Math.sqrt(Math.max(0, dot(vector, vector) - 2 * dot(vector, mean) + squared));
    });
    this._byLanguage = { groups, languages, spread };
    return this._byLanguage;
  }

  /**
   * Saves in the other language, best first, as `{ itemId, chunkIds, score }`.
   *
   * An encoder puts a language's texts in a region of their own, so raw
   * similarity mostly says "also Chinese". Taking each language's mean away
   * from its own texts leaves what they are about, and that compares. Returns
   * `[]` until both languages have `minItems` saves for a mean to stand on.
   */
  crossLanguageScan(queryVector, language, minItems) {
    this.refresh();
    if (!this.vectors.length || !queryVector || queryVector.length !== this.vectors[0].length) return [];
    const { groups, languages, spread } = this._languages();
    const own = groups.get(language);
    const other = groups.get(language === "cjk" ? "latin" : "cjk");
    if (!own || !other || own.items.size < minItems || other.items.size < minItems) return [];
    const query = Float64Array.from(queryVector, (x, d) => x - own.mean[d]);
    const length = Math.sqrt(dot(query, query));
    const offset = dot(query, other.mean);
    if (!length) return [];
    const best = new Map();
    for (let i = 0; i < this.vectors.length; i += 1) {
      if (!languages[i] || languages[i] === language || !spread[i]) continue;
      const score = (dot(query, this.vectors[i]) - offset) / (length * spread[i]);
      const { itemId } = this.chunks.get(this.vectorIds[i]);
      if (!best.has(itemId)) best.set(itemId, []);
      best.get(itemId).push([this.vectorIds[i], score]);
    }
    return [...best].map(([itemId, chunks]) => {
      chunks.sort((a, b) => b[1] - a[1]);
      return { itemId, chunkIds: chunks.map(([id]) => id), score: chunks[0][1] };
    }).sort((a, b) => b.score - a.score);
  }

  /** BM25 hits; `sources` as in `denseScan`. */
  lexicalSearch(query, limit, sources = null) {
    this.refresh();
    const tokens = tokenize(query);
    if (!tokens.length) return [];
    const keep = sources ? (index) => sources.has(this.sourceOfChunk(this.chunkIds[index])) : null;
    return this.bm25
      .search(tokens, limit, undefined, undefined, keep)
      .map(([index, score]) => [this.chunkIds[index], score]);
  }

  /** The platform of the save a chunk belongs to (see `platformOf`). */
  sourceOfChunk(chunkId) {
    const chunk = this.chunks.get(chunkId);
    return chunk ? this.platformOfItem(chunk.itemId) : "";
  }

  /** `platformOf` for a save, worked out once per build. */
  platformOfItem(itemId) {
    let platform = this._platforms.get(itemId);
    if (platform === undefined) {
      const item = this.items.get(itemId);
      platform = item ? platformOf(item.source, item.url) : "";
      this._platforms.set(itemId, platform);
    }
    return platform;
  }

  idfWeights(tokens) {
    this.refresh();
    return this.bm25.idfWeights(tokens);
  }

  /**
   * Whether this chunk's vector is comparable to a query from the active
   * embedder. Retrieval needs the distinction between "the encoder compared
   * this and scored it low" and "there was nothing to compare" — see
   * `confidenceLexicalOnly` in `retrieve.js`.
   */
  hasVector(chunkId) {
    this.refresh();
    return this._vectorPos.has(chunkId);
  }

  tokensOf(chunkId) {
    this.refresh();
    return this.tokenSets.get(chunkId) || new Set();
  }
}
