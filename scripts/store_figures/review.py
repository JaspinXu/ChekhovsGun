"""Build the library that store reviewers import, and check it fires a card.

Usage: uv run --no-project --with playwright python scripts/store_figures/review.py [PACKAGE_DIR] [--shot PNG]

1. Saves the GitHub repositories in review.json with extension/ and exports
   them, in the library page's own format, to docs/store/review-library.json.
2. Loads PACKAGE_DIR (the unzipped store package; default extension/) into a
   fresh profile, imports that file the way the library page does, waits for
   the first re-index, opens review.json's testUrl (a live page) and fails
   unless the card appears. --shot keeps a screenshot of it.

The card only fires once the library holds 15 saves, which is why reviewers
get a file instead of being asked to save that many pages themselves.
"""

import asyncio
import json
import shutil
import sys
import tempfile
import time
from pathlib import Path

from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
REVIEW = json.loads((HERE / "review.json").read_text(encoding="utf-8"))
LIBRARY = ROOT / "docs" / "store" / "review-library.json"
IMPORT_BATCH = 50
REINDEX_WAIT_S = 75  # the re-embed alarm fires once a minute


async def open_extension(playwright, ext_dir: Path, profile: str):
    ctx = await playwright.chromium.launch_persistent_context(
        profile,
        channel="chromium",
        headless=True,
        locale="en-US",  # the notes for reviewers name the English labels
        viewport={"width": 1280, "height": 800},
        args=[f"--disable-extensions-except={ext_dir}", f"--load-extension={ext_dir}"],
    )
    worker = ctx.service_workers[0] if ctx.service_workers else await ctx.wait_for_event("serviceworker")
    page = await ctx.new_page()
    await page.goto(f"chrome-extension://{worker.url.split('/')[2]}/library.html")
    return ctx, page


async def send(page, message):
    return await page.evaluate("m => chrome.runtime.sendMessage(m)", message)


def _without_clock(library: dict) -> dict:
    """The library minus its timestamps, so a rerun does not rewrite an unchanged file."""
    stamps = ("savedAt", "indexedAt")
    return {**library, "exportedAt": 0,
            "items": [{**item, **dict.fromkeys(stamps, 0)} for item in library["items"]]}


async def build_library(playwright) -> None:
    profile = tempfile.mkdtemp(prefix="cg-review-build-")
    ctx, page = await open_extension(playwright, ROOT / "extension", profile)
    try:
        now = time.time()
        for entry in REVIEW["items"]:
            owner = entry["repo"].split("/")[0]
            result = await send(page, {"type": "capture", "payload": {
                "url": f"https://github.com/{entry['repo']}",
                "title": entry["repo"],
                "author": owner,
                "text": entry["text"],
                "savedAt": now - entry["daysAgo"] * 86400,
                "origin": "import",
            }})
            if not result or not result.get("ok"):
                raise RuntimeError(f"capture failed for {entry['repo']}: {result}")
        exported = await send(page, {"type": "export"})
        data = exported["data"]
        if LIBRARY.exists() and _without_clock(json.loads(LIBRARY.read_text(encoding="utf-8"))) == _without_clock(data):
            print(f"{LIBRARY.relative_to(ROOT)}: unchanged, {len(data['items'])} saves")
            return
        LIBRARY.parent.mkdir(parents=True, exist_ok=True)
        LIBRARY.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{LIBRARY.relative_to(ROOT)}: {len(data['items'])} saves")
    finally:
        await ctx.close()
        shutil.rmtree(profile, ignore_errors=True)


async def check_card(playwright, package: Path, shot: Path | None) -> bool:
    profile = tempfile.mkdtemp(prefix="cg-review-check-")
    ctx, page = await open_extension(playwright, package, profile)
    try:
        rows = json.loads(LIBRARY.read_text(encoding="utf-8"))["items"]
        for i in range(0, len(rows), IMPORT_BATCH):
            result = await send(page, {"type": "importBatch", "rows": rows[i:i + IMPORT_BATCH]})
            if not result.get("ok"):
                raise RuntimeError(f"import failed: {result}")
        print(f"imported {len(rows)} saves into {package.name}; waiting {REINDEX_WAIT_S}s for the re-index")
        await page.wait_for_timeout(REINDEX_WAIT_S * 1000)
        status = (await send(page, {"type": "status"})).get("status", {})
        print(f"encoder: {status.get('model') or 'hashing'}, items: {status.get('items')}")

        tab = await ctx.new_page()
        await tab.goto(REVIEW["testUrl"], wait_until="domcontentloaded", timeout=60000)
        try:
            await tab.wait_for_selector("#chekhovsgun-host", state="attached", timeout=45000)
        except Exception:
            print(f"no card on {REVIEW['testUrl']}")
            return False
        await tab.wait_for_timeout(1500)
        if shot:
            await tab.screenshot(path=str(shot))
        print(f"card shown on {REVIEW['testUrl']}")
        return True
    finally:
        await ctx.close()
        shutil.rmtree(profile, ignore_errors=True)


async def main(argv: list[str]) -> int:
    shot = Path(argv[argv.index("--shot") + 1]) if "--shot" in argv else None
    rest = [a for i, a in enumerate(argv) if a != "--shot" and (i == 0 or argv[i - 1] != "--shot")]
    package = Path(rest[0]).resolve() if rest else ROOT / "extension"
    async with async_playwright() as playwright:
        await build_library(playwright)
        return 0 if await check_card(playwright, package, shot) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
