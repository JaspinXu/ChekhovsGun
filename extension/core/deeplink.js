/**
 * "Go to the exact spot" — port of the deep-link helpers in
 * `chekhovsgun/models.py`.
 *
 * A video has a timeline, so the link carries a timestamp. A post has no
 * timeline but it does have the text itself, so the link carries a text
 * fragment that scrolls to and highlights the matching passage — the same
 * promise, honoured with whatever the medium offers.
 */

import { MEDIA_POST } from "./ids.js";
import { appRoute } from "./sites.js";
import { splitWords, wellFormed } from "./text.js";

/**
 * `-`, `,` and `&` are syntax inside a text fragment. `encodeURIComponent`
 * escapes the last two but treats `-` as always-safe, so it needs help.
 */
function escapeFragment(text) {
  // A lone surrogate (text saved before captures were cut on code points)
  // would make encodeURIComponent throw and take the whole card down.
  return encodeURIComponent(wellFormed(text))
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/-/g, "%2D");
}

/**
 * A leading or trailing slice that does not cut a word in half. Counted in
 * code points, as in Python: a UTF-16 cut can split an emoji, and Chinese has
 * no spaces to back off to.
 */
function snippetOf(chars, limit, tail = false) {
  if (chars.length <= limit) return chars.join("");
  if (tail) {
    const piece = chars.slice(-limit);
    const space = piece.indexOf(" ");
    return (space >= 0 ? piece.slice(space + 1) : piece).join("");
  }
  const piece = chars.slice(0, limit);
  const space = piece.lastIndexOf(" ");
  return (space >= 0 ? piece.slice(0, space) : piece).join("");
}

/** Sentence-final punctuation followed by the space that joined two paragraphs. */
const SENTENCE_JOIN = /(?<=[。！？!?.…]) /;

/**
 * Build a `:~:text=` fragment that scrolls to and highlights `text`.
 *
 * Uses the `textStart,textEnd` form for a long passage so the whole thing
 * highlights rather than just its opening words. Matching is defined to be
 * whitespace-normalising and case-insensitive, which is what makes this survive
 * the difference between our cleaned chunk text and the rendered page.
 *
 * Browsers without text-fragment support ignore an unknown fragment and land on
 * the page normally, so the result is always safe to append.
 */
export function textFragment(text, limit = 48) {
  const joined = splitWords(String(text || "")).join(" ");
  if (Array.from(joined).length < 8) return "";
  // A chunk is paragraphs joined by a space the page does not have, so a term
  // must stay inside one sentence-ish piece: cut where punctuation meets a space.
  // Known trade-off: "e.g. x" or "3.5 times" also split here, so a term may be
  // shorter than it could be; we only skip parts under 8 characters.
  const parts = joined.split(SENTENCE_JOIN).map((p) => Array.from(p));
  const MIN = 8;
  if (parts.length === 1) {
    // A lone term must end on a word boundary and Chinese has no spaces to back
    // off to, so anchor a short passage whole rather than cutting it mid-word.
    const chars = parts[0];
    if (chars.length <= limit * 2) return `:~:text=${escapeFragment(joined)}`;
  }
  // Short heading/lead-in parts are skipped; never anchor across a join.
  const longest = parts.reduce((a, b) => (b.length > a.length ? b : a));
  const first = parts.find((p) => p.length >= MIN) || longest;
  const last = [...parts].reverse().find((p) => p.length >= MIN) || longest;
  const start = snippetOf(first, limit);
  const end = snippetOf(last, limit, true);
  return end && end !== start
    ? `:~:text=${escapeFragment(start)},${escapeFragment(end)}`
    : `:~:text=${escapeFragment(start)}`;
}

/**
 * The chunk whose text the deep link should scroll to.
 *
 * Body text is preferred over a comment: a comment often sits behind a "show
 * more" control, so a fragment pointing at one silently fails to match, whereas
 * body text is on the page as soon as it loads.
 */
function anchorChunk(chunks) {
  let fallback = null;
  for (const chunk of chunks || []) {
    if (chunk.kind === "title") continue;
    if (chunk.kind === "comment") {
      fallback = fallback || chunk;
      continue;
    }
    return chunk;
  }
  return fallback;
}

export function deepLink(hit) {
  const item = hit.item || {};
  const url = item.url || "";
  if (item.mediaKind === MEDIA_POST) {
    const route = appRoute(url);
    const base = url.split("#")[0] + (route ? `#${route}` : "");
    const chunk = anchorChunk(hit.chunks);
    if (!chunk) return base;
    const fragment = textFragment(chunk.text);
    if (!fragment) return base;
    // The directive may follow an existing fragment, so an app route stays.
    return route ? `${base}${fragment}` : `${base}#${fragment}`;
  }
  const timestamps = hit.timestamps || [];
  if (!timestamps.length) return url;
  const seconds = Math.floor(Math.max(0, timestamps[0]));
  if (seconds <= 0) return url;
  return withTimestamp(url, item.source === "bilibili" ? `${seconds}` : `${seconds}s`);
}

/** Query parameters that already carry a start time. */
const TIME_PARAMS = new Set(["t", "start"]);

/**
 * `url` with its start-time parameter set to `t=value` — port of
 * `with_timestamp` in `chekhovsgun/models.py`. A URL saved mid-video already
 * carries `t=`/`start=`; appending a second one made the player pick either.
 * Works on the raw string (no re-encoding) so the output matches Python's
 * byte for byte, and keeps any fragment at the end.
 */
export function withTimestamp(url, value) {
  const hashAt = url.indexOf("#");
  const base = hashAt === -1 ? url : url.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : url.slice(hashAt);
  const queryAt = base.indexOf("?");
  const path = queryAt === -1 ? base : base.slice(0, queryAt);
  const query = queryAt === -1 ? "" : base.slice(queryAt + 1);
  const kept = query
    .split("&")
    .filter((part) => part && !TIME_PARAMS.has(part.split("=")[0]));
  kept.push(`t=${value}`);
  return `${path}?${kept.join("&")}${fragment}`;
}
