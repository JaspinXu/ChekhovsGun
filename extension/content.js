/* ChekhovsGun content script.
 *
 * Three jobs, all of them on the page because that is the only place with a
 * logged-in view of the user's own bookmarks:
 *
 *   1. COLLECT — when you click the site's own 收藏 button, read the page and
 *      send it to the extension's background worker. No API keys, no scraping credentials, and
 *      it works identically on a site nobody has written an adapter for.
 *   2. SCAN    — on a favourites page, walk the whole folder and send every
 *      link, so the backlog you already have comes in too.
 *   3. SURFACE — on an item's own page, or the results of the site's own
 *      search, ask whether anything saved is related and float a card if so.
 *
 * Both sites and all the post sites are single-page apps that swap content
 * without a page load, so there is no one navigation event to hang this on. We
 * watch three things at once (the Navigation API, the site's own navigation
 * event, and a slow href poll as a backstop) and funnel them into one debounced
 * handler.
 *
 * All UI lives inside a shadow root: every one of these sites ships aggressive
 * global CSS, and a shadow tree is the only way to guarantee the card looks the
 * same everywhere and never leaks styles back into the page.
 */
(() => {
  "use strict";
  // An update re-runs this file in tabs that were already open. A marker left by
  // the copy from before the update (orphaned, or 0.3.2's plain `true`) must not
  // stop the new one; only a copy that still has its runtime does.
  const previous = window.__chekhovsgunLoaded;
  let previousAlive = false;
  try {
    previousAlive = Boolean(previous && typeof previous.isAlive === "function" && previous.isAlive());
  } catch (error) {
    previousAlive = false;
  }
  if (previousAlive) return;
  window.__chekhovsgunLoaded = {
    isAlive: () => {
      try {
        return Boolean(chrome.runtime && chrome.runtime.id);
      } catch (error) {
        return false;
      }
    },
  };

  const { recipeFor, readPage, readSaved, scanFolder, ariaState, savedState, clickMeans, clickSaved } =
    self.ChekhovsGunRecipes;
  const recipe = recipeFor();
  const DEBOUNCE_MS = 1400;
  const METADATA_RETRIES = 12;
  // A page with no title yet is waited for: Douyin's video page has no <title>
  // in its HTML and draws the caption about 5 s after load (checked 2026-12),
  // later on a slow machine. Every 0.4 s for 8 s so the card is not late,
  // then every 2 s up to ~26 s.
  const TITLE_RETRIES = 29;
  const titleWait = (attempt) => (attempt < 20 ? 400 : 2000);

  // After the extension is reloaded or updated, this copy of the script is
  // orphaned: chrome.runtime.id goes away and every call throws.
  const orphaned = () => {
    try {
      return !chrome.runtime || !chrome.runtime.id;
    } catch (error) {
      return true;
    }
  };
  const isOrphanError = (error) => /context invalidated/i.test(String(error?.message || error));
  const ORPHAN = { ok: false, orphaned: true, error: "扩展刚更新过，刷新一下这个页面再收藏" };

  const send = (message) =>
    new Promise((resolve) => {
      if (orphaned()) return resolve({ ...ORPHAN });
      try {
        chrome.runtime.sendMessage(message, (response) => {
          const failure = chrome.runtime.lastError;
          if (failure) resolve(isOrphanError(failure) ? { ...ORPHAN } : { ok: false, error: failure.message });
          else resolve(response || {});
        });
      } catch (error) {
        resolve(isOrphanError(error) ? { ...ORPHAN } : { ok: false, error: String(error) });
      }
    });

  const escapeHtml = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const stamp = (seconds) => {
    const total = Math.max(0, Math.floor(seconds || 0));
    const rest = String(total % 60).padStart(2, "0");
    const minutes = Math.floor(total / 60);
    return total >= 3600
      ? `${Math.floor(total / 3600)}:${String(minutes % 60).padStart(2, "0")}:${rest}`
      : `${minutes}:${rest}`;
  };

  // Both languages (i18n.js); read when something is shown, so a switch applies to the next card.
  const { t, ours, folderName, savedAgo, language } = globalThis.ChekhovsGunI18n;

  const SOURCE_LABEL = {
    youtube: "YouTube", bilibili: "B站", douyin: "抖音", tiktok: "TikTok", zhihu: "知乎", xiaohongshu: "小红书",
    wechat: "公众号", weibo: "微博", juejin: "掘金", csdn: "CSDN",
    jianshu: "简书", reddit: "Reddit", x: "X", stackoverflow: "Stack Overflow",
    medium: "Medium", github: "GitHub", douban: "豆瓣", web: "网页", local: "本地",
  };
  const label = (source) => t(SOURCE_LABEL[source] || source || "网页");

  /** Only web links reach an href; a backend hit is data, not markup. */
  const safeUrl = (value) => {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  };

  const termPattern = (terms) => {
    const usable = (terms || []).filter((t) => t && t.length >= 2).sort((a, b) => b.length - a.length);
    if (!usable.length) return null;
    return new RegExp(usable.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
  };

  /** A short window of the passage, centred on the first shared term. */
  function excerpt(text, terms, size = 150) {
    text = String(text || "").replace(/\s+/g, " ").trim();
    if (text.length <= size) return text;
    const pattern = termPattern(terms);
    const first = pattern ? text.search(pattern) : -1;
    const start = first > 40 ? first - 40 : 0;
    const piece = text.slice(start, start + size);
    return `${start > 0 ? "…" : ""}${piece}${start + size < text.length ? "…" : ""}`;
  }

  /**
   * Escape, then mark the terms this page and the saved passage share.
   * Characters are marked rather than matches, because CJK terms are
   * overlapping bigrams: 注意 and 意力 together should light up 注意力.
   */
  function highlight(text, terms) {
    const usable = (terms || []).filter((t) => t && t.length >= 2);
    if (!usable.length) return escapeHtml(text);
    const lower = text.toLowerCase();
    const marked = new Uint8Array(text.length);
    for (const term of usable) {
      const needle = term.toLowerCase();
      for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + 1)) {
        marked.fill(1, at, at + needle.length);
      }
    }
    let out = "";
    for (let i = 0; i < text.length;) {
      let j = i;
      while (j < text.length && marked[j] === marked[i]) j += 1;
      const piece = escapeHtml(text.slice(i, j));
      out += marked[i] ? `<mark>${piece}</mark>` : piece;
      i = j;
    }
    return out;
  }

  function readContext() {
    const page = readPage(recipe);
    if (!page.title) return null;
    return {
      source: page.source,
      source_id: "",
      title: page.title,
      author: page.author,
      // The live side matches on text, so a post sends its body here. The
      // server never stores this — it is the query, not a save.
      description: (page.text || page.excerpt || "").slice(0, 1500),
      title_alone: Boolean(recipe.titleAlone && recipe.titleAlone()),
      tags: page.tags || [],
      url: page.url || location.href,
    };
  }

  // ------------------------------------------------------------------- styles
  const CSS = `
    /* The card is always light, on light and dark sites alike: it reads as its own object
       through the surface, a border, a shadow, and the gull that lands on its top edge. */
    :host { all: initial; }
    .root, .toast, .scan {
      color-scheme: light;
      --surface: #fff; --ink: #12283b; --ink-2: #3c5468; --ink-3: #4f677a;
      --line: #eadfce; --edge: #b9cfdd; --line-strong: #6f8a9c; --sunken: #f5ecdd;
      --accent: #ffab2e; --accent-hover: #ffb84f; --accent-border: #cf7405;
      --on-accent: #2b1700; --accent-ink: #0b5a8a; --accent-tint: #def0fb;
      --hl: #ffe2a3; --good: #1d6b3f; --good-tint: #e2f5e9; --good-line: #a9dbbd; --focus: #2458c4;
      --font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB",
              "Microsoft YaHei", Roboto, sans-serif;
      font: 14px/1.55 var(--font); color: var(--ink); text-align: left;
      letter-spacing: normal; text-transform: none;
    }
    *, *::before, *::after { box-sizing: border-box; }
    button { font: inherit; color: inherit; }
    :focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

    .root {
      position: fixed; right: 20px; bottom: 20px; width: 372px; max-width: calc(100vw - 32px);
      z-index: 2147483000;
      background: var(--surface); border: 1px solid var(--edge); border-radius: 20px;
      box-shadow: 0 18px 48px rgba(10,28,44,.28), 0 0 0 1px rgba(10,28,44,.04);
    }
    /* A white rim keeps the navy outline readable on dark pages. */
    .gull { display: block; width: 100%; height: auto; overflow: visible; }
    .perch { position: absolute; left: 16px; top: -61px; width: 68px; pointer-events: none;
             filter: drop-shadow(0 0 1.5px #fff) drop-shadow(0 0 1px #fff); }
    @media (prefers-reduced-motion: no-preference) {
      .root { animation: rise .3s cubic-bezier(.2,.9,.3,1); }
      .toast { animation: rise .26s cubic-bezier(.2,.9,.3,1); }
      .perch { animation: land .6s .18s cubic-bezier(.3,.7,.3,1) backwards; }
      .perch.hop, .toast.done .small-gull { animation: hop .5s cubic-bezier(.2,.8,.3,1); }
      .go, .btn, .scan, .iconbtn { transition: background-color .18s, border-color .18s, translate .1s ease-out, box-shadow .1s ease-out; }
      .toast .way i { transition: width .5s; }
    }
    @keyframes land { from { opacity: 0; transform: translate(150px, -60px) rotate(14deg); } 78% { opacity: 1; transform: none; } 90% { transform: scaleY(.93); } }
    @keyframes hop { 30% { transform: translateY(-12px) rotate(-4deg); } 60% { transform: scaleY(.95); } }
    @keyframes rise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
    @media (max-width: 420px) { .root { right: 16px; } .toast, .scan { right: 16px; } }

    header { display: flex; align-items: center; gap: 4px; padding: 8px 8px 8px 16px;
             border-bottom: 1px solid var(--line); border-radius: 19px 19px 0 0; user-select: none;
             background: linear-gradient(90deg, #ffe9cb, #e3f2fb); }
    .toggle { all: unset; box-sizing: border-box; flex: 1; min-width: 0; min-height: 32px;
              display: flex; align-items: center; gap: 10px; cursor: pointer; border-radius: 8px; }
    .toggle:focus-visible, .iconbtn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .brand { font-weight: 700; font-size: 15px; color: var(--ink); overflow-wrap: anywhere; }
    .iconbtn { flex: none; min-width: 28px; min-height: 28px; border: 0; background: transparent;
               color: var(--ink-2); cursor: pointer; font-size: 18px; line-height: 1; padding: 0;
               border-radius: 8px; }
    .iconbtn:hover { color: var(--ink); background: #fff; }

    .body { max-height: 60vh; overflow-y: auto; overscroll-behavior: contain; }
    .item { padding: 14px 16px; border-bottom: 1px solid var(--line); }
    .item:last-child { border-bottom: 0; }
    .t { font-weight: 700; font-size: 14.5px; line-height: 1.45; margin: 0 0 4px; color: var(--ink);
         overflow-wrap: anywhere;
         display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .t a { color: inherit; text-decoration: none; }
    .t a:focus-visible { outline-offset: -2px; border-radius: 4px; }
    .t a:hover { color: var(--accent-ink); text-decoration: underline; text-underline-offset: 3px; }
    .item.done .t { color: var(--ink-3); }
    .meta { font-size: 12px; color: var(--ink-3); display: flex; gap: 4px 8px; flex-wrap: wrap;
            align-items: center; overflow-wrap: anywhere; }
    .src { padding: 0 8px; border-radius: 999px; background: var(--sunken); border: 1px solid var(--line);
           color: var(--ink-2); font-size: 11.5px; line-height: 20px; }
    [data-src=bilibili] { --c: #c02d64; }
    [data-src=youtube] { --c: #c4281c; }
    [data-src=zhihu] { --c: #0a62c9; }
    [data-src=xiaohongshu] { --c: #cb1f37; }
    [data-src=douyin] { --c: #161823; }
    [data-src=tiktok] { --c: #0b7377; }
    [data-src=github] { --c: #24292f; }
    [data-src=x] { --c: #1b1b1b; }
    [data-src=wechat] { --c: #0a7a3c; }
    [data-src=weibo] { --c: #b84a00; }
    [data-src=juejin] { --c: #1a60dc; }
    [data-src=csdn] { --c: #c23a1d; }
    [data-src=jianshu] { --c: #b8493a; }
    [data-src=reddit] { --c: #c23800; }
    [data-src=stackoverflow] { --c: #a85400; }
    [data-src=medium] { --c: #2a2a2a; }
    [data-src=douban] { --c: #1b7a30; }
    .src[data-src] { color: var(--c, var(--ink-2)); font-weight: 600; background: color-mix(in srgb, var(--c, var(--ink-2)) 10%, #fff);
                     border-color: color-mix(in srgb, var(--c, var(--ink-2)) 30%, #fff); }
    .quote { margin: 8px 0 0; font-size: 13px; color: var(--ink-2); line-height: 1.65;
             border-left: 3px solid var(--accent); padding-left: 10px; overflow-wrap: anywhere; }
    mark { background: var(--hl); color: var(--ink); border-radius: 3px; padding: 0 1px; }

    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; align-items: center; }
    .go, .btn { display: inline-flex; align-items: center; min-height: 32px; padding: 4px 14px;
                border-radius: 11px; font-size: 13px; font-weight: 700; line-height: 1.3; cursor: pointer; }
    .go { background: var(--accent); color: var(--on-accent); border: 1.5px solid var(--accent-border);
          box-shadow: 0 3px 0 var(--accent-border); text-decoration: none; }
    .go:hover { background: var(--accent-hover); }
    .btn { background: var(--surface); color: var(--accent-ink); border: 1.5px solid var(--line-strong);
           box-shadow: 0 3px 0 var(--edge); }
    .btn:hover { background: var(--accent-tint); }
    .go:active, .btn:active:not(:disabled) { translate: 0 3px; box-shadow: 0 0 0 var(--edge); }
    .btn:disabled { cursor: default; color: var(--good); background: var(--good-tint); border-color: var(--good-line); box-shadow: none; }
    .linkish { display: inline-flex; align-items: center; min-height: 28px; background: none; border: 0;
               padding: 0 2px; color: var(--ink-3); cursor: pointer; font-size: 12px;
               text-decoration: underline; text-underline-offset: 3px; }
    .linkish:hover { color: var(--ink); }
    .linkish:disabled { cursor: default; text-decoration: none; }
    .actions .linkish { margin-left: auto; }

    /* the AI explanation: first in the card, on the accent's tint */
    .explain { padding: 12px 16px 14px; border-bottom: 1px solid var(--line); background: var(--accent-tint); }
    .explain .who { margin: 0 0 2px; font-size: 12px; color: var(--ink-3); }
    .explain .say { margin: 0; font-size: 13.5px; line-height: 1.7; color: var(--ink);
                    white-space: pre-wrap; overflow-wrap: anywhere; }
    .explain .say.wait { color: var(--ink-3); }
    .explain .err { margin: 6px 0 0; font-size: 12.5px; color: var(--ink-2);
                    display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }

    .foot { display: flex; gap: 10px; align-items: center; padding: 5px 16px;
            font-size: 12px; color: var(--ink-3); border-top: 1px solid var(--line); }
    .foot .spacer { margin-left: auto; }
    .root.collapsed .body, .root.collapsed .foot { display: none; }
    .root.collapsed header { border-bottom: 0; border-radius: 19px; }

    /* toast: capture confirmations and scan progress */
    .toast {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
      display: flex; align-items: center; gap: 12px;
      padding: 12px 18px 12px 14px; border-radius: 18px; max-width: min(360px, calc(100vw - 32px));
      font-size: 13px; line-height: 1.5; overflow-wrap: anywhere;
      background: var(--surface); border: 1px solid var(--edge);
      box-shadow: 0 14px 36px rgba(10,28,44,.26);
    }
    .small-gull { flex: none; width: 44px; }
    .toast .head { font-weight: 700; font-size: 14px; }
    .toast .way { height: 8px; margin-top: 7px; border-radius: 999px; background: var(--sunken); overflow: hidden; }
    .toast .way i { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
    .toast .lede { font-size: 12px; color: var(--ink-3); }

    /* scan launcher: only on a favourites page */
    .scan {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147482000;
      min-height: 40px; max-width: calc(100vw - 32px); padding: 9px 18px; border-radius: 999px; cursor: pointer;
      border: 1.5px solid var(--accent-border); background: var(--accent); color: var(--on-accent);
      font: 700 13.5px/1.3 var(--font);
      box-shadow: 0 3px 0 var(--accent-border), 0 14px 30px rgba(10,28,44,.28);
    }
    .scan:hover { background: var(--accent-hover); }
  `;

  // The gull travels as inline SVG (see gull.js); without it the words still say everything.
  const gull = (mood) => (self.ChekhovsGunGull ? self.ChekhovsGunGull(mood) : "");

  // --------------------------------------------------------------- card shell
  // Closed shadow roots: the card lists what you saved elsewhere, and the page
  // it sits on has no business reading that out of the DOM.
  function mountHost(id, z) {
    const element = document.createElement("div");
    element.id = id;
    element.style.cssText = `all:initial;position:fixed;z-index:${z};`;
    const root = element.attachShadow({ mode: "closed" });
    document.documentElement.appendChild(element);
    return { element, root };
  }

  let card = null; // { element, root, key, port }

  function dismiss() {
    if (card) {
      card.element.remove();
      try {
        if (card.port) card.port.disconnect();
      } catch {
        // the worker already let go of it
      }
    }
    card = null;
  }

  let toastHost = null;
  let toastToken = 0;

  /**
   * A transient message, on its own host so a save confirmation never wipes
   * the card. `sticky` keeps it until the next toast replaces it; `way` (0-1)
   * draws how far the library is from its first reminder.
   */
  /** `action`: one thing to press, `{ label, run }`. */
  function toast(title, detail = "", { sticky = false, ms = 3200, mood = sticky ? "fly" : "calm", way = null, action = null } = {}) {
    if (!toastHost || !document.documentElement.contains(toastHost.element)) {
      toastHost = mountHost("chekhovsgun-toast", 2147483001);
    }
    const token = ++toastToken;
    // Stack above the card rather than on top of it.
    const panel = card && card.root.querySelector(".root");
    const lift = panel ? Math.round(panel.getBoundingClientRect().height) + 96 : 20; // 64 of it is the gull
    toastHost.root.innerHTML = `
      <style>${CSS}</style>
      <div class="toast${sticky ? " busy" : mood === "happy" ? " done" : ""}" role="status" style="bottom:${lift}px">
        <span class="small-gull">${gull(mood)}</span>
        <div><div class="head">${escapeHtml(title)}</div>
             ${detail ? `<div class="lede">${escapeHtml(detail)}</div>` : ""}
             ${way === null ? "" : `<div class="way"><i style="width:${Math.round(Math.min(1, way) * 100)}%"></i></div>`}
             ${action ? `<button class="btn">${escapeHtml(action.label)}</button>` : ""}</div>
      </div>`;
    if (action) toastHost.root.querySelector(".btn").addEventListener("click", action.run);
    if (!sticky) {
      setTimeout(() => {
        if (token !== toastToken || !toastHost) return;
        toastHost.element.remove();
        toastHost = null;
      }, ms);
    }
  }

  // ------------------------------------------------------- 1. collect on save
  /**
   * `[class*='collect']` also matches whole panels and list items. Only a
   * control-sized element, or a real button, counts as the bookmark button.
   */
  function isControl(element) {
    if (element.closest("button,[role='button'],[role='switch'],[role='checkbox']")) return true;
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.width <= 260 && box.height <= 96;
  }

  // The upgrade path re-injects a fresh copy into open tabs, and that copy
  // shows its own toast; only speak up if none appeared (injection failed).
  function orphanHint() {
    setTimeout(() => {
      if (document.getElementById("chekhovsgun-toast")) return;
      toast(t("没能收进来"), t(ORPHAN.error), { ms: 5200 });
    }, 2500);
  }

  async function captureThisPage(origin, button = null, opener = null, own = undefined) {
    const page = readSaved(recipe, button, opener, own);
    if (!page.title) return { ok: false };
    if (origin === "save-click") {
      // Ask before saying anything: a switched-off site must stay silent.
      const settings = await send({ type: "settings" });
      if (settings && settings.orphaned) {
        orphanHint();
        return { ok: false };
      }
      if (!settings || settings.captureOnSave === false) return { ok: true, state: "skipped" };
      if (settings.sites && settings.sites[page.source] === false) return { ok: true, state: "skipped" };
    }
    if (orphaned()) {
      orphanHint();
      return { ...ORPHAN };
    }
    toast(t("正在收进 ChekhovsGun…"), page.title.slice(0, 60), { sticky: true });
    const result = await send({ type: "capture", payload: { ...page, origin } });
    if (result && result.orphaned) {
      orphanHint();
      return result;
    }
    if (!result || result.ok === false) {
      toast(t("没能收进来"), t(ours(result && result.error) || "扩展刚更新过？刷新一下页面再试"), { ms: 4200 });
      return result;
    }
    if (result.state === "skipped") {
      toast(t("这次没有收进来"), t("自动收藏在设置里关掉了"), { ms: 3000 });
    } else if (result.state === "updated") {
      toast(t("已更新这条收藏"), page.title.slice(0, 60));
    } else {
      const left = (result.minLibraryItems || 0) - (result.itemCount || 0);
      toast(t("已收进 ChekhovsGun"), left > 0
        ? t("再来 {n} 条，我就开始提醒你", { n: left })
        : t("刷到相关的，我就叼回来给你"),
      { mood: "happy", way: left > 0 ? result.itemCount / result.minLibraryItems : null });
    }
    return result;
  }

  /**
   * Say once per tab that a 收藏 here did not come in, and how to get it in.
   * A site the user switched off stays silent, as it does everywhere else.
   */
  async function hintOnce(title, body) {
    if (sessionStorage.getItem("chekhovsgun-feed-hint")) return;
    const settings = await send({ type: "settings" });
    if (!settings || settings.captureOnSave === false) return;
    if (settings.sites && settings.sites[recipe.name] === false) return;
    sessionStorage.setItem("chekhovsgun-feed-hint", "1");
    toast(title, body, { ms: 5200 });
  }

  // The playing video's own address, when the recipe can name it: Douyin's
  // 推荐 feed swaps videos without touching the address bar.
  const recipeUrl = () => {
    try {
      return (recipe.url && recipe.url()) || "";
    } catch (error) {
      return "";
    }
  };

  // What was typed into the site's own search, while its results are what the
  // page shows: a video opened over them is that video's page.
  const searchedFor = () => {
    try {
      if (!recipe.searched || recipe.isDetail(location.href)) return "";
      return recipe.searched().replace(/\s+/g, " ").trim().slice(0, 100);
    } catch (error) {
      return "";
    }
  };

  // Which item the page shows: the path, plus YouTube's ?v= (every video
  // there lives at /watch). Tracking parameters come and go on their own.
  const pageKey = () => {
    // One search, whichever tab of its results is open.
    const asked = searchedFor();
    if (asked) return `search:${asked}`;
    const query = new URLSearchParams(location.search);
    // wd / q: a search page is one item per query. A video playing over a
    // feed (Douyin's 推荐) is named by the recipe, not by the address.
    return location.pathname +
      (query.get("v") || query.get("bvid") || query.get("modal_id") || query.get("wd") || query.get("q") || "") +
      recipeUrl();
  };

  if (recipe.saveButtons && recipe.saveButtons.length) {
    const selector = recipe.saveButtons.join(",");
    let latestClick = 0;
    // The control that opened a picker: the last click outside the site's
    // popup layer. Only recipes that need to know (YouTube) declare a layer.
    let opener = null;
    if (recipe.popupLayer) {
      document.addEventListener(
        "click",
        (event) => {
          const target = event.target;
          if (target && target.closest && !target.closest(recipe.popupLayer)) opener = target;
        },
        true
      );
    }
    document.addEventListener(
      "click",
      (event) => {
        const target = event.target?.closest?.(selector);
        if (!target || !isControl(target)) return;
        let means;
        try {
          means = clickMeans(recipe, target);
        } catch (error) {
          return;
        }
        if (means === false) return;
        // A save the recipe can pin to one item on the page (a post in a
        // timeline) stores that item, wherever the page is.
        let own = null;
        try {
          own = recipe.savedItem ? recipe.savedItem(target, opener) : null;
        } catch (error) {
          own = null;
        }
        // A 收藏 inside a feed, or for another video than the one playing,
        // saves something this page is not; reading the page would store the
        // wrong thing. Say so once, with the way that does work.
        const elsewhere = !own && (
          (recipe.isDetail && !recipe.isDetail(location.href)) ||
          (recipe.savesPage && !recipe.savesPage(target, opener)));
        if (elsewhere) {
          hintOnce(t("这条没有收进 ChekhovsGun"), t("打开那条内容，点浏览器右上角的 ChekhovsGun 图标就能收进来"));
          return;
        }
        // This listener runs in the capture phase, before the site's own
        // handler, so these reads are the state the click is about to change.
        const read = () => {
          let state = null;
          try {
            state = recipe.saved ? recipe.saved(target) : null;
          } catch (error) {
            state = null;
          }
          return state ?? savedState(target);
        };
        const click = ++latestClick;
        const key = pageKey();
        const from = opener;
        // The item is the one clicked, pinned now: a control shared by a feed
        // (TikTok's overlay) shows the next video once the user scrolls on,
        // and a save that cannot be pinned to its item is not stored at all.
        const sameItem = () => {
          if (!own) return true;
          let now = null;
          try {
            now = recipe.savedItem(target, from);
          } catch (error) {
            now = null;
          }
          return !now || now.url === own.url;
        };
        // Its words said it was not saved yet: read now, as its menu is about to go.
        (means ? Promise.resolve(true) : clickSaved({
          read,
          before: read(),
          toggle: ariaState(target),
          waitMs: recipe.saveWaitMs || 3000,
          stillHere: () => click === latestClick && pageKey() === key && sameItem(),
        })).then((saved) => {
          if (saved) captureThisPage("save-click", target, from, own || undefined);
        });
      },
      true
    );
  }

  // ------------------------------------------------------ 2. scan a favourites folder
  /** Rows per captureBatch message: progress stays visible, and no single message runs for minutes. */
  const SCAN_BATCH = 50;

  let scanning = false;
  const lists = self.ChekhovsGunLists;

  /**
   * One folder (or, with "", every folder of yours) out of the site's own list
   * (lists.js): the intro, the author and the day come along, and the tab may
   * be left. False when the site does not answer; the page is scrolled then.
   */
  async function takeList(folder) {
    const running = (detail) => toast(t("正在收进 ChekhovsGun…"), detail, { sticky: true });
    try {
      running("");
      await report(await lists.collect(recipe.name, {
        folder,
        save: (items) => send({ type: "captureBatch", payload: { items, origin: "scan" } }),
        onProgress: ({ seen, total }) => running(total ? t("{n} / {total} 条", { n: seen, total }) : t("收进来 {n} 条", { n: seen })),
      }));
      return true;
    } catch (error) {
      if (!error.signedOut) console.warn("[chekhovsgun] the site's list did not answer", error);
      return false;
    }
  }

  async function scanFavourites() {
    const spec = recipe.favorites;
    if (!spec || scanning) return;
    scanning = true;
    document.getElementById("chekhovsgun-scan")?.remove();
    try {
      const folder = lists.here(recipe.name);
      if (!folder || !(await takeList(folder))) await scanAndSave(spec);
    } catch (error) {
      // A sticky progress toast would otherwise stay up forever.
      console.warn("[chekhovsgun] folder scan failed", error);
      toast(t("扫描没完成"), t("页面在扫描时变了。刷新页面后再点一次「把这个收藏夹收进 ChekhovsGun」"), { ms: 6000 });
    } finally {
      scanning = false;
    }
    mountScanButton();
  }

  async function scanAndSave(spec) {
    // The walk itself (scrolling, next page) lives in recipes.js, next to the
    // selectors it depends on; this side only reports and saves.
    const { items, left: cut } = await scanFolder(spec, {
      onProgress: (found, pages) =>
        // Hidden tabs throttle the scroll timers and lazy lists stop loading.
        toast(t("正在扫描收藏夹…"), pages > 1
          ? t("已找到 {n} 条（第 {page} 页），扫完之前别离开这个标签页", { n: found, page: pages })
          : t("已找到 {n} 条，扫完之前别离开这个标签页", { n: found }), {
          sticky: true,
        }),
    });
    const rows = [...new Map(items.map((entry) => [entry.url, entry])).values()];

    if (!rows.length && cut) {
      toast(t("没扫完：你中途离开了收藏夹"), t("回到收藏夹再扫一次就能收全，已经有的不会重复。"), { ms: 6000 });
      return;
    }
    if (!rows.length) {
      toast(t("没找到可以收的条目"), t("这个收藏夹可能是空的，也可能是网站改版了"), { ms: 4200 });
      return;
    }
    const total = { added: 0, skipped: 0, updated: 0, failed: 0, gone: 0, last: {} };
    for (let start = 0; start < rows.length; start += SCAN_BATCH) {
      toast(t("正在收进 ChekhovsGun…"), t("{n} / {total} 条", { n: start, total: rows.length }), { sticky: true });
      const result = await send({
        type: "captureBatch",
        payload: { items: rows.slice(start, start + SCAN_BATCH), origin: "scan" },
      });
      if (!result || result.ok === false) {
        const done = total.added ? t("已经收进 {n} 条。", { n: total.added }) : "";
        toast(t("没能全部收进来"), done + t(ours(result?.error) || "扩展刚更新过？刷新一下页面再试"), { ms: 6000 });
        return;
      }
      for (const key of ["added", "skipped", "updated", "failed"]) total[key] += result[key] || 0;
      total.last = result;
    }
    if (cut) {
      toast(t("没扫完：你中途离开了收藏夹"),
        t("已经收进 {n} 条。", { n: total.added }) + t("回到收藏夹再扫一次就能收全，已经有的不会重复。"), { ms: 8000 });
      return;
    }
    await report(total);
  }

  /** What a scan or a list brought, and what the user wants to know next: does it start working now? */
  async function report({ added, updated, skipped, failed, gone, last }) {
    const left = (last.minLibraryItems || 0) - (last.itemCount || 0);
    const next = left > 0
      ? t("收藏库共 {n} 条，再收 {left} 条开始提醒", { n: last.itemCount, left })
      // No count: nothing was sent to be saved.
      : last.itemCount == null ? t("这个收藏夹里没有能收的") : t("收藏库共 {n} 条，刷到相关内容会提醒你", { n: last.itemCount });
    const { found } = left > 0 || !added ? {} : (await send({ type: "demoFind", source: recipe.name })) || {};
    toast(
      t("收进来 {n} 条", { n: added }),
      (updated ? t("{n} 条补全了 · ", { n: updated }) : "") + (skipped ? t("{n} 条已经有了 · ", { n: skipped }) : "")
        + (gone ? t("{n} 条已失效 · ", { n: gone }) : "") + (failed ? t("{n} 条未能保存 · ", { n: failed }) : "") + next
        + (last.backend ? t(" · 已交给本地服务补正文") : ""),
      found ? { ms: 30000, action: { label: t("现在就试一下"), run: () => send({ type: "demoOpen" }) } } : { ms: 8000 }
    );
  }

  async function mountScanButton() {
    const existing = document.getElementById("chekhovsgun-scan");
    if (scanning) return;
    if (!recipe.favorites?.isPage?.()) {
      // These are single-page apps: leaving the favourites page keeps the DOM.
      if (existing) existing.remove();
      return;
    }
    // In the language it was drawn in: a switch draws it again.
    if (existing && existing.lang === language()) return;
    if (existing) existing.remove();
    const settings = await send({ type: "settings" });
    if (!settings) return;
    if (settings.sites && settings.sites[recipe.name] === false) return;
    if (scanning || document.getElementById("chekhovsgun-scan") || !recipe.favorites.isPage()) return;
    const mount = document.createElement("div");
    mount.id = "chekhovsgun-scan";
    mount.lang = language();
    mount.style.cssText = "all:initial;position:fixed;z-index:2147482000;";
    const root = mount.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>${CSS}</style><button class="scan">${t("把这个收藏夹收进 ChekhovsGun")}</button>`;
    root.querySelector(".scan").addEventListener("click", () => {
      mount.remove();
      scanFavourites();
    });
    document.documentElement.appendChild(mount);
  }

  /**
   * The first-run import. The library's 导入 buttons open a site's favourites
   * in a new tab; in that tab the scan starts by itself once the list is
   * drawn. A page one step short of the list (your own space, the stars
   * overview) takes the step itself through the recipe's `via`; a page that
   * needs a click from you (pick a collection, open a tab) says which. Asked
   * once per document: a redirect or a `via` hop loads a new one, which asks
   * again.
   */
  const IMPORT_WAIT_MS = 15000;
  const IMPORT_WATCH_MS = 5 * 60 * 1000;
  async function followImport() {
    const spec = recipe.favorites;
    if (!spec || !spec.start) return;
    const intent = await send({ type: "importIntent", recipe: recipe.name });
    if (!intent || !intent.pending) return;
    const listed = () => {
      try {
        const root = (typeof spec.scope === "function" && spec.scope()) || document;
        return Boolean(spec.isPage() && root.querySelector(spec.item)?.querySelector(spec.link));
      } catch (error) {
        return false;
      }
    };
    const onward = () => {
      try {
        return spec.via ? spec.via() || "" : "";
      } catch (error) {
        return "";
      }
    };
    // Once the hint below has been shown, later pages of this tab (after the
    // sign-in, while picking a collection) watch quietly instead of saying
    // "opening" again on every page.
    const HINT = "chekhovsgun-import-hint";
    const hinted = Boolean(sessionStorage.getItem(HINT));
    // The way there is only taken once. A list that turns out to be empty is
    // the end of it: going on from there is you looking around, and must not
    // send you back.
    const ARRIVED = "chekhovsgun-import-arrived";
    let arrived = Boolean(sessionStorage.getItem(ARRIVED));
    const onList = () => {
      try {
        return Boolean(spec.isPage());
      } catch (error) {
        return false;
      }
    };
    if (!hinted) toast(t("正在打开「{what}」…", { what: t(spec.named || "收藏夹") }), t("打开后会自动扫描，扫完之前别离开这个标签页"), { sticky: true });
    const finish = () => {
      sessionStorage.removeItem(HINT);
      sessionStorage.removeItem(ARRIVED);
      return send({ type: "importIntent", recipe: recipe.name, done: true });
    };
    // Where the site's list answers there is no page to walk to. Signed out,
    // it does not: the page after the sign-in asks again.
    if (lists.has(recipe.name) && !scanning) {
      scanning = true;
      const taken = await takeList("");
      scanning = false;
      if (taken) {
        await finish();
        return;
      }
    }
    // Keep watching after the first 15 seconds: picking a collection (Zhihu)
    // or the 收藏 tab (TikTok) happens inside the same document, and a slow
    // list can still arrive. The worker's intent outlives a quiet tab by
    // minutes; this page gives up with it.
    let told = false;
    for (let waited = 0; waited < IMPORT_WATCH_MS; waited += told ? 1000 : 500) {
      if (listed()) {
        await finish();
        scanFavourites();
        return;
      }
      if (!arrived && onList()) {
        arrived = true;
        sessionStorage.setItem(ARRIVED, "1");
      }
      const next = arrived ? "" : onward();
      if (next && next !== location.href) {
        location.assign(next);
        return;
      }
      if (!told && waited >= IMPORT_WAIT_MS) {
        told = true;
        if (onList()) {
          toast(t("这个收藏夹里还没看到条目"), t("还在等它加载；是空的话，换一个收藏夹"), { ms: 8000 });
        } else if (!hinted) {
          // Not there yet: a sign-in page, or a step left to the user. Say so once.
          sessionStorage.setItem(HINT, "1");
          toast(spec.how ? t(spec.how) : t("打开「{what}」", { what: t(spec.named || "收藏夹") }),
            t("到了收藏夹会自动开始扫描；还没登录的话，先登录"), { ms: 9000 });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, told ? 1000 : 500));
    }
    await finish();
  }

  // ------------------------------------------------------------- 3. surface
  /** The one action that answers "where was that?": jump to the moment, or the paragraph. */
  function primaryAction(hit, quote) {
    const href = safeUrl(hit.deep_link) || safeUrl(hit.item.url);
    if (!href) return "";
    const isPost = hit.item.media_kind === "post";
    const text = quote && !isPost && quote.start
      ? t("跳到 {at}", { at: stamp(quote.start) })
      : quote && isPost && quote.kind !== "comment" ? t("读那一段") : t("打开");
    return `<a class="go" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  }

  function render(result, context, settings) {
    dismiss();
    card = { ...mountHost("chekhovsgun-host", 2147483000), key: pageKey() };
    const { root } = card;
    const hits = result.hits || [];
    const contextKey = result.contextKey || `${context.source}:${context.source_id}`;

    const items = hits
      .map((hit) => {
        const item = hit.item;
        const terms = hit.terms || [];
        const quote = (hit.chunks || []).find((chunk) => chunk.kind !== "title");
        // The moment itself is on the 跳到 button; the quote is just the words.
        const quoteHtml = quote
          ? `<p class="quote">${highlight(excerpt(quote.text, terms), terms)}</p>` : "";
        const badge = quote?.kind === "comment" ? `<span class="src">${t("评论")}</span>` : "";
        const href = safeUrl(hit.deep_link) || safeUrl(item.url);
        const title = href
          ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>`
          : escapeHtml(item.title);
        const when = savedAgo(item.saved_at, item.imported);
        return `
          <div class="item" data-item="${escapeHtml(item.id)}">
            <p class="t">${title}</p>
            <div class="meta">
              <span class="src" data-src="${escapeHtml(item.source || "web")}">${escapeHtml(label(item.source))}</span>
              ${badge}
              ${item.author ? `<span>${escapeHtml(item.author)}</span>` : ""}
              ${item.folder ? `<span>${escapeHtml(folderName(item.folder))}</span>` : ""}
              ${when ? `<span>${when}</span>` : ""}
            </div>
            ${quoteHtml}
            <div class="actions">
              ${primaryAction(hit, quote)}
              <button class="btn digest" title="${t("看完了，以后不再提醒这一条")}">${t("学完了")}</button>
              <button class="linkish unrelated" title="${t("它和这个页面没关系，在这里别再提它")}">${t("不相关")}</button>
            </div>
          </div>`;
      })
      .join("");

    const explainHtml = result.explain ? `
          <div class="explain" aria-busy="true">
            <p class="who">${t("AI 讲解")}</p>
            <p class="say wait">${t("正在想…")}</p>
          </div>` : "";

    root.innerHTML = `
      <style>${CSS}</style>
      <section class="root${settings.autoCollapse ? " collapsed" : ""}" role="complementary"
               aria-label="${t("ChekhovsGun：你收藏过相关的")}">
        <div class="perch">${gull("carry")}</div>
        <header>
          <button class="toggle" id="head" aria-expanded="${settings.autoCollapse ? "false" : "true"}" title="${t("点击折叠 / 展开")}">
            <span class="brand">${t("你收藏过 {n} 条相关的", { n: hits.length })}</span>
          </button>
          <button class="iconbtn" id="close" title="${t("关闭")}" aria-label="${t("关闭")}">×</button>
        </header>
        <div class="body">
          ${explainHtml}
          ${items}
        </div>
        <div class="foot">
          <button class="linkish" id="mute" title="${context.query ? t("以后搜这个词不再弹出") : t("以后打开这个页面不再弹出")}">${context.query ? t("搜这个不再提醒") : t("这个页面不再提醒")}</button>
          <span class="spacer"></span>
          <button class="linkish" id="library">${context.query ? t("在收藏库里搜") : t("收藏库")}</button>
        </div>
      </section>`;

    const panel = root.querySelector(".root");
    root.getElementById("head").addEventListener("click", () => {
      panel.classList.toggle("collapsed");
      root.getElementById("head").setAttribute("aria-expanded", String(!panel.classList.contains("collapsed")));
    });
    panel.addEventListener("keydown", (event) => {
      if (event.key === "Escape") dismiss();
    });
    root.getElementById("close").addEventListener("click", dismiss);
    root.getElementById("mute").addEventListener("click", () => {
      send({ type: "mute", key: contextKey });
      dismiss();
      toast(context.query ? t("搜这个不会再提醒") : t("这个页面不会再提醒"), t("在设置里可以恢复"), { ms: 2600 });
    });
    root.getElementById("library").addEventListener("click", () => send({ type: "openLibrary", query: context.query }));

    if (result.explain) explainInto(root, contextKey, result.explain);
    momentsInto(root, context, hits);

    const settle = (row) => {
      row.classList.add("done");
      if (!root.querySelectorAll(".item:not(.done)").length) setTimeout(dismiss, 1100);
    };
    // Marking something learned is the only action here that means the product
    // worked, so it gets a real button and immediate feedback.
    root.querySelectorAll(".item").forEach((row) => {
      const itemId = row.dataset.item;
      row.querySelector(".digest").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        button.textContent = t("✓ 学完了");
        const perch = root.querySelector(".perch");
        if (perch) {
          perch.innerHTML = gull("happy");
          perch.classList.add("hop");
        }
        await send({ type: "mark", itemId, status: "digested" });
        settle(row);
      });
      row.querySelector(".unrelated").addEventListener("click", async (event) => {
        event.currentTarget.disabled = true;
        await send({ type: "dismiss", key: contextKey, itemId });
        settle(row);
      });
    });
  }

  /**
   * The card is up; where in its videos this comes up is found meanwhile, and
   * turns 打开 into 跳到 12:20. A video already carrying its second keeps it.
   */
  async function momentsInto(root, context, hits) {
    const itemIds = hits.filter((hit) => hit.item.media_kind !== "post" && !(hit.timestamps || []).length).map((hit) => hit.item.id);
    if (!itemIds.length) return;
    const mine = card;
    const { title, author, description, tags, query } = context;
    const { moments = {} } = await send({ type: "moments", itemIds, context: { title: title || query, author, description, tags } });
    if (card !== mine) return;
    for (const row of root.querySelectorAll(".item:not(.done)")) {
      const moment = moments[row.dataset.item];
      const href = moment && safeUrl(moment.deep_link);
      const go = row.querySelector("a.go");
      if (!href || !go) continue;
      go.textContent = t("跳到 {at}", { at: stamp(moment.start) });
      for (const link of [go, row.querySelector(".t a")]) if (link) link.href = href;
      let quote = row.querySelector(".quote");
      if (!quote) {
        quote = Object.assign(document.createElement("p"), { className: "quote" });
        row.querySelector(".actions").before(quote);
      }
      quote.innerHTML = highlight(excerpt(moment.text, moment.terms), moment.terms);
    }
  }

  const EXPLAIN_ERRORS = {
    HTTP_401: "密钥被拒绝了，去设置里检查一下。",
    HTTP_403: "密钥被拒绝了，去设置里检查一下。",
    HTTP_404: "找不到这个模型或接口地址，去设置里检查一下。",
    HTTP_429: "请求太频繁，或者额度用完了。",
    TIMEOUT: "AI 太久没回应。",
    EMPTY_LENGTH: "模型想得太久，没来得及讲。换个不带推理的模型会好些。",
    NETWORK: "连不上 AI 服务。",
    OFF: "AI 讲解已经关掉了。",
    SETTINGS: "AI 设置刚改过。",
  };

  /**
   * Stream the AI explanation into the card. The worker makes the call (the
   * key never comes near the page) and sends the text so far as it grows.
   */
  function explainInto(root, key, explain) {
    const mine = card;
    const box = root.querySelector(".explain");
    const say = box.querySelector(".say");
    let finished = false;
    const show = (text) => {
      if (!text) return;
      say.textContent = text;
      say.classList.remove("wait");
    };
    const end = () => {
      finished = true;
      box.setAttribute("aria-busy", "false");
      try {
        if (mine.port) mine.port.disconnect();
      } catch {
        // already gone
      }
      mine.port = null;
    };
    const fail = (code, text) => {
      end();
      show(text);
      if (!text) say.remove();
      const line = document.createElement("p");
      line.className = "err";
      line.textContent = t(EXPLAIN_ERRORS[code] || "这次没讲出来。");
      if (code !== "OFF") {
        const again = document.createElement("button");
        again.className = "linkish";
        again.textContent = t("再试一次");
        again.addEventListener("click", () => {
          line.remove();
          const fresh = document.createElement("p");
          fresh.className = "say wait";
          fresh.textContent = t("正在想…");
          box.querySelector(".say")?.remove();
          box.appendChild(fresh);
          explainInto(root, key, { state: "retry" });
        });
        line.appendChild(again);
      }
      box.appendChild(line);
    };
    if (explain.state === "error") return fail(explain.code);
    box.setAttribute("aria-busy", "true");
    let port;
    try {
      if (orphaned()) throw new Error("orphaned");
      port = chrome.runtime.connect({ name: "explain" });
    } catch {
      return fail("GONE");
    }
    mine.port = port;
    port.onMessage.addListener((message) => {
      if (card !== mine || finished) return;
      if (message.type === "text") show(message.text);
      else if (message.type === "done") {
        end();
        // The AI found nothing worth explaining after all.
        if (message.text) show(message.text);
        else box.remove();
      } else if (message.type === "error") fail(message.code, message.text);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (card === mine && !finished) fail("GONE", say.classList.contains("wait") ? "" : say.textContent);
    });
    port.postMessage({ key, retry: explain.state === "retry" });
  }

  // ---------------------------------------------------------------- the loop
  let currentKey = "";
  let lastRead = null;
  const { staleRead } = self.ChekhovsGunRecipes;
  let timer = null;

  async function evaluate(attempt = 0, failures = 0) {
    mountScanButton();
    const asked = searchedFor();
    if (!asked && !recipe.isDetail?.(location.href)) {
      // Feeds are deliberately excluded: a dozen posts share the viewport and
      // guessing which one you are reading turns the card into harassment.
      dismiss();
      currentKey = "";
      return;
    }

    const context = asked ? { source: recipe.name, url: location.href, query: asked } : readContext();
    // These apps swap the URL before they swap the content; retry briefly
    // rather than querying with the previous page's metadata.
    if (!context && attempt < TITLE_RETRIES) {
      // On `timer`, so moving to another page cancels this page's wait.
      timer = setTimeout(() => evaluate(attempt + 1), titleWait(attempt));
      return;
    }
    if (!context) {
      dismiss();
      currentKey = "";
      return;
    }

    const key = `${context.source}:${pageKey()}`;
    if (key === currentKey) return;
    // The address changed but the page still shows the previous one: a slow
    // swap. Wait for the new content rather than filing it under this key.
    if (!asked && staleRead(lastRead, context, key) && attempt < METADATA_RETRIES) {
      timer = setTimeout(() => evaluate(attempt + 1), 400);
      return;
    }
    if (!asked) lastRead = { key, title: context.title, description: context.description };
    currentKey = key;
    dismiss();

    const settings = await send({ type: "settings" });
    if (settings && settings.enabled === false) return;
    if (settings?.sites && context.source && settings.sites[context.source] === false) return;

    const result = await send({ type: "relate", context });
    // The user moved on while we waited. currentKey only changes once the
    // next page's own evaluate runs, a debounce later, so check the address.
    const here = `${context.source}:${pageKey()}`;
    const stale = currentKey !== key || here !== key;
    if (result && result.ok === false && !result.orphaned) {
      // A worker restart or timeout: forget this page was tried so it can retry.
      if (!stale && failures < 2) {
        currentKey = "";
        setTimeout(() => evaluate(0, failures + 1), 1500);
      }
      return;
    }
    if (result && result.gated && result.itemCount > 0 && !stale
        && !sessionStorage.getItem("chekhovsgun-gate-hint")) {
      sessionStorage.setItem("chekhovsgun-gate-hint", "1");
      toast(t("还没开始提醒"), t("收藏满 15 条后，刷到相关内容才会提醒你"), { ms: 4200 });
    }
    if (!result || !result.fired || !(result.hits || []).length || stale) return;
    render(result, context, settings || {});
    announceShown(result);
  }

  /**
   * Tell the worker a card is really on screen; only then is the page's
   * cooldown spent. A hidden tab waits until someone can see it.
   */
  function announceShown(result) {
    const mine = card;
    const tell = () => {
      if (card !== mine) return;
      send({ type: "shown", key: result.contextKey, itemIds: result.hits.map((hit) => hit.item.id) });
    };
    if (document.visibilityState !== "hidden") return tell();
    const onVisible = () => {
      if (document.visibilityState === "hidden") return;
      document.removeEventListener("visibilitychange", onVisible);
      tell();
    };
    document.addEventListener("visibilitychange", onVisible);
  }

  function schedule() {
    if (orphaned()) return;
    // A card belongs to the page it was raised on. The new page's own answer
    // is a debounce away; the old card should not sit over it meanwhile.
    if (card && card.key !== pageKey()) dismiss();
    clearTimeout(timer);
    timer = setTimeout(() => evaluate(0), DEBOUNCE_MS);
  }

  // Let the toolbar button reach this page for a manual save.
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "captureNow") {
      captureThisPage(message.origin || "toolbar").then(sendResponse);
      return true;
    }
    if (message?.type === "scanNow") {
      scanFavourites();
      sendResponse({ ok: true });
      return true;
    }
    if (message?.type === "peek") {
      sendResponse({
        ok: true,
        page: readPage(recipe),
        canScan: !!recipe.favorites?.isPage?.(),
        isDetail: !recipe.isDetail || recipe.isDetail(location.href),
      });
      return true;
    }
    return false;
  });

  // 1. the Navigation API sees every same-document navigation, including the
  //    page's own history.pushState. (Patching `history` from here would not:
  //    a content script has its own copy of that object, so the page's calls
  //    never pass through the patch.)
  if (window.navigation) window.navigation.addEventListener("currententrychange", schedule);

  // 2. the site's own SPA navigation event (YouTube fires this reliably)
  window.addEventListener("yt-navigate-finish", schedule, true);
  window.addEventListener("popstate", schedule);
  window.addEventListener("hashchange", schedule);

  // 3. a slow href poll as the backstop for everything the above misses.
  //    Some favourites are a tab that leaves the address alone (TikTok's
  //    profile), so the poll also notices the page turning into one.
  const where = () => location.href + recipeUrl();
  const onFavourites = () => {
    try {
      return Boolean(recipe.favorites?.isPage?.());
    } catch (error) {
      return false;
    }
  };
  let lastHref = where();
  let lastFavourites = onFavourites();
  let spoken = language();
  const poll = setInterval(() => {
    if (orphaned()) {
      clearInterval(poll);
      clearTimeout(timer);
      dismiss();
      return;
    }
    const now = where();
    const favourites = onFavourites();
    if (now !== lastHref) {
      lastHref = now;
      schedule();
    } else if (favourites !== lastFavourites || spoken !== language()) {
      mountScanButton();
    }
    lastFavourites = favourites;
    spoken = language();
  }, 1200);

  schedule();
  followImport();
})();
