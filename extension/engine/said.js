/**
 * Search what is said in the saved videos.
 *
 * Someone who types into the library remembers words: those the speaker used,
 * or close to them. So this looks for the words themselves, in the subtitles
 * kept beside the library (`said` in platform/idb.js), and answers with the
 * line they are on. Kept apart from the index on purpose: enrich.js says what
 * long subtitles do to the reminders, and a search nobody asked for is the
 * only thing that index decides.
 *
 * Read and dropped batch by batch: a few hundred videos are tens of megabytes
 * of text, more than the worker should hold for a search now and then.
 * Not part of `core/`: the Python backend indexes subtitles.
 */

import { cpLength, isCjk, normalize, tokenize } from "../core/text.js";

const MAX_UNITS = 24;
/** Of what was typed, weighed by how rare it is, this much in one passage is an answer. */
const SURE = 0.6;
/** And this much of it a guess, offered as one, when there is no answer: a question in one's own words. */
const GUESS = 0.18;
const GUESSES = 3;
/** Passages held per video while counting how rare each word is. */
const HELD = 12;
/** The link starts a breath before the words. */
const LEAD = 1;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Typed text as a pattern. Subtitles break a sentence wherever the speaker
 * paused, so between two Chinese characters there may be a gap; a Latin word
 * has to stand by itself (`ai` is not in `said`).
 */
function patternOf(text) {
  const chars = [...text];
  let source = "";
  chars.forEach((ch, i) => {
    if (/\s/.test(ch)) return;
    const before = chars[i - 1];
    if (i && (/\s/.test(before) || isCjk(ch) || isCjk(before))) source += "\\s*";
    source += escape(ch);
  });
  const word = /[a-z0-9]/i;
  return (word.test(chars[0]) ? "(?<![a-z0-9])" : "") + source + (word.test(chars.at(-1)) ? "(?![a-z0-9])" : "");
}

/** What to look for: each typed word whole, and the pieces it is made of. Null when there is nothing to go on. */
export function asked(query) {
  const typed = normalize(query);
  const words = typed.split(/[\s,，。.!！?？、;；:："“”'‘’()（）《》【】]+/).filter((word) => cpLength(word) >= 2 || isCjk(word));
  const units = [...new Set(tokenize(typed))].filter((token) => cpLength(token) >= 2).slice(0, MAX_UNITS);
  if (!words.length || !units.length) return null;
  return {
    words: words.map((word) => new RegExp(patternOf(word), "i")),
    // Which of the pieces belong to which word: words with a space between them are all meant.
    parts: words.map((word) => { const own = new Set(tokenize(word)); return units.reduce((mask, unit, i) => mask | (own.has(unit) ? 1 << i : 0), 0); })
      .filter(Boolean),
    units: units.map((unit) => new RegExp(patternOf(unit), "i")),
    terms: units,
  };
}

/** Which second of the video the character at `at` of a passage is said in. */
function secondAt(passage, at) {
  let start = passage.start || 0;
  for (const [offset, second] of passage.lines || []) {
    if (offset > at) break;
    start = second;
  }
  return start;
}

/**
 * The saves in which it is said, best first, as `{ id, passage, start, terms, whole, loose }`.
 * `batches` is an async iterable of arrays of kept rows (`IdbStore.said`).
 * `whole`: every typed word stands in that passage as it was typed. `loose`:
 * nothing answers, these few come closest.
 */
export async function searchSaid(query, batches, { limit = 30 } = {}) {
  const look = asked(query);
  if (!look) return [];
  const { words, parts, units, terms } = look;
  const seen = new Array(units.length).fill(0);
  const held = new Map();
  let passages = 0;
  for await (const rows of batches) {
    for (const row of rows) {
      for (const passage of row.passages || []) {
        if (passage.kind === "description") continue;
        passages += 1;
        let mask = 0;
        units.forEach((unit, i) => {
          if (!unit.test(passage.text)) return;
          mask |= 1 << i;
          seen[i] += 1;
        });
        if (!mask) continue;
        const whole = words.every((word) => word.test(passage.text));
        const kept = held.get(row.id) || held.set(row.id, new Map()).get(row.id);
        const key = `${mask}:${whole}`; // the first of its kind is enough: it is where the subject comes up
        if (!kept.has(key) && (whole || kept.size < HELD)) kept.set(key, { id: row.id, passage, mask, whole });
      }
    }
  }
  // A piece nobody says is as rare as can be, and counts against every passage.
  const rarity = seen.map((n) => Math.log((passages + 1) / (n + 0.5)));
  const total = rarity.reduce((sum, value) => sum + value, 0);
  const found = [];
  for (const kept of held.values()) {
    const ranked = [...kept.values()]
      .map((one) => ({ ...one, weight: rarity.reduce((sum, value, i) => sum + (one.mask & (1 << i) ? value : 0), 0) }))
      .sort((one, other) => other.whole - one.whole || other.weight - one.weight);
    const best = ranked[0];
    const loose = !best.whole && !(best.weight >= SURE * total && parts.every((part) => part & best.mask));
    if (!loose || best.weight >= GUESS * total) found.push({ ...best, loose });
  }
  found.sort((a, b) => b.whole - a.whole || b.weight - a.weight);
  const sure = found.filter((one) => !one.loose);
  return (sure.length ? sure.slice(0, limit) : found.slice(0, GUESSES))
    .map(({ id, passage, mask, whole, loose }) => {
      const places = (whole ? words : units.filter((_, i) => mask & (1 << i))).map((one) => passage.text.search(one)).filter((at) => at >= 0);
      const start = secondAt(passage, Math.min(...places));
      return { id, passage, start: Math.max(0, start - LEAD), whole, loose, terms: terms.filter((_, i) => mask & (1 << i)) };
    });
}
