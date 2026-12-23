/* Settings. Every control saves itself: there is no "保存" to forget.
 *
 * The site list is generated from the label table rather than hand-written in
 * the markup, so adding a site means one line here and one in the recipes. */
(async () => {
  "use strict";
  const { t, ready } = globalThis.ChekhovsGunI18n;
  await ready;
  const $ = (id) => document.getElementById(id);
  if (globalThis.ChekhovsGunGull) $("gull").innerHTML = globalThis.ChekhovsGunGull("calm");

  const DEFAULT_SITES = {
    youtube: true, bilibili: true, zhihu: true, xiaohongshu: true, wechat: true,
    weibo: true, juejin: true, csdn: true, jianshu: true, reddit: true,
    x: true, stackoverflow: true, medium: true, douyin: true, tiktok: true, github: true,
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
    language: "auto",
  };
  const LABELS = {
    youtube: "YouTube", bilibili: "哔哩哔哩", douyin: "抖音", tiktok: "TikTok", zhihu: "知乎", xiaohongshu: "小红书",
    wechat: "微信公众号", weibo: "微博", juejin: "掘金", csdn: "CSDN",
    jianshu: "简书", reddit: "Reddit", x: "X / Twitter",
    stackoverflow: "Stack Overflow", medium: "Medium", github: "GitHub",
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
  $("language").value = stored.language;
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
    row.append(input, t(LABELS[name]));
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
  $("language").addEventListener("change", () => save({ language: $("language").value })); // i18n.js reloads the page
  $("maxItems").addEventListener("change", () => {
    const value = numberFrom("maxItems", 1, 10, stored.maxItems);
    $("maxItems").value = stored.maxItems = value;
    save({ maxItems: value });
  });
  $("serverUrl").addEventListener("change", () => {
    const value = ($("serverUrl").value.trim() || DEFAULTS.serverUrl).replace(/\/+$/, "");
    if (!/^https?:\/\//.test(value)) {
      $("backendState").textContent = t("地址要以 http:// 开头，比如 http://127.0.0.1:8700");
      return;
    }
    $("serverUrl").value = value;
    save({ serverUrl: value }).then(refreshState);
  });
  $("useModel").addEventListener("change", async () => {
    await save({ useModel: $("useModel").checked });
    $("modelState").textContent = $("useModel").checked ? t("正在加载模型…") : t("已关闭，改用关键词匹配。");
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
        $("backendState").textContent = t("没有授权访问本机地址，已保持关闭。");
        return;
      }
    }
    permissionLost = false;
    await save({ useBackend: $("useBackend").checked });
    refreshState();
  });

  // ---- AI explanation. Lives in `local` storage only: a key must never roam
  // via sync. (`enabled` was 0.4's separate review, now part of the explanation.)
  const LLM_DEFAULTS = { explain: false, provider: "openai", baseUrl: "", model: "", apiKey: "" };
  const MODEL_HINT = { openai: "例如 gpt-4o-mini、deepseek-chat", anthropic: "claude-haiku-5-5" };
  const localArea = chrome.storage.local;
  const llm = {
    ...LLM_DEFAULTS,
    ...((localArea ? await localArea.get(["llmReview"]) : {}).llmReview || {}),
  };
  // The same host as providerOrigin() in engine/llm.js; this page is a
  // classic script and cannot import it.
  const llmOrigin = () => {
    try {
      return `${new URL(llm.provider === "anthropic" ? "https://api.anthropic.com" : llm.baseUrl).origin}/*`;
    } catch {
      return "";
    }
  };
  // The provider's host is held only while the explanation is on.
  const isOn = () => Boolean(llm.explain);
  const complete = () => Boolean(llm.apiKey && (llm.provider === "anthropic" || (llm.baseUrl && llm.model)));
  // One click fills the provider, the address and the model with the setup
  // the numbers in eval/README.md were measured on; the fields stay editable.
  const PRESETS = {
    deepseek: { provider: "openai", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
    claude: { provider: "anthropic", baseUrl: "", model: "" },
    custom: { provider: "openai", baseUrl: "", model: "" },
  };
  const KEY_PAGES = [
    { test: () => llm.provider === "anthropic", name: "Claude 开发者平台", url: "https://platform.claude.com/settings/keys" },
    { test: () => /(^|\.)deepseek\.com$/.test(hostOf(llm.baseUrl)), name: "DeepSeek 开放平台", url: "https://platform.deepseek.com/api_keys" },
  ];
  function hostOf(value) {
    try {
      return new URL(value).hostname;
    } catch {
      return "";
    }
  }
  let pickedCustom = false;
  const presetOf = () =>
    llm.provider === "anthropic" ? "claude"
      : /(^|\.)deepseek\.com$/.test(hostOf(llm.baseUrl)) ? "deepseek"
        : pickedCustom || llm.baseUrl || llm.model ? "custom" : "";

  function paintLlm() {
    const preset = presetOf();
    document.querySelectorAll("[data-preset]").forEach((button) =>
      button.setAttribute("aria-pressed", String(button.dataset.preset === preset)));
    const page = KEY_PAGES.find((entry) => entry.test());
    $("keyHelp").hidden = !page;
    if (page) {
      $("keyHelp").replaceChildren(t("还没有密钥？到"),
        Object.assign(document.createElement("a"), { href: page.url, target: "_blank", rel: "noopener", textContent: t(page.name) }),
        t("创建一个，粘贴到下面的「密钥」里，再点「测试一下」。"));
    }
    $("llmExplain").checked = isOn();
    $("llmProvider").value = llm.provider;
    $("llmBaseUrl").value = llm.baseUrl;
    $("llmModel").value = llm.model;
    $("llmModel").placeholder = t(MODEL_HINT[llm.provider] || "");
    $("llmKey").value = llm.apiKey;
    $("llmBaseRow").hidden = llm.provider === "anthropic";
  }
  paintLlm();
  // Folded away until it is wanted: ticking the box, or a setup already begun, opens it.
  $("llmSetup").open = isOn() || Boolean(presetOf());

  async function saveLlm() {
    await localArea.set({ llmReview: { ...llm } });
    $("saved").classList.add("show");
    clearTimeout(flash);
    flash = setTimeout(() => $("saved").classList.remove("show"), 1400);
  }

  /** Ask for the provider's host. Must be called from inside a click/change handler. */
  async function allowProvider() {
    const origin = llmOrigin();
    if (!origin) {
      $("llmState").textContent = t("接口地址要以 https:// 开头。");
      return false;
    }
    const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    if (!granted) $("llmState").textContent = t("没有授权访问这个服务商，AI 讲解没有开启。");
    return granted;
  }

  /**
   * A host is only held while the AI explanation uses it. Loopback is left alone: the
   * local backend shares that permission. A required site host cannot be
   * dropped and stays.
   */
  const dropOrigin = (origin) =>
    origin.startsWith("https://")
      ? chrome.permissions.remove({ origins: [origin] }).catch(() => false)
      : false;

  /** The address changed: hold the new host (if still on), let go of the one before. */
  async function moveProvider(before) {
    if (isOn() && !(await allowProvider())) llm.explain = false;
    if (before !== (isOn() ? llmOrigin() : "")) await dropOrigin(before);
  }

  function readLlmFields() {
    llm.provider = $("llmProvider").value;
    llm.baseUrl = $("llmBaseUrl").value.trim().replace(/\/+$/, "");
    llm.model = $("llmModel").value.trim();
    llm.apiKey = $("llmKey").value.trim();
  }

  // Asking for the host must come first: it needs the click.
  $("llmExplain").addEventListener("change", async () => {
    readLlmFields();
    if ($("llmExplain").checked) {
      if (!complete()) {
        $("llmExplain").checked = false;
        $("llmSetup").open = true;
        $("llmState").textContent = !presetOf() ? t("先选一家服务商，填好密钥，再勾上。")
          : llm.provider === "anthropic" || (llm.baseUrl && llm.model) ? t("先填好密钥，再勾上。") : t("先填好接口地址、模型和密钥，再勾上。");
        if (presetOf()) $("llmKey").focus();
        return;
      }
      if (!(await allowProvider())) {
        $("llmExplain").checked = false;
        return;
      }
      llm.explain = true;
      $("llmState").textContent = t("已开启：卡片弹出时会讲一遍。");
    } else {
      llm.explain = false;
      await dropOrigin(llmOrigin());
      $("llmState").textContent = t("已关闭，不会再联网。");
    }
    await saveLlm();
  });
  $("llmProvider").addEventListener("change", async () => {
    const before = llmOrigin();
    readLlmFields();
    $("llmModel").placeholder = t(MODEL_HINT[llm.provider] || "");
    $("llmBaseRow").hidden = llm.provider === "anthropic";
    // A different provider means a different host: ask again if it is on.
    await moveProvider(before);
    paintLlm();
    await saveLlm();
  });
  for (const id of ["llmBaseUrl", "llmModel", "llmKey"]) {
    $(id).addEventListener("change", async () => {
      const before = llmOrigin();
      readLlmFields();
      if (id === "llmBaseUrl") await moveProvider(before);
      paintLlm();
      await saveLlm();
    });
  }
  // What each preset was set to before switching away, key included, for this
  // visit: a key belongs to its provider and never goes to another one's
  // address, and switching back brings it (and a hand-filled address) back.
  const stash = {};
  document.querySelectorAll("[data-preset]").forEach((button) => {
    button.addEventListener("click", async () => {
      const before = llmOrigin();
      readLlmFields();
      const from = presetOf();
      const to = button.dataset.preset;
      if (from !== to) {
        if (from) stash[from] = { provider: llm.provider, baseUrl: llm.baseUrl, model: llm.model, apiKey: llm.apiKey };
        // A key typed before any provider was picked is meant for this one.
        Object.assign(llm, stash[to] || { ...PRESETS[to], apiKey: from ? "" : llm.apiKey });
      }
      pickedCustom = to === "custom";
      if (isOn() && !complete()) {
        llm.explain = false;
        $("llmState").textContent = t("换了服务商：填好密钥，再打开 AI 讲解。");
      }
      // A different host: asked for again (from this click) if it is on.
      await moveProvider(before);
      paintLlm();
      await saveLlm();
      (button.dataset.preset === "custom" ? $("llmBaseUrl") : $("llmKey")).focus();
    });
  });
  $("llmTest").addEventListener("click", async () => {
    readLlmFields();
    if (!llm.apiKey) {
      $("llmState").textContent = t("先填密钥。");
      return;
    }
    if (!(await allowProvider())) return;
    $("llmState").textContent = t("测试中…");
    $("llmTest").disabled = true;
    const result = await send({ type: "llmTest", llm: { ...llm } });
    // Granted only for the test: not kept for a feature that is still off.
    if (!isOn()) await dropOrigin(llmOrigin());
    $("llmTest").disabled = false;
    $("llmState").textContent = t(result.message || "没有收到回应。");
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
      $("modelState").textContent = t("读不到本地索引状态。");
      return;
    }
    const status = result.status;

    if (status.model) {
      const pct = Math.round((status.vectorCoverage || 0) * 100);
      $("modelState").textContent =
        pct >= 100
          ? t("已就绪：{model}。换了说法的内容也更容易对上。", { model: status.model })
          : t("已加载 {model}，正在给已有收藏重建索引 {n}%，没建好的部分照样按关键词匹配。", { model: status.model, n: pct });
    } else if (!status.modelInstalled) {
      $("modelState").textContent =
        t("这是不带模型的轻量版，按关键词匹配，照常可用。想要语义匹配，把 Releases 里的 with-model.zip 解压覆盖到现在这个目录，再在扩展页点刷新。");
    } else if (status.modelLoading) {
      $("modelState").textContent = t("模型加载中，几秒后就绪。");
      setTimeout(refreshState, 3000);
    } else if (!$("useModel").checked) {
      $("modelState").textContent = t("已关闭，改用关键词匹配。");
    } else {
      $("modelState").textContent = status.modelError
        ? t("模型没能加载（{why}），先按关键词匹配。", { why: status.modelError }) : t("模型没能加载，先按关键词匹配。");
    }

    const muted = status.mutedPages || 0;
    const dismissed = status.dismissed || 0;
    const parts = [];
    if (muted) parts.push(t("{n} 个页面设了「不再提醒」", { n: muted }));
    if (dismissed) parts.push(t("{n} 条提醒标了「不相关」", { n: dismissed }));
    $("mutedState").textContent = parts.length ? `${parts.join(t("，"))}${t("。")}` : "";
    $("unmute").hidden = !parts.length;
    $("unmute").disabled = false;

    $("serverRow").hidden = !$("useBackend").checked;
    const waiting = $("useBackend").checked && !status.backend;
    $("backendHelp").hidden = !waiting;
    if ($("useBackend").checked) {
      $("backendState").textContent = status.backend
        ? t("已连上本机服务。")
        : t("还没连上本机服务，扩展本身照常可用。");
    } else {
      $("backendState").textContent = permissionLost
        ? t("这台电脑还没授权访问本机地址，已先关掉。要用就重新勾选，并在弹出的提示里允许。")
        : "";
    }
    if (waiting && !document.hidden) backendPoll = setTimeout(refreshState, 3000);
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && $("useBackend").checked) refreshState();
  });

  refreshState();
})();
