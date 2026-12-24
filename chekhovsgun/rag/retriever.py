"""Hybrid retrieval: dense vectors + BM25, fused, diversified, aggregated.

Design notes
------------
*Why hybrid.* The zero-config embedder is a hashed bag of n-grams; it captures
topical drift but misses exact terminology ("KV cache", "BV1xx4y1..."). BM25 is
the mirror image. Fusing them recovers most of what a real encoder would give
you, and keeps working when you *do* plug in a real encoder.

*Why RRF and not a weighted score sum.* Cosine similarity and BM25 live on
incomparable scales, and BM25's range shifts with corpus size. Reciprocal Rank
Fusion only looks at ranks, so it needs no calibration and cannot be destabilised
by one outlier score.

*Why a per-item cap instead of MMR.* A 40-minute lecture produces dozens of
near-identical chunks, and without a diversity step the candidate list is five
slices of one video. Maximal Marginal Relevance is the textbook answer, but it
is the wrong tool here: results are aggregated up to the *item*, so multiple
passages from one save are corroborating evidence, not redundancy — and MMR
actively deletes them, including (observed in practice) the single
best-matching passage, because it sits closest to an already-selected sibling.
Capping how many chunks each item may contribute achieves the same spread
across saves while keeping each save's strongest evidence intact.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from dataclasses import replace
from typing import Any

from ..config import RetrievalConfig
from ..models import Context, Hit, ItemHit
from ..sites import platform_of
from .embeddings import Embedder
from .store import Store
from .text import language_of, script_of, tokenize

log = logging.getLogger(__name__)

# Chunk kinds carry different amounts of signal: a title match is a strong
# topical hint, a description match is weaker (descriptions are full of
# boilerplate). Kept deliberately mild — rank-fusion scores are tightly packed,
# so a larger spread here would let a weak title match outrank a passage that
# was the top result of *both* retrievers.
_KIND_WEIGHT = {"title": 1.06, "transcript": 1.0, "comment": 0.95, "description": 0.92}


def _rrf(ranked_ids: list[str], k: int) -> dict[str, float]:
    return {cid: 1.0 / (k + rank + 1) for rank, cid in enumerate(ranked_ids)}



def _partition_by_script(weights: dict[str, float]) -> dict[str, dict[str, float]]:
    buckets: dict[str, dict[str, float]] = {"cjk": {}, "latin": {}, "mixed": {}}
    for token, weight in weights.items():
        bucket = "cjk" if any(ord(ch) > 0x2E80 for ch in token) else "latin"
        buckets[bucket][token] = weight
    buckets["mixed"] = dict(weights)
    return buckets


def _coverage(
    buckets: dict[str, dict[str, float]], text: str, chunk_tokens: frozenset[str]
) -> float:
    """IDF-weighted recall of the query's vocabulary inside this passage.

    Two corrections make this number mean what it should:

    *Unknown words are ignored.* ``buckets`` already excludes tokens the library
    has never seen, so "how I made my React app faster" is judged on ``react``
    alone rather than being diluted by four words no saved item could contain.

    *Scripts are scored separately.* A Chinese query term cannot appear in an
    English transcript no matter how relevant that transcript is, so an English
    passage is scored only against the query's latin terms (and vice versa).
    Without this, every cross-language match looks irrelevant — and a library of
    Chinese and English saves is exactly the case this project is built for.
    """
    weights = buckets.get(script_of(text)) or buckets["mixed"]
    if not weights:
        weights = buckets["mixed"]
    total = sum(weights.values())
    if total <= 0:
        return 0.0
    matched_tokens = [token for token in weights if token in chunk_tokens]
    if not matched_tokens:
        return 0.0
    ratio = min(1.0, sum(weights[token] for token in matched_tokens) / total)
    # A ratio computed from a single shared word is not evidence, however rare
    # that word looks in a small library — "红烧肉的做法" and a Redis talk both
    # contain 做法, and both would otherwise score a perfect 1.0. Saturating on
    # the *number* of distinct matched terms caps a lone match well below a
    # genuine multi-term overlap, and approaches 1.0 as the overlap grows.
    saturation = len(matched_tokens) / (len(matched_tokens) + 0.8)
    return ratio * saturation


def confidence_of(dense: float, coverage: float) -> float:
    """Blend semantic similarity with literal term coverage into one 0..1 gate.

    Either signal alone is exploitable: cosine similarity from a hashed embedder
    reads high for any two texts in the same register, and term coverage reads
    high when a long passage happens to contain the query's words scattered
    across unrelated sentences. Requiring both to be non-trivial is what stops
    "a monad is a design pattern" from surfacing under a query about chunking.
    """
    dense = max(0.0, min(1.0, dense))
    coverage = max(0.0, min(1.0, coverage))
    arithmetic = 0.45 * dense + 0.55 * coverage
    geometric = (dense * coverage) ** 0.5  # zero unless *both* signals fire
    return 0.55 * arithmetic + 0.45 * geometric


def confidence_neural(dense: float, coverage: float, word_weight: float) -> float:
    """The same gate when a neural encoder made the vectors.

    It already reads meaning, so similarity leads and shared words only add to
    it. The blend above asks for both, which silenced matches told in other
    words and let a bare title with two everyday words through. How much a
    shared word adds depends on who wrote the query: a page runs to hundreds of
    words and shares some with anything, a typed search is a few words someone
    chose.
    """
    dense = max(0.0, min(1.0, dense))
    coverage = max(0.0, min(1.0, coverage))
    return min(1.0, dense + word_weight * coverage)


def _order_of(hit: ItemHit, hashed: bool) -> float:
    """What ``_score_items`` sorts by. Mirrors ``orderOf``."""
    return hit.score * (0.2 + 0.8 * hit.confidence) if hashed else hit.confidence


def _merge_related(first: list[ItemHit], second: list[ItemHit], limit: int) -> list[ItemHit]:
    """The page's answer plus the one title-only save its title confirmed, in
    ``_score_items``' order (hashed vectors only). Mirrors ``mergeRelated``."""
    best: dict[str, ItemHit] = {}
    for hit in [*first, *second]:
        kept = best.get(hit.item.id)
        if kept is None or hit.confidence > kept.confidence:
            best[hit.item.id] = hit
    return sorted(best.values(), key=lambda hit: -_order_of(hit, hashed=True))[:limit]


class Retriever:
    """Turns a query (or a "what I'm watching now" context) into ranked saves."""

    def __init__(self, store: Store, embedder: Embedder, config: RetrievalConfig | None = None) -> None:
        self.store = store
        self.embedder = embedder
        self.config = config or RetrievalConfig()

    # ------------------------------------------------------------- chunk level
    def search_chunks(
        self,
        query: str,
        *,
        limit: int | None = None,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
        query_vector: Any = None,
    ) -> list[Hit]:
        cfg = self.config
        limit = limit or cfg.top_k_chunks
        query = (query or "").strip()
        if not query:
            return []

        # ``sources`` narrows both scans before the pool is cut: filtering only
        # afterwards let a big platform fill all 64 places and starve a small one.
        pool = max(limit * 4, 64)
        sources = sources or None
        vector = query_vector if query_vector is not None else self.embedder.embed_one(query)
        dense, background = self.store.dense_scan(
            vector, pool, sources, None if self.hashed() else cfg.cross_language_min_items
        )
        lexical = self.store.lexical_search(query, pool, sources)
        if not dense and not lexical:
            return []

        # Neural encoders are anisotropic: some put *every* pair of texts at
        # cosine ~0.8, and pairs in one language closer still, so raw similarity
        # says "same subject" about anything and the confidence gate stops
        # gating. Keeping only the lift above this query's mean similarity to
        # the saves in the passage's language makes one gate work for any
        # encoder; the hashing encoder's background is ~0.02 for the whole
        # library, so it barely moves.
        # The mean only stands for "unrelated" once the library is big enough
        # that most of it is about something else; in a handful of saves it is
        # mostly the match itself, so there the encoder's own value is used
        # (none for hashed vectors, and the extension's encoder needs none).
        if self.store.item_count() < cfg.min_library_items:
            background = {"": self.embedder.background}

        lexical_scores = dict(lexical)
        fused_dense = _rrf([cid for cid, _ in dense], cfg.rrf_k)
        fused_lexical = _rrf([cid for cid, _ in lexical], cfg.rrf_k)

        fused: dict[str, float] = defaultdict(float)
        for cid, score in fused_dense.items():
            fused[cid] += cfg.dense_weight * score
        for cid, score in fused_lexical.items():
            fused[cid] += cfg.lexical_weight * score

        candidate_ids = sorted(fused, key=lambda cid: -fused[cid])[: pool]
        chunks = self.store.get_chunks(candidate_ids)
        items = self.store.get_items({c.item_id for c in chunks.values()})

        def lift(cid: str, score: float) -> float:
            language = language_of(chunks[cid].text) if len(background) > 1 else ""
            base = background.get(language, background[""])
            return max(0.0, (score - base) / (1.0 - base)) if base > 0 else score

        dense_scores = {cid: lift(cid, score) for cid, score in dense if cid in chunks}

        # Apply filters and per-kind weighting before diversification, so MMR
        # ranks only things the caller can actually use.
        filtered: list[str] = []
        relevance: dict[str, float] = {}
        for cid in candidate_ids:
            chunk = chunks.get(cid)
            if chunk is None:
                continue
            item = items.get(chunk.item_id)
            if item is None:
                continue
            if exclude_items and item.id in exclude_items:
                continue
            if sources and platform_of(item.source, item.url) not in sources:
                continue
            filtered.append(cid)
            relevance[cid] = fused[cid] * _KIND_WEIGHT.get(chunk.kind, 1.0)

        if not filtered:
            return []

        # Spread the budget across saves: one long lecture must not consume the
        # whole candidate list, but each save keeps its strongest passages.
        per_item: dict[str, int] = defaultdict(int)
        selected: list[str] = []
        for cid in sorted(filtered, key=lambda cid: -relevance[cid]):
            item_id = chunks[cid].item_id
            if per_item[item_id] >= cfg.max_chunks_per_item:
                continue
            per_item[item_id] += 1
            selected.append(cid)
            if len(selected) >= limit:
                break

        hits = [
            Hit(
                chunk=chunks[cid],
                item=items[chunks[cid].item_id],
                score=relevance[cid],
                dense_score=dense_scores.get(cid, 0.0),
                lexical_score=lexical_scores.get(cid, 0.0),
            )
            for cid in selected
        ]
        hits.sort(key=lambda hit: -hit.score)
        return hits

    # -------------------------------------------------------------- item level
    def _score_items(
        self,
        query: str,
        *,
        limit: int | None = None,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
        query_vector: Any = None,
        typed: bool = False,
    ) -> list[ItemHit]:
        """Score and rank candidate items before applying confidence / score-ratio cuts.

        ``typed`` marks words someone put into the search box.
        """
        cfg = self.config
        hashed = self.hashed()
        word_weight = cfg.word_weight_typed if typed else cfg.word_weight

        def confidence_for(dense: float, coverage: float) -> float:
            if hashed:
                return confidence_of(dense, coverage)
            return confidence_neural(dense, coverage, word_weight)

        limit = limit or cfg.top_k_items
        hits = self.search_chunks(
            query,
            limit=max(cfg.top_k_chunks, limit * 6),
            exclude_items=exclude_items,
            sources=sources,
            query_vector=query_vector,
        )
        if not hits:
            return []

        grouped: dict[str, list[Hit]] = defaultdict(list)
        for hit in hits:
            grouped[hit.item.id].append(hit)
        for item_hits in grouped.values():
            item_hits.sort(key=lambda h: -h.score)

        query_buckets = _partition_by_script(
            self.store.idf_weights([t for t in tokenize(query) if len(t) >= 2])
        )
        # Only the passages that actually contribute to the score need tokens.
        token_sets = self.store.token_sets(
            [hit.chunk.id for group in grouped.values() for hit in group[:4]]
        )
        empty: frozenset[str] = frozenset()

        results: list[ItemHit] = []
        for item_hits in grouped.values():
            best = item_hits[0].score
            # Extra matching passages are corroborating evidence, but with
            # sharply diminishing returns — one strong match beats five weak ones.
            support = sum(h.score for h in item_hits[1:4]) * 0.25
            candidates = [
                confidence_for(
                    h.dense_score,
                    _coverage(query_buckets, h.chunk.text, token_sets.get(h.chunk.id, empty)),
                )
                for h in item_hits[:4]
            ]
            # A page's context is a title plus a few hundred characters, and a
            # passage is ~420 characters, so one passage can only ever echo
            # part of it. The item's best few passages together are the fairer
            # test of "same subject"; single passages still count on their own.
            if len(item_hits) > 1:
                top = item_hits[:3]
                union = frozenset().union(*(token_sets.get(h.chunk.id, empty) for h in top))
                candidates.append(
                    confidence_for(
                        max(h.dense_score for h in top),
                        _coverage(query_buckets, top[0].chunk.text, union),
                    )
                )
            confidence = max(candidates)
            results.append(
                ItemHit(
                    item=item_hits[0].item,
                    score=best + support,
                    chunks=[h.chunk for h in item_hits[:3]],
                    timestamps=[h.chunk.start for h in item_hits[:3] if h.chunk.kind == "transcript"],
                    confidence=confidence,
                )
            )

        # Final ordering is driven by confidence, with the fusion score as a
        # tie-breaker rather than the primary signal. Rank fusion over-rewards a
        # long passage that merely shares common bigrams with the query;
        # confidence is the calibrated "is this the same subject" number, and
        # measuring both on the golden set put the right answer first in every
        # case only once confidence carried ~80% of the weight. With a neural
        # encoder the rank adds nothing: confidence alone decides.
        results.sort(key=lambda r: -_order_of(r, hashed))
        return results

    def _select_items(
        self,
        results: list[ItemHit],
        *,
        limit: int | None = None,
        floor: float | None = None,
    ) -> list[ItemHit]:
        """Apply confidence and relative-score cuts without mutating ``results``."""
        if not results:
            return []
        cfg = self.config
        cap = limit or cfg.top_k_items
        # Two cuts, doing two different jobs. ``confidence`` is absolute and
        # corpus-independent: it answers "is this the same subject at all?".
        # ``min_score_ratio`` is relative: once a query has one excellent match,
        # it suppresses the long tail that merely ranked next.
        cut = self.confidence_floor() if floor is None else floor
        top = results[0].score or 1.0
        return [
            replace(result, score=round(min(1.0, result.score / top), 5))
            for result in results
            if result.confidence >= cut and (result.score / top) >= cfg.min_score_ratio
        ][:cap]

    def search_items(
        self,
        query: str,
        *,
        limit: int | None = None,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
        min_score: float | None = None,
    ) -> list[ItemHit]:
        """What the search box asks: chunk hits, up to the item the user actually saved."""
        cap = limit or self.config.top_k_items
        scored = self._score_items(
            query, limit=cap, exclude_items=exclude_items, sources=sources, typed=True
        )
        if not scored:
            return []
        floor = self.confidence_floor() if min_score is None else min_score
        return self._select_items(scored, limit=cap, floor=floor)

    def confidence_floor(self) -> float:
        """The two encoders' confidences are different sums, so each has its own floor."""
        return self.config.min_confidence if self.hashed() else self.config.min_confidence_neural

    def hashed(self) -> bool:
        """True when the vectors come from the hashing encoder."""
        return self.embedder.signature.startswith("local-hash")

    # ------------------------------------------------------------ live context
    def relate(
        self,
        context: Context,
        *,
        limit: int | None = None,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
    ) -> list[ItemHit]:
        """The core "your bookmark is about to fire" query.

        ``sources`` keeps it to saves from those platforms; the card passes
        the page's own.
        """
        query = (context.as_query() or "").strip()
        query_vector = self.embedder.embed_one(query) if query else None
        hits = self._relate_by_words(
            context,
            limit=limit,
            exclude_items=exclude_items,
            sources=sources,
            query_vector=query_vector,
        )
        # Only a page with nothing to show in its own words looks further, so
        # this can add a card but never change one.
        return hits or self._relate_across_languages(
            context,
            exclude_items=exclude_items,
            sources=sources,
            query_vector=query_vector,
        )

    def _relate_across_languages(
        self,
        context: Context,
        *,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
        query_vector: Any = None,
    ) -> list[ItemHit]:
        """The one save in the other language that answers this very page, or none.

        The lead over the runner-up is taken across the whole library, before
        ``sources``: a save that wins only because its platform has few others
        has not shown that it is the right one. Mirrors ``_relateAcrossLanguages``.
        """
        cfg = self.config
        if self.hashed():
            return []  # hashed vectors share nothing across scripts
        query = context.as_query()
        language = language_of(query)
        if not language:
            return []
        exclude: set[str] = set(exclude_items or ())
        if cfg.exclude_same_video and context.source and context.source_id:
            exclude.add(f"{context.source}:{context.source_id}")
        vector = query_vector if query_vector is not None else self.embedder.embed_one(query)
        ranked = [
            row
            for row in self.store.cross_language_scan(
                vector, language, cfg.cross_language_min_items
            )
            if row[0] not in exclude
        ]
        if len(ranked) < 2:
            return []
        (item_id, chunk_ids, best), (_, _, second) = ranked[:2]
        confidence = min(1.0, best + (best - second))
        # A bare title says less about its save, so it has to match more clearly.
        margin = cfg.title_match_margin if self.store.title_only_items([item_id]) else 0.0
        if confidence < cfg.cross_language_floor + margin:
            return []
        item = self.store.get_item(item_id)
        if item is None or (sources and platform_of(item.source, item.url) not in sources):
            return []
        by_id = self.store.get_chunks(chunk_ids[:3])
        chunks = [by_id[cid] for cid in chunk_ids[:3] if cid in by_id]
        return [
            ItemHit(
                item=item,
                score=1.0,
                chunks=chunks,
                timestamps=[c.start for c in chunks if c.kind == "transcript"],
                confidence=confidence,
            )
        ]

    def _relate_by_words(
        self,
        context: Context,
        *,
        limit: int | None = None,
        exclude_items: set[str] | None = None,
        sources: set[str] | None = None,
        query_vector: Any = None,
    ) -> list[ItemHit]:
        cap = limit or self.config.top_k_items
        exclude: set[str] = set(exclude_items or ())
        if self.config.exclude_same_video and context.source and context.source_id:
            exclude.add(f"{context.source}:{context.source_id}")
        query = context.as_query()
        scored = self._score_items(
            query,
            limit=cap,
            exclude_items=exclude,
            sources=sources,
            query_vector=query_vector,
        )
        hits = self._select_items(scored, limit=cap)
        # A save scanned from a favourites folder is a title alone. Against a
        # video page's uploader, dozen tags and plug for likes, a twenty-character
        # title cannot cover enough of the query, so even the save the page
        # ranks first stays under the floor. Read that one save like with like,
        # the page's title against its title, and let it through only when that
        # reading is clearly confident: two readings agreeing on one save is the
        # evidence a bare title cannot give on its own. Saves with a transcript
        # or body keep the full query, whose description is what tells a
        # lexical trap from the real subject. Hashed vectors only: a neural
        # encoder matches a bare title to a whole page by meaning, and the
        # second reading only added false popups there.
        title = context.title_query() if self.hashed() else ""
        if not title or title == query:
            return hits
        if not scored:
            return hits
        lead_id = scored[0].item.id
        if not self.store.title_only_items([lead_id]):
            return hits
        if any(hit.item.id == lead_id for hit in hits):
            return hits
        floor = self.confidence_floor() + self.config.title_match_margin
        title_scored = self._score_items(
            title, limit=cap, exclude_items=exclude, sources=sources
        )
        echo = next(
            (hit for hit in self._select_items(title_scored, limit=cap)
             if hit.item.id == lead_id and hit.confidence >= floor),
            None,
        )
        if echo is None:
            return hits
        return _merge_related(hits, [echo], cap)
