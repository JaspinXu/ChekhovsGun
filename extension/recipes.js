/* Per-site knowledge, in one table.
 *
 * Adding a site starts with an entry here. For the save button, the card and the
 * folder scan, its domains also go in manifest.json's content_scripts.matches
 * (without them only the toolbar button reaches it), and its switch in LABELS in
 * options.js. A site that needs its own URL identity changes core/sites.js and
 * chekhovsgun/sites.py together; otherwise the URL is canonicalised generically.
 *
 * Every field is optional. A recipe with no `title`/`body` probes still works,
 * because `readGeneric` below finds the article on its own; the probes exist to
 * beat the heuristic on sites where it is known to lose. That matters because a
 * wrong selector is worse than no selector — it silently captures a sidebar —
 * so this table only asserts selectors worth asserting, and lets the generic
 * reader handle the rest.
 *
 * Field reference:
 *   name        source id, must match chekhovsgun/sites.py
 *   label       what the user sees
 *   kind        "video" | "post"
 *   hosts       hostname suffixes this recipe claims
 *   isDetail    (url) => is this one item's own page? Feeds are never captured.
 *   url         () => the item's own address when the page's is not (a video
 *               playing over a feed); "" to use location.href
 *   drawn       () => false while the item is not on the page yet: nothing is
 *               read (no title, so the content script waits and reads again)
 *   searched    () => what was typed into the site's own search while its
 *               results are on screen, "" anywhere else
 *   title/author/body/tags/thumbnail   () => string, override the generic read
 *   saveButtons selectors for the site's own bookmark control; clicking one
 *               is what "只需要收藏" hangs on
 *   isSave      (button) => false for a control the saveButtons selector
 *               matches but that saves nothing (another item in the same menu)
 *   saveLabel   the words of a menu item that reads otherwise once the item is
 *               saved (收藏 → 取消收藏): a click on these words is a save, and
 *               neither isSave nor saved is needed
 *   saved       (button) => true | false | null, the site's own word on
 *               whether the item that button belongs to is saved; without it
 *               the button's ARIA state, icon or class is read
 *   saveWaitMs  how long a click may take to become a save: a folder picker
 *               only saves on 确定 (default 3 s)
 *   savedItem   (button, opener) => { url, title?, author, body, tags? } when
 *               the button saves one item among several on the page (an answer
 *               on a question page, a post in a timeline); such a save counts
 *               even off a detail page
 *   savesPage   (button, opener) => false when the save is for another item:
 *               `opener` is the last click outside `popupLayer`, the control
 *               that opened the picker `button` sits in
 *   favorites   { isPage, scope, item, link, title, row, folder, next, settleMs }
 *               for the folder scan, plus { start, named, via, how } for the
 *               first-run import: `start` opens your own favourites (or the
 *               page nearest them), `named` says what they are called,
 *               `via` returns the address one step closer from where you
 *               landed ("" when there is none), `how` the step left to you; `scope` returns the element holding the
 *               list when the page keeps other lists around it, `title` is a
 *               selector or (row, link) => string, `row` (row, link) => more
 *               fields to keep ({ author, text }), `next` the enabled
 *               next-page control of a paginated list (nothing on an infinite
 *               feed or the last page), `settleMs` how long a slow feed gets
 *               to load its next batch
 */
(() => {
  "use strict";

  // `root` may be null (an item not on the page yet): that reads as "".
  const text = (selector, root = document) => {
    const node = root?.querySelector(selector);
    return node ? (node.textContent || "").trim() : "";
  };
  const attr = (selector, name, root = document) =>
    root?.querySelector(selector)?.getAttribute(name)?.trim() || "";
  // Every match's text once, in page order: a tag list. `hash` drops a leading #.
  const texts = (selector, { limit = 20, hash = false } = {}) => [...new Set(
    Array.from(document.querySelectorAll(selector), (node) => {
      const value = (node.textContent || "").trim();
      return hash ? value.replace(/^#/, "") : value;
    }).filter(Boolean)
  )].slice(0, limit);
  // The site's own search, from the address of its results (checked 2026-12).
  // `filters` are the site's operators, which say where to look, not for what.
  const typedInto = (path, name, filters = null) => () => {
    if (!path.test(location.pathname)) return "";
    const query = new URLSearchParams(location.search).get(name) || "";
    return filters ? query.replace(filters, " ") : query;
  };
  // A save button that turns .active once saved; null while it is not on the page.
  const activeState = (selector) => {
    const button = document.querySelector(selector);
    return button ? button.classList.contains("active") : null;
  };
  // A save that opens a folder picker: long enough for a person to choose and confirm.
  const PICKER_WAIT_MS = 120000;
  const meta = (name) =>
    attr(`meta[property="${name}"]`, "content") || attr(`meta[name="${name}"]`, "content");
  // Cut on a code-point boundary: a UTF-16 cut can leave half an emoji at the
  // end, which the backend stores differently and a text link chokes on.
  const cut = (value, limit) => {
    const s = String(value ?? "");
    if (s.length <= limit) return s;
    const piece = s.slice(0, limit);
    return /[\uD800-\uDBFF]$/.test(piece) ? piece.slice(0, -1) : piece;
  };
  const oneLine = (value) => String(value || "").replace(/\s+/g, " ").trim();
  const firstText = (...selectors) => firstTextIn(document, ...selectors);
  function firstTextIn(root, ...selectors) {
    for (const selector of selectors) {
      const value = text(selector, root);
      if (value) return value;
    }
    return "";
  }

  // ------------------------------------------------------ generic extraction
  const SKIP = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "SVG", "CANVAS", "IFRAME", "NAV", "HEADER",
    "FOOTER", "ASIDE", "FORM", "BUTTON", "SELECT", "TEXTAREA", "FIGURE",
    "VIDEO", "AUDIO", "TEMPLATE",
  ]);
  const GOOD = /article|content|post|entry|body|answer|richtext|rich_media|note-?text|markdown|question|story|main/i;
  const BAD = /comment|sidebar|footer|header|nav|menu|banner|promo|advert|\bads?\b|related|recommend|share|social|subscribe|popup|modal|toolbar|breadcrumb|pagination/i;

  // A CJK character carries about as much meaning as 2.5 latin ones; scoring
  // them equally makes every threshold reject Chinese articles. Mirrors
  // weighted_len() in chekhovsgun/extract.py.
  const CJK = /[぀-ヿ㐀-䶿一-鿿가-힯]/g;
  const weigh = (value) => {
    const cjk = (value.match(CJK) || []).length;
    return Math.round(value.length - cjk + cjk * 2.5);
  };

  /** The element holding the most text that is NOT inside links is the article.
   *  Navigation, sidebars and related-post rails are almost entirely anchors. */
  function readGeneric(root = document.body) {
    if (!root) return "";
    // One walk over the text, crediting each run to every ancestor up to the
    // nearest skipped element. Measuring each candidate separately re-walked
    // the same text once per enclosing <div>: quadratic on a long thread.
    const totals = new Map();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const value = n.nodeValue.trim();
      if (!value) continue;
      const length = weigh(value);
      const linked = n.parentElement && n.parentElement.closest("a") ? length : 0;
      for (let el = n.parentElement; el; el = el.parentElement) {
        const sum = totals.get(el);
        if (sum) {
          sum.total += length;
          sum.links += linked;
        } else {
          totals.set(el, { total: length, links: linked });
        }
        if (el === root || SKIP.has(el.tagName)) break;
      }
    }

    let best = null;
    let bestScore = 0;
    const candidates = root.querySelectorAll(
      "article, main, section, div, td, [class*=content], [class*=article], [id*=content]"
    );
    for (const node of candidates) {
      if (SKIP.has(node.tagName)) continue;
      const { total, links } = totals.get(node) || { total: 0, links: 0 };
      if (total < 80) continue;
      let score = total - 2 * links;
      if (node.tagName === "ARTICLE" || node.tagName === "MAIN") score *= 1.6;
      const blob = `${node.className || ""} ${node.id || ""}`;
      if (GOOD.test(blob)) score *= 1.4;
      if (BAD.test(blob)) score *= 0.25;
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }
    if (!best) return "";
    return blockText(best);
  }

  /** Not on the page at all, so what stands on either side of one touches. */
  const UNSEEN = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/;
  /** A formula: a drawing on some sites, on others the same thing written down two or three times. */
  const FORMULA = /(^|\s)(katex|ztext-math|MathJax(_\w+)?)(\s|$)/;

  /** Flatten an element to text, keeping one line per block so the server can
   *  split it back into paragraph-sized segments. */
  function blockText(node) {
    const lines = [];
    const walk = (el, code = false) => {
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && code) {
          const [first, ...rest] = child.nodeValue.split(/\r?\n/);
          lines[lines.length - 1] = `${lines[lines.length - 1] || ""}${first}`;
          lines.push(...rest);
          continue;
        }
        if (child.nodeType === Node.TEXT_NODE) {
          // Keep the node's own edge whitespace: "关键在于<b>火候</b>和" has none, and a
          // space invented between nodes breaks the saved text's deep link.
          const value = child.nodeValue.replace(/\s+/g, " ");
          if (value) lines[lines.length - 1] = `${lines[lines.length - 1] || ""}${value}`;
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = child.tagName.toUpperCase(); // an <svg> in a page says "svg"
        if (SKIP.has(tag) || tag === "IMG" || tag === "MJX-CONTAINER" || FORMULA.test(child.getAttribute?.("class") || "")) {
          // A gap in the sentence: without a sign of it here, "read that part" looks for words the page has apart.
          if (!UNSEEN.test(tag)) lines[lines.length - 1] = `${lines[lines.length - 1] || ""} `;
          continue;
        }
        const block = /^(P|DIV|SECTION|ARTICLE|LI|TR|BR|HR|PRE|BLOCKQUOTE|H[1-6]|DD|DT|TD)$/.test(tag);
        if (block) lines.push("");
        walk(child, code || tag === "PRE");
        if (block) lines.push("");
      }
    };
    lines.push("");
    walk(node);
    return lines.map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line.length > 1).join("\n");
  }

  // ------------------------------------------------------------------ recipes
  const biliListBvid = () =>
    location.pathname.startsWith("/list/")
      ? (new URLSearchParams(location.search).get("bvid") || "").match(/^BV[0-9A-Za-z]+$/)?.[0] || ""
      : "";
  // X posts come in two layouts (checked 2026-12). The new one has no
  // data-testid at all: a listed post is div[role=article] whose data-href is
  // its own path, the post a page is about is the <article> in a
  // [tabindex=-1] box, the words are div[dir=auto] blocks outside any link
  // (names and cards are links), a quoted post sits in
  // [data-slot=embedded-tweet-frame], and each action is a
  // [data-engagement-action] (the bookmark's state is its aria-pressed). The
  // older one stays as the fallback while X still serves it to some accounts:
  // article[data-testid=tweet], the link around <time>, tweetText, and quoted
  // posts in a [role=link] box. An ad in the old layout has no <time> link.
  const X_POST = "div[role='article'][data-href], article[data-testid='tweet']";
  const X_FOCUSED = "[tabindex='-1'] > article";
  const X_QUOTE = "[data-slot='embedded-tweet-frame']";
  const xFocused = () => document.querySelector(X_FOCUSED) || document.querySelector("article[tabindex='-1']");
  const xOuter = (post, node) => {
    const frame = node.closest?.(X_QUOTE);
    return !(frame && post.contains(frame));
  };
  /**
   * A listed post names its parts in aria-labelledby: "<id>-author",
   * "<id>-text", "<id>-attachments"… (checked 2026-12). The text part is the
   * post's own words and nothing else, so it is read first.
   */
  const xPart = (post, name) => {
    const id = String(post.getAttribute?.("aria-labelledby") || "").split(/\s+/)
      .find((value) => value.endsWith(`-${name}`));
    return id && document.getElementById ? document.getElementById(id) : null;
  };
  /** A long-form Article card: a link whose first line is the "Article" badge, then its title and opening. */
  const xCard = (post, quoted) => {
    for (const link of post.querySelectorAll("a[href*='/status/']")) {
      if (xOuter(post, link) === quoted) continue;
      const lines = String(link.innerText || "").split("\n").map((line) => line.trim()).filter(Boolean);
      if (/^(Article|文章)$/.test(lines[0] || "")) return lines.slice(1);
    }
    return [];
  };
  /** The post's own words and the quoted post's, in the new layout. */
  const xWords = (post) => {
    const own = [];
    const quoted = [];
    const labelled = xPart(post, "text");
    for (const node of post.querySelectorAll("div[dir='auto']")) {
      // Links are names and cards; a section inside the post is the author
      // card under a long-form Article (the timeline itself is a section too).
      if (node.closest("a, button")) continue;
      const card = node.closest("section");
      if (card && post.contains(card)) continue;
      // A block inside another block: the outer one already has its words.
      const outer = node.parentElement?.closest("div[dir='auto']");
      if (outer && post.contains(outer)) continue;
      const mine = xOuter(post, node);
      if (mine && labelled) continue;
      const copy = node.cloneNode(true);
      for (const extra of copy.querySelectorAll("button")) extra.remove(); // "Show more"
      (mine ? own : quoted).push((copy.textContent || "").trim());
    }
    if (labelled) own.unshift((labelled.textContent || "").trim());
    // A quoted long-form Article shows only its card.
    if (!quoted.length) quoted.push(...xCard(post, true));
    return { own: own.filter(Boolean), quoted: quoted.filter(Boolean) };
  };
  const xAuthor = (post) =>
    text("[data-testid='User-Name'] a", post) ||
    Array.from(post.querySelectorAll("a[href^='/'] div[dir='auto']"),
      (node) => (xOuter(post, node) ? (node.textContent || "").trim() : "")).find(Boolean) || "";
  const xTags = (post) => {
    const old = Array.from(post.querySelectorAll("[data-testid=tweetText] a[href^='/hashtag/']"));
    const fresh = old.length ? old
      : Array.from(post.querySelectorAll("div[dir='auto'] a[href^='/hashtag/']")).filter((node) => xOuter(post, node));
    return [...new Set(fresh.map((node) => (node.textContent || "").trim().replace(/^#/, "")).filter(Boolean))].slice(0, 10);
  };
  const xPostText = (limit) => {
    const post = xFocused();
    const nodes = post
      ? Array.from(post.querySelectorAll("[data-testid=tweetText]"))
      : [document.querySelector("[data-testid=tweetText]")].filter(Boolean);
    let words = nodes.map((n) => (n.textContent || "").trim());
    if (!nodes.length && post) {
      const { own, quoted } = xWords(post);
      words = [...own, ...quoted];
    }
    return words.slice(0, limit).filter(Boolean).join("\n");
  };
  const xPost = (article) => {
    if (!article) return null;
    const own = [];
    const quoted = [];
    for (const node of article.querySelectorAll("[data-testid=tweetText]")) {
      const box = node.closest("[role='link']");
      (box && article.contains(box) ? quoted : own).push((node.textContent || "").trim());
    }
    const href = article.getAttribute?.("data-href") ||
      article.querySelector("a[href*='/status/'] time")?.closest("a")?.getAttribute("href") ||
      Array.from(article.querySelectorAll("a[href*='/status/']"),
        (link) => (xOuter(article, link) ? link.getAttribute("href") || "" : ""))
        .find((value) => /^\/\w{1,15}\/status\/\d+$/.test(value)) || "";
    const path = href.match(/^\/(\w{1,15})\/status\/(\d+)/);
    if (!path) return null;
    if (!own.length && !quoted.length) {
      const words = xWords(article);
      own.push(...words.own);
      quoted.push(...words.quoted);
    }
    // A long-form Article shows its title and opening beside a cover image:
    // the cover's box, less the cover's own "Article" badge. In the new
    // layout the card is a link whose first line is that badge.
    const cover = article.querySelector("[data-testid='article-cover-image']");
    const longform = cover
      ? String(cover.parentElement?.innerText || "").replace(String(cover.innerText || ""), "")
        .split("\n").map((line) => line.trim()).filter(Boolean)
      : xCard(article, false);
    const author = xAuthor(article) || path[1];
    const said = own.filter(Boolean).join("\n");
    return {
      url: `https://x.com/${path[1]}/status/${path[2]}`,
      // A post that is only a picture or a video is named by who posted it.
      title: (said.replace(/\s+/g, " ").trim() || longform[0] || `${author} 的帖子`).slice(0, 120),
      author,
      body: [said, ...longform, ...quoted].filter(Boolean).join("\n"),
      thumbnail: article.querySelector("[data-testid='tweetPhoto'] img")?.src ||
        article.querySelector("[data-engagement-action='media'] img")?.src || "",
      tags: xTags(article),
    };
  };
  // The post a bookmark click was on, kept from the click: the state is read
  // again over the next seconds, while X re-renders the button.
  let xClicked = null;
  const ytVideoId = () =>
    location.pathname.startsWith("/shorts/")
      ? location.pathname.split("/")[2] || ""
      : new URLSearchParams(location.search).get("v") || "";
  const ytHeadIsCurrent = () => {
    const id = ytVideoId();
    const url = meta("og:url");
    return Boolean(id && url && url.includes(id));
  };
  // A caption minus its hashtags, on one line; all hashtags keeps them.
  const captionTitle = (text) => {
    const raw = (text || "").replace(/\s+/g, " ").trim();
    return raw.replace(/#\S+/g, " ").replace(/\s+/g, " ").trim() || raw;
  };
  // A short-video caption is the title, the description and the hashtags in
  // one run of text: keep the hashtags as tags and the rest as the title.
  const splitCaption = (root) => {
    if (!root) return { title: "", text: "", tags: [] };
    const tags = [...new Set(
      Array.from(root.querySelectorAll("a"))
        .map((node) => (node.textContent || "").trim())
        .filter((value) => /^#\S/.test(value))
        .map((value) => value.slice(1))
    )].slice(0, 20);
    const full = (root.innerText || root.textContent || "")
      .replace(/\s*(展开|收起|more|less)\s*$/i, "")
      .trim();
    return { title: captionTitle(full), text: full, tags };
  };

  // Douyin (checked 2026-12). A video's own page is /video/<id> (/note/<id>
  // for picture posts); a video opened over a feed or search keeps the feed's
  // address with ?modal_id=<id>, and the full-screen 推荐 feed does not change
  // the address at all. Both of the latter hold the playing video in
  // [data-e2e="feed-active-video"], which names it in data-e2e-vid.
  const douyinActive = () => document.querySelector("[data-e2e='feed-active-video']");
  const douyinOwnPage = () => /^\/(video|note|article)\/\d+/.test(location.pathname);
  const douyinActiveId = () => {
    const id = douyinActive()?.getAttribute("data-e2e-vid") || "";
    return !douyinOwnPage() && /^\d+$/.test(id) ? id : "";
  };
  // An article (/article/<id>) is laid out like a video's page, with the text
  // where the player would be: its heading, date and reading time, then the body.
  const douyinArticle = () => (/^\/article\//.test(location.pathname)
    ? document.querySelector("[data-e2e='video-detail'] [class*='leftContainer']") : null);
  const douyinCaption = () => {
    const article = douyinArticle();
    if (article) {
      const text = (article.innerText || article.textContent || "").trim();
      return { title: text.split("\n").map((line) => line.trim()).find(Boolean) || "", text, tags: [] };
    }
    return splitCaption(douyinOwnPage()
      ? document.querySelector("[data-e2e='detail-video-info'] h1")
      : douyinActive()?.querySelector("[data-e2e='video-desc']"));
  };
  // The AI 章节要点 under some videos (checked 2026-12): a summary, then each
  // chapter's start time, heading and a sentence or two. The panel has only
  // hashed class names, so it is found by its label inside this video's own
  // player; after autoplay moves on, the next video's panel is not this one's.
  const CHAPTER_TIME = /^\d{1,2}:\d{2}(?::\d{2})?$/;
  const douyinChapters = () => {
    const id = location.pathname.match(/^\/video\/(\d+)/)?.[1];
    const root = douyinOwnPage()
      ? (id ? document.querySelector(`[data-e2e='player-container'].video_${id}`) : null)
      : douyinActive();
    if (!root) return "";
    const label = Array.from(root.querySelectorAll("div, span"))
      .find((el) => el.childElementCount === 0 && el.textContent.trim() === "章节要点");
    let panel = label;
    while (panel && panel !== root && (panel.innerText || "").trim() === "章节要点") panel = panel.parentElement;
    if (!panel || panel === root) return "";
    const lines = (panel.innerText || "").split("\n").map((line) => line.trim()).filter(Boolean).slice(1);
    const summary = [];
    const chapters = [];
    for (const line of lines) {
      if (CHAPTER_TIME.test(line)) chapters.push({ time: line, parts: [] });
      else (chapters.length ? chapters.at(-1).parts : summary).push(line);
    }
    if (!chapters.length) return "";
    return [
      ...(summary.length ? [`章节要点：${summary.join(" ")}`] : []),
      ...chapters.map(({ time, parts }) =>
        [`${time} ${parts[0] || ""}`.trim(), parts.slice(1).join(" ")].filter(Boolean).join("：")),
    ].join("\n");
  };
  // The player keeps a collect control per video, hidden on the video's own
  // page, whose data-e2e-state is video-player-no-collect or
  // video-player-is-collected; the 收藏 under the title toggles it too.
  const douyinSaved = () => {
    const root = douyinOwnPage() ? document : douyinActive();
    const state = root?.querySelector("[data-e2e='video-player-collect']")?.getAttribute("data-e2e-state") || "";
    if (/is-collect/.test(state)) return true;
    if (/no-collect/.test(state)) return false;
    return null;
  };

  // TikTok (checked 2026-12). A video's page is itself a vertical feed: the
  // next videos sit below it and the address follows the one in view. Each
  // item's player is #xgwrapper-<n>-<video id>.
  const tiktokId = () => location.pathname.match(/^\/@[^/]+\/(?:video|photo)\/(\d+)/)?.[1] || "";
  const tiktokItemId = (item) => item?.querySelector("[id^='xgwrapper-']")?.id.split("-").pop() || "";
  const tiktokActive = () => {
    const items = Array.from(document.querySelectorAll("[data-e2e='recommend-list-item-container']"));
    const id = tiktokId();
    return items.find((item) => id && tiktokItemId(item) === id) || (items.length === 1 ? items[0] : null);
  };
  // A video opened from a profile's grid plays in a layer over the profile
  // (checked 2026-12): the address is the video's, the tab title stays the
  // profile's, and the caption and actions carry browse-* names.
  const TIKTOK_BROWSE_DESC = "[data-e2e='browse-video-desc']";
  // Opened from the search results it plays over them in the feed's own
  // overlay (below) instead, and the tab title stays the search's. Moving on
  // to the next video changes the address first: an overlay that still names
  // another author is the video before.
  const TIKTOK_OVERLAY = "[data-e2e='anchoring-chrome-host']";
  const tiktokOver = () => {
    const overlay = document.querySelector(TIKTOK_OVERLAY);
    const author = attr("a[data-e2e='video-author-avatar']", "href", overlay).match(/^\/@[^/?#]+/)?.[0];
    return author && location.pathname.startsWith(`${author}/`) ? overlay : null;
  };
  const tiktokBrowsing = () => Boolean(tiktokId() &&
    (document.querySelector(TIKTOK_BROWSE_DESC) || (!tiktokActive() && tiktokOver())));
  const tiktokCaption = () => splitCaption(tiktokActive()?.querySelector("[data-e2e='video-desc']") ||
    (tiktokId() ? document.querySelector(TIKTOK_BROWSE_DESC) ||
      tiktokOver()?.querySelector("[data-e2e='video-desc']") : null));
  // The bookmark only changes colour: its icon turns #FACE15 when saved, on
  // the icon in the feed, on the icon's path in the browse layer.
  const tiktokSaved = (button) => {
    const icon = button?.querySelector("svg");
    if (!icon) return null;
    const yellow = (value) => /^(#face15|rgba?\(250,206,21)/.test(value);
    if (yellow((icon.querySelector?.("path")?.getAttribute("fill") || "").toLowerCase())) return true;
    const colour = (icon.getAttribute("color") || getComputedStyle(icon).color || "").toLowerCase().replace(/\s/g, "");
    if (!colour) return null;
    return yellow(colour);
  };
  // The feed (checked 2026-12) stays at /foryou and draws one overlay over
  // whichever video is in view: the actions, the author, the caption, and a
  // 更多 button carrying the video's id. A 收藏 there saves that video. The
  // older layout put the actions inside each video's card and changed the
  // address as the feed scrolled, which the page itself covers.
  const tiktokShown = (button) => {
    const overlay = button?.closest?.(TIKTOK_OVERLAY);
    if (!overlay) return null;
    const id = attr("[data-more-menu-item-id]", "data-more-menu-item-id", overlay);
    const user = attr("a[data-e2e='video-author-avatar']", "href", overlay).match(/^\/@([^/?#]+)/)?.[1] || "";
    if (!/^\d+$/.test(id) || !user) return null;
    const caption = splitCaption(overlay.querySelector("[data-e2e='video-desc']"));
    const card = Array.from(document.querySelectorAll("[data-e2e='recommend-list-item-container']"))
      .find((node) => tiktokItemId(node) === id);
    return {
      url: `https://www.tiktok.com/@${user}/video/${id}`,
      title: caption.title || `${user} 的视频`,
      author: user,
      body: caption.text,
      tags: caption.tags,
      thumbnail: card ? attr("video", "poster", card) || attr("picture img, img", "src", card) : "",
    };
  };
  // A favourites card only carries its caption in the cover's alt text, in
  // the interface language: "<name> 使用 <sound> 创作的 <caption>" or
  // "<caption> created by <name> with <sound>".
  const tiktokCardTitle = (node) => {
    const alt = attr("img[alt]", "alt", node);
    const caption =
      alt.match(/^.+? 使用 .+? 创作的 ([\s\S]+)$/)?.[1] ||
      alt.match(/^([\s\S]+?) created by .+ with .+$/)?.[1] ||
      alt;
    return captionTitle(caption);
  };

  // GitHub (checked 2026-12). A repository's own page is /<owner>/<repo>, or
  // its branch root /tree/<branch>, which shows the same README; first path
  // segments GitHub keeps for itself are not owners.
  const GITHUB_RESERVED = new RegExp(
    "^/(about|account|apps|codespaces|collections|contact|customer-stories|dashboard|" +
    "enterprise|enterprises|events|explore|features|github-copilot|issues|login|logout|" +
    "marketplace|new|notifications|orgs|organizations|pricing|pulls|readme|resources|" +
    "search|security|sessions|settings|signup|site|solutions|sponsors|stars|team|" +
    "topics|trending|users)(/|$)"
  );
  const githubRepo = () => {
    if (GITHUB_RESERVED.test(location.pathname)) return null;
    const match = location.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/tree\/[^/]+)?\/?$/);
    return match ? { owner: match[1], repo: match[2] } : null;
  };
  // An issue, pull request or discussion: a thread with an opening post.
  const githubThread = () => !GITHUB_RESERVED.test(location.pathname) &&
    /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/(issues|pull|discussions)\/\d+/.test(location.pathname);
  // "owner/repo: description", "Title · Issue #1 · owner/repo",
  // "Title by someone · Pull Request #2 · owner/repo".
  const githubDocTitle = () => document.title.replace(/^GitHub - /, "").replace(/ · GitHub$/, "").trim();
  const githubThreadTitle = () => {
    const shown = text("[data-testid='issue-title'], bdi.js-issue-title");
    if (shown) return shown;
    const head = githubDocTitle().split(" · ")[0];
    return /\/pull\//.test(location.pathname) ? head.replace(/ by [^ ]+$/, "") : head;
  };
  // The star button names the action it would take: "Star owner/repo" or
  // "Unstar owner/repo". Read it fresh: the button re-renders on a click.
  const githubStarred = () => {
    const label = document.querySelector("[data-testid='star-button']")?.getAttribute("aria-label") || "";
    if (/^Unstar\b/i.test(label)) return true;
    if (/^Star\b/i.test(label)) return false;
    return null;
  };
  // A repository starred from a list (checked 2026-12). Trending, topics and a
  // profile's Stars tab star through a pair of forms in .starring-container,
  // which gains "on" once starred; search results through a React button whose
  // star icon fills in. The row holds the name and the description.
  const GITHUB_LIST_STAR = [
    ".starring-container form[action$='/star'] button",
    "[class*='starButtonWrapper'] button",
  ];
  const GITHUB_OWN_STAR = "[data-testid='star-button']";
  const githubListed = (button) => {
    if (button.matches(GITHUB_OWN_STAR) || !button.closest(".starring-container, [class*='starButtonWrapper']")) return null;
    const row = button.closest("article, li, div.col-12, [data-testid='results-list'] > div");
    const action = button.closest("form[action]")?.getAttribute("action") || "";
    const href = action ? action.replace(/\/(?:un)?star$/, "") : row?.querySelector("h3 a[href]")?.getAttribute("href") || "";
    const repo = href.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
    if (!repo) return null;
    const name = `${repo[1]}/${repo[2]}`;
    const about = Array.from(row?.querySelectorAll("p[itemprop='description'], p.col-9, p, .search-match") || [])
      .find((node) => !node.closest("h1, h2, h3, .blankslate, details, form") && (node.textContent || "").trim());
    const said = (about?.textContent || "").replace(/\s+/g, " ").trim();
    return {
      url: `https://github.com/${name}`,
      // The same "owner/repo: description" a Stars scan keeps.
      title: said ? `${name}: ${said}` : name,
      author: repo[1],
      body: "",
      tags: [],
      thumbnail: `https://github.com/${repo[1]}.png?size=200`,
    };
  };
  const githubListStarred = (button) => {
    if (!button?.closest || button.matches(GITHUB_OWN_STAR)) return null;
    const box = button.closest(".starring-container");
    if (box) return box.classList.contains("on");
    const icon = button.closest("[class*='starButtonWrapper']")?.querySelector("svg");
    if (icon) return icon.classList.contains("octicon-star-fill");
    return null;
  };

  // A video starred from a card (checked 2026-12): the home feed, search, a
  // channel and the watch page's sidebar list videos as yt-lockup-view-model
  // (older layouts: ytd-*-renderer); its 其他操作 opens the same sheet.
  const YT_CARD = "yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, " +
    "ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-reel-item-renderer";
  // A card's menu also offers 保存到“稍后观看”, which saves at once and reads
  // the same whether or not the video is there already (checked 2026-12). It
  // is known by the Watch later list's name, which the guide shows in the
  // user's language; on that list's own page the same words remove instead.
  const YT_MENU_ITEM = "yt-list-view-model[role=menu] button[role=menuitem]";
  const ytWatchLater = (button) => {
    if (new URLSearchParams(location.search).get("list") === "WL") return false;
    const names = Array.from(document.querySelectorAll("a[href='/playlist?list=WL']"), (a) => (a.textContent || "").trim());
    const label = (button.textContent || "").trim();
    return [...names, "稍后观看", "稍後觀看", "Watch later", "後で見る"].some((name) => name && label.includes(name));
  };
  const ytCard = (opener) => {
    const card = opener?.closest?.(YT_CARD);
    if (!card || opener.closest("ytd-watch-metadata, #movie_player") ||
        card.closest("ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer")) return null;
    const href = card.querySelector("a[href*='/watch?v='], a[href*='/shorts/']")?.getAttribute("href") || "";
    const id = (href.match(/[?&]v=([A-Za-z0-9_-]{11})/) || href.match(/\/shorts\/([A-Za-z0-9_-]{11})/) || [])[1];
    if (!id) return null;
    const title = oneLine(firstTextIn(card, "a.ytLockupMetadataViewModelTitle", "#video-title", "h3"));
    if (!title) return null;
    return {
      url: `https://www.youtube.com/watch?v=${id}`,
      title,
      author: oneLine(firstTextIn(card, "a[href^='/@']", "#channel-name a", "#channel-name")),
      body: "",
      tags: [],
      thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    };
  };

  // A Weibo post's 收藏 is in the ⌄ menu at its top right, which is drawn
  // inside the post, on its own page and in every timeline (checked 2026-12).
  // The item reads 取消收藏 once the post is saved. The results on
  // s.weibo.com are an older page: a menu of links, and a folded post's
  // whole text beside it, hidden.
  const WEIBO_MENU_ITEM = "article [class*='_more_'] .woo-pop-item-main";
  const WEIBO_FOUND_ITEM = "a[action-type='feed_list_favorite']";
  /** Its words, then those of the post it passes on; not the 展开 where a long one is folded. */
  const weiboWords = (post, selector) => Array.from(post.querySelectorAll(selector), (node) =>
    (node.innerText || node.textContent || "").replace(/\u200b|O?网页链接/g, "")
      .replace(/\s*(\.{3}|…)?\s*(展开|收起)c?d?\s*$/u, (_, dots, link) => (link === "展开" ? "…" : "")).trim()).filter(Boolean);
  const weiboPost = (item) => {
    const post = item.closest("article, .card-wrap");
    // The time under the author's name links to the post; the one it passes on has its own, further down.
    const link = post?.querySelector("a[class*='_time_'][href], .from a[href]")?.getAttribute("href") || "";
    const id = link.match(/weibo\.com\/(\d+)\/(\w+)/);
    const whole = post ? weiboWords(post, "[node-type='feed_list_content_full']") : [];
    const words = whole.length || !post ? whole : weiboWords(post, "[class*='_wbtext_'], [node-type='feed_list_content']");
    if (!id || !words.length) return null;
    const topics = words.join("\n").match(/#[^#\n]{1,60}#/g) || [];
    return {
      url: `https://weibo.com/${id[1]}/${id[2]}`,
      title: cut(oneLine(words[0]), 120),
      author: firstTextIn(post, "header [class*='_name_']", "[class*='_name_']", "a.name"),
      body: words.join("\n"),
      tags: [...new Set(topics.map((topic) => topic.slice(1, -1).trim()))].slice(0, 10),
      thumbnail: post.querySelector("img[class*='_focusImg_'], [node-type='feed_list_media_prev'] img")?.getAttribute("src") || "",
    };
  };

  // Medium's bookmark saves to the Reading list at once and opens the lists
  // under it. Its label never changes; the icon does: an outline with a plus
  // until the story is in a list, filled after (checked 2026-12). A list of
  // stories, search or the end of another story, has one on every card.
  const MEDIUM_CARD = "article[data-testid='post-preview']";
  const MEDIUM_SAVE = "button[aria-label='Add to list bookmark button']";
  const mediumCard = (button) => {
    const card = button?.closest?.(MEDIUM_CARD);
    const title = oneLine(card?.querySelector("h2")?.textContent);
    // On the author's own subdomain or a publication's domain, the whole address is given.
    const link = (card?.querySelector("a[href]:has(h2)")?.getAttribute("href") || "")
      .match(/^(https:\/\/[^/?#]+)?(\/[^?#]*-[0-9a-f]{8,})(?:[?#]|$)/);
    if (!title || !link) return null;
    return {
      url: `${link[1] || "https://medium.com"}${link[2]}`,
      title,
      author: Array.from(card.querySelectorAll("a[href^='/@']"), (a) => (a.querySelector("h2") ? "" : oneLine(a.textContent))).find(Boolean) || "",
      body: oneLine(card.querySelector("h3")?.textContent),
      tags: [],
      // The author's face is square and small; the story's picture comes in two sizes.
      thumbnail: Array.from(card.querySelectorAll("img"), (img) => img.getAttribute("src") || "")
        .filter((src) => !/resize:fill:(\d\d):\1\//.test(src)).pop() || "",
    };
  };

  const ytScoped = (...selectors) => {
    const root = location.pathname.startsWith("/shorts/")
      ? "ytd-reel-video-renderer[is-active]"
      : "ytd-watch-flexy:not([hidden])";
    return selectors.map((selector) => `${root} ${selector}`);
  };

  const RECIPES = [
    {
      name: "youtube",
      label: "YouTube",
      kind: "video",
      hosts: ["youtube.com", "youtu.be"],
      // Whole-page text here is comments, the sidebar or the hidden previous watch page.
      noGeneric: true,
      isDetail: () =>
        location.pathname === "/watch" || location.pathname.startsWith("/shorts/"),
      searched: typedInto(/^\/results$/, "search_query"),
      // YouTube swaps the page without touching <head>, and keeps the previous
      // watch page in the DOM (hidden) while a Short plays. So read only the
      // live view, and the head meta only while it still describes this video.
      // Watch-page title, author and description checked 2026-12, including
      // after an in-app jump to another video; the Shorts selectors come from
      // the same review and were not re-checked live. On /watch a bare h2 is
      // the comments heading, so h2 is read only inside the active Short.
      title: () =>
        firstText(...ytScoped("#title h1 yt-formatted-string", "h1.ytd-watch-metadata"),
                  ...(location.pathname.startsWith("/shorts/") ? ytScoped("h2") : [])) ||
        (ytHeadIsCurrent() && meta("title")) ||
        document.title.replace(/ - YouTube$/, ""),
      author: () =>
        firstText(...ytScoped("#owner #channel-name a", "ytd-channel-name#channel-name a", "#channel-name")) ||
        (ytHeadIsCurrent() ? attr('link[itemprop="name"]', "content") : ""),
      // The description as opened, else its collapsed snippet. The expander
      // around them also holds 更多 / ...more, the chapters and the "how this
      // content was made" panel, which are not the video's words (checked 2026-12).
      body: () =>
        firstText(...ytScoped("#description-inline-expander #expanded",
                              "#description-inline-expander #snippet-text"))
          .replace(/\s*(…|\.\.\.)$/u, "") ||
        (ytHeadIsCurrent() ? meta("description") : ""),
      // og:video:tag is gone from watch pages (checked 2026-12); the hashtags
      // shown above the title are what is left.
      tags: () => {
        const listed = !ytHeadIsCurrent() ? [] :
          Array.from(document.querySelectorAll('meta[property="og:video:tag"]'), (node) => node.content);
        const shown = texts(ytScoped("#super-title a").join(","), { hash: true });
        return [...new Set([...listed, ...shown].filter(Boolean))].slice(0, 20);
      },
      thumbnail: () => {
        const id = ytVideoId();
        return (ytHeadIsCurrent() && meta("og:image")) ||
          (id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : "");
      },
      // "Save to playlist" only opens a picker, so the signal is ticking a
      // playlist in it, not the button that opened it (whose label is also
      // localised). The picker is a sheet of aria-pressed toggles now (checked
      // 2026-12); the paper-checkbox dialog is the older layout. The sheet
      // closes on the tick without updating aria-pressed, so the state is
      // read as the click lands: an unticked row being clicked is a save.
      saveButtons: [
        "yt-sheet-view-model toggleable-list-item-view-model button",
        "ytd-add-to-playlist-renderer tp-yt-paper-checkbox",
        YT_MENU_ITEM,
      ],
      isSave: (button) => !button.matches(YT_MENU_ITEM) || ytWatchLater(button),
      // The same sheet opens from every video's menu, the sidebar's included,
      // so only a sheet opened from this video's own controls saves this page
      // (checked 2026-12: the action row and its 其他操作 menu sit in
      // ytd-watch-metadata, the player's 更多 in #movie_player; a Short's
      // menu is inside its ytd-reel-video-renderer).
      popupLayer: "ytd-popup-container, tp-yt-iron-dropdown, yt-sheet-view-model, tp-yt-paper-dialog",
      // A sheet opened from a card elsewhere (the feed, search, the sidebar)
      // saves that card's video, title first; its description is fetched
      // when an explanation needs it.
      savedItem: (button, opener) => ytCard(opener),
      savesPage: (button, opener) =>
        Boolean(opener && opener.closest("ytd-watch-metadata, #movie_player, ytd-reel-video-renderer")),
      favorites: {
        // The first-run import opens 稍后观看; any other playlist scans the same way.
        start: "https://www.youtube.com/playlist?list=WL",
        named: "YouTube 稍后观看",
        isPage: () => location.pathname === "/playlist",
        // Checked 2026-12: playlist rows are now yt-lockup-view-model cards and
        // the header title no longer has an <h1>. The older layout stays as a
        // fallback for accounts still on it. A short playlist is followed by a
        // shelf of the channel's other playlists, made of the same cards.
        item: 'ytd-browse[page-subtype="playlist"] yt-lockup-view-model:not(horizontal-shelf-view-model yt-lockup-view-model), ytd-playlist-video-renderer',
        link: "a.ytLockupMetadataViewModelTitle, a#video-title",
        title: "a.ytLockupMetadataViewModelTitle, a#video-title",
        folder: () =>
          firstText("ytd-playlist-header-renderer #title-display",
                    "yt-dynamic-sizing-formatted-string h1") || "YouTube playlist",
      },
    },
    {
      name: "bilibili",
      label: "哔哩哔哩",
      kind: "video",
      hosts: ["bilibili.com"],
      // 稍后再看 and 播放全部 play the video inside /list/…?bvid=BV…
      isDetail: () => /\/(video|bangumi)\//.test(location.pathname) || Boolean(biliListBvid()),
      searched: () => (location.hostname === "search.bilibili.com" ? typedInto(/./, "keyword")() : ""),
      url: () => {
        const bvid = biliListBvid();
        return bvid ? `https://www.bilibili.com/video/${bvid}` : "";
      },
      title: () =>
        firstText("h1.video-title", ".video-info-title-inner .video-title") ||
        attr("h1[title]", "title") ||
        document.title.replace(/_哔哩哔哩.*$/, ""),
      // The name is followed by a "·" before the charge badge (checked 2026-12).
      // A joint video lists its team instead; the uploader comes first.
      author: () => firstText(".up-info--right .up-name", ".up-name", ".membersinfo-upcard .staff-name", ".username")
        .replace(/[\s·・•]+$/u, ""),
      body: () =>
        // "-" is how a video without a description says so.
        firstText(".basic-desc-info", ".desc-info-text", "#v_desc .desc-info").replace(/^[-.。\s]+$/, "") ||
        meta("description"),
      tags: () =>
        // Both tag containers can be present at once; keep each tag once.
        texts(".tag-panel .tag-link, .video-tag-container .tag"),
      // 收藏 opens a folder picker, and the button only gains "on" once 确定
      // is pressed; a cancelled picker leaves it as it was (checked 2026-12).
      // So a click starts a watch, and only "on" captures. 三连 (holding 点赞)
      // favourites too, which is why the like button starts the same watch.
      // `.ops .collect` is the older player page.
      saveButtons: [".video-fav", ".video-like", ".ops .collect"],
      saved: () => {
        const button = document.querySelector(".video-fav, .ops .collect");
        return button ? button.classList.contains("on") : null;
      },
      saveWaitMs: 120000,
      favorites: {
        // space.bilibili.com/ lands on your own space; its 收藏 tab is
        // /<uid>/favlist, and DedeUserID (not HttpOnly) names you (checked 2026-12).
        start: "https://space.bilibili.com/",
        named: "B站收藏夹",
        via: () => {
          const uid = (document.cookie.match(/(?:^|;\s*)DedeUserID=(\d+)/) || [])[1];
          const here = location.pathname.match(/^\/(\d+)\/?$/);
          return location.hostname === "space.bilibili.com" && uid && here && here[1] === uid
            ? `https://space.bilibili.com/${uid}/favlist` : "";
        },
        isPage: () => location.hostname === "space.bilibili.com" && /favlist/.test(location.href),
        // The space page (checked 2026-12): one .bili-video-card per
        // .items__item, 35 to a page, numbered pages instead of infinite
        // scroll. The older layout's selectors stay as a fallback.
        item: ".fav-list-main .items__item, .fav-video-list .small-item",
        link: ".bili-video-card__title a, a.title, a[href*='/video/']",
        title: ".bili-video-card__title a, a.title",
        // A video the uploader removed stays in the folder as a husk titled
        // 已失效视频 (checked 2026-12); the API adapter skips it the same way.
        skip: (title) => title === "已失效视频",
        folder: () =>
          text(".favlist-info-detail__title-row") || text(".fav-header .name") || "B站收藏夹",
        next: () =>
          Array.from(document.querySelectorAll(".vui_pagenation--btn-side, .be-pager-next"))
            .find((node) => /下一页/.test(node.textContent || "") && !node.disabled &&
              !/disabled/.test(node.className)) || null,
        back: () =>
          Array.from(document.querySelectorAll(".vui_pagenation--btn-num"))
            .find((node) => (node.textContent || "").trim() === "1" && !/active/.test(node.className)) || null,
      },
    },
    {
      name: "douyin",
      label: "抖音",
      kind: "video",
      hosts: ["douyin.com"],
      // The rest of the page is comments and the 推荐 column.
      noGeneric: true,
      // One video fills the screen in the 推荐 feed and over a modal, so the
      // playing one is read like its own page.
      isDetail: () => douyinOwnPage() || Boolean(douyinActiveId()),
      searched: () => decodeURIComponent(location.pathname.match(/^\/(?:jingxuan\/)?search\/([^/]+)/)?.[1] || ""),
      url: () => {
        const id = douyinActiveId();
        return id ? `https://www.douyin.com/video/${id}` : "";
      },
      title: () => douyinCaption().title || document.title.replace(/\s*-\s*抖音$/, ""),
      // A creator who is live gets a 直播中 badge linked to live.douyin.com
      // before the name; the name is the link to the profile.
      author: () =>
        douyinOwnPage()
          ? Array.from(document.querySelectorAll("[data-e2e='user-info'] a[href*='/user/']"))
            .map((node) => (node.textContent || "").trim()).find(Boolean) || ""
          : text("[data-e2e='feed-video-nickname']", douyinActive()).replace(/^@/, ""),
      body: () => [douyinCaption().text, douyinChapters()].filter(Boolean).join("\n"),
      tags: () => douyinCaption().tags,
      thumbnail: () => (douyinOwnPage() ? meta("lark:url:video_cover_image_url") : "") ||
        attr("video", "poster", douyinActive()),
      // 收藏 saves at once, no folder picker (checked 2026-12). Under the title
      // the four counters carry no names, so all of them start a watch; only
      // the collect state turning on captures.
      saveButtons: ["[data-e2e='video-player-collect']", "[data-e2e='detail-video-info'] [data-popupid]"],
      saved: () => douyinSaved(),
      // The 推荐 feed keeps the next video's controls rendered below this one.
      savesPage: (button) => {
        const item = button.closest("[data-e2e='feed-item'], [data-e2e='feed-active-video']");
        return !item || item === douyinActive();
      },
      favorites: {
        // 我的 → 收藏 (checked 2026-12): /user/self?showTab=favorite_collection.
        start: "https://www.douyin.com/user/self?showTab=favorite_collection",
        named: "抖音收藏",
        isPage: () => /^\/user\//.test(location.pathname) &&
          Boolean(document.querySelector("[data-e2e='user-favorite-list']")),
        // The list grows inside a panel; the window itself never scrolls. The
        // next batch takes over a second to arrive (checked 2026-12).
        scope: () => document.querySelector("[data-e2e='user-favorite-list']"),
        settleMs: 2000,
        item: "li",
        link: "a[href*='/video/'], a[href*='/note/'], a[href*='/article/']",
        title: (row) => captionTitle(row.querySelector("a p")?.textContent),
        folder: () => "抖音收藏",
      },
    },
    {
      name: "tiktok",
      label: "TikTok",
      kind: "video",
      hosts: ["tiktok.com"],
      noGeneric: true,
      isDetail: () => Boolean(tiktokId()),
      // Opened from the search results, the address keeps what was searched.
      url: () => (tiktokId() ? `https://www.tiktok.com${location.pathname.match(/^\/@[^/]+\/\w+\/\d+/)[0]}` : ""),
      searched: typedInto(/^\/search(\/|$)/, "q"),
      title: () => tiktokCaption().title || (tiktokBrowsing()
        ? `${location.pathname.match(/^\/@([^/]+)/)?.[1]} 的视频`
        : document.title.replace(/\s*\|\s*TikTok$/, "")),
      author: () => location.pathname.match(/^\/@([^/]+)/)?.[1] || "",
      body: () => tiktokCaption().text,
      tags: () => tiktokCaption().tags,
      thumbnail: () => {
        const item = tiktokActive();
        if (item) return attr("video", "poster", item) || attr("picture img, img", "src", item);
        // The browse layer has no poster; the grid behind it has the cover.
        // Otherwise the page's og:image, which there is the profile's avatar.
        return tiktokBrowsing() ? attr(`a[href*='/${tiktokId()}'] img`, "src") : "";
      },
      // Favourites saves at once; the button only changes colour (checked 2026-12).
      saveButtons: ["[data-e2e='favorite-icon']", "button:has([data-e2e='browse-favorite-icon'])"],
      saved: (button) => tiktokSaved(button),
      savedItem: (button) => (tiktokId() ? null : tiktokShown(button)),
      savesPage: (button) => {
        const item = button.closest("[data-e2e='recommend-list-item-container']");
        return !item || item === tiktokActive();
      },
      favorites: {
        // Profile → Favorites (checked 2026-12); the tab does not change the address.
        // /profile lands on your own profile; the tab is yours to click.
        start: "https://www.tiktok.com/profile",
        named: "TikTok 收藏",
        how: "点主页上的「收藏」标签",
        isPage: () => Boolean(document.querySelector("[data-e2e='favorites-tab'][aria-selected='true']")),
        scope: () => document.querySelector("[data-e2e='favorites-item-list']"),
        item: "[data-e2e='favorites-item']",
        link: "a[href*='/video/'], a[href*='/photo/']",
        title: tiktokCardTitle,
        // The card's address names its author: /@<name>/video/<id>.
        row: (row, link) => ({ author: String(link?.href || "").match(/tiktok\.com\/@([^/?#]+)/)?.[1] || "" }),
        folder: () => "TikTok 收藏",
      },
    },
    {
      name: "github",
      label: "GitHub",
      kind: "post",
      hosts: ["github.com"],
      // Everything around the README or the opening post is navigation.
      noGeneric: true,
      isDetail: () => Boolean(githubRepo()) || githubThread(),
      // Repositories only: a search for code or issues is after a line, not a project.
      searched: () => (/^(repositories)?$/.test(new URLSearchParams(location.search).get("type") || "")
        ? typedInto(/^\/search$/, "q", /(^|\s)-?[a-z-]+:("[^"]*"|\S*)/gi)() : ""),
      url: () => {
        const repo = githubRepo();
        return repo ? `https://github.com/${repo.owner}/${repo.repo}` : "";
      },
      title: () => (githubThread() ? githubThreadTitle() : githubDocTitle()),
      // "owner/repo: what it is" plus the topics say what a repository is about.
      // Its README opens with badges, sponsors and install steps, and matching
      // on those buried the subject (see `title_alone` in background.js).
      titleAlone: () => Boolean(githubRepo()) && /: \S/.test(githubDocTitle()),
      author: () => (githubThread()
        ? text("[data-testid='issue-body-header-author'], a.author")
        : githubRepo()?.owner || ""),
      body: () => (githubThread()
        ? document.querySelector("[data-testid='issue-body'] .markdown-body, .comment-body")
        : document.querySelector("article.markdown-body"))?.innerText || "",
      // The sidebar is rendered twice, for wide and narrow screens.
      tags: () => (githubThread() ? [] : texts("a[href^='/topics/']")),
      // The new pages carry no og:image, and the first avatar on a repository
      // page is the latest committer's; the owner's stands in.
      thumbnail: () => meta("og:image") ||
        (githubRepo() ? `https://github.com/${githubRepo().owner}.png?size=200` : ""),
      // Star saves at once; the list menu beside it is another button
      // (checked 2026-12). Only a repository's own page has the README to keep.
      saveButtons: [GITHUB_OWN_STAR, ...GITHUB_LIST_STAR],
      saved: (button) => githubListStarred(button) ?? githubStarred(),
      // A star in a list (Trending, search, topics, Stars) saves that row's
      // repository; its README is fetched when an explanation needs it.
      savedItem: (button) => githubListed(button),
      savesPage: () => Boolean(githubRepo()),
      favorites: {
        // A profile's Stars tab (checked 2026-12): /<user>?tab=stars, thirty
        // a page; Next turns the page in place. /stars is a different page
        // (ten of them and topics); the signed-in name is in a meta tag.
        start: "https://github.com/stars",
        named: "GitHub Stars",
        via: () => {
          const login = document.querySelector("meta[name='user-login']")?.content || "";
          return location.pathname === "/stars" && /^[\w-]+$/.test(login)
            ? `https://github.com/${login}?tab=stars` : "";
        },
        isPage: () => new URLSearchParams(location.search).get("tab") === "stars" &&
          Boolean(document.querySelector("#user-starred-repos")),
        scope: () => document.querySelector("#user-starred-repos"),
        item: "div.col-12",
        link: "h3 a[href]",
        // The same "owner/repo: description" the repository's page is titled.
        title: (row, link) => {
          const name = (link.textContent || "").replace(/\s+/g, "");
          const about = text("p[itemprop='description']", row).replace(/\s+/g, " ");
          return about ? `${name}: ${about}` : name;
        },
        folder: () => "GitHub Stars",
        next: () => Array.from(document.querySelectorAll("#user-starred-repos a"))
          .find((node) => (node.textContent || "").trim() === "Next") || null,
        back: () => Array.from(document.querySelectorAll("#user-starred-repos a"))
          .find((node) => (node.textContent || "").trim() === "Previous") || null,
      },
    },
    {
      name: "zhihu",
      label: "知乎",
      kind: "post",
      hosts: ["zhihu.com"],
      isDetail: () =>
        /\/(question\/\d+\/answer|p)\/\d+/.test(location.pathname) ||
        /^\/question\/\d+$/.test(location.pathname),
      searched: typedInto(/^\/search$/, "q"),
      title: () =>
        firstText(".QuestionHeader-title", ".Post-Title", "h1.Post-Title") ||
        meta("og:title") ||
        document.title.replace(/ - 知乎$/, ""),
      author: () => firstText(".AuthorInfo-name .UserLink-link", ".AuthorInfo-name"),
      // Zhihu renders answers into .RichText blocks; taking them in order keeps
      // the accepted answer first, which is what the reader actually wants.
      body: () => {
        // An answer's own page also lists "more answers" under it; those are
        // not what was saved, so read only the answer in the URL.
        // A column article's comments are .RichText blocks too.
        const own = /\/answer\/\d+/.test(location.pathname)
          ? document.querySelector(".QuestionAnswer-content .RichText.ztext")
          : /^\/p\/\d+/.test(location.pathname)
            ? document.querySelector(".Post-RichText")
            : null;
        if (own) return blockText(own);
        const blocks = Array.from(document.querySelectorAll(".RichText.ztext"))
          .slice(0, 3)
          .map(blockText)
          .filter(Boolean);
        return blocks.join("\n") || readGeneric();
      },
      // One click saves to the default collection and the label turns
      // 收藏 → 已收藏; clicking 已收藏 opens the folder picker (checked 2026-12).
      saveButtons: ["button[aria-label*='收藏']", ".Button--withLabel[class*='Collect']"],
      saved: (button) => {
        const label = button.getAttribute("aria-label") || button.textContent || "";
        return /已收藏|取消收藏/.test(label) ? true : /收藏/.test(label) ? false : null;
      },
      // A question page lists many answers, each with its own 收藏; the one
      // clicked is what was saved, not the question with its top answers.
      savedItem: (button) => {
        const item = button.closest(".AnswerItem");
        const question = (location.pathname.match(/^\/question\/(\d+)/) || [])[1];
        const answer = item ? item.getAttribute("name") || "" : "";
        if (!question || !/^\d+$/.test(answer)) return null;
        const body = item.querySelector(".RichText.ztext");
        return {
          url: `https://www.zhihu.com/question/${question}/answer/${answer}`,
          author: text(".AuthorInfo-name .UserLink-link", item) || text(".AuthorInfo-name", item),
          body: body ? blockText(body) : "",
        };
      },
      favorites: {
        // Every collection of yours is listed at /collections/mine (checked 2026-12).
        start: "https://www.zhihu.com/collections/mine",
        named: "知乎收藏夹",
        how: "点开一个收藏夹",
        isPage: () => /\/collection\//.test(location.pathname),
        item: ".ContentItem",
        link: "a[href*='/answer/'], a[href*='/p/']",
        title: ".ContentItem-title",
        folder: () => text(".CollectionDetailPageHeader-title") || "知乎收藏夹",
        // A collection shows 20 entries a page with numbered pages (checked
        // 2026-12); without this the scan stopped at the first 20.
        next: () =>
          Array.from(document.querySelectorAll(".PaginationButton-next, .Pagination button"))
            .find((node) => /下一页/.test(node.textContent || "") && !node.disabled) || null,
        back: () =>
          Array.from(document.querySelectorAll(".Pagination button"))
            .find((node) => (node.textContent || "").trim() === "1" && !node.disabled) || null,
      },
    },
    {
      name: "xiaohongshu",
      label: "小红书",
      kind: "post",
      // Outside mainland China xiaohongshu.com redirects to rednote.com,
      // the same app under another name (checked 2026-12).
      hosts: ["xiaohongshu.com", "rednote.com"],
      // A note opened from a profile (its 收藏 tab included) keeps the
      // profile in its path: /user/profile/<user>/<note>.
      isDetail: () =>
        /\/(explore|discovery\/item)\//.test(location.pathname) ||
        /^\/user\/profile\/[0-9a-f]+\/[0-9a-f]+/.test(location.pathname),
      // /search_result and /search_result_ai; the site encodes the words twice.
      searched: () => {
        const query = typedInto(/^\/search_result/, "keyword")();
        try {
          return decodeURIComponent(query);
        } catch (error) {
          return query; // once after all, with a % in it
        }
      },
      // A note without a title only has og:title, which carries the site name.
      title: () =>
        firstText("#detail-title", ".note-content .title") ||
        meta("og:title").replace(/\s*-\s*(小红书|rednote)$/i, ""),
      author: () => firstText(".author-wrapper .username", ".author .name"),
      // Topics are links inside the description (a#hash-tag, checked 2026-12).
      tags: () => texts("#detail-desc a.tag, .note-content .desc a.tag", { hash: true }),
      body: () => firstText("#detail-desc", ".note-content .desc") || readGeneric(),
      // The star swaps its sprite: <use href="…#collect"> until saved, then
      // "…#collected" (checked 2026-12); savedState reads that both ways.
      saveButtons: [".collect-wrapper", "[class*='collect']"],
      favorites: {
        // A profile page shows notes by default; only its 收藏 tab is a
        // favourites list worth scanning. The side bar's 我 links to your own
        // profile, and ?tab=fav opens that tab directly (checked 2026-12).
        start: "https://www.xiaohongshu.com/explore",
        named: "小红书收藏",
        via: () => {
          const me = [...document.querySelectorAll("a[href*='/user/profile/']")]
            .find((link) => (link.textContent || "").trim() === "我");
          const path = me ? new URL(me.href, location.href).pathname : "";
          return path && !/\/user\/profile\//.test(location.pathname)
            ? `${location.origin}${path}?tab=fav` : "";
        },
        isPage: () =>
          /\/user\/profile\//.test(location.pathname) &&
          (/[?&]tab=fav/.test(location.search) ||
            [...document.querySelectorAll("[class*='tab'][class*='active']")].some((el) =>
              el.textContent.trim().startsWith("收藏"))),
        // Every profile tab stays in the DOM as a slide; the inactive ones are
        // squashed to height 0. Without this the scan also took the user's
        // own notes (checked 2026-12).
        scope: () =>
          Array.from(document.querySelectorAll(".tab-content-item"))
            .find((panel) => panel.getBoundingClientRect().height > 1) || null,
        item: "section.note-item",
        link: "a.cover",
        title: ".title span",
        folder: () => "小红书收藏",
      },
    },
    {
      name: "wechat",
      label: "微信公众号",
      kind: "post",
      hosts: ["mp.weixin.qq.com"],
      isDetail: () => location.pathname.startsWith("/s"),
      title: () => firstText("#activity-name", "h1.rich_media_title") || meta("og:title"),
      author: () => firstText("#js_name", ".rich_media_meta_nickname"),
      body: () => {
        const node = document.querySelector("#js_content");
        return node ? blockText(node) : readGeneric();
      },
    },
    {
      name: "juejin",
      label: "掘金",
      kind: "post",
      hosts: ["juejin.cn"],
      isDetail: () => /^\/post\/\d+/.test(location.pathname),
      searched: typedInto(/^\/search$/, "query"),
      title: () => firstText("h1.article-title") || meta("og:title"),
      author: () => firstText(".author-name span", ".author-info-block .username"),
      body: () => {
        const node = document.querySelector(".markdown-body, #article-root");
        return node ? blockText(node) : readGeneric();
      },
      // The floating panel's 收藏 button (checked 2026-12). `[class*='collect']`
      // also matched the collection picker it opens, so every click in the
      // picker re-captured the page.
      saveButtons: [".article-suspended-panel .panel-btn:has(.icon-collect)"],
      // It opens 选择收藏集; the button turns .active only once a collection is
      // ticked and 确定 pressed, which takes a person well over the default
      // three seconds (checked 2026-12, when such saves were being missed).
      saved: () => activeState(".article-suspended-panel .panel-btn:has(.icon-collect)"),
      saveWaitMs: PICKER_WAIT_MS,
    },
    {
      name: "csdn",
      label: "CSDN",
      kind: "post",
      hosts: ["blog.csdn.net"],
      isDetail: () => /\/article\/details\//.test(location.pathname),
      title: () => firstText("h1.title-article") || meta("og:title"),
      author: () =>
        firstText(".income-author__name", ".simple-sticky-userbar__name",
                  ".follow-nickName", ".user-info .name"),
      body: () => {
        const node = document.querySelector("#content_views, #article_content");
        return node ? blockText(node) : readGeneric();
      },
      // The right-hand rail's 收藏 (checked 2026-12). It opens 添加收藏夹; the
      // rail button turns .active only once a folder's 收藏 is pressed. Without
      // reading that, the state looked unknown and the picker opening alone
      // captured the page, even when it was then closed.
      saveButtons: ["#sidebar-collect"],
      saved: () => activeState("#sidebar-collect"),
      saveWaitMs: PICKER_WAIT_MS,
    },
    {
      name: "jianshu",
      label: "简书",
      kind: "post",
      hosts: ["jianshu.com"],
      isDetail: () => /^\/p\//.test(location.pathname),
      searched: typedInto(/^\/search$/, "q"),
      // The page's class names are hashed and change between builds.
      title: () => meta("og:title") || firstText("article h1", "h1"),
      // The author is the first named profile link after the title; the nav
      // bar's own avatar link comes before it and has no text (checked 2026-12).
      author: () => {
        const heading = document.querySelector("h1");
        const links = Array.from(document.querySelectorAll("a[href^='/u/']"))
          .filter((node) => (node.textContent || "").trim());
        // 4 is Node.DOCUMENT_POSITION_FOLLOWING.
        const after = heading ? links.find((node) => heading.compareDocumentPosition(node) & 4) : null;
        return ((after || links[0])?.textContent || "").trim();
      },
      body: () => readGeneric(),
      // In the … menu of the bar at the bottom; 已收藏 once saved (checked
      // 2026-12). Its class says "active" under the mouse, saved or not.
      saveButtons: ["li.ant-dropdown-menu-item"],
      saveLabel: "收藏文章",
    },
    {
      name: "weibo",
      label: "微博",
      kind: "post",
      hosts: ["weibo.com", "m.weibo.cn"],
      isDetail: () => /\/(detail|status)\//.test(location.pathname) ||
                      /^\/\d+\/\w+$/.test(location.pathname),
      // Class names are CSS-module hashes (`_wbtext_gy36w_45` in 2026-12, was
      // `detail_wbtext_4CRf9`): match the stable part, not the hash.
      title: () => (firstText("[class*='_wbtext_']", "[class*='detail_wbtext']", ".weibo-text") ||
                    document.title).slice(0, 120),
      author: () => firstText("article header [class*='_name_']", "[class*='head_name']", ".username"),
      body: () =>
        firstText("[class*='_wbtext_']", "[class*='detail_wbtext']", ".weibo-text") || readGeneric(),
      searched: () => (location.hostname === "s.weibo.com"
        ? typedInto(/^\/(weibo|realtime|hot|article|video|pic)\/?$/, "q", /#/g)() : ""),
      saveButtons: [WEIBO_MENU_ITEM, WEIBO_FOUND_ITEM],
      saveLabel: "收藏",
      savedItem: weiboPost,
    },
    {
      name: "reddit",
      label: "Reddit",
      kind: "post",
      hosts: ["reddit.com"],
      isDetail: () => /\/comments\//.test(location.pathname),
      title: () => firstText("h1[slot=title]", "h1") || meta("og:title"),
      author: () => attr("shreddit-post", "author"),
      tags: () => [attr("shreddit-post", "subreddit-name")].filter(Boolean),
      // An image or link post has no text body; the rest of <shreddit-post>
      // is "转到 r/…", the age and the author (checked 2026-12). So such a
      // post is its title, and only old.reddit.com falls back to the page.
      noGeneric: true,
      body: () => {
        const node = document.querySelector("div[slot=text-body]");
        if (node) return blockText(node);
        if (document.querySelector("shreddit-post")) return "";
        const old = document.querySelector(".thing.link .usertext-body");
        return (old && blockText(old)) || readGeneric();
      },
    },
    {
      name: "stackoverflow",
      label: "Stack Overflow",
      kind: "post",
      hosts: ["stackoverflow.com", "stackexchange.com", "superuser.com", "serverfault.com"],
      isDetail: () => /^\/questions\/\d+/.test(location.pathname),
      title: () => firstText("h1 a.question-hyperlink", "#question-header h1"),
      // The asker; an edit adds a second signature before it (checked 2026-12).
      author: () => firstText("#question .post-signature.owner .user-details a"),
      tags: () => texts("#question .post-tag", { limit: 10 }),
      body: () => {
        const blocks = Array.from(document.querySelectorAll(".js-post-body"))
          .slice(0, 3)
          .map(blockText)
          .filter(Boolean);
        return blocks.join("\n") || readGeneric();
      },
    },
    {
      name: "x",
      label: "X / Twitter",
      kind: "post",
      hosts: ["twitter.com", "x.com"],
      isDetail: () => /\/status\/\d+/.test(location.pathname),
      searched: typedInto(/^\/search$/, "q", /(^|\s)-?[a-z_]+:\S*/gi),
      // The rest of the page is the keyboard-shortcut notice, replies and trends.
      noGeneric: true,
      // A post's page also shows the thread above it and replies below, so
      // read the focused post (article[tabindex=-1]) only. A long-form Article
      // shows its whole text there, under its own title (checked 2026-12).
      // The tab is titled before the post is drawn: a post's page is read once
      // the post is there, not filed under the tab title alone.
      drawn: () => !/\/status\/\d+/.test(location.pathname) || Boolean(xFocused()),
      title: () => (xPostText(1) ||
        firstText("article[tabindex='-1'] [data-testid='twitter-article-title']") ||
        document.title.replace(/\s*\/\s*X$/, "").replace(/^.+? on X: "([\s\S]*)"$/, "$1")).slice(0, 120),
      // The display name, else the handle in the address (checked 2026-12).
      author: () => firstText("article[tabindex='-1'] [data-testid='User-Name'] a") ||
        (xFocused() ? xAuthor(xFocused()) : "") || location.pathname.split("/")[1] || "",
      tags: () => {
        const old = texts("article[tabindex='-1'] [data-testid=tweetText] a[href^='/hashtag/']", { limit: 10, hash: true });
        return old.length || !document.querySelector(X_FOCUSED) ? old : xTags(document.querySelector(X_FOCUSED));
      },
      body: () => {
        // A long-form Article's own page: [data-article-part] title and body
        // in the new layout, twitterArticleRichTextView in the old.
        const longform = document.querySelector(`${X_FOCUSED} [data-article-part='body']`) ||
          document.querySelector("article[tabindex='-1'] [data-testid='twitterArticleRichTextView']");
        const heading = text(`${X_FOCUSED} [data-article-part='title']`);
        return [xPostText(5), heading, longform ? blockText(longform) : ""].filter(Boolean).join("\n");
      },
      // The new layout's bookmark is one button whose aria-pressed flips; the
      // old one became data-testid=removeBookmark once bookmarked, so
      // un-bookmarking never matched it (checked 2026-12). A bookmark
      // anywhere, a timeline or a reply under a post, saves the post it sits in.
      saveButtons: ["[data-engagement-action='bookmark'] button", "[data-testid='bookmark']"],
      // The post a page is about is read as the page: a long-form Article's
      // whole text is only there.
      savedItem: (button) => {
        const post = button.closest(X_POST);
        return post && !post.matches("article[tabindex='-1']") ? xPost(post) : null;
      },
      // Read from the post the click was on, while it is still on the page.
      saved: (button) => {
        if (button?.isConnected) xClicked = button.closest(X_POST) || button.closest("article");
        const post = xClicked?.isConnected ? xClicked : xFocused();
        const pressed = post?.querySelector("[data-engagement-action='bookmark'] button[aria-pressed]")
          ?.getAttribute("aria-pressed");
        if (pressed === "true" || pressed === "false") return pressed === "true";
        return post?.querySelector("[data-testid='removeBookmark']") ? true
          : post?.querySelector("[data-testid='bookmark']") ? false
            : null;
      },
      favorites: {
        start: "https://x.com/i/bookmarks",
        named: "X 书签",
        // Bookmarks are the first tab of 历史 / History at /i/history now, beside
        // Likes at /i/history/likes; /i/bookmarks redirects there, and a Premium
        // account's folders keep /i/bookmarks/<id> (checked 2026-12). The list
        // is virtual: a post leaves the page once scrolled past.
        isPage: () => /^\/i\/(?:history\/?$|bookmarks(?:\/|$))/.test(location.pathname),
        scope: () => document.querySelector("[data-testid='primaryColumn']") || document.querySelector("main"),
        item: X_POST,
        link: "a[href*='/status/']:has(time), a[href*='/status/'][data-base-ui-tooltip-trigger]",
        title: (row) => xPost(row)?.title || "",
        // The post's text comes along, so a scanned bookmark is not just a title.
        row: (row) => {
          const post = xPost(row);
          return post ? { url: post.url, author: post.author, text: post.body, tags: post.tags } : {};
        },
        folder: () => "X 书签",
      },
    },
    {
      name: "medium",
      label: "Medium",
      kind: "post",
      hosts: ["medium.com"],
      isDetail: () => /\/[^/]+-[0-9a-f]{8,}$/.test(location.pathname),
      searched: typedInto(/^\/search(\/|$)/, "q"),
      title: () => firstText("h1") || meta("og:title"),
      author: () => meta("author") || firstText("[data-testid='authorName']"),
      // Topics are listed above and below the story.
      tags: () => texts("article a[href*='/tag/']", { limit: 10 }),
      // The story's own paragraphs carry data-selectable-paragraph; the rest
      // of <article> is highlights, claps, the member banner and the byline
      // (checked 2026-12).
      body: () => {
        const paragraphs = Array.from(document.querySelectorAll("article [data-selectable-paragraph]"))
          .map((node) => (node.textContent || "").trim())
          .filter(Boolean);
        if (paragraphs.length) return paragraphs.join("\n");
        const node = document.querySelector("article");
        return node ? blockText(node) : readGeneric();
      },
      saveButtons: [MEDIUM_SAVE],
      savedItem: mediumCard,
      savesPage: (button) => !button.closest(MEDIUM_CARD),
      saved: (button) => {
        const icon = button.querySelector("path")?.getAttribute("d") || "";
        return /^M17\.5 1\.25/.test(icon) ? false : /^M7\.5 3\.75/.test(icon) ? true : null;
      },
    },
  ];

  /** The recipe for a hostname, or a generic post recipe if we have none. */
  function recipeFor(hostname = location.hostname) {
    const host = hostname.replace(/^www\./, "");
    for (const recipe of RECIPES) {
      if (recipe.hosts.some((h) => host === h || host.endsWith(`.${h}`))) return recipe;
    }
    return GENERIC;
  }

  const GENERIC = {
    name: "",
    label: "网页",
    kind: "post",
    hosts: [],
    // Any page the user deliberately asked to save counts as a detail page;
    // this recipe is only ever reached through the toolbar button.
    isDetail: () => true,
    title: () => meta("og:title") || document.title,
    author: () => meta("author") || meta("article:author"),
    body: () => readGeneric(),
  };

  /** Read the current page through a recipe, falling back field by field. */
  /**
   * A PDF or image opened in the browser's own viewer has no <title> and no
   * readable DOM; its file name is the only handle a search can find it by.
   */
  function fileTitle() {
    const type = String(document.contentType || "text/html");
    if (!/pdf|^image\/|^video\/|^audio\/|^text\/plain/i.test(type)) return "";
    const last = String(location.pathname || "").split("/").filter(Boolean).pop() || "";
    let name = last;
    try {
      name = decodeURIComponent(last);
    } catch (error) {
      name = last;
    }
    return name.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim();
  }

  function readPage(recipe = recipeFor()) {
    const pick = (fn, fallback = "") => {
      try {
        return (fn ? fn() : "") || fallback;
      } catch (error) {
        return fallback;
      }
    };
    // Not drawn yet: no title, and the tab title must not stand in for one.
    const waiting = Boolean(recipe.drawn) && !pick(recipe.drawn, false);
    const body = waiting ? "" : pick(recipe.body, "") || (recipe.noGeneric ? "" : readGeneric());
    return {
      url: pick(recipe.url) || location.href,
      source: recipe.name || "",
      media_kind: recipe.kind || "post",
      title: waiting ? "" : cut(pick(recipe.title, document.title) || fileTitle(), 300),
      author: cut(pick(recipe.author), 120),
      text: recipe.kind === "video" ? "" : cut(body, 60000),
      // For a video the description is metadata, not content; for a post the
      // body already carries the prose, so the excerpt is only a preview.
      excerpt: cut(recipe.kind === "video" ? body : cut(body, 600), 4000),
      thumbnail: pick(recipe.thumbnail, meta("og:image")),
      tags: (() => {
        try {
          return recipe.tags ? recipe.tags() : [];
        } catch (error) {
          return [];
        }
      })(),
    };
  }

  /**
   * The page as captured by a click on `button`: the page itself, unless the
   * recipe says the button saves one item among several on it.
   */
  function readSaved(recipe, button, opener = null, pinned = undefined) {
    const page = readPage(recipe);
    let own = pinned ?? null;
    try {
      if (pinned === undefined) own = recipe.savedItem && button ? recipe.savedItem(button, opener) : null;
    } catch (error) {
      own = null;
    }
    if (!own) return page;
    const body = String(own.body || "");
    return {
      ...page,
      url: own.url || page.url,
      // A post in a timeline is not the page it sits on: its own title, tags
      // and picture, never the page's.
      title: cut(own.title || page.title, 300),
      author: cut(own.author || page.author, 120),
      // An answer that is all pictures has no text; never borrow the page's.
      text: page.media_kind === "video" ? "" : cut(body, 60000),
      excerpt: cut(body, 600),
      tags: own.tags || page.tags,
      thumbnail: own.thumbnail ?? page.thumbnail,
    };
  }

  // ------------------------------------------------------------- save clicks
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // A state word in the control's own class. "fav" alone is not one: it names
  // the control (Bilibili's is "video-fav" whether or not the video is saved).
  const ACTIVE = /(^|[\s_-])(active|selected|checked|on|liked|collected|faved|favou?rited)([\s_-]|$)/i;
  // Some controls only swap their icon: Xiaohongshu's star is <use
  // href="…#collect"> until saved, then "…#collected" (the sprite file may or
  // may not be spelled out before the #).
  const ICON_ON = /#[\w-]*?(collected|liked|favou?rited|faved)$/i;
  const ICON_OFF = /#[\w-]*?(collect|like|favou?rite|fav)$/i;

  /** aria-pressed / aria-checked on the element itself: true, false or null. */
  function ariaState(element) {
    const value = element.getAttribute?.("aria-pressed") ?? element.getAttribute?.("aria-checked");
    return value === "true" ? true : value === "false" ? false : null;
  }

  const controlSized = (element) => {
    const box = element.getBoundingClientRect();
    return box.width <= 260 && box.height <= 96;
  };

  /**
   * What a bookmark control says about itself: true (saved), false (not
   * saved), or null when it exposes nothing readable. Only the control is
   * read, never the page around it: a layout wrapper's "active" says nothing
   * about the bookmark (Xiaohongshu's whole note sits in "ai-layout-active").
   */
  function savedState(element) {
    const use = element.querySelector?.("svg use");
    const icon = use ? use.getAttribute("href") || use.getAttribute("xlink:href") || "" : "";
    if (ICON_ON.test(icon)) return true;
    if (ICON_OFF.test(icon)) return false;
    for (let el = element; el && el !== document.body; el = el.parentElement) {
      if (el !== element && !controlSized(el)) break;
      const aria = ariaState(el);
      if (aria !== null) return aria;
      if (typeof el.className === "string" && ACTIVE.test(el.className)) return true;
    }
    return null;
  }

  /**
   * What a click on one of the recipe's save buttons is, from the button
   * alone: true (a save, its words say so), false (not one), or null, when
   * only what happens next can tell (clickSaved).
   */
  function clickMeans(recipe, button) {
    if (recipe.saveLabel) return oneLine(button.textContent) === recipe.saveLabel;
    return recipe.isSave && !recipe.isSave(button) ? false : null;
  }

  /**
   * Did a click on a bookmark control save the item? Resolves true or false.
   *
   *   read       () => true | false | null, the item's saved state now
   *   before     that state as the click landed, before the site handled it
   *   toggle     the control's own aria-pressed/checked at that moment
   *   waitMs     how long the site may take; a folder picker waits for 确定
   *   stillHere  () => false once the page has moved on, or a newer click
   *              has taken over
   *
   * Sites toggle one control both ways, and capturing on un-save would add
   * the thing the user just threw away, so an item already saved is never
   * captured. A switch that was off is being switched on, whatever it shows
   * afterwards (YouTube's sheet closes before updating). Otherwise watch for
   * the state to turn on. With nothing readable at all, capture: a spurious
   * save is one click to delete, a missed one is invisible.
   */
  async function clickSaved({ read, before, toggle = null, waitMs = 3000, stepMs = 150,
                              stillHere = () => true }) {
    if (before === true) return false;
    if (toggle === false) return true;
    let seen = before;
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline) {
      await sleep(stepMs);
      if (!stillHere()) return false;
      const now = read();
      if (now === true) return true;
      if (now !== null) seen = now;
    }
    return seen === null;
  }

  /**
   * Walk a favourites folder and collect `{ url, title, folder }` per entry.
   *
   * Lists come in two shapes: feeds that grow as you scroll (YouTube, Zhihu,
   * Xiaohongshu) and numbered pages (Bilibili, Zhihu collections). Many feeds
   * are also virtual: only the cards near the viewport exist in the DOM
   * (Xiaohongshu keeps about a dozen). So the scan walks down a screen at a
   * time, collecting as it goes, rather than jumping to the bottom past cards
   * that are never rendered. At the bottom, a numbered list turns to its next
   * page straight away; a feed gets a moment to load more and two nudges in
   * case it only loads on a fresh scroll. After a page turn the scan waits
   * for the list to change; a page that does not turn ends the scan rather
   * than looping on it. Some apps (Douyin) never scroll the window at all and
   * grow a panel inside it instead; the scan then walks that panel.
   *
   * It takes the whole folder wherever you were in it: first back to page one
   * (`back` is the button that leads there, or one page closer), then up to
   * the top, since a virtual list has dropped the cards above you.
   *
   * These are single-page apps, so you can walk off to another page while the
   * scan runs, and a home feed has the same cards as the folder. The scan ends
   * there, with `left` true: what it has is the folder's, the feed is not.
   */
  async function scanFolder(spec, options = {}) {
    const {
      onProgress = () => {},
      maxRounds = 3000,
      stepMs = 250,
      // A list that loads slowly names its own wait (Douyin takes over a second).
      settleMs = spec.settleMs ?? 700,
      pageTimeoutMs = 8000,
    } = options;
    const folder = typeof spec.folder === "function" ? spec.folder() : spec.folder || "";
    const seen = new Map();
    const onList = () => {
      try {
        return Boolean(spec.isPage());
      } catch (error) {
        return false;
      }
    };
    const watched = typeof spec.isPage === "function" && onList();
    /** Off the folder's page, and not just for the moment a list takes to redraw. */
    const gone = async () => {
      if (!watched || onList()) return false;
      await sleep(settleMs);
      return !onList();
    };
    const root = () => (typeof spec.scope === "function" && spec.scope()) || document;
    const firstHref = () =>
      root().querySelector(spec.item)?.querySelector(spec.link)?.href || "";
    const collect = () => {
      for (const node of root().querySelectorAll(spec.item)) {
        const anchor = node.querySelector(spec.link);
        const href = anchor?.href;
        if (!href || seen.has(href)) continue;
        const title = (
          (typeof spec.title === "function" ? spec.title(node, anchor)
            : spec.title ? node.querySelector(spec.title)?.textContent
              : anchor.textContent) || ""
        ).trim();
        if (spec.skip && spec.skip(title)) continue;
        let more = {};
        try {
          more = (spec.row && spec.row(node, anchor)) || {};
        } catch (error) {
          more = {};
        }
        seen.set(href, { url: href, ...more, title: title.slice(0, 300), folder });
      }
    };
    // The window, or the nearest panel around the list that scrolls on its own
    // when the window has nothing to scroll.
    const panel = () => {
      if (document.documentElement.scrollHeight > window.innerHeight + 4) return null;
      let node = root() === document ? root().querySelector(spec.item) : root();
      for (; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
        const overflow = typeof getComputedStyle === "function" ? getComputedStyle(node).overflowY : "";
        if (/auto|scroll/.test(overflow || "") && node.scrollHeight > node.clientHeight + 4) return node;
      }
      return null;
    };
    const height = () => panel()?.scrollHeight ?? document.documentElement.scrollHeight;
    const atBottom = () => {
      const box = panel();
      return box
        ? box.scrollTop + box.clientHeight >= box.scrollHeight - 4
        : window.scrollY + window.innerHeight >= height() - 4;
    };
    const scrollBy = (dy) => {
      const box = panel();
      if (box) box.scrollTop += dy;
      else window.scrollBy(0, dy);
    };
    const scrollToEnd = () => {
      const box = panel();
      if (box) box.scrollTop = box.scrollHeight;
      else window.scrollTo(0, height());
    };
    const viewport = () => panel()?.clientHeight || window.innerHeight;

    /** Press a paging button and wait for the list to change; false if it never does. */
    const turn = async (button) => {
      const was = firstHref();
      // Some lists empty themselves while the next page loads; an empty list
      // has not turned yet, and pressing again then would skip a page.
      const turned = () => {
        const now = firstHref();
        return Boolean(now) && now !== was;
      };
      button.click();
      const deadline = Date.now() + pageTimeoutMs;
      while (Date.now() < deadline && !turned()) await sleep(200);
      if (!turned()) return false;
      await sleep(stepMs);
      return true;
    };
    for (let hop = 0; hop < maxRounds; hop += 1) {
      const back = typeof spec.back === "function" ? spec.back() : null;
      if (!back) break;
      onProgress(0, 1);
      if (!(await turn(back))) break;
    }
    const box = panel();
    if (box ? box.scrollTop > 0 : window.scrollY > 0) {
      if (box) box.scrollTop = 0;
      else window.scrollTo(0, 0);
      await sleep(stepMs);
    }

    let idle = 0;
    let pages = 1;
    let left = false;
    for (let round = 0; round < maxRounds; round += 1) {
      left = await gone();
      if (left) break;
      collect();
      onProgress(seen.size, pages);
      if (!atBottom()) {
        scrollBy(Math.max(200, Math.round(viewport() * 0.8)));
        await sleep(stepMs);
        continue;
      }
      const before = height();
      await sleep(settleMs);
      if (height() !== before) {
        idle = 0;
        continue;
      }
      idle += 1;
      // A numbered list does not grow at the bottom: turn the page at once.
      const next = typeof spec.next === "function" ? spec.next() : null;
      if (!next && idle < 3) {
        // Back off half a screen and return: a loader watching for a scroll
        // event, or for its sentinel to come into view, sees a fresh one.
        scrollBy(-Math.round(viewport() / 2));
        await sleep(stepMs);
        scrollToEnd();
        continue;
      }
      if (!next || !(await turn(next))) break;
      pages += 1;
      idle = 0;
    }
    left = left || (await gone());
    if (!left) collect();
    return { items: [...seen.values()], pages, left };
  }

  /** True while a read still shows the previous page's title and text. */
  function staleRead(prev, context, key) {
    return Boolean(prev && prev.key !== key && prev.title === context.title &&
                   prev.description === context.description);
  }

  self.ChekhovsGunRecipes = {
    staleRead,
    RECIPES, GENERIC, recipeFor, readPage, readSaved, readGeneric, blockText, cut, scanFolder,
    ariaState, savedState, clickMeans, clickSaved,
  };
})();
