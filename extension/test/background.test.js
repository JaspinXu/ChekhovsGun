/**
 * The service worker, exercised end to end against a stubbed `chrome`.
 *
 * Everything below this file is already covered in isolation; what is only
 * testable here is the wiring — that a message from the content script reaches
 * the engine, comes back in the snake_case shape the card renders, and that the
 * optional backend genuinely cannot break the path when it misbehaves.
 *
 * The stub is deliberately faithful about the two MV3 behaviours that bite:
 * `sendMessage` delivers to listeners rather than resolving by magic, and the
 * offscreen API refuses a second document.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";

function installChromeStub() {
  const messageListeners = [];
  const changeListeners = [];
  const alarmListeners = [];
  const connectListeners = [];
  const installListeners = [];
  const storage = { sync: {}, session: {}, local: {} };

  const area = (name) => ({
    async get(defaults) {
      if (typeof defaults === "string") return { [defaults]: storage[name][defaults] };
      if (Array.isArray(defaults)) {
        const out = {};
        for (const key of defaults) out[key] = storage[name][key];
        return out;
      }
      return { ...(defaults || {}), ...storage[name] };
    },
    async remove(key) {
      delete storage[name][key];
    },
    async set(values) {
      const changes = Object.fromEntries(Object.entries(values).map(([key, newValue]) =>
        [key, { oldValue: storage[name][key], newValue }]));
      Object.assign(storage[name], values);
      for (const listener of changeListeners) listener(changes, name);
    },
  });

  globalThis.chrome = {
    runtime: {
      lastError: null,
      id: "test-extension",
      getURL: (path) => `chrome-extension://test/${path}`,
      onMessage: { addListener: (fn) => messageListeners.push(fn) },
      onConnect: { addListener: (fn) => connectListeners.push(fn) },
      onInstalled: { addListener: (fn) => installListeners.push(fn) },
      onStartup: { addListener: () => {} },
      async getContexts() {
        return [];
      },
      sendMessage(message, callback) {
        // Nothing in these tests provides an offscreen document, which is
        // exactly the fresh-install state: no model, hashing embedder only.
        if (message && message.target === "offscreen") {
          globalThis.chrome.runtime.lastError = { message: "no offscreen document" };
          callback(undefined);
          globalThis.chrome.runtime.lastError = null;
          return;
        }
        // Extension pages (popup, options, library) are the default sender;
        // `sendFrom` below plays a content script on a web page instead.
        const sender = globalThis.__nextSender || {
          id: "test-extension",
          url: "chrome-extension://test/popup.html",
        };
        globalThis.__nextSender = null;
        for (const listener of messageListeners) listener(message, sender, callback);
      },
    },
    storage: {
      sync: area("sync"),
      session: area("session"),
      local: area("local"),
      onChanged: { addListener: (fn) => changeListeners.push(fn) },
    },
    alarms: {
      create: () => {},
      clear: () => {},
      get: async () => undefined,
      onAlarm: { addListener: (fn) => alarmListeners.push(fn) },
    },
    permissions: { contains: async () => false },
    offscreen: {
      async createDocument() {
        throw new Error("offscreen unavailable in this test");
      },
      async closeDocument() {},
    },
  };
  // The lite build: the model's files are not in the package.
  globalThis.fetch = async () => ({ ok: false, status: 404 });

  globalThis.indexedDB = new IDBFactory();
  globalThis.IDBKeyRange = IDBKeyRange;
  return {
    storage,
    /** An alarm comes a minute after what was done last, unless a test says otherwise. */
    fireAlarm: async (name, ms = 60_000) => {
      const { now } = Date;
      Date.now = () => now() + ms;
      try {
        await Promise.all(alarmListeners.map((fn) => fn({ name })));
      } finally {
        Date.now = now;
      }
    },
    install: (details) => Promise.all(installListeners.map((fn) => fn(details))),
    /** Play the card's end of a `chrome.runtime.connect` port. */
    connect(name, sender) {
      const toWorker = [];
      const gone = [];
      const received = [];
      let wake = () => {};
      const port = {
        name,
        sender,
        onMessage: { addListener: (fn) => toWorker.push(fn) },
        onDisconnect: { addListener: (fn) => gone.push(fn) },
        postMessage(message) {
          received.push(message);
          wake();
        },
        disconnect() {},
      };
      for (const fn of connectListeners) fn(port);
      return {
        received,
        send: (message) => toWorker.forEach((fn) => fn(message)),
        close: () => gone.forEach((fn) => fn()),
        /** Resolves with the last message once the stream has ended. */
        finished() {
          const last = () => received.find((m) => m.type === "done" || m.type === "error");
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`no end: ${JSON.stringify(received)}`)), 3000);
            wake = () => {
              if (last()) {
                clearTimeout(timer);
                resolve(last());
              }
            };
            wake();
          });
        },
      };
    },
    send: (message) =>
      new Promise((resolve) => globalThis.chrome.runtime.sendMessage(message, resolve)),
    sendFrom: (sender, message) =>
      new Promise((resolve) => {
        globalThis.__nextSender = sender;
        globalThis.chrome.runtime.sendMessage(message, resolve);
      }),
  };
}

const { storage, send, sendFrom, fireAlarm, connect, install } = installChromeStub();
const CONTENT_SCRIPT = { id: "test-extension", url: "https://www.zhihu.com/question/1", tab: { id: 7 } };
// Imported after the stub exists: the worker touches `chrome` while loading.
await import("../background.js");

/** What is kept of a save: its row beside the library, and its passages in the index. */
async function keptOf(itemId) {
  const { IdbStore } = await import("../platform/idb.js");
  const side = new IdbStore(globalThis.indexedDB);
  return { said: (await side.getSaid([itemId]))[itemId], chunks: await side.chunksOf(itemId) };
}

/** Capture enough items that the library clears the min-library gate. */
async function seedLibrary() {
  const rows = [
    ["如何理解混合检索", "向量检索擅长语义，BM25 擅长精确术语。\n\n用 RRF 融合起来可以同时拿到两边的好处。"],
    ["红烧肉的家常做法", "五花肉先焯水去腥，然后炒糖色，小火慢炖四十分钟。"],
    ["Kubernetes 网络模型", "每个 pod 在集群里都有自己的 IP 地址，service 提供稳定的虚拟 IP。"],
    ["Rust 的所有权", "借用检查器保证同一时刻只有一个可变引用存在。"],
    ["PostgreSQL 索引选择", "B-Tree 适合范围查询，GIN 适合全文检索和数组包含。"],
    ["HTTP 缓存策略", "强缓存看 Cache-Control，协商缓存靠 ETag 和 Last-Modified。"],
    ["Python 的 GIL", "全局解释器锁让同一时刻只有一个线程执行字节码。"],
    ["React 渲染优化", "memo 和 useMemo 减少不必要的重渲染开销。"],
    ["Docker 镜像分层", "每一条指令产生一层，合并指令可以减小镜像体积。"],
    ["Git rebase 与 merge", "rebase 重写提交历史，merge 保留分叉的真实形状。"],
    ["TLS 握手过程", "客户端和服务端协商密码套件并交换密钥材料。"],
    ["消息队列的语义", "至少一次、至多一次和恰好一次的投递保证各有代价。"],
    ["CSS 层叠上下文", "z-index 只在同一个层叠上下文内部可比较。"],
    ["编译器的寄存器分配", "图着色是寄存器分配的经典建模方式。"],
    ["分布式共识 Raft", "leader 选举和日志复制是 Raft 的两个核心机制。"],
    ["向量数据库怎么工作", "近似最近邻索引用召回率换查询速度。"],
  ];
  for (const [title, text] of rows) {
    const response = await send({
      type: "capture",
      payload: {
        url: `https://www.zhihu.com/p/${encodeURIComponent(title)}`,
        source: "zhihu",
        media_kind: "post",
        title,
        text,
        excerpt: text.slice(0, 60),
        tags: [],
        origin: "toolbar",
      },
    });
    assert.equal(response.ok, true, `capture failed for ${title}`);
  }
}

test("the worker answers a status message on a cold, empty library", async () => {
  const result = await send({ type: "status" });
  assert.equal(result.ok, true);
  assert.equal(result.status.items, 0);
  assert.equal(result.status.ready, false);
  assert.equal(result.status.backend, false, "the backend is off until opted into");
  assert.equal(result.status.model, null, "a fresh install has no encoder");
  assert.equal(
    result.status.embedder,
    "local-hash-js:512",
    "and falls back to the hashing embedder without complaint"
  );
});

test("settings come back with the standalone-first defaults", async () => {
  const settings = await send({ type: "settings" });
  assert.equal(settings.enabled, true);
  assert.equal(settings.useBackend, false);
  assert.equal(settings.captureOnSave, true);
});

test("a full capture → relate round trip produces a renderable card", async () => {
  await seedLibrary();

  const status = await send({ type: "status" });
  assert.equal(status.status.items, 16);
  assert.equal(status.status.ready, true, "16 items clears the min-library gate of 15");

  const result = await send({
    type: "relate",
    context: {
      source: "zhihu",
      source_id: "some-article",
      title: "BM25 和向量召回怎么融合才好",
      url: "https://www.zhihu.com/p/some-article",
    },
  });

  assert.equal(result.fired, true, `expected a hit, reason: ${result.reason}`);
  const [hit] = result.hits;

  // The card reads exactly these fields; a camelCase leak here renders blank.
  assert.ok(hit.item.id);
  assert.equal(typeof hit.item.media_kind, "string");
  assert.equal(typeof hit.item.source_id, "string");
  assert.equal(typeof hit.deep_link, "string");
  assert.ok(hit.deep_link.startsWith("https://"));
  assert.ok(Array.isArray(hit.chunks));
  assert.ok(hit.item.title.includes("混合检索"), `got ${hit.item.title}`);
});

test("the same page a second time is muted rather than firing twice", async () => {
  const context = {
    source: "zhihu",
    source_id: "repeat-article",
    title: "分布式共识 Raft 的 leader 选举",
    url: "https://www.zhihu.com/p/repeat-article",
  };
  const first = await send({ type: "relate", context });
  assert.equal(first.fired, true);

  await send({ type: "mute", key: "zhihu:repeat-article" });
  const second = await send({ type: "relate", context });
  assert.equal(second.fired, false);
  assert.match(second.reason, /muted/);
});

test("marking an item 学完了 stops it coming back", async () => {
  const context = {
    source: "zhihu",
    source_id: "rust-article",
    title: "Rust 借用检查器与可变引用",
    url: "https://www.zhihu.com/p/rust-article",
  };
  const before = await send({ type: "relate", context });
  assert.equal(before.fired, true);
  const itemId = before.hits[0].item.id;

  const marked = await send({ type: "mark", itemId, status: "digested" });
  assert.equal(marked.ok, true);

  // A fresh context id, so the session mute is not what is being measured.
  const after = await send({
    type: "relate",
    context: { ...context, source_id: "rust-article-2" },
  });
  assert.ok(
    !after.hits.some((h) => h.item.id === itemId),
    "a digested item must stop interrupting"
  );
});

test("a page saved under its hashed address is not raised on itself", async () => {
  // Saved before its site had a readable id (GitHub, Douyin, TikTok before
  // 0.4): the item carries the hashed address, the page now a readable id.
  const url = `https://www.zhihu.com/p/${encodeURIComponent("如何理解混合检索")}`;
  const saved = (await send({ type: "library" })).items.find((item) => item.url === url);
  assert.ok(saved, "seeded under its address");
  const context = {
    source: "zhihu",
    source_id: "a-readable-id",
    title: "如何理解混合检索",
    description: "向量检索擅长语义，BM25 擅长精确术语。用 RRF 融合起来可以同时拿到两边的好处。",
  };
  const elsewhere = await send({ type: "relate", context: { ...context, url: "https://example.com/hybrid" } });
  assert.ok(elsewhere.hits.some((hit) => hit.item.id === saved.id), "the save is related to another page");
  const here = await send({ type: "relate", context: { ...context, url } });
  assert.ok(!here.hits.some((hit) => hit.item.id === saved.id), "but never to itself");
});

test("an unrelated page stays silent", async () => {
  const result = await send({
    type: "relate",
    context: {
      source: "zhihu",
      source_id: "grinder",
      title: "best espresso grinder under 300 dollars",
      url: "https://www.zhihu.com/p/grinder",
    },
  });
  assert.equal(result.fired, false, `fired on: ${JSON.stringify(result.hits?.[0]?.item?.title)}`);
});

test("a card only brings back saves from the page's own platform; search still sees them all", async () => {
  const bili = await send({ type: "capture", payload: {
    url: "https://www.bilibili.com/video/BV1Raft00000", source: "bilibili", media_kind: "video",
    title: "分布式共识 Raft 动画讲解", text: "leader 选举和日志复制是 Raft 的两个核心机制。", origin: "save-click",
  } });
  assert.equal(bili.ok, true);
  const topic = { title: "分布式共识 Raft 的 leader 选举", description: "leader 选举和日志复制" };
  try {
    const onZhihu = await send({ type: "relate", context: {
      ...topic, source: "zhihu", source_id: "raft-q", url: "https://www.zhihu.com/p/raft-q" } });
    assert.equal(onZhihu.fired, true);
    assert.ok(onZhihu.hits.every((hit) => hit.item.source === "zhihu"), "no Bilibili save on a Zhihu page");
    const onBilibili = await send({ type: "relate", context: {
      ...topic, source: "bilibili", source_id: "BV1Page00000", url: "https://www.bilibili.com/video/BV1Page00000" } });
    assert.deepEqual(onBilibili.hits.map((hit) => hit.item.id), [bili.item.id], "and no Zhihu save on a Bilibili one");
    const found = await send({ type: "search", query: "分布式共识 Raft" });
    const sources = new Set(found.hits.map((hit) => hit.item.source));
    assert.ok(sources.has("zhihu") && sources.has("bilibili"), "searching on purpose covers every platform");
  } finally {
    await send({ type: "remove", itemId: bili.item.id });
  }
});

test("explicit search works regardless of the min-library gate", async () => {
  const result = await send({ type: "search", query: "GIN 索引 全文检索" });
  assert.equal(result.ok, true);
  assert.ok(result.hits.length > 0);
  assert.ok(result.hits[0].item.title.includes("PostgreSQL"));
});

test("a repository is matched on what it says it is, not on its README's sponsors", async () => {
  const added = await send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: "https://github.com/someone/leetcode-book", source: "github", media_kind: "post",
    title: "someone/leetcode-book: 剑指 Offer 与 LeetCode 题解，Python Java 解题代码",
  }] } });
  assert.equal(added.added, 1, JSON.stringify(added));
  const page = {
    source: "github", source_id: "other/leetcode", url: "https://github.com/other/leetcode", author: "other",
    title: "other/leetcode: LeetCode 题解，多种编程语言实现剑指 Offer",
    tags: ["leetcode", "java"],
    // Words the library knows, from other saves: noise the matching can count.
    description: "赞助商提供稳定的虚拟 IP、消息队列的投递保证和向量检索服务。安装：Docker 镜像分层，"
      + "Kubernetes 集群，PostgreSQL 索引，缓存策略，客户端和服务端协商密钥，提交历史，编译器，线程执行字节码。",
  };
  try {
    const buried = await send({ type: "relate", context: page });
    const plain = await send({ type: "relate", context: { ...page, title_alone: true } });
    assert.equal(plain.fired, true);
    assert.equal(plain.hits[0].item.id, "github:someone/leetcode-book");
    assert.ok(!buried.fired || buried.hits[0].confidence < plain.hits[0].confidence, "the README only got in the way");
  } finally {
    await send({ type: "remove", itemId: "github:someone/leetcode-book" });
  }
});

test("a search nothing answers for sure offers the closest saves, marked as such", async () => {
  const sure = await send({ type: "search", query: "GIN 索引 全文检索" });
  assert.equal(sure.loose, false, "a confident answer is not marked");
  const near = await send({ type: "search", query: "PostgreSQL 主从复制延迟怎么排查" });
  assert.equal(near.loose, true);
  assert.ok(near.hits[0].item.title.includes("PostgreSQL"), JSON.stringify(near.hits.map((hit) => hit.item.title)));
  assert.ok(near.hits.length <= 5, "a few, not a list of everything");
  const none = await send({ type: "search", query: "zzqx 完全无关的火星土豆" });
  assert.deepEqual([none.hits.length, none.loose], [0, false], "noise stays out");
});

test("disabling the extension silences it without erroring", async () => {
  await chrome.storage.sync.set({ enabled: false });
  const result = await send({
    type: "relate",
    context: { source: "web", source_id: "anything", title: "分布式共识 Raft" },
  });
  assert.equal(result.fired, false);
  assert.match(result.reason, /disabled/);
  await chrome.storage.sync.set({ enabled: true });
});

test("a per-site switch silences just that site", async () => {
  await chrome.storage.sync.set({ sites: { zhihu: false } });
  const result = await send({
    type: "relate",
    context: { source: "zhihu", source_id: "x1", title: "分布式共识 Raft" },
  });
  assert.equal(result.fired, false);
  assert.match(result.reason, /zhihu/);
  await chrome.storage.sync.set({ sites: { zhihu: true } });
});

test("an unknown message is refused rather than hanging the channel", async () => {
  const result = await send({ type: "no-such-thing" });
  assert.equal(result.ok, false);
  assert.match(result.error, /unknown message/);
});

test("the missing encoder never surfaces as a failure", async () => {
  // Everything above ran with no offscreen document available, which is the
  // fresh-install state. If that leaked out as an error the whole suite would
  // have failed — assert it explicitly so the guarantee is stated, not implied.
  const status = await send({ type: "status" });
  assert.equal(status.ok, true);
  assert.equal(status.status.model, null);
  assert.ok(status.status.items > 0, "and the library still works");
  void storage;
});

test("real page contexts without source_id have independent cooldowns", async () => {
  const context = { source: "zhihu", source_id: "", title: "Kubernetes 网络模型 pod IP service" };
  const first = await send({ type: "relate", context: { ...context, url: "https://www.zhihu.com/p/1001" } });
  const second = await send({ type: "relate", context: { ...context, url: "https://www.zhihu.com/p/1002" } });
  assert.equal(first.fired, true);
  assert.equal(second.fired, true, "another page must not inherit the first page's cooldown");
  assert.notEqual(first.contextKey, second.contextKey);
});

test("a recipe context excludes the saved page itself", async () => {
  await send({ type: "capture", payload: { url: "https://www.zhihu.com/answer/102",
    title: "Kubernetes 网络模型", text: "每个 pod 在集群里都有自己的 IP 地址，service 提供稳定的虚拟 IP。" } });
  const result = await send({ type: "relate", context: {
    source: "zhihu", source_id: "", url: "https://www.zhihu.com/answer/102?utm_source=feed",
    title: "Kubernetes 网络模型", description: "每个 pod 在集群里都有自己的 IP 地址，service 提供稳定的虚拟 IP。",
  } });
  assert.ok(!(result.hits || []).some((hit) => hit.item.id === "zhihu:102"));
});

test("batch capture counts invalid rows and skips URL variants without erasing body", async () => {
  await send({ type: "capture", payload: {
    url: "https://www.zhihu.com/answer/990", title: "完整正文", text: "BM25 与向量融合的完整正文。",
  } });
  const result = await send({ type: "captureBatch", payload: { items: [
    { url: "https://www.zhihu.com/answer/990?utm_source=feed", title: "扫描标题" },
    { title: "缺少链接" },
  ] } });
  assert.equal(result.skipped, 1);
  assert.equal(result.added, 0);
  assert.equal(result.failed, 1);
  const library = await send({ type: "library" });
  assert.equal(library.items.find((item) => item.id === "zhihu:990").title, "完整正文");
});

test("stored backend address is honoured on the first request and search includes remote saves", async () => {
  const original = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return { ok: true, json: async () => url.endsWith("/healthz") ? { ok: true } : {
      hits: [{ item: { id: "youtube:remoteonly1", source: "youtube", source_id: "remoteonly1",
        title: "Remote nebula", url: "https://www.youtube.com/watch?v=remoteonly1" }, chunks: [], confidence: 0.9 }],
    } };
  };
  try {
    await chrome.storage.sync.set({ useBackend: true, serverUrl: "http://127.0.0.1:9876" });
    const result = await send({ type: "search", query: "nebula" });
    assert.ok(result.hits.some((hit) => hit.item.id === "youtube:remoteonly1"));
    assert.ok(urls.length > 0 && urls.every((url) => url.startsWith("http://127.0.0.1:9876/")));
  } finally {
    globalThis.fetch = original;
    await chrome.storage.sync.set({ useBackend: false });
  }
});

test("a probing status sees a backend started since the last check", async () => {
  // The settings page polls with probe:true while the user goes off to start
  // the local service; the 30-second health cache must not hide it coming up.
  const original = globalThis.fetch;
  let up = false;
  globalThis.fetch = async () => {
    if (!up) throw new TypeError("Failed to fetch");
    return { ok: true, json: async () => ({ ok: true }) };
  };
  try {
    await chrome.storage.sync.set({ useBackend: true, serverUrl: "http://127.0.0.1:9877" });
    const down = await send({ type: "status", probe: true });
    assert.equal(down.status.backend, false);
    up = true;
    const cached = await send({ type: "status" });
    assert.equal(cached.status.backend, false, "an ordinary status keeps the cached answer");
    const probed = await send({ type: "status", probe: true });
    assert.equal(probed.status.backend, true);
  } finally {
    globalThis.fetch = original;
    await chrome.storage.sync.set({ useBackend: false });
  }
});

test("disabling the model during warmup cannot be undone by its stale completion", async () => {
  const originalSend = chrome.runtime.sendMessage;
  const originalContexts = chrome.runtime.getContexts;
  const originalCreate = chrome.alarms.create;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200 }); // this build has the model
  let finish, started;
  const waiting = new Promise((resolve) => { started = resolve; });
  const alarms = [];
  chrome.runtime.getContexts = async () => [{ contextType: "OFFSCREEN_DOCUMENT" }];
  chrome.alarms.create = (name) => alarms.push(name);
  chrome.runtime.sendMessage = (message, callback) => {
    if (message.target === "offscreen" && message.type === "warmup") {
      finish = () => callback({ ok: true, status: { state: "ready" } });
      started();
    } else originalSend(message, callback);
  };
  try {
    await chrome.storage.sync.set({ useModel: false });
    await chrome.storage.sync.set({ useModel: true });
    await waiting;
    await chrome.storage.sync.set({ useModel: false });
    // Switching off schedules its own conversion back to hashing; what must
    // not happen is the stale warmup promoting the model afterwards.
    alarms.length = 0;
    finish();
    await new Promise((resolve) => setImmediate(resolve));
    const result = await send({ type: "status" });
    assert.equal(result.status.model, null);
    assert.ok(!alarms.includes("chekhovsgun-reembed"));
  } finally {
    globalThis.fetch = originalFetch;
    // A real worker never sees its package lose the model; the next tests do.
    (await import("../engine/embed-proxy.js")).ModelEmbedder._installed = null;
    chrome.runtime.sendMessage = originalSend;
    chrome.runtime.getContexts = originalContexts;
    chrome.alarms.create = originalCreate;
  }
});

test("a content script cannot read out or delete the library", async () => {
  for (const type of ["library", "export", "remove", "import", "status", "search", "unmuteAll"]) {
    const result = await sendFrom(CONTENT_SCRIPT, { type, itemId: "zhihu:x", query: "x" });
    assert.equal(result.ok, false, `${type} must be refused from a web page`);
  }
  const settings = await sendFrom(CONTENT_SCRIPT, { type: "settings" });
  assert.equal(settings.enabled, true, "the card's own messages still work");
});

test("never again for this page survives a browser restart", async () => {
  const context = { source: "zhihu", source_id: "forever-article", title: "分布式共识 Raft 的 leader 选举" };
  assert.equal((await send({ type: "relate", context })).fired, true);
  await sendFrom(CONTENT_SCRIPT, { type: "mute", key: "zhihu:forever-article" });
  storage.session = {}; // what a restart does to session storage
  const again = await send({ type: "relate", context });
  assert.equal(again.fired, false);
  assert.match(again.reason, /muted/);
  assert.ok(storage.local.mutedPages["zhihu:forever-article"], "kept in local storage");
});

test("不相关 hides that save on that page only", async () => {
  const context = { source: "zhihu", source_id: "dismiss-article", title: "Docker 镜像分层与合并指令减小体积" };
  const first = await send({ type: "relate", context });
  assert.equal(first.fired, true);
  const itemId = first.hits[0].item.id;
  await sendFrom(CONTENT_SCRIPT, { type: "dismiss", key: "zhihu:dismiss-article", itemId });
  storage.session = {};
  const again = await send({ type: "relate", context });
  assert.ok(!again.hits?.some((h) => h.item.id === itemId), "the dismissed save stays away here");
  const elsewhere = await send({
    type: "relate",
    context: { ...context, source_id: "another-docker-article" },
  });
  assert.ok(elsewhere.hits.some((h) => h.item.id === itemId), "but still fires on other pages");
});

test("re-saving a page reports an update, not a second save", async () => {
  const payload = {
    url: "https://www.zhihu.com/p/resave-me",
    source: "zhihu",
    media_kind: "post",
    title: "重复收藏的帖子",
    text: "第一次收藏时的正文。",
    origin: "toolbar",
  };
  assert.equal((await send({ type: "capture", payload })).state, "saved");
  const second = await send({ type: "capture", payload });
  assert.equal(second.state, "updated");
  assert.equal(second.added, 0);
});

test("a page cannot overwrite another saved item by naming its id", async () => {
  const victim = await send({
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/victim-1", source: "zhihu", title: "原来的标题", text: "原来的正文。", origin: "toolbar" },
  });
  const id = victim.item.id;
  const forged = await sendFrom(CONTENT_SCRIPT, {
    type: "capture",
    payload: { id, sourceId: "victim-1", url: "https://www.zhihu.com/p/forged-1", title: "pwned", text: "junk", origin: "toolbar" },
  });
  assert.equal(forged.ok, true);
  assert.notEqual(forged.item.id, id, "identity comes from the URL, not the payload");
  const { items } = await send({ type: "library" });
  assert.equal(items.find((item) => item.id === id).title, "原来的标题");

  const elsewhere = await sendFrom(CONTENT_SCRIPT, {
    type: "capture",
    payload: { url: "https://www.youtube.com/watch?v=forged", title: "pwned", origin: "toolbar" },
  });
  assert.equal(elsewhere.ok, false, "a zhihu page cannot save a YouTube address");
});

test("a page can mark an item 学完了 and nothing else", async () => {
  const saved = await send({
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/mark-only", source: "zhihu", title: "标记测试", text: "正文。", origin: "toolbar" },
  });
  const muted = await sendFrom(CONTENT_SCRIPT, { type: "mark", itemId: saved.item.id, status: "muted" });
  assert.equal(muted.ok, false);
  const digested = await sendFrom(CONTENT_SCRIPT, { type: "mark", itemId: saved.item.id, status: "digested" });
  assert.equal(digested.ok, true);
});

test("what was deleted or finished here does not come back from the local service", async () => {
  const deleted = await send({
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/gone-1", source: "zhihu", title: "删掉的", text: "正文。", origin: "toolbar" },
  });
  const finished = await send({
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/done-1", source: "zhihu", title: "学完的", text: "正文。", origin: "toolbar" },
  });
  const original = globalThis.fetch;
  const calls = [];
  const asked = [];
  const remoteHit = (id) => ({
    item: { id, source: "zhihu", source_id: id.split(":")[1], title: id, url: `https://www.zhihu.com/p/${id}` },
    chunks: [], confidence: 0.9,
  });
  globalThis.fetch = async (url, options = {}) => {
    calls.push(`${options.method || "GET"} ${url}`);
    if (url.endsWith("/api/relate")) asked.push(JSON.parse(options.body));
    return { ok: true, json: async () => url.endsWith("/healthz") ? { ok: true } : {
      hits: [remoteHit(deleted.item.id), remoteHit(finished.item.id), remoteHit("zhihu:only-remote"),
        { item: { id: "youtube:elsewhere1", source: "youtube", source_id: "elsewhere1", title: "另一个平台的",
          url: "https://www.youtube.com/watch?v=elsewhere1" }, chunks: [], confidence: 0.9 },
        { item: { id: "web:0123456789abcdef", source: "web", source_id: "0123456789abcdef", title: "0.4 之前收的知乎",
          url: "https://www.zhihu.com/p/legacy-1" }, chunks: [], confidence: 0.9 }],
    } };
  };
  try {
    await chrome.storage.sync.set({ useBackend: true, serverUrl: "http://127.0.0.1:9878" });
    await send({ type: "remove", itemId: deleted.item.id });
    await send({ type: "mark", itemId: finished.item.id, status: "digested" });
    const result = await send({
      type: "relate",
      context: { url: "https://www.zhihu.com/p/remote-check", source: "zhihu", title: "随便一个页面" },
    });
    // Where only the title counts (a GitHub repository), the backend is not given the README either.
    await send({ type: "relate", context: { url: "https://github.com/a/b", source: "github", title: "a/b: 工具", description: "赞助商", title_alone: true } });
    assert.deepEqual(asked.map((context) => context.description || ""), ["", ""]);
    assert.equal(asked[1].title, "a/b: 工具");
    const ids = result.hits.map((hit) => hit.item.id);
    assert.ok(ids.includes("zhihu:only-remote"), "the backend's own saves still show");
    assert.ok(!ids.includes("youtube:elsewhere1"), "but only from this page's platform");
    assert.ok(ids.includes("web:0123456789abcdef"), "a save filed under web counts by its address");
    assert.ok(!ids.includes(deleted.item.id), "deleted here stays deleted");
    assert.ok(!ids.includes(finished.item.id), "学完了 here stays quiet");
    const found = (await send({ type: "search", query: "随便搜点什么" })).hits.map((hit) => hit.item.id);
    assert.ok(found.includes("zhihu:only-remote") && !found.includes(deleted.item.id), "nor does a search bring it back");
    assert.ok(found.includes(finished.item.id), "学完了 only stops reminders: it can still be found");
    assert.ok(calls.some((call) => call.startsWith("DELETE ") && call.includes(encodeURIComponent(deleted.item.id))),
      "the delete is forwarded too");
    // Collected again by a folder scan: it is a save like any other, the backend's passages included.
    await send({ type: "captureBatch", payload: { origin: "scan", items: [
      { url: "https://www.zhihu.com/p/gone-1", source: "zhihu", title: "删掉的" },
    ] } });
    const back = await send({ type: "search", query: "随便搜点什么" });
    assert.ok(back.hits.some((hit) => hit.item.id === deleted.item.id), "taken back in, it is found again");
  } finally {
    globalThis.fetch = original;
    await chrome.storage.sync.set({ useBackend: false });
  }
});

test("an automatic save on a switched-off site is skipped", async () => {
  const settings = await send({ type: "settings" });
  await chrome.storage.sync.set({ sites: { ...settings.sites, zhihu: false } });
  const result = await sendFrom(CONTENT_SCRIPT, {
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/site-off", source: "zhihu", title: "t", text: "正文", origin: "save-click" },
  });
  assert.equal(result.state, "skipped");
  await chrome.storage.sync.set({ sites: { ...settings.sites, zhihu: true } });
});

test("export → import round-trips the library, status included", async () => {
  const exported = await send({ type: "export" });
  assert.equal(exported.ok, true);
  const { data } = exported;
  assert.equal(data.format, "chekhovsgun-library");
  assert.ok(data.items.length >= 16);
  assert.ok(data.items.every((row) => Array.isArray(row.chunks) && row.chunks.length));
  assert.ok(!JSON.stringify(data).includes("\"vector\""), "vectors stay behind");

  const target = data.items.find((row) => row.status === "digested") || data.items[0];
  await send({ type: "remove", itemId: target.id });
  const result = await send({ type: "import", data });
  assert.equal(result.ok, true);
  assert.equal(result.added, 1);
  assert.equal(result.failed, 0);

  const library = await send({ type: "library" });
  const back = library.items.find((item) => item.id === target.id);
  assert.ok(back, "the removed item is back");
  assert.equal(back.status, target.status);
  const { chunks } = await send({ type: "passages", itemId: target.id });
  assert.equal(chunks.length, target.chunks.length);

  assert.equal((await send({ type: "import", data: { items: [] } })).ok, false, "foreign files are refused");
});

test("status explains a lite install instead of reporting an error", async () => {
  const { status } = await send({ type: "status" });
  assert.equal(status.modelInstalled, false);
  assert.equal(status.model, null);
  assert.equal(typeof status.mutedPages, "number");
});

test("one re-embed alarm keeps converting past a single batch", async () => {
  // A library left behind by an encoder switch, larger than one batch of 64.
  // At one batch a minute a few thousand chunks took the better part of an
  // hour to convert; one alarm should work through as much as its time allows.
  for (let i = 0; i < 70; i += 1) {
    await send({
      type: "capture",
      payload: {
        url: `https://www.zhihu.com/p/reembed-${i}`,
        source: "zhihu",
        media_kind: "post",
        title: `重建索引测试 ${i}`,
        text: `第 ${i} 条用来测试重建索引的正文。`,
        tags: [],
        origin: "toolbar",
      },
    });
  }
  const { IdbStore } = await import("../platform/idb.js");
  const side = new IdbStore(globalThis.indexedDB);
  const all = await side.chunksNeedingEmbedding("no-such-encoder", 10_000);
  assert.ok(all.length > 64, `needs more than one batch of chunks, has ${all.length}`);
  await side.putVectors(all.map((c) => ({ id: c.id, vector: new Float32Array(4).fill(0.5) })), "old-encoder:4");
  const { status } = await send({ type: "status" });
  assert.equal((await side.chunksNeedingEmbedding(status.embedder, 10_000)).length, all.length);

  await fireAlarm("chekhovsgun-reembed");

  assert.equal((await side.chunksNeedingEmbedding(status.embedder, 10_000)).length, 0,
    "every stale chunk is converted by the one alarm");
});

test("the re-embed alarm leaves the encoder to an import that is still running", async () => {
  const { IdbStore } = await import("../platform/idb.js");
  const side = new IdbStore(globalThis.indexedDB);
  const all = await side.chunksNeedingEmbedding("no-such-encoder", 10_000);
  await side.putVectors(all.map((c) => ({ id: c.id, vector: new Float32Array(4).fill(0.5) })), "old-encoder:4");
  const row = { url: "https://www.zhihu.com/p/still-importing", title: "导入还在继续" };
  assert.equal((await send({ type: "captureBatch", payload: { items: [row], origin: "scan" } })).added, 1);
  const { status } = await send({ type: "status" });
  const left = async () => (await side.chunksNeedingEmbedding(status.embedder, 10_000)).length;

  await fireAlarm("chekhovsgun-reembed", 2_000);
  assert.equal(await left(), all.length, "someone is watching that import");
  await fireAlarm("chekhovsgun-reembed", 20_000);
  assert.equal(await left(), 0);
});

test("re-embed failures are counted across worker restarts", async () => {
  // The alarm fires once a minute and an idle worker is stopped after about
  // thirty seconds, so a count kept in a variable is back at zero on nearly
  // every alarm and a library whose store keeps failing is retried forever.
  const { LocalEngine } = await import("../engine/local.js");
  const original = LocalEngine.prototype.reembedBatch;
  const originalClear = chrome.alarms.clear;
  const cleared = [];
  LocalEngine.prototype.reembedBatch = async () => {
    throw new Error("store unavailable");
  };
  chrome.alarms.clear = (name) => cleared.push(name);
  const useModel = storage.sync.useModel;
  storage.sync.useModel = false; // a hashing library: the model branch would stop the alarm on its own
  try {
    storage.session.reembedFailures = 4; // four alarms, each in a worker since stopped
    await fireAlarm("chekhovsgun-reembed");
    assert.deepEqual(cleared, ["chekhovsgun-reembed"], "the fifth failure in a row stops the alarm");
  } finally {
    LocalEngine.prototype.reembedBatch = original;
    chrome.alarms.clear = originalClear;
    storage.sync.useModel = useModel;
    delete storage.session.reembedFailures;
  }
});

test("automatic save still works when only the reminder card is switched off", async () => {
  const before = await send({ type: "settings" });
  await chrome.storage.sync.set({ enabled: false, captureOnSave: true });
  try {
    const result = await sendFrom(CONTENT_SCRIPT, {
      type: "capture",
      payload: { url: "https://www.zhihu.com/p/reminders-off", source: "zhihu", title: "t", text: "正文内容", origin: "save-click" },
    });
    assert.notEqual(result.state, "skipped", "captureOnSave alone controls collection");
    const relate = await sendFrom(CONTENT_SCRIPT, { type: "relate", context: { url: "https://www.zhihu.com/p/x", source: "zhihu", title: "q" } });
    assert.equal(relate.fired, false, "the card itself stays off");
  } finally {
    await chrome.storage.sync.set({ enabled: before.enabled, captureOnSave: before.captureOnSave });
  }
});

test("export and import move through bounded pages, not one huge message", async () => {
  const { ids } = await send({ type: "exportIds" });
  assert.ok(ids.length >= 16);
  const first = await send({ type: "exportPage", ids: ids.slice(0, 5) });
  assert.equal(first.ok, true);
  assert.equal(first.rows.length, 5);
  assert.ok(first.rows.every((row) => Array.isArray(row.chunks) && row.chunks.length));
  // A save made while the export runs moves the list along; the pages do not follow it.
  await send({ type: "capture", payload: { url: "https://www.zhihu.com/p/991199", source: "zhihu", title: "导出时收的", text: "正文内容" } });
  const rest = await send({ type: "exportPage", ids: [...ids.slice(5), "zhihu:gone"] });
  assert.deepEqual([...first.rows, ...rest.rows].map((row) => row.id), ids);
  await send({ type: "remove", itemId: "zhihu:991199" });

  const rows = [...first.rows, ...rest.rows];
  const target = rows[0];
  await send({ type: "remove", itemId: target.id });
  // resume: items already complete are skipped, the missing one comes back
  const result = await send({ type: "importBatch", rows, resume: true });
  assert.equal(result.ok, true);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, rows.length - 1);
  assert.equal(result.failed, 0);
  assert.equal((await send({ type: "library" })).items.length, ids.length);
});

// ---- card cooldown: spent when a card is actually shown, with a rate limit

const cardContext = (id, title) => ({ source: "zhihu", source_id: id, title, url: `https://www.zhihu.com/p/${id}` });

test("relate alone does not spend the cooldown; the content script's 'shown' does", async () => {
  storage.session = {};
  const context = cardContext("cd-a", "分布式共识 Raft 的 leader 选举");
  const first = await send({ type: "relate", context });
  assert.equal(first.fired, true);
  assert.equal((await send({ type: "relate", context })).fired, true, "a card nobody saw costs nothing");
  const ids = first.hits.map((hit) => hit.item.id);
  await sendFrom(CONTENT_SCRIPT, { type: "shown", key: first.contextKey, itemIds: ids });
  const again = await send({ type: "relate", context });
  assert.equal(again.fired, false);
  assert.match(again.reason, /shown recently/);
});

test("one card per few minutes across pages, and a shown item is not raised again", async () => {
  storage.session = {};
  const first = await send({ type: "relate", context: cardContext("cd-b", "Docker 镜像分层与合并指令减小体积") });
  assert.equal(first.fired, true);
  const ids = first.hits.map((hit) => hit.item.id);
  await sendFrom(CONTENT_SCRIPT, { type: "shown", key: first.contextKey, itemIds: ids });

  const other = cardContext("cd-c", "Docker 镜像分层与合并指令减小体积 第二篇");
  const blocked = await send({ type: "relate", context: other });
  assert.equal(blocked.fired, false);
  assert.match(blocked.reason, /another card/);

  // past the global gap, the same saves still sit out their own cooldown
  storage.session.lastCardAt = Date.now() - 6 * 60 * 1000;
  const later = await send({ type: "relate", context: other });
  const laterIds = (later.hits || []).map((hit) => hit.item.id);
  assert.ok(ids.every((id) => !laterIds.includes(id)), "an item shown minutes ago is not repeated");
});

test("a site's own search page brings back what was saved there, minutes after another card too", async () => {
  storage.session = { lastCardAt: Date.now() };
  const search = (query, source = "zhihu") => sendFrom(CONTENT_SCRIPT, {
    type: "relate", context: { source, query, url: "https://www.zhihu.com/search?q=x" },
  });
  const first = await search(" Kubernetes  网络模型 ");
  assert.equal(first.fired, true, first.reason);
  assert.equal(first.contextKey, "search:zhihu:kubernetes 网络模型");
  assert.match(first.hits[0].item.title, /Kubernetes/);
  assert.equal(first.explain, undefined);
  await sendFrom(CONTENT_SCRIPT, { type: "shown", key: first.contextKey, itemIds: first.hits.map((hit) => hit.item.id) });
  assert.match((await search("kubernetes 网络模型")).reason, /shown recently/, "the same search again is quiet");
  assert.equal((await search("空气炸锅鸡翅")).fired, false);
  await chrome.storage.sync.set({ sites: { zhihu: false } });
  try {
    storage.session = {};
    assert.match((await search("Kubernetes 网络模型")).reason, /disabled/);
  } finally {
    await chrome.storage.sync.set({ sites: {} });
  }
});

test("the old save turned up is the same until it is gone past or learned, and a web page cannot ask for it", async () => {
  // Older than anything else in this library, so only these two and what other tests imported can come up.
  const rows = [1, 2].map((n) => ({ source: "zhihu", url: `https://zhuanlan.zhihu.com/p/77000${n}`, title: `旧的 ${n}`, saved_at: 1500000000 + n * 86400, chunks: [] }));
  assert.equal((await send({ type: "importBatch", rows })).added, 2);
  const first = (await send({ type: "revisit" })).item;
  assert.equal((await send({ type: "revisit" })).item.id, first.id);
  const second = (await send({ type: "revisit", past: first.id })).item;
  assert.notEqual(second.id, first.id);
  assert.equal((await send({ type: "revisit" })).item.id, second.id, "and stays gone past");
  await send({ type: "mark", itemId: second.id, status: "digested" });
  const third = (await send({ type: "revisit" })).item;
  assert.notEqual(third.id, second.id, "learned: not turned up again");
  assert.equal(third.status, "active");
  assert.equal((await sendFrom(CONTENT_SCRIPT, { type: "revisit" })).ok, false);
  assert.equal((await send({ type: "revisit" })).another, true, "there is something to change to");
  await send({ type: "mark", itemId: second.id, status: "active" });
  delete storage.local.revisit;
});

test("a cooldown set to 0 in settings also lifts the gap between pages", async () => {
  // 0 means "remind me every time"; a hidden 5-minute gap would quietly overrule it.
  storage.session = {};
  await chrome.storage.sync.set({ cooldownMinutes: 0 });
  try {
    const first = await send({ type: "relate", context: cardContext("cd-d", "Raft 日志复制与提交索引") });
    assert.equal(first.fired, true);
    await sendFrom(CONTENT_SCRIPT, { type: "shown", key: first.contextKey, itemIds: [] });
    const next = await send({ type: "relate", context: cardContext("cd-e", "Raft 日志复制与提交索引 第二篇") });
    assert.equal(next.fired, true, next.reason);
  } finally {
    await chrome.storage.sync.set({ cooldownMinutes: 45 });
  }
});

test("a capture says how far the library is from the reminder threshold", async () => {
  const result = await send({
    type: "capture",
    payload: { url: "https://www.zhihu.com/p/count-me", source: "zhihu", title: "计数", text: "正文内容足够长的一段话", origin: "toolbar" },
  });
  assert.equal(result.ok, true);
  assert.equal(typeof result.itemCount, "number");
  assert.equal(result.minLibraryItems, 15);
});

test("the toolbar refuses a page with neither title nor text instead of saving a blank item", async () => {
  const result = await send({ type: "capture", payload: {
    url: "https://files.example.org/scan-0001", title: "", text: "", excerpt: "", origin: "toolbar",
  } });
  assert.equal(result.ok, false);
  assert.match(result.error, /标题|正文/);
  assert.equal((await send({ type: "has", url: "https://files.example.org/scan-0001" })).saved, false);
});

// ---- the optional AI explanation: opt-in, one streamed call decides and explains,
// and any failure before the decision falls back to plain retrieval

const LLM = { explain: true, provider: "openai", baseUrl: "https://llm.example.com/v1", model: "m", apiKey: "sk-secret" };
const encoder = new TextEncoder();

/** An OpenAI-compatible streamed reply, cut into a few pieces. */
function sse(text, { error = false } = {}) {
  const parts = text.match(/[\s\S]{1,6}/g) || [];
  const events = parts.map((content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
  events.push(error
    ? `data: ${JSON.stringify({ type: "error", error: { type: "overloaded_error" } })}\n\n`
    : "data: [DONE]\n\n");
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        let i = 0;
        return { read: async () => (i < events.length ? { value: encoder.encode(events[i++]), done: false } : { done: true }) };
      },
    },
  };
}

/**
 * Run `body` with the explanation on and a scripted LLM (and, optionally, a
 * scripted Bilibili); `body` gets the list of LLM calls made.
 */
async function withLlm(reply, body, { site = null, permitted = true } = {}) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://llm.example.com")) {
      calls.push({ url, init, user: JSON.parse(init.body).messages.at(-1).content });
      return reply(calls.length);
    }
    if (site) {
      const answer = await site(String(url), init);
      if (answer) return answer;
    }
    return realFetch(url, init);
  };
  const before = chrome.permissions;
  chrome.permissions = { contains: async () => permitted };
  storage.local.llmReview = LLM;
  storage.session = {};
  try {
    await body(calls);
  } finally {
    globalThis.fetch = realFetch;
    chrome.permissions = before;
    delete storage.local.llmReview;
  }
}

const ON_TOPIC = "BM25 和向量召回怎么融合才好";

/** Open the card's port for a page and wait for the stream to end. */
async function explanationOf(key, { retry = false } = {}) {
  const port = connect("explain", CONTENT_SCRIPT);
  port.send({ key, retry });
  return port.finished();
}

test("AI explanation: the decision picks the card's saves, and the explanation streams to the card", async () => {
  await withLlm(() => sse("相关：1；可讲：1\n混合检索把 BM25 和向量召回用 RRF 融合。"), async (calls) => {
    const result = await send({ type: "relate", context: cardContext("ex-a", ON_TOPIC) });
    assert.equal(result.fired, true);
    assert.equal(result.hits.length, 1, "only what the AI called related");
    assert.deepEqual(result.explain, { state: "stream" });
    const end = await explanationOf(result.contextKey);
    assert.deepEqual(end, { type: "done", text: "混合检索把 BM25 和向量召回用 RRF 融合。" });
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0].user, /example\.com|zhihu\.com/, "no URLs leave the browser");
    assert.match(calls[0].user, /<saved>[\s\S]*\[1\]/);
    assert.equal(JSON.parse(calls[0].init.body).stream, true);
  });
});

test("AI explanation: nothing related means no card; related but nothing to learn means no explanation", async () => {
  await withLlm(() => sse("相关：无"), async () => {
    const result = await send({ type: "relate", context: cardContext("ex-b", ON_TOPIC) });
    assert.equal(result.fired, false, "the AI said none of them is the same subject");
  });
  await withLlm(() => sse("相关：1；可讲：无"), async () => {
    const result = await send({ type: "relate", context: cardContext("ex-c", ON_TOPIC) });
    assert.equal(result.fired, true);
    assert.equal(result.explain, undefined, "a song or a sketch is still shown, just not explained");
  });
});

test("AI explanation: a failure before deciding shows the plain result and says why", async () => {
  const cases = [
    [() => ({ ok: false, status: 401 }), "HTTP_401"],
    [() => { throw new TypeError("Failed to fetch"); }, "NETWORK"],
    [() => sse(""), "EMPTY"],
  ];
  for (const [i, [reply, code]] of cases.entries()) {
    await withLlm(reply, async () => {
      const result = await send({ type: "relate", context: cardContext(`ex-f${i}`, ON_TOPIC) });
      assert.equal(result.fired, true, "plain retrieval still answers");
      assert.deepEqual(result.explain, { state: "error", code });
    });
  }
  await withLlm(() => sse("这条收藏讲的是混合检索。"), async () => {
    const result = await send({ type: "relate", context: cardContext("ex-f9", ON_TOPIC) });
    assert.equal(result.fired, true, "a reply without the decision line keeps the plain result");
    assert.equal((await explanationOf(result.contextKey)).text, "这条收藏讲的是混合检索。");
  });
});

test("AI explanation: the decision and the text are kept per page, so a reload costs nothing", async () => {
  const context = cardContext("ex-d", ON_TOPIC);
  await withLlm(() => sse("相关：1；可讲：1\n讲过一次的内容。"), async (calls) => {
    const first = await send({ type: "relate", context });
    await explanationOf(first.contextKey);
    // A new save clears the in-memory cache; the stored decision must still hold.
    await send({ type: "capture", payload: {
      url: "https://www.zhihu.com/p/ex-cache", source: "zhihu", title: "无关的新收藏",
      text: "完全不相关的一段正文内容", origin: "toolbar",
    } });
    const again = await send({ type: "relate", context });
    assert.deepEqual(again.explain, { state: "stream" });
    assert.equal((await explanationOf(again.contextKey)).text, "讲过一次的内容。");
    assert.equal(calls.length, 1, "the same page does not call the LLM twice");
  });
});

test("AI explanation: a stream that breaks keeps what was said, and 再试一次 asks again", async () => {
  await withLlm((n) => (n === 1 ? sse("相关：1；可讲：1\n说到一半", { error: true }) : sse("相关：1；可讲：1\n完整的讲解。")), async (calls) => {
    const result = await send({ type: "relate", context: cardContext("ex-e", ON_TOPIC) });
    const broken = await explanationOf(result.contextKey);
    assert.deepEqual(broken, { type: "error", code: "FAILED", text: "说到一半" });
    const retried = await explanationOf(result.contextKey, { retry: true });
    assert.deepEqual(retried, { type: "done", text: "完整的讲解。" });
    assert.equal(calls.length, 2);
  });
});

test("AI explanation: a retry after a failed decision explains only a save the card shows", async () => {
  const replies = [
    () => ({ ok: false, status: 500 }),
    () => sse("相关：1,2；可讲：2\n讲的是卡片上没有的那条。"),
    () => sse("相关：1；可讲：1\n讲卡片上的那条。"),
  ];
  await chrome.storage.sync.set({ maxItems: 1 });
  try {
    await withLlm((n) => replies[n - 1](), async (calls) => {
      const result = await send({ type: "relate", context: cardContext("ex-r", ON_TOPIC) });
      assert.deepEqual(result.explain, { state: "error", code: "HTTP_500" }, "the card shows the plain result");
      assert.equal(result.hits.length, 1);
      assert.match(calls[0].user, /\[2\]/, "the AI saw more candidates than the card shows");
      const shownAt = calls[0].user.match(/\[(\d)\][^\n]*/g).findIndex((line) => line.includes(result.hits[0].item.title)) + 1;
      assert.equal(shownAt, 1);

      // The retried call picks a save that is not on the card: say nothing.
      assert.deepEqual(await explanationOf(result.contextKey, { retry: true }), { type: "done", text: "" });
      assert.match(calls[1].user, /卡片上显示的是第 1 条，只讲这几条里的。$/);
      // One the card shows is explained.
      assert.deepEqual(await explanationOf(result.contextKey, { retry: true }), { type: "done", text: "讲卡片上的那条。" });
    });
  } finally {
    await chrome.storage.sync.set({ maxItems: 3 });
  }
});

test("AI explanation: a call replaced by a retry hands its other cards to the new one", async () => {
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const slow = {
    ok: true, status: 200,
    body: { getReader() {
      let i = 0;
      const head = `data: ${JSON.stringify({ choices: [{ delta: { content: "相关：1；可讲：1\n先说" } }] })}\n\n`;
      return { read: async () => {
        if (i++ === 0) return { value: encoder.encode(head), done: false };
        await held;
        return { done: true };
      } };
    } },
  };
  await withLlm((n) => (n === 1 ? slow : sse("相关：1；可讲：1\n重新讲的。")), async () => {
    const result = await send({ type: "relate", context: cardContext("ex-t", ON_TOPIC) });
    const otherTab = connect("explain", CONTENT_SCRIPT);
    otherTab.send({ key: result.contextKey });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(await explanationOf(result.contextKey, { retry: true }), { type: "done", text: "重新讲的。" });
    assert.deepEqual(await otherTab.finished(), { type: "done", text: "重新讲的。" }, "not told the old call timed out");
    release();
  });
});

test("AI explanation: switching it off mid-stream says so, not that the AI timed out", async () => {
  let release;
  let held;
  const hanging = () => ({
    ok: true, status: 200,
    body: { getReader() {
      let i = 0;
      const head = `data: ${JSON.stringify({ choices: [{ delta: { content: "相关：1；可讲：1\n讲到" } }] })}\n\n`;
      return { read: async () => {
        if (i++ === 0) return { value: encoder.encode(head), done: false };
        await held;
        throw Object.assign(new Error("aborted"), { name: "AbortError" });
      } };
    } },
  });
  for (const [change, code] of [[{ ...LLM, explain: false }, "OFF"], [{ ...LLM, model: "other" }, "SETTINGS"]]) {
    held = new Promise((resolve) => { release = resolve; });
    await withLlm(hanging, async () => {
      const result = await send({ type: "relate", context: cardContext(`ex-o${code}`, ON_TOPIC) });
      const port = connect("explain", CONTENT_SCRIPT);
      port.send({ key: result.contextKey });
      await new Promise((resolve) => setTimeout(resolve, 20));
      await chrome.storage.local.set({ llmReview: change });
      release();
      assert.equal((await port.finished()).code, code);
    });
  }
});

test("AI explanation: the page written last is never the one evicted", async () => {
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async () => {
    const result = await send({ type: "relate", context: cardContext("ex-k", ON_TOPIC) });
    await explanationOf(result.contextKey);
    // Make it the oldest of a full list, then write to it again (a retry).
    const { explanations } = await chrome.storage.session.get(["explanations"]);
    const full = { [result.contextKey]: explanations[result.contextKey] };
    for (let i = 0; i < 29; i += 1) full[`web:filler-${i}`] = { done: true, text: "" };
    await chrome.storage.session.set({ explanations: full });
    await explanationOf(result.contextKey, { retry: true });
    await send({ type: "relate", context: cardContext("ex-k2", ON_TOPIC) });
    await explanationOf("zhihu:ex-k2");
    const after = (await chrome.storage.session.get(["explanations"])).explanations;
    assert.ok(after[result.contextKey], "the page just written stays");
    assert.equal(after["web:filler-0"], undefined, "the oldest untouched page goes");
  });
});

test("AI explanation: a port from elsewhere, or for an unknown page, gets nothing", async () => {
  const stranger = connect("explain", { id: "another-extension" });
  stranger.send({ key: "web:anything" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(stranger.received, []);
  storage.session = {};
  assert.deepEqual(await explanationOf("web:never-shown"), { type: "error", code: "GONE" });
});

test("AI explanation: without host permission nothing is sent, and it is off by default", async () => {
  await withLlm(() => sse("相关：无"), async (calls) => {
    const result = await send({ type: "relate", context: cardContext("ex-g", ON_TOPIC) });
    assert.equal(result.fired, true);
    assert.equal(result.explain, undefined);
    assert.equal(calls.length, 0, "no host permission, no call");
  }, { permitted: false });
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (...args) => { called = true; return realFetch(...args); };
  try {
    const result = await send({ type: "relate", context: cardContext("ex-h", ON_TOPIC) });
    assert.equal(result.fired, true);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("AI explanation: a title-only Bilibili save is filled in from Bilibili once, for the explanation only", async () => {
  const bvid = "BV1Ex4y1Q7Zz";
  const scanned = await send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: `https://www.bilibili.com/video/${bvid}`, source: "bilibili", title: "注意力机制 Transformer 讲解",
  }] } });
  assert.equal(scanned.ok, true);
  const bilibili = [];
  const site = async (url, init) => {
    if (!/bilibili\.com|hdslb\.com/.test(url)) return null;
    bilibili.push([new URL(url).pathname, init && init.credentials]);
    const json = (data) => ({ ok: true, status: 200, json: async () => data });
    if (url.includes("/x/web-interface/view")) {
      return json({ code: 0, data: { aid: 1, cid: 2, title: "注意力机制 Transformer 讲解", desc: "自注意力的直观解释", duration: 600, owner: { name: "UP" } } });
    }
    if (url.includes("/x/player/wbi/v2")) {
      return json({ code: 0, data: { subtitle: { subtitles: [{ lan: "ai-zh", ai_status: 2, subtitle_url: "//aisubtitle.hdslb.com/s.json?k=1" }] } } });
    }
    return json({ body: [{ from: 95, to: 99, content: "注意力权重由查询和键的点积算出来" }] });
  };
  const context = { source: "bilibili", source_id: "BV1Ab411c7Za", title: "Transformer 注意力机制到底在算什么", url: "https://www.bilibili.com/video/BV1Ab411c7Za" };
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    const result = await send({ type: "relate", context });
    assert.equal(result.fired, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].user, /@1:35 （字幕）注意力权重由查询和键的点积算出来/, "the subtitle reached the explanation");
    // A scanned save has no author; without one the AI guessed "same creator"
    // from a shared title prefix.
    assert.match(calls[0].user, /作者：UP/, "the uploader found while filling in is named");
    assert.deepEqual(bilibili.map(([, credentials]) => credentials), ["include", "include", "omit"]);
    const { said, chunks } = await keptOf(`bilibili:${bvid}`);
    assert.ok(JSON.stringify(said.passages).includes("点积"), "kept beside the library");
    assert.equal(said.author, "UP");
    assert.ok(!JSON.stringify(chunks).includes("点积"), "but not indexed: retrieval is unchanged");
  }, { site });
  bilibili.length = 0;
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    await send({ type: "relate", context: { ...context, source_id: "BV1Ab411c7Zb", url: "https://www.bilibili.com/video/BV1Ab411c7Zb" } });
    assert.deepEqual(bilibili, [], "filled in once, never asked again");
    assert.match(calls[0].user, /作者：UP/, "and the kept author is used again");
  }, { site });
  await send({ type: "remove", itemId: `bilibili:${bvid}` });
  assert.equal((await keptOf(`bilibili:${bvid}`)).said, undefined, "deleting the save deletes what was kept for it");
});

test("the second to jump to: found behind the card from the video's own subtitles, asked for once, not indexed", async () => {
  const bvid = "BV1Ex4y1Q8Zz";
  const asked = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const address = new URL(String(url));
    asked.push(address.pathname);
    const json = (data) => ({ ok: true, status: 200, json: async () => data });
    if (address.pathname.endsWith("/view")) return json({ code: 0, data: { aid: 1, cid: 2, title: "t", desc: "-", duration: 900, owner: { name: "UP" } } });
    if (address.pathname.endsWith("/v2")) return json({ code: 0, data: { subtitle: { subtitles: [{ lan: "ai-zh", ai_status: 2, subtitle_url: "//aisubtitle.hdslb.com/s.json" }] } } });
    if (address.hostname.endsWith("hdslb.com")) {
      return json({ body: [[0, "大家好今天讲注意力机制先说它解决什么问题"], [100, "每个词都有查询向量键向量和值向量"], [200, "点积为什么要除以根号维度一高点积就变大"], [300, "多个头各看各的最后拼起来"]]
        .map(([from, content]) => ({ from, to: from + 90, content })) });
    }
    return { ok: false, status: 404 };
  };
  try {
    await send({ type: "captureBatch", payload: { origin: "scan", items: [
      { url: `https://www.bilibili.com/video/${bvid}`, source: "bilibili", title: "注意力机制讲解" },
      { url: "https://www.zhihu.com/question/1/answer/2", source: "zhihu", title: "注意力机制" },
    ] } });
    await send({ type: "capture", payload: { url: "https://www.youtube.com/watch?v=dQw4w9WgXc1", source: "youtube", media_kind: "video",
      title: "Attention explained", text: "", excerpt: "Attention\n0:00 Intro\n1:23 Query and key vectors\n5:10 Why divide by the square root" } });
    const ids = [`bilibili:${bvid}`, "youtube:dQw4w9WgXc1", "zhihu:1-2"];
    const ask = (title) => sendFrom(CONTENT_SCRIPT, { type: "moments", itemIds: ids, context: { title } });
    const { moments } = await ask("点积为什么要除以根号 d");
    assert.equal(moments[ids[0]].start, 200);
    assert.equal(moments[ids[0]].deep_link, `https://www.bilibili.com/video/${bvid}?t=200`);
    assert.match(moments[ids[0]].text, /除以根号/);
    assert.equal(moments[ids[1]], undefined, "nothing in it about this: 打开 stays");
    assert.equal(moments[ids[2]], undefined, "an answer has a passage, not a second");
    assert.ok(!asked.includes("/watch"), "its description was kept with the save: YouTube is not asked");
    const english = await ask("Query and key vectors in attention");
    assert.equal(english.moments[ids[1]].start, 83);
    assert.equal(english.moments[ids[1]].deep_link, "https://www.youtube.com/watch?v=dQw4w9WgXc1&t=83s");
    assert.equal(asked.filter((path) => path.endsWith("/view")).length, 1, "once per save");
    assert.ok(!JSON.stringify((await keptOf(ids[0])).chunks).includes("除以根号"), "kept beside the library, not in its index");
    assert.ok(JSON.stringify(await send({ type: "passages", itemId: ids[0] })).includes("除以根号"), "and shown with what was saved");
  } finally {
    globalThis.fetch = realFetch;
    for (const itemId of [`bilibili:${bvid}`, "youtube:dQw4w9WgXc1", "zhihu:1-2"]) await send({ type: "remove", itemId });
  }
});

test("AI explanation: it speaks the language of the interface, and follows when that changes", async () => {
  const context = cardContext("ex-lang", ON_TOPIC);
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    await send({ type: "relate", context });
    assert.doesNotMatch(calls[0].user, /in English/);
    await chrome.storage.sync.set({ language: "en" });
    await send({ type: "relate", context });
    assert.equal(calls.length, 2, "the Chinese one is not shown again under an English card");
    assert.match(calls[1].user, /in English/);
  });
  await chrome.storage.sync.set({ language: "auto" });
});

test("AI explanation: a site that says it is too busy is left alone for a while", async () => {
  const bvid = "BV1Ex4y1Q7Zy";
  await send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: `https://www.bilibili.com/video/${bvid}`, source: "bilibili", title: "注意力机制 Transformer 讲解",
  }] } });
  let asked = 0;
  const site = async (url) => {
    if (!url.includes("bilibili.com")) return null;
    asked += 1;
    return { ok: false, status: 412 };
  };
  const page = (id) => ({ source: "bilibili", source_id: id, title: "Transformer 注意力机制到底在算什么", url: `https://www.bilibili.com/video/${id}` });
  const realNow = Date.now;
  try {
    await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async () => {
      for (const id of ["BV1Ab411c7Ya", "BV1Ab411c7Yb", "BV1Ab411c7Yc"]) await send({ type: "relate", context: page(id) });
      assert.equal(asked, 1, "one refusal is enough: asking on every page keeps the block going");
      Date.now = () => realNow() + 16 * 60 * 1000;
      await send({ type: "relate", context: page("BV1Ab411c7Yd") });
      assert.equal(asked, 2, "and it is asked again later: the save is not written off");
    }, { site });
  } finally {
    Date.now = realNow;
    await send({ type: "remove", itemId: `bilibili:${bvid}` });
  }
});

test("AI explanation: a title-only YouTube save brings its description, without the links in it", async () => {
  const videoId = "aircAruvnKk";
  await send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: `https://www.youtube.com/watch?v=${videoId}&list=WL`, source: "youtube", title: "注意力机制 Transformer 讲解",
  }] } });
  const youtube = [];
  const site = async (url, init) => {
    if (!url.startsWith("https://www.youtube.com/")) return null;
    youtube.push([url, init && init.credentials]);
    const state = { videoDetails: { videoId, title: "注意力机制 Transformer 讲解", author: "频道主", lengthSeconds: "600",
      shortDescription: "自注意力的直观解释：查询和键的点积。\n赞助：https://www.patreon.com/example" } };
    return { ok: true, status: 200, text: async () => `<script>var ytInitialPlayerResponse = ${JSON.stringify(state)};</script>` };
  };
  const context = { source: "youtube", source_id: "dQw4w9WgXcQ", title: "Transformer 注意力机制到底在算什么", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    const result = await send({ type: "relate", context });
    assert.equal(result.fired, true);
    assert.deepEqual(youtube, [[`https://www.youtube.com/watch?v=${videoId}`, "include"]]);
    assert.match(calls[0].user, /（简介）自注意力的直观解释：查询和键的点积。/, "the description reached the explanation");
    assert.match(calls[0].user, /作者：频道主/);
    assert.ok(!calls[0].user.includes("patreon"), "links written into a description are not sent");
  }, { site });
  await send({ type: "remove", itemId: `youtube:${videoId}` });
  assert.equal((await keptOf(`youtube:${videoId}`)).said, undefined);
});

test("AI explanation: a starred repository brings its README; a busy API is asked again next time", async () => {
  await send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: "https://github.com/acme/attention-kit", title: "acme/attention-kit: 注意力机制 Transformer 讲解",
  }] } });
  let status = 403;
  const api = [];
  const site = async (url, init) => {
    if (!url.startsWith("https://api.github.com/")) return null;
    api.push([url, init && init.credentials]);
    return { ok: status === 200, status, text: async () => "# attention-kit\n\n自注意力的直观实现：查询和键的点积，再做 softmax。" };
  };
  const context = { source: "github", title: "Transformer 注意力机制到底在算什么", url: "https://github.com/other/transformer-notes" };
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    assert.equal((await send({ type: "relate", context })).fired, true);
    assert.equal(api.length, 1);
    assert.ok(!calls[0].user.includes("softmax"), "rate-limited: explained from the title");
  }, { site });
  status = 200;
  await withLlm(() => sse("相关：1；可讲：1\n讲解。"), async (calls) => {
    await send({ type: "relate", context: { ...context, url: "https://github.com/other/transformer-notes-2" } });
    assert.deepEqual(api.at(-1), ["https://api.github.com/repos/acme/attention-kit/readme", "omit"], "asked again, without cookies");
    assert.match(calls[0].user, /（正文）[^\n]*查询和键的点积，再做 softmax/, "the README reached the explanation");
    assert.match(calls[0].user, /作者：acme/);
  }, { site });
  await send({ type: "remove", itemId: "github:acme/attention-kit" });
});

test("AI explanation: 0.4's separate review switch is retired on update, and its host given back", async () => {
  const removed = [];
  const before = chrome.permissions;
  chrome.permissions = { contains: async () => true, remove: async ({ origins }) => { removed.push(...origins); return true; } };
  storage.local.llmReview = { enabled: true, provider: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", apiKey: "k" };
  try {
    await install({ reason: "update" });
    assert.equal(storage.local.llmReview.enabled, false);
    assert.equal(storage.local.llmReview.apiKey, "k", "the provider settings are kept");
    assert.deepEqual(removed, ["https://api.deepseek.com/*"]);
  } finally {
    chrome.permissions = before;
    delete storage.local.llmReview;
  }
});

test("the first-run import is remembered for the tab it opened, and spent once", async () => {
  const created = [];
  const sent = [];
  let asked = null;
  chrome.tabs = {
    async create(options) { created.push(options); return { id: 7 }; },
    async update(id, options) {
      // The page loads the moment the tab is sent on: its first ask must already be pending.
      asked = await sendFrom(CONTENT_SCRIPT, { type: "importIntent", recipe: "zhihu" });
      sent.push([id, options.url]);
    },
  };
  try {
    const refused = await sendFrom(CONTENT_SCRIPT, { type: "importStart", recipe: "zhihu", url: "https://www.zhihu.com/collections/mine" });
    assert.equal(refused.ok, false, "only the extension's own pages open import tabs");
    const bad = await send({ type: "importStart", recipe: "zhihu", url: "javascript:alert(1)" });
    assert.equal(bad.ok, false);
    assert.equal(created.length, 0);

    const started = await send({ type: "importStart", recipe: "zhihu", url: "https://www.zhihu.com/collections/mine" });
    assert.equal(started.ok, true);
    assert.equal(created[0].url, "about:blank", "opened blank, so the intent is written before the page can ask");
    assert.deepEqual(sent, [[7, "https://www.zhihu.com/collections/mine"]]);
    assert.equal(asked.pending, true);

    const other = await sendFrom({ ...CONTENT_SCRIPT, tab: { id: 8 } }, { type: "importIntent", recipe: "zhihu" });
    assert.equal(other.pending, false, "another tab was not opened for it");
    assert.equal((await sendFrom(CONTENT_SCRIPT, { type: "importIntent", recipe: "zhihu" })).pending, true);
    assert.equal((await sendFrom(CONTENT_SCRIPT, { type: "importIntent", recipe: "zhihu" })).pending, true,
      "asking again (a redirect, a step closer) keeps it");
    await sendFrom(CONTENT_SCRIPT, { type: "importIntent", recipe: "zhihu", done: true });
    assert.equal((await sendFrom(CONTENT_SCRIPT, { type: "importIntent", recipe: "zhihu" })).pending, false,
      "once the scan has started, the same tab coming back is not an import");

    // Two imports started together both survive: the writes are not interleaved.
    let next = 20;
    chrome.tabs = { async create() { return { id: next++ }; }, async update() {} };
    await Promise.all([
      send({ type: "importStart", recipe: "zhihu", url: "https://www.zhihu.com/collections/mine" }),
      send({ type: "importStart", recipe: "github", url: "https://github.com/stars" }),
    ]);
    const ask = (id, recipe) => sendFrom({ ...CONTENT_SCRIPT, tab: { id } }, { type: "importIntent", recipe });
    assert.deepEqual([(await ask(20, "zhihu")).pending, (await ask(21, "github")).pending], [true, true]);
    assert.equal((await ask(20, "bilibili")).pending, false, "the tab went on to another site");
    assert.equal((await ask(20, "zhihu")).pending, false, "and that ended the import");
  } finally {
    delete chrome.tabs;
  }
});

test("a scan batch says how far the library is from the reminder threshold", async () => {
  const result = await sendFrom(CONTENT_SCRIPT, {
    type: "captureBatch",
    payload: { items: [{ url: "https://www.zhihu.com/question/1/answer/998877", title: "进度测试" }], origin: "scan" },
  });
  assert.equal(result.ok, true);
  assert.equal(typeof result.itemCount, "number");
  assert.equal(result.minLibraryItems, 15);
});

test("content scripts on domain aliases can save their platform's canonical domain", async () => {
  const twitterSender = { id: "test-extension", url: "https://twitter.com/someone/status/1234567890", tab: { id: 31 } };
  const xSave = await sendFrom(twitterSender, {
    type: "capture",
    payload: {
      url: "https://x.com/someone/status/1234567890",
      title: "Twitter bookmark saved as x.com",
      text: "A thread about hybrid retrieval.",
      origin: "save-click",
    },
  });
  assert.equal(xSave.ok, true);
  assert.equal(xSave.item.source, "x");

  const rednoteSender = { id: "test-extension", url: "https://www.rednote.com/explore/65a1b2c3d4e5f6a7b8c9d0e1", tab: { id: 32 } };
  const xhsSave = await sendFrom(rednoteSender, {
    type: "capture",
    payload: {
      url: "https://www.xiaohongshu.com/explore/65a1b2c3d4e5f6a7b8c9d0e1",
      title: "RedNote alias note",
      text: "手冲咖啡笔记正文。",
      origin: "save-click",
    },
  });
  assert.equal(xhsSave.ok, true);
  assert.equal(xhsSave.item.source, "xiaohongshu");
});

test("the page offered to try really brings the promised save, whatever cooldown is running", async () => {
  const add = (n, title, author, day) => send({ type: "captureBatch", payload: { origin: "scan", items: [{
    url: `https://www.bilibili.com/video/BV1demo0000${n}`, title, author, saved_at: day }] } });
  try {
    await add(1, "显微镜下的水熊虫为什么冻不死", "甲", 1600000000);
    await add(2, "水熊虫冻不死的秘密，显微镜实拍", "乙", 1700000000);
    const found = await send({ type: "demoFind", source: "bilibili" });
    assert.deepEqual([found.page, found.brings, found.savedAt], ["水熊虫冻不死的秘密，显微镜实拍", "显微镜下的水熊虫为什么冻不死", 1600000000]);
    const told = await sendFrom(CONTENT_SCRIPT, { type: "demoFind", source: "bilibili" });
    assert.deepEqual(told, { ok: true, found: true }, "a site is not told your titles");

    const context = { source: "bilibili", source_id: "BV1demo00002", url: "https://www.bilibili.com/video/BV1demo00002", title: "页面上写的是另一回事" };
    storage.session.lastCardAt = Date.now();
    storage.session.shownItems = { "bilibili:BV1demo00001": Date.now() };
    assert.equal((await send({ type: "relate", context })).fired, false, "browsing there is not the demo");
    const opened = [];
    globalThis.chrome.tabs = { create: async ({ url }) => opened.push(url) };
    assert.equal((await send({ type: "demoOpen" })).ok, true);
    assert.deepEqual(opened, [context.url]);
    const card = await send({ type: "relate", context });
    assert.deepEqual(card.hits.map((hit) => hit.item.id), ["bilibili:BV1demo00001"]);
  } finally {
    delete globalThis.chrome.tabs;
    delete storage.session.lastCardAt;
    delete storage.session.shownItems;
    for (const n of [1, 2]) await send({ type: "remove", itemId: `bilibili:BV1demo0000${n}` });
  }
});

test("a list fills in what an earlier scan took as a title, and says when it was saved", async () => {
  const url = "https://www.bilibili.com/video/BV1fill00001";
  const id = "bilibili:BV1fill00001";
  const page = { id: "test-extension", tab: { id: 3 }, url: "https://space.bilibili.com/7/favlist" };
  const batch = (row) => sendFrom(page, { type: "captureBatch", payload: { origin: "scan", items: [{ url, title: "只有标题的收藏", ...row }] } });
  const stored = async () => (await send({ type: "library" })).items.find((item) => item.id === id);
  try {
    assert.equal((await batch({})).added, 1);
    const scanned = await stored();
    assert.equal(scanned.imported, true, "the list did not say when: the day is the import's");
    assert.equal((await batch({})).skipped, 1);

    const day = 1600000000;
    const filled = await batch({ author: "某人", excerpt: "简介里讲了三件事", saved_at: day });
    assert.deepEqual([filled.added, filled.updated, filled.skipped], [0, 1, 0]);
    const item = await stored();
    assert.deepEqual([item.savedAt, item.imported, item.author, item.description], [day, false, "某人", "简介里讲了三件事"]);
    assert.equal((await batch({ author: "某人", excerpt: "简介里讲了三件事", saved_at: day })).skipped, 1, "nothing new the next time");

    // A page's word on the day is only taken when it can be true.
    await batch({ author: "某人", excerpt: "简介里讲了三件事", saved_at: Date.now() / 1000 + 1e6 });
    assert.equal((await stored()).savedAt, day);
  } finally {
    await send({ type: "remove", itemId: id });
  }
});

test("content-script captureBatch enforces batch cap and same-platform URL checks", async () => {
  const tooMany = Array.from({ length: 201 }, (_, i) => ({
    url: `https://www.zhihu.com/p/${50000 + i}`, title: `Item ${i}`,
  }));
  const rejected = await sendFrom(CONTENT_SCRIPT, {
    type: "captureBatch",
    payload: { items: tooMany, origin: "scan" },
  });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /200/);

  const mixed = await sendFrom(CONTENT_SCRIPT, {
    type: "captureBatch",
    payload: {
      origin: "scan",
      items: [
        { url: "https://zhuanlan.zhihu.com/p/776655", title: "同站点子域" },
        { url: "https://www.youtube.com/watch?v=evilBatchId1", title: "跨站注入" },
      ],
    },
  });
  assert.equal(mixed.ok, true);
  assert.equal(mixed.added, 1);
  assert.equal(mixed.failed, 1);
  const { items } = await send({ type: "library" });
  assert.ok(items.some((item) => item.id === "zhihu:776655"));
  assert.ok(!items.some((item) => item.id === "youtube:evilBatchId1"));
});

// ------------------------------------------------------- what is said in them

/** Bilibili, as far as its subtitles go: `lines` by BV number, [] for a video without any. */
function bilibiliSaying(lines, { pubdate = 1, answer = null } = {}) {
  const asked = [];
  const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });
  let bvid = "";
  const fetchImpl = async (url) => {
    const address = new URL(String(url));
    if (!/bilibili\.com|hdslb\.com/.test(address.hostname)) return json({}, 404);
    if (address.hostname.startsWith("api.")) bvid = address.searchParams.get("bvid");
    if (address.pathname.endsWith("/view")) asked.push(bvid);
    const special = answer?.(address, bvid);
    if (special) return json(special.body || {}, special.status);
    if (address.pathname.endsWith("/view")) return lines[bvid] ? json({ code: 0, data: { aid: 1, cid: 2, title: "t", desc: "-", pubdate, owner: { name: "UP" } } }) : json({ code: -404 });
    if (address.pathname.endsWith("/v2")) return json({ code: 0, data: { subtitle: { subtitles: lines[bvid].length ? [{ lan: "ai-zh", ai_status: 2, subtitle_url: `//aisubtitle.hdslb.com/${bvid}.json` }] : [] } } });
    const name = address.pathname.slice(1, -5);
    return json({ body: lines[name].map(([from, content]) => ({ from, to: from + 4, content })) });
  };
  return { asked, fetchImpl };
}

async function withSite(site, run) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = site.fetchImpl;
  try { await run(site.asked); } finally { globalThis.fetch = realFetch; storage.session.enrichBusy = {}; }
}
const removeVideos = async (...ids) => { for (const id of ids) await send({ type: "remove", itemId: `bilibili:${id}` }); };
const scanVideos = (...rows) => send({ type: "captureBatch", payload: { origin: "scan", items: rows.map(([bvid, title, saved_at]) =>
  ({ url: `https://www.bilibili.com/video/${bvid}`, source: "bilibili", title, saved_at })) } });

const CAMPER = [[3, "大家好今天聊聊我的床车"], [40, "先说电路"], [44, "逆变器一定要装在电瓶旁边"], [48, "线短了损耗才小"], [300, "最后是驻车空调怎么选"]];

test("subtitles: asked for one by one, then searched, and the link goes to the line", async () => {
  const [spoken, silent, gone] = ["BV1Ex4y1S1Aa", "BV1Ex4y1S1Ab", "BV1Ex4y1S1Ac"];
  await withSite(bilibiliSaying({ [spoken]: CAMPER, [silent]: [] }), async (asked) => {
    await scanVideos([spoken, "床车改装记录第三期", 100], [silent, "车里听的纯音乐", 300], [gone, "这条后来被删了", 200]);
    const before = await send({ type: "search", query: "逆变器 电瓶", limit: 30 });
    assert.ok(before.loose || !before.hits.some((hit) => hit.item.id === `bilibili:${spoken}`), "not findable yet");
    const { ids } = await send({ type: "saidLeft" });
    const mine = ids.filter((id) => id.includes("BV1Ex4y1S1"));
    assert.deepEqual(mine, [silent, gone, spoken].map((id) => `bilibili:${id}`), "newest save first");
    assert.deepEqual(asked, [], "importing a list asks about none of them");
    const said = [];
    for (const itemId of mine) said.push((await send({ type: "saidAsk", itemId })).said);
    assert.deepEqual(said, [false, false, true]);
    assert.deepEqual((await send({ type: "saidLeft" })).ids.filter((id) => mine.includes(id)), [], "without subtitles, or gone: not asked about again");

    const { hits, loose } = await send({ type: "search", query: "逆变器 电瓶", limit: 30 });
    assert.equal(loose, false);
    assert.equal(hits[0].item.id, `bilibili:${spoken}`);
    assert.equal(hits[0].deep_link, `https://www.bilibili.com/video/${spoken}?t=43`, "a breath before the line, not the start of the passage");
    assert.equal(hits[0].chunks[0].kind, "transcript");
    const titled = (await send({ type: "search", query: "床车", limit: 30 })).hits.find((hit) => hit.item.id === `bilibili:${spoken}`);
    assert.equal(titled.chunks[0].kind, "transcript", "found by its title as well: still shows where it is said");

    const { chunks, askable } = await send({ type: "passages", itemId: `bilibili:${spoken}` });
    assert.ok(JSON.stringify(chunks).includes("逆变器") && !askable);
    assert.ok(!JSON.stringify((await keptOf(`bilibili:${spoken}`)).chunks).includes("逆变器"), "the reminders' index has none of it");
  });
  await removeVideos(spoken, silent, gone);
  assert.ok(!(await send({ type: "search", query: "逆变器 电瓶", limit: 30 })).hits.some((hit) => hit.item.id === `bilibili:${spoken}`));
});

test("subtitles: a save brings its own; a video out today is asked about again tomorrow", async () => {
  const [spoken, fresh] = ["BV1Ex4y1S2Aa", "BV1Ex4y1S2Ab"];
  const settled = async (ready) => { for (let i = 0; i < 100 && !(await ready()); i += 1) await new Promise((resolve) => setTimeout(resolve, 5)); };
  const save = (bvid) => send({ type: "capture", payload: { origin: "save-click", url: `https://www.bilibili.com/video/${bvid}`, source: "bilibili", media_kind: "video", title: "改装", text: "" } });
  const realNow = Date.now;
  try {
    await withSite(bilibiliSaying({ [spoken]: CAMPER, [fresh]: [] }, { pubdate: realNow() / 1000 - 3600 }), async () => {
      await save(spoken);
      await settled(async () => (await keptOf(`bilibili:${spoken}`)).said);
      assert.ok((await keptOf(`bilibili:${spoken}`)).said.passages.length);
      await save(fresh);
      await settled(async () => (await keptOf(`bilibili:${fresh}`)).said);
      const left = async () => (await send({ type: "saidLeft" })).ids.filter((id) => id.includes("BV1Ex4y1S2"));
      assert.deepEqual(await left(), []);
      Date.now = () => realNow() + 25 * 60 * 60 * 1000;
      assert.deepEqual(await left(), [`bilibili:${fresh}`]);
    });
  } finally {
    Date.now = realNow;
    await removeVideos(spoken, fresh);
  }
});

test("subtitles: signed out, turned away or cut off is said, and nothing is written off", async () => {
  const bvid = "BV1Ex4y1S3Aa";
  await scanVideos([bvid, "床车改装"]);
  const stop = async (answer) => {
    let result;
    await withSite(bilibiliSaying({ [bvid]: CAMPER }, { answer }), async () => { result = await send({ type: "saidAsk", itemId: `bilibili:${bvid}` }); });
    assert.equal((await keptOf(`bilibili:${bvid}`)).said, undefined);
    return result.stop;
  };
  assert.equal(await stop((url) => url.pathname.endsWith("/v2") && { body: { code: 0, data: { need_login_subtitle: true, subtitle: { subtitles: [] } } } }), "login");
  assert.equal(await stop((url) => url.pathname.endsWith("/v2") && { status: 412 }), "busy");
  assert.equal(await stop((url) => url.pathname.endsWith("/view") && { status: 412 }), "busy");
  assert.equal(await stop(() => { throw new TypeError("Failed to fetch"); }), "cut off");
  for (const type of ["saidLeft", "saidAsk"]) {
    assert.equal((await sendFrom(CONTENT_SCRIPT, { type, itemId: `bilibili:${bvid}` })).ok, false, "a web page cannot ask");
  }
  await removeVideos(bvid);
});

test("subtitles: what 0.11 had fetched moves over; a row that may have been turned away does not", async () => {
  const [spoken, unsure] = ["BV1Ex4y1S4Aa", "BV1Ex4y1S4Ab"];
  await scanVideos([spoken, "床车改装"], [unsure, "另一条"]);
  storage.local[`filled:bilibili:${spoken}`] = { at: 1, author: "UP", passages: [{ kind: "transcript", text: "逆变器一定要装在电瓶旁边", start: 44 }] };
  storage.local[`filled:bilibili:${unsure}`] = { at: 1, passages: [{ kind: "description", text: "简介", start: 0 }] };
  await install({ reason: "update" });
  assert.deepEqual(Object.keys(storage.local).filter((key) => key.startsWith("filled:")), []);
  assert.equal((await keptOf(`bilibili:${spoken}`)).said.author, "UP");
  assert.deepEqual((await send({ type: "saidLeft" })).ids.filter((id) => id.includes("S4A")), [`bilibili:${unsure}`]);
  assert.match((await send({ type: "search", query: "逆变器 电瓶", limit: 30 })).hits[0].deep_link, /t=43$/);
  await removeVideos(spoken, unsure);
});
