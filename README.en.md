<div align="center">

<h1><a href="https://jaspinxu.github.io/ChekhovsGun/?lang=en"><img src="packaging/icon.svg" width="76" height="76" align="absmiddle" alt=""></a>&ensp;ChekhovsGun</h1>

**Just hit save. It comes back when it matters.**

[简体中文](README.md) · **English**

<a href="https://jaspinxu.github.io/ChekhovsGun/?lang=en"><picture><source media="(max-width: 600px)" srcset="docs/assets/v2/hero-en-phone.webp"><img src="docs/assets/v2/hero-en.webp" alt="Press save under a video; three months later you open another one about the same thing, and the one you saved comes up by itself, one click from the second that explains it" width="100%"></picture></a>

<h3>
<a href="https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg">Add to Edge</a>&emsp;
<a href="https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp">Add to Chrome</a>&emsp;
<a href="https://jaspinxu.github.io/ChekhovsGun/?lang=en">Try it on the web first</a>
</h3>

<p>
<a href="https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg"><img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fmicrosoftedge.microsoft.com%2Faddons%2Fgetproductdetailsbycrxid%2Fooppfjehdnakmggegiljfjnpeohedkgg&amp;query=%24.version&amp;prefix=v&amp;label=Edge%20store&amp;color=0b5a8a&amp;style=flat-square" alt="Version in the Edge store"></a>
<a href="https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp"><img src="https://img.shields.io/chrome-web-store/v/gbhalclhhjeddoiflkfkijlhafihgcfp?label=Chrome%20store&amp;color=0b5a8a&amp;style=flat-square" alt="Version in the Chrome store"></a>
<a href="https://github.com/JaspinXu/ChekhovsGun/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JaspinXu/ChekhovsGun/ci.yml?branch=main&amp;label=tests&amp;style=flat-square" alt="Tests"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-4a6478?style=flat-square" alt="MIT license"></a>
</p>

Free and open source. Your data stays on your computer. No account, no API key.
The interface is in English and Chinese. It follows your browser, and you can switch it in the settings.

Chekhov said that a gun hanging on the wall in the first act has to go off later. So should what you save, hence the name.<br>
Why a gull? He also wrote *The Seagull*, and gulls love to carry things off. This one brings them back.

</div>

## Install it

### Edge

Open [ChekhovsGun in the Edge store](https://microsoftedge.microsoft.com/addons/detail/ooppfjehdnakmggegiljfjnpeohedkgg), press "Get", then "Add extension". It updates itself.

### Chrome

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/chekhovsgun/gbhalclhhjeddoiflkfkijlhafihgcfp). It updates itself.

<details>
<summary><b>Can't use the store build? Load it unpacked by hand</b></summary>

<br>

It takes about two minutes, and you upgrade it yourself from then on:

1. Download the `with-model` zip (about 62 MB) from [Releases](https://github.com/JaspinXu/ChekhovsGun/releases/latest) and unzip it into a folder you will keep, such as `Documents/ChekhovsGun`
2. Open `chrome://extensions` from the address bar and turn on "Developer mode", top right
3. Click "Load unpacked" and pick that folder

</details>

### Moving from a manual install to the store build

The store build and the unpacked build are two different extensions with separate libraries, and with both installed every card shows up twice. Switch in this order:

1. Press "Export backup" in the unpacked build's library ("Export" in 0.9.1 and before)
2. Install the store build
3. Press "Import backup" in its library and pick that file
4. Check that the counts match
5. Only then remove the unpacked build on the extensions page

### Then

Your library opens by itself with one thing to do first: **press the site you use most and import what you already saved**. Reminders start at 15 saves; until then it stays quiet, and search works from the first one. After that, just press each site's own save button as usual.

<details>
<summary><b>Supported browsers and upgrading</b></summary>

<br>

**Supported browsers:** desktop Chrome and Edge, version 116 or later (anything updated since
August 2023). Brave, Opera, Vivaldi, Arc and other Chromium-based browsers share the same
extension APIs and can install straight from the Chrome Web Store (Opera may ask you to enable
Chrome Web Store support first). They should work, but have not been tested; browsers that ship an older Chromium,
such as 360 or QQ Browser, should be checked on their About page first: below 116 the extension
will not install. Firefox, Safari and phone browsers are not supported; see
[Known limitations](#known-limitations).

**Two packages:** `with-model` (about 62 MB) carries the on-device semantic model and finds more;
the store build is this one. `lite` (about 200 KB) runs on keyword retrieval only. You can also clone
this repo and load its `extension/` directory. To get new versions sooner on Edge, load the unpacked
build instead of the store one (`edge://extensions`, "Developer mode" is in the left sidebar); the store waits for
review and is usually a few days behind.

Pages that were already open are picked up automatically; if one does not react, refresh it.

**Upgrading:** the store build updates itself, there is nothing to do. The rest of this is for the
unpacked build only.

> [!WARNING]
> **Don't press "Remove" to upgrade**: that deletes the library with it. An unpacked
> extension's identity comes from where it lives, so a different directory is a different
> extension and your saves stay behind.

**Keep the unzipped folder somewhere permanent** (e.g. `Documents/ChekhovsGun`), not in
Downloads: cleaning up Downloads would delete the extension.

**Upgrade steps for the unpacked build** (the release zips have their files at the archive root, no outer folder):

1. In the extension's library page, press "Export backup" ("Export" in 0.9.1 and before) to keep a copy.
2. On the extensions page, the "Loaded from" line (加载来源 in Chinese Chrome, 加载位置 in Edge)
   is the folder it runs from; if the card does not show it, open the extension's details page.
3. Put the new package's contents into **that folder**, replacing the old files:
   - **Windows:** right-click the new zip, Extract All, set the destination to that folder,
     choose Replace.
   - **macOS:** double-clicking the zip extracts to a *new* folder (e.g.
     `chekhovsgun-0.10.0-with-model`, or one ending in "2") and never overwrites the old one. Open it
     in Finder, select all the files inside, drag them into the old folder and choose Replace.
4. Back on the extensions page, press the extension's reload button; without it the browser may
   keep running the old background code. Pages that were already open switch to the new
   version by themselves; if one ignores your save click, refresh that page.

Switching from lite to with-model works the same way, and existing saves are converted to
semantic vectors in the background.

</details>

## Day to day

- **Click a site's own 收藏 / save / bookmark button** and the page comes in; which button
  counts on which platform is in the [platform table](#supported-platforms). Where saving opens
  a folder picker (Bilibili, Juejin, CSDN) it counts once you confirm a folder, not when you close it;
  un-saving never brings anything in.
- **To bring in what you already saved**, the library page that opens after installing has a
  button per platform. Bilibili, Zhihu and GitHub come in right there, every folder at once, with
  the description (the whole text on Zhihu), the author and the day you saved each one; the others
  open your saved items and scroll to the end by themselves. It then tells you what arrived (how
  many are new, already there, or gone from the site) and picks two related ones, so you can see a
  reminder right away. Or open a
  favourites page yourself and press *Save this whole list to ChekhovsGun* in the corner.
  Which folders it reads is in the [platform table](#supported-platforms) too.
- **Anywhere else**, click the extension icon and press *Save to ChekhovsGun*. On a
  site that is not in the platform table, access is granted for that one click only (`activeTab`).
  On the sites in the table the extension reads the item pages you open, on your computer, to
  decide whether to show a card.
- **When you land on something related**, a card pops up in the corner listing what you saved
  on this platform; to look across platforms, use *Search your saves* under the extension icon.
- **When you search on the site itself** for something you already saved, the card shows up on the
  results page, before you go looking for it all over again (Bilibili, YouTube, Zhihu, Xiaohongshu,
  Douyin, TikTok, GitHub, X, Weibo, Juejin, Jianshu, Medium).
- **One old save a day**, for saves that nothing you scroll past ever brings back: it sits in the
  toolbar popup and at the top of the library page, starting with what you saved on this day in an
  earlier year.
  Open it, mark it *Got it*, or ask for another one. It waits there; it never notifies.
- **To see what you have**, open the library from the extension icon: every save is
  there, searchable by title, author, folder or a line said inside it (with the optional backend,
  videos come with the moment, one click jumps there), and filterable by state and source. Until you have 15 saves,
  the page opens with a getting-started guide: the one-click imports and how many saves to go.
- **To have AI walk you through it** (optional, off by default), see
  [Let AI walk you through it](#let-ai-walk-you-through-it-optional).

> [!IMPORTANT]
> The card stays quiet until your library holds 15 saves. That is deliberate, not a bug —
> see [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted).
> Click the extension icon to see how many more you need; the search box there works from the first save.

> [!NOTE]
> Some sites use one button for both saving and un-saving. Where the control exposes its
> state we read it; where it doesn't, a click is treated as a save.

Adding a site: one recipe in `extension/recipes.js`, its domains in both `host_permissions` and
`content_scripts.matches` of `manifest.json` (without them only the toolbar button works there), and a switch in `LABELS`
in `options.js`; if it needs its own URL identity, change `extension/core/sites.js` and
`chekhovsgun/sites.py` together. A site with no recipe still works
through the toolbar button: the generic reader picks out the element carrying the most
text that isn't inside links, which is the article on nearly any page.

---

## Why it exists

> If a gun hangs on the wall in the first act, it must go off in the third.
> Everything you bookmark deserves the same.

We have all done it: you find a genuinely great tutorial, hit save, tell yourself you will watch it
later, and it stays in that folder forever. ChekhovsGun turns that around. Instead of hoping you
remember to dig, it waits until you are **actually looking** at something related, tells you "you
already saved this", and hands you the passage. Videos and posts both.

[Watch the 75-second film](https://cdn.jsdelivr.net/gh/JaspinXu/ChekhovsGun@main/docs/assets/film/chekhovsgun-en.mp4).

<details>
<summary><b>Contents</b></summary>

- [Day to day](#day-to-day)
- [Supported platforms](#supported-platforms)
- [Highlights](#highlights)
- [How it works](#how-it-works)
- [Let AI walk you through it (optional)](#let-ai-walk-you-through-it-optional)
- [Turn on semantic search](#turn-on-semantic-search)
- [The optional Python backend](#the-optional-python-backend)
- [Connect your video accounts](#connect-your-video-accounts)
- [Four content sources](#four-content-sources)
- [The life of a save](#the-life-of-a-save)
- [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted)
- [How retrieval works (and why)](#how-retrieval-works-and-why)
- [The backend's one-line explanation](#the-backends-one-line-explanation)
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
platforms, search from the extension icon (*Search your saves*): that searches everything.

| Platform | Support | Its own save button saves here | One-click folder scan | Card while you browse, and where it opens | Original text fetched for the AI |
| --- | --- | --- | --- | --- | --- |
| **Bilibili** | 🟢 Full | ✅ 收藏 (counts once you press 确定 in the picker) | ✅ All favourite folders, with descriptions | ✅ The second that covers it, when there are subtitles (most videos that explain something have AI ones); the library searches what is said in them | ✅ Description and subtitles |
| **Xiaohongshu / rednote** | 🟢 Full | ✅ 收藏 | ✅ The profile's 收藏 tab | ✅ Opens the note | ✅ The note's text |
| **Douyin** | 🟢 Full | ✅ 收藏, with the video's 章节要点 | ✅ 我的 > 收藏 (tab in front) | ✅ Opens the video | — |
| **YouTube** | 🟢 Full | ✅ Ticking a playlist under *Save*, or *Save to Watch later*; also from video cards on Home, search and the sidebar | ✅ Playlists (the import button takes Watch later; open any other playlist to scan it) | ✅ The second that covers it, when the description lists chapters | ✅ Description |
| **X** | 🟢 Full | ✅ Bookmark (on the post's page or in a timeline, Articles too) | ✅ Bookmarks | ✅ Scrolls to and highlights the passage | Not needed: the scan keeps each post's text |
| **GitHub** | 🟢 Full | ✅ Star (a repository's page, and the lists on Trending, search and Stars) | ✅ Stars, with descriptions | ✅ Highlights the passage in the README | ✅ README |
| **TikTok** | 🟢 Full | ✅ Favorites (a video's page, the For You feed, a video opened from a profile) | ✅ Favorites (tab in front) | ✅ Opens the video | Not needed: the caption is the whole text |
| **Zhihu** | 🔵 Main features | ✅ 收藏 (on a question page, saves that answer) | ✅ All collections, with the full text | ✅ Scrolls to and highlights the passage | — |
| **Juejin, CSDN** | 🔵 Main features | ✅ 收藏 (pick a folder in the picker) | — | ✅ Scrolls to and highlights the passage | — |
| **Weibo, Jianshu, Medium** | 🔵 Main features | ✅ Weibo: 收藏 in a post's menu, in timelines and search results too; Jianshu: 收藏文章 under … at the bottom; Medium: the bookmark, in lists too | — | ✅ Scrolls to and highlights the passage | — |
| **WeChat articles, Reddit, Stack Overflow** | ⚪ Basic | Save from the extension icon | — | ✅ Scrolls to and highlights the passage | — |
| **Any other site** | ⚪ Basic | Save from the extension icon (access for that one click) | — | No card; searchable | — |

- 🟢 **Full**: every feature used on real accounts, platform separation included. Two gaps: TikTok's favourites scan has not been tried on a list with anything in it, and AI explanations were tested mostly on Bilibili, Douyin and Xiaohongshu.
- 🔵 **Main features**: the save button and the scan clicked for real in a logged-in browser in 2026-12, checked and undone.
- ⚪ **Basic**: a reading recipe, no save-button hook (WeChat's favourites live in the app, for one). WeChat articles and Medium publications on their own domains are not checked yet.
- **AI explanations** work on every platform that shows cards, but not on search results. The original text is fetched for saves that hold only a title and for Bilibili videos: the subtitles from Bilibili, the text from Xiaohongshu, the description from YouTube, the README from GitHub; Zhihu, X and TikTok imports already carry the text or caption; on Douyin the AI works from the title.
- Site redesigns break recipes; if one stops working, please [open an issue](https://github.com/JaspinXu/ChekhovsGun/issues).

---

## Highlights

<table>
<tr>
<td width="33%" valign="top"><b>Bookmarking is the only step</b><br>Click the site's own save button and that page is in. Nothing to export, nothing to file, no reading list to revisit.</td>
<td width="33%" valign="top"><b>It finds you while you scroll, or search</b><br>The extension recognizes the page you're on, or what you searched for on the site, looks through what you saved on <b>this platform</b>, and shows a card on a hit: a post scrolls to the passage and highlights it, a video with subtitles or chapters starts at that second.</td>
<td width="33%" valign="top"><b>Take in the backlog, and what is said in it</b><br>Press a platform and what you piled up there comes in: Bilibili, Zhihu and GitHub with the description or full text and the day you saved it; the others are scrolled to the end, titles and links first (on YouTube that is Watch later). For Bilibili videos, press "Get subtitles" and search a sentence someone said: the link opens at that second.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>Hybrid retrieval, built for Chinese</b><br>A BM25 inverted index and vector recall run side by side, fused by rank with RRF, with a separate confidence score deciding whether this is worth interrupting you at all. Chinese is split into character unigrams + bigrams; counters such as 一个 or 三次 do not count as evidence.</td>
<td width="33%" valign="top"><b>AI walks you through it (optional)</b><br>Add your own DeepSeek, Claude or other OpenAI-compatible key: the AI drops the candidates that are not about this page, then explains the related save from its own text and names the moment worth rewatching. Off by default.</td>
<td width="33%" valign="top"><b>Four content sources</b><br>Subtitles (Bilibili CC and AI tracks, YouTube player tracks), top comments, local Whisper transcription as a fallback, and heuristic article extraction for posts.</td>
</tr>
<tr>
<td width="33%" valign="top"><b>The life of a save</b><br>"Got it" on the card retires a save; "Not related" silences it on that page only. What counts for us is how much you have learned, not how often a card pops up. A re-sync never overwrites your own marks.</td>
<td width="33%" valign="top"><b>Local by default</b><br>Saves and retrieval stay on-device. Optional platform sync and remote AI providers use network requests; no telemetry.</td>
<td width="33%" valign="top"><b>16 platforms built in</b><br>Bilibili, Douyin, Xiaohongshu, YouTube, X, GitHub and TikTok are the most complete, followed by Zhihu, Juejin, CSDN, Weibo, Jianshu and Medium; see <a href="#supported-platforms">Supported platforms</a>. A new site starts as one entry in <code>extension/recipes.js</code>.</td>
</tr>
</table>

---

## How it works

<picture><source media="(max-width: 600px)" srcset="docs/assets/v2/pipeline-en-phone.webp"><img src="docs/assets/v2/pipeline-en.webp" alt="From a save to the moment it comes back, all inside your browser. When you save: read the page, cut it into timed passages, index it by words and by meaning, store it in IndexedDB. When you open a page: search both indexes, merge the two lists, work out how sure it is, and speak up only from 0.45, at the right second" width="100%"></picture>

1. **Take things in**, two ways that meet in the same place:
   - **The browser extension**, on its own, does the whole job. It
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
5. **Close the loop** — When you've read it, hit "Got it" and it stops bothering you; if it
   has nothing to do with this page, hit "Not related" and it stays out of this page only. The
   digested count — not the number of popups — is this project's success metric.

The division of labour:

| Layer | Technology and responsibility |
| --- | --- |
| Extension | Chrome / Edge Manifest V3; per-site capture recipes, generic article extraction, cards and settings page |
| Retrieval core | Dependency-free JavaScript (`extension/core/`); tokenization, chunking, BM25, vectors, RRF, confidence |
| Extension storage | IndexedDB — items, chunks and vectors all stay in the browser profile |
| Semantic model | Optional local bekko-embedding-v1-a8m (4 layers, 384 dimensions), run in-browser by onnxruntime-web |
| Optional backend | Python 3.10+, FastAPI, SQLite; bound to `127.0.0.1` only |
| What the backend adds | faster-whisper local transcription, YouTube Data API and Bilibili favourites sync |

---

## Let AI walk you through it (optional)

By default the card shows the passage of your save that matched. Add your own key and the card
makes one model call as it pops up, which does two things:

1. **Picks:** of the up to five candidates retrieval found, which ones are about the same specific
   thing as this page. Only those pop up; the rest stay quiet.
2. **Explains:** the one worth learning from, out of its own text, naming the moment worth
   rewatching. The text streams onto the card, capped at about 100 words (300 characters in Chinese). Songs and sketches
   still pop up, without an explanation.

**To turn it on:** extension settings → *AI explanation (optional)* → unfold *Provider and key*. Pressing *DeepSeek* or *Claude* fills in
the provider, address and model and links to where you get a key; for anything else press
*Another (fill it in)* and fill it in as below. Paste your key, press *Test it*, then tick
*When a card appears, have an AI walk me through the related saves*. The browser asks for access to the
provider's address; allow it. Turning AI explanations off hands that access back.

| Kind of provider | API address | Model | Notes |
| --- | --- | --- | --- |
| OpenAI compatible | `https://api.deepseek.com` | `deepseek-chat` | **Recommended:** decides in under a second, first word in about one |
| Anthropic (Claude) | not needed | empty means `claude-haiku-5-5` | Fewer false pops, but 2–3 s to decide and ~7 s to the first word |
| OpenAI compatible | your provider's (e.g. `https://api.openai.com/v1`) | e.g. `gpt-4o-mini` | Qwen, Kimi, a local Ollama and others work the same way |

Pick a model without reasoning: a reasoning model thinks before it answers, and the card waits
several seconds longer.

**All that is sent:** the current page's platform, title, author, tags and description, and the title, author and
matched passages of at most five candidate saves. No links, no other saves, no folder names.
The key stays on this computer and is not synced with your browser profile. Any failure (a wrong
key, a timeout, an unreadable reply) keeps the plain retrieval result; the card still pops up,
says what went wrong and offers *Try again*.

**An imported save** is filled in first: its subtitles from Bilibili, its text from Xiaohongshu, and its description from
YouTube using your own login, and its README from GitHub's public API, all kept on this machine.
The filled-in text stays out of the index the reminders use, because long subtitles in it would
dilute every other save's matches; only a search you type in the library looks through it.

**Results.** Synthetic eval (60 pages that should pop, 84 that should not, on-device model and
deepseek-chat):

| Hit rate / false pops | No AI | With AI |
| --- | --- | --- |
| Saves hold their text | 91.7% / 4.8% | 100% / 1.2% |
| Saves hold only a title | 70.0% / 2.4% | 88.3% / 0% |

Used for real on Bilibili, Douyin and Xiaohongshu with a real library and deepseek-chat, timed
from opening the page:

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

Without the on-device model (the `lite` zip, or a fresh clone) the extension retrieves with BM25
plus a hashed encoder: no download, works offline, good at exact terms. What it handles badly is a *paraphrase*: the same idea
told in different words.

A 73 MB on-device model fills that gap. On the [evaluation set](eval/README.md) it lifts the hit
rate from 62% to 92% at the same 4.8% false-popup rate; on 12 other topics that nothing was tuned
on, from 28% to 78%. It also lets a Chinese page find an English save, and the other way round.

The store build and the `with-model` zip from Releases already have it; nothing to do. Running from a source
checkout, the model is not committed to the repo, so fetch it once:

```bash
npm ci
npm run fetch-model  # the model and onnxruntime-web, 84 MB, checked by SHA-256
```

Reload the extension and it picks the encoder up on its next start, then re-indexes your
library in the background. Nothing is unavailable while that runs — chunks that have not
been re-embedded yet still answer through BM25, they just rank on keywords for a while.

The model runs entirely on your machine. No query, no page and no saved text is ever sent
anywhere.

---

## The optional Python backend

The extension works independently. The optional Python backend adds:

- **Full text** for links taken in by folder scans; pages behind a login or drawn by scripts may not come through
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

Then tick *Also use the ChekhovsGun service on this computer* in the extension's settings, and
allow it when the browser asks for access to this computer's address; without the backend the
extension never asks. While the service is not running, the settings say how to start it, and
switches to *Connected* within seconds once it is up.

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

Bilibili has no public API, so the backend uses the cookie from your browser. On a logged-in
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
page it is already looking at; for links collected by a folder scan, the backend on
your computer fetches them afterwards and runs the same extraction. That extractor is our own, with
no library behind it, and it rests on one rule: *the element carrying the most text that is not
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
| Active (*To revisit*) | Default | Yes | — |
| **Digested (*Learned*)** | You went back, read it, learned something | No | **Yes** |
| Muted | Stop bringing this up | No | No |

```bash
chekhovsgun mark https://www.bilibili.com/video/BV1xx --digested --tag attention
chekhovsgun items --status active          # what you still owe yourself
chekhovsgun items --tag attention
```

The card has a "Got it" button right on it (`digested` in the API and on the command line); the extension's library page and
the backend dashboard both filter by state.

Two more controls on the card decide *where* not to pop up, without touching the save's state:

- **Not related**: this save stays out of *this page*, and is retrieved as usual
  everywhere else. It is also the only "that was wrong" signal the product gets, so it is
  logged locally.
- **No reminders here**: nothing pops up on this page again. The settings
  can undo all of them at once.

Two design details: **muting stops interruptions but not retrieval** — it still shows up
when you search deliberately; and **re-syncing never overwrites your marks**. `upsert`
deliberately leaves the `status` / `user_tags` / `note` columns alone, otherwise a nightly
sync would bring back everything you had already learned.

---

## The popup waits until it can be trusted

**Below 15 saves the card never fires**; click the extension icon to see how many more you need.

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

<picture><source media="(max-width: 600px)" srcset="docs/assets/v2/retrieval-en-phone.webp"><img src="docs/assets/v2/retrieval-en.webp" alt="The 144 pages of the evaluation set, one dot each, placed by how sure the extension was, with the line at 0.45: 55 of the 60 pages that deserve a reminder got the right one, 4 of the 84 that do not got one anyway" width="100%"></picture>

The line was set by looking at these 144 pages, so there is a second set it was never tuned on: 78.3% reminded, 2.4% raised for nothing ([evaluation](eval/README.md)).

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
confidence is computed separately on a 0–1 scale, and below the floor the result is judged
irrelevant. It combines vector similarity with IDF-weighted coverage of the query terms, and how
depends on who made the vectors. The on-device model reads meaning, so similarity leads and shared
words add a little; its floor is 0.45. The hashed encoder has no semantics, so both signals must
fire; its floor is 0.33. Both floors come from sweeping the [evaluation set](eval/README.md). A few
details matter:

- **Terms absent from the corpus don't count in the denominator.** "How I made my React
  app 10x faster" should be judged on `react` alone, not diluted by four words that could
  never appear in your saves.
- **Coverage is computed per writing system.** Chinese query terms can never appear in
  English subtitles; counting them in the denominator would make every cross-language hit
  look irrelevant. (Matching across languages has a rule of its own that looks only at the
  vectors; see the [evaluation notes](eval/README.md#跨语言--cross).)
- **A single matching term is not evidence.** "How do I braise pork" and a Redis explainer
  both contain "how do I." Coverage decays with saturation over the number of matched
  terms, so one term earns at most about 56% of the score.
- **The model's cosine has a noise floor.** Many encoders are *anisotropic*: any two pieces of
  text have a fair cosine (around 0.8 with some), and two in the same language a higher one, so
  read raw, every page fires. The fix takes this query's mean cosine against the saves in the same
  language as the background and only counts what rises above it. Under 15 saves that mean is
  unreliable, so nothing is subtracted.

The arithmetic in one place, with the numbers the code uses:

```text
rank score  RRF   = 0.6 / (60 + vector rank) + 0.4 / (60 + BM25 rank)
            score = best passage + 0.25 × the next three (title, description and comment passages × 0.92–1.06 first)
local model sim   = (cos − background) / (1 − background)
            conf  = sim + 0.1 × cov (0.3 in the search box); ordered by conf; related when conf ≥ 0.45
hashed      conf  = 0.55 × (0.45·cos + 0.55·cov) + 0.45 × √(cos·cov)
            ordered by score × (0.2 + 0.8 × conf); related when conf ≥ 0.33
card shows        also needs a score of at least 45% of the first, and 15 saves or more
```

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

[`eval/`](eval/README.md) holds three synthetic evaluation sets, run directly against the
extension's retrieval engine. Every retrieval change runs them before and after, and a change that
makes the numbers worse doesn't merge. The first two hold 60 saves and 144 pages each: one to tune
on, and one with 12 other topics that is only ever checked:

| Hit rate / false popups / top result right when it pops | Hashed encoder (`lite`) | On-device model |
| --- | --- | --- |
| Saves hold their text | 61.7% / 4.8% / 90.2% | **91.7% / 4.8% / 93.2%** |
| Saves hold only a title | 50.0% / 8.3% / 78.9% | **70.0% / 2.4% / 93.3%** |
| Untuned topics, with text | 28.3% / 1.2% / 94.4% | **78.3% / 2.4% / 94.0%** |
| Untuned topics, titles only | 33.3% / 14.3% / 58.8% | **55.0% / 2.4% / 94.3%** |

The third is one person with 40 similar saves in each of four fields, and the hardest: the
on-device model hits 49% with 9.1% false popups. The floors lean conservative: a wrong popup costs
more than a missed one.

The table scores the engine searching the whole library, which keeps versions comparable.
The card only searches the page's own platform, and on the same pages that costs nothing:

| Card kept to the page's platform | 25 pages whose relevant save is on that platform: top result right | 84 should-stay-quiet pages: false popups |
| --- | --- | --- |
| Hashed encoder | 17, same as the whole library | 2 (whole library 4) |
| On-device model | 25, same as the whole library | 3 (whole library 4) |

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

## The backend's one-line explanation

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
| `chekhovsgun status` | How many saves you have, the share you have learned, which sources are configured |
| `chekhovsgun ingest [--source X] [--limit N] [--force]` | Sync bookmarks |
| `chekhovsgun ingest --whisper` / `--no-comments` / `--no-transcripts` | Force local transcription / skip comments / titles and descriptions only |
| `chekhovsgun import <file>` | Import from json/jsonl/csv/txt |
| `chekhovsgun capture <url> [--file urls.txt]` | Take a page in by URL — what the extension does |
| `chekhovsgun hydrate` | Fetch the article text of saves stored as bare links |
| `chekhovsgun search "query"` | Search your own saves |
| `chekhovsgun relate <url>` | Simulate: what would pop up on this video |
| `chekhovsgun mark <url> --digested` | Mark as learned / stop reminding / tag |
| `chekhovsgun items --status active` | List what you still owe yourself |
| `chekhovsgun tray` | Background daemon with a tray icon |
| `chekhovsgun serve [--open]` | Foreground server + dashboard |
| `chekhovsgun reindex` | Rebuild vectors after changing the embedding backend |

---

## Troubleshooting

- **A save button does nothing, right after installing or upgrading:** pages you already have
  open are picked up automatically; if one still ignores a save click, refresh that page.
- **Can't find the extension icon:** click the puzzle-piece icon in the browser toolbar and
  pin ChekhovsGun.
- **The card never appears:** it needs 15 saves first, and on built-in sites it only shows on a single
  item's page or on the site's own search results, not on feed pages (Douyin's one-video-at-a-time feed is the exception); see [The popup waits until it can be trusted](#the-popup-waits-until-it-can-be-trusted).
- **The card pops up without an AI explanation:** the card says why (key refused, model not found,
  quota used up, timeout); press *Test it* in the settings to check, or *Try again*
  on the card. With no reason given, either the save was judged a song, sketch or the like, or
  you are on a site's search results, where cards come without an explanation.
- **Library is empty after an upgrade:** most likely you loaded the new package from a
  different folder, which is a different extension. Load the old folder again, press Export backup
  there, then Import backup in the new one. Exporting before an upgrade is the safe way.
- **New backend will not start / says an older version is still running:** quit the old one first
  (right-click its tray icon, Quit), then open the new one. If the message says the port is reserved
  by the system (not taken by another program), set `port` under `[server]` in `config.toml` to another
  number and enter the same port in the extension's "Service address" setting.
- **The settings keep saying "Not connected to the local service yet":** the local service is the
  optional Python backend, a separate program that has to be running (see [The optional Python backend](#the-optional-python-backend)). The packaged
  Windows build logs to `chekhovsgun.log` in the data directory (see "Where the data lives");
  started any other way, it logs to the terminal.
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
| Extension settings | `chrome.storage.sync`; the AI explanation's settings and key stay in this computer's `chrome.storage.local` |
| On-device encoder | `extension/models/`, fetched by `npm run fetch-model`, never committed |
| Backend index (optional) | `$CHEKHOVSGUN_HOME/index.db` (defaults to `~/.chekhovsgun/`, `%LOCALAPPDATA%\chekhovsgun` on Windows, or `chekhovsgun` under `XDG_DATA_HOME` when that is set) |
| Backend config | `config.toml` in the same directory, or environment variables (see `.env.example`) |
| Credentials | Only in your environment variables / config file; always masked in API responses |

Capture and retrieval run locally by default. The optional backend listens on
`127.0.0.1`; platform sync contacts the relevant platforms. If you configure remote
embedding or LLM providers, their requests send text to those providers. Extension
preferences use browser sync storage, except the AI explanation's key, which is not synced; saved content stays in local IndexedDB. No telemetry.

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
red. The cross-language cases run on the hashed encoder, which cannot do them, so they are
marked strict xfail (expected to fail).

Adding a sync source to the backend (Zhihu, Pocket…) means implementing `list_saved` from
`chekhovsgun/adapters/base.py`; fetching content and recognizing a URL are optional. The rest of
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
build prints which one it made, because the difference is ~62 MB and a real difference in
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
- **Searching what is said works for Bilibili only.** A new save brings its subtitles along; for older ones press
  "Get subtitles" in the library once, about 1.6 seconds a video (401 in a row were never turned away; 72% had
  subtitles, the rest have none to give). It looks for the words themselves: on 47 passages among 286 videos the
  right video came first all 47 times for the speaker's words or keywords, and 39 times for a question in one's own
  words. Of a video in several parts only the first is read. YouTube's captions want a token the extension cannot get.
- The second a card jumps to comes from Bilibili's subtitles or the chapters in a YouTube description; with neither, the video
  plays from the start. On 45 questions about 13 videos it picked the right passage 36 times and was off by
  at most one passage (about a minute) 42 times. Top comments, YouTube subtitles and Whisper transcripts
  come from the optional backend's sync.
- **AI explanations can get details wrong** (see [above](#let-ai-walk-you-through-it-optional)), and
  now and then explain a trailer or a top-ten list that should only pop up. Douyin saves
  that hold only a title are not filled in before explaining, and YouTube ones only with their description
  (subtitles want a YouTube proof-of-origin token the extension cannot get); Douyin saves from a folder scan carry no
  「章节要点」. Without a key nothing filters out what is not worth learning: a sketch pops up just
  like a tutorial.
- Folder scanning turns pages and handles virtualized lists, but cannot see entries the site
  itself no longer returns (deleted or made private): a Xiaohongshu 收藏 tab showing 190 yields 149.
  Without the backend, article bodies are not fetched in the background.
- Medium publications on their own domains (such as itnext.io) are outside the built-in
  recipes' hosts; save them from the extension icon.
- Without the on-device model (the `lite` zip, or a clone before `npm run fetch-model`), the extension
  retrieves with BM25 plus a hashed encoder, which has no real semantics, so most paraphrased content goes unmatched.
- **Cross-language matching needs the on-device model, and misses a fair share of bare titles.** Of
  the 52 evaluation pages looking for a save in the other language, it finds 46 when the saves hold
  their text and 31 when they hold only a title; the hashed vectors share no features across the two
  languages and find next to nothing. It starts once you have 8 saves in each language, and the card
  still lists only saves from the platform you are on.
- Bilibili SESSDATA expires in about a month; YouTube OAuth tokens expire in an hour, so
  long-running syncs need your own refresh.
- The Whisper fallback needs ffmpeg on the machine and is CPU-bound; the first run
  downloads a model. The backend binaries on the Releases page do not include Whisper;
  install from source with `pip install -e ".[whisper]"` to get it.
- YouTube comments go through the Data API, and videos with comments disabled return 403 —
  that's expected, and they're skipped.
- The extension works on YouTube Shorts, but the vertical feed switches fast and the
  default 1.4 s debounce may still be too sensitive.
- **Feeds are deliberately excluded.** The card appears only on an item's own page or on the
  site's own search results. On a
  Zhihu or Xiaohongshu home feed a dozen posts share the viewport, and guessing which one
  you are reading turns the card into harassment. Douyin's feed shows one video at a time, so the
  card does appear there.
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
