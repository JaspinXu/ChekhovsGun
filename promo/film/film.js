// ChekhovsGun: the promo film (1:15, 30 fps), in two cuts from one timeline (lib.js): English across (1920×1080) and,
// with ?cut=zh, Chinese upright (1080×1920) with Chinese narration and subtitles, one file for Douyin, Xiaohongshu and
// Bilibili (so it names none of them: the sites in it are YouTube, Zhihu, GitHub, Juejin and CSDN). The card and the save
// toast are the extension's own: their CSS is read from extension/content.js at load and they sit in a shadow root, as
// on a real page. The sites around them are drawn plainly, not copied. Every cut sits on a bar of the music ("Inspiring
// Happy Acoustic Folk", 104 BPM). The gull is extension/gull.js, the card's English comes from extension/i18n.js.

// ---------------------------------------------------------------- music grid
const BAR = 2.30768, TRACK0 = 0.0616;
const bar = n => n * BAR;
const CUT = { hook: 0, stage: bar(3), title: bar(5), act1: bar(7), act2: bar(11), act3: bar(15), post: bar(20), quiet: bar(24), end: bar(28) };
// The end card plays the track's last phrase (from its bar 52) and the decay of its last chord.
const END = +(bar(28) + 10.54).toFixed(3);

// ---------------------------------------------------------------- narration
// English: Kokoro-82M af_heart (promo/voice/c*.wav). Chinese: edge-tts zh-CN-XiaoxiaoNeural (promo/voice/zh, timed by
// voice/zh/timing.json); its lines start about where the English ones do. [file, film time]; the words are in lines.json.
const NARR = L([["c01", 0.6], ["c02", 3.5], ["c03", 7.25], ["c04", 12.1], ["c05", 16.5], ["c06", 23.7], ["c07", 25.8], ["c08", 31.1],
  ["c09", 35.0], ["c10", 38.6], ["c11", 46.5], ["c12", 50.0], ["c13", 55.8], ["c14", 65.4]],
[["c01", 0.4], ["c02", 3.5], ["c03", 6.95], ["c04", 12.1], ["c05", 16.4], ["c06", 23.7], ["c07", 25.5], ["c08", 31.0],
  ["c09", 34.9], ["c10", 38.75], ["c11", 46.3], ["c12", 50.0], ["c13", 55.8], ["c14", 65.4]]);
const NDUR_EN = { c01: 2.11, c02: 2.6, c03: 3.65, c04: 2.69, c05: 6.82, c06: 1.21, c07: 4.81, c08: 2.96, c09: 3.13, c10: 5.78, c11: 2.75, c12: 4.19, c13: 6.61, c14: 4.06 };
const ndur = k => (ZH ? TIMING[k].words[TIMING[k].words.length - 1][2] : NDUR_EN[k]);
// word times inside the lines, as film times (English: faster-whisper; Chinese: from the voice's own word timing, in load)
let W = { save: 2.25, gun: 9.62, sites: [20.38, 21.04, 21.74, 22.15, 22.72], card: 38.74, click: 41.62, second: 42.88, light: 48.05,
  quiet: 57.1, sameSite: 59.9, match: 60.9, chips: [31.2, 31.85, 32.55] };

// ---------------------------------------------------------------- the extension's card
let CARD_CSS = "";
const NO_MOTION = "*,*::before,*::after{animation:none!important;transition:none!important}";
// the Chinese cut draws the card's Chinese with the film's Noto Sans SC (index.html), not the system's
const CARD_FONT = ZH ? '.root,.toast{--font:-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans SC Film",sans-serif}' : "";
// A layer the size of its parent holding the extension's markup in a shadow root; the card's `position: fixed` puts it
// in this layer's bottom-right corner, as the real one sits in the viewport's.
function shadowLayer(parent) {
  const host = css(el("div", "abs", null, parent), { inset: 0 });
  const root = host.attachShadow({ mode: "open" });
  let last = "";
  return {
    host, root,
    set(html) { if (html !== last) { last = html; root.innerHTML = `<style>${CARD_CSS}${NO_MOTION}${CARD_FONT}</style>${html}`; } },
    q: s => root.querySelector(s),
  };
}
const gull = mood => self.ChekhovsGunGull(mood);
// the interface's words as the extension shows them: Chinese is the key, extension/i18n.js has the English
function ui(zh, values = {}) {
  const s = ZH ? zh : self.ChekhovsGunI18n.EN[zh];
  if (!s) throw new Error(`extension/i18n.js has no "${zh}"`);
  return s.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, k, one, many) => (one == null ? values[k] : `${values[k]} ${values[k] === 1 ? one : many}`));
}
// extension/content.js render(): the same classes and order
const SAVED = L({ title: "How Vector Databases Actually Work", author: "Engineering Deep Dives",
  quote: "The real failure mode of pure vector search is <mark>exact terminology</mark>: an embedding smooths “KV cache” into a generic phrase…" },
{ title: "向量数据库到底怎么工作", author: "工程深度讲堂",
  quote: "纯向量检索真正的软肋是<mark>专有名词</mark>：嵌入会把「KV cache」抹成一个泛泛的说法……" });
function cardHtml({ explain = null } = {}) {
  const i = SAVED;
  const ex = explain == null ? "" : `<div class="explain"><p class="who">${ui("AI 讲解")}</p><p class="say${explain ? "" : " wait"}">${explain || ui("正在想…")}</p></div>`;
  return `<section class="root"><div class="perch">${gull("carry")}</div><header><button class="toggle"><span class="brand">${ui("你收藏过 {n} 条相关的", { n: 1 })}</span></button>` +
    `<button class="iconbtn">×</button></header><div class="body">${ex}<div class="item"><p class="t"><a>${i.title}</a></p>` +
    `<div class="meta"><span class="src" data-src="youtube">YouTube</span><span>${i.author}</span><span>${ui("{n} 天前收藏", { n: 23 })}</span></div><p class="quote">${i.quote}</p>` +
    `<div class="actions"><a class="go">${ui("跳到 {at}", { at: "16:40" })}</a><button class="btn digest">${ui("学完了")}</button><button class="linkish unrelated">${ui("不相关")}</button></div></div></div>` +
    `<div class="foot"><button class="linkish">${ui("这个页面不再提醒")}</button><span class="spacer"></span><button class="linkish">${ui("收藏库")}</button></div></section>`;
}
// and toast()
const toastHtml = (head, lede) => `<div class="toast done" style="left:0;right:auto;bottom:0"><span class="small-gull">${gull("happy")}</span><div><div class="head">${head}</div><div class="lede">${lede}</div></div></div>`;

// the gull stands this far above the card (content.js .perch)
const PERCH = 61;
// content.js @keyframes land, by time
function landOn(card, t, t0) {
  const k = prog(t, t0, 0.6 * 0.78, easeOut);
  css(card.q(".perch"), { opacity: k, transform: `translate(${(1 - k) * 150}px, ${(1 - k) * -60}px) rotate(${(1 - k) * 14}deg) scaleY(${1 - 0.07 * kick(t, [t0 + 0.47], 0.14)})` });
}

// ---------------------------------------------------------------- a browser window
// The page is laid out at its own CSS width `vw` and scaled to the window; view(z, cx, cy) zooms by z on page point (cx, cy).
function win(root, { x, y, w, h, vw, url }) {
  const n = css(el("div", "win", null, root), { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
  n.dataset.noaudit = "";
  const b = el("div", "bar", null, n);
  for (let i = 0; i < 3; i++) el("div", "dot", null, b);
  const u = el("div", "url", url, b);
  const vp = el("div", "vp", null, n);
  const k = w / vw, vh = (h - 56) / k;
  const cam = css(el("div", "cam", null, vp), { width: vw + "px", height: vh + "px" });
  const o = {
    n, vp, cam, k, vw, vh, w, h,
    url(s) { if (u.textContent !== s) u.textContent = s; },
    page() { return css(el("div", "page", null, cam), { height: vh + "px" }); },
    ui() { return el("div", "ui", null, cam); },
    view(z, cx, cy) {
      const s = k * z, W = w, H = h - 56;
      const tx = clamp(W / 2 - cx * s, W - vw * s, 0), ty = clamp(H / 2 - cy * s, H - vh * s, 0);
      cam.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    },
  };
  o.view(1, vw / 2, vh / 2);
  return o;
}
// eased keyframes [t, z, cx, cy]
function camAt(keys, t) {
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) {
    const k = ease((t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]));
    return [1, 2, 3].map(j => lerp(keys[i - 1][j], keys[i][j], k));
  }
  return keys[keys.length - 1].slice(1);
}

const ICON = {
  like: '<svg viewBox="0 0 24 24"><path d="M7 10v11H3V10zm2 11h8.5a2 2 0 0 0 2-1.6l1.3-6.6A2 2 0 0 0 18.8 10H14l.8-4.2A2 2 0 0 0 12.9 3.4L9 10z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M14 5l7 7-7 7M21 12H9a6 6 0 0 0-6 6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mark: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.2L6 21z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  markOn: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.2L6 21z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
  starOn: '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/></svg>',
};

const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
// A video page: the player (a talk's slide), its title, the channel and buttons, and a sidebar.
function videoPage(page, vw, o) {
  const pw = o.pw, ph = Math.round(pw * 9 / 16);
  const p = css(el("div", "player", null, page), { left: "24px", top: "20px", width: pw + "px", height: ph + "px", fontSize: pw * 0.05 + "px" });
  el("div", "slide", `<div class="k">${o.slide[0]}</div><div class="h">${o.slide[1]}</div><div class="s">${o.slide[2]}</div><div class="rows"><i></i><i></i><i></i></div>`, p);
  const cap = el("div", "cap", o.cap || "", p);
  const ctrl = el("div", "ctrl", '<div class="track"></div><div class="fillp"></div><div class="knob"></div><div class="time"></div>', p);
  css(el("div", "vtitle", o.title, page), { left: "24px", top: 20 + ph + 20 + "px" });
  css(el("div", "chan", `<div class="av"></div><div>${o.chan}<div class="sub">${o.sub}</div></div>`, page), { left: "24px", top: 20 + ph + 70 + "px" });
  const pills = css(el("div", "pills", null, page), { right: vw - 24 - pw + "px", top: 20 + ph + 72 + "px" });
  el("div", "pill", `${ICON.like} ${L("Like", "赞")}`, pills);
  el("div", "pill", `${ICON.share} ${L("Share", "分享")}`, pills);
  const save = el("div", "pill", `${ICON.mark} ${L("Save", "收藏")}`, pills);
  if (o.side) {
    const s = css(el("div", "side", null, page), { left: 24 + pw + 32 + "px", top: "20px", width: vw - pw - 80 + "px" });
    for (let i = 0; i < 7; i++) el("div", "it", '<div class="th"></div><div style="flex:1"><div class="ln"></div><div class="ln" style="width:70%"></div><div class="ln" style="width:45%;opacity:.7"></div></div>', s);
  }
  const fill = ctrl.querySelector(".fillp"), knob = ctrl.querySelector(".knob"), time = ctrl.querySelector(".time");
  return {
    p, cap, save, time,
    at(sec, total) {
      const f = (100 * sec) / total + "%";
      fill.style.width = f;
      knob.style.left = f;
      time.textContent = `${clock(sec)} / ${clock(total)}`;
    },
  };
}

// ---------------------------------------------------------------- layout helpers
// A two-line headline: across, in the left column; upright, centred at the top (`v` overrides its place there).
function leftHead(root, lines, o = {}) {
  const { left = 100, top = 300, size = 76, gap = 1.12 } = V ? { top: 250, size: 76, gap: 1.22, ...o.v } : o;
  const a = words(root, lines[0], { size, left, top, center: V });
  const b = words(root, lines[1], { size, left, top: top + size * gap, center: V });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); rise(b.ws, t, t0 + 0.12 + 0.07 * a.ws.length, { out }); } };
}
function topHead(root, text, { top = 70, size = 62 } = {}) {
  const a = words(root, text, { size, top, center: true });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); } };
}
const scenePaper = (root, washes = F([["#ffd9a0", 760, 1250, -260, .5], ["#b9def4", 760, -280, 600, .5]], [["#ffd9a0", 760, 560, -220, .5], ["#b9def4", 760, -320, 1160, .5]])) =>
  paper(root, "#fdf7ee", "rgba(18,40,59,.07)", washes);
// The title and the end card: the extension's sunrise (ui.css .horizon), the sun coming up behind the waves by `rise`.
const FIELD = F([["#ffd3a1", 1000, 1040, 240, .8], ["#ffc3a8", 760, 1300, -200, .45], ["#bfe3f7", 980, -320, -320, .8], ["#ffe6bd", 700, -160, 420, .6]],
  [["#ffd3a1", 940, 300, 900, .8], ["#ffc3a8", 700, 540, -140, .45], ["#bfe3f7", 940, -340, -220, .8], ["#ffe6bd", 700, -260, 900, .6]]);
const SEA = F(250, 420), SUN = F(230, 260);
function sunrise(root) {
  const sky = aurora(root, "#fdf4e6", FIELD);
  const sun = css(el("div", "sun", null, root), { width: SUN + "px", height: SUN + "px", left: F(1500, 700) + "px" });
  // each wave is drawn wider than the frame and slides by one of its own lengths
  const wave = (y, a, len) => { let d = `M${-len} ${y}`; for (let x = -len; x < SW + len; x += len) d += `q${len / 4} ${-a} ${len / 2} 0t${len / 2} 0`; return d + `V${SEA}H${-len}z`; };
  const W3 = [["#8ccbee", 34, 20, 640, 13], ["#4aa6d9", SEA * .36, 18, 560, -10], ["#1f8ac4", SEA * .62, 15, 720, 8]];
  const sea = css(el("div", "sea", `<svg width="${SW}" height="${SEA}" viewBox="0 0 ${SW} ${SEA}">${W3.map(([c, y, a, l]) => `<path d="${wave(y, a, l)}" fill="${c}"/>`).join("")}</svg>`, root), { top: SH - SEA + "px" });
  const ps = [...sea.querySelectorAll("path")];
  return (t, rise = 1) => {
    sky(t);
    sun.style.top = SH - SEA + 20 - SUN * lerp(.2, .78, rise) + "px";
    ps.forEach((p, i) => p.setAttribute("transform", `translate(${(t * W3[i][4]) % W3[i][3]} ${Math.sin(t * .9 + i) * 4})`));
  };
}
// the gull and the wordmark, centred as one group (upright: the gull above the wordmark). land(k): 0 it is still out over
// the sea with the save in its beak, 1 it stands beside the name
function brand(root, top) {
  const G = 190, m = css(el("div", "gullbox", null, root), { top: top + F(-22, -30) + "px", width: G + "px" });
  const wm = css(el("div", "wordmark", "ChekhovsGun", root), { top: top + F(0, 170) + "px" });
  let mood = "";
  return {
    m, wm,
    center() {
      if (V) { m.style.left = (SW - G) / 2 + "px"; wm.style.left = (SW - wm.offsetWidth) / 2 + "px"; return; }
      const gx = (1920 - (G + 34 + wm.offsetWidth)) / 2; m.style.left = gx + "px"; wm.style.left = gx + G + 34 + "px";
    },
    land(t, t0, d = 0.9, after = "carry") {
      const k = prog(t, t0, d, easeOut), now = k < 0.96 ? "fly" : after;
      if (now !== mood) { mood = now; m.innerHTML = gull(now); }
      const flap = k < 0.96 ? Math.sin((t - t0) * 16) * 7 : 0, squash = 1 - 0.08 * kick(t, [t0 + d * 0.96], 0.22);
      css(m, { opacity: clamp((t - t0) / 0.12), transformOrigin: "50% 95%",
        transform: `translate(${(1 - k) * F(-620, -520)}px, ${-Math.sin(k * Math.PI) * 90 - (1 - k) * 160 + flap}px) rotate(${(1 - k) * -10}deg) scaleY(${squash})` });
    },
  };
}
// a ring round an element on screen (its client rect), `pad` outside it
function ringOn(ring, target, k, pad = 10) {
  if (!target || k <= 0) return show(ring, 0);
  const r = target.getBoundingClientRect();
  css(ring, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + 2 * pad + "px", height: r.height + 2 * pad + "px" });
  show(ring, k);
}

// ================================================================ scenes

// 1. Hook: a great video, Save → Watch later; then that list, where new saves keep burying it.
const TALK = L({ slide: ["Engineering Deep Dives", "How Vector Databases Actually Work", "Embeddings, ANN indexes, and where they fail"],
  title: "How Vector Databases Actually Work", chan: "Engineering Deep Dives", sub: "Tech talks" },
{ slide: ["工程深度讲堂", "向量数据库到底怎么工作", "嵌入、ANN 索引，以及它们在哪里失灵"], title: "向量数据库到底怎么工作", chan: "工程深度讲堂", sub: "技术分享" });
const WL_OLD = L([["Rust ownership in 20 minutes", "3 months ago"], ["Kubernetes networking, visually", "5 months ago"], ["The math behind attention", "7 months ago"],
  ["Designing data-intensive apps, ch. 5", "1 year ago"], ["CSS grid from scratch", "1 year ago"], ["Postgres indexing deep dive", "2 years ago"]],
[["20 分钟搞懂 Rust 所有权", "3 个月前"], ["图解 Kubernetes 网络", "5 个月前"], ["注意力机制背后的数学", "7 个月前"],
  ["《数据密集型应用》第 5 章", "1 年前"], ["从零学 CSS Grid", "1 年前"], ["Postgres 索引深入", "2 年前"]]);
const WL_NEW = L(["Build a compiler in a weekend", "System design: rate limiters", "Go concurrency patterns", "eBPF, explained", "WebGPU for beginners",
  "Distributed tracing 101", "Raft, animated", "SQLite internals"],
["一个周末写个编译器", "系统设计：限流器", "Go 并发模式", "eBPF 讲透", "WebGPU 入门", "分布式追踪 101", "动画演示 Raft", "SQLite 内部原理"]);
const added = when => L(`Added ${when}`, `${when}添加`);
scene("hook", CUT.hook, CUT.stage, function (root) {
  this.bg = scenePaper(root);
  this.h1 = leftHead(root, L(["You find a great video.", "You hit *save.*"], ["刷到好视频，", "先点个|*收藏。*"]), { top: 390, size: 66 });
  this.h2 = leftHead(root, L(["Then it sits in a folder", "*you never open again.*"], ["收藏从未停止，", "*学习从未开始。*"]), { top: 390, size: 66 });
  this.w = win(root, { ...F({ x: 1000, y: 150, w: 840, h: 780 }, { x: 60, y: 500, w: 960, h: 820 }), vw: 900, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.v = videoPage(this.a, 900, { pw: 852, ...TALK });
  this.menu = el("div", "menu", L('<div class="mh">Save video to…</div><div class="mi"><div class="box"></div>Watch later</div><div class="mi"><div class="box"></div>Tech talks</div><div class="mi"><div class="box"></div>Someday</div>',
    '<div class="mh">保存到…</div><div class="mi"><div class="box"></div>稍后观看</div><div class="mi"><div class="box"></div>技术分享</div><div class="mi"><div class="box"></div>有空再看</div>'), this.a);
  this.box = this.menu.querySelector(".box");
  this.b = this.w.page();
  el("div", "abs", `<div style="font:700 34px var(--text);color:#1f1f1f">${L("Watch later", "稍后观看")}</div><div style="font:400 17px var(--text);color:#6b6b6b;margin-top:4px">${L("Private", "仅自己可见")}</div>`, this.b).style.cssText += "left:24px;top:22px";
  const row = (title, when) => {
    const r = el("div", "row", `<div class="th"><b>${esc(title)}</b></div><div><div class="tt">${esc(title)}</div><div class="mt">${added(when)}</div></div>`, this.b);
    return r;
  };
  this.list = el("div", "plist abs", null, this.b);
  this.list.style.cssText += "inset:0";
  this.mine = row(TALK.title, L("just now", "刚刚"));
  this.mine.classList.add("mine");
  this.list.appendChild(this.mine);
  this.old = WL_OLD.map(([t, w]) => { const r = row(t, w); this.list.appendChild(r); return r; });
  this.fresh = WL_NEW.map(t => { const r = row(t, L("today", "今天")); this.list.appendChild(r); return r; });
  this.cur = cursor(root);
}, function (t) {
  this.bg(t);
  // upright, the first frame already says it (it is what a feed shows before anyone taps)
  this.h1.at(t, F(0.35, -0.3), W.save + 1.0);
  this.h2.at(t, W.save + 1.35);
  this.v.at(185 + t, 1445);
  // Save, then tick Watch later
  const sv = this.v.save.getBoundingClientRect(), ticked = t >= W.save + 0.47;
  css(this.menu, { left: 24 + 852 - 300 + "px", top: 20 + 479 + 72 + 48 + "px", opacity: window_(t, W.save + 0.05, W.save + 1.1, 0.15, 0.2), transform: `scale(${lerp(0.94, 1, prog(t, W.save + 0.05, 0.2))})` });
  this.box.classList.toggle("on", ticked);
  this.box.textContent = ticked ? "✓" : "";
  this.v.save.innerHTML = `${ticked ? ICON.markOn : ICON.mark} ${ticked ? L("Saved", "已收藏") : L("Save", "收藏")}`;
  const bx = this.box.getBoundingClientRect();
  this.cur.update(t, [[1.2, ...F([1560, 1040], [860, 1420])], [W.save - 0.1, sv.left + sv.width * 0.6, sv.top + sv.height * 0.55], [W.save + 0.35, bx.left + 10, bx.top + 10], [W.save + 0.85, bx.left + 60, bx.top + 90]], [W.save - 0.03, W.save + 0.45]);
  // the list: new saves land on top every 0.28 s from 4.4 s and push yours down
  const k = prog(t, W.save + 1.1, 0.25, ease);
  this.a.style.opacity = 1 - k;
  this.b.style.opacity = k;
  this.w.url(t < W.save + 1.25 ? "youtube.com/watch?v=…" : "youtube.com/playlist?list=WL");
  const pr = WL_NEW.map((_, j) => prog(t, 4.4 + j * 0.28, 0.24, ease));
  const ins = pr.reduce((a, b) => a + b, 0);
  const at = (n, p) => css(n, { top: 96 + p * 112 + "px" });
  let acc = 0;
  this.fresh.forEach((n, j) => { acc += pr[j]; at(n, ins - acc); n.style.opacity = pr[j]; });
  at(this.mine, ins);
  this.old.forEach((n, i) => at(n, i + 1 + ins));
  this.list.style.filter = `grayscale(${prog(t, 5.4, 1.0, ease)})`;
  this.list.style.opacity = 1 - 0.45 * prog(t, 5.4, 1.0, ease);
});

// 2. The play: a bookmark hangs on the wall (Codex illustration, promo/film/stage.jpg) and goes off.
// The image's bookmark (point (768, 520) of 1536×1024) is held at `at` while the view pushes in from scale `z`.
// Upright, the whole stage shows between the plate and the subtitles; the curtain's colour runs on above the image and
// the floor's below it.
const STG = F({ at: [960, 440], z: 1.25, push: 1.1 }, { at: [540, 820], z: 1.45, push: 1.05 });
scene("stage", CUT.stage, CUT.title, function (root) {
  if (V) css(el("div", "fill", null, root), { background: "linear-gradient(#feefdf 0 50%, #86401f 50% 100%)" });
  this.img = img(root, "stage.jpg");
  this.glow = css(el("div", "abs", null, root), { width: "760px", height: "760px", borderRadius: "50%", mixBlendMode: "screen",
    background: "radial-gradient(closest-side, rgba(255,214,140,.85), rgba(255,214,140,0))" });
  this.spark = el("div", "abs", null, root);
  // orange with the drawing's navy outline: each spark twice
  const three = (c, w) => `<g stroke="${c}" stroke-width="${w}" stroke-linecap="round" fill="none">${'<path pathLength="1"/>'.repeat(3)}</g>`;
  this.spark.innerHTML = `<svg class="spark" width="${SW}" height="${SH}">${three("#12283b", 32)}${three("#ffab2e", 17)}</svg>`;
  this.paths = [...this.spark.querySelectorAll("path")];
  this.plate = el("div", "plate", L('<span class="display" style="font-size:52px">A gun on the wall in Act I <span class="accent">goes off in Act III.</span></span>',
    '<span class="display" style="font-size:54px;line-height:1.3">第一幕挂着的枪，<br><span class="accent">第三幕一定会响。</span></span>'), root);
  this.plate.style.top = F(884, 250) + "px";
}, function (t) {
  const s = t - CUT.stage, [ax, ay] = STG.at;
  // a slow push in on the bookmark
  const z = STG.z * lerp(1, STG.push, clamp(s / (CUT.title - CUT.stage)));
  css(this.img, { width: 1536 * z + "px", left: ax - 768 * z + "px", top: ay - 520 * z + "px" });
  const gk = window_(t, W.gun - 0.05, CUT.title + 0.2, 0.15, 1.0);
  css(this.glow, { left: ax - 380 + "px", top: ay - 380 + "px", opacity: gk, transform: `scale(${lerp(0.7, 1.15, prog(t, W.gun - 0.05, 0.6))})` });
  // three sparks, thrown from the notch (image point (768, 645), measured)
  const ny = ay + 125 * z, u = 15 * z;
  const d = prog(t, W.gun, 0.35, easeOut), o = 1 - prog(t, CUT.title - 0.5, 0.4);
  [[0, 4, 0, 10.5], [-4.5, 3, -7.7, 8], [4.5, 3, 7.7, 8]].forEach(([x0, y0, x1, y1], i) => {
    for (const p of [this.paths[i], this.paths[i + 3]]) {
      // drawn by length, not by dashes: a dash's round cap would show before it starts
      p.setAttribute("d", `M${ax + x0 * u} ${ny + y0 * u} L${ax + lerp(x0, x1, d) * u} ${ny + lerp(y0, y1, d) * u}`);
      p.style.opacity = o * (t >= W.gun ? 1 : 0);
    }
  });
  this.plate.style.left = (SW - this.plate.offsetWidth) / 2 + "px";
  fadeUp(this.plate, s, 0.35, { dy: 20 });
});

// 3. Title.
const MOTTO = L("Just *save* it.", "你只管|*收藏。*");
scene("title", CUT.title, CUT.act1, function (root) {
  this.bg = sunrise(root);
  this.b = brand(root, F(270, 520));
  this.line = words(root, MOTTO, { size: F(100, 104), top: F(530, 960), center: true });
}, function (t) {
  const s = t - CUT.title;
  this.bg(t, prog(s, 0, 2.6, ease) * 0.6);
  this.b.center();
  this.b.land(s, 0.05);
  fadeUp(this.b.wm, s, 0.25, { dy: 30 });
  rise(this.line.ws, s, 1.0);
});

// 4. Act I: the save buttons you already click, one per site.
const SITES = L([
  ["YouTube", "How Vector Databases Actually Work", "youtube.com", ["mark", "Save"], ["markOn", "Watch later"]],
  ["Bilibili", "【硬核】一小时讲透向量检索", "bilibili.com", ["star", "收藏"], ["starOn", "已收藏"]],
  ["GitHub", "qdrant / qdrant", "github.com", ["star", "Star"], ["starOn", "Starred"]],
  ["X", "Hybrid search beats pure vectors", "x.com", ["mark", "Bookmark"], ["markOn", "Bookmarked"]],
  ["Rednote", "RAG 入门笔记：从切块到重排", "xiaohongshu.com", ["star", "收藏"], ["starOn", "已收藏"]],
], [
  ["YouTube", "向量数据库到底怎么工作", "youtube.com", ["mark", "保存"], ["markOn", "稍后观看"]],
  ["知乎", "RAG 检索效果差，问题出在哪？", "zhihu.com", ["star", "收藏"], ["starOn", "已收藏"]],
  ["GitHub", "qdrant / qdrant", "github.com", ["star", "Star"], ["starOn", "Starred"]],
  ["掘金", "混合检索实战：BM25 + 向量", "juejin.cn", ["star", "收藏"], ["starOn", "已收藏"]],
  ["CSDN", "RAG 入门笔记：从切块到重排", "csdn.net", ["star", "收藏"], ["starOn", "已收藏"]],
]);
const toastAt = () => W.sites[4] + 0.23;
scene("act1", CUT.act1, CUT.act2, function (root) {
  this.bg = scenePaper(root);
  this.act = V ? words(root, "*第一幕。*", { size: 56, top: 236, center: true }) : words(root, L("*Act I.*", "*第一幕。*"), { size: 60, left: 100, top: 290 });
  this.h = leftHead(root, L(["Save the way", "you already do."], ["照你原来的习惯，", "*点收藏就行。*"]), { top: 382, size: 76, v: { top: 330, size: 72 } });
  this.rows = SITES.map(([site, title, host], i) => {
    const r = css(el("div", "prow", `<div class="site">${site}</div><div class="what"><b>${title}</b><span>${host}</span></div><div class="save"></div>`, root),
      F({ left: "860px", top: 132 + i * 168 + "px" }, { left: "60px", top: 520 + i * 142 + "px" }));
    return { r, b: r.querySelector(".save") };
  });
  // the toast: across, under the headline; upright, where the headline was
  const box = css(el("div", "abs", null, root), { left: F(100, 180) + "px", top: F(650, 270) + "px", width: 720 / 1.6 + "px", height: 200 / 1.6 + "px", transformOrigin: "0 0", transform: "scale(1.6)" });
  this.toast = shadowLayer(box);
  this.toast.set(toastHtml(ui("已收进 ChekhovsGun"), ui("刷到相关的，我就叼回来给你")));
  this.cur = cursor(root);
}, function (t) {
  this.bg(t);
  const out = V ? toastAt() - 0.35 : null;
  rise(this.act.ws, t, CUT.act1 + 0.3, { out });
  this.h.at(t, CUT.act1 + 0.5, out);
  const pts = [];
  this.rows.forEach(({ r, b }, i) => {
    const [, , , off, on] = SITES[i], at = W.sites[i];
    fadeUp(r, t, CUT.act1 + 0.3 + i * 0.1, { dy: 30 });
    const [ic, tx] = t >= at ? on : off;
    const html = `${ICON[ic]}${tx}`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.classList.toggle("on", t >= at);
    b.style.transform = `scale(${1 + 0.08 * kick(t, [at], 0.3)})`;
    const rc = b.getBoundingClientRect();
    pts.push([at - 0.08, rc.left + rc.width * 0.5, rc.top + rc.height * 0.55]);
  });
  this.cur.update(t, [[W.sites[0] - 0.78, ...F([1380, 1070], [800, 1460])], ...pts, [W.sites[4] + 0.6, pts[4][1] + 80, pts[4][2] + F(110, 90)]], W.sites.map(s => s - 0.02));
  this.toast.host.style.opacity = prog(t, toastAt(), 0.3);
  this.toast.host.style.transform = `translateY(${(1 - prog(t, toastAt(), 0.3, easeOut)) * 14}px)`;
});

// 5. Act II: subtitles become timestamped passages, indexed inside the browser.
const SUBS = L([["16:21", "An index trades a little recall for speed."], ["16:28", "You embed the query and every chunk,"], ["16:34", "then take the nearest neighbours."],
  ["16:40", "The real failure mode of pure vector search"], ["16:44", "is exact terminology: an embedding smooths"], ["16:49", "“KV cache” into a generic phrase."]],
[["16:21", "索引用一点召回率换来速度。"], ["16:28", "把问题和每个片段都转成向量，"], ["16:34", "再取最近的几个邻居。"],
  ["16:40", "纯向量检索真正的软肋"], ["16:44", "是专有名词：嵌入会把"], ["16:49", "「KV cache」抹成泛泛的说法。"]]);
// the browser's outline: its top-left corner (the rest is laid out from it); upright, all of it at 0.9 (clear of the
// buttons down the right of the platforms' players)
const ZX = F(860, 60), ZY = F(136, 540);
scene("act2", CUT.act2, CUT.act3, function (root) {
  this.bg = scenePaper(root);
  this.act = V ? words(root, "*第二幕。*", { size: 56, top: 236, center: true }) : words(root, L("*Act II.*", "*第二幕。*"), { size: 60, left: 100, top: 290 });
  this.h = leftHead(root, L(["It indexes", "every passage."], ["它把每一段", "*都建好索引。*"]), { top: 382, size: 76, v: { top: 330, size: 72 } });
  this.chips = L(["No server", "No account", "Nothing leaves your machine"], ["不用服务器", "不用注册", "数据不出本机"]).map((s, i) =>
    css(el("div", "nochip", `<span class="x">✕</span>${s}`, root), V ? { top: "330px" } : { left: "100px", top: 650 + i * 92 + "px" }));
  // the browser's outline is sized to what it holds (measured in render, after the fonts load)
  const g = V ? css(el("div", "abs", null, root), { inset: 0, transformOrigin: `${ZX}px ${ZY}px`, transform: "scale(0.9)" }) : root;
  this.zone = css(el("div", "zone", null, g), { left: ZX + "px", top: ZY + "px", width: "980px", boxSizing: "border-box" });
  this.zl = css(el("div", "zlabel", L("Your browser", "你的浏览器"), g), { left: ZX + 40 + "px", top: ZY - 19 + "px" });
  this.src = css(el("div", "box2", L("<b>How Vector Databases Actually Work</b><span>YouTube · saved with its subtitles</span>", `<b>${TALK.title}</b><span>YouTube · 连字幕一起收藏</span>`), g),
    { left: ZX + 50 + "px", top: ZY + 50 + "px", width: "880px" });
  this.a1 = css(el("div", "arrow", null, g));
  this.subs = SUBS.map(([ts, s]) => el("div", "sub2", `<em>${ts}</em>${s}`, g));
  this.chunks = [[0, "16:21"], [3, "16:40"]].map(([i, ts]) => ({ i, box: el("div", "chunk", null, g), tag: el("div", "ctag", `${L("passage", "段落")} · ${ts}`, g) }));
  this.a2 = css(el("div", "arrow", null, g));
  this.idx = css(el("div", "box2", L('<b>Local index</b><span>IndexedDB, inside this browser</span><div class="idx"><i>Words · BM25</i><i>Meaning · vectors</i></div>',
    '<b>本地索引</b><span>IndexedDB，就在这个浏览器里</span><div class="idx"><i>字词 · BM25</i><i>语义 · 向量</i></div>'), g),
    { left: ZX + 50 + "px", width: "880px" });
}, function (t) {
  // layout: source → subtitles (two passages boxed) → index, stacked under one another
  const y1 = this.src.offsetTop + this.src.offsetHeight, LH = 46, y2 = y1 + 70;
  css(this.a1, { left: ZX + 488 + "px", top: y1 + 16 + "px", height: "34px" });
  this.subs.forEach((n, i) => css(n, { left: ZX + 80 + "px", top: y2 + i * LH + "px" }));
  this.chunks.forEach(({ i, box, tag }) => {
    css(box, { left: ZX + 62 + "px", top: y2 - 7 + i * LH + "px", width: "856px", height: 3 * LH - 4 + "px" });
    css(tag, { left: ZX + 918 - tag.offsetWidth + 12 + "px", top: y2 - 7 + i * LH - 17 + "px" });
  });
  const y3 = y2 + 6 * LH + 4;
  css(this.a2, { left: ZX + 488 + "px", top: y3 + 12 + "px", height: "34px" });
  this.idx.style.top = y3 + 62 + "px";
  this.zone.style.height = this.idx.offsetTop + this.idx.offsetHeight + 44 - ZY + "px";
  this.bg(t);
  // upright, the "no server" chips take the headline's place, in a row
  const out = V ? W.chips[0] - 0.35 : null;
  rise(this.act.ws, t, CUT.act2 + 0.3, { out });
  this.h.at(t, CUT.act2 + 0.5, out);
  if (V) {
    const ws = this.chips.map(n => n.offsetWidth), gap = 20;
    let x = (SW - ws.reduce((a, b) => a + b + gap, -gap)) / 2;
    this.chips.forEach((n, i) => { n.style.left = x + "px"; x += ws[i] + gap; });
  }
  fadeUp(this.src, t, 26.0);
  fadeUp(this.a1, t, 26.5, { dy: -10 });
  this.subs.forEach((n, i) => fadeUp(n, t, 26.8 + i * 0.2, { dy: 12 }));
  this.chunks.forEach(({ box, tag }, i) => { pop(box, t, 28.15 + i * 0.3, { from: 0.96 }); pop(tag, t, 28.25 + i * 0.3, { from: 0.6 }); });
  fadeUp(this.a2, t, 28.9, { dy: -10 });
  fadeUp(this.idx, t, 29.1);
  // "right in your browser": the browser's edge lights up
  const z = window_(t, 29.6, 40, 0.4, 0.3);
  this.zone.style.borderColor = `rgba(11,90,138,${0.3 + 0.7 * z})`;
  this.zl.style.color = z > 0.5 ? "var(--sea)" : "var(--ink-2)";
  this.chips.forEach((n, i) => fadeUp(n, t, W.chips[i], { dy: 18 }));
});

// 6. Act III: weeks later, a related video; the card speaks up; one click lands on 16:40 of the saved one.
// Upright, the page is laid out narrower and without its sidebar.
const WIN3 = F({ x: 80, y: 176, w: 1760, h: 856, vw: 1600 }, { x: 40, y: 430, w: 1000, h: 900, vw: 1100 });
const PW = F(1040, 1052);
const PAGE_A = L({ pw: PW, slide: ["Search Weekly", "Why is my retrieval so bad?", "Chunking & hybrid search, explained"],
  title: "Why is my retrieval so bad? Chunking & hybrid search, explained", chan: "Search Weekly", sub: "Retrieval, ranking, RAG", side: true },
{ pw: PW, slide: ["检索周刊", "为什么我的检索这么差？", "切块与混合检索，一次讲清"], title: "为什么我的检索这么差？切块与混合检索，一次讲清",
  chan: "检索周刊", sub: "检索、排序、RAG", side: !V });
const HEAD3 = { top: F(70, 250), size: F(62, 64) };
scene("act3", CUT.act3, CUT.post, function (root) {
  this.bg = scenePaper(root);
  const C = W.card, K = W.click;
  this.heads = [[L("*Act III.* Weeks later…", "*第三幕。*|几周后……"), 34.9, C - 0.29], [L("A card *speaks up.*", "卡片|*弹了出来。*"), C + 0.01, K - 0.47],
    [L("One click, *the exact second.*", "点一下，|*跳到那一秒。*"), K - 0.22, null]].map(([s, a, o]) => ({ h: topHead(root, s, HEAD3), a, o }));
  this.w = win(root, { ...WIN3, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.va = videoPage(this.a, WIN3.vw, PAGE_A);
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  this.card.set(cardHtml());
  this.b = this.w.page();
  this.vb = videoPage(this.b, WIN3.vw, { pw: PW, ...TALK, cap: L("The real failure mode of pure vector search is exact terminology", "纯向量检索真正的软肋是专有名词"), side: !V });
  this.ring = css(el("div", "abs", null, root), { borderRadius: "14px", border: "4px solid var(--beak)", boxShadow: "0 0 0 8px rgba(255,171,46,.28)" });
  this.cur = cursor(root);
}, function (t) {
  const C = W.card, K = W.click;
  this.bg(t);
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  this.va.at(252 + (t - CUT.act3), 1290);
  this.vb.at(1000 + Math.max(0, t - (K + 0.78)), 1445);
  const sw = prog(t, K + 0.68, 0.25, ease);
  this.a.style.opacity = this.ui.style.opacity = 1 - sw;
  this.b.style.opacity = sw;
  this.w.url(t < K + 0.68 ? "youtube.com/watch?v=…" : "youtube.com/watch?v=…&t=1000s");
  this.vb.cap.style.opacity = prog(t, K + 0.93, 0.3);
  // the card rises in; the view closes in on it, then pulls back after the click
  this.card.host.style.opacity = prog(t, C, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, C, 0.3, easeOut)) * 14}px)`;
  landOn(this.card, t, C + 0.18);
  const ch = this.card.q(".root").offsetHeight + PERCH, cx = WIN3.vw - 20 - 186, cy = this.w.vh - 20 - ch / 2;
  const mid = [WIN3.vw / 2, this.w.vh / 2];
  this.w.view(...camAt([[CUT.act3, 1, ...mid], [C + 0.21, 1, ...mid], [C + 0.86, 1.75, cx, cy], [K + 0.18, 1.75, cx, cy], [K + 0.73, 1, ...mid]], t));
  const go = this.card.q(".go").getBoundingClientRect();
  this.cur.update(t, [[K - 0.87, go.left + 260, go.top + 190], [K - 0.12, go.left + go.width * 0.5, go.top + go.height * 0.55], [K + 0.38, go.left + go.width * 0.5, go.top + go.height * 0.55]], [K]);
  ringOn(this.ring, this.vb.time, window_(t, W.second - 0.05, CUT.post, 0.25, 0.3), 12);
});

// 7. On a post: the passage scrolled to and lit; then, with an AI key, the card explains the link.
const EXPLAIN = L("This part covers why vector search needs BM25 beside it. The talk you saved 23 days ago gives the reason at 16:40: embeddings blur exact terms like “KV cache”, and keyword search fills that gap.",
  "你正在看的这段在讲为什么向量检索之外还要加 BM25。你 23 天前收藏的那期在 16:40 讲了原因：嵌入会把「KV cache」这种专有名词抹成泛泛的说法，关键词检索正好补上。");
const ARTICLE = L(`<div class="by"><div class="av"></div>Search Notes <span>@search_notes</span></div>
<h1>Hybrid search in practice</h1>
<p>Most retrieval bugs are not model bugs. They are ranking bugs: the right passage is in the index, it just never makes the top five.</p>
<h2>Two retrievers</h2>
<p>BM25 finds exact words, which is what you need for names, error codes and jargon. Vectors find paraphrases, which is what you need when the words differ.</p>
<p>Run both on every query. Each returns its own ranked list, and the two lists disagree more often than you would expect.</p>
<h2>Fusing the lists</h2>
<p><span class="tf">Reciprocal rank fusion needs no score calibration: it only looks at where each result ranks in each list, so BM25 scores and cosine similarities never have to share a scale.</span></p>
<p>Give each result 1 / (k + rank) from every list it appears in, add them up and sort. k = 60 is the usual choice.</p>
<h2>Knowing when to say nothing</h2>
<p>A confident wrong answer costs more than silence. Keep a floor on the fused score and show nothing below it.</p>`,
`<div class="by"><div class="av"></div>检索笔记 <span>知乎专栏</span></div>
<h1>混合检索实战</h1>
<p>大多数检索问题不是模型的问题，而是排序的问题：对的那一段就在索引里，只是从来进不了前五。</p>
<h2>两路检索</h2>
<p>BM25 找的是原词，人名、错误码、行话都靠它；向量找的是换了说法的同一个意思，用词不同时靠它。</p>
<p>每次查询两路都跑。各自给出一份排好序的列表，而两份列表打架的次数比你想的多。</p>
<h2>合并两份列表</h2>
<p><span class="tf">倒数排名融合（RRF）不需要校准分数：它只看每条结果在各个列表里排第几，BM25 分数和余弦相似度不必放到同一个尺度上。</span></p>
<p>每条结果在它出现的每个列表里得 1 / (k + 名次)，加起来排序；k 通常取 60。</p>
<h2>知道什么时候闭嘴</h2>
<p>自信的错误答案比沉默代价更大。给融合分数设一条底线，低于它就什么都不显示。</p>`);
const POST_URL = L("x.com/search_notes/status/…#:~:text=Reciprocal%20rank%20fusion…", "zhuanlan.zhihu.com/p/…#:~:text=倒数排名融合…");
scene("post", CUT.post, CUT.quiet, function (root) {
  this.bg = scenePaper(root);
  this.heads = [[L("On a post, it *lights up the passage.*", "文章里，它会|*高亮那一段。*"), 46.4, 49.5], [L("Your own AI key: *it explains the link.*", "填上 AI 密钥，|*它还会讲清关系。*"), 49.8, null]]
    .map(([s, a, o]) => ({ h: topHead(root, s, { top: HEAD3.top, size: F(62, 60) }), a, o }));
  this.w = win(root, { ...WIN3, url: "" });
  this.c = this.w.page();
  this.art = css(el("div", "art", ARTICLE, this.c), { top: "40px" });
  this.tf = this.art.querySelector(".tf");
  this.a = this.w.page();
  this.va = videoPage(this.a, WIN3.vw, PAGE_A);
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  // the view closes in on the card at its final height (the explanation streams in)
  this.card.set(cardHtml({ explain: EXPLAIN }));
  this.ch = this.card.q(".root").offsetHeight + PERCH;
}, function (t) {
  this.bg(t);
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  const sw = prog(t, 49.6, 0.3, ease);
  this.c.style.opacity = 1 - sw;
  this.a.style.opacity = this.ui.style.opacity = sw;
  this.w.url(t < 49.6 ? POST_URL : "youtube.com/watch?v=…");
  // scroll so the passage sits 150 px below the top (measured here: the fonts are loaded by now)
  this.c.style.transform = `translateY(${-(this.tf.offsetTop + 40 - 150) * prog(t, 46.6, 1.1, ease)}px)`;
  this.tf.style.backgroundSize = `${100 * prog(t, W.light - 0.1, 0.55, ease)}% 100%`;
  this.va.at(390 + (t - 49.6), 1290);
  const say = typed(EXPLAIN, t, 50.6, 3.3, "▍");
  this.card.set(cardHtml({ explain: t < 50.6 ? "" : say }));
  this.card.host.style.opacity = prog(t, 49.85, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, 49.85, 0.3, easeOut)) * 14}px)`;
  const cx = WIN3.vw - 20 - 186, cy = this.w.vh - 20 - this.ch / 2;
  // as close as the whole card and the gull on it allow
  const z = Math.min(1.7, this.w.vh / (this.ch + 44));
  // the article column is narrow: read it closer up
  this.w.view(...(t < 49.6 ? [F(1.3, 1.25), WIN3.vw / 2, 300] : camAt([[49.6, z - 0.12, cx, cy], [50.4, z, cx, cy]], t)));
});

// 8. When nothing fits it stays quiet: only this site's saves are candidates, and a match must clear the bar.
const LIB = L(["YouTube", "Bilibili", "GitHub", "X", "Rednote"], ["YouTube", "知乎", "GitHub", "掘金", "CSDN"]);
// upright: the page above, the library and the bar under it
const QX = F(1040, 140), QY = F({ lab: 330, stack: 404, site: 536, ring: 390, mlab: 652, meter: 720, no: 800 },
  { lab: 905, stack: 958, site: 1086, ring: 944, mlab: 1150, meter: 1214, no: 1268 });
scene("quiet", CUT.quiet, CUT.end, function (root) {
  this.bg = scenePaper(root);
  this.h = leftHead(root, L(["When nothing fits,", "*it stays quiet.*"], ["没有相关的，", "*它就不出声。*"]), { top: 92, size: 72, v: { size: 72 } });
  this.w = win(root, { ...F({ x: 100, y: 330, w: 860, h: 620 }, { x: 90, y: 470, w: 900, h: 400 }), vw: 1100, url: "youtube.com/watch?v=…" });
  this.v = videoPage(this.w.page(), 1100, L({ pw: 700, slide: ["Bread at Home", "Sourdough, start to finish", "Levain, folds and a long cold proof"],
    title: "Sourdough, start to finish", chan: "Bread at Home", sub: "Baking", side: true },
  { pw: F(700, 900), slide: ["在家烤面包", "酸面包从头到尾", "酵头、折叠和长时间冷藏发酵"], title: "酸面包从头到尾", chan: "在家烤面包", sub: "烘焙", side: !V }));
  const X = QX;
  this.lab = css(el("div", "mlab", L("Your saves, by site", "你的收藏，按网站分"), root), { left: X + "px", top: QY.lab + "px" });
  this.stacks = LIB.map((s, i) => {
    const x = X + i * 165;
    const st = css(el("div", "stack", "<i style='top:0'></i><i style='top:26px'></i><i style='top:52px'></i><i style='top:78px'></i>", root), { left: x + "px", top: QY.stack + "px" });
    const lb = css(el("div", "site3", s, root), { left: x + "px", top: QY.site + "px" });
    return { st, lb };
  });
  this.ring = css(el("div", "abs", null, root), { left: X - 12 + "px", top: QY.ring + "px", width: "164px", height: "196px", borderRadius: "18px", border: "4px solid var(--beak)",
    boxShadow: "0 0 0 8px rgba(255,171,46,.24)" });
  this.mlab = css(el("div", "mlab", L("How well the best one matches", "最像的那条有多像"), root), { left: X + "px", top: QY.mlab + "px" });
  this.meter = css(el("div", "meter", '<div class="v"></div><div class="tick"></div>', root), { left: X + "px", top: QY.meter + "px", width: "800px" });
  this.meter.querySelector(".tick").style.left = "46%";
  this.mv = this.meter.querySelector(".v");
  this.no = css(el("div", "mlab", L("Below the bar: no card.", "不到门槛：不弹卡片。"), root), { left: X + 112 + "px", top: QY.no + "px", color: "var(--accent)", fontSize: "36px" });
  // the gull keeps listening, beak shut
  this.hush = css(el("div", "gullbox", gull("calm"), root), { left: X + "px", top: QY.no - 38 + "px", width: "92px" });
}, function (t) {
  this.bg(t);
  this.h.at(t, CUT.quiet + 0.3);
  fadeUp(this.w.n, t, CUT.quiet + 0.1, { dy: 30 });
  this.v.at(611 + (t - CUT.quiet), 1530);
  fadeUp(this.lab, t, W.sameSite - 1.6);
  const dim = prog(t, W.sameSite, 0.4, ease);
  this.stacks.forEach(({ st, lb }, i) => {
    fadeUp(st, t, W.sameSite - 1.5 + i * 0.08, { dy: 18 });
    fadeUp(lb, t, W.sameSite - 1.45 + i * 0.08, { dy: 18 });
    if (i && t >= W.sameSite) { st.style.opacity = lb.style.opacity = 1 - 0.75 * dim; }
  });
  show(this.ring, window_(t, W.sameSite, CUT.end, 0.3, 0.3));
  fadeUp(this.mlab, t, W.match - 0.1);
  fadeUp(this.meter, t, W.match);
  this.mv.style.width = 22 * prog(t, W.match + 0.2, 0.7, ease) + "%";
  fadeUp(this.no, t, W.match + 1.0);
  fadeUp(this.hush, t, W.match + 1.0);
});

// 9. End card.
scene("end", CUT.end, END, function (root) {
  this.bg = sunrise(root);
  this.b = brand(root, F(170, 380));
  this.line = words(root, MOTTO, { size: F(96, 100), top: F(400, 780), center: true });
  this.m1 = css(el("div", "meta", L("Free and open source · for Chrome and Edge", "免费开源 · 支持 Chrome 和 Edge"), root), { top: F(590, 985) + "px" });
  this.m2 = css(el("div", "meta mono", L("github.com/JaspinXu/ChekhovsGun", "GitHub 搜 ChekhovsGun"), root), { top: F(656, 1055) + "px" });
}, function (t) {
  const s = t - CUT.end;
  this.bg(t, 0.6 + 0.4 * prog(s, 0, 5, ease));
  this.b.center();
  this.b.land(s, 0.1, 0.9, "happy");
  fadeUp(this.b.wm, s, 0.3, { dy: 30 });
  rise(this.line.ws, s, 1.75);
  fadeUp(this.m1, s, 2.85, { dy: 20 });
  fadeUp(this.m2, s, 3.6, { dy: 20 });
});

// ================================================================ the cover (?cover=WxH): the promise and the card
// Douyin 1080×1920 (its grid shows the middle 3:4, so the cover is centred), Xiaohongshu 1080×1440, Bilibili 1920×1080
// and 1280×960. Wide sizes put the words left of the card; the rest stack them.
scene("cover", 0, 1, function (root) {
  const wide = SW / SH > 1.5, u = Math.min(SW / (wide ? 1920 : 1080), SH / (wide ? 1080 : 1240));
  aurora(root, "#fdf4e6", [["#ffd3a1", SW * .85, SW * .5, SH * .4, .8], ["#ffc3a8", SW * .6, SW * .6, -SH * .25, .45],
    ["#bfe3f7", SW * .85, -SW * .3, -SH * .25, .8], ["#ffe6bd", SW * .6, -SW * .2, SH * .6, .6]]);
  const brandRow = css(el("div", "abs coverbrand", `<span class="mark">${gull("carry")}</span><b>ChekhovsGun</b>`, root), { fontSize: 50 * u + "px" });
  const size = (wide ? 116 : 108) * u;
  const title = css(el("div", "abs covertitle display", L("Saved it.<br>Never <span class=\"accent\">opened it?</span>", "收藏从未停止，<br>学习从未<span class=\"accent\">开始？</span>"), root), { fontSize: size + "px" });
  const tag = css(el("div", "abs covertag", L("Free · Chrome and Edge · Just save it", "你只管收藏，它在你刷到相关内容时提醒你"), root), { fontSize: 34 * u + "px" });
  // the card, scaled up: its own CSS puts it 20 px in from the box's bottom-right
  const cw = 412, ch0 = 600;
  const box = css(el("div", "abs", null, root), { width: cw + "px", height: ch0 + "px", transformOrigin: "0 0" });
  const card = shadowLayer(box);
  card.set(cardHtml());
  const ch = card.q(".root").offsetHeight + 40 + PERCH;
  box.style.height = ch + "px";
  const tw = wide ? SW * 0.5 : SW - 140 * u;
  title.style.fontSize = Math.min(size * 1.15, (size * tw) / title.offsetWidth) + "px";
  const gap = 44 * u;
  if (wide) {
    const sc = Math.min((SH * 0.78) / ch, (SW * 0.36) / cw), x = 100 * u;
    const colH = brandRow.offsetHeight + title.offsetHeight + tag.offsetHeight + 2 * gap;
    let y = (SH - colH) / 2;
    for (const [nd, g] of [[brandRow, gap], [title, gap], [tag, 0]]) { css(nd, { left: x + "px", top: y + "px" }); y += nd.offsetHeight + g; }
    css(box, { left: SW - cw * sc - 90 * u + "px", top: (SH - ch * sc) / 2 + "px", transform: `scale(${sc})` });
  } else {
    const fixed = brandRow.offsetHeight + title.offsetHeight + tag.offsetHeight + 3 * gap;
    const sc = Math.min((SH - 160 * u - fixed) / ch, (SW - 200 * u) / cw);
    let y = (SH - (fixed + ch * sc)) / 2;
    for (const [nd, g] of [[brandRow, gap], [title, gap]]) { css(nd, { left: (SW - nd.offsetWidth) / 2 + "px", top: y + "px" }); y += nd.offsetHeight + g; }
    css(box, { left: (SW - cw * sc) / 2 + "px", top: y + "px", transform: `scale(${sc})` });
    css(tag, { left: (SW - tag.offsetWidth) / 2 + "px", top: y + ch * sc + gap + "px" });
  }
}, function () {});

// ================================================================ the film
runFilm({
  end: END,
  fadeIds: new Set(["title", "act1", "act2", "act3", "post", "quiet", "end"]),
  load: async () => {
    const src = await (await fetch("/extension/content.js")).text();
    CARD_CSS = /const CSS = `([\s\S]*?)`;/.exec(src)[1];
    if (!ZH) return;
    TIMING = await (await fetch("../voice/zh/timing.json")).json();
    const at = (k, p) => sayAt(NARR, k, p);
    W = { save: at("c01", "收藏"), gun: at("c03", "响"), sites: SITES.map(s => at("c05", s[0])), card: at("c10", "卡片"), click: at("c10", "点一下"),
      second: at("c10", "那一秒"), light: at("c11", "高亮"), quiet: at("c13", "不出声"), sameSite: at("c13", "同一个网站"), match: at("c13", "对得上"),
      chips: [at("c08", "服务器") - 0.35, at("c08", "注册") - 0.3, at("c08", "数据") - 0.2] };
  },
  subs: () => (ZH ? cuesFrom(NARR, 14) : []),
  timeline: () => {
    const r3 = x => +x.toFixed(3);
    const track = "inspiring-happy-acoustic-folk.mp3";
    return {
      music: [{ file: track, at: 0, from: TRACK0, len: r3(bar(28)), fadeIn: 0.01, fadeOut: 0.04 },
        { file: track, at: r3(bar(28)), from: r3(TRACK0 + bar(52)), len: r3(END - bar(28)), fadeIn: 0.01, fadeOut: 0.3 }],
      ending: { finale: r3(END - 0.7), fin: r3(END - 0.7), end: r3(END), dip: 0 },
      voices: NARR.map(([k, at]) => ({ file: L(`voice/${k}.wav`, `voice/zh/${k}.mp3`), at, rms_db: -11.5, af: "deesser=i=0.5" })),
      duck: NARR.map(([k, at]) => ({ from: r3(at - 0.1), to: r3(at + ndur(k) - 0.15), db: -8 })),
      whooshes: [CUT.stage, CUT.title, CUT.act1, CUT.act2, CUT.act3, CUT.post, CUT.quiet, CUT.end].map(r3),
      clicks: [W.save, W.save + 0.45, W.click, ...W.sites].map(r3),
      pops: [W.card, 49.85, 28.15, 28.45].map(r3),
      chimes: [toastAt(), W.light, W.second].map(r3),
      sparkles: [W.gun, CUT.title + 0.1, CUT.end + 0.15].map(r3),
      // written into the mp4: the platforms ask that AI-made content say so
      comment: L("Contains AI-generated content: the narration is a synthetic voice and the stage illustration was drawn with AI.",
        "本视频含 AI 生成内容：旁白为 AI 合成语音，舞台插画由 AI 绘制。"),
    };
  },
});
