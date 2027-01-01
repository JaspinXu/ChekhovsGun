/**
 * The palette lives in several places that cannot share a file: ui.css, the card's
 * closed shadow root in content.js, the dashboard's app.css and the landing page.
 * These keep a platform the same colour everywhere, and readable.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const read = async (path) => (await readFile(new URL(`../../${path}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const [ui, content, app, page, site, marksSource, recipesSource] = await Promise.all(
  ["extension/ui.css", "extension/content.js", "chekhovsgun/server/static/app.css", "site/site.js", "site/site.css",
    "extension/marks.js", "extension/recipes.js"].map(read));

const colours = (text, pattern) => Object.fromEntries([...text.matchAll(pattern)].map(([, name, value]) => [name, value]));
const SITES = colours(ui, /\[data-src=(\w+)\] \{ --c: (#[0-9a-f]{6}); \}/g);
const token = (text, name) => text.match(new RegExp(`--${name}: (#[0-9a-f]{6})`))?.[1];

const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const luminance = (channels) => channels
  .map((v) => v / 255)
  .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

test("every platform the card can name has its own colour", () => {
  const names = [...content.match(/const SOURCE_LABEL = \{([\s\S]*?)\};/)[1].matchAll(/(\w+): "/g)].map((m) => m[1]);
  assert.ok(names.length > 15);
  assert.deepEqual(names.filter((name) => !SITES[name]), ["web", "local"], "only the sources that are not a platform stay grey");
});

test("a platform is the same colour in the card, the pages and the dashboard", () => {
  assert.deepEqual(colours(content, /\[data-src=(\w+)\] \{ --c: (#[0-9a-f]{6}); \}/g), SITES);
  assert.deepEqual(colours(app, /\.dot\.(\w+) \{ background: (#[0-9a-f]{6}); \}/g), SITES);
});

test("every site the landing page shows and every site with an import button has its own mark", () => {
  const node = (tag) => ({ tag, attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, append(...c) { this.children.push(...c); } });
  const sandbox = { self: {}, document: { createElementNS: (_, tag) => node(tag) } };
  vm.runInNewContext(marksSource, sandbox);
  const { mark, tint, names } = sandbox.self.ChekhovsGunMarks;
  const shown = [...page.match(/const SITES = \[([\s\S]*?)\n {2}\];/)[1].matchAll(/\["(\w+)", "/g)].map((m) => m[1]);
  assert.ok(shown.length >= 13);
  const imported = [...recipesSource.matchAll(/\n {6}name: "(\w+)",([\s\S]*?)(?=\n {6}name: "|$)/g)].filter(([, , rule]) => /\n {6}favorites: \{/.test(rule)).map(([, name]) => name);
  assert.ok(imported.length >= 8);
  assert.deepEqual([...shown, ...imported].filter((name) => !SITES[name] || !mark(name)), []);
  for (const name of names) {
    const { attrs, children } = mark(name);
    assert.match(attrs.viewBox, /^-?[\d.]+ -?[\d.]+ ([\d.]+) \1$/, name);
    assert.equal(attrs["aria-hidden"], "true", "the name beside it says which site it is");
    assert.ok(children.every((path) => /^[Mm][\d\sa-zA-Z.,-]+$/.test(path.attrs.d)), name);
    assert.match(tint(name), /^#[0-9a-f]{6}$/);
  }
  assert.equal(mark("reddit"), null, "no mark: the button falls back to the first letter of its name");
});

test("platform labels stay readable on their own tint", () => {
  for (const [name, value] of Object.entries(SITES)) {
    const ink = rgb(value);
    const tint = ink.map((v) => v * 0.1 + 255 * 0.9); // color-mix(… 10%, #fff)
    assert.ok(contrast(ink, tint) >= 4.5, `${name}: ${contrast(ink, tint).toFixed(2)}`);
  }
});

test("paper, lines and the colour of what to press match across the copies", () => {
  for (const [mine, theirs] of [["bg", "paper"], ["sunken", "paper-sunken"], ["line", "rule"], ["accent", "beak"]])
    assert.equal(token(app, theirs), token(ui, mine), `app.css --${theirs}`);
  for (const [mine, theirs] of [["bg", "bg"], ["sunken", "sunken"], ["line", "line"], ["beam", "beam"]])
    assert.equal(token(site, theirs), token(ui, mine), `site.css --${theirs}`);
  for (const name of ["line", "sunken", "accent"]) assert.equal(token(content, name), token(ui, name), `content.js --${name}`);
});
