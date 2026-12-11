# ChekhovsGun — 给编码代理的说明

这份文件只放稳定规则和当前状态。每一版做了什么、为什么这么定，见 [docs/history.md](docs/history.md)。
架构细节见 [docs/architecture.md](docs/architecture.md)。

## 这是什么

一个 Chrome / Edge MV3 扩展：用户照常点网站自己的「收藏」，扩展把那一页收进本地库；
之后刷到相关内容时，右下角弹卡片「你收藏过 N 条相关的」，一键跳到视频那一秒或帖子那一段。
产品承诺只有一句：**你只需要收藏**。成功指标是学完率，不是弹出次数。

- 扩展独立可用：采集、分块、BM25 + 向量、RRF、置信度门控全在浏览器里，数据在 IndexedDB。
- 可选 Python 后端（FastAPI + SQLite，只听 127.0.0.1）补 Whisper 转写、YouTube / B 站批量同步、
  链接正文抓取、CLI 和仪表盘。两边各自检索，只在结果层 RRF 融合，不共享向量空间。
- 可选本地语义模型：multilingual-e5-small（q8，384 维），由 transformers.js 在 offscreen 文档里跑。

## 当前状态（2026-12-12）

- 已发布 **0.7.0**（0.7.0：收藏库页一键导入各平台收藏、上手引导和进度、收藏库搜正文、AI 讲解预设、适配 X 新前端；
  0.6.2：`_locales` 和第三方许可证，为上架商店；0.6.1：YouTube、X、GitHub、TikTok 做到「完整」；
  0.6：卡片只用当前平台的收藏；0.5：可选 AI 讲解；0.4：抖音、TikTok、GitHub），见 `docs/history.md`。
  Release 提供 `lite` 与 `with-model` 两个扩展包、三平台后端、`SHA256SUMS.txt`。
- **本地**：`G:\ChekhovsGun` 有 clone（2026-12-12 拉回来做 0.7.0）；没有的话从 GitHub 重新 clone，按「常用命令」装依赖、拉模型。
- **首次导入**：收藏库页按 recipe 的 `favorites.start` / `named` / `via` / `how` 给每个平台一个导入按钮；后台按标签页 id
  在 `chrome.storage.session` 的 `importTabs` 记意图，内容脚本的 `followImport()` 跟到列表页后自动扫。加新平台的收藏夹扫描时
  这四个字段一起配好，`via` 只做「已登录用户从入口到自己列表」这一跳，并在真实页面上核对。
- **Edge 加载项商店**：2026-12-10 提交 0.6.2，审核中（最长 7 个工作日；0.7.0 还没传，截图已按 0.7.0 重画；商店版扩展 ID 和后台的坑见
  `docs/store/README.md`）。上架资料（每页填什么、审核说明）在 `docs/store/README.md`，图片在
  `docs/assets/store/`，隐私政策是根目录的 `PRIVACY.md`。上传的是 Release 里的 with-model 包，原样上传。
  开发者账号要用户本人用个人 Microsoft 账号或 GitHub 注册（学校 / 工作账号不行）。商店上线前 README 不放商店链接。
  商店的语言页由包里的 `_locales` 决定（`zh_CN` 默认、`en`），manifest 的名字和简短描述在各自的 `messages.json` 里。
- 2026-12 在已登录的浏览器里把每个站点读过一遍、真点过收藏并撤销（公众号除外：没有可用的文章链接）。
  收藏按钮自动收：B 站、知乎、小红书 / rednote、抖音、TikTok（视频页、推荐流、主页点开的弹层）、GitHub（仓库页和
  列表里的 Star）、掘金、CSDN（这两个先弹选择框，等两分钟）、YouTube（勾选播放列表、「保存到稍后观看」，视频卡片上也行）、
  X（书签，推文页和时间线；2026-12-12 X 换了新前端，规则按新 DOM 改了、只读核对过，书签真点和书签页扫描待用户授权再测）；
  收藏夹扫描：B 站、知乎、小红书「收藏」、抖音收藏、TikTok Favorites、GitHub Stars、
  YouTube 播放列表、X 书签（`/i/history`）。列表里的一条由 recipe 的 `savedItem` 认出。其余站点只有正文规则，走工具栏按钮。
- 评测（`eval/`，60 收藏 / 144 页面）：哈希版命中 55.0%、误弹 2.4%；模型版命中 71.7%、误弹 4.8%。
  `--titles`（每条收藏只剩标题，像扫描收来的）有自己的基线；真实收藏库（401 条，19 相关 / 21 无关页）
  的数字在 `eval/README.md`，只在本机跑（收藏库是用户的私人数据，不进仓库）。
- 可选 **AI 讲解**（0.5，设置页填自己的密钥、打开开关才生效，默认关；取代 0.4 的 AI 复核）：一次流式调用，
  第一行 `相关：…；可讲：…` 决定卡片弹哪几条（候选来自 `Retriever.relateCandidates`），之后是讲解，经
  `chrome.runtime.connect` 的 "explain" 端口推给卡片，约 300 字封顶（`engine/explain.js`）。只存了标题的
  B 站 / 小红书收藏讲之前现场取原文，YouTube 取简介，GitHub 取 README（`engine/enrich.js`），存在 `filled:<id>`，
  **不进索引**（进了会稀释覆盖率）。
  按模型的请求参数（deepseek-chat 温度 0.3、Claude effort medium）在 `engine/llm.js`，都是量出来的。补全时站点给的
  作者一起存下（扫描来的收藏没有作者）。失败退回原结果；只在开着时持有服务商域名权限。数字和取舍见 `eval/README.md`、
  `docs/history.md` 的 v0.5.0。
- 门槛：哈希 0.33，模型 0.40，库满 15 条才弹；主动搜索共用置信度门槛，但不受 15 条限制。
- **平台隔离（0.6）**：卡片和 AI 讲解的候选只用当前平台的收藏（`samePlatform` / `same_platform`），主动搜索搜全部。
  平台由 `platformOf(source, url)` / `platform_of` 认（`web` 下的旧收藏按网址认回），过滤在 `denseScan` /
  `lexicalSearch` 截取候选之前做；评测的 `samePlatform` 基线由 `--gate` 一起检查。
- 测试：`npm test` 373 项全过；`pytest` 474 项通过、3 项 strict xfail（跨语言用例）。
- 后端 LLM 请求体（`llm/explain.py` 的 `request_body`）和扩展 `engine/llm.js` 用同一套规则：OpenAI 自家地址和
  o 系列 / GPT-5 用 `max_completion_tokens`，推理模型不发温度。改一边要改另一边。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `extension/core/` | 纯 JS 检索核心：分词、分块、BM25、哈希向量、RRF、置信度、URL 身份、深链接 |
| `extension/engine/` | `local.js`（IndexedDB + 核心）、`remote.js`（后端）、`federate.js`（结果融合）、`embed-proxy.js` |
| `extension/platform/idb.js` | 唯一的存储实现；以后换平台只换这一个文件 |
| `extension/background.js` | service worker：消息路由、冷却、静音、模型引导 |
| `extension/content.js` + `recipes.js` | 站点规则、收藏按钮监听、收藏夹扫描、卡片（closed shadow root） |
| `extension/popup.*` / `options.*` / `library.*` | 工具栏、设置页、收藏库页；共用 `extension/ui.css`（颜色、字号、组件） |
| `extension/offscreen.*` | 持有语义模型 |
| `chekhovsgun/` | Python 后端：`rag/`（检索）、`adapters/`（YouTube、B 站、本地文件）、`server/`（FastAPI 路由 + 仪表盘；`guard.py` 做 Host / Origin 检查）、`cli.py`、`http.py`（SSRF 防护） |
| `tests/` | pytest；`test_relevance*.py` 是检索黄金集 |
| `extension/test/` | node:test；`fixtures-*.json` 由 Python 生成 |
| `eval/` | 相关性评测数据、`baseline.json`、生成脚本和说明 |
| `scripts/` | `gen_fixtures.py`、`fetch-model.mjs`、`build-extension.mjs`、`eval-relevance.mjs`、`benchmark.py`、`readme_figures/`、`store_figures/`（商店图片和审核用收藏库）、`licenses/`（随包的第三方许可证原文） |
| `docs/` | 架构、平台接入笔记、设计记录、版本历史、README 与商店配图、`store/`（商店上架资料）、`assets/film/`（宣传片成片和封面） |
| `promo/` | 宣传片的源：HTML 逐帧渲染、旁白、混音，见 `promo/README.md`（音乐不进仓库） |

## 常用命令

```bash
npm ci && npm test                                   # 扩展引擎测试，不需要浏览器
node scripts/eval-relevance.mjs --gate               # 哈希版评测 + 基线闸门（CI 也跑）
node scripts/eval-relevance.mjs --model --gate       # 模型版，需先拉模型
npm install --no-save --ignore-scripts @huggingface/transformers@3.7.2 && npm run fetch-model
npm run build                                        # dist/chekhovsgun-<版本>-{lite,with-model}.zip

pip install -e ".[dev]" && pytest -q
python scripts/gen_fixtures.py && git diff --exit-code extension/test/   # JS/Python 一致性
uvx ruff@latest check chekhovsgun tests scripts packaging                # CI 用最新 ruff
uv run --no-project --with playwright python scripts/readme_figures/render.py   # 重画 README 配图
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
  （`minConfidence` 0.33 / `minConfidenceNeural` 0.40 / `minLibraryItems` 15 / `minScoreRatio` 0.45）。
  选哪个门槛由 `confidenceFloor()` / `confidence_floor()` 按编码器签名是否以 `local-hash` 开头决定。
- **改检索先后都跑评测。** 数字变差不合入；变好就在同一个提交里更新 `eval/baseline.json`、
  `eval/README.md` 的结果表，以及 README 两个语言版本里的数字。
- **平台过滤只能放在截取候选之前**（`denseScan(…, sources)` / `lexicalSearch(…, sources)`），IDF 和底噪按全库算；
  在融合之后才过滤会让小平台的收藏被大平台挤出候选池。卡片路径必须传 `samePlatform: true`，搜索不传。
- **不要宣称跨语言能力。** 两种模式都只有 1/12。相关黄金用例是 strict xfail，修好时测试会提醒去掉标记。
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

- 界面文案用中文，口语、具体（「这个页面不再提醒」「不相关」「学完了」）；不加多余说明文字，
  不用等宽大写小标签。
- 界面只做浅色（`color-scheme: light`，不写深色主题）。颜色、字号、组件在 `extension/ui.css`；
  卡片在 closed shadow root 里、仪表盘由后端提供，各自带一份同样的取值，改一处要三处一起改。
  文字过 WCAG AA，焦点可见，360px 宽和 200% 缩放不出横向滚动；不加载任何远程字体或图片库。
- 状态值保持 `active` / `digested` / `muted`（API 与 CLI 标识符），只改显示文字。
- 重新同步不能覆盖用户标记：`upsert` 不碰 `status` / `user_tags` / `note`。

### 文档与配图

- README 有中英两版（`README.md` 为默认中文，`README.en.md`），改一边就改另一边。
  只做定点修改，不要整体重写。中文段落不要在两个汉字之间折行：GitHub 把换行渲染成空格，句中会多出空隙。
- 浏览器支持：Chromium 116+（`minimum_chrome_version`，`runtime.getContexts` 要 116）；Firefox / Safari 不支持。
  安装步骤里 Chrome 和 Edge 的按钮名不同，改之前从本机浏览器的 `Locales/zh-CN.pak` 里 grep 核对原文。
- 配图由 `scripts/readme_figures/` 从 HTML 渲染：只做浅色、不加角落小标注、能合并就合并。
  现在只有 hero / pipeline / retrieval 三张，每张中英各一，放在 `docs/assets/v2/`。
- 宣传片（75 秒，英文旁白）由 `promo/` 渲染，卡片样式直接读 `extension/content.js`；卡片、功能或 README 的说法变了，
  要核对台词并重渲。README 的封面链到 jsDelivr 上的 mp4（GitHub 文件页不能播放视频），中文版链烧了中文字幕的那个。
  另有给抖音、小红书、B 站的中文配音竖屏版（`render.mjs --cut zh`，台词在 `promo/voice/zh/`），用户看过觉得一般、暂不发
  （问题见 `docs/history.md`）；成片和封面不进仓库；
  片子里不出现这三个平台的名字（防站外引流）。改了 `lib.js`/`film.js` 要抽帧核对英文片没变。
- 仓库保持干净：不留过程文件、临时脚本；会话产物放仓库外。

### 发布

1. 版本号改 5 处：`extension/manifest.json`、`package.json`、`package-lock.json`（两处）、
   `pyproject.toml`、`chekhovsgun/__init__.py`。
2. 推 `vX.Y.Z` tag，`release.yml` 生成**草稿** Release（lite、with-model、三平台后端、`SHA256SUMS.txt`）。
   它先跑一遍 `ci.yml` 的全部检查、核对 tag 与 5 处版本号，再打包；Windows 包还要过一次模拟双击的冒烟测试。
3. 写好中文发布说明（下载哪个文件、安装步骤、主要变化）后手动发布。
4. 发布后从 GitHub 下载资产核对 SHA-256。工作流失败时先查原因，不要盲目重跑生成第二个草稿。
5. 模型 revision 钉在 `scripts/fetch-model.mjs`；升级模型要重跑模型版评测，换了运行时或模型也要换
   `scripts/licenses/` 里对应的许可证。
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
- 默认只读 DOM。真点收藏 / 书签 / 勾选播放列表要用户当次授权：挑没收藏过的内容，点完核对、立刻撤销。
  打开选择框看结构可以，看完关掉。点击判断（`savedState` / `clickSaved`）有 `recipes.test.js` 盯着，
  新站点的收藏按钮要先在真实页面上看清「点之前 / 点之后 / 取消」三种状态各长什么样。
- 扫描结果要和站点自己的数字对账：分页看页数，虚拟列表一屏一屏滚，带标签页的页面用 `scope` 只看可见面板。
- 直接从仓库的 `extension/` 加载的扩展，切分支就等于换了扩展代码；改完要在扩展页点刷新、再刷新网页。

### 测试扩展的坑

- Windows 版 exe 是 windowed 构建，双击启动时没有 stdout / stderr。从终端或 Bash 工具直接起它会继承句柄，
  测不出这类问题；要用 PowerShell 的 `Start-Process`（Release 工作流就这么测）。onefile 是两个进程，
  收尾用 `taskkill /T`。日志在数据目录的 `chekhovsgun.log`。

- 用 Playwright 加载扩展、覆盖文件后直接重启浏览器，Chrome 可能继续跑**旧版 service worker**，
  而 `getManifest().version` 已经显示新版本。验证升级时，要发一条只有新版才认识的消息来确认后台版本。
- 重建索引靠每分钟一次的 alarm，第一次触发要等约 60 秒；测覆盖率时等够时间再下结论。
- 截图 / 可访问性环境在仓库外（Playwright Chromium + 未打包扩展 + 仿站页面）。想连着看多张卡片，
  要把设置里的冷却设为 0：跨页面 5 分钟一张的间隔也跟着放开。在 Playwright 里调
  `chrome.runtime.reload()` 不稳定（扩展页会崩），验升级注入靠单元测试。
- 知乎对无头浏览器的匿名访问返回 JSON 反爬页；B 站对海外访问会把视频地址改成 `/zh-Hans/video/…`。
- 在用户自己的浏览器里换扩展代码：CDP 连上扩展的 service worker，先 `self.__cgDbg='old'` 再
  `chrome.runtime.reload()`，确认新 worker 没有这个标记才算换好；重载会关掉扩展自己的页面。
- 自动化工具（browser-use 等）会给标签页标题加标记；抖音视频页 HTML 里没有 `<title>`，标记会被读成标题、不弹卡。
  测卡片时从扩展的 service worker 用 `chrome.tabs.update` 打开页面，看 `chrome.storage.session` 的 `shots` / `explanations`。
- 在真实浏览器里测 AI 讲解：密钥只放在本机只听 127.0.0.1 的转发进程里，浏览器设置填占位符；测完删 `llmReview`、
  `filled:*`，交还 127.0.0.1 权限。
- TikTok 用 CDP 直接打开视频地址会被拦成 403；从主页网格点开（弹层模式）或在推荐流里测。X 的书签页在 `/i/history`。
- 抖音、TikTok 的标签页在后台不渲染；Edge 的「睡眠标签页」会冻结后台标签页，`executeScript` 卡住，
  重载扩展时的注入也落空。先激活标签页、刷新页面，再读。

### 提交

- 约定式提交（`fix(scope): …`、`feat`、`docs`、`test`、`build`），正文写原因。
- 结尾加 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`（Claude 提交时）。

## 已知问题与待办

- 0.3.3 打磨留下的（产品或架构决定）：service worker 冷启动后的第一次查询要全量载入索引
  （要持久化索引或放进 offscreen）；后端写入后下一次搜索全量重建索引（6k 条约数秒）；
  公众号 `/s/<短链>` 与 `/s?__biz=` 长链还是两条；跨页面弹出频率没有
  「分数明显更高可以插队」；Release 二进制没有签名；Linux GNOME 看不到托盘图标（用 `serve`）；
  其他扩展能调用本机 API（要固定扩展 ID 或共享口令）；仪表盘的视频缩略图从视频网站加载。
- 2026-12 全面审查留下的：JS 与 Python 的 URL 身份在 IDN、非 ASCII 路径、`.`/`..` 路径段、IPv6 主机上
  还可能不一致（多是 CLI 手敲的链接）；SSRF 检查和真正连接之间还有 DNS rebinding 的窗口；
  模型版评测闸门不在 CI 里跑；macOS 后端只有 arm64。
- AI 讲解：用 Opus 逐句核对，deepseek-chat 约一半讲解有一处细节走样（换词、跨段拼接、把关系说过头），Claude 好一些；
  「可讲」偶尔把预告、盘点也讲了；Claude 判断要 2–3 秒、首字约 7 秒。没配密钥的用户没有「是不是知识」的过滤。
  抖音只存了标题的收藏不补全（要签名请求；点收藏时会带上视频下的「章节要点」，扫描收来的没有）；YouTube 只补得到
  简介，字幕要播放器生成的 PO token，不去冒充客户端调内部接口。
  改提示词要重跑真实库和合成评测，见 `eval/README.md`。
- 跨语言提醒基本不工作（1/12）。可能方向：更大的多语言模型，或查询翻译；都要先过评测。
- 评审遗留（低优先级、有争议）：帖子只带评论、正文为空的重复采集会被当作「内容更少」，
  只刷新元数据，新评论进不来（`chekhovsgun/engine.py` 的 `_merge_capture`）。
- 收藏夹扫描拿不到网站自己不再返回的条目（已删除、私密）；独立模式不在后台抓正文。
- 知乎有 `/answer/<id>` 短链，身份是 `<id>`，和 `/question/X/answer/<id>` 的 `X-<id>` 不同；
  收藏夹和回答页用的都是长链，暂不迁移已有数据。
- Medium 自有域名的专栏、公众号没有核对过；公众号、微博、简书、Reddit、Stack Overflow、Medium 没挂收藏按钮。
- 站点有可读 id 之前收的页面（GitHub、抖音、TikTok 在 0.4 之前）还存在哈希地址或 `web` 下：relate 在这一页上
  把它排除、平台隔离按网址认回平台，但没有迁移，同一页再收一次会多一条。要根治得在升级时按 `identifyUrl` 重新编号。
- GitHub Stars 扫描会比页面计数多出本人的私有仓库；抖音 / TikTok 扫描要标签页可见。
- 扩展 ID 跟着解压目录走（manifest 没有 `key`），见上面发布规则第 6 条。
- B 站 SESSDATA 约一个月过期，YouTube OAuth token 一小时过期，需要用户自己续。
- 评测是合成数据，60 个正例，一页约 1.7 个百分点；只适合比较前后，不是线上指标。
