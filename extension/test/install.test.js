/**
 * Install / upgrade lifecycle: Chrome never injects manifest content scripts
 * into tabs that were already open, so without a re-injection the first 收藏
 * click after install is silent and after an upgrade the old script is orphaned.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf-8"));
const recipesSource = readFileSync(new URL("../recipes.js", import.meta.url), "utf-8");

test("manifest matches cover every host a recipe claims", () => {
  const sandbox = { self: {}, document: { querySelector: () => null, querySelectorAll: () => [] },
    location: { pathname: "/", hostname: "x.com", href: "https://x.com/", search: "" },
    Node: {}, NodeFilter: {}, setTimeout };
  vm.runInNewContext(recipesSource, sandbox);
  const hosts = sandbox.self.ChekhovsGunRecipes.RECIPES.flatMap((r) => r.hosts)
    .filter((h) => h !== "youtu.be"); // only redirects
  const matches = manifest.content_scripts[0].matches;
  const covered = (h) => matches.includes(`https://${h}/*`) || matches.includes(`https://*.${h.split(".").slice(-2).join(".")}/*`);
  const missing = hosts.filter((h) => !covered(h));
  assert.deepEqual([...missing], []);
});

test("host_permissions mirror content_scripts matches so open tabs can be re-injected", () => {
  assert.deepEqual([...manifest.host_permissions].sort(), [...manifest.content_scripts[0].matches].sort());
  assert.ok(!manifest.host_permissions.some((p) => /127\.0\.0\.1|localhost/.test(p)));
});

test("onInstalled injects the content script into already-open matching tabs", async () => {
  const installed = [];
  const injected = [];
  globalThis.chrome = {
    runtime: {
      id: "t", lastError: null, getManifest: () => manifest, getURL: (p) => `chrome-extension://t/${p}`,
      onMessage: { addListener() {} }, onConnect: { addListener() {} }, onStartup: { addListener() {} },
      onInstalled: { addListener: (fn) => installed.push(fn) },
      async getContexts() { return []; }, sendMessage() {},
    },
    storage: {
      sync: { async get(d) { return { ...d }; }, async set() {} },
      session: { async get() { return {}; }, async set() {} },
      local: { async get() { return {}; }, async set() {} },
      onChanged: { addListener() {} },
    },
    alarms: { create() {}, clear() {}, get: async () => undefined, onAlarm: { addListener() {} } },
    offscreen: { async createDocument() { throw new Error("no"); }, async closeDocument() {} },
    tabs: {
      create() {},
      async query({ url }) {
        assert.ok(Array.isArray(url) && url.includes("https://*.zhihu.com/*"));
        return [{ id: 5, url: "https://www.zhihu.com/question/1" }, { id: 6, url: "https://zhihu.com/" }];
      },
    },
    scripting: {
      async executeScript(opts) {
        injected.push(opts);
        if (opts.target.tabId === 6) throw new Error("Cannot access contents of the page");
      },
    },
  };
  const { IDBFactory } = await import("fake-indexeddb");
  globalThis.indexedDB = new IDBFactory();
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  await import("../background.js");
  assert.equal(installed.length, 1);
  await installed[0]({ reason: "update" });
  assert.deepEqual(injected.map((o) => o.target.tabId), [5, 6], "one failing tab must not stop the rest");
  assert.deepEqual(injected[0].files, ["i18n.js", "recipes.js", "lists.js", "gull.js", "content.js"]);
});

// ---- orphaned content script (extension reloaded under an open tab) ----
const contentSource = ["i18n.js", "content.js"].map((name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf-8")).join("\n");

function runContent({ sendMessage }) {
  const toasts = [];
  const timers = [];
  const intervals = [];
  const cleared = [];
  const listeners = [];
  const chrome = {
    runtime: { id: "ext", lastError: null, sendMessage, onMessage: { addListener: (fn) => listeners.push(fn) } },
  };
  const sandbox = {
    chrome, self: {}, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 }, NodeFilter: { SHOW_TEXT: 4 },
    URLSearchParams, console, String, Math, Number, Array, Object, Promise, JSON,
    location: { pathname: "/p/1", hostname: "example.com", href: "https://example.com/p/1", search: "" },
    sessionStorage: { getItem: () => null, setItem() {} },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: (id) => cleared.push(id),
    setInterval: (fn) => { intervals.push(fn); return intervals.length; },
    clearInterval: (id) => cleared.push(`i${id}`),
    addEventListener() {},
  };
  sandbox.window = sandbox;
  sandbox.document = {
    title: "一篇文章", body: null,
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, addEventListener() {},
    createElement: () => ({
      style: {}, remove() {},
      attachShadow: () => {
        const root = { set innerHTML(v) { toasts.push(v); }, querySelector: () => null };
        return root;
      },
    }),
    documentElement: { appendChild() {}, contains: () => true },
  };
  vm.runInNewContext(recipesSource, sandbox);
  vm.runInNewContext(contentSource, sandbox);
  return { toasts, timers, intervals, cleared, listeners, chrome };
}

test("an orphaned content script says 'refresh the page' in Chinese, never the raw error", async () => {
  const { toasts, listeners, timers, chrome } = runContent({
    sendMessage() { throw new Error("Extension context invalidated."); },
  });
  chrome.runtime.id = undefined; // what Chrome does once the extension is reloaded
  const done = new Promise((resolve) => listeners[0]({ type: "captureNow", origin: "toolbar" }, null, resolve));
  await done;
  timers.forEach((t) => t.ms === 2500 && t.fn());
  const text = toasts.join("\n");
  assert.ok(!/Extension context invalidated|Error:/.test(text), text);
  assert.ok(!text.includes("正在收进"), "no 'saving' toast when nothing can be saved");
  assert.match(text, /刷新/);
});

test("an orphaned content script stops its href poll", () => {
  const { intervals, chrome, cleared } = runContent({ sendMessage() {} });
  chrome.runtime.id = undefined; // what Chrome does once the extension is reloaded
  intervals[0]();
  assert.ok(cleared.includes("i1"), "poll interval must be cleared once the context is gone");
});
