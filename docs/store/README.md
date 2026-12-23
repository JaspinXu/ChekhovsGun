# Edge 加载项商店上架资料

Partner Center 里每一页要填的内容都在这里，更新版本时照抄或按需改。商店文案里**不能提别的浏览器**（Edge 开发者政策 1.1.2）。

- 后台：<https://partner.microsoft.com/dashboard/microsoftedge/overview>（要用个人 Microsoft 账号或 GitHub 登录，学校 / 工作账号不能注册）。
- 上传的包：Release 里的 `chekhovsgun-<版本>-with-model.zip`，原样上传，先按 `SHA256SUMS.txt` 核对。包里不能有 `key`、`update_url`。
- 图片：`docs/assets/store/`，由 `scripts/store_figures/render.py` 生成（真实扩展界面 + 演示收藏库，不用任何人的真实收藏）。
- 给审核员的收藏库：`docs/store/review-library.json`，由 `scripts/store_figures/review.py` 生成；同一个脚本会把要上传的包解压后加载、导入这个文件、打开测试页，确认卡片会弹。每次提交前跑一遍：

  ```bash
  uv run --no-project --with playwright python scripts/store_figures/review.py <解压后的 with-model 包目录>
  ```

## 商店里的这个扩展

| 项 | 值 |
| --- | --- |
| Store ID | 0RDCKBHJ352R |
| CRX ID（商店版的扩展 ID） | ooppfjehdnakmggegiljfjnpeohedkgg |
| 商店地址 | <https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg> |
| 上线 | 0.6.2，2026-12-10 提交，2026-12-15 上线 |
| 在架版本 | 0.7.0（2026-12-15 提交，2026-12-23 核对已上线）；0.8.0 到 0.8.2 跳过，0.8.3 于 2026-12-24 提交，审核中（最多 7 个工作日） |

更新版本：Extension overview 点「Update」→ Packages 上传新包 → Store listings 改文字和截图 → Publish 页重填审核说明再提交。审核期间旧版本照常在线。

## 后台的几个坑

- 图片一选好就上传并保存，文字要点「Save draft」才保存。传完图片后页面偶尔会自己跳到 Properties：回到 Store listings 再点进去，已经传好的图片还在，没保存的文字会丢。
- 换成语言不同的包（比如加了 `_locales`），商店页按新包的语言重建，旧语言页的文字和图片都没了，要重填。
- 每次提交都要重新填 Notes for certification（不到 2000 字符），下面那段是 1963 个字符，加内容要先删别的。
- 搜索词输入框第一次点击偶尔没拿到焦点，填完核对一遍是不是 7 个。
- 刚上线时商店搜索搜不到（2026-12-15 上线当天，搜名字、中英文搜索词在各市场都是 0 条），详情页链接照常能打开。索引要等一阵，社区说法约两周，官方没给时间。核对用接口 `https://microsoftedge.microsoft.com/addons/v4/getfilteredorderedsearch?hl=zh-CN&gl=SG&filteredCategories=Edge-Extensions&sortBy=Relevance&pgNo=1&Query=ChekhovsGun`，看 `extensionList` 里有没有本扩展的 CRX ID。在这之前推广一律给详情页链接。
- 截图不能原地替换：删掉（悬停后点垃圾桶，再 Confirm）再「Add Image」，新图排在最后。换中间几张时，把它们和后面的都删掉，按顺序重新加。

## Properties

| 字段 | 填写 |
| --- | --- |
| Category | Productivity |
| Website | https://jaspinxu.github.io/ChekhovsGun/ |
| Support contact | https://github.com/JaspinXu/ChekhovsGun/issues |
| Mature content | 不勾 |

## Privacy

**Single purpose**

> Resurface pages the user saved on websites: when the user later views related content, show a small card listing their own matching saves, and let them search those saves. Everything is stored and processed locally in the browser.

**Permission justification**

| 权限 | 理由 |
| --- | --- |
| storage | Settings, muted pages, which cards were already shown and cooldowns. |
| unlimitedStorage | The user's library (saved pages' text passages and their vectors) lives in IndexedDB and grows past the default quota. |
| activeTab | Saving the current page from the toolbar button on sites without a built-in reader; access is granted only for that click. |
| scripting | Injecting the content script into tabs that were already open when the extension was installed or updated, and reading the current page when the user saves it from the toolbar. |
| offscreen | Runs the bundled on-device sentence-embedding model (ONNX Runtime WebAssembly) in an offscreen document, because the service worker cannot keep it loaded. |
| alarms | Periodic local re-indexing of the library after an import or once the model has loaded. |
| Host permissions (the listed sites) | On these sites the content script notices when the user presses the site's own save / bookmark / star button, reads the item page the user opened (title, author, description or body) to save it, decides locally whether to show the reminder card, and reads a favourites list when the user asks to import it. Nothing is sent anywhere. |
| Optional host permissions | `http://127.0.0.1/*`, `http://localhost/*`: only if the user turns on the optional companion program running on their own computer. `https://*/*`: requested at runtime for the single AI provider origin the user enters when they turn on optional AI explanations, and released when they turn it off. |

**Remote code**：No, I am not using remote code.

**Data usage**：只勾 *Website content*。说明：只有用户自己打开可选的 AI 讲解并填了自己的密钥后，才把当前页面的标题 / 简介和匹配到的收藏段落发给用户选的服务商；开发者不收集任何数据。三项 certify 全部勾选。

**Privacy policy URL**：https://github.com/JaspinXu/ChekhovsGun/blob/main/PRIVACY.md

## Store listings

两种语言：中文（简体）、English。Partner Center 只给包里 `_locales` 有的语言开页面（`extension/_locales/zh_CN`、`en`），简短描述取自各自 `messages.json` 的 `extensionDescription`。图片：logo `logo.png`；小宣传图 `tile-<语言>.png`；截图按顺序 `card`、`search`、`library`、`privacy`（各语言用自己的那一套）。

### 中文（简体）

**Description**

```text
你只需要收藏。

刷到一个讲得特别好的视频、一条写得特别透的回答，点了收藏，然后就再也没打开过。ChekhovsGun 把这件事反过来：你照常点网站自己的「收藏」，它把那一页收进本地；之后你刷到相关内容时，右下角弹出一张卡片「你收藏过 N 条相关的」，点一下，视频直接跳到讲这件事的那一秒，帖子滚动到并高亮讲这件事的那一段。

【主要功能】
• 点收藏就收：在 B 站、YouTube、知乎、小红书、抖音、TikTok、GitHub、X、掘金、CSDN 上点网站自己的收藏、稍后再看、书签或 Star，就自动收进来；其他网页点工具栏按钮收。
• 一键导入已有的收藏：在收藏库页点一个平台，它会打开你在那里的收藏夹，自动往下翻着收；也可以在任意收藏夹页面点一下扫描。
• 刷到相关内容时提醒：卡片只列当前平台收藏过的；看完点「学完了」，它就不再来烦你。
• 主动搜索：所有平台的收藏一起搜，从第一条收藏起就能用。
• 收藏库：按标题、作者、收藏夹搜，也能搜正文里讲过的一句话；按待看 / 已学完筛选，可以导出备份、导入恢复。
• 可选 AI 讲解（默认关）：填上你自己的密钥（OpenAI 兼容接口如 DeepSeek、通义、Kimi，或 Claude），卡片弹出时让 AI 把相关的收藏现场讲一遍。

【隐私】
收藏和索引只存在你电脑上的浏览器里，检索和本地语义模型（multilingual-e5-small）都在本机运行。不用注册账号，没有遥测。只有你自己打开 AI 讲解时，才会把当前页面的标题、简介和匹配到的段落发给你选的服务商，不发网址。

【说明】
• 收藏满 15 条之后卡片才开始弹，免得收藏太少时乱打扰；搜索从第一条起就能用。
• 界面为简体中文。
• 开源项目：https://github.com/JaspinXu/ChekhovsGun
```

**Search terms**：收藏夹、稍后再看、收藏提醒、知识管理、B站收藏、学习工具、书签

### English

**Description**

```text
Just save it.

You find a great video or a brilliant answer, hit save, and never open it again. ChekhovsGun turns that around: you keep pressing the site's own save button as usual, and it keeps that page on your computer. Later, when you scroll onto something related, a card appears in the corner, "你收藏过 N 条相关的" (you saved N related items). One click jumps a video to the exact second, or scrolls a post to the exact passage and highlights it.

Features
• Saving is the site's own save button: on Bilibili, YouTube, Zhihu, Xiaohongshu, Douyin, TikTok, GitHub, X, Juejin and CSDN, saving, Watch later, bookmarking or starring brings the page in. Anywhere else, use the toolbar button.
• Bring in what you already saved: pick a platform on the library page and it opens your favourites there and scrolls through them for you; or click scan on any favourites page.
• Reminders while you browse: a card lists your saves from the same platform; mark one as done and it stops coming back.
• Search everything you saved, across platforms, from your first save on.
• A library page to search by title, author, folder or any sentence in the text, filter by status, with export and import.
• Optional AI explanations (off by default): with your own key for an OpenAI-compatible API or Claude, the card can explain the related saves on the spot.

Privacy
Your saves and their index stay in the browser on your computer; retrieval and the on-device semantic model (multilingual-e5-small) run locally. No account, no telemetry. Only if you turn on AI explanations are the page's title and description and the matched passages sent, to the provider you chose; addresses are never sent.

Good to know
• The card starts appearing once you have 15 saves, so a small library does not nag you; search works from the first save.
• The interface is in Simplified Chinese.
• Open source: https://github.com/JaspinXu/ChekhovsGun
```

**Search terms**：bookmarks, watch later, read later, saved posts, bookmark reminder, knowledge management, bilibili

## Notes for certification

```text
ChekhovsGun reminds users of pages they saved earlier. The interface is in Simplified Chinese; key labels are translated below. No account, login or API key is needed to test it.

1. Reminder card. It appears only once the library holds 15 saves, so we provide a test library:
   a. Download https://raw.githubusercontent.com/JaspinXu/ChekhovsGun/main/docs/store/review-library.json (17 public GitHub repos).
   b. Click the toolbar icon, then "收藏库" (Library), then "导入" (Import), and choose the file. It reports "导入完成：新增 17 条" (17 added).
   c. Wait about a minute while the on-device model indexes them.
   d. Open https://github.com/huggingface/transformers.js . Within a few seconds a card appears at the bottom right: "你收藏过 N 条相关的" (you saved N related items), with the related saved repository and passage. "学完了" = mark as done, "不相关" = not related, "这个页面不再提醒" = stop reminding on this page.
2. Saving: on any article page, click the toolbar icon, then "收进 ChekhovsGun" (save to ChekhovsGun).
3. Search: click the toolbar icon and type in "搜索你的收藏" (search your saves), e.g. "onnx".
4. The platform buttons on the library page import the user's own favourites and need a signed-in account on that site; not needed for review.
5. AI explanations (Settings, "AI 讲解（可选）") are optional, off by default and need the user's own API key; not needed for review.

Bundled, unmodified: vendor/transformers.min.js and vendor/ort-wasm-simd-threaded.jsep.mjs / .wasm come from npm @huggingface/transformers 3.7.2 (Apache-2.0; includes ONNX Runtime Web, MIT). models/multilingual-e5-small is the quantized ONNX export of intfloat/multilingual-e5-small (MIT) from Hugging Face Xenova/multilingual-e5-small@761b726dd34fb83930e26aab4e9ac3899aa1fa78. License texts: vendor/LICENSE-*.txt, models/multilingual-e5-small/LICENSE.txt. No code is loaded remotely; 'wasm-unsafe-eval' in the CSP is only for this local WebAssembly. Source code: https://github.com/JaspinXu/ChekhovsGun
```

## Chrome 应用商店（审核中）

0.8.3 于 2026-12-24 提交，状态「待审核」，通过后自动公开。扩展 ID `gbhalclhhjeddoiflkfkijlhafihgcfp`（通过后的商店地址是 <https://chromewebstore.google.com/detail/gbhalclhhjeddoiflkfkijlhafihgcfp>）。因为用了多个网站的主机权限，后台提示可能要深入审核，最长几个星期。

后台：<https://chrome.google.com/webstore/devconsole>。开发者账号要用户本人注册（一次性 5 美元、两步验证）。上传同一个 with-model 包；
描述、单一用途、权限理由、隐私政策网址都用上面的，下面只写不一样的。

| 项 | 填写 |
| --- | --- |
| Store icon | `extension/icons/icon128.png`（要 128×128，不是上面的 `logo.png`） |
| Screenshots | 各语言四张，按 `card`、`search`、`library`、`privacy` 的顺序（1280×800） |
| Small promo tile | 不分语言，只能放一张：`tile-zh.png` |
| Homepage / Support URL | https://jaspinxu.github.io/ChekhovsGun/ 、 https://github.com/JaspinXu/ChekhovsGun/issues |
| Data usage | Website content、Web history、Authentication information。Chrome 的说明写明只在本机处理的也要披露：收藏库里有网址和时间，AI 讲解的密钥存在本机 |
| Trader | 免费、个人开源时按 Non-trader；开始收费前要重新判断（Trader 的姓名、地址、电话会公开） |

**Test instructions**

```text
Interface is in Simplified Chinese. No login needed.
1. Download https://raw.githubusercontent.com/JaspinXu/ChekhovsGun/main/docs/store/review-library.json
2. Toolbar icon > 收藏库 (Library) > 导入 (Import), choose the file: 17 items added.
3. Wait about 1 minute for local indexing.
4. Open https://github.com/huggingface/transformers.js : a reminder card appears at the bottom right.
AI explanations are optional and need the user's own key. No remote code; the WebAssembly is bundled.
```

上架后要做：README 和落地页的 Chrome 按钮改指商店；写清解压版用户怎么换过去（导出 → 装商店版 → 导入 → 核对条数 → 再移除解压版）。
