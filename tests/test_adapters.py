import json

from chekhovsgun.adapters import context_from_url, detect_source, identify_url
from chekhovsgun.adapters.bilibili import BilibiliAdapter
from chekhovsgun.adapters.local import LocalFileAdapter
from chekhovsgun.adapters.youtube import (
    YouTubeAdapter,
    parse_iso_duration,
    parse_rfc3339,
)


class TestYouTubeUrls:
    def test_watch_url(self):
        assert YouTubeAdapter.parse_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == "dQw4w9WgXcQ"

    def test_watch_url_with_extra_params(self):
        url = "https://www.youtube.com/watch?list=PL123&v=dQw4w9WgXcQ&t=42s"
        assert YouTubeAdapter.parse_url(url) == "dQw4w9WgXcQ"

    def test_short_url(self):
        assert YouTubeAdapter.parse_url("https://youtu.be/dQw4w9WgXcQ?t=3") == "dQw4w9WgXcQ"

    def test_shorts_and_embed(self):
        assert YouTubeAdapter.parse_url("https://www.youtube.com/shorts/abcdefghijk") == "abcdefghijk"
        assert YouTubeAdapter.parse_url("https://www.youtube.com/embed/abcdefghijk") == "abcdefghijk"

    def test_rejects_other_hosts(self):
        assert YouTubeAdapter.parse_url("https://vimeo.com/12345") == ""
        assert YouTubeAdapter.parse_url("") == ""


class TestBilibiliUrls:
    def test_bvid(self):
        assert BilibiliAdapter.parse_url("https://www.bilibili.com/video/BV1GJ411x7h7") == "BV1GJ411x7h7"

    def test_bvid_with_trailing_path_and_query(self):
        url = "https://www.bilibili.com/video/BV1GJ411x7h7/?spm_id_from=333.1007&p=2"
        assert BilibiliAdapter.parse_url(url) == "BV1GJ411x7h7"

    def test_avid_and_bangumi(self):
        assert BilibiliAdapter.parse_url("https://www.bilibili.com/video/av170001") == "av170001"
        assert BilibiliAdapter.parse_url("https://www.bilibili.com/bangumi/play/ep123") == "ep123"

    def test_rejects_other_hosts(self):
        assert BilibiliAdapter.parse_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ") == ""


def test_detect_source_routes_to_the_right_adapter():
    assert detect_source("https://youtu.be/dQw4w9WgXcQ") == ("youtube", "dQw4w9WgXcQ")
    assert detect_source("https://www.bilibili.com/video/BV1GJ411x7h7") == ("bilibili", "BV1GJ411x7h7")
    assert detect_source("https://example.com") == ("", "")


def test_identify_url_names_post_sites_and_falls_back_for_the_rest():
    assert identify_url("https://youtu.be/dQw4w9WgXcQ") == ("youtube", "dQw4w9WgXcQ", "video")
    source, source_id, kind = identify_url(
        "https://www.zhihu.com/question/123/answer/456?utm_source=wechat"
    )
    assert (source, source_id, kind) == ("zhihu", "123-456", "post")
    # An unknown site is still identifiable — that is what lets relate answer
    # about a page no adapter has ever heard of.
    source, source_id, kind = identify_url("https://example.com/blog/hello")
    assert source == "web" and kind == "post" and len(source_id) == 16


def test_context_from_url():
    context = context_from_url("https://youtu.be/dQw4w9WgXcQ")
    assert context is not None and context.source == "youtube"
    # Any real URL now yields a context; only an unusable string yields None.
    assert context_from_url("https://example.com") is not None
    assert context_from_url("") is None


def test_parse_iso_duration():
    assert parse_iso_duration("PT1H2M3S") == 3723
    assert parse_iso_duration("PT45S") == 45
    assert parse_iso_duration("PT2M") == 120
    assert parse_iso_duration("P1DT1H") == 90000
    assert parse_iso_duration("") == 0
    assert parse_iso_duration("garbage") == 0


def test_parse_rfc3339():
    assert parse_rfc3339("2024-01-01T00:00:00Z") == 1704067200.0
    assert parse_rfc3339("nonsense") == 0.0


class TestBilibiliSubtitleSelection:
    def test_prefers_human_chinese_over_ai(self):
        tracks = [
            {"lan": "ai-zh", "ai_status": 2, "subtitle_url": "//ai"},
            {"lan": "zh-CN", "ai_status": 0, "subtitle_url": "//cc"},
        ]
        assert BilibiliAdapter._pick_track(tracks)["subtitle_url"] == "//cc"

    def test_falls_back_to_ai_when_that_is_all_there_is(self):
        tracks = [{"lan": "ai-en", "ai_status": 2, "subtitle_url": "//ai"}]
        assert BilibiliAdapter._pick_track(tracks)["subtitle_url"] == "//ai"

    def test_parses_a_subtitle_body(self):
        segments = BilibiliAdapter._parse_body(
            {"body": [{"from": 1.5, "to": 4.0, "content": "你好"}, {"content": "   "}]}
        )
        assert len(segments) == 1
        assert segments[0].text == "你好" and segments[0].start == 1.5


class TestYouTubeCaptions:
    def test_parses_json3_events(self):
        segments = YouTubeAdapter._parse_json3(
            {
                "events": [
                    {"tStartMs": 1000, "dDurationMs": 2000, "segs": [{"utf8": "hello "}, {"utf8": "world"}]},
                    {"tStartMs": 4000, "segs": [{"utf8": "\n"}]},
                    {"tStartMs": 5000},
                ]
            }
        )
        assert len(segments) == 1
        assert segments[0].text == "hello world"
        assert segments[0].start == 1.0 and segments[0].end == 3.0


class TestLocalAdapter:
    def test_imports_json_and_detects_the_real_source(self, config, tmp_path):
        path = tmp_path / "saves.json"
        path.write_text(
            json.dumps(
                [{"url": "https://youtu.be/dQw4w9WgXcQ", "title": "T", "channel": "C",
                  "transcript": [{"start": 0, "duration": 2, "text": "hi there"}]}]
            ),
            encoding="utf-8",
        )
        items = list(LocalFileAdapter(config, path).list_saved())
        assert len(items) == 1
        assert items[0].source == "youtube" and items[0].source_id == "dQw4w9WgXcQ"
        assert items[0].author == "C"
        assert [s.text for s in LocalFileAdapter(config, path).fetch_content(items[0])] == ["hi there"]

    def test_imports_a_plain_url_list(self, config, tmp_path):
        path = tmp_path / "urls.txt"
        path.write_text(
            "# comment\nhttps://www.bilibili.com/video/BV1GJ411x7h7\n\n", encoding="utf-8"
        )
        items = list(LocalFileAdapter(config, path).list_saved())
        assert len(items) == 1 and items[0].source == "bilibili"


class TestLocalImportIdentity:
    def test_rows_without_url_or_id_do_not_collide_across_files(self, engine, tmp_path):
        a, b = tmp_path / "a.json", tmp_path / "b.json"
        a.write_text(json.dumps([{"title": "Redis persistence deep dive"}]), encoding="utf-8")
        b.write_text(json.dumps([{"title": "Sourdough starter guide"}]), encoding="utf-8")
        engine.ingest(LocalFileAdapter(engine.config, a))
        first = engine.store.list_items()[0]
        engine.mark(first.id, status="digested", note="finished the redis one")
        engine.ingest(LocalFileAdapter(engine.config, b))
        assert engine.store.item_count() == 2
        kept = engine.store.get_item(first.id)
        assert kept.title == "Redis persistence deep dive" and kept.note == "finished the redis one"

    def test_the_fallback_id_is_stable_across_reimports(self, config, tmp_path):
        path = tmp_path / "list.json"
        path.write_text(json.dumps([{"title": "x"}, {"title": "y"}]), encoding="utf-8")
        first = [i.id for i in LocalFileAdapter(config, path).list_saved()]
        path.write_text(json.dumps([{"title": "new"}, {"title": "x"}, {"title": "y"}]),
                        encoding="utf-8")
        second = [i.id for i in LocalFileAdapter(config, path).list_saved()]
        assert set(first) <= set(second)

    def test_rows_that_share_a_title_stay_apart(self, config, tmp_path):
        path = tmp_path / "notes.json"
        rows = [
            {"title": "Weekly notes", "transcript": "Raft elects a leader."},
            {"title": "Weekly notes", "transcript": "Paxos needs a quorum."},
            {"transcript": "only a body here"},
            {"transcript": "and another body"},
        ]
        path.write_text(json.dumps(rows), encoding="utf-8")
        ids = [i.id for i in LocalFileAdapter(config, path).list_saved()]
        assert len(set(ids)) == 4

    def test_csv_tags_are_split_on_commas(self, config, tmp_path):
        path = tmp_path / "c.csv"
        path.write_text('title,url,tags\nX,https://example.com/x,"python, ml"\n', encoding="utf-8")
        assert next(iter(LocalFileAdapter(config, path).list_saved())).tags == ["python", "ml"]


class TestBilibiliListing:
    def _adapter(self, config, medias):
        from chekhovsgun.adapters.base import AdapterError

        config.bilibili.sessdata = "dummy"
        adapter = BilibiliAdapter(config)
        adapter._target_folders = lambda: [
            {"id": "1", "title": "bad"}, {"id": "2", "title": "good"},
        ]

        def fake_get(path, params=None, *, sign=False):
            if (params or {}).get("media_id") == "1":
                raise AdapterError("code -403")
            return {"medias": medias, "has_more": False}

        adapter._get = fake_get
        return adapter

    def test_one_broken_folder_does_not_end_the_listing(self, config):
        adapter = self._adapter(config, [{"bvid": "BV1xx411c7mD", "title": "ok"}])
        try:
            assert [item.source_id for item in adapter.list_saved()] == ["BV1xx411c7mD"]
        finally:
            adapter.close()

    def test_a_412_or_an_html_page_skips_only_that_folder(self, config):
        from chekhovsgun.http import HttpError

        config.bilibili.sessdata = "dummy"
        adapter = BilibiliAdapter(config)
        adapter._target_folders = lambda: [
            {"id": "1", "title": "风控"}, {"id": "2", "title": "验证页"},
            {"id": "toview", "title": "稍后再看"},
        ]
        adapter._signer.sign = lambda params: params

        def get_json(url, params=None):
            media_id = (params or {}).get("media_id")
            if media_id == "1":  # risk control as a status code, not a JSON error
                raise HttpError(f"412 from {url}: ", 412)
            if media_id == "2":  # a captcha page where JSON was expected
                return json.loads("<!DOCTYPE html><html>验证</html>")
            return {"code": 0, "data": {"list": [{"bvid": "BV1xx411c7mD", "title": "ok"}]}}

        adapter._client.get_json = get_json
        try:
            assert [item.source_id for item in adapter.list_saved()] == ["BV1xx411c7mD"]
        finally:
            adapter.close()

    def test_invalid_favourites_are_skipped(self, config):
        adapter = self._adapter(config, [
            {"bvid": "BV1aa", "title": "已失效视频", "attr": 9},
            {"bvid": "BV1bb", "title": "something", "attr": 1},
            {"bvid": "BV1cc", "title": "fine", "attr": 0},
        ])
        try:
            assert [item.source_id for item in adapter.list_saved()] == ["BV1cc"]
        finally:
            adapter.close()


class TestBilibiliSubtitleSecurity:
    def test_subtitle_fetch_omits_cookies_and_enforces_host_whitelist(self, config, monkeypatch):
        import pytest

        from chekhovsgun.adapters.base import AdapterError
        from chekhovsgun.models import SavedItem

        config.bilibili.sessdata = "secret-sessdata"
        config.bilibili.bili_jct = "secret-jct"
        adapter = BilibiliAdapter(config)
        item = SavedItem(
            source="bilibili",
            source_id="BV1xx411c7mD",
            title="t",
            url="https://www.bilibili.com/video/BV1xx411c7mD",
            extra={"aid": 1, "cid": 2},
        )
        try:
            assert "Cookie" not in adapter._cdn_client._client.headers
            assert "SESSDATA=" in adapter._client._client.headers.get("Cookie", "")

            cdn_urls = []
            monkeypatch.setattr(
                adapter,
                "_get",
                lambda path, params=None, *, sign=False: {
                    "subtitle": {"subtitles": [{"lan": "zh-CN", "subtitle_url": "//aisubtitle.hdslb.com/bfs/sub.json"}]}
                },
            )
            monkeypatch.setattr(
                adapter._cdn_client,
                "get_json",
                lambda url: cdn_urls.append(url) or {"body": [{"from": 0, "to": 2, "content": "字幕"}]},
            )
            monkeypatch.setattr(
                adapter._client,
                "get_json",
                lambda *a, **k: pytest.fail("authenticated client must not fetch subtitle CDN"),
            )
            segments = list(adapter.fetch_content(item))
            assert [s.text for s in segments] == ["字幕"]
            assert cdn_urls == ["https://aisubtitle.hdslb.com/bfs/sub.json"]

            # Reject non-bilibili/hdslb hosts and plain http:// URLs.
            for bad_url in ("https://evil.example/sub.json", "http://aisubtitle.hdslb.com/sub.json"):
                monkeypatch.setattr(
                    adapter,
                    "_get",
                    lambda path, params=None, *, sign=False, u=bad_url: {
                        "subtitle": {"subtitles": [{"lan": "zh-CN", "subtitle_url": u}]}
                    },
                )
                with pytest.raises(AdapterError):
                    list(adapter.fetch_content(item))
        finally:
            adapter.close()


class TestYouTubePlayerResilience:
    def test_rejects_missing_assignment_and_empty_or_invalid_caption_body(self, config, monkeypatch):
        import pytest

        from chekhovsgun.adapters.base import AdapterError

        adapter = YouTubeAdapter(config)

        class Resp:
            def __init__(self, status_code=200, text=""):
                self.status_code = status_code
                self.text = text

            def json(self):
                return json.loads(self.text)

        try:
            # Plain mention of ytInitialPlayerResponse without `= {` must fail cleanly.
            monkeypatch.setattr(
                adapter._web,
                "get",
                lambda url: Resp(200, "<html>ytInitialPlayerResponse mentioned here; var x = {};</html>"),
            )
            with pytest.raises(AdapterError, match="no player response"):
                adapter._transcript_via_player("dQw4w9WgXcQ")

            watch_html = (
                '<script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":'
                '{"captionTracks":[{"languageCode":"en","baseUrl":"https://www.youtube.com/api/timedtext?v=1"}]}}};</script>'
            )
            for bad_body in ("", "   ", "not-json"):
                monkeypatch.setattr(
                    adapter._web,
                    "get",
                    lambda url, body=bad_body: Resp(200, watch_html if "watch" in url else body),
                )
                with pytest.raises(AdapterError):
                    adapter._transcript_via_player("dQw4w9WgXcQ")
        finally:
            adapter.close()
