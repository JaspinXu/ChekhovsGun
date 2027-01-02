# ChekhovsGun — 给编码代理的说明

这份文件只放稳定规则和当前状态。每一版做了什么、为什么这么定，见 [docs/history.md](docs/history.md)。
架构细节见 [docs/architecture.md](docs/architecture.md)，测试时的坑见 [docs/testing.md](docs/testing.md)，已知问题和待办见 [docs/known-issues.md](docs/known-issues.md)。

## 这是什么

一个 Chrome / Edge MV3 扩展：用户照常点网站自己的「收藏」，扩展把那一页收进本地库；
之后刷到相关内容时，右下角弹卡片「你收藏过 N 条相关的」，一键跳到视频那一秒或帖子那一段。
产品承诺只有一句：**你只需要收藏**。成功指标是学完率，不是弹出次数。

- 扩展独立可用：采集、分块、BM25 + 向量、RRF、置信度门控全在浏览器里，数据在 IndexedDB。
- 可选 Python 后端（FastAPI + SQLite，只听 127.0.0.1）补 Whisper 转写、YouTube / B 站批量同步、
  链接正文抓取、CLI 和仪表盘。两边各自检索，只在结果层 RRF 融合，不共享向量空间。
- 本地语义模型（商店版和 `with-model` 包自带，`lite` 没有）：bekko-embedding-v1-a8m（MIT，4 层，384 维），`extension/engine/encoder.js` 直接用 onnxruntime-web 跑在 offscreen 文档里，闲置 5 分钟自己关掉。
  词向量表切出来压成 4 bit、分词器是自己写的 BPE，由 `scripts/model/convert.py` 转换，成品放在 Release `model-bekko-a8m-1`（预发布，不要删，`npm run fetch-model` 从那里下载）。

## 当前状态（2027-01-02）

- 已发布 **0.10.0**（2026-12-25）：换成 bekko 本地模型和新的「要不要弹」算法，第一次导入直接读网站自己的列表并对账，站内搜索页也提醒，每天翻一条旧的，微博 / 简书 / Medium 点收藏就进来，只装扩展也能跳到视频那一秒（`engine/moment.js`）。更早各版见 `docs/history.md`。
  Release 提供 `lite` 与 `with-model` 两个扩展包、三平台后端、`SHA256SUMS.txt`。
- **本地**：`G:\ChekhovsGun` 有 clone（2026-12-12 拉回来做 0.7.0）；没有的话从 GitHub 重新 clone，按「常用命令」装依赖、拉模型。
  Edge 和 Chrome 里加载的解压版 2026-12-24 应用户要求都移除了（收藏已先导出备份），商店版已经上线，装上后导入备份即可。
- **首次导入**：收藏库页给每个平台一个导入按钮。B 站、知乎、GitHub 直接读站点自己的收藏列表（`extension/lists.js`）：一次收完全部收藏夹，带简介或全文、作者、真实收藏时间；
  站内的扫描按钮也先走它，读不到再滚动。其余平台按 recipe 的 `favorites.start` / `named` / `via` / `how` 打开列表页，后台按标签页 id
  在 `chrome.storage.session` 的 `importTabs` 记意图，内容脚本的 `followImport()` 跟到列表页后自动扫。加新平台的收藏夹扫描时
  这四个字段一起配好，`via` 只做「已登录用户从入口到自己列表」这一跳，并在真实页面上核对。
  收完给对账（新收 / 补全 / 早就有 / 已失效），再用 `LocalEngine.pair` 从收藏里挑两条相关的，让用户当场看一次提醒（`demoFind` / `demoOpen`）。
  滚动扫来的不知道哪天收藏的，标 `imported`，界面写「今天导入」。
- **0.12.0**（2027-01-02）：视频里说过的话能搜了（第一位真实用户的反馈）。B 站字幕在 IndexedDB 的 `said` 表，只给卡片的「跳到」、AI 讲解和主动搜索用（`engine/said.js`），**不进提醒的索引**；点收藏时顺手取，老收藏在收藏库点「收字幕」。GitHub 已发，Chrome 商店同一天送审、通过后自动发布。经过和数字见 `docs/history.md`。
- **0.11.0**（2027-01-01）只换样子，功能没动（见 `docs/history.md`）；Chrome 商店 2027-01-02 已上线。**Edge 还是 0.10.0 的旧配色**，等账号转让办完直接发最新版（转让期间不发新版），商店截图、说明文字同时换。
- **两家商店都已上线**（Chrome 0.11.0，Edge 0.10.0，2027-01-02 核实）。Edge 加载项：0.6.2 于 2026-12-15 首次上线（商店地址、扩展 ID、后台的坑见 `docs/store/README.md`）。
  Chrome 应用商店：<https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp>（介绍里不能列网站名：0.8.3 因此被退回）。
  README 和落地页的安装两家都指向商店，手动装解压版收在折叠块里。上架资料、审核说明在 `docs/store/README.md`，
  图片在 `docs/assets/store/`，隐私政策是根目录的 `PRIVACY.md`。上传的是 Release 里的 with-model 包，原样上传。
  Partner Center 要用当初发布的那个微软账号；它在 2026-12-20 换过主邮箱，账号选择页上看到的名字和当初不一样，别因此选错。
  商店的语言页由包里的 `_locales` 决定（`zh_CN` 默认、`en`），manifest 的名字和简短描述在各自的 `messages.json` 里。
- **落地页** `site/`（https://jaspinxu.github.io/ChekhovsGun/ ，推到 main 由 `pages.yml` 部署）：中英同页（`lang` 属性切换），
  首屏是能玩的演示（别人的视频页 + 照真卡片画的卡片），往下是 144 页的把握散点图、两条路的流程图、真界面截图、「什么会联网」的表、安装和问答。`gull.js`、`marks.js` 和图标由工作流从 `extension/` 拷进去，仓库里只有一份；
  `scores.js` 和 `img/` 由脚本生成（见 `docs/assets/README.md`），图里每个数都从那里数出来，`syntax.test.js` 核对它们和 `eval/README.md`、引擎的门槛一致。按钮按浏览器分流，手机是「把链接发到电脑」。
- 2026-12 在已登录的浏览器里把每个站点读过一遍、真点过收藏并撤销（公众号除外：没有可用的文章链接）。
  收藏按钮自动收：B 站、知乎、小红书 / rednote、抖音、TikTok（视频页、推荐流、主页点开的弹层）、GitHub（仓库页和
  列表里的 Star）、掘金、CSDN（这两个先弹选择框，等两分钟）、YouTube（勾选播放列表、「保存到稍后观看」，视频卡片上也行）、
  X（书签，推文页和时间线；2026-12-12 X 换了新前端，规则按新 DOM 改了，2026-12-24 真点书签、扫描书签页都验过）、
  微博（时间线、详情页、搜索结果）、简书、Medium（文章页和列表；这三个 2026-12-25 加的，微博和简书的菜单项按文字判断，`saveLabel`）；
  收藏夹扫描：B 站、知乎、小红书「收藏」、抖音收藏、TikTok Favorites、GitHub Stars、
  YouTube 播放列表、X 书签（`/i/history`）。列表里的一条由 recipe 的 `savedItem` 认出。其余站点只有正文规则，走工具栏按钮。
- 评测（`eval/`，说明和全部数字在 `eval/README.md`）：开发集整页，哈希版命中 61.7%、模型版 91.7%，误弹都是 4.8%；没调过的盲测集 28.3% / 78.3%。
  三套题 × 收藏里有什么（整页 / 标题 + 简介 / 只有标题）各有基线。真实收藏库只在本机跑（用户的私人数据，不进仓库）。
- 可选 **AI 讲解**（0.5，默认关，设置页填自己的密钥、打开才生效）：一次流式调用（`engine/explain.js`），第一行
  `相关：…；可讲：…` 决定卡片弹哪几条，之后是约 300 字的讲解。只存了标题的收藏讲之前现场补原文（`engine/enrich.js`），
  存在 `said` 表，**不进索引**（会稀释覆盖率）。按模型的请求参数在 `engine/llm.js`，都是量出来的；失败退回原结果；
  只在开着时持有服务商域名权限。细节见 `docs/history.md` 的 v0.5.0 和 `eval/README.md`。
- 门槛：哈希 0.33，模型 0.45，两版的置信度公式不同（模型版：高出底噪的相似度 + 0.1 × 词覆盖率）；库满 15 条才弹，主动搜索不受 15 条限制。
- **站内搜索页也提醒**（recipe 的 `searched()` → `LocalEngine.relateSearch`）：门槛在 `engine/local.js` 的 `SURE`（模型 0.52 / 哈希 0.48 / 几个词标题全有 0.40），评测的 `onSearch` 由 `--gate` 检查；加平台先在真实结果页核对网址。
- **平台隔离（0.6）**：卡片和 AI 讲解的候选只用当前平台的收藏（`samePlatform` / `same_platform`），主动搜索搜全部。
  平台由 `platformOf(source, url)` / `platform_of` 认（`web` 下的旧收藏按网址认回），过滤在 `denseScan` /
  `lexicalSearch` 截取候选之前做；评测的 `samePlatform` 基线由 `--gate` 一起检查。
- 测试：`npm test` 和 `pytest` 都要全过（`pytest` 有 3 项 strict xfail，是哈希版的跨语言用例）；数量不写死。
- 后端 LLM 请求体（`llm/explain.py` 的 `request_body`）和扩展 `engine/llm.js` 用同一套规则：OpenAI 自家地址和
  o 系列 / GPT-5 用 `max_completion_tokens`，推理模型不发温度。改一边要改另一边。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `extension/core/` | 纯 JS 检索核心：分词、分块、BM25、哈希向量、RRF、置信度、URL 身份、深链接 |
| `extension/engine/` | `local.js`（IndexedDB + 核心）、`remote.js`（后端）、`federate.js`（结果融合）、`embed-proxy.js`、`explain.js` + `llm.js`（AI 讲解）、`enrich.js`（给只有标题的收藏补原文、取字幕）、`said.js`（搜视频里说过的话）、`moment.js`（跳到哪一秒）、`revisit.js`（今天翻哪一条旧的） |
| `extension/platform/idb.js` | 唯一的存储实现；以后换平台只换这一个文件 |
| `extension/background.js` | service worker：消息路由、冷却、静音、模型引导 |
| `extension/lists.js` | B 站、知乎、GitHub 自己的收藏列表；只在用户点导入 / 扫描时读，一次一个请求、间隔 250 ms |
| `extension/content.js` + `recipes.js` | 站点规则、收藏按钮监听、收藏夹扫描、卡片（closed shadow root） |
| `extension/i18n.js` | 界面的中英文：中文原句当键，一份英文词典，`t(句子, {n})`；弹窗、收藏库、设置、卡片、网页上的提示共用 |
| `extension/gull.js` | 吉祥物小契：一份内联 SVG，六种样子；卡片、扩展页、落地页、README 图、商店图共用 |
| `extension/marks.js` | 各网站自己的标志（Simple Icons 的轮廓，白图放在品牌色上）；收藏库的导入按钮和落地页共用，加平台时一起加 |
| `site/` | 落地页（无构建、无远程资源） |
| `extension/popup.*` / `options.*` / `library.*` | 工具栏、设置页、收藏库页；共用 `extension/ui.css`（颜色、字号、组件） |
| `extension/offscreen.*` | 持有语义模型 |
| `chekhovsgun/` | Python 后端：`rag/`（检索）、`adapters/`（YouTube、B 站、本地文件）、`server/`（FastAPI 路由 + 仪表盘；`guard.py` 做 Host / Origin 检查）、`cli.py`、`http.py`（SSRF 防护） |
| `tests/` | pytest；`test_relevance*.py` 是检索黄金集 |
| `extension/test/` | node:test；`fixtures-*.json` 由 Python 生成 |
| `eval/` | 相关性评测数据、`baseline.json`、生成脚本和说明 |
| `scripts/` | `gen_fixtures.py`、`fetch-model.mjs`、`build-extension.mjs`、`eval-relevance.mjs`、`benchmark.py`、`readme_figures/`、`store_figures/`（商店图片和审核用收藏库）、`licenses/`（随包的第三方许可证原文） |
| `docs/` | 架构、平台接入笔记、设计记录、版本历史、已知问题、README 与商店配图、`store/`（商店上架资料）、`assets/film/`（宣传片成片） |
| `promo/` | 宣传片的源：HTML 逐帧渲染、旁白、混音，见 `promo/README.md`（音乐不进仓库） |

## 常用命令

```bash
npm ci && npm test                                   # 扩展引擎测试，不需要浏览器
npm run fetch-model                                  # 模型 + onnxruntime-web，84 MB，按 SHA-256 核对，顺手清掉旧模型
node scripts/eval-relevance.mjs --all --gate         # 哈希版评测 + 基线闸门；加 --model 是模型版（CI 两个都跑）
npm run build                                        # dist/chekhovsgun-<版本>-with-model.zip；加 -- --lite 出轻量版

pip install -e ".[dev]" && pytest -q
python scripts/gen_fixtures.py && git diff --exit-code extension/test/   # JS/Python 一致性
uvx ruff@latest check chekhovsgun tests scripts packaging                # CI 用最新 ruff
uv run --no-project --with playwright --with pillow python scripts/readme_figures/render.py   # 重画 README 配图，先 npm ci
```

本机是 Windows；Git Bash 里跑 Python heredoc 改 CRLF 文件时先把 `\r\n` 归一化，或直接用编辑工具。
本机 Python 是 Miniforge 的 3.13（2026-12-11 从 Anaconda 3.11 迁移）。项目自己的环境用 uv 建，不依赖 conda：
`uv venv --python 3.13 --python-preference only-managed .venv`，再 `uv pip install --python .venv/Scripts/python.exe -e ".[dev]"`。
本地 `ruff` 可能是旧版，以 `uvx ruff@latest` 为准。

## 必须遵守的规则

### 检索

- **两个引擎一起改。** `extension/core/` 是 `chekhovsgun/rag/` 的移植；分词、分块、chunk id、URL 身份、
  覆盖率与置信度的算术必须逐字节一致。改任何一边都要重跑 `gen_fixtures.py`，fixture 有 diff 就是漂移。
- **门槛和参数两边同值：** `extension/core/config.js` 与 `chekhovsgun/config.py`
  （`minConfidence` 0.33 / `minConfidenceNeural` 0.45 / `minLibraryItems` 15 / `minScoreRatio` 0.45）。
  选哪个门槛由 `confidenceFloor()` / `confidence_floor()` 按编码器签名是否以 `local-hash` 开头决定。
- **改检索先后都跑评测。** 数字变差不合入；变好就在同一个提交里更新 `eval/baseline.json`、
  `eval/README.md` 的结果表，以及 README 两个语言版本里的数字。
- **平台过滤只能放在截取候选之前**（`denseScan(…, sources)` / `lexicalSearch(…, sources)`），IDF 和底噪按全库算；
  在融合之后才过滤会让小平台的收藏被大平台挤出候选池。卡片路径必须传 `samePlatform: true`，搜索不传。
- **底噪按语言各算各的**（`denseScan` / `dense_scan`，只用于模型版）：同一种语言的文本天然更像，用全库平均会让中文页面觉得每条中文收藏都相关。
- **跨语言只有模型版能做**，收藏只有标题时会漏掉不少（评测 52 页：有正文找到 46、只有标题 31；哈希版的黄金用例保持 strict xfail）。规则在
  `crossLanguageScan` / `cross_language_scan`：减掉各语言自己的平均向量再比，只在本语言没找到时才查；改它要跑 `--all --model --gate` 和 `--model --cross`。
- `extension/core/` 不许 import 任何浏览器 API（`chrome.*`、DOM、`fetch`），有测试盯着。

### 隐私与安全

- 没有遥测。收藏正文只在 IndexedDB / 本地 SQLite。
- 扩展的 AI 讲解只在用户于设置页开启并授权服务商域名后才联网；密钥只放 `chrome.storage.local`（不进 `sync`）。
  只发：页面的平台 / 标题 / 作者 / 标签 / 简介 600 字；最多 5 条候选的标题 / 作者和最多 3 段匹配段落（每段 500 字，
  视频带时间点）。不发网址（段落里写的链接也去掉）、收藏夹、别的收藏（`explain.test.js` 盯着）。
  补全只存了标题的收藏时，用用户自己的 B 站 / 小红书 / YouTube 登录态请求站点自己的接口和页面，GitHub 走公开 API、
  不带 cookie；取来的内容只存在本机。
- LLM 只读 `CHEKHOVSGUN_LLM_*`，**不要**回退到 `OPENAI_API_KEY`（那会在用户没同意时把页面内容发给第三方）。
  解释默认关闭：`POST /api/relate` 的 `explain` 默认 false，`GET` 从不调用 LLM。
- 后端抓 URL 必须经过 `http.assert_public_url`：每一跳都拒绝回环 / 私网 / 保留地址，
  IPv6 内嵌 IPv4 按 IPv4 判断；fake-IP 198.18.0.0/15 只在 DNS 解析结果里放行。
- 本地 API 保留 Host 白名单（防 DNS rebinding）和 Origin 检查（防 CSRF）。
- 卡片放在 closed shadow root 里；导出、删除、读全库的消息只接受扩展自己的页面。
- `manifest.json` 的 `host_permissions` 与 `content_scripts.matches` 保持一致（加站点两处一起加）；
  本机服务只在 `optional_host_permissions` 里，由用户勾选时申请。
- 写登录信息的 `/api/credentials` 只接受仪表盘自己的页面（同源）；其他扩展能过 Origin 检查，
  但读不到 UID、改不了凭据。
- 不提交任何密钥、`.env`、模型文件（`extension/models/`、`extension/vendor/` 已忽略）。

### 界面与文案

- **界面有中英两种语言**（0.9.0 起）：代码里照写中文，包一层 `t("…")`，数字用 `{n}`，英文单复数用 `{n|thing|things}`，再在 `i18n.js` 的 `EN` 里加英文；
  漏了 `test/i18n.test.js` 会红。页面标记里的文字和 `placeholder` / `title` / `aria-label` 自动翻。worker 返回的中文错误在显示的地方过 `t()`。
  扩展起的收藏夹名（「抖音收藏」等，`i18n.js` 的 `FOLDERS`）存中文、显示时过 `folderName()`；用户自己的收藏夹名原样显示。
  默认跟随浏览器，弹窗和收藏库页脚一键切换（`storage.sync` 的 `language`）。不用 `chrome.i18n`：它只跟浏览器语言，扩展里切不了。
- 改了功能、按钮名、平台数量、发给 AI 的内容或检索流程，同一次提交里对一遍「看不见」的地方：`site/index.html` 的流程图和联网表（README 的图就是它的照片）、`docs/architecture.md`、`PRIVACY.md`、
  `docs/store/README.md`、`site/index.html` 的问答。图里的字搜版本号搜不到，2026-12-24 才发现流程图还写着 13 个站点。
- 界面文案用中文，口语、具体（「这个页面不再提醒」「不相关」「学完了」）；不加多余说明文字，
  不用等宽大写小标签。
- 界面只做浅色（`color-scheme: light`，不写深色主题）。颜色、字号、组件在 `extension/ui.css`；
  卡片在 closed shadow root 里、仪表盘由后端提供，各自带一份同样的取值，改一处要三处一起改。
  文字过 WCAG AA，焦点可见，360px 宽和 200% 缩放不出横向滚动；不加载任何远程字体或图片库。
- **样子是一件工具，不是一本童书**（2027-01-01 重做；用户看 README 和官网的图：「有点稍微幼稚且留白太多……很容易让我感觉是一个 toy 的项目」）。浅灰白底、白色面板、细线、墨色主按钮（`--accent`）；
  琥珀色只用来表示信息：命中的词、进度、还没看的数量；蓝色给链接和勾选。**不要再加日出、海、云、小岛、厚唇按钮、粗描边插画**；小契只站在卡片角上、页头和首次打开的进度条上，不大于 52px。平台色只用在小标签上。
  `site/site.css` 是第四份取值，`extension/test/palette.test.js` 查四份是否一致、平台色是否过 AA。
- 小契说话用第一人称、一句话，旁边的字必须说清同一件事（图对读屏隐藏）；同一屏只出现一只。图不进 `web_accessible_resources`
  （网站会借它探测扩展）。动效都写在 `prefers-reduced-motion: no-preference` 里。
- 状态值保持 `active` / `digested` / `muted`（API 与 CLI 标识符），只改显示文字。
- 重新同步不能覆盖用户标记：`upsert` 不碰 `status` / `user_tags` / `note`。

### 文档与配图

- README 有中英两版（`README.md` 为默认中文，`README.en.md`），改一边就改另一边。
- README 顶上留一排徽章，每个回答访客的一个问题：两家商店现在的版本、测试、许可证。`flat-square`、用项目自己的颜色、标签跟 README 的语言；能取实时数据的不写死，不放技术栈，star 少的时候不放 star 数。重排 README 时别弄丢（v0.8.0 那次就整排丢了）。
  只做定点修改，不要整体重写。中文段落不要在两个汉字之间折行：GitHub 把换行渲染成空格，句中会多出空隙。
- 浏览器支持：Chromium 116+（`minimum_chrome_version`，`runtime.getContexts` 要 116）；Firefox / Safari 不支持。
  安装步骤里 Chrome 和 Edge 的按钮名不同，改之前从本机浏览器的 `Locales/zh-CN.pak` 里 grep 核对原文。
- 配图由 `scripts/readme_figures/` 从 HTML 渲染：只做浅色、不加角落小标注、能合并就合并。
  现在只有 hero / pipeline / retrieval 三张 WebP，每张中英各一，再各配一张手机版（`-phone`，README 用 `<picture>` 在 600px 以下换上：宽图缩到 324px 时字看不清，2027-01-01 才发现），放在 `docs/assets/v2/`，**都是官网上那一块的照片**，改了官网就重跑 `render.py`。
  要放就放真界面、真数据：占主角的是产品在干活的样子和跑出来的数，不画示意的场景。图里只讲一件事，README 里会缩到三分之二，字别太小；公式和参数写在正文里。
  hero 录完看一眼帧数（约 20 帧）。Playwright 报缺浏览器时固定成本机有的版本（`--with playwright==1.66.0`）。
- 图标的源文件是 `packaging/icon.svg`（16、20、24 px 用去掉描边的简化版），改了要同步 `extension/icons/`、`packaging/`、
  `chekhovsgun/server/static/icon.png`。
- 宣传片（75 秒，英文旁白）2026-12-10 做的，2027-01-01 画面全部按新样子重做，声音没变。由 `promo/` 渲染，卡片样式、小契、英文文案直接读 `extension/`，视频画面、缩略图和散点图直接读 `site/`；卡片、功能或 README 的说法变了，
  要核对台词并重渲（只改画面时 `--audio` 沿用原来的声音，一分钟的事）。README 链到 jsDelivr 上的 mp4（GitHub 文件页不能播放视频），中文版链烧了中文字幕的那个。
  原来还有一版中文配音的竖屏片，用户看过觉得一般、没有发，2027-01-01 连代码一起删了（问题见 `docs/history.md`）。给 B 站的片子（66 秒，中文旁白）另外做，2027-01-01 发布：BV1xf2qznEix，参加 #B站AI创造公开赛#；成片和源在本机 `G:\ChekhovsGun宣传片`，没进仓库。
- 仓库保持干净：不留过程文件、临时脚本；会话产物放仓库外。
- 扩展页和 worker 里不要对包内大文件发 `HEAD` 或整个 `fetch`：`chrome-extension://` 不认 HEAD，会把整个文件读进内存（0.8.3）。

### 发布

1. 版本号改 5 处：`extension/manifest.json`、`package.json`、`package-lock.json`（两处）、
   `pyproject.toml`、`chekhovsgun/__init__.py`。
2. 推 `vX.Y.Z` tag，`release.yml` 生成**草稿** Release（lite、with-model、三平台后端、`SHA256SUMS.txt`）。
   它先跑一遍 `ci.yml` 的全部检查、核对 tag 与 5 处版本号，再打包；Windows 包还要过一次模拟双击的冒烟测试。
3. 写好中文发布说明（下载哪个文件、安装步骤、主要变化）后手动发布。
4. 发布后从 GitHub 下载资产核对 SHA-256。工作流失败时先查原因，不要盲目重跑生成第二个草稿。
5. 模型和运行时的 SHA-256 钉在 `scripts/fetch-model.mjs`。换模型：`scripts/model/convert.py` 转换 → `reference.py` 记下官方结果（`encoder.test.js` 拿它核对）→
   传到新标签的预发布 Release → 改哈希、`embed-proxy.js` 里的签名（老用户的收藏会在后台重新编码）和 `scripts/licenses/` → 重跑模型版评测。
6. 发布说明和 README 里的升级步骤只能写「解压覆盖到原目录 + 在扩展页点刷新」。**绝不能写「移除旧的」**：
   移除会删掉 IndexedDB 收藏库；manifest 没有 `key`，扩展 ID 由目录路径决定，换目录就是一个空的新扩展。
   将来要加 `key` 或上架商店，ID 会变，必须先让用户在收藏库页导出、再导入。
7. 商店版和解压版是两个扩展（ID 不同、收藏库各自独立），同时装着会各弹一次卡片。从解压版换到商店版要写成：
   解压版里导出 → 装商店版 → 导入 → 核对条数 → 再移除解压版。
8. 更新 Edge 商店：先跑 `scripts/store_figures/review.py <解压后的 with-model 包>`（审核员的测试路径），
   再在 Partner Center 上传新包；界面改了就重跑 `render.py` 换截图。审核最长 7 个工作日。

### 站点规则

- 选择器会过期，改 `recipes.js` 前后都要在真实页面上验，并在选择器旁写上核对月份（`checked 2026-12`）。
  新版选择器放前面，旧版留作兜底。CSS Modules 的哈希类名只匹配不变的那一段（`[class*='_wbtext_']`）。
- 验证方法：把推到 GitHub 的某个提交的 `recipes.js` 从 `raw.githubusercontent.com` 拉下来，
  在页面里 `(0, eval)(src)`，再调 `readPage` / `scanFolder`。YouTube（Trusted Types）和
  Stack Overflow（CSP）不能这样做，就直接跑选择器；不要想办法绕过站点的安全策略。
- SPA 的标签页标题常比内容先出现：内容没画出来之前用 recipe 的 `drawn()` 让 `readPage` 返回空标题，content.js 会等着
  重读，别让标签页标题顶替（X 推文页）。地址不变的标签切换（TikTok 的「收藏」）靠轮询 `favorites.isPage()` 发现。
- 平时只读 DOM；只有用户点了导入 / 扫描，才用 `lists.js` 读他自己的收藏列表（要签名或 token 的站点不碰）。真点收藏 / 书签 / 勾选播放列表要用户当次授权：挑没收藏过的内容，点完核对、立刻撤销。
  打开选择框看结构可以，看完关掉。点击判断（`savedState` / `clickSaved`）有 `recipes.test.js` 盯着，
  新站点的收藏按钮要先在真实页面上看清「点之前 / 点之后 / 取消」三种状态各长什么样。
- 扫描结果要和站点自己的数字对账：分页看页数，虚拟列表一屏一屏滚，带标签页的页面用 `scope` 只看可见面板。
- 直接从仓库的 `extension/` 加载的扩展，切分支就等于换了扩展代码；改完要在扩展页点刷新、再刷新网页。

测试扩展、exe 和真实浏览器时踩过的坑在 [docs/testing.md](docs/testing.md)，动手测之前先看一遍。

### 提交

- 约定式提交（`fix(scope): …`、`feat`、`docs`、`test`、`build`），正文写原因。
- Claude 提交时结尾加 `Co-Authored-By: <当时的模型名> <noreply@anthropic.com>`。

## 已知问题与待办

清单在 [docs/known-issues.md](docs/known-issues.md)（产品与架构遗留、AI 讲解的质量、各站点的边角、要用户本人做的事）。
改到相关代码前先看一眼；修好一条就从那里删掉，新发现的加进去。
