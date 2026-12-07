# LocalMark 服务器改用 Git 部署与回滚方案

> 生成于 2026-12-08。目标：把 `liserverlite` 上靠 rsync 覆盖文件的部署方式，改成"服务器就是仓库的某个 commit"，让部署可追溯、可回滚。
> 本方案尚未执行，执行前需按「动手前核查」再跑一遍命令。涉及服务重启，中断约 1 分钟。

## 1. 现状与目标

| 项目 | 现状 | 目标 |
|---|---|---|
| `/opt/apps/localmark` | 普通目录，不是 Git 仓库；`app/`、`static/`、`scripts/`、`deploy/`、`pyproject.toml` 由开发机 rsync 覆盖 | 该目录即 GitHub 仓库的 checkout（`humensmoc/LocalMark`） |
| 线上版本 | 只能靠首页 JS 哈希反推 | `git log -1` 即线上版本 |
| 部署 | `rsync -az --delete server/static/ ...` + 手动重启 | `git fetch && git reset --hard origin/master` + 重启 |
| 回滚 | 无，只能重新 rsync 某个本地状态 | `git reset --hard <旧 sha>` + 重启，约 10 秒 |
| 依赖变更 | 不会自动生效，容易漏 | 部署流程显式检测 `server/pyproject.toml` 变动并重装 |
| 数据 | `/opt/apps/localmark-data`（SQLite、media、backups、ASR 模型） | 不变，迁移过程不触碰 |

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

## 3. 一次性迁移步骤

### 步骤 0：先把仓库侧的三处改动提交（避免服务器 checkout 到旧配置）

1. `.gitignore` 增加 `.venv/`（当前只忽略 `server/.venv/`，服务器上的 venv 在仓库根目录）。
2. `server/deploy/localmark-api.service`：`WorkingDirectory=/opt/apps/localmark` → `WorkingDirectory=/opt/apps/localmark/server`，`ExecStart` 的 venv 路径不变。
3. `server/deploy/localmark-backup.service`：`WorkingDirectory` 同上；`ExecStart` 改为 `/opt/apps/localmark/.venv/bin/python /opt/apps/localmark/server/scripts/backup.py`。
4. 更新 `server/DEPLOYMENT.md`：说明服务器改用 Git checkout，`server/` 为工作目录，旧的"同步 server/ 下文件到 /opt/apps/localmark"写法标注为历史方式。

提交并推送后，服务器 checkout 完直接 `cp server/deploy/*.service /etc/systemd/system/` 即可，不再手改线上文件。

### 步骤 1：整目录备份（含 systemd 单元）

```bash
mkdir -p /opt/apps/backups
cp /etc/systemd/system/localmark-api.service \
   /etc/systemd/system/localmark-backup.service \
   /etc/systemd/system/localmark-backup.timer \
   /opt/apps/backups/
tar -czf /opt/apps/backups/localmark-pre-git-$(date +%Y%m%d-%H%M).tar.gz \
  -C /opt/apps --exclude=localmark/.venv localmark
```

`--exclude=localmark/.venv` 是为了体积；venv 不参与回滚，回滚时沿用现有 `.venv`。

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

### 步骤 4：重建 editable 安装

```bash
cd /opt/apps/localmark/server
/opt/apps/localmark/.venv/bin/pip install -e .
```

原因：旧安装指向 `/opt/apps/localmark`，代码搬进 `server/` 后要重新生成 `__editable__` 路径。`server/*.egg-info/` 已在 `.gitignore` 中，`git status` 仍干净。

### 步骤 5：更新并重载 systemd 单元

```bash
cd /opt/apps/localmark
cp server/deploy/localmark-api.service \
   server/deploy/localmark-backup.service \
   server/deploy/localmark-backup.timer \
   /etc/systemd/system/
systemctl daemon-reload
systemctl start localmark-api
```

### 步骤 6：验收

```bash
systemctl is-active localmark-api                        # active
curl -s localhost:8000/api/health                        # {"ok":true,...}
curl -s https://localmark.humensmoc.com/ | grep -o 'index-[A-Za-z0-9_-]*\.\(js\|css\)'
shasum -a 256 /opt/apps/localmark/server/static/assets/index-*.js   # 与开发机构建产物对比
systemctl start localmark-backup.service                 # 立即跑一次备份
systemctl status localmark-backup.service --no-pager | tail -5
ls -lt /opt/apps/localmark-data/backups | head -3
```

再手动确认三件事：网页版能登录并打开一篇文档；扩展端同步正常；`systemctl status localmark-api --no-pager` 无 traceback。

## 4. 迁移后的日常部署

```bash
ssh root@liserverlite '
  cd /opt/apps/localmark &&
  git fetch -q origin &&
  OLD=$(git rev-parse --short HEAD) &&
  git reset -q --hard origin/master &&
  NEW=$(git rev-parse --short HEAD) &&
  git diff --name-only $OLD $NEW -- server/pyproject.toml server/uv.lock | grep -q . &&
    /opt/apps/localmark/.venv/bin/pip install -e /opt/apps/localmark/server;
  systemctl restart localmark-api &&
  sleep 2 &&
  echo "deployed $OLD -> $NEW" &&
  curl -s localhost:8000/api/health'
```

要点：
- 部署前本地必须已 `commit` 并 `push`，服务器只跟随 `origin/master`。
- 服务器上出现意外本地改动时（`git status --short` 非空）先停下看差异，不要直接 `reset --hard` 抹掉。
- 依赖变化靠上面那行 `git diff ... | grep` 判断，命中才重装；**数据库 schema 变更仍需单独处理**，不会被自动应用。

回滚：

```bash
# 回退到上一个版本
cd /opt/apps/localmark && git reset --hard <旧 sha> && systemctl restart localmark-api
```

## 5. 整体回退到迁移前（rsync 模式）

```bash
systemctl stop localmark-api
cd /opt/apps
rm -rf localmark && mkdir localmark
tar -xzf /opt/apps/backups/localmark-pre-git-<时间戳>.tar.gz -C /opt/apps
cp /opt/apps/backups/localmark-api.service /opt/apps/backups/localmark-backup.service \
   /opt/apps/backups/localmark-backup.timer /etc/systemd/system/
/opt/apps/localmark/.venv/bin/pip install -e /opt/apps/localmark
systemctl daemon-reload && systemctl start localmark-api
```

## 6. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 服务器存在仓库里没有的文件，被 `rm -rf` 删除 | 线上行为变化 | 步骤 2 的 `diff -r` 必须零差异或差异先并入仓库；整目录 tar 已备份 |
| `pip install -e .` 失败（网络、Python 3.10 兼容） | 服务起不来 | 提前在服务器上试装一次到临时 venv；失败则执行第 5 节整体回退 |
| systemd 路径漏改（备份定时任务最易漏） | 每日备份静默失败 | 步骤 6 手动触发一次备份并看产物；`systemctl list-timers` 确认 timer 仍在 |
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

- [ ] 仓库侧 `.gitignore`、两个 `.service`、`DEPLOYMENT.md` 已提交推送
- [ ] `/opt/apps/backups/` 下有迁移前的 tar 与三个 unit 文件
- [ ] 步骤 2 的目录 diff 为零差异（或差异已处理）
- [ ] 服务器 `git log -1 --oneline` 等于 `origin/master`
- [ ] `git status --short` 在服务器上为空
- [ ] `systemctl is-active localmark-api` 为 `active`，`/api/health` 返回 ok
- [ ] 线上首页引用的 JS 哈希与 `server/static/assets/` 内一致
- [ ] 手动触发一次备份成功，`/opt/apps/localmark-data/backups` 有新文件
- [ ] 网页版登录 + 打开文档 + 划词标注正常
- [ ] `systemctl list-timers --all | grep localmark` 仍有备份 timer
