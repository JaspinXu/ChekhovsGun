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
function load({ path = "/", host = "example.com", find = () => null } = {}) {
  const document = {
    body: null,
    title: "",
    querySelector: find,
    querySelectorAll: () => [],
  };
  const sandbox = {
    self: {},
    document,
    location: { pathname: path, hostname: host, href: `https://${host}${path}`, search: "" },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4 },
    setTimeout,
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
