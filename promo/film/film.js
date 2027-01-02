// ChekhovsGun, the film, in Chinese and (?lang=en) in English. window.__render(t) paints any moment.
// It says in its first sentence what this is and what it does, then shows it once, unhurried: saving, the card months
// later, the second it opens at, searching what was said, when it keeps quiet, where it all runs, the name, where to get it.
// The card, the toast, the lecture slides and the 144 dots are the product's own; the library page is photographed (library.py).
// The pictures follow the voice: voice.<lang>.js says when every character is spoken.
const EN = new URLSearchParams(location.search).get("lang") === "en";
document.documentElement.lang = EN ? "en" : "zh-CN";
const L = (zh, en) => (EN ? en : zh), V = EN ? window.VOICE_EN : window.VOICE_ZH, T = {};
const A = (k, i) => T[k] + V[k].caps[i][1], B = (k, i) => T[k] + V[k].caps[i][2], END = k => T[k] + V[k].dur;
const said = (k, s) => { const c = V[k].chars, i = c.map(x => x[0]).join("").indexOf(s); if (i < 0) throw new Error(`${k} does not say "${s}"`); return T[k] + c[i][1]; };

// nothing jumps: what comes in fades in, and settles
pop = (n, t, t0, { d = 0.6, out = null, outD = 0.4 } = {}) => { const k = prog(t, t0, d), o = out != null ? 1 - prog(t, out, outD, ease) : 1; css(n, { opacity: k * o, transform: `scale(${lerp(0.97, 1, k)})` }); };
fadeUp = (n, t, t0, { dy = 14, d = 0.7, out = null, outD = 0.4 } = {}) => { const k = prog(t, t0, d), o = out != null ? 1 - prog(t, out, outD, ease) : 1; css(n, { opacity: k * o, transform: `translateY(${(1 - k) * dy}px)` }); };

// ---------------------------------------------------------------- when things happen
const REST = 0.75;                                       // between two parts
T.a1 = 0.35;
for (let i = 2; i <= 10; i++) T[`a${i}`] = END(`a${i - 1}`) + REST + (i === 8 ? 3.3 : 0);   // the chart has a line to be read
const PAIR = A("a1", 1) - 0.45, WARN = said("a1", L("提醒你", "ittellsyou"));
const COUNT = T.a2 - 0.5, SINK = A("a2", 1) - 0.35;
const SAVE = T.a3 - 0.5, STARRED = said("a3", L("收藏按钮", "savebutton")) + 0.35;
const LATER_ = T.a4 - 0.5, CARD = A("a4", 1) + 0.2, GO = A("a5", 0) + 0.75;
const FIND = T.a6 - 0.5, TYPE = A("a6", 1) + 0.9, FOUND = A("a6", 2) + 0.1;
const JUDGE = T.a7 - 0.5, DOTS = A("a7", 1) - 0.4;
const HOME = T.a8 - 0.5, PLAY = T.a9 - 0.5, USED = A("a9", 2) - 0.35;
const SHOP = T.a10 - 0.5, LAST = A("a10", 2) - 0.45, FIN = END("a10") + 2.6;
const FADES = new Set();
const sc = (id, a, b, build, render) => { if (a > 0) FADES.add(id); scene(id, a, Math.min(b + 0.5, FIN), build, render); };   // the next one fades in over it

// ---------------------------------------------------------------- what is on the pages
const SAVED = { title: L("注意力机制图解：Q、K、V 是怎么算出来的", "Attention, illustrated: where Q, K and V come from"), author: L("茶歇算法课", "Tea Break ML"), source: ["bilibili", L("B站", "Bilibili")], ago: L("3 个月前收藏", "saved 3 months ago"), at: "12:20",
  quote: L("<mark>注意力</mark>分数就是 <mark>Query</mark> 和每个 <mark>Key</mark> 做点积。维度越高点积越大，所以要<mark>除以根号 d</mark>，不然 softmax 会变得很尖。", "The <mark>attention</mark> score is the dot product of the <mark>query</mark> with every <mark>key</mark>. It grows with the dimension, so we <mark>divide by root d</mark>.") };
const RAIL = [["descent", L("梯度下降，到底在降什么", "Gradient descent: what goes down?"), L("18.2 万播放", "182K views"), "14:06"], ["overfit", L("过拟合：验证集什么时候拐弯", "Overfitting: when validation turns"), L("9.7 万播放", "97K views"), "8:41"], ["position", L("位置编码为什么用正弦", "Why positional encoding uses sines"), L("6.3 万播放", "63K views"), "11:52"],
  ["softmax", L("一张图看懂 softmax 温度", "Softmax temperature in one plot"), L("12.4 万播放", "124K views"), "5:28"], ["kernel", L("卷积核到底在看什么", "What a kernel looks at"), L("21 万播放", "210K views"), "9:15"]];
const SAVEW = L(["收藏", "已收藏"], ["Save", "Saved"]);
const TALK = { slide: "lecture-a", title: SAVED.title, who: SAVED.author, likes: L("2.4 万", "24K"), save: SAVEW };
const LATER = { slide: "lecture-b", title: L("一口气看懂 Transformer（二）：多头注意力", "Transformers in one go, part 2: multi-head attention"), who: L("深夜读模型", "Late Night Models"), likes: L("3.1 万", "31K"), save: SAVEW };
const chip = (root, s, o) => css(el("div", "tag", s, root), o);

// ================================================================ 1. what it is, and what it does
sc("name", 0, PAIR, function (r) {
  ground(r); this.b = brand(r, 360, { size: 150, icon: 150 }); this.s = css(el("div", "meta", L("契诃夫之枪，一个浏览器扩展", "A browser extension"), r), { top: "590px", fontSize: "56px", color: "#43516a" });
}, function (t) { this.b.at(t, -1); fadeUp(this.s, t, 0.3); });
sc("pair", PAIR, COUNT, function (r) {
  ground(r); const W = { y: 128, w: 860, h: 724, vw: 640 };
  this.a = win(r, { ...W, x: 80, url: L("茶歇算法课 · 注意力机制图解", "Tea Break ML · Attention, illustrated") }); this.va = videoPage(this.a.page(), 640, { pw: 592, ...TALK }); this.ta = shadowLayer(this.a.ui()); this.ta.set(toastHtml(ui("已收进 ChekhovsGun"), ui("刷到相关的，我就叼回来给你")));
  this.b = win(r, { ...W, x: 980, url: L("深夜读模型 · 多头注意力", "Late Night Models · Multi-head attention") }); videoPage(this.b.page(), 640, { pw: 592, ...LATER }).at(221, 1450); this.cb = shadowLayer(this.b.ui()); this.cb.set(cardHtml(SAVED));
  this.la = chip(r, L("收藏的时候", "When you save something"), { left: "80px", top: "44px" }); this.lb = chip(r, L("以后刷到相关的时候", "When you meet something related"), { left: "980px", top: "44px" });
}, function (t) {
  const on = PAIR + 1.5, second = A("a1", 2) - 0.1; this.va.at(740 + t - PAIR, 1085); this.va.saved(t >= on); fadeUp(this.a.n, t, PAIR); fadeUp(this.la, t, PAIR + 0.1); fadeUp(this.b.n, t, second); fadeUp(this.lb, t, second + 0.1);
  const k = prog(t, on + 0.5, 0.6); css(this.ta.host, { opacity: k, transform: `translate(20px,${(1 - k) * 20 - 20}px)` }); const c = prog(t, WARN, 0.7); css(this.cb.host, { opacity: c, transform: `translateY(${(1 - c) * 24}px)` }); css(this.cb.q(".perch"), { opacity: 1 });
});

// ================================================================ 2. why
const COLS = 43, ROWS = 20, PX = 1920 / COLS, PY = 1080 / ROWS;
sc("count", COUNT, SINK, function (r) {
  ground(r); this.w = el("div", "wallcam", null, r); const rnd = rand(5), TINT = ["#8fa9c4", "#c9a37a", "#9bb8a6", "#b79bb8", "#7e93ab", "#d0b27c", "#a7b4c4", "#c08f86"];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) { const n = el("div", "tl", `<i style="background:linear-gradient(${Math.round(rnd() * 180)}deg,${TINT[Math.floor(rnd() * 8)]},${TINT[Math.floor(rnd() * 8)]})"></i><b style="width:${22 + rnd() * 17}px"></b><u style="width:${12 + rnd() * 14}px"></u>`, this.w); css(n, { left: x * PX + 3 + "px", top: y * PY + 4 + "px" }); }
  el("div", "footL", null, r); this.c = el("div", "count", `<b>860</b><small>${L("条收藏", "saves")}</small>`, r);
}, function (t) { const k = ease(clamp((t - COUNT) / (SINK - COUNT + 0.5))), z = lerp(1.5, 1, k); this.w.style.transform = `translate(960px,540px) scale(${z}) translate(-960px,-540px)`; fadeUp(this.c, t, said("a2", L("860", "860")) - 0.35); });
const LIFE = { tomato: ["🍅", "#ffe1d6"], stretch: ["🧘", "#dff1e4"], talk: ["🎤", "#e6e4fb"], cut: ["🎬", "#dcecf9"], home: ["🏠", "#fdf0cf"], photo: ["📷", "#f4e3ef"], cake: ["🍰", "#fbe3ea"] };
const thumb = k => LIFE[k] ? `<span class="emo" style="background:${LIFE[k][1]}">${LIFE[k][0]}</span>` : `<img src="${PIC(k)}">`;
const WHEN = L(["今天", "一周后", "一个月后", "三个月后", "半年后"], ["Today", "A week later", "A month later", "Three months", "Half a year"]);
const LIST = [["stretch", L("睡前十分钟拉伸", "A ten-minute stretch before bed"), L("上周收藏", "saved last week")], ["softmax", L("一张图看懂 softmax 温度", "Softmax temperature in one plot"), L("上个月收藏", "saved last month")], ["position", L("位置编码为什么用正弦", "Why positional encoding uses sines"), L("3 个月前收藏", "saved 3 months ago")], ["overfit", L("过拟合：验证集什么时候拐弯", "Overfitting: when validation turns"), L("半年前收藏", "saved half a year ago")], ["descent", L("梯度下降，到底在降什么", "Gradient descent: what goes down?"), L("一年前收藏", "saved a year ago")], ["kernel", L("卷积核到底在看什么", "What a kernel looks at"), L("一年前收藏", "saved a year ago")]];
const FRESH = [["tomato", L("二十分钟番茄牛腩", "Tomato beef in twenty minutes")], ["talk", L("面试自我介绍怎么说", "How to introduce yourself")], ["cut", L("剪辑新手第一课", "Editing, lesson one")], ["home", L("租房避坑清单", "What to check before you rent")], ["photo", L("手机也能拍好构图", "Better photos with a phone")], ["cake", L("不用烤箱的芝士蛋糕", "Cheesecake without an oven")], ["descent", L("动量：推一颗小球下山", "Momentum: a ball down a hill")]];
sc("sink", SINK, SAVE, function (r) {
  ground(r); this.w = win(r, { x: 760, y: 50, w: 1080, h: 820, vw: 820, url: L("我的收藏夹", "My favourites") }); this.p = this.w.page();
  el("div", "ltitle", L("默认收藏夹<small>仅自己可见</small>", "Favourites<small>Only you can see this</small>"), this.p); const row = (pic, title, when) => el("div", "lrow", `<span class="th">${thumb(pic)}</span><span><b>${title}</b><small>${when}</small></span>`, this.p);
  this.mine = row("lecture-a", TALK.title, TALK.who); this.mine.classList.add("mine"); this.old = LIST.map(x => row(...x)); this.fresh = FRESH.map(([k, s]) => row(k, s, L("后来收藏", "saved later"))); for (const i of this.p.querySelectorAll("img")) pending.push(i.decode().catch(() => {}));
  this.h = css(el("div", "when", "", r), { top: "370px", fontSize: L("112px", "92px") });
}, function (t) {
  const s0 = SINK + 1.5, each = Math.max(0.35, (SAVE - s0 - 0.5) / FRESH.length), pr = FRESH.map((_, j) => prog(t, s0 + j * each, each * 0.8, ease)), ins = pr.reduce((a, b) => a + b, 0), at = (n, p) => css(n, { top: 104 + p * 104 + "px" }); let acc = 0;
  this.fresh.forEach((n, j) => { acc += pr[j]; at(n, ins - acc); n.style.opacity = clamp(pr[j] * 2.5 - 1.5); }); at(this.mine, ins); this.old.forEach((n, i) => at(n, i + 1 + ins)); this.h.textContent = WHEN[Math.min(4, Math.floor(ins / 1.6))]; fadeUp(this.h, t, SINK + 0.3);
});

// ================================================================ 3. saving, as always
const WIN3 = { x: 90, y: 40, w: 1740, h: 836, vw: 1440 }, PW = 900;
sc("save", SAVE, LATER_, function (r) {
  ground(r); this.w = win(r, { ...WIN3, url: L("茶歇算法课 · 注意力机制图解", "Tea Break ML · Attention, illustrated") }); this.v = videoPage(this.w.page(), WIN3.vw, { pw: 760, ...TALK, rail: RAIL }); this.ui = this.w.ui(); this.toast = shadowLayer(this.ui); this.toast.set(toastHtml(ui("已收进 ChekhovsGun"), ui("刷到相关的，我就叼回来给你"))); this.cur = cursor(r);
}, function (t) {
  this.v.at(735 + t - SAVE, 1085); this.v.saved(t >= STARRED); this.w.view(...camAt([[SAVE, 1, 720, 340], [A("a3", 1) - 0.3, 1, 720, 340], [STARRED - 0.5, 1.45, 480, 540], [LATER_ + 0.5, 1.5, 480, 550]], t));
  const q = this.v.save.getBoundingClientRect(), x = q.left + q.width * 0.5, y = q.top + q.height * 0.58; this.cur.update(t, [[STARRED - 1.6, x + 420, y - 260], [STARRED - 0.1, x, y], [STARRED + 1.2, x + 20, y + 40]], [STARRED]); const k = prog(t, STARRED + 0.7, 0.6); css(this.toast.host, { opacity: k, transform: `translate(24px,${(1 - k) * 20 - 20}px)` });
});

// ================================================================ 4–5. months later, the card; the second it opens at
sc("later", LATER_, FIND, function (r) {
  ground(r); this.w = win(r, { ...WIN3, url: "" }); this.a = this.w.page(); this.va = videoPage(this.a, WIN3.vw, { pw: PW, ...LATER, rail: RAIL }); this.ui = this.w.ui(); this.card = shadowLayer(this.ui); this.card.set(cardHtml(SAVED));
  this.b = this.w.page(); this.vb = videoPage(this.b, WIN3.vw, { pw: PW, ...TALK, rail: RAIL }); this.vb.saved(true); this.say = css(el("div", "abs", null, this.vb.p), { left: "3.5%", top: "71%", width: "47%", height: "18%" }); this.r1 = ring(r); this.r2 = ring(r); this.r3 = ring(r); this.cur = cursor(r); this.l = chip(r, L("3 个月后", "3 months later"), { left: 0, right: 0, margin: "0 auto", width: "max-content", top: "16px", zIndex: 20 });
}, function (t) {
  const SW_ = GO + 1.0; this.va.at(221 + t - LATER_, 1450); this.vb.at(740 + Math.max(0, t - SW_), 1085); const sw = prog(t, SW_, 0.5, ease); this.a.style.opacity = this.ui.style.opacity = 1 - sw; this.b.style.opacity = sw; this.w.url(t < SW_ + 0.2 ? L("深夜读模型 · 多头注意力", "Late Night Models · Multi-head attention") : L("茶歇算法课 · 注意力机制图解（从 12:20 开始）", "Tea Break ML · Attention, illustrated (from 12:20)"));
  const up = prog(t, CARD, 0.7); css(this.card.host, { opacity: up * (1 - sw), transform: `translateY(${(1 - up) * 24}px)` }); css(this.card.q(".perch"), { opacity: 1 });
  const ch = this.card.q(".root").offsetHeight + PERCH, cx = WIN3.vw - 206, cy = this.w.vh - 20 - ch / 2, mid = [WIN3.vw / 2, this.w.vh / 2]; this.w.view(...camAt([[LATER_, 1, ...mid], [CARD + 0.3, 1, ...mid], [CARD + 1.9, 1.7, cx, cy], [GO + 0.3, 1.7, cx, cy], [SW_ + 0.1, 1, ...mid], [A("a5", 1) + 0.2, 1, ...mid], [A("a5", 1) + 1.8, 1.3, 480, 330]], t));
  const go = this.card.q(".go").getBoundingClientRect(), gx = go.left + go.width * 0.5, gy = go.top + go.height * 0.55; this.cur.update(t, [[GO - 1.3, gx + 280, gy + 130], [GO - 0.1, gx, gy], [GO + 0.4, gx, gy]], [GO]);
  ringOn(this.r1, this.card.q(".brand"), window_(t, A("a4", 2) + 0.9, GO - 0.6, 0.5, 0.4), 12); ringOn(this.r2, this.vb.time, window_(t, A("a5", 1) + 0.6, FIND + 0.5, 0.5, 0.3), 12); ringOn(this.r3, this.say, window_(t, A("a5", 1) + 1.3, FIND + 0.5, 0.5, 0.3), 6); fadeUp(this.l, t, LATER_ + 0.6, { out: CARD - 0.2 });
});

// ================================================================ 6. or search it
let STEPS;
sc("find", FIND, JUDGE, function (r) {
  ground(r); this.w = win(r, { ...WIN3, url: L("ChekhovsGun 收藏库", "ChekhovsGun library") }); this.p = this.w.page(); const s = STEPS[L("zh", "en")]; this.s = s; this.k = WIN3.vw / STEPS.w; this.i = [];
  for (let i = 0; i <= s.n; i++) { const n = img(this.p, `../library/${L("zh", "en")}-${String(i).padStart(2, "0")}.webp`); css(n, { left: 0, top: -72 * this.k + "px", width: WIN3.vw + "px" }); this.i.push(n); }
  this.r1 = ring(r); this.hot = (b => css(el("div", "abs", null, this.p), { left: b[0] * this.k + "px", top: (b[1] - 72) * this.k + "px", width: b[2] * this.k + "px", height: b[3] * this.k + "px" }))(s.jump); this.f = chip(r, L("目前能搜 B 站视频的字幕", "Bilibili subtitles, for now"), { right: "130px", top: "796px", fontSize: "32px" });
}, function (t) {
  const typing = this.s.n - 1, n = t < TYPE ? 0 : t < FOUND ? Math.min(typing, 1 + Math.floor((t - TYPE) / ((FOUND - TYPE - 0.4) / typing))) : this.s.n; const b = this.s.field, W = STEPS.w, H = STEPS.h; this.i.forEach((x, i) => { const box = i === n && i > 0 && i < this.s.n; show(x, i === n || (i === 0 && n < this.s.n) ? 1 : 0); css(x, { zIndex: box ? 1 : 0, clipPath: box ? `inset(${b[1] - 4}px ${W - b[0] - b[2] - 4}px ${H - b[1] - b[3] - 4}px ${b[0] - 4}px)`.replace(/([\d.]+)px/g, (_, v) => v * this.k + "px") : "none" }); }); const vh = this.w.vh;
  this.w.view(...camAt([[FIND, 1, 720, vh / 2], [TYPE - 0.9, 1, 720, vh / 2], [FOUND + 0.4, 1, 720, vh / 2], [JUDGE + 0.5, 1.05, 720, vh / 2 + 20]], t)); ringOn(this.r1, this.hot, window_(t, said("a6", L("第几分钟", "andtheminute")), JUDGE + 0.5, 0.5, 0.3), 10); fadeUp(this.f, t, FOUND + 0.8);
});

// ================================================================ 7. when it should keep quiet
sc("judge", JUDGE, DOTS, function (r) {
  ground(r); const W = { y: 128, w: 860, h: 724, vw: 720 };
  this.l = win(r, { ...W, x: 80, url: L("一口气看懂 Transformer", "Transformers in one go") }); videoPage(this.l.page(), 720, { pw: 672, ...LATER }).at(221, 1450); this.cl = shadowLayer(this.l.ui()); this.cl.set(cardHtml(SAVED));
  this.r = win(r, { ...W, x: 980, url: L("酸面包，从头到尾", "Sourdough, start to finish") }); videoPage(this.r.page(), 720, { pw: 672, slide: "/promo/film/sourdough.svg", title: L("酸面包，从头到尾", "Sourdough, start to finish"), who: L("在家做面包", "Home Baking"), likes: L("8.6 万", "86K"), save: SAVEW }).at(611, 1530);
  this.y = chip(r, L("相关：该提醒", "Related: speak up"), { left: "80px", top: "44px" }); this.n = chip(r, L("不相关：别出来", "Not related: stay quiet"), { left: "980px", top: "44px" });
}, function (t) { fadeUp(this.l.n, t, JUDGE); fadeUp(this.y, t, JUDGE + 0.1); fadeUp(this.r.n, t, JUDGE + 1.2); fadeUp(this.n, t, JUDGE + 1.3); css(this.cl.q(".perch"), { opacity: 1 }); });
sc("chart", DOTS, HOME, function (r) {
  ground(r); this.c = dotChart(r, { x: 150, y: 120, w: 1620, r: 14, rows: [270, 640] }); const X = this.c.X(window.SCORES.floor);
  this.fl = css(el("div", "now", L("超过这条线才提醒", "Past this line, it speaks"), r), { fontSize: "30px", left: 150 + X + "px", top: "54px" }); this.axis = css(el("div", "axis", L("<span>把握小</span><span>把握大</span>", "<span>unsure</span><span>sure</span>"), r), { left: "150px", top: "776px", width: "1620px", fontSize: "30px" });
  const lab = (s, x, y) => css(el("div", "lab", s, r), { left: x + "px", top: y + "px", fontSize: L("40px", "36px") }), num = (a, b, x, y) => css(el("div", "num", `<span>${a}</span><small> / ${b}</small>`, r), { left: x + "px", top: y + "px", fontSize: "150px" });
  this.l1 = lab(L("该提醒的", "Should speak"), 150, 140); this.n1 = num("55", 60, 150, 192); this.l2 = lab(L("误报", "Spoke by mistake"), 1330, 452); this.n2 = num("4", 84, 1330, 504); this.e = css(el("div", "abs", L("空心的点是判断错的", "Hollow dots are mistakes"), r), { left: "1330px", top: "148px", font: "500 30px/1.4 var(--text)", color: "#5b6880" }); this.h = css(el("div", "meta", L("换 12 个没用来调过的主题再测：该提醒的提醒到 78%，误报 2%", "On 12 subjects it was never tuned on: 78% caught, 2% false"), r), { top: "838px", fontSize: L("40px", "35px"), fontWeight: 600, color: "#33425a" });
}, function (t) {
  if (!this.wide) { this.wide = this.fl.offsetWidth; this.fl.style.marginLeft = -this.wide / 2 + "px"; } this.c.at(prog(t, DOTS + 0.3, 3.2, x => x)); show(this.fl, prog(t, DOTS + 0.5, 0.6)); show(this.axis, prog(t, DOTS + 0.5, 0.6)); const a = A("a7", 2), b = A("a7", 3), r1 = prog(t, a - 0.1, 0.5) * (1 - prog(t, b - 0.2, 0.5)), r2 = prog(t, b - 0.1, 0.5) * (1 - prog(t, B("a7", 3) + 0.2, 0.5));
  for (const d of this.c.dots) d.n.style.opacity = (parseFloat(d.n.style.opacity) || 0) * (d.g === 0 ? 1 - 0.7 * r2 : 1 - 0.7 * r1); fadeUp(this.l1, t, a); fadeUp(this.n1, t, said("a7", "55") - 0.2); fadeUp(this.l2, t, b + 0.6); fadeUp(this.n2, t, said("a7", L("误报了4", "wrongon4"))); fadeUp(this.h, t, B("a7", 3) + 0.1); fadeUp(this.e, t, DOTS + 2.4);
});

// ================================================================ 8. at home
const CELLS = Array.from({ length: 24 }, (_, i) => { const v = Math.abs(Math.sin((i + 1) * 12.9898 + 78.233) * 43758.5453) % 1; return `<i style="background:rgba(47,111,178,${(0.12 + 0.85 * v).toFixed(2)})"></i>`; }).join("");
const SUBS = [["12:20", L("分数就是点积：Query 对 Key。", "The score is a dot product, query against key.")], ["12:31", L("维度越高，点积越大，", "The more dimensions, the larger it gets,")], ["12:38", L("所以要除以根号 d。", "so we divide by root d.")], ["13:46", L("softmax 把分数变成权重，", "Softmax turns the scores into weights,")], ["13:52", L("再按权重把 Value 加起来。", "and the weights add up the values.")], ["13:59", L("注意力就是这么回事。", "That is attention.")]];
sc("home", HOME, PLAY, function (r) {
  ground(r); this.h = [L("全在你自己的", "All of it inside"), L("浏览器里", "your own browser")].map((s, i) => css(el("div", "abs", s, r), { left: "96px", top: 250 + i * L(118, 92) + "px", font: `700 ${L(96, 74)}px/1.2 var(--text)`, color: "#0f1b2d", whiteSpace: "nowrap" }));
  this.no = L(["不用注册", "不上传"], ["No account", "Nothing uploaded"]).map((s, i) => css(el("div", "abs", s, r), { left: "98px", top: 530 + i * 84 + "px", font: `500 ${L(54, 48)}px/1.3 var(--text)`, color: "#43516a" }));
  this.z = css(el("div", "zone", `<span>${L("你的浏览器", "Your browser")}</span>`, r), { left: "900px", top: "70px", width: "950px", height: "800px" }); this.s = css(el("div", "src", `<img src="${PIC("lecture-a")}"><span><b>${TALK.title}</b><small>${L("连字幕一起存下", "kept with its subtitles")}</small></span>`, r), { left: "940px", top: "112px", width: "870px" }); pending.push(this.s.querySelector("img").decode().catch(() => {}));
  this.q = SUBS.map(([ts, s], i) => css(el("div", "sub", `<em>${ts}</em>${s}`, r), { left: "972px", top: 272 + i * 46 + (i > 2 ? 22 : 0) + "px", fontSize: "26px" })); this.ix = [0, 1].map(k => css(el("div", "ix", k ? `<b>${L("按意思找", "By meaning")}</b><span class="cells">${CELLS}</span>` : `<b>${L("按字词找", "By words")}</b><span class='terms'><i>${L("注意力", "attention")}</i><i>Query</i><i>Key</i><i>${L("点积", "dot product")}</i></span>`, r), { left: "940px", top: 612 + k * 112 + "px", width: "870px" }));
}, function (t) { this.h.forEach((n, i) => fadeUp(n, t, HOME + 0.3 + i * 0.15)); this.no.forEach((n, i) => fadeUp(n, t, A("a8", 1) + i * L(0.9, 1.1))); fadeUp(this.z, t, HOME, { dy: 0 }); fadeUp(this.s, t, HOME + 0.3); this.q.forEach((n, i) => fadeUp(n, t, HOME + 0.7 + i * 0.16)); this.ix.forEach((n, k) => fadeUp(n, t, HOME + 2 + k * 0.5)); });

// ================================================================ 9. the name
sc("play", PLAY, USED, function (r) {
  ground(r); this.s = css(el("div", "sheet", L('<h4>第一幕</h4><p>书房，傍晚。<br><span class="mk">墙上挂着一把枪。</span></p><h4 class="third">第三幕</h4><p class="third"><span class="mk two">枪响了。</span></p>', '<h4>Act one</h4><p>A study. Evening.<br><span class="mk">A gun hangs on the wall.</span></p><h4 class="third">Act three</h4><p class="third"><span class="mk two">The gun goes off.</span></p>'), r), { top: "40px", height: "1120px", paddingTop: "90px", fontSize: L("60px", "54px") }); this.m = [...this.s.querySelectorAll(".mk")]; this.t3 = [...this.s.querySelectorAll(".third")];
}, function (t) { const on = said("a9", L("挂着", "hangs")), off = said("a9", L("一定会响", "ithasto")); fadeUp(this.s, t, PLAY, { dy: 20 }); this.m[0].style.backgroundSize = `${100 * prog(t, on, 1, ease)}% 100%`; this.t3.forEach((n, i) => fadeUp(n, t, off - 0.5 + i * 0.2)); this.m[1].style.backgroundSize = `${100 * prog(t, off + 0.3, 0.7, ease)}% 100%`; });
sc("used", USED, SHOP, function (r) { ground(r); const box = css(el("div", "abs", null, r), { left: "530px", top: "-70px", width: "412px", height: "440px", transformOrigin: "0 0", transform: "scale(2.1)" }); this.c = shadowLayer(box); this.c.set(cardHtml(SAVED)); }, function (t) { fadeUp(this.c.host, t, USED, { dy: 12 }); css(this.c.q(".perch"), { opacity: 1 }); });

// ================================================================ 10. where to get it
const NAMES = ["B站", "小红书", "抖音", "知乎", "YouTube", "X", "GitHub", "TikTok", "掘金", "CSDN", "微博", "简书", "Medium"], NAMES_EN = ["Bilibili", "RedNote", "Douyin", "Zhihu", "YouTube", "X", "GitHub", "TikTok", "Juejin", "CSDN", "Weibo", "Jianshu", "Medium"];
const SITES13 = ["bilibili", "xiaohongshu", "douyin", "zhihu", "youtube", "x", "github", "tiktok", "juejin", "csdn", "weibo", "jianshu", "medium"];
sc("shop", SHOP, LAST, function (r) {
  ground(r); this.h = css(el("div", "meta", L("免费，开源", "Free and open source"), r), { top: "110px", fontSize: "84px", fontWeight: 700, color: "#0f1b2d" }); this.l = css(el("div", "meta", L("在这 13 个网站上，点它自己的收藏就行", "On these 13 sites, the site's own save button is enough"), r), { top: "262px", fontSize: L("42px", "38px"), color: "#43516a" });
  this.m = SITES13.map((id, i) => { const n = css(el("div", "logo big", null, r), { left: 172 + i * 122 + "px", top: "350px", background: self.ChekhovsGunMarks.tint(id) }); n.append(self.ChekhovsGunMarks.mark(id)); return n; });
  this.nm = SITES13.map((_, i) => css(el("div", "abs", L(NAMES[i], NAMES_EN[i]), r), { left: 172 + i * 122 - 20 + "px", top: "462px", width: "140px", textAlign: "center", font: `500 ${L(24, 21)}px/1.3 var(--text)`, color: "#5b6880" }));
  this.s = L(["Chrome 应用商店", "Edge 加载项商店"], ["Chrome Web Store", "Edge Add-ons"]).map((s, i) => { const n = css(el("div", "store2", `<img src="/packaging/icon.svg"><span><b>${s}</b><small>${L("搜 ChekhovsGun", "Search for ChekhovsGun")}</small></span>`, r), { left: i ? "990px" : "170px", top: "590px" }); pending.push(n.querySelector("img").decode().catch(() => {})); return n; });
}, function (t) { fadeUp(this.h, t, SHOP + 0.2); const a = SHOP + 0.9; fadeUp(this.l, t, a); this.m.forEach((n, i) => fadeUp(n, t, a + 0.1 + i * 0.05)); this.nm.forEach((n, i) => fadeUp(n, t, a + 0.1 + i * 0.05)); this.s.forEach((n, i) => fadeUp(n, t, A("a10", 1) + i * 0.4)); });
sc("last", LAST, FIN, function (r) {
  ground(r); this.b = brand(r, 290, { size: 150, icon: 150 }); this.a = css(el("div", "meta", L("收藏过的东西，用得上的时候提醒你", "Reminds you of what you saved, when you need it"), r), { top: "530px", fontSize: L("56px", "50px"), color: "#43516a" }); this.c = css(el("div", "meta", L("代码和评测都在 GitHub。旁白由 AI 生成，视频网站的画面是示意", "Code and tests are on GitHub. AI-generated voice; the video site is a mock-up"), r), { top: "800px", fontSize: "32px", color: "#7a879b" });
}, function (t) { this.b.at(t, LAST + 0.2); fadeUp(this.a, t, LAST + 0.7); fadeUp(this.c, t, LAST + 1.2); });

// ================================================================ the narration, written along the lower edge
scene("caps", 0, FIN, function (r) {
  this.list = Object.keys(T).flatMap(k => V[k].caps.map(([s], i) => ({ s, a: A(k, i), b: B(k, i) }))); this.list.forEach((c, i) => { const n = this.list[i + 1]; c.end = Math.min(c.b + 0.6, n ? n.a - 0.06 : 999); }); this.n = el("div", "cap2", null, r); this.now = null;
}, function (t) { const c = this.list.find(c => t >= c.a - 0.05 && t < c.end); if (c !== this.now) { this.now = c; this.n.innerHTML = c ? `<span>${c.s}</span>` : ""; } if (c) this.n.style.opacity = Math.min(prog(t, c.a - 0.05, 0.25), 1 - prog(t, c.end - 0.15, 0.15)); });

runFilm({ end: FIN, fadeIds: FADES, load: async () => { await loadCard(); STEPS = await (await fetch("../library/steps.json")).json(); }, timeline: () => ({
  comment: "AI-generated narration / 旁白由 AI 生成",
  voices: Object.keys(T).map(k => ({ file: `voice/${L("zh", "en")}/${k}.mp3`, at: +T[k].toFixed(3), rms_db: -15, af: "acompressor=threshold=-24dB:ratio=2.5:attack=6:release=140" })),
  music: [{ file: "calm.mp3", at: 0, from: 0, len: FIN, gain: 0.3, fadeIn: 1.5, fadeOut: 3 }],
  duck: [{ from: T.a1, to: END("a10"), db: -5, ramp: 1 }],
  clicks: [STARRED, GO], sfx: [{ file: "confirmation_002.ogg", at: +CARD.toFixed(3), gain: 0.07 }],
}) });
