// Film helpers (ported from the AI Tutor promo films, 2026-10/11). Plain script: everything here is global.
// A film defines scenes with scene(id, start, end, build, render) and calls runFilm(); window.__render(t) paints time
// t statelessly (render.mjs takes frames out of order, from several pages at once).
const FPS = 30;
const stage = document.getElementById("stage");

// ---------------------------------------------------------------- the cut
// Two cuts from one timeline: the English one across (1920×1080: the READMEs, the site) and index.html?cut=zh, the
// Chinese one upright (1080×1920, Chinese narration and burned-in subtitles), one file posted as it is to Douyin,
// Xiaohongshu and Bilibili. L(en, zh) picks the cut's text, F(across, upright) its layout value.
// ?cover=1080x1440 (with the cut) paints only the film's "cover" scene, at that size: the platforms' covers.
const Q = new URLSearchParams(location.search);
const ZH = Q.get("cut") === "zh", V = ZH;
const COVER = (Q.get("cover") || "").match(/^(\d+)x(\d+)$/);
const SW = COVER ? +COVER[1] : V ? 1080 : 1920, SH = COVER ? +COVER[2] : V ? 1920 : 1080;
const L = (en, zh) => (ZH ? zh : en);
const F = (h, v) => (V ? v : h);
stage.classList.add(ZH ? "zh" : "en", V ? "v" : "h");
stage.style.width = SW + "px";
stage.style.height = SH + "px";
document.documentElement.lang = ZH ? "zh-CN" : "en";

// ---------------------------------------------------------------- motion
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = t => 1 - Math.pow(1 - t, 3);
const expoOut = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const backOut = t => { const c1 = 1.6, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const prog = (t, t0, d, e = easeOut) => e(clamp((t - t0) / d));
// 1 → 0 over `d` after each time in `times` (a tap, a bump)
const kick = (t, times, d = 0.25) => times.reduce((m, x) => (t >= x && t < x + d ? Math.max(m, 1 - (t - x) / d) : m), 0);
// fades in at a, out at b (seconds of fade: fi, fo)
const window_ = (t, a, b, fi = 0.4, fo = 0.4) => Math.min(prog(t, a, fi, ease), 1 - prog(t, b - fo, fo, ease));
function rand(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

// ---------------------------------------------------------------- DOM
function el(tag, cls, html, parent) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  if (parent) parent.appendChild(n);
  return n;
}
function css(n, o) { Object.assign(n.style, o); return n; }
function show(n, k) { n.style.opacity = k; n.style.visibility = k <= 0.001 ? "hidden" : "visible"; }
const pending = [];
function img(parent, src, cls = "abs") {
  const i = el("img", cls, null, parent);
  i.src = src;
  pending.push(i.decode().catch(() => {}));
  return i;
}

// ---------------------------------------------------------------- type
// Words rising out of a mask. Chinese has no spaces: "|" marks where its pieces split ("一半时间在|*等。*").
function words(parent, text, { size = 120, left = null, top = 0, center = false, color = null, cls = "display" } = {}) {
  const line = el("div", `abs line ${cls}`, null, parent);
  css(line, { fontSize: size + "px", top: top + "px" });
  if (center) css(line, { left: 0, right: 0, textAlign: "center" }); else css(line, { left: left + "px" });
  if (color) line.style.color = color;
  // *word, or *several words* for an accent that spans words
  const ws = [];
  let acc = false;
  const bar = text.includes("|");
  text.split(bar ? "|" : " ").forEach((w, i, all) => {
    const o = el("span", "w", null, line);
    if (w.startsWith("*")) { acc = true; w = w.slice(1); }
    const isA = acc;
    if (w.endsWith("*")) { acc = false; w = w.slice(0, -1); }
    ws.push(el("span", isA ? "accent" : null, w, o));
    if (!bar && i < all.length - 1) line.appendChild(document.createTextNode(" "));
  });
  return { line, ws };
}
// The words of `ws` rise in turn from t0 (or at the given times); `out` fades them away.
function rise(ws, t, times, { d = 0.42, step = 0.07, out = null, outD = 0.3 } = {}) {
  ws.forEach((w, i) => {
    const t0 = Array.isArray(times) ? times[Math.min(i, times.length - 1)] : times + i * step;
    const k = prog(t, t0, d, expoOut);
    const o = out != null ? 1 - prog(t, out, outD, ease) : 1;
    w.style.transform = `translateY(${(1 - k) * 105}%)`;
    w.style.opacity = Math.min(k * 1.4, 1) * o;
    w.style.filter = k < 1 ? `blur(${(1 - k) * 6}px)` : "none";
  });
}
// A block that fades up into place.
function fadeUp(n, t, t0, { out = null, outD = 0.3, dy = 24, d = 0.5 } = {}) {
  const k = prog(t, t0, d, expoOut), o = out != null ? 1 - prog(t, out, outD, ease) : 1;
  css(n, { opacity: k * o, transform: `translateY(${(1 - k) * dy}px)` });
}
function pop(n, t, t0, { d = 0.45, from = 0.6, out = null, outD = 0.3 } = {}) {
  const v = prog(t, t0, d, backOut), o = out != null ? 1 - prog(t, out, outD, ease) : 1;
  css(n, { opacity: clamp(v * 2) * o, transform: `scale(${lerp(from, 1, v)})` });
}
// Text typed in by `t`, with a caret while it types.
function typed(s, t, a, d, caret = "▍") {
  const n = Math.round(s.length * prog(t, a, d, x => x));
  return s.slice(0, n) + (n < s.length && t > a ? caret : "");
}
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------- cursor
const CURSOR = `<svg viewBox="0 0 26 38" width="26" height="38"><path d="M2.5 2.5V30.5L9.3 24.2L13.9 35L18.7 32.9L14.2 22.3H23.3Z" fill="#111" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
// A pointer moved by keyframes [[t, x, y], …], pressing at `clicks`.
function cursor(root) {
  const c = el("div", "cursor", CURSOR, root), r = el("div", "ripple", null, root);
  return {
    update(t, keys, clicks = [], { scale = 1.6 } = {}) {
      if (t < keys[0][0] - 0.25 || t > keys[keys.length - 1][0] + 0.6) { c.style.display = r.style.display = "none"; return; }
      let x = keys[0][1], y = keys[0][2];
      for (let i = 1; i < keys.length; i++) {
        if (t <= keys[i][0]) { const k = ease(clamp((t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]))); x = lerp(keys[i - 1][1], keys[i][1], k); y = lerp(keys[i - 1][2], keys[i][2], k); break; }
        x = keys[i][1]; y = keys[i][2];
      }
      const op = Math.min(clamp((t - keys[0][0] + 0.25) / 0.25), 1 - clamp((t - keys[keys.length - 1][0] - 0.3) / 0.3));
      const press = kick(t, clicks, 0.16);
      css(c, { display: "block", transform: `translate(${x - 4}px, ${y - 3}px) scale(${scale * (1 - 0.15 * press)})`, opacity: op });
      const last = clicks.map(s => t - s).filter(d => d >= 0 && d < 0.5).pop();
      if (last == null) { r.style.display = "none"; return; }
      const rr = lerp(14, 70, easeOut(last / 0.5));
      css(r, { display: "block", left: x - rr + "px", top: y - rr + "px", width: rr * 2 + "px", height: rr * 2 + "px", opacity: 1 - last / 0.5 });
    },
  };
}

// ---------------------------------------------------------------- backgrounds
// The title and end card's field: large blurred pastels drifting on a light ground, a soft light behind the
// middle (the AI Tutor films' "aurora", chosen over glows, halftones and ribbons). `set`: [colour, size, x, y, opacity].
function aurora(root, ground, set) {
  css(el("div", "fill", null, root), { background: ground });
  const bs = set.map(([c, s, x, y, o]) => css(el("div", "blob", null, root), { width: s + "px", height: s + "px", left: x + "px", top: y + "px", background: c, opacity: o, filter: "blur(150px)" }));
  css(el("div", "fill", null, root), { background: `radial-gradient(${COVER ? `${SW * .5}px ${SH * .55}px at 50% 46%` : F("980px 600px at 50% 47%", "820px 1100px at 50% 44%")}, rgba(255,255,255,.85), rgba(255,255,255,0) 72%)` });
  return t => bs.forEach((n, i) => { n.style.transform = `translate(${Math.sin(t * .22 + i * 1.7) * 90}px, ${Math.cos(t * .19 + i) * 60}px) scale(${1 + .06 * Math.sin(t * .3 + i)})`; });
}
// Scenes' ground: a light paper with a faint dot grid and two slow colour washes.
function paper(root, ground, dot, washes) {
  css(el("div", "fill", null, root), { background: ground });
  css(el("div", "dots", null, root), { backgroundImage: `radial-gradient(${dot} 1.5px, transparent 1.7px)` });
  const bs = washes.map(([c, s, x, y, o]) => css(el("div", "blob", null, root), { width: s + "px", height: s + "px", left: x + "px", top: y + "px", background: c, opacity: o }));
  return t => bs.forEach((n, i) => { n.style.transform = `translate(${Math.sin(t * .35 + i * 2) * 60}px, ${Math.cos(t * .3 + i) * 45}px)`; });
}

// ---------------------------------------------------------------- film
const SCENES = [];
const scene = (id, start, end, build, render) => SCENES.push({ id, start, end, build, render });

// ---------------------------------------------------------------- narration and subtitles
// The narration's timing (voice/zh/timing.json, from voice/zh.py): per line its text, length and words [text, from, to].
let TIMING = {};
// Seconds into line `key` where character `i` of its text is said (a character between words takes the last word's end).
function charTimes(key) {
  const { text, words: ws } = TIMING[key];
  const out = new Array(text.length).fill(null), ends = [];
  let pos = 0;
  for (const [w, a, b] of ws) {
    const j = text.indexOf(w, pos);
    if (j < 0) continue;
    for (let k = 0; k < w.length; k++) out[j + k] = a + ((b - a) * k) / w.length;
    pos = j + w.length;
    ends[pos] = b;
  }
  let last = ws.length ? ws[0][1] : 0;
  for (let i = 0; i < out.length; i++) last = out[i] = out[i] ?? ends[i] ?? last;
  return out;
}
// Film time of `phrase` in line `key` placed at `at` (narr: [[key, at], …]).
function sayAt(narr, key, phrase) {
  const at = narr.find(([k]) => k === key)[1], i = TIMING[key].text.indexOf(phrase);
  if (i < 0) throw new Error(`"${phrase}" is not in ${key}`);
  return at + charTimes(key)[i];
}
// Subtitle cues from the narration: each line is cut at its punctuation into pieces of at most `max` characters (a run
// of Latin letters counts as about half its length), shown from the piece's first word until the next piece, without
// the punctuation at its end; a line's last piece stays up to `hold` seconds after the voice.
function cuesFrom(narr, max, hold = 0.5) {
  const cues = [];
  narr.forEach(([key, at], n) => {
    const { text, words: ws } = TIMING[key];
    const ct = charTimes(key);
    const parts = [];
    let cur = "", start = 0;
    const size = s => s.replace(/[A-Za-z0-9 ]+/g, m => "x".repeat(Math.ceil(m.length / 2))).length;
    // where words start (a clause too long for one line breaks at the word nearest its middle)
    const starts = new Set();
    let pos = 0;
    for (const [w] of ws) { const j = text.indexOf(w, pos); if (j >= 0) { starts.add(j); pos = j + w.length; } }
    const fit = (a, s) => {
      if (size(s) <= max) return [[a, s]];
      const cuts = [...starts].filter(j => j > a && j < a + s.length).map(j => j - a);
      if (!cuts.length) return [[a, s]];
      const k = cuts.reduce((b, j) => (Math.abs(size(s.slice(0, j)) - size(s.slice(j))) < Math.abs(size(s.slice(0, b)) - size(s.slice(b))) ? j : b));
      return [...fit(a, s.slice(0, k)), ...fit(a + k, s.slice(k))];
    };
    const clauses = [];
    for (const m of text.matchAll(/[^，。、：；！？,.:;!?]+[，。、：；！？,.:;!?]*/g)) clauses.push(...fit(m.index, m[0]));
    for (const [, piece] of clauses) {
      if (cur && size(cur + piece) > max) { parts.push([start, cur]); start += cur.length; cur = ""; }
      cur += piece;
    }
    if (cur) parts.push([start, cur]);
    const end = at + ws[ws.length - 1][2] + hold, next = narr[n + 1] ? narr[n + 1][1] : Infinity;
    parts.forEach(([i, s], p) => {
      const a = at + ct[i];
      const b = p + 1 < parts.length ? at + ct[parts[p + 1][0]] : Math.min(end, next);
      cues.push([+a.toFixed(3), +b.toFixed(3), s.replace(/[，。、：；,.:;]+$/, "").replace(/[，、；]/g, "  ")]);
    });
  });
  return cues;
}
// Burned-in subtitles, over every scene.
function subtitles(cues) {
  const box = el("div", "subs", null, stage);
  const span = el("span", null, null, box);
  return t => {
    const c = cues.find(([a, b]) => t >= a && t < b);
    const s = c ? c[2] : "";
    if (span.textContent !== s) span.textContent = s;
    box.style.visibility = s ? "visible" : "hidden";
  };
}

// Visible text outside the safe area at the current frame: [80, 60, 1840, 1020] across; upright, the part of the screen
// Douyin, Xiaohongshu and Bilibili's upright player all leave clear (tabs above, title and caption below, the buttons
// down the right). A container marked data-noaudit (a window that runs off the frame on purpose) is skipped.
const SAFE = COVER ? [40, 40, SW - 40, SH - 40] : V ? [60, 220, 1020, 1460] : [80, 60, 1840, 1020];
const KEEPOUT = V && !COVER ? [[950, 840, 1080, 1460]] : [];
window.__audit = () => {
  const out = [];
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const e = n.parentElement;
    if (e.closest("[data-noaudit]")) continue;
    let op = 1, ok = true;
    for (let a = e; a && a !== stage; a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === "none" || s.visibility === "hidden") { ok = false; break; }
      op *= parseFloat(s.opacity);
    }
    if (!ok || op < 0.6) continue;
    const r = document.createRange();
    r.selectNodeContents(n);
    for (const b of r.getClientRects()) {
      if (b.width < 1 || b.height < 1) continue;
      const kept = KEEPOUT.some(([x0, y0, x1, y1]) => b.right > x0 && b.left < x1 && b.bottom > y0 && b.top < y1);
      if (kept || b.left < SAFE[0] || b.top < SAFE[1] || b.right > SAFE[2] || b.bottom > SAFE[3]) { out.push({ text: n.textContent.trim().slice(0, 60), rect: [b.left, b.top, b.right, b.bottom].map(Math.round) }); break; }
    }
  }
  return out;
};

// Builds every scene, then exposes window.__render(t) and window.__ready (resolves to the timeline render.mjs and
// mix.py read). `timeline()` adds the film's own fields (music, voices, sound effects, ending). Scenes in `fadeIds`
// cross-fade in over 0.3 s. `subs()` (called after `load`) gives subtitle cues to burn in; they go in the timeline too.
function runFilm({ end, fadeIds = new Set(), load = async () => {}, timeline = () => ({}), subs = null }) {
  let sub = null;
  // a cover is the "cover" scene alone; the film is every other scene
  SCENES.splice(0, SCENES.length, ...SCENES.filter(s => (s.id === "cover") === !!COVER));
  async function init() {
    await load();
    // the page's own fonts before any layout: scenes measure text as they build
    await Promise.all([...document.fonts].map(f => f.load().catch(() => {})));
    for (const s of SCENES) {
      s.rootEl = el("div", "scene", null, stage);
      s.rootEl.style.display = "block";
      await s.build.call(s, s.rootEl);
      s.rootEl.style.display = "none";
    }
    const cues = subs && !COVER ? subs() : [];
    if (cues.length) sub = subtitles(cues);
    await Promise.all(pending.splice(0));
    await document.fonts.ready;
    window.__timeline = { fps: FPS, duration: end, width: SW, height: SH, lang: ZH ? "zh" : "en", fmt: V ? "v" : "h",
      scenes: SCENES.map(s => ({ id: s.id, start: +s.start.toFixed(3), end: +s.end.toFixed(3) })), cues, ...timeline() };
  }
  window.__render = async t => {
    for (const s of SCENES) {
      const on = t >= s.start && t < s.end;
      s.rootEl.style.display = on ? "block" : "none";
      if (on) await s.render.call(s, t);
      if (on && fadeIds.has(s.id)) s.rootEl.style.opacity = clamp((t - s.start) / 0.3);
    }
    if (sub) sub(t);
    await Promise.all(pending.splice(0));
  };
  window.__ready = init().then(() => window.__timeline);
}
