# 测试时踩过的坑

测扩展、Windows 版 exe 和真实浏览器之前先看一遍。稳定规则在 [AGENTS.md](../AGENTS.md)，这里只记测试环境的事。

- Windows 版 exe 是 windowed 构建，双击启动时没有 stdout / stderr。从终端或 Bash 工具直接起它会继承句柄，
  测不出这类问题；要用 PowerShell 的 `Start-Process`（Release 工作流就这么测）。onefile 是两个进程，
  收尾用 `taskkill /T`。日志在数据目录的 `chekhovsgun.log`。
- 用 Playwright 加载扩展、覆盖文件后直接重启浏览器，Chrome 可能继续跑**旧版 service worker**，
  而 `getManifest().version` 已经显示新版本。验证升级时，要发一条只有新版才认识的消息来确认后台版本。
- 用命令行 `--load-extension` 再启动一次，Chrome 报的是 `install`，不是 `update`：靠更新事件做的事（搬旧数据）这样测不出来。要测旧库升级：先装旧版跑一遍，换文件，删掉配置目录里的 `Default/Service Worker`（数据库留着）再启动。
- 后台标签页里 CSS 动画不走帧，下拉框量出来是 0 高，截一次图才推进。
- 重建索引靠每分钟一次的 alarm，第一次触发要等约 60 秒；测覆盖率时等够时间再下结论。
- 截图 / 可访问性环境在仓库外（Playwright Chromium + 未打包扩展 + 仿站页面）。想连着看多张卡片，
  要把设置里的冷却设为 0：跨页面 5 分钟一张的间隔也跟着放开。在 Playwright 里调
  `chrome.runtime.reload()` 不稳定（扩展页会崩），验升级注入靠单元测试。
- 知乎对无头浏览器的匿名访问返回 JSON 反爬页；B 站对海外访问会把视频地址改成 `/zh-Hans/video/…`。
- 在用户自己的浏览器里换扩展代码：CDP 连上扩展的 service worker，先 `self.__cgDbg='old'` 再
  `chrome.runtime.reload()`，确认新 worker 没有这个标记才算换好；重载会关掉扩展自己的页面。
- 自动化工具（browser-use 等）会给标签页标题加标记；抖音视频页 HTML 里没有 `<title>`，标记会被读成标题、不弹卡。
  测卡片时从扩展的 service worker 用 `chrome.tabs.update` 打开页面，看 `chrome.storage.session` 的 `shots` / `explanations`。
- 在真实浏览器里测 AI 讲解：密钥只放在本机只听 127.0.0.1 的转发进程里，浏览器设置填占位符；测完删 `llmReview`、
  扩展数据库 `said` 表里的测试行，交还 127.0.0.1 权限。
- 自动化点击前别用 `scrollIntoView`：抖音的播放器会跟着动，第一下点空；B 站的工具栏在页面脚本加载完之前点了没反应。
  核对有没有收进来要按人的速度点：选择框开着超过两分钟再选，扩展已经不等了（`PICKER_WAIT_MS`），不是漏收。
- 菜单项、按钮在鼠标底下会多一个类名（简书的 `…-item-active`），用脚本 `element.click()` 测不出来，要用真的鼠标事件（CDP `Input.dispatchMouseEvent`）。
- TikTok 用 CDP 直接打开视频地址会被拦成 403；从主页网格点开（弹层模式）或在推荐流里测。X 的书签页在 `/i/history`。
- 抖音、TikTok 的标签页在后台不渲染；Edge 的「睡眠标签页」会冻结后台标签页，`executeScript` 卡住，
  重载扩展时的注入也落空。先激活标签页、刷新页面，再读。
- 在本机跑 Release 里的 exe：照 `release.yml` 的冒烟测试设 `CHEKHOVSGUN_HOME`（临时目录）、`CHEKHOVSGUN_PORT`、`BROWSER=where.exe`（不弹浏览器），
  看 `/healthz` 的版本号，再按 PID `taskkill /T` 收尾。托盘和仪表盘用同一张图，在 `/icon.png`。
- Playwright 报缺浏览器：固定成本机有的版本（`--with playwright==1.66.0`），或用 `channel="msedge"`。
