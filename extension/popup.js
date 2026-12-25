/* The toolbar popup.
 *
 * Two jobs: save whatever page you are looking at, and make the library's state
 * legible — especially the one state that is otherwise indistinguishable from a
 * broken install, which is "your library is still too small for the reminder to
 * be trustworthy, so it is deliberately staying quiet".
 *
 * Everything here reads the in-browser library. There is no server to connect
 * to, so there is no "connecting…" state and no failure mode where the popup
 * has nothing to say.
 *
 * Saving works on sites with no content script too: `activeTab` lets us inject
 * the reader for the duration of this click and nothing more, so the extension
 * never holds standing permission to read every page you visit.
 */
(async () => {
  "use strict";
  const { t, ours, ready, language } = self.ChekhovsGunI18n;
  await ready;
  const $ = (id) => document.getElementById(id);

  const send = (message) =>
    new Promise((resolve) => chrome.runtime.sendMessage(message, (r) => {
      const error = chrome.runtime.lastError;
      resolve(error ? { ok: false, error: error.message } : r || { ok: false });
    }));

  const tabMessage = (tabId, message) =>
    new Promise((resolve) => {
      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(response || null);
      });
    });

  // What the gull says, and how it looks saying it.
  const note = (text, mood = "calm", bad = false) => {
    $("note").classList.toggle("bad", bad);
    $("note").textContent = text;
    $("gull").innerHTML = self.ChekhovsGunGull(mood);
  };
  const hop = () => {
    $("gull").classList.remove("hop");
    void $("gull").offsetWidth; // restart the animation
    $("gull").classList.add("hop");
  };
  $("gull").innerHTML = self.ChekhovsGunGull("calm");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const settings = await send({ type: "settings" });
  $("enabled").checked = settings.enabled !== false;
  $("captureOnSave").checked = settings.captureOnSave !== false;
  // Only meaningful when the optional Python backend is switched on.
  $("dashboard").hidden = !settings.useBackend;
  $("dashboard").href = settings.serverUrl || "http://127.0.0.1:8700";

  $("enabled").addEventListener("change", async () => {
    settings.enabled = $("enabled").checked;
    await chrome.storage.sync.set({ enabled: settings.enabled });
    refresh();
  });
  $("captureOnSave").addEventListener("change", () =>
    chrome.storage.sync.set({ captureOnSave: $("captureOnSave").checked }));
  // The link names the other language, in that language.
  $("lang").addEventListener("click", (event) => {
    event.preventDefault();
    chrome.storage.sync.set({ language: language() === "en" ? "zh" : "en" }); // i18n.js reloads the page
  });
  $("options").addEventListener("click", (event) => {
    event.preventDefault();
    chrome.runtime.openOptionsPage();
  });

  // ------------------------------------------------------------- saving
  /** Read the page, whether or not a content script is already running there. */
  async function readActivePage() {
    if (!tab?.id || !/^https?:\/\//.test(tab.url || "")) return null;
    const viaContentScript = await tabMessage(tab.id, { type: "peek" });
    if (viaContentScript?.page) return viaContentScript;

    // No recipe for this site — inject the reader just for this click.
    try {
      const [injected] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["recipes.js"],
      });
      if (injected === undefined) return null;
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => self.ChekhovsGunRecipes.readPage(),
      });
      return result?.result ? { page: result.result, canScan: false } : null;
    } catch (error) {
      return null;
    }
  }

  const peek = await readActivePage();
  const IDLE_LABEL = t("收进 ChekhovsGun");
  if (!peek?.page?.url) {
    $("capture").disabled = true;
    $("capture").textContent = t("这个页面收不进来");
    $("known").className = "hint";
    $("known").textContent = t("打开一篇文章、一个视频或一条帖子再点");
    $("known").hidden = false;
  } else if (peek.isDetail === false) {
    // A feed holds many items; saving "the page" would store the feed itself.
    $("capture").disabled = true;
    $("capture").textContent = t("先点开其中一条再收");
  } else {
    const known = await send({ type: "has", url: peek.page.url });
    if (known.ok && known.saved) {
      $("capture").textContent = t("再收一次，更新内容");
      $("known").hidden = false;
      $("known").textContent = t("这一页已经收过了");
    }
  }
  if (peek?.canScan) {
    $("scan").hidden = false;
    $("scan").addEventListener("click", async () => {
      await tabMessage(tab.id, { type: "scanNow" });
      window.close();
    });
  }

  $("capture").addEventListener("click", async () => {
    const button = $("capture");
    button.disabled = true;
    button.textContent = t("正在收…");
    const current = peek || (await readActivePage());
    if (!current?.page?.url) {
      button.textContent = IDLE_LABEL;
      button.disabled = false;
      note(t("读不到这个页面的内容，浏览器自带的页面收不了。"), "calm", true);
      return;
    }
    const saved = await send({ type: "capture", payload: { ...current.page, origin: "toolbar" } });
    if (saved.ok === false) {
      button.textContent = IDLE_LABEL;
      button.disabled = false;
      note(t(ours(saved.error) || "没能收进来，再试一次。"), "calm", true);
      return;
    }
    button.textContent = saved.state === "updated" ? t("已更新 ✓") : t("已收进 ChekhovsGun ✓");
    const page = current.page;
    if (page.media_kind !== "video" && !String(page.text || "").trim() && !String(page.excerpt || "").trim()) {
      // A PDF or an image in the browser's viewer: say so instead of a plain ✓.
      $("known").className = "note warm";
      $("known").textContent = t("只收了标题：这个页面读不到正文（比如 PDF），之后按标题能搜到它");
      $("known").hidden = false;
    } else {
      $("known").hidden = true;
    }
    await refresh();
    const left = (saved.minLibraryItems || 0) - (saved.itemCount || 0);
    note(left > 0 ? t("收好了！再来\u00a0{n}\u00a0条，我就开始提醒你。", { n: left }) : t("收好了！刷到相关的，我就叼回来。"), "happy");
    hop();
  });

  // ------------------------------------------------------------- state
  const listening = t("我盯着呢，刷到相关的就叼给你。");
  let searchVersion = 0;
  $("search-query").addEventListener("input", () => {
    searchVersion += 1;
    $("search-results").replaceChildren();
    $("search-state").textContent = "";
  });
  const siteLabel = (source) =>
    t(self.ChekhovsGunRecipes?.RECIPES.find((recipe) => recipe.name === source)?.label || "网页");

  $("search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = $("search-query").value.trim();
    if (!query) return;
    const version = ++searchVersion;
    $("search-state").textContent = t("正在搜…");
    $("search-results").replaceChildren();
    const result = await send({ type: "search", query, limit: 5 });
    if (version !== searchVersion) return;
    if (!result.ok) {
      $("search-state").textContent = t(ours(result.error) || "没搜成，再试一次");
      return;
    }
    const hits = result.hits || [];
    $("search-state").textContent = !hits.length ? t("没找到相关的收藏，换个更具体的词试试")
      : result.loose ? t("没有完全对得上的，这 {n} 条可能相关", { n: hits.length }) : t("找到 {n} 条", { n: hits.length });
    for (const hit of hits) {
      const article = document.createElement("article");
      article.className = "result";
      const link = document.createElement("a");
      const url = hit.deep_link || hit.item.url;
      if (!/^https?:\/\//i.test(url)) continue;
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = hit.item.title || t("未命名收藏");
      article.append(link);
      const quote = (hit.chunks || []).find((chunk) => chunk.kind !== "title");
      // The search covers every platform, so each result says which one it came from.
      const site = document.createElement("span");
      site.className = "src";
      site.dataset.src = hit.item.source || "web";
      site.textContent = siteLabel(hit.item.source);
      const excerpt = document.createElement("p");
      excerpt.append(site, quote ? quote.text.slice(0, 160) : "");
      article.append(excerpt);
      $("search-results").append(article);
    }
  });

  async function refresh() {
    const result = await send({ type: "status" });
    if (!result.ok) {
      note(t(ours(result.error) || "收藏库打不开了，试试重新加载扩展。"), "calm", true);
      return;
    }
    const stats = result.status;
    $("progress").hidden = false;
    if (!stats.ready) {
      // Without this the extension looks broken: it is working exactly as
      // designed, and saying nothing at all. Until the threshold the bar is
      // the way there, and the fastest way there is one click away.
      const min = stats.minLibraryItems || 15;
      const left = Math.max(0, min - stats.items);
      $("progress").classList.add("goal");
      $("bar").style.width = `${Math.round((stats.items / min) * 100)}%`;
      $("count").textContent = stats.items ? t("已收 {n} 条", { n: stats.items }) : t("还没有收藏");
      $("rate").textContent = t("满 {n} 条开始提醒", { n: min });
      if (stats.items) note(t("再收\u00a0{n}\u00a0条，我就开始提醒你。", { n: left }), "calm");
      else note(t("我是小契。你只管收藏，该看的时候我叼回来。"), "hello");
      $("tech").textContent = stats.items
        ? t("收藏太少时判断不准，先不打扰你。搜索现在就能用。")
        : t("照常点网站自己的「收藏」就会收进来。");
      $("start").hidden = false;
      $("start").classList.toggle("primary", $("capture").disabled); // nothing to save here: importing is the next step
      return;
    }
    $("progress").classList.remove("goal");
    $("start").hidden = true;
    const digested = stats.digested || 0;
    const rate = Math.round((digested / stats.items) * 100);
    $("count").textContent = t("{n} 条收藏，已学完 {done} 条", { n: stats.items, done: digested });
    const barely = digested > 0 && !rate; // something learned must not read as nothing
    $("rate").textContent = t("学完率 {n}%", { n: barely ? "<1" : rate });
    $("bar").style.width = `${barely ? 1 : rate}%`;
    $("horizon").style.setProperty("--rise", String(rate / 100)); // the sun climbs as you learn

    // The encoder is the one piece that can be "working, but not at full
    // strength", and that is worth saying out loud rather than leaving the user
    // to wonder why results feel shallow.
    if (settings.enabled === false) note(t("提醒关着，我先睡会儿。"), "asleep");
    else note(listening, "carry");
    const parts = [];
    if (stats.model) {
      const pct = Math.round((stats.vectorCoverage || 0) * 100);
      parts.push(pct >= 100 ? t("语义模型已就绪") : t("语义模型建索引中 {n}%", { n: pct }));
    } else if (stats.modelInstalled && stats.modelLoading) {
      parts.push(t("语义模型加载中"));
    } else if (stats.modelInstalled && settings.useModel !== false) {
      parts.push(t("语义模型没能加载，先用关键词匹配"));
    } else if (stats.modelInstalled) {
      parts.push(t("语义模型已关闭"));
    } else {
      parts.push(t("轻量版：按关键词匹配"));
    }
    if (stats.backend) parts.push(t("已连上本地服务"));
    $("tech").textContent = parts.join(t("，"));
  }

  /** Nothing else to say: turn up an old save, the one the library page shows too. */
  async function turnUp(past = "") {
    const { item, years, another: more } = await send({ type: "revisit", past });
    if (!/^https?:\/\//i.test(item?.url || "") || $("note").textContent !== listening) return;
    note(years ? t("{n} 年前的今天，你收了：", { n: years }) : t("翻到一条旧的："), "carry");
    const link = Object.assign(document.createElement("a"), {
      href: item.url, target: "_blank", rel: "noopener noreferrer", textContent: item.title || t("未命名收藏"),
    });
    const another = Object.assign(document.createElement("button"), { type: "button", textContent: t("换一条") });
    another.addEventListener("click", async () => {
      note(listening, "carry");
      await turnUp(item.id);
      $("note").querySelector("button")?.focus();
    });
    $("note").append(link);
    if (more) $("note").append(another);
  }

  await refresh();
  turnUp();
})();
