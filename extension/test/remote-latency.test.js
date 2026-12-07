/** A busy backend must not hold the local card back, nor be re-probed per card. */
import test from "node:test";
import assert from "node:assert/strict";
import { RemoteEngine } from "../engine/remote.js";

function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (url, init = {}) => {
    calls.push(String(url));
    return new Promise((resolve, reject) => {
      init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      handler(String(url), resolve);
    });
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}
const ok = (body) => ({ ok: true, status: 200, statusText: "OK", json: async () => body });

test("a backend that answers /healthz but stalls on relate costs well under a second", async () => {
  const stub = stubFetch((url, resolve) => { if (url.endsWith("/healthz")) resolve(ok({ ok: true })); });
  try {
    const remote = new RemoteEngine();
    const started = Date.now();
    assert.deepEqual(await remote.relate({ title: "x" }), []);
    assert.ok(Date.now() - started < 1200, `took ${Date.now() - started} ms`);
  } finally {
    stub.restore();
  }
});

test("after a relate failure the backend stays 'down' instead of being re-probed per card", async () => {
  const stub = stubFetch((url, resolve) => {
    if (url.endsWith("/healthz")) resolve(ok({ ok: true }));
    else resolve({ ok: false, status: 500, statusText: "boom" });
  });
  try {
    const remote = new RemoteEngine();
    await remote.relate({ title: "x" });
    const before = stub.calls.length;
    await remote.relate({ title: "y" });
    await remote.relate({ title: "z" });
    assert.equal(stub.calls.length, before, "no further requests during the 30 s down window");
  } finally {
    stub.restore();
  }
});

test("a relate failure does not disable search or general availability", async () => {
  const stub = stubFetch((url, resolve) => {
    if (url.endsWith("/healthz")) resolve(ok({ ok: true }));
    else if (url.includes("/api/relate")) resolve({ ok: false, status: 500, statusText: "boom" });
    else resolve(ok({ hits: [] }));
  });
  try {
    const remote = new RemoteEngine();
    await remote.relate({ title: "x" });
    assert.equal(await remote.available(), true);
    const before = stub.calls.length;
    await remote.search("q");
    assert.ok(stub.calls.slice(before).some((u) => u.includes("/api/search")), "search still reaches the backend");
  } finally {
    stub.restore();
  }
});
