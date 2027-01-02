/**
 * Fill in a save that has only its title, when the explanation needs it.
 *
 * Saves collected by scanning a favourites folder are titles: the folder page
 * lists nothing else. Explaining a title alone says little, so when the AI
 * explanation is on, the background asks the site once for what the save
 * says (a Bilibili video's description and subtitles, a 小红书 note's text)
 * and keeps it, cut into passages, next to the library: the explanation
 * quotes the passages closest to the page.
 *
 * They are not indexed for retrieval, only searched when someone types
 * (said.js). Coverage is measured against the words
 * the library has seen, so long subtitles widen that vocabulary and every
 * title-only match reads weaker: on a real 401-save library, indexing 43
 * filled-in saves cut plain hits from 9 of 19 pages to 3.
 *
 * Bilibili, 小红书, YouTube and GitHub, whose folder, playlist and Stars scans
 * collect titles. The request goes out with the user's own session, as the
 * site's own page would: anonymous callers get no subtitles from Bilibili,
 * 小红书 shows a note only with the xsec_token its link carried, and YouTube asks
 * anonymous European visitors to consent first. A YouTube video gives its
 * description: its captions want a proof-of-origin token the page mints in
 * script. A GitHub repository gives its README, from the public API, which
 * needs no session. 抖音 and TikTok are left out: their pages want signed
 * requests or a script challenge, and a video's text there is its caption,
 * which the scan already kept. X's scan keeps each post's text.
 * Not part of `core/`: it uses `fetch`.
 */

import { chunkSegments, chunkText } from "../core/chunker.js";
import { contextAsQuery } from "../core/retrieve.js";
import { cpSlice, splitWords, tokenize } from "../core/text.js";
import { titleOnly } from "./explain.js";
import { chaptersOf } from "./moment.js";

const BVID = /^BV[0-9A-Za-z]{10}$/;
const API = "https://api.bilibili.com";
const NOTE_ID = /^[0-9a-f]{24}$/;
const NOTE_HOSTS = new Set(["www.xiaohongshu.com", "www.rednote.com"]);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Bilibili says "too often" in the body of a 200 as well. */
const BUSY_CODES = new Set([-352, -412, -509, -799]);

const isRetryableStatus = (status) => status === 412 || status === 429 || status >= 500;
const retryable = (error) => Object.assign(error instanceof Error ? error : new Error(String(error)), { retry: true });

async function fetchOrRetry(fetchImpl, url, init) {
  try {
    return await fetchImpl(url, init);
  } catch (error) {
    if ((init && init.signal && init.signal.aborted) || error?.name === "AbortError") throw error;
    throw retryable(error);
  }
}

/** `owner/repo` for a GitHub repository save (not an issue or a file), else "". */
const githubRepo = (item) => {
  const id = String(item.sourceId || "");
  return REPO.test(id) && !id.split("/").some((part) => /^\.+$/.test(part)) ? id : "";
};

const hasWords = (hit) => (hit.chunks || []).some((chunk) => chunk.kind === "transcript" || chunk.kind === "body");

/** Whether this shortlisted save can be filled in from its site. */
export function canEnrich(hit) {
  const item = hit.item || {};
  // A Bilibili intro came with the import; what the video says is still missing.
  if (item.source === "bilibili") return BVID.test(item.sourceId || "") && !hasWords(hit);
  if (!titleOnly(hit)) return false;
  if (item.source === "xiaohongshu") return Boolean(xiaohongshuUrl(item));
  if (item.source === "youtube") return VIDEO_ID.test(item.sourceId || "");
  if (item.source === "github") return Boolean(githubRepo(item));
  return false;
}

/** Whether its site can say what is said when in this video: Bilibili's subtitles, chapters in a YouTube description. */
export const timed = (item) => (item.source === "bilibili" && BVID.test(item.sourceId || "")) ||
  (item.source === "youtube" && VIDEO_ID.test(item.sourceId || ""));

/**
 * What the site says about a save, or null: see fetchBilibili /
 * fetchXiaohongshu / fetchYoutube / fetchGithub. Throws when the site is
 * busy rather than answering (`error.retry`): ask again next time.
 */
export async function fetchFill(item, options = {}) {
  if (item.source === "bilibili") return fetchBilibili(item.sourceId, options);
  if (item.source === "xiaohongshu") return fetchXiaohongshu(item, options);
  if (item.source === "youtube") return fetchYoutube(item.sourceId, options);
  if (item.source === "github") return fetchGithub(githubRepo(item), options);
  return null;
}

/** Human Chinese > human anything > AI Chinese > AI anything, as the backend does. */
export function pickTrack(tracks) {
  const rank = (track) => {
    const lan = String(track.lan || "").toLowerCase();
    const ai = Number(track.ai_status || 0) !== 0 || lan.startsWith("ai-");
    const chinese = lan.startsWith("zh") || lan.startsWith("ai-zh");
    return (ai ? 2 : 0) + (chinese ? 0 : 1);
  };
  return [...(tracks || [])].sort((a, b) => rank(a) - rank(b))[0] || null;
}

/**
 * Subtitle files live on Bilibili's own hosts; anything else is not fetched.
 * An AI one is named after its video, `aid` then `cid` (checked 2026-12, 11 of
 * 11; a translated one has a bare hash): another video's is not taken.
 */
function subtitleUrl(raw, { aid, cid }) {
  try {
    const url = new URL(String(raw || "").startsWith("//") ? `https:${raw}` : String(raw || ""));
    const host = url.hostname;
    const ours = host === "hdslb.com" || host.endsWith(".hdslb.com") || host.endsWith(".bilibili.com");
    const name = url.pathname.split("/").pop();
    if (/\/ai_subtitle\/prod\//.test(url.pathname) && /^\d{12}/.test(name) && !name.startsWith(`${aid}${cid}`)) return "";
    return url.protocol === "https:" && ours ? url.href : "";
  } catch {
    return "";
  }
}

export function parseSubtitle(payload) {
  return ((payload && payload.body) || [])
    .map((row) => ({
      text: String(row.content || "").trim(),
      start: Number(row.from) || 0,
      end: Number(row.to) || 0,
    }))
    .filter((row) => row.text);
}

/**
 * A Bilibili video's description and subtitles, or null when the video is
 * gone or private. Without subtitles the description alone is still worth
 * having. `missed` says it may have some all the same: nobody is signed in
 * ("login"), Bilibili turned us away ("busy"), the connection was "cut off".
 * `later`: what it handed out belongs to another video, worth asking again.
 */
export async function fetchBilibili(bvid, { fetchImpl = globalThis.fetch.bind(globalThis), signal } = {}) {
  if (!BVID.test(bvid)) return null;
  const json = async (url, init) => {
    const response = await fetchOrRetry(fetchImpl, url, { signal, ...init });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      throw isRetryableStatus(response.status) ? retryable(error) : error;
    }
    return response.json();
  };
  const view = await json(`${API}/x/web-interface/view?bvid=${bvid}`, { credentials: "include" });
  if (BUSY_CODES.has(view?.code)) throw retryable(new Error(`HTTP 412 (${view.code})`));
  const data = view && view.code === 0 && view.data;
  if (!data) return null;
  const description = String(data.desc || "").trim();
  let segments = [];
  let missed = "";
  let later = false;
  try {
    const player = await json(
      `${API}/x/player/wbi/v2?aid=${data.aid}&cid=${data.cid}&bvid=${bvid}`,
      { credentials: "include" }
    );
    if (BUSY_CODES.has(player?.code)) throw retryable(new Error(`HTTP 412 (${player.code})`));
    const track = pickTrack(player && player.data && player.data.subtitle && player.data.subtitle.subtitles);
    // Signed out, every video looks as if it had none.
    if (!track && player?.data?.need_login_subtitle) missed = "login";
    const url = track && subtitleUrl(track.subtitle_url || track.subtitle_url_v2, data);
    later = Boolean(track) && !url; // it has some, this was not them
    // The subtitle file is on a CDN that needs no cookie, so none is sent.
    if (url) segments = parseSubtitle(await json(url, { credentials: "omit" }));
  } catch (error) {
    if (signal && signal.aborted) throw error;
    if (error?.retry) missed = /^HTTP \d/.test(error.message) ? "busy" : "cut off";
  }
  return {
    title: String(data.title || ""),
    author: String((data.owner && data.owner.name) || ""),
    publishedAt: Number(data.pubdate) || 0,
    missed,
    later,
    // "-" is what Bilibili shows for "no description".
    description: description === "-" ? "" : description,
    duration: Number(data.duration) || 0,
    segments,
  };
}

/**
 * The note page for a 小红书 save, carrying the xsec_token its saved link had
 * (from the 收藏 tab, a profile path; from a feed, /explore/): "" without one.
 */
export function xiaohongshuUrl(item) {
  try {
    const saved = new URL(item.url);
    const host = saved.hostname.startsWith("www.") ? saved.hostname : `www.${saved.hostname}`;
    const token = saved.searchParams.get("xsec_token");
    if (saved.protocol !== "https:" || !NOTE_HOSTS.has(host) || !token || !NOTE_ID.test(item.sourceId || "")) return "";
    const page = new URL(`https://${host}/explore/${item.sourceId}`);
    page.searchParams.set("xsec_token", token);
    page.searchParams.set("xsec_source", saved.searchParams.get("xsec_source") || "pc_collect");
    return page.href;
  } catch {
    return "";
  }
}

/**
 * The note in a 小红书 page's `window.__INITIAL_STATE__`, or null. The state is
 * a JavaScript literal: `undefined` and `new Map([])` appear in it.
 */
export function noteFromHtml(html, noteId) {
  const marker = "window.__INITIAL_STATE__=";
  const start = String(html).indexOf(marker);
  if (start < 0) return null;
  const end = html.indexOf("</script>", start);
  const literal = html.slice(start + marker.length, end < 0 ? undefined : end).trim().replace(/;$/, "")
    .replace(/\bundefined\b/g, "null")
    .replace(/new (?:Map|Set)\([^()]*\)/g, "null");
  try {
    const entry = JSON.parse(literal)?.note?.noteDetailMap?.[noteId];
    const note = entry && entry.note;
    return note && (note.desc || note.title) ? note : null;
  } catch {
    return null;
  }
}

// "#咖啡[话题]#" is how a topic is written in a note's text, "[赞R]" an emoji.
const noteText = (desc) => String(desc || "")
  .replace(/#([^#\[\n]+)\[话题\]#/g, "#$1")
  .replace(/\[[^\[\]\n]{1,8}R\]/g, "")
  .replace(/[ \t]+\n/g, "\n")
  .trim();

/** A 小红书 note's text, or null when the note is gone or the site refused. */
export async function fetchXiaohongshu(item, { fetchImpl = globalThis.fetch.bind(globalThis), signal } = {}) {
  const url = xiaohongshuUrl(item);
  if (!url) return null;
  const response = await fetchOrRetry(fetchImpl, url, { signal, credentials: "include" });
  if (isRetryableStatus(response.status)) throw retryable(new Error(`HTTP ${response.status}`));
  if (!response.ok) return null;
  const note = noteFromHtml(await response.text(), item.sourceId);
  if (!note) return null;
  return {
    title: String(note.title || ""),
    author: String((note.user && note.user.nickname) || ""),
    description: "",
    body: noteText(note.desc),
    duration: 0,
    segments: [],
  };
}

/**
 * The JSON object that starts at `html[start]` (a `{`), as text: braces inside
 * strings do not count. "" when it never closes.
 */
function objectAt(html, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < html.length; i += 1) {
    const c = html[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return html.slice(start, i + 1);
  }
  return "";
}

/**
 * The watch page's `ytInitialPlayerResponse`, or null: the player's own copy
 * of the video's details, in the page because the player starts from it.
 */
export function playerResponseFromHtml(html) {
  const found = /ytInitialPlayerResponse\s*=\s*\{/.exec(String(html));
  if (!found) return null;
  try {
    return JSON.parse(objectAt(html, found.index + found[0].length - 1));
  } catch {
    return null;
  }
}

/**
 * A YouTube video's description, or null when the video is gone, private, or
 * the site showed something else (a consent or sign-in page).
 */
export async function fetchYoutube(videoId, { fetchImpl = globalThis.fetch.bind(globalThis), signal } = {}) {
  if (!VIDEO_ID.test(videoId || "")) return null;
  const response = await fetchOrRetry(fetchImpl, `https://www.youtube.com/watch?v=${videoId}`, { signal, credentials: "include" });
  if (isRetryableStatus(response.status)) throw retryable(new Error(`HTTP ${response.status}`));
  if (!response.ok) return null;
  const details = playerResponseFromHtml(await response.text())?.videoDetails;
  if (!details || details.videoId !== videoId) return null;
  return {
    title: String(details.title || ""),
    author: String(details.author || ""),
    description: String(details.shortDescription || "").trim(),
    body: "",
    duration: Number(details.lengthSeconds) || 0,
    segments: [],
  };
}

/**
 * What a README says, without its markup: badges, images, HTML, link targets
 * and code fences go; the code itself and the link texts stay.
 */
export function readmeText(markdown) {
  return String(markdown || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/^\s*\[[^\]\n]+\]:\s*\S+.*$/gm, "")
    .replace(/\[!\[[^\]\n]*\]\([^)\n]*\)\]\([^)\n]*\)/g, " ")
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/^ {0,3}(?:`{3,}|~{3,}).*$/gm, "")
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * A GitHub repository's README, or null when it has none or is private. The
 * API answers callers without a token sixty times an hour; past that it says
 * 403 / 429, which is not the repository's answer.
 */
export async function fetchGithub(repo, { fetchImpl = globalThis.fetch.bind(globalThis), signal } = {}) {
  if (!githubRepo({ sourceId: repo })) return null;
  const response = await fetchOrRetry(fetchImpl, `https://api.github.com/repos/${repo}/readme`, {
    signal, credentials: "omit", headers: { Accept: "application/vnd.github.raw+json" },
  });
  if (response.status === 403 || isRetryableStatus(response.status)) {
    throw retryable(new Error(`HTTP ${response.status}`));
  }
  if (!response.ok) return null;
  const body = readmeText(await response.text());
  if (!body) return null;
  return { title: repo, author: repo.split("/")[0], description: "", body, duration: 0, segments: [] };
}

const DESCRIPTION_KEPT = 2000;
const TEXT_KEPT = 30_000;
/** About ten hours of talking: searched in full, so the second half of a course is in it too. */
const SPOKEN_KEPT = 200_000;

/**
 * Where each subtitle line starts inside a passage, as `[offset, second]`: a
 * passage is a minute and a half long, a search that found a word in it can
 * say exactly when.
 */
function linesIn(chunk, segments) {
  const lines = [];
  let from = 0;
  for (const { text, start } of segments) {
    if (start < chunk.start || start > chunk.end) continue;
    const line = splitWords(text).join(" ");
    const at = line ? chunk.text.indexOf(line, from) : -1;
    if (at < 0) continue;
    lines.push([at, start]);
    from = at + line.length;
  }
  return lines;
}

/** What is kept for a filled-in save: its description, text and subtitle passages (or listed chapters), bounded. */
export function passagesOf(itemId, found) {
  const passages = [];
  if (found.description) passages.push({ kind: "description", text: cpSlice(found.description, 0, DESCRIPTION_KEPT), start: 0 });
  for (const chunk of chunkText(itemId, cpSlice(found.body || "", 0, TEXT_KEPT), { kind: "body" })) {
    passages.push({ kind: "body", text: chunk.text, start: 0 });
  }
  let kept = 0;
  for (const chunk of chunkSegments(itemId, found.segments || [])) {
    if (kept + chunk.text.length > SPOKEN_KEPT) break;
    kept += chunk.text.length;
    passages.push({ kind: "transcript", text: chunk.text, start: chunk.start || 0, lines: linesIn(chunk, found.segments) });
  }
  if (!kept) for (const { text, start } of chaptersOf(found.description)) passages.push({ kind: "transcript", text, start });
  return passages;
}

/**
 * The passages of a filled-in save that say the most about this page: its
 * description (the uploader's own summary) and the subtitle passages sharing
 * the most words with the page, in the video's order. With nothing shared,
 * the opening, where a video usually says what it is about.
 */
export function closestPassages(passages, context, max = 3) {
  const query = new Set(tokenize(contextAsQuery(context)).filter((token) => token.length >= 2));
  const description = passages.filter((p) => p.kind === "description").slice(0, 1);
  const spoken = passages
    .filter((p) => p.kind !== "description")
    .map((p, order) => ({ p, order, shared: new Set(tokenize(p.text).filter((t) => query.has(t))).size }));
  const room = Math.max(0, max - description.length);
  const best = spoken.some((s) => s.shared)
    ? [...spoken].sort((a, b) => b.shared - a.shared || a.order - b.order).slice(0, room)
    : spoken.slice(0, room);
  return [...description, ...best.sort((a, b) => a.order - b.order).map((s) => s.p)];
}
