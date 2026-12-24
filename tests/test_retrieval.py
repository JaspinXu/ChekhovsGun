"""Retrieval behaviour, including the relevance gate that decides whether the
browser extension is allowed to interrupt the user at all."""

import numpy as np
import pytest
from conftest import DEMO

from chekhovsgun.adapters.local import LocalFileAdapter
from chekhovsgun.config import EmbeddingConfig
from chekhovsgun.engine import Engine
from chekhovsgun.models import Context
from chekhovsgun.rag.embeddings import Embedder, HashingEmbedder, get_embedder
from chekhovsgun.rag.retriever import Retriever, confidence_of


class TestEmbedder:
    def test_vectors_are_unit_length(self):
        vectors = HashingEmbedder(128).embed(["hello world", "注意力机制"])
        assert np.allclose(np.linalg.norm(vectors, axis=1), 1.0, atol=1e-5)

    def test_is_deterministic(self):
        a = HashingEmbedder(128).embed_one("同一段文字 same text")
        b = HashingEmbedder(128).embed_one("同一段文字 same text")
        assert np.allclose(a, b)

    def test_related_texts_score_higher_than_unrelated(self):
        embedder = HashingEmbedder(512)
        base, near, far = embedder.embed(
            ["数据库索引的 B-Tree 原理", "B-Tree 索引如何加速数据库查询", "如何做一道番茄炒蛋"]
        )
        assert float(base @ near) > float(base @ far)

    def test_empty_text_is_handled(self):
        vectors = HashingEmbedder(64).embed(["", "   "])
        assert vectors.shape == (2, 64)

    def test_empty_batch(self):
        assert HashingEmbedder(64).embed([]).shape == (0, 64)

    def test_unknown_backend_falls_back_to_local(self):
        embedder = get_embedder(EmbeddingConfig(backend="does-not-exist"))
        assert isinstance(embedder, HashingEmbedder)

    def test_openai_backend_without_a_key_falls_back(self):
        embedder = get_embedder(EmbeddingConfig(backend="openai", api_key=""))
        assert isinstance(embedder, HashingEmbedder)


class TestConfidence:
    def test_requires_both_signals(self):
        assert confidence_of(0.95, 0.02) < 0.45
        assert confidence_of(0.02, 0.95) < 0.45
        assert confidence_of(0.8, 0.8) > 0.7

    def test_is_bounded(self):
        assert 0.0 <= confidence_of(-5, 5) <= 1.0
        assert confidence_of(0, 0) == 0.0

    def test_is_monotonic(self):
        assert confidence_of(0.6, 0.5) > confidence_of(0.5, 0.5)
        assert confidence_of(0.5, 0.6) > confidence_of(0.5, 0.5)


class TestSearch:
    def test_finds_the_right_item_across_languages(self, seeded):
        hits = seeded.search("self-attention and multi-head attention explained", limit=3)
        assert hits, "an English query should reach the Chinese Transformer video"
        assert "Transformer" in hits[0].item.title

    @pytest.mark.xfail(
        strict=True, raises=AssertionError,
        reason="hashed vectors share no features across scripts; one shared latin word is not evidence",
    )
    def test_finds_chinese_query_against_english_content(self, seeded):
        hits = seeded.search("向量数据库 HNSW 近似最近邻", limit=3)
        assert any("Vector Databases" in hit.item.title for hit in hits)

    def test_unrelated_query_fires_nothing(self, seeded):
        assert seeded.search("番茄炒蛋的家常做法，先放糖还是先放盐", limit=5) == []
        assert seeded.search("周末去爬山的 vlog，风景真好", limit=5) == []

    def test_results_carry_a_deep_link_with_a_timestamp(self, seeded):
        hits = seeded.search("最左前缀原则 复合索引", limit=1)
        assert hits and "t=" in hits[0].deep_link()

    def test_respects_the_source_filter(self, seeded):
        hits = seeded.search("index", limit=5, sources={"bilibili"})
        assert all(hit.item.source == "bilibili" for hit in hits)

    def test_confidence_gate_is_configurable(self, seeded):
        query = "Haskell functor applicative monad"
        seeded.config.retrieval.min_confidence = 0.05
        assert seeded.search(query, limit=5)
        seeded.config.retrieval.min_confidence = 0.99
        assert seeded.search(query, limit=5) == []

    def test_diversifies_across_items(self, seeded):
        hits = seeded.search("检索 向量 数据库 索引", limit=5)
        assert len({hit.item.id for hit in hits}) == len(hits)

    def test_empty_query(self, seeded):
        assert seeded.search("", limit=5) == []


class TestRelate:
    def test_excludes_the_video_being_watched(self, seeded):
        target = seeded.store.list_items(query="RAG")[0]
        context = Context(
            source=target.source, source_id=target.source_id,
            title=target.title, description=target.description,
        )
        result = seeded.relate(context, use_cache=False)
        assert all(hit["item"]["id"] != target.id for hit in result["hits"])

    def test_fires_with_an_explanation(self, seeded):
        context = Context(
            source="youtube", source_id="live1",
            title="Chunking strategies for RAG and why hybrid search wins",
            description="bm25 embeddings reranking chunk size",
        )
        result = seeded.relate(context, explain=True, use_cache=False)
        assert result["fired"] is True
        assert result["explanation"]["text"]
        # No API key in tests, so the extractive path must be the one used.
        assert result["explanation"]["generated"] is False

    def test_does_not_fire_on_an_unrelated_video(self, seeded):
        context = Context(source="bilibili", source_id="x", title="猫咪剪指甲全过程记录")
        assert seeded.relate(context, use_cache=False)["fired"] is False

    def test_empty_context_does_not_fire(self, seeded):
        assert seeded.relate(Context(), use_cache=False)["fired"] is False

    def test_cache_returns_the_same_answer(self, seeded):
        context = Context(source="youtube", source_id="c1", title="vector database HNSW")
        first = seeded.relate(context)
        second = seeded.relate(context)
        assert second["cached"] is True
        assert [h["item"]["id"] for h in first["hits"]] == [h["item"]["id"] for h in second["hits"]]

    def test_relate_url_resolves_a_known_item(self, seeded):
        result = seeded.relate_url("https://www.bilibili.com/video/BV1hd4y1e7Zc", use_cache=False)
        assert "hits" in result

    def test_relate_url_rejects_an_unknown_host(self, seeded):
        assert seeded.relate_url("https://example.com/x")["fired"] is False


# Shared with extension/test/retrieve.test.js: a library scanned from a
# favourites folder holds titles only, and a video page around it carries an
# uploader, a dozen tags and a plug for likes and coins.
SCANNED_TITLES = [
    "黑神话：悟空 第三回片尾曲《戒网》完整版",
    "【黑神话：悟空】黄风岭 BOSS 战配乐合集",
    "【砂金 | 台词向】卡卡瓦夏的赌局",
    "《崩坏：星穹铁道》星期日角色PV",
    "【混剪】镜流 · 月下剑舞",
    "LangChain + LangGraph 开发实战全套课程",
    "万字拆解 AI Agent 演进史",
    "【MBTI || INTJ】填词翻唱《理想》",
    "INTJ 的日常：我放弃了考试周复习",
    "全网最全！AI 替代危机下的职业生存指南",
    "【干货】如何 3 小时睡够 8 小时？",
    "水浒传：他们为什么走上梁山",
    "三角洲行动 全面战场武器推荐",
    "雨夜 高架桥 迈巴赫 氛围混剪",
    "太极与自然 纪录片",
    "游戏科学 新作发布会全程回顾",
    "我的大学生活 vlog | 关注我看更多",
    "点赞投币关注 三连 年度总结",
    "猪肉价格又涨了 菜市场实拍",
]

# Shares the page's "Hi-Res … 无损" boilerplate, not its subject.
DECOY_TITLE = "Hi-Res 无损音乐 试听合集"

NOISY_PAGE = Context(
    source="bilibili",
    source_id="BVnoisy",
    title="黑神话悟空 大圣战歌《云宫迅音》 豪华典藏无损版",
    author="游戏音乐搬运工",
    tags=["发现《云宫迅音》", "黑神话天命人来也", "西游记", "悟空", "孙悟空", "黑神话", "黑神话悟空攻略",
          "大闹天宫", "西天取经", "猪八戒", "游戏科学", "《黑神话：悟空》8.20 直面天命"],
    description="黑神话悟空 大圣战歌《云宫迅音》 可开Hi-Res效果 豪华典藏无损版\n"
    "再次听到这首歌让我想起小时候夏天在家里看西游记的日子 这次再和大圣一起西天走一遭\n"
    "喜欢的小伙伴可以 点赞 投币 关注 非常感谢各位的支持！\n祝大家生活幸福~游戏快乐~",
)


class TestRelateNoisyPages:
    @pytest.fixture
    def scanned(self, engine: Engine) -> Engine:
        for i, title in enumerate(SCANNED_TITLES):
            engine.capture(f"https://example.com/saved/s{i}", title=title, source="bilibili")
        return engine

    def test_fires_through_tags_an_uploader_and_boilerplate(self, scanned):
        hits = scanned.retriever.relate(NOISY_PAGE)
        assert hits, "the saved 黑神话 soundtrack should surface"
        assert "黑神话" in hits[0].item.title

    def test_asking_the_title_alone_does_not_raise_an_unrelated_page(self, scanned):
        page = Context(
            source="bilibili", source_id="BVcat", title="猫咪第一次剪指甲全过程",
            author="铲屎官日记", tags=["萌宠", "猫咪", "橘猫", "铲屎官"],
            description="第一次给家里的橘猫剪指甲，它全程很配合，最后奖励了一根猫条。",
        )
        assert scanned.retriever.relate(page) == []

    def test_a_title_match_alone_does_not_fire_when_the_page_points_elsewhere(self, scanned):
        # The page as a whole ranks the boilerplate decoy first; its title alone
        # ranks a 黑神话 save first. Two readings that disagree are no evidence.
        scanned.capture("https://example.com/saved/decoy", title=DECOY_TITLE, source="bilibili")
        assert scanned.retriever.relate(NOISY_PAGE) == []

    def test_saves_with_a_body_keep_the_full_query(self, engine):
        # Only title-only saves take the title's own answer: with a body to read,
        # the description is what tells a lexical trap from the real subject.
        for i, title in enumerate(SCANNED_TITLES):
            engine.capture(f"https://example.com/saved/s{i}", title=title, source="bilibili",
                           text="这一期聊的是装修预算和瓷砖怎么选，和标题关系不大。" * 3)
        assert engine.retriever.relate(NOISY_PAGE) == []



# Mirrors the platform tests at the end of extension/test/retrieve.test.js.
RAFT = "Raft 用 leader 选举和日志复制实现分布式共识，心跳超时触发新一轮选举。"
FILLER = [
    "红烧肉的家常做法", "Kubernetes 网络模型", "Rust 的所有权", "PostgreSQL 索引选择",
    "HTTP 缓存策略", "Python 的 GIL", "React 渲染优化", "Docker 镜像分层",
    "TLS 握手过程", "CSS 层叠上下文", "编译器的寄存器分配", "消息队列的语义",
]
RAFT_PAGE = Context(
    source="bilibili", source_id="BV1Page00000", url="https://www.bilibili.com/video/BV1Page00000",
    title="Raft 共识算法：leader 选举与日志复制", description="心跳超时之后 follower 发起选举。",
)


class TestPlatforms:
    @staticmethod
    def fill(engine: Engine, count: int = len(FILLER)) -> None:
        for i in range(count):
            title = FILLER[i % len(FILLER)]
            engine.capture(f"https://www.zhihu.com/p/9{i:04d}", title=f"{title} {i}", text=f"{title} 第 {i} 篇")

    def test_relate_keeps_to_the_platforms_it_is_given(self, engine):
        engine.capture("https://www.zhihu.com/p/1", title="Raft 共识算法详解", text=RAFT)
        engine.capture("https://github.com/someone/raft-rs", title="raft-rs: Raft 共识算法的 Rust 实现", text=RAFT)
        engine.capture("https://www.bilibili.com/video/BV1Raft00000", title="Raft 算法动画讲解", text=RAFT)
        self.fill(engine)
        everywhere = engine.retriever.relate(RAFT_PAGE)
        assert len(everywhere) > 1, "without a filter the other platforms' Raft saves compete"
        here = engine.retriever.relate(RAFT_PAGE, sources={"bilibili"})
        assert [hit.item.id for hit in here] == ["bilibili:BV1Raft00000"]

    def test_a_platform_with_few_saves_is_not_crowded_out_of_the_pool(self, engine):
        # 120 Zhihu answers (240 passages, past the 160-passage pool) echo the
        # page word for word and rank above the one good Bilibili video.
        for i in range(120):
            engine.capture(
                f"https://www.zhihu.com/p/1{i:04d}", title=f"{RAFT_PAGE.title} 第{i}讲",
                text=f"{RAFT_PAGE.description} {RAFT}",
            )
        engine.capture("https://www.bilibili.com/video/BV1Raft00000", title="Raft 算法动画讲解", text=RAFT)
        self.fill(engine, 300)
        hits = engine.retriever.relate(RAFT_PAGE, sources={"bilibili"})
        assert [hit.item.id for hit in hits] == ["bilibili:BV1Raft00000"]

    def test_a_save_filed_under_web_counts_for_the_platform_its_address_names(self, engine):
        legacy = engine.capture(
            "https://github.com/tikv/raft-rs", title="raft-rs: Raft 共识算法的 Rust 实现",
            text=RAFT, source="web",
        )["item_id"]
        assert legacy.startswith("web:")
        self.fill(engine)
        page = Context(source="github", source_id="etcd-io/raft", url="https://github.com/etcd-io/raft",
                       title=RAFT_PAGE.title, description=RAFT_PAGE.description)
        assert [hit.item.id for hit in engine.retriever.relate(page, sources={"github"})] == [legacy]

    def test_the_card_path_asks_for_the_page_platform_and_caches_apart(self, engine):
        engine.capture("https://www.zhihu.com/p/1", title="Raft 共识算法详解", text=RAFT)
        self.fill(engine, 20)
        assert engine.relate(RAFT_PAGE, use_cache=True)["fired"] is True, "the whole library by default"
        card = engine.relate(RAFT_PAGE, use_cache=True, same_platform=True)
        assert card["fired"] is False, "no Zhihu answer on a Bilibili card, cached or not"


class Anisotropic(Embedder):
    """An encoder that puts every text at cosine ~0.8 of every other, as multilingual-e5 does."""

    name = "pretend-neural"
    dimensions = 513

    def __init__(self) -> None:
        self.base = HashingEmbedder(512)

    def embed(self, texts: list[str]) -> np.ndarray:
        halved = self.base.embed(texts) * 0.5
        shared = np.full((len(texts), 1), np.sqrt(0.75), dtype=np.float32)  # every pair gains 0.75
        return np.hstack([halved, shared]).astype(np.float32)


class TestNeuralCalibration:
    @pytest.fixture
    def neural(self, engine: Engine) -> Engine:
        engine._embedder = Anisotropic()
        engine.ingest(LocalFileAdapter(engine.config, DEMO), force=True)
        return engine

    def test_one_shared_word_does_not_pop_under_an_anisotropic_encoder(self, neural):
        # Shares only "Redis" with the persistence talk; on raw cosine (~0.8 for
        # any pair) that one word was enough to fire at confidence ~0.66.
        assert neural.search("这家咖啡店用 Redis 存会员积分", limit=3) == []
        hits = neural.search("MySQL 复合索引为什么失效？最左前缀原则详解", limit=3)
        assert hits and "B-Tree" in hits[0].item.title

    def test_a_neural_encoder_gets_its_own_stricter_floor(self, neural):
        retrieval = neural.config.retrieval
        hashed = Retriever(neural.store, HashingEmbedder(), retrieval)
        assert hashed.confidence_floor() == retrieval.min_confidence
        assert neural.retriever.confidence_floor() == retrieval.min_confidence_neural
        assert retrieval.min_confidence_neural > retrieval.min_confidence


SUBJECTS = [
    ("红烧肉要不要炒糖色", "braised pork"), ("分布式共识和选举", "raft consensus"),
    ("手冲咖啡的水温", "coffee brewing"), ("深蹲膝盖为什么疼", "squat knees"),
    ("曝光三角怎么配合", "exposure triangle"), ("指数基金怎么定投", "index funds"),
    ("片假名容易看混", "katakana letters"), ("赤壁之战的火攻", "red cliffs"),
    ("室内绿植叶子发黄", "yellow leaves"), ("间隔重复的原理", "spaced repetition"),
    ("底鼓和贝斯打架", "muddy kick"), ("规划谬误和拖延", "planning fallacy"),
    ("申根签证找哪国", "schengen visa"), ("所有权和借用检查", "ownership borrowing"),
    ("睡眠影响增肌吗", "sleep muscle"), ("罗马帝国为何灭亡", "roman empire"),
    ("冰岛自驾怎么走", "iceland roads"),
]


class Bilingual(Embedder):
    """A region per language and a direction per subject, as multilingual models have."""

    name = "pretend-bilingual"
    dimensions = len(SUBJECTS) + 2

    def embed(self, texts: list[str]) -> np.ndarray:
        out = np.zeros((len(texts), self.dimensions), dtype=np.float32)
        for row, text in zip(out, texts, strict=True):
            row[0 if any("\u4e00" <= ch <= "\u9fff" for ch in text) else 1] = 2
            for i, words in enumerate(SUBJECTS):
                row[i + 2] = any(word in text for word in words)
        return out / np.linalg.norm(out, axis=1, keepdims=True)


class TestOtherLanguage:
    """No subject is saved in both languages, so words alone never answer."""

    @pytest.fixture
    def shelf(self, engine: Engine) -> Engine:
        engine._embedder = Bilingual()
        for i, (zh, en) in enumerate(SUBJECTS[:16]):
            if i < 8:
                engine.capture(f"https://www.zhihu.com/p/{i + 1}", title=f"{zh}？一次讲清楚",
                               text=f"{zh}，这里说说做法和常见的误区。")
            else:
                engine.capture(f"https://github.com/someone/repo{i}", title=f"Notes on {en} for beginners",
                               text=f"Everything about {en} that I wish I had known before.")
        return engine

    def relate(self, shelf, title, **options):
        return shelf.retriever.relate(Context(title=title, source="web"), **options)

    def test_a_page_finds_the_save_that_answers_it(self, shelf):
        hits = self.relate(shelf, "间隔重复的原理：为什么有效")
        assert [hit.item.title for hit in hits] == ["Notes on spaced repetition for beginners"]
        assert hits[0].confidence >= shelf.config.retrieval.cross_language_floor and hits[0].chunks
        assert "红烧肉" in self.relate(shelf, "Why braised pork needs caramelised sugar")[0].item.title

    def test_a_subject_nobody_saved_stays_quiet(self, shelf):
        assert self.relate(shelf, "冰岛自驾怎么走，路线推荐") == []

    def test_only_on_the_page_platform_and_not_an_excluded_save(self, shelf):
        page = "间隔重复的原理：为什么有效"
        saved = self.relate(shelf, page, sources={"github"})[0].item.id
        assert self.relate(shelf, page, sources={"zhihu"}) == []
        assert self.relate(shelf, page, exclude_items={saved}) == []

    def test_needs_enough_saves_in_both_languages(self, shelf):
        for i in range(10, 14):
            zh = SUBJECTS[i][0]
            shelf.store.delete_item(f"github:someone/repo{i}")
            shelf.capture(f"https://www.zhihu.com/p/{i + 1}", title=f"{zh}？一次讲清楚", text=f"{zh}，这里说说做法。")
        assert self.relate(shelf, "间隔重复的原理：为什么有效") == [], "four English saves are no average"

    def test_saves_in_the_page_language_are_not_all_matches(self, shelf):
        # Every Chinese pair scores 0.8 with this encoder, every mixed pair 0:
        # against the whole library's average each Chinese save stood far above
        # the background.
        page = shelf.embedder.embed_one("冰岛自驾怎么走，路线推荐")
        _, background = shelf.store.dense_scan(page, 64, None, 8)
        assert background["cjk"] > 0.75 and background["latin"] < 0.05 and background[""] < 0.5
        assert set(shelf.store.dense_scan(page, 64, None, 9)[1]) == {""}

    def test_a_hashing_encoder_never_tries(self, shelf):
        hashed = Retriever(shelf.store, HashingEmbedder(), shelf.config.retrieval)
        assert hashed.relate(Context(title="间隔重复的原理：为什么有效", source="web")) == []

    def test_relate_reuses_query_embedding_and_avoids_duplicate_scans(self, shelf, monkeypatch):
        embed_calls = []
        scan_calls = []
        orig_embed = shelf.embedder.embed_one
        orig_scan = shelf.retriever.search_chunks

        def track_embed(text):
            embed_calls.append(text)
            return orig_embed(text)

        def track_scan(query, **kwargs):
            scan_calls.append(query)
            return orig_scan(query, **kwargs)

        monkeypatch.setattr(shelf.embedder, "embed_one", track_embed)
        monkeypatch.setattr(shelf.retriever, "search_chunks", track_scan)
        hits = self.relate(shelf, "间隔重复的原理：为什么有效")
        assert len(hits) == 1
        assert len(embed_calls) == 1, f"embed_one called {len(embed_calls)} times"
        assert len(scan_calls) == 1, f"search_chunks called {len(scan_calls)} times"
