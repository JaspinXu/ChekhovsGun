"""FastAPI application — binds to localhost only, by design.

Your bookmark library and your viewing history are about as personal as data
gets, so nothing here is designed to be exposed to a network. The browser
extension reaches it at ``http://127.0.0.1:8700``; browsers treat loopback as a
secure origin, so the call works from an HTTPS page without mixed-content
warnings.
"""

from __future__ import annotations

import copy
import logging
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from ..config import Config, load_config, save_settings
from ..engine import Engine
from ..models import Context
from .guard import AccessGuard, BodyLimit, NoFraming, extension_origin_regex

log = logging.getLogger(__name__)
STATIC_DIR = Path(__file__).parent / "static"

_MAX_TEXT_CHARS = 400_000
_LONE_SURROGATE = re.compile("[\ud800-\udfff]")


def _well_formed(value: Any) -> Any:
    """``value`` with every lone UTF-16 surrogate in its strings made U+FFFD.

    The extension cuts page text by UTF-16 length, so a body can end in half
    an emoji, which JSON carries as a bare ``\\ud83d`` escape. Python cannot
    encode that to UTF-8: the chunk id hash and SQLite both raise, and the
    capture fails. U+FFFD per lone surrogate is exactly what JavaScript's
    ``String.prototype.toWellFormed()`` does, which the extension applies on
    its side, so both engines store, chunk and hash identical text. A pair
    never arrives split: ``json`` decodes a valid escaped pair to one
    character, so any surrogate code point left in a decoded string is lone.
    """
    if isinstance(value, str):
        return _LONE_SURROGATE.sub("�", value)
    if isinstance(value, dict):
        return {_well_formed(key): _well_formed(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_well_formed(item) for item in value]
    return value


# --------------------------------------------------------------------- schemas
class RequestBody(BaseModel):
    """Base for every JSON body the API accepts.

    Lone surrogates come from the extension's text, and that text only ever
    arrives as a JSON body. Cleaning the body models covers capture, the scan
    batch, relate and every later route in one place; doing it in the engine
    would need a separate pass in each entry point and in Context.
    """

    @model_validator(mode="before")
    @classmethod
    def _no_lone_surrogates(cls, data: Any) -> Any:
        return _well_formed(data)


class RelateRequest(RequestBody):
    source: str = ""
    source_id: str = ""
    title: str = ""
    author: str = ""
    description: str = ""
    url: str = ""
    tags: list[str] = Field(default_factory=list)
    limit: int | None = None
    #: Off unless asked for. The popup path has a 2.5 s budget and must never
    #: wait on (or send the page to) a third-party model; the dashboard opts in.
    explain: bool = False
    #: With only a url and no text, read the page before answering. The
    #: extension always sends the text it already has, so it never needs this.
    #: POST only: a GET that makes the server fetch an arbitrary address is a
    #: request-forgery primitive.
    fetch: bool = False

    def to_context(self) -> Context:
        return Context(
            source=self.source,
            source_id=self.source_id,
            title=self.title,
            author=self.author,
            description=self.description,
            tags=self.tags,
            url=self.url,
        )


class IngestRequest(RequestBody):
    source: str = ""
    limit: int | None = None
    force: bool = False
    fetch_transcripts: bool = True


class CredentialsRequest(RequestBody):
    """Source logins typed into the dashboard. A blank field keeps the stored value."""

    bilibili_sessdata: str = Field(default="", max_length=4000)
    bilibili_uid: str = Field(default="", max_length=40)
    youtube_api_key: str = Field(default="", max_length=400)
    youtube_playlists: str = Field(default="", max_length=2000)

    @field_validator("*")
    @classmethod
    def _no_control_characters(cls, value: str) -> str:
        # A key or cookie never contains them; a stray one is a bad paste.
        if any(ord(c) < 32 or 127 <= ord(c) < 160 for c in value):
            raise ValueError("有看不见的控制字符，请重新复制")
        return value


class CaptureComment(RequestBody):
    text: str = ""
    author: str = ""
    likes: int = 0
    replies: list[str] = Field(default_factory=list)


class CaptureRequest(RequestBody):
    """One page, already read by the browser that was logged in to it.

    Only ``url`` is required. A capture with no ``text`` is a *stub* — the
    favourites scan sends hundreds of those, and the server fetches their bodies
    afterwards rather than making the browser load every page.
    """

    url: str
    title: str = ""
    author: str = ""
    text: str = ""
    excerpt: str = ""
    thumbnail: str = ""
    folder: str = ""
    source: str = ""
    media_kind: str = ""
    tags: list[str] = Field(default_factory=list)
    comments: list[CaptureComment] = Field(default_factory=list)
    published_at: float = 0.0
    saved_at: float = 0.0
    origin: str = "extension"
    force: bool = False

    @field_validator("text")
    @classmethod
    def _cap_text(cls, value: str) -> str:
        # Far more than any page needs; keeps chunking time bounded.
        return value[:_MAX_TEXT_CHARS]

    def to_kwargs(self) -> dict[str, Any]:
        data = self.model_dump(exclude={"url"})
        data["comments"] = [comment.model_dump() for comment in self.comments]
        return data


class CaptureBatchRequest(RequestBody):
    items: list[CaptureRequest] = Field(default_factory=list, max_length=1000)
    origin: str = "scan"
    #: Fetch the bodies of any stubs in this batch as soon as it is stored.
    hydrate: bool = True


class HydrateRequest(RequestBody):
    limit: int = 200


class MarkRequest(RequestBody):
    """Update the user-owned fields of a saved item."""

    status: str | None = None  # active | digested | muted
    add_tags: list[str] = Field(default_factory=list)
    remove_tags: list[str] = Field(default_factory=list)
    note: str | None = None


class FeedbackRequest(RequestBody):
    item_id: str = ""
    context_id: str = ""
    useful: bool = True
    note: str = ""


# ------------------------------------------------------------------- job board
class JobBoard:
    """Ingest can take minutes; the dashboard polls these records for progress."""

    MAX_FINISHED = 100

    def __init__(self) -> None:
        self._jobs: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()

    def _prune_locked(self) -> None:
        finished = [
            (job_id, job.get("finished_at") or job.get("started_at") or 0.0)
            for job_id, job in self._jobs.items()
            if job.get("state") != "running"
        ]
        if len(finished) <= self.MAX_FINISHED:
            return
        finished.sort(key=lambda pair: pair[1])
        for job_id, _ in finished[: len(finished) - self.MAX_FINISHED]:
            self._jobs.pop(job_id, None)

    def create(self, kind: str, detail: dict[str, Any]) -> str:
        job_id = uuid.uuid4().hex[:12]
        with self._lock:
            self._jobs[job_id] = {
                "id": job_id,
                "kind": kind,
                "detail": dict(detail),
                "state": "running",
                "started_at": time.time(),
                "finished_at": 0.0,
                "progress": {"stage": "starting", "seen": 0, "title": ""},
                "result": None,
                "error": "",
            }
            self._prune_locked()
        return job_id

    def update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job.update(fields)
                if job.get("state") != "running":
                    self._prune_locked()

    def progress(self, job_id: str, stage: str, payload: dict) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job["progress"] = {"stage": stage, **payload}

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            job = self._jobs.get(job_id)
            return copy.deepcopy(job) if job is not None else None

    def list(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._lock:
            jobs = sorted(self._jobs.values(), key=lambda j: -j["started_at"])[:limit]
            return [copy.deepcopy(job) for job in jobs]


def create_app(config: Config | None = None, engine: Engine | None = None) -> FastAPI:
    config = config or load_config()
    owns_engine = engine is None
    engine = engine or Engine(config)
    jobs = JobBoard()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        try:
            yield
        finally:
            if owns_engine:
                engine.close()

    app = FastAPI(
        title="ChekhovsGun",
        description=(
            "Local RAG over everything you bookmarked — videos and posts. "
            "Saves come in from platform adapters or straight from the browser."
        ),
        version=__import__("chekhovsgun").__version__,
        lifespan=lifespan,
    )
    app.state.engine = engine
    app.state.jobs = jobs

    # Inside CORS, so a 413 still carries the CORS headers the extension needs to read it.
    app.add_middleware(BodyLimit)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=config.server.cors_origins,
        # The extension calls from its own chrome-extension:// (or
        # moz-extension://) origin. See extension_origin_regex for why an
        # unpinned install accepts any extension origin.
        allow_origin_regex=extension_origin_regex(config.server),
        allow_credentials=False,
        allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
        allow_headers=["*"],
        max_age=600,
    )
    app.add_middleware(NoFraming)
    # Added last so it runs first: a foreign Host or a cross-site write is
    # refused before CORS or any route sees it.
    app.add_middleware(AccessGuard, config=config.server)

    # ------------------------------------------------------------------ pages
    @app.get("/", include_in_schema=False)
    def dashboard() -> FileResponse:
        return FileResponse(STATIC_DIR / "index.html")

    @app.get("/app.css", include_in_schema=False)
    def stylesheet() -> FileResponse:
        return FileResponse(STATIC_DIR / "app.css", media_type="text/css")

    @app.get("/app.js", include_in_schema=False)
    def script() -> FileResponse:
        return FileResponse(STATIC_DIR / "app.js", media_type="application/javascript")

    @app.get("/icon.png", include_in_schema=False)
    def icon() -> FileResponse:
        return FileResponse(STATIC_DIR / "icon.png", media_type="image/png")

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> dict[str, Any]:
        return {"ok": True, "version": app.version}

    # -------------------------------------------------------------------- API
    @app.get("/api/status")
    def status() -> dict[str, Any]:
        return engine.status()

    def _from_dashboard(http_request: Request) -> bool:
        """This server's own page. Any installed extension also passes the guard."""
        origin = http_request.headers.get("origin")
        host = http_request.headers.get("host", "").strip().lower()
        if origin is not None and origin.strip().rstrip("/").lower().split("://", 1)[-1] != host:
            return False
        site = http_request.headers.get("sec-fetch-site")
        return site is None or site == "same-origin"

    def _credentials(full: bool) -> dict[str, Any]:
        """Which fields are filled. Secrets never leave the server; ids only to the dashboard."""
        bi, yt = config.bilibili, config.youtube
        return {
            "bilibili_sessdata": bool(bi.sessdata),
            "bilibili_uid": bi.dedeuserid if full else bool(bi.dedeuserid),
            "youtube_api_key": bool(yt.api_key),
            "youtube_playlists": ", ".join(yt.playlists) if full else bool(yt.playlists),
            "config_file": str(config.config_file),
        }

    @app.get("/api/credentials")
    def show_credentials(http_request: Request) -> dict[str, Any]:
        return _credentials(_from_dashboard(http_request))

    @app.post("/api/credentials")
    def save_credentials(request: CredentialsRequest, http_request: Request) -> dict[str, Any]:
        # The guard lets any browser extension through (ids unpinned by default);
        # logins are only ever typed into this server's own dashboard.
        if not _from_dashboard(http_request):
            raise HTTPException(status_code=403, detail="只能在 ChekhovsGun 自己的仪表盘里修改登录信息")
        bilibili: dict[str, Any] = {}
        youtube: dict[str, Any] = {}
        if request.bilibili_sessdata.strip():
            bilibili["sessdata"] = request.bilibili_sessdata.strip()
        if request.bilibili_uid.strip():
            bilibili["dedeuserid"] = request.bilibili_uid.strip()
        if request.youtube_api_key.strip():
            youtube["api_key"] = request.youtube_api_key.strip()
        playlists = [p.strip() for p in request.youtube_playlists.split(",") if p.strip()]
        if playlists:
            youtube["playlists"] = playlists
        updates = {k: v for k, v in (("bilibili", bilibili), ("youtube", youtube)) if v}
        if updates:
            try:
                save_settings(config, updates)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc
            except OSError as exc:
                raise HTTPException(status_code=500, detail=f"写不进 config.toml：{exc}") from exc
            # A fresh login clears the "log in again" note on the source card.
            for name in ("bilibili", "youtube"):
                if name in updates:
                    engine.store.set_meta(f"needs_login:{name}", "")
            engine.invalidate_cache()
        return _credentials(True)

    @app.get("/api/config")
    def show_config() -> dict[str, Any]:
        return config.redacted()

    @app.post("/api/relate")
    def relate(request: RelateRequest) -> dict[str, Any]:
        if request.url and not (request.title or request.description):
            return engine.relate_url(
                request.url, limit=request.limit, explain=request.explain,
                fetch_missing=request.fetch, same_platform=True,
            )
        context = request.to_context()
        if request.url and (not context.source or not context.source_id):
            from ..adapters import identify_url

            # identify_url, not detect_source: a post page has no adapter, and
            # refusing to name it would make the popup impossible there.
            source, source_id, _ = identify_url(request.url)
            context.source = context.source or source
            context.source_id = context.source_id or source_id
        # A card only shows saves from the page's own platform.
        return engine.relate(
            context, limit=request.limit, explain=request.explain, same_platform=True
        )

    @app.get("/api/relate")
    def relate_by_url(url: str, limit: int | None = None) -> dict[str, Any]:
        # Read-only by construction: matches on what is already stored, never
        # fetches the page and never calls the LLM.
        return engine.relate_url(
            url, limit=limit, explain=False, fetch_missing=False, same_platform=True
        )

    @app.get("/api/search")
    def search(
        q: str = Query(..., min_length=1),
        limit: int = Query(10, ge=1, le=50),
        source: str = "",
    ) -> dict[str, Any]:
        sources = {source} if source else None
        hits = engine.search(q, limit=limit, sources=sources)
        return {"query": q, "count": len(hits), "hits": [hit.to_dict() for hit in hits]}

    @app.get("/api/items")
    def list_items(
        source: str = "",
        q: str = "",
        status: str = "",
        tag: str = "",
        media_kind: str = "",
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
    ) -> dict[str, Any]:
        items = engine.store.list_items(
            source=source, query=q, status=status, tag=tag,
            media_kind=media_kind, limit=limit, offset=offset,
        )
        return {"count": len(items), "items": [item.to_dict() for item in items]}

    @app.get("/api/tags")
    def list_tags() -> dict[str, Any]:
        return {"tags": [{"tag": t, "count": c} for t, c in engine.store.all_user_tags()]}

    @app.post("/api/items/{item_id:path}/mark")
    def mark_item(item_id: str, request: MarkRequest) -> dict[str, Any]:
        try:
            updated = engine.mark(
                item_id,
                status=request.status,
                add_tags=request.add_tags,
                remove_tags=request.remove_tags,
                note=request.note,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if updated is None:
            raise HTTPException(status_code=404, detail=f"no such item: {item_id}")
        return {"item": updated}

    @app.get("/api/items/{item_id:path}")
    def get_item(item_id: str) -> dict[str, Any]:
        item = engine.store.get_item(item_id)
        if item is None:
            raise HTTPException(status_code=404, detail=f"no such item: {item_id}")
        return {
            "item": item.to_dict(),
            "chunks": [chunk.to_dict() for chunk in engine.store.item_chunks(item_id)],
        }

    @app.delete("/api/items/{item_id:path}")
    def delete_item(item_id: str) -> dict[str, Any]:
        if engine.store.get_item(item_id) is None:
            raise HTTPException(status_code=404, detail=f"no such item: {item_id}")
        engine.store.delete_item(item_id)
        engine.invalidate_cache()
        return {"deleted": item_id}

    # ----------------------------------------------------------- background jobs
    claim_lock = threading.Lock()
    current_job: dict[str, str] = {}

    def _claim(kind: str, detail: dict[str, Any]) -> tuple[str, bool]:
        """``(job id, started)``: a new job of ``kind``, or the one still running.

        One job of each kind at a time. Each kind walks a whole queue (every
        configured source, every pending page), so a second worker started
        beside the first only repeats its requests: each page fetched twice,
        each Bilibili and YouTube call made twice, which is what gets a client
        rate-limited.
        """
        with claim_lock:
            running = jobs.get(current_job.get(kind, ""))
            if running is not None and running["state"] == "running":
                return running["id"], False
            job_id = jobs.create(kind, detail)
            current_job[kind] = job_id
            return job_id, True

    @app.post("/api/ingest")
    def ingest(request: IngestRequest) -> dict[str, Any]:
        sources = [request.source] if request.source else None
        job_id, started = _claim("ingest", {"source": request.source or "all"})
        if not started:
            # The running job's id, so the dashboard follows its progress
            # instead of reporting a failure for a click that changed nothing.
            return {"job_id": job_id, "state": "running", "already_running": True}

        def worker() -> None:
            try:
                reports = []
                # Shared with the tray's sync: wait for it instead of walking
                # the same account at the same time.
                with engine.sync_lock:
                    for adapter in engine.adapters(sources):
                        if not adapter.configured:
                            adapter.close()
                            continue
                        reports.append(
                            engine.ingest(
                                adapter,
                                limit=request.limit,
                                force=request.force,
                                fetch_transcripts=request.fetch_transcripts,
                                progress=lambda stage, payload: jobs.progress(
                                    job_id, stage, payload
                                ),
                            )
                        )
                jobs.update(
                    job_id,
                    state="done",
                    finished_at=time.time(),
                    result=[report.to_dict() for report in reports],
                )
            except Exception as exc:  # pragma: no cover - surfaced through the job
                log.exception("ingest job failed")
                jobs.update(job_id, state="failed", finished_at=time.time(), error=str(exc))

        threading.Thread(target=worker, name=f"ingest-{job_id}", daemon=True).start()
        return {"job_id": job_id, "state": "running", "already_running": False}

    # ---------------------------------------------------------------- capture
    def _hydrate_job(limit: int, detail: dict[str, Any]) -> tuple[str, bool]:
        """Run body-fetching on the job board — it is network-bound and slow.

        One worker at a time: every scan batch asks for hydration, and parallel
        workers would all walk the same pending rows and fetch each page
        several times. A request while one runs gets the running job's id.
        """
        job_id, started = _claim("hydrate", detail)
        if not started:
            return job_id, False

        def worker() -> None:
            try:
                result = engine.hydrate_pending(
                    limit=limit,
                    progress=lambda stage, payload: jobs.progress(job_id, stage, payload),
                )
                jobs.update(job_id, state="done", finished_at=time.time(), result=result)
            except Exception as exc:  # pragma: no cover - surfaced through the job
                log.exception("hydrate job failed")
                jobs.update(job_id, state="failed", finished_at=time.time(), error=str(exc))

        threading.Thread(target=worker, name=f"hydrate-{job_id}", daemon=True).start()
        return job_id, True

    @app.post("/api/capture")
    def capture(request: CaptureRequest) -> dict[str, Any]:
        try:
            return engine.capture(request.url, **request.to_kwargs())
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/api/capture/batch")
    def capture_batch(request: CaptureBatchRequest) -> dict[str, Any]:
        rows = [{"url": item.url, **item.to_kwargs()} for item in request.items]
        summary = engine.capture_many(rows, origin=request.origin)
        job_id = ""
        if request.hydrate and engine.pending_body_count():
            job_id, _started = _hydrate_job(500, {"reason": "scan"})
        return {**summary, "hydrate_job_id": job_id}

    @app.get("/api/capture/pending")
    def capture_pending() -> dict[str, Any]:
        return {"pending": engine.pending_body_count()}

    @app.post("/api/hydrate")
    def hydrate(request: HydrateRequest) -> dict[str, Any]:
        job_id, started = _hydrate_job(request.limit, {"reason": "manual"})
        job = jobs.get(job_id)
        return {
            "job_id": job_id,
            "state": job["state"] if job is not None else "unknown",
            "already_running": not started,
        }

    @app.get("/api/jobs")
    def list_jobs() -> dict[str, Any]:
        return {"jobs": jobs.list()}

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str) -> dict[str, Any]:
        job = jobs.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="no such job")
        return job

    @app.get("/api/events")
    def events(limit: int = Query(50, ge=1, le=500)) -> dict[str, Any]:
        rows = engine.store.recent_events(limit)
        # A deleted save should not linger in 最近 as if it were still there.
        check_ids = {
            row["item_id"] for row in rows
            if row["kind"] in ("captured", "status") and row["item_id"]
        }
        existing = engine.store.get_items(check_ids) if check_ids else {}
        gone = check_ids - existing.keys()
        return {"events": [row for row in rows if row["item_id"] not in gone]}

    @app.post("/api/feedback")
    def feedback(request: FeedbackRequest) -> dict[str, Any]:
        engine.store.log_event(
            "feedback",
            item_id=request.item_id,
            payload={"useful": request.useful, "note": request.note, "context": request.context_id},
        )
        return {"ok": True}

    @app.exception_handler(Exception)
    async def unhandled(_request, exc: Exception) -> JSONResponse:  # pragma: no cover
        log.exception("unhandled error")
        return JSONResponse(status_code=500, content={"detail": str(exc)})

    return app


def run(config: Config | None = None, *, reload: bool = False) -> None:
    import uvicorn

    config = config or load_config()
    app = create_app(config)
    uvicorn.run(
        app,
        host=config.server.host,
        port=config.server.port,
        log_level="info",
        reload=reload,
    )
