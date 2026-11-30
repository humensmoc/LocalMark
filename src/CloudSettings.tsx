import React, { useEffect, useState } from "react";
import { DEFAULT_CLOUD_SERVER, type CloudAuth } from "./cloud-store";
import type { CloudSyncState } from "./cloud-sync";
import type { Library } from "./model";

type CloudStatusReply = {
  auth: CloudAuth | null;
  state: CloudSyncState;
  library?: Library;
};

async function sendCloud<T = CloudStatusReply>(payload: Record<string, unknown>): Promise<T> {
  const reply = await chrome.runtime.sendMessage(payload);
  if (!reply?.ok) throw Error(reply?.error || "云端请求失败");
  return reply.data as T;
}

export function CloudSettings({ onLibraryUpdated }: { onLibraryUpdated: (lib: Library) => void }) {
  const [auth, setAuth] = useState<CloudAuth | null>(null);
  const [state, setState] = useState<CloudSyncState | null>(null);
  const [serverUrl, setServerUrl] = useState(DEFAULT_CLOUD_SERVER);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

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
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function handleSyncNow() {
    setBusy(true);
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
      setBusy(false);
    }
  }

  async function handleLogout() {
    setBusy(true);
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
      setBusy(false);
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
          <div className="actions">
            <button className="primary" disabled={busy} onClick={() => void handleSyncNow()}>
              {busy ? "同步中..." : "立即云端同步"}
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
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
