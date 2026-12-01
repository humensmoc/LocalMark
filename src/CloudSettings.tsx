import React, { useEffect, useState } from "react";
import * as db from "./db";
import { DEFAULT_CLOUD_SERVER, RemoteApiStore, type CloudAuth } from "./cloud-store";
import { parseMediaPath, type CloudSyncState } from "./cloud-sync";
import { mirrorLibraryToLocal, type LocalMirrorResult } from "./cloud-local-mirror";
import { DirectoryFiles } from "./files";
import type { Library } from "./model";
import { request } from "./protocol";

type CloudStatusReply = {
  auth: CloudAuth | null;
  state: CloudSyncState;
  library?: Library;
  mirror?: LocalMirrorResult;
};

async function sendCloud<T = CloudStatusReply>(payload: Record<string, unknown>, timeoutMs = 25000): Promise<T> {
  const reply = await new Promise<{ ok?: boolean; error?: string; data?: T }>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("后台同步响应超时，请刷新设置页后重试")), timeoutMs);
    chrome.runtime.sendMessage(payload).then(
      (res) => { clearTimeout(timer); resolve(res); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
  if (!reply?.ok) throw Error(reply?.error || "云端请求失败");
  return reply.data as T;
}

export function CloudSettings({
  lib,
  onLibraryUpdated,
  ensureLocalDirectory,
}: {
  lib: Library;
  onLibraryUpdated: (lib: Library) => void;
  ensureLocalDirectory: (
    promptIfMissing: boolean,
    forcePick?: boolean,
    onPicked?: (name: string) => void,
  ) => Promise<FileSystemDirectoryHandle | null>;
}) {
  const [auth, setAuth] = useState<CloudAuth | null>(null);
  const [state, setState] = useState<CloudSyncState | null>(null);
  const [serverUrl, setServerUrl] = useState(DEFAULT_CLOUD_SERVER);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busyAction, setBusyAction] = useState<null | "login" | "sync" | "mirror" | "toggle" | "logout">(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [needsRepick, setNeedsRepick] = useState(false);
  const busy = busyAction !== null;

  async function refreshStatus() {
    try {
      const res = await sendCloud({ type: "cloud-status" });
      setAuth(res.auth);
      setState(res.state);
      if (res.auth?.serverUrl) setServerUrl(res.auth.serverUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  useEffect(() => {
    void refreshStatus();
    const listener = (m: { type: string }) => {
      if (m.type === "changed") void refreshStatus();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, []);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("请输入邮箱和密码");
      return;
    }
    setBusyAction("login");
    setError("");
    setNotice("");
    try {
      const res = await sendCloud({
        type: "cloud-login",
        serverUrl: serverUrl.trim() || DEFAULT_CLOUD_SERVER,
        email: email.trim(),
        password,
      });
      setAuth(res.auth);
      setState(res.state);
      setPassword("");
      setNotice("已登录并完成首次云端同步");
      if (res.library) onLibraryUpdated(res.library);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSyncNow() {
    setBusyAction("sync");
    setError("");
    setNotice("");
    try {
      const res = await sendCloud({ type: "cloud-sync-now" });
      setAuth(res.auth);
      setState(res.state);
      setNotice("云端同步已完成");
      if (res.library) onLibraryUpdated(res.library);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleLogout() {
    setBusyAction("logout");
    setError("");
    setNotice("");
    try {
      const res = await sendCloud({ type: "cloud-logout" });
      setAuth(res.auth);
      setState(res.state);
      setNotice("已退出云端登录，本地缓存仍保留");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleMirrorToggle(enabled: boolean) {
    setBusyAction("toggle");
    setError("");
    setNotice("");
    try {
      const next = await request({ type: "cloud-mirror-local", enabled });
      onLibraryUpdated(next);
      setNotice(
        enabled
          ? "已开启：上传云端时将自动单向保存到本地文件夹（如本地目录未授权，请点右侧「一键将云端数据同步到本地文件夹」或在下方重新授权）"
          : "已关闭：仅同步云端，不再自动写入本地文件夹",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSyncToLocal(forcePick = false) {
    setBusyAction("mirror");
    setError("");
    setNeedsRepick(false);
    setNotice(
      forcePick
        ? "请在系统窗口中选择本地文件夹（如 _WebCollection）..."
        : "正在确认本地文件夹权限（如浏览器顶部弹出授权提示，请点击允许）...",
    );
    try {
      const root = await ensureLocalDirectory(true, forcePick, (folderName) => {
        setNotice(`已选择「${folderName}」，正在保存文件夹连接...`);
      });
      if (!root) {
        setNotice("");
        setError("未获得本地文件夹读写权限，已取消同步。");
        setNeedsRepick(true);
        return;
      }
      setNotice("正在从云端拉取最新变更...");
      const res = await sendCloud({ type: "cloud-sync-now" });
      setAuth(res.auth);
      const nextState: CloudSyncState = structuredClone(res.state);
      const latestLib: Library = structuredClone(res.library ?? lib);
      if (!res.auth) throw Error("请先登录云端账号。");

      const mirroredMap = (nextState.localMirroredPageRevisions ??= {});
      const pendingDeletes = new Set(nextState.localPendingDeletes ?? []);
      const isInitialBaseline = Object.keys(mirroredMap).length === 0;

      let pageIds: Set<string> | undefined;
      if (!isInitialBaseline) {
        pageIds = new Set<string>();
        for (const id of Object.keys(latestLib.entries)) {
          const rev = nextState.pageRevisions[id] ?? 1;
          if (mirroredMap[id] !== rev) pageIds.add(id);
        }
      }
      const includeTaxonomy =
        isInitialBaseline ||
        nextState.localMirroredTaxonomyRevision !== nextState.taxonomyRevision;

      let m: LocalMirrorResult;
      if (pageIds !== undefined && pageIds.size === 0 && pendingDeletes.size === 0 && !includeTaxonomy) {
        m = {
          writtenPages: 0,
          skippedPages: Object.keys(latestLib.entries).length,
          deletedPages: 0,
          writtenMarkdown: 0,
          skippedMarkdown: 0,
          writtenMedia: 0,
          taxonomyWritten: false,
          warnings: [],
        };
      } else {
        const totalToCheck = pageIds ? pageIds.size : Object.keys(latestLib.entries).length;
        setNotice(
          isInitialBaseline
            ? `首次建立本地基线：正在检查 ${totalToCheck} 篇网页（仅写入新增或更新）...`
            : `正在增量同步 ${totalToCheck} 篇变更网页到本地文件夹...`,
        );
        const store = new RemoteApiStore(res.auth);
        let lastUiUpdate = 0;
        m = await mirrorLibraryToLocal(latestLib, new DirectoryFiles(root), {
          pageIds,
          deletedPageIds: pendingDeletes,
          includeTaxonomy,
          skipIfSameUpdatedAt: isInitialBaseline,
          scanAliases: pendingDeletes.size > 0,
          concurrency: 8,
          loadMediaBlob: async (mediaPath) => {
            const cached = await db.get<Blob>(`cloud:media:${mediaPath}`);
            if (cached) return cached;
            const parsed = parseMediaPath(mediaPath);
            if (!parsed) return null;
            const blob = await store.downloadMedia(parsed.pageId, parsed.imageId);
            if (blob) await db.set(`cloud:media:${mediaPath}`, blob);
            return blob;
          },
          onPageMirrored: (id) => {
            mirroredMap[id] = nextState.pageRevisions[id] ?? 1;
          },
          onPageDeleted: (id) => {
            pendingDeletes.delete(id);
            delete mirroredMap[id];
          },
          onProgress: (done, total, written) => {
            const now = Date.now();
            if (done === total || now - lastUiUpdate > 150) {
              lastUiUpdate = now;
              setNotice(`正在增量同步到本地（已检查 ${done} / ${total}，已写入 ${written} 篇）...`);
            }
          },
        });
        nextState.localPendingDeletes = [...pendingDeletes];
        if (includeTaxonomy && !m.warnings.some((w) => w.startsWith("分类标签写入失败"))) {
          nextState.localMirroredTaxonomyRevision = nextState.taxonomyRevision;
        }
        await db.set("cloud:state", nextState);
      }

      setState(nextState);
      if (res.library) onLibraryUpdated(res.library);

      const hasChanges =
        m.writtenPages > 0 ||
        m.deletedPages > 0 ||
        m.writtenMarkdown > 0 ||
        m.writtenMedia > 0 ||
        m.taxonomyWritten;
      if (!hasChanges && m.warnings.length === 0) {
        setNotice(`本地文件夹已是最新，无需更新（跳过未变 ${m.skippedPages} 篇）`);
      } else {
        const parts = [`更新 ${m.writtenPages} 篇`, `跳过未变 ${m.skippedPages} 篇`];
        if (m.deletedPages > 0) parts.push(`清理已删 ${m.deletedPages} 篇`);
        if (m.writtenMarkdown > 0) parts.push(`Markdown ${m.writtenMarkdown} 篇`);
        if (m.writtenMedia > 0) parts.push(`图片 ${m.writtenMedia} 张`);
        if (m.taxonomyWritten) parts.push("已更新分类标签");
        if (m.warnings.length > 0) parts.push(`跳过/提示 ${m.warnings.length} 项`);
        setNotice(`已将云端增量同步到本地文件夹（${parts.join("，")}）`);
      }
    } catch (e) {
      setNotice("");
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      if (msg.includes("重新选择文件夹") || msg.includes("授权")) {
        setNeedsRepick(true);
      }
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <section>
      <h2>云端同步（服务器主存储）</h2>
      <p>
        登录后以服务器作为唯一主数据源，自动按增量游标同步网页标注、分类标签与图片，断网时写入本地离线队列并在恢复后自动补推。
      </p>
      {auth ? (
        <>
          <div className="cloud-summary">
            <div>
              <strong>{auth.user.displayName ? `${auth.user.displayName}（${auth.user.email}）` : auth.user.email}</strong>
              <p className="status">
                服务器：{auth.serverUrl} · 同步游标：#{state?.lastSyncSeq ?? 0} · 待推队列：{state?.pendingOps.length ?? 0}
              </p>
              {state?.lastSyncedAt && (
                <p className="status">最近同步：{new Date(state.lastSyncedAt).toLocaleString()}</p>
              )}
              {state?.lastError && <p className="error">最近错误：{state.lastError}</p>}
            </div>
          </div>
          <div className="markdown-setting">
            <div>
              <label htmlFor="cloud-mirror-local">上传云端时同时保存到本地</label>
              <p id="cloud-mirror-local-help">
                开启后，每次云端同步完成都会自动将变更单向保存到已连接的本地文件夹（JSON、图片及已开启时的 Markdown），不从本地反向覆盖云端。
              </p>
            </div>
            <div className="setting-control">
              <span>{lib.cloudMirrorLocal ? "已开启" : "已关闭"}</span>
              <input
                id="cloud-mirror-local"
                className="setting-switch"
                type="checkbox"
                role="switch"
                aria-describedby="cloud-mirror-local-help"
                checked={lib.cloudMirrorLocal === true}
                disabled={busy}
                onChange={(event) => void handleMirrorToggle(event.target.checked)}
              />
            </div>
          </div>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void handleSyncNow()}>
              {busyAction === "sync" ? "同步中..." : "立即云端同步"}
            </button>
            <button disabled={busy} onClick={() => void handleSyncToLocal()}>
              {busyAction === "mirror" ? "增量同步到本地中..." : "一键增量同步云端到本地文件夹"}
            </button>
            <button
              disabled={busy}
              onClick={() => window.open(auth.serverUrl, "_blank", "noopener,noreferrer")}
            >
              打开网页版
            </button>
            <button disabled={busy} onClick={() => void handleLogout()}>
              退出登录
            </button>
          </div>
        </>
      ) : (
        <form className="cloud-form" onSubmit={(e) => void handleLogin(e)}>
          <label>
            <span>服务器地址</span>
            <input
              type="url"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder={DEFAULT_CLOUD_SERVER}
              disabled={busy}
              required
            />
          </label>
          <label>
            <span>账号邮箱</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              disabled={busy}
              required
            />
          </label>
          <label>
            <span>密码</span>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="至少 8 位密码"
              disabled={busy}
              required
            />
          </label>
          <div className="actions">
            <button className="primary" type="submit" disabled={busy}>
              {busy ? "登录并同步中..." : "登录并开启云端同步"}
            </button>
          </div>
        </form>
      )}
      {notice && <p className="status">{notice}</p>}
      {error && (
        <div className="error" role="alert">
          <p>{error}</p>
          {needsRepick && (
            <button disabled={busy} onClick={() => void handleSyncToLocal(true)}>
              重新选择文件夹并同步
            </button>
          )}
        </div>
      )}
    </section>
  );
}
