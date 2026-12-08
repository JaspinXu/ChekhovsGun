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
  const notice = (text) => { $("notice").textContent = text; };

  async function load() {
    const result = await send({ type: "library" });
    if (!result.ok) {
      $("summary").textContent = result.error || "读不到收藏库";
      return;
    }
    items = (result.items || []).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    const digested = items.filter((i) => i.status === "digested").length;
    $("summary").textContent = items.length
      ? `${items.length} 条收藏，学完 ${digested} 条`
      : "还没有收藏";
    const welcome = new URLSearchParams(location.search).has("welcome");
    $("welcome").hidden = !(welcome || !items.length);
    $("toolbar").hidden = !items.length;
    $("export").disabled = !items.length;

    const sources = [...new Set(items.map((i) => i.source))].sort();
    const select = $("source");
    const current = select.value;
    select.replaceChildren(el("option", { value: "", textContent: "全部来源" }),
      ...sources.map((s) => el("option", { value: s, textContent: `${label(s)}（${items.filter((i) => i.source === s).length}）` })));
    select.value = sources.includes(current) ? current : "";
    render();
  }

  function visible() {
    const query = $("filter").value.trim().toLowerCase();
    const source = $("source").value;
    return items.filter((item) => {
      if (status === "active" && item.status === "digested") return false;
      if (status === "digested" && item.status !== "digested") return false;
      if (source && item.source !== source) return false;
      if (!query) return true;
      return [item.title, item.author, item.folder].some((v) => (v || "").toLowerCase().includes(query));
    });
  }

  function render() {
    const rows = visible();
    $("list").replaceChildren(...rows.slice(0, shown).map(row));
    $("more").hidden = rows.length <= shown;
    if (items.length && !rows.length) {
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

  function row(item) {
    const done = item.status === "digested";
    const href = safeUrl(item.url);
    const title = href
      ? el("a", { className: "title", href, target: "_blank", rel: "noopener noreferrer", textContent: item.title || item.url })
      : el("span", { className: "title", textContent: item.title || "未命名收藏" });
    const meta = el("div", { className: "meta" },
      el("span", { className: "src", textContent: label(item.source) }),
      item.author ? el("span", { textContent: item.author }) : null,
      item.folder ? el("span", { textContent: item.folder }) : null,
      item.savedAt ? el("span", { textContent: `${day(item.savedAt)} 收藏` }) : null,
      done ? el("span", { className: "badge done", textContent: "已学完" }) : null,
      item.hasTranscript ? null : el("span", thin(item)));

    const toggle = el("button", { type: "button", className: "small", textContent: done ? "恢复提醒" : "学完了" });
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      await send({ type: "mark", itemId: item.id, status: done ? "active" : "digested" });
      await load();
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

    const li = el("li", { className: `item${done ? " done" : ""}` },
      title, meta, el("div", { className: "actions" }, toggle, peek, remove));
    return li;
  }

  $("filter").addEventListener("input", () => { shown = PAGE; render(); });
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

  await load();
})();
