/**
 * The service worker's handle on the neural encoder living in the offscreen
 * document, plus the policy for when to use it.
 *
 * The contract is the same one `HashingEmbedder` implements, so `LocalEngine`
 * cannot tell them apart. What this adds is the decision about *which* one is
 * in play, and the guarantee that a model which is missing, still loading, or
 * broken never takes retrieval down with it.
 */

const OFFSCREEN_PATH = "offscreen.html";
const MODEL_SIGNATURE = "multilingual-e5-small:384";
const MODEL_FILE = "models/multilingual-e5-small/config.json";
// A partial unzip can leave config.json without the weights.
const MODEL_WEIGHTS = "models/multilingual-e5-small/onnx/model_quantized.onnx";

const EMBED_SLICE = 32;

let creating = null;

/**
 * Chrome allows exactly one offscreen document per extension, and calling
 * `createDocument` twice — or racing two calls — throws. Both guards matter:
 * the service worker restarts constantly, so this runs far more often than it
 * looks like it should.
 */
async function ensureOffscreen() {
  if (!chrome.offscreen) throw new Error("offscreen API unavailable");
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (existing && existing.length) return;
  if (creating) {
    await creating;
    return;
  }
  creating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ["WORKERS"],
    justification: "Runs the on-device sentence encoder that ranks your saves.",
  });
  try {
    await creating;
  } catch (error) {
    // getContexts() can answer just before another caller's createDocument
    // lands; losing that race means the document exists, which is the goal.
    if (!/single offscreen/i.test(String(error && error.message))) throw error;
  } finally {
    creating = null;
  }
}

function sendToOffscreen(message, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("encoder timed out")), timeoutMs);
    chrome.runtime.sendMessage({ ...message, target: "offscreen" }, (response) => {
      clearTimeout(timer);
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response || !response.ok) {
        const detail = response && (response.error || (response.status && response.status.detail));
        reject(new Error(detail || "encoder failed"));
        return;
      }
      resolve(response);
    });
  });
}

export class ModelEmbedder {
  constructor(signature = MODEL_SIGNATURE) {
    this.signature = signature;
    this.name = "multilingual-e5-small";
  }

  async _embed(texts, kind) {
    if (!texts.length) return [];
    await ensureOffscreen();
    // Slices keep one message well inside the 60 s timeout on a slow machine.
    const out = [];
    for (let i = 0; i < texts.length; i += EMBED_SLICE) {
      const { vectors } = await sendToOffscreen({ type: "embed", texts: texts.slice(i, i + EMBED_SLICE), kind });
      for (const v of vectors) out.push(Float32Array.from(v));
    }
    return out;
  }

  /** Indexed passages. */
  async embed(texts) {
    return this._embed(texts, "passage");
  }

  /** The thing the user is looking at, or typed. */
  async embedOne(text) {
    const [vector] = await this._embed([text], "query");
    return vector;
  }

  /**
   * Does this build ship the model at all? The lite zip does not, and asking
   * the extension's own files is far cheaper than an offscreen round trip.
   */
  static installed() {
    // A yes holds for this worker's life: a package changes only with a
    // reload, which starts a new worker. A no is cheap to ask again.
    ModelEmbedder._installed ||= ModelEmbedder._lookForFiles().then((found) => {
      if (!found) ModelEmbedder._installed = null;
      return found;
    });
    return ModelEmbedder._installed;
  }

  static async _lookForFiles() {
    try {
      for (const file of [MODEL_FILE, MODEL_WEIGHTS]) {
        // One byte, not HEAD: chrome-extension:// ignores HEAD and reads the
        // whole file, and 118 MB of weights stayed in memory on every call.
        const response = await fetch(chrome.runtime.getURL(file), { headers: { Range: "bytes=0-0" } });
        await response.body?.cancel();
        if (!response.ok) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Close the offscreen document; it holds the WASM runtime in memory. */
  static async release() {
    try {
      const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
      if (existing && existing.length) await chrome.offscreen.closeDocument();
    } catch {
      // Already gone, or the API is missing: either way there is nothing held.
    }
  }

  /** Is the model actually present and loadable? Never throws. */
  static async probe() {
    ModelEmbedder.lastProbeError = "";
    try {
      await ensureOffscreen();
      const response = await sendToOffscreen({ type: "warmup" }, 120_000);
      const ready = Boolean(response.status && response.status.state === "ready");
      if (!ready) ModelEmbedder.lastProbeError = (response.status && response.status.detail) || "";
      return ready;
    } catch (error) {
      ModelEmbedder.lastProbeError = String(error && error.message ? error.message : error || "");
      return false;
    }
  }
}

/**
 * Wraps the neural encoder so that a failure at query time falls back to the
 * hashing embedder for that call instead of failing the query.
 *
 * The signature reported is the *fallback's* whenever the model is not
 * currently usable, because the signature is what decides which stored vectors
 * retrieval is allowed to compare against. Reporting the model's signature
 * while actually returning hashed vectors would silently mix two vector spaces
 * in one ranking — the one failure mode that produces confidently wrong results
 * rather than merely worse ones.
 */
export class FallbackEmbedder {
  /**
   * @param {{retryMs?: number, now?: () => number}} options `retryMs` is how
   *   long a model that failed stays out before one embed tries it again.
   */
  constructor(model, hash, { retryMs = 60_000, now = Date.now, probeTimeoutMs = 3_000 } = {}) {
    this.model = model;
    this.hash = hash;
    this.usingModel = false;
    this.lastError = "";
    this.retryMs = retryMs;
    this.probeTimeoutMs = probeTimeoutMs;
    this._failures = 0; // consecutive; stretches the cooldown
    this._now = now;
    this._retryAt = 0; // 0: never retry on its own
  }

  get signature() {
    return this.usingModel ? this.model.signature : this.hash.signature;
  }

  /** Called once the model has been confirmed loadable. */
  promote() {
    this.usingModel = true;
    this.lastError = "";
    this._retryAt = 0;
    this._failures = 0;
  }

  /**
   * A demotion caused by an error is temporary: the model gets another chance
   * after `retryMs`. One without an error is a deliberate switch-off.
   */
  demote(error) {
    this.usingModel = false;
    this.lastError = String(error && error.message ? error.message : error || "");
    if (!error) {
      this._retryAt = 0;
      this._failures = 0;
      return;
    }
    // 1x, 5x, 30x the base cooldown, then stay there: a permanently broken
    // model must not be probed every minute for the life of the worker.
    const steps = [1, 5, 30];
    this._retryAt = this._now() + this.retryMs * steps[Math.min(this._failures, steps.length - 1)];
    this._failures += 1;
  }

  /** Has a failed model sat out long enough to be tried again? */
  get retryDue() {
    return !this.usingModel && this._retryAt > 0 && this._now() >= this._retryAt;
  }

  /** Try the model once; promote on success. Never throws. */
  async retryModel() {
    if (!this.retryDue) return this.usingModel;
    this._retryAt = this._now() + this.retryMs; // one caller probes at a time
    let timer;
    try {
      // Bounded: a hung offscreen document must not stall a capture or relate.
      await Promise.race([
        this.model.embedOne("ok"),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("model probe timed out")), this.probeTimeoutMs);
        }),
      ]);
      this.promote();
    } catch (error) {
      this.demote(error);
    } finally {
      clearTimeout(timer);
    }
    return this.usingModel;
  }

  async embedWithSignature(texts, { query = false } = {}) {
    if (this.retryDue) await this.retryModel();
    const encoder = this.usingModel ? this.model : this.hash;
    const run = async (backend) => {
      if (!query) return { vectors: await backend.embed(texts), signature: backend.signature };
      // One query at a time: a padded batch shifts q8 outputs.
      const vectors = [];
      for (const text of texts) vectors.push(await backend.embedOne(text));
      return { vectors, signature: backend.signature };
    };
    try {
      return await run(encoder);
    } catch (error) {
      if (encoder === this.hash) throw error;
      this.demote(error);
      return run(this.hash);
    }
  }

  async embed(texts) {
    return (await this.embedWithSignature(texts)).vectors;
  }

  async embedOne(text) {
    return (await this.embedWithSignature([text], { query: true })).vectors[0];
  }
}
