/**
 * Worker wiring for the model: a save made while the model is still loading
 * must wait for it, and a transient encoder error must not stop the re-embed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";

const alarmListeners = [];
const created = [];
const cleared = [];
let warmups = 0;
const storage = { sync: {}, session: {}, local: {} };
const area = (name) => ({
  async get(defaults) {
    if (Array.isArray(defaults)) return Object.fromEntries(defaults.map((k) => [k, storage[name][k]]));
    if (typeof defaults === "string") return { [defaults]: storage[name][defaults] };
    return { ...(defaults || {}), ...storage[name] };
  },
  async set(values) { Object.assign(storage[name], values); },
  async remove(keys) { for (const key of [keys].flat()) delete storage[name][key]; },
});
const listeners = [];
let embedFails = 0;
let warmupDelay = 0;
globalThis.chrome = {
  runtime: {
    lastError: null, id: "t",
    getURL: (p) => `chrome-extension://t/${p}`,
    onMessage: { addListener: (fn) => listeners.push(fn) },
    onConnect: { addListener() {} },
    onInstalled: { addListener() {} }, onStartup: { addListener() {} },
    async getContexts() { return [{ contextType: "OFFSCREEN_DOCUMENT" }]; },
    sendMessage(message, cb) {
      if (message && message.target === "offscreen") {
        const reply = () => {
          if (message.type === "warmup") { warmups += 1; return cb({ ok: true, status: { state: "ready" } }); }
          if (embedFails > 0) { embedFails -= 1; return cb({ ok: false, error: "blip" }); }
          cb({ ok: true, vectors: message.texts.map(() => Array.from({ length: 384 }, (_, i) => (i ? 0 : 1))) });
        };
        if (message.type === "warmup" && warmupDelay) setTimeout(reply, warmupDelay); else reply();
        return;
      }
      for (const l of listeners) l(message, { id: "t", url: "chrome-extension://t/popup.html" }, cb);
    },
  },
  storage: { sync: area("sync"), session: area("session"), local: area("local"), onChanged: { addListener() {} } },
  alarms: {
    create: (n) => created.push(n), clear: (n) => cleared.push(n), get: async () => undefined,
    onAlarm: { addListener: (fn) => alarmListeners.push(fn) },
  },
  offscreen: { async createDocument() {}, async closeDocument() {} },
};
globalThis.fetch = async () => ({ ok: true, status: 200 }); // this build ships the model
globalThis.indexedDB = new IDBFactory();
warmupDelay = 2000; // longer than the 1.5 s boot grace
const send = (message) => new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
await import("../background.js");
const { IdbStore } = await import("../platform/idb.js");
const side = new IdbStore(globalThis.indexedDB);

const payload = (n) => ({
  url: `https://www.zhihu.com/p/${n}`, source: "zhihu", media_kind: "post",
  title: `标题${n}`, text: `正文${n}`, tags: [], origin: "toolbar",
});

test("L10: a save made while the model loads is embedded by the model", async () => {
  const response = await send({ type: "capture", payload: payload(1) });
  assert.equal(response.ok, true);
  const [row] = await side.allChunks();
  assert.equal(row.embedder, "bekko-a8m:384");
});

/** Another start of the worker in the same browser session. */
const restart = async (n) => {
  created.length = listeners.length = alarmListeners.length = 0; // the old worker is gone
  await import(`../background.js?start=${n}`);
  await new Promise((resolve) => setTimeout(resolve, 100));
};

test("a later worker start neither loads the model again nor wakes itself for nothing", async () => {
  assert.equal(warmups, 1);
  await restart(2);
  assert.equal(warmups, 1, "the first text to embed opens the document");
  assert.deepEqual(created, [], "every passage is in the model's space already");
});

test("M08: a transient encoder error keeps the re-embed alarm alive", async () => {
  embedFails = 1;
  await send({ type: "capture", payload: payload(2) }); // demotes, stored as hash
  const status = (await send({ type: "status" })).status;
  assert.equal(status.model, null);
  cleared.length = 0;
  await Promise.all(alarmListeners.map((fn) => fn({ name: "chekhovsgun-reembed" })));
  assert.ok(!cleared.includes("chekhovsgun-reembed"), "the alarm must survive a model hiccup");
});

test("after a failure the next start checks the model again and picks the work up", async () => {
  warmupDelay = 0;
  await restart(3);
  assert.equal(warmups, 2);
  assert.deepEqual(created, ["chekhovsgun-reembed"], "one save is still in the hashing space");
});
