# 宣传片

一支片子，中英两版，约一分半，1920×1080，30 fps，各有自己的旁白、字幕和界面语言。成片在 `site/film/`（`zh.mp4`、`en.mp4` 和两张封面），
官网的「一分半，看一遍它怎么用」按页面语言放其中一个，两个 README 都链到那里。中文版同一个文件发 B 站和抖音，英文版发 YouTube，**不另做别的版本**。

第一句就说清这是什么、能干什么：「契诃夫之枪是一个浏览器扩展，它记下你在网上收藏过的东西，以后刷到相关内容时，提醒你：这个你收藏过」。
然后是为什么需要它（860 条收藏）→ 点网站自己的收藏 → 三个月后卡片弹出来 → 跳到讲这件事的那一秒 → 自己去搜视频里说过的话 →
什么时候不该弹（144 页的评测）→ 全在浏览器里 → 名字的来历 → 支持哪些网站、去哪装。

## 语气

用户看过前一版说「太短促，没有开头一句话讲明白产品的基本功能，且很多地方有点太兴奋造作了」。所以：

- 旁白像平时说话，每句之间有真的停顿，不卖关子，不用感叹的语气；画面全部淡入淡出，不弹跳、不砸字、数字不狂跳，声音只剩鼠标点击和卡片出来时很轻的一声。
- 说了就停住让人看：评测那张图底下的一行字至少留三秒。
- 每句话都对得上 README 里写的功能，只能搜 B 站字幕这种限制写在画面上。

## 怎么做的

- 画面是一个网页（`film/index.html`，英文加 `?lang=en`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，所以可以多进程并行截图。
  `lib.js` 是动画的小工具，`kit.js` 是产品自己的零件，`film.js` 是每一场戏。`render.mjs` 用本机 Chrome 逐帧截图，`mix.py` 混音，ffmpeg 编码。
- **能用真东西就不画。** 卡片和提示在渲染时从 `extension/content.js` 读出 `const CSS`，标记和 `render()` 一致，英文从 `extension/i18n.js` 查，缺一句就报错；平台标志来自 `extension/marks.js`；
  散点图读 `site/scores.js`，就是评测集的 144 页；收藏库搜字幕那段是真扩展逐键截的图（`library.py` → `library/`，收藏是编的）。网站页面是示意画的，不模仿任何网站的外观。
- **画面跟着旁白走。** `voice/lines.json` 是字幕，`voice/times.py` 听录音、量出每个字什么时候说，写进 `film/voice.<语言>.js`；`film.js` 里的时刻都从它算（`said("a7", "55")`），换一句录音不用手调。
- 旁白：中文是即梦的 seed_audio 1.5（参考音色），「契诃夫」写成「契喝夫」才念对；英文是 ElevenLabs v4 的 David。`voice/even.py` 去掉开头的静音、把过长的停顿收到上限、把停顿里的吸气声静音，不剪词尾。
- 配乐 `music/calm.mp3` 是 arseniiv 的「s piano loop」（Freesound 241862，CC0），音效是 Kenney 的 Interface Sounds（CC0），所以都在仓库里。整片 -14 LUFS。
- 发之前让 Gemini（`agy`）把整片看完、听完，当第一次看到的观众挑毛病，挑出来的逐条对过画面再改。

## 重渲

需要 Node、Python（numpy、scipy）、ffmpeg 和本机 Chrome；playwright-core 取 npx 缓存里最新的一版，或用 `PLAYWRIGHT=<目录>` 指定。

```bash
node promo/render.mjs --out <帧目录> --every 60 [--lang en]                # 每两秒一帧，先看一遍
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4> [--lang en]          # 整片，一两分钟
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -color_range tv -c:a aac -b:a 128k -movflags +faststart site/film/zh.mp4

python promo/voice/even.py <录音目录> promo/voice/zh 0.55 1.1              # 换了录音才需要；英文是 0.75 1.0 0.5
python promo/voice/times.py zh                                             # 要 faster-whisper
uv run --no-project --with playwright==1.66.0 python promo/library.py <空目录>   # 收藏库的样子变了才需要，出的 PNG 转成 webp
```

封面是 `film/cover.html`（`?w=1920&h=1080&lang=zh`，4:3 用 1440×1080），根目录要同时能取到 `promo/` 和仓库根。

改了卡片、功能、数字或 README 的说法，旁白、`film.js` 和 `voice/lines.json` 要一起改。
