/* The product page: language, which install button to show, and the demo you can play. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const gull = window.ChekhovsGunGull;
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
    paint();
  }
  $("lang").addEventListener("click", () => {
    const next = en() ? "zh-CN" : "en";
    try { localStorage.setItem("lang", next); } catch { /* fine, it lasts for this visit */ }
    setLanguage(next);
  });

  // ---------------------------------------------------------------- the demo
  const T = {
    a: { video: ["注意力机制图解：Q、K、V 是怎么算出来的", "Attention, drawn: where Q, K and V come from"], when: ["今天，你刷到一个好视频", "Today you find a good video"] },
    b: { video: ["一口气看懂 Transformer", "Transformers in one sitting"], when: ["三个月后，你在看另一个视频", "Three months later, another video"] },
    back: { video: ["注意力机制图解：Q、K、V 是怎么算出来的", "Attention, drawn: where Q, K and V come from"], when: ["回到你收藏的那个视频", "Back at the video you saved"] },
  };
  const LINES = {
    start: ["点一下「收藏」试试", "Try pressing “Save”"],
    back: ["这个你收藏过，正好讲到这儿！", "You saved this one, and it covers exactly that!"],
    jumped: ["就是这一段。看懂了就点「学完了」", "This is the bit. Press “Got it” when it clicks"],
    done: ["学完啦！这条以后不再打扰你", "Learned! This one will not bother you again"],
  };
  const pick = (pair) => say(pair[0], pair[1]);
  const bird = $("bird"), stage = $("stage"), card = $("card"), win = $("window"), pageEl = win.querySelector(".page");
  let page = "a", line = "start", mood = "hello", run = 0, at = "window";

  function paint() {
    win.dataset.page = page === "b" ? "b" : "a";
    $("video").textContent = pick(T[page].video);
    $("when").textContent = pick(T[page].when);
    $("bubble").textContent = line ? pick(LINES[line]) : "";
    $("time").textContent = page === "back" ? "12:20 / 18:05" : page === "b" ? "3:41 / 24:10" : "1:26 / 18:05";
    $("caption").textContent = page === "back" ? say("Query 和每个 Key 做点积，再除以根号 d", "Dot the query with every key, then divide by √d") : "";
    $("track").style.width = page === "back" ? "68%" : page === "b" ? "15%" : "8%";
    bird.innerHTML = gull(mood);
  }
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, calm ? Math.min(ms, 60) : ms));

  /** Where the gull's feet go, relative to the stage: on the window's edge, or on the card's. */
  function perch(where) {
    const s = stage.getBoundingClientRect(), box = (where === "card" ? card : win).getBoundingClientRect();
    const size = bird.offsetWidth;
    return { x: box.left - s.left + (where === "card" ? 14 : 26), y: box.top - s.top - size * 0.945 };
  }
  const place = ({ x, y }) => `translate(${x}px, ${y}px)`;
  /** The gull sits, and what it says goes beside its head: to the right, or to the left when it stands on the card. */
  function sit(where) {
    const to = perch(where), size = bird.offsetWidth, bubble = $("bubble");
    at = where;
    bird.style.transform = place(to);
    bubble.classList.toggle("left", where === "card" && to.x > 260);
    bubble.classList.toggle("above", where === "card" && to.x <= 260);
    bubble.style.top = `${to.y + (bubble.classList.contains("left") || where === "window" ? size * 0.12 : -52)}px`;
    bubble.style.left = bubble.classList.contains("left") ? "auto" : `${where === "window" ? to.x + size + 26 : 8}px`;
    bubble.style.right = bubble.classList.contains("left") ? `${stage.offsetWidth - to.x + 14}px` : "auto";
  }

  async function fly(from, to, ms, turn = 0) {
    if (calm) return;
    bird.classList.add("flying");
    const mid = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 70 };
    await bird.animate([
      { transform: `${place(from)} rotate(0)` },
      { transform: `${place(mid)} rotate(${turn}deg)`, easing: "ease-out" },
      { transform: `${place(to)} rotate(0)` },
    ], { duration: ms, easing: "ease-in" }).finished.catch(() => {});
    bird.classList.remove("flying");
  }
  const settle = () => !calm && bird.animate([{ scale: "1 1" }, { scale: "1.06 .9" }, { scale: "1 1" }], { duration: 260, easing: "ease-out" });
  const offstage = () => ({ x: stage.offsetWidth + innerWidth / 3, y: -340 });

  function reset() {
    run += 1;
    page = "a"; line = "start"; mood = "hello";
    card.hidden = true; card.classList.remove("in"); card.style.transform = "";
    $("again").hidden = true;
    $("save").disabled = false; $("save").classList.remove("on"); $("save").setAttribute("aria-pressed", "false");
    $("jump").hidden = false; $("done").disabled = false;
    bird.style.visibility = "";
    pageEl.classList.remove("turn");
    paint(); sit("window");
  }

  $("save").addEventListener("click", async () => {
    if (page !== "a" || $("save").classList.contains("on")) return;
    const mine = run;
    $("save").classList.add("on"); $("save").setAttribute("aria-pressed", "true");
    line = null; mood = "fly"; paint();
    await fly(perch("window"), offstage(), 1100, -8);
    if (mine !== run) return;
    bird.style.visibility = "hidden";
    pageEl.classList.add("turn");
    await wait(420);
    if (mine !== run) return;
    page = "b"; paint();
    $("save").classList.remove("on"); $("save").disabled = true;
    pageEl.classList.remove("turn");
    await wait(1100);
    if (mine !== run) return;
    card.hidden = false; card.classList.add("in");
    await wait(480);
    if (mine !== run) return;
    bird.style.visibility = "";
    await fly({ x: stage.offsetWidth + 160, y: -260 }, perch("card"), 850, 6);
    if (mine !== run) return;
    mood = "carry"; line = "back"; paint(); sit("card"); settle();
    $("jump").focus({ preventScroll: true });
  });
  $("jump").addEventListener("click", async () => {
    const mine = run;
    pageEl.classList.add("turn");
    await wait(320);
    if (mine !== run) return;
    page = "back"; line = "jumped"; mood = "calm"; paint(); sit("card");
    $("jump").hidden = true;
    pageEl.classList.remove("turn");
    $("done").focus({ preventScroll: true });
  });
  $("done").addEventListener("click", () => {
    $("done").disabled = true; $("jump").hidden = true;
    line = "done"; mood = "happy"; paint();
    if (!calm) bird.animate([{ translate: "0 0" }, { translate: "0 -26px" }, { translate: "0 0" }, { translate: "0 -12px" }, { translate: "0 0" }], { duration: 760, easing: "ease-out" });
    $("again").hidden = false;
  });
  $("again").addEventListener("click", () => { reset(); $("save").focus({ preventScroll: true }); });
  addEventListener("resize", () => sit(at));

  // ---------------------------------------------------------------- the rest of the page
  // The closing loop plays only while it is on screen, and not at all until asked if the system wants less motion.
  const flight = $("flight"), toggle = $("flight-toggle");
  const flightSrZh = toggle.querySelector('.sr [lang="zh-CN"]');
  const flightSrEn = toggle.querySelector('.sr [lang="en"]');
  let wanted = !calm, seen = false;
  function syncFlight() {
    toggle.setAttribute("aria-pressed", String(wanted));
    if (flightSrZh) flightSrZh.textContent = wanted ? "暂停动画" : "播放动画";
    if (flightSrEn) flightSrEn.textContent = wanted ? "Pause animation" : "Play animation";
    if (wanted && seen) flight.play().catch(() => { /* autoplay refused: the still picture stays */ });
    else flight.pause();
  }
  toggle.addEventListener("click", () => { wanted = !wanted; syncFlight(); });
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; syncFlight(); }, { rootMargin: "100px" }).observe(flight);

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

  const tabs = [$("tab-edge"), $("tab-chrome")];
  function choose(tab, focus) {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
    if (focus) tab.focus();
  }
  for (const tab of tabs) {
    tab.addEventListener("click", () => choose(tab));
    tab.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") choose(tabs[1 - tabs.indexOf(tab)], true); });
  }

  // One tap from here to installed: Edge and Chrome go to their own stores, a phone sends the link home.
  const ua = navigator.userAgent;
  const gets = document.querySelectorAll(".get");
  const label = (zh, english) => gets.forEach((get) => get.replaceChildren(
    Object.assign(document.createElement("span"), { lang: "zh-CN", textContent: zh }),
    Object.assign(document.createElement("span"), { lang: "en", textContent: english })));
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } };
  const toStore = (pane) => gets.forEach((get) => { get.href = document.querySelector(`${pane} > a`).href; });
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
    toStore("#pane-edge");
  } else if (/Chrome\//.test(ua)) {
    label("免费装到 Chrome", "Add to Chrome for free");
    choose($("tab-chrome"));
    toStore("#pane-chrome");
  }

  new IntersectionObserver(([e]) => $("nav").classList.toggle("on", !e.isIntersecting && e.boundingClientRect.top < 0)).observe($("get"));

  // The header needs its background as soon as anything can slide under it, well before the button leaves.
  const scrolled = () => $("nav").classList.toggle("scrolled", window.scrollY > 0);
  addEventListener("scroll", scrolled, { passive: true });
  scrolled();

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

  setLanguage(/^zh/i.test(asked) ? "zh-CN" : "en");
  reset();
})();
