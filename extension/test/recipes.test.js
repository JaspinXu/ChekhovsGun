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
function load({ path = "/", host = "example.com", search = "", title = "", find = () => null, findAll = () => [], body = null, walk = [], contentType = "text/html" } = {}) {
  const document = {
    body,
    contentType,
    documentElement: { scrollHeight: 400 },
    createTreeWalker: () => { let i = 0; return { nextNode: () => walk[i++] || null }; },
    title,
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
    getComputedStyle: (node) => node.style || {},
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

// Douyin and TikTok, as seen on the live sites (checked 2026-12).
const captionNode = (text, hashtags) => ({
  innerText: text,
  querySelectorAll: (selector) => (selector === "a" ? hashtags.map((tag) => ({ textContent: tag })) : []),
});

test("Douyin: the video playing over the 推荐 feed is read as its own page", () => {
  const collect = (state) => ({ getAttribute: (name) => (name === "data-e2e-state" ? state : null) });
  let state = "video-player-no-collect";
  const active = {
    getAttribute: (name) => (name === "data-e2e-vid" ? "7702414014789242153" : null),
    querySelector: (selector) => ({
      "[data-e2e='video-player-collect']": collect(state),
      "[data-e2e='video-desc']": captionNode("LangChain 与 LangGraph 实战 #知识库 #Agent开发\n展开", ["#知识库", "#Agent开发"]),
      "[data-e2e='feed-video-nickname']": { textContent: "@赋范AI说" },
    })[selector] || null,
  };
  const { recipeFor } = load({
    host: "www.douyin.com", path: "/", search: "?recommend=1",
    find: (selector) => (selector === "[data-e2e='feed-active-video']" ? active : null),
  });
  const douyin = recipeFor("www.douyin.com");
  assert.equal(douyin.isDetail(), true);
  assert.equal(douyin.url(), "https://www.douyin.com/video/7702414014789242153");
  assert.equal(douyin.title(), "LangChain 与 LangGraph 实战");
  assert.deepEqual(Array.from(douyin.tags()), ["知识库", "Agent开发"]);
  assert.equal(douyin.author(), "赋范AI说");
  assert.equal(douyin.saved(), false);
  state = "video-player-is-collected";
  assert.equal(douyin.saved(), true);
  // The next video's controls are rendered below the playing one.
  const nextItem = {};
  assert.equal(douyin.savesPage({ closest: () => nextItem }), false);
  assert.equal(douyin.savesPage({ closest: () => active }), true);
});

test("Douyin: a video's own page keeps its address and reads the caption under the title", () => {
  // A creator who is live has a 直播中 link to live.douyin.com before the name.
  const links = {
    "[data-e2e='user-info'] a": [{ textContent: " 直播中" }, { textContent: "水球泡" }],
    "[data-e2e='user-info'] a[href*='/user/']": [{ textContent: "水球泡" }],
  };
  const { recipeFor } = load({
    host: "www.douyin.com", path: "/video/7702414014789242153",
    find: (selector) => (selector === "[data-e2e='detail-video-info'] h1"
      ? captionNode("Agent开发到底要学多少东西？#vibe知识大赏", ["#vibe知识大赏"]) : null),
    findAll: (selector) => links[selector] || [],
  });
  const douyin = recipeFor("www.douyin.com");
  assert.equal(douyin.isDetail(), true);
  assert.equal(douyin.url(), "");
  assert.equal(douyin.title(), "Agent开发到底要学多少东西？");
  assert.equal(douyin.author(), "水球泡");
});

test("Douyin: the AI 章节要点 under a video is kept with its caption", () => {
  // As on the live site (checked 2026-12): hashed class names only, so the
  // panel is found by its label inside this video's own player.
  const id = "7555834450207558958";
  const player = {};
  const panel = {
    innerText: "章节要点\n手冲的步骤包括选豆、研磨、注水。\n00:04\n咖啡豆选择与研磨\n\n称取15克，磨成粉末状。\n\n"
      + "00:54\n注水过程\n\n焖蒸30秒，分三段注水。\n\n01:44\n成品展示",
    parentElement: player,
  };
  const wrap = { innerText: "章节要点", parentElement: panel };
  const label = { childElementCount: 0, textContent: " 章节要点 ", innerText: "章节要点", parentElement: wrap };
  player.querySelectorAll = (selector) => (selector === "div, span" ? [{ childElementCount: 1, textContent: "章节要点" }, label] : []);
  const pages = {
    [`[data-e2e='player-container'].video_${id}`]: player,
    "[data-e2e='detail-video-info'] h1": captionNode("新手小白必看的手冲咖啡教程#手冲咖啡", ["#手冲咖啡"]),
  };
  const { recipeFor } = load({ host: "www.douyin.com", path: `/video/${id}`, find: (s) => pages[s] || null });
  const body = recipeFor("www.douyin.com").body();
  assert.equal(body, "新手小白必看的手冲咖啡教程#手冲咖啡\n章节要点：手冲的步骤包括选豆、研磨、注水。\n"
    + "00:04 咖啡豆选择与研磨：称取15克，磨成粉末状。\n00:54 注水过程：焖蒸30秒，分三段注水。\n01:44 成品展示");

  // Another video's panel (autoplay moved on) or no panel at all: the caption alone.
  delete pages[`[data-e2e='player-container'].video_${id}`];
  assert.equal(recipeFor("www.douyin.com").body(), "新手小白必看的手冲咖啡教程#手冲咖啡");
});

test("Douyin: a feed with nothing playing full-screen is not a page to read", () => {
  const { recipeFor } = load({ host: "www.douyin.com", path: "/jingxuan" });
  assert.equal(recipeFor("www.douyin.com").isDetail(), false);
});

test("Douyin: an article reads its heading and text from where the player would be", () => {
  const article = { innerText: "字节Agent三轮面经\n2026-10-15\n阅读需要1分钟\n\n三面后横向等了半个月" };
  const { recipeFor } = load({
    host: "www.douyin.com", path: "/article/7696750977537772260",
    find: (selector) => (selector === "[data-e2e='video-detail'] [class*='leftContainer']" ? article : null),
  });
  const douyin = recipeFor("www.douyin.com");
  assert.equal(douyin.isDetail(), true);
  assert.equal(douyin.title(), "字节Agent三轮面经");
  assert.match(douyin.body(), /三面后横向/);
});

test("Douyin: 收藏 grows inside a panel, not the window, and the scan walks the panel", async () => {
  // Thirty saves, ten rendered at first; one is an article. Captions carry
  // hashtags and line breaks.
  const rows = Array.from({ length: 30 }, (_, i) => {
    const kind = i === 7 ? "article" : "video";
    const anchor = { href: `https://www.douyin.com/${kind}/77000000000000000${String(i).padStart(2, "0")}` };
    const caption = { textContent: `第 ${i} 条\n讲 RAG #话题${i}#连写` };
    return { querySelector: (s) => (s === "a p" ? caption : s.startsWith("a[href") ? anchor : null) };
  });
  let top = 0;
  let loaded = 10;
  const panel = {
    style: { overflowY: "auto" },
    clientHeight: 800,
    get scrollHeight() { return loaded * 100; },
    get scrollTop() { return top; },
    set scrollTop(value) {
      top = Math.max(0, Math.min(value, loaded * 100 - 800));
      // Reaching the end loads the next ten.
      if (top + 800 >= loaded * 100 - 4 && loaded < rows.length) loaded += 10;
    },
  };
  const list = {
    style: {},
    parentElement: panel,
    querySelector: (s) => (s === "li" ? rows[0] : null),
    querySelectorAll: (s) => (s === "li" ? rows.slice(0, loaded) : []),
  };
  const { recipeFor, scanFolder } = load({
    host: "www.douyin.com", path: "/user/self", search: "?showTab=favorite_collection",
    find: (selector) => (selector === "[data-e2e='user-favorite-list']" ? list : null),
  });
  const spec = recipeFor("www.douyin.com").favorites;
  assert.equal(spec.isPage(), true);
  const { items } = await scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 });
  assert.equal(items.length, 30);
  assert.equal(items[0].title, "第 0 条 讲 RAG");
  assert.match(items[7].url, /\/article\//);
  assert.equal(items[0].folder, "抖音收藏");
});

test("TikTok: Favourites is saved when its icon turns yellow, and only for the video in view", () => {
  const button = (colour) => ({ querySelector: (s) => (s === "svg" ? { getAttribute: (n) => (n === "color" ? colour : null) } : null) });
  const item = (id) => ({ querySelector: (s) => (s === "[id^='xgwrapper-']" ? { id: `xgwrapper-0-${id}` } : null) });
  const here = item("7548816985082121477");
  const next = item("7715488618227272967");
  const { recipeFor } = load({
    host: "www.tiktok.com", path: "/@kodekloud/video/7548816985082121477",
    findAll: (selector) => (selector === "[data-e2e='recommend-list-item-container']" ? [here, next] : []),
  });
  const tiktok = recipeFor("www.tiktok.com");
  assert.equal(tiktok.isDetail(), true);
  assert.equal(tiktok.author(), "kodekloud");
  assert.equal(tiktok.saved(button("rgba(22, 24, 35, 1)")), false);
  assert.equal(tiktok.saved(button("#FACE15")), true);
  assert.equal(tiktok.savesPage({ closest: () => here }), true);
  assert.equal(tiktok.savesPage({ closest: () => next }), false);
});

test("TikTok: a Favourites card's caption comes out of its cover's alt text", async () => {
  const card = (id, alt) => {
    const anchor = { href: `https://www.tiktok.com/@kodekloud/video/${id}` };
    return { querySelector: (s) => (s.startsWith("img") ? { getAttribute: () => alt } : anchor) };
  };
  const nodes = [
    card("1", "KodeKloud 使用 KodeKloud 的 original sound - KodeKloud 创作的 From chains to graphs #LangGraph"),
    card("2", "Why RAG beats fine-tuning #ai created by Jam with AI with original sound - Jam"),
    card("3", "no template here"),
  ];
  const { recipeFor, scanFolder } = load({
    host: "www.tiktok.com", path: "/@me",
    findAll: (selector) => (selector === "[data-e2e='favorites-item']" ? nodes : []),
  });
  const spec = recipeFor("www.tiktok.com").favorites;
  const { items } = await scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 });
  assert.deepEqual(Array.from(items, (row) => row.title),
    ["From chains to graphs", "Why RAG beats fine-tuning", "no template here"]);
});

// GitHub, as seen on the live site (checked 2026-12).
test("GitHub: a repository is its README, filed under the repository's own address", () => {
  const readme = { innerText: "LLM\nA CLI tool and Python library for interacting with large language models" };
  // The sidebar is rendered twice, for wide and narrow screens.
  const topics = [{ textContent: "ai" }, { textContent: " llms " }, { textContent: "ai" }, { textContent: "llms" }];
  let label = "Star simonw/llm";
  const { recipeFor } = load({
    host: "github.com", path: "/simonw/llm/tree/main",
    title: "GitHub - simonw/llm: Access large language models from the command-line",
    find: (selector) => (selector === "article.markdown-body" ? readme
      : selector === "[data-testid='star-button']" ? { getAttribute: () => label } : null),
    findAll: (selector) => (selector === "a[href^='/topics/']" ? topics : []),
  });
  const github = recipeFor("github.com");
  assert.equal(github.isDetail(), true);
  assert.equal(github.url(), "https://github.com/simonw/llm");
  assert.equal(github.title(), "simonw/llm: Access large language models from the command-line");
  assert.equal(github.author(), "simonw");
  assert.match(github.body(), /CLI tool/);
  assert.deepEqual(Array.from(github.tags()), ["ai", "llms"]);
  // The button names what a click would do.
  assert.equal(github.saved(), false);
  label = "Unstar simonw/llm";
  assert.equal(github.saved(), true);
  assert.equal(github.savesPage(), true);
});

test("GitHub: a thread reads its opening post; pages GitHub keeps for itself are no repository", () => {
  const { recipeFor } = load({
    host: "github.com", path: "/simonw/llm/issues/1",
    title: "Initial design · Issue #1 · simonw/llm",
    find: (selector) => ({
      "[data-testid='issue-title'], bdi.js-issue-title": { textContent: " Initial design " },
      "[data-testid='issue-body-header-author'], a.author": { textContent: "simonw" },
      "[data-testid='issue-body'] .markdown-body, .comment-body": { innerText: "Initially this tool will let you run things against ChatGPT" },
    })[selector] || null,
  });
  const issue = recipeFor("github.com");
  assert.equal(issue.isDetail(), true);
  assert.equal(issue.url(), "");
  assert.equal(issue.title(), "Initial design");
  assert.equal(issue.author(), "simonw");
  assert.match(issue.body(), /ChatGPT/);
  assert.equal(issue.savesPage(), false);

  const pull = load({
    host: "github.com", path: "/simonw/llm/pull/1998/files",
    title: "Document how to build the docs by Eminence-bit · Pull Request #1998 · simonw/llm",
  }).recipeFor("github.com");
  assert.equal(pull.title(), "Document how to build the docs");

  for (const path of ["/topics/llm", "/settings/profile", "/simonw/llm/blob/main/README.md", "/simonw"]) {
    assert.equal(load({ host: "github.com", path }).recipeFor("github.com").isDetail(), false, path);
  }
});

test("GitHub: the Stars tab turns its pages and keeps each description", async () => {
  const row = (name, about) => {
    const anchor = { href: `https://github.com/${name.replace(/\s/g, "")}`, textContent: `\n  ${name}\n` };
    const description = about ? { textContent: `\n ${about} \n` } : null;
    return { querySelector: (s) => (s === "h3 a[href]" ? anchor : s === "p[itemprop='description']" ? description : null) };
  };
  const pages = [
    [row("bytedance / deer-flow", "A deep research framework"), row("simonw / llm", "")],
    [row("nanobrowser / nanobrowser", "Open-source AI agent for web automation")],
  ];
  let page = 0;
  const list = {
    querySelector: (s) => (s === "div.col-12" ? pages[page][0] : null),
    querySelectorAll: (s) => (s === "div.col-12" ? pages[page] : []),
  };
  const next = { textContent: " Next ", click: () => { page = 1; } };
  const { recipeFor, scanFolder } = load({
    host: "github.com", path: "/JaspinXu", search: "?tab=stars",
    find: (s) => (s === "#user-starred-repos" ? list : null),
    findAll: (s) => (s === "#user-starred-repos a" && page === 0 ? [next] : []),
  });
  const spec = recipeFor("github.com").favorites;
  assert.equal(spec.isPage(), true);
  const { items, pages: turned } = await scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 50 });
  assert.equal(turned, 2);
  assert.deepEqual(Array.from(items, (item) => item.title), [
    "bytedance/deer-flow: A deep research framework",
    "simonw/llm",
    "nanobrowser/nanobrowser: Open-source AI agent for web automation",
  ]);
  assert.equal(items[0].folder, "GitHub Stars");
});

test("Jianshu: the author is the first named profile link after the title", () => {
  const heading = { compareDocumentPosition: (node) => node.position };
  const links = [
    { textContent: "", position: 2 }, // the nav bar's avatar, before the title
    { textContent: "我自己", position: 2 }, // a named link before the title
    { textContent: " 简书会员小管家 ", position: 4 },
    { textContent: "金夕子", position: 4 }, // a recommended author further down
  ];
  const { recipeFor } = load({
    host: "www.jianshu.com", path: "/p/3fbf0ee501a7",
    find: (selector) => (selector === "h1" ? heading : null),
    findAll: (selector) => (selector === "a[href^='/u/']" ? links : []),
  });
  assert.equal(recipeFor("www.jianshu.com").author(), "简书会员小管家");
});

test("Reddit: an image post is its title, not the chrome around it", () => {
  const post = { getAttribute: (name) => ({ author: "chillinewman", "subreddit-name": "LocalLLaMA" })[name] ?? null };
  const { recipeFor, readPage } = load({
    host: "www.reddit.com", path: "/r/LocalLLaMA/comments/1yf4as0/minimax/",
    find: (selector) => ({
      "shreddit-post": post,
      "h1[slot=title]": { textContent: "MiniMax casually drops a way to replace expensive GPU memory" },
    })[selector] || null,
  });
  const reddit = recipeFor("www.reddit.com");
  const page = readPage(reddit);
  assert.equal(page.title, "MiniMax casually drops a way to replace expensive GPU memory");
  assert.equal(page.author, "chillinewman");
  assert.deepEqual(Array.from(page.tags), ["LocalLLaMA"]);
  assert.equal(page.text, "");
});

test("Medium: the story is its own paragraphs, without the banner and byline", () => {
  const paragraphs = [{ textContent: "Why Everyone is Doing Agents Wrong." }, { textContent: " Agents aren’t magic. " }];
  const tags = [{ textContent: "AI Agent" }, { textContent: "Technology" }, { textContent: "AI Agent" }];
  const { recipeFor } = load({
    host: "medium.com", path: "/@someone/why-everyone-is-doing-agents-wrong-f7e8703f83b5",
    find: (selector) => (selector === 'meta[name="author"]' ? { getAttribute: () => "Ignacio de Gregorio" } : null),
    findAll: (selector) => ({
      "article [data-selectable-paragraph]": paragraphs,
      "article a[href*='/tag/']": tags,
    })[selector] || [],
  });
  const medium = recipeFor("medium.com");
  assert.equal(medium.author(), "Ignacio de Gregorio");
  assert.deepEqual(Array.from(medium.tags()), ["AI Agent", "Technology"]);
  assert.equal(medium.body(), "Why Everyone is Doing Agents Wrong.\nAgents aren’t magic.");
});

test("YouTube: the description is the snippet, not the 更多 button or the chapters", () => {
  const scope = "ytd-watch-flexy:not([hidden]) #description-inline-expander";
  const { recipeFor } = load({
    host: "www.youtube.com", path: "/watch", search: "?v=aircAruvnKk",
    find: (selector) => (selector === `${scope} #snippet-text`
      ? { textContent: "What are the neurons, why are there layers?\nSeries: https://www.3blue1brown.com/topics/ne... …" }
      : null),
  });
  assert.equal(recipeFor("www.youtube.com").body(),
    "What are the neurons, why are there layers?\nSeries: https://www.3blue1brown.com/topics/ne...");
});

test("X: the focused post names its author and hashtags", () => {
  const { recipeFor } = load({
    host: "x.com", path: "/msl1945435/status/2129895263557099923",
    find: (selector) => (selector === "article[tabindex='-1'] [data-testid='User-Name'] a" ? { textContent: "مشاعل" } : null),
    findAll: (selector) => (selector.endsWith("a[href^='/hashtag/']") ? [{ textContent: "#Dubai" }, { textContent: "#Dubai" }] : []),
  });
  const x = recipeFor("x.com");
  assert.equal(x.author(), "مشاعل");
  assert.deepEqual(Array.from(x.tags()), ["Dubai"]);
  assert.equal(load({ host: "x.com", path: "/msl1945435/status/1" }).recipeFor("x.com").author(), "msl1945435");
});

test("Xiaohongshu: topics come from the description's hashtag links", () => {
  const { recipeFor } = load({
    host: "www.xiaohongshu.com", path: "/explore/6b176d370000000013008a72",
    findAll: (selector) => (selector.startsWith("#detail-desc a.tag")
      ? [{ textContent: "#热点" }, { textContent: " #新加坡生活 " }] : []),
  });
  assert.deepEqual(Array.from(recipeFor("www.xiaohongshu.com").tags()), ["热点", "新加坡生活"]);
});

test("Bilibili: a joint video's uploader comes first in its team", () => {
  const { recipeFor } = load({
    host: "www.bilibili.com", path: "/video/BV144CwzyEJC/",
    find: (selector) => (selector === ".membersinfo-upcard .staff-name" ? { textContent: "方山厨子Rex" } : null),
  });
  assert.equal(recipeFor("www.bilibili.com").author(), "方山厨子Rex");
});

test("Juejin and CSDN: a 收藏 that opens a folder picker waits for the folder", () => {
  // Both buttons only turn .active once a folder is chosen and confirmed; the
  // picker opening is not a save, and choosing takes a person a while.
  for (const [host, path, selector] of [
    ["juejin.cn", "/post/7716008835849732122", ".article-suspended-panel .panel-btn:has(.icon-collect)"],
    ["blog.csdn.net", "/blogdevteam/article/details/126135357", "#sidebar-collect"],
  ]) {
    let active = false;
    const button = { classList: { contains: (name) => name === "active" && active } };
    const { recipeFor } = load({ host, path, find: (s) => (s === selector ? button : null) });
    const recipe = recipeFor(host);
    assert.equal(recipe.saved(), false, host);
    active = true;
    assert.equal(recipe.saved(), true, host);
    assert.ok(recipe.saveWaitMs >= 60000, host);
  }
});
