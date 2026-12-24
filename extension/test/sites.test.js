/**
 * URL identity parity.
 *
 * An item id is `source:source_id`. If this file and `chekhovsgun/sites.py`
 * ever disagree about a URL, the same save gets two ids and the user sees it
 * twice the moment they switch the optional backend on — so every case is
 * checked against output captured from Python rather than reasoned about.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { canonicalUrl, identifyUrl, labelFor, platformOf, urlDigest, withoutTracking } from "../core/sites.js";

const fx = JSON.parse(
  readFileSync(new URL("./fixtures-sites.json", import.meta.url), "utf-8")
);

test("canonicalUrl matches Python for every fixture", () => {
  for (const c of fx) {
    assert.equal(canonicalUrl(c.url), c.canonical, c.url);
  }
});

test("withoutTracking matches Python for every fixture", () => {
  for (const c of fx) {
    assert.equal(withoutTracking(c.url), c.stored, c.url);
  }
});

test("platformOf matches Python for every fixture", () => {
  for (const c of fx) {
    assert.equal(platformOf("web", c.url), c.platform, c.url);
  }
});

test("platformOf keeps a named source and reads a web save's platform off its address", () => {
  assert.equal(platformOf("zhihu", "https://example.com/x"), "zhihu", "a named source is trusted");
  assert.equal(platformOf("web", "https://github.com/simonw/llm"), "github", "saved before GitHub had a name");
  assert.equal(platformOf("web", "https://www.douyin.com/video/7702414014789242153"), "douyin");
  assert.equal(platformOf("web", "https://some-blog.example/p/1"), "web", "an unknown site stays web");
  assert.equal(platformOf("web", "not a url"), "web");
  assert.equal(platformOf("", ""), "", "nothing known, no platform");
});

test("withoutTracking keeps what opens the page and drops the account tracker", () => {
  assert.equal(
    withoutTracking("https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=deadbeef&t=95#reply123"),
    "https://www.bilibili.com/video/BV1xx411c7mD/?p=2&t=95#reply123"
  );
  assert.equal(withoutTracking("https://www.bilibili.com/video/BV1xx411c7mD/?vd_source=x"), "https://www.bilibili.com/video/BV1xx411c7mD/");
});

test("urlDigest matches Python for every fixture", async () => {
  for (const c of fx) {
    assert.equal(await urlDigest(c.url), c.digest, c.url);
  }
});

test("identifyUrl matches Python for every fixture", async () => {
  for (const c of fx) {
    const got = await identifyUrl(c.url);
    assert.equal(got.source, c.source, `source for ${c.url}`);
    assert.equal(got.sourceId, c.source_id, `source_id for ${c.url}`);
    assert.equal(got.mediaKind, c.media_kind, `media_kind for ${c.url}`);
  }
});

test("the same page reached three ways gets one id", async () => {
  const forms = [
    "https://www.zhihu.com/question/12345/answer/67890",
    "https://www.zhihu.com/question/12345/answer/67890?utm_source=wechat_session",
    "https://zhihu.com/question/12345/answer/67890/#comment-42",
  ];
  const ids = [];
  for (const url of forms) {
    const { source, sourceId } = await identifyUrl(url);
    ids.push(`${source}:${sourceId}`);
  }
  assert.equal(new Set(ids).size, 1, `got ${JSON.stringify(ids)}`);
});

test("an unknown site still gets a usable identity", async () => {
  const got = await identifyUrl("https://some-blog.example/post/hello");
  assert.equal(got.source, "web");
  assert.ok(got.sourceId.length === 16);
});

test("labelFor names the sites the card displays", () => {
  assert.equal(labelFor("zhihu"), "知乎");
  assert.equal(labelFor("youtube"), "YouTube");
  assert.equal(labelFor("bilibili"), "哔哩哔哩");
  assert.equal(labelFor("nonesuch"), "网页 / Web");
});

test("WeChat article links to one article share one identity (M18)", async () => {
  const a = "https://mp.weixin.qq.com/s?__biz=MzA1&mid=2247&idx=1&sn=abc123&chksm=8a1b&scene=21#wechat_redirect";
  const b = "https://mp.weixin.qq.com/s?__biz=MzA1&mid=2247&idx=1&sn=abc123&chksm=ffff&sessionid=9&key=k&pass_ticket=t&ascene=3";
  assert.equal(canonicalUrl(a), canonicalUrl(b));
  assert.deepEqual(await identifyUrl(a), await identifyUrl(b));
  const other = await identifyUrl("https://mp.weixin.qq.com/s?__biz=MzA1&mid=2248&idx=1&sn=zzz");
  assert.notEqual(other.sourceId, (await identifyUrl(a)).sourceId);
});

test("Bilibili /list/ players identify as the BV they are playing (M01)", async () => {
  for (const url of [
    "https://www.bilibili.com/list/watchlater?oid=113&bvid=BV1xx411c7mD",
    "https://www.bilibili.com/list/ml1234567?oid=1&bvid=BV1xx411c7mD&spm_id_from=x",
    "https://www.bilibili.com/medialist/play/ml1234567?bvid=BV1xx411c7mD",
  ]) {
    assert.deepEqual(await identifyUrl(url),
      { source: "bilibili", sourceId: "BV1xx411c7mD", mediaKind: "video" }, url);
  }
});

test("Bilibili's overseas locale prefix (/zh-Hans/video/BV…) is still the same video", async () => {
  // Visitors outside mainland China get /zh-Hans/ or /zh-Hant/ in front of the path.
  for (const url of [
    "https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD/?trackid=web_pegasus_0",
    "https://www.bilibili.com/zh-Hant/video/BV1xx411c7mD",
    "https://www.bilibili.com/zh-Hans/list/watchlater?oid=113&bvid=BV1xx411c7mD",
  ]) {
    assert.deepEqual(await identifyUrl(url),
      { source: "bilibili", sourceId: "BV1xx411c7mD", mediaKind: "video" }, url);
  }
});

test("superuser.com and serverfault.com identify as stackoverflow", async () => {
  assert.deepEqual(await identifyUrl("https://superuser.com/questions/123456/fix-path"), {
    source: "stackoverflow", sourceId: "superuser.com-123456", mediaKind: "post",
  });
  assert.deepEqual(await identifyUrl("https://serverfault.com/questions/654321/nginx-timeout"), {
    source: "stackoverflow", sourceId: "serverfault.com-654321", mediaKind: "post",
  });
  assert.equal(platformOf("web", "https://superuser.com/questions/123456/fix-path"), "stackoverflow");
  assert.equal(platformOf("web", "https://serverfault.com/questions/654321/nginx-timeout"), "stackoverflow");
});

test("the same question number on two Stack Exchange sites is two saves", async () => {
  const ids = await Promise.all(["stackoverflow.com", "superuser.com", "math.stackexchange.com", "ja.stackoverflow.com"]
    .map(async (host) => (await identifyUrl(`https://${host}/questions/4567/title`)).sourceId));
  assert.deepEqual(ids, ["4567", "superuser.com-4567", "math.stackexchange.com-4567", "ja.stackoverflow.com-4567"]);
});
