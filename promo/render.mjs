// Renders the promo film (film/index.html next to this file) frame by frame in local Chrome, mixes its soundtrack
// (mix.py) and encodes the mp4. The page paints any moment on request (window.__render(t)), so frames can be taken out
// of order by several pages at once.
//   node promo/render.mjs --out <frames dir> [--mp4 <file>]      everything: frames, mix, mp4
//   node promo/render.mjs --out <dir> --every 15                  one frame in 15 (a contact sheet), no mp4
//   node promo/render.mjs --out <dir> --at 12.5,40                single frames at these seconds
//   node promo/render.mjs --out <dir> --mix-only --mp4 <file>     re-mix and re-mux over frames already rendered
//   node promo/render.mjs --out <dir> --mp4 <file> --audio <film.mp4>  new pictures over a finished film's sound (same timeline)
//   --cut zh                                                      the Chinese cut (upright 1080×1920, for Douyin, Xiaohongshu, Bilibili)
//   node promo/render.mjs --cut zh --cover 1080x1440 --png <file>  a cover at that size (the film's cover page) as PNG
// Needs Chrome (CHROME=… to point elsewhere) and playwright-core (PLAYWRIGHT=… or `npm i -g playwright-core`), Python 3
// with numpy and scipy, and ffmpeg. The music file is not in the repository: see promo/README.md.
import { createRequire } from "module";
import { spawnSync } from "child_process";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : def;
};
const flag = name => process.argv.includes(`--${name}`);

function playwright() {
  const tries = [process.env.PLAYWRIGHT, "playwright-core"].filter(Boolean);
  // an npx cache keeps a copy whose folder name changes: take the newest
  const npx = path.join(process.env.LOCALAPPDATA || "", "npm-cache", "_npx");
  if (fs.existsSync(npx)) tries.push(...fs.readdirSync(npx).map(d => path.join(npx, d, "node_modules", "playwright-core")).filter(d => fs.existsSync(d))
    .sort((a, c) => fs.statSync(c).mtimeMs - fs.statSync(a).mtimeMs));
  for (const t of tries) { try { return require(t); } catch {} }
  throw new Error("playwright-core not found: npm i -g playwright-core, or set PLAYWRIGHT=<its folder>");
}
const CHROME = process.env.CHROME || [
  path.join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find(p => fs.existsSync(p));

// A static server for the repository (the page fetches its JSON and images, and may read the product's own files).
const ROOT = path.resolve(HERE, "..");
const TYPES = { ".ico": "image/x-icon", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  const p = path.join(ROOT, decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": TYPES[path.extname(p)] || "application/octet-stream" });
  fs.createReadStream(p).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const query = new URLSearchParams();
if (arg("cut")) query.set("cut", arg("cut"));
if (arg("cover")) query.set("cover", arg("cover"));
const URL_ = `http://127.0.0.1:${server.address().port}/promo/film/index.html${query.size ? "?" + query : ""}`;

const out = path.resolve(arg("out", path.join(HERE, "build")));
fs.mkdirSync(out, { recursive: true });
const { chromium } = playwright();
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ["--force-color-profile=srgb", "--font-render-hinting=none"] });
async function openPage() {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  page.on("pageerror", e => console.log("pageerror:", e.message));
  page.on("console", m => { if (m.type() === "error") console.log("console:", m.text()); });
  await page.goto(URL_);
  const tl = await page.evaluate(() => window.__ready);
  tl.width ??= 1920;
  tl.height ??= 1080;
  await page.setViewportSize({ width: tl.width, height: tl.height });
  return { page, tl };
}

const first = await openPage();
const tl = first.tl;
if (arg("cover")) {
  // a still: the page lays out the cover for its size on the first paint
  await first.page.evaluate(() => window.__render(0));
  const png = path.resolve(arg("png", path.join(out, `cover-${arg("cover")}.png`)));
  await first.page.screenshot({ path: png, type: "png", clip: { x: 0, y: 0, width: tl.width, height: tl.height } });
  if (flag("audit")) { const a = await first.page.evaluate(() => window.__audit()); if (a.length) console.log("outside the safe area", JSON.stringify(a)); }
  console.log("wrote", png);
  await browser.close();
  server.close();
  process.exit(0);
}
const timeline = path.join(out, "timeline.json");
fs.writeFileSync(timeline, JSON.stringify(tl, null, 1));
const total = Math.ceil(tl.duration * tl.fps);
let frames = [];
if (arg("at")) frames = arg("at").split(",").map(s => Math.round(Number(s) * tl.fps));
else if (!flag("mix-only")) {
  const every = Number(arg("every", 1)), from = Number(arg("from", 0)), to = Math.min(Number(arg("to", total)), total);
  for (let f = from; f < to; f += every) frames.push(f);
}
console.log(`${tl.width}×${tl.height}, ${tl.duration.toFixed(2)} s, ${total} frames; rendering ${frames.length}`);

const pages = [first.page];
for (let i = 1; i < Math.min(Number(arg("workers", 4)), frames.length); i++) pages.push((await openPage()).page);
let next = 0, done = 0;
const t0 = Date.now();
const audits = [];
await Promise.all(pages.map(async page => {
  while (next < frames.length) {
    const f = frames[next++];
    await page.evaluate(t => window.__render(t), f / tl.fps);
    if (flag("audit")) { const a = await page.evaluate(() => window.__audit()); if (a.length) audits.push({ t: +(f / tl.fps).toFixed(2), a }); }
    await page.screenshot({ path: path.join(out, `${String(f).padStart(5, "0")}.jpg`), type: "jpeg", quality: 95, clip: { x: 0, y: 0, width: tl.width, height: tl.height } });
    if (++done % 300 === 0) console.log(`${done}/${frames.length}  ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
}));
await browser.close();
server.close();
if (frames.length) console.log(`frames done in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
if (audits.length) for (const x of audits.sort((a, b) => a.t - b.t)) console.log("outside the safe area at", x.t, JSON.stringify(x.a));

const mp4 = arg("mp4");
if (mp4 && (frames.length === total || flag("mix-only"))) {
  const kept = arg("audio");
  const mix = kept ? path.resolve(kept) : path.join(out, "mix.wav");
  if (!kept) {
    const py = spawnSync(process.env.PYTHON || "python", [path.join(HERE, "mix.py"), "--timeline", timeline, "--out", mix], { stdio: "inherit" });
    if (py.status !== 0) process.exit(1);
  }
  // tv range, High@4.0: a plain -pix_fmt yuv420p comes out full-range yuvj420p at level 5.0, which some players refuse
  const ff = spawnSync("ffmpeg", ["-y", "-v", "error", "-framerate", String(tl.fps), "-i", path.join(out, "%05d.jpg"), "-i", mix, "-map", "0:v", "-map", "1:a",
    "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p", "-color_range", "tv", "-c:v", "libx264", "-preset", "slow", "-crf", arg("crf", "18"),
    "-profile:v", "high", "-level:v", "4.0", "-refs", "4", "-maxrate", "12M", "-bufsize", "18M", "-movflags", "+faststart",
    ...(kept ? ["-c:a", "copy"] : ["-c:a", "aac", "-b:a", "192k"]), ...(tl.comment ? ["-metadata", `comment=${tl.comment}`] : []), "-shortest", path.resolve(mp4)], { stdio: "inherit" });
  if (ff.status !== 0) process.exit(1);
  console.log("wrote", mp4, (fs.statSync(mp4).size / 1048576).toFixed(1), "MB");
}
