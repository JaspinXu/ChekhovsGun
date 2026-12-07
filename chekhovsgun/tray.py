"""System-tray runner: the server without a terminal.

The single biggest barrier to anyone else using this project was never a
feature — it was that the local API had to be started from a terminal and kept
there. A tray icon turns ChekhovsGun into something you install, start once,
and forget, which is the shape every comparable local-first tool ships in.

The tray is optional (``pip install -e ".[tray]"``); ``chekhovsgun serve``
still works exactly as before for anyone who prefers a terminal.
"""

from __future__ import annotations

import errno
import logging
import os
import socket
import threading
import time
import webbrowser
from collections.abc import Callable
from typing import Any

from . import __version__
from .config import Config, load_config
from .engine import Engine
from .ingest import summarize_reports

log = logging.getLogger(__name__)


class TrayUnavailable(RuntimeError):
    pass


class PortInUse(TrayUnavailable):
    """The configured port cannot be listened on.

    ``reserved`` is set when no program holds it but Windows refuses the bind
    (WSAEACCES, e.g. a Hyper-V / WSL / Docker excluded port range).
    """

    def __init__(self, message: str = "", *, reserved: bool = False) -> None:
        super().__init__(message)
        self.reserved = reserved


class OldVersionRunning(PortInUse):
    """Our own server answers on the port, but it is another version."""

    def __init__(self, running: str, current: str) -> None:
        super().__init__(f"ChekhovsGun {running} is running; this is {current}")
        self.running = running
        self.current = current


def _version_key(version: str) -> tuple[int, ...]:
    parts = []
    for part in str(version).split("."):
        digits = "".join(ch for ch in part if ch.isdigit())
        parts.append(int(digits) if digits else 0)
    return tuple(parts)


def port_advice(exc: PortInUse, port: int, config_file: Any) -> str:
    """What to tell a user who cannot start because of the port."""
    if isinstance(exc, OldVersionRunning) and _version_key(exc.running) > _version_key(exc.current):
        return (
            f"更新的版本 {exc.running} 已经在运行（托盘里有它的图标），不用再打开 {exc.current}。\n\n"
            "想换回旧版，先在托盘图标上右键 → 退出。"
        )
    if isinstance(exc, OldVersionRunning):
        return (
            f"旧版 {exc.running} 还在运行（托盘里有它的图标）。\n\n"
            f"请在托盘图标上右键 → 退出，再重新打开新版 {exc.current}。"
        )
    how_to_switch = (
        f"换一个端口：在 {config_file} 里写\n[server]\nport = 8711\n"
        "然后在浏览器扩展设置里把「服务地址」改成同一个端口。"
    )
    if exc.reserved:
        return (
            f"端口 {port} 被 Windows 保留了（常见于 Hyper-V、WSL、Docker），或者被别的程序独占。\n\n"
            + how_to_switch
        )
    return f"端口 {port} 被别的程序占用了，ChekhovsGun 没能启动。\n\n关掉占用它的程序，或者" + how_to_switch


def _import_pillow():
    try:
        from PIL import Image, ImageDraw  # type: ignore
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise TrayUnavailable(
            'the tray icon needs Pillow — run: pip install -e ".[tray]"'
        ) from exc
    return Image, ImageDraw


def _import_pystray():
    """Import pystray, mapping every failure mode onto one clear error.

    pystray picks and initialises a platform backend at *import* time, so on a
    headless Linux box (SSH, a container, a server) the import itself raises an
    X display error rather than ImportError. Catching only ImportError left
    those users with a raw Xlib traceback instead of "use `serve` instead".
    """
    try:
        import pystray  # type: ignore
    except ImportError as exc:  # pragma: no cover - depends on the environment
        raise TrayUnavailable(
            'tray support needs pystray — run: pip install -e ".[tray]"'
        ) from exc
    except Exception as exc:  # pragma: no cover - headless / no display
        raise TrayUnavailable(
            f"no system tray available on this machine ({exc}). "
            "Use `chekhovsgun serve` instead — it is the same server without the icon."
        ) from exc
    return pystray


def build_icon_image(size: int = 64):
    """The bookmark-with-a-spark mark, drawn at runtime.

    Drawn rather than loaded so a PyInstaller one-file build has no data
    dependency to resolve at startup.
    """
    Image, ImageDraw = _import_pillow()
    scale = 8
    s = size * scale
    image = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    accent = (224, 164, 88, 255)
    plate = (20, 23, 31, 255)
    draw.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.23), fill=plate)
    left, right = int(s * 0.30), int(s * 0.70)
    top, bottom = int(s * 0.20), int(s * 0.80)
    notch = int(s * 0.14)
    draw.polygon(
        [(left, top), (right, top), (right, bottom), (s // 2, bottom - notch), (left, bottom)],
        fill=accent,
    )
    draw.ellipse(
        [int(s * 0.60), int(s * 0.12), int(s * 0.60) + int(s * 0.20), int(s * 0.12) + int(s * 0.20)],
        fill=plate,
    )
    draw.ellipse(
        [int(s * 0.635), int(s * 0.155), int(s * 0.635) + int(s * 0.13), int(s * 0.155) + int(s * 0.13)],
        fill=(255, 226, 176, 255),
    )
    return image.resize((size, size), Image.LANCZOS)


def _port_error(host: str, port: int) -> OSError | None:
    """The error from trying to bind ``host:port``, or None if it can be bound."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except OSError as exc:
        return exc
    family, _, _, _, address = infos[0]
    with socket.socket(family, socket.SOCK_STREAM) as probe:
        if os.name != "nt":
            # Match uvicorn, so a port still in TIME_WAIT from the last run
            # is not reported as taken. On Windows this option would instead
            # let us bind *over* a live listener, so it is left off there.
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(address)
        except OSError as exc:
            return exc
    return None


#: Module-level so tests can play Windows on a Linux runner.
_ON_WINDOWS = os.name == "nt"


def _is_reserved(exc: OSError, *, windows: bool | None = None) -> bool:
    """WSAEACCES on Windows: a reserved range or an exclusive bind. Elsewhere EACCES is a port < 1024."""
    if windows is None:
        windows = _ON_WINDOWS
    return windows and (getattr(exc, "winerror", None) == 10013 or exc.errno in (10013, errno.EACCES))


def port_problem(host: str, port: int) -> str:
    """Why ``host:port`` cannot be listened on, or '' if it can."""
    exc = _port_error(host, port)
    return "" if exc is None else (exc.strerror or str(exc))


class TrayApp:
    def __init__(self, config: Config | None = None) -> None:
        self.config = config or load_config()
        self.engine = Engine(self.config)
        self._server: Any = None
        self._syncing = False
        self._last_sync = ""
        self._icon: Any = None
        self._stop = threading.Event()

    @property
    def url(self) -> str:
        return f"http://{self.config.server.host}:{self.config.server.port}/"

    # ---------------------------------------------------------------- server
    def _serve(self) -> None:
        import uvicorn

        from .server.app import create_app

        uvicorn_config = uvicorn.Config(
            create_app(self.config, self.engine),
            host=self.config.server.host,
            port=self.config.server.port,
            log_level="warning",
        )
        self._server = uvicorn.Server(uvicorn_config)
        self._server.run()

    def start_server(self) -> threading.Thread:
        host, port = self.config.server.host, self.config.server.port
        # uvicorn reports a bind failure by exiting its thread, which in a
        # tray app leaves an icon in front of nothing. Check first, and say so.
        error = _port_error(host, port)
        if error is not None:
            log.warning("cannot listen on %s:%s: %r", host, port, error)
            raise PortInUse(
                f"cannot listen on {host}:{port} ({error.strerror or error}). Is ChekhovsGun already "
                "running? Quit it from its tray icon, or start this one with --port.",
                reserved=_is_reserved(error),
            ) from error
        thread = threading.Thread(target=self._serve, name="chekhovsgun-server", daemon=True)
        thread.start()
        # Give uvicorn a moment to bind, so "open dashboard" right after launch
        # does not land on a connection error.
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            if self._server is not None and getattr(self._server, "started", False):
                break
            if not thread.is_alive():
                raise TrayUnavailable(f"the server on {host}:{port} failed to start; see the log")
            time.sleep(0.05)
        return thread

    def running_version(self) -> str | None:
        """The version of the ChekhovsGun server on our port, or None if it is not one."""
        import httpx

        try:
            response = httpx.get(f"{self.url}healthz", timeout=1.5)
            body = response.json()
            if response.status_code == 200 and body.get("ok") is True:
                return str(body.get("version") or "?")
        except Exception:
            pass
        return None

    def already_running(self) -> bool:
        """Whether the thing on our port is a ChekhovsGun server."""
        return self.running_version() is not None

    # ----------------------------------------------------------------- menu
    def open_dashboard(self, *_args: Any) -> None:
        webbrowser.open(self.url)

    def _refresh_menu(self) -> None:
        # pystray draws the right-click menu from the last update_menu(), so
        # the counts and "同步中…" go stale unless this is called.
        if self._icon is not None:
            try:
                self._icon.update_menu()
            except Exception:  # pragma: no cover - backend specific
                log.debug("update_menu failed", exc_info=True)

    def _notify(self, message: str) -> None:
        if self._icon is not None:
            try:
                self._icon.notify(message, "ChekhovsGun")
            except Exception:  # pragma: no cover - not every backend can notify
                log.debug("notify failed", exc_info=True)

    def sync_now(self, *_args: Any) -> None:
        if self._syncing:
            return
        # Set before the thread starts: a second click landing before the
        # worker got scheduled would otherwise start a second sync.
        self._syncing = True

        def worker() -> None:
            # Shared with the dashboard's sync button: never two walks at once.
            if not self.engine.sync_lock.acquire(blocking=False):
                self._last_sync = "已有同步在进行（仪表盘里），稍后再试"
                self._syncing = False
                self._refresh_menu()
                return
            try:
                reports = self.engine.ingest_all()
                self._last_sync = summarize_reports(reports)
                if not reports or any(r.needs_login or r.failed for r in reports):
                    self._notify(self._last_sync)
            except Exception as exc:  # pragma: no cover - surfaced in the menu
                log.exception("tray sync failed")
                self._last_sync = f"同步失败：{exc}"
                self._notify(self._last_sync)
            finally:
                self.engine.sync_lock.release()
                self._syncing = False
                self._refresh_menu()

        self._refresh_menu()
        threading.Thread(target=worker, name="chekhovsgun-sync", daemon=True).start()

    def status_text(self, *_args: Any) -> str:
        try:
            stats = self.engine.store.stats()
        except Exception:  # pragma: no cover
            return "索引不可用"
        return f"{stats['items']} 条收藏 · 已学完 {stats.get('items_digested', 0)}"

    def quit(self, icon: Any, *_args: Any) -> None:
        if self._server is not None:
            self._server.should_exit = True
        self._stop.set()
        icon.stop()

    # ------------------------------------------------------------------ run
    def run(self, *, open_browser: bool = False, on_ready: Callable[[], None] | None = None) -> None:
        pystray = _import_pystray()
        try:
            self.start_server()
        except PortInUse:
            # By far the usual cause: the app was launched twice. The first
            # copy is serving already, so show it instead of failing.
            running = self.running_version()
            if running is None:
                raise
            # After an upgrade the old tray is still serving; opening its
            # dashboard would look like the new version started.
            if running != __version__:
                raise OldVersionRunning(running, __version__) from None
            log.info("ChekhovsGun is already running at %s", self.url)
            if open_browser:
                self.open_dashboard()
            return
        if on_ready is not None:
            on_ready()
        if open_browser:
            self.open_dashboard()

        menu = pystray.Menu(
            pystray.MenuItem(self.status_text, None, enabled=False),
            pystray.MenuItem(lambda _i: self._last_sync or "尚未同步", None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("打开仪表盘", self.open_dashboard, default=True),
            pystray.MenuItem(
                lambda _i: "同步中…" if self._syncing else "立即同步收藏",
                self.sync_now,
                enabled=lambda _i: not self._syncing,
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("退出", self.quit),
        )
        icon = pystray.Icon(
            "chekhovsgun",
            icon=build_icon_image(64),
            title=f"ChekhovsGun · {self.url}",
            menu=menu,
        )
        self._icon = icon

        def tick() -> None:
            # Keep the count line current while the dashboard adds items.
            while not self._stop.wait(30):
                self._refresh_menu()

        threading.Thread(target=tick, name="chekhovsgun-tray-tick", daemon=True).start()
        icon.run()


def run_tray(
    config: Config | None = None,
    *,
    open_browser: bool = False,
    on_ready: Callable[[], None] | None = None,
) -> None:
    TrayApp(config).run(open_browser=open_browser, on_ready=on_ready)
