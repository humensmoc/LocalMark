// Favorites-page UI for bulk subtitle download. Injects a button on a Bilibili
// favorites list page (space.bilibili.com/<uid>/favlist?fid=...), enumerates
// every video across all pages (flagging already-invalid cards), asks the
// background worker to download each subtitle into the authorized local folder,
// shows progress, and opens an HTML report when finished.
//
// Runs in the isolated content world; it only reads/clicks the page DOM and
// talks to the background via chrome.runtime messaging.

type FavItem = { bvid: string; title: string; invalid?: boolean };
type FavStatus = "downloaded" | "no-subtitle" | "invalid" | "failed";
type FavResult = {
  bvid: string;
  title: string;
  status: FavStatus;
  file?: string;
  subtitleType?: string;
  message?: string;
};

const HOST_ID = "localmark-fav-bulk-host";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function onFavlistPage(): boolean {
  return (
    location.hostname === "space.bilibili.com" &&
    /^\/\d+\/favlist\/?$/.test(location.pathname) &&
    new URLSearchParams(location.search).has("fid")
  );
}

function favFolderTitle(): string {
  const candidates = [
    ".fav-sidebar-item.cur .text",
    ".fav-sidebar-item.active .text",
    ".collection-info-cover-text",
    ".vui_tabs--nav-text.active",
    ".fav-main-header .title",
  ];
  for (const selector of candidates) {
    const text = document.querySelector(selector)?.textContent?.trim();
    if (text) return text;
  }
  const match = document.title.match(/^(.*?)(?:-|（|\()/);
  if (match && match[1].trim()) return match[1].trim();
  return `收藏夹-${new URLSearchParams(location.search).get("fid") || ""}`;
}

function readCards(seen: Set<string>): FavItem[] {
  const out: FavItem[] = [];
  for (const card of Array.from(document.querySelectorAll<HTMLElement>(".items__item"))) {
    const link = card.querySelector<HTMLAnchorElement>('a[href*="/video/BV"]');
    const titleEl = card.querySelector<HTMLElement>(".bili-video-card__title, [title]");
    const title = (titleEl?.getAttribute("title") || titleEl?.textContent || "").trim();
    const invalidMark = /已失效|失效视频/.test(card.textContent || "");
    if (!link || invalidMark) {
      out.push({ bvid: "", title: title || "已失效视频", invalid: true });
      continue;
    }
    const bvid = (link.href.match(/BV[0-9A-Za-z]+/) || [])[0] || "";
    if (!bvid || seen.has(bvid)) continue;
    seen.add(bvid);
    out.push({ bvid, title });
  }
  return out;
}

async function enumerateAll(onCount: (n: number) => void): Promise<FavItem[]> {
  const seen = new Set<string>();
  const items: FavItem[] = [];
  const collect = () => {
    items.push(...readCards(seen));
    onCount(items.length);
  };
  const firstHref = () =>
    document.querySelector<HTMLAnchorElement>('.items__item a[href*="/video/BV"]')?.href || "";

  collect();
  for (let guard = 0; guard < 100; guard++) {
    const next = Array.from(document.querySelectorAll<HTMLElement>(".vui_pagenation--btn-side")).find(
      (button) => /下一页/.test(button.textContent || ""),
    );
    if (!next || next.className.includes("disabled") || (next as HTMLButtonElement).disabled) break;
    const before = firstHref();
    next.click();
    let changed = false;
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      const now = firstHref();
      if (now && now !== before) {
        changed = true;
        break;
      }
    }
    await sleep(300);
    if (!changed) break;
    collect();
  }
  return items;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] as string,
  );
}

function openReport(folder: string, dir: string, results: FavResult[]): void {
  const labels: Record<FavStatus, string> = {
    downloaded: "已下载字幕",
    "no-subtitle": "有视频但无字幕",
    invalid: "已失效",
    failed: "失败 / 超时",
  };
  const order: FavStatus[] = ["downloaded", "no-subtitle", "invalid", "failed"];
  const count = (status: FavStatus) => results.filter((r) => r.status === status).length;
  const rowsFor = (status: FavStatus) =>
    results
      .filter((r) => r.status === status)
      .map(
        (r) =>
          `<tr><td>${escapeHtml(r.title || r.bvid || "未命名")}</td>` +
          `<td>${r.bvid ? `<a href="https://www.bilibili.com/video/${escapeHtml(r.bvid)}/" target="_blank" rel="noreferrer">${escapeHtml(r.bvid)}</a>` : "无"}</td>` +
          `<td>${escapeHtml(r.subtitleType || "")}</td>` +
          `<td>${escapeHtml(r.file || r.message || "")}</td></tr>`,
      )
      .join("");
  const sections = order
    .map(
      (status) =>
        `<h2>${labels[status]}（${count(status)}）</h2>` +
        `<table><thead><tr><th>标题</th><th>BV 号</th><th>字幕类型</th><th>文件 / 说明</th></tr></thead>` +
        `<tbody>${rowsFor(status) || '<tr><td colspan="4" class="empty">无</td></tr>'}</tbody></table>`,
    )
    .join("");
  const html =
    `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">` +
    `<title>字幕下载报告 · ${escapeHtml(folder)}</title><style>` +
    `body{font:15px/1.6 system-ui,"Microsoft YaHei",sans-serif;max-width:960px;margin:32px auto;padding:0 20px;color:#1f2937;background:#f8fafc}` +
    `h1{font-size:22px}h2{font-size:17px;margin-top:28px}` +
    `.summary{display:flex;gap:16px;flex-wrap:wrap;margin:12px 0 4px}` +
    `.pill{background:#fff;border:1px solid #e2e8f0;border-radius:8px;padding:8px 14px}` +
    `.pill b{font-size:18px}` +
    `table{border-collapse:collapse;width:100%;background:#fff;margin:8px 0 4px}` +
    `th,td{border:1px solid #e5e7eb;padding:6px 10px;text-align:left;vertical-align:top;word-break:break-all}` +
    `th{background:#f1f5f9}.empty{color:#94a3b8;text-align:center}` +
    `.path{color:#475569;font-size:13px;margin-top:10px}a{color:#2563eb}` +
    `</style></head><body>` +
    `<h1>收藏夹字幕下载报告</h1>` +
    `<p>收藏夹：<b>${escapeHtml(folder)}</b></p>` +
    `<div class="summary">` +
    order.map((status) => `<div class="pill"><b>${count(status)}</b><br>${labels[status]}</div>`).join("") +
    `<div class="pill"><b>${results.length}</b><br>总计</div></div>` +
    `<p class="path">字幕文件已保存到本地文件夹：<code>${escapeHtml(dir)}</code>（报告文件 <code>${escapeHtml(dir)}/_字幕下载报告.md</code>）</p>` +
    sections +
    `</body></html>`;

  const report = window.open("", "_blank");
  if (report) {
    report.document.open();
    report.document.write(html);
    report.document.close();
    return;
  }
  // Popup blocked: fall back to a downloadable report page.
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `字幕下载报告-${folder}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function mountFavBulk(): () => void {
  if (!onFavlistPage()) return () => {};
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText =
    "all:initial!important;position:fixed!important;right:24px!important;bottom:24px!important;z-index:2147483646!important;";
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML =
    `<style>` +
    `*{box-sizing:border-box;font:14px/1.5 system-ui,"Microsoft YaHei",sans-serif}` +
    `.btn{background:#fb7299;color:#fff;border:none;border-radius:20px;padding:10px 18px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.18);font-weight:600}` +
    `.btn:disabled{opacity:.6;cursor:default}` +
    `.panel{margin-top:10px;max-width:320px;background:#fff;color:#1f2937;border:1px solid #e5e7eb;border-radius:12px;padding:12px 14px;box-shadow:0 6px 20px rgba(0,0,0,.16);display:none}` +
    `.panel.show{display:block}.bar{height:6px;background:#f1f5f9;border-radius:4px;overflow:hidden;margin:8px 0}` +
    `.bar>i{display:block;height:100%;background:#fb7299;width:0}` +
    `.muted{color:#64748b;font-size:12px}.err{color:#dc2626}` +
    `</style>` +
    `<div style="text-align:right">` +
    `<button class="btn" id="go">批量下载字幕</button>` +
    `<div class="panel" id="panel"><div id="msg">准备中…</div>` +
    `<div class="bar"><i id="fill"></i></div><div class="muted" id="sub"></div></div></div>`;
  document.documentElement.append(host);

  const button = shadow.getElementById("go") as HTMLButtonElement;
  const panel = shadow.getElementById("panel") as HTMLElement;
  const msg = shadow.getElementById("msg") as HTMLElement;
  const fill = shadow.getElementById("fill") as HTMLElement;
  const sub = shadow.getElementById("sub") as HTMLElement;

  let running = false;
  const showPanel = (text: string, isError = false) => {
    panel.classList.add("show");
    msg.textContent = text;
    msg.className = isError ? "err" : "";
  };

  const onMessage = (message: any) => {
    if (!message || typeof message !== "object") return;
    if (message.type === "fav-bulk-progress") {
      const pct = message.total ? Math.round((message.done / message.total) * 100) : 0;
      showPanel(`正在下载字幕 ${message.done}/${message.total}`);
      fill.style.width = `${pct}%`;
      sub.textContent = message.title || "";
    } else if (message.type === "fav-bulk-done") {
      running = false;
      button.disabled = false;
      button.textContent = "批量下载字幕";
      if (message.error) {
        showPanel(message.error, true);
        sub.textContent = "";
        return;
      }
      const results: FavResult[] = message.results || [];
      const got = results.filter((r) => r.status === "downloaded").length;
      fill.style.width = "100%";
      showPanel(`完成：共 ${results.length} 个，已下载字幕 ${got} 个。已打开报告页。`);
      sub.textContent = "";
      openReport(message.folder || favFolderTitle(), message.dir || "", results);
    }
  };
  chrome.runtime.onMessage.addListener(onMessage);

  button.addEventListener("click", async () => {
    if (running) return;
    running = true;
    button.disabled = true;
    button.textContent = "进行中…";
    try {
      showPanel("正在读取收藏夹列表…");
      fill.style.width = "0";
      const folder = favFolderTitle();
      const items = await enumerateAll((n) => (sub.textContent = `已找到 ${n} 个`));
      if (!items.length) {
        running = false;
        button.disabled = false;
        button.textContent = "批量下载字幕";
        showPanel("没有在这个收藏夹里找到视频。", true);
        return;
      }
      showPanel(`开始下载 ${items.length} 个视频的字幕…`);
      const reply = await chrome.runtime.sendMessage({ type: "fav-bulk-start", folder, items });
      if (!reply?.ok) {
        running = false;
        button.disabled = false;
        button.textContent = "批量下载字幕";
        showPanel(reply?.error || "无法启动下载任务。", true);
      }
    } catch (error) {
      running = false;
      button.disabled = false;
      button.textContent = "批量下载字幕";
      showPanel(error instanceof Error ? error.message : String(error), true);
    }
  });

  return () => {
    chrome.runtime.onMessage.removeListener(onMessage);
    host.remove();
  };
}
