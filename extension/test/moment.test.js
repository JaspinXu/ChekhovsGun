/** Which second of a saved video a page is about (engine/moment.js). */
import test from "node:test";
import assert from "node:assert/strict";
import { chaptersOf, momentFor } from "../engine/moment.js";

const starts = (text) => chaptersOf(text).map((chapter) => chapter.start);

test("chapters are read the ways people write them", () => {
  assert.deepEqual(chaptersOf("Learn attention.\n\nChapters\n0:00 Intro\n1:23 - What a key is\n(12:05) Values\n1:02:10 Q&A"), [
    { text: "Intro", start: 0, end: 83 },
    { text: "What a key is", start: 83, end: 725 },
    { text: "Values", start: 725, end: 3730 },
    { text: "Q&A", start: 3730, end: 0 },
  ]);
  assert.deepEqual(starts("⌨️ (0:00:00) Introduction\n⌨️ (0:01:10) Setup\n⌨️ (1:01:10) Deploy"), [0, 70, 3670]);
  assert.deepEqual(starts("【00:00】开场\n【01:15】为什么要除以根号 d\n【03：40】多头"), [0, 75, 220]);
  assert.deepEqual(starts("1. 00:00-01:20 开场\n2. 01:20-03:00 正文\n3. 03:00-05:00 总结"), [0, 80, 180]);
  assert.deepEqual(starts("开场 00:00\r\n磨豆 01:10\r\n注水（02:30）"), [0, 70, 150]);
});

test("a timetable, two times or times out of order are not chapters", () => {
  assert.deepEqual(chaptersOf("我的一天\n7:30 起床\n8:15 早饭\n9:00 上班"), []);
  assert.deepEqual(chaptersOf("0:00 开场\n5:00 结尾"), []);
  assert.deepEqual(chaptersOf("0:00 a\n5:00 b\n3:00 c"), []);
  assert.deepEqual(chaptersOf("直播时间 12:30，回放明天发"), []);
  assert.deepEqual(chaptersOf(undefined), []);
});

const VIDEO = [
  [0, "大家好，今天讲注意力机制，先说说它解决什么问题"],
  [60, "注意力机制里每个词都有查询向量、键向量和值向量，三个矩阵都是学出来的"],
  [130, "注意力机制的点积为什么要除以根号 d，维度一高点积就变大，softmax 会饱和"],
  [200, "注意力机制可以有很多个头，每个头各看各的，最后拼起来"],
].map(([start, text]) => ({ kind: "transcript", start, text }));

test("the moment is where the page's own words are, not where the video's subject is", async () => {
  const found = await momentFor(VIDEO, { title: "注意力机制：点积为什么要除以根号 d？" });
  assert.equal(found.start, 130);
  assert.ok(found.terms.length >= 2 && found.text.includes("根号"));
});

test("with nothing particular shared there is no moment, and the start of the video is never one", async () => {
  assert.equal(await momentFor(VIDEO, { title: "红烧肉怎么做" }), null);
  assert.equal(await momentFor(VIDEO, { title: "大家好，今天先说说它解决什么问题" }), null, "打开 already starts there");
  assert.equal(await momentFor(VIDEO.slice(0, 2), { title: "查询向量和键向量" }), null, "two passages are no choice");
  assert.equal(await momentFor(VIDEO, {}), null);
});

test("the local model chooses among the best few by words", async () => {
  const asked = [];
  // The page says 头 and 拼; the model holds the passage on keys closest.
  const embed = async (texts) => {
    asked.push(...texts);
    return texts.map((text, i) => (i === 0 || text.includes("键向量") ? [1, 0] : [0, 1]));
  };
  const context = { title: "多头注意力机制：查询、键、值怎么拼起来，每个头各看各的" };
  assert.equal((await momentFor(VIDEO, context)).start, 200);
  assert.equal((await momentFor(VIDEO, context, embed)).start, 60);
  assert.ok(asked.length <= 7, "the page and six passages at most");
});
