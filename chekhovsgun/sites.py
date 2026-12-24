"""URL canonicalisation and site identity for everything that is not a video.

Two jobs, both of which have to happen before a page can be stored or matched:

**Canonicalisation.** The same Zhihu answer reached from the feed, from search
and from a share sheet carries three different query strings. Without stripping
them the library accumulates three copies of one answer, and the "you already
saved this" popup fires on the very page the user is looking at — the most
annoying failure this product has.

**Identification.** The live side needs a stable id for whatever page the user
is on, *including* pages from sites this project has never heard of. Known post
sites get a readable id derived from their URL shape; everything else falls back
to a hash of the canonical URL under the ``web`` source. The point is that
``relate`` degrades to "match on the page's text" instead of refusing to answer,
which is also what makes a future mobile client possible: it can POST any URL.

Video sites are deliberately absent. Their ids belong to their adapters, which
already parse them, and :func:`chekhovsgun.adapters.identify_url` consults those
first.
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Callable
from urllib.parse import parse_qsl, quote, unquote_plus, urlencode, urlsplit, urlunsplit

MEDIA_VIDEO = "video"
MEDIA_POST = "post"

#: Query parameters that never change which page you land on. Anything matching
#: one of the prefixes below is dropped too, which covers the ``utm_*`` family
#: and Bilibili's ever-growing ``spm_*`` / ``share_*`` telemetry.
_JUNK_PARAMS = frozenset(
    {
        "from", "from_source", "from_spmid", "seid", "vd_source", "unique_k",
        "referrer", "refer", "ref", "ref_src", "ref_url", "hmsr", "hmpl", "hmcu",
        "hmkw", "hmci", "bbid", "ts", "timestamp", "_trigger", "sharer_shareid",
        "sharer_sharetime", "scene", "click_id", "gclid", "fbclid", "msclkid",
        "igshid", "si", "feature", "app", "utm", "channel", "track_id",
        "xhsshare", "appuid", "apptime", "shareRedId", "utm_content",
        # TikTok's web player and Douyin's search add these to every link.
        "is_from_webapp", "sender_device", "is_copy_url", "enter_from", "previous_page",
    }
)
_JUNK_PREFIXES = ("utm_", "spm_", "share_", "from_", "hm_", "wx", "_hsenc", "_hsmi")


_WECHAT_KEYS = ("__biz", "mid", "idx", "sn")


def _is_junk(key: str) -> bool:
    lowered = key.lower()
    return lowered in _JUNK_PARAMS or lowered.startswith(_JUNK_PREFIXES)


def without_tracking(url: str) -> str:
    """The address as visited, minus the tracking parameters listed above.

    Unlike ``canonical_url`` nothing else changes: scheme, host, port, path,
    the spelling and order of the parameters kept, and the fragment. Bilibili's
    ``vd_source`` is tied to the signed-in account; it has no business in an
    export or a shared link. Mirrors ``withoutTracking`` in ``core/sites.js``.
    """
    base, hash_mark, fragment = url.partition("#")
    path, question, query = base.partition("?")
    if not question:
        return url
    kept = [
        pair for pair in query.split("&")
        if pair and not _is_junk(unquote_plus(pair.split("=", 1)[0]))
    ]
    return path + ("?" + "&".join(kept) if kept else "") + hash_mark + fragment


#: What the WHATWG URL parser leaves unescaped in a fragment, so a route
#: canonicalises to the same string here as in the extension.
_FRAGMENT_SAFE = "!#$%&'()*+,-./:;=?@[\\]^_{|}~"


def app_route(url: str) -> str:
    """The route of a hash-routed app (``#/note/42``, ``#!/inbox``), or "".

    In such an app the fragment *is* the page, unlike an ordinary
    ``#comment-42`` anchor. Our own ``:~:text=`` directive is never part of it.
    """
    fragment = url.partition("#")[2].split(":~:", 1)[0]
    if fragment.lstrip("!").startswith("/") and fragment.lstrip("!/"):
        return fragment
    return ""


def canonical_url(url: str) -> str:
    """Strip tracking noise so the same page always produces the same string.

    Keeps the fragment out unless it is an app route: a ``#comment-42`` anchor
    is a position on a page, not a different page, and text-fragment deep
    links we generate later would otherwise round-trip back in as new items.
    """
    url = (url or "").strip()
    if not url:
        return ""
    if "://" not in url:
        url = f"https://{url}"
    try:
        parts = urlsplit(url)
    except ValueError:
        return url
    try:
        port = parts.port
    except ValueError:
        # "example.com:abc" — the JS port's `new URL()` rejects it and keeps
        # the raw string, so do the same rather than raising into a capture.
        return url
    host = (parts.hostname or "").lower()
    if host.startswith("www."):
        host = host[4:]
    # A non-default port is part of the identity; the default one is noise.
    netloc = host
    if port and port not in (80, 443):
        netloc = f"{host}:{port}"
    pairs = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if not _is_junk(k)]
    # A WeChat article is its __biz/mid/idx/sn; every other parameter is
    # per-session noise that gave one article a new identity per link.
    if host == "mp.weixin.qq.com" and parts.path == "/s" and any(k == "__biz" for k, _ in pairs):
        first = {}
        for k, v in parse_qsl(parts.query, keep_blank_values=True):
            first.setdefault(k, v)
        pairs = [(k, first[k]) for k in _WECHAT_KEYS if k in first]
    query = urlencode(pairs)
    path = parts.path.rstrip("/") or "/"
    route = quote(app_route(url), safe=_FRAGMENT_SAFE)
    return urlunsplit(("https", netloc, path, query, route))


def url_digest(url: str) -> str:
    return hashlib.sha1(canonical_url(url).encode("utf-8")).hexdigest()[:16]


# --------------------------------------------------------------------- sites
@dataclass(frozen=True, slots=True)
class Site:
    name: str
    label: str
    hosts: tuple[str, ...]
    media_kind: str
    #: A stable id from the canonical URL's path and host, or '' to fall back to a hash.
    identifier: Callable[[str, str], str] | None = None
    #: A query parameter that names the item when the path does not: Douyin
    #: plays a video over a feed at /jingxuan?modal_id=<id>.
    query_key: str = ""


def _re_id(pattern: str) -> Callable[..., str]:
    compiled = re.compile(pattern)

    def extract(path: str, host: str = "") -> str:
        match = compiled.search(path)
        return "-".join(g for g in match.groups() if g) if match else ""

    return extract


_question_path = _re_id(r"/questions/(\d+)")


def _question_id(path: str, host: str) -> str:
    """The question's number, with the site in front anywhere but Stack Overflow itself.

    Every Stack Exchange site numbers its questions from 1: question 4567 on
    Super User must not replace question 4567 on Math. Mirrors ``questionId``
    in ``core/sites.js``.
    """
    number = _question_path(path)
    return f"{host}-{number}" if number and host != "stackoverflow.com" else number


#: First path segments GitHub keeps for itself; anything else is an owner.
_GITHUB_RESERVED = (
    "about|account|apps|codespaces|collections|contact|customer-stories|dashboard|"
    "enterprise|enterprises|events|explore|features|github-copilot|issues|login|logout|"
    "marketplace|new|notifications|orgs|organizations|pricing|pulls|readme|resources|"
    "search|security|sessions|settings|signup|site|solutions|sponsors|stars|team|"
    "topics|trending|users"
)
_github_path = _re_id(
    rf"^/(?!(?:{_GITHUB_RESERVED})/)"
    r"(?:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/(?:issues|pull|discussions)/\d+)(?:/|$)"
    r"|([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$)"
)


def _github_id(path: str, host: str = "") -> str:
    """``owner/repo``, or ``owner/repo/issues/12`` for a thread; GitHub ignores case.

    A starred repository is its own page; anything deeper but a thread (a file,
    a branch) keeps the hashed address. Mirrors ``githubId`` in ``core/sites.js``.
    """
    return _github_path(path).lower()


#: Post-shaped sites worth naming. Anything absent still works — it just lands
#: under ``web`` with a hashed id and a generic label.
SITES: tuple[Site, ...] = (
    Site("zhihu", "知乎", ("zhihu.com", "zhuanlan.zhihu.com"), MEDIA_POST,
         _re_id(r"/(?:question/(\d+)/answer/(\d+)|p/(\d+)|pin/(\d+)|answer/(\d+))")),
    Site("xiaohongshu", "小红书", ("xiaohongshu.com", "rednote.com", "xhslink.com"), MEDIA_POST,
         # A note opened from a profile's 收藏 tab is /user/profile/<user>/<note>.
         _re_id(r"/(?:explore|discovery/item|item)/([0-9a-f]+)|/user/profile/[0-9a-f]+/([0-9a-f]+)")),
    Site("weibo", "微博", ("weibo.com", "m.weibo.cn"), MEDIA_POST,
         _re_id(r"/(?:detail|status)/(\w+)|/\d+/(\w+)$")),
    Site("wechat", "微信公众号", ("mp.weixin.qq.com",), MEDIA_POST, None),
    Site("juejin", "掘金", ("juejin.cn",), MEDIA_POST, _re_id(r"/post/(\d+)")),
    Site("csdn", "CSDN", ("blog.csdn.net", "csdn.net"), MEDIA_POST,
         _re_id(r"/article/details/(\d+)")),
    Site("jianshu", "简书", ("jianshu.com",), MEDIA_POST, _re_id(r"/p/(\w+)")),
    Site("douban", "豆瓣", ("douban.com",), MEDIA_POST,
         _re_id(r"/(?:note|topic|status)/(\d+)")),
    Site("segmentfault", "SegmentFault", ("segmentfault.com",), MEDIA_POST, None),
    Site("reddit", "Reddit", ("reddit.com", "old.reddit.com"), MEDIA_POST,
         _re_id(r"/comments/(\w+)")),
    Site("x", "X / Twitter", ("twitter.com", "x.com"), MEDIA_POST,
         _re_id(r"/status/(\d+)")),
    Site("medium", "Medium", ("medium.com",), MEDIA_POST, _re_id(r"-([0-9a-f]{8,})$")),
    Site("stackoverflow", "Stack Overflow", ("stackoverflow.com", "stackexchange.com", "superuser.com", "serverfault.com"),
         MEDIA_POST, _question_id),
    Site("github", "GitHub", ("github.com",), MEDIA_POST, _github_id),
    Site("substack", "Substack", ("substack.com",), MEDIA_POST, None),
    # Short-video sites without an adapter: the id is the aweme / item id in
    # the path (checked 2026-12); share short links (v.douyin.com, vm.tiktok.com)
    # cannot be resolved offline and fall back to a hash.
    Site("douyin", "抖音", ("douyin.com", "iesdouyin.com"), MEDIA_VIDEO,
         _re_id(r"/(?:share/)?(?:video|note|article)/(\d+)"), "modal_id"),
    Site("tiktok", "TikTok", ("tiktok.com",), MEDIA_VIDEO,
         _re_id(r"/@[^/]+/(?:video|photo)/(\d+)")),
)

#: The source every unrecognised page lands under.
GENERIC_SOURCE = "web"
GENERIC_LABEL = "网页 / Web"

_BY_HOST: dict[str, Site] = {host: site for site in SITES for host in site.hosts}
_BY_NAME: dict[str, Site] = {site.name: site for site in SITES}


def _match_host(host: str) -> Site | None:
    """Exact host, then parent domains, so ``m.zhihu.com`` finds ``zhihu.com``."""
    labels = host.split(".")
    for index in range(len(labels) - 1):
        candidate = ".".join(labels[index:])
        site = _BY_HOST.get(candidate)
        if site is not None:
            return site
    return None


# Video sites named by their adapters rather than :data:`SITES`.
_VIDEO_HOSTS: dict[str, str] = {
    "youtube.com": "youtube", "youtu.be": "youtube", "youtube-nocookie.com": "youtube",
    "bilibili.com": "bilibili", "b23.tv": "bilibili",
}


def platform_of(source: str, url: str) -> str:
    """The platform a save or a page belongs to, for keeping a card to the page's own.

    Its source, unless that is the generic ``web``: a page saved before its site
    had a name (GitHub, Douyin and TikTok until 0.4) is still filed there, and
    its address says which platform it really came from. Mirrors
    ``platformOf`` in ``extension/core/sites.js``.
    """
    if source and source != GENERIC_SOURCE:
        return source
    try:
        host = (urlsplit(url or "").hostname or "").lower()
    except ValueError:
        return source or ""
    labels = host.split(".")
    for index in range(len(labels) - 1):
        video = _VIDEO_HOSTS.get(".".join(labels[index:]))
        if video:
            return video
    site = _match_host(host)
    return site.name if site is not None else (source or "")


def identify(url: str) -> tuple[str, str, str]:
    """``(source, source_id, media_kind)`` for any URL that is not a video.

    Never returns an empty source for a usable URL: an unknown site is still
    identifiable, just generically. Callers that need "is this a site we have an
    adapter for?" should ask the adapter registry, not this.
    """
    canonical = canonical_url(url)
    if not canonical:
        return "", "", MEDIA_POST
    parts = urlsplit(canonical)
    host = parts.hostname or ""
    site = _match_host(host)
    if site is None:
        return GENERIC_SOURCE, url_digest(canonical), MEDIA_POST
    source_id = ""
    if site.identifier is not None:
        source_id = site.identifier(parts.path, host)
    if not source_id and site.query_key:
        named = dict(parse_qsl(parts.query)).get(site.query_key, "")
        source_id = named if named.isascii() and named.isdigit() else ""
    return site.name, source_id or url_digest(canonical), site.media_kind


def label_for(source: str) -> str:
    site = _BY_NAME.get(source)
    if site is not None:
        return site.label
    return GENERIC_LABEL if source == GENERIC_SOURCE else source


def is_known_post_site(url: str) -> bool:
    """Whether the URL belongs to a site in :data:`SITES` (not the generic fallback)."""
    parts = urlsplit(canonical_url(url))
    return _match_host(parts.hostname or "") is not None


__all__ = [
    "GENERIC_LABEL",
    "GENERIC_SOURCE",
    "MEDIA_POST",
    "MEDIA_VIDEO",
    "SITES",
    "Site",
    "canonical_url",
    "identify",
    "is_known_post_site",
    "label_for",
    "platform_of",
    "url_digest",
]
