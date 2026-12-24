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

/** The terms a browser would look for: `[[start, end], [spare], …]`. */
const directives = (text) =>
  textFragment(text)
    .slice(":~:text=".length)
    .split("&text=")
    .map((d) => d.split(",").map(decodeURIComponent));

test("a Chinese passage is never cut inside a word (F08)", () => {
  // Chrome matches a term only when both of its ends are word boundaries, and
  // Chinese has no spaces to back off to: a cut at 48 characters failed half
  // of the time. Next to punctuation is always safe.
  const text =
    "红烧肉要先冷水下锅焯水去腥，再炒糖色，最后小火慢炖一个半小时，汤汁收到浓稠就可以出锅装盘了，" +
    "趁热吃最好吃，口感软糯肥而不腻，剩下的汤汁拌饭也很香，第二天再热一次味道更好";
  assert.ok(Array.from(text).length > 48);
  for (const term of directives(text).flat()) {
    const at = text.indexOf(term);
    assert.ok(at >= 0, term);
    const [before, after] = [text[at - 1], text[at + term.length]];
    assert.ok(!before || "，".includes(before) || term.startsWith("，"), term);
    assert.ok(!after || "，".includes(after) || term.endsWith("，"), term);
  }
});

test("a term never spans a paragraph join (F09)", () => {
  // Chunk text is paragraphs joined by a space; the page has no such space.
  const joined = "Why map? Short intro. The map() method creates a new array by calling a function on each item.";
  const [[start, end]] = directives(joined);
  assert.equal(start, "Why map?");
  assert.ok(end.endsWith("on each item.") && !end.includes("intro"));
  const zh = "这是引言一段文字。 先说结论：红烧肉好不好吃，关键在于火候和糖色。 以上就是我的回答，希望对你有帮助哦。";
  assert.deepEqual(directives(zh)[0], ["这是引言一段文字。", "，希望对你有帮助哦。"]);
  // A heading has no full stop to tell it by, a quotation has one inside.
  const headed = "三、火候怎么控制 先用大火烧开，再转小火慢炖一个小时。 他说：“千万别着急。” “那要等到什么时候？”";
  for (const term of directives(headed).flat()) assert.ok(!term.includes(" "), term);
});

test("a passage that kept its lines is looked for line by line, code too", () => {
  const text = "先装依赖，再跑测试：\nnpm install chekhovsgun\nnpm test -- --watch\nThen open the page and look";
  const [range, ...spare] = directives(text);
  assert.deepEqual(range, ["先装依赖，再跑测试：", "Then open the page and look"]);
  assert.deepEqual(new Set(spare.flat()), new Set(["npm install chekhovsgun", "npm test -- --watch", "Then open the page and look", "先装依赖，再跑测试："]));
  for (const term of directives(text).flat()) assert.ok(text.split("\n").some((line) => line.includes(term)), term);
});

test("headings and list numbers are not worth looking for (F09)", () => {
  const body = "This second paragraph is a fairly long sentence here.";
  for (const text of [`Intro. ${body}`, `${body} Done.`, `1. ${body} 2.`]) {
    for (const term of directives(text).flat()) assert.ok(body.includes(term), term);
  }
  const zh = "这是第二段比较长的中文内容，没有空格可以回退的内容很多很多。";
  for (const term of directives(`短标题。 ${zh}`).flat()) assert.ok(zh.includes(term), term);
});

test("whole sentences back up the range, in case the page has an end of it differently", () => {
  // The text cannot say that a formula was left out or a heading ran into its
  // paragraph; the browser goes to the first directive that it does find.
  const text =
    "矢量在坐标系旋转下的变换方式和坐标一致，记作（即），例如速度。 标量则无论怎样旋转坐标轴都不会改变。 " +
    "因此牛顿第二定律的形式与坐标轴的取向无关，这就是协变性的含义。";
  const [range, ...spare] = directives(text);
  assert.equal(range.length, 2);
  assert.ok(spare.length >= 1);
  for (const [term, ...rest] of spare) {
    assert.equal(rest.length, 0);
    assert.ok(text.split(" ").some((line) => line.includes(term)), term);
  }
  assert.ok(spare.flat().some((term) => /[。！？]$/.test(term)), "a sentence by its end");
});

test("a long passage does not make a long link", () => {
  const text = "这一段讲的是怎样把一锅红烧肉炖到软糯，关键在火候。 ".repeat(3) + "每一步都要有耐心，急不得，也省不得。 ".repeat(40);
  const link = textFragment(text);
  assert.ok(link.length < 700, String(link.length));
  // Repeated sentences are one directive, not one each.
  const terms = link.split("&text=");
  assert.equal(new Set(terms).size, terms.length);
});

test("a bare address is not looked for: pages shorten those", () => {
  const text = "官网在这里 https://www.example.com/very/long/path 报名时间是每年的九月到十月，记得提前准备材料。";
  assert.ok(directives(text).flat().every((term) => !term.includes("example.com")));
});
