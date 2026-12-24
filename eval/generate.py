"""Generate the labelled relevance-eval set in this folder with Claude.

Stage 1: a mixed zh/en saved library, one topic cluster per call.
Stage 2: browsing contexts per cluster with intended labels.
Stage 3: an independent judge relabels every context against the whole library.
Output: library.json, contexts.json (with gen + judge labels) in OUT.

    pip install anthropic          # not a dependency of the project itself
    ant auth login                 # or set ANTHROPIC_API_KEY
    python eval/generate.py eval --judge

A stage whose output file already exists is skipped, so delete library.json
and contexts.json first to draw a fresh set.

`--holdout` draws the second set, `eval/holdout`, over topics the first one does
not touch. Thresholds are picked on the first set and only checked on this one.

`--heavy` draws the third, `eval/heavy`: four fields with forty saves each, as
someone who saves a lot has them, titles with a one-sentence intro. Its hard part
is staying quiet on a page from a field where forty saves come close.

`--searches` adds searches.json next to a library: what its owner would type into
the search box for each save, once with a word they remember and once without, and
searches for things that are not there.
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import sys
from pathlib import Path

import anthropic

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else "out")
OUT.mkdir(parents=True, exist_ok=True)
MODEL = "claude-opus-5-6"
client = anthropic.Anthropic(max_retries=4)

CLUSTERS = [
    ("ai", "AI/机器学习工程：RAG、Transformer、微调、LLM 推理部署"),
    ("prog", "编程：Python 异步、Rust 所有权、Git、SQL 索引、Redis 缓存"),
    ("food", "咖啡与烹饪：磨豆机、手冲、红烧肉、发面、意面"),
    ("fit", "健身与健康：深蹲、跑步配速、睡眠、增肌饮食"),
    ("money", "个人理财：指数基金定投、信用卡、个税、应急金"),
    ("photo", "摄影与视频：曝光三角、调色、构图、剪辑"),
    ("lang", "语言学习：英语听力、日语五十音、间隔重复记忆"),
    ("hist", "历史：三国、罗马帝国衰亡、冷战"),
    ("home", "家居与 DIY：卫生间防水、收纳、室内植物养护"),
    ("music", "音乐：乐理和弦、吉他入门、混音"),
    ("mind", "心理与效率：拖延、番茄钟、认知偏差、习惯养成"),
    ("travel", "旅行：日本 JR Pass、申根签证、轻装背包"),
]

HOLDOUT_CLUSTERS = [
    ("game", "电子游戏：角色扮演游戏配队、开放世界攻略、独立游戏开发、掌机"),
    ("car", "汽车：电动车续航、保养、驾照考试、二手车验车"),
    ("pet", "宠物：猫咪驱虫、狗狗分离焦虑、鱼缸开缸"),
    ("design", "设计：Figma 自动布局、配色、字体排印、用户访谈"),
    ("sci", "数学与科普：贝叶斯定理、线性代数直觉、黑洞、量子力学"),
    ("rent", "租房与劳动法：租房合同、押金纠纷、离职补偿、试用期"),
    ("baby", "育儿：婴儿辅食、睡眠训练、疫苗、绘本"),
    ("gear", "数码硬件：NAS、显示器、机械键盘、家用路由器"),
    ("web", "前端与部署：CSS 布局、React 性能、Docker、Nginx"),
    ("job", "求职：简历、系统设计面试、薪资谈判、远程工作"),
    ("film", "影视与写作：剧本结构、小说人物、电影镜头语言、播客制作"),
    ("trail", "户外运动：滑雪入门、徒步、露营装备、公路车骑行"),
]
HEAVY_CLUSTERS = [
    ("cook", "家常菜与烘焙"),
    ("llm", "大模型应用开发与 AI 编程工具"),
    ("train", "健身训练、跑步与运动饮食"),
    ("trip", "旅行攻略与签证交通"),
]
if "--holdout" in sys.argv:
    CLUSTERS = HOLDOUT_CLUSTERS
if "--heavy" in sys.argv:
    CLUSTERS = HEAVY_CLUSTERS

ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "kind": {"type": "string", "enum": ["video", "post"]},
                    "lang": {"type": "string", "enum": ["zh", "en"]},
                    "source": {"type": "string", "enum": [
                        "bilibili", "youtube", "zhihu", "xiaohongshu", "wechat",
                        "juejin", "reddit", "medium", "stackoverflow"]},
                    "title": {"type": "string"},
                    "author": {"type": "string"},
                    "folder": {"type": "string"},
                    "description": {"type": "string"},
                    "segments": {"type": "array", "items": {
                        "type": "object",
                        "properties": {"start": {"type": "integer"}, "text": {"type": "string"}},
                        "required": ["start", "text"], "additionalProperties": False}},
                    "paragraphs": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["kind", "lang", "source", "title", "author", "folder",
                             "description", "segments", "paragraphs"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["items"],
    "additionalProperties": False,
}

LIB_PROMPT = """You are building a realistic test library for a browser extension that
resurfaces a person's own bookmarks (saved videos and posts) while they browse.

Topic cluster: {topic}

Write exactly 5 saved items in this cluster, each on a clearly DIFFERENT specific subject
(two items may sit close together, e.g. two coffee items about different questions, to make
retrieval hard). Mix: 3 Chinese, 2 English. Mix videos and posts. Sources must fit the language
(zh: bilibili/zhihu/xiaohongshu/wechat/juejin; en: youtube/reddit/medium/stackoverflow).

For a video: 6-9 transcript segments with realistic increasing start seconds (spread over a
10-40 minute video), each 1-3 spoken sentences with concrete facts, numbers, names and
specific advice; leave paragraphs empty. For a post: 4-7 paragraphs of substantive body text
(40-120 words or 60-180 Chinese characters each); leave segments empty.
Titles should sound like real titles on those sites. Descriptions are 1-2 sentences.
Content must be specific and factually sound, not generic filler."""

HEAVY_LIB_PROMPT = """You are building a realistic test library for a browser extension that
resurfaces a person's own bookmarks (saved videos and posts) while they browse.
This person saves a lot in one field: {topic}

Write exactly 20 saved items in this field, each on a clearly DIFFERENT specific subject,
the way they pile up in a real favourites folder: some close neighbours (two different
bread problems, two different squat questions), some far apart. 14 Chinese, 6 English.
Mix videos and posts. Sources must fit the language (zh: bilibili/zhihu/xiaohongshu;
en: youtube/reddit/medium). Titles must sound like real titles on those sites, with their
noise (brackets, emoji, clickbait, numbers). description is the uploader's own intro, one
or two plain sentences. Leave segments and paragraphs empty.
None of these subjects again: {taken}"""

HEAVY_CTX_PROMPT = """Below is everything a person has saved in one field.

The extension watches the page the person is on (a video or post) and pops a card
"you saved something about this" only when a saved item would genuinely help with what
they are looking at right now: it covers the same specific subject or answers the same
question. Same field is NOT enough, however close.

Write 24 pages the person might land on, as the page's title, author and the first
~150-400 characters of its description/body (what the extension would read):
- 8 "related": same specific subject as one saved item, same language, natural wording,
  different author and angle.
- 2 "cross_lang": same subject as one saved item, written in the OTHER language.
- 2 "paraphrase": same subject as one saved item, avoiding that item's key terms.
- 12 "hard_negative": the same field, a specific subject that NONE of the saved items covers.
  Make them close: the same dish family, the same tool, the same muscle, the same country.
"relevant" lists the ids of ALL saved items a reminder would genuinely help with; empty for
hard_negative. Titles must sound like real titles on those sites.

SAVED:
{cluster}"""

CTX_SCHEMA = {
    "type": "object",
    "properties": {
        "contexts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "category": {"type": "string", "enum": [
                        "related", "cross_lang", "paraphrase", "hard_negative",
                        "lexical_trap", "unrelated"]},
                    "lang": {"type": "string", "enum": ["zh", "en"]},
                    "source": {"type": "string", "enum": [
                        "bilibili", "youtube", "zhihu", "xiaohongshu", "wechat",
                        "juejin", "reddit", "medium", "stackoverflow"]},
                    "title": {"type": "string"},
                    "author": {"type": "string"},
                    "description": {"type": "string"},
                    "relevant": {"type": "array", "items": {"type": "string"}},
                    "rationale": {"type": "string"},
                },
                "required": ["category", "lang", "source", "title", "author",
                             "description", "relevant", "rationale"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["contexts"],
    "additionalProperties": False,
}

CTX_PROMPT = """Below is part of a person's saved library (the items of one topic cluster),
followed by short summaries of everything else they saved.

The extension watches the page the person is on (a video or post) and pops a card
"you saved something about this" only when a saved item would genuinely help with what
they are looking at right now: it covers the same specific subject or answers the same
question. Same broad field is NOT enough; sharing one word is NOT enough.

Write 12 pages the person might land on, as the page's title, author and the first
~300-500 characters of its description/body (what the extension would read):
- 3 "related": same specific subject as exactly one cluster item, same language, natural wording.
- 1 "cross_lang": same subject as one cluster item but written in the OTHER language.
- 1 "paraphrase": same subject as one cluster item, but avoid that item's key terms (synonyms, plain words).
- 3 "hard_negative": same cluster/field but a different specific subject that NONE of the saved items covers well.
- 2 "lexical_trap": shares a salient word or phrase with a cluster item but is about something unrelated
  (e.g. 红烧肉的"做法" vs a Redis "做法"); may come from any field.
- 2 "unrelated": nothing to do with anything saved.
"relevant" lists the ids of ALL saved items (from anywhere in the library) a reminder would genuinely
help with; it must be empty for hard_negative, lexical_trap and unrelated. Keep pages realistic.

CLUSTER ITEMS:
{cluster}

REST OF LIBRARY (id: title — description):
{rest}"""

JUDGE_PROMPT = """A browser extension may pop up a card reminding someone of an item they saved
earlier, while they look at a page. A reminder is warranted only if the saved item genuinely helps
with what the page is about: it covers the same specific subject or answers the same question,
in any language. Same broad field is not enough; a shared word is not enough.

The person's saved library:
{library}

For each page below, list the ids of the saved items that warrant a reminder (often none),
and grade how strongly (2 = clearly the same subject, 1 = partially/borderline).

PAGES:
{pages}"""

JUDGE_SCHEMA = {
    "type": "object",
    "properties": {
        "verdicts": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "page": {"type": "string"},
                    "matches": {"type": "array", "items": {
                        "type": "object",
                        "properties": {"id": {"type": "string"}, "grade": {"type": "integer", "enum": [1, 2]}},
                        "required": ["id", "grade"], "additionalProperties": False}},
                },
                "required": ["page", "matches"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["verdicts"],
    "additionalProperties": False,
}


def ask(prompt: str, schema: dict, effort: str = "high") -> dict:
    with client.beta.messages.stream(
        model=MODEL,
        max_tokens=32000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": effort, "format": {"type": "json_schema", "schema": schema}},
        messages=[{"role": "user", "content": prompt}],
    ) as stream:
        msg = stream.get_final_message()
    if msg.stop_reason == "refusal":
        raise RuntimeError(f"refused: {msg.stop_details}")
    text = next(b.text for b in msg.content if b.type == "text")
    usage = msg.usage
    print(f"  tokens in={usage.input_tokens} out={usage.output_tokens}", flush=True)
    return json.loads(text)


def safe(fn, empty):
    for attempt in range(3):
        try:
            return fn()
        except Exception as error:  # one bad cluster must not sink the run
            print(f"  attempt {attempt + 1} failed: {str(error)[:160]}", flush=True)
    return empty


SEARCH_PROMPT = """Below are saves from someone's bookmark library. Write what this person would type
into the library's search box, weeks later. Real searches are short: 1-4 words, or a
short phrase; no full sentences, no quotes.

For every save:
- "words": they remember a word from it. 1-3 words that literally occur in its title
  (the distinctive ones, as someone would type them, lower case if they would).
- "idea": they only remember what it was about. A short phrase in the save's own
  language that shares NO word (Chinese: no two-character word) with its title.
Then 12 "absent" searches: things this person might look for that NONE of the saves
below or in the list of other titles covers, half of them in the same fields.

SAVES:
{saves}

OTHER TITLES IN THE LIBRARY:
{rest}"""

SEARCH_SCHEMA = {
    "type": "object",
    "properties": {
        "saves": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "words": {"type": "string"},
                    "idea": {"type": "string"},
                },
                "required": ["id", "words", "idea"],
                "additionalProperties": False,
            },
        },
        "absent": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["saves", "absent"],
    "additionalProperties": False,
}


def summary(item: dict) -> str:
    return f"{item['id']}: {item['title']} — {item['description']}"


def stage_library() -> list[dict]:
    path = OUT / "library.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    library: list[dict] = []

    def items_of(topic: str) -> list[dict]:
        if CLUSTERS is not HEAVY_CLUSTERS:
            return safe(lambda: ask(LIB_PROMPT.format(topic=topic), ITEM_SCHEMA), {"items": []})["items"][:5]
        items: list[dict] = []
        for _ in range(2):
            taken = "; ".join(i["title"] for i in items) or "(nothing yet)"
            prompt = HEAVY_LIB_PROMPT.format(topic=topic, taken=taken)
            items += safe(lambda: ask(prompt, ITEM_SCHEMA), {"items": []})["items"][:20]  # noqa: B023
        return items

    with cf.ThreadPoolExecutor(6) as pool:
        results = list(pool.map(lambda c: items_of(c[1]), CLUSTERS))
    for (key, _), items in zip(CLUSTERS, results, strict=True):
        for n, item in enumerate(items, 1):
            item["id"] = f"{key}{n}"
            item["cluster"] = key
            library.append(item)
    path.write_text(json.dumps(library, ensure_ascii=False, indent=1), encoding="utf-8")
    return library


def stage_contexts(library: list[dict]) -> list[dict]:
    path = OUT / "contexts.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))

    def one(cluster_key: str) -> list[dict]:
        mine = [i for i in library if i["cluster"] == cluster_key]
        rest = [i for i in library if i["cluster"] != cluster_key]
        cluster = "\n\n".join(
            f"[{i['id']}] ({i['lang']}, {i['kind']}) {i['title']}\n{i['description']}\n"
            + " ".join(s["text"] for s in i["segments"])[:900]
            + " ".join(i["paragraphs"])[:900]
            for i in mine
        )
        if not mine:
            return []
        if CLUSTERS is HEAVY_CLUSTERS:
            return safe(lambda: ask(HEAVY_CTX_PROMPT.format(cluster=cluster), CTX_SCHEMA), {"contexts": []})["contexts"]
        out = safe(lambda: ask(CTX_PROMPT.format(cluster=cluster, rest="\n".join(summary(i) for i in rest)), CTX_SCHEMA), {"contexts": []})
        return out["contexts"]

    with cf.ThreadPoolExecutor(6) as pool:
        batches = list(pool.map(one, [k for k, _ in CLUSTERS]))
    contexts = []
    for (key, _), batch in zip(CLUSTERS, batches, strict=True):
        for n, ctx in enumerate(batch, 1):
            ctx["id"] = f"{key}-c{n:02d}"
            ctx["cluster"] = key
            contexts.append(ctx)
    path.write_text(json.dumps(contexts, ensure_ascii=False, indent=1), encoding="utf-8")
    return contexts


def stage_judge(library: list[dict], contexts: list[dict]) -> list[dict]:
    lib_text = "\n".join(
        f"{i['id']}: {i['title']} — {i['description']} "
        + (" ".join(s["text"] for s in i["segments"]) + " ".join(i["paragraphs"]))[:400]
        for i in library
    )
    chunks = [contexts[k:k + 12] for k in range(0, len(contexts), 12)]

    def one(batch: list[dict]) -> list[dict]:
        pages = "\n\n".join(f"[{c['id']}] {c['title']}\n{c['description']}" for c in batch)
        return safe(lambda: ask(JUDGE_PROMPT.format(library=lib_text, pages=pages), JUDGE_SCHEMA), {"verdicts": []})["verdicts"]

    with cf.ThreadPoolExecutor(6) as pool:
        verdicts = [v for vs in pool.map(one, chunks) for v in vs]
    by_page = {v["page"]: v["matches"] for v in verdicts}
    for ctx in contexts:
        ctx["judge"] = by_page.get(ctx["id"])
    (OUT / "contexts.json").write_text(json.dumps(contexts, ensure_ascii=False, indent=1), encoding="utf-8")
    return contexts


def stage_searches(library: list[dict]) -> list[dict]:
    path = OUT / "searches.json"
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    batches = [library[k:k + 20] for k in range(0, len(library), 20)]

    def one(batch: list[dict]) -> dict:
        inside = {i["id"] for i in batch}
        saves = "\n".join(summary(i) for i in batch)
        rest = "\n".join(i["title"] for i in library if i["id"] not in inside)
        return safe(lambda: ask(SEARCH_PROMPT.format(saves=saves, rest=rest), SEARCH_SCHEMA), {"saves": [], "absent": []})

    with cf.ThreadPoolExecutor(6) as pool:
        results = list(pool.map(one, batches))
    searches = [
        {"q": row[kind], "kind": kind, "wants": row["id"]}
        for result in results for row in result["saves"] for kind in ("words", "idea")
    ]
    searches += [{"q": q, "kind": "absent", "wants": None} for result in results for q in result["absent"]]
    path.write_text(json.dumps(searches, ensure_ascii=False, indent=1), encoding="utf-8")
    return searches


if __name__ == "__main__":
    lib = stage_library()
    print("library", len(lib))
    if "--searches" in sys.argv:
        print("searches", len(stage_searches(lib)))
        raise SystemExit
    ctxs = stage_contexts(lib)
    print("contexts", len(ctxs))
    if "--judge" in sys.argv:
        stage_judge(lib, ctxs)
        missing = sum(1 for c in ctxs if c.get("judge") is None)
        print("judged; missing verdicts:", missing)
