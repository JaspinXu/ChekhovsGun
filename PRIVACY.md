# ChekhovsGun 隐私政策 / Privacy Policy

更新日期 / Last updated: 2027-01-02

[中文](#中文) · [English](#english)

## 中文

ChekhovsGun 是一个浏览器扩展（Microsoft Edge、Google Chrome 等）。它把你在网站上收藏过的内容存在你自己的电脑上，在你之后看到相关内容时提醒你。开发者不运营任何服务器，**收不到你的任何数据**。

### 存在你电脑上的内容

- **你的收藏库**：你收藏的页面的网址、标题、作者、简介或正文段落、标签、收藏夹名、收藏时间和状态（待看 / 已学完），以及用来检索的索引和向量。存在浏览器的 IndexedDB 里。
- **扩展的状态**：哪些页面设成了不再提醒、哪些卡片弹过、什么时候弹的等，存在浏览器的扩展存储里。
- **设置**：开关、多久不重复提醒等偏好放在浏览器的同步存储里；如果你开了浏览器的账号同步，这些偏好会随你的浏览器账号同步。收藏库和 AI 服务的密钥**不同步**，只在这台电脑上。

### 扩展读取哪些页面

- 在内置支持的网站上（B 站、YouTube、知乎、小红书、抖音、TikTok、GitHub、X、微博、公众号文章、掘金、CSDN、简书、Reddit、Stack Overflow、Medium 等），扩展在本机读取你打开的内容页（标题、作者、简介或正文），用来在你点网站自己的「收藏」时收进来，以及判断要不要弹出提醒。你在这些网站自己的搜索框里搜东西时，扩展从结果页的网址里读出你搜的词，在本机和收藏比对，已经收藏过就提醒你；为了不重复提醒，弹过卡片的词会记到你关掉浏览器为止，你点了「搜这个不再提醒」或「不相关」的会记在这台电脑上，在设置里可以清掉。收藏夹里的列表只在你要求时才读：在收藏夹页面点「把这个收藏夹收进 ChekhovsGun」（工具栏弹窗里叫「把这个收藏夹整个收进来」），或在收藏库页点某个网站的「导入收藏」。在 B 站、知乎、GitHub，扩展会用你自己的登录状态向该网站取你的收藏列表（标题、作者、简介或正文、收藏时间，和收藏夹页面上看到的是同一份）；在其他网站，扩展会打开你的收藏列表，自动翻完。取到的内容只存在这台电脑上。
- 在其他网站上，只有你点开工具栏里的扩展图标时，才读取当前这一页，看看收过没有；点了「收进 ChekhovsGun」才会存下来。
- 读取和检索都在你的浏览器里完成，开发者收不到；什么时候会联网，见下一节。

### 什么时候会联网

默认情况下扩展不向任何服务器发送你的数据。只有下面两种情况，并且都要你自己打开：

（另外，扩展会用你自己的登录状态，向视频所在的网站取它的字幕或简介，用来找到讲这件事的那一秒、让你能搜视频里说过的话。有三种时候：你收藏一个 B 站视频时；卡片上弹出 B 站、YouTube 的收藏时；你在收藏库里点「收字幕」，或点开一条还没收字幕的 B 站收藏「看收进了什么」时。取到了就不再取；刚发布还没有字幕的，过一天会再问一次。取回的内容只存在这台电脑上，不发给别人。）

1. **AI 讲解（可选，默认关）**。你在设置页填上自己的 AI 服务商（OpenAI 兼容接口或 Anthropic）的地址、模型和密钥，并打开开关之后，卡片弹出时扩展会把下面这些发给**你选的服务商**：
   - 当前页面的平台、标题、作者、标签和最多 600 字的简介（帖子、文章是正文开头）；
   - 最多 5 条候选收藏，每条的标题、作者和最多 3 段匹配到的段落（每段最多 500 字，视频带时间点）。

   不发送网址（段落里出现的链接会去掉）、收藏夹名或你的其他收藏。服务商按它自己的隐私政策处理这些内容。打开 AI 讲解时，浏览器会请你授权访问该服务商的网址；关掉时扩展会交还这个权限。密钥只存在这台电脑上。

   讲到只存了标题的收藏，或还没存字幕的 B 站收藏时，扩展会先用你自己在这些网站上的登录状态，向 B 站、小红书、YouTube 的页面或接口取这一条的简介、字幕或正文，GitHub 走公开接口取 README。取回的内容存在这台电脑上，其中匹配到的段落按上面的限制发给你选的服务商。

2. **本机后端（可选）**。如果你自己在电脑上运行了 ChekhovsGun 的配套程序，并在设置里打开「同时使用本机的 ChekhovsGun 服务」，扩展会把收藏、页面内容和你搜的词（用来找相关的收藏）发给 `127.0.0.1` 上的这个程序。到这一步数据仍然不离开这台电脑；只有你又在那个程序的配置里填了远程的向量或 AI 服务，它才会把文字发给你填的服务商。

### 不做的事

- 没有遥测、统计、崩溃上报和广告。
- 不出售、不出租、不转让任何数据；开发者收不到你的数据。
- 不用你的数据做与这个扩展的功能无关的任何事。
- 对用户数据的使用遵守 [Chrome 应用商店用户数据政策](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)，包括其中的「有限使用」（Limited Use）要求。

### 删除你的数据

- 在扩展的「收藏库」页可以删除单条收藏，也可以先「导出备份」。
- 卸载扩展会删除它存在这台电脑上的全部数据。

### 联系

有问题请到 [GitHub Issues](https://github.com/JaspinXu/ChekhovsGun/issues) 反馈。这份政策改动时会更新本页的日期。

## English

ChekhovsGun is a browser extension (for Microsoft Edge, Google Chrome and others). It keeps what you save on websites on your own computer and reminds you of it when you later come across something related. The developer runs no servers and **receives none of your data**.

### What is stored on your computer

- **Your library**: the address, title, author, description or text passages, tags, folder name, save time and status (to revisit / learned) of the pages you save, plus the index and vectors used to search them. Kept in the browser's IndexedDB.
- **Extension state**: pages you muted, cards already shown and when, and similar, kept in the browser's extension storage.
- **Settings**: switches and preferences (such as how long before a page may remind you again) are kept in the browser's sync storage; if you turned on browser sync they follow your browser account. Your library and your AI provider key are **not** synced and stay on this computer.

### Which pages the extension reads

- On the sites it supports out of the box (Bilibili, YouTube, Zhihu, Xiaohongshu (RedNote), Douyin, TikTok, GitHub, X, Weibo, WeChat articles, Juejin, CSDN, Jianshu, Reddit, Stack Overflow, Medium and others), the extension reads the item page you open (title, author, description or body) on your computer, to save it when you press the site's own save button and to decide whether to show a reminder. When you use one of these sites' own search, the extension reads what you searched for from the address of the results page and compares it with your library on this computer, to tell you if you already saved it; to avoid repeating itself, it remembers until you close the browser which searches already got a card; searches you marked "Not for this search" or "Not related" are kept on this computer until you clear them in the settings. It reads a favourites list only when you ask: by pressing "Save this whole list to ChekhovsGun" on that page (the toolbar popup has the same button), or a site's "Import" button on the library page. For Bilibili, Zhihu and GitHub it asks that site for your lists with your own signed-in session (title, author, description or text, and when you saved it: the same list its favourites page shows); on the others it opens your list there and goes through it. What it reads is kept on this computer.
- On any other site it reads the current page only when you click the extension's icon in the toolbar, and keeps nothing unless you then press "Save to ChekhovsGun".
- Reading and searching happen inside your browser, and nothing reaches the developer; when the extension goes online is described below.

### When the extension goes online

By default the extension sends your data to no server. Only the two cases below do, and you have to turn each on yourself:

(Apart from that, the extension uses your own signed-in session to fetch a video's subtitles or description from the site it is on, to find the second that covers a subject and to let you search what is said in it. It does so when you save a Bilibili video, when a card brings up a Bilibili or YouTube save, and when you press "Get subtitles" in the library or open "What was saved" on a Bilibili save that has none yet. What was fetched is not fetched again; a video just published without subtitles is asked about once more a day later. What it fetches stays on this computer and goes to no one else.)

1. **AI explanations (optional, off by default).** After you enter your own AI provider's address, model and key (an OpenAI-compatible API or Anthropic) in the settings and switch the feature on, each card sends **to the provider you chose**:
   - the current page's platform, title, author, tags and up to 600 characters of its description (for a post or article, the start of its text);
   - up to 5 candidate saves, each with its title, author and up to 3 matched passages (up to 500 characters each, with timestamps for videos).

   No web addresses (links inside passages are removed), folder names or other saves are sent. The provider handles this content under its own privacy policy. Switching the feature on asks you to grant access to that provider's address; switching it off gives the permission back. Your key stays on this computer.

   To explain a save that holds only a title, or a Bilibili save with no subtitles stored yet, the extension first fetches that item's description, subtitles or text from Bilibili, Xiaohongshu (RedNote) or YouTube using your own signed-in session on those sites, and a repository's README from GitHub's public API. What it fetches is kept on this computer; the passages that match are sent to the provider you chose, within the limits above.

2. **Local backend (optional).** If you run ChekhovsGun's companion program on your own computer and turn on the local service in the settings, the extension sends your saves, and the page content or search words it uses to find related ones, to that program at `127.0.0.1`. So far nothing leaves your computer; only if you also enter a remote embedding or AI service in that program's own configuration does it send text to the provider you entered.

### What it does not do

- No telemetry, analytics, crash reporting or ads.
- No data is sold, rented or transferred; the developer receives none.
- Your data is not used for anything unrelated to the extension's features.
- The use of user data complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

### Deleting your data

- You can delete single saves on the extension's library page; press "Export backup" there first if you want a copy.
- Uninstalling the extension deletes everything it stored on this computer.

### Contact

Please report questions on [GitHub Issues](https://github.com/JaspinXu/ChekhovsGun/issues). When this policy changes, the date at the top changes with it.
