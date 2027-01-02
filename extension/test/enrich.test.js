/**
 * Filling in a title-only Bilibili, 小红书 or YouTube save for the explanation:
 * which saves qualify, which requests go out (and with which cookies), and
 * what comes back.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { canEnrich, fetchBilibili, parseSubtitle, passagesOf, pickTrack, timed } from "../engine/enrich.js";

const titleOnly = (source, sourceId) => ({ item: { source, sourceId, title: "t" }, chunks: [{ kind: "title", text: "t" }] });

test("only a video without its words, with its site's id, qualifies", () => {
  assert.equal(canEnrich(titleOnly("bilibili", "BV11M4y1k7de")), true);
  assert.equal(canEnrich(titleOnly("bilibili", "4d5bb53259ed2cfb")), false, "a hashed address is not a video");
  assert.equal(canEnrich(titleOnly("youtube", "dQw4w9WgXcQ")), true);
  assert.equal(canEnrich(titleOnly("youtube", "4d5bb53259ed2cfb")), false, "nor on YouTube");
  assert.equal(canEnrich(titleOnly("douyin", "7300000000000000000")), false, "抖音 wants signed requests");
  const filled = titleOnly("bilibili", "BV11M4y1k7de");
  filled.chunks.push({ kind: "description", text: "简介" });
  assert.equal(canEnrich(filled), true, "an intro came with the import, what is said in it did not");
  filled.chunks.push({ kind: "transcript", text: "字幕" });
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
    title: "标题", author: "UP 主", description: "简介正文", duration: 120, publishedAt: 0, missed: "", later: false,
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
  assert.equal(found.missed, "cut off", "and it is not said to have none");
});

test("signed out, or turned away in the body of a 200, is told from a video without subtitles", async () => {
  const missed = async (player) => (await fetchBilibili("BV11M4y1k7de", { fetchImpl: site({ view: VIEW, player }).fetchImpl })).missed;
  assert.equal(await missed({ code: 0, data: { need_login_subtitle: true, subtitle: { subtitles: [] } } }), "login");
  assert.equal(await missed({ code: -352, data: {} }), "busy");
  assert.equal(await missed({ code: 0, data: { need_login_subtitle: false, subtitle: { subtitles: [] } } }), "");
  await assert.rejects(fetchBilibili("BV11M4y1k7de", { fetchImpl: site({ view: { code: -412 } }).fetchImpl }), { retry: true });
});

test("another video's AI subtitles are not taken: the file is named after its video", async () => {
  const named = (name) => site({
    view: { code: 0, data: { ...VIEW.data, aid: 115936552027154, cid: 35536109963 } },
    player: { code: 0, data: { subtitle: { subtitles: [{ lan: "ai-zh", ai_status: 2, subtitle_url: `//aisubtitle.hdslb.com/bfs/ai_subtitle/prod/${name}?auth_key=1` }] } } },
    subtitle: { body: [{ from: 1, to: 2, content: "字幕一句" }] },
  });
  const segments = async (name) => (await fetchBilibili("BV11M4y1k7de", { fetchImpl: named(name).fetchImpl })).segments.length;
  assert.equal(await segments("115936552027154355361099636783b14466962eb88267"), 1);
  assert.equal(await segments("1140264324372492848437303d7f99ff111f4bf3934bf"), 0);
  assert.equal(await segments("cad3808625a8483f03031136608ec866"), 1, "a translated one has no number to compare");
});

test("without subtitles, the chapters a description lists say what is said when", () => {
  const description = "学注意力\n0:00 开场\n1:20 查询和键\n4:05 为什么除以根号 d";
  const spoken = (found) => passagesOf("youtube:x", { description, body: "", ...found }).filter((p) => p.kind === "transcript");
  assert.deepEqual(spoken({ segments: [] }).map(({ start, text }) => [start, text]), [[0, "开场"], [80, "查询和键"], [245, "为什么除以根号 d"]]);
  assert.deepEqual(spoken({ segments: [{ text: "真正的字幕写着更多的话", start: 7, end: 9 }] }).map(({ start }) => start), [7]);
});

test("only Bilibili and YouTube videos are asked what is said when", () => {
  assert.equal(timed({ source: "bilibili", sourceId: "BV11M4y1k7de" }), true);
  assert.equal(timed({ source: "youtube", sourceId: "dQw4w9WgXcQ" }), true);
  assert.equal(timed({ source: "bilibili", sourceId: "ep12" }), false);
  assert.equal(timed({ source: "douyin", sourceId: "7393478402948336938" }), false);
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
  assert.ok(passages.slice(1).reduce((n, p) => n + p.text.length, 0) <= 200_000);
  assert.ok(passages.at(-1).start > 1900, "a long video is kept to its end");
  const [offset, second] = passages[3].lines[2];
  assert.ok(passages[3].text.startsWith(segments[second / 5].text, offset), "each line knows where it stands and when it is said");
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

// A YouTube watch page as the site serves it (trimmed): the player's state is
// a JSON object assigned in a script, followed by more script.
const YT_ID = "aircAruvnKk";
const ytPage = (details) => `<html><script nonce="n">var ytInitialPlayerResponse = ${JSON.stringify({
  responseContext: { serviceTrackingParams: [{ service: "GFEEDBACK", params: [{ key: "e", value: "{not}json\\\"" }] }] },
  playabilityStatus: { status: details ? "OK" : "ERROR", reason: "Video unavailable" },
  ...(details ? { videoDetails: details } : {}),
})};var meta = document.createElement('meta');</script><script>var ytInitialData = {"x":"}"};</script></html>`;
const DETAILS = {
  videoId: YT_ID, title: "But what is a neural network? | Deep learning chapter 1", lengthSeconds: "1092",
  author: "3Blue1Brown", shortDescription: "What are the neurons, why are there layers, and what is the math underlying it?\nHelp fund future projects: https://www.patreon.com/3blue1brown\n\n0:00 Introduction {sic}\n",
};

test("playerResponseFromHtml reads the player's state, braces and quotes inside strings and all", async () => {
  const { playerResponseFromHtml } = await import("../engine/enrich.js");
  const state = playerResponseFromHtml(ytPage(DETAILS));
  assert.equal(state.videoDetails.author, "3Blue1Brown");
  assert.equal(state.responseContext.serviceTrackingParams[0].params[0].value, "{not}json\\\"");
  assert.equal(playerResponseFromHtml(ytPage(null)).videoDetails, undefined, "an unavailable video has no details");
  assert.equal(playerResponseFromHtml("<html>Before you continue to YouTube</html>"), null, "the consent page");
  assert.equal(playerResponseFromHtml(`<script>var ytInitialPlayerResponse = {"a":"never closes`), null);
});

test("fetchYoutube sends the user's cookie to the watch page and keeps the uploader's description", async () => {
  const { fetchFill, fetchYoutube, passagesOf } = await import("../engine/enrich.js");
  const calls = [];
  const page = (details) => async (url, init = {}) => {
    calls.push({ url, credentials: init.credentials });
    return { ok: true, status: 200, text: async () => ytPage(details) };
  };
  const found = await fetchFill({ source: "youtube", sourceId: YT_ID, url: `https://youtu.be/${YT_ID}` }, { fetchImpl: page(DETAILS) });
  assert.deepEqual(calls, [{ url: `https://www.youtube.com/watch?v=${YT_ID}`, credentials: "include" }]);
  assert.deepEqual(found, {
    title: DETAILS.title, author: "3Blue1Brown", description: DETAILS.shortDescription.trim(), body: "", duration: 1092, segments: [],
  });
  const passages = passagesOf(`youtube:${YT_ID}`, found);
  assert.deepEqual(passages.map((p) => p.kind), ["description"]);
  assert.equal(await fetchYoutube(YT_ID, { fetchImpl: page(null) }), null, "gone or private");
  assert.equal(await fetchYoutube(YT_ID, { fetchImpl: page({ ...DETAILS, videoId: "dQw4w9WgXcQ" }) }), null, "another video's page is not this one");
  const refused = async () => ({ ok: false, status: 429, text: async () => "" });
  await assert.rejects(fetchYoutube(YT_ID, { fetchImpl: refused }), (error) => error.retry === true);
  const missing = async () => ({ ok: false, status: 404, text: async () => "" });
  assert.equal(await fetchYoutube(YT_ID, { fetchImpl: missing }), null);
  assert.equal(await fetchYoutube("x/../watch", { fetchImpl: () => assert.fail("no request for a bad id") }), null);
});

test("transient HTTP errors (412/429/5xx) and network errors are marked retryable across sites", async () => {
  const { fetchFill } = await import("../engine/enrich.js");
  const targets = [
    { source: "bilibili", sourceId: "BV11M4y1k7de", url: "https://www.bilibili.com/video/BV11M4y1k7de" },
    xhsSave(TOKEN_URL).item,
    { source: "youtube", sourceId: YT_ID, url: `https://youtu.be/${YT_ID}` },
  ];
  for (const item of targets) {
    for (const status of [412, 429, 500, 503]) {
      const fetchImpl = async () => ({ ok: false, status, text: async () => "", json: async () => ({}) });
      await assert.rejects(
        fetchFill(item, { fetchImpl }),
        (error) => error.retry === true,
        `${item.source} HTTP ${status} must be retryable`
      );
    }
    const offline = async () => { throw new TypeError("Failed to fetch"); };
    await assert.rejects(
      fetchFill(item, { fetchImpl: offline }),
      (error) => error.retry === true,
      `${item.source} network error must be retryable`
    );
  }
});

test("fetchFill picks the site; anything else is not fetched", async () => {
  const { fetchFill } = await import("../engine/enrich.js");
  let called = 0;
  const fetchImpl = async () => { called += 1; throw new Error("no"); };
  assert.equal(await fetchFill({ source: "douyin", sourceId: "7300000000000000000", url: "https://www.douyin.com/video/7300000000000000000" }, { fetchImpl }), null);
  assert.equal(await fetchFill({ source: "web", sourceId: "abc", url: "https://example.com/" }, { fetchImpl }), null);
  assert.equal(called, 0);
});

test("a title-only GitHub repository qualifies; an issue or a hashed address does not", () => {
  assert.equal(canEnrich(titleOnly("github", "karpathy/nanogpt")), true);
  assert.equal(canEnrich(titleOnly("github", "karpathy/nanogpt/issues/12")), false);
  assert.equal(canEnrich(titleOnly("github", "../..")), false);
  assert.equal(canEnrich(titleOnly("github", "4d5bb53259ed2cfb")), false);
});

test("readmeText keeps what a README says and drops its markup", async () => {
  const { readmeText } = await import("../engine/enrich.js");
  const md = [
    "<!-- badges -->",
    "# nanoGPT",
    "[![CI](https://img.shields.io/ci.svg)](https://github.com/x/ci) ![logo](assets/logo.png)",
    "The **simplest**, fastest repo for training `gpt-2`. See [the docs](https://example.com/docs) and <a href=\"q\">here</a>.",
    "```sh",
    "pip install torch",
    "```",
    "",
    "",
    "",
    "## install_notes",
    "[docs]: https://example.com/docs",
  ].join("\n");
  assert.equal(readmeText(md),
    "nanoGPT\n\nThe simplest, fastest repo for training gpt-2. See the docs and here .\n\npip install torch\n\ninstall_notes");
});

test("fetchGithub reads the README from the public API without the user's cookies", async () => {
  const { fetchFill, fetchGithub, passagesOf } = await import("../engine/enrich.js");
  const calls = [];
  const api = (status, body = "") => async (url, init = {}) => {
    calls.push({ url, credentials: init.credentials, accept: init.headers && init.headers.Accept });
    return { ok: status === 200, status, text: async () => body };
  };
  const found = await fetchFill({ source: "github", sourceId: "karpathy/nanogpt", url: "https://github.com/karpathy/nanogpt" },
    { fetchImpl: api(200, "# nanoGPT\n\nThe simplest repo for training medium-sized GPTs.") });
  assert.deepEqual(calls, [{ url: "https://api.github.com/repos/karpathy/nanogpt/readme", credentials: "omit", accept: "application/vnd.github.raw+json" }]);
  assert.equal(found.author, "karpathy");
  assert.equal(found.body, "nanoGPT\n\nThe simplest repo for training medium-sized GPTs.");
  assert.ok(passagesOf("github:karpathy/nanogpt", found).every((p) => p.kind === "body"));
  assert.equal(await fetchGithub("karpathy/nanogpt", { fetchImpl: api(404) }), null, "no README, or private");
  assert.equal(await fetchGithub("karpathy/nanogpt", { fetchImpl: api(200, "<!-- empty -->") }), null);
  for (const status of [403, 429]) {
    await assert.rejects(fetchGithub("karpathy/nanogpt", { fetchImpl: api(status) }), (error) => error.retry === true,
      "over the hourly allowance: ask again later, not never");
  }
  assert.equal(await fetchGithub("a/b/issues/1", { fetchImpl: () => assert.fail("no request") }), null);
});
