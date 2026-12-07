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
