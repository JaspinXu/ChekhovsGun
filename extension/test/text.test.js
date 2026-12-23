/**
 * Parity tests for the tokenizer port.
 *
 * The fixtures in `fixtures-text.json` were captured by running the real
 * `chekhovsgun.rag.text` functions. Dense and lexical retrieval both consume
 * `tokenize`, and the Python and JavaScript engines federate their results, so
 * a drift here would silently degrade every query rather than fail loudly.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { contextAsQuery } from "../core/retrieve.js";
import { languageOf, normalize, scriptOf, sentences, snippet, tokenize } from "../core/text.js";

const fixtures = JSON.parse(
  readFileSync(new URL("./fixtures-text.json", import.meta.url), "utf-8")
);

test("the fixtures are all there", () => {
  // A replay loop over an emptied list passes; this does not.
  assert.ok(fixtures.tokenize.length >= 20);
  assert.ok(fixtures.sentences.length >= 6);
  assert.ok(fixtures.snippets.length >= 4);
  assert.ok(fixtures.queries.length >= 3);
});

test("languageOf counts words, so borrowed terms do not change the language", () => {
  assert.equal(languageOf("KV Cache到底吃多少显存？手算公式+GQA为什么能省显存"), "cjk");
  assert.equal(languageOf("Finally stopped mixing up シ/ツ and ソ/ン, here is how"), "latin");
  assert.equal(languageOf("vLLM"), "");
  assert.equal(languageOf(""), "");
});

test("normalize matches Python", () => {
  for (const c of fixtures.tokenize) {
    assert.equal(normalize(c.text), c.normalize, `normalize(${JSON.stringify(c.text)})`);
  }
});

test("tokenize matches Python", () => {
  for (const c of fixtures.tokenize) {
    assert.deepEqual(tokenize(c.text), c.tokens, `tokenize(${JSON.stringify(c.text)})`);
  }
});

test("tokenize with stopwords kept matches Python", () => {
  for (const c of fixtures.tokenize) {
    assert.deepEqual(
      tokenize(c.text, { dropStopwords: false }),
      c.tokens_keep,
      `tokenize(${JSON.stringify(c.text)}, keep)`
    );
  }
});

test("scriptOf matches Python", () => {
  for (const c of fixtures.tokenize) {
    assert.equal(scriptOf(c.text), c.script, `scriptOf(${JSON.stringify(c.text)})`);
  }
});

test("sentences matches Python", () => {
  for (const c of fixtures.sentences) {
    assert.deepEqual(sentences(c.text), c.sentences, `sentences(${JSON.stringify(c.text)})`);
  }
});

test("snippet matches Python, emoji included", () => {
  for (const c of fixtures.snippets) {
    assert.equal(snippet(c.text, c.query), c.snippet, `snippet(${JSON.stringify(c.query)})`);
  }
});

test("contextAsQuery matches Context.as_query", () => {
  for (const c of fixtures.queries) {
    assert.equal(contextAsQuery(c.context), c.query, JSON.stringify(c.context).slice(0, 60));
  }
});

test("snippet centres on the first query token present", () => {
  const text = "x".repeat(200) + " the real failure mode of pure vector search is terminology " + "y".repeat(200);
  const out = snippet(text, "vector search");
  assert.match(out, /vector search/);
  assert.ok(out.length < text.length);
  assert.ok(out.startsWith("…"));
});

test("snippet returns short text unchanged", () => {
  assert.equal(snippet("short enough", "anything"), "short enough");
});
