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
import { isCjk, splitWords, strip, wellFormed } from "./text.js";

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

// A browser finds a term only inside one block of the page, and only when it
// begins and ends on word boundaries. For Chinese those come from a dictionary
// we do not have, so terms are cut next to these characters alone.
const MARKS = new Set("。！？、…—（）「」『』【】《》〈〉“”!?()[]{}<>=/\\\"+*|&%$#@~^");
/** Boundaries too, but not between two letters or digits: "3.5", "don’t". */
const LOOSE_MARKS = new Set(",.;:，；：·‘’");
/** Shorter pieces are headings and list numbers: a page has those many times. */
const MIN_PIECE = 8;
/** How long a term gets, a Chinese character counting twice, and all of them together, escaped. */
const TERM_WIDTH = 32;
const MAX_FRAGMENT = 500;
const SPARE_TERMS = 5;
const SENTENCE_END = new Set("。！？!?.…");
const CLOSERS = new Set("\"'”’」』》）)]");
/** A page shows a bare address its own way: shortened, or as a card. */
const ADDRESS = /:\/\/|www\./;

const isWide = (ch) =>
  isCjk(ch) || (ch >= "\u3000" && ch <= "\u303f") || (ch >= "\uff00" && ch <= "\uffef");
/** Written without spaces between words, which Korean is not. */
const isUnspaced = (ch) => isWide(ch) && !(ch >= "\uac00" && ch <= "\ud7af");
const widthOf = (chars) => chars.reduce((n, ch) => n + (isWide(ch) ? 2 : 1), 0);

/** `他说：“好。”` ends one as well. */
function endsSentence(chars) {
  let i = chars.length - 1;
  while (i > 0 && CLOSERS.has(chars[i])) i -= 1;
  return SENTENCE_END.has(chars[i]);
}

/**
 * What was one line on the page, as far as the text still tells. In what was
 * saved before 0.10 the lines are joined by a space the page does not have: that
 * is any space after a sentence, and any space next to Chinese. Next to Chinese
 * it can also be a formula or a picture that was left out.
 */
function linesOf(text) {
  return text.split("\n").flatMap((line) => partsOf(splitWords(line)));
}

function partsOf(words) {
  const lines = [];
  let line = [];
  for (const word of words) {
    const next = Array.from(word);
    const last = line[line.length - 1];
    if (line.length && (isUnspaced(last) || isUnspaced(next[0]) || endsSentence(line))) {
      lines.push(line);
      line = next;
    } else {
      line = line.length ? [...line, " ", ...next] : next;
    }
  }
  if (line.length) lines.push(line);
  return lines;
}

/** Is the place in front of `chars[i]` a word boundary, whatever the dictionary says? */
function isBoundary(chars, i) {
  if (i <= 0 || i >= chars.length) return true;
  const [a, b] = [chars[i - 1], chars[i]];
  if (a === " " || b === " " || MARKS.has(a) || MARKS.has(b)) return true;
  return (LOOSE_MARKS.has(a) && isWide(b)) || (LOOSE_MARKS.has(b) && isWide(a));
}

/**
 * The beginning of a line (or its end) as a term: about TERM_WIDTH, cut at a
 * boundary, longer when the first one is further on. Counted in code points,
 * as in Python: a UTF-16 cut can split an emoji.
 */
function termOf(chars, fromEnd = false) {
  const n = chars.length;
  let best = 0;
  let width = 0;
  for (let k = 1; k <= n; k += 1) {
    width += isWide(chars[fromEnd ? n - k : k - 1]) ? 2 : 1;
    if (width > (best >= MIN_PIECE ? TERM_WIDTH : TERM_WIDTH * 3)) break;
    if (isBoundary(chars, fromEnd ? n - k : k)) best = k;
  }
  if (best < MIN_PIECE) best = Math.min(n, TERM_WIDTH / 2);
  return strip((fromEnd ? chars.slice(n - best) : chars.slice(0, best)).join(""));
}

/**
 * Build a `:~:text=` fragment that scrolls to and highlights `text`.
 *
 * The first directive is `start,end`, so all of the passage lights up. After it
 * come a few sentences of the passage alone: a browser goes to the first
 * directive it can find, and the text cannot say everything about the page (a
 * heading run into its paragraph, a formula left out). In a real Chromium, on
 * the pages of 118 saved Zhihu articles, links that arrive went from 39% to 99%.
 *
 * Browsers without text-fragment support ignore an unknown fragment and land on
 * the page normally, so the result is always safe to append.
 */
export function textFragment(text) {
  const all = String(text || "");
  const whole = Array.from(splitWords(all).join(" "));
  if (whole.length < MIN_PIECE) return "";
  let lines = linesOf(all).filter((line) => line.length >= MIN_PIECE);
  const plain = lines.filter((line) => !ADDRESS.test(line.join("")));
  if (plain.length) lines = plain;
  if (!lines.length) lines = [whole];

  const start = escapeFragment(termOf(lines[0]));
  const end = escapeFragment(termOf(lines[lines.length - 1], true));
  const short = lines.length === 1 && widthOf(lines[0]) <= TERM_WIDTH;
  const terms = [short || start === end ? start : `${start},${end}`];
  // The end of a sentence is the safer one: a heading runs into its beginning.
  const byWidth = [...lines].sort((a, b) => widthOf(b) - widthOf(a));
  const spare = [
    ...byWidth.filter(endsSentence).map((line) => termOf(line, true)),
    ...byWidth.filter((line) => !endsSentence(line)).map((line) => termOf(line)),
  ];
  let length = terms[0].length;
  for (const term of spare.map(escapeFragment)) {
    if (terms.length > SPARE_TERMS) break;
    if (terms.includes(term) || length + term.length > MAX_FRAGMENT) continue;
    terms.push(term);
    length += term.length;
  }
  return `:~:text=${terms.join("&text=")}`;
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
