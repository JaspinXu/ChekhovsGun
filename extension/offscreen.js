/**
 * The sentence encoder's home.
 *
 * An MV3 service worker is stopped after roughly 30 seconds idle, and a page
 * visit wakes it again. The encoder lives here instead, in a document with a
 * lifetime of its own, so a run of pages shares one loaded model.
 *
 * It does not stay for ever: a loaded model is a few hundred megabytes, and
 * most of a day is spent on pages this extension has nothing to say about.
 * Loading takes well under a second, so after a few minutes without a question
 * the document closes itself, and the next question opens a new one
 * (`ensureOffscreen` in engine/embed-proxy.js).
 *
 * Everything comes from inside the extension package. MV3's CSP forbids remote
 * code, and an encoder on this machine is the point: what you read is never
 * sent anywhere.
 *
 * If the model is not in the package, this reports `unavailable` and the
 * service worker keeps using the hashing embedder. That is the documented
 * state of the lite build, not an error path.
 */

import { Encoder } from "./engine/encoder.js";

const MODEL_ROOT = "models/bekko-a8m/";
const VENDOR = "vendor/";
const REST_AFTER_MS = 5 * 60 * 1000;

let loading = null;
let status = { state: "idle", detail: "" };
let working = 0;
let rest = 0;

async function read(file) {
  const response = await fetch(chrome.runtime.getURL(MODEL_ROOT + file));
  if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
  return response.arrayBuffer();
}

function load() {
  loading ||= (async () => {
    status = { state: "loading", detail: "" };
    const ort = await import(chrome.runtime.getURL(VENDOR + "ort.wasm.min.mjs"));
    ort.env.wasm.wasmPaths = chrome.runtime.getURL(VENDOR);
    // Threads need cross-origin isolation, which this page does not have.
    ort.env.wasm.numThreads = 1;
    const encoder = await Encoder.load(ort, read);
    status = { state: "ready", detail: "" };
    return encoder;
  })().catch((error) => {
    loading = null;
    status = { state: "unavailable", detail: message(error) };
    throw error;
  });
  return loading;
}

const message = (error) => String(error && error.message ? error.message : error);

/** Run a request with the document kept open; the countdown starts over when the last one ends. */
async function busy(work) {
  working += 1;
  clearTimeout(rest);
  try {
    return await work();
  } finally {
    working -= 1;
    if (!working) rest = setTimeout(() => window.close(), REST_AFTER_MS);
  }
}

chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
  if (!request || request.target !== "offscreen") return false;

  if (request.type === "embed") {
    busy(async () => (await load()).embed(request.texts || []))
      .then((vectors) => sendResponse({ ok: true, vectors: vectors.map((v) => Array.from(v)) }))
      .catch((error) => sendResponse({ ok: false, error: message(error) }));
    return true; // keep the channel open for the async reply
  }

  if (request.type === "warmup") {
    busy(load).then(
      () => sendResponse({ ok: true, status }),
      () => sendResponse({ ok: false, status })
    );
    return true;
  }

  return false;
});
