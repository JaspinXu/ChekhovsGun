import test from "node:test";
import assert from "node:assert/strict";
import { ModelEmbedder } from "../engine/embed-proxy.js";

function stubChrome(reply) {
  globalThis.chrome = {
    runtime: {
      lastError: null,
      getURL: (p) => `chrome-extension://t/${p}`,
      getContexts: async () => [{}],
      sendMessage: (_m, cb) => cb(reply),
    },
    offscreen: { createDocument: async () => {}, closeDocument: async () => {} },
  };
}

test("a failed warmup keeps the offscreen detail for the settings page", async () => {
  stubChrome({ ok: false, status: { state: "unavailable", detail: "model_quantized.onnx 404" } });
  assert.equal(await ModelEmbedder.probe(), false);
  assert.match(ModelEmbedder.lastProbeError, /model_quantized\.onnx 404/);
});

test("a partial unzip (config.json without the .onnx) does not count as installed", async () => {
  stubChrome({});
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: String(url).endsWith("config.json") });
  try {
    assert.equal(await ModelEmbedder.installed(), false);
  } finally {
    globalThis.fetch = original;
  }
});

test("asking whether the model is there never reads the 118 MB of it", async () => {
  // chrome-extension:// ignores HEAD and streams the whole file. The library
  // page asks every three seconds while it welcomes a new user, and each
  // answer left ~135 MB behind until the browser ran out of memory.
  stubChrome({});
  const original = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (url, init = {}) => {
    asked.push({ url: String(url), range: new Headers(init.headers).get("Range") });
    return { ok: true, body: { cancel: async () => {} } };
  };
  try {
    const answers = await Promise.all([ModelEmbedder.installed(), ModelEmbedder.installed()]);
    assert.deepEqual([...answers, await ModelEmbedder.installed()], [true, true, true]);
    const weights = asked.filter((a) => a.url.endsWith(".onnx"));
    assert.deepEqual(weights.map((a) => a.range), ["bytes=0-0"], "one request, for one byte");
  } finally {
    globalThis.fetch = original;
  }
});
