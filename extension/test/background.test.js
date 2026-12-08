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
import { IDBFactory } from "fake-indexeddb";

function installChromeStub() {
  const messageListeners = [];
  const changeListeners = [];
  const alarmListeners = [];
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
      onInstalled: { addListener: () => {} },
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
  return {
    storage,
    fireAlarm: (name) => Promise.all(alarmListeners.map((fn) => fn({ name }))),
    send: (message) =>
      new Promise((resolve) => globalThis.chrome.runtime.sendMessage(message, resolve)),
    sendFrom: (sender, message) =>
      new Promise((resolve) => {
        globalThis.__nextSender = sender;
        globalThis.chrome.runtime.sendMessage(message, resolve);
      }),
  };
}

const { storage, send, sendFrom, fireAlarm } = installChromeStub();
const CONTENT_SCRIPT = { id: "test-extension", url: "https://www.zhihu.com/question/1", tab: { id: 7 } };
// Imported after the stub exists: the worker touches `chrome` while loading.
await import("../background.js");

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
      source: "web",
      source_id: "some-article",
      title: "BM25 和向量召回怎么融合才好",
      url: "https://example.com/article",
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
    source: "web",
    source_id: "repeat-article",
    title: "分布式共识 Raft 的 leader 选举",
    url: "https://example.com/raft",
  };
  const first = await send({ type: "relate", context });
  assert.equal(first.fired, true);

  await send({ type: "mute", key: "web:repeat-article" });
  const second = await send({ type: "relate", context });
  assert.equal(second.fired, false);
  assert.match(second.reason, /muted/);
});

test("marking an item 学完了 stops it coming back", async () => {
  const context = {
    source: "web",
    source_id: "rust-article",
    title: "Rust 借用检查器与可变引用",
    url: "https://example.com/rust",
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
      source: "web",
      source_id: "grinder",
      title: "best espresso grinder under 300 dollars",
      url: "https://example.com/grinder",
    },
  });
  assert.equal(result.fired, false, `fired on: ${JSON.stringify(result.hits?.[0]?.item?.title)}`);
});

test("explicit search works regardless of the min-library gate", async () => {
  const result = await send({ type: "search", query: "GIN 索引 全文检索" });
  assert.equal(result.ok, true);
  assert.ok(result.hits.length > 0);
  assert.ok(result.hits[0].item.title.includes("PostgreSQL"));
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
  const context = { source: "web", source_id: "", title: "Kubernetes 网络模型 pod IP service" };
  const first = await send({ type: "relate", context: { ...context, url: "https://example.com/page-a" } });
  const second = await send({ type: "relate", context: { ...context, url: "https://example.com/page-b" } });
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
  const context = { source: "web", source_id: "forever-article", title: "分布式共识 Raft 的 leader 选举" };
  assert.equal((await send({ type: "relate", context })).fired, true);
  await sendFrom(CONTENT_SCRIPT, { type: "mute", key: "web:forever-article" });
  storage.session = {}; // what a restart does to session storage
  const again = await send({ type: "relate", context });
  assert.equal(again.fired, false);
  assert.match(again.reason, /muted/);
  assert.ok(storage.local.mutedPages["web:forever-article"], "kept in local storage");
});

test("不相关 hides that save on that page only", async () => {
  const context = { source: "web", source_id: "dismiss-article", title: "Docker 镜像分层与合并指令减小体积" };
  const first = await send({ type: "relate", context });
  assert.equal(first.fired, true);
  const itemId = first.hits[0].item.id;
  await sendFrom(CONTENT_SCRIPT, { type: "dismiss", key: "web:dismiss-article", itemId });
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
  const remoteHit = (id) => ({
    item: { id, source: "zhihu", source_id: id.split(":")[1], title: id, url: `https://www.zhihu.com/p/${id}` },
    chunks: [], confidence: 0.9,
  });
  globalThis.fetch = async (url, options = {}) => {
    calls.push(`${options.method || "GET"} ${url}`);
    return { ok: true, json: async () => url.endsWith("/healthz") ? { ok: true } : {
      hits: [remoteHit(deleted.item.id), remoteHit(finished.item.id), remoteHit("zhihu:only-remote")],
    } };
  };
  try {
    await chrome.storage.sync.set({ useBackend: true, serverUrl: "http://127.0.0.1:9878" });
    await send({ type: "remove", itemId: deleted.item.id });
    await send({ type: "mark", itemId: finished.item.id, status: "digested" });
    const result = await send({
      type: "relate",
      context: { url: "https://example.com/remote-check", title: "随便一个页面" },
    });
    const ids = result.hits.map((hit) => hit.item.id);
    assert.ok(ids.includes("zhihu:only-remote"), "the backend's own saves still show");
    assert.ok(!ids.includes(deleted.item.id), "deleted here stays deleted");
    assert.ok(!ids.includes(finished.item.id), "学完了 here stays quiet");
    assert.ok(calls.some((call) => call.startsWith("DELETE ") && call.includes(encodeURIComponent(deleted.item.id))),
      "the delete is forwarded too");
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
  const first = await send({ type: "exportPage", offset: 0, limit: 5 });
  assert.equal(first.ok, true);
  assert.equal(first.rows.length, 5);
  assert.ok(first.total >= 16);
  assert.ok(first.rows.every((row) => Array.isArray(row.chunks) && row.chunks.length));
  const rest = await send({ type: "exportPage", offset: 5, limit: 1000 });
  assert.equal(5 + rest.rows.length, first.total);

  const rows = [...first.rows, ...rest.rows];
  const target = rows[0];
  await send({ type: "remove", itemId: target.id });
  // resume: items already complete are skipped, the missing one comes back
  const result = await send({ type: "importBatch", rows, resume: true });
  assert.equal(result.ok, true);
  assert.equal(result.added, 1);
  assert.equal(result.skipped, rows.length - 1);
  assert.equal(result.failed, 0);
  assert.equal((await send({ type: "library" })).items.length, first.total);
});

// ---- card cooldown: spent when a card is actually shown, with a rate limit

const cardContext = (id, title) => ({ source: "web", source_id: id, title, url: `https://example.com/${id}` });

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

// ---- the optional AI review: opt-in, falls back to plain retrieval on any failure

const LLM = { enabled: true, provider: "openai", baseUrl: "https://llm.example.com/v1", model: "m", apiKey: "sk-secret" };

/** Run `body` with the review on and a scripted LLM; `body` gets the list of calls made. */
async function withLlm(reply, body) {
  const realFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://llm.example.com")) return realFetch(url, init);
    calls.push({ url, init });
    return reply(calls.length);
  };
  const before = chrome.permissions;
  chrome.permissions = { contains: async () => true };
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
const answer = (text) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: text } }] }) });

test("AI review: a rejected candidate is dropped, an accepted one carries its reason", async () => {
  await withLlm(() => answer('{"matches":[{"id":1,"reason":"都在讲混合检索"}]}'), async (calls) => {
    const result = await send({ type: "relate", context: cardContext("llm-a", "BM25 和向量召回怎么融合才好") });
    assert.equal(result.fired, true);
    assert.equal(result.hits[0].reason, "都在讲混合检索");
    assert.equal(calls.length, 1);
  });
  await withLlm(() => answer('{"matches":[]}'), async () => {
    const result = await send({ type: "relate", context: cardContext("llm-b", "BM25 和向量召回怎么融合才好") });
    assert.equal(result.fired, false, "the LLM said none of them is the same subject");
  });
});

test("AI review: an error, a network failure or garbage falls back to the plain result", async () => {
  const replies = [
    () => ({ ok: false, status: 500, json: async () => ({}) }),
    () => { throw new Error("network down"); },
    () => answer("I cannot help with that"),
  ];
  for (const [i, reply] of replies.entries()) {
    await withLlm(reply, async () => {
      const result = await send({ type: "relate", context: cardContext(`llm-f${i}`, "BM25 和向量召回怎么融合才好") });
      assert.equal(result.fired, true, "plain retrieval still answers");
      assert.equal(result.hits[0].reason, "");
    });
  }
});

test("AI review: the decision is remembered per page, and without permission nothing is sent", async () => {
  const context = cardContext("llm-c", "BM25 和向量召回怎么融合才好");
  await withLlm(() => answer('{"matches":[{"id":1,"reason":"同一件事"}]}'), async (calls) => {
    await send({ type: "relate", context });
    // A new save clears the in-memory cache; the stored decision must still hold.
    await send({ type: "capture", payload: {
      url: "https://www.zhihu.com/p/llm-cache", source: "zhihu", title: "无关的新收藏",
      text: "完全不相关的一段正文内容", origin: "toolbar",
    } });
    const again = await send({ type: "relate", context });
    assert.equal(again.hits[0].reason, "同一件事");
    assert.equal(calls.length, 1, "the same page does not call the LLM twice");
  });
  await withLlm(() => answer('{"matches":[]}'), async (calls) => {
    chrome.permissions = { contains: async () => false };
    const result = await send({ type: "relate", context: cardContext("llm-d", "BM25 和向量召回怎么融合才好") });
    assert.equal(result.fired, true);
    assert.equal(calls.length, 0, "no host permission, no call");
  });
});

test("AI review: off by default, so a plain install never calls out", async () => {
  const realFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (...args) => { called = true; return realFetch(...args); };
  try {
    const result = await send({ type: "relate", context: cardContext("llm-e", "BM25 和向量召回怎么融合才好") });
    assert.equal(result.fired, true);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});
