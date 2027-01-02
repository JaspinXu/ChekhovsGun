/* The library: everything you have saved, in one place you can tidy.
 *
 * The card and the popup only ever show a slice. This page is where a wrong
 * auto-capture gets deleted, a finished item gets marked, and the whole
 * library moves between browsers as one JSON file. It is also the first-run
 * page, because "nothing pops up yet" needs explaining before it happens. */
(async () => {
  "use strict";
  const { t, ours, folderName, savedAgo, ready, language } = self.ChekhovsGunI18n;
  await ready;
  const $ = (id) => document.getElementById(id);
  const PAGE = 100;

  const SOURCE_LABEL = {
    youtube: "YouTube", bilibili: "B站", douyin: "抖音", tiktok: "TikTok", zhihu: "知乎", xiaohongshu: "小红书",
    wechat: "公众号", weibo: "微博", juejin: "掘金", csdn: "CSDN",
    jianshu: "简书", reddit: "Reddit", x: "X", stackoverflow: "Stack Overflow",
    medium: "Medium", github: "GitHub", douban: "豆瓣", web: "网页",
  };
  const label = (source) => t(SOURCE_LABEL[source] || source || "网页");

  const send = (message) =>
    new Promise((resolve) => chrome.runtime.sendMessage(message, (r) => {
      const error = chrome.runtime.lastError;
      resolve(error ? { ok: false, error: error.message } : r || { ok: false });
    }));

  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  };

  const day = (seconds) => {
    if (!seconds) return "";
    const d = new Date(seconds * 1000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const stamp = (seconds) => {
    const total = Math.max(0, Math.floor(seconds || 0));
    const m = Math.floor(total / 60);
    return total >= 3600
      ? `${Math.floor(total / 3600)}:${String(m % 60).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`
      : `${m}:${String(total % 60).padStart(2, "0")}`;
  };
  const safeUrl = (value) => {
    try {
      const url = new URL(String(value || ""));
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch {
      return "";
    }
  };

  let items = [];
  let status = "all";
  const firstRun = new URLSearchParams(location.search).has("welcome");
  const asked = new URLSearchParams(location.search).get("q") || ""; // from a card on a site's search page
  let welcoming = firstRun; // the welcome is showing
  let shown = PAGE;
  let minItems = 15;
  const notice = (text) => { $("notice").textContent = text; };

  // ------------------------------------------------------------ first run
  // The sites whose favourites can be taken in, in the order most users of that
  // language have them. Where a site's own list answers (lists.js) it all comes
  // in right here; the other buttons open your favourites there in a new tab
  // and the scan starts by itself (content.js, followImport).
  const IMPORT_ORDER = language() === "en"
    ? ["youtube", "x", "github", "tiktok", "bilibili", "xiaohongshu", "douyin", "zhihu"]
    : ["bilibili", "xiaohongshu", "douyin", "zhihu", "youtube", "github", "x", "tiktok"];
  const gull = self.ChekhovsGunGull;
  const marks = self.ChekhovsGunMarks;
  const lists = self.ChekhovsGunLists;
  const coming = new Map(); // recipe name -> { seen, total } of a list on its way in
  const importable = (self.ChekhovsGunRecipes?.RECIPES || [])
    .filter((recipe) => recipe.favorites && recipe.favorites.start)
    .sort((a, b) => IMPORT_ORDER.indexOf(a.name) - IMPORT_ORDER.indexOf(b.name));

  function renderImports(sitesOff) {
    const counts = {};
    for (const item of items) counts[item.source] = (counts[item.source] || 0) + 1;
    // Redrawn as a scan fills the library: keep the keyboard on the button it was on.
    const focused = document.activeElement?.closest?.("#imports button")?.dataset.recipe;
    $("imports").replaceChildren(...importable
      .filter((recipe) => sitesOff[recipe.name] !== false)
      .map((recipe) => {
        const have = counts[recipe.name] || 0;
        const now = coming.get(recipe.name);
        const logo = el("span", { className: "logo", ariaHidden: "true" }, marks.mark(recipe.name) || t(recipe.label).slice(0, 1));
        logo.style.background = marks.tint(recipe.name);
        const button = el("button", { type: "button", className: have ? "has" : "" }, logo, t(recipe.label),
          el("small", { textContent: have ? t("✓ 已收 {n} 条", { n: have }) : t("导入收藏") }));
        button.dataset.recipe = recipe.name;
        if (now) fill(button, now);
        button.addEventListener("click", () => (lists.has(recipe.name) ? takeList(recipe) : openFavourites(recipe)));
        return button;
      }));
    if (focused) $("imports").querySelector(`[data-recipe="${focused}"]`)?.focus();
  }

  /** While its list comes in, the button says how far it is. */
  function fill(button, { seen, total }) {
    button.ariaBusy = "true";
    button.style.setProperty("--p", `${total ? Math.min(100, (seen / total) * 100) : 0}%`);
    button.querySelector("small").textContent = total ? `${seen} / ${total}` : String(seen || "…");
  }
  /** What came of an import, under the buttons. */
  const receipt = (text, kind = "") => {
    $("receipt").hidden = false;
    $("receipt").className = `note ${kind}`;
    $("receipt").textContent = text;
  };

  async function openFavourites(recipe) {
    const result = await send({ type: "importStart", recipe: recipe.name, url: recipe.favorites.start });
    if (!result.ok) receipt(t(ours(result.error) || "没能打开那个页面"), "bad");
  }

  /** Every folder of yours on that site, straight from its own list. */
  async function takeList(recipe) {
    if (coming.has(recipe.name)) return;
    const site = label(recipe.name);
    const show = ({ seen, total }) => {
      coming.set(recipe.name, { seen, total });
      const button = $("imports").querySelector(`[data-recipe="${recipe.name}"]`);
      if (button) fill(button, coming.get(recipe.name));
      if (items.length < minItems) catchUp(); // the gull walks along until reminders start
    };
    show({ seen: 0, total: 0 });
    receipt(t("{site}：正在收…", { site }));
    try {
      const count = await lists.collect(recipe.name, {
        save: (items) => send({ type: "captureBatch", payload: { items, origin: "scan" } }), onProgress: show,
      });
      const { added, updated, skipped, gone, failed } = count;
      receipt(t("{site}：收好了，", { site }) + [
        (added || !(updated || skipped)) && t("新收 {n} 条", { n: added }),
        updated && t("补全 {n} 条", { n: updated }),
        skipped && t("{n} 条早就有了", { n: skipped }),
        gone && t("{n} 条已失效", { n: gone }),
        failed && t("{n} 条没存成", { n: failed }),
      ].filter(Boolean).join(t("，")) + t("。"), "good");
      demo = null; // the new saves may hold a better pair
      demoSource = recipe.name;
    } catch (error) {
      const { added = 0, updated = 0 } = error.count || {};
      console.warn("[chekhovsgun] the list did not come in", error);
      if (added + updated) receipt(t("{site}：还没收完，先收进了 {n} 条。过一会儿再点一次，会接着收。", { site, n: added + updated }), "warm");
      else {
        // Not signed in, or the site keeps its list to itself today: go there.
        $("receipt").hidden = true;
        await openFavourites(recipe);
      }
    } finally {
      coming.delete(recipe.name);
      await load();
    }
  }

  // Two of your own saves that belong together (`LocalEngine.pair`): the first
  // card, without waiting to come across one.
  let demo = null;
  let demoSource = "";
  async function renderDemo() {
    if (demo === null) {
      demo = false;
      const result = await send({ type: "demoFind", source: demoSource });
      demo = result.found ? result : false;
    }
    $("try").hidden = !demo;
    $("welcome-done").classList.toggle("primary", !demo);
    if (!demo) return;
    $("try-page").textContent = demo.page;
    $("try-brings").textContent = demo.brings;
    $("try-brings").append(el("span", { className: "muted", textContent: ` · ${savedAgo(demo.savedAt, demo.imported)}` }));
  }
  $("try-go").addEventListener("click", async () => {
    const result = await send({ type: "demoOpen" });
    if (!result.ok) receipt(t(ours(result.error) || "没能打开那个页面"), "bad");
  });

  function renderGoal() {
    const ready = items.length >= minItems;
    const pct = Math.min(100, Math.round((items.length / Math.max(1, minItems)) * 100));
    $("goal").classList.toggle("ready", ready);
    $("goal-bar").style.width = `${pct}%`;
    // The gull stands where the bar ends; past halfway its words move to the side with room.
    $("shore").style.setProperty("--at", String(pct / 100));
    $("shore").classList.toggle("far", pct > 50);
    $("welcome-gull").innerHTML = gull(ready ? "carry" : items.length ? "calm" : "hello");
    $("welcome-title").textContent = ready
      ? t("可以了！以后刷到相关的，我就叼着它出现在右下角。")
      : items.length ? t("收好\u00a0{n}\u00a0条了！再来\u00a0{left}\u00a0条，我就开始提醒你。", { n: items.length, left: minItems - items.length })
        : t("我是小契。你只管收藏，该看的时候我叼回来给你。");
    $("goal-bar-wrap").setAttribute("aria-valuemax", String(minItems));
    $("goal-bar-wrap").setAttribute("aria-valuenow", String(Math.min(items.length, minItems)));
    $("goal-text").textContent = ready
      ? t("已收 {n} 条，提醒已经开始了", { n: items.length })
      : items.length ? t("已收 {n} 条", { n: items.length }) : t("还没有收藏");
    $("goal-hint").textContent = ready ? "" : t("满 {n} 条开始提醒", { n: minItems });
    $("welcome-done").hidden = !ready;
    if (ready && !coming.size) renderDemo();
  }

  $("welcome-done").addEventListener("click", () => {
    history.replaceState(null, "", location.pathname);
    welcoming = false;
    showWelcome(false);
    $("filter").focus();
  });
  $("bring").addEventListener("click", async () => {
    welcoming = true;
    await load();
    scrollTo({ top: 0 });
    $("imports").querySelector("button")?.focus({ preventScroll: true });
  });

  function showWelcome(on) {
    $("welcome").hidden = !on;
    $("gull").hidden = on; // one gull at a time
    $("bring").hidden = on;
  }

  $("gull").innerHTML = gull("calm");
  $("mini-gull").innerHTML = gull("carry");
  $("replay").addEventListener("click", () => {
    $("mini").classList.remove("play");
    void $("mini").offsetWidth; // restart the animation
    $("mini").classList.add("play");
  });

  /** Something got learned: the one moment here worth a little fuss. */
  let cheer = 0;
  function celebrate(total) {
    notice(t("又学完一条，一共 {n} 条了！", { n: total }));
    $("gull").innerHTML = gull("happy");
    $("gull").classList.remove("hop");
    void $("gull").offsetWidth;
    $("gull").classList.add("hop");
    clearTimeout(cheer);
    cheer = setTimeout(() => { $("gull").innerHTML = gull("calm"); }, 2600);
  }

  let loadToken = 0;
  async function load() {
    const token = ++loadToken;
    const [result, state, settings] = await Promise.all([
      send({ type: "library" }), send({ type: "status" }), send({ type: "settings" })]);
    if (token !== loadToken) return; // a newer load is on its way
    if (!result.ok) {
      $("summary").textContent = t(ours(result.error) || "读不到收藏库");
      return;
    }
    if (state.ok && state.status?.minLibraryItems) minItems = state.status.minLibraryItems;
    items = (result.items || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const isActive = (i) => (i.status || "active") === "active";
    const active = items.filter(isActive).length;
    const digested = items.filter((i) => i.status === "digested").length;
    $("summary").textContent = items.length
      ? t("{n} 条收藏，学完 {done} 条", { n: items.length, done: digested })
      : t("还没有收藏");
    $("n-all").textContent = String(items.length);
    $("n-active").textContent = String(active);
    $("n-digested").textContent = String(digested);
    // Until reminders start, and from then on when asked for. Once here it
    // stays put: what an import brought is said in it.
    if (items.length < minItems) welcoming = true;
    showWelcome(welcoming);
    $("later").hidden = !firstRun && items.length > 0; // read once, on the way in
    if (welcoming) {
      renderGoal();
      renderImports((settings && settings.sites) || {});
    }
    $("toolbar").hidden = !items.length;
    $("export").hidden = !items.length;

    const sources = [...new Set(items.map((i) => i.source))].sort();
    const select = $("source");
    const current = select.value;
    select.replaceChildren(el("option", { value: "", textContent: t("全部来源") }),
      ...sources.map((s) => el("option", { value: s, textContent: t("{site}（{n}）", { site: label(s), n: items.filter((i) => i.source === s).length }) })));
    select.value = sources.includes(current) ? current : "";
    render();
    await Promise.all([turnUp(), offerSaid()]);
  }

  // ------------------------------------------------- what is said in the videos
  // A save holds a video's title and description. Its subtitles can be searched
  // too once they are here: a new save brings its own, those saved before are
  // fetched from here, one after another (background.js, askSaid). Stopping
  // loses nothing, and the next time goes on where this one ended.
  const SAID_SECONDS = 1.6; // a video, all told (401 of them, 2027-01)
  let asking = null; // { done, said, total, stop }

  function drawSaid(left = 0, why = "") {
    const box = $("said");
    box.hidden = !asking && !left;
    box.ariaBusy = String(Boolean(asking));
    $("said-go").textContent = asking ? t("先停下") : why ? t("接着收") : t("收字幕");
    if (asking) {
      box.style.setProperty("--p", `${(asking.done / asking.total) * 100}%`);
      $("said-text").textContent = t("正在收字幕 {n} / {total}，{said} 个有字幕。可以去别的标签页，别关掉这一页。", { n: asking.done, total: asking.total, said: asking.said });
    } else if (left) {
      const minutes = Math.max(1, Math.round((left * SAID_SECONDS) / 60));
      $("said-text").textContent = why || t("{n} 个 B站视频还没收字幕，收了就能搜视频里说过的话，直接跳到那一秒。大约要 {m} 分钟。", { n: left, m: minutes });
    }
  }

  async function offerSaid() {
    if (asking) return;
    const result = await send({ type: "saidLeft" });
    if (!asking) drawSaid(result.ok ? result.ids.length : 0);
  }

  async function takeSaid() {
    asking = { done: 0, said: 0, total: 1, stop: "" }; // at once: a second click is "stop"
    const { ids = [] } = await send({ type: "saidLeft" });
    asking.total = Math.max(1, ids.length);
    let cut = 0;
    for (const itemId of ids) {
      drawSaid();
      const result = await send({ type: "saidAsk", itemId });
      if (asking.stop) break; // pressed meanwhile; this one is kept
      const missed = result.ok ? result.stop : "cut off";
      // One that timed out is left for the next time; three in a row is the connection.
      cut = missed === "cut off" ? cut + 1 : 0;
      if (missed && (missed !== "cut off" || cut >= 3)) { asking.stop = missed; break; }
      asking.done += 1;
      if (result.said) asking.said += 1;
    }
    const { stop, said, done } = asking;
    asking = null;
    const { ids: left = [] } = await send({ type: "saidLeft" });
    drawSaid(left.length, {
      login: t("B站没登录，看不到字幕。在这个浏览器里登录 B站，再来接着收。"),
      busy: t("B站说问得太勤了，先歇一会儿。过一刻钟再来接着收。"),
      "cut off": t("网络断了几次，先停下了。收到的都留着，再点一次接着收。"),
      you: t("停下了，这次收到 {said} 个。还剩 {n} 个。", { said, n: left.length }),
    }[stop] || "");
    if (!stop) notice(t("字幕收好了：{said} 个能搜了，{none} 个视频本来就没有字幕。", { said, none: done - said }));
    found = { query: "", hits: new Map(), loose: false };
    if ($("filter").value.trim()) searchText();
  }
  $("said-go").addEventListener("click", () => {
    if (asking) asking.stop = "you";
    else { notice(""); takeSaid(); }
  });

  // ------------------------------------------------------------ one at a time
  // Picked by the worker (engine/revisit.js), so the popup shows the same one.
  let turned = null;
  async function turnUp(past = "") {
    const found = welcoming ? null : await send({ type: "revisit", past });
    turned = found?.item ? found : null;
    drawTurned();
  }

  function drawTurned() {
    // Someone looking for something, or at one site, is not asking for this.
    const show = turned && !welcoming && status !== "digested" && !$("source").value && !$("filter").value.trim();
    $("revisit").hidden = !show;
    if (!show) return;
    const { item, years } = turned;
    $("revisit-when").textContent = years ? t("{n} 年前的今天，你收藏了这条", { n: years }) : t("翻一条旧的");
    const li = row(item);
    const href = safeUrl(item.url);
    const another = turned.another && el("button", { type: "button", className: "quiet small", textContent: t("换一条") });
    another?.addEventListener("click", async () => {
      another.disabled = true;
      await turnUp(item.id);
      $("revisit").querySelector("[data-another]")?.focus();
    });
    if (another) another.dataset.another = "";
    const actions = li.querySelector(".actions");
    if (another) actions.querySelector("button").after(another); // next to "学完了", away from "删除"
    if (href) actions.prepend(el("a", { className: "button primary small", href, target: "_blank", rel: "noopener noreferrer", textContent: t("打开") }));
    if (item.description) actions.before(el("p", { className: "about", textContent: item.description }));
    $("revisit-item").replaceChildren(li);
  }

  /** The status and source filters, without the typed words. */
  function passes(item) {
    const source = $("source").value;
    if (status === "active" && (item.status || "active") !== "active") return false;
    if (status === "digested" && item.status !== "digested") return false;
    return !source || item.source === source;
  }

  function visible() {
    const query = $("filter").value.trim().toLowerCase();
    return items.filter((item) => passes(item) &&
      (!query || [item.title, item.author, item.folder, folderName(item.folder)].some((v) => (v || "").toLowerCase().includes(query))));
  }

  // ------------------------------------------------------------ search the text
  // Typing filters titles, authors and folders at once. Words that are only in
  // the body (a term the video explains, a line from the post) need the search
  // engine: it runs when typing pauses, and what it finds that the titles did
  // not is listed under them, each with the passage that matched.
  // `loose`: nothing matched for sure, these are the closest.
  let found = { query: "", hits: new Map(), loose: false };
  let searchTimer = 0;
  let searchToken = 0;
  const searchPending = () => {
    const query = $("filter").value.trim();
    return query.length >= 2 && found.query !== query;
  };

  async function searchText() {
    const query = $("filter").value.trim();
    const token = ++searchToken;
    if (query.length < 2) {
      found = { query: "", hits: new Map(), loose: false };
      render();
      return;
    }
    const result = await send({ type: "search", query, limit: 30 });
    if (token !== searchToken) return;
    const hits = new Map();
    for (const hit of (result.ok && result.hits) || []) {
      if (hit.item?.id && !hits.has(hit.item.id)) hits.set(hit.item.id, hit);
    }
    found = { query, hits, loose: Boolean(result.loose) };
    render();
    // Say what the search found: the list changed without a page load.
    const titled = new Set(visible().map((item) => item.id));
    const inText = found.loose && titled.size ? 0
      : items.filter((item) => hits.has(item.id) && !titled.has(item.id) && passes(item)).length;
    $("announce").textContent = titled.size || inText
      ? found.loose && inText ? t("没有完全对得上的，{n} 条可能相关", { n: inText })
        : inText ? t("标题里 {n} 条，正文里还有 {more} 条", { n: titled.size, more: inText }) : t("标题里 {n} 条", { n: titled.size })
      : t("没有符合的收藏");
  }

  /** The matched passage, cut around the first matched word, words marked. */
  function quoteOf(hit, query) {
    const chunk = (hit.chunks || []).find((c) => c.kind !== "title");
    if (!chunk || !chunk.text) return null;
    // The engine's terms are CJK pairs (注意 for 注意力): the typed words go
    // first, so the whole word is marked where it appears whole.
    const typed = String(query || "").split(/\s+/).filter((w) => w.length >= 2);
    const terms = [...new Set([...typed, ...(hit.terms || [])])]
      .filter((t) => t && t.length >= 2).sort((a, b) => b.length - a.length);
    const text = chunk.text.replace(/\s+/g, " ").trim();
    const lower = text.toLowerCase();
    const first = terms.map((t) => lower.indexOf(t.toLowerCase())).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
    const from = Math.max(0, first - 40);
    const cut = (from ? "…" : "") + text.slice(from, from + 150) + (from + 150 < text.length ? "…" : "");
    const quote = el("p", { className: "quote" });
    if (!terms.length) {
      quote.textContent = cut;
    } else {
      const pattern = new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "gi");
      let at = 0;
      for (const match of cut.matchAll(pattern)) {
        quote.append(cut.slice(at, match.index), el("mark", { textContent: match[0] }));
        at = match.index + match[0].length;
      }
      quote.append(cut.slice(at));
    }
    const link = safeUrl(hit.deep_link);
    const jump = !link ? null
      : chunk.start ? el("a", { className: "button primary small", href: link, target: "_blank", rel: "noopener noreferrer", textContent: t("跳到 {at}", { at: stamp(chunk.start) }) })
        : hit.item?.media_kind === "post" && chunk.kind !== "comment"
          ? el("a", { className: "button primary small", href: link, target: "_blank", rel: "noopener noreferrer", textContent: t("读那一段") })
          : null;
    return { quote, jump };
  }

  function render() {
    if (turned) drawTurned();
    const rows = visible();
    const query = $("filter").value.trim();
    const hits = found.query && found.query === query ? found.hits : new Map();
    const listed = new Set(rows.map((item) => item.id));
    const byId = new Map(items.map((item) => [item.id, item]));
    // Guesses are for when there is nothing better: a title that holds the words is.
    const more = found.loose && rows.length ? [] : [...hits.keys()].map((id) => byId.get(id))
      .filter((item) => item && !listed.has(item.id) && passes(item));
    const nodes = rows.slice(0, shown).map((item) => row(item, hits.get(item.id)));
    if (more.length) {
      nodes.push(el("li", { className: "group" },
        el("h2", { textContent: found.loose ? t("可能和「{q}」相关的", { q: query })
          : rows.length ? t("正文里讲到「{q}」的", { q: query }) : t("标题里没有「{q}」，正文里讲到的", { q: query }) })),
        ...more.map((item) => row(item, hits.get(item.id))));
    }
    $("list").replaceChildren(...nodes);
    $("more").hidden = rows.length <= shown;
    if (items.length && !rows.length && !more.length && searchPending()) {
      $("list").replaceChildren(el("li", { className: "item empty" }, el("p", { textContent: t("正在搜正文…") })));
      return;
    }
    if (items.length && !rows.length && !more.length) {
      const clear = el("button", { type: "button", textContent: t("清除筛选") });
      clear.addEventListener("click", () => {
        $("filter").value = "";
        $("source").value = "";
        status = "all";
        document.querySelectorAll("[data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.status === "all")));
        shown = PAGE;
        render();
        $("filter").focus();
      });
      $("list").replaceChildren(el("li", { className: "item empty" },
        el("h2", { textContent: t("没有符合的收藏") }), clear));
    }
  }

  /**
   * The list is drawn again after a row is learned or deleted, taking the
   * keyboard's place with it: remember where `li` was, and give back the same
   * button of whichever row is there now.
   */
  function placeOf(li, act) {
    const list = li.parentElement;
    const rows = () => [...list.querySelectorAll("li.item:not(.empty)")];
    const at = rows().indexOf(li);
    return () => {
      const now = rows();
      const row = now[Math.min(at, now.length - 1)] || $("list").querySelector("li.item:not(.empty)");
      (row?.querySelector(`[data-act="${act}"]`) || $("filter")).focus();
    };
  }

  const titleOnly = (item) => !item.hasTranscript && !item.description;

  function row(item, hit = null) {
    const done = item.status === "digested";
    const muted = item.status === "muted";
    const paused = done || muted;
    const href = safeUrl(item.url);
    const title = href
      ? el("a", { className: "title", href, target: "_blank", rel: "noopener noreferrer", textContent: item.title || item.url })
      : el("span", { className: "title", textContent: item.title || t("未命名收藏") });
    const from = el("span", { className: "src", textContent: label(item.source) });
    from.dataset.src = item.source || "web";
    const meta = el("div", { className: "meta" },
      from,
      item.author ? el("span", { textContent: item.author }) : null,
      item.folder ? el("span", { textContent: folderName(item.folder) }) : null,
      item.savedAt ? el("time", { dateTime: day(item.savedAt), title: day(item.savedAt), textContent: savedAgo(item.savedAt, item.imported) }) : null,
      done ? el("span", { className: "badge done", textContent: t("已学完") })
        : muted ? el("span", { className: "badge", textContent: t("不再提醒") }) : null,
      titleOnly(item) ? el("span", { className: "thin", textContent: t("只有标题"), title: t("收的时候没读到正文。打开原页面再收一次可以补上。") }) : null);

    const toggle = el("button", { type: "button", className: "small", textContent: paused ? t("恢复提醒") : t("学完了") });
    toggle.dataset.act = "toggle";
    toggle.addEventListener("click", async () => {
      const refocus = placeOf(li, "toggle");
      toggle.disabled = true;
      await send({ type: "mark", itemId: item.id, status: paused ? "active" : "digested" });
      await load();
      refocus();
      if (!paused) celebrate(items.filter((i) => i.status === "digested").length);
      else notice("");
    });

    const peek = el("button", { type: "button", className: "quiet small", textContent: t("看收进了什么") });
    peek.setAttribute("aria-expanded", "false");
    let box = null;
    peek.addEventListener("click", async () => {
      if (box) {
        box.remove();
        box = null;
        peek.textContent = t("看收进了什么");
        peek.setAttribute("aria-expanded", "false");
        return;
      }
      peek.disabled = true;
      let { chunks = [], askable } = await send({ type: "passages", itemId: item.id });
      if (askable) {
        peek.textContent = t("正在取字幕…");
        await send({ type: "saidAsk", itemId: item.id });
        ({ chunks = [], askable } = await send({ type: "passages", itemId: item.id }));
        if (!askable) offerSaid();
      }
      box = el("div", { className: "passages" },
        ...chunks.filter((c) => c.kind !== "title").map((c) => el("p", {},
          c.kind === "transcript" && c.start ? el("span", { className: "ts", textContent: stamp(c.start) }) : null,
          c.kind === "comment" ? el("span", { className: "kind", textContent: t("评论") }) : null,
          c.kind === "description" ? el("span", { className: "kind", textContent: t("简介") }) : null,
          c.text)));
      if (/^BV/.test(item.sourceId || "") && !chunks.some((c) => c.kind === "transcript")) {
        box.append(el("p", { className: "muted", textContent: askable ? t("这次没取到字幕，过一会儿再点开试试。") : t("这个视频没有字幕。") }));
      } else if (!box.childElementCount) box.append(el("p", { textContent: t("收的时候没读到正文。打开原页面再收一次可以补上。") }));
      li.append(box);
      peek.disabled = false;
      peek.textContent = t("收起");
      peek.setAttribute("aria-expanded", "true");
    });

    // Deleting is the one irreversible action here: it asks inline, in place,
    // rather than through a browser dialog that blocks the whole page.
    const remove = el("button", { type: "button", className: "quiet small remove", textContent: t("删除") });
    remove.dataset.act = "remove";
    remove.addEventListener("click", () => {
      const confirm = el("button", { type: "button", className: "danger small", textContent: t("确认删除") });
      const cancel = el("button", { type: "button", className: "quiet small", textContent: t("取消") });
      remove.replaceWith(confirm, cancel);
      cancel.addEventListener("click", () => { confirm.remove(); cancel.replaceWith(remove); remove.focus(); });
      confirm.addEventListener("click", async () => {
        const refocus = placeOf(li, "remove");
        confirm.disabled = true;
        await send({ type: "remove", itemId: item.id });
        notice(t("已删除「{title}」", { title: (item.title || "").slice(0, 30) }));
        await load();
        refocus();
      });
      confirm.focus();
    });

    const matched = hit ? quoteOf(hit, $("filter").value.trim()) : null;
    const li = el("li", { className: `item${paused ? " done" : ""}` },
      title, meta, matched?.quote, el("div", { className: "actions" }, matched?.jump, toggle, peek, remove));
    return li;
  }

  $("filter").addEventListener("input", () => {
    shown = PAGE;
    render();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(searchText, 350);
  });
  $("source").addEventListener("change", () => { shown = PAGE; render(); });
  document.querySelectorAll("[data-status]").forEach((button) => {
    button.addEventListener("click", () => {
      status = button.dataset.status;
      document.querySelectorAll("[data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      shown = PAGE;
      render();
    });
  });
  $("more").addEventListener("click", () => { shown += PAGE; render(); });

  // The platform error text is English and means nothing to the user.
  const failText = (error, what) =>
    /exceeded maximum allowed size|Extension context invalidated|message port closed/i.test(error || "")
      ? t("{what}时数据太大或扩展刚被更新，请刷新这个页面后重试。", { what })
      : t(ours(error)) || t("{what}失败。", { what });

  const EXPORT_PAGE = 50;
  const IMPORT_BATCH = 25;

  $("export").addEventListener("click", async () => {
    $("export").disabled = true;
    try {
      // Page by page: one message carrying the whole library hits Chrome's 64 MiB cap.
      const list = await send({ type: "exportIds" });
      if (!list.ok) {
        notice(failText(list.error, t("导出")));
        return;
      }
      const parts = [];
      const total = list.ids.length;
      let count = 0;
      for (let at = 0; at < total; at += EXPORT_PAGE) {
        const page = await send({ type: "exportPage", ids: list.ids.slice(at, at + EXPORT_PAGE) });
        if (!page.ok) {
          notice(failText(page.error, t("导出")));
          return;
        }
        for (const row of page.rows) parts.push((count ? "," : "") + JSON.stringify(row)), count += 1;
        notice(t("正在导出 {n} / {total}…", { n: Math.min(at + EXPORT_PAGE, total), total }));
      }
      const head = JSON.stringify({ format: "chekhovsgun-library", version: 1, exportedAt: Date.now() / 1000 });
      const blob = new Blob([head.slice(0, -1), ',"items":[', ...parts, "]}"], { type: "application/json" });
      const link = el("a", { href: URL.createObjectURL(blob), download: `chekhovsgun-${day(Date.now() / 1000)}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
      notice(t("已导出 {n} 条收藏。在另一个浏览器的收藏库里点「导入备份」就能搬过去。", { n: count }));
    } finally {
      $("export").disabled = false;
    }
  });

  // The link names the other language, in that language.
  $("lang").addEventListener("click", (event) => {
    event.preventDefault();
    chrome.storage.sync.set({ language: language() === "en" ? "zh" : "en" }); // i18n.js reloads the page
  });

  $("import").addEventListener("click", () => $("file").click());
  $("file").addEventListener("change", async () => {
    const file = $("file").files[0];
    $("file").value = "";
    if (!file) return;
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      notice(t("这个文件不是有效的 JSON"));
      return;
    }
    if (!data || data.format !== "chekhovsgun-library" || !Array.isArray(data.items)) {
      notice(t("这不是 ChekhovsGun 导出的收藏库文件"));
      return;
    }
    // Same file as an interrupted import: skip what already went in.
    const fileKey = `${file.name}:${file.size}`;
    const resume = localStorage.getItem("importInterrupted") === fileKey;
    localStorage.setItem("importInterrupted", fileKey);
    $("import").disabled = true;
    const totals = { added: 0, updated: 0, failed: 0, skipped: 0 };
    try {
      const rows = data.items;
      for (let i = 0; i < rows.length; i += IMPORT_BATCH) {
        notice(t("正在导入 {n} / {total}…", { n: i, total: rows.length }));
        const result = await send({ type: "importBatch", rows: rows.slice(i, i + IMPORT_BATCH), resume });
        if (!result.ok) {
          notice(t("{why}已导入 {n} 条；再选一次同一个文件会从断点继续。", { why: failText(result.error, t("导入")), n: i }));
          return;
        }
        for (const key of Object.keys(totals)) totals[key] += result[key] || 0;
      }
      localStorage.removeItem("importInterrupted");
      const more = (totals.skipped ? t("，跳过 {n} 条已有的", { n: totals.skipped }) : "")
        + (totals.failed ? t("，{n} 条没能导入", { n: totals.failed }) : "");
      notice(t("导入完成：新增 {added} 条，更新 {updated} 条{more}。", { added: totals.added, updated: totals.updated, more }));
      await load();
    } finally {
      $("import").disabled = false;
    }
  });

  // A scan in another tab fills the library while this page sits behind it:
  // catch up when it comes back into view, and while the welcome is showing,
  // keep the count moving.
  let known = -1;
  let catching = false;
  async function catchUp() {
    if (catching || document.visibilityState !== "visible") return;
    catching = true;
    try {
      const state = await send({ type: "status" });
      const count = state.ok ? state.status?.items : undefined;
      if (count !== undefined && count !== known) {
        known = count;
        await load();
      }
    } finally {
      catching = false;
    }
  }
  document.addEventListener("visibilitychange", catchUp);
  setInterval(() => { if (welcoming) catchUp(); }, 3000);

  $("filter").value = asked;
  await load();
  known = items.length;
  if (asked) searchText();
})();
