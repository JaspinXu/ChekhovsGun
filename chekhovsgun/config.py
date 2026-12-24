"""Configuration: environment variables, optional TOML file, sane defaults.

Precedence (highest first):  explicit kwargs  >  env vars  >  config file  >  defaults.
Nothing here is required — ChekhovsGun runs with zero credentials using the
built-in local embedder; credentials only unlock the two source adapters.
"""

from __future__ import annotations

import json
import logging
import os
import tempfile
import threading
from dataclasses import asdict, dataclass, field, fields
from pathlib import Path
from typing import Any

try:  # Python 3.11+
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - Python 3.10
    try:
        import tomli as tomllib  # type: ignore[no-redef]
    except ModuleNotFoundError:
        tomllib = None  # type: ignore[assignment]

log = logging.getLogger(__name__)

APP_NAME = "chekhovsgun"


def default_home() -> Path:
    """Where the index and config live. Override with CHEKHOVSGUN_HOME."""
    env = os.environ.get("CHEKHOVSGUN_HOME")
    if env:
        return Path(env).expanduser()
    base = os.environ.get("XDG_DATA_HOME") or os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base).expanduser() / APP_NAME
    return Path.home() / f".{APP_NAME}"


def _env(*names: str, default: str = "") -> str:
    for name in names:
        value = os.environ.get(name)
        if value:
            return value.strip()
    return default


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name)
    if not raw:
        return default
    try:
        return float(raw)
    except ValueError:
        return default


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


@dataclass
class YouTubeConfig:
    """YouTube Data API v3 access.

    ``api_key`` is enough for public/unlisted playlists. Liked videos (``LL``)
    need an OAuth access token. Watch Later (``WL``) is not available through
    the API at all (it returns empty since 2016), so it is not synced.
    """

    api_key: str = ""
    oauth_token: str = ""
    playlists: list[str] = field(default_factory=list)
    transcript_langs: list[str] = field(default_factory=lambda: ["zh-Hans", "zh-CN", "zh", "en"])

    @property
    def configured(self) -> bool:
        return bool(self.api_key or self.oauth_token)


@dataclass
class BilibiliConfig:
    """Bilibili web API access — driven entirely by browser cookies."""

    sessdata: str = ""
    bili_jct: str = ""
    dedeuserid: str = ""
    buvid3: str = ""
    folders: list[str] = field(default_factory=list)  # media_id list; empty = all

    @property
    def configured(self) -> bool:
        return bool(self.sessdata)

    def cookie_header(self) -> str:
        parts = []
        if self.sessdata:
            parts.append(f"SESSDATA={self.sessdata}")
        if self.bili_jct:
            parts.append(f"bili_jct={self.bili_jct}")
        if self.dedeuserid:
            parts.append(f"DedeUserID={self.dedeuserid}")
        parts.append(f"buvid3={self.buvid3 or 'A1B2C3D4-0000-0000-0000-000000000000infoc'}")
        return "; ".join(parts)


@dataclass
class EmbeddingConfig:
    """Pluggable embedding backend.

    * ``local``  — dependency-free hashed n-gram vectors (default, works offline)
    * ``openai`` — any OpenAI-compatible endpoint (OpenAI, DashScope, SiliconFlow, Ollama…)
    * ``sentence-transformers`` — local neural model, if the package is installed
    """

    backend: str = "local"
    model: str = ""
    api_key: str = ""
    base_url: str = ""
    #: 0 means "the backend's own size" (512 for ``local``, the model's native
    #: size for the others). Set it to shrink a ``text-embedding-3-*`` model's
    #: vectors via the API's ``dimensions`` parameter, or to resize ``local``.
    dimensions: int = 0
    batch_size: int = 64


@dataclass
class LLMConfig:
    """Optional generator used to write the one-paragraph "why this matters"."""

    enabled: bool = True
    backend: str = "openai"
    model: str = "gpt-4o-mini"
    api_key: str = ""
    base_url: str = ""
    temperature: float = 0.3
    max_tokens: int = 400
    language: str = "auto"  # auto | zh | en
    #: Seconds before giving up and using the extractive fallback. The LLM only
    #: runs when a caller explicitly asks for it, never on the popup path.
    timeout: float = 8.0

    @property
    def usable(self) -> bool:
        return self.enabled and bool(self.api_key)


@dataclass
class WhisperConfig:
    """Local speech-to-text fallback for videos without subtitles.

    Off by default only in the sense that its dependencies are optional; when
    they are installed it runs automatically for items whose adapter returned
    no captions. See :mod:`chekhovsgun.transcribe`.
    """

    enabled: bool = True
    model: str = "small"  # tiny | base | small | medium | large-v3
    device: str = "auto"
    compute_type: str = "int8"  # int8 on CPU, float16 on a GPU
    language: str = ""  # empty = autodetect
    beam_size: int = 1  # greedy: ~2x faster, and subtitles do not need beam search
    #: Skip anything longer than this — a three-hour stream is not worth an hour of CPU.
    max_duration_seconds: int = 2700
    #: Wall-clock ceiling per sync, so an overnight job cannot run for days.
    run_budget_seconds: int = 1800
    #: yt-dlp cookie source for members-only or region-locked audio, e.g. "chrome".
    cookies_from_browser: str = ""


@dataclass
class CommentsConfig:
    """Top comments as a retrieval source.

    Comment threads routinely carry what the video itself does not: corrections,
    the missing prerequisite, a better explanation, timestamps to the part that
    matters. They are plain text, so they cost one cheap request per item —
    by far the best quality-per-byte of any content this project ingests.
    """

    enabled: bool = True
    max_per_item: int = 15
    #: Floors that drop "沙发", "first", and pure emoji without dropping substance.
    min_likes: int = 3
    min_chars: int = 15
    #: Fold each thread's top replies into its chunk, keeping the exchange intact.
    include_replies: bool = True
    max_replies_per_thread: int = 2


@dataclass
class RetrievalConfig:
    chunk_chars: int = 420
    chunk_overlap_chars: int = 80
    chunk_max_seconds: float = 90.0
    top_k_chunks: int = 40
    top_k_items: int = 5
    dense_weight: float = 0.6
    lexical_weight: float = 0.4
    rrf_k: int = 60
    #: Minimum :attr:`~chekhovsgun.models.ItemHit.confidence` for a result to be
    #: returned at all with the hashing encoder. Raise it if the popup fires too
    #: eagerly. Set on the relevance eval (``eval/``): at 0.33 every lexical trap
    #: (same words, different subject) stays quiet; at 0.30 they start to pop.
    min_confidence: float = 0.33
    #: The same floor when a neural encoder produced the vectors, where
    #: confidence is another sum (``confidence_neural``). Picked on the first
    #: eval set and checked on two others (``eval/README.md``).
    min_confidence_neural: float = 0.45
    #: What the words a save shares with the query add to its similarity, when
    #: the query is a page and when it was typed into the search box.
    word_weight: float = 0.1
    word_weight_typed: float = 0.3
    #: Secondary, relative cut against the best hit of this query.
    min_score_ratio: float = 0.45
    #: How far above the floor a page's title alone must match a title-only
    #: save (one scanned from a favourites folder) before that save may fire
    #: with hashed vectors, and any title-only save in the other language.
    #: The like-with-like reading is easy to satisfy with template words, so it
    #: has to be clearly confident, and the whole page must point to that save.
    title_match_margin: float = 0.08
    #: A page and a save in different languages share no words, so the floors
    #: above can never be met. For those the encoder decides alone (see
    #: ``Store.cross_language_scan``): the best save's similarity plus its lead
    #: over the second must reach this. The lead is what tells "this very
    #: question" from "the same field".
    cross_language_floor: float = 0.55
    #: Saves each language needs before its mean says anything about the language.
    cross_language_min_items: int = 8
    #: How far below the floor a save may sit and still be shown to the optional
    #: LLM review in the extension. The Python side does not run the review; the
    #: value is here so both configs have the same shape.
    llm_review_slack: float = 0.12
    #: How many passages one saved item may contribute to the candidate list.
    max_chunks_per_item: int = 4
    #: Items you marked 已学完 stop firing. They stay fully searchable — the
    #: point is to stop being interrupted about them, not to hide them.
    exclude_digested: bool = True
    exclude_same_video: bool = True
    #: The popup stays silent until the library holds at least this many items.
    #:
    #: Confidence leans on IDF, and IDF means nothing over a handful of
    #: documents: in a three-item library every word looks rare, so a page about
    #: choosing a coffee grinder matches a post about choosing an index on the
    #: strength of the shared word 选择 alone — scoring 0.38, indistinguishable
    #: from a genuine five-term match. Sweeping a fixed set of unrelated queries
    #: across growing library sizes put the false fires at 2/6 up to twelve
    #: items and 0/6 from fifteen on, with every true match firing throughout;
    #: hence the value here. Rather than distort scoring that is correct at
    #: normal sizes, the popup waits until it has enough to be right, and the
    #: dashboard shows how many more saves that takes so the quiet reads as
    #: "not yet" rather than "broken". Explicit search is never gated.
    min_library_items: int = 15


@dataclass
class ServerConfig:
    host: str = "127.0.0.1"
    port: int = 8700
    #: Extra web origins allowed to call the API cross-origin. Empty by
    #: default: the extension calls from its own service worker, never from the
    #: YouTube/Bilibili page, so no website needs read/write access to the library.
    cors_origins: list[str] = field(default_factory=list)
    #: Accept calls from browser-extension origins at all.
    allow_extension_origins: bool = True
    #: Pin the extension(s) allowed to call: Chrome extension ids and/or
    #: Firefox moz-extension UUIDs. Empty means any extension origin, which is
    #: the only thing that works out of the box for an unpacked extension whose
    #: id is not known in advance — at the cost of trusting every installed
    #: extension. Set CHEKHOVSGUN_EXTENSION_IDS to close that gap.
    extension_ids: list[str] = field(default_factory=list)
    #: Host names (besides loopback, IP literals and ``host``) the server
    #: answers to. Anything else is refused, which is what stops DNS rebinding.
    allowed_hosts: list[str] = field(default_factory=list)


@dataclass
class Config:
    home: Path = field(default_factory=default_home)
    db_path: Path | None = None
    youtube: YouTubeConfig = field(default_factory=YouTubeConfig)
    bilibili: BilibiliConfig = field(default_factory=BilibiliConfig)
    embedding: EmbeddingConfig = field(default_factory=EmbeddingConfig)
    llm: LLMConfig = field(default_factory=LLMConfig)
    retrieval: RetrievalConfig = field(default_factory=RetrievalConfig)
    whisper: WhisperConfig = field(default_factory=WhisperConfig)
    comments: CommentsConfig = field(default_factory=CommentsConfig)
    server: ServerConfig = field(default_factory=ServerConfig)
    request_timeout: float = 20.0
    user_agent: str = (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
    )

    def __post_init__(self) -> None:
        self.home = Path(self.home).expanduser()
        if self.db_path is None:
            self.db_path = self.home / "index.db"
        else:
            self.db_path = Path(self.db_path).expanduser()
        #: Plain-language notes about settings that were dropped; shown in the dashboard.
        self.config_warnings: list[str] = []

    # ------------------------------------------------------------------ IO --
    def ensure_home(self) -> Path:
        self.home.mkdir(parents=True, exist_ok=True)
        return self.home

    @property
    def config_file(self) -> Path:
        return self.home / "config.toml"

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["home"] = str(self.home)
        data["db_path"] = str(self.db_path)
        return data

    def redacted(self) -> dict[str, Any]:
        """Same shape as :meth:`to_dict` but safe to show in the dashboard."""
        data = self.to_dict()
        for section, keys in (
            ("youtube", ("api_key", "oauth_token")),
            ("bilibili", ("sessdata", "bili_jct", "dedeuserid", "buvid3")),
            ("embedding", ("api_key",)),
            ("llm", ("api_key",)),
        ):
            for key in keys:
                if data[section].get(key):
                    data[section][key] = "***"
        return data


_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off", ""}


def _coerce(value: Any, type_name: str) -> Any:
    """Convert a TOML value to the type a config field declares.

    Hand-written config files say ``folders = "123,456"`` or ``port = "8701"``
    as often as they use the proper TOML types; either way the rest of the
    code must get a list or an int, not a string it will iterate character by
    character. Raises ValueError when there is no sensible conversion.
    """
    kind = type_name.replace(" ", "")
    if kind.startswith("list"):
        if isinstance(value, str):
            return [part.strip() for part in value.split(",") if part.strip()]
        if isinstance(value, (list, tuple)):
            return [str(part).strip() for part in value if str(part).strip()]
        raise ValueError(f"expected a list, got {value!r}")
    if kind == "bool":
        if isinstance(value, bool):
            return value
        if isinstance(value, (int, float)):
            return bool(value)
        if isinstance(value, str) and value.strip().lower() in _TRUE | _FALSE:
            return value.strip().lower() in _TRUE
        raise ValueError(f"expected true/false, got {value!r}")
    if kind == "int":
        if isinstance(value, bool):
            raise ValueError(f"expected a number, got {value!r}")
        if isinstance(value, float) and value.is_integer():
            return int(value)
        return int(str(value).strip()) if not isinstance(value, int) else value
    if kind == "float":
        if isinstance(value, bool):
            raise ValueError(f"expected a number, got {value!r}")
        return float(str(value).strip()) if isinstance(value, str) else float(value)
    if kind == "str":
        if isinstance(value, (dict, list)):
            raise ValueError(f"expected text, got {value!r}")
        return str(value)
    return value


def _decode_config(data: bytes) -> str:
    """Text of a config file saved by whatever Windows tool the user had.

    Notepad adds a UTF-8 BOM, PowerShell 5 / ``echo >`` write UTF-16, and a
    Chinese-locale editor may save GBK; plain ``utf-8`` rejects all three.
    """
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        import locale

        return data.decode(locale.getpreferredencoding(False) or "gbk", errors="replace")


def _merge_file(cfg: Config, path: Path) -> None:
    """Overlay ``config.toml`` onto the defaults.

    A broken file is never fatal — the server must still start — but it is
    never silent either: a parse error or a value of the wrong shape is logged
    with the file and key, because "my setting is ignored" is otherwise
    impossible to debug.
    """
    if not path.is_file():
        return
    if tomllib is None:  # pragma: no cover - Python 3.10 without tomli
        log.warning("ignoring %s: reading TOML on Python 3.10 needs `pip install tomli`", path)
        return
    try:
        raw = tomllib.loads(_decode_config(path.read_bytes()))
    except Exception as exc:
        log.warning("ignoring %s: not valid TOML (%s); using defaults and env vars", path, exc)
        cfg.config_warnings.append(f"config.toml 读不了（{exc}），已忽略，当前用的是默认设置。")
        return
    for section_name, section in raw.items():
        target = getattr(cfg, section_name, None)
        if target is None or not isinstance(section, dict) or not hasattr(target, "__dataclass_fields__"):
            log.warning("%s: unknown section [%s] ignored", path, section_name)
            continue
        types = {f.name: str(f.type) for f in fields(target)}
        for key, value in section.items():
            if key not in types:
                log.warning("%s: unknown key %s.%s ignored", path, section_name, key)
                continue
            try:
                setattr(target, key, _coerce(value, types[key]))
            except (TypeError, ValueError) as exc:
                log.warning("%s: %s.%s ignored (%s)", path, section_name, key, exc)


def _bad_cookie_value(name: str, value: str) -> bool:
    if not value:
        return False
    if not value.isascii() or any(ord(c) <= 32 or ord(c) == 127 or c == ";" for c in value):
        return True
    return name == "dedeuserid" and not value.isdigit()


def _validate_bilibili(cfg: Config) -> None:
    """Drop cookie values an HTTP header cannot carry, and say which.

    A full-width colon or a nickname pasted into a cookie field would otherwise
    crash every request that builds the Bilibili client, including /api/status.
    """
    bi = cfg.bilibili
    for name, label in (("sessdata", "sessdata"), ("bili_jct", "bili_jct"), ("dedeuserid", "dedeuserid"), ("buvid3", "buvid3")):
        value = getattr(bi, name)
        if _bad_cookie_value(name, value):
            setattr(bi, name, "")
            cfg.config_warnings.append(
                f"哔哩哔哩的 {label} 里有不能用的字符（中文、全角符号或空格？）"
                + ("，UID 应是纯数字" if name == "dedeuserid" else "")
                + "，已忽略。请重新从浏览器复制。"
            )


def _toml_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, (list, tuple)):
        return "[" + ", ".join(_toml_value(v) for v in value) + "]"
    # JSON leaves DEL raw, but TOML basic strings forbid it.
    return json.dumps(str(value), ensure_ascii=False).replace("\x7f", "\\u007f")


def _dump_toml(data: dict[str, Any]) -> str:
    """Minimal TOML writer for the flat sections config.toml uses."""
    lines: list[str] = []
    for section, table in data.items():
        if not isinstance(table, dict):
            continue
        lines.append(f"[{section}]")
        for key, value in table.items():
            if not isinstance(value, dict):
                lines.append(f"{key} = {_toml_value(value)}")
        lines.append("")
    return "\n".join(lines)


_SAVE_LOCK = threading.Lock()


def save_settings(cfg: Config, updates: dict[str, dict[str, Any]]) -> None:
    """Merge ``updates`` ({section: {key: value}}) into config.toml and the live config.

    The file is rewritten from its parsed form, so comments in it are lost;
    keeping the user's own values and sections is the part that matters.
    """
    for name, value in updates.get("bilibili", {}).items():
        if _bad_cookie_value(name, str(value)):
            raise ValueError(f"哔哩哔哩的 {name} 里有不能用的字符（中文、全角符号或空格？）。请重新从浏览器复制。")

    with _SAVE_LOCK:
        existing: dict[str, Any] = {}
        path = cfg.config_file
        if path.is_file() and tomllib is not None:
            try:
                existing = tomllib.loads(_decode_config(path.read_bytes()))
            except Exception as exc:
                # Rewriting from only the new values would silently drop every other setting.
                raise OSError(f"config.toml 解析不了（{exc}），为免丢掉你的其他设置，没有改它。请先修好或删掉它。") from exc
        for section, values in updates.items():
            existing.setdefault(section, {}).update(values)
        text = _dump_toml(existing)
        if tomllib is not None:
            tomllib.loads(text)  # never replace a good file with one the next load would drop
        cfg.ensure_home()
        tmp_path: str | None = None
        try:
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=path.parent,
                prefix=".config.",
                suffix=".tmp",
                delete=False,
            ) as tmp_file:
                tmp_path = tmp_file.name
                tmp_file.write(text)
            try:
                os.chmod(tmp_path, 0o600)
            except OSError:  # pragma: no cover - not supported everywhere (Windows)
                pass
            os.replace(tmp_path, path)
            tmp_path = None
        finally:
            if tmp_path is not None:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass
        # Only now: a failed write must not leave syncs running on an unsaved value.
        for section, values in updates.items():
            target = getattr(cfg, section)
            for key, value in values.items():
                setattr(target, key, value)


def load_config(home: str | Path | None = None) -> Config:
    """Build a :class:`Config` from the config file then the environment."""
    cfg = Config(home=Path(home).expanduser() if home else default_home())
    _merge_file(cfg, cfg.config_file)

    yt = cfg.youtube
    yt.api_key = _env("CHEKHOVSGUN_YOUTUBE_API_KEY", "YOUTUBE_API_KEY", default=yt.api_key)
    yt.oauth_token = _env("CHEKHOVSGUN_YOUTUBE_OAUTH_TOKEN", default=yt.oauth_token)
    if playlists := _env("CHEKHOVSGUN_YOUTUBE_PLAYLISTS"):
        yt.playlists = [p.strip() for p in playlists.split(",") if p.strip()]

    bi = cfg.bilibili
    bi.sessdata = _env("CHEKHOVSGUN_BILIBILI_SESSDATA", "BILIBILI_SESSDATA", default=bi.sessdata)
    bi.bili_jct = _env("CHEKHOVSGUN_BILIBILI_JCT", "BILIBILI_JCT", default=bi.bili_jct)
    bi.dedeuserid = _env("CHEKHOVSGUN_BILIBILI_UID", "BILIBILI_UID", default=bi.dedeuserid)
    bi.buvid3 = _env("CHEKHOVSGUN_BILIBILI_BUVID3", default=bi.buvid3)
    if folders := _env("CHEKHOVSGUN_BILIBILI_FOLDERS"):
        bi.folders = [f.strip() for f in folders.split(",") if f.strip()]
    _validate_bilibili(cfg)

    emb = cfg.embedding
    emb.backend = _env("CHEKHOVSGUN_EMBEDDING_BACKEND", default=emb.backend)
    emb.model = _env("CHEKHOVSGUN_EMBEDDING_MODEL", default=emb.model)
    emb.api_key = _env("CHEKHOVSGUN_EMBEDDING_API_KEY", "OPENAI_API_KEY", default=emb.api_key)
    emb.base_url = _env("CHEKHOVSGUN_EMBEDDING_BASE_URL", "OPENAI_BASE_URL", default=emb.base_url)
    emb.dimensions = _env_int("CHEKHOVSGUN_EMBEDDING_DIM", emb.dimensions)

    llm = cfg.llm
    llm.enabled = _env_bool("CHEKHOVSGUN_LLM_ENABLED", llm.enabled)
    llm.model = _env("CHEKHOVSGUN_LLM_MODEL", default=llm.model)
    # Deliberately no OPENAI_API_KEY fallback: that variable is set for other
    # tools, and inheriting it would start sending the page being viewed plus
    # saved passages to a third party without the user ever opting in here.
    llm.api_key = _env("CHEKHOVSGUN_LLM_API_KEY", default=llm.api_key)
    llm.base_url = _env("CHEKHOVSGUN_LLM_BASE_URL", default=llm.base_url)
    llm.language = _env("CHEKHOVSGUN_LLM_LANGUAGE", default=llm.language)
    llm.timeout = _env_float("CHEKHOVSGUN_LLM_TIMEOUT", llm.timeout)

    ret = cfg.retrieval
    ret.top_k_items = _env_int("CHEKHOVSGUN_TOP_K_ITEMS", ret.top_k_items)
    ret.min_confidence = _env_float("CHEKHOVSGUN_MIN_CONFIDENCE", ret.min_confidence)
    ret.min_confidence_neural = _env_float(
        "CHEKHOVSGUN_MIN_CONFIDENCE_NEURAL", ret.min_confidence_neural
    )
    ret.exclude_digested = _env_bool("CHEKHOVSGUN_EXCLUDE_DIGESTED", ret.exclude_digested)
    ret.min_library_items = _env_int("CHEKHOVSGUN_MIN_LIBRARY_ITEMS", ret.min_library_items)

    whisper = cfg.whisper
    whisper.enabled = _env_bool("CHEKHOVSGUN_WHISPER_ENABLED", whisper.enabled)
    whisper.model = _env("CHEKHOVSGUN_WHISPER_MODEL", default=whisper.model)
    whisper.device = _env("CHEKHOVSGUN_WHISPER_DEVICE", default=whisper.device)
    whisper.compute_type = _env("CHEKHOVSGUN_WHISPER_COMPUTE", default=whisper.compute_type)
    whisper.language = _env("CHEKHOVSGUN_WHISPER_LANGUAGE", default=whisper.language)
    whisper.max_duration_seconds = _env_int(
        "CHEKHOVSGUN_WHISPER_MAX_DURATION", whisper.max_duration_seconds
    )
    whisper.run_budget_seconds = _env_int(
        "CHEKHOVSGUN_WHISPER_BUDGET", whisper.run_budget_seconds
    )

    comments = cfg.comments
    comments.enabled = _env_bool("CHEKHOVSGUN_COMMENTS_ENABLED", comments.enabled)
    comments.max_per_item = _env_int("CHEKHOVSGUN_COMMENTS_MAX", comments.max_per_item)
    comments.min_likes = _env_int("CHEKHOVSGUN_COMMENTS_MIN_LIKES", comments.min_likes)

    srv = cfg.server
    srv.host = _env("CHEKHOVSGUN_HOST", default=srv.host)
    srv.port = _env_int("CHEKHOVSGUN_PORT", srv.port)
    if extension_ids := _env("CHEKHOVSGUN_EXTENSION_IDS"):
        srv.extension_ids = [e.strip() for e in extension_ids.split(",") if e.strip()]

    return cfg
