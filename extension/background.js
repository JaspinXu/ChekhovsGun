/**
 * The service worker: routing and orchestration, and nothing else.
 *
 * MV3 kills this worker after roughly 30 seconds idle and restarts it on the
 * next message, so it deliberately holds no state that matters. The library
 * lives in IndexedDB, the encoder lives in the offscreen document, and the
 * caches here are pure optimisation that cost nothing when they evaporate.
 *
 * Retrieval runs locally first. The Python backend, when one is running, is
 * queried in parallel and merged in — it adds Whisper transcripts and bulk
 * platform-API syncs the browser cannot do — but it is never required, and
 * every failure it can produce degrades to "fewer results".
 */

import { IdbStore } from "./platform/idb.js";
import { HashingEmbedder } from "./core/embed-hash.js";
import { deepLink } from "./core/deeplink.js";
import { STATUS_ACTIVE, STATUS_DIGESTED, makeItemId } from "./core/ids.js";
import { identifyUrl, urlDigest } from "./core/sites.js";
import { LocalEngine } from "./engine/local.js";
import { RemoteEngine } from "./engine/remote.js";
import { FallbackEmbedder, ModelEmbedder } from "./engine/embed-proxy.js";
import { federate } from "./engine/federate.js";
import { isConfigured, pick, providerOrigin, reviewCandidates, testConnection } from "./engine/review.js";

const DEFAULTS = {
  enabled: true,
  serverUrl: "http://127.0.0.1:8700",
  // Off until the user opts in on the options page, which is also where the
  // loopback host permission is requested. A standalone install should not ask
  // for network access it does not use, nor probe a port nobody is listening on.
  useBackend: false,
  // Per-source switches. A site absent from this map defaults to on, so adding
  // a recipe does not require touching settings.
  sites: {
    youtube: true, bilibili: true, zhihu: true, xiaohongshu: true, wechat: true,
    weibo: true, juejin: true, csdn: true, jianshu: true, reddit: true,
    x: true, stackoverflow: true, medium: true, douyin: true, tiktok: true, github: true,
  },
  // Capture automatically when you click a site's own 收藏 button. This is the
  // whole "只需要收藏" promise; turning it off leaves the toolbar button.
  captureOnSave: true,
  cooldownMinutes: 45,
  maxItems: 3,
  autoCollapse: false,
  useModel: true,
};

const CACHE_TTL_MS = 5 * 60 * 1000;
/** How long a message waits for the model to come online before using hashing. */
const BOOT_GRACE_MS = 1500;
// A save is written for good, so it is worth waiting for the model's cold load
// (otherwise it is stored as a hash vector and has to be converted later); a
// card that arrives half a minute late is not.
const CAPTURE_GRACE_MS = 30_000;
/** After a failed model load, leave it alone this long before trying again. */
const MODEL_RETRY_MS = 30 * 60 * 1000;
const MAX_REMEMBERED = 2000;
const cache = new Map(); // item key -> { at, payload }

const store = new IdbStore();
const hashEmbedder = new HashingEmbedder();
const embedder = new FallbackEmbedder(new ModelEmbedder(), hashEmbedder);
const local = new LocalEngine(store, embedder);
const remote = new RemoteEngine(DEFAULTS.serverUrl);

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  remote.setBaseUrl(stored.serverUrl);
  return { ...DEFAULTS, ...stored, sites: { ...DEFAULTS.sites, ...(stored.sites || {}) } };
}

// ------------------------------------------------------------- the AI review

/**
 * The optional LLM review's settings. Kept in `local` storage, never `sync`: an
 * API key must not roam to the user's other devices.
 */
async function loadLlm() {
  const { llmReview } = await chrome.storage.local.get(["llmReview"]);
  return llmReview || null;
}

/** Configured, and the browser has been told the user allows that host. */
async function reviewReady(llm) {
  if (!isConfigured(llm)) return false;
  const origin = providerOrigin(llm);
  if (!origin || !chrome.permissions || !chrome.permissions.contains) return false;
  try {
    return Boolean(await chrome.permissions.contains({ origins: [origin] }));
  } catch {
    return false;
  }
}

const MAX_REVIEWS_REMEMBERED = 100;

/**
 * The reviewed local hits for this page, or null to use the plain result. The
 * decision is remembered per page (session storage) so asking again, from a
 * reload or another tab, does not spend another call.
 */
async function reviewedHits(llm, key, context, candidates, limit) {
  const signature = JSON.stringify([context.title, candidates.map((hit) => hit.item.id)]);
  const { llmReviews = {} } = await chrome.storage.session.get(["llmReviews"]);
  let accepted = llmReviews[key] && llmReviews[key].signature === signature
    ? llmReviews[key].accepted
    : null;
  if (!accepted) {
    try {
      accepted = await reviewCandidates(llm, context, candidates);
    } catch (error) {
      console.warn("[chekhovsgun] AI review failed, using the plain result:", error && error.name);
      return null;
    }
    llmReviews[key] = { signature, accepted };
    const keys = Object.keys(llmReviews);
    if (keys.length > MAX_REVIEWS_REMEMBERED) delete llmReviews[keys[0]];
    await chrome.storage.session.set({ llmReviews });
  }
  return pick(candidates, accepted, limit);
}

// ----------------------------------------------------------------- the model

const REEMBED_ALARM = "chekhovsgun-reembed";
let modelGeneration = 0;

/**
 * Try to bring the neural encoder online.
 *
 * Called on install and on every worker start, because a worker start is the
 * only reliable "the browser is awake" signal MV3 gives us. `probe` never
 * throws: a missing model is the normal state of a fresh clone, not an error,
 * and the extension is fully usable on the hashing embedder meanwhile.
 */
async function bootstrapModel() {
  const generation = modelGeneration;
  const settings = await getSettings();
  if (!settings.useModel) return;
  if (embedder.usingModel) return;
  // The lite build ships without the model. Checking for its files is one
  // local fetch; probing would spin up an offscreen document on every worker
  // start just to learn the same thing again.
  if (!(await ModelEmbedder.installed())) return;
  const { modelFailedAt = 0 } = await chrome.storage.session.get(["modelFailedAt"]);
  if (Date.now() - modelFailedAt < MODEL_RETRY_MS) return;
  const ready = await ModelEmbedder.probe();
  if (!ready) {
    await chrome.storage.session.set({ modelFailedAt: Date.now() });
    embedder.lastError = ModelEmbedder.lastProbeError || embedder.lastError;
    await ModelEmbedder.release();
    return;
  }
  if (generation !== modelGeneration) return;
  if (!(await getSettings()).useModel || generation !== modelGeneration) return;
  embedder.promote();
  local.setEmbedder(embedder);
  await store.setMeta("embedder", embedder.signature);
  if (generation !== modelGeneration || !embedder.usingModel) return;
  // Existing chunks were embedded by the hashing backend and are now in the
  // wrong vector space. They stay findable through BM25 while this catches up.
  // Every worker start comes through here, and re-creating the alarm would
  // push its next run back each time; a worker restarting every minute would
  // then never convert anything.
  if (!(await chrome.alarms.get(REEMBED_ALARM))) {
    chrome.alarms.create(REEMBED_ALARM, { periodInMinutes: 1 });
  }
}

/** How long one alarm keeps re-embedding: far inside MV3's 5-minute event limit. */
const REEMBED_BUDGET_MS = 20_000;
const REEMBED_MAX_FAILURES = 5;
const RETRY = -1; // what LocalEngine.reembedBatch returns when the encoder moved

/**
 * Failures in a row, kept in session storage: the alarm fires once a minute and
 * an idle worker is stopped after about thirty seconds, so a variable would be
 * back at zero on nearly every alarm and the cap would never be reached.
 */
async function countReembedFailure() {
  const { reembedFailures = 0 } = await chrome.storage.session.get(["reembedFailures"]);
  await chrome.storage.session.set({ reembedFailures: reembedFailures + 1 });
  return reembedFailures + 1;
}

/**
 * Re-embed in batches, as many as fit in one alarm's time budget.
 *
 * A single pass over a large library would outlive the worker and be killed
 * halfway, leaving the work neither done nor recorded; every batch is written
 * before the next starts, so progress is durable after each one. One batch per
 * alarm was durable too but converted only 64 chunks a minute, which left a
 * library of a few thousand passages on keyword ranking for most of an hour.
 */
async function reembedStep() {
  const started = Date.now();
  do {
    // Re-embedding converts the library to whatever space the embedder is in
    // *now*. If the model was wanted but has just failed, that space is the
    // hashing fallback, and converting to it would throw away good model
    // vectors over a transient error. Only a deliberate switch-off goes back.
    // Checked every batch: the setting or the encoder can change mid-run.
    const settings = await getSettings();
    if (settings.useModel && !embedder.usingModel) {
      // Keep the alarm: a transient encoder error must not strand the library.
      // Each alarm gives the model its retry once the cooldown has passed.
      if (embedder.retryDue) await embedder.retryModel();
      if (!embedder.usingModel) {
        // Not retryable (never promoted): bootstrap re-creates the alarm.
        if (!embedder._retryAt) chrome.alarms.clear(REEMBED_ALARM);
        return;
      }
    }
    let converted;
    try {
      converted = await local.reembedBatch(64);
      await chrome.storage.session.remove("reembedFailures");
    } catch (error) {
      // A transient IndexedDB error must not strand the rest of the library
      // in the old space; the alarm tries again next minute, within reason.
      console.warn("[chekhovsgun] re-embed paused:", error);
      if ((await countReembedFailure()) >= REEMBED_MAX_FAILURES) {
        chrome.alarms.clear(REEMBED_ALARM);
        await chrome.storage.session.remove("reembedFailures");
      }
      return;
    }
    // The encoder changed under this batch (the model was switched off, or
    // fell back): nothing was written, but there is still work. The next
    // alarm picks it up in whatever space is current then.
    if (converted === RETRY) return;
    if (!converted) {
      chrome.alarms.clear(REEMBED_ALARM);
      return;
    }
  } while (Date.now() - started < REEMBED_BUDGET_MS);
}

let booting = null;

/**
 * One bootstrap at a time; callers share the one in flight. A bootstrap that
 * started before the model setting last changed will abandon itself (its
 * generation is stale), so a caller from the new generation queues a fresh
 * one behind it instead of sharing it.
 */
function boot() {
  const generation = modelGeneration;
  if (booting && booting.generation === generation) return booting;
  const run = (booting || Promise.resolve())
    .then(() => bootstrapModel())
    .catch((error) => console.warn("[chekhovsgun] model bootstrap failed:", error))
    .finally(() => {
      if (booting === run) booting = null;
    });
  run.generation = generation;
  booting = run;
  return run;
}

/**
 * A message that arrives while the worker is still bringing the model up
 * would otherwise be embedded by the hashing fallback and compared against
 * nothing but the model's own rows by BM25. Waiting a moment is cheaper than
 * a worse first card; waiting longer than that is not.
 */
async function settled(graceMs = BOOT_GRACE_MS) {
  if (!booting) return;
  await Promise.race([booting, new Promise((resolve) => setTimeout(resolve, graceMs))]);
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === REEMBED_ALARM) {
    await settled();
    await reembedStep();
  }
});

// ------------------------------------------------------------------- muting

/**
 * Has this page already fired recently? Kept in session storage so it resets
 * when the browser restarts, which is the cadence people actually want.
 */
async function isMuted(key, cooldownMinutes) {
  const { shots = {} } = await chrome.storage.session.get(["shots"]);
  const last = shots[key];
  if (!last) return false;
  if (last === "forever") return true;
  return Date.now() - last < cooldownMinutes * 60 * 1000;
}

/**
 * One card per this long across all pages: a playlist or an autoplay chain
 * would otherwise raise a card on every video.
 */
const CARD_GAP_MS = 5 * 60 * 1000;

/**
 * Spend the cooldown. Called when the content script reports a card on screen,
 * not when relate answers: a card in a background tab, or one dropped because
 * the page changed meanwhile, must not use up the page's turn.
 */
async function markShown(key, itemIds = []) {
  const now = Date.now();
  const { shots = {}, shownItems = {} } = await chrome.storage.session.get(["shots", "shownItems"]);
  shots[key] = now;
  for (const id of itemIds) if (typeof id === "string") shownItems[id] = now;
  for (const map of [shots, shownItems]) {
    const keys = Object.keys(map);
    if (keys.length > 400) delete map[keys[0]];
  }
  await chrome.storage.session.set({ shots, shownItems, lastCardAt: now });
}

/**
 * The two choices a user makes on the card that must outlive the browser
 * session: "this page, never again" and "this save has nothing to do with
 * this page". Both are local, not synced: they are about pages one person
 * reads, and sync storage is small.
 */
async function remember(area, key) {
  const { [area]: map = {} } = await chrome.storage.local.get([area]);
  map[key] = Date.now();
  const keys = Object.keys(map);
  if (keys.length > MAX_REMEMBERED) {
    keys.sort((a, b) => map[a] - map[b]);
    for (const old of keys.slice(0, keys.length - MAX_REMEMBERED)) delete map[old];
  }
  await chrome.storage.local.set({ [area]: map });
}

async function recall(area) {
  const { [area]: map = {} } = await chrome.storage.local.get([area]);
  return map;
}

// ------------------------------------------------------------------ the wire

/**
 * Convert a core hit into the shape the content script renders.
 *
 * The card was written against the Python server's snake_case payload. Keeping
 * that contract means the whole surface layer — recipes, card, highlight
 * scrolling — is untouched by this change, so the risk stays in the engine
 * where it is covered by tests.
 */
function safeDeepLink(hit) {
  // One malformed passage must cost one link, not the whole card.
  try {
    return deepLink(hit);
  } catch (error) {
    console.warn("[chekhovsgun] deep link failed for", hit.item && hit.item.id, error);
    return (hit.item && hit.item.url) || "";
  }
}

function toWire(hit) {
  const item = hit.item || {};
  return {
    score: hit.score || 0,
    reason: hit.reason || "",
    confidence: Number((hit.confidence || 0).toFixed(4)),
    deep_link: safeDeepLink(hit),
    origins: hit.origins || ["local"],
    terms: hit.terms || [],
    item: {
      id: item.id,
      source: item.source || "",
      source_id: item.sourceId || "",
      title: item.title || "",
      url: item.url || "",
      author: item.author || "",
      thumbnail: item.thumbnail || "",
      duration: item.duration || 0,
      folder: item.folder || "",
      status: item.status || "active",
      media_kind: item.mediaKind || "video",
      saved_at: item.savedAt || item.saved_at || 0,
    },
    chunks: (hit.chunks || []).map((chunk) => ({
      id: chunk.id,
      text: chunk.text || "",
      start: chunk.start || 0,
      end: chunk.end || 0,
      kind: chunk.kind || "transcript",
    })),
    timestamps: hit.timestamps || [],
  };
}

// ----------------------------------------------------------------- handlers

async function handleRelate(context, settings) {
  if (context.url && !context.source_id) {
    const identity = await identifyUrl(context.url);
    context = { ...context, source: context.source || identity.source, source_id: identity.sourceId };
  }
  if (!settings.enabled) return { fired: false, reason: "extension disabled" };
  if (context.source && settings.sites[context.source] === false) {
    return { fired: false, reason: `${context.source} disabled in settings` };
  }

  const key = `${context.source}:${context.source_id}`;
  const [mutedPages, dismissed] = await Promise.all([recall("mutedPages"), recall("dismissed")]);
  if (mutedPages[key]) return { fired: false, reason: "muted for this page" };
  if (await isMuted(key, settings.cooldownMinutes)) {
    return { fired: false, reason: "shown recently" };
  }
  const { lastCardAt = 0, shownItems = {} } = await chrome.storage.session.get(["lastCardAt", "shownItems"]);
  // Never longer than the user's own cooldown: 0 there means "every time".
  if (Date.now() - lastCardAt < Math.min(CARD_GAP_MS, settings.cooldownMinutes * 60 * 1000)) {
    return { fired: false, reason: "another card was shown a moment ago" };
  }
  const prefix = `${key}|`;
  const cooldownMs = settings.cooldownMinutes * 60 * 1000;
  const excludeItems = [
    ...Object.keys(dismissed)
      .filter((pair) => pair.startsWith(prefix))
      .map((pair) => pair.slice(prefix.length)),
    // An item raised recently is not raised again on the next page.
    ...Object.keys(shownItems).filter((id) => Date.now() - shownItems[id] < cooldownMs),
  ];
  // A page saved before its site had a readable id (GitHub, Douyin and TikTok
  // until 0.4) is filed under its hashed address, or under `web` before the
  // site had a name. It is still this page and must not be raised on it.
  if (context.url) {
    const digest = await urlDigest(context.url);
    if (digest !== context.source_id) excludeItems.push(makeItemId(context.source, digest), makeItemId("web", digest));
  }

  const llm = await loadLlm();
  const reviewOn = await reviewReady(llm);
  const cacheKey = JSON.stringify([key, context.title, context.author, context.description,
    context.tags, settings.maxItems, settings.useBackend, settings.serverUrl,
    store.revision, embedder.signature, excludeItems,
    reviewOn ? [llm.provider, llm.baseUrl, llm.model] : null]);
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { ...cached.payload, cached: true };
  }

  const normalized = {
    source: context.source || "",
    sourceId: context.source_id || "",
    title: context.title || "",
    author: context.author || "",
    description: context.description || "",
    tags: context.tags || [],
    url: context.url || "",
  };

  // Local and remote run together; the remote half is allowed to fail and
  // resolves to [] rather than rejecting, so this never needs a catch.
  const [localResult, remoteHits, candidates] = await Promise.all([
    local.relate(normalized, { limit: settings.maxItems, excludeItems }),
    settings.useBackend ? remote.relate(context, { limit: settings.maxItems }) : [],
    reviewOn ? local.relateCandidates(normalized, { excludeItems }).catch(() => []) : [],
  ]);

  // The AI review replaces the local half's decision when it answers; any
  // failure leaves the plain result in place.
  let localHits = localResult.hits;
  if (candidates.length) {
    const reviewed = await reviewedHits(llm, key, normalized, candidates, settings.maxItems);
    if (reviewed) localHits = reviewed;
  }

  const excluded = new Set(excludeItems);
  const merged = federate(
    localHits,
    await keptRemote(remoteHits.filter((hit) => !excluded.has(hit.item && hit.item.id))),
    { limit: settings.maxItems }
  );
  const payload = {
    contextKey: key,
    fired: merged.length > 0,
    hits: merged.map(toWire),
    gated: localResult.gated && !merged.length,
    itemCount: localResult.itemCount,
    backend: settings.useBackend && remote._available,
    reason: localResult.gated && !merged.length
      ? `library too small (${localResult.itemCount}/${local.config.minLibraryItems})`
      : "",
  };

  cache.set(cacheKey, { at: Date.now(), payload });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return payload;
}

/**
 * The two libraries are not synced, but what the user did to an item here
 * must hold for the backend's copy too: deleting it, or marking it 学完了 /
 * muted, is forwarded best-effort and can be lost while the service is down.
 * So a remote hit for an item deleted here, or not active here, is dropped.
 */
async function keptRemote(hits) {
  if (!hits.length) return hits;
  const removed = await recall("removedItems");
  const kept = [];
  for (const hit of hits) {
    const id = hit.item && hit.item.id;
    if (id && removed[id]) continue;
    const mine = id ? await store.getItem(id) : null;
    if (mine && (mine.status || STATUS_ACTIVE) !== STATUS_ACTIVE) continue;
    kept.push(hit);
  }
  return kept;
}

async function forget(area, key) {
  const map = await recall(area);
  if (!(key in map)) return;
  delete map[key];
  await chrome.storage.local.set({ [area]: map });
}

/**
 * What a content script may say about a capture. It reads the page; it does
 * not decide which item that is: identity comes from the URL, and the URL
 * must be on the site the message came from. Otherwise a compromised page
 * could overwrite any saved item by naming its id.
 */
function fromPagePayload(payload, sender) {
  const clean = { ...(payload || {}) };
  for (const key of ["id", "sourceId", "source_id", "savedAt", "saved_at", "status"]) delete clean[key];
  const site = (url) => {
    try {
      return new URL(url).hostname.split(".").slice(-2).join(".");
    } catch {
      return "";
    }
  };
  const from = site(sender && (sender.url || (sender.tab && sender.tab.url)));
  if (!from || site(clean.url) !== from) return null;
  return clean;
}

async function handleCapture(payload, settings) {
  if (payload?.origin === "save-click") {
    // Collection has its own switch, apart from the reminder card: off for
    // this site, or the user only wants the toolbar button.
    if (!settings.captureOnSave) {
      return { ok: true, state: "skipped", reason: "captureOnSave disabled" };
    }
    if (payload.source && settings.sites[payload.source] === false) {
      return { ok: true, state: "skipped", reason: `${payload.source} disabled in settings` };
    }
  }
  if (payload?.origin === "toolbar" && ![payload.title, payload.text, payload.excerpt].some((v) => String(v || "").trim())) {
    // Nothing to index: the item could never come back in a search or a card.
    return { ok: false, error: "读不到这个页面的标题和正文，没有收" };
  }
  const result = await local.capture(payload || {});
  if (!result.item) return { ok: true, state: "skipped", reason: "deleted while saving" };
  // Saving it again undoes an earlier delete.
  if (result.item && result.item.id) await forget("removedItems", result.item.id);
  // A new save can change what fires anywhere, so every page's cached relate is
  // stale, not just this one's.
  cache.clear();

  // Best-effort hand-off so the backend's library stays in step. The local copy
  // is already written, so a failure here costs nothing.
  if (settings.useBackend) remote.forwardCapture(payload).catch(() => {});

  return {
    ok: true,
    state: result.created ? "saved" : "updated",
    added: result.created ? 1 : 0,
    item: result.item,
    chunks: result.chunks,
    // Lets the page say how far the library is from the reminder threshold.
    itemCount: (await store.stats()).items,
    minLibraryItems: local.config.minLibraryItems,
  };
}

async function handleCaptureBatch(payload, settings) {
  const rows = (payload && (payload.items || payload.rows)) || [];
  let added = 0;
  let skipped = 0;
  let failed = 0;
  const accepted = [];
  for (const row of rows) {
    try {
      if (await local.has(row.url)) {
        skipped += 1;
        accepted.push(row);
        continue;
      }
      await local.capture(row);
      added += 1;
      accepted.push(row);
    } catch (error) {
      failed += 1;
      console.warn("[chekhovsgun] capture failed for", row && row.url, error);
    }
  }
  cache.clear();
  if (settings.useBackend && accepted.length) {
    remote.forwardCapture({ items: accepted, origin: payload?.origin || "scan" }).catch(() => {});
  }
  return { ok: true, added, skipped, failed, updated: 0, backend: settings.useBackend };
}

async function handleSearch(message, settings) {
  const limit = Math.min(50, Math.max(1, Number(message.limit) || 10));
  const [localHits, remoteHits] = await Promise.all([
    local.search(message.query, { limit }),
    settings.useBackend ? remote.search(message.query, { limit }) : [],
  ]);
  return { ok: true, hits: federate(localHits, remoteHits, { limit }).map(toWire) };
}

/** `probe` skips the health-check cache: the settings page sets it while it
 *  waits for the user to start the local service. */
async function handleStatus(settings, { probe = false } = {}) {
  const [stats, installed, mutedPages, dismissed] = await Promise.all([
    local.stats(),
    ModelEmbedder.installed(),
    recall("mutedPages"),
    recall("dismissed"),
  ]);
  const backendUp = settings.useBackend ? await remote.available({ force: probe }) : false;
  return {
    ok: true,
    status: {
      ...stats,
      local: true,
      backend: backendUp,
      backendError: backendUp ? "" : remote.lastError,
      model: embedder.usingModel ? embedder.model.signature : null,
      modelInstalled: installed,
      modelLoading: Boolean(booting) && !embedder.usingModel,
      modelError: embedder.lastError,
      mutedPages: Object.keys(mutedPages).length,
      dismissed: Object.keys(dismissed).length,
    },
  };
}

// --------------------------------------------------------------- the library

const EXPORT_FORMAT = "chekhovsgun-library";

async function exportRow(item) {
  const chunks = await store.chunksOf(item.id);
  return {
    ...item,
    // Vectors are not exported: they belong to one encoder and are rebuilt
    // on import by whichever one the importing browser has.
    chunks: chunks.map(({ kind, text, start, end, ordinal }) => ({ kind, text, start, end, ordinal })),
  };
}

async function handleExport() {
  const rows = [];
  for (const item of await store.allItems()) rows.push(await exportRow(item));
  return { ok: true, data: { format: EXPORT_FORMAT, version: 1, exportedAt: Date.now() / 1000, items: rows } };
}

/** One page of the export: a runtime message is capped at 64 MiB, a library is not. */
async function handleExportPage(offset, limit) {
  const items = await store.allItems();
  const start = Math.max(0, Number(offset) || 0);
  const size = Math.min(Math.max(1, Number(limit) || 50), 200);
  const rows = [];
  for (const item of items.slice(start, start + size)) rows.push(await exportRow(item));
  return { ok: true, total: items.length, rows };
}

/**
 * Restore one batch. `quick` stores hash vectors and lets the re-embed alarm
 * upgrade them, so importing does not run the model once per passage.
 * `resume` skips items already stored with the same passage count.
 */
async function importRows(rows, settings, { quick = true, resume = false } = {}) {
  let added = 0;
  let updated = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of rows) {
    try {
      if (resume && row && row.id) {
        const have = await store.getItem(row.id);
        if (have && (await store.chunksOf(row.id)).length === (row.chunks || []).length) {
          skipped += 1;
          continue;
        }
      }
      const { created } = await local.restore(row, row.chunks || [], { quick });
      if (created) added += 1;
      else updated += 1;
    } catch (error) {
      failed += 1;
      console.warn("[chekhovsgun] import failed for", row && row.url, error);
    }
  }
  cache.clear();
  if (quick && added + updated && embedder.usingModel && !(await chrome.alarms.get(REEMBED_ALARM))) {
    chrome.alarms.create(REEMBED_ALARM, { periodInMinutes: 1 });
  }
  if (settings.useBackend) {
    // The backend re-reads pages itself; it only needs to know which.
    const urls = rows.filter((row) => row && row.url).map((row) => ({ url: row.url, title: row.title }));
    if (urls.length) remote.forwardCapture({ items: urls, origin: "import" }).catch(() => {});
  }
  return { ok: true, added, updated, failed, skipped };
}

async function handleImport(data, settings) {
  if (!data || data.format !== EXPORT_FORMAT || !Array.isArray(data.items)) {
    return { ok: false, error: "这不是 ChekhovsGun 导出的收藏库文件" };
  }
  return importRows(data.items, settings);
}

async function handleImportBatch(message, settings) {
  if (!Array.isArray(message.rows)) return { ok: false, error: "导入的数据格式不对" };
  return importRows(message.rows, settings, { resume: Boolean(message.resume) });
}

/** Messages a content script may send. Everything else needs an extension page. */
const CONTENT_SCRIPT_TYPES = new Set([
  "relate", "shown", "capture", "captureBatch", "settings", "mute", "dismiss", "mark", "openLibrary",
]);

/**
 * A content script runs inside the page's renderer, so its messages are only
 * as trustworthy as that renderer. Reading out or deleting the library is
 * reserved for the extension's own pages.
 */
function fromExtensionPage(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const root = chrome.runtime.getURL("");
  return typeof sender.url === "string" && sender.url.startsWith(root);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // The offscreen document answers its own messages; ignoring them here keeps
  // this listener from replying "unknown message" and closing the channel.
  if (message && message.target === "offscreen") return false;
  if (!CONTENT_SCRIPT_TYPES.has(message?.type) && !fromExtensionPage(sender)) {
    sendResponse({ ok: false, error: `${message?.type} is only available to extension pages` });
    return false;
  }

  const fromPage = !fromExtensionPage(sender);
  (async () => {
    try {
      if (["relate", "capture", "captureBatch", "search", "import", "importBatch"].includes(message?.type)) {
        await settled(["relate", "search"].includes(message.type) ? BOOT_GRACE_MS : CAPTURE_GRACE_MS);
      }
      const settings = await getSettings();
      switch (message?.type) {
        case "relate":
          sendResponse(await handleRelate(message.context || {}, settings));
          break;
        case "shown":
          await markShown(String(message.key || ""), Array.isArray(message.itemIds) ? message.itemIds : []);
          sendResponse({ ok: true });
          break;
        case "capture": {
          const payload = fromPage ? fromPagePayload(message.payload, sender) : message.payload;
          sendResponse(payload
            ? await handleCapture(payload, settings)
            : { ok: false, error: "this page cannot save that address" });
          break;
        }
        case "captureBatch": {
          // A folder lists items across the site's subdomains (a Bilibili
          // space page links to www.bilibili.com), so rows are not checked
          // against the sender's host; they still cannot name their own ids.
          const payload = { ...(message.payload || {}) };
          if (fromPage && Array.isArray(payload.items)) {
            payload.items = payload.items.map((row) => {
              const clean = { ...row };
              for (const key of ["id", "sourceId", "source_id", "savedAt", "saved_at", "status"]) delete clean[key];
              return clean;
            });
          }
          sendResponse(await handleCaptureBatch(payload, settings));
          break;
        }
        case "llmTest":
          sendResponse(await testConnection({ ...(message.llm || {}), enabled: true }));
          break;
        case "settings":
          sendResponse(settings);
          break;
        case "status":
          sendResponse(await handleStatus(settings, { probe: message.probe === true }));
          break;
        case "search":
          sendResponse(await handleSearch(message, settings));
          break;
        case "mute":
          await remember("mutedPages", String(message.key || ""));
          cache.clear();
          sendResponse({ ok: true });
          break;
        case "dismiss":
          // "不相关": this save, on this page, is noise. Logged as feedback
          // too, because it is the only labelled negative the product gets.
          await remember("dismissed", `${message.key}|${message.itemId}`);
          await store.logEvent("feedback", { context_id: message.key, item_id: message.itemId, useful: false });
          cache.clear();
          sendResponse({ ok: true });
          break;
        case "unmuteAll":
          await chrome.storage.local.set({ mutedPages: {}, dismissed: {} });
          cache.clear();
          sendResponse({ ok: true });
          break;
        case "mark": {
          // The card only ever says 学完了; other statuses (muting an item
          // everywhere, restoring one) belong to the library page.
          const status = message.status || STATUS_DIGESTED;
          if (fromPage && status !== STATUS_DIGESTED) {
            sendResponse({ ok: false, error: "only extension pages may set that status" });
            break;
          }
          await local.mark(message.itemId, status);
          if (settings.useBackend) remote.mark(message.itemId, status).catch(() => {});
          cache.clear();
          sendResponse({ ok: true });
          break;
        }
        case "remove":
          await local.remove(message.itemId);
          await remember("removedItems", String(message.itemId || ""));
          if (settings.useBackend) remote.remove(message.itemId).catch(() => {});
          cache.clear();
          sendResponse({ ok: true });
          break;
        case "openLibrary":
          await chrome.tabs.create({ url: chrome.runtime.getURL("library.html") });
          sendResponse({ ok: true });
          break;
        case "has":
          sendResponse({ ok: true, saved: await local.has(String(message.url || "")) });
          break;
        case "library":
          sendResponse({ ok: true, items: await store.allItems() });
          break;
        case "passages":
          sendResponse({ ok: true, chunks: await store.chunksOf(message.itemId) });
          break;
        case "export":
          sendResponse(await handleExport());
          break;
        case "import":
          sendResponse(await handleImport(message.data, settings));
          break;
        case "exportPage":
          sendResponse(await handleExportPage(message.offset, message.limit));
          break;
        case "importBatch":
          sendResponse(await handleImportBatch(message, settings));
          break;
        default:
          sendResponse({ ok: false, error: `unknown message ${message?.type}` });
      }
    } catch (error) {
      console.error("[chekhovsgun]", error);
      sendResponse({ ok: false, fired: false, error: String(error?.message || error) });
    }
  })();
  return true; // keep the message channel open for the async reply
});

chrome.runtime.onInstalled.addListener(async (details) => {
  const current = await chrome.storage.sync.get(DEFAULTS);
  await chrome.storage.sync.set({ ...DEFAULTS, ...current });
  // Session storage survives an extension reload; a user who just fixed the
  // model files must not wait out the retry cooldown.
  try { await chrome.storage.session.remove("modelFailedAt"); } catch { /* no session area */ }
  // First run lands on the library page's welcome state: what to do first,
  // and why nothing will pop up until there are a few saves.
  if (details && details.reason === "install" && chrome.tabs) {
    chrome.tabs.create({ url: chrome.runtime.getURL("library.html?welcome=1") });
  }
  await injectIntoOpenTabs();
  boot();
});

/**
 * Chrome does not run manifest content scripts in tabs that were already open
 * at install or update, so the first 收藏 there would be silent (or hit an
 * orphaned script). Inject by hand; one unreachable tab must not stop the rest.
 */
async function injectIntoOpenTabs() {
  if (!chrome.tabs || !chrome.scripting) return;
  try {
    const manifest = chrome.runtime.getManifest();
    const urls = manifest.content_scripts.flatMap((entry) => entry.matches);
    const tabs = await chrome.tabs.query({ url: urls });
    for (const tab of tabs) {
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: manifest.content_scripts[0].js,
        });
      } catch (error) {
        // discarded, loading, or not scriptable: it picks the script up on its next load
      }
    }
  } catch (error) {
    console.warn("[chekhovsgun] inject into open tabs failed", error);
  }
}

chrome.runtime.onStartup.addListener(() => boot());

// Settings can point the backend somewhere else at any time.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.llmReview) {
    cache.clear();
    chrome.storage.session.remove("llmReviews").catch(() => {});
  }
  if (area !== "sync") return;
  cache.clear();
  if (changes.serverUrl) remote.setBaseUrl(changes.serverUrl.newValue);
  // Install writes every default back, useModel included; only a real flip
  // (an unset value counts as the default, on) invalidates a bootstrap.
  const modelFlipped =
    changes.useModel && (changes.useModel.oldValue ?? true) !== changes.useModel.newValue;
  if (modelFlipped) modelGeneration += 1;
  if (modelFlipped && !changes.useModel.newValue) {
    embedder.demote();
    local.setEmbedder(embedder);
    ModelEmbedder.release();
    // Switched off on purpose: bring the model's rows back into the hashing
    // space so they are fully comparable again, not just findable by BM25.
    chrome.alarms.create(REEMBED_ALARM, { periodInMinutes: 1 });
  }
  if (modelFlipped && changes.useModel.newValue) {
    chrome.storage.session.set({ modelFailedAt: 0 }).then(() => boot());
  }
});

// A worker start is the only reliable "the browser is awake" signal MV3 gives.
boot();
