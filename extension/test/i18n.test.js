/** The interface in two languages: nothing on screen may be missing from the dictionary. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf-8");
const HAN = /[\u4e00-\u9fff]/;
const SCRIPTS = ["popup.js", "library.js", "options.js", "content.js"];
const PAGES = ["popup.html", "library.html", "options.html"];

/** i18n.js in a browser that speaks `browser`, with `stored` as the setting. */
function load({ browser = "en-US", stored = "auto" } = {}) {
  const heard = [];
  const sandbox = {
    chrome: {
      i18n: { getUILanguage: () => browser },
      storage: { sync: { async get() { return { language: stored }; } }, onChanged: { addListener: (fn) => heard.push(fn) } },
    },
  };
  vm.runInNewContext(read("i18n.js"), sandbox);
  return { ...sandbox.ChekhovsGunI18n, change: (value, area = "sync") => heard.forEach((fn) => fn({ language: { newValue: value } }, area)) };
}

const code = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const literal = (text) => JSON.parse(`"${text}"`);

test("every sentence the interface shows has an English one", () => {
  const { EN } = load();
  const missing = new Set();
  // 中文 names itself in the language list.
  const need = (text) => { if (HAN.test(text) && text !== "中文" && !Object.hasOwn(EN, text)) missing.add(text); };
  for (const name of SCRIPTS) {
    for (const [, text] of code(read(name)).matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) {
      if (HAN.test(text) && !/[<>]|\$\{/.test(text)) need(literal(text));
    }
  }
  for (const name of [...SCRIPTS, "i18n.js"]) {
    for (const [, text] of code(read(name)).matchAll(/\bt\("((?:[^"\\\n]|\\.)*)"/g)) need(literal(text));
  }
  for (const name of PAGES) {
    const body = read(name).replace(/<!--[\s\S]*?-->|<style>[\s\S]*?<\/style>/g, "");
    for (const [, text] of body.matchAll(/>([^<]+)</g)) need(text.trim().replace(/\s+/g, " "));
    for (const [, text] of body.matchAll(/(?:placeholder|title|aria-label|href)="([^"]*)"/g)) need(text);
  }
  // What the worker answers with, shown by the pages through t().
  for (const name of ["background.js", "engine/llm.js"]) {
    for (const [, text] of code(read(name)).matchAll(/(?:error|message): "((?:[^"\\\n]|\\.)*)"/g)) need(literal(text));
  }
  const sandbox = {};
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(read("recipes.js"), sandbox);
  for (const recipe of sandbox.ChekhovsGunRecipes.RECIPES) {
    need(recipe.label);
    need(recipe.favorites?.named || "");
    need(recipe.favorites?.how || "");
  }
  assert.deepEqual([...missing], []);
});

test("no Chinese is shown without going through the dictionary", () => {
  // Tables whose entries are translated where they are used.
  const TABLES = /^\s*(?:youtube|wechat|jianshu|medium|HTTP_\d+|TIMEOUT|EMPTY_LENGTH|NETWORK|OFF|SETTINGS): |const (?:LETTER|ORPHAN|MODEL_HINT) |name: "(?:Claude|DeepSeek) /;
  for (const name of SCRIPTS) {
    const loose = code(read(name)).split("\n")
      .filter((line) => !TABLES.test(line))
      .map((line) => line.replace(/\bt\("(?:[^"\\]|\\.)*"/g, "").replace(/\|\| "(?:[^"\\]|\\.)*"\)/g, ""))
      .filter((line) => HAN.test(line));
    assert.deepEqual(loose, [], name);
  }
});

test("the English side is English, and keeps the blanks to fill in", () => {
  const { EN } = load();
  const blanks = (text) => [...text.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
  for (const [zh, en] of Object.entries(EN)) {
    if (zh === "English") continue; // the link that names the other language
    assert.ok(!HAN.test(en), `${zh} → ${en}`);
    assert.deepEqual(blanks(en), blanks(zh), zh);
  }
});

test("the language follows the browser until one is chosen", async () => {
  const cases = [["en-US", "auto", "en"], ["zh-CN", "auto", "zh"], ["zh-TW", "auto", "zh"], ["fr", "auto", "en"], ["zh-CN", "en", "en"], ["en-US", "zh", "zh"]];
  for (const [browser, stored, expected] of cases) {
    const i18n = load({ browser, stored });
    await i18n.ready;
    assert.equal(i18n.language(), expected, `${browser} ${stored}`);
  }
});

test("a switch reaches the scripts already running in open tabs", async () => {
  const i18n = load({ browser: "zh-CN" });
  await i18n.ready;
  assert.equal(i18n.t("学完了"), "学完了");
  i18n.change("en", "local");
  assert.equal(i18n.t("学完了"), "学完了", "another storage area is not the setting");
  i18n.change("en");
  assert.equal(i18n.t("学完了"), "Got it");
});

test("numbers are filled in, with the noun in the right number", () => {
  const { t } = load();
  assert.equal(t("你收藏过 {n} 条相关的", { n: 1 }), "You saved 1 related thing");
  assert.equal(t("你收藏过 {n} 条相关的", { n: 3 }), "You saved 3 related things");
  assert.equal(t("服务商返回了错误（HTTP 500）。"), "The provider returned an error (HTTP 500).");
  assert.equal(t("一句没有翻译的话"), "一句没有翻译的话");
  assert.equal(load({ browser: "zh-CN" }).t("你收藏过 {n} 条相关的", { n: 3 }), "你收藏过 3 条相关的");
});

test("an error is shown only when it was written for the user", () => {
  const { ours } = load();
  assert.equal(ours("这条在别的网站上，打开它再收"), "这条在别的网站上，打开它再收");
  assert.equal(ours("Could not establish connection."), "");
  assert.equal(ours(undefined), "");
});

test("the language list names each language in itself, whatever the page's language", () => {
  const list = read("options.html").match(/<select id="language"[\s\S]*?<\/select>/)[0];
  assert.match(list, /<option value="zh"[^>]*\btranslate="no"[^>]*>中文</);
  assert.match(list, /<option value="en"[^>]*\btranslate="no"[^>]*>English</);
  // apply() on a page with one marked and one unmarked node.
  const node = (data, marked) => ({ data, parentElement: { closest: (s) => (marked && s === '[translate="no"]' ? {} : null) } });
  const nodes = [node("English", true), node("提醒", false)];
  let next = 0;
  const sandbox = {
    chrome: { i18n: { getUILanguage: () => "en-US" }, storage: { sync: { get: async () => ({ language: "en" }) }, onChanged: { addListener() {} } } },
    location: { protocol: "chrome-extension:", reload() {} },
    localStorage: { getItem: () => "en", setItem() {} },
    NodeFilter: { SHOW_TEXT: 4 },
    document: { documentElement: { querySelectorAll: () => [] }, createTreeWalker: () => ({ nextNode: () => nodes[next++] || null }) },
  };
  vm.runInNewContext(read("i18n.js"), sandbox);
  assert.equal(nodes[0].data, "English");
  assert.equal(nodes[1].data, "Reminders");
});

test("a folder the scan named is shown in your language; one you named stays yours", () => {
  const { folderName, EN } = load();
  assert.equal(folderName("抖音收藏"), "Douyin favourites");
  assert.equal(folderName("提醒"), "提醒", "a word in the dictionary, but your own folder's name");
  assert.equal(load({ browser: "zh-CN" }).folderName("抖音收藏"), "抖音收藏");
  // Every fixed name a recipe gives a folder is one of them.
  for (const [, name] of read("recipes.js").matchAll(/folder: \(\) =>[^,]*?"([^"]*[\u4e00-\u9fff][^"]*)"/g)) {
    assert.ok(Object.hasOwn(EN, name), name);
    assert.notEqual(folderName(name), name, name);
  }
});
