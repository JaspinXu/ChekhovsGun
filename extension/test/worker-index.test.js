/**
 * Index lifecycle, storage format and encoder-fallback regressions: what the
 * service worker pays when it wakes cold, and what one transient error costs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBCursor } from "fake-indexeddb";

import { IdbStore, STORE_CHUNKS } from "../platform/idb.js";
import { HashingEmbedder } from "../core/embed-hash.js";
import { LocalEngine } from "../engine/local.js";
import { FallbackEmbedder, ModelEmbedder } from "../engine/embed-proxy.js";

function freshStore() {
  return new IdbStore(new IDBFactory(), `db-${Math.random().toString(36).slice(2)}`);
}
function freshEngine(config = { minLibraryItems: 1 }) {
  return new LocalEngine(freshStore(), new HashingEmbedder(), config);
}
const cap = (n, title, body) => ({
  source: "zhihu", sourceId: String(n), title,
  url: `https://www.zhihu.com/answer/${n}`, body, mediaKind: "post",
});
async function seed(engine, n = 6) {
  for (let i = 0; i < n; i += 1) {
    await engine.capture(cap(i, `文章 ${i}`, `第 ${i} 篇关于主题${i}的正文内容，包含独特词汇${i}${i}${i}。`));
  }
}
/** Count full chunk loads. */
function countLoads(store) {
  const counter = { n: 0 };
  const original = store.allChunks.bind(store);
  store.allChunks = async () => { counter.n += 1; return original(); };
  return counter;
}

// ------------------------------------------------------------------- F01

test("F01: stats() counts rows instead of rebuilding the index", async () => {
  const engine = freshEngine();
  await seed(engine);
  const loads = countLoads(engine.store);
  const stats = await engine.stats();
  assert.equal(loads.n, 0, "the popup must not pay for a full index build");
  assert.equal(stats.items, 6);
  assert.equal(stats.vectorCoverage, 1);
  assert.equal(stats.ready, true);
});

test("F01: vectors are stored as Float32Array, not number arrays", async () => {
  const engine = freshEngine();
  await seed(engine, 1);
  const db = await engine.store.open();
  const row = await new Promise((resolve) => {
    const request = db.transaction([STORE_CHUNKS]).objectStore(STORE_CHUNKS).openCursor();
    request.onsuccess = () => resolve(request.result.value);
  });
  assert.ok(row.vector instanceof Float32Array, `got ${row.vector.constructor.name}`);
  const [chunk] = await engine.store.allChunks();
  assert.ok(chunk.vector instanceof Float32Array);
});

test("F01: status changes patch the live index instead of reloading it", async () => {
  const engine = freshEngine();
  await seed(engine);
  await engine.relate({ title: "主题1", url: "https://x.test/" });
  const loads = countLoads(engine.store);
  await engine.mark("zhihu:1");
  const hits = await engine.search("独特词汇111");
  assert.equal(loads.n, 0);
  assert.equal(hits.find((h) => h.item.id === "zhihu:1")?.item.status ?? "digested", "digested");
});

test("F01: a capture and a delete patch the live index instead of reloading it", async () => {
  const engine = freshEngine();
  await seed(engine);
  await engine.search("主题");
  const loads = countLoads(engine.store);
  await engine.capture(cap(99, "新增的文章", "这里有一个罕见词汇鲸落现象。"));
  assert.equal((await engine.search("鲸落现象"))[0].item.id, "zhihu:99");
  await engine.remove("zhihu:99");
  assert.equal((await engine.search("鲸落现象")).find((h) => h.item.id === "zhihu:99"), undefined);
  assert.equal(loads.n, 0);
  const rebuilt = new LocalEngine(engine.store, engine.embedder, { minLibraryItems: 1 });
  assert.equal((await rebuilt.index()).chunkIds.length, (await engine.index()).chunkIds.length,
    "the patched index and a fresh rebuild agree");
});

// ------------------------------------------------------------------- F13

test("F13: concurrent first queries share one index build", async () => {
  const engine = freshEngine();
  await seed(engine);
  engine._index = null;
  const loads = countLoads(engine.store);
  await Promise.all(Array.from({ length: 8 }, () => engine.relate({ title: "主题2", url: "https://x.test/" })));
  assert.equal(loads.n, 1);
});

// ------------------------------------------------------------------- M07

test("M07: finding stale chunks does not walk past converted rows", async () => {
  const store = freshStore();
  const engine = new LocalEngine(store, new HashingEmbedder(), { minLibraryItems: 1 });
  await seed(engine, 60);
  const rows = await store.allChunks();
  await store.putVectors(rows.slice(0, rows.length - 3).map((c) => ({ id: c.id, vector: new Float32Array(4) })), "new:4");
  let steps = 0;
  const original = IDBCursor.prototype.continue;
  IDBCursor.prototype.continue = function (...args) { steps += 1; return original.apply(this, args); };
  try {
    const stale = await store.chunksNeedingEmbedding("new:4", 64);
    assert.equal(stale.length, 3);
  } finally {
    IDBCursor.prototype.continue = original;
  }
  assert.ok(steps <= 6, `cursor stepped ${steps} times`);
});

test("M07: a re-embed batch updates the live index in place", async () => {
  const store = freshStore();
  const engine = new LocalEngine(store, new HashingEmbedder(), { minLibraryItems: 1 });
  await seed(engine);
  const all = await store.allChunks();
  await store.putVectors(all.map((c) => ({ id: c.id, vector: new Float32Array(4) })), "old:4");
  await engine.search("主题");
  assert.equal((await engine.index()).vectorCoverage, 0);
  const loads = countLoads(store);
  assert.ok((await engine.reembedBatch(64)) > 0);
  assert.equal((await engine.index()).vectorCoverage, 1);
  assert.equal(loads.n, 0, "converting must not reload the library for every batch");
});

// ------------------------------------------------------------------- L01

test("L01: a closed IndexedDB connection is reopened", async () => {
  const store = freshStore();
  await store.putItem({ id: "a", source: "zhihu", url: "https://x.test/" });
  store._db.close(); // what Chrome does on eviction or a profile storage reset
  await store.putItem({ id: "b", source: "zhihu", url: "https://x.test/b" });
  assert.equal(await store.countItems(), 2);
});

// ------------------------------------------------------------------- L06

test("L06: deleting an item while its re-capture embeds does not resurrect it", async () => {
  const slow = new HashingEmbedder();
  const embed = slow.embed.bind(slow);
  slow.embed = async (texts) => { await new Promise((r) => setTimeout(r, 80)); return embed(texts); };
  const engine = new LocalEngine(freshStore(), slow, { minLibraryItems: 1 });
  await engine.capture(cap(1, "一", "一些正文。"));
  const pending = engine.capture(cap(1, "一改", "换过的正文。"));
  await new Promise((r) => setTimeout(r, 20));
  await engine.remove("zhihu:1");
  const result = await pending;
  assert.equal(await engine.store.getItem("zhihu:1"), undefined);
  assert.equal(result.item, null);
});

// ------------------------------------------------------------------- L09

function stubChrome(overrides = {}) {
  globalThis.chrome = {
    runtime: {
      lastError: null,
      async getContexts() { return []; },
      sendMessage(message, cb) {
        cb({ ok: true, vectors: (message.texts || []).map(() => [1, 0]), status: { state: "ready" } });
      },
      getURL: (p) => p,
    },
    offscreen: { async createDocument() {}, async closeDocument() {} },
    ...overrides,
  };
}

test("L09: losing the offscreen creation race is not an encoder failure", async () => {
  stubChrome();
  chrome.offscreen.createDocument = async () => {
    throw new Error("Only a single offscreen document may be created.");
  };
  const [vector] = await new ModelEmbedder().embed(["x"]);
  assert.equal(vector.length, 2);
});

// ------------------------------------------------------------------- M08

test("M08: the model is retried after a cooldown, not left demoted", async () => {
  let clock = 1_000;
  let failing = true;
  const model = {
    signature: "m:2", calls: 0,
    async embed(texts) { this.calls += 1; if (failing) throw new Error("blip"); return texts.map(() => Float32Array.of(1, 0)); },
    async embedOne(t) { return (await this.embed([t]))[0]; },
  };
  const embedder = new FallbackEmbedder(model, new HashingEmbedder(), { retryMs: 5_000, now: () => clock });
  embedder.promote();
  await embedder.embed(["a"]);
  assert.equal(embedder.usingModel, false);
  failing = false;
  clock += 1_000;
  await embedder.embed(["b"]);
  assert.equal(model.calls, 1, "still cooling down");
  clock += 5_000;
  const { signature } = await embedder.embedWithSignature(["c"]);
  assert.equal(signature, "m:2");
  assert.equal(embedder.usingModel, true);
});

test("M08: an explicit switch-off is never undone by the retry", async () => {
  let clock = 0;
  const model = { signature: "m:2", async embed(t) { return t.map(() => Float32Array.of(1, 0)); }, async embedOne() { return Float32Array.of(1, 0); } };
  const embedder = new FallbackEmbedder(model, new HashingEmbedder(), { retryMs: 10, now: () => clock });
  embedder.promote();
  embedder.demote();
  clock += 1_000_000;
  assert.equal((await embedder.embedWithSignature(["x"])).signature, "local-hash-js:512");
});

test("M08: big batches go to the encoder in slices of at most 32", async () => {
  stubChrome();
  const sizes = [];
  chrome.runtime.sendMessage = (message, cb) => {
    sizes.push(message.texts.length);
    cb({ ok: true, vectors: message.texts.map(() => [1, 0]) });
  };
  const vectors = await new ModelEmbedder().embed(Array.from({ length: 70 }, (_, i) => `t${i}`));
  assert.equal(vectors.length, 70);
  assert.deepEqual(sizes, [32, 32, 6]);
});

// ------------------------------------------------------- review follow-ups

test("review: restoring many rows against a warm index rebuilds once, not per row", async () => {
  const { MemoryIndex } = await import("../core/index-memory.js");
  const engine = freshEngine();
  await seed(engine, 3);
  await engine.search("主题");
  let builds = 0;
  const original = MemoryIndex.prototype._build;
  MemoryIndex.prototype._build = function () { builds += 1; return original.call(this); };
  try {
    for (let i = 100; i < 300; i += 1) {
      await engine.restore(
        { source: "zhihu", sourceId: String(i), title: `T${i}`, url: `https://www.zhihu.com/answer/${i}`, mediaKind: "post" },
        [{ text: `导入的第${i}段内容 词${i}`, ordinal: 0 }],
        { quick: true }
      );
    }
    assert.ok(builds <= 1, `built ${builds} times during the loop`);
    assert.equal((await engine.search("词250"))[0].item.id, "zhihu:250");
    assert.ok(builds <= 2, `built ${builds} times after the first query`);
    await engine.remove("zhihu:250");
    assert.equal((await engine.search("词250")).find((h) => h.item.id === "zhihu:250"), undefined);
  } finally {
    MemoryIndex.prototype._build = original;
  }
});

test("review: an empty library reports the same vectorCoverage from stats() and the index", async () => {
  const engine = freshEngine();
  assert.equal((await engine.stats()).vectorCoverage, 1);
  assert.equal((await engine.index()).vectorCoverage, 1);
});

test("review: a broken model is probed with growing gaps and a hung probe is bounded", async () => {
  let clock = 0;
  const model = { signature: "m:2", calls: 0, async embed() { this.calls += 1; throw new Error("x"); }, async embedOne() { return (await this.embed())[0]; } };
  const embedder = new FallbackEmbedder(model, new HashingEmbedder(), { retryMs: 1_000, now: () => clock });
  embedder.promote();
  await embedder.embed(["a"]); // fails, next try after 1 s
  clock += 1_000; await embedder.embed(["a"]); // probe fails, next after 5 s
  clock += 1_000; await embedder.embed(["a"]);
  const calls = model.calls;
  clock += 5_000; await embedder.embed(["a"]);
  assert.ok(model.calls > calls, "probed again after 5 s");
  const hung = { signature: "m:2", embed: () => new Promise(() => {}), embedOne: () => new Promise(() => {}) };
  const e2 = new FallbackEmbedder(hung, new HashingEmbedder(), { retryMs: 10, probeTimeoutMs: 20, now: () => clock });
  e2.demote(new Error("x"));
  clock += 10_000;
  const started = Date.now();
  await e2.embed(["a"]);
  assert.ok(Date.now() - started < 1_000);
});
