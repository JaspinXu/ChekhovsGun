/**
 * URL canonicalisation and site identity — port of `chekhovsgun/sites.py` plus
 * the video-URL patterns the adapters own.
 *
 * Two jobs, both of which have to happen before a page can be stored or matched.
 *
 * **Canonicalisation.** The same Zhihu answer reached from the feed, from search
 * and from a share sheet carries three different query strings. Without
 * stripping them the library accumulates three copies of one answer, and the
 * "you already saved this" card fires on the very page the user is looking at —
 * the most annoying failure this product has.
 *
 * **Identification.** This has to agree with the Python implementation
 * character for character. An item id is `source:source_id`, so if the two
 * engines derive different ids for one page, the same save shows up twice the
 * moment somebody runs the optional backend. `test/sites.test.js` checks the
 * agreement against fixtures captured from Python.
 */

import { MEDIA_POST, MEDIA_VIDEO } from "./ids.js";
import { strip } from "./text.js";

/**
 * Query parameters that never change which page you land on. Anything matching
 * one of the prefixes below is dropped too, which covers the `utm_*` family and
 * Bilibili's ever-growing `spm_*` / `share_*` telemetry.
 */
const JUNK_PARAMS = new Set([
  "from", "from_source", "from_spmid", "seid", "vd_source", "unique_k",
  "referrer", "refer", "ref", "ref_src", "ref_url", "hmsr", "hmpl", "hmcu",
  "hmkw", "hmci", "bbid", "ts", "timestamp", "_trigger", "sharer_shareid",
  "sharer_sharetime", "scene", "click_id", "gclid", "fbclid", "msclkid",
  "igshid", "si", "feature", "app", "utm", "channel", "track_id",
  // `shareRedId` is spelled with capitals in the Python set while the lookup
  // lowercases the key, so it never actually matches there. It is reproduced
  // verbatim rather than corrected: these functions derive item ids, and an id
  // that disagrees with the backend's shows the same save twice. Fix it in both
  // places at once or not at all.
  "xhsshare", "appuid", "apptime", "shareRedId", "utm_content",
  // TikTok's web player and Douyin's search add these to every link.
  "is_from_webapp", "sender_device", "is_copy_url", "enter_from", "previous_page",
]);
const JUNK_PREFIXES = ["utm_", "spm_", "share_", "from_", "hm_", "wx", "_hsenc", "_hsmi"];

const WECHAT_KEYS = ["__biz", "mid", "idx", "sn"];

function isJunk(key) {
  const lowered = key.toLowerCase();
  if (JUNK_PARAMS.has(lowered)) return true;
  return JUNK_PREFIXES.some((prefix) => lowered.startsWith(prefix));
}

/** Python's `unquote_plus` for a parameter name; a broken escape stays as written. */
function decodeKey(key) {
  try {
    return decodeURIComponent(key.replace(/\+/g, " "));
  } catch {
    return key;
  }
}

/**
 * The address as visited, minus the tracking parameters listed above. Unlike
 * canonicalUrl nothing else changes: scheme, host, port, path, the spelling
 * and order of the parameters kept, and the fragment. Bilibili's vd_source is
 * tied to the signed-in account; it has no business in an export or a shared
 * link. Mirrors `without_tracking` in `chekhovsgun/sites.py`.
 */
export function withoutTracking(url) {
  url = String(url || "");
  const hashAt = url.indexOf("#");
  const base = hashAt < 0 ? url : url.slice(0, hashAt);
  const fragment = hashAt < 0 ? "" : url.slice(hashAt);
  const questionAt = base.indexOf("?");
  if (questionAt < 0) return url;
  const kept = base
    .slice(questionAt + 1)
    .split("&")
    .filter((pair) => pair && !isJunk(decodeKey(pair.split("=")[0])));
  return base.slice(0, questionAt) + (kept.length ? `?${kept.join("&")}` : "") + fragment;
}

/**
 * Strip tracking noise so the same page always produces the same string.
 *
 * Keeps the fragment out entirely: a `#comment-42` anchor is a position on a
 * page, not a different page, and the text-fragment deep links we generate
 * would otherwise round-trip back in as new items.
 */
/**
 * The route of a hash-routed app (`#/note/42`, `#!/inbox`), or "".
 *
 * In such an app the fragment *is* the page, unlike an ordinary `#comment-42`
 * anchor. Our own `:~:text=` directive is never part of it.
 */
export function appRoute(url) {
  const at = String(url || "").indexOf("#");
  if (at < 0) return "";
  const fragment = url.slice(at + 1).split(":~:")[0];
  const bare = fragment.replace(/^!+/, "");
  return bare.startsWith("/") && bare.replace(/^\/+/, "") ? fragment : "";
}

export function canonicalUrl(url) {
  url = strip(String(url || ""));
  if (!url) return "";
  if (!url.includes("://")) url = `https://${url}`;
  let parts;
  try {
    parts = new URL(url);
  } catch {
    return url;
  }
  let host = (parts.hostname || "").toLowerCase();
  if (host.startsWith("www.")) host = host.slice(4);

  // A non-default port is part of the identity; the default one is noise.
  let netloc = host;
  const port = parts.port ? Number(parts.port) : null;
  if (port && port !== 80 && port !== 443) netloc = `${host}:${port}`;

  let kept = [];
  for (const [key, value] of parts.searchParams) {
    if (!isJunk(key)) kept.push([key, value]);
  }
  // A WeChat article is its __biz/mid/idx/sn; every other parameter is
  // per-session noise that gave one article a new identity per link.
  if (host === "mp.weixin.qq.com" && parts.pathname === "/s" && parts.searchParams.has("__biz")) {
    kept = WECHAT_KEYS.filter((k) => parts.searchParams.has(k)).map((k) => [k, parts.searchParams.get(k)]);
  }
  const query = kept.map(([k, v]) => `${encodeParam(k)}=${encodeParam(v)}`).join("&");
  const path = parts.pathname.replace(/\/+$/, "") || "/";
  // `parts.hash` is the fragment as the URL parser escaped it, which is what
  // Python's quote(…, safe=_FRAGMENT_SAFE) reproduces.
  const route = appRoute(parts.hash);
  return `https://${netloc}${path}${query ? `?${query}` : ""}${route ? `#${route}` : ""}`;
}

/** `urlencode` in Python quotes with `quote_plus` semantics. */
function encodeParam(value) {
  return encodeURIComponent(value).replace(/%20/g, "+").replace(/[!'()*]/g, (c) =>
    `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/** sha1(canonical)[:16] — must match `url_digest` in Python. */
export async function urlDigest(url) {
  const bytes = new TextEncoder().encode(canonicalUrl(url));
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 16);
}

// ------------------------------------------------------------------- videos

const VIDEO_ID = "[A-Za-z0-9_-]{11}";
const VIDEO_PATTERNS = [
  ["youtube", new RegExp(`(?:youtube\\.com|youtube-nocookie\\.com)/watch\\?(?:[^#]*&)?v=(${VIDEO_ID})`)],
  ["youtube", new RegExp(`youtu\\.be/(${VIDEO_ID})`)],
  ["youtube", new RegExp(`youtube\\.com/(?:shorts|embed|v|live)/(${VIDEO_ID})`)],
  // Visitors outside mainland China get a locale segment first: /zh-Hans/video/BV….
  ["bilibili", /bilibili\.com\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?video\/(BV[0-9A-Za-z]{10})/],
  // 稍后再看 / 播放全部 players: the page is the BV in the query, not a feed.
  ["bilibili", /bilibili\.com\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?(?:list|medialist)\/[^?#]*\?(?:[^#]*&)?bvid=(BV[0-9A-Za-z]{10})/],
  ["bilibili", /bilibili\.com\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?video\/(av\d+)/i],
  ["bilibili", /bilibili\.com\/(?:[a-z]{2}(?:-[A-Za-z]{2,4})?\/)?bangumi\/play\/(ep\d+|ss\d+)/i],
];

/**
 * `[source, sourceId]` for a URL one of the adapters owns, else `["", ""]`.
 * Deliberately narrow: this answers "can we sync this platform?", not "what
 * page is this?".
 */
export function detectSource(url) {
  for (const [name, pattern] of VIDEO_PATTERNS) {
    const match = pattern.exec(url || "");
    if (match) return [name, match[1]];
  }
  return ["", ""];
}

// -------------------------------------------------------------------- sites

function reId(pattern) {
  const compiled = new RegExp(pattern);
  return (path) => {
    const match = compiled.exec(path);
    if (!match) return "";
    return match.slice(1).filter(Boolean).join("-");
  };
}

const questionPath = reId("/questions/(\\d+)");

/**
 * Every Stack Exchange site numbers its questions from 1, so anywhere but
 * Stack Overflow itself the site is part of the id: question 4567 on Super
 * User must not replace question 4567 on Math. Mirrors `_question_id` in `sites.py`.
 */
function questionId(path, host) {
  const id = questionPath(path);
  return id && host !== "stackoverflow.com" ? `${host}-${id}` : id;
}

// First path segments GitHub keeps for itself; anything else is an owner.
const GITHUB_RESERVED =
  "about|account|apps|codespaces|collections|contact|customer-stories|dashboard|" +
  "enterprise|enterprises|events|explore|features|github-copilot|issues|login|logout|" +
  "marketplace|new|notifications|orgs|organizations|pricing|pulls|readme|resources|" +
  "search|security|sessions|settings|signup|site|solutions|sponsors|stars|team|" +
  "topics|trending|users";
const githubPath = reId(
  `^/(?!(?:${GITHUB_RESERVED})/)` +
  "(?:([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/(?:issues|pull|discussions)/\\d+)(?:/|$)" +
  "|([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+)$)"
);

/**
 * `owner/repo`, or `owner/repo/issues/12` for a thread; GitHub ignores case.
 * A starred repository is its own page; anything deeper but a thread (a file,
 * a branch) keeps the hashed address. Mirrors `_github_id` in `sites.py`.
 */
function githubId(path) {
  return githubPath(path).toLowerCase();
}

/**
 * Post-shaped sites worth naming. Anything absent still works — it just lands
 * under `web` with a hashed id and a generic label.
 */
const SITES = [
  { name: "zhihu", label: "知乎", hosts: ["zhihu.com", "zhuanlan.zhihu.com"],
    id: reId("/(?:question/(\\d+)/answer/(\\d+)|p/(\\d+)|pin/(\\d+)|answer/(\\d+))") },
  { name: "xiaohongshu", label: "小红书", hosts: ["xiaohongshu.com", "rednote.com", "xhslink.com"],
    // A note opened from a profile's 收藏 tab is /user/profile/<user>/<note>.
    id: reId("/(?:explore|discovery/item|item)/([0-9a-f]+)|/user/profile/[0-9a-f]+/([0-9a-f]+)") },
  { name: "weibo", label: "微博", hosts: ["weibo.com", "m.weibo.cn"],
    id: reId("/(?:detail|status)/(\\w+)|/\\d+/(\\w+)$") },
  { name: "wechat", label: "微信公众号", hosts: ["mp.weixin.qq.com"], id: null },
  { name: "juejin", label: "掘金", hosts: ["juejin.cn"], id: reId("/post/(\\d+)") },
  { name: "csdn", label: "CSDN", hosts: ["blog.csdn.net", "csdn.net"],
    id: reId("/article/details/(\\d+)") },
  { name: "jianshu", label: "简书", hosts: ["jianshu.com"], id: reId("/p/(\\w+)") },
  { name: "douban", label: "豆瓣", hosts: ["douban.com"],
    id: reId("/(?:note|topic|status)/(\\d+)") },
  { name: "segmentfault", label: "SegmentFault", hosts: ["segmentfault.com"], id: null },
  { name: "reddit", label: "Reddit", hosts: ["reddit.com", "old.reddit.com"],
    id: reId("/comments/(\\w+)") },
  { name: "x", label: "X / Twitter", hosts: ["twitter.com", "x.com"],
    id: reId("/status/(\\d+)") },
  { name: "medium", label: "Medium", hosts: ["medium.com"], id: reId("-([0-9a-f]{8,})$") },
  { name: "stackoverflow", label: "Stack Overflow",
    hosts: ["stackoverflow.com", "stackexchange.com", "superuser.com", "serverfault.com"], id: questionId },
  { name: "github", label: "GitHub", hosts: ["github.com"], id: githubId },
  { name: "substack", label: "Substack", hosts: ["substack.com"], id: null },
  // Short-video sites without an adapter: the id is the aweme / item id in the
  // path (checked 2026-12); share short links (v.douyin.com, vm.tiktok.com)
  // cannot be resolved offline and fall back to a hash. Douyin plays a video
  // over a feed at /jingxuan?modal_id=<id>.
  { name: "douyin", label: "抖音", hosts: ["douyin.com", "iesdouyin.com"], mediaKind: MEDIA_VIDEO,
    id: reId("/(?:share/)?(?:video|note|article)/(\\d+)"), queryKey: "modal_id" },
  { name: "tiktok", label: "TikTok", hosts: ["tiktok.com"], mediaKind: MEDIA_VIDEO,
    id: reId("/@[^/]+/(?:video|photo)/(\\d+)") },
];

export const GENERIC_SOURCE = "web";
export const GENERIC_LABEL = "网页 / Web";

const BY_HOST = new Map();
const BY_NAME = new Map();
for (const site of SITES) {
  BY_NAME.set(site.name, site);
  for (const host of site.hosts) BY_HOST.set(host, site);
}

/**
 * Python's `dict(parse_qsl(query)).get(key, "")`: the last non-empty value
 * the key was given, decoded; pairs with an empty value do not count.
 */
function queryValue(search, key) {
  const values = new URLSearchParams(search).getAll(key).filter((value) => value !== "");
  return values.length ? values[values.length - 1] : "";
}

/** Exact host, then parent domains, so `m.zhihu.com` finds `zhihu.com`. */
function matchHost(host) {
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i += 1) {
    const site = BY_HOST.get(labels.slice(i).join("."));
    if (site) return site;
  }
  return null;
}

// Video sites named by their adapters rather than the table above.
const VIDEO_HOSTS = new Map([
  ["youtube.com", "youtube"], ["youtu.be", "youtube"], ["youtube-nocookie.com", "youtube"],
  ["bilibili.com", "bilibili"], ["b23.tv", "bilibili"],
]);

/**
 * The platform a save or a page belongs to, for keeping a card to the page's
 * own platform. Its source, unless that is the generic `web`: a page saved
 * before its site had a name (GitHub, Douyin and TikTok until 0.4) is still
 * filed there, and its address says which platform it really came from.
 * Mirrors `platform_of` in `sites.py`.
 */
export function platformOf(source, url) {
  if (source && source !== GENERIC_SOURCE) return source;
  let host = "";
  try {
    host = (new URL(url || "").hostname || "").toLowerCase();
  } catch {
    return source || "";
  }
  const labels = host.split(".");
  for (let i = 0; i < labels.length - 1; i += 1) {
    const video = VIDEO_HOSTS.get(labels.slice(i).join("."));
    if (video) return video;
  }
  const site = matchHost(host);
  return site ? site.name : source || "";
}

/**
 * `{source, sourceId, mediaKind}` for *any* URL.
 *
 * Adapter-owned video sites keep the ids their adapters parse; everything else
 * falls through to the site table, which names the site when it knows it and
 * hashes the canonical URL when it does not. The consequence that matters:
 * `relate` can answer about a page from a site this project has never seen,
 * matching on its text alone.
 */
export async function identifyUrl(url) {
  const [videoSource, videoId] = detectSource(url);
  if (videoSource) {
    return { source: videoSource, sourceId: videoId, mediaKind: MEDIA_VIDEO };
  }

  const canonical = canonicalUrl(url);
  if (!canonical) return { source: "", sourceId: "", mediaKind: MEDIA_POST };

  let host = "";
  try {
    host = new URL(canonical).hostname || "";
  } catch {
    host = "";
  }
  const site = matchHost(host);
  if (!site) {
    return {
      source: GENERIC_SOURCE,
      sourceId: await urlDigest(canonical),
      mediaKind: MEDIA_POST,
    };
  }
  let parsed = null;
  try {
    parsed = new URL(canonical);
  } catch {
    parsed = null;
  }
  let sourceId = site.id && parsed ? site.id(parsed.pathname, host) : "";
  if (!sourceId && site.queryKey && parsed) {
    const named = queryValue(parsed.search, site.queryKey);
    sourceId = /^\d+$/.test(named) ? named : "";
  }
  return {
    source: site.name,
    sourceId: sourceId || (await urlDigest(canonical)),
    mediaKind: site.mediaKind || MEDIA_POST,
  };
}

export function labelFor(source) {
  const site = BY_NAME.get(source);
  if (site) return site.label;
  if (source === "youtube") return "YouTube";
  if (source === "bilibili") return "哔哩哔哩";
  return GENERIC_LABEL;
}
