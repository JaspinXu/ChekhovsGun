"""A small, polite HTTP client shared by every adapter.

Both YouTube and Bilibili will throttle or soft-ban a client that hammers them.
This wrapper adds bounded retries with exponential backoff and jitter, honours
``Retry-After``, and keeps one connection pool per adapter so ingest of a large
library reuses TLS sessions instead of renegotiating for every video.
"""

from __future__ import annotations

import ipaddress
import logging
import random
import socket
import time
from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import urljoin, urlsplit

import httpx

log = logging.getLogger(__name__)

RETRY_STATUS = {408, 425, 429, 500, 502, 503, 504}


class HttpError(RuntimeError):
    def __init__(self, message: str, status: int = 0) -> None:
        super().__init__(message)
        self.status = status


class HttpClient:
    def __init__(
        self,
        *,
        headers: dict[str, str] | None = None,
        timeout: float = 20.0,
        max_retries: int = 3,
        min_interval: float = 0.0,
    ) -> None:
        self.max_retries = max_retries
        self.min_interval = min_interval
        self._last_request = 0.0
        self._client = httpx.Client(
            timeout=timeout,
            headers=headers or {},
            follow_redirects=True,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> HttpClient:
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()

    def _throttle(self) -> None:
        if self.min_interval <= 0:
            return
        elapsed = time.monotonic() - self._last_request
        if elapsed < self.min_interval:
            time.sleep(self.min_interval - elapsed)
        self._last_request = time.monotonic()

    def request(self, method: str, url: str, **kwargs: Any) -> httpx.Response:
        last_error: Exception | None = None
        for attempt in range(self.max_retries + 1):
            self._throttle()
            try:
                response = self._client.request(method, url, **kwargs)
            except httpx.HTTPError as exc:
                last_error = exc
                log.debug("request error (%s) %s attempt=%d", exc, url, attempt)
            else:
                if response.status_code not in RETRY_STATUS:
                    return response
                last_error = HttpError(
                    f"{response.status_code} from {url}", response.status_code
                )
                retry_after = response.headers.get("Retry-After")
                if retry_after and retry_after.isdigit():
                    time.sleep(min(30.0, float(retry_after)))
                    continue
            if attempt < self.max_retries:
                time.sleep(min(8.0, (2**attempt) * 0.8) + random.uniform(0, 0.4))
        raise HttpError(f"request failed after retries: {url} ({last_error})")

    def get(self, url: str, **kwargs: Any) -> httpx.Response:
        return self.request("GET", url, **kwargs)

    def get_json(self, url: str, **kwargs: Any) -> Any:
        response = self.get(url, **kwargs)
        if response.status_code >= 400:
            raise HttpError(f"{response.status_code} from {url}: {response.text[:200]}",
                            response.status_code)
        return response.json()


# --------------------------------------------------------- fetching user URLs
class UnresolvedHost(HttpError):
    """DNS gave no answer. Usually the network, not the page: worth retrying."""


class UnsafeURL(HttpError):
    """The URL points somewhere a server fetching on a web page's behalf must not go."""


#: Hydration only wants article HTML; anything bigger is not an article.
MAX_PAGE_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 5
#: Seconds one :func:`fetch_public_page` call may take, redirects included.
#: httpx's timeout bounds each read, not the whole response, so a server that
#: trickles a byte every few seconds would otherwise hold the caller — the
#: single-flight hydrate worker, and with it every queued page — for ever. An
#: article (capped at MAX_PAGE_BYTES) arrives in seconds on any usable link.
FETCH_DEADLINE = 60.0


@dataclass(slots=True)
class FetchedPage:
    url: str
    status: int
    content_type: str
    body: bytes = b""
    encoding: str = "utf-8"
    truncated: bool = False

    @property
    def text(self) -> str:
        try:
            return self.body.decode(self.encoding or "utf-8", errors="replace")
        except LookupError:
            return self.body.decode("utf-8", errors="replace")


#: Where fake-IP proxies (Clash, Surge and many corporate setups) answer every
#: DNS query: RFC 2544's benchmarking range. Nothing real lives there; the proxy
#: takes the connection and forwards it to the real host. Refusing it would
#: refuse every page for exactly the users who browse Bilibili and Zhihu
#: through such a proxy. Only a *name* may resolve here — an IP literal in this
#: range is still refused.
_FAKE_IP = ipaddress.ip_network("198.18.0.0/15")


def _resolve(host: str, port: int) -> list[str]:
    """Every address ``host`` resolves to. Patched in tests."""
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return [str(info[4][0]) for info in infos]


_NAT64 = ipaddress.ip_network("64:ff9b::/96")


def _embedded_ipv4(ip: ipaddress.IPv6Address) -> ipaddress.IPv4Address | None:
    """The IPv4 address an IPv6 transition form actually reaches, if any."""
    if ip.ipv4_mapped is not None:  # ::ffff:a.b.c.d
        return ip.ipv4_mapped
    if ip.sixtofour is not None:  # 2002:aabb:ccdd::
        return ip.sixtofour
    if ip in _NAT64 or int(ip) >> 32 == 0:  # 64:ff9b::a.b.c.d, ::a.b.c.d
        return ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
    return None


def _is_ip_literal(host: str) -> bool:
    """Whether the resolver reads ``host`` as an address rather than a name.

    ``ipaddress`` only accepts the canonical dotted form, but getaddrinfo
    (glibc, the BSDs and Windows alike) also takes the old inet_aton forms:
    ``3323068417``, ``198.18.1``, ``0306.0022.0.1``, ``0xc6.0x12.0.1``. Those
    are the classic way past an SSRF filter that checks names and literals
    differently, so they count as literals here too.
    """
    bare = host.split("%", 1)[0]
    try:
        ipaddress.ip_address(bare)
        return True
    except ValueError:
        pass
    try:
        socket.inet_aton(bare)
    except (OSError, ValueError):
        return False
    return True


def _is_public(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    if isinstance(ip, ipaddress.IPv6Address):
        ip = _embedded_ipv4(ip) or ip
    return not (
        ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast
        or ip.is_reserved or ip.is_unspecified or not ip.is_global
    )


def assert_public_url(url: str) -> None:
    """Raise :class:`UnsafeURL` unless every address ``url`` resolves to is public.

    The URLs this checks come from pages and captures, i.e. from the web. A
    server that fetches them on request must not become a way for a web page
    to read the router admin page, a cloud metadata endpoint or another local
    service. Residual risk: a host that resolves to a public address here and
    to a private one at connect time (DNS rebinding against the fetcher) is
    not caught; pinning the connection to the checked address would close it.
    Behind a fake-IP proxy the real address is the proxy's to know, so there
    the check cannot see where a name finally points.
    """
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        raise UnsafeURL(f"refusing non-http url: {url}")
    host = parts.hostname or ""
    if not host:
        raise UnsafeURL(f"no host in url: {url}")
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
    except ValueError as exc:
        raise UnsafeURL(f"bad port in url: {url}") from exc
    literal = _is_ip_literal(host)
    try:
        addresses = _resolve(host, port)
    except UnicodeError as exc:
        raise UnsafeURL(f"cannot resolve {host}: {exc}") from exc
    except OSError as exc:
        raise UnresolvedHost(f"cannot resolve {host}: {exc}") from exc
    if not addresses:
        raise UnresolvedHost(f"cannot resolve {host}")
    for address in addresses:
        if not literal and ipaddress.ip_address(address.split("%", 1)[0]) in _FAKE_IP:
            continue
        if not _is_public(address):
            raise UnsafeURL(f"refusing to fetch {host}: resolves to non-public address {address}")


def fetch_public_page(
    url: str,
    *,
    headers: dict[str, str] | None = None,
    timeout: float = 20.0,
    max_bytes: int = MAX_PAGE_BYTES,
    accept: Callable[[str], bool] | None = None,
    transport: httpx.BaseTransport | None = None,
    deadline: float = FETCH_DEADLINE,
) -> FetchedPage:
    """GET a user-supplied URL safely: public addresses only, bounded size and time.

    Redirects are followed by hand so every hop is checked, not just the
    first. The body is streamed: ``accept`` sees the content type before any
    of it is read, and reading stops at ``max_bytes`` (``truncated`` is set).
    Past ``deadline`` seconds the fetch is abandoned with :class:`HttpError`.
    The clock is checked between reads, so the overrun is at most one read
    ``timeout``; a server that trickles its *headers* is bounded only per read.
    """
    give_up_at = time.monotonic() + deadline

    def check_deadline() -> None:
        if time.monotonic() > give_up_at:
            raise HttpError(f"gave up on {url}: no complete response within {deadline:g}s")

    with httpx.Client(
        timeout=timeout, headers=headers or {}, follow_redirects=False, transport=transport
    ) as client:
        current = url
        for _hop in range(MAX_REDIRECTS + 1):
            check_deadline()
            assert_public_url(current)
            with client.stream("GET", current) as response:
                location = response.headers.get("location")
                if response.is_redirect and location:
                    current = urljoin(current, location)
                    continue
                content_type = response.headers.get("content-type", "")
                page = FetchedPage(
                    url=current,
                    status=response.status_code,
                    content_type=content_type,
                    encoding=response.charset_encoding or "utf-8",
                )
                if response.status_code >= 400 or (accept and not accept(content_type)):
                    return page
                chunks: list[bytes] = []
                size = 0
                for chunk in response.iter_bytes():
                    chunks.append(chunk)
                    size += len(chunk)
                    if size >= max_bytes:
                        page.truncated = True
                        break
                    check_deadline()
                page.body = b"".join(chunks)[:max_bytes]
                return page
        raise HttpError(f"too many redirects: {url}")
