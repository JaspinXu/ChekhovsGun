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
function load({ path = "/", host = "example.com", search = "", title = "", find = () => null, findAll = () => [], body = null, walk = [], contentType = "text/html", byId = {} } = {}) {
  const document = {
    getElementById: (id) => byId[id] || null,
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

/** A post as X lists it: its <time> link, its text, a quoted post, its author. */
function xArticle({ href = "/alice/status/123", said = ["RAG 的召回怎么做"], quoted = [], author = "Alice", tags = [], photo = "", longform = null, focused = false } = {}) {
  const box = { role: "link" };
  const article = {
    isConnected: true,
    matches: (s) => focused && s === "article[tabindex='-1']",
    contains: (node) => node === box,
    querySelector: (s) => {
      if (s === "a[href*='/status/'] time") return href ? { closest: () => ({ getAttribute: () => href }) } : null;
      if (s === "[data-testid='User-Name'] a") return author ? { textContent: author } : null;
      if (s === "[data-testid='tweetPhoto'] img") return photo ? { src: photo } : null;
      if (s === "[data-testid='article-cover-image']" && longform) {
        return { innerText: " Article", parentElement: { innerText: ` Article\n${longform.join("\n")}` } };
      }
      return article.state ? article.state(s) : null;
    },
    querySelectorAll: (s) => {
      if (s === "[data-testid=tweetText]") {
        return [
          ...said.map((t) => ({ textContent: t, closest: () => null })),
          ...quoted.map((t) => ({ textContent: t, closest: () => box })),
        ];
      }
      if (s === "[data-testid=tweetText] a[href^='/hashtag/']") return tags.map((t) => ({ textContent: `#${t}` }));
      return [];
    },
  };
  return article;
}
const X_POST = "div[role='article'][data-href], article[data-testid='tweet']";
const inPost = (article, extra = {}) => ({ isConnected: true, closest: (s) => (s === X_POST ? article : null), ...extra });

test("X: bookmark state is read from the post the click was on, even once X re-renders the button", () => {
  const { recipeFor } = load({ host: "x.com", path: "/home" });
  const x = recipeFor("x.com");
  let marked = false;
  const article = xArticle();
  article.state = (s) => (s === "[data-testid='removeBookmark']" ? (marked ? {} : null)
    : s === "[data-testid='bookmark']" ? (marked ? null : {}) : null);
  const button = inPost(article);
  assert.equal(x.saved(button), false, "read as the click lands");
  marked = true;
  button.isConnected = false;
  assert.equal(x.saved(button), true, "the swapped-out button still leads to its post");

  const focused = (testid) => load({ host: "x.com", path: "/bob/status/444",
    find: fromMap({ "article[tabindex='-1']": { querySelector: (s) => (s === `[data-testid='${testid}']` ? {} : null) } }) });
  assert.equal(focused("removeBookmark").recipeFor("x.com").saved(), true, "no click to go on: the focused post");
  assert.equal(focused("bookmark").recipeFor("x.com").saved(), false);
  assert.equal(load({ host: "x.com", path: "/bob/status/444" }).recipeFor("x.com").saved(), null);
});

test("X: a bookmark in a timeline saves that post, not the timeline; an ad saves nothing", () => {
  const { recipeFor, readSaved } = load({ host: "x.com", path: "/home", title: "Home / X" });
  const x = recipeFor("x.com");
  assert.equal(x.isDetail(), false);
  const article = xArticle({ said: ["RAG 的召回\n怎么做"], quoted: ["引用的那条"], tags: ["rag"], photo: "https://pbs.twimg.com/media/a.jpg" });
  const page = readSaved(x, inPost(article));
  assert.equal(page.url, "https://x.com/alice/status/123");
  assert.equal(page.title, "RAG 的召回 怎么做");
  assert.equal(page.author, "Alice");
  assert.equal(page.text, "RAG 的召回\n怎么做\n引用的那条", "the quoted post comes along after the post's own words");
  assert.deepEqual(Array.from(page.tags), ["rag"]);
  assert.equal(page.thumbnail, "https://pbs.twimg.com/media/a.jpg");
  assert.equal(x.savedItem(inPost(xArticle({ href: "" }))), null, "an ad has no address of its own");
  assert.equal(x.savedItem(inPost(xArticle({ href: "/alice/status/123/analytics" })))?.url, "https://x.com/alice/status/123");
  assert.equal(x.savedItem(inPost(xArticle({ said: [] }))).title, "Alice 的帖子", "a picture-only post is named by who posted it");
  const longform = x.savedItem(inPost(xArticle({ said: [], longform: ["写在大Bench时代", "随着agent的强大，coding经历了巨大的变动"] })));
  assert.equal(longform.title, "写在大Bench时代", "a long-form Article is named by its own title");
  assert.equal(longform.body, "写在大Bench时代\n随着agent的强大，coding经历了巨大的变动");
  assert.equal(x.savedItem({ closest: () => null }), null);
  assert.equal(x.savedItem(inPost(xArticle({ focused: true }))), null, "the post a page is about is read as the page");
});

test("X: a long-form Article's page is read from the Article, never from the page around it", () => {
  const focused = {
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const { recipeFor, readPage } = load({
    host: "x.com", path: "/LiEvancool/status/2129454753491058813",
    title: 'Eric on X: "Obsidian 手搓 AI 长期记忆" / X',
    find: fromMap({
      "article[tabindex='-1']": focused,
      "article[tabindex='-1'] [data-testid='twitter-article-title']": node("Obsidian 手搓 AI 长期记忆"),
      "article[tabindex='-1'] [data-testid='twitterArticleRichTextView']": { childNodes: [{ nodeType: 1, tagName: "H2", childNodes: [{ nodeType: 3, nodeValue: "一、跨工具入口的四个暗坑" }] }] },
    }),
  });
  const page = readPage(recipeFor("x.com"));
  assert.equal(page.title, "Obsidian 手搓 AI 长期记忆");
  assert.match(page.text, /跨工具入口的四个暗坑/);
  const root = { tagName: "BODY", parentElement: null, closest: () => null, querySelectorAll: () => [notice] };
  const notice = { tagName: "DIV", className: "", id: "", parentElement: root, closest: () => null, childNodes: [] };
  const words = { nodeType: 3, nodeValue: "To view keyboard shortcuts, press question mark. View keyboard shortcuts. ".repeat(3), parentElement: notice };
  notice.childNodes.push(words);
  const drawn = { querySelector: () => null, querySelectorAll: () => [] };
  const bare = load({ host: "x.com", path: "/bob/status/1", title: 'Bob on X: "a picture" / X', body: root, walk: [words],
    find: fromMap({ "article[tabindex='-1']": drawn }) });
  const read = bare.readPage(bare.recipeFor("x.com"));
  assert.equal(read.title, "a picture", "the tab title without its X dressing");
  assert.equal(read.text, "", "never the keyboard-shortcut notice");
  const early = load({ host: "x.com", path: "/bob/status/1", title: 'Bob on X: "a picture" / X' });
  const before = early.readPage(early.recipeFor("x.com"));
  assert.equal(before.title, "", "the post is not drawn yet: wait for it rather than read the tab title");
  assert.equal(before.text, "");
  const home = load({ host: "x.com", path: "/home", title: "Home / X" });
  assert.equal(home.readPage(home.recipeFor("x.com")).title, "Home", "only a post's page waits for its post");
});

test("X: the bookmarks scan keeps each post's text and author, not just a title", async () => {
  const posts = [xArticle({ href: "/alice/status/1", said: ["第一条"] }), xArticle({ href: "/bob/status/2", said: [], author: "Bob" })];
  posts.forEach((post, i) => {
    post.state = (s) => (s === "a[href*='/status/']:has(time), a[href*='/status/'][data-base-ui-tooltip-trigger]" ? { href: `https://x.com${i ? "/bob/status/2" : "/alice/status/1"}` } : null);
  });
  const column = { querySelectorAll: (s) => (s === X_POST ? posts : []) };
  const { recipeFor, scanFolder } = load({
    host: "x.com", path: "/i/history",
    find: fromMap({ "[data-testid='primaryColumn']": column }),
  });
  const spec = recipeFor("x.com").favorites;
  assert.equal(spec.isPage(), true);
  const { items } = await scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 });
  assert.deepEqual(Array.from(items, (item) => [item.url, item.title, item.author, item.text, item.folder]), [
    ["https://x.com/alice/status/1", "第一条", "Alice", "第一条", "X 书签"],
    ["https://x.com/bob/status/2", "Bob 的帖子", "Bob", "", "X 书签"],
  ]);
  const isPage = (path) => load({ host: "x.com", path }).recipeFor("x.com").favorites.isPage();
  assert.equal(isPage("/i/bookmarks"), true, "the old address");
  assert.equal(isPage("/i/bookmarks/1790"), true, "a bookmark folder");
  assert.equal(isPage("/i/history/likes"), false, "likes are not bookmarks");
  assert.equal(isPage("/home"), false);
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

test("code keeps its lines, prose does not get those of the page's source", () => {
  const text = (v) => ({ nodeType: 3, nodeValue: v });
  const node = (tagName, ...childNodes) => ({ nodeType: 1, tagName, childNodes });
  const { blockText } = load();
  const root = node("DIV",
    node("P", text("Install it,\n  then run\n the tests:")),
    node("PRE", node("CODE", text("npm install\r\n  "), node("SPAN", text("npm")), text(" test\n\n"), node("SPAN", text("npm run build")))),
    node("P", text("Done.")));
  assert.equal(blockText(root), "Install it, then run the tests:\nnpm install\nnpm test\nnpm run build\nDone.");
});

test("a picture or a formula inside a sentence leaves a gap, a script does not", () => {
  // "read that part" looks for the words on the page: the ones on either side of a formula do not touch there.
  const text = (v) => ({ nodeType: 3, nodeValue: v });
  const node = (tagName, ...childNodes) => ({ nodeType: 1, tagName, childNodes });
  const math = (cls, ...childNodes) => ({ ...node("SPAN", ...childNodes), getAttribute: (name) => (name === "class" ? cls : null) });
  const { blockText } = load();
  const root = node("DIV",
    node("P", text("作用力"), node("IMG"), text("与加速度"), math("ztext-math", node("SPAN", text("F=ma"))), text("成正比"), node("SCRIPT", text("x()")), text("。")),
    node("P", text("质量"), math("katex", text("m"), text("m")), text("不变"), node("svg", node("title", text("复制"))), node("IMG")));
  assert.equal(blockText(root), "作用力 与加速度 成正比。\n质量 不变");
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
  assert.deepEqual(Array.from(items, (row) => row.author), ["kodekloud", "kodekloud", "kodekloud"], "from the card's address");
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
  assert.equal(github.titleAlone(), true, "the title says what the repository is");
  assert.equal(load({ host: "github.com", path: "/simonw/llm", title: "GitHub - simonw/llm" })
    .recipeFor("github.com").titleAlone(), false, "no description: the README has to say it");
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

test("a scan started in the middle of a folder goes back to its first page", async () => {
  // Zhihu numbers its pages (markup checked 2026-12); GitHub has only Previous and Next.
  const card = (n) => {
    const anchor = { href: `https://www.zhihu.com/question/1/answer/${n}`, textContent: `回答 ${n}` };
    return { querySelector: (s) => (s.startsWith("a[") ? anchor : s === ".ContentItem-title" ? anchor : null) };
  };
  const pages = [[card(1), card(2)], [card(3)], [card(4)]];
  let page = 2;
  const go = (to) => () => { page = to; };
  const buttons = () => [
    { textContent: "上一页", disabled: page === 0, className: "PaginationButton", click: go(page - 1) },
    ...pages.map((_, i) => ({ textContent: String(i + 1), disabled: i === page, className: "PaginationButton", click: go(i) })),
    ...(page < 2 ? [{ textContent: "下一页", disabled: false, className: "PaginationButton-next", click: go(page + 1) }] : []),
  ];
  const zhihu = load({
    host: "www.zhihu.com", path: "/collection/722259049",
    find: (s) => (s === ".ContentItem" ? pages[page][0] : null),
    findAll: (s) => (s === ".ContentItem" ? pages[page] : /Pagination/.test(s) ? buttons() : []),
  });
  const found = await zhihu.scanFolder(zhihu.recipeFor("www.zhihu.com").favorites, { stepMs: 0, settleMs: 0, pageTimeoutMs: 50 });
  assert.deepEqual(Array.from(found.items, (item) => item.title), ["回答 1", "回答 2", "回答 3", "回答 4"]);
  assert.equal(found.pages, 3);

  const row = (name) => {
    const anchor = { href: `https://github.com/${name}`, textContent: name };
    return { querySelector: (s) => (s === "h3 a[href]" ? anchor : null) };
  };
  const stars = [[row("a/one")], [row("b/two")], [row("c/three")]];
  let at = 2;
  const list = {
    querySelector: (s) => (s === "div.col-12" ? stars[at][0] : null),
    querySelectorAll: (s) => (s === "div.col-12" ? stars[at] : []),
  };
  const github = load({
    host: "github.com", path: "/JaspinXu", search: "?tab=stars",
    find: (s) => (s === "#user-starred-repos" ? list : null),
    findAll: (s) => (s === "#user-starred-repos a" ? [
      ...(at > 0 ? [{ textContent: "Previous", click: () => { at -= 1; } }] : []),
      ...(at < 2 ? [{ textContent: "Next", click: () => { at += 1; } }] : []),
    ] : []),
  });
  const starred = await github.scanFolder(github.recipeFor("github.com").favorites, { stepMs: 0, settleMs: 0, pageTimeoutMs: 50 });
  assert.deepEqual(Array.from(starred.items, (item) => item.title), ["a/one", "b/two", "c/three"]);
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

/** A fake element tree for the list readers: closest / matches / querySelector(All) by selector. */
function tree({ matches = [], closest = {}, find = {}, findAll = {}, classes = [] } = {}) {
  return {
    matches: (s) => matches.includes(s),
    closest: (s) => {
      for (const [key, value] of Object.entries(closest)) if (s.split(/,\s*/).includes(key) || s === key) return value;
      return null;
    },
    querySelector: (s) => find[s] || null,
    querySelectorAll: (s) => findAll[s] || [],
    classList: { contains: (c) => classes.includes(c) },
    getAttribute: () => null,
  };
}

test("GitHub: a star in Trending or search saves that row's repository; the repository page's own star reads the page", () => {
  const { recipeFor, readSaved } = load({ host: "github.com", path: "/trending", title: "Trending repositories on GitHub today" });
  const github = recipeFor("github.com");
  const about = { textContent: "  Production-grade platform\n for agents ", closest: () => null };
  const row = tree({ findAll: { "p[itemprop='description'], p.col-9, p, .search-match": [{ textContent: "", closest: () => null }, about] } });
  const box = tree({ classes: [] });
  const form = { getAttribute: (n) => (n === "action" ? "/langbot-app/LangBot/star" : null) };
  const star = tree({ closest: { ".starring-container": box, "article": row, "form[action]": form } });
  const page = readSaved(github, star);
  assert.equal(page.url, "https://github.com/langbot-app/LangBot");
  assert.equal(page.title, "langbot-app/LangBot: Production-grade platform for agents");
  assert.equal(page.author, "langbot-app");
  assert.equal(page.text, "", "title only: the README comes when an explanation needs it");
  assert.equal(github.saved(star), false);
  box.classList.contains = (c) => c === "on";
  assert.equal(github.saved(star), true, "the container gains 'on' once starred");

  const icon = tree({ classes: ["octicon-star"] });
  const searchRow = tree({ find: { "h3 a[href]": { getAttribute: () => "/HKUDS/LightRAG" } } });
  const reactStar = tree({ closest: { "[class*='starButtonWrapper']": tree({ find: { svg: icon } }), "[data-testid='results-list'] > div": searchRow } });
  assert.equal(github.savedItem(reactStar).url, "https://github.com/HKUDS/LightRAG");
  assert.equal(github.saved(reactStar), false);
  icon.classList.contains = (c) => c === "octicon-star-fill";
  assert.equal(github.saved(reactStar), true);

  const own = tree({ matches: ["[data-testid='star-button']"], closest: { ".starring-container": box } });
  assert.equal(github.savedItem(own), null, "a repository's own page keeps its README");
});

test("YouTube: ticking a playlist from a feed card's menu saves that card's video", () => {
  const { recipeFor, readSaved } = load({ host: "www.youtube.com", path: "/", title: "YouTube" });
  const youtube = recipeFor("www.youtube.com");
  const card = tree({ find: {
    "a[href*='/watch?v='], a[href*='/shorts/']": { getAttribute: () => "/watch?v=xfSkRs4xvGw&pp=abc" },
    "a.ytLockupMetadataViewModelTitle": { textContent: " 第一次来到\n朝鲜首都 " },
    "a[href^='/@']": { textContent: "猛男阿凯" },
  } });
  const menu = tree({ closest: { "yt-lockup-view-model": card } });
  const row = el({ attrs: { "aria-pressed": "false" } });
  const page = readSaved(youtube, row, menu);
  assert.equal(page.url, "https://www.youtube.com/watch?v=xfSkRs4xvGw");
  assert.equal(page.title, "第一次来到 朝鲜首都");
  assert.equal(page.author, "猛男阿凯");
  assert.equal(page.thumbnail, "https://i.ytimg.com/vi/xfSkRs4xvGw/hqdefault.jpg");
  assert.equal(youtube.savedItem(row, tree({ closest: { "yt-lockup-view-model": card, "ytd-watch-metadata": {} } })), null,
    "this video's own controls read the page");
  const ad = { ...card, closest: (s) => (s.includes("ytd-ad-slot-renderer") ? {} : null) };
  assert.equal(youtube.savedItem(row, tree({ closest: { "ytd-rich-item-renderer": ad } })), null, "an ad");
  assert.equal(youtube.savedItem(row, null), null);
});

test("YouTube: of a card's menu, only 保存到“稍后观看” is a save, and never on the Watch later list itself", () => {
  const item = (label) => ({ textContent: label, matches: (s) => s === "yt-list-view-model[role=menu] button[role=menuitem]" });
  const guide = [{ textContent: " 稍后观看 " }];
  const home = load({ host: "www.youtube.com", path: "/", findAll: (s) => (s === "a[href='/playlist?list=WL']" ? guide : []) });
  const youtube = home.recipeFor("www.youtube.com");
  assert.ok(youtube.saveButtons.includes("yt-list-view-model[role=menu] button[role=menuitem]"));
  assert.equal(youtube.isSave(item("保存到“稍后观看”")), true);
  assert.equal(youtube.isSave(item("Save to Watch later")), true, "an English page");
  assert.equal(youtube.isSave(item("分享")), false, "the rest of the menu is ignored, hint and all");
  assert.equal(youtube.isSave(item("保存到播放列表")), false, "that one only opens the sheet");
  assert.equal(youtube.isSave({ matches: () => false }), true, "a sheet's toggle is judged as before");
  const list = load({ host: "www.youtube.com", path: "/playlist", search: "?list=WL" });
  assert.equal(list.recipeFor("www.youtube.com").isSave(item("从“稍后观看”中移除")), false, "on the list itself it removes");
});

test("Weibo: 收藏 in a post's own menu saves that post, wherever it is shown", () => {
  const words = (s) => ({ innerText: s, textContent: s });
  const attrs = (o) => ({ getAttribute: (n) => o[n] ?? null });
  const post = (texts, whole = []) => tree({
    find: {
      "a[class*='_time_'][href], .from a[href]": attrs({ href: "//weibo.com/2803301701/Rxyqm4EeI?refer_flag=1" }),
      "[class*='_name_']": { textContent: " 人民日报 " },
      "img[class*='_focusImg_'], [node-type='feed_list_media_prev'] img": attrs({ src: "https://wx4.example/a.jpg" }),
    },
    findAll: {
      "[class*='_wbtext_'], [node-type='feed_list_content']": texts.map(words),
      "[node-type='feed_list_content_full']": whole.map(words),
    },
  });
  const item = (label, on) => ({ ...tree({ closest: { article: on } }), textContent: label });
  const { recipeFor, readSaved, clickMeans } = load({ host: "weibo.com", path: "/rmrb", title: "@人民日报 的个人主页" });
  const weibo = recipeFor("weibo.com");
  assert.deepEqual(Array.from(weibo.saveButtons), ["article [class*='_more_'] .woo-pop-item-main", "a[action-type='feed_list_favorite']"]);
  for (const [label, saves] of [["收藏", true], [" 收藏\n", true], ["取消收藏", false], ["分享", false], ["取消关注", false]])
    assert.equal(clickMeans(weibo, item(label)), saves, label);

  const page = readSaved(weibo, item("收藏", post(["【#神舟天舟怎么区分#】四种飞船\n重磅“出镜”"])));
  assert.equal(page.url, "https://weibo.com/2803301701/Rxyqm4EeI");
  assert.equal(page.title, "【#神舟天舟怎么区分#】四种飞船 重磅“出镜”");
  assert.equal(page.author, "人民日报");
  assert.deepEqual(Array.from(page.tags), ["神舟天舟怎么区分"]);
  assert.equal(page.thumbnail, "https://wx4.example/a.jpg");

  const shared = weibo.savedItem(item("收藏", post(["说得对", "北京养犬新规公布：一户一犬，遛狗、乘电梯\n \u200b\u200b...展开"])));
  assert.equal(shared.title, "说得对");
  assert.equal(shared.body, "说得对\n北京养犬新规公布：一户一犬，遛狗、乘电梯…", "what it passes on is what it is about; 展开 is a link");
  assert.equal(weibo.savedItem(item("收藏", post([]))), null, "nothing written, nothing to file");
  assert.equal(weibo.savedItem(item("收藏", null)), null);

  // The older page of search results: the whole of a folded post is there, hidden, with its own link at the end.
  const found = weibo.savedItem(item("收藏", post(["四种飞船 展开c"], ["四种飞船 梦舟：新一代载人飞船O网页链接 收起d"])));
  assert.equal(found.body, "四种飞船 梦舟：新一代载人飞船");
});

test("Weibo: what was typed into its search is the q of s.weibo.com, topics without their marks", () => {
  const asked = (host, path, search) => load({ host, path, search }).recipeFor(host).searched();
  assert.equal(asked("s.weibo.com", "/weibo", "?q=" + encodeURIComponent("#神舟天舟#")).trim(), "神舟天舟");
  assert.equal(asked("s.weibo.com", "/realtime", "?q=" + encodeURIComponent("空气炸锅")), "空气炸锅");
  assert.equal(asked("s.weibo.com", "/top/summary", "?q=x"), "", "the trending list");
  assert.equal(asked("weibo.com", "/hot/weibo", "?q=x"), "");
});

test("Medium: the bookmark saves the story of its card, or the page's own; its icon says whether it was saved", () => {
  const outline = "M17.5 1.25C17.5 1.11739 17.4 1", filled = "M7.5 3.75C6.96957 3.75 6.4 3";
  const attrs = (o) => ({ getAttribute: (n) => o[n] ?? null });
  const card = tree({
    find: {
      h2: { textContent: "Breaking Bread:\n From Sourdough Starters" },
      h3: { textContent: "A slow Sunday" },
      "a[href]:has(h2)": attrs({ href: "/@countertop/breaking-bread-d0ef124bc0f8?source=search_post---1" }),
    },
    findAll: {
      "a[href^='/@']": [
        { textContent: "", querySelector: () => null },
        { textContent: "Dani", querySelector: () => null },
        { textContent: "Breaking Bread", querySelector: () => ({}) },
      ],
      img: ["resize:fill:20:20/face.jpeg", "resize:fill:80:53/a.jpeg", "resize:fill:160:107/a.jpeg"].map((src) => attrs({ src: `https://miro.example/v2/${src}` })),
    },
  });
  const button = (icon, on = null) => tree({ closest: { "article[data-testid='post-preview']": on }, find: { path: attrs({ d: icon }) } });
  const { recipeFor, readSaved } = load({ host: "medium.com", path: "/search", title: "Medium" });
  const medium = recipeFor("medium.com");
  const page = readSaved(medium, button(outline, card));
  assert.equal(page.url, "https://medium.com/@countertop/breaking-bread-d0ef124bc0f8");
  assert.equal(page.title, "Breaking Bread: From Sourdough Starters");
  assert.equal(page.author, "Dani");
  assert.equal(page.excerpt, "A slow Sunday");
  assert.equal(page.thumbnail, "https://miro.example/v2/resize:fill:160:107/a.jpeg");
  const at = (href) => medium.savedItem(button(outline, tree({ find: { h2: { textContent: "T" }, "a[href]:has(h2)": attrs({ href }) } })))?.url;
  assert.equal(at("https://dani.medium.com/sunday-toast-d0ef124bc0f8?source=x"), "https://dani.medium.com/sunday-toast-d0ef124bc0f8");
  assert.equal(at("https://itnext.io/rust-in-go-0a1b2c3d4e5f"), "https://itnext.io/rust-in-go-0a1b2c3d4e5f", "a publication on its own domain");
  assert.equal(at("/@countertop"), undefined, "a person is not a story");
  assert.equal(medium.savedItem(button(outline)), null, "the story's own bookmark reads the page");
  assert.equal(medium.savesPage(button(outline)), true);
  assert.equal(medium.savesPage(button(outline, card)), false);
  assert.equal(medium.saved(button(outline)), false);
  assert.equal(medium.saved(button(filled)), true, "saved already: the click only opens the lists");
  assert.equal(medium.saved(button("M1 1h2")), null, "a new icon says nothing");
});

test("Jianshu: of the … menu, only 收藏文章 is a save, whatever its class says under the mouse", () => {
  const { recipeFor, clickMeans, savedState } = load({ host: "www.jianshu.com", path: "/p/eb6f90db9b4f" });
  const jianshu = recipeFor("www.jianshu.com");
  const item = (label) => ({ ...el({ cls: "ant-dropdown-menu-item ant-dropdown-menu-item-active", box: [96, 38] }), textContent: label });
  assert.equal(savedState(item("收藏文章")), true, "why its words decide, and not its class");
  for (const [label, saves] of [["收藏文章", true], ["已收藏", false], ["收入专题", false], ["举报文章", false]])
    assert.equal(clickMeans(jianshu, item(label)), saves, label);
});

test("without words of its own a save button has to be watched, unless the recipe rules it out", () => {
  const { clickMeans } = load();
  assert.equal(clickMeans({}, {}), null);
  assert.equal(clickMeans({ isSave: () => true }, {}), null);
  assert.equal(clickMeans({ isSave: () => false }, {}), false);
});

test("TikTok: a 收藏 in the For You feed saves the video the overlay is showing", () => {
  const caption = {
    innerText: "Why RAG beats fine-tuning #ai #rag",
    textContent: "Why RAG beats fine-tuning #ai #rag",
    querySelectorAll: (s) => (s === "a" ? [{ textContent: "#ai" }, { textContent: "#rag" }] : []),
  };
  const overlay = (id, href) => tree({
    find: {
      "[data-more-menu-item-id]": { getAttribute: (n) => (n === "data-more-menu-item-id" ? id : null) },
      "a[data-e2e='video-author-avatar']": { getAttribute: (n) => (n === "href" ? href : null) },
      "[data-e2e='video-desc']": caption,
    },
  });
  const star = (shown) => tree({ closest: { "[data-e2e='anchoring-chrome-host']": shown } });
  const card = { querySelector: (s) => (s === "[id^='xgwrapper-']" ? { id: "xgwrapper-0-7716503428528180501" }
    : s === "video" ? { getAttribute: (n) => (n === "poster" ? "https://p16.example/cover.jpeg" : null) } : null) };
  const feed = load({
    host: "www.tiktok.com", path: "/foryou",
    findAll: (s) => (s === "[data-e2e='recommend-list-item-container']" ? [card] : []),
  });
  const tiktok = feed.recipeFor("www.tiktok.com");
  assert.equal(tiktok.isDetail(), false, "the feed itself is not one video");
  const page = feed.readSaved(tiktok, star(overlay("7716503428528180501", "/@lidaidai520")));
  assert.equal(page.url, "https://www.tiktok.com/@lidaidai520/video/7716503428528180501");
  assert.equal(page.author, "lidaidai520");
  assert.equal(page.title, "Why RAG beats fine-tuning");
  assert.deepEqual(Array.from(page.tags), ["ai", "rag"]);
  assert.equal(page.excerpt, "Why RAG beats fine-tuning #ai #rag");
  assert.equal(page.thumbnail, "https://p16.example/cover.jpeg");
  assert.equal(tiktok.savedItem(star(overlay("", "/@lidaidai520"))), null, "no id, nothing to file it under");
  assert.equal(tiktok.savedItem(star(null)), null, "the older layout: the card's own button, read as before");
  const detail = load({ host: "www.tiktok.com", path: "/@lidaidai520/video/7716503428528180501" });
  assert.equal(detail.recipeFor("www.tiktok.com").savedItem(star(overlay("1", "/@x"))), null, "a video's own page is read as the page");
});

test("TikTok: a video opened from a profile's grid is read from its layer, not the profile behind it", () => {
  const desc = {
    innerText: "overlay made by me #overlays",
    textContent: "overlay made by me #overlays",
    querySelectorAll: (s) => (s === "a" ? [{ textContent: "#overlays" }] : []),
  };
  let shown = desc;
  const { recipeFor, readPage } = load({
    host: "www.tiktok.com", path: "/@kvyx72clips/video/7712460948086279430", title: "Jaspin (@jaspin234) | TikTok",
    find: (s) => (s === "[data-e2e='browse-video-desc']" ? shown
      : s === "a[href*='/7712460948086279430'] img" ? { getAttribute: (n) => (n === "src" ? "https://p16.example/cover.jpeg" : null) }
      : s === "meta[property='og:image']" ? { getAttribute: () => "https://p16.example/avatar.jpeg" } : null),
  });
  const tiktok = recipeFor("www.tiktok.com");
  const page = readPage(tiktok);
  assert.equal(page.title, "overlay made by me");
  assert.equal(page.thumbnail, "https://p16.example/cover.jpeg", "the grid's cover, not the profile's avatar");
  assert.equal(page.author, "kvyx72clips");
  assert.deepEqual(Array.from(page.tags), ["overlays"]);
  shown = { innerText: "", textContent: "", querySelectorAll: () => [] };
  assert.equal(tiktok.title(), "kvyx72clips 的视频", "no caption: never the profile's name");
  assert.ok(tiktok.saveButtons.includes("button:has([data-e2e='browse-favorite-icon'])"));
  // The layer's icon keeps its colour on the path (checked 2026-12).
  const icon = (fill, style) => ({
    querySelector: (s) => (s === "svg" ? {
      getAttribute: () => null, style: { color: style },
      querySelector: (p) => (p === "path" ? { getAttribute: (n) => (n === "fill" ? fill : null) } : null),
    } : null),
  });
  assert.equal(tiktok.saved(icon("#FACE15", "rgb(0, 0, 0)")), true);
  assert.equal(tiktok.saved(icon("currentColor", "rgba(255, 255, 255, 0.9)")), false);
});

test("TikTok: a video opened from the search results is read from the overlay over them, not from the search", () => {
  const caption = (s) => ({ innerText: s, textContent: s, querySelectorAll: (q) => (q === "a" ? [...s.matchAll(/#\w+/g)].map(([t]) => ({ textContent: t })) : []) });
  let user = "groovyfoodiess", said = caption("Soy garlic wings #airfryer");
  const overlay = tree();
  overlay.querySelector = (s) => (s === "a[data-e2e='video-author-avatar']" ? { getAttribute: () => `/@${user}` }
    : s === "[data-e2e='video-desc']" ? said : null);
  const { recipeFor, readPage } = load({
    host: "www.tiktok.com", path: "/@groovyfoodiess/video/7393478402948336938", search: "?q=air%20fryer%20wings",
    title: "Find 'air fryer wings' on TikTok | TikTok Search",
    find: (s) => (s === "[data-e2e='anchoring-chrome-host']" ? overlay
      : s === "a[href*='/7393478402948336938'] img" ? { getAttribute: (n) => (n === "src" ? "https://p16.example/cover.jpeg" : null) } : null),
  });
  const tiktok = recipeFor("www.tiktok.com");
  const page = readPage(tiktok);
  assert.equal(page.title, "Soy garlic wings");
  assert.equal(page.url, "https://www.tiktok.com/@groovyfoodiess/video/7393478402948336938", "without what was searched");
  assert.equal(page.author, "groovyfoodiess");
  assert.deepEqual(Array.from(page.tags), ["airfryer"]);
  assert.equal(page.thumbnail, "https://p16.example/cover.jpeg");
  said = null;
  assert.equal(tiktok.title(), "groovyfoodiess 的视频", "no caption: never the search");
  user = "someoneelse";
  said = caption("The video before this one");
  assert.notEqual(tiktok.title(), "The video before this one", "the address has moved on, the overlay has not yet");
});

/**
 * A post in X's newer layout (checked 2026-12): no data-testid anywhere. The
 * post is div[role=article] with its own path in data-href; words are
 * div[dir=auto] blocks outside links; a quoted post sits in an
 * [data-slot=embedded-tweet-frame]; the bookmark is a [data-engagement-action]
 * button whose aria-pressed flips.
 */
function xNewPost({ href = "/alice/status/9", said = ["新版的帖子正文"], more = false, quoted = [], author = "Alice",
  tags = [], card = null, pressed = "false", section = [], labelledby = null } = {}) {
  const frame = { kind: "frame" };
  const authorCard = { kind: "section" };
  const word = (t, where = null) => ({
    textContent: t + (more ? "Show more" : ""),
    closest: (s) => (s === "[data-slot='embedded-tweet-frame']" && where === frame ? frame
      : s === "section" && where === authorCard ? authorCard : null),
    cloneNode: () => ({ textContent: t, querySelectorAll: () => [] }),
  });
  const words = [...said.map((t) => word(t)), ...quoted.map((t) => word(t, frame)), ...section.map((t) => word(t, authorCard))];
  const name = { textContent: author, closest: () => null };
  const links = card ? [{ innerText: ["Article", ...card].join("\n"), getAttribute: () => href, closest: () => null }] : [];
  const button = { getAttribute: (n) => (n === "aria-pressed" ? pressed : null) };
  const post = {
    isConnected: true,
    getAttribute: (n) => (n === "data-href" ? href : n === "aria-labelledby" ? labelledby : null),
    matches: () => false,
    contains: (node) => node === frame || node === authorCard,
    querySelector: (s) => (s === "[data-engagement-action='bookmark'] button[aria-pressed]" ? button : null),
    querySelectorAll: (s) => {
      if (s === "div[dir='auto']") return words;
      if (s === "a[href^='/'] div[dir='auto']") return [name];
      if (s === "a[href*='/status/']") return links;
      if (s === "div[dir='auto'] a[href^='/hashtag/']") return tags.map((t) => ({ textContent: `#${t}`, closest: () => null }));
      return [];
    },
  };
  return { post, button };
}

test("X (new layout): a bookmark in a timeline saves that post, its words, author and quote", () => {
  const { recipeFor } = load({ host: "x.com", path: "/home", title: "Home / X" });
  const x = recipeFor("x.com");
  const { post } = xNewPost({ said: ["RAG 的召回", "怎么做"], quoted: ["引用的那条"], tags: ["rag"], more: true });
  const item = x.savedItem(inPost(post));
  assert.equal(item.url, "https://x.com/alice/status/9");
  assert.equal(item.title, "RAG 的召回 怎么做", "the Show more button is not part of the words");
  assert.equal(item.author, "Alice");
  assert.equal(item.body, "RAG 的召回\n怎么做\n引用的那条");
  assert.deepEqual(Array.from(item.tags), ["rag"]);
  const article = x.savedItem(inPost(xNewPost({ said: [], card: ["Software Ate the World", "Even typing this"] }).post));
  assert.equal(article.title, "Software Ate the World", "a long-form Article card is named by its title");
  assert.equal(x.savedItem(inPost(xNewPost({ said: [], href: "" }).post)), null);
  assert.equal(x.savedItem(inPost(xNewPost({ said: ["正文"], section: ["作者简介"] }).post)).body, "正文",
    "the author card under an Article is not the post");
});

test("X (new layout): a post that names its text part is read from that part, once", () => {
  const { recipeFor } = load({ host: "x.com", path: "/home", byId: { "_r_1_-text": { textContent: "只读这一段" } } });
  const x = recipeFor("x.com");
  // The div[dir=auto] blocks around it (a video's source label, the text again) are not read twice.
  const { post } = xNewPost({ said: ["只读这一段", "C5N"], quoted: ["引用的那条"], labelledby: "_r_1_-author _r_1_-time _r_1_-text" });
  const item = x.savedItem(inPost(post));
  assert.equal(item.title, "只读这一段");
  assert.equal(item.body, "只读这一段\n引用的那条");
});

test("X (new layout): the bookmark's state is its aria-pressed, read from the post clicked", () => {
  const { recipeFor } = load({ host: "x.com", path: "/home" });
  const x = recipeFor("x.com");
  const off = xNewPost({ pressed: "false" });
  assert.equal(x.saved(inPost(off.post)), false);
  const on = xNewPost({ pressed: "true" });
  assert.equal(x.saved(inPost(on.post)), true, "already bookmarked: clicking it un-bookmarks, never a save");
  assert.ok(x.saveButtons.includes("[data-engagement-action='bookmark'] button"));
});

test("a scan stops when you leave the folder, and keeps only what the folder listed", async () => {
  const card = (id) => {
    const anchor = { href: `https://www.xiaohongshu.com/explore/${id}`, textContent: id };
    return { querySelector: () => anchor };
  };
  const at = { path: "/user/profile/me" };
  // Discover has the same cards as the 收藏 tab, and no tab to scope the scan to.
  const findAll = (selector) => (selector.includes("note") ? (at.path === "/explore" ? [card("feedA")] : [card("mine")]) : []);
  const tab = { textContent: "收藏", querySelectorAll: findAll, querySelector: (s) => findAll(s)[0] || null, getBoundingClientRect: () => ({ height: 400 }) };
  const page = load({ host: "www.xiaohongshu.com", findAll, find: (s) => findAll(s)[0] || null });
  const spec = {
    ...page.recipeFor("www.xiaohongshu.com").favorites,
    isPage: () => at.path === "/user/profile/me",
    scope: () => (at.path === "/user/profile/me" ? tab : null),
    row: undefined,
    title: undefined,
  };
  const { items, left } = await page.scanFolder(spec, {
    stepMs: 0, settleMs: 0, pageTimeoutMs: 0, onProgress: () => { at.path = "/explore"; },
  });
  assert.deepEqual(Array.from(items, (item) => item.url), ["https://www.xiaohongshu.com/explore/mine"]);
  assert.equal(left, true);
  at.path = "/user/profile/me";
  assert.equal((await page.scanFolder(spec, { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 })).left, false);
});

test("a list redrawn between two pages is not taken for leaving", async () => {
  const anchor = { href: "https://example.com/1", textContent: "one" };
  const row = { querySelector: () => anchor };
  const { scanFolder } = load({ findAll: () => [row], find: () => row });
  const answers = [true, true, false]; // gone for one look, then back
  const { items, left } = await scanFolder(
    { item: "li", link: "a", folder: "f", isPage: () => (answers.length ? answers.shift() : true) },
    { stepMs: 0, settleMs: 0, pageTimeoutMs: 0 });
  assert.deepEqual([items.length, left], [1, false]);
});

test("what was typed into a site's own search is read from its results page, and nowhere else", () => {
  const typed = (host, path, search = "") => load({ host, path, search }).recipeFor(host).searched().replace(/\s+/g, " ").trim();
  const word = "%E7%BA%A2%E7%83%A7%E8%82%89";
  const twice = "%25E7%25BA%25A2%25E7%2583%25A7%25E8%2582%2589";
  assert.equal(typed("search.bilibili.com", "/all", `?keyword=${word}&from_source=web_search`), "红烧肉");
  assert.equal(typed("search.bilibili.com", "/video", `?keyword=${word}`), "红烧肉");
  assert.equal(typed("www.bilibili.com", "/", "?keyword=x"), "");
  assert.equal(typed("www.youtube.com", "/results", "?search_query=react+hooks"), "react hooks");
  assert.equal(typed("www.douyin.com", `/jingxuan/search/${word}`, "?aid=1"), "红烧肉");
  assert.equal(typed("www.douyin.com", `/search/${word}`), "红烧肉");
  assert.equal(typed("www.douyin.com", "/jingxuan"), "");
  assert.equal(typed("www.xiaohongshu.com", "/search_result_ai", `?keyword=${twice}&source=web`), "红烧肉", "encoded twice there");
  assert.equal(typed("www.xiaohongshu.com", "/search_result", "?keyword=100%25%E6%A3%89"), "100%棉", "and a % survives once");
  assert.equal(typed("www.zhihu.com", "/search", `?type=content&q=${word}`), "红烧肉");
  assert.equal(typed("www.tiktok.com", "/search/video", "?q=react%20hooks"), "react hooks");
  assert.equal(typed("juejin.cn", "/search", "?query=react%20hooks"), "react hooks");
  assert.equal(typed("www.jianshu.com", "/search", `?q=${word}`), "红烧肉");
  assert.equal(typed("medium.com", "/search", "?q=react%20hooks"), "react hooks");
});

test("a site's search operators are not what is looked for, nor is a search for code", () => {
  const typed = (host, search) => load({ host, path: "/search", search }).recipeFor(host).searched().replace(/\s+/g, " ").trim();
  assert.equal(typed("github.com", "?q=pdf+parser+language%3APython+stars%3A%3E100&type=repositories"), "pdf parser");
  assert.equal(typed("github.com", "?q=topic%3A%22state+machine%22+ui"), "ui");
  assert.equal(typed("github.com", "?q=useEffect&type=code"), "", "a line of code, not a project");
  assert.equal(typed("x.com", "?q=react+hooks+from%3Asomeone+since%3A2026-01-01&src=typed_query"), "react hooks");
});
