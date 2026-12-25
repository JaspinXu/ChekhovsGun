/**
 * Where in a saved video this page's subject comes up.
 *
 * A card can open a video at the second that matters once something says what
 * is said when: Bilibili's subtitles, or the chapters a description lists
 * ("1:23 What a key is"). The library holds neither (enrich.js says why), so
 * when a card is up the background looks at just the videos on it.
 *
 * Better no second than a wrong one: with too little to go on there is none,
 * and the button stays 打开. Not part of `core/`: the Python backend indexes
 * subtitles and finds its moments in retrieval.
 */

import { contextAsQuery } from "../core/retrieve.js";
import { cpLength, tokenize } from "../core/text.js";

const CLOCK = "(?:\\d{1,2}[:：])?\\d{1,2}[:：][0-5]\\d";
// "0:00 Intro", "⌨️ (0:00:00) Intro", "【00:15】开场", "2. 03:10-04:00 正文"
const TIME_FIRST = new RegExp(`^[^\\p{L}\\d]*(?:\\d{1,2}[.、)]\\s*[^\\p{L}\\d]*)?(${CLOCK})[^\\p{L}\\d]*(?:[至到]?[^\\p{L}\\d]*${CLOCK}[^\\p{L}\\d]*)?(.+)$`, "u");
// "Intro 0:00", "开场（00:15）"
const TIME_LAST = new RegExp(`^(.*\\p{L}.*?)[^\\p{L}\\d]+(${CLOCK})[^\\p{L}\\d]*$`, "u");

const seconds = (clock) => clock.split(/[:：]/).reduce((sum, part) => sum * 60 + Number(part), 0);

/**
 * The chapters a description lists, as segments; [] when it lists none. At
 * least three, in order, from the start of the video: what YouTube asks of a
 * list too, and what tells it from a day's timetable ("7:30 起床").
 */
export function chaptersOf(text) {
  const found = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const first = line.match(TIME_FIRST);
    const last = first ? null : line.match(TIME_LAST);
    const [clock, name] = first ? [first[1], first[2]] : last ? [last[2], last[1]] : [];
    if (!clock || !/\p{L}/u.test(name)) continue;
    const start = seconds(clock);
    if (found.length && start <= found.at(-1).start) return [];
    found.push({ text: name.trim(), start, end: 0 });
  }
  if (found.length < 3 || found[0].start > 30) return [];
  return found.map((chapter, i) => ({ ...chapter, end: found[i + 1]?.start || 0 }));
}

const RERANKED = 6;

const cosine = (a, b) => {
  let dot = 0, left = 0, right = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; left += a[i] * a[i]; right += b[i] * b[i]; }
  return dot / (Math.sqrt(left * right) || 1);
};

/**
 * The passage that says most about this page, as `{ start, text, terms }`, or
 * null. By the words they share, each counting for as much as it is rare in
 * this video (its subject is in every passage and points nowhere); with the
 * local model (`embed`), the closest in meaning of the best few by words.
 */
export async function momentFor(passages, context, embed = null) {
  const asked = new Set(tokenize(contextAsQuery(context)).filter((word) => cpLength(word) >= 2));
  if (!asked.size || passages.length < 3) return null;
  const said = passages.map((passage) => [...new Set(tokenize(passage.text))].filter((word) => asked.has(word)));
  const spread = new Map();
  for (const words of said) for (const word of words) spread.set(word, (spread.get(word) || 0) + 1);
  const ranked = passages
    .map((passage, i) => ({
      passage,
      terms: said[i],
      score: said[i].reduce((sum, word) => sum + Math.log((passages.length + 1) / (spread.get(word) + 0.5)), 0),
    }))
    .filter(({ passage, terms, score }) => score > 0 && passage.start > 0 && terms.length >= 2)
    .sort((a, b) => b.score - a.score || a.passage.start - b.passage.start)
    .slice(0, RERANKED);
  if (!ranked.length) return null;
  let best = ranked[0];
  if (embed && ranked.length > 1) {
    const [page, ...vectors] = await embed([contextAsQuery(context), ...ranked.map(({ passage }) => passage.text)]);
    const top = ranked[0].score;
    const value = (i) => cosine(page, vectors[i]) + 0.2 * (ranked[i].score / top);
    best = ranked[ranked.reduce((held, _, i) => (value(i) > value(held) ? i : held), 0)];
  }
  return { start: best.passage.start, text: best.passage.text, terms: best.terms };
}
