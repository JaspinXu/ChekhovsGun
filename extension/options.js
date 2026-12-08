/* Settings. Every control saves itself: there is no "保存" to forget.
 *
 * The site list is generated from the label table rather than hand-written in
 * the markup, so adding a site means one line here and one in the recipes. */
(async () => {
  "use strict";
  const $ = (id) => document.getElementById(id);

  const DEFAULT_SITES = {
    youtube: true, bilibili: true, zhihu: true, xiaohongshu: true, wechat: true,
    weibo: true, juejin: true, csdn: true, jianshu: true, reddit: true,
    x: true, stackoverflow: true, medium: true, douyin: true, tiktok: true,
  };
  const DEFAULTS = {
    enabled: true,
    serverUrl: "http://127.0.0.1:8700",
    useBackend: false,
    useModel: true,
    sites: DEFAULT_SITES,
    captureOnSave: true,
    cooldownMinutes: 45,
    maxItems: 3,
    autoCollapse: false,
  };
  const LABELS = {
    youtube: "YouTube", bilibili: "哔哩哔哩", douyin: "抖音", tiktok: "TikTok", zhihu: "知乎", xiaohongshu: "小红书",
    wechat: "微信公众号", weibo: "微博", juejin: "掘金", csdn: "CSDN",
    jianshu: "简书", reddit: "Reddit", x: "X / Twitter",
    stackoverflow: "Stack Overflow", medium: "Medium",
  };

  const LOOPBACK = { origins: ["http://127.0.0.1/*", "http://localhost/*"] };

  const send = (message) =>
    new Promise((resolve) => chrome.runtime.sendMessage(message, (r) => resolve(r || {})));

  const stored = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  const sites = { ...DEFAULT_SITES, ...(stored.sites || {}) };

  $("serverUrl").value = stored.serverUrl;
  $("enabled").checked = stored.enabled !== false;
  $("captureOnSave").checked = stored.captureOnSave !== false;
  $("autoCollapse").checked = stored.autoCollapse === true;
  $("cooldownMinutes").value = stored.cooldownMinutes;
  $("maxItems").value = stored.maxItems;
  $("useModel").checked = stored.useModel !== false;
  $("useBackend").checked = stored.useBackend === true;
  // Settings sync between devices, the loopback permission does not: on a
  // machine that never granted it, the tick would be silently dead. Only untick
  // here: writing it back would switch the backend off on other devices.
  let permissionLost = false;
  if ($("useBackend").checked) {
    const has = await chrome.permissions.contains(LOOPBACK).catch(() => false);
    if (!has) {
      permissionLost = true;
      $("useBackend").checked = false;
    }
  }

  for (const name of Object.keys(LABELS)) {
    const row = document.createElement("label");
    row.className = "check";
    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.site = name;
    input.checked = sites[name] !== false;
    row.append(input, LABELS[name]);
    $("sites").append(row);
  }

  let flash = null;
  async function save(values) {
    await chrome.storage.sync.set(values);
    $("saved").classList.add("show");
    clearTimeout(flash);
    flash = setTimeout(() => $("saved").classList.remove("show"), 1400);
  }

  /** A number field: an empty or invalid entry keeps the stored value. */
  function numberFrom(id, min, max, fallback) {
    const value = Number($(id).value);
    if ($(id).value.trim() === "" || !Number.isFinite(value)) return fallback;
    return Math.min(max, Math.max(min, Math.round(value)));
  }

  for (const id of ["enabled", "autoCollapse", "captureOnSave"]) {
    $(id).addEventListener("change", () => save({ [id]: $(id).checked }));
  }
  $("sites").addEventListener("change", () => {
    const chosen = {};
    document.querySelectorAll("[data-site]").forEach((input) => {
      chosen[input.dataset.site] = input.checked;
    });
    save({ sites: chosen });
  });
  $("cooldownMinutes").addEventListener("change", () => {
    const value = numberFrom("cooldownMinutes", 0, 1440, stored.cooldownMinutes);
    $("cooldownMinutes").value = stored.cooldownMinutes = value;
    save({ cooldownMinutes: value });
  });
  $("maxItems").addEventListener("change", () => {
    const value = numberFrom("maxItems", 1, 10, stored.maxItems);
    $("maxItems").value = stored.maxItems = value;
    save({ maxItems: value });
  });
  $("serverUrl").addEventListener("change", () => {
    const value = ($("serverUrl").value.trim() || DEFAULTS.serverUrl).replace(/\/+$/, "");
    if (!/^https?:\/\//.test(value)) {
      $("backendState").textContent = "地址要以 http:// 开头，比如 http://127.0.0.1:8700";
      return;
    }
    $("serverUrl").value = value;
    save({ serverUrl: value }).then(refreshState);
  });
  $("useModel").addEventListener("change", async () => {
    await save({ useModel: $("useModel").checked });
    $("modelState").textContent = $("useModel").checked ? "正在加载模型…" : "已关闭，改用关键词匹配。";
    // Loading takes a few seconds; look again once it has had the chance.
    setTimeout(refreshState, 4000);
  });

  /**
   * Reaching a local server needs a host permission the extension does not ask
   * for at install time: a standalone install should not request network
   * access it never uses. Chrome only grants it from a user gesture, which is
   * why this hangs off the checkbox itself.
   */
  $("useBackend").addEventListener("change", async () => {
    if ($("useBackend").checked) {
      const granted = await chrome.permissions.request(LOOPBACK).catch(() => false);
      if (!granted) {
        $("useBackend").checked = false;
        $("backendState").textContent = "没有授权访问本机地址，已保持关闭。";
        return;
      }
    }
    permissionLost = false;
    await save({ useBackend: $("useBackend").checked });
    refreshState();
  });

  $("unmute").addEventListener("click", async () => {
    $("unmute").disabled = true;
    await send({ type: "unmuteAll" });
    refreshState();
  });

  // While the local service is ticked but unreachable, look again every few
  // seconds, so starting it flips this page to 已连上 without a reload.
  let backendPoll = null;

  async function refreshState() {
    clearTimeout(backendPoll);
    const result = await send({ type: "status", probe: $("useBackend").checked });
    if (!result.ok) {
      $("modelState").textContent = "读不到本地索引状态。";
      return;
    }
    const status = result.status;

    if (status.model) {
      const pct = Math.round((status.vectorCoverage || 0) * 100);
      $("modelState").textContent =
        pct >= 100
          ? `已就绪：${status.model}。换了说法的内容也更容易对上。`
          : `已加载 ${status.model}，正在给已有收藏重建索引 ${pct}%，没建好的部分照样按关键词匹配。`;
    } else if (!status.modelInstalled) {
      $("modelState").textContent =
        "这是不带模型的轻量版，按关键词匹配，照常可用。想要语义匹配，把 Releases 里的 with-model.zip 解压覆盖到现在这个目录，再在扩展页点刷新。";
    } else if (status.modelLoading) {
      $("modelState").textContent = "模型加载中，几秒后就绪。";
      setTimeout(refreshState, 3000);
    } else if (!$("useModel").checked) {
      $("modelState").textContent = "已关闭，改用关键词匹配。";
    } else {
      $("modelState").textContent = `模型没能加载${status.modelError ? `（${status.modelError}）` : ""}，先按关键词匹配。`;
    }

    const muted = status.mutedPages || 0;
    const dismissed = status.dismissed || 0;
    const parts = [];
    if (muted) parts.push(`${muted} 个页面设了「不再提醒」`);
    if (dismissed) parts.push(`${dismissed} 条提醒标了「不相关」`);
    $("mutedState").textContent = parts.length ? `${parts.join("，")}。` : "";
    $("unmute").hidden = !parts.length;
    $("unmute").disabled = false;

    const waiting = $("useBackend").checked && !status.backend;
    $("backendHelp").hidden = !waiting;
    if ($("useBackend").checked) {
      $("backendState").textContent = status.backend
        ? "已连上本机服务。"
        : "还没连上本机服务，扩展本身照常可用。";
    } else {
      $("backendState").textContent = permissionLost
        ? "这台电脑还没授权访问本机地址，已先关掉。要用就重新勾选，并在弹出的提示里允许。"
        : "默认地址 http://127.0.0.1:8700。";
    }
    if (waiting && !document.hidden) backendPoll = setTimeout(refreshState, 3000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && $("useBackend").checked) refreshState();
  });

  refreshState();
})();
