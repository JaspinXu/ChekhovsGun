// What the film is built from: the extension's own card and toast, a browser window with a camera, a video page with real
// pictures in it, the brand, and the chart of the evaluation. Everything that exists in the product is read from it.

// ---------------------------------------------------------------- the extension's card
let CARD_CSS = "";
const NO_MOTION = "*,*::before,*::after{animation:none!important;transition:none!important}";
async function loadCard() {
  CARD_CSS = /const CSS = `([\s\S]*?)`;/.exec(await (await fetch("/extension/content.js")).text())[1];
}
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
const gull = mood => self.ChekhovsGunGull(mood);
// The interface's words as the extension shows them: Chinese is the key, extension/i18n.js has the English.
function ui(zh, values = {}) {
  const s = document.documentElement.lang === "en" ? self.ChekhovsGunI18n.EN[zh] : zh;
  if (!s) throw new Error(`extension/i18n.js has no "${zh}"`);
  return s.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (_, k, one, many) => (one == null ? values[k] : `${values[k]} ${values[k] === 1 ? one : many}`));
}
// extension/content.js render(): the same classes and order. `save`: { title, author, source: [id, name], days, at, quote }
function cardHtml(save, { explain = null, acts = true } = {}) {
  const ex = explain == null ? "" : `<div class="explain"><p class="who">${ui("AI 讲解")}</p><p class="say${explain ? "" : " wait"}">${explain || ui("正在想…")}</p></div>`;
  return `<section class="root"><div class="perch">${gull("carry")}</div><header><button class="toggle"><span class="brand">${ui("你收藏过 {n} 条相关的", { n: 1 })}</span></button>` +
    `<button class="iconbtn">×</button></header><div class="body">${ex}<div class="item"><p class="t"><a>${save.title}</a></p>` +
    `<div class="meta"><span class="src" data-src="${save.source[0]}">${save.source[1]}</span><span>${save.author}</span><span>${save.ago}</span></div><p class="quote">${save.quote}</p>` +
    (acts ? `<div class="actions"><a class="go">${ui("跳到 {at}", { at: save.at })}</a><button class="btn digest">${ui("学完了")}</button><button class="linkish unrelated">${ui("不相关")}</button></div>` : "") +
    `</div></div><div class="foot"><button class="linkish">${ui("这个页面不再提醒")}</button><span class="spacer"></span><button class="linkish">${ui("收藏库")}</button></div></section>`;
}
// and toast()
const toastHtml = (head, lede) => `<div class="toast done" style="left:0;right:auto;bottom:0"><span class="small-gull">${gull("happy")}</span><div><div class="head">${head}</div><div class="lede">${lede}</div></div></div>`;
const PERCH = 43; // how far the gull stands above the card (content.js .perch)
// content.js @keyframes land, by time
function landOn(card, t, t0) {
  const k = prog(t, t0, 0.6 * 0.78, easeOut);
  css(card.q(".perch"), { opacity: k, transform: `translate(${(1 - k) * 150}px, ${(1 - k) * -60}px) rotate(${(1 - k) * 14}deg) scaleY(${1 - 0.07 * kick(t, [t0 + 0.47], 0.14)})` });
}

// ---------------------------------------------------------------- a browser window
// The page is laid out at its own CSS width `vw` and scaled to the window; view(z, cx, cy) zooms by z on page point (cx, cy).
const BAR_H = 52;
function win(root, { x, y, w, h, vw, url }) {
  const n = css(el("div", "win", null, root), { left: x + "px", top: y + "px", width: w + "px", height: h + "px" });
  n.dataset.noaudit = "";
  const b = el("div", "bar", "<i></i><i></i><i></i>", n), u = el("div", "url", url, b), vp = el("div", "vp", null, n);
  const k = w / vw, vh = (h - BAR_H) / k;
  const cam = css(el("div", "cam", null, vp), { width: vw + "px", height: vh + "px" });
  const o = {
    n, vp, cam, k, vw, vh, w, h,
    url(s) { if (u.textContent !== s) u.textContent = s; },
    page() { return css(el("div", "page", null, cam), { height: vh + "px" }); },
    ui() { return el("div", "ui", null, cam); },
    view(z, cx, cy) {
      const s = k * z, W = w, H = h - BAR_H;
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

const STAR = on => `<svg viewBox="0 0 20 20"><path d="M10 2.6l2.3 4.7 5.2.7-3.8 3.6.9 5.2L10 14.3l-4.6 2.5.9-5.2L2.5 8l5.2-.7z" fill="${on ? "#f08c1e" : "none"}" stroke="${on ? "#f08c1e" : "currentColor"}" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
const LIKE = '<svg viewBox="0 0 20 20"><path d="M6.5 9v7.5h7.3a1.8 1.8 0 0 0 1.8-1.4l1.1-4.8a1.6 1.6 0 0 0-1.6-2h-3.6V4.7A1.7 1.7 0 0 0 9.8 3zM6.5 9H3.3v7.5h3.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const PIC = name => `/site/img/${name.startsWith("lecture") ? name : `thumb-${name}`}.svg`;
// A video page as the product's website shows one: a lecture's real slide (site/img, drawn by lecture.mjs), the title, who made
// it, the buttons, and more videos beside it. `o`: { pw, slide, title, who, likes, save: [off, on], rail: [[picture, title, by, length], …] }
function videoPage(page, vw, o) {
  const pw = o.pw, ph = Math.round(pw * 9 / 16), x = o.x ?? 24;
  const p = css(el("div", "player", null, page), { left: x + "px", top: "20px", width: pw + "px", height: ph + "px", fontSize: pw * 0.03 + "px" });
  img(p, o.slide.startsWith("/") ? o.slide : PIC(o.slide), "slide");
  const cap = el("div", "cap", o.cap || "", p);
  const ctrl = el("div", "ctrl", '<div class="track"><i></i></div><div class="time"></div>', p);
  css(el("div", "vtitle", o.title, page), { left: x + "px", top: 20 + ph + 18 + "px" });
  const row = css(el("div", "acts", `<span class="av">${o.who[0]}</span><span>${o.who}</span><span class="gap"></span><span class="pill">${LIKE}${o.likes || "24K"}</span><span class="pill save"></span>`, page),
    { left: x + "px", top: 20 + ph + 62 + "px", width: pw + "px" });
  const save = row.querySelector(".save");
  if (o.rail) {
    const s = css(el("div", "rail", null, page), { left: x + pw + 28 + "px", top: "20px", width: vw - pw - x - 52 + "px" });
    for (const [pic, title, by, len] of o.rail) el("div", "it", `<span class="th"><img src="${PIC(pic)}"><i>${len}</i></span><span><b>${title}</b><small>${by}</small></span>`, s);
    for (const i of s.querySelectorAll("img")) pending.push(i.decode().catch(() => {}));
  }
  const fill = ctrl.querySelector(".track i"), time = ctrl.querySelector(".time");
  const api = {
    p, cap, save, time,
    at(sec, total) { fill.style.width = (100 * sec) / total + "%"; time.textContent = `${clock(sec)} / ${clock(total)}`; },
    saved(on) { const h = `${STAR(on)}<b>${o.save[on ? 1 : 0]}</b>`; if (save.innerHTML !== h) save.innerHTML = h; save.classList.toggle("on", on); },
  };
  api.saved(false);
  return api;
}

// ---------------------------------------------------------------- layout
function leftHead(root, lines, { left = 96, top = 300, size = 78, gap = 1.16 } = {}) {
  const rows = lines.map((l, i) => words(root, l, { size, left, top: top + i * size * gap }));
  return { rows, at(t, t0, out = null) { let n = 0; for (const r of rows) { rise(r.ws, t, t0 + n, { out }); n += 0.1 + 0.07 * r.ws.length; } } };
}
function topHead(root, text, { top = 70, size = 60 } = {}) {
  const a = words(root, text, { size, top, center: true });
  return { at(t, t0, out = null) { rise(a.ws, t, t0, { out }); } };
}
const ground = root => { css(el("div", "fill", null, root), { background: "var(--bg)" }); };
// The icon and the name, centred as one group.
function brand(root, top, { size = 150, icon = 150 } = {}) {
  const m = img(root, "/packaging/icon.svg", "abs mark"), wm = css(el("div", "wordmark", "ChekhovsGun", root), { top: top + "px", fontSize: size + "px" });
  css(m, { width: icon + "px", height: icon + "px", borderRadius: icon * 0.24 + "px", top: top + (size * 1.2 - icon) / 2 + 4 + "px" });
  return {
    m, wm,
    at(t, t0) {
      const gap = icon * 0.24, x = (SW - (icon + gap + wm.offsetWidth)) / 2;
      m.style.left = x + "px"; wm.style.left = x + icon + gap + "px";
      pop(m, t, t0, { from: 0.7 });
      fadeUp(wm, t, t0 + 0.18, { dy: 26 });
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
const ring = root => css(el("div", "abs", null, root), { borderRadius: "12px", border: "4px solid var(--beam)", boxShadow: "0 0 0 8px rgba(240,140,30,.22)" });

// ---------------------------------------------------------------- the chart
// The 144 pages of eval/ (site/scores.js), each a dot placed by how sure the extension was, in two rows: those that deserve a
// reminder and those that do not. at(k) lets them fall in, k from 0 to 1.
function dotChart(root, { x, y, w, r = 9, rows = [150, 420], from = 0.15, to = 0.9 }) {
  const { floor, pages } = window.SCORES, NS = "http://www.w3.org/2000/svg", step = 2 * r + 2, h = rows[1] + 20;
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("width", w); svg.setAttribute("height", h); svg.setAttribute("class", "abs");
  css(svg, { left: x + "px", top: y + "px", overflow: "visible" });
  root.appendChild(svg);
  const X = v => ((v - from) / (to - from)) * w, add = (tag, a) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) n.setAttribute(k, v); svg.append(n); return n; };
  const zone = add("rect", { x: X(floor), y: 0, width: w - X(floor), height: rows[1], fill: "#fff1d9" });
  const line = add("path", { d: `M${X(floor)} 0V${rows[1]}`, stroke: "#14233a", "stroke-width": 3 });
  const dots = [];
  [1, 0].forEach((should, g) => {
    add("path", { d: `M0 ${rows[g]}H${w}`, stroke: "#ccd4de", "stroke-width": 1.5 });
    const piles = new Map(), group = pages.filter(p => p[1] === should).sort((a, b) => a[0] - b[0]);
    group.forEach(([sure, , came], i) => {
      const bin = Math.floor((X(sure) - X(floor)) / step), high = piles.get(bin) || 0;
      piles.set(bin, high + 1);
      const right = should === came, cx = X(floor) + (bin + 0.5) * step, cy = rows[g] - r - 3 - high * step;
      const n = add("circle", { cx, cy, r: right ? r : r * 0.8, fill: right ? (should ? "#f08c1e" : "#a3b0c0") : "#fff", stroke: right ? "none" : should ? "#c96a06" : "#b3261e", "stroke-width": right ? 0 : r * 0.4 });
      dots.push({ n, cy, g, should, came, right, d: (i / group.length) * 0.72 });
    });
  });
  return {
    svg, X, floor, rows, h, dots, zone, line,
    at(k, only = null) {
      for (const o of dots) {
        const p = clamp((k - o.d) / 0.28), q = only != null && o.g > only ? 0 : p;
        o.n.style.opacity = q > 0 ? 1 : 0;
        o.n.setAttribute("cy", lerp(r, o.cy, q * q));
      }
    },
  };
}
