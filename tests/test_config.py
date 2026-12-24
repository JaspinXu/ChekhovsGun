"""config.toml: forgiving about shapes, loud about mistakes."""

from __future__ import annotations

import logging

from chekhovsgun.config import load_config


def _write(home, text):
    home.mkdir(parents=True, exist_ok=True)
    (home / "config.toml").write_text(text, encoding="utf-8")


def test_string_values_are_coerced_to_the_field_type(tmp_path, monkeypatch):
    for name in ("CHEKHOVSGUN_BILIBILI_FOLDERS", "CHEKHOVSGUN_PORT", "CHEKHOVSGUN_COMMENTS_ENABLED"):
        monkeypatch.delenv(name, raising=False)
    _write(tmp_path, """
[bilibili]
folders = "123, 456"
[server]
port = "8701"
[comments]
enabled = "false"
min_likes = 5.0
[retrieval]
min_confidence = "0.4"
""")
    cfg = load_config(tmp_path)
    assert cfg.bilibili.folders == ["123", "456"]
    assert cfg.server.port == 8701
    assert cfg.comments.enabled is False
    assert cfg.comments.min_likes == 5
    assert cfg.retrieval.min_confidence == 0.4


def test_a_broken_file_warns_and_falls_back_to_defaults(tmp_path, caplog):
    _write(tmp_path, "[server\nport = 1")
    with caplog.at_level(logging.WARNING, logger="chekhovsgun.config"):
        cfg = load_config(tmp_path)
    assert cfg.server.port == 8700
    assert "not valid TOML" in caplog.text


def test_bad_values_and_unknown_keys_are_reported_not_applied(tmp_path, caplog, monkeypatch):
    monkeypatch.delenv("CHEKHOVSGUN_PORT", raising=False)
    _write(tmp_path, '[server]\nport = "eighty"\nprot = 1\n[nope]\nx = 1\n')
    with caplog.at_level(logging.WARNING, logger="chekhovsgun.config"):
        cfg = load_config(tmp_path)
    assert cfg.server.port == 8700
    assert "server.port ignored" in caplog.text
    assert "unknown key server.prot" in caplog.text
    assert "unknown section [nope]" in caplog.text


def test_save_settings_is_safe_under_concurrent_writes(tmp_path):
    import threading

    from chekhovsgun.config import Config, save_settings, tomllib

    cfg = Config(home=tmp_path)
    errors: list[Exception] = []

    def writer(section: str, key: str, value: str) -> None:
        try:
            for i in range(15):
                save_settings(cfg, {section: {key: f"{value}-{i}"}})
        except Exception as exc:
            errors.append(exc)

    threads = [
        threading.Thread(target=writer, args=("youtube", "api_key", "yt")),
        threading.Thread(target=writer, args=("bilibili", "sessdata", "bili")),
    ]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)

    assert not errors, errors
    data = tomllib.loads(cfg.config_file.read_text(encoding="utf-8"))
    assert data["youtube"]["api_key"] == "yt-14"
    assert data["bilibili"]["sessdata"] == "bili-14"
    assert not list(tmp_path.glob(".config.*.tmp"))
