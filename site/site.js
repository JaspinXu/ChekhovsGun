/* The product page: language, which install button to show, the demo you can play, and the chart. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const en = () => root.lang === "en";
  const say = (zh, english) => (en() ? english : zh);

  // ---------------------------------------------------------------- language
  let saved = null;
  try { saved = localStorage.getItem("lang"); } catch { /* storage blocked: the browser's language decides */ }
  const asked = new URLSearchParams(location.search).get("lang") || saved || navigator.language || "zh-CN";
  function setLanguage(lang) {
    root.lang = lang;
    document.title = say("ChekhovsGun：你只管收藏，该看的时候它自己回来", "ChekhovsGun: just hit save, it comes back when it matters");
    $("lang").textContent = say("English", "中文");
    $("lang").setAttribute("aria-label", say("Switch to English", "切换到中文"));
    for (const img of document.querySelectorAll("img[data-en]")) {
      img.dataset.zh ??= img.getAttribute("src");
      img.src = en() ? img.dataset.en : img.dataset.zh;
    }
    for (const film of document.querySelectorAll(".film video")) film.pause();   // the one in the other language is hidden now
    paint();
    drawChart();
  }
  $("lang").addEventListener("click", () => {
    const next = en() ? "zh-CN" : "en";
    try { localStorage.setItem("lang", next); } catch { /* fine, it lasts for this visit */ }
    setLanguage(next);
  });

  // ---------------------------------------------------------------- the demo
  // Three moments: the video you save, another one months later, and back at the second you saved it for.
  const PAGES = {
    save: { video: ["注意力机制图解：Q、K、V 是怎么算出来的", "Attention, drawn: where Q, K and V come from"], who: ["茶歇算法课", "Tea Break Algorithms"], slide: "a", at: ["1:26", "18:05", 8] },
    later: { video: ["一口气看懂 Transformer（二）：多头注意力", "Transformers in one sitting, part 2: many heads"], who: ["深夜读模型", "Models After Dark"], slide: "b", at: ["3:41", "24:10", 15] },
    back: { video: ["注意力机制图解：Q、K、V 是怎么算出来的", "Attention, drawn: where Q, K and V come from"], who: ["茶歇算法课", "Tea Break Algorithms"], slide: "a", at: ["12:20", "18:05", 68] },
  };
  const WHEN = { save: ["今天", "Today"], later: ["三个月后，另一个视频", "Three months later, another video"], back: ["回到你收藏的那一秒", "Back at the second you saved it for"] };
  const SAY = {
    save: ["可以真的点：先点视频下面的「收藏」。", "This works: press “Save” under the video first."],
    saved: ["收进来了。过三个月……", "Saved. Three months go by…"],
    later: ["你刷到另一个视频，收藏过的那一条自己出来了。点「跳到 12:20」。", "You open another video, and the one you saved comes up by itself. Press “Jump to 12:20”."],
    back: ["直接到讲这件事的那一秒。看懂了，点「学完了」。", "Straight to the second that explains it. Press “Got it” when it clicks."],
    done: ["这条收藏不会再来打扰你。", "That save will not bother you again."],
  };
  const pick = (pair) => say(pair[0], pair[1]);
  const card = $("card"), pageEl = document.querySelector(".page");
  let page = "save", line = "save", run = 0;

  function paint() {
    const { video, who, slide, at } = PAGES[page];
    $("video").textContent = pick(video);
    $("author").textContent = pick(who);
    $("face").textContent = pick(who)[0];
    $("when").textContent = pick(WHEN[page]);
    $("slide").setAttribute("src", `img/lecture-${slide}.svg`);
    $("time").textContent = `${at[0]} / ${at[1]}`;
    $("track").style.width = `${at[2]}%`;
    $("caption").textContent = page === "back" ? say("Query 和每个 Key 做点积，再除以根号 d", "Dot the query with every key, then divide by √d") : "";
    $("say").textContent = pick(SAY[line]);
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, calm ? Math.min(ms, 60) : ms));
  /** Turn to another page; false if somebody started over meanwhile. */
  async function turn(to, says, mine, pause = 0) {
    pageEl.classList.add("turn");
    await wait(320 + pause);
    if (mine !== run) return false;
    page = to; line = says; paint();
    pageEl.classList.remove("turn");
    return true;
  }
  const saveButton = (on, enabled) => {
    $("save").classList.toggle("on", on); $("save").setAttribute("aria-pressed", String(on)); $("save").disabled = !enabled;
    $("save").querySelector("b").replaceChildren(...[["zh-CN", on ? "已收藏" : "收藏"], ["en", on ? "Saved" : "Save"]].map(([lang, text]) => Object.assign(document.createElement("span"), { lang, textContent: text })));
  };
  /** On a phone the card sits under the video instead of over it: bring what just changed into view. */
  const show = (node, block) => {
    if (getComputedStyle(card).position === "static") node.scrollIntoView({ block, behavior: calm ? "auto" : "smooth" });
  };
  function reset() {
    run += 1; page = "save"; line = "save";
    card.hidden = true; $("again").hidden = true; $("jump").hidden = false; $("done").disabled = false;
    pageEl.classList.remove("turn"); saveButton(false, true); paint();
  }
  $("save").addEventListener("click", async () => {
    if (page !== "save" || $("save").classList.contains("on")) return;
    const mine = run;
    saveButton(true, true); line = "saved"; paint();
    await wait(1100);
    if (mine !== run || !(await turn("later", "saved", mine, 260))) return;
    saveButton(false, false);
    await wait(900);
    if (mine !== run) return;
    line = "later"; paint();
    card.hidden = false; card.classList.add("in");
    show(card, "end");
    $("jump").focus({ preventScroll: true });
  });
  $("jump").addEventListener("click", async () => {
    if (!(await turn("back", "back", run))) return;
    saveButton(true, false); $("jump").hidden = true;
    show($("slide"), "center");
    $("done").focus({ preventScroll: true });
  });
  $("done").addEventListener("click", () => {
    line = "done"; paint(); card.hidden = true; $("again").hidden = false; $("again").focus({ preventScroll: true });
  });
  $("again").addEventListener("click", () => { reset(); $("save").focus({ preventScroll: true }); });
  if (self.ChekhovsGunGull) $("bird").innerHTML = self.ChekhovsGunGull("carry");

  // --------------------------------------------------------------- the chart
  // Every page of the test set as a dot, placed by how sure the extension was (scores.js, written by
  // scripts/readme_figures/scores.mjs). Dots of one group pile up where there are many of them.
  const narrow = matchMedia("(max-width: 560px)");
  narrow.addEventListener("change", () => drawChart());
  function drawChart() {
    const { floor, pages } = window.SCORES, NS = "http://www.w3.org/2000/svg";
    // A phone gets its own measures: the same drawing scaled down could not be read.
    const [W, H, R, STEP, SIZE, TOP, BASE, SECOND] = narrow.matches
      ? [372, 268, 3.1, 7.2, 13.5, 28, [106, 238], 138] : [720, 400, 6, 13, 15, 34, [152, 356], 196];
    const LEFT = W / 90, RIGHT = W - LEFT, FROM = 0.15, TO = 0.9;
    const x = (v) => LEFT + ((v - FROM) / (TO - FROM)) * (RIGHT - LEFT);
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    const add = (tag, attrs, text) => {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      if (text) node.textContent = text;
      svg.append(node);
      return node;
    };
    const label = (px, py, text, more = {}) => add("text", { x: px, y: py, "font-size": SIZE, fill: "#43516a", ...more }, text);
    const groups = [1, 0].map((should) => pages.filter((p) => p[1] === should));
    const fired = (group) => group.filter((p) => p[2]).length;
    add("rect", { x: x(floor), y: TOP, width: RIGHT - x(floor), height: BASE[1] - TOP, fill: "#fff6e6" });
    groups.forEach((group, g) => {
      const base = BASE[g], piles = new Map();
      add("path", { d: `M${LEFT} ${base}H${RIGHT}`, stroke: "#ccd4de", "stroke-width": 1 });
      for (const [sure, should, came] of [...group].sort((a, b) => a[0] - b[0])) {
        const bin = Math.floor((x(sure) - x(floor)) / STEP), high = piles.get(bin) || 0; // counted from the line, so no dot crosses it
        piles.set(bin, high + 1);
        const right = should === came;
        add("circle", { cx: x(floor) + (bin + 0.5) * STEP, cy: base - R * 1.3 - high * STEP, r: R * (right ? 1 : 0.8),
          fill: right ? (should ? "#f08c1e" : "#a3b0c0") : "#fff", stroke: right ? "none" : should ? "#c96a06" : "#b3261e", "stroke-width": right ? 0 : R * 0.4 });
      }
    });
    label(LEFT, TOP + 20, say(`该提醒的 ${groups[0].length} 页`, `${groups[0].length} that deserve it`), { "font-weight": 650, fill: "#0f1b2d" });
    label(LEFT, SECOND, say(`不该提醒的 ${groups[1].length} 页`, `${groups[1].length} that do not`), { "font-weight": 650, fill: "#0f1b2d" });
    add("path", { d: `M${x(floor)} ${TOP}V${BASE[1]}`, stroke: "#14233a", "stroke-width": 2 });
    label(x(floor), TOP - 10, say(`门槛 ${floor}，够了才弹`, `the line: ${floor}`), { "font-weight": 650, fill: "#0f1b2d" });
    const missed = groups[0].length - fired(groups[0]), wrong = fired(groups[1]);
    label(x(floor) - 2 * R, BASE[0] - 8 * R, say(`漏掉 ${missed} 个`, `${missed} missed`), { "text-anchor": "end", fill: "#a65505" });
    label(x(floor) + 14 * R, BASE[1] - 6 * R, say(`误弹 ${wrong} 个`, `${wrong} raised for nothing`), { fill: "#b3261e" });
    label(LEFT, H - 14, say("拿不准", "unsure"), { fill: "#5b6880" });
    label(RIGHT, H - 14, say("很确定", "sure"), { fill: "#5b6880", "text-anchor": "end" });
    const early = groups[0].filter((p) => p[2] && p[0] < floor).length;
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", say(`散点图：该提醒的 ${groups[0].length} 页里 ${fired(groups[0])} 页过了门槛，不该提醒的 ${groups[1].length} 页里只有 ${wrong} 页过了。`,
      `Dot plot: ${fired(groups[0])} of the ${groups[0].length} pages that deserve a reminder pass the line, ${wrong} of the ${groups[1].length} that do not.`));
    const note = Object.assign(document.createElement("figcaption"), { className: "fine", textContent: say(
      `空心点是判断错的。线左边也弹了的 ${early} 个，是中英文之间的收藏，走另一条规则。`,
      `Hollow dots are mistakes. The ${early} left of the line that still came up are saves in the other language, judged by a rule of their own.`) });
    $("chart").replaceChildren(svg, note);
    const share = (part, whole) => `${part} / ${whole}`, percent = (part, whole) => `${((part / whole) * 100).toFixed(1)}%`;
    const tell = (id, part, whole) => $(id).replaceChildren(percent(part, whole), Object.assign(document.createElement("small"), { textContent: share(part, whole) }));
    tell("hit", fired(groups[0]), groups[0].length);
    tell("false", wrong, groups[1].length);
  }

  // ---------------------------------------------------------------- the rest of the page
  const SITES = [
    ["bilibili", "B 站", "Bilibili"], ["xiaohongshu", "小红书", "RedNote"], ["douyin", "抖音", "Douyin"], ["zhihu", "知乎", "Zhihu"], ["youtube", "YouTube"],
    ["x", "X"], ["github", "GitHub"], ["tiktok", "TikTok"], ["juejin", "掘金", "Juejin"], ["csdn", "CSDN"],
    ["weibo", "微博", "Weibo"], ["jianshu", "简书", "Jianshu"], ["medium", "Medium"],
  ];
  const marks = self.ChekhovsGunMarks;
  $("tiles").append(...SITES.map(([name, zh, english = zh]) => {
    const li = document.createElement("li"), logo = document.createElement("b");
    logo.append(marks.mark(name)); logo.ariaHidden = "true"; logo.style.setProperty("--tint-of", marks.tint(name));
    const called = (lang, text) => Object.assign(document.createElement("span"), { lang, textContent: text });
    li.append(logo, called("zh-CN", zh), called("en", english));
    return li;
  }));

  // One tap from here to installed: Edge and Chrome go to their own stores, a phone sends the link home.
  const ua = navigator.userAgent;
  const gets = document.querySelectorAll(".get");
  const label = (zh, english) => gets.forEach((get) => get.replaceChildren(
    Object.assign(document.createElement("span"), { lang: "zh-CN", textContent: zh }),
    Object.assign(document.createElement("span"), { lang: "en", textContent: english })));
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const toStore = (id) => gets.forEach((get) => { get.href = $(id).href; });
  if (/Android|iPhone|iPad|Mobile/i.test(ua)) {
    $("install").hidden = true; // nothing here can be installed on a phone
    label("把链接发到电脑", "Send the link to my computer");
    gets.forEach((get) => {
      get.setAttribute("role", "button");
      get.addEventListener("click", async (event) => {
        event.preventDefault();
        const url = "https://jaspinxu.github.io/ChekhovsGun/";
        if (navigator.share) return navigator.share({ title: "ChekhovsGun", url }).catch(() => {});
        const done = (await copy(url)) ? say("链接复制好了，发给电脑上的自己吧。", "Copied. Send it to yourself.") : url;
        $("get-note").textContent = done;
        if (get.id !== "get") get.textContent = done === url ? url : say("链接复制好了", "Link copied");
      });
    });
  } else if (/Edg\//.test(ua)) {
    label("免费装到 Edge", "Add to Edge for free");
    toStore("store-edge");
  } else if (/Chrome\//.test(ua)) {
    label("免费装到 Chrome", "Add to Chrome for free");
    toStore("store-chrome");
  }

  $("copy").addEventListener("click", async () => {
    const ok = await copy("chrome://extensions");
    $("copy").textContent = ok ? say("复制好了，粘贴到地址栏", "Copied, paste it up there") : "chrome://extensions";
  });
  // The file name carries the version, so ask GitHub for the current one; without an answer the link opens the release page.
  $("zip").addEventListener("pointerenter", async () => {
    try {
      const release = await (await fetch("https://api.github.com/repos/JaspinXu/ChekhovsGun/releases/latest")).json();
      const asset = release.assets.find((a) => a.name.endsWith("-with-model.zip"));
      if (asset) $("zip").href = asset.browser_download_url;
    } catch { /* the release page it is */ }
  }, { once: true });

  reset();
  setLanguage(/^zh/i.test(asked) ? "zh-CN" : "en");
})();
