/**
 * The videos in the demo: two lecture slides and the five thumbnails beside them, for the website's first screen,
 * the README's picture of it and the page the store screenshots are taken on. Everything on them is computed here
 * (attention weights from small vectors, a loss curve, a contour plot), so that the page looks like one somebody
 * would really be watching, and belongs to nobody.
 *
 * Usage: node scripts/readme_figures/lecture.mjs     writes site/img/*.svg
 */
import { mkdir, writeFile } from "node:fs/promises";

const out = new URL("../../site/img/", import.meta.url);
await mkdir(out, { recursive: true });
const SANS = "Inter,'Helvetica Neue','Segoe UI',Arial,sans-serif", MATH = "'STIX Two Math','Cambria Math','Latin Modern Math',Georgia,'Times New Roman',serif";
const n = (v, d = 1) => String(Math.round(v * 10 ** d) / 10 ** d);
const svg = (w, h, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" font-family="${SANS}">${body}</svg>\n`;
const text = (x, y, size, fill, s, more = "") => `<text x="${n(x)}" y="${n(y)}" font-size="${size}" fill="${fill}" ${more}>${s}</text>`;
/** Dark blue to amber to cream, for weights from 0 to 1. */
const heat = (v) => {
  const stops = [[20, 34, 58], [38, 78, 122], [214, 124, 46], [255, 226, 168]], t = Math.min(0.999, Math.max(0, v)) * 3, i = Math.floor(t), f = t - i;
  return `rgb(${stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f)).join(",")})`;
};
const softmax = (row, t = 1) => { const e = row.map((x) => Math.exp(x / t)), sum = e.reduce((a, b) => a + b); return e.map((x) => x / sum); };
/** Small numbers that are always the same. */
let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---- slide A: one head, one sentence. Scores are dot products of hand-set 3-d vectors: kind of word, what it refers to, place.
const words = ["The", "animal", "didn't", "cross", "the", "street", "because", "it", "was", "tired"];
const Q = [[0, .6, .1], [.2, 1.2, .1], [1.4, .2, .1], [1.3, 1.1, .2], [0, .6, .5], [.2, 1.1, .6], [1.1, .1, .5], [.1, 2.5, .2], [1.2, 1.2, .2], [1.0, 1.9, .2]];
const K = [[.2, .3, .6], [.1, 2.0, .7], [1.0, .1, .5], [1.3, .3, .5], [.2, .3, .3], [.1, 1.25, .3], [.7, 0, .3], [.1, 1.0, .1], [.9, .2, .1], [.8, 1.1, .1]];
const weights = Q.map((q) => softmax(K.map((k) => q.reduce((a, x, i) => a + x * k[i], 0)), .8));
const cell = 44, gx = 690, gy = 196;
let a = `<rect width="1280" height="720" fill="#0f1828"/>${text(64, 84, 22, "#8fa3bf", "Lecture 3 &#183; Attention")}${text(64, 134, 40, "#f4f6fa", "Scaled dot-product attention", 'font-weight="600"')}`;
a += `<g font-family="${MATH}" fill="#f4f6fa">${text(64, 312, 34, "#f4f6fa", 'Attention(<tspan font-style="italic">Q, K, V</tspan>) =')}${text(96, 404, 40, "#f4f6fa", "softmax")}`;
a += `<path d="M252 344q-16 46 0 100M462 344q16 46 0 100" fill="none" stroke="#f4f6fa" stroke-width="3"/>${text(318, 380, 38, "#ffb44d", 'Q K<tspan font-size="24" dy="-14">T</tspan>', 'font-style="italic"')}<path d="M272 398h170" stroke="#f4f6fa" stroke-width="2.5"/>`;
a += `<path d="M308 432l8 16 12-38h62" fill="none" stroke="#f4f6fa" stroke-width="2.5"/>${text(334, 446, 34, "#f4f6fa", 'd<tspan font-size="22" dy="8">k</tspan>', 'font-style="italic"')}${text(488, 408, 40, "#f4f6fa", "V", 'font-style="italic"')}</g>`;
a += `<g font-size="21" fill="#b9c6d8">${text(64, 540, 21, "#b9c6d8", "1. Dot every query with every key")}${text(64, 576, 21, "#b9c6d8", "2. Divide by the square root of d, or softmax saturates")}${text(64, 612, 21, "#b9c6d8", "3. Softmax each row, then average the values")}</g>`;
words.forEach((w, i) => {
  a += text(gx - 12, gy + i * cell + 28, 17, i === 7 ? "#ffb44d" : "#8fa3bf", w, `text-anchor="end"${i === 7 ? ' font-weight="600"' : ""}`);
  a += `<text font-size="17" fill="${i === 1 ? "#ffb44d" : "#8fa3bf"}" transform="translate(${gx + i * cell + 27} ${gy - 12}) rotate(-45)">${w}</text>`;
  weights[i].forEach((v, k) => { a += `<rect x="${gx + k * cell}" y="${gy + i * cell}" width="${cell - 2}" height="${cell - 2}" fill="${heat(Math.min(1, v * 2.1))}"/>`; });
});
a += `<rect x="${gx - 2}" y="${gy + 7 * cell - 2}" width="${words.length * cell + 2}" height="${cell + 2}" fill="none" stroke="#ffb44d" stroke-width="2.5"/>`;
await writeFile(new URL("lecture-a.svg", out), svg(1280, 720, a));

// ---- slide B: eight heads, each with a habit of its own.
const N = 12, habits = {
  "previous word": (i, k) => (k === i - 1 ? 4 : 0), "first word": (i, k) => (k === 0 ? 3.4 : 0), "itself": (i, k) => (k === i ? 3.6 : 0),
  "near by": (i, k) => 3 - Math.abs(i - k) * 1.1, "same word": (i, k) => ((i + k) % 5 === 0 ? 3 : 0), "verb": (i, k) => (k === 3 || k === 8 ? 2.6 : 0),
  "two back": (i, k) => (k === i - 2 ? 3.6 : 0), "everywhere": () => 0,
};
let b = `<rect width="1280" height="720" fill="#0f1828"/>${text(64, 84, 22, "#8fa3bf", "Transformers in one sitting &#183; Part 2")}${text(64, 134, 40, "#f4f6fa", "Multi-head attention", 'font-weight="600"')}${text(64, 172, 22, "#b9c6d8", "Eight heads read the same sentence. Each has its own habit.")}`;
Object.entries(habits).forEach(([name, score], h) => {
  const c = 16, x = 64 + (h % 4) * 296, y = 226 + Math.floor(h / 4) * 236;
  for (let i = 0; i < N; i++) softmax(Array.from({ length: N }, (_, k) => (k > i ? -9 : score(i, k) + random() * .7))).forEach((v, k) => { b += `<rect x="${x + k * c}" y="${y + i * c}" width="${c - 1}" height="${c - 1}" fill="${heat(Math.min(1, v * 1.25))}"/>`; });
  b += text(x, y - 10, 17, "#8fa3bf", `head ${h + 1} &#183; ${name}`);
});
await writeFile(new URL("lecture-b.svg", out), svg(1280, 720, b));

// ---- five thumbnails
const thumb = (name, back, body) => writeFile(new URL(`thumb-${name}.svg`, out), svg(320, 180, `<rect width="320" height="180" fill="${back}"/>${body}`));
const line = (f, from, to, px, py, stroke, w = 3) => { let d = ""; for (let i = 0; i <= 60; i++) { const x = from + ((to - from) * i) / 60; d += `${i ? "L" : "M"}${n(px(x))} ${n(py(f(x)))}`; } return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}"/>`; };
let c1 = "";
for (let r = 7; r >= 1; r--) c1 += `<ellipse cx="206" cy="96" rx="${r * 22}" ry="${r * 12}" fill="${heat(.62 - r * .085)}" stroke="#ffffff22" transform="rotate(-18 206 96)"/>`;
let px = 40, py = 30, path = `M${px} ${py}`; for (let i = 0; i < 9; i++) { px += (206 - px) * .34 + (i % 2 ? 9 : -9) / (i + 1); py += (96 - py) * .34; path += `L${n(px)} ${n(py)}`; }
await thumb("descent", "#14223a", `${c1}<path d="${path}" fill="none" stroke="#fff" stroke-width="3"/><circle cx="40" cy="30" r="5" fill="#fff"/>`);
const val = (x) => .9 * Math.exp(-x * 3.2) + .12 + Math.max(0, x - .45) ** 2 * 1.5, train = (x) => .9 * Math.exp(-x * 3.4) + .05;
const X = (x) => 34 + x * 256, Y = (y) => 150 - y * 118;
await thumb("overfit", "#fbfaf7", `<path d="M34 22v128h262" fill="none" stroke="#9aa4b1" stroke-width="2"/>${line(train, 0, 1, X, Y, "#2f6fb2", 4)}${line(val, 0, 1, X, Y, "#e0761a", 4)}<path d="M${n(X(.5))} 26v124" stroke="#9aa4b1" stroke-width="2" stroke-dasharray="5 5"/>${text(206, 64, 17, "#e0761a", "validation", 'font-weight="600"')}${text(232, 138, 17, "#2f6fb2", "train", 'font-weight="600"')}`);
let c3 = ""; for (let i = 0; i < 12; i++) for (let k = 0; k < 24; k++) c3 += `<rect x="${16 + k * 12}" y="${18 + i * 12}" width="11.4" height="11.4" fill="${heat((Math.sin(i / 10000 ** ((k - (k % 2)) / 24) + (k % 2 ? Math.PI / 2 : 0)) + 1) / 2)}"/>`;
await thumb("position", "#0f1828", c3);
await thumb("softmax", "#1b2430", [.5, 1, 2].map((t, i) => line((x) => 1 / (1 + Math.exp(-x / t)), -5, 5, (x) => 30 + (x + 5) * 26, (y) => 148 - y * 112, ["#ffb44d", "#6fb1ea", "#8f9fb5"][i], 4)).join("") + text(36, 42, 20, "#f4f6fa", "T = 0.5, 1, 2", 'font-weight="600"'));
let c5 = ""; for (let i = 0; i < 9; i++) for (let k = 0; k < 9; k++) { const d = Math.hypot(i - 4, k - 3.4); c5 += `<rect x="${24 + k * 15}" y="${22 + i * 15}" width="14" height="14" fill="${d < 3.6 && d > 2 ? "#f4f6fa" : "#33445e"}"/>`; }
await thumb("kernel", "#17243a", `${c5}<rect x="${24 + 45}" y="${22 + 30}" width="44" height="44" fill="none" stroke="#ffb44d" stroke-width="4"/><path d="M176 88h34m-9-8 9 8-9 8" fill="none" stroke="#f4f6fa" stroke-width="4"/>${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => `<rect x="${226 + (i % 3) * 22}" y="${56 + Math.floor(i / 3) * 22}" width="20" height="20" fill="${heat([.2, .7, .3, .8, 1, .6, .3, .9, .2][i])}"/>`).join("")}`);
console.log("site/img written");
