# Edge 加载项商店上架资料

Partner Center 里每一页要填的内容都在这里，更新版本时照抄或按需改。商店文案里**不能提别的浏览器**（Edge 开发者政策 1.1.2），
也**不要罗列网站名或服务商名**，同一个词不要反复出现（Chrome 会按「关键字垃圾内容」拒绝，见文末）。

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
| 在架版本 | 0.10.0（2026-12-25 提交，2027-01-01 核实已上线）；之前在架的是 0.7.0 |

更新版本：Extension overview 点「Update」→ Packages 上传新包 → Store listings 改文字和截图 → Publish 页重填审核说明再提交。审核期间旧版本照常在线。

## 后台的几个坑

- 图片一选好就上传并保存，文字要点「Save draft」才保存。传完图片后页面偶尔会自己跳到 Properties：回到 Store listings 再点进去，已经传好的图片还在，没保存的文字会丢。
- 换成语言不同的包（比如加了 `_locales`），商店页按新包的语言重建，旧语言页的文字和图片都没了，要重填。
- 每次提交都要重新填 Notes for certification（不到 2000 字符），下面那段是 1974 个字符，加内容要先删别的。
- 搜索词输入框第一次点击偶尔没拿到焦点，填完核对一遍是不是 7 个。
- 刚上线时商店搜索搜不到（2026-12-15 上线当天，搜名字、中英文搜索词在各市场都是 0 条），详情页链接照常能打开。索引要等一阵，社区说法约两周，官方没给时间。核对用接口 `https://microsoftedge.microsoft.com/addons/v4/getfilteredorderedsearch?hl=zh-CN&gl=SG&filteredCategories=Edge-Extensions&sortBy=Relevance&pgNo=1&Query=ChekhovsGun`，看 `extensionList` 里有没有本扩展的 CRX ID。在这之前推广一律给详情页链接。
- 一个版本在审核时不能再发新的（「Your extension is in-review」）：先在 Extension overview 点「Cancel submission」，等 5–10 分钟刷新，再发新版本。新版本的包、文字和截图可以先存成草稿，撤回不影响它：先传包，再撤回，空档最短（2026-12-24 实际约 4 分钟就能提交）。语言没变的包不用重填商店页。
- 换完图片也要再点一次「Save draft」，不然离开页面会弹「离开此网站」。Privacy 页的「Save & Continue」在页面最上面，改完滚回去点，跳到 Store listings 才算存上。
- 功能多了联网请求，权限理由、两种语言的介绍、审核说明要一起改：填的内容必须和 `PRIVACY.md` 一致（0.10.0 差点漏掉「取字幕」）。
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

> Resurface pages the user saved on websites: when the user later views related content, show a small card listing their own matching saves, and let them search those saves. By default everything is stored and processed locally in the browser.

**Permission justification**

| 权限 | 理由 |
| --- | --- |
| storage | Settings, muted pages, which cards were already shown and cooldowns. |
| unlimitedStorage | The user's library (saved pages' text passages and their vectors) lives in IndexedDB and grows past the default quota. |
| activeTab | Saving the current page from the toolbar button on sites without a built-in reader; access is granted only for that click. |
| scripting | Injecting the content script into tabs that were already open when the extension was installed or updated, and reading the current page when the user saves it from the toolbar. |
| offscreen | Runs the bundled on-device sentence-embedding model (ONNX Runtime WebAssembly) in an offscreen document, because the service worker cannot keep it loaded. |
| alarms | Periodic local re-indexing of the library after an import or once the model has loaded. |
| Host permissions (the listed sites) | On these sites the content script notices when the user presses the site's own save / bookmark / star button, reads the item page the user opened (title, author, description or body) to save it, and decides locally whether to show the reminder card (on the site's own search results page, from the words in its address). When the user asks to import a favourites list, it reads it from the page or asks the site for it with the user's own signed-in session. When the user saves a video, when the card lists a saved one, or when the user presses "Get subtitles" in the library, it asks that video's own site for its subtitles or description with the user's own signed-in session, once per video, to link to the right second and to let the user search what is said. What it reads is kept in the browser and never reaches the developer. It goes to someone else only if the user turns on AI explanations with their own provider and key (off by default); the text of a save that has only a title is then first fetched from the site it was saved on. |
| Optional host permissions | `http://127.0.0.1/*`, `http://localhost/*`: only if the user turns on the optional companion program running on their own computer. `https://*/*`: requested at runtime for the single AI provider origin the user enters when they turn on optional AI explanations, and released when they turn it off. |

**Remote code**：No, I am not using remote code.

**Data usage**：只勾 *Website content*。说明：只有用户自己打开可选的 AI 讲解并填了自己的密钥后，才把当前页面的平台 / 标题 / 作者 / 标签 / 简介，和最多 5 条候选收藏的标题 / 作者 / 匹配段落发给用户选的服务商；开发者不收集任何数据。三项 certify 全部勾选。

**Privacy policy URL**：https://github.com/JaspinXu/ChekhovsGun/blob/main/PRIVACY.md

## Store listings

两种语言：中文（简体）、English。Partner Center 只给包里 `_locales` 有的语言开页面（`extension/_locales/zh_CN`、`en`），简短描述取自各自 `messages.json` 的 `extensionDescription`。图片：logo `logo.png`；小宣传图 `tile-<语言>.png`；截图按顺序 `card`、`search`、`library`、`privacy`（各语言用自己的那一套）。

### 中文（简体）

**Description**

```text
你只需要收藏。

刷到一个讲得特别好的视频、一条写得特别透的回答，点了收藏，然后就再也没打开过。ChekhovsGun 把这件事反过来：你照常点网站自己的「收藏」，它把那一页收进本地；之后你刷到相关内容时，右下角弹出一张卡片「你收藏过 N 条相关的」，点一下，帖子滚动到讲这件事的那一段并高亮；视频打开，有字幕或章节时直接从讲这件事的那一秒开始。

【主要功能】
• 不用换习惯：在支持的视频、问答、社区和代码网站上，照常按网站自己的按钮，这一页就存到本机；其他网页点工具栏图标存。支持哪些网站，见项目主页。
• 把以前攒下的也带进来：在收藏库页选一个网站，以前存的一次收完，告诉你进来几条，再从里面挑两条相关的，让你马上看一次提醒长什么样（有的网站会打开你的列表，自动往下翻）。
• 提醒不打扰：卡片只列当前网站的内容；看完点「学完了」，它就不再出现。
• 搜东西时也会告诉你：在支持的网站里搜索，要是早就收藏过，结果页上直接弹出来，不用再找一遍。
• 每天翻一条旧的：弹窗和收藏库页上放着今天这一条，往年今天收的优先。它只待在那里，不推送。
• 想找时能找到：标题、作者、正文里的一句话都能搜，不分网站；有字幕的视频（目前支持部分网站），搜一句里面说过的话，直接跳到那一秒。
• 自己掌握数据：按待看 / 已学完筛选，随时导出备份、导入恢复。
• 可选 AI 讲解（默认关）：填上你自己的 API 密钥，卡片弹出时把相关内容现场讲一遍。

【隐私】
内容和索引只存在你电脑上的浏览器里，检索和语义模型都在本机运行。不用注册账号，没有遥测。收藏视频、卡片上出现收藏过的视频、或你点「收字幕」时，会用你自己的登录状态向那个网站取它的字幕或简介，用来找到那一秒、供你搜索，取回的也只存在本机。只有你自己打开 AI 讲解时，才会把当前页面的平台、标题、作者、标签、简介（帖子是正文开头），和匹配到的收藏的标题、作者、段落发给你选的服务商，不发网址。

【说明】
• 存满 15 条之后卡片才开始弹，免得内容太少时乱打扰；搜索从第一条起就能用。
• 界面有中文和英文，默认跟随浏览器，设置里可以切换。
• 开源，支持的网站名单和使用说明：https://github.com/JaspinXu/ChekhovsGun
```

**Search terms**：收藏夹、稍后再看、收藏提醒、知识管理、B站收藏、学习工具、书签

### English

**Description**

```text
Just save it.

You find a great video or a brilliant answer, hit save, and never open it again. ChekhovsGun turns that around: you keep pressing the site's own save button as usual, and it keeps that page on your computer. Later, when you scroll onto something related, a card appears in the corner: "You saved N related things". One click scrolls a post to the exact passage and highlights it, or opens the video, at the exact second when it has subtitles or chapters.

Features
• No new habit: on supported video, Q&A, community and code sites you press the site's own button as usual, and the page is kept on your computer. Anywhere else, use the toolbar icon. The project page lists the supported sites.
• Start with what you already have: pick a site on the library page and what you saved there comes in at once (on some sites it opens your list and scrolls through it). It tells you how many arrived, then picks two related ones so you can see a reminder right away.
• Quiet reminders: a card shows only items from the site you are on; press "Got it" on one and it stops coming back.
• It answers your searches too: look for something on a supported site and, if you already saved it, the card shows up on the results page.
• One old save a day: the popup and the library page show something you saved long ago, starting with this day in earlier years. It waits there and never notifies.
• Find it when you need it: search titles, authors or any sentence in the text, across all sites. For videos with subtitles (on some sites), search a sentence someone said and open it at that second.
• Your data stays yours: filter by status, export a backup, import it again.
• Optional AI explanations (off by default): with your own API key, the card explains the related items on the spot.

Privacy
The library and its index stay in the browser on your computer; search and the semantic model run locally. No account, no telemetry. When you save a video, when a card lists one, or when you press "Get subtitles", the extension asks that site for its subtitles or description with your own signed-in session, to find the right second and make it searchable; what it gets stays on your computer too. Only if you turn on AI explanations are the page's platform, title, author, tags and description (for a post, the start of its text), and the titles, authors and passages of matching saves, sent to the provider you chose; links are never sent.

Good to know
• The card starts appearing once the library holds 15 items, so a nearly empty one does not bother you with bad guesses; search works from the first.
• The interface is in English and Chinese. It follows your browser, and you can switch it in the settings.
• Open source, with the list of supported sites: https://github.com/JaspinXu/ChekhovsGun
```

**Search terms**：bookmarks, watch later, read later, saved posts, bookmark reminder, knowledge management, bilibili

## Notes for certification

```text
ChekhovsGun reminds users of pages they saved earlier. The interface follows the browser's language (English or Simplified Chinese); the labels below are the English ones. No account, login or API key is needed to test it.

1. Reminder card. It appears only once the library holds 15 saves, so we provide a test library:
   a. Download https://raw.githubusercontent.com/JaspinXu/ChekhovsGun/main/docs/store/review-library.json (17 public GitHub repos).
   b. Click the toolbar icon, then "Library", then "Import backup", and choose the file. It reports "17 added".
   c. Wait about a minute while the on-device model indexes them.
   d. Open https://github.com/huggingface/transformers.js . Within a few seconds a card appears at the bottom right: "You saved N related things", with the saved repository and passage. "Got it" = done, "Not related" and "No reminders here" = nothing more on this page.
2. Saving: on any article page, click the toolbar icon, then "Save to ChekhovsGun".
3. Search: click the toolbar icon and type in "Search your saves", e.g. "onnx".
4. The site buttons on the library page import the user's own favourites and need a signed-in account on that site; not needed for review.
5. "AI explanation (optional)" in the settings is off by default and needs the user's own API key; not needed for review.
6. When the user saves a video, when a card lists a saved one, or when the user presses "Get subtitles" in the library, the extension asks that video's site for its subtitles or description, to link to the right second and to search what is said.

Bundled: vendor/ort.wasm.min.mjs and vendor/ort-wasm-simd-threaded.mjs / .wasm are unmodified files from npm onnxruntime-web 1.22.0 (MIT). models/bekko-a8m is converted from hotchpotch/bekko-embedding-v1-a8m (MIT) on Hugging Face by scripts/model/convert.py in the source repository. License texts: vendor/LICENSE-onnxruntime-web.txt, models/bekko-a8m/LICENSE.txt. No code is loaded remotely; 'wasm-unsafe-eval' in the CSP is only for this local WebAssembly. Source code: https://github.com/JaspinXu/ChekhovsGun
```

## Chrome 应用商店（0.10.0 在架，0.11.0 审核中）

0.8.3 于 2026-12-24 提交，当天被退回：违规代码 Yellow Argon，「产品说明中有过多关键字」，引用的是介绍里那串网站名（中英文各一句）。
只有这一条，代码、权限和账号都没问题。上面的介绍已改成不列网站名，名单留给项目主页；同一天连同 0.9.0 的包重新提交，之后又撤回换成 0.9.1、0.10.0。0.10.0 于 2026-12-25 提交，2027-01-01 核实已上线。扩展 ID `gbhalclhhjeddoiflkfkijlhafihgcfp`，商店地址 <https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp>。因为用了多个网站的主机权限，后台提示可能要深入审核，更新版本时留出时间。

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

0.11.0 于 2027-01-01 提交：换包，两种语言的截图各换四张，小宣传图换成新的 `tile-zh.png`，文字没动；通过后自动发布。

审核中要换包：商品详情页右上角「⋮」→「取消审核」（变回草稿，填过的都在）→ 文件包页「上传新的软件包」→ 刷新到显示新版本号 → 商品详情页「提请审核」。

后台的坑：Test instructions 最多 500 字符，点了「修改」才能输入，写的按钮名要和新版一致（0.10.0 起是「Import backup」）；上传包后可能报「这个应用已在等待上传」，刷新一下，包其实已经传上了；
删截图有一个「移除」确认框；图片一张一张传，传完核对顺序和张数。最少留一张：先传新的第一张，再从头删旧的，再传后三张（删了以后剩下的图不重新编号，按位置认，别按名字认）。图片传完自动存，「保存草稿」变灰就是存好了；每种语言各有一套，在页面最上面切换。

**Test instructions**

```text
The interface follows the browser's language (English or Chinese). No login needed.
1. Download https://raw.githubusercontent.com/JaspinXu/ChekhovsGun/main/docs/store/review-library.json
2. Toolbar icon > Library > Import backup, choose the file: 17 added.
3. Wait a minute for local indexing.
4. Open https://github.com/huggingface/transformers.js : a card appears at the bottom right.
AI explanations are optional and need the user's own key. No remote code; the WebAssembly is bundled.
```

README 和落地页两家都指向商店；解压版用户换过去的步骤在 README 的「从手动装的换到商店版」。
