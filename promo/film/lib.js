// Film helpers (ported from the AI Tutor promo films, 2026-10/11). Plain script: everything here is global.
// A film defines scenes with scene(id, start, end, build, render) and calls runFilm(); window.__render(t) paints time
// t statelessly (render.mjs takes frames out of order, from several pages at once).
const FPS = 30;
const stage = document.getElementById("stage");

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
// Words rising out of a mask.
function words(parent, text, { size = 120, left = null, top = 0, center = false, color = null, cls = "display" } = {}) {
  const line = el("div", `abs line ${cls}`, null, parent);
  css(line, { fontSize: size + "px", top: top + "px" });
  if (center) css(line, { left: 0, right: 0, textAlign: "center" }); else css(line, { left: left + "px" });
  if (color) line.style.color = color;
  // *word, or *several words* for an accent that spans words
  const ws = [];
  let acc = false;
  text.split(" ").forEach((w, i, all) => {
    const o = el("span", "w", null, line);
    if (w.startsWith("*")) { acc = true; w = w.slice(1); }
    const isA = acc;
    if (w.endsWith("*")) { acc = false; w = w.slice(0, -1); }
    ws.push(el("span", isA ? "accent" : null, w, o));
    if (i < all.length - 1) line.appendChild(document.createTextNode(" "));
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
  css(el("div", "fill", null, root), { background: "radial-gradient(980px 600px at 50% 47%, rgba(255,255,255,.85), rgba(255,255,255,0) 72%)" });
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

// Visible text outside the safe area [80, 60, 1840, 1020] at the current frame. A container marked data-noaudit
// (a window that runs off the frame on purpose) is skipped.
const SAFE = [80, 60, 1840, 1020];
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
      if (b.left < SAFE[0] || b.top < SAFE[1] || b.right > SAFE[2] || b.bottom > SAFE[3]) { out.push({ text: n.textContent.trim().slice(0, 60), rect: [b.left, b.top, b.right, b.bottom].map(Math.round) }); break; }
    }
  }
  return out;
};

// Builds every scene, then exposes window.__render(t) and window.__ready (resolves to the timeline render.mjs and
// mix.py read). `timeline()` adds the film's own fields (music, voices, sound effects, ending). Scenes in `fadeIds`
// cross-fade in over 0.3 s.
function runFilm({ end, fadeIds = new Set(), load = async () => {}, timeline = () => ({}) }) {
  async function init() {
    await load();
    for (const s of SCENES) {
      s.rootEl = el("div", "scene", null, stage);
      s.rootEl.style.display = "block";
      await s.build.call(s, s.rootEl);
      s.rootEl.style.display = "none";
    }
    await Promise.all(pending.splice(0));
    await document.fonts.ready;
    window.__timeline = { fps: FPS, duration: end, scenes: SCENES.map(s => ({ id: s.id, start: +s.start.toFixed(3), end: +s.end.toFixed(3) })), ...timeline() };
  }
  window.__render = async t => {
    for (const s of SCENES) {
      const on = t >= s.start && t < s.end;
      s.rootEl.style.display = on ? "block" : "none";
      if (on) await s.render.call(s, t);
      if (on && fadeIds.has(s.id)) s.rootEl.style.opacity = clamp((t - s.start) / 0.3);
    }
    await Promise.all(pending.splice(0));
  };
  window.__ready = init().then(() => window.__timeline);
}
