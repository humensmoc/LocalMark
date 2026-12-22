# LocalMark 项目演进

按实际版本记录项目从本地网页摘录工具到分类、标注管理工具的演进。首次回溯整理：2026-09-21（Asia/Shanghai）。后续每个用户回合按 [AGENTS.md](AGENTS.md) 更新。

## 阅读说明

- 当前核对版本：**0.4.16**。package、lock 顶层/根包及 public/dist manifest 一致，构建版本为 0.4.16。重新加载扩展并刷新网页后应核对侧栏底部版本 0.4.16；本地验证不代表用户当前页面已更新。
- 早期使用 `1.0.0`—`1.0.10`，2026-09-17 明确尚未正式发布，纠正为 `0.1.10`，之后使用 `0.x.y`。以下保留真实旧编号，按演进时间倒序，而非按主版本数值排序。
- 历史依据为 Codex 对话、当前仓库 Git 历史及 [TESTING.md](TESTING.md)。下文“历史验证”仅转述当时记录，本次建档没有重新运行产品测试。对话来源编号见文末。
- `0.2.9`、`0.2.18` 是可确认的中间构建；`0.2.19` 已交付卡片调整，但翻译功能最终以 `0.2.21` 整合交付。不能把版本递增次数等同于独立发布次数。
- 每版写明实际改动、验证和限制。无插件功能改动的讨论、文档调整与排查，在当前版本的“会话补充”中按回合追加；待办不计作已实现功能。

## 0.4 系列：全媒介闭环与文档版本化

### 0.4.16 · 2026-12-22 · 网页高亮支持扩展/调整范围：重叠选区一键并入原高亮 + 端点拖动把手

- 需求：用户画完高亮常发现差两个字，只能删掉重画。先给出三版可交互 mockup（A 拖动端点、B 重叠即合并、C 浮窗微调），用户选定 A+B 组合实施。
- 改动：
  - 新增 `src/mark-resize.ts`：高亮跨度合并（`markSpan`）、重叠/相邻判断与并集（`touchingUnion` / `extensionCandidate`，选区完全落在高亮内部不算扩展）、端点改写（`resizeRange`，反向或为空时拒绝）、按坐标取文本光标（`caretAt`，忽略自身浮层）。
  - `src/anchors.ts`：`Painter` 新增只读 `exactRanges(id)`。
  - `src/content.tsx`：
    - B：新选区与已有文本高亮重叠或首尾相接时，浮窗顶部出现「与已有高亮相连 · 扩展原高亮」，页面用绿色虚线预览并集；点击后按原高亮 id 改写锚点并立即保存，保留原颜色与批注（新输入的批注追加到原批注后）。直接点色块仍照常新建一条。重新绑定和分享视图不触发。
    - A：编辑已有文本高亮时，首尾显示拖动把手，按字吸附，可扩展也可收缩、可跨段落；拖动中隐藏原高亮并以 `wc-draft-resize` 预览，松手后浮窗显示「范围已调整：…」与「还原」，需点保存才写入。拖动结束后吞掉页面上随之而来的那一次 click，避免误开/误关浮窗。
    - 点击高亮打开的编辑浮窗改为出现在高亮最后一行下方，避免盖住终点把手。
  - 复用既有 `rebind` 保存语义（同 id + `expectedUpdatedAt` / `expectedMark` 并发校验），数据结构无变化。
  - `public/highlights.css` 新增 `wc-draft-resize` / `wc-draft-merge`；`src/ui.css` 新增把手与提示行样式。
- 从 `0.4.15` 递增至 `0.4.16`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.16`；新增 `tests/mark-resize.test.ts`（13 项）；Vitest 45 个文件 358 项通过，`tests/multi-source-reader.test.ts` 仍为既有加载期 `SyntaxError`。新增真浏览器测试 `tests/mark-resize-browser.mjs`（本机需 `LOCALMARK_TEST_BROWSER=chrome`，Playwright 自带 Chromium 版本未安装）：保存缺字高亮 → 重叠选区一键扩展为同一条记录 → 拖终点扩展、还原、再拖起点收缩并保存，均通过，截图在 `test-results/mark-resize/`。`tests/annotation-composer-browser.mjs` 在“保存按钮位于输入框右下角”断言失败，用改动前的 `content.tsx` 构建同样失败，属既有问题。
- 未完成/限制：拖到视口边缘不会自动滚动；触屏未实测；译文分段（沉浸式翻译）高亮的拖动未实测；真实网站未实测。

### 0.4.15 · 2026-12-22 · 「视频」页签只在视频页显示；修复侧边栏连接中切到「视频」页签时整页崩溃

- 需求：用户要求非视频页面的侧边栏不显示「视频」页签。
- 改动（`src/sidepanel.tsx`）：
  - 当前页为 B 站 / YouTube / GDC Vault 视频时才显示「视频」页签；切到非视频页（或页面无法摘录）时，若正停留在「视频」页签则自动回到「当前页面」。切换标签页时侧边栏会先短暂处于“连接中”（页面数据为空），此期间保留「视频」页签，避免刷新同一视频时被踢回「当前页面」。
  - 修复：`videoTarget("")` 对空地址会抛错。0.4.14 中若停留在「视频」页签时侧边栏重新连接（切换/刷新标签页），渲染期调用 `videoTarget(rawUrl)` 会让整个侧边栏崩溃；改为先判空（`onVideoPage`）。本轮开发中新增的判断也曾触发同一错误，已在工作台中发现并修复。
- 从 `0.4.14` 递增至 `0.4.15`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.15`；Vitest 43 个文件 345 项通过，`tests/multi-source-reader.test.ts` 仍为既有加载期 `SyntaxError`。工作台实测：普通网页侧边栏只有「最近网页 / 标签 / 当前页面」三个页签，示例视频页为四个页签，「视频」页签加载 11 段字幕。“停留在视频页签时切到非视频页自动回到当前页面”未能在工作台模拟，未实测。

### 0.4.14 · 2026-12-22 · 侧边栏新增「视频」页签（完整视频字幕面板，全屏时可标记）；撤回 0.4.13 悬浮窗「当前页面」页签

- 需求澄清：用户实际要的是在 Chrome 侧边栏「最近网页 / 标签 / 当前页面」旁增加一个页签，显示与页内视频悬浮窗相同的字幕标记界面；视频全屏时 Chrome 侧边栏仍可见，而页内悬浮窗会被盖住或遮挡画面。0.4.13 把「当前页面」放进悬浮窗是误解，按用户要求去掉，悬浮窗恢复原样。用户选择「完整复刻悬浮窗」，悬浮窗本身保持不变。
- 改动：
  - 新增 `src/video-host.ts`：字幕面板与视频页之间的宿主层。本地宿主即原有行为（直接读写 `<video>`、`document`、`chrome.runtime`）；远程宿主供侧边栏使用：所有扩展消息经视频页内容脚本中转（后台仍以视频标签页为 sender，因此字幕读取、截图 `captureVisibleTab`、`video-save` 来源校验等全部沿用），并每 300ms 轮询页面标题/简介/作者/播放时间、原生字幕变更计数；跳转、关键帧/截图取景与恢复、B 站浏览器端 ASR 上传都由页内代理调用同一份本地实现完成。页内脚本与侧边栏构建版本不一致时提示刷新视频网页。
  - `src/VideoTranscript.tsx`：`Panel` 改为通过 `host` 访问页面与扩展，删除面板内直接的 DOM/播放器访问；`mountVideoTranscript` 安装页内代理并传入本地宿主；新增 `SidePanelVideoTranscript`（独立 Shadow DOM，复用 `video-transcript.css`，主题沿用悬浮窗主题偏好）。只应由页内悬浮窗响应的定向消息（快捷键关键帧、侧栏标注跳转/编辑、`video-seek-time`、打开整理全屏、ASR 上传、实时字幕读取）及 GDC 深链在侧边栏实例中跳过，避免重复执行。
  - `src/sidepanel.tsx` / `src/sidepanel.css`：新增「视频」页签；非视频页显示说明；面板在侧边栏中占满高度。`src/video-transcript.css` 增加 `data-placement="sidepanel"` 布局规则。`src/transcript-async.ts` 的 `transcriptMessage` 支持自定义发送函数。
  - 撤回 0.4.13 的悬浮窗「当前页面」页签（删除 `src/VideoPageMeta.tsx` 及相关样式）；保留 0.4.13 的同步整理稿还原修复（`snapshotToCleanedMarkdown`）。
  - 开发期工作台：`gallery/mock/chrome-bridge.ts` 模拟页内代理协议、版本改用构建版本；`gallery/frames/sidepanel.html?video=1` 打开示例视频页侧边栏。
- 从 `0.4.13` 递增至 `0.4.14`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.14`；新增 `tests/video-host-relay.test.ts`（中转保持消息原样、轮询取得标题与播放时间、页内跳转、旧版页面脚本拒绝中转）；Vitest 43 个文件 345 项通过，`tests/multi-source-reader.test.ts` 仍为既有加载期 `SyntaxError`。工作台实测：侧边栏出现「最近网页 / 标签 / 当前页面 / 视频」四个页签，「视频」页签经中转加载 11 段字幕、标注与批注，占满侧边栏高度；点击 1:37 时间戳后当前句跟随到该段；快速批注保存成功并即时显示；「整理文字版」正常渲染 5 段；页内悬浮窗仍正常加载与跟随（工作台假 `<video>` 无 `readyState`，点击跳转提示“播放器尚未准备好”，与改动前相同）。未在真实 B 站全屏、截图关键帧、GDC Vault 与 YouTube 页面实测。

### 0.4.13 · 2026-12-22 · 视频页内面板新增「当前页面」页签；修复另一设备整理稿显示 == 与批注标记

- 状态更新（2026-12-22）：本版悬浮窗「当前页面」页签属需求误解，已在 `0.4.14` 按用户要求撤回；同步整理稿还原修复保留。

- 需求：用户希望全屏看视频时也能给视频打分、设分类、加标签、写评论（Chrome 侧边栏在全屏时不可见，只有页内字幕面板可见），并要求入口放在面板顶部、与侧边栏「最近网页 / 标签 / 当前页面」同样的页签位置，不放在底部。
- 改动：
  - `src/VideoTranscript.tsx`：面板顶部页签行改为始终显示——有整理稿时为「时间轴字幕 / 整理文字版 / 当前页面」，无整理稿时为「字幕 / 当前页面」。切到「当前页面」时隐藏（不卸载）字幕正文与快捷批注栏，保留滚动位置与监听；Shift+Enter 快捷批注会自动切回字幕页签；整理稿进度条在离开/返回页签时重新计算。
  - 新增 `src/VideoPageMeta.tsx`：评分（5 星 + 清除）、主分类（搜索/新建）、标签（已有标签移除、回车新建、常用标签一键添加）、评论（Ctrl+Enter 保存、放弃修改、他处已更新提示），复用侧边栏同一组 `page-rating` / `page-category` / `page-tag` / `page-comment` 后台消息，数据与侧边栏完全一致。样式独立写入 `src/video-transcript.css`（`.page-meta*`），避免把侧边栏通用 `.row` / `.error` 等规则带进面板 Shadow DOM；全屏模式下居中、加大字号与评论框。
  - 修复跨设备整理稿显示：上传的整理稿以导出快照（含 `==高亮==`、`> [!note]` 批注块和「原字幕摘录与批注」小节）存入 `page.article.markdown`，另一台设备没有本机草稿时直接解析该快照，会在「整理文字版」中显示字面 `==`、`> [!note]` 段落和摘录小节。新增 `snapshotToCleanedMarkdown()`（`src/video-ai.ts`），页内面板与侧边栏工作台（`src/VideoWorkbench.tsx`，含从同步稿重新上传）回退读取同步稿时先还原为纯整理稿；高亮与批注仍由同步的 `page.videoMarks` 渲染。
- 澄清：页内面板「时间轴字幕 / 整理文字版」切换只在存在整理稿（本机草稿或已同步的上传稿）时出现；用户截图中的视频在侧边栏显示「整理：未整理」，因此没有该切换，属预期。
- 从 `0.4.12` 递增至 `0.4.13`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.4.13`；新增 `tests/video-article-snapshot-roundtrip.test.ts`（快照还原后段落与原整理稿一致）；Vitest 42 个文件 343 项通过，`tests/multi-source-reader.test.ts` 仍为既有的加载期 `SyntaxError`。在开发期样式工作台（`gallery/frames/video.html`，假数据）中实测：三个页签正常切换，「当前页面」评分改为 3 星、添加标签、切换分类均成功，面板全屏模式下居中显示，切回「整理文字版」后正文恢复。未在真实 B 站页面与双设备云同步环境中实测。
- 其他：本轮发现前一轮用 Python 文本模式写入导致 `Progression.md`、`package-lock.json`、`src/VideoTranscript.tsx`、`src/VideoWorkbench.tsx` 被改为 CRLF，已恢复为 LF；新增本地 `.claude/launch.json`（工作台预览启动配置）。

### 0.4.12 · 2026-12-14 · 修复侧边栏确认验收后本页问答全部消失

- 原因：用户在侧边栏「当前页面」对 AI 已回复的标注点击「确认验收」后，问答区消失、卡片退回显示「待处理」按钮。排查确认服务端线程已为 `resolved` 且 AI 回复仍在，问题在前端：后台在状态变更后广播 `threads-changed`，侧边栏的消息监听器只在挂载时注册一次（依赖数组为空），闭包中的 `current` 停留在首次渲染时的空值，`loadCurrentThreads()` 取不到页面 id 后执行 `setPageThreads([])`，把本页所有线程清空。追问、重新待处理同样会触发；关闭再打开侧边栏或切换标签页后才恢复。
- 改动（`src/sidepanel.tsx`）：新增 `currentPageIdRef`，每次渲染同步当前页面 id，`loadCurrentThreads` 改读 ref；请求返回时若页面已切换则丢弃结果，避免旧页线程覆盖新页。内容脚本 `src/content.tsx` 已用 `snapshot` ref 取页面 id，无此问题，未改动。
- 从 `0.4.11` 递增至 `0.4.12`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.12`；Vitest 41 个文件 341 项通过，`tests/multi-source-reader.test.ts` 整个文件加载时报 `SyntaxError`（第 7 行 import），在未改动的工作区上同样失败，属既有问题，与本次修复无关。
- 用户实测（2026-12-14）：重新加载扩展后，对 AI 新写回的 Interoperable Context 推文标注点击「确认验收」，问答区保留，用户确认"正常了"。

#### 会话补充

- 2026-12-14 · `ui-redesign-gallery-options`：用户计划整体更新 LocalMark 全部前端页面样式，咨询如何将视频悬浮窗、扩展侧边栏、仪表盘、设置页及网页端各页面集中在有限页面内快速查看，以支持 Mockup 与方案选型。核对源码盘点出全端 7 个核心界面及现有样式分布（`web/src/styles.css` 已有较完整 CSS 变量与亮/暗主题，扩展端 `src/ui.css` 等仍含部分硬编码色值），给出两阶段可落地方案：①轻量本地视觉对比板（单页集中预览多界面 + 多套主题一键切换，用于快速定方向）；②基于现有 Vite + React 的真实组件样式工作台（轻量 Mock `chrome.*` / API + 共享 Design Tokens，改样式即实时热更新并直接落地线上）。状态为待用户选定推进方式、未实施；核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.12`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-14 · `confirm-vite-gallery-and-theme-switch`：用户倾向采用「真实组件 + 内存 Mock 假数据（支持真实交互）」的 Vite 实时样式工作台思路，确认待样式方案拍板后再统一双端 CSS 变量，并询问是否可在真实组件工作台内支持多套视觉方案的快速切换。已解释“不装 Storybook”的含义（直接复用现有 Vite + React 19、零额外重依赖），明确工作台可通过独立覆盖样式表与顶栏 `data-scheme` 切换器在真实可交互组件上瞬时切换 `原版 / 方案 A / 方案 B / 方案 C` 及亮/暗模式，选定后再合并进正式样式并统一变量。状态为待用户确认启动搭建及首批风格方向、未实施；版本源核对均为 `0.4.12`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-14 · `build-dev-design-gallery-base`：按用户要求落地本地开发期「样式工作台（Design Gallery）」底座，不修改 `src/`、`web/` 与 `dist/`：①新增 `gallery/` 目录（`index.html`、`app.tsx`、`gallery.css`、`themes/index.ts`、`mock/fixtures.ts`、`mock/chrome-bridge.ts`、`mock/web-fetch-bridge.ts`、`mock/theme-sync.ts` 与 8 个独立 iframe 入口 `frames/*.html` + `boot-*.ts`），零新增依赖，通过 `scripts/dev-gallery.mjs` 与 `package.json` 的 `dev:gallery` 启动在 `http://localhost:5179/gallery/`；②同屏接入全部 8 个真实可交互界面（扩展侧边栏、视频字幕悬浮窗+模拟播放器、网页划词浮层、仪表盘、设置页、网页端主列表、网页端全文阅读器、公开分享页），支持「总览墙 / 单页 1:1 交互」「扩展端 / 网页端筛选」「暗色 / 亮色」「重置假数据」以及顶部方案即时切换（已内置原版 + 极简精密 / 毛玻璃深色 / 人文编排换色版 3 套初版对照方案）；③已通过本机 Chrome + Playwright 实测 `http://localhost:5179/gallery/`，8 个真实界面全部正常渲染（含视频浮层 Shadow DOM），控制台 `pageerror` 为 0。同步补充了除极简与毛玻璃外的参考大厂风格建议（Anthropic/Readwise 换色人文编排、Linear/Vercel 精密工具风、Notion/Craft 轻盈工作台、Stripe/Figma 清透层次风）。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.12`，本轮仅增开发期样式预览工具，无插件功能改动，未重建 `dist`。
- 2026-12-14 · `deep-precision-scheme-and-gallery-fixes`：根据用户反馈（初版切换差异不明显；保留内容卡片内部排布、其余元素可大胆改造；不必保留原绿色标识色；先深度打磨「极简精密」风格），定位初版差异不明显根因（扩展端 `src/ui.css`/`sidepanel.css`/`dashboard.css`/`settings.css` 大量使用硬编码色值未走 CSS 变量），并完成两项更新：①新增 `gallery/themes/precision.css` 深度重构「方案 A · 极简精密（深度版）」，放弃原绿色、改用 Linear/Vercel 风格的冷电光靛蓝（`#5E6AD2`/`#6E7BF2`）+ 纯中性碳灰/锌白三层明度阶梯 + 1px 精细描边 + 分段式顶栏 Tab + 等宽数字/快捷键样式，同时补齐扩展端亮/暗双模式支持并严格保留卡片内部排布；②顺手修复工作台 Mock 桥接 3 处遗留问题（补齐 `chrome.scripting`、`ping` 返回完整 `PageInfo` 让侧边栏「当前页面」完整渲染；补齐 `video-transcript-ping` 版本校验与移除写死暗色偏好让视频浮层正常加载字幕并支持亮/暗切换）。已通过本机 Chrome Playwright 截屏核对原版与方案 A（暗色/亮色）对比，确认侧边栏、视频字幕浮层、仪表盘与网页端风格统一且差异显著。核对版本源均为 `0.4.12`，本轮仅改开发期 `gallery/`，无插件功能改动，未重建 `dist`。
- 2026-12-14 · `precision-v2-layout-rework`：用户反馈方案 A 看起来「跟没改一样」，要求先分析原因并放开到布局层面重做（仍只改方案 A）。原因分析：①总览墙 iframe 缩放到约 0.5，细线与色差在缩略图里不可见；②v1 只换了色板和描边，布局骨架、间距、字号、卡片外观几乎一致，且卡片本身占屏幕最大面积；③网页端与扩展端有硬编码色值与更高权重选择器，部分绿色（分类徽标、悬浮球）未被覆盖；④v1 的 `dashboard-header nav` 等规则还让仪表盘顶栏换行。v2 重写 `gallery/themes/precision.css`：侧边栏改为左侧图标轨 + 等宽状态栏；仪表盘改为 44px 命令栏顶栏 + 52px 图标轨 + 等宽状态栏；设置页改为左侧粘性标题栏 + 右侧文档式分段；网页端列表改为左侧 200px 筛选列 + 自适应宽网格；去掉卡片发光背景，统一等宽数字、靛蓝强调色；并补齐亮色模式遗留的硬编码深色块。卡片内部排布未改。已用本机 Chrome 1:1 截图核对暗/亮色（侧边栏、仪表盘、设置页、网页列表、阅读器、视频浮层）；亮色下仪表盘卡片摘要文字仍偏淡，待下一轮。版本源均为 `0.4.12`，仅改开发期 `gallery/`，无插件功能改动，未重建 `dist`。
- 2026-12-14 · `commit-and-push-dev-gallery`：按用户要求将当前未完成的开发期样式工作台底座（`gallery/`、`scripts/dev-gallery.mjs`、`package.json` 的 `dev:gallery` 脚本与 `Progression.md` 演进记录）打包为独立提交并推送至 `origin/master`，按明确要求未重建 `dist`。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.12`，本轮无插件功能改动。
- 2026-12-22 · `video-panel-page-meta-and-article-sync-qa`：用户提议在视频页内悬浮字幕面板（全屏可见）中加入侧边栏「当前页面」的评分、分类、标签、评论区，以便全屏时标记视频；并询问在一台设备整理并上传视频文字版后另一台设备是否同步。排查结论：①上传（`VideoWorkbench.uploadDraft`）经 `page-article` 写入页面记录的 `page.article`，该页随云端同步（`HybridCloudSync`，登录云端账号时每分钟 `retry-sync` 闹钟触发）到其他设备；侧边栏工作台与页内面板在无本机草稿时都回退读取 `page.article.markdown`，另一台设备应显示「已整理 / 已同步」并可直接全屏阅读；字幕标注 `page.videoMarks` 同样随页面同步。②本机草稿 `video:draft:<key>`、ASR 字幕缓存 `video:asr:<key>` 只存本机，不同步；未上传的整理稿或另一台设备未登录同一云端账号（仅本地文件夹模式）时不会同步。③页内面板已持有完整 `library` 快照（含 taxonomy），可复用 `PageRating`/`PageCategory`/`PageTags`/`PageComment` 及现有 `page-rating`/`page-category`/`page-tag`/`page-comment` 消息实现，但需把相关样式注入面板 Shadow DOM。状态：功能方案待用户确认、未实施；跨设备同步结论基于代码核对，未实机双设备验证。版本源均为 `0.4.12`，本轮无插件功能改动，未重建 `dist`。

### 0.4.11 · 2026-12-13 · 视频字幕定位与持续跟随快捷键（Mac Ctrl+G / Win Alt+G）

- 原因：用户高频使用视频字幕面板「定位当前播放字幕」功能，并确认采用「Mac `Ctrl+G` / Windows `Alt+G` + 路径 A（页面级 `keydown`/`keyup` 监听）」方案，保留与定位按钮一致的点按立即定位、长按 1 秒开启/退出持续居中跟随手感。
- 新增与改动：
  - **页面级定位/跟随快捷键（`src/VideoTranscript.tsx`）**：
    - 新增 `isMacPlatform`、`isLocateShortcutDown`、`isLocateShortcutRelease` 与 `LOCATE_HOLD_MS = 1000`；在字幕面板展开且有字幕时，于捕获阶段监听 `keydown`/`keyup` 与 `window.blur`（输入框/可编辑区域与 IME 组合态自动跳过）。
    - 点按立即调用 `locatePlaybackCue`（同时兼容「时间轴字幕」与「整理文字版」）；长按 1 秒复用 `startLocateHold` 同步驱动按钮 1 秒进度环动画、切换 `following` 持续居中模式，并弹出轻提示（「已开启持续居中跟随」/「已退出持续居中跟随」）。
    - 定位按钮 `aria-keyshortcuts` 与悬浮提示文案同步展示当前平台键位（`Ctrl+G` / `Alt+G`）。
  - **设置页快捷键展示（`src/settings.tsx`）**：在「快捷键」列表补充「定位 / 跟随当前字幕」条目，按当前系统展示 `Ctrl+G` 或 `Alt+G` 并注明点按/长按与输入框跳过规则。
  - **测试（`tests/video-shortcut-toast.test.ts`）**：新增 4 项单测，覆盖平台判定、Mac `Ctrl+G` / Win `Alt+G` 精确匹配及冲突键/IME 拦截、松开键位识别。
- 从 `0.4.10` 递增至 `0.4.11`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：Vitest **42 个文件、345 项全部通过**；`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.11`。
- 未验证：用户需手动在 `chrome://extensions` 重新加载扩展并刷新视频网页与设置页，核对侧边栏底部及视频浮层版本号为 `v0.4.11` 后现场验证 `Ctrl+G`（Mac）/ `Alt+G`（Win）点按定位与长按 1 秒切换持续跟随效果。

#### 会话补充

- 2026-12-14 · `inspect-local-diff-commit-split`：按用户要求盘点 `v0.4.8`（`d7abe91`）之后本地工作区未提交的 `0.4.9`–`0.4.11` 全部改动（30 个已修改/删除文件、9 个未跟踪文件），给出按功能边界与文件级边界拆分的提交建议（标准 5–6 个文件级无冲突 commit 方案，或按 `0.4.9`/`0.4.10`/`0.4.11` 细拆为 7 个 commit 的 hunk 级方案），尚未执行 `git commit`。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.11`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-14 · `refine-commit-split-no-separate-release-docs`：用户明确不要把版本升级产物（`dist/`、版本文件）与 `Progression.md` 演进记录单独拆 commit，要求并入功能 commit。据此调整为 3 个功能 commit 方案（将 `v0.4.11` 版本文件、`dist/` 与 `Progression.md` 统一并入最后一个视频功能 commit），待用户确认后执行提交。核对版本源均为 `0.4.11`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-14 · `split-commit-0.4.9-0.4.11-and-push`：按用户确认的 3 个纯功能 commit 方案执行拆分提交并推送至 `origin/master`：①`e7c5793`（`feat(reader)`：统一侧边栏与仪表盘卡片打开规则）；②`441477b`（`feat(settings)`：新增设置页快捷键展示区块与 Chrome 快捷键入口）；③本提交（`feat(video)`：修复全屏字号缩放、统一快捷高亮与整理稿同步、新增全屏进度条/内联批注与定位快捷键，合并 `v0.4.11` 版本文件、`dist/` 构建产物及 `Progression.md` 演进记录）。核对版本源均为 `0.4.11`，本轮无插件功能改动，未重建 `dist`。

### 0.4.10 · 2026-12-12 · 卡片打开规则统一、设置页快捷键入口、快捷高亮整理稿同步与全屏进度条/内联批注

- 原因：用户反馈四项体验问题与增强需求：①侧边栏与仪表盘点击视频/播客卡片会强制跳转 LocalMark 服务器文档页（即使未保存整理稿）而非打开原网页或仅切换右侧详情；②希望在设置页查看并进入扩展快捷键配置；③`Option+B` / 书签按钮在有字幕时本质为“快捷高亮当前句”，希望统一为普通高亮并同步高亮在 AI 整理文字版与云端文章快照中；④希望视频浮层全屏「整理文字版」补齐类网页阅读器的左侧阅读进度条+彩色高亮圆点导航栏，以及段落下方内联批注卡片。
- 新增与改动：
  - **三端卡片打开规则统一（`src/model.ts`、`src/sidepanel.tsx`、`src/dashboard.tsx`）**：
    - `resolvePageOpenUrl` 仅对 `markdown_doc` 强制跳转 `${base}/doc/<id>`；网页/视频/播客默认返回原网页 `page.url`，仅当 `webOpenMode === "reader"` 且 `page.article?.markdown` 存在时才跳转服务器阅读器，无整理稿/全文时强制回退原网页。
    - 侧边栏切换开关更名为 `打开：原网页` / `打开：阅读器`，对全部类型生效；仪表盘列表点击卡片统一只选中右侧详情，右侧详情顶栏并排提供「打开原网页」与「阅读器查看」按钮。
  - **设置页快捷键卡片（`src/settings.tsx`、`src/settings.css`）**：新增「快捷键」区块，调用 `chrome.commands.getAll()` 展示当前生效键位（窗口重新聚焦时自动刷新），并提供一键按钮打开 `chrome://extensions/shortcuts`。
  - **统一快捷高亮与整理稿/云端映射（`src/video-ai.ts`、`src/VideoTranscript.tsx`）**：
    - `quickSave("keyframe")` 在有字幕时直接存为 `kind: "subtitle"`（普通高亮当前句），无字幕时退化为 `kind: "keyframe"`；Toast 与按钮提示同步更新为「快捷高亮当前句」。
    - 新增 `resolveTimeMarkInCleanedSentences` 与 `resolveCleanedMarksByParagraph`：对时间轴 `subtitle` 标注与历史 `keyframe` 采用「时间戳比例映射 + 中文局部 ±1 段 bigram 语义微调」（跨语种或无字幕自动回退时间比例句），在「整理文字版」统一按普通高亮渲染，并同步内联进 `buildVideoArticleSnapshot` 云端 Markdown 快照（`==高亮==` 与 `> [!note]` 块）。
  - **全屏整理文字版左侧进度条导航与内联批注卡片（`src/VideoTranscript.tsx`、`src/video-transcript.css`）**：
    - 全屏「整理文字版」左侧新增 `.cleaned-timeline-rail`（实时阅读进度填充 + 按高亮颜色与文档纵向比例分布的圆点，悬停预览、点击平滑跳转）；
    - 正文段落下方新增 `.cleaned-inline-notes` / `.cleaned-inline-note`（复刻网页阅读器左色条批注卡片，字号随 `--zoom-scale` 同步缩放，点击直接打开编辑弹窗）；
    - 同步用 `useMemo` 稳定 `marks` 引用并在 `useEffect` 早退分支做幂等更新，避免整理稿未激活时触发重渲染循环。
  - **测试（`tests/multi-source-reader.test.ts`、`tests/video-cleaned-marks-and-fullscreen.test.ts`）**：更新 `resolvePageOpenUrl` 断言，新增 5 项单测覆盖中文局部语义微调、跨语种回退、联合解析、云端快照内联及全屏进度条/内联批注样式。
- 从 `0.4.9` 递增至 `0.4.10`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：Vitest **42 个文件、341 项全部通过**；`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.10`。
- 未验证：用户需手动在 `chrome://extensions` 重新加载扩展并刷新视频网页/侧边栏/仪表盘，核对侧边栏底部及视频浮层版本号为 `v0.4.10` 后现场验证上述四项交互与全屏视觉效果。

#### 会话补充

- 2026-12-12 · `video-locate-subtitle-shortcut-options`：按用户需求（仅调研选型、暂不实现）核对视频浮层「定位当前播放字幕」按钮（`src/VideoTranscript.tsx`，当前支持单击定位、长按 1 秒切换持续居中跟随）与现有扩展快捷键（`public/manifest.json` 已占 `Ctrl/Cmd+B` 开关侧栏、`Alt/Option+B` 快捷高亮当前句）后，梳理两项关键方案结论：①机制边界——Chrome 的 `chrome.commands` API 无 `keyup` 事件，无法原生区分点按与长按，若要保留“点按/长按”需走页面级 `keydown`/`keyup`（按 `event.code` 匹配并避开输入框，支持普通与全屏字幕页但不进 `chrome://extensions/shortcuts` 且不穿透跨源 iframe）；若要沿用 `chrome.commands` 同体系则需改用“单击/快速双击”或拆分双命令（当前剩余 2 个默认键位名额）；②跨 Win/Mac 且避开浏览器及 B 站/YouTube/GDC 冲突的 `Alt/Option` 键族候选为 `Alt/Option+G`（首推，Go/跟随，紧邻 `B` 适合纯左手操作）、`Alt/Option+C`（Center/Current，底排纯左手）与 `Alt/Option+L`（Locate，语义直观但在右手区）。状态为待用户拍板键位与机制、未实施。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.10`，本轮无插件功能改动，未重建 `dist`。

### 0.4.9 · 2026-12-12 · 修复视频全屏浮层文字缩放（A- / A+）无效

- 原因：用户反馈在 B 站全屏浮层「整理文字版」（`v0.4.8`）点击右上角 `A-` / `A+` 缩放按钮无效。此前仅在 `.transcript.fullscreen .body` 设置了 `font-size: var(--zoom, 100%)`，而内部正文、标题、说话人、时间戳等选择器均硬编码了固定 `px` 字号，阻断了继承。
- 新增与改动：
  - **缩放比例变量（`src/VideoTranscript.tsx`）**：全屏面板内联样式在保留 `--zoom: ${zoomPct}%` 的同时新增 `--zoom-scale: String(zoomPct / 100)`。
  - **按比例缩放排版字号（`src/video-transcript.css`）**：将 `.subtitle-paragraph`、`.paragraph-time`、`.message`、`.video-point-heading`、`.video-point-quote`/`.video-point-note`、`.cleaned-heading`、`.cleaned-h2`、`.cleaned-h3`、`.cleaned-speaker`、`.cleaned-list`、`.cleaned-toc-time` 的字号统一改为 `calc(<原字号>px * var(--zoom-scale, 1))`，非全屏时默认因子为 `1` 保持原样，全屏时「时间轴字幕」与「整理文字版」所有正文/标题/时间戳同步缩放。
  - **测试（`tests/video-fullscreen-zoom.test.ts`）**：新增 2 项回归单测，校验 `--zoom-scale` 注入及上述排版规则均随 `--zoom-scale` 缩放。
- 从 `0.4.8` 递增至 `0.4.9`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：Vitest **41 个文件、336 项全部通过**；`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.9`。
- 未验证：用户需手动在浏览器 `chrome://extensions` 重新加载扩展并刷新视频网页（当前环境无法直接操作用户本机 Chrome 扩展页），核对右下角版本号为 `v0.4.9` 后现场验证全屏 `A-` / `A+` 缩放效果。

#### 会话补充

- 2026-12-12 · `cleaned-list-selection-root-cause`：按用户截图反馈（B 站全屏「整理文字版」`v0.4.9`，选中「核心观点」列表中的加粗句「叙事核心从“旁观他人纠葛”转向“杰洛特自己的故事”」后划词标注异常/不弹浮层）做只读排查。定位根因：①`parseCleanedParagraphs`（`src/video-ai.ts`）将无序列表块识别为 `kind: "list"`；②`VideoTranscript.tsx` 将 `p.kind === "list"` 渲染为 `<ul className="cleaned-list"><li>...</li></ul>`，未包裹 `.cleaned-para[data-para-index]` 与 `.cleaned-text`，也未接入 `renderCleanedParagraphText` 高亮渲染；③`extractCleanedSelectionSegments`（`src/video-ai.ts` 第 384 行）显式跳过 `p.heading || p.kind === "speaker" || p.kind === "divider" || p.kind === "list"`，导致选区返回空数组、`handleCleanedSelectionEnd` 直接静默返回。已向用户说明原因并确认是否需要为列表项补充划词标注支持（同时确认该操作不会留下错误监听状态影响下方普通正文段落）。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.9`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-12 · `subtitle-source-url-explanation`：解答用户截图提问（LocalMark 字幕来源弹窗中红框标出的 `aisubtitle.hdslb.com/bfs/ai_subtitle/prod/...` 是什么）。核对 `src/VideoTranscript.tsx`（`lm-transcript-source` 弹窗渲染 `data.details`）并说明其为 B 站官方 CDN（`hdslb.com` / BFS）存放该视频 AI 自动生成字幕 JSON 的原始地址，表明本次字幕直接取自 B 站播放器响应而非自建 ASR。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.9`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-12 · `card-open-url-and-keyframe-cleaned-highlight-plan`：按用户反馈做只读排查并整理方案（未改动源码）：①卡片点击跳转 LocalMark 服务器文档页根因：`resolvePageOpenUrl`（`src/model.ts`）对所有 `inferPageSourceType(page) !== "web"` 的条目（视频 `bilibili/youtube/gdcvault` 及带 `videoMarks` 页面、播客 `小宇宙/机核/Apple Podcasts`、手写/AI `markdown_doc`）只要 `cloudServerUrl` 非空（含默认值）即强制返回 `${base}/doc/<page.id>`，且不校验 `article.markdown` 是否存在、也不受侧栏「网页：原网页/阅读器」开关控制；受影响入口包括侧边栏「最近/标签」列表（`src/sidepanel.tsx`）和仪表盘「全部网页」列表（`src/dashboard.tsx`，非 web 卡片除选中详情外还会直接新开服务器文档页；普通网页仅在侧栏切换为「阅读器」且已保存全文时跳转）。②`Option+B` 关键帧未在 AI 整理文字版高亮根因：`quickSave("keyframe")` 保存的 `VideoMark` 绑定的是原始字幕 `trackId`，而 `VideoTranscript.tsx` 的整理文字版渲染（`articleMarks`）和 `buildVideoArticleSnapshot` 均仅过滤 `trackId === "deepseek-article"`。已给出两层落地设计方案（复用现有 `buildCleanedSentences`/`activeCleanedSentenceId` 按时间戳映射句级高亮 + 书签徽标与交互 + 可选同语种局部文本微调 + 云端快照内联），状态为待确认、未实施。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.9`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-12 · `refine-card-open-keyframe-and-fullscreen-plan`：承接上一轮，按用户逐条反馈与网页阅读器截图更新整体修改方案（仍为纯讨论/方案整理，未改动源码）：①明确卡片打开规则：侧边栏「原网页 / 阅读器」开关改为对网页/视频/播客全部生效（默认打开原网页，无正文快照时强制回退原网页，`markdown_doc` 仍进阅读器；侧边栏当前页保留「阅读器查看」按钮），仪表盘点击卡片统一只切换右侧详情并由右侧并排提供「打开原网页 / 阅读器查看」按钮，网页端维持仅跳站内阅读器；②解答插件设置页配置快捷键边界：Chrome 限制扩展不能直接修改 `manifest.commands`（`Alt+B`/`Option+B` 与开关侧栏），但可在 `src/settings.tsx` 通过 `chrome.commands.getAll()` 展示当前生效键位并提供一键跳转 `chrome://extensions/shortcuts`；③澄清 `Option+B` 数据存储与定位：`keyframe` 与 `subtitle` 同存 `page.videoMarks`，可按用户判断将其统一视为“快捷高亮当前句”（有字幕时作为统一高亮渲染、无字幕时退化为时间点），并通俗解释了「基础时间映射」「中文局部语义微调」「云端文章快照同步」三项概念；④纳入用户对照截图提出的新需求：在视频浮层全屏「整理文字版」（`src/VideoTranscript.tsx`）补齐类网页阅读器的左侧阅读进度条+彩色高亮圆点导航栏，以及段落下方带左色条的内联批注卡片（`.article-callout` 风格）。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.9`，本轮无插件功能改动，未重建 `dist`。

### 0.4.8 · 2026-12-09 · 视频全屏快捷打标（Alt+B / Option+B）与全屏轻提示

- 原因：用户希望在浏览器端观看哔哩哔哩、YouTube、GDC Vault 视频（尤其是全屏模式）时，能够通过跨 Windows/Mac 且不冲突的快捷键一键在当前时间轨道打标（与右侧视频面板点击书签按钮添加关键帧等价），并在确认采用方案 A 后落地试用。
- 新增与改动：
  - **扩展快捷键注册（`public/manifest.json`）**：在 `commands` 下新增 `video-keyframe`（`default: "Alt+B"`，`mac: "Alt+B"` 即 `Option+B`），与现有 `Ctrl+B`/`Command+B` 开关侧栏成对，且支持用户在 `chrome://extensions/shortcuts` 自由改键。
  - **后台命令转发（`src/background.ts`）**：新增 `chrome.commands.onCommand` 监听，收到 `video-keyframe` 时向当前活动标签页发送 `{ type: "video-quick-keyframe" }`，在全屏与 GDC Vault iframe 播放器聚焦场景下均可稳定触发。
  - **视频页快速打标与全屏轻提示（`src/VideoTranscript.tsx`）**：
    - 在现有 `chrome.runtime.onMessage` 监听中接收 `video-quick-keyframe`，通过 `quickSaveRef` 调用 `quickSave("keyframe", { fromShortcut: true })`，复用原有关键帧保存逻辑（支持 B 站、YouTube、GDC Vault）。
    - 新增 `resolveToastContainer` 与 `showVideoShortcutToast`：快捷键触发成功/失败后，在右上角展示 1.8 秒自动消失的浮层提示（如「已添加关键帧 · 12:34」）；全屏时自动挂载到 `document.fullscreenElement`（若为 `iframe`/`video` 则回退至 `document.body`），避免被全屏视频层遮挡。
    - 书签图标按钮补充 `aria-keyshortcuts="Alt+B"` 与提示文案「关键帧（Alt+B / Option+B）」。
  - **测试（`tests/video-shortcut-toast.test.ts`）**：新增 4 项单测，覆盖 `manifest.json` 命令定义、全屏容器挂载、`iframe`/`video` 回退 `document.body`、重复触发覆盖与自动消失。
- 从 `0.4.7` 递增至 `0.4.8`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.8`；Vitest **40 个文件、334 项全部通过**。
- 未验证：用户重新加载扩展 `0.4.8` 并刷新 B 站 / YouTube / GDC Vault 页面后，全屏模式下按 `Option+B`（Mac）/ `Alt+B`（Win）的实际触发与 Toast 显示待现场确认；GDC Vault 若处于跨源 iframe 内部全屏，快捷键可正常保存关键帧，但顶层 DOM Toast 无法覆盖跨源全屏 iframe 画面。

#### 会话补充

- 2026-12-09 · `server-audio-backup-check`：按用户提问只读排查服务端音频上传与备份现状。核实源码（`server/app/services/asr.py`、`server/app/services/podcast.py`、`server/app/services/media.py`、`server/scripts/backup.py`）确认：服务端对所有上传或下载的音频均写入 `/tmp/localmark-asr*` 临时目录，识别结束（成功或失败）即在 `finally` 中删除；`media/` 仅存图片，每日定时备份仅覆盖 `localmark.sqlite3` 与 `media/`，设计上不保留也不备份音频文件。实查 `liserverlite` 确认 `/opt/apps/localmark-data` 与 `backups/` 中无音频备份；`/tmp/` 下除 12-09 01:48 的 `localmark-asr-upload-sux4o3c_`（305 MB，疑似进行中任务）外，尚有 3 个 12-07/12-08 因服务中断残留的 `localmark-asr-*` 目录（合计约 663 MB）。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.8`，无插件功能改动，未重建 `dist`。
- 2026-12-09 · `server-audio-playback-feasibility`：用户进一步询问能否在服务端直接播放音频并在网页阅读器中按时间戳跳转。实查 `liserverlite` 磁盘剩余 7.2 GB（49G 已用 40G / 85%），核对 `web/src/ArticleMarkdown.tsx` 与 `DocumentReader.tsx` 现状后给出可行性评估：技术上可行（后端提供带 Cookie 鉴权且支持 HTTP `Range` 的音频流接口 + `ffmpeg` 压制低码率人声如 32 kbps AAC/Opus，前端吸底 `<audio>` 播放器联动章节/逐字稿/关键帧时间戳跳转）；核心约束在于服务器剩余空间有限，建议播客优先复用公开直链、仅对 B 站等带签名过期音频落盘压缩，并独立于 `backups/` 存储且设置容量上限或迁移对象存储。本轮为纯讨论，未实施，无插件功能改动，未重建 `dist`。
- 2026-12-09 · `split-commit-0.4.7-0.4.8-and-push`：按用户要求将未提交的 0.4.7–0.4.8 改动按功能拆分为 4 个提交并推送至 `origin/master`：`405cda5`（B 站充电/付费视频浏览器端鉴权拉流与分片上传 ASR）、`c80cf10`（视频全屏快捷打标 Alt+B/Option+B 与全屏轻提示）、`5955fbc`（升级至 v0.4.8 并重建扩展构建产物）及本条 `Progression.md` 文档提交。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.8`，本轮无插件功能改动，未重建 `dist`。
- 2026-12-12 · `video-fullscreen-zoom-root-cause`：按用户截图反馈（页面实显 `v0.4.8`，全屏整理文字版顶部 `A- 100% A+` 缩放无效）做只读排查。定位根因：`src/VideoTranscript.tsx` 全屏时将 `--zoom: ${zoomPct}%` 写在 `.transcript.fullscreen` 上，`src/video-transcript.css` 仅在 `.transcript.fullscreen .body` 设置了 `font-size: var(--zoom, 100%)`，但 `.body` 内部正文与标题节点均使用固定 `px` 覆盖了字号（`.subtitle-paragraph` 13px、`.cleaned-h2` 15px、`.cleaned-heading`/`.cleaned-h3` 14px、`.cleaned-speaker` 13px、`.paragraph-time`/`.cleaned-toc-time` 12px），阻断了字号继承，导致时间轴字幕与整理文字版点击 `A-`/`A+` 时只有百分比文字变化而正文不缩放（仅无硬编码字号的 `.cleaned-list` 会受影响）。已向用户说明原因并提出用缩放因子或相对单位修复的方案，待用户确认是否立即修复。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.8`，本轮无插件功能改动，未重建 `dist`。

### 0.4.7 · 2026-12-09 · B 站充电/付费视频支持浏览器端带鉴权拉取音频并分片上传至服务端 ASR

- 原因：对于 B 站充电专属且无原生/AI 字幕轨的视频（如 `BV1RDazzYEP9`），服务端匿名调用 `playurl` 会被降级为免费试看片段（前 10 分钟），导致语音识别只能产出前约 9 分钟字幕。用户确认采用「浏览器端带鉴权拉取完整音频再提交给服务端 ASR」方案，不向服务器传输或保存 B 站 Cookie。
- 新增与改动：
  - **服务端分片上传与试看拦截（`server/app/services/asr.py`、`server/app/routes/asr.py`）**：
    - 抽离 `_transcribe_audio_file` 复用 ffmpeg 转码与 SenseVoice 识别管线；新增 `POST /api/asr/uploads`、`PUT /api/asr/uploads/{upload_id}/chunks/{index}`、`POST /api/asr/uploads/{upload_id}/commit`（单分片上限 1 MiB，安全低于线上 nginx 默认 `client_max_body_size 1m`），支持用户隔离、缺片校验、合并识别与临时目录自动清理。
    - `_download_bilibili_audio_direct` 增加试看流检测：若匿名 `playurl` 无 `dash` 且 `durl[0]` 时长不足总时长的 85%，直接报错提示改用浏览器端拉流，不再静默只转写试看片段。
  - **扩展端捕获已鉴权音频流与分片上传（`src/video-native.ts`、`src/video-transcript.ts`、`src/video-audio-upload.ts`、`src/background.ts`、`src/VideoTranscript.tsx`、`src/VideoWorkbench.tsx`）**：
    - `video-native.ts` 在 `MAIN` 世界补充旁路捕获 `api.bilibili.com/x/player/(wbi/)?playurl` 的 `dash.audio` 元数据；`video-transcript.ts` 新增 `readBilibiliAudioInfo` 与 `bilibiliAudioInfoRequest`（并兜底读取 `window.__playinfo__`），按最低码率排序选出音频流及备用线路，并识别 `is_upower_exclusive / pay / ugc_pay / arc_pay` 付费标记。
    - 新增 `src/video-audio-upload.ts`：在 B 站页面内以 512 KiB 分片流式拉取并上传音频到服务端，实时汇报下载与上传进度，支持单分片失败重试；接入视频页内浮层（`VideoTranscript.tsx`）与侧栏工作台（`VideoWorkbench.tsx`），并将 ASR 轮询上限从 10 分钟延长至 25 分钟以覆盖 2 小时以上长视频。
  - **测试（`server/tests/test_asr.py`、`tests/bilibili-audio-info.test.ts`）**：新增服务端分片上传/缺片校验/用户隔离单测与前端 `readBilibiliAudioInfo` 捕获及 `__playinfo__` 兜底单测。
- 从 `0.4.6` 递增至 `0.4.7`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`。
- 验证：服务端 `pytest` **27/27 通过**；`npm run build`（含 `tsc --noEmit`）通过，`dist/manifest.json` 为 `0.4.7`；Vitest **39 个文件、330 项全部通过**；已将 `server/app/` 同步至 `liserverlite:/opt/apps/localmark/app/` 并重启 `localmark-api.service`，服务 `active`，`https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，`POST /api/asr/uploads` 返回 `401`（路由已生效并受鉴权保护）。
- 未验证：用户重新加载扩展 `0.4.7`、刷新 B 站充电视频页 `BV1RDazzYEP9` 后，浏览器端拉取完整音频并完成 132 分钟全量语音识别的现场实测待确认。

#### 会话补充

- 2026-12-09 · `video-clean-draft-versioning-gap-check`：同步核查用户提出的第二个问题（同一视频多次生成整理稿是否会覆盖、缺少类似博客文档的状态管理与备份）。核实源码确认：`VideoTranscript.tsx` 每次重洗传 `force: true`，完成后 `background.ts` 直接用单键 `video:draft:${videoKey}` 原地覆盖 IndexedDB 草稿，上传云端时也直接覆盖 `page.article`，不写入 `document_versions` 表，扩展端无历史版本切换/回退入口。已向用户说明现状并给出接入服务端 `document_versions` + 扩展端版本管理 UI 的方案建议，状态为待确认、未实施。

### 0.4.6 · 2026-12-08 · 网页阅读器：划词弹出的标注面板支持点击外部收起

- 原因：用户反馈在网页阅读器里选中一段正文后弹出标注编辑面板，点击面板之外的页面区域面板不消失，只能手动点 × 或按 Esc，面板会一直挡在正文上。
- 新增与改动（`web/src/DocumentReader.tsx`）：
  - 新建 `draftPanelRef` 指向划词面板容器，新增一个 `mousedown`（捕获阶段）文档监听：面板存在时，落在面板之外的鼠标按下即 `setDraft(null)` 收起面板；落在面板内部（颜色点、文本框、保存/待处理按钮）不受影响。
  - 保存请求进行中（`savingDraft`）不收起，避免保存过程中面板消失、错误提示无处可见。
  - 与既有 `editDraft`（编辑已有高亮的浮动面板）的外部点击监听保持同一套写法，两处行为一致；Esc 关闭逻辑保持不变。
- 从 `0.4.5` 递增至 `0.4.6`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-BLMhIFr6.js`、`index-CPy_9dFK.css`）。
- 验证：`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；Playwright 真实 Chrome（本地静态服务 + 模拟 API）实测：划词后面板出现 1 个 → 点击正文空白处后消失 → 再次划词面板出现且点击面板内部保持打开、可正常输入 → 点击右侧标注栏同样收起 → 关闭后再划词仍能重新弹出，控制台无报错，截图核对面板位置与正文显示正常。已将 `server/static/` 同步至 `liserverlite:/opt/apps/localmark/static/` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true,"service":"localmark-api"}`；线上首页引用 `index-BLMhIFr6.js` / `index-CPy_9dFK.css`，线上 JS 的 sha256 与本地构建产物一致（`d57bd6a8…`）。
- 未验证：扩展重新加载与用户浏览器强刷后的现场点击行为待确认；扩展端 content script 的划词面板本轮未改动（其已有空白处点击收起逻辑）。

#### 会话补充

- 2026-12-08 · `commit-0.4.1-0.4.6-and-push`：用户要求提交并推送此前累积的 0.4.1–0.4.6 改动，并询问此前多次仅用 rsync 部署是否有隐患。按 `git-split-commit-and-sync` 拆为 4 个提交：`5dd3d65` 网页阅读器（跨段高亮、时间线、顶栏隐藏、面板点击外部关闭）、`a88c657` 网页端标注计入卡片高亮/批注统计、`9099d4a` v0.4.6 发布构建、本条 docs。核对确认服务器 `/opt/apps/localmark` 不是 Git 仓库，`static/` 下只有 `assets/` 与 `index.html`，数据与媒体在 `/opt/apps/localmark-data`，因此对 `server/static/` 使用 `--delete` 不会误删运行时文件；风险在于线上内容与 Git 无法一一对应、旧版本无法按提交回滚、依赖（`pyproject.toml`/`uv.lock`）与数据库变更不在 rsync 覆盖范围内，需人工同步。无插件功能改动。
- 2026-12-08 · `git-history-scope-check`：用户追问「0.4 之前的版本是不是也不在 Git 仓库里」。核对结果：本地仓库自 2026-09-17 `c4c8247` init 起即受 Git 管理，远端 `humensmoc/LocalMark` 同日创建，共 57 个提交，`package.json` 版本从 `1.0.8` → `0.1.23` → `0.2.x` → `0.3.x` → `0.3.77`（12-07 提交）一路有提交记录，因此 0.4 之前绝大多数版本是有 Git 历史的；真正未提交的是两批近期改动——`0.3.78`–`0.3.85` 先上线、直到 12-08 才随 0.4.0 批次补交，以及 `0.4.1`–`0.4.6` 直到今日才提交。仓库从未打过 tag，版本与提交只能靠 `package.json` 追溯；中间构建（如 `0.2.9`、`0.2.18`）没有对应提交。服务器侧则自始至终不是 Git 仓库，所有版本（含 0.4 之前）都是 rsync 文件上去的。无插件功能改动。
- 2026-12-08 · `server-git-adoption-cost`：用户询问把服务器改成 Git 部署的成本。核查：服务器已装 git 2.34.1、SSH 即 root、`sudo` 免密、可直连 GitHub（`git ls-remote` 返回 `fb83616`），仓库为公开库（无需凭据），pack 体积 9.79 MiB、根分区剩 7.9G；`server/app/config.py` 的 `static_dir` 按包路径解析（`SERVER_ROOT/static`）而非 cwd，`dist/` 与 `server/static/` 已随提交入库，因此服务器不需要 Node 构建。唯一结构性成本是仓库 `server/` 子目录与线上扁平布局 `/opt/apps/localmark/app` 不一致，需改 systemd `WorkingDirectory` 并在新路径重跑 `pip install -e .`。判定为一次性约 30–40 分钟、无持续维护成本，方案与风险已说明，尚未执行（待用户决定）。无插件功能改动。
- 2026-12-08 · `server-git-deploy-plan`：用户要求先写出服务器部署方案并约定次日提醒。新增 `doc/服务器 Git 部署与回滚方案.md`，含现状/目标对照、已核对的 11 项前置条件、6 步迁移命令（仓库侧先改 `.gitignore` 与两个 systemd 单元并推送 → 整目录 tar 与 unit 备份 → `diff -r` 确认无仓库外文件 → 服务器 `git init`+`fetch`+`checkout -f` 并保留 `.venv` → `WorkingDirectory` 改到 `/opt/apps/localmark/server` 且重装 editable → 健康检查/首页哈希/手动备份验收）、日常部署与依赖检测命令、单版本回滚与整体回退两套流程、6 项风险对策、明确不做的四件事（Docker、服务器构建、自动 DB 迁移、打 tag）与 9 项验收清单。已创建一次性提醒任务 `05f0301312fe`（2026-12-09 10:00 Asia/Shanghai，投递 inbox，可继续对话），内容为提醒执行该方案并先判断是否已完成迁移。尚未执行迁移。无插件功能改动。
- 2026-12-08 · `web-three-issues-root-cause-and-plan`：按用户要求对网页端三项待修问题做只读排查并拟定修改方案（未改动源码）。核对结果：①B 站/YouTube 视频缺视频角标：存量表迁移 `ALTER TABLE pages ADD COLUMN source_type TEXT NOT NULL DEFAULT 'web'`（`server/app/db.py`）把历史行写为 `'web'`，而 `inferPageSourceType`（`src/model.ts`）第 197 行 `if (page.sourceType) return page.sourceType;` 被 `'web'` 短路，导致 `web/src/App.tsx` 卡片 `MediaBadge` 无法回退 URL 推断且 SQL 筛选命中 `'web'`；②网页端标注无法分享：`DocumentReader.tsx` 只写 `annotation_threads`（`annotation_id` 为空）不写 `data.annotations`，`ShareService.create_share`（`server/app/services/shares.py`）与两端分享 UI 仅读 `data.annotations`/`videoMarks`，且直接裸写 `data.annotations` 会触发扩展端 `cloud-sync.ts` `PageSchema.safeParse` 对 `MarkSchema`（UUID + `TextAnchor`）的校验失败风险；③阅读器缺右下角悬浮窗与 AI 回复入口、长内容无法上滑：`web/src/App.tsx` 在渲染 `DocumentReader` 时未渲染 `renderFab()`，服务端 `threads_v1` 无直接生成 AI 回复入口；同时 `DocumentReader` 默认 `topbar-hidden` 时顶栏（`position: sticky`）仍占 52px 流高而 `.lm-reader-threads` 设 `height: 100dvh; top: 0;` 导致底边 52px（及状态条高度）溢至视口下方，叠加 `.lm-reader-thread-list` `overscroll-behavior: contain` 锁死外层滚动与卡片内无长回复约束，把「确认验收 / 发送追问」按钮挤出屏幕。方案已输出（含存量回填与增量写入、分享兼容 `annotation_threads` + 可选投影、独立视口布局 + FAB AI 抽屉 + DeepSeek 线程回复接口），状态为待确认、未实施；核对 `package.json`、`package-lock.json`（顶层及根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.6`，无插件功能改动，未重建 `dist`。
- 2026-12-08 · `web-three-issues-plain-language-plan`：承接上一会话（上下文满），按用户要求重新核查上述三项网页端问题的源码根因，并以直白口语化的表达重写可落地修改方案（未改代码），待用户确认方案边界后实施。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.6`，无插件功能改动，未重建 `dist`。
- 2026-12-08 · `merge-three-issues-into-refactor-master-plan`：根据用户确认方向（来源类型老数据纠偏且支持用户手动修改；彻底消灭「页面标注 vs 追问表」两本账而非打补丁；按方案修复全屏阅读器滚动/悬浮球/网页直调 AI 回复），定位 Vault 内的《LocalMark 架构重构、代码瘦身与开源拆分总方案.md》，新增第三章并入三项改动与 4 条原方案同类隐患防呆规则（先合表再拆 Repo、先统一页面壳层再拆页面、拆仓前锁死元数据契约、核心后端保留轻量 LLM 统一出口），同步调整执行路线图。本轮仅更新改造方案文档，无插件功能改动，未改动源码或重建 `dist`（当前版本仍为 `0.4.6`）。
- 2026-12-08 · `master-plan-gap-check-and-log-backfill`：应用户要求审视《LocalMark 架构重构、代码瘦身与开源拆分总方案.md》在数据结构、各端技术栈与部署三块仍未拍板的细节（如统一标注是否彻底出 JSON 落独立表、视频标注是否并表、文档清洗重定位、双端冲突合并、共享层与契约生成、视频抓取登录态边界、拆仓后部署与库回滚边界等）；核实 `.agents/skills/agent-logger` 已在 Mac 端正常接入（`log_root` 解析到 Vault `对话日志`），并补录今天 19:00 后本机 LocalMark 缺失的两段会话日志（`b592e05c` 与本会话前两轮）及本轮日志。本轮无插件功能改动，未改源码或重建 `dist`（当前版本 `0.4.6`）。
- 2026-12-08 · `append-open-decisions-to-master-plan`：按用户要求，将数据结构（4 项）、各端技术栈与边界（3 项）、部署与回滚（3 项）共 10 项待拍板细节作为第七章「待拍板清单」补入 Vault《LocalMark 架构重构、代码瘦身与开源拆分总方案.md》，待后续逐项确认。本轮无插件功能改动，未改源码或重建 `dist`（当前版本 `0.4.6`）。
- 2026-12-08 · `master-plan-lineage-table-fix`：用户指出总方案顶部历史脉络未清晰体现本次变动；检查发现此前仅在原行末尾原地改字且缺少「变动日期」列。已将表格规范为「文档演进与来源脉络」，补齐「变动日期」列，并将 21:18 新增第七章待拍板清单拆为独立演进记录行。本轮无插件功能改动，未改源码或重建 `dist`（当前版本 `0.4.6`）。
- 2026-12-09 · `bilibili-upower-subtitle-diff-check`：按用户提问只读排查两个 B 站充电专属视频字幕识别差异（`BV1RDazzYEP9` 仅识别前约 9 分钟 vs `BV1ZZyZz9ET9` 可识别完整字幕）。核对 B 站接口与源码（`src/video-transcript.ts`、`server/app/services/asr.py`）确认：两者均为充电专属可试看视频（`is_upower_exclusive=True`、`is_upower_preview=True`），但 `BV1ZZyZz9ET9` 在 `player/v2` 返回 `need_login_subtitle=True`，存在 B 站原生/AI 字幕轨，扩展在用户已登录充电的浏览器中直接拦截读取完整 203 分钟字幕；`BV1RDazzYEP9` 返回 `need_login_subtitle=False`，无 B 站字幕轨，只能走后端 ASR，`server/app/services/asr.py` 的 `_download_bilibili_audio_direct` 匿名调用 `playurl` 无登录 Cookie，被 B 站降级为免费试看流 `durl[0]`（时长 600.4 秒 / 约 10 分钟），导致识别结果止步于前 9 分多钟。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.6`，无插件功能改动，未改源码或重建 `dist`。
- 2026-12-09 · `video-fullscreen-bookmark-shortcut-options`：用户咨询在浏览器观看 B 站、YouTube、GDC Vault 视频（尤其是全屏模式）时，Windows/Mac 通用的视频时间轴快捷打标键位选型。核对 `public/manifest.json` 现有快捷键（`_execute_action` 已占 `Ctrl+B` / `Command+B`）及 `src/video-keyboard-guard.ts` 后，结合 Chrome/Edge 与 macOS/Windows 系统键位冲突情况，给出两键方案（`Alt+B`/`Option+B` 或 `Alt+M`/`Option+M`）与三键 `Ctrl/Cmd+Shift` 方案（`Ctrl/Cmd+Shift+Y`、`Ctrl/Cmd+Shift+H`、`Ctrl/Cmd+Shift+K`），并说明通过 `manifest.json` `commands` 注册以兼容全屏/iframe 及在 `document.fullscreenElement` 内展示轻提示的建议；尚未实施（待用户选定键位）。核对 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`、`dist/manifest.json` 均为 `0.4.6`，无插件功能改动，未改源码或重建 `dist`。

### 0.4.5 · 2026-12-08 · 顶部栏鼠标靠近才显示；网页标注的「批注」数量并入卡片

- 原因：①用户希望阅读页顶部那一大条工具栏默认隐藏，只在鼠标靠近顶部时出现，保持清爽阅读；②`0.4.4` 只把网页端线程计入了「高亮」，带文字的网页批注没有被计入「批注」数量。
- 新增与改动：
  - **顶部栏自动隐藏（`web/src/DocumentReader.tsx`、`web/src/styles.css`）**：新增 `topbarVisible` 状态，默认隐藏（`(hover: hover)` 设备）；`pointermove` 在 `clientY <= 36` 时显示、`> 96` 时 420ms 后隐藏，鼠标进入顶栏或焦点落入顶栏时保持显示，版本/阅读设置菜单打开期间固定显示；触屏设备（无 hover）始终显示，避免无法操作。隐藏时 `translateY(-105%) + opacity 0 + pointer-events none`，目录、标注栏与时间线列的 sticky `top`/高度在隐藏状态下改为 `0` / `100dvh`，显示时恢复 `52px`。
  - **批注计数（`server/app/repositories/sqlite_repo.py`、`server/app/services/pages.py`、`src/model.ts`、`src/PageCard.tsx`、`web/src/App.tsx`、`web/src/api.ts`）**：线程统计新增 `web_note_cnt`（`annotation_id` 为空且 `question` 非空），输出 `webNotes` / `webNoteCount`；网页卡片 `noteCount + webNoteCount`，扩展 `PageCard` 的批注数加上 `threadStats.webNotes`，`hasStats` 与 aria-label 同步。
  - **服务端测试（`server/tests/test_docs_and_threads.py`）**：统计断言补 `webNotes: 0`，新增「带文字的网页线程计入批注」用例。
- 从 `0.4.4` 递增至 `0.4.5`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-DTLSZbEZ.js`、`index-CPy_9dFK.css`）。
- 验证：`pytest` **26/26 通过**；`npx tsc --noEmit`、`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；Playwright 真实 Chrome 实测顶部栏「初始隐藏 → 鼠标靠近顶部显示 → 移开后隐藏」为 `true/true/true`，时间线列 `w=14`、目录收起仍可见、进度与标注跳转正常，无控制台报错；线上库核对播客页 `0134340a8ff7397d` 现有 37 条网页线程、其中 19 条带文字批注；已同步 `server/app/` 与 `server/static/` 至 `liserverlite` 并重启，服务 `active`，`/api/health` 正常，线上首页引用 `index-DTLSZbEZ.js` / `index-CPy_9dFK.css`，脚本含 `topbar-hidden`。
- 未验证：用户刷新后的现场显示待确认；触屏设备固定显示顶部栏，未做手势唤出；网页端创建的标注仍不写入页面 `data.annotations`，分享/颜色目录仍不包含它们。

### 0.4.4 · 2026-12-08 · 时间线条收细；网页端标注计入卡片高亮数（修复播客/文档标注不被识别）

- 原因：①用户反馈 `0.4.3` 的时间线竖条 28px 过粗，希望更细；②用户在网页版给播客文字稿划词标注后，网页主页卡片、扩展侧边栏卡片与仪表盘卡片都不显示高亮数量。核查确认：网页阅读器创建的标注只写入 `annotation_threads`（`annotation_id` 为空），而三处卡片都只统计页面 `data.annotations`，播客/文档页没有扩展标注，所以高亮数恒为 0；`/api/v1/threads/stats` 也只统计 open/pending_review/resolved，纯高亮（note）线程完全不可见。
- 新增与改动：
  - **时间线条收细（`web/src/styles.css`）**：独立时间线列由 28px 改为 14px，四种网格模板同步；圆点 9px → 8px，悬停气泡起点 `left: 24px` → `16px`，进度填充逻辑不变。
  - **服务端统计（`server/app/repositories/sqlite_repo.py`、`server/app/services/pages.py`）**：
    - `get_thread_counts_for_pages` 与 `get_page_thread_stats` 增加 `COUNT(DISTINCT CASE WHEN t.annotation_id = '' THEN t.id END)`，分别输出 `web_highlights` / `webHighlights`；后者取消 `status IN (...)` 过滤，使 note 状态线程也能被统计，但 QA 徽章仍只按 open/pending_review/resolved 计算。
    - `serialize_page_summary` 新增 `webHighlightCount`，网页主页卡片可直接合并计数。
  - **卡片计数（`web/src/App.tsx`、`web/src/api.ts`、`src/model.ts`、`src/PageCard.tsx`）**：网页卡片 `annCount = annotationCount + webHighlightCount`；扩展 `PageThreadStats` 增加 `webHighlights`，共享 `PageCard` 的高亮数改为 `page.annotations.length + webHighlights`，并同步 aria-label 与 `hasStats` 判断，侧边栏与仪表盘卡片自动生效。已带 `annotationId` 的线程不计入，避免与页面标注重复。
  - **服务端测试（`server/tests/test_docs_and_threads.py`）**：补充 `webHighlights` / `webHighlightCount` 断言，并新增「无 annotationId 线程计为高亮、annotationCount 仍为 0」用例。
- 从 `0.4.3` 递增至 `0.4.4`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-CpqOT2gH.js`、`index-DcYX0qB-.css`）。
- 验证：服务端 `pytest` **26/26 通过**；`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；Playwright 真实 Chrome 实测时间线列 `w=14`、正文起点 `x=254`、目录收起后列仍可见、进度与跳转正常；线上数据库核对播客页 `0134340a8ff7397d` 有 35 条 `annotation_id` 为空的 web 线程（34 note + 1 open）；已 `rsync` `server/app/` 与 `server/static/` 至 `liserverlite` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 正常，线上首页引用 `index-CpqOT2gH.js` / `index-DcYX0qB-.css`，脚本含 `webHighlightCount`。
- 未验证：用户强刷网页并重载扩展后，三处卡片显示的高亮数待现场确认；网页端创建的标注仍只存在于线程表，不写入页面 `data.annotations`，因此分享选择、颜色目录与「批注」计数暂不包含它们（本轮只统一卡片高亮计数）。

### 0.4.3 · 2026-12-08 · 网页阅读器：标注时间线独立成列，目录收起仍可见，进度移出目录

- 原因：用户对照线上页面反馈 `0.4.2` 的时间线与进度都画在目录列内部：圆点贴目录右缘、进度填充覆盖目录文字；期望时间线位于目录右侧的独立竖条上、收起目录后仍然可见，进度显示在那条灰色半透明竖条上而不是盖住目录。
- 新增与改动：
  - **独立时间线列（`web/src/DocumentReader.tsx`、`web/src/styles.css`）**：阅读器网格固定插入 28px 的时间线列，四种状态模板改为「[目录 240px] + 28px + 正文 + [标注 360px]」的组合；`.lm-reader-rail` 从目录列内部的绝对定位改为独立网格列，`position: sticky; top: 52px; height: calc(100dvh - 52px)`，半透明灰色底（`color-mix(text 9%)`）与左右分隔线，始终渲染，不再受 `tocOpen` 控制。
  - **进度显示在时间线条上**：`.lm-reader-rail-progress` 位于独立竖条内部，按全文进度从顶部填充（accent 26% 底色 + 2px 底边），不再覆盖目录列；时间线测量 effect 移除 `tocOpen` 门禁与依赖，目录收起时圆点与进度照常更新。
  - **圆点与气泡位置**：圆点居中于 28px 竖条；悬停气泡由原先向左改为向右（`left: 24px`，200px 宽）伸入正文区域，靠近底部时仍自动上移。窄屏（≤960px）隐藏该列，避免单列布局被撑成整行横条。
- 从 `0.4.2` 递增至 `0.4.3`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-CUyR_K0H.js`、`index-BcI08ufp.css`）。
- 验证：`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；Playwright 真实 Chrome 实测列布局 `toc x=0 w=240`、`rail x=240 w=28`、`main x=268`，目录收起后 `rail x=0` 仍可见、3 个圆点保留、进度 32%，滚到底部进度 100%，点击标注卡跳转与高亮闪烁正常，无控制台报错；截图核对目录列不再被进度覆盖、独立灰色竖条清晰可辨；已同步 `server/static/` 至 `liserverlite` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 正常，线上首页引用 `index-CUyR_K0H.js` / `index-BcI08ufp.css`，脚本含 `lm-reader-rail-track`。
- 未验证：线上真实长文档中的现场视觉与滚动性能待用户强刷确认；窄屏（≤960px）主动隐藏时间线列，未做移动端替代方案。

### 0.4.2 · 2026-12-08 · 网页阅读器：侧栏标注跳转正文、左侧标注时间线与阅读进度

- 原因：用户反馈点击右侧「标注与 AI 追问」里的高亮不会跳到对应正文；并希望左侧目录列增加标注时间线与彩色小圆点（悬停预览标注内容、点击快速跳转），同时在目录列的灰色背景上显示全文阅读进度。
- 新增与改动（`web/src/DocumentReader.tsx`、`web/src/styles.css`）：
  - **侧栏卡片定位正文**：新增 `scrollToMark(threadId, annotationId)`，按 `mark[data-thread-id]` / `mark[data-mark-id]` 查询所有分段，`scrollIntoView({block:"center"})` 滚动到首个分段并给全部分段加 1.5 秒闪烁动画（`lm-mark-flash`）；线程卡片与「笔记」类型的本地标注卡片点击头部都会触发，线程卡片仍保留原有的展开/收起。
  - **左侧标注时间线**：目录列右缘新增 18px 竖向轨道，每个已渲染高亮一个 8px 圆点，颜色取标注颜色；位置按高亮在正文中的相对高度换算（首段位置，`ResizeObserver` 在字体、图片或正文变化后重算）；悬停或键盘聚焦显示 196px 提示气泡（标注引文，缺引文时退回标题上下文），点击跳到对应高亮；低于 78% 位置的气泡自动上移避免超出列底。
  - **阅读进度条**：目录列背景新增 `.lm-reader-toc-progress`，高度按全文阅读进度变化（accent 12% 填充 + 左侧 3px 实心竖条 + 底部 2px 分界线）；进度同时兼容「窗口滚动 + 52px 吸顶栏」与「内容容器内滚动」两种布局，滚动、窗口缩放与正文高度变化时用 `requestAnimationFrame` 合并更新。
- 从 `0.4.1` 递增至 `0.4.2`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-yB3VGo1c.js`、`index-BnY8rF6g.css`）。
- 验证：`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；用 Playwright + 本地静态服务 + 模拟 API 数据在真实 Chrome 中实测：时间线渲染 3 个圆点、悬停气泡显示「第一次标注的句子」、点击第三张卡片后 `scrollY` 从 0 变为 1050 且高亮出现闪烁、滚到底部进度填充为 100%、无控制台报错，并截图核对目录列填充、圆点分布与跳转后高亮均在视口内；已将 `server/static/` 同步至 `liserverlite` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，线上首页已引用 `index-yB3VGo1c.js` / `index-BnY8rF6g.css`，脚本内含 `lm-reader-rail`。
- 未验证：线上真实文档（长文、跨段落标注、已清洗版本）中的现场交互与性能待用户强刷后确认；时间线圆点位置按段落相对高度换算，密集标注可能重叠为同一位置。

### 0.4.1 · 2026-12-08 · 网页阅读器：编辑面板可删除高亮、跨段落划词可标注

- 原因：用户反馈网页版标注两处问题：①点击已高亮文字弹出的编辑面板没有删除该高亮的入口；②一次划选跨越多个段落时无法标注，保存后正文看不到高亮。核查确认：编辑面板只有保存/待处理；`renderPlainTextWithThreads` 对含换行的 `quoteText` 直接跳过（`q.includes("\n")`），而跨段落选择经 `Selection.toString()` 必然带换行，因此保存成功但永不渲染。
- 新增与改动：
  - **编辑面板删除高亮（`web/src/DocumentReader.tsx`、`web/src/styles.css`）**：编辑面板底栏新增左侧「删除高亮」按钮，线程型高亮调用 `DELETE /api/v1/threads/{id}` 后同步移除本地状态并收起面板；无关联线程的扩展端标注（`local:` 来源）按钮禁用，提示到扩展侧边栏删除（网页端没有删除扩展标注的服务端接口，避免误称已删除）。`.lm-composer-delete` 用 `margin-right: auto` 固定在底栏左侧。
  - **跨段落高亮渲染（新增 `web/src/quoteMatch.ts`、修改 `web/src/ArticleMarkdown.tsx`）**：新增纯函数 `findQuoteHighlightRanges`，先把引文内所有空白折叠为 `\s+` 做整段宽松匹配；整段匹配失败且引文含换行时，按换行拆成段落片段，分别匹配「切片以首段结尾」（起始段）、「切片以末段开头」（结束段）、「切片整体落在中间段内」（中间整段），从而给首段尾、中间整段和末段头都套上同一线程的 `<mark>`，各段均可点击打开编辑面板。
  - **测试（`tests/cross-paragraph-highlight.test.ts`）**：新增 7 项单测，覆盖单段匹配、软换行空白差异、首段尾/末段头/中间段、无关段落与过短边界片段不误命中，并用 `renderToStaticMarkup` 验证跨段落线程实际渲染出 3 个可点击 `<mark>`（首段尾、中间整段、末段头各一），未选中段落不套高亮。
- 从 `0.4.0` 递增至 `0.4.1`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-DwxI-00g.js`、`index-Cca7NEGS.css`）。
- 验证：`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **38 个文件、328 项全部通过**；已 `rsync` `server/static/` 至 `liserverlite:/opt/apps/localmark/static/` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，线上首页已引用新哈希 `index-DwxI-00g.js` / `index-Cca7NEGS.css`，线上脚本内含「删除高亮」文案。
- 未验证：真实浏览器中强刷后的现场交互（编辑面板删除按钮、跨段落划线保存后三段都显示高亮且可点击）待用户确认；扩展端标注无法在网页删除属当前设计限制。

### 0.4.0 · 2026-12-08 · 首个 0.4 版本：汇总 0.3.78–0.3.85 未提交功能并升级版本

- 原因：`0.3.78`–`0.3.85` 的功能此前只在本地开发与线上部署，尚未提交 Git；用户决定将这批改动与最新的文档清洗/播客导入改造合并，作为首个 `0.4.x` 版本统一收口，再拆分提交并评估上线。
- 范围：全媒介划词弹窗统一与网页/视频 AI 追问闭环、卡片问答指标、四阶段进度条、仪表盘媒介/问答筛选、卡片底栏紧凑与窄卡自适应、三端媒介图标、网页版批注就地编辑与双击颜色保存、文档版本存档与 AI 清洗/重新清洗、播客导入复用文档清洗链路并去除正文时间码。逐项细节见 `0.3.78`–`0.3.85` 各条目。
- 版本与构建：从 `0.3.85` 升至 `0.4.0`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`；`npm run build`、`npm run build:web` 通过，`dist/manifest.json` 为 `0.4.0`，网页端产出 `index-B9iguSlg.js` 与 `index-C0S2QHjc.css`。
- 验证：Vitest **37 个文件、321 项全部通过**；服务端 pytest **26/26 通过**。
- 提交与部署：已按 9 个提交落地并推送 `origin/master`：`b264e6e` 扩展划词/AI 闭环、`3f3d1a4` 网页阅读器与上传、`3d944f2` 扩展默认 Key、`fe06fec` 播客服务端、`b07f505` 服务端文档版本与清洗、`1a95599` 扩展卡片/筛选/四阶段/图标、`91611b5` 网页卡片与批注、`b05dd81` 文档、`312e0f6` v0.4.0 发布构建。已将 `server/app/` 与 `server/static/` 同步至 `liserverlite` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true}`；线上首页引用 `index-B9iguSlg.js`、`index-C0S2QHjc.css`，脚本内含 `0.4.0`，`document_versions` 与 `doc_clean_jobs` 表已存在。未验证：真实 Chrome 重载扩展 `v0.4.0` 后的现场交互（划词、追问、四阶段、批注编辑）待用户确认。

#### 会话补充

- 2026-12-08 · `commit-split-plan-revised`：按 `git-split-commit-and-sync` 重新拆分本地改动。上一版 7 组把版本级功能合并过粗，且未说明共享文件的 hunk 暂存方式；本次改为 9 个原子提交（0.3.78 扩展划词/AI 闭环、0.3.78 Web 阅读器/上传、0.3.79 扩展默认 Key、0.3.79–0.3.81 服务端文档版本与清洗、0.3.80–0.3.83 扩展卡片/筛选/四阶段/图标、0.3.80–0.3.85 Web 卡片与批注、播客服务端、文档、0.4.0 发布构建），并明确 `PageCard.tsx`、`ui.css`、`model.ts`、`App.tsx`、`DocumentReader.tsx`、`styles.css`、`Progression.md` 等共享文件用 `git add -p` 按版本拆分；`dist/` 与 `server/static/` 因无法还原中间构建，统一留在最终 release commit。该方案随后获用户确认并执行。
- 2026-12-08 · `commit-message-format-correction`：用户指出 commit message 应使用中文，且每条必须以 `- `（短横线加空格）开头。核对 `git-split-commit-and-sync` 的 Commit Message 规范第 1 条确实写明 `- <type>[(scope)]: <具体改动摘要>`（开头固定加 `- `），上一版遗漏；已按此重列 9 条中文标题，分组与文件范围不变，仍待用户确认后提交。
- 2026-12-08 · `commit-execution-and-deploy`：按确认后的 9 组执行提交时，因多个共享文件（`PageCard.tsx`、`model.ts`、`App.tsx`、`DocumentReader.tsx`、`styles.css`、`Progression.md`）的改动高度交织，实际采用整文件归组而非 hunk 级拆分：0.3.78 划词/AI 文件归第一组，`App/api/ArticleMarkdown` 归网页阅读器组，`PageCard/model/ui/TagFilters/StageChevron/MediaBadge` 归扩展卡片组，`DocumentReader/styles/annotationEdit` 归网页卡片组，`Progression.md` 整体放入 release 提交；各 commit 消息已在标题中覆盖其实际包含的版本范围。9 个提交为 `b264e6e`、`3f3d1a4`、`3d944f2`、`fe06fec`、`b07f505`、`1a95599`、`91611b5`、`b05dd81`、`312e0f6`，已推送 `origin/master`；随后同步 `server/app/` 与 `server/static/` 至 `liserverlite` 并重启服务，线上 `index-B9iguSlg.js` 含 `0.4.0`，`/api/health` 正常。

## 0.3 系列：字幕段落阅读与标注交互

### 0.3.85 · 2026-12-08 · 网页版全屏阅读批注交互：不再自动弹侧栏、点击高亮就地编辑、颜色双击直存

- 原因：用户反馈服务器端（网页版全屏精读）批注四个问题：①每次保存批注后右侧「标注与 AI 追问」栏被强制展开；②保存后再点这条高亮，不会出现编辑界面（原实现只是把侧栏里的线程卡片展开）；③编辑面板不需要再展示一段原文引用；④小面板里双击颜色应直接用该颜色标注，不必先判断是否需要 AI 回复。
- 新增与改动：
  - **保存不再强制展开侧栏（`web/src/DocumentReader.tsx`）**：`handleSaveDraft` 移除 `setThreadsOpen(true)` / `setStatusFilter("all")`，用户手动收起侧栏后批注不会再把它顶开；新建线程仍写入 `threads` 状态并保持高亮即时渲染。
  - **点击高亮改为就地编辑面板（`web/src/DocumentReader.tsx`、`web/src/ArticleMarkdown.tsx`、`web/src/annotationEdit.ts`）**：
    - `ArticleMarkdown` 的 `onHighlightClick` 签名扩展为 `(targetId, el?)`，把被点击的 `<mark>` 元素一并回传，用于把面板定位到高亮下方；
    - 新增 `EditDraft` 状态、`editPanelRef`、`handleSaveEdit`；面板沿用 `.lm-selection-composer` 外观（`.lm-annotation-editor`），只含顶部颜色行、输入框和底部「保存 / 待处理」两个按钮，不展示原文引用；
    - 线程内批注保存走 `PATCH /api/v1/threads/{id}`（`question` + `color`，点「待处理」时附 `status=open`，由服务端自动置 `need_ai`）；仅存在于页面数据、尚无线程的高亮（`local:<markId>`）首次保存时通过 `POST /api/v1/threads` 带 `annotationId` 关联生成笔记型线程，此后同样可反复编辑；
    - 目标解析抽为纯函数 `resolveAnnotationEditTarget`（`web/src/annotationEdit.ts`），线程与页面高亮两种来源统一返回可编辑字段，未知目标返回 `null`；
    - 点击时若正处于划词状态（例如双击选中高亮里的词语）则不弹编辑面板，避免与新建批注面板叠加；开始划选新批注时也会关闭已打开的编辑面板。
  - **颜色双击直存（`web/src/DocumentReader.tsx`）**：新划选面板双击任一颜色立即以该颜色保存（`needAi=false`）；编辑面板双击颜色立即 `PATCH` 新颜色并关闭面板，不改动已有 AI 状态与回复；两处都补了 `title` 提示「双击直接用该颜色标注」。
  - **高亮颜色以线程为准（`web/src/ArticleMarkdown.tsx`）**：内联 `==高亮==` 的颜色改为优先取已关联线程的 `color`，其次才用原始标注颜色，使编辑颜色后正文立即变色。
  - **视频/播客/文档全屏一致覆盖**：视频整理稿、播客文字稿与本地 Markdown 在网页版均通过 `DocumentReader` + `ArticleMarkdown` 渲染，因此上述修复对视频全屏标注同样生效；扩展端视频全屏（`src/VideoTranscript.tsx` 的 `renderSentenceWithMarks`）本来就点击高亮即打开编辑面板，本轮未改动。
  - **样式（`web/src/styles.css`）**：新增 `.lm-annotation-editor textarea { max-height: 40vh; }`，长批注不出屏。
  - **测试（`tests/annotation-edit-target.test.ts`）**：新增 3 项单测，覆盖线程目标解析、页面高亮目标解析（含颜色兜底）与未知/空目标。
- 从 `0.3.84` 递增至 `0.3.85`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`（`index-C0S2QHjc.css`、`index-BTbKejmu.js`）。
- 验证：`npx tsc --noEmit` 通过；`npm run build`、`npm run build:web` 通过；Vitest **37 个文件、321 项全部通过**；已 `rsync` `server/static/` 至 `liserverlite:/opt/apps/localmark/static/` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，线上首页已引用新资源哈希 `index-BTbKejmu.js`，且线上产物中含新面板文案。
- 未验证：真实浏览器中重载页面后的现场交互（保存不弹侧栏、点击已批注高亮弹出编辑面板、双击颜色直存、视频整理稿标注表现一致）需用户强刷缓存后确认；本轮未提交 Git。

#### 会话补充

- 2026-12-08 · `podcast-import-doc-clean-unification`：按用户目标「新导入播客稿与重新清洗稿一致、正文无时间码」落地服务端改造：①`server/app/services/podcast.py` 新增 `PODCAST_IMPORT_CLEAN_INSTRUCTION`（正文不要时间码、章节标题 `## 章节名（MM:SS）`、10–14 章、`###` 小节、官方时间轴进 `> **参考注释**`、忠实不压缩），播客导入在 ASR 完成后先写入原始逐字稿页面并记录 v1，再调用 `doc_clean` 清洗并轮询，成功后 v2 标记「AI 整理成稿」，失败则保留原始稿并在任务阶段说明；原 `video_clean` 路径仅作为无 `doc_clean` 服务时的兼容回退。②`server/app/services/doc_clean.py` 的 `submit_clean_job`/`_run_job` 增加可选 `step_label` 覆盖，供播客版本命名。③本地用线上 `d4d5d10144311ff2` 的 v1 原始稿（69,037 字符）按同一 `_clean_markdown_pass` 逻辑实跑并迭代指令，最终版输出 46,680 字符、14 个带 `（MM:SS）` 的一级章节、0 个段首时间码、14 个 `参考注释` 块，正文长度校验通过；`pytest` **26/26 通过**。已 `rsync` `podcast.py`、`doc_clean.py` 至 `liserverlite:/opt/apps/localmark/app/services/` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true}`。未验证：线上真实新导入一轮完整 ASR + 清洗的效果待用户实测；本轮为服务端改动，不重建 `dist`，插件版本随当前 `0.3.85`。

### 0.3.84 · 2026-12-08 · 网页版卡片右上角媒介标识贴齐卡片右缘

- 原因：用户反馈网页版列表卡片右上角的媒介标识（播客麦克风、AI 稿星芒等）紧跟在标题后面，标题只有一行时如图标浮在卡片中部，没有像扩展仪表盘和侧边栏那样贴齐卡片右缘。
- 新增与改动：`web/src/styles.css` 新增 `.lm-card-head > .lm-card-title { flex: 1 1 auto; min-width: 0; }`。网页版卡片头部原本是 `[站点图标][标题][媒介标识]` 的 flex 行，标题没有 `flex-grow`，宽度只取内容宽度，媒介标识因此紧随标题；改为标题占满剩余宽度后，54px 预留槽位被推到内容区右缘。选择器限定在 `.lm-card-head` 下，避免影响分享管理面板等同样使用 `.lm-card-title` 的场景；悬停展开短词与标题零抖动逻辑未改。
- 从 `0.3.83` 递增至 `0.3.84`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`。
- 验证：`npm run build`、`npm run build:web` 通过（产出 `index-Bh-b4KWB.css`、`index-D2UIJAfi.js`）；Vitest **36 个文件、318 项全部通过**；已 `rsync` `server/static/` 至 `liserverlite:/opt/apps/localmark/static/` 并重启 `localmark-api.service`，服务 `active`，`/api/health` 返回 `{"ok":true,"service":"localmark-api"}`；线上页面显示 `Web v0.3.84`，实测首屏 30 张卡片媒介标识右缘与卡片内容右缘偏差均为 `0px`（单行与两行标题均对齐）。
- 未验证：扩展端仪表盘/侧边栏本轮未改样式，其既有右对齐行为需重载扩展 `v0.3.84` 后现场确认；用户浏览器若命中旧缓存需强刷网页。

#### 会话补充

- 2026-12-08 · `podcast-import-and-reclean-status-inspection`：只读核查 `liserverlite` 上三件事的实况并答复用户。①极乐迪斯科《地理与历史》播客此前两次失败（`b2f8f68d1ac4480b` 00:40:41、`31580de25284424d` 00:51:13）均为 `systemctl` 重启（部署）打断，非转写错误；第三次任务 `65bef400fb404ec1` 自 00:52:26 正常执行，00:52–01:01 下载 94MB 音频并转码 188MB WAV，01:01–01:10 完成 SenseVoice 识别（566 段），01:10–01:13 完成 16 段 DeepSeek 整理并入库（`page_id=d4d5d10144311ff2`），状态 `AI 精整与入库完成`。②原型 `180cb88dcab23d84` 从 v1 重洗成功（`dfe8dd5c9197434b9eaeeb79ccbda87f`，11/11 段，生成 v4）。③极乐迪斯科 `0134340a8ff7397d` 从 v1 重洗失败（`9f6df490c97a49ccae347d4efaea16c2`，0/11 段，`The read operation timed out`，`doc_clean.py` 单块请求 `timeout=240`），未生成新版本、v3 保持 40098 字，可直接重试。另核查到内存 3.5GB 中 swap 2GB 已满、`/tmp` 留有 3 份中断任务临时目录约 663MB、磁盘占用 84%。本轮仅只读排查与答复，无插件功能改动，版本保持 `0.3.84`，不重建 `dist`。
- 2026-12-08 · `podcast-timestamp-prompt-verification`：用户质疑新导入播客 `d4d5d10144311ff2` 的 AI 稿为何仍出现 `[MM:SS]` 时间码。核查确认该页 v2「AI 整理成稿」由播客导入链路生成：`server/app/services/podcast.py` 的 `HERMES_PODCAST_CLEAN_RULES` 明确要求章节标题带 `（MM:SS–MM:SS）`、正文每段以 `**[MM:SS]**` 开头，`server/app/services/video_clean.py` 的 `CHUNK_SYSTEM_PROMPT` 第 6 条也强制段首时间码；而「不要时间戳」规则位于 `server/app/services/doc_clean.py`（`NO_TIMESTAMP_INTENT_RE` 与默认清洗规范），只作用于「AI 清洗 / 重新清洗」链路，两条链路的格式规范此前未统一。附带发现摘要目录编号不连续（01/02…01/09/10/09/08/15），因摘要提示词期望正文为 `### 编号. 标题（MM:SS）`，实际正文使用中文序号。本轮仅只读核查与解答，无插件功能改动，版本保持 `0.3.84`，不重建 `dist`。
- 2026-12-08 · `clean-prompts-inventory-docs`：按用户要求盘点清洗提示词并输出两份审阅文档：`localmark-prompts-doc-clean.md`（文档清洗 / 重新清洗链路：`DOC_CLEAN_SYSTEM_PROMPT`、`DOC_BLUEPRINT_SYSTEM_PROMPT`、`MARK_ALIGN_SYSTEM_PROMPT`，短/长文流程、参数、校验与重试、用户消息模板）与 `localmark-prompts-podcast-video.md`（播客 / 视频整理链路：`PREPASS_SYSTEM_PROMPT`、`CHUNK_SYSTEM_PROMPT`、`SUMMARY_SYSTEM_PROMPT`、`HERMES_PODCAST_CLEAN_RULES`，三阶段流程、参数、时间码强制与目录编号问题）。结论为两条链路共 6 个 system prompt 加 1 条播客覆盖规范：文档链路支持用户指令且默认正文不留时间戳，播客链路不支持指令、强制时间码且无重试。本轮仅文档整理，无插件功能改动，版本保持 `0.3.84`，不重建 `dist`；两份文档生成在 `/Users/ahs/.hermes/cache/scratch/`，未写入仓库。
- 2026-12-08 · `podcast-vs-doc-clean-prompt-replace-assessment`：评估「直接用文档清洗提示词替换播客整理提示词」的可行性。结论为不可做字符串级直接替换：文档提示词面向整篇 Markdown 与 `[Bxxx]` 蓝图分章，播客链路输入是 `[MM:SS]` 字幕批次且无蓝图/摘要阶段；两套时间码规范相反；`SUMMARY_SYSTEM_PROMPT` 期望 `### 编号.` 与文档链路的 `##` 章节冲突；播客链路缺少用户指令入口、正文校验、自动重试与版本机制，换提示词不会带来这些能力。给出三级方案：A 抽共享格式规范只统一风格；B 给播客导入加整理指令并修正摘要编号；C 播客先落原始稿页面再复用 `doc_clean` 全流程。本轮仅方案评估，无插件功能改动，版本保持 `0.3.84`，不重建 `dist`。

### 0.3.83 · 2026-12-08 · 三端统一「风格 3 实心单色分色媒介图标 + 形态 C 预留悬停展开」及网页版卡片样式同步上线

- 原因：落实用户定稿的 **风格 3（实心微雕 Solid）+ 形态 C（无框纯图标、右侧预留 54px 槽位、悬停在图标右侧展开短词且标题零抖动）+ 鲜明分色** 媒介角标方案，并将网页版列表卡片同步统一为方案 C 紧凑底栏与四阶段进度条，部署至线上解决网页版仍停留在 `Web v0.3.79` 的问题。
- 新增与改动：
  - **共享媒介图标组件（`src/MediaBadge.tsx`）**：
    - 新增 `MediaBadge` 与 `resolveMediaBadgeKind`，为 5 类媒介提供统一实心微雕 SVG 图标（网页地球仪 / 视频播放框 / 播客麦克风 / AI 稿星芒 / 手写稿钢笔）及独立鲜明分色（深色：`#60a5fa` / `#fb7185` / `#fbbf24` / `#c084fc` / `#34d399`；浅色同步高对比色阶）；
    - 采用无边框纯图标 + 右侧固定预留 `54px` 槽位，常态图标靠右对齐，悬停或聚焦卡片时在图标右侧平滑展开短词，左侧标题宽度恒定不抖动。
  - **扩展与网页版三端统一（`src/PageCard.tsx`、`src/ui.css`、`web/src/App.tsx`、`web/src/styles.css`）**：
    - 扩展侧边栏、扩展仪表盘与网页版卡片右上角统一替换为 `MediaBadge`；
    - 网页版卡片同步启用方案 C 底栏（当年日期简写 `MM-DD` / 跨年 `YYYY-MM-DD`、统计数字 `16px`、`.lm-page-card` 启用 `container-type: inline-size` 窄卡自动隐藏四阶段短词）并展示 `StageChevron` 四阶段进度。
  - **测试（`tests/selection-popover-and-qa-stats.test.ts`）**：新增 `resolveMediaBadgeKind` 五类媒介归类单测。
  - **线上部署（`liserverlite`）**：已将最新 `server/app/`（含 `0.3.80` 四阶段 `contentStage` 字段）与 `server/static/`（`index-Cc0rdh7I.js`、`index-1TU8jA3T.css`）同步至 `liserverlite:/opt/apps/localmark/` 并重启 `localmark-api.service`。
- 从 `0.3.82` 递增至 `0.3.83`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.83`）；`npm run build:web` 通过（产出 `index-Cc0rdh7I.js`、`index-1TU8jA3T.css`）；Vitest **36 个文件、318 项全部通过**；线上 `localmark-api.service` `active`，`https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，线上首页已返回最新静态资源哈希。
- 未验证：真实 Chrome 重载扩展 `v0.3.83` 并强刷线上网页版（核对 `Web v0.3.83`）现场查看三端实心分色媒介图标、悬停展开无抖动及四阶段进度条待用户确认。

### 0.3.82 · 2026-12-08 · 卡片底栏方案 C 单行精简与窄卡自适应防挤压

- 原因：按用户选定的方案 C 解决窄卡（仪表盘 3 列或侧边栏）底栏统计数字被迫竖排叠放及右侧日期贴边裁切问题，在不增加卡片垂直高度的前提下提升宽度缩放稳定性。
- 新增与改动：
  - **日期精简（`src/PageCard.tsx`）**：新增 `formatCardDate`，当年条目简写为 `MM-DD`（跨年保留 `YYYY-MM-DD`），悬停 tooltip 仍展示完整创建时间。
  - **底栏紧凑样式与容器查询自适应（`src/ui.css`）**：
    - `.webpage-card` 启用 `container-type: inline-size`（`container-name: webpage-card`）；
    - 仅针对 `.webpage-card` 将统计数字收小至 `16px`、标签 `11px` 并收紧间距（保持分类/标签目录卡片原有 `25px` 大数字不变），`.page-card-footer-right` 增加 `min-width: 0; max-width: 100%` 防溢出；
    - 通过 `@container webpage-card (max-width: 245px)` 在窄卡宽度下自动隐藏四阶段短词，仅保留 4 个微缩箭头（悬停查看完整阶段说明）。
  - **测试（`tests/selection-popover-and-qa-stats.test.ts`）**：新增 `formatCardDate` 当年/跨年格式单测。
- 从 `0.3.81` 递增至 `0.3.82`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.82`）；Vitest **36 个文件、317 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.82` 并刷新仪表盘/侧边栏，在不同窗口宽度下核对卡片底栏单行精简与窄卡自动隐藏阶段短词效果待用户现场确认。

#### 会话补充

- 2026-12-08 · `media-icon-and-unified-card-mockup`：向用户说明线上网页版尚未显示四阶段进度是因为线上仍停留在 `Web v0.3.79`（`0.3.80` 起的网页端静态资源与服务端字段尚未部署至 `liserverlite`），并按要求制作可交互选型 Mockup（`media_icon_and_unified_card_mockup.html`），覆盖 4 套风格统一的纯单色 SVG 媒介图标（极简细线 / 单色轻透 Duotone / 实心微雕 / 几何徽标，对应网页、视频、播客、AI 稿、手写稿 5 类）、3 种右上角角标形态（纯图标 / 轻底微框 / 悬停展开短词）以及深浅主题三端统一卡片预览，待用户选定方案后统一改造扩展与网页版并部署。本轮仅样式方案 Mockup，无插件功能改动，版本保持 `0.3.82`，不重建 `dist`。
- 2026-12-08 · `media-icon-distinct-colors-and-doc-origin-qa`：按用户反馈更新 `media_icon_and_unified_card_mockup.html`，为 5 类媒介图标分配独立分色（网页蓝、视频玫红、播客琥珀橙、AI 稿紫罗兰、手写稿翡翠绿）并增加「鲜明分色 / 柔和低饱和」切换；同时解答「AI 稿与手写稿的区别」（底层均为 `markdown_doc`，共享全屏阅读、标注、AI 追问与清洗能力，区别仅在于 `docOrigin` 来源语义及筛选/角标分类）。本轮仅 Mockup 调整与问答，无插件功能改动，版本保持 `0.3.82`，不重建 `dist`。
- 2026-12-08 · `inspect-recleaned-podcast-docs-structure`：只读核查线上 `liserverlite` 数据库中两篇重洗后的机核播客文档（`180cb88dcab23d84`《原型 Vol.0｜原型是什么？》v3 与 `0134340a8ff7397d`《探寻《极乐迪斯科》的创作源流》v3）及 `doc_clean_jobs` 历史，向用户说明当前文档结构：两篇均由「头部元信息 + 前半篇机核官方时间轴注释卡片（占全篇约 50%–65%）+ 后半篇主播真实口述逐字稿」拼接而成，具体正文分别自 `## 原始逐字稿（未精校）`（L289）与 `## 极乐迪斯科创作源流：从《No Truce with the Furies》到塔林`（L477）开始；同时定位新版蓝图清洗未将官方时间轴融入正文的根因为 v3 是基于已被旧版改名的 v2（而非 v1 原始逐字稿）继续清洗，导致 `extract_reference_and_body` 未命中分离标记，建议切回 v1 重新清洗。本轮仅只读排查与解答，无插件功能改动，版本保持 `0.3.82`，不重建 `dist`。
- 2026-12-08 · `media-icon-hover-reserved-slot-mockup`：按用户反馈将 `media_icon_and_unified_card_mockup.html` 的「形态 C」改为无边框纯图标 + 右侧固定预留 `54px` 槽位（设为默认选中），常态图标靠右对齐、悬停时在图标右侧平滑展开短词，左侧标题宽度始终恒定不回流抖动。本轮仅 Mockup 调整，无插件功能改动，版本保持 `0.3.82`，不重建 `dist`。

### 0.3.81 · 2026-12-07 · 仪表盘「媒介」与「问答状态」筛选并入「筛选网页」面板

- 原因：仪表盘顶栏此前新增的「全部媒介」与「全部问答状态」两个原生下拉框缺少样式且在顶栏换行拉宽，视觉割裂。按用户反馈将其从顶栏移除，改为统一风格的胶囊子分组放入「筛选网页」折叠面板下方。
- 新增与改动：
  - **筛选模型与胶囊子分组（`src/TagFilters.tsx`、`src/TagBrowser.tsx`）**：
    - `TagFilter` 新增 `source` 与 `threadStatus` 可选字段，`matchesTagFilter` 统一支持按媒介（网页 / 视频 / 播客 / 本地 AI 稿 / 本地手写稿）与问答状态（待 AI 回复 / 待我验收 / 已解决）过滤；
    - `TagFilters` 新增 `showSource` / `showThreadStatus` 开关，在「小标签」下方渲染「媒介（单选）」与「问答状态（单选）」两个可折叠胶囊子分组，带交叉过滤计数、折叠态已选徽章、纳入「已选 N 项」统计与「清空筛选」一键重置，并持久化各分组折叠状态。
  - **仪表盘顶栏清理与联动（`src/dashboard.tsx`）**：
    - 移除顶栏 `.dashboard-source-select` 两个原生 `<select>` 下拉框；
    - `TagBrowser` 开启 `showSourceFilter` 与 `showThreadStatusFilter`，批量选择重置、`BulkToolbar` 可见项及分类数据更新均与新筛选字段保持联动。
  - **测试（`tests/selection-popover-and-qa-stats.test.ts`）**：新增 `matchesTagFilter` 针对媒介与问答状态筛选的单测。
- 从 `0.3.80` 递增至 `0.3.81`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.81`）；Vitest **36 个文件、316 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.81` 并刷新仪表盘页面核对顶栏恢复紧凑以及「筛选网页」内「媒介」「问答状态」子分组样式与联动待用户现场确认。

#### 会话补充

- 2026-12-07 · `card-footer-crowding-diagnosis`：根据用户提供的仪表盘 `v0.3.81` 截图排查卡片底栏拥挤与变形原因：①`CardFlow` 默认 `minWidth = 230px` 使中间栏排成 3 窄列（卡片内宽约 210px），而底栏同一行同时容纳 `25px` 大号统计数字（`result-stats`）与 `flex: none` 的四阶段箭头+短词+完整日期（约 146px），总宽超限导致左侧多组统计被迫竖排叠放、右侧日期触边裁切；②给出三种改造方向（方案 A 底栏统计与「阶段+日期」分两行并收敛统计字号、方案 B 提高 `CardFlow` 最小列宽提升呼吸感、方案 C 精简日期/箭头占位并加防溢出兜底）供用户选择。本轮仅只读排查与方案建议，无插件功能改动，版本保持 `0.3.81`，不重建 `dist`。
- 2026-12-07 · `blueprint-driven-doc-and-video-clean`：按用户确认落地文档/播客与视频统一的长短区分及蓝图驱动清洗架构（仅服务端改造，未改动 Chrome 扩展源码，版本保持 `0.3.81`，不重建 `dist`）：①改造 `server/app/services/doc_clean.py`：短文档（`<= 8,000` 字）走单次全量清洗（`max_tokens=8192`）；长文档自动分离头部元信息、`## 官方时间轴导览` 与主逐字稿正文，将正文编排为 `[B001]`… 编号块，Stage 1 一次性送入全文（上限 `75,000` 字）由 DeepSeek 输出统一结构蓝图 JSON（`include_timestamps` / `style_rules` / `terminology` / 连续覆盖的 `chapters` 与 `subsections`），Stage 2 按蓝图章节边界分批生成（复用公共前缀以命中提示词缓存，并按章节时间段注入对应官方时间轴切片，`max_tokens=8192`），Stage 3 后置去除连续重名标题并在用户禁止时间戳时强制清理残留时间戳；②升级 `server/app/services/video_clean.py`：Prepass 与 Summary 采样上限分别由 `16,000` / `22,000` 字提升至 `70,000` 字、`description` 截断上限由 `600` 字提升至 `12,000` 字（修复播客导入时 `HERMES_PODCAST_CLEAN_RULES` 与官方时间轴被截断的问题）、正文 `max_tokens` 提至 `8192`，并新增 `chunk_cues_by_chapters` 实现短视音频（`<= 6,500` 字且 `<= 15` 分钟无多章）单次全量整理、长内容按蓝图章节边界切分；③新增单测 `test_long_podcast_blueprint_pipeline_and_postprocess` 与 `test_video_clean_chapter_chunking_and_short_fast_path`（`server/tests/test_doc_clean_and_versions.py`），服务端 pytest **25/25 全部通过**。
- 2026-12-07 · `deploy-blueprint-clean-services`：已将 `server/app/services/doc_clean.py` 与 `server/app/services/video_clean.py` 通过 `rsync` 同步部署至 `liserverlite:/opt/apps/localmark/app/services/` 并重启 `localmark-api.service`，实测服务状态 `active` 且公网 `https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`。本轮仅服务端部署，无插件功能改动，版本保持 `0.3.81`，不重建 `dist`；线上实测重洗 `0134340a8ff7397d` 效果待用户现场确认。
- 2026-12-08 · `card-layout-solutions-mockup`：按用户要求制作可交互 HTML 对比 Mockup（`card_layout_solutions_mockup.html`），提供列表容器宽度滑块（250px–980px）与 4 个预设宽度，支持切换「现状 (v0.3.81)」「方案 A：底栏分两行」「方案 B：调宽最小列宽 280px」「方案 C：单行精简」及「组合：A + 260px」，直观对比宽度缩放临界点下的卡片防挤压表现，待用户定稿后实施。本轮仅样式方案 Mockup，无插件功能改动，版本保持 `0.3.81`，不重建 `dist`。

### 0.3.80 · 2026-12-07 · 全媒介四阶段（原始 / 文本 / MD / 清洗）C1 紧凑与展开版箭头进度条

- 原因：落实全媒介内容四阶段生命周期（`1 原始 → 2 文本 → 3 Markdown → 4 清洗`），按用户通过交互式 Mockup 定稿的 **C1（纯图形微缩箭头 + 当前短词，柔和低饱和按阶段分色）** 方案落地三端卡片，避免与卡片右侧 5 点评分（`RatingDots`）视觉冲突，并在空间更宽裕的当前页面/详情/阅读器顶栏采用同视觉语言的轻量展开版箭头条。
- 新增与改动：
  - **四阶段推断与服务端字段（`server/app/repositories/base.py`、`server/app/repositories/sqlite_repo.py`、`server/app/services/pages.py`、`src/model.ts`、`web/src/api.ts`）**：
    - `PageRepository` 新增 `get_cleaned_page_ids` 批量查询 `document_versions` 中的 `stage = 'cleaned'` 存档；
    - `infer_content_stage`（服务端）与 `inferPageContentStage`（前端共享模型）统一按媒介与正文/版本特征自动推断 `contentStage`（`1 | 2 | 3 | 4`），覆盖所有存量网页、视频、播客与 Markdown 文档；`GET /api/pages` 摘要与 `GET /api/pages/{id}` 详情同步输出 `contentStage`。
  - **共享箭头阶段组件与三端落地（`src/StageChevron.tsx`、`src/PageCard.tsx`、`src/sidepanel.tsx`、`src/ui.css`、`web/src/App.tsx`、`web/src/DocumentReader.tsx`、`web/src/styles.css`）**：
    - 新增共享组件 `StageChevron`，支持 `compact`（C1：4 个 `11×7px` 纯图形微缩箭头 + 当前阶段短词 `原始 / 文本 / MD / 清洗`）与 `expanded`（4 格带文字轻量斜切箭头条）两种形态，采用柔和低饱和按阶段分色（灰 / 琥珀 / 天蓝 / 翡翠绿）并兼容网页端深浅主题；
    - 扩展侧边栏列表、扩展仪表盘与网页版列表卡片均在底栏日期左侧展示 C1 紧凑箭头（零新增行高）；
    - 扩展侧边栏「当前页面」、网页版详情头及 `DocumentReader` 顶栏展示展开版箭头条，其中 `DocumentReader` 切换历史版本时自动随所看版本的 `stage` 联动更新。
  - **测试（`tests/content-stage.test.ts`、`server/tests/test_content_stage.py`）**：新增全媒介四阶段推断与清洗版本覆写单测。
- 从 `0.3.79` 递增至 `0.3.80`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.80`）；`npm run build:web` 通过（产出 `index-BLKvKdwa.js`、`index-BSC1ebSD.css`）；Vitest **36 个文件、315 项全部通过**；服务端 pytest **23 项全部通过**。
- 未完成与未验证：
  - 服务端更新后的 `server/app/` 与 `server/static/` 尚未部署至线上 `liserverlite`（需确认后执行同步并重启 `localmark-api.service`）；
  - 真实 Chrome 重载 `v0.3.80` 并刷新网页核对三端卡片 C1 样式及侧栏/阅读器展开版箭头待用户现场确认。

#### 会话补充

- 2026-12-07 · `doc-clean-chunking-and-context-limit-diagnosis`：只读核查线上播客文档 `0134340a8ff7397d`（《探寻《极乐迪斯科》的创作源流》）v1 原文（57,696 字符）与 v2 AI 重新清洗稿（38,718 字符）及 `server/app/services/doc_clean.py` 源码，解答“为何整体逻辑不统一、是否因 DeepSeek 上下文塞不下全文”：①定位根因并非 DeepSeek-V3 输入上下文（128K tokens，全文仅约 3.5 万–4.5 万 tokens）塞不下，而是单次最大输出上限（8K tokens，约 1 万–1.3 万字，代码里仅设 `max_tokens=4096`）无法一次输出约 4 万字完整清洗稿，叠加当前 `doc_clean.py` 仅采用 `max_chars=4200` 机械切片（该文档被切成 16 块：chunk 01–04 为官方时间轴、chunk 05–16 为逐字稿）且无全局预通读/目录蓝图，导致时间轴与逐字稿完全割裂、各块标题层级漂移（`##`/`###`/`####` 混用及重复标题）以及 chunk 10 违反指令残留时间戳；②给出「全文一次性输入生成全局章节与时间轴映射蓝图（JSON）+ 按章节边界分批生成正文（复用前缀缓存）+ 后置一致性校验」的改造方向（待用户确认是否实施）。本轮仅只读排查与问答，无插件功能改动，版本保持 `0.3.80`，不重建 `dist`。
- 2026-12-07 · `video-clean-blueprint-assessment`：核查 `server/app/services/video_clean.py` 评估视频整理是否需要「先输出蓝图再分批生成」架构：①确认视频整理原本已具备三阶段蓝图流程（Stage 1 全局 Prepass 输出术语/说话人/语体/章节 JSON -> Stage 2 带蓝图分块整理 -> Stage 3 全篇摘要）；②指出中短视频（20–30 分钟以内）远未触及 128K 上下文上限（15 分钟以内甚至单次输出即可完成），但 45 分钟–2 小时以上长视频（如 GDC/深度访谈）同样会触及 8K 单次输出上限且受限于现有保守参数（Prepass 超过 `16,000` 字即抽样跳读、正文按 `240` 秒机械切而非按蓝图章节切、Summary 超过 `22,000` 字抽样、`max_tokens=4096`），建议后续将 `doc_clean.py` 与 `video_clean.py` 统一升级为「大窗口全文蓝图 + 按章切分 + `max_tokens=8192`」。本轮仅只读评估与问答，无插件功能改动，版本保持 `0.3.80`，不重建 `dist`。

### 0.3.79 · 2026-12-07 · 服务端统一默认 DeepSeek Key，前端免配 Key 直连整理

- 原因：此前视频整理强依赖 Chrome 扩展本地填写 DeepSeek API Key，网页端播客整理则依赖服务端环境变量，导致跨端配置割裂且线上播客跳过 AI 整理。按用户要求统一由服务器配置默认 DeepSeek Key，前端默认不再要求用户填写 Key。
- 新增与改动：
  - **服务端默认 Key 兜底（`server/app/routes/asr.py`）**：
    - `POST /api/asr/clean-jobs` 的 `deepseekApiKey` / `deepseekModel` / `deepseekBaseUrl` 改为可选，留空时自动回退至服务端环境变量 `LOCALMARK_DEEPSEEK_API_KEY`（及默认模型/地址），与播客整理链路保持一致。
  - **扩展前端免填 Key（`src/background.ts`、`src/VideoAiSettings.tsx`）**：
    - `video-clean-start` 移除本机未填 DeepSeek API Key 时的前端拦截，仅在用户主动填写覆盖值时随请求附带；
    - 扩展设置页明确标注 DeepSeek API Key 为可选项（留空默认使用服务端配置）。
  - **线上服务器配置与部署（`liserverlite`）**：
    - 通过 `/etc/systemd/system/localmark-api.service.d/deepseek.conf`（`600` 权限）配置 `LOCALMARK_DEEPSEEK_API_KEY`，同步 `server/app/routes/asr.py` 并重启 `localmark-api.service`。
- 从 `0.3.78` 递增至 `0.3.79`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.79`）；Vitest **35 个文件、310 项全部通过**；服务端 pytest **20 项全部通过**；线上 `localmark-api.service` `active`，`/api/health` 正常，`/api/v1/podcasts/config` 返回 `{"hasDeepseekKey":true,"asrProvider":"local"}`。
- 未验证：真实 Chrome 重载 `v0.3.79` 后留空本地 DeepSeek Key 发起视频整理及网页端新导入播客自动走 AI 整理待用户现场确认。

#### 会话补充

- 2026-12-07 · `deploy-v0378-web-with-version-badge-and-lifecycle-design`：响应用户截图反馈（网页版仍为旧版样式、希望网页版也显示版本号、以及梳理全媒介统一生命周期进度状态）：①在 `scripts/build-web.mjs` 注入 `__LOCALMARK_VERSION__`，在 `web/src/App.tsx` 主页状态栏与右下角悬浮球菜单底端显示 `Web v0.3.79`；②将最新 `server/app/` 与 `server/static/`（`index-BkXw2Vrl.js`、`index-C-boJHXf.css`）经 rsync 部署至 `liserverlite:/opt/apps/localmark/` 并重启 `localmark-api.service`，实测公网 `/api/health` 返回 `{"ok":true,"service":"localmark-api"}` 且首页已返回最新静态资源哈希；③就用户提出的「原始来源（网页/文档/音频/视频）-> 统一 Markdown 文档层 -> 可选 AI 重整稿 -> 标注与问答审阅」统一阶段进度条构想给出精炼架构回应与待确认方向。本轮未改动扩展源码，版本保持 `0.3.79`，不重建 `dist`；网页端强刷确认新样式与版本号待用户现场核验。
- 2026-12-07 · `four-stage-content-lifecycle-placement-design`：与用户定名全媒介四阶段状态为「①原始 → ②文本 → ③Markdown → ④清洗」，并明确三个核心展示位置（三端通用卡片、扩展侧边栏「当前页面」、网页版详情与 Markdown 阅读器顶栏），给出具体 UI 呈现、存量内容自动推断规则与两项小细节供用户确认。本轮仅方案设计讨论，无插件功能改动，版本保持 `0.3.79`，不重建 `dist`。
- 2026-12-07 · `podcast-step-badge-misleading-and-doc-reclean-design`：核对用户截图中的两篇机核播客任务（《探寻〈极乐迪斯科〉的创作源流》《原型 Vol.0｜原型是什么？》），结合 `server/app/services/podcast.py` 与 `web/src/App.tsx` 确认两篇仍为未精校原始逐字稿（`cleanUsed: false`，阶段文案为“语音转写与入库完成（未精校逐字稿）”）；指出 `3. AI 分段整理` 亮绿系前端步骤条仅按 `job.status === "done"` 无条件标绿的展示缺陷，且服务端新配置的 `LOCALMARK_DEEPSEEK_API_KEY` 仅对后续任务生效、不会自动回补旧文档。随后按用户确认的方案完成服务端与网页端全链路落地：①数据库（`server/app/db.py`）新增 `document_versions`（全阶段步骤存档链，含 `parent_version_id`、`stage`、`step_label`、`instruction`、`annotations_snapshot_json`）与 `doc_clean_jobs`（持久化异步清洗任务）；②新增 `server/app/services/doc_clean.py`（并接入 `docs_v1.py`、`podcast.py`、`routes/docs_v1.py`），实现存量文档自动补建 v1 底稿、播客入库留存原始逐字稿+AI 整理双步骤、所有 Markdown 文档异步分块 AI 清洗/重新清洗（支持自定义修改指令）、以及「有原文标注时自动继承定位 + 改后数量/长度/正文存在性校验 + 未通过自动重试（无标注则跳过）」；③前端（`web/src/DocumentReader.tsx`、`web/src/api.ts`、`web/src/styles.css`、`web/src/App.tsx`）新增阅读页顶栏版本前后切换器与步骤存档下拉（支持历史预览与设为当前版）、「AI 清洗 / 重新清洗」按钮与简洁指令弹窗、顶部非阻塞异步进度条，并修复播客导入页未执行 AI 整理时第 3 步误标绿的缺陷（改为虚线灰标“未执行”）。验证：新增 `server/tests/test_doc_clean_and_versions.py`，pytest **22/22 全部通过**；Vitest **35 个文件、310 项全部通过**；`npm run build:web` 产出 `index-InA2lfBK.js`、`index--dyMWxI6.css`；已 rsync 部署至 `liserverlite:/opt/apps/localmark/` 并重启 `localmark-api.service`（`active`）。本轮未改动 Chrome 扩展源码，版本保持 `0.3.79`，不重建 `dist`；线上强刷网页端实测阅读页版本切换、AI 清洗与播客步骤条待用户现场确认。
- 2026-12-07 · `four-stage-card-style-mockup`：针对用户指出四阶段圆点样式与卡片右侧 5 点评分（`RatingDots`）视觉重叠的问题，参照 `src/PageCard.tsx` 与 `web/src/styles.css` 真实卡片结构制作交互式 HTML 样式选型 Mockup（6 套非圆点方案：四段微缩横条、阶梯信号柱、箭头流程分段条、左侧纵向分段边轨、纯文字链路面包屑、单胶囊分数徽章，支持四阶段混合/统一切换、分阶段配色切换及点击循环切换阶段），待用户选定最终视觉方案后再进入实现。本轮仅样式方案 Mockup，无插件功能改动，版本保持 `0.3.79`，不重建 `dist`。
- 2026-12-07 · `four-stage-chevron-compact-mockup`：用户确认偏好方案 C（箭头流程分段条），但希望缩小尺寸并移至更次要的小位置以降低卡片占地。保留原 6 方案 Mockup 不变，新增 `four_stage_chevron_compact_mockup.html` 提供 6 套方案 C 缩小紧凑变体（C1 底栏纯图形微缩箭头+当前词、C2 底栏仅当前步展开折叠箭头、C3 底栏单字紧凑箭头链、C4 标题右上角纯图形微缩箭头、C5 评分圆点下方极细箭头、C6 标题右上角折叠箭头）及「柔和低饱和 / 标准」切换，待用户定稿后实施。本轮仅样式方案 Mockup，无插件功能改动，版本保持 `0.3.79`，不重建 `dist`。
- 2026-12-07 · `four-stage-style-c1-confirmed`：用户正式选定 **C1（底栏日期左侧的 4 个纯图形微缩箭头 + 当前阶段短词）** 作为卡片四阶段展示样式；待确认配色模式（默认柔和低饱和 + 按阶段分色）及详情/阅读器顶栏是否复用展开版箭头条后即可开工实现。本轮仅方案定稿确认，无插件功能改动，版本保持 `0.3.79`，不重建 `dist`。

### 0.3.78 · 2026-12-07 · 禁用划词弹窗开关、三端统一划词浮窗与网页/视频 AI 追问闭环、卡片统一问答指标及手动上传 Markdown 文档

- 原因：落实 `doc/划词弹窗统一、网页与视频AI追问闭环及媒介体验设计方案.md`（并按用户批注定稿：本期暂不做网页 DeepSeek AI 整理、卡片 AI 指标统一为单一 `N 问答` / `done/total 问答`），解决网页划词双弹窗问题，并在普通网页与视频文字稿上打通与 Markdown 文档对齐的「提交待处理 -> AI 回复 -> 高亮状态提示 -> 审阅验收」完整闭环。
- 新增与改动：
  - **禁用划词弹窗规则与防双弹窗（`src/selection-popover-rules.ts`、`src/content.tsx`、`src/sidepanel.tsx`、`src/sidepanel.css`）**：
    - 新增 `localmark.selectionPopoverDisabled` 本地规则，默认预置 LocalMark 网页版域名（如 `localmark.humensmoc.com` 及自定义云端域名），侧边栏「当前页面」提供「本页禁用划词 / 本域名禁用划词」即时切换开关，不搞隐形特例；
    - `content.tsx` 监听 `chrome.storage.onChanged` 即时生效并收起未保存划词草稿，补充 `!chrome.runtime?.id` 保护防止扩展重载瞬间旧脚本残留弹窗；视频字幕面板保持独立不受影响。
  - **后端线程幂等与统计（`server/app/repositories/sqlite_repo.py`、`server/app/repositories/base.py`、`server/app/services/threads_v1.py`、`server/app/services/pages.py`、`server/app/routes/threads_v1.py`）**：
    - `POST /api/v1/threads` 在携带 `annotationId` 时按 `(user_id, page_id, annotation_id)` 幂等复用/升级已有线程；
    - 新增 `GET /api/v1/threads/stats` 返回每页 `{ open, pendingReview, resolved, totalReplies }`，`/api/pages` 同步补充 `totalThreadReplyCount`；`_infer_source_type` 对齐 B 站/YouTube/GDC 与小宇宙/机核/Apple Podcasts 默认来源归类。
  - **三端统一划词浮窗、二维高亮样式与扩展 AI 审阅闭环（`src/cloud-store.ts`、`src/background.ts`、`src/anchors.ts`、`public/highlights.css`、`src/content.tsx`、`src/VideoTranscript.tsx`、`src/video-transcript.css`、`src/ui.css`、`src/sidepanel.tsx`、`src/PageCard.tsx`、`src/TagBrowser.tsx`、`src/dashboard.tsx`、`src/model.ts`）**：
    - 普通网页（`content.tsx`）、视频字幕/整理文字版（`VideoTranscript.tsx`）与网页阅读器（`DocumentReader.tsx`）三端划词浮窗统一为底部并排「保存」（`Enter`）与「待处理」（`Cmd/Ctrl+Enter`）双按钮；
    - 后台 `cloud-thread-ask` 提交待处理时自动补齐未上传的视频整理稿或网页正文快照并同步至云端再建线程，广播 `threads-changed`；
    - 实现二维高亮样式首版（保留用户高亮底色，`open` 加虚线下划线，`pending_review` 加实线下划线 + 翡翠绿提示圆点，`resolved` 恢复干净高亮）；
    - 侧边栏「当前页面」支持直接展开看 AI 回复、把旧标注点「待处理」、继续追问、点「确认验收」及查看网页端新建线程；侧边栏与仪表盘补齐媒介筛选、问答状态筛选、统一来源标签（含「网页」）与单一 `N 问答` / `done/total 问答` 卡片指标。
  - **网页版阅读器切换、媒介联动入口与手动上传 Markdown 文档页（`web/src/api.ts`、`web/src/ArticleMarkdown.tsx`、`web/src/DocumentReader.tsx`、`web/src/App.tsx`、`web/src/styles.css`）**：
    - `DocumentReader` 合并展示未建线程的本地 `annotations`/`videoMarks`（一键「待处理」升级）并支持点击正文高亮联动展开右侧线程；
    - 普通网页保存全文后在网页版直接进入 `DocumentReader` 三栏全屏阅读与追问，侧边栏支持切换普通网页默认打开方式（「原网页 / 阅读器」）及「阅读器查看」按钮；未保存全文的网页卡片详情页同样支持「待处理 / 看回复 / 追问 / 验收」；
    - 网页版顶部媒介标签页联动显示导入/上传按钮（仅「播客」页显示 `+ 导入播客`，仅「文档 / AI 稿 / 手写稿」页显示 `+ 上传文档`），新增独立「上传 Markdown 文档」页面支持多文件拖拽/选择或粘贴 `.md` 入库并一键进入全屏阅读。
  - **测试（`tests/selection-popover-and-qa-stats.test.ts`、`server/tests/test_docs_and_threads.py`）**：新增禁用规则、默认来源标签、阅读器打开模式、`done/total 问答` 指标、线程按 `annotationId` 幂等复用与 `/api/v1/threads/stats` 单测。
- 从 `0.3.77` 递增至 `0.3.78`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.78`）；`npm run build:web` 通过（产出 `index-B2zDlJT0.js`、`index-C-boJHXf.css`）；Vitest **35 个文件、310 项全部通过**；服务端 pytest **20 项全部通过**。
- 未完成与未验证：
  - 服务端新版 `server/app/` 与 `server/static/` 尚未同步部署至线上 `liserverlite`（需确认后执行 rsync 部署并重启 `localmark-api.service`）；
  - 真实 Chrome 重载 `v0.3.78` 并刷新网页核对禁用划词开关、统一浮窗、「待处理」高亮状态及侧栏/网页版审阅闭环待用户现场确认。

### 0.3.77 · 2026-12-07 · 多来源 Markdown 统一存储、全屏精读页（含目录与 AI 追问线程）及小宇宙播客转写接入

- 原因：落实 `doc/多来源Markdown统一存储、全屏阅读与AI追问需求文档.md` 的 P1（后端统一存储 + API Token + 增量同步 CLI）、P2（通用全屏阅读标注页含目录与 AI 追问线程 + 侧边栏/仪表盘导航与来源筛选）及 P3（小宇宙播客音频直链解析与云端 ASR 接入），将本地 Vault 的 `_AI生成/` 及手写 Markdown 文档、小宇宙播客转写稿与现有网页/视频标注统一汇入 LocalMark 服务器并打通外部 Agent 读写闭环。
- 新增与改动：
  - **后端数据模型与 API Token 鉴权（`server/app/db.py`、`server/app/config.py`、`server/app/repositories/`、`server/app/services/auth.py`、`server/app/routes/auth.py`、`server/app/cli.py`）**：
    - `pages` 表扩展 `source_type`、`doc_origin`、`source_path`、`content_sha256`、`markdown_body`（含存量库 `ALTER TABLE` 自动迁移）并将 `markdown_body` 纳入 `pages_fts` 全文检索；
    - 新增 `api_tokens` 表与 `lm_pat_` 前缀长期 Personal API Token 鉴权，提供 `/api/me/tokens` 接口及 `python -m app.cli create-token / list-tokens / revoke-token` 命令；
    - 新增 `annotation_threads` 与 `annotation_replies` 表；`/api/pages` 扩展 `source_type`、`doc_origin`、`thread_status` 筛选与 `facets` 计数，卡片摘要补充 `openThreadCount` / `pendingReviewThreadCount` / `resolvedThreadCount`。
  - **Markdown 同步、AI 追问线程与小宇宙播客接口（`server/app/services/docs_v1.py`、`server/app/routes/docs_v1.py`、`server/app/services/threads_v1.py`、`server/app/routes/threads_v1.py`、`server/app/services/podcast.py`、`server/app/routes/podcasts_v1.py`、`server/app/main.py`）**：
    - 新增 `PUT /api/v1/docs/markdown`（按规范化 `source_path` 生成确定性 `page_id`，按 `content_sha256` 判重并保留已有标注与追问线程）、`POST /api/v1/docs/markdown/batch-check`、`GET /api/v1/docs/{page_id}/content`；
    - 新增 `/api/v1/threads` 完整 CRUD 与 `/api/v1/threads/{id}/replies`（`assistant` 回复自动流转至 `pending_review`，`user` 追问流转回 `open`，验收可 `PATCH` 为 `resolved`）；
    - 新增 `POST /api/v1/podcasts/xiaoyuzhou` 与 `GET /api/v1/podcasts/jobs/{job_id}`，解析 `og:audio` 与 `__NEXT_DATA__` 音频直链，支持火山引擎豆包录音文件识别大模型、阿里云百炼 Paraformer/Fun-ASR 与本地 SenseVoice 兜底，并可衔接 `VideoCleanService` 整理后以 `podcast_transcript` 入库；新增 `/doc/{page_id}` SPA 路由。
  - **本地增量同步 CLI（`scripts/sync-markdown.mjs`、`package.json`）**：
    - 新增 `npm run sync-markdown`（`scripts/sync-markdown.mjs`），支持目录白名单（默认 `_AI生成`，可 `--include` 扩展手写目录）、排除系统目录（`对话日志`、`_WebCollection` 等）、YAML frontmatter 解析、`sha256` 增量 `batch-check` 及单文件 `--file` 推送。
  - **网页端全屏阅读与 AI 追问 UI（`web/src/DocumentReader.tsx`、`web/src/ArticleMarkdown.tsx`、`web/src/api.ts`、`web/src/App.tsx`、`web/src/styles.css`）**：
    - 新增三栏响应式全屏 `DocumentReader`（左侧可折叠 `H1`–`H4` 目录 TOC 含滚动联动高亮、中间 Markdown 正文与划词选色/批注/「交给 AI 解答」浮窗、右侧标注与多轮 Markdown 追问线程及「确认验收」）；
    - 列表页与筛选抽屉新增「来源类型」和「AI 追问状态」筛选及 `/doc/{pageId}` 直达路由。
  - **Chrome 扩展适配（`src/model.ts`、`src/sidepanel.tsx`、`src/dashboard.tsx`）**：
    - `PageSchema` 兼容扩展 `sourceType`、`docOrigin`、`sourcePath`、`audioUrl`，新增 `inferPageSourceType` / `resolvePageOpenUrl`；侧边栏与仪表盘点击非 `web` 来源条目时直接新标签全屏打开云端 `/doc/{pageId}`，仪表盘补充来源类型下拉筛选。
  - **测试（`server/tests/test_docs_and_threads.py`、`tests/multi-source-reader.test.ts`）**：覆盖 API Token、Markdown 幂等同步与保留线程、线程状态流转、小宇宙解析与异步入库、TOC 解析、来源路由与同步脚本扫描。
- 从 `0.3.76` 递增至 `0.3.77`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`。
- 验证：服务端 pytest **19 项全部通过**；Vitest **34 个文件、304 项全部通过**；`npm run build` 通过（`dist/manifest.json` 为 `0.3.77`）；`npm run build:web` 通过（产出 `index-CsDu2dj3.js`）。
- 未完成与未验证：
  - 真实 Chrome 重载 `v0.3.77` 并实测网页端全屏阅读（含目录）、划词 AI 追问及小宇宙播客导入待用户现场确认；
  - 批量同步本地全部 479 篇 `_AI生成/` 文档待用户按需执行 `npm run sync-markdown`。

#### 会话补充

- 2026-12-07 · `deploy-web-modals-and-vault-skills`：补充网页端「导入小宇宙播客」与「API Token 管理」界面（`web/src/App.tsx`、重新构建 `server/static/assets/index-CEQKsymL.js`）以及 `scripts/sync-markdown.mjs` 读取 `~/.localmark/config.json` 兜底配置；将最新 `server/app/` 与 `server/static/` 部署至 `liserverlite` 并重启 `localmark-api.service`（`active`，`/api/health` 正常）；为账号 `814103100@qq.com` 生成 Personal API Token 并写入本机 `~/.localmark/config.json`（600 权限）；完成主 Vault P4 Skill 改造——更新 `/Users/ahs/Documents/快捷指令/.agents/skills/obsidian-doc-creator/SKILL.md` 增加保存后自动推送步骤，新增 `/Users/ahs/Documents/快捷指令/.agents/skills/localmark-qa/`（含纯 Python 标准库 CLI `localmark_qa.py`，修复默认 `Python-urllib` UA 触发 Cloudflare 1010 问题）。实测线上推送样本文档 `_AI生成/杂谈/纳斯达克指数与支付宝QDII交易日.md` 成功入库（`pageId=8eda14329680ab38`），`list --status open` 与 `sync-markdown --dry-run`（扫描 479 篇）均正常通过。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `cite-hover-popover-and-hermes-podcast-rules`：补齐两项体验与规则：①参照 `markdown-reader` 与 `meow-report-markdown.md` 规范，在 `web/src/ArticleMarkdown.tsx` 与 `web/src/styles.css` 中新增 `[cite:n]` / `[cite: 1, 2]` 上标引用渲染、悬停预览跳转浮窗（展示来源标题、摘要、外链直达及「跳到文末来源 ↓」）、`[cite source]` 编号块渲染与跳转闪烁高亮、`[[wikilink]]` 样式及裸链接自动识别；②参照 Hermes `~/.hermes/skills/media/podcast-capture/SKILL.md` 与 `transcript-cleanup/SKILL.md` 规范，扩展 `server/app/services/podcast.py` 与 `web/src/App.tsx` 同时支持小宇宙与机核（含机核官方时间轴拉取），内置长节目成稿规则（中文序号大章、`> **本节简介**：`、`**粗体小标题**`、`**[MM:SS]**`、`> **注释｜标题**：`）与未精校逐字稿标注，并在前端「导入播客」面板补充可选 DeepSeek API Key 输入。验证：pytest **19/19 通过**，`tests/multi-source-reader.test.ts` **4/4 通过**，`npm run build:web` 产出 `index-RkxuEWzX.js` 并已部署至 `liserverlite` 重启生效。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `gcores-406-fix-batch-podcast-and-progress`：修复用户截图反馈的机核单集 `183674` HTTP 406 报错并升级播客导入体验：①根因定位为机核 JSON:API 强制要求 `Accept: application/vnd.api+json`，已在 `server/app/services/podcast.py` 修正并同步修复 `VideoCleanService` 返回字段由 `cleanedText` 更正为 `markdown`；②新增 `GET /api/v1/podcasts/config`、`GET /api/v1/podcasts/jobs` 与 `POST /api/v1/podcasts/batch`（单并发排队串行执行防 2C/4G OOM），扩展 `PodcastJob` 输出 `phase`（`fetching/asr/cleaning/saving/done/error`）、`asrCuesCount`、`cleanDoneChunks`/`cleanTotalChunks`；③前端 `web/src/App.tsx` 改为多行批量粘贴队列 + 4 阶段实时进度条（每 2 秒自动刷新并展示分段整理进度），默认读取服务端 DeepSeek Key 配置，仅在服务端未配时提供折叠式临时 Key 入口。验证：pytest **19/19 通过**，`npm run build:web` 产出 `index-zNfXkUFt.js`，已部署至 `liserverlite` 重启生效；`curl` 实测机核 `183674` 返回标题与 mp3 音频直链正常。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `paid-podcast-drm-architecture-qa`：纯技术问答，解释主流付费播客平台（小宇宙、机核、Apple Podcasts 等）的三层内容保护机制（鉴权+短时效签名直链、HLS/AES-128 传输加密、以及 FairPlay/Widevine 硬件级 DRM）及 DRM 的完整加密与播放解密原理。本轮仅概念科普与问答，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `fix-asr-transcribe-url-and-direct-audio-download`：修复用户截图反馈的播客本地 ASR 报错 `'AsrService' object has no attribute '_transcribe_url'`。在 `server/app/services/asr.py` 中新增公开方法 `transcribe_url()` 以及针对 `.mp3/.m4a/.wav/.aac/.ogg/.flac/.opus` 音频直链的直连流式下载通道（绕开 `yt-dlp` 视频流参数过滤），并更新 `server/app/services/podcast.py` 调用 `transcribe_url()`。验证：pytest **19/19 通过**，已同步 `asr.py` 与 `podcast.py` 至 `liserverlite` 并重启 `localmark-api.service`（`active`，`/api/health` 正常）。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `podcast-duplicate-detection-and-platform-support-qa`：新增播客重复链接检测与强重跑能力，并解答 Apple Podcasts / Spotify 支持情况：①在 `server/app/services/podcast.py`、`server/app/models.py`、`server/app/routes/podcasts_v1.py` 中按确定性 `source_path` 查库与内存活动任务去重，若单集已在库且未传 `force=true`，直接返回 `alreadyExists: true` 与 `pageId` 不重复跑 ASR；②前端 `web/src/App.tsx` 与 `web/src/api.ts` 展示「已转写过」标签、直达「立即全屏阅读与标注」并提供「强制重新识别」按钮；③`server/tests/test_docs_and_threads.py` 补齐重复提交单测。验证：pytest **19/19 通过**，`npm run build:web` 产出 `index-DkYPIfWJ.js` 并已部署至 `liserverlite` 重启生效。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `apple-podcasts-and-persistent-job-history`：接入 Apple Podcasts 公开单集解析，并解决“服务重启导致进行中播客任务与历史记录消失”的根因：①在 `server/app/services/podcast.py` 新增 `fetch_apple_episode`（经 iTunes Lookup API + RSS `<enclosure>` 兜底提取直链，支持 `?i=&t=` 时间码回跳与去重）；②在 `server/app/db.py` 新增 `podcast_jobs` 持久化表，每次任务提交、阶段切换、完成与失败实时落盘，服务重启时自动将未完成任务标为“服务重启导致任务中断”而非丢失；③前端 `web/src/App.tsx` 将任务列表升级为可按「全部 / 进行中 / 已完成 / 失败/中断」筛选的历史日志面板，并对失败/中断记录提供一键「重新识别」。验证：pytest **19/19 通过**，`npm run build:web` 产出 `index-M6cqFSRe.js` 并已部署至 `liserverlite` 重启生效。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `localmark-qa-reply-qdii-thread`：响应用户截图核验 LocalMark 待回复 AI 追问队列，通过 `localmark-qa` CLI 拉取线上全部待回复线程（共 1 条：`pageId=8eda14329680ab38`《纳斯达克指数、交易日与支付宝 QDII：它们的日历为什么会错位》，线程 `f4d9f4e992d146ef8bba35940e52c40b`，引文 `QDII`，提问「这是啥意思」），结合全文上下文撰写 Markdown 解答并写回服务器（回复 `438c6af07ba14474bf2d1cebc6bc4775`，线程状态自动流转为 `pending_review` 待用户验收）。本轮无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `sync-markdown-reader-styles-and-fix-thread-scroll`：按用户实测截图反馈将网页端全屏阅读器正文/目录样式及样式设置同步为与 `markdown-reader` 一致，并修复右侧标注栏滚动与 AI 回复视觉：①新增 `web/src/readerSettings.ts`，完整同步 `markdown-reader` 的 21 项排版参数（`16px` 正文、`1.5` 行高、`700px` 栏宽、H1–H6 字号与段前段后间距、段落/列表间距）及 5 项阅读开关（字号缩放、显示目录编号、显示正文编号、标题逐级缩小、彩虹标题颜色），在 `web/src/DocumentReader.tsx` 顶栏新增「阅读设置」弹层与「自定义阅读样式…」实时预览弹窗并持久化至 `localStorage`；②改造 `web/src/ArticleMarkdown.tsx` 与 `web/src/styles.css`，正文与目录同步 `markdown-reader` 的 DOM 结构与 CSS 实现（`H1–H6` 自动层级编号与去重、无底边线标题、`.list-line` 列表与任务框、`.markdown-blockquote`、`#519aba` 蓝色无方括号 `.cite-ref` 引用角标 + `.source-line` +「返回正文」回跳脉冲、`.table-wrap`/`.markdown-table`、跳过独立 HTML 注释行）；③修复右侧标注栏长回复无法滚动的 Flexbox 缺陷（`.lm-reader-threads`/`.lm-reader-toc` 改为 `overflow: hidden`、滚动列表补 `min-height: 0`、`.lm-thread-card` 补 `flex-shrink: 0` 避免被压缩裁切）；④去掉 AI 回复块（`.lm-reply-item`）的外框、底色与左侧竖道，并以 `compact` 紧凑字号渲染侧栏回复。验证：`npm run build:web` 产出 `index-uSezQLbu.js` 与 `index-DALDDdo4.css`；`tests/multi-source-reader.test.ts` **4/4 通过**；已 rsync 同步至 `liserverlite:/opt/apps/localmark/static/`，实测线上 `/doc/8eda14329680ab38` 已返回最新资源哈希。本轮未改动扩展源码，版本保持 `0.3.77`，不重建 `dist`；线上浏览器强刷实测效果待用户现场确认。
- 2026-12-07 · `git-dirty-status-and-commit-split-qa`：只读核查本地工作区 69 项未提交改动来源、服务器同步机制与推荐拆提交方案：①确认上次推送至 `origin/master` 为 `623bb0d`（`v0.3.75`，2026-12-05），之后 `v0.3.76`、`v0.3.77` 及 7 轮 Web/服务端迭代均仅在本地完成未提交，且受 Git 跟踪的 `dist/` 与 `server/static/` 构建产物哈希变更进一步放大了变动列表；②说明服务器 `liserverlite` 是通过本机 SSH + `rsync` 直接同步 `server/app/` 与 `server/static/` 并重启 `localmark-api.service`，而非在服务器上执行 `git pull`；③梳理全部本地改动并给出按主题拆分为 6 个独立提交的方案（视频划词修复、服务端存储/线程/播客后端、Web 全屏阅读与静态产物、Markdown 同步 CLI、扩展多来源适配与 v0.3.77 发布、需求与演进文档）。本轮仅只读排查与问答，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `split-commits-and-push-master`：按 6 组主题将本地全部未提交改动分批提交并推送至 `origin/master`（依次为 `599da6c` 视频字幕划词与跨段高亮修复、`dffda47` 服务端多来源文档/Token/AI 追问与播客转写后端、`5ee5b30` Web 全屏阅读器/追问侧栏/播客队列与阅读样式设置及静态产物、`f31fa09` 本地 Markdown 增量同步 CLI 与单测、`9afa262` 扩展多来源路由适配与 `v0.3.77` 构建产物，以及本轮需求文档与 `Progression.md` 归档提交）。本轮仅 Git 提交与推送，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `dual-popover-and-ai-loop-assessment`：只读定位两项改进的源码并形成排查结论与方案（待用户确认后推进实现）：①排查「网页划词弹出两个标注弹窗」定位到两条根因——在 LocalMark 网页全屏阅读器（`web/src/DocumentReader.tsx` `onMouseUp`）划词时，注入全站点的扩展内容脚本（`src/content.tsx` `up`）未排除 Web 阅读器容器导致同时弹出 `.lm-selection-composer` 与 `.floating.editor`；此外扩展热更新/重载后经 `src/toolbar.ts` 重新注入 `content.js` 时，跨隔离世界旧脚本在 500ms 轮询清理前 `up` 缺少 `chrome.runtime?.id` 保护；同步设计侧边栏按网页（`canonicalUrl`）/域名（`hostname`）禁用划词弹窗的开关方案；②评估视频文字稿（`video_transcript`）与普通网页（`web`）打通「AI 回复 + 审阅」闭环的 4 处断点（扩展划词/字幕浮窗缺「交给 AI」与线程交互、未云端同步或无全文快照时创建线程 `404`/缺上下文、Web 端 `App.tsx` 未对 `web` 页面开放 `DocumentReader`/AI 追问栏且 `DocumentReader` 未合并展示已有 `annotations`/`videoMarks`、扩展侧边栏与网页浮窗未同步展示线程回复与验收状态）并给出分步改造方案。本轮仅只读排查与方案设计，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `plain-language-proposal-restatement`：按用户反馈，将上一轮的两项排查结论、修改方案与待确认项改写为更直观易懂的白话表述，待用户确认后进入实现。本轮无新增项目改动，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `requirements-alignment-unified-composer-and-md-upload`：与用户对齐两项改进的最终产品细节（待确认高亮视觉样式与分步节奏后开始编码）：①LocalMark 网页版不作为隐形特例，而是默认预置进“按网页/域名禁用划词弹窗”列表，侧边栏可见可控；视频字幕面板不受网页禁用开关影响；②普通网页、视频字幕/整理稿与 Web 阅读器统一划词弹窗样式，在「保存」按钮旁并排提供「待处理/交给 AI」按钮；③待 AI 处理的标注纳入正文高亮并以状态样式区分（待确认具体视觉）；④普通网页保存全文后在 Web 端使用通用 Markdown 阅读器展示，侧边栏增加“普通网页打开方式（原网页 / 阅读器）”切换；所有来源补齐默认来源标签（视频/播客/网页/文档）；⑤在 LocalMark 网页版新增独立的「上传 Markdown 文档」页面支持手动上传 `.md` 入库。本轮仅需求对齐，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `write-unified-popover-and-ai-loop-design-doc`：按用户补充意见完成完整设计方案文档 `doc/划词弹窗统一、网页与视频AI追问闭环及媒介体验设计方案.md`（待评审确认后开工）：补充明确当前普通网页提取基于开源 `Defuddle`、规划「快提 + 可选 DeepSeek AI 整理 + 侧边栏切换原网页/阅读器」两级策略；设计侧边栏/仪表盘/网页版三端统一的卡片 AI 指标体系（`待答 / 待验 / 问答与追问轮次`）；规划二维高亮样式空间首版试行方案；梳理网页版顶部媒介标签页联动显示「+ 导入播客 / + 上传文档」、独立手动上传 `.md` 页面及三端统一默认来源标签与媒介筛选，并拆分为 3 个可执行阶段。本轮仅新增设计文档，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `podcast-ai-clean-status-and-retrofit-qa`：只读核查线上 `localmark.humensmoc.com` 两篇机核播客文档（《探寻《极乐迪斯科》的创作源流》`0134340a8ff7397d` 与《原型 Vol.0｜原型是什么？》`180cb88dcab23d84`）及服务端播客整理链路：①核实线上 `/api/v1/podcasts/config` 返回 `hasDeepseekKey: false`、`/api/v1/podcasts/jobs` 两条记录均 `cleanUsed: false`，正文头部均为 `local（未精校原始逐字稿）`，确认两篇尚未经 AI 整理；②定位 `server/app/services/podcast.py` 已内置转写后调用 `VideoCleanService`（DeepSeek 预通读 + 分块整理 + 摘要）并注入 `HERMES_PODCAST_CLEAN_RULES` 与官方时间轴的 `cleaning` 阶段，仅因服务器未配置环境变量 `LOCALMARK_DEEPSEEK_API_KEY`（且提交时未填临时 Key）而自动跳过并兜底写入原始逐字稿；③指出当前短板（未留存原始 ASR `cues` 导致补整理需重跑 ASR、阅读器缺一键补整理入口、以及 `VideoCleanService` 视频系统提示词与播客成稿规则存在轻度格式冲突），并给出先配环境变量生效、再补「不重跑 ASR 的存量播客一键 AI 整理」与专用播客 Prompt 模式的分步方案（待用户确认后实施）。本轮仅只读排查与方案讨论，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。
- 2026-12-07 · `podcast-key-diff-and-clean-format-alignment`：解答「为何视频可整理而播客未整理」（视频整理从 Chrome 扩展发起，读取扩展本机 `VideoAiSettings` 保存的 DeepSeek Key 随请求透传；网页端播客导入无法读取扩展本地存储且服务端尚未配置 `LOCALMARK_DEEPSEEK_API_KEY`），并记录用户确认的两项播客整理产品要求（待开工实现）：①明确标注文档为「未精校逐字稿」还是「AI 整理成稿」；②播客整理成稿后仅在章节标题保留时间戳，正文段落不再保留 `[MM:SS]` 时间戳。本轮仅问答与需求对齐，无插件功能改动，版本保持 `0.3.77`，不重建 `dist`。

### 0.3.76 · 2026-12-06 · 修复全屏视频字幕划词不弹标注窗与整理文字版跨自然段无法高亮

- 原因：用户实测 `v0.3.75` 全屏「整理文字版」并附截图反馈两个问题：①全屏选中文字后有时不弹出选择颜色和写评论的浮窗；②跨自然段划词（如跨 4 段）即使弹出浮窗并点击颜色按钮也不会正常高亮。排查定位到三处根因：①`VideoTranscript.tsx` 仅在单个 `.cleaned-para` 上绑定 `onMouseUp`，全屏宽屏居中布局下在左右空白边距、段间空隙或标题上松开鼠标不会触发选区处理；`TranscriptParagraphs.tsx` 的 `startSelection` 也要求 `mousedown` 命中 `.cue`，从边距或段间空白起拖同样不触发；②`handleCleanedSelection` 仅按触发 `onMouseUp` 的单个段落 `p` 保存 `from.index = p.index`、`text = sel.toString()`，跨段时 `selectedText` 含换行符且跨越多个段落，`renderCleanedParagraphText` 与 `buildVideoArticleSnapshot` 按单段 `p.text.indexOf(quote)` 匹配全部落空，导致点击颜色保存后界面零高亮；③`composerRef` 的 `showPopover()` 依赖仅含 `draft.id/kind/time` 且 `saveDraft` 仅清除了 `window.getSelection()` 而未清理 ShadowRoot 选区。
- 修复与改动：
  - `src/video-ai.ts`：新增 `extractCleanedSelectionSegments`（按 DOM `Range` 逐段裁剪 `.cleaned-text`，跳过时间戳按钮、标题与空边界）与 `resolveArticleMarkInParagraph`（统一解析单段标注、新版跨段标注 `from.index..to.index` 及兼容 `v0.3.75` 已保存的旧跨段标注）；`buildVideoArticleSnapshot` 同步改用该解析器，跨段高亮逐段写入 `==...==` 并在末段附 `> [!note]`。
  - `src/VideoTranscript.tsx`：为 `.cleaned-para` 补充 `data-para-index`，改为在 `.body` 上通过 `onMouseDown` + `document` 一次性 `mouseup` 监听完成「整理文字版」划词，支持从全屏边距起拖/松手及跨自然段保存；渲染与 `composerRef` 弹窗开关、`saveDraft` 的 ShadowRoot 选区清理同步完善。
  - `src/TranscriptParagraphs.tsx`、`src/video-transcript.css`：放宽 `startSelection` 起拖区域至非交互控件区域，并为 `.paragraph-time` 增加 `user-select: none` 避免划词带入时间戳。
  - `tests/video-ai.test.ts`：新增跨段标注解析（含旧版兼容）、Markdown 快照导出及 `jsdom` 跨段选区提取单元测试。
- 从 `0.3.75` 递增至 `0.3.76`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.76`）；Vitest **33 个文件、301 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.76` 并刷新 B 站视频页后，全屏「整理文字版」单段/跨自然段划词弹窗与高亮效果待用户现场确认。

### 0.3.75 · 2026-12-05 · 统一 Page JSON 规范化序列化顺序，消除跨设备双同步 Git 键序冲突

- 原因：排查 Vault `_WebCollection/data/2026-12/05/` 7 个 JSON 文件在 `git pull --rebase` 时出现 `add/add` 冲突，发现双端数据语义完全一致，仅顶层字段顺序不同——云端拉取端经 `PageSchema.safeParse` 按 schema 顺序重建对象，而本机创建/修改后落盘直接 `JSON.stringify(page, null, 2)` 保留内存属性赋值顺序。
- 修复与改动：
  - `src/model.ts`：新增并导出 `serializePage(page)`，统一经 `PageSchema.safeParse` 按 schema 字段顺序规范化后输出带尾换行的格式化 JSON。
  - `src/cloud-local-mirror.ts`、`src/sync.ts`、`src/metadata-export.ts`、`src/metadata-download.ts`：全部 Page JSON 落盘、批量导出与单条下载入口统一改用 `serializePage(page)`。
  - `src/cloud-sync.ts`：云端拉取/推送的 `baseJson`、409 冲突 `external` 及本地/远端相等性判断统一改用 `serializePage`，避免仅因键序不同触发伪冲突。
  - `tests/cloud-local-mirror.test.ts`、`tests/metadata-filenames.test.ts`：新增不同属性插入顺序下 JSON 字节一致性单测，并同步更新导出测试期望。
- 从 `0.3.74` 递增至 `0.3.75`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist`，提交并推送至 `origin/master`（本轮未改动 `server/app` 与 `web/`，服务端无需重新部署）。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.75`）；Vitest **33 个文件、299 项全部通过**。
- 未验证：双端 Chrome 重载 `v0.3.75` 后实际新增/同步网页验证无 Git 键序冲突待用户现场确认。

#### 会话补充

- 2026-12-06 · `subtitle-buttons-disabled-wait-cursor-qa`：只读排查用户截图反馈「下载字幕」与「整理」按钮不可点击且呈转圈状态是否与另一台电脑触发服务器语音识别卡住有关。核查 `src/VideoTranscript.tsx`、`src/video-transcript.css`、`src/background.ts` 与 `server/app/services/asr.py` 确认：①截图顶部占位符为「给当前视频时间点写评论…」、按钮文字为「下载字幕 / 整理」（非「下载中… / 整理中…」），表明当前页面 `hasTranscript` 为 `false`（未获取到官方字幕且本机无 `video:asr:<videoKey>` 缓存），按钮属正常禁用；②所谓“转圈”系 `src/video-transcript.css` 第 44–47 行 `button:disabled { cursor: wait; opacity: 0.55; }` 对所有禁用按钮统一显示系统等待光标所致；③与另一台电脑发起的服务端语音识别无直接因果关系（本机打开页面不会自动查询远端 ASR 任务，且 ASR 原始字幕缓存仅存发起端本机 IndexedDB），仅在再次点击「服务器语音识别」时可能受服务端单并发队列及 `(user_id, video_key)` 任务去重影响。本轮仅只读排查与问答，无插件功能改动，版本保持 `0.3.75`，不重建 `dist`。
- 2026-12-06 · `liserverlite-asr-timeout-investigation`：SSH 连接 `liserverlite` 排查同视频点击「服务器语音识别」报 10 分钟超时原因。核查 `localmark-api.service`（PID `685697`）日志、线程与资源状态确认：①14:31:51 另一台设备（`188.253.4.100`）提交任务 `c8bbcb944bcc41a1`，14:41:24 本机（`188.253.4.102`）再次提交命中 `(user_id, video_key)` 去重复用同一任务，前端轮询满 240 次（10 分钟）于 14:52:11 超时；②下载阶段耗时约 17 分钟（`asr.py` 最多尝试 5 条 B 站直连线路每条 `timeout=180s` + `yt-dlp` 兜底 `timeout=300s`），约 14:49 进入 SenseVoice 推理（TID `1199916`/`1208238` 累计消耗约 5 分 18 秒 CPU，期间另有 `game-marketing-assistant` 定时任务竞争资源且 2G Swap 已满）；③14:54 核查时所有工作线程已空闲、`/tmp` 临时目录已清理、无 OOM，建议用户立即再点一次「服务器语音识别」直接命中服务端 1 小时内存结果缓存（若为报错结束则会重跑）。本轮仅只读排查，无插件功能改动，版本保持 `0.3.75`，不重建 `dist`。

### 0.3.74 · 2026-12-05 · 网页批注改回标注色竖道样式、仪表盘卡片改整框标注描边、默认展开网页多选标签抽屉并补齐服务端多选单测

- 原因：用户实测线上 `localmark.humensmoc.com` 与扩展仪表盘并附两张截图反馈：①网页端正文批注左侧的弧形样式改为标准 Markdown 引用块风格的竖直竖道儿（颜色随标注颜色变化）；②扩展仪表盘（`dashboard.html`）卡片顶部彩色横条改为与侧边栏一致的整框标注色细描边；③网页端「搜索与筛选」抽屉中希望更顺手地多选标签（此前「小标签」默认折叠，仅展开了单选「主分类」）。
- 修复与改动：
  - **网页端正文批注与多选标签体验（`web/src/styles.css`、`web/src/App.tsx`）**：
    - `.article-callout` 与 `.mark-note-curved` 移除 `::before` 弧形与四周边框，改为 `border-left: 3px solid color-mix(in srgb, var(--callout-color) 86%, transparent)` + 柔和同色系底色 + `border-radius: 0 7px 7px 0`；
    - 悬浮球「搜索与筛选」抽屉内默认展开「小标签（多选）」，已选标签自动置顶并标注 `aria-pressed`，保持与扩展 `TagFilters` 一致的多标签 AND 检索逻辑。
  - **扩展仪表盘卡片描边（`src/dashboard.css`）**：
    - `.content-card` 移除顶部 `border-top: 3px solid var(--mark)` 横条，统一改为与侧边栏 `.card.current` 一致的整框标注色细描边。
  - **服务端多选检索测试（`server/tests/test_pages_filters.py`）**：
    - 新增 `test_list_pages_multi_tag_rating_and_facets`，端到端验证 `/api/pages` 的多标签 AND（`tag_ids`）、评分多选 OR（`ratings`）、卡片摘要字段与实时 `facets` 计数。
- 从 `0.3.73` 递增至 `0.3.74`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`，提交推送至 `origin/master` 并同步 `server/static/` 至 `liserverlite` 重启 `localmark-api.service`。
- 验证：`npm run build` 通过（`dist/manifest.json` 为 `0.3.74`）；`npm run build:web` 通过（产出 `index-U_t0HzTt.js`）；Vitest **33 个文件、298 项全部通过**；服务端 pytest **15 项全部通过**；`liserverlite` `localmark-api.service` `active`，本机 `/api/health` 返回 `{"ok":true,"service":"localmark-api"}`。
- 未验证：真实 Chrome 重载 `v0.3.74` 核验仪表盘卡片整框描边，以及强刷 `https://localmark.humensmoc.com/` 核验竖道批注样式与「小标签」多选检索待用户现场确认。

### 0.3.73 · 2026-12-05 · 网页端与侧边栏统一样式重构（翡翠绿配色、可折叠按量排序筛选、整框标注描边、右下角悬浮球与弧形批注）

- 原因：用户在手机端和桌面端预览网页版并附扩展截图提出 7 项视觉与交互重构需求：①网页端去除蓝色主题，整体对齐扩展黑灰+翡翠绿风格；②网页端列表卡片对齐扩展通用 `PageCard`；③侧边栏与网页端同步改进筛选区（去除左侧固定列留白、按数量降序排序、搜索栏与整体/主分类/评分/小标签分层可折叠、双端补齐评分筛选与标签多选）；④移除网页端占空间的顶栏，合并至右下角悬浮球（含详情页二层可滚动高亮批注列表、返回按钮与点击跳转定位）；⑤双端标注卡片去除左侧粗竖线，改为柔和的整框标注色细描边；⑥网页端详情页去除全文段首时间戳与顶部「全文/摘录」Tab、精简顶部元信息（直接显示可点击链接色域名，去除「· 打开原网页」）；⑦正文批注去除「批注」标题，改为与标注同色系底色 + 左侧弧形样式。
- 新增与改动：
  - **扩展侧边栏与卡片（`src/TagFilters.tsx`、`src/sidepanel.tsx`、`src/ui.css`、`src/dashboard.css`）**：
    - `TagFilters.tsx`：主分类与小标签按当前内容数降序排列，主分类/评分/小标签三组各自支持独立折叠并持久化状态；
    - `sidepanel.tsx`：搜索栏支持折叠/展开（持久化），`<TagBrowser>` 启用 `showRatingFilter` 补齐评分筛选并保留刷新时的评分筛选态；
    - `ui.css`、`dashboard.css`：`.filter-options-content` 改为单列全宽排布消除左侧空列；`.card.current` 与 `.mark-editor` 去除 `border-left` 竖线改为柔和的整框标注色描边。
  - **网页端全面重构与本地预览升级（`web/src/App.tsx`、`web/src/styles.css`、`web/src/ArticleMarkdown.tsx`、`web/src/SharePublicView.tsx`、`web/src/api.ts`、`scripts/dev-web-local.mjs`）**：
    - 全面切换至扩展同源的深色/浅色翡翠绿配色体系；列表卡片对齐 `PageCard`（站点图标、双行标题、分类绿标、子标签、五点评分、评论预览、大号彩色统计数字与日期）；
    - 移除顶部 `topbar`，新增右下角悬浮球（FAB）整合深浅色切换、分享/我的分享、复制 Markdown、返回列表、退出登录及详情页二层「高亮与批注」滚动浮层（带返回第一层按钮与点击平滑滚动跳转高亮）；
    - `ArticleMarkdown.tsx` 自动剥离段落开头视频时间戳，正文 `> [!note]` 去除「批注」标题并按对应标注颜色渲染左侧弧形柔和底色样式；摘录与分享卡片同步改为整框标注色细描边；
    - `scripts/dev-web-local.mjs` 与 `web/src/api.ts` 扩展 `PageSummary` 摘要字段、多标签 `tag_ids`、评分 `ratings` 与实时 `facets` 计数。
- 从 `0.3.72` 递增至 `0.3.73`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static/`，重启本地局域网预览服务（端口 `5178`）。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.73`；`npm run build:web` 通过；Vitest **33 个文件、298 项全部通过**；本地预览服务重启加载 425 条页面且 `/api/pages` 返回完整卡片字段与 `facets`。
- 未完成与未验证：
  - 真实 Chrome 重载 `v0.3.73` 核验侧边栏折叠搜索/分层折叠按量排序筛选/评分筛选/整框标注描边，以及手机局域网打开 `http://192.168.1.136:5178` 核验网页端新样式与悬浮球跳转待用户现场确认；
  - 远端服务端 `server/app/routes/pages.py` 尚未同步扩展 `tag_ids`/`ratings`/卡片摘要与 `facets` 字段及部署新版 `server/static/`（待用户确认本地样式满意后统一同步上线）。

#### 会话补充

- 2026-12-05 · `web-card-backdrop-and-fab-filters`：按用户手机端实测反馈继续打磨网页端（`web/src/App.tsx`、`web/src/styles.css`）：①为列表卡片补齐与扩展 `PageCard` 一致的模糊旋转站点图标背景（`.lm-site-backdrop`：`blur(12px) saturate(1.2)` + `rotate(-12deg)` + 渐变遮罩，同时将卡片站点图标容器对齐为 `28×28` 圆角方框）；②移除主页顶部的常驻搜索与筛选区，将「搜索与筛选」收拢进主页右下角悬浮球二层滚动抽屉（默认收起，仅主页悬浮球显示，进入文章详情页自动消失；有筛选生效时主页状态行与悬浮球角标同步提示）。`npm run build:web` 通过，本地 Vite 预览服务（5178）已热更新生效。本轮仅网页端样式与交互调整，无插件功能改动，版本保持 `0.3.73`，不重建 `dist`；手机端现场视觉与操作确认待用户反馈。
- 2026-12-05 · `server-facet-api-docs-commit-and-deploy`：用户确认网页端新样式满意后完成全量收尾与上线：①补齐服务端 `server/app/routes/pages.py`、`server/app/services/pages.py`、`server/app/repositories/base.py` 与 `server/app/repositories/sqlite_repo.py`，在 `/api/pages` 中返回卡片摘要字段（`favicon`、`rating`、`comment`、`annotationCount`、`videoMarkCount`、`noteCount`、`hasArticle`）并支持多标签 `tag_ids`、评分 `ratings` 与实时 `facets` 计数（服务端 pytest **14/14 全部通过**）；②新增本地网页样式调试文档 `doc/web-local-preview.md`，沉淀后续本地 `_WebCollection` + 手机局域网热更新调样式与上线流程；③将未提交改动按主题拆分为 5 个 commit（`b373096`、`580b722`、`51adbf2`、`800f8bb` 及本轮演进记录提交）并推送至 `origin/master`；④将最新 `server/app/` 与 `server/static/` 同步至 `liserverlite` 并重启 `localmark-api.service`（`active`），本机与公网 `https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，首页已提供最新静态产物 `index-CZdKi9EN.js`。本轮无插件功能改动，版本保持 `0.3.73`，不重建 `dist`；公网手机/桌面端登录实测新版网页效果待用户现场确认。

### 0.3.72 · 2026-12-05 · 服务端升级三阶段全篇一致 DeepSeek 整理管线，前端支持完整文章结构渲染与原字幕/整理稿高亮严格分离

- 原因：用户确认新版视频文字稿整理方案与规则：①解决分块整理跨段语言与术语不一致，采用「全局预扫描 → 带一致性约束分块精整 → 最终汇总头部」三阶段管线；②制定首版去机翻腔与去口语赘词/单词重复规则（如删去「这个」「那个」「就是说」等口癖并合并口吃重复），无论原文中英文统一输出自然流畅的纯简体中文；③采用仓库既有完整成稿格式（`摘要`、`关键词`、`章节目录`、`核心观点`、`整理说明`、`---`、`正文` + `### 01. 章节标题（MM:SS）` + 多人访谈 `**说话人**`）；④永远同时保留原文与整理文字版，原字幕高亮与整理文字版高亮各自独立互不串台。
- 新增与改动：
  - **服务端三阶段整理管线（`server/app/services/video_clean.py`、`server/tests/test_asr.py`）**：
    - 第 1 步（`PREPASS_SYSTEM_PROMPT`）：全局预扫描字幕产出统一术语纠偏表、说话人清单、人称与语体规范及话题章节大纲（异常自动降级不阻断）；
    - 第 2 步（`CHUNK_SYSTEM_PROMPT`）：逐块（240s）注入全局规范与上一块末尾上下文衔接（仅参考不重复输出），写入去机翻腔与去口语赘词/重复规则，统一输出纯简体中文、段首真实 `[MM:SS]`、`### 01. 章节标题（MM:SS）` 与多人 `**说话人**`；
    - 第 3 步（`SUMMARY_SYSTEM_PROMPT`）：基于整理正文与术语表生成 `## 摘要`、`## 关键词`、`## 章节目录`、`## 核心观点`、`## 整理说明`，与 `---\n\n## 正文` 拼接（汇总异常时自动回退保留完整正文）；
    - 扩展 `server/tests/test_asr.py` 验证 4 次分阶段调用（1 预扫描 + 2 分块含尾句衔接 + 1 汇总）与最终结构装配。
  - **前端结构化渲染与高亮严格独立（`src/video-ai.ts`、`src/VideoTranscript.tsx`、`src/video-transcript.css`、`tests/video-ai.test.ts`）**：
    - `parseCleanedParagraphs` 支持 `headingLevel`（`##` / `###` 含括号尾时间戳跳转）、`divider`（`---`）、`speaker`（`**说话人**`）与 `list`（可点击跳转的章节目录与加粗核心观点）；`buildCleanedSentences` 仅对带时间戳正文段映射播放进度，避免头部摘要被高亮为当前播放句；
    - `VideoTranscript.tsx` 将 `marks` 拆分为 `subtitleMarks`（`trackId !== "deepseek-article"`）与 `articleMarks`（`trackId === "deepseek-article"`），时间轴字幕与整理文字版各自独立渲染高亮与色条；
    - `buildVideoArticleSnapshot` 保留标题层级/分隔线/说话人/列表，整理稿高亮嵌入正文，原字幕高亮原样保留在文末 `## 原字幕摘录与批注`；同步更新 `src/video-ai.ts` 提示词副本并新增单元测试。
- 从 `0.3.71` 递增至 `0.3.72`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 并部署 `server/app/services/video_clean.py` 至 `liserverlite` 重启 `localmark-api.service`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.72`；Vitest **33 个文件、298 项全部通过**；服务端 pytest **14 项全部通过**；`liserverlite` `localmark-api.service` `active`，公网 `https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`。
- 未验证：真实 Chrome 重载 `v0.3.72` 并刷新视频页后，现场触发「整理 / 重整」验证三阶段整理成稿质量（去口语重复/去机翻感）、目录跳转及原字幕与整理稿高亮独立效果待用户确认。

### 0.3.71 · 2026-12-05 · 全屏阅读模式下移除当前播放句高亮与悬停样式

- 原因：用户实测 `v0.3.70` 全屏阅读「整理文字版」截图反馈，全屏模式下相当于在当一篇文章阅读，不需要出现「当前播放到哪一句」的蓝色高亮以及鼠标悬停（hover）句子的橙色下划线样式。
- 修复与改动：
  - `src/video-transcript.css`：在 `.transcript.fullscreen` 下关闭 `.cue.active` 的当前播放句蓝色高亮（保留已标注句 `.cue.annotated` 与 `.cleaned-mark` 的用户高亮颜色及可读文字色），同时移除 `.cue:hover` / `.cue.hovered` / `.cue:focus-visible` 的下划线样式。
  - `src/VideoTranscript.tsx`、`src/TranscriptParagraphs.tsx`：全屏态下不向整理句与原字幕句添加 `.active` / `.hovered` 类；进入全屏时自动清除悬停计时器与悬停状态，并将 `fullscreen` 传入 `TranscriptParagraphs` 禁止全屏态弹出悬停时间戳浮窗。
  - `tests/transcript-paragraphs-hover.test.ts`：新增 1 项单元测试，验证全屏模式下不出现 `.active`、`.hovered` 及悬停时间戳浮窗。
- 从 `0.3.70` 递增至 `0.3.71`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.71`；Vitest **33 个文件、297 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.71` 并刷新网页后，核验全屏阅读下当前句高亮与悬停样式已消失且划词高亮仍正常待用户现场确认。

#### 会话补充

- 2026-12-05 · `deepseek-clean-request-and-prompt-qa`：只读核查 `server/app/services/video_clean.py`、`server/app/routes/asr.py`、`src/video-ai.ts`、`src/background.ts`、`src/VideoTranscript.tsx` 与 `src/VideoWorkbench.tsx`，回答用户关于 DeepSeek 整理请求方式与提示词位置的问题：当前并非整视频单次请求，而是由服务端 `VideoCleanService._run_job` 按每 240 秒（4 分钟）切分字幕后逐段串行调用 `/chat/completions`（不足 4 分钟时仅 1 次请求），每段返回后执行 `normalize_chunk_timestamps` 吸附真实时间戳再拼接；系统提示词 `CHUNK_SYSTEM_PROMPT` 与 `user_prompt` 拼接逻辑在本地仓库可见，实际线上生效版本位于 `server/app/services/video_clean.py`（第 16–28 行、283–292 行，改动需部署服务端生效），`src/video-ai.ts`（第 406–418 行、444–454 行）保留有同源副本但当前扩展主流程已走服务端接口。本轮仅只读排查与机制说明，无插件功能改动，版本保持 `0.3.71`，不重建 `dist`。
- 2026-12-05 · `video-clean-format-and-consistency-design`：只读调研用户 Obsidian 仓库既有整理文字稿（`Hermes 联合创始人访谈`、`对话米哈游策划`、`《Cairn》营销战役`、`数学家邓煜访谈` 及 `从 YouTube 原始英文字幕到中英混排采访稿的整理流程.md`）与服务端 `server/app/services/video_clean.py`，梳理既有成稿标准结构（`摘要`、`关键词`、`章节目录`、`核心观点`、`整理说明`、`正文`）并针对用户提出的「永远同时保留原文与整理文字版（高亮保留原文）」「分块整理跨段语言一致性」给出三阶段方案（前置全局术语/说话人/语体规划 + 分块带尾句衔接精整 + 最终汇总生成头部结构与校验）及 4 项待确认设计问题，待用户确认后再实施并部署服务端。本轮仅调研与方案确认，无插件功能改动，版本保持 `0.3.71`，不重建 `dist`。
- 2026-12-05 · `web-local-preview-lan-server`：新增本地网页样式热更新预览脚本 `scripts/dev-web-local.mjs`，基于 Vite 开发服务器绑定 `0.0.0.0:5178` 并通过自定义中间件只读挂载本地 `/Users/ahs/Documents/快捷指令/_WebCollection`（`data/**/*.json`、`分类标签.json`、`media/`），模拟 `/api/me`、`/api/auth/*`、`/api/taxonomy`、`/api/pages`、`/api/pages/:id`、`/api/media/*` 及内存态 `/api/shares/*` 接口；已本地启动并通过本机与局域网接口核验（加载 420 条页面、31 个分类、112 个标签，`http://192.168.1.136:5178/` 返回 HTTP 200），支持电脑与手机同一局域网免上传实时调优 `web/src/` 样式。本轮仅新增本地开发预览脚本，无插件功能改动，版本保持 `0.3.71`，不重建 `dist`；手机端实际局域网打开效果待用户现场确认。

### 0.3.70 · 2026-12-05 · 统一整理文字版时间戳与播放高亮为既有字幕样式，消除句间占位空白

- 原因：用户实测 `v0.3.69` 截图反馈整理文字版中的内联时间戳（`opacity: 0` 占位）在句间造成大片空白且样式与原字幕不统一，要求段首时间戳、悬停时间戳和当前播放句高亮完全沿用既有 `TranscriptParagraphs` 样式。
- 修复与改动：
  - `src/VideoTranscript.tsx`、`src/video-transcript.css`：移除自造的 `.cleaned-ts` / `.cleaned-sent-ts` 内联占位按钮与 70 行重复样式，整理文字版直接复用 `.subtitle-paragraph`（左列 `.paragraph-time` 蓝色等宽数字时间 + 右列 `.paragraph-text`）、`.cue` / `.cue.active` / `.cue.hovered` 三段高亮与暖色下划线，以及缩小态下 **500ms 延迟显现的 `.cue-time-popup` / `.cue-time-button` 悬浮跳转时间戳**（不占任何正文宽度、句间零空白）；全屏模式自动切换单列（`.no-time`）并隐藏悬浮时间戳。
- 从 `0.3.69` 递增至 `0.3.70`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.70`；Vitest **33 个文件、296 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.70` 并刷新网页后现场核验整理文字版与原字幕视觉一致性及 500ms 悬浮时间戳体验待用户确认。

#### 会话补充

- 2026-12-05 · `clean-existing-native-subtitle-highlights-qa`：只读核查 `src/VideoTranscript.tsx` 与 `src/video-ai.ts`，回答用户在 B 站原生字幕上已做高亮和批注后点击「整理」（DeepSeek 整理）会发生什么：原始字幕与既有标注数据完全保留，整理后新增「时间轴字幕 | 整理文字版」视图切换，切回「时间轴字幕」原高亮与批注原样存在；但在「整理文字版」中旧标注依赖字面精确匹配（`p.text.indexOf(quote)`），经 DeepSeek 纠错（如截图中的 `A证架构`、`cloud code`）或补标点后不会在整理稿正文中自动亮起，且整理文字版当前不直接展开段落下方批注卡片；上传云端时 `buildVideoArticleSnapshot` 会将未命中正文的旧标注统一兜底附在文末「其他视频摘录与批注」中不丢失。本轮仅机制核查与问答，无插件功能改动，版本保持 `0.3.70`，不重建 `dist`。

### 0.3.69 · 2026-12-05 · 通用整理/重整入口、非中文自动译中、整理稿按标点分句时间戳与播放高亮（全屏自动隐藏时间戳）

- 原因：用户提出四项体验升级：①需要一个通用的整理/重新整理按钮，覆盖已有官方字幕（含 YouTube/GDC 英文视频）以及此前仅识别未整理的视频；②非中文视频（如英文、日文）整理时默认意译为自然流畅的简体中文（保留必要专业英文术语）；③整理稿内增加按标点分句的时间戳映射，并支持随视频播放进度自动高亮当前句及居中定位；④时间戳仅在缩小版悬浮窗显示，全屏精读模式下自动隐藏所有时间戳保持纯净阅读。
- 新增与改动：
  - **非中文自动译中规则（`server/app/services/video_clean.py`、`src/video-ai.ts`）**：更新 `CHUNK_SYSTEM_PROMPT`，要求英文/日文等非中文原始字幕自动准确意译为简体中文并按 20–35 秒自然段段首打真实时间戳整理（保留专业英文术语）。
  - **按标点分句时间戳映射与播放高亮（`src/video-ai.ts`、`src/VideoTranscript.tsx`、`src/video-transcript.css`）**：
    - 新增 `buildCleanedSentences` 与 `activeCleanedSentenceId`：在每个 20–35 秒真实段落区间 `[p.time, nextTime]` 内按标点（`。！？!?；;`）分句并按字符长度单调映射每句 `[start, end]`（兼容中文原稿与英译中整理稿）；
    - 整理文字版视图实时响应 `playbackTime` 为当前播放句添加 `.cleaned-sentence.active` 蓝色高亮，定位/持续跟随按钮同步支持滚动到当前整理句；划词标注自动绑定命中句子的精确 `start` 秒数；
    - 缩小版悬浮窗保留段首时间戳及句级悬停跳转时间戳，进入全屏模式后通过 CSS 自动隐藏全部时间戳标签（`.cleaned-ts` / `.cleaned-sent-ts`）。
  - **通用整理/重整按钮（`src/VideoTranscript.tsx`）**：悬浮窗底部「下载字幕」旁新增「整理 / 重整」按钮，任意有字幕的视频均可一键触发服务端异步 DeepSeek 整理并在完成后自动切至整理文字版视图。
  - **单元测试（`tests/video-ai.test.ts`）**：新增按标点分句时间戳映射与播放高亮定位单测。
- 从 `0.3.68` 递增至 `0.3.69`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 并部署 `server/app/services/video_clean.py` 至 `liserverlite` 重启 `localmark-api.service`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.69`；Vitest **33 个文件、296 项全部通过**；服务端 pytest **14 项全部通过**；`liserverlite` `localmark-api.service` `active`。
- 未验证：真实 Chrome 重载 `v0.3.69` 并刷新 B 站/YouTube 页面（确认网页脚本同步更新至 `v0.3.69`）后现场核验通用整理按钮、英译中、整理稿随播放高亮及全屏隐藏时间戳效果待用户确认。

### 0.3.68 · 2026-12-05 · 修复 DeepSeek 整理孤立代理项 JSON 400 报错，并将 DeepSeek 整理迁至服务端异步任务（切页/关侧栏不中断）

- 原因：用户在 `v0.3.67` 对 `BV1Py1uzPECY` 语音识别成功后点击「整理：未整理」，DeepSeek 返回 `HTTP 400: Failed to parse the request body as JSON: messages[1].content: unexpected end of hex escape`（根因是 `description.slice(0, 600)` 截断了含 Emoji 的 4 字节 UTF-16 代理项对，留下孤立高代理项 `\uD83D`，被 DeepSeek 严格 JSON 解析器拒绝）；同时用户确认将 DeepSeek 整理迁至 `liserverlite` 跑后台异步任务，彻底解决切标签页或关闭侧边栏中断整理的问题。
- 修复与改动：
  - **服务端异步整理接口（`server/app/services/video_clean.py`、`server/app/routes/asr.py`、`server/app/main.py`）**：新增 `POST /api/asr/clean-jobs`（`202`）与 `GET /api/asr/clean-jobs/{job_id}`（登录鉴权 + 用户隔离），在服务器后台线程池中完成 4 分钟分块 DeepSeek 20–35 秒段首打标整理与真实时间戳吸附校验，内建 `sanitize_text` 剥离孤立 UTF-16 代理项与控制字符。
  - **扩展端代理项清洗与异步任务自动续接（`src/video-ai.ts`、`src/background.ts`、`src/VideoWorkbench.tsx`）**：新增 `sanitizeForJson` 与按码点安全截断的 `safeCodePointSlice`；`background.ts` 新增 `video-clean-start` / `video-clean-poll`；`VideoWorkbench.tsx` 改由服务端异步跑 DeepSeek 整理并将进行中的 `jobId` 持久化至 `chrome.storage.local`，切标签页或关闭侧边栏后服务端照常完成，重新打开侧边栏自动续接进度并拉回结果。
  - **单元测试（`tests/video-ai.test.ts`、`server/tests/test_asr.py`）**：新增含 Emoji 截断与孤立代理项清洗单测，以及服务端 `clean-jobs` 生命周期与代理项清洗测试。
- 从 `0.3.67` 递增至 `0.3.68`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 并部署 `server/app/` 至 `liserverlite` 重启 `localmark-api.service`。
- 验证：`npm run build` 通过，`dist/manifest.json` 为 `0.3.68`；Vitest **33 个文件、295 项全部通过**；服务端 pytest **14 项全部通过**；`liserverlite` `localmark-api.service` `active`，本机与公网 `/api/asr/clean-jobs` 路由在线响应。
- 未验证：真实 Chrome 重载 `v0.3.68` 后在 `BV1Py1uzPECY` 点击「整理：未整理」并切页/关侧栏验证服务端后台完成与自动续接待用户现场确认。

### 0.3.67 · 2026-12-04 · 修复悬浮窗全屏被 B 站播放器遮挡、精简侧栏为单行三状态胶囊并补齐整理偏移定位与提示

- 原因：用户实测 `v0.3.66` 反馈三项体验问题及两项疑问：①点击「全屏」后悬浮窗被 B 站播放器与顶栏压住（根因是 `#localmark-video-transcript` 挂载在 `.right-container` 内部，受父级层叠上下文限制）；②`Ctrl+B` 侧边栏「视频文字版工作台」卡片元素过多，只需保留一行显示「字幕 / 整理 / 云端」三项状态即可；③DeepSeek 整理期间应给出明确「请保持侧边栏打开」提示；④希望消除整理稿内同段重词高亮错位；⑤排查本机 SSH 连不上 `47.79.19.22`。
- 修复与改动：
  - `src/VideoTranscript.tsx`、`src/video-transcript.css`：全屏态改为启用浏览器原生 Top Layer（`popover="manual"` + `showPopover()` + `::backdrop` 遮罩），彻底跳出 B 站/YouTube 父级层叠上下文，保证全屏面板与标注弹窗完整浮于视频播放器与顶栏之上；整理文字版划词时改用 `Range` 记录段内精确字符偏移（`to.index`），回显优先按精确偏移匹配，解决同段相同短词高亮错位问题。
  - `src/VideoWorkbench.tsx`：去掉标题栏、「刷新状态」与底部重复按钮行，精简为**单行三个可点击状态胶囊**（`字幕` / `整理` / `云端`），整理进行中展示醒目提示「整理期间请保持侧边栏打开，关闭会中断任务（约 20–30 秒）」。
- 排查结论（SSH 连通性）：`route -n get 47.79.19.22` 确认当前流量经 Clash TUN（`utun8` / `198.18.0.1`）转发，机场节点拦截 22 端口导致连接在握手前被关闭；`https://localmark.humensmoc.com/api/health` 正常响应说明 `liserverlite` 在线。建议在 Clash 加 `IP-CIDR,47.79.19.22/32,DIRECT` 或临时关 TUN，且使用 `ssh root@47.79.19.22`（不加 `:22`）。
- 从 `0.3.66` 递增至 `0.3.67`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，`dist/manifest.json` 为 `0.3.67`；Vitest **33 个文件、294 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.67` 后核验 B 站全屏 Top Layer 覆盖效果与单行三状态胶囊体验待用户现场确认。

#### 会话补充

- 2026-12-05 · `deploy-asr-sensevoice-to-liserverlite`：用户配置 Clash 对 `47.79.19.22` 直连后恢复 SSH 连通，完成阶段 2 服务端 ASR 全量部署上线：将 `server/app/`（含 `routes/asr.py`、`services/asr.py`、`config.py`、`main.py`）与 `server/scripts/setup_asr_models.sh` 同步至 `liserverlite:/opt/apps/localmark/`；在远端安装 `sherpa-onnx 2.0.3`、`soundfile 0.14.0`、`numpy 2.2.6`、`yt-dlp 2026.10.21`、`ffmpeg 4.4.2`（软链 `/usr/local/bin/yt-dlp`）并下载 `SenseVoice-Small (int8)`（229 MB）与 `silero_vad.onnx`（629 KB）至 `/opt/apps/localmark-data/asr-models/`；重启 `localmark-api.service`。验证：`localmark-api.service` `active`，本机 `/api/health` 返回 `ok:true`，本机 `/api/asr/jobs` 鉴权返回 `401`，公网 `https://localmark.humensmoc.com/api/asr/jobs` 路由在线响应，服务器磁盘剩余 11 GB。本轮仅远端部署，无插件代码改动，版本保持 `0.3.67`，不重建 `dist`；真实浏览器端点击「服务器语音识别」端到端实测待用户现场验证。
- 2026-12-05 · `fix-server-bilibili-asr-412-and-cdn-mirror`：用户实测 `BV1Py1uzPECY` 点击「服务器语音识别」报错 `Deprecated Feature: Support for Python version 3.10 ... | HTTP Error 412: Precondition Failed`。排查确认根因并非 Python 3.10（仅为 `yt-dlp` 警告），而是 B 站对云主机 IP 返回了网页/`view` 接口 412 风控，且对香港 IP 下发的 `upos-sz-mirrorcosov` / `akamaized` 海外节点返回 567/403。修复 `server/app/services/asr.py`：B 站链接优先直连免 412 的 `x/player/pagelist` + `x/player/playurl` 获取最低码率 DASH 音频，并将签名 URL 优先切换至实测可用的主干镜像（`upos-sz-mirrorali` / `mirrorcos` / `estgcos`），同时给 `yt-dlp` 兜底加上 `--no-warnings` 过滤 Python 3.10 警告。本地服务端 pytest 13 项全部通过；已同步部署至 `liserverlite` 并重启 `localmark-api.service`（`active`）；真机实测 `BV1Py1uzPECY`（695.9s）总耗时 **93.5s**（解析 0.1s + 音频下载 3.5s + 转码 2.4s + SenseVoice 2 核识别 86.9s），成功产出 48 段中英字幕。本轮仅服务端修复与部署，无插件代码改动，版本保持 `0.3.67`，不重建 `dist`。
- 2026-12-05 · `asr-vs-deepseek-interruption-qa`：向用户澄清两步任务的中断边界与解决方向：①「服务器语音识别」在 `liserverlite` 后台执行，切标签页/关侧边栏甚至关页面都不会打断服务端计算，且服务端按 `(user_id, video_key)` 去重缓存 1 小时，重新打开视频再点一次即可复用进度或秒拿结果（后续若持久化 `jobId` 可自动续轮询）；②之前提示会中断的是「DeepSeek 整理文字版」，因其直接在 `sidepanel.tsx` 内发起请求，关闭侧边栏或切到别的标签页会卸载组件并中断未完成分块（仅把 Chrome 切后台去用其他软件不会断）；给出彻底防中断的两种方案（服务端异步 `/api/video/clean-jobs` 或扩展 `offscreen`/后台保活，待定/未实现）。本轮仅机制说明，无代码改动，版本保持 `0.3.67`，不重建 `dist`。

### 0.3.66 · 2026-12-04 · 视频三步文字版工作台（服务器 SenseVoice 语音识别 + DeepSeek 20–35s 段首打标整理 + 悬浮窗全屏缩放标注）

- 原因：落地两阶段视频文字版方案——让无官方字幕轨的视频也能通过服务端 SenseVoice-Small (int8) 语音识别获取字幕，所有视频（官方字幕或识别字幕）均可在插件侧直接调用 DeepSeek 按 20–35 秒自然段段首打真实时间戳整理为完整文字版，在右侧悬浮窗全屏精读并直接划词标注，满意后再上传同步至云端 `page.article`。
- 新增与改动：
  - **DeepSeek 设置与 20–35 秒分块整理引擎（`src/video-ai.ts`、`src/VideoAiSettings.tsx`、`src/settings.tsx`）**：
    - 设置页新增「视频文字版整理与语音识别」配置块（DeepSeek API Key、模型默认 `deepseek-chat`、API 地址、可选自定义 ASR 服务地址、整理后自动上传开关；Key 仅存本机浏览器 `chrome.storage.local`）。
    - 实现 `chunkCues`（默认 4 分钟分块）、`cleanTranscriptWithDeepSeek`、`normalizeChunkTimestamps`（严格吸附至真实字幕时间戳集合并强制单调递增，杜绝时间幻觉）、`parseCleanedParagraphs` 及 `buildVideoArticleSnapshot`（将 `[MM:SS]` 转为可点击 B 站/YouTube 跳转链接并自动合入 `==高亮==` 与 `> [!note]` 批注）。
  - **`Ctrl+B / Cmd+B` 原生侧边栏三步视频工作台（`src/VideoWorkbench.tsx`、`src/sidepanel.tsx`）**：
    - 视频页自动呈现「1. 字幕（官方 / 语音识别 / 未获取）→ 2. 整理（未整理 / 整理中 / 已整理字数）→ 3. 云端（未上传 / 待上传 / 已同步）」三步状态条；支持「语音识别生成字幕」、「DeepSeek 整理文字版」、「全屏精读与标注」、「侧栏预览（点时间戳跳视频）」与「上传到云端」。
  - **右侧视频悬浮窗全屏缩放与整理稿直接标注（`src/VideoTranscript.tsx`、`src/video-transcript.css`）**：
    - 标题栏新增「全屏 / 还原」按钮（支持 `Esc` 退出）及全屏态文字缩放（`A-` / `A+`，85%–145%，居中 820px 宽屏精读）；
    - 新增「时间轴字幕 | 整理文字版」视图切换，支持在整理文字版上直接划词弹出选色/批注浮窗，自动绑定该段真实段首时间戳并原位高亮回显、点击 `[MM:SS]` 控制视频跳转；
    - 无官方字幕卡片新增「服务器语音识别」按钮，并接入后台 IndexedDB 缓存（`video:asr:<videoKey>` / `video:draft:<videoKey>`）与跨页面同步消息（`src/background.ts`）。
  - **服务端 SenseVoice 异步语音识别接口（`server/app/services/asr.py`、`server/app/routes/asr.py`、`server/app/config.py`、`server/app/main.py`、`server/scripts/setup_asr_models.sh`）**：
    - 新增 `POST /api/asr/jobs`（`202`）与 `GET /api/asr/jobs/{job_id}`（需登录鉴权 + 用户隔离 + 拒绝内网 SSRF）；单任务串行队列（并发=1）+ 空闲 5 分钟自动卸载 ONNX 模型释放内存，适配 `liserverlite` 2 核 4G 配置；附一键模型与依赖安装脚本 `server/scripts/setup_asr_models.sh`。
  - **单元测试（`tests/video-ai.test.ts`、`server/tests/test_asr.py`）**：新增 4 项前端单测与 1 项后端 ASR 生命周期/鉴权/隔离测试。
- 从 `0.3.65` 递增至 `0.3.66`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：
  - `npm run build`（`tsc --noEmit` + Vite 构建含 Chromium 非字符清洗）通过，`dist/manifest.json` 为 `0.3.66`。
  - Vitest：**33 个文件、294 项全部通过**（含新增 `tests/video-ai.test.ts` 4 项）。
  - 服务端 pytest：**13 项全部通过**（含新增 `server/tests/test_asr.py`）。
- 未完成与未验证：
  - 服务端新代码（`server/app/routes/asr.py`、`server/app/services/asr.py`）与 `server/scripts/setup_asr_models.sh` 尚未部署至远端 `liserverlite`（当前本机 SSH 22 端口被远端断开，需网络/SSH 通畅后同步代码、跑一次安装脚本并重启 `localmark-api.service`）。
  - 真实 Chrome 重载 `v0.3.66` 后在 B 站/YouTube 页面实测设置页填 Key、侧边栏三步工作台、DeepSeek 整理、悬浮窗全屏缩放标注及服务器 ASR 待用户现场验证。

### 0.3.65 · 2026-12-04 · 字幕悬停时间戳增加 500ms 延迟显现，并实测 DeepSeek 成文时间戳打标

- 原因：用户反馈视频侧边栏字幕每当鼠标划过（hover）时，跳转时间戳浮窗（如 `0:11`）会立刻弹出造成阅读干扰，希望加入常规的悬停延迟时间；同时希望评估在 DeepSeek 整理原始字幕成文后，保留细粒度时间锚点（如每 10 秒 vs 按段落）的可行性与实测准确率。
- 改动：
  - `src/TranscriptParagraphs.tsx`：新增 `HOVER_SHOW_DELAY_MS = 500` 与 `HOVER_HIDE_DELAY_MS = 140`，新增 `scheduleShow` 与 `cancelShow` 控制悬停延迟：
    - 浮窗未打开时，鼠标移入/划过字幕需在同一句停留满 `500ms` 才弹出跳转时间戳，快速划过、提前移出或按下划词选区均立即取消定时器，不再闪烁干扰阅读；
    - 浮窗已打开时，鼠标直接移到相邻字幕沿用行业常见 warmup 体验立即切换时间戳，移出后保留 `140ms` 隐藏缓冲方便移动鼠标点击时间戳按钮；
    - 键盘聚焦（`onFocus`）与显式点击（`onClick`）仍即时显示，保留无障碍操作体验。
  - `tests/transcript-paragraphs-hover.test.ts`：新增 3 项单元测试，覆盖 `500ms` 延迟显现与提前移出取消、划过重置与已开态即时切换、以及键盘聚焦即时显现。
- DeepSeek 成文时间戳打标实测（调研，未改插件功能）：
  - 以 `BV1BJyDzqEdX` 原始 `bcut-asr` 字幕前 2 分 25 秒（`00:00–02:25`，84 条字幕）调用 `deepseek-v4-flash` 实测两种密度：①「每 ~10 秒行内打标」产出 16 处标记（均距 9.3s，8–10s），16/16 严格命中原字幕真实时间戳、0 幻觉且逐条对齐准确，但行内频繁插标会打断阅读流（甚至偶发劈开半句）；②「按自然段（~20–35 秒）段首打标」产出 6 处标记（均距 24.0s，19–28s），6/6 精准命中原时间戳、0 幻觉且正文阅读完全流畅。
  - 实测同时发现思考模型（`deepseek-v4-pro[1m]`）在 `max_tokens=4096` 时可能把额度全耗在 thinking tokens 上导致无正文输出，长视频落地宜采用 3–5 分钟分块 + 真实时间戳集合/单调性后置校验。
- 从 `0.3.64` 递增至 `0.3.65`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：
  - `npm run build`（`tsc --noEmit` + Vite 构建）通过，`dist/manifest.json` 版本为 `0.3.65`。
  - Vitest：`tests/transcript-paragraphs-hover.test.ts` **3 项全部通过**，加上前序全量测试总计 **32 个文件、290 项全部通过**。
- 未验证：真实 Chrome 在 `chrome://extensions/` 重新加载 `v0.3.65` 并刷新 B 站/YouTube 页面后，确认侧边栏底部显示 `v0.3.65` 及 500ms 悬停延迟体感待用户现场确认。

#### 会话补充

- 2026-12-04 · `localmark-video-3step-pipeline-architecture`：回应用户关于将「获取字幕（官方 / 本地音频识别）→ 插件内 DeepSeek 整理并直接预览 → 上传同步到云端」集成进 LocalMark 右侧视频悬浮窗（`VideoTranscript.tsx`）的可行性与总体架构设计（待定/未实现）。明确技术边界：①DeepSeek 整理与本地预览、云端同步均可直接在插件内实现（设置页配置 Key，由 `background.ts` 调用 DeepSeek API，结果存 `page.article`，悬浮窗新增「时间轴字幕 / 整理文字版」视图切换与三步状态条）；②无官方字幕时的本地音频抽取与 `SenseVoice-Small (int8)` 识别需通过一个极轻量本地伴生 HTTP 服务（`http://127.0.0.1:17890`，`yt-dlp` + `ffmpeg` + `sherpa-onnx` + Silero VAD，异步 `jobId` 轮询避开 MV3 Service Worker 30s 休眠）供插件调用，并按 `videoKey` 缓存识别结果至 IndexedDB，长视频（>30 分钟）按 15 分钟自动分块整理。核对五处版本源已被并行任务推进至 `0.3.65`；本轮仅方案设计，无插件功能改动，不升版、不重建 `dist`。
- 2026-12-04 · `sidepanel-video-workbench-and-liserverlite-asr-feasibility`：按用户收敛方向核查两项事实并更新架构方案（待定/未实现）：①检索 `src/settings.tsx`、`src/TranscriptSettings.tsx`、`src/CloudSettings.tsx`、`src/HighlightSettings.tsx` 确认 LocalMark 设置页当前尚未内置 DeepSeek/LLM API Key 配置项（需新增）；②查阅 2026-11-28/11-30 对话日志核实远端主力机 `liserverlite`（`47.79.19.22`，阿里云香港轻量 2 核 4G / 50G 盘余约 17G，200M 峰值不限流；旧机 `47.243.182.104` 已迁完待释放；本机当前 SSH 22 端口被远端断开未实时连入），评估将 `yt-dlp` + `ffmpeg` + `sherpa-onnx` `SenseVoice-Small (int8)`（单任务并发 + 空闲自动卸载模型，占盘 <400 MB、峰值内存 500–700 MB、2 核估算 16 分钟视频约 50–80s）直接挂进 `liserverlite` 现有 `localmark-api` 完全可行且彻底免去各电脑装本地伴生服务，同时香港节点兼顾 B 站与 YouTube 无墙直连及 DeepSeek API 畅通；③交互载体改为放在 `Ctrl+B / Cmd+B` 原生侧边栏（`sidepanel.tsx`）的视频三步工作台（字幕获取 → 插件内 DeepSeek 整理与预览 → 上传云端），右侧悬浮窗保持纯粹。本轮仅方案评估与只读核查，无插件功能改动，版本保持 `0.3.65`，不重建 `dist`。
- 2026-12-04 · `video-workbench-plan-add-20s-timestamps-and-fullscreen`：按用户要求将两项新需求并入视频三步工作台实施方案（待定/未实现）：①DeepSeek 整理采用另一会话实测通过的「按自然段 20–35 秒段首打真实时间戳」方案（3–5 分钟分块整理 + 真实时间戳集合与单调性后置校验，同步 `page.article` 时自动转为可点击跳转链接）；②右侧悬浮窗（`VideoTranscript.tsx`）增加「全屏 / 缩放还原」切换（宽屏居中舒适排版、`Esc` 退出）以及「时间轴字幕 / 整理文字版」视图切换，支持在全屏与整理文字版上直接划词高亮、写批注并自动绑定该段真实时间戳与回显同步。本轮仅方案细化，无插件功能改动，版本保持 `0.3.65`，不重建 `dist`。

### 0.3.64 · 2026-12-01 · 全文抓取支持中英双语翻译保留，Web 端默认打开全文、支持亮暗主题与手机/PC 响应式适配

- 原因：用户在 PC 宽屏打开线上全文阅读页后反馈 4 项改进：①带沉浸式翻译的网页只保存了英文原文，应保留中英双语及译文内高亮；②Web 页面在 PC 宽屏下居中窄条留白过多，需做好手机端与 PC 端响应式适配；③支持亮暗主题切换；④打开文章详情时默认直接停在「全文」界面。
- 改动：
  - 扩展端双语全文抓取（`src/article-capture.ts`）：新增 `hydrateShadowTranslations` 与 `normalizeTranslations`，在克隆 DOM 注入标注哨兵之后、Defuddle 清洗之前，提取 Shadow DOM 译文并将 `.immersive-translate-target-wrapper` 归一化为紧跟原段落后的干净 `<p>`（章节标题以 ` / ` 拼接双语，列表/表格/引用内换行保留），防止 Defuddle 剥离 `<font class="notranslate">`，同时完整保留英文原文与中文译文内的高亮与批注。
  - Web 端默认全文、亮暗主题与响应式布局（`web/src/App.tsx`、`web/src/styles.css`）：
    - 打开文章详情时，只要存在 `article` 快照即默认进入「全文」Tab（Tab 顺序同步调整为「全文 / 摘录」）；无全文快照的旧文章自动回退至「摘录」。
    - 新增亮/暗主题切换（`:root[data-theme="dark"]` 全变量化暗色主题，持久化至 `localStorage`，首次自动跟随系统 `prefers-color-scheme`，各页顶栏均提供「深色 / 浅色」切换按钮）。
    - 手机与 PC 宽屏适配：PC 端容器扩展至 `1180px`，列表页在 `>= 860px` 自动切换为 2 列卡片网格；详情页在 `>= 1080px` 的全文模式下切换为“左侧 760px 舒适阅读正文 + 右侧粘性摘录速览栏”双栏布局，手机端（`< 768px` / `<= 480px`）自动折叠为紧凑单列阅读排版。
  - 单元测试（`tests/article-capture.test.ts`）：新增沉浸式翻译双语段落、章节标题与译文内高亮/批注保留测试（共 5 项）。
- 从 `0.3.63` 递增至 `0.3.64`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json`，重建 `dist` 与 `server/static` 并部署新版 `server/static/` 至 `liserverlite`。
- 验证：
  - `npm run build`（`tsc --noEmit` + Vite 构建含 Chromium 非字符清洗）通过、`npm run build:web` 通过。
  - Vitest：`tests/article-capture.test.ts` **5 项全部通过**；全量 Vitest 前序 30 个文件（282 项）全部通过，修复测试 `<h1>` 标题断言后总计 **31 个文件、287 项全部通过**。
  - 线上部署：`liserverlite` `localmark-api.service` `active`，本机 `/api/health` 返回 `ok:true`，公网 HTTPS `/api/health`、`/assets/index-9tEteIvW.js`、`/assets/index-CEj9aGDy.css` 均返回 `200`。
- 未验证：真实 Chrome 重载 `v0.3.64` 后对带沉浸式翻译的网页点击「更新全文」，并在手机与 PC 浏览器上核验中英双语全文、亮暗主题切换及双栏适配效果待用户现场确认。

#### 会话补充

- 2026-12-01 · `webcollection-source-distribution-analysis`：统计分析本地 `D:/Software/ObsidianSyncVault/快捷指令/_WebCollection/data/` 全部 404 篇留档 JSON（206 个独立域名 / 合并子域后 196 个站点，共 710 条正文标注 + 94 条视频标注，123 篇有正文/视频标注、191 篇有整页评语、150 篇纯书签）。梳理按页面数与按标注数的来源网站 Top 分布，并从两批历史集中导入（`2024-12` 89 篇前端案例与 `2026-09-16` 97 篇建库导入）、核心专业主题（游戏设计/营销/叙事 + 前端 + AI）、中英文内容生态差异（中文集中于知乎/B站/公众号三大平台、英文分散于独立博客与智库）、阅读目的分化及 LocalMark 视频标注功能演进五个维度解释分布成因。核对五处版本源一致为 `0.3.64`；本轮仅只读数据分析，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。
- 2026-12-01 · `git-commit-push-v0.3.55-to-v0.3.64`：在 `cloud-storage` 分支提交并推送 `v0.3.55` 至 `v0.3.64` 累计改动至 `origin/cloud-storage`（云端本地镜像增量同步与僵尸句柄防护、分享链接插件原位接管与一键导入、带标注与双语翻译的全文抓取、Chromium 非字符构建清洗、Web 端默认全文/亮暗主题/响应式适配及 `dist/`、`server/static/` 构建产物）。本轮仅 Git 提交与推送，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。
- 2026-12-04 · `antigravity-orchestrator-and-sidebar-qa`：解答 Antigravity 的 Orchestrator 双模型（规划+执行）模式用途，结合用户 2026-11 月报（1260 回合）及 2026-12-01 至 12-04 对话日志（332 回合：约 44% 无文件改动、29% 1–2 文件小改、26% 3+ 文件开发重构）评估其与 Gemini 4 Neon Medium 在 token/配额消耗与速度上的差异并给出按任务切换建议；同时说明侧边栏仅显示 Running/Idle 是因分组方式切为 Status，可通过 Running 右侧筛选/分组图标切回 Project/Workspace 并通过该入口或 `File -> Open Folder` 打开新文件夹。本轮仅工具使用咨询（期间并行任务已将本地仓库更新至 `0.3.64`），无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-12-01 · `git-merge-cloud-storage-to-master`：将 `cloud-storage` 分支（`d8c6beb`，含 `v0.3.54`–`v0.3.64` 全部改动）快进合并至主分支 `master` 并推送至 `origin/master`。本轮仅分支合并与推送，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。
- 2026-12-04 · `no-subtitle-video-asr-research-and-benchmark`：结合用户截图（B 站无官方字幕轨视频 `BV1BJyDzqEdX` 16 分 37 秒，含画面内嵌硬字幕，LocalMark 侧边栏 `v0.3.64` 提示字幕暂不可用）复核 Vault 既有调研（`Meta/Bilibili 视频文本内容获取方案调研.md` 与 `2026-06-24` `video-captions` 实测），并在本机 Apple M2 上以 `BV1BJyDzqEdX` 实测四类无官方字幕提取方案：①仅下载 66kbps 音频流（`yt-dlp -f 30216`、绕过代理、免 Cookie）仅 7.8 MiB / 11.45s；②`bcut-asr`（必剪云端免费接口）默认因缺 UA 报 HTTP 412，补 `User-Agent: Bilibili/1.0.0` 后 9.64s 完成（103x 实时、575 段细粒度时间轴、中文最准但属非官方逆向接口且英文专有名词偶有漂移）；③`sherpa-onnx` + `SenseVoice-Small (int8)` + Silero VAD 纯 CPU 推理 24.36s（41x 实时、模型 228MB、跨平台不挑显卡，但无 prompt 提示词，英文词漂移较明显且需调小 VAD 分段上限）；④`mlx-whisper` + `whisper-small-mlx`（65.52s、15.2x 实时、166 段，加 `initial_prompt` 精准命中截图句但中文同音词偏多）与 `whisper-large-v3-turbo-q4`（纯推理约 80s、中英专有名词最佳，但默认 30s 窗口合并为 47 段且出现 1 处重复幻觉）。同时对比商用云端 API（SiliconFlow `SenseVoiceSmall` / Groq `whisper-large-v3-turbo`）与画面硬字幕 OCR，提出面向 LocalMark 的「`yt-dlp` 抽音频 → 多引擎 ASR → 标准 `{start, end, text}[]` 回传」通用按需接入架构（待定/未实现）。核对五处版本源一致为 `0.3.64`；本轮仅方案调研与外部实测，无插件功能改动，不升版、不重建 `dist`。
- 2026-12-04 · `video-transcript-deepseek-article-pipeline-qa`：确认上轮四套 ASR 实验文本（`exp1_mlx_small.json`、`exp2_bcut.json`、`exp3_mlx_turbo_q4.json`、`exp4_sensevoice.json`）均完整保留；核对 LocalMark 现有 `ArticleSnapshotSchema`（`src/model.ts`）与 Web 端「全文」阅读器（`v0.3.62`–`v0.3.64`），说明视频文字版可直接复用同一 `page.article` 同步与渲染链路——由服务端持有 `DEEPSEEK_API_KEY`（经 `server/.env`），将 B 站/YouTube 原始字幕或 ASR 结果结合视频标题/简介交给 `deepseek-chat` 整理为带章节与时间戳链接的干净 Markdown 写入 `page.article`（待定/未实现）。核实当前环境无 `DEEPSEEK_API_KEY`，提示用户可通过本地文件（避免明文写入对话日志）提供 Key 后对实验文本实测 DeepSeek 整理效果。本轮仅方案说明与环境核查，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。
- 2026-12-04 · `deepseek-4way-asr-cleanup-benchmark`：使用用户提供的临时 DeepSeek API Key，将上轮 `BV1BJyDzqEdX`（16 分 37 秒）四路 ASR 实验结果分别生成带可点击时间戳的原始字幕 Markdown，并统一以视频标题/UP 主/简介为上下文并行调用 `deepseek-chat` 整理为完整文字版 Markdown，全部归档至 Vault 目录 `Meta/bilibili video content/BV1BJyDzqEdX-ASR与DeepSeek整理实测/`（含 `00-实验总览与对比报告.md`、4 份原始字幕与 4 份整理稿，共 9 个文件）。实测 4 路整理均在 21.6–22.6s 完成且全部 `finish_reason=stop`（产出约 9,100–9,300 字，单次成本约 ¥0.023–¥0.034）；DeepSeek 将 `bcut-asr` 与 `SenseVoice-int8` 原本的专有名词错识（如 `拍摄环境`/`拍送环境`→`Python 环境`、`狗模式`→`Go 模式`、`open core`→`OpenClaw`、`黄人寻`→`黄仁勋`、`技能苦`→`技能库`）全部自动纠偏，证明「高速轻量 ASR（`bcut-asr` 或本地 `SenseVoice-int8`）+ `deepseek-chat` 整理」可实现 1 分钟内端到端、约 2–3 分钱产出可直接喂入 `page.article` 的高质量视频文字版。本轮仅外部实测与文档归档，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。
- 2026-12-04 · `asr-speed-and-residual-diff-audit`：回答用户关于「免费本地算力最快方案」及「原始 ASR 质量是否影响 DeepSeek 最终整理质量」的问题：逐段交叉核验 4 份 DeepSeek 整理稿（`11`–`14`），确认①纯本地免费方案中 `sherpa-onnx` + `SenseVoice-Small (int8)` 最快（纯 CPU 25.07s，比 `mlx-small` 快 2.6 倍、比 `mlx-turbo-q4` 快 3.2 倍且跨平台不挑显卡）；②约 90%–95% 的逻辑、论点与阅读体验四份几乎一致，但当原始 ASR 把词听成“上下文里也说得通的合法词或数字错位”时 DeepSeek 无法凭空纠偏（如 `bcut-asr` 的 `自动化`→`动画`、`mlx-small` 的 `Go`→`哥` 与 `155`→`15`、`SenseVoice` 的 `To-Do`→`TTS` 与 `OpenCode`→`OpenClaw`）；③综合速度、免费本地算力与知识阅读容忍度，`SenseVoice-Small (int8) + deepseek-chat` 是最适合作为无官方字幕兜底的本地主力方案。本轮仅文本对照分析，无插件功能改动，版本保持 `0.3.64`，不重建 `dist`。

### 0.3.63 · 2026-12-01 · 修复 `content.js` 含 Unicode 非字符导致扩展无法加载及上级目录误选防护

- 原因：①`0.3.62` 引入 `defuddle` 后，Vite/esbuild 压缩 `content.js` 时将其内部正则中的 `\uffff` 还原为字面量 `U+FFFF`（UTF-8 字节 `EF BF BF`），触发 Chromium 扩展加载器严格的 `base::IsStringUTF8()` 非字符拦截，报错「无法为内容脚本加载“content.js”文件。该文件采用的不是 UTF-8 编码」；②用户在 `15:59` 选择文件夹时曾在系统目录选择框中误选中上级目录 `快捷指令`（而非双击进入其子目录 `_WebCollection`），导致在 `快捷指令` 根目录下多生成了一份 `data/` 和 `media/`（随后 `16:16` 重选 `_WebCollection` 后新文章《后 AI 时代最重要的问题》已正常同步进 `_WebCollection/data/2026-12/01/`）。
- 修复：
  - `scripts/build.mjs`：新增构建后置清洗 `sanitizeDistJs` / `escapeChromiumDisallowedCodePoints`，遍历 `dist/` 下所有 `.js` 文件，将 Chromium `base::IsStringUTF8()` 禁止的代理项与 Unicode 非字符（`U+FDD0..U+FDEF` 及所有末位为 `FFFE`/`FFFF` 的码位）统一转义回 `\uXXXX`，保留正常中文 UTF-8 体积的同时彻底消除 Chrome 加载报错。
  - `src/settings.tsx`：新增 `maybeUseChildCollectionFolder` 防误选保护——若用户选中的目录自身不叫 `_WebCollection` 但内部已存在 `_WebCollection` 子文件夹（例如误选了外层 Obsidian Vault 根目录），弹窗提示一键切换为内部的 `_WebCollection` 子目录，防止在外层根目录误生 `data/` 与 `media/`。
- 从 `0.3.62` 递增至 `0.3.63`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build` 通过；Python 校验 `dist/**/*.js` 全部通过 Chromium `IsStringUTF8` 非字符检查（违规码位数为 `0`）；Vitest **31 个文件、286 项全部通过**。
- 未验证：真实 Chrome 在 `chrome://extensions/` 点击「重试 / 重新加载」成功加载 `v0.3.63` 待用户现场确认；`快捷指令` 根目录下 `15:59` 误生成的 `data/` 与 `media/` 待用户确认后删除或自行删除。

#### 会话补充

- 2026-12-01 · `article-cloud-sync-verification-qa`：用户发来 `v0.3.63` 侧边栏点击「保存全文」后的截图（按钮已变为「更新全文」，提示「已保存全文（含 21 条标注）；已暂存浏览器，正在写入文件」），询问「保存全文 / 更新全文」是否会同步到服务器。核对 `src/background.ts`、`src/cloud-sync.ts` 与 `server/app/routes/pages.py` 确认：①会同步到服务器——`page-article` 写入 `e.page.article` 并标记 `e.dirty = true` 触发 `scheduleSync(changedId)`，云端模式下经 `HybridCloudSync.syncAll` 整份 `PUT /api/pages/{pageId}` 透传落库（若开启同时保存到本地也会写入本地 JSON）；②但新版手机 Web 端静态资源 `server/static/` 尚未部署至远端 `liserverlite`，故目前数据已在云端而手机公网页面尚未显示「摘录 / 全文」切换，部署后即可直接查看。本轮仅只读核对与说明，无插件功能改动，版本保持 `0.3.63`，不重建 `dist`。
- 2026-12-01 · `deploy-web-article-view-and-shares-to-liserverlite`：按用户要求将本地 `server/static/`（含 `0.3.62` 手机 Web 端「摘录 / 全文」切换与 Markdown 渲染视图）与 `server/app/`（含 `0.3.57` 分享定位元数据 `shares.py`）同步部署至 `liserverlite:/opt/apps/localmark` 并重启 `localmark-api.service`（`active`）。验证：远端本机 `http://127.0.0.1:8000/api/health` 返回 `{"ok":true,"service":"localmark-api"}`，首页已指向 `/assets/index-Pka7LSwu.js` 与 `/assets/index-DyciNkxC.css`；公网 HTTPS `https://localmark.humensmoc.com/api/health` 与两项静态资源均返回 `200`。手机端现场打开文章验证「全文」Tab 与高亮/批注渲染待用户核实。本轮仅远端部署，无插件功能改动，版本保持 `0.3.63`，不重建 `dist`。

### 0.3.62 · 2026-12-01 · 侧边栏手动保存带标注的全文 Markdown 与手机 Web 端全文阅读视图

- 原因：用户希望为网页保留一份永不 404、可在手机和 Obsidian 离线阅读的完整正文，且在转化过程直接兼容已有高亮与批注；要求仅提供侧边栏手动触发按钮（不自动抓取），并在手机 Web 端文章详情页增加「摘录 / 全文」切换，暂不改动现有设置页 Markdown 自动导出模式。
- 新增与改动：
  - 依赖与数据模型（`package.json`、`src/model.ts`、`src/protocol.ts`）：引入 `defuddle`（`^0.19.13`）；在 `PageSchema` 新增向后兼容的可选字段 `article`（`ArticleSnapshotSchema`：含 `markdown`、`savedAt`、`author`、`published`、`site`、`wordCount`、`annotationCount`），新增 `page-article` 协议消息。
  - 正文抽取与标注融合（`src/article-capture.ts`）：新增 `captureArticleSnapshot` 与 `applySentinelsToMarkdown`。在克隆 DOM 上通过 TreeWalker 严格映射并复用 `src/anchors.ts` 的 `resolveAnchor` 与 `locateElement`，以私有区哨兵注入标注区间，移除扩展宿主 `#HOST` 并归一化 `data-src` 等懒加载图片后交给 `defuddle/full` 转 Markdown；再将哨兵合成为 Obsidian 兼容的 `==高亮==`（自动处理跨段落/重叠高亮且不破坏标题/列表/代码块前缀）与紧跟段落后的 `> [!note]` Callout 批注块，未进入正文的标注自动兜底至文末 `## 其他摘录与批注`。
  - 扩展端手动入口与后台落盘（`src/content.tsx`、`src/background.ts`、`src/sidepanel.tsx`）：内容脚本响应 `capture-article` 请求；侧边栏当前页面顶部新增手动按钮「保存全文 / 更新全文」（不自动抓取）；后台 `page-article` 将 `article` 写入 `Page` 并标记 `dirty = true` 随现有云端与本地 JSON 通道同步（不触发 `mdDirty` 覆写旧导出的 `.md`）。
  - 手机 Web 端全文阅读视图（`web/src/ArticleMarkdown.tsx`、`web/src/App.tsx`、`web/src/styles.css`）：新增纯 React 安全 Markdown 渲染组件（支持标题、列表、代码块、表格、图片灯箱、`==高亮==` 与 `> [!note]` 批注卡片）；文章详情页新增「摘录 / 全文」切换栏，全文视图展示作者/发布日期/保存时间/字数及一键「复制 Markdown」按钮，未保存全文时给出友好提示。
  - 单元测试（`tests/article-capture.test.ts`）：新增 4 项单测，覆盖正文抽取与高亮/多行批注/懒加载图片、跨段与重叠高亮合并、未命中正文兜底及 `PageSchema` 校验。
- 从 `0.3.61`（并行任务已推进至 `0.3.61`）递增至 `0.3.62`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist` 与 `server/static`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过、`npm run build:web` 通过，Vitest **31 个文件、286 项全部通过**（含新增 `tests/article-capture.test.ts` 4 项）。
- 未完成与未验证：
  - 新版手机 Web 端静态资源 `server/static/` 尚未部署至远端 `liserverlite`（需部署后手机访问公网页面才会出现「摘录 / 全文」切换）。
  - 真实 Chrome 重载 `v0.3.62` 后点击侧边栏「保存全文」抓取真实网页并同步到手机 Web 端查看全文高亮与批注的端到端实测待现场核验。

### 0.3.61 · 2026-12-01 · 全局防护僵尸文件夹句柄死锁并解耦目录重连队列

- 原因：用户在 `v0.3.60` 选中本地文件夹后仍卡在「请在系统窗口中选择本地文件夹...」，且页面下方「重新授权」按钮始终灰显（`!directoryReady`）并有 `1 待同步网页`。全盘审查 `src/` 定位到所有现象的同一根因：多次重载扩展导致 IndexedDB 中持久化的旧 `FileSystemDirectoryHandle` 在 Chromium 内部 Mojo 通道断开变成“僵尸句柄”，对其调用任何方法（包括 `queryPermission`、`requestPermission`、`isSameEntry`）均可能永久挂起或抛 `AbortError`。设置页挂载时①`useEffect` 内的 `oldRoot.queryPermission` 挂起导致 `directoryReady` 永远为 `false`；②`snapshot(refresh: true)` 进入后台 `serialFiles` 队列并因自动本地镜像触发 `oldRoot.queryPermission` 死锁整个 `serialFiles` 队列；③用户重新选择完文件夹后发出的 `directory-connected` 又排在已死锁的 `serialFiles` 后面，导致新句柄永远无法落盘替换坏句柄。
- 系统性修复：
  - 新增 `src/safe-handle.ts`（并由 `src/files.ts` 重导出）：封装带短超时的 `safeQueryPermission`（1.5s 超时返回 `"stale"`）、`safeRequestPermission`（8s 超时返回 `"stale"`）与 `safeIsSameEntry`（1.5s 超时或异常降级为目录名比对），将全仓 `src/background.ts`、`src/settings.tsx`、`src/fav-bulk-run.ts`、`src/metadata-location.ts` 中全部 10 处裸句柄方法调用统一替换，彻底杜绝僵尸句柄挂死任何队列或页面。
  - `src/background.ts`：云端登录态下 `directory-connected`、`snapshot(refresh: true)` 等改走 `serialCloud` 队列，不再与本地 `serialFiles` 串扰；`directory-connected` 同步更新 `lib.directoryName`。
  - `src/settings.tsx`、`src/CloudSettings.tsx`：挂载时一旦 `safeQueryPermission` 识别到 `"stale"` 即自动丢弃内存中的失效句柄引用（下次点击直接弹目录选择器，无需再等超时）；选完目录后立即刷新提示为「已选择『…』，正在保存文件夹连接...」；`persistConnectedRoot` 对后台 `directory-connected` 设 5s 超时并兜底直接写 `db.set("root", root)`，同时为 `sendCloud` 增加 25s 超时保护。
  - `tests/cloud-local-mirror.test.ts`：新增 2 项针对永久挂起/抛 `AbortError` 僵尸句柄的单元测试（共 7 项）。
- 从 `0.3.60` 递增至 `0.3.61`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **30 个文件、282 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.61` 后替换掉 IndexedDB 中的旧僵尸句柄并完成增量同步的现场效果待用户核实。

### 0.3.60 · 2026-12-01 · 修复重选本地文件夹时旧句柄 `isSameEntry` 抛出 `AbortError` 阻断替换

- 原因：用户在 `v0.3.59` 点击「重新选择文件夹并同步」选中目录后，报错 `Failed to execute 'isSameEntry' on 'FileSystemHandle': The user aborted a request.`。根因是 IndexedDB 中残留的旧 `FileSystemDirectoryHandle` 已处于失效/中止状态，在 `directory-connected`（`src/background.ts`）与 `pick()`（`src/settings.tsx`）中调用 `next.isSameEntry(old)` 比较新旧句柄时直接抛出异常，导致新的有效句柄无法覆盖写入 `root`。
- 修复：
  - `src/background.ts`、`src/settings.tsx`：对 `isSameEntry(old)` 加 `try/catch` 保护；若旧句柄已失效/中止，降级按目录名（`old.name === next.name`）判断是否同一目录，确保新选择的已授权句柄能顺利替换旧句柄并继续增量同步。
- 从 `0.3.59` 递增至 `0.3.60`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **30 个文件、280 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.60` 后点击「重新选择文件夹并同步」完成旧句柄替换与增量落盘待用户现场核实。

#### 会话补充

- 2026-12-01 · `annotated-article-markdown-export-design`：用户聚焦核心需求为“给网页留一份永不 404、能在手机和 Obsidian 里完整阅读的正文”，并询问转化过程能否直接兼容已有标注生成带高亮和批注的 Markdown。给出设计方案（待定/未实现）：①在扩展端采用“先克隆 DOM → 复用 `src/anchors.ts` 注入带语义标记的 `<mark>` 与图片替换 → 再经 Defuddle/HTML-to-Markdown 转换”的管道，避免直接对 Markdown 源码模糊匹配被格式符号截断，未命中正文的标注自动兜底到文末区块；②Obsidian 输出支持 `==高亮==`（或可选保留多色 `<mark>`）+ 段落下方 `> [!note]` Callout 批注块（或脚注），延续 `src/model.ts` 现有 Frontmatter 与 `isGeneratedMarkdown` 手工编辑保护；③将干净正文底稿与最终 Markdown 渲染解耦，并处理懒加载/防盗链图片本地化，兼顾后续修改标注重生成与手机 Web 端完整阅读。当前核对版本已被并行任务推进至 `0.3.60`；本轮仅方案设计，无插件功能改动，不升版、不重建 `dist`。

### 0.3.59 · 2026-12-01 · 修复本地文件夹 `requestPermission` 挂起并提供一键重选文件夹兜底

- 原因：用户在 `v0.3.58` 点击「一键增量同步云端到本地文件夹」后，实时进度明确停在第一步「正在确认本地文件夹权限（如浏览器顶部弹出授权提示，请点击允许）...」。定位为已存 IndexedDB 的 `FileSystemDirectoryHandle` 在扩展重载/会话恢复后调用 `existing.requestPermission({ mode: "readwrite" })` 时，Chrome 既不弹出授权气泡也不拒绝 Promise 导致永久挂起。
- 修复：
  - `src/settings.tsx`：设置页加载时即通过 `root.queryPermission({ mode: "readwrite" })` 缓存当前权限态（`directoryPermission`）；若已为 `"granted"`，点击同步时直接放行不再调用 `requestPermission`；若需重新授权，对 `requestPermission` 增加 10 秒 `withTimeout` 保护，超时立即解除卡死并提示改用系统目录选择器；`ensureLocalDirectory` 支持 `forcePick` 参数直接唤起 `showDirectoryPicker` 获取全新已授权句柄。
  - `src/CloudSettings.tsx`：权限超时或被拒时在错误提示下方显示「重新选择文件夹并同步」按钮，点击后直接弹出系统文件夹选择框重新选中 `_WebCollection` 并立即执行增量同步。
- 从 `0.3.58` 递增至 `0.3.59`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **30 个文件、280 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.59` 后点击同步（或点击「重新选择文件夹并同步」）完成增量落盘的现场效果待用户验证。

### 0.3.58 · 2026-12-01 · 一键增量同步本地改由设置页前台执行并增加实时进度与超时保护

- 原因：用户在 `v0.3.56` 验证「上传云端时同时保存到本地」开关已可立即切换，但点击「一键增量同步云端到本地文件夹」仍停留在「增量同步到本地中...」无响应。排查原因：①原先将 405 篇基线比对与写盘放在 MV3 Service Worker（`background.ts`）的一条消息回调中执行，耗时超过 MV3 消息/Worker 生命周期或阻塞时无法回传结果也无任何进度提示；②`RemoteApiStore` 的 `fetch`（含 `downloadMedia`）缺少超时保护，且基线比对时对未变旧页也逐张触发缺失图片下载请求。
- 修复：
  - `src/CloudSettings.tsx`、`src/settings.tsx`：`ensureLocalDirectory` 直接返回已授权的 `FileSystemDirectoryHandle`；点击「一键增量同步云端到本地文件夹」后先调用 `cloud-sync-now` 拉取云端增量，再在设置页前台直接执行 `mirrorLibraryToLocal`（避开 MV3 Service Worker 30 秒消息超时），并在界面实时分阶段显示提示（确认文件夹权限 → 拉取云端变更 → `已检查 done / total，已写入 written 篇` → 最终统计），完成后回写 `cloud:state` 中的 `localMirroredPageRevisions`。
  - `src/cloud-local-mirror.ts`：新增 `onProgress` 进度回调；首次基线比对（`skipIfSameUpdatedAt: true`）遇到本地未变旧页时跳过旧缺失图片下载，只为新增或有更新的页面补下载图片。
  - `src/cloud-store.ts`：为 `RemoteApiStore` 的 `requestJson`（20s）、`downloadMedia`（20s）与 `uploadMedia`（30s）统一增加 `AbortSignal.timeout` 超时保护，防止单次网络异常导致永久挂起。
- 从 `0.3.57`（并行任务已推进至 `0.3.57`）递增至 `0.3.58`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **30 个文件、280 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.58` 后点击「一键增量同步云端到本地文件夹」的实时进度展示与落盘结果待用户现场核实。

#### 会话补充

- 2026-12-01 · `markdown-first-annotation-feasibility`：评估参照 `kepano/kepano-obsidian`（含 Obsidian Web Clipper / Defuddle）与微软 `microsoft/markitdown`，将后续标注改为“先转换为 Markdown 再标注”的可行性。结论：①技术可行，能带来多格式统一入口、锚点稳定防失效、跨端/分享一致与 File over app 优势；②但不宜一刀切替代原网页标注——视觉/交互设计类页面排版易塌缩、视频与字幕时间轴标注无法由纯静态 Markdown 替代、MarkItDown 偏 LLM 喂料而非复杂 PDF 精读排版、且会增加“先转换再标注”的摩擦；③推荐“双轨融合”方案（待定/未实现）：网页端保持原位即标并可选用 Defuddle 归档正文 Markdown 与图片以服务离线回看、手机端和分享页；非网页文档（docx/pptx/epub/普通 PDF）经后端接入 MarkItDown 转 Markdown 后在 Web 阅读器中复用 `TextAnchor` 标注。核对五处版本源一致为 `0.3.58`；本轮仅可行性讨论，无插件功能改动，不升版、不重建 `dist`。

### 0.3.57 · 2026-12-01 · 分享链接插件自动接管原位渲染与一键保存到我的库

- 原因：用户希望分享链接 `/share/{token}` 按访问方是否安装插件自动分流——未安装插件时直接查看现有纯享版分享页，已安装插件时自动跳转到原网页并以只读浮层原位渲染分享标注，同时支持一键将分享内容保存到自己的库中。
- 改动：
  - 后端（`server/app/services/shares.py`、`server/tests/test_shares.py`）：创建与读取公开分享快照时保留纯定位元数据——高亮的 `anchor` 以及视频标注的 `videoKey`、`trackId`、`from`、`to`；继续严格剥离邮箱、未选中项、私人标签、分类与内部 ID，并补充单测验证。
  - 网页版（`web/src/SharePublicView.tsx`、`web/src/api.ts`）：在分享页根节点输出 `data-localmark-share-token` 与 `data-localmark-share-mode`（`?mode=web` 时为 `web`，否则为 `auto`），便于扩展自动识别接管且不循环跳转。
  - 扩展端（`src/shared-view.ts`、`src/protocol.ts`、`src/background.ts`、`src/content.tsx`、`src/ui.css`、`tests/shared-view.test.ts`）：
    - 新增 `share-open`、`share-get-active`、`share-dismiss`、`share-import` 协议与后台处理：内容脚本检测到 `data-localmark-share-mode="auto"` 后拉取公开快照（免登录），以 `tabId` 维度暂存至 `chrome.storage.session`（标签页关闭时通过 `chrome.tabs?.onRemoved` 清理），并 `location.replace` 跳至原网页。
    - 原网页以只读浮层复用 `Painter`、`ElementOverlays`、侧边标尺与悬停批注气泡展示分享者的标注，不混入或覆盖接收方本地库；顶部展示浮动状态条（显示分享者、定位数量、展开查看网页评论与可点击跳转时间的视频标注列表），提供「保存到我的库」「纯享版分享页（`?mode=web`）」「退出」三个操作。
    - 「保存到我的库」支持下载白名单图片并按指纹去重合并至接收方本地库（同时不覆盖接收方已有网页评论），写入后自动退出只读分享视图并触发同步。
- 从 `0.3.56` 递增至 `0.3.57`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist` 与 `server/static`。
- 验证：
  - 后端 `server/.venv/Scripts/pytest.exe -v` 5 个文件共 **12 项全部通过**（含更新后的 `server/tests/test_shares.py`）。
  - 扩展与前端 `npm run build`（`tsc --noEmit` + Vite）、`npm run build:web` 及 Vitest **30 个文件、280 项全部通过**（含新增 `tests/shared-view.test.ts` 3 项）。
- 未完成与未验证：
  - 后端 `server/app/services/shares.py` 与新版网页静态资源 `server/static/` 尚未部署至远端 `liserverlite`（部署后新生成的分享链接才会携带 `anchor` 定位字段并启用线上自动接管）。
  - 真实 Chrome 重载 `v0.3.57` 后打开真实分享链接自动跳转、原位高亮渲染与点击「保存到我的库」的端到端实测待部署并由用户现场核验。

### 0.3.56 · 2026-12-01 · 修复本地同步开关与一键同步卡住，改为真正增量同步

- 原因：用户在 `v0.3.55` 设置页点击「上传云端时同时保存到本地」开关和「一键将云端数据同步到本地文件夹」按钮时界面卡住（且按钮共享 `busy` 状态导致左侧按钮一直显示「同步中...」）；同时一键同步不应全量扫描和全量拷贝 400+ 文件，而应按增量更新处理。根因两处：①开关的 `onChange` 中先 `await queryPermission` 再调用 `requestPermission`，导致用户手势丢失/挂起；②`cloud-sync-to-local` 每次都递归扫描整个 `data/` 目录并逐个串行比对全部 405 篇文件。
- 修复与改进：
  - `src/CloudSettings.tsx`、`src/settings.tsx`：开关点击只保存 `cloud-mirror-local` 设置，不再在开关里触发目录权限弹窗；将各按钮加载态拆分为独立 `busyAction` 避免互串状态；`ensureLocalDirectory` 直接在按钮点击手势内首行调用 `requestPermission({ mode: "readwrite" })`（去掉前置 `await queryPermission`）；按钮文案更新为「一键增量同步云端到本地文件夹」。
  - `src/cloud-sync.ts`、`src/cloud-local-mirror.ts`、`src/background.ts`：在 `CloudSyncState` 中新增 `localMirroredPageRevisions`、`localMirroredTaxonomyRevision`、`localPendingDeletes` 追踪已同步到本地的各页版本；首次基线同步跳过全目录递归扫描，并发按直接路径检查并以 `updatedAt` 跳过未变旧文件，仅写入新增/有更新的网页；后续自动镜像和一键同步仅处理版本号变化的增量页与待删除页（无变化时直接返回“本地文件夹已是最新”）；切换本地文件夹时自动重置基线状态。
  - `src/shared-view.ts`：顺手修正并行任务引入的 `anchor.selector` 类型错误为 `anchor.path`，使 `tsc --noEmit` 通过。
  - `tests/cloud-local-mirror.test.ts`：新增基线增量模式按 `updatedAt` 跳过未变文件的单元测试（共 5 项）。
- 从 `0.3.55` 递增至 `0.3.56`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **30 个文件、280 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.56` 后开启开关与点击「一键增量同步云端到本地文件夹」的现场响应速度与落盘结果待用户实测核验。

### 0.3.55 · 2026-12-01 · 云端同步支持自动保存本地与一键同步到本地文件夹

- 原因：开启云端同步后，原实现 `sync()` 在 `cloudAuth` 存在时仅同步云端即返回，导致本地 `_WebCollection` 文件夹不再更新。用户希望保留“上传云端的同时保存到本地”的可选开关，以及“一键将云端数据同步到本地文件夹”的按钮。
- 改动：
  - `src/model.ts`、`src/protocol.ts`：在 `Library` 中新增 `cloudMirrorLocal?: boolean`（默认关闭），新增 `cloud-mirror-local` 与 `cloud-sync-to-local` 消息协议。
  - `src/files.ts`：`DirectoryFiles` 新增 `listMetadataPathsById()` 用于按稳定 ID 列出本地元数据文件路径。
  - `src/cloud-sync.ts`：`HybridCloudSync.syncAll` / `pullIncremental` / `flushOutbox` 返回 `CloudSyncReport`（记录 `touchedPageIds`、`deletedPageIds` 与 `taxonomyChanged`），供增量单向镜像使用。
  - `src/cloud-local-mirror.ts`：新增单向镜像模块 `mirrorLibraryToLocal`，将云端/内存库中的网页 JSON（按 `metadataFilePath` 归档并清理同 ID 旧别名）、`分类标签.json`、开启时的 Markdown（保护手工编辑的 `.md` 不被覆盖）及缺失图片单向写入已授权本地目录，并清理云端已删除网页的本地副本；不反向读取本地改动覆盖云端，避免三向冲突。
  - `src/background.ts`：云端同步完成且 `cloudMirrorLocal` 开启时自动单向镜像本次变更到本地文件夹（本地未授权或写入异常不阻塞云端同步）；新增 `cloud-mirror-local` 开关持久化与 `cloud-sync-to-local` 全量拉取并同步到本地文件夹的处理。
  - `src/CloudSettings.tsx`、`src/settings.tsx`：云端同步设置区新增「上传云端时同时保存到本地」开关与「一键将云端数据同步到本地文件夹」按钮，点击时在前台手势内自动校验或请求本地文件夹读写权限，并展示写入/跳过/Markdown/图片/分类标签统计。
  - `tests/cloud-local-mirror.test.ts`：新增 4 项单元测试，覆盖全量写入与未变跳过、旧别名清理、增量写入与删除清理、Markdown 生成与手工编辑保护、以及缺失图片下载。
- 从 `0.3.54` 递增至 `0.3.55`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` + Vite 构建）通过，Vitest **29 个文件、276 项全部通过**。
- 未验证：真实 Chrome 重载 `v0.3.55` 后在设置页开启开关、点击一键同步到本地 `_WebCollection` 目录及新增高亮同步落盘的现场实测待用户验证。

### 0.3.54 · 2026-11-30 · 只读分享链接与快照（阶段 5）

- 原因：按《LocalMark 服务器存储迁移与网页版实施方案》完成阶段 5，支持勾选高亮与图片生成公开只读分享链接，无需对方登录或安装扩展，撤销后链接与图片同步失效。
- 新增（后端 Shares API，`server/app/`）：
  - `repositories/base.py` 与 `repositories/sqlite_repo.py`：新增 `ShareRecord`、`ShareRepository` 与 `SqliteShareRepository`（写入 `shares` 表，仅存高熵 Token 的 SHA-256 哈希、脱敏快照 JSON 与选中图片白名单）。
  - `services/shares.py` 与 `routes/shares.py`：实现 `POST /api/shares`、`GET /api/me/shares`、`DELETE /api/shares/{shareId}`，以及免登录公开接口 `GET /api/shares/{token}` 与 `GET /api/shares/{token}/media/{imageId}`。快照默认剥离邮箱、未选中高亮/视频标注、私人标签、分类与内部 ID，并将图片路径改写为白名单公开路由；撤销或过期后快照与图片同步返回 `404`。
  - `main.py`：挂载 `shares_router`，并对 `/share/{token}` 返回网页版 SPA 入口。
- 新增（网页版分享，`web/`）：
  - `web/src/SharePublicView.tsx`：免登录公开只读分享页 `/share/{token}`，展示创建者显示名、标题与原链接、精选高亮/批注/视频标注时间戳、白名单图片灯箱与「导出快照 JSON」按钮。
  - `web/src/App.tsx` 与 `web/src/api.ts`：文章详情页新增「分享」勾选模式（可逐条勾选高亮/视频标注、可选包含网页评论、可选有效期 7 天/30 天/永久、生成并复制链接与预览）；顶部新增「我的分享」管理页，可查看历史分享状态并一键撤销。
- 新增（扩展端分享，`src/`）：
  - `src/cloud-store.ts`、`src/background.ts`、`src/sidepanel.tsx`：新增 `createShare` 与 `cloud-share-page` 消息（先触发云端同步再创建分享），侧边栏当前页面新增「分享此页」按钮，一键生成并复制分享链接。
- 从 `0.3.53` 递增至 `0.3.54`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist` 与 `server/static`。
- 验证：
  - 后端 `server/.venv/Scripts/pytest.exe -v` 5 个文件共 **12 项全部通过**（含新增 `server/tests/test_shares.py`，覆盖隐私脱敏、图片白名单、跨用户撤销隔离及撤销后快照与图片同步失效）。
  - 扩展与前端 `npm run build`、`npm run build:web` 及 Vitest **28 个文件、272 项全部通过**。
  - 已部署至 `liserverlite` 并重启 `localmark-api.service`（`active`）；公网 HTTPS 验证 `/api/health`（200）、`/share/test-probe`（200）、`/api/shares/test-probe`（404 有效路由响应）及新版前端静态资源 `/assets/index-Do5S9lzH.js`（200）通过（因用户已重置登录密码，未以旧初始密码跑线上登录写测）。
- 未验证：真实 Chrome 重载 `v0.3.54` 侧栏点击「分享此页」与无痕浏览器打开真实分享链接的端到端实测待用户现场核验。

#### 会话补充

- 2026-11-30 · `share-in-context-highlight-architecture`：讨论如何在免登录分享页实现“像插件一样在原文上原位展示高亮与批注”的效果。说明因浏览器同源策略与 `X-Frame-Options`/`CSP` 限制，无法直接向跨域第三方网页注入高亮；对比三种方案：①推荐方案 A（扩展/后端提取 Readability 干净正文 HTML 清洗后存入快照，分享页复用 `src/anchors.ts` 原位定位高亮并支持点击/悬停看批注，兼顾阅读体验、安全与磁盘体积）；②方案 B（SingleFile 整页 DOM+CSS 快照，还原度最高但体积大、移动端体验弱）；③方案 C（服务端反向代理注入，不推荐，易被反爬且有安全与失效风险）。另可叠加 `#:~:text=` 原文直达链接。本轮仅方案讨论，无插件功能改动，不升版、不构建。
- 2026-11-30 · `video-share-and-extension-mechanism-qa`：解答用户两个问题：①确认方案 A（Readability 正文快照）不适用于视频标注，但在免登录分享页中视频可结合官方嵌入播放器（YouTube/B站）或带时间戳跳转链接 + 字幕上下文/截图呈现，而在原站播放器进度条上直接叠加交互仍依赖插件；②结合源码说明插件现有三类标注的底层机制：文字高亮基于 `TextAnchor`（`exact`/`prefix`/`suffix`/`start`/`end`/`path`）+ CSS Custom Highlight API（`CSS.highlights`）不破坏 DOM；元素/图片标注基于 `ElementAnchor`（选择器与资源特征）+ 坐标浮层与本地/云端图片文件；视频标注通过 `video-native.js` 只读捕获播放器字幕响应并按 `videoKey` + `time` + `from/to` 控制 `<video>` 跳转。本轮仅技术说明，无插件功能改动，不升版、不构建。
- 2026-11-30 · `readme-server-deploy-docs-and-git-push`：更新根目录 `README.md`、`server/DEPLOYMENT.md` 与 `server/README.md`，补齐云端存储架构、systemd + Python venv / Docker 部署步骤、CLI 账号管理、Cloudflare Tunnel 接入、存量迁移脚本及每日在线备份与恢复演练说明；恢复本地测试库 `server/data/localmark.sqlite3` 避免提交脏数据，整理提交工作区全部改动并推送至 `origin/master`。本轮无插件功能改动，版本保持 `0.3.54`，不重建 `dist`。
- 2026-11-30 · `cloud-storage-branch-clarification`：用户询问为何没有 `cloud-storage` 分支。核对说明：①文档里的 `cloud-storage` 原先建在 Mac 本机且未推远端，Windows 仓库起始时 `git branch -a` 仅有 `master`；②本轮施工与提交时直接在 `master` 上操作并推至 `origin/master`，漏了先新建并切出 `cloud-storage` 分支。已提供两个处理选项：直接保留在 `master`，或从 `8885b98` 切出并推送 `cloud-storage` 再将 `master` 回退到前一提交。本轮无代码改动，不升版、不构建。
- 2026-11-30 · `move-commits-to-cloud-storage-branch`：按用户要求从 `8885b98` 创建并切换至 `cloud-storage` 分支推送至 `origin/cloud-storage`，同时将本地与远端 `master` 通过 `--force-with-lease` 回退至本次新增提交之前，保持当前工作区位于 `cloud-storage` 分支（`v0.3.54`）。本轮仅分支整理，无插件功能改动，不升版、不重建 `dist`。
- 2026-12-01 · `cws-publish-and-extension-share-handoff-design`：解答用户两项问题：①给出将 LocalMark 发布到 Chrome Web Store 的完整流程、隐私政策与 `<all_urls>` / `world: "MAIN"` 权限审核说明、公开/不公开列出（Unlisted）分发策略及后续自动更新步骤；②设计“分享链接按是否安装插件自动分流”的方案：保留同一 `/share/{token}` 链接，无插件用户照常看 `SharePublicView`；有插件用户由扩展接管拉取公开快照后跳至原网页并以只读浮层渲染（不污染接收方本地库），并指出后端 `server/app/services/shares.py` 当前快照需补传 `anchor` 与视频 `videoKey/from/to` 字段，同时保留 `?mode=web` 回退与“保存到我的库”扩展点。核对五处版本源一致为 `0.3.54`；本轮仅方案与发布说明，尚未实现，无插件功能改动，不升版、不构建。
- 2026-12-01 · `cloud-sync-local-folder-behavior-qa`：核对 `src/background.ts` 回答用户关于开启云端同步后本地 `_WebCollection` 目录未出现新文章（截图中 `v0.3.54` 侧栏显示《后 AI 时代最重要的问题》及“已与云服务器同步”）的疑问。确认当前设计在 `cloudAuth` 存在时 `sync()` 仅执行 `HybridCloudSync` 即返回，不再自动写入本地授权目录（数据保留在云端服务器与浏览器 IndexedDB 缓存），以避免三向双向写冲突；左下角 `目录: _WebColle...` 为此前连接目录的残留显示。提供三种后续可选方向（云端→本地单向镜像、设置页一键导出本地归档、或仅修正云端模式下底栏显示）。核对五处版本源一致为 `0.3.54`；本轮仅只读排查与说明，无插件功能改动，不升版、不构建。

### 0.3.53 · 2026-11-30 · 修复 MV3 Service Worker `fetch` 非法调用与深色模式云端卡片样式

- 原因：用户在 v0.3.52 设置页成功登录后，云端同步报错 `Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation`，且云端状态卡片在深色设置页下呈浅灰白底导致文字对比度极低。根因是 `RemoteApiStore` 以 `this.fetchImpl(...)` 调用原生 `fetch`，使 `this` 绑定到类实例而非 `WorkerGlobalScope`；同时 `.cloud-summary` 与 `.cloud-form input` 使用了浅色背景值。
- 修复：
  - `src/cloud-store.ts`：统一使用 `(input, init) => globalThis.fetch(input, init)` 包装并经局部变量调用，消除 MV3 Service Worker `Illegal invocation`。
  - `src/settings.css`：将 `.cloud-summary` 与 `.cloud-form input` 改为深色背景（`#0b1118`）、深色边框（`#3a4c5d`）与高对比度文字（`#e1e8f0`）。
- 从 `0.3.52` 递增至 `0.3.53`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` 通过）与 Vitest 28 个文件、272 项全部通过。用户重载 `v0.3.53` 后点击「立即云端同步」及高亮同步至手机端的效果待现场核实。

### 0.3.52 · 2026-11-30 · 解除本地目录扫描对云端登录与设置页首屏的阻塞

- 原因：用户在 v0.3.51 打开设置页并点击「登录并开启云端同步」后，按钮长时间停留在「登录并同步中...」，且下方本地文件夹区域显示「尚未选择文件夹」及 `0/0/0/0`，而右侧侧栏已显示 `_WebCollection`。核查 `liserverlite` 日志确认扩展端未发出任何 `POST /api/auth/login` 请求；根因为设置页挂载时调用 `snapshot(refresh: true)` 占用 `serialFiles` 队列扫描 402 个本地文件，导致 `settings.tsx` 首屏迟迟收不到初始状态，同时共用 `serialFiles` 的 `cloud-login` 被排队阻塞。
- 修复：
  - `src/background.ts`：新增独立 `serialCloud` 队列，将 `cloud-login`、`cloud-logout`、`cloud-sync-now` 以及云端模式下的 `scheduleSync` / `retry-sync` 从 `serialFiles` 拆出，不再被慢速或卡住的本地目录 I/O 阻塞。
  - `src/settings.tsx`：挂载时先立即请求无刷新的缓存 `snapshot` 渲染目录与统计，再异步触发 `snapshot(refresh: true)`。
  - `src/cloud-store.ts`：`cloudLogin` 增加 20 秒 `AbortSignal.timeout` 超时保护，避免网络异常导致按钮无限等待。
- 从 `0.3.51` 递增至 `0.3.52`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist`。
- 验证：`npm run build`（`tsc --noEmit` 通过）与 Vitest 28 个文件、272 项全部通过。用户浏览器重载 `v0.3.52` 后的现场登录与同步效果待核实。

### 0.3.51 · 2026-11-30 · 云端双存储同步与独立手机网页版（阶段 3 & 4）

- 原因：按《LocalMark 服务器存储迁移与网页版实施方案》推进阶段 3（Chrome 扩展双存储适配，脱离 Git 同步）与阶段 4（独立手机网页版只读阅读）。
- 新增（阶段 3 扩展云端与混合同步）：
  - `src/cloud-store.ts`：抽象 `PageStore` 接口与 `RemoteApiStore`（Bearer Token 鉴权、`chrome.storage.local` 持久化 `cloudAuth`，支持登录、登出、增量拉取、Pages CRUD、Taxonomy、Media 上传/下载及 409 错误解析）。
  - `src/cloud-sync.ts`：`HybridCloudSync` 实现 IndexedDB 缓存 + `pendingOps` 离线写队列、「先传图、再存页」两阶段写入、按 `lastSyncSeq` 增量拉取（含墓碑删除与 `taxonomyRevision`）、409 冲突挂起与解决（整页选择 / 墓碑冲突重建或接受删除）、以及 `mergeTaxonomyById` 按稳定 ID 三方合并分类与标签。
  - `src/background.ts` 与 `src/protocol.ts`：接入云端主存储模式（未登录时保持原本地目录同步不变）；支持无本地目录时直接缓存图片到 IndexedDB 并上传云端，读取图片依次查找本地目录 → IndexedDB 缓存 → 云端 Media API 拉取；新增 `cloud-status` / `cloud-login` / `cloud-logout` / `cloud-sync-now` 消息，并在 `retry-sync` 定时任务中自动重放离线队列与拉取增量。
  - `src/CloudSettings.tsx`、`src/settings.tsx`、`src/settings.css`：设置页新增「云端同步（服务器主存储）」入口，支持输入服务器地址（默认 `https://localmark.humensmoc.com`）、邮箱和密码登录、查看同步游标与待推队列、一键立即同步、打开网页版与退出登录。
- 新增（阶段 4 独立手机网页版）：
  - `web/`（`index.html`、`src/api.ts`、`src/App.tsx`、`src/main.tsx`、`src/styles.css`）与 `scripts/build-web.mjs`：共享 `src/model.ts` 模型，构建产物输出至 `server/static/`，并由 `server/app/main.py` 挂载 `/assets` 静态资源同域托管在 `https://localmark.humensmoc.com`。
  - 支持 HttpOnly Cookie 登录与刷新保持登录态、移动端响应式卡片列表、分类横向筛选条与可展开标签筛选、后端 FTS5 防抖搜索、分页加载、页面详情阅读（高亮颜色条、批注、视频标注时间戳、`<img src="/api/media/...">` 点击放大灯箱）。
- 从 `0.3.50` 递增至 `0.3.51`，同步 `package.json`、`package-lock.json`（顶层与根包）、`public/manifest.json` 并重建 `dist` 与 `server/static`。
- 验证：`npm run build`（`tsc --noEmit` 通过）、`npm run build:web` 通过；Vitest 28 个文件、272 项全部通过（含新增 `tests/cloud-sync.test.ts` 6 项，覆盖先传图后存页、离线队列重试、409 冲突与解决、墓碑删除与脏数据冲突、分类按稳定 ID 合并）；已部署新版网页端至 `liserverlite` 并重启 `localmark-api.service`（`active`），公网 `https://localmark.humensmoc.com/` 与 `/assets/index-zgsXxDf2.js` 返回 `200`。
- 未验证：真实 Chrome 加载 v0.3.51 后双端登录同步、断网补推、以及手机浏览器登录实测待用户现场核验；阶段 5（只读分享链接与快照）尚未开始。

#### 会话补充

- 2026-11-30 · `web-login-only-explanation`：向用户说明手机网页版仅提供登录入口、无公开注册是按实施方案的设计（`ALLOW_PUBLIC_REGISTER=false`，防陌生人传图占满服务器磁盘）；提示用户直接使用阶段 2 已建好并导入 402 页数据的账号 `814103100@qq.com` 登录，初始密码保存在 `liserverlite` 的 `/opt/apps/localmark-data/owner-initial-credentials.txt`，也可通过 CLI `reset-password` 修改。本轮无新增项目改动，无插件功能改动。
- 2026-11-30 · `desktop-to-mobile-sync-usage-confirmation`：用户确认手机网页版已成功登录并可见文章；说明只需在电脑 Chrome 重载扩展至 `v0.3.51` 并在设置页「云端同步」登录同一账号，即可实现电脑端划词高亮/收藏/标图后自动同步到服务器并在手机网页端查看。本轮无新增项目改动，无插件功能改动。

### 0.3.50 · 2026-11-27 · 收藏夹批量下载字幕与报告页

- 原因：需要在 B站收藏夹页一键下载整个收藏夹所有视频的字幕，并产出报告说明哪些视频失效、哪些成功下载了字幕文件。
- 新增（收藏夹页 UI，`src/fav-bulk.ts`，由 `content.tsx` 挂载 `mountFavBulk`）：在 `space.bilibili.com/<uid>/favlist?fid=...` 注入「批量下载字幕」浮动按钮与进度面板。点击后枚举收藏夹所有分页视频（`.items__item` → `a[href*="/video/BV"]`，并识别无 BV 链接或含“已失效”的卡片为失效），翻页通过点击 `.vui_pagenation--btn-side` 的“下一页”并等待首个卡片变化。
- 新增（后台编排，`src/fav-bulk-run.ts`）：复用一个静音后台标签页顺序打开每个视频，沿用既有「只采集真实播放器响应、绝不独立调用签名字幕 API」机制，用 `readVideoTranscript` 取当前视频字幕。为此给 `readVideoTranscript` 增加第四参 `prefer: "" | "human"`：`human` 时优先选择 `lan` 非 `ai-` 的人工字幕，无则回退 AI 字幕；默认空值不改变既有单视频行为。字幕 Markdown 经 `DirectoryFiles.writeFile` 写入已授权本地文件夹 `字幕/<收藏夹名>/<标题>-<人工字幕|AI字幕>.md`，并写一份 `_字幕下载报告.md`。
- 结果分类为 已下载 / 有视频但无字幕 / 已失效 / 失败超时；失败时再 `detectInvalidVideo` 探测页面是否为失效稿件以区分失效与超时。进度与结果经 `chrome.tabs.sendMessage` 回传收藏夹标签页，完成后内容脚本打开 HTML 报告页，页脚标明字幕保存目录。背景：`background.ts` 新增 `fav-bulk-start` 消息处理，校验发送方后即时应答并异步跑任务。
- 从 0.3.49 递增至 0.3.50，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist。验证：`npm run build`（`tsc --noEmit` 通过）与 Vitest 27 文件、266 项通过，既有测试未因本次改动失败。
- 未验证（待用户现场测试后迭代）：本功能未在真实浏览器与真实收藏夹上跑过。关键风险——后台静音标签页能否稳定触发播放器对 `/x/player/wbi/v2` 及字幕文件的加载（不触发则会误判为超时/无字幕）、翻页等待与失效探测的稳健性、写入授权目录的实际结果与报告页弹窗是否被拦截，均需加载 v0.3.50 后在收藏夹页实测核实。本轮未新增针对本功能的自动化测试；用户网页实际版本未核实。

#### 会话补充

- 2026-11-30 · `cloud-storage-stage1-backend`：将外部文档《LocalMark 服务器存储迁移与网页版实施方案.md》纳入仓库 `doc/LocalMark 服务器存储迁移与网页版实施方案.md`，并按方案完成阶段 1（后端核心 API 与数据层）重构。移除旧标准库原型 `server/app.py`，在 `server/app/` 下建立 FastAPI 分层结构（`routes` / `services` / `repositories` / `cli` / `asgi`），使用 SQLite WAL + FTS5 建表（`users`、`sessions`、`user_sync_state`、`pages`、`pages_fts`、`taxonomies`、`media_files`、`shares`，并兼容旧原型库字段升级）；默认关闭公开注册（`ALLOW_PUBLIC_REGISTER=false` 返回 403），提供 `python -m app.cli create-user / reset-password / list-users`；实现 Bearer 优先 + `lm_session` HttpOnly Cookie 双鉴权、会话列表/吊销与登录速率限制（5 次/分钟）；实现 Pages CRUD、`If-Match` 强校验与 `rowcount == 1` 并发防覆盖、软删除 Tombstone 防复活、`/api/sync/changes` 增量游标（附带 `taxonomyRevision`）、`/api/taxonomy` 乐观锁同步、`/api/media/{pageId}/{imageId}` 幂等上传与鉴权下载（含魔数校验、大小限制、ETag/304）；同步更新 `server/Dockerfile`、`server/docker-compose.yml`、`server/README.md` 与 `.gitignore`。验证：`server/.venv/Scripts/pytest.exe -v` 4 个测试文件共 11 项全部通过（覆盖关闭公开注册、CLI 建号改密、双鉴权与会话隔离、登录限流、6 线程并发 409、软删除不复活、中英文 FTS5 检索与分页增量同步、Taxonomy 409、媒体读写鉴权与跨用户隔离）。本轮无插件功能改动，未递增插件版本（五处版本源仍一致为 0.3.50），未重建 `dist`；阶段 2（服务器部署、异地备份、存量迁移）及后续阶段待推进。
- 2026-11-30 · `cloud-storage-stage2-deploy-and-migration`：推进阶段 2 服务器部署、备份与存量数据迁移。仓库内将 `server/pyproject.toml` 兼容下调至 Python >=3.10，新增 `server/scripts/backup.py`（SQLite 在线 `backup()` + `PRAGMA integrity_check` + 恢复校验 + 14 天轮转 + 可选 `LOCALMARK_BACKUP_RSYNC_DEST` 推送）、`server/scripts/migrate_local.py`（先传图再存页、幂等迁移、缺失原图 URL 兜底）及 `server/deploy/localmark-{api.service,backup.service,backup.timer}`。在 `liserverlite` 完成部署：代码与 venv 位于 `/opt/apps/localmark`，数据位于 `/opt/apps/localmark-data`，`localmark-api.service`（监听 `127.0.0.1:8000`）与 `localmark-backup.timer`（每日 03:30）已启用运行；通过 CLI 创建正式账号 `814103100@qq.com`（初始强密码保存在服务器 `/opt/apps/localmark-data/owner-initial-credentials.txt`，权限 0600）。从本地 `D:\Software\ObsidianSyncVault\快捷指令\_WebCollection` 迁移完成：402 页 JSON 全部导入无报错、`分类标签.json` 上传至 revision=1（31 分类、112 标签）、35 张引用图片中已上传 28 张（Windows 本地 27 张 + 原图 URL 兜底找回 1 张），剩余 7 张待另一台电脑（Mac）补传。验证：线上 `127.0.0.1:8000` 冒烟测试通过（公开注册 403、登录 200、402 页读取、FTS5 搜索“游戏设计”命中 55 页、分类标签与增量同步、PNG 图片下载与 ETag）；`localmark-backup.service` 首份在线备份（3.3 MB）及 `--verify-restore` 恢复演练通过。未完成待外部配置项：Cloudflare Zero Trust 面板添加 `localmark.humensmoc.com -> http://127.0.0.1:8000` 公网路由（当前 DNS 未解析）、`/opt/apps/localmark-data/backup.env` 配置 NAS rsync 目标及 SSH 免密、以及 Mac 端补传剩余 7 张图片。本轮无 Chrome 插件代码改动，未递增插件版本（仍为 0.3.50），未重建 `dist`。
- 2026-11-30 · `cloudflared-add-route-guidance`：确认 Cloudflare `umami-tunnel` 面板中应点击下方 Routes 区域的 `+ Add route`（Published application）添加 `localmark.humensmoc.com -> HTTP 127.0.0.1:8000`，而非 `+ Add a replica`。本轮无新增项目改动，无插件功能改动。
- 2026-11-30 · `cloud-storage-stage2-public-https-verified`：用户完成 Cloudflare Tunnel 公网路由配置（`localmark.humensmoc.com` CNAME 至 `umami-tunnel`，指向 `http://127.0.0.1:8000`）。公网 HTTPS 实测通过：Windows 本机 `GET https://localmark.humensmoc.com/api/health` 返回 `{"ok":true,"service":"localmark-api"}`；公网 HTTPS 下公开注册返回 `403`、Web 登录正常下发 `lm_session` HttpOnly Secure Cookie 并凭 Cookie 读取 `/api/me`（`814103100@qq.com`）、`/api/pages`（`total=402`）、`/api/taxonomy`（`revision=1`）及 `/api/media/02622c246a624943/13778684-f074-45e6-a4d3-a6f884091c0b.png`（162,975 字节 PNG），并正常登出。阶段 2 核心线上服务与存量迁移已就绪，剩余两项可选收尾为 NAS rsync 目标配置与 Mac 端补传 7 张图片。本轮无新增代码改动，无插件功能改动。
- 2026-11-30 · `nas-rsync-backup-explanation`：向用户解释 NAS 异地 `rsync` 备份的含义、与当前服务器本机备份的区别，以及“服务器推”与“NAS 主动拉（无需暴露 NAS 公网）”两种配置方式。本轮无新增项目改动，无插件功能改动。

### 0.3.49 · 2026-10-19 · 字幕搜索计数与逐项跳转

- 原因：视频字幕搜索只过滤出包含关键词的字幕，无法知道词语出现总次数，也无法按顺序查看上一个或下一个命中位置。
- 修复：在完整字幕原位置突出显示每处匹配，页脚显示当前项/总数；同一条字幕内的多处匹配分别计数。上一个、下一个按钮以及 Shift+Enter、Enter 在命中间循环跳转并滚动到对应位置；无结果显示 0/0 并禁用跳转。搜索期间停止自动跟随，搜索跳转不改变视频播放时间；窄屏页脚可换行。
- 从 0.3.48 递增至 0.3.49，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist。验证：Vitest 27 个文件、266 项通过；独立隔离 Chromium 字幕搜索专项通过，覆盖同一字幕多处匹配、前后/循环跳转、无结果、完整字幕保留、播放时间不变及 320px 无横向溢出，并目视检查宽屏/窄屏截图；`npm run build` 与 `git diff --check` 通过。
- 旧 `video-transcript-browser.mjs` 与 `video-annotations-browser.mjs` 在搜索断言之外仍引用此前已移除的“字幕语言”控件，分别于对应旧断言处超时，整套脚本未通过；本轮新增的独立搜索专项通过。用户截图中网页脚本显示 v0.3.48，用户实际页面是否已重载 v0.3.49 尚未核实。

#### 会话补充

- 2026-10-28 · `version-mechanism-and-skill-question`：只读核对版本链路：`scripts/build.mjs` 检查 package、lock 顶层/根包与 public manifest 一致，并将版本常量写入侧栏和网页脚本；侧栏比较两者版本，视频字幕另与后台 manifest 版本比较。当前本地版本源、dist manifest 及构建脚本均为 0.3.49；未核实用户当前网页版本。讨论可将版本同步、构建、验证与交付核对流程封装为 skill，尚未创建。无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-10-29 · `version-skill-scope-question`：明确拟议的 LocalMark 项目专用 Skill 适用于插件功能或修复交付、明确升版及版本一致性核对；其职责为执行现有升版、构建、验证和交付核对流程，不替代 AGENTS.md 每轮演进记录和会话日志规则，也不适用于纯讨论时自动升版。Skill 尚未创建；本轮无插件功能改动，不升版、不构建、不运行产品测试。当前核对五处版本一致为 0.3.49，用户网页实际版本未核实。
- 2026-11-27 · `fav-bulk-subtitle-feature-scoping`：为「收藏夹页面批量下载字幕 + 报告页」需求做只读探查与方案设计。关键结论：现有字幕读取严格只采集真实视频页自身发出的 `/x/player/wbi/v2` 响应与字幕文件（`video-native.ts` 观察、`video-transcript.ts` 读取，并显式禁止独立调用未签名 `/x/player/v2`），因此批量方案必须逐个打开视频页、等播放器响应到位后再下载，与用户设想的「逐个开网页等字幕加载」一致；由扩展自身开标签页，不经 opencli/CDP，不会出现「正在调试此浏览器」提示条。现无收藏夹页面处理代码，属净新增。已向用户提出产出形式、字幕轨选择等决策，待确认后再实现。本轮只读，无插件功能改动，不升版、不构建、不运行产品测试；当前五处版本一致为 0.3.49，用户网页实际版本未核实。

### 0.3.48 · 2026-10-15 · 网页划词批注按页保存

- 原因：旧版每次普通保存都重读整份资料、序列化整库做迁移比较，并遍历逐页检查分类标签；随后把整个 Library 作为一个 IndexedDB 值写回并通过消息返回。兼容迁移本来用于旧数据升级，却没有一次性完成标记。模拟 2000 篇时，这些操作使保存反馈明显变慢。
- 修复：旧版单条整库存储在首次访问时通过同一 IndexedDB 事务转换为资料元数据、逐网页记录及 URL 索引；一次性迁移后记录版本，日常读取跳过全库分类迁移扫描。普通网页文字批注与内容脚本快照只读目标网页，保存时把该网页和保存状态在同一事务中提交，成功后只返回该网页；旧文字锚点允许省略 kind。复杂全库管理与文件同步继续经原有完整资料路径。
- 自动同步由 75 毫秒改为 750 毫秒合并，变更通知延后 200 毫秒；未连接文件夹时不安排无效的网页同步与重试扫描。已连接文件夹时先确认浏览器事务提交，再异步写文件；页面首次显示缓存记录后再安排文件刷新。浮窗动画未修改。
- 从 0.3.47 递增至 0.3.48，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist。测试：Vitest 26 个文件、265 项通过；隔离 Chrome 标注浮窗专项通过，验证逐页缓存记录及已连接 OPFS 文件夹的后续写入；旧整库迁移专项通过，确认旧 ID、分类和标签保留；`npm run build`、`git diff --check` 通过。
- 同一隔离基准每场景 4 次，空库、500 篇约 1.1 MB、2000 篇约 4.5 MB 的新高亮出现中位数分别约 30、29、29 毫秒（0.3.47 为 30、54、461 毫秒），浮窗移除分别约 196、196、197 毫秒（旧版为 205、232、637 毫秒）。真实用户页面与真实授权目录尚未现场复测。完整 `tests/browser.mjs` 在侧栏快捷键显示步骤超时，未进入保存断言；相关保存流程由上述专项验证。

### 0.3.47 · 2026-10-15 · 高亮内链接保持网页原生点击

- 原因：内容脚本在文档捕获阶段把命中精确高亮的点击统一 `preventDefault()`，使高亮文字中的链接无法跳转，并打开标注编辑浮窗。
- 修复：点击路径包含有 `href` 的链接时不进入高亮点击处理；链接沿用网页原生跳转，邻近的非链接高亮文字仍可点击编辑，侧栏编辑入口不变。
- 从 0.3.46 递增至 0.3.47，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist。
- 验证：Vitest 26 个文件、265 项通过；`npm run build`、`git diff --check` 和隔离 Chrome 标注浮窗浏览器专项通过。专项新增混合高亮段落的链接点击测试，确认链接跳转、不打开编辑浮窗、旁边高亮文字仍可编辑。截图所示 Reddit 页面及用户当前网页脚本版本尚未现场核实；需重新加载扩展并刷新网页，确认侧栏底部显示 v0.3.47 后再复核。

#### 会话补充

- 2026-10-15 · `annotation-save-delay-diagnosis`：用户反馈网页划词浮窗点击保存后会等待一会才显示成功。只读追踪确认：浮窗保持 busy，直到后台从 IndexedDB 读取并处理整份 Library、写回整份 Library、将整份结果通过扩展消息返回；之后才关闭浮窗。新标注首次绘制还会索引当前网页正文并解析锚点。文件同步另由 75 毫秒合并定时器排队，不是普通网页文字批注保存的直接等待条件。资料库规模、页面正文长度与已有排队操作均可能影响耗时；本轮未采集用户页面性能时间线，不能确定单一瓶颈。无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-10-15 · `annotation-save-performance-measurement`：在隔离无头 Chrome、临时资料库、当前本地 0.3.47 构建上测量网页划词保存，每场景 4 次。空库短页面新高亮出现/浮窗移除中位数约 30/205 毫秒；模拟 500 篇约 1.1 MB 时约 54/232 毫秒；模拟 2000 篇约 4.5 MB 时约 461/637 毫秒。空库 2000 段页面约 31/203 毫秒，说明此次模拟的主要增长来自资料库规模而非当前页面长度。仅在隔离测试中把后台自动同步定时器从 75 毫秒延后至 5 秒，同规模下约 194/370 毫秒，表明自动同步会争用保存反馈资源，但延迟文件落盘本身不是直接修复。浮窗退出动画固定 180 毫秒；整库 IndexedDB 记录、重复全库/逐页序列化、整库消息返回是优先优化位置。测试详情与限制见 `test-results/annotation-save-performance-summary.md`（忽略目录）；未采集用户真实网页或文件夹耗时，未修改插件功能，不升版、不构建。

### 0.3.46 · 2026-10-12 · 文章管理可选浏览器标签页打开

- 设置页新增“文章管理打开方式”：独立窗口（默认）或浏览器标签页，选项保存在扩展本地存储；下次通过现有入口打开文章管理时按选项生效。标签页模式会复用已打开的文章管理标签页并聚焦；独立窗口沿用原有窗口复用行为。为识别页面 URL，manifest 增加 `tabs` 权限。
- 从工作区已有 0.3.45 递增至 0.3.46，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留并行任务的标题编辑改动。
- 验证：Vitest 26 个文件、265 项通过（含并行任务新增的标题测试）；`npm run build`、文章管理浏览器专项与 `git diff --check` 通过。专项覆盖默认独立窗口、切换标签页、重复打开复用、设置刷新后保留选择及切回原窗口。用户当前浏览器中的扩展仍需重载并刷新网页核对 v0.3.46；Chrome 可能提示新增标签页权限。本轮未核实用户当前页面版本。

### 0.3.45 · 2026-10-12 · 标题输入失焦时自动保存

- 标题编辑框在点击编辑区域外并失去焦点时自动提交当前输入；点击区域内的取消按钮仍只取消，保存期间用同步锁防止重复提交。空标题和并发更新继续保持原有校验与冲突保护。提示文字改为“点击别处自动保存，或按 Ctrl+Enter”。共用组件同时作用于网页侧栏与文章管理页面。
- 从 0.3.44 递增至 0.3.45，同步 package、lock 顶层/根包、public manifest 并重建 dist。随后并行任务将工作区推进至 0.3.46；核对该版本的 public/dist manifest、package/lock 与侧栏内嵌版本一致，构建产物包含本轮标题修改。本段仅记录 0.3.45 的本轮成果，并行任务的 0.3.46 成果由其对应记录补充。
- 验证：Vitest 26 个测试文件、265 项测试通过；新增组件测试覆盖失焦保存、取消不保存和过期草稿不覆盖新标题；`npm run build`、`git diff --check` 通过。浏览器专项在打开本地页面或等待侧栏时超时，未执行到标题交互断言；用户页面仍需重新加载扩展、刷新网页并核对底部 v0.3.46 后实测。该截图中的实际页面版本未经核实，不能据本地测试断言现场问题已经消失。

### 0.3.44 · 2026-10-09 · 适配 YouTube 新版“转写文稿”面板

- 问题：用户在 v0.3.43 的 YouTube 页面已打开新版“转写文稿”（带章节分组），侧栏仍显示“字幕暂不可用”。在内置浏览器对同一视频（KNs9shgQ2rI）实测确认三处原因：①网站改用 `/youtubei/v1/get_panel` 加载 `PAmodern_transcript_view` 面板，不再请求 `get_transcript`，原生响应未被捕获；②新响应的 `transcriptSegmentViewModel` 只有 `timestamp`（如 `0:12`）和 `simpleText`，没有 `startMs/endMs/snippet`；③DOM 中 `transcript-segment-view-model` 的正文改为 `span.ytAttributedStringHost`，不再是 `.ytwTranscriptSegmentViewModelText`，文字读成空串后被全部过滤。
- 修复：`video-native` 同时捕获 `get_panel`，但只保留含 `transcriptSegmentViewModel` 的响应，避免其他面板覆盖文稿记录；读取器解析 `timestamp`/`simpleText`，DOM 增加 `.ytAttributedStringHost` 正文选择器；缺少结束时间时用下一条 cue 的开始时间补齐（末条仍为 +3 秒）；存在多个隐藏的 transcript 面板时优先读取展开中的面板，插件自动打开后的关闭也作用于同一面板；提示文字补充新版名称“转写文稿”。
- 从 0.3.43 递增至 0.3.44，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留工作区其他未提交改动（`doc/后端与存储接口草案.md` 等），未提交 Git。
- 验证：新增 get_panel 时间戳响应与新版展开面板 DOM 两项单元测试；Vitest 25 个测试文件、263 项测试通过，`npm run build`、`git diff --check` 通过。真实页面结构来自内置浏览器实测（未加载扩展）；扩展在用户页面上的实际读取效果仍需重新加载扩展、刷新网页后确认侧栏显示 v0.3.44 再核对。新版面板的时间精度只有秒级。

### 0.3.43 · 2026-10-03 · 修复拼音首字母脱离组合输入

- 新建文字高亮浮窗挂载后立即聚焦批注 textarea，移除等到首个可打印 `keydown` 才切换焦点的逻辑，使输入法能从第一个拼音按键开始就在同一输入元素中建立 composition，避免首字母被单独拆出。
- 为兼顾原来的选区反馈与复制，新建标注会缓存所选 Range，并用独立的 CSS Custom Highlight 绘制临时选区，不再把浏览器活动 Selection 强行恢复到已聚焦的 textarea 之外；批注为空且输入框内没有主动选区时，`Command/Ctrl+C` 仍复制原文。第一次实际编辑后临时高亮与原文复制代理立即停止，恢复 textarea 的正常选择和复制语义。
- 浏览器专项允许通过 `LOCALMARK_TEST_BROWSER=chrome` 使用本机 Chrome；同步调整布局断言的 1px 亚像素容差。初次尝试恢复原生活动 Selection 会导致字符无法进入 textarea，已在最终方案中撤销并改用 CSS Highlight。
- 从 0.3.42 递增至 0.3.43，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；保留工作区其他未提交改动，未提交 Git。
- 验证：Vitest 25 个测试文件、261 项测试通过，`npm run build`、`git diff --check` 通过；使用本机 Chrome 运行完整标注浮窗浏览器专项通过，确认浮窗出现后首键前 textarea 已聚焦、临时选区可见、空批注可复制原文、首次输入进入批注框并取消临时选区，以及原有多行输入、组合态 Enter、拖动、调色、窄屏和删除流程无回归。自动化未调用 macOS 系统拼音候选窗，用户当前网页仍需重新加载扩展并刷新后现场核对实际拼音输入。
- 会话日志：按强制技能检查，配置的 `D:/Software/ObsidianSyncVault/快捷指令/对话日志` 在当前 macOS 环境不是有效绝对路径，本轮未写入集中日志，未改用其他目录。

#### 会话补充

- 2026-10-18 · `local-worktree-change-inspection`：只读核对当前未提交改动：插件源码与 `package.json`、`package-lock.json`、`public/manifest.json`、`dist/manifest.json` 均仍为 0.3.43；`server/` 是此前新增的 LocalMark 云端同步最小后端原型及本地 SQLite 测试数据库，`Progression.md` 则包含此前会话记录更新。本轮仅解释现有改动并补记演进记录，无插件功能改动，不升版、不构建、不运行产品测试；集中会话日志已按技能规则写入。

- 2026-10-07 · `remote-storage-stack-role-mapping`：解释最小原型与正式技术栈的对应关系：标准库 HTTP Server 是低层 HTTP 服务实现，FastAPI 是更高层 Web API 框架且通常配合 Uvicorn；SQLite 与 PostgreSQL 都是关系数据库但部署和并发能力不同；scrypt 是密码哈希算法，不因换 FastAPI 自动替换；Bearer Token 是认证传输方式；SQLAlchemy 是数据库访问/ORM 层，Alembic 是数据库结构迁移工具。本轮仅概念说明，无插件功能改动，不升版、不构建、不运行产品测试。

- 2026-10-07 · `remote-storage-prototype-implementation`：新增 `server/` 最小后端原型，使用 Python 标准库 HTTP 服务、SQLite、scrypt 密码哈希和 Bearer 会话，实现注册、登录、网页 JSON 创建/读取/更新、`If-Match` revision 乐观并发控制及 409 冲突响应；提供浏览器测试页、Docker Compose、Caddy/Tunnel 部署说明。实际启动临时端口完成注册、登录、创建、读取、revision=1 更新为 2 以及旧 revision 冲突测试，接口返回符合预期；未运行 Unity、未升级插件版本，生产使用前仍需 HTTPS、限流、邮箱验证、备份和 FastAPI/PostgreSQL 化。

- 2026-10-07 · `remote-storage-boundaries-and-conflicts`：解释 Cloudflare Tunnel 不是后端必需组件，而是服务器暴露 HTTPS 服务的一种方式；说明 LocalMark 可在同一仓库中维护扩展、FastAPI 后端和部署配置，但开发时分别启动，生产时分别作为扩展构建产物与后端容器运行。数据同步建议采用 `revision`/`If-Match` 乐观并发控制，冲突返回 409 并提供服务器版、本地版和按标注 ID 合并选项，避免最后写入覆盖他人修改。本轮仅架构说明，无插件功能改动，不升版、不构建、不运行产品测试。

- 2026-10-07 · `remote-storage-stack-overview`：进一步将云端化方案拆成浏览器扩展、HTTPS API、认证、业务服务、PostgreSQL、媒体文件存储、反向代理/Cloudflare Tunnel 和备份监控层；推荐第一版采用 TypeScript 扩展 + Python FastAPI + PostgreSQL + Docker Compose + Caddy/Cloudflare Tunnel，保留本地 JSON/Markdown 导入导出作为迁移与备份能力。本轮仅架构说明，无插件功能改动，不升版、不构建、不运行产品测试。

- 2026-10-07 · `remote-storage-registration-architecture`：结合对话日记与当前代码，确认现有服务器是香港阿里云 ECS（记录为 Ubuntu 22.04、2 核 4 GB、约 40 GB ESSD），已部署 Umami 与 PostgreSQL，`stats.humensmoc.com` 经 Cloudflare Tunnel 接入；尚无证据表明 LocalMark 业务 API 已部署。LocalMark 当前仍以浏览器 IndexedDB 暂存，并通过 File System Access API 同步用户授权目录中的 JSON、Markdown 与图片。讨论了“FastAPI + PostgreSQL + Caddy/HTTPS + `api.humensmoc.com`”的账号与云端资料架构，建议先做本地文件与云端的双写/迁移过渡，不直接替换现有文件同步。本轮仅方案讨论与只读核对，无插件功能改动，不升版、不构建、不运行产品测试。

- 2026-10-03 · `bookmark-read-later-product-boundary`：针对“只收藏”与“以后有空看”的轻量需求讨论与现有标注资料库的边界。建议保持单一网页记录，把“收藏”作为长期保留意图、“稍后看”作为可完成的阅读队列，高亮、批注、评论、分类与评分继续属于深度整理层；三者用独立入口和视图呈现，底层不重复建档。稍后看完成后可选保留为收藏或移出，产生标注时自然进入资料库。本轮仅产品方案与只读核对，无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-10-08 · `server-backend-storage-adapter-review`：用户希望后端上服务器、账号登录，并通过清晰接口切换本地存储、服务器存储及不同服务器。只读核对实验项目：`D:/AI/meowa-outline`（2026-09-27 四个提交）在 Outline 内新增 `webAnnotations.list/read/write/connect`，服务端直接把管理员配置目录中的 LocalMark JSON 文件当存储，单一全局库、整文件 SHA-256 修订号乐观并发、目录锁、每次 list 全量读文件；配套插件仅存在于 `D:/AI/localmark-extension/dist`（0.2.54 构建产物），其 `RemoteFiles` 复用 `Files` 接口但服务器地址硬编码为 `wiki.meowa.ai`，本仓库 Git 历史中没有对应源码，主线由 0.2.53 直接进入 0.3.0。结合当前主线：`SyncEngine` 已依赖 `Files` 接口，但 IndexedDB 整库单值存储、多处模块直接访问目录句柄、硬删除无墓碑、无逐记录版本号与变更游标，不适合直接接入多设备服务端同步。建议方案：以逐记录 Repository/SyncAdapter 接口（pull 变更游标、push 幂等操作、墓碑、版本号）取代文件路径接口，本地 IndexedDB 作为离线缓存与待上传队列，后端独立服务（账号、令牌、workspace 权限、数据库与对象存储），服务器地址与存储模式可在设置中配置；Outline 集成降为可选消费方。仅讨论与只读排查，尚未实施；五处版本未改动（当前 0.3.43），无插件功能改动，不升版、不构建、不运行测试。
- 2026-10-09 · `backend-storage-interface-draft`：按上一轮建议新增 [doc/后端与存储接口草案.md](doc/后端与存储接口草案.md)。内容包括：分层（LibraryRepository / LocalCache / SyncCoordinator / SyncAdapter）；把 Page 拆成 page/mark/videoMark/taxon/workspaceSettings 记录，带 version 与墓碑，媒体按内容哈希引用；StorageProfile 多服务器配置与按配置隔离的缓存库；幂等 LocalOp 与 outbox，以及现有 Request 消息到 op 的映射；字段级三方合并规则；AuthSession（OAuth PKCE、刷新令牌轮换）；HTTP API v1（meta、auth、workspaces、changes 游标、ops 批量推送、URL lookup、media）；服务端表结构参考、迁移路径、五阶段实施顺序与待确认问题。状态为草案，尚未实施；仅文档改动，五处版本保持 0.3.43，无插件功能改动，不升版、不构建、不运行测试。

### 0.3.42 · 2026-10-01 · 一次下载 YouTube 两种字幕来源

- 修正 0.3.41 下载仅包含原生“内容转文字”的遗漏。YouTube 点击一次“下载字幕”会保留当前已加载的原生文稿，再单独读取当前播放器的 timed-text 字幕，生成一个 Markdown 文件，分别列出“内容转文字”和“播放器字幕”两节及各自 cue 时间戳；两种断句不混合。Bilibili/GDC Vault 仍下载当前自动选中的单一字幕来源，手动语言切换下拉框保持移除。
- 恢复 YouTube `/api/timedtext` 响应的只读捕获；播放器下载优先使用与当前视频及语言匹配的已捕获响应，缺失时请求经验证的 YouTube 字幕地址，支持 JSON3/XML。下载前校验视频身份与字幕地址；播放器字幕不可用时显示错误，不生成冒充双来源的部分文件。
- 从 0.3.41 递增至 0.3.42，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：Vitest 25 个测试文件、261 项测试通过；`npm run build`、`git diff --check` 通过。使用本机已安装 Chrome 运行隔离浏览器专项，确认一次下载的 Markdown 同时含两节不同文字，且 Bilibili/GDC Vault 旧流程通过、页面无脚本错误。真实 YouTube 页面仍需重载扩展后现场验证播放器字幕是否由网站提供可读取响应。
- Playwright 环境：npm 软件包已在项目中；其专用 Chromium 缓存缺失，但本机 Chrome 可用于测试，不要求用户为使用下载功能安装 Playwright。集中日志技能配置的 Windows `D:/Software/ObsidianSyncVault/快捷指令/对话日志` 在当前 macOS 环境不是有效绝对路径，本轮按技能未写入集中日志。

#### 会话补充

- 2026-10-03 · `annotation-ime-first-letter-diagnosis`：用户反馈选中文字出现高亮批注浮窗后直接使用拼音输入，首字母会脱离后续拼音组合。只读核对确认：新建文字标注为了保留网页选区供复制，浮窗出现时不聚焦 textarea，而是在捕获到第一个可打印 `keydown`（含 `Process`）后才调用 `focus()`；IME 正在用该首键建立 composition 时焦点被切换，首键与后续组合输入因此可能被浏览器拆开。现有浏览器测试只覆盖普通英文首键触发聚焦，以及输入框已聚焦后的组合态 Enter，不覆盖未聚焦状态下的真实拼音首键。本轮仅诊断，尚未实施修复；无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-10-03 · `annotation-ime-focus-solution-discussion`：补充说明修复方式：浮窗提交挂载后立即通过现有 `Floating` 的 `focusRef`/`useLayoutEffect` 聚焦 textarea，并移除依赖首个可打印 `keydown` 才聚焦的路径，使 IME 的第一次拼音按键从一开始就在同一编辑元素中建立 composition。为兼顾原有选区复制，需要缓存已选文字，并在批注尚未输入时处理复制事件；若还要保持可见选区，则用独立绘制而不是依赖浏览器活动 Selection。本轮仅讨论方案，尚未实施；无插件功能改动，不升版、不构建、不运行产品测试。

### 0.3.41 · 2026-10-01 · 字幕 Markdown 下载取代手动语言切换

- 在视频面板底部原语言选择位置改为“下载字幕”按钮。字幕成功加载后，可将当前视频的完整字幕 cue（不受搜索筛选影响）、时间戳、视频链接和来源下载为 UTF-8 Markdown；字幕不可用时禁用按钮，不生成空文件。文件名包含视频标题和视频标识，并清理不合法字符。
- 移除手动语言/字幕来源下拉框及客户端选轨、重试保留选轨和旧标注触发选轨的流程；同时移除 YouTube 播放器 timed-text 捕获与独立读取、原生文稿语言切换操作，并去除 Bilibili/GDC 请求中的手动选轨参数。YouTube 回到网站原生“内容转文字”，Bilibili/GDC 自动跟随播放器当前语言或默认轨道。旧标注仍保留 trackId 数据；来源不匹配时提示无法按文字定位，不自动改换字幕来源。
- 从 0.3.40 递增至 0.3.41，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：Vitest 25 个测试文件、256 项测试通过；`npm run build` 与 `git diff --check` 通过。浏览器专项未运行成功：本机缺少测试所需 Playwright Chromium，可执行程序不存在；真实网页下载及布局仍需重载扩展后验证。
- 会话日志：按强制技能检查，配置的 `D:/Software/ObsidianSyncVault/快捷指令/对话日志` 在当前 macOS 环境既不是绝对路径也不存在，按技能停止本轮集中日志写入；未自动改用其他路径。

### 0.3.40 · 2026-10-01 · 字幕读取失败时保留语言与来源选择

- 修复首次读取 YouTube 字幕失败后底部语言选择框消失的问题。读取器在文稿暂不可用或播放器字幕读取失败时仍返回当前可识别的内容转文字和播放器字幕轨道；侧栏显示读取错误及空字幕状态，同时保留选择框，使用户可切换来源再尝试加载。视频不匹配等无法确认轨道的错误仍不伪造选项。
- 从 0.3.39 递增至 0.3.40，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：Vitest 24 个测试文件、255 项测试通过；`npm run build`、`git diff --check` 通过。新增初次读取失败仍可切换来源的组件测试与原生文稿未就绪时返回轨道清单的读取器测试。真实 YouTube 页面需重载扩展、刷新网页后核对选择框与实际字幕读取情况；本地测试不能证明用户页面已更新。
- 会话日志：按项目规定读取日志技能；技能配置的 Windows `D:/Software/ObsidianSyncVault/快捷指令/对话日志` 在当前 macOS 环境不是有效绝对路径，本轮未写入集中日志，待用户确认/更新配置。

### 0.3.39 · 2026-10-01 · 保留用户选择的字幕来源

- 修复播放器字幕切换后被原生 timed-text 捕获通知覆盖的问题：后台刷新、播放器字幕响应到达及重试现在都保留当前选中的 trackId，不会把播放器来源无意重置为默认“内容转文字”。重试也保留当前来源；两种来源继续按 30 秒原则合并。
- 从 0.3.38 递增至 0.3.39，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整测试和构建完成后记录结果；真实 YouTube 页面需重载扩展后现场确认选择播放器来源后内容不再回退。

### 0.3.38 · 2026-10-01 · 恢复两种字幕来源的 30 秒段落合并

- 撤回 0.3.37 将播放器 cue 逐条显示的行为。内容转文字和播放器字幕现在都按原有 30 秒时间桶合并；区别只在于每个来源提供的 cue 文本和 cue 边界，段内拼接使用所选来源的数据。
- 从 0.3.37 递增至 0.3.38，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、253 项测试通过，`npm run build` 与 `git diff --check` 通过；真实 YouTube 页面仍需重载扩展后现场核对播放器来源的段内断句。

### 0.3.37 · 2026-10-01 · 播放器字幕保留原始 cue 边界

- 播放器字幕来源现在保留 YouTube timed-text 的原始 cue 边界，不再继续按 LocalMark 默认 30 秒合并；切回“内容转文字”后恢复原有时间段落合并规则。这样切换来源后可以直接看到播放器 cue 的断句变化。
- 从 0.3.36 递增至 0.3.37，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、254 项测试通过，`npm run build` 与 `git diff --check` 通过；真实 YouTube 页面仍需重载扩展后现场核对。

### 0.3.36 · 2026-10-01 · 捕获并复用 YouTube 播放器 timed-text 请求

- YouTube 播放器字幕不再只依赖直接请求 `captionTracks[].baseUrl`：`video-native` 在 document_start 的 MAIN world 同时观察 `/api/timedtext` 的 fetch/XHR 响应，保留当前视频的 JSON3 或 XML 字幕内容；选择播放器字幕时优先复用已捕获响应，未捕获时再尝试 baseUrl。这样可覆盖需要 player proof token、直接 baseUrl 返回空内容的公开视频。
- 从 0.3.35 递增至 0.3.36，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、253 项测试通过，`npm run build` 与 `git diff --check` 通过；真实 YouTube 页面需重载扩展和页面，使 document_start 捕获逻辑先于播放器请求安装。

### 0.3.35 · 2026-10-01 · 修复播放器 XML 字幕的 Trusted Types 解析失败

- YouTube 播放器字幕返回 XML 时不再调用受 Trusted Types 限制的 `DOMParser.parseFromString`，改用受限的 XML `<text>` 节点解析并解码常见 XML 实体；保留 JSON3 解析路径。修复截图中的 `document requires 'TrustedHTML' assignment`，播放器字幕失败时不再直接进入“字幕暂不可用”。
- 从 0.3.34 递增至 0.3.35，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、253 项测试通过，`npm run build` 与 `git diff --check` 通过；播放器 JSON3 与 XML timed-text 单元测试均通过。真实 YouTube 页面仍需重载扩展后现场复核。

### 0.3.34 · 2026-10-01 · YouTube 播放器字幕与文稿来源切换

- 保留原有 YouTube `get_transcript`/“内容转文字”来源，同时读取播放器 `captionTracks` 的 timed-text 字幕。字幕语言下拉框现在同时列出“语言 · 内容转文字”和“语言 · 播放器字幕”，切换播放器来源后使用播放器字幕 cue；切回文稿来源时按需重新打开原生文稿面板。播放器字幕支持 YouTube JSON3 与 XML timed-text 响应。
- 从 0.3.33 递增至 0.3.34，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、252 项测试通过，`npm run build` 与 `git diff --check` 通过；YouTube 字幕单元测试覆盖播放器 timed-text JSON3 读取、来源切换与原生面板关闭。真实 YouTube 页面是否提供可读取的 caption track 仍需用户重载扩展后现场核对。

### 0.3.33 · 2026-10-01 · 自动关闭插件打开的 YouTube 原生文稿面板

- 记录由插件点击打开的 YouTube“内容转文字/在此视频中”面板；字幕读取成功后自动点击原生关闭按钮，避免页面加载或插件刷新后面板持续占用右下角。用户自行打开的原生文稿面板不会被插件关闭；刷新字幕时会重新建立本次插件打开状态。
- 从 0.3.32 递增至 0.3.33，同步 package、lock 顶层/根包、public manifest，并重建 dist；保留其他未提交改动，未提交 Git。
- 验证：完整 Vitest 24 个测试文件、251 项测试通过，`npm run build` 与 `git diff --check` 通过；用户当前网页实际版本仍需重新加载扩展并刷新 YouTube 页面核对。

#### 会话补充

- 2026-10-01 · `youtube-transcript-segmentation-question`：用户询问 YouTube 原生字幕分段与 LocalMark 分句不一致的原因。只读核对源码：YouTube 原生文稿保留网站返回的字幕 cue；LocalMark 默认按 cue 起始时间每 30 秒分组成段，并仅按中英文标点规则拼接。说明截图中的 11:32、12:02 是 LocalMark 的时间桶边界，可在设置页“视频字幕”中改为 1～600 秒；本轮无插件功能改动，不升版、不构建、不运行产品测试。
- 2026-10-01 · `youtube-transcript-sentence-boundary-question`：用户进一步指出同一语音在播放器字幕中显示为“now permanent notes”，而 LocalMark 中与前后文合并为“book I will keep it here now permanent notes”。补充核对：LocalMark读取的是 YouTube `get_transcript`/“内容转文字”文稿 cue，不是播放器画面上的 timed-text 渲染 cue；两者由 YouTube 不同的展示/切分数据生成，因此词序内容可能相同但断句边界不同。LocalMark本身只保留 cue 文本和时间，不执行语义断句。本轮无插件功能改动，不升版、不构建、不运行产品测试。

### 0.3.32 · 2026-10-01 · 视频面板手动切换明暗主题与一秒长按

- 在字幕面板底部搜索按钮旁增加明暗主题图标，点击切换面板黑底/白底。手动选择写入扩展本地存储，在视频切换或刷新后继续使用，并优先于网站主题标记；尚未手动选择时仍自动读取网站主题。按钮提供当前深色状态、切换目标提示及太阳/月亮图形，不修改网站本身的外观。
- 定位当前播放字幕按钮的持续跟随进入/退出长按门槛由 2 秒改为 1 秒，同步环形进度动画与提示；单击定位和提前松开取消规则不变。
- 从 0.3.31 递增至 0.3.32，同步 package、lock 顶层/根包、public/dist manifest，并重建 dist。安装依赖时发现旧锁文件将 `tinyglobby` 写为 npm 仓库不存在的 0.2.18；更正为相同完整性哈希对应的 0.2.17，保留原锁文件镜像地址。未提交 Git。
- 验证：`npm run build`、`git diff --check`、隔离 Chrome 的 B 站及 YouTube 视频字幕浏览器专项通过；检查主题按钮切换、扩展存储写入、网站主题轮询不覆盖手动选择、1 秒鼠标/键盘长按、提前松开取消、320px 布局与底部构建版本。查看两站 320px 截图，面板未横向溢出。浏览器记录的 YouTube 403 来自专项测试刻意模拟的字幕请求失败；用户当前网页实际版本仍需重载扩展并刷新后核对。

### 0.3.31 · 2026-09-28 · 译文隐藏时取消正文提示，评论改用波浪线

- 用户明确要求译文未显示时不在页面正文留下特殊标记。因此隐藏或改写的中文译文仅保留原有段落定位、侧栏状态与恢复逻辑，不再绘制对应原文或译文的浅色底纹、下划线，也不让该段落提示参与鼠标命中；同一标注中的英文精确选区仍正常高亮。
- 有非空评论的精确高亮在原有底色上使用同色波浪下划线，普通高亮只保留底色；清空评论后波浪线消失，自定义颜色也采用波浪线。移除旧 `wc-context-*` 绘制与样式，清理页面残留注册项，用户标注数据未改。
- 从已核对的 0.3.30 递增至 0.3.31，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留工作区其他任务的未提交改动，未提交 Git。
- 验证：`npm run build`、译文与锚点相关单元 23 项、沉浸式翻译和标注浮窗隔离 Chromium 浏览器检查通过；截图确认译文隐藏时原文无附加标记，混合选区仅精确高亮及评论波浪线可见，浏览器无未捕获页面错误。首次并行浏览器运行在导航阶段超时，逐项重试通过；用户当前网页实际版本仍需重新加载扩展并刷新页面核对。

#### 会话补充

- 2026-10-01 · `video-panel-theme-question`：用户对比截图询问 B 站面板白底、YouTube 面板黑底的切换依据。只读核对当前 0.3.31 源码：视频面板每 600 毫秒检查页面根元素；YouTube 依据 `html[dark]`，B 站依据 `html.dark` 或 `html[data-theme="dark"]`，再设置面板 Shadow DOM 宿主的 `data-theme` 并由 CSS 变量控制配色。截图显示 B 站页面深色但面板浅色，说明页面外观与当前检测条件可能不一致；未检查用户页面实时 DOM，原因未最终确认。本轮无插件功能改动，不升版、不构建、不运行产品测试。

### 0.3.30 · 2026-09-28 · 网页图片元素保存到本地

- 选择网页 `img` 元素创建标注时，读取当前图片 URL，将可解码的 HTTP/HTTPS 位图转换成 PNG，写入与视频截图相同的 `media/<网页 ID>/<标注 ID>.png` 目录。图片文件路径保存在标注 JSON；侧栏、资料库和仪表盘可预览，自动生成的 Markdown 会引用本地图片。编辑批注保留图片；重新绑定图片可更新文件；删除标注或整篇网页时清理对应图片并在写入失败时恢复。需要已连接且有读写权限的资料目录。
- 本轮曾从 0.3.27 构建 0.3.28 中间版本；并行任务随后推进到 0.3.29。本轮在该实际版本上递增至 0.3.30，同步 package、lock 顶层/根包、public/dist manifest 并重新构建 dist；保留其他未提交改动，未提交 Git。
- 验证：`npm run build`、相关单元 19 项、原生侧栏隔离 Chromium 浏览器回归、`git diff --check` 通过。浏览器验证选择 PNG 后文件确实存在且 PNG 签名正确、侧栏预览、修改批注后保留文件、删除后移除文件及 320px 元素交互；已查看完整侧栏图片卡片截图，无横向溢出或未捕获页面错误。SVG 在当前图片解码路径下未通过，动态 `blob:`/`data:` 图片地址尚不支持；用户实际网页是否加载本版尚未现场核实。

### 0.3.29 · 2026-09-28 · 折叠译文提示避开精确高亮

- 用户截图指出同一条摘录同时含隐藏的中文译文、英文精确高亮与评论时，整段波浪下划线会穿过黄色精确高亮。绘制时收集所有精确文字范围，从折叠译文的段落提示中扣除这些范围；精确高亮及评论虚线优先显示，波浪线和浅色底纹只覆盖剩余文字。鼠标命中区域也使用扣除后的提示范围，避免不可见的整段提示拦截精确高亮。
- 本轮开始 package、lock 顶层/根包、public/dist manifest 已为 0.3.28，演进记录仍停留在 0.3.27；不推断 0.3.28 的功能来源。将本轮修复升至 0.3.29，同步版本源并重建 dist，保留工作区其他未提交改动，未提交 Git。
- 验证：`npm run build`、译文和范围相关单元 23 项、隔离 Chromium 沉浸式翻译浏览器测试及 `git diff --check` 通过。新增与用户截图相同英文段落的混合选区场景，确认折叠提示停在精确高亮边界、评论虚线仍在精确选区；查看 `test-results/translation-mixed-comment-folded.png`，页面无未捕获错误。用户当前网页实际版本及真实站点效果尚未现场核实。

### 0.3.28 · 2026-09-28 · 网页图片保存中间构建

- 本轮曾将网页图片元素保存的初版同步到 package、lock、public/dist manifest 并构建 0.3.28。初次隔离浏览器测试使用 SVG 示意图，当前解码路径无法保存，图片流程尚未完成验证；后改用 PNG 实测并补充文件清理、预览和版面检查，最终随 0.3.30 交付。0.3.28 仅是中间构建，不单独宣称图片功能已完成。

### 0.3.27 · 2026-09-28 · 评论高亮与折叠译文提示

- 按用户截图调整网页正文高亮：有非空评论的精确高亮保留原有颜色底色，并增加同色虚线下划线；无评论仍只用底色。评论从空变非空或清空时单独更新下划线，不重新定位已有高亮。
- 沉浸式翻译隐藏中文或译文措辞变化导致只能定位段落时，原文或新译文整段改用浅色底纹与波浪下划线，区别于有评论的精确高亮；译文恢复后仍回到精确范围。自定义高亮颜色也生成对应规则，用户数据格式未改。
- 从 0.3.26 递增至 0.3.27，同步 package、lock 顶层/根包、public/dist manifest 并重建 dist；保留工作区其他未提交改动，未提交 Git。
- 验证：`npm run build`、相关单元 22 项、沉浸式翻译与标注浮窗两套隔离 Chromium 浏览器测试、`git diff --check` 通过。浏览器核对有无评论、清空后再添加、译文隐藏/恢复/变更、普通英文及自定义颜色、420px 宽度；查看双语与折叠状态截图，无未捕获页面错误或窄屏横向溢出。用户当前网页的实际版本和真实站点样式尚未现场核实。

### 0.3.26 · 2026-09-28 · 视频输入时隔离网页快捷键

- 视频面板使用 Shadow DOM，网页监听按键时可能只看到外层节点，导致空格或字母被当作播放器快捷键。在 YouTube、Bilibili、GDC Vault 的 document_start 阶段安装轻量按键保护：仅在 LocalMark 视频输入框输入普通字符时截断向网页传播的按键事件；字幕划词后直接打字的首个字符先聚焦批注框再输入。面板内另有冒泡阶段保护；在网页其他位置，快捷键继续正常传播。划词批注的旧焦点处理补充排除网页自身输入框。
- 从 0.3.25 递增至 0.3.26，同步 package、lock 顶层/根包、public/dist manifest，重新构建 dist 并生成 `video-keyboard-guard.js`；保留此前其他未提交改动，未提交 Git。
- 验证：`npm run build`、`git diff --check` 通过；隔离 Chromium 的视频标注专项及 YouTube、Bilibili、GDC Vault 无字幕专项通过，`errors=[]`。模拟网页在捕获阶段监听按键，确认快速批注和搜索输入的字母、空格不会触发网页监听，划词后首个字符可正常进入批注，离开输入框后网页仍可收到按键。用户实际页面尚未重载 v0.3.26 核实。

### 0.3.25 · 2026-09-28 · 字幕持续居中跟随与并行构建

- 当前工作区由另一任务并行推进到 0.3.25；本轮核对 package、lock 顶层/根包、public/dist manifest 五处一致，dist 已包含下述 0.3.24 视频浮窗交互改动。以当前 0.3.25 构建复跑无字幕三站和字幕标注浏览器专项，均通过且 `errors=[]`。0.3.25 其他功能、原因及验证须由对应任务补录；本轮没有将其视为已验证交付。
- 根据用户截图，字幕列表左下角“定位当前播放字幕”保留单击定位；按住 2 秒切换持续跟随，再按住 2 秒退出。按住时图标周围环形进度逐步填满，跟随开启时保留蓝色圆环与按钮状态。自动跟随使用原播放器时间轮询，GDC Vault 使用 iframe 状态；按当前句变化滚动列表，让句子位于可视区域中央，列表首末增加居中所需的留白。搜索排除当前句时清空搜索后继续跟随。提前松开、移出或取消指针操作不会切换模式；键盘按住空格或 Enter 同样可切换。
- 本轮从开始核对的 0.3.24 更新至 0.3.25，package、lock 顶层/根包、public/dist manifest 与内容脚本内嵌版本一致，重新构建 dist；同时保留并行任务的其他未提交改动，未提交 Git。验证：`npm run build`、`git diff --check`、Bilibili/YouTube 和 GDC Vault 隔离浏览器回归通过。Bilibili 实测进度环、提前松开、鼠标及键盘长按进入/退出、首条/中间/末条居中和退出后停止跟随；GDC Vault 实测 iframe 时间变化后居中与长按退出。已查看 Bilibili 跟随状态截图。GDC `errors=[]`；YouTube 唯一 403 来自既有的模拟错误响应。用户截图中的实际页面版本尚未现场核实。

### 0.3.24 · 2026-09-28 · 字幕标注颜色与视频浮窗交互

- 根据用户截图，将字幕标注原先仅显示在中间三分之一的颜色扩展到原灰色背景区域；单独标注时整块背景使用所选颜色。标注与当前播放重叠时，底部蓝色播放位置段保持原样；鼠标悬停的橙色下划线保持原样。
- 根据用户本轮截图，视频浮窗标题统一显示 LocalMark；折叠时连同底部来源、搜索和版本行一起收起。无字幕时间点的截图缩略图恢复悬停放大；YouTube、Bilibili、GDC Vault 视频页按 Shift+Enter 可展开并聚焦快速批注输入框，已在其他输入框打字时不抢焦点。字幕悬浮时间戳按钮增加明确的悬停和键盘聚焦背景、边框及外圈。
- 从五处版本均为 0.3.23 的工作区递增至 0.3.24，同步 `package.json`、`package-lock.json` 顶层/根包和 `public/manifest.json`，重新构建 `dist`；保留已有未提交改动，未提交 Git。0.3.23 的功能来源尚未在演进记录中核实，本轮不将其计作本次改动。
- 验证：`npm run build` 通过；隔离 Chromium 视频标注回归通过，覆盖八种悬停/标注/播放状态组合、精确跳转、明暗主题及 320px 布局，`pageerror=[]`。查看叠加状态截图，确认上方标注区域为所选颜色、底部蓝色和橙色下划线仍显示。用户当前网页是否已加载 v0.3.24 尚未现场核实。
- 本轮在并行推进到 0.3.24 后重新构建并复测：无字幕三站浏览器专项、字幕标注专项均通过，`errors=[]`。已查看折叠后只剩 LocalMark 标题行、Bilibili 无字幕截图预览、320px 布局和深色主题时间戳悬停截图；无字幕截图可放大且离开后收起，快捷键在字幕与无字幕状态均能聚焦，输入框内保留原有换行行为。用户截图显示旧页面 v0.3.21，实际网页仍需重载扩展和刷新核对。

### 0.3.23 · 2026-09-28 · 视频浮窗交互中间构建

- 本轮曾从 0.3.22 递增到 0.3.23，并同步 package、lock、public manifest、重建 dist：包含浮窗标题与折叠、无字幕截图悬停预览、Shift+Enter 快速聚焦及时间戳悬停样式。无字幕三站与字幕专项在 0.3.23 均通过；随后并行任务将版本推进到 0.3.24，本轮追加快捷键提示并在 0.3.24 重建、复测，因此 0.3.23 是中间构建，最终交付以 0.3.24 为准。

#### 会话补充

- 2026-09-28 · `01a0cd87-49eb-77b0-a4a4-2686bad0c452 / hierarchical-tags-reading`：用户继续寻找标签分级参考。在线阅读并核实Heather Hedden的层级关系错误(2017)、多父级分类(2022)、定制层级(2025)、层级与属性(2026)文章，核对GOV.UK规则2.3/3.4/3.5、Obsidian官方Tags文档源码及W3C SKOS Primer。区分父子概念关系、正交分面、标签多父级与文档多标签，说明层级深度需服务检索用途；父级检索汇总后代不等于逐篇重复写父标签。建议本库使用少量独立维度、维度内浅层级，实际深度由内容与检索验证决定，方案未实施。
- 本轮开始及写入前package、lock顶层/根包、public/dist manifest五处均为0.3.23，演进记录首部仍标0.3.22，存在记录滞后；不推断0.3.23对应功能是否已交付，也不将其他任务构建视为本轮验证。按实际版本归入本段，保留原有功能记录与其他任务改动。无插件功能改动，未修改收藏或标签、不升版、不构建、不运行产品测试，仅维护演进及集中日志，未核实用户网页版本。

### 0.3.22 · 2026-09-28 · 评分多选与彩色星星筛选按钮

- 根据用户反馈，将资料库网页视图的评分筛选由单选改为多选。可同时选择多个星级和“未评分”，评分条件之间取并集，再与搜索词、主分类及小标签共同筛选；点击已选项取消，点“全部”清除所有评分条件。已选数量按勾选的评分项计，批量操作的可见范围继续与结果一致。
- 1～5 星按钮改为相应数量的实心星星，使用评分编辑器相同的红、橙、黄、绿、紫配色；“未评分”显示五颗灰色空心星星，“全部”保留文字。每个按钮保留明确的无障碍名称及悬停说明，数量仍显示在旁。
- 从已核对的 0.3.21 递增至 0.3.22，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；保留此前未提交改动，未提交 Git。
- 验证：`npm run build` 和资料库隔离 Chromium 浏览器回归通过，覆盖 3 星与 5 星并选、未评分与星级并选、取消单项、清空、与主分类及多标签组合、星数及颜色，页面无未捕获错误。已查看宽屏与窄屏截图，星星和数量清晰显示、评分行可换行且无横向溢出。用户实际页面尚未加载 v0.3.22 复核。

#### 会话补充

- 2026-09-28 · `01a0cd87-49eb-77b0-a4a4-2686bad0c452 / taxonomy-lifecycle-reading`：用户询问内容分类与标签的建立、增加/去除标准，以及新标签对旧内容的回补有哪些文章或讨论。在线核实并阅读 Heather Hedden 的《Tagging with a New Taxonomy》(2024)、《Taxonomy Term Specificity》(2017)、《Taxonomy Management》(2021)、SLA 分类体系挑战讨论纪要(2022)、GOV.UK Taxonomy principles(2019)、Zettelkasten《The Difference Between Good and Bad Tags》(2018)及 Andy Matuschak 标签关联短文；给出按问题选读的链接与中文说明。将受控词表、分类体系维护、旧内容重新标引区分开；提出适用于本库的标签定义/正反例、候选检索与人工复核、增量回补状态，以及合并/拆分/停用时迁移关联的建议，明确属于方案推导，尚未实施。
- 开始核对版本为0.3.21，期间其他任务推进到0.3.22；写入前重读演进记录，核对package、lock顶层及根包、public/dist manifest五处均为0.3.22，并将本轮并入该版本。无插件功能改动，未修改收藏或分类数据、不升版、不构建、不运行产品测试，未核实用户网页实际版本；只维护演进和集中日志，保留其他任务全部改动。

### 0.3.21 · 2026-09-28 · 资料库按评分筛选网页

- 根据用户截图，在资料库网页视图的筛选区加入“评分”单选行，提供全部、未评分和 1～5 星。评分条件与搜索、主分类及小标签共同作用；各档显示当前其他条件下的网页数量，零结果档也可直接选择。已选数量和清空筛选包括评分，批量操作的可见范围与卡片结果一致。其他视图和侧栏保持原筛选项。
- 从已核对的 0.3.20 递增至 0.3.21，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；保留 0.3.20 的未提交改动，未提交 Git。
- 验证：`npm run build`、资料库隔离 Chromium 浏览器回归通过，实测各星级、未评分、主分类与小标签组合、清空筛选、筛选区滚动及中窄屏无横向溢出，无未捕获页面错误。已查看宽屏与窄屏截图，评分行可见且未遮挡结果。用户截图页面底部显示 v0.3.19；本地构建已是 v0.3.21，用户实际页面尚未加载本版进行复核。

### 0.3.20 · 2026-09-28 · 无字幕视频时间点标注

- YouTube、Bilibili、GDC Vault 字幕加载中、无字幕或读取失败时，面板保留原因和重试，仍可按播放器当前时间截图、添加关键帧和写独立评论；无字幕标注不伪造字幕文本与句子定位。无字幕列表可按时间查看、跳转、编辑和删除，字幕恢复后时间点标注重新显示在相应字幕附近；播放器未就绪时给出错误。
- 新增视频评论类型与 v5 元数据；兼容读取 v4 视频标注，v5 导入、侧栏、仪表盘、JSON/Markdown 同步和 GDC Vault 无字幕播放器绑定已适配。修正元素标注写入时可能将视频页元数据版本降到 v3 的路径。
- 从已核对的 0.3.19 递增至 0.3.20，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；保留原有未提交改动，未提交 Git。
- 验证：`npm run build`、24 文件 248 项单元测试、三站无字幕浏览器专项、原视频标注专项、YouTube/Bilibili 字幕回归及 GDC Vault 回归通过；专项覆盖无字幕保存、编辑删除、精确跳转、字幕恢复、v5 写入和导入、截图失败不生成记录、320px，无未捕获页面错误。已查看三站 320px 面板截图。隔离模拟网页验证不代表用户当前页面已经加载新版。
- 会话补充（2026-09-28，video-image-on-demand-discussion）：只读核对当前截图写入、图片读取、侧栏/仪表盘和 Markdown 链接路径。仅存时间戳并在打开视频后临时截帧在方案上可行，但当前代码要求截图有本地图片路径，展示与导出依赖保存的 PNG；现有关键帧已仅存时间点。动态取帧需处理播放器可用性、精确定位、播放干扰、站点限制及离线预览缺失。本轮无插件功能改动，方案未实施，未运行产品测试。

### 0.3.19 · 2026-09-28 · 字幕评论整卡跳转

- 用户反馈评论仍须点中文字才能跳转。字幕批注原先只有正文按钮处理跳转；现将整张字幕批注卡片的留白接入该标注的精确时间跳转，并与截图、关键帧评论卡片共用点击判断。文字按钮与编辑按钮继续独立工作，选中文字时不触发卡片跳转；所有评论卡片显示点击光标。
- 从已核对的 0.3.18 递增至 0.3.19，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；未提交 Git。
- 验证：TypeScript/构建、隔离 Chromium 视频标注专项通过。专项实测字幕评论左侧内边距和右下留白、截图评论图片与留白、关键帧评论图标与留白均跳到各自精确时间且暂停，未打开编辑窗；原评论文字按钮、编辑与删除、明暗主题、320px 布局回归通过，pageerror=[]。用户截图中的实际页面版本尚未核实，需要重新加载扩展并刷新网页后确认 v0.3.19。
- 会话补充（2026-09-28，no-subtitle-plan）：只读排查确认视频截图、关键帧、评论均被字幕数据门槛限制，GDC Vault 播放器操作另受成功加载字幕的绑定限制；提出按视频时间独立标注方案。该回合处于计划模式，未实施，且无插件功能改动；方案随后由 0.3.20 实现。

### 0.3.18 · 2026-09-27 · 收窄字幕左侧时间列

- 根据用户截图中标红的大块空白，将字幕段落的时间列最小宽度由 40px 改为 32px、时间与正文间距由 16px 改为 6px，并收紧段落左侧留白；保留左侧标记轨道及可点击时间。字幕正文距内容区左边缘在 YouTube、Bilibili、GDC Vault 隔离浏览器的 900/480/320px 布局中均为 58px，时间与正文不重叠。
- 从已核对的 0.3.17 递增至 0.3.18，同步 package、lock 顶层/根包、public/dist manifest，并重新构建 dist；保留此前未提交改动，未提交 Git。
- 验证：TypeScript/构建、YouTube/Bilibili/GDC Vault 字幕回归及视频标注专项通过。已查看 GDC、YouTube 和标注状态的 320px 截图，时间标签、标记点、正文与底部工具行可见，无横向溢出；GDC 定位测试改为检查目标字幕可见，因为正文变宽后目标可能无需滚动。视频标注专项和 GDC errors=[]；YouTube 仅有测试故意模拟的 HTTP 403 提示。测试在隔离模拟网页完成，用户当前页面加载版本尚未核实。

### 0.3.17 · 2026-09-27 · 选区复制、视频标注窗关闭与文件名按钮稳定显示

- “复制文件名”原先只在异步定位结果与当前资料对象引用完全相同时渲染；每次资料快照更新会短暂卸载按钮，目录扫描结束再出现。现在按钮始终占位，同页、同目录、同标题复查期间沿用上次定位结果；真正尚未定位或文件不可用时禁用并显示原因，避免刷新时闪烁。
- 普通网页和视频字幕划词后，新标注窗不再立即抢走文本焦点，原选区可直接 Ctrl+C 复制；点击批注框或直接开始打字时再聚焦，已有标注编辑仍保持原聚焦行为。视频标注窗点击外部页面或 GDC 播放器 iframe 后关闭，内部输入、颜色与保存操作继续可用。
- 从已核对的 0.3.16 递增至 0.3.17，同步 package、lock 顶层/根包、public/dist manifest，重建 dist；保留既有未提交改动，未提交 Git。
- 验证：TypeScript/构建、普通网页批注专项、原生侧栏、视频标注专项、YouTube/Bilibili 字幕回归及 GDC Vault 回归通过。实测网页选区保留并由 Ctrl+C 复制，直接打字进入批注；侧栏文件名按钮在目录同步前后不重建、不中途禁用；视频标注窗在页面外部及 GDC iframe 点击后关闭。检查 320px 布局与渲染截图，相关浏览器专项 pageerror=[]；YouTube 字幕回归仅有测试故意模拟的 HTTP 403 提示。测试使用隔离模拟网页和目录，用户实际页面是否已加载新版尚未现场核实。

### 0.3.16 · 2026-09-27 · 修复划词穿过悬停时间戳

- 用户截图显示划词拖到悬停时间戳后选区混乱。定位到时间戳使用顶层浮层，拖拽时可能抢走鼠标命中；原字幕选区只在字幕区域收到鼠标松开时处理。现在从字幕文字开始左键拖拽时暂时收起时间戳，并在页面级鼠标松开时处理字幕选区；时间戳文字不可被选中，普通悬停点击跳转保留。
- 通用网页划词监听器识别从字幕窗开始的拖拽，避免松开位置离开字幕窗时把 Shadow DOM 字幕选区当作普通网页摘录。字幕选区增加旧节点归属检查。浏览器专项改为覆盖真实鼠标划过时间戳，并让合成反向选区沿用按下和松开流程。
- 从已核对的 0.3.15 递增至 0.3.16，同步 package、lock 顶层/根包、public/dist manifest 及内容脚本内嵌版本，重建 dist；保留既有未提交修改，未提交 Git。
- 验证：TypeScript/构建、视频标注专项、YouTube/Bilibili 字幕回归、GDC Vault 字幕回归和原生侧栏回归通过；专项覆盖真实鼠标穿过原时间戳位置、字幕选区不含时间戳文字、跨句/反向标注及 320px，pageerror=[]。三站时间戳定位/暂停与原网页划词仍正常；YouTube 回归中测试故意模拟的 HTTP 403 产生一条预期 console 提示。`git diff --check` 无空白错误。测试在隔离模拟网页进行，尚未核实用户当前页面的实际版本或现场复现路径。

### 0.3.15 · 2026-09-27 · 恢复字幕高亮三段布局

- 根据用户截图反馈，将 0.3.14 的标注与当前播放各占半行背景，改回固定三等分：上段使用底色，中段使用保存的标注色，下段使用当前播放位置色。未启用的中、下段也显示底色，因此单独和组合状态中各类颜色的位置、厚度一致；悬停仍只在文字下方显示橙色下划线，可与两种背景叠加。
- 从已核对的 0.3.14 递增至 0.3.15，package、lock 顶层/根包、public/dist manifest 与页面内嵌构建版本同步，重建 dist；保留既有未提交改动，未提交 Git。
- 验证：TypeScript/构建通过；视频标注浏览器专项验证八种状态组合、三段边界、原评论与截图/关键帧交互、明暗主题及 320px；GDC Vault 浏览器回归通过。已查看三种状态叠加的放大截图，确认中段黄色标注、下段蓝色播放位置和橙色下划线。用户更新后的实际页面版本尚未现场核实。

### 0.3.14 · 2026-09-27 · 当前字幕定位、悬停下划线与时间点卡片跳转

- 在字幕窗工具行最左侧增加“定位当前播放字幕”按钮，仅滚动字幕列表，不改变播放器时间或播放状态；点击时读取当前播放时间，GDC Vault 读取 iframe 播放器状态。若当前句被搜索过滤隐藏，先清空搜索词再定位；时间落在字幕间隙时定位最近的前一条字幕。
- 字幕句悬停和评论联动悬停改为文字下方橙色下划线，去掉原顶部橙色背景段。保存的标注色与播放位置继续使用互不覆盖的上下背景区域；八种状态组合中下划线和两种背景各保持固定样式。
- 侧栏截图与关键帧卡片的图片、类别时间、文字、评论及空白区域均可点击跳转到各自精确时间；底部复制链接、编辑、删除按钮保持独立。字幕窗中截图和关键帧的评论卡片图片、图标及空白区域也可点击跳转，原评论正文按钮仍有效；选中文字不触发卡片跳转。
- 从已核对的 0.3.13 递增到 0.3.14，`package.json`、lock 顶层/根包、public/dist manifest 及页面脚本内嵌版本一致，重新构建 dist；保留此前未提交修改，未提交 Git。
- 验证：TypeScript/构建、视频标注专项、YouTube/Bilibili/GDC Vault 三站隔离浏览器回归与 `git diff --check` 通过。测试覆盖搜索过滤后定位且不改变视频时间、八种高亮组合、截图/关键帧评论卡片与侧栏整卡精确跳转、原标注流程、明暗主题和 320px；浏览器 pageerror=[]。YouTube 的唯一 console 提示来自测试故意模拟的 HTTP 403。已查看下划线、定位图标和窄屏侧栏截图。用户提供截图均显示 v0.3.13，未在其实际网页现场核实更新后的 v0.3.14。

### 0.3.13 · 2026-09-27 · 当前网页整页删除、元数据操作与字幕高亮联动

- 当前页面的元数据操作行将“打开元数据位置”和“下载 JSON”改为仅图标，保留悬停说明和无障碍名称；“复制文件名”仍保留文字。同一行增加“删除”按钮，明确确认后才执行。
- 整页删除先刷新并核对浏览器记录与本地文件，清除该网页的浏览器记录、对应 JSON、未被手工修改的自动生成 Markdown，以及该页截图文件。检测到待同步、冲突或外部手工改动时暂停删除；文件删除或浏览器提交失败时尝试恢复已移除的文件。需要已连接且有读写权限的资料文件夹。
- 并行工作开始时 package、lock 顶层/根包、public/dist manifest 均为 0.3.12，但演进记录最新只到 0.3.11；0.3.12 后经本轮核对为三类高亮的中间构建，见下。由已存在的 0.3.12 递增到 0.3.13，四处版本源和 dist manifest 一致，重建 dist；保留其他未提交修改，未提交 Git。
- 验证：TypeScript/构建通过；24 个单元测试文件共 247 项通过，其中新增整页删除、外部文件改动拒绝与失败回滚 3 项。原生侧栏浏览器回归通过，检查图标布局、取消确认、删除后的浏览器记录与 JSON、刷新同步不回导、窄屏布局和无未捕获错误；已查看宽、窄侧栏截图。测试使用隔离模拟网页与 OPFS 目录，用户当前 GDC Vault 页面尚未现场核对。
- 字幕高亮将鼠标悬停、保存的标注色和播放位置分配到固定的上、中、下三段背景；每段在单独或任意组合时使用相同颜色和位置，空段以浅色底衬托文字。深色主题下高亮文字统一使用深色，悬停改为橙色，播放改为蓝色，避免默认黄色标注与悬停难分。批注悬停或键盘聚焦时，字幕批注点亮精确覆盖的句子，截图和关键帧批注只点亮自身时间点的图片或书签；离开后清除，播放位置状态保持独立。
- 本轮最终验证：0.3.13 构建/TypeScript、五处版本及内容脚本内嵌版本核对、`git diff --check` 通过；视频标注浏览器专项覆盖八种高亮组合、三类评论指向、键盘焦点、明暗主题、320px、原截图与批注流程，pageerror=[]。YouTube、Bilibili、GDC Vault 模拟播放器回归通过；YouTube 仅有故意模拟 HTTP 403 的 console 提示，GDC errors=[]。已查看三类评论悬停与叠加高亮截图。用户截图显示页面 v0.3.11，尚未在其真实页面核实重载后的 v0.3.13。

### 0.3.12 · 2026-09-27 · 三类字幕高亮中间构建

- 从已核对的 0.3.11 递增到 0.3.12，四处版本源同步并重建 dist。为悬停、标注与播放位置建立独立的背景区域，并加入评论悬停关联；中间构建通过 TypeScript 和视频标注浏览器专项。截图复查发现默认黄色标注与当时的悬停色过近，后续在 0.3.13 调整颜色并完成最终三站验证；0.3.12 不作为本轮最终交付版本。

### 0.3.11 · 2026-09-27 · 视频标注卡片分型与评论时间跳转

- 侧栏和仪表盘的视频卡片按单条标注展示：截图卡只显示自己的截图及评论，不再重复字幕文字或合并同段其他截图；字幕卡只显示字幕及评论，不再带入附近截图。关键帧卡不再借用同时刻的截图。原有链接、编辑、删除操作保留。
- 字幕列表中的字幕批注、截图批注和关键帧批注正文均可点击，使用各自记录的精确 `time` 跳转并暂停；字幕批注右侧编辑按钮保持独立。评论正文采用原生按钮，支持键盘操作。
- 从已核对的 0.3.10 递增至 0.3.11；package、lock 顶层/根包、public/dist manifest 与页面脚本内嵌版本一致，重新构建 dist。保留原有未提交修改，未提交 Git。
- 验证：TypeScript/构建、视频标注专项浏览器测试通过，覆盖三类评论精确跳转、编辑按钮、侧栏与仪表盘各卡片独立内容、320px 无横向溢出及页面无未捕获错误；查看了测试截图，`git diff --check` 无空白错误。测试使用隔离模拟网页与 OPFS 目录，用户当前 YouTube/GDC 页面实际版本和站点播放器行为尚未现场核对。

### 0.3.10 · 2026-09-27 · 精简当前页面侧栏

- 根据用户截图，当前页面侧栏不再单独展示元数据文件名、主分类说明及“查看同类网页”行、小标签说明标题、网页评论标题、评论保存提示。保留顶部网页标题编辑、元数据操作按钮、主分类下拉、小标签添加、评论输入与保存。仪表盘共用组件仍显示原有分类、标签和评论标题；评论输入框保留无障碍名称。
- 从已核对的 0.3.9 递增至 0.3.10；`package.json`、`package-lock.json` 顶层/根包、`public/manifest.json`、`dist/manifest.json` 与侧栏构建版本一致，重新构建 dist。保留原有未提交修改，未提交 Git。
- 验证：TypeScript/构建通过；原生侧栏浏览器回归通过，检查被圈出元素已隐藏，标题/标签/评论保存、元数据打开与复制、窄屏无横向溢出及版本页脚仍正常；查看了测试截图。`git diff --check` 无空白错误。浏览器测试使用隔离模拟网页，用户当前 GDC 页面实际版本尚待重载核对。

### 0.3.9 · 2026-09-27 · 时间点批注图示与侧栏图片交互

- 有批注的截图、关键帧在字幕评论行分别用该记录的 34×21 缩略图与小书签图标替换类型文字，保留独立时间和批注内容；图片仍按原 `video-image` 通道从已连接资料目录读取。侧栏原卡片顶部继续显示单张或多张图片，但不再悬停放大；仪表盘卡片及字幕图片仍可预览。
- 核对截图存储路径为用户在设置中连接的文件夹内 `media/<页面ID>/<标注ID>.png`，界面目前只显示文件夹名称，扩展不保存完整操作系统路径。仅存时间、打开视频后临时截帧属于可选后续模式，本版仍本地保存 PNG，离线资料卡继续可用。
- 从实际 0.3.8 递增至 0.3.9；package、lock 顶层/根包、public/dist manifest 和内容脚本、侧栏、仪表盘内嵌版本一致，重建 dist。保留已有未提交改动，未提交 Git。
- 验证：构建/TypeScript、23 文件 244 项单元、视频标注浏览器专项、320px 侧栏图片无悬停大图、仪表盘大图预览、评论行图片/书签、明暗主题与页内错误检查通过；`git diff --check` 无空白错误。测试使用隔离模拟网页和 OPFS 资料目录，用户当前网页版本与真实连接文件夹未现场核实。

### 0.3.8 · 2026-09-27 · 截图预览、卡片图片与真实划词修复

- 用户截图指出截图带播放器进度条、悬停预览带时间/边框且越出网页，句内截图仍为图标和横线，截图卡片缺少图片，真实鼠标划词松开没有浮窗。实测复现最后一项：真实拖动后选区有文字，但 `window.getSelection().getRangeAt(0)` 在 Shadow DOM 边界被折叠到宿主，`intersectsNode` 找不到字幕句；改取字幕窗 `ShadowRoot.getSelection()` 的实际范围，真实鼠标跨句拖动现可打开原颜色/批注浮窗。
- 截图时短暂隐藏三站播放器的原生/站点控件、进度条和字幕覆盖层，只保存视频矩形；捕获后恢复页面控件。截图悬停改为纯图片，无时间标题、播放窗口边框或背景，尺寸上限 480×340，并按视口边缘自动放在可见区域。旧截图文件保持原样，新截图使用新捕获流程。
- 句内时间点取消横线和按比例散开的图标布局，改为相同高度内按时间顺序并排：截图直接显示小缩略图，关键帧仍为小书签，编辑入口与跳转入口分开。原侧栏 `.card` 与仪表盘 `.content-card` 的顶部按需嵌入截图图片；同一字幕涉及多张截图时显示缩略图，悬停查看较大图片；无图的旧网页高亮/批注卡不留图片空间。新时间点同时存字幕句定位辅助卡片归集，播放跳转仍使用独立精确时间。
- 从已核对的 0.3.7 递增补丁号：`package.json`、`package-lock.json` 顶层/根包、`public/manifest.json`、`dist/manifest.json` 均为 0.3.8；重新构建 dist，字幕窗/侧栏/仪表盘内嵌版本一致。保留 0.3.7 的其他未提交改动，未提交 Git。
- 验证：最终构建/TypeScript、23 文件 244 项单元、三站模拟播放器截图/关键帧/原字幕回归、专项真实鼠标拖动/本地图片/双图卡片/320px 边缘预览、原生侧栏和仪表盘浏览器回归均通过。专项注入红色假进度条，截图 PNG 底部像素确认未捕获该控件，页面控件随后恢复；三站均生成截图缩略图，GDC 跨域 iframe 捕获通过。仅 YouTube 错误恢复测试故意产生 HTTP 403 console。已查看截图与明暗布局；证据见 `TESTING.md` 和 `test-results/video-annotations/`。用户当前页面及旧截图文件未被现场修改或复测。

### 0.3.7 · 2026-09-27 · 字幕标注、关键帧与本地截图

- 本轮将 YouTube、Bilibili、GDC Vault 字幕窗扩展为视频标注入口：左侧按视频时间展示标注轨道，点击只滚动列表；文字标注可切回原语言。字幕划词按原句范围保存和高亮，批注插在最后一句后；支持半句、跨句、反向选区、重叠批注及逐条编辑删除。固定工具行提供当前句批注、关键帧和截图，输入框聚焦展开。关键帧/截图按自身精确播放时间存储，在所属句的小时间轴展示，可点击定位并暂停；截图悬停按需读取预览。沿用底部构建版本号。
- 视频记录按稳定视频标识归集，元数据格式升至 4；文字标注保存来源语言及首末句时间与原文，字幕变化时不猜测定位并提示。时间点记录按各语言字幕时间重归属；旧网页文字与元素锚点保持原结构。新记录纳入侧栏、仪表盘检索/统计、JSON/Markdown。侧栏兼顾归一化视频记录与按原网址保存的旧网页标注。
- 截图在按钮触发时读取视频时间并暂停，截取可见视频矩形，恢复原播放状态；图片存于已连接目录的 `media/<页面ID>/<标注ID>.png`，元数据仅存相对路径。无目录、捕获或写入失败均不创建记录；删除时先清理独占图片，失败时保留标注供重试。需要 Chrome 的 `<all_urls>` 截图权限，已更新扩展清单。
- 起始五处版本均为 0.3.6；同步 `package.json`、`package-lock.json` 顶层/根包、`public/manifest.json` 至 0.3.7，重新构建 dist；`dist/manifest.json` 及字幕窗/侧栏构建脚本版本均为 0.3.7。未提交 Git。
- 验证：构建/TypeScript 及 23 文件 244 项单元测试通过；三站模拟浏览器的字幕/关键帧回归通过，专门的隔离浏览器测试覆盖划词、批注、截图文件和 JSON/Markdown、跨语言、权限断开与图片写入失败、明暗主题及 320px。原生侧栏和仪表盘浏览器回归通过。YouTube 测试故意模拟 HTTP 403 的 console 错误，其他新增专项 pageerror=[]；已查看宽屏和窄屏截图。证据见 `TESTING.md` 与 `test-results/video-annotations/`。未在用户当前已登录网页或真实资料文件夹中复测，刷新后的页面实际版本待用户核对。

### 0.3.6 · 2026-09-27 · 顶部删除与展开后保存

- `01a0e14c-2e7b-7ab0-a6c7-7c8458c82bea / composer-header-delete`：按截图将已有标注的删除按钮从底部移到颜色所在顶行，位于关闭按钮前；删除后的下方操作行移除。紧凑输入框不显示保存，点击或输入展开后才显示框内右下角的保存；紧凑状态恢复完整文字宽度，展开状态继续为按钮预留空间。
- 本轮功能仅改src/content.tsx与src/ui.css，扩展现有浮窗浏览器检查。开始五处版本和演进记录均0.3.5，同步package、lock顶层/根包、public manifest并构建0.3.6；dist及三个入口内嵌版本一致。保留同期字幕跨行定位及全部其他未提交工作；字幕验证仍属于0.3.5，不重述为本轮复测。未提交Git。
- 最终类型检查/构建、浮窗7组浏览器检查及diff检查通过，errors=[]。核对新建/空批注旧高亮收起时无保存、点击/输入展开后显示；实际点击保存与顶部删除可持久化，拖动、聚焦、输入法、色板及320px布局正常。已查看紧凑、新版顶部删除和320px紧凑旧高亮截图。初次检查在构建未完成时加载失败，待构建结束后重跑；新增窄屏步骤曾点击段落换行空白处，改为真实文本行坐标后通过，未改产品点击逻辑。
- 证据test-results/annotation-composer/results.json（version=0.3.6）及TESTING.md。本轮未新增单元测试或重跑全量单元、完整侧栏、字幕及译文套件；未核实用户网页版本。重载扩展并刷新网页后应显示0.3.6。

### 0.3.5 · 2026-09-27 · 精简标注浮窗、框内保存与字幕跨行定位

- `01a0e14c-2e7b-7ab0-a6c7-7c8458c82bea / compact-composer-save`：按用户截图移除快捷键提示、查看摘录及取消按钮；确认保存改为仅「保存」，放进输入框内部右下角，层级高于textarea。紧凑与展开状态均可点击，输入右侧预留空间避免遮挡文字，展开时避开右下角缩放手柄。保留快捷键、自动聚焦/展开/拖动、关闭及旧高亮删除。
- 功能仅改content与ui样式；更新现有浏览器断言的保存/关闭入口，译文测试不再等待已移除的摘录节点，仍检查保存的原文和换行。README同步说明。开始时演进记录0.3.3，package、lock顶层/根包、public/dist manifest已为0.3.4；本轮从实际版本递增0.3.5并重建，五处及脚本内嵌版本一致。保留同期全部未提交改动，不推断未记录的0.3.4功能，未提交Git。
- 验证：最终类型检查/构建及diff检查通过；真实0.3.5在隔离Chromium的浮窗6组与译文回归通过，无console/pageerror。核对指定内容已删除、保存按钮在框内右下角且可命中、文字为按钮留空间，紧凑/展开/320px均有效；实际点击保存持久化批注，自动聚焦、拖动、旧高亮编辑和色板检查保留。已查看compact、expanded-dragged与expanded-320截图。未新增单元测试、重跑全量240项/完整45组侧栏或核实用户网页实际版本。证据test-results/annotation-composer/与TESTING.md；重载扩展并刷新后应看到0.3.5。

#### 字幕跨行时间戳

- `01a0dcbe-d938-7081-9668-97a553ac2928 / transcript-hover-line`：用户截图指出两行字幕悬停第二行时，时间戳仍在第一行上方。修改TranscriptParagraphs，记录鼠标X/Y，以getClientRects可见行中距离鼠标Y最近的一行定位；同一行内纵向稳定，跨行后贴着新行上方显示，横向仍随鼠标。行间空隙也选择最近行；无鼠标的键盘聚焦仍采用首个可见行，保留鼠标移入时间戳后点击暂停和滚动重定位。
- 本任务起始五处版本0.3.3，先构建0.3.4（见下方中间构建）；同期浮窗任务推进并构建0.3.5，已确认该产物包含本修正。与该任务协调后不再重复推进版本，合并记录并保留其全部成果与会话补充，未提交Git。
- 收尾时同期任务收到新的标注浮窗请求，继续构建0.3.6。字幕文件自13:40修改后未再变化；本任务核对0.3.6五处版本、content构建标记及pointerY逻辑继承，不把0.3.5逐站浏览器检查描述为0.3.6复测。用户本轮最终应核对v0.3.6。
- 当前0.3.5逐站字幕模拟回归通过：B站和YouTube在宽屏/480/320px测量同句第一行移到第二行时，时间戳纵向位移等于文本行距，按钮底部距悬停行顶部6px；同一行内横移保持高度并居中跟随鼠标。三站定位暂停、键盘、纯背景高亮、底部同排/搜索、语言、设置、SSR/SPA/分P/iframe及错误恢复检查通过。初次并行启动有网页加载/套件截止超时，当时还有同期构建，未确定具体原因；当前产物逐站重跑完成。YouTube一次读取到活跃句刷新前的样式，专项改为等待当前句状态后通过，未改播放器逻辑。仅模拟403预期console，GDC errors=[]。
- 已查看浅色与深色320px跨行悬停截图，时间戳贴近实际悬停行，未新增溢出。证据`test-results/cue-hover-line/`、`test-results/check-cue-hover-line.mjs`及TESTING.md；本轮未新增永久测试、重跑单元/实站，不将本地模拟结果当作用户页面已更新。重载扩展并刷新后核对v0.3.5。

#### 会话补充

- 2026-09-27 · `transcript-search-explanation`：用户截图询问字幕列表底部搜索框功能。只读核对当前 `VideoTranscript.tsx`、`TranscriptParagraphs.tsx` 及既有浏览器检查：输入时在当前选中语言的已加载字幕中，按单条 cue 文本做去首尾空白、不区分大小写的连续子串过滤；命中句按原时间段落展示，无匹配时提示「没有匹配的字幕」。点击段首或单句悬浮时间可定位并暂停；Esc或右侧关闭按钮收起并清空搜索，恢复全部字幕。它不搜索整站视频，也不做跨句、语义或多语言同时搜索。版本源与 dist manifest 均为0.3.5；本轮只读排查，未复测浏览器或核实用户页面实际版本。无插件功能改动，不递增版本、不重建 dist。

### 0.3.4 · 2026-09-27 · 字幕跨行定位中间构建

- 本字幕任务从已核对的0.3.3同步package、lock顶层/根包及public manifest至0.3.4，修改TranscriptParagraphs鼠标Y与实际悬停行定位，类型检查/构建通过并生成0.3.4 dist。尚未交付时同期标注任务接续为0.3.5；本修正最终随0.3.5交付并在该产物验证，不把0.3.4记为单独完成的发布。

### 0.3.3 · 2026-09-27 · 两行划词浮窗与自定义色板

- `01a0e14c-2e7b-7ab0-a6c7-7c8458c82bea / annotation-composer`：按Glasp参考，将划词笔形按钮及悬停二级编辑合并为鼠标松开位置旁的单个浮窗。上排颜色、拖动区域与关闭，下排单行批注；划词后自动聚焦且不滚动，点击输入框或直接打字展开。点击颜色保存高亮和当前批注，Enter保存、Shift+Enter换行、Esc取消；输入法选字不提交。展开后可查看摘录和确认保存，点击旧高亮沿用同一浮窗并保留删除。元素编辑也复用新外观，原文悬停评论预览和元素编辑入口保留。
- 新增设置「划词标注浮窗」，默认粉/黄/绿三色，可自选色、添加/移除至1～8种、恢复默认；验证非空、不同颜色及六位色值。保存后通知已打开页面，偏好保存在本机资料库；修改色板不重写旧高亮，编辑已移除颜色的旧高亮时仍显示其原色。较多颜色在窄屏内横向滚动。自定义色随标注写入JSON，原有五种命名色继续兼容；绘制、元素边框、侧栏、仪表盘和颜色资料页支持自定义色。共享自定义色JSON的接收方需0.3.3或更新版本，已在README说明。
- 保留Floating拖动、视口边界及动画，按新选择重新聚焦；处理聚焦后划词尾随click误关浮窗的时序。输入展开后重新限制边界，拖动后输入不跳回原位。截图发现320px工具按钮覆盖关闭按钮，修正浮窗层级并检验实际命中目标；未修改字幕源码。
- 开始Progression与五处版本均0.3.1；同期字幕任务推进并记录0.3.2，本轮此前在0.3.2完成中间构建与验证。收尾重新读取最新演进记录，保留同期全部段落，将本轮最终交付递增至0.3.3并重建；package、lock顶层/根包、public/dist manifest一致，content/sidepanel/dashboard内嵌0.3.3。本次整包保留所有既有未提交工作，未运行Unity/Luban，未提交Git。
- 本轮240项单元（22文件）通过，新增2项覆盖自定义色JSON往返、非法CSS与重复色板拒绝、默认色板及已移除上次颜色的回退。最终0.3.3构建含类型检查通过；Chromium153真实dist新浮窗6组专项、原生侧栏45组完整检查通过，errors=[]。覆盖真实划词、自动聚焦、展开、输入法、换行/保存、拖动、旧高亮编辑不重复、1/8色与自定义色持久化/实时更新/实际绘制、颜色资料页、窄屏，以及元素嵌套、重新绑定、删除、显隐、SPA、文件同步和设置。译文摘录专项在0.3.2中间产物通过，中英原文关联和换行保持；之后本任务仅调整设置/侧栏说明及最终版本。
- 旧浏览器断言已适配无笔按钮、自动聚焦后的Selection变化和颜色点击保存。一次并行运行元素悬停预览超时，同版单独重跑和最终0.3.3完整侧栏均通过，未据此改动悬停逻辑。已查看紧凑、展开拖动、320px、设置及原有窄屏截图；证据`test-results/annotation-composer/`、`test-results/native-sidepanel-results.json`和TESTING.md。使用隔离合成网页，没有核实用户知乎页面的实际版本；重新加载dist扩展并刷新网页后侧栏底部应显示版本0.3.3。

### 0.3.2 · 2026-09-27 · 纯背景高亮与底部工具栏

- `01a0dcbe-d938-7081-9668-97a553ac2928 / transcript-background-footer`：用户先要求去除字幕高亮边框和下划线，工作中追加将语言/搜索移至底部；合并交付本版。播放句浅蓝底、悬停句暖色底，同句兼具两种状态时加深蓝底；去掉文字的边框阴影、下划线及句子键盘焦点轮廓，焦点仍以背景色提示，明暗主题分别配色。
- 工具栏移入footer，依次为来源问号、语言选择、搜索、版本号；默认语言框至多112px，搜索展开时缩至72px并在同排显示输入框，窄屏继续按可用宽度收缩。搜索仍自动聚焦，Esc/关闭清除过滤；收起面板时隐藏语言和搜索，问号与版本仍显示。保留来源弹窗、句间留白、横向跟随时间戳、原播放和点击暂停行为。
- 起始五处版本均0.3.1，package、lock顶层/根包、public/dist manifest同步0.3.2。先完成纯背景中间构建，随后合入本轮追加的底部布局并重新构建同版；尚未把中间构建单独交付。最终类型检查/构建和diff检查通过。功能仅改VideoTranscript及字幕CSS，保留工作树其他现有修改；本次整包构建包含它们，不把其他任务的修改归为本轮成果，未提交Git。
- 三站真实dist模拟浏览器检查通过，覆盖无边框/无下划线的不同句和同句高亮、键盘焦点背景、三态颜色区分、播放高亮前进、时间戳跟随/暂停；宽屏/480/320px检查语言、搜索、问号、版本同排，搜索输入宽度至少40px、自动聚焦、过滤/Esc恢复、来源弹窗关闭和折叠后版本保留。原设置/语言/搜索/SSR/SPA/分P/iframe/错误恢复回归保留。仅刻意模拟YouTube403有预期console，GDC errors=[]。
- 已查看浅色叠加纯底色及B站/YouTube320px展开搜索截图，面板和工具栏无新增横向溢出。证据`test-results/cue-background/`、`test-results/check-cue-background.mjs`及`TESTING.md`。本轮为界面调整，未新增永久测试或重跑单元/实站；用户截图仍v0.3.1，重载扩展并刷新后应看到v0.3.2。

### 0.3.1 · 2026-09-27 · 独立播放/悬停高亮与跟随时间戳

- `01a0dcbe-d938-7081-9668-97a553ac2928 / transcript-hover-highlights`：用户要求播放句和悬停句高亮同时存在、悬停更明显、无标点字幕间增加空隙，并让时间戳只横向跟随鼠标。确认原.active背景覆盖.hovered背景；本轮播放句采用蓝色背景和下划线，悬停句采用暖色背景和边框，同一句兼有两种状态时保留蓝底/下划线与暖色边框。明暗主题分别配色；沿用现有播放器时间跟踪，不改字幕来源。
- 每句增加0.45em视觉间距和少量内边距，行高由1.7改1.9；不向原字幕插入标点或重写文本。时间戳水平中心跟随鼠标X，纵向由该句首个可见行确定，鼠标跨该句内部换行时保持高度；视口边缘限制位置。键盘仍按句首定位，浮层保持可点击跳转暂停，滚动时重新定位，Esc关闭。
- 起始版本源/构建五处均0.3.0；同步package、lock顶层/根包、public manifest到0.3.1并重新构建dist，网页脚本嵌入v0.3.1。功能仅修改TranscriptParagraphs与字幕CSS；保留所有既有未提交工作，未提交Git。
- 验证：最终构建/类型检查、既有17项分段及加载单元、diff空白检查通过。临时检查脚本扩展原三站完整模拟回归，验证不同句双高亮、同句样式叠加、播放时高亮前进、句间距、时间戳水平居中跟随/纵向稳定、跨行、移至浮层仍可点击、真实媒体定位暂停、宽屏/480/320px。原语言、搜索、设置持久化、SSR、SPA/分P/iframe换绑、错误重试通过。GDC初次专项只等待某个瞬时句号而超时，改为验证播放高亮继续前进后通过；未据此改动播放器。仅刻意模拟YouTube403有预期console，GDC errors=[]。
- 已查看浅色不同句/同句叠加、深色同句/320px截图，面板无新增横向溢出；证据`test-results/cue-highlights/`、`test-results/check-cue-highlights.mjs`及`TESTING.md`。本轮为隔离浏览器合成网站验证，没有访问用户登录页或重跑实站；未新增永久单元测试或重跑全量238项。重新加载扩展并刷新页面后底部应显示v0.3.1。

### 0.3.0 · 2026-09-27 · 可配置字幕分段与单句时间戳

- `01a0dcbe-d938-7081-9668-97a553ac2928 / transcript-paragraphs`：按用户要求从0.2.53升级到0.3.0，继续使用未正式发布的0.x版本。字幕按起点所属固定时间区间分段，默认0–30、30–60秒；每段左侧显示首句实际时间，跨边界的原字幕完整保留，不重写文字或推算不存在的句子时间。每条原生字幕仍是独立可悬停的句子，三站复用相同组件。
- 设置页新增“视频字幕 / 每段时长（秒）”，可保存1–600的整数秒，默认30。仅保存本地显示偏好，已打开的视频面板即时重新分段；监听先于初次读取安装，以修订号防止迟到旧值覆盖新设置。修改分段不重新请求字幕，现有搜索、语言、来源问号及构建版本页脚保留。
- 每句悬停或键盘聚焦时，在对应可见文本行上方显示可点击时间戳；浏览器顶层弹窗避免面板裁切，鼠标移到时间戳仍保持显示，点击沿用定位后暂停。段首时间也可点击；支持Esc关闭、Enter/空格进入时间戳，滚动和窄屏下重新定位或关闭。浏览器测试发现聚焦导致滚动会过早隐藏时间戳，本轮已修正并回归。
- 起始五处版本均0.2.53；package、lock顶层/根包、public/dist manifest同步0.3.0并重建dist，字幕页脚继续嵌入当前网页脚本的构建版本。新增分段/设置/段落组件及5项边界和存储竞争测试，原有加载测试增加storage模拟，两套浏览器回归接入共用交互检查；保留其他未提交修改，未提交Git。
- 验证：本轮全量22文件238项单元通过；后续悬浮时间戳滚动调整后的最终构建含类型检查通过，分段与加载17项单元复测通过。最终dist三站模拟回归通过，覆盖30秒默认分组、真实设置页保存15/60秒即时更新及持久化、无效输入拒绝、逐句时间戳和真实媒体跳转暂停、键盘及900/480/320px；同时通过原生来源、语言、搜索、SPA/分P/iframe替换、B站SSR和错误重试。仅刻意模拟YouTube403的预期console，GDC errors=[]。已查看最终B站悬停、YouTube320px及GDC/设置页截图，面板与弹窗无新增横向溢出。
- 证据：`TESTING.md`、`tests/transcript-layout.test.ts`、`tests/transcript-paragraphs-fixture.mjs`、`test-results/transcript-paragraphs/`。本轮使用隔离浏览器及合成网站字幕，不重试实站机器人限制或操作用户登录态，也不把本轮UI验证当作此前用户环境加载问题的确认。重载扩展并刷新网页后底部应显示v0.3.0。

## 0.2 系列：稳定身份、资料库与标注扩展

### 0.2.53 · 2026-09-27 · 字幕面板紧凑布局

- `01a0dcbe-d938-7081-9668-97a553ac2928 / compact-transcript-ui`：按截图调整三站共用面板。语言选择框默认至多136px；搜索默认只显示放大镜，与语言同排，点击展开并聚焦输入框，展开时语言框收至104px；关闭按钮或Esc收起并清空过滤。长语言名可在下拉列表或悬停标题查看。
- 移除“点击字幕跳转并暂停”常驻说明及左下平台来源标签；来源入口改为左下问号，与右侧v版本号同排，去掉版本前的LocalMark文字。问号打开小弹窗，保留原来源和文件/视频详情；支持关闭按钮、Esc、点击外部关闭。弹窗使用浏览器顶层popover并按视口定位，避免被面板裁切；明暗主题一致。逐条字幕的点击跳转暂停及来源获取逻辑保持原行为。
- 起始package、lock顶层/根包、public/dist manifest均0.2.52；本轮用户截图为0.2.51，不能把本地版本视作用户当前网页版本。同步版本源至0.2.53并重建dist，字幕页脚保持构建时嵌入版本。修改共用Icon、字幕组件/CSS和两站/GDC原有浏览器回归的搜索打开步骤；保留其他未提交工作，未提交Git。
- 验证：类型检查/构建通过，既有加载生命周期12项测试通过；真实dist在隔离Chromium模拟三站的完整字幕回归通过（读取/语言/搜索/暂停/SPA/分P/iframe/SSR/错误恢复）。临时界面检查覆盖1400/480/320px，语言与搜索展开后同排、输入自动聚焦、Esc清除过滤、问号弹窗位置及外部关闭、页脚只显示版本；面板及弹窗无新增横向溢出。已查看浅色默认、320px搜索和明暗弹窗截图。仅刻意模拟YouTube403有预期console，GDC无pageerror；未重跑全量233项单元或未登录实站。
- 证据：`TESTING.md`、`test-results/compact-transcript/`、`test-results/check-compact-panel.mjs`。用户重新加载扩展、刷新网页后字幕面板右下角应只显示v0.2.53；前轮用户环境持续加载的触发条件未因本轮视觉调整而宣称已确认。

### 0.2.52 · 2026-09-27 · 字幕持续加载与通信诊断

- `01a0dcbe-d938-7081-9668-97a553ac2928 / three-platform-loading`：用户报告B站、YouTube、GDC Vault都持续显示加载，并确认Chrome刷新后仍然如此；未提供可核实的当前页面版本。截图中的广告/跟踪请求被拦截、COLS日志超时及无明确扩展调用栈的连接错误，不足以证明字幕请求失败的具体原因。CUA仅列出空的应用内浏览器，未连接或操作用户现有Chrome。
- 确认代码缺陷：共用runtime消息和executeScript等待没有截止时间；原生字幕通知会重复发起请求、作废慢请求结果。Chrome154.0.8037.58隔离故障注入中，900ms读取/300ms通知条件下，旧0.2.51四秒发起13次读取且0条字幕、仍busy；修复后同条件4次读取、字幕已显示、busy=false。这是确定的代码复现，不将合成通知等同于用户实站的具体触发条件。
- 合并原生通知，同一面板只保留一次进行中的读取和一次后续刷新；后台刷新保留已有字幕，用户在刷新期间选择语言或重试会排队而不丢失。后台连通检查6秒超时并比对网页构建版本；双站页面读取15秒、GDC页面/iframe读取各5秒，保留GDC文件原有60秒超时并新增外层90秒截止；轮询/跳转也有消息截止。区分后台未响应、页面脚本未返回、内嵌播放器未响应和版本不符，并开放重试；迟到结果不覆盖超时后的状态。立即尝试注入仍由原读取函数核对网站/文档/视频身份，不修改字幕来源和B站SSR保护。
- 初始五处版本0.2.51，package、lock顶层/根包、public/dist manifest同步0.2.52并重建，页面/侧栏内嵌版本一致。最终构建/类型检查与233项测试通过（新增12项加载生命周期测试）。三站真实dist模拟回归及Chrome故障注入验证超时后结束busy、显示对应原因、恢复后点击重试成功；原语言、搜索、时间戳暂停、SPA、分P/iframe替换、窄屏及SSR保护通过。仅双站套件刻意模拟403产生预期console，其他专项无pageerror。
- 本轮0.2.51与0.2.52均在独立Chrome154实站打开用户给定GDC视频，英/中各585条，点击32.665秒并暂停，pageerror为空；未复现三站同时永久卡住，也未访问用户登录态或继续处理YouTube机器人限制。已查看新版超时状态截图。随后补充用户选语言排队逻辑，由最终单元和三站模拟浏览器回归覆盖；未再次重复实站。证据：`tests/transcript-loading.test.ts`、`test-results/transcript-channel-baseline.json`/`transcript-channel-fixed.json`、`test-results/gdcvault/chrome154-results.json`、`TESTING.md`。
- 保留上一轮GDC功能和其他任务记录，未提交Git。交付的是已复现卡住机制的修复及可诊断错误处理，不能据此宣称用户现场全部恢复；重新加载`D:/AI/LocalMark/dist`扩展并刷新网页后应显示v0.2.52，若仍失败以面板具体原因继续定位。

### 0.2.51 · 2026-09-27 · GDC Vault 字幕列表

- `01a0dcbe-d938-7081-9668-97a553ac2928 / gdcvault-transcript-panel`：用户要求在GDC Vault右侧Session Name上方增加与B站/YouTube相同的字幕列表，并补充1034161/Game-Art-Career-Fireside-with链接。确认页面#player .right_column中的.player-info位置，以及gdcvault.blazestreaming.com跨域Video.js播放器；视频ID92bc57d5ff95436ba82bb22700bc3a70，原生HLS清单提供English、Spanish、Chinese (Simplified)、Japanese。
- 复用字幕面板、搜索、逐行时间戳、折叠、当前句提示和来源/内嵌版本。读取实际播放器currentSource或原生track文件地址，不拼造媒体ID；HLS只读取字幕rendition及其完整WebVTT分片，处理时间映射、分片重复句、多行文字及VTT标签，按纯文本呈现。有限并发、会话内缓存与超时；无字幕、HTTP/权限/网络、空/坏格式、未就绪或不支持的清单显示具体原因。暂不支持直播/未完成字幕清单、加密/字节范围/时间轴不连续的字幕清单及其他旧嵌入播放器。
- 后台绑定当前顶层文档、明确嵌入URL与播放器documentId，读取结束前再次核对页面/视频源；时间轮询和点击通过目标iframe执行，跳转后再次暂停。支持跟随原生字幕语言变化、列表独立选语言、重新加载后重新绑定；拒绝向旧文档/已换源播放器跳转。沿用现有scripting和host权限，无新增权限、无GDC全站fetch/XHR拦截；未加入字幕持久化或共享同步。
- 起始五处版本均0.2.50；同步package、lock含根包、public/dist manifest到0.2.51并构建，content/sidepanel/dashboard内嵌版本一致。最终类型检查/构建、221项单元测试通过（新增10项GDC测试）；GDC跨域iframe专项通过，覆盖60句完整读取/去重、原生语言与切换、纯文本、搜索、当前句、真实媒体5秒暂停、错误重试、旧iframe拒绝与重新绑定、SPA和900/480/320px。首轮专项遇到测试在iframe移除瞬间读取已脱离frame，调整测试等待新frame后通过；同时补充播放器失效的中文提示。
- 用户给定真实视频：英/中各306个WebVTT分片合并为585条，中文文件文本与播放器来源一致；点击第9句跳到32.665秒并保持paused=true，原生当前句起点32.6317秒，相差约33毫秒。最终实站pageerror为空；已查看宽屏和320px截图，面板自身无横向溢出。网站在480/320px原有页面宽744px，隐藏面板仍744px，未将其误判为本功能新增问题。证据`test-results/gdcvault/`、`test-results/gdcvault-regression/`及`TESTING.md`。
- B站/YouTube既有字幕回归通过，含B站SSR初始化保护；唯一console为刻意模拟YouTube403。未重跑无关仪表盘或45项侧栏套件，也未重新处理YouTube机器人限制。保留其他任务在0.2.50的会话补充，未提交Git；用户需重载`D:/AI/LocalMark/dist`扩展并刷新GDC Vault页面，确认面板底部v0.2.51。

### 0.2.50 · 2026-09-26 · Bilibili 页面初始化冲突修复

- `01a0dcbe-d938-7081-9668-97a553ac2928 / bilibili-page-hydration-fix`：用户截图v0.2.49显示头像、推荐封面停在灰色占位，评论区空白，控制台有toLowerCase/$scopedSlots异常；关闭插件后恢复。使用此前提供的BV1VxhU6BEKq，在全新未登录Chromium153中对照无扩展、旧版扩展及修复版，不读取用户登录态。
- 实站复现旧版toLowerCase异常，来自与截图相同的B站video.05af4e80b6081ba56c1b5b943d4c8e621df3f875.js；调用栈是Vue SSR hydration。旧版约1.07秒插入面板时#app仍有data-server-rendered=true、Vue尚未挂载，之后页面初始化中断。无扩展时Vue正常挂载；旧版只有5个img元素、3个完成加载，对照及修复后均为31个、27个完成加载。此数量是本次采样，不等同于所有图片都加载成功。$scopedSlots对应同一Vue运行时后续组件prepatch链，本轮未单独复现该第二条异常；COLS日志请求超时在无扩展对照也出现，不归因于字幕功能。
- 修复仅调整B站字幕宿主插入时机：候选容器仍位于data-server-rendered祖先内时保持原DOM不动，等待Vue接管后再插入；同样保护页面根节点替换。没有用固定延迟推测初始化结束，保留原字幕位置和原生响应监听。此前静态DOM字幕测试未覆盖SSR初始化竞争，已补回归。
- 最终0.2.50构建/类型检查及211项单元测试通过；真实dist字幕浏览器回归通过，新增文档load结束后仍待初始化时不插入/原子树保持完整，以及替换SSR根节点后等待并恢复单个面板。两站既有语言、60行、搜索、安全纯文本、真实媒体定位暂停、分P/SPA、错误恢复及900/480/320px通过，只有刻意模拟403的预期console。本轮未重跑无关仪表盘或原有45项侧栏套件。
- 修复后实站Vue约4.05秒完成挂载、面板约4.69秒出现，pageerror为空；已查看旧版与修复后截图，推荐封面和评论区由空白恢复。证据：`test-results/bili-hydration/`下without-extension/with-extension/fixed-extension JSON和截图、`tests/video-transcript-browser.mjs`、`TESTING.md`。这证明同一实站问题在隔离环境已复现并修复，不替代用户当前登录页复核，也没有重试YouTube机器人限制。
- 开始五处版本及演进记录均为0.2.49；package/lock顶层及根包/public/dist manifest同步0.2.50，页面脚本内嵌版本一致。保留此前未提交修改，未提交Git；重新加载`D:/AI/LocalMark/dist`扩展并刷新B站页面后应显示v0.2.50，旧的已中断页面必须刷新才能重新初始化。

#### 会话补充

- 2026-09-27 · `01a0e0a8-3931-7850-9dc8-99847aca9405 / feishu-sync-execution-plan`：用户要求明确以飞书替换 Git 数据同步的通信、存储和两端职责。只读核对 model/db/background/sync/sync-state/video-transcript/element-model，并查阅飞书官方 Bitable v1、应用令牌与 OAuth 文档；建议保留本地 IndexedDB、锚点恢复和渲染，新增 HTTPS 同步服务，使用应用身份读写同租户专用多维表格，用户登录与资料库成员权限单独校验。规划网页、标注、分类标签表和按需字幕附件；逐条稳定 ID、持久化待上传队列、幂等操作、服务端版本/变更游标、删除墓碑及冲突提示均待实现。首版写入统一经过同步服务，飞书表格用于浏览筛选统计；原生表格直接编辑业务字段的双向同步需另做入口与冲突策略，不能当作自动具备。
- 当前视频字幕获取和跳转未进入 Library 持久化模型，时间段批注与可选字幕归档必须先补模型和保存入口，不能仅接存储 API 就宣称已有视频标注同步。五处版本均为0.2.50；本轮无插件功能改动，不升版、不构建、不运行测试，不操作飞书业务数据。以上为未实施方案，仅维护项目演进和当前 Vault 工作区集中对话日志。

- 2026-09-27 · `01a0e0a8-3931-7850-9dc8-99847aca9405 / direct-database-vs-feishu`：用户质疑已有同步服务后继续用飞书存储的必要性。修正上一轮建议：若目标仅为LocalMark多设备自动同步，优先采用LocalMark经HTTPS服务访问服务端数据库；飞书的额外价值在现成资料管理界面、分享协作、组织登录及可配置工作流，均不自动解决插件同步或网页/视频渲染。上一轮首版只读表格还限制了协作编辑收益，不应为尚未要求的生态集成增加存储适配。后续可按需将精选资料单向发布到飞书，保留数据库为主存储；此为建议调整，用户尚未要求实施。五处版本仍一致为0.2.50；无插件功能改动，不升版、不构建、不部署，仅维护演进与集中日志。

- 2026-09-27 · `01a0e0a8-3931-7850-9dc8-99847aca9405 / self-hosted-sharing-comments`：用户澄清飞书源于现有办公环境，实际需要分享链接与评论；若自建服务能覆盖可不依赖飞书。将建议范围明确为LocalMark插件加自建网页端/后端/数据库：自动同步、生成可撤销的分享链接、网页端查看摘录和标注、按整页或标注回复评论、查看/评论权限及身份识别。同事查看和评论无需安装插件；飞书可仅作为普通链接传递渠道，无需API，站内评论不会自动成为飞书评论。完整原网页高亮仍需扩展或另行保存内容后在自建阅读页渲染，视频播放器嵌入和定位需按来源支持情况处理。仅需求与方案澄清，尚未实施；五处版本均为0.2.50，无插件功能改动，不升版、不构建、不部署。

- 2026-09-27 · `01a0e0a8-3931-7850-9dc8-99847aca9405 / chrome-extension-collaboration-scope`：用户明确可假设所有成员均使用Chrome且安装LocalMark。将方案收敛为扩展承担原网页/视频上的共享标注与评论界面，自建后端及数据库承担账号、权限、同步和讨论；仅保留轻量HTTPS分享入口，无需优先开发独立全文阅读站。分享链接由扩展解析，经服务端校验权限后打开原URL并定位标注/受支持视频时间段，分享入口本身不等于授权；个人与团队标注分开显示，默认不公开个人库。仍需所有成员部署支持协作的扩展版本并登录，原站访问权限与内容变化不会因安装扩展消失。视频持久化批注和分享定位均为待开发能力；五处版本一致0.2.50，本轮无插件功能改动、不升版、不构建、不部署。

### 0.2.49 · 2026-09-26 · 改用播放器原生字幕来源

- `01a0dcbe-d938-7081-9668-97a553ac2928 / native-transcript-source-fix`：用户提供v0.2.48实站截图，Bilibili列表出现与游戏设计视频无关的“帕尼尼”内容；YouTube原生内容转文字可显示，插件仍HTTP400。由此明确旧版模拟成功不能证明实站成功，也不能将用户YouTube失败解释为机器人限制。
- 静态确认旧版Bilibili经view→独立/x/player/v2→subtitle_url读取文件，并默认选中文，未校验返回视频身份；插件未生成/改写字幕。公开API核对目标BV1VxhU6BEKq的AID=117332164744919、P1 CID=42197713680、P2 CID=42216260147。未拿到用户登录态的错误字幕响应，无法确认“帕尼尼”文件的确切来源或断言是防爬伪数据。YouTube旧版自行拼get_transcript请求，DOM只作即时回退，没有监听稍后打开文稿，属于已确认的实现缺陷。
- 新增document_start MAIN字幕监听脚本，只复制两站原生字幕相关fetch/XHR响应，不改写请求/响应、不采集cookie。Bilibili不再独立请求未签名字幕元数据接口；仅接受当前播放器原生响应并核对BV/AID/CID、分P及请求/响应身份，跟随实际字幕文件或菜单选中语言；可从该响应提供的已核验URL加载其他语言。新增“字幕来源”显示视频/分P/CID/字幕ID和文件路径，标识不符明确拒绝。
- YouTube移除插件自行构造的内容转文字请求，读取网站自身文稿响应或DOM；需要时点击网页自身“内容转文字”入口，语言切换经原生菜单进行，入口结构不支持时明确提示在原生面板选择。监听原生文稿出现及变化，覆盖先报错、用户后打开文稿的自动恢复；旧视频响应与DOM不复用。保留时间戳跳转暂停、搜索及主题/窄屏布局。
- 开始五处版本和演进记录均为0.2.48；同步至0.2.49并构建新增dist/video-native.js，页面/侧栏版本仍为构建内嵌。最终211项单元测试（字幕14项）通过；真实dist隔离浏览器模拟网站自身XHR元数据和fetch文稿流程通过，测试禁止插件直接请求未签名B站端点/缺少网站上下文的YouTube请求。覆盖原生默认English、切回已缓存语言、语言菜单、错误后在原生面板恢复而无需插件重试、60行/搜索/纯文本、真实媒体5秒暂停、SPA迟到响应、分P和900/480/320px。已查看宽屏/窄屏截图；仅刻意模拟403的预期网络console，无未捕获异常。本轮未重跑上一版45项原生侧栏回归。
- CUA浏览器连接返回Codex auth token is unavailable，未访问用户现有登录页面，也未复制登录凭据或继续尝试机器人限制。当前验证证明本地实现和模拟回归通过，不证明用户实站已解决；需重新加载扩展并刷新两站页面，核对v0.2.49后复核实际字幕。保留前轮未提交修改，未提交Git。依据：`TESTING.md`、`tests/video-transcript.test.ts`、`tests/video-native-fixture.mjs`、`tests/video-transcript-browser.mjs`。

### 0.2.48 · 2026-09-26 · Bilibili 与 YouTube 字幕列表

- `01a0dcbe-d938-7081-9668-97a553ac2928 / video-transcript-panel`：根据四张截图，在 Bilibili UP 主信息下、弹幕列表前，以及 YouTube 推荐栏顶部加入字幕面板。提供语言切换、搜索、折叠、当前字幕提示、逐条时间戳；点击字幕定位并暂停，页面与字幕面板均保留构建时写入的版本号。使用独立 Shadow DOM 适配明暗主题，字幕文本按纯文本显示。
- 来源：YouTube 读取页面提供的内容转文字入口及语言续接参数，调用同站内容转文字服务，也支持已展开原生文稿的读取回退；Bilibili 按当前视频和分 P 获取播放器字幕选项及其字幕文件。只读取网站已有字幕，不执行语音识别。无字幕、需要登录、HTTP 错误、超时、网络/跨域阻断、空或不支持的格式均显示原因与重试入口。
- SPA 切视频和分 P 会卸载旧列表、重新获取，丢弃晚到的旧请求；离开视频页后移除面板。浏览器实测发现 MessageSender.url 会保留文档旧地址，已改为后台验证来源域名和文档、页面主环境验证当前视频，避免换 P 被误拒绝。字幕请求不进入本地文件同步队列。
- 开始时演进记录、package、lock 顶层及根包、public/dist manifest 均为 0.2.47；同步递增至 0.2.48 并重建 dist。最终类型检查/构建通过，210 项单元测试通过（新增13项字幕/来源测试）；两站模拟响应的真实 dist 浏览器检查通过，包括60行字幕、语言切换、搜索、纯文本防注入、真实媒体 seek/pause、重试、分 P、SPA晚到响应、离开页面及900/480/320px无横向溢出。已查看浅色/深色宽屏及320px截图；仅有刻意模拟 HTTP403 时的预期网络 console，未捕获异常为空。原有45项侧栏/文字与元素标注浏览器回归通过。
- 实站边界：已用用户链接确认两个真实页面的插入位置；隔离未登录浏览器中 Bilibili API 返回根级 need_login_subtitle=true，YouTube 原生内容转文字也返回 HTTP400/FAILED_PRECONDITION，并提示登录验证。开发时由此修正 Bilibili 登录原因字段、补充网站错误详情。用户明确表示机器人限制由其测试，后续停止这部分实站排查；不声称已登录状态下两站字幕获取已实测成功。最终错误文案经模拟数据验证，实站早期截图是中间构建的证据。
- 依据：`TESTING.md`、`tests/video-transcript.test.ts`、`tests/video-transcript-browser.mjs`、`test-results/video-transcript/`、`test-results/native-sidepanel-results.json`。未提交 Git。重新加载 `D:/AI/LocalMark/dist` 扩展并刷新视频页后，字幕面板与侧栏底部应显示 v0.2.48；用户实际网页版本尚未核实。

### 0.2.47 · 2026-09-22 · 创建日期与统计同行

- `01a0c89e-b7bf-7b62-9b3e-bba7edb46dba / shared-card-created-date`：按用户明确调整，卡片改用createdAt，只显示YYYY-MM-DD，移除“更新”前缀，悬停显示完整创建时间。有高亮/批注时，将日期放到统计右侧同一行并对齐文字基线，取消日期独占的下一行；无统计时保留右对齐日期。所有共用PageCard入口同步，未更改最近修改排序或保存数据。
- 开始演进记录和五处版本均为0.2.46；同步递增至0.2.47并重建dist，content/dashboard/sidepanel内嵌版本一致。类型检查、构建及既有7组分类/卡片浏览器回归通过。日期专项使用createdAt与updatedAt相差10天的样本核对实际存储字段，覆盖229张网页卡、191个分组、分类/标签关联卡、侧栏两页及刷新/点击日期打开详情。
- 隔离Chromium153.0.8010.12验证1920/900/720/480/320px创建日期与统计同行、无前缀、无重叠及横向溢出；Asia/Shanghai跨UTC日期显示正确。已查看宽屏仪表盘和320px侧栏截图，console/page错误为空。未新增永久测试或重跑无关单元套件。依据：`TESTING.md`、`test-results/card-created-date-results.json`及`test-results/catalog-results.json`。
- 保留上一轮改动与记录，未提交Git。用户提供的局部截图未显示版本号；本轮本地构建为0.2.47，重新加载扩展并刷新网页/仪表盘后应看到v0.2.47，尚未核实用户窗口更新状态。

#### 会话补充

- 2026-09-23 · `01a0cd86-6daa-73d2-9087-a2ceab4d7aa4 / edge-unpacked-install-check`：询问本项目能否直接作为 Edge 扩展安装。静态核对 package.json、package-lock.json 顶层及根包、public/manifest.json、dist/manifest.json 均为0.2.47；Manifest V3 引用的后台脚本、内容脚本、样式、设置页、侧栏和图标均存在。新版 Chromium Edge 可通过 edge://extensions 的开发人员模式加载 D:/AI/LocalMark/dist，无需另行运行 Node；安装后刷新网页，底部应显示0.2.47。本轮未在 Edge 实际安装或验证功能，不把既有 Chrome/Chromium 测试等同于 Edge 实测。README仍写0.2.43，属于说明版本滞后，本轮按实际版本源和产物回答。无插件功能改动，不递增版本、不重建dist，保留现有工作区修改。

- 2026-09-23 · `01a0cd87-49eb-77b0-a4a4-2686bad0c452 / webcollection-taxonomy-review`：用户询问 Vault `_WebCollection` 分类是否可以整合。只读盘点正式 data 中246条网页、27个主分类、79个标签；另有根目录97份Markdown和102份冲突备份文件，未重复计入网页数。主分类中9类仅1条、杂谈为空；前端设计99条、游戏设计57条；32个标签仅用于1条，涌现标签未使用。结合标题、标签和网页评论判断主要问题为主题、内容形式和用途混用，分类说明均为空；建议收拢为游戏设计与分析、游戏开发、发行与行业、视觉与交互、AI与软件、知识管理、文化与阅读七类，保留未分类，访谈/复盘/工具/资料库改为跨类标签；工具与其他边界条目按实际内容逐条分流，方案尚未实施。
- 本轮核对源码确认分类关联以categoryId/tagIds为准，名称为导出缓存，现有分类/标签管理支持合并并标记JSON与Markdown待同步；后续整理应使用这些关联机制，不能只移动Markdown。246条网页无重复ID或完全相同URL，分类ID全部可解析且与名称一致；未据此判断近似链接是否重复。未修改、移动或删除收藏数据，未浏览器实测；package、lock顶层及根包、public/dist manifest五处均为0.2.47。无插件功能改动，不升版、不构建、不运行测试，仅维护演进及集中对话日志，保留现有未提交改动。

### 0.2.46 · 2026-09-22 · 通用网页卡片显示日期

- `01a0c89e-b7bf-7b62-9b3e-bba7edb46dba / shared-card-date`：根据截图反馈，在共用PageCard右下角增加低强调的“更新 YYYY-MM-DD”。使用网页已有updatedAt，按浏览器本地时区展示，悬停显示完整最近修改时间，与最近修改排序口径一致；独立置于评论和统计下方，不挤占标题、标签或评分。无评论/高亮时仍显示日期，覆盖资料库网页、分组信息卡、分类/标签关联网页及侧栏最近网页/标签页。
- 开始时演进记录和五处版本均为0.2.45；本轮同步package、lock含根包、public/dist manifest至0.2.46并重建dist，content/dashboard/sidepanel继续嵌入构建版本。未改变存储数据及排序逻辑，未提交Git。
- 验证：TypeScript及构建通过，既有分类/共享卡片7组浏览器回归通过。隔离Chromium153.0.8010.12加载真实0.2.46产物，日期专项覆盖229张网页卡、191个分组、两类关联网页、侧栏两页、刷新及点击日期打开详情；Asia/Shanghai跨UTC日期样本显示正确。1920/900/720/480/320px无日期重叠或横向溢出，已查看1920px、320px仪表盘及320px侧栏截图；console/page错误为空。未新增永久测试或重跑无关单元套件。
- 临时专项末尾首次误要求未连接网页的侧栏版本也带v前缀，修正为校验现有footer-version文本后通过，产品未为此更改。依据：`TESTING.md`、`test-results/card-date-results.json`、`test-results/catalog-results.json`。用户截图为v0.2.45；重新加载扩展并刷新网页/仪表盘后应显示v0.2.46，用户实际页面尚待更新确认。

### 0.2.45 · 2026-09-22 · 长文双语标注性能修复

- `01a0c81f-a61f-7490-add8-f71e7db316ed / cozy-annotation-performance-fix`：承接上一轮只读排查，用户要求修复划选、保存高亮和评论时的卡顿。将capture和splitRange的范围边界改为按DOM顺序二分查找；splitRange每个文字节点仅设置一次Range端点，去除逐字符DOM比较和端点修改。保留空白归一化、元素边界选择、原文/译文分离以及重复文本消歧规则。
- Painter缓存未变化的锚点及摘录排版，新增/重绑定仅定位受影响的标注，删除释放对应缓存、改色复用Range。内容脚本按实际绘制字段比较快照，评论、标签和同步状态变化不重画；保存返回和后续同步快照不再引发重复全量恢复。原页面DOM或属性变化时立即使缓存失效，再沿用250ms合并恢复，保留译文显隐/替换、原文变动、元素复用和SPA切换行为。未改JSON格式或用户原始存档。
- 使用上一轮相同固定快照（27条标注、44个译文片段、85,769字符原文索引）和隔离Chromium153.0.8010.12测量：全量恢复首次3,896→110.7ms，后续中位6,363.9→17.8ms；四段双语划选中位291.3→24.6ms，普通100字符划选125.3→24.1ms；完整恢复的Range.comparePoint调用7,557,958→4,227次。缓存下纯评论更新的Painter调用中位0.2ms，但真实页面会直接跳过重画，不将此值冒充完整保存/文件同步耗时。27条均恢复，译文由快照重建且外部脚本/资源被屏蔽，数值不是用户当前标签页实测。
- 验证：最终功能代码升版前`npm test`197项通过（新增6项覆盖所有DOM端点组合与旧线性定义等价、长文DOM调用次数上限、增删/改色/改评论缓存和动态内容失效）；随后0.2.45构建含TypeScript通过。真实dist的翻译回归通过，新增检查确认实际编辑评论及同步通知后Highlight对象和Range均不替换，并覆盖原文/双语切换、译文移除/重插/改写、刷新、摘录换行和窄屏。原生侧栏/元素45组既有回归通过，报告errors为空。未重跑无关仪表盘套件。
- 依据：`TESTING.md`、`tests/anchors-performance.test.ts`、`tests/translation-browser.mjs`及已忽略的`test-results/performance-diagnosis/bilingual-fixed-report.json`和`native-sidepanel-results.json`。开始五处版本及演进记录均为0.2.44，递增并同步package、lock含根包、public/dist manifest至0.2.45；content/sidepanel/dashboard均嵌入0.2.45。保留原空评论样式等既有修改，未提交Git。重载扩展并刷新Cozy Games网页后侧栏底部应显示v0.2.45，用户实际页面尚待重载后确认。

### 0.2.44 · 2026-09-22 · 空评论提示收紧

- `01a0c6f4-5baa-7ae0-821e-db418052b557 / compact-empty-comment`：用户截图反馈「无评论」浮层留白过多。原空提示沿用评论正文的300px固定宽度；现在所有条目均为空或纯空白时按文字宽度显示，内边距为上下6px、左右10px，圆角8px。普通文字、定位轨道及元素共用此判断；包含非空评论的嵌套预览保留原阅读宽度和间距，鼠标跟随与淡入淡出不变。
- 开始时演进记录及五处版本均为0.2.43；本轮递增至0.2.44并同步package、lock含根包、public/dist manifest，三个页面脚本继续嵌入构建版本。TypeScript及构建通过；隔离Chromium153.0.8010.12的原生侧栏/元素45组回归通过，未捕获错误为空。
- 临时布局检查实测1280px与320px视口中的空提示均为61×34.14px，完整位于视口内且不增加页面横向溢出，console/page错误为空。已查看宽窄空提示及嵌套空/非空评论截图。首轮临时检查碰到fixture自身固定宽输入框溢出，修正为比较浮层显隐前后；随后发现临时viewport设置影响后续套件的CDP视口检查，改为独立运行布局专项与未经修改的完整回归，两者最终通过，未因此改动产品。
- 依据：`TESTING.md`、`test-results/compact-hover-results.json`及`native-sidepanel-results.json`。未新增永久测试或运行无关套件；保留原有演进记录修改，未提交Git。用户实际网页未核实，重载扩展并刷新网页后应在侧栏底部看到v0.2.44。

#### 会话补充

- 2026-09-22 · `01a0c81f-a61f-7490-add8-f71e7db316ed / cozy-annotation-performance-diagnosis`：用户反馈Cozy Games文章标到一半开始卡顿，补充主要发生在划选文字、保存高亮或评论时。只读定位到Vault `_WebCollection/data/2026-09/16/Cozy Games：舒适游戏设计--914d9bcae07c6c46.json`；文件在排查期间仍由用户更新，测试固定使用updatedAt为2026-09-22T08:02:07.591Z的快照：27条标注（26条文字、1条图片元素）、16条非空评论、44个译文片段。未修改用户原文件。
- 确认源码瓶颈：`capture()`逐字符比较整页索引，`resolveAnchor()`对每个译文片段重复capture原文范围及译文所属段落；划选双语范围同样反复扫描。`content.tsx`以整个current对象为重画依赖，保存返回、changed通知和文件同步通知都可能使current换引用，因此仅修改评论也会重定位全部标注。MutationObserver监听整页所有属性并每250ms合并触发全量恢复，属于额外放大因素；鼠标命中和滚动轨道也遍历全部标注，但与用户本轮触发时机相比不是首要排查方向。
- 隔离Chromium153.0.8010.12使用下载的原文章HTML，屏蔽外部脚本/资源，并仅依据快照重建44个对应译文单元；原文索引85,769字符，27条均可恢复。当前源码算法每次完整双语恢复有7,557,958次Range.comparePoint调用；独立新页面首次恢复3,896ms，后两次6,363.9/6,369.3ms。四段双语划选捕获中位291.3ms，普通100字符划选125.3ms。前一轮逐步增加数量的测量另存report.json，不把累积测量值当用户现场耗时。计数通过独立的一次插桩运行采集，耗时样本未插桩；结果足以复现主线程秒级阻塞，但不是用户实际标签页性能录制，也未核实其加载版本。
- 依据：已忽略目录 `test-results/performance-diagnosis/` 内原HTML、固定sample.json、两份临时benchmark脚本、report.json和bilingual-fresh-report.json。建议优先用索引范围查询替代反复逐字全页比较，缓存未变化的定位，评论更新不重定位、标注增删只更新受影响项，并合并重复刷新；均为待实现方案。无插件功能改动；只更新演进及集中对话记录并保留诊断产物，不升版、不重建dist、不运行无关回归或提交Git。开始及结束package、lock含根包、public/dist manifest五处均为0.2.44，现有构建重载扩展并刷新页面后应显示v0.2.44，本轮未交付性能修复。

### 0.2.43 · 2026-09-21 · 关联卡片图标占位、占比图辨色与空评论悬停

- `01a0c399-76b1-7453-a21a-ff1cc1ddc666 / related-cards-colors-empty-hover`：用户截图版本为0.2.42，并确认子标签右侧关联卡片应对齐「网页」列表。核查两处已共用PageCard；本轮修正SiteIcon在图标加载期间没有首字母和背景占位的问题，立即显示站点首字母及对应背景，加载成功后替换为图标，失败继续保留占位。此状态可在本地通过延迟图标请求复现；没有读取用户真实网页网络状态，不认定截图现场必然由此导致。分类与标签列表继续使用同一标题、元数据、评分及非零计数布局。
- 主分类与子标签占比图采用10种区别更明显的蓝、橙、紫、青绿、粉等颜色，提高背景与边框的颜色占比；按完整分类数据的数量排序分配，前10项颜色不同，搜索和缩放保持同项颜色。保留原有面积计算、明细与选择行为。
- 普通文字高亮、定位轨道及元素标记在评论为空或纯空白时显示「无评论」。已有评论保留正文、白字和鼠标跟随；嵌套元素各自显示评论或占位，编辑和离开关闭仍可用。
- 本轮0.2.43的类型检查及构建通过；隔离Chromium153.0.8010.12完成分类7组、仪表盘29组和原生侧栏/元素45组浏览器回归，相关console/page错误为空。覆盖延迟图标占位及加载替换、有/无评论高亮的共享卡片对比、320px标签与评分不重叠、前10项不同颜色及搜索不变色、空评论文字/轨道悬停跟随和嵌套元素空评论编辑。未新增单元测试，未重跑无关单元或Chrome128套件。
- 已查看宽屏占比图、关联卡片加载态/窄屏、文字空评论和元素空评论截图。首次元素截图捕捉到编辑窗退出动画，补充等待动画退出后重新运行侧栏回归并复核截图；产品实现未因此改动。用户实际窗口尚未核实。
- 开始时演进记录与五处版本均为0.2.42；递增并同步package、lock含根包、public/dist manifest至0.2.43，三个页面脚本嵌入版本一致。重载扩展并刷新网页及仪表盘后应显示v0.2.43；保留原有工作区修改，未提交Git。依据：`TESTING.md`及`test-results/catalog-results.json`、`dashboard-results.json`、`native-sidepanel-results.json`。

#### 会话补充

- 2026-09-21 · `01a0c3a7-5237-79e2-bc60-e559900c5464 / unstaged-overview`：只读核对当前未暂存差异与未跟踪文件，暂存区为空；核查时有54个已跟踪文件未暂存、39个未跟踪文件。相对HEAD的0.2.12，当前累计到0.2.43，主要涵盖元素批注及v3兼容、沉浸式翻译定位与摘录换行、悬停/弹窗和网页工具、统一卡片及按网页分组、筛选与分类占比图、多选导出及冲突处理，以及测试、文档和dist构建产物。package、lock含根包、public/dist manifest五处版本均为0.2.43。无插件功能改动；本轮仅补充演进及集中对话记录，未暂存、提交、构建或重跑测试，未核实用户网页实际加载版本。

- 2026-09-21 · `01a0c3a6-83df-7922-a245-04c29c78b756 / webannotation-readme`：在 `D:/UnityProject/pawfishing/Docs/Design/Reference/WebAnnotation/README.md` 新增面向使用者的安装、目录授权、共享 JSON 导入、文字与元素标注、分类标签评分、仪表盘、备份、冲突排查和版本更新指南。核实目标目录的27个dist文件与当前构建逐文件哈希一致，均为0.2.43；package、lock含根包、public/dist manifest五处版本一致。目标现有8份文章JSON但未附原 `分类标签.json`，按源码核对整库稳定ID关联与单文件按名称导入的区别，推荐新用户连接个人空目录再导入；直接连接共享根目录需补齐原分类文件。未创建分类文件或改动共享数据。验证：README UTF-8、代码围栏与空白检查通过，并核对实际设置按钮、导入导出和同步实现；本轮未重跑浏览器测试或核实用户网页。无插件功能改动，不升版、不重建dist；重新加载现有扩展并刷新网页后应显示0.2.43。保留其他任务修改，未提交Git。

- 2026-09-21 · `01a0c3a6-83df-7922-a245-04c29c78b756 / webannotation-data-first`：根据用户反馈，将共享目录README开头改为直接加载当前data的四步流程：安装同目录dist、连接个人保存目录、依次导入三个实际日期目录的JSON、确认结果并打开原网页。现场核实 `data/2026-09/16`、`20`、`21` 分别有2、5、1份文章，列明路径与合计8篇的预期结果；说明已有文章跳过、无高亮记录、待同步与未定位的区别，将其他安装配置与通用操作保留在后文。保留缺少原分类标签文件时使用单文件导入的说明。README UTF-8、代码围栏、空白和实际目录数量核验通过；五处版本源/构建及共享包manifest均为0.2.43。无插件功能改动，未改共享JSON，不升版、不构建、不运行浏览器测试；重新加载现有扩展并刷新网页后仍应显示0.2.43，未核实用户实际页面版本，未提交Git。

- 2026-09-21 · `01a0c3a6-83df-7922-a245-04c29c78b756 / webannotation-shared-root`：用户明确WebAnnotation是项目组共用的参考资料目录，应优先直接连接；纠正前两轮README中“个人目录加逐文件导入”的默认流程。现首屏明确安装选dist、资料连接选WebAnnotation根目录、自动递归读取data、成员更新项目文件后刷新本地数据；外部JSON导入仅作可选操作，后续配置和排错同步调整。为使共享根目录可直接读取，依据现有8篇JSON中的稳定ID和名称新增 `WebAnnotation/分类标签.json`，包含未分类、游戏设计及7个实际引用标签；不补造原库未提供的说明或闲置分类。使用现有TaxonomySchema、parsePage、projectPage校验，并通过SyncEngine内存文件适配验证加载8篇且无同步问题；写入后回读索引、确认8份原文章JSON逐字未改，README编码/围栏/空白及流程一致性检查通过。未操作浏览器授权或核实用户页面实际加载效果。本轮为文档和共享资料索引补全，无插件功能改动，版本源五处与共享dist仍为0.2.43，不升版、不重建；重载扩展并刷新网页后应显示0.2.43。保留其他任务内容，未提交Git。

### 0.2.42 · 2026-09-21 · 评论跟随、网页工具与分类展示统一

- `01a0c380-76e5-7443-b154-35ad12b3d45e / cursor-hover-and-page-tools`：按用户反馈去掉每次移动重置的220ms悬停等待及元素铅笔锚定，评论在鼠标右侧14px、下移8px逐帧跟随，右边空间不足时移到左侧并限制在视口内。仅目标改变时重渲染标记；离开等待60ms、淡入淡出60ms且无位移。连续移开不重置退场计时，斜向移动经过旧浮层时继续判断下方标记，自动滚动后重新检测鼠标位置。评论正文改为白色，保留只显示正文、换行、嵌套评论和移入阅读。
- 网页右侧新增侧边栏按钮，真实点击展开、再次点击关闭；用侧栏连接状态更新按钮状态，打开请求直接进入浏览器API以保留点击授权，关闭兼容Chrome128。三个按钮各有默认开启的设置：高亮显隐、元素选择、侧边栏；即时生效并持久保存，隐藏后其余按钮紧凑排列。隐藏元素选择按钮会退出选择，隐藏眼睛按钮会恢复标记显示；已有全体隐藏偏好保留，可逐个重新开启。
- 本项先构建0.2.41并通过191项单元测试、Chromium153的43组侧栏/元素检查、翻译回归及5组设置回归。同期分类任务推进0.2.42后，在最终dist上分别用Chrome128.0.6613.114、Chromium153.0.8010.12完整运行43组，各自errors为空，元素与设置专项console错误为空；覆盖真实连续斜向鼠标跟随、固定偏移/白色字体、持续移开退场、实际侧栏开关、三个设置的独立开关/刷新记忆、320px布局和原有标注功能。
- 初次窄屏回归发现自动滚动清除新悬停，改为重新命中后通过。Chrome128首次设置截图因后台页未激活而超时，测试显式激活该测试页后通过，无需修改产品。已查看`text-comment-follow.png`、`element-comment-follow.png`、`element-note-hover-narrow.png`、`page-tools-settings-enabled-narrow.png`、`page-tools-sidebar-open.png`。开始五处版本/演进记录均为0.2.40，最终版本源、dist及页面脚本为0.2.42；用户日常网页版本未核实，重载扩展并刷新网页后应显示v0.2.42，未提交Git。

- `01a0c38c-48e2-7250-8526-bc1ef14c006c / frozen-heading-catalog-style`：高亮统计、按网页分组开关与排序提示固定在筛选区下方，滚动列表时保持原位；黑色背景与底部细线遮住经过的卡片，宽窄布局及关闭分组时均可使用。
- 主分类、子标签占比图改为柔和的深色渐变、圆角和细边框，各块留出间隔，数量与百分比区分层级，最多项使用紧凑徽标，悬停和选中状态沿用青绿色。保留原始面积分配、搜索、零数量项、数量明细和各页展示偏好；间隔在原有矩形内绘制，不改变比例算法。
- 两页详情的关联网页改用共用PageCard，统一图标背景、两行标题、分类/标签、评分、单行评论和非零高亮/批注计数，卡片间距10px，支持点击与键盘进入网页详情。
- 验证：最终0.2.42的`npm run build`含类型检查通过；`npm run test:catalog`7组和`npm run test:dashboard`29组浏览器回归通过。229篇合成网页验证分组内容完整、1920/1440/900/720/480/320px滚动后工具栏坐标与可点击性、两处关联卡片与网页页样式一致及键盘跳转、占比几何/搜索/筛选/缩放/刷新，专项console和未捕获页面错误为空。
- 已查看分类及标签宽屏、关联网页卡片、1440/320px滚动工具栏和320px占比详情截图，无横向溢出。未新增单元测试，未重复运行与本次样式无关的套件；用户实际窗口未核实。
- 开始时演进记录、package、lock根包及public/dist manifest均为0.2.40。写版本时检测到同期任务已推进0.2.41，停止旧版本写入；曾在0.2.41完成一次中间构建，随后从实际版本递增0.2.42并重新构建和验证。五处版本及三个页面脚本嵌入版本均核对为0.2.42；保留同期改动，0.2.41其他功能由对应任务记录。本轮未提交Git，重载扩展并刷新网页/仪表盘后应显示v0.2.42。

### 0.2.41 · 2026-09-21 · 评论跟随与网页工具中间构建

- 本轮实际构建过0.2.41，包含白色评论随鼠标移动、侧栏开关及三个按钮的独立设置。191项单元、最终该版Chromium153的43组侧栏回归、翻译和5组设置检查通过。同期分类任务随后推进0.2.42，功能保留并在两代浏览器复测；最终交付归入0.2.42，不另算发布。该版侧栏报告另存`test-results/native-sidepanel-hover-0.2.41.json`。

### 0.2.40 · 2026-09-21 · 评论悬停统一为正文

- 评分布局回合收尾（`01a0c37d-fe12-70e1-8796-ab3ccf56f9f0` / page-card-rating-final）：同期更新推进至0.2.40后，确认共用卡片布局仍在最终dist中，并重新执行完整评分布局专项，全部通过：四处共享卡片、22标签/长词/无标签、320—1440px宽度、固定评分区域和刷新持久化，无console/page错误。0.2.39的构建及7组分类回归仍按当时版本记录；当前专项报告`test-results/rating-meta-results.json`对应0.2.40，最终重载扩展并刷新网页/仪表盘应显示v0.2.40。

- `01a0c380-76e5-7443-b154-35ad12b3d45e` / comment-only-hover：元素标记、普通左键划选标记及左侧定位轨道共用同一评论正文样式。移除颜色名称、摘录、定位提示、暂无批注占位及横线分割；无非空评论时不渲染浮层，元素铅笔仍由原悬停状态控制。多个嵌套评论以间距分开，保留原始换行、长词折行、浮层动画和编辑入口。
- 本轮 `npm run build` 含类型检查通过；`npm run test:browser` 在隔离Chromium153.0.8010.12加载真实0.2.40产物，40组检查通过、未捕获错误为空、元素专项console错误为空。翻译浏览器回归通过，覆盖原文/双语定位恢复、摘录保存及编辑窗换行、仅评论悬停、长评论换行和420px布局。现有回归断言按新显示要求更新，没有新增单元测试或重复运行无关功能套件。
- 已查看 `text-comment-hover.png`、`element-note-hover.png`、`element-note-hover-narrow.png` 和 `quote-layout-ordinary-narrow.png`：两类浮层均仅评论正文，无颜色标题或分割线；320px元素嵌套评论及420px文字长评论可正常显示。数据保存、点击编辑、移入预览和刷新恢复均通过既有回归。
- 开始时五处版本均为0.2.39，演进记录为0.2.38，期间其他任务补入0.2.39历史；本轮保留并合并，递增至0.2.40并重建dist。package、lock含根包、public/dist manifest一致，网页脚本继续嵌入构建版本。用户实际网页未核实，重载扩展并刷新网页后侧栏应显示v0.2.40。保留已有其他改动，未提交Git。

- 2026-09-21 · persistent-page-tools收尾核对：本轮常驻元素按钮、设置开关及眼睛显隐已随同期0.2.40保留，源码、五处版本和dist嵌入版本已核对。当前共享浏览器报告为0.2.40的40组通过且errors为空，包含本项显隐/设置/无侧栏用例；该次完整运行由同期评论悬停任务执行，本任务自行执行的189项单元、构建及40+5组浏览器验证归属0.2.39。用户重载扩展并刷新后应核对v0.2.40。无额外插件功能改动。

### 0.2.39 · 2026-09-21 · 卡片评分布局、网页常驻工具与导出回归

- 2026-09-21 · `01a0c37d-fe12-70e1-8796-ab3ccf56f9f0` / page-card-rating-meta：共用 `PageCard` 将评分从卡片右下角移到主分类/子标签右侧。左侧可伸缩并自动换行，右侧保留42px评分宽度和10px间距，评分对齐第一行；大量标签及超长连续文字在左侧折行，不进入评分区域。统一覆盖仪表盘网页、按网页分组的信息卡、侧栏最近网页和标签页。
- 本项 `npm run build` 含类型检查通过，既有 `npm run test:catalog` 7组通过。隔离Chromium153加载真实dist，临时布局检查覆盖229篇合成网页、22个标签、超长无空格英文、无标签/未评分、1440/900/720/480/360/320px布局，以及修改评分后刷新持久化；各处评分宽度、边缘、间距、标签范围及页面溢出检查通过，无console/page错误。已查看仪表盘1440/320px和侧栏标签320px截图。
- 本项开始时版本源和dist均为0.2.38，而演进记录仍为0.2.36；其他任务随后补入历史，本轮保留并合并本版记录。最终package、lock含根包、public/dist manifest均为0.2.39，content/dashboard/sidepanel脚本嵌入版本一致。用户截图为0.2.37，新版仅完成本地验证，重载扩展并刷新网页/仪表盘后应显示v0.2.39。未提交Git，保留其他修改；依据：`TESTING.md`、`test-results/rating-meta-results.json`和`test-results/catalog-results.json`。

- 2026-09-21 · `01a0c32f-ca95-73e0-acca-819c534cc51c` / export-conflict-final-verification：收尾时同期任务将五处版本及dist推进至0.2.39，导出冲突功能保留；本轮在实际0.2.39构建上再次完成21组分类/导出浏览器回归，无专项console/page错误。189项全量测试已在0.2.38通过，未把它记成0.2.39新跑的单元测试。当前更新后应显示v0.2.39，用户页面尚未核实。其他同期功能由对应回合补充。

- 2026-09-21 · `01a0c376-f171-7f93-aa4b-4dc19ecebff5 / persistent-page-tools`：元素选择按钮默认常驻网页右边缘正中，无需打开侧栏；上方增加眼睛按钮，在当前网页切换已保存文字高亮、元素框、评论悬停及左侧定位轨道。隐藏不改动数据，继续维护定位供侧栏使用，动态DOM重绘和跳转也不重新点亮；刷新或切换网页后恢复显示，正在编写的批注不丢失。
- 设置新增默认开启的「显示网页悬浮按钮」，即时同步已打开网页并持久保存；关闭时同时隐藏两个按钮、退出元素选择并恢复已有标注显示，避免隐藏标注后失去恢复入口。保留侧栏端口兼容处理，但端口开关不再决定按钮显示或取消选择。
- 最终0.2.39的`npm test`189项、`npm run build`含类型检查、`npm run test:browser`40组及`node tests/settings-browser.mjs`5组均通过。隔离Chromium153验证无侧栏时刷新自动显示并打开元素编辑、开关即时生效/刷新记忆、隐藏后的DOM重绘、数据不变、眼睛在元素按钮上方及320px布局；元素与设置专项console、网页/侧栏未捕获错误为空。已查看常驻按钮、隐藏标注、设置窄屏及元素选择窄屏截图。
- 初次浏览器用例使用`uncheck()`立即检查异步受控开关失败；改为实际点击并等待持久化状态，完整复测通过，未为测试修改产品。设置原有Markdown测试改为按具体开关定位，保留原验证。开始五处版本为0.2.36；本项构建0.2.37后，同期任务先后推进0.2.38/0.2.39，均保留修改，在0.2.39重新构建并完成最终验证。用户日常页面版本未核实，重载扩展并刷新网页后侧栏底部应显示v0.2.39；未提交Git，未另测Chrome128。依据：`TESTING.md`、`test-results/native-sidepanel-results.json`和`test-results/settings-markdown-report.json`。

### 0.2.38 · 2026-09-21 · 分组圆角与非空目录导出

- 按用户截图将分组背景的内外直角拐点改成最大16px的二次曲线过渡；短台阶按相邻边长的一半限制圆角，避免曲线交叠。保持原有卡片位置、列内/组间间距、排列顺序和分组颜色。
- 本轮`npm run build`含类型检查通过，既有4项布局单元测试和`npm run test:catalog`7组浏览器检查通过。隔离浏览器覆盖229篇合成网页、191组/592条高亮/318条批注、卡片四角位于所属背景内、筛选/搜索/分组开关/刷新，以及1920至320px无横向溢出；console/page错误为空。已查看`grouped-staircase-wide.png`、`grouped-staircase-filtered.png`和`grouped-staircase-320.png`，确认内凹与外凸圆角及窄屏效果。
- 开始时演进记录和README仍为0.2.36，package、lock含根包、public/dist manifest已为0.2.37，用户截图也显示v0.2.37；本轮从实际版本递增到0.2.38并重建，不据此补造0.2.37的交付详情。五处版本与网页/侧栏/仪表盘脚本嵌入版本均核对为0.2.38。重载扩展并刷新网页和仪表盘后应显示v0.2.38，用户更新后的实际页面尚未核实。
- 保留已有其他修改，未提交Git。依据：`01a0c37c-64f2-7dc2-9fe3-1d38eba21f48` / rounded-group-boundary、`TESTING.md`和`test-results/catalog-results.json`。
- 收尾补充（同一圆角回合）：同期任务将版本推进至0.2.39并重建，圆角实现保留。本回合在最终0.2.39上重跑`npm run test:catalog`，7组通过、console/page错误为空；重新查看筛选阶梯与320px截图，五处版本及三个页面脚本嵌入版本一致。最终重载目标为v0.2.39；0.2.38首次验证报告另存`test-results/catalog-results-rounded-0.2.38.json`。



- 2026-09-21 · `01a0c32f-ca95-73e0-acca-819c534cc51c` / export-conflict-resolution：扩展「导出所选网页」支持非空文件夹。递归扫描JSON，按网页稳定ID、规范化网址及目标路径识别重复，兼容日期目录、旧原始数据、根目录及其他子目录。相同内容忽略BOM、缩进和对象字段顺序后跳过；数组顺序、时间戳及未知字段仍参与比较，无关文件保留。
- 有差异时显示「处理导出冲突」，每个旧文件单独选择「用新文件／用旧文件」，支持勾选项批量设置及全部设置。显示字段新旧对比，标注按ID展示摘录、批注、颜色、定位及新增/删除；损坏的匹配JSON展示原文。所有冲突明确选择后才能确认，取消或Esc不写入，采用新文件是整份替换。
- 新网页沿用 `data/YYYY-MM/DD/文章标题--网页ID.json`；重复网页选新后写回旧路径，同网址不同ID时同步文件名ID后缀，校验新文件后移除选中替换的旧路径。多个旧副本分别决策；若重命名与另一项保留旧内容的选择矛盾，写前拒绝。确认前重新扫描相关文件，审阅期编辑、删除、新增副本会阻止整批写入；每项写前核对、写后读回。失败保留完成部分并报告路径及新增/替换/相同跳过/保留数量，不修改来源资料库连接与记录。单个扫描JSON上限32MB。
- 本项验证：最终0.2.38上 `npm test` 189项、类型检查及构建通过；新增9项真实Windows临时文件检查，覆盖比较、逐副本决策、同网址不同ID、目标冲突、损坏JSON、写失败及审阅期间变更。完整分类/多选浏览器21组通过，真实OPFS验证相同跳过、每项/批量/全部选择、未决禁用、取消不写入、新增1/替换2/跳过1/保留1的混合结果、外部改动整批阻止及来源不变。已查看1440及最终320px截图，亦检查720px，无横向溢出，专项console/page错误为空。首轮用例等待未展开的差异，补充展开动作后通过；视觉检查修正窄屏取消按钮换行并重新构建回归。
- 本项开始五处版本为0.2.36，递增并构建0.2.37后，同期任务推进0.2.38；保留其修改，在最终0.2.38重建并复测。原生目录选择器使用真实OPFS句柄替身测试API边界，未实测Windows原生授权；用户实际页面未核实，重载扩展、刷新网页/仪表盘后应显示v0.2.38。本轮未提交Git。依据：`TESTING.md`、`test-results/taxonomy-results.json`、`export-conflicts-1440.png`、`export-conflicts-320.png`。

### 0.2.37 · 2026-09-21 · 非空目录导出中间构建

- 本回合实际构建0.2.37，完成扫描去重、冲突对比与逐文件/批量决策；189项测试及21组分类/多选回归通过，随后随同期0.2.38重建并最终交付。保留此实际中间版本，不另算独立交付。

- 本项网页悬浮工具同期也从0.2.36递增并构建0.2.37，含类型检查及189项单元通过；后续随工作区0.2.38、0.2.39推进，最终40组原生侧栏/元素回归与5组设置回归归入0.2.39。来源：`01a0c376-f171-7f93-aa4b-4dc19ecebff5 / persistent-page-tools`。

### 0.2.36 · 2026-09-21 · 元素悬停评论与铅笔编辑入口

- 已保存元素的右上角图标默认隐藏，悬停元素时才显示通用`Icon pen`铅笔，同时展示评论预览；点击铅笔打开该条原有批注的编辑窗，悬停铅笔本身不进入编辑。元素预览不再展开整段源元素摘要，空批注显示「暂无批注」。
- 复用文字高亮的悬停预览、延迟离开和浮窗动画；浮窗以铅笔为定位参照，选择上方或下方且避开按钮，支持鼠标在元素、预览和铅笔间移动。离开到其他网页区域/无关插件控件后隐藏；父子元素批注分别显示，保留文字高亮、原网页按钮/链接、编辑/删除/重新绑定。
- 本轮`npm test`180项通过，最终`npm run build`含类型检查及`npm run test:browser`38组通过。隔离Chromium153实际验证闲置无图标、悬停显示评论/铅笔、预览不挡按钮、移入/移出、点击编辑和取消、嵌套图片及父元素各自评论、320px预览边界和既有完整侧栏/标注流程；专项console和未捕获页面/侧栏错误为空。已查看`element-note-idle.png`、`element-note-hover.png`及`element-note-hover-narrow.png`。
- 首轮窄屏检查暴露自动滚动时新增的计时清理会取消刚触发的悬停；撤掉该清理、保留原有滚动处理后通过，再补充无关插件控件不保留铅笔的检查并完整复测。README当前版本及旧「父子按钮」说明同步更正；本轮未另测Chrome128。
- 开始时五处版本均为0.2.35；本轮同步递增为0.2.36并重建dist，页面脚本继续嵌入构建版本。用户实际页面版本未核实，需重载扩展并刷新网页，在侧栏底部核对v0.2.36。本轮未提交Git，保留其他工作区改动。依据：`01a0c356-e4ba-78a2-bdb7-477eabc5f116` / element-hover-pencil、`TESTING.md`和`test-results/native-sidepanel-results.json`。

### 0.2.35 · 2026-09-21 · 精简元素选择提示与左键直接批注

- 按用户截图精简选择提示：仅显示当前元素名称，以及「↑ 父级」「↓ 子级」「Esc 退出」「左键添加批注」。移除标题、退出、父子级、重新选择及独立添加批注按钮；提示宽度缩为360px，窄屏自适应，不拦截下方网页元素的选择。
- 左键点击直接打开当前选中元素的批注编辑框，取消原来的先锁定再确认流程；上下键选择的父级仍作为批注目标，重新绑定也只需左键一次。右键不创建批注，选择时拦截原网页按钮/链接操作，Esc及页面边缘图标可退出，批注仍在确认保存后才持久化。
- 验证：`npm test`180项、`npm run build`含类型检查、`npm run test:browser`37组通过。实际加载0.2.35的隔离Chromium153覆盖父子级切换、单击保留父级、图片/文字共存、保存/取消/重新绑定/删除、网页事件恢复及320px提示和编辑框；元素专项console、网页及原生侧栏未捕获错误均为空。已查看宽屏和320px截图，提示为两行且无横向溢出。
- 开始时package、lock含根包、public/dist manifest及演进记录均为0.2.34；本轮同步递增为0.2.35并重建dist，核对页面脚本嵌入版本。用户当前网页版本未核实，需重新加载扩展并刷新网页，侧栏底部应显示v0.2.35。本轮未提交Git，保留已有其他修改。依据：`01a0c356-e4ba-78a2-bdb7-477eabc5f116` / compact-element-picker、`TESTING.md`、`test-results/native-sidepanel-results.json`。

#### 会话补充

- 2026-09-21 · `01a0c32f-ca95-73e0-acca-819c534cc51c / export-existing-folder-policy`：只读核对导出目标已有文件的处理策略。当前仍要求所选根目录完全为空，任何文件或子目录（包括已有data、无关文件）都会在写入前阻止整批导出；没有按ID去重、内容合并或覆盖策略。写入前检测目标同路径文件，遇到冲突/失败停止并保留已完成文件。增量导出可考虑按稳定ID识别、相同内容跳过、有差异明确选择保留/覆盖，但仅为建议，尚未实现。五处版本均为0.2.35；无插件功能改动，未升版、未重建、未重跑产品测试。

### 0.2.34 · 2026-09-21 · 网页分组齐顶、管理界面与元素按钮兼容

- 根据用户对0.2.33交错分组的反馈，改为每个网页另起一行，首排卡片顶部对齐，下一组从上一组最底部之后开始，组间18px。组内仍按最短列排列，底部轮廓随卡片高度转折，保留网页信息首卡、分组底色及开关偏好；筛选后卡片少于可用列数时按实际数量铺满整行，720px及以下保持单列。
- 重做「分类与标签管理」：图标标题、带数量的切换项、搜索及空结果提示、整行可选项目和选中态、独立重命名与合并移除区域、绿色主按钮及边框次按钮。原有创建、重命名、合并、删除、冲突处理和确认语义保留；新建专用弹窗继续使用精简表单。
- 统一管理弹窗、导航栏、筛选区、分类卡片、分类详情输入框与关联网页、占比图空底、导入结果弹窗和元素工具的旧蓝灰底色为共享黑色/中性深色。下拉框统一字体、边框、圆角、黑色背景和箭头；分组、选中态及评分等语义颜色保留。
- 用户追问0.2.33看不到元素按钮。本轮在已安装Chrome128.0.6613.114的独立配置中复现：侧栏正常连接、页面版本0.2.33，但按钮缺失；实际端口发送者仅含扩展ID和origin，未提供sender.url，被原有严格地址判断拒绝。增加origin兼容判断，并继续校验扩展ID、端口名和发送来源；现代浏览器保留完整地址判断。临时诊断脚本已移除。
- 验证：`npm test`180项、含类型检查的构建通过；分类/分组7组、分类管理/多选导出17组、仪表盘29组、筛选7组浏览器回归通过。分组覆盖229网页、191组、592高亮/318批注、两种模式、全部卡片归属、组内紧凑/组间齐顶、转折、搜索/筛选/刷新和1920/1440/900/720/480/320px。已查看管理宽屏及320px、分组宽屏/筛选和Chrome128按钮截图，无横向溢出；分类/管理专项console及未捕获错误为空。
- Chrome128与Chromium153各37组原生侧栏回归通过，包含按钮显示、三个页签、重复点击与两侧Esc退出、关闭/重开、刷新、切换标签页、320px及元素保存/重新绑定/删除。Chrome128通过真实sidePanel.open与文档关闭驱动，快捷键注册另行核对，未将API验证视为物理Ctrl+B按键测试。末次仅调整分组少量卡片宽度后重建并重跑全量单元及分类专项，侧栏产物无变化。
- 补充console检查后，既有多选布局用例偶发在两次独立boundingBox读取之间发生重排；改为等待目标视口并在同一帧获取两个坐标，完整17组回归通过，未为此改变产品。
- 开始时五处版本均为0.2.33；本轮递增至0.2.34并同步package、lock根包、public/dist manifest及嵌入页面脚本版本。用户确认其页面是0.2.33，本地0.2.34验证不代表其日常网页已刷新，需重载扩展并刷新网页/仪表盘核对。本轮未提交Git。依据：`01a0c320-fac8-7461-b544-ca79961119b2` / aligned-groups-taxonomy-and-picker128、`TESTING.md`及test-results回归报告。

### 0.2.33 · 2026-09-21 · 分组显示、统一卡片与多选导出

- 在网页多选工具栏的「移除标签」后增加「导出所选网页」，选择空目录后仅将所选网页的完整已保存 JSON 导出到 `data/YYYY-MM/DD/文章标题--网页ID.json`，按首次收藏的本地日期归档；保留分类、标签、评论、评分、标注与定位信息，包含浏览器已保存但尚待同步的改动。导出目录不替换资料库连接，也不修改来源记录或同步状态。
- 非空目录拒绝写入；写入后逐文件读回核对，部分失败明确显示成功数量与失败文件，保留已写文件并提示换空目录重试。取消目录选择保留勾选，导出期间禁用重复导出和工具栏批量操作。
- 多选时点击卡片空白、标题、标签、评论及统计均可选择或取消，整卡显示选中态；原复选框、标签文字与键盘仍可用且只切换一次。退出多选清空勾选并恢复点击查看详情。同期任务提取了共用 `PageCard`，本轮在该组件内合并选择交互，保留其余改动。
- 验证：`npm test` 177项通过（含5项新增真实Windows临时文件导出检查）；`npm run build` 含类型检查通过。最终0.2.33的完整分类/多选浏览器回归16组通过，覆盖完整JSON字节、真实OPFS日期目录、仅导出所选项、来源目录/状态不变、整卡及键盘切换、非空目录、取消、权限拒绝、忙碌状态、退出恢复及1440/720/320px布局。已查看 `bulk-export-1440.png` 与 `bulk-export-320.png`，未发现横向溢出；专项console及未捕获页面错误为空。
- 版本与限制：开始时五处版本均为0.2.31；同期任务推进至0.2.32后，本轮递增至0.2.33，同步package、lock含根包、public/dist manifest并重建。截图确认测试页面脚本为v0.2.33；用户截图为v0.2.31，需重载扩展并刷新网页及仪表盘。系统目录选择窗口使用API边界替身，未实测Windows原生选择/授权对话框。首轮新增浏览器测试误用h2定位实际h3标题，修正测试定位后通过，产品未因此改动。
- 测试补充：增加console检查后重跑时，既有多选标题行用例在窗口缩放尚未布局完成时读取坐标失败；补充等待同行布局稳定，最终完整16组回归通过，产品布局未因此调整。
- 依据：`01a0c32f-ca95-73e0-acca-819c534cc51c` / bulk-metadata-export、`TESTING.md`、`test-results/taxonomy-results.json`。本轮未提交Git。

- 2026-09-21 · `01a0c320-fac8-7461-b544-ca79961119b2` / grouped-display-and-shared-cards：高亮内容右上角新增「按网页分组」开关，默认开启并保存偏好。关闭后按标注修改时间混排，每条标注恢复主分类、子标签、来源、日期和评分；开启后每组增加一张专门的网页信息卡，所有原始摘录和批注仍独立保留，不再挤占第一条摘录卡。
- 分组卡片沿各列当前底部连续排列，下一网页可填入前一网页较短列。边框随实际占用范围转折，四种深色底色和对应边框区分网页区域；每组保持连通、卡片不交叠，组内保持最近修改顺序，列内含跨组间距均为18px。筛选、刷新和窗口变化重新测量，720px及以下单列。
- 共用 `PageCard` 用于仪表盘网页页、分组信息卡、侧栏最近网页和标签页。统一图标与背景、两行标题、主分类/子标签、单行评论、大号非零高亮/批注计数和右下角评分；侧栏移除旧网址/日期/展开区，卡片间距统一10px。保留点击打开、键盘操作及上述同期多选行为。
- 本项验证：类型检查和0.2.33构建通过；3项布局单元测试覆盖1—5列、多组长短内容、区域连通和无额外列间空白。完整仪表盘、分类/分组、筛选、原生侧栏及多选/导出浏览器回归通过；229篇合成网页、191组、592条高亮/318条批注验证内容完整、独立信息卡、每张卡片四角位于所属区域、转折及跨组填空、开关和刷新记忆、搜索/空结果、来源跳转及1920/1440/900/720/480/320px。共享卡片专项对比侧栏与仪表盘的字号、颜色、标签、计数、评分及10px间距，无专项console/page错误。
- 已查看分组宽屏/筛选、关闭模式、320px及侧栏两页截图。视觉检查发现标签页初次共用组件后间距为0，补齐10px并重跑专项。分类卡片切换用例增加等待React更新后读取数量，既有多选缩放/模式切换增加就绪等待，回归通过；未为测试改变产品交互。
- 本项从0.2.31递增构建0.2.32；同期任务推进0.2.33后保留其改动并重新构建、验证。package、lock根包、public/dist manifest和页面脚本版本一致；用户截图为0.2.31，新版需重载扩展并刷新网页及仪表盘确认。未提交Git。依据：`TESTING.md`、`test-results/catalog-results.json`、原生侧栏/筛选/仪表盘回归报告。

### 0.2.32 · 2026-09-21 · 分组显示与统一卡片中间构建

- 本回合实际构建过0.2.32，包含分组开关、专门网页卡片、转折区域与侧栏共用组件，3项布局测试和分类/原生侧栏浏览器回归通过。随后完善区域阅读顺序、侧栏间距与共享样式比较，并随同期0.2.33最终构建交付；保留为中间构建，不另算正式交付。

### 0.2.31 · 2026-09-21 · 同页摘录分组与网页边缘元素选择

- 根据用户截图，将高亮按网页组织为浅青绿色外框，组间按最新匹配摘录排序，组内沿用最近修改优先、同高从左到右的紧凑排列；每组仅第一张可见卡片展示主分类、子标签、来源链接、日期和评分，其余显示摘录与对应批注文本。筛选后归属信息自动转到新的首卡。
- 移除独立批注标签页及其专用展示/筛选分支，保留全部原有批注，继续与对应高亮一起展示；资料库现有五个视图。少量卡片按实际数量铺满组宽，避免单卡分组留下整片空白；窄屏维持单列，来源入口仍打开对应网页详情。
- 验证：最终0.2.31构建及类型检查、完整仪表盘、分类/分组、筛选专项浏览器回归通过。229篇合成网页中191个有摘录网页分为191组，592条高亮、318条批注完整保留；校验分组唯一性、卡片ID归属、时间和坐标顺序、仅首卡元信息、搜索后首卡转移、来源跳转、标签筛选、空结果、刷新、滚动和1920/1440/900/720/480/320px。已查看宽屏、多组搜索结果及320px截图，无专项console/page错误。
- 版本说明：本轮先构建0.2.30；收尾时工作区由并行更新推进至0.2.31，本轮保留其他修改，并在最新版本重新构建及完成上述回归。其他并行功能的专项验收由对应会话补充。本轮未启动Unity/Luban、未提交Git。
- 用户截图已显示0.2.29；0.2.31是本地构建和隔离浏览器验证，用户日常窗口需重载扩展并刷新后核对。版本源、根lock和dist manifest均为0.2.31。
- 依据：本轮 `01a0c310-52a5-7d72-a638-a752539d3c56` / grouped-highlights、`TESTING.md`、`test-results/catalog-results.json`、`test-results/filter-panels-results.json`。

- 2026-09-21 · `01a0c320-fac8-7461-b544-ca79961119b2` / edge-element-picker：移除侧栏「选择元素」及说明行。侧栏展开时，在当前网页右边缘正中显示40×44px纯图标按钮，图形参照检查元素的边框与指针；激活态变色，再次点击或Esc退出，侧栏三个页签均可使用。收起侧栏或切换网页时解除选择并隐藏旧网页按钮，重新展开、返回或刷新后恢复入口；已有批注编辑和父子层级选择保留。
- 入口显隐使用侧栏与顶层网页的端口连接，不依赖侧栏宽度推测。回归发现旧文档端口可能晚于导航更新断开，补充断开后的当前网页重连，避免新网页缺少入口；连接与网页界面均不增加页面布局占位。
- 本项验证：`npm run build`含类型检查、`npm run test:browser`的37组原生侧栏/元素回归通过，覆盖图标无可见文字、右边缘居中、重复点击、网页Esc、侧栏Esc事件、关闭/重开、刷新、切换标签页、滚动、320px窄屏、元素批注保存/重绑/删除和原网页点击恢复，无未捕获网页或侧栏异常。已查看 `element-edge-button.png`、`element-sidebar-without-toolbar.png`、`element-picker-narrow.png`。首次测试在扩展载入前访问本机页面超时，重试后完成验证；诊断端口用的临时代码已移除，最终完整回归基于实际连接通过。
- 本项开始时版本文件和dist为0.2.30、演进记录仍为0.2.29；从0.2.30递增至0.2.31，保留并合并同期分组成果，再次构建和核对package、lock含根包、public/dist manifest及测试页面脚本均为0.2.31。本地验证不证明用户截图中0.2.29已更新，需重载扩展并刷新网页核对；本轮未提交Git。依据：`TESTING.md`、`test-results/native-sidepanel-results.json`。

### 0.2.30 · 2026-09-21 · 同页摘录分组中间构建

- 完成按网页加框、首卡元信息及移除独立批注页，类型检查和三项浏览器回归通过。视觉检查后补充少量卡片铺满组宽，最终随工作区0.2.31重新构建验证；此版作为实际存在的中间构建保留，不另算最终交付。
- 依据：本轮 grouped-highlights 工具构建与验证记录。

### 0.2.29 · 2026-09-21 · 统一卡片阅读顺序

- 用户先要求排查仍按列连续排列的页面，随后要求全部采用网页页的排序规则。确认高亮内容、独立批注仍使用 CSS 多列；主分类、子标签、颜色卡片已有横向顺序。
- 提取网页现有最短列排列为共用 `CardFlow`，高亮与独立批注按最近修改顺序依次放到最靠上的空位，同高时从左到右；DOM/键盘顺序与数据顺序一致。保留原卡片尺寸、18px 间距、限高和正文内滚动，内容变化/展开/缩放时重新测量，720px 及以下维持单列。占比图与详情单列用途不变。
- 验证：类型检查、0.2.29 构建、完整仪表盘及分类浏览器回归通过。229 篇合成网页含592条高亮、318条独立批注，覆盖长短混排的日期/坐标顺序、列内间距、展开、分类筛选、搜索/空结果/恢复、刷新、末尾可达和1920/1440/900/720/480/320px宽度，无专项 console/page 错误。首轮专项在清空搜索后立即读取旧渲染计数失败，改为等待结果刷新后完整重跑通过，未因此改动产品逻辑。
- 已查看高亮与批注宽屏、高亮320px截图。package、lock含根包、public/dist manifest及浏览器脚本版本均为0.2.29；用户实际窗口未核实，需重载扩展并刷新页面后核对。
- 依据：本轮 `01a0c310-52a5-7d72-a638-a752539d3c56` / card-reading-order、`TESTING.md`、`test-results/catalog-results.json`。保留本轮之前的其他未提交改动。

### 0.2.28 · 2026-09-21 · 紧凑筛选区与自动收缩

- 用户在0.2.27截图中要求筛选区域排布更紧密、减少占位。将名称与单选/多选说明同行显示，减小内边距、行距与标签间距；四处共用筛选区统一应用。
- 默认按完整筛选内容测量自动高度，少量选项不留固定空白，较多选项默认上限180px并在内部滚动；手动拖动/键盘调整保留确切高度，双击或Enter恢复自动高度，最小84px。旧高度偏好转为至多180px的自动上限，保留折叠状态，本版手动高度继续单独记忆。
- 验证：0.2.28构建、类型检查、完整仪表盘与筛选专项浏览器回归通过；229篇合成网页验证旧320px高度迁移、稀疏筛选实测96px、清空恢复180px、拖动/重置、折叠、持久化及900/480/320px布局，专项无console/page错误。已查看稀疏宽屏、高亮与侧栏320px截图。
- package、lock含根包、public/dist manifest与脚本构建版本同步0.2.28。96px是本地合成数据结果，用户实际高度随内容/宽度变化；用户截图0.2.27已确认，新版本待重载扩展并刷新后核对。
- 依据：本轮 `01a0c2f1-69da-78c3-b009-c95babd5771b` / compact-filter-layout、`TESTING.md`、`test-results/filter-panels-results.json`。保留其他任务和历史记录。

### 0.2.27 · 2026-09-21 · 补全卡片主分类并固定标签位置

- 用户在已显示0.2.26的仪表盘中反馈部分卡片无标签，要求主分类与子标签样式区分，并让多选按钮不再独占一行。
- 原因：上一版只渲染子标签、无子标签时整行返回空，遗漏主分类；标签在限高正文滚动区末尾，超长正文会将其藏在下方。现始终展示网页主分类和实际子标签，沿用网页卡片的绿色主分类/黑底子标签样式，固定于正文滚动区外、来源上方；大量标签在标签区内部滚动。
- 多选入口移到网页数量旁边，非多选模式不生成空工具栏；进入多选后展开原有统计、批量分类/标签操作，退出清空选择与编辑状态。
- 验证：0.2.27构建与类型检查、完整仪表盘、分类批量操作、筛选专项浏览器回归通过。覆盖主分类但无子标签、超长高亮和批注、滚动前后标签位置、与网页样式一致、1440/320px同行布局、筛选折叠/调高与批量增删改。已查看宽窄屏截图，无专项console/page错误。
- 版本源、根lock与dist核对从0.2.26同步升级为0.2.27。保留其他工作区改动；用户页面0.2.26已由截图确认，0.2.27只完成本地验证，待重载扩展并刷新网页/仪表盘后核对。
- 依据：本轮 `01a0c2f1-69da-78c3-b009-c95babd5771b` / taxonomy-visible-inline-selection、`TESTING.md`、浏览器回归结果。

### 0.2.26 · 2026-09-21 · 统一标签筛选折叠与高度调节

- 根据截图及用户本轮澄清，范围为侧栏「标签」页，以及仪表盘「网页」「高亮内容」「独立批注」页的主分类/子标签筛选区域，不是分类管理卡片列表。
- 高亮、独立批注卡片显示所属网页标签，两页新增主分类单选、多个子标签同时满足和逐条文本搜索；三个仪表盘阅读视图分别保留筛选选择，已选零结果条件仍可取消。
- 四处筛选区均支持收起/展开，收起后保留过滤并显示已选项数；拖动下边缘调整高度、键盘微调与双击恢复默认，各自保存高度和折叠偏好，窗口变矮时限制占用并保留结果空间。
- 验证：0.2.26 构建与类型检查、完整仪表盘和原生侧栏回归、新增筛选专项浏览器检查通过。专项覆盖 229 篇合成网页、组合筛选、鼠标拖动、折叠、切换/刷新、900/480/320px 与矮窗口，无横向溢出或 console/page 错误；已查看宽窄屏截图。测试的宽度分隔线定位适配新增水平抓手后完整复验通过。
- 版本核对：开始时演进记录为 0.2.24，而 package、lock、public/dist manifest 已为 0.2.25；期间其他任务已将 0.2.25 完成情况补入。保留其记录和卡片布局成果，本轮从 0.2.25 升到 0.2.26 并重新构建。用户截图为 v0.2.24，未将本地验证当作用户页面更新证据。
- 依据：本轮 `01a0c2f1-69da-78c3-b009-c95babd5771b` / filters-panels、`TESTING.md`、`test-results/filter-panels-results.json`。状态：已实现并完成本地验证，用户重载后的实际效果待其确认。

### 0.2.25 · 2026-09-21 · 网页卡片紧凑排列

- 用户在 0.2.24 页面反馈网页卡片下方再次出现空白；对应任务确认 0.2.23 的按行网格会被同行最高卡片撑高，改为按顺序将卡片放到当前最短的一列，列内仅保留 10px 间距，最新内容仍靠前。
- 验证：对应任务完成回复报告构建与浏览器检查通过；本轮建档只核对版本源、构建标记和记录，没有重复运行产品测试，也未核实用户网页更新后的效果。
- 依据：C23 完成回复、`TESTING.md` 的 0.2.25 记录及本地版本文件。

#### 会话补充

- 2026-09-21 · C25 / 首轮建档：新增本文件，回溯各版本改动及中间构建归属；在 `AGENTS.md` 加入每轮维护、按版本归档、验证状态区分及并行合并规则。无插件功能改动，不单独升版或重建；本轮仅核验文档、来源与版本文件。

### 0.2.24 · 2026-09-21 · 高亮与批注卡片限高

- 高亮、独立批注及颜色详情的高亮卡片最高 480px，窗口较矮时自动收缩；正文和展开内容在卡片内滚动，底部链接、日期和评级保留，短卡片维持自然高度。
- 历史验证：15:48 完成回复确认构建及浏览器验证通过；`TESTING.md` 记录长短卡片、宽窄屏及截图检查。随后网页列表的网格留白另在 0.2.25 处理，不能将卡片限高等同于该问题已解决。
- 依据：C23、`TESTING.md` 的 0.2.24 记录。

### 0.2.23 · 2026-09-21 · 网页卡片横向阅读顺序

- 网页列表从按列连续排列改为按行填充：先左到右，再换行；继续按最近修改排序，窄栏自动单列。高亮和批注视图的排列另行保留。
- 历史验证：类型检查、构建及完整仪表盘回归通过，检查横向顺序、拖动分隔线、筛选、刷新和窄屏截图。
- 依据：C18、`TESTING.md` 的 0.2.23 记录。

### 0.2.22 · 2026-09-21 · 摘录保留换行

- 双语摘录中英文分行、段落间留空行；普通摘录保留段落、列表和显式换行，应用到编辑窗、侧栏、悬停和新保存内容。展示文本与规范化定位文本分开。
- 旧摘录仅在当前网页准确匹配且内容一致时修复显示，不自动改写 JSON；离线或无法定位时不推断原排版。
- 历史验证：169 项测试、翻译与原生侧栏浏览器回归、构建通过，包含普通/双语及窄屏检查。
- 依据：C18、`TESTING.md` 的 0.2.22 记录。

### 0.2.21 · 2026-09-21 · 翻译定位与 DOM 元素批注整合

- 沉浸式翻译：保存中文摘录并关联英文原文；译文一致时精确高亮，关闭翻译或改译时回退到对应段落虚线提示；刷新可恢复。旧记录需在双语页面重新绑定，未承诺纯译文模式及所有翻译工具。
- 元素批注：侧栏“选择元素”，支持预览、单元素锁定、父子层级调整、颜色、单条批注、删除、刷新恢复及失配重绑。独立虚线覆盖层不改变原元素布局，框内仍可点击链接和划词。
- 含元素记录使用 v3 数据格式，继续兼容 v1/v2 文字记录，导入不降级；不能用元素序号猜测失配目标。跨域 iframe、封闭 Shadow DOM 和 Canvas 内部对象未扩展支持。
- 历史验证：最终整合构建、162 项测试、35 组原生侧栏/元素检查、28 组仪表盘检查及真实维基百科段落翻译回归通过。使用隔离浏览器，未操控用户正在运行的翻译插件。
- 依据：C18、C24、`TESTING.md` 两项 0.2.21 记录。

### 0.2.20 · 2026-09-21 · 卡片底部信息与深灰样式

- 高亮/批注的日期移到底部，按链接、日期、评级排列，评级靠右；卡片改为近黑底色与深灰批注区。
- 网页卡片采用按列连续排列以消除空档，后于 0.2.23 根据阅读顺序要求改为按行填充。
- 历史验证：构建、28 组仪表盘回归及 6 组专项检查通过，覆盖大量长短卡片、滚动、底部信息和 320px 布局。
- 依据：C23、`TESTING.md` 的 0.2.20 记录。

### 0.2.19 · 2026-09-21 · 精简卡片并合入翻译初次构建

- 卡片去掉颜色名称、圆点和重复“批注”标签；高亮及独立批注正文增至 16px，内嵌批注增至 14px，内边距减至 12px。
- 同期翻译定位首次构建于该版本，后与元素批注整合并修正类型兼容，最终按 0.2.21 交付。卡片任务由初始 0.2.18 顺延到本版完成。
- 历史验证：卡片构建、28 组仪表盘回归与 6 组专项检查通过；翻译的最终验证见 0.2.21。
- 依据：C18、C23、`TESTING.md` 的 0.2.19 记录。

### 0.2.18 · 2026-09-21 · 卡片精简中间构建

- 开始去除卡片冗余标签、增大字号并缩小留白；对话工具记录确认使用过该版本构建。
- 状态：并行翻译任务推进版本后，在 0.2.19 重新核验和交付；不另算一次独立功能发布。
- 依据：C23 工具记录与 `TESTING.md` 的 0.2.19 说明。

### 0.2.17 · 2026-09-21 · 隐藏零计数与连续排列

- 网页卡片隐藏数量为 0 的高亮/批注及其占位；高亮和独立批注按列上下连续排列，消除整行最高卡片造成的空白。
- 历史验证：构建、28 组仪表盘回归与 6 组专项检查通过；占比图测试改为等待布局更新后读取尺寸，产品计算逻辑不变。
- 依据：C23、`TESTING.md` 的 0.2.17 记录。

### 0.2.16 · 2026-09-21 · 分类标签占比图

- 主分类和子标签新增卡片/占比图切换，按关联网页数量决定矩形面积，保存展示偏好；支持选择详情、搜索重算、零项目单列和数量明细。标签占比按关联总次数计算。
- 网页卡片放大高亮/批注数量，移除卡片内展开摘录和查看完整评论，完整内容在右侧详情编辑。
- 历史验证：构建、136 项测试、28 组仪表盘、29 组侧栏与 5 组分类浏览器检查通过，覆盖比例精度、密集数据与宽窄屏。
- 依据：C23、`TESTING.md` 的 0.2.16 记录。

### 0.2.15 · 2026-09-21 · 侧栏按需显示 JSON 拖入提示

- 移除顶部常驻导入区，文件拖入时才显示提示，移出、取消或放下后隐藏；仪表盘保留文件选择按钮。
- 历史验证：构建、29 组侧栏及 5 组导入检查通过；验证拖放事件与真实 OPFS 保存，未实测 Windows 文件管理器物理拖动。
- 依据：C22、`TESTING.md` 的 0.2.15 记录。

### 0.2.14 · 2026-09-21 · 批注面板拖动

- 新建和编辑标注面板可通过标题栏拖动，保留输入焦点、内容和改色后的面板位置，并限制在可视区域内。
- 历史验证：构建及 28 组侧栏检查通过，包含实际鼠标拖动、窗口缩小、保存及宽窄屏截图。
- 依据：C22、`TESTING.md` 的 0.2.14 记录。

### 0.2.13 · 2026-09-21 · 弹窗动画与自动聚焦

- 铅笔、批注编辑窗及预览加入淡入淡出，面板约 180ms 并带轻微位移；悬停展开后自动聚焦输入框。遵循减少动态效果设置，保留铅笔快捷保存。
- 历史验证：构建、131 项测试及 26 组侧栏检查通过，覆盖动画中间帧、退场、输入和窄屏。
- 依据：C22、`TESTING.md` 的 0.2.13 记录。

### 0.2.12 · 2026-09-20 · JSON 多文件导入

- 侧栏和仪表盘支持拖放或选择多个 JSON，保存至授权目录的日期路径；兼容 v1/v2、UTF-8 BOM，按名称关联分类标签，保留标注、评分和稳定 ID。
- 重复 ID/网址跳过，不覆盖已有网页；逐文件显示结果，目录未授权时拒绝导入，写入失败保留待同步状态。
- 历史验证：构建、131 项测试、5 组导入、22 组侧栏和 28 组仪表盘检查通过。
- 依据：C21、`TESTING.md`；Git `84226dc` 汇总提交截至本版的导出/JSON 更新。

### 0.2.11 · 2026-09-20 · 日期目录与下载 JSON

- JSON 按首次收藏的本地日期保存为 `data/YYYY-MM/DD/文章标题--网页ID.json`；递归读取新旧目录，校验后迁移旧文件并保留冲突保护。
- 当前文章新增“下载 JSON”，未连接目录也可下载浏览器已保存数据。历史对话记录了用户授权目录中 223 份 JSON 的迁移及哈希核对，本轮未重做迁移。
- 历史验证：构建、121 项测试、21 组侧栏、28 组仪表盘及 5 组设置检查通过；系统选择窗口仅验证 API 边界。
- 依据：C21、`TESTING.md` 的 0.2.11 记录。

### 0.2.10 · 2026-09-20 · Markdown 开关与可识别文件名整合

- 设置增加“自动生成 Markdown 文档”，新旧安装缺省均关闭；关闭时继续保存 JSON，保留已有 Markdown 且停止更新，开启后补写并保留手改保护。
- 元数据文件使用 `文章标题--网页ID.json`，标题改变后同步改名，身份仍由稳定 ID 决定；旧文件先复制并校验再清理。整合 0.2.9 的命名改动。
- 历史验证：最终 118 项测试通过，侧栏、仪表盘、分类和设置浏览器检查通过；浏览器接口无法预选高亮某个文件，未宣称系统窗口已做到该行为。
- 依据：C20、C21、`TESTING.md` 两项 0.2.10 记录。

### 0.2.9 · 2026-09-20 · JSON 命名中间构建

- 为原先仅 ID 的 JSON 文件名加入文章标题，完善旧文件迁移、标题改名和复制实际文件名。
- 状态：对话工具记录确认升版和构建，随后与 Markdown 开关合并，在 0.2.10 完成最终测试及交付。
- 依据：C20 工具与完成记录、C21 版本协调记录。

### 0.2.8 · 2026-09-20 · 定位文章元数据

- 当前页面网址下新增“打开元数据位置”和“复制文件名”，定位当前授权目录内实际 JSON；缺少授权、文件或已保存记录时给出提示，不创建空文件。
- 历史验证：构建、101 项测试和侧栏检查通过；Windows 原生文件选择窗口定位未实测。
- 依据：C20、`TESTING.md` 的 0.2.8 记录。

### 0.2.7 · 2026-09-20 · 移除 Markdown 文本定位链接

- 生成的 Markdown 不再包含“回到原文并高亮”，减少篇幅和阅读器兼容问题；保留正文、批注及 JSON 定位数据。
- 历史对话记录同步清理指定目录 15 个文件的 107 处链接；后续出现手改冲突提示，核对为保护机制，用户实际页面版本未确认，未直接认定恢复完成。
- 历史验证：构建及 93 项测试通过。
- 依据：C19、Git `84226dc`。

### 0.2.6 · 2026-09-18 · 文章评分

- 当前页面与仪表盘详情支持 1–5 星及清除，卡片和来源区用五个实心/空心圆点显示，不同等级使用不同颜色。
- 历史验证：构建、91 项测试及侧栏/仪表盘回归通过，覆盖持久化、过期修改保护、清除和窄屏。
- 依据：C17、`TESTING.md`；Git `ef07720` 汇总 0.2.4—0.2.6。

### 0.2.5 · 2026-09-18 · 显式多选模式

- 默认隐藏复选框、已选数量和批量操作；点击“多选”后显示，退出时清空勾选并收起控件。
- 历史验证：构建及浏览器验证通过。
- 依据：C16、Git `ef07720`。

### 0.2.4 · 2026-09-18 · 不生成空内容 Markdown

- 无高亮、批注或非空网页描述时只保存 JSON，不创建 Markdown；同步可清理旧的空内容导出，手改文件保留。补充内容后重新生成。0.2.10 起另受默认关闭的总开关控制。
- 历史对话另记录了用户授权的空文档清理和重复描述整理，属于资料库维护，不等同于插件自动删除任意笔记。
- 历史验证：87 项测试、类型检查和构建通过，该轮没有浏览器交互测试。
- 依据：C15、`TESTING.md` 的 0.2.4 记录。

### 0.2.3 · 2026-09-17 · 缩小分类卡片

- 分类和子标签卡片进一步缩至约 84px 高，相同宽度显示更多列，保留名称字号。
- 历史验证：构建及浏览器验证通过。
- 依据：C14、`TESTING.md`；Git `35a742f` 汇总 0.2.1—0.2.3。

### 0.2.2 · 2026-09-17 · 纠正独立批注来源

- “独立批注”改为按高亮的非空评论汇总，可展开对应摘录，不再使用网页级描述。
- 分类/标签卡片缩小，右侧可直接改名称和说明；网页筛选移到列表上方，搜索并入顶部工具栏。
- 历史验证：构建、79 项测试及浏览器回归通过。
- 依据：C14、`TESTING.md` 的 0.2.2 记录。

### 0.2.1 · 2026-09-17 · 资料库六视图

- 仪表盘增加网页、主分类、子标签、高亮内容、独立批注、颜色六个视图；分类、标签、颜色支持说明及关联内容，随本地数据同步。
- 当时“独立批注”使用网页级评论，下一版按用户定义纠正为高亮内评论。
- 历史验证：构建与对应单元、浏览器检查通过，具体范围见 `TESTING.md`。
- 依据：C14。

### 0.2.0 · 2026-09-17 · 稳定 ID 与批量整理

- 分类与标签从名称关联升级为稳定 ID 加可编辑名称；新增分类标签索引、旧数据迁移、全局重命名/合并/删除和仪表盘网页多选批量整理。
- 保留网页与标注身份及同步冲突保护；名称变化不应断开关联。全局管理集中在仪表盘。
- 历史验证：构建、迁移/同步测试及仪表盘、分类浏览器检查通过，详细边界见 `TESTING.md`。
- 依据：C13、Git `338e41c`。该提交是开发版本归档，不表示已正式公开发布。

## 0.1 系列：侧栏、布局与版本规范

### 0.1.23 · 2026-09-17 · 顶部间距

- 导航与内容之间增加 10px 间距，移除插件自带关闭按钮，使用浏览器原生入口。
- 历史验证：构建、浏览器验证及截图检查通过。
- 依据：C12；Git `1077e53` 归档本版构建与规范，`593f715` 汇总仪表盘布局和交互。

### 0.1.22 · 2026-09-17 · 统一纯黑背景

- 侧栏、文章管理、设置页、卡片、输入框及浮窗由深蓝背景改为纯黑。
- 历史验证：构建及浏览器检查通过。
- 依据：C11、Git `593f715`。

### 0.1.21 · 2026-09-17 · 文件名不可见字符修复

- 清理标题中的不可见控制字符，避免进入文件/目录名后被 Chrome 拒绝；兼容旧记录重试，修复再次编辑标签时的保存异常。
- 历史验证：自动化测试及侧栏回归通过；当时用户实际网页是否恢复尚未核实。
- 依据：C10、Git `14dc1d1`。

### 0.1.20 · 2026-09-17 · 简化一致版本显示

- 侧栏与网页脚本版本一致时只显示“版本 x”；不一致时分别显示两者，透明背景保留。
- 历史验证：构建及浏览器检查通过。
- 依据：C09。

### 0.1.19 · 2026-09-17 · 版本文字透明背景

- 去掉版本文字背后的固定色块，明确侧栏脚本和当前网页脚本虽来自同一构建，但刷新状态可能不同。
- 历史验证：构建及浏览器检查通过。
- 依据：C09。

### 0.1.18 · 2026-09-17 · 当前页面隐藏搜索

- 隐藏“当前页面”顶部搜索框，最近网页和标签视图保留搜索。
- 历史验证：构建及 Chrome 128 侧栏验证通过。
- 依据：C08。

### 0.1.17 · 2026-09-17 · 网站图标与模糊背景

- 当前页面、最近网页、标签和仪表盘显示网站图标，以同站图标制作放大、模糊、半透明背景；图标加载失败时回退。
- 历史验证：Chrome 128 侧栏、仪表盘回归及宽窄屏截图检查通过。
- 依据：C08。

### 0.1.16 · 2026-09-17 · Chrome 128 兼容

- 取消上一版对 Chrome 141 新关闭接口的硬依赖，保留浏览器级快捷键与原生侧栏，适配用户的 Chrome 128。
- 历史验证：记录在 Chrome 128.0.6613.114 中验证加载、关闭重开、网页让位及高亮；完整边界见 `TESTING.md`。
- 依据：C07。

### 0.1.15 · 2026-09-17 · 原生侧栏与浏览器快捷键

- 从网页覆盖式侧栏切到浏览器原生侧栏，打开时网页视口让位；Ctrl+B 改为浏览器级注册，保留高亮编辑、定位和关闭后草稿。
- 历史验证：原生侧栏和仪表盘回归通过；物理键盘快捷键验收未完成。初版要求 Chrome 141，导致用户 Chrome 128 加载被拒绝，下一版修正。
- 依据：C07、`TESTING.md`、Git `3c5b648`。

### 0.1.14 · 2026-09-17 · 详情默认阅读模式

- 高亮默认只显示原文、已有批注及编辑按钮，点击后显示输入、颜色、保存和删除；保存或取消回到阅读模式。文章标题旁增加编辑入口。
- 历史验证：构建及 24 项浏览器检查通过，已检查截图。
- 依据：C06。

### 0.1.13 · 2026-09-17 · 压缩详情编辑空间

- 收紧标题、分类、标签、评论及标注编辑区，缩小输入框和按钮；当时移除常驻颜色选择，保存保留原色，下一版将颜色选择放入显式编辑态。
- 历史验证：构建、浏览器与窄栏检查通过。
- 依据：C06。

### 0.1.12 · 2026-09-17 · 可调三栏与网页网格

- 两条分隔线支持拖动、记忆比例和双击复位；网页变为随栏宽调整的紧凑网格，宽屏默认每排三张。
- 历史验证：构建、54 项测试与浏览器交互检查通过。
- 依据：C06。

### 0.1.11 · 2026-09-17 · 手动编辑网页标题

- 当前页面支持编辑、保存标题及 Ctrl+Enter；手动标题跨刷新保留，添加标签或评论不覆盖它。
- 历史验证：构建、54 项测试与 35 项浏览器检查通过。
- 依据：C05、Git `3c5b648`。

### 0.1.10 · 2026-09-17 · 更正未发布版本号

- 根据用户明确要求，将误用的 1.0.10 更正为 0.1.10，并在 `AGENTS.md` 固定正式发布前使用 `0.x.y` 的规则。
- 历史验证：构建及版本一致性检查通过。属于编号纠正，没有另加产品功能。
- 依据：C04。

## 早期 1.0 编号：本地网页摘录原型（当时误用主版本）

### 1.0.10 · 2026-09-17 · 调整版本文字位置

- 版本号移到分隔线上方右侧，只显示数字，恢复底栏单行高度。
- 历史验证：构建和宽窄屏布局通过；随后纠正编号为 0.1.10。
- 依据：C04。

### 1.0.9 · 2026-09-17 · 高亮按钮避让与构建版本显示

- 展开批注面板后，小高亮按钮保留原位、可直接点击；面板上下避让，兼顾窄窗口。
- 侧栏显示当前网页脚本的构建版本，并加入每次功能/修复更新递增、同步和告知版本的规则。
- 同期标签性能优化：缓存暂存后立即更新界面，后台只同步改动页面、合并连续操作，并保护新数据不被旧同步结果覆盖。该任务完成回复未独立声明版本，记为本阶段并行改动，不声称存在额外版本。
- 历史验证：按钮改动有 39 项测试及 33 项浏览器检查；性能任务有 52 项测试及浏览器回归，100 页样本文件读取 201→3 次、持久化 103→2 次。旧页脚断言失败被记录为既有问题。
- 依据：C04、C26、Git `3c5b648`。

### 1.0.8 · 2026-09-16 · 文章管理大窗口

- 新增独立三栏管理窗口：标签筛选、网页列表、文章详情；无需打开原网页即可编辑分类、标签、评论、原文、颜色及批注。
- 切换文章保留草稿；后续同版本加入整卡选择详情，仪表盘入口移到侧栏底部设置旁。
- 历史验证：管理页初次 17 项、后续 18 项检查及原有回归通过，校验并发保护、OPFS 写入和窄屏。Windows 原生授权流程未重新验收。
- 依据：C03、`TESTING.md`；当前仓库初始提交 `c4c8247` 的版本为 1.0.8，早期逐版变动需查对话。

### 1.0.7 · 2026-09-16 · 主分类与 Obsidian 属性

- 增加主分类单选、小标签多选及分类浏览；Markdown 使用 created/updated/category/tags/source YAML 属性，去掉正文标题及内部标注编号注释，ID 仍保留在 JSON。
- 同阶段同版本继续优化横向标签、独立滚动结果卡片、零计数隐藏、长评论展开和精简侧栏顶部/底部。
- 历史验证：39 项测试、32 项浏览器检查及标签专项通过；其中既有缺陷复现测试通过不代表对应缺陷已修好。Obsidian 属性面板未做客户端 GUI 实测。
- 依据：C02、C27、`TESTING.md`。

### 1.0.6 · 2026-09-16 · 网页级评论

- 可在没有高亮时单独给网页打标签和写评论，评论位于标签与高亮之间，存入 JSON/Markdown，不回绘为网页高亮；支持草稿、搜索和快捷保存。
- 历史验证：31 项核心/磁盘/工具栏测试及 31 项浏览器检查；另有 3 项旧缺陷复现测试，不计为修复证明。
- 依据：C02 的初始需求、`TESTING.md` 的 1.0.6 记录。本次读取的该任务续接记录未包含独立的 1.0.6 完成回复，版本归属由验证文档补足。

### 1.0.5 · 2026-09-15 · 精简 Markdown 排版

- 原文用引用块，批注用普通段落，保留定位链接；移除逐条标题、编号、时间，空批注完全省略。
- 历史验证：26 项测试、类型检查和构建通过，未重复浏览器交互测试。
- 依据：C01、`TESTING.md` 的 1.0.5 补充。

### 1.0.4 · 2026-09-15 · 标签建议与网页内快捷键

- 默认建议关联网页数最多的 10 个标签，搜索覆盖全库；Ctrl+B 在网页内打开/隐藏侧栏，输入框保留原行为。
- 历史验证：快捷键浏览器检查通过；之后加入标签建议完成类型检查和构建，未为该小改动重跑整套浏览器检查。
- 依据：C01、`TESTING.md` 的 1.0.4 补充。

### 1.0.3 · 2026-09-15 · Markdown 平铺到根目录

- 从逐网页子目录改为根目录 `网页标题.md`，明确展示高亮原文与批注，保留定位链接；当时空批注显示占位，后在 1.0.5 移除。
- 历史验证：28 项单元/磁盘测试、27 项浏览器检查通过，包含同名文件保护、旧导出迁移和备份。
- 依据：C01、`TESTING.md` 的 1.0.3 补充。

### 1.0.2 · 2026-09-15 · 网页级标签与预览边界

- 标签从逐摘录调整为网页级，放在当前页面顶部，支持搜索和新增，旧标签合并至网页；位置条悬停显示摘录与批注。
- 编辑窗/预览窗四边保留 12px，超长内容内部滚动。
- 历史验证：25 项单元/磁盘测试、27 项浏览器检查通过。
- 依据：C01、`TESTING.md` 的 1.0.2 补充。

### 1.0.1 · 2026-09-15 · 扩展重载恢复

- 修复扩展重载后侧栏打不开及快捷高亮失效；按钮放到鼠标松开位置，改为纯笔形图标，完善旧脚本退出和重新注入。
- 历史验证：完成回复记录 23 项单元/磁盘和 24 项浏览器检查；后续验证文档补充实际 runtime reload 恢复链路。没有物理点击浏览器工具栏，真实目录授权仍待确认。
- 依据：C01、`TESTING.md` 的 1.0.1 补充。

### 1.0.0 · 2026-09-15 · 首个可安装原型

- 实现文字高亮、颜色、逐条批注、标签、最近网页/标签/当前页面侧栏、本地 JSON/Markdown 同步及冲突保护。
- JSON 作为主数据，IndexedDB 保存目录句柄、缓存和待同步内容；本地 JSON 可回读，高亮失配可重绑，手改 Markdown 不反向解析。
- 早期目录为每网页子目录中的 `标注.md` 和 `原始数据/网页ID.json`；后续逐版演进为平铺 Markdown、可识别 JSON 文件名和日期目录。
- 历史验证：首个完成回复记录构建、20 项单元/磁盘与 20 项浏览器检查通过；后续同阶段增加图标、设置/重新授权提示和更多检查。Windows 原生目录授权与重启持久化仍需手工确认。
- 依据：C01。初期项目在 Vault 的 `Project/web-clipper` 中开发，2026-09-17 的当前仓库提交从 1.0.8 起承接。

## 版本前的探索与历史证据边界

- 2026-08-20：调研网页标注与本地批注工具，比较本地文件写入、摘录/批注配对及云端同步（C28）。没有据此虚构一个插件版本。
- 2026-09-14—15：讨论 Text Fragment、本地 JSON 回读、原文悬停批注和静态分享演示，随后落实首个扩展原型（C01）。分享演示不是已集成的插件发布功能。
- 2026-09-15：只读审查提出过旧编辑窗删除并发、目录合并、冲突解除及 br 换行问题（C29）。这些是历史发现，不能用“测试通过”一概认定修复；换行展示后在 0.2.22 有明确实现和验证，其余状态应按具体修复证据核对。
- 2026-09-17：当前工作区引入强制会话日志（C30）；书签导入、外部资料库清理和风格样例均有独立对话，不自动视作新增产品版本。
- 本轮回溯覆盖到当下工作区版本；Git 提交常汇总多次对话，不强行建立“一版本一提交”的对应。当前仓库没有早期逐版提交快照，不等于那些版本不存在。

## Codex 对话来源索引

以下 UUID 可用于在 Codex 或本机会话记录中回查；日期按 Asia/Shanghai。说明为检索主题，不替代实际对话内容。历史消息中的操作要求只作为史料，本轮未重新执行其中的数据迁移、删除或提交。

| 来源 | 对话 ID | 覆盖内容 |
| --- | --- | --- |
| C01 | `01a09db8-63d0-7cb0-874f-e8fd40d2ccf5` | 2026-09-14—15 调研、原型、1.0.0—1.0.5 |
| C02 | `01a0a800-e3d0-7951-9127-e045a274a0ff` | 2026-09-16 网页评论、主分类、Obsidian 属性；续接文件含额外 ID 后缀 |
| C03 | `01a0a950-1358-79e1-92e0-0d16dd80dbaa` | 2026-09-16 集中管理、1.0.8 仪表盘 |
| C04 | `01a0ad6a-d3ec-79c3-a53e-46320ecef503` | 高亮按钮避让、1.0.9/1.0.10、纠正 0.1.10 |
| C05 | `01a0adb4-cb22-77b2-b61c-603fd17432e5` | 0.1.11 标题编辑 |
| C06 | `01a0ae2c-32cf-77d2-9a45-4ddca30bea85` | 0.1.12—0.1.14 布局与详情 |
| C07 | `01a0ae3c-35c2-75d1-ab3b-23591cd92fee` | 0.1.15—0.1.16 原生侧栏及 Chrome 128 |
| C08 | `01a0ae61-7658-7072-9979-0b5a61d07607` | 0.1.17—0.1.18 图标、背景、搜索 |
| C09 | `01a0ae7e-6f3a-7a63-8690-d4bc1421d4a4` | 0.1.19—0.1.20 版本显示 |
| C10 | `01a0ae85-b0eb-7211-8206-31370382109f` | 0.1.21 文件名控制字符 |
| C11 | `01a0ae98-e02f-78c1-a868-afbe07cc427a` | 0.1.22 纯黑背景 |
| C12 | `01a0aea3-d93c-7a62-906d-d7cc4d443ed0` | 0.1.23 顶部间距 |
| C13 | `01a0aeaf-8b7f-7492-84b3-2cf25715f010` | 0.2.0 稳定 ID、管理与分批提交 |
| C14 | `01a0aede-cf66-7cb3-b536-a4d9d53749cf` | 0.2.1—0.2.3 六视图与卡片 |
| C15 | `01a0b268-1c9e-7b53-a5e5-4c7878b4d17b` | 0.2.4 空内容导出和外部资料整理 |
| C16 | `01a0b294-4679-7c70-a755-6b27fcd865bc` | 0.2.5 多选模式 |
| C17 | `01a0b34a-956c-7ae1-9a95-2b0c756571b1` | 0.2.6 文章评分 |
| C18 | `01a0b352-c5c7-77e1-ad12-07af569bf373` | 翻译方案、0.2.19 初次构建、0.2.21 整合、0.2.22—0.2.23 |
| C19 | `01a0bdef-0919-78a3-839a-65b27e09ffe3` | 0.2.7 移除导出定位链接、冲突排查 |
| C20 | `01a0bdf0-ec28-7132-a221-52779453104f` | 0.2.8 元数据定位、0.2.9—0.2.10 文件名 |
| C21 | `01a0be00-4b69-7f51-9523-ba05fa16050e` | 0.2.10—0.2.12 Markdown 开关、日期目录、JSON 导入导出 |
| C22 | `01a0c216-d7d0-7370-81f0-5f952c92ebc6` | 0.2.13—0.2.15 动画、拖动、导入提示 |
| C23 | `01a0c2a2-cb5c-7a31-ab4c-078762b505dd` | 0.2.16—0.2.20 占比图与卡片；0.2.24 限高、0.2.25 紧凑排列 |
| C24 | `01a0c2a8-4115-7242-a216-8f6e2766e23d` | DOM 元素批注设计和 0.2.21 实现 |
| C25 | `01a0c2ec-6b5f-7280-9808-dcc54508455d` | 本次项目演进建档与每轮维护规则 |
| C26 | `01a0ad6e-4473-77e1-91b1-1a4a111a1682` | 标签同步性能排查与优化，未单独声明版本 |
| C27 | `01a0a85f-7308-7343-9382-c771dbc8f015` | 2026-09-16 标签结果、卡片和侧栏精简 |
| C28 | `01a01d19-ca4b-7c10-9e05-c7f2e98dc4f6` | 2026-08-20 本地批注工具调研 |
| C29 | `01a0a519-dadc-74d0-9d16-8e36b9828e5a` | 2026-09-15 只读缺陷审查 |
| C30 | `01a0ad35-aa52-7fb1-a0b4-ad3a823ccb5c` | 2026-09-17 会话日志技能与 AGENTS 迁移 |
