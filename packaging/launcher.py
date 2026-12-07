"""Entry point for the packaged build.

A double-clicked binary has no arguments and no terminal, so it goes straight
to the tray runner and opens the dashboard. Passing arguments still reaches the
normal CLI, which keeps the one binary useful for scripting too:

    ChekhovsGun.exe ingest --source bilibili

The Windows build is windowed (``console=False``): it starts without a console
window, which also means it starts with ``sys.stdout`` and ``sys.stderr`` set to
None. Anything that writes to them, or asks them ``isatty()`` the way uvicorn's
log setup does, then crashes before the server is up. So the first thing this
file does is give both streams somewhere to go.
"""

from __future__ import annotations

import logging
import multiprocessing
import os
import sys
import traceback
from pathlib import Path

LOG_NAME = "chekhovsgun.log"
LOG_LIMIT = 1_000_000  # bytes; past this the log starts over at the next launch


def _attach_parent_console() -> bool:
    """Print into the terminal that started us, if one did (Windows only)."""
    if os.name != "nt":
        return False
    import ctypes

    attach_parent_process = -1
    if not ctypes.windll.kernel32.AttachConsole(attach_parent_process):
        return False
    try:
        # CONOUT$ opens as a console stream, so Chinese text is written as
        # Unicode rather than in whatever code page the console happens to use.
        # Only the missing streams are replaced: one that is piped stays piped.
        if sys.stdout is None:
            sys.stdout = open("CONOUT$", "w", encoding="utf-8", errors="replace", buffering=1)  # noqa: SIM115
        if sys.stderr is None:
            sys.stderr = open("CONOUT$", "w", encoding="utf-8", errors="replace", buffering=1)  # noqa: SIM115
    except OSError:
        return False
    return True


def log_path() -> Path:
    from chekhovsgun.config import default_home

    return default_home() / LOG_NAME


def _log_to_file() -> None:
    """Send both streams to a log file next to the index."""
    path = log_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        mode = "w" if path.exists() and path.stat().st_size > LOG_LIMIT else "a"
        stream = open(path, mode, encoding="utf-8", errors="replace", buffering=1)  # noqa: SIM115
    except OSError:
        stream = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115
    sys.stdout = sys.stdout or stream
    sys.stderr = sys.stderr or stream


def give_streams_a_home(has_arguments: bool) -> None:
    if sys.stdout is not None and sys.stderr is not None:
        return  # a console build, or a windowed one whose output is piped
    if has_arguments and _attach_parent_console():
        return
    _log_to_file()


def tell(message: str) -> None:
    """Say something to a user who has no terminal to read it in."""
    print(message, file=sys.stderr)
    if os.name == "nt":
        import ctypes

        mb_iconwarning = 0x30
        ctypes.windll.user32.MessageBoxW(None, message, "ChekhovsGun", mb_iconwarning)


def main() -> int:
    # Required before anything else on Windows, or a frozen build re-launches
    # itself for every worker process.
    multiprocessing.freeze_support()

    give_streams_a_home(len(sys.argv) > 1)

    if len(sys.argv) > 1:
        from chekhovsgun.cli import main as cli_main

        return cli_main(sys.argv[1:])

    logging.basicConfig(
        level=logging.WARNING,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    from chekhovsgun.config import load_config
    from chekhovsgun.tray import PortInUse, TrayUnavailable, port_advice, run_tray

    config = load_config()
    port = config.server.port
    try:
        try:
            run_tray(config, open_browser=True)
        except PortInUse as exc:
            # Taken by something other than this version (run_tray already opens
            # the dashboard when it is the same version). The plain server would
            # fail to bind the same port, so do not start it.
            logging.getLogger(__name__).warning("port %s unavailable: %s", port, exc)
            tell(f"{port_advice(exc, port, config.config_file)}\n\n详情在日志里：\n{log_path()}")
            return 2
        except TrayUnavailable:
            # No tray on this system: fall back to the plain server so the
            # binary is never simply dead.
            logging.getLogger(__name__).warning("tray unavailable, serving without it", exc_info=True)
            from chekhovsgun.server.app import run

            run(config)
    except Exception:
        traceback.print_exc()
        tell(f"ChekhovsGun 启动失败。\n\n出错的经过记在日志里：\n{log_path()}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
