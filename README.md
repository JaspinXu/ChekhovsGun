<div align="center">

<h1><a href="https://jaspinxu.github.io/ChekhovsGun/"><img src="packaging/icon.svg" width="76" height="76" align="absmiddle" alt=""></a>&ensp;ChekhovsGun</h1>

**你只管收藏。该看的时候，它自己回来。**

**简体中文** · [English](README.en.md)

<a href="https://jaspinxu.github.io/ChekhovsGun/"><picture><source media="(max-width: 600px)" srcset="docs/assets/v2/hero-zh-phone.webp"><img src="docs/assets/v2/hero-zh.webp" alt="点一下视频下面的收藏；三个月后你刷到另一个相关的视频，收藏过的那一条自己弹出来，一键跳到讲这件事的那一秒" width="100%"></picture></a>

<h3>
<a href="https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg">装到 Edge</a>&emsp;
<a href="https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp">装到 Chrome</a>&emsp;
<a href="https://jaspinxu.github.io/ChekhovsGun/">先在网页上玩一下</a>
</h3>

<p>
<a href="https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fooppfjehdnakmggegiljfjnpeohedkgg&amp;query=%24.version&amp;prefix=v&amp;label=Edge%20%E5%95%86%E5%BA%97&amp;color=0b5a8a&amp;style=flat-square" alt="Edge 商店里的版本"></a>
<a href="https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp"><img src="https://img.shields.io/chrome-web-store/v/gbhalclhhjeddoiflkfkijlhafihgcfp?label=Chrome%20%E5%95%86%E5%BA%97&amp;color=0b5a8a&amp;style=flat-square" alt="Chrome 商店里的版本"></a>
<a href="https://github.com/JaspinXu/ChekhovsGun/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JaspinXu/ChekhovsGun/ci.yml?branch=main&amp;label=%E6%B5%8B%E8%AF%95&amp;style=flat-square" alt="测试"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/%E8%AE%B8%E5%8F%AF%E8%AF%81-MIT-4a6478?style=flat-square" alt="MIT 许可证"></a>
</p>

免费、开源，数据只在你的电脑上。不用注册，不用 API key。界面有中文和英文。

契诃夫说过，第一幕挂在墙上的枪，后面就一定要开火。你收藏的东西也该这样，名字就是这么来的。<br>
替你叼着收藏的小契是只海鸥：契诃夫写过一部《海鸥》，海鸥又爱叼走东西，这一只到时候会叼回来。

</div>

## 装上它

### Edge

打开 [Edge 商店里的 ChekhovsGun](https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg)，点「获取」，再点「添加扩展」。以后自动更新。

### Chrome

从 [Chrome 商店安装](https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp)，会自动更新。

<details>
<summary><b>装不了商店版？手动装解压版</b></summary>

<br>

手动装一次大约两分钟，以后要自己升级：

1. 从 [Releases](https://github.com/JaspinXu/ChekhovsGun/releases/latest) 下载 `with-model` 扩展包（约 62 MB），解压到一个不会删的文件夹，比如 `文档/ChekhovsGun`
2. 在地址栏打开 `chrome://extensions`，打开右上角的「开发者模式」
3. 点「加载未打包的扩展程序」（旧版叫「加载已解压的扩展程序」），选那个文件夹

</details>

### 从手动装的换到商店版

商店版和解压版是两个不同的扩展，收藏库各存各的，同时装着会各弹一次卡片。按这个顺序换：

1. 在解压版的收藏库点「导出备份」（0.9.1 和更早叫「导出」）
2. 装商店版
3. 在商店版的收藏库点「导入备份」，选刚才的文件
4. 核对两边条数一样
5. 最后才到扩展管理页移除解压版

### 然后

装好会自动打开收藏库，第一步只有一件事：**点一下你常用的平台，把已有的收藏导进来**。满 15 条就开始提醒，在那之前先不打扰你，搜索一直能用。之后照常点网站自己的「收藏」就行。

<details>
<summary><b>支持哪些浏览器，怎么升级</b></summary>

<br>

**支持的浏览器：** 电脑上的 Chrome 和 Edge，116 及以上版本（2023 年 8 月之后更新过就满足）。Brave、Opera、Vivaldi、Arc 这些 Chromium 内核的浏览器用的是同一套扩展接口，可以直接从 Chrome 商店装（Opera 可能会先让你开启对 Chrome 商店的支持），应该能用，但没有测过；360、QQ 这类国产浏览器的内核常常落后几个版本，先在「关于」页看一眼，低于 116 装不上。Firefox、Safari 和手机上的浏览器都用不了，原因见[已知限制](#已知限制)。

**两个扩展包：** `with-model`（约 62 MB）自带本地语义模型，找得更全，商店版就是它；`lite`（约 200 KB）只用关键词检索。也可以 clone 本仓库，直接加载 `extension/` 目录。想第一时间用上新版，Edge 也可以装解压版（`edge://extensions`，「开发人员模式」在左侧栏，按钮叫「加载解压缩的扩展」）；商店要等审核，一般晚几天。

装好后已经开着的网页会自动接上；个别没反应的页面刷新一下就行。

**升级：** 商店版自动更新，什么都不用做。下面这些只针对解压版。

> [!WARNING]
> **升级时别点「移除」**，那会连收藏库一起删掉。解压安装的扩展按目录位置认身份，换一个目录就是另一个扩展，收藏不会跟过去。

**把解压出来的文件夹放在一个固定的地方**（比如 `文档/ChekhovsGun`），不要留在「下载」里：清理下载目录就等于删了扩展。

**解压版的升级步骤**（发布包的文件直接在压缩包根目录，没有外层文件夹）：

1. 先在扩展的「收藏库」点「导出备份」（0.9.1 和更早叫「导出」），留一份。
2. 在扩展管理页找到这个扩展，「加载来源」（Edge 叫「加载位置」）后面就是它所在的文件夹；卡片上没有就点进这个扩展的详情页看。
3. 把新包的内容放进**那个文件夹**，覆盖旧文件：
   - **Windows：** 右键新包 → 全部解压缩，目标路径填成上面那个文件夹，选「替换」。
   - **macOS：** 双击新包会解压成一个新文件夹（如 `chekhovsgun-0.10.0-with-model`，或后面带「2」），不会覆盖旧的。在 Finder 里打开它，全选里面的文件，拖进旧文件夹，选「替换」。
4. 回到扩展管理页，点这个扩展的刷新按钮（Edge 是「重新加载」）；不点，浏览器可能还在跑旧版的后台代码。已经开着的网页会自动换上新版；如果某个页面点收藏没反应，刷新一下那个页面。

从 lite 换到 with-model 也是同样的做法，换完后已有收藏会在后台转成语义向量。

</details>

## 每天怎么用

- **点网站自己的「收藏」按钮**，这一页就进来了。哪些平台、点哪个按钮算收藏，见[平台表](#支持哪些平台)。弹窗式的收藏（B 站、掘金、CSDN）要在弹窗里选好收藏夹、确认了才算，中途关掉不算；取消收藏不会把东西收进来。
- **已有的收藏一次收进来**：装好后会打开收藏库页，点你用的平台。B 站、知乎、GitHub 不用离开这一页，全部收藏夹一次收完，简介（知乎是全文）、作者和你当初收藏的日期一起带回来；其他平台会打开你的收藏列表，自动翻到底。收完会告诉你新收几条、几条早就有了、几条已失效，再从里面挑两条相关的，点一下就能看到提醒长什么样。也可以自己打开收藏夹页面，点右下角的*把这个收藏夹收进 ChekhovsGun*。支持哪些收藏夹也在[平台表](#支持哪些平台)里。
- **其他任何页面**，点扩展图标再点*收进 ChekhovsGun*。这条路走的是 `activeTab`：在内置规则以外的网站上，只在你点的那一下授权。内置规则的网站上，扩展会在本地读你打开的内容页，用来判断要不要提醒。
- **刷到相关内容**，右下角弹一张卡片，只列这个平台收藏过的；想跨平台找，用扩展图标里的「搜索你的收藏」。
- **在网站自己的搜索框里找东西**，要是你早就收藏过，结果页上也会弹出来，省得再找一遍（B 站、YouTube、知乎、小红书、抖音、TikTok、GitHub、X、微博、掘金、简书、Medium）。
- **没刷到相关的，也每天翻一条旧的**：扩展图标的弹窗和收藏库页顶上各放着今天这一条，往年今天收的优先。打开看、点「学完了」，或者换一条。它只待在那里，不推送。
- **想看收进来了什么**，点扩展图标里的「收藏库」：每一条都在那里，可以按标题、作者、收藏夹搜，也能搜正文里讲过的一句话（接了可选后端时，视频会带上时间点，点一下跳到那一秒）；按待看 / 已学完和来源筛。收藏不满 15 条时，这一页顶上是上手引导：一键导入，和还差几条开始提醒。
- **想让 AI 现场讲一遍**（可选，默认关），见[让 AI 现场讲一遍](#让-ai-现场讲一遍可选)。

> [!IMPORTANT]
> **收藏满 15 条之前，卡片不会弹**。这是故意的，不是坏了——原因见
> [收藏太少时它不会弹](#收藏太少时它不会弹)。弹窗里会告诉你还差几条，而主动搜索从第一条收藏起就能用：点击扩展图标，在「搜索你的收藏」里输入关键词。

> [!NOTE]
> 有些网站收藏和取消收藏是同一个按钮。控件自己暴露了状态的，我们按状态判断；判断不出来的，按「收藏」处理。

加一个新站点：`extension/recipes.js` 加一条规则，`manifest.json` 的 `content_scripts.matches`
加上域名（不加就只能用工具栏按钮），`options.js` 的 `LABELS` 加一个开关；需要专门的 URL 身份时，`extension/core/sites.js` 和 `chekhovsgun/sites.py` 一起改。完全没有规则的站点也能用（走工具栏按钮）：通用抽取器会挑出**正文密度最高、且不在链接里**的那个元素，这在绝大多数页面上就是正文。

---

## 为什么做它

> 如果第一幕墙上挂着一把枪，第三幕它就必须开火。你收藏的每一条内容，也应该如此。

我们都干过同一件事：刷到一个讲得特别好的教程，点了收藏，想着「以后一定看」，然后它就永远躺在收藏夹里了。ChekhovsGun 反过来做：不用你想起来去翻，而是在你**正在看**相关内容的那一刻告诉你「这个你收藏过」，把那一段直接递到眼前。视频和帖子都收。

[看 75 秒的宣传片](https://cdn.jsdelivr.net/gh/JaspinXu/ChekhovsGun@main/docs/assets/film/chekhovsgun-zh.mp4)（英文旁白，中文字幕）。

<details>
<summary><b>目录</b></summary>

- [每天怎么用](#每天怎么用)
- [支持哪些平台](#支持哪些平台)
- [功能亮点](#功能亮点)
- [它是怎么工作的](#它是怎么工作的)
- [让 AI 现场讲一遍（可选）](#让-ai-现场讲一遍可选)
- [打开语义检索](#打开语义检索)
- [可选的 Python 后端](#可选的-python-后端)
- [接上你的视频账号](#接上你的视频账号)
- [四个内容源](#四个内容源)
- [收藏的一生](#收藏的一生)
- [收藏太少时它不会弹](#收藏太少时它不会弹)
- [检索是怎么做的（以及为什么这么做）](#检索是怎么做的以及为什么这么做)
- [那段「解读」](#那段解读)
- [命令行](#命令行)
- [遇到问题](#遇到问题)
- [数据放在哪](#数据放在哪)
- [开发](#开发)
- [打包](#打包)
- [已知限制](#已知限制)
- [License](#license)

</details>

---

## 支持哪些平台

**提醒按平台分开。** 卡片只用你在当前平台收藏的内容：刷 B 站只提醒 B 站的收藏，逛 GitHub 只提醒 Star 过的仓库，别的平台的收藏不会跑过来打扰你。想跨平台找东西，点扩展图标，在「搜索你的收藏」里搜，那里搜的是全部收藏。

| 平台 | 支持程度 | 点收藏自动收进来 | 收藏夹一键扫描 | 刷到相关内容时弹卡片，点进去 | AI 讲解前现场补原文 |
| --- | --- | --- | --- | --- | --- |
| **B 站** | 🟢 完整 | ✅ 收藏（弹窗里点「确定」才算） | ✅ 全部收藏夹，连同简介 | ✅ 有字幕时跳到讲这件事的那一秒（大部分知识类视频都有 AI 字幕）；收藏库里能搜视频里说过的话 | ✅ 简介和字幕 |
| **小红书 / rednote** | 🟢 完整 | ✅ 收藏 | ✅ 个人页的「收藏」 | ✅ 打开那条笔记 | ✅ 笔记正文 |
| **抖音** | 🟢 完整 | ✅ 收藏，连同视频下的「章节要点」 | ✅「我的 > 收藏」（标签页要在前台） | ✅ 打开那条视频 | — |
| **YouTube** | 🟢 完整 | ✅ 在「保存」里勾一个播放列表，或点「保存到稍后观看」；首页、搜索、侧栏的视频卡片上也能收 | ✅ 播放列表 | ✅ 简介里列了章节时跳到那一秒 | ✅ 简介 |
| **X** | 🟢 完整 | ✅ 书签（推文页、时间线上都行，长文也收） | ✅「书签」页 | ✅ 滚动到并高亮那一段 | 不需要：扫描时连正文一起收 |
| **GitHub** | 🟢 完整 | ✅ Star（仓库页，以及 Trending、搜索结果、Stars 页列表里的） | ✅ Stars，连同简介 | ✅ 高亮 README 里那一段 | ✅ README |
| **TikTok** | 🟢 完整 | ✅ Favorites（视频页、推荐流、从主页点开的视频） | ✅ Favorites（标签页要在前台） | ✅ 打开那条视频 | 不需要：文案就是全文 |
| **知乎** | 🔵 主要功能 | ✅ 收藏（问题页收藏某个回答，收的是那个回答） | ✅ 全部收藏夹，连同全文 | ✅ 滚动到并高亮那一段 | — |
| **掘金、CSDN** | 🔵 主要功能 | ✅ 收藏（弹窗里选好收藏夹） | — | ✅ 滚动到并高亮那一段 | — |
| **微博、简书、Medium** | 🔵 主要功能 | ✅ 微博右上角菜单里的「收藏」（时间线、搜索结果上也行）；简书底部「…」里的「收藏文章」；Medium 的书签（列表里也行） | — | ✅ 滚动到并高亮那一段 | — |
| **公众号、Reddit、Stack Overflow** | ⚪ 基础 | 点扩展图标收 | — | ✅ 滚动到并高亮那一段 | — |
| **其他网站** | ⚪ 基础 | 点扩展图标收（只在你点的那一下授权） | — | 不弹，收进来的能搜到 | — |

- 🟢 **完整**：每项功能都在真实账号上用过，包括平台隔离。还差两处：TikTok 收藏页的扫描没在有内容的列表上测过；AI 讲解重点测的是 B 站、抖音、小红书。
- 🔵 **主要功能**：2026-12 在已登录的浏览器里真点过收藏和扫描，核对后撤销。
- ⚪ **基础**：有正文规则，没有挂收藏按钮（比如公众号的收藏在微信 App 里）。公众号和 Medium 自有域名的专栏还没核对过。
- **AI 讲解**在会弹卡片的平台都能用；「现场补原文」管两种收藏，只存了标题的，和 B 站视频：讲之前去 B 站取字幕，去小红书取正文，去 YouTube 取简介，去 GitHub 取 README；知乎、X、TikTok 导入时已经带着正文或文案；抖音只能按标题讲。
- 各家网站改版会让规则失效；哪里不灵了，欢迎[提 issue](https://github.com/JaspinXu/ChekhovsGun/issues)。

---

## 功能亮点

<table>
<tr>
<td width="33%" valign="top"><b>只需要收藏</b><br>点网站自己的收藏按钮，这一页就进来了。不用导出，不用整理，不用回头翻清单。</td>
<td width="33%" valign="top"><b>刷到就提醒，搜到也提醒</b><br>扩展识别你当前在看的页面、在站内搜的东西，在<b>这个平台</b>的收藏里找，命中就弹一张卡片：帖子滚到讲这件事的那一段并高亮，视频有字幕或章节时跳到那一秒。</td>
<td width="33%" valign="top"><b>存量一次收完，视频里的话也能搜</b><br>点一下平台，积压的收藏全部进来：B 站、知乎、GitHub 连同简介或全文和当初收藏的日期，其他平台自动翻到底，先存标题和链接。B 站视频再点一下「收字幕」，搜一句说过的话就能跳到那一秒。</td>
</tr>
<tr>
<td width="33%" valign="top"><b>混合检索，中文友好</b><br>BM25 倒排与向量召回并行，RRF 按排名融合，再由一个独立的置信度决定「到底要不要打扰你」。中文按字的一元组 + 二元组切词，「一个」「三次」这类数量词不算证据。</td>
<td width="33%" valign="top"><b>AI 现场讲一遍（可选）</b><br>填上你自己的 DeepSeek、Claude 或其他 OpenAI 兼容服务的密钥，AI 先挑掉不相关的候选，再结合收藏的原文把相关内容讲一遍，指出值得回看的那一刻。默认关。</td>
<td width="33%" valign="top"><b>四个内容源</b><br>字幕（B 站 CC 与 AI 字幕、YouTube 播放器轨）、高赞评论、本地 Whisper 转写兜底，以及网页正文的启发式抽取。</td>
</tr>
<tr>
<td width="33%" valign="top"><b>收藏的一生</b><br>卡片上点「学完了」就不再提醒，点「不相关」只让它在这一页闭嘴。学完率而不是弹出次数才是成功指标，重新同步永远不会覆盖你的标记。</td>
<td width="33%" valign="top"><b>默认本地</b><br>收藏与检索在设备上完成；可选的平台同步和远程 AI 服务会发起网络请求。没有遥测。</td>
<td width="33%" valign="top"><b>16 个平台内置规则</b><br>B 站、抖音、小红书、YouTube、X、GitHub、TikTok 支持最完整，知乎、掘金、CSDN、微博、简书、Medium 次之，详见<a href="#支持哪些平台">支持哪些平台</a>；加一个新站点从 <code>extension/recipes.js</code> 里的一条记录开始。</td>
</tr>
</table>

---

## 它是怎么工作的

<picture><source media="(max-width: 600px)" srcset="docs/assets/v2/pipeline-zh-phone.webp"><img src="docs/assets/v2/pipeline-zh.webp" alt="一次收藏和它回来的路，全部在你的浏览器里。你点收藏时：读这一页，切成带时间的小段，建关键词和语义两种索引，存进 IndexedDB；你刷到新页面时：两种索引各找一遍，合成一张榜，另外算有多确定，够 0.45 才弹，带你到那一秒" width="100%"></picture>

1. **收进来**，两条路最后汇到同一个地方：
   - **浏览器扩展**自己就能干完全部的活。它读的是你**已经登录的浏览器**看得到的页面，所以不需要你交出任何凭据。另外还有一键扫描，把你收藏夹里积压的存量整个收进来。
   - **适配器**（如果你跑了可选的 Python 后端）从 YouTube 播放列表 / Liked
     和 B 站收藏夹 / 稍后再看拉取你保存过的视频，连同字幕（B 站 CC 字幕与 AI 字幕都要）和**高赞评论**。完全没有字幕的，用本地 Whisper 转写兜底。
2. **索引**：把内容切成段落（视频带时间戳，帖子按自然段），算向量，同时建 BM25 倒排。在扩展里这些存在 IndexedDB，在后端则是 SQLite。
3. **检索**：混合检索 + RRF 融合，再用一个独立的**置信度**决定「到底要不要打扰你」。
4. **提醒**：扩展识别你当前在看的页面，命中就弹一张卡片。点进去，帖子滚到讲这件事的那一段并高亮，视频跳到那一秒：卡片弹出来以后，扩展再去读这条视频的字幕（B 站）或简介里的章节，挑出和当前页面最相关的一段；都没有的就从头播。
5. **学完了**：看完了点一下「学完了」，它就不会再来烦你；跟这一页无关就点「不相关」，它只在这一页不再出现。我们看的是学完了多少，不是弹了多少次。

分工大致是这样：

| 层级 | 技术与职责 |
| --- | --- |
| 扩展 | Chrome / Edge Manifest V3；站点规则采集、通用正文抽取、卡片与设置页 |
| 检索核心 | 零依赖 JavaScript（`extension/core/`）；分词、分块、BM25、向量、RRF、置信度 |
| 扩展存储 | IndexedDB，条目与分块与向量都留在浏览器 profile 里 |
| 语义模型 | 可选的本地 bekko-embedding-v1-a8m（4 层，384 维），由 onnxruntime-web 在浏览器内运行 |
| 可选后端 | Python 3.10+、FastAPI、SQLite；只监听 `127.0.0.1` |
| 后端补的能力 | faster-whisper 本地转写，YouTube Data API 与 B 站收藏夹批量同步 |

---

## 让 AI 现场讲一遍（可选）

卡片默认只显示收藏里匹配到的那段原文。填上你自己的密钥后，卡片弹出时多一次模型调用，做两件事：

1. **先挑**：检索给出的最多 5 条候选里，哪些和这一页讲的是同一个具体的东西。卡片只弹这些，不相关的不弹。
2. **再讲**：挑出有东西可学的那条，结合它的原文把相关内容讲一遍，指出值得回看的时间点，边生成边显示在卡片上，约 300 字封顶（英文界面约 100 个词）。搞笑、音乐这类照常提醒，只是不讲。

**打开方法：** 扩展设置页 →「AI 讲解（可选）」→「选服务商，填密钥」，点「DeepSeek」或「Claude」会自动填好服务商、接口地址和模型，旁边有去哪里申请密钥的链接；用别家的点「其他」，按下表填。贴上密钥，点「测试一下」，再勾上「卡片弹出时，让 AI 把相关的收藏讲一遍」。浏览器会请求访问服务商网址的权限，允许即可；关掉 AI 讲解时这个权限会交还。

| 服务商类型 | 接口地址 | 模型 | 说明 |
| --- | --- | --- | --- |
| OpenAI 兼容 | `https://api.deepseek.com` | `deepseek-chat` | **推荐**：判断不到 1 秒，讲解首字约 1 秒 |
| Anthropic（Claude） | 不用填 | 留空即 `claude-haiku-5-5` | 误弹更少，但判断要 2–3 秒、首字约 7 秒 |
| OpenAI 兼容 | 服务商给的地址（如 `https://api.openai.com/v1`） | 如 `gpt-4o-mini` | 通义、Kimi、本地 Ollama 等同理 |

选不带推理的模型会快很多：推理模型先想再答，卡片要多等几秒。

**发出去的只有：** 当前页面的平台、标题、作者、标签、简介（帖子是正文开头），和最多 5 条候选收藏的标题、作者、匹配到的原文段落。不发网址，不发别的收藏，不发收藏夹名。密钥只存在这台电脑上，不随浏览器同步。出任何错（密钥不对、超时、格式不对）都退回原来的检索结果，卡片照常弹，并写明原因，可以点「再试一次」。

**只存了标题的收藏，和 B 站视频**，讲之前会先补原文：用你自己的登录状态去 B 站取字幕、去小红书取笔记正文、去 YouTube 取简介，GitHub 走公开接口取 README，只存在本机。补来的内容不进提醒用的索引，因为长字幕进了索引会稀释其他收藏的匹配；你在收藏库里主动搜的时候才查它。

**效果。** 合成评测（60 个该弹页、84 个不该弹页，本地模型 + deepseek-chat）：

| 命中率 / 误弹率 | 不用 AI | 用 AI |
| --- | --- | --- |
| 收藏里有正文 | 91.7% / 4.8% | 100% / 1.2% |
| 收藏只有标题 | 70.0% / 2.4% | 88.3% / 0% |

在 B 站、抖音、小红书上用真实收藏库、deepseek-chat 真机试过，从打开页面计时：

| 平台 | 该弹的弹了 | 不该弹的弹了 | 卡片出现 | 讲解写完 |
| --- | --- | --- | --- | --- |
| B 站 | 11/19 | 0/19 | 约 5.7 秒 | 约 7.1 秒 |
| 抖音 | 7/7 | 0/4 | 4.7–5.3 秒 | 5.4–6.5 秒 |
| 小红书 | 2/2 | 0/4 | 5.9–6.6 秒 | 约 7.5 秒 |

抖音和小红书的样本小，只说明能用，不算指标。卡片的时间大半花在等页面本身：抖音约 4.7 秒后才把文案画出来。

> [!CAUTION]
> AI 讲的细节可能有出入。逐句核对时，deepseek-chat 大约一半的讲解有一处细节走样，多是换了原文的词、把两段拼在一起，很少凭空编造。以原视频、原帖为准。数字、提示词和取舍见 [eval/README.md](eval/README.md#ai-讲解--llm)。

---

## 打开语义检索

没带模型的版本（`lite` 包，和没拉过模型的源码目录）用的是 BM25 加一个哈希向量：不用下载、完全离线、对精确术语很准。它做不好的是**换了说法**的内容：同一件事用另一套词讲，哈希向量认不出来。

一个约 73 MB 的本地模型可以补上这一块。在[评测集](eval/README.md)上，命中率从 62% 提到 92%，误弹率一样是 4.8%；换成另外 12 个没拿来调过参数的主题，是从 28% 提到 78%。中文页面也能找到英文收藏，反过来也行。

商店版和 Releases 里的 `with-model` 包已经带上了，什么都不用做。用源码目录的话，模型没有提交进仓库，需要拉一次：

```bash
npm ci
npm run fetch-model  # 下载模型和 onnxruntime-web，共 84 MB，按 SHA-256 核对
```

然后重新加载扩展，它会在下次启动时接上这个模型，并在后台重建索引。重建期间没有任何东西会「消失」——还没重新编码的分块照样能被 BM25 检索到，只是这段时间里按关键词排序。

模型完全跑在你自己的机器上。查询、页面、收藏的正文，都不会发到任何地方。

---

## 可选的 Python 后端

扩展可以独立使用。Python 后端提供这些额外能力：

- **链接正文补全**，尝试抓取收藏夹扫描得到的链接；登录墙或动态页面可能抓不到
- **Whisper 本地转写**，给没有字幕轨的视频用
- **批量同步** YouTube 播放列表 / Liked，以及 B 站收藏夹 / 稍后再看，通过它们的 API 连字幕和热评一起拿

它是一个**单独的程序**，扩展没法替你启动它（浏览器不允许扩展运行本机程序）。

1. **不装 Python：** 在 [Releases](https://github.com/JaspinXu/ChekhovsGun/releases/latest) 下载你系统的包（`ChekhovsGun-windows.zip` / `-macos.zip` / `-linux.zip`），解压后运行里面的程序。托盘里出现图标、浏览器打开仪表盘，就是跑起来了。重启电脑后要再运行一次。这些程序没有付费的代码签名，系统第一次会拦一下，这很正常，按下面放行就行（`SHA256SUMS.txt` 在同一个 Release 里，可以自己核对哈希）：
   - **Windows（SmartScreen）：** 弹出「Windows 已保护你的电脑」时，先点「更多信息」，再点「仍要运行」。
   - **macOS（Gatekeeper，仅 Apple 芯片 / arm64）：** 解压后在终端里执行
     `xattr -dr com.apple.quarantine ChekhovsGun`，再双击；或者双击一次被拦后，打开系统设置 → 隐私与安全性，拉到底点「仍要打开」。macOS 上它在终端窗口里运行，
     **别关那个终端窗口**，关了服务就停了。
   - **Linux：** 需要 glibc 2.35 或更新（Ubuntu 22.04、Debian 12 及更新的发行版）。先 `chmod +x ChekhovsGun`。托盘图标依赖桌面环境；GNOME 默认不显示托盘图标，图标缺失或右键没有菜单时，用 `./ChekhovsGun serve` 在终端里运行，Ctrl+C 退出。
2. **从源码：**

   ```bash
   pip install -e ".[tray]"
   chekhovsgun demo      # 灌一批示例收藏并演示一次检索（放在单独的示例库，不动你自己的收藏）
   chekhovsgun tray      # 后台常驻 + 托盘图标，自动打开仪表盘
   ```

然后在扩展的设置页里勾上「同时使用本机的 ChekhovsGun 服务」，浏览器问要不要允许访问本机地址时点允许；不用后端，扩展就不会要这个权限。服务没在运行时，设置页会显示怎么启动，启动后几秒内自动变成「已连上」。

两边都在跑的时候，各自独立完成检索，只在结果层用 RRF 融合、按归一化 URL 去重。两边永远不需要共用同一个向量空间；后端没开、很慢或者挂了，就只是少贡献一些结果而已。

`demo` 会输出类似这样的东西：

```
pretending you just scrolled onto:
  Why is my retrieval so bad? Chunking and hybrid search explained

  ChekhovsGun says:
    You already saved 1 related item(s); the closest is “How Vector Databases
    Actually Work” by Engineering Deep Dives. From it: …the real failure mode of
    pure vector search is exact terminology. Hybrid search with BM25 fixes the
    cases where embeddings blur a precise term.

  1. How Vector Databases Actually Work
     Engineering Deep Dives · youtube · Watch Later · score 1.00
     https://www.youtube.com/watch?v=Xpzbywj7HbQ&t=1000s
     [16:40] The real failure mode of pure vector search is exact terminology…
```

---

## 接上你的视频账号

<details open>
<summary><b>哔哩哔哩</b></summary>

B 站没有公开 API，所以用你浏览器里的 cookie。在已登录的 bilibili.com 页面按
F12 → Application → Cookies，复制 `SESSDATA`：

```bash
export CHEKHOVSGUN_BILIBILI_SESSDATA="你的 SESSDATA"
export CHEKHOVSGUN_BILIBILI_UID="你的 uid"        # 可选，不填会自动探测

chekhovsgun ingest --source bilibili --limit 20   # 先拿 20 条试试
chekhovsgun ingest --source bilibili              # 全量同步
```

默认会同步**所有**自建收藏夹 + 稍后再看。只要某几个收藏夹的话：

```bash
export CHEKHOVSGUN_BILIBILI_FOLDERS="深度学习,后端"   # 收藏夹名或 media_id
```

> [!WARNING]
> SESSDATA 保存在你自己的环境变量或 `config.toml` 中，失效后需要更新。后端会将它作为 Cookie 发给 Bilibili，用于需要登录的请求。

</details>

<details>
<summary><b>YouTube</b></summary>

公开/不公开播放列表用 API key 就够了（Google Cloud → 启用 YouTube Data API v3）：

```bash
export CHEKHOVSGUN_YOUTUBE_API_KEY="AIza..."
export CHEKHOVSGUN_YOUTUBE_PLAYLISTS="PLxxxxxxxx,PLyyyyyyyy"

chekhovsgun ingest --source youtube
```

Liked（`LL`）是账号私有的，需要 OAuth access token：

```bash
export CHEKHOVSGUN_YOUTUBE_OAUTH_TOKEN="ya29..."
chekhovsgun ingest --source youtube      # 不指定播放列表时同步 Liked
```

Watch Later（`WL`）同步不了：YouTube Data API 从 2016 年起不再返回它的内容。想收「稍后观看」，在 YouTube 打开那个列表，用扩展的一键扫描。

字幕推荐装上社区维护的库，覆盖率更高：

```bash
pip install -e ".[youtube]"
```

</details>

<details>
<summary><b>都不想配？</b></summary>

任何 json / jsonl / csv / 纯链接列表都能直接导入：

```bash
chekhovsgun import my-saves.json          # 支持 Google Takeout 导出
chekhovsgun import urls.txt               # 一行一个链接
```

</details>

---

## 四个内容源

**字幕**是主力。B 站的 CC 字幕和 AI 字幕都收，人工优先；YouTube 走播放器那条路。抖音上点收藏时，扩展会把视频下的「章节要点」（抖音自己生成的分段总结）和文案一起收进来。

**评论**常被同类工具忽略。高赞评论里常有视频本身没有的东西：勘误、UP 主跳过的前置知识、「其实 7.0 之后已经不是这样了」。而且它是纯文本，一个请求就能拿到，是这个项目里性价比最高的内容。

```bash
chekhovsgun ingest --no-comments    # 不想要的话
```

**本地语音转写**是兜底。真实收藏夹里大约三分之一的视频两种字幕都没有，这些以前只能靠标题和简介入库，既检索不准也没法跳转。现在用 faster-whisper
在本地补上：

```bash
pip install -e ".[whisper]"     # faster-whisper + yt-dlp
chekhovsgun ingest --source bilibili
```

音频不出本机。因为转写是分钟级而不是毫秒级的，它有两道闸：单个视频超过 45 分钟就跳过，每次同步最多花 30 分钟在转写上（都可配置）。它挂在管线上而不是某个
adapter 里——只要有 URL 就能用，所以以后加第三个来源时不用另写。

**网页正文**是帖子能用起来的前提。扩展直接从它已经打开的页面里读正文；收藏夹扫描收进来的链接，由服务端事后抓取、走同一套抽取。这个抽取器是自己写的，没用第三方库，只靠一条规则：**正文是「不在链接里的文字最多」的那个元素**。导航栏、侧边栏、相关推荐、评论区全都过不了这一关，因为它们基本上全是 `<a>`。一个很容易做错的细节：它的长度阈值把一个 CJK 字符按 2.5 个拉丁字符算——按英文散文调出来的阈值，会把好几段长的中文文章判成「没找到正文」。

```bash
chekhovsgun capture https://www.zhihu.com/question/…   # 手动收一页进来
chekhovsgun hydrate                                    # 给只有链接的收藏补正文
```

---

## 收藏的一生

一条收藏有三个状态，用来回答「弹出来之后呢」：

| 状态 | 含义 | 还会弹吗 | 算进学完率吗 |
| --- | --- | --- | --- |
| 待看 | 默认 | 会 | — |
| **已学完** | 你回去看完了，学到了 | 不会 | **算** |
| 不再提醒 | 别再拿这个烦我 | 不会 | 不算 |

```bash
chekhovsgun mark https://www.bilibili.com/video/BV1xx --digested --tag 注意力
chekhovsgun items --status active          # 还欠着的
chekhovsgun items --tag 注意力
```

卡片上直接有「学完了」按钮；扩展的收藏库页和后端仪表盘里都能按状态筛。（命令行和 API 里，「已学完」写作 `digested`。）

卡片上另外两个按钮管的是「在哪儿别弹」，不改收藏本身的状态：

- **不相关**：这条收藏在**这一页**别再出现，换个页面照常检索。它也是产品能拿到的唯一一种「弹错了」的反馈，会记进本地日志。
- **这个页面不再提醒**：这一页以后什么都不弹。设置页里可以一键全部恢复。

两个设计细节：**不再提醒只是不弹卡片，不影响搜索**，你主动搜的时候它照样出来；
**重新同步永远不会覆盖你的标记**，`upsert` 刻意不碰 `status` / `user_tags` / `note`
这三列，否则每晚一次同步就会把你学完的东西又翻出来。

---

## 收藏太少时它不会弹

**收藏不到 15 条，卡片一次都不会弹**，点扩展图标就能看到还差几条。

这不是无谓的保守。置信度依赖 IDF，而 IDF 在只有几篇文档时毫无意义：三条收藏的库里每个词看起来都很罕见，于是「磨豆机怎么选择」会因为共享一个「选择」，匹配上一条讲数据库索引选择的收藏——**得分 0.38，和一次真正命中五个词的匹配无法区分**。拿一组固定的不相关页面在不同库大小上扫了一遍：十二条以内误弹 2/6，
**从十五条起误弹 0/6**，而真正该命中的每一档都照常命中。

所以打分不动（收藏够多时它本来就对），只等收藏够多了再弹卡片。主动搜索不受这条限制：不弹是为了不打扰你，跟「不再提醒」是同一个道理。

```bash
export CHEKHOVSGUN_MIN_LIBRARY_ITEMS=0    # 你要是想自己判断
```

这个变量只对可选的 Python 后端生效；扩展里这个门槛固定是 15。

---

## 检索是怎么做的（以及为什么这么做）

<picture><source media="(max-width: 600px)" srcset="docs/assets/v2/retrieval-zh-phone.webp"><img src="docs/assets/v2/retrieval-zh.webp" alt="评测集的 144 个页面，一个点一页，按扩展给出的把握从左到右排开，门槛在 0.45：该提醒的 60 页提醒对了 55 页，不该提醒的 84 页误弹 4 页" width="100%"></picture>

门槛 0.45 就是看着这 144 页定的，所以另有一批没拿来调过的主题：提醒对 78.3%，误弹 2.4%（[评测](eval/README.md)）。

**混合检索。** 默认的向量后端是一个零依赖的哈希 n-gram 编码器——克隆下来就能用，不需要 API key，不需要下模型。代价是它没有真正的语义，容易被「语域相同但主题无关」的文本骗到。BM25 的失败模式正好相反：它对专有名词（`KV cache`、`BV1xx4y1`）极准，但完全不懂同义改写。两个一起用，再用 **RRF** 融合——RRF 只看排名不看分数，所以不需要校准两条完全不同量纲的分数，也不会被一个离群分数带偏。

**中文分词。** 中文没有空格，直接按空白切会把一整句话变成一个 token。这里用的是 CJK **字符一元组与二元组** + 拉丁词的组合，向量和 BM25 共用同一套分词，保证两条召回路径看到的是同一份文本。

**置信度与排序是两件事。** RRF 分数只能排序，不能回答「这到底要不要弹出来」——它的取值范围随语料规模漂移。所以另算了一个 0~1 的**置信度**，低于门槛就判定为无关。它由两样东西合成：向量相似度，和查询词的 IDF 加权覆盖率。怎么合，看向量是谁给的。本地模型读得懂意思，相似度说了算，共同的词只加一点分，门槛 0.45；哈希向量没有语义，两样缺一就上不去，门槛 0.33。两个数都是在[评测集](eval/README.md)上扫出来的。几个关键细节：

- **语料里没出现过的词不计入分母。** "How I made my React app 10x faster"
  只应该按 `react` 来判断，另外四个词在收藏里根本没出现过，不该拿来稀释它。
- **按书写系统分开算覆盖率。** 中文查询词永远不可能出现在英文字幕里，把它算进分母会让所有跨语言命中看起来都不相关。（跨语言另有一条只看向量的规则，见[评测说明](eval/README.md#跨语言--cross)。）
- **单个词的匹配不算证据。**「红烧肉的做法」和一个 Redis 讲解都含有「做法」。覆盖率按命中词数做饱和衰减，一个词最多只能拿到约 56% 的分。
- **模型的余弦要先扣掉底噪。** 很多模型有「各向异性」：随便两段文字的余弦都不低（有的在 0.8 上下），同一种语言之间更高，直接拿来当证据，每一页都会弹。所以先算出这次查询对库里同一种语言的收藏的平均余弦，只看高出这条底线的部分。库不满 15 条时平均值不可靠，就不扣。

算式都在这里，和代码里的参数一致：

```text
排序分  RRF  = 0.6 / (60 + 向量名次) + 0.4 / (60 + BM25 名次)
        score = 最好的一段 + 0.25 × 其后三段之和（标题、简介、评论的段落先乘 0.92～1.06）
本地模型     sim  = (cos − 底噪) / (1 − 底噪)
        conf = sim + 0.1 × cov（搜索框里是 0.3），先后按 conf，conf ≥ 0.45 才算相关
哈希向量     conf = 0.55 × (0.45·cos + 0.55·cov) + 0.45 × √(cos·cov)
        先后按 score × (0.2 + 0.8 × conf)，conf ≥ 0.33 才算相关
弹出         还要 score 不低于第一名的 45%，收藏满 15 条
```

**按平台过滤要放在截取候选之前。** 卡片只在当前平台的收藏里找。两路召回各取前 160 个片段再融合，如果先截取再过滤，一个收藏多的平台（比如几百个 GitHub Star）会占满这 160 个位置，B 站上那条真正相关的收藏根本进不了候选。所以过滤放在打分之后、截取之前；IDF 和底噪仍按整个库算，同一条收藏在隔离前后拿到的置信度完全一样，只是少了别的平台的竞争者。0.4 之前收进来、存在「网页」下的 GitHub、抖音、TikTok 收藏，按网址认回原来的平台。

**每个收藏最多贡献 4 个片段。** 一个 40 分钟的讲座会切出几十个几乎一样的块。教科书答案是 MMR，但在这里是错的：结果最终要按**收藏**聚合，同一个收藏的多个片段是互相印证的证据，而 MMR 会把它们删掉——实测中它删掉的正是命中最好的那一段。改成按收藏限流，效果好得多。

后端还可以换成真正的多语言编码器，效果更好（不影响扩展，扩展用的是自己的模型）：

```bash
pip install -e ".[neural]"
export CHEKHOVSGUN_EMBEDDING_BACKEND=sentence-transformers
chekhovsgun reindex
```

或者任何 OpenAI 兼容的 embedding 接口（DashScope / SiliconFlow / Ollama / vLLM）：

```bash
export CHEKHOVSGUN_EMBEDDING_BACKEND=openai
export CHEKHOVSGUN_EMBEDDING_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
export CHEKHOVSGUN_EMBEDDING_API_KEY=sk-...
export CHEKHOVSGUN_EMBEDDING_MODEL=text-embedding-v3
chekhovsgun reindex
```

### 效果

[`eval/`](eval/README.md) 里有三套合成评测集，直接跑扩展里的检索引擎。改动检索之前和之后都跑一遍，数字变差的改动不合入。前两套各 60 条收藏、144 个页面，第一套用来调参数，第二套换了 12 个主题，只拿来检验：

| 命中率 / 误弹率 / 弹出时第一条正确 | 哈希向量（`lite`） | 本地模型 |
| --- | --- | --- |
| 收藏里有正文 | 61.7% / 4.8% / 90.2% | **91.7% / 4.8% / 93.2%** |
| 收藏只有标题 | 50.0% / 8.3% / 78.9% | **70.0% / 2.4% / 93.3%** |
| 没调过的主题，有正文 | 28.3% / 1.2% / 94.4% | **78.3% / 2.4% / 94.0%** |
| 没调过的主题，只有标题 | 33.3% / 14.3% / 58.8% | **55.0% / 2.4% / 94.3%** |

第三套是一个人在 4 个领域各存了 40 条相近的收藏，最难：本地模型命中 49%，误弹 9.1%。门槛定得偏保守：主动弹出的提醒，弹错一次比漏掉一条更伤。

上表是检索引擎在全部收藏里找的成绩，用来比较各个版本。卡片实际只在当前平台的收藏里找，同一批页面上这样做不丢分：

| 卡片只用当前平台的收藏 | 相关收藏在同一平台的 25 页，第一条正确 | 不该弹的 84 页，误弹 |
| --- | --- | --- |
| 哈希向量 | 17，和全库一样 | 2（全库 4） |
| 本地模型 | 25，和全库一样 | 3（全库 4） |

另外 35 页的相关收藏全在别的平台，现在它们不弹，这正是平台隔离要的效果。真实收藏库（401 条，几乎全是 B 站）的 40 个 B 站页面上，隔离前后每一张卡片都一样。

### 性能

在一个合成的 2000 条收藏 / 15555 个片段的库上（`python scripts/benchmark.py`）：

| 指标 | 数值 |
| --- | --- |
| 建索引 | 10.3 s（约 1500 片段/秒，含分词与向量化） |
| 冷启动（重建内存索引） | 1.5 s |
| 检索 p50 / p95 | **6.1 ms / 8.0 ms** |
| 完整 relate（含解读） | 7.3 ms |
| 磁盘 | 65 MB |
| 常驻内存（向量矩阵） | 32 MB |

几个让它变快的点，都是实测出来的而不是猜的：

- **BM25 走 numpy。** 中文分词会产生字符一元组，常见字的倒排链有上万条，用 Python 循环遍历一次查询要 56ms——占了整个查询耗时的 90%。改成 numpy 数组 + 花式索引累加后降到 6ms。
- **跳过高频词。** 出现在超过 35% 片段里的 token 直接跳过：它们的 IDF 接近零，改变不了排序，却背着最长的倒排链。
- **分词结果落库。** 1.5 万个片段分词一次要 6 秒，原来每次重建内存索引都要做一遍；现在写入时算好存进 SQLite，冷启动降到 1.5 秒。
- **缓存键用写计数器。** 之前每个请求都跑六条 COUNT，换成 store 的单调写计数器后是零成本。

---

## 那段「解读」

后端的 `relate`（命令行、仪表盘和 `/api/relate`）会给命中写一段话，说明这条收藏和你正在看的东西是什么关系、回去看能多得到什么。配了 LLM 就用 LLM 生成，没配就直接摘录字幕原文——
**摘录永远不会编造内容**，所以默认路径是安全的。这里的配置只管后端；扩展卡片上的
[AI 讲解](#让-ai-现场讲一遍可选)用的是你在扩展设置页填的密钥，两边互不相干。

```bash
export CHEKHOVSGUN_LLM_API_KEY=sk-...
export CHEKHOVSGUN_LLM_BASE_URL=https://api.deepseek.com   # 任何 OpenAI 兼容端点，不填是 OpenAI
export CHEKHOVSGUN_LLM_MODEL=deepseek-chat                 # 不填是 gpt-4o-mini
```

后端只读 `CHEKHOVSGUN_LLM_*`，不会拿你环境里现成的 `OPENAI_API_KEY` 去用：没有你明确配置，页面内容不会发给任何服务商。

---

## 命令行

| 命令 | 作用 |
| --- | --- |
| `chekhovsgun demo` | 灌示例数据并跑一次检索 |
| `chekhovsgun status` | 看收藏条数、学完率、各来源是否配好 |
| `chekhovsgun ingest [--source X] [--limit N] [--force]` | 同步收藏 |
| `chekhovsgun ingest --whisper` / `--no-comments` / `--no-transcripts` | 强制本地转写 / 跳过评论 / 只要标题简介 |
| `chekhovsgun import <file>` | 从 json/jsonl/csv/txt 导入 |
| `chekhovsgun capture <url> [--file urls.txt]` | 按 URL 收一页进来（扩展做的就是这件事） |
| `chekhovsgun hydrate` | 给只存了链接的收藏补抓正文 |
| `chekhovsgun search "查询"` | 搜自己的收藏 |
| `chekhovsgun relate <url>` | 模拟：刷到这个视频会弹什么 |
| `chekhovsgun mark <url> --digested` | 标记已学完 / 不再提醒 / 打标签 |
| `chekhovsgun items --status active` | 列出还欠着的收藏 |
| `chekhovsgun tray` | 后台常驻，托盘图标 |
| `chekhovsgun serve [--open]` | 前台起服务 + 仪表盘 |
| `chekhovsgun reindex` | 换了 embedding 后重建向量 |

---

## 遇到问题

- **点收藏没反应 / 刚装或刚升级后没反应：** 已经打开的网页会自动接上；个别页面点收藏还是没反应，就刷新那一个页面。
- **找不到扩展图标：** 点浏览器工具栏的拼图图标，把 ChekhovsGun 固定（pin）出来。
- **卡片一直不弹：** 要先收藏满 15 条。满了以后，只在内置站点的单条内容页和站内搜索的结果页上弹，信息流里不弹（抖音推荐流例外），见[收藏太少时它不会弹](#收藏太少时它不会弹)。
- **卡片弹了但没有 AI 讲解：** 卡片上会写明原因（密钥被拒、找不到模型、额度用完、超时），去设置页点「测试一下」核对，或在卡片上点「再试一次」。没写原因的有两种：站内搜索结果页上的卡片只提醒、不讲；或者这条被判成了搞笑、音乐这类只提醒不讲的内容。
- **升级后收藏库是空的：** 多半是装成了另一个目录里的另一个扩展。回到旧目录加载，在旧的那个里点「导出备份」，再在新的里「导入备份」；升级前先导出是最稳的。
- **升级后端程序后打不开新版 / 提示旧版还在运行：** 先在托盘图标上右键 →「退出」关掉旧版，再打开新版。如果提示端口被系统保留（不是被别的程序占用），在 `config.toml` 的 `[server]` 里把 `port` 改成别的数字，再到扩展设置里把「服务地址」改成同一个端口。
- **设置页一直显示「还没连上」后端：** 后端是单独的程序，要先运行它，见
  [可选的 Python 后端](#可选的-python-后端)。Windows 打包版的日志是 `chekhovsgun.log`，在数据目录里（位置见下面的「数据放在哪」）；其他方式启动的，日志就在终端里。
- **某个网站收不进来：** 站点规则会随网站改版失效，请[提交 Issue](https://github.com/JaspinXu/ChekhovsGun/issues/new/choose)，附上浏览器和系统、扩展版本、网址（涉及隐私可以只写域名）。

没有解决？到 [GitHub Issues](https://github.com/JaspinXu/ChekhovsGun/issues) 反馈。

---

## 数据放在哪

<details>
<summary>展开</summary>

| 内容 | 位置 |
| --- | --- |
| 扩展的收藏库 | 浏览器 profile 里的 IndexedDB（`chekhovsgun`）——条目、分块、向量 |
| 扩展的设置 | `chrome.storage.sync`；AI 讲解的设置和密钥只在本机的 `chrome.storage.local` |
| 本地语义模型 | `extension/models/`，由 `npm run fetch-model` 拉取，不进仓库 |
| 后端索引（可选） | `$CHEKHOVSGUN_HOME/index.db`（默认 `~/.chekhovsgun/`，Windows 在 `%LOCALAPPDATA%\chekhovsgun`，设了 `XDG_DATA_HOME` 就在它下面的 `chekhovsgun`） |
| 后端配置 | 同目录下的 `config.toml`，或环境变量（见 `.env.example`） |
| 凭据 | 只在你的环境变量/配置文件里；API 返回时一律打码 |

默认采集与检索在本地运行。可选后端监听 `127.0.0.1`；平台同步会访问对应平台。若配置远程 embedding 或 LLM 服务，请求会向服务商发送文本。扩展偏好设置使用浏览器同步存储，AI 讲解的密钥不同步，收藏正文保存在本地 IndexedDB。没有遥测。

</details>

---

## 开发

<details>
<summary>展开</summary>

```bash
npm install && npm test     # 扩展的引擎，不需要浏览器
pip install -e ".[dev]"
pytest                      # 后端
pytest tests/test_relevance.py -v   # 检索质量的黄金集回归
node scripts/eval-relevance.mjs     # 扩展检索的评测集，说明见 eval/README.md
```

`extension/core/` 里的 JavaScript 引擎是 Python 那套的移植，靠**从真实 Python 函数抓出来的 fixture** 钉死：分词结果、分块边界、chunk id、URL 身份，以及
coverage/confidence 的算术，全都必须逐字节一致。改了任何一边都要用
`python scripts/gen_fixtures.py` 重新生成。排序本身是按行为对比而不是按数值对比的，因为两个引擎故意用了不同的哈希函数，也就是不同的向量空间。

`extension/core/` 不 import 任何浏览器相关的东西——没有 `chrome.*`、没有 DOM、没有 `fetch`，而且有测试盯着这一点。存储被隔离在一个文件里（`extension/platform/idb.js`），所以之后的 Android 端可以原样复用这套引擎，换成 SQLite 实现就行。

`tests/test_relevance.py` 是最值得看的一个文件：它把「该弹」和「不该弹」的具体例子钉死了。任何检索改动只要破坏了其中一条就会红。跨语言的几条用的是哈希编码器，它做不到，所以标成 strict xfail（预期失败）。

想给后端加一个同步来源（知乎、Pocket……），只需要实现
`chekhovsgun/adapters/base.py` 里的方法：必须有的只有「列出收藏」（`list_saved`），取正文和认 URL 按需要加。其余代码不知道 chunk 是从哪来的。

</details>

---

## 打包

<details>
<summary>展开</summary>

```bash
npm run build                       # → dist/chekhovsgun-<版本>-{lite,with-model}.zip
```

跑过 `npm run fetch-model` 就打出 `with-model` 的包，否则是 `lite`；构建时会明确告诉你打的是哪一种，因为这两者差了约 62 MB，检索质量上也是实打实的差别。

可选的后端：

```bash
pip install -e ".[tray]" pyinstaller
pyinstaller chekhovsgun.spec        # → dist/ChekhovsGun(.exe)
```

打出来的单文件双击就是托盘模式；带参数运行时它仍然是完整的 CLI
（`ChekhovsGun.exe ingest --source bilibili`），所以一个二进制两用。
Windows 版没有自己的控制台窗口：在终端里运行时输出照样打回这个终端，但提示符会先回来；想让终端等它跑完，在 PowerShell 里加 `| Out-Host`。打 tag 推上去会由 CI 自动构建三个平台的后端、`lite` 和 `with-model` 两个扩展包，以及 `SHA256SUMS.txt`，发到一个草稿 Release 里，写好说明再手动发布。

</details>

---

## 已知限制

- `lite` 包和没跑过 `npm run fetch-model` 的源码目录，用的是 BM25 加哈希编码器，没有真正的语义，换了说法的内容大多找不到。
- **跨语言要装本地模型，收藏只有标题时会漏掉不少。** 中文页面想找英文收藏（或者反过来），评测的 52 页里，收藏有正文时找到 46 页，只有标题时 31 页；哈希向量里中英文没有共享特征，基本找不到。两种语言各要存满 8 条，卡片仍然只列当前平台的收藏。
- **搜视频里说过的话，只有 B 站行。** 点收藏时字幕顺手收进来；以前收藏的，在收藏库点一次「收字幕」，一条约 1.6 秒（实测连着 401 条没有被限流，其中 72% 有字幕，其余本来就没有）。按字面找：286 个视频里挑 47 段，搜原话或关键词 47 次都排第一，用自己的话问 39 次排第一。一个视频有好几集时只收第一集；YouTube 的字幕要验证令牌，扩展拿不到。
- 卡片上「跳到那一秒」：B 站看字幕，YouTube 看简介里的章节，没有就从头播；45 道题里 36 次正好挑中讲那件事的一段，42 次差不超过一段（约一分钟）。热评、YouTube 字幕和 Whisper 转写要靠可选后端同步。
- **AI 讲解的细节可能走样**（见[上面](#让-ai-现场讲一遍可选)）；「可讲」偶尔会把预告、盘点这类本该只提醒的也讲了。只存了标题的抖音收藏讲之前补不了原文，YouTube 收藏只补得到简介（字幕要 YouTube 的验证令牌，扩展拿不到）；扫描收藏夹收来的抖音收藏没有「章节要点」。没填密钥时，没有「这条是不是知识」的筛选，搞笑视频和教程一样会弹。
- 收藏夹扫描会翻页、也能扫虚拟列表，但网站自己不再返回的条目（已删除、设为私密）扫不到：小红书「收藏」显示 190 条时实际只拿得到 149 条。不开后端时，不会在后台抓正文。
- Medium 上挂在自有域名下的专栏（如 itnext.io）不在内置规则的域名里，用扩展图标收。
- B 站 SESSDATA 约一个月过期；YouTube OAuth token 一小时过期，长期同步需要自己刷新。
- Whisper 兜底需要本机有 ffmpeg，且是 CPU 密集的；第一次运行会下载模型。
  Release 里下载的后端程序不带 Whisper，要转写得从源码装 `pip install -e ".[whisper]"`。
- YouTube 评论走 Data API，关闭评论的视频返回 403，这是正常的，会跳过。
- 扩展在 YouTube Shorts 上可用，但竖屏信息流切换很快，默认 1.4 秒防抖可能仍偏敏感。
- **卡片只用当前平台的收藏。** 这是故意的：在 B 站刷到的视频，哪怕你在知乎收藏过讲同一件事的回答，也不会提醒；跨平台要靠主动搜索。内置规则以外的网站算同一个平台「网页」，而这些网站上扩展不读页面、不弹卡片，所以从这些网站收进来的只能搜到。
- **信息流页面上故意不弹。** 卡片只出现在单条内容自己的页面，和站内搜索的结果页上。知乎、小红书首页同屏十几条，猜「你正在看哪一条」猜不准，弹出来就是骚扰。抖音推荐流一屏只放一条，知道你在看哪条，所以照常弹。
- 站点规则本质上是一堆选择器，选择器会失效。某个站点的规则坏掉时会退回通用抽取器而不是直接报错，但专用规则一定比通用的准，所以要修的文件是 `extension/recipes.js`。
- 收进来的是你的浏览器当时看得到的东西。付费墙后面的、或者完全靠 JS 渲染的页面，可能只收到一个标题。
- **只能装在电脑上的 Chromium 内核浏览器里。** 扩展的后台跑在 Chrome 式的 service worker 里，本地语义模型跑在只有 Chromium 才有的 offscreen 文档里。Firefox 的 Manifest V3 后台用的还是 event page，也没有 offscreen；Safari 的扩展要另外用 Xcode 打包成 Mac 应用。手机上的 Chrome 不支持扩展。
- 桌面浏览器不是大多数人刷信息流的地方——手机端才是，那是另一个工程。
  `POST /api/relate` 现在接受任意 URL 加文本并给出结果，这就是留给手机端的接口；但手机端本身还不存在。

---

## License

MIT
