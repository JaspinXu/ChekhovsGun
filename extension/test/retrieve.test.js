/**
 * Retrieval tests.
 *
 * `confidenceOf` and `coverage` are pure arithmetic, so they are checked
 * against values captured from Python. The ranking itself cannot be compared
 * numerically — the two engines deliberately use different hash functions and
 * therefore different vector spaces — so it is tested on the behaviour that
 * actually matters: does the right save come first, and does the confidence
 * gate stay shut when nothing is relevant.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { HashingEmbedder } from "../core/embed-hash.js";
import { MemoryIndex } from "../core/index-memory.js";
import {
  Retriever,
  confidenceNeural,
  confidenceOf,
  confidenceLexicalOnly,
  coverage,
  contextAsQuery,
  partitionByScript,
} from "../core/retrieve.js";
import { RETRIEVAL_DEFAULTS } from "../core/config.js";
import { chunkItem } from "../core/chunker.js";
import { tokenize } from "../core/text.js";
import { STATUS_DIGESTED } from "../core/ids.js";

const fx = JSON.parse(
  readFileSync(new URL("./fixtures-score.json", import.meta.url), "utf-8")
);

const embedder = new HashingEmbedder();

test("both confidences match Python for every sampled pair", () => {
  for (const c of fx.confidence) {
    const at = `dense ${c.dense}, coverage ${c.coverage}`;
    assert.ok(Math.abs(confidenceOf(c.dense, c.coverage) - c.confidence) < 1e-9, at);
    assert.ok(Math.abs(confidenceNeural(c.dense, c.coverage, 0.1) - c.neural) < 1e-9, at);
    assert.ok(Math.abs(confidenceNeural(c.dense, c.coverage, 0.3) - c.typed) < 1e-9, at);
  }
});

test("retrieval constants are the same numbers as RetrievalConfig in Python", () => {
  const python = JSON.parse(
    readFileSync(new URL("./fixtures-config.json", import.meta.url), "utf-8")
  );
  const camel = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
  assert.deepEqual(
    Object.keys(RETRIEVAL_DEFAULTS).sort(),
    Object.keys(python).map(camel).sort(),
    "a setting exists on one side only"
  );
  for (const [key, value] of Object.entries(python)) {
    assert.equal(RETRIEVAL_DEFAULTS[camel(key)], value, key);
  }
});

test("coverage matches Python", () => {
  assert.ok(fx.coverage.length >= 5);
  for (const c of fx.coverage) {
    const buckets = partitionByScript(new Map(Object.entries(c.weights)));
    const got = coverage(buckets, c.text, new Set(tokenize(c.text)));
    assert.ok(Math.abs(got - c.coverage) < 1e-9, `coverage(${JSON.stringify(c.text)})`);
  }
});

test("a single shared common word is not enough to look confident", () => {
  // 做法 appears in both a braise recipe and, say, a database talk. On its own
  // it must not produce a high coverage score.
  const one = new Map([["做法", 1.2]]);
  const buckets = { cjk: one, latin: new Map(), mixed: one };
  const got = coverage(buckets, "红烧肉的做法", new Set(["做法"]));
  assert.ok(got < 0.6, `lone match scored ${got}`);
});

// ---------------------------------------------------------------- a library

function buildLibrary(items) {
  const allChunks = [];
  for (const { item, segments } of items) {
    for (const chunk of chunkItem(item, segments || [])) {
      const vector = embedder.embedOne(chunk.text);
      allChunks.push({
        ...chunk,
        tokens: tokenize(chunk.text),
        vector,
        embedder: embedder.signature,
      });
    }
  }
  return new MemoryIndex(items.map((i) => i.item), allChunks, embedder.signature);
}

function video(id, title, author, body, extra = {}) {
  return {
    item: {
      id: `youtube:${id}`,
      source: "youtube",
      sourceId: id,
      title,
      author,
      url: `https://www.youtube.com/watch?v=${id}`,
      tags: [],
      status: "active",
      ...extra,
    },
    segments: body.map((text, i) => ({ text, start: i * 30, end: i * 30 + 30 })),
  };
}

const library = buildLibrary([
  video("v1", "How Vector Databases Actually Work", "Engineering Deep Dives", [
    "The real failure mode of pure vector search is exact terminology.",
    "Hybrid search with BM25 fixes the cases where embeddings blur a precise term.",
    "Chunking strategy matters more than the encoder you pick for retrieval quality.",
  ]),
  video("v2", "红烧肉的家常做法", "厨房日记", [
    "先把五花肉焯水去腥，然后下锅炒糖色。",
    "小火慢炖四十分钟，收汁的时候火候是关键。",
  ]),
  video("v3", "Kubernetes Networking Explained", "Cloud Native TV", [
    "Every pod gets its own IP address inside the cluster network.",
    "Services provide a stable virtual IP in front of a set of pods.",
  ]),
  video("v4", "Rust Ownership and Borrowing", "Systems Weekly", [
    "The borrow checker enforces that only one mutable reference exists at a time.",
    "Lifetimes tell the compiler how long a reference stays valid.",
  ]),
]);

test("the relevant save ranks first for an on-topic query", () => {
  const retriever = new Retriever(library, embedder);
  const hits = retriever.searchItems("chunking and hybrid search for retrieval quality");
  assert.ok(hits.length > 0, "expected at least one hit");
  assert.equal(hits[0].item.id, "youtube:v1");
});

test("a Chinese query reaches a Chinese save", () => {
  const retriever = new Retriever(library, embedder);
  const hits = retriever.searchItems("五花肉怎么炒糖色才不苦");
  assert.ok(hits.length > 0);
  assert.equal(hits[0].item.id, "youtube:v2");
});

test("an unrelated query is gated out entirely", () => {
  const retriever = new Retriever(library, embedder);
  const hits = retriever.searchItems("best espresso grinder under 300 dollars");
  assert.equal(hits.length, 0, `expected silence, got ${hits.map((h) => h.item.title)}`);
});

test("no query at all returns nothing rather than everything", () => {
  const retriever = new Retriever(library, embedder);
  assert.deepEqual(retriever.searchItems("   "), []);
});

test("one item cannot monopolise the candidate list", () => {
  const long = video(
    "v5",
    "A Very Long Lecture",
    "Someone",
    Array.from({ length: 60 }, (_, i) => `passage ${i} about distributed consensus and raft leader election`)
  );
  const index = buildLibrary([long]);
  const retriever = new Retriever(index, embedder);
  const hits = retriever.searchChunks("raft leader election consensus", { limit: 40 });
  assert.ok(hits.length <= 4, `per-item cap let ${hits.length} chunks through`);
});

test("relate excludes the item you are already looking at", () => {
  const retriever = new Retriever(library, embedder);
  const hits = retriever.relate({
    source: "youtube",
    sourceId: "v1",
    title: "How Vector Databases Actually Work",
    author: "Engineering Deep Dives",
  });
  assert.ok(!hits.some((h) => h.item.id === "youtube:v1"), "should not surface itself");
});

test("relate excludes items marked 学完了", () => {
  const withDigested = buildLibrary([
    video("v1", "How Vector Databases Actually Work", "Engineering Deep Dives", [
      "Hybrid search with BM25 fixes the cases where embeddings blur a precise term.",
      "Chunking strategy matters more than the encoder you pick.",
    ], { status: STATUS_DIGESTED }),
  ]);
  const retriever = new Retriever(withDigested, embedder);
  const hits = retriever.relate({
    source: "blog",
    sourceId: "x",
    title: "chunking and hybrid search explained",
  });
  assert.equal(hits.length, 0, "a digested item must stop firing");
});

// A library scanned from a favourites folder holds titles only. A video page
// around it carries an uploader, a dozen tags and a plug for likes and coins.
// Shared with tests/test_retrieval.py (TestRelateNoisyPages).
const SCANNED_TITLES = [
  "黑神话：悟空 第三回片尾曲《戒网》完整版",
  "【黑神话：悟空】黄风岭 BOSS 战配乐合集",
  "【砂金 | 台词向】卡卡瓦夏的赌局",
  "《崩坏：星穹铁道》星期日角色PV",
  "【混剪】镜流 · 月下剑舞",
  "LangChain + LangGraph 开发实战全套课程",
  "万字拆解 AI Agent 演进史",
  "【MBTI || INTJ】填词翻唱《理想》",
  "INTJ 的日常：我放弃了考试周复习",
  "全网最全！AI 替代危机下的职业生存指南",
  "【干货】如何 3 小时睡够 8 小时？",
  "水浒传：他们为什么走上梁山",
  "三角洲行动 全面战场武器推荐",
  "雨夜 高架桥 迈巴赫 氛围混剪",
  "太极与自然 纪录片",
  "游戏科学 新作发布会全程回顾",
  "我的大学生活 vlog | 关注我看更多",
  "点赞投币关注 三连 年度总结",
  "猪肉价格又涨了 菜市场实拍",
];
// Shares the page's "Hi-Res … 无损" boilerplate, not its subject.
const DECOY_TITLE = "Hi-Res 无损音乐 试听合集";

function scannedLibrary(titles = SCANNED_TITLES) {
  return buildLibrary(titles.map((title, i) => ({
    item: {
      id: `bilibili:s${i}`, source: "bilibili", sourceId: `s${i}`, title, author: "",
      url: `https://www.bilibili.com/video/s${i}`, tags: [], status: "active",
    },
    segments: [],
  })));
}

const NOISY_PAGE = {
  source: "bilibili",
  sourceId: "BVnoisy",
  title: "黑神话悟空 大圣战歌《云宫迅音》 豪华典藏无损版",
  author: "游戏音乐搬运工",
  tags: ["发现《云宫迅音》", "黑神话天命人来也", "西游记", "悟空", "孙悟空", "黑神话", "黑神话悟空攻略",
    "大闹天宫", "西天取经", "猪八戒", "游戏科学", "《黑神话：悟空》8.20 直面天命"],
  description: "黑神话悟空 大圣战歌《云宫迅音》 可开Hi-Res效果 豪华典藏无损版\n" +
    "再次听到这首歌让我想起小时候夏天在家里看西游记的日子 这次再和大圣一起西天走一遭\n" +
    "喜欢的小伙伴可以 点赞 投币 关注 非常感谢各位的支持！\n祝大家生活幸福~游戏快乐~",
};

test("relate still fires when the page carries tags, an uploader and boilerplate", () => {
  const retriever = new Retriever(scannedLibrary(), embedder);
  const hits = retriever.relate(NOISY_PAGE);
  assert.ok(hits.length, "the saved 黑神话 soundtrack should surface");
  assert.match(hits[0].item.title, /黑神话/);
});

test("asking the title on its own does not raise an unrelated page", () => {
  const retriever = new Retriever(scannedLibrary(), embedder);
  const hits = retriever.relate({
    source: "bilibili", sourceId: "BVcat", title: "猫咪第一次剪指甲全过程",
    author: "铲屎官日记", tags: ["萌宠", "猫咪", "橘猫", "铲屎官"],
    description: "第一次给家里的橘猫剪指甲，它全程很配合，最后奖励了一根猫条。",
  });
  assert.deepEqual(hits, []);
});

test("a title match alone does not fire when the whole page points to another save", () => {
  // The page as a whole ranks the boilerplate decoy first; its title alone
  // ranks a 黑神话 save first. Two readings that disagree are no evidence.
  const retriever = new Retriever(scannedLibrary([...SCANNED_TITLES, DECOY_TITLE]), embedder);
  assert.deepEqual(retriever.relate(NOISY_PAGE), []);
});

test("contextAsQuery matches the Python Context.as_query shape", () => {
  assert.equal(
    contextAsQuery({ title: "T", author: "A", tags: ["x", "y"], description: "D" }),
    "T\nA\nx y\nD"
  );
  assert.equal(contextAsQuery({ title: "T" }), "T");
});

test("chunks embedded by another backend still answer through BM25", () => {
  // This is the guarantee that makes the model upgrade safe: while chunks are
  // being re-embedded, the not-yet-upgraded ones must remain findable.
  const chunks = [...library.chunks.values()].map((c) => ({
    ...c,
    embedder: "some-other-embedder:768",
  }));
  const stale = new MemoryIndex([...library.items.values()], chunks, embedder.signature);
  assert.equal(stale.vectorCoverage, 0, "no vector should be comparable");
  const retriever = new Retriever(stale, embedder);
  const hits = retriever.searchItems("hybrid search bm25 embeddings terminology");
  assert.ok(hits.length > 0, "lexical retrieval must still find it");
  assert.equal(hits[0].item.id, "youtube:v1");
});

test("the lexical-only path does not start firing on unrelated pages", () => {
  // The fallback above discounts rather than annihilates the surviving signal,
  // so it must be checked in both directions: the stale index has to stay quiet
  // for a query that has nothing to do with anything in the library.
  const chunks = [...library.chunks.values()].map((c) => ({
    ...c,
    embedder: "some-other-embedder:768",
  }));
  const stale = new MemoryIndex([...library.items.values()], chunks, embedder.signature);
  const retriever = new Retriever(stale, embedder);
  const hits = retriever.searchItems("best espresso grinder under 300 dollars");
  assert.equal(hits.length, 0, `expected silence, got ${hits.map((h) => h.item.title)}`);
});

test("confidenceLexicalOnly still demands a real overlap", () => {
  // Clearing the 0.30 floor must take roughly 0.35 coverage — a multi-term
  // overlap, not one shared word.
  assert.ok(confidenceLexicalOnly(0.2) < 0.3, "one weak match must not fire");
  assert.ok(confidenceLexicalOnly(0.5) > 0.3, "a solid overlap must fire");
  assert.equal(confidenceLexicalOnly(0), 0);
});

/** An encoder that puts every text at cosine ~0.8 of every other, as multilingual-e5 does. */
function anisotropic(base) {
  const lift = (v) => {
    const out = new Float32Array(v.length + 1);
    out.set(v.map((x) => x * 0.5));
    out[v.length] = Math.sqrt(0.75); // shared component: every pair gains 0.75
    return out;
  };
  return {
    signature: "pretend-neural:513",
    embedOne: (text) => lift(base.embedOne(text)),
    embed: (texts) => texts.map((t) => lift(base.embedOne(t))),
  };
}

function libraryFor(encoder, docs) {
  const items = [];
  const chunks = [];
  docs.forEach(([title, body], i) => {
    const item = { id: `t:${i}`, source: "t", sourceId: String(i), title, mediaKind: "post", status: "active" };
    items.push(item);
    for (const chunk of chunkItem(item, [{ text: body, start: 0, end: 0 }])) {
      chunks.push({ ...chunk, tokens: tokenize(chunk.text), vector: encoder.embedOne(chunk.text), embedder: encoder.signature });
    }
  });
  return new MemoryIndex(items, chunks, encoder.signature);
}

const SHELF = [
  ["红烧肉的家常做法", "五花肉先焯水，再炒糖色，加料酒生抽小火慢炖一小时。"],
  ["Kubernetes 网络模型", "每个 pod 在集群里都有自己的 IP 地址，service 负责负载均衡。"],
  ["向量数据库的工作原理", "混合检索把 BM25 和向量召回融合起来解决术语匹配。"],
  ["手冲咖啡入门", "水温九十度左右，粉水比一比十五，闷蒸三十秒。"],
];

test("an anisotropic encoder does not make every page look related", () => {
  const encoder = anisotropic(embedder);
  // The lift needs a library big enough to estimate the background from;
  // lower the bar so a four-item shelf qualifies.
  const retriever = new Retriever(libraryFor(encoder, SHELF), encoder, { minLibraryItems: 1 });
  // Shares 咖啡 with the pour-over guide; with raw cosine (~0.8 for any pair)
  // that one word was enough to pop a card at confidence ~0.67.
  assert.deepEqual(retriever.relate({ title: "咖啡店的装修风格" }), []);
  const hits = retriever.relate({ title: "BM25 和向量召回怎么融合" });
  assert.equal(hits[0]?.item.id, "t:2", "the lift above background still finds the real match");
});

test("saves in the page's language are not all matches because the library is half in another", () => {
  // Every Chinese pair scores 0.8 with this encoder, every mixed pair 0: against
  // the whole library's average each Chinese save stood far above the background.
  const retriever = new Retriever(libraryFor(bilingual, BOTH), bilingual);
  const page = bilingual.embedOne("冰岛自驾怎么走，路线推荐");
  const { background } = retriever.index.denseScan(page, 64, null, 8);
  assert.ok(background.get("cjk") > 0.75 && background.get("latin") < 0.05 && background.get("") < 0.5);
  assert.equal(retriever.index.denseScan(page, 64, null, 9).background.size, 1, "eight saves are too few for nine");
  assert.deepEqual(retriever.relate({ title: "冰岛自驾怎么走，路线推荐" }), []);
});

test("a neural encoder may answer in other words; hashed vectors need some in common", () => {
  const same = { title: "底鼓和贝斯打架，EQ 怎么让位" };
  const saved = ["muddy kick", ...SUBJECTS.slice(0, 16).filter(([zh]) => zh !== "底鼓和贝斯打架").map(([zh]) => zh)];
  const shelf = saved.map((words) => [`${words}：笔记`, `${words}，记几条要点。`]);
  const hits = new Retriever(libraryFor(oneLanguage, shelf), oneLanguage).relate(same);
  assert.deepEqual(hits.map((hit) => hit.item.id), ["t:0"]);
  assert.deepEqual(new Retriever(libraryFor(embedder, shelf), embedder).relate(same), []);
});

test("a typed word counts for more than one a page happens to contain", () => {
  const index = libraryFor(oneLanguage, SHELF.concat(Array.from({ length: 12 }, (_, i) => [`第 ${i} 篇别的笔记`, "和这些都没关系。"])));
  const weak = { signature: index.embedderSignature, embedOne: () => Float32Array.from({ length: SUBJECTS.length + 1 }, (_, i) => (i ? 0 : 1)) };
  const retriever = new Retriever(index, weak);
  const [typed] = retriever._scoreItems("手冲咖啡 水温", { typed: true });
  const page = retriever._scoreItems("手冲咖啡 水温").find((hit) => hit.item.id === typed.item.id);
  assert.equal(typed.item.id, "t:3");
  assert.ok(typed.confidence - page.confidence > 0.1);
});

test("a neural encoder is held to its own, higher confidence floor", () => {
  const hashed = new Retriever(libraryFor(embedder, SHELF), embedder);
  const neural = new Retriever(libraryFor(anisotropic(embedder), SHELF), anisotropic(embedder));
  assert.equal(hashed.confidenceFloor(), hashed.config.minConfidence);
  assert.equal(neural.confidenceFloor(), neural.config.minConfidenceNeural);
  assert.ok(neural.config.minConfidenceNeural > hashed.config.minConfidence);
});

// ------------------------------------------------------------ other language

const SUBJECTS = [
  ["红烧肉要不要炒糖色", "braised pork"], ["分布式共识和选举", "raft consensus"], ["手冲咖啡的水温", "coffee brewing"],
  ["深蹲膝盖为什么疼", "squat knees"], ["曝光三角怎么配合", "exposure triangle"], ["指数基金怎么定投", "index funds"],
  ["片假名容易看混", "katakana letters"], ["赤壁之战的火攻", "red cliffs"], ["室内绿植叶子发黄", "yellow leaves"],
  ["间隔重复的原理", "spaced repetition"], ["底鼓和贝斯打架", "muddy kick"], ["规划谬误和拖延", "planning fallacy"],
  ["申根签证找哪国", "schengen visa"], ["所有权和借用检查", "ownership borrowing"], ["睡眠影响增肌吗", "sleep muscle"],
  ["罗马帝国为何灭亡", "roman empire"], ["冰岛自驾怎么走", "iceland roads"],
];

/** An encoder with a region per language and a direction per subject, as multilingual models have. */
const bilingual = {
  signature: "pretend-bilingual:19",
  embedOne(text) {
    const v = new Float32Array(SUBJECTS.length + 2);
    v[/[\u4e00-\u9fff]/.test(text) ? 0 : 1] = 2;
    SUBJECTS.forEach((words, i) => { if (words.some((w) => text.includes(w))) v[i + 2] = 1; });
    const length = Math.hypot(...v);
    return v.map((x) => x / length);
  },
};

/** The same subjects without the language regions: what a well-aligned model gives. */
const oneLanguage = {
  signature: "pretend-aligned:18",
  embedOne(text) {
    const v = new Float32Array(SUBJECTS.length + 1);
    v[0] = 0.4;
    SUBJECTS.forEach((words, i) => { if (words.some((w) => text.includes(w))) v[i + 1] = 1; });
    const length = Math.hypot(...v);
    return v.map((x) => x / length);
  },
};

const zhSave = (i) => [`${SUBJECTS[i][0]}？一次讲清楚`, `${SUBJECTS[i][0]}，这里说说做法和常见的误区。`];
const enSave = (i) => [`Notes on ${SUBJECTS[i][1]} for beginners`, `Everything about ${SUBJECTS[i][1]} that I wish I had known before.`];
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
const BOTH = [...range(0, 8).map(zhSave), ...range(8, 16).map(enSave)]; // no subject saved in both

test("a page finds the save in the other language that answers it", () => {
  const retriever = new Retriever(libraryFor(bilingual, BOTH), bilingual);
  const [hit, ...rest] = retriever.relate({ title: "间隔重复的原理：为什么有效" });
  assert.equal(hit?.item.id, "t:9");
  assert.deepEqual(rest, [], "one save, not everything from that language");
  assert.ok(hit.confidence >= RETRIEVAL_DEFAULTS.crossLanguageFloor && hit.chunks.length);
  assert.equal(retriever.relate({ title: "Why braised pork needs caramelised sugar" })[0]?.item.id, "t:0");
});

test("a subject nobody saved stays quiet in the other language too", () => {
  const retriever = new Retriever(libraryFor(bilingual, BOTH), bilingual);
  assert.deepEqual(retriever.relate({ title: "冰岛自驾怎么走，路线推荐" }), []);
});

test("the other language is only searched with enough saves, on the page's platform, and by a model", () => {
  const page = { title: "间隔重复的原理：为什么有效" };
  const few = [...[...range(0, 8), ...range(10, 14)].map(zhSave), ...[8, 9, 14, 15].map(enSave)];
  assert.deepEqual(new Retriever(libraryFor(bilingual, few), bilingual).relate(page), [], "four English saves are no average");
  const retriever = new Retriever(libraryFor(bilingual, BOTH), bilingual);
  assert.deepEqual(retriever.relate(page, { sources: new Set(["elsewhere"]) }), []);
  assert.deepEqual(retriever.relate(page, { excludeItems: ["t:9"] }), []);
  assert.deepEqual(new Retriever(libraryFor(embedder, BOTH), embedder).relate(page), [], "hashed vectors cannot tell");
});

test("two saves that fit equally well are a weaker answer than one that stands out", () => {
  const index = libraryFor(bilingual, BOTH);
  const [one] = index.crossLanguageScan(bilingual.embedOne("间隔重复的原理"), "cjk", 8);
  const [best, second] = index.crossLanguageScan(bilingual.embedOne("间隔重复的原理，底鼓和贝斯打架"), "cjk", 8);
  assert.ok(Math.abs(best.score - second.score) < 0.01 && best.score < one.score);
  const strict = new Retriever(index, bilingual, { crossLanguageFloor: 0.85 });
  assert.equal(strict.relate({ title: "间隔重复的原理" }).length, 1);
  assert.equal(strict.relate({ title: "间隔重复的原理，底鼓和贝斯打架" }).length, 0);
});

test("a save that is only a title has to match more clearly", () => {
  const index = libraryFor(bilingual, BOTH);
  const at = (crossLanguageFloor) => new Retriever(index, bilingual, { crossLanguageFloor }).relate({ title: "间隔重复的原理" }).length;
  const [{ confidence }] = new Retriever(index, bilingual).relate({ title: "间隔重复的原理" });
  assert.equal(at(confidence - 0.05), 1);
  for (const [id, chunk] of index.chunks) if (chunk.kind !== "title") index.chunks.delete(id);
  index._dirty = true;
  assert.equal(at(confidence - 0.05), 0, "0.05 above the floor is not enough for a bare title");
  assert.equal(at(confidence - RETRIEVAL_DEFAULTS.titleMatchMargin - 0.05), 1);
});

test("new vectors move the languages' averages", () => {
  const index = libraryFor(bilingual, BOTH);
  const query = bilingual.embedOne("冰岛自驾怎么走");
  assert.ok(index.crossLanguageScan(query, "cjk", 8)[0].score < 0.3);
  const chunk = [...index.chunks.values()].find((c) => c.itemId === "t:12");
  index.setVectors([{ id: chunk.id, vector: bilingual.embedOne("iceland roads") }], bilingual.signature);
  assert.equal(index.crossLanguageScan(query, "cjk", 8)[0].itemId, "t:12");
});

// ---------------------------------------------------------------- platforms

const PLATFORM_URL = {
  bilibili: (id) => `https://www.bilibili.com/video/${id}`,
  zhihu: (id) => `https://www.zhihu.com/p/${id}`,
  github: (id) => `https://github.com/someone/${id}`,
};

function saveOn(source, id, title, body, url = null) {
  return {
    item: {
      id: `${source}:${id}`, source, sourceId: id, title, author: "",
      url: url || PLATFORM_URL[source](id), tags: [], status: "active",
    },
    segments: body.map((text, i) => ({ text, start: i * 30, end: i * 30 + 30 })),
  };
}

const FILLER = [
  "红烧肉的家常做法", "Kubernetes 网络模型", "Rust 的所有权", "PostgreSQL 索引选择",
  "HTTP 缓存策略", "Python 的 GIL", "React 渲染优化", "Docker 镜像分层",
  "TLS 握手过程", "CSS 层叠上下文", "编译器的寄存器分配", "消息队列的语义",
];

const RAFT = ["Raft 用 leader 选举和日志复制实现分布式共识，心跳超时触发新一轮选举。"];
const RAFT_PAGE = {
  source: "bilibili", sourceId: "BVpage", url: "https://www.bilibili.com/video/BVpage",
  title: "Raft 共识算法：leader 选举与日志复制", description: "心跳超时之后 follower 发起选举。",
};

test("relate keeps to the platforms it is given", () => {
  const index = buildLibrary([
    saveOn("zhihu", "raft", "Raft 共识算法详解", RAFT),
    saveOn("github", "raft-rs", "raft-rs: Raft 共识算法的 Rust 实现", RAFT),
    saveOn("bilibili", "BVraft", "Raft 算法动画讲解", RAFT),
    ...FILLER.map((title, i) => saveOn("zhihu", `f${i}`, title, [title])),
  ]);
  const retriever = new Retriever(index, embedder);
  const everywhere = retriever.relate(RAFT_PAGE).map((hit) => hit.item.id);
  assert.ok(everywhere.length > 1, "without a filter the other platforms' Raft saves compete");
  const here = retriever.relate(RAFT_PAGE, { sources: new Set(["bilibili"]) });
  assert.deepEqual(here.map((hit) => hit.item.id), ["bilibili:BVraft"]);
  const shortlist = retriever.relateCandidates(RAFT_PAGE, { sources: new Set(["bilibili"]), slack: 1 });
  assert.ok(shortlist.every((hit) => hit.item.source === "bilibili"), "the AI shortlist too");
});

test("a platform with few saves is not crowded out of the pool by a big one", () => {
  // 120 Zhihu answers (240 passages, past the 160-passage candidate pool)
  // echo the page word for word; the one Bilibili video is a good match but
  // ranks below every one of them. Filtering after the pool was cut left
  // nothing for the Bilibili page.
  const index = buildLibrary([
    ...Array.from({ length: 120 }, (_, i) =>
      saveOn("zhihu", `raft${i}`, `${RAFT_PAGE.title} 第${i}讲`, [`${RAFT_PAGE.description} ${RAFT[0]}`])),
    saveOn("bilibili", "BVraft", "Raft 算法动画讲解", RAFT),
    ...Array.from({ length: 300 }, (_, i) =>
      saveOn("zhihu", `fill${i}`, `${FILLER[i % FILLER.length]} ${i}`, [`${FILLER[i % FILLER.length]} 第 ${i} 篇`])),
  ]);
  const retriever = new Retriever(index, embedder);
  const hits = retriever.relate(RAFT_PAGE, { sources: new Set(["bilibili"]) });
  assert.deepEqual(hits.map((hit) => hit.item.id), ["bilibili:BVraft"]);
});

test("a save filed under web before its site had a name counts for that platform", () => {
  const index = buildLibrary([
    saveOn("web", "0123456789abcdef", "raft-rs: Raft 共识算法的 Rust 实现", RAFT,
      "https://github.com/tikv/raft-rs"),
    ...FILLER.map((title, i) => saveOn("zhihu", `f${i}`, title, [title])),
  ]);
  const retriever = new Retriever(index, embedder);
  const page = { ...RAFT_PAGE, source: "github", sourceId: "etcd-io/raft", url: "https://github.com/etcd-io/raft" };
  const hits = retriever.relate(page, { sources: new Set(["github"]) });
  assert.deepEqual(hits.map((hit) => hit.item.id), ["web:0123456789abcdef"]);
});

test("the AI's shortlist opens with the save in the other language the plain card would show", () => {
  const retriever = new Retriever(libraryFor(bilingual, BOTH), bilingual);
  const page = { title: "间隔重复的原理：为什么有效" };
  const [first, ...rest] = retriever.relateCandidates(page, { slack: 1, limit: 3 }).map((hit) => hit.item.id);
  assert.equal(first, "t:9", "near misses in the page's own language must not hide it");
  assert.ok(rest.length > 0 && rest.length <= 2 && !rest.includes("t:9"), "within the limit, and once");
  assert.deepEqual(retriever.relateCandidates(page, { slack: 1, excludeItems: ["t:9"] }).filter((hit) => hit.item.id === "t:9"), []);
});

test("relate and relateCandidates reuse scored results instead of repeating full scans", () => {
  const retriever = new Retriever(scannedLibrary(), embedder);
  const calls = [];
  const orig = retriever.searchChunks.bind(retriever);
  retriever.searchChunks = (query, opts) => {
    calls.push(query);
    return orig(query, opts);
  };
  const hits = retriever.relate(NOISY_PAGE);
  assert.ok(hits.length > 0);
  // Once for full query, once for title echo (never twice for the full query).
  assert.equal(calls.length, 2, `relate called searchChunks ${calls.length} times`);
  assert.notEqual(calls[0], calls[1]);

  calls.length = 0;
  const near = retriever.relateCandidates(NOISY_PAGE, { limit: 5 });
  assert.ok(near.length > 0);
  // At most once for full query and once for title (down from 4–6 scans).
  assert.equal(calls.length, 2, `relateCandidates called searchChunks ${calls.length} times`);
  assert.notEqual(calls[0], calls[1]);
});

test("MemoryIndex evicts foreign-space vectors on setVectors and refreshes lazily on reads", () => {
  const index = buildLibrary([
    video("a", "向量检索基础", "up", ["向量检索与倒排索引的结合方法"]),
    video("b", "手冲咖啡技巧", "up", ["手冲咖啡水温控制与闷蒸步骤"]),
  ]);
  const [c1, c2] = [...index.chunks.values()];
  assert.equal(index.hasVector(c1.id), true);
  assert.equal(index.hasVector(c2.id), true);

  // Updating c1 with a vector from a different embedder must not write a foreign-space
  // vector into the active dense matrix; it must evict c1 while keeping c2 intact.
  index.setVectors([{ id: c1.id, vector: new Float32Array([1, 2, 3]) }], "foreign-model:3");
  assert.equal(index.hasVector(c1.id), false);
  assert.equal(index.hasVector(c2.id), true);
  assert.equal(index.vectors.every((v) => v.length === embedder.dimensions), true);

  // Promoting c1 back into the active space adds it cleanly in O(1).
  index.setVectors([{ id: c1.id, vector: embedder.embedOne(c1.text) }], embedder.signature);
  assert.equal(index.hasVector(c1.id), true);

  // Direct lexical/idf/hasVector/tokensOf reads after replaceItem must refresh automatically.
  const added = video("c", "独特新词鲸落现象", "up", ["深海里的鲸落现象持续数十年"]);
  const newChunks = chunkItem(added.item, added.segments).map((c) => ({
    ...c, tokens: tokenize(c.text), vector: embedder.embedOne(c.text), embedder: embedder.signature,
  }));
  index.replaceItem(added.item, newChunks);
  assert.ok(index.lexicalSearch("鲸落现象", 5).length > 0);
  assert.ok(index.idfWeights(["鲸落"]).has("鲸落"));
  assert.equal(index.hasVector(newChunks[0].id), true);
  assert.ok(index.tokensOf(newChunks[0].id).has("鲸落"));
});
