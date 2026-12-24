"""Sync reliability: tray single-flight, auth failures, retries, credentials, Whisper."""

from __future__ import annotations

import threading

import pytest

from chekhovsgun.adapters.base import ContentUnavailable, SourceAdapter
from chekhovsgun.config import tomllib  # stdlib on 3.11+, tomli on 3.10
from chekhovsgun.http import HttpError
from chekhovsgun.ingest import IngestReport, summarize_reports
from chekhovsgun.models import SavedItem, Segment

TEXT = "一段足够长的字幕文本用于测试检索"


class Flaky(SourceAdapter):
    name = "flaky"
    label = "Flaky"

    def __init__(self, config, n=3):
        super().__init__(config)
        self.mode = "transient"  # transient | permanent | ok | empty
        self.n = n
        self.fetches = 0

    def list_saved(self, *, limit=None):
        return [
            SavedItem(source="flaky", source_id=f"v{i}", title=f"视频 {i} 向量检索",
                      url=f"https://example.com/{i}", description="索引")
            for i in range(self.n)
        ]

    def fetch_content(self, item):
        self.fetches += 1
        if self.mode == "transient":
            raise HttpError("HTTP 412")
        if self.mode == "permanent":
            raise ContentUnavailable("no subtitle track")
        if self.mode == "empty":
            return iter(())
        return iter([Segment(text=TEXT, start=0, end=5)])


# ------------------------------------------------------------------ F07
def test_transient_transcript_failure_is_retried_next_sync(engine):
    adapter = Flaky(engine.config)
    first = engine.ingest(adapter)
    assert first.added == 3 and first.retry_pending == 3
    adapter.mode = "ok"
    second = engine.ingest(adapter)
    assert second.with_transcript == 3, "items that missed captions must get them later"
    assert second.retry_pending == 0
    third = engine.ingest(adapter)
    assert third.skipped == 3


def test_permanent_missing_captions_are_not_refetched(engine):
    adapter = Flaky(engine.config)
    adapter.mode = "permanent"
    engine.ingest(adapter)
    before = adapter.fetches
    report = engine.ingest(adapter)
    assert report.skipped == 3 and adapter.fetches == before


def test_retry_is_capped_per_run(engine, monkeypatch):
    import chekhovsgun.ingest as ingest

    monkeypatch.setattr(ingest, "MAX_RETRIES_PER_RUN", 2)
    adapter = Flaky(engine.config, n=5)
    engine.ingest(adapter)
    adapter.mode = "ok"
    report = engine.ingest(adapter)
    assert report.with_transcript == 2 and report.retry_pending == 3


def test_whisper_enabled_later_reaches_captionless_items(engine):
    adapter = Flaky(engine.config)
    adapter.mode = "empty"
    engine.ingest(adapter, transcribe=False)

    class Fake:
        available = True

        def start_run(self):
            pass

        def transcribe(self, item):
            return [Segment(text=TEXT, start=0, end=5)]

    engine.config.whisper.enabled = True
    pipeline_report = None
    from chekhovsgun.ingest import IngestPipeline

    pipe = IngestPipeline(engine.config, engine.store, engine.embedder)
    pipe.transcriber = Fake()
    pipeline_report = pipe.run(adapter, transcribe=True)
    assert pipeline_report.transcribed == 3


# ------------------------------------------------------------------ F06
class Bad(SourceAdapter):
    name = "bad"
    label = "Bad"

    def list_saved(self, *, limit=None):
        self.note_problem("skipping folder X: expired", auth=True)
        return iter(())


def test_adapter_problems_reach_report_and_summary(engine):
    report = engine.ingest(Bad(engine.config))
    assert report.needs_login and report.errors
    text = summarize_reports([report])
    assert "登录" in text and "失败" in text


def test_expired_bilibili_cookie_is_flagged(engine, monkeypatch):
    from chekhovsgun.adapters.bilibili import BilibiliAdapter

    engine.config.bilibili.sessdata = "expired"
    engine.config.bilibili.dedeuserid = "42"
    adapter = BilibiliAdapter(engine.config)
    monkeypatch.setattr(adapter._client, "get_json", lambda *a, **k: {"code": -101, "message": "x"})
    report = engine.ingest(adapter)
    assert report.needs_login
    assert "SESSDATA" in summarize_reports([report])


def test_youtube_401_is_flagged(engine, monkeypatch):
    from chekhovsgun.adapters.youtube import YouTubeAdapter

    engine.config.youtube.oauth_token = "ya29.expired"
    adapter = YouTubeAdapter(engine.config)

    class Resp:
        status_code = 401
        text = "invalid credentials"

    monkeypatch.setattr(adapter._api, "get", lambda *a, **k: Resp())
    report = engine.ingest(adapter)
    assert report.needs_login
    assert "YouTube" in summarize_reports([report])


def test_summary_of_clean_and_empty_runs():
    assert "没有" in summarize_reports([])
    ok = IngestReport(source="x", added=2, updated=1)
    assert "新增 2" in summarize_reports([ok])


# ------------------------------------------------------------------ F05
def _tray(config):
    from chekhovsgun.tray import TrayApp

    return TrayApp(config)


class Icon:
    def __init__(self):
        self.updates = 0
        self.notes = []

    def update_menu(self):
        self.updates += 1

    def notify(self, message, title=""):
        self.notes.append(message)


def _wait(tray):
    for t in threading.enumerate():
        if t.name == "chekhovsgun-sync":
            t.join(5)


def test_tray_sync_reports_login_failure_and_refreshes_menu(config):
    tray = _tray(config)
    tray._icon = Icon()
    bad = IngestReport(source="bilibili", failed=1, needs_login=True,
                       errors=["B 站登录已过期，请重新复制 SESSDATA", "list_saved failed: x"])
    tray.engine.ingest_all = lambda **kw: [bad]
    tray.sync_now()
    _wait(tray)
    assert "SESSDATA" in tray._last_sync
    assert tray._icon.updates >= 1 and tray._icon.notes
    assert not tray._syncing


def test_tray_sync_without_accounts_says_so(config):
    tray = _tray(config)
    tray.engine.ingest_all = lambda **kw: []
    tray.sync_now()
    _wait(tray)
    assert "没有" in tray._last_sync


def test_tray_does_not_start_beside_a_running_sync(config):
    tray = _tray(config)
    calls = []
    tray.engine.ingest_all = lambda **kw: calls.append(1) or []
    with tray.engine.sync_lock:  # the dashboard's sync is running
        tray.sync_now()
        _wait(tray)
    assert not calls
    assert "已有同步" in tray._last_sync


def test_dashboard_sync_waits_for_tray_sync(engine, monkeypatch):
    pytest.importorskip("fastapi.testclient")
    import time

    from fastapi.testclient import TestClient

    from chekhovsgun.adapters.bilibili import BilibiliAdapter
    from chekhovsgun.server.app import create_app

    started = threading.Event()

    def fake_list_saved(self, *, limit=None):
        started.set()
        return iter(())

    monkeypatch.setattr(BilibiliAdapter, "list_saved", fake_list_saved)
    engine.config.bilibili.sessdata = "x"
    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        engine.sync_lock.acquire()
        try:
            job = c.post("/api/ingest", json={"source": "bilibili", "limit": 1}).json()
            time.sleep(0.3)
            assert not started.is_set(), "dashboard sync must wait while sync_lock is held"
            assert c.get(f"/api/jobs/{job['job_id']}").json()["state"] == "running"
        finally:
            engine.sync_lock.release()
        for _ in range(50):
            if c.get(f"/api/jobs/{job['job_id']}").json()["state"] != "running":
                break
            time.sleep(0.05)
        assert started.is_set()
        assert c.get(f"/api/jobs/{job['job_id']}").json()["state"] == "done"


# ------------------------------------------------------------------ M13
def test_credentials_form_writes_config_toml(engine):
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server.app import create_app

    cfg = engine.config
    cfg.config_file.write_text('[server]\nport = 8700\n', encoding="utf-8")
    with TestClient(create_app(cfg, engine), base_url="http://127.0.0.1:8700") as c:
        r = c.post("/api/credentials", json={
            "bilibili_sessdata": "abc%2C123", "bilibili_uid": "42",
            "youtube_api_key": "AIzaX", "youtube_playlists": "PL1, PL2"})
        assert r.status_code == 200
        data = tomllib.loads(cfg.config_file.read_text(encoding="utf-8"))
        assert data["bilibili"] == {"sessdata": "abc%2C123", "dedeuserid": "42"}
        assert data["youtube"]["playlists"] == ["PL1", "PL2"]
        assert data["server"]["port"] == 8700
        status = c.get("/api/status").json()
        assert {a["name"]: a["configured"] for a in status["adapters"]} == {
            "youtube": True, "bilibili": True}
        # secrets never come back; blank fields leave stored values alone
        assert "abc%2C123" not in c.get("/api/credentials").text
        c.post("/api/credentials", json={"bilibili_sessdata": "", "bilibili_uid": "7"})
        data = tomllib.loads(cfg.config_file.read_text(encoding="utf-8"))
        assert data["bilibili"] == {"sessdata": "abc%2C123", "dedeuserid": "7"}


def test_setup_hints_are_chinese_and_name_the_form(config):
    from chekhovsgun.adapters.bilibili import BilibiliAdapter
    from chekhovsgun.adapters.youtube import YouTubeAdapter

    for hint in (BilibiliAdapter(config).setup_hint(), YouTubeAdapter(config).setup_hint()):
        assert "config.toml" in hint and "CHEKHOVSGUN_" not in hint.split("config.toml")[0]
        assert any("一" <= ch <= "鿿" for ch in hint)


# ------------------------------------------------------------------ M12
def test_status_reports_whisper_and_frozen_hint(engine, monkeypatch):
    import sys

    monkeypatch.setattr(sys, "frozen", True, raising=False)
    w = engine.status()["whisper"]
    assert w["available"] is False
    assert "pip" not in w["hint"] and "安装包" in w["hint"]


def test_forced_whisper_without_dependency_is_reported(engine):
    adapter = Flaky(engine.config)
    adapter.mode = "empty"
    engine.config.whisper.enabled = True
    report = engine.ingest(adapter, transcribe=True)
    from chekhovsgun.transcribe import WhisperTranscriber

    if not WhisperTranscriber(engine.config.whisper).available:
        assert any("转写" in e or "Whisper" in e for e in report.errors)


# ------------------------------------------------------------ review round
def _expired_bilibili(engine, monkeypatch):
    from chekhovsgun.adapters.bilibili import BilibiliAdapter

    engine.config.bilibili.sessdata = "expired"
    engine.config.bilibili.dedeuserid = "42"
    adapter = BilibiliAdapter(engine.config)
    monkeypatch.setattr(adapter._client, "get_json", lambda *a, **k: {"code": -101, "message": "x"})
    return adapter


def test_status_shows_needs_login_until_credentials_saved(engine, monkeypatch):
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server.app import create_app

    engine.ingest(_expired_bilibili(engine, monkeypatch))
    engine.config.config_file.write_text("", encoding="utf-8")
    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        rows = {a["name"]: a for a in c.get("/api/status").json()["adapters"]}
        assert rows["bilibili"]["needs_login"]
        c.post("/api/credentials", json={"bilibili_sessdata": "fresh"})
        rows = {a["name"]: a for a in c.get("/api/status").json()["adapters"]}
        assert not rows["bilibili"]["needs_login"]


def test_adapter_problem_text_is_chinese(engine, monkeypatch):
    report = engine.ingest(_expired_bilibili(engine, monkeypatch))
    assert report.errors
    for line in report.errors:
        assert any("一" <= ch <= "鿿" for ch in line), line


class _Counting:
    available = True

    def __init__(self):
        self.calls = 0

    def start_run(self):
        pass

    def transcribe(self, item):
        self.calls += 1
        return []


def test_whisper_that_found_nothing_is_not_retried_every_sync(engine):
    from chekhovsgun.ingest import IngestPipeline

    adapter = Flaky(engine.config)
    adapter.mode = "permanent"
    engine.ingest(adapter, transcribe=False)
    fake = _Counting()
    pipe = IngestPipeline(engine.config, engine.store, engine.embedder)
    pipe.transcriber = fake
    first = pipe.run(adapter, transcribe=True)
    assert fake.calls == 3
    second = pipe.run(adapter, transcribe=True)
    assert fake.calls == 3 and second.skipped == 3 and second.updated == 0
    assert first.seen == 3


# ------------------------------------------------------------------ security review of the credentials form
def test_a_del_character_does_not_brick_config_toml(config):
    """JSON leaves U+007F raw, TOML forbids it: one bad paste used to lock every later save."""
    from chekhovsgun.config import save_settings

    save_settings(config, {"youtube": {"api_key": "abcd"}})
    data = tomllib.loads(config.config_file.read_text(encoding="utf-8"))
    assert data["youtube"]["api_key"] == "abcd"
    save_settings(config, {"youtube": {"api_key": "AIza-next"}})
    assert tomllib.loads(config.config_file.read_text(encoding="utf-8"))["youtube"]["api_key"] == "AIza-next"


def test_a_failed_write_leaves_the_running_config_alone(config, monkeypatch):
    import os

    from chekhovsgun.config import save_settings

    config.youtube.api_key = "old-key"

    def disk_full(*_args, **_kwargs):
        raise OSError("No space left on device")

    monkeypatch.setattr(os, "replace", disk_full)
    with pytest.raises(OSError):
        save_settings(config, {"youtube": {"api_key": "new-key"}})
    assert config.youtube.api_key == "old-key"
    assert not list(config.home.glob(".config.*.tmp")), "failed write must clean up its temp file"


def test_only_the_dashboard_itself_can_change_credentials(engine):
    """Any installed extension passes the Origin check; it must not swap the user's logins."""
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server.app import create_app

    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        foreign = c.post("/api/credentials", json={"youtube_api_key": "AIza-evil"},
                         headers={"Origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop"})
        assert foreign.status_code == 403
        assert engine.config.youtube.api_key != "AIza-evil"
        own = c.post("/api/credentials", json={"youtube_api_key": "AIza-mine"},
                     headers={"Origin": "http://127.0.0.1:8700"})
        assert own.status_code == 200
        assert engine.config.youtube.api_key == "AIza-mine"


def test_control_characters_in_credentials_are_refused(engine):
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server.app import create_app

    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        r = c.post("/api/credentials", json={"youtube_api_key": "AIzax"})
        assert r.status_code == 422


# ------------------------------------------------------------------ code review: retries that never settle
def test_a_retried_item_that_turns_out_to_have_no_captions_stops_retrying(engine):
    adapter = Flaky(engine.config)
    assert engine.ingest(adapter, fetch_comments=False).retry_pending == 3
    adapter.mode = "permanent"
    second = engine.ingest(adapter, fetch_comments=False)
    assert second.retry_pending == 0
    before = adapter.fetches
    third = engine.ingest(adapter, fetch_comments=False)
    assert adapter.fetches == before, "a permanent absence must not be fetched again"
    assert third.retry_pending == 0


def test_a_retried_item_with_comments_but_no_captions_stops_retrying(engine):
    from chekhovsgun.models import Comment

    class Talky(Flaky):
        def fetch_comments(self, item):
            return iter([Comment(text="这段讲向量检索的召回问题讲得很清楚", author="u", likes=9)])

    adapter = Talky(engine.config)
    engine.ingest(adapter, fetch_comments=True)
    adapter.mode = "permanent"
    engine.ingest(adapter, fetch_comments=True)
    before = adapter.fetches
    third = engine.ingest(adapter, fetch_comments=True)
    assert adapter.fetches == before
    assert third.retry_pending == 0


def test_an_item_that_never_stops_failing_is_given_up_after_a_few_syncs(engine):
    import chekhovsgun.ingest as ingest

    adapter = Flaky(engine.config, n=2)
    for _ in range(ingest.MAX_ATTEMPTS_PER_ITEM + 1):
        engine.ingest(adapter, fetch_comments=False)
    before = adapter.fetches
    report = engine.ingest(adapter, fetch_comments=False)
    assert adapter.fetches == before, "an item that always fails must not use the retry budget forever"
    assert report.retry_pending == 0


# ------------------------------------------------------------------ code review nits
def test_a_clean_sync_clears_a_stale_relogin_badge(engine):
    """Fixed in config.toml instead of the dashboard: an empty but healthy sync must clear the badge."""
    engine.store.set_meta("needs_login:flaky", "SESSDATA 过期了")

    class Empty(Flaky):
        def list_saved(self, *, limit=None):
            return iter(())

    engine.ingest(Empty(engine.config))
    assert engine.store.get_meta("needs_login:flaky", "") == ""


def test_a_youtube_outage_is_not_blamed_on_the_key(config, monkeypatch):
    from chekhovsgun.adapters.base import AuthExpired
    from chekhovsgun.adapters.youtube import YouTubeAdapter

    config.youtube.api_key = "AIza-fine"
    adapter = YouTubeAdapter(config)

    class Response:
        status_code = 500
        text = "backendError"

    monkeypatch.setattr(adapter._api, "get", lambda *a, **k: Response())
    with pytest.raises(Exception) as info:
        adapter._api_get("playlistItems", {"playlistId": "PL1"})
    assert not isinstance(info.value, AuthExpired)
    assert "失效" not in str(info.value)


def test_credentials_are_masked_for_other_extensions(engine):
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server.app import create_app

    engine.config.bilibili.dedeuserid = "424242"
    engine.config.youtube.playlists = ["PLsecret"]
    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        foreign = c.get("/api/credentials", headers={"Sec-Fetch-Site": "cross-site",
                                                     "Origin": "chrome-extension://abcdefghijklmnopabcdefghijklmnop"}).text
        assert "424242" not in foreign and "PLsecret" not in foreign
        own = c.get("/api/credentials", headers={"Sec-Fetch-Site": "same-origin"}).json()
        assert own["bilibili_uid"] == "424242"


def test_an_oversized_body_still_answers_the_extension_with_cors(engine):
    pytest.importorskip("fastapi.testclient")
    from fastapi.testclient import TestClient

    from chekhovsgun.server import guard
    from chekhovsgun.server.app import create_app

    origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    with TestClient(create_app(engine.config, engine), base_url="http://127.0.0.1:8700") as c:
        r = c.post("/api/relate", content=b"{" + b" " * (guard.MAX_BODY_BYTES + 10) + b"}",
                   headers={"Origin": origin, "Content-Type": "application/json"})
        assert r.status_code == 413
        assert r.headers.get("access-control-allow-origin") == origin
