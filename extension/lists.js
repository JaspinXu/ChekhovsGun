/* The sites' own lists of your favourites.
 *
 * Scrolling a favourites page gives titles, one folder at a time, and never the
 * day you saved them. The list behind that page has the intro (or the whole
 * post), the author and the day, for every folder you have. It is asked for the
 * way the page itself asks: with your own sign-in, one request at a time, and
 * only when you press 导入 or 收进 ChekhovsGun.
 *
 * Bilibili, Zhihu and GitHub answer (checked 2026-12). 小红书, 抖音 and TikTok
 * want such a request signed by the page's script, and YouTube wants a token:
 * those are scrolled, and so is a site here that stops answering (`scanFolder`
 * in recipes.js).
 *
 * Runs in the library page, and beside content.js in the sites' own pages.
 */
(() => {
  "use strict";

  const PAUSE_MS = 250; // between two requests
  const REST = 8; // pauses before the one more try a hiccup gets
  const SLICE = 10; // saves handed over at a time: each is read by the model, and the count should move
  const TIMEOUT_MS = 20000;
  const { blockText, cut } = self.ChekhovsGunRecipes;

  const signedOut = () => Object.assign(new Error("signed out"), { signedOut: true });

  /**
   * One request at a time, a breath apart. Anything but an answer throws, after
   * one more try where it may be a hiccup (the network, a busy server): a long
   * list is a hundred requests. A site that refuses is not asked twice.
   */
  function asker(fetchImpl, pauseMs) {
    let last = 0;
    const ask = async (url, init, pauses) => {
      const wait = last + pauseMs * pauses - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        return await fetchImpl(url, { credentials: "include", signal: AbortSignal.timeout(TIMEOUT_MS), ...init });
      } finally {
        last = Date.now();
      }
    };
    return async (url, init = {}) => {
      let response = await ask(url, init, 1).catch(() => null);
      if (!response || response.status === 429 || response.status >= 500) response = await ask(url, init, REST);
      if (response.status === 401) throw signedOut();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response;
    };
  }

  const page = (html) => new DOMParser().parseFromString(html, "text/html");
  const seconds = (iso) => Math.floor(Date.parse(iso) / 1000) || 0;
  /** Deleted ones are still counted on the folder and left out of its list. */
  function* missing(n, total) {
    if (n > 0) yield { rows: [], seen: n, gone: n, total };
  }

  // ------------------------------------------------------------------- B 站
  const BILI = "https://api.bilibili.com/x";

  async function* bilibili(ask, folder) {
    const json = async (path) => {
      const body = await (await ask(BILI + path)).json();
      if (body.code === -101) throw signedOut();
      if (body.code !== 0) throw new Error(`bilibili ${body.code}`);
      return body.data;
    };
    let folders = [{ id: folder }];
    let total = 0;
    if (!folder) {
      const me = await json("/web-interface/nav");
      folders = (await json(`/v3/fav/folder/created/list-all?up_mid=${me.mid}`))?.list || [];
      total = folders.reduce((sum, one) => sum + (one.media_count || 0), 0);
      yield { rows: [], seen: 0, gone: 0, total };
    }
    for (const { id } of folders) {
      let listed = 0;
      let count = 0;
      for (let number = 1, more = true; more; number += 1) {
        const data = await json(`/v3/fav/resource/list?media_id=${id}&pn=${number}&ps=40&platform=web`);
        const medias = data?.medias || [];
        // type 2 is a video, attr 0 one that can still be watched.
        const rows = medias
          .filter((one) => one.type === 2 && one.attr === 0 && one.bvid)
          .map((one) => ({
            url: `https://www.bilibili.com/video/${one.bvid}`,
            title: cut(one.title, 300),
            author: one.upper?.name || "",
            excerpt: /^[-.。\s]*$/.test(one.intro || "") ? "" : one.intro, // "-": left empty
            thumbnail: String(one.cover || "").replace(/^http:/, "https:"),
            folder: data.info?.title || "",
            saved_at: one.fav_time || 0,
          }));
        listed += medias.length;
        count = data?.info?.media_count || 0;
        yield { rows, seen: medias.length, gone: medias.length - rows.length, total: total || count };
        more = Boolean(data?.has_more);
      }
      yield* missing(count - listed, total || count);
    }
  }

  // ------------------------------------------------------------------- 知乎
  const ZHIHU = "https://www.zhihu.com/api/v4";

  function zhihuRow({ content: one, created }, folder) {
    const body = (Array.isArray(one.content) ? one.content.map((part) => part.content || "") : [one.content || ""])
      .filter((part) => typeof part === "string").map((part) => blockText(page(part).body)).filter(Boolean).join("\n");
    return {
      url: one.url,
      title: cut(one.title || one.question?.title || body.split("\n")[0], 300),
      author: one.author?.name || "",
      text: cut(body, 60000), // as much as a save from the page itself keeps
      excerpt: cut(body, 600),
      folder,
      saved_at: seconds(created),
    };
  }

  async function* zhihu(ask, folder) {
    const json = async (path) => (await ask(ZHIHU + path)).json();
    async function* pages(path) {
      for (let offset = 0, more = true; more; offset += 20) {
        const { data = [], paging } = await json(`${path}?offset=${offset}&limit=20`);
        yield data;
        more = paging?.is_end === false && offset < (paging.totals || 0); // a page can come back empty: all deleted
      }
    }
    const folders = [];
    if (folder) folders.push((await json(`/collections/${folder}`)).collection);
    else for await (const some of pages(`/people/${(await json("/me")).url_token}/collections`)) folders.push(...some);
    const total = folders.reduce((sum, one) => sum + (one.item_count || 0), 0);
    yield { rows: [], seen: 0, gone: 0, total };
    for (const { id, title, item_count: count } of folders) {
      let listed = 0;
      for await (const entries of pages(`/collections/${id}/items`)) {
        const rows = entries.filter((entry) => /^https:\/\/([\w-]+\.)?zhihu\.com\//.test(entry.content?.url || ""))
          .map((entry) => zhihuRow(entry, title)).filter((row) => row.title);
        listed += entries.length;
        yield { rows, seen: entries.length, gone: entries.length - rows.length, total };
      }
      yield* missing((count || 0) - listed, total);
    }
  }

  // ----------------------------------------------------------------- GitHub
  async function* github(ask, login) {
    let who = login;
    if (!who) {
      // Signed out, this address lands on the sign-in form, whose tag is empty.
      const html = await (await ask("https://github.com/stars")).text();
      who = page(html).querySelector("meta[name='user-login']")?.content || "";
      if (!who) throw signedOut();
    }
    for (let number = 1, more = true; more; number += 1) {
      // Stars are public, and so is this address: no sign-in goes with it.
      const stars = await (await ask(`https://api.github.com/users/${who}/starred?per_page=100&page=${number}`, {
        credentials: "omit", headers: { Accept: "application/vnd.github.star+json" },
      })).json();
      const rows = stars.map(({ starred_at: at, repo }) => ({
        url: repo.html_url,
        // The same "owner/repo: description" the repository's own page is titled.
        title: cut(repo.description ? `${repo.full_name}: ${repo.description.replace(/\s+/g, " ").trim()}` : repo.full_name, 300),
        author: repo.owner?.login || "",
        tags: (repo.topics || []).slice(0, 20),
        folder: "GitHub Stars",
        saved_at: seconds(at),
      }));
      yield { rows, seen: rows.length, gone: 0, total: 0 };
      more = stars.length === 100;
    }
    // Stars on private repositories are not in it. Your own page shows them, without the day.
    const { item, link, title, folder } = self.ChekhovsGunRecipes.RECIPES.find((one) => one.name === "github").favorites;
    for (let next = `https://github.com/${who}?tab=stars&type=private`; next;) {
      const shown = page(await (await ask(next)).text());
      const rows = [...shown.querySelectorAll(`#user-starred-repos ${item}`)]
        .map((row) => [row, row.querySelector(link)]).filter(([, a]) => a)
        .map(([row, a]) => ({ url: new URL(a.getAttribute("href"), "https://github.com").href, title: cut(title(row, a), 300), folder: folder() }));
      yield { rows, seen: rows.length, gone: 0, total: 0 };
      next = [...shown.querySelectorAll("#user-starred-repos a")].find((a) => a.textContent.trim() === "Next")?.getAttribute("href");
      if (next) next = new URL(next, "https://github.com").href;
    }
  }

  // `here`: the folder the page shows, as `read` takes it; "" where the list
  // cannot be named (a filtered view, someone's 合集) and has to be scrolled.
  const query = () => new URLSearchParams(location.search);
  const LISTS = {
    bilibili: { read: bilibili, here: () => (/^\d+$/.test(query().get("fid") || "") && (query().get("ftype") || "create") === "create" ? query().get("fid") : "") },
    zhihu: { read: zhihu, here: () => (location.pathname.match(/^\/collection\/(\d+)/) || [])[1] || "" },
    github: { read: github, here: () => ([...query().keys()].join() === "tab" ? (location.pathname.match(/^\/([\w-]+)\/?$/) || [])[1] || "" : "") },
  };

  /** Counts of a list being taken in; `last` is the worker's latest answer. */
  const NOTHING = { added: 0, updated: 0, skipped: 0, failed: 0, gone: 0, seen: 0, total: 0, last: {} };

  self.ChekhovsGunLists = {
    /** Whether this site answers with a list at all. */
    has: (name) => Object.hasOwn(LISTS, name),
    here: (name) => (Object.hasOwn(LISTS, name) ? LISTS[name].here() : ""),
    /**
     * Walk a site's list: `{ rows, seen, gone, total }` per answer. `rows` are
     * ready for `captureBatch`, `seen` counts everything listed, `gone` what of
     * it cannot be kept (deleted, or not a video), `total` what the site says
     * there is (0: it does not say). `folder` is one folder's id; "" walks all
     * of yours. Throws with `signedOut` set when the site does not know you.
     */
    read: (name, { folder = "", fetchImpl = (...args) => fetch(...args), pauseMs = PAUSE_MS } = {}) =>
      LISTS[name].read(asker(fetchImpl, pauseMs), folder),
    /**
     * A site's list into the library, page by page: `save` takes rows and
     * answers with the worker's counts, `onProgress` hears the running ones.
     * What went in before an error stays in, and the error carries the counts.
     */
    async collect(name, { save, onProgress = () => {}, ...options }) {
      const count = { ...NOTHING };
      const met = new Set(); // a video can sit in several folders
      try {
        for await (const { rows, seen, gone, total } of self.ChekhovsGunLists.read(name, options)) {
          const before = count.seen;
          count.total = total;
          onProgress(count);
          const fresh = rows.filter((row) => !met.has(row.url) && met.add(row.url));
          for (let at = 0; at < fresh.length; at += SLICE) {
            const slice = fresh.slice(at, at + SLICE);
            count.last = await save(slice);
            if (!count.last || count.last.ok === false) throw new Error(count.last?.error || "");
            for (const key of ["added", "updated", "skipped", "failed"]) count[key] += count.last[key] || 0;
            count.seen += slice.length;
            onProgress(count);
          }
          count.seen = before + seen;
          count.gone += gone;
          onProgress(count);
        }
        return count;
      } catch (error) {
        throw Object.assign(error, { count });
      }
    },
  };
})();
