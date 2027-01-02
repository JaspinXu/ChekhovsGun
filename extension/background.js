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
import { identifyUrl, platformOf, urlDigest, withoutTracking } from "./core/sites.js";
import { LocalEngine, NEAR, SURE } from "./engine/local.js";
import { dayOf, pick } from "./engine/revisit.js";
import { RemoteEngine } from "./engine/remote.js";
import { FallbackEmbedder, ModelEmbedder } from "./engine/embed-proxy.js";
import { federate } from "./engine/federate.js";
import { providerOrigin, testConnection } from "./engine/llm.js";
import {
  MAX_CANDIDATES, buildExplainMessage, explainConfigured, explainEvents, pickRelated, plainText,
} from "./engine/explain.js";
import { canEnrich, closestPassages, fetchFill, passagesOf, timed } from "./engine/enrich.js";
import { chaptersOf, momentFor } from "./engine/moment.js";
import { searchSaid } from "./engine/said.js";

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
const embedder = new FallbackEmbedder(new ModelEmbedder(), hashEmbedder, {
  // The next worker start has to see it load again (`bootstrapModel`).
  onFailure: () => chrome.storage.session.remove("modelLoaded").catch(() => {}),
});
const local = new LocalEngine(store, embedder);
const remote = new RemoteEngine(DEFAULTS.serverUrl);

async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  remote.setBaseUrl(stored.serverUrl);
  return { ...DEFAULTS, ...stored, sites: { ...DEFAULTS.sites, ...(stored.sites || {}) } };
}

// -------------------------------------------------------- the AI explanation

/**
 * The optional AI explanation's settings. Kept in `local` storage, never
 * `sync`: an API key must not roam to the user's other devices.
 */
async function loadLlm() {
  const { llmReview } = await chrome.storage.local.get(["llmReview"]);
  return llmReview || null;
}

/** Switched on, configured, and the browser has been told the user allows that host. */
async function explainReady(llm) {
  if (!explainConfigured(llm)) return false;
  const origin = providerOrigin(llm);
  if (!origin || !chrome.permissions || !chrome.permissions.contains) return false;
  try {
    return Boolean(await chrome.permissions.contains({ origins: [origin] }));
  } catch {
    return false;
  }
}

/** How long the card waits for the AI's decision before it shows the plain result. */
const DECISION_WAIT_MS = 20_000;
/** An explanation still being written after this is cut off. */
const EXPLAIN_TIMEOUT_MS = 60_000;
/** Filling in title-only saves must not hold the card up for long. */
const ENRICH_TIMEOUT_MS = 4000;
/** The second to jump to is looked up behind a card that is already up. A video took 1.4 to 4.5 s (2026-12). */
const MOMENTS_TIMEOUT_MS = 12_000;
const MAX_ENRICH = 3;
/** A save the site had nothing more for is asked again after a week, not every page. */
const ENRICH_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/** A site that says it is too busy (412, 429, 5xx) is left alone this long: asking on every page keeps a block going. */
const ENRICH_BUSY_MS = 15 * 60 * 1000;
const MAX_EXPLANATIONS = 30;

/** Running calls, per page. Lost with the worker; `explanations` in session storage is not. */
const explainJobs = new Map();

/** A failure as a short code; the card turns it into words. */
function errorCode(error) {
  if (!error) return "FAILED";
  if (error.name === "AbortError" || error.name === "TimeoutError") return "TIMEOUT";
  const msg = String(error.message || error);
  const http = msg.match(/HTTP (\d+)/);
  if (http) return `HTTP_${http[1]}`;
  if (/^EMPTY_LENGTH/.test(msg)) return "EMPTY_LENGTH";
  if (/^EMPTY/.test(msg)) return "EMPTY";
  if (/fetch|network/i.test(msg)) return "NETWORK";
  return "FAILED";
}

/**
 * Per page, in session storage: the message sent (so a retry, or a worker
 * restart mid-stream, can ask again), the decision, and the explanation once
 * finished. Writes are chained: two streams finishing together must not lose
 * each other's entry.
 */
let explanationWrites = Promise.resolve();
function writeExplanation(key, change, { fresh = false } = {}) {
  explanationWrites = explanationWrites.then(async () => {
    const { explanations = {} } = await chrome.storage.session.get(["explanations"]);
    if (!fresh && !explanations[key]) return;
    const next = { ...(fresh ? {} : explanations[key]), ...change };
    // Re-inserted, so the oldest key below is the least recently written one:
    // a page whose stream is still running must not be the one dropped.
    delete explanations[key];
    explanations[key] = next;
    const keys = Object.keys(explanations);
    if (keys.length > MAX_EXPLANATIONS) delete explanations[keys[0]];
    await chrome.storage.session.set({ explanations });
  }).catch((error) => console.warn("[chekhovsgun] could not keep the explanation", error));
  return explanationWrites;
}

async function readExplanation(key) {
  await explanationWrites;
  const { explanations = {} } = await chrome.storage.session.get(["explanations"]);
  return explanations[key] || null;
}

function post(job, message) {
  for (const port of job.ports) {
    try {
      port.postMessage(message);
    } catch {
      job.ports.delete(port);
    }
  }
}

/**
 * One streamed call for one page. `job.head` settles with the decision, or
 * rejects when the call fails before deciding; the explanation keeps arriving
 * after that and goes to whichever cards are listening.
 */
function startJob(key, llm, entry, { restart = false } = {}) {
  const previous = explainJobs.get(key);
  const job = {
    key, signature: entry.signature, text: "", done: false, error: "", stopCode: "",
    ports: new Set(), controller: new AbortController(),
  };
  if (previous && !previous.done) {
    // Cards still listening to the old call (this page in another tab) follow
    // the new one instead of being told it timed out.
    for (const port of previous.ports) job.ports.add(port);
    previous.ports.clear();
    previous.controller.abort();
  }
  // A retry, or a restart after the worker died, asks again from the stored
  // message, but the card's saves are already on screen. Say which they are,
  // and explain nothing rather than a save the card does not show.
  const shown = restart && Array.isArray(entry.shown) ? entry.shown : null;
  const onCard = shown ? (entry.ids || []).map((id, i) => (shown.includes(id) ? i + 1 : 0)).filter(Boolean) : [];
  const message = onCard.length ? `${entry.message}\n\n卡片上显示的是第 ${onCard.join("、")} 条，只讲这几条里的。` : entry.message;
  let settle;
  let fail;
  job.head = new Promise((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  job.head.catch(() => {});
  explainJobs.set(key, job);
  const timer = setTimeout(() => job.controller.abort(), EXPLAIN_TIMEOUT_MS);
  writeExplanation(key, restart
    ? { text: "", done: false, error: "" }
    : { ...entry, related: null, teach: null, text: "", done: false, error: "" }, { fresh: !restart });

  (async () => {
    let decided = false;
    try {
      for await (const event of explainEvents(llm, message, entry.count, { signal: job.controller.signal })) {
        if (event.type === "head") {
          decided = true;
          if (!restart && !event.unparsed) {
            const ids = (list) => list.map((i) => entry.ids[i]);
            writeExplanation(key, { related: ids(event.related), teach: ids(event.teach) });
          }
          settle(event);
          // Nothing to explain: the decision was all this call was for.
          if (!event.unparsed && !event.teach.length) break;
          if (shown && !event.unparsed && !event.teach.some((i) => shown.includes(entry.ids[i]))) break;
          continue;
        }
        job.text += event.text;
        post(job, { type: "text", text: plainText(job.text) });
      }
    } catch (error) {
      job.error = job.stopCode || errorCode(error);
      fail(error);
      console.warn("[chekhovsgun] AI explanation failed:", job.error);
    } finally {
      clearTimeout(timer);
      job.controller.abort();
      job.done = true;
      if (!decided) fail(new Error(job.error || "EMPTY"));
      post(job, job.error ? { type: "error", code: job.error, text: plainText(job.text) } : { type: "done", text: plainText(job.text) });
      if (explainJobs.get(key) === job) {
        writeExplanation(key, { text: job.text, done: true, error: job.error });
      }
    }
  })();
  return job;
}

/** A video this new may get its AI subtitles within the day: asked again then, not written off. */
const FRESH_S = 2 * 24 * 60 * 60;
const AGAIN_MS = 24 * 60 * 60 * 1000;

const isBusy = (error) => Boolean(error?.retry) && /^HTTP \d/.test(error.message);
/** What the library holds of this save is not what is said in it, and its site can tell. */
const speaks = (item) => item.source === "bilibili" && timed(item) && !item.hasTranscript;
const says = (row) => Boolean(row?.passages?.some((passage) => passage.kind === "transcript"));

/** What its site says about one save, as the row to keep (`IdbStore.putSaid`), and what stood in the way, if anything. */
async function askSite(item, signal) {
  const found = await fetchFill(item, { signal });
  const passages = found ? passagesOf(item.id, found) : [];
  // The author too: a scanned save has none, and without it the AI
  // guessed "the same creator" from a shared title prefix.
  const author = String(found?.author || "").slice(0, 100);
  const row = { id: item.id, at: Date.now(), passages, ...(author ? { author } : {}) };
  if (speaks(item) && !says(row) && (found?.later || found?.publishedAt > Date.now() / 1000 - FRESH_S)) row.again = Date.now() + AGAIN_MS;
  return { row, missed: found?.missed || "" };
}

async function markBusy(source) {
  const { enrichBusy = {} } = await chrome.storage.session.get(["enrichBusy"]);
  await chrome.storage.session.set({ enrichBusy: { ...enrichBusy, [source]: Date.now() } });
}

/**
 * What the sites said about these saves, by item id. New ones are fetched
 * (a few, briefly) and kept, so a save is asked about once.
 */
async function filledIn(fillable, timeoutMs = ENRICH_TIMEOUT_MS) {
  const stored = await store.getSaid(fillable.map((hit) => hit.item.id));
  const tried = await recall("enrichTried");
  // For this browser session, not on disk; and not in the worker, which Chrome ends after 30 idle seconds.
  const { enrichBusy = {} } = await chrome.storage.session.get(["enrichBusy"]);
  const busy = new Set();
  const due = fillable
    .filter(({ item }) => !stored[item.id] || stored[item.id].again <= Date.now())
    .filter((hit) => !(Date.now() - (enrichBusy[hit.item.source] || 0) < ENRICH_BUSY_MS))
    .filter((hit) => !(Date.now() - (tried[hit.item.id] || 0) < ENRICH_RETRY_MS))
    .slice(0, MAX_ENRICH);
  if (due.length) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const nothing = [];
    await Promise.all(due.map(async ({ item }) => {
      try {
        const { row, missed } = await askSite(item, controller.signal);
        if (row.passages.length) stored[item.id] = row;
        // Part of an answer serves this once; kept, it would pass for all there is.
        if (missed === "busy") busy.add(item.source);
        else if (!missed && (row.passages.length || speaks(item))) await store.putSaid(row);
        else if (!missed) nothing.push(item.id);
      } catch (error) {
        // Out of time, or a site too busy to answer, is not the site's
        // answer: ask again next time.
        if (!error?.retry) {
          if (!controller.signal.aborted) nothing.push(item.id);
        } else if (isBusy(error)) busy.add(item.source); // not for a dropped connection
      }
    }));
    clearTimeout(timer);
    for (const id of nothing) await remember("enrichTried", id);
    for (const source of busy) await markBusy(source);
  }
  return stored;
}

// ------------------------------------------------------- what is said in them

/** Between two videos when a whole library is asked about: what Bilibili took 401 times in a row (2027-01). */
const SAID_GAP_MS = 400;

/** The saved videos nobody has asked about yet, newest save first, and how many can be searched. */
async function saidLeft() {
  const [items, asked] = await Promise.all([store.allItems(), store.saidIds()]);
  const videos = items.filter(speaks);
  return {
    ok: true,
    ids: videos.filter((item) => !asked.has(item.id)).sort((a, b) => b.savedAt - a.savedAt).map((item) => item.id),
    asked: videos.filter((item) => asked.has(item.id)).length,
  };
}

/**
 * Ask about one of them. `stop` says why not: "login", "busy", "cut off". The
 * pause is taken here because a page in the background has its timers held back.
 */
async function askSaid(itemId) {
  const item = await store.getItem(itemId);
  if (!item || !speaks(item)) return { ok: true, said: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MOMENTS_TIMEOUT_MS);
  try {
    const { row, missed } = await askSite(item, controller.signal);
    if (missed === "busy") await markBusy(item.source);
    if (missed) return { ok: true, said: false, stop: missed };
    await store.putSaid(row);
    await new Promise((resolve) => setTimeout(resolve, SAID_GAP_MS));
    return { ok: true, said: says(row) };
  } catch (error) {
    if (isBusy(error)) await markBusy(item.source);
    return { ok: true, said: false, stop: isBusy(error) ? "busy" : "cut off" };
  } finally {
    clearTimeout(timer);
  }
}

/** Saves in which the typed words are said, in the shape of the engine's hits. */
async function saidHits(query, limit) {
  const hits = [];
  for (const { id, passage, start, terms, whole, loose } of await searchSaid(query, store.said(), { limit })) {
    const item = await store.getItem(id);
    if (!item) continue;
    hits.push({ item, terms, whole, loose, timestamps: [start], chunks: [{ id: `${id}@${start}`, kind: passage.kind, text: passage.text, start, end: 0 }] });
  }
  return hits;
}

/**
 * Said word for word comes first, then what the library itself finds, then the
 * rest of what was said. A save found both ways shows the line and its second.
 * Among guesses (nobody said it, no title fits) what was said leads: of 47
 * questions asked in one's own words its first guess was right 39 times.
 */
function withSaid(hits, said) {
  const spoken = new Map(said.map((hit) => [hit.item.id, hit]));
  const both = (hit) => {
    const line = spoken.get(hit.item.id);
    return line ? { ...hit, chunks: [...line.chunks, ...(hit.chunks || [])], timestamps: line.timestamps, terms: [...new Set([...line.terms, ...(hit.terms || [])])] } : hit;
  };
  const found = new Map(hits.map((hit) => [hit.item.id, both(hit)]));
  const order = [...said.filter((hit) => hit.whole || hit.loose), ...hits, ...said];
  return [...new Map(order.map((hit) => [hit.item.id, found.get(hit.item.id) || hit])).values()];
}

/** Up to 0.11 these rows were in `storage.local`, one key per save. */
async function moveFilled() {
  const kept = Object.entries(await chrome.storage.local.get(null)).filter(([key]) => key.startsWith("filled:"));
  for (const [key, value] of kept) {
    const row = { ...value, id: key.slice("filled:".length) };
    // Without subtitles it may only have been turned away: then it is asked about again.
    if (row.passages?.length && (says(row) || !row.id.startsWith("bilibili:"))) await store.putSaid(row);
    await chrome.storage.local.remove(key);
  }
}

/**
 * The shortlist as the explanation sees it: a title-only save that its site
 * can fill in gets the passages closest to this page. The card itself shows
 * the shortlist as retrieval found it.
 */
async function filledShortlist(shortlist, context) {
  const fillable = shortlist.filter(canEnrich);
  if (!fillable.length) return shortlist;
  const stored = await filledIn(fillable);
  return shortlist.map((hit) => {
    const filled = stored[hit.item.id];
    if (!filled || !canEnrich(hit)) return hit;
    const own = hit.chunks || [];
    const told = own.some((chunk) => chunk.kind === "description"); // the intro, once
    return {
      ...hit,
      item: hit.item.author || !filled.author ? hit.item : { ...hit.item, author: filled.author },
      chunks: [...own, ...closestPassages(told ? filled.passages.filter((p) => p.kind !== "description") : filled.passages, context)],
    };
  });
}

/**
 * The second at which each video on a card gets to what this page is about,
 * by item id: from the chapters its description lists, else from its own site,
 * asked once per save (Bilibili's subtitles, a YouTube description). Asked for
 * when the card is already up, so nothing waits for it; a video without an
 * answer is left out and its button stays 打开.
 */
async function momentsOf(itemIds, context) {
  const videos = [];
  for (const id of itemIds.slice(0, MAX_ENRICH)) {
    const item = await store.getItem(String(id));
    if (item && timed(item)) videos.push({ item, listed: chaptersOf(item.description) });
  }
  const stored = await filledIn(videos.filter(({ listed }) => !listed.length), MOMENTS_TIMEOUT_MS);
  const moments = {};
  for (const { item, listed } of videos) {
    const passages = listed.length ? listed
      : (stored[item.id]?.passages || []).filter((passage) => passage.kind === "transcript");
    const found = await momentFor(passages, context, embedder.usingModel ? (texts) => embedder.embed(texts) : null);
    if (!found) continue;
    moments[item.id] = { ...found, deep_link: safeDeepLink({ item, chunks: [], timestamps: [found.start] }) };
  }
  return moments;
}

/** Whether the card is in English: the same rule as the interface's (i18n.js). */
async function cardInEnglish() {
  const { language } = await chrome.storage.sync.get({ language: "auto" });
  if (language === "zh" || language === "en") return language === "en";
  const browser = chrome.i18n?.getUILanguage?.() || "zh";
  return !/^zh\b/i.test(browser);
}

/**
 * The AI's decision for this page: which shortlisted saves the card shows, and
 * whether an explanation is coming (`explain.state` "stream"), or why not
 * ("error"). `hits: null` means "show the plain result". `asked` is what the
 * library is searched with, `context` what the AI reads.
 */
async function decide(llm, key, context, asked, excludeItems, limit) {
  const shortlist = (await local.relateCandidates(asked, {
    excludeItems, limit: MAX_CANDIDATES, samePlatform: true,
  }))
    .slice(0, MAX_CANDIDATES);
  if (!shortlist.length) return null;

  const ids = shortlist.map((hit) => hit.item.id);
  const english = await cardInEnglish();
  const signature = JSON.stringify([context.title, ids, llm.provider, llm.baseUrl, llm.model, ...(english ? ["en"] : [])]);
  const pickIds = (list) => pickRelated(shortlist, list.map((id) => ids.indexOf(id)).filter((i) => i >= 0), limit);
  const stored = await readExplanation(key);
  if (stored && stored.signature === signature && Array.isArray(stored.related)) {
    return { hits: pickIds(stored.related), explain: stored.teach.length ? { state: "stream" } : null };
  }

  const running = explainJobs.get(key);
  const job = running && running.signature === signature && !running.error
    ? running
    : startJob(key, llm, {
      signature, ids, count: ids.length,
      message: buildExplainMessage(context, await filledShortlist(shortlist, context), { english }),
    });
  let head;
  let timer;
  try {
    head = await Promise.race([
      job.head,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("decision timeout"), { name: "TimeoutError" })), DECISION_WAIT_MS);
      }),
    ]);
  } catch (error) {
    job.controller.abort();
    return { hits: null, explain: { state: "error", code: job.error || errorCode(error) } };
  } finally {
    clearTimeout(timer);
  }
  if (head.unparsed) return { hits: null, explain: { state: "stream" } };
  return {
    hits: pickRelated(shortlist, head.related, limit),
    explain: head.teach.length ? { state: "stream" } : null,
  };
}

/** The card asks for its explanation by page key; a retry asks the AI again. */
async function jobFor(key, retry) {
  const running = explainJobs.get(key);
  if (running && !retry) return running;
  const stored = await readExplanation(key);
  if (!stored || !stored.message) return null;
  if (!retry && stored.done) return { text: stored.text || "", done: true, error: stored.error || "", ports: null };
  const llm = await loadLlm();
  if (!(await explainReady(llm))) return { text: "", done: true, error: "OFF", ports: null };
  return startJob(key, llm, stored, { restart: true });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "explain") return;
  if (!port.sender || port.sender.id !== chrome.runtime.id) {
    port.disconnect();
    return;
  }
  let job = null;
  port.onMessage.addListener(async (message) => {
    if (job && job.ports) job.ports.delete(port);
    job = await jobFor(String((message && message.key) || ""), Boolean(message && message.retry));
    try {
      if (!job) return port.postMessage({ type: "error", code: "GONE" });
      if (job.ports && !job.done) job.ports.add(port);
      if (job.text) port.postMessage({ type: "text", text: plainText(job.text) });
      if (job.done) {
        port.postMessage(job.error
          ? { type: "error", code: job.error, text: plainText(job.text) }
          : { type: "done", text: plainText(job.text) });
      }
    } catch {
      // the card went away meanwhile
    }
  });
  port.onDisconnect.addListener(() => {
    if (job && job.ports) job.ports.delete(port);
  });
});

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
  const { modelFailedAt = 0, modelLoaded = false } = await chrome.storage.session.get(["modelFailedAt", "modelLoaded"]);
  if (Date.now() - modelFailedAt < MODEL_RETRY_MS) return;
  // Seen to load once since the browser started, it is taken to work: the first
  // text to embed opens its document. Loading it on every worker start would
  // hold a few hundred megabytes for pages that never ask it anything.
  const ready = modelLoaded || (await ModelEmbedder.probe());
  if (!ready) {
    await chrome.storage.session.set({ modelFailedAt: Date.now() });
    embedder.lastError = ModelEmbedder.lastProbeError || embedder.lastError;
    await ModelEmbedder.release();
    return;
  }
  if (generation !== modelGeneration) return;
  if (!(await getSettings()).useModel || generation !== modelGeneration) return;
  if (!modelLoaded) await chrome.storage.session.set({ modelLoaded: true });
  embedder.promote();
  local.setEmbedder(embedder);
  await store.setMeta("embedder", embedder.signature);
  if (generation !== modelGeneration || !embedder.usingModel) return;
  // Chunks embedded by the hashing backend, or by an earlier version's model,
  // are in the wrong vector space. They stay findable through BM25 while this
  // catches up. Every worker start comes through here, and re-creating the
  // alarm would push its next run back each time; a worker restarting every
  // minute would then never convert anything.
  if ((await store.chunksNeedingEmbedding(embedder.signature, 1)).length) await embedTheRest();
}

/** Passages were left with hash vectors: the alarm gives them the model's. One already running keeps its rhythm. */
async function embedTheRest() {
  if (!(await chrome.alarms.get(REEMBED_ALARM))) chrome.alarms.create(REEMBED_ALARM, { periodInMinutes: 1 });
}

/** How long one alarm keeps re-embedding: far inside MV3's 5-minute event limit. */
const REEMBED_BUDGET_MS = 20_000;
const REEMBED_MAX_FAILURES = 5;
/** When the last item of a list came in, and how long after that an import counts as still running. */
let importingAt = 0;
const IMPORT_PAUSE_MS = 10_000;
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
  // An import is waiting for the same encoder, with someone watching. Next minute, then.
  if (started - importingAt < IMPORT_PAUSE_MS) return;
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
      imported: Boolean(item.imported),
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

/**
 * "现在就试一下": a page of yours that brings back another save of yours. It is
 * found (`LocalEngine.pair`) before anything is promised, and on that page the
 * card is asked for in the words the pair was found with, whatever cooldown is
 * running, so what was promised is what comes. For this browser session only.
 */
const DEMO_TTL_MS = 10 * 60 * 1000;

async function findDemo(source, { titles = true } = {}) {
  const pair = await local.pair(source);
  if (!pair) return { ok: true, found: false };
  const { page, brings, context } = pair;
  await chrome.storage.session.set({ demo: { key: page.id, url: page.url, context, brings: brings.id } });
  return { ok: true, found: true, ...(titles ? { page: page.title, brings: brings.title, savedAt: brings.savedAt, imported: brings.imported } : {}) };
}

async function openDemo() {
  const { demo } = await chrome.storage.session.get("demo");
  if (!demo) return { ok: false, error: "没能打开那个页面" };
  await chrome.storage.session.set({ demo: { ...demo, at: Date.now() } });
  await chrome.tabs.create({ url: demo.url });
  return { ok: true };
}

/** The old save turned up today; `past` is the one to go past ("换一条"). */
async function handleRevisit({ past = "" }) {
  const day = dayOf(new Date());
  const { revisit } = await chrome.storage.local.get(["revisit"]);
  const passed = revisit?.day === day ? revisit.passed : [];
  if (past) await chrome.storage.local.set({ revisit: { day, passed: [...passed, past] } });
  const items = await store.allItems();
  // Went past them all: start over rather than say there is nothing.
  const turned = pick(items, { passed: past ? [...passed, past] : passed })
    || pick(items, { passed: past ? [past] : [] }) || pick(items);
  // Whether "换一条" has anything else to bring.
  const another = Boolean(turned && pick(items, { passed: [turned.item.id] }));
  return { ok: true, another, ...turned };
}

/** The demo this page was opened for, or null. */
async function demoOn(key) {
  const { demo } = await chrome.storage.session.get("demo");
  return demo && demo.key === key && Date.now() - (demo.at || 0) < DEMO_TTL_MS ? demo : null;
}

/** Why no card may be raised on this page now; "" when one may. */
async function heldBack(key, source, settings, demo = null) {
  if (!settings.enabled) return "extension disabled";
  if (source && settings.sites[source] === false) return `${source} disabled in settings`;
  if ((await recall("mutedPages"))[key]) return "muted for this page";
  if (!demo && await isMuted(key, settings.cooldownMinutes)) return "shown recently";
  return "";
}

/** Saves not to raise here: called 不相关 on this page, or raised a moment ago on another. */
async function leftOut(key, settings, demo = null) {
  const prefix = `${key}|`;
  const cooldownMs = settings.cooldownMinutes * 60 * 1000;
  const { shownItems = {} } = await chrome.storage.session.get(["shownItems"]);
  return [
    ...Object.keys(await recall("dismissed"))
      .filter((pair) => pair.startsWith(prefix))
      .map((pair) => pair.slice(prefix.length)),
    ...Object.keys(shownItems).filter((id) => Date.now() - shownItems[id] < cooldownMs && id !== demo?.brings),
  ];
}

/** The backend keeps to the page's platform too; an older one does not, so its other-platform hits are dropped here. */
async function mergeOwn(localHits, remoteHits, { source, url, excludeItems, limit }) {
  const excluded = new Set(excludeItems);
  const platform = platformOf(source, url);
  const ownPlatform = (hit) => !platform || (hit.item && platformOf(hit.item.source, hit.item.url)) === platform;
  return federate(
    localHits,
    await keptRemote(remoteHits.filter((hit) => ownPlatform(hit) && !excluded.has(hit.item && hit.item.id))),
    { limit }
  );
}

/**
 * The results page of a site's own search: whoever is looking for something
 * is about to be glad they already have it. The gap between two pages' cards
 * does not apply, since this one answers something they just did; the same
 * search again is as quiet as a page seen twice. Never sent to the AI.
 */
async function handleSearched({ source = "", url = "", query = "" }, settings) {
  query = String(query).replace(/\s+/g, " ").trim().slice(0, 100);
  const key = `search:${source}:${query.toLowerCase()}`;
  const reason = query ? await heldBack(key, source, settings) : "nothing typed";
  if (reason) return { fired: false, reason };
  const excludeItems = await leftOut(key, settings);
  const limit = settings.maxItems;
  const [localHits, remoteHits] = await Promise.all([
    local.relateSearch(query, { source, url, limit, excludeItems }),
    settings.useBackend ? remote.search(query, { limit: limit * 2 }) : [],
  ]);
  const sure = remoteHits.filter((hit) => hit.confidence >= SURE.model && hit.item.status === STATUS_ACTIVE);
  const hits = await mergeOwn(localHits, sure, { source, url, excludeItems, limit });
  return { contextKey: key, fired: hits.length > 0, hits: hits.map(toWire) };
}

async function handleRelate(context, settings) {
  if (context.url && !context.source_id) {
    const identity = await identifyUrl(context.url);
    context = { ...context, source: context.source || identity.source, source_id: identity.sourceId };
  }
  const key = `${context.source}:${context.source_id}`;
  const demo = await demoOn(key);
  const reason = await heldBack(key, context.source, settings, demo);
  if (reason) return { fired: false, reason };
  const { lastCardAt = 0 } = await chrome.storage.session.get(["lastCardAt"]);
  // Never longer than the user's own cooldown: 0 there means "every time".
  if (!demo && Date.now() - lastCardAt < Math.min(CARD_GAP_MS, settings.cooldownMinutes * 60 * 1000)) {
    return { fired: false, reason: "another card was shown a moment ago" };
  }
  const excludeItems = await leftOut(key, settings, demo);
  // A page saved before its site had a readable id (GitHub, Douyin and TikTok
  // until 0.4) is filed under its hashed address, or under `web` before the
  // site had a name. It is still this page and must not be raised on it.
  if (context.url) {
    const digest = await urlDigest(context.url);
    if (digest !== context.source_id) excludeItems.push(makeItemId(context.source, digest), makeItemId("web", digest));
    const saved = await store.findItemByUrl(withoutTracking(context.url));
    if (saved) excludeItems.push(saved.id); // under an id its site used to have
  }

  const llm = await loadLlm();
  const explainOn = !demo && await explainReady(llm);
  const cacheKey = JSON.stringify([key, Boolean(demo), context.title, context.author, context.description, Boolean(context.title_alone),
    context.tags, settings.maxItems, settings.useBackend, settings.serverUrl,
    store.revision, embedder.signature, excludeItems,
    explainOn ? [llm.provider, llm.baseUrl, llm.model] : null]);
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
  // Where the title already says what the page is (a GitHub repository), only
  // that is matched on; the AI explanation still reads the description. On a
  // real library of 79 stars and 30 repository pages this ranked the right
  // save first on 10 of 15 related pages instead of 8, with no false pop.
  const asked = demo ? demo.context : context.title_alone ? { ...normalized, description: "" } : normalized;

  // Local and remote run together; the remote half is allowed to fail and
  // resolves to [] rather than rejecting, so this never needs a catch.
  const [localResult, remoteHits, decision] = await Promise.all([
    // A card only ever brings back saves from the page's own platform: a
    // GitHub star has no business interrupting a Bilibili video.
    local.relate(asked, { limit: settings.maxItems, excludeItems, samePlatform: true }),
    settings.useBackend
      ? remote.relate(context.title_alone ? { ...context, description: "" } : context, { limit: settings.maxItems })
      : [],
    explainOn
      ? decide(llm, key, normalized, asked, excludeItems, settings.maxItems).catch((error) => {
        console.warn("[chekhovsgun] AI decision failed, using the plain result:", error && error.name);
        return null;
      })
      : null,
  ]);

  // The AI's decision replaces the local half's when it answers; any failure
  // leaves the plain result in place.
  const localHits = decision && decision.hits ? decision.hits : localResult.hits;

  const merged = await mergeOwn(localHits, remoteHits, {
    source: normalized.source, url: normalized.url, excludeItems, limit: settings.maxItems,
  });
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
    ...(decision && decision.explain && merged.length ? { explain: decision.explain } : {}),
  };
  // What the card shows, so a retried explanation keeps to it.
  if (payload.explain) writeExplanation(key, { shown: payload.hits.map((hit) => hit.item.id) });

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
  const kept = [];
  for (const hit of await notRemoved(hits)) {
    const id = hit.item && hit.item.id;
    const mine = id ? await store.getItem(id) : null;
    if (mine && (mine.status || STATUS_ACTIVE) !== STATUS_ACTIVE) continue;
    kept.push(hit);
  }
  return kept;
}

/** Without what was deleted here and has not come back since, by a save, a folder scan or an import. */
async function notRemoved(hits) {
  if (!hits.length) return hits;
  const removed = await recall("removedItems");
  const kept = [];
  for (const hit of hits) {
    const id = hit.item && hit.item.id;
    if (!id || !removed[id] || (await store.getItem(id))) kept.push(hit);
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
const MAX_CAPTURE_BATCH = 200;

function registrableSite(url) {
  try {
    const parsed = new URL(url);
    if (!["http:", "https:"].includes(parsed.protocol)) return "";
    const host = (parsed.hostname || "").toLowerCase();
    return host.split(".").slice(-2).join(".");
  } catch {
    return "";
  }
}

/**
 * Whether `targetUrl` belongs to the same site or known platform as `senderUrl`.
 * Accepts same-platform domain aliases (twitter.com ↔ x.com, xiaohongshu.com ↔ rednote.com, etc.).
 */
function sameCaptureSite(senderUrl, targetUrl) {
  const from = registrableSite(senderUrl);
  const to = registrableSite(targetUrl);
  if (!from || !to) return false;
  if (from === to) return true;
  const fromPlatform = platformOf("", senderUrl);
  const toPlatform = platformOf("", targetUrl);
  return Boolean(fromPlatform && fromPlatform !== "web" && fromPlatform === toPlatform);
}

function stripOwnedCaptureFields(row) {
  const clean = { ...(row || {}) };
  for (const key of ["id", "sourceId", "source_id", "savedAt", "saved_at", "imported", "status"]) delete clean[key];
  return clean;
}

/** The day a site's own list says a save was made: a real one, not in the future. */
const listedDay = (value) => (value > 1e9 && value <= Date.now() / 1000 ? Number(value) : 0);

function fromPagePayload(payload, sender) {
  const clean = stripOwnedCaptureFields(payload);
  const senderUrl = sender && (sender.url || (sender.tab && sender.tab.url));
  if (!sameCaptureSite(senderUrl, clean.url)) return null;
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
  // What is said in it, so it can be searched for: behind the save, which is done.
  if (speaks(result.item)) filledIn([{ item: result.item }], MOMENTS_TIMEOUT_MS).catch(() => {});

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
  let updated = 0;
  let later = 0;
  const fromList = payload?.origin === "scan";
  for (const listed of rows) {
    if (fromList) importingAt = Date.now();
    // A list that does not say when each was saved leaves the day it came in.
    const row = fromList && !listed.saved_at ? { ...listed, imported: true } : listed;
    try {
      const known = await local.has(row.url);
      if (known && !(await local.lacks(row))) {
        skipped += 1;
        accepted.push(row);
        continue;
      }
      later += (await local.capture(row, { quick: fromList })).later;
      if (known) updated += 1;
      else added += 1;
      accepted.push(row);
    } catch (error) {
      failed += 1;
      console.warn("[chekhovsgun] capture failed for", row && row.url, error);
    }
  }
  cache.clear();
  if (later) await embedTheRest();
  if (settings.useBackend && accepted.length) {
    remote.forwardCapture({ items: accepted, origin: payload?.origin || "scan" }).catch(() => {});
  }
  return {
    ok: true, added, skipped, failed, updated, backend: settings.useBackend,
    // As for one capture: how far the library is from the reminder threshold.
    itemCount: (await store.stats()).items,
    minLibraryItems: local.config.minLibraryItems,
  };
}

async function handleSearch(message, settings) {
  const limit = Math.min(50, Math.max(1, Number(message.limit) || 10));
  const [localHits, remoteHits, said] = await Promise.all([
    local.search(message.query, { limit }),
    settings.useBackend ? remote.search(message.query, { limit }) : [],
    saidHits(message.query, limit),
  ]);
  // Deleted here stays deleted, whatever the backend still holds (see
  // keptRemote); a save marked 学完了 can still be searched for.
  const sure = said.filter((hit) => !hit.loose);
  const hits = withSaid(federate(localHits, await notRemoved(remoteHits), { limit }), sure).slice(0, limit);
  if (hits.length) return { ok: true, hits: hits.map(toWire), loose: false };
  const near = await local.search(message.query, { ...NEAR, limit: Math.min(limit, NEAR.limit) });
  const guesses = withSaid(near, said).slice(0, limit);
  return { ok: true, hits: guesses.map(toWire), loose: guesses.length > 0 };
}

/** Everything kept of one save. `askable`: its site has not been asked what is said in it. */
async function handlePassages(itemId) {
  const [item, own, { [itemId]: said }] = await Promise.all([store.getItem(itemId), store.chunksOf(itemId), store.getSaid([itemId])]);
  const told = own.some((chunk) => chunk.kind === "description");
  const more = (said?.passages || []).filter((passage) => !(told && passage.kind === "description"));
  return { ok: true, chunks: [...own, ...more.map(({ lines, ...passage }) => (void lines, passage))], askable: Boolean(item) && speaks(item) && !said };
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

/**
 * One page of the export: a runtime message is capped at 64 MiB, a library is not.
 * The page asks for ids it was given at the start (`exportIds`): counting through a
 * list that a new save is pushing down writes one item twice and leaves another out.
 */
async function handleExportPage(ids) {
  const rows = [];
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 200)) {
    const item = await store.getItem(String(id));
    if (item) rows.push(await exportRow(item)); // removed meanwhile: nothing to export
  }
  return { ok: true, rows };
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
  if (quick && added + updated && embedder.usingModel) await embedTheRest();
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
  if (!Array.isArray(message.rows)) return { ok: false, error: "导入的数据格式不对。" };
  return importRows(message.rows, settings, { resume: Boolean(message.resume) });
}

/** Messages a content script may send. Everything else needs an extension page. */
const CONTENT_SCRIPT_TYPES = new Set([
  "relate", "moments", "shown", "capture", "captureBatch", "settings", "mute", "dismiss", "mark", "openLibrary",
  "importIntent", "demoFind", "demoOpen",
]);

/**
 * The first-run import: the library page opens a site's favourites in a new
 * tab, and the content script in that tab (and in the pages it is redirected
 * through) asks whether it was opened for that. Keyed by tab, kept in session
 * storage so a worker restart in between does not lose it, and short-lived:
 * the same tab browsing back there tomorrow is not an import.
 */
const IMPORT_KEY = "importTabs";
const IMPORT_TTL_MS = 5 * 60 * 1000;

async function importTabs() {
  const { [IMPORT_KEY]: tabs = {} } = await chrome.storage.session.get(IMPORT_KEY);
  const now = Date.now();
  for (const [id, entry] of Object.entries(tabs)) if (!(now - entry.at < IMPORT_TTL_MS)) delete tabs[id];
  return tabs;
}

// Every change to importTabs is a read-modify-write of one object: two import
// tabs opened at once, or a page asking while another import starts, would
// drop each other's entries. Run them one at a time.
let importQueue = Promise.resolve();
function importStep(step) {
  const run = importQueue.then(step, step);
  importQueue = run.catch(() => {});
  return run;
}

async function startImport(message) {
  let url;
  try {
    url = new URL(String(message.url || ""));
  } catch {
    return { ok: false, error: "bad address" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "bad address" };
  // Open the tab blank, remember it, then send it on: a page that loads fast
  // must not ask before the intent is written.
  const tab = await chrome.tabs.create({ url: "about:blank", active: true });
  await importStep(async () => {
    const tabs = await importTabs();
    tabs[tab.id] = { recipe: String(message.recipe || ""), at: Date.now() };
    await chrome.storage.session.set({ [IMPORT_KEY]: tabs });
  });
  await chrome.tabs.update(tab.id, { url: url.href });
  return { ok: true };
}

/** A content script asking "was this tab opened to import my favourites?" */
async function importIntent(message, sender) {
  const id = sender?.tab?.id;
  if (id === undefined) return { ok: true, pending: false };
  return importStep(async () => {
    const tabs = await importTabs();
    const entry = tabs[id];
    const pending = Boolean(entry && entry.recipe === message.recipe);
    if (!entry) return { ok: true, pending: false };
    // Done, or the tab went on to another site: the import is over. Still on
    // the way (a sign-in, a step left to the user): the clock starts again,
    // so a slow sign-in does not run out of time.
    if (message.done || !pending) delete tabs[id];
    else entry.at = Date.now();
    await chrome.storage.session.set({ [IMPORT_KEY]: tabs });
    return { ok: true, pending: pending && !message.done };
  });
}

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
      if (["relate", "capture", "captureBatch", "search", "import", "importBatch", "demoFind"].includes(message?.type)) {
        await settled(["relate", "search"].includes(message.type) ? BOOT_GRACE_MS : CAPTURE_GRACE_MS);
      }
      const settings = await getSettings();
      switch (message?.type) {
        case "relate":
          sendResponse(message.context?.query
            ? await handleSearched(message.context, settings)
            : await handleRelate(message.context || {}, settings));
          break;
        case "moments":
          sendResponse({ ok: true, moments: await momentsOf(Array.isArray(message.itemIds) ? message.itemIds : [], message.context || {}) });
          break;
        case "shown":
          await markShown(String(message.key || ""), Array.isArray(message.itemIds) ? message.itemIds : []);
          sendResponse({ ok: true });
          break;
        case "capture": {
          const payload = fromPage ? fromPagePayload(message.payload, sender) : message.payload;
          sendResponse(payload
            ? await handleCapture(payload, settings)
            : { ok: false, error: "这条在别的网站上，打开它再收" });
          break;
        }
        case "captureBatch": {
          // A folder lists items across the site's subdomains or domain aliases
          // (e.g. space.bilibili.com -> www.bilibili.com, twitter.com -> x.com).
          // Content-script batches are bounded in size, stripped of owned ids,
          // and limited to URLs on the sender's own platform/site.
          const payload = { ...(message.payload || {}) };
          if (fromPage) {
            const rawItems = Array.isArray(payload.items) ? payload.items
              : Array.isArray(payload.rows) ? payload.rows : [];
            if (rawItems.length > MAX_CAPTURE_BATCH) {
              sendResponse({ ok: false, error: `batch exceeds maximum of ${MAX_CAPTURE_BATCH} items` });
              break;
            }
            const senderUrl = sender && (sender.url || (sender.tab && sender.tab.url));
            const cleanItems = [];
            let rejected = 0;
            for (const row of rawItems) {
              const clean = { ...stripOwnedCaptureFields(row), saved_at: listedDay(row?.saved_at) };
              if (!sameCaptureSite(senderUrl, clean.url)) {
                rejected += 1;
                continue;
              }
              cleanItems.push(clean);
            }
            delete payload.rows;
            payload.items = cleanItems;
            const res = await handleCaptureBatch(payload, settings);
            sendResponse({ ...res, failed: (res.failed || 0) + rejected });
            break;
          }
          sendResponse(await handleCaptureBatch(payload, settings));
          break;
        }
        case "llmTest":
          sendResponse(await testConnection(message.llm || {}));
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
          await chrome.tabs.create({
            url: chrome.runtime.getURL("library.html") + (message.query ? `?q=${encodeURIComponent(String(message.query).slice(0, 100))}` : ""),
          });
          sendResponse({ ok: true });
          break;
        case "importStart":
          sendResponse(await startImport(message));
          break;
        case "importIntent":
          sendResponse(await importIntent(message, sender));
          break;
        case "demoFind":
          // Titles are for the extension's own pages: a site learns only that there is one.
          sendResponse(await findDemo(String(message.source || ""), { titles: !fromPage }));
          break;
        case "demoOpen":
          sendResponse(await openDemo());
          break;
        case "has":
          sendResponse({ ok: true, saved: await local.has(String(message.url || "")) });
          break;
        case "library":
          sendResponse({ ok: true, items: await store.allItems() });
          break;
        case "revisit":
          sendResponse(await handleRevisit(message));
          break;
        case "passages":
          sendResponse(await handlePassages(String(message.itemId || "")));
          break;
        case "saidLeft":
          sendResponse(await saidLeft());
          break;
        case "saidAsk":
          sendResponse(await askSaid(String(message.itemId || "")));
          break;
        case "export":
          sendResponse(await handleExport());
          break;
        case "import":
          sendResponse(await handleImport(message.data, settings));
          break;
        case "exportIds":
          sendResponse({ ok: true, ids: (await store.allItems()).map((item) => item.id) });
          break;
        case "exportPage":
          sendResponse(await handleExportPage(message.ids));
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
  await retireReview();
  if (details?.reason === "update") await moveFilled();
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

/**
 * 0.4's AI review is folded into the explanation, which sends more of each
 * save (the matched passages, not a 200-character snippet). Nobody who only
 * agreed to the review is moved onto it: the switch is off until they turn
 * the explanation on, and the provider's host goes back if nothing uses it.
 */
async function retireReview() {
  try {
    const { llmReview } = await chrome.storage.local.get(["llmReview"]);
    if (!llmReview || !llmReview.enabled) return;
    await chrome.storage.local.set({ llmReview: { ...llmReview, enabled: false } });
    const origin = providerOrigin(llmReview);
    if (!llmReview.explain && origin.startsWith("https://") && chrome.permissions && chrome.permissions.remove) {
      await chrome.permissions.remove({ origins: [origin] }).catch(() => false);
    }
  } catch (error) {
    console.warn("[chekhovsgun] could not retire the AI review setting", error);
  }
}

chrome.runtime.onStartup.addListener(() => boot());

// Settings can point the backend somewhere else at any time.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.llmReview) {
    cache.clear();
    // Say why on the card: switched off, or the provider changed (try again).
    const stopCode = changes.llmReview.newValue?.explain ? "SETTINGS" : "OFF";
    for (const job of explainJobs.values()) {
      job.stopCode = stopCode;
      job.controller.abort();
    }
    explainJobs.clear();
    chrome.storage.session.remove("explanations").catch(() => {});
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
