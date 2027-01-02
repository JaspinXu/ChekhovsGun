/** The rows beside the library (`said`): what a site said about a save. */
import test from "node:test";
import assert from "node:assert/strict";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { IdbStore } from "../platform/idb.js";

globalThis.IDBKeyRange = IDBKeyRange;
const withItems = async (...ids) => {
  const store = new IdbStore(new IDBFactory());
  for (const id of ids) await store.putItem({ id, source: "bilibili" });
  return store;
};
const row = (id, extra = {}) => ({ id, at: 1, passages: [{ kind: "transcript", text: id, start: 0 }], ...extra });

test("a library from before opens with everything in it, and room for what is said", async () => {
  const factory = new IDBFactory();
  const old = await new Promise((resolve) => {
    const request = factory.open("chekhovsgun", 1);
    request.onupgradeneeded = () => {
      const items = request.result.createObjectStore("items", { keyPath: "id" });
      for (const name of ["source", "savedAt", "status", "url"]) items.createIndex(name, name);
      const chunks = request.result.createObjectStore("chunks", { keyPath: "id" });
      for (const name of ["itemId", "embedder"]) chunks.createIndex(name, name);
      request.result.createObjectStore("meta", { keyPath: "key" });
      request.result.createObjectStore("events", { keyPath: "id", autoIncrement: true }).createIndex("ts", "ts");
      items.put({ id: "a", title: "老收藏", source: "bilibili" });
    };
    request.onsuccess = () => resolve(request.result);
  });
  old.close();
  const store = new IdbStore(factory);
  assert.equal((await store.getItem("a")).title, "老收藏");
  assert.equal(await store.putSaid(row("a")), true);
  assert.deepEqual(Object.keys(await store.getSaid(["a", "b"])), ["a"]);
});

test("a row goes with its save, and none is kept for one that is gone", async () => {
  const store = await withItems("a");
  assert.equal(await store.putSaid(row("b")), false);
  await store.putSaid(row("a"));
  await store.deleteItem("a");
  assert.deepEqual(await store.getSaid(["a", "b"]), {});
});

test("a row to be asked about again counts as missing once its time has come", async () => {
  const store = await withItems("a", "b");
  await store.putSaid(row("a"));
  await store.putSaid(row("b", { again: 1000 }));
  assert.deepEqual([...(await store.saidIds(999))].sort(), ["a", "b"]);
  assert.deepEqual([...(await store.saidIds(1000))], ["a"]);
});

test("all rows are read, in batches, each once", async () => {
  const ids = Array.from({ length: 95 }, (_, i) => `v${i}`);
  const store = await withItems(...ids);
  for (const id of ids) await store.putSaid(row(id));
  const sizes = [];
  const seen = [];
  for await (const rows of store.said()) { sizes.push(rows.length); seen.push(...rows.map((one) => one.id)); }
  assert.deepEqual(sizes, [40, 40, 15]);
  assert.deepEqual(seen.sort(), ids.sort());
});
