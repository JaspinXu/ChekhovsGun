"""Backend robustness: config encodings, import formats, demo isolation, server input limits."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from chekhovsgun.adapters.local import LocalFileAdapter
from chekhovsgun.config import Config, load_config
from chekhovsgun.engine import Engine
from chekhovsgun.server.app import create_app

TOML = '[bilibili]\nsessdata = "abc123"\n'


@pytest.fixture(autouse=True)
def _clean_env(monkeypatch):
    for name in ("CHEKHOVSGUN_BILIBILI_SESSDATA", "BILIBILI_SESSDATA", "CHEKHOVSGUN_BILIBILI_UID", "BILIBILI_UID"):
        monkeypatch.delenv(name, raising=False)


# ----------------------------------------------------------------- M09
@pytest.mark.parametrize(
    "encoding", ["utf-8", "utf-8-sig", "utf-16"],
)
def test_config_toml_survives_windows_encodings(tmp_path, encoding):
    (tmp_path / "config.toml").write_bytes(TOML.encode(encoding))
    assert load_config(tmp_path).bilibili.sessdata == "abc123"


def test_config_toml_in_gbk_is_read(tmp_path):
    text = '# 备注：我的配置\n[bilibili]\nsessdata = "abc123"\n'
    (tmp_path / "config.toml").write_bytes(text.encode("gbk"))
    assert load_config(tmp_path).bilibili.sessdata == "abc123"


def test_non_ascii_cookie_is_dropped_with_a_warning_and_status_still_works(tmp_path, monkeypatch):
    monkeypatch.setenv("CHEKHOVSGUN_BILIBILI_SESSDATA", "：a1b2c3")
    monkeypatch.setenv("CHEKHOVSGUN_BILIBILI_UID", "小明")
    cfg = load_config(tmp_path / "home")
    assert cfg.bilibili.sessdata == "" and cfg.bilibili.dedeuserid == ""
    assert len(cfg.config_warnings) == 2
    cfg.bilibili.cookie_header().encode("ascii")
    engine = Engine(cfg)
    try:
        status = engine.status()
    finally:
        engine.close()
    assert status["config_warnings"] == cfg.config_warnings
    bili = next(a for a in status["adapters"] if a["name"] == "bilibili")
    assert "config.toml" in bili["hint"] and "sessdata" in bili["hint"]


def test_status_survives_an_adapter_that_fails_to_build(config, monkeypatch):
    engine = Engine(config)
    try:
        def boom():
            raise UnicodeEncodeError("ascii", "x", 0, 1, "bad")
        monkeypatch.setattr(engine, "adapters", lambda *a, **k: iter([_Broken(config)]))
        status = engine.status()
    finally:
        engine.close()
    assert status["adapters"][0]["configured"] is False


class _Broken(LocalFileAdapter):
    @property
    def configured(self):
        raise RuntimeError("bad cookie")


# ----------------------------------------------------------------- M11
def _import(config, path):
    adapter = LocalFileAdapter(config, path)
    return list(adapter.list_saved())


def test_excel_utf8_csv_with_bom_keeps_its_url_column(config, tmp_path):
    p = tmp_path / "excel.csv"
    p.write_bytes("url,title\r\nhttps://www.zhihu.com/question/1/answer/2,注意力\r\n".encode("utf-8-sig"))
    (item,) = _import(config, p)
    assert item.url.startswith("https://www.zhihu.com/") and item.source == "zhihu"


def test_takeout_playlist_csv_maps_video_id_to_a_youtube_url(config, tmp_path):
    p = tmp_path / "Liked videos.csv"
    p.write_text("Video ID,Playlist Video Creation Timestamp\ndQw4w9WgXcQ,2024-01-01T00:00:00+00:00\n", encoding="utf-8")
    (item,) = _import(config, p)
    assert item.url == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
    assert item.source == "youtube"


def test_takeout_watch_history_json_uses_title_url(config, tmp_path):
    p = tmp_path / "watch-history.json"
    p.write_text(json.dumps([{
        "title": "Watched Attention explained",
        "titleUrl": "https://www.youtube.com/watch?v=abcdefghijk",
        "subtitles": [{"name": "Some Channel", "url": "https://www.youtube.com/channel/x"}],
    }]), encoding="utf-8")
    (item,) = _import(config, p)
    assert item.url == "https://www.youtube.com/watch?v=abcdefghijk"
    assert item.title == "Attention explained" and item.author == "Some Channel"


# ----------------------------------------------------------------- M14
def test_demo_does_not_touch_the_real_library(tmp_path, monkeypatch, capsys):
    from chekhovsgun import cli

    monkeypatch.setenv("CHEKHOVSGUN_HOME", str(tmp_path / "home"))
    assert cli.main(["demo"]) == 0
    real = Engine(Config(home=tmp_path / "home"))
    try:
        assert real.store.stats()["items"] == 0
    finally:
        real.close()


# ----------------------------------------------------------------- L15 / L16
@pytest.fixture
def client(config):
    engine = Engine(config)
    with TestClient(create_app(config, engine), base_url="http://127.0.0.1:8700") as c:
        yield c
    engine.close()


def test_oversized_body_is_refused_before_parsing(client):
    big = json.dumps({"url": "https://example.com/a", "text": "word " * 2_000_000})
    resp = client.post("/api/capture", content=big, headers={"Content-Type": "application/json"})
    assert resp.status_code == 413


def test_oversized_chunked_body_without_content_length_is_refused(client):
    def gen():
        yield b'{"url":"https://example.com/a","text":"'
        for _ in range(12):
            yield b"x" * 1_000_000
        yield b'"}'
    resp = client.post("/api/capture", content=gen(), headers={"Content-Type": "application/json"})
    assert resp.status_code == 413


@pytest.mark.parametrize("url", ["javascript://x.com/%0aalert(1)", "file:///C:/Windows/win.ini", "data:text/html,hi"])
def test_non_http_urls_are_rejected(client, url):
    resp = client.post("/api/capture", json={"url": url, "title": "x", "text": "hello world body text"})
    assert resp.status_code == 422
    assert client.get("/api/items").json()["items"] == []


def test_dashboard_only_links_http_urls():
    from pathlib import Path
    js = (Path(__file__).parents[1] / "chekhovsgun/server/static/app.js").read_text(encoding="utf-8")
    assert "safeHref" in js


# ----------------------------------------------------------------- M15 / L14
def test_a_running_older_version_is_reported_not_silently_adopted(config, monkeypatch):
    from chekhovsgun import tray

    app = tray.TrayApp(config)
    monkeypatch.setattr(tray, "_import_pystray", lambda: object())
    monkeypatch.setattr(app, "start_server", lambda: (_ for _ in ()).throw(tray.PortInUse("taken")))
    monkeypatch.setattr(app, "running_version", lambda: "0.0.1")
    opened = []
    monkeypatch.setattr(app, "open_dashboard", lambda *a: opened.append(1))
    try:
        with pytest.raises(tray.OldVersionRunning) as info:
            app.run(open_browser=True)
    finally:
        app.engine.close()
    assert not opened
    assert "0.0.1" in tray.port_advice(info.value, 8700, "x") and "退出" in tray.port_advice(info.value, 8700, "x")


def test_reserved_port_is_told_apart_from_a_taken_one(tmp_path):
    from chekhovsgun import tray

    cfg = tmp_path / "config.toml"
    taken = tray.port_advice(tray.PortInUse("x"), 8700, cfg)
    reserved = tray.port_advice(tray.PortInUse("x", reserved=True), 8700, cfg)
    assert "占用" in taken and "保留" in reserved and "保留" not in taken
    for text in (taken, reserved):
        assert "[server]" in text and "服务地址" in text and str(cfg) in text


def test_bind_permission_error_marks_the_port_reserved(config, monkeypatch):
    from chekhovsgun import tray

    err = OSError(10013, "forbidden")
    monkeypatch.setattr(tray, "_ON_WINDOWS", True)  # WSAEACCES is a Windows error
    monkeypatch.setattr(tray, "_port_error", lambda host, port: err)
    app = tray.TrayApp(config)
    try:
        with pytest.raises(tray.PortInUse) as info:
            app.start_server()
    finally:
        app.engine.close()
    assert info.value.reserved is True


# ----------------------------------------------------------------- X02
def test_recent_list_drops_events_of_deleted_items(client):
    client.post("/api/capture", json={"url": "https://example.com/a", "title": "t", "text": "hello world body text"})
    assert any(e["kind"] == "captured" for e in client.get("/api/events").json()["events"])
    item_id = client.get("/api/items").json()["items"][0]["id"]
    client.delete(f"/api/items/{item_id}")
    assert not any(e["kind"] == "captured" for e in client.get("/api/events").json()["events"])


def test_dashboard_uses_product_name_and_a_hedged_privacy_line():
    from pathlib import Path
    html = (Path(__file__).parents[1] / "chekhovsgun/server/static/index.html").read_text(encoding="utf-8")
    assert "藏知" not in html and "Chekhovs" in html
    assert "全部在本地运行" not in html and "默认在本地运行" in html


# ----------------------------------------------------------------- review follow-ups
def test_dashboard_save_keeps_other_sections_in_a_bom_config(config):
    from chekhovsgun.config import save_settings
    text = '[server]\nport = 8765\n\n[youtube]\nplaylists = ["PL1"]\n'
    config.config_file.write_bytes(text.encode("utf-8-sig"))
    save_settings(config, {"bilibili": {"sessdata": "abc"}})
    again = load_config(config.home)
    assert again.server.port == 8765 and again.youtube.playlists == ["PL1"]
    assert again.bilibili.sessdata == "abc"


def test_dashboard_save_does_not_overwrite_an_unparseable_config(config):
    from chekhovsgun.config import save_settings
    config.config_file.write_bytes(b"[server\nport = ??\n")
    with pytest.raises(OSError):
        save_settings(config, {"bilibili": {"sessdata": "abc"}})
    assert config.config_file.read_bytes() == b"[server\nport = ??\n"


@pytest.mark.parametrize("url", ["java\nscript:alert(1)", "java\tscript:alert(1)", "foo", "https://x.com/a b", "https://x.com/\x00"])
def test_odd_urls_are_rejected(client, url):
    resp = client.post("/api/capture", json={"url": url, "title": "x", "text": "hello world body text"})
    assert resp.status_code == 422
    assert client.get("/api/items").json()["items"] == []


def test_dashboard_applies_safe_href_to_the_title_link():
    from pathlib import Path
    js = (Path(__file__).parents[1] / "chekhovsgun/server/static/app.js").read_text(encoding="utf-8")
    assert 'href="${esc(safeHref(link))}"' in js


@pytest.mark.parametrize("value", ["abc def", "abc\x01def", "abc\tdef"])
def test_whitespace_and_control_chars_in_cookie_are_dropped(tmp_path, monkeypatch, value):
    monkeypatch.setenv("CHEKHOVSGUN_BILIBILI_SESSDATA", value)
    cfg = load_config(tmp_path)
    assert cfg.bilibili.sessdata == "" and cfg.config_warnings


def test_dashboard_refuses_a_non_ascii_cookie(client):
    resp = client.post("/api/credentials", json={"bilibili_sessdata": "：abc"})
    assert resp.status_code == 422
    assert client.get("/api/credentials").json()["bilibili_sessdata"] is False



def test_a_newer_copy_already_running_is_not_called_old(tmp_path):
    from chekhovsgun import tray

    text = tray.port_advice(tray.OldVersionRunning("0.3.3", "0.3.2"), 8700, tmp_path / "config.toml")
    assert "旧版 0.3.3" not in text and "0.3.3" in text


def test_only_windows_calls_a_permission_error_reserved():
    from chekhovsgun import tray

    # Linux/macOS: EACCES is a privileged port (< 1024), not a Windows reservation.
    assert tray._is_reserved(PermissionError(13, "Permission denied"), windows=False) is False
    assert tray._is_reserved(OSError(10013, "forbidden"), windows=True) is True


# ------------------------------------------------------------- LLM request
@pytest.mark.parametrize(
    ("base_url", "model", "field", "temperature"),
    [
        ("https://api.deepseek.com/v1", "deepseek-chat", "max_tokens", True),
        ("https://api.deepseek.com/v1", "deepseek-reasoner", "max_tokens", False),
        ("https://api.openai.com/v1", "gpt-4o-mini", "max_completion_tokens", True),
        ("https://x.openai.azure.com/openai", "gpt-4o", "max_completion_tokens", True),
        ("https://openrouter.ai/api/v1", "gpt-5-mini", "max_completion_tokens", False),
        ("https://api.openai.com/v1", "o4-mini", "max_completion_tokens", False),
        ("http://127.0.0.1:11434/v1", "qwen2.5", "max_tokens", True),
    ],
)
def test_llm_request_fits_the_service_and_model(base_url, model, field, temperature):
    from chekhovsgun.config import LLMConfig
    from chekhovsgun.llm.explain import request_body

    body = request_body(LLMConfig(model=model, api_key="k"), base_url, [])
    other = "max_tokens" if field == "max_completion_tokens" else "max_completion_tokens"
    assert field in body and other not in body
    assert ("temperature" in body) is temperature
    # A thinking model pays for its thinking out of the same limit.
    assert body[field] == (400 if temperature else 4000)
