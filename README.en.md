<div align="center">

# ChekhovsGun

**The things you saved come find you — right when you're scrolling past something related.**

[简体中文](README.md) · **English**

<img src="docs/assets/v2/hero-en.png" alt="ChekhovsGun: just save it. The thing you saved speaks up when you scroll onto something related" width="100%">

<p>
<img src="https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white" alt="Chrome / Edge extension">
<img src="https://img.shields.io/badge/Retrieval%20core-JavaScript-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript">
<img src="https://img.shields.io/badge/Local%20storage-IndexedDB-5A29E4" alt="IndexedDB">
<img src="https://img.shields.io/badge/Optional%20backend-Python%203.10+-3776AB?logo=python&logoColor=white" alt="Python">
<img src="https://img.shields.io/badge/Backend%20index-SQLite-003B57?logo=sqlite&logoColor=white" alt="SQLite">
<img src="https://img.shields.io/badge/License-MIT-blue" alt="License">
</p>

<h3>
<a href="https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg">Get it for Edge</a> ·
<a href="https://github.com/JaspinXu/ChekhovsGun/releases/latest">Download</a> ·
<a href="https://cdn.jsdelivr.net/gh/JaspinXu/ChekhovsGun@main/docs/assets/film/chekhovsgun-en.mp4">▶ The film</a> ·
<a href="#install-it-in-30-seconds">Install in 30 s</a> ·
<a href="#supported-platforms">Supported platforms</a> ·
<a href="#let-ai-walk-you-through-it-optional">AI explanations</a> ·
<a href="#how-it-works">How it works</a> ·
<a href="#how-retrieval-works-and-why">Retrieval</a> ·
<a href="#known-limitations">Limitations</a>
</h3>

<a href="https://cdn.jsdelivr.net/gh/JaspinXu/ChekhovsGun@main/docs/assets/film/chekhovsgun-en.mp4"><img src="docs/assets/film/poster-en.jpg" alt="Watch the 75-second ChekhovsGun film" width="640"></a>

</div>

<br>

> If a gun hangs on the wall in the first act, it must go off in the third.
> Everything you bookmark deserves the same.

We've all done it: you stumble onto a genuinely great tutorial or a great answer, hit
save, tell yourself you'll read it later, and it stays in that folder forever.
ChekhovsGun inverts the problem. Instead of hoping you'll remember to dig through your
bookmarks, it waits until you're **actually looking** at something related and tells you
"you already saved this" — then reads you the relevant passage from what you saved.

The whole promise is: **just bookmark things.** You don't export anything, you don't
file anything, you don't come back to a reading list. You click the save button you were
already going to click, and the thing comes back to you when it is useful.

Videos and posts both, from platforms with an API and platforms without one. Everything
runs locally by default; optional backend integrations are described below.

> [!TIP]
> The extension is the whole product: no Python, no server, no API key, and capture,
> indexing and retrieval all happen inside the browser. To have AI walk you through a save,
> add your own key (off by default). The optional Python backend only
> adds local Whisper transcription, bulk sync through platform APIs, and body fetching
> for scanned links. Cards stay quiet until the library holds 15 saves,
> which is deliberate; searching on purpose works from the very first one.

<details>
<summary><b>Contents</b></summary>

- [Supported platforms](#supported-platforms)
- [Highlights](#highlights)
- [How it works](#how-it-works)
- [Install it in 30 seconds](#install-it-in-30-seconds)
- [Let AI walk you through it (optional)](#let-ai-walk-you-through-it-optional)
- [Turn on semantic search](#turn-on-semantic-search)
- [The optional Python backend](#the-optional-python-backend)
- [Connect your video accounts](#connect-your-video-accounts)
- [Four content sources](#four-content-sources)
- [The life of a save](#the-life-of-a-save)
- [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted)
- [How retrieval works (and why)](#how-retrieval-works-and-why)
- [That little "read"](#that-little-read)
- [Command line](#command-line)
- [Troubleshooting](#troubleshooting)
- [Where the data lives](#where-the-data-lives)
- [Development](#development)
- [Packaging](#packaging)
- [Known limitations](#known-limitations)
- [License](#license)

</details>

---

## Supported platforms

**Reminders stay on their platform.** A card only draws on what you saved on the platform
you are on: Bilibili brings back Bilibili saves, GitHub brings back the repositories you
starred, and a save from another platform never comes over to interrupt you. To look across
platforms, search from the extension icon (*搜索你的收藏*): that searches everything.

| Platform | Support | Its own save button saves here | One-click folder scan | Card while you browse, and where it opens | Original text fetched for the AI |
| --- | --- | --- | --- | --- | --- |
| **Bilibili** | 🟢 Full | ✅ 收藏 (counts once you press 确定 in the picker) | ✅ Favourite folders | ✅ The second that covers it, when there are subtitles | ✅ Description and subtitles |
| **Xiaohongshu / rednote** | 🟢 Full | ✅ 收藏 | ✅ The profile's 收藏 tab | ✅ Opens the note | ✅ The note's text |
| **Douyin** | 🟢 Full | ✅ 收藏, with the video's 章节要点 | ✅ 我的 > 收藏 (tab in front) | ✅ Opens the video | — |
| **YouTube** | 🟢 Full | ✅ Ticking a playlist under *Save*, or *Save to Watch later*; also from video cards on Home, search and the sidebar | ✅ Playlists | ✅ The second that covers it, when there are subtitles | ✅ Description |
| **X** | 🟢 Full | ✅ Bookmark (on the post's page or in a timeline, Articles too) | ✅ Bookmarks | ✅ Scrolls to and highlights the passage | Not needed: the scan keeps each post's text |
| **GitHub** | 🟢 Full | ✅ Star (a repository's page, and the lists on Trending, search and Stars) | ✅ Stars page | ✅ Highlights the passage in the README | ✅ README |
| **TikTok** | 🟢 Full | ✅ Favorites (a video's page, the For You feed, a video opened from a profile) | ✅ Favorites (tab in front) | ✅ Opens the video | Not needed: the caption is the whole text |
| **Zhihu** | 🔵 Main features | ✅ 收藏 (on a question page, saves that answer) | ✅ Collections | ✅ Scrolls to and highlights the passage | — |
| **Juejin, CSDN** | 🔵 Main features | ✅ 收藏 (pick a folder in the picker) | — | ✅ Scrolls to and highlights the passage | — |
| **WeChat articles, Weibo, Jianshu, Reddit, Stack Overflow, Medium** | ⚪ Basic | Save from the extension icon | — | ✅ Scrolls to and highlights the passage | — |
| **Any other site** | ⚪ Basic | Save from the extension icon (access for that one click) | — | No card; searchable | — |

- 🟢 **Full**: every feature used again and again on real accounts, including AI explanations and platform separation.
- 🔵 **Main features**: the save button and the scan clicked for real in a logged-in browser in 2026-12, checked and undone.
- ⚪ **Basic**: a reading recipe, no save-button hook (WeChat's favourites live in the app, for one). WeChat articles and Medium publications on their own domains are not checked yet.
- **AI explanations** work wherever a card pops. Fetching the original text only matters for saves scanned in as a bare title: Bilibili and Xiaohongshu fetch it first, YouTube its description, GitHub the README; X and TikTok scans already carry each post's text or caption; on Douyin the AI works from the title.
- Site redesigns break recipes; if one stops working, please [open an issue](https://github.com/JaspinXu/ChekhovsGun/issues).

---

## Highlights

<table>
<tr>
<td width="33%" valign="top"><b>Bookmarking is the only step</b><br>Click the site's own save button and that page is in. Nothing to export, nothing to file, no reading list to revisit.</td>
<td width="33%" valign="top"><b>It finds you while you scroll</b><br>The extension recognizes the page you're on, looks through what you saved on <b>this platform</b>, and pops a card on a hit — a video seeks to the second that covers it, a post scrolls to and highlights the passage that does.</td>
<td width="33%" valign="top"><b>Take in the backlog at once</b><br>A one-click scan scrolls and pages through a whole favourites folder and collects every link. Standalone mode initially stores titles and links.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>Hybrid retrieval, built for Chinese</b><br>A BM25 inverted index and vector recall run side by side, fused by rank with RRF, with a separate confidence score deciding whether this is worth interrupting you at all. Chinese is split into character unigrams + bigrams; counters such as 一个 or 三次 do not count as evidence.</td>
<td width="33%" valign="top"><b>AI walks you through it (optional)</b><br>Add your own DeepSeek, Claude or other OpenAI-compatible key: the AI drops the candidates that are not about this page, then explains the related save from its own text and names the moment worth rewatching. Off by default.</td>
<td width="33%" valign="top"><b>Four content sources</b><br>Subtitles (Bilibili CC and AI tracks, YouTube player tracks), top comments, local Whisper transcription as a fallback, and heuristic article extraction for posts.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>The life of a save</b><br>"学完了" on the card retires a save; "不相关" silences it on that page only. The digested rate — not the number of popups — is the success metric, and a re-sync never overwrites your own marks.</td>
<td width="33%" valign="top"><b>Local by default</b><br>Saves and retrieval stay on-device. Optional platform sync and remote AI providers use network requests; no telemetry.</td>
<td width="33%" valign="top"><b>16 platforms built in</b><br>Bilibili, Douyin, Xiaohongshu, YouTube, X, GitHub and TikTok are the most complete, Zhihu, Juejin and CSDN next; see <a href="#supported-platforms">Supported platforms</a>. A new site starts as one entry in <code>extension/recipes.js</code>.</td>
</tr>
</table>

---

## How it works

<img src="docs/assets/v2/pipeline-en.png" alt="System overview: capture → index → retrieve → surface → close the loop; the optional Python backend joins through result-level RRF" width="100%">

1. **Take things in**, two ways that meet in the same place:
   - **The browser extension**, on its own, captures whatever you save on any site. It
     reads the page your already-logged-in browser can see, so there are no credentials
     to hand over. There is also a one-click scan that walks an existing favourites
     folder and takes in the backlog you already have.
   - **Adapters**, if you run the optional Python backend, pull saved videos from YouTube
     playlists / Liked and from Bilibili favourite folders / 稍后再看, with subtitles
     (both Bilibili's human CC tracks and its AI-generated ones) and **top comments**.
     Videos with no subtitles fall back to local Whisper transcription.
2. **Index** — Cut the content into passages (timestamped for a video, paragraph-shaped
   for a post), embed them, and build a BM25 inverted index alongside. In the extension
   this lives in IndexedDB; in the backend, in SQLite.
3. **Retrieve** — Hybrid retrieval fused with RRF, plus a separate **confidence** score
   that decides whether this is worth interrupting you at all.
4. **Surface** — The extension recognizes the page you're on; on a hit it floats a card.
   Clicking through jumps to the exact second of a video, or scrolls to and highlights
   the exact paragraph of a post.
5. **Close the loop** — When you've read it, hit "学完了" and it stops bothering you; if it
   has nothing to do with this page, hit "不相关" and it stays out of this page only. The
   digested count — not the number of popups — is this project's success metric.

The division of labour:

| Layer | Technology and responsibility |
| --- | --- |
| Extension | Chrome / Edge Manifest V3; per-site capture recipes, generic article extraction, cards and options page |
| Retrieval core | Dependency-free JavaScript (`extension/core/`); tokenization, chunking, BM25, vectors, RRF, confidence |
| Extension storage | IndexedDB — items, chunks and vectors all stay in the browser profile |
| Semantic model | Optional local multilingual-e5-small (int8), run in-browser by transformers.js |
| Optional backend | Python 3.10+, FastAPI, SQLite; bound to `127.0.0.1` only |
| What the backend adds | faster-whisper local transcription, YouTube Data API and Bilibili favourites sync |

---

## Install it in 30 seconds

Nothing to install but the extension itself. No Python, no server, no API keys.

**Supported browsers:** desktop Chrome and Edge, version 116 or later (anything updated since
August 2023). Brave, Opera, Vivaldi, Arc and other Chromium-based browsers share the same
extension APIs and should work, but have not been tested; browsers that ship an older Chromium,
such as 360 or QQ Browser, should be checked on their About page first — below 116 the extension
will not install. Firefox, Safari and phone browsers are not supported; see
[Known limitations](#known-limitations).

**Edge:** open [ChekhovsGun on Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg), press "Get", then "Add extension"
in the dialog. That is it, and it updates itself. The store build is the `with-model` package;
new versions wait for store review, so they reach the store a few days after [Releases](https://github.com/JaspinXu/ChekhovsGun/releases).

**Chrome, or to get a new version first:** install the unpacked build from Releases.

1. Download the latest extension zip from [Releases](https://github.com/JaspinXu/ChekhovsGun/releases)
   and unzip it: `with-model` (~86MB) carries the on-device semantic model and finds more,
   so start there; `lite` (~100KB) runs on keyword retrieval only. Or clone this repo and
   use its `extension/` directory
2. Open the extensions page: `chrome://extensions` in Chrome, `edge://extensions` in Edge
3. Turn on "Developer mode" (top right in Chrome, in the left sidebar in Edge)
4. Click "Load unpacked" and pick that directory

That is the whole setup. Capture, indexing and retrieval all run inside the browser,
against a local IndexedDB that never leaves your machine. Pages that were already open
are picked up automatically; if one does not react, refresh that page.

> [!WARNING]
> **Don't press "Remove" to upgrade**: that deletes the library with it. An unpacked
> extension's identity comes from where it lives, so a different directory is a different
> extension and your saves stay behind.

**Keep the unzipped folder somewhere permanent** (e.g. `Documents/ChekhovsGun`), not in
Downloads: cleaning up Downloads would delete the extension.

**Upgrade steps** (the release zips have their files at the archive root, no outer folder):

1. In the extension's library page, press "Export" (导出) to keep a backup.
2. On the extensions page, the "Loaded from" line (加载来源 in Chinese Chrome, 加载位置 in Edge)
   is the folder it runs from; if the card does not show it, open the extension's details page.
3. Put the new package's contents into **that folder**, replacing the old files:
   - **Windows:** right-click the new zip, Extract All, set the destination to that folder,
     choose Replace.
   - **macOS:** double-clicking the zip extracts to a *new* folder (e.g.
     `chekhovsgun-0.6.0-lite`, or one ending in "2") and never overwrites the old one. Open it
     in Finder, select all the files inside, drag them into the old folder and choose Replace.
4. Back on the extensions page, press the extension's reload button; without it the browser may
   keep running the old background code. Pages that were already open switch to the new
   version by themselves; if one ignores your save click, refresh that page.

Switching from lite to with-model works the same way, and existing saves are converted to
semantic vectors in the background.

**Moving from the unpacked build to the store build:** they are two different extensions with
separate libraries, and with both installed every card shows up twice. Switch in this order:
press "Export" (导出) in the unpacked build's library → install the store build → press "Import"
(导入) in its library and pick that file → check the counts match → only then remove the
unpacked build on the extensions page.

### Then just use the web normally

- **Click a site's own 收藏 / save / bookmark button** and the page comes in; which button
  counts on which platform is in the [platform table](#supported-platforms). Where saving opens
  a folder picker (Bilibili, Juejin, CSDN) it counts once you press 确定, not when you close it;
  un-saving never brings anything in.
- **To bring in what you already saved**, the library page that opens after installing has a
  button per platform (Bilibili favourites, Xiaohongshu saves, GitHub Stars…): press yours and
  the extension opens your saved items and scans them by itself. Or open a favourites page
  yourself and press *把这个收藏夹收进 ChekhovsGun* in the corner. The scan scrolls and turns
  pages until it has every link — this is how you bring in the backlog you already have.
  Which folders it reads is in the [platform table](#supported-platforms) too.
- **Anywhere else**, click the extension icon and press *收进 ChekhovsGun*. That uses `activeTab`:
  on sites outside the built-in recipes, access is granted for that one click only. On the
  recipe sites the extension reads the item pages you open, locally, to decide whether to
  pop up.
- **When you land on something related**, a card pops up in the corner listing what you saved
  on this platform; to look across platforms, use *搜索你的收藏* under the extension icon.
- **To see what you have**, open 收藏库 (the library) from the extension icon: every save is
  there, searchable by title, author, folder or a line said inside it (videos come with the
  moment, one click jumps there), and filterable by state and source. Until you have 15 saves,
  the page opens with a getting-started guide: the one-click imports and how many saves to go.
- **To have AI walk you through it** (optional, off by default), see the next section,
  [Let AI walk you through it](#let-ai-walk-you-through-it-optional).

> [!IMPORTANT]
> The card stays quiet until your library holds 15 saves. That is deliberate, not a bug —
> see [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted).
> The popup tells you how many more you need. Open the extension icon and use the search box to search from save one.

> [!NOTE]
> Some sites use one button for both saving and un-saving. Where the control exposes its
> state we read it; where it doesn't, a click is treated as a save.

Adding a site: one recipe in `extension/recipes.js`, its domains in the `content_scripts.matches`
of `manifest.json` (without them only the toolbar button works there), and a switch in `LABELS`
in `options.js`; if it needs its own URL identity, change `extension/core/sites.js` and
`chekhovsgun/sites.py` together. A site with no recipe still works
through the toolbar button: the generic reader picks out the element carrying the most
text that isn't inside links, which is the article on nearly any page.

---

## Let AI walk you through it (optional)

By default the card shows the passage of your save that matched. Add your own key and the card
makes one model call as it pops up, which does two things:

1. **Picks:** of the up to five candidates retrieval found, which ones are about the same specific
   thing as this page. Only those pop up; the rest stay quiet.
2. **Explains:** the one worth learning from, out of its own text, naming the moment worth
   rewatching. The text streams onto the card, capped at about 300 characters. Songs and sketches
   still pop up, without an explanation.

**To turn it on:** extension settings → 「AI 讲解（可选）」. Pressing 「DeepSeek」 or 「Claude」 fills in
the provider, address and model and links to where you get a key; for anything else press
「其他」 and fill it in as below. Paste your key, press 「测试一下」
(test), then tick 「卡片弹出时，让 AI 把相关的收藏讲一遍」. The browser asks for access to the
provider's address; allow it. Turning AI explanations off hands that access back.

| 服务商类型 (provider type) | 接口地址 (address) | 模型 (model) | Notes |
| --- | --- | --- | --- |
| OpenAI 兼容 | `https://api.deepseek.com` | `deepseek-chat` | **Recommended:** decides in under a second, first word in about one |
| Anthropic（Claude） | not needed | empty means `claude-haiku-5-5` | Fewer false pops, but 2–3 s to decide and ~7 s to the first word |
| OpenAI 兼容 | your provider's (e.g. `https://api.openai.com/v1`) | e.g. `gpt-4o-mini` | Qwen, Kimi, a local Ollama and others work the same way |

Pick a model without reasoning: a reasoning model thinks before it answers, and the card waits
several seconds longer.

**All that is sent:** the current page's title, author and description, and the title, author and
matched passages of at most five candidate saves. No addresses, no other saves, no folder names.
The key stays on this computer and is not synced with your browser profile. Any failure (a wrong
key, a timeout, an unreadable reply) keeps the plain retrieval result; the card still pops up,
says what went wrong and offers 「再试一次」 (try again).

**A save that holds only its title** (as a folder scan brings in) is filled in first, with your own
login: its description and subtitles from Bilibili, its text from 小红书, kept on this machine.
The filled-in text stays out of the search index, because long subtitles in the index would
dilute every other save's matches.

**Results.** Synthetic eval (60 pages that should pop, 84 that should not, hashed encoder):

| | Hit rate | False pops |
| --- | --- | --- |
| No AI | 55.0% | 2.4% |
| + deepseek-chat | 75.0% | 1.2% |
| + claude-haiku-5-5 | 76.7% | 0.0% |

On a titles-only library false pops drop from 7.1% to 0. Used for real on Bilibili, Douyin and
Xiaohongshu with a real library and deepseek-chat, timed from opening the page:

| Site | Should pop, did | Should not, did | Card shows | Explanation done |
| --- | --- | --- | --- | --- |
| Bilibili | 11/19 | 0/19 | ~5.7 s | ~7.1 s |
| Douyin | 7/7 | 0/4 | 4.7–5.3 s | 5.4–6.5 s |
| Xiaohongshu | 2/2 | 0/4 | 5.9–6.6 s | ~7.5 s |

The Douyin and Xiaohongshu samples are small: they show it works, not how well. Most of the card's
time is the page itself: Douyin draws its caption about 4.7 s after load.

> [!CAUTION]
> The details can be off. Checked sentence by sentence, about half of deepseek-chat's explanations
> had one detail drift, mostly a reworded term or two passages joined into one, rarely anything
> invented. The video or post is the reference. Numbers, prompts and trade-offs are in
> [eval/README.md](eval/README.md#ai-讲解--llm).

---

## Turn on semantic search

Out of the box the extension retrieves with BM25 plus a hashed embedder — no download,
works offline, good at exact terms. What it handles badly is a *paraphrase*: the same idea
told in different words.

A ~120MB on-device encoder fills that gap. On the [evaluation set](eval/README.md) it lifts
paraphrased pages from 5/12 to 10/12 and the overall hit rate from 55% to 72%, with a 4.8%
false-popup rate. It does little for *cross-language* matching (a Chinese page finding an
English save scores 1/12 in both modes), so don't count on that.

The `with-model` zip from Releases already has it; nothing to do. Running from a source
checkout, the model is not committed to the repo, so fetch it once:

```bash
npm ci
npm install --no-save --ignore-scripts @huggingface/transformers@3.7.2  # optional model runtime, skipping an unused CUDA download
npm run fetch-model  # vendors transformers.js + downloads multilingual-e5-small (int8)
```

Reload the extension and it picks the encoder up on its next start, then re-indexes your
library in the background. Nothing is unavailable while that runs — chunks that have not
been re-embedded yet still answer through BM25, they just rank on keywords for a while.

The model runs entirely on your machine. No query, no page and no saved text is ever sent
anywhere.

---

## The optional Python backend

The extension works independently. The optional Python backend adds:

- **Body hydration** for supported links captured by folder scans
- **Whisper transcription** for videos with no subtitle track
- **Bulk sync** of YouTube playlists / Liked and Bilibili favourite folders / 稍后再看
  through their APIs, with subtitles and top comments

It is a **separate program**; the extension cannot start it for you (browsers do not let
extensions run local programs).

1. **Without Python:** download your platform's package from
   [Releases](https://github.com/JaspinXu/ChekhovsGun/releases/latest) (`ChekhovsGun-windows.zip`
   / `-macos.zip` / `-linux.zip`), unzip it and run the program inside. A tray icon and the
   dashboard in your browser mean it is running. Run it again after a reboot.
   The programs are not code-signed (no paid certificate), so the OS stops you once; that is
   expected, allow it as below (`SHA256SUMS.txt` is on the same Release if you want to check
   the hash):
   - **Windows (SmartScreen):** on "Windows protected your PC", click "More info" first, then
     "Run anyway".
   - **macOS (Gatekeeper, Apple silicon / arm64 only):** after unzipping, run
     `xattr -dr com.apple.quarantine ChekhovsGun` in Terminal, then double-click; or double-click
     once, get blocked, then open System Settings -> Privacy & Security and click "Open Anyway".
     On macOS it runs inside a Terminal window: **don't close that window**, closing it stops
     the service.
   - **Linux:** needs glibc 2.35 or newer (Ubuntu 22.04, Debian 12 and later). Run
     `chmod +x ChekhovsGun` first. The tray depends on your desktop: GNOME shows no tray icon
     by default, so if the icon is missing or right-click has no menu, run
     `./ChekhovsGun serve` in a terminal and stop it with Ctrl+C.
2. **From source:**

   ```bash
   pip install -e ".[tray]"
   chekhovsgun demo      # load sample saves and run one retrieval (in a separate demo index, your own library is untouched)
   chekhovsgun tray      # background daemon + tray icon, opens the dashboard
   ```

Then tick 同时使用本机的 ChekhovsGun 服务 in the extension's options page, which is also where
the loopback permission is requested — a standalone install never asks for network access it
does not use. While the service is not running, the options page says how to start it, and
switches to 已连上 within seconds once it is up.

When both are running, each retrieves independently and only the ranked lists are merged
(RRF, deduplicated on a canonicalised URL). The two never need to agree on a vector
space, and a backend that is stopped, slow or broken simply contributes nothing.

`demo` prints something like this:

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

## Connect your video accounts

<details open>
<summary><b>Bilibili</b></summary>

Bilibili has no public API, so it uses the cookie from your browser. On a logged-in
bilibili.com page press F12 → Application → Cookies and copy `SESSDATA`:

```bash
export CHEKHOVSGUN_BILIBILI_SESSDATA="your SESSDATA"
export CHEKHOVSGUN_BILIBILI_UID="your uid"        # optional, auto-detected if omitted

chekhovsgun ingest --source bilibili --limit 20   # try 20 first
chekhovsgun ingest --source bilibili              # full sync
```

By default it syncs **every** folder you created, plus Watch Later. To restrict it to a
few:

```bash
export CHEKHOVSGUN_BILIBILI_FOLDERS="deep-learning,backend"   # folder names or media_ids
```

> [!WARNING]
> Store SESSDATA in your environment variables or `config.toml` and refresh it when it expires.
> The backend sends it to Bilibili as a cookie for authenticated requests.

</details>

<details>
<summary><b>YouTube</b></summary>

Public and unlisted playlists need nothing but an API key (Google Cloud → enable the
YouTube Data API v3):

```bash
export CHEKHOVSGUN_YOUTUBE_API_KEY="AIza..."
export CHEKHOVSGUN_YOUTUBE_PLAYLISTS="PLxxxxxxxx,PLyyyyyyyy"

chekhovsgun ingest --source youtube
```

Liked (`LL`) is private to the account and needs an OAuth access token:

```bash
export CHEKHOVSGUN_YOUTUBE_OAUTH_TOKEN="ya29..."
chekhovsgun ingest --source youtube      # with no playlists set, syncs Liked
```

Watch Later (`WL`) cannot be synced: since 2016 the YouTube Data API returns it empty. To
take it in, open that list on YouTube and use the extension's one-click folder scan.

For better subtitle coverage, install the community transcript library:

```bash
pip install -e ".[youtube]"
```

</details>

<details>
<summary><b>Don't want to configure any of it?</b></summary>

Any json / jsonl / csv / plain list of links imports directly:

```bash
chekhovsgun import my-saves.json          # Google Takeout exports work
chekhovsgun import urls.txt               # one link per line
```

</details>

---

## Four content sources

**Subtitles** do the heavy lifting. Bilibili's CC and AI tracks are both collected, with
human ones preferred; YouTube goes through the player route. On Douyin, saving a video
also brings in the 「章节要点」 under it (Douyin's own chapter summary) along with the caption.

**Comments** are a goldmine most comparable tools ignore. Top comments routinely contain
what the video itself doesn't: corrections, the prerequisite the author skipped, "this
actually changed after 7.0." They're plain text and arrive in a single request — the best
value-per-byte content in the project.

```bash
chekhovsgun ingest --no-comments    # if you'd rather not
```

**Local transcription** is the fallback. In a real bookmark folder roughly a third of the
videos have neither kind of subtitle; those used to enter the index on title and
description alone, which retrieves badly and can't deep-link. faster-whisper now fills
them in locally:

```bash
pip install -e ".[whisper]"     # faster-whisper + yt-dlp
chekhovsgun ingest --source bilibili
```

Audio never leaves the machine. Because transcription is a minutes-scale rather than
milliseconds-scale operation, it has two gates: skip any single video over 45 minutes, and
spend at most 30 minutes per sync on transcription (both configurable). It hangs off the
pipeline rather than living inside an adapter — it works given any URL, so a third source
gets it for free.

**Page text** is what makes posts work at all. The extension reads the article out of the
page it is already looking at; for links collected by a folder scan, the server fetches
them afterwards and runs the same extraction. That extractor is a heuristic rather than a
dependency, and it rests on one rule: *the element carrying the most text that is not
inside links is the article.* Navigation, sidebars, related-post rails and comment threads
all fail that test because they are mostly anchors. One detail that is easy to get wrong —
its length thresholds weight a CJK character as 2.5 latin ones, because a threshold tuned
on English prose rejects Chinese articles several paragraphs long.

```bash
chekhovsgun capture https://www.zhihu.com/question/…   # take a page in by hand
chekhovsgun hydrate                                    # fetch text for links already saved
```

---

## The life of a save

A save has three states, which exist to answer "what happens after it fires":

| State | Meaning | Still pops? | Counts as done? |
| --- | --- | --- | --- |
| Active (还欠着) | Default | Yes | — |
| **Digested (已学完)** | You went back, read it, learned something | No | **Yes** |
| Muted (已静音) | Stop bringing this up | No | No |

```bash
chekhovsgun mark https://www.bilibili.com/video/BV1xx --digested --tag attention
chekhovsgun items --status active          # what you still owe yourself
chekhovsgun items --tag attention
```

The card has a "✓ 学完了" (digested) button right on it; the extension's library page and
the backend dashboard both filter by state.

Two more controls on the card decide *where* not to pop up, without touching the save's state:

- **不相关 (not relevant)**: this save stays out of *this page*, and is retrieved as usual
  everywhere else. It is also the only "that was wrong" signal the product gets, so it is
  logged locally.
- **这个页面不再提醒 (not on this page)**: nothing pops up on this page again. The options page
  can undo all of them at once.

Two design details: **muting stops interruptions but not retrieval** — it still shows up
when you search deliberately; and **re-syncing never overwrites your marks**. `upsert`
deliberately leaves the `status` / `user_tags` / `note` columns alone, otherwise a nightly
sync would resurrect everything you'd already digested.

---

## The popup waits until it can be trusted

Below **15 saves the card never fires**, and the extension icon shows how many more you need.

This is not caution for its own sake. Confidence leans on IDF, and IDF means nothing over
a handful of documents: in a three-item library every word looks rare, so a page about
choosing a coffee grinder matches a saved post about choosing a database index on the
strength of the shared word 选择 — and scores 0.38, indistinguishable from a genuine
five-term match. Sweeping a fixed set of unrelated pages across growing library sizes put
the false fires at 2/6 up to twelve items and **0/6 from fifteen on**, with every true
match firing throughout.

So rather than bend scoring that is correct at normal sizes, the popup declines to fire
until it has enough to be right. Explicit search is never gated — silence is about not
interrupting you, exactly like muting.

```bash
export CHEKHOVSGUN_MIN_LIBRARY_ITEMS=0    # if you would rather judge for yourself
```

This variable only affects the optional Python backend; in the extension the threshold is fixed at 15.

---

## How retrieval works (and why)

This is the part of the project that actually required thinking.

<img src="docs/assets/v2/retrieval-en.png" alt="Retrieval: RRF ranks, an independent confidence gates, final order is score × (0.2 + 0.8·conf)" width="100%">

**Hybrid retrieval.** The default vector backend is a zero-dependency hashed n-gram
encoder — it works straight out of a clone, with no API key and no model download. The
price is that it has no real semantics and is easily fooled by text in the same register
on an unrelated topic. BM25's failure mode is exactly the opposite: dead accurate on
proper nouns (`KV cache`, `BV1xx4y1`), completely blind to paraphrase. Run both and fuse
with **RRF** — RRF looks only at ranks, not scores, so there's nothing to calibrate
between two scales that have nothing in common, and one outlier score can't drag the
result off course.

**Chinese tokenization.** Chinese has no spaces, so splitting on whitespace turns an
entire sentence into a single token. This uses CJK **character unigrams and bigrams** combined with
Latin words, and the vector path and the BM25 path share the same tokenizer so both recall
routes see identical text.

**Confidence and ranking are two different things.** An RRF score can order results but
can't answer "should this pop up at all" — its range drifts with corpus size. So
confidence is computed separately on a 0–1 scale: a blend of vector cosine and IDF-weighted coverage of
the query terms (a linear part plus a √(cos·cov) geometric term, so both signals must fire).
Below the floor the result is judged irrelevant: 0.33 for the hashed encoder, 0.40 for the
on-device model, both chosen by sweeping the [evaluation set](eval/README.md). A few details
matter:

- **Terms absent from the corpus don't count in the denominator.** "How I made my React
  app 10x faster" should be judged on `react` alone, not diluted by four words that could
  never appear in your saves.
- **Coverage is computed per writing system.** Chinese query terms can never appear in
  English subtitles; counting them in the denominator would make every cross-language hit
  look irrelevant. (Cross-language matching is still weak in practice; see
  [Known limitations](#known-limitations).)
- **A single matching term is not evidence.** "How do I braise pork" and a Redis explainer
  both contain "how do I." Coverage decays with saturation over the number of matched
  terms, so one term earns at most about 56% of the score.
- **The model's cosine has a noise floor.** Encoders like e5 are *anisotropic*: any two
  pieces of text land around 0.8 cosine, so read raw, every page fires (a 100% false-popup
  rate on the evaluation set). The fix takes this query's mean cosine against the whole
  library as the background and only counts what rises above it. Under 15 saves that mean
  is unreliable, so nothing is subtracted.

**Filter by platform before the pool is cut.** A card only searches the page's own
platform. Each recall path keeps its top 160 passages before fusion; cutting first and
filtering after let a platform with many saves (a few hundred GitHub stars, say) fill all
160 places, so the one Bilibili save that mattered never became a candidate. The filter now
sits after scoring and before the cut. IDF and the background stay those of the whole
library, so a save scores exactly the same confidence as before; it just has fewer rivals.
GitHub, Douyin and TikTok saves filed under "web" before 0.4 count for their platform by
their address.

**At most 4 passages per save.** A 40-minute lecture cuts into dozens of near-identical
chunks. The textbook answer is MMR, and it's wrong here: results are aggregated **by
save** in the end, and multiple passages from one save are corroborating evidence — MMR
deletes them, and in testing what it deleted was precisely the best-matching passage. A
per-save cap works far better.

Want better quality? Swap in a real multilingual encoder — one line of config:

```bash
pip install -e ".[neural]"
export CHEKHOVSGUN_EMBEDDING_BACKEND=sentence-transformers
chekhovsgun reindex
```

Or any OpenAI-compatible embedding endpoint (DashScope / SiliconFlow / Ollama / vLLM):

```bash
export CHEKHOVSGUN_EMBEDDING_BACKEND=openai
export CHEKHOVSGUN_EMBEDDING_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
export CHEKHOVSGUN_EMBEDDING_API_KEY=sk-...
export CHEKHOVSGUN_EMBEDDING_MODEL=text-embedding-v3
chekhovsgun reindex
```

### Quality

[`eval/`](eval/README.md) holds a synthetic evaluation set of 60 saves and 144 pages, run
directly against the extension's retrieval engine. Every retrieval change runs it before and
after, and a change that makes the numbers worse doesn't merge:

| | Hit rate | False popups | Top result right when it pops |
| --- | --- | --- | --- |
| Hashed encoder (out of the box) | 55.0% | 2.4% | 94.3% |
| On-device model | 71.7% | 4.8% | 87.8% |

The floors lean conservative: a wrong popup costs more than a missed one. Raising the hashed
floor from 0.30 to 0.33 gave up 10 points of hit rate and in exchange kept every
"same word, different topic" trap page quiet.

The table scores the engine searching the whole library, which keeps versions comparable.
The card only searches the page's own platform, and on the same pages that costs nothing:

| Card kept to the page's platform | 25 pages whose relevant save is on that platform: top result right | 84 should-stay-quiet pages: false popups |
| --- | --- | --- |
| Hashed encoder | 15, same as the whole library | 0 (whole library 2) |
| On-device model | 21, same as the whole library | 2 (whole library 4) |

The other 35 pages have their relevant saves only on other platforms, and now stay quiet,
which is what keeping to the platform is for. On the real library (401 saves, almost all
Bilibili), every card on 40 Bilibili pages is the same before and after.

### Performance

On a synthetic library of 2,000 saves / 15,555 passages (`python scripts/benchmark.py`):

| Metric | Value |
| --- | --- |
| Index build | 10.3 s (~1500 passages/s, tokenization and embedding included) |
| Cold start (rebuild in-memory index) | 1.5 s |
| Retrieval p50 / p95 | **6.1 ms / 8.0 ms** |
| Full relate (including the read) | 7.3 ms |
| Disk | 65 MB |
| Resident memory (vector matrix) | 32 MB |

The things that made it fast, all measured rather than guessed:

- **BM25 runs on numpy.** Chinese tokenization produces character unigrams, and common
  characters have posting lists tens of thousands of entries long; walking one query in a
  Python loop took 56 ms — 90% of total query time. Numpy arrays plus fancy-indexed
  accumulation brought it down to 6 ms.
- **Skip high-frequency terms.** Tokens appearing in more than 35% of passages are
  dropped outright: their IDF is near zero so they can't change the ranking, yet they
  carry the longest posting lists.
- **Tokenization is persisted.** Tokenizing 15k passages takes 6 seconds, and it used to
  happen on every in-memory index rebuild; now it's computed at write time and stored in
  SQLite, cutting cold start to 1.5 s.
- **The cache key is a write counter.** Six COUNT queries used to run per request; the
  store's monotonic write counter costs nothing.

---

## That little "read"

The backend's `relate` (CLI, dashboard and `/api/relate`) writes a sentence for each hit,
explaining how the save relates to what you're watching and what you'd gain from going back.
With an LLM configured it's generated; without one it quotes the subtitle text directly —
**quoting can never fabricate**, so the default path is safe. This configuration is the
backend's alone; the [AI explanation](#let-ai-walk-you-through-it-optional) on the extension's
card uses the key you put in the extension's settings, and the two never mix.

```bash
export CHEKHOVSGUN_LLM_API_KEY=sk-...
export CHEKHOVSGUN_LLM_BASE_URL=https://api.deepseek.com   # any OpenAI-compatible endpoint; empty means OpenAI
export CHEKHOVSGUN_LLM_MODEL=deepseek-chat                 # empty means gpt-4o-mini
```

The backend reads only `CHEKHOVSGUN_LLM_*` and never picks up an `OPENAI_API_KEY` already in your
environment: without your explicit setting, no page content goes to any provider.

---

## Command line

| Command | What it does |
| --- | --- |
| `chekhovsgun demo` | Load sample data and run one retrieval |
| `chekhovsgun status` | Inventory, digestion rate, which sources are configured |
| `chekhovsgun ingest [--source X] [--limit N] [--force]` | Sync bookmarks |
| `chekhovsgun ingest --whisper` / `--no-comments` / `--no-transcripts` | Force local transcription / skip comments / titles and descriptions only |
| `chekhovsgun import <file>` | Import from json/jsonl/csv/txt |
| `chekhovsgun capture <url> [--file urls.txt]` | Take a page in by URL — what the extension does |
| `chekhovsgun hydrate` | Fetch the article text of saves stored as bare links |
| `chekhovsgun search "query"` | Search your own saves |
| `chekhovsgun relate <url>` | Simulate: what would pop up on this video |
| `chekhovsgun mark <url> --digested` | Mark digested / muted / tagged |
| `chekhovsgun items --status active` | List what you still owe yourself |
| `chekhovsgun tray` | Background daemon with a tray icon |
| `chekhovsgun serve [--open]` | Foreground server + dashboard |
| `chekhovsgun reindex` | Rebuild vectors after changing the embedding backend |

---

## Troubleshooting

- **Capture does nothing, right after installing or upgrading:** pages you already have
  open are picked up automatically; if one still ignores a save click, refresh that page.
- **Can't find the extension icon:** click the puzzle-piece icon in the browser toolbar and
  pin ChekhovsGun.
- **The card never appears:** it needs 15 saves first and only shows on a single item's page
  on built-in sites, never on feed pages; see [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted).
- **The card pops up without an AI explanation:** the card says why (key refused, model not found,
  quota used up, timeout); press 「测试一下」 (test) in the settings to check, or 「再试一次」 (try again)
  on the card. With no reason given, the save was judged a song, sketch or the like, which pops up
  without an explanation.
- **Library is empty after an upgrade:** most likely you loaded the new package from a
  different folder, which is a different extension. Load the old folder again, press Export
  there, then Import in the new one. Exporting before an upgrade is the safe way.
- **New backend will not start / says an older version is still running:** quit the old one first
  (right-click its tray icon, Quit), then open the new one. If the message says the port is reserved
  by the system (not taken by another program), set `port` under `[server]` in `config.toml` to another
  number and enter the same port in the extension's "服务地址" (server address) setting.
- **The options page keeps saying the backend is not connected:** the backend is a separate
  program and has to be running (see the optional Python backend). Its log is
  `chekhovsgun.log` in the data directory (see "Where the data lives").
- **A site won't capture:** site recipes break when a site is redesigned. Please
  [open an issue](https://github.com/JaspinXu/ChekhovsGun/issues/new/choose) with your browser, OS, extension version and the URL (the
  domain is enough if the page is private).

Still stuck? Report it on [GitHub Issues](https://github.com/JaspinXu/ChekhovsGun/issues).

---

## Where the data lives

<details>
<summary>Show</summary>

| What | Where |
| --- | --- |
| Extension library | IndexedDB (`chekhovsgun`) in your browser profile — items, chunks, vectors |
| Extension settings | `chrome.storage.sync` |
| On-device encoder | `extension/models/`, fetched by `npm run fetch-model`, never committed |
| Backend index (optional) | `$CHEKHOVSGUN_HOME/index.db` (defaults to `~/.chekhovsgun/`, `%LOCALAPPDATA%\chekhovsgun` on Windows, or `chekhovsgun` under `XDG_DATA_HOME` when that is set) |
| Backend config | `config.toml` in the same directory, or environment variables (see `.env.example`) |
| Credentials | Only in your environment variables / config file; always masked in API responses |

Capture and retrieval run locally by default. The optional backend listens on
`127.0.0.1`; platform sync contacts the relevant platforms. If you configure remote
embedding or LLM providers, their requests send text to those providers. Extension
preferences use browser sync storage; saved content stays in local IndexedDB. No telemetry.

</details>

---

## Development

<details>
<summary>Show</summary>

```bash
npm install && npm test     # the extension engine, no browser needed
pip install -e ".[dev]"
pytest                      # the backend
pytest tests/test_relevance.py -v   # golden-set regression for retrieval quality
node scripts/eval-relevance.mjs     # the extension's evaluation set, see eval/README.md
```

The JavaScript engine in `extension/core/` is a port of the Python one, and the port is
held to it by fixtures captured from the real Python functions — tokenizer output, chunk
boundaries, chunk ids, URL identity and the coverage/confidence arithmetic all have to
match exactly. Regenerate them with `python scripts/gen_fixtures.py` if you change either
side. Ranking itself is compared behaviourally rather than numerically, because the two
engines deliberately use different hash functions and so different vector spaces.

`extension/core/` imports nothing from the browser — no `chrome.*`, no DOM, no `fetch` —
and a test enforces that. Storage sits behind one file (`extension/platform/idb.js`), so
the planned Android app can take the engine unchanged and supply SQLite instead.

`tests/test_relevance.py` is the file worth reading: it pins down concrete examples of
what *should* fire and what *shouldn't*. Any retrieval change that breaks one of them goes
red. The cross-language cases are marked strict xfail (expected to fail): the day they start
passing, the test goes red to tell you to remove the mark.

Adding a sync source to the backend (Zhihu, Pocket…) means implementing three methods from
`chekhovsgun/adapters/base.py`: list saves, fetch content, recognize a URL. The rest of
the code doesn't know where a chunk came from.

</details>

---

## Packaging

<details>
<summary>Show</summary>

```bash
npm run build                       # → dist/chekhovsgun-<version>-{lite,with-model}.zip
```

The zip is "with-model" if `npm run fetch-model` has been run and "lite" otherwise; the
build prints which one it made, because the difference is ~120MB and a real difference in
retrieval quality.

For the optional backend:

```bash
pip install -e ".[tray]" pyinstaller
pyinstaller chekhovsgun.spec        # → dist/ChekhovsGun(.exe)
```

Double-clicking the resulting single file gives you tray mode; run it with arguments and
it's still the full CLI (`ChekhovsGun.exe ingest --source bilibili`), so one binary does
both. The Windows build has no console window of its own: run from a terminal it still prints
there, but the prompt comes back first; add `| Out-Host` in PowerShell to make it wait. Pushing a tag has CI build the backend for all three platforms, the `lite` and
`with-model` extension zips and a `SHA256SUMS.txt`, into a draft release that is published
by hand once its notes are written.

</details>

---

## Known limitations

- **A card only uses the page's own platform.** That is deliberate: a Bilibili video will not
  remind you of a Zhihu answer on the same subject; looking across platforms is what search is
  for. Sites outside the built-in recipes count as one platform, "web", and the extension
  neither reads nor pops a card on them, so what you save there is found by search only.
- Standalone video capture stores titles and descriptions; subtitles, top comments and Whisper transcripts come from optional backend sync.
- **AI explanations can get details wrong** (see [above](#let-ai-walk-you-through-it-optional)), and
  now and then explain a trailer or a top-ten list that should only pop up. Douyin saves
  that hold only a title are not filled in before explaining, and YouTube ones only with their description
  (subtitles want a YouTube proof-of-origin token the extension cannot get); Douyin saves from a folder scan carry no
  「章节要点」. Without a key nothing filters out what is not worth learning: a sketch pops up just
  like a tutorial.
- Folder scanning turns pages and handles virtualized lists, but cannot see entries the site
  itself no longer returns (deleted or made private): a Xiaohongshu 收藏 tab showing 190 yields 149.
  Standalone mode does not fetch article bodies in the background.
- Medium publications on their own domains (such as itnext.io) are outside the built-in
  recipes' hosts; save them from the extension icon.
- Until you run `npm run fetch-model`, the extension retrieves with BM25 plus a hashed
  encoder, which has no real semantics, so most paraphrased content goes unmatched.
- **Cross-language matching barely works.** A Chinese page looking for an English save (or
  the reverse) scores 1/12 in both modes on the evaluation set: the hashed vectors share no
  features across the two languages, and at this floor multilingual-e5-small cannot tell
  "related" from "same field".
- Bilibili SESSDATA expires in about a month; YouTube OAuth tokens expire in an hour, so
  long-running syncs need your own refresh.
- The Whisper fallback needs ffmpeg on the machine and is CPU-bound; the first run
  downloads a model. The backend binaries on the Releases page do not include Whisper;
  install from source with `pip install -e ".[whisper]"` to get it.
- YouTube comments go through the Data API, and videos with comments disabled return 403 —
  that's expected, and they're skipped.
- The extension works on YouTube Shorts, but the vertical feed switches fast and the
  default 1.4 s debounce may still be too sensitive.
- **Feeds are deliberately excluded.** The card only appears on an item's own page. On a
  Zhihu or Xiaohongshu home feed a dozen posts share the viewport, and guessing which one
  you are reading turns the card into harassment.
- Site recipes are selectors, and selectors rot. When one breaks, that site falls back to
  the generic reader rather than failing — but a specific recipe will always beat it, so
  `extension/recipes.js` is the file to fix.
- Captured pages are whatever your browser could see. A page behind a paywall or rendered
  entirely by JavaScript after load may come in with its title and nothing else.
- **Desktop Chromium browsers only.** The extension's background runs as a Chrome-style service
  worker, and the on-device model runs in an offscreen document, which only Chromium has.
  Firefox's Manifest V3 background is still an event page and has no offscreen API; a Safari
  extension has to be packaged as a Mac app through Xcode. Chrome on phones does not run
  extensions.
- The desktop browser isn't where most people scroll — phones are, and that's a different
  engineering problem. `POST /api/relate` takes any URL plus text and answers, which is
  the seam a phone client would plug into; nothing on the phone side exists yet.

---

## License

MIT
