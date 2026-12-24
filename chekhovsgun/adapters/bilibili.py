"""Bilibili adapter: 收藏夹 (favourite folders), 稍后再看, and CC/AI subtitles.

Bilibili has no public API programme, so this talks to the same web endpoints
the site itself uses, authenticated with the ``SESSDATA`` cookie you can copy
out of a logged-in browser. Two practical consequences shape the code:

* most endpoints now require a **WBI signature** (see :mod:`.wbi`);
* the subtitle endpoint returns nothing at all for anonymous callers, so a
  cookie is mandatory for transcripts even on public videos.

Both AI-generated and human ("CC") subtitle tracks are accepted; human tracks
are preferred when both exist.
"""

from __future__ import annotations

import logging
import re
from typing import Any, Iterable, Iterator
from urllib.parse import urlsplit

from ..config import Config
from ..http import HttpClient, HttpError
from ..models import Comment, SavedItem, Segment
from .base import AdapterError, AuthExpired, ContentUnavailable, SourceAdapter
from .wbi import NAV_URL, WbiSigner

log = logging.getLogger(__name__)

API = "https://api.bilibili.com"
VIDEO_URL = "https://www.bilibili.com/video/{bvid}"

#: Visitors outside mainland China get a locale segment first: /zh-Hans/video/BV….
_LOCALE = r"(?:[a-z]{2}(?:-[A-Za-z]{2,4})?/)?"
_URL_PATTERNS = (
    re.compile(r"bilibili\.com/" + _LOCALE + r"video/(BV[0-9A-Za-z]{10})"),
    re.compile(r"bilibili\.com/" + _LOCALE + r"(?:list|medialist)/[^?#]*\?(?:[^#]*&)?bvid=(BV[0-9A-Za-z]{10})"),
    re.compile(r"bilibili\.com/" + _LOCALE + r"video/(av\d+)", re.IGNORECASE),
    re.compile(r"bilibili\.com/" + _LOCALE + r"bangumi/play/(ep\d+|ss\d+)", re.IGNORECASE),
)

#: fav-folder媒体类型: 2=视频稿件, 12=音频, 21=视频合集
MEDIA_TYPE_VIDEO = 2


def _https(url: str) -> str:
    """Bilibili returns protocol-relative URLs (``//i0.hdslb.com/...``)."""
    if url.startswith("//"):
        return "https:" + url
    return url


def _safe_subtitle_url(raw: str) -> str:
    """Allow only HTTPS subtitle files on Bilibili's own hosts (mirrors ``enrich.js``)."""
    url = _https((raw or "").strip())
    if not url:
        return ""
    try:
        parts = urlsplit(url)
    except ValueError:
        return ""
    host = (parts.hostname or "").lower()
    allowed = (
        host == "hdslb.com"
        or host.endswith(".hdslb.com")
        or host == "bilibili.com"
        or host.endswith(".bilibili.com")
    )
    return url if parts.scheme == "https" and allowed else ""


class BilibiliAdapter(SourceAdapter):
    name = "bilibili"
    label = "哔哩哔哩"
    hosts = ("bilibili.com", "www.bilibili.com", "m.bilibili.com", "b23.tv")

    def __init__(self, config: Config) -> None:
        super().__init__(config)
        self.settings = config.bilibili
        self._client = HttpClient(
            headers={
                "User-Agent": config.user_agent,
                "Referer": "https://www.bilibili.com/",
                "Origin": "https://www.bilibili.com",
                "Accept": "application/json, text/plain, */*",
                "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
                "Cookie": self.settings.cookie_header(),
            },
            timeout=config.request_timeout,
            min_interval=0.4,  # Bilibili is quick to throttle; stay under ~3 req/s
        )
        # Subtitle JSON lives on public CDN hosts that need no session cookie;
        # keep SESSDATA/bili_jct off those requests.
        self._cdn_client = HttpClient(
            headers={
                "User-Agent": config.user_agent,
                "Referer": "https://www.bilibili.com/",
                "Accept": "application/json, text/plain, */*",
            },
            timeout=config.request_timeout,
            min_interval=0.1,
        )
        self._signer = WbiSigner(self._fetch_nav)
        self._uid: str = self.settings.dedeuserid

    def close(self) -> None:
        self._client.close()
        self._cdn_client.close()

    # ------------------------------------------------------------- capability
    @property
    def configured(self) -> bool:
        return self.settings.configured

    def setup_hint(self) -> str:
        if self.settings.configured:
            return ""
        return (
            "还没填 B 站登录信息：在仪表盘「收进来」下面的「填写 B 站、YouTube 登录信息」里填 SESSDATA（和 UID），"
            "或在 config.toml 的 [bilibili] 里写 sessdata = \"…\"。"
            "SESSDATA 在已登录的 bilibili.com 页面按 F12 → Application → Cookies 里复制。"
        )

    def relogin_hint(self) -> str:
        return "B 站登录已过期，请重新复制 SESSDATA（在仪表盘「收进来」下面的「填写 B 站、YouTube 登录信息」里更新）"

    # ------------------------------------------------------------------- HTTP
    def _fetch_nav(self) -> dict:
        return self._client.get_json(NAV_URL)

    def _get(self, path: str, params: dict[str, Any] | None = None, *, sign: bool = False) -> Any:
        params = dict(params or {})
        if sign:
            params = self._signer.sign(params)
        payload = self._client.get_json(f"{API}{path}", params=params)
        code = payload.get("code", 0)
        if code == 0:
            return payload.get("data")
        if code == -101:
            raise AuthExpired(
                f"B 站拒绝了 {path}（code {code}：{payload.get('message', '')}）。"
                "SESSDATA 可能没填或已失效，请重新登录。"
            )
        if code in (-400, -403, 22115):
            raise AdapterError(
                f"B 站拒绝了 {path}（code {code}：{payload.get('message', '')}）。"
                "SESSDATA 可能没填或已失效，请重新登录。"
            )
        raise AdapterError(f"Bilibili {path} failed: code={code} {payload.get('message', '')}")

    # -------------------------------------------------------------- user & mid
    def uid(self) -> str:
        """Resolve the account id, from config or from ``nav``."""
        if self._uid:
            return self._uid
        data = self._fetch_nav().get("data") or {}
        mid = data.get("mid")
        if not mid:
            raise AuthExpired(
                "无法确定 B 站账号 uid：请填写 UID，或检查 SESSDATA 是否已失效。"
            )
        self._uid = str(mid)
        return self._uid

    # ---------------------------------------------------------------- folders
    def list_folders(self) -> list[dict[str, Any]]:
        """Every favourite folder the user created, plus 稍后再看 as a pseudo-folder."""
        data = self._get("/x/v3/fav/folder/created/list-all", {"up_mid": self.uid()}) or {}
        folders = [
            {"id": str(entry["id"]), "title": entry.get("title", ""), "count": entry.get("media_count", 0)}
            for entry in (data.get("list") or [])
        ]
        folders.append({"id": "toview", "title": "稍后再看", "count": 0})
        return folders

    def _target_folders(self) -> list[dict[str, Any]]:
        folders = self.list_folders()
        wanted = {str(f) for f in self.settings.folders}
        if not wanted:
            return [f for f in folders if f["id"] != "toview"] + [
                f for f in folders if f["id"] == "toview"
            ]
        return [f for f in folders if f["id"] in wanted or f["title"] in wanted]

    # ----------------------------------------------------------------- listing
    def list_saved(self, *, limit: int | None = None) -> Iterable[SavedItem]:
        budget = limit
        seen: set[str] = set()
        for folder in self._target_folders():
            # The listing helpers are generators: a bad page (-403 on a
            # private folder, -352 risk control on page 7) raises while we
            # iterate, not when we call them. Iterating inside the try is what
            # lets one broken folder be skipped instead of ending the sync.
            # Not every refusal arrives as a JSON error code: risk control can
            # also answer HTTP 412 (HttpError) or an HTML page (ValueError from
            # the JSON parse), and those must skip one folder, not the rest.
            try:
                if folder["id"] == "toview":
                    entries = self._list_toview(budget)
                else:
                    entries = self._list_folder(folder["id"], budget)
                for media in entries:
                    item = self._to_item(media, folder["title"])
                    if item is None or item.source_id in seen:
                        continue
                    seen.add(item.source_id)
                    yield item
                    if budget is not None:
                        budget -= 1
                        if budget <= 0:
                            return
            except (AdapterError, HttpError, ValueError) as exc:
                name = folder.get("title") or folder["id"]
                log.warning("skipping folder %s: %s", name, exc)
                self.note_problem(
                    f"跳过收藏夹 {name}：{exc}", auth=isinstance(exc, AuthExpired)
                )
                continue

    def _list_folder(self, media_id: str, limit: int | None) -> Iterator[dict]:
        page = 1
        fetched = 0
        while True:
            data = self._get(
                "/x/v3/fav/resource/list",
                {
                    "media_id": media_id,
                    "pn": page,
                    "ps": 20,
                    "keyword": "",
                    "order": "mtime",
                    "type": 0,
                    "tid": 0,
                    "platform": "web",
                },
                sign=True,
            ) or {}
            medias = data.get("medias") or []
            for media in medias:
                yield media
                fetched += 1
                if limit and fetched >= limit:
                    return
            if not data.get("has_more") or not medias:
                return
            page += 1
            if page > 200:  # hard stop: 4000 items is well past any real folder
                return

    def _list_toview(self, limit: int | None) -> Iterator[dict]:
        data = self._get("/x/v2/history/toview") or {}
        for index, media in enumerate(data.get("list") or []):
            if limit and index >= limit:
                return
            yield media

    def _to_item(self, media: dict, folder: str) -> SavedItem | None:
        bvid = media.get("bvid") or media.get("bv_id") or ""
        if not bvid:
            return None
        # A favourite whose video was deleted or taken down stays in the
        # folder as a husk: ``attr`` 9 (removed by the uploader) or 1 (taken
        # down), and the title "已失效视频". Indexing it would put a
        # contentless title in the library that can only ever produce a dead
        # link. Only the documented codes count: an unknown flag on a live
        # video must not make a bookmark vanish.
        if int(media.get("attr", 0) or 0) in (1, 9) or media.get("title") == "已失效视频":
            return None
        media_type = media.get("type", MEDIA_TYPE_VIDEO)
        upper = media.get("upper") or media.get("owner") or {}
        cid = (media.get("ugc") or {}).get("first_cid") or media.get("cid") or 0
        return SavedItem(
            source=self.name,
            source_id=bvid,
            title=media.get("title", ""),
            url=VIDEO_URL.format(bvid=bvid),
            author=upper.get("name", ""),
            author_id=str(upper.get("mid", "")),
            description=media.get("intro", "") or media.get("desc", ""),
            thumbnail=_https(media.get("cover", "") or media.get("pic", "")),
            duration=int(media.get("duration", 0) or 0),
            published_at=float(media.get("pubtime", 0) or media.get("pubdate", 0) or 0),
            saved_at=float(media.get("fav_time", 0) or media.get("add_at", 0) or 0),
            folder=folder,
            lang="zh",
            tags=[],
            extra={
                "aid": media.get("id") or media.get("aid") or 0,
                "cid": cid,
                "pages": media.get("page", 1),
                "media_type": media_type,
            },
        )

    # -------------------------------------------------------------- transcript
    def _video_view(self, bvid: str) -> dict:
        return self._get("/x/web-interface/view", {"bvid": bvid}) or {}

    def fetch_content(self, item: SavedItem) -> Iterator[Segment]:
        if not self.settings.sessdata:
            raise AdapterError("Bilibili subtitles require SESSDATA")

        aid = item.extra.get("aid") or 0
        cid = item.extra.get("cid") or 0
        if not cid or not aid:
            view = self._video_view(item.source_id)
            aid = view.get("aid", aid)
            cid = view.get("cid", cid)
            if not item.description:
                item.description = view.get("desc", "")
            # Cache it so a re-sync does not pay for this round trip again.
            item.extra["aid"], item.extra["cid"] = aid, cid
        if not cid:
            raise AdapterError(f"no cid for {item.source_id}")

        player = self._get(
            "/x/player/wbi/v2",
            {"aid": aid, "cid": cid, "bvid": item.source_id},
            sign=True,
        ) or {}
        tracks = ((player.get("subtitle") or {}).get("subtitles")) or []
        if not tracks:
            raise ContentUnavailable("no subtitle track (neither CC nor AI) for this video")

        track = self._pick_track(tracks)
        raw_url = track.get("subtitle_url") or track.get("subtitle_url_v2") or ""
        if not raw_url:
            raise AdapterError("subtitle track has no url")
        url = _safe_subtitle_url(raw_url)
        if not url:
            raise AdapterError(f"subtitle url not on a bilibili host: {raw_url}")

        payload = self._cdn_client.get_json(url)
        return iter(self._parse_body(payload))

    @staticmethod
    def _pick_track(tracks: list[dict]) -> dict:
        """Human Chinese > human anything > AI Chinese > AI anything."""

        def rank(track: dict) -> tuple[int, int]:
            lan = str(track.get("lan", "")).lower()
            is_ai = int(track.get("ai_status", 0) or 0) != 0 or lan.startswith("ai-")
            chinese = 0 if lan.startswith(("zh", "ai-zh")) else 1
            return (1 if is_ai else 0, chinese)

        return min(tracks, key=rank)

    @staticmethod
    def _parse_body(payload: dict) -> list[Segment]:
        segments: list[Segment] = []
        for row in (payload or {}).get("body", []):
            content = (row.get("content") or "").strip()
            if not content:
                continue
            segments.append(
                Segment(
                    text=content,
                    start=float(row.get("from", 0.0) or 0.0),
                    end=float(row.get("to", 0.0) or 0.0),
                )
            )
        return segments

    # ---------------------------------------------------------------- comments
    def fetch_comments(self, item: SavedItem) -> Iterator[Comment]:
        """Top comment threads, hottest first.

        Bilibili comment sections are unusually load-bearing: corrections, the
        prerequisite the UP skipped, and timestamp navigation all live there
        rather than in the video. ``mode=3`` asks for the hot ranking, which is
        what makes a 15-comment cap enough.
        """
        settings = self.config.comments
        if not settings.enabled:
            return iter(())

        aid = item.extra.get("aid") or 0
        if not aid:
            view = self._video_view(item.source_id)
            aid = view.get("aid", 0)
            item.extra["aid"] = aid
        if not aid:
            raise AdapterError(f"no aid for {item.source_id}")

        data = self._get(
            "/x/v2/reply/wbi/main",
            {"oid": aid, "type": 1, "mode": 3, "ps": 20, "next": 0, "plat": 1},
            sign=True,
        ) or {}
        return iter(self._parse_replies(data.get("replies") or [], settings))

    @staticmethod
    def _parse_replies(replies: list[dict], settings) -> list[Comment]:
        out: list[Comment] = []
        for entry in replies:
            content = ((entry.get("content") or {}).get("message") or "").strip()
            likes = int(entry.get("like", 0) or 0)
            if len(content) < settings.min_chars or likes < settings.min_likes:
                continue
            sub: list[str] = []
            if settings.include_replies:
        # Replies get a lower length floor than top-level comments. A reply is
        # corroboration or correction and is often terse — "对，是 O(n²) 不是
        # O(n)" is three words and the single most useful line in the thread —
        # whereas a short *top-level* comment is almost always noise.
                reply_floor = max(6, settings.min_chars // 2)
                for child in (entry.get("replies") or [])[: settings.max_replies_per_thread]:
                    text = ((child.get("content") or {}).get("message") or "").strip()
                    if len(text) >= reply_floor:
                        sub.append(text)
            out.append(
                Comment(
                    text=content,
                    author=((entry.get("member") or {}).get("uname") or ""),
                    likes=likes,
                    replies=sub,
                )
            )
        out.sort(key=lambda c: -c.likes)
        return out[: settings.max_per_item]

    # --------------------------------------------------------------- URL match
    @classmethod
    def parse_url(cls, url: str) -> str:
        if not url:
            return ""
        for pattern in _URL_PATTERNS:
            match = pattern.search(url)
            if match:
                return match.group(1)
        return ""
