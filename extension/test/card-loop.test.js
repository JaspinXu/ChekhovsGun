/**
 * The card loop in content.js (evaluate / schedule / render), run for real in
 * a vm against a small fake DOM and a scripted `chrome.runtime`.
 *
 * Timers are sped up 50x so the 1.4 s debounce does not make the suite slow.
 */
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const dir = new URL("..", import.meta.url);
const RECIPES = ["recipes.js", "lists.js"].map((name) => fs.readFileSync(new URL(name, dir), "utf8")).join("\n");
const CONTENT = ["i18n.js", "content.js"].map((name) => fs.readFileSync(new URL(name, dir), "utf8")).join("\n");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SPEED = 50;
const intervals = [];
afterEach(() => { while (intervals.length) clearInterval(intervals.pop()); });

const HIT = { item: { id: "x", title: "t", url: "https://a.com/", source: "web" }, chunks: [], terms: [] };

function boot({
  handlers = {}, path = "/video/BV1xx411c7mD", visible = true, host = "www.bilibili.com", previous,
  search = "", dom = () => null, api = () => null,
} = {}) {
  const view = { visible };
  const loc = {
    hostname: host, pathname: path, search, hash: "",
    get href() { return `https://${host}${this.pathname}${this.search}${this.hash}`; },
    get origin() { return `https://${host}`; },
    assign(url) { log.assigned = url; },
  };
  const nav = new EventTarget();
  const log = { messages: [], cards: 0, removed: 0, toasts: [], listeners: {}, classes: new Set(), attrs: {}, ports: [] };
  // The explanation block is stateful: its text grows as the stream arrives.
  const node = (extra = {}) => ({
    textContent: "", className: "", children: [], attrs: {}, removed: false, handlers: {},
    classes: new Set(),
    get classList() {
      const self = this;
      return {
        add: (name) => self.classes.add(name), remove: (name) => self.classes.delete(name),
        contains: (name) => self.classes.has(name),
      };
    },
    setAttribute(name, value) { this.attrs[name] = value; },
    appendChild(child) { this.children.push(child); },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    remove() { this.removed = true; },
    ...extra,
  });
  const explainBox = () => {
    if (!log.explain) {
      const say = node();
      say.classes.add("say");
      say.classes.add("wait");
      log.explain = node({ say, querySelector: (selector) => (selector === ".say" && !say.removed ? say : null) });
    }
    return log.explain;
  };
  const docListeners = {};

  const makeElement = () => ({
    style: {},
    attachShadow() {
      const element = this;
      return {
        set innerHTML(value) {
          this._html = value;
          if (value.includes('id="head"')) { log.cards += 1; log.cardHtml = value; }
          else if (value.includes("toast")) log.toasts.push(value);
        },
        get innerHTML() { return this._html; },
        querySelector: (selector) => selector === ".explain" ? explainBox() : ({
          getBoundingClientRect: () => ({ height: 100 }),
          addEventListener: (type, fn) => { (log.listeners[`${selector}:${type}`] ||= []).push(fn); },
          classList: {
            toggle: (name) => { log.classes.has(name) ? log.classes.delete(name) : log.classes.add(name); },
            contains: (name) => log.classes.has(name),
          },
          setAttribute: (name, value) => { log.attrs[name] = value; },
        }),
        getElementById: (id) => ({
          addEventListener: (type, fn) => { (log.listeners[`#${id}:${type}`] ||= []).push(fn); },
          setAttribute: (name, value) => { log.attrs[name] = value; },
          getAttribute: (name) => log.attrs[name],
        }),
        querySelectorAll: () => [],
        _element: element,
      };
    },
    remove() { log.removed += 1; },
    children: [],
    appendChild(child) { this.children.push(child); },
    addEventListener(type, fn) { (this.handlers ||= {})[type] = fn; },
  });

  const sandbox = {
    self: {}, location: loc, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 }, NodeFilter: { SHOW_TEXT: 4 },
    console,
    document: {
      body: null, title: "某个视频标题_哔哩哔哩_bilibili",
      get visibilityState() { return view.visible ? "visible" : "hidden"; },
      documentElement: { appendChild() {}, contains: () => true, scrollHeight: 800 },
      querySelector: (selector) => dom(selector), querySelectorAll: () => [], getElementById: () => null,
      createElement: makeElement,
      addEventListener: (type, fn) => { (docListeners[type] ||= []).push(fn); },
      contains: () => true,
      removeEventListener() {},
    },
    sessionStorage: {
      store: {},
      getItem(key) { return key in this.store ? this.store[key] : null; },
      setItem(key, value) { this.store[key] = String(value); },
      removeItem(key) { delete this.store[key]; },
    },
    chrome: {
      runtime: {
        lastError: null, id: "test-extension",
        onMessage: { addListener: (fn) => { log.onMessage = fn; } },
        connect({ name }) {
          const port = {
            name, sent: [], disconnected: false, listeners: [], goneListeners: [],
            onMessage: { addListener: (fn) => port.listeners.push(fn) },
            onDisconnect: { addListener: (fn) => port.goneListeners.push(fn) },
            postMessage: (message) => port.sent.push(message),
            disconnect: () => { port.disconnected = true; },
            /** The worker's side: deliver a message to the card. */
            deliver: (message) => port.listeners.forEach((fn) => fn(message)),
          };
          log.ports.push(port);
          return port;
        },
        sendMessage(message, callback) {
          log.messages.push(message);
          const handler = handlers[message.type];
          if (message.type === "settings") return callback(handler ? handler(message) : { enabled: true, sites: {} });
          callback(handler ? handler(message) : { ok: true });
        },
      },
    },
    setTimeout: (fn, ms, ...rest) => setTimeout(fn, ms / SPEED, ...rest),
    clearTimeout, clearInterval,
    setInterval: (fn, ms) => { const id = setInterval(fn, ms / SPEED); intervals.push(id); return id; },
    URLSearchParams, URL, Date, Uint8Array, RegExp, AbortSignal,
    // What the site's own list says; by default it does not answer.
    fetch: async (url) => {
      const body = api(String(url));
      return { ok: body !== null, status: body === null ? 500 : 200, json: async () => body };
    },
  };
  sandbox.window = sandbox;
  Object.assign(sandbox, { innerHeight: 800, scrollY: 0, scrollBy() {}, scrollTo() {} });
  if (previous !== undefined) sandbox.__chekhovsgunLoaded = previous;
  sandbox.navigation = nav;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(RECIPES, sandbox);
  vm.runInContext(CONTENT, sandbox);

  const count = (type) => log.messages.filter((m) => m.type === type).length;
  return {
    log, count, loc, docListeners, document: sandbox.document,
    show() { view.visible = true; for (const fn of docListeners.visibilitychange || []) fn(); },
    go(patch, title) { if (title) sandbox.document.title = title; Object.assign(loc, patch); nav.dispatchEvent(new Event("currententrychange")); },
  };
}

const fired = () => ({ fired: true, contextKey: "bilibili:BV1", hits: [HIT] });
const WAIT = 1800 / SPEED + 120;

test("a tracking-parameter or hash change keeps the card and does not re-ask", async () => {
  const page = boot({ handlers: { relate: fired } });
  await sleep(WAIT);
  assert.equal(page.log.cards, 1);
  page.go({ search: "?vd_source=abc" });
  await sleep(WAIT);
  page.go({ hash: "#reply123" });
  await sleep(WAIT);
  assert.equal(page.log.removed, 0, "the card for the same video is not torn down");
  assert.equal(page.count("relate"), 1, "and the same video is not queried again");
});

test("a different video still replaces the card", async () => {
  const page = boot({ handlers: { relate: fired } });
  await sleep(WAIT);
  page.go({ pathname: "/video/BV1yy411c7mE" }, "另一个视频_哔哩哔哩_bilibili");
  await sleep(WAIT);
  assert.equal(page.count("relate"), 2);
  assert.equal(page.log.cards, 2);
});

test("the results of the site's own search ask with what was typed, once whichever tab of them is open", async () => {
  const query = (word) => `?keyword=${encodeURIComponent(word)}`;
  const page = boot({ host: "search.bilibili.com", path: "/all", search: query("注意力机制"), handlers: { relate: fired } });
  await sleep(WAIT);
  const asked = () => page.log.messages.filter((m) => m.type === "relate").map((m) => m.context.query);
  assert.deepEqual(asked(), ["注意力机制"]);
  assert.match(page.log.cardHtml, /搜这个不再提醒[\s\S]*在收藏库里搜/);
  page.log.listeners["#library:click"].at(-1)();
  assert.equal(page.log.messages.at(-1).query, "注意力机制", "the library opens on the same words");
  page.go({ pathname: "/video" });
  await sleep(WAIT);
  assert.equal(page.log.removed, 0, "the video tab of the same search keeps the card");
  page.go({ search: query("红烧肉") });
  await sleep(WAIT);
  assert.deepEqual(asked(), ["注意力机制", "红烧肉"]);
});

test("a page that draws its title late still gets its card", async () => {
  // Douyin's video page has no <title> in its HTML and draws the caption about
  // 5 s after load here; on a slow machine it can take far longer.
  const page = boot({ handlers: { relate: fired } });
  page.document.title = "";
  await sleep(15_000 / SPEED);
  assert.equal(page.count("relate"), 0, "nothing to ask with yet");
  page.document.title = "终于画出来的标题_哔哩哔哩_bilibili";
  await sleep(2600 / SPEED + 120);
  assert.equal(page.count("relate"), 1);
  assert.equal(page.log.cards, 1);
});

test("a failed relate is retried instead of being remembered as seen", async () => {
  let calls = 0;
  const page = boot({
    handlers: { relate: () => (++calls === 1 ? { ok: false, error: "message port closed" } : fired()) },
  });
  await sleep(WAIT + 1500 / SPEED + 120);
  assert.equal(calls, 2, "one retry after the worker hiccup");
  assert.equal(page.log.cards, 1);
});

test("a card is announced as shown only once it is on screen", async () => {
  const page = boot({ handlers: { relate: fired } });
  await sleep(WAIT);
  const shown = page.log.messages.filter((m) => m.type === "shown");
  assert.equal(shown.length, 1);
  assert.equal(shown[0].key, "bilibili:BV1");
  assert.deepEqual(shown[0].itemIds, ["x"]);
});

test("a card raised in a background tab is announced when the tab becomes visible", async () => {
  const page = boot({ handlers: { relate: fired }, visible: false });
  await sleep(WAIT);
  assert.equal(page.count("shown"), 0);
  page.show();
  assert.equal(page.count("shown"), 1);
});

test("the card header is a real toggle button and Esc closes the card", async () => {
  const page = boot({ handlers: { relate: fired } });
  await sleep(WAIT);
  assert.match(page.log.cardHtml, /<button[^>]*id="head"[^>]*aria-expanded="true"/);
  const click = page.log.listeners["#head:click"];
  assert.ok(click && click.length, "a real button, so Enter and Space click it");
  click[0]({ target: { id: "head" } });
  assert.ok(page.log.classes.has("collapsed"));
  assert.equal(page.log.attrs["aria-expanded"], "false");
  const esc = page.log.listeners[".root:keydown"];
  assert.ok(esc && esc.length, "Esc is handled inside the card");
  esc[0]({ key: "Escape" });
  assert.equal(page.log.removed, 1);
});

test("the save toast says how many more saves until reminders start", async () => {
  const page = boot({ handlers: { capture: () => ({ ok: true, state: "saved", itemCount: 3, minLibraryItems: 15 }) } });
  await sleep(WAIT);
  await new Promise((resolve) => page.log.onMessage({ type: "captureNow", origin: "toolbar" }, {}, resolve));
  assert.ok(page.log.toasts.some((html) => html.includes("再来 12 条")), page.log.toasts.join("\n"));
});

test("a folder scan that breaks half-way says so instead of a progress toast that never ends", async () => {
  const page = boot({ host: "space.bilibili.com", path: "/123/favlist" });
  await sleep(WAIT);
  // The site re-renders mid-scan and a selector call throws.
  page.document.querySelectorAll = () => { throw new Error("DOM changed under the scan"); };
  page.log.onMessage({ type: "scanNow" }, {}, () => {});
  await sleep(400);
  // The shared stylesheet mentions .toast too; only real toast panels count.
  const last = page.log.toasts.filter((html) => html.includes('class="toast')).at(-1) || "";
  assert.doesNotMatch(last, /正在扫描/, "the sticky progress toast must not be the last word");
  assert.match(last, /扫描没完成/);
  assert.ok(page.log.toasts.at(-1).includes('class="scan"'), "the scan button comes back so the user can retry");
});

test("after an update, a copy re-injected into an open tab takes over from the orphaned one", async () => {
  // The update re-runs content.js in tabs that were already open. The old copy may
  // have left its marker behind; only a live copy may make the new one stand down.
  for (const previous of [true, { isAlive: () => false }, { isAlive: () => { throw new Error("context invalidated"); } }]) {
    const page = boot({ previous });
    assert.equal(typeof page.log.onMessage, "function", `a stale marker ${JSON.stringify(previous)} must not block the new copy`);
  }
  const twice = boot({ previous: { isAlive: () => true } });
  assert.equal(twice.log.onMessage, undefined, "a live copy is not doubled");
});

// ---- the AI explanation in the card

const explained = (explain) => () => ({ ...fired(), explain });

test("the explanation streams into the card, then lets go of the port", async () => {
  const page = boot({ handlers: { relate: explained({ state: "stream" }) } });
  await sleep(WAIT);
  assert.match(page.log.cardHtml, /class="explain" aria-busy="true"[\s\S]*AI 讲解[\s\S]*正在想…/);
  const [port] = page.log.ports;
  assert.equal(port.name, "explain");
  assert.equal(JSON.stringify(port.sent), JSON.stringify([{ key: "bilibili:BV1", retry: false }]));
  port.deliver({ type: "text", text: "第一句" });
  const box = page.log.explain;
  assert.equal(box.say.textContent, "第一句");
  assert.equal(box.say.classList.contains("wait"), false);
  port.deliver({ type: "text", text: "第一句，第二句" });
  port.deliver({ type: "done", text: "第一句，第二句。" });
  assert.equal(box.say.textContent, "第一句，第二句。");
  assert.equal(box.attrs["aria-busy"], "false", "a screen reader reads it once, when it is done");
  assert.equal(port.disconnected, true);
});

test("an explanation that turns out empty is removed instead of hanging on 正在想…", async () => {
  const page = boot({ handlers: { relate: explained({ state: "stream" }) } });
  await sleep(WAIT);
  page.log.ports[0].deliver({ type: "done", text: "" });
  assert.equal(page.log.explain.removed, true);
});

test("a failed explanation says why in words and offers 再试一次", async () => {
  const page = boot({ handlers: { relate: explained({ state: "stream" }) } });
  await sleep(WAIT);
  page.log.ports[0].deliver({ type: "error", code: "HTTP_401", text: "" });
  const box = page.log.explain;
  const line = box.children.at(-1);
  assert.match(line.textContent, /密钥/);
  const again = line.children[0];
  assert.equal(again.textContent, "再试一次");
  again.handlers.click();
  assert.equal(page.log.ports.length, 2);
  assert.equal(JSON.stringify(page.log.ports[1].sent), JSON.stringify([{ key: "bilibili:BV1", retry: true }]));
});

test("a decision that failed in the worker shows its reason without opening a port", async () => {
  const page = boot({ handlers: { relate: explained({ state: "error", code: "TIMEOUT" }) } });
  await sleep(WAIT);
  assert.equal(page.log.ports.length, 0);
  assert.match(page.log.explain.children.at(-1).textContent, /太久/);
});

test("a card without an explanation has no explanation block, and closing a card closes its port", async () => {
  const plain = boot({ handlers: { relate: fired } });
  await sleep(WAIT);
  assert.doesNotMatch(plain.log.cardHtml, /class="explain"/);
  assert.equal(plain.log.ports.length, 0);
  const page = boot({ handlers: { relate: explained({ state: "stream" }) } });
  await sleep(WAIT);
  page.log.listeners["#close:click"][0]();
  assert.equal(page.log.ports[0].disconnected, true);
});

test("a favourites tab that leaves the address alone still gets its scan button", async () => {
  // TikTok's profile switches to 收藏 in place (checked 2026-12).
  const page = boot({ host: "www.tiktok.com", path: "/@me" });
  let selected = false;
  page.document.querySelector = (s) => (selected && s === "[data-e2e='favorites-tab'][aria-selected='true']" ? {} : null);
  const scans = () => page.log.toasts.filter((html) => html.includes('class="scan"')).length;
  await sleep(WAIT);
  assert.equal(scans(), 0, "the videos tab is not a folder");
  selected = true;
  await sleep((2 * 1200) / SPEED + 120);
  assert.equal(scans(), 1, "the tab turned into Favourites without a navigation");
});

test("a 收藏 on a feed's shared overlay stores the video clicked, never the one scrolled to", async () => {
  // TikTok's For You feed (checked 2026-12): one overlay for whichever video is in view.
  const run = async (scrollOn) => {
    const captured = [];
    const page = boot({ host: "www.tiktok.com", path: "/foryou", handlers: { capture: (m) => { captured.push(m.payload); return { ok: true, state: "added" }; } } });
    let shown = "7716503428528180501";
    let yellow = false;
    const overlay = {
      querySelector: (s) => (s === "[data-more-menu-item-id]" ? { getAttribute: () => shown }
        : s === "a[data-e2e='video-author-avatar']" ? { getAttribute: (n) => (n === "href" ? "/@lidaidai520" : null) }
        : null),
    };
    const star = {
      closest: (s) => (s === "[data-e2e='anchoring-chrome-host']" ? overlay
        : s.includes("favorite-icon") || s.startsWith("button") ? star : null),
      getAttribute: () => null,
      getBoundingClientRect: () => ({ width: 40, height: 40 }),
      querySelector: (s) => (s === "svg" ? { getAttribute: (n) => (n === "color" ? (yellow ? "#FACE15" : "rgba(255, 255, 255, .9)") : null) } : null),
    };
    await sleep(WAIT);
    for (const fn of page.docListeners.click || []) fn({ target: star });
    if (scrollOn) shown = "7714404361400487198";
    yellow = true;
    await sleep(300);
    return captured;
  };
  const stayed = await run(false);
  assert.equal(stayed.length, 1);
  assert.equal(stayed[0].url, "https://www.tiktok.com/@lidaidai520/video/7716503428528180501");
  assert.equal((await run(true)).length, 0, "the overlay moved on before the save showed: not stored rather than stored wrong");
});

// ------------------------------------------------------------ first-run import

const intent = (pending) => ({ importIntent: (m) => ({ ok: true, pending: pending && !m.done }) });

test("an import opened on GitHub's stars overview goes on to your own stars list", async () => {
  const page = boot({
    host: "github.com", path: "/stars", handlers: intent(true),
    dom: (selector) => (selector === "meta[name='user-login']" ? { content: "octo" } : null),
  });
  await sleep(1000 / SPEED + 120);
  assert.equal(page.log.assigned, "https://github.com/octo?tab=stars");
  assert.equal(page.count("captureBatch"), 0, "nothing is scanned on the overview");
});

test("on the list itself the import scans by itself, once", async () => {
  const anchor = { href: "https://github.com/owner/repo", textContent: "owner / repo" };
  const row = { querySelector: (s) => (s === "h3 a[href]" ? anchor : null) };
  const list = { querySelector: (s) => (s === "div.col-12" ? row : null), querySelectorAll: (s) => (s === "div.col-12" ? [row] : []) };
  const page = boot({
    host: "github.com", path: "/octo", search: "?tab=stars", handlers: intent(true),
    dom: (selector) => (selector === "#user-starred-repos" ? list : null),
  });
  await sleep(6000 / SPEED + 200);
  const done = page.log.messages.filter((m) => m.type === "importIntent" && m.done);
  assert.equal(done.length, 1, "the intent is spent before the scan, so a reload does not scan again");
  const batches = page.log.messages.filter((m) => m.type === "captureBatch");
  assert.equal(batches.length, 1);
  assert.equal(batches[0].payload.items[0].url, "https://github.com/owner/repo");
});

/** Bilibili's list of one folder, as its own page asks for it. */
const folder = (signedIn) => (url) => (/web-interface\/nav/.test(url) ? { code: signedIn ? 0 : -101, data: { mid: 7 } }
  : /created\/list-all/.test(url) ? { code: 0, data: { list: [{ id: 5, media_count: 2 }] } }
    : { code: 0, data: { info: { title: "学习" }, has_more: false, medias: [
      { type: 2, attr: 0, bvid: "BV1aa411c7mA", title: "讲注意力的视频", intro: "从点积讲起", upper: { name: "某人" }, fav_time: 1600000000 },
      { type: 2, attr: 9, bvid: "BV1aa411c7mB", title: "已失效视频", fav_time: 1600000001 }] } });

test("a list with nothing to save says so, not how many the library holds", async () => {
  const page = boot({
    host: "space.bilibili.com", path: "/", handlers: intent(true),
    api: (url) => (/medias|resource/.test(url) ? { code: 0, data: { info: { title: "空" }, has_more: false, medias: [] } } : folder(true)(url)),
  });
  await sleep(3000 / SPEED + 120);
  assert.equal(page.count("captureBatch"), 0);
  assert.ok(page.log.toasts.at(-1).includes("这个收藏夹里没有能收的"), page.log.toasts.at(-1));
});

test("where the site's own list answers, an import takes it from there, days and all", async () => {
  const page = boot({
    host: "space.bilibili.com", path: "/", api: folder(true),
    handlers: { ...intent(true),
      captureBatch: ({ payload }) => ({ ok: true, added: payload.items.length, itemCount: 40, minLibraryItems: 15 }),
      demoFind: () => ({ ok: true, found: true }) },
  });
  await sleep(3000 / SPEED + 120);
  assert.equal(page.log.assigned, undefined, "no page to walk to");
  const [{ payload }] = page.log.messages.filter((m) => m.type === "captureBatch");
  assert.equal(JSON.stringify(payload.items.map(({ url, author, excerpt, folder: name, saved_at }) => [url, author, excerpt, name, saved_at])),
    JSON.stringify([["https://www.bilibili.com/video/BV1aa411c7mA", "某人", "从点积讲起", "学习", 1600000000]]));
  assert.equal(page.log.messages.filter((m) => m.type === "importIntent" && m.done).length, 1);
  assert.match(page.log.toasts.at(-1), /收进来 1 条[\s\S]*1 条已失效[\s\S]*现在就试一下/);
  page.log.listeners[".btn:click"].at(-1)();
  assert.equal(page.count("demoOpen"), 1);
});

test("signed out, the import waits for you as before", async () => {
  const page = boot({ host: "space.bilibili.com", path: "/", api: folder(false), handlers: intent(true) });
  // Its 15 seconds pass faster here, but on a busy machine not that much faster.
  for (const end = Date.now() + 8000; !/先登录/.test(page.log.toasts.at(-1) || "") && Date.now() < end;) await sleep(50);
  assert.equal(page.count("captureBatch"), 0);
  assert.equal(page.log.messages.filter((m) => m.type === "importIntent" && m.done).length, 0, "the page after the sign-in asks again");
  assert.match(page.log.toasts.at(-1), /先登录/);
});

test("an import keeps watching after its first hint: picking the list happens inside the same page", async () => {
  const anchor = { href: "https://github.com/owner/repo", textContent: "owner / repo" };
  const row = { querySelector: (s) => (s === "h3 a[href]" ? anchor : null) };
  const list = { querySelector: (s) => (s === "div.col-12" ? row : null), querySelectorAll: (s) => (s === "div.col-12" ? [row] : []) };
  let drawn = false;
  const page = boot({
    host: "github.com", path: "/octo", handlers: intent(true),
    dom: (selector) => (selector === "#user-starred-repos" && drawn ? list : null),
  });
  await sleep(16_000 / SPEED + 200);
  assert.equal(page.count("captureBatch"), 0);
  assert.equal(page.log.messages.filter((m) => m.type === "importIntent" && m.done).length, 0,
    "15 seconds without the list is not the end of the import");
  // The user opens the Stars tab: the address changes, the document does not.
  page.loc.search = "?tab=stars";
  drawn = true;
  await sleep(8000 / SPEED + 200);
  assert.equal(page.count("captureBatch"), 1);
});

test("a favourites page nobody opened for an import does not scan", async () => {
  const anchor = { href: "https://github.com/owner/repo", textContent: "owner / repo" };
  const row = { querySelector: () => anchor };
  const list = { querySelector: () => row, querySelectorAll: () => [row] };
  const page = boot({
    host: "github.com", path: "/octo", search: "?tab=stars", handlers: intent(false),
    dom: (selector) => (selector === "#user-starred-repos" ? list : null),
  });
  await sleep(3000 / SPEED + 120);
  assert.equal(page.count("captureBatch"), 0);
  assert.equal(page.log.assigned, undefined);
});

test("an import that reached an empty list lets you go: it does not send you back there", async () => {
  const me = { textContent: "我", href: "https://www.xiaohongshu.com/user/profile/abc" };
  const page = boot({
    host: "www.xiaohongshu.com", path: "/user/profile/abc", search: "?tab=fav", handlers: intent(true),
  });
  page.document.querySelectorAll = (selector) => (selector.includes("/user/profile/") ? [me] : []);
  await sleep(3000 / SPEED + 120);
  page.loc.pathname = "/explore"; // the list is empty, so you go and look around
  page.loc.search = "";
  await sleep(3000 / SPEED + 120);
  assert.equal(page.log.assigned, undefined, "still on the page you chose");
});
