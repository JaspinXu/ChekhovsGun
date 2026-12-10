# 宣传片

75 秒，1920×1080，30 fps，英文旁白。成片在 `docs/assets/film/`：`chekhovsgun-en.mp4`、烧了中文字幕的
`chekhovsgun-zh.mp4`，以及 README 用的两张封面。字幕文件在 `subtitles/`（中英各一份 SRT）。

结构跟着产品名里的「契诃夫之枪」走：开场是收藏了就再没打开过的收藏夹；舞台上挂在墙上的书签「响了」，接片名；
然后三幕：照常收藏（第一幕）、在浏览器里给每一段建索引（第二幕）、几周后卡片弹出来、一键跳到那一秒（第三幕），
再讲帖子高亮、AI 讲解和「没有相关就不出声」，最后是片尾。每句话都对得上 README 里写的功能。

## 怎么做的

- 画面是一个网页（`film/index.html` + `film.js`）：`window.__render(t)` 按时间直接画出任意一帧，不依赖上一帧，
  所以可以多进程并行截图。`render.mjs` 用本机 Chrome（playwright-core）逐帧截图，`mix.py` 混音，ffmpeg 编码。
  `lib.js` 是通用的动画和排版工具（和 Cowait 的宣传片共用一份写法）。
- 卡片和「已收进 ChekhovsGun」提示是扩展自己的：渲染时从 `extension/content.js` 读出 `const CSS`，放进 shadow root，
  标记和 `render()` 一致。卡片样式改了，重渲一遍片子就跟着变。网站页面是示意画的，不模仿任何网站的外观。
- 剪辑点都落在音乐的小节线上（104 BPM，一小节 2.30768 秒）；片尾从音乐第 52 小节接到最后一个和弦自然衰减完。
- 旁白：Kokoro-82M 的 af_heart 音色，`voice/tts.py voice/lines.json voice/` 生成，并用 faster-whisper 听写核对。
  台词按发音拼写（"Billy Billy"、"act one"），字幕用正常写法。混音时人声统一到 -11.5 dB RMS，
  说话时音乐压低 8 dB，整片响度 -14 LUFS。
- 舞台插画 `film/stage.jpg` 由 Codex（gpt-image）生成。

## 重渲

音乐不进仓库：从 Pixabay 下载「Inspiring Happy Acoustic Folk」（Stockaudios，
<https://pixabay.com/music/folk-inspiring-happy-acoustic-folk-639677/>，Pixabay Content License），
存成 `promo/music/inspiring-happy-acoustic-folk.mp3`。需要 Node、Python（numpy、scipy）、ffmpeg 和本机 Chrome；
playwright-core 取 npx 缓存里最新的一版（没有就先 `npx playwright-core --version`）。

```bash
node promo/render.mjs --out <帧目录> --every 15 --audit      # 每 0.5 秒一帧，检查文字有没有出安全区
node promo/render.mjs --out <帧目录> --mp4 <母版.mp4>        # 整片 + 混音（约 1 分钟）
```

网页版（小于 10 MB）和烧中文字幕的版本：

```bash
ffmpeg -i <母版.mp4> -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/assets/film/chekhovsgun-en.mp4
# 中文版：字幕放成一行，贴着画面下沿（不挡卡片）
ffmpeg -i <母版.mp4> -vf "subtitles=<单行中文.srt>:force_style='FontName=Microsoft YaHei,FontSize=10,Bold=1,BorderStyle=3,Outline=2.5,Shadow=0,MarginV=4,OutlineColour=&H60201810,BackColour=&H60201810'" \
  -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart docs/assets/film/chekhovsgun-zh.mp4
```

改了功能或文案，旁白、`film.js` 里的画面和 `subtitles/` 要一起改；README 里的说法变了，片子里对应的那句也要核对。
