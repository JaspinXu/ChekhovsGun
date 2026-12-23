/**
 * Retrieval constants, kept in step with `RetrievalConfig` in
 * `chekhovsgun/config.py`.
 *
 * These were tuned against a golden set; the comments explaining *why* each
 * value is what it is live in the Python file. Do not drift them casually — the
 * local and remote engines are compared against each other at the result level,
 * and divergent cutoffs make that comparison meaningless.
 */
export const RETRIEVAL_DEFAULTS = Object.freeze({
  chunkChars: 420,
  chunkOverlapChars: 80,
  chunkMaxSeconds: 90.0,
  topKChunks: 40,
  topKItems: 5,
  denseWeight: 0.6,
  lexicalWeight: 0.4,
  rrfK: 60,
  /**
   * Minimum confidence for a result to be returned at all (hashing encoder).
   * Set on the relevance eval (eval/): at 0.33 every lexical trap (same words,
   * different subject) stays quiet; at 0.30 they start to pop.
   */
  minConfidence: 0.33,
  /**
   * The same floor when a neural encoder produced the vectors. Even after the
   * background lift it rates same-domain, different-subject pages closer than
   * the hashing encoder does: at 0.33 it popped on ~21% of quiet pages, at 0.40
   * on ~5%, for 3 points of hit rate.
   */
  minConfidenceNeural: 0.4,
  /** Secondary, relative cut against the best hit of this query. */
  minScoreRatio: 0.45,
  /**
   * How far above the floor a page's title alone must match a title-only save
   * (one scanned from a favourites folder) before that save may fire. The
   * like-with-like reading is easy to satisfy with template words, so it has
   * to be clearly confident, and the whole page must point to the same save.
   */
  titleMatchMargin: 0.08,
  /**
   * A page and a save in different languages share no words, so the floors
   * above can never be met. For those the encoder decides alone (see
   * `crossLanguageScan`): the best save's similarity plus its lead over the
   * second must reach this. The lead is what tells "this very question" from
   * "the same field".
   */
  crossLanguageFloor: 0.5,
  /** Saves each language needs before its mean says anything about the language. */
  crossLanguageMinItems: 8,
  /**
   * How far below the floor a save may sit and still be shown to the optional
   * LLM review (extension/engine/review.js). Python does not run the review;
   * the number lives here so both sides agree on the config's shape.
   */
  llmReviewSlack: 0.12,
  /** How many passages one saved item may contribute to the candidate list. */
  maxChunksPerItem: 4,
  excludeDigested: true,
  excludeSameVideo: true,
  /**
   * The card stays silent until the library holds at least this many items.
   * Confidence leans on IDF, and IDF means nothing over a handful of documents:
   * in a three-item library every word looks rare. Explicit search is never
   * gated by this — only the unprompted popup is.
   */
  minLibraryItems: 15,
});

export function withDefaults(overrides) {
  return { ...RETRIEVAL_DEFAULTS, ...(overrides || {}) };
}
