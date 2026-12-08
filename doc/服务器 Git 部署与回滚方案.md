# LocalMark 服务器改用 Git 部署与回滚方案

> 生成于 2026-12-08（已于 2026-12-08 修订：补齐 API Key 迁移、修复回退误删 `.venv`、日常部署改 `--ff-only` 并收口为 `deploy.sh`、`/api/health` 暴露 commit SHA、补 `.gitattributes`）。目标：把 `liserverlite` 上靠 rsync 覆盖文件的部署方式，改成"服务器就是仓库的某个 commit"，让部署可追溯、可回滚。
> 本方案尚未执行，执行前需按「动手前核查」再跑一遍命令。涉及服务重启，中断约 1 分钟。

## 1. 现状与目标

| 项目 | 现状 | 目标 |
|---|---|---|
| `/opt/apps/localmark` | 普通目录，不是 Git 仓库；`app/`、`static/`、`scripts/`、`deploy/`、`pyproject.toml` 由开发机 rsync 覆盖 | 该目录即 GitHub 仓库的 checkout（`humensmoc/LocalMark`） |
| 线上版本 | 只能靠首页 JS 哈希反推 | `git log -1` + `/api/health` 返回 `commit` short SHA |
| 部署 | `rsync -az --delete server/static/ ...` + 手动重启 | `ssh root@liserverlite /opt/apps/localmark/server/scripts/deploy.sh`（脏区拦截 + `git merge --ff-only` + 重启） |
| 回滚 | 无，只能重新 rsync 某个本地状态 | `git reset --hard <旧 sha>` + 重启，约 10 秒 |
| 依赖与 unit 变更 | 不会自动生效，容易漏 | 部署脚本显式检测 `server/pyproject.toml` 与 `server/deploy/` 变动 |
| 数据与密钥 | `/opt/apps/localmark-data`（SQLite、media、backups、ASR 模型）；`LOCALMARK_DEEPSEEK_API_KEY` 现放在 systemd drop-in `deepseek.conf` | 数据目录不变；密钥统一收口到 `/opt/apps/localmark-data/api.env`（`chmod 600`） |

仓库里 `dist/`（扩展）与 `server/static/`（网页版）都随提交入库，因此**服务器不需要 Node 构建**，checkout 出来就是可运行产物。这是本方案成本低的前提。

## 2. 动手前核查（已核对，执行前复核）

| 检查项 | 结果 |
|---|---|
| 服务器 git | `git version 2.34.1` |
| 服务器网络 | 可直连 GitHub（`git ls-remote` 返回最新 `fb83616`） |
| 权限 | SSH 登录即 `root`，`sudo` 免密 |
| 仓库可见性 | 公开库，拉取不需要 deploy key 或 token |
| 体积 | 仓库 pack 9.79 MiB；根分区剩余 7.9G；`/opt/apps/localmark` 现为 196M（主要是 `.venv`） |
| 代码一致 | `server/app` 全部 `.py` 与 `static/index.html`+`assets` 与 HEAD 逐文件 sha256 相同 |
| 静态目录内容 | `static/` 只有 `assets/` 与 `index.html`，无运行时写入文件 |
| 数据位置 | `/opt/apps/localmark-data`（`localmark.sqlite3`、`media`、`backups`、`asr-models`），与代码目录分离 |
| 关键路径依赖 | `server/app/config.py` 的 `SERVER_ROOT` 为 `app/` 的父目录，`static_dir` 按包路径解析，**不依赖 cwd** |
| 备份定时任务 | `localmark-backup.timer` 每日 03:30 执行 `/opt/apps/localmark/scripts/backup.py`（路径会变，必须同步改） |
| venv 位置 | `/opt/apps/localmark/.venv`（190M 左右），venv 不可异地搬迁，需原位保留 |
| 线上 API Key | 实测 `localmark-api.service` 与仓库一致；**仅 `LOCALMARK_DEEPSEEK_API_KEY` 非空（len=35）**，位于 `/etc/systemd/system/localmark-api.service.d/deepseek.conf`；`VOLCENGINE` / `DASHSCOPE` 均为空；`/opt/apps/localmark-data/*.env` 暂无文件 |

## 3. 一次性迁移步骤

### 步骤 0：先把仓库侧的改动提交（避免服务器 checkout 到旧配置）

1. **`.gitignore`**：增加 `.venv/`（当前只忽略 `server/.venv/`，服务器上的 venv 在仓库根目录）。
2. **新增 `.gitattributes`**：统一跨平台换行符，防止在 Windows 编辑 `deploy.sh` 等脚本混入 CRLF 推到 Linux 报 `bad interpreter`：
   ```gitattributes
   * text=auto eol=lf
   *.bat text eol=crlf
   *.cmd text eol=crlf
   *.sh text eol=lf
   *.command text eol=lf
   ```
3. **`server/deploy/localmark-api.service`**：
   - `WorkingDirectory=/opt/apps/localmark` → `WorkingDirectory=/opt/apps/localmark/server`（`ExecStart` 的 venv 路径不变）；
   - 新增 `EnvironmentFile=-/opt/apps/localmark-data/api.env`，统一承载 `LOCALMARK_DEEPSEEK_API_KEY` 等敏感变量，避免 unit 覆盖或 drop-in 漏备份。
4. **`server/deploy/localmark-backup.service`**：`WorkingDirectory` 同上；`ExecStart` 改为 `/opt/apps/localmark/.venv/bin/python /opt/apps/localmark/server/scripts/backup.py`。
5. **`/api/health` 暴露 commit SHA**：在后端启动时读取一次 `git rev-parse --short HEAD`（失败回退 `"unknown"`），随 `/api/health` 返回 `commit` 字段，远程 `curl` 即可核对线上版本。
6. **新增 `server/scripts/deploy.sh`**（`chmod +x`）：收口第 4 节的日常部署逻辑（脏区检查 → `git fetch` + `git merge --ff-only origin/master` → 检测依赖与 `server/deploy/` 变动 → 重启 → 校验 `/api/health` 与静态资产哈希）。
7. **更新 `server/DEPLOYMENT.md`**：说明服务器改用 Git checkout、`server/` 为工作目录、密钥放 `/opt/apps/localmark-data/api.env`，旧的"同步 server/ 下文件到 /opt/apps/localmark"写法标注为历史方式。

提交并推送后，服务器 checkout 完直接 `cp server/deploy/*.service /etc/systemd/system/` 即可，不再手改线上文件。

### 步骤 1：整目录备份（含 systemd 单元与 drop-in 密钥目录）

```bash
mkdir -p /opt/apps/backups
cp /etc/systemd/system/localmark-api.service \
   /etc/systemd/system/localmark-backup.service \
   /etc/systemd/system/localmark-backup.timer \
   /opt/apps/backups/
if [ -d /etc/systemd/system/localmark-api.service.d ]; then
  cp -a /etc/systemd/system/localmark-api.service.d /opt/apps/backups/
fi
tar -czf /opt/apps/backups/localmark-pre-git-$(date +%Y%m%d-%H%M).tar.gz \
  -C /opt/apps --exclude=localmark/.venv localmark
```

`--exclude=localmark/.venv` 是为了体积；venv 不参与回滚，回滚时必须原位保留（见第 5 节）。

### 步骤 2：确认服务器上没有"只在服务器存在"的文件

```bash
git clone --depth 1 https://github.com/humensmoc/LocalMark.git /tmp/lm-verify
for d in app static scripts deploy; do
  diff -r --brief /opt/apps/localmark/$d /tmp/lm-verify/server/$d
done
diff --brief /opt/apps/localmark/pyproject.toml /tmp/lm-verify/server/pyproject.toml
```

预期无输出。**任何差异必须先解释清楚**（本地热修、临时脚本），决定是并入仓库还是单独保留，再进入下一步，避免删掉线上独有的文件。

### 步骤 3：替换目录为 Git checkout（保留 `.venv`）

```bash
systemctl stop localmark-api
cd /opt/apps/localmark
rm -rf app static scripts deploy pyproject.toml localmark_server.egg-info
git init -q
git remote add origin https://github.com/humensmoc/LocalMark.git
git fetch -q origin master
git checkout -f -b master origin/master
git log -1 --oneline
git status --short          # 只应看到未跟踪的 .venv（已被 .gitignore 忽略则无输出）
```

### 步骤 4：离线重建 editable 安装（不动现有依赖）

```bash
cd /opt/apps/localmark/server
/opt/apps/localmark/.venv/bin/pip install -e . --no-deps --no-build-isolation
```

原因：旧安装指向 `/opt/apps/localmark`，代码搬进 `server/` 后要重新生成 `__editable__` 路径。加 `--no-deps --no-build-isolation` 可 1 秒离线完成，避免联网拉取 `setuptools` 超时或意外改动 `.venv` 里已安装的 ASR/转写相关依赖。`server/*.egg-info/` 已在 `.gitignore` 中，`git status` 仍干净。

### 步骤 5：迁移 API Key 到 `api.env` 并更新重载 systemd 单元

先将现有 drop-in（`/etc/systemd/system/localmark-api.service.d/deepseek.conf`）里的 `LOCALMARK_DEEPSEEK_API_KEY` 迁移到统一环境文件 `/opt/apps/localmark-data/api.env`，再移除旧 drop-in 避免两处重复定义：

```bash
grep '^Environment=' /etc/systemd/system/localmark-api.service.d/deepseek.conf \
  | sed 's/^Environment=//' > /opt/apps/localmark-data/api.env
chmod 600 /opt/apps/localmark-data/api.env
rm -rf /etc/systemd/system/localmark-api.service.d

cd /opt/apps/localmark
cp server/deploy/localmark-api.service \
   server/deploy/localmark-backup.service \
   server/deploy/localmark-backup.timer \
   /etc/systemd/system/
chmod +x /opt/apps/localmark/server/scripts/deploy.sh
systemctl daemon-reload
systemctl start localmark-api
```

### 步骤 6：验收

```bash
systemctl is-active localmark-api                        # active
curl -s localhost:8000/api/health                        # {"ok":true,"commit":"<short sha>",...}
curl -s https://localmark.humensmoc.com/ | grep -o 'index-[A-Za-z0-9_-]*\.\(js\|css\)'
shasum -a 256 /opt/apps/localmark/server/static/assets/index-*.js   # 与开发机构建产物对比
# 确认迁移后的 API Key 已注入运行进程（仅检查非空，不打印明文）
PID=$(systemctl show -p MainPID --value localmark-api)
tr '\0' '\n' < /proc/$PID/environ | grep '^LOCALMARK_DEEPSEEK_API_KEY=' | cut -d= -f1
systemctl start localmark-backup.service                 # 立即跑一次备份
systemctl status localmark-backup.service --no-pager | tail -5
ls -lt /opt/apps/localmark-data/backups | head -3
```

再手动确认三件事：网页版能登录并打开一篇文档；扩展端同步正常；`systemctl status localmark-api --no-pager` 无 traceback。

## 4. 迁移后的日常部署

收口为仓库内的 `server/scripts/deploy.sh`，开发机推送代码后只需运行一条命令：

```bash
ssh root@liserverlite /opt/apps/localmark/server/scripts/deploy.sh
```

`server/scripts/deploy.sh` 核心逻辑：

```bash
#!/usr/bin/env bash
set -euo pipefail

cd /opt/apps/localmark
if [ -n "$(git status --porcelain)" ]; then
  echo "ERROR: 服务器工作区存在未提交改动，已中止部署：" >&2
  git status --short >&2
  exit 1
fi

git fetch -q origin master
OLD=$(git rev-parse --short HEAD)
git merge --ff-only origin/master
NEW=$(git rev-parse --short HEAD)

if [ "$OLD" != "$NEW" ]; then
  if git diff --name-only "$OLD" "$NEW" -- server/pyproject.toml | grep -q .; then
    /opt/apps/localmark/.venv/bin/pip install -e /opt/apps/localmark/server --no-build-isolation
  fi
  if git diff --name-only "$OLD" "$NEW" -- server/deploy/ | grep -q .; then
    cp server/deploy/localmark-api.service \
       server/deploy/localmark-backup.service \
       server/deploy/localmark-backup.timer \
       /etc/systemd/system/
    systemctl daemon-reload
  fi
fi

systemctl restart localmark-api
sleep 2
echo "deployed $OLD -> $NEW"
curl -fsS http://127.0.0.1:8000/api/health
echo
```

要点：
- 部署前本地必须已 `commit` 并 `push`，服务器只通过 `--ff-only` 跟随 `origin/master`。
- 服务器上出现意外本地改动时脚本会直接中止并打印 `git status --short`，绝不静默 `reset --hard` 抹掉线上热修。
- 依赖变化检测 `server/pyproject.toml`，unit 文件变化检测 `server/deploy/`；**数据库 schema 变更仍需单独处理**，不会被自动应用。

回滚：

```bash
# 回退到上一个版本（仅在明确丢弃新提交时手动执行 reset --hard）
cd /opt/apps/localmark && git reset --hard <旧 sha> && systemctl restart localmark-api
```

## 5. 整体回退到迁移前（rsync 模式，保留 `.venv`）

> 注意：步骤 1 的备份包排除了 `.venv`，回退时**绝对不能**直接 `rm -rf /opt/apps/localmark`（否则 `.venv` 会被一并删掉导致无法重启）。

```bash
systemctl stop localmark-api
mv /opt/apps/localmark/.venv /opt/apps/.venv-preserve
rm -rf /opt/apps/localmark && mkdir /opt/apps/localmark
tar -xzf /opt/apps/backups/localmark-pre-git-<时间戳>.tar.gz -C /opt/apps
mv /opt/apps/.venv-preserve /opt/apps/localmark/.venv
cp /opt/apps/backups/localmark-api.service /opt/apps/backups/localmark-backup.service \
   /opt/apps/backups/localmark-backup.timer /etc/systemd/system/
if [ -d /opt/apps/backups/localmark-api.service.d ]; then
  cp -a /opt/apps/backups/localmark-api.service.d /etc/systemd/system/
fi
/opt/apps/localmark/.venv/bin/pip install -e /opt/apps/localmark --no-deps --no-build-isolation
systemctl daemon-reload && systemctl start localmark-api
```

## 6. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 线上 API Key 丢失 | AI 清洗 / 转写接口失效 | 已核查仅 `LOCALMARK_DEEPSEEK_API_KEY` 非空；步骤 1 备份 `localmark-api.service.d/`，步骤 5 迁入 `/opt/apps/localmark-data/api.env`（`chmod 600`）并在步骤 6 核验运行进程 env |
| 回退误删 `.venv` | 190M 虚拟环境丢失，无法重启 | 第 5 节先 `mv .venv /opt/apps/.venv-preserve` 再删旧目录，解压后移回 |
| 服务器存在仓库里没有的文件，被 `rm -rf` 删除 | 线上行为变化 | 步骤 2 的 `diff -r` 必须零差异或差异先并入仓库；整目录 tar 已备份 |
| `pip install -e .` 联网超时或误改依赖 | 服务起不来或破坏 ASR 依赖 | 步骤 4 与回退均加 `--no-deps --no-build-isolation` 离线重建 editable |
| systemd 路径漏改（备份定时任务最易漏） | 每日备份静默失败 | 步骤 6 手动触发一次备份并看产物；`systemctl list-timers` 确认 timer 仍在 |
| Windows 修改 `deploy.sh` 混入 CRLF | Linux 报 `bad interpreter` | 步骤 0 新增 `.gitattributes` 强制 `*.sh text eol=lf` |
| 服务启动后 `/assets/*` 404 | 网页白屏 | `static_dir` 按包路径解析已在核查中确认，若出现则查 `server/static` 是否存在 |
| 仓库若改为私有 | 服务器 `git fetch` 失败 | 那时改用 deploy key（只读，仓库级） |
| 数据库损坏 | 数据丢失 | 迁移不触碰 `/opt/apps/localmark-data`；备份定时任务在迁移前后各跑一次 |

## 7. 明确不做的事

- 不引入 Docker / docker-compose：2C/4G 机器上加一层没有收益，现有 systemd + venv 足够。
- 不在服务器上构建前端或扩展：`dist/`、`server/static/` 已入库。
- 不做自动数据库迁移：schema 变更继续手动执行并记录在 `Progression.md`。
- 不打 Git tag：现有流程用 `package.json` 版本号追溯；若需要按版本回滚再单独讨论。

## 8. 工作量

| 阶段 | 时间 |
|---|---|
| 仓库侧 .gitignore / systemd 单元 / DEPLOYMENT.md 改动并提交 | 10 分钟 |
| 备份 + 差异核查 | 5 分钟 |
| 目录替换 + 重装 editable + 重启 | 5 分钟（中断约 1 分钟） |
| 验收（健康检查、页面、备份、日志） | 10 分钟 |
| 合计 | 约 30–40 分钟，一次性 |

## 9. 验收清单

- [ ] 仓库侧 `.gitignore`、`.gitattributes`、两个 `.service`、`/api/health` commit 字段、`server/scripts/deploy.sh`、`DEPLOYMENT.md` 已提交推送
- [ ] `/opt/apps/backups/` 下有迁移前的 tar、三个 unit 文件及 `localmark-api.service.d/` 备份
- [ ] `/opt/apps/localmark-data/api.env` 权限为 `600` 且已包含 `LOCALMARK_DEEPSEEK_API_KEY`，旧 drop-in 已移除
- [ ] 步骤 2 的目录 diff 为零差异（或差异已处理）
- [ ] 服务器 `git log -1 --oneline` 等于 `origin/master`
- [ ] `git status --short` 在服务器上为空
- [ ] `systemctl is-active localmark-api` 为 `active`，`/api/health` 返回 `ok: true` 且 `commit` 与 `HEAD` 一致
- [ ] 运行中进程 `/proc/$PID/environ` 包含 `LOCALMARK_DEEPSEEK_API_KEY`
- [ ] 线上首页引用的 JS 哈希与 `server/static/assets/` 内一致
- [ ] 手动触发一次备份成功，`/opt/apps/localmark-data/backups` 有新文件
- [ ] 网页版登录 + 打开文档 + 划词标注正常
- [ ] `systemctl list-timers --all | grep localmark` 仍有备份 timer
