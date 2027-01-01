# 宣传片

75 秒，1920×1080，30 fps，英文旁白。成片在 `docs/assets/film/`：`chekhovsgun-en.mp4` 和烧了中文字幕的 `chekhovsgun-zh.mp4`，README 直接链过去。
字幕文件在 `subtitles/`（中英各一份 SRT）。

结构跟着产品名里的「契诃夫之枪」走：开场是收藏了就再没打开过的收藏夹；一页剧本，第一幕墙上挂着枪，第三幕它响了，接片名；
然后三幕：照常收藏（第一幕）、在浏览器里给每一段建索引（第二幕）、几周后卡片弹出来、一键跳到那一秒（第三幕），
再讲帖子高亮、AI 讲解和「没有相关就不出声」，最后是片尾。每句话都对得上 README 里写的功能。

## 怎么做的

- 画面是一个网页（`film/index.html`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，所以可以多进程并行截图。
  `lib.js` 是动画和排版的小工具，`kit.js` 是产品自己的零件，`film.js` 是九场戏，`film.css` 是样式。`render.mjs` 用本机 Chrome（playwright-core）逐帧截图，`mix.py` 混音，ffmpeg 编码。
- **能用真东西就不画。** 卡片和「已收进 ChekhovsGun」提示在渲染时从 `extension/content.js` 读出 `const CSS`，放进 shadow root，标记和 `render()` 一致，英文从 `extension/i18n.js` 查，缺一句就报错；
  平台标志来自 `extension/marks.js`；视频画面和缩略图是官网的 `site/img/*.svg`；最后一场的散点图读 `site/scores.js`，就是评测集的 144 页。样式、文案和数据改了，重渲一遍片子就跟着变；
  标记（类名、多一个元素）改了要同步改 `kit.js` 的 `cardHtml` / `toastHtml`。网站页面是示意画的，不模仿任何网站的外观。
- **画风和产品一套**（2027-01-01 重做，原来是日出的海和童书舞台）：纸白底、墨色字、细线，琥珀色是荧光笔，只划重点（标题里写成 `*要划的词*`）。
- 剪辑点都落在音乐的小节线上（104 BPM，一小节 2.30768 秒）；片尾从音乐第 52 小节接到最后一个和弦自然衰减完。
- 旁白：Kokoro-82M 的 af_heart 音色，`voice/tts.py voice/lines.json voice/` 生成，并用 faster-whisper 听写核对。
  Kokoro 不装在常用的 Python 环境里，单独建一个（2026-12-11 在 Python 3.13 上实测过）：
  `uv venv --python 3.13 <目录>`，再 `uv pip install --python <目录>/Scripts/python.exe kokoro soundfile faster-whisper "av<19" pip`，
  然后 `<目录>/Scripts/python promo/voice/tts.py promo/voice/lines.json promo/voice [句子编号…]`。`av<19` 是因为 faster-whisper 1.2.1
  还在用 PyAV 19 删掉的参数（`metadata_errors`），听写会直接报错；`pip` 是给 misaki 第一次运行时装 spaCy 的英文模型用的。
  台词按发音拼写（"Billy Billy"、"act one"），字幕用正常写法。混音时人声统一到 -11.5 dB RMS，说话时音乐压低 8 dB，整片响度 -14 LUFS。

## 重渲

音乐不进仓库：从 Pixabay 下载「Inspiring Happy Acoustic Folk」（Stockaudios，
<https://pixabay.com/music/folk-inspiring-happy-acoustic-folk-639677/>，Pixabay Content License），
存成 `promo/music/inspiring-happy-acoustic-folk.mp3`。需要 Node、Python（numpy、scipy）、ffmpeg 和本机 Chrome；
playwright-core 取 npx 缓存里最新的一版（没有就先 `npx playwright-core --version`）。

```bash
node promo/render.mjs --out <帧目录> --every 15 --audit      # 每 0.5 秒一帧，检查文字有没有出安全区
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4>        # 整片 + 混音（约 1 分钟）
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4> --audio docs/assets/film/chekhovsgun-en.mp4   # 只改了画面：沿用成片的声音，不用下音乐
```

网页版（小于 10 MB）和烧中文字幕的版本（沿用旧声音时把 `-c:a aac -b:a 128k` 换成 `-c:a copy`，免得再压一遍）：

```bash
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/assets/film/chekhovsgun-en.mp4
# 中文版：字幕放成一行，贴着画面下沿（不挡卡片）
ffmpeg -i <母版.mp4> -vf "subtitles=<单行中文.srt>:force_style='FontName=Microsoft YaHei,FontSize=10,Bold=1,BorderStyle=3,Outline=2.5,Shadow=0,MarginV=4,OutlineColour=&H302D1B0F,BackColour=&H302D1B0F'" \
  -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/assets/film/chekhovsgun-zh.mp4
```

改了功能或文案，旁白、`film.js` 里的画面和 `subtitles/` 要一起改；README 里的说法变了，片子里对应的那句也要核对。
