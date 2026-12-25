/** The sites' own lists of favourites (lists.js), on answers shaped like the live ones (checked 2026-12). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SOURCE = readFileSync(new URL("../lists.js", import.meta.url), "utf-8");
const plain = (value) => JSON.parse(JSON.stringify(value));

/** lists.js with `answer(url)` for a network; a status in place of a body is a refusal. */
function load(answer, location = { search: "", pathname: "/" }) {
  const asked = [];
  const sandbox = {
    location, URL, URLSearchParams, AbortSignal, setTimeout,
    ChekhovsGunRecipes: {
      blockText: (node) => node.text, cut: (text, n) => String(text ?? "").slice(0, n),
      RECIPES: [{ name: "github", favorites: { item: "row", link: "link", title: (row) => row.title, folder: () => "GitHub Stars" } }],
    },
    DOMParser: class {
      parseFromString(html) {
        return {
          body: { text: html.replace(/<\/p>/g, "\n").replace(/<[^>]+>/g, "").trim() },
          querySelector: () => ({ content: (html.match(/user-login" content="([^"]*)"/) || [])[1] }),
          querySelectorAll: (selector) => (selector.endsWith("row")
            ? [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map(([, name]) => ({ title: name, querySelector: () => ({ getAttribute: () => `/${name}` }) }))
            : [...html.matchAll(/<a href="(.*?)">(.*?)<\/a>/g)].map(([, href, textContent]) => ({ textContent, getAttribute: () => href }))),
        };
      }
    },
    fetch: async (url, init) => {
      asked.push([url, init]);
      const body = answer(url); // may throw: no network
      const status = typeof body === "number" ? body : 200;
      return { status, ok: status < 400, json: async () => body, text: async () => body };
    },
  };
  sandbox.self = sandbox;
  vm.runInNewContext(SOURCE, sandbox);
  return { lists: sandbox.ChekhovsGunLists, asked };
}

/** Everything a site lists, saved by a worker that knows none of it. */
async function collect(name, answer, options = {}) {
  const { lists, asked } = load(answer);
  const rows = [];
  const count = await lists.collect(name, {
    pauseMs: 0, save: async (some) => { rows.push(...some); return { ok: true, added: some.length, itemCount: rows.length }; }, ...options,
  });
  return { count: plain(count), rows: plain(rows), asked };
}

const video = (n, more = {}) => ({ type: 2, attr: 0, bvid: `BV${n}`, title: `视频 ${n}`, intro: "简介", cover: "http://i0.hdslb.com/a.jpg", upper: { name: "UP" }, fav_time: 1700000000 + n, ...more });

test("Bilibili: every folder and page, each video once, what is gone counted", async () => {
  const pages = {
    "1:1": { has_more: true, medias: [video(1), video(2, { intro: "-" })] },
    "1:2": { has_more: false, medias: [video(3), video(4, { attr: 9, title: "已失效视频" })] },
    "2:1": { has_more: false, medias: [video(1), video(5, { type: 12 })] },
    "3:1": { has_more: false, medias: null },
  };
  const { count, rows, asked } = await collect("bilibili", (url) => {
    if (url.includes("/nav")) return { code: 0, data: { mid: 7 } };
    if (url.includes("list-all")) return { code: 0, data: { list: [{ id: 1, media_count: 4 }, { id: 2, media_count: 3 }, { id: 3, media_count: 0 }] } };
    const query = new URL(url).searchParams;
    const id = query.get("media_id");
    return { code: 0, data: { info: { title: `夹 ${id}`, media_count: [0, 4, 3, 0][id] }, ...pages[`${query.get("media_id")}:${query.get("pn")}`] } };
  });
  assert.deepEqual(rows.map((row) => row.url.split("/").pop()), ["BV1", "BV2", "BV3"]);
  assert.deepEqual(rows[0], {
    url: "https://www.bilibili.com/video/BV1", title: "视频 1", author: "UP", excerpt: "简介",
    thumbnail: "https://i0.hdslb.com/a.jpg", folder: "夹 1", saved_at: 1700000001,
  });
  assert.equal(rows[1].excerpt, "", "a dash is an intro left empty");
  // Folder 2 counts three and lists two: the third is gone from the site.
  assert.deepEqual([count.added, count.seen, count.gone, count.total], [3, 7, 3, 7]);
  assert.ok(asked.every(([, init]) => init.credentials === "include"));
});

test("Zhihu: the whole post with its day; deleted answers are what the folder counts and the list leaves out", async () => {
  const items = [
    { created: "2025-10-03T14:25:22+08:00", content: { type: "answer", url: "https://www.zhihu.com/question/1/answer/2", question: { title: "怎么学" }, author: { name: "甲" }, content: "<p>先看书。</p><p>再动手。</p>" } },
    { created: "2025-10-02T00:00:00+08:00", content: { type: "article", url: "https://zhuanlan.zhihu.com/p/3", title: "一篇文章", author: { name: "乙" }, content: "<p>正文</p>" } },
    { created: "2025-10-01T00:00:00+08:00", content: { type: "pin", url: "https://www.zhihu.com/pin/4", author: { name: "丙" }, content: [{ type: "text", content: "<p>一个想法</p><p>第二行</p>" }, { type: "image" }] } },
    { created: "2025-09-01T00:00:00+08:00", content: { type: "answer", url: "http://example.com/x", content: "" } },
  ];
  const { count, rows } = await collect("zhihu", (url) => {
    if (url.endsWith("/me")) return { url_token: "me" };
    if (url.includes("/people/me/collections")) return { data: [{ id: 9, title: "默认", item_count: 26 }], paging: { is_end: true, totals: 1 } };
    // The first page came back empty: everything on it was deleted.
    return url.includes("offset=0&") ? { data: [], paging: { is_end: false, totals: 26 } } : { data: items, paging: { is_end: true, totals: 26 } };
  });
  assert.deepEqual(rows[0], {
    url: "https://www.zhihu.com/question/1/answer/2", title: "怎么学", author: "甲", text: "先看书。\n再动手。", excerpt: "先看书。\n再动手。",
    folder: "默认", saved_at: Date.parse("2025-10-03T14:25:22+08:00") / 1000,
  });
  assert.deepEqual(rows.map((row) => row.title), ["怎么学", "一篇文章", "一个想法"]);
  assert.deepEqual([count.added, count.seen, count.gone, count.total], [3, 26, 23, 26]);
});

test("GitHub: who you are from its own page, your stars from the public address, without your sign-in", async () => {
  const star = (n) => ({ starred_at: "2024-01-02T00:00:00Z", repo: { html_url: `https://github.com/o/r${n}`, full_name: `o/r${n}`, description: n ? " A  tool " : null, owner: { login: "o" }, topics: ["cli"] } });
  const { count, rows, asked } = await collect("github", (url) => {
    if (url === "https://github.com/stars") return '<meta name="user-login" content="me">';
    // Private repositories are left out of the public list; your own page has them.
    if (url === "https://github.com/me?tab=stars&type=private") return '<h3>o/secret</h3><h3>o/r3</h3><a href="https://github.com/me?after=x&tab=stars&type=private"> Next </a>';
    if (url.startsWith("https://github.com/me")) return '<h3>o/secret2</h3><a href="/me">Previous</a>';
    return url.endsWith("page=1") ? Array.from({ length: 100 }, (_, n) => star(n)) : [star(100)];
  });
  assert.equal(count.added, 103, "one that is on both lists is saved once");
  assert.deepEqual(rows.slice(-2), [{ url: "https://github.com/o/secret", title: "o/secret", folder: "GitHub Stars" }, { url: "https://github.com/o/secret2", title: "o/secret2", folder: "GitHub Stars" }]);
  assert.equal(rows[0].title, "o/r0");
  assert.deepEqual(rows[1], { url: "https://github.com/o/r1", title: "o/r1: A tool", author: "o", tags: ["cli"], folder: "GitHub Stars", saved_at: 1704153600 });
  assert.equal(asked[1][0], "https://api.github.com/users/me/starred?per_page=100&page=1");
  assert.deepEqual(asked.map(([, init]) => init.credentials), ["include", "omit", "omit", "include", "include"]);
});

test("a site that does not know you says so, however it says it", async () => {
  const nobody = { bilibili: () => ({ code: -101 }), zhihu: () => 401, github: () => '<meta name="user-login" content="">' };
  for (const [name, answer] of Object.entries(nobody)) {
    await assert.rejects(collect(name, answer), (error) => error.signedOut === true, name);
  }
});

test("a list that stops halfway says how far it got", async () => {
  await assert.rejects(collect("bilibili", (url) => {
    if (url.includes("pn=2")) return 412;
    return { code: 0, data: { info: { title: "夹", media_count: 80 }, has_more: true, medias: [video(1)] } };
  }, { folder: "1" }), (error) => !error.signedOut && error.count.added === 1 && error.count.total === 80);
});

test("a hiccup gets one more try; a refusal does not", async () => {
  const list = { code: 0, data: { has_more: false, medias: [video(1)] } };
  const once = (first) => { let n = 0; return () => { n += 1; if (n > 1) return list; if (first instanceof Error) throw first; return first; }; };
  for (const first of [502, 429, new TypeError("Failed to fetch")]) {
    const { count, asked } = await collect("bilibili", once(first), { folder: "1" });
    assert.deepEqual([count.added, asked.length], [1, 2], String(first));
  }
  for (const always of [502, 403, 412]) { // 412: Bilibili asking to slow down
    const { lists, asked } = load(() => always);
    await assert.rejects(lists.collect("bilibili", { pauseMs: 0, folder: "1", save: async () => ({}) }), new RegExp(`HTTP ${always}`));
    assert.equal(asked.length, always === 502 ? 2 : 1);
  }
});

test("the folder a page shows is only named where its list is the whole of it", () => {
  const here = (name, address) => { const { pathname, search } = new URL(address); return load(() => null, { pathname, search }).lists.here(name); };
  assert.equal(here("bilibili", "https://space.bilibili.com/7/favlist?fid=123&ftype=create"), "123");
  assert.equal(here("bilibili", "https://space.bilibili.com/7/favlist?fid=123&ftype=collect&ctype=21"), "");
  assert.equal(here("bilibili", "https://space.bilibili.com/7/favlist"), "");
  assert.equal(here("zhihu", "https://www.zhihu.com/collection/88?page=2"), "88");
  assert.equal(here("github", "https://github.com/octo?tab=stars"), "octo");
  assert.equal(here("github", "https://github.com/octo?tab=stars&q=rust"), "", "a filtered view is scrolled");
  assert.equal(here("xiaohongshu", "https://www.xiaohongshu.com/user/profile/1?tab=fav"), "");
});

test("one request at a time, with a pause between them", async () => {
  const at = [];
  await collect("bilibili", (url) => { at.push(Date.now()); return { code: 0, data: { has_more: url.includes("pn=1"), medias: [] } }; }, { folder: "1", pauseMs: 60 });
  assert.ok(at[1] - at[0] >= 55, String(at[1] - at[0]));
});
