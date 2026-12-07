/**
 * Deep-link parity. The text fragment is what makes "jump to the exact
 * paragraph" work; a mis-escaped one fails silently — the browser just lands on
 * the top of the page — so it is checked against Python rather than eyeballed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { deepLink, textFragment, withTimestamp } from "../core/deeplink.js";

const fx = JSON.parse(
  readFileSync(new URL("./fixtures-deeplink.json", import.meta.url), "utf-8")
);

test("textFragment matches Python", () => {
  assert.ok(fx.fragments.length >= 9);
  for (const c of fx.fragments) {
    assert.equal(textFragment(c.text), c.fragment, JSON.stringify(c.text.slice(0, 40)));
  }
});

test("withTimestamp matches Python, replacing any start time already present", () => {
  for (const c of fx.timestamps) {
    assert.equal(withTimestamp(c.url, c.value), c.link, c.url);
  }
});

test("a video saved mid-way does not get a second t parameter", () => {
  const hit = {
    item: { url: "https://www.youtube.com/watch?v=abc&t=95s", source: "youtube", mediaKind: "video" },
    timestamps: [1000],
  };
  assert.equal(deepLink(hit), "https://www.youtube.com/watch?v=abc&t=1000s");
});

test("a video link carries the timestamp of the matching passage", () => {
  const hit = {
    item: { url: "https://www.youtube.com/watch?v=abc", source: "youtube", mediaKind: "video" },
    timestamps: [1000.4],
  };
  assert.equal(deepLink(hit), "https://www.youtube.com/watch?v=abc&t=1000s");
});

test("bilibili uses its own timestamp parameter form", () => {
  const hit = {
    item: { url: "https://www.bilibili.com/video/BV1xx", source: "bilibili", mediaKind: "video" },
    timestamps: [65.9],
  };
  assert.equal(deepLink(hit), "https://www.bilibili.com/video/BV1xx?t=65");
});

test("a video with no usable timestamp links to the video itself", () => {
  const item = { url: "https://y/abc", source: "youtube", mediaKind: "video" };
  assert.equal(deepLink({ item, timestamps: [] }), "https://y/abc");
  assert.equal(deepLink({ item, timestamps: [0] }), "https://y/abc");
});

test("a post links to the body passage, not to a comment", () => {
  // A comment usually sits behind a "show more" control, so a fragment pointing
  // at one silently fails to match.
  const hit = {
    item: { url: "https://www.zhihu.com/answer/42", source: "zhihu", mediaKind: "post" },
    chunks: [
      { kind: "title", text: "the title" },
      { kind: "comment", text: "a comment that is long enough to anchor" },
      { kind: "body", text: "the body passage that is long enough to anchor" },
    ],
  };
  assert.match(deepLink(hit), /#:~:text=the%20body%20passage/);
});

test("a post falls back to a comment when there is no body", () => {
  const hit = {
    item: { url: "https://www.zhihu.com/answer/42", mediaKind: "post" },
    chunks: [
      { kind: "title", text: "the title" },
      { kind: "comment", text: "a comment that is long enough to anchor" },
    ],
  };
  assert.match(deepLink(hit), /#:~:text=a%20comment/);
});

test("a post with nothing to anchor links to the page itself", () => {
  const hit = { item: { url: "https://x/1#old", mediaKind: "post" }, chunks: [] };
  assert.equal(deepLink(hit), "https://x/1");
});

test("a hash-routed app keeps its route in front of the text directive", () => {
  const hit = {
    item: { url: "https://notes.example.com/#/note/42", mediaKind: "post" },
    chunks: [{ kind: "body", text: "Raft elects a leader by randomised timeouts" }],
  };
  assert.match(deepLink(hit), /^https:\/\/notes\.example\.com\/#\/note\/42:~:text=Raft/);
  assert.equal(deepLink({ ...hit, chunks: [] }), "https://notes.example.com/#/note/42");
});

test("a short Chinese passage is anchored whole, never cut mid-word (F08)", () => {
  // Chrome only matches a lone text term that ends on a word boundary, and
  // Chinese has no spaces to back off to, so a 48-character cut fails ~half the time.
  const text = "红烧肉要先冷水下锅焯水去腥再炒糖色最后小火慢炖一个半小时汤汁收到浓稠就可以出锅装盘了趁热吃最好吃口感软糯肥而不腻";
  assert.ok(Array.from(text).length > 48 && Array.from(text).length <= 96);
  assert.equal(textFragment(text), `:~:text=${encodeURIComponent(text)}`);
});

test("a fragment term never spans a paragraph join (F09)", () => {
  // Chunk text is paragraphs joined by a space; the page has no such space.
  const joined = "Why map? Short intro. The map() method creates a new array by calling a function on each item.";
  const [start, end] = decodeURIComponent(textFragment(joined).slice(":~:text=".length)).split(",");
  assert.equal(start, "Why map?");
  assert.ok(end.endsWith("on each item.") && !end.includes("intro"));
  const zh = "这是引言一段文字。 先说结论：红烧肉好不好吃，关键在于火候和糖色。 以上就是我的回答，希望对你有帮助哦。";
  const [zs, ze] = decodeURIComponent(textFragment(zh).slice(":~:text=".length)).split(",");
  assert.equal(zs, "这是引言一段文字。");
  assert.equal(ze, "以上就是我的回答，希望对你有帮助哦。");
});

test("a short first or last paragraph never drags a join into the term (F09)", () => {
  const terms = (t) => decodeURIComponent(textFragment(t).slice(":~:text=".length)).split(",");
  const body = "This second paragraph is a fairly long sentence here.";
  for (const t of terms(`Intro. ${body}`)) assert.ok(body.includes(t), t);
  for (const t of terms(`${body} Done.`)) assert.ok(body.includes(t), t);
  const zh = "这是第二段比较长的中文内容，没有空格可以回退的内容很多很多。";
  assert.deepEqual(terms(`短标题。 ${zh}`), [zh]);
});
