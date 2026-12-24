#!/usr/bin/env python
"""Regenerate the parity fixtures the JavaScript engine is tested against.

``extension/core/`` is a port of the Python retrieval code. The port is held to
the original by replaying these fixtures, which are produced by calling the real
Python functions — so a change on either side that drifts shows up as a failing
JavaScript test rather than as quietly worse retrieval.

What is pinned here is everything that must agree *exactly*:

* tokenizer output, because dense and lexical retrieval both consume it;
* chunk boundaries and chunk ids, because an id mismatch duplicates every chunk;
* URL identity, because an item id is ``source:source_id`` and a disagreement
  shows the same save twice once both engines are running;
* the coverage/confidence arithmetic, which decides whether the card fires.

Ranking itself is deliberately *not* pinned. The two engines use different hash
functions and therefore different vector spaces; they are compared at the result
level, not the vector level, so their scores are not expected to match.

Usage:  python scripts/gen_fixtures.py
"""

from __future__ import annotations

import json
import sys
from dataclasses import asdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

OUT = ROOT / "extension" / "test"

from chekhovsgun.adapters import identify_url
from chekhovsgun.config import RetrievalConfig
from chekhovsgun.models import (
    Comment,
    Context,
    SavedItem,
    Segment,
    make_chunk_id,
    text_fragment,
    with_timestamp,
)
from chekhovsgun.rag.chunker import chunk_comments, chunk_item, chunk_segments, chunk_text
from chekhovsgun.rag.retriever import (
    _coverage,
    _partition_by_script,
    confidence_neural,
    confidence_of,
)
from chekhovsgun.rag.text import normalize, script_of, sentences, snippet, tokenize
from chekhovsgun.sites import canonical_url, platform_of, url_digest, without_tracking


def write(name: str, payload) -> None:
    path = OUT / name
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n"
    )
    print(f"  {name}")


def text_fixtures() -> None:
    cases = [
        "How Vector Databases Actually Work",
        "红烧肉的做法，这个视频讲解得很详细",
        "self-attention is all you need",
        "B-Tree vs LSM-Tree 的区别",
        "Redis 持久化原理详解",
        "KV cache 是什么？为什么能加速 LLM 推理",
        "  Ｆｕｌｌ－ＷｉｄＴＨ  ＴｅＸＴ ",
        "chunking and hybrid search explained",
        "我们来聊聊 RAG 的检索质量问题",
        "GPT-4o mini 1.5x faster",
        "",
        "a the of and",
        "这个那个还是就是",
        "猫咪第一次剪指甲，每个步骤都拍了两遍",
        "エンベディング と 検索",
        "한국어 텍스트",
        # Where JavaScript and Python disagree unless the port says otherwise:
        # U+FEFF is whitespace to JS only, U+001C-U+001F and U+0085 to Python
        # only; the dotless ı is a latin letter to Python's IGNORECASE; astral
        # CJK and emoji are one character in Python and two UTF-16 units in JS.
        "带\ufeffBOM\ufeff的文字 and text",
        "控制\x1c字符\x85分隔 words\x1fhere",
        "kırmızı ısı İstanbul",
        "𠮷野家 𨋢 astral 汉字",
        "🎉" * 150 + "中文内容" * 30,
        "🎉" * 200 + "English words only here and there",
    ]
    sentence_cases = [
        "第一句。第二句！第三句？",
        "One. Two. Three.",
        "a\nb\nc",
        "混合 sentence. 中文句子。",
        "One.\x85Two.\ufeffThree.",
        "第一句。\ufeff第二句！\x1c第三句",
    ]
    snippet_cases = [
        ("🎉" * 100 + "向量检索的原理在这里" + "🔥" * 100, "向量检索"),
        ("开头" * 50 + " vector search " + "结尾" * 80, "vector search"),
        ("🎉" * 300, "没有命中"),
        ("short text", "anything"),
    ]
    write(
        "fixtures-text.json",
        {
            "tokenize": [
                {
                    "text": c,
                    "normalize": normalize(c),
                    "tokens": tokenize(c),
                    "tokens_keep": tokenize(c, drop_stopwords=False),
                    "script": script_of(c),
                }
                for c in cases
            ],
            "sentences": [{"text": s, "sentences": sentences(s)} for s in sentence_cases],
            "snippets": [
                {"text": t, "query": q, "snippet": snippet(t, q)} for t, q in snippet_cases
            ],
            "queries": [
                {
                    "context": {
                        "title": c.title,
                        "author": c.author,
                        "tags": c.tags,
                        "description": c.description,
                    },
                    "query": c.as_query(),
                }
                for c in (
                    Context(title="标题", author="作者", tags=["a", "b"], description="🎉" * 700),
                    Context(title="\ufeff标题\ufeff", description="  desc\x85"),
                    Context(description="x" * 599 + "🔥" + "tail"),
                )
            ],
        },
    )


def config_fixtures() -> None:
    # Thresholds and weights must be the same numbers in both engines, or the
    # two fire at different scores with every other parity check green.
    write("fixtures-config.json", asdict(RetrievalConfig()))


def id_fixtures() -> None:
    cases = [
        ("youtube:abc", 0, "hello world"),
        ("zhihu:123", 7, "红烧肉的做法"),
        ("x:1", 0, ""),
        ("bilibili:BV1xx", 42, "a" * 500),
    ]
    write(
        "fixtures-ids.json",
        [
            {"item": i, "ordinal": o, "text": t, "id": make_chunk_id(i, o, t)}
            for i, o, t in cases
        ],
    )


def chunker_fixtures() -> None:
    segs = [
        Segment(
            text=f"sentence number {i} about vector search and embeddings.",
            start=i * 3.0,
            end=i * 3.0 + 3.0,
        )
        for i in range(30)
    ]
    slow = [Segment(text="uh", start=i * 20.0, end=i * 20.0 + 20.0) for i in range(12)]
    prose = "第一句话讲的是向量检索。第二句话讲的是倒排索引。Third sentence is in English. " * 6

    post = SavedItem(
        source="zhihu",
        source_id="42",
        title="怎么做红烧肉",
        url="https://zhihu.com/42",
        author="张三",
        description="这是一个摘要 excerpt",
        tags=["烹饪", "家常菜"],
        folder="收藏夹",
        media_kind="post",
    )
    body = [
        Segment(text=f"第{i}段正文，讲的是火候和糖色的控制方法。", start=0, end=0)
        for i in range(8)
    ]
    comments = [
        Comment(text="很有用的分享", likes=10, replies=["同感，我也试过了"]),
        Comment(text="短", likes=1),
    ]
    video = SavedItem(
        source="youtube",
        source_id="abc",
        title="How Vector DBs Work",
        url="https://y/abc",
        author="Deep Dive",
        description="A talk about ANN indexes and recall.",
        tags=[],
    )

    def dump(chunks):
        return [
            {
                "text": c.text,
                "start": c.start,
                "end": c.end,
                "kind": c.kind,
                "ordinal": c.ordinal,
                "id": c.id,
            }
            for c in chunks
        ]

    # Paragraphs longer than chunk_chars: split on sentences, hard-cut a
    # sentence that is itself too long. The emoji case pins code-point (not
    # UTF-16) counting, which is where a JS port drifts first.
    long_segments = [
        Segment(text="这是一段没有换行的很长的知乎回答，" * 60, start=0.0, end=10.0),
        Segment(text="第一句话讲的是向量检索。Second sentence is English. " * 25,
                start=10.0, end=20.0),
        Segment(text="🎉表情 and text " * 80, start=20.0, end=30.0),
        Segment(text="a short closing line after the long ones", start=30.0, end=31.0),
    ]
    long_text = "description without any punctuation at all " * 30
    # Emoji are one code point but two UTF-16 units: a five-emoji passage is
    # too short to keep in Python and must be in JS too, and a long comment
    # is cut at the same character in both.
    emoji_segments = [
        Segment(text="🎉🎉🎉🎉🎉", start=0.0, end=1.0),
        Segment(text="a normal passage that is long enough to keep", start=200.0, end=201.0),
    ]
    emoji_comments = [Comment(text="👍👍👍👍👍"), Comment(text="🎉好" * 400)]

    # A long emoji description (cut at 4000 code points, not UTF-16 units) and
    # whitespace that only one of the two languages calls whitespace.
    emoji_video = SavedItem(
        source="youtube",
        source_id="emoji",
        title="🎉 party",
        url="https://y/emoji",
        description="🎉表情包大全，" * 700,
    )
    odd_space = "公众号正文\ufeff第二段。控制\x1c字符\x85换行。" * 30

    write(
        "fixtures-chunker.json",
        {
            "segments": dump(chunk_segments("t:1", segs)),
            "segments_slow": dump(chunk_segments("t:2", slow)),
            "text": dump(chunk_text("t:3", prose)),
            "segments_long": {
                "input": [
                    {"text": s.text, "start": s.start, "end": s.end} for s in long_segments
                ],
                "chunks": dump(chunk_segments("t:4", long_segments)),
            },
            "text_long": {"input": long_text, "chunks": dump(chunk_text("t:5", long_text))},
            "emoji": {
                "segments": [
                    {"text": s.text, "start": s.start, "end": s.end} for s in emoji_segments
                ],
                "chunks": dump(chunk_segments("t:6", emoji_segments)),
                "comments": [c.text for c in emoji_comments],
                "comment_chunks": dump(chunk_comments("t:7", emoji_comments)),
            },
            "item": dump(chunk_item(post, body, None, comments)),
            "item_video": dump(chunk_item(video, segs[:6])),
            "item_emoji": {
                "description": emoji_video.description,
                "chunks": dump(chunk_item(emoji_video)),
            },
            "text_odd_space": {"input": odd_space, "chunks": dump(chunk_text("t:8", odd_space))},
        },
    )


def score_fixtures() -> None:
    confidence = [
        {
            "dense": d,
            "coverage": c,
            "confidence": confidence_of(d, c),
            "neural": confidence_neural(d, c, 0.1),
            "typed": confidence_neural(d, c, 0.3),
        }
        for d in (0.0, 0.1, 0.35, 0.5, 0.75, 0.9, 1.0)
        for c in (0.0, 0.2, 0.4, 0.6, 0.85, 1.0)
    ]
    scenarios = [
        ({"vector": 2.1, "search": 1.4, "embedding": 2.8},
         "a talk about vector search and embedding models"),
        ({"vector": 2.1, "search": 1.4, "embedding": 2.8},
         "completely unrelated text about cooking"),
        ({"做法": 1.2, "红烧": 3.0}, "红烧肉的做法要先焯水"),
        ({"做法": 1.2, "红烧": 3.0}, "redis persistence and durability"),
        ({"react": 3.2}, "making my react app faster with memoization"),
    ]
    coverage = [
        {
            "weights": weights,
            "text": text,
            "coverage": _coverage(
                _partition_by_script(weights), text, frozenset(tokenize(text))
            ),
        }
        for weights, text in scenarios
    ]
    write("fixtures-score.json", {"confidence": confidence, "coverage": coverage})


def site_fixtures() -> None:
    urls = [
        "https://www.zhihu.com/question/12345/answer/67890?utm_source=weixin&spm=abc",
        "https://zhuanlan.zhihu.com/p/998877/",
        "https://www.bilibili.com/video/BV1xx411c7mD?spm_id_from=333.999&vd_source=deadbeef",
        "https://www.bilibili.com/video/BV1xx411c7mD/?p=2&vd_source=deadbeef&t=95#reply123",
        "https://example.com/a?UTM_Source=x&q=%E4%B8%AD+%E6%96%87&spm%5Fid=1&utm_%FF=2&keep=",
        "https://example.com/app#/route?utm_source=x",
        "https://www.youtube.com/watch?v=Xpzbywj7HbQ&t=1000s&feature=share",
        "https://youtu.be/Xpzbywj7HbQ",
        "https://www.xiaohongshu.com/explore/65a1b2c3d4e5f6?xhsshare=CopyLink&shareRedId=xyz",
        "https://www.rednote.com/discovery/item/65a1b2c3d4e5f6?xsec_token=abc",
        "https://www.xiaohongshu.com/user/profile/5f0a1b2c3d/65a1b2c3d4e5f6?xsec_token=abc",
        "https://www.xiaohongshu.com/user/profile/5f0a1b2c3d?tab=fav",
        "https://mp.weixin.qq.com/s/AbCdEfGh?scene=23",
        "https://mp.weixin.qq.com/s?__biz=MzA1&mid=2247&idx=1&sn=abc123&chksm=8a1b&scene=21#wechat_redirect",
        "https://mp.weixin.qq.com/s?sn=abc123&idx=1&mid=2247&__biz=MzA1&chksm=ffff&sessionid=9&key=k&pass_ticket=t",
        "https://www.bilibili.com/list/watchlater?oid=113&bvid=BV1xx411c7mD",
        "https://www.bilibili.com/list/ml1234567?oid=1&bvid=BV1xx411c7mD&spm_id_from=x",
        "https://www.bilibili.com/medialist/play/ml1234567?bvid=BV1xx411c7mD",
        "https://www.bilibili.com/zh-Hans/video/BV1xx411c7mD/?trackid=web_pegasus_0",
        "https://www.bilibili.com/zh-Hant/list/watchlater?oid=113&bvid=BV1xx411c7mD",
        "https://juejin.cn/post/7123456789",
        "https://blog.csdn.net/user/article/details/123456",
        "https://www.reddit.com/r/rust/comments/abc123/some_title/",
        "https://x.com/someone/status/1234567890",
        "https://stackoverflow.com/questions/4567/how-do-i",
        "https://superuser.com/questions/123456/how-to-fix-windows-path",
        "https://serverfault.com/questions/654321/nginx-reverse-proxy-timeout",
        "https://math.stackexchange.com/questions/4567/why-is-it-so",
        "https://medium.com/@a/some-title-0123456789ab",
        "https://example.com/some/random/page?a=1&utm_medium=x",
        "https://m.weibo.cn/detail/4899887766",
        "https://www.jianshu.com/p/abc123def",
        "https://www.douyin.com/video/7702414014789242153",
        "https://www.douyin.com/jingxuan?modal_id=7702414014789242153",
        "https://www.douyin.com/search/LangChain?modal_id=7702414014789242153&type=video",
        "https://www.douyin.com/note/7713887938862602344?previous_page=web_code_link",
        "https://www.douyin.com/article/7696750977537772260",
        "https://www.iesdouyin.com/share/video/7702414014789242153/?region=CN&mid=1",
        "https://www.douyin.com/jingxuan?modal_id=abc",
        "https://v.douyin.com/iRNBho5m/",
        "https://www.tiktok.com/@kodekloud/video/7548816985082121477?is_from_webapp=1&sender_device=pc",
        "https://www.tiktok.com/@some.one/photo/7548816985082121478",
        "https://www.tiktok.com/@kodekloud",
        "https://vm.tiktok.com/ZMabc123/",
        "https://github.com/SimonW/LLM",
        "https://github.com/simonw/llm/",
        "https://github.com/simonw/llm/issues/1#issuecomment-1",
        "https://github.com/simonw/llm/pull/1998/files",
        "https://github.com/simonw/llm/discussions/7",
        "https://github.com/simonw/llm/tree/main",
        "https://github.com/simonw/llm/blob/main/README.md",
        "https://github.com/topics/llm",
        "https://github.com/settings/profile",
        "https://github.com/JaspinXu?tab=stars",
        "https://github.com/my.org/web-3_0.js",
        "https://news.ycombinator.com/item?id=123",
        # A hash-routed app: the route is the page, an anchor is not.
        "https://notes.example.com/#/note/42",
        "https://notes.example.com/#/笔记/4 2",
        "https://app.example.com/#!/inbox?x=1:~:text=foo",
        "https://example.com/post#comment-42",
        "https://example.com/#/",
        "https://b23.tv/AbC123",
        "https://WWW.GitHub.com/a/b",
        "",
    ]
    rows = []
    for url in urls:
        source, source_id, media_kind = identify_url(url)
        rows.append(
            {
                "url": url,
                "canonical": canonical_url(url),
                "stored": without_tracking(url),
                "source": source,
                "source_id": source_id,
                "media_kind": media_kind,
                "digest": url_digest(url),
                # A save filed under `web` (before its site had a name) still
                # belongs to the platform its address names.
                "platform": platform_of("web", url),
            }
        )
    write("fixtures-sites.json", rows)


def deeplink_fixtures() -> None:
    cases = [
        "short",
        "a genuinely long passage of body text that should highlight from start to end here",
        "带连字符-的中文句子应该也能正确转义处理",
        "exactly forty eight characters long text here ok",
        "a,b&c-d with syntax characters",
        "混合 mixed 中英文 passage with enough length to trigger the two-ended form of the fragment",
        # An emoji right where the 48-character cut lands, at the start and at
        # the end: a UTF-16 cut leaves half of it, which encodeURIComponent
        # refuses.
        "这" * 47 + "🔥" + "是一段测试文字" * 10,
        "开头的一些文字内容" * 8 + "🔥" + "尾" * 47,
        "带\ufeff特殊\x85空白的文字，长度足够生成片段",
        # A short lead-in or closing paragraph must not pull the join into a term.
        "Intro. This second paragraph is a fairly long sentence here.",
        "短标题。 这是第二段比较长的中文内容，没有空格可以回退的内容很多很多。",
        # Terms end at punctuation, sentences back up the range, and a closing
        # quote belongs to its sentence.
        "三、火候怎么控制 先用大火烧开，再转小火慢炖一个小时。 他说：“千万别着急。” “那要等到什么时候？”",
        "官网在这里 https://www.example.com/very/long/path 报名时间是每年的九月到十月，记得提前准备材料。",
        "한국어는 단어 사이에 띄어쓰기를 합니다. 그래서 문장 가운데의 공백은 문단의 경계가 아닙니다.",
        "It’s version 3.5, released on 2024-05-01; see the notes (in full) for what changed since then.",
        "\\documentclass[border=5pt]{standalone} \\usepackage{tikz} \\begin{document}",
        "这一段讲的是怎样把一锅红烧肉炖到软糯，关键在火候。 " * 3 + "每一步都要有耐心，急不得，也省不得。 " * 40,
    ]
    # Video links: a stored URL may already carry a start time (saved
    # mid-video), a fragment, or other parameters that must survive verbatim.
    timestamp_cases = [
        ("https://www.youtube.com/watch?v=abc", "1000s"),
        ("https://www.youtube.com/watch?v=abc&t=95s", "1000s"),
        ("https://www.youtube.com/watch?t=95&v=abc&list=PL1", "12s"),
        ("https://www.youtube.com/embed/abc?start=30", "40s"),
        ("https://www.bilibili.com/video/BV1xx?p=2&t=10", "65"),
        ("https://www.bilibili.com/video/BV1xx", "65"),
        ("https://www.bilibili.com/video/BV1xx?p=2#reply123", "65"),
        ("https://example.com/v?q=a%20b&tt=1&t", "5s"),
    ]
    write(
        "fixtures-deeplink.json",
        {
            "fragments": [{"text": c, "fragment": text_fragment(c)} for c in cases],
            "timestamps": [
                {"url": u, "value": v, "link": with_timestamp(u, v)} for u, v in timestamp_cases
            ],
        },
    )


def main() -> None:
    print(f"Writing fixtures to {OUT.relative_to(ROOT)}/")
    text_fixtures()
    id_fixtures()
    chunker_fixtures()
    score_fixtures()
    config_fixtures()
    site_fixtures()
    deeplink_fixtures()
    print("\nNow run `npm test` to check the JavaScript port still agrees.")


if __name__ == "__main__":
    main()
