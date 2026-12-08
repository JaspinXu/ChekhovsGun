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
import { tokenize } from "./text.js";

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
    for (const chunk of chunks) {
      if (!chunk.vector || !chunk.vector.length) continue;
      if (this.embedderSignature && chunk.embedder !== this.embedderSignature) continue;
      this.vectorIds.push(chunk.id);
      this.vectors.push(chunk.vector);
    }
    this._vectorIdSet = new Set(this.vectorIds);
  }

  // The service worker applies its own writes here instead of reloading the
  // whole library from storage, which is what made every capture followed by a
  // relate cost a full cold build.

  /** True when the item was saved as a title and nothing else (a scanned folder entry). */
  isTitleOnly(itemId) {
    return this.chunksPerItem.get(itemId) === 1;
  }

  /** Replace an item's row (a status or metadata change). */
  setItem(item) {
    this.items.set(item.id, item);
  }

  /** Replace one item and its chunks; `chunks` are rows with tokens and vectors. */
  replaceItem(item, chunks) {
    // A brand-new item has no old chunks to find among thousands of rows.
    if (this.items.has(item.id)) this._dropChunks(item.id);
    this.items.set(item.id, item);
    for (const chunk of chunks) this.chunks.set(chunk.id, chunk);
    this._dirty = true;
  }

  removeItem(itemId) {
    if (this.items.delete(itemId)) this._dropChunks(itemId);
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
    for (const { id, vector } of updates) {
      const chunk = this.chunks.get(id);
      if (!chunk) continue;
      chunk.vector = vector;
      chunk.embedder = signature;
      if (signature === this.embedderSignature && !this._vectorIdSet.has(id)) {
        this.vectorIds.push(id);
        this.vectors.push(vector);
        this._vectorIdSet.add(id);
      } else if (this._vectorIdSet.has(id)) {
        this.vectors[this.vectorIds.indexOf(id)] = vector;
      }
    }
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

  /** Top hits plus the mean similarity of the query to the whole library. */
  denseScan(queryVector, limit) {
    this.refresh();
    if (!this.vectors.length || !queryVector) return { hits: [], background: 0 };
    if (queryVector.length !== this.vectors[0].length) return { hits: [], background: 0 };
    const scored = [];
    let total = 0;
    for (let i = 0; i < this.vectors.length; i += 1) {
      const score = dot(this.vectors[i], queryVector);
      total += score;
      scored.push([this.vectorIds[i], score]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return {
      hits: scored.slice(0, Math.min(limit, scored.length)),
      background: total / scored.length,
    };
  }

  lexicalSearch(query, limit) {
    const tokens = tokenize(query);
    if (!tokens.length) return [];
    return this.bm25
      .search(tokens, limit)
      .map(([index, score]) => [this.chunkIds[index], score]);
  }

  idfWeights(tokens) {
    return this.bm25.idfWeights(tokens);
  }

  /**
   * Whether this chunk's vector is comparable to a query from the active
   * embedder. Retrieval needs the distinction between "the encoder compared
   * this and scored it low" and "there was nothing to compare" — see
   * `confidenceLexicalOnly` in `retrieve.js`.
   */
  hasVector(chunkId) {
    return this._vectorIdSet.has(chunkId);
  }

  tokensOf(chunkId) {
    return this.tokenSets.get(chunkId) || new Set();
  }
}
