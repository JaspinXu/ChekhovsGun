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
