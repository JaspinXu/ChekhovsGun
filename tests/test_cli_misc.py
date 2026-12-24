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


def _tray_args(**overrides):
    values = {"port": None, "no_open": True}
    values.update(overrides)
    return argparse.Namespace(**values)


def test_tray_says_running_only_once_it_is(engine, monkeypatch, capsys):
    """The banner used to print before the tray started, so a failed start still said 正在后台运行."""
    from chekhovsgun import tray

    def no_tray(*_args, **_kwargs):
        raise tray.TrayUnavailable("no system tray available on this machine")

    monkeypatch.setattr(tray, "run_tray", no_tray)
    assert cli.cmd_tray(engine, _tray_args()) == 2
    assert "正在后台运行" not in capsys.readouterr().out


def test_tray_prints_the_banner_when_the_server_is_up(engine, monkeypatch, capsys):
    from chekhovsgun import tray

    def started(_config, *, open_browser=False, on_ready=None):
        assert on_ready is not None
        on_ready()

    monkeypatch.setattr(tray, "run_tray", started)
    assert cli.cmd_tray(engine, _tray_args()) == 0
    assert "正在后台运行" in capsys.readouterr().out


def test_tray_explains_a_taken_port_instead_of_a_traceback(engine, monkeypatch, capsys):
    from chekhovsgun import tray

    def taken(*_args, **_kwargs):
        raise tray.PortInUse("port 8700 is in use")

    monkeypatch.setattr(tray, "run_tray", taken)
    assert cli.cmd_tray(engine, _tray_args()) == 2
    err = capsys.readouterr().err
    assert "被别的程序占用" in err


def test_cli_allows_non_video_sources_for_search_and_items():
    parser = cli.build_parser()
    assert parser.parse_args(["search", "rag", "--source", "zhihu"]).source == "zhihu"
    assert parser.parse_args(["items", "--source", "github"]).source == "github"
    with pytest.raises(SystemExit):
        parser.parse_args(["ingest", "--source", "zhihu"])


def test_a_mistyped_source_is_not_an_empty_library(engine, capsys):
    engine.capture("https://www.zhihu.com/question/1/answer/2", title="检索的取舍", text="向量检索与倒排索引的取舍。" * 10)
    parser = cli.build_parser()
    for argv in (["search", "检索", "--source", "zhihuu"], ["items", "--source", "zhihuu"]):
        args = parser.parse_args(argv)
        assert args.func(engine, args) == 2
        assert "Your library has: zhihu" in capsys.readouterr().err
    args = parser.parse_args(["items", "--source", "zhihu"])
    assert args.func(engine, args) == 0
    assert "检索的取舍" in capsys.readouterr().out


def test_tray_quit_closes_engine(config):
    from chekhovsgun.tray import TrayApp

    app = TrayApp(config)
    closed = []
    orig = app.engine.close
    app.engine.close = lambda: (closed.append(1), orig())

    class Icon:
        def __init__(self):
            self.stopped = False

        def stop(self):
            self.stopped = True

    icon = Icon()
    app.quit(icon)
    assert closed == [1] and icon.stopped is True
