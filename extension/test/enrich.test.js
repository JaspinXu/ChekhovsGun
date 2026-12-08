/**
 * Filling in a title-only Bilibili save for the explanation: which saves
 * qualify, which requests go out (and with which cookies), and what comes back.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { canEnrich, fetchBilibili, parseSubtitle, pickTrack } from "../engine/enrich.js";

const titleOnly = (source, sourceId) => ({ item: { source, sourceId, title: "t" }, chunks: [{ kind: "title", text: "t" }] });

test("only a title-only Bilibili video with a BV id qualifies", () => {
  assert.equal(canEnrich(titleOnly("bilibili", "BV11M4y1k7de")), true);
  assert.equal(canEnrich(titleOnly("bilibili", "4d5bb53259ed2cfb")), false, "a hashed address is not a video");
  assert.equal(canEnrich(titleOnly("youtube", "dQw4w9WgXcQ")), false);
  const filled = titleOnly("bilibili", "BV11M4y1k7de");
  filled.chunks.push({ kind: "description", text: "简介" });
  assert.equal(canEnrich(filled), false, "it already has something to say");
});

test("pickTrack prefers a human Chinese track, then any human one, then AI Chinese", () => {
  const ai = { lan: "ai-zh", ai_status: 2 };
  const humanEn = { lan: "en-US", ai_status: 0 };
  const humanZh = { lan: "zh-CN", ai_status: 0 };
  const aiEn = { lan: "ai-en", ai_status: 2 };
  assert.equal(pickTrack([ai, humanEn, humanZh]), humanZh);
  assert.equal(pickTrack([ai, humanEn]), humanEn);
  assert.equal(pickTrack([aiEn, ai]), ai);
  assert.equal(pickTrack([]), null);
  assert.equal(pickTrack(undefined), null);
});

test("parseSubtitle keeps timed lines and drops empty ones", () => {
  assert.deepEqual(parseSubtitle({ body: [
    { from: 0.34, to: 2.83, content: " 第一句 " },
    { from: 3, to: 4, content: "" },
    { from: "5.5", to: 7, content: "第三句" },
  ] }), [{ text: "第一句", start: 0.34, end: 2.83 }, { text: "第三句", start: 5.5, end: 7 }]);
  assert.deepEqual(parseSubtitle(null), []);
});

/** A scripted Bilibili: every request is recorded with its options. */
function site({ view, player, subtitle, failPlayer = false }) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, credentials: init.credentials });
    const reply = (data) => ({ ok: true, status: 200, json: async () => data });
    if (url.includes("/x/web-interface/view")) return reply(view);
    if (url.includes("/x/player/wbi/v2")) {
      if (failPlayer) throw new TypeError("Failed to fetch");
      return reply(player);
    }
    return reply(subtitle);
  };
  return { calls, fetchImpl };
}
const VIEW = { code: 0, data: { aid: 9, cid: 10, title: "标题", desc: "简介正文", duration: 120, owner: { name: "UP 主" } } };

test("fetchBilibili reads the description and the best subtitle track, sending the cookie only to the API", async () => {
  const { calls, fetchImpl } = site({
    view: VIEW,
    player: { code: 0, data: { subtitle: { subtitles: [{ lan: "ai-zh", ai_status: 2, subtitle_url: "//aisubtitle.hdslb.com/bfs/x.json?auth_key=1" }] } } },
    subtitle: { body: [{ from: 1, to: 2, content: "字幕一句" }] },
  });
  const found = await fetchBilibili("BV11M4y1k7de", { fetchImpl });
  assert.deepEqual(found, {
    title: "标题", author: "UP 主", description: "简介正文", duration: 120,
    segments: [{ text: "字幕一句", start: 1, end: 2 }],
  });
  assert.deepEqual(calls.map((c) => [new URL(c.url).host, c.credentials]), [
    ["api.bilibili.com", "include"],
    ["api.bilibili.com", "include"],
    ["aisubtitle.hdslb.com", "omit"],
  ]);
  assert.match(calls[1].url, /aid=9&cid=10&bvid=BV11M4y1k7de/);
  assert.equal(calls[2].url, "https://aisubtitle.hdslb.com/bfs/x.json?auth_key=1");
});

test("no subtitles still gives the description; a '-' description is no description", async () => {
  const { fetchImpl } = site({ view: { code: 0, data: { ...VIEW.data, desc: "-" } }, failPlayer: true });
  const found = await fetchBilibili("BV11M4y1k7de", { fetchImpl });
  assert.equal(found.description, "");
  assert.deepEqual(found.segments, []);
});

test("a subtitle address off Bilibili's hosts is not fetched", async () => {
  const { calls, fetchImpl } = site({
    view: VIEW,
    player: { code: 0, data: { subtitle: { subtitles: [{ lan: "zh-CN", subtitle_url: "https://evil.example/x.json" }] } } },
  });
  const found = await fetchBilibili("BV11M4y1k7de", { fetchImpl });
  assert.deepEqual(found.segments, []);
  assert.equal(calls.length, 2);
});

test("a deleted or private video, or a malformed id, gives null", async () => {
  const { fetchImpl } = site({ view: { code: 62002, message: "稿件不可见" } });
  assert.equal(await fetchBilibili("BV11M4y1k7de", { fetchImpl }), null);
  assert.equal(await fetchBilibili("BV1/../x", { fetchImpl: () => assert.fail("no request for a bad id") }), null);
});

test("an abort is not swallowed", async () => {
  const controller = new AbortController();
  const fetchImpl = async (url) => {
    if (url.includes("/view")) return { ok: true, json: async () => VIEW };
    controller.abort();
    throw Object.assign(new Error("aborted"), { name: "AbortError" });
  };
  await assert.rejects(fetchBilibili("BV11M4y1k7de", { fetchImpl, signal: controller.signal }), /aborted/);
});

test("passagesOf keeps the description and subtitle passages with their moments, bounded", async () => {
  const { passagesOf } = await import("../engine/enrich.js");
  const segments = Array.from({ length: 400 }, (_, i) => ({ text: `第${i}句字幕内容比较长一些`.repeat(4), start: i * 5, end: i * 5 + 5 }));
  const passages = passagesOf("bilibili:BV11M4y1k7de", { description: "简".repeat(3000), segments });
  assert.equal(passages[0].kind, "description");
  assert.equal([...passages[0].text].length, 2000);
  assert.ok(passages.slice(1).every((p) => p.kind === "transcript" && p.start >= 0));
  assert.ok(passages.slice(1).reduce((n, p) => n + p.text.length, 0) <= 30_000);
  assert.ok(passages.at(-1).start > 0);
});

test("closestPassages picks the passages sharing the most words with the page, in the video's order", async () => {
  const { closestPassages } = await import("../engine/enrich.js");
  const passages = [
    { kind: "description", text: "简介", start: 0 },
    { kind: "transcript", text: "大家好欢迎来到频道", start: 0 },
    { kind: "transcript", text: "注意力权重由查询和键的点积算出来", start: 95 },
    { kind: "transcript", text: "今天天气不错我们出去走走", start: 200 },
    { kind: "transcript", text: "多头注意力把查询拆成几份", start: 300 },
  ];
  const page = { title: "Transformer 注意力机制里查询和键怎么算" };
  assert.deepEqual(closestPassages(passages, page).map((p) => p.start), [0, 95, 300]);
  assert.equal(closestPassages(passages, page)[0].kind, "description");
  const none = closestPassages(passages.slice(1), { title: "完全无关的页面标题 xyz" }, 2);
  assert.deepEqual(none.map((p) => p.start), [0, 95], "nothing shared: the opening");
});

// A 小红书 note page as the site serves it (trimmed): a JS literal, not JSON.
const XHS_ID = "6b167b9600000000160099a1";
const xhsPage = (note) => `<html><script>window.__INITIAL_STATE__={"user":{"loggedIn":true,"tailMap":new Map([])},`
  + `"note":{"currentNoteId":undefined,"noteDetailMap":${JSON.stringify(note ? { [XHS_ID]: { comments: {}, note } } : {})}}}</script></html>`;
const NOTE = {
  noteId: XHS_ID, type: "normal", title: "手冲咖啡入门",
  desc: "水温 92 度，粉水比 1:15[赞R]\n先闷蒸 30 秒再分三段注水。\n#手冲咖啡[话题]# #咖啡入门[话题]#",
  user: { nickname: "咖啡师小王" },
};
const xhsSave = (url) => ({ item: { source: "xiaohongshu", sourceId: XHS_ID, title: "手冲咖啡入门", url }, chunks: [{ kind: "title", text: "手冲咖啡入门" }] });
const TOKEN_URL = `https://www.xiaohongshu.com/user/profile/5f0a/${XHS_ID}?xsec_token=AB%2Bx=&xsec_source=pc_collect`;

test("a title-only 小红书 note qualifies only with the xsec_token its link carried", async () => {
  const { xiaohongshuUrl } = await import("../engine/enrich.js");
  assert.equal(canEnrich(xhsSave(TOKEN_URL)), true);
  assert.equal(xiaohongshuUrl(xhsSave(TOKEN_URL).item),
    `https://www.xiaohongshu.com/explore/${XHS_ID}?xsec_token=AB%2Bx%3D&xsec_source=pc_collect`);
  // Without the token the site answers every note with its 404 page.
  assert.equal(canEnrich(xhsSave(`https://www.xiaohongshu.com/explore/${XHS_ID}`)), false);
  assert.equal(canEnrich(xhsSave(`https://evil.example/explore/${XHS_ID}?xsec_token=x`)), false, "only the site's own hosts");
  assert.equal(xiaohongshuUrl({ source: "xiaohongshu", sourceId: XHS_ID, url: `https://rednote.com/explore/${XHS_ID}?xsec_token=t` }),
    `https://www.rednote.com/explore/${XHS_ID}?xsec_token=t&xsec_source=pc_collect`);
  const filled = xhsSave(TOKEN_URL);
  filled.chunks.push({ kind: "body", text: "正文" });
  assert.equal(canEnrich(filled), false, "a captured note has its text already");
});

test("noteFromHtml reads the note out of the page state, Map literals and all", async () => {
  const { noteFromHtml } = await import("../engine/enrich.js");
  assert.equal(noteFromHtml(xhsPage(NOTE), XHS_ID).title, "手冲咖啡入门");
  assert.equal(noteFromHtml(xhsPage(null), XHS_ID), null, "the 404 page has an empty map");
  assert.equal(noteFromHtml("<html>验证</html>", XHS_ID), null);
  assert.equal(noteFromHtml(`<script>window.__INITIAL_STATE__={broken</script>`, XHS_ID), null);
});

test("fetchXiaohongshu sends the user's cookie to the note page and keeps the text without topic or emoji markup", async () => {
  const { fetchFill, passagesOf } = await import("../engine/enrich.js");
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, credentials: init.credentials });
    return { ok: true, status: 200, text: async () => xhsPage(NOTE) };
  };
  const found = await fetchFill(xhsSave(TOKEN_URL).item, { fetchImpl });
  assert.deepEqual(calls.map((c) => c.credentials), ["include"]);
  assert.match(calls[0].url, /^https:\/\/www\.xiaohongshu\.com\/explore\//);
  assert.equal(found.author, "咖啡师小王");
  assert.equal(found.body, "水温 92 度，粉水比 1:15\n先闷蒸 30 秒再分三段注水。\n#手冲咖啡 #咖啡入门");
  const passages = passagesOf(`xiaohongshu:${XHS_ID}`, found);
  assert.ok(passages.length >= 1 && passages.every((p) => p.kind === "body" && p.start === 0));
  assert.match(passages.map((p) => p.text).join(" "), /闷蒸 30 秒/);
  const gone = async () => ({ ok: true, status: 200, text: async () => xhsPage(null) });
  assert.equal(await fetchFill(xhsSave(TOKEN_URL).item, { fetchImpl: gone }), null);
});

test("fetchFill picks the site; anything else is not fetched", async () => {
  const { fetchFill } = await import("../engine/enrich.js");
  let called = 0;
  const fetchImpl = async () => { called += 1; throw new Error("no"); };
  assert.equal(await fetchFill({ source: "youtube", sourceId: "dQw4w9WgXcQ", url: "https://youtube.com/watch?v=dQw4w9WgXcQ" }, { fetchImpl }), null);
  assert.equal(called, 0);
});
