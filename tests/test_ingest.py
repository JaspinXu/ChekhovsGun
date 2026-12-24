from chekhovsgun.adapters.base import AdapterError, SourceAdapter
from chekhovsgun.ingest import Indexer, content_hash
from chekhovsgun.models import Comment, SavedItem, Segment


class FakeAdapter(SourceAdapter):
    name = "fake"
    label = "Fake"

    def __init__(self, config, items, transcripts=None, fail_transcripts=False, comments=None):
        super().__init__(config)
        self._items = items
        self._transcripts = transcripts or {}
        self._fail = fail_transcripts
        self._comments = comments or {}
        self.transcript_calls = 0

    def list_saved(self, *, limit=None):
        return self._items[:limit] if limit else self._items

    def fetch_content(self, item):
        self.transcript_calls += 1
        if self._fail:
            raise AdapterError("no captions")
        return iter(self._transcripts.get(item.source_id, []))

    def fetch_comments(self, item):
        return iter(self._comments.get(item.source_id, []))


def _item(n, title=None):
    return SavedItem(
        source="fake", source_id=f"v{n}", title=title or f"视频 {n} 关于向量检索",
        url=f"https://example.com/{n}", author="UP", description="索引 与 召回",
    )


def test_content_hash_changes_only_with_indexable_fields():
    item = _item(1)
    base = content_hash(item)
    item.thumbnail = "https://cdn/new.jpg"
    assert content_hash(item) == base, "cosmetic fields must not trigger a re-index"
    item.title = "新标题"
    assert content_hash(item) != base


def test_a_post_keeps_its_lines_and_they_do_not_reach_the_embedder(engine, monkeypatch):
    embed, seen = engine.embedder.embed, []
    monkeypatch.setattr(engine.embedder, "embed", lambda texts: seen.extend(texts) or embed(texts))
    text = "先装依赖，再跑一遍测试：\nnpm install\nnpm test"
    saved = engine.capture("https://zhuanlan.zhihu.com/p/4", title="跑测试", text=text)
    assert text in [chunk.text for chunk in engine.store.item_chunks(saved["item_id"])]
    assert text.replace("\n", " ") in seen
    assert not any("\n" in one for one in seen)


def test_ingest_indexes_items_and_transcripts(engine):
    adapter = FakeAdapter(
        engine.config, [_item(1), _item(2)],
        {"v1": [Segment(text="一段足够长的字幕文本用于测试", start=0, end=5)]},
    )
    report = engine.ingest(adapter)
    assert report.added == 2 and report.failed == 0
    assert report.with_transcript == 1
    assert engine.store.stats()["items"] == 2


def test_second_ingest_skips_unchanged_items(engine):
    items = [_item(1), _item(2)]
    first = FakeAdapter(engine.config, items)
    engine.ingest(first)
    second = FakeAdapter(engine.config, items)
    report = engine.ingest(second)
    assert report.skipped == 2 and report.added == 0
    assert second.transcript_calls == 0, "unchanged items must not refetch transcripts"


def test_force_reingests_everything(engine):
    items = [_item(1)]
    engine.ingest(FakeAdapter(engine.config, items))
    report = engine.ingest(FakeAdapter(engine.config, items), force=True)
    assert report.updated == 1 and report.skipped == 0


def test_changed_title_triggers_an_update(engine):
    engine.ingest(FakeAdapter(engine.config, [_item(1)]))
    report = engine.ingest(FakeAdapter(engine.config, [_item(1, title="换了个标题的视频")]))
    assert report.updated == 1


def test_a_missing_transcript_is_not_a_failure(engine):
    adapter = FakeAdapter(engine.config, [_item(1)], fail_transcripts=True)
    report = engine.ingest(adapter)
    assert report.failed == 0 and report.added == 1
    assert engine.store.item_chunks("fake:v1"), "title/description must still be indexed"


def test_no_transcripts_flag_skips_fetching(engine):
    adapter = FakeAdapter(engine.config, [_item(1)])
    engine.ingest(adapter, fetch_transcripts=False)
    assert adapter.transcript_calls == 0


def test_limit_is_respected(engine):
    adapter = FakeAdapter(engine.config, [_item(n) for n in range(10)])
    report = engine.ingest(adapter, limit=3)
    assert report.seen <= 3 and engine.store.stats()["items"] <= 3


def test_unconfigured_adapter_reports_its_hint(engine):
    class Unconfigured(FakeAdapter):
        @property
        def configured(self):
            return False

        def setup_hint(self):
            return "set FAKE_TOKEN"

    report = engine.ingest(Unconfigured(engine.config, []))
    assert report.errors == ["set FAKE_TOKEN"]


def test_reindex_reembeds_every_chunk(seeded):
    before = seeded.store.stats()["chunks"]
    assert seeded.reindex() == before


def test_reindex_does_not_bring_back_text_replaced_meanwhile(seeded):
    """A page re-saved while the model is working keeps its new text."""
    store, item_id = seeded.store, seeded.store.all_item_ids()[0]
    item, embed = store.get_item(item_id), seeded.embedder.embed
    fuller = [Segment(text="重新收的时候网页已经加载完了，这一段是后来才有的正文。", start=0, end=0)]
    done = []

    def slow_embed(texts):
        vectors = embed(texts)
        if not done:
            done.append(True)
            Indexer(seeded.config, store, seeded.embedder).index_item(item, fuller)
        return vectors

    seeded.embedder.embed = slow_embed
    seeded.reindex()
    assert "后来才有的正文" in "".join(c.text for c in store.item_chunks(item_id))


def test_an_adapter_error_mid_listing_is_reported_not_raised(engine):
    class Flaky(FakeAdapter):
        def list_saved(self, *, limit=None):
            yield _item(1)
            raise AdapterError("folder 2 returned -352")

    report = engine.ingest(Flaky(engine.config, []), fetch_transcripts=False)
    assert report.added == 1
    assert report.failed == 1
    assert any("-352" in error for error in report.errors)
    assert engine.store.get_item("fake:v1") is not None


TRANSCRIPT = {"v1": [
    Segment(text="注意力机制把每个词和上下文里的其他词联系起来", start=12, end=20),
    Segment(text="多头注意力让模型同时关注不同位置的不同特征", start=95, end=110),
]}
COMMENTS = {"v1": [Comment(text="这一段讲多头注意力讲得最清楚，建议配合原论文一起看", likes=9)]}


def _parts(engine, item_id="fake:v1"):
    chunks = engine.store.item_chunks(item_id)
    body = [(c.text, c.start, c.end) for c in chunks if c.kind == "transcript"]
    return chunks, body, [c.text for c in chunks if c.kind == "comment"]


def test_a_resync_whose_fetches_fail_keeps_the_transcript_and_comments(engine):
    engine.ingest(FakeAdapter(engine.config, [_item(1)], TRANSCRIPT, comments=COMMENTS))
    _, body, comments = _parts(engine)
    assert body and comments

    # The title changed upstream, and this time the transcript fetch hit a 412
    # and the comment fetch came back empty.
    report = engine.ingest(
        FakeAdapter(engine.config, [_item(1, title="改了标题的注意力视频")], fail_transcripts=True)
    )
    assert report.updated == 1
    chunks, kept_body, kept_comments = _parts(engine)
    assert kept_body == body, "transcript text and timestamps must survive"
    assert kept_comments == comments
    assert chunks[0].text.startswith("改了标题的注意力视频"), "the new metadata still lands"
    assert [c.ordinal for c in chunks] == list(range(len(chunks)))
    item = engine.store.get_item("fake:v1")
    assert item.transcript_source == "captions"

    # Nothing was lost, so nothing is left for a later sync to come back for.
    again = FakeAdapter(engine.config, [_item(1, title="改了标题的注意力视频")], TRANSCRIPT)
    assert engine.ingest(again).skipped == 1


def test_no_transcripts_and_no_comments_flags_keep_what_is_indexed(engine, monkeypatch):
    from chekhovsgun.transcribe import WhisperTranscriber

    monkeypatch.setattr(WhisperTranscriber, "transcribe", lambda self, item: TRANSCRIPT["v1"])
    engine.ingest(FakeAdapter(engine.config, [_item(1)], comments=COMMENTS),
                  fetch_transcripts=False, transcribe=True)
    assert engine.store.get_item("fake:v1").transcript_source == "whisper"
    _, body, comments = _parts(engine)

    engine.ingest(
        FakeAdapter(engine.config, [_item(1, title="新标题")], TRANSCRIPT, comments=COMMENTS),
        fetch_transcripts=False, fetch_comments=False, transcribe=False,
    )
    _, kept_body, kept_comments = _parts(engine)
    assert (kept_body, kept_comments) == (body, comments)
    item = engine.store.get_item("fake:v1")
    assert item.transcript_source == "whisper" and item.title == "新标题"


def test_importing_a_saved_link_keeps_its_title_folder_and_body(engine, tmp_path):
    from chekhovsgun.adapters.local import LocalFileAdapter

    url = "https://zhuanlan.zhihu.com/p/42"
    saved = engine.capture(
        url, title="向量检索的取舍", folder="知乎收藏夹/检索", author="某位答主",
        text="倒排索引和向量索引各有取舍，召回率和延迟要放在一起看。\n" * 12,
        comments=[{"text": "补充一点：HNSW 的内存开销在百万级以上会很明显。", "likes": 3}],
    )
    before = engine.store.get_item(saved["item_id"])
    links = tmp_path / "links.txt"
    links.write_text(f"{url}\n", encoding="utf-8")

    engine.ingest(LocalFileAdapter(engine.config, links))
    assert engine.store.item_count() == 1
    item = engine.store.get_item(saved["item_id"])
    for name in ("title", "folder", "author", "saved_at"):
        assert getattr(item, name) == getattr(before, name), name
    assert "_placeholder_fields" not in item.extra
    kinds = {c.kind for c in engine.store.item_chunks(item.id)}
    assert {"body", "comment"} <= kinds
    assert item.transcript_source == "capture"

    # A link the library does not have yet still gets the url and file name.
    links.write_text("https://zhuanlan.zhihu.com/p/43\n", encoding="utf-8")
    engine.ingest(LocalFileAdapter(engine.config, links))
    fresh = next(i for i in engine.store.list_items() if i.id != item.id)
    assert (fresh.title, fresh.folder) == ("https://zhuanlan.zhihu.com/p/43", "links")


def test_cli_ingest_runs_end_to_end(engine, monkeypatch, capsys):
    """`chekhovsgun ingest` used to crash on unknown keyword arguments."""
    import argparse

    from chekhovsgun import cli

    seen = {}

    class Recording(FakeAdapter):
        def fetch_comments(self, item):
            seen["comments"] = True
            return iter(())

    adapter = Recording(engine.config, [_item(1), _item(2)])
    monkeypatch.setattr(engine, "adapters", lambda names=None: [adapter])
    args = argparse.Namespace(
        source=None, limit=None, force=False, no_transcripts=True,
        no_comments=True, whisper=False,
    )
    assert cli.cmd_ingest(engine, args) == 0
    assert "new" in capsys.readouterr().out
    assert engine.store.item_count() == 2
    assert "comments" not in seen  # --no-comments reached the pipeline

    # Without the flag the config decides, and it can say no too.
    engine.config.comments.enabled = False
    args.no_comments, args.force = False, True
    assert cli.cmd_ingest(engine, args) == 0
    assert "comments" not in seen
