/**
 * The IndexedDB implementation of the storage port.
 *
 * This is the one file that knows how the library is physically stored. `core/`
 * never imports it; it receives plain rows. When the Android app arrives it
 * supplies its own module with this same shape over SQLite, and the retrieval
 * engine moves across unchanged.
 *
 * The schema mirrors the SQLite tables in `chekhovsgun/rag/store.py` so an item
 * captured here and the same item synced by the Python adapters collide on one
 * id instead of appearing twice.
 */

import { savedDay } from "../core/ids.js";

const DB_NAME = "chekhovsgun";
const DB_VERSION = 2; // 2: what is said in the videos (STORE_SAID)

export const STORE_ITEMS = "items";
export const STORE_CHUNKS = "chunks";
export const STORE_META = "meta";
export const STORE_EVENTS = "events";
/**
 * What the sites said about a save beyond what its page gave us (subtitles, a
 * note's text), one row per save: `{ id, at, author, passages, again? }`. Read
 * by the card's button, the AI explanation and the library's search, never by
 * the index (engine/enrich.js says why). `again`: when to ask once more.
 */
export const STORE_SAID = "said";
/** Rows read at once by a search: some fifty thousand characters each at most, most far less. */
const SAID_BATCH = 40;

function promisify(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("transaction aborted"));
  });
}

export class IdbStore {
  /**
   * @param {IDBFactory} factory injectable so tests can run on fake-indexeddb
   */
  constructor(factory = globalThis.indexedDB, name = DB_NAME) {
    this.factory = factory;
    this.name = name;
    this._db = null;
    // Bumped on every write. The in-memory index is rebuilt only when this
    // moves, which is the same cache-invalidation strategy the Python Store
    // uses — rebuilding the BM25 postings on every query is not affordable.
    this.revision = 0;
  }

  async open() {
    if (this._db) return this._db;
    const request = this.factory.open(this.name, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ITEMS)) {
        const items = db.createObjectStore(STORE_ITEMS, { keyPath: "id" });
        items.createIndex("source", "source");
        items.createIndex("savedAt", "savedAt");
        items.createIndex("status", "status");
        items.createIndex("url", "url");
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const chunks = db.createObjectStore(STORE_CHUNKS, { keyPath: "id" });
        chunks.createIndex("itemId", "itemId");
        chunks.createIndex("embedder", "embedder");
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_EVENTS)) {
        const events = db.createObjectStore(STORE_EVENTS, {
          keyPath: "id",
          autoIncrement: true,
        });
        events.createIndex("ts", "ts");
      }
      if (!db.objectStoreNames.contains(STORE_SAID)) {
        db.createObjectStore(STORE_SAID, { keyPath: "id" }).createIndex("again", "again");
      }
      void event;
    };
    const db = await promisify(request);
    // Chrome can close the connection under a live worker (storage eviction, a
    // profile reset); a cached dead handle would fail every call until the
    // worker idles out.
    db.onclose = db.onversionchange = () => {
      db.close();
      if (this._db === db) this._db = null;
    };
    this._db = db;
    return db;
  }

  async _tx(stores, mode) {
    const db = await this.open();
    try {
      return db.transaction(stores, mode);
    } catch (error) {
      if (error && error.name !== "InvalidStateError") throw error;
      if (this._db === db) this._db = null;
      return (await this.open()).transaction(stores, mode);
    }
  }

  // ------------------------------------------------------------------ items

  async putItem(item) {
    const tx = await this._tx([STORE_ITEMS], "readwrite");
    tx.objectStore(STORE_ITEMS).put(normalizeItem(item));
    await txDone(tx);
    this.revision += 1;
  }

  async getItem(id) {
    const tx = await this._tx([STORE_ITEMS], "readonly");
    return promisify(tx.objectStore(STORE_ITEMS).get(id));
  }

  async allItems() {
    const tx = await this._tx([STORE_ITEMS], "readonly");
    return promisify(tx.objectStore(STORE_ITEMS).getAll());
  }

  async findItemByUrl(url) {
    if (!url) return null;
    const tx = await this._tx([STORE_ITEMS], "readonly");
    const found = await promisify(tx.objectStore(STORE_ITEMS).index("url").get(url));
    return found || null;
  }

  async countItems() {
    const tx = await this._tx([STORE_ITEMS], "readonly");
    return promisify(tx.objectStore(STORE_ITEMS).count());
  }

  /**
   * Replace an item and its chunks in one transaction.
   *
   * Re-capturing a page must not leave the previous chunk set behind: the ids
   * are content-derived, so edited text produces new ids and the stale rows
   * would otherwise linger forever and keep matching.
   */
  async replaceItem(item, chunks, { onlyIfExists = false } = {}) {
    const tx = await this._tx([STORE_ITEMS, STORE_CHUNKS], "readwrite");
    const itemStore = tx.objectStore(STORE_ITEMS);
    const chunkStore = tx.objectStore(STORE_CHUNKS);

    const existing = await promisify(itemStore.get(item.id));
    if (onlyIfExists && !existing) {
      await txDone(tx);
      return null;
    }
    // Ingest never owns the user's lifecycle columns, so a re-capture must not
    // resurrect something the user already marked 学完了. Nor may a thinner
    // re-capture blank what an earlier one knew: re-saving a scanned link from
    // its own page keeps the folder it was filed under and the day it was saved.
    const merged = normalizeItem(existing ? mergeRecapture(existing, item) : item);
    itemStore.put(merged);

    const stale = await promisify(chunkStore.index("itemId").getAllKeys(item.id));
    for (const key of stale) chunkStore.delete(key);
    for (const chunk of chunks) chunkStore.put(normalizeChunk(chunk));

    await txDone(tx);
    this.revision += 1;
    return merged;
  }

  async deleteItem(id) {
    const tx = await this._tx([STORE_ITEMS, STORE_CHUNKS, STORE_SAID], "readwrite");
    tx.objectStore(STORE_ITEMS).delete(id);
    tx.objectStore(STORE_SAID).delete(id);
    const chunkStore = tx.objectStore(STORE_CHUNKS);
    for (const key of await promisify(chunkStore.index("itemId").getAllKeys(id))) {
      chunkStore.delete(key);
    }
    await txDone(tx);
    this.revision += 1;
  }

  /** Read-modify-write one item in a single transaction. */
  async updateItem(id, change) {
    const tx = await this._tx([STORE_ITEMS], "readwrite");
    const store = tx.objectStore(STORE_ITEMS);
    const item = await promisify(store.get(id));
    if (!item) {
      await txDone(tx);
      return null;
    }
    const next = normalizeItem({ ...change(item), id });
    store.put(next);
    await txDone(tx);
    this.revision += 1;
    return next;
  }

  async setStatus(id, status) {
    const tx = await this._tx([STORE_ITEMS], "readwrite");
    const store = tx.objectStore(STORE_ITEMS);
    const item = await promisify(store.get(id));
    if (!item) {
      await txDone(tx);
      return null;
    }
    item.status = status;
    item.digestedAt = status === "digested" ? Date.now() / 1000 : 0;
    store.put(item);
    await txDone(tx);
    this.revision += 1;
    return item;
  }

  // ----------------------------------------------------------------- chunks

  async allChunks() {
    const tx = await this._tx([STORE_CHUNKS], "readonly");
    const rows = await promisify(tx.objectStore(STORE_CHUNKS).getAll());
    return rows.map(hydrateChunk);
  }

  /** Chunks whose vector was produced by something other than `signature`. */
  async chunksNeedingEmbedding(signature, limit = 200) {
    // Walk the `embedder` index and jump over the block of converted rows: a
    // scan from the first primary key re-read every converted row on every
    // batch, which made a re-embed quadratic in library size. `signature + NUL`
    // is the smallest string above `signature`.
    const tx = await this._tx([STORE_CHUNKS], "readonly");
    const stale = [];
    await new Promise((resolve, reject) => {
      const request = tx.objectStore(STORE_CHUNKS).index("embedder").openCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return resolve();
        if (cursor.key === signature) return cursor.continue(signature + "\u0000");
        stale.push(hydrateChunk(cursor.value));
        if (stale.length >= limit) return resolve();
        cursor.continue();
      };
    });
    return stale;
  }

  /** How many chunks carry a vector from `signature`. */
  async countChunksByEmbedder(signature) {
    const tx = await this._tx([STORE_CHUNKS], "readonly");
    return promisify(tx.objectStore(STORE_CHUNKS).index("embedder").count(signature));
  }

  /** Write vectors back after a re-embed pass. */
  async putVectors(updates, signature) {
    if (!updates.length) return;
    const tx = await this._tx([STORE_CHUNKS], "readwrite");
    const store = tx.objectStore(STORE_CHUNKS);
    for (const { id, vector } of updates) {
      const row = await promisify(store.get(id));
      if (!row) continue;
      row.vector = toStorable(vector);
      row.dim = vector.length;
      row.embedder = signature;
      store.put(row);
    }
    await txDone(tx);
    this.revision += 1;
  }

  // ------------------------------------------------- said, beside the library

  /** The kept rows of these saves, by id; those not asked about yet are left out. */
  async getSaid(ids) {
    const tx = await this._tx([STORE_SAID], "readonly");
    const store = tx.objectStore(STORE_SAID);
    const rows = await Promise.all(ids.map((id) => promisify(store.get(id))));
    return Object.fromEntries(rows.filter(Boolean).map((row) => [row.id, row]));
  }

  /** Keep a row, unless its save was deleted while the site was answering. */
  async putSaid(row) {
    const tx = await this._tx([STORE_ITEMS, STORE_SAID], "readwrite");
    const known = await promisify(tx.objectStore(STORE_ITEMS).getKey(row.id));
    if (known) tx.objectStore(STORE_SAID).put(row);
    await txDone(tx);
    return Boolean(known);
  }

  /** Ids with a row that is not due to be asked about again: without reading a word of them. */
  async saidIds(now = Date.now()) {
    const tx = await this._tx([STORE_SAID], "readonly");
    const store = tx.objectStore(STORE_SAID);
    const [all, due] = await Promise.all([
      promisify(store.getAllKeys()),
      promisify(store.index("again").getAllKeys(IDBKeyRange.upperBound(now))),
    ]);
    const again = new Set(due);
    return new Set(all.filter((id) => !again.has(id)));
  }

  /** Every row, a batch at a time, so a search holds only the batch it is reading. */
  async *said() {
    let after = null;
    for (;;) {
      const tx = await this._tx([STORE_SAID], "readonly");
      const rows = await promisify(tx.objectStore(STORE_SAID).getAll(after === null ? null : IDBKeyRange.lowerBound(after, true), SAID_BATCH));
      if (!rows.length) return;
      yield rows;
      if (rows.length < SAID_BATCH) return;
      after = rows.at(-1).id;
    }
  }

  // ------------------------------------------------------------ meta/events

  async getMeta(key, fallback = null) {
    const tx = await this._tx([STORE_META], "readonly");
    const row = await promisify(tx.objectStore(STORE_META).get(key));
    return row ? row.value : fallback;
  }

  async setMeta(key, value) {
    const tx = await this._tx([STORE_META], "readwrite");
    tx.objectStore(STORE_META).put({ key, value });
    await txDone(tx);
  }

  async logEvent(kind, detail = {}) {
    const tx = await this._tx([STORE_EVENTS], "readwrite");
    tx.objectStore(STORE_EVENTS).add({ ts: Date.now() / 1000, kind, ...detail });
    await txDone(tx);
  }

  async recentEvents(limit = 50) {
    const tx = await this._tx([STORE_EVENTS], "readonly");
    const rows = await promisify(tx.objectStore(STORE_EVENTS).getAll());
    return rows.sort((a, b) => b.ts - a.ts).slice(0, limit);
  }

  async countChunks() {
    const tx = await this._tx([STORE_CHUNKS], "readonly");
    return promisify(tx.objectStore(STORE_CHUNKS).count());
  }

  /** Every chunk of one item, without its vector — for export and the library page. */
  async chunksOf(itemId) {
    const tx = await this._tx([STORE_CHUNKS], "readonly");
    const rows = await promisify(tx.objectStore(STORE_CHUNKS).index("itemId").getAll(itemId));
    return rows
      .map(({ vector, tokens, ...rest }) => (void vector, void tokens, rest))
      .sort((a, b) => a.ordinal - b.ordinal);
  }

  async stats() {
    // Counting chunks must not deserialise every stored vector: the popup asks
    // for this each time it opens.
    const [items, chunks] = await Promise.all([this.allItems(), this.countChunks()]);
    const bySource = {};
    let digested = 0;
    let muted = 0;
    for (const item of items) {
      bySource[item.source] = (bySource[item.source] || 0) + 1;
      if (item.status === "digested") digested += 1;
      if (item.status === "muted") muted += 1;
    }
    return { items: items.length, chunks, digested, muted, bySource };
  }

  async clear() {
    const tx = await this._tx(
      [STORE_ITEMS, STORE_CHUNKS, STORE_META, STORE_EVENTS, STORE_SAID],
      "readwrite"
    );
    for (const name of [STORE_ITEMS, STORE_CHUNKS, STORE_META, STORE_EVENTS, STORE_SAID]) {
      tx.objectStore(name).clear();
    }
    await txDone(tx);
    this.revision += 1;
  }
}

/**
 * Fields a re-capture may only fill in, never erase. Status and its timestamp
 * belong to the user; folder, save date and description belong to whichever
 * capture knew them first.
 */
function mergeRecapture(existing, incoming) {
  return {
    ...incoming,
    status: existing.status,
    digestedAt: existing.digestedAt,
    folder: incoming.folder || existing.folder || "",
    description: incoming.description || existing.description || "",
    author: incoming.author || existing.author || "",
    ...savedDay(existing, incoming),
  };
}

function normalizeItem(item) {
  return {
    id: item.id,
    source: item.source || "",
    sourceId: item.sourceId || "",
    title: item.title || "",
    url: item.url || "",
    author: item.author || "",
    description: item.description || "",
    thumbnail: item.thumbnail || "",
    duration: item.duration || 0,
    publishedAt: item.publishedAt || 0,
    savedAt: item.savedAt || Date.now() / 1000,
    imported: Boolean(item.imported),
    folder: item.folder || "",
    lang: item.lang || "",
    tags: item.tags || [],
    mediaKind: item.mediaKind || "video",
    status: item.status || "active",
    digestedAt: item.digestedAt || 0,
    hasTranscript: item.hasTranscript ? 1 : 0,
    indexedAt: item.indexedAt || Date.now() / 1000,
  };
}

function normalizeChunk(chunk) {
  return {
    id: chunk.id,
    itemId: chunk.itemId,
    ordinal: chunk.ordinal || 0,
    text: chunk.text,
    start: chunk.start || 0,
    end: chunk.end || 0,
    kind: chunk.kind || "transcript",
    tokens: chunk.tokens || [],
    vector: chunk.vector ? toStorable(chunk.vector) : null,
    dim: chunk.vector ? chunk.vector.length : 0,
    embedder: chunk.embedder || "",
  };
}

/**
 * Stored as Float32Array: structured clone keeps it as one binary block, where
 * a number array cost 8+ bytes per float and was slow to read back on every
 * cold worker start.
 */
function toStorable(vector) {
  // A view onto a larger buffer would be cloned with the whole buffer.
  return vector instanceof Float32Array && vector.byteLength === vector.buffer.byteLength
    ? vector
    : Float32Array.from(vector);
}

/** Rows written before the binary format hold plain arrays. */
function hydrateChunk(row) {
  const { vector } = row;
  return {
    ...row,
    vector: !vector || !vector.length ? null : vector instanceof Float32Array ? vector : Float32Array.from(vector),
  };
}
