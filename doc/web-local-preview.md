# LocalMark 网页端本地样式预览与调试指南

本文档用于在不反复上传数据、不部署服务器的情况下，直接用本地 `_WebCollection` 文件夹的真实数据在**本机与手机局域网**实时调试网页端（`web/src/`）样式与交互。

## 1. 一键启动本地预览服务

在仓库根目录执行：

```bash
node scripts/dev-web-local.mjs
```

启动后终端会打印可访问地址，例如：

- 电脑本机：`http://localhost:5178`
- 手机局域网：`http://<你的Mac局域网IP>:5178`

### 自定义数据目录或端口

默认只读加载 `/Users/ahs/Documents/快捷指令/_WebCollection`，端口 `5178`。如需更换：

```bash
node scripts/dev-web-local.mjs --dir "/你的/_WebCollection/路径" --port 5178
```

也支持通过环境变量指定：

```bash
LOCALMARK_WEB_COLLECTION_DIR="/你的/_WebCollection/路径" PORT=5178 node scripts/dev-web-local.mjs
```

## 2. 工作原理与安全边界

- **严格只读**：脚本（`scripts/dev-web-local.mjs`）只读取 `_WebCollection/` 下的 `data/**/*.json`、`分类标签.json`（兼容 `taxonomy.json`）与 `media/` 图片，不会修改本地数据目录中的任何文件。
- **实时热更新（HMR）**：基于 Vite 开发服务器运行，修改 `web/src/` 下任意 `.tsx` / `.css` 文件保存后，电脑与手机页面会自动刷新生效。
- **完整页面覆盖**：
  - 默认免登录直接进入主页与文章详情页；
  - 点右下角悬浮球「退出登录」可预览登录页样式，输入任意邮箱和密码点登录即可重新进入；
  - 支持在详情页创建内存态分享链接，可直接打开 `/share/<token>` 预览公开分享页和「我的分享」页样式（重启预览脚本后清空）。
- **数据自动刷新**：每隔 5 秒自动检测并重新加载本地 `_WebCollection` 中的最新 JSON。

## 3. 主要样式与页面文件位置

- `web/src/styles.css`：整体深色/浅色翡翠绿配色变量、卡片背景与模糊旋转图标（`.lm-site-backdrop`）、批注左侧弧形样式（`.article-callout`）、整框标注描边（`.mark-card`）、右下角悬浮球与抽屉（`.fab-*`）。
- `web/src/App.tsx`：主页卡片流、右下角两层悬浮球（主页「搜索与筛选」、详情页「高亮与批注」）、详情页头部元信息与分享面板。
- `web/src/ArticleMarkdown.tsx`：全文 Markdown 渲染、段首时间戳剥离、正文高亮锚点与批注渲染。
- `web/src/SharePublicView.tsx`：公开只读分享页（`/share/:token`）。

## 4. 手机局域网打不开时的排查

1. 确认手机与电脑连接在**同一个 Wi-Fi**。
2. 若手机开启了代理/Clash，确认局域网网段（如 `192.168.0.0/16`）走 `DIRECT` 直连。
3. 确认 macOS 防火墙允许 Node 接收局域网传入连接。
4. 终端可能打印多个 IP（含代理虚拟网卡 `198.18.x.x`），手机请选择真实路由器网段 IP（如 `192.168.x.x`）。

## 5. 调完样式后打包并部署上线

1. 在本地构建网页静态产物（输出至 `server/static/`）：

   ```bash
   npm run build:web
   ```

2. 若仅改了 `web/src/`，将 `server/static/` 同步到服务器 `/opt/apps/localmark/static/`（若同步改了后端接口，一并同步 `server/app/` 到 `/opt/apps/localmark/app/`），然后重启服务：

   ```bash
   rsync -az --delete server/static/ liserverlite:/opt/apps/localmark/static/
   rsync -az --delete --exclude '__pycache__' --exclude '.DS_Store' server/app/ liserverlite:/opt/apps/localmark/app/
   ssh liserverlite "systemctl restart localmark-api.service && systemctl is-active localmark-api.service"
   ```

3. 访问 `https://localmark.humensmoc.com/api/health` 确认服务在线，刷新网页版查看线上效果。
