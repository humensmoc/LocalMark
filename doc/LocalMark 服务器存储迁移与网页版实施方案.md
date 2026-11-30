---
tags:
  - Project
date: 2026-11-30
---

# LocalMark 服务器存储迁移与网页版实施方案

## 摘要

把 LocalMark 从「本地文件夹 + Git 搬运」改成「服务器为主存储 + 本地保留」，并新增独立网页版与分享链接。目标聚焦四件事：不再用 Git 同步数据、图片多端同步、手机直接看网页版、高亮内容用链接分享。

本次修订（2026-11-30）结合香港 2 核 4G / 50G 轻量机现状与单人使用规模，将数据库降重为 SQLite（WAL + FTS5）并保留 Repository 抽象；关闭公开注册改走 CLI 建号，采用单域名 + Cookie/Bearer 双鉴权；补齐分类标签（Taxonomy）同步、基于 `sync_seq` 的增量拉取与软删除（Tombstone）、离线写队列、图片先传后存两阶段一致性、分享页白名单图片路由、以及脱离 Git 后的自动异地备份。

## 关键词

LocalMark、Chrome 扩展、IndexedDB、File System Access API、双存储、FastAPI、SQLite WAL、FTS5、增量同步、软删除、媒体上传、网页版、分享快照、Cloudflare Tunnel

## 相关文档索引

- [[LocalMark云端存储、登录、同步冲突与分享架构]] — 2026-10-27 早期架构讨论与组件原理说明。
- [[从SSH进入Ubuntu服务器到Umami接入GitHub Pages]] — 域名与 Cloudflare Tunnel 部署背景。

## 一、现状与约束

LocalMark 仓库在 `/Users/ahs/Project/AI/LocalMark`（云端开发分支 `cloud-storage`）。当前数据分三处：

```text
浏览器 IndexedDB（src/db.ts）
→ 暂存库、页面状态与缓存

用户授权本地目录（src/files.ts 的 DirectoryFiles）
→ data/<id>.json、标注 Markdown、media/<pageId>/<uuid>.png、分类标签.json

SyncEngine（src/sync.ts）
→ 读取 JSON、检测外部修改、写回文件、处理分类标签与冲突
```

关键事实与运行约束：

- **数据规模**：`_WebCollection` 约 401 个页面 JSON、132 个 Markdown、`分类标签.json`，元数据共约 13 MB；被引用图片 35 张，总量估计 30–60 MB（Mac 本机 6 张，其余 29 张在另一台电脑本地目录中）。
- **已有原型**：`server/` 已有 Python 标准库 + SQLite 原型（`app.py`，324 行），实现注册、登录、`/api/pages` 增删改查、`If-Match` revision 与 409 冲突；但缺少媒体上传、分类标签同步、增量游标/软删除、网页版与分享，且 `update_page` 未校验 `rowcount`，存在并发覆盖缺陷。
- **服务器现状**：香港阿里云轻量应用服务器（`liserverlite`，2 核 4G / 50G SSD），已运行 `steamcat`（23+ GB SQLite）、Umami + PostgreSQL 与 `cloudflared`。内存与磁盘均需克制，避免新增重型常驻组件。

## 二、目标架构

采用**单域名部署**（`https://localmark.humensmoc.com` 同时托管静态网页版与 `/api/*`），消除前后端跨域与 Cookie 问题：

```text
Chrome 扩展（保留）                        独立网页版（新增）
├── LocalFileStore（保留）                 ├── 登录 / 浏览 / 搜索 / 阅读
├── RemoteApiStore（Bearer Token）         ├── 移动端适配（HttpOnly Cookie）
└── HybridStore（IndexedDB + Outbox）      └── 公开分享页 /share/{token}

            HTTPS 单域名：localmark.humensmoc.com（Cloudflare Tunnel）
            ├── /          → 静态前端（React 网页版 + 分享页）
            └── /api/*     → FastAPI + Uvicorn
                             ├── Auth（关闭公开注册，Cookie + Bearer 双鉴权）
                             ├── Sync（sync_seq 增量游标 + 软删除 Tombstone）
                             ├── Pages（revision / If-Match + FTS5 检索）
                             ├── Taxonomy（分类标签独立 revision 同步）
                             ├── Media（先传图后存页 + 分享白名单路由）
                             └── Shares（只读快照 + 随机 Token）

            SQLite（WAL + FTS5，元数据与索引）
            服务器本地盘（media/<pageId>/<uuid>.png）
            定时异地备份（sqlite3 .backup + media/ → rsync 到家里 NAS）
```

主数据源唯一：服务器。IndexedDB 做本地缓存与离线写队列，本地文件夹退居导入导出与备份，不做三向自动双向写。

## 三、关键设计决策

### 1. 数据库选型：SQLite（WAL + FTS5）优先

当前单人使用、数据量 ~13 MB、服务器 4G 内存偏紧，第一阶段直接用 **SQLite（WAL 模式 + FTS5 全文检索）**，不单独起第二个 PostgreSQL 容器，也不与 Umami 的 Postgres 实例强耦合（保留未来随时停掉 Umami 释放内存的自由）。

- 数据访问封装在 `repositories/` 层，后续如果演进为多人高频并发场景，再切换到 PostgreSQL（复用或独立实例），不影响路由、业务层和前端协议。
- 必须修复原型 `update_page` 的并发 bug：更新时在 SQL 条件中严格校验 `WHERE user_id = ? AND page_id = ? AND revision = ?` 并检查 `cursor.rowcount == 1`，否则回滚并返回 409。

### 2. 关闭公开注册 + 双端登录验证流程

第一阶段面向个人自用与好友只读分享，**关闭公开注册**（环境变量 `ALLOW_PUBLIC_REGISTER=false`，`POST /api/auth/register` 返回 `403`），省掉 SMTP 发信、邮箱验证与找回密码整套流程，同时防止陌生人传图撑爆 50G 磁盘。

- **账号创建与重置**：通过服务器 CLI 命令执行（如 `python -m app.cli create-user` / `reset-password`）；密码使用 `Argon2id`（或现有 `scrypt`）加盐哈希存储。后续如需给少数朋友开号，用 CLI 创建或一次性邀请码。
- **网页版登录（HttpOnly Cookie）**：
  - `POST /api/auth/login` 校验密码后生成高熵随机 Token，数据库 `sessions` 表仅存 `token_hash`、过期时间（如 30 天滑动续期）与设备描述；
  - 响应通过 `Set-Cookie: lm_session=<token>; HttpOnly; Secure; SameSite=Lax; Path=/` 下发；
  - 同域名下网页版的所有 API 请求与 `<img src="/api/media/...">` 自动携带 Cookie，天然解决图片鉴权且防 XSS 窃取。
- **Chrome 扩展登录（Bearer Token）**：
  - 扩展设置页调用 `POST /api/auth/login`（带 `client_type: "extension"`），响应 JSON 返回 `{ token, expiresAt, user }`，存 `chrome.storage.local`；
  - 扩展请求统一带 `Authorization: Bearer <token>`，避开 MV3 扩展跨站 Cookie 与 `SameSite` 限制；
  - 扩展读取远程图片时经后台 `fetch` 带 Bearer Token 下载并缓存到本地/IndexedDB。
- **统一鉴权中间件与风控**：
  - 后端按 `Authorization: Bearer` 优先、`lm_session` Cookie 其次的顺序提取 Token，算哈希查 `sessions` 表校验有效性；
  - 提供 `POST /api/auth/logout`（吊销当前会话并清 Cookie）及 `GET/DELETE /api/me/sessions`（踢出旧设备）；
  - 登录接口按 IP + 账号加基础速率限制（如 5 次/分钟）。

### 3. 页面数据模型、索引与搜索

不能只把整页塞进一个 `data_json` 字段。`pages` 表拆出可筛选和检索的核心列，同时保留完整 `data_json`：

```text
pages
- user_id
- page_id          （canonical URL SHA-256 前 16 位）
- title            （索引列，供网页版展示与搜索）
- url              （索引列）
- category_id      （索引列，供分类筛选）
- tags_json        （标签 ID 列表，供筛选）
- data_json        （完整 Page JSON，与 src/model.ts Zod 模型一致）
- revision         （单页乐观锁版本号，从 1 递增）
- sync_seq         （单调递增变更序号，供增量拉取）
- created_at
- updated_at
- deleted_at       （软删除时间戳，未删除为 NULL）
PRIMARY KEY (user_id, page_id)
```

配套建立 SQLite `FTS5` 虚拟表（索引 `title`、`url`、高亮正文与批注文本），保存/软删除页面时在同事务内更新 FTS 索引，手机网页版可直接走后端分页检索，无需全库拉到前端。

### 4. 增量同步、软删除（Tombstone）与离线写队列

解决「启动拉增量」和「多端删除不同步导致旧数据复活」问题：

- **单调变更序号 `sync_seq`**：每次页面新增、更新或软删除都在事务内分配全局（或按用户）递增的 `sync_seq`，避免依赖时间戳 `updated_at` 产生时钟回拨或同毫秒漏拉。
- **软删除（Tombstone）**：
  - `DELETE /api/pages/{pageId}`（支持 `If-Match: <revision>`）不物理删行，而是置 `deleted_at = now()`、`revision += 1`、推进 `sync_seq`；
  - 常规列表与搜索接口默认过滤 `deleted_at IS NULL`。
- **增量拉取接口**：
  - `GET /api/sync/changes?since_seq=<N>&limit=200`
  - 返回 `sync_seq > N` 的全部变更（含 `deletedAt != null` 的墓碑记录）、`nextSeq`、`hasMore` 及当前 `taxonomyRevision`；
  - 客户端维护本地 `lastSyncSeq`，循环应用变更：未删除则更新缓存，已删除则移除本地缓存；若该页本地恰有未提交的离线编辑，弹窗让用户选「接受删除」或「以本地内容重建」，不静默覆盖；
  - 若未来启用旧墓碑清理（如保留 180 天），客户端 `lastSyncSeq < minRetainedSeq` 时自动降级为一次全量同步。
- **离线写队列（Outbox）**：
  - `HybridStore` 保存时先写 IndexedDB 缓存并在本地 `pending_ops` 队列登记任务，再异步推送服务器；
  - 断网或服务重启导致推送失败时保留在队列中，网络恢复或下次启动按顺序重放；遇到 409 冲突暂停该页推送并交由冲突 UI 处理。

### 5. 分类标签（`分类标签.json` / Taxonomy）同步

将全局分类树与标签定义从页面中独立出来，单建 `taxonomies` 表：

```text
taxonomies
- user_id          （PRIMARY KEY）
- data_json        （分类与标签树，节点带稳定 ID）
- revision         （乐观锁版本号）
- updated_at
```

- 接口：`GET /api/taxonomy` 与 `PUT /api/taxonomy`（带 `If-Match: <revision>`，同样校验 `rowcount == 1`，冲突返回 `409`）。
- 同步联动：`GET /api/sync/changes` 附带 `taxonomyRevision`，客户端发现远端版本更大时再拉取最新 `taxonomy`。
- 冲突策略：优先按稳定 ID 自动三方合并（两边各自新增的分类/标签全部保留），仅同一 ID 的改名/删除冲突时弹窗选择。

### 6. 图片多端同步与两阶段一致性

- **路径保持稳定**：元数据沿用 `media/<pageId>/<uuid>.png`，服务器按同路径落在本地持久化目录。
- **两阶段写入顺序（先传图、再存页）**：
  - 新增 `PUT /api/media/{pageId}/{imageId}`（幂等上传，按内容校验类型与大小上限）与 `GET /api/media/{pageId}/{imageId}`（鉴权下载，带 `ETag` / 强缓存）；
  - 扩展保存带图页面时，Outbox 必须**先完成图片上传，再提交页面 JSON**，避免出现「元数据已同步但图片缺失」的半成功状态；
  - 后端提供定期清理脚本（干跑确认后清理超过 N 天且未被任何页面或分享快照引用的孤儿图片）。
- **29 张缺失图片的补图顺序**：
  - 优先从另一台电脑拷贝本地 `media/` 目录合并，或两台电脑分别接入 Media API 后各自上传本地存量图片（按 `pageId + uuid` 幂等合并不会冲突）；
  - 仍缺失的个别图片再用 `anchor.resources` 中的原图 URL 尝试回溯下载作为兜底。

### 7. 独立手机网页版

新增独立前端（React + TypeScript，与扩展共享 `src/model.ts` 的 Zod 类型定义），构建产物由 FastAPI 或同域静态服务直接托管在 `https://localmark.humensmoc.com`：

- 第一阶段专注**只读体验**：登录、按分类/标签筛选、全文搜索、阅读摘录与批注、查看图片与视频标注、移动端响应式排版。
- 后续按需补充轻量编辑（改批注、改标签）。

### 8. 分享链接与分享页图片访问

用「只读分享快照 + 随机 Token」：

```text
POST   /api/shares                         → 创建快照，返回 https://localmark.humensmoc.com/share/<token>
GET    /api/shares/{token}                 → 公开只读快照 JSON（无需登录）
GET    /api/shares/{token}/media/{imageId} → 公开只读图片（校验 imageId 在该快照白名单内）
DELETE /api/shares/{share_id}              → 撤销分享
GET    /api/me/shares                      → 列出我的分享
```

- 分享表 `shares` 只存高熵 Token 的哈希 `token_hash`，记录 `owner_user_id`、`page_id`、`snapshot_json`、`media_allowlist_json`、`created_at`、`expires_at`、`revoked_at`。
- 分享页直接展示：创建者显示名、网页标题与原网址、选中的高亮原文、颜色、批注、视频时间戳及对应图片；默认剥离邮箱、未选中高亮、私人标签与内部 ID。
- 若对方安装了 LocalMark，分享页可提供「导入到我的 LocalMark」按钮（读取同一份公开快照 JSON）。
- 分享页里的图片统一改写为 `/api/shares/{token}/media/{imageId}`，既免登录可读，又不暴露私有 `/api/media/*` 路径；撤销或过期后对应图片同步失效。

### 9. 备份与数据主权（切主存储前必做）

脱离 Git 同步后，服务器即唯一主存储，必须在切换前把自动异地备份跑通：

- 服务器定时任务（每日一次）：用 SQLite 在线备份（`sqlite3 localmark.sqlite3 ".backup ..."`）生成一致性副本，连同 `media/` 目录通过 `rsync` 同步到家里 NAS（并保留按日/按周轮转快照）；
- 扩展端保留「一键导出本地目录（JSON + Markdown + 图片）」能力，作为个人可读的离线归档。

## 四、分阶段实施计划

按「每完成一个阶段可独立验收、尽早解决核心痛点」拆分为 5 个阶段。完成前三个阶段即可脱离 Git 同步并实现图片多端同步；阶段 4、5 可按优先级独立叠加。

### 阶段 1：后端核心 API 与数据层（本地开发 + 自动化测试）

目标：将现有 `server/app.py` 原型重构为可上线维护的后端骨架。

- 在 `cloud-storage` 分支拆分为 FastAPI 分层结构（`routes` / `services` / `repositories` / `cli`）。
- 使用 SQLite（WAL + FTS5）建表：`users`、`sessions`、`pages`（含索引列、`revision`、`sync_seq`、`deleted_at`）、`pages_fts`、`taxonomies`、`shares`；修复原型 `update_page` 漏检 `rowcount == 1` 的并发覆盖缺陷。
- 关闭公开注册，实现 CLI 建号/改密、Cookie + Bearer 双鉴权中间件与登录速率限制。
- 实现核心接口：Pages CRUD + 软删除、`/api/sync/changes` 增量拉取、`/api/taxonomy`、`/api/media/{pageId}/{imageId}` 幂等上传与下载。
- **验收标准**：`pytest` 覆盖并发 409、软删除不复活、跨用户权限隔离、图片读写鉴权，全部通过。

### 阶段 2：服务器部署、异地备份与存量迁移（线上库就绪）

目标：先跑通线上服务与异地备份，再把存量数据和图片搬上服务器。

- 在 `liserverlite` 部署 FastAPI（Docker Compose 或 systemd），Cloudflare Tunnel 接入单域名 `https://localmark.humensmoc.com`。
- 配通**每日自动异地备份**：`sqlite3 .backup` + `media/` 目录 `rsync` 到家里 NAS，并手动演练一次恢复。
- 通过 CLI 创建正式账号，编写一次性脚本导入现有 401 页 JSON 与 `分类标签.json`。
- 合并两台电脑的本地 `media/` 目录（或各自上传）补齐 35 张图片，仍有缺失再用 `anchor.resources` 原图 URL 兜底。
- **验收标准**：公网 HTTPS 可登录、查到全部 401 页与分类标签、图片可正常下载、NAS 收到首份完整备份。

### 阶段 3：Chrome 扩展双存储适配（正式告别 Git 同步）

目标：解决「停止用 Git 同步数据」与「多台电脑图片同步」两个核心痛点。

- 抽象 `PageStore` 接口，将现有逻辑收口为 `LocalFileStore`（保留离线能力与本地导出）。
- 新增 `RemoteApiStore`（Bearer Token 鉴权）与 `HybridStore`（IndexedDB 缓存 + `pending_ops` Outbox 离线写队列）。
- 实现「先传图、再存页」写入顺序、启动按 `lastSyncSeq` 拉取增量（含墓碑删除与 `taxonomyRevision`）、409 冲突界面（整页选择 / 分类按稳定 ID 合并）与扩展设置页登录入口。
- **验收标准**：两台电脑的 Chrome 分别新增/修改/删除页面、标图、改标签，不碰 Git 即可自动同步；断网编辑联网后自动补推；双端同改一页能正常弹出冲突选择。

### 阶段 4：独立手机网页版（只读优先）

目标：支持在手机浏览器直接检索、阅读收藏与查看图片。

- 在同仓库新增前端子工程（React + TypeScript，复用 `src/model.ts` 的 Zod 模型），构建产物由 `localmark.humensmoc.com` 同域托管。
- 登录走 `HttpOnly Cookie`，实现移动端响应式界面：登录、分类/标签筛选、后端 FTS5 全文搜索、页面详情阅读（高亮、批注、视频时间戳、`<img src="/api/media/...">` 直接看图）。
- **验收标准**：手机浏览器访问 `localmark.humensmoc.com` 登录后可正常搜索、筛选、阅读和看图，刷新不掉登录态。

### 阶段 5：只读分享链接与快照

目标：通过单条链接分享选中高亮与图片，不要求对方安装扩展。

- 后端补齐 `POST /api/shares`（生成快照、高熵 Token 存哈希、记录图片白名单）、`DELETE /api/shares/{id}`、`GET /api/me/shares`，以及免登录公开接口 `GET /api/shares/{token}` 与 `GET /api/shares/{token}/media/{imageId}`。
- 扩展端与网页版增加「勾选高亮生成分享链接」与分享管理/撤销列表；新增公开分享页 `/share/{token}`（附可选「导入到我的 LocalMark」入口）。
- **验收标准**：无痕浏览器未登录打开分享链接能看到选中高亮、批注与对应图片，看不到未选中内容和私人标签；撤销后链接与图片同步失效。

## 五、技术栈与部署

```text
扩展 / 网页版：TypeScript + React（共享 src/model.ts Zod 模型）
后端：FastAPI + Uvicorn
数据库：SQLite（WAL + FTS5，Repository 隔离以便未来可选迁 PostgreSQL）
图片：服务器本地持久化目录（当前 30–60 MB，后续涨到 GB 级再迁 R2/OSS）
密码：Argon2id（或 scrypt）
鉴权：单域名下网页版 HttpOnly Cookie + 扩展端 Bearer Token
入口：Cloudflare Tunnel → localmark.humensmoc.com（单域名同时服务网页版与 /api/*）
备份：每日 sqlite3 .backup + media/ → rsync 到家里 NAS
```

## 六、已明确与待确认项

- **已明确**：数据库先用 SQLite（WAL + FTS5）；关闭公开注册改走 CLI 建号；网页版首版只读；服务器只存 JSON 与图片，Markdown 导出留在本地按需生成；切换前先配好异地备份。
- **待确认**：扩展端在云端模式下，是否需要每次保存都自动顺手写一份本地 Markdown，还是改为手动点「导出备份」触发（建议手动导出或定时全量导出，避免保存链路变重）。
