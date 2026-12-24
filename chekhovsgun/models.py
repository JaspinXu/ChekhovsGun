"""Core data structures shared by adapters, the index and the API."""

from __future__ import annotations

import hashlib
import re
import time
from dataclasses import asdict, dataclass, field
from typing import Any
from urllib.parse import quote

#: What shape an item's content has. Everything that differs between a lecture
#: and a Zhihu answer — whether chunks carry timestamps, how a deep link is
#: built, whether "字幕" is a meaningful word in the UI — keys off this.
MEDIA_VIDEO = "video"
MEDIA_POST = "post"
MEDIA_KINDS = (MEDIA_VIDEO, MEDIA_POST)


def _now() -> float:
    return time.time()


def make_item_id(source: str, source_id: str) -> str:
    """Stable, human-debuggable primary key for a saved item."""
    return f"{source}:{source_id}"


def make_chunk_id(item_id: str, ordinal: int, text: str) -> str:
    digest = hashlib.sha1(f"{item_id}|{ordinal}|{text}".encode()).hexdigest()
    return digest[:20]


def _escape_fragment(text: str) -> str:
    # ``-``, ``,`` and ``&`` are syntax inside a text fragment. quote() already
    # escapes the last two, but treats ``-`` as always-safe, so it needs help.
    return quote(text, safe="").replace("-", "%2D")


# A browser finds a term only inside one block of the page, and only when it
# begins and ends on word boundaries. For Chinese those come from a dictionary
# we do not have, so terms are cut next to these characters alone.
_MARKS = frozenset("。！？、…—（）「」『』【】《》〈〉“”!?()[]{}<>=/\\\"+*|&%$#@~^")
#: Boundaries too, but not between two letters or digits: "3.5", "don’t".
_LOOSE_MARKS = frozenset(",.;:，；：·‘’")
#: Shorter pieces are headings and list numbers: a page has those many times.
_MIN_PIECE = 8
#: How long a term gets, a Chinese character counting twice, and all of them
#: together, escaped.
_TERM_WIDTH = 32
_MAX_FRAGMENT = 500
_SPARE_TERMS = 5
_SENTENCE_END = frozenset("。！？!?.…")
_CLOSERS = "\"'”’」』》）)]"
#: A page shows a bare address its own way: shortened, or as a card.
_ADDRESS = re.compile(r"://|www\.")


def _is_wide(ch: str) -> bool:
    from .rag.text import is_cjk  # the package imports this module

    return is_cjk(ch) or "\u3000" <= ch <= "\u303f" or "\uff00" <= ch <= "\uffef"


def _is_unspaced(ch: str) -> bool:
    """Written without spaces between words, which Korean is not."""
    return _is_wide(ch) and not "\uac00" <= ch <= "\ud7af"


def _width_of(text: str) -> int:
    return sum(2 if _is_wide(ch) else 1 for ch in text)


def _ends_sentence(line: str) -> bool:
    """``他说：“好。”`` ends one as well."""
    return line.rstrip(_CLOSERS)[-1:] in _SENTENCE_END


def _lines_of(text: str) -> list[str]:
    """What was one line on the page, as far as the text still tells.

    In what was saved before 0.10 the lines are joined by a space the page does
    not have: that is any space after a sentence, and any space next to Chinese.
    Next to Chinese it can also be a formula or a picture that was left out.
    """
    return [part for line in text.split("\n") for part in _parts_of(line.split())]


def _parts_of(words: list[str]) -> list[str]:
    lines: list[str] = []
    line = ""
    for word in words:
        if line and (_is_unspaced(line[-1]) or _is_unspaced(word[0]) or _ends_sentence(line)):
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}" if line else word
    if line:
        lines.append(line)
    return lines


def _is_boundary(text: str, i: int) -> bool:
    """Is the place in front of ``text[i]`` a word boundary, whatever the dictionary says?"""
    if i <= 0 or i >= len(text):
        return True
    a, b = text[i - 1], text[i]
    if a == " " or b == " " or a in _MARKS or b in _MARKS:
        return True
    return (a in _LOOSE_MARKS and _is_wide(b)) or (b in _LOOSE_MARKS and _is_wide(a))


def _term_of(line: str, *, from_end: bool = False) -> str:
    """The beginning of a line (or its end) as a term.

    About ``_TERM_WIDTH``, cut at a boundary, longer when the first one is
    further on.
    """
    n = len(line)
    best = width = 0
    for k in range(1, n + 1):
        width += 2 if _is_wide(line[n - k if from_end else k - 1]) else 1
        if width > (_TERM_WIDTH if best >= _MIN_PIECE else _TERM_WIDTH * 3):
            break
        if _is_boundary(line, n - k if from_end else k):
            best = k
    if best < _MIN_PIECE:
        best = min(n, _TERM_WIDTH // 2)
    return (line[n - best :] if from_end else line[:best]).strip()


def text_fragment(text: str) -> str:
    """Build a ``:~:text=`` fragment that scrolls to and highlights ``text``.

    The first directive is ``start,end``, so all of the passage lights up. After
    it come a few sentences of the passage alone: a browser goes to the first
    directive it can find, and the text cannot say everything about the page (a
    heading run into its paragraph, a formula left out).

    Browsers without text-fragment support ignore an unknown fragment and land
    on the page normally, so the result is always safe to append.
    """
    text = text or ""
    whole = " ".join(text.split())
    if len(whole) < _MIN_PIECE:
        return ""
    lines = [line for line in _lines_of(text) if len(line) >= _MIN_PIECE]
    lines = [line for line in lines if not _ADDRESS.search(line)] or lines or [whole]

    start = _escape_fragment(_term_of(lines[0]))
    end = _escape_fragment(_term_of(lines[-1], from_end=True))
    short = len(lines) == 1 and _width_of(lines[0]) <= _TERM_WIDTH
    terms = [start if short or start == end else f"{start},{end}"]
    # The end of a sentence is the safer one: a heading runs into its beginning.
    by_width = sorted(lines, key=_width_of, reverse=True)
    spare = [_term_of(line, from_end=True) for line in by_width if _ends_sentence(line)]
    spare += [_term_of(line) for line in by_width if not _ends_sentence(line)]
    length = len(terms[0])
    for term in map(_escape_fragment, spare):
        if len(terms) > _SPARE_TERMS:
            break
        if term in terms or length + len(term) > _MAX_FRAGMENT:
            continue
        terms.append(term)
        length += len(term)
    return ":~:text=" + "&text=".join(terms)


#: Query parameters that already carry a start time. A link to a stored URL
#: that was saved mid-video (``…&t=95s``) must not end up with two of them.
_TIME_PARAMS = frozenset({"t", "start"})


def with_timestamp(url: str, value: str) -> str:
    """``url`` with its start-time parameter set to ``t=value``.

    Works on the raw string — splitting on ``&``, never re-encoding — so every
    other parameter survives byte for byte and the JavaScript port
    (``withTimestamp`` in ``extension/core/deeplink.js``) can match it
    exactly. The fragment, if any, stays at the end where it belongs.
    """
    base, hash_mark, fragment = url.partition("#")
    path, _, query = base.partition("?")
    kept = [part for part in query.split("&") if part and part.split("=", 1)[0] not in _TIME_PARAMS]
    kept.append(f"t={value}")
    return f"{path}?{'&'.join(kept)}{hash_mark}{fragment}"


@dataclass(slots=True)
class Segment:
    """One timed slice of a transcript / subtitle track."""

    text: str
    start: float = 0.0
    end: float = 0.0

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


@dataclass(slots=True)
class Comment:
    """One top-level comment thread, with its best replies folded in.

    Threads are kept whole rather than split per reply: a reply like "其实是反
    过来的" is meaningless without the comment it answers, and splitting them
    would produce two chunks that each retrieve badly.
    """

    text: str
    author: str = ""
    likes: int = 0
    replies: list[str] = field(default_factory=list)

    def as_passage(self) -> str:
        parts = [self.text.strip()]
        for reply in self.replies:
            reply = reply.strip()
            if reply:
                parts.append(f"↳ {reply}")
        return "\n".join(parts)


#: Item lifecycle. ``digested`` and ``muted`` both stop an item from firing;
#: the difference is what the user meant, and only ``digested`` counts as the
#: product actually having worked.
STATUS_ACTIVE = "active"
STATUS_DIGESTED = "digested"
STATUS_MUTED = "muted"
STATUSES = (STATUS_ACTIVE, STATUS_DIGESTED, STATUS_MUTED)


@dataclass(slots=True)
class SavedItem:
    """Something the user bookmarked in a source app."""

    source: str
    source_id: str
    title: str
    url: str
    author: str = ""
    author_id: str = ""
    description: str = ""
    thumbnail: str = ""
    duration: int = 0
    published_at: float = 0.0
    saved_at: float = 0.0
    folder: str = ""
    lang: str = ""
    tags: list[str] = field(default_factory=list)
    extra: dict[str, Any] = field(default_factory=dict)
    #: One of :data:`STATUSES`. Set by the user, never by ingest.
    status: str = STATUS_ACTIVE
    #: The user's own tags, kept separate from the platform's ``tags`` so a
    #: re-sync can overwrite platform metadata without destroying their work.
    user_tags: list[str] = field(default_factory=list)
    note: str = ""
    #: '' | 'captions' | 'whisper' | 'capture' | 'none' — where the body came from.
    transcript_source: str = ""
    #: One of :data:`MEDIA_KINDS`. Defaults to video because every item that
    #: existed before posts were supported is one, which makes the column a
    #: pure additive migration with no backfill.
    media_kind: str = MEDIA_VIDEO

    @property
    def id(self) -> str:
        return make_item_id(self.source, self.source_id)

    @property
    def is_post(self) -> bool:
        return self.media_kind == MEDIA_POST

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["id"] = self.id
        return data


@dataclass(slots=True)
class Chunk:
    """A retrievable slice of an item's content."""

    item_id: str
    ordinal: int
    text: str
    start: float = 0.0
    end: float = 0.0
    kind: str = "transcript"  # transcript | description | title
    id: str = ""

    def __post_init__(self) -> None:
        if not self.id:
            self.id = make_chunk_id(self.item_id, self.ordinal, self.text)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class Hit:
    """A retrieval result: a chunk, its parent item, and why it surfaced."""

    chunk: Chunk
    item: SavedItem
    score: float
    dense_score: float = 0.0
    lexical_score: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": round(self.score, 5),
            "dense_score": round(self.dense_score, 5),
            "lexical_score": round(self.lexical_score, 5),
            "chunk": self.chunk.to_dict(),
            "item": self.item.to_dict(),
        }


@dataclass(slots=True)
class ItemHit:
    """Item-level result after aggregating its best chunks."""

    item: SavedItem
    score: float
    chunks: list[Chunk] = field(default_factory=list)
    timestamps: list[float] = field(default_factory=list)
    #: 0..1 estimate of "is this actually about the same thing?", independent of
    #: corpus size. ``score`` orders results; ``confidence`` decides whether the
    #: popup is allowed to fire at all.
    confidence: float = 0.0

    def deep_link(self) -> str:
        """URL that jumps straight to the most relevant part of the item.

        A video has a timeline, so the link carries a timestamp. A post has no
        timeline but it does have the text itself, so the link carries a text
        fragment that scrolls to and highlights the matching passage — the same
        promise ("go to the exact spot"), honoured with what the medium offers.
        """
        if self.item.is_post:
            return self._post_link()
        return self._video_link()

    def _video_link(self) -> str:
        if not self.timestamps:
            return self.item.url
        seconds = int(max(0.0, self.timestamps[0]))
        if seconds <= 0:
            return self.item.url
        value = f"{seconds}" if self.item.source == "bilibili" else f"{seconds}s"
        return with_timestamp(self.item.url, value)

    def _post_link(self) -> str:
        from .sites import app_route

        chunk = self._anchor_chunk()
        route = app_route(self.item.url)
        base = self.item.url.split("#", 1)[0] + (f"#{route}" if route else "")
        if chunk is None:
            return base
        fragment = text_fragment(chunk.text)
        if not fragment:
            return base
        # The directive may follow an existing fragment, so an app route stays.
        return f"{base}{fragment}" if route else f"{base}#{fragment}"

    def _anchor_chunk(self) -> Chunk | None:
        """The chunk whose text the deep link should scroll to.

        Body text is preferred over a comment: a comment often sits behind a
        "show more" control, so a fragment pointing at one silently fails to
        match, whereas body text is on the page as soon as it loads.
        """
        fallback: Chunk | None = None
        for chunk in self.chunks:
            if chunk.kind == "title":
                continue
            if chunk.kind == "comment":
                fallback = fallback or chunk
                continue
            return chunk
        return fallback

    def to_dict(self) -> dict[str, Any]:
        return {
            "score": round(self.score, 5),
            "confidence": round(self.confidence, 4),
            "item": self.item.to_dict(),
            "deep_link": self.deep_link(),
            "chunks": [c.to_dict() for c in self.chunks],
            "timestamps": self.timestamps,
        }


@dataclass(slots=True)
class Context:
    """What the user is looking at right now, in the source app."""

    source: str = ""
    source_id: str = ""
    title: str = ""
    author: str = ""
    description: str = ""
    tags: list[str] = field(default_factory=list)
    url: str = ""

    def as_query(self) -> str:
        parts = [self.title, self.author, " ".join(self.tags), self.description[:600]]
        return "\n".join(p for p in parts if p).strip()

    def title_query(self) -> str:
        return self.title.strip()
