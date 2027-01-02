"""The library page searching what is said in a video, photographed from the real extension, key by key.
   uv run --no-project --with playwright==1.66.0 python library.py <empty folder for the throwaway profile>   -> library/<lang>-NN.png + steps.json"""
import json, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
HERE = Path(__file__).resolve().parent; EXT = HERE.parent / "extension"; W, H = 760, 480
T = {
 "zh": {"q": "除以根号", "lines": [[700, "先看每个词的三个向量"], [740, "分数就是点积，Query 对 Key"], [751, "维度越高，点积越大"], [758, "所以要除以根号 d"], [826, "softmax 把分数变成权重"], [832, "再按权重把 Value 加起来"]],
  "items": [["注意力机制图解：Q、K、V 是怎么算出来的", "茶歇算法课"], ["睡前十分钟拉伸", "慢慢动"], ["一张图看懂 softmax 温度", "概率茶馆"], ["二十分钟番茄牛腩", "厨房小白"], ["位置编码为什么用正弦", "波形笔记"], ["租房避坑清单", "搬了八次家"], ["过拟合：验证集什么时候拐弯", "调参日记"]], "folder": "默认收藏夹"},
 "en": {"q": "divide by root", "lines": [[700, "First, the three vectors of every word."], [740, "The score is a dot product, query against key."], [751, "The more dimensions, the larger it gets,"], [758, "so we divide by root d."], [826, "Softmax turns the scores into weights,"], [832, "and the weights add up the values."]],
  "items": [["Attention, illustrated: where Q, K and V come from", "Tea Break ML"], ["A ten-minute stretch before bed", "Slow Moves"], ["Softmax temperature in one plot", "Odds & Ends"], ["Tomato beef in twenty minutes", "Kitchen Beginner"], ["Why positional encoding uses sines", "Waveform Notes"], ["What to check before you rent", "Moved Eight Times"], ["Overfitting: when validation turns", "Tuning Diary"]], "folder": "Favourites"}}
steps = {}
with sync_playwright() as p:
    c = p.chromium.launch_persistent_context(sys.argv[1], headless=True, channel="chromium", viewport={"width": W, "height": H}, device_scale_factor=2, locale="zh-CN", args=[f"--disable-extensions-except={EXT}", f"--load-extension={EXT}"])
    sw = c.service_workers[0] if c.service_workers else c.wait_for_event("serviceworker"); root = f"chrome-extension://{sw.url.split('/')[2]}/library.html"; time.sleep(2)
    for lang, d in T.items():
        sw.evaluate("l => chrome.storage.sync.set({ language: l })", lang); pg = c.new_page(); pg.goto(root); time.sleep(.6)
        send = lambda m: pg.evaluate("m => new Promise(r => chrome.runtime.sendMessage(m, r))", m)
        for it in send({"type": "library"})["items"]: send({"type": "remove", "itemId": it["id"]})
        now = time.time()
        send({"type": "captureBatch", "payload": {"origin": "scan", "items": [{"url": f"https://www.bilibili.com/video/BV1Ex4y1{'Zh' if lang == 'zh' else 'En'}{i:01d}", "source": "bilibili", "title": t, "author": a, "folder": d["folder"], "excerpt": t + "。" + a, "saved_at": now - (95 if i == 0 else 20 + i * 23) * 86400} for i, (t, a) in enumerate(d["items"])]}})
        ids = [it["id"] for it in sorted(send({"type": "library"})["items"], key=lambda x: x["title"])]; print(lang, len(ids))
        pg.evaluate("""async ([lines, title]) => { const db = await new Promise(r => { const q = indexedDB.open('chekhovsgun'); q.onsuccess = () => r(q.result) }); const items = await new Promise(r => { const q = db.transaction('items').objectStore('items').getAll(); q.onsuccess = () => r(q.result) });
          const tx = db.transaction('said', 'readwrite'); for (const it of items) { const own = it.title === title, text = own ? lines.map(l => l[1]).join(' ') : '—————————'; let at = 0; tx.objectStore('said').put({ id: it.id, at: 1, passages: [{ kind: 'transcript', text, start: own ? lines[0][0] : 1, lines: own ? lines.map(([s, x]) => { const o = [at, s]; at += x.length + 1; return o; }) : [] }] }); } await new Promise(r => tx.oncomplete = r); }""", [d["lines"], d["items"][0][0]])
        for it in send({"type": "library"})["items"]: pass
        pg.goto(root); pg.wait_for_selector("#list .item"); pg.add_style_tag(content="#revisit,#welcome,.tools,footer,#notice,#said{display:none!important}*{caret-color:transparent!important;transition:none!important}"); time.sleep(.5)
        shot = lambda n: pg.screenshot(path=str(HERE / "library" / f"{lang}-{n:02d}.png"))
        n = 0; shot(n); pg.focus("#filter")
        for ch in d["q"]: pg.keyboard.type(ch); n += 1; shot(n)
        pg.wait_for_selector("#list .item .quote mark"); time.sleep(.4); n += 1; shot(n)
        box = lambda s: pg.evaluate("s => { const q = document.querySelector(s).getBoundingClientRect(); return [q.left, q.top, q.width, q.height] }", s)
        steps[lang] = {"n": n, "quote": box("#list .item .quote"), "jump": box("#list .item .actions a"), "field": box("#filter"), "text": pg.inner_text("#list")[:160]}; pg.close()
    c.close()
json.dump({"w": W, "h": H, **steps}, open(HERE / "library" / "steps.json", "w", encoding="utf-8"), ensure_ascii=False); print(json.dumps(steps, ensure_ascii=False))
