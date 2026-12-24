import json
import threading
import time
from pathlib import Path

import pytest

fastapi_testclient = pytest.importorskip("fastapi.testclient")
from conftest import DEMO_ITEMS
from fastapi.testclient import TestClient

from chekhovsgun.server.app import create_app

BASE = "http://127.0.0.1:8700"


@pytest.fixture
def client(seeded):
    with TestClient(create_app(seeded.config, seeded), base_url=BASE) as test_client:
        yield test_client


def test_healthz(client):
    assert client.get("/healthz").json()["ok"] is True


def test_dashboard_is_served(client):
    response = client.get("/")
    assert response.status_code == 200
    assert "ChekhovsGun" in response.text
    assert client.get("/app.js").status_code == 200
    assert client.get("/app.css").status_code == 200


def test_status_reports_both_adapters(client):
    payload = client.get("/api/status").json()
    assert {a["name"] for a in payload["adapters"]} == {"youtube", "bilibili"}
    assert payload["stats"]["items"] == DEMO_ITEMS


def test_config_endpoint_redacts_secrets(seeded):
    seeded.config.bilibili.sessdata = "super-secret"
    with TestClient(create_app(seeded.config, seeded), base_url=BASE) as client:
        assert client.get("/api/config").json()["bilibili"]["sessdata"] == "***"


def test_relate_fires_on_a_related_video(client):
    response = client.post(
        "/api/relate",
        json={
            "source": "youtube", "source_id": "abc",
            "title": "RAG chunking strategies and hybrid retrieval",
            "description": "bm25 embeddings rerank",
        },
    )
    payload = response.json()
    assert payload["fired"] is True and payload["hits"]
    assert payload["hits"][0]["deep_link"]


def test_relate_stays_quiet_on_an_unrelated_video(client):
    payload = client.post("/api/relate", json={"title": "猫咪剪指甲全过程"}).json()
    assert payload["fired"] is False


def test_relate_by_url_detects_the_source(client):
    payload = client.get("/api/relate", params={"url": "https://youtu.be/zjkBMFhNj_g"}).json()
    assert "hits" in payload


def test_relate_with_source_but_no_id_excludes_the_current_page(client):
    url = "https://www.zhihu.com/answer/987654"
    title = "BM25 向量召回 RRF 混合检索"
    item_id = client.post("/api/capture", json={"url": url, "title": title}).json()["item_id"]
    payload = client.post("/api/relate", json={
        "url": url, "source": "zhihu", "source_id": "", "title": title,
    }).json()
    assert all(hit["item"]["id"] != item_id for hit in payload["hits"])


def test_search(client):
    payload = client.get("/api/search", params={"q": "B-Tree 索引", "limit": 3}).json()
    assert payload["count"] >= 1
    assert any("B-Tree" in hit["item"]["title"] for hit in payload["hits"])


def test_search_rejects_an_empty_query(client):
    assert client.get("/api/search", params={"q": ""}).status_code == 422


def test_items_listing_and_filtering(client):
    assert client.get("/api/items").json()["count"] == DEMO_ITEMS
    payload = client.get("/api/items", params={"source": "bilibili"}).json()
    assert all(item["source"] == "bilibili" for item in payload["items"])


def test_item_detail_and_delete(client):
    item_id = client.get("/api/items").json()["items"][0]["id"]
    detail = client.get(f"/api/items/{item_id}").json()
    assert detail["item"]["id"] == item_id and detail["chunks"]
    assert client.delete(f"/api/items/{item_id}").status_code == 200
    assert client.get(f"/api/items/{item_id}").status_code == 404


def test_unknown_item_is_404(client):
    assert client.get("/api/items/nope:nope").status_code == 404


def test_feedback_is_recorded(client):
    assert client.post("/api/feedback", json={"item_id": "x", "useful": False}).json()["ok"]
    kinds = [event["kind"] for event in client.get("/api/events").json()["events"]]
    assert "feedback" in kinds


def test_cors_does_not_open_the_library_to_the_video_sites(client):
    # The extension calls from its own origin, never from the page, so a
    # YouTube or Bilibili page script has no business reading the library.
    response = client.options(
        "/api/relate",
        headers={
            "Origin": "https://www.bilibili.com",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert response.headers.get("access-control-allow-origin") is None


def test_cors_allows_an_unpacked_extension_origin(client):
    origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    response = client.options(
        "/api/relate",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST"},
    )
    assert response.headers.get("access-control-allow-origin") == origin


def test_ingest_job_lifecycle(client):
    job = client.post("/api/ingest", json={"source": "youtube", "limit": 1}).json()
    assert job["state"] == "running"
    for _ in range(100):
        state = client.get(f"/api/jobs/{job['job_id']}").json()
        if state["state"] != "running":
            break
        time.sleep(0.05)
    # youtube is unconfigured in tests, so the job completes with no reports.
    assert state["state"] in {"done", "failed"}


def test_a_second_sync_click_joins_the_running_sync(client, seeded, monkeypatch):
    from chekhovsgun.ingest import IngestReport

    gate = threading.Event()
    runs = []

    class Configured:
        name, label, configured = "bilibili", "哔哩哔哩", True

        def close(self):
            pass

    def slow_ingest(adapter, **_kwargs):
        runs.append(adapter.name)
        gate.wait(5)
        return IngestReport(source=adapter.name)

    def wait(job_id):
        for _ in range(100):
            if client.get(f"/api/jobs/{job_id}").json()["state"] != "running":
                return
            time.sleep(0.05)

    monkeypatch.setattr(seeded, "adapters", lambda names=None: [Configured()])
    monkeypatch.setattr(seeded, "ingest", slow_ingest)
    first = client.post("/api/ingest", json={"source": ""}).json()
    second = client.post("/api/ingest", json={"source": "bilibili"}).json()
    assert first["already_running"] is False
    assert second == {"job_id": first["job_id"], "state": "running", "already_running": True}
    gate.set()
    wait(first["job_id"])
    assert runs == ["bilibili"]
    # Once it has finished, the next click starts a new sync.
    third = client.post("/api/ingest", json={"source": ""}).json()
    assert third["already_running"] is False and third["job_id"] != first["job_id"]
    wait(third["job_id"])


def test_relate_explains_why_it_stayed_quiet(client):
    payload = client.post("/api/relate", json={"title": "猫咪剪指甲全过程"}).json()
    assert payload["reason_code"] == "no_match"

    # A bare url from a site we have never indexed gives us nothing to match
    # on. Saying "nothing matched" there would be a lie — we never compared.
    payload = client.get("/api/relate", params={"url": "https://example.com/x"}).json()
    assert payload["reason_code"] == "page_unreadable"

    saved = client.get("/api/items", params={"source": "bilibili"}).json()["items"][0]
    payload = client.get("/api/relate", params={"url": saved["url"]}).json()
    if not payload["fired"]:
        assert payload["reason_code"] == "self_saved"


def test_mark_endpoint_updates_status_and_tags(client):
    item_id = client.get("/api/items").json()["items"][0]["id"]
    payload = client.post(
        f"/api/items/{item_id}/mark",
        json={"status": "digested", "add_tags": ["稍后复习"], "note": "看完了"},
    ).json()
    assert payload["item"]["status"] == "digested"
    assert payload["item"]["user_tags"] == ["稍后复习"]
    assert payload["item"]["note"] == "看完了"


def test_mark_rejects_an_unknown_status(client):
    item_id = client.get("/api/items").json()["items"][0]["id"]
    assert client.post(f"/api/items/{item_id}/mark", json={"status": "nope"}).status_code == 422


def test_mark_on_a_missing_item_is_404(client):
    assert client.post("/api/items/nope:nope/mark", json={"status": "muted"}).status_code == 404


def test_items_can_be_filtered_by_status_and_tag(client):
    item_id = client.get("/api/items").json()["items"][0]["id"]
    client.post(f"/api/items/{item_id}/mark", json={"status": "muted", "add_tags": ["x"]})
    assert client.get("/api/items", params={"status": "muted"}).json()["count"] == 1
    assert client.get("/api/items", params={"tag": "x"}).json()["count"] == 1


def test_tags_endpoint(client):
    item_id = client.get("/api/items").json()["items"][0]["id"]
    client.post(f"/api/items/{item_id}/mark", json={"add_tags": ["检索"]})
    assert client.get("/api/tags").json()["tags"] == [{"tag": "检索", "count": 1}]


def test_status_exposes_the_digestion_metrics(client):
    stats = client.get("/api/status").json()["stats"]
    for key in ("items_digested", "by_status", "coverage", "fire_rate", "comment_chunks"):
        assert key in stats


# ------------------------------------------------------------------- capture
POST_BODY = (
    "纯向量检索最大的失败模式是专有名词。嵌入会把精确的术语抹平。\n"
    "BM25 的失败模式正好相反：它对专有名词极准，但完全不理解同义改写。\n"
    "所以把两路召回用 RRF 融合，只看排名不看分数，就不需要校准两条分数线。"
)


def test_capture_stores_a_page_the_browser_read(client):
    payload = client.post("/api/capture", json={
        "url": "https://www.zhihu.com/question/9/answer/9?utm_source=wechat",
        "title": "混合检索讲清楚",
        "text": POST_BODY,
        "folder": "知乎收藏夹",
    }).json()
    assert payload["state"] == "added"
    assert payload["source"] == "zhihu"
    assert payload["media_kind"] == "post"
    assert payload["canonical_url"] == "https://zhihu.com/question/9/answer/9"
    assert payload["needs_body"] is False

    item = client.get(f"/api/items/{payload['item_id']}").json()["item"]
    assert item["folder"] == "知乎收藏夹"


def test_capture_requires_a_url(client):
    assert client.post("/api/capture", json={"url": "   "}).status_code == 422
    assert client.post("/api/capture", json={"title": "no url"}).status_code == 422


def test_capture_is_idempotent(client):
    body = {"url": "https://zhuanlan.zhihu.com/p/77", "title": "T", "text": POST_BODY}
    assert client.post("/api/capture", json=body).json()["state"] == "added"
    assert client.post("/api/capture", json=body).json()["state"] == "skipped"


def test_batch_capture_queues_bodies_for_fetching(client):
    payload = client.post("/api/capture/batch", json={
        "items": [
            {"url": "https://zhuanlan.zhihu.com/p/1", "title": "一"},
            {"url": "https://zhuanlan.zhihu.com/p/2", "title": "二"},
        ],
        "hydrate": False,
    }).json()
    assert payload["added"] == 2
    assert payload["needs_body"] == 2
    assert client.get("/api/capture/pending").json()["pending"] == 2


def test_items_can_be_filtered_by_medium(client):
    client.post("/api/capture", json={
        "url": "https://zhuanlan.zhihu.com/p/55", "title": "一篇帖子", "text": POST_BODY,
    })
    posts = client.get("/api/items", params={"media_kind": "post"}).json()
    assert posts["count"] == 1 and posts["items"][0]["media_kind"] == "post"
    videos = client.get("/api/items", params={"media_kind": "video"}).json()
    assert videos["count"] == DEMO_ITEMS


def _raw_json(payload):
    # json.dumps writes a lone surrogate as a \ud83d escape, the way the
    # extension's JSON.stringify does; httpx's json= would refuse to encode it.
    return {"content": json.dumps(payload).encode("ascii"),
            "headers": {"Content-Type": "application/json"}}


def test_half_an_emoji_from_the_extension_does_not_fail_the_capture(client):
    cut = POST_BODY + "这一段在 emoji 中间被截断\ud83d"
    payload = client.post("/api/capture", **_raw_json({
        "url": "https://zhuanlan.zhihu.com/p/88", "title": "\ude00截断的标题", "text": cut,
        "comments": [{"text": "评论也被截断了，但前面这段是有内容的\ud83d", "replies": ["\udc00"]}],
    })).json()
    assert payload["state"] == "added"
    detail = client.get(f"/api/items/{payload['item_id']}").json()
    assert detail["item"]["title"] == "�截断的标题"
    text = " ".join(chunk["text"] for chunk in detail["chunks"])
    assert "被截断�" in text and "前面这段是有内容的�" in text

    batch = client.post("/api/capture/batch", **_raw_json({
        "items": [{"url": "https://zhuanlan.zhihu.com/p/89", "title": "批量\ud83d"}],
        "hydrate": False,
    })).json()
    assert batch["added"] == 1 and batch["failed"] == 0

    related = client.post("/api/relate", **_raw_json({
        "url": "https://some-blog.example/p/2", "title": "RAG 分块策略\ud83d",
        "description": "混合检索重排序\udfff",
    }))
    assert related.status_code == 200


def test_pydantic_2_is_a_declared_dependency():
    """The request models use the pydantic 2 API; fastapi>=0.110 alone allows 1."""
    try:
        import tomllib
    except ModuleNotFoundError:  # Python 3.10
        import tomli as tomllib

    root = Path(__file__).resolve().parents[1]
    declared = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))
    deps = declared["project"]["dependencies"]
    assert "pydantic>=2" in deps
    # requirements.txt is the same list for a plain `pip install -r`.
    lines = (root / "requirements.txt").read_text(encoding="utf-8").splitlines()
    assert [dep.replace("'", '"') for dep in deps] == [line for line in lines if line.strip()]


def test_relate_answers_for_a_site_with_no_adapter(client):
    # The seam a phone client plugs into: POST any url and get a real answer.
    # A site without an adapter is the generic `web` platform, so its card
    # draws on what was saved from other such sites.
    client.post("/api/capture", json={
        "url": "https://another-blog.example/rag-chunking",
        "title": "RAG 分块策略与混合检索",
        "text": POST_BODY,
    })
    payload = client.post("/api/relate", json={
        "url": "https://some-blog.example/p/1",
        "title": "RAG 分块策略与混合检索重排序",
    }).json()
    assert payload["reason_code"] != "unknown_url"
    assert payload["fired"] is True
    assert {hit["item"]["source"] for hit in payload["hits"]} == {"web"}


def test_relate_keeps_to_the_page_platform(client):
    # The demo library holds Bilibili and YouTube saves on hybrid retrieval;
    # add a Zhihu answer on the same subject. Each page's card draws only on
    # its own platform: the Zhihu answer never reaches a Bilibili video.
    saved = client.post("/api/capture", json={
        "url": "https://www.zhihu.com/question/9/answer/9",
        "title": "混合检索讲清楚：BM25 与向量召回用 RRF 融合",
        "text": POST_BODY,
    }).json()["item_id"]
    page = {
        "title": "混合检索：BM25 和向量召回为什么要用 RRF 融合",
        "description": "专有名词靠 BM25，同义改写靠向量，RRF 只看排名不看分数。",
    }
    bilibili = client.post("/api/relate", json={
        **page, "url": "https://www.bilibili.com/video/BV1xx411c7mD",
        "source": "bilibili", "source_id": "BV1xx411c7mD",
    }).json()
    assert {hit["item"]["source"] for hit in bilibili["hits"]} <= {"bilibili"}
    zhihu = client.post("/api/relate", json={
        **page, "url": "https://www.zhihu.com/question/10/answer/10",
        "source": "zhihu", "source_id": "10-10",
    }).json()
    assert [hit["item"]["id"] for hit in zhihu["hits"]] == [saved]


def test_events_endpoint_batches_item_lookups_and_hides_deleted(client, seeded, monkeypatch):
    kept = client.post("/api/capture", json={
        "url": "https://zhuanlan.zhihu.com/p/401", "title": "保留条目", "text": POST_BODY,
    }).json()["item_id"]
    deleted = client.post("/api/capture", json={
        "url": "https://zhuanlan.zhihu.com/p/402", "title": "删除条目", "text": POST_BODY,
    }).json()["item_id"]
    client.delete(f"/api/items/{deleted}")

    monkeypatch.setattr(
        seeded.store,
        "get_item",
        lambda *_a, **_k: pytest.fail("/api/events must batch-load items instead of N+1 get_item"),
    )
    events = client.get("/api/events").json()["events"]
    ids = {row["item_id"] for row in events}
    assert kept in ids and deleted not in ids


def test_capture_batch_enforces_max_length(client):
    too_many = [{"url": f"https://example.com/{i}"} for i in range(1001)]
    assert client.post("/api/capture/batch", json={"items": too_many, "hydrate": False}).status_code == 422


def test_job_board_bounds_history_and_returns_copies():
    from chekhovsgun.server.app import JobBoard

    board = JobBoard()
    ids = []
    for i in range(JobBoard.MAX_FINISHED + 15):
        jid = board.create("ingest", {"n": i})
        board.update(jid, state="done", finished_at=float(i + 1))
        ids.append(jid)
    assert len(board._jobs) == JobBoard.MAX_FINISHED
    assert board.get(ids[0]) is None
    latest = board.get(ids[-1])
    assert latest is not None
    latest["state"] = "mutated"
    assert board.get(ids[-1])["state"] == "done"


def test_create_app_lifespan_closes_owned_engine(config, monkeypatch):
    closed = []
    from chekhovsgun.engine import Engine

    orig_close = Engine.close

    def track_close(self):
        closed.append(self)
        orig_close(self)

    monkeypatch.setattr(Engine, "close", track_close)
    with TestClient(create_app(config), base_url=BASE) as c:
        assert c.get("/healthz").status_code == 200
    assert len(closed) == 1
