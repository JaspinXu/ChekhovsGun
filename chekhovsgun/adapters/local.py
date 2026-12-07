"""A file-backed adapter: import saves from JSON/JSONL/CSV, or a list of URLs.

This is the escape hatch. It covers Google Takeout exports, a hand-kept reading
list, a scraper someone wrote for a third app — and it is what ``chekhovsgun
demo`` uses to give a brand-new clone something to retrieve against.
"""

from __future__ import annotations

import csv
import hashlib
import json
import time
from pathlib import Path
from typing import Iterable, Iterator

from ..config import Config
from ..models import MEDIA_VIDEO, Comment, SavedItem, Segment
from .base import PLACEHOLDER_FIELDS, AdapterError, SourceAdapter

_FIELD_ALIASES = {
    "title": ("title", "name", "video_title"),
    "url": ("url", "link", "video_url", "href", "titleUrl"),
    "author": ("author", "channel", "uploader", "up", "owner"),
    "description": ("description", "desc", "intro", "summary", "note", "notes"),
    "folder": ("folder", "playlist", "collection", "category"),
    "thumbnail": ("thumbnail", "cover", "image", "pic"),
}


def _tags(value: object) -> list[str]:
    """Tags from JSON (a list) or CSV (one comma-separated string)."""
    if isinstance(value, str):
        parts = value.replace("，", ",").split(",")
    elif isinstance(value, (list, tuple)):
        parts = [str(part) for part in value if part is not None]
    else:
        return []
    return [part.strip() for part in parts if part.strip()]


def _pick(row: dict, field: str) -> str:
    for alias in _FIELD_ALIASES[field]:
        value = row.get(alias)
        if value:
            return str(value).strip()
    return ""


def _takeout(row: dict) -> dict:
    """Normalise Google Takeout rows (playlist CSV, watch-history JSON).

    The playlist CSV has only a ``Video ID``; watch history has ``titleUrl``,
    a "Watched " title prefix and the channel in ``subtitles``.
    """
    row = dict(row)
    video_id = str(row.get("Video ID") or row.get("video id") or "").strip()
    if video_id and not row.get("url"):
        row["url"] = f"https://www.youtube.com/watch?v={video_id}"
    title = row.get("title")
    if row.get("titleUrl") and isinstance(title, str):
        for prefix in ("Watched ", "已观看 "):
            if title.startswith(prefix):
                row["title"] = title[len(prefix):]
    subtitles = row.get("subtitles")
    if not row.get("author") and isinstance(subtitles, list) and subtitles and isinstance(subtitles[0], dict):
        row["author"] = subtitles[0].get("name", "")
    return row


class LocalFileAdapter(SourceAdapter):
    name = "local"
    label = "本地导入 / Local import"

    def __init__(self, config: Config, path: str | Path | None = None, source: str = "local") -> None:
        super().__init__(config)
        self.path = Path(path).expanduser() if path else None
        self.name = source or "local"

    @property
    def configured(self) -> bool:
        return self.path is not None and self.path.exists()

    def setup_hint(self) -> str:
        return "Pass a .json / .jsonl / .csv / .txt file of saved items."

    def _rows(self) -> Iterator[dict]:
        if self.path is None or not self.path.exists():
            raise AdapterError(f"import file not found: {self.path}")
        suffix = self.path.suffix.lower()
        # utf-8-sig: Excel's "CSV UTF-8" starts with a BOM that would rename the first column.
        text = self.path.read_text(encoding="utf-8-sig")
        if suffix == ".jsonl":
            for line in text.splitlines():
                line = line.strip()
                if line:
                    yield json.loads(line)
        elif suffix == ".json":
            data = json.loads(text)
            rows = data if isinstance(data, list) else data.get("items", [])
            yield from rows
        elif suffix == ".csv":
            yield from csv.DictReader(text.splitlines())
        else:  # a plain list of URLs
            for line in text.splitlines():
                line = line.strip()
                if line and not line.startswith("#"):
                    yield {"url": line, "title": line}

    def list_saved(self, *, limit: int | None = None) -> Iterable[SavedItem]:
        from . import identify_url  # local import to avoid a circular import

        for index, row in enumerate(self._rows()):
            if limit and index >= limit:
                return
            row = _takeout(row)
            url = _pick(row, "url")
            # identify_url names the site for a post link too, so a plain list of
            # Zhihu URLs imports as Zhihu posts rather than an undifferentiated
            # "local" blob — and lands with the right media_kind for deep links.
            source, source_id, media_kind = identify_url(url)
            transcript = row.get("transcript") or row.get("segments") or []
            comments = row.get("comments") or []
            title = _pick(row, "title")
            if not (url or title or row.get("id") or transcript):
                # An unrecognised layout would otherwise import as untitled "Item N".
                self.note_problem(
                    f"第 {index + 1} 行没有链接也没有标题，已跳过（认得的列名：url、title、link、Video ID、titleUrl 等）"
                )
                continue
            given = {
                # A plain list of links gives each url as its own title.
                "title": "" if title == url else title,
                "author": _pick(row, "author"),
                "description": _pick(row, "description"),
                "thumbnail": _pick(row, "thumbnail"),
                "folder": _pick(row, "folder"),
                "duration": int(row.get("duration", 0) or 0),
                "saved_at": float(row.get("saved_at", 0) or 0),
                "tags": _tags(row.get("tags")),
            }
            # What the row lacks is blank or made up below (the url as title,
            # the file name as folder, now as the save time): fine for a new
            # item, but it must not replace what the library already holds for
            # a link it has (see PLACEHOLDER_FIELDS).
            missing = [name for name, value in given.items() if not value]
            yield SavedItem(
                source=source or self.name,
                source_id=source_id or str(row.get("id") or "") or self._fallback_id(row, title),
                media_kind=str(row.get("media_kind") or media_kind or MEDIA_VIDEO),
                title=title or f"Item {index + 1}",
                url=url,
                author=given["author"],
                description=given["description"],
                thumbnail=given["thumbnail"],
                folder=given["folder"] or (self.path.stem if self.path else ""),
                duration=given["duration"],
                saved_at=given["saved_at"] or time.time(),
                tags=given["tags"],
                extra={
                    **({"transcript": transcript} if transcript else {}),
                    **({"comments": comments} if comments else {}),
                    **({PLACEHOLDER_FIELDS: missing} if missing else {}),
                },
            )

    def _fallback_id(self, row: dict, title: str) -> str:
        """A stable id for a row with neither a url nor an id of its own.

        Derived from the file and the row's content, never from its position:
        a positional id makes row 0 of every imported file the *same* item, so
        importing a second file silently replaced the first file's row 0 —
        and the status and note the user had set on it moved to a stranger.
        The whole row counts, so two notes that share a title but not a body
        stay two items; two identical rows are one.
        """
        stem = self.path.stem if self.path else ""
        row_text = json.dumps(row, sort_keys=True, ensure_ascii=False, default=str)
        basis = "\x1f".join((stem, title, row_text))
        return f"{self.name}-{hashlib.sha1(basis.encode('utf-8')).hexdigest()[:12]}"

    def fetch_comments(self, item: SavedItem) -> Iterator[Comment]:
        for row in item.extra.get("comments") or []:
            if isinstance(row, str):
                yield Comment(text=row)
            else:
                yield Comment(
                    text=str(row.get("text", "")),
                    author=str(row.get("author", "")),
                    likes=int(row.get("likes", 0) or 0),
                    replies=[str(r) for r in (row.get("replies") or [])],
                )

    def fetch_content(self, item: SavedItem) -> Iterator[Segment]:
        rows = item.extra.get("transcript") or []
        for row in rows:
            if isinstance(row, str):
                yield Segment(text=row)
            else:
                start = float(row.get("start", 0.0) or 0.0)
                yield Segment(
                    text=str(row.get("text", "")),
                    start=start,
                    end=float(row.get("end", start + float(row.get("duration", 0) or 0))),
                )
