// Background orchestration for "bulk download subtitles for a Bilibili favorites
// folder". Driven by a message from the favorites-page content script
// (see fav-bulk.ts). For each video it opens one reused background tab, lets the
// real player load, reads the subtitle the same way a single video does
// (readVideoTranscript harvests the page's own player response — it never calls
// a signed subtitle API itself), then writes the subtitle Markdown into the
// user's authorized local folder. Progress and the final report are streamed
// back to the favorites tab.
import * as db from "./db";
import { DirectoryFiles } from "./files";
import { safeQueryPermission } from "./safe-handle";
import { folderName } from "./model";
import { readVideoTranscript, type Transcript } from "./video-transcript";
import { transcriptMarkdown } from "./transcript-download";

export type FavItem = { bvid: string; title: string; invalid?: boolean };
export type FavBulkStart = { type: "fav-bulk-start"; folder: string; items: FavItem[] };
export type FavStatus = "downloaded" | "no-subtitle" | "invalid" | "failed";
export type FavResult = {
  bvid: string;
  title: string;
  status: FavStatus;
  file?: string;
  subtitleType?: string;
  message?: string;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const isBvid = (value: string) => /^BV[0-9A-Za-z]+$/.test(value);

// Runs in MAIN world of the opened video tab. Reports whether the page is an
// unavailable/removed video, so a persistent "waiting for subtitles" failure can
// be classified as invalid rather than merely slow.
function detectInvalidVideo(): boolean {
  try {
    const state = (window as unknown as Record<string, any>).__INITIAL_STATE__;
    if (state && (state.error || state.videoData === null || state.videoInfo === null)) return true;
    const text = (document.body?.innerText || "").slice(0, 1000);
    return /视频去哪了|你要找的视频不见了|稿件不存在|视频不存在|该视频已失效|已被删除|无法观看|访问权限不足/.test(text);
  } catch {
    return false;
  }
}

async function readTabTranscript(tabId: number, bvid: string): Promise<{ transcript?: Transcript; error?: string }> {
  const key = `bilibili:${bvid}:1`;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: "MAIN",
      injectImmediately: true,
      func: readVideoTranscript,
      args: [key, false, "native", "human"],
    });
    const result = res?.result as Transcript | { error: string } | undefined;
    if (!result) return { error: "网页脚本未返回结果" };
    if ("error" in result) return { error: result.error };
    return { transcript: result };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

async function probeInvalid(tabId: number): Promise<boolean> {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId, frameIds: [0] },
      world: "MAIN",
      func: detectInvalidVideo,
    });
    return res?.result === true;
  } catch {
    return false;
  }
}

function buildReportMarkdown(folder: string, results: FavResult[]): string {
  const group = (status: FavStatus) => results.filter((r) => r.status === status);
  const line = (r: FavResult) =>
    `- ${r.title || r.bvid || "未命名"}（${r.bvid || "无 BV 号"}）` +
    `${r.file ? ` → \`${r.file}\`` : ""}` +
    `${r.subtitleType ? `（${r.subtitleType}）` : ""}` +
    `${r.message ? `（${r.message}）` : ""}`;
  const section = (title: string, status: FavStatus) => {
    const rows = group(status);
    return [`## ${title}（${rows.length}）`, ...(rows.length ? rows.map(line) : ["- 无"]), ""].join("\n");
  };
  return [
    `# 收藏夹字幕下载报告：${folder}`,
    "",
    `- 生成时间：${new Date().toLocaleString()}`,
    `- 共 ${results.length} 个；已下载 ${group("downloaded").length}，无字幕 ${group("no-subtitle").length}，已失效 ${group("invalid").length}，失败 ${group("failed").length}`,
    "",
    section("已下载字幕", "downloaded"),
    section("有视频但无字幕", "no-subtitle"),
    section("已失效", "invalid"),
    section("失败 / 超时", "failed"),
  ].join("\n");
}

export async function runFavBulk(start: FavBulkStart, favTabId: number): Promise<void> {
  const send = (message: unknown) => chrome.tabs.sendMessage(favTabId, message).catch(() => {});

  const root = await db.get<FileSystemDirectoryHandle>("root");
  if (!root) {
    void send({ type: "fav-bulk-done", error: "尚未连接本地文件夹：请先在 LocalMark 设置中连接并授权一个文件夹。" });
    return;
  }
  if ((await safeQueryPermission(root, "readwrite")) !== "granted") {
    void send({ type: "fav-bulk-done", error: "本地文件夹授权已失效：请在 LocalMark 设置中重新授权。" });
    return;
  }

  const files = new DirectoryFiles(root);
  const dir = `字幕/${folderName(start.folder || "收藏夹", "fav")}`;
  const items = Array.isArray(start.items) ? start.items : [];

  // Favorites already marked invalid (card with no BV link) go straight to the report.
  const results: FavResult[] = items
    .filter((item) => item.invalid || !isBvid(item.bvid))
    .map((item) => ({ bvid: item.bvid || "", title: item.title, status: "invalid", message: "收藏夹中已标记为失效视频" }));
  const pending = items.filter((item) => !item.invalid && isBvid(item.bvid));
  const total = items.length;
  let done = results.length;

  let tab: chrome.tabs.Tab | null = null;
  try {
    tab = await chrome.tabs.create({ url: "about:blank", active: false });
    const tabId = tab.id;
    if (tabId === undefined) throw Error("无法创建后台标签页。");
    await chrome.tabs.update(tabId, { muted: true });

    for (const item of pending) {
      done++;
      void send({ type: "fav-bulk-progress", done, total, title: item.title });
      try {
        await chrome.tabs.update(tabId, { url: `https://www.bilibili.com/video/${item.bvid}/`, muted: true });
        await sleep(1600);
        let got: { transcript?: Transcript; error?: string } = {};
        let noSubtitle = false;
        let needLogin = false;
        for (let attempt = 0; attempt < 8; attempt++) {
          got = await readTabTranscript(tabId, item.bvid);
          if (got.transcript) break;
          const message = got.error || "";
          if (/未提供可读取的字幕|没有可读取的字幕|字幕文件为空/.test(message)) { noSubtitle = true; break; }
          if (/需要登录/.test(message)) { needLogin = true; break; }
          await sleep(1800);
        }

        if (got.transcript) {
          const transcript = got.transcript;
          const subtitleType = /AI/.test(transcript.source) ? "AI字幕" : "人工字幕";
          const url = `https://www.bilibili.com/video/${item.bvid}/`;
          const markdown = transcriptMarkdown(transcript, item.title, url);
          const file = `${dir}/${folderName(item.title, item.bvid)}-${subtitleType}.md`;
          await files.writeFile(file, markdown);
          results.push({ bvid: item.bvid, title: item.title, status: "downloaded", file, subtitleType });
        } else if (noSubtitle) {
          results.push({ bvid: item.bvid, title: item.title, status: "no-subtitle", message: "该视频没有可读取的字幕" });
        } else if (needLogin) {
          results.push({ bvid: item.bvid, title: item.title, status: "failed", message: "需要登录后才能读取字幕" });
        } else {
          const invalid = await probeInvalid(tabId);
          results.push(
            invalid
              ? { bvid: item.bvid, title: item.title, status: "invalid", message: "视频已失效或无法访问" }
              : { bvid: item.bvid, title: item.title, status: "failed", message: got.error || "字幕加载超时" },
          );
        }
      } catch (error) {
        results.push({
          bvid: item.bvid,
          title: item.title,
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    try {
      await files.writeFile(`${dir}/_字幕下载报告.md`, buildReportMarkdown(start.folder, results));
    } catch {
      /* The on-page report still renders even if the report file cannot be written. */
    }
    void send({ type: "fav-bulk-done", folder: start.folder, dir, results });
  } catch (error) {
    void send({ type: "fav-bulk-done", error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (tab?.id !== undefined) {
      try {
        await chrome.tabs.remove(tab.id);
      } catch {
        /* Tab may already be gone. */
      }
    }
  }
}
