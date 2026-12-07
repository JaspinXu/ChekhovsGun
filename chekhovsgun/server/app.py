"""FastAPI application — binds to localhost only, by design.

Your bookmark library and your viewing history are about as personal as data
gets, so nothing here is designed to be exposed to a network. The browser
extension reaches it at ``http://127.0.0.1:8700``; browsers treat loopback as a
secure origin, so the call works from an HTTPS page without mixed-content
warnings.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field

from ..config import Config, load_config
from ..engine import Engine
from ..models import Context
from .guard import AccessGuard, extension_origin_regex

log = logging.getLogger(__name__)
STATIC_DIR = Path(__file__).parent / "static"


# --------------------------------------------------------------------- schemas
class RelateRequest(BaseModel):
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


class IngestRequest(BaseModel):
    source: str = ""
    limit: int | None = None
    force: bool = False
    fetch_transcripts: bool = True


class CaptureComment(BaseModel):
    text: str = ""
    author: str = ""
    likes: int = 0
    replies: list[str] = Field(default_factory=list)


class CaptureRequest(BaseModel):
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

    def to_kwargs(self) -> dict[str, Any]:
        data = self.model_dump(exclude={"url"})
        data["comments"] = [comment.model_dump() for comment in self.comments]
        return data


class CaptureBatchRequest(BaseModel):
    items: list[CaptureRequest] = Field(default_factory=list)
    origin: str = "scan"
    #: Fetch the bodies of any stubs in this batch as soon as it is stored.
    hydrate: bool = True


class HydrateRequest(BaseModel):
    limit: int = 200


class MarkRequest(BaseModel):
    """Update the user-owned fields of a saved item."""

    status: str | None = None  # active | digested | muted
    add_tags: list[str] = Field(default_factory=list)
    remove_tags: list[str] = Field(default_factory=list)
    note: str | None = None


class FeedbackRequest(BaseModel):
    item_id: str = ""
    context_id: str = ""
    useful: bool = True
    note: str = ""


# ------------------------------------------------------------------- job board
class JobBoard:
    """Ingest can take minutes; the dashboard polls these records for progress."""

    def __init__(self) -> None:
        self._jobs: dict[str, dict[str, Any]] = {}
        self._lock = threading.Lock()

    def create(self, kind: str, detail: dict[str, Any]) -> str:
        job_id = uuid.uuid4().hex[:12]
        with self._lock:
            self._jobs[job_id] = {
                "id": job_id,
                "kind": kind,
                "detail": detail,
                "state": "running",
                "started_at": time.time(),
                "finished_at": 0.0,
                "progress": {"stage": "starting", "seen": 0, "title": ""},
                "result": None,
                "error": "",
            }
        return job_id

    def update(self, job_id: str, **fields: Any) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job.update(fields)

    def progress(self, job_id: str, stage: str, payload: dict) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if job:
                job["progress"] = {"stage": stage, **payload}

    def get(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            return self._jobs.get(job_id)

    def list(self, limit: int = 20) -> list[dict[str, Any]]:
        with self._lock:
            jobs = sorted(self._jobs.values(), key=lambda j: -j["started_at"])
        return jobs[:limit]


def create_app(config: Config | None = None, engine: Engine | None = None) -> FastAPI:
    config = config or load_config()
    engine = engine or Engine(config)
    jobs = JobBoard()

    app = FastAPI(
        title="ChekhovsGun",
        description=(
            "Local RAG over everything you bookmarked — videos and posts. "
            "Saves come in from platform adapters or straight from the browser."
        ),
        version=__import__("chekhovsgun").__version__,
    )
    app.state.engine = engine
    app.state.jobs = jobs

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

    @app.get("/healthz", include_in_schema=False)
    def healthz() -> dict[str, Any]:
        return {"ok": True, "version": app.version}

    # -------------------------------------------------------------------- API
    @app.get("/api/status")
    def status() -> dict[str, Any]:
        return engine.status()

    @app.get("/api/config")
    def show_config() -> dict[str, Any]:
        return config.redacted()

    @app.post("/api/relate")
    def relate(request: RelateRequest) -> dict[str, Any]:
        if request.url and not (request.title or request.description):
            return engine.relate_url(
                request.url, limit=request.limit, explain=request.explain,
                fetch_missing=request.fetch,
            )
        context = request.to_context()
        if request.url and (not context.source or not context.source_id):
            from ..adapters import identify_url

            # identify_url, not detect_source: a post page has no adapter, and
            # refusing to name it would make the popup impossible there.
            source, source_id, _ = identify_url(request.url)
            context.source = context.source or source
            context.source_id = context.source_id or source_id
        return engine.relate(context, limit=request.limit, explain=request.explain)

    @app.get("/api/relate")
    def relate_by_url(url: str, limit: int | None = None) -> dict[str, Any]:
        # Read-only by construction: matches on what is already stored, never
        # fetches the page and never calls the LLM.
        return engine.relate_url(url, limit=limit, explain=False, fetch_missing=False)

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

    @app.post("/api/ingest")
    def ingest(request: IngestRequest) -> dict[str, Any]:
        sources = [request.source] if request.source else None
        job_id = jobs.create("ingest", {"source": request.source or "all"})

        def worker() -> None:
            try:
                reports = []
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
                            progress=lambda stage, payload: jobs.progress(job_id, stage, payload),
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
        return {"job_id": job_id, "state": "running"}

    # ---------------------------------------------------------------- capture
    hydrate_lock = threading.Lock()
    hydrate_current: dict[str, str] = {"job_id": ""}

    def _hydrate_job(limit: int, detail: dict[str, Any]) -> str:
        """Run body-fetching on the job board — it is network-bound and slow.

        One worker at a time: every scan batch asks for hydration, and parallel
        workers would all walk the same pending rows and fetch each page
        several times. A request while one runs gets the running job's id.
        """
        with hydrate_lock:
            running = jobs.get(hydrate_current["job_id"]) if hydrate_current["job_id"] else None
            if running is not None and running["state"] == "running":
                return running["id"]
            job_id = jobs.create("hydrate", detail)
            hydrate_current["job_id"] = job_id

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
        return job_id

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
            job_id = _hydrate_job(500, {"reason": "scan"})
        return {**summary, "hydrate_job_id": job_id}

    @app.get("/api/capture/pending")
    def capture_pending() -> dict[str, Any]:
        return {"pending": engine.pending_body_count()}

    @app.post("/api/hydrate")
    def hydrate(request: HydrateRequest) -> dict[str, Any]:
        job_id = _hydrate_job(request.limit, {"reason": "manual"})
        return {"job_id": job_id, "state": jobs.get(job_id)["state"]}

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
        return {"events": engine.store.recent_events(limit)}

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
