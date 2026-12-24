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

from .adapters.base import PLACEHOLDER_FIELDS, AuthExpired, ContentUnavailable, SourceAdapter
from .config import Config
from .models import Chunk, Comment, SavedItem, Segment
from .rag.chunker import chunk_item
from .rag.embeddings import Embedder
from .rag.store import Store
from .transcribe import TranscriptionUnavailable, WhisperTranscriber

log = logging.getLogger(__name__)

ProgressFn = Callable[[str, dict], None]

#: Marks an item whose transcript fetch failed for a passing reason, so the
#: early skip below lets the next sync try again instead of treating it as done.
RETRY_SOURCE = "retry"
#: Whisper ran on this item and heard nothing; not worth retrying.
WHISPER_NONE = "whisper-none"
#: Cap on re-fetches per run: each is a rate-limited request.
MAX_RETRIES_PER_RUN = 50
#: Syncs a transcript is retried before it counts as permanently unavailable
#: (age-restricted, login-only): otherwise it would hold a retry slot forever.
MAX_ATTEMPTS_PER_ITEM = 5

#: Chunk kinds that carry an item's main text: a video's transcript, a post's body.
_BODY_KINDS = ("transcript", "body")


class Superseded(Exception):
    """The item changed while its content was being fetched, so nothing was written."""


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
    #: The login or key was refused: the user has to re-enter it.
    needs_login: bool = False
    #: Items still missing text because a fetch failed this time (rate limit,
    #: expired cookie), not because none exists; the next sync tries them again.
    retry_pending: int = 0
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
            "needs_login": self.needs_login,
            "retry_pending": self.retry_pending,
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
        self.needs_login = self.needs_login or other.needs_login
        self.retry_pending += other.retry_pending
        return self


def summarize_reports(reports: Sequence[IngestReport]) -> str:
    """One Chinese line for the tray and notifications: what a sync did or why not."""
    if not reports:
        return "没有可同步的来源：还没填 B 站或 YouTube 账号"
    parts = []
    for r in reports:
        if r.needs_login:
            hint = next((e for e in r.errors if "登录" in e or "失效" in e), "")
            parts.append(hint or f"{r.source} 登录已失效，请重新填写")
        elif r.failed and not (r.added or r.updated):
            parts.append(f"{r.source} 同步失败：{r.errors[0] if r.errors else '未知原因'}")
    if parts:
        return "同步失败：" + "；".join(parts)
    added = sum(r.added for r in reports)
    updated = sum(r.updated for r in reports)
    text = f"上次同步：新增 {added} · 更新 {updated}"
    failed = sum(r.failed for r in reports)
    if failed:
        text += f" · 失败 {failed}"
    pending = sum(r.retry_pending for r in reports)
    if pending:
        text += f" · {pending} 条正文下次重试"
    return text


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


def _on_one_line(chunks: Sequence[Chunk]) -> list[str]:
    """What is embedded: a passage's lines matter to the link, not to its meaning."""
    return [chunk.text.replace("\n", " ") for chunk in chunks]


def _with_kept(item: SavedItem, fresh: list[Chunk], kept: Sequence[Chunk]) -> list[Chunk]:
    """``fresh`` with ``kept`` standing in for the part this run had nothing for.

    Laid out the way :func:`chunk_item` lays out an item (title, description,
    body, comments) and renumbered, since a chunk's id hashes its ordinal. A
    post with a body drops its description there, so it does here too.
    """

    def part(chunks: Sequence[Chunk], kinds: tuple[str, ...]) -> list[Chunk]:
        return [chunk for chunk in chunks if chunk.kind in kinds]

    body = part(fresh, _BODY_KINDS) or part(kept, _BODY_KINDS)
    comments = part(fresh, ("comment",)) or part(kept, ("comment",))
    head = part(fresh, ("title",) if item.is_post and body else ("title", "description"))
    return [
        Chunk(item_id=item.id, ordinal=ordinal, text=chunk.text, start=chunk.start,
              end=chunk.end, kind=chunk.kind)
        for ordinal, chunk in enumerate([*head, *body, *comments])
    ]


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
        kept: Sequence[Chunk] = (),
        still_wanted: Callable[[], bool] | None = None,
    ) -> int:
        """Chunk, embed and persist a single item. Returns the chunk count.

        ``kept`` are chunks already in the index that go back in unchanged
        where this run brought nothing to replace them. ``still_wanted`` is
        asked under the store lock just before the write; if it says no,
        :class:`Superseded` is raised and nothing is written. It lets a caller
        that fetched slowly refuse to overwrite whatever changed meanwhile.
        """
        segment_list = list(segments or [])
        chunks = chunk_item(item, segment_list, self.config.retrieval, list(comments or []))
        if kept:
            chunks = _with_kept(item, chunks, kept)
        if not chunks:
            return 0
        vectors = self.embedder.embed(_on_one_line(chunks))
        has_body = bool(segment_list) or any(chunk.kind in _BODY_KINDS for chunk in kept)
        default_source = "capture" if item.is_post else "captions"
        with self.store.lock:
            if still_wanted is not None and not still_wanted():
                raise Superseded(item.id)
            self.store.upsert_item(
                item,
                content_hash=content_hash(item, segment_list),
                has_transcript=has_body,
                transcript_source=transcript_source or (default_source if has_body else "none"),
            )
            self.store.replace_chunks(item.id, chunks, vectors)
        return len(chunks)

    def reindex_all(self, progress: ProgressFn | None = None) -> int:
        """Re-embed every stored chunk — needed after switching embedding backend."""
        total = 0
        # Collect all ids up front so concurrent inserts/deletes cannot shift OFFSET pages.
        for item_id in self.store.all_item_ids():
            chunks = self.store.item_chunks(item_id)
            if not chunks:
                continue
            vectors = self.embedder.embed(_on_one_line(chunks))
            # Only the vectors: the item may have been re-saved with a fuller text
            # while the model was working, and that text must stay.
            total += self.store.set_vectors(chunks, vectors)
            if progress:
                item = self.store.get_item(item_id)
                progress("reindex", {"item": item.title if item else item_id, "chunks": len(chunks)})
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
        keep_existing: bool = False,
        still_wanted: Callable[[], bool] | None = None,
    ) -> ItemOutcome:
        """Take in one item whose content is already in hand.

        This is the entire definition of "absorb a save": decide whether
        anything changed, then chunk, embed and store. :meth:`run` fetches an
        adapter's content and calls this; the browser capture endpoint already
        has the content and calls it directly. Neither path reimplements the
        other, which is what keeps a captured Zhihu answer and a synced
        Bilibili video identical everywhere downstream.

        ``keep_existing`` keeps the transcript and comments already indexed
        when this call brings none (see :meth:`_kept_chunks`). ``still_wanted``
        makes the write conditional (see :meth:`Indexer.index_item`); a write
        it refuses comes back as ``skipped``.
        """
        segment_list = list(segments or [])
        comment_list = list(comments or [])
        existing = known_hash if known_hash is not None else self.store.item_hash(item.id)
        if existing and not force and existing == content_hash(item, segment_list):
            return ItemOutcome("skipped")
        kept: list[Chunk] = []
        if keep_existing and existing:
            kept, transcript_source = self._kept_chunks(
                item.id, segment_list, comment_list, transcript_source
            )
        try:
            count = self.indexer.index_item(
                item, segment_list, comment_list, transcript_source=transcript_source,
                kept=kept, still_wanted=still_wanted,
            )
        except Superseded:
            return ItemOutcome("skipped")
        except Exception as exc:
            log.exception("failed to index %s", item.id)
            return ItemOutcome("failed", error=f"{item.id}: {exc}")
        return ItemOutcome("updated" if existing else "added", chunks=count)

    def _kept_chunks(
        self,
        item_id: str,
        segments: list[Segment],
        comments: list[Comment],
        transcript_source: str,
    ) -> tuple[list[Chunk], str]:
        """The stored chunks a sync keeps because it came back without their kind.

        A sync re-indexes an item whenever its metadata changed, and the fetch
        that run can come back empty for reasons that have nothing to do with
        the item: a Bilibili 412, a YouTube IP block, a spent Whisper budget,
        ``--no-transcripts`` / ``--no-comments``. Re-indexing without them
        would not just lose them until next time: the content hash leaves the
        transcript out, so every later sync would see an unchanged item and
        skip it for good. Capture follows the same rule (``_is_thinner`` in
        engine.py): never trade content the library holds for nothing.

        Returns the chunks to keep and the transcript_source to store.
        """
        if segments and comments:
            return [], transcript_source
        stored = self.store.get_item(item_id)
        if stored is None:
            return [], transcript_source
        chunks = self.store.item_chunks(item_id)
        kept: list[Chunk] = []
        if not segments:
            body = [chunk for chunk in chunks if chunk.kind in _BODY_KINDS]
            if body:
                kept.extend(body)
                transcript_source = stored.transcript_source
            elif stored.transcript_source == Store.AWAITING_BODY:
                # A captured link still waiting for its page stays queued;
                # "none" would mean "unreadable, never retry".
                transcript_source = Store.AWAITING_BODY
        if not comments:
            kept.extend(chunk for chunk in chunks if chunk.kind == "comment")
        return kept, transcript_source

    def _keep_stored_values(self, item: SavedItem, fields: Sequence[str]) -> None:
        """Put back stored values for the fields the source did not supply.

        A plain list of links has no titles, authors or folders, so the import
        leaves them blank or uses the url and the file name. For a link already
        in the library those would overwrite what a capture or sync stored.
        """
        stored = self.store.get_item(item.id)
        if stored is None:
            return
        for name in fields:
            value = getattr(stored, name, None)
            if value:
                setattr(item, name, value)

    @staticmethod
    def _listing_failed(report: IngestReport, adapter: SourceAdapter, exc: Exception) -> None:
        report.failed += 1
        report.errors.append(f"读取收藏列表失败：{exc}")
        if isinstance(exc, AuthExpired):
            report.needs_login = True
        log.warning("listing saved items failed for %s: %s", adapter.name, exc)


    def _settle_retry(self, item_id: str, transcript_source: str) -> bool:
        """Store how a transcript retry ended; True while it should be tried again."""
        if transcript_source != RETRY_SOURCE:
            # Permanently absent ("") or Whisper heard nothing: final.
            self.store.set_transcript_source(item_id, transcript_source)
            self.store.set_meta(f"retry_attempts:{item_id}", "")
            return False
        key = f"retry_attempts:{item_id}"
        attempts = int(self.store.get_meta(key, "0") or 0) + 1
        if attempts >= MAX_ATTEMPTS_PER_ITEM:
            self.store.set_transcript_source(item_id, "")
            self.store.set_meta(key, "")
            return False
        self.store.set_meta(key, str(attempts))
        return True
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
        adapter.problems = []
        adapter.auth_problem = False
        retries_left = MAX_RETRIES_PER_RUN
        known = self.store.item_hashes(adapter.name)
        want_comments = self.config.comments.enabled if fetch_comments is None else fetch_comments
        whisper_notes: set[str] = set()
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
                placeholders = item.extra.pop(PLACEHOLDER_FIELDS, ())
                if placeholders:
                    # Not gated on ``known``: an import names the real site
                    # (zhihu, bilibili…), so its items are not under its own name.
                    self._keep_stored_values(item, placeholders)
                # This early check exists purely to avoid the transcript fetch
                # below, which is the slow, rate-limited, ban-prone part. A post
                # has no such fetch — its body travels with it — so the real
                # decision is left to ingest_one, which hashes the body too.
                retrying = False
                if (
                    not item.is_post
                    and existing
                    and existing == content_hash(item)
                    and not force
                ):
                    # A transcript that failed to arrive for a passing reason
                    # (or Whisper installed since) is not "unchanged".
                    stored = self.store.get_item(item.id) if fetch_transcripts else None
                    source = stored.transcript_source if stored else "x"
                    if source == RETRY_SOURCE or (want_whisper and source in ("", "none")):
                        if retries_left <= 0:
                            report.skipped += 1
                            if source == RETRY_SOURCE:
                                report.retry_pending += 1
                            continue
                        retries_left -= 1
                        retrying = True
                    else:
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
                        # still indexes from its title and description. Only a
                        # permanent absence is final; anything else is retried.
                        log.debug("transcript unavailable for %s: %s", item.id, exc)
                        if not isinstance(exc, ContentUnavailable):
                            transcript_source = RETRY_SOURCE
                        if isinstance(exc, AuthExpired):
                            report.needs_login = True
                        emit("no_transcript", {"title": item.title, "reason": str(exc)})

                if not segments and want_whisper:
                    emit("transcribing", {"title": item.title})
                    try:
                        segments = self.transcriber.transcribe(item)
                        if segments:
                            transcript_source = "whisper"
                            report.transcribed += 1
                        elif transcript_source != RETRY_SOURCE:
                            # Remember Whisper already looked, or every sync
                            # would re-download the same silent videos.
                            transcript_source = WHISPER_NONE
                    except TranscriptionUnavailable as exc:
                        log.debug("whisper skipped %s: %s", item.id, exc)
                        whisper_notes.add(str(exc))
                    except Exception as exc:
                        log.warning("whisper failed for %s: %s", item.id, exc)

                if segments and transcript_source == RETRY_SOURCE:
                    transcript_source = "captions"
                comments: list[Comment] = []
                if want_comments:
                    try:
                        comments = list(adapter.fetch_comments(item))
                    except Exception as exc:
                        log.debug("comments unavailable for %s: %s", item.id, exc)
                        if isinstance(exc, AuthExpired):
                            report.needs_login = True

                if retrying and not segments and not comments:
                    # Nothing new to index; only the retry state moves on.
                    if self._settle_retry(item.id, transcript_source):
                        report.retry_pending += 1
                    report.skipped += 1
                    continue

                outcome = self.ingest_one(
                    item,
                    segments,
                    comments,
                    transcript_source=transcript_source,
                    force=force or (retrying and bool(segments)),
                    known_hash=existing,
                    keep_existing=True,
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
                if retrying and not segments:
                    # ingest_one skips an unchanged item without writing, so the
                    # outcome of this retry has to be stored here.
                    if self._settle_retry(item.id, transcript_source):
                        report.retry_pending += 1
                elif transcript_source == RETRY_SOURCE and not segments:
                    report.retry_pending += 1
                if retrying and segments:
                    self.store.set_meta(f"retry_attempts:{item.id}", "")
                setattr(report, outcome.state, getattr(report, outcome.state) + 1)
            except Exception as exc:
                report.failed += 1
                report.errors.append(f"{item.id}: {exc}")
                log.exception("failed to index %s", item.id)

            if limit and (report.added + report.updated + report.skipped) >= limit:
                break

        if transcribe and whisper_notes:
            # Asked for explicitly, so say why nothing was transcribed.
            report.errors.append(
                "转写（Whisper）没有运行：" + (self.transcriber.setup_hint() or "；".join(sorted(whisper_notes)))
            )
        report.errors.extend(adapter.problems)
        if adapter.auth_problem:
            report.needs_login = True
        if report.needs_login:
            report.errors.insert(0, adapter.relogin_hint())
        report.finished_at = time.time()
        self.store.log_event("ingest", source=adapter.name, payload=report.to_dict())
        return report
