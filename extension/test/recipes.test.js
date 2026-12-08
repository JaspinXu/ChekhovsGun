/**
 * Save-click detection in recipes.js.
 *
 * These rules decide whether clicking a site's own 收藏 adds the page, and
 * every mistake here is silent on the page: an un-save that captures, a
 * picker that captures on open, a save that never arrives. Each case below
 * is a layout seen on the live site (checked 2026-12), reduced to the few
 * attributes the code reads.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../recipes.js", import.meta.url), "utf-8");

/** recipes.js in a sandbox with just enough of a browser around it. */
function load({ path = "/", host = "example.com", search = "", find = () => null, findAll = () => [], body = null, walk = [], contentType = "text/html" } = {}) {
  const document = {
    body,
    contentType,
    documentElement: { scrollHeight: 400 },
    createTreeWalker: () => { let i = 0; return { nextNode: () => walk[i++] || null }; },
    title: "",
    querySelector: find,
    querySelectorAll: findAll,
  };
  const sandbox = {
    self: {},
    document,
    location: { pathname: path, hostname: host, href: `https://${host}${path}${search}`, search },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4 },
    setTimeout,
    URLSearchParams,
    window: { scrollY: 0, innerHeight: 800, scrollBy() {}, scrollTo() {} },
  };
  vm.runInNewContext(SOURCE, sandbox);
  return sandbox.self.ChekhovsGunRecipes;
}

/** A fake element: class, attributes, size, parent, an optional <use> icon. */
function el({ cls = "", attrs = {}, box = [40, 24], parent = null, icon = null, children = {} } = {}) {
  return {
    className: cls,
    parentElement: parent,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    getBoundingClientRect: () => ({ width: box[0], height: box[1] }),
    classList: { contains: (name) => cls.split(/\s+/).includes(name) },
    querySelector: (selector) => {
      if (selector === "svg use" && icon) return { getAttribute: (n) => (n === "xlink:href" ? icon : null) };
      return children[selector] || null;
    },
    closest: (selector) => children[`closest:${selector}`] || null,
  };
}

test("a Xiaohongshu star reads its own icon, not the page's 'active' wrapper", () => {
  const { savedState } = load();
  const page = el({ cls: "ai-layout-active", box: [1800, 900] });
  const bar = el({ cls: "buttons engage-bar-style", box: [400, 40], parent: page });
  const star = (icon) => el({ cls: "collect-wrapper", box: [60, 24], parent: bar, icon });
  assert.equal(savedState(star("/sprite.svg#collect")), false);
  assert.equal(savedState(star("/sprite.svg#collected")), true);
  // No icon at all: still nothing from the wrapper three levels up.
  assert.equal(savedState(star(null)), null);
});

test("Bilibili's video-fav class is the control's name, not a saved state", () => {
  const { savedState } = load();
  const toolbar = el({ cls: "video-toolbar-left-main", box: [600, 40] });
  assert.equal(savedState(el({ cls: "video-fav video-toolbar-left-item", box: [90, 28], parent: toolbar })), null);
  assert.equal(savedState(el({ cls: "video-fav video-toolbar-left-item on", box: [90, 28], parent: toolbar })), true);
});

test("an ARIA toggle says both on and off, even when wider than a control", () => {
  const { savedState, ariaState } = load();
  const row = el({ attrs: { "aria-pressed": "false" }, box: [480, 48] });
  assert.equal(ariaState(row), false);
  assert.equal(savedState(row), false);
  assert.equal(savedState(el({ attrs: { "aria-checked": "true" }, box: [480, 48] })), true);
});

test("clicking something already saved never captures", async () => {
  const { clickSaved } = load();
  assert.equal(await clickSaved({ read: () => true, before: true, stepMs: 1, waitMs: 20 }), false);
  // Even if it still reads as saved afterwards (a folder edit on Zhihu).
  assert.equal(await clickSaved({ read: () => true, before: true, toggle: true, stepMs: 1, waitMs: 20 }), false);
});

test("an unticked switch being clicked is a save, whatever it shows afterwards", async () => {
  // YouTube's playlist sheet closes on the tick and leaves aria-pressed stale.
  const { clickSaved } = load();
  assert.equal(await clickSaved({ read: () => false, before: false, toggle: false, stepMs: 1, waitMs: 20 }), true);
});

test("a picker captures on confirm, and not at all when cancelled", async () => {
  const { clickSaved } = load();
  let reads = 0;
  const confirmedLater = () => (++reads >= 5 ? true : false);
  assert.equal(await clickSaved({ read: confirmedLater, before: false, stepMs: 1, waitMs: 500 }), true);
  assert.equal(await clickSaved({ read: () => false, before: false, stepMs: 1, waitMs: 20 }), false);
});

test("leaving the page or clicking again abandons the watch", async () => {
  const { clickSaved } = load();
  assert.equal(
    await clickSaved({ read: () => true, before: false, stillHere: () => false, stepMs: 1, waitMs: 20 }),
    false
  );
});

test("a control with no readable state at all still captures", async () => {
  const { clickSaved } = load();
  assert.equal(await clickSaved({ read: () => null, before: null, stepMs: 1, waitMs: 20 }), true);
});

test("Bilibili is saved only once its 收藏 button is on", () => {
  let button = el({ cls: "video-fav video-toolbar-left-item" });
  const { recipeFor } = load({ host: "www.bilibili.com", find: () => button });
  const bilibili = recipeFor("www.bilibili.com");
  assert.equal(bilibili.saved(), false);
  button = el({ cls: "video-fav video-toolbar-left-item on" });
  assert.equal(bilibili.saved(), true);
  assert.ok(bilibili.saveWaitMs >= 60000, "the folder picker needs time for 确定");
});

test("Zhihu reads 收藏 / 已收藏 from the button's label", () => {
  const { recipeFor } = load({ host: "www.zhihu.com" });
  const zhihu = recipeFor("www.zhihu.com");
  assert.equal(zhihu.saved(el({ attrs: { "aria-label": "收藏" } })), false);
  assert.equal(zhihu.saved(el({ attrs: { "aria-label": "已收藏" } })), true);
});

test("saving one answer on a Zhihu question page captures that answer", () => {
  const { recipeFor, readSaved } = load({ host: "www.zhihu.com", path: "/question/2113016033703368335" });
  const zhihu = recipeFor("www.zhihu.com");
  const body = {
    childNodes: [{ nodeType: 3, nodeValue: "基围虾这个名字在不同地方指的是不同的虾。" }],
  };
  const item = el({
    attrs: { name: "2113197801559561285" },
    children: {
      ".RichText.ztext": body,
      ".AuthorInfo-name .UserLink-link": { textContent: " 铁十三 " },
    },
  });
  const button = el({ attrs: { "aria-label": "收藏" }, children: { "closest:.AnswerItem": item } });
  const page = readSaved(zhihu, button);
  assert.equal(page.url, "https://www.zhihu.com/question/2113016033703368335/answer/2113197801559561285");
  assert.equal(page.author, "铁十三");
  assert.equal(page.text, "基围虾这个名字在不同地方指的是不同的虾。");
  assert.equal(page.source, "zhihu");
});

test("a Bilibili uploader name loses the separator the page puts after it", () => {
  const { recipeFor } = load({
    host: "www.bilibili.com", path: "/video/BV148sge8E8T/",
    find: (selector) => (selector === ".up-info--right .up-name" ? { textContent: " 冈部伦太郎· " } : null),
  });
  assert.equal(recipeFor("www.bilibili.com").author(), "冈部伦太郎");
});

test("a Bilibili folder scan leaves out the husks of removed videos", async () => {
  const card = (bv, title) => {
    const anchor = { href: `https://www.bilibili.com/video/${bv}/`, textContent: title };
    return { querySelector: () => anchor };
  };
  const nodes = [card("BV1aa", "黑神话：悟空 片尾曲"), card("BV1bb", "已失效视频"), card("BV1cc", "镜流 混剪")];
  const { recipeFor, scanFolder } = load({
    host: "space.bilibili.com", path: "/1/favlist",
    findAll: (selector) => (selector.includes("items__item") ? nodes : []),
  });
  const spec = recipeFor("space.bilibili.com").favorites;
  const { items } = await scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 });
  assert.deepEqual(Array.from(items, (item) => item.title), ["黑神话：悟空 片尾曲", "镜流 混剪"]);
});

test("a 收藏 outside any answer captures the page as it is", () => {
  const { recipeFor, readSaved } = load({ host: "zhuanlan.zhihu.com", path: "/p/123" });
  const zhihu = recipeFor("zhuanlan.zhihu.com");
  const page = readSaved(zhihu, el({ attrs: { "aria-label": "收藏" } }));
  assert.equal(page.url, "https://zhuanlan.zhihu.com/p/123");
});

test("YouTube: a playlist sheet opened from the sidebar does not save the playing video", () => {
  const { recipeFor } = load({ host: "www.youtube.com", path: "/watch" });
  const youtube = recipeFor("www.youtube.com");
  const inside = (selector) => ({ closest: (s) => (s.split(", ").includes(selector) ? {} : null) });
  const row = el({ attrs: { "aria-pressed": "false" } });
  assert.equal(youtube.savesPage(row, inside("ytd-watch-metadata")), true, "this video's 保存");
  assert.equal(youtube.savesPage(row, inside("#movie_player")), true, "the player's 更多");
  assert.equal(youtube.savesPage(row, { closest: () => null }), false, "a sidebar card's 其他操作");
  assert.equal(youtube.savesPage(row, null), false, "no click to go on");
});

// A fake document for the recipes that read selectors: { selector: node }.
const fromMap = (map) => (selector) => map[selector] || null;
const node = (textContent = "", extra = {}) => ({ textContent, ...extra });
const metaTag = (content) => ({ content, getAttribute: (n) => (n === "content" ? content : null) });

test("YouTube: after an in-app jump, head meta from the first video is not this video's", () => {
  const { recipeFor, readPage } = load({
    host: "www.youtube.com", path: "/watch", search: "?v=BBBBBBBBBBB",
    find: fromMap({
      'meta[property="og:url"]': metaTag("https://www.youtube.com/watch?v=AAAAAAAAAAA"),
      'meta[property="og:image"]': metaTag("https://i.ytimg.com/vi/AAAAAAAAAAA/maxresdefault.jpg"),
      'meta[property="og:title"]': metaTag("Minecraft redstone"),
      'meta[name="title"]': metaTag("Minecraft redstone"),
      "ytd-watch-flexy:not([hidden]) #title h1 yt-formatted-string": node("Sourdough bread"),
    }),
    findAll: () => [metaTag("minecraft"), metaTag("redstone")],
  });
  const page = readPage(recipeFor("www.youtube.com"));
  assert.equal(page.title, "Sourdough bread");
  assert.deepEqual([...page.tags], []);
  assert.ok(page.thumbnail.includes("BBBBBBBBBBB"), page.thumbnail);
});

test("YouTube: on first load the head meta still supplies tags and thumbnail", () => {
  const { recipeFor, readPage } = load({
    host: "www.youtube.com", path: "/watch", search: "?v=AAAAAAAAAAA",
    find: fromMap({
      'meta[property="og:url"]': metaTag("https://www.youtube.com/watch?v=AAAAAAAAAAA"),
      'meta[property="og:image"]': metaTag("https://i.ytimg.com/vi/AAAAAAAAAAA/maxresdefault.jpg"),
    }),
    findAll: () => [metaTag("minecraft")],
  });
  const page = readPage(recipeFor("www.youtube.com"));
  assert.deepEqual([...page.tags], ["minecraft"]);
  assert.ok(page.thumbnail.endsWith("maxresdefault.jpg"));
});

test("YouTube Shorts: title never comes from the previous video's meta or hidden watch page", () => {
  const { recipeFor, readPage } = load({
    host: "www.youtube.com", path: "/shorts/CCCCCCCCCCC",
    find: fromMap({
      'meta[name="title"]': metaTag("Sourdough bread"),
      'meta[name="description"]': metaTag("Flour, water, salt"),
      "#title h1 yt-formatted-string": node("Sourdough bread"),
      "ytd-reel-video-renderer[is-active] h2": node("A short"),
    }),
  });
  const page = readPage(recipeFor("www.youtube.com"));
  assert.equal(page.title, "A short");
  assert.equal(page.excerpt, "");
});

test("YouTube Short with no description never falls back to page-wide text", () => {
  const root = { tagName: "BODY", parentElement: null, closest: () => null, querySelectorAll: () => [other] };
  const other = { tagName: "DIV", className: "", id: "", parentElement: root, closest: () => null, childNodes: [] };
  const text = { nodeType: 3, nodeValue: "Top comment about something else entirely, long enough to win. ".repeat(3), parentElement: other };
  other.childNodes.push(text);
  const { recipeFor, readPage } = load({
    host: "www.youtube.com", path: "/shorts/CCCCCCCCCCC",
    body: root, walk: [text],
    find: fromMap({ "ytd-reel-video-renderer[is-active] h2": node("A short") }),
  });
  const page = readPage(recipeFor("www.youtube.com"));
  assert.equal(page.title, "A short");
  assert.equal(page.excerpt, "");
});

test("X: bookmark state is read from the live focused post", () => {
  const { recipeFor } = load({ host: "x.com", path: "/bob/status/444" });
  const x = recipeFor("x.com");
  assert.equal(typeof x.saved, "function");
  const on = load({ host: "x.com", path: "/bob/status/444",
    find: fromMap({ "article[tabindex='-1'] [data-testid='removeBookmark']": {} }) });
  assert.equal(on.recipeFor("x.com").saved(), true);
  const off = load({ host: "x.com", path: "/bob/status/444",
    find: fromMap({ "article[tabindex='-1'] [data-testid='bookmark']": {} }) });
  assert.equal(off.recipeFor("x.com").saved(), false);
  assert.equal(x.saved(), null);
});

test("X: a timeline bookmark is matched so the user gets the hint, and never saves a page", () => {
  const { recipeFor } = load({ host: "x.com", path: "/home" });
  const x = recipeFor("x.com");
  assert.ok(x.saveButtons.some((s) => /data-testid='bookmark'/.test(s) && !s.startsWith("article[")));
  assert.equal(x.isDetail(), false);
  const reply = { closest: () => null };
  assert.equal(x.savesPage(reply), false, "a bookmark outside the focused post saves nothing here");
  assert.equal(x.savesPage({ closest: (s) => (s === "article[tabindex='-1']" ? {} : null) }), true);
});

test("X: a reply's title and text come from the focused post, not the thread around it", () => {
  const post = (t) => ({ textContent: t });
  const focused = { querySelector: (s) => (s === "[data-testid=tweetText]" ? post("bob: tabs it is") : null),
    querySelectorAll: () => [post("bob: tabs it is")] };
  const { recipeFor, readPage } = load({
    host: "x.com", path: "/bob/status/333",
    find: (s) => (s === "article[tabindex='-1']" ? focused : s === "[data-testid=tweetText]" ? post("alice: hot take") : null),
    findAll: () => [post("alice: hot take"), post("bob: tabs it is"), post("carol: no")],
  });
  const page = readPage(recipeFor("x.com"));
  assert.equal(page.title, "bob: tabs it is");
  assert.equal(page.text, "bob: tabs it is");
});

test("Bilibili: a watch-later or play-all player is the BV's detail page, captured as /video/", () => {
  const w = load({ host: "www.bilibili.com", path: "/list/watchlater", search: "?oid=113&bvid=BV1xx411c7mD" });
  const b = w.recipeFor("www.bilibili.com");
  assert.equal(b.isDetail(), true);
  assert.equal(w.readPage(b).url, "https://www.bilibili.com/video/BV1xx411c7mD");
  const bare = load({ host: "www.bilibili.com", path: "/list/watchlater" });
  assert.equal(bare.recipeFor("www.bilibili.com").isDetail(), false);
  const v = load({ host: "www.bilibili.com", path: "/video/BV1xx411c7mD/", search: "?p=2" });
  assert.equal(v.readPage(v.recipeFor("www.bilibili.com")).url, "https://www.bilibili.com/video/BV1xx411c7mD/?p=2");
});

test("a read that still shows the previous page's title and text is stale", () => {
  const { staleRead } = load();
  const a = { key: "bilibili:/video/A/", title: "A", description: "da" };
  assert.equal(staleRead(a, { title: "A", description: "da" }, "bilibili:/video/B/"), true);
  assert.equal(staleRead(a, { title: "B", description: "da" }, "bilibili:/video/B/"), false);
  assert.equal(staleRead(a, { title: "A", description: "da" }, "bilibili:/video/A/"), false);
  assert.equal(staleRead(null, { title: "A", description: "da" }, "k"), false);
});

test("an image-only Zhihu answer stores no text instead of the question page", () => {
  const { recipeFor, readSaved } = load({
    host: "www.zhihu.com", path: "/question/42",
    findAll: () => [{ childNodes: [{ nodeType: 3, nodeValue: "other people's answer text here" }] }],
  });
  const zhihu = recipeFor("www.zhihu.com");
  const item = el({ attrs: { name: "222" }, children: { ".RichText.ztext": { childNodes: [] } } });
  const page = readSaved(zhihu, el({ attrs: { "aria-label": "收藏" }, children: { "closest:.AnswerItem": item } }));
  assert.equal(page.url, "https://www.zhihu.com/question/42/answer/222");
  assert.equal(page.text, "");
  assert.equal(page.excerpt, "");
});

test("blockText adds no space between inline nodes the page did not space (F09)", () => {
  const text = (v) => ({ nodeType: 3, nodeValue: v });
  const node = (tagName, ...childNodes) => ({ nodeType: 1, tagName, childNodes });
  const { blockText } = load();
  const root = node("DIV",
    node("P", text("关键在于"), node("B", text("火候")), text("和"), node("B", text("糖色")), text("。")),
    node("P", text("Unlike "), node("CODE", text("forEach")), text(", it returns a value; see "), node("A", text("docs")), text(" now.")));
  assert.equal(blockText(root), "关键在于火候和糖色。\nUnlike forEach, it returns a value; see docs now.");
});

test("a PDF in the browser's viewer is saved under its file name, not as a blank item", () => {
  // Chrome's PDF viewer has no <title> and no readable DOM, so the old reader
  // returned an empty title and body: a saved item nothing could ever find.
  const { recipeFor, readPage } = load({
    host: "papers.example.org", path: "/pdf/attention%20is%20all%20you%20need.pdf", contentType: "application/pdf",
  });
  const page = readPage(recipeFor("papers.example.org"));
  assert.equal(page.title, "attention is all you need");
  assert.equal(page.text, "");
});

test("an ordinary HTML page with no title keeps an empty title", () => {
  const { recipeFor, readPage } = load({ host: "example.org", path: "/notes/x.html" });
  assert.equal(readPage(recipeFor("example.org")).title, "");
});

test("an error page served as JSON does not borrow its URL as a title", () => {
  // Zhihu answers an anonymous headless visit with a JSON error at /answer/<id>.
  const { recipeFor, readPage } = load({ host: "example.org", path: "/answer/2112978863517188900", contentType: "application/json" });
  assert.equal(readPage(recipeFor("example.org")).title, "");
});

test("YouTube watch page: before the h1 renders, the comments heading is not the title", () => {
  const { recipeFor, readPage } = load({
    host: "www.youtube.com", path: "/watch", search: "?v=BBBBBBBBBBB",
    find: fromMap({
      "ytd-watch-flexy:not([hidden]) h2": node("1,234 Comments"),
      'meta[property="og:url"]': metaTag("https://www.youtube.com/watch?v=BBBBBBBBBBB"),
      'meta[name="title"]': metaTag("Sourdough bread"),
    }),
  });
  assert.equal(readPage(recipeFor("www.youtube.com")).title, "Sourdough bread");
});
