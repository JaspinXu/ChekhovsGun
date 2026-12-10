// ChekhovsGun: the promo film (1920×1080, 30 fps, 1:15). The card and the save toast are the extension's own: their CSS is
// read from extension/content.js at load and they sit in a shadow root, as on a real page. The sites around them are
// drawn plainly, not copied. Every cut sits on a bar of the music ("Inspiring Happy Acoustic Folk", 104 BPM).

// ---------------------------------------------------------------- music grid
const BAR = 2.30768, TRACK0 = 0.0616;
const bar = n => n * BAR;
const CUT = { hook: 0, stage: bar(3), title: bar(5), act1: bar(7), act2: bar(11), act3: bar(15), post: bar(20), quiet: bar(24), end: bar(28) };
// The end card plays the track's last phrase (from its bar 52) and the decay of its last chord.
const END = +(bar(28) + 10.54).toFixed(3);

// ---------------------------------------------------------------- narration (Kokoro-82M af_heart; promo/voice)
const NARR = [["c01", 0.6], ["c02", 3.5], ["c03", 7.25], ["c04", 12.1], ["c05", 16.5], ["c06", 23.7], ["c07", 25.8], ["c08", 31.1],
  ["c09", 35.0], ["c10", 38.6], ["c11", 46.5], ["c12", 50.0], ["c13", 55.8], ["c14", 65.4]];
const NDUR = { c01: 2.11, c02: 2.6, c03: 3.65, c04: 2.69, c05: 6.82, c06: 1.21, c07: 4.81, c08: 2.96, c09: 3.13, c10: 5.78, c11: 2.75, c12: 4.19, c13: 6.61, c14: 4.06 };
// word times inside the lines (faster-whisper), as film times
const W = { save: 2.25, gun: 9.62, yt: 20.38, bili: 21.04, gh: 21.74, x: 22.15, red: 22.72, card: 38.74, click: 41.62, second: 42.88, light: 48.05,
  quiet: 57.1, sameSite: 59.9, match: 60.9 };

// ---------------------------------------------------------------- the extension's card
let CARD_CSS = "";
const NO_MOTION = "*,*::before,*::after{animation:none!important;transition:none!important}";
// A layer the size of its parent holding the extension's markup in a shadow root; the card's `position: fixed` puts it
// in this layer's bottom-right corner, as the real one sits in the viewport's.
function shadowLayer(parent) {
  const host = css(el("div", "abs", null, parent), { inset: 0 });
  const root = host.attachShadow({ mode: "open" });
  let last = "";
  return {
    host, root,
    set(html) { if (html !== last) { last = html; root.innerHTML = `<style>${CARD_CSS}${NO_MOTION}</style>${html}`; } },
    q: s => root.querySelector(s),
  };
}
// extension/content.js render(): the same classes and order
const SAVED = { title: "How Vector Databases Actually Work", src: "YouTube", author: "Engineering Deep Dives", when: "23 天前收藏",
  quote: "The real failure mode of pure vector search is <mark>exact terminology</mark>: an embedding smooths “KV cache” into a generic phrase…", go: "跳到 16:40" };
function cardHtml({ explain = null } = {}) {
  const i = SAVED;
  const ex = explain == null ? "" : `<div class="explain"><p class="who">AI 讲解</p><p class="say${explain ? "" : " wait"}">${explain || "正在想…"}</p></div>`;
  return `<section class="root"><header><button class="toggle"><span class="mark"></span><span class="brand">你收藏过 1 条相关的</span></button>` +
    `<button class="iconbtn">×</button></header><div class="body">${ex}<div class="item"><p class="t"><a>${i.title}</a></p>` +
    `<div class="meta"><span class="src">${i.src}</span><span>${i.author}</span><span>${i.when}</span></div><p class="quote">${i.quote}</p>` +
    `<div class="actions"><a class="go">${i.go}</a><button class="btn digest">学完了</button><button class="linkish unrelated">不相关</button></div></div></div>` +
    `<div class="foot"><button class="linkish">这个页面不再提醒</button><span class="spacer"></span><button class="linkish">收藏库</button></div></section>`;
}
const toastHtml = (head, lede) => `<div class="toast" style="left:0;right:auto;bottom:0"><span class="mark"></span><div><div class="head">${head}</div><div class="lede">${lede}</div></div></div>`;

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
// the README's mark: a bookmark whose notch throws three sparks (scripts/readme_figures/style.py)
const MARK = '<svg viewBox="0 0 32 32"><path d="M8 3h13a2 2 0 0 1 2 2v19l-8.5-5.5L6 24V5a2 2 0 0 1 2-2z" fill="none" stroke="#C8452A" stroke-width="2.2" stroke-linejoin="round"/><path d="M14.5 22.5v6.5M10 21.5l-3.2 5M19 21.5l3.2 5" fill="none" stroke="#C8452A" stroke-width="2.2" stroke-linecap="round"/></svg>';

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
  el("div", "pill", `${ICON.like} Like`, pills);
  el("div", "pill", `${ICON.share} Share`, pills);
  const save = el("div", "pill", `${ICON.mark} Save`, pills);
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
function leftHead(root, lines, { left = 100, top = 300, size = 76, gap = 1.12 } = {}) {
  const a = words(root, lines[0], { size, left, top });
  const b = words(root, lines[1], { size, left, top: top + size * gap });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); rise(b.ws, t, t0 + 0.12 + 0.07 * a.ws.length, { out }); } };
}
function topHead(root, text, { top = 70, size = 62 } = {}) {
  const a = words(root, text, { size, top, center: true });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); } };
}
const scenePaper = (root, washes = [["#f2c9a3", 760, 1250, -260, .28], ["#e9d9a6", 700, -260, 620, .26]]) => paper(root, "#F6F3EC", "rgba(60,45,20,.10)", washes);
const FIELD = [["#f4c9a8", 940, -280, -320, .55], ["#f0d79a", 860, 1280, 500, .5], ["#e8b4a0", 700, 1240, -360, .38], ["#d6e2c4", 620, -200, 620, .32]];
// the mark and the wordmark, centred as one group
function brand(root, top) {
  const m = css(el("div", "abs mark", MARK, root), { top: top + 10 + "px", width: "150px", height: "150px" });
  const wm = css(el("div", "wordmark", "ChekhovsGun", root), { top: top + "px" });
  return { m, wm, center() { const gx = (1920 - (150 + 30 + wm.offsetWidth)) / 2; m.style.left = gx + "px"; wm.style.left = gx + 180 + "px"; } };
}
// a ring round an element on screen (its client rect), `pad` outside it
function ringOn(ring, target, k, pad = 10) {
  if (!target || k <= 0) return show(ring, 0);
  const r = target.getBoundingClientRect();
  css(ring, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + 2 * pad + "px", height: r.height + 2 * pad + "px" });
  show(ring, k);
}
const center = n => n.getBoundingClientRect();

// ================================================================ scenes

// 1. Hook: a great video, Save → Watch later; then that list, where new saves keep burying it.
const WL_OLD = [["Rust ownership in 20 minutes", "3 months ago"], ["Kubernetes networking, visually", "5 months ago"], ["The math behind attention", "7 months ago"],
  ["Designing data-intensive apps, ch. 5", "1 year ago"], ["CSS grid from scratch", "1 year ago"], ["Postgres indexing deep dive", "2 years ago"]];
const WL_NEW = ["Build a compiler in a weekend", "System design: rate limiters", "Go concurrency patterns", "eBPF, explained", "WebGPU for beginners",
  "Distributed tracing 101", "Raft, animated", "SQLite internals"];
scene("hook", CUT.hook, CUT.stage, function (root) {
  this.bg = scenePaper(root);
  this.h1 = leftHead(root, ["You find a great video.", "You hit *save.*"], { top: 390, size: 66 });
  this.h2 = leftHead(root, ["Then it sits in a folder", "*you never open again.*"], { top: 390, size: 66 });
  this.w = win(root, { x: 1000, y: 150, w: 840, h: 780, vw: 900, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.v = videoPage(this.a, 900, { pw: 852, slide: ["Engineering Deep Dives", "How Vector Databases Actually Work", "Embeddings, ANN indexes, and where they fail"],
    title: "How Vector Databases Actually Work", chan: "Engineering Deep Dives", sub: "Tech talks" });
  this.menu = el("div", "menu", '<div class="mh">Save video to…</div><div class="mi"><div class="box"></div>Watch later</div><div class="mi"><div class="box"></div>Tech talks</div><div class="mi"><div class="box"></div>Someday</div>', this.a);
  this.box = this.menu.querySelector(".box");
  this.b = this.w.page();
  el("div", "abs", '<div style="font:700 34px var(--text);color:#1f1f1f">Watch later</div><div style="font:400 17px var(--text);color:#6b6b6b;margin-top:4px">Private</div>', this.b).style.cssText += "left:24px;top:22px";
  const row = (title, when) => {
    const r = el("div", "row", `<div class="th"><b>${esc(title)}</b></div><div><div class="tt">${esc(title)}</div><div class="mt">Added ${when}</div></div>`, this.b);
    return r;
  };
  this.list = el("div", "plist abs", null, this.b);
  this.list.style.cssText += "inset:0";
  this.mine = row("How Vector Databases Actually Work", "just now");
  this.mine.classList.add("mine");
  this.list.appendChild(this.mine);
  this.old = WL_OLD.map(([t, w]) => { const r = row(t, w); this.list.appendChild(r); return r; });
  this.fresh = WL_NEW.map(t => { const r = row(t, "today"); this.list.appendChild(r); return r; });
  this.cur = cursor(root);
}, function (t) {
  this.bg(t);
  this.h1.at(t, 0.35, 3.25);
  this.h2.at(t, 3.6);
  this.v.at(185 + t, 1445);
  // Save, then tick Watch later
  const sv = this.v.save.getBoundingClientRect();
  css(this.menu, { left: 24 + 852 - 300 + "px", top: 20 + 479 + 72 + 48 + "px", opacity: window_(t, 2.3, 3.35, 0.15, 0.2), transform: `scale(${lerp(0.94, 1, prog(t, 2.3, 0.2))})` });
  this.box.classList.toggle("on", t >= 2.72);
  this.box.textContent = t >= 2.72 ? "✓" : "";
  this.v.save.innerHTML = `${t >= 2.72 ? ICON.markOn : ICON.mark} ${t >= 2.72 ? "Saved" : "Save"}`;
  const bx = this.box.getBoundingClientRect();
  this.cur.update(t, [[1.2, 1560, 1040], [2.15, sv.left + sv.width * 0.6, sv.top + sv.height * 0.55], [2.6, bx.left + 10, bx.top + 10], [3.1, bx.left + 60, bx.top + 90]], [W.save - 0.03, 2.7]);
  // the list: new saves land on top every 0.28 s from 4.4 s and push yours down
  const k = prog(t, 3.35, 0.25, ease);
  this.a.style.opacity = 1 - k;
  this.b.style.opacity = k;
  this.w.url(t < 3.5 ? "youtube.com/watch?v=…" : "youtube.com/playlist?list=WL");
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
scene("stage", CUT.stage, CUT.title, function (root) {
  this.img = img(root, "stage.jpg");
  this.glow = css(el("div", "abs", null, root), { width: "760px", height: "760px", borderRadius: "50%", mixBlendMode: "screen",
    background: "radial-gradient(closest-side, rgba(255,214,140,.85), rgba(255,214,140,0))" });
  this.spark = el("div", "abs", null, root);
  this.spark.innerHTML = '<svg class="spark" width="1920" height="1080"><g stroke="#C8452A" stroke-width="15" stroke-linecap="round" fill="none"><path pathLength="1"/><path pathLength="1"/><path pathLength="1"/></g></svg>';
  this.paths = [...this.spark.querySelectorAll("path")];
  this.plate = el("div", "plate", '<span class="display" style="font-size:52px">A gun on the wall in Act I <span class="accent">goes off in Act III.</span></span>', root);
  this.plate.style.top = "884px";
}, function (t) {
  const s = t - CUT.stage;
  // a slow push in on the bookmark: image point (768, 520) stays at (960, 440)
  const z = 1.25 * lerp(1, 1.1, clamp(s / (CUT.title - CUT.stage)));
  css(this.img, { width: 1536 * z + "px", left: 960 - 768 * z + "px", top: 440 - 520 * z + "px" });
  const gk = window_(t, W.gun - 0.05, CUT.title + 0.2, 0.15, 1.0);
  css(this.glow, { left: 960 - 380 + "px", top: 440 - 380 + "px", opacity: gk, transform: `scale(${lerp(0.7, 1.15, prog(t, W.gun - 0.05, 0.6))})` });
  // the README mark's three sparks, thrown from the notch (image point (768, 643), measured)
  const ny = 440 + 123 * z, u = 15 * z;
  const d = prog(t, W.gun, 0.35, easeOut), o = 1 - prog(t, CUT.title - 0.5, 0.4);
  [[0, 4, 0, 10.5], [-4.5, 3, -7.7, 8], [4.5, 3, 7.7, 8]].forEach(([x0, y0, x1, y1], i) => {
    const p = this.paths[i];
    p.setAttribute("d", `M${960 + x0 * u} ${ny + y0 * u} L${960 + x1 * u} ${ny + y1 * u}`);
    p.style.strokeDasharray = "1";
    p.style.strokeDashoffset = 1 - d;
    p.style.opacity = o * (t >= W.gun ? 1 : 0);
  });
  this.plate.style.left = (1920 - this.plate.offsetWidth) / 2 + "px";
  fadeUp(this.plate, s, 0.35, { dy: 20 });
});

// 3. Title.
scene("title", CUT.title, CUT.act1, function (root) {
  this.bg = aurora(root, "#F7F3EA", FIELD);
  this.b = brand(root, 320);
  this.line = words(root, "Just *save* it.", { size: 100, top: 585, center: true });
}, function (t) {
  const s = t - CUT.title;
  this.bg(t);
  this.b.center();
  pop(this.b.m, s, 0.1, { from: 0.4 });
  fadeUp(this.b.wm, s, 0.25, { dy: 30 });
  rise(this.line.ws, s, 1.0);
});

// 4. Act I: the save buttons you already click, one per site.
const SITES = [
  ["YouTube", "How Vector Databases Actually Work", "youtube.com", ["mark", "Save"], ["markOn", "Watch later"], W.yt],
  ["Bilibili", "【硬核】一小时讲透向量检索", "bilibili.com", ["star", "收藏"], ["starOn", "已收藏"], W.bili],
  ["GitHub", "qdrant / qdrant", "github.com", ["star", "Star"], ["starOn", "Starred"], W.gh],
  ["X", "Hybrid search beats pure vectors. Here's why", "x.com", ["mark", "Bookmark"], ["markOn", "Bookmarked"], W.x],
  ["Rednote", "RAG 入门笔记：从切块到重排", "xiaohongshu.com", ["star", "收藏"], ["starOn", "已收藏"], W.red],
];
scene("act1", CUT.act1, CUT.act2, function (root) {
  this.bg = scenePaper(root);
  this.act = words(root, "*Act I.*", { size: 60, left: 100, top: 290 });
  this.h = leftHead(root, ["Save the way", "you already do."], { top: 382, size: 76 });
  this.rows = SITES.map(([site, title, host], i) => {
    const r = css(el("div", "prow", `<div class="site">${site}</div><div class="what"><b>${title}</b><span>${host}</span></div><div class="save"></div>`, root),
      { left: "860px", top: 132 + i * 168 + "px" });
    return { r, b: r.querySelector(".save") };
  });
  const box = css(el("div", "abs", null, root), { left: "100px", top: "650px", width: 720 / 1.6 + "px", height: 200 / 1.6 + "px", transformOrigin: "0 0", transform: "scale(1.6)" });
  this.toast = shadowLayer(box);
  this.toast.set(toastHtml("已收进 ChekhovsGun", "RAG 入门笔记：从切块到重排 · 之后刷到相关内容会提醒你"));
  this.cur = cursor(root);
}, function (t) {
  this.bg(t);
  rise(this.act.ws, t, CUT.act1 + 0.3);
  this.h.at(t, CUT.act1 + 0.5);
  const pts = [];
  this.rows.forEach(({ r, b }, i) => {
    const [, , , off, on, at] = SITES[i];
    fadeUp(r, t, CUT.act1 + 0.3 + i * 0.1, { dy: 30 });
    const [ic, tx] = t >= at ? on : off;
    const html = `${ICON[ic]}${tx}`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.classList.toggle("on", t >= at);
    b.style.transform = `scale(${1 + 0.08 * kick(t, [at], 0.3)})`;
    const rc = b.getBoundingClientRect();
    pts.push([at - 0.08, rc.left + rc.width * 0.5, rc.top + rc.height * 0.55]);
  });
  this.cur.update(t, [[19.6, 1380, 1070], ...pts, [W.red + 0.6, pts[4][1] + 80, pts[4][2] + 110]], SITES.map(s => s[5] - 0.02));
  this.toast.host.style.opacity = prog(t, 22.95, 0.3);
  this.toast.host.style.transform = `translateY(${(1 - prog(t, 22.95, 0.3, easeOut)) * 14}px)`;
});

// 5. Act II: subtitles become timestamped passages, indexed inside the browser.
const SUBS = [["16:21", "An index trades a little recall for speed."], ["16:28", "You embed the query and every chunk,"], ["16:34", "then take the nearest neighbours."],
  ["16:40", "The real failure mode of pure vector search"], ["16:44", "is exact terminology: an embedding smooths"], ["16:49", "“KV cache” into a generic phrase."]];
scene("act2", CUT.act2, CUT.act3, function (root) {
  this.bg = scenePaper(root);
  this.act = words(root, "*Act II.*", { size: 60, left: 100, top: 290 });
  this.h = leftHead(root, ["It indexes", "every passage."], { top: 382, size: 76 });
  this.chips = ["No server", "No account", "Nothing leaves your machine"].map((s, i) =>
    css(el("div", "nochip", `<span class="x">✕</span>${s}`, root), { left: "100px", top: 650 + i * 92 + "px" }));
  // the browser's outline is sized to what it holds (measured in render, after the fonts load)
  this.zone = css(el("div", "zone", null, root), { left: "860px", top: "136px", width: "980px", boxSizing: "border-box" });
  this.zl = css(el("div", "zlabel", "Your browser", root), { left: "900px", top: "117px" });
  this.src = css(el("div", "box2", "<b>How Vector Databases Actually Work</b><span>YouTube · saved with its subtitles</span>", root), { left: "910px", top: "186px", width: "880px" });
  this.a1 = css(el("div", "arrow", null, root));
  this.subs = SUBS.map(([ts, s]) => el("div", "sub2", `<em>${ts}</em>${s}`, root));
  this.chunks = [[0, "passage · 16:21"], [3, "passage · 16:40"]].map(([i, tag]) => ({ i, box: el("div", "chunk", null, root), tag: el("div", "ctag", tag, root) }));
  this.a2 = css(el("div", "arrow", null, root));
  this.idx = css(el("div", "box2", '<b>Local index</b><span>IndexedDB, inside this browser</span><div class="idx"><i>Words · BM25</i><i>Meaning · vectors</i></div>', root),
    { left: "910px", width: "880px" });
}, function (t) {
  // layout: source → subtitles (two passages boxed) → index, stacked under one another
  const y1 = this.src.offsetTop + this.src.offsetHeight, LH = 46, y2 = y1 + 70;
  css(this.a1, { left: "1348px", top: y1 + 16 + "px", height: "34px" });
  this.subs.forEach((n, i) => css(n, { left: "940px", top: y2 + i * LH + "px" }));
  this.chunks.forEach(({ i, box, tag }) => {
    css(box, { left: "922px", top: y2 - 7 + i * LH + "px", width: "856px", height: 3 * LH - 4 + "px" });
    css(tag, { left: 1778 - tag.offsetWidth + 12 + "px", top: y2 - 7 + i * LH - 17 + "px" });
  });
  const y3 = y2 + 6 * LH + 4;
  css(this.a2, { left: "1348px", top: y3 + 12 + "px", height: "34px" });
  this.idx.style.top = y3 + 62 + "px";
  this.zone.style.height = this.idx.offsetTop + this.idx.offsetHeight + 44 - 136 + "px";
  this.bg(t);
  rise(this.act.ws, t, CUT.act2 + 0.3);
  this.h.at(t, CUT.act2 + 0.5);
  fadeUp(this.src, t, 26.0);
  fadeUp(this.a1, t, 26.5, { dy: -10 });
  this.subs.forEach((n, i) => fadeUp(n, t, 26.8 + i * 0.2, { dy: 12 }));
  this.chunks.forEach(({ box, tag }, i) => { pop(box, t, 28.15 + i * 0.3, { from: 0.96 }); pop(tag, t, 28.25 + i * 0.3, { from: 0.6 }); });
  fadeUp(this.a2, t, 28.9, { dy: -10 });
  fadeUp(this.idx, t, 29.1);
  // "right in your browser": the browser's edge lights up
  const z = window_(t, 29.6, 40, 0.4, 0.3);
  this.zone.style.borderColor = `rgba(200,69,42,${0.25 + 0.65 * z})`;
  this.zl.style.color = z > 0.5 ? "var(--rust)" : "var(--ink-2)";
  this.chips.forEach((n, i) => fadeUp(n, t, [31.2, 31.85, 32.55][i], { dy: 18 }));
});

// 6. Act III: weeks later, a related video; the card speaks up; one click lands on 16:40 of the saved one.
const WIN3 = { x: 80, y: 176, w: 1760, h: 856, vw: 1600 };
const PAGE_A = { pw: 1040, slide: ["Search Weekly", "Why is my retrieval so bad?", "Chunking & hybrid search, explained"],
  title: "Why is my retrieval so bad? Chunking & hybrid search, explained", chan: "Search Weekly", sub: "Retrieval, ranking, RAG", side: true };
scene("act3", CUT.act3, CUT.post, function (root) {
  this.bg = scenePaper(root);
  this.heads = [["*Act III.* Weeks later…", 34.9, 38.45], ["A card *speaks up.*", 38.75, 41.15], ["One click, *the exact second.*", 41.4, null]].map(([s, a, o]) => ({ h: topHead(root, s), a, o }));
  this.w = win(root, { ...WIN3, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.va = videoPage(this.a, 1600, PAGE_A);
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  this.card.set(cardHtml());
  this.b = this.w.page();
  this.vb = videoPage(this.b, 1600, { pw: 1040, slide: ["Engineering Deep Dives", "How Vector Databases Actually Work", "Embeddings, ANN indexes, and where they fail"],
    cap: "The real failure mode of pure vector search is exact terminology", title: "How Vector Databases Actually Work", chan: "Engineering Deep Dives", sub: "Tech talks", side: true });
  this.ring = css(el("div", "abs", null, root), { borderRadius: "14px", border: "4px solid var(--rust)", boxShadow: "0 0 0 8px rgba(200,69,42,.16)" });
  this.cur = cursor(root);
}, function (t) {
  this.bg(t);
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  this.va.at(252 + (t - CUT.act3), 1290);
  this.vb.at(1000 + Math.max(0, t - 42.4), 1445);
  const sw = prog(t, 42.3, 0.25, ease);
  this.a.style.opacity = this.ui.style.opacity = 1 - sw;
  this.b.style.opacity = sw;
  this.w.url(t < 42.3 ? "youtube.com/watch?v=…" : "youtube.com/watch?v=…&t=1000s");
  this.vb.cap.style.opacity = prog(t, 42.55, 0.3);
  // the card rises in; the view closes in on it, then pulls back after the click
  this.card.host.style.opacity = prog(t, W.card, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, W.card, 0.3, easeOut)) * 14}px)`;
  const ch = this.card.q(".root").offsetHeight, cx = 1600 - 20 - 186, cy = this.w.vh - 20 - ch / 2;
  const mid = [800, this.w.vh / 2];
  this.w.view(...camAt([[CUT.act3, 1, ...mid], [38.95, 1, ...mid], [39.6, 1.75, cx, cy], [41.8, 1.75, cx, cy], [42.35, 1, ...mid]], t));
  const go = this.card.q(".go").getBoundingClientRect();
  this.cur.update(t, [[40.75, go.left + 260, go.top + 190], [41.5, go.left + go.width * 0.5, go.top + go.height * 0.55], [42.0, go.left + go.width * 0.5, go.top + go.height * 0.55]], [W.click]);
  ringOn(this.ring, this.vb.time, window_(t, W.second - 0.05, CUT.post, 0.25, 0.3), 12);
});

// 7. On a post: the passage scrolled to and lit; then, with an AI key, the card explains the link.
const EXPLAIN = "你正在看的这段在讲为什么向量检索之外还要加 BM25。你 23 天前收藏的那期在 16:40 讲了原因：嵌入会把「KV cache」这种专有名词抹成泛泛的说法，关键词检索正好补上。";
const ARTICLE = `<div class="by"><div class="av"></div>Search Notes <span>@search_notes</span></div>
<h1>Hybrid search in practice</h1>
<p>Most retrieval bugs are not model bugs. They are ranking bugs: the right passage is in the index, it just never makes the top five.</p>
<h2>Two retrievers</h2>
<p>BM25 finds exact words, which is what you need for names, error codes and jargon. Vectors find paraphrases, which is what you need when the words differ.</p>
<p>Run both on every query. Each returns its own ranked list, and the two lists disagree more often than you would expect.</p>
<h2>Fusing the lists</h2>
<p><span class="tf">Reciprocal rank fusion needs no score calibration: it only looks at where each result ranks in each list, so BM25 scores and cosine similarities never have to share a scale.</span></p>
<p>Give each result 1 / (k + rank) from every list it appears in, add them up and sort. k = 60 is the usual choice.</p>
<h2>Knowing when to say nothing</h2>
<p>A confident wrong answer costs more than silence. Keep a floor on the fused score and show nothing below it.</p>`;
scene("post", CUT.post, CUT.quiet, function (root) {
  this.bg = scenePaper(root);
  this.heads = [["On a post, it *lights up the passage.*", 46.4, 49.5], ["Your own AI key: *it explains the link.*", 49.8, null]].map(([s, a, o]) => ({ h: topHead(root, s), a, o }));
  this.w = win(root, { ...WIN3, url: "" });
  this.c = this.w.page();
  this.art = css(el("div", "art", ARTICLE, this.c), { top: "40px" });
  this.tf = this.art.querySelector(".tf");
  this.a = this.w.page();
  this.va = videoPage(this.a, 1600, PAGE_A);
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  // the view closes in on the card at its final height (the explanation streams in)
  this.card.set(cardHtml({ explain: EXPLAIN }));
  this.ch = this.card.q(".root").offsetHeight;
}, function (t) {
  this.bg(t);
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  const sw = prog(t, 49.6, 0.3, ease);
  this.c.style.opacity = 1 - sw;
  this.a.style.opacity = this.ui.style.opacity = sw;
  this.w.url(t < 49.6 ? "x.com/search_notes/status/…#:~:text=Reciprocal%20rank%20fusion…" : "youtube.com/watch?v=…");
  // scroll so the passage sits 150 px below the top (measured here: the fonts are loaded by now)
  this.c.style.transform = `translateY(${-(this.tf.offsetTop + 40 - 150) * prog(t, 46.6, 1.1, ease)}px)`;
  this.tf.style.backgroundSize = `${100 * prog(t, W.light - 0.1, 0.55, ease)}% 100%`;
  this.va.at(390 + (t - 49.6), 1290);
  const say = typed(EXPLAIN, t, 50.6, 3.3, "▍");
  this.card.set(cardHtml({ explain: t < 50.6 ? "" : say }));
  this.card.host.style.opacity = prog(t, 49.85, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, 49.85, 0.3, easeOut)) * 14}px)`;
  const cx = 1600 - 20 - 186, cy = this.w.vh - 20 - this.ch / 2;
  // the article column is narrow: read it closer up
  this.w.view(...(t < 49.6 ? [1.3, 800, 300] : camAt([[49.6, 1.55, cx, cy], [50.4, 1.7, cx, cy]], t)));
});

// 8. When nothing fits it stays quiet: only this site's saves are candidates, and a match must clear the bar.
const LIB = ["YouTube", "Bilibili", "GitHub", "X", "Rednote"];
scene("quiet", CUT.quiet, CUT.end, function (root) {
  this.bg = scenePaper(root);
  this.h = leftHead(root, ["When nothing fits,", "*it stays quiet.*"], { top: 92, size: 72 });
  this.w = win(root, { x: 100, y: 330, w: 860, h: 620, vw: 1100, url: "youtube.com/watch?v=…" });
  this.v = videoPage(this.w.page(), 1100, { pw: 700, slide: ["Bread at Home", "Sourdough, start to finish", "Levain, folds and a long cold proof"],
    title: "Sourdough, start to finish", chan: "Bread at Home", sub: "Baking", side: true });
  const X = 1040;
  this.lab = css(el("div", "mlab", "Your saves, by site", root), { left: X + "px", top: "330px" });
  this.stacks = LIB.map((s, i) => {
    const x = X + i * 165;
    const st = css(el("div", "stack", "<i style='top:0'></i><i style='top:26px'></i><i style='top:52px'></i><i style='top:78px'></i>", root), { left: x + "px", top: "404px" });
    const lb = css(el("div", "site3", s, root), { left: x + "px", top: "536px" });
    return { st, lb };
  });
  this.ring = css(el("div", "abs", null, root), { left: X - 12 + "px", top: "390px", width: "164px", height: "196px", borderRadius: "18px", border: "4px solid var(--rust)",
    boxShadow: "0 0 0 8px rgba(200,69,42,.14)" });
  this.mlab = css(el("div", "mlab", "How well the best one matches", root), { left: X + "px", top: "652px" });
  this.meter = css(el("div", "meter", '<div class="v"></div><div class="tick"></div>', root), { left: X + "px", top: "720px", width: "800px" });
  this.meter.querySelector(".tick").style.left = "46%";
  this.mv = this.meter.querySelector(".v");
  this.no = css(el("div", "mlab", "Below the bar: no card.", root), { left: X + "px", top: "800px", color: "var(--rust)", fontSize: "36px" });
}, function (t) {
  this.bg(t);
  this.h.at(t, CUT.quiet + 0.3);
  fadeUp(this.w.n, t, CUT.quiet + 0.1, { dy: 30 });
  this.v.at(611 + (t - CUT.quiet), 1530);
  fadeUp(this.lab, t, 58.3);
  const dim = prog(t, W.sameSite, 0.4, ease);
  this.stacks.forEach(({ st, lb }, i) => {
    fadeUp(st, t, 58.4 + i * 0.08, { dy: 18 });
    fadeUp(lb, t, 58.45 + i * 0.08, { dy: 18 });
    if (i && t >= W.sameSite) { st.style.opacity = lb.style.opacity = 1 - 0.75 * dim; }
  });
  show(this.ring, window_(t, W.sameSite, CUT.end, 0.3, 0.3));
  fadeUp(this.mlab, t, W.match - 0.1);
  fadeUp(this.meter, t, W.match);
  this.mv.style.width = 22 * prog(t, W.match + 0.2, 0.7, ease) + "%";
  fadeUp(this.no, t, 61.9);
});

// 9. End card.
scene("end", CUT.end, END, function (root) {
  this.bg = aurora(root, "#F7F3EA", FIELD);
  this.b = brand(root, 230);
  this.line = words(root, "Just *save* it.", { size: 96, top: 470, center: true });
  this.m1 = css(el("div", "meta", "Free and open source · for Chrome and Edge", root), { top: "690px" });
  this.m2 = css(el("div", "meta mono", "github.com/JaspinXu/ChekhovsGun", root), { top: "760px" });
}, function (t) {
  const s = t - CUT.end;
  this.bg(t);
  this.b.center();
  pop(this.b.m, s, 0.15, { from: 0.4 });
  fadeUp(this.b.wm, s, 0.3, { dy: 30 });
  rise(this.line.ws, s, 1.75);
  fadeUp(this.m1, s, 2.85, { dy: 20 });
  fadeUp(this.m2, s, 3.6, { dy: 20 });
});

// ================================================================ the film
runFilm({
  end: END,
  fadeIds: new Set(["title", "act1", "act2", "act3", "post", "quiet", "end"]),
  load: async () => {
    const src = await (await fetch("/extension/content.js")).text();
    CARD_CSS = /const CSS = `([\s\S]*?)`;/.exec(src)[1];
  },
  timeline: () => {
    const r3 = x => +x.toFixed(3);
    const track = "inspiring-happy-acoustic-folk.mp3";
    return {
      music: [{ file: track, at: 0, from: TRACK0, len: r3(bar(28)), fadeIn: 0.01, fadeOut: 0.04 },
        { file: track, at: r3(bar(28)), from: r3(TRACK0 + bar(52)), len: r3(END - bar(28)), fadeIn: 0.01, fadeOut: 0.3 }],
      ending: { finale: r3(END - 0.7), fin: r3(END - 0.7), end: r3(END), dip: 0 },
      voices: NARR.map(([k, at]) => ({ file: `voice/${k}.wav`, at, rms_db: -11.5, af: "deesser=i=0.5" })),
      duck: NARR.map(([k, at]) => ({ from: r3(at - 0.1), to: r3(at + NDUR[k] - 0.15), db: -8 })),
      whooshes: [CUT.stage, CUT.title, CUT.act1, CUT.act2, CUT.act3, CUT.post, CUT.quiet, CUT.end].map(r3),
      clicks: [W.save, 2.7, W.click, ...SITES.map(s => s[5])].map(r3),
      pops: [W.card, 49.85, 28.15, 28.45].map(r3),
      chimes: [22.95, W.light, W.second].map(r3),
      sparkles: [W.gun, CUT.title + 0.1, CUT.end + 0.15].map(r3),
    };
  },
});
