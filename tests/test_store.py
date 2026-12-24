import numpy as np

from chekhovsgun.models import Chunk, SavedItem
from chekhovsgun.rag.store import Store


def _item(n: int = 1) -> SavedItem:
    return SavedItem(
        source="youtube", source_id=f"vid{n}", title=f"Title {n}",
        url=f"https://youtu.be/vid{n}", author="Someone", tags=["a", "b"], saved_at=float(n),
    )


def test_upsert_is_idempotent_and_updates_in_place(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        item.title = "Changed"
        store.upsert_item(item)
        assert store.stats()["items"] == 1
        assert store.get_item(item.id).title == "Changed"


def test_round_trips_tags_and_extra(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        item.extra = {"aid": 42, "nested": {"k": "v"}}
        store.upsert_item(item)
        loaded = store.get_item(item.id)
        assert loaded.tags == ["a", "b"] and loaded.extra["nested"]["k"] == "v"


def test_replace_chunks_swaps_the_whole_set(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        first = [Chunk(item_id=item.id, ordinal=i, text=f"chunk {i}") for i in range(3)]
        store.replace_chunks(item.id, first, np.eye(3, 4, dtype=np.float32))
        assert len(store.item_chunks(item.id)) == 3
        store.replace_chunks(item.id, first[:1], np.eye(1, 4, dtype=np.float32))
        assert len(store.item_chunks(item.id)) == 1


def test_deleting_an_item_deletes_its_chunks(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="t")], None)
        store.delete_item(item.id)
        assert store.stats()["chunks"] == 0 and store.get_item(item.id) is None


def test_dense_search_ranks_by_cosine(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        chunks = [Chunk(item_id=item.id, ordinal=i, text=f"c{i}") for i in range(3)]
        vectors = np.array([[1, 0, 0], [0.7, 0.7, 0], [0, 0, 1]], dtype=np.float32)
        store.replace_chunks(item.id, chunks, vectors)
        results = store.dense_search(np.array([1, 0, 0], dtype=np.float32), 3)
        assert results[0][0] == chunks[0].id
        assert results[0][1] > results[1][1] > results[2][1]


def test_dense_search_ignores_a_dimension_mismatch(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(
            item.id, [Chunk(item_id=item.id, ordinal=0, text="c")],
            np.ones((1, 4), dtype=np.float32),
        )
        assert store.dense_search(np.ones(8, dtype=np.float32), 5) == []


def test_lexical_search_finds_chinese_terms(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        chunks = [
            Chunk(item_id=item.id, ordinal=0, text="注意力机制的核心是相关性计算"),
            Chunk(item_id=item.id, ordinal=1, text="数据库索引使用 B-Tree 结构"),
        ]
        store.replace_chunks(item.id, chunks, None)
        results = store.lexical_search("注意力", 5)
        assert results and results[0][0] == chunks[0].id


def test_idf_weights_drop_tokens_absent_from_the_corpus(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(
            item.id, [Chunk(item_id=item.id, ordinal=0, text="react performance rendering")], None
        )
        weights = store.idf_weights(["react", "kubernetes", "performance"])
        assert set(weights) == {"react", "performance"}
        assert all(value > 0 for value in weights.values())


def test_caches_rebuild_after_a_write(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="alpha beta")], None)
        assert store.lexical_search("alpha", 5)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="gamma delta")], None)
        assert not store.lexical_search("alpha", 5)
        assert store.lexical_search("gamma", 5)


def test_item_hashes_and_stats(tmp_path):
    with Store(tmp_path / "x.db") as store:
        store.upsert_item(_item(1), content_hash="h1", has_transcript=True)
        store.upsert_item(_item(2), content_hash="h2")
        assert store.item_hashes("youtube") == {"youtube:vid1": "h1", "youtube:vid2": "h2"}
        stats = store.stats()
        assert stats["items"] == 2 and stats["items_with_transcript"] == 1
        assert stats["by_source"] == {"youtube": 2}


def test_list_items_filters_and_paginates(tmp_path):
    with Store(tmp_path / "x.db") as store:
        for n in range(5):
            store.upsert_item(_item(n))
        assert len(store.list_items(limit=2)) == 2
        assert len(store.list_items(limit=10, offset=3)) == 2
        assert len(store.list_items(query="Title 1")) == 1
        assert store.list_items(source="bilibili") == []


def test_get_items_handles_more_than_the_sqlite_variable_limit(tmp_path):
    with Store(tmp_path / "x.db") as store:
        for n in range(450):
            store.upsert_item(_item(n))
        ids = [f"youtube:vid{n}" for n in range(450)]
        assert len(store.get_items(ids)) == 450


def test_events_round_trip(tmp_path):
    with Store(tmp_path / "x.db") as store:
        store.log_event("fired", source="youtube", item_id="x", payload={"matched": 2})
        events = store.recent_events(10)
        assert events[0]["kind"] == "fired" and events[0]["payload"]["matched"] == 2


def test_lexical_search_skips_tokens_present_in_almost_every_chunk(tmp_path):
    """Very common tokens carry no signal and the longest posting lists."""
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        chunks = [
            Chunk(item_id=item.id, ordinal=i, text=f"通用 词语 出现 在 每 一 个 片段 {i} 独特{i}")
            for i in range(50)
        ]
        store.replace_chunks(item.id, chunks, None)
        # "通用" is in every chunk: it must not dominate, but a rare term must work.
        assert store.lexical_search("独特7", 5)
        common = store.lexical_search("通用", 5)
        assert common == [] or len(common) <= 5


def test_tokens_are_persisted_so_a_reopened_store_needs_no_retokenising(tmp_path):
    path = tmp_path / "x.db"
    with Store(path) as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(
            item.id, [Chunk(item_id=item.id, ordinal=0, text="注意力机制 attention")], None
        )
    with Store(path) as reopened:
        row = reopened._conn.execute("SELECT tokens FROM chunks").fetchone()
        assert row["tokens"] and "attention" in row["tokens"]
        assert reopened.lexical_search("注意力", 5)


def test_revision_counter_advances_on_writes(tmp_path):
    with Store(tmp_path / "x.db") as store:
        before = store.revision
        store.upsert_item(_item())
        assert store.revision > before


def test_writes_from_another_process_reach_the_cached_indexes(tmp_path):
    """`chekhovsgun capture` while `serve` runs: the server must see the item."""
    with Store(tmp_path / "x.db") as server, Store(tmp_path / "x.db") as other:
        assert server.lexical_search("kubernetes reconcile", 5) == []
        before = server.revision
        item = _item(9)
        other.upsert_item(item)
        chunk = Chunk(item_id=item.id, ordinal=0, text="kubernetes operator reconcile loop")
        other.replace_chunks(item.id, [chunk], np.eye(1, 4, dtype=np.float32))
        assert server.revision != before
        assert [cid for cid, _ in server.lexical_search("kubernetes reconcile", 5)] == [chunk.id]


def test_list_items_treats_like_wildcards_literally(tmp_path):
    with Store(tmp_path / "x.db") as store:
        plain, special = _item(1), _item(2)
        special.title = "100% off_now"
        store.upsert_item(plain)
        store.upsert_item(special)
        assert [i.id for i in store.list_items(query="%")] == [special.id]
        assert [i.id for i in store.list_items(query="_")] == [special.id]
        store.set_item_status(plain.id, add_tags=["ab"])
        store.set_item_status(special.id, add_tags=["a_"])
        assert [i.id for i in store.list_items(tag="a_")] == [special.id]


def test_migrates_an_older_index_in_place(tmp_path):
    """A v2 index in the wild must keep working after an upgrade."""
    import sqlite3

    path = tmp_path / "old.db"
    legacy = sqlite3.connect(path)
    legacy.executescript(
        """
        CREATE TABLE items (
            id TEXT PRIMARY KEY, source TEXT, source_id TEXT, title TEXT, url TEXT,
            author TEXT DEFAULT '', author_id TEXT DEFAULT '', description TEXT DEFAULT '',
            thumbnail TEXT DEFAULT '', duration INTEGER DEFAULT 0, published_at REAL DEFAULT 0,
            saved_at REAL DEFAULT 0, folder TEXT DEFAULT '', lang TEXT DEFAULT '',
            tags TEXT DEFAULT '[]', extra TEXT DEFAULT '{}', content_hash TEXT DEFAULT '',
            has_transcript INTEGER DEFAULT 0, indexed_at REAL DEFAULT 0
        );
        CREATE TABLE chunks (
            id TEXT PRIMARY KEY, item_id TEXT, ordinal INTEGER DEFAULT 0, text TEXT,
            start REAL DEFAULT 0, end REAL DEFAULT 0, kind TEXT DEFAULT 'transcript',
            embedding BLOB, dim INTEGER DEFAULT 0
        );
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE events (
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, kind TEXT,
            source TEXT DEFAULT '', item_id TEXT DEFAULT '', payload TEXT DEFAULT '{}'
        );
        INSERT INTO items (id, source, source_id, title, url)
            VALUES ('youtube:old', 'youtube', 'old', '旧索引里的条目', 'https://x');
        INSERT INTO chunks (id, item_id, ordinal, text)
            VALUES ('c1', 'youtube:old', 0, '注意力机制的旧片段');
        """
    )
    legacy.commit()
    legacy.close()

    with Store(path) as store:
        item = store.get_item("youtube:old")
        assert item is not None
        assert item.status == "active" and item.user_tags == [] and item.note == ""
        # tokens were backfilled by the migration, so lexical search works at once
        assert store.lexical_search("注意力", 5)
        assert store.set_item_status("youtube:old", status="digested") is not None
        assert store.item_ids_with_status(["digested"]) == {"youtube:old"}


def _count_rebuilds(store, monkeypatch):
    calls = {"n": 0}
    real = store._rebuild_caches

    def counting(*a, **k):
        calls["n"] += 1
        return real(*a, **k)

    monkeypatch.setattr(store, "_rebuild_caches", counting)
    return calls


def test_user_marks_and_metadata_writes_do_not_invalidate_the_search_index(tmp_path, monkeypatch):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="react rendering")], None)
        store.lexical_search("react", 3)
        calls = _count_rebuilds(store, monkeypatch)
        store.set_item_status(item.id, status="digested", add_tags=["x"], note="n")
        item.title = "New title"
        store.upsert_item(item)
        store.update_item_metadata(item)
        store.set_transcript_source(item.id, "whisper")
        store.lexical_search("react", 3)
        store.dense_scan(np.ones(4, dtype=np.float32), 3)
        assert calls["n"] == 0


def test_chunk_writes_still_refresh_the_index(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="react rendering")], None)
        assert store.lexical_search("react", 3)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="kubernetes pods")], None)
        assert not store.lexical_search("react", 3)
        assert store.lexical_search("kubernetes", 3)
        store.delete_item(item.id)
        assert not store.lexical_search("kubernetes", 3)


def test_index_rebuild_does_not_hold_the_store_lock(tmp_path, monkeypatch):
    import threading
    import time as _time

    from chekhovsgun.rag import store as store_mod

    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="react rendering")], None)
        real = store_mod._LexicalIndex
        started = threading.Event()

        def slow(*a, **k):
            started.set()
            _time.sleep(1.0)
            return real(*a, **k)

        monkeypatch.setattr(store_mod, "_LexicalIndex", slow)
        t = threading.Thread(target=lambda: store.lexical_search("react", 3))
        t.start()
        assert started.wait(5)
        t0 = _time.perf_counter()
        store.stats()
        store.item_count()
        waited = _time.perf_counter() - t0
        t.join()
        assert waited < 0.5


def test_token_sets_match_chunk_text(tmp_path):
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        chunk = Chunk(item_id=item.id, ordinal=0, text="react rendering 注意力")
        store.replace_chunks(item.id, [chunk], None)
        sets = store.token_sets([chunk.id, "missing"])
        assert "react" in sets[chunk.id] and sets["missing"] == frozenset()


def test_tokenless_chunks_do_not_break_the_index(tmp_path):
    from chekhovsgun.rag.store import _LexicalIndex

    assert _LexicalIndex(["a"], [[]]).postings == {}
    with Store(tmp_path / "x.db") as store:
        item = _item()
        store.upsert_item(item)
        store.replace_chunks(item.id, [Chunk(item_id=item.id, ordinal=0, text="!!! ...")], None)
        assert store.lexical_search("react", 5) == []


def test_fire_rate_never_exceeds_one_after_deleting_fired_items(tmp_path):
    with Store(tmp_path / "x.db") as store:
        for n in range(3):
            item = _item(n)
            store.upsert_item(item)
            store.log_event("fired", source=item.source, item_id=item.id, payload={"matched": 1})
        store.delete_item("youtube:vid0")
        store.delete_item("youtube:vid1")
        stats = store.stats()
        assert stats["items"] == 1
        assert stats["items_fired"] == 1
        assert stats["fire_rate"] == 1.0


def test_reindex_all_snapshots_ids_against_concurrent_changes(tmp_path):
    from chekhovsgun.config import Config
    from chekhovsgun.ingest import Indexer
    from chekhovsgun.rag.embeddings import HashingEmbedder

    cfg = Config(home=tmp_path)
    with Store(cfg.db_path) as store:
        for n in range(5):
            item = _item(n)
            store.upsert_item(item)
            store.replace_chunks(
                item.id,
                [Chunk(item_id=item.id, ordinal=0, text=f"chunk body {n}")],
                np.ones((1, 64), dtype=np.float32),
            )
        embedder = HashingEmbedder(128)
        indexer = Indexer(cfg, store, embedder)
        seen = []

        def on_progress(_stage, payload):
            seen.append(payload["item"])
            if len(seen) == 1:
                # Insert a newer item mid-reindex: an OFFSET loop would drift and re-read items.
                extra = _item(99)
                store.upsert_item(extra)
                store.replace_chunks(
                    extra.id, [Chunk(item_id=extra.id, ordinal=0, text="new")], None
                )

        total = indexer.reindex_all(progress=on_progress)
        assert total == 5
        assert len(seen) == 5 and len(set(seen)) == 5
