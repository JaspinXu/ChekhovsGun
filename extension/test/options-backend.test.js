/**
 * useBackend syncs across devices but the loopback host permission does not.
 * A second machine must not open with a ticked, silently unreachable backend.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../options.js", import.meta.url), "utf-8");

test("options unticks a synced useBackend without host permission, without persisting it", async () => {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, {
      id, value: "", checked: false, hidden: false, textContent: "", dataset: {},
      classList: { add() {}, remove() {} }, append() {}, addEventListener() {},
    });
    return els.get(id);
  };
  const stored = { useBackend: true, serverUrl: "http://127.0.0.1:8700" };
  const sandbox = {
    document: {
      getElementById: el, hidden: false, addEventListener() {},
      createElement: () => ({ dataset: {}, append() {} }), querySelectorAll: () => [],
    },
    chrome: {
      storage: { sync: { async get(d) { return { ...d, ...stored }; }, async set(v) { Object.assign(stored, v); } } },
      permissions: { async contains() { return false; }, async request() { return false; } },
      runtime: { sendMessage: (m, cb) => cb({ ok: true, status: {} }) },
    },
    setTimeout: () => 0, clearTimeout() {}, Number, Math, Object, Promise,
  };
  vm.runInNewContext(source, sandbox);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(els.get("useBackend").checked, false);
  assert.equal(stored.useBackend, true, "must not write the reset to synced storage");
  assert.match(els.get("backendState").textContent, /授权|权限/);
});

test("AI explanation holds the provider's host only while it is on", async () => {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, {
      id, value: "", checked: false, hidden: false, textContent: "", dataset: {}, listeners: {},
      classList: { add() {}, remove() {} }, append() {},
      addEventListener(type, fn) { this.listeners[type] = fn; },
    });
    return els.get(id);
  };
  const local = {
    llmReview: { explain: true, provider: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-chat", apiKey: "k" },
  };
  const requested = [];
  const removed = [];
  const sandbox = {
    document: {
      getElementById: el, hidden: false, addEventListener() {},
      createElement: () => ({ dataset: {}, append() {} }), querySelectorAll: () => [],
    },
    chrome: {
      storage: {
        sync: { async get(d) { return { ...d }; }, async set() {} },
        local: { async get() { return { ...local }; }, async set(v) { Object.assign(local, v); } },
      },
      permissions: {
        async contains() { return false; },
        async request({ origins }) { requested.push(...origins); return true; },
        async remove({ origins }) { removed.push(...origins); return true; },
      },
      runtime: { sendMessage: (m, cb) => cb({ ok: true, status: {} }) },
    },
    setTimeout: () => 0, clearTimeout() {}, Number, Math, Object, Promise, URL,
  };
  vm.runInNewContext(source, sandbox);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  el("llmBaseUrl").value = "https://api.example.com/v1";
  await el("llmBaseUrl").listeners.change();
  assert.deepEqual(requested, ["https://api.example.com/*"]);
  assert.deepEqual(removed, ["https://api.deepseek.com/*"], "the old address is let go");

  el("llmExplain").checked = false;
  await el("llmExplain").listeners.change();
  assert.deepEqual(removed, ["https://api.deepseek.com/*", "https://api.example.com/*"],
    "switched off: no host is kept for a feature that is off");
  assert.equal(local.llmReview.explain, false);

  // Switching on asks for the host first, and refuses without a complete provider.
  el("llmKey").value = "";
  el("llmExplain").checked = true;
  await el("llmExplain").listeners.change();
  assert.equal(el("llmExplain").checked, false);
  assert.match(el("llmState").textContent, /先填好/);
  el("llmKey").value = "k2";
  el("llmExplain").checked = true;
  await el("llmExplain").listeners.change();
  assert.equal(local.llmReview.explain, true);
  assert.equal(local.llmReview.apiKey, "k2");
  assert.deepEqual(requested, ["https://api.example.com/*", "https://api.example.com/*"]);
});
