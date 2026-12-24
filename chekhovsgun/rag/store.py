"""SQLite-backed index for saved items, chunks and their vectors.

Why SQLite and not a vector database: a personal bookmark library is thousands
of chunks, not millions. One file, zero services, trivially backed up — and an
in-memory float32 matrix brute-forces cosine similarity over 100k chunks in a
few milliseconds, which is far below the latency the browser extension needs.

The matrix and the BM25 statistics are cached and invalidated by ``revision``
— a counter bumped on every write plus SQLite's ``data_version``, which moves
when another process writes — so a long-running server never re-reads the
database unless something actually changed, and never misses a change made by
a CLI command running alongside it.
"""

from __future__ import annotations

import json
import logging
import math
import sqlite3
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np

from ..models import MEDIA_VIDEO, STATUS_ACTIVE, STATUSES, Chunk, SavedItem
from ..sites import platform_of
from .text import language_of, tokenize

log = logging.getLogger(__name__)

SCHEMA_VERSION = 4

_SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id            TEXT PRIMARY KEY,
    source        TEXT NOT NULL,
    source_id     TEXT NOT NULL,
    title         TEXT NOT NULL DEFAULT '',
    url           TEXT NOT NULL DEFAULT '',
    author        TEXT NOT NULL DEFAULT '',
    author_id     TEXT NOT NULL DEFAULT '',
    description   TEXT NOT NULL DEFAULT '',
    thumbnail     TEXT NOT NULL DEFAULT '',
    duration      INTEGER NOT NULL DEFAULT 0,
    published_at  REAL NOT NULL DEFAULT 0,
    saved_at      REAL NOT NULL DEFAULT 0,
    folder        TEXT NOT NULL DEFAULT '',
    lang          TEXT NOT NULL DEFAULT '',
    tags          TEXT NOT NULL DEFAULT '[]',
    extra         TEXT NOT NULL DEFAULT '{}',
    content_hash  TEXT NOT NULL DEFAULT '',
    has_transcript INTEGER NOT NULL DEFAULT 0,
    indexed_at    REAL NOT NULL DEFAULT 0,
    -- User-owned columns. Ingest never writes these, so a re-sync can replace
    -- every platform field above without touching the user's own work.
    status        TEXT NOT NULL DEFAULT 'active',
    user_tags     TEXT NOT NULL DEFAULT '[]',
    note          TEXT NOT NULL DEFAULT '',
    status_at     REAL NOT NULL DEFAULT 0,
    transcript_source TEXT NOT NULL DEFAULT '',
    media_kind    TEXT NOT NULL DEFAULT 'video'
);
CREATE INDEX IF NOT EXISTS idx_items_source ON items(source);
CREATE INDEX IF NOT EXISTS idx_items_saved_at ON items(saved_at DESC);

CREATE TABLE IF NOT EXISTS chunks (
    id        TEXT PRIMARY KEY,
    item_id   TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    ordinal   INTEGER NOT NULL DEFAULT 0,
    text      TEXT NOT NULL,
    start     REAL NOT NULL DEFAULT 0,
    end       REAL NOT NULL DEFAULT 0,
    kind      TEXT NOT NULL DEFAULT 'transcript',
    embedding BLOB,
    dim       INTEGER NOT NULL DEFAULT 0,
    -- Retrieval tokens, computed once at write time and stored space-joined.
    -- Tokenising 15k chunks takes ~6s; doing it on every cache rebuild made
    -- server start-up and the first query after each sync unusable.
    tokens    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_chunks_item ON chunks(item_id);

CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        REAL NOT NULL,
    kind      TEXT NOT NULL,
    source    TEXT NOT NULL DEFAULT '',
    item_id   TEXT NOT NULL DEFAULT '',
    payload   TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);
"""


def _col(row: sqlite3.Row, name: str, default: Any) -> Any:
    """Read a column that may not exist yet on a not-yet-migrated row.

    ``sqlite3.Row`` raises IndexError for an unknown key and is not a dict, so
    neither ``row.get`` nor ``name in row`` does what you would expect.
    """
    try:
        value = row[name]
    except (IndexError, KeyError):
        return default
    return default if value is None else value


def _row_to_item(row: sqlite3.Row) -> SavedItem:
    return SavedItem(
        source=row["source"],
        source_id=row["source_id"],
        title=row["title"],
        url=row["url"],
        author=row["author"],
        author_id=row["author_id"],
        description=row["description"],
        thumbnail=row["thumbnail"],
        duration=row["duration"],
        published_at=row["published_at"],
        saved_at=row["saved_at"],
        folder=row["folder"],
        lang=row["lang"],
        tags=json.loads(row["tags"] or "[]"),
        extra=json.loads(row["extra"] or "{}"),
        status=_col(row, "status", STATUS_ACTIVE) or STATUS_ACTIVE,
        user_tags=json.loads(_col(row, "user_tags", "[]") or "[]"),
        note=_col(row, "note", ""),
        transcript_source=_col(row, "transcript_source", ""),
        media_kind=_col(row, "media_kind", MEDIA_VIDEO) or MEDIA_VIDEO,
    )


def _like_escape(text: str) -> str:
    """Make ``%`` and ``_`` in user input match themselves in a LIKE pattern."""
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _row_to_chunk(row: sqlite3.Row) -> Chunk:
    return Chunk(
        id=row["id"],
        item_id=row["item_id"],
        ordinal=row["ordinal"],
        text=row["text"],
        start=row["start"],
        end=row["end"],
        kind=row["kind"],
    )


class _LexicalIndex:
    """A compact BM25 index over every chunk in the store.

    Postings are numpy arrays rather than Python lists. Chinese tokenisation
    emits character unigrams, so a common character's posting list runs to tens
    of thousands of entries, and a twenty-token query walking those lists in
    Python cost ~56ms per search — an order of magnitude more than everything
    else in the query path combined. Each token's document indices are unique,
    so the scatter-add below is a plain fancy-index assignment, not np.add.at.
    """

    __slots__ = ("avg_len", "chunk_ids", "doc_len", "max_df", "postings", "total")

    #: Tokens appearing in more than this share of chunks are skipped. Their IDF
    #: is near zero, so they cannot change the ranking, but they carry the
    #: longest posting lists — in Chinese text that is every common character.
    MAX_DF_RATIO = 0.35

    def __init__(self, chunk_ids: list[str], token_lists: list[Sequence[str]]) -> None:
        self.chunk_ids = chunk_ids
        self.total = len(chunk_ids)
        self.doc_len = np.zeros(self.total, dtype=np.float32)

        # Encode tokens to ints and count (token, doc) pairs with one numpy
        # sort: no per-occurrence Python tuples, which cost minutes at 100k chunks.
        vocab: dict[str, int] = {}
        names: list[str] = []
        parts: list[np.ndarray] = []
        for index, tokens in enumerate(token_lists):
            self.doc_len[index] = len(tokens)
            ids = np.empty(len(tokens), dtype=np.int64)
            for pos, token in enumerate(tokens):
                tid = vocab.get(token)
                if tid is None:
                    tid = vocab[token] = len(names)
                    names.append(token)
                ids[pos] = tid
            parts.append(ids * self.total + index)
        self.postings: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        # Chunks can exist yet have no tokens (punctuation-only text).
        if parts and any(len(p) for p in parts):
            keys, counts = np.unique(np.concatenate(parts), return_counts=True)
            parts.clear()
            token_of = keys // self.total
            docs = (keys % self.total).astype(np.int32)
            counts = counts.astype(np.float32)
            starts = np.flatnonzero(np.r_[True, token_of[1:] != token_of[:-1]])
            ends = np.r_[starts[1:], len(keys)]
            for tid, lo, hi in zip(token_of[starts].tolist(), starts.tolist(), ends.tolist(), strict=True):
                self.postings[names[tid]] = (docs[lo:hi], counts[lo:hi])
        self.avg_len = float(self.doc_len.mean()) if self.total else 1.0
        self.max_df = max(8, int(self.total * self.MAX_DF_RATIO))

    def doc_freq(self, token: str) -> int:
        posting = self.postings.get(token)
        return int(posting[0].shape[0]) if posting else 0

    def search(
        self,
        tokens: Sequence[str],
        limit: int,
        k1: float = 1.4,
        b: float = 0.72,
        allow: np.ndarray | None = None,
    ) -> list[tuple[int, float]]:
        """``(chunk index, score)`` best first.

        ``allow``, a boolean mask over the chunks, limits the ranking to the
        ones it marks; IDF and length normalisation still count the whole
        library, so a kept chunk scores exactly what it would unfiltered.
        """
        if not self.total:
            return []
        scores = np.zeros(self.total, dtype=np.float32)
        avg = self.avg_len or 1.0
        touched = False
        for token in set(tokens):
            posting = self.postings.get(token)
            if posting is None:
                continue
            indices, freqs = posting
            df = indices.shape[0]
            if df > self.max_df:
                continue
            idf = math.log(1.0 + (self.total - df + 0.5) / (df + 0.5))
            norm = freqs * (k1 + 1.0) / (
                freqs + k1 * (1.0 - b + b * self.doc_len[indices] / avg)
            )
            scores[indices] += idf * norm
            touched = True
        if not touched:
            return []
        if allow is not None:
            scores[~allow] = 0.0
        limit = min(limit, self.total)
        top = np.argpartition(-scores, limit - 1)[:limit]
        top = top[np.argsort(-scores[top])]
        return [(int(i), float(scores[i])) for i in top if scores[i] > 0.0]


class _Snapshot:
    """An immutable index build, tagged with the revision it was read at."""

    __slots__ = ("_centred", "ids", "items", "languages", "lexical", "matrix", "revision", "sources")

    def __init__(self, revision, matrix, ids, lexical, sources, items, languages) -> None:
        self.revision, self.matrix, self.ids, self.lexical = revision, matrix, ids, lexical
        #: The platform of each chunk's save (``sites.platform_of``), aligned with ``ids``.
        self.sources = sources
        #: The save and the language (``text.language_of``) of each chunk, aligned with ``ids``.
        self.items, self.languages = items, languages
        self._centred: dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, int]] | None = None

    def centred(self) -> dict[str, tuple[np.ndarray, np.ndarray, np.ndarray, int]]:
        """``language -> (mean, chunk rows, their vectors without the mean, saves)``."""
        if self._centred is None:
            out = {}
            has_vector = np.any(self.matrix != 0, axis=1)
            for language in ("cjk", "latin"):
                rows = np.flatnonzero((self.languages == language) & has_vector)
                if not rows.size:
                    continue
                own = self.matrix[rows].astype(np.float64)
                mean = own.mean(axis=0)
                own -= mean
                length = np.linalg.norm(own, axis=1, keepdims=True)
                np.divide(own, length, out=own, where=length > 1e-9)
                out[language] = (mean, rows, own, len(set(self.items[rows].tolist())))
            self._centred = out
        return self._centred

    def allowed(self, sources: set[str] | None) -> np.ndarray | None:
        """A mask of the chunks whose save comes from ``sources``; None for all."""
        if not sources:
            return None
        return np.isin(self.sources, sorted(sources))


class Store:
    """Thread-safe SQLite store with cached vector and lexical indexes."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(_SCHEMA)
        self._migrate()
        self._conn.commit()
        self._revision = 0
        self._chunk_revision = 0
        self._snap: _Snapshot | None = None
        self._build_lock = threading.Lock()
        self.set_meta("schema_version", str(SCHEMA_VERSION))

    def _migrate(self) -> None:
        """Bring an index written by an older version up to the current schema."""
        columns = {
            row["name"] for row in self._conn.execute("PRAGMA table_info(chunks)").fetchall()
        }
        if "tokens" not in columns:
            log.info("migrating index: adding chunks.tokens")
            self._conn.execute("ALTER TABLE chunks ADD COLUMN tokens TEXT NOT NULL DEFAULT ''")
            rows = self._conn.execute("SELECT id, text FROM chunks").fetchall()
            self._conn.executemany(
                "UPDATE chunks SET tokens=? WHERE id=?",
                [(" ".join(tokenize(row["text"])), row["id"]) for row in rows],
            )

        item_columns = {
            row["name"] for row in self._conn.execute("PRAGMA table_info(items)").fetchall()
        }
        for column, ddl in (
            ("status", "TEXT NOT NULL DEFAULT 'active'"),
            ("user_tags", "TEXT NOT NULL DEFAULT '[]'"),
            ("note", "TEXT NOT NULL DEFAULT ''"),
            ("status_at", "REAL NOT NULL DEFAULT 0"),
            ("transcript_source", "TEXT NOT NULL DEFAULT ''"),
            # Every row that predates post support is a video, so the column
            # default is already the correct backfill.
            ("media_kind", "TEXT NOT NULL DEFAULT 'video'"),
        ):
            if column not in item_columns:
                log.info("migrating index: adding items.%s", column)
                self._conn.execute(f"ALTER TABLE items ADD COLUMN {column} {ddl}")
        self._conn.execute("CREATE INDEX IF NOT EXISTS idx_items_status ON items(status)")

    # ------------------------------------------------------------- lifecycle
    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> Store:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    @property
    def lock(self) -> threading.RLock:
        """Hold across a check and the writes that depend on it.

        Every method here takes this (re-entrant) lock, so no other thread of
        this process can write in between. Other processes are not covered.
        """
        return self._lock

    def _touch(self, chunks: bool = True) -> None:
        """Bump the revision. ``chunks=False`` for writes the search index ignores."""
        self._revision += 1
        if chunks:
            self._chunk_revision += 1

    @property
    def index_revision(self) -> tuple[int, int]:
        """Like :attr:`revision`, but moves only when chunks change (or another
        process writes), so status/tag/note marks never force an index rebuild."""
        with self._lock:
            external = int(self._conn.execute("PRAGMA data_version").fetchone()[0])
            return (self._chunk_revision, external)

    @property
    def revision(self) -> tuple[int, int]:
        """Changes whenever the index changes, from this process or another.

        Two parts, because neither suffices alone. The local counter is bumped
        by every write through this object. ``PRAGMA data_version`` changes
        when *another connection* commits — ``chekhovsgun capture``/``import``
        or a sync run while ``serve`` is up — and stays put for this
        connection's own writes. Reading it is a pragma, not a query, so it is
        still a cheap cache key.
        """
        with self._lock:
            external = int(self._conn.execute("PRAGMA data_version").fetchone()[0])
            return (self._revision, external)

    # ------------------------------------------------------------------ meta
    def set_meta(self, key: str, value: str) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO meta(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value),
            )
            self._conn.commit()

    def get_meta(self, key: str, default: str = "") -> str:
        with self._lock:
            row = self._conn.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row["value"] if row else default

    # ----------------------------------------------------------------- items
    def upsert_item(
        self,
        item: SavedItem,
        *,
        content_hash: str = "",
        has_transcript: bool = False,
        transcript_source: str = "",
    ) -> None:
        """Insert or refresh the platform-owned fields of an item.

        The ON CONFLICT clause deliberately omits ``status``, ``user_tags`` and
        ``note``: those belong to the user, and a nightly re-sync must never
        resurrect something they marked 已学完.
        """
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO items (id, source, source_id, title, url, author, author_id,
                                   description, thumbnail, duration, published_at, saved_at,
                                   folder, lang, tags, extra, content_hash, has_transcript,
                                   indexed_at, transcript_source, media_kind)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET
                    title=excluded.title, url=excluded.url, author=excluded.author,
                    author_id=excluded.author_id, description=excluded.description,
                    thumbnail=excluded.thumbnail, duration=excluded.duration,
                    published_at=excluded.published_at, saved_at=excluded.saved_at,
                    folder=excluded.folder, lang=excluded.lang, tags=excluded.tags,
                    extra=excluded.extra, content_hash=excluded.content_hash,
                    has_transcript=excluded.has_transcript, indexed_at=excluded.indexed_at,
                    transcript_source=excluded.transcript_source,
                    media_kind=excluded.media_kind
                """,
                (
                    item.id, item.source, item.source_id, item.title, item.url, item.author,
                    item.author_id, item.description, item.thumbnail, int(item.duration),
                    float(item.published_at), float(item.saved_at), item.folder, item.lang,
                    json.dumps(item.tags, ensure_ascii=False),
                    json.dumps(item.extra, ensure_ascii=False),
                    content_hash, int(has_transcript), time.time(), transcript_source,
                    item.media_kind or MEDIA_VIDEO,
                ),
            )
            self._conn.commit()
            self._touch(chunks=False)

    def update_item_metadata(self, item: SavedItem) -> None:
        """Refresh an item's descriptive fields without touching its content.

        Used when a capture arrives with less than the library already holds
        (a bare link from the favourites scan, a page view of a video whose
        transcript was synced). Chunks, ``content_hash``, ``has_transcript``
        and ``transcript_source`` stay exactly as they were.
        """
        with self._lock:
            self._conn.execute(
                """
                UPDATE items SET title=?, url=?, author=?, author_id=?, description=?,
                    thumbnail=?, duration=?, published_at=?, saved_at=?, folder=?, lang=?,
                    tags=?, extra=?, media_kind=?
                WHERE id=?
                """,
                (
                    item.title, item.url, item.author, item.author_id, item.description,
                    item.thumbnail, int(item.duration), float(item.published_at),
                    float(item.saved_at), item.folder, item.lang,
                    json.dumps(item.tags, ensure_ascii=False),
                    json.dumps(item.extra, ensure_ascii=False),
                    item.media_kind or MEDIA_VIDEO, item.id,
                ),
            )
            self._conn.commit()
            self._touch(chunks=False)

    def set_item_status(
        self,
        item_id: str,
        *,
        status: str | None = None,
        add_tags: Sequence[str] | None = None,
        remove_tags: Sequence[str] | None = None,
        note: str | None = None,
    ) -> SavedItem | None:
        """Update the user-owned fields. Returns the item, or None if unknown."""
        with self._lock:
            row = self._conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
            if row is None:
                return None
            if status is not None and status not in STATUSES:
                raise ValueError(f"unknown status {status!r}; expected one of {STATUSES}")

            tags = json.loads(row["user_tags"] or "[]")
            for tag in add_tags or ():
                tag = tag.strip()
                if tag and tag not in tags:
                    tags.append(tag)
            for tag in remove_tags or ():
                if tag in tags:
                    tags.remove(tag)

            self._conn.execute(
                "UPDATE items SET status=?, user_tags=?, note=?, status_at=? WHERE id=?",
                (
                    status if status is not None else row["status"],
                    json.dumps(tags, ensure_ascii=False),
                    note if note is not None else row["note"],
                    time.time(),
                    item_id,
                ),
            )
            self._conn.commit()
            self._touch(chunks=False)
        return self.get_item(item_id)

    def item_ids_with_status(self, statuses: Sequence[str]) -> set[str]:
        """Ids to keep out of the popup. Small, and read on every relate call."""
        statuses = [s for s in statuses if s]
        if not statuses:
            return set()
        placeholders = ",".join("?" * len(statuses))
        with self._lock:
            rows = self._conn.execute(
                f"SELECT id FROM items WHERE status IN ({placeholders})", statuses
            ).fetchall()
        return {row["id"] for row in rows}

    def all_user_tags(self) -> list[tuple[str, int]]:
        """Every user tag with its item count, most used first."""
        counts: Counter[str] = Counter()
        with self._lock:
            rows = self._conn.execute(
                "SELECT user_tags FROM items WHERE user_tags != '[]'"
            ).fetchall()
        for row in rows:
            counts.update(json.loads(row["user_tags"] or "[]"))
        return counts.most_common()

    def get_item(self, item_id: str) -> SavedItem | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
        return _row_to_item(row) if row else None

    def get_items(self, item_ids: Iterable[str]) -> dict[str, SavedItem]:
        ids = list(dict.fromkeys(item_ids))
        if not ids:
            return {}
        out: dict[str, SavedItem] = {}
        with self._lock:
            for start in range(0, len(ids), 400):  # stay under SQLite's variable limit
                batch = ids[start : start + 400]
                placeholders = ",".join("?" * len(batch))
                rows = self._conn.execute(
                    f"SELECT * FROM items WHERE id IN ({placeholders})", batch
                ).fetchall()
                for row in rows:
                    out[row["id"]] = _row_to_item(row)
        return out

    #: ``transcript_source`` doubles as the hydration queue. A capture that
    #: arrived as a bare link parks here until its page has been fetched; after
    #: that it is 'capture' (body indexed) or 'none' (unreadable, do not retry).
    AWAITING_BODY = "pending"

    def items_awaiting_body(self, *, limit: int = 200) -> list[SavedItem]:
        """Captured links whose page text has not been fetched yet, oldest first."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM items WHERE transcript_source=? AND media_kind!=? "
                "ORDER BY saved_at ASC LIMIT ?",
                (self.AWAITING_BODY, MEDIA_VIDEO, int(limit)),
            ).fetchall()
        return [_row_to_item(row) for row in rows]

    def count_items_awaiting_body(self) -> int:
        with self._lock:
            row = self._conn.execute(
                "SELECT COUNT(*) c FROM items WHERE transcript_source=? AND media_kind!=?",
                (self.AWAITING_BODY, MEDIA_VIDEO),
            ).fetchone()
        return int(row["c"])

    def set_transcript_source(self, item_id: str, value: str) -> None:
        """Move an item out of the hydration queue without touching its chunks."""
        with self._lock:
            self._conn.execute(
                "UPDATE items SET transcript_source=? WHERE id=?", (value, item_id)
            )
            self._conn.commit()
            self._touch(chunks=False)

    def has_vectors(self) -> bool:
        """Whether any chunk carries an embedding (i.e. the vector space is in use)."""
        with self._lock:
            return self._conn.execute(
                "SELECT 1 FROM chunks WHERE dim > 0 LIMIT 1"
            ).fetchone() is not None

    def item_count(self) -> int:
        """Cheap enough to call on every popup — :meth:`stats` runs eight queries."""
        with self._lock:
            return int(self._conn.execute("SELECT COUNT(*) c FROM items").fetchone()["c"])

    def item_hash(self, item_id: str) -> str:
        """One item's content hash, or '' if it is not in the library yet.

        The bulk :meth:`item_hashes` is right for a sync that walks a whole
        folder; a single capture arriving from the browser wants one row.
        """
        with self._lock:
            row = self._conn.execute(
                "SELECT content_hash FROM items WHERE id=?", (item_id,)
            ).fetchone()
        return (row["content_hash"] or "") if row else ""

    def item_hashes(self, source: str = "") -> dict[str, str]:
        """``item_id -> content_hash``; used to skip unchanged items on re-ingest."""
        query = "SELECT id, content_hash FROM items"
        params: tuple[Any, ...] = ()
        if source:
            query += " WHERE source=?"
            params = (source,)
        with self._lock:
            rows = self._conn.execute(query, params).fetchall()
        return {row["id"]: row["content_hash"] for row in rows}

    def list_items(
        self,
        *,
        source: str = "",
        query: str = "",
        status: str = "",
        tag: str = "",
        media_kind: str = "",
        limit: int = 100,
        offset: int = 0,
    ) -> list[SavedItem]:
        sql = "SELECT * FROM items"
        clauses: list[str] = []
        params: list[Any] = []
        if source:
            clauses.append("source=?")
            params.append(source)
        if status:
            clauses.append("status=?")
            params.append(status)
        if media_kind:
            clauses.append("media_kind=?")
            params.append(media_kind)
        if tag:
            # user_tags is a JSON array; a LIKE on the quoted form is exact
            # enough here and needs no JSON1 extension.
            # Wildcards are escaped so a tag like "50%_off" matches itself.
            clauses.append("user_tags LIKE ? ESCAPE '\\'")
            params.append(f"%{_like_escape(json.dumps(tag, ensure_ascii=False))}%")
        if query:
            clauses.append(
                "(title LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' "
                "OR description LIKE ? ESCAPE '\\')"
            )
            like = f"%{_like_escape(query)}%"
            params.extend([like, like, like])
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY saved_at DESC, indexed_at DESC LIMIT ? OFFSET ?"
        params.extend([int(limit), int(offset)])
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [_row_to_item(row) for row in rows]

    def all_item_ids(self) -> list[str]:
        """Every stored item id, snapshot-friendly for full scans like ``reindex``."""
        with self._lock:
            rows = self._conn.execute("SELECT id FROM items ORDER BY rowid").fetchall()
        return [row["id"] for row in rows]

    def delete_item(self, item_id: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM chunks WHERE item_id=?", (item_id,))
            self._conn.execute("DELETE FROM items WHERE id=?", (item_id,))
            self._conn.commit()
            self._touch()

    # ---------------------------------------------------------------- chunks
    def replace_chunks(self, item_id: str, chunks: Sequence[Chunk], vectors: np.ndarray | None) -> None:
        """Swap in a fresh chunk set for one item, atomically."""
        with self._lock:
            self._conn.execute("DELETE FROM chunks WHERE item_id=?", (item_id,))
            rows = []
            for index, chunk in enumerate(chunks):
                blob = None
                dim = 0
                if vectors is not None and index < len(vectors):
                    vector = np.asarray(vectors[index], dtype=np.float32)
                    blob = vector.tobytes()
                    dim = int(vector.shape[0])
                rows.append(
                    (chunk.id, chunk.item_id, chunk.ordinal, chunk.text,
                     float(chunk.start), float(chunk.end), chunk.kind, blob, dim,
                     " ".join(tokenize(chunk.text)))
                )
            self._conn.executemany(
                "INSERT OR REPLACE INTO chunks "
                "(id, item_id, ordinal, text, start, end, kind, embedding, dim, tokens) "
                "VALUES (?,?,?,?,?,?,?,?,?,?)",
                rows,
            )
            self._conn.commit()
            self._touch()

    def set_vectors(self, chunks: Sequence[Chunk], vectors: np.ndarray) -> int:
        """New vectors for passages that are still stored; returns how many were.

        A chunk id is made from its text, so one that is gone was replaced
        (and embedded) by a newer save.
        """
        with self._lock:
            before = self._conn.total_changes
            self._conn.executemany(
                "UPDATE chunks SET embedding=?, dim=?, tokens=? WHERE id=?",
                [(np.asarray(vector, dtype=np.float32).tobytes(), len(vector), " ".join(tokenize(chunk.text)), chunk.id)
                 for chunk, vector in zip(chunks, vectors, strict=True)],
            )
            self._conn.commit()
            self._touch()
            return self._conn.total_changes - before

    def get_chunks(self, chunk_ids: Iterable[str]) -> dict[str, Chunk]:
        ids = list(dict.fromkeys(chunk_ids))
        if not ids:
            return {}
        out: dict[str, Chunk] = {}
        with self._lock:
            for start in range(0, len(ids), 400):
                batch = ids[start : start + 400]
                placeholders = ",".join("?" * len(batch))
                rows = self._conn.execute(
                    f"SELECT * FROM chunks WHERE id IN ({placeholders})", batch
                ).fetchall()
                for row in rows:
                    out[row["id"]] = _row_to_chunk(row)
        return out

    def title_only_items(self, item_ids: Iterable[str]) -> set[str]:
        """The items saved as a title and nothing else (a scanned folder entry)."""
        ids = list(dict.fromkeys(item_ids))
        found: set[str] = set()
        with self._lock:
            for start in range(0, len(ids), 500):
                batch = ids[start:start + 500]
                placeholders = ",".join("?" * len(batch))
                rows = self._conn.execute(
                    f"SELECT item_id FROM chunks WHERE item_id IN ({placeholders}) "
                    "GROUP BY item_id HAVING COUNT(*) = 1",
                    batch,
                ).fetchall()
                found.update(row["item_id"] for row in rows)
        return found

    def item_chunks(self, item_id: str) -> list[Chunk]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM chunks WHERE item_id=? ORDER BY ordinal", (item_id,)
            ).fetchall()
        return [_row_to_chunk(row) for row in rows]

    # --------------------------------------------------------------- indexes
    def _rebuild_caches(self) -> _Snapshot:
        """Load every chunk once and build the vector matrix and BM25 index.

        Only the row read holds the store lock; the heavy build runs outside it
        so captures, marks and /api/status keep moving.
        """
        with self._lock:
            # Taken before the read, so a write landing mid-rebuild leaves the
            # cache marked stale rather than wrongly current.
            revision = self.index_revision
            rows = self._conn.execute(
                "SELECT c.id, c.text, c.tokens, c.embedding, c.dim, c.item_id, "
                "COALESCE(i.source, '') AS source, COALESCE(i.url, '') AS url "
                "FROM chunks c LEFT JOIN items i ON i.id = c.item_id ORDER BY c.rowid"
            ).fetchall()

        ids: list[str] = []
        sources: list[str] = []
        items: list[str] = []
        languages: list[str] = []
        platforms: dict[str, str] = {}
        vectors: list[bytes | None] = []
        token_lists: list[Sequence[str]] = []
        dim = 0
        for row in rows:
            ids.append(row["id"])
            item_id = row["item_id"]
            if item_id not in platforms:
                platforms[item_id] = platform_of(row["source"], row["url"])
            sources.append(platforms[item_id])
            items.append(item_id)
            languages.append(language_of(row["text"]))
            # Stored at write time; only fall back for rows written before the
            # tokens column existed and somehow missed the migration.
            token_lists.append(row["tokens"].split() if row["tokens"] else tokenize(row["text"]))
            blob, row_dim = row["embedding"], row["dim"]
            if blob and row_dim:
                dim = dim or row_dim
                vectors.append(blob)
            else:
                vectors.append(None)

        matrix = None
        if dim:
            matrix = np.zeros((len(ids), dim), dtype=np.float32)
            for index, blob in enumerate(vectors):
                if blob is not None and len(blob) == dim * 4:
                    matrix[index] = np.frombuffer(blob, dtype=np.float32)
        log.debug("rebuilt caches: %d chunks, dim=%d", len(ids), dim)
        return _Snapshot(
            revision, matrix, ids, _LexicalIndex(ids, token_lists), np.array(sources, dtype=str),
            np.array(items, dtype=str), np.array(languages, dtype=str),
        )

    def _snapshot(self) -> _Snapshot:
        """The current immutable index, rebuilt (off the store lock) if stale."""
        snap = self._snap
        revision = self.index_revision
        if snap is not None and snap.revision == revision:
            return snap
        with self._build_lock:
            snap = self._snap
            if snap is not None and snap.revision == revision:
                return snap
            snap = self._snap = self._rebuild_caches()
            return snap

    def dense_search(self, query_vector: np.ndarray, limit: int) -> list[tuple[str, float]]:
        return self.dense_scan(query_vector, limit)[0]

    def dense_scan(
        self,
        query_vector: np.ndarray,
        limit: int,
        sources: set[str] | None = None,
        language_min_items: int | None = None,
    ) -> tuple[list[tuple[str, float]], dict[str, float]]:
        """Top hits plus the background: the query's mean similarity to the
        whole library under ``""``, and to each language with at least
        ``language_min_items`` saves under its name.

        An encoder may put all Chinese texts close together, and against a
        half-English library's average every Chinese save would then look like a
        match for a Chinese page.

        ``sources`` limits the hits to saves from those platforms *before* the
        top ``limit`` is taken, so a platform with few saves is not crowded out
        of the pool by a bigger one. The background stays the whole library's:
        it measures the encoder, not the platform.
        """
        snap = self._snapshot()
        matrix, ids = snap.matrix, snap.ids
        if matrix is None or not ids or matrix.shape[1] != query_vector.shape[0]:
            return [], {"": 0.0}
        scores = matrix @ np.asarray(query_vector, dtype=np.float32)
        background = {"": float(scores.mean())}
        if language_min_items is not None:
            for language, (_, rows, _, saves) in snap.centred().items():
                if saves >= language_min_items:
                    background[language] = float(scores[rows].mean())
        allowed = snap.allowed(sources)
        index = np.arange(scores.shape[0]) if allowed is None else np.flatnonzero(allowed)
        kept = scores[index]
        limit = min(limit, kept.shape[0])
        if limit <= 0:
            return [], background
        top = np.argpartition(-kept, limit - 1)[:limit]
        top = top[np.argsort(-kept[top])]
        return [(ids[int(index[i])], float(kept[i])) for i in top], background

    def cross_language_scan(
        self, query_vector: np.ndarray, language: str, min_items: int
    ) -> list[tuple[str, list[str], float]]:
        """Saves in the other language, best first: ``(item_id, chunk_ids, score)``.

        An encoder puts a language's texts in a region of their own, so raw
        similarity mostly says "also Chinese". Taking each language's mean away
        from its own texts leaves what they are about, and that compares.
        Empty until both languages have ``min_items`` saves for a mean to
        stand on. Mirrors ``crossLanguageScan``.
        """
        snap = self._snapshot()
        if snap.matrix is None or snap.matrix.shape[1] != query_vector.shape[0]:
            return []
        groups = snap.centred()
        own, other = groups.get(language), groups.get("latin" if language == "cjk" else "cjk")
        if own is None or other is None or min(own[3], other[3]) < min_items:
            return []
        query = np.asarray(query_vector, dtype=np.float64) - own[0]
        length = float(np.linalg.norm(query))
        if not length:
            return []
        _, rows, vectors, _ = other
        scores = vectors @ (query / length)
        best: dict[str, list[tuple[str, float]]] = {}
        for position in np.argsort(-scores, kind="stable"):
            row = int(rows[position])
            best.setdefault(str(snap.items[row]), []).append((snap.ids[row], float(scores[position])))
        # Insertion order is already best-first: each save enters with its top chunk.
        return [(item, [cid for cid, _ in chunks], chunks[0][1]) for item, chunks in best.items()]

    def lexical_search(
        self, query: str, limit: int, sources: set[str] | None = None
    ) -> list[tuple[str, float]]:
        """BM25 hits; ``sources`` as in :meth:`dense_scan`."""
        tokens = tokenize(query)
        if not tokens:
            return []
        snap = self._snapshot()
        lexical, ids = snap.lexical, snap.ids
        if not ids:
            return []
        ranked = lexical.search(tokens, limit, allow=snap.allowed(sources))
        return [(ids[index], score) for index, score in ranked]

    def idf_weights(self, tokens: Sequence[str]) -> dict[str, float]:
        """``token -> idf``, with 0 for tokens that appear nowhere in the library.

        A query word the library has never seen cannot discriminate between
        saved items, so it must not count towards — or against — a coverage
        score. Dropping it is what lets "how I made my React app faster" be
        judged on the word ``react`` alone.
        """
        lexical = self._snapshot().lexical
        if not lexical.total:
            return {}
        total = lexical.total
        weights: dict[str, float] = {}
        for token in set(tokens):
            freq = lexical.doc_freq(token)
            if freq:
                weights[token] = math.log(1.0 + total / freq)
        return weights


    def token_sets(self, chunk_ids: Sequence[str]) -> dict[str, frozenset[str]]:
        """Cached token sets for scoring. Avoids re-tokenising candidate text on
        every query — with 160 candidates that was the single largest cost in
        the hot path."""
        wanted = list(dict.fromkeys(chunk_ids))
        out: dict[str, frozenset[str]] = {cid: frozenset() for cid in wanted}
        with self._lock:
            for start in range(0, len(wanted), 400):
                batch = wanted[start : start + 400]
                rows = self._conn.execute(
                    f"SELECT id, text, tokens FROM chunks WHERE id IN ({','.join('?' * len(batch))})",
                    batch,
                ).fetchall()
                for row in rows:
                    out[row["id"]] = frozenset(
                        row["tokens"].split() if row["tokens"] else tokenize(row["text"])
                    )
        return out

    # ---------------------------------------------------------------- events
    def log_event(self, kind: str, *, source: str = "", item_id: str = "", payload: dict | None = None) -> None:
        with self._lock:
            self._conn.execute(
                "INSERT INTO events (ts, kind, source, item_id, payload) VALUES (?,?,?,?,?)",
                (time.time(), kind, source, item_id, json.dumps(payload or {}, ensure_ascii=False)),
            )
            self._conn.commit()

    def recent_events(self, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM events ORDER BY ts DESC LIMIT ?", (int(limit),)
            ).fetchall()
        return [
            {
                "ts": row["ts"],
                "kind": row["kind"],
                "source": row["source"],
                "item_id": row["item_id"],
                "payload": json.loads(row["payload"] or "{}"),
            }
            for row in rows
        ]

    # ----------------------------------------------------------------- stats
    def stats(self) -> dict[str, Any]:
        with self._lock:
            items = self._conn.execute("SELECT COUNT(*) c FROM items").fetchone()["c"]
            chunks = self._conn.execute("SELECT COUNT(*) c FROM chunks").fetchone()["c"]
            with_transcript = self._conn.execute(
                "SELECT COUNT(*) c FROM items WHERE has_transcript=1"
            ).fetchone()["c"]
            by_source = {
                row["source"]: row["c"]
                for row in self._conn.execute(
                    "SELECT source, COUNT(*) c FROM items GROUP BY source"
                ).fetchall()
            }
            fired = self._conn.execute(
                "SELECT COUNT(DISTINCT e.item_id) c FROM events e "
                "INNER JOIN items i ON i.id = e.item_id WHERE e.kind='fired'"
            ).fetchone()["c"]
            by_status = {
                row["status"]: row["c"]
                for row in self._conn.execute(
                    "SELECT status, COUNT(*) c FROM items GROUP BY status"
                ).fetchall()
            }
            by_media = {
                row["media_kind"]: row["c"]
                for row in self._conn.execute(
                    "SELECT media_kind, COUNT(*) c FROM items GROUP BY media_kind"
                ).fetchall()
            }
            comment_chunks = self._conn.execute(
                "SELECT COUNT(*) c FROM chunks WHERE kind='comment'"
            ).fetchone()["c"]
            transcribed = self._conn.execute(
                "SELECT COUNT(*) c FROM items WHERE transcript_source='whisper'"
            ).fetchone()["c"]
            last = self._conn.execute("SELECT MAX(indexed_at) m FROM items").fetchone()["m"]
        return {
            "items": items,
            "chunks": chunks,
            "items_with_transcript": with_transcript,
            "by_source": by_source,
            "items_fired": fired,
            "by_status": by_status,
            "by_media": by_media,
            "items_digested": by_status.get("digested", 0),
            "comment_chunks": comment_chunks,
            "items_transcribed": transcribed,
            # The honest success metric: not how often the popup fired, but how
            # many saves the user actually went back and finished.
            "coverage": round(by_status.get("digested", 0) / items, 4) if items else 0.0,
            "fire_rate": round(fired / items, 4) if items else 0.0,
            "last_indexed_at": last or 0.0,
            "embedding_signature": self.get_meta("embedding_signature"),
            "db_path": str(self.db_path),
        }
