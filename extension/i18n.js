/* The interface in Chinese and English.
 *
 * The Chinese sentence is the key, as in gettext: the code reads as what the
 * user sees, a sentence without an entry falls back to Chinese instead of
 * showing a key, and extension/test/i18n.test.js fails when one is missing.
 *
 * chrome.i18n (the `_locales` folder) only names the extension in the browser
 * and the stores: it follows the browser's language and cannot be switched
 * from inside, which is the point of the 语言 setting.
 *
 * A classic script, shared by the content scripts and the extension's pages.
 * {n} is filled in; {n|thing|things} is the number with its noun.
 */
(() => {
  "use strict";

  const EN = {
    // ---- names of sites
    "B站": "Bilibili", "哔哩哔哩": "Bilibili", "抖音": "Douyin", "知乎": "Zhihu", "小红书": "RedNote",
    "公众号": "WeChat", "微信公众号": "WeChat articles", "微博": "Weibo", "掘金": "Juejin", "简书": "Jianshu",
    "豆瓣": "Douban", "网页": "Web page", "本地": "Local",
    "收藏夹": "favourites", "YouTube 稍后观看": "YouTube Watch later", "B站收藏夹": "Bilibili favourites",
    "抖音收藏": "Douyin favourites", "TikTok 收藏": "TikTok favourites", "知乎收藏夹": "Zhihu collections",
    "小红书收藏": "RedNote collection", "X 书签": "X bookmarks",
    "点主页上的「收藏」标签": "Press the Favorites tab on your profile",
    "点开一个收藏夹": "Open one of your collections",
    "没扫完：你中途离开了收藏夹": "Not finished: you left the folder midway",
    "回到收藏夹再扫一次就能收全，已经有的不会重复。": "Go back and scan again for the rest; nothing is saved twice.",

    // ---- shared
    "，": ", ",
    "English": "中文",
    "语言": "Language", "跟随浏览器": "Same as the browser",
    "遇到问题？": "Need help?",
    "https://github.com/JaspinXu/ChekhovsGun#遇到问题": "https://github.com/JaspinXu/ChekhovsGun/blob/main/README.en.md#troubleshooting",
    "收藏库": "Library",
    "今天": "today", "昨天": "yesterday", "{n} 天前": "{n} days ago", "{n} 个月前": "{n|month|months} ago", "{n} 年前": "{n|year|years} ago",
    "{when}收藏": "saved {when}", "{when}导入": "imported {when}",
    "跳到 {at}": "Jump to {at}", "读那一段": "Read that part", "打开": "Open",
    "评论": "comment", "简介": "description",
    "学完了": "Got it", "未命名收藏": "Untitled",
    "没有完全对得上的，{n} 条可能相关": "Nothing matches exactly; {n} might be related",

    // ---- the card
    "ChekhovsGun：你收藏过相关的": "ChekhovsGun: related things you saved",
    "点击折叠 / 展开": "Fold or unfold",
    "你收藏过 {n} 条相关的": "You saved {n|related thing|related things}",
    "关闭": "Close",
    "以后打开这个页面不再弹出": "Never show the card on this page again",
    "这个页面不再提醒": "No reminders here",
    "以后搜这个词不再弹出": "Never show the card for this search again",
    "搜这个不再提醒": "Not for this search", "搜这个不会再提醒": "No more reminders for this search",
    "在收藏库里搜": "Search my library",
    "翻一条旧的": "One from the pile", "换一条": "Another one",
    "{n} 年前的今天，你收藏了这条": "{n|year|years} ago today, you saved this",
    "{n} 年前的今天，你收了：": "{n|year|years} ago today you saved:", "翻到一条旧的：": "From the pile:",
    "看完了，以后不再因为它提醒你": "You know this one now: no more reminders about it",
    "不相关": "Not related", "它和这个页面没关系，在这里别再提它": "It has nothing to do with this page: do not bring it up here again",
    "✓ 学完了": "✓ Got it",
    "这个页面不会再提醒": "No more reminders on this page", "在设置里可以恢复": "You can undo this in the settings",
    "这里先不提醒": "Not reminding you yet", "收藏再多一些，刷到相关内容时才会提醒你": "Save a few more things first; then related pages will bring them up",
    "AI 讲解": "AI explanation", "正在想…": "Thinking…", "再试一次": "Try again",
    "密钥被拒绝了，去设置里检查一下。": "The key was refused. Check it in the settings.",
    "找不到这个模型或接口地址，去设置里检查一下。": "No such model or address. Check them in the settings.",
    "请求太频繁，或者额度用完了。": "Too many requests, or the credit has run out.",
    "AI 太久没回应。": "The AI took too long to answer.",
    "模型想得太久，没来得及讲。换个不带推理的模型会好些。": "The model spent all its time thinking. One without reasoning works better.",
    "连不上 AI 服务。": "Could not reach the AI service.",
    "AI 讲解已经关掉了。": "AI explanations are switched off.",
    "AI 设置刚改过。": "The AI settings have just changed.",
    "这次没讲出来。": "No explanation this time.",

    // ---- saving, on a site
    "扩展刚更新过，刷新一下这个页面再收藏": "The extension was just updated. Refresh this page, then save",
    "扩展刚更新过？刷新一下页面再试": "Was the extension just updated? Refresh the page and try again",
    "没能收进来": "Could not save it",
    "正在收进 ChekhovsGun…": "Saving to ChekhovsGun…", "已收进 ChekhovsGun": "Saved to ChekhovsGun",
    "这次没有收进来": "Not saved this time", "自动收藏在设置里关掉了": "Automatic saving is off in the settings",
    "已更新这条收藏": "Updated this save",
    "再来 {n} 条，我就开始提醒你": "{n} more and I start reminding you",
    "刷到相关的，我就叼回来给你": "When something related comes up, I bring it back",
    "这条没有收进 ChekhovsGun": "This one did not go into ChekhovsGun",
    "打开那条内容，点浏览器右上角的 ChekhovsGun 图标就能收进来": "Open it, then press the ChekhovsGun icon at the top right of the browser",

    // ---- scanning favourites
    "把这个收藏夹收进 ChekhovsGun": "Save this whole list to ChekhovsGun",
    "扫描没完成": "The scan did not finish",
    "页面在扫描时变了。刷新页面后再点一次「把这个收藏夹收进 ChekhovsGun」": "The page changed while scanning. Refresh it and press “Save this whole list to ChekhovsGun” again",
    "正在扫描收藏夹…": "Going through your favourites…",
    "已找到 {n} 条，扫完之前别切走这个标签页": "Found {n} so far. Keep this tab in front until it is done",
    "已找到 {n} 条（第 {page} 页），扫完之前别切走这个标签页": "Found {n} so far (page {page}). Keep this tab in front until it is done",
    "没找到可以收的条目": "Found nothing to save here", "这个收藏夹可能是空的，也可能是网站改版了": "The list may be empty, or the site may have changed this page",
    "{n} / {total} 条": "{n} of {total}",
    "没能全部收进来": "Not everything was saved",
    "已经收进 {n} 条，": "{n} are in. ",
    "收藏库共 {n} 条，再收 {left} 条开始提醒": "{n} in your library; {left} more and reminders start",
    "收藏库共 {n} 条，刷到相关内容会提醒你": "{n} in your library. Related pages will bring them up",
    "很多": "Plenty",
    "收进来 {n} 条": "Saved {n}",
    "{n} 条已经有了 · ": "{n} already there · ", "{n} 条未能保存 · ": "{n} could not be saved · ",
    "{n} 条补全了 · ": "{n} filled in · ", "{n} 条已失效 · ": "{n} no longer there · ",
    "现在就试一下": "Try it now",
    " · 已交给本地服务补正文": " · the local service is fetching the full text",
    "正在打开你的{what}…": "Opening your {what}…",
    "打开后会自动扫描，扫完之前别切走这个标签页": "The scan starts by itself. Keep this tab in front until it is done",
    "这个收藏夹里还没看到条目": "Nothing in this list yet", "还在等它加载；是空的话，换一个收藏夹": "Still waiting for it to load. If it is empty, open another one",
    "打开你的{what}": "Open your {what}",
    "到了收藏夹会自动开始扫描；还没登录的话，先登录": "The scan starts once you are there. Sign in first if you have not",

    // ---- the popup
    "正在看看你的收藏…": "Looking through your saves…",
    "收进 ChekhovsGun": "Save to ChekhovsGun",
    "把这个收藏夹整个收进来": "Save this whole list",
    "一键导入已有的收藏": "Import what you already saved",
    "搜索你的收藏": "Search your saves", "搜你收藏过的内容": "Something you saved", "搜索": "Search", "搜索结果": "Search results",
    "刷到相关内容时提醒我": "Remind me when something related comes up",
    "点网站的「收藏」时自动收进来": "Save here too when I press a site's own save button",
    "全部设置": "Settings", "本地服务": "Local service",
    "这个页面收不进来": "This page cannot be saved",
    "打开一篇文章、一个视频或一条帖子再点": "Open an article, a video or a post first",
    "先打开一条具体内容再收": "Open a single item first",
    "再收一次，更新内容": "Save again to update it", "这一页已经收过了": "You already saved this page",
    "正在收…": "Saving…",
    "读不到这个页面的内容，浏览器自带的页面收不了。": "I cannot read this page. The browser's own pages cannot be saved.",
    "没能收进来，再试一次。": "That did not work. Try again.",
    "已更新 ✓": "Updated ✓", "已收进 ChekhovsGun ✓": "Saved to ChekhovsGun ✓",
    "只收了标题：这个页面读不到正文（比如 PDF），之后按标题能搜到它": "Only the title was saved: the text of this page cannot be read (a PDF, for example). You can find it by its title",
    "收好了！再来\u00a0{n}\u00a0条，我就开始提醒你。": "Got it! {n} more and I start reminding you.",
    "收好了！刷到相关的，我就叼回来。": "Got it! I bring it back when it matters.",
    "正在搜…": "Searching…", "没搜成，再试一次": "The search failed. Try again",
    "没找到相关的收藏，换个更具体的词试试": "Nothing found. Try a more specific word",
    "没有完全对得上的，这 {n} 条可能相关": "Nothing matches exactly; these {n} might be related",
    "找到 {n} 条": "Found {n}",
    "收藏库打不开了，试试重新加载扩展。": "Your library will not open. Try reloading the extension.",
    "已收 {n} 条": "{n} saved", "还没有收藏": "Nothing saved yet", "满 {n} 条开始提醒": "Reminders start at {n}",
    "再收\u00a0{n}\u00a0条，我就开始提醒你。": "{n} more and I start reminding you.",
    "我是小契。你只管收藏，该看的时候我叼回来。": "I'm the gull. You just save; I bring it back when it matters.",
    "收藏太少时判断不准，先不打扰你。搜索现在就能用。": "With so few saves I would guess wrong, so I stay quiet. Search already works.",
    "照常点网站自己的「收藏」就会收进来。": "Press a site's own save button as usual and it lands here.",
    "{n} 条收藏，已学完 {done} 条": "{n|save|saves}, {done} learned", "学完率 {n}%": "{n}% learned",
    "提醒关着，我先睡会儿。": "Reminders are off. Time for a nap.",
    "在听着呢，刷到相关的就叼给你。": "Keeping watch. When something related comes up, you get it.",
    "语义模型已就绪": "Semantic model ready", "语义模型建索引中 {n}%": "Semantic model indexing, {n}%",
    "语义模型加载中": "Semantic model loading", "语义模型没能加载，先用关键词匹配": "The semantic model did not load; matching by keywords for now",
    "语义模型已关闭": "Semantic model off", "轻量版：按关键词匹配": "Lite version: matches by keywords",
    "已接上本地服务": "local service connected",

    // ---- the library
    "ChekhovsGun 收藏库": "ChekhovsGun Library",
    "正在读取…": "Loading…", "导出": "Export", "导入": "Import",
    "导入平台收藏": "Import favorites", "导出备份": "Export backup", "导入备份": "Import backup",
    "我是小契。你只管收藏，该看的时候我叼回来给你。": "I'm the gull. You just save; I bring it back when it matters.",
    "去看我的收藏": "Show my saves",
    "你的收藏主要在哪？": "Where do you save things?",
    "点一个就开始收，要先在这个浏览器里登录过。B站、知乎、GitHub 在这里直接收完；别的会打开新标签页自己往下翻，翻完之前别切走。":
      "Pick one to start; you need to be signed in to it in this browser. Bilibili, Zhihu and GitHub come in right here. The others open in a new tab and scroll by themselves: keep that tab in front until it is done.",
    "正在收{site}…": "Saving from {site}…",
    "{site}收好了：": "{site} is done: ", "新收 {n} 条": "{n} new", "补全 {n} 条": "{n} filled in", "{n} 条早就有了": "{n} already there",
    "{n} 条已失效": "{n} no longer there", "{n} 条没存成": "{n} could not be saved", "。": ".",
    "{site}没收完，已经收进 {n} 条。过一会儿再点一次，会接着收。": "{site} stopped answering after {n}. Press it again in a while to go on from there.",
    "现在就试一下，用你自己的收藏": "Try it now, with your own saves",
    "你打开": "You open", "我叼回": "I bring back", "打开试试": "Open it",
    "你收藏过 1 条相关的": "You saved 1 related thing",
    "注意力机制图解：Q、K、V 是怎么算出来的": "Attention, drawn: where Q, K and V come from",
    "3 个月前收藏": "saved 3 months ago",
    "注意力": "Attention", "分数就是": " is each ", "和每个": " dotted with every ", "做点积，所以要除以根号 d……": " and then divided by √d…",
    "跳到 12:20": "Jump to 12:20",
    "刷到相关视频时，它这样出现": "This is how it turns up on a related video", "再看一次": "Play again",
    "以后照常点网站自己的「收藏」": "From now on, just use each site's own save button",
    "在上面这些平台，以及微博、掘金、CSDN、简书、Medium，点收藏就会自动收进来。别的网站，点工具栏上的小契收。点了没反应的话，刷新一下那个页面。":
      "On the sites above, and on Medium, Weibo, Juejin, CSDN and Jianshu, whatever you save there lands here too. Anywhere else, press the gull in the toolbar. If nothing happens, refresh that page.",
    "把小契固定到工具栏": "Pin the gull to the toolbar",
    "点地址栏右边的拼图图标（Edge 里叫「扩展」），在 ChekhovsGun 那一行点图钉。点开它可以搜你的收藏、收下当前页。":
      "Press the puzzle piece to the right of the address bar (“Extensions” in Edge), then the pin next to ChekhovsGun. Open it to search your saves or save the current page.",
    "筛选收藏": "Filter your saves", "搜标题、作者，或者里面讲过的一句话": "Search titles, authors, or something that was said",
    "按状态筛选": "Filter by status", "全部": "All", "待看": "To revisit", "已学完": "Learned", "不再提醒": "Muted",
    "按来源筛选": "Filter by site", "全部来源": "All sites", "显示更多": "Show more",
    "✓ 已收 {n} 条": "✓ {n} saved", "导入收藏": "Import", "没能打开那个页面": "Could not open that page",
    "可以了！以后刷到相关的，我就叼着它出现在右下角。": "All set! When something related comes up, I turn up at the bottom right with it.",
    "收好\u00a0{n}\u00a0条了！再来\u00a0{left}\u00a0条，我就开始提醒你。": "{n} saved! {left} more and I start reminding you.",
    "已收 {n} 条，提醒已经开始了": "{n} saved, reminders are on",
    "又学完一条，一共 {n} 条了！": "Another one learned. That makes {n}!",
    "读不到收藏库": "Could not read your library",
    "{n} 条收藏，学完 {done} 条": "{n|save|saves}, {done} learned",
    "{site}（{n}）": "{site} ({n})",
    "标题里 {n} 条": "{n} by title", "标题里 {n} 条，正文里还有 {more} 条": "{n} by title, {more} more in the text",
    "没有符合的收藏": "No saves match", "可能和「{q}」相关的": "Might be related to “{q}”",
    "正文里讲到「{q}」的": "“{q}” in the text", "标题里没有「{q}」，正文里讲到的": "No title has “{q}”; these mention it in the text",
    "正在搜正文…": "Searching the text…", "清除筛选": "Clear the filter",
    "只有标题": "Title only", "收的时候没读到正文。打开原页面再收一次可以补上。": "The text could not be read when it was saved. Open the page and save it again to add it.",
    "恢复提醒": "Remind me again", "看收进了什么": "What was saved", "收起": "Hide",
    "删除": "Delete", "确认删除": "Delete it", "取消": "Cancel", "已删除「{title}」": "Deleted “{title}”",
    "{what}时数据太大或扩展刚被更新，请刷新这个页面后重试。": "{what} failed: too much data, or the extension was just updated. Refresh this page and try again.",
    "{what}失败": "{what} failed",
    "正在导出 {n} / {total}…": "Exporting {n} of {total}…",
    "已导出 {n} 条收藏。在另一个浏览器的收藏库里点「导入备份」就能搬过去。": "Exported {n|save|saves}. Press “Import backup” in another browser's library to move them there.",
    "这个文件不是有效的 JSON": "This file is not valid JSON", "这不是 ChekhovsGun 导出的收藏库文件": "This is not a library exported by ChekhovsGun",
    "正在导入 {n} / {total}…": "Importing {n} of {total}…",
    "{why}已导入 {n} 条；再选一次同一个文件会从断点继续。": "{why} {n} were imported; choose the same file again to go on from there.",
    "，{n} 条已存在已跳过": ", {n} already there", "，{n} 条没能导入": ", {n} could not be imported",
    "导入完成：新增 {added} 条，更新 {updated} 条{more}。": "Import finished: {added} added, {updated} updated{more}.",
    "读不到这个页面的标题和正文，没有收": "Could not read this page's title and text, so nothing was saved",
    "导入的数据格式不对": "The imported data has the wrong format",

    // ---- the settings
    "ChekhovsGun 设置": "ChekhovsGun Settings", "设置": "Settings",
    "收藏、索引和检索都在这个浏览器里完成，不会发到别处。改动自动保存。": "Saving, indexing and searching all happen in this browser and go nowhere else. Changes save themselves.",
    "已保存": "Saved",
    "提醒": "Reminders", "卡片默认折叠，只露出标题栏": "Start with the card folded, only its title showing",
    "同一个页面多久之内不重复提醒（分钟）": "Minutes before the same page may remind me again",
    "填 0 表示每次打开都提醒。": "0 means every time I open it.",
    "卡片上最多列几条收藏": "Most saves to list on a card", "全部恢复提醒": "Bring all reminders back",
    "收藏": "Saving", "点网站自己的「收藏」按钮时，自动收进 ChekhovsGun": "Save to ChekhovsGun when I press a site's own save button",
    "关掉之后仍可以点扩展图标手动收。有的网站收藏和取消收藏是同一个按钮，读不出状态时按「收藏」处理，多收的可以在":
      "With this off you can still save from the toolbar icon. On some sites saving and unsaving are the same button; when its state cannot be read it counts as saving. Remove any extras in the ",
    "里删掉。": ".",
    "在哪些网站上用": "Sites", "关掉某个网站后，那里既不提醒，也不自动收。": "On a site you switch off there are no reminders and nothing is saved.",
    "语义模型": "Semantic model", "有模型时用它来判断相关性": "Use the model, when there is one, to judge what is related", "正在检查…": "Checking…",
    "AI 讲解（可选）": "AI explanation (optional)", "卡片弹出时，让 AI 把相关的收藏讲一遍": "When a card appears, have an AI walk me through the related saves",
    "AI 先挑掉不相关的，再讲能学到东西的那几条。用你自己的密钥，只存在这台电脑上；不打开就不会联网。":
      "The AI drops what is not related, then explains the ones worth learning from. It uses your own key, kept on this computer only; nothing goes online while this is off.",
    "选服务商，填密钥": "Provider and key",
    "发给服务商的只有：当前页面的平台、标题、作者、标签、简介，和最多 5 条候选收藏的标题、作者、匹配到的原文段落；不发网址，不发别的收藏。只存了标题的收藏（扫描收藏夹收来的），会先去 B 站、小红书、YouTube、GitHub 取简介、字幕或正文，存在本机。":
      "The provider gets only this: the page's platform, title, author, tags and description, and the titles, authors and matching passages of up to 5 saves. No addresses, none of your other saves. For a save that has only a title (from a scanned list), its description, subtitles or text is first fetched from Bilibili, RedNote, YouTube or GitHub, and kept on this computer.",
    "搞笑、音乐这类照常提醒，只是不讲。讲的细节可能有出入，以原视频、原帖为准。选不带推理的模型（如 deepseek-chat）会快很多。":
      "Comedy, music and the like still get a card, just no explanation. Details can be off: the original video or post is right. Models without reasoning (deepseek-chat, for example) are much faster.",
    "选一家，地址和模型自动填好": "Pick one; the address and model fill themselves in",
    "DeepSeek（推荐，最快）": "DeepSeek (recommended, fastest)", "Claude（误弹最少）": "Claude (fewest wrong cards)", "其他（自己填）": "Another (fill it in)",
    "服务商类型": "Kind of provider", "OpenAI 兼容（OpenAI、DeepSeek、通义、Kimi 等）": "OpenAI compatible (OpenAI, DeepSeek, Qwen, Kimi and others)",
    "接口地址": "API address", "模型": "Model", "密钥": "Key", "测试一下": "Test it",
    "本地服务（可选）": "Local service (optional)", "同时使用本机的 ChekhovsGun 服务": "Also use the ChekhovsGun service on this computer",
    "不开也完全能用。开了之后多出：给扫描到的链接补正文、Whisper 本地转写、YouTube 播放列表和 B 站收藏夹批量同步，两边的结果合并去重。":
      "Everything works without it. It adds the full text of scanned links, local Whisper transcripts, and syncing of YouTube playlists and Bilibili favourites; results from both are merged.",
    "服务地址": "Service address",
    "它是一个单独的程序，扩展没法替你启动。到": "It is a separate program, which the extension cannot start for you. Go to ",
    "下载你系统的包（Windows 是": "and download the package for your system (on Windows", "），解压后双击": "), unzip it and double-click",
    "， 托盘里出现图标就好，这里会自动变成「已连上」。从源码装的运行": ". Once its icon is in the tray this page says “Connected” by itself. From source, run",
    "。": ".",
    "地址要以 http:// 开头，比如 http://127.0.0.1:8700": "The address starts with http://, for example http://127.0.0.1:8700",
    "正在加载模型…": "Loading the model…", "已关闭，改用关键词匹配。": "Off; matching by keywords instead.",
    "没有授权访问本机地址，已保持关闭。": "Access to this computer's address was not allowed, so it stays off.",
    "例如 gpt-4o-mini、deepseek-chat": "for example gpt-4o-mini or deepseek-chat",
    "Claude 开发者平台": "the Claude developer platform", "DeepSeek 开放平台": "the DeepSeek platform",
    "还没有密钥？到": "No key yet? Create one on ", "创建一个，粘贴到下面的「密钥」里，再点「测试一下」。": ", paste it under “Key” below, then press “Test it”.",
    "接口地址要以 https:// 开头。": "The API address starts with https://.",
    "没有授权访问这个服务商，AI 讲解没有开启。": "Access to this provider was not allowed, so AI explanations stay off.",
    "先选一家服务商，填好密钥，再勾上。": "Pick a provider and fill in the key first.",
    "先填好密钥，再勾上。": "Fill in the key first.", "先填好接口地址、模型和密钥，再勾上。": "Fill in the API address, the model and the key first.",
    "已开启：卡片弹出时会讲一遍。": "On: cards now come with an explanation.", "已关闭，不会再联网。": "Off: nothing goes online any more.",
    "换了服务商：填好密钥，再打开 AI 讲解。": "New provider: fill in its key, then switch AI explanations on.",
    "先填密钥。": "Fill in the key first.", "测试中…": "Testing…", "没有收到回应。": "No answer came back.",
    "连通了，可以用。": "Connected. It works.", "连上了，但模型没有回答，换个模型试试。": "Connected, but the model gave no answer. Try another model.",
    "等了 10 秒没有回应，检查地址或网络。": "No answer in 10 seconds. Check the address or your network.",
    "密钥被拒绝了，检查密钥是否填对、有没有这个模型的权限。": "The key was refused. Check that it is right and may use this model.",
    "找不到这个地址或模型，检查地址和模型名。": "No such address or model. Check both.",
    "连不上，检查地址、网络，以及是否允许访问这个网站。": "Could not connect. Check the address, your network, and whether access to this site is allowed.",
    "读不到本地索引状态。": "Could not read the state of the local index.",
    "已就绪：{model}。换了说法的内容也更容易对上。": "Ready: {model}. Things said in other words match more easily too.",
    "已加载 {model}，正在给已有收藏重建索引 {n}%，没建好的部分照样按关键词匹配。": "{model} loaded; re-indexing your saves, {n}%. The rest still matches by keywords.",
    "这是不带模型的轻量版，按关键词匹配，照常可用。想要语义匹配，把 Releases 里的 with-model.zip 解压覆盖到现在这个目录，再在扩展页点刷新。":
      "This is the lite version without the model: it matches by keywords and works as usual. For matching by meaning, unzip with-model.zip from Releases over this folder and refresh the extension.",
    "模型加载中，几秒后就绪。": "The model is loading; a few seconds more.",
    "模型没能加载，先按关键词匹配。": "The model did not load; matching by keywords for now.",
    "模型没能加载（{why}），先按关键词匹配。": "The model did not load ({why}); matching by keywords for now.",
    "{n} 个页面设了「不再提醒」": "{n|page is|pages are} set to stay quiet", "{n} 条提醒标了「不相关」": "{n|reminder is|reminders are} marked “Not related”",
    "已连上本机服务。": "Connected to the local service.", "还没连上本机服务，扩展本身照常可用。": "Not connected to the local service yet; the extension itself works as usual.",
    "这台电脑还没授权访问本机地址，已先关掉。要用就重新勾选，并在弹出的提示里允许。": "This computer has not allowed access to its local address, so this is off for now. To use it, tick the box again and allow it when asked.",
  };
  /** Messages with something from outside in the middle, translated where they are shown. */
  const PATTERNS = [[/^服务返回了错误（(.+)）。$/, "The service returned an error ($1)."]];

  const browserLanguage = () => {
    try {
      return chrome.i18n.getUILanguage();
    } catch {
      return "zh";
    }
  };
  const resolve = (setting) =>
    (setting === "zh" || setting === "en" ? setting : /^zh\b/i.test(browserLanguage()) ? "zh" : "en");

  // An extension page keeps its own copy of the choice: it can be read at once,
  // so the page never shows the other language for a moment. A content script
  // has only the site's localStorage, which is none of its business.
  const ownPage = globalThis.location?.protocol === "chrome-extension:";
  const remembered = () => {
    try {
      return ownPage ? localStorage.getItem("language") : null;
    } catch {
      return null;
    }
  };
  let language = resolve(remembered());
  const choose = (setting) => {
    language = resolve(setting);
    try {
      if (ownPage) localStorage.setItem("language", setting || "auto");
    } catch {
      // only the shortcut is lost
    }
  };

  function t(zh, values) {
    let text = String(zh ?? "");
    if (language === "en") {
      const known = Object.hasOwn(EN, text) ? EN[text] : undefined;
      const pattern = known === undefined && PATTERNS.find(([re]) => re.test(text));
      text = known ?? (pattern ? text.replace(pattern[0], pattern[1]) : text);
    }
    if (!values) return text;
    return text.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (whole, name, one, many) => {
      if (!(name in values)) return whole;
      const value = values[name];
      return one === undefined ? String(value) : `${value} ${Number(value) === 1 ? one : many}`;
    });
  }

  // The names a scan gives a folder itself (recipes.js). A folder you named
  // keeps your name, even when it happens to be a word in the dictionary.
  const FOLDERS = new Set(["收藏夹", "B站收藏夹", "YouTube 稍后观看", "抖音收藏", "TikTok 收藏", "知乎收藏夹", "小红书收藏", "X 书签"]);
  const folderName = (name) => (FOLDERS.has(name) ? t(name) : name || "");

  /**
   * "3 个月前收藏": the whole premise is that you saved it and moved on.
   * `imported`: the site's list did not say when, only the day it came in is known.
   */
  function savedAgo(seconds, imported = false) {
    if (!seconds) return "";
    const days = Math.floor((Date.now() / 1000 - seconds) / 86400);
    const when = days < 1 ? t("今天") : days < 2 ? t("昨天") : days < 30 ? t("{n} 天前", { n: days })
      : days < 365 ? t("{n} 个月前", { n: Math.floor(days / 30) }) : t("{n} 年前", { n: Math.floor(days / 365) });
    return imported ? t("{when}导入", { when }) : t("{when}收藏", { when });
  }

  const ATTRIBUTES = ["placeholder", "title", "aria-label", "href"];
  /** Translate a page's own markup. Text that comes from saves is never in the dictionary's place: it is drawn later. */
  function apply(root) {
    if (language !== "en") return;
    root.lang = "en";
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('[translate="no"]')) continue;
      const [, before, words, after] = node.data.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const key = words.replace(/\s+/g, " ");
      if (key && Object.hasOwn(EN, key)) node.data = before + EN[key] + after;
    }
    for (const name of ATTRIBUTES) {
      for (const element of root.querySelectorAll(`[${name}]`)) {
        const value = element.getAttribute(name);
        if (Object.hasOwn(EN, value)) element.setAttribute(name, EN[value]);
      }
    }
  }

  const ready = (async () => {
    const before = language;
    try {
      choose((await chrome.storage.sync.get({ language: "auto" })).language);
    } catch {
      // no storage: the browser's language stands
    }
    // Chosen on another device since this page was last open.
    if (ownPage && language !== before) globalThis.location.reload();
  })();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync" || !changes.language) return;
      const before = language;
      choose(changes.language.newValue);
      if (ownPage && language !== before) globalThis.location.reload();
    });
  } catch {
    // tests, or a page the extension has left
  }

  if (ownPage) apply(document.documentElement);
  globalThis.ChekhovsGunI18n = { t, folderName, savedAgo, ready, language: () => language, EN };
})();
