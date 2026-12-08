from __future__ import annotations

import pytest

from chekhovsgun.sites import canonical_url, identify, label_for, platform_of, url_digest


class TestCanonicalUrl:
    def test_strips_tracking_parameters_but_keeps_real_ones(self):
        url = (
            "https://www.zhihu.com/question/123/answer/456"
            "?utm_source=wechat&spm_id_from=333.999&sort=created&from=search"
        )
        assert canonical_url(url) == "https://zhihu.com/question/123/answer/456?sort=created"

    def test_drops_the_fragment(self):
        # Our own deep links append a text fragment. If canonicalisation kept
        # it, following one and re-saving the page would create a second item.
        assert (
            canonical_url("https://example.com/post#:~:text=hello%20there")
            == "https://example.com/post"
        )

    def test_normalises_scheme_host_case_and_trailing_slash(self):
        assert canonical_url("HTTP://WWW.Example.COM/Path/") == "https://example.com/Path"

    def test_bare_host_gets_a_scheme(self):
        assert canonical_url("example.com/x") == "https://example.com/x"

    def test_keeps_a_non_default_port(self):
        assert canonical_url("http://localhost:8700/a") == "https://localhost:8700/a"

    def test_empty_stays_empty(self):
        assert canonical_url("") == ""
        assert canonical_url("   ") == ""

    @pytest.mark.parametrize(
        "a, b",
        [
            (
                "https://www.bilibili.com/video/BV1xx?spm_id_from=333.1007&vd_source=abc",
                "https://bilibili.com/video/BV1xx/",
            ),
            (
                "https://xiaohongshu.com/explore/abc123?xhsshare=CopyLink&appuid=9",
                "https://www.xiaohongshu.com/explore/abc123",
            ),
        ],
    )
    def test_share_links_and_clean_links_agree(self, a, b):
        assert canonical_url(a) == canonical_url(b)
        assert url_digest(a) == url_digest(b)


class TestIdentify:
    def test_zhihu_answer_gets_a_readable_id(self):
        assert identify("https://www.zhihu.com/question/123/answer/456") == (
            "zhihu", "123-456", "post",
        )

    def test_zhihu_column_post(self):
        assert identify("https://zhuanlan.zhihu.com/p/987654")[:2] == ("zhihu", "987654")

    def test_rednote_is_xiaohongshu(self):
        # Outside mainland China xiaohongshu.com redirects to rednote.com; a
        # note saved on either domain must be one item, not two.
        assert identify("https://www.rednote.com/discovery/item/65a1b2c3d4e5f6?xsec_token=a") == (
            identify("https://www.xiaohongshu.com/explore/65a1b2c3d4e5f6")
        ) == ("xiaohongshu", "65a1b2c3d4e5f6", "post")

    def test_xiaohongshu_note_opened_from_a_profile(self):
        # The 收藏 tab links each note as /user/profile/<user>/<note>; it is
        # the same note as /explore/<note>, while the profile itself is not one.
        assert identify("https://www.xiaohongshu.com/user/profile/5f0a1b2c3d/65a1b2c3d4e5f6")[:2] == (
            "xiaohongshu", "65a1b2c3d4e5f6",
        )
        assert identify("https://www.xiaohongshu.com/user/profile/5f0a1b2c3d")[1] != "5f0a1b2c3d"

    def test_subdomains_resolve_to_the_parent_site(self):
        # m.zhihu.com is the same site; a phone share link must not create a
        # second copy of an answer already saved from the desktop.
        assert identify("https://m.zhihu.com/question/1/answer/2")[0] == "zhihu"

    def test_short_video_sites_name_the_video_wherever_it_plays(self):
        video = ("douyin", "7702414014789242153", "video")
        assert identify("https://www.douyin.com/video/7702414014789242153") == video
        assert identify("https://www.douyin.com/jingxuan?modal_id=7702414014789242153") == video
        assert identify("https://www.douyin.com/article/7696750977537772260")[1] == "7696750977537772260"
        assert identify("https://www.tiktok.com/@kodekloud/video/7548816985082121477?is_from_webapp=1") == (
            "tiktok", "7548816985082121477", "video",
        )

    def test_github_repository_and_threads_ignore_case_and_subtabs(self):
        assert identify("https://github.com/SimonW/LLM")[1] == "simonw/llm"
        assert identify("https://github.com/simonw/llm/pull/1998/files")[1] == "simonw/llm/pull/1998"
        assert identify("https://github.com/simonw/llm/issues/1#issuecomment-1")[1] == "simonw/llm/issues/1"
        # GitHub's own pages and a file inside a repository keep the hashed address.
        assert len(identify("https://github.com/topics/llm")[1]) == 16
        assert len(identify("https://github.com/simonw/llm/blob/main/README.md")[1]) == 16

    def test_known_site_without_an_id_pattern_still_names_the_site(self):
        source, source_id, kind = identify("https://mp.weixin.qq.com/s/AbCdEf")
        assert source == "wechat" and kind == "post" and len(source_id) == 16

    def test_unknown_site_falls_back_to_a_hashed_web_id(self):
        source, source_id, kind = identify("https://some-blog.example/2024/post")
        assert source == "web" and kind == "post" and len(source_id) == 16

    def test_the_same_page_always_identifies_identically(self):
        first = identify("https://example.com/a?utm_source=x")
        second = identify("https://www.example.com/a/")
        assert first == second

    def test_empty_url_identifies_as_nothing(self):
        assert identify("")[0] == ""


def test_label_for_names_known_sites_and_shrugs_at_the_rest():
    assert label_for("zhihu") == "知乎"
    assert label_for("web") == "网页 / Web"
    assert label_for("bilibili") == "bilibili"


@pytest.mark.parametrize("url", [
    "https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD/?trackid=web_pegasus_0",
    "https://www.bilibili.com/zh-Hant/video/BV1xx411c7mD",
    "https://www.bilibili.com/zh-Hans/list/watchlater?oid=113&bvid=BV1xx411c7mD",
])
def test_bilibili_overseas_locale_prefix_is_the_same_video(url):
    """Visitors outside mainland China get /zh-Hans/ or /zh-Hant/ in front of the path."""
    from chekhovsgun.adapters import identify_url

    assert identify_url(url) == ("bilibili", "BV1xx411c7mD", "video")


class TestPlatformOf:
    def test_keeps_a_named_source(self):
        assert platform_of("zhihu", "https://example.com/x") == "zhihu"

    @pytest.mark.parametrize(("url", "platform"), [
        ("https://github.com/simonw/llm", "github"),
        ("https://www.douyin.com/video/7702414014789242153", "douyin"),
        ("https://www.bilibili.com/opus/123", "bilibili"),
        ("https://b23.tv/AbC123", "bilibili"),
        ("https://youtu.be/Xpzbywj7HbQ", "youtube"),
        ("https://some-blog.example/p/1", "web"),
        ("not a url", "web"),
    ])
    def test_reads_a_web_saves_platform_off_its_address(self, url, platform):
        assert platform_of("web", url) == platform

    def test_nothing_known_means_no_platform(self):
        assert platform_of("", "") == ""
