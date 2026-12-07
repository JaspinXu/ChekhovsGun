"""Who may talk to the local API.

Binding to 127.0.0.1 keeps the network out, but not the web pages open in the
user's own browser. Two browser-side attacks reach a loopback server anyway:

* **DNS rebinding.** A page on ``attacker.example`` re-points its own name at
  127.0.0.1 and then reads the API *same-origin*, so CORS never gets a say. The
  tell is the ``Host`` header, which still says ``attacker.example``; refusing
  unknown host names closes it.
* **Cross-site writes.** A form post or a ``fetch`` with a "simple" body is
  sent without a CORS preflight, so CORS only hides the response; the write
  itself has already happened. The browser always attaches ``Origin`` to such a
  request, so unsafe methods are refused unless that origin is one we trust.
* **Clickjacking.** A page can load the dashboard in an invisible frame and
  trick the user into clicking its delete and mark buttons; those clicks are
  same-origin, so neither check above sees anything wrong. :class:`NoFraming`
  tells the browser never to show our responses in a frame.

Implemented as plain ASGI rather than Starlette's ``TrustedHostMiddleware``,
whose older releases (still allowed by our version floor) mis-parse the
``[::1]:8700`` form of an IPv6 host.
"""

from __future__ import annotations

import ipaddress
import re
from typing import Any, Awaitable, Callable

from ..config import ServerConfig

ASGIApp = Callable[[dict, Callable[[], Awaitable[dict]], Callable[[dict], Awaitable[None]]], Awaitable[None]]

_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_WILDCARD_BINDS = frozenset({"", "0.0.0.0", "::", "[::]"})


def extension_origin_regex(config: ServerConfig) -> str | None:
    """The CORS pattern for browser-extension origins, or None to allow none.

    With ids configured only those extensions match. Without, any extension
    origin does: an unpacked extension's id is not known until it is loaded,
    and requiring it up front would break the zero-config install. The cost is
    that any other installed extension could also call the API — the reason
    ``CHEKHOVSGUN_EXTENSION_IDS`` exists.
    """
    if not config.allow_extension_origins:
        return None
    ids = [re.escape(i.strip().lower()) for i in config.extension_ids if i.strip()]
    if ids:
        return rf"^(chrome|moz)-extension://({'|'.join(ids)})$"
    return r"^(chrome|moz)-extension://[A-Za-z0-9-]+$"


def split_host(value: str) -> str:
    """The host part of a ``Host`` header or netloc, lower-cased, port dropped."""
    value = value.strip().lower()
    if value.startswith("["):
        end = value.find("]")
        return value[: end + 1] if end != -1 else ""
    return value.split(":", 1)[0]


def _is_ip_literal(host: str) -> bool:
    try:
        ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return False
    return True


class AccessGuard:
    """Refuse foreign ``Host`` headers, and unsafe requests from foreign origins."""

    def __init__(self, app: ASGIApp, config: ServerConfig) -> None:
        self.app = app
        hosts = {"localhost", "127.0.0.1", "[::1]"}
        bind = config.host.strip().lower()
        if bind not in _WILDCARD_BINDS:
            hosts.add(f"[{bind}]" if ":" in bind and not bind.startswith("[") else bind)
        hosts.update(h.strip().lower() for h in config.allowed_hosts if h.strip())
        self.hosts = frozenset(hosts)
        self.origins = frozenset(o.rstrip("/").lower() for o in config.cors_origins)
        pattern = extension_origin_regex(config)
        self.origin_re = re.compile(pattern, re.I) if pattern else None

    # -------------------------------------------------------------- policy
    def host_allowed(self, host_header: str) -> bool:
        host = split_host(host_header)
        if not host:
            return False
        # An IP literal cannot be the product of DNS rebinding — that attack
        # needs the attacker's *name* in the Host header — so any address is
        # fine, which keeps a LAN bind (``--host 0.0.0.0``) usable.
        return host in self.hosts or _is_ip_literal(host)

    def origin_allowed(self, origin: str, host_header: str) -> bool:
        origin = origin.strip().rstrip("/").lower()
        if not origin or origin == "null":
            return False
        # Same-origin: the dashboard this server itself serves.
        if origin.split("://", 1)[-1] == host_header.strip().lower():
            return True
        if origin in self.origins:
            return True
        return bool(self.origin_re and self.origin_re.match(origin))

    # ---------------------------------------------------------------- ASGI
    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] == "websocket":  # the API has none; refuse outright
            await send({"type": "websocket.close", "code": 1008})
            return
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        headers = {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope["headers"]}
        host = headers.get("host", "")
        if not self.host_allowed(host):
            await _reject(send, 400, "invalid host header")
            return
        method = scope.get("method", "GET").upper()
        origin = headers.get("origin")
        if method not in _SAFE_METHODS and origin is not None and not self.origin_allowed(origin, host):
            await _reject(send, 403, "cross-origin request refused")
            return
        await self.app(scope, receive, send)


#: Both spellings: ``frame-ancestors`` is the standard, X-Frame-Options is what
#: older browsers and embedded webviews still go by.
_NO_FRAMING_HEADERS = (
    (b"x-frame-options", b"DENY"),
    (b"content-security-policy", b"frame-ancestors 'none'"),
)


class NoFraming:
    """Add headers that forbid every response from being shown in a frame."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                present = {name.lower() for name, _ in headers}
                headers.extend(h for h in _NO_FRAMING_HEADERS if h[0] not in present)
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


#: A page the extension captures is capped far below this; anything bigger is a
#: misbehaving client, and parsing 200 MB of JSON pins the server for minutes.
MAX_BODY_BYTES = 8 * 1024 * 1024


class _TooLarge(Exception):
    pass


class BodyLimit:
    """Refuse request bodies over :data:`MAX_BODY_BYTES`, declared or streamed."""

    def __init__(self, app: ASGIApp, limit: int = MAX_BODY_BYTES) -> None:
        self.app = app
        self.limit = limit

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        for name, value in scope["headers"]:
            if name == b"content-length" and value.isdigit() and int(value) > self.limit:
                await _reject(send, 413, "request body too large")
                return
        seen = 0
        exceeded = False
        replied = False

        async def counting_receive() -> dict:
            nonlocal seen, exceeded
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > self.limit:
                    exceeded = True
                    raise _TooLarge
            return message

        async def guarded_send(message: dict) -> None:
            # The framework turns a failed body read into its own 400; the
            # client should hear 413 instead.
            nonlocal replied
            if exceeded:
                if not replied:
                    replied = True
                    await _reject(send, 413, "request body too large")
                return
            await send(message)

        try:
            await self.app(scope, counting_receive, guarded_send)
        except _TooLarge:
            if not replied:
                await _reject(send, 413, "request body too large")


async def _reject(send: Any, status: int, message: str) -> None:
    body = message.encode("utf-8")
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"text/plain; charset=utf-8"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


__all__ = ["MAX_BODY_BYTES", "AccessGuard", "BodyLimit", "NoFraming", "extension_origin_regex", "split_host"]
