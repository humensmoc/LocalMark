# 服务器部署指南

本文档说明如何将 LocalMark 后端（FastAPI + SQLite WAL/FTS5）与独立网页版（`server/static/`）部署到 Linux 服务器，并通过 Cloudflare Tunnel 或反向代理提供公网 HTTPS。

## 方式一：systemd + Python venv（推荐轻量服务器）

适合 2 核 4G 等内存/磁盘偏紧的服务器，常驻占用低、维护直接。

### 1. 构建网页版静态产物

在开发机（或已装 Node.js 22 的服务器）执行：

```bash
npm ci
npm run build:web
```

构建产物会输出到 `server/static/`（`index.html` 与 `assets/*`），FastAPI 会自动托管 `/`、`/assets/*` 与 `/share/{token}`。

### 2. 部署后端代码与虚拟环境

假设服务器应用目录为 `/opt/apps/localmark`，持久化数据目录为 `/opt/apps/localmark-data`：

```bash
mkdir -p /opt/apps/localmark /opt/apps/localmark-data/media /opt/apps/localmark-data/backups
# 将仓库 server/ 下的 pyproject.toml、app/、scripts/、deploy/、static/ 上传或同步到 /opt/apps/localmark

cd /opt/apps/localmark
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -e .
```

### 3. 安装 systemd 服务与定时备份

```bash
cp /opt/apps/localmark/deploy/localmark-api.service /etc/systemd/system/
cp /opt/apps/localmark/deploy/localmark-backup.service /etc/systemd/system/
cp /opt/apps/localmark/deploy/localmark-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now localmark-api.service
systemctl enable --now localmark-backup.timer

# 检查状态与本机健康检查
systemctl is-active localmark-api.service
curl -sS http://127.0.0.1:8000/api/health
```

### 4. 创建正式账号

服务默认关闭公开注册（`ALLOW_PUBLIC_REGISTER=false`），使用 CLI 建号或改密：

```bash
cd /opt/apps/localmark
export LOCALMARK_DB_PATH=/opt/apps/localmark-data/localmark.sqlite3
.venv/bin/python -m app.cli create-user --email you@example.com --display-name "YourName"
# 重置密码：
.venv/bin/python -m app.cli reset-password --email you@example.com
```

### 5. 更新上线（代码或网页版变更后）

```bash
# 重新构建 web 并同步 server/app 与 server/static 到 /opt/apps/localmark 后：
systemctl restart localmark-api.service
systemctl is-active localmark-api.service
```

---

## 方式二：Docker Compose 部署

```bash
npm run build:web
docker compose -f server/docker-compose.yml up -d --build
curl -sS http://127.0.0.1:8000/api/health
```

数据持久化在 Docker volume `localmark-data`（挂载到容器 `/data`）。在容器内执行 CLI 建号：

```bash
docker compose -f server/docker-compose.yml exec localmark-api \
  python -m app.cli create-user --email you@example.com --display-name "YourName"
```

---

## 公网 HTTPS 接入

### 方案 A：Cloudflare Tunnel（推荐，无需开放入站端口）

- **Dashboard 远程托管 Tunnel（`--token-file` 模式）**：在 Cloudflare Zero Trust → Networks → Tunnels → 对应 Tunnel → **Routes** 中点击 **`+ Add route`**（Published application），填写子域名（如 `localmark.humensmoc.com`）与 Service URL `http://127.0.0.1:8000`。
- **本地配置文件模式**：在 `cloudflared` ingress 中新增：
  ```yaml
  ingress:
    - hostname: localmark.humensmoc.com
      service: http://127.0.0.1:8000
  ```

### 方案 B：公网 IP + Caddy / Nginx

参考 [Caddyfile.example](Caddyfile.example) 将域名反向代理到 `127.0.0.1:8000`，仅开放 80/443，不要直接暴露 8000 端口。

---

## 每日备份与异地容灾

- `localmark-backup.timer` 每日 `03:30` 运行 `scripts/backup.py`，执行 SQLite 在线 `backup()`、`PRAGMA integrity_check`、恢复校验与 `media/` 复制，默认保留 14 天。
- **手动触发与恢复演练**：
  ```bash
  systemctl start localmark-backup.service
  /opt/apps/localmark/.venv/bin/python /opt/apps/localmark/scripts/backup.py \
    --verify-restore /opt/apps/localmark-data/backups/$(date +%F)
  ```
- **异地同步到 NAS**：
  - **推荐（NAS 主动拉）**：在家里 NAS 上配置定时任务，通过 SSH 执行 `rsync -az <服务器>:/opt/apps/localmark-data/backups/ /你的NAS目录/`，无需将 NAS 暴露到公网。
  - **可选（服务器主动推）**：在 `/opt/apps/localmark-data/backup.env` 写入 `LOCALMARK_BACKUP_RSYNC_DEST=user@nas:/path/to/localmark-backups/` 并配好 SSH 免密登录。

---

## 常用环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `LOCALMARK_DB_PATH` | `server/data/localmark.sqlite3` | SQLite 数据库路径 |
| `LOCALMARK_MEDIA_DIR` | `<db_dir>/media` | 图片媒体持久化目录 |
| `LOCALMARK_STATIC_DIR` | `server/static` | 网页版静态构建产物目录 |
| `ALLOW_PUBLIC_REGISTER` | `false` | 是否开放公开注册（生产建议保持 `false`） |
| `LOCALMARK_COOKIE_SECURE` | `true` | Cookie `Secure` 标记（纯本地 HTTP 调试时可设为 `false`） |
| `LOCALMARK_SESSION_DAYS` | `30` | 会话滑动有效期（天） |
| `LOCALMARK_MAX_MEDIA_BYTES` | `20971520` | 单张图片大小上限（默认 20 MB） |
| `LOCALMARK_LOGIN_RATE_LIMIT_MAX` | `5` | 登录限流阈值（次/窗口） |
| `LOCALMARK_BACKUP_RSYNC_DEST` | 空 | 可选，备份完成后的 `rsync` 远端目标 |
