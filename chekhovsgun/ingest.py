"""The ingest pipeline: adapter → transcript → chunks → vectors → index.

Ingest is *incremental*. Each item gets a content hash over the fields that
would change its chunks; unchanged items skip transcript fetching and embedding
entirely. That matters because transcript fetching is the slow, rate-limited,
ban-prone part of the whole system, and a nightly re-sync of a 2 000-item
library should touch only what actually changed.
"""

from __future__ import annotations

import hashlib
import logging
import time
from dataclasses import dataclass, field
from typing import Callable, Iterator, Sequence

from .adapters.base import SourceAdapter
from .config import Config
from .models import Comment, SavedItem, Segment
from .rag.chunker import chunk_item
from .rag.embeddings import Embedder
from .rag.store import Store
from .transcribe import TranscriptionUnavailable, WhisperTranscriber

log = logging.getLogger(__name__)

ProgressFn = Callable[[str, dict], None]


@dataclass
class IngestReport:
    source: str = ""
    seen: int = 0
    added: int = 0
    updated: int = 0
    skipped: int = 0
    failed: int = 0
    with_transcript: int = 0
    transcribed: int = 0
    with_comments: int = 0
    chunks: int = 0
    errors: list[str] = field(default_factory=list)
    started_at: float = field(default_factory=time.time)
    finished_at: float = 0.0

    @property
    def duration(self) -> float:
        return (self.finished_at or time.time()) - self.started_at

    def to_dict(self) -> dict:
        return {
            "source": self.source,
            "seen": self.seen,
            "added": self.added,
            "updated": self.updated,
            "skipped": self.skipped,
            "failed": self.failed,
            "with_transcript": self.with_transcript,
            "transcribed": self.transcribed,
            "with_comments": self.with_comments,
            "chunks": self.chunks,
            "errors": self.errors[:20],
            "duration": round(self.duration, 2),
        }

    def merge(self, other: IngestReport) -> IngestReport:
        self.seen += other.seen
        self.added += other.added
        self.updated += other.updated
        self.skipped += other.skipped
        self.failed += other.failed
        self.with_transcript += other.with_transcript
        self.transcribed += other.transcribed
        self.with_comments += other.with_comments
        self.chunks += other.chunks
        self.errors.extend(other.errors)
        return self


def content_hash(item: SavedItem, segments: Sequence[Segment] | None = None) -> str:
    """Hash of everything that would change the item's chunks.

    Body text is included for a post but not for a video, and the asymmetry is
    forced by where the text comes from. A video's transcript is fetched *after*
    this hash is compared — skipping that fetch is the entire point of comparing
    it — so folding the transcript in would mean downloading every transcript on
    every sync to discover there was nothing to do. A post's body, by contrast,
    arrives in the same payload as its title, so hashing it costs nothing and is
    what makes re-capturing an edited answer actually update the index.
    """
    parts = [
        item.title,
        item.author,
        item.description[:4000],
        item.folder,
        ",".join(item.tags),
        str(int(item.duration)),
    ]
    if item.is_post and segments:
        body = "".join(segment.text for segment in segments)
        parts.append(hashlib.sha1(body.encode("utf-8")).hexdigest())
    return hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:24]


@dataclass(slots=True)
class ItemOutcome:
    """What happened to one item. ``state`` names an :class:`IngestReport` counter."""

    state: str  # added | updated | skipped | failed
    chunks: int = 0
    error: str = ""


def _legacy_openai_label(previous: str, embedder: Embedder) -> bool:
    """``openai:<model>:<n>`` from before the size was ever sent to the API."""
    signature = embedder.signature
    if not signature.startswith("openai:") or getattr(embedder, "requested_dimensions", 0):
        return False
    return previous.startswith(signature + ":") and previous[len(signature) + 1 :].isdigit()


class Indexer:
    """Embeds and stores items. Usable standalone for imports without an adapter."""

    def __init__(self, config: Config, store: Store, embedder: Embedder) -> None:
        self.config = config
        self.store = store
        self.embedder = embedder
        signature = embedder.signature
        previous = store.get_meta("embedding_signature")
        if _legacy_openai_label(previous, embedder):
            # Before 0.3 the OpenAI signature carried a configured size that
            # was never sent to the API, so the vectors on disk are the
            # model's native size: the very space this embedder produces.
            # Relabel them rather than ask for a paid re-embed of everything.
            store.set_meta("embedding_signature", signature)
            previous = signature
        if previous and previous != signature and store.has_vectors():
            # Keep the old signature: it describes the vectors actually on
            # disk. Overwriting it here (as this used to) made the mismatch
            # invisible while dense retrieval silently stopped matching.
            # ``status`` reports ``needs_reindex`` until a reindex runs.
            log.warning(
                "embedding backend changed (%s -> %s); existing vectors will not match. "
                "Run `chekhovsgun reindex` to rebuild.",
                previous,
                signature,
            )
        elif previous != signature:
            store.set_meta("embedding_signature", signature)

    def index_item(
        self,
        item: SavedItem,
        segments: Sequence[Segment] | None = None,
        comments: Sequence[Comment] | None = None,
        *,
        transcript_source: str = "",
    ) -> int:
        """Chunk, embed and persist a single item. Returns the chunk count."""
        segment_list = list(segments or [])
        chunks = chunk_item(item, segment_list, self.config.retrieval, list(comments or []))
        if not chunks:
            return 0
        vectors = self.embedder.embed([c.text for c in chunks])
        default_source = "capture" if item.is_post else "captions"
        self.store.upsert_item(
            item,
            content_hash=content_hash(item, segment_list),
            has_transcript=bool(segment_list),
            transcript_source=transcript_source or (default_source if segment_list else "none"),
        )
        self.store.replace_chunks(item.id, chunks, vectors)
        return len(chunks)

    def reindex_all(self, progress: ProgressFn | None = None) -> int:
        """Re-embed every stored chunk — needed after switching embedding backend."""
        total = 0
        offset = 0
        while True:
            items = self.store.list_items(limit=100, offset=offset)
            if not items:
                break
            offset += len(items)
            for item in items:
                chunks = self.store.item_chunks(item.id)
                if not chunks:
                    continue
                vectors = self.embedder.embed([c.text for c in chunks])
                self.store.replace_chunks(item.id, chunks, vectors)
                total += len(chunks)
                if progress:
                    progress("reindex", {"item": item.title, "chunks": len(chunks)})
        self.store.set_meta("embedding_signature", self.embedder.signature)
        return total


class IngestPipeline:
    def __init__(self, config: Config, store: Store, embedder: Embedder) -> None:
        self.config = config
        self.store = store
        self.indexer = Indexer(config, store, embedder)
        # The transcriber lives here rather than in an adapter: it works from
        # the item's URL alone, so every source gets the fallback for free.
        self.transcriber = WhisperTranscriber(config.whisper)

    def ingest_one(
        self,
        item: SavedItem,
        segments: Sequence[Segment] | None = None,
        comments: Sequence[Comment] | None = None,
        *,
        transcript_source: str = "",
        force: bool = False,
        known_hash: str | None = None,
    ) -> ItemOutcome:
        """Take in one item whose content is already in hand.

        This is the entire definition of "absorb a save": decide whether
        anything changed, then chunk, embed and store. :meth:`run` fetches an
        adapter's content and calls this; the browser capture endpoint already
        has the content and calls it directly. Neither path reimplements the
        other, which is what keeps a captured Zhihu answer and a synced
        Bilibili video identical everywhere downstream.
        """
        segment_list = list(segments or [])
        comment_list = list(comments or [])
        existing = known_hash if known_hash is not None else self.store.item_hash(item.id)
        if existing and not force and existing == content_hash(item, segment_list):
            return ItemOutcome("skipped")
        try:
            count = self.indexer.index_item(
                item, segment_list, comment_list, transcript_source=transcript_source
            )
        except Exception as exc:
            log.exception("failed to index %s", item.id)
            return ItemOutcome("failed", error=f"{item.id}: {exc}")
        return ItemOutcome("updated" if existing else "added", chunks=count)

    @staticmethod
    def _listing_failed(report: IngestReport, adapter: SourceAdapter, exc: Exception) -> None:
        report.failed += 1
        report.errors.append(f"list_saved failed: {exc}")
        log.warning("listing saved items failed for %s: %s", adapter.name, exc)

    def run(
        self,
        adapter: SourceAdapter,
        *,
        limit: int | None = None,
        force: bool = False,
        fetch_transcripts: bool = True,
        fetch_comments: bool | None = None,
        transcribe: bool | None = None,
        progress: ProgressFn | None = None,
    ) -> IngestReport:
        report = IngestReport(source=adapter.name)
        known = self.store.item_hashes(adapter.name)
        want_comments = self.config.comments.enabled if fetch_comments is None else fetch_comments
        want_whisper = (
            (self.config.whisper.enabled and self.transcriber.available)
            if transcribe is None
            else transcribe
        )
        if want_whisper:
            self.transcriber.start_run()

        def emit(stage: str, payload: dict) -> None:
            if progress:
                try:
                    progress(stage, payload)
                except Exception:  # pragma: no cover - progress must never break ingest
                    log.debug("progress callback failed", exc_info=True)

        # list_saved is a generator for every real adapter, so an AdapterError
        # (an expired cookie, a -352 risk-control page, one unreadable folder)
        # surfaces from ``next()`` partway through, not from the call. Pull
        # items one at a time so such an error lands in the report and the
        # items already indexed in this run still count.
        try:
            iterator: Iterator[SavedItem] = iter(adapter.list_saved(limit=limit))
        except Exception as exc:
            iterator = iter(())
            self._listing_failed(report, adapter, exc)

        while True:
            try:
                item = next(iterator)
            except StopIteration:
                break
            except Exception as exc:
                self._listing_failed(report, adapter, exc)
                break
            report.seen += 1
            emit("item", {"title": item.title, "seen": report.seen})
            try:
                existing = known.get(item.id)
                # This early check exists purely to avoid the transcript fetch
                # below, which is the slow, rate-limited, ban-prone part. A post
                # has no such fetch — its body travels with it — so the real
                # decision is left to ingest_one, which hashes the body too.
                if (
                    not item.is_post
                    and existing
                    and existing == content_hash(item)
                    and not force
                ):
                    report.skipped += 1
                    continue

                segments: list[Segment] = []
                transcript_source = ""
                if fetch_transcripts:
                    try:
                        segments = list(adapter.fetch_content(item))
                        transcript_source = "captions" if segments else ""
                    except Exception as exc:
                        # A missing transcript is normal, not a failure: the item
                        # still indexes from its title and description.
                        log.debug("transcript unavailable for %s: %s", item.id, exc)
                        emit("no_transcript", {"title": item.title, "reason": str(exc)})

                if not segments and want_whisper:
                    emit("transcribing", {"title": item.title})
                    try:
                        segments = self.transcriber.transcribe(item)
                        if segments:
                            transcript_source = "whisper"
                            report.transcribed += 1
                    except TranscriptionUnavailable as exc:
                        log.debug("whisper skipped %s: %s", item.id, exc)
                    except Exception as exc:
                        log.warning("whisper failed for %s: %s", item.id, exc)

                comments: list[Comment] = []
                if want_comments:
                    try:
                        comments = list(adapter.fetch_comments(item))
                    except Exception as exc:
                        log.debug("comments unavailable for %s: %s", item.id, exc)

                outcome = self.ingest_one(
                    item,
                    segments,
                    comments,
                    transcript_source=transcript_source,
                    force=force,
                    known_hash=existing,
                )
                if outcome.state == "failed":
                    report.failed += 1
                    report.errors.append(outcome.error)
                    continue
                report.chunks += outcome.chunks
                if outcome.state != "skipped":
                    if segments:
                        report.with_transcript += 1
                    if comments:
                        report.with_comments += 1
                setattr(report, outcome.state, getattr(report, outcome.state) + 1)
            except Exception as exc:
                report.failed += 1
                report.errors.append(f"{item.id}: {exc}")
                log.exception("failed to index %s", item.id)

            if limit and (report.added + report.updated + report.skipped) >= limit:
                break

        report.finished_at = time.time()
        self.store.log_event("ingest", source=adapter.name, payload=report.to_dict())
        return report
