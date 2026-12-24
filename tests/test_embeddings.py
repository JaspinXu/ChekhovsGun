"""Switching embedding backends must not silently turn off dense retrieval."""

from __future__ import annotations

import json

import httpx

from chekhovsgun.config import Config, EmbeddingConfig
from chekhovsgun.engine import Engine
from chekhovsgun.rag.embeddings import OpenAIEmbedder, get_embedder

BODY = "The KV cache stores keys and values for every layer of the transformer. " * 8


def test_the_default_local_embedder_keeps_its_size():
    assert get_embedder(EmbeddingConfig()).signature == "local-hash:512"


def test_a_backend_change_is_flagged_until_reindex(tmp_path):
    home = tmp_path / "home"
    first = Engine(Config(home=home))
    first.capture("https://example.org/kv", title="KV cache explained", text=BODY)
    assert first.status()["needs_reindex"] is False
    first.close()

    changed = Config(home=home)
    changed.embedding.dimensions = 256
    second = Engine(changed)
    try:
        second.capture("https://example.org/new", title="new thing", text="some new body " * 30)
        # The stored signature still describes the vectors on disk...
        assert second.store.get_meta("embedding_signature") == "local-hash:512"
        assert second.status()["needs_reindex"] is True
        # ...until a reindex brings every vector into the new space.
        second.reindex()
        assert second.store.get_meta("embedding_signature") == "local-hash:256"
        assert second.status()["needs_reindex"] is False
        query = second.embedder.embed_one("KV cache explained")
        assert second.store.dense_search(query, 5)
    finally:
        second.close()


def test_an_empty_index_adopts_the_new_backend_silently(tmp_path):
    home = tmp_path / "home"
    Engine(Config(home=home)).close()
    changed = Config(home=home)
    changed.embedding.dimensions = 128
    engine = Engine(changed)
    try:
        engine.capture("https://example.org/kv", title="KV cache explained", text=BODY)
        assert engine.store.get_meta("embedding_signature") == "local-hash:128"
        assert engine.status()["needs_reindex"] is False
    finally:
        engine.close()


def _mock_openai(embedder, dims, seen):
    def handler(request):
        body = json.loads(request.content)
        seen.append(body)
        size = body.get("dimensions", dims)
        return httpx.Response(200, json={
            "data": [{"index": i, "embedding": [0.1] * size} for i, _ in enumerate(body["input"])]
        })

    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))


def test_openai_signature_is_stable_across_the_first_call():
    seen = []
    embedder = OpenAIEmbedder(EmbeddingConfig(backend="openai", api_key="k"))
    _mock_openai(embedder, 1536, seen)
    before = embedder.signature
    embedder.embed(["a"])
    assert embedder.signature == before == "openai:text-embedding-3-small"
    assert "dimensions" not in seen[0]


def test_openai_sends_configured_dimensions_for_text_embedding_3():
    seen = []
    embedder = OpenAIEmbedder(EmbeddingConfig(backend="openai", api_key="k", dimensions=256))
    _mock_openai(embedder, 1536, seen)
    vectors = embedder.embed(["a", "b"])
    assert seen[0]["dimensions"] == 256
    assert vectors.shape == (2, 256)
    assert embedder.signature == "openai:text-embedding-3-small:256"


def test_openai_does_not_send_dimensions_to_other_models():
    seen = []
    embedder = OpenAIEmbedder(
        EmbeddingConfig(backend="openai", api_key="k", model="bge-m3", dimensions=256)
    )
    _mock_openai(embedder, 1024, seen)
    embedder.embed(["a"])
    assert "dimensions" not in seen[0]
    assert embedder.signature == "openai:bge-m3"


def test_a_pre_0_3_openai_label_is_relabelled_not_reindexed(tmp_path):
    from chekhovsgun.ingest import Indexer

    engine = Engine(Config(home=tmp_path / "home"))
    try:
        engine.capture("https://example.org/kv", title="KV cache explained", text=BODY)
        # The old label claimed 512 but never sent it: the vectors are native.
        engine.store.set_meta("embedding_signature", "openai:text-embedding-3-small:512")
        embedder = OpenAIEmbedder(EmbeddingConfig(backend="openai", api_key="k"))
        Indexer(engine.config, engine.store, embedder)
        assert engine.store.get_meta("embedding_signature") == "openai:text-embedding-3-small"

        # A size the user now asks for is a different space: still flagged.
        engine.store.set_meta("embedding_signature", "openai:text-embedding-3-small:512")
        sized = OpenAIEmbedder(EmbeddingConfig(backend="openai", api_key="k", dimensions=256))
        Indexer(engine.config, engine.store, sized)
        assert engine.store.get_meta("embedding_signature") == "openai:text-embedding-3-small:512"
    finally:
        engine.close()


def test_openai_embedder_retries_429_and_5xx_and_closes_client(monkeypatch):
    import time

    monkeypatch.setattr(time, "sleep", lambda _s: None)
    attempts = {"n": 0}

    def handler(request):
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, headers={"Retry-After": "0"})
        if attempts["n"] == 2:
            return httpx.Response(503)
        body = json.loads(request.content)
        return httpx.Response(200, json={
            "data": [{"index": i, "embedding": [0.5, 0.5]} for i, _ in enumerate(body["input"])]
        })

    embedder = OpenAIEmbedder(EmbeddingConfig(backend="openai", api_key="k"))
    embedder._client = httpx.Client(transport=httpx.MockTransport(handler))
    vectors = embedder.embed(["hello"])
    assert attempts["n"] == 3
    assert vectors.shape == (1, 2)
    embedder.close()
    assert embedder._client.is_closed


def test_engine_close_closes_embedder(tmp_path):
    engine = Engine(Config(home=tmp_path / "home"))
    closed = []
    orig = engine.embedder.close
    engine.embedder.close = lambda: (closed.append(1), orig())
    engine.close()
    assert closed == [1]
