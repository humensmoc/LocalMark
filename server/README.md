# LocalMark 后端服务（FastAPI + SQLite WAL/FTS5）

按照 [LocalMark 服务器存储迁移与网页版实施方案](../doc/LocalMark%20服务器存储迁移与网页版实施方案.md) 阶段 1 重构的后端服务骨架，采用 `routes / services / repositories / cli` 分层结构。

## 核心能力（阶段 1）

- **SQLite（WAL + FTS5）**：包含 `users`、`sessions`、`user_sync_state`、`pages`（含索引列、`revision`、`sync_seq`、`deleted_at`）、`pages_fts`、`taxonomies`、`media_files`、`shares`；数据访问封装在 `app/repositories/`。
- **关闭公开注册 + CLI 建号**：默认 `ALLOW_PUBLIC_REGISTER=false`（`POST /api/auth/register` 返回 `403`）；通过 CLI 创建用户与重置密码。
- **双端鉴权与风控**：`Authorization: Bearer <token>` 优先、`lm_session` HttpOnly Cookie 其次；支持会话列表/吊销与登录速率限制（默认 5 次/分钟）。
- **乐观并发与增量同步**：`PUT /api/pages/{pageId}` 与 `PUT /api/taxonomy` 强校验 `If-Match` 及 SQL `rowcount == 1`；`DELETE /api/pages/{pageId}` 软删除并推进 `sync_seq`，防止旧客户端覆盖复活；`GET /api/sync/changes` 按 `since_seq` 增量拉取并附带 `taxonomyRevision`。
- **媒体读写**：`PUT/GET /api/media/{pageId}/{imageId}` 幂等上传与鉴权下载，校验图片魔数与大小上限，支持 `ETag` / `304`。
- **只读分享快照**：`POST/DELETE /api/shares`、`GET /api/me/shares` 与免登录公开接口 `GET /api/shares/{token}`、`GET /api/shares/{token}/media/{imageId}`（剥离邮箱、私人标签与未选高亮，图片走白名单路由，撤销同步失效）。
- **静态网页版托管**：自动挂载 `server/static/assets` 并对 `/` 与 `/share/{token}` 返回网页版 SPA 入口。生产部署见 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 本地运行与测试

```bash
cd server
uv venv .venv
uv pip install --python .venv/Scripts/python.exe -e ".[dev]"

# 创建账号（示例）
.venv/Scripts/python.exe -m app.cli create-user --email you@example.com --display-name "Owner"

# 启动开发服务（本地 HTTP 测试可设置 LOCALMARK_COOKIE_SECURE=false）
LOCALMARK_COOKIE_SECURE=false .venv/Scripts/uvicorn.exe app.asgi:app --host 127.0.0.1 --port 8000 --reload

# 运行自动化测试
.venv/Scripts/pytest.exe -v
```

## 接口一览

```text
GET    /api/health
POST   /api/auth/register             （默认关闭，返回 403）
POST   /api/auth/login                （client_type: "web" 写 Cookie / "extension" 返回 Bearer token）
POST   /api/auth/logout
GET    /api/me
GET    /api/me/sessions
DELETE /api/me/sessions/{sessionId}
GET    /api/pages                     （支持 q / category_id / tag_id / limit / offset）
POST   /api/pages
GET    /api/pages/{pageId}
PUT    /api/pages/{pageId}            （必需 If-Match: <revision>）
DELETE /api/pages/{pageId}            （软删除，支持 If-Match: <revision>）
GET    /api/sync/changes              （since_seq / limit，返回墓碑与 taxonomyRevision）
GET    /api/taxonomy
PUT    /api/taxonomy                  （必需 If-Match: <revision>）
PUT    /api/media/{pageId}/{imageId}
GET    /api/media/{pageId}/{imageId}
```
