# 宣传片

75 秒，1920×1080，30 fps，英文旁白（另有中文配音的竖屏版，见最后一节）。成片在 `docs/assets/film/`：`chekhovsgun-en.mp4` 和烧了中文字幕的
`chekhovsgun-zh.mp4`，README 直接链过去。字幕文件在 `subtitles/`（中英各一份 SRT）。

结构跟着产品名里的「契诃夫之枪」走：开场是收藏了就再没打开过的收藏夹；舞台上挂在墙上的书签「响了」，接片名；
然后三幕：照常收藏（第一幕）、在浏览器里给每一段建索引（第二幕）、几周后卡片弹出来、一键跳到那一秒（第三幕），
再讲帖子高亮、AI 讲解和「没有相关就不出声」，最后是片尾。每句话都对得上 README 里写的功能。

## 怎么做的

- 画面是一个网页（`film/index.html` + `film.js`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，
  所以可以多进程并行截图。`render.mjs` 用本机 Chrome（playwright-core）逐帧截图，`mix.py` 混音，ffmpeg 编码。
  `lib.js` 是通用的动画和排版工具（和 Cowait 的宣传片共用一份写法）。
- 卡片和「已收进 ChekhovsGun」提示是扩展自己的：渲染时从 `extension/content.js` 读出 `const CSS`，放进 shadow root，
  标记和 `render()` 一致。小契用 `extension/gull.js`，英文版卡片上的字从 `extension/i18n.js` 查，缺一句就报错。
  样式和文案改了，重渲一遍片子就跟着变；标记（类名、多一个元素）改了要同步改 `film.js` 的 `cardHtml` / `toastHtml`。网站页面是示意画的，不模仿任何网站的外观。
- 剪辑点都落在音乐的小节线上（104 BPM，一小节 2.30768 秒）；片尾从音乐第 52 小节接到最后一个和弦自然衰减完。
- 旁白：Kokoro-82M 的 af_heart 音色，`voice/tts.py voice/lines.json voice/` 生成，并用 faster-whisper 听写核对。
  Kokoro 不装在常用的 Python 环境里，单独建一个（2026-12-11 在 Python 3.13 上实测过）：
  `uv venv --python 3.13 <目录>`，再 `uv pip install --python <目录>/Scripts/python.exe kokoro soundfile faster-whisper "av<19" pip`，
  然后 `<目录>/Scripts/python promo/voice/tts.py promo/voice/lines.json promo/voice [句子编号…]`。`av<19` 是因为 faster-whisper 1.2.1
  还在用 PyAV 19 删掉的参数（`metadata_errors`），听写会直接报错；`pip` 是给 misaki 第一次运行时装 spaCy 的英文模型用的。
  台词按发音拼写（"Billy Billy"、"act one"），字幕用正常写法。混音时人声统一到 -11.5 dB RMS，
  说话时音乐压低 8 dB，整片响度 -14 LUFS。
- 舞台插画 `film/stage.jpg` 由 Codex（gpt-image）以站上的小契为参考画的（2026-12-24 换成日出配色）；火花从书签的缺口（图上 (768, 645)）飞出来，换图要重新量这个点。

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
ffmpeg -i <母版.mp4> -vf "subtitles=<单行中文.srt>:force_style='FontName=Microsoft YaHei,FontSize=10,Bold=1,BorderStyle=3,Outline=2.5,Shadow=0,MarginV=4,OutlineColour=&H603B2812,BackColour=&H603B2812'" \
  -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/assets/film/chekhovsgun-zh.mp4
```

改了功能或文案，旁白、`film.js` 里的画面和 `subtitles/` 要一起改；README 里的说法变了，片子里对应的那句也要核对。

## 中文竖屏版（抖音、小红书、B 站）

同一条时间线还能渲出中文配音的竖屏版：1080×1920，一个文件原样发抖音、小红书和 B 站（前两个竖屏是原生的，
B 站手机端点开是竖屏全屏）。成片、各平台的封面和发布文案放在仓库外：发布用的东西不进仓库。

- **一条时间线，两个版本。** `render.mjs --cut zh` 给网页加 `?cut=zh`；`lib.js` 的 `L(英, 中)` 选文字，`F(横, 竖)` 选布局里的数值。
  英文的数值原样保留，英文片一帧不变：改了 `lib.js` 或 `film.js` 之后用 `--at` 抽几帧，和 `docs/assets/film/chekhovsgun-en.mp4` 的同一帧比 PSNR
  （40 dB 以上就只是压缩的差别）。
- **旁白**：edge-tts 的 zh-CN-XiaoxiaoNeural（微软在线服务，只发台词文本）。`python promo/voice/zh.py [key…]` 生成
  `voice/zh/<key>.mp3` 和 `voice/zh/timing.json`（每个词的起止时间）。画面用 `sayAt(台词, 词)` 对到说出某个词的那一刻，
  字幕由 `cuesFrom` 按标点、再按离中间最近的词边界切成每条最多 14 个字（拉丁字母算半个）。改台词只要重跑 `zh.py`，
  画面跟着词走，不用手调时间。听写核对用 faster-whisper；它把同音字和英文词听错是识别的问题，拿不准时用 MFCC + DTW
  把这句和几种读法的合成音比一比。产品名念「契诃夫之枪」，屏幕上写 ChekhovsGun。片子里不出现抖音、小红书、B 站的名字：三个平台都发，别家平台的名字会被当成站外引流；举例只用 YouTube、知乎、GitHub、掘金、CSDN，“也支持本平台”写进各平台自己的文案。
- **字体**：思源黑体（Noto Sans SC，SIL OFL 1.1，`film/fonts/OFL.txt`），由 `python promo/fonts.py` 从 `C:/Windows/Fonts` 子集化成 woff2，
  只留片子用到的字；改了中文文案要重跑。`@font-face` 只覆盖中日韩区段（`unicode-range`），英文片里的 ⎿ ✻ 这类符号仍走原来的字体。
  不用微软雅黑（方正的字，商用要授权）。
- **安全区**：竖屏里的文字只放在 x 60–1020、y 220–1460，并避开右边 x ≥ 950、y 840–1460：上面是顶部标签栏，下面是标题和文案，
  右边是抖音、小红书点赞那一列按钮。字幕在 y 1350 附近。`--audit` 逐帧查出界的文字。
- **封面**：`--cover WxH` 只渲 `cover` 那一场。1080×1920 给抖音（主页网格只显示中间 3:4，所以内容放在正中）、1080×1440 给小红书、
  1920×1080 和 1280×960 给 B 站。
- **AI 标识**：成片的 mp4 `comment` 元数据写明旁白是合成语音、舞台插画是 AI 画的；上传时还要在平台上勾选 AI 声明
  （《人工智能生成合成内容标识办法》）。

```bash
pip install edge-tts fonttools brotli
python promo/voice/zh.py                                           # 中文旁白 + 词的时间
python promo/fonts.py                                              # 中文字体子集
node promo/render.mjs --cut zh --out <帧目录> --every 15 --audit
node promo/render.mjs --cut zh --out <帧目录> --mp4 <成片.mp4> --crf 17
node promo/render.mjs --cut zh --cover 1080x1440 --png <封面.png> --out <临时目录>
```
