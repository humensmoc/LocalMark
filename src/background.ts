import * as db from "./db";
import {
  emptyLibrary,
  canonicalUrl,
  pageId,
  folderName,
  MarkSchema,
  VideoMarkSchema,
  HighlightPaletteSchema,
  PageSchema,
  PageTagsSchema,
  PageCommentSchema,
  PageRatingSchema,
  PageCategorySchema,
  ArticleSnapshotSchema,
  DEFAULT_CATEGORY,
  PAGE_TOOLS,
  pageToolEnabled,
  type Library,
  type Page,
} from "./model";
import { buildVideoArticleSnapshot, loadVideoAiSettings, safeCodePointSlice, sanitizeForJson, type VideoArticleDraft } from "./video-ai";
import { videoTarget, type Transcript } from "./video-transcript";
import { videoMarksForPage, videoPageUrl } from "./video-marks";
import { captureVideoImage, imagePreview } from "./video-capture";
import { downloadElementImage } from "./element-image";
import { DirectoryFiles } from "./files";
import { safeIsSameEntry, safeQueryPermission } from "./safe-handle";
import { deletePageData } from "./page-delete";
import { SyncEngine } from "./sync";
import { mergeSyncResult } from "./sync-state";
import {
  cloudLogin,
  cloudLogout,
  loadCloudAuth,
  RemoteApiStore,
  saveCloudAuth,
  type CloudAuth,
} from "./cloud-store";
import {
  emptyCloudSyncState,
  enqueueOp,
  HybridCloudSync,
  parseMediaPath,
  type CloudSyncReport,
  type CloudSyncState,
} from "./cloud-sync";
import { mirrorLibraryToLocal } from "./cloud-local-mirror";
import {
  buildSharedOverlay,
  matchesSharedTargetUrl,
  mergeSharedOverlayIntoLibrary,
  type SharedOverlay,
} from "./shared-view";
import { openSidePanelFromPage } from "./page-bridge";
import { bilibiliAudioInfoRequest, transcriptRequest } from "./video-transcript";
import { runFavBulk } from "./fav-bulk-run";
import { gdcPlaybackRequest } from "./gdc-transcript";
import type { Request } from "./protocol";
import { prepareMetadataImport, validateImportBatch, type ImportRequest } from "./metadata-import";
import { metadataFilePath } from "./metadata-names";
import { migrateTaxonomy, manageTaxonomy, bulkTaxonomy, ensureTaxon, projectPage, taxonomyToken, UNCATEGORIZED } from "./taxonomy";
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};
async function library() {
  const lib = (await db.get<Library>("library")) ?? emptyLibrary();
  if (lib.migrationVersion === 1) return lib;
  const beforeMigration = JSON.stringify(lib);
  // Existing installations also opt in explicitly; a missing setting stays off.
  lib.autoGenerateMarkdown = lib.autoGenerateMarkdown === true;
  let changed = false;
  for (const e of Object.values(lib.entries)) {
    if (!Array.isArray(e.page.tags) || e.page.category === undefined) {
      e.page = PageSchema.parse(e.page);
      e.dirty = e.mdDirty = true;
      changed = true;
    }
  }
  migrateTaxonomy(lib);
  lib.migrationVersion = 1;
  if (changed || JSON.stringify(lib) !== beforeMigration) await db.set("library", lib);
  return lib;
}
// Files are serialized separately: a slow disk must not hold the browser-save queue.
let fileQueue: Promise<unknown> = Promise.resolve();
const serialFiles = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = fileQueue.then(fn, fn);
  fileQueue = next.catch(() => {});
  return next;
};
// Cloud sync runs on its own queue so a slow/stalled local folder scan never blocks cloud login or sync.
let cloudQueue: Promise<unknown> = Promise.resolve();
const serialCloud = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = cloudQueue.then(fn, fn);
  cloudQueue = next.catch(() => {});
  return next;
};
async function loadCloudState(): Promise<CloudSyncState> {
  return (await db.get<CloudSyncState>("cloud:state")) ?? emptyCloudSyncState();
}
async function saveCloudState(state: CloudSyncState): Promise<void> {
  await db.set("cloud:state", state);
}
async function loadMediaBlobForCloud(mediaPath: string): Promise<Blob | null> {
  const cached = await db.get<Blob>(`cloud:media:${mediaPath}`);
  if (cached) return cached;
  try {
    const root = await db.get<FileSystemDirectoryHandle>("root");
    if (root && (await safeQueryPermission(root, "read")) === "granted") {
      return await new DirectoryFiles(root).readBlob(mediaPath);
    }
  } catch {}
  return null;
}
async function loadMediaBlobForLocalMirror(cloudAuth: CloudAuth, mediaPath: string): Promise<Blob | null> {
  const cached = await db.get<Blob>(`cloud:media:${mediaPath}`);
  if (cached) return cached;
  const parsed = parseMediaPath(mediaPath);
  if (!parsed) return null;
  const blob = await new RemoteApiStore(cloudAuth).downloadMedia(parsed.pageId, parsed.imageId);
  if (blob) await db.set(`cloud:media:${mediaPath}`, blob);
  return blob;
}
function recordCloudReportIntoLocalState(state: CloudSyncState, report: CloudSyncReport): void {
  const pendingDeletes = new Set(state.localPendingDeletes ?? []);
  for (const id of report.deletedPageIds) pendingDeletes.add(id);
  for (const id of report.touchedPageIds) pendingDeletes.delete(id);
  state.localPendingDeletes = [...pendingDeletes];
}
async function mirrorCloudDeltaToLocal(
  lib: Library,
  state: CloudSyncState,
  cloudAuth: CloudAuth,
  root: FileSystemDirectoryHandle,
  options: {
    forceCheckAllIfUninitialized: boolean;
    extraTouchedIds?: ReadonlySet<string>;
    forceTaxonomy?: boolean;
  },
) {
  const mirroredMap = (state.localMirroredPageRevisions ??= {});
  const pendingDeletes = new Set(state.localPendingDeletes ?? []);
  const isInitialBaseline = Object.keys(mirroredMap).length === 0;

  let pageIds: Set<string> | undefined;
  if (isInitialBaseline && options.forceCheckAllIfUninitialized) {
    pageIds = undefined;
  } else {
    pageIds = new Set<string>(options.extraTouchedIds ?? []);
    if (!isInitialBaseline) {
      for (const id of Object.keys(lib.entries)) {
        const rev = state.pageRevisions[id] ?? 1;
        if (mirroredMap[id] !== rev) pageIds.add(id);
      }
    }
  }

  const includeTaxonomy =
    Boolean(options.forceTaxonomy) ||
    (isInitialBaseline && options.forceCheckAllIfUninitialized) ||
    (state.localMirroredTaxonomyRevision !== undefined &&
      state.localMirroredTaxonomyRevision !== state.taxonomyRevision);

  if (pageIds !== undefined && pageIds.size === 0 && pendingDeletes.size === 0 && !includeTaxonomy) {
    return {
      writtenPages: 0,
      skippedPages: Object.keys(lib.entries).length,
      deletedPages: 0,
      writtenMarkdown: 0,
      skippedMarkdown: 0,
      writtenMedia: 0,
      taxonomyWritten: false,
      warnings: [] as string[],
    };
  }

  lib.directoryName = root.name || "已授权目录";
  const result = await mirrorLibraryToLocal(lib, new DirectoryFiles(root), {
    pageIds,
    deletedPageIds: pendingDeletes,
    includeTaxonomy,
    skipIfSameUpdatedAt: isInitialBaseline && options.forceCheckAllIfUninitialized,
    scanAliases: pendingDeletes.size > 0,
    concurrency: 12,
    loadMediaBlob: (mediaPath) => loadMediaBlobForLocalMirror(cloudAuth, mediaPath),
    onPageMirrored: (id) => {
      mirroredMap[id] = state.pageRevisions[id] ?? 1;
    },
    onPageDeleted: (id) => {
      pendingDeletes.delete(id);
      delete mirroredMap[id];
    },
  });
  state.localPendingDeletes = [...pendingDeletes];
  if (includeTaxonomy && !result.warnings.some((w) => w.startsWith("分类标签写入失败"))) {
    state.localMirroredTaxonomyRevision = state.taxonomyRevision;
  }
  return result;
}
async function mirrorCloudReportToLocal(
  lib: Library,
  state: CloudSyncState,
  cloudAuth: CloudAuth,
  report: CloudSyncReport,
): Promise<{ ok: boolean; reason?: string }> {
  const root = await db.get<FileSystemDirectoryHandle>("root");
  if (!root) return { ok: false, reason: "尚未连接本地文件夹" };
  const perm = await safeQueryPermission(root, "readwrite");
  if (perm !== "granted") {
    return {
      ok: false,
      reason:
        perm === "stale"
          ? "本地文件夹连接已失效，请在设置中重新选择文件夹"
          : "本地文件夹权限已失效，请在设置中重新授权",
    };
  }
  const result = await mirrorCloudDeltaToLocal(lib, state, cloudAuth, root, {
    forceCheckAllIfUninitialized: false,
    extraTouchedIds: report.touchedPageIds,
    forceTaxonomy: report.taxonomyChanged,
  });
  if (result.warnings.length) {
    return { ok: false, reason: result.warnings[0] };
  }
  return { ok: true };
}
async function sync(ids?: ReadonlySet<string>, resolution?: { pageId?: string; choice: "local" | "disk" }) {
  const before = await serial(library);
  const lib = structuredClone(before);
  const persist = () => serial(async () => {
    const latest = mergeSyncResult(await library(), before, lib);
    await db.set("library", latest);
  });
  const cloudAuth = await loadCloudAuth();
  if (cloudAuth) {
    const state = await loadCloudState();
    const engine = new HybridCloudSync(new RemoteApiStore(cloudAuth), loadMediaBlobForCloud);
    try {
      let report: CloudSyncReport;
      if (resolution) {
        report = { touchedPageIds: new Set(), deletedPageIds: new Set(), taxonomyChanged: false };
        if (resolution.pageId) {
          await engine.resolvePageConflict(lib, state, resolution.pageId, resolution.choice);
          if (lib.entries[resolution.pageId]) report.touchedPageIds.add(resolution.pageId);
          else report.deletedPageIds.add(resolution.pageId);
        } else {
          await engine.resolveTaxonomyConflict(lib, state, resolution.choice);
          report.taxonomyChanged = true;
        }
      } else {
        report = await engine.syncAll(lib, state);
      }
      recordCloudReportIntoLocalState(state, report);
      if (
        lib.cloudMirrorLocal === true &&
        (report.touchedPageIds.size > 0 ||
          report.deletedPageIds.size > 0 ||
          report.taxonomyChanged ||
          (state.localPendingDeletes?.length ?? 0) > 0)
      ) {
        try {
          const mirrorOutcome = await mirrorCloudReportToLocal(lib, state, cloudAuth, report);
          if (mirrorOutcome.ok && lib.status === "已与云端服务器同步") {
            lib.status = "已与云端同步并保存到本地";
          } else if (!mirrorOutcome.ok && mirrorOutcome.reason) {
            lib.status = `${lib.status}（本地未写入：${mirrorOutcome.reason}）`;
          }
        } catch (mirrorErr) {
          const msg = mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr);
          lib.status = `${lib.status}（本地写入失败：${msg}）`;
        }
      }
      await saveCloudState(state);
      await persist();
    } catch (e) {
      if (resolution) throw e;
      state.lastError = e instanceof Error ? e.message : String(e);
      lib.status = "云端同步暂不可用（已暂存本地队列）：" + state.lastError;
      await saveCloudState(state);
      await persist();
    }
    return;
  }
  const root = await db.get<FileSystemDirectoryHandle>("root");
  if (!root) {
    if (resolution) throw Error("请先在设置中连接并授权文件夹");
    delete lib.directoryName;
    lib.status = "尚未连接文件夹；已暂存浏览器，待同步";
    await persist();
    return;
  }
  try {
    lib.directoryName = root.name || "已授权目录";
    const perm = await safeQueryPermission(root, "readwrite");
    if (perm !== "granted") {
      if (resolution) throw Error("请先在设置中连接并授权文件夹");
      lib.status =
        perm === "stale"
          ? "旧文件夹连接已失效；已暂存浏览器，请在设置中重新选择文件夹"
          : "文件夹权限已失效；已暂存浏览器，请在设置中重新授权";
      await persist();
      return;
    }
    const engine = new SyncEngine(lib, new DirectoryFiles(root), persist);
    if (resolution) {
      if (resolution.pageId) await engine.resolve(resolution.pageId, resolution.choice);
      else await engine.resolveTaxonomy(resolution.choice);
    }
    else await engine.run(ids);
  } catch (e) {
    if (resolution) throw e;
    lib.status =
      "无法同步本地文件：" + (e instanceof Error ? e.message : String(e));
    await persist();
  }
}
async function notify() {
  // Extension pages do not receive tabs.sendMessage (only content scripts do).
  void chrome.runtime.sendMessage({ type: "changed" }).catch(() => {});
  for (const tab of await chrome.tabs.query({}))
    if (tab.id)
      chrome.tabs.sendMessage(tab.id, { type: "changed" }).catch(() => {});
}
const pendingPages = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushQueued = false;
let notifyTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleNotify() {
  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = undefined;
    void notify().catch(() => {});
  }, 200);
}
function scheduleSync(id = "") {
  pendingPages.add(id);
  if (flushTimer || flushQueued) return;
  // Combine a short burst into one writer job. Durable dirty flags survive worker exit.
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    flushQueued = true;
    void (async () => {
      const runner = (await loadCloudAuth()) ? serialCloud : serialFiles;
      await runner(async () => {
        const ids = new Set([...pendingPages].filter(Boolean));
        pendingPages.clear();
        try {
          await sync(ids);
          await notify();
        } finally {
          flushQueued = false;
          const next = pendingPages.values().next().value;
          if (pendingPages.size) scheduleSync(next);
        }
      });
    })().catch(() => {
      flushQueued = false;
    });
  }, 750);
}
async function savePage(m: Extract<Request, { type: "save-page" }>, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
  const url = canonicalUrl(m.url);
  if (!/^https?:\/\//.test(url)) throw Error("仅支持 HTTP/HTTPS 网页");
  if (sender.tab?.url && canonicalUrl(sender.tab.url) !== url)
    throw Error("网页已切换，请重新选择文字");
  if (m.mark.anchor.kind === "element") throw Error("仅支持文字批注");
  let meta = await db.getLibraryMeta();
  if (meta?.migrationVersion !== 1) {
    await library();
    meta = await db.getLibraryMeta();
  }
  if (!meta) throw Error("浏览器资料尚未初始化");
  const id = await db.getLibraryEntryIdForUrl(url) ?? await pageId(url);
  const now = new Date().toISOString();
  let entry = await db.getLibraryEntry(id);
  if (entry && entry.page.url !== url) throw Error("网页 ID 冲突，请刷新后重试");
  if (!entry) {
    const title = (m.title || new URL(url).hostname).slice(0, 1000);
    const page: Page = {
      schemaVersion: 2, id, url, originalUrl: m.url, title,
      favicon: /^https?:\/\//.test(m.favicon) ? m.favicon : "",
      folderName: folderName(title, id), createdAt: now, updatedAt: now,
      annotations: [], tags: [], category: DEFAULT_CATEGORY,
      categoryId: UNCATEGORIZED, tagIds: [],
    };
    entry = { page, baseJson: null, baseMd: null, dirty: true, mdDirty: true };
  }
  const old = m.mark.id ? entry.page.annotations.find(mark => mark.id === m.mark.id) : undefined;
  if (m.mark.id && (!old || old.updatedAt !== m.mark.expectedUpdatedAt || JSON.stringify(old) !== m.mark.expectedMark))
    throw Error("此标注已在其他标签页或文件中修改，请刷新后再编辑。当前输入尚未保存。");
  const time = old && now <= old.updatedAt ? new Date(Date.parse(old.updatedAt) + 1).toISOString() : now;
  const mark = MarkSchema.parse({
    ...m.mark, id: old?.id ?? crypto.randomUUID(), createdAt: old?.createdAt ?? time,
    updatedAt: time, tags: old?.tags ?? [],
  });
  if (old) entry.page.annotations[entry.page.annotations.indexOf(old)] = mark;
  else entry.page.annotations.push(mark);
  entry.page.updatedAt = time;
  entry.dirty = entry.mdDirty = true;
  const hasCloud = !!(await loadCloudAuth());
  const hasRoot = !!(await db.get<FileSystemDirectoryHandle>("root"));
  const status = hasCloud
    ? "已暂存浏览器，正在同步到云端"
    : hasRoot
      ? "已暂存浏览器，正在写入文件"
      : "尚未连接文件夹；已暂存浏览器，待同步";
  await db.saveLibraryEntry(id, entry, { lastColor: mark.color, status });
  if (hasCloud || hasRoot) scheduleSync(id);
  scheduleNotify();
  return { entry, status, lastColor: mark.color };
}
async function pageSnapshot(m: Extract<Request, { type: "page-snapshot" }>, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
  const url = canonicalUrl(m.url);
  if (!/^https?:\/\//.test(url)) throw Error("仅支持 HTTP/HTTPS 网页");
  if (sender.tab?.url && canonicalUrl(sender.tab.url) !== url)
    throw Error("网页已切换，请重试");
  let meta = await db.getLibraryMeta();
  if (meta?.migrationVersion !== 1) {
    await library();
    meta = await db.getLibraryMeta();
  }
  if (!meta) throw Error("浏览器资料尚未初始化");
  const id = await db.getLibraryEntryIdForUrl(url) ?? await pageId(url);
  const entry = await db.getLibraryEntry(id);
  if (m.refresh && await db.get<FileSystemDirectoryHandle>("root")) scheduleSync(id);
  return { ...meta, entries: entry ? { [id]: entry } : {} };
}
function isLibraryUI(sender: chrome.runtime.MessageSender) {
  return ["dashboard.html", "sidepanel.html"].some(path => sender.url === chrome.runtime.getURL(path));
}
async function videoRoot(mode: "read" | "readwrite") {
  const root = await db.get<FileSystemDirectoryHandle>("root");
  if (!root || (await safeQueryPermission(root, mode)) !== "granted")
    throw Error("请先在设置中连接并授权 LocalMark 资料文件夹。");
  return new DirectoryFiles(root);
}
async function videoMutation(m: Extract<Request, { type: "video-save" | "video-delete" }>, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
  const lib = await library();
  if (m.type === "video-delete") {
    const entry = lib.entries[m.pageId];
    const old = entry?.page.videoMarks?.find(mark => mark.id === m.id);
    if (!entry || !old || old.updatedAt !== m.expectedUpdatedAt || JSON.stringify(old) !== m.expectedMark)
      throw Error("视频标注已改变，请刷新后重试。");
    let backup: Blob | null = null, files: DirectoryFiles | null = null;
    if (old.imagePath) {
      files = await videoRoot("readwrite");
      backup = await files.readBlob(old.imagePath);
      if (backup) await files.remove(old.imagePath);
    }
    try {
      entry.page.videoMarks = entry.page.videoMarks!.filter(mark => mark.id !== old.id);
      entry.page.updatedAt = new Date().toISOString();
      entry.dirty = entry.mdDirty = true;
      lib.status = "已暂存浏览器，正在写入文件";
      await db.set("library", lib);
    } catch (error) {
      if (backup && files) await files.writeBlob(old.imagePath!, backup);
      throw error;
    }
    scheduleSync(entry.page.id);
    void notify().catch(() => {});
    return lib;
  }
  const target = videoTarget(m.url);
  if (!target || target.key !== m.videoKey ||
      (!isLibraryUI(sender) && (sender.frameId !== 0 || videoTarget(sender.tab?.url ?? "")?.key !== m.videoKey)))
    throw Error("当前视频已切换，请重新加载字幕后重试。");
  const url = videoPageUrl(target);
  const id = await pageId(url);
  let entry = lib.entries[id];
  if (entry?.issue) throw Error(entry.issue.message);
  const now = new Date().toISOString();
  const old = m.mark.id ? entry?.page.videoMarks?.find(mark => mark.id === m.mark.id) : undefined;
  if (m.mark.id && (!old || old.updatedAt !== m.mark.expectedUpdatedAt || JSON.stringify(old) !== m.mark.expectedMark))
    throw Error("视频标注已在其他窗口修改，当前内容尚未保存。");
  if (old && old.kind !== m.mark.kind) throw Error("不能改变视频标注的类型。");
  if (m.mark.kind === "screenshot" && !old && !m.captureRect)
    throw Error("新截图缺少视频画面范围。");
  if (m.mark.kind !== "screenshot" && m.captureRect)
    throw Error("只有截图可以包含视频画面范围。");
  const markId = old?.id ?? crypto.randomUUID();
  const imagePath = old?.imagePath ?? (m.mark.kind === "screenshot" ? `media/${id}/${markId}.png` : undefined);
  const time = old && now <= old.updatedAt ? new Date(Date.parse(old.updatedAt) + 1).toISOString() : now;
  const mark = VideoMarkSchema.parse({ ...m.mark, id: markId, videoKey: target.key, imagePath,
    createdAt: old?.createdAt ?? time, updatedAt: time });
  let imageFiles: DirectoryFiles | null = null;
  if (m.captureRect) {
    imageFiles = await videoRoot("readwrite");
    const image = await captureVideoImage(sender, m.captureRect);
    try { await imageFiles.writeBlob(imagePath!, image); }
    catch (error) {
      await imageFiles.remove(imagePath!).catch(() => {});
      throw error;
    }
  }
  try {
    if (!entry) {
      const title = (m.title || new URL(url).hostname).slice(0, 1000);
      const page: Page = { schemaVersion: 5, id, url, originalUrl: m.url, title,
        favicon: /^https?:\/\//.test(m.favicon) ? m.favicon : "", folderName: folderName(title, id),
        createdAt: time, updatedAt: time, annotations: [], videoMarks: [], tags: [], category: DEFAULT_CATEGORY,
        categoryId: UNCATEGORIZED, tagIds: [] };
      entry = lib.entries[id] = { page, baseJson: null, baseMd: null, dirty: true, mdDirty: true };
    }
    // library() migrated existing entries once; new pages already use ID relations.
    entry.page.schemaVersion = 5;
    entry.page.videoMarks ??= [];
    if (old) entry.page.videoMarks[entry.page.videoMarks.findIndex(item => item.id === old.id)] = mark;
    else entry.page.videoMarks.push(mark);
    entry.page.updatedAt = time;
    entry.dirty = entry.mdDirty = true;
    lib.lastColor = mark.color;
    lib.status = "已暂存浏览器，正在写入文件";
    await db.set("library", lib);
  } catch (error) {
    if (imageFiles) await imageFiles.remove(imagePath!).catch(() => {});
    throw error;
  }
  scheduleSync(id);
  void notify().catch(() => {});
  return lib;
}
async function handle(m: Request, sender: chrome.runtime.MessageSender, image?: { id: string; path: string }) {
  if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
  if (m.type === "dashboard") {
    const url = chrome.runtime.getURL("dashboard.html");
    const { dashboardOpenMode } = await chrome.storage.local.get("dashboardOpenMode");
    if (dashboardOpenMode === "tab") {
      const { dashboardTabId } = await chrome.storage.session.get("dashboardTabId");
      if (typeof dashboardTabId === "number") {
        try {
          const tab = await chrome.tabs.get(dashboardTabId);
          const window = await chrome.windows.get(tab.windowId);
          if (tab.url === url && window.type === "normal") {
            await chrome.windows.update(tab.windowId, { focused: true });
            await chrome.tabs.update(dashboardTabId, { active: true });
            return library();
          }
        } catch { /* The tab or window was closed while opening. */ }
      }
      const opened = await chrome.tabs.create({ url });
      await chrome.storage.session.set({ dashboardTabId: opened.id });
      return library();
    }
    const { dashboardWindowId } = await chrome.storage.session.get("dashboardWindowId");
    if (typeof dashboardWindowId === "number") {
      try {
        await chrome.windows.update(dashboardWindowId, { focused: true });
        return library();
      } catch { /* The previous window was closed. */ }
    }
    const opened = await chrome.windows.create({ url, type: "popup", width: 1440, height: 920 });
    await chrome.storage.session.set({ dashboardWindowId: opened.id });
    return library();
  }
  if (m.type === "settings") {
    await chrome.runtime.openOptionsPage();
    return library();
  }
  if (m.type === "open") {
    const u = new URL(m.url);
    if (!["http:", "https:"].includes(u.protocol)) throw Error("不支持此链接");
    await chrome.tabs.create({ url: u.href });
    return library();
  }
  const lib = await library();
  if (m.type === "snapshot") return lib;
  if (m.type === "highlight-palette") {
    if (sender.url !== chrome.runtime.getURL("settings.html"))
      throw Error("请在设置中修改高亮颜色。");
    lib.highlightPalette = HighlightPaletteSchema.parse(m.colors);
    await db.set("library", lib);
    void notify().catch(() => {});
    return lib;
  }
  if (m.type === "show-page-tools") {
    if (sender.url !== chrome.runtime.getURL("settings.html"))
      throw Error("请在设置中修改网页悬浮按钮开关。");
    if (typeof m.enabled !== "boolean") throw Error("开关值无效。");
    if (m.tool !== undefined && !PAGE_TOOLS.some(tool => tool.id === m.tool))
      throw Error("网页按钮类型无效。");
    if (m.tool) {
      lib.pageTools = Object.fromEntries(PAGE_TOOLS.map(tool => [tool.id,
        tool.id === m.tool ? m.enabled : pageToolEnabled(lib, tool.id)]));
    } else {
      lib.showPageTools = m.enabled;
      lib.pageTools = Object.fromEntries(PAGE_TOOLS.map(tool => [tool.id, m.enabled]));
    }
    await db.set("library", lib);
    void notify().catch(() => {});
    return lib;
  }
  if (m.type === "auto-generate-markdown") {
    if (sender.url !== chrome.runtime.getURL("settings.html"))
      throw Error("请在设置中修改 Markdown 自动生成开关。");
    if (typeof m.enabled !== "boolean") throw Error("开关值无效。");
    lib.autoGenerateMarkdown = m.enabled;
    for (const e of Object.values(lib.entries)) {
      e.mdDirty = m.enabled;
      if (!m.enabled && e.issue?.kind === "markdown") delete e.issue;
    }
    await db.set("library", lib);
    return lib;
  }
  if (m.type === "cloud-mirror-local") {
    if (!sender.url?.startsWith(chrome.runtime.getURL("settings.html")))
      throw Error("请在设置中修改云端同步本地备份开关。");
    if (typeof m.enabled !== "boolean") throw Error("开关值无效。");
    lib.cloudMirrorLocal = m.enabled;
    await db.set("library", lib);
    void notify().catch(() => {});
    return lib;
  }
  if (m.type === "taxonomy" || m.type === "bulk-taxonomy") {
    if (sender.url !== chrome.runtime.getURL("dashboard.html")) throw Error("请在仪表盘管理分类和标签。");
    const next = structuredClone(lib);
    const changed = m.type === "taxonomy"
      ? manageTaxonomy(next, m.action, m.expected)
      : bulkTaxonomy(next, m.selected, m.action, m.expected);
    next.status = m.type === "taxonomy" && m.action.operation === "describe"
      ? "已更新资料说明；已暂存浏览器，等待文件同步"
      : `已修改 ${changed.length} 篇网页；已暂存浏览器，等待文件同步`;
    await db.set("library", next);
    for (const id of changed) scheduleSync(id);
    scheduleSync();
    void notify().catch(() => {});
    return next;
  }
  if (m.type === "directory-connected") {
    if (!sender.url?.startsWith(chrome.runtime.getURL("")))
      throw Error("只能从插件设置连接目录");
    const next = await db.get<FileSystemDirectoryHandle>("pendingRoot"),
      old = await db.get<FileSystemDirectoryHandle>("root");
    if (!next) throw Error("请重新选择文件夹");
    const sameEntry = await safeIsSameEntry(next, old);
    lib.directoryName = next.name || "已授权目录";
    if (old && !sameEntry) {
      delete lib.taxonomyBase;
      delete lib.taxonomyIssue;
      lib.taxonomyDirty = true;
      for (const e of Object.values(lib.entries)) {
        e.baseJson = null;
        e.baseMd = null;
        e.dirty = true;
        e.mdDirty = true;
        delete e.issue;
      }
      const cloudState = await loadCloudState();
      cloudState.localMirroredPageRevisions = {};
      delete cloudState.localMirroredTaxonomyRevision;
      cloudState.localPendingDeletes = [];
      await saveCloudState(cloudState);
    }
    await db.set("library", lib);
    await db.set("root", next);
    return lib;
  }
  let changedId: string;
  if (m.type === "save" || m.type === "page-tag" || m.type === "page-comment" || m.type === "page-article" || m.type === "page-category" || m.type === "page-title" || m.type === "page-rating") {
    const dashboard = sender.url === chrome.runtime.getURL("dashboard.html");
    const url = canonicalUrl(m.url);
    if (!/^https?:\/\//.test(url)) throw Error("仅支持 HTTP/HTTPS 网页");
    if (!dashboard && sender.tab?.url && canonicalUrl(sender.tab.url) !== url)
      throw Error("网页已切换，请重新选择文字");
    const id = Object.values(lib.entries).find(e => e.page.url === url)?.page.id ?? await pageId(url),
      now = new Date().toISOString();
    changedId = id;
    let e = lib.entries[id];
    if ((dashboard && !e) || (isLibraryUI(sender) && e?.issue))
      throw Error(e?.issue?.message ?? "该网页已不存在，请刷新列表。");
    if (m.type === "page-title") {
      if ((e?.page.title ?? null) !== m.expectedTitle)
        throw Error("标题已在其他标签页或文件中修改，当前输入尚未保存。请复制输入后取消编辑，核对最新标题。");
      if (typeof m.title !== "string" || !m.title.trim() || m.title.trim().length > 1000)
        throw Error("标题不能为空，且不能超过 1000 个字符。");
    }
    if (!e) {
      const title = ((m.type === "page-title" ? m.title.trim() : m.title) || new URL(url).hostname).slice(0, 1000);
      const p: Page = {
        schemaVersion: 2,
        id,
        url,
        originalUrl: m.url,
        title,
        favicon: /^https?:\/\//.test(m.favicon) ? m.favicon : "",
        folderName: folderName(title, id),
        createdAt: now,
        updatedAt: now,
        annotations: [],
        tags: [],
        category: DEFAULT_CATEGORY,
        categoryId: UNCATEGORIZED,
        tagIds: [],
      };
      e = lib.entries[id] = {
        page: p,
        baseJson: null,
        baseMd: null,
        dirty: true,
        mdDirty: true,
      };
    }
    // Existing pages were migrated by library(); a new page starts at schema v2.
    if (m.type === "page-title") {
      e.page.title = m.title.trim();
      e.page.updatedAt = now;
      e.dirty = e.mdDirty = true;
    } else if (m.type === "page-category") {
      if (lib.taxonomyIssue) throw Error(lib.taxonomyIssue);
      if (m.expectedTaxonomy && m.expectedTaxonomy !== taxonomyToken(lib)) throw Error("分类已改变，请刷新后重试。");
      if (e.page.category !== m.expectedCategory)
        throw Error("主分类已在其他标签页或文件中修改，请刷新后重新选择。");
      const name = PageCategorySchema.parse(m.category);
      const category = m.categoryId ? lib.taxonomy!.categories.find(x => x.id === m.categoryId) : ensureTaxon(lib, "categories", name);
      if (!category) throw Error("主分类已不存在。");
      e.page.categoryId = category.id;
      projectPage(lib, e.page);
      e.page.updatedAt = now;
      e.dirty = e.mdDirty = true;
    } else if (m.type === "page-rating") {
      if ((e.page.rating ?? null) !== m.expectedRating)
        throw Error("评分已在其他页面或文件中修改，请读取最新评分后重试。");
      if (m.rating === null) delete e.page.rating;
      else e.page.rating = PageRatingSchema.parse(m.rating);
      e.page.updatedAt = now;
      e.dirty = e.mdDirty = true;
    } else if (m.type === "page-comment") {
      if ((e.page.comment ?? "") !== m.expectedComment)
        throw Error("网页评论已在其他标签页或文件中修改，当前输入尚未保存。请复制当前输入后，点击“读取最新评论”核对。");
      e.page.comment = PageCommentSchema.parse(m.comment);
      e.page.updatedAt = now;
      e.dirty = e.mdDirty = true;
    } else if (m.type === "page-article") {
      e.page.article = ArticleSnapshotSchema.parse(m.article);
      e.page.updatedAt = now;
      e.dirty = true;
    } else if (m.type === "page-tag") {
      if (lib.taxonomyIssue) throw Error(lib.taxonomyIssue);
      if (m.expectedTaxonomy && m.expectedTaxonomy !== taxonomyToken(lib)) throw Error("标签已改变，请刷新后重试。");
      const [tag] = PageTagsSchema.parse([m.tag]);
      const target = m.tagId ? lib.taxonomy!.tags.find(x => x.id === m.tagId)
        : m.action === "add" ? ensureTaxon(lib, "tags", tag) : lib.taxonomy!.tags.find(x => x.name === tag);
      if (!target) throw Error("标签已不存在。");
      e.page.tagIds = m.action === "add" ? [...new Set([...e.page.tagIds!, target.id])] : e.page.tagIds!.filter(id => id !== target.id);
      if (e.page.tagIds.length > 500) throw Error("每篇网页最多允许 500 个标签。");
      projectPage(lib, e.page);
      e.page.updatedAt = now;
      e.dirty = e.mdDirty = true;
    } else {
      const old = m.mark.id
        ? e.page.annotations.find((a) => a.id === m.mark.id)
        : undefined;
      if (
        m.mark.id &&
        (!old ||
          old.updatedAt !== m.mark.expectedUpdatedAt ||
          JSON.stringify(old) !== m.mark.expectedMark)
      )
        throw Error(
          "此标注已在其他标签页或文件中修改，请刷新后再编辑。当前输入尚未保存。",
        );
      const time =
        old && now <= old.updatedAt
          ? new Date(Date.parse(old.updatedAt) + 1).toISOString()
          : now;
      const mark = MarkSchema.parse({
        ...m.mark,
        id: old?.id ?? image?.id ?? crypto.randomUUID(),
        imagePath: image?.path ?? (m.mark.anchor.kind === "element" && m.mark.anchor.tag === "img" ? old?.imagePath : undefined),
        createdAt: old?.createdAt ?? time,
        updatedAt: time,
        tags: old?.tags ?? [],
      });
      if (old) e.page.annotations[e.page.annotations.indexOf(old)] = mark;
      else e.page.annotations.push(mark);
      if (mark.anchor.kind === "element" && e.page.schemaVersion < 3) e.page.schemaVersion = 3;
      e.page.updatedAt = time;
      e.dirty = true;
      e.mdDirty = true;
      lib.lastColor = mark.color;
    }
  } else if (m.type === "delete") {
    if (isLibraryUI(sender)) {
      if (lib.entries[m.pageId]?.issue) throw Error(lib.entries[m.pageId].issue!.message);
    }
    changedId = m.pageId;
    const e = lib.entries[m.pageId],
      old = e?.page.annotations.find((a) => a.id === m.id);
    if (
      !e ||
      !old ||
      old.updatedAt !== m.expectedUpdatedAt ||
      JSON.stringify(old) !== m.expectedMark
    )
      throw Error("标注已改变，请刷新后重试");
    e.page.annotations = e.page.annotations.filter((a) => a.id !== m.id);
    e.page.updatedAt = new Date().toISOString();
    e.dirty = true;
    e.mdDirty = true;
  } else throw Error("未知操作");
  lib.status = "已暂存浏览器，正在写入文件";
  await db.set("library", lib);
  scheduleSync(changedId);
  void notify().catch(() => {});
  return lib;
}
async function dispatch(m: Request | ImportRequest, sender: chrome.runtime.MessageSender) {
  if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
  if (m.type === "page-snapshot") return serial(() => pageSnapshot(m, sender));
  if (m.type === "save-page") return serial(() => savePage(m, sender));
  if (m.type === "page-delete") {
    if (sender.url !== chrome.runtime.getURL("sidepanel.html"))
      throw Error("请在当前页面侧栏中删除网页数据。");
    if (!/^[a-f0-9]{16}$/.test(m.pageId)) throw Error("网页 ID 无效。");
    return serialFiles(async () => {
      await sync(new Set([m.pageId]));
      const cloudAuth = await loadCloudAuth();
      if (cloudAuth) {
        const next = await serial(async () => {
          const lib = await library();
          const entry = lib.entries[m.pageId];
          if (!entry || entry.page.updatedAt !== m.expectedUpdatedAt)
            throw Error("网页数据已改变，请刷新侧栏后重试。");
          delete lib.entries[m.pageId];
          const state = await loadCloudState();
          enqueueOp(state, { kind: "delete-page", pageId: m.pageId, queuedAt: Date.now() });
          await saveCloudState(state);
          await db.set("library", lib);
          return lib;
        });
        await sync();
        await notify();
        return await serial(library);
      }
      const files = await videoRoot("readwrite");
      const next = await serial(async () => {
        const lib = await library();
        const entry = lib.entries[m.pageId];
        if (!entry || entry.page.updatedAt !== m.expectedUpdatedAt)
          throw Error("网页数据已改变，请刷新侧栏后重试。");
        await deletePageData(entry, files, async () => {
          delete lib.entries[m.pageId];
          await db.set("library", lib);
        });
        return lib;
      });
      await notify();
      return next;
    });
  }
  if (m.type === "video-save" || m.type === "video-delete")
    return serialFiles(async () => {
      if (isLibraryUI(sender)) await sync();
      return serial(() => videoMutation(m, sender));
    });
  if (m.type === "save" && (m.imageSource !== undefined ||
      (m.mark.id && m.mark.anchor.kind === "element"))) {
    if (m.imageSource !== undefined && (m.mark.anchor.kind !== "element" || m.mark.anchor.tag !== "img"))
      throw Error("只有图片元素可以保存图片文件。");
    return serialFiles(async () => {
      const url = canonicalUrl(m.url);
      const current = await library();
      const currentId = Object.values(current.entries).find(entry => entry.page.url === url)?.page.id ?? await pageId(url);
      if (isLibraryUI(sender)) await sync(new Set([currentId]));
      const cloudAuth = await loadCloudAuth();
      if (m.imageSource !== undefined && !cloudAuth) await videoRoot("readwrite");
      const image = m.imageSource === undefined ? null : await downloadElementImage(m.imageSource);
      return serial(async () => {
        const lib = await library();
        const entry = Object.values(lib.entries).find(item => item.page.url === url);
        const id = entry?.page.id ?? currentId;
        const old = m.mark.id ? entry?.page.annotations.find(mark => mark.id === m.mark.id) : undefined;
        if (m.mark.id && (!old || old.updatedAt !== m.mark.expectedUpdatedAt || JSON.stringify(old) !== m.mark.expectedMark))
          throw Error("此标注已在其他标签页或文件中修改，请刷新后再编辑。当前输入尚未保存。");
        if (!old && m.mark.anchor.kind === "element" && m.mark.anchor.tag === "img" && !image)
          throw Error("新图片标注缺少图片内容，请在网页重新选择图片。");
        const oldPath = old?.imagePath;
        if (!image && (!oldPath || (m.mark.anchor.kind === "element" && m.mark.anchor.tag === "img")))
          return handle(m, sender);
        const imageId = old?.id ?? crypto.randomUUID();
        const path = image ? (oldPath ?? `media/${id}/${imageId}.png`) : oldPath!;
        if (cloudAuth && !(await db.get<FileSystemDirectoryHandle>("root"))) {
          if (image) await db.set(`cloud:media:${path}`, image);
          return handle(m, sender, image ? { id: imageId, path } : undefined);
        }
        const files = await videoRoot("readwrite");
        const backup = oldPath ? await files.readBlob(oldPath) : null;
        if (image) {
          await files.writeBlob(path, image);
          if (cloudAuth) await db.set(`cloud:media:${path}`, image);
        } else if (backup) await files.remove(path);
        try { return await handle(m, sender, image ? { id: imageId, path } : undefined); }
        catch (error) {
          if (backup) await files.writeBlob(path, backup);
          else if (image) await files.remove(path).catch(() => {});
          throw error;
        }
      });
    });
  }
  if (m.type === "delete") return serialFiles(async () => {
    if (isLibraryUI(sender)) await sync(new Set([m.pageId]));
    return serial(async () => {
    const old = (await library()).entries[m.pageId]?.page.annotations.find(mark => mark.id === m.id);
    if (!old?.imagePath) return handle(m, sender);
    if (old.updatedAt !== m.expectedUpdatedAt || JSON.stringify(old) !== m.expectedMark)
      throw Error("标注已改变，请刷新后重试");
    const files = await videoRoot("readwrite");
    const backup = await files.readBlob(old.imagePath);
    if (backup) await files.remove(old.imagePath);
    try { return await handle(m, sender); }
    catch (error) {
      if (backup) await files.writeBlob(old.imagePath, backup);
      throw error;
    }
    });
  });
  if (m.type === "import-metadata") {
    if (!isLibraryUI(sender)) throw Error("请在侧边栏或仪表盘中导入元数据。");
    const files = validateImportBatch(m.files);
    return serialFiles(async () => {
      const root = await db.get<FileSystemDirectoryHandle>("root");
      if (!root) throw Error("请先在设置中连接本地文件夹，再导入 JSON。");
      if ((await safeQueryPermission(root, "readwrite")) !== "granted")
        throw Error("当前目录没有读写权限，请先在设置中重新授权，再导入 JSON。");
      await sync();
      const result = await serial(async () => {
        const result = await prepareMetadataImport(await library(), files);
        if (result.items.some(item => item.status === "pending")) {
          result.library.status = "已暂存导入内容，正在写入当前目录";
          await db.set("library", result.library);
        }
        return result;
      });
      const ids = new Set(result.items.filter(item => item.status === "pending").map(item => item.pageId!));
      if (ids.size) await sync(ids);
      const latest = await serial(library);
      for (const item of result.items) {
        if (item.status !== "pending") continue;
        const entry = latest.entries[item.pageId!];
        if (entry && !entry.dirty && !entry.mdDirty && !entry.issue && entry.baseJson !== null) {
          item.status = "saved";
          item.message = metadataFilePath(entry.page.title, entry.page.id, entry.page.createdAt);
        } else item.message = entry?.issue?.message ?? latest.status;
      }
      await notify();
      return { library: latest, items: result.items, directoryName: root.name || "当前目录" };
    });
  }
  if (m.type === "auto-generate-markdown" && sender.url !== chrome.runtime.getURL("settings.html"))
    throw Error("请在设置中修改 Markdown 自动生成开关。");
  if (["taxonomy", "bulk-taxonomy", "resolve-taxonomy"].includes(m.type) && sender.url !== chrome.runtime.getURL("dashboard.html"))
    throw Error("请在仪表盘管理分类和标签。");
  if (m.type === "taxonomy" || m.type === "bulk-taxonomy") {
    return serialFiles(async () => {
      await sync();
      return serial(() => handle(m, sender));
    });
  }
  if (m.type === "directory-connected" || m.type === "auto-generate-markdown" || m.type === "resolve" ||
      m.type === "resolve-taxonomy" ||
      (m.type === "snapshot" && m.refresh)) {
    return (async () => {
      const runner = (await loadCloudAuth()) ? serialCloud : serialFiles;
      return runner(async () => {
        // Serialize the setting with file writes so an older writer cannot run after it takes effect.
        if (m.type === "directory-connected" || m.type === "auto-generate-markdown") await serial(() => handle(m, sender));
        await sync(undefined, m.type === "resolve" || m.type === "resolve-taxonomy" ? m : undefined);
        await notify();
        return serial(library);
      });
    })();
  }
  // Keep dashboard compare-before-edit behavior for fields with expected versions.
  // Tags are set operations and can be saved immediately; the writer checks disk conflicts.
  if (isLibraryUI(sender) &&
      ["save", "page-comment", "page-category", "page-title", "page-rating"].includes(m.type)) {
    const id = "url" in m ? await pageId(canonicalUrl(m.url)) : "";
    return serialFiles(async () => {
      await sync(new Set([id]));
      return serial(() => handle(m, sender));
    });
  }
  return serial(() => handle(m, sender));
}
const ACTIVE_SHARES_KEY = "localmark:activeShares";
const activeSharesFallback = new Map<number, SharedOverlay>();

async function readActiveShares(): Promise<Record<string, SharedOverlay>> {
  try {
    if (chrome.storage?.session) {
      const res = await chrome.storage.session.get(ACTIVE_SHARES_KEY);
      const map = res[ACTIVE_SHARES_KEY];
      if (map && typeof map === "object") return map as Record<string, SharedOverlay>;
      return {};
    }
  } catch {}
  return Object.fromEntries([...activeSharesFallback.entries()].map(([k, v]) => [String(k), v]));
}

async function writeActiveShares(map: Record<string, SharedOverlay>): Promise<void> {
  try {
    if (chrome.storage?.session) {
      await chrome.storage.session.set({ [ACTIVE_SHARES_KEY]: map });
      return;
    }
  } catch {}
  activeSharesFallback.clear();
  for (const [k, v] of Object.entries(map)) {
    activeSharesFallback.set(Number(k), v);
  }
}

async function setActiveShareForTab(tabId: number, overlay: SharedOverlay | null): Promise<void> {
  const map = await readActiveShares();
  if (overlay) map[String(tabId)] = overlay;
  else delete map[String(tabId)];
  await writeActiveShares(map);
}

async function getActiveShareForTab(tabId: number): Promise<SharedOverlay | null> {
  const map = await readActiveShares();
  return map[String(tabId)] ?? null;
}

chrome.tabs?.onRemoved?.addListener((tabId) => {
  void setActiveShareForTab(tabId, null).catch(() => {});
});

async function fetchPublicShare(origin: string, token: string): Promise<SharedOverlay> {
  const cleanOrigin = origin.replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+$/i.test(cleanOrigin)) {
    throw Error("分享来源地址无效。");
  }
  if (!token || token.length > 200) {
    throw Error("分享链接参数无效。");
  }
  const resp = await globalThis.fetch(`${cleanOrigin}/api/shares/${encodeURIComponent(token)}`, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
  if (!resp.ok) {
    throw Error(typeof body.error === "string" ? body.error : `读取分享失败（HTTP ${resp.status}）`);
  }
  return buildSharedOverlay(cleanOrigin, token, body);
}

async function downloadSharedImages(
  overlay: SharedOverlay,
  targetPageId: string,
): Promise<{
  imagePathsByUrl: Map<string, { id: string; path: string }>;
  blobsByPath: Map<string, Blob>;
}> {
  const imagePathsByUrl = new Map<string, { id: string; path: string }>();
  const blobsByPath = new Map<string, Blob>();
  const urls = new Set<string>();
  for (const ann of overlay.annotations) {
    if (ann.imageUrl && ann.anchor?.kind === "element" && ann.anchor.tag === "img") {
      urls.add(ann.imageUrl);
    }
  }
  for (const vm of overlay.videoMarks) {
    if (vm.imageUrl && vm.kind === "screenshot") {
      urls.add(vm.imageUrl);
    }
  }
  for (const rawUrl of urls) {
    try {
      const fullUrl = rawUrl.startsWith("http")
        ? rawUrl
        : `${overlay.origin}${rawUrl.startsWith("/") ? "" : "/"}${rawUrl}`;
      const resp = await globalThis.fetch(fullUrl, {
        method: "GET",
        signal: AbortSignal.timeout(15_000),
      });
      if (!resp.ok) continue;
      const blob = await resp.blob();
      if (!blob.size) continue;
      const imageId = crypto.randomUUID();
      const path = `media/${targetPageId}/${imageId}.png`;
      imagePathsByUrl.set(rawUrl, { id: imageId, path });
      blobsByPath.set(path, blob);
    } catch {}
  }
  return { imagePathsByUrl, blobsByPath };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (["changed", "page-updated", "threads-changed", "video-asr-upload-progress"].includes(message?.type)) return false;
  // A liveness check must never enter the storage/filesystem queue.
  if (message?.type === "video-transcript-ping") {
    reply({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (message?.type === "fav-bulk-start") {
    const tabId = sender.tab?.id;
    if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || tabId === undefined) {
      reply({ ok: false, error: "请求无效。" });
      return false;
    }
    // Long-running: acknowledge now, stream progress/results via tabs.sendMessage.
    void runFavBulk(message, tabId);
    reply({ ok: true });
    return false;
  }
  if (message?.type === "video-transcript" || message?.type === "video-playback") {
    void (message.type === "video-playback" ? gdcPlaybackRequest(message, sender) : transcriptRequest(message, sender)).then(data => reply({ ok: true, data }),
      error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "video-bilibili-audio-info") {
    void bilibiliAudioInfoRequest(message, sender).then(
      data => reply({ ok: true, data }),
      error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  }
  if (
    message?.type === "video-asr-cache-get" ||
    message?.type === "video-asr-cache-set" ||
    message?.type === "video-draft-get" ||
    message?.type === "video-draft-set" ||
    message?.type === "video-asr-start" ||
    message?.type === "video-asr-upload-init" ||
    message?.type === "video-asr-upload-chunk" ||
    message?.type === "video-asr-upload-commit" ||
    message?.type === "video-asr-poll" ||
    message?.type === "video-clean-start" ||
    message?.type === "video-clean-poll"
  ) {
    void (async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const notifyVideoWorkbench = async (videoKey: string) => {
        const msg = { type: "video-workbench-changed", videoKey };
        void chrome.runtime.sendMessage(msg).catch(() => {});
        const tabs = await chrome.tabs.query({}).catch(() => []);
        for (const tab of tabs) {
          if (typeof tab.id === "number") {
            void chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
          }
        }
      };
      if (message.type === "video-asr-cache-get") {
        const key = String(message.videoKey ?? "");
        return key ? ((await db.get<Transcript>(`video:asr:${key}`)) ?? null) : null;
      }
      if (message.type === "video-asr-cache-set") {
        const key = String(message.videoKey ?? "");
        if (!key) throw Error("缺少视频标识");
        await db.set(`video:asr:${key}`, message.transcript ?? null);
        await notifyVideoWorkbench(key);
        return { ok: true };
      }
      if (message.type === "video-draft-get") {
        const key = String(message.videoKey ?? "");
        return key ? ((await db.get<VideoArticleDraft>(`video:draft:${key}`)) ?? null) : null;
      }
      if (message.type === "video-draft-set") {
        const key = String(message.videoKey ?? "");
        if (!key) throw Error("缺少视频标识");
        await db.set(`video:draft:${key}`, message.draft ?? null);
        await notifyVideoWorkbench(key);
        return { ok: true };
      }
      const settings = await loadVideoAiSettings();
      const auth = await loadCloudAuth();
      const baseUrl = (
        (typeof message.serverUrl === "string" && message.serverUrl.trim()) ||
        settings.asrServerUrl ||
        auth?.serverUrl ||
        ""
      ).replace(/\/+$/, "");
      if (!baseUrl) {
        throw Error("未配置语音识别服务器：请先在设置页登录 LocalMark 云端服务器，或填写自定义语音识别服务地址。");
      }
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (auth?.token && (!settings.asrServerUrl || baseUrl === auth.serverUrl.replace(/\/+$/, ""))) {
        headers.Authorization = `Bearer ${auth.token}`;
      }
      if (message.type === "video-asr-start") {
        const resp = await fetch(`${baseUrl}/api/asr/jobs`, {
          method: "POST",
          headers,
          body: JSON.stringify({ url: String(message.url ?? ""), videoKey: String(message.videoKey ?? "") }),
          signal: AbortSignal.timeout(20000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`启动语音识别失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 160)}` : ""}`);
        }
        const data = (await resp.json()) as Record<string, unknown>;
        return { ...data, serverUrl: baseUrl };
      }
      if (message.type === "video-asr-upload-init") {
        const resp = await fetch(`${baseUrl}/api/asr/uploads`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            videoKey: String(message.videoKey ?? ""),
            totalChunks: Number(message.totalChunks ?? 0),
            filename: String(message.filename ?? "audio.m4s"),
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`初始化音频上传失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 160)}` : ""}`);
        }
        const data = (await resp.json()) as Record<string, unknown>;
        return { ...data, serverUrl: baseUrl };
      }
      if (message.type === "video-asr-upload-chunk") {
        const uploadId = encodeURIComponent(String(message.uploadId ?? ""));
        const index = Number(message.index ?? -1);
        const b64 = String(message.chunkBase64 ?? "");
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        const chunkHeaders: Record<string, string> = { "Content-Type": "application/octet-stream" };
        if (headers.Authorization) chunkHeaders.Authorization = headers.Authorization;
        const resp = await fetch(`${baseUrl}/api/asr/uploads/${uploadId}/chunks/${index}`, {
          method: "PUT",
          headers: chunkHeaders,
          body: bytes,
          signal: AbortSignal.timeout(45000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`上传音频分片失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 160)}` : ""}`);
        }
        return (await resp.json()) as Record<string, unknown>;
      }
      if (message.type === "video-asr-upload-commit") {
        const uploadId = encodeURIComponent(String(message.uploadId ?? ""));
        const resp = await fetch(`${baseUrl}/api/asr/uploads/${uploadId}/commit`, {
          method: "POST",
          headers,
          signal: AbortSignal.timeout(60000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`提交音频识别任务失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 160)}` : ""}`);
        }
        const data = (await resp.json()) as Record<string, unknown>;
        return { ...data, serverUrl: baseUrl };
      }
      if (message.type === "video-clean-start") {
        const rawCues = Array.isArray(message.cues) ? message.cues : [];
        const cleanCues = rawCues
          .map((c: { start?: number; end?: number; text?: string }) => ({
            start: Number(c.start ?? 0),
            end: Number(c.end ?? 0),
            text: sanitizeForJson(String(c.text ?? "")).trim(),
          }))
          .filter((c: { text: string }) => c.text.length > 0);
        const resp = await fetch(`${baseUrl}/api/asr/clean-jobs`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            videoKey: String(message.videoKey ?? ""),
            title: sanitizeForJson(String(message.title ?? "")),
            author: sanitizeForJson(String(message.author ?? "")),
            description: safeCodePointSlice(String(message.description ?? ""), 600),
            cues: cleanCues,
            ...(settings.deepseekApiKey ? { deepseekApiKey: settings.deepseekApiKey } : {}),
            ...(settings.deepseekModel ? { deepseekModel: settings.deepseekModel } : {}),
            ...(settings.deepseekBaseUrl ? { deepseekBaseUrl: settings.deepseekBaseUrl } : {}),
            force: Boolean(message.force),
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`启动服务端 DeepSeek 整理失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 180)}` : ""}`);
        }
        const data = (await resp.json()) as Record<string, unknown>;
        return { ...data, serverUrl: baseUrl };
      }
      if (message.type === "video-clean-poll") {
        const jobId = encodeURIComponent(String(message.jobId ?? ""));
        const resp = await fetch(`${baseUrl}/api/asr/clean-jobs/${jobId}`, {
          method: "GET",
          headers,
          signal: AbortSignal.timeout(20000),
        });
        if (!resp.ok) {
          const text = await resp.text().catch(() => "");
          throw Error(`查询 DeepSeek 整理进度失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 180)}` : ""}`);
        }
        const data = (await resp.json()) as {
          jobId: string;
          status: string;
          stage?: string;
          error?: string;
          markdown?: string;
          wordCount?: number;
        };
        const videoKey = String(message.videoKey ?? "");
        if (data.status === "done" && data.markdown && videoKey) {
          const draft: VideoArticleDraft = {
            videoKey,
            url: String(message.url ?? ""),
            title: sanitizeForJson(String(message.title ?? "")),
            source: message.source === "asr" ? "asr" : "official",
            sourceLabel: String(message.sourceLabel ?? "视频字幕"),
            markdown: data.markdown,
            updatedAt: new Date().toISOString(),
            wordCount: data.wordCount ?? data.markdown.replace(/\s+/g, "").length,
          };
          await db.set(`video:draft:${videoKey}`, draft);
          await notifyVideoWorkbench(videoKey);
          return { ...data, draft };
        }
        return data;
      }
      const jobId = encodeURIComponent(String(message.jobId ?? ""));
      const resp = await fetch(`${baseUrl}/api/asr/jobs/${jobId}`, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(20000),
      });
      if (!resp.ok) {
        const text = await resp.text().catch(() => "");
        throw Error(`查询语音识别进度失败（HTTP ${resp.status}）${text ? `：${text.slice(0, 160)}` : ""}`);
      }
      const data = (await resp.json()) as {
        jobId: string;
        status: string;
        stage?: string;
        error?: string;
        cues?: Array<{ start: number; end: number; text: string }>;
        engine?: string;
        durationSec?: number;
      };
      const videoKey = String(message.videoKey ?? "");
      if (data.status === "done" && Array.isArray(data.cues) && data.cues.length && videoKey) {
        const transcript: Transcript = {
          key: videoKey,
          source: `服务器语音识别 · ${data.engine || "SenseVoice-Small (int8)"}`,
          details: `来源：${baseUrl}/api/asr/jobs/${data.jobId}；共 ${data.cues.length} 段${data.durationSec ? `；时长 ${Math.round(data.durationSec)}s` : ""}`,
          tracks: [{ id: "asr-sensevoice", label: "语音识别 (SenseVoice)" }],
          selected: "asr-sensevoice",
          cues: data.cues,
        };
        await db.set(`video:asr:${videoKey}`, transcript);
        await notifyVideoWorkbench(videoKey);
        return { ...data, transcript };
      }
      return data;
    })().then(
      data => reply({ ok: true, data }),
      error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  }
  if (message?.type === "cloud-status") {
    void (async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const auth = await loadCloudAuth();
      const state = await loadCloudState();
      return { auth, state };
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "cloud-login") {
    void serialCloud(async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const prev = await loadCloudAuth();
      const auth: CloudAuth = await cloudLogin(message.serverUrl, message.email, message.password);
      await saveCloudAuth(auth);
      if (!prev || prev.serverUrl !== auth.serverUrl || prev.user.email !== auth.user.email) {
        await saveCloudState(emptyCloudSyncState());
      }
      await sync();
      await notify();
      const state = await loadCloudState();
      const lib = await serial(library);
      return { auth, state, library: lib };
    }).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "cloud-logout") {
    void serialCloud(async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const auth = await loadCloudAuth();
      if (auth) await cloudLogout(auth);
      await saveCloudAuth(null);
      const state = await loadCloudState();
      await notify();
      return { auth: null, state };
    }).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "cloud-sync-now") {
    void serialCloud(async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const auth = await loadCloudAuth();
      if (!auth) throw Error("请先登录云端账号。");
      await sync();
      await notify();
      const state = await loadCloudState();
      const lib = await serial(library);
      return { auth, state, library: lib };
    }).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "cloud-sync-to-local") {
    void serialCloud(async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const auth = await loadCloudAuth();
      if (!auth) throw Error("请先登录云端账号。");
      const root = await db.get<FileSystemDirectoryHandle>("root");
      if (!root) throw Error("请先在下方「连接你的本地文件夹」选择目录。");
      if ((await safeQueryPermission(root, "readwrite")) !== "granted") {
        throw Error("本地文件夹未获得读写权限，请重新授权后再试。");
      }
      await sync();
      const state = await loadCloudState();
      const before = await serial(library);
      const lib = structuredClone(before);
      const mirror = await mirrorCloudDeltaToLocal(lib, state, auth, root, {
        forceCheckAllIfUninitialized: true,
      });
      await saveCloudState(state);
      lib.directoryName = root.name || "已授权目录";
      lib.status = mirror.warnings.length
        ? `已将云端增量同步到本地（有 ${mirror.warnings.length} 条提示）`
        : "已将云端增量同步到本地文件夹";
      await serial(async () => {
        const latest = mergeSyncResult(await library(), before, lib);
        await db.set("library", latest);
      });
      await notify();
      const latest = await serial(library);
      return { auth, state, library: latest, mirror };
    }).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "share-open") {
    void (async () => {
      const tabId = sender.tab?.id;
      if (sender.id !== chrome.runtime.id || tabId === undefined) throw Error("请求无效。");
      const overlay = await fetchPublicShare(String(message.origin || ""), String(message.token || ""));
      await setActiveShareForTab(tabId, overlay);
      return { url: overlay.url, overlay };
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "share-get-active") {
    void (async () => {
      const tabId = sender.tab?.id;
      if (sender.id !== chrome.runtime.id || tabId === undefined) return null;
      const overlay = await getActiveShareForTab(tabId);
      if (!overlay) return null;
      const currentHref = typeof message.url === "string" ? message.url : sender.tab?.url || "";
      return matchesSharedTargetUrl(currentHref, overlay) ? overlay : null;
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "share-dismiss") {
    void (async () => {
      const tabId = sender.tab?.id;
      if (sender.id !== chrome.runtime.id || tabId === undefined) return { ok: true };
      await setActiveShareForTab(tabId, null);
      return { ok: true };
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "share-import") {
    void (async () => {
      const tabId = sender.tab?.id;
      if (sender.id !== chrome.runtime.id || tabId === undefined) throw Error("请求无效。");
      const overlay = await getActiveShareForTab(tabId);
      if (!overlay) throw Error("当前没有可保存的分享内容。");
      const targetId = await pageId(canonicalUrl(overlay.url));
      const { imagePathsByUrl, blobsByPath } = await downloadSharedImages(overlay, targetId);
      for (const [mediaPath, blob] of blobsByPath.entries()) {
        await db.set(`cloud:media:${mediaPath}`, blob);
      }
      try {
        const root = await db.get<FileSystemDirectoryHandle>("root");
        if (root && (await safeQueryPermission(root, "readwrite")) === "granted") {
          const files = new DirectoryFiles(root);
          for (const [mediaPath, blob] of blobsByPath.entries()) {
            await files.writeBlob(mediaPath, blob);
          }
        }
      } catch {}
      const summary = await serial(async () => {
        const lib = await library();
        const res = await mergeSharedOverlayIntoLibrary(lib, overlay, { imagePathsByUrl });
        lib.status = "已将分享内容保存到我的库";
        await db.set("library", lib);
        return res;
      });
      await setActiveShareForTab(tabId, null);
      scheduleSync(summary.pageId);
      void notify().catch(() => {});
      return summary;
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (
    message?.type === "cloud-threads-list" ||
    message?.type === "cloud-threads-stats" ||
    message?.type === "cloud-thread-ask" ||
    message?.type === "cloud-thread-reply" ||
    message?.type === "cloud-thread-patch" ||
    message?.type === "cloud-thread-delete"
  ) {
    const notifyThreadsChanged = async (pid?: string) => {
      const payload = { type: "threads-changed", pageId: pid || "" };
      void chrome.runtime.sendMessage(payload).catch(() => {});
      const tabs = await chrome.tabs.query({}).catch(() => []);
      for (const tab of tabs) {
        if (typeof tab.id === "number") {
          void chrome.tabs.sendMessage(tab.id, payload).catch(() => {});
        }
      }
    };
    void (async () => {
      if (sender.id !== chrome.runtime.id) throw Error("来源不受信任");
      const auth = await loadCloudAuth();
      if (message.type === "cloud-threads-list") {
        if (!auth) return { loggedIn: false, threads: [], total: 0 };
        const res = await new RemoteApiStore(auth).listThreads({
          pageId: typeof message.pageId === "string" ? message.pageId : undefined,
          status: typeof message.status === "string" ? message.status : undefined,
          limit: typeof message.limit === "number" ? message.limit : 200,
        });
        return { loggedIn: true, ...res };
      }
      if (message.type === "cloud-threads-stats") {
        if (!auth) return { loggedIn: false, stats: {} };
        const res = await new RemoteApiStore(auth).getThreadStats();
        return { loggedIn: true, ...res };
      }
      if (!auth) {
        throw Error("请先在设置中登录云端同步，再提交或操作 AI 追问。");
      }
      const store = new RemoteApiStore(auth);
      if (message.type === "cloud-thread-ask") {
        return serialCloud(async () => {
          let targetPageId = typeof message.pageId === "string" ? message.pageId.trim() : "";
          const rawUrl = typeof message.url === "string" ? message.url.trim() : "";
          if (!targetPageId && rawUrl) {
            const vTarget = videoTarget(rawUrl);
            const normUrl = vTarget ? videoPageUrl(vTarget) : canonicalUrl(rawUrl);
            targetPageId = (await db.getLibraryEntryIdForUrl(normUrl)) ?? (await pageId(normUrl));
          }
          if (!targetPageId) throw Error("缺少关联页面 ID。");

          // Attach article snapshot (webpage Defuddle or local video cleaned draft) if not yet saved
          await serial(async () => {
            const lib = await library();
            const entry = lib.entries[targetPageId];
            if (!entry) return;
            let modified = false;
            if (!entry.page.article?.markdown && message.article) {
              try {
                entry.page.article = ArticleSnapshotSchema.parse(message.article);
                entry.page.updatedAt = new Date().toISOString();
                entry.dirty = true;
                modified = true;
              } catch {
                // Ignore invalid optional article snapshot
              }
            } else if (!entry.page.article?.markdown && typeof message.videoKey === "string" && message.videoKey) {
              const vDraft = await db.get<VideoArticleDraft>(`video:draft:${message.videoKey}`);
              const vTarget = videoTarget(entry.page.url);
              if (vDraft?.markdown && vTarget) {
                const marks = videoMarksForPage(entry.page, message.videoKey);
                entry.page.article = buildVideoArticleSnapshot({
                  title: entry.page.title || vDraft.title,
                  url: entry.page.url,
                  site: vTarget.site,
                  cleanedMarkdown: vDraft.markdown,
                  marks,
                });
                entry.page.updatedAt = new Date().toISOString();
                entry.dirty = true;
                modified = true;
              }
            }
            if (modified) await db.set("library", lib);
          });

          await sync(new Set([targetPageId]));
          const thread = await store.createThread({
            pageId: targetPageId,
            annotationId: typeof message.annotationId === "string" ? message.annotationId : "",
            quoteText: String(message.quoteText ?? ""),
            headingContext: typeof message.headingContext === "string" ? message.headingContext : "",
            color: typeof message.color === "string" ? message.color : "yellow",
            question: String(message.question ?? ""),
            needAi: message.needAi !== false,
          });
          await notifyThreadsChanged(targetPageId);
          return thread;
        });
      }
      if (message.type === "cloud-thread-reply") {
        const res = await store.addThreadReply(String(message.threadId ?? ""), {
          role: "user",
          bodyMarkdown: String(message.bodyMarkdown ?? ""),
        });
        await notifyThreadsChanged(res.thread.pageId);
        return res;
      }
      if (message.type === "cloud-thread-patch") {
        const updated = await store.patchThread(String(message.threadId ?? ""), {
          ...(message.status ? { status: message.status } : {}),
          ...(typeof message.question === "string" ? { question: message.question } : {}),
          ...(typeof message.color === "string" ? { color: message.color } : {}),
          ...(typeof message.needAi === "boolean" ? { needAi: message.needAi } : {}),
        });
        await notifyThreadsChanged(updated.pageId);
        return updated;
      }
      const deleted = await store.deleteThread(String(message.threadId ?? ""));
      await notifyThreadsChanged(typeof message.pageId === "string" ? message.pageId : "");
      return deleted;
    })().then(
      data => reply({ ok: true, data }),
      error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }),
    );
    return true;
  }
  if (message?.type === "cloud-share-page") {
    void serialCloud(async () => {
      if (sender.id !== chrome.runtime.id || typeof message.pageId !== "string") throw Error("请求无效。");
      const auth = await loadCloudAuth();
      if (!auth) throw Error("请先在设置中登录云端同步，再生成分享链接。");
      await sync();
      const store = new RemoteApiStore(auth);
      const created = await store.createShare(message.pageId, {
        annotationIds: Array.isArray(message.annotationIds) ? message.annotationIds : undefined,
        videoMarkIds: Array.isArray(message.videoMarkIds) ? message.videoMarkIds : undefined,
        includeComment: Boolean(message.includeComment),
        expiresInDays: typeof message.expiresInDays === "number" ? message.expiresInDays : null,
      });
      return {
        ...created,
        shareUrl: created.shareUrl.startsWith("http")
          ? created.shareUrl
          : `${auth.serverUrl}${created.sharePath}`,
      };
    }).then(data => reply({ ok: true, data }), error => reply({ ok: false, error: error instanceof Error ? error.message : String(error) }));
    return true;
  }
  if (message?.type === "video-image" || message?.type === "element-image") {
    void (async () => {
      if (sender.id !== chrome.runtime.id || typeof message.id !== "string") throw Error("请求无效。");
      const lib = await library();
      const path = message.type === "video-image"
        ? Object.values(lib.entries).flatMap(entry => entry.page.videoMarks ?? [])
          .find(mark => mark.id === message.id && mark.kind === "screenshot")?.imagePath
        : Object.values(lib.entries).flatMap(entry => entry.page.annotations)
          .find(mark => mark.id === message.id && mark.anchor.kind === "element" && mark.anchor.tag === "img")?.imagePath;
      if (!path) throw Error("图片记录不存在。");
      let image: Blob | null = null;
      try {
        const root = await db.get<FileSystemDirectoryHandle>("root");
        if (root && (await safeQueryPermission(root, "read")) === "granted") {
          image = await new DirectoryFiles(root).readBlob(path);
        }
      } catch {}
      if (!image) {
        image = (await db.get<Blob>(`cloud:media:${path}`)) ?? null;
      }
      if (!image) {
        const cloudAuth = await loadCloudAuth();
        const parsed = parseMediaPath(path);
        if (cloudAuth && parsed) {
          image = await new RemoteApiStore(cloudAuth).downloadMedia(parsed.pageId, parsed.imageId);
          if (image) await db.set(`cloud:media:${path}`, image);
        }
      }
      if (!image) throw Error("图片文件不可用。");
      return imagePreview(image);
    })().then(data => reply({ ok: true, data }), error => reply({ ok: false, error: String(error) }));
    return true;
  }
  if (message?.type === "open-sidepanel") {
    // Preserve the originating click's user activation: do not queue or await I/O.
    try {
      openSidePanelFromPage(sender).then(() => reply({ ok: true }),
        error => reply({ ok: false, error: String(error) }));
    } catch (error) { reply({ ok: false, error: String(error) }); }
    return true;
  }
  // Opening settings must not wait behind a slow or stalled filesystem operation.
  const task =
    message?.type === "settings"
      ? handle(message, sender)
      : dispatch(message, sender);
  task.then(
    (data) => reply({ ok: true, data }),
    (e) =>
      reply({ ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
  return true;
});
// Chrome owns action/shortcut toggling, including focus and the native close button.
void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.commands?.onCommand.addListener((command) => {
  if (command !== "video-keyframe") return;
  void (async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab?.id) return;
    await chrome.tabs.sendMessage(tab.id, { type: "video-quick-keyframe" }).catch(() => {});
  })();
});
// Recreate the retry alarm on worker startup too; alarms are not guaranteed across restarts.
void chrome.alarms.create("retry-sync", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "retry-sync")
    void (async () => {
      const cloudAuth = await loadCloudAuth();
      if (cloudAuth) {
        await serialCloud(async () => {
          await sync();
          await notify();
        });
        return;
      }
      await serialFiles(async () => {
        if (!await db.get<FileSystemDirectoryHandle>("root")) return;
        const lib = await serial(library);
        const ids = new Set(Object.entries(lib.entries)
          .filter(([, e]) => e.dirty || e.mdDirty || e.issue?.kind === "io")
          .map(([id]) => id));
        if (ids.size || lib.taxonomyDirty || lib.taxonomyIssue) {
          await sync(ids);
          await notify();
        }
      });
    })().catch(() => {});
});
