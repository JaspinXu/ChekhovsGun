/**
 * Engine tests: the local engine end to end against fake-indexeddb, and the
 * remote client against a stubbed `fetch`.
 *
 * The rule these exist to protect is that the backend is optional. Every remote
 * failure mode — refused connection, timeout, a 500, garbage JSON — has to
 * leave the extension working on local results alone.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";

import { IdbStore } from "../platform/idb.js";
import { HashingEmbedder } from "../core/embed-hash.js";
import { LocalEngine } from "../engine/local.js";
import { RemoteEngine } from "../engine/remote.js";
import { STATUS_DIGESTED } from "../core/ids.js";
import { FallbackEmbedder } from "../engine/embed-proxy.js";

function freshEngine(config = {}) {
  const store = new IdbStore(new IDBFactory(), `db-${Math.random().toString(36).slice(2)}`);
  return new LocalEngine(store, new HashingEmbedder(), config);
}

const capture = (n, title, body) => ({
  source: "zhihu",
  sourceId: String(n),
  title,
  url: `https://www.zhihu.com/answer/${n}`,
  body,
  mediaKind: "post",
});

test("a capture becomes searchable immediately", async () => {
  const engine = freshEngine();
  const result = await engine.capture(
    capture(1, "向量数据库是怎么工作的", "混合检索把 BM25 和向量召回融合起来。\n\n分块策略比编码器更重要。")
  );
  assert.ok(result.chunks > 0);
  const hits = await engine.search("混合检索 BM25");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].item.id, "zhihu:1");
});

test("capture accepts a plain body and splits it into passages", async () => {
  const engine = freshEngine();
  const { chunks } = await engine.capture(capture(2, "T", "第一段。\n\n第二段。\n\n第三段。"));
  assert.ok(chunks >= 2, `expected the body to be split, got ${chunks} chunk(s)`);
});

test("a post keeps its lines, and they do not reach the embedder", async () => {
  const engine = freshEngine();
  const seen = [];
  const { embedder } = engine;
  const embed = embedder.embed.bind(embedder);
  embedder.embed = (texts) => { seen.push(...texts); return embed(texts); };
  await engine.capture(capture(4, "跑测试", "先装依赖，再跑一遍测试：\nnpm install\nnpm test"));
  const text = "先装依赖，再跑一遍测试：\nnpm install\nnpm test";
  const chunks = await engine.store.chunksOf("zhihu:4");
  assert.ok(chunks.some((c) => c.text === text), JSON.stringify(chunks.map((c) => c.text)));
  assert.ok(seen.includes(text.replace(/\n/g, " ")) && !seen.some((one) => one.includes("\n")));
});

test("re-capturing the same URL does not duplicate the item", async () => {
  const engine = freshEngine();
  await engine.capture(capture(3, "原标题", "一些正文内容在这里。"));
  await engine.capture(capture(3, "改过的标题", "换了的正文内容在这里。"));
  const stats = await engine.stats();
  assert.equal(stats.items, 1);
  assert.equal((await engine.store.getItem("zhihu:3")).title, "改过的标题");
});

test("a re-save that shows a fraction of the text leaves the rest indexed", async () => {
  const engine = freshEngine();
  const paragraphs = ["混合检索把 BM25 和向量召回融合起来。", "分块策略比编码器更重要，重叠是为了不切断句子。", "倒数排名融合不需要调权重。"];
  await engine.capture(capture(5, "检索的取舍", paragraphs.join("\n\n")));
  const before = (await engine.store.chunksOf("zhihu:5")).length;
  // The same post in a timeline: its first line only.
  const again = await engine.capture({ ...capture(5, "检索的取舍（更新）", "混合检索把 BM25"), folder: "稍后看" });
  assert.equal(again.created, false);
  assert.equal((await engine.store.chunksOf("zhihu:5")).length, before, "no passage was lost");
  const item = await engine.store.getItem("zhihu:5");
  assert.deepEqual([item.title, item.folder], ["检索的取舍（更新）", "稍后看"], "what the page did say is taken");
  assert.equal((await engine.search("倒数排名融合")).length, 1);
  // An edited post of about the same length does replace it.
  await engine.capture(capture(5, "检索的取舍", "改写之后，这篇讲的是缓存一致性协议。\n\n总线嗅探和目录协议各有代价，核数多了以后总线会先扛不住。"));
  assert.equal((await engine.search("缓存一致性协议")).length, 1);
  assert.ok(!(await engine.store.chunksOf("zhihu:5")).some((c) => c.text.includes("倒数排名融合")));
});

test("a video saved again from a card keeps its description searchable", async () => {
  const engine = freshEngine();
  const video = { source: "youtube", sourceId: "aircAruvnKk", url: "https://www.youtube.com/watch?v=aircAruvnKk", title: "Neural networks", mediaKind: "video" };
  await engine.capture({ ...video, excerpt: "We derive backpropagation from the chain rule, step by step." });
  await engine.capture({ ...video, excerpt: "" });
  assert.equal((await engine.search("backpropagation chain rule")).length, 1);
  await engine.capture({ ...video, excerpt: "We derive…" });
  assert.equal((await engine.search("backpropagation chain rule")).length, 1, "nor does a teaser replace it");
});

test("relate stays silent until the library is big enough", async () => {
  // Confidence leans on IDF, which means nothing over a handful of documents.
  const engine = freshEngine();
  await engine.capture(capture(1, "向量检索入门", "讲的是 BM25 与向量召回的融合。"));
  const result = await engine.relate({ title: "BM25 与向量召回", source: "web", sourceId: "x" });
  assert.equal(result.gated, true);
  assert.deepEqual(result.hits, []);
  assert.equal(result.itemCount, 1);
});

test("a pair to try is two people's saves on one thing, the older brought back by the newer", async () => {
  const engine = freshEngine({ minLibraryItems: 3 });
  const save = (n, title, author, savedAt) => engine.capture({ ...capture(n, title, ""), author, savedAt });
  await save(1, "注意力机制里的 Query 和 Key 怎么算", "甲", 1600000000);
  await save(2, "一次讲清注意力机制：Query、Key、Value", "乙", 1700000000);
  await save(3, "红烧肉的家常做法", "丙", 1650000000);
  await save(4, "五花肉怎么炖才软烂", "丁", 1660000000);
  const pair = await engine.pair();
  assert.deepEqual([pair.page.id, pair.brings.id], ["zhihu:2", "zhihu:1"]);
  const card = await engine.relate(pair.context, { limit: 1, excludeItems: [pair.page.id], samePlatform: true });
  assert.equal(card.hits[0].item.id, "zhihu:1", "the page it names brings that save back");
});

test("no pair is offered out of one author's series, or a library with nothing alike", async () => {
  const engine = freshEngine({ minLibraryItems: 3 });
  await engine.capture({ ...capture(1, "线性代数的本质 第一集 向量", ""), author: "甲" });
  await engine.capture({ ...capture(2, "线性代数的本质 第二集 矩阵", ""), author: "甲" });
  await engine.capture({ ...capture(3, "线性代数的本质 第一集 向量 转载", ""), author: "乙" });
  await engine.capture({ ...capture(4, "红烧肉的家常做法", ""), author: "丙" });
  assert.equal(await engine.pair(), null);
});

test("relate fires once the library clears the threshold", async () => {
  const engine = freshEngine({ minLibraryItems: 3 });
  await engine.capture(capture(1, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  await engine.capture(capture(2, "红烧肉的家常做法", "五花肉先焯水，再炒糖色，小火慢炖。"));
  await engine.capture(capture(3, "Kubernetes 网络模型", "每个 pod 在集群里都有自己的 IP 地址。"));
  const result = await engine.relate({
    title: "BM25 和向量召回怎么融合",
    source: "web",
    sourceId: "elsewhere",
  });
  assert.equal(result.gated, false);
  assert.ok(result.hits.length > 0, "expected a hit once the gate opens");
  assert.equal(result.hits[0].item.id, "zhihu:1");
});

test("marking an item 学完了 stops it firing but keeps it searchable", async () => {
  const engine = freshEngine({ minLibraryItems: 1 });
  await engine.capture(capture(1, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  await engine.mark("zhihu:1", STATUS_DIGESTED);

  const related = await engine.relate({ title: "BM25 和向量召回", source: "w", sourceId: "e" });
  assert.equal(related.hits.length, 0, "a digested item must stop interrupting");

  const searched = await engine.search("BM25 向量召回 融合");
  assert.equal(searched.length, 1, "but explicit search must still find it");
});

test("relate and the AI shortlist on one page embed its query once", async () => {
  // The model lives in the offscreen document and runs one query at a time:
  // embedding the same page twice held the card back by about a second.
  const engine = freshEngine({ minLibraryItems: 3 });
  await engine.capture(capture(1, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  await engine.capture(capture(2, "红烧肉的家常做法", "五花肉先焯水，再炒糖色，小火慢炖。"));
  await engine.capture(capture(3, "Kubernetes 网络模型", "每个 pod 在集群里都有自己的 IP 地址。"));
  const hash = new HashingEmbedder();
  const asked = [];
  engine.setEmbedder({
    signature: hash.signature,
    embed: async (texts) => { asked.push(...texts); return hash.embed(texts); },
  });
  const page = { title: "BM25 和向量召回怎么融合", description: "混合检索", source: "web", sourceId: "p" };
  const [plain, shortlist] = await Promise.all([engine.relate(page), engine.relateCandidates(page)]);
  assert.equal(plain.hits[0].item.id, "zhihu:1");
  assert.equal(shortlist[0].item.id, "zhihu:1");
  assert.equal(asked.length, new Set(asked).size, `each query text embedded once, got ${JSON.stringify(asked)}`);
  // Another page is a new query.
  await engine.relate({ title: "红烧肉怎么做", source: "web", sourceId: "q" });
  assert.ok(asked.some((text) => text.includes("红烧肉")));
});

test("the library survives an embedder swap without losing items", async () => {
  const engine = freshEngine({ minLibraryItems: 1 });
  await engine.capture(capture(1, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配问题。"));

  // Pretend the neural encoder arrived: a different signature, different width.
  const fake = {
    signature: "pretend-model:4",
    embedOne: () => Float32Array.from([0.5, 0.5, 0.5, 0.5]),
    embed: async (texts) => texts.map(() => Float32Array.from([0.5, 0.5, 0.5, 0.5])),
  };
  engine.setEmbedder(fake);

  const index = await engine.index();
  assert.equal(index.itemCount, 1, "the item must not vanish");
  assert.equal(index.vectorCoverage, 0, "its vectors are for the old space");

  const hits = await engine.search("BM25 向量召回 融合 术语");
  assert.equal(hits.length, 1, "lexical retrieval must carry it through the gap");
});

test("reembedBatch upgrades chunks and then reports it is done", async () => {
  const engine = freshEngine();
  await engine.capture(capture(1, "标题在这里", "一些正文内容用来生成分块。\n\n第二段正文内容。"));
  const fake = {
    signature: "pretend-model:4",
    embedOne: () => Float32Array.from([1, 0, 0, 0]),
    embed: async (texts) => texts.map(() => Float32Array.from([1, 0, 0, 0])),
  };
  engine.setEmbedder(fake);

  assert.ok((await engine.reembedBatch(100)) > 0, "there was stale work to do");
  assert.equal(await engine.reembedBatch(100), 0, "and now there is none");
  assert.equal((await engine.index()).vectorCoverage, 1, "every chunk is comparable again");
});

test("of a save from a list the model reads the start at once, and the alarm does the rest", async () => {
  const engine = freshEngine();
  const read = [];
  engine.setEmbedder({
    usingModel: true,
    hash: new HashingEmbedder(),
    signature: "pretend-model:4",
    embedWithSignature: async (texts) => {
      read.push(...texts);
      return { vectors: texts.map(() => Float32Array.from([1, 0, 0, 0])), signature: "pretend-model:4" };
    },
  });
  const long = Array.from({ length: 30 }, (_, i) => `第 ${i} 段讲的是${"很长的正文内容，".repeat(20)}`).join("\n\n");
  const listed = await engine.capture(capture(1, "长文的标题", `${long}\n\n结尾提到了量子纠缠。`), { quick: true });
  assert.ok(listed.chunks > 5);
  assert.deepEqual([read.length, listed.later], [2, listed.chunks - 2]);
  assert.match(read[0], /长文的标题/);
  assert.equal((await engine.search("量子纠缠")).length, 1, "the rest is found by its words meanwhile");

  assert.equal(await engine.reembedBatch(100), listed.later);
  assert.equal((await engine.index()).vectorCoverage, 1);

  read.length = 0;
  const own = await engine.capture(capture(2, "你自己存的一篇", long));
  assert.deepEqual([read.length, own.later], [own.chunks, 0], "one you save yourself is read whole");
});

test("stats report what the popup needs to explain itself", async () => {
  const engine = freshEngine({ minLibraryItems: 2 });
  await engine.capture(capture(1, "标题", "正文内容在这里面。"));
  const stats = await engine.stats();
  assert.equal(stats.items, 1);
  assert.equal(stats.ready, false);
  assert.equal(stats.minLibraryItems, 2);
  assert.equal(stats.embedder, "local-hash-js:512");
  assert.equal(stats.vectorCoverage, 1);
});

// ------------------------------------------------------------------- remote

function stubFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  return () => {
    globalThis.fetch = original;
  };
}

const ok = (body) => ({ ok: true, status: 200, statusText: "OK", json: async () => body });

test("a backend that is not running is simply unavailable", async () => {
  const restore = stubFetch(async () => {
    throw new Error("ECONNREFUSED");
  });
  try {
    const remote = new RemoteEngine();
    assert.equal(await remote.available(), false);
    assert.deepEqual(await remote.relate({ title: "x" }), []);
    assert.deepEqual(await remote.search("x"), []);
    assert.equal(await remote.forwardCapture({}), false);
    assert.equal(await remote.stats(), null);
  } finally {
    restore();
  }
});

test("a backend that 500s on a query does not throw into the card path", async () => {
  const restore = stubFetch(async (url) => {
    if (String(url).endsWith("/healthz")) return ok({ ok: true });
    return { ok: false, status: 500, statusText: "Internal Server Error" };
  });
  try {
    const remote = new RemoteEngine();
    assert.equal(await remote.available(), true);
    assert.deepEqual(await remote.relate({ title: "x" }), []);
  } finally {
    restore();
  }
});

test("remote hits are converted from snake_case to the core's shape", async () => {
  const restore = stubFetch(async (url) => {
    if (String(url).endsWith("/healthz")) return ok({ ok: true });
    return ok({
      results: [
        {
          item: {
            id: "youtube:v1",
            source: "youtube",
            source_id: "v1",
            title: "How Vector DBs Work",
            url: "https://y/v1",
            media_kind: "video",
          },
          chunks: [{ id: "c1", text: "passage", start: 12.5, kind: "transcript" }],
          score: 1.0,
          confidence: 0.8,
        },
      ],
    });
  });
  try {
    const remote = new RemoteEngine();
    const [hit] = await remote.relate({ title: "x" });
    assert.equal(hit.item.sourceId, "v1");
    assert.equal(hit.item.mediaKind, "video");
    assert.equal(hit.chunks[0].start, 12.5);
    assert.equal(hit.confidence, 0.8);
  } finally {
    restore();
  }
});

test("the health probe is cached rather than run per query", async () => {
  let probes = 0;
  const restore = stubFetch(async (url) => {
    if (String(url).endsWith("/healthz")) {
      probes += 1;
      return ok({ ok: true });
    }
    return ok({ results: [] });
  });
  try {
    const remote = new RemoteEngine();
    for (let i = 0; i < 5; i += 1) await remote.relate({ title: "x" });
    assert.equal(probes, 1, "scrolling a feed must not health-check per page");
  } finally {
    restore();
  }
});

test("changing the backend address forces a re-probe", async () => {
  let probes = 0;
  const restore = stubFetch(async () => {
    probes += 1;
    return ok({ ok: true });
  });
  try {
    const remote = new RemoteEngine();
    await remote.available();
    remote.setBaseUrl("http://127.0.0.1:9999");
    await remote.available();
    assert.equal(probes, 2);
  } finally {
    restore();
  }
});

test("a payload in the exact shape recipes.js produces is captured correctly", async () => {
  // This is the real integration seam: `readPage()` emits snake_case with
  // `text`/`excerpt` and no source id at all, and nothing else in the pipeline
  // would notice if the mapping were wrong — the item would just be stored
  // under a `web:<hash>` id with an empty body.
  const engine = freshEngine({ minLibraryItems: 1 });
  await engine.capture({
    url: "https://www.zhihu.com/question/12345/answer/67890?utm_source=wechat",
    source: "zhihu",
    media_kind: "post",
    title: "如何理解混合检索",
    author: "某位答主",
    text: "向量检索擅长语义，BM25 擅长精确术语。\n\n把两者用 RRF 融合起来可以同时拿到两边的好处。",
    excerpt: "向量检索擅长语义，BM25 擅长精确术语。",
    thumbnail: "",
    tags: ["检索", "RAG"],
    origin: "save-click",
  });

  const stored = await engine.store.getItem("zhihu:12345-67890");
  assert.ok(stored, "identity must come from the URL, matching the Python rules");
  assert.equal(stored.url, "https://www.zhihu.com/question/12345/answer/67890", "trackers are not kept");
  assert.equal(stored.mediaKind, "post");
  assert.deepEqual(stored.tags, ["检索", "RAG"]);

  const hits = await engine.search("RRF 融合 向量 BM25");
  assert.equal(hits.length, 1);
  assert.ok(
    hits[0].chunks.some((c) => c.text.includes("RRF")),
    "the body must have been indexed, not just the title"
  );
});

test("a video payload keeps its excerpt as a description", async () => {
  const engine = freshEngine({ minLibraryItems: 1 });
  await engine.capture({
    url: "https://www.youtube.com/watch?v=Xpzbywj7HbQ",
    media_kind: "video",
    title: "How Vector Databases Actually Work",
    author: "Engineering Deep Dives",
    text: "",
    excerpt: "A talk about approximate nearest neighbour indexes and recall.",
  });
  const stored = await engine.store.getItem("youtube:Xpzbywj7HbQ");
  assert.ok(stored, "a YouTube URL must be identified by the adapter pattern");
  assert.equal(stored.source, "youtube");
  const hits = await engine.search("approximate nearest neighbour recall");
  assert.equal(hits.length, 1, "the description has to be indexed for a video");
});

test("the first query after model failure uses lexical fallback for model vectors", async () => {
  const engine = freshEngine();
  const hash = new HashingEmbedder();
  let broken = false;
  const model = {
    signature: "model:4",
    embed: async (texts) => {
      if (broken) throw new Error("model unavailable");
      return texts.map(() => Float32Array.from([1, 0, 0, 0]));
    },
  };
  const fallback = new FallbackEmbedder(model, hash);
  fallback.promote();
  engine.setEmbedder(fallback);
  await engine.capture(capture(1, "BM25 向量召回 融合", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  broken = true;
  const first = await engine.search("BM25 向量召回 融合");
  assert.equal(fallback.usingModel, false);
  assert.equal(first.length, 1, "the failing query itself must remain searchable");
  assert.deepEqual(first, await engine.search("BM25 向量召回 融合"));
});

test("capture rejects missing and non-web URLs before storing anything", async () => {
  const engine = freshEngine();
  for (const url of ["", "javascript:alert(1)", "file:///private", "not a url"]) {
    await assert.rejects(engine.capture({ url, title: "invalid" }), /url/i);
  }
  assert.equal((await engine.stats()).items, 0);
});

test("capturing an HTTP-only page preserves its navigable URL", async () => {
  const engine = freshEngine();
  const { item } = await engine.capture({ url: "http://localhost:8080/article", title: "Local article" });
  assert.equal(item.url, "http://localhost:8080/article");
});

test("batch forwarding uses the backend batch route", async () => {
  const requests = [];
  const restore = stubFetch(async (url, options) => {
    requests.push({ url, body: options.body && JSON.parse(options.body) });
    return ok({ ok: true });
  });
  try {
    const remote = new RemoteEngine();
    const payload = { items: [{ url: "https://example.com/a", title: "A" }], origin: "scan" };
    assert.equal(await remote.forwardCapture(payload), true);
    assert.equal(requests.at(-1).url, "http://127.0.0.1:8700/api/capture/batch");
    assert.deepEqual(requests.at(-1).body, payload);
  } finally { restore(); }
});

test("an in-flight capture keeps its model signature after another query demotes it", async () => {
  let finish, started;
  const pending = new Promise((resolve) => { started = resolve; });
  const model = { signature: "model:4",
    embed: (texts) => (finish ? Promise.reject(new Error("model failure")) : new Promise((resolve) => {
      finish = () => resolve(texts.map(() => Float32Array.from([1, 0, 0, 0])));
      started();
    })),
  };
  const engine = freshEngine();
  const embedder = new FallbackEmbedder(model, new HashingEmbedder());
  embedder.promote();
  engine.setEmbedder(embedder);
  const saving = engine.capture(capture(1, "BM25 向量召回", "混合检索把 BM25 和向量召回融合起来。"));
  await pending;
  await embedder.embedOne("query");
  finish();
  await saving;
  const rows = await engine.store.allChunks();
  assert.ok(rows.every((row) => row.embedder === "model:4" && row.vector.length === 4));
  assert.equal((await engine.index()).vectorCoverage, 0);
});

test("a post body joined with single newlines still splits into several passages", async () => {
  // recipes.js `blockText` joins one line per <p>/<li>; a long answer arrives
  // with no blank lines at all and must not collapse into one chunk.
  const engine = freshEngine();
  const paragraphs = Array.from(
    { length: 12 },
    (_, i) => `第${i + 1}段讲的是一个独立的小主题，内容足够长，能把一个分块填到接近上限为止，免得几段被并在一起。`
  );
  const { chunks } = await engine.capture(capture(40, "长回答", paragraphs.join("\n")));
  assert.ok(chunks >= 3, `expected several body chunks, got ${chunks}`);
});

test("re-saving from a page whose text did not load keeps the indexed passages", async () => {
  const engine = freshEngine();
  await engine.capture(capture(41, "原标题", "混合检索把 BM25 和向量召回融合起来。\n\n分块策略比编码器更重要。"));
  const before = (await engine.store.chunksOf("zhihu:41")).length;
  const result = await engine.capture({ ...capture(41, "新标题", ""), body: "" });
  assert.equal(result.created, false);
  assert.equal((await engine.store.chunksOf("zhihu:41")).length, before, "passages survive");
  assert.equal((await engine.store.getItem("zhihu:41")).title, "新标题", "metadata refreshes");
  assert.equal((await engine.search("BM25 向量召回 融合")).length, 1);
});

test("capture reports whether the item is new", async () => {
  const engine = freshEngine();
  assert.equal((await engine.capture(capture(42, "T", "正文一。"))).created, true);
  assert.equal((await engine.capture(capture(42, "T", "正文二。"))).created, false);
});

test("reembedBatch writes nothing when the encoder fell back mid-batch", async () => {
  const engine = freshEngine();
  await engine.capture(capture(43, "标题", "一些正文内容用来生成分块。"));
  engine.setEmbedder({
    signature: "pretend-model:4",
    // The proxy answers from its fallback: right shape, wrong space.
    embedWithSignature: async (texts) => ({
      vectors: texts.map(() => new HashingEmbedder().embedOne("x")),
      signature: new HashingEmbedder().signature,
    }),
  });
  assert.equal(await engine.reembedBatch(100), -1, "no progress is claimed, and it is not done");
  const stale = await engine.store.chunksNeedingEmbedding("pretend-model:4", 100);
  assert.ok(stale.length > 0, "the chunks are still waiting for the real model");
});

test("relate honours an explicit exclusion list", async () => {
  const engine = freshEngine({ minLibraryItems: 1 });
  await engine.capture(capture(44, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  const context = { title: "BM25 和向量召回怎么融合", source: "web", sourceId: "x" };
  assert.equal((await engine.relate(context)).hits.length, 1);
  const muted = await engine.relate(context, { excludeItems: ["zhihu:44"] });
  assert.equal(muted.hits.length, 0);
});

test("hits carry the shared terms the card highlights", async () => {
  const engine = freshEngine();
  await engine.capture(capture(45, "向量数据库", "混合检索把 BM25 和向量召回融合起来。"));
  const [hit] = await engine.search("BM25 向量召回");
  assert.ok(hit.terms.includes("bm25"), JSON.stringify(hit.terms));
  assert.ok(hit.terms.every((t) => t.length >= 2));
});

test("text that ends in half an emoji is stored with U+FFFD, as the backend stores it", async () => {
  // A page body cut at a UTF-16 index can end on a lone high surrogate.
  const engine = freshEngine();
  const half = "🔥".slice(0, 1);
  await engine.capture(capture(77, `标题${half}`, `正文里有表情，最后被截断了${half}`));
  const item = await engine.store.getItem("zhihu:77");
  assert.equal(item.title, "标题�");
  const chunks = await engine.store.chunksOf("zhihu:77");
  assert.ok(chunks.every((c) => c.text.isWellFormed()), "no lone surrogate reaches the index");
});

test("a quick restore keeps the encoder out of the import loop", async () => {
  // Import used to embed every passage with the (slow) model; the re-embed
  // alarm can do that later, so restore with quick:true must use hashing.
  const store = new IdbStore(new IDBFactory(), `db-${Math.random().toString(36).slice(2)}`);
  const hash = new HashingEmbedder();
  let slowCalls = 0;
  const slow = {
    hash,
    signature: "slow-model",
    async embed() { slowCalls += 1; throw new Error("model must not run during quick import"); },
    async embedOne() { slowCalls += 1; throw new Error("model must not run"); },
  };
  const engine = new LocalEngine(store, slow);
  const row = { source: "zhihu", sourceId: "q1", title: "T", url: "https://www.zhihu.com/answer/q1", mediaKind: "post" };
  await engine.restore(row, [{ kind: "body", text: "第一段内容", ordinal: 0 }], { quick: true });
  assert.equal(slowCalls, 0);
  const stale = await store.chunksNeedingEmbedding("slow-model", 10);
  assert.equal(stale.length, 1, "left for the re-embed alarm to upgrade");
});

test("an older backup does not cut down what the library already has", async () => {
  const engine = freshEngine();
  const full = "向量检索把意思相近的段落排在前面，关键词检索把写着同样字的段落排在前面。".repeat(12);
  const { item } = await engine.capture({ ...capture(1, "混合检索", full), author: "" });
  const row = { ...item, author: "老王", folder: "技术", title: "旧标题" };
  const scanned = await engine.restore(row, [{ kind: "title", text: "混合检索", ordinal: 0 }]);
  assert.equal(scanned.created, false);
  await engine.restore(row, [{ kind: "title", text: "混合检索", ordinal: 0 }, { kind: "body", text: full.slice(0, 200), ordinal: 1 }]);
  const body = (await engine.store.chunksOf(item.id)).filter((c) => c.kind === "body").map((c) => c.text).join("");
  assert.ok(body.length >= full.length, "the longer text stays");
  const now = await engine.store.getItem(item.id);
  assert.equal(now.title, item.title);
  assert.equal(now.author, "老王", "what was missing here is taken from the backup");
  // The other way round, the fuller backup does replace a scanned title.
  const other = freshEngine();
  await other.capture({ ...capture(1, "混合检索", ""), body: "" });
  await other.restore(item, await engine.store.chunksOf(item.id));
  assert.ok((await other.store.chunksOf(item.id)).some((c) => c.kind === "body"));
});

test("samePlatform keeps relate and its shortlist to the page's own platform", async () => {
  const engine = freshEngine({ minLibraryItems: 3 });
  await engine.capture(capture(1, "向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"));
  await engine.capture(capture(2, "红烧肉的家常做法", "五花肉先焯水，再炒糖色，小火慢炖。"));
  await engine.capture({
    source: "bilibili", sourceId: "BV1hybrid00", title: "混合检索：BM25 和向量召回",
    url: "https://www.bilibili.com/video/BV1hybrid00", body: "混合检索把 BM25 和向量召回融合起来。", mediaKind: "video",
  });
  const page = {
    title: "BM25 和向量召回怎么融合", description: "混合检索", source: "bilibili", sourceId: "BVpage",
    url: "https://www.bilibili.com/video/BVpage",
  };
  const everywhere = (await engine.relate(page)).hits.map((hit) => hit.item.id);
  assert.ok(everywhere.includes("zhihu:1"), "the whole library competes by default (the eval's view)");
  const here = await engine.relate(page, { samePlatform: true });
  assert.deepEqual(here.hits.map((hit) => hit.item.id), ["bilibili:BV1hybrid00"]);
  const shortlist = await engine.relateCandidates(page, { samePlatform: true, slack: 1 });
  assert.ok(shortlist.length && shortlist.every((hit) => hit.item.source === "bilibili"));
});

test("on a site's search page a save answers only what was clearly meant for it", async () => {
  const engine = freshEngine({ minLibraryItems: 5 });
  const titles = ["番茄工作法真的有用吗？坚持用了三年的真实体会", "赤壁之战到底烧了什么？正史与演义", "红烧肉的家常做法",
    "吉他新手的 F 和弦怎么按", "绿植叶子发黄是浇多了还是浇少了", "Redis 缓存雪崩的解决方案"];
  for (const [n, title] of titles.entries()) await engine.capture(capture(n, title, ""));
  await engine.capture({ ...capture(9, "赤壁之战 三分钟看懂", ""), source: "bilibili", url: "https://www.bilibili.com/video/BV1xx411c7mD" });
  const found = async (query, options = {}) =>
    (await engine.relateSearch(query, { source: "zhihu", ...options })).map((hit) => hit.item.id);
  assert.deepEqual(await found("赤壁之战"), ["zhihu:1"], "from this platform only");
  assert.deepEqual(await found("番茄工作法 三年"), ["zhihu:0"], "words scattered over its title are enough");
  assert.deepEqual(await found("番茄"), [], "one word of a title is not");
  assert.deepEqual(await found("怎么样"), [], "nor are words that say nothing");
  assert.deepEqual(await found("赤壁之战", { excludeItems: ["zhihu:1"] }), []);
  await engine.mark("zhihu:1", STATUS_DIGESTED);
  assert.deepEqual(await found("赤壁之战"), [], "what was learned stays quiet");
  engine.config.minLibraryItems = 50;
  assert.deepEqual(await found("番茄工作法 三年"), [], "as does a library too small to judge by");
});
