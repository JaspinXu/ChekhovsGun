"""Fetching a URL that came from the web: only public hosts, bounded size."""

from __future__ import annotations

import time

import httpx
import pytest

from chekhovsgun import http
from chekhovsgun.extract import fetch_readable
from chekhovsgun.http import HttpError, UnsafeURL, assert_public_url, fetch_public_page

PUBLIC = {
    "public.example": ["93.184.216.34"],
    "rebind.example": ["10.0.0.5"],
    # What a Clash/Surge fake-IP DNS answers for every name.
    "behind-clash.example": ["198.18.0.7"],
}
#: Old inet_aton spellings of 198.18.0.1. ipaddress rejects them all, but
#: getaddrinfo on glibc, the BSDs and Windows reads each as that address.
LEGACY_FAKE_IP_LITERALS = ["3323068417", "198.18.1", "0306.0022.0.1", "0xc6.0x12.0.1", "0xc6120001"]
PUBLIC.update({literal: ["198.18.0.1"] for literal in LEGACY_FAKE_IP_LITERALS})
ARTICLE = "<html><body><article><p>" + "a sentence about vector search. " * 40 + "</p></article></body></html>"


@pytest.fixture(autouse=True)
def fake_dns(monkeypatch):
    def resolve(host, port):
        if host == "offline.example":
            raise OSError("getaddrinfo failed")
        if host in PUBLIC:
            return PUBLIC[host]
        return [host]  # IP literals resolve to themselves

    monkeypatch.setattr(http, "_resolve", resolve)


@pytest.mark.parametrize("url", [
    "http://127.0.0.1:8700/api/items",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.1.1/admin",
    "http://10.1.2.3/",
    "http://0.0.0.0/",
    "http://224.0.0.1/",
    "http://[::ffff:127.0.0.1]/",
    "http://198.18.0.7/",  # the fake-IP range is only trusted as a DNS answer
    "http://[64:ff9b::7f00:1]/",  # NAT64 of 127.0.0.1
    "http://[2002:7f00:1::]/",  # 6to4 of 127.0.0.1
    "http://[::127.0.0.1]/",  # IPv4-compatible loopback
    "http://rebind.example/",
    "file:///etc/passwd",
    "ftp://public.example/",
])
def test_non_public_targets_are_refused(url):
    with pytest.raises(UnsafeURL):
        assert_public_url(url)


@pytest.mark.parametrize("literal", LEGACY_FAKE_IP_LITERALS)
def test_a_fake_ip_literal_in_an_old_spelling_is_still_a_literal(literal):
    with pytest.raises(UnsafeURL):
        assert_public_url(f"http://{literal}/")


def test_a_public_host_is_allowed():
    assert_public_url("https://public.example/post")


def test_a_name_behind_a_fake_ip_proxy_is_allowed():
    assert_public_url("https://behind-clash.example/post")


def test_a_dns_failure_is_reported_as_worth_retrying():
    readable = fetch_readable("https://offline.example/post")
    assert not readable and readable.transient


def test_a_redirect_into_the_private_network_is_refused():
    def handler(request):
        return httpx.Response(302, headers={"Location": "http://127.0.0.1:8700/api/items"})

    with pytest.raises(UnsafeURL):
        fetch_public_page("https://public.example/r", transport=httpx.MockTransport(handler))


def test_redirects_between_public_hosts_are_followed():
    def handler(request):
        if request.url.path == "/r":
            return httpx.Response(301, headers={"Location": "/final"})
        return httpx.Response(200, headers={"Content-Type": "text/html"}, content=ARTICLE.encode())

    page = fetch_public_page("https://public.example/r", transport=httpx.MockTransport(handler))
    assert page.url.endswith("/final") and "vector search" in page.text


def test_the_body_is_capped():
    def handler(request):
        return httpx.Response(200, headers={"Content-Type": "text/html"}, content=b"x" * 50_000)

    page = fetch_public_page("https://public.example/big", max_bytes=10_000,
                             transport=httpx.MockTransport(handler))
    assert page.truncated and len(page.body) == 10_000


def test_a_non_html_body_is_not_downloaded():
    streamed = []

    def handler(request):
        def body():
            streamed.append(True)
            yield b"%PDF-1.7" * 1000

        return httpx.Response(200, headers={"Content-Type": "application/pdf"}, content=body())

    page = fetch_public_page("https://public.example/f.pdf", accept=lambda ct: "html" in ct,
                             transport=httpx.MockTransport(handler))
    assert page.body == b"" and streamed == []


def test_a_trickling_server_cannot_hold_the_fetch_past_its_deadline():
    def handler(request):
        def trickle():
            for _ in range(200):  # ~4 s, well inside any per-read timeout
                time.sleep(0.02)
                yield b"<p>"

        return httpx.Response(200, headers={"Content-Type": "text/html"}, content=trickle())

    started = time.monotonic()
    with pytest.raises(HttpError, match="gave up"):
        fetch_public_page("https://public.example/slow", deadline=0.3,
                          transport=httpx.MockTransport(handler))
    assert time.monotonic() - started < 2


def test_fetch_readable_reports_a_refusal_as_an_unreadable_page():
    readable = fetch_readable("http://127.0.0.1:9/secret")
    assert not readable
    assert "non-public" in readable.note
    assert not readable.transient
