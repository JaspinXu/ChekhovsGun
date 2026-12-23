/* The library: everything you have saved, in one place you can tidy.
 *
 * The card and the popup only ever show a slice. This page is where a wrong
 * auto-capture gets deleted, a finished item gets marked, and the whole
 * library moves between browsers as one JSON file. It is also the first-run
 * page, because "nothing pops up yet" needs explaining before it happens. */
(async () => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const PAGE = 100;

  const SOURCE_LABEL = {
    youtube: "YouTube", bilibili: "B站", douyin: "抖音", tiktok: "TikTok", zhihu: "知乎", xiaohongshu: "小红书",
    wechat: "公众号", weibo: "微博", juejin: "掘金", csdn: "CSDN",
    jianshu: "简书", reddit: "Reddit", x: "X", stackoverflow: "Stack Overflow",
    medium: "Medium", github: "GitHub", douban: "豆瓣", web: "网页",
  };
  const label = (source) => SOURCE_LABEL[source] || source || "网页";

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
  /** "3 个月前收藏", in the card's own words (content.js); the exact day is in the tooltip. */
  const savedAgo = (seconds) => {
    const days = (Date.now() / 1000 - seconds) / 86400;
    if (days < 1) return "今天收藏";
    if (days < 2) return "昨天收藏";
    if (days < 30) return `${Math.floor(days)} 天前收藏`;
    if (days < 365) return `${Math.floor(days / 30)} 个月前收藏`;
    return `${Math.floor(days / 365)} 年前收藏`;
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
  let shown = PAGE;
  let minItems = 15;
  const notice = (text) => { $("notice").textContent = text; };

  // ------------------------------------------------------------ first run
  // The sites whose favourites can be scanned, in the order most users have
  // them; each button opens your own favourites there and the scan starts
  // by itself (content.js, followImport).
  const IMPORT_ORDER = ["bilibili", "xiaohongshu", "douyin", "zhihu", "youtube", "github", "x", "tiktok"];
  // A plain letter on the site's own colour (ui.css): enough to find yours at a glance, and no logo to ship.
  const LETTER = { bilibili: "B", xiaohongshu: "书", douyin: "抖", zhihu: "知", youtube: "▶", github: "G", x: "X", tiktok: "T" };
  const gull = self.ChekhovsGunGull;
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
        const logo = el("span", { className: "logo", textContent: LETTER[recipe.name] || recipe.label.slice(0, 1), ariaHidden: "true" });
        logo.dataset.src = recipe.name;
        const button = el("button", { type: "button", className: have ? "has" : "" }, logo, recipe.label,
          el("small", { textContent: have ? `✓ 已收 ${have} 条` : "导入收藏" }));
        button.dataset.recipe = recipe.name;
        button.addEventListener("click", async () => {
          button.disabled = true;
          const result = await send({ type: "importStart", recipe: recipe.name, url: recipe.favorites.start });
          button.disabled = false;
          if (!result.ok) notice(result.error || "没能打开那个页面");
        });
        return button;
      }));
    if (focused) $("imports").querySelector(`[data-recipe="${focused}"]`)?.focus();
  }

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
      ? "可以了！以后刷到相关的，我就叼着它出现在右下角。"
      : items.length ? `收好\u00a0${items.length}\u00a0条了！再来\u00a0${minItems - items.length}\u00a0条，我就开始提醒你。`
        : "我是小契。你只管收藏，该看的时候我叼回来给你。";
    $("goal-bar-wrap").setAttribute("aria-valuemax", String(minItems));
    $("goal-bar-wrap").setAttribute("aria-valuenow", String(Math.min(items.length, minItems)));
    $("goal-text").textContent = ready
      ? `已收 ${items.length} 条，提醒已经开始了`
      : items.length ? `已收 ${items.length} 条` : "还没有收藏";
    $("goal-hint").textContent = ready ? "" : `满 ${minItems} 条开始提醒`;
    $("welcome-done").hidden = !ready;
  }

  $("welcome-done").addEventListener("click", () => {
    history.replaceState(null, "", location.pathname);
    $("welcome").hidden = true;
    $("gull").hidden = false;
    $("filter").focus();
  });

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
    notice(`又学完一条，一共 ${total} 条了！`);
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
      $("summary").textContent = result.error || "读不到收藏库";
      return;
    }
    if (state.ok && state.status?.minLibraryItems) minItems = state.status.minLibraryItems;
    items = (result.items || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const digested = items.filter((i) => i.status === "digested").length;
    $("summary").textContent = items.length
      ? `${items.length} 条收藏，学完 ${digested} 条`
      : "还没有收藏";
    $("n-all").textContent = String(items.length);
    $("n-active").textContent = String(items.length - digested);
    $("n-digested").textContent = String(digested);
    // The more you have learned, the higher the sun; the line above says it in words.
    $("horizon").style.setProperty("--rise", String(items.length ? digested / items.length : 0));
    // The welcome stays until reminders start; afterwards only on request.
    const welcome = new URLSearchParams(location.search).has("welcome");
    $("welcome").hidden = !(welcome || items.length < minItems);
    $("gull").hidden = !$("welcome").hidden; // one gull at a time
    $("later").hidden = !welcome && items.length > 0; // read once, on the way in
    if (!$("welcome").hidden) {
      renderGoal();
      renderImports((settings && settings.sites) || {});
    }
    $("toolbar").hidden = !items.length;
    $("export").hidden = !items.length;

    const sources = [...new Set(items.map((i) => i.source))].sort();
    const select = $("source");
    const current = select.value;
    select.replaceChildren(el("option", { value: "", textContent: "全部来源" }),
      ...sources.map((s) => el("option", { value: s, textContent: `${label(s)}（${items.filter((i) => i.source === s).length}）` })));
    select.value = sources.includes(current) ? current : "";
    render();
  }

  /** The status and source filters, without the typed words. */
  function passes(item) {
    const source = $("source").value;
    if (status === "active" && item.status === "digested") return false;
    if (status === "digested" && item.status !== "digested") return false;
    return !source || item.source === source;
  }

  function visible() {
    const query = $("filter").value.trim().toLowerCase();
    return items.filter((item) => passes(item) &&
      (!query || [item.title, item.author, item.folder].some((v) => (v || "").toLowerCase().includes(query))));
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
      ? found.loose && inText ? `没有完全对得上的，${inText} 条可能相关`
        : `标题里 ${titled.size} 条${inText ? `，正文里还有 ${inText} 条` : ""}`
      : "没有符合的收藏";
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
      : chunk.start ? el("a", { className: "button primary small", href: link, target: "_blank", rel: "noopener noreferrer", textContent: `跳到 ${stamp(chunk.start)}` })
        : hit.item?.media_kind === "post" && chunk.kind !== "comment"
          ? el("a", { className: "button primary small", href: link, target: "_blank", rel: "noopener noreferrer", textContent: "读那一段" })
          : null;
    return { quote, jump };
  }

  function render() {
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
        el("h2", { textContent: found.loose ? `可能和「${query}」相关的`
          : rows.length ? `正文里讲到「${query}」的` : `标题里没有「${query}」，正文里讲到的` })),
        ...more.map((item) => row(item, hits.get(item.id))));
    }
    $("list").replaceChildren(...nodes);
    $("more").hidden = rows.length <= shown;
    if (items.length && !rows.length && !more.length && searchPending()) {
      $("list").replaceChildren(el("li", { className: "item empty" }, el("p", { textContent: "正在搜正文…" })));
      return;
    }
    if (items.length && !rows.length && !more.length) {
      const clear = el("button", { type: "button", textContent: "清除筛选" });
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
        el("h2", { textContent: "没有符合的收藏" }), clear));
    }
  }

  // A video page shows no subtitles to read, so a video saved in the browser
  // has its title and description only; saving it again changes nothing.
  function thin(item) {
    return item.mediaKind === "video"
      ? { className: "thin", textContent: "没有字幕", title: "视频字幕要靠可选的本地服务同步，扩展自己读不到。" }
      : { className: "thin", textContent: "只有标题", title: "收的时候没读到正文。打开原页面再收一次可以补上。" };
  }

  function row(item, hit = null) {
    const done = item.status === "digested";
    const href = safeUrl(item.url);
    const title = href
      ? el("a", { className: "title", href, target: "_blank", rel: "noopener noreferrer", textContent: item.title || item.url })
      : el("span", { className: "title", textContent: item.title || "未命名收藏" });
    const from = el("span", { className: "src", textContent: label(item.source) });
    from.dataset.src = item.source || "web";
    const meta = el("div", { className: "meta" },
      from,
      item.author ? el("span", { textContent: item.author }) : null,
      item.folder ? el("span", { textContent: item.folder }) : null,
      item.savedAt ? el("time", { dateTime: day(item.savedAt), title: day(item.savedAt), textContent: savedAgo(item.savedAt) }) : null,
      done ? el("span", { className: "badge done", textContent: "已学完" }) : null,
      item.hasTranscript ? null : el("span", thin(item)));

    const toggle = el("button", { type: "button", className: "small", textContent: done ? "恢复提醒" : "学完了" });
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      await send({ type: "mark", itemId: item.id, status: done ? "active" : "digested" });
      await load();
      if (!done) celebrate(items.filter((i) => i.status === "digested").length);
      else notice("");
    });

    const peek = el("button", { type: "button", className: "quiet small", textContent: "看收进了什么" });
    peek.setAttribute("aria-expanded", "false");
    let box = null;
    peek.addEventListener("click", async () => {
      if (box) {
        box.remove();
        box = null;
        peek.textContent = "看收进了什么";
        peek.setAttribute("aria-expanded", "false");
        return;
      }
      peek.disabled = true;
      const { chunks = [] } = await send({ type: "passages", itemId: item.id });
      box = el("div", { className: "passages" },
        ...chunks.filter((c) => c.kind !== "title").map((c) => el("p", {},
          c.kind === "transcript" && c.start ? el("span", { className: "ts", textContent: stamp(c.start) }) : null,
          c.kind === "comment" ? el("span", { className: "kind", textContent: "评论" }) : null,
          c.kind === "description" ? el("span", { className: "kind", textContent: "简介" }) : null,
          c.text)));
      if (!box.childElementCount) box.append(el("p", { textContent: thin(item).title }));
      li.append(box);
      peek.disabled = false;
      peek.textContent = "收起";
      peek.setAttribute("aria-expanded", "true");
    });

    // Deleting is the one irreversible action here: it asks inline, in place,
    // rather than through a browser dialog that blocks the whole page.
    const remove = el("button", { type: "button", className: "quiet small remove", textContent: "删除" });
    remove.addEventListener("click", () => {
      const confirm = el("button", { type: "button", className: "danger small", textContent: "确认删除" });
      const cancel = el("button", { type: "button", className: "quiet small", textContent: "取消" });
      remove.replaceWith(confirm, cancel);
      cancel.addEventListener("click", () => { confirm.remove(); cancel.replaceWith(remove); remove.focus(); });
      confirm.addEventListener("click", async () => {
        confirm.disabled = true;
        await send({ type: "remove", itemId: item.id });
        notice(`已删除「${(item.title || "").slice(0, 30)}」`);
        await load();
      });
      confirm.focus();
    });

    const matched = hit ? quoteOf(hit, $("filter").value.trim()) : null;
    const li = el("li", { className: `item${done ? " done" : ""}` },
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
      ? `${what}时数据太大或扩展刚被更新，请刷新这个页面后重试。`
      : error || `${what}失败`;

  const EXPORT_PAGE = 50;
  const IMPORT_BATCH = 25;

  $("export").addEventListener("click", async () => {
    $("export").disabled = true;
    try {
      // Page by page: one message carrying the whole library hits Chrome's 64 MiB cap.
      const parts = [];
      let offset = 0;
      let total = 0;
      let count = 0;
      do {
        const page = await send({ type: "exportPage", offset, limit: EXPORT_PAGE });
        if (!page.ok) {
          notice(failText(page.error, "导出"));
          return;
        }
        total = page.total;
        for (const row of page.rows) parts.push((count ? "," : "") + JSON.stringify(row)), count += 1;
        offset += EXPORT_PAGE;
        notice(`正在导出 ${Math.min(count, total)} / ${total}…`);
      } while (offset < total);
      const head = JSON.stringify({ format: "chekhovsgun-library", version: 1, exportedAt: Date.now() / 1000 });
      const blob = new Blob([head.slice(0, -1), ',"items":[', ...parts, "]}"], { type: "application/json" });
      const link = el("a", { href: URL.createObjectURL(blob), download: `chekhovsgun-${day(Date.now() / 1000)}.json` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      notice(`已导出 ${count} 条收藏。在另一个浏览器的收藏库里点「导入」就能搬过去。`);
    } finally {
      $("export").disabled = false;
    }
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
      notice("这个文件不是有效的 JSON");
      return;
    }
    if (!data || data.format !== "chekhovsgun-library" || !Array.isArray(data.items)) {
      notice("这不是 ChekhovsGun 导出的收藏库文件");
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
        notice(`正在导入 ${i} / ${rows.length}…`);
        const result = await send({ type: "importBatch", rows: rows.slice(i, i + IMPORT_BATCH), resume });
        if (!result.ok) {
          notice(`${failText(result.error, "导入")}已导入 ${i} 条；再选一次同一个文件会从断点继续。`);
          return;
        }
        for (const key of Object.keys(totals)) totals[key] += result[key] || 0;
      }
      localStorage.removeItem("importInterrupted");
      const skipped = totals.skipped ? `，${totals.skipped} 条已存在已跳过` : "";
      notice(`导入完成：新增 ${totals.added} 条，更新 ${totals.updated} 条${skipped}${totals.failed ? `，${totals.failed} 条没能导入` : ""}。`);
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
  setInterval(() => { if (!$("welcome").hidden) catchUp(); }, 3000);

  await load();
  known = items.length;
})();
