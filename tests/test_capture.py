"""The browser-capture path: a page the extension read, taken into the library.

These pin the behaviour that makes 「只需要收藏」 true for sites with no API —
the user clicks 收藏 on Zhihu and the answer becomes retrievable, with no
credentials, no adapter and no export step.
"""

from __future__ import annotations

from urllib.parse import unquote

import pytest

from chekhovsgun.models import MEDIA_POST, MEDIA_VIDEO, Chunk, ItemHit, SavedItem, text_fragment

ANSWER = """
纯向量检索最大的失败模式是专有名词。嵌入会把精确的术语抹平，KV cache 这样的词被当成普通短语。
BM25 的失败模式正好相反：它对专有名词极准，但完全不理解同义改写，两者的错误几乎不重叠。
所以把两路召回用 RRF 融合，只看排名不看分数，就不需要校准两条量纲完全不同的分数线。
"""


def capture_answer(engine, **overrides):
    payload = {
        "url": "https://www.zhihu.com/question/123/answer/456?utm_source=wechat",
        "title": "为什么混合检索比纯向量好",
        "author": "某位答主",
        "text": ANSWER,
        "folder": "知乎收藏夹/检索",
        **overrides,
    }
    return engine.capture(payload.pop("url"), **payload)


class TestCapture:
    def test_a_captured_page_becomes_a_retrievable_item(self, engine):
        result = capture_answer(engine)
        assert result["state"] == "added"
        assert result["source"] == "zhihu"
        assert result["media_kind"] == MEDIA_POST
        assert result["chunks"] > 1

        item = engine.store.get_item(result["item_id"])
        assert item is not None
        assert item.media_kind == MEDIA_POST
        assert item.folder == "知乎收藏夹/检索"
        assert item.transcript_source == "capture"

    def test_identity_is_canonical_but_the_stored_url_is_the_real_one(self, engine):
        # Tracking parameters are stripped for identity, so the same answer
        # reached from a share link and from search is one item, not two...
        result = capture_answer(engine)
        assert result["canonical_url"] == "https://zhihu.com/question/123/answer/456"
        again = capture_answer(engine, url="https://zhihu.com/question/123/answer/456")
        assert again["item_id"] == result["item_id"]
        # ...but the link we keep is the address the user visited, less the
        # trackers: www. stays, utm_* and Bilibili's account-bound vd_source go.
        stored = engine.store.get_item(result["item_id"]).url
        assert stored == "https://www.zhihu.com/question/123/answer/456"
        video = engine.capture(
            "https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=deadbeef&spm_id_from=333.1",
            title="t", text=ANSWER,
        )
        assert engine.store.get_item(video["item_id"]).url == "https://www.bilibili.com/video/BV1xx411c7mD/?p=2"

    def test_scheme_and_app_routes_survive_storage(self, engine):
        result = engine.capture("http://intranet.local/wiki/page", title="内网", text=ANSWER)
        assert engine.store.get_item(result["item_id"]).url == "http://intranet.local/wiki/page"
        result = engine.capture("https://x.example/p#:~:text=hello", title="t", text=ANSWER)
        assert engine.store.get_item(result["item_id"]).url == "https://x.example/p"

    def test_two_routes_of_one_app_are_two_items(self, engine):
        first = engine.capture("https://notes.example.com/#/note/42", title="Raft", text=ANSWER)
        second = engine.capture("https://notes.example.com/#/note/43", title="Paxos", text=ANSWER)
        assert first["item_id"] != second["item_id"]
        assert second["state"] == "added"
        hits = engine.retriever.search_items("RRF 融合", min_score=0.0)
        link = next(h for h in hits if h.item.id == first["item_id"]).deep_link()
        assert link.startswith("https://notes.example.com/#/note/42:~:text=")

    def test_a_non_numeric_port_does_not_raise(self, engine):
        result = engine.capture("https://example.com:abc/", title="bad port", text=ANSWER)
        assert result["state"] == "added"

    def test_recapturing_the_same_page_is_a_no_op(self, engine):
        capture_answer(engine)
        assert capture_answer(engine)["state"] == "skipped"

    def test_recapturing_an_edited_post_updates_it(self, engine):
        capture_answer(engine)
        result = capture_answer(engine, text=ANSWER + "\n补充：实测中 MMR 会删掉最该保留的那段。")
        assert result["state"] == "updated"
        texts = [c.text for c in engine.store.item_chunks(result["item_id"])]
        assert any("MMR" in text for text in texts)

    def test_body_text_is_searchable(self, engine):
        capture_answer(engine)
        hits = engine.search("RRF 融合 排名")
        assert hits and hits[0].item.source == "zhihu"

    def test_body_chunks_are_labelled_body_not_transcript(self, engine):
        result = capture_answer(engine)
        kinds = {chunk.kind for chunk in engine.store.item_chunks(result["item_id"])}
        assert "body" in kinds
        assert "transcript" not in kinds

    def test_excerpt_is_not_indexed_twice_alongside_the_body(self, engine):
        result = capture_answer(engine, excerpt="纯向量检索最大的失败模式是专有名词。")
        kinds = [chunk.kind for chunk in engine.store.item_chunks(result["item_id"])]
        assert "description" not in kinds

    def test_comments_come_along(self, engine):
        result = capture_answer(
            engine,
            comments=[{"text": "补充一点：RRF 的 k 取 60 是经验值，不是推导出来的。", "likes": 120}],
        )
        kinds = {chunk.kind for chunk in engine.store.item_chunks(result["item_id"])}
        assert "comment" in kinds

    def test_an_unknown_site_still_captures(self, engine):
        result = engine.capture("https://some-blog.example/p/1", title="随手记", text=ANSWER)
        assert result["state"] == "added"
        assert result["source"] == "web"

    def test_a_url_is_required(self, engine):
        with pytest.raises(ValueError):
            engine.capture("  ")

    def test_capture_is_visible_in_the_event_log(self, engine):
        capture_answer(engine)
        assert any(event["kind"] == "captured" for event in engine.store.recent_events(10))


class TestStubsAndHydration:
    def test_a_bodyless_capture_parks_in_the_hydration_queue(self, engine):
        result = engine.capture("https://zhihu.com/p/1", title="待补正文", origin="scan")
        assert result["needs_body"] is True
        assert engine.pending_body_count() == 1

    def test_hydration_fetches_indexes_and_clears_the_queue(self, engine, monkeypatch):
        from chekhovsgun.extract import Readable

        engine.capture("https://zhihu.com/p/1", title="待补正文", origin="scan")

        def fake_fetch(url, **_kwargs):
            return Readable(title="真正的标题", author="某位答主", text=ANSWER)

        monkeypatch.setattr("chekhovsgun.extract.fetch_readable", fake_fetch)
        done = engine.hydrate_pending()

        assert done == {"fetched": 1, "indexed": 1, "failed": 0, "chunks": done["chunks"]}
        assert engine.pending_body_count() == 0
        # Asks the retriever directly: a one-item library says nothing about
        # calibration, and the point here is that the fetched body was indexed.
        hits = engine.retriever.search_items("RRF 融合", min_score=0.0)
        assert hits and any("RRF" in chunk.text for chunk in hits[0].chunks)

    def test_an_unreadable_page_leaves_the_queue_and_is_not_retried(self, engine, monkeypatch):
        from chekhovsgun.extract import Readable

        engine.capture("https://paywalled.example/x", title="登录墙", origin="scan")
        monkeypatch.setattr(
            "chekhovsgun.extract.fetch_readable",
            lambda url, **_k: Readable(note="HTTP 403"),
        )
        first = engine.hydrate_pending()
        assert first["failed"] == 1
        # The item keeps its title but stops consuming the queue, so one dead
        # link cannot starve the rest of a scan on every subsequent run.
        assert engine.pending_body_count() == 0
        assert engine.store.get_item("web:" + engine.store.list_items()[0].source_id) is not None
        assert engine.hydrate_pending()["fetched"] == 0

    def test_a_teaser_does_not_replace_a_synced_description(self, engine):
        long = "这期视频把向量检索从召回到重排完整走了一遍。" * 30
        url = "https://www.bilibili.com/video/BV1xx411c7mD"
        engine.capture(url, title="向量检索实战", excerpt=long, media_kind="video")
        engine.capture(url, title="向量检索实战", excerpt="向量检索从召回到重排", media_kind="video")
        item = engine.store.list_items()[0]
        assert item.description == long

    def test_a_network_failure_keeps_the_page_queued(self, engine, monkeypatch):
        from chekhovsgun.extract import Readable

        engine.capture("https://zhihu.com/p/2", title="断网时收的", origin="scan")
        monkeypatch.setattr(
            "chekhovsgun.extract.fetch_readable",
            lambda url, **_k: Readable(note="timed out", transient=True),
        )
        assert engine.hydrate_pending()["failed"] == 1
        # Offline is not the page's fault: the next run tries again.
        assert engine.pending_body_count() == 1
        monkeypatch.setattr(
            "chekhovsgun.extract.fetch_readable",
            lambda url, **_k: Readable(title="t", text=ANSWER),
        )
        assert engine.hydrate_pending()["indexed"] == 1
        assert engine.pending_body_count() == 0

    def test_a_page_deleted_while_it_downloads_stays_deleted(self, engine, monkeypatch):
        from chekhovsgun.extract import Readable

        stub = engine.capture("https://zhihu.com/p/7", title="下载时被删掉的", origin="scan")

        def fetch_while_the_user_deletes(url, **_kwargs):
            engine.store.delete_item(stub["item_id"])  # from the dashboard, meanwhile
            return Readable(title="t", text=ANSWER)

        monkeypatch.setattr("chekhovsgun.extract.fetch_readable", fetch_while_the_user_deletes)
        done = engine.hydrate_pending()
        assert engine.store.get_item(stub["item_id"]) is None
        assert engine.store.item_chunks(stub["item_id"]) == []
        assert done["indexed"] == 0

    def test_a_full_capture_during_the_download_is_not_overwritten(self, engine, monkeypatch):
        from chekhovsgun.extract import Readable

        stub = engine.capture("https://www.zhihu.com/question/123/answer/456",
                              title="为什么混合检索比纯向量好", origin="scan")
        comment = {"text": "补充一点：RRF 的 k 取 60 是经验值，不是推导出来的。", "likes": 120}

        def fetch_while_the_user_saves(url, **_kwargs):
            # The logged-in page, with comments, lands while the server is
            # still downloading the logged-out view of the same answer.
            capture_answer(engine, comments=[comment])
            return Readable(title="t", text="登录后才能查看完整内容，请先登录。" * 30)

        monkeypatch.setattr("chekhovsgun.extract.fetch_readable", fetch_while_the_user_saves)
        engine.hydrate_pending()
        chunks = engine.store.item_chunks(stub["item_id"])
        text = " ".join(c.text for c in chunks)
        assert "RRF" in text and "登录后" not in text
        assert any(c.kind == "comment" for c in chunks)
        assert engine.store.get_item(stub["item_id"]).transcript_source == "capture"

    def test_a_video_stub_is_never_queued_for_page_hydration(self, engine):
        result = engine.capture("https://www.youtube.com/watch?v=dQw4w9WgXcQ", title="v")
        assert result["media_kind"] == MEDIA_VIDEO
        assert result["needs_body"] is False
        assert engine.pending_body_count() == 0


class TestNeverDowngrade:
    """A thinner capture must not throw away content the library already holds."""

    def test_a_stub_after_a_full_capture_keeps_the_body(self, engine):
        full = capture_answer(engine, excerpt="摘要")
        engine.mark(full["item_id"], status="digested", note="my note")
        before = [c.text for c in engine.store.item_chunks(full["item_id"])]

        stub = engine.capture("https://www.zhihu.com/question/123/answer/456",
                              title="为什么混合检索比纯向量好", origin="scan")
        item = engine.store.get_item(full["item_id"])
        assert stub["state"] == "skipped"
        assert stub["needs_body"] is False
        assert [c.text for c in engine.store.item_chunks(full["item_id"])] == before
        assert item.transcript_source == "capture"
        assert item.folder == "知乎收藏夹/检索"
        assert item.description == "摘要"
        assert (item.status, item.note) == ("digested", "my note")
        assert engine.pending_body_count() == 0

    def test_a_stub_may_still_refresh_the_folder(self, engine):
        full = capture_answer(engine)
        result = engine.capture(
            "https://www.zhihu.com/question/123/answer/456", folder="新收藏夹", origin="scan"
        )
        assert result["state"] == "updated"
        item = engine.store.get_item(full["item_id"])
        assert item.folder == "新收藏夹"
        assert item.title == "为什么混合检索比纯向量好"
        assert any(c.kind == "body" for c in engine.store.item_chunks(full["item_id"]))

    def test_a_page_capture_of_a_synced_video_keeps_transcript_and_comments(self, engine):
        from chekhovsgun.models import Comment, Segment

        video = SavedItem(
            source="youtube", source_id="dQw4w9WgXcQ", title="KV cache explained",
            url="https://www.youtube.com/watch?v=dQw4w9WgXcQ", description="desc", folder="LL",
        )
        engine.pipeline.ingest_one(
            video,
            [Segment("the kv cache stores keys and values for every layer", 10, 20)],
            [Comment("great explanation of paged attention and the kv cache", likes=99)],
            transcript_source="captions",
        )
        before = sorted({c.kind for c in engine.store.item_chunks(video.id)})
        engine.capture(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc",
            title="KV cache explained - YouTube", excerpt="short",
        )
        item = engine.store.get_item(video.id)
        assert sorted({c.kind for c in engine.store.item_chunks(video.id)}) == before
        assert item.transcript_source == "captions"
        assert item.folder == "LL"
        assert item.title == "KV cache explained"
        assert item.description == "desc"
        assert item.url == "https://www.youtube.com/watch?v=dQw4w9WgXcQ"

    def test_a_much_shorter_body_does_not_replace_the_full_one(self, engine):
        full = capture_answer(engine, text=ANSWER * 4)
        result = capture_answer(engine, text=ANSWER.strip().splitlines()[0])
        assert result["state"] == "skipped"
        texts = " ".join(c.text for c in engine.store.item_chunks(full["item_id"]))
        assert "RRF" in texts
        # ...unless the caller insists.
        forced = capture_answer(engine, text=ANSWER.strip().splitlines()[0], force=True)
        assert forced["state"] == "updated"

    def test_a_body_only_recapture_keeps_earlier_comments(self, engine):
        first = capture_answer(
            engine,
            comments=[{"text": "补充一点：RRF 的 k 取 60 是经验值，不是推导出来的。", "likes": 120}],
        )
        capture_answer(engine, text=ANSWER + "\n补充：实测中 MMR 会删掉最该保留的那段。")
        kinds = {c.kind for c in engine.store.item_chunks(first["item_id"])}
        assert "comment" in kinds and "body" in kinds

    def test_scan_batches_report_per_state_counts(self, engine):
        summary = engine.capture_many(
            [
                {"url": "https://zhihu.com/p/1", "title": "一"},
                {"url": "https://zhihu.com/p/2", "title": "二"},
                {"url": "https://zhihu.com/p/1", "title": "一"},  # already seen
                {"url": "", "title": "坏行"},
            ]
        )
        assert summary["added"] == 2
        assert summary["skipped"] == 1
        assert summary["failed"] == 1
        assert summary["needs_body"] == 3


class TestPostDeepLinks:
    def _hit(self, text, url="https://zhihu.com/p/1", kind="body"):
        item = SavedItem(
            source="zhihu", source_id="1", title="T", url=url, media_kind=MEDIA_POST
        )
        return ItemHit(item=item, score=1.0, chunks=[Chunk(item_id=item.id, ordinal=1,
                                                           text=text, kind=kind)])

    def test_a_post_link_carries_a_text_fragment(self):
        link = self._hit("RRF 只看排名不看分数，所以不需要校准两条量纲不同的分数线").deep_link()
        base, _, fragment = link.partition("#")
        assert base == "https://zhihu.com/p/1"
        assert fragment.startswith(":~:text=")
        assert "所以不需要校准两条量纲不同的分数线" in unquote(fragment)

    def test_a_video_link_still_carries_a_timestamp(self):
        item = SavedItem(source="bilibili", source_id="BV1", title="T",
                         url="https://bilibili.com/video/BV1", media_kind=MEDIA_VIDEO)
        hit = ItemHit(item=item, score=1.0, timestamps=[1000.0])
        assert hit.deep_link() == "https://bilibili.com/video/BV1?t=1000"

    def test_a_video_saved_mid_way_gets_one_timestamp_not_two(self):
        item = SavedItem(source="youtube", source_id="abc", title="T",
                         url="https://www.youtube.com/watch?v=abc&t=95s#x", media_kind=MEDIA_VIDEO)
        hit = ItemHit(item=item, score=1.0, timestamps=[1000.0])
        assert hit.deep_link() == "https://www.youtube.com/watch?v=abc&t=1000s#x"

    def test_body_text_is_preferred_over_a_comment_for_the_anchor(self):
        item = SavedItem(source="zhihu", source_id="1", title="T",
                         url="https://zhihu.com/p/1", media_kind=MEDIA_POST)
        hit = ItemHit(
            item=item,
            score=1.0,
            chunks=[
                Chunk(item_id=item.id, ordinal=1, text="一条藏在折叠区里的评论内容", kind="comment"),
                Chunk(item_id=item.id, ordinal=2, text="正文里真正讲清楚这件事的那一段", kind="body"),
            ],
        )
        assert "正文" in unquote(hit.deep_link())

    def test_a_post_with_nothing_to_anchor_to_links_to_itself(self):
        item = SavedItem(source="zhihu", source_id="1", title="T",
                         url="https://zhihu.com/p/1#old", media_kind=MEDIA_POST)
        assert ItemHit(item=item, score=1.0).deep_link() == "https://zhihu.com/p/1"


class TestTextFragment:
    def test_long_passages_anchor_both_ends(self):
        passage = (
            "The real failure mode of pure vector search is exact terminology, "
            "and hybrid search with BM25 fixes precisely the cases where an "
            "embedding blurs a term that had to stay sharp."
        )
        fragment = text_fragment(passage)
        assert fragment.count(",") == 1
        start, end = fragment.removeprefix(":~:text=").split("&text=")[0].split(",")
        assert unquote(start).startswith("The real failure mode")
        assert unquote(end).endswith("stay sharp.")

    def test_a_passage_whose_ends_are_identical_anchors_only_once(self):
        # Degenerate but real: a chunk of repeated boilerplate. Emitting
        # "text=X,X" would ask the browser for a range from X to the *next* X.
        assert text_fragment("alpha " * 40).count(",") == 0

    def test_short_passages_anchor_only_the_start(self):
        assert "," not in text_fragment("a short but sufficient passage")

    def test_syntactic_characters_are_escaped(self):
        # '-', ',' and '&' delimit the parts of a text fragment; leaving one raw
        # would silently change which range the browser highlights.
        fragment = text_fragment("well-known A&B, and more text")
        for char in ("-", "&"):
            assert char not in fragment.removeprefix(":~:text=")

    def test_a_chinese_term_stops_at_punctuation_not_inside_a_word(self):
        # A browser finds a term only when both ends are word boundaries.
        text = "红烧肉要先冷水下锅焯水去腥，再炒糖色，最后小火慢炖一个半小时，汤汁收浓就可以出锅装盘了"
        start, end = text_fragment(text).removeprefix(":~:text=").split("&text=")[0].split(",")
        assert unquote(start).endswith("，")
        assert text.endswith(unquote(end)) and text[: -len(unquote(end))].endswith(("，", "时"))

    def test_whole_sentences_back_up_the_range(self):
        # The browser goes to the first directive it can find on the page.
        text = "先说结论，关键在火候和糖色。 最后小火慢炖一个半小时，汤汁收浓就好。 希望这个回答对你有帮助。"
        spare = [unquote(t) for t in text_fragment(text).split("&text=")[1:]]
        assert any(s and text.count(s) == 1 and s.endswith("汤汁收浓就好。") for s in spare)

    def test_too_short_to_anchor_yields_nothing(self):
        assert text_fragment("hi") == ""
        assert text_fragment("") == ""
