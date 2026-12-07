"""Small CLI, tray and adapter behaviours that each once misled a user."""

from __future__ import annotations

import argparse
import io
import logging
import socket
import sys
import threading

import pytest

from chekhovsgun import cli
from chekhovsgun.adapters.youtube import YouTubeAdapter


def test_mark_accepts_a_post_url(engine, capsys):
    result = engine.capture(
        "https://www.zhihu.com/question/1/answer/2?utm_source=x", title="检索的取舍",
        text="向量检索与倒排索引的取舍，召回率和延迟的平衡。" * 10,
    )
    args = argparse.Namespace(
        target="https://zhihu.com/question/1/answer/2", digested=True, muted=False,
        active=False, tag=None, untag=None, note=None,
    )
    assert cli.cmd_mark(engine, args) == 0
    assert engine.store.get_item(result["item_id"]).status == "digested"


def test_emoji_titles_print_to_a_gbk_pipe(config, monkeypatch):
    """`chekhovsgun items > list.txt` on a Chinese-locale Windows encodes as GBK."""
    from chekhovsgun.engine import Engine

    engine = Engine(config)
    engine.capture("https://example.org/rocket", title="🚀 火箭发动机入门", origin="cli")
    engine.close()
    out, err = io.BytesIO(), io.BytesIO()
    monkeypatch.setattr(sys, "stdout", io.TextIOWrapper(out, encoding="gbk"))
    monkeypatch.setattr(sys, "stderr", io.TextIOWrapper(err, encoding="gbk"))
    assert cli.main(["--home", str(config.home), "items"]) == 0
    sys.stdout.flush()
    assert "? 火箭发动机入门" in out.getvalue().decode("gbk")


def test_the_cli_survives_having_no_console(config, monkeypatch):
    # A windowed (no-console) build has no stdout at all.
    monkeypatch.setattr(sys, "stdout", None)
    monkeypatch.setattr(sys, "stderr", None)
    cli._tolerate_unencodable_output()


def test_verbose_logging_keeps_http_client_urls_quiet(tmp_path, monkeypatch):
    root = logging.getLogger()
    old_level = root.level
    monkeypatch.setattr(root, "handlers", [])
    try:
        assert cli.main(["--home", str(tmp_path), "-v", "config"]) == 0
        assert root.level == logging.DEBUG
        assert logging.getLogger("httpx").getEffectiveLevel() >= logging.WARNING
        assert logging.getLogger("httpcore").getEffectiveLevel() >= logging.WARNING
    finally:
        root.setLevel(old_level)
        for name in ("httpx", "httpcore"):
            logging.getLogger(name).setLevel(logging.NOTSET)


def test_youtube_syncs_liked_videos_only_by_default(config):
    config.youtube.oauth_token = "token"
    adapter = YouTubeAdapter(config)
    try:
        assert adapter.target_playlists() == ["LL"]
    finally:
        adapter.close()


# ------------------------------------------------------------------- tray
def test_a_taken_port_is_reported_before_the_server_starts(config):
    from chekhovsgun.tray import PortInUse, TrayApp, port_problem

    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        assert port_problem("127.0.0.1", port)
        config.server.port = port
        app = TrayApp(config)
        try:
            with pytest.raises(PortInUse):
                app.start_server()
            assert app.already_running() is False  # not a ChekhovsGun server
        finally:
            app.engine.close()


def test_a_second_sync_click_does_not_start_a_second_sync(config, monkeypatch):
    from chekhovsgun.tray import TrayApp

    app = TrayApp(config)
    gate = threading.Event()
    calls = []

    def slow_sync():
        calls.append(1)
        gate.wait(5)
        return []

    monkeypatch.setattr(app.engine, "ingest_all", slow_sync)
    try:
        app.sync_now()
        assert app._syncing is True  # set before the worker is even scheduled
        app.sync_now()
        gate.set()
        for thread in threading.enumerate():
            if thread.name == "chekhovsgun-sync":
                thread.join(5)
        assert calls == [1]
        assert app._syncing is False
    finally:
        app.engine.close()
