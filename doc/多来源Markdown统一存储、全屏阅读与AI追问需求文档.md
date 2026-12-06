# LocalMark 需求文档：多来源 Markdown 统一存储、全屏阅读与 AI 追问闭环

> 状态：草案待评审（供 LocalMark 仓库开发使用）
> 日期：2026-12-06
> 关联现状：`server/app/db.py`、`server/app/routes/`、`src/VideoWorkbench.tsx`

---

## 1. 背景与目标

LocalMark 目前已经具备网页划词标注、视频字幕/ASR 整理与全屏精读标注、云端 SQLite 同步与网页版能力。下一步目标是把分散在本地仓库和播客中的文字化内容统一纳入 LocalMark 服务器，并打通“任意内容划词提问 → AI 读取并写回 Markdown 解答 → 在原标注下连续追问与验收”的闭环。

### 本期核心目标
1. **多来源 Markdown 统一入库**：在现有网页与视频基础上，支持导入本地 Vault 的 Markdown 文档（`_AI生成/` 及按白名单选定的其他目录）与小宇宙播客转写稿，统一存储到 LocalMark 服务器。
2. **全屏阅读与标注页通用化（含目录）**：复用现有视频整理后的全屏精读标注页面，升级为通用 Markdown 阅读与标注页，增加目录（TOC）；侧边栏点击“无原始网页”的条目时直接全屏打开，不再使用悬浮窗。
3. **标注下挂接 AI 追问线程（Thread）**：支持在任意来源（网页、公众号、知乎、视频稿、播客稿、本地 MD）的标注上发起提问，路由给外部 AI 读取并写回一小坨 Markdown 解答，解答直接挂在原标注下，支持继续追问与验收。
4. **开放给外部 Agent 的标准读写接口**：提供稳定的 HTTP API（及鉴权方式），供任意 AI 客户端（Antigravity、Claude Code、Codex、Hermes 等）通过 CLI / Skill 读取待处理标注、提交回复，以及在生成 Markdown 文档后自动推送入库。

### 本期明确不做
- **不做原文档 diff 修改**：代码和项目文档的改稿 diff 继续交给 Git 和 VS Code 的 Markdown Reader；本需求中的 AI 回复不修改原文，而是作为回复块挂在标注下方。
- **不做反向抓取闭源 AI 客户端的聊天记录**：标注与追问统一发起并存储在 LocalMark 服务器，外部 AI 客户端只作为 API 调用方接入。
- **暂不做自动聚类/主动浮现简报**：优先把统一存储、阅读体验、标注与 AI 追问闭环跑稳。

---

## 2. 内容来源与入库策略

所有内容在服务器端统一纳入可检索体系，按 `source_type` 区分来源形态：

| `source_type` | 说明 | 原始 URL | 侧边栏点击行为 |
|---|---|---|---|
| `web` | 普通网页、公众号、知乎、Reddit（现有） | 有 | 打开原始网页（保持现状） |
| `video_transcript` | B 站、YouTube、GDC Vault 整理稿（现有） | 有（原视频链接） | 打开全屏阅读标注页（页内保留原视频跳转） |
| `podcast_transcript` | 小宇宙（后续可扩展机核）播客转写稿（新增） | 有（原单集链接 + 音频直链） | 打开全屏阅读标注页（页内保留原单集/时间戳跳转） |
| `markdown_doc` | 本地 Vault 导入的 Markdown 文档（新增） | 无（存规范化 `source_path`，如 `_AI生成/AI/xxx.md`） | 直接打开全屏阅读标注页 |

### 2.1 本地 Markdown 文档如何同步进服务器
- **源头原则**：本地 Vault 中的 `.md` 文件继续保留在本地（不影响 Git、Obsidian 和本地 Agent 读写）；服务器保存正文快照、元数据及全部标注/追问线程，避免双向修改原文导致同步冲突。
- **导入范围（目录白名单）**：
  - 默认包含：`_AI生成/`，以及用户配置的其余手写笔记目录（如 `Games/`、`AI/`、`Project/`、`杂谈/`）。
  - 默认排除：`对话日志/`、`_WebCollection/`、`.agents/`、`.git/`、`node_modules/` 等系统/流水目录。
  - 通过 `doc_origin` 字段区分 `ai_generated` 与 `handwritten`，便于前端按来源筛选，避免手写原创和外部摘录在默认列表里混淆。
- **存量与增量同步机制**：
  - 提供一个轻量本地 CLI 同步脚本（`sync-markdown`）：扫描白名单目录，解析 YAML frontmatter（标题、tags、分类），计算正文 `sha256`。
  - 使用确定性 `page_id`（基于规范化相对路径生成），调用服务器批量/单条 upsert 接口：
    - 文件未变更（`content_sha256` 一致）：跳过；
    - 文件新增或正文更新：更新服务器正文与 `pages_fts` 索引，**保留该文档下已有的标注与追问线程**（若定位锚点受正文改写影响，标注退化为“文档级/段落模糊匹配”而不丢失）。
- **未来与 Agent Skill 的衔接**（后端完成后再改造 Skill）：
  - `obsidian-doc-creator` 等 Skill 在本地落盘 Markdown 后，调用同一个单文件上传接口/CLI，实现新生成文档自动入库。

### 2.2 小宇宙播客转写为 Markdown（新增来源）
- **音频提取**：输入小宇宙单集链接，解析页面 `<meta property="og:audio">` 获取 `.m4a` 音频直链及节目标题、主播、简介等元数据。
- **语音转文字（ASR）升级**：
  - 现有 `server/app/services/asr.py` 使用服务器 CPU 跑 `SenseVoice-Small (int8)`，针对 1–2 小时多人中文播客存在耗时长、无说话人分离、专业词识别弱的问题。
  - 新增可配置的云端 ASR 后端（优先接入**火山引擎豆包录音文件识别大模型 API** 或 **阿里云百炼 Paraformer/Fun-ASR API**），直接提交公网音频 URL，输出带**说话人区分 + 时间戳**的原始逐字稿，不占用轻量服务器 CPU。
  - 保留原有本地/免费路径作为兜底。
- **清洗与落盘**：复用 `server/app/services/video_clean.py` 的 DeepSeek 整理管线，按话题分段并保留关键时间戳，保存为 `source_type = podcast_transcript` 的 Markdown 文档。

---

## 3. 后端数据模型与 API 设计

基于现有 `server/app/db.py`（SQLite WAL + FTS5）平滑扩展，不推倒重来。

### 3.1 `pages` 表扩展（或元数据映射）
保留现有 `pages` 表主结构，补充/规范化以下字段（可直接加列或由后端统一索引维护）：
- `source_type TEXT NOT NULL DEFAULT 'web'`（`web` | `video_transcript` | `podcast_transcript` | `markdown_doc`）
- `doc_origin TEXT NOT NULL DEFAULT ''`（`ai_generated` | `handwritten` | `xiaoyuzhou` | `bilibili` 等）
- `source_path TEXT NOT NULL DEFAULT ''`（本地 MD 相对路径，用于幂等同步与回跳）
- `content_sha256 TEXT NOT NULL DEFAULT ''`（增量同步判重）
- `markdown_body TEXT NOT NULL DEFAULT ''`（`markdown_doc` / `podcast_transcript` / `video_transcript` 的完整 Markdown 正文；同步写入 `pages_fts` 参与全文检索）

### 3.2 新增表：`annotation_threads` 与 `annotation_replies`
为了支持任意标注挂接多轮 AI 追问、独立状态流转以及给外部 AI 高效查询，新增两张表（而不是只埋在巨大的 `pages.data_json` 里）：

```sql
-- 每条需要 AI 协作或带追问的标注对应一条 thread
CREATE TABLE IF NOT EXISTS annotation_threads (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_id TEXT NOT NULL,
  annotation_id TEXT NOT NULL,         -- 对应页面内的划词标注 ID
  quote_text TEXT NOT NULL DEFAULT '', -- 被划中的原文片段
  heading_context TEXT NOT NULL DEFAULT '', -- 所属章节标题，便于 AI 理解上下文
  color TEXT NOT NULL DEFAULT 'yellow',
  question TEXT NOT NULL DEFAULT '',   -- 用户的提问/批注内容
  need_ai INTEGER NOT NULL DEFAULT 0,  -- 0=纯笔记，1=需要 AI 处理
  status TEXT NOT NULL DEFAULT 'note', -- note | open | pending_review | resolved
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_threads_user_status ON annotation_threads(user_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_threads_page ON annotation_threads(user_id, page_id);

-- 挂在标注下面的多轮 Markdown 追问与 AI 解答
CREATE TABLE IF NOT EXISTS annotation_replies (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES annotation_threads(id) ON DELETE CASCADE,
  parent_reply_id TEXT,                -- 支持从某条 AI 回复继续展开子分支（可选）
  role TEXT NOT NULL,                  -- 'user' | 'assistant'
  body_markdown TEXT NOT NULL,         -- 标准 Markdown 内容
  model_name TEXT NOT NULL DEFAULT '', -- 回复所用的 AI/模型标识
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_replies_thread ON annotation_replies(thread_id, created_at ASC);
```

### 3.3 状态流转规则
- `note`：普通高亮/笔记（`need_ai = 0`），不进入 AI 待处理队列。
- `open`：用户勾选“交给 AI 解答”或在已有线程下发出新追问，进入 AI 待处理队列。
- `pending_review`：外部 AI 通过接口提交 Markdown 回复后自动流转为此状态，前端提示“待验收”。
- `resolved`：用户审阅完毕点击确认解决；若用户后续在同一线程继续追问，状态重新回到 `open`。

### 3.4 新增 REST API（供前端与外部 Agent 共用）

**鉴权**：新增长期可用的 **Personal API Token（Bearer Token）**（复用或扩展现有 `sessions` / `api_tokens`），供本地同步脚本与外部 AI Agent Skill 使用，免去人工重复登录。

1. **文档导入与同步**
   - `PUT /api/v1/docs/markdown`：按 `source_path` 幂等上传/更新一篇 Markdown 文档（含 `title`、`markdown_body`、`tags`、`category`、`doc_origin`、`content_sha256`）。
   - `POST /api/v1/docs/markdown/batch-check`：批量传 `{source_path, content_sha256}`，返回哪些文档需要上传，减少全量扫描流量。
   - `POST /api/v1/podcasts/xiaoyuzhou`：提交小宇宙单集链接，异步完成音频提取 + 云端 ASR + DeepSeek 整理并写入 `pages`。
2. **AI 标注读写与追问**
   - `GET /api/v1/threads?status=open&page_id=...`：拉取待处理的标注列表（返回原文引文 `quote_text`、章节上下文、文档标题、用户提问及已有对话历史）。
   - `GET /api/v1/docs/{page_id}/content`：按需获取所属文档的完整 Markdown 正文（供 AI 补充上下文）。
   - `POST /api/v1/threads/{thread_id}/replies`：提交一条回复（`role: "assistant" | "user"`，`body_markdown`，`model_name`）。AI 提交后自动将 thread 状态更新为 `pending_review`；用户追问后自动更新为 `open`。
   - `PATCH /api/v1/threads/{thread_id}`：更新状态（如用户点击验收设为 `resolved`）或修改提问/颜色。

---

## 4. 前端阅读与标注体验改造

### 4.1 通用全屏阅读页（基于 `VideoWorkbench` 升级）
将现有视频整理后的全屏精读页面抽离为通用的 `DocumentReader` 全屏视图：
- **三栏布局（响应式，侧栏可折叠）**：
  - **左栏：目录（TOC）**：自动解析 Markdown 标题层级（`H1`–`H4`），支持点击平滑滚动、滚动联动高亮当前章节、记住折叠状态。
  - **中栏：Markdown 正文阅读与划词区**：完整渲染标准 Markdown（标题、列表、表格、代码块、引用、图片）；支持划词选色、写批注，并保留一键勾选「交给 AI 解答」。
  - **右栏：标注与 AI 追问面板**：展示当前文档的全部标注；点击某条标注时展开其下方的 Markdown 追问线程（含 AI 回复渲染、继续追问输入框、「确认验收」按钮）。
- **标注颜色与动作统一**：
  - 划词浮窗保留颜色选择 + 文本输入；默认回车保存为普通笔记（`note`），勾选「交给 AI」或按快捷键提交为 `open` 任务。

### 4.2 侧边栏与仪表盘导航规则
- 点击 `source_type = web`：维持现有行为，打开或切到原网页标签。
- 点击 `source_type IN (markdown_doc, video_transcript, podcast_transcript)`：直接在新标签页全屏打开 `DocumentReader`，不再以小悬浮窗展示。
- 仪表盘增加两类基础筛选：
  - **按来源类型筛选**（全部 / 网页 / 视频 / 播客 / 本地 AI 稿 / 本地手写稿）；
  - **按 AI 追问状态筛选**（待 AI 回复 `open` / 待我验收 `pending_review` / 已解决 `resolved`），方便集中处理所有页面里提过的问题。

---

## 5. 与外部 Agent Skill 的对接约定（二期）

待 LocalMark 后端接口上线后，在主 Vault（`快捷指令`）侧补齐两个极薄的 Skill 接入点：
1. **文档自动入库**：在 `obsidian-doc-creator` 保存 `_AI生成/` 文档后，自动调用 `PUT /api/v1/docs/markdown` 推送到 LocalMark 服务器。
2. **标注问答 Skill（如 `localmark-qa`）**：在任意 AI 客户端说“处理一下 LocalMark 里的待回复标注”时，Agent 调用 `GET /api/v1/threads?status=open` 拉取问题与上下文，生成 Markdown 解答后调用 `POST /api/v1/threads/{id}/replies` 写回服务器，供用户在全屏页或网页上直接查看与验收。

---

## 6. 建议实施顺序与验收标准

| 阶段 | 范围 | 验收标准 |
|---|---|---|
| **P1：后端统一存储 + 同步脚本** | `pages` 扩展字段、`annotation_threads` / `annotation_replies` 表、API Token 鉴权、Markdown 同步与线程读写接口、本地 `sync-markdown` CLI | 运行脚本能将 `_AI生成/` 批量幂等同步至服务器；二次运行无重复写入；能通过 curl/脚本完成 `open` 拉取与 `reply` 写回 |
| **P2：全屏阅读页（含 TOC）与追问 UI** | `DocumentReader` 全屏页（左侧目录 + 中间渲染划词 + 右侧追问线程）、侧边栏无原网页条目全屏直达、仪表盘来源与状态筛选 | 点击任意已同步的 `_AI生成/` 文档可全屏打开并正常跳转目录；划词提问后，通过接口写入 Markdown 回复能在页面正确渲染并完成验收 |
| **P3：小宇宙播客接入** | 小宇宙 `og:audio` 解析 + 云端 ASR（豆包/百炼）+ DeepSeek 分段洗稿入库 | 输入一条 1 小时小宇宙链接，自动生成带说话人与时间戳的 Markdown 并可在全屏页正常阅读、划词与追问 |
| **P4：Agent Skill 对接** | 更新 `obsidian-doc-creator` 自动推送 + 新增 `localmark-qa` 问答 Skill | 在 Vault 新生成研报后自动出现在 LocalMark；在任意 AI 客户端一句话即可拉取并回复服务器上的全部 `open` 标注 |
