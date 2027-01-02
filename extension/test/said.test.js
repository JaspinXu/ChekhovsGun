/** Searching what is said in the saved videos (engine/said.js). */
import test from "node:test";
import assert from "node:assert/strict";
import { passagesOf } from "../engine/enrich.js";
import { searchSaid } from "../engine/said.js";

const video = (id, lines) => ({ id, passages: passagesOf(id, { segments: lines.map(([start, text]) => ({ start, end: start + 4, text })) }) });
const LIBRARY = [
  video("camper", [[0, "大家好欢迎回来"], [60, "逆变器要装在电瓶"], [64, "旁边这样线损最小"], [200, "驻车空调一晚上要两度电"]]),
  video("lecture", [[0, "今天讲 self attention"], [95, "点积为什么要除以根号 d"], [130, "因为维度一高 softmax 就饱和了"]]),
  video("cooking", [[0, "先把蒜末下锅"], [30, "电瓶车停在门口"], [70, "大火收汁 he said it is done"]]),
  ...Array.from({ length: 12 }, (_, i) => video(`filler${i}`, [[0, `第${i}个视频随便聊聊生活`], [50, "这个东西怎么样呢大家可以看一下"]])),
];
const search = (query, options) => searchSaid(query, (async function* () { for (const row of LIBRARY) yield [row]; })(), options);

test("words as they were said, across the pauses a subtitle is cut at", async () => {
  const [first, ...rest] = await search("电瓶旁边");
  assert.deepEqual([first.id, first.start, first.whole, first.loose, rest.length], ["camper", 59, true, false, 0]);
  assert.equal((await search("点积 根号"))[0].start, 94);
  assert.equal((await search("SOFTMAX"))[0].id, "lecture");
});

test("a Latin word stands by itself", async () => {
  assert.deepEqual(await search("ai"), [], "not the one inside said");
  assert.equal((await search("self-attention"))[0]?.id, "lecture");
});

test("every word typed is meant; short of that it is only a guess", async () => {
  const both = await search("逆变器 电瓶");
  assert.deepEqual(both.map((hit) => [hit.id, hit.loose]), [["camper", false]], "the e-bike in the kitchen is not an answer");
  const partly = await search("电瓶 保养周期");
  assert.ok(partly.every((hit) => hit.loose));
  assert.deepEqual((await search("逆变器为什么要离电瓶近一点")).map((hit) => [hit.id, hit.loose]), [["camper", true]]);
});

test("nothing like it, or nothing to go on, finds nothing", async () => {
  for (const query of ["小提琴揉弦", "", "  ", "。", "的"]) assert.deepEqual(await search(query), [], query);
  assert.equal((await search("随便聊聊", { limit: 5 })).length, 5);
});

test("a description is not something said", async () => {
  const row = { id: "x", passages: [{ kind: "description", text: "逆变器清单", start: 0 }] };
  assert.deepEqual(await searchSaid("逆变器", (async function* () { yield [row]; })()), []);
});
