// ChekhovsGun: the promo film (1:15, 1920×1080, 30 fps). The card and the save toast are the extension's own, the lectures, the
// thumbnails and the chart are the website's, and the sites around them are drawn plainly, not copied (kit.js). Every cut sits on
// a bar of the music ("Inspiring Happy Acoustic Folk", 104 BPM).

// ---------------------------------------------------------------- music grid
const BAR = 2.30768, TRACK0 = 0.0616;
const bar = n => n * BAR;
const CUT = { hook: 0, play: bar(3), title: bar(5), act1: bar(7), act2: bar(11), act3: bar(15), post: bar(20), quiet: bar(24), end: bar(28) };
// The end card plays the track's last phrase (from its bar 52) and the decay of its last chord.
const END = +(bar(28) + 10.54).toFixed(3);

// ---------------------------------------------------------------- narration
// Kokoro-82M af_heart (promo/voice/c*.wav): [file, film time, length]; the words are in lines.json.
const NARR = [["c01", 0.6, 2.11], ["c02", 3.5, 2.6], ["c03", 7.25, 3.65], ["c04", 12.1, 2.69], ["c05", 16.5, 6.82], ["c06", 23.7, 1.21], ["c07", 25.8, 4.81],
  ["c08", 31.1, 2.96], ["c09", 35.0, 3.13], ["c10", 38.6, 5.78], ["c11", 46.5, 2.75], ["c12", 50.0, 4.19], ["c13", 55.8, 6.61], ["c14", 65.4, 4.06]];
// when a word is said, as film time (faster-whisper)
const W = { save: 2.25, gun: 9.62, sites: [20.38, 21.04, 21.74, 22.15, 22.72], card: 38.74, click: 41.62, second: 42.88, light: 48.05,
  quiet: 57.1, sameSite: 59.9, match: 60.9, chips: [31.2, 31.85, 32.55] };

// ---------------------------------------------------------------- what is on the pages
const SAVED = { title: "Attention, drawn: where Q, K and V come from", author: "Tea Break Algorithms", source: ["youtube", "YouTube"], ago: "saved 3 weeks ago", at: "12:20",
  quote: "The <mark>attention</mark> score is the dot product of the <mark>query</mark> with every <mark>key</mark>. It grows with the dimension, so <mark>divide by √d</mark> or softmax saturates." };
const RAIL = [["descent", "Gradient descent: what goes down?", "182K views", "14:06"], ["overfit", "Overfitting: when validation turns", "97K views", "8:41"],
  ["position", "Why positional encoding uses sines", "63K views", "11:52"], ["softmax", "Softmax temperature in one plot", "124K views", "5:28"], ["kernel", "What a kernel looks at", "210K views", "9:15"]];
const TALK = { slide: "lecture-a", title: SAVED.title, who: SAVED.author, save: ["Save", "Saved"] };
const LATER = { slide: "lecture-b", title: "Transformers in one sitting, part 2: many heads", who: "Models After Dark", save: ["Save", "Saved"] };

// ================================================================ scenes

// 1. Hook: a great video, Save; then the list it goes to, where new saves keep burying it.
const LIST = [["kernel", "What a kernel looks at", "3 months ago"], ["softmax", "Softmax temperature in one plot", "5 months ago"], ["position", "Why positional encoding uses sines", "7 months ago"],
  ["overfit", "Overfitting: when validation turns", "a year ago"], ["descent", "Gradient descent: what goes down?", "a year ago"], ["lecture-b", "Transformers in one sitting", "2 years ago"]];
const FRESH = [["overfit", "Dropout, and why it works"], ["descent", "Momentum, explained with a ball"], ["softmax", "Cross-entropy without tears"], ["kernel", "Reading a feature map"], ["position", "Fourier series, slowly"],
  ["lecture-b", "What the eight heads learn"], ["descent", "Learning rates that work"], ["overfit", "How much data is enough?"]];
scene("hook", CUT.hook, CUT.play, function (root) {
  ground(root);
  this.h1 = leftHead(root, ["You find a", "great video.", "You hit *save.*"], { top: 372, size: 82 });
  this.h2 = leftHead(root, ["Then it sits", "in a folder you", "*never open again.*"], { top: 372, size: 82 });
  this.w = win(root, { x: 800, y: 108, w: 1040, h: 864, vw: 900, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.v = videoPage(this.a, 900, { pw: 852, ...TALK });
  this.b = this.w.page();
  el("div", "ltitle", "Watch later<small>Private</small>", this.b);
  const row = (pic, title, when) => el("div", "lrow", `<span class="th"><img src="${PIC(pic)}"></span><span><b>${title}</b><small>Added ${when}</small></span>`, this.b);
  this.mine = row("lecture-a", TALK.title, "just now");
  this.mine.classList.add("mine");
  this.old = LIST.map(r => row(...r));
  this.fresh = FRESH.map(r => row(...r, "today"));
  for (const i of this.b.querySelectorAll("img")) pending.push(i.decode().catch(() => {}));
  this.cur = cursor(root);
}, function (t) {
  this.h1.at(t, 0.3, W.save + 1.0);
  this.h2.at(t, W.save + 1.35);
  this.v.at(86 + t, 1085);
  this.v.saved(t >= W.save);
  this.v.save.style.transform = `scale(${1 + 0.12 * kick(t, [W.save], 0.3)})`;
  const sv = this.v.save.getBoundingClientRect(), x = sv.left + sv.width * 0.55, y = sv.top + sv.height * 0.55;
  this.cur.update(t, [[0.9, 1240, 1010], [W.save - 0.12, x, y], [W.save + 0.8, x + 40, y + 60]], [W.save]);
  const k = prog(t, W.save + 1.1, 0.25, ease);
  this.a.style.opacity = 1 - k;
  this.b.style.opacity = k;
  this.w.url(t < W.save + 1.25 ? "youtube.com/watch?v=…" : "youtube.com/playlist?list=WL");
  // new saves land on top every 0.28 s from 4.4 s and push yours down
  const pr = FRESH.map((_, j) => prog(t, 4.4 + j * 0.28, 0.24, ease)), ins = pr.reduce((a, b) => a + b, 0);
  const at = (n, p) => css(n, { top: 104 + p * 104 + "px" });
  let acc = 0;
  this.fresh.forEach((n, j) => { acc += pr[j]; at(n, ins - acc); n.style.opacity = pr[j]; });
  at(this.mine, ins);
  this.old.forEach((n, i) => at(n, i + 1 + ins));
});

// 2. The play, as a page of its script: what hangs on the wall in act one goes off in act three.
scene("play", CUT.play, CUT.title, function (root) {
  ground(root);
  this.sheet = el("div", "sheet", '<h4>ACT ONE</h4><p>A study. Evening.<br><span class="mk">On the wall hangs a rifle.</span></p><h4 class="third">ACT THREE</h4><p class="third"><span class="mk two">The rifle goes off.</span></p>', root);
  this.mk = [...this.sheet.querySelectorAll(".mk")];
  this.third = [...this.sheet.querySelectorAll(".third")];
}, function (t) {
  const s = t - CUT.play, hit = kick(t, [W.gun], 0.32);
  css(this.sheet, { opacity: prog(s, 0, 0.3), transform: `translateY(${(1 - prog(s, 0, 0.6, expoOut)) * 60}px) scale(${lerp(1, 1.035, clamp(s / 4.6)) + 0.022 * hit}) rotate(${0.35 * hit}deg)` });
  this.mk[0].style.backgroundSize = `${100 * prog(t, 7.95, 0.7, ease)}% 100%`;
  this.third.forEach((n, i) => fadeUp(n, t, [W.gun - 0.42, W.gun - 0.04][i], { dy: 14, d: 0.28 }));
  this.mk[1].style.backgroundSize = `${100 * prog(t, W.gun, 0.16, easeOut)}% 100%`;
});

// 3. Title.
scene("title", CUT.title, CUT.act1, function (root) {
  ground(root);
  this.b = brand(root, 346);
  this.line = words(root, "Just *save* it.", { size: 92, top: 590, center: true });
}, function (t) {
  this.b.at(t, CUT.title + 0.1);
  rise(this.line.ws, t, CUT.title + 1.0);
});

// 4. Act one: the save buttons you already click, one per site.
const SITES = [["youtube", "YouTube", "Attention, drawn: where Q, K and V come from", "Save", "Saved"], ["bilibili", "Bilibili", "一口气看懂 Transformer", "收藏", "已收藏"],
  ["github", "GitHub", "teabreak-lab / attention-notes", "Star", "Starred"], ["x", "X", "Why everyone divides by √d, in six posts", "Bookmark", "Bookmarked"], ["xiaohongshu", "RedNote", "注意力机制｜一张图看懂", "收藏", "已收藏"]];
const TOAST = W.sites[4] + 0.23;
scene("act1", CUT.act1, CUT.act2, function (root) {
  ground(root);
  this.act = words(root, "Act one", { size: 44, left: 100, top: 286 });
  this.h = leftHead(root, ["Save the way", "you *already do.*"], { top: 352, size: 82 });
  this.rows = SITES.map(([id, site, title], i) => {
    const r = css(el("div", "prow", `<span class="logo" style="background:${self.ChekhovsGunMarks.tint(id)}"></span><span class="what"><b>${title}</b><small>${site}</small></span><span class="pill save"></span>`, root), { left: "870px", top: 120 + i * 172 + "px" });
    r.querySelector(".logo").append(self.ChekhovsGunMarks.mark(id));
    return { r, b: r.querySelector(".save") };
  });
  const box = css(el("div", "abs", null, root), { left: "100px", top: "640px", width: "440px", height: "120px", transformOrigin: "0 0", transform: "scale(1.6)" });
  this.toast = shadowLayer(box);
  this.toast.set(toastHtml(ui("已收进 ChekhovsGun"), ui("刷到相关的，我就叼回来给你")));
  this.cur = cursor(root);
}, function (t) {
  rise(this.act.ws, t, CUT.act1 + 0.3);
  this.h.at(t, CUT.act1 + 0.5);
  const pts = this.rows.map(({ r, b }, i) => {
    const at = W.sites[i], on = t >= at;
    fadeUp(r, t, CUT.act1 + 0.3 + i * 0.1, { dy: 30 });
    const html = `${STAR(on)}<b>${SITES[i][on ? 4 : 3]}</b>`;
    if (b.innerHTML !== html) b.innerHTML = html;
    b.classList.toggle("on", on);
    b.style.transform = `scale(${1 + 0.08 * kick(t, [at], 0.3)})`;
    const c = b.getBoundingClientRect();
    return [at - 0.08, c.left + c.width * 0.5, c.top + c.height * 0.55];
  });
  this.cur.update(t, [[W.sites[0] - 0.78, 1380, 1066], ...pts, [W.sites[4] + 0.6, pts[4][1] + 80, pts[4][2] + 90]], W.sites.map(s => s - 0.02));
  this.toast.host.style.opacity = prog(t, TOAST, 0.3);
  this.toast.host.style.transform = `translateY(${(1 - prog(t, TOAST, 0.3, easeOut)) * 14}px)`;
});

// 5. Act two: what it read becomes passages with their times, indexed twice, inside the browser.
const SUBS = [["12:20", "The score is a dot product: query with key."], ["12:31", "It grows with the dimension,"], ["12:38", "so divide by the square root of d."],
  ["13:46", "Softmax turns the scores into weights,"], ["13:52", "and the weights average the values."], ["13:59", "That is all attention is."]];
// 24 cells of a passage's vector, the same in every frame
const CELLS = k => Array.from({ length: 24 }, (_, i) => { const v = Math.abs(Math.sin((i + 1) * 12.9898 + k * 78.233) * 43758.5453) % 1; return `<i style="background:rgba(47,111,178,${(0.12 + 0.85 * v).toFixed(2)})"></i>`; }).join("");
scene("act2", CUT.act2, CUT.act3, function (root) {
  ground(root);
  this.act = words(root, "Act two", { size: 44, left: 100, top: 286 });
  this.h = leftHead(root, ["It indexes", "*every passage.*"], { top: 352, size: 82 });
  this.chips = ["No server", "No account", "Nothing leaves your machine"].map((s, i) => css(el("div", "no", s, root), { left: "100px", top: 610 + i * 66 + "px" }));
  this.zone = css(el("div", "zone", "<span>Your browser</span>", root), { left: "850px", top: "132px", width: "970px", height: "830px" });
  this.src = css(el("div", "src", `<img src="${PIC("lecture-a")}"><span><b>${TALK.title}</b><small>YouTube, saved with its subtitles</small></span>`, root), { left: "898px", top: "178px", width: "874px" });
  pending.push(this.src.querySelector("img").decode().catch(() => {}));
  this.subs = SUBS.map(([ts, s], i) => css(el("div", "sub", `<em>${ts}</em>${s}`, root), { left: "930px", top: 346 + i * 48 + (i > 2 ? 26 : 0) + "px" }));
  this.boxes = [0, 1].map(k => css(el("div", "chunk", null, root), { left: "898px", top: 334 + k * 170 + "px", width: "874px", height: "158px" }));
  this.index = [0, 1].map(k => css(el("div", "ix", k ? `<b>By meaning</b><span class="cells">${CELLS(1)}</span>` : '<b>By words</b><span class="terms"><i>attention</i><i>query</i><i>key</i><i>dot product</i><i>√d</i></span>', root), { left: "898px", top: 706 + k * 112 + "px", width: "874px" }));
}, function (t) {
  rise(this.act.ws, t, CUT.act2 + 0.3);
  this.h.at(t, CUT.act2 + 0.5);
  fadeUp(this.zone, t, CUT.act2 + 0.15, { dy: 0 });
  fadeUp(this.src, t, 26.0);
  this.subs.forEach((n, i) => fadeUp(n, t, 26.7 + i * 0.2, { dy: 12 }));
  this.boxes.forEach((n, k) => pop(n, t, 28.15 + k * 0.3, { from: 0.97 }));
  this.index.forEach((n, k) => fadeUp(n, t, 28.95 + k * 0.3));
  this.index[1].querySelectorAll(".cells i").forEach((c, i) => { c.style.opacity = prog(t, 29.35 + i * 0.025, 0.12); });
  // "right in your browser": its edge comes forward
  this.zone.style.borderColor = `rgba(20,35,58,${0.25 + 0.75 * prog(t, 29.6, 0.4, ease)})`;
  this.chips.forEach((n, i) => fadeUp(n, t, W.chips[i], { dy: 16 }));
});

// 6. Act three: weeks later, a related video; the card speaks up; one click lands on 12:20 of the saved one.
const WIN3 = { x: 100, y: 170, w: 1720, h: 850, vw: 1440 }, PW = 920;
scene("act3", CUT.act3, CUT.post, function (root) {
  ground(root);
  const C = W.card, K = W.click;
  this.heads = [["Act three. *Weeks later…*", 34.9, C - 0.29], ["A card *speaks up.*", C + 0.01, K - 0.47], ["One click, *the exact second.*", K - 0.22, null]].map(([s, a, o]) => ({ h: topHead(root, s), a, o }));
  this.w = win(root, { ...WIN3, url: "youtube.com/watch?v=…" });
  this.a = this.w.page();
  this.va = videoPage(this.a, WIN3.vw, { pw: PW, ...LATER, rail: RAIL });
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  this.card.set(cardHtml(SAVED));
  this.b = this.w.page();
  this.vb = videoPage(this.b, WIN3.vw, { pw: PW, ...TALK, rail: RAIL, cap: "Dot the query with every key, then divide by √d" });
  this.vb.saved(true);
  this.ring = ring(root);
  this.cur = cursor(root);
}, function (t) {
  const C = W.card, K = W.click;
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  this.va.at(221 + (t - CUT.act3), 1450);
  this.vb.at(740 + Math.max(0, t - (K + 0.78)), 1085);
  const sw = prog(t, K + 0.68, 0.25, ease);
  this.a.style.opacity = this.ui.style.opacity = 1 - sw;
  this.b.style.opacity = sw;
  this.w.url(t < K + 0.68 ? "youtube.com/watch?v=…" : "youtube.com/watch?v=…&t=740s");
  this.vb.cap.style.opacity = prog(t, K + 0.93, 0.3);
  // the card rises in; the view closes in on it, then pulls back after the click
  this.card.host.style.opacity = prog(t, C, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, C, 0.3, easeOut)) * 14}px)`;
  landOn(this.card, t, C + 0.18);
  const ch = this.card.q(".root").offsetHeight + PERCH, cx = WIN3.vw - 20 - 186, cy = this.w.vh - 20 - ch / 2, mid = [WIN3.vw / 2, this.w.vh / 2];
  this.w.view(...camAt([[CUT.act3, 1, ...mid], [C + 0.21, 1, ...mid], [C + 0.86, 1.72, cx, cy], [K + 0.18, 1.72, cx, cy], [K + 0.73, 1, ...mid]], t));
  const go = this.card.q(".go").getBoundingClientRect(), gx = go.left + go.width * 0.5, gy = go.top + go.height * 0.55;
  this.cur.update(t, [[K - 0.87, go.left + 260, go.top + 190], [K - 0.12, gx, gy], [K + 0.38, gx, gy]], [K]);
  ringOn(this.ring, this.vb.time, window_(t, W.second - 0.05, CUT.post, 0.25, 0.3), 12);
});

// 7. On a post: the passage scrolled to and lit; then, with an AI key, the card explains the link.
const EXPLAIN = "This part says every head divides by √d before softmax. The video you saved three weeks ago shows why at 12:20: dot products grow with the dimension, and without the division one word takes all the weight.";
const ARTICLE = `<div class="by"><span class="av">P</span>Paper Notes<small>@paper_notes</small></div><h1>Why everyone divides by √d</h1>
<p>Read enough attention code and you meet the same line in every repository: scores over the square root of the key size. It looks like a detail. It is not.</p>
<h2>What a dot product does as it gets longer</h2>
<p>Take two random vectors with unit variance. Their dot product has mean zero, and its variance is the number of dimensions. At 64 that is a spread of 8; at 4,096 it is 64.</p>
<h2>What softmax does with that</h2>
<p><span class="tf">Softmax is exponential: when one score is thirty ahead of the rest, it takes all the weight and the gradient of everything else is zero. Dividing by √d brings the spread back to one, whatever the size.</span></p>
<p>That is the whole trick. It costs one multiplication, and without it large models do not train.</p>
<h2>Where else you meet it</h2><p>Initialisation schemes scale by the same root, for the same reason: keep the variance the same from layer to layer.</p>`;
scene("post", CUT.post, CUT.quiet, function (root) {
  ground(root);
  this.heads = [["On a post, it *lights up the passage.*", 46.4, 49.5], ["With your own AI key, *it explains the link.*", 49.8, null]].map(([s, a, o]) => ({ h: topHead(root, s), a, o }));
  this.w = win(root, { ...WIN3, url: "" });
  this.c = this.w.page();
  this.art = css(el("div", "art", ARTICLE, this.c), { top: "40px" });
  this.tf = this.art.querySelector(".tf");
  this.a = this.w.page();
  this.va = videoPage(this.a, WIN3.vw, { pw: PW, ...LATER, rail: RAIL });
  this.ui = this.w.ui();
  this.card = shadowLayer(this.ui);
  // the view closes in on the card at its final height (the explanation streams in)
  this.card.set(cardHtml(SAVED, { explain: EXPLAIN }));
  this.ch = this.card.q(".root").offsetHeight + PERCH;
}, function (t) {
  for (const h of this.heads) h.h.at(t, h.a, h.o);
  const sw = prog(t, 49.6, 0.3, ease);
  this.c.style.opacity = 1 - sw;
  this.a.style.opacity = this.ui.style.opacity = sw;
  this.w.url(t < 49.6 ? "x.com/paper_notes/status/…#:~:text=Softmax%20is%20exponential…" : "youtube.com/watch?v=…");
  // scrolled so that the passage sits 190 px below the top
  this.c.style.transform = `translateY(${-(this.tf.offsetTop + 40 - 190) * prog(t, 46.6, 1.1, ease)}px)`;
  this.tf.style.backgroundSize = `${100 * prog(t, W.light - 0.1, 0.55, ease)}% 100%`;
  this.va.at(390 + (t - 49.6), 1450);
  this.card.set(cardHtml(SAVED, { explain: t < 50.6 ? "" : typed(EXPLAIN, t, 50.6, 3.3, "▍") }));
  this.card.host.style.opacity = prog(t, 49.85, 0.3);
  this.card.host.style.transform = `translateY(${(1 - prog(t, 49.85, 0.3, easeOut)) * 14}px)`;
  const cx = WIN3.vw - 20 - 186, cy = this.w.vh - 20 - this.ch / 2, z = Math.min(1.7, this.w.vh / (this.ch + 44)); // as close as the whole card allows
  this.w.view(...(t < 49.6 ? [1.25, WIN3.vw / 2, 300] : camAt([[49.6, z - 0.12, cx, cy], [50.4, z, cx, cy]], t)));
});

// 8. When nothing fits it stays quiet: only this site's saves are looked through, and a match has to clear the line.
scene("quiet", CUT.quiet, CUT.end, function (root) {
  ground(root);
  this.h = leftHead(root, ["When nothing fits,", "*it stays quiet.*"], { top: 84, size: 76 });
  this.w = win(root, { x: 96, y: 330, w: 800, h: 640, vw: 800, url: "youtube.com/watch?v=…" });
  this.v = videoPage(this.w.page(), 800, { pw: 752, slide: "/promo/film/sourdough.svg", title: "Sourdough, start to finish", who: "Bread at Home", likes: "31K", save: ["Save", "Saved"] });
  this.lab = css(el("div", "mlab", "Only your saves from this site", root), { left: "990px", top: "120px" });
  this.tiles = SITES.map(([id], i) => { const n = css(el("div", "logo big", null, root), { left: 990 + i * 128 + "px", top: "180px", background: self.ChekhovsGunMarks.tint(id) }); n.append(self.ChekhovsGunMarks.mark(id)); return n; });
  this.mlab = css(el("div", "mlab", "How sure it is, on 144 test pages", root), { left: "990px", top: "350px" });
  this.chart = dotChart(root, { x: 990, y: 414, w: 830, r: 7.5, rows: [130, 392] });
  this.now = css(el("div", "now", "this page", root), {});
  this.axis = css(el("div", "axis", "<span>unsure</span><span>sure</span>", root), { left: "990px", top: "816px", width: "830px" });
  this.no = css(el("div", "verdict", "Below the line: no card.", root), { left: "990px", top: "880px" });
}, function (t) {
  this.h.at(t, CUT.quiet + 0.3);
  fadeUp(this.w.n, t, CUT.quiet + 0.1, { dy: 30 });
  this.v.at(611 + (t - CUT.quiet), 1530);
  fadeUp(this.lab, t, W.sameSite - 1.6);
  const dim = prog(t, W.sameSite, 0.4, ease);
  this.tiles.forEach((n, i) => { fadeUp(n, t, W.sameSite - 1.5 + i * 0.08, { dy: 18 }); if (i && t >= W.sameSite) n.style.opacity = 1 - 0.82 * dim; });
  fadeUp(this.mlab, t, W.sameSite - 0.7);
  fadeUp(this.chart.svg, t, W.sameSite - 0.6, { dy: 0 });
  this.chart.at(prog(t, W.sameSite - 0.6, 1.5, x => x));
  fadeUp(this.axis, t, W.sameSite - 0.4);
  // this page's own dot comes in under the line
  const k = prog(t, W.match + 0.35, 0.6, backOut), x = 990 + this.chart.X(0.24);
  css(this.now, { left: x - this.now.offsetWidth / 2 + "px", top: 414 + 392 - 262 + "px", opacity: clamp(k), transform: `translateY(${(1 - k) * -40}px)` });
  fadeUp(this.no, t, W.match + 0.95);
});

// 9. End card.
scene("end", CUT.end, END, function (root) {
  ground(root);
  this.b = brand(root, 268);
  this.line = words(root, "Just *save* it.", { size: 92, top: 504, center: true });
  this.m1 = css(el("div", "meta", "Free and open source, for Chrome and Edge", root), { top: "688px" });
  this.m2 = css(el("div", "meta url2", "github.com/JaspinXu/ChekhovsGun", root), { top: "756px" });
}, function (t) {
  const s = t - CUT.end;
  this.b.at(s, 0.1);
  rise(this.line.ws, s, 1.75);
  fadeUp(this.m1, s, 2.85, { dy: 20 });
  fadeUp(this.m2, s, 3.6, { dy: 20 });
});

// ================================================================ the film
runFilm({
  end: END,
  fadeIds: new Set(["play", "title", "act1", "act2", "act3", "post", "quiet", "end"]),
  load: loadCard,
  timeline: () => {
    const r3 = x => +x.toFixed(3), track = "inspiring-happy-acoustic-folk.mp3";
    return {
      music: [{ file: track, at: 0, from: TRACK0, len: r3(bar(28)), fadeIn: 0.01, fadeOut: 0.04 },
        { file: track, at: r3(bar(28)), from: r3(TRACK0 + bar(52)), len: r3(END - bar(28)), fadeIn: 0.01, fadeOut: 0.3 }],
      ending: { finale: r3(END - 0.7), fin: r3(END - 0.7), end: r3(END), dip: 0 },
      voices: NARR.map(([k, at]) => ({ file: `voice/${k}.wav`, at, rms_db: -11.5, af: "deesser=i=0.5" })),
      duck: NARR.map(([, at, d]) => ({ from: r3(at - 0.1), to: r3(at + d - 0.15), db: -8 })),
      whooshes: [CUT.play, CUT.title, CUT.act1, CUT.act2, CUT.act3, CUT.post, CUT.quiet, CUT.end].map(r3),
      clicks: [W.save, W.save + 0.45, W.click, ...W.sites].map(r3),
      pops: [W.card, 49.85, 28.15, 28.45].map(r3),
      chimes: [TOAST, W.light, W.second].map(r3),
      sparkles: [W.gun, CUT.title + 0.1, CUT.end + 0.15].map(r3),
      comment: "Contains AI-generated content: the narration is a synthetic voice.",  // the platforms ask that it says so
    };
  },
});
